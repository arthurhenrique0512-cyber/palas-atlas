import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

async function openAtlasPage(t, { urlPath = '/index.html', initialModulos = {}, initialLaminas = [], deferModulosSnapshot = false } = {}) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();

  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));

  await page.route('**/*', async route => {
    const reqUrl = route.request().url();
    if (reqUrl.includes('firebase-app-compat.js')) {
      return route.fulfill({
        contentType: 'text/javascript',
        body: `
          const mockUser = {
            uid: 'curador-1',
            email: 'admin@palas.test',
            isAnonymous: false,
            getIdToken: async () => 'tok',
            getIdTokenResult: async () => ({ token: 'tok', claims: { admin: true } })
          };
          const mockAuth = {
            currentUser: mockUser,
            onIdTokenChanged(cb) { setTimeout(() => cb(mockUser), 20); return () => {}; }
          };

          const modulosMap = new Map(Object.entries(${JSON.stringify(initialModulos)}));
          const laminasList = ${JSON.stringify(initialLaminas)};
          const sincronizacaoMap = new Map();
          const modulosListeners = new Set();
          const laminasListeners = new Set();

          function makeSnapshot(entries) {
            const docs = entries.map(([id, val]) => ({ id, exists: true, data: () => ({ ...val }) }));
            return { docs, forEach: fn => docs.forEach(fn) };
          }
          function emitModulos() {
            const snap = makeSnapshot(Array.from(modulosMap.entries()));
            modulosListeners.forEach(cb => { try { cb(snap); } catch (e) {} });
          }

          window.__mockModulosMap = modulosMap;
          window.__mockLaminasList = laminasList;
          window.__lastSavedSlide = null;
          window.__alerts = [];
          window.__emitMockModulos = emitModulos;
          window.confirm = () => true;
          window.alert = msg => { window.__alerts.push(String(msg)); };

          function docSnapshot(col, id) {
            if (col === 'sincronizacaoLaminas') {
              if (!sincronizacaoMap.has(id)) return { id, exists: false, data: () => undefined };
              return { id, exists: true, data: () => ({ ...sincronizacaoMap.get(id) }) };
            }
            const found = laminasList.find(l => l.id === id);
            if (!found) return { id, exists: false, data: () => undefined };
            return { id, exists: true, data: () => ({ ...found.data }) };
          }

          const mockDb = {
            async runTransaction(fn) {
              const tx = {
                async get(ref) { return docSnapshot(ref.__col, ref.id); },
                set(ref, payload) {
                  if (ref.__col === 'sincronizacaoLaminas') {
                    sincronizacaoMap.set(ref.id, { ...payload });
                  } else if (ref.__col === 'laminas') {
                    const idx = laminasList.findIndex(l => l.id === ref.id);
                    if (idx >= 0) laminasList[idx].data = { ...payload };
                    else laminasList.push({ id: ref.id, data: { ...payload } });
                    window.__lastSavedSlide = { id: ref.id, data: { ...payload } };
                  }
                },
                update(ref, payload) {
                  if (ref.__col === 'sincronizacaoLaminas') {
                    const prev = sincronizacaoMap.get(ref.id) || {};
                    sincronizacaoMap.set(ref.id, { ...prev, ...payload });
                  } else if (ref.__col === 'laminas') {
                    const idx = laminasList.findIndex(l => l.id === ref.id);
                    const prev = idx >= 0 ? laminasList[idx].data : {};
                    const next = { ...prev, ...payload };
                    if (idx >= 0) laminasList[idx].data = next;
                    else laminasList.push({ id: ref.id, data: next });
                    window.__lastSavedSlide = { id: ref.id, data: next };
                  }
                },
                delete(ref) {
                  if (ref.__col === 'laminas') {
                    const idx = laminasList.findIndex(l => l.id === ref.id);
                    if (idx >= 0) laminasList.splice(idx, 1);
                  }
                }
              };
              return fn(tx);
            },
            collection(name) {
              if (name === 'modulos') {
                return {
                  onSnapshot(cb) {
                    modulosListeners.add(cb);
                    if (!${JSON.stringify(Boolean(deferModulosSnapshot))}) {
                      setTimeout(() => cb(makeSnapshot(Array.from(modulosMap.entries()))), 10);
                    }
                    return () => modulosListeners.delete(cb);
                  },
                  doc(id) {
                    return {
                      id,
                      async get() {
                        if (!modulosMap.has(id)) return { id, exists: false, data: () => undefined };
                        return { id, exists: true, data: () => ({ ...modulosMap.get(id) }) };
                      },
                      async set(payload, opts) {
                        const prev = opts?.merge && modulosMap.has(id) ? modulosMap.get(id) : {};
                        modulosMap.set(id, { ...prev, ...payload });
                        emitModulos();
                      },
                      async delete() {
                        modulosMap.delete(id);
                        emitModulos();
                      }
                    };
                  }
                };
              }
              if (name === 'sincronizacaoLaminas') {
                return {
                  where(field, op, val) {
                    const filtered = () => Array.from(sincronizacaoMap.entries()).filter(([, v]) => v[field] === val);
                    return {
                      onSnapshot(cb) {
                        setTimeout(() => cb(makeSnapshot(filtered())), 10);
                        return () => {};
                      },
                      async get() { return makeSnapshot(filtered()); }
                    };
                  },
                  doc(id) {
                    return { id, __col: 'sincronizacaoLaminas', async get() { return docSnapshot('sincronizacaoLaminas', id); } };
                  }
                };
              }
              return {
                where(field, op, val) {
                  return {
                    onSnapshot(cb) {
                      const filtered = laminasList.filter(l => l.data[field] === val);
                      laminasListeners.add(cb);
                      setTimeout(() => cb(makeSnapshot(filtered.map(l => [l.id, l.data]))), 10);
                      return () => laminasListeners.delete(cb);
                    },
                    async get() {
                      const filtered = laminasList.filter(l => l.data[field] === val);
                      return makeSnapshot(filtered.map(l => [l.id, l.data]));
                    }
                  };
                },
                onSnapshot(cb) {
                  setTimeout(() => cb(makeSnapshot(laminasList.map(l => [l.id, l.data]))), 10);
                  return () => {};
                },
                doc(id = 'doc_' + Date.now()) {
                  return {
                    id,
                    __col: 'laminas',
                    async get() { return docSnapshot('laminas', id); }
                  };
                }
              };
            }
          };

          const firestoreFn = () => mockDb;
          firestoreFn.FieldValue = { serverTimestamp: () => new Date().toISOString() };
          window.firebase = {
            apps: [],
            initializeApp() { this.apps.push({}); return {}; },
            app() { return {}; },
            firestore: firestoreFn,
            auth() { return mockAuth; }
          };
        `
      });
    }
    if (reqUrl.includes('firebase-firestore-compat.js') || reqUrl.includes('firebase-auth-compat.js')) {
      return route.fulfill({ contentType: 'text/javascript', body: '' });
    }
    if (reqUrl.includes('openseadragon.min.js') || reqUrl.includes('openseadragon-scalebar.js')) {
      return route.fulfill({
        contentType: 'text/javascript',
        body: `
          window.OpenSeadragon = options => {
            const handlers = new Map();
            const dimensions = { x: 1200, y: 800 };
            const item = {
              source: { dimensions },
              getContentSize: () => dimensions,
              getBounds: () => ({ getCenter: () => ({ x: 0.5, y: 0.5 }) })
            };
            const osd = {
              sourceUrl: options.tileSources,
              world: { getItemCount: () => 1, getItemAt: () => item, addHandler() {} },
              viewport: {
                getHomeZoom: () => 1, getZoom: () => 1, imageToViewportZoom: () => 1,
                viewportToImageZoom: () => 1,
                getContainerSize: () => ({ x: 600, y: 400 }),
                getCenter: () => ({ x: 0.5, y: 0.33 }),
                imageToViewportCoordinates: (x, y) => ({ x: (typeof x === 'object' ? x.x : x) / 1200, y: (typeof x === 'object' ? x.y : y) / 1200 }),
                zoomTo() {}, panTo() {}, applyConstraints() {}
              },
              addHandler(name, fn) {
                if (!handlers.has(name)) handlers.set(name, []);
                handlers.get(name).push(fn);
              },
              addOverlay() {},
              removeOverlay() {},
              clearOverlays() {},
              forceRedraw() {},
              destroy() {}
            };
            setTimeout(() => {
              (handlers.get('open') || []).forEach(fn => { try { fn({}); } catch (e) {} });
            }, 25);
            return osd;
          };
          window.OpenSeadragon.Point = function(x, y) { return { x, y }; };
          window.OpenSeadragon.Rect = function(x, y, w, h) { return { x, y, width: w, height: h }; };
          window.OpenSeadragon.Placement = { CENTER: 'CENTER' };
          window.OpenSeadragon.MouseTracker = function() { return { destroy() {} }; };
        `
      });
    }

    const url = new URL(reqUrl);
    if (url.hostname !== 'atlas.test') return route.abort();
    if (url.pathname === '/api/sync-supabase') {
      if (route.request().method() === 'POST') {
        let body = {};
        try { body = route.request().postDataJSON() || {}; } catch {}
        return route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({ success: true, laminaId: body.laminaId, revision: body.revision })
        });
      }
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ curator: true }) });
    }
    if (url.pathname === '/api/assets') {
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ assets: [] }) });
    }
    if (url.pathname === '/api/home-slides') {
      return route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          slides: initialLaminas.map(l => ({
            id: l.id,
            previewUrl: '/assets/histologia/osso_maduro_desgaste_ct_3.0-preview.jpg?doc=' + l.id,
            data: l.data
          })),
          total: initialLaminas.length
        })
      });
    }
    if (/^\/assets\/histologia\/[^/]+-preview\.jpg$/.test(url.pathname)) {
      const bytes = await readFile(new URL('../..' + url.pathname, import.meta.url));
      return route.fulfill({ status: 200, contentType: 'image/jpeg', body: bytes });
    }
    if (url.pathname === '/assets/logo-coruja.svg') {
      return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
    }
    if (url.pathname === '/index.html' || url.pathname === '/microscopio.html') {
      const html = await readFile(new URL('../..' + url.pathname, import.meta.url), 'utf8');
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

  await page.goto('http://atlas.test' + urlPath, { waitUntil: 'networkidle' });
  return { page, pageErrors };
}

