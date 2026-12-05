const crypto = require('crypto');

/**
 * ============================================================================
 * PALAS ATLAS — PROVEDOR CRIPTO-ÁGIL & PRONTIDÃO PÓS-QUÂNTICA (PQC)
 * ============================================================================
 * Isola toda a criptografia do backend em uma camada abstrata e versionada:
 *  - Rotação de chaves sem downtime via PALAS_SECURITY_KEYS_JSON (múltiplos kids)
 *  - Fail-closed em produção (nenhum segredo literal hardcoded)
 *  - Derivação HKDF-SHA256 com separação de domínio por finalidade
 *  - Envelope versionado v2.<kid>.<alg>.<payload>.<mac> com algoritmos ágeis
 *    (HMAC-SHA256, HMAC-SHA3-256, HMAC-SHA512 — resistentes a Grover >= 128 bits)
 *  - Verificador assimétrico de JWT desacoplado por tabela de algoritmos,
 *    preparado para adoção futura de ML-DSA (NIST FIPS 204)
 */

const MIN_SECRET_LENGTH = 32;
const TOKEN_VERSION = 'v2';

const SUPPORTED_MAC_ALGS = Object.freeze({
  hs256:   { nodeAlg: 'sha256',   digestBytes: 32 },
  hs3_256: { nodeAlg: 'sha3-256', digestBytes: 32 },
  hs512:   { nodeAlg: 'sha512',   digestBytes: 64 }
});

const JWT_SIGNATURE_VERIFIERS = Object.freeze({
  RS256: (certPem, signingInput, sigBuf) => {
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(signingInput);
    verifier.end();
    return verifier.verify(certPem, sigBuf);
  },
  ES256: (certPem, signingInput, sigBuf) => {
    const verifier = crypto.createVerify('SHA256');
    verifier.update(signingInput);
    verifier.end();
    return verifier.verify({ key: certPem, dsaEncoding: 'ieee-p1363' }, sigBuf);
  },
  EdDSA: (certPem, signingInput, sigBuf) => {
    return crypto.verify(null, Buffer.from(signingInput, 'utf8'), certPem, sigBuf);
  }
  // Extensão futura PQC (NIST FIPS 204):
  // 'ML-DSA-65': (pubKey, signingInput, sigBuf) => crypto.verify(null, Buffer.from(signingInput, 'utf8'), pubKey, sigBuf),
  // 'ML-DSA-87': (pubKey, signingInput, sigBuf) => crypto.verify(null, Buffer.from(signingInput, 'utf8'), pubKey, sigBuf),
});

let _ephemeralDevSecret = null;
let _warnedDevKey = false;

function isProductionRuntime() {
  if (process.env.NETLIFY_DEV === 'true' || process.env.PALAS_LOCAL_SERVER === 'true') {
    return false;
  }
  return Boolean(
    process.env.CONTEXT === 'production' ||
    process.env.CONTEXT === 'deploy-preview' ||
    process.env.CONTEXT === 'branch-deploy' ||
    process.env.NETLIFY === 'true' ||
    process.env.AWS_LAMBDA_FUNCTION_NAME
  );
}

function isDevEnvironment() {
  return !isProductionRuntime();
}

function getDefaultMacAlg() {
  const configured = String(process.env.PALAS_MAC_ALG || 'hs256').trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(SUPPORTED_MAC_ALGS, configured)) {
    return configured;
  }
  return 'hs256';
}

