import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const knownSlide = 'a3oRvXvJpMKAtU2RE85q';
const reference = { equipamento: 'Bancada B', objetiva: 4, distanciaUm: 100, distanciaPx: 50 };
const slide = {
  nome: 'Captura B', imagemUrl: 'nova.dzi', dziUrl: 'assets/histologia/lamina-real1.dzi',
  status: 'ativa', objetivaCaptura: 4, maxMagnification: 4, mpp: 2,
  metodoCalibracao: 'micrometro', calibracao: reference
};

async function openPage(t, file, data) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.addInitScript(({ data, knownSlide }) => {
    const doc = { id: knownSlide, exists: true, data: () => data };
    const query = {
      doc: id => ({ id, get: async options => window.getViewerDoc ? window.getViewerDoc(id, options) : { ...doc, id } }),
      where: () => query,
      onSnapshot: callback => { callback([doc]); return () => {}; }
    };
    window.firebase = { apps: [1], app() {}, firestore: () => ({ collection: () => query }) };
    window.App = { getCurrentUser: () => ({ uid: 'curador' }) };
    window.alert = text => { window.lastAlert = text; };
  }, { data, knownSlide });

  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'atlas.test') return route.abort();
    if (url.pathname === '/js/editor-sync.js') {
      return route.fulfill({ contentType: 'text/javascript', body:
        'export const watchSlideSync = () => () => {}; export const saveSlide = async (doc, op, data) => { window.submitted = data; };' });
    }
    if (/^\/js\/[\w-]+\.js$/.test(url.pathname)) {
      return route.fulfill({ contentType: 'text/javascript', body: await readFile(new URL('../..' + url.pathname, import.meta.url)) });
    }
    if (url.pathname === '/' + file) {
      const html = await readFile(new URL('../../' + file, import.meta.url), 'utf8');
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '') });
    }
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto('http://atlas.test/' + file + '?id=' + knownSlide);
  return page;
}

test('o editor mantém uma captura 4× e exige nova referência ao trocar de objetiva ou imagem', async t => {
  const page = await openPage(t, 'index.html', { ...slide, pinos: [{ id: 'p-antigo', x: 30, y: 40 }] });
  await page.evaluate(async id => {
    const dashboard = await import('/js/dashboard-engine.js');
    dashboard.inicializarPainelCms();
    await dashboard.editarLaminaCms(id);
  }, knownSlide);
  const objective = page.locator('#dashMaxMagnification');
  const mode = page.locator('#calibrationMode');
  const px = page.locator('#calibrationPx');
  assert.equal(await objective.inputValue(), '4');
  assert.equal(await mode.inputValue(), 'current');
  assert.equal(await px.inputValue(), '50');
  await page.evaluate(() => window.App.publicarLaminaCms());
  const first = await page.evaluate(() => window.submitted);
  assert.equal(first.objetivaCaptura, 4);
  assert.equal(first.mpp, 2);
  assert.equal(first.pinos.length, 1);
  assert.deepEqual(first.calibracao, reference);

  await page.evaluate(id => window.App.editarLaminaCms(id), knownSlide);
  await mode.evaluate(select => { select.value = 'measure'; select.dispatchEvent(new Event('input', { bubbles: true })); });
  await objective.evaluate(select => { select.value = '20'; select.dispatchEvent(new Event('change')); });
  assert.equal(await px.inputValue(), '');
  await page.evaluate(() => { window.submitted = null; return window.App.publicarLaminaCms(); });
  assert.equal(await page.evaluate(() => window.submitted), null);
  assert.match(await page.evaluate(() => window.lastAlert), /distâncias positivas/);
  await page.locator('#calibrationEquipment').evaluate(el => el.value = 'Bancada C');
  await page.locator('#calibrationUm').evaluate(el => el.value = '12');
  await px.evaluate(el => el.value = '60');
  const image = page.locator('#dashImgUrl');
  await image.evaluate(el => { el.value = 'substituta.jpg'; el.dispatchEvent(new Event('input')); });
  assert.equal(await px.inputValue(), '');
  assert.equal(await mode.locator('option[value="current"]').count(), 0);
  await page.evaluate(() => window.App.publicarLaminaCms());
  assert.equal(await page.evaluate(() => window.submitted), null);
  await mode.evaluate(el => el.value = 'estimate');
  await page.evaluate(() => window.App.publicarLaminaCms());
  const edited = await page.evaluate(() => window.submitted);
  assert.equal(edited.imagemUrl, 'assets/histologia/substituta.jpg');
  assert.equal(edited.dziUrl, null);
  assert.equal(edited.previewImage, null);
  assert.deepEqual(edited.pinos, []);
  assert.equal(edited.objetivaCaptura, 20);
  assert.equal(edited.metodoCalibracao, 'estimativa_objetiva');
  assert.equal(edited.calibracao, null);
});