const sampleSlides = [
  {
    id: 'cw3XGCgUwN71XdlwkUe5',
    data: {
      status: 'ativa',
      nome: 'Osso Maduro 40x',
      disciplina: 'histologia',
      topico: 'osseo',
      coloracao: 'Desgaste',
      maxMagnification: 40,
      imagemUrl: 'assets/histologia/osso_maduro_desgaste_ct_3.0.dzi',
      acessos: 10
    }
  }
];

test('renomear capítulo no CMS atualiza todas as visões e o Resumo Morfológico não exibe pontinhos', async t => {
  const { page, pageErrors } = await openAtlasPage(t, {
    urlPath: '/index.html?frente=admin',
    initialModulos: {
      osseo: {
        id: 'osseo',
        title: 'Tecido Ósseo Compacto e Esponjoso',
        disciplina: 'histologia',
        category: 'Histologia',
        bibliographicReference: 'Junqueira & Carneiro — Histologia Básica',
        summaryPoints: [
          { label: 'Definição', text: 'Tecido conjuntivo especializado calcificado.' },
          { label: 'Células', text: 'Osteoblastos, osteócitos e osteoclastos.' }
        ]
      }
    },
    initialLaminas: sampleSlides
  });

  await page.waitForFunction(() => Boolean(window.App?.inicializarPainelCms && window.App?.alternarTopicoCms));
  await page.click('#btnTopicoModulos');
  await page.waitForFunction(() => document.getElementById('cmsModuloSelect')?.options.length > 0);

  await page.selectOption('#cmsModuloSelect', 'osseo');
  await page.waitForFunction(() => document.getElementById('cmsModuloDocId')?.value === 'osseo');
  await page.fill('#cmsModuloTitulo', 'Tecido Ósseo');
  await page.click('#btnSalvarModuloCms');

  await page.waitForFunction(() =>
    document.querySelector('#cmsModuloSelect option[value="osseo"]')?.textContent === 'Tecido Ósseo'
  );

  // 1. Dropdown do Editor & Cadastro (Aba 1) e Tabela do Acervo (Aba 2)
  const editorOpt = await page.locator('#dashSelectTopico option[value="osseo"]').textContent();
  assert.equal(editorOpt, 'Tecido Ósseo');

  await page.click('#btnTopicoAcervo');
  await page.waitForFunction(() => (document.getElementById('tabelaAcervoCms')?.innerText || '').includes('Osso Maduro 40x'));
  const tbodyText = await page.locator('#tabelaAcervoCms').innerText();
  assert.match(tbodyText, /Tecido Ósseo/);
  assert.doesNotMatch(tbodyText, /Compacto e Esponjoso/);

  // 2. Home: Accordion, Cards Populares e Busca Global
  await page.evaluate(() => window.App.goHome());
  await page.waitForFunction(() => !document.getElementById('pgHome')?.classList.contains('hidden'));
  const accText = await page.locator('#homeHistologiaAccordionList [data-accordion-topic="osseo"]').innerText();
  assert.match(accText, /Tecido Ósseo/);
  assert.doesNotMatch(accText, /Compacto e Esponjoso/);

  const popularText = await page.locator('#homeSlidesGrid').innerText();
  assert.match(popularText, /Tecido Ósseo/);
  assert.doesNotMatch(popularText, /Compacto e Esponjoso/);

  await page.fill('#global-search-input', 'Tecido Ósseo');
  await page.waitForFunction(() => document.querySelectorAll('#global-search-results li').length > 0);
  const searchText = await page.locator('#global-search-results').innerText();
  assert.match(searchText, /Osso Maduro 40x/);

  // 3. Página do Capítulo: Índice lateral, pílulas mobile, H1, breadcrumb e ausência de pontinhos no Resumo Morfológico
  await page.evaluate(() => window.App.abrirTopico('osseo', 'histologia'));
  await page.waitForFunction(() => document.getElementById('tituloTopicoH1')?.textContent === 'Tecido Ósseo');

  const subCatalogInfo = await page.evaluate(() => ({
    h1: document.getElementById('tituloTopicoH1')?.textContent || '',
    breadcrumb: document.getElementById('breadcrumbTopico')?.textContent || '',
    sidebar: document.getElementById('histoLateralSlot')?.innerText || '',
    mobilePills: document.getElementById('histoMobilePillsSlot')?.innerText || '',
    summaryItemsCount: document.querySelectorAll('#cardResumoMorfologicoContainer ul li').length,
    summaryDotsCount: document.querySelectorAll('#cardResumoMorfologicoContainer ul li span.rounded-full').length
  }));
  assert.equal(subCatalogInfo.h1, 'Tecido Ósseo');
  assert.equal(subCatalogInfo.breadcrumb, 'Tecido Ósseo');
  assert.match(subCatalogInfo.sidebar, /Tecido Ósseo/);
  assert.doesNotMatch(subCatalogInfo.sidebar, /Compacto e Esponjoso/);
  assert.match(subCatalogInfo.mobilePills, /Tecido Ósseo/);
  assert.doesNotMatch(subCatalogInfo.mobilePills, /Compacto e Esponjoso/);
  assert.equal(subCatalogInfo.summaryItemsCount, 2);
  assert.equal(subCatalogInfo.summaryDotsCount, 0);
  assert.equal(pageErrors.length, 0);

  // 4. Microscópio: breadcrumb e metadados exibem nome atualizado
  const viewer = await openAtlasPage(t, {
    urlPath: '/microscopio.html?id=cw3XGCgUwN71XdlwkUe5',
    initialModulos: {
      osseo: {
        id: 'osseo',
        title: 'Tecido Ósseo',
        disciplina: 'histologia'
      }
    },
    initialLaminas: sampleSlides
  });
  await viewer.page.waitForFunction(() =>
    document.getElementById('viewerBreadcrumbTopic')?.textContent === 'Tecido Ósseo'
  );
  assert.equal(viewer.pageErrors.length, 0);
});

