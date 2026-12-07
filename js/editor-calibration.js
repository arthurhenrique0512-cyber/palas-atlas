import {
  calcularMppPorMicrometro,
  mppDentroDaFaixa,
  FAIXAS_MPP_ESPERADAS,
  escalaCadastradaValida,
  FOTO_PADRAO_BANCADA
} from './optics-calibration.js?v=20261207';
import { captureImagePath, normalizeImagePath } from './slide-capture.js?v=20261207';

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

const PHOTO_PRESETS = {
  '1920x1080': [1920, 1080],
  '640x480': [640, 480],
  '1280x720': [1280, 720],
  '2592x1944': [2592, 1944]
};

export function setPhotoDimensions(width, height) {
  const presetEl = el('calibrationPhotoPreset');
  const customBox = el('calibrationPhotoCustom');
  const wEl = el('calibrationPhotoW');
  const hEl = el('calibrationPhotoH');
  if (!presetEl) return;

  const fw = Number(width) > 0 ? Math.round(Number(width)) : FOTO_PADRAO_BANCADA.largura;
  const fh = Number(height) > 0 ? Math.round(Number(height)) : FOTO_PADRAO_BANCADA.altura;
  const key = `${fw}x${fh}`;
  if (Object.hasOwn(PHOTO_PRESETS, key)) {
    presetEl.value = key;
    if (customBox) customBox.hidden = true;
  } else {
    presetEl.value = 'custom';
    if (customBox) customBox.hidden = false;
  }
  if (wEl) wEl.value = String(fw);
  if (hEl) hEl.value = String(fh);
}

function readPhotoDimensions({ validate = false } = {}) {
  const presetEl = el('calibrationPhotoPreset');
  if (!presetEl) {
    return {
      fotoLargura: FOTO_PADRAO_BANCADA.largura,
      fotoAltura: FOTO_PADRAO_BANCADA.altura
    };
  }
  const presetVal = presetEl.value;
  if (presetVal && presetVal !== 'custom' && Object.hasOwn(PHOTO_PRESETS, presetVal)) {
    const [fotoLargura, fotoAltura] = PHOTO_PRESETS[presetVal];
    return { fotoLargura, fotoAltura };
  }
  const wEl = el('calibrationPhotoW');
  const hEl = el('calibrationPhotoH');
  const rawW = wEl ? (Number.isFinite(wEl.valueAsNumber) ? wEl.valueAsNumber : Number(wEl.value)) : NaN;
  const rawH = hEl ? (Number.isFinite(hEl.valueAsNumber) ? hEl.valueAsNumber : Number(hEl.value)) : NaN;
  const valid = Number.isFinite(rawW) && Number.isFinite(rawH) && rawW >= 100 && rawH >= 100;
  if (!valid) {
    if (validate) {
      throw new Error('Informe largura e altura válidas (mínimo 100 px) para 1 foto individual.');
    }
    return {
      fotoLargura: FOTO_PADRAO_BANCADA.largura,
      fotoAltura: FOTO_PADRAO_BANCADA.altura
    };
  }
  return {
    fotoLargura: Math.round(rawW),
    fotoAltura: Math.round(rawH)
  };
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
    if (reset && matchesCapture(current, objective) && Number(current?.fotoLargura) > 0 && Number(current?.fotoAltura) > 0) {
      setPhotoDimensions(current.fotoLargura, current.fotoAltura);
    } else if (reset) {
      setPhotoDimensions(FOTO_PADRAO_BANCADA.largura, FOTO_PADRAO_BANCADA.altura);
    }
  }
  const presetEl = el('calibrationPhotoPreset');
  const customBox = el('calibrationPhotoCustom');
  if (presetEl && customBox) {
    customBox.hidden = presetEl.value !== 'custom';
  }
  el('calibrationReference').hidden = select.value !== 'measure';
}

export function readCalibration({ validateRange = false } = {}) {
  const objective = Number(el('dashMaxMagnification').value);
  if (!FAIXAS_MPP_ESPERADAS[objective]) throw new Error('Selecione a objetiva da captura.');
  const { fotoLargura, fotoAltura } = readPhotoDimensions({ validate: validateRange });
  const mode = el('calibrationMode').value;
  if (mode === 'current' && editing) {
    if (!matchesCapture(editing, objective) || !escalaCadastradaValida(editing)) {
      throw new Error('A imagem ou a objetiva mudou. Escolha a escala da nova captura.');
    }
    return {
      mpp: editing.mpp,
      metodoCalibracao: editing.metodoCalibracao || 'declarado',
      calibracao: editing.calibracao || null,
      fotoLargura,
      fotoAltura
    };
  }
  if (mode === 'estimate') {
    const isVga = fotoLargura === 640 && fotoAltura === 480;
    const mppEstimado = isVga
      ? Number(((6.24 * 1080 / 480) / objective).toFixed(4))
      : 6.24 / objective;
    return {
      mpp: mppEstimado,
      metodoCalibracao: isVga ? 'estimativa_vga_sensor_0.5x' : 'estimativa_objetiva',
      calibracao: null,
      fotoLargura,
      fotoAltura
    };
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
  return { mpp, metodoCalibracao: 'micrometro', calibracao: reference, fotoLargura, fotoAltura };
}
