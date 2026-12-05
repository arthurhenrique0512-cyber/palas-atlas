import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const cryptoProvider = require('../../netlify/functions/_shared/crypto-provider.js');
const wsi = require('../../netlify/functions/_shared/wsi-security.js');

test('cripto-agilidade: rotação zero-downtime de chaves (k1 -> k2), revogação e troca para HMAC-SHA3-256', (t) => {
  const saved = {
    PALAS_SECURITY_KEYS_JSON: process.env.PALAS_SECURITY_KEYS_JSON,
    PALAS_SECURITY_SECRET: process.env.PALAS_SECURITY_SECRET,
    PALAS_MAC_ALG: process.env.PALAS_MAC_ALG,
    CONTEXT: process.env.CONTEXT
  };
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  const k1 = 'k1-' + 'a'.repeat(40);
  const k2 = 'k2-' + 'b'.repeat(40);
  delete process.env.PALAS_SECURITY_SECRET;

  // 1. Assina com k1 + grant preservado
  process.env.PALAS_SECURITY_KEYS_JSON = JSON.stringify({ activeKid: 'k1', keys: { k1 } });
  const t1 = cryptoProvider.signVersionedTicket('lamina-real1', '198.51.100.10', 60_000, { document: 'doc-1' });
  assert.equal(t1.kid, 'k1');
  assert.equal(t1.token.split('.')[0], 'v2');

  // 2. Promove activeKid=k2 mantendo k1 (zero-downtime)
  process.env.PALAS_SECURITY_KEYS_JSON = JSON.stringify({ activeKid: 'k2', keys: { k1, k2 } });
  const v1 = cryptoProvider.verifyVersionedTicket(t1.token, '198.51.100.10');
  assert.equal(v1.valid, true);
  assert.equal(v1.kid, 'k1');
  assert.deepEqual(v1.grant, { document: 'doc-1' });

  const t2 = cryptoProvider.signVersionedTicket('lamina-real1', '198.51.100.10');
  assert.equal(t2.kid, 'k2');

  // 3. Revoga k1 -> rejeita ticket antigo
  process.env.PALAS_SECURITY_KEYS_JSON = JSON.stringify({ activeKid: 'k2', keys: { k2 } });
  const vRevoked = cryptoProvider.verifyVersionedTicket(t1.token, '198.51.100.10');
  assert.equal(vRevoked.valid, false);
  assert.equal(vRevoked.statusCode, 401);

  // 4. Alternância para HMAC-SHA3-256 (hs3_256)
  process.env.PALAS_MAC_ALG = 'hs3_256';
  const tSha3 = cryptoProvider.signVersionedTicket('lamina-real1', '198.51.100.10');
  const vSha3 = cryptoProvider.verifyVersionedTicket(tSha3.token, '198.51.100.10');
  assert.equal(tSha3.alg, 'hs3_256');
  assert.equal(vSha3.valid, true);

  // 5. Fail-closed em produção sem chave configurada + CORS/IP estritos
  delete process.env.PALAS_SECURITY_KEYS_JSON;
  delete process.env.PALAS_SECURITY_SECRET;
  process.env.CONTEXT = 'production';
  assert.throws(() => cryptoProvider.getSigningKey(), /PALAS_SECURITY_SECRET/);
  assert.equal(wsi.getAllowedCorsOrigin({ origin: 'http://localhost:8080' }), null);
  assert.equal(wsi.getClientIp({ 'x-forwarded-for': '1.2.3.4' }), 'unknown');
});

test('hardening estático: SRI em CDNs, HSTS/CSP no netlify.toml e ausência de Math.random em slide-security', () => {
  for (const htmlFile of ['index.html', 'microscopio.html']) {
    const html = fs.readFileSync(new URL('../../' + htmlFile, import.meta.url), 'utf8');
    assert.ok(!html.includes('firebasejs/8.10.1'), `${htmlFile} não deve usar Firebase v8 EOL`);
    const extScripts = html.match(/<script[^>]+src="https:\/\/[^"]+"[^>]*>/g) || [];
    assert.ok(extScripts.length >= 5, `${htmlFile} deve declarar scripts CDN`);
    for (const tag of extScripts) {
      assert.ok(tag.includes('integrity="sha384-'), `SRI ausente em ${tag}`);
      assert.ok(tag.includes('crossorigin="anonymous"'), `crossorigin ausente em ${tag}`);
    }
  }

  const toml = fs.readFileSync(new URL('../../netlify.toml', import.meta.url), 'utf8');
  assert.ok(toml.includes('Strict-Transport-Security ='));
  assert.ok(toml.includes('Content-Security-Policy ='));

  const slideSec = fs.readFileSync(new URL('../../js/slide-security.js', import.meta.url), 'utf8');
  assert.ok(!slideSec.includes('Math.random('));
});