test('CMS permite criar novo capítulo, abre em todo o site e exclui capítulo personalizado sem lâminas', async t => {
  const { page, pageErrors } = await openAtlasPage(t, {
    urlPath: '/index.html?frente=admin',
    initialModulos: {},
    initialLaminas: sampleSlides
  });

  await page.waitForFunction(() => Boolean(window.App?.inicializarPainelCms && window.App?.alternarTopicoCms));
  await page.click('#btnTopicoModulos');
  await page.waitForFunction(() => document.getElementById('cmsModuloSelect')?.options.length > 0);

  // Inicia criação de novo capítulo
  await page.click('#btnNovoModuloCms');
  await page.fill('#cmsModuloTitulo', 'Sistema Digestório');
  assert.equal(await page.locator('#cmsModuloDocId').inputValue(), 'sistema-digestorio');

  // Preenche um critério no Resumo Morfológico e salva
  await page.locator('#cmsSummaryPointsList input[data-point-label="0"]').fill('Definição');
  await page.locator('#cmsSummaryPointsList textarea[data-point-text="0"]').fill('Tubo digestório composto por quatro camadas.');
  await page.click('#btnSalvarModuloCms');

  await page.waitForFunction(() =>
    Boolean(document.querySelector('#cmsModuloSelect option[value="sistema-digestorio"]'))
  );
  assert.equal(
    await page.locator('#cmsModuloSelect option[value="sistema-digestorio"]').textContent(),
    'Sistema Digestório'
  );
  assert.equal(
    await page.locator('#dashSelectTopico option[value="sistema-digestorio"]').textContent(),
    'Sistema Digestório'
  );

  // Verifica Home e página do capítulo recém-criado
  await page.evaluate(() => window.App.goHome());
  await page.waitForFunction(() => !document.getElementById('pgHome')?.classList.contains('hidden'));
  assert.match(await page.locator('#homeHistologiaAccordionList').innerText(), /Sistema Digestório/);
  assert.match(await page.locator('#homeHistologiaInlineList').innerText(), /Sistema Digestório/);

  await page.evaluate(() => window.App.abrirTopico('sistema-digestorio', 'histologia'));
  await page.waitForFunction(() => document.getElementById('tituloTopicoH1')?.textContent === 'Sistema Digestório');
  assert.equal(await page.locator('#cardResumoMorfologicoContainer ul li span.rounded-full').count(), 0);

  // Verifica deep link direto (cold load) para capítulo recém-criado no Firestore
  const deepLink = await openAtlasPage(t, {
    urlPath: '/index.html?frente=histologia&topico=sistema-digestorio',
    initialModulos: {
      'sistema-digestorio': {
        id: 'sistema-digestorio',
        title: 'Sistema Digestório',
        disciplina: 'histologia',
        category: 'Histologia',
        bibliographicReference: 'Junqueira & Carneiro — Histologia Básica',
        summaryPoints: [{ label: 'Definição', text: 'Tubo digestório composto por quatro camadas.' }],
        custom: true
      }
    },
    initialLaminas: sampleSlides
  });
  await deepLink.page.waitForFunction(() => document.getElementById('tituloTopicoH1')?.textContent === 'Sistema Digestório');
  assert.equal(deepLink.pageErrors.length, 0);

  // Volta ao CMS: rejeita duplicidade e exclui capítulo personalizado
  await page.evaluate(() => window.App.selecionarFrente('dashboard'));
  await page.waitForFunction(() => !document.getElementById('pgDashboard')?.classList.contains('hidden'));
  await page.click('#btnTopicoModulos');
  await page.click('#btnNovoModuloCms');
  await page.fill('#cmsModuloTitulo', 'Sistema Digestório');
  await page.click('#btnSalvarModuloCms');
  await page.waitForFunction(() =>
    (document.getElementById('cmsToastContainer')?.innerText || '').includes('Já existe um capítulo')
  );
  await page.evaluate(() => window.App.cancelarNovoModuloCms());

  await page.selectOption('#cmsModuloSelect', 'sistema-digestorio');
  await page.waitForFunction(() => !document.getElementById('btnExcluirModuloCms')?.classList.contains('hidden'));
  await page.click('#btnExcluirModuloCms');

  await page.waitForFunction(() =>
    !document.querySelector('#cmsModuloSelect option[value="sistema-digestorio"]')
  );
  assert.equal(await page.locator('#dashSelectTopico option[value="sistema-digestorio"]').count(), 0);
  assert.equal(pageErrors.length, 0);
});