function getKeyRing() {
  const keysJson = process.env.PALAS_SECURITY_KEYS_JSON;
  if (typeof keysJson === 'string' && keysJson.trim()) {
    let parsed;
    try {
      parsed = JSON.parse(keysJson);
    } catch {
      throw new Error('PALAS_SECURITY_KEYS_JSON contém JSON inválido.');
    }

    const keysMap = new Map();
    const rawKeys = parsed && typeof parsed.keys === 'object' && parsed.keys ? parsed.keys : {};
    for (const [kid, secret] of Object.entries(rawKeys)) {
      if (
        /^[a-zA-Z0-9._-]{1,32}$/.test(kid) &&
        typeof secret === 'string' &&
        secret.trim().length >= MIN_SECRET_LENGTH
      ) {
        keysMap.set(kid, Buffer.from(secret.trim(), 'utf8'));
      }
    }

    const activeKid = String(parsed?.activeKid || '').trim();
    if (!activeKid || !keysMap.has(activeKid)) {
      throw new Error('PALAS_SECURITY_KEYS_JSON deve definir activeKid correspondente a uma chave válida (>= 32 chars).');
    }
    return { activeKid, keys: keysMap };
  }

  const singleSecret = process.env.PALAS_SECURITY_SECRET;
  if (typeof singleSecret === 'string' && singleSecret.trim().length >= MIN_SECRET_LENGTH) {
    const keysMap = new Map([['k1', Buffer.from(singleSecret.trim(), 'utf8')]]);
    return { activeKid: 'k1', keys: keysMap };
  }

  if (isDevEnvironment()) {
    if (!_ephemeralDevSecret) {
      _ephemeralDevSecret = crypto.randomBytes(32);
    }
    if (!_warnedDevKey) {
      _warnedDevKey = true;
      console.warn('[CryptoProvider] PALAS_SECURITY_SECRET ausente em dev; usando chave efêmera CSPRNG por processo.');
    }
    return { activeKid: 'dev', keys: new Map([['dev', _ephemeralDevSecret]]) };
  }

  throw new Error('PALAS_SECURITY_SECRET ou PALAS_SECURITY_KEYS_JSON ausente ou com entropia insuficiente (mínimo 32 caracteres).');
}

function derivePurposeKey(masterKeyBuf, purpose, lengthBytes = 32) {
  if (typeof crypto.hkdfSync === 'function') {
    return Buffer.from(
      crypto.hkdfSync(
        'sha256',
        masterKeyBuf,
        Buffer.from('palas-atlas-hkdf-salt-v2', 'utf8'),
        Buffer.from(`palas-atlas:${purpose}`, 'utf8'),
        lengthBytes
      )
    );
  }
  return crypto
    .createHmac('sha256', `palas-atlas:${purpose}`)
    .update(masterKeyBuf)
    .digest();
}

function getSigningKey(purpose = 'wsi-ticket-v2', requestedKid = null) {
  const ring = getKeyRing();
  const kid = requestedKid || ring.activeKid;
  const masterKeyBuf = ring.keys.get(kid);
  if (!masterKeyBuf) return null;
  return {
    kid,
    key: derivePurposeKey(masterKeyBuf, purpose, 32)
  };
}

function computeMac(algId, keyBuf, message) {
  const spec = SUPPORTED_MAC_ALGS[algId];
  if (!spec) {
    throw new Error(`Algoritmo MAC não suportado: ${algId}`);
  }
  return crypto.createHmac(spec.nodeAlg, keyBuf).update(message).digest();
}

