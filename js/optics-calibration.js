/**
 * ============================================================================
 * PALAS ATLAS — CERTIDÃO ÓPTICA (Calibração e Ampliação Real por Lâmina)
 * ============================================================================
 * Módulo puro (sem DOM) compartilhado pelo Microscópio Virtual, pelo CMS e
 * pelos testes automatizados.
 *
 * Princípio físico:
 *   A única grandeza verdadeira de uma imagem de microscopia digital é o
 *   tamanho real de cada pixel — µm/pixel (MPP). Ampliação máxima, régua e
 *   campo de visão DERIVAM do MPP; nunca de um número digitado.
 *
 *   Uma lâmina varrida com a objetiva O e costurada sem reamostragem possui,
 *   em resolução nativa (1 px imagem = 1 px tela), exatamente a ampliação O.
 *   Se qualquer etapa (costura, exportação, DZI) reduziu a imagem por um
 *   fator f (< 1), o MPP efetivo aumenta (MPP / f) e a ampliação máxima real
 *   cai proporcionalmente (O × f). Ampliar além disso é "ampliação vazia".
 *
 * Fórmulas:
 *   MPP_efetivo       = MPP_calibrado / fatorReducao
 *   Ampliação_máxima  = Objetiva × (MPP_calibrado / MPP_efetivo)
 *   Ampliação_exibida = Ampliação_máxima × (zoomAtual / zoomNativo)
 * ============================================================================
 */

/** Objetivas comerciais reconhecidas pelo sistema. */
export const OBJETIVAS_PADRAO = [2, 4, 10, 20, 40, 60, 100];

/** Dimensões padrão de 1 foto individual da bancada (Full HD 16:9). */
export const FOTO_PADRAO_BANCADA = { largura: 1920, altura: 1080 };

/** Limite máximo de ampliação CSS sobre pixels da imagem (evita pixelação excessiva em telas 4K ou capturas VGA). */
export const FATOR_UPSCALE_MAXIMO_TELA = 2.0;

/**
 * Faixas plausíveis de MPP (µm/pixel) na resolução nativa de cada objetiva,
 * cobrindo sensores de 1,4–6,5 µm com adaptadores C-mount de 0,35x a 1,0x.
 * Fora destas faixas, a calibração ou a objetiva declarada é suspeita.
 */
export const FAIXAS_MPP_ESPERADAS = {
  2:   { min: 0.70,  max: 9.30 },
  4:   { min: 0.35,  max: 4.65 },
  10:  { min: 0.14,  max: 1.86 },
  20:  { min: 0.07,  max: 0.93 },
  40:  { min: 0.035, max: 0.47 },
  60:  { min: 0.023, max: 0.31 },
  100: { min: 0.014, max: 0.19 }
};

/** Tolerância (fração) para considerar duas dimensões/ampliações equivalentes. */
const TOLERANCIA_IGUALDADE = 0.01;
/** Tolerância (fração) na checagem geométrica da grade de costura. */
const TOLERANCIA_GRADE = 0.20;

export const SELOS = {
  VERIFICADA: "verificada",
  ESTIMADA: "estimada",
  NAO_VERIFICADA: "nao_verificada"
};

