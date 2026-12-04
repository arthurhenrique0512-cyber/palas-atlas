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
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
      body: JSON.stringify({ error: 'SUPABASE_SERVICE_ROLE_KEY não configurado.' })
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
  try {
    const result = await fetch(`${supabaseUrl}/rest/v1/rpc/sincronizar_lamina`, {
      method: 'POST', headers: buildSupabaseHeaders(serviceRoleKey),
      body: JSON.stringify({ p_id: laminaId, p_revision: revision, p_documento: removed ? null : laminaData })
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
