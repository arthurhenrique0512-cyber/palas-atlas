import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  calcularMppPorMicrometro,
  emitirCertidaoOptica,
  escalaCadastradaValida,
  resolverDimensoesFotoEfetivas,
  calcularEscalaAncoraFoto,
  calcularZoomAncoraFoto
} from '../../js/optics-calibration.js';
import { populateCalibration, readCalibration } from '../../js/editor-calibration.js';
import { isCurator } from '../../js/curator.js';
import security from '../../netlify/functions/_shared/wsi-security.js';
import tileAuth from '../../netlify/functions/tile-auth.js';
import proxy from '../../netlify/functions/tile-proxy.js';

test('somente a permissão explícita e a autorização do servidor habilitam o painel', async t => {
  const gate = t.mock.method(globalThis, 'fetch', async () => Response.json({curator: true}));
  const user = claims => ({ getIdTokenResult: async () => ({ claims }) });
  assert.equal(await isCurator(null), false);
  assert.equal(await isCurator(user({ email: 'aluno@example.invalid' })), false);
  assert.equal(await isCurator(user({ admin: true })), true);
  assert.equal(await isCurator({ ...user({ admin: true }), isAnonymous: true }), false);
  assert.equal(gate.mock.callCount(), 1);
  gate.mock.mockImplementation(async () => new Response(null, {status: 401}));
  assert.equal(await isCurator(user({ admin: true })), false);
});

test('a régua usa a referência da captura e identifica a estimativa', () => {
  const calibracao = { distanciaUm: 10, distanciaPx: 50, objetiva: 40, equipamento: 'Bancada de teste' };
  const mpp = calcularMppPorMicrometro(calibracao);
  const perfil = { calibracoes: { 40: 0.156 } };
  const measured = emitirCertidaoOptica({ perfil, lamina: { mpp, calibracao, metodoCalibracao: 'micrometro' } });
  assert.equal(measured.mppEfetivo, 0.2);
  assert.equal(measured.selo, 'verificada');
  const estimated = emitirCertidaoOptica({ perfil, lamina: { mpp: 0.156, metodoCalibracao: 'estimativa_objetiva' } });
  assert.notEqual(estimated.selo, 'verificada');
  assert.equal(calcularMppPorMicrometro({ distanciaUm: 10, distanciaPx: 0 }), null);
  const roundedSlide = {
    objetivaCaptura: 40, mpp: 0.3333, metodoCalibracao: 'micrometro',
    calibracao: { equipamento: 'Bancada R', objetiva: 40, distanciaUm: 10, distanciaPx: 30 }
  };
  assert.equal(escalaCadastradaValida(roundedSlide), true);
  assert.equal(emitirCertidaoOptica({ lamina: roundedSlide }).selo, 'verificada');
});

test('alunos na mesma rede têm cotas independentes e tile-auth bloqueia emissão em loop', async t => {
  const address = '127.0.0.1';
  const slide = 'lamina-real1';
  const doc = { name:'projects/demo/databases/(default)/documents/laminas/pele',
    fields:{ status:{stringValue:'ativa'},imagemUrl:{stringValue:slide+'.dzi'} } };
  t.mock.method(globalThis, 'fetch', async url => {
    assert.ok(String(url).includes('firestore.googleapis.com'));
    return Response.json(String(url).endsWith(':runQuery') ? [{document:doc}] : doc);
  });
  const tickets = Array.from({ length: 5 }, () => security.signTileToken(slide, address).token);
  assert.equal(new Set(tickets).size, tickets.length);
  for (const ticket of tickets) {
    for (let n = 0; n < 25; n++) {
      const response = await proxy.handler({
        httpMethod: 'GET', headers: { 'client-ip': address },
        queryStringParameters: { p: slide + '_files/0/0_0.jpg', t: ticket }
      });
      assert.equal(response.statusCode, 200);
    }
  }

  const abuserIp = '198.51.100.77';
  let limitedStatus = 200;
  for (let i = 0; i < 85; i++) {
    const authRes = await tileAuth.handler({
      httpMethod: 'GET', headers: { 'client-ip': abuserIp },
      queryStringParameters: { id: slide }
    });
    limitedStatus = authRes.statusCode;
    if (limitedStatus === 429) {
      assert.ok(Number(authRes.headers['Retry-After']) >= 1);
      break;
    }
  }
  assert.equal(limitedStatus, 429);
});

