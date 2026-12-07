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

test('o motor ancora 40x em 1 foto individual, preserva escala ao fechar sidebar e mantém scalebar/FOV exatos', async t => {
  const slideHd = {
    nome: 'Osso Maduro HD',
    imagemUrl: 'osso_maduro_desgaste_ct_3.0.dzi',
    dziUrl: 'assets/histologia/osso_maduro_desgaste_ct_3.0.dzi',
    status: 'ativa',
    objetivaCaptura: 40,
    maxMagnification: 40,
    fotoLargura: 1920,
    fotoAltura: 1080,
    mpp: 0.156,
    metodoCalibracao: 'micrometro',
    calibracao: { equipamento: 'V6 + 0.5x', objetiva: 40, distanciaUm: 15.6, distanciaPx: 100 }
  };
  const page = await openPage(t, 'microscopio.html', slideHd);
  await page.evaluate(async () => {
    window.OpenSeadragon = options => {
      const handlers = new Map();
      const dimensions = { x: 6430, y: 5630 };
      const containerSize = { x: 1000, y: 730 };
      let currentZoom = 1;
      const item = {
        source: { dimensions, tileSize: 256 },
        getContentSize: () => dimensions,
        getBounds: () => ({ getCenter: () => ({ x: 0.5, y: 0.4378 }) }),
        imageToViewportZoom: r => r * (dimensions.x / containerSize.x)
      };
      const osd = {
        sourceUrl: options.tileSources,
        preserveImageSizeOnResize: options.preserveImageSizeOnResize,
        world: { getItemCount: () => 1, getItemAt: () => item, addHandler() {} },
        viewport: {
          minZoomLevel: 0.1,
          maxZoomLevel: 10,
          getHomeZoom: () => Math.min(1, (containerSize.y / containerSize.x) / (dimensions.y / dimensions.x)),
          getZoom: () => currentZoom,
          imageToViewportZoom: r => r * (dimensions.x / containerSize.x),
          getContainerSize: () => ({ ...containerSize }),
          getCenter: () => ({ x: 0.5, y: 0.4378 }),
          zoomTo(z) {
            currentZoom = z;
            for (const fn of (handlers.get('zoom') || [])) fn({});
          },
          panTo() {},
          applyConstraints() {
            if (currentZoom > osd.viewport.maxZoomLevel) currentZoom = osd.viewport.maxZoomLevel;
            if (currentZoom < osd.viewport.minZoomLevel) currentZoom = osd.viewport.minZoomLevel;
          },
          resize(nextSize) {
            containerSize.x = nextSize.x;
            containerSize.y = nextSize.y;
          }
        },
        forceResize() {
          // Simula fechamento de sidebar: largura cresce de 1000 para 1396 com altura fixa 730
          const prevW = containerSize.x;
          containerSize.x = window.__mockStageW || containerSize.x;
          containerSize.y = window.__mockStageH || containerSize.y;
          if (osd.preserveImageSizeOnResize && prevW !== containerSize.x) {
            currentZoom = currentZoom * (prevW / containerSize.x);
          }
        },
        forceRedraw() {},
        addHandler: (name, handler) => {
          if (!handlers.has(name)) handlers.set(name, []);
          handlers.get(name).push(handler);
        },
        emit: name => {
          for (const fn of (handlers.get(name) || [])) fn({});
        },
        destroy() {}
      };
      return osd;
    };
    await import('/js/microscope-engine.js?v=20261207');
  });

  await page.waitForFunction(() => window.viewer?.sourceUrl);
  await page.evaluate(() => window.viewer.emit('open'));

  const metrics = await page.evaluate(() => {
    const pixelNative = window.getPixelNativeZoomRef();
    const anchor = window.getObjectiveAnchorZoomRef();
    const z4 = window.calcularZoomParaMagnificacao(4);
    const z10 = window.calcularZoomParaMagnificacao(10);
    const z40 = window.calcularZoomParaMagnificacao(40);
    window.trocarLente(40);
    const mag40 = window.calcularMagnificacaoOtica();
    const fov40 = document.getElementById('fovIndicatorDisplay')?.textContent;
    const sb40 = document.getElementById('palasScalebarLabel')?.textContent;
    window.trocarLente(10);
    const mag10 = window.calcularMagnificacaoOtica();
    const fov10 = document.getElementById('fovIndicatorDisplay')?.textContent;
    window.trocarLente(4);
    const mag4 = window.calcularMagnificacaoOtica();
    return {
      pixelNative,
      anchor,
      z4,
      z10,
      z40,
      mag40,
      mag10,
      mag4,
      fov40,
      fov10,
      sb40,
      maxZoomLevel: window.viewer.viewport.maxZoomLevel,
      certObjDetalhe: document.getElementById('certObjDetalhe')?.textContent
    };
  });

  // Em 1000x730, foto 1920x1080: escala = 730/1080 = 0.6759259...
  assert.ok(Math.abs(metrics.pixelNative - 6.43) < 1e-6);
  assert.ok(Math.abs(metrics.anchor - 6.43 * (730 / 1080)) < 1e-5);
  assert.ok(Math.abs(metrics.z10 / metrics.z40 - 0.25) < 1e-6);
  assert.ok(Math.abs(metrics.z4 / metrics.z40 - 0.10) < 1e-6);
  assert.equal(metrics.mag40, 40);
  assert.equal(metrics.mag10, 10);
  assert.equal(metrics.mag4, 4);
  // FOV em 40x: largura visível = 1000 / (730/1080) * 0.156 = 230.8 µm -> "231 µm"
  assert.equal(metrics.fov40, '231 µm');
  assert.equal(metrics.fov10, '923 µm');
  assert.match(metrics.certObjDetalhe, /Campo 1 foto: 1920×1080 px/);

  // Simula fechamento da sidebar (1000 -> 1396 px largura, altura fixa 730)
  const afterSidebar = await page.evaluate(() => {
    window.trocarLente(10);
    window.__mockStageW = 1396;
    window.__mockStageH = 730;
    window.dispatchEvent(new Event('resize'));
    return {
      mag: window.calcularMagnificacaoOtica(),
      fov: document.getElementById('fovIndicatorDisplay')?.textContent,
      maxZoomLevel: window.viewer.viewport.maxZoomLevel,
      anchor: window.getObjectiveAnchorZoomRef()
    };
  });
  // Ampliação permanece exatamente 10x e maxZoomLevel é recalculado para o novo palco!
  assert.equal(afterSidebar.mag, 10);
  assert.ok(Math.abs(afterSidebar.maxZoomLevel - afterSidebar.anchor) < 1e-6);
  // FOV horizontal cresce proporcionalmente à largura (1396/1000 * 923 = 1289 µm -> "1,29 mm")
  assert.equal(afterSidebar.fov, '1,29 mm');
});