function timingSafeBufferEqual(a, b) {
  if (!Buffer.isBuffer(a) || !Buffer.isBuffer(b) || a.length !== b.length || a.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

function timingSafeHexEqual(a, b) {
  if (
    typeof a !== 'string' ||
    typeof b !== 'string' ||
    a.length !== b.length ||
    a.length === 0 ||
    a.length % 2 !== 0 ||
    !/^[0-9a-f]+$/i.test(a) ||
    !/^[0-9a-f]+$/i.test(b)
  ) {
    return false;
  }
  try {
    return timingSafeBufferEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

function pseudonymizeIp(clientIp, requestedKid = null) {
  const resolved = getSigningKey('ip-privacy-v2', requestedKid);
  if (!resolved) {
    throw new Error('Chave de pseudonimização indisponível para o kid informado.');
  }
  return crypto
    .createHmac('sha256', resolved.key)
    .update(String(clientIp || 'unknown'))
    .digest('hex')
    .substring(0, 32);
}

function signVersionedTicket(laminaId, clientIp, ttlMs = 15 * 60 * 1000, grant = {}) {
  const alg = getDefaultMacAlg();
  const resolved = getSigningKey('wsi-ticket-v2');
  const ipHash = pseudonymizeIp(clientIp, resolved.kid);
  const expiresAt = Date.now() + ttlMs;
  const safeGrant = grant && typeof grant === 'object' && !Array.isArray(grant) ? grant : {};

  const payloadB64 = Buffer.from(
    JSON.stringify({
      sid: laminaId,
      iph: ipHash,
      exp: expiresAt,
      jti: crypto.randomUUID(),
      gr: safeGrant
    }),
    'utf8'
  ).toString('base64url');

  const signingInput = `${TOKEN_VERSION}.${resolved.kid}.${alg}.${payloadB64}`;
  const macB64 = computeMac(alg, resolved.key, signingInput).toString('base64url');

  return {
    token: `${signingInput}.${macB64}`,
    expiresAt,
    kid: resolved.kid,
    alg,
    version: TOKEN_VERSION
  };
}

function verifyVersionedTicket(token, clientIp, now = Date.now()) {
  if (!token || typeof token !== 'string') {
    return { valid: false, statusCode: 401, error: 'Token de autorização do azulejo obrigatório.' };
  }

  const segments = token.split('.');
  if (segments.length !== 5 || segments[0] !== TOKEN_VERSION) {
    return { valid: false, statusCode: 401, error: 'Formato ou versão do ticket de azulejo inválido.' };
  }

  const [version, kid, alg, payloadB64, macB64] = segments;
  if (!/^[a-zA-Z0-9._-]{1,32}$/.test(kid)) {
    return { valid: false, statusCode: 401, error: 'Identificador de chave (kid) inválido.' };
  }
  if (!Object.prototype.hasOwnProperty.call(SUPPORTED_MAC_ALGS, alg)) {
    return { valid: false, statusCode: 401, error: 'Algoritmo criptográfico do ticket não suportado.' };
  }

  const resolved = getSigningKey('wsi-ticket-v2', kid);
  if (!resolved) {
    return { valid: false, statusCode: 401, error: 'Chave de assinatura do ticket revogada ou desconhecida.' };
  }

  let providedMac;
  try {
    providedMac = Buffer.from(macB64, 'base64url');
  } catch {
    return { valid: false, statusCode: 401, error: 'Assinatura do ticket malformada.' };
  }

  const signingInput = `${version}.${kid}.${alg}.${payloadB64}`;
  const expectedMac = computeMac(alg, resolved.key, signingInput);
  if (!timingSafeBufferEqual(providedMac, expectedMac)) {
    return { valid: false, statusCode: 401, error: 'Assinatura criptográfica do ticket inválida ou adulterada.' };
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return { valid: false, statusCode: 401, error: 'Payload do ticket de azulejo inválido.' };
  }

  const laminaId = typeof payload?.sid === 'string' ? payload.sid : '';
  const ipHash = typeof payload?.iph === 'string' ? payload.iph : '';
  const expiresAt = Number(payload?.exp);
  const grant = payload?.gr && typeof payload.gr === 'object' && !Array.isArray(payload.gr) ? payload.gr : {};

  if (!laminaId || !ipHash || !Number.isFinite(expiresAt)) {
    return { valid: false, statusCode: 401, error: 'Campos obrigatórios do ticket ausentes ou inválidos.' };
  }
  if (now > expiresAt) {
    return { valid: false, statusCode: 401, error: 'Ticket de visualização expirado. Atualize a lâmina.' };
  }

  if (clientIp) {
    const expectedIpHash = pseudonymizeIp(clientIp, kid);
    if (!timingSafeHexEqual(ipHash, expectedIpHash)) {
      return { valid: false, statusCode: 401, error: 'Ticket não corresponde à sessão de origem.' };
    }
  }

  return {
    valid: true,
    laminaId,
    expiresAt,
    sessionKey: macB64,
    grant,
    kid,
    alg,
    version
  };
}

function verifyAsymmetricJwtSignature(alg, certPem, signingInput, signatureBuf, allowedAlgs = ['RS256']) {
  if (typeof alg !== 'string' || !allowedAlgs.includes(alg)) {
    return false;
  }
  const verifyFn = JWT_SIGNATURE_VERIFIERS[alg];
  if (typeof verifyFn !== 'function') {
    return false;
  }
  try {
    return Boolean(verifyFn(certPem, signingInput, signatureBuf));
  } catch {
    return false;
  }
}

module.exports = {
  TOKEN_VERSION,
  SUPPORTED_MAC_ALGS,
  isProductionRuntime,
  isDevEnvironment,
  getDefaultMacAlg,
  getKeyRing,
  getSigningKey,
  timingSafeHexEqual,
  pseudonymizeIp,
  signVersionedTicket,
  verifyVersionedTicket,
  verifyAsymmetricJwtSignature
};
