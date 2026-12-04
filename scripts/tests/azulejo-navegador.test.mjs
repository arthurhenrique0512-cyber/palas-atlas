import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

test('o OpenSeadragon repete o download com ticket renovado e desenha o azulejo no Chromium', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const requests = [], direct = [];
  let tickets = 0;
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    assert.equal(url.hostname, 'atlas.test');
    switch (url.pathname) {
      case '/':
        return route.fulfill({ contentType: 'text/html', body: '<div id="viewer" style="width:512px;height:512px"></div>' });
      case '/osd.js':
        return route.fulfill({ contentType: 'text/javascript', path: 'node_modules/openseadragon/build/openseadragon/openseadragon.min.js' });
      case '/slide-security.js':
        return route.fulfill({ contentType: 'text/javascript', path: 'js/slide-security.js' });
      case '/api/tile-auth':
        assert.equal(url.searchParams.get('id'), 'amostra');
        tickets++;
        return route.fulfill({ json: { token: String(tickets), expiresAt: Date.now() + (tickets === 1 ? 3000 : 900000) } });
      case '/api/tile': {
        const token = url.searchParams.get('t');
        requests.push([token, url.searchParams.get('p')]);
        if (token === '1') return route.fulfill({ status: 429, body: '' });
        const body = await readFile('assets/histologia/lamina-real1_files/0/0_0.jpg');
        return route.fulfill({ json: { [url.searchParams.get('p')]: 'data:image/jpeg;base64,' + body.toString('base64') } });
      }
      default:
        if (url.pathname.includes('_files/')) direct.push(url.pathname);
        return route.fulfill({ status: 404, body: '' });
    }
  });
  await page.goto('http://atlas.test/');
  await page.addScriptTag({ url: '/osd.js' });
  await page.evaluate(async () => {
    const { slideSecurity } = await import('/slide-security.js');
    const viewer = OpenSeadragon({ id: 'viewer', showNavigationControl: false, tileRetryMax: 2, tileRetryDelay: 25 });
    viewer.world.addHandler('add-item', ({ item }) => slideSecurity.protegerFonte(item.source));
    viewer.addHandler('tile-drawn', () => { window.drewTile = true; });
    viewer.open(new OpenSeadragon.DziTileSource({ width: 1, height: 1, tileSize: 256, tileOverlap: 0,
      tilesUrl: '/assets/histologia/amostra_files/', fileFormat: 'jpg' }));
  });
  await page.waitForFunction(() => window.drewTile, { }, { timeout: 10000 });
  assert.equal(tickets, 2);
  assert.deepEqual(requests, [['1', 'amostra_files/0/0_0.jpg'], ['2', 'amostra_files/0/0_0.jpg']]);
  assert.deepEqual(direct, []);
});
