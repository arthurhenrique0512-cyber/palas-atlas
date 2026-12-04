import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

test('a mesma autorização controla o CMS, a sincronização e a imagem privada mesmo após emitir o ticket', async t => {
  const project = 'demo-palas-regressoes';
  const settings = {
    FIREBASE_PROJECT_ID: project,
    SUPABASE_SERVICE_ROLE_KEY: 'chave-local-de-teste',
    NEXT_PUBLIC_SUPABASE_URL: 'https://banco.invalid'
  };
  for (const [key, value] of Object.entries(settings)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const sync = require('../../netlify/functions/sync-supabase.js').handler;
  const auth = require('../../netlify/functions/tile-auth.js').handler;
  const tile = require('../../netlify/functions/tile-proxy.js').handler;
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  function session(uid) {
    const now = Math.floor(Date.now() / 1000);
    const claims = { sub: uid, admin: true, aud: project, iss: 'https://securetoken.google.com/' + project,
      iat: now, exp: now + 3600, firebase: { sign_in_provider: 'password' } };
    const data = b64({ alg: 'RS256', kid: 'teste' }) + '.' + b64(claims);
    return 'Bearer ' + data + '.' + sign('RSA-SHA256', Buffer.from(data), privateKey).toString('base64url');
  }
  const first = session('curador-a'), second = session('curador-b');
  const users = new Set([first, second]);
  let accepted = true;
  const writes = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.startsWith('https://www.googleapis.com/robot/')) {
      return Response.json({ teste: publicKey.export({ type: 'spki', format: 'pem' }) });
    }
    if (url.includes('/documents/curadoria/politica?')) {
      return new Response('{}', { status: users.has(options.headers.Authorization) ? 200 : 403 });
    }
    if (url.endsWith(':runQuery')) return Response.json([]);
    if (url.includes('/documents/laminas/')) return new Response(null, {status:404});
    assert.equal(url, 'https://banco.invalid/rest/v1/rpc/sincronizar_lamina');
    writes.push(JSON.parse(options.body));
    return Response.json(accepted);
  });
  const slide = 'lamina-real1';
  const get = (bearer, queryStringParameters = {}) => ({
    httpMethod: 'GET', headers: bearer ? { Authorization: bearer } : {}, queryStringParameters
  });
  const post = () => sync({ ...get(first), httpMethod: 'POST',
    body: JSON.stringify({ laminaId: slide, revision: 3, removed: true }) });
  assert.equal(JSON.parse((await sync(get(first))).body).curator, true);
  const issued = await auth(get(first, { id: slide }));
  assert.equal(issued.statusCode, 200);
  const ticket = JSON.parse(issued.body);
  assert.equal(ticket.curator, true);
  const read = bearer => tile(get(bearer, { t: ticket.token, p: slide + '_files/0/0_0.jpg' }));
  assert.equal((await read(first)).statusCode, 200);
  assert.equal((await read()).statusCode, 403);
  assert.equal((await read(second)).statusCode, 403);
  const saved = await post();
  const mismatch = await sync({ ...get(first), httpMethod:'POST',
    body:JSON.stringify({ laminaId:slide, revision:8, laminaData:{revisaoEditorial:7} }) });
  assert.equal(mismatch.statusCode, 409);
  assert.equal(writes.length, 1);
  assert.deepEqual(JSON.parse(saved.body), { success: true, laminaId: slide, revision: 3 });
  assert.deepEqual(writes[0], { p_id: slide, p_revision: 3, p_documento: null });
  accepted = false;
  const stale = await post();
  assert.equal(stale.statusCode, 409);
  assert.equal(JSON.parse(stale.body).success, false);
  users.delete(first);
  assert.equal((await sync(get(first))).statusCode, 401);
  assert.equal((await post()).statusCode, 401);
  assert.equal(writes.length, 2);
  assert.equal((await read(first)).statusCode, 403);
  assert.equal((await auth(get(first, { id: slide }))).statusCode, 403);
});