test('abrir capítulo exibe skeleton até o snapshot do Firestore confirmar o texto atual sem piscar texto antigo', async t => {
  const { page, pageErrors } = await openAtlasPage(t, {
    urlPath: '/index.html?frente=histologia&topico=osseo',
    deferModulosSnapshot: true,
    initialModulos: {
      osseo: {
        id: 'osseo',
        title: 'Tecido Ósseo',
        disciplina: 'histologia',
        category: 'Histologia',
        bibliographicReference: 'Junqueira & Carneiro — Histologia Básica',
        summaryPoints: [
          { label: 'Definição', text: 'Resumo atual definitivo do Firestore.' }
        ]
      }
    },
    initialLaminas: sampleSlides
  });

  await page.waitForFunction(() => Boolean(document.querySelector('#cardResumoMorfologicoContainer [data-summary-skeleton="true"]')));
  const pendingHtml = await page.locator('#cardResumoMorfologicoContainer').innerHTML();
  assert.doesNotMatch(pendingHtml, /principal constituinte do esqueleto adulto/);

  await page.evaluate(() => window.__emitMockModulos());
  await page.waitForFunction(() =>
    (document.getElementById('cardResumoMorfologicoContainer')?.innerText || '').includes('Resumo atual definitivo do Firestore.')
  );
  assert.equal(await page.locator('#cardResumoMorfologicoContainer [data-summary-skeleton="true"]').count(), 0);
  assert.equal(await page.locator('#cardResumoMorfologicoContainer ul li span.rounded-full').count(), 0);
  assert.equal(pageErrors.length, 0);
});

