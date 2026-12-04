import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcularMppPorMicrometro, emitirCertidaoOptica, escalaCadastradaValida } from '../../js/optics-calibration.js';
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
  } finally {
    globalThis.document = prevDocument;
    globalThis.Option = prevOption;
  }
});
