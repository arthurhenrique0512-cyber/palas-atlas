const {
  isProductionRuntime,
  isDevEnvironment,
  getSigningKey,
  pseudonymizeIp,
  signVersionedTicket,
  verifyVersionedTicket,
  verifyAsymmetricJwtSignature
} = require('./crypto-provider');

/**
 * ============================================================================
 * PALAS ATLAS — UTILITÁRIOS DE SEGURANÇA SERVERLESS (WSI / AUTH)
 * ============================================================================
 * Compartilhado entre /api/tile-auth, /api/tile, /api/assets, /api/sync-supabase e slide-asset.
 * Toda a camada criptográfica está isolada em ./crypto-provider.js (cripto-agilidade).
 */

const BOT_USER_AGENTS = [
  'python-requests',
  'python-urllib',
  'aiohttp',
  'scrapy',
  'curl',
  'wget',
  'libwww-perl',
  'httpclient',
  'postmanruntime',
  'go-http-client'
];

const DEFAULT_ALLOWED_ORIGINS = [
  'https://palasatlas.com',
  'https://www.palasatlas.com'
];

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const ALLOWED_FIREBASE_JWT_ALGS = (process.env.FIREBASE_JWT_ALLOWED_ALGS || 'RS256')
  .split(',')
  .map((a) => a.trim())
  .filter(Boolean);

let cachedCerts = null;
let certsExpiresAt = 0;

function getHeader(headers, name) {
  if (!headers || typeof headers !== 'object') return '';
  const target = String(name).toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === target) {
      return String(headers[key] || '');
    }
  }
  return '';
}

function getClientIp(headers) {
  const netlifyIp = getHeader(headers, 'x-nf-client-connection-ip').trim();
  if (netlifyIp) {
    return netlifyIp.split(',')[0].trim();
  }

  // Em produção Netlify, nunca confiar em cabeçalhos forjáveis pelo cliente
  if (isProductionRuntime()) {
    return 'unknown';
  }

  const raw =
    getHeader(headers, 'client-ip') ||
    getHeader(headers, 'x-forwarded-for') ||
    '127.0.0.1';
  return raw.split(',')[0].trim();
}

function hashIp(clientIp) {
  return pseudonymizeIp(clientIp);
}

function isBlockedBot(headers) {
  const userAgent = getHeader(headers, 'user-agent').toLowerCase();
  return BOT_USER_AGENTS.some((bot) => userAgent.includes(bot));
}

function isCrossSiteRequest(headers) {
  const secFetchSite = getHeader(headers, 'sec-fetch-site').toLowerCase();
  return secFetchSite === 'cross-site';
}

function getAllowedCorsOrigin(headers) {
  const origin = getHeader(headers, 'origin').trim();
  if (!origin) return null;

  if (DEFAULT_ALLOWED_ORIGINS.includes(origin)) {
    return origin;
  }
  if (/^https:\/\/([a-z0-9-]+--)?palasatlas\.netlify\.app$/i.test(origin)) {
    return origin;
  }
  if (isDevEnvironment() && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
    return origin;
  }
  return null;
}

function signTileToken(laminaId, clientIp, ttlMs = 15 * 60 * 1000, grant = {}) {
  return signVersionedTicket(laminaId, clientIp, ttlMs, grant);
}

function verifyTileToken(token, clientIp, now = Date.now()) {
  return verifyVersionedTicket(token, clientIp, now);
}

async function fetchFirebasePublicCerts() {
  const now = Date.now();
  if (cachedCerts && now < certsExpiresAt) {
    return cachedCerts;
  }

  const res = await fetch(FIREBASE_CERTS_URL);
  if (!res.ok) {
    throw new Error(`Falha ao consultar certificados públicos do Firebase (${res.status}).`);
  }

  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600 * 1000;

  cachedCerts = await res.json();
  certsExpiresAt = now + Math.max(60 * 1000, maxAgeMs);
  return cachedCerts;
}

function decodeBase64UrlJson(segment) {
  return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
}

/**
 * Verifica criptograficamente um Firebase ID Token via camada cripto-ágil
 * e delega a decisão de curadoria às regras oficiais do Firestore.
 */
async function verifyFirebaseIdToken(authHeader, projectId = 'palas-atlas') {
  if (!authHeader || !/^Bearer\s+/i.test(authHeader)) {
    throw new Error('Cabeçalho Authorization Bearer ausente.');
  }

  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  const segments = token.split('.');
  if (segments.length !== 3) {
    throw new Error('Formato JWT inválido.');
  }

  const [headerB64, payloadB64, signatureB64] = segments;
  const header = decodeBase64UrlJson(headerB64);
  const payload = decodeBase64UrlJson(payloadB64);

  if (
    typeof header.alg !== 'string' ||
    !ALLOWED_FIREBASE_JWT_ALGS.includes(header.alg) ||
    typeof header.kid !== 'string' ||
    !header.kid
  ) {
    throw new Error('Algoritmo ou identificador de chave JWT inválido.');
  }

  const certs = await fetchFirebasePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Certificado público correspondente ao token não encontrado.');
  }

  const signatureBuf = Buffer.from(signatureB64, 'base64url');
  const sigValid = verifyAsymmetricJwtSignature(
    header.alg,
    certPem,
    `${headerB64}.${payloadB64}`,
    signatureBuf,
    ALLOWED_FIREBASE_JWT_ALGS
  );
  if (!sigValid) {
    throw new Error('Assinatura do token Firebase inválida.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  if (payload.aud !== projectId) {
    throw new Error('Audience do token incompatível com o projeto.');
  }
  if (payload.iss !== expectedIssuer) {
    throw new Error('Emissor do token incompatível com o Firebase.');
  }
  if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) {
    throw new Error('Identificador de usuário (sub) inválido.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Sessão expirada. Faça login novamente no painel.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Token emitido no futuro.');
  }
  if (payload.auth_time !== undefined && (typeof payload.auth_time !== 'number' || payload.auth_time > nowSec + 300)) {
    throw new Error('Carimbo de autenticação (auth_time) inválido.');
  }
  if (payload.email_verified === false) {
    throw new Error('E-mail do curador não verificado.');
  }
  if (payload.firebase?.sign_in_provider === 'anonymous' || payload.admin !== true) {
    throw new Error('Acesso restrito a curadores designados.');
  }

  // O próprio Firestore decide com as mesmas regras de uma gravação no CMS.
  // A máscara evita transportar a lista de e-mails para as funções.
  const policyUrl = 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(projectId)
    + '/databases/(default)/documents/curadoria/politica?mask.fieldPaths=modo';
  const access = await fetch(policyUrl, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(4500) });
  if (!access.ok) throw new Error('Conta sem acesso à política de curadoria.');

  return payload;
}

module.exports = {
  isProductionRuntime,
  isDevEnvironment,
  getHeader,
  getClientIp,
  hashIp,
  isBlockedBot,
  isCrossSiteRequest,
  getAllowedCorsOrigin,
  getSigningKey,
  signTileToken,
  verifyTileToken,
  verifyFirebaseIdToken
};