test('o CMS exige uma escolha para a escala legada de 40× em uma captura 4×', async t => {
  const legacy = { ...slide, mpp: 0.156, calibracao: { ...reference, objetiva: 40, distanciaUm: 15.6, distanciaPx: 100 } };
  const page = await openPage(t, 'index.html', legacy);
  await page.evaluate(async id => {
    const cms = await import('/js/dashboard-engine.js');
    cms.inicializarPainelCms();
    await cms.editarLaminaCms(id);
    await cms.publicarLaminaCms();
  }, knownSlide);
  assert.equal(await page.locator('#calibrationMode').inputValue(), 'measure');
  assert.equal(await page.locator('option[value="current"]').count(), 0);
  assert.equal(await page.evaluate(() => Boolean(window.submitted)), false);
  const viewer = await openPage(t, 'microscopio.html', legacy);
  await openViewer(viewer);
  await viewer.waitForFunction(() => window.viewer?.sourceUrl);
  assert.equal(await viewer.evaluate(() => window.getLaminaAtualData().mpp), 1.56);
  assert.match(await viewer.locator('#slideSeloOpticoTexto').textContent(), /Escala estimada/);
});

async function openViewer(page) {
  return page.evaluate(async () => {
    // O visualizador recebe os mesmos eventos e dimensões fornecidos pelo OpenSeadragon.
    window.OpenSeadragon = options => {
      const handlers = new Map();
      const dimensions = { x: 1200, y: 800 };
      const item = {
        source: { dimensions }, getContentSize: () => dimensions,
        getBounds: () => ({ getCenter: () => ({ x: 0.5, y: 0.5 }) })
      };
      return {
        sourceUrl: options.tileSources,
        world: { getItemCount: () => 1, getItemAt: () => item },
        viewport: {
          getHomeZoom: () => 1, getZoom: () => 1, imageToViewportZoom: () => 1,
          getContainerSize: () => ({ x: 600, y: 400 }), zoomTo() {}, panTo() {}, applyConstraints() {}
        },
        addHandler: (name, handler) => handlers.set(name, handler),
        emit: name => handlers.get(name)({}),
        open(source) { this.sourceUrl = source.url; dimensions.x = 300; dimensions.y = 200; },
        destroy() {}
      };
    };
    await import('/js/microscope-engine.js');
  });
}

test('a vitrine e o tópico mostram a captura substituta e a busca abre o documento correto', async t => {
  const page = await openPage(t, 'index.html', { ...slide, id:'id-antigo', topico:'epitelial',
    thumbnailUrl:'assets/histologia/lamina-real1-preview.jpg' });
  await page.evaluate(async () => {
    const { initHomeShowcase } = await import('/js/home-showcase.js');
    const { initGlobalSearch } = await import('/js/search-engine.js');
    initHomeShowcase();
    initGlobalSearch();
  });
  const expected = '/assets/histologia/nova-preview.jpg?doc=' + knownSlide;
  for (const selector of ['#heroSpecimenImg', '#vitrineImage', '#homeSlidesGrid img']) {
    assert.equal(await page.locator(selector).first().getAttribute('src'), expected);
  }
  await page.evaluate(async () => (await import('/js/histology-catalog.js')).abrirTopico('epitelial','histologia',true));
  assert.equal(await page.locator('#gridCatalogoLaminas img').first().getAttribute('src'),expected);
  await page.locator('#global-search-input').evaluate(input => {
    input.value = 'Captura B';
    input.dispatchEvent(new Event('input'));
  });
  const item = page.locator('#global-search-results li').first();
  assert.match(await item.textContent(),/Captura B/);
  await item.evaluate(node => node.click());
  await page.waitForURL('**/microscopio.html?id=' + knownSlide);
});

