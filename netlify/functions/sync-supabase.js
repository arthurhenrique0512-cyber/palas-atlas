const {
  getHeader,
  getAllowedCorsOrigin,
  verifyFirebaseIdToken
} = require('./_shared/wsi-security');

/**
 * ============================================================================
 * NETLIFY FUNCTION: /api/sync-supabase
 * Sincroniza lâmina e pinos do CMS com o Supabase PostgreSQL via PostgREST,
 * exigindo Firebase ID Token válido de editor autenticado.
 * ============================================================================
 */

const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'palas-atlas';
const MAX_DESCRICAO_HTML_LEN = 50000;
const MAX_PINOS_COUNT = 200;
const ALLOWED_HTML_TAGS = new Set([
  'p', 'br', 'strong', 'b', 'em', 'i', 'u', 'sub', 'sup',
  'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'span', 'div', 'small', 'mark'
]);

function sanitizeServerHtml(rawHtml) {
  if (!rawHtml || typeof rawHtml !== 'string') return '';
  let html = rawHtml.slice(0, MAX_DESCRICAO_HTML_LEN);
  let prev;
  do {
    prev = html;
    html = html.replace(
      /<\s*(script|style|iframe|object|embed|svg|math|template|noscript|textarea|title|xmp|form|frame|frameset|meta|link|base)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi,
      ''
    );
  } while (html !== prev);

  return html.replace(/<\/?([a-zA-Z0-9-]+)([^>]*)>/g, (full, tagName, attrsRaw) => {
    const tag = String(tagName).toLowerCase();
    if (!ALLOWED_HTML_TAGS.has(tag)) return '';
    if (full.startsWith('</')) return `</${tag}>`;
    if (tag === 'br') return '<br>';

    const keptAttrs = [];
    const classMatch = attrsRaw.match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (classMatch) {
      const safeClasses = (classMatch[1] || classMatch[2] || '')
        .split(/\s+/)
        .filter((c) => c && /^[a-zA-Z0-9_:\-\/\[\]\.#%]+$/.test(c))
        .join(' ');
      if (safeClasses) keptAttrs.push(`class="${safeClasses}"`);
    }

    const pinMatch = attrsRaw.match(/\bdata-pin-id\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (pinMatch) {
      const pinVal = (pinMatch[1] || pinMatch[2] || '').trim();
      if (/^[a-zA-Z0-9._-]{1,128}$/.test(pinVal)) {
        keptAttrs.push(`data-pin-id="${pinVal}"`);
      }
    }

    return keptAttrs.length > 0 ? `<${tag} ${keptAttrs.join(' ')}>` : `<${tag}>`;
  }).trim();
}

function isSafeSlideUrl(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!url) return true;
  if (url.length > 500 || /[\u0000-\u001f\u007f]/.test(url) || url.includes('..')) return false;
  const lower = url.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('data:') || lower.startsWith('vbscript:')) {
    return false;
  }
  if (/^(?:\/?assets\/)?[a-zA-Z0-9._\/ -]+\.(?:dzi|jpg|jpeg|png|webp)$/i.test(url)) {
    return true;
  }
  if (lower.startsWith('https://')) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
    } catch {
      return false;
    }
  }
  return false;
}