test('editor de calibração preserva URL curta normalizada, preenche referência e barra faixa implausível', () => {
  const prevDocument = globalThis.document;
  const prevOption = globalThis.Option;
  try {
    globalThis.Option = class { constructor(text, value) { this.text = text; this.value = value; } };
    const options = [];
    let selected = '';
    const select = {
      replaceChildren(...opts) { options.length = 0; options.push(...opts); selected = opts[0]?.value || ''; },
      add(opt) { options.push(opt); },
      get value() { return selected; },
      set value(v) { selected = options.some(o => o.value === v) ? v : ''; }
    };
    const makeInput = (value = '') => ({
      value,
      get valueAsNumber() { return this.value === '' ? Number.NaN : Number(this.value); }
    });
    const elements = {
      dashImgUrl: makeInput('assets/histologia/lamina-real1.dzi'),
      dashMaxMagnification: makeInput('40'),
      calibrationMode: select,
      calibrationReference: { hidden: true },
      calibrationEquipment: makeInput(''),
      calibrationUm: makeInput(''),
      calibrationPx: makeInput('')
    };
    globalThis.document = { getElementById: id => elements[id] };

    const slide = {
      id: 's1', nome: 'Pele', imagemUrl: 'lamina-real1.dzi', maxMagnification: 40,
      mpp: 0.2, metodoCalibracao: 'micrometro',
      calibracao: { equipamento: 'Bancada A', objetiva: 40, distanciaUm: 10, distanciaPx: 50 }
    };
    populateCalibration([slide], slide, true);
    assert.equal(select.value, 'current');
    assert.equal(elements.calibrationEquipment.value, 'Bancada A');
    assert.equal(elements.calibrationUm.value, '10');
    assert.equal(elements.calibrationPx.value, '50');

    select.value = 'measure';
    elements.calibrationUm.value = '100';
    elements.calibrationPx.value = '200'; // 0.50 µm/px fora da faixa de 40x (0.035–0.47)
    assert.throws(() => readCalibration({ validateRange: true }), /fora da faixa esperada/);
    elements.calibrationPx.value = '500'; // 0.20 µm/px válido
    assert.equal(readCalibration({ validateRange: true }).mpp, 0.2);
    assert.equal(readCalibration({ validateRange: true }).fotoLargura, 1920);
    assert.equal(readCalibration({ validateRange: true }).fotoAltura, 1080);
  } finally {
    globalThis.document = prevDocument;
    globalThis.Option = prevOption;
  }
});

test('âncora de 1 foto individual mantém escala histológica uniforme entre viewports e resoluções', () => {
  const deManifesto = resolverDimensoesFotoEfetivas({
    manifesto: { fotoLargura: 1920, fotoAltura: 1080 },
    lamina: { fotoLargura: 640, fotoAltura: 480 },
    perfil: { fotoLargura: 1280, fotoAltura: 720 },
    fatorReducao: 0.5
  });
  assert.equal(deManifesto.origem, 'manifesto');
  assert.equal(deManifesto.larguraEfetiva, 960);
  assert.equal(deManifesto.alturaEfetiva, 540);

  const deLamina = resolverDimensoesFotoEfetivas({
    lamina: { fotoLargura: 640, fotoAltura: 480 },
    perfil: { fotoLargura: 1920, fotoAltura: 1080 }
  });
  assert.equal(deLamina.origem, 'lamina');
  assert.equal(deLamina.ladoMenorEfetivo, 480);

  // Abrir/fechar sidebar no desktop (1000x730 <-> 1396x730) mantém exatamente a mesma escala âncora
  const noteAberta = calcularEscalaAncoraFoto({
    containerLargura: 1000, containerAltura: 730, fotoLargura: 1920, fotoAltura: 1080
  });
  const noteFechada = calcularEscalaAncoraFoto({
    containerLargura: 1396, containerAltura: 730, fotoLargura: 1920, fotoAltura: 1080
  });
  assert.equal(noteAberta.escala, noteFechada.escala);
  assert.ok(Math.abs(noteAberta.escala - 730 / 1080) < 1e-9);
  assert.equal(noteAberta.upscalingTela, false);

  // Monitor 1600x880 e celular 390x690
  const monitor = calcularEscalaAncoraFoto({
    containerLargura: 1600, containerAltura: 880, fotoLargura: 1920, fotoAltura: 1080
  });
  assert.ok(Math.abs(monitor.escala - 880 / 1080) < 1e-9);
  const celular = calcularEscalaAncoraFoto({
    containerLargura: 390, containerAltura: 690, fotoLargura: 1920, fotoAltura: 1080
  });
  assert.ok(Math.abs(celular.escala - 390 / 1080) < 1e-9);

  // Captura VGA (640x480) respeita teto 2.0x e compensa escala até ele
  const vgaNote = calcularEscalaAncoraFoto({
    containerLargura: 1000, containerAltura: 730, fotoLargura: 640, fotoAltura: 480
  });
  assert.ok(Math.abs(vgaNote.escala - 730 / 480) < 1e-9);
  assert.equal(vgaNote.upscalingTela, true);
  assert.equal(vgaNote.limitadaPorTeto, false);
  const vgaMonitor4k = calcularEscalaAncoraFoto({
    containerLargura: 2400, containerAltura: 1200, fotoLargura: 640, fotoAltura: 480
  });
  assert.equal(vgaMonitor4k.escala, 2.0);
  assert.equal(vgaMonitor4k.limitadaPorTeto, true);

  // zoomAncora = zoomPixelNativo * escala
  const dziW = 6430;
  const zoomPixel = dziW / 1000;
  const zoomAncora = calcularZoomAncoraFoto({
    zoomPixelNativo: zoomPixel,
    containerLargura: 1000,
    containerAltura: 730,
    fotoLargura: 1920,
    fotoAltura: 1080
  });
  assert.ok(Math.abs(zoomAncora - zoomPixel * (730 / 1080)) < 1e-9);

  // Coerência histológica vertical entre Full HD (0.16 µm/px) e VGA (0.36 µm/px) em 40x
  const certFhd = emitirCertidaoOptica({
    lamina: { objetivaCaptura: 40, mpp: 0.16, fotoLargura: 1920, fotoAltura: 1080 }
  });
  const certVga = emitirCertidaoOptica({
    lamina: { objetivaCaptura: 40, mpp: 0.36, fotoLargura: 640, fotoAltura: 480 }
  });
  assert.ok(Math.abs(certFhd.campoFotoUm.altura - 172.8) < 1e-6);
  assert.ok(Math.abs(certVga.campoFotoUm.altura - 172.8) < 1e-6);
  assert.ok(certVga.alertas.some(a => a.codigo === 'captura_baixa_resolucao'));
});