test('microscópio remove barra Anterior/Próxima, recolhe pontos de interesse em um botão e simplifica os itens', async t => {
  const slidesWithPins = [
    {
      id: 'cw3XGCgUwN71XdlwkUe5',
      data: {
        status: 'ativa',
        nome: 'Osso Maduro 40x',
        disciplina: 'histologia',
        topico: 'osseo',
        coloracao: 'Desgaste',
        maxMagnification: 40,
        imagemUrl: 'assets/histologia/osso_maduro_desgaste_ct_3.0.dzi',
        descricaoHTML: '<p>Descrição morfológica de teste.</p>',
        pinos: [
          { id: 'pin-1', rotulo: 'Ósteon 1', x: 300, y: 200 },
          { id: 'pin-2', rotulo: 'Ósteon 2', x: 500, y: 300 },
          { id: 'pin-3', rotulo: 'Canal de Havers 1', x: 700, y: 400 }
        ]
      }
    },
    {
      id: 'a3oRvXvJpMKAtU2RE85q',
      data: {
        status: 'ativa',
        nome: 'Pele Espessa',
        disciplina: 'histologia',
        topico: 'epitelial',
        coloracao: 'H&E',
        maxMagnification: 40,
        imagemUrl: 'assets/histologia/lamina-real1.dzi',
        pinos: []
      }
    }
  ];

  const { page, pageErrors } = await openAtlasPage(t, {
    urlPath: '/microscopio.html?id=cw3XGCgUwN71XdlwkUe5',
    initialModulos: {
      osseo: { id: 'osseo', title: 'Tecido Ósseo', disciplina: 'histologia' }
    },
    initialLaminas: slidesWithPins
  });

  await page.waitForFunction(() => {
    const btn = document.getElementById('btnTogglePontosInteresse');
    const sk = document.getElementById('osdSkeleton');
    return Boolean(btn) && (!sk || sk.style.display === 'none' || sk.style.pointerEvents === 'none');
  });

  // 1. Barra Anterior / Próxima removida do rodapé mantendo Catálogo completo e Reportar erro
  assert.equal(await page.locator('#btnLaminaAnterior').count(), 0);
  assert.equal(await page.locator('#btnLaminaProxima').count(), 0);
  const footerText = await page.locator('#sidebarFooterNav').innerText();
  assert.match(footerText, /Catálogo completo/);
  assert.match(footerText, /Reportar erro/);

  // 2. Pontos de interesse recolhidos inicialmente atrás de um único botão e sem cabeçalho/paginação antigos
  assert.equal(await page.locator('#pinTourCounter').count(), 0);
  assert.equal((await page.locator('#btnTogglePontosInteresse').innerText()).trim(), 'Exibir outros pontos de interesse');
  assert.equal(await page.locator('#listaPontosInteresseContainer').evaluate(el => el.classList.contains('hidden')), true);

  // 3. Expandir exibe botões minimalistas (apenas o rótulo, sem 01/bolinha/Focar)
  await page.click('#btnTogglePontosInteresse');
  assert.equal(await page.locator('#listaPontosInteresseContainer').evaluate(el => el.classList.contains('hidden')), false);
  assert.equal((await page.locator('#btnTogglePontosInteresse').innerText()).trim(), 'Ocultar outros pontos de interesse');

  const pinBtns = page.locator('#listaPontosInteresseContainer .pin-item-btn');
  assert.equal(await pinBtns.count(), 3);
  assert.equal(await page.locator('#listaPontosInteresseContainer .pin-index').count(), 0);
  assert.equal(await page.locator('#listaPontosInteresseContainer .pin-indicator').count(), 0);
  assert.equal(await page.locator('#listaPontosInteresseContainer .pin-action').count(), 0);
  assert.equal((await pinBtns.first().innerText()).trim(), 'Ósteon 1');

  // 4. Clicar no ponto ativa o destaque e clicar no toggle recolhe novamente
  await pinBtns.first().click();
  assert.equal(await pinBtns.first().evaluate(el => el.classList.contains('pin-active')), true);

  await page.click('#btnTogglePontosInteresse');
  assert.equal(await page.locator('#listaPontosInteresseContainer').evaluate(el => el.classList.contains('hidden')), true);
  assert.equal(pageErrors.length, 0);
});

