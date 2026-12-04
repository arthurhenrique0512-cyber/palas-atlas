const {
  getHeader, verifyFirebaseIdToken,
  getClientIp,
  isBlockedBot,
  isCrossSiteRequest,
  getAllowedCorsOrigin,
  signTileToken
} = require('./_shared/wsi-security');
const { publishedDocument } = require('./_shared/slide-publication');

/**
 * ============================================================================
 * NETLIFY FUNCTION: /api/tile-auth
 * Emite tickets efêmeros assinados (HMAC-SHA256) para visualização de lâminas
 * ============================================================================
 */

const TOKEN_TTL_MS = 15 * 60 * 1000; // 15 minutos de validade
const AUTH_WINDOW_MS = 60 * 1000;    // Janela de 1 minuto para emissão de tickets por rede
const AUTH_MAX_PER_IP = 80;          // Comporta turma em Wi-Fi compartilhado sem permitir rotação em loop
const MAX_AUTH_ENTRIES = 5000;
const authRateMap = new Map();

const authCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of authRateMap.entries()) {
    if (now - entry.windowStart > AUTH_WINDOW_MS * 2) {
      authRateMap.delete(key);
    }
  }
}, 60000);
if (typeof authCleanupTimer.unref === 'function') {
  authCleanupTimer.unref();
}

function limitAuthRequests(clientIp, now) {
  let entry = authRateMap.get(clientIp);
  if (!entry || now - entry.windowStart >= AUTH_WINDOW_MS) {
    if (!entry && authRateMap.size >= MAX_AUTH_ENTRIES) {
      for (const [k, v] of authRateMap.entries()) {
        if (now - v.windowStart >= AUTH_WINDOW_MS) authRateMap.delete(k);
      }
      if (authRateMap.size >= MAX_AUTH_ENTRIES) {
        authRateMap.delete(authRateMap.keys().next().value);
      }
    }
    entry = { count: 0, windowStart: now };
    authRateMap.set(clientIp, entry);
  }
  if (++entry.count <= AUTH_MAX_PER_IP) return null;
  const seconds = Math.max(1, Math.ceil((entry.windowStart + AUTH_WINDOW_MS - now) / 1000));
  return { seconds };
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
        'Access-Control-Allow-Headers': 'Accept, Content-Type, Authorization'
      },
      body: ''
    };
  }

  if (event.httpMethod !== 'GET' && event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
      body: JSON.stringify({ error: 'Method Not Allowed' })
    };
  }

  if (isBlockedBot(headers) || isCrossSiteRequest(headers)) {
    return {
      statusCode: 403,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
      body: JSON.stringify({ error: 'Acesso automatizado ou cross-site não autorizado.' })
    };
  }

  const rawId = event.queryStringParameters?.id || '';
  const laminaId = String(rawId).trim();
  if (!/^[a-zA-Z0-9._-]{1,80}$/.test(laminaId)) {
    return {
      statusCode: 400,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
      body: JSON.stringify({ error: 'Identificador de lâmina inválido.' })
    };
  }

  try {
    const clientIp = getClientIp(headers);
    const rateLimited = limitAuthRequests(clientIp, Date.now());
    if (rateLimited) {
      return {
        statusCode: 429,
        headers: {
          'Content-Type': 'application/json',
          'Retry-After': String(rateLimited.seconds),
          'Cache-Control': 'no-store',
          ...corsHeaders
        },
        body: JSON.stringify({
          error: 'Muitas sessões iniciadas nesta rede. Aguarde alguns segundos.',
          retryAfterSeconds: rateLimited.seconds
        })
      };
    }
    const bearer = getHeader(headers, 'authorization');
    let grant;
    if (bearer) {
      try {
        const curator = await verifyFirebaseIdToken(bearer, process.env.FIREBASE_PROJECT_ID || 'palas-atlas');
        grant = { curator: curator.sub };
      } catch { /* Uma conta sem curadoria ainda pode acessar imagens públicas. */ }
    }
    if (!grant) {
      const hint = event.queryStringParameters?.doc;
      const document = await publishedDocument(laminaId, hint);
      if (!document) {
        return {
          statusCode: 403,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...corsHeaders },
          body: JSON.stringify({ error: 'Imagem indisponível.' })
        };
      }
      grant = { document };
    }
    const { token, expiresAt } = signTileToken(laminaId, clientIp, TOKEN_TTL_MS, grant);

    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
        ...corsHeaders
      },
      body: JSON.stringify({
        status: 'authorized',
        curator: Boolean(grant.curator),
        token,
        expiresAt,
        ttlSeconds: TOKEN_TTL_MS / 1000
      })
    };
  } catch (err) {
    console.error('[TileAuth] Erro na emissão de ticket:', err.message);
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
      body: JSON.stringify({ error: 'Configuração de segurança WSI indisponível.' })
    };
  }
};