test('o CMS persiste a resolução da foto individual (preset e personalizada) e valida entradas inválidas', async t => {
  const page = await openPage(t, 'index.html', { ...slide, fotoLargura: 640, fotoAltura: 480 });
  await page.evaluate(async id => {
    const dashboard = await import('/js/dashboard-engine.js?v=20261207');
    dashboard.inicializarPainelCms();
    await dashboard.editarLaminaCms(id);
  }, knownSlide);

  const preset = page.locator('#calibrationPhotoPreset');
  assert.equal(await preset.inputValue(), '640x480');

  await preset.evaluate(el => { el.value = 'custom'; el.dispatchEvent(new Event('change')); });
  await page.locator('#calibrationPhotoW').evaluate(el => { el.value = '50'; });
  await page.locator('#calibrationPhotoH').evaluate(el => { el.value = '40'; });
  await page.evaluate(() => { window.submitted = null; return window.App.publicarLaminaCms(); });
  assert.equal(await page.evaluate(() => window.submitted), null);
  assert.match(await page.evaluate(() => window.lastAlert), /mínimo 100 px/);

  await page.locator('#calibrationPhotoW').evaluate(el => { el.value = '2400'; });
  await page.locator('#calibrationPhotoH').evaluate(el => { el.value = '1800'; });
  await page.evaluate(() => window.App.publicarLaminaCms());
  const saved = await page.evaluate(() => window.submitted);
  assert.equal(saved.fotoLargura, 2400);
  assert.equal(saved.fotoAltura, 1800);
});