test('a lâmina canônica e a dinâmica abrem a imagem editada e exibem a escala da captura', async t => {
  const page = await openPage(t, 'microscopio.html', {
    ...slide, previewImage: 'assets/histologia/lamina-real1-preview.jpg?v=1'
  });
  await openViewer(page);
  await page.waitForFunction(() => window.viewer?.sourceUrl);
  assert.equal(await page.evaluate(() => window.viewer.sourceUrl), 'assets/histologia/nova.dzi');
  assert.match(await page.locator('#slideSeloOpticoTexto').textContent(), /Escala calibrada.*4x.*2,00/);
  const resolved = await page.evaluate(() => window.getLaminaAtualData());
  assert.equal(resolved.calibracao.equipamento, 'Bancada B');
  assert.equal(resolved.previewImage, undefined);
  const thumbnail = await page.evaluate(async ({id, original}) => {
    const { normalizeActiveSlide } = await import('/js/active-slides-store.js');
    return {
      url: normalizeActiveSlide(id, original).thumbnailUrl,
      nonCanonical: normalizeActiveSlide(id, { ...original, status: 'Ativa' })
    };
  }, { id: knownSlide, original: { ...slide, thumbnailUrl: 'assets/histologia/lamina-real1-preview.jpg?v=1' } });
  assert.equal(thumbnail.url, '/assets/histologia/nova-preview.jpg?doc=' + knownSlide);
  assert.equal(thumbnail.nonCanonical, null);
  assert.equal(resolved.pinos?.length || 0, 0);
  assert.equal(await page.locator('#laminarioThumbAtual').getAttribute('src'), null);
  await page.evaluate(() => window.carregarLaminaPorId('fora-do-catalogo'));
  assert.equal(await page.evaluate(() => window.viewer.sourceUrl), 'assets/histologia/nova.dzi');
  assert.equal(await page.evaluate(() => window.getLaminaAtualData().previewImage), undefined);
  assert.equal(await page.evaluate(() => window.getLaminaAtualData().dziUrl), 'assets/histologia/nova.dzi');
});

test('retirar uma lâmina canônica ou perder contato com o catálogo impede abrir a cópia embutida', async t => {
  const page = await openPage(t, 'microscopio.html', slide);
  await page.evaluate(() => {
    window.serverReads = [];
    window.getViewerDoc = (id, options) => {
      window.serverReads.push([id, options?.source]);
      return { exists: false };
    };
  });
  await openViewer(page);
  await page.waitForFunction(() => document.getElementById('osd-viewer')?.textContent.includes('retirada'));
  assert.equal(await page.evaluate(() => Boolean(window.viewer?.sourceUrl)), false);
  assert.deepEqual(await page.evaluate(() => window.serverReads.at(-1)), [knownSlide, 'server']);
  await page.evaluate(async id => {
    window.getViewerDoc = () => { throw new Error('offline'); };
    await window.carregarLaminaPorId(id);
  }, knownSlide);
  assert.match(await page.locator('#osd-viewer').textContent(), /confirmar a publicação/);
  assert.equal(await page.evaluate(() => Boolean(window.viewer?.sourceUrl)), false);
});

test('ao abrir a prévia JPEG, a certidão retira a resolução e a área física', async t => {
  const page = await openPage(t, 'microscopio.html', { ...slide, previewImage: 'assets/histologia/nova-preview.jpg' });
  await openViewer(page);
  await page.waitForFunction(() => window.viewer?.sourceUrl);
  await page.evaluate(() => window.viewer.emit('open'));
  assert.equal(await page.locator('#certAreaValor').textContent(), '2,40 × 1,60 mm');
  await page.evaluate(() => { window.viewer.emit('open-failed'); window.viewer.emit('open'); });
  assert.equal(await page.evaluate(() => window.viewer.sourceUrl), '/assets/histologia/nova-preview.jpg?doc=' + knownSlide);
  assert.equal(await page.locator('#certResValor').textContent(), '—');
  assert.equal(await page.locator('#certAreaValor').textContent(), '—');
  assert.match(await page.locator('#certAreaDetalhe').textContent(), /300 × 200 px/);
  assert.equal(await page.evaluate(() => window.getLaminaAtualData().certidaoOptica.dimensaoFisicaMm), null);
});
