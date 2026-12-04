import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

async function openBench(t) {
  const assets = new Map([
    ['assistente_captura.html', 'text/html'], ['bench-styles.css', 'text/css'],
    ['bench-copilot.js', 'text/javascript'], ['capture_grid_engine.js', 'text/javascript'],
    ['microscope-camera.js', 'text/javascript']
  ]);
  const server = createServer(async (request, response) => {
    const file = new URL(request.url, 'http://localhost').pathname.slice(1);
    if (!assets.has(file)) { response.writeHead(404).end(); return; }
    response.setHeader('Content-Type', assets.get(file) + '; charset=utf-8');
    response.end(await readFile(new URL('../../tools/fiji/' + file, import.meta.url)));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ acceptDownloads: true });
  await context.route(/^https:\/\//, route => route.abort());
  const url = 'http://127.0.0.1:' + server.address().port + '/assistente_captura.html';
  return { context, url };
}

async function capture(page, expectedStep) {
  await page.locator('#btnTriggerCapture').click();
  await page.waitForFunction(n => window.PalasApp.engine.currentStep === n, expectedStep);
}

async function waitForVideo(page) {
  await page.waitForFunction(() => {
    const { cameraManager } = window.PalasApp;
    return cameraManager.isActive && cameraManager.videoElement.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
  });
}

async function resumeSession(page) {
  await page.locator('#btnRecoveryResume').click();
  await page.waitForFunction(() => !document.querySelector('main').inert);
}

test('a bancada recupera os mesmos JPEGs e só avança depois de salvar', async t => {
  const { context, url } = await openBench(t);
  let page = await context.newPage();
  async function jpeg(index) {
    const downloaded = page.waitForEvent('download');
    await page.locator('#gallery-thumb-' + index).click();
    return readFile(await (await downloaded).path());
  }
  await page.goto(url);
  await page.locator('#btnStartSimulatorBanner').click();
  await waitForVideo(page);
  for (const count of [1, 2]) await capture(page, count);
  const original = [await jpeg(0), await jpeg(1)];
  await page.close();
  page = await context.newPage();
  await page.goto(url);
  await page.reload();
  await page.locator('#recoveryBanner').waitFor({ state: 'visible' });
  assert.equal(await page.locator('main').getAttribute('inert'), '');
  await resumeSession(page);
  assert.equal(await page.locator('main').getAttribute('inert'), null);
  assert.deepEqual([await jpeg(0), await jpeg(1)], original);
  await page.locator('#btnStartSimulatorBanner').click();
  await waitForVideo(page);
  await page.evaluate(() => {
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
  });
  await capture(page, 3);
  await page.evaluate(() => {
    window.PalasApp.persistence.commitFrame = async () => { throw new DOMException('Sem espaço', 'QuotaExceededError'); };
  });
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#btnTriggerCapture').click();
  assert.equal(await page.evaluate(() => window.PalasApp.engine.currentStep), 3);
  assert.equal(await page.locator('#capturedCount').textContent(), '3');
});

test('retomar a câmera exige vídeo disponível e conserva a orientação dos JPEGs', async t => {
  const { context, url } = await openBench(t);
  // Sensor determinístico: o quadrante inferior direito é azul e o restante é vermelho.
  await context.addInitScript(() => {
    navigator.mediaDevices.enumerateDevices = async () => [{ kind: 'videoinput', deviceId: 'sensor', label: 'Sensor' }];
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 120;
      const ctx = canvas.getContext('2d');
      const stream = canvas.captureStream(5);
      const draw = () => {
        ctx.fillStyle = 'red';
        ctx.fillRect(0, 0, 160, 120);
        ctx.fillStyle = 'blue';
        ctx.fillRect(80, 60, 80, 60);
      };
      draw();
      setInterval(draw, 200);
      return stream;
    };
  });
  const page = await context.newPage();
  await page.goto(url);
  await page.locator('#btnStartCameraBanner').click();
  await waitForVideo(page);
  await page.locator('#btnFlipH').click();
  await page.locator('#btnFlipV').click();
  await capture(page, 1);
  await page.reload();
  await resumeSession(page);
  const message = page.waitForEvent('dialog').then(async dialog => {
    const text = dialog.message();
    await dialog.accept();
    return text;
  });
  await page.locator('#btnTriggerCapture').click();
  assert.match(await message, /Ligue a câmera/);
  assert.equal(await page.evaluate(() => window.PalasApp.engine.currentStep), 1);
  assert.equal(await page.evaluate(async () => (await window.PalasApp.persistence.readSession()).frames.length), 1);
  assert.equal(await page.locator('#btnFlipH').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#btnFlipV').getAttribute('aria-pressed'), 'true');
  await page.locator('#btnStartCameraBanner').click();
  await waitForVideo(page);
  await capture(page, 2);
  const topLeftColors = await page.evaluate(async () => {
    const { frames } = await window.PalasApp.persistence.readSession();
    return Promise.all(frames.map(async frame => {
      const img = new Image();
      img.src = frame.jpegUrl;
      await img.decode();
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      return Array.from(ctx.getImageData(12, 12, 1, 1).data);
    }));
  });
  assert.equal(topLeftColors.length, 2);
  for (const [r, g, b] of topLeftColors) assert.ok(r < 20 && g < 20 && b > 230);
});

test('duas abas preservam o espelhamento e o nome alterados separadamente', async t => {
  const { context, url } = await openBench(t);
  const first = await context.newPage();
  await first.goto(url);
  await first.locator('#tabModeSynthetic').click();
  await capture(first, 1);
  const second = await context.newPage();
  await second.goto(url);
  await resumeSession(second);
  await first.locator('#btnFlipH').click();
  await second.locator('#sampleNameInput').fill('amostra renomeada');
  await first.reload();
  await resumeSession(first);
  assert.equal(await first.locator('#btnFlipH').getAttribute('aria-pressed'), 'true');
  assert.equal(await first.locator('#sampleNameInput').inputValue(), 'amostra renomeada');
});

test('registrar externamente um campo refotografado remove apenas o JPEG desse campo', async t => {
  const { context, url } = await openBench(t);
  const page = await context.newPage();
  await page.goto(url);
  await page.locator('#btnStartSimulatorBanner').click();
  await waitForVideo(page);
  await capture(page, 1);
  await capture(page, 2);
  await page.locator('#btnPrev').click();
  await page.locator('#tabModeSynthetic').click();
  await capture(page, 2);
  assert.equal(await page.locator('#gallery-thumb-1').count(), 0);
  assert.equal(await page.locator('#capturedCount').textContent(), '1');
  await page.reload();
  await resumeSession(page);
  const archive = await page.evaluate(() => window.PalasApp.persistence.readSession());
  assert.deepEqual(archive.frames.map(frame => frame.stepIndex), [0]);
  assert.equal(await page.locator('#gallery-thumb-0').count(), 1);
});

test('zerar a bancada invalida o cache de outra aba e preserva retomada de sessões legadas', async t => {
  const { context, url } = await openBench(t);
  const first = await context.newPage();
  await first.goto(url);
  await first.locator('#btnStartSimulatorBanner').click();
  await waitForVideo(first);
  await capture(first, 1);
  const second = await context.newPage();
  await second.goto(url);
  await resumeSession(second);
  const pending = await context.newPage();
  await pending.goto(url);
  await pending.locator('#recoveryBanner').waitFor({ state: 'visible' });
  first.once('dialog', dialog => dialog.accept());
  await first.locator('#btnReset').click();
  await first.waitForFunction(() => window.PalasApp.engine.currentStep === 0);
  await resumeSession(pending);
  assert.equal(await pending.evaluate(() => window.PalasApp.engine.currentStep), 0);
  await second.locator('#sampleNameInput').fill('nome na aba antiga');
  await second.reload();
  await second.locator('#tabModeSynthetic').click();
  await capture(second, 1);
  assert.equal(await second.locator('#recoveryBanner').isVisible(), false);
  assert.equal(await second.locator('#sampleNameInput').inputValue(), 'osso_maduro');
  const saved = await second.evaluate(() => window.PalasApp.persistence.readSession());
  assert.equal(saved.state.currentStep, 1);
  assert.equal(saved.frames.length, 0);
  await second.reload();
  await resumeSession(second);
  assert.equal(await second.locator('#captureActionLabel').textContent(), 'Registrar campo externo');
  await capture(second, 2);

  const legacyContext = await context.browser().newContext();
  await legacyContext.route(/^https:\/\//, route => route.abort());
  const legacy = await legacyContext.newPage();
  await legacy.goto(url);
  await legacy.evaluate(() => localStorage.setItem(window.PalasApp.persistence.storageKey, JSON.stringify({
    version: 2, mode: 'dynamic', currentStep: 3, rows: 5, sampleName: 'legada'
  })));
  await legacy.reload();
  await resumeSession(legacy);
  assert.equal(await legacy.evaluate(() => window.PalasApp.engine.currentStep), 3);
  assert.equal(await legacy.locator('#sampleNameInput').inputValue(), 'legada');
  await legacy.locator('#sampleNameInput').fill('legada retomada');
  await legacy.reload();
  await resumeSession(legacy);
  assert.equal(await legacy.locator('#sampleNameInput').inputValue(), 'legada retomada');
});
