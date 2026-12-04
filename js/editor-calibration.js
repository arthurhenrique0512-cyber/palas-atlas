import { calcularMppPorMicrometro, mppDentroDaFaixa, FAIXAS_MPP_ESPERADAS, escalaCadastradaValida } from './optics-calibration.js?v=20261203';
import { captureImagePath, normalizeImagePath } from './slide-capture.js?v=20261203';

const el = id => document.getElementById(id);
let editing = null;
let profiles = [];
let formObjective = null;
let formImage = '';

function matchesCapture(slide, objective) {
  const normalizedSource = captureImagePath(slide);
  return Boolean(normalizedSource && normalizedSource === normalizeImagePath(el('dashImgUrl').value) &&
    Number(slide.objetivaCaptura || slide.maxMagnification || 40) === objective);
}

export function populateCalibration(slides, current = editing, reset = false) {
  editing = current;
  const select = el('calibrationMode');
  const validScale = escalaCadastradaValida(current);
  let previous = reset ? (validScale ? 'current' : current?.mpp ? 'measure' : 'estimate') : select.value;
  const objective = Number(el('dashMaxMagnification').value);
  const image = normalizeImagePath(el('dashImgUrl').value);
  const changed = objective !== formObjective || image !== formImage;
  formObjective = objective;
  formImage = image;
  if (changed && !reset && previous.startsWith('profile:')) previous = 'estimate';
  profiles = slides.filter(s => s.calibracao && Number(s.calibracao.objetiva) === objective && escalaCadastradaValida(s));
  select.replaceChildren(new Option('Estimar pela objetiva', 'estimate'), new Option('Medir com micrômetro', 'measure'));
  if (validScale && matchesCapture(current, objective)) {
    select.add(new Option('Manter a escala cadastrada', 'current'));
  }
  for (const slide of profiles) {
    select.add(new Option(slide.calibracao.equipamento + ' · ' + slide.nome, 'profile:' + slide.id));
  }
  select.value = previous;
  if (!select.value) select.value = 'estimate';
  if (reset || changed) {
    const cal = reset && validScale && matchesCapture(current, objective) && Number(current?.calibracao?.objetiva) === objective
      ? current.calibracao : null;
    el('calibrationEquipment').value = cal?.equipamento ? String(cal.equipamento) : '';
    el('calibrationUm').value = cal?.distanciaUm > 0 ? String(cal.distanciaUm) : '';
    el('calibrationPx').value = cal?.distanciaPx > 0 ? String(cal.distanciaPx) : '';
  }
  el('calibrationReference').hidden = select.value !== 'measure';
}

export function readCalibration({ validateRange = false } = {}) {
  const objective = Number(el('dashMaxMagnification').value);
  if (!FAIXAS_MPP_ESPERADAS[objective]) throw new Error('Selecione a objetiva da captura.');
  const mode = el('calibrationMode').value;
  if (mode === 'current' && editing) {
    if (!matchesCapture(editing, objective) || !escalaCadastradaValida(editing)) {
      throw new Error('A imagem ou a objetiva mudou. Escolha a escala da nova captura.');
    }
    return {
      mpp: editing.mpp,
      metodoCalibracao: editing.metodoCalibracao || 'declarado',
      calibracao: editing.calibracao || null
    };
  }
  if (mode === 'estimate') {
    return { mpp: 6.24 / objective, metodoCalibracao: 'estimativa_objetiva', calibracao: null };
  }
  let reference;
  if (mode === 'measure') {
    if (objective !== formObjective || normalizeImagePath(el('dashImgUrl').value) !== formImage) {
      throw new Error('A captura mudou. Meça a referência na nova configuração.');
    }
    reference = {
      equipamento: el('calibrationEquipment').value.trim(),
      objetiva: objective,
      distanciaUm: el('calibrationUm').valueAsNumber,
      distanciaPx: el('calibrationPx').valueAsNumber
    };
  } else {
    reference = profiles.find(slide => 'profile:' + slide.id === mode)?.calibracao;
  }
  const mpp = reference && calcularMppPorMicrometro(reference);
  if (!reference?.equipamento || Number(reference.objetiva) !== objective || !Number.isFinite(mpp) || mpp <= 0) {
    throw new Error('Informe o equipamento e as duas distâncias positivas da referência.');
  }
  if (validateRange && mppDentroDaFaixa(objective, mpp) === false) {
    const faixa = FAIXAS_MPP_ESPERADAS[objective];
    throw new Error(
      `Escala de ${mpp.toFixed(4)} µm/px está fora da faixa esperada para ${objective}x (${faixa.min}–${faixa.max} µm/px). Revise a objetiva ou as distâncias medidas no micrômetro.`
    );
  }
  return { mpp, metodoCalibracao: 'micrometro', calibracao: reference };
}