test('gabarito expansível no Microscópio e edição/persistência de gabarito no CMS', async t => {
  const slideComGabarito = {
    id: 'FFGk5d9kOAct5HIDdjQ7',
    data: {
      status: 'ativa',
      nome: 'Osso Maduro (10x)',
      disciplina: 'histologia',
      topico: 'osseo',
      coloracao: 'Desgaste',
      maxMagnification: 10,
      objetivaCaptura: 10,
      mpp: 0.624,
      fotoLargura: 640,
      fotoAltura: 480,
      revisaoEditorial: 5,
      imagemUrl: 'assets/histologia/osso_maduro_desgaste_ct_2.0.dzi',
      descricaoHTML: '<p>Corte por desgaste.</p>',
      pinos: [],
      questoes: [
        {
          id: 'q-1',
          numero: 1,
          titulo: 'Identifique a unidade estrutural delimitada.',
          gabarito: 'Ósteon (sistema de Havers).\nComposto por <script>alert(1)</script> e lamelas concêntricas.',
          x: 500,
          y: 400
        },
        {
          id: 'q-2',
          numero: 2,
          titulo: 'Questão sem gabarito cadastrado.',
          x: 700,
          y: 350
        }
      ]
    }
  };

  // 1. Microscópio: gabarito recolhido por padrão, expande/recolhe com escape HTML e sem botão na Q2
  const micro = await openAtlasPage(t, {
    urlPath: '/microscopio.html?id=FFGk5d9kOAct5HIDdjQ7',
    initialModulos: {
      osseo: { id: 'osseo', title: 'Tecido Ósseo', disciplina: 'histologia' }
    },
    initialLaminas: [slideComGabarito]
  });

  await micro.page.waitForFunction(() => {
    const btn = document.getElementById('btnTabQuestoes');
    const sk = document.getElementById('osdSkeleton');
    return Boolean(btn) && (!sk || sk.style.display === 'none' || sk.style.pointerEvents === 'none');
  });
  await micro.page.click('#btnTabQuestoes');
  await micro.page.waitForSelector('#card-questao-q-1');

  const toggleQ1 = micro.page.locator('[data-questao-gabarito-toggle="q-1"]');
  const boxQ1 = micro.page.locator('#gabarito-box-q-1');
  assert.equal(await toggleQ1.count(), 1);
  assert.equal(await micro.page.locator('[data-questao-gabarito-toggle="q-2"]').count(), 0);
  assert.equal(await toggleQ1.getAttribute('aria-expanded'), 'false');
  assert.match(await toggleQ1.innerText(), /Ver gabarito/);
  assert.equal(await boxQ1.evaluate(el => el.classList.contains('hidden')), true);

  await toggleQ1.click();
  assert.equal(await toggleQ1.getAttribute('aria-expanded'), 'true');
  assert.match(await toggleQ1.innerText(), /Ocultar gabarito/);
  assert.equal(await boxQ1.evaluate(el => el.classList.contains('hidden')), false);
  const gabaritoText = await boxQ1.innerText();
  assert.match(gabaritoText, /Ósteon \(sistema de Havers\)/);
  assert.match(gabaritoText, /<script>alert\(1\)<\/script>/);
  assert.equal(await boxQ1.locator('script').count(), 0);

  await toggleQ1.click();
  assert.equal(await toggleQ1.getAttribute('aria-expanded'), 'false');
  assert.match(await toggleQ1.innerText(), /Ver gabarito/);
  assert.equal(await boxQ1.evaluate(el => el.classList.contains('hidden')), true);
  assert.equal(micro.pageErrors.length, 0);

  // 2. CMS: editar lâmina carrega gabarito, atualiza e persiste em questoes[0].gabarito
  const cms = await openAtlasPage(t, {
    urlPath: '/index.html?frente=admin',
    initialModulos: {
      osseo: { id: 'osseo', title: 'Tecido Ósseo', disciplina: 'histologia' }
    },
    initialLaminas: [slideComGabarito]
  });

  await cms.page.waitForFunction(() => Boolean(window.App?.editarLaminaCms && window.App?.alternarTopicoCms));
  await cms.page.click('#btnTopicoAcervo');
  await cms.page.waitForFunction(() => (document.getElementById('tabelaAcervoCms')?.innerText || '').includes('Osso Maduro (10x)'));
  await cms.page.evaluate(() => window.App.editarLaminaCms('FFGk5d9kOAct5HIDdjQ7'));
  await cms.page.waitForSelector('#dashQuestaoGabarito_q-1');

  const valorInicial = await cms.page.locator('#dashQuestaoGabarito_q-1').inputValue();
  assert.match(valorInicial, /Ósteon \(sistema de Havers\)/);

  await cms.page.fill('#dashQuestaoGabarito_q-1', '  Ósteon: lamelas concêntricas ao redor do canal de Havers.  ');
  await cms.page.evaluate(() => window.App.publicarLaminaCms());
  await cms.page.waitForFunction(() => Boolean(window.__lastSavedSlide));

  const alerts = await cms.page.evaluate(() => window.__alerts);
  assert.deepEqual(alerts, []);
  const saved = await cms.page.evaluate(() => window.__lastSavedSlide);
  assert.equal(saved.id, 'FFGk5d9kOAct5HIDdjQ7');
  assert.equal(saved.data.questoes[0].gabarito, 'Ósteon: lamelas concêntricas ao redor do canal de Havers.');
  assert.equal(saved.data.questoes[1].gabarito, '');
  assert.equal(cms.pageErrors.length, 0);
});

