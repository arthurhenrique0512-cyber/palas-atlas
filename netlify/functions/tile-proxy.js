const fs = require('fs');
const path = require('path');
const {
  getHeader, verifyFirebaseIdToken,
  getClientIp,
  isBlockedBot,
  isCrossSiteRequest,
  verifyTileToken
} = require('./_shared/wsi-security');
const { publishedDocument } = require('./_shared/slide-publication');

/**
 * ============================================================================
 * NETLIFY FUNCTION: /api/tile (Tile Proxy & Rate Limiter)
 * Streaming seguro de azulejos DZI com validação estrita de token HMAC e cache
 * ============================================================================
 */

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

// Janelas independentes para cada sessão e para a rede compartilhada da turma.
const RATE_LIMIT_WINDOW_MS = 10000;
const SESSION_MAX = 120;
const NETWORK_MAX = SESSION_MAX * 40;
const MAX_RATE_LIMIT_ENTRIES = 10000;
const rateLimitMap = new Map();

const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of rateLimitMap.entries()) {
    if (now - entry.windowStart > RATE_LIMIT_WINDOW_MS * 2) {
      rateLimitMap.delete(ip);
    }
  }
}, 60000);
if (typeof cleanupTimer.unref === 'function') {
  cleanupTimer.unref();
}

const VALID_TILE_PATH_REGEX = /^[a-zA-Z0-9._ -]+_files\/\d+\/\d+_\d+\.(?:jpg|jpeg|png|webp)$/i;

function limitRequests(key, limit, now, count = 1) {
  let entry = rateLimitMap.get(key);
  if (!entry || now - entry.windowStart >= RATE_LIMIT_WINDOW_MS) {
    if (!entry && rateLimitMap.size >= MAX_RATE_LIMIT_ENTRIES) {
      for (const [k, v] of rateLimitMap.entries()) {
        if (now - v.windowStart >= RATE_LIMIT_WINDOW_MS) rateLimitMap.delete(k);
      }
      if (rateLimitMap.size >= MAX_RATE_LIMIT_ENTRIES) {
        rateLimitMap.delete(rateLimitMap.keys().next().value);
      }
    }
    entry = { count: 0, windowStart: now };
    rateLimitMap.set(key, entry);
  }
  entry.count += count;
  if (entry.count <= limit) return null;
  const seconds = Math.ceil((entry.windowStart + RATE_LIMIT_WINDOW_MS - now) / 1000);
  return {
    statusCode: 429,
    headers: { 'Retry-After': String(seconds), 'Cache-Control': 'no-store', 'Content-Type': 'application/json' },
    body: JSON.stringify({ error: 'Aguarde o próximo carregamento.', retryAfterSeconds: seconds })
  };
}