async function openRealCmsPage(t, { osdMode = 'abort', snapshotError = null } = {}) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();

  await page.route('**/*', async route => {
    const reqUrl = route.request().url();
    if (reqUrl.includes('firebase-app-compat.js')) {
      return route.fulfill({
        contentType: 'text/javascript',
        body: `
          window.__laminasSnapshots = 0;
          const mockUser = {
            uid: 'curador-1',
            email: 'admin@palas.test',
            isAnonymous: false,
            getIdToken: async () => 'tok',
            getIdTokenResult: async () => ({ token: 'tok', claims: { admin: true } })
          };
          const mockAuth = {
            currentUser: mockUser,
            onIdTokenChanged(cb) { setTimeout(() => cb(mockUser), 40); return () => {}; }
          };
          const docs = [
            {
              id: 'cw3XGCgUwN71XdlwkUe5',
              data: () => ({
                nome: 'Osso Maduro 40x',
                disciplina: 'histologia',
                topico: 'osseo',
                coloracao: 'Desgaste',
                status: 'ativa',
                pinos: []
              })
            }
          ];
          const mockDb = {
            collection(name) {
              return {
                where() {
                  return {
                    onSnapshot(cb) {
                      setTimeout(() => cb({ docs: [], forEach() {} }), 15);
                      return () => {};
                    }
                  };
                },
                onSnapshot(cb, onErr) {
                  if (name === 'laminas') {
                    window.__laminasSnapshots++;
                    if (${JSON.stringify(Boolean(snapshotError))} && typeof onErr === 'function') {
                      setTimeout(() => onErr(${JSON.stringify(snapshotError)}), 15);
                    } else {
                      setTimeout(() => cb({ docs, forEach: fn => docs.forEach(fn) }), 15);
                    }
                  } else {
                    setTimeout(() => cb({ docs: [], forEach() {} }), 15);
                  }
                  return () => {};
                },
                doc() {
                  return { get: async () => ({ exists: false }) };
                }
              };
            }
          };
          window.firebase = {
            apps: [],
            initializeApp() { this.apps.push({}); return {}; },
            app() { return {}; },
            firestore() { return mockDb; },
            auth() { return mockAuth; }
          };
        `
      });
    }
    if (reqUrl.includes('firebase-firestore-compat.js') || reqUrl.includes('firebase-auth-compat.js')) {
      return route.fulfill({ contentType: 'text/javascript', body: '' });
    }
    if (reqUrl.includes('openseadragon.min.js') || reqUrl.includes('openseadragon-scalebar.js')) {
      return osdMode === 'abort' ? route.abort() : route.fulfill({ status: 404, body: '' });
    }

    const url = new URL(reqUrl);
    if (url.hostname !== 'atlas.test') return route.abort();
    if (url.pathname === '/api/sync-supabase') {
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ curator: true }) });
    }
    if (url.pathname === '/api/assets') {
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ assets: [] }) });
    }
    if (url.pathname === '/api/home-slides') {
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ slides: [], total: 0 }) });
    }
    if (url.pathname === '/index.html' || url.pathname === '/') {
      const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: html.replace(/\s+integrity="[^"]*"/g, '')
      });
    }
    if (/^\/(js|css)\//.test(url.pathname)) {
      const ct = url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript';
      const body = await readFile(new URL('../..' + url.pathname, import.meta.url));
      return route.fulfill({ contentType: ct, body });
    }
    return route.fulfill({ status: 404, body: '' });
  });

  return page;
}

test('o CMS carrega Lâminas & Acervo mesmo quando o OpenSeadragon falha ou já encerrou antes de abrir o painel', async t => {
  const page = await openRealCmsPage(t, { osdMode: 'abort' });
  await page.goto('http://atlas.test/index.html', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.App?.getCurrentUser?.()) && typeof window.App?.toggleDashboard === 'function');

  await page.evaluate(() => window.App.toggleDashboard());
  await page.waitForFunction(() => window.__laminasSnapshots >= 1);
  await page.click('#btnTopicoAcervo');
  await page.waitForFunction(() => document.getElementById('statTotalLaminas')?.textContent === '1');

  const view = await page.evaluate(() => ({
    total: document.getElementById('statTotalLaminas')?.textContent,
    tbody: document.getElementById('tabelaAcervoCms')?.innerText || ''
  }));
  assert.equal(view.total, '1');
  assert.match(view.tbody, /Osso Maduro 40x/);
  assert.doesNotMatch(view.tbody, /Nenhum registro encontrado/);
});

test('o CMS preserva o erro do Cloud Firestore ao alternar para a aba Lâminas & Acervo', async t => {
  const page = await openRealCmsPage(t, {
    osdMode: 'abort',
    snapshotError: { code: 'permission-denied', message: 'Missing or insufficient permissions.' }
  });
  await page.goto('http://atlas.test/index.html?frente=admin', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__laminasSnapshots >= 1 && Boolean(window.App?.alternarTopicoCms));
  await page.click('#btnTopicoAcervo');

  const tableHtml = await page.evaluate(() => document.getElementById('tabelaAcervoCms')?.innerHTML || '');
  assert.match(tableHtml, /permission-denied/);
  assert.match(tableHtml, /Tentar novamente/);
  assert.doesNotMatch(tableHtml, /Nenhum registro encontrado/);
});