test('CMS importa questões em lote via JSON vinculando pinos (círculo e seta) e suporta questões gerais sem coordenada', async t => {
  const slideComPinos = {
    id: 'FFGk5d9kOAct5HIDdjQ7',
    data: {
      status: 'ativa',
      nome: 'Osso Maduro (10x)',
      disciplina: 'histologia',
      topico: 'osseo',
      coloracao: 'Desgaste',
      maxMagnification: 10,
      objetivaCaptura: 10,
      mpp: 0.624,
      fotoLargura: 640,
      fotoAltura: 480,
      revisaoEditorial: 5,
      imagemUrl: 'assets/histologia/osso_maduro_desgaste_ct_2.0.dzi',
      descricaoHTML: '<p>Corte transversal.</p>',
      pinos: [
        { id: 'pin-osteon', type: 'circle', rotulo: 'Ósteon 1', x: 1566.65, y: 2512.13, radius: 150 },
        { id: 'pin-volk', type: 'arrow', rotulo: 'Canal de Volkmann 1', x: 1191.1, y: 1058.58, endX: 1209.1, endY: 1170.58 }
      ],
      questoes: [
        { id: 'q-antiga', numero: 1, titulo: 'Antiga para substituir', gabarito: 'Velho', x: 100, y: 100 }
      ]
    }
  };

  const cms = await openAtlasPage(t, {
    urlPath: '/index.html?frente=admin',
    initialModulos: {
      osseo: { id: 'osseo', title: 'Tecido Ósseo', disciplina: 'histologia' }
    },
    initialLaminas: [slideComPinos]
  });

  await cms.page.waitForFunction(() => Boolean(window.App?.editarLaminaCms && window.App?.alternarTopicoCms));
  await cms.page.click('#btnTopicoAcervo');
  await cms.page.waitForFunction(() => (document.getElementById('tabelaAcervoCms')?.innerText || '').includes('Osso Maduro (10x)'));
  await cms.page.evaluate(() => window.App.editarLaminaCms('FFGk5d9kOAct5HIDdjQ7'));
  await cms.page.waitForSelector('#btnToggleImportarQuestoes');

  await cms.page.click('#btnToggleImportarQuestoes');
  assert.equal(await cms.page.locator('#dashImportarQuestoesBox').evaluate(el => el.classList.contains('hidden')), false);

  const payloadJson = [
    '```json',
    JSON.stringify([
      { pergunta: 'Qual método de preparo foi usado?', gabarito: 'Método de desgaste.' },
      { pino: 'osteon 1', pergunta: 'Identifique a unidade circular.', gabarito: 'Ósteon (sistema de Havers).' },
      { pino: 'Canal de Volkmann 1', pergunta: 'Identifique o canal transversal.', gabarito: 'Canal de Volkmann.' }
    ], null, 2),
    '```'
  ].join('\n');

  await cms.page.fill('#dashImportarQuestoesJson', payloadJson);
  await cms.page.check('#dashImportarSubstituirQuestoes');
  await cms.page.click('#btnConfirmarImportarQuestoes');

  await cms.page.waitForFunction(() => document.querySelectorAll('#dashListaQuestoes [data-q-input-id]').length === 3);
  assert.equal(await cms.page.locator('#dashImportarQuestoesBox').evaluate(el => el.classList.contains('hidden')), true);
  assert.match(await cms.page.locator('#dashListaQuestoes').innerText(), /Geral \(lâmina inteira\)/);

  await cms.page.evaluate(() => window.App.publicarLaminaCms());
  await cms.page.waitForFunction(() => Boolean(window.__lastSavedSlide));

  const saved = await cms.page.evaluate(() => window.__lastSavedSlide);
  assert.equal(saved.data.questoes.length, 3);
  assert.equal(saved.data.questoes[0].x, null);
  assert.equal(saved.data.questoes[0].y, null);
  assert.equal(saved.data.questoes[1].x, 1566.65);
  assert.equal(saved.data.questoes[1].y, 2512.13);
  assert.equal(saved.data.questoes[2].x, 1209.1);
  assert.equal(saved.data.questoes[2].y, 1170.58);
  assert.equal(cms.pageErrors.length, 0);

  // Verifica no Microscópio que a questão geral não exibe botão "Focar", mas exibe o gabarito expansível
  const micro = await openAtlasPage(t, {
    urlPath: '/microscopio.html?id=FFGk5d9kOAct5HIDdjQ7',
    initialModulos: {
      osseo: { id: 'osseo', title: 'Tecido Ósseo', disciplina: 'histologia' }
    },
    initialLaminas: [{ id: saved.id, data: saved.data }]
  });

  await micro.page.waitForFunction(() => {
    const btn = document.getElementById('btnTabQuestoes');
    const sk = document.getElementById('osdSkeleton');
    return Boolean(btn) && (!sk || sk.style.display === 'none' || sk.style.pointerEvents === 'none');
  });
  await micro.page.click('#btnTabQuestoes');
  await micro.page.waitForSelector('.card-questao');

  const cards = micro.page.locator('.card-questao');
  assert.equal(await cards.count(), 3);
  assert.doesNotMatch(await cards.nth(0).locator('[data-questao-focus-id]').innerText(), /Focar/i);
  assert.match(await cards.nth(1).locator('[data-questao-focus-id]').innerText(), /Focar/i);
  await cards.nth(0).locator('[data-questao-gabarito-toggle]').click();
  assert.match(await cards.nth(0).locator('[data-questao-gabarito-box]').innerText(), /Método de desgaste\./);
  assert.equal(micro.pageErrors.length, 0);
});