function buildSupabaseHeaders(serviceKey, extra = {}) {
  return {
    'apikey': serviceKey,
    'Authorization': `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
    ...extra
  };
}

exports.handler = async function(event) {
  const headers = event.headers || {};
  const allowedOrigin = getAllowedCorsOrigin(headers);
  const corsHeaders = allowedOrigin
    ? { 'Access-Control-Allow-Origin': allowedOrigin, 'Vary': 'Origin' }
    : {};

  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: {
        ...corsHeaders,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization'
      },
      body: ''
    };
  }

  if (event.httpMethod !== 'POST' && event.httpMethod !== 'GET') {
    return {
      statusCode: 405,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
      body: JSON.stringify({ error: 'Method Not Allowed' })
    };
  }

  // 1. Autenticação obrigatória via Firebase ID Token
  const authHeader = getHeader(headers, 'authorization');
  try {
    await verifyFirebaseIdToken(authHeader, FIREBASE_PROJECT_ID);
  } catch (authErr) {
    return {
      statusCode: 401,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
      body: JSON.stringify({ error: authErr.message || 'Não autorizado.' })
    };
  }

  if (event.httpMethod === 'GET') return {
    statusCode: 200, headers: { ...corsHeaders, 'Cache-Control': 'no-store', 'Content-Type': 'application/json' },
    body: JSON.stringify({ curator: true })
  };
  const projectRef = process.env.SUPABASE_PROJECT_REF || 'omdgpncqtswnqpphfovo';
  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || `https://${projectRef}.supabase.co`).replace(/\/+$/, '');
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!serviceRoleKey) {
    console.error('[Supabase Sync] Variável de serviço do Supabase não configurada.');
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
      body: JSON.stringify({ error: 'Serviço de sincronização temporariamente indisponível.' })
    };
  }

  let payload;
  try {
    payload = JSON.parse(event.body || '{}');
  } catch {
    return {
      statusCode: 400,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
      body: JSON.stringify({ error: 'JSON inválido' })
    };
  }

  const { laminaId, revision, removed = false, laminaData } = payload || {};
  if (typeof laminaId !== 'string' || !/^[a-zA-Z0-9._-]{1,128}$/.test(laminaId)
      || !Number.isSafeInteger(revision) || revision < 1 || typeof removed !== 'boolean'
      || (!removed && (!laminaData || typeof laminaData !== 'object' || Array.isArray(laminaData)
          || (laminaData.pinos != null && !Array.isArray(laminaData.pinos))))) {
    return { statusCode: 400, headers: { 'Content-Type': 'application/json', ...corsHeaders }, body: JSON.stringify({ error: 'Revisão de lâmina inválida.' }) };
  }

  if (!removed && laminaData.revisaoEditorial !== revision) return {
    statusCode: 409, headers: { 'Content-Type': 'application/json', ...corsHeaders },
    body: JSON.stringify({ success: false, error: 'A revisão do documento diverge da revisão enviada.' })
  };

  let sanitizedDoc = null;
  if (!removed) {
    if (Array.isArray(laminaData.pinos) && laminaData.pinos.length > MAX_PINOS_COUNT) {
      return {
        statusCode: 400,
        headers: { 'Content-Type': 'application/json', ...corsHeaders },
        body: JSON.stringify({ error: `Número máximo de marcações excedido (limite: ${MAX_PINOS_COUNT}).` })
      };
    }
    if (laminaData.imagemUrl != null && !isSafeSlideUrl(laminaData.imagemUrl)) {
      return {
        statusCode: 400,
        headers: { 'Content-Type': 'application/json', ...corsHeaders },
        body: JSON.stringify({ error: 'Campo imagemUrl inválido ou com protocolo não permitido.' })
      };
    }
    sanitizedDoc = { ...laminaData };
    if (typeof sanitizedDoc.descricaoHTML === 'string') {
      sanitizedDoc.descricaoHTML = sanitizeServerHtml(sanitizedDoc.descricaoHTML);
    }
  }

  try {
    const result = await fetch(`${supabaseUrl}/rest/v1/rpc/sincronizar_lamina`, {
      method: 'POST', headers: buildSupabaseHeaders(serviceRoleKey),
      body: JSON.stringify({ p_id: laminaId, p_revision: revision, p_documento: sanitizedDoc })
    });
    if (!result.ok) {
      const errText = await result.text().catch(() => '');
      throw new Error(`Falha na transação da lâmina: HTTP ${result.status}${errText ? ' — ' + errText.slice(0, 500) : ''}`);
    }
    if (await result.json() !== true) return {
      statusCode: 409, headers: { 'Content-Type': 'application/json', ...corsHeaders },
      body: JSON.stringify({ success: false, error: 'A revisão gravada diverge da edição enviada.' })
    };
    return { statusCode: 200, headers: { 'Content-Type': 'application/json', ...corsHeaders },
      body: JSON.stringify({ success: true, laminaId, revision }) };
  } catch (err) {
    console.error('[Supabase Sync Error]', err);
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
      body: JSON.stringify({ error: 'Erro interno ao sincronizar dados com o Supabase.' })
    };
  }
};
