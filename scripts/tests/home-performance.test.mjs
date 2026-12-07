import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const homeSlides = require('../../netlify/functions/home-slides.js');
const slideAsset = require('../../netlify/functions/slide-asset.js');

test('home-slides entrega lâminas ativas ordenadas com cabeçalhos de cache CDN e bloqueia bots/cross-site', async t => {
  const firestoreRows = [
    {
      document: {
        name: 'projects/palas-atlas/databases/(default)/documents/laminas/inativa-1',
        fields: {
          status: { stringValue: 'inativa' },
          nome: { stringValue: 'Lâmina Oculta' },
          imagemUrl: { stringValue: 'lamina-real1.dzi' }
        }
      }
    },
    {
      document: {
        name: 'projects/palas-atlas/databases/(default)/documents/laminas/a3oRvXvJpMKAtU2RE85q',
        fields: {
          status: { stringValue: 'ativa' },
          nome: { stringValue: 'Pele Espessa' },
          disciplina: { stringValue: 'histologia' },
          topico: { stringValue: 'epitelial' },
          coloracao: { stringValue: 'H&E' },
          maxMagnification: { integerValue: '40' },
          imagemUrl: { stringValue: 'assets/histologia/lamina-real1.dzi' },
          acessos: { integerValue: '12' }
        }
      }
    },
    {
      document: {
        name: 'projects/palas-atlas/databases/(default)/documents/laminas/cw3XGCgUwN71XdlwkUe5',
        fields: {
          status: { stringValue: 'ativa' },
          nome: { stringValue: 'Osso Maduro 40x' },
          disciplina: { stringValue: 'histologia' },
          topico: { stringValue: 'osseo' },
          coloracao: { stringValue: 'Desgaste' },
          maxMagnification: { integerValue: '40' },
          imagemUrl: { stringValue: 'assets/histologia/osso_maduro_desgaste_ct_3.0.dzi' },
          acessos: { integerValue: '48' }
        }
      }
    }
  ];

  t.mock.method(globalThis, 'fetch', async url => {
    assert.match(String(url), /^https:\/\/firestore\.googleapis\.com\//);
    return Response.json(firestoreRows);
  });

  const okRes = await homeSlides.handler({
    httpMethod: 'GET',
    headers: { 'user-agent': 'Mozilla/5.0' }
  });
  assert.equal(okRes.statusCode, 200);
  assert.match(okRes.headers['Netlify-CDN-Cache-Control'], /s-maxage=120/);
  assert.match(okRes.headers['Netlify-CDN-Cache-Control'], /durable/);
  assert.match(okRes.headers['Cache-Control'], /public, max-age=60/);
  assert.equal(okRes.headers['Netlify-Vary'], 'header=Sec-Fetch-Site');
  assert.equal(okRes.headers['Netlify-Cache-Tag'], 'home-slides');

  const payload = JSON.parse(okRes.body);
  assert.equal(payload.total, 2);
  // cw3XGCgUwN71XdlwkUe5 tem prioridade sobre a3oRvXvJpMKAtU2RE85q em ORDEM_PRIORITARIA
  assert.deepEqual(payload.slides.map(s => s.id), ['cw3XGCgUwN71XdlwkUe5', 'a3oRvXvJpMKAtU2RE85q']);
  assert.equal(
    payload.slides[0].previewUrl,
    '/assets/histologia/osso_maduro_desgaste_ct_3.0-preview.jpg?doc=cw3XGCgUwN71XdlwkUe5'
  );
  assert.equal(
    payload.slides[1].previewUrl,
    '/assets/histologia/lamina-real1-preview.jpg?doc=a3oRvXvJpMKAtU2RE85q'
  );

  const botRes = await homeSlides.handler({
    httpMethod: 'GET',
    headers: { 'user-agent': 'curl/8.0' }
  });
  assert.equal(botRes.statusCode, 403);
  assert.equal(botRes.headers['Cache-Control'], 'private, no-store');

  const crossRes = await homeSlides.handler({
    httpMethod: 'GET',
    headers: { 'sec-fetch-site': 'cross-site' }
  });
  assert.equal(crossRes.statusCode, 403);
  assert.equal(crossRes.headers['Cache-Control'], 'private, no-store');
});

test('slide-asset aplica cache público com ETag/304 e mantém bypass privado para curadores', async t => {
  const project = 'palas-atlas';
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const b64 = val => Buffer.from(JSON.stringify(val)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const jwtHeader = b64({ alg: 'RS256', kid: 'kid-test' });
  const jwtPayload = b64({
    sub: 'curador-1',
    admin: true,
    aud: project,
    iss: `https://securetoken.google.com/${project}`,
    iat: now,
    exp: now + 3600,
    firebase: { sign_in_provider: 'password' }
  });
  const bearer = `Bearer ${jwtHeader}.${jwtPayload}.${sign('RSA-SHA256', Buffer.from(`${jwtHeader}.${jwtPayload}`), privateKey).toString('base64url')}`;

  let slideStatus = 'ativa';
  t.mock.method(globalThis, 'fetch', async url => {
    const target = String(url);
    if (target.startsWith('https://www.googleapis.com/robot/')) {
      return Response.json({ 'kid-test': publicKey.export({ type: 'spki', format: 'pem' }) });
    }
    if (target.includes('/documents/curadoria/politica?')) {
      return Response.json({ fields: { modo: { stringValue: 'restrito' } } });
    }
    return Response.json({
      name: `projects/${project}/databases/(default)/documents/laminas/a3oRvXvJpMKAtU2RE85q`,
      fields: {
        status: { stringValue: slideStatus },
        imagemUrl: { stringValue: 'lamina-real1.dzi' }
      }
    });
  });

  const pubRes = await slideAsset.handler({
    httpMethod: 'GET',
    headers: { 'user-agent': 'Mozilla/5.0' },
    path: '/assets/histologia/lamina-real1-preview.jpg',
    queryStringParameters: { doc: 'a3oRvXvJpMKAtU2RE85q' }
  });
  assert.equal(pubRes.statusCode, 200);
  assert.match(pubRes.headers['Netlify-CDN-Cache-Control'], /s-maxage=300/);
  assert.match(pubRes.headers['Cache-Control'], /public, max-age=300/);
  assert.equal(pubRes.headers['Netlify-Vary'], 'query=doc|file, header=Sec-Fetch-Site|Authorization');
  assert.equal(pubRes.headers['Netlify-Cache-Tag'], 'slide-assets,slide-a3oRvXvJpMKAtU2RE85q');
  assert.ok(pubRes.headers['ETag']);
  assert.equal(pubRes.isBase64Encoded, true);

  const notModified = await slideAsset.handler({
    httpMethod: 'GET',
    headers: { 'user-agent': 'Mozilla/5.0', 'if-none-match': pubRes.headers['ETag'] },
    path: '/assets/histologia/lamina-real1-preview.jpg',
    queryStringParameters: { doc: 'a3oRvXvJpMKAtU2RE85q' }
  });
  assert.equal(notModified.statusCode, 304);
  assert.equal(notModified.body, '');
  assert.equal(notModified.headers['ETag'], pubRes.headers['ETag']);

  slideStatus = 'inativa';
  const curatorRes = await slideAsset.handler({
    httpMethod: 'GET',
    headers: { 'user-agent': 'Mozilla/5.0', authorization: bearer },
    path: '/assets/histologia/lamina-real1-preview.jpg',
    queryStringParameters: { doc: 'a3oRvXvJpMKAtU2RE85q' }
  });
  assert.equal(curatorRes.statusCode, 200);
  assert.equal(curatorRes.headers['Cache-Control'], 'private, no-store');
  assert.equal(curatorRes.headers['Netlify-CDN-Cache-Control'], undefined);

  const badCurator = await slideAsset.handler({
    httpMethod: 'GET',
    headers: { 'user-agent': 'Mozilla/5.0', authorization: 'Bearer invalid.token.here' },
    path: '/assets/histologia/lamina-real1-preview.jpg',
    queryStringParameters: { doc: 'a3oRvXvJpMKAtU2RE85q' }
  });
  assert.equal(badCurator.statusCode, 403);
  assert.equal(badCurator.headers['Cache-Control'], 'private, no-store');
});

test('netlify.toml roteia /api/home-slides e preserva ordem de regras de segurança', async () => {
  const toml = await readFile(new URL('../../netlify.toml', import.meta.url), 'utf8');
  const idxHomeSlides = toml.indexOf('from = "/api/home-slides"');
  const idxManifest = toml.indexOf('from = "/assets/histologia/manifest.json"');
  const idxFile = toml.indexOf('from = "/assets/histologia/:file"');
  const idxFolder = toml.indexOf('from = "/assets/histologia/:folder/*"');

  assert.ok(idxHomeSlides > -1, 'redirect /api/home-slides ausente');
  assert.match(toml, /to\s*=\s*"\/\.netlify\/functions\/home-slides"/);
  assert.ok(idxManifest > idxHomeSlides);
  assert.ok(idxFile > idxManifest);
  assert.ok(idxFolder > idxFile);
});

test('todas as prévias de lâminas são JPEGs válidos abaixo de 160 KB', async () => {
  const dirUrl = new URL('../../assets/histologia/', import.meta.url);
  const files = (await readdir(dirUrl)).filter(f => f.endsWith('-preview.jpg'));
  assert.ok(files.length >= 6, 'esperadas pelo menos 6 prévias de lâminas');
  for (const file of files) {
    const fileUrl = new URL(file, dirUrl);
    const info = await stat(fileUrl);
    assert.ok(info.size <= 160 * 1024, `${file} excede 160 KB (${info.size} bytes)`);
    const bytes = await readFile(fileUrl);
    assert.equal(bytes[0], 0xff, `${file} não inicia com marcador JPEG`);
    assert.equal(bytes[1], 0xd8, `${file} não inicia com marcador SOI JPEG`);
  }
});

test('index.html hidrata imagens da Home via /api/home-slides e cache SWR em localStorage', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext();
  const page = await context.newPage();

  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));

  const apiPayload = {
    generatedAt: new Date().toISOString(),
    total: 2,
    slides: [
      {
        id: 'cw3XGCgUwN71XdlwkUe5',
        previewUrl: '/assets/histologia/osso_maduro_desgaste_ct_3.0-preview.jpg?doc=cw3XGCgUwN71XdlwkUe5',
        data: {
          status: 'ativa',
          nome: 'Osso Maduro 40x',
          disciplina: 'histologia',
          topico: 'osseo',
          coloracao: 'Desgaste',
          maxMagnification: 40,
          imagemUrl: 'assets/histologia/osso_maduro_desgaste_ct_3.0.dzi',
          acessos: 50
        }
      },
      {
        id: 'a3oRvXvJpMKAtU2RE85q',
        previewUrl: '/assets/histologia/lamina-real1-preview.jpg?doc=a3oRvXvJpMKAtU2RE85q',
        data: {
          status: 'ativa',
          nome: 'Pele Espessa',
          disciplina: 'histologia',
          topico: 'epitelial',
          coloracao: 'H&E',
          maxMagnification: 40,
          imagemUrl: 'assets/histologia/lamina-real1.dzi',
          acessos: 30
        }
      }
    ]
  };

  let homeSlidesCalls = 0;
  await page.addInitScript(() => {
    const query = {
      where: () => query,
      onSnapshot: () => () => {}
    };
    window.firebase = {
      apps: [1],
      app() {},
      firestore: () => ({ collection: () => query }),
      auth: () => ({ onIdTokenChanged: () => () => {}, currentUser: null })
    };
  });

  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'atlas.test') {
      return route.abort();
    }
    if (url.pathname === '/api/home-slides') {
      homeSlidesCalls++;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(apiPayload)
      });
    }
    if (/^\/assets\/histologia\/[^/]+-preview\.jpg$/.test(url.pathname)) {
      const fileBytes = await readFile(new URL('../..' + url.pathname, import.meta.url));
      return route.fulfill({
        status: 200,
        contentType: 'image/jpeg',
        body: fileBytes
      });
    }
    if (url.pathname === '/index.html' || url.pathname === '/') {
      const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
    }
    if (/^\/(js|css)\//.test(url.pathname)) {
      const ct = url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript';
      const body = await readFile(new URL('../..' + url.pathname, import.meta.url));
      return route.fulfill({ status: 200, contentType: ct, body });
    }
    if (url.pathname === '/assets/logo-coruja.svg') {
      return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
    }
    return route.fulfill({ status: 404, body: '' });
  });

  await page.goto('http://atlas.test/index.html');
  await page.waitForFunction(() => document.querySelectorAll('#homeSlidesGrid img').length === 2);

  assert.equal(homeSlidesCalls, 1);
  assert.equal(pageErrors.length, 0);

  const heroLoaded = await page.evaluate(() => {
    const hero = document.getElementById('heroSpecimenImg');
    const vitrine = document.getElementById('vitrineImage');
    const cached = JSON.parse(localStorage.getItem('palas_home_slides_v1') || 'null');
    return {
      heroSrc: hero?.getAttribute('src') || '',
      heroComplete: Boolean(hero?.complete && hero?.naturalWidth > 0),
      vitrineSrc: vitrine?.getAttribute('src') || '',
      vitrineComplete: Boolean(vitrine?.complete && vitrine?.naturalWidth > 0),
      cachedCount: cached?.items?.length || 0,
      preloadCount: document.querySelectorAll('link[rel="preload"][as="image"]').length
    };
  });

  assert.ok(heroLoaded.heroSrc.includes('/assets/histologia/'));
  assert.equal(heroLoaded.heroComplete, true);
  assert.equal(heroLoaded.vitrineSrc, '/assets/histologia/osso_maduro_desgaste_ct_3.0-preview.jpg?doc=cw3XGCgUwN71XdlwkUe5');
  assert.equal(heroLoaded.vitrineComplete, true);
  assert.equal(heroLoaded.cachedCount, 2);
  assert.ok(heroLoaded.preloadCount >= 1);

  // Segunda visita com cache quente: deve hidratar antes mesmo de qualquer resposta remota
  await page.route('**/api/home-slides', route => route.abort());
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll('#homeSlidesGrid img').length === 2);

  const cachedReload = await page.evaluate(() => ({
    preloadedFromCache: document.querySelectorAll('link[rel="preload"][as="image"]').length,
    vitrineSrc: document.getElementById('vitrineImage')?.getAttribute('src') || '',
    gridImgs: document.querySelectorAll('#homeSlidesGrid img').length
  }));
  assert.ok(cachedReload.preloadedFromCache >= 1);
  assert.equal(cachedReload.vitrineSrc, '/assets/histologia/osso_maduro_desgaste_ct_3.0-preview.jpg?doc=cw3XGCgUwN71XdlwkUe5');
  assert.equal(cachedReload.gridImgs, 2);
  assert.equal(pageErrors.length, 0);
});