exports.handler = async function(event) {
  if (event.httpMethod !== 'GET') {
    return {
      statusCode: 405,
      body: 'Method Not Allowed'
    };
  }

  const headers = event.headers || {};
  const clientIp = getClientIp(headers);

  // 1. Bloqueio de Robôs por User-Agent
  if (isBlockedBot(headers)) {
    return {
      statusCode: 403,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Acesso automatizado não autorizado pelo sistema de proteção Palas WSI.' })
    };
  }

  // 2. Bloqueio de Cross-Site Scraping
  if (isCrossSiteRequest(headers)) {
    return {
      statusCode: 403,
      body: 'Acesso cross-origin bloqueado por política de segurança.'
    };
  }

  // 3. Rate Limiting Comportamental
  const now = Date.now();
  const params = event.queryStringParameters || {};
  const cols = Number(params.cols ?? 1), rows = Number(params.rows ?? 1);
  if (![1, 2].includes(cols) || ![1, 2].includes(rows)) return { statusCode: 400, body: 'Bloco inválido.' };
  const count = cols * rows;
  const networkLimit = limitRequests('network:' + clientIp, NETWORK_MAX, now, count);
  if (networkLimit) return networkLimit;

  // 4. Validação do Caminho do Azulejo
  const token = params.t || params.token;
  const tilePath = params.p || params.path;

  if (!tilePath) {
    return {
      statusCode: 400,
      body: 'Caminho do azulejo não especificado.'
    };
  }

  const normalizedPath = path.posix
    .normalize(String(tilePath).replace(/\\/g, '/'))
    .replace(/^\/+/, '')
    .replace(/^assets\/histologia\//, '');

  if (
    normalizedPath.includes('..') ||
    path.isAbsolute(normalizedPath) ||
    !VALID_TILE_PATH_REGEX.test(normalizedPath)
  ) {
    return {
      statusCode: 400,
      body: 'Caminho de azulejo inválido.'
    };
  }

  // 5. Validação Criptográfica Estrita do Ticket HMAC (sem exceções/bypass)
  let verification;
  try {
    verification = verifyTileToken(token, clientIp, now);
  } catch (err) {
    console.error('[TileProxy] Falha na configuração de chave:', err.message);
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Erro interno na verificação de segurança.' })
    };
  }

  if (!verification.valid) {
    return {
      statusCode: verification.statusCode,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: verification.error })
    };
  }

  // 5.1 Vínculo criptográfico entre o ticket de sessão e a pasta *_files solicitada
  const tileSlugMatch = normalizedPath.match(/^([a-zA-Z0-9._ -]+)_files\//);
  const requestedSlideSlug = tileSlugMatch ? tileSlugMatch[1] : '';
  if (!requestedSlideSlug || verification.laminaId !== requestedSlideSlug) {
    return {
      statusCode: 403,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Ticket de sessão não corresponde à lâmina solicitada.' })
    };
  }

  const sessionLimit = limitRequests('session:' + verification.sessionKey, SESSION_MAX, now, count);
  if (sessionLimit) return sessionLimit;

  const denied = { statusCode: 403, headers: { 'Cache-Control': 'no-store' }, body: 'Imagem indisponível.' };
  if (verification.grant.curator) {
    try {
      const user = await verifyFirebaseIdToken(getHeader(headers, 'authorization'), process.env.FIREBASE_PROJECT_ID || 'palas-atlas');
      if (user.sub !== verification.grant.curator) return denied;
    } catch { return denied; }
  } else {
    try {
      if (!await publishedDocument(requestedSlideSlug, verification.grant.document)) return denied;
    } catch { return { statusCode: 503, headers: { 'Cache-Control': 'no-store' }, body: 'Catálogo temporariamente indisponível.' }; }
  }

  if (params.cols !== undefined || params.rows !== undefined) {
    const [, prefix, x, y, ext] = normalizedPath.match(/^(.+\/)(\d+)_(\d+)(\.[\w]+)$/);
    const paths = [];
    for (let dy = 0; dy < rows; dy++) {
      for (let dx = 0; dx < cols; dx++) paths.push(prefix + (Number(x) + dx) + '_' + (Number(y) + dy) + ext);
    }
    const tiles = await Promise.all(paths.map(readTile));
    const result = {};
    for (const [i, tile] of tiles.entries()) {
      if (tile.statusCode === 200) result[paths[i]] = 'data:' + tile.headers['Content-Type'] + ';base64,' + tile.body;
    }
    const body = JSON.stringify(result);
    if (body.length > 5_000_000) return { statusCode: 413, body: 'Bloco grande demais.' };
    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin'
      },
      body
    };
  }
  return readTile(normalizedPath);
};

async function readTile(normalizedPath) {
  // 6. Resolução do Arquivo do Azulejo (Local no pacote ou Supabase Storage Privado)
  const localRoot = path.resolve('assets/histologia');
  const localFilePath = path.resolve(localRoot, normalizedPath);

  if (localFilePath.startsWith(localRoot + path.sep) && fs.existsSync(localFilePath)) {
    try {
      const buffer = fs.readFileSync(localFilePath);
      const ext = path.extname(localFilePath).toLowerCase();
      const contentType = ext === '.png' ? 'image/png' : (ext === '.webp' ? 'image/webp' : 'image/jpeg');

      return {
        statusCode: 200,
        headers: {
          'Content-Type': contentType,
          'Content-Length': buffer.length.toString(),
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
          'Cross-Origin-Resource-Policy': 'same-origin'
        },
        body: buffer.toString('base64'),
        isBase64Encoded: true
      };
    } catch (err) {
      console.error('[TileProxy] Erro ao ler azulejo local:', err);
    }
  }

  if (SUPABASE_URL && SERVICE_ROLE_KEY) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 4000) : null;
    try {
      const storageUrl = `${SUPABASE_URL}/storage/v1/object/laminas-dzi/${normalizedPath}`;
      const res = await fetch(storageUrl, {
        headers: {
          'Authorization': `Bearer ${SERVICE_ROLE_KEY}`,
          'apikey': SERVICE_ROLE_KEY
        },
        signal: controller ? controller.signal : undefined
      });

      if (res.ok) {
        const arrayBuf = await res.arrayBuffer();
        const buffer = Buffer.from(arrayBuf);
        const contentType = res.headers.get('content-type') || 'image/jpeg';

        return {
          statusCode: 200,
          headers: {
            'Content-Type': contentType,
            'Content-Length': buffer.length.toString(),
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
            'Cross-Origin-Resource-Policy': 'same-origin'
          },
          body: buffer.toString('base64'),
          isBase64Encoded: true
        };
      }
    } catch (err) {
      console.error('[TileProxy] Erro ao buscar azulejo no Supabase Storage:', err);
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }

  return {
    statusCode: 404,
    body: 'Azulejo não encontrado.'
  };
}