function numeroPositivo(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function mppCompativel(a, b) {
  const va = numeroPositivo(a);
  const vb = numeroPositivo(b);
  if (!va || !vb) return false;
  return Math.abs(va - vb) / Math.max(va, vb) <= 5e-4;
}

/**
 * Estimativa teórica de MPP a partir do hardware.
 *   MPP ≈ tamanho do pixel do sensor (µm) ÷ (objetiva × adaptador C-mount)
 */
export function estimarMppTeorico({ tamanhoPixelSensorUm, objetiva, adaptador = 1 } = {}) {
  const px = numeroPositivo(tamanhoPixelSensorUm);
  const obj = numeroPositivo(objetiva);
  const ad = numeroPositivo(adaptador) || 1;
  if (!px || !obj) return null;
  return px / (obj * ad);
}

/**
 * Calibração por micrômetro objetivo: distância conhecida (µm) entre duas
 * marcas e a distância medida em pixels na foto (mesma objetiva).
 */
export function calcularMppPorMicrometro({ distanciaUm, distanciaPx } = {}) {
  const um = numeroPositivo(distanciaUm);
  const px = numeroPositivo(distanciaPx);
  if (!um || !px) return null;
  return um / px;
}

/**
 * Fator de redução aplicado entre a imagem costurada e a pirâmide final.
 * 1.0 = resolução preservada; 0.5 = reduzida pela metade.
 * Nunca retorna > 1 (ampliar a imagem não cria resolução).
 */
export function calcularFatorReducao({ costuraLargura, costuraAltura, dziLargura, dziAltura } = {}) {
  const cw = numeroPositivo(costuraLargura);
  const dw = numeroPositivo(dziLargura);
  if (!cw || !dw) return 1;
  let fator = dw / cw;
  const ch = numeroPositivo(costuraAltura);
  const dh = numeroPositivo(dziAltura);
  if (ch && dh) fator = Math.min(fator, dh / ch);
  if (Math.abs(fator - 1) <= TOLERANCIA_IGUALDADE) return 1;
  return Math.min(1, fator);
}

export function calcularMppEfetivo(mppCalibrado, fatorReducao = 1) {
  const mpp = numeroPositivo(mppCalibrado);
  const f = numeroPositivo(fatorReducao) || 1;
  if (!mpp) return null;
  return mpp / Math.min(1, f);
}

export function calcularAmpliacaoMaximaReal(objetiva, mppCalibrado, mppEfetivo) {
  const obj = numeroPositivo(objetiva);
  const mc = numeroPositivo(mppCalibrado);
  const me = numeroPositivo(mppEfetivo);
  if (!obj) return null;
  if (!mc || !me) return obj;
  return obj * (mc / me);
}

/**
 * Checagem geométrica da grade: a largura costurada deve ser compatível com
 *   fotoLargura + (colunas − 1) × fotoLargura × (1 − overlap)
 * Um desvio grande indica reamostragem em alguma etapa.
 */
export function verificarGradeCostura({ fotoLargura, fotoAltura, colunas, linhas, overlap, costuraLargura, costuraAltura } = {}) {
  const fw = numeroPositivo(fotoLargura);
  const fh = numeroPositivo(fotoAltura);
  const c = numeroPositivo(colunas);
  const l = numeroPositivo(linhas);
  const cw = numeroPositivo(costuraLargura);
  const ch = numeroPositivo(costuraAltura);
  if (!fw || !fh || !c || !l || !cw || !ch) return null;

  let ov = Number(overlap) || 0;
  if (ov >= 1) ov = ov / 100; // aceita 1..90 (%) ou fração < 1 (ex: 0.15)
  ov = Math.max(0, Math.min(0.9, ov));

  const esperadaLargura = fw + (c - 1) * fw * (1 - ov);
  const esperadaAltura  = fh + (l - 1) * fh * (1 - ov);
  const desvioLargura = (cw - esperadaLargura) / esperadaLargura;
  const desvioAltura  = (ch - esperadaAltura) / esperadaAltura;
  const escalaEstimada = Math.min(cw / esperadaLargura, ch / esperadaAltura);

  return {
    esperadaLargura: Math.round(esperadaLargura),
    esperadaAltura: Math.round(esperadaAltura),
    desvioLargura,
    desvioAltura,
    escalaEstimada,
    consistente: Math.abs(desvioLargura) <= TOLERANCIA_GRADE && Math.abs(desvioAltura) <= TOLERANCIA_GRADE
  };
}

export function mppDentroDaFaixa(objetiva, mpp) {
  const faixa = FAIXAS_MPP_ESPERADAS[Number(objetiva)];
  const m = numeroPositivo(mpp);
  if (!faixa || !m) return null;
  return m >= faixa.min && m <= faixa.max;
}

/**
 * Resolve as dimensões efetivas (px no espaço DZI) de 1 foto individual capturada.
 * Prioridade: manifesto (.optics.json) > documento da lâmina > perfil padrão da bancada.
 */
export function resolverDimensoesFotoEfetivas({ lamina = {}, manifesto = null, perfil = null, fatorReducao = 1 } = {}) {
  const m = manifesto || {};
  const cap = lamina?.capturaOptica || {};
  let larguraOriginal = null;
  let alturaOriginal = null;
  let origem = null;

  if (numeroPositivo(m.fotoLargura) && numeroPositivo(m.fotoAltura)) {
    larguraOriginal = Number(m.fotoLargura);
    alturaOriginal = Number(m.fotoAltura);
    origem = "manifesto";
  } else if (numeroPositivo(lamina?.fotoLargura) && numeroPositivo(lamina?.fotoAltura)) {
    larguraOriginal = Number(lamina.fotoLargura);
    alturaOriginal = Number(lamina.fotoAltura);
    origem = "lamina";
  } else if (numeroPositivo(cap.fotoLargura) && numeroPositivo(cap.fotoAltura)) {
    larguraOriginal = Number(cap.fotoLargura);
    alturaOriginal = Number(cap.fotoAltura);
    origem = "lamina";
  } else if (numeroPositivo(perfil?.fotoLargura) && numeroPositivo(perfil?.fotoAltura)) {
    larguraOriginal = Number(perfil.fotoLargura);
    alturaOriginal = Number(perfil.fotoAltura);
    origem = "perfil";
  }

  if (!larguraOriginal || !alturaOriginal) return null;

  const f = Math.min(1, numeroPositivo(fatorReducao) || 1);
  const larguraEfetiva = larguraOriginal * f;
  const alturaEfetiva = alturaOriginal * f;
  return {
    larguraOriginal,
    alturaOriginal,
    larguraEfetiva,
    alturaEfetiva,
    ladoMenorEfetivo: Math.min(larguraEfetiva, alturaEfetiva),
    ladoMaiorEfetivo: Math.max(larguraEfetiva, alturaEfetiva),
    fatorReducao: f,
    origem
  };
}

/**
 * Calcula a escala de imagem (CSS px / DZI px) na objetiva máxima, encaixando o
 * lado menor de 1 foto individual no lado menor do palco do visualizador.
 */
export function calcularEscalaAncoraFoto({
  containerLargura,
  containerAltura,
  fotoLargura,
  fotoAltura,
  maxUpscale = FATOR_UPSCALE_MAXIMO_TELA
} = {}) {
  const cw = numeroPositivo(containerLargura);
  const ch = numeroPositivo(containerAltura);
  const fw = numeroPositivo(fotoLargura);
  const fh = numeroPositivo(fotoAltura);
  if (!cw || !ch || !fw || !fh) return null;

  const escalaBruta = Math.min(cw, ch) / Math.min(fw, fh);
  const cap = numeroPositivo(maxUpscale) || FATOR_UPSCALE_MAXIMO_TELA;
  const escala = Math.min(cap, escalaBruta);
  return {
    escala,
    escalaBruta,
    limitadaPorTeto: escalaBruta > cap,
    upscalingTela: escala > 1.005
  };
}

/**
 * Converte o zoom pixel 1:1 (imageToViewportZoom(1)) no zoom âncora da objetiva máxima.
 */
export function calcularZoomAncoraFoto({
  zoomPixelNativo,
  containerLargura,
  containerAltura,
  fotoLargura,
  fotoAltura,
  maxUpscale = FATOR_UPSCALE_MAXIMO_TELA
} = {}) {
  const zn = numeroPositivo(zoomPixelNativo);
  if (!zn) return null;
  const res = calcularEscalaAncoraFoto({
    containerLargura,
    containerAltura,
    fotoLargura,
    fotoAltura,
    maxUpscale
  });
  return res ? zn * res.escala : zn;
}

/**
 * Emite a Certidão Óptica de uma lâmina.
 *
 * @param {Object} params
 * @param {Object} [params.lamina]    Documento da lâmina (Firestore/acervo)
 * @param {Object} [params.manifesto] Conteúdo do <lamina>.optics.json (pipeline)
 * @param {Object} [params.perfil]    Perfil óptico do equipamento (calibrações)
 * @param {Object} [params.dimensoesDzi] { largura, altura } lidas do DZI aberto
 */
export function emitirCertidaoOptica({ lamina = {}, manifesto = null, perfil = null, dimensoesDzi = null } = {}) {
  const m = manifesto || {};
  const alertas = [];

  // 1. Objetiva de captura (manifesto > lâmina)
  const objetiva =
    numeroPositivo(m.objetiva) ||
    numeroPositivo(lamina.objetivaCaptura) ||
    numeroPositivo(lamina.maxMagnification) ||
    numeroPositivo(lamina.maxMag) ||
    40;

  // 2. MPP calibrado e procedência
  let mppCalibrado = null;
  let metodo = "declarado";
  const calibPerfil = perfil && perfil.calibracoes ? numeroPositivo(perfil.calibracoes[String(objetiva)]) : null;
  const metodoPerfil = String((perfil && perfil.metodo) || "").toLowerCase();

  if (numeroPositivo(m.mppCalibrado)) {
    mppCalibrado = Number(m.mppCalibrado);
    metodo = String(m.metodoCalibracao || "manifesto").toLowerCase();
  } else if (numeroPositivo(lamina.mpp)) {
    mppCalibrado = Number(lamina.mpp);
    metodo = String(lamina.metodoCalibracao || "declarado").toLowerCase();
  } else if (calibPerfil) {
    mppCalibrado = calibPerfil;
    metodo = metodoPerfil || "perfil";
  } else {
    const teorico = estimarMppTeorico({
      tamanhoPixelSensorUm: m.tamanhoPixelSensorUm ?? perfil?.tamanhoPixelSensorUm,
      objetiva,
      adaptador: m.adaptador ?? perfil?.adaptador
    });
    if (teorico) {
      mppCalibrado = teorico;
      metodo = "teorico_sensor";
    }
  }

  // 3. Fator de redução entre costura e DZI
  const dziLargura = numeroPositivo(dimensoesDzi?.largura) || numeroPositivo(m.dziLargura);
  const dziAltura  = numeroPositivo(dimensoesDzi?.altura)  || numeroPositivo(m.dziAltura);
  const fatorManifesto = numeroPositivo(m.fatorReducao) || numeroPositivo(lamina?.fatorReducao);
  let fatorReducao = fatorManifesto || 1;
  if (numeroPositivo(m.costuraLargura) && dziLargura) {
    const fatorPorDimensoes = calcularFatorReducao({
      costuraLargura: m.costuraLargura,
      costuraAltura: m.costuraAltura,
      dziLargura,
      dziAltura
    });
    fatorReducao = fatorManifesto ? Math.min(fatorManifesto, fatorPorDimensoes) : fatorPorDimensoes;
  }
  fatorReducao = Math.min(1, fatorReducao);

  if (fatorReducao < 1) {
    alertas.push({
      nivel: "aviso",
      codigo: "imagem_reduzida",
      mensagem: `A imagem foi reduzida para ${(fatorReducao * 100).toFixed(1)}% entre a costura e a pirâmide DZI. A ampliação máxima real foi rebaixada automaticamente.`
    });
  }

  // 4. Checagem geométrica da grade (detecta reamostragem dentro da costura)
  const grade = verificarGradeCostura({
    fotoLargura: m.fotoLargura,
    fotoAltura: m.fotoAltura,
    colunas: m.grade?.colunas,
    linhas: m.grade?.linhas,
    overlap: m.grade?.overlap,
    costuraLargura: m.costuraLargura,
    costuraAltura: m.costuraAltura
  });
  if (grade && !grade.consistente) {
    alertas.push({
      nivel: "aviso",
      codigo: "grade_inconsistente",
      mensagem: `Dimensões costuradas (${m.costuraLargura}×${m.costuraAltura}) divergem do esperado pela grade (~${grade.esperadaLargura}×${grade.esperadaAltura}). Verifique se as fotos foram redimensionadas antes da costura.`
    });
  }

  const mppEfetivo = mppCalibrado ? calcularMppEfetivo(mppCalibrado, fatorReducao) : null;
  let ampliacaoMaxima = mppCalibrado
    ? calcularAmpliacaoMaximaReal(objetiva, mppCalibrado, mppEfetivo)
    : objetiva * fatorReducao;
  ampliacaoMaxima = Math.max(0.1, Math.round(ampliacaoMaxima * 10) / 10);

  // 5. Faixa plausível do MPP efetivo para a objetiva declarada
  const mppValidacao = mppEfetivo || mppCalibrado;
  if (mppValidacao && mppDentroDaFaixa(objetiva, mppValidacao) === false) {
    const faixa = FAIXAS_MPP_ESPERADAS[objetiva];
    alertas.push({
      nivel: "erro",
      codigo: "mpp_fora_da_faixa",
      mensagem: `MPP de ${mppValidacao.toFixed(4)} µm/px é implausível para objetiva de ${objetiva}x (faixa esperada ${faixa.min}–${faixa.max} µm/px). Revise a objetiva declarada ou a calibração.`
    });
  }

  // 6. Selo de procedência
  let selo = SELOS.NAO_VERIFICADA;
  const temManifesto = !!manifesto;
  const referenciaConfere = Number(lamina.calibracao?.objetiva) === objetiva &&
    mppCompativel(calcularMppPorMicrometro(lamina.calibracao || {}), mppCalibrado);
  if (mppCalibrado && metodo.includes("micrometro") && (temManifesto || referenciaConfere)) {
    selo = SELOS.VERIFICADA;
  } else if (mppCalibrado && (temManifesto || metodo.includes("micrometro") || metodo === "teorico_sensor")) {
    selo = SELOS.ESTIMADA;
  }
  if (alertas.some(a => a.nivel === "erro")) {
    if (selo === SELOS.VERIFICADA) selo = SELOS.ESTIMADA;
    else if (selo === SELOS.ESTIMADA) selo = SELOS.NAO_VERIFICADA;
  }
  if (!temManifesto) {
    alertas.push({
      nivel: "info",
      codigo: "sem_manifesto",
      mensagem: "Lâmina sem manifesto de captura (.optics.json). A ampliação máxima usa a objetiva declarada e não pôde ser comprovada."
    });
  }

  // 7. Dimensão física da lâmina digitalizada e âncora de 1 foto individual
  let dimensaoFisicaMm = null;
  if (mppEfetivo && dziLargura && dziAltura) {
    dimensaoFisicaMm = {
      largura: (dziLargura * mppEfetivo) / 1000,
      altura: (dziAltura * mppEfetivo) / 1000
    };
  }

  const fotoIndividual = resolverDimensoesFotoEfetivas({ lamina, manifesto, perfil, fatorReducao });
  const campoFotoUm = (fotoIndividual && mppEfetivo)
    ? {
        largura: fotoIndividual.larguraEfetiva * mppEfetivo,
        altura: fotoIndividual.alturaEfetiva * mppEfetivo
      }
    : null;

  if (!fotoIndividual || fotoIndividual.origem === "perfil") {
    alertas.push({
      nivel: "info",
      codigo: "foto_individual_padrao",
      mensagem: "Dimensão de 1 foto individual não declarada na lâmina; usando referência padrão da bancada."
    });
  }
  if (fotoIndividual && fotoIndividual.ladoMenorEfetivo < 720) {
    alertas.push({
      nivel: "aviso",
      codigo: "captura_baixa_resolucao",
      mensagem: `Captura individual em baixa resolução (${Math.round(fotoIndividual.larguraEfetiva)}×${Math.round(fotoIndividual.alturaEfetiva)} px). O aumento máximo usa reescalonamento compensado para preservar a escala histológica.`
    });
  }

  return {
    objetiva,
    mppCalibrado,
    mppEfetivo,
    fatorReducao,
    ampliacaoMaxima,
    metodo,
    selo,
    alertas,
    grade,
    dimensaoFisicaMm,
    fotoIndividual,
    campoFotoUm,
    perfilOptico: m.perfilOptico || lamina.perfilOptico || null,
    emitidaEm: new Date().toISOString()
  };
}

/**
 * Ampliação exibida para o zoom atual. Nunca ultrapassa a ampliação máxima.
 */
export function calcularAmpliacaoExibida(ampliacaoMaxima, zoomAtual, zoomNativo) {
  const amax = numeroPositivo(ampliacaoMaxima);
  const z = numeroPositivo(zoomAtual);
  const zn = numeroPositivo(zoomNativo);
  if (!amax || !z || !zn) return null;
  const amp = amax * (z / zn);
  // Erros de ponto flutuante da mola do OpenSeadragon no teto
  if (amp >= amax * (1 - 0.005)) return amax;
  return amp;
}

/** Zoom do visualizador correspondente a uma ampliação desejada. */
export function calcularZoomParaAmpliacao(ampliacao, ampliacaoMaxima, zoomNativo) {
  const a = numeroPositivo(ampliacao);
  const amax = numeroPositivo(ampliacaoMaxima);
  const zn = numeroPositivo(zoomNativo);
  if (!a || !amax || !zn) return null;
  return zn * (Math.min(a, amax) / amax);
}

/**
 * Largura real (µm) do campo exibido na tela.
 * IMPORTANTE: `zoomNativo` deve ser o zoom pixel 1:1 (`imageToViewportZoom(1)`),
 * onde 1 px de tela mostra 1 px de imagem (MPP efetivo), e não o zoom âncora da foto.
 */
export function calcularCampoDeVisaoUm(larguraTelaPx, zoomAtual, zoomNativo, mppEfetivo) {
  const w = numeroPositivo(larguraTelaPx);
  const z = numeroPositivo(zoomAtual);
  const zn = numeroPositivo(zoomNativo);
  const mpp = numeroPositivo(mppEfetivo);
  if (!w || !z || !zn || !mpp) return null;
  return w * (zn / z) * mpp;
}

/** Formata comprimento em µm/mm de forma legível. */
export function formatarComprimento(um) {
  const v = Number(um);
  if (!Number.isFinite(v) || v <= 0) return "—";
  if (v >= 1000) return `${(v / 1000).toFixed(v >= 10000 ? 1 : 2).replace(".", ",")} mm`;
  if (v >= 100) return `${Math.round(v)} µm`;
  return `${v.toFixed(1).replace(".", ",")} µm`;
}

/** Objetiva disponível para a lâmina? (respeita tolerância de 1%) */
export function objetivaDisponivel(objetiva, ampliacaoMaxima) {
  const o = numeroPositivo(objetiva);
  const amax = numeroPositivo(ampliacaoMaxima);
  if (!o || !amax) return false;
  return o <= amax * (1 + TOLERANCIA_IGUALDADE);
}

export const ROTULOS_SELO = {
  verificada: "Verificada por micrômetro",
  estimada: "Estimada",
  nao_verificada: "Não verificada"
};

export function escalaCadastradaValida(lamina) {
  const mpp = Number(lamina?.mpp);
  const objetiva = Number(lamina?.objetivaCaptura || lamina?.maxMagnification || 40);
  if (!Number.isFinite(mpp) || mpp <= 0 || mppDentroDaFaixa(objetiva, mpp) === false) return false;
  if (!lamina.calibracao && lamina.metodoCalibracao !== 'micrometro') return true;
  const referencia = lamina.calibracao;
  return Boolean(referencia?.equipamento && Number(referencia.objetiva) === objetiva &&
    mppCompativel(calcularMppPorMicrometro(referencia), mpp));
}
