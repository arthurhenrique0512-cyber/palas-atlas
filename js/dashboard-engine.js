/**
 * ============================================================================
 * MOTOR DO PAINEL DO DESENVOLVEDOR E CMS DE MAPEAMENTO (PALAS ATLAS V3)
 * ============================================================================
 * CHAVES CANONICAS DO DOCUMENTO FIRESTORE:
 *   nome          -> Nome da lamina
 *   disciplina    -> Disciplina academica
 *   topico        -> Modulo curricular
 *   coloracao     -> Tecnica de coloracao
 *   imagemUrl     -> URL do arquivo .dzi ou imagem estatica (CHAVE CRITICA)
 *   descricaoHTML -> HTML do texto descritivo com pin-link (CHAVE CRITICA)
 *   status        -> 'ativa' ou 'inativa'
 *   pinos         -> Array de marcadores { id, rotulo, x, y }
 * Zero Truncamento | Zero Emojis | Clinical Precision UI
 */

import { saveSlide, watchSlideSync } from "./editor-sync.js?v=20261203";
import { requireCuratorSession } from "./curator.js?v=20261203";
import { populateCalibration, readCalibration, setPhotoDimensions } from "./editor-calibration.js?v=20261207";
import { captureImagePath, normalizeImagePath, imagemParaVisor } from "./slide-capture.js?v=20261207";
import { db } from "./firebase-config.js";
import { getState, setFrenteAtiva } from "./state.js";
import { sanitizarHTMLDescricao, removerConteudoPerigoso, escaparHTML } from "./sanitizer.js";
import { invalidarCacheBusca } from "./search-engine.js?v=20261207v3";
import {
  DISCIPLINE_META,
  subscribeModules,
  getModulesByDiscipline,
  getModuleById,
  getModuleTitle,
  gerarSlugModulo,
  isValidModuleId,
  isBaseModule,
  normalizeDisciplineSlug,
  getDisciplineLabel,
  getDisciplineDefaultBibliography,
  getNextOrderForDiscipline,
  upsertLocalModule,
  removeLocalModule
} from "./modules-store.js?v=20261207v3";

const LAMINAS_ESSENCIAIS = [
  { id: "cw3XGCgUwN71XdlwkUe5", nome: "Osso Maduro v3.0 (40x HD Panorama)", tipo: "dzi", formato: "Deep Zoom Image (.dzi)", caminho: "assets/histologia/osso_maduro_desgaste_ct_3.0.dzi", largura: 6430, altura: 5630 },
  { id: "FFGk5d9kOAct5HIDdjQ7", nome: "Osso Maduro v2.0 (10x Mapeamento)", tipo: "dzi", formato: "Deep Zoom Image (.dzi)", caminho: "assets/histologia/osso_maduro_desgaste_ct_2.0.dzi", largura: 2300, altura: 3670 },
  { id: "96ZYqoM2SV8p4fB2QgeM", nome: "Osso Maduro Original (40x Desgaste)", tipo: "dzi", formato: "Deep Zoom Image (.dzi)", caminho: "assets/histologia/osso_maduro_desgaste_ct.dzi", largura: 6120, altura: 4944 },
  { id: "a3oRvXvJpMKAtU2RE85q", nome: "Pele Espessa (40x H&E)", tipo: "dzi", formato: "Deep Zoom Image (.dzi)", caminho: "assets/histologia/lamina-real1.dzi", largura: 2536, altura: 9370 }
];

let editorPins = [];
let editorQuestoes = [];
let modoCriacaoQuestao = false;
let viewerInstance = null;
let laminaEmEdicaoId = null;
let revisaoEmEdicao = 0;
let imagemOriginalEmEdicao = "";
let imagemDasMarcacoes = "";
let acervoFirestoreCache = [];
let acervoAssetsCache = [];
let modoAnotacaoAtual = "pin"; // 'pin' | 'circle' | 'arrow'
let raioCirculoAtual = 250;
let setaPontoOrigem = null;
let filtroStatusAtual = "todos";
let _unsubDashboardAcervo = null;
let _unsubDashboardModulos = null;
let _cmsAuthUnsub = null;
let stopSync = null;
let _acervoCarregado = false;
let _acervoErro = null;
let _editorAutoLoadTimer = null;
let _editorTrackers = [];
let moduloEmEdicaoId = null;
let moduloEmEdicaoDisciplina = null;
let summaryPointsEmEdicao = [];
let laminasDoModuloCache = [];
let modoNovoModulo = false;
let slugEditadoManualmente = false;
let refEditadaManualmente = false;

function getAuthenticatedUser() {
  return window.App?.getCurrentUser?.() || null;
}

function destruirTrackersEditor() {
  while (_editorTrackers.length > 0) {
    const tracker = _editorTrackers.pop();
    try { tracker.destroy(); } catch (e) {}
  }
}

// Capítulos curriculares gerenciados centralmente em js/modules-store.js

export function toggleDashboard() {
  const currentState = getState();
  if (currentState && currentState.frenteAtiva === "dashboard") {
    if (window.App && typeof window.App.goHome === "function") {
      window.App.goHome();
    } else {
      setFrenteAtiva(null);
    }
  } else {
    setFrenteAtiva("dashboard");
    inicializarPainelCms();
  }
}

export function alternarTopicoCms(topico) {
  const contEditor = document.getElementById("topicoCmsEditor");
  const contAcervo = document.getElementById("topicoCmsAcervo");
  const contModulos = document.getElementById("topicoCmsModulos");

  if (topico !== "editor") {
    destruirTrackersEditor();
    if (viewerInstance && typeof viewerInstance.destroy === "function") {
      try { viewerInstance.destroy(); } catch (e) {}
      viewerInstance = null;
    }
  }
  
  const btnEditor = document.getElementById("btnTopicoEditor");
  const btnAcervo = document.getElementById("btnTopicoAcervo");
  const btnModulos = document.getElementById("btnTopicoModulos");
  
  const clsAtivo = "flex-1 lg:flex-initial whitespace-nowrap px-1.5 sm:px-3.5 py-2 lg:py-1.5 text-[10px] sm:text-xs font-semibold text-center rounded-lg transition-all cursor-pointer bg-white text-slate-900 shadow-sm";
  const clsInativo = "flex-1 lg:flex-initial whitespace-nowrap px-1.5 sm:px-3.5 py-2 lg:py-1.5 text-[10px] sm:text-xs font-medium text-center rounded-lg transition-all cursor-pointer text-slate-600 hover:text-slate-900";
  
  if (contEditor) contEditor.classList.add("hidden");
  if (contAcervo) contAcervo.classList.add("hidden");
  if (contModulos) contModulos.classList.add("hidden");

  [btnEditor, btnAcervo, btnModulos].forEach(btn => {
    if (btn) btn.className = clsInativo;
  });

  if (topico === "acervo" || topico === "laminas") {
    if (contAcervo) contAcervo.classList.remove("hidden");
    if (btnAcervo) btnAcervo.className = clsAtivo;
    if (getAuthenticatedUser() && !_unsubDashboardAcervo) {
      if (!_cmsAuthUnsub) inicializarPainelCms();
      else conectarAcervoCmsFirestore();
    }
    renderizarTabelaAcervo();
  } else if (topico === "modulos" || topico === "resumo") {
    if (contModulos) contModulos.classList.remove("hidden");
    if (btnModulos) btnModulos.className = clsAtivo;
    popularSelectModulosCms();
    if (!modoNovoModulo) {
      const select = document.getElementById("cmsModuloSelect");
      if (select && select.value && !moduloEmEdicaoId) {
        onModuloSelecionado(select.value);
      } else if (select && !select.value) {
        select.value = "conjuntivo";
        onModuloSelecionado("conjuntivo");
      }
    }
  } else {
    if (contEditor) contEditor.classList.remove("hidden");
    if (btnEditor) btnEditor.className = clsAtivo;
    if (!viewerInstance && document.getElementById("osd-editor-viewer")) {
      const inputUrl = document.getElementById("dashImgUrl");
      const urlAtual = (inputUrl && inputUrl.value.trim()) || "assets/histologia/osso_maduro_desgaste_ct_3.0.dzi";
      carregarImagemNoEditor(urlAtual, undefined, true);
    }
  }
}

export function filtroAcervoCms(filtro) {
  filtroStatusAtual = filtro || "todos";
  const btnTodos = document.getElementById("btnFiltroTodos");
  const btnAtivas = document.getElementById("btnFiltroAtivas");
  const btnInativas = document.getElementById("btnFiltroInativas");
  const clsAtivo = "px-3 py-1 rounded-lg transition-all bg-white text-slate-900 shadow-sm font-semibold cursor-pointer";
  const clsInativo = "px-3 py-1 rounded-lg transition-all text-slate-600 hover:text-slate-900 cursor-pointer";
  if (btnTodos) btnTodos.className = filtroStatusAtual === "todos" ? clsAtivo : clsInativo;
  if (btnAtivas) btnAtivas.className = filtroStatusAtual === "ativa" ? clsAtivo : clsInativo;
  if (btnInativas) btnInativas.className = filtroStatusAtual === "inativa" ? clsAtivo : clsInativo;
  renderizarTabelaAcervo();
}

/* ============================================================================
 * SELETOR DINÂMICO DE ASSETS (LÂMINAS DZI E IMAGENS)
 * ============================================================================ */

export async function carregarListaDeAssets(forcar = false) {
  const seletor = document.getElementById("dashAssetSelector");
  const badgeInfo = document.getElementById("dashAssetInfoBadge");
  if (!seletor) return;

  if (acervoAssetsCache.length > 0 && !forcar) {
    popularSeletorAssets(acervoAssetsCache);
    return;
  }

  seletor.innerHTML = `<option value="">Carregando acervo de lâminas...</option>`;
  try {
    const cacheBuster = `?t=${Date.now()}`;
    const user = getAuthenticatedUser();
    const token = await user?.getIdToken?.();
    const res = await fetch(`/api/assets${cacheBuster}`, { headers: token ? { Authorization: 'Bearer ' + token } : {} });
    if (!res.ok) throw new Error('Falha ao consultar as imagens do acervo.');
    const data = await res.json();
    let assets = Array.isArray(data.assets) ? data.assets : [];

    // Resolve caminho seguro caso /api/assets retorne manifesto sanitizado (sem campo `caminho`)
    assets = assets
      .map((a) => ({
        ...a,
        caminho: a.caminho || (a.id ? `assets/histologia/${a.id}${a.tipo === "dzi" ? ".dzi" : ""}` : "")
      }))
      .filter((a) => Boolean(a.caminho));

    // Lâminas essenciais garantidas sempre presentes no dropdown
    LAMINAS_ESSENCIAIS.forEach(e => {
      const eSlug = e.caminho.split("/").pop().replace(/\.dzi$/i, "").toLowerCase();
      const idx = assets.findIndex(a =>
        a.id === e.id ||
        a.caminho === e.caminho ||
        String(a.id || "").toLowerCase() === eSlug
      );
      if (idx === -1) {
        assets.unshift({ ...e });
      } else if (!assets[idx].caminho) {
        assets[idx].caminho = e.caminho;
      }
    });

    acervoAssetsCache = assets;
    popularSeletorAssets(assets);
    if (badgeInfo) {
      badgeInfo.textContent = `${assets.length} lâminas disponíveis no acervo`;
    }
  } catch (err) {
    console.warn("[Palas Atlas CMS] Falha ao carregar lista dinâmica de assets:", err);
    const fallbackAssets = LAMINAS_ESSENCIAIS.map((item) => ({ ...item }));
    acervoAssetsCache = fallbackAssets;
    popularSeletorAssets(fallbackAssets);
    if (badgeInfo) {
      badgeInfo.textContent = `${fallbackAssets.length} lâminas disponíveis no acervo`;
    }
  }
}

function popularSeletorAssets(assets) {
  const seletor = document.getElementById("dashAssetSelector");
  if (!seletor) return;

  const inputUrl = document.getElementById("dashImgUrl");
  const urlAtual = inputUrl ? inputUrl.value.trim() : "";

  let html = `<option value="">-- Selecione uma lâmina do acervo --</option>`;

  const dzis = assets.filter(a => a.tipo === "dzi" && a.caminho);
  const statics = assets.filter(a => a.tipo !== "dzi" && a.caminho);

  if (dzis.length > 0) {
    html += `<optgroup label="Lâminas Piramidais (Deep Zoom DZI)">`;
    dzis.forEach(a => {
      const selected = (urlAtual && (urlAtual === a.caminho || urlAtual.includes(a.id))) ? "selected" : "";
      const dims = a.largura > 0 ? ` [${Number(a.largura) || 0}×${Number(a.altura) || 0}]` : "";
      html += `<option value="${escaparHTML(a.caminho)}" data-tipo="dzi" data-nome="${escaparHTML(a.nome || "")}" ${selected}>${escaparHTML(a.nome || a.caminho)}${dims}</option>`;
    });
    html += `</optgroup>`;
  }

  if (statics.length > 0) {
    html += `<optgroup label="Imagens Estáticas (Alta Definição)">`;
    statics.forEach(a => {
      const selected = (urlAtual && (urlAtual === a.caminho || urlAtual.includes(a.id))) ? "selected" : "";
      html += `<option value="${escaparHTML(a.caminho)}" data-tipo="static" data-nome="${escaparHTML(a.nome || "")}" ${selected}>${escaparHTML(a.nome || a.caminho)}</option>`;
    });
    html += `</optgroup>`;
  }

  seletor.innerHTML = html;
}

export function onAssetSelecionado(caminho) {
  if (!caminho) return;
  const inputUrl = document.getElementById("dashImgUrl");
  const badgeInfo = document.getElementById("dashAssetInfoBadge");
  const nomeInput = document.getElementById("dashNomeLamina");
  
  if (inputUrl) inputUrl.value = caminho;

  const asset = acervoAssetsCache.find(a => a.caminho === caminho || a.url === caminho);
  const isDzi = caminho.endsWith(".dzi") || (asset && asset.tipo === "dzi");

  // Ajusta automaticamente o radio de tipo
  const radioDzi = document.querySelector('input[name="dashImgType"][value="dzi"]');
  const radioStatic = document.querySelector('input[name="dashImgType"][value="static"]');
  if (isDzi && radioDzi) radioDzi.checked = true;
  else if (!isDzi && radioStatic) radioStatic.checked = true;

  if (asset) {
    if (badgeInfo) {
      const dims = asset.largura > 0 ? ` (${asset.largura}×${asset.altura} px)` : "";
      const formatoLabel = asset.formato || (isDzi ? "Deep Zoom Image (.dzi)" : "Imagem Estática");
      badgeInfo.textContent = `${formatoLabel}${dims}`;
    }
    // Sugere o nome formatado caso seja nova lâmina ou campo vazio
    if (nomeInput && (!laminaEmEdicaoId || !nomeInput.value.trim())) {
      nomeInput.value = asset.nome || "";
    }
    if (!laminaEmEdicaoId && asset.maxMagnification) {
      const maxMagSelect = document.getElementById("dashMaxMagnification");
      if (maxMagSelect) {
        maxMagSelect.value = String(asset.maxMagnification);
        populateCalibration(acervoFirestoreCache);
      }
    }
    if (asset.fotoLargura > 0 && asset.fotoAltura > 0) {
      setPhotoDimensions(asset.fotoLargura, asset.fotoAltura);
    }
  }

  carregarImagemNoEditor(caminho, isDzi, false);
  exibirToastDiscreto(`Lâmina "${asset ? asset.nome : caminho}" carregada no canvas`, "emerald");
}

export function alternarModoCaminhoManual() {
  const containerManual = document.getElementById("containerManualPath");
  const containerSelect = document.getElementById("containerAssetSelector");
  const btnToggle = document.getElementById("btnToggleModoCaminho");
  if (!containerManual || !containerSelect) return;

  const estaManual = !containerManual.classList.contains("hidden");
  if (estaManual) {
    containerManual.classList.add("hidden");
    containerSelect.classList.remove("hidden");
    if (btnToggle) btnToggle.textContent = "Digitar URL manual";
  } else {
    containerManual.classList.remove("hidden");
    containerSelect.classList.add("hidden");
    if (btnToggle) btnToggle.textContent = "Selecionar da lista";
    const inputUrl = document.getElementById("dashImgUrl");
    if (inputUrl) inputUrl.focus();
  }
}

/* ============================================================================
 * MODOS DE ANOTAÇÃO E MARCAÇÃO (PONTO, CÍRCULO, SETA)
 * ============================================================================ */

export function definirModoAnotacao(modo) {
  if (!["pin", "circle", "arrow"].includes(modo)) return;
  modoAnotacaoAtual = modo;
  setaPontoOrigem = null;

  // Atualiza botões da barra lateral
  const btnPin = document.getElementById("dashBtnModoPin");
  const btnCircle = document.getElementById("dashBtnModoCircle");
  const btnArrow = document.getElementById("dashBtnModoArrow");

  const btnAtivoCls = "py-2 px-2.5 rounded-lg text-xs font-mono font-semibold flex items-center justify-center gap-1.5 transition-all bg-amber-50 text-amber-800 border border-amber-300 shadow-xs cursor-pointer";
  const btnInativoCls = "py-2 px-2.5 rounded-lg text-xs font-mono flex items-center justify-center gap-1.5 transition-all text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-slate-200 cursor-pointer";

  if (btnPin) btnPin.className = modo === "pin" ? btnAtivoCls : btnInativoCls;
  if (btnCircle) btnCircle.className = modo === "circle" ? btnAtivoCls : btnInativoCls;
  if (btnArrow) btnArrow.className = modo === "arrow" ? btnAtivoCls : btnInativoCls;

  // Atualiza botões rápidos sobre o canvas
  const quickPin = document.getElementById("dashQuickBtnPin");
  const quickCircle = document.getElementById("dashQuickBtnCircle");
  const quickArrow = document.getElementById("dashQuickBtnArrow");

  const quickAtivoCls = "px-2 py-1 rounded text-[10px] font-mono flex items-center gap-1 transition-all bg-teal-700 text-white border border-teal-500/50 shadow-sm cursor-pointer";
  const quickInativoCls = "px-2 py-1 rounded text-[10px] font-mono flex items-center gap-1 transition-all text-slate-300 hover:text-white border border-transparent hover:bg-slate-800 cursor-pointer";

  if (quickPin) quickPin.className = modo === "pin" ? quickAtivoCls : quickInativoCls;
  if (quickCircle) quickCircle.className = modo === "circle" ? quickAtivoCls : quickInativoCls;
  if (quickArrow) quickArrow.className = modo === "arrow" ? quickAtivoCls : quickInativoCls;

  // Painéis contextuais
  const configCirculo = document.getElementById("dashConfigCirculo");
  const configSeta = document.getElementById("dashConfigSeta");
  const arrowStatusText = document.getElementById("dashArrowStatusText");

  if (configCirculo) {
    if (modo === "circle") configCirculo.classList.remove("hidden");
    else configCirculo.classList.add("hidden");
  }

  if (configSeta) {
    if (modo === "arrow") {
      configSeta.classList.remove("hidden");
      if (arrowStatusText) {
        arrowStatusText.textContent = "Clique 1: Ponto de início da haste. Clique 2: Ponta da seta sobre a estrutura celular.";
      }
    } else {
      configSeta.classList.add("hidden");
    }
  }

  const rotulos = {
    pin: "Ponto Clássico",
    circle: `Círculo Delimitador (${raioCirculoAtual}px)`,
    arrow: "Seta Direcional (2 cliques)"
  };
  exibirToastDiscreto(`Ferramenta: ${rotulos[modo]}`, "amber");
}

export function onAtualizarRaioCirculo(val) {
  raioCirculoAtual = Number(val) || 250;
  const label = document.getElementById("dashCircleRadiusLabel");
  if (label) label.textContent = `${raioCirculoAtual} px`;
}

function conectarAcervoCmsFirestore() {
  if (typeof db === "undefined" || !db) {
    _acervoCarregado = true;
    _acervoErro = "SDK do Cloud Firestore indisponível.";
    renderizarTabelaAcervo();
    return;
  }
  if (!getAuthenticatedUser()) {
    if (typeof _unsubDashboardAcervo === "function") {
      try { _unsubDashboardAcervo(); } catch (e) {}
      _unsubDashboardAcervo = null;
    }
    acervoFirestoreCache = [];
    _acervoCarregado = false;
    _acervoErro = null;
    renderizarTabelaAcervo();
    return;
  }

  if (typeof _unsubDashboardAcervo === "function") {
    try { _unsubDashboardAcervo(); } catch (e) {}
    _unsubDashboardAcervo = null;
  }
  if (typeof _unsubDashboardModulos === "function") {
    try { _unsubDashboardModulos(); } catch (e) {}
    _unsubDashboardModulos = null;
  }
  _acervoCarregado = false;
  _acervoErro = null;
  renderizarTabelaAcervo();
  _unsubDashboardAcervo = db.collection("laminas").onSnapshot(
    (snapshot) => {
      _acervoCarregado = true;
      _acervoErro = null;
      acervoFirestoreCache = [];
      snapshot.forEach((doc) => {
        acervoFirestoreCache.push({ ...doc.data(), id: doc.id });
      });
      populateCalibration(acervoFirestoreCache);
      renderizarTabelaAcervo();
    },
    (err) => {
      console.error("[Cloud Firestore] Erro ao sincronizar laminas em tempo real:", err);
      _acervoCarregado = true;
      _acervoErro = err?.code || err?.message || "Erro desconhecido";
      renderizarTabelaAcervo();
    }
  );
}

export function inicializarPainelCms() {
  if (!_cmsAuthUnsub) {
    const refresh = () => {
      encerrarPainelCms();
      if (getState().frenteAtiva === 'dashboard') inicializarPainelCms();
    };
    window.addEventListener('palas-curator-change', refresh);
    _cmsAuthUnsub = () => window.removeEventListener('palas-curator-change', refresh);
  }
  if (!getAuthenticatedUser()) return;
  if (!stopSync) stopSync = watchSlideSync(getAuthenticatedUser());
  populateCalibration(acervoFirestoreCache);
  const refreshScale = () => {
    document.getElementById("calibrationReference").hidden = document.getElementById("calibrationMode").value !== "measure";
    const presetEl = document.getElementById("calibrationPhotoPreset");
    const customBox = document.getElementById("calibrationPhotoCustom");
    if (presetEl && customBox) customBox.hidden = presetEl.value !== "custom";
    atualizarCardAnaliseOpticaCms(viewerInstance?.world?.getItemAt(0), Number(document.getElementById("dashMaxMagnification").value));
  };
  const dashCalEl = document.getElementById("dashCalibration");
  if (dashCalEl) {
    dashCalEl.oninput = refreshScale;
    dashCalEl.onchange = refreshScale;
  }
  document.getElementById("dashMaxMagnification").onchange = () => {
    populateCalibration(acervoFirestoreCache);
    refreshScale();
  };
  const dashImgUrlInput = document.getElementById("dashImgUrl");
  if (dashImgUrlInput) {
    const onUrlChange = () => {
      populateCalibration(acervoFirestoreCache);
      refreshScale();
    };
    dashImgUrlInput.oninput = onUrlChange;
    dashImgUrlInput.onchange = onUrlChange;
  }
  atualizarTopicosCms("histologia");
  popularSelectModulosCms();
  if (!_unsubDashboardModulos) {
    _unsubDashboardModulos = subscribeModules(() => {
      const discAtual = document.getElementById("dashSelectDisciplina")?.value || "histologia";
      atualizarTopicosCms(discAtual, true);
      popularSelectModulosCms();
      renderizarTabelaAcervo();
    });
  }
  const refModuloEl = document.getElementById("cmsModuloReferencia");
  if (refModuloEl && !refModuloEl.__refListenerBound) {
    refModuloEl.__refListenerBound = true;
    refModuloEl.addEventListener("input", () => {
      if (modoNovoModulo) refEditadaManualmente = true;
    });
  }
  const seletorTopico = document.getElementById("dashSelectTopico");
  if (seletorTopico) seletorTopico.value = "osseo";
  atualizarInterfaceListaQuestoes();
  atualizarEstadoBotaoModoQuestao();
  inicializarEventosPreviewInterativo();
  carregarListaDeAssets();

  clearTimeout(_editorAutoLoadTimer);
  _editorAutoLoadTimer = setTimeout(() => {
    _editorAutoLoadTimer = null;
    if (!viewerInstance && document.getElementById("osd-editor-viewer") && !laminaEmEdicaoId) {
      carregarImagemNoEditor("assets/histologia/osso_maduro_desgaste_ct_3.0.dzi", true, true);
    }
  }, 200);

  conectarAcervoCmsFirestore();

}

function formatarNomeTopico(topico) {
  if (!topico) return "Geral";
  const clean = String(topico).trim();
  const fallback = clean.charAt(0).toUpperCase() + clean.slice(1);
  return getModuleTitle(clean, fallback);
}

export function renderizarTabelaAcervo() {
  const tbody = document.getElementById("tabelaAcervoCms");
  const statTotal = document.getElementById("statTotalLaminas");
  const statAtivas = document.getElementById("statAtivas");
  const statInativas = document.getElementById("statInativas");
  let contAtivas = 0;
  let contInativas = 0;
  acervoFirestoreCache.forEach((item) => {
    if (item.status === "ativa") contAtivas++;
    else contInativas++;
  });
  if (statTotal) statTotal.textContent = String(acervoFirestoreCache.length);
  if (statAtivas) statAtivas.textContent = String(contAtivas);
  if (statInativas) statInativas.textContent = String(contInativas);
  if (!tbody) return;

  if (!tbody.__cmsTableDelegated) {
    tbody.__cmsTableDelegated = true;
    tbody.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-cms-action]");
      if (!btn) return;
      const action = btn.getAttribute("data-cms-action");
      const id = btn.getAttribute("data-id");
      if (!id) return;
      if (action === "edit") editarLaminaCms(id);
      else if (action === "toggle") alternarStatusCms(id);
      else if (action === "delete") {
        const alvo = acervoFirestoreCache.find((item) => item.id === id);
        excluirLaminaCms(id, alvo ? alvo.nome : id);
      }
    });
  }

  if (!getAuthenticatedUser()) {
    tbody.innerHTML = `<tr><td colspan="7" class="py-12 text-center text-xs font-mono text-slate-400 italic">Faça login administrativo para sincronizar e gerenciar o acervo.</td></tr>`;
    return;
  }
  if (_acervoErro) {
    tbody.innerHTML = `<tr><td colspan="7" class="py-10 text-center text-xs font-mono text-rose-500"><div>Falha ao ler lâminas do Cloud Firestore (${escaparHTML(String(_acervoErro))}). Verifique permissões da conta administrativa ou a conexão.</div><button type="button" onclick="window.App.reconectarAcervoCms()" class="mt-2 inline-flex items-center px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium cursor-pointer">Tentar novamente</button></td></tr>`;
    return;
  }
  if (!_acervoCarregado) {
    tbody.innerHTML = `<tr><td colspan="7" class="py-10 text-center text-xs font-mono text-slate-400">Conectando ao Google Cloud Firestore e sincronizando lâminas...</td></tr>`;
    return;
  }
  if (acervoFirestoreCache.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="py-12 text-center text-xs font-mono text-slate-400 italic">Nenhum registro encontrado no Cloud Firestore. Cadastre sua primeira lâmina na Aba 1 (Editor &amp; Cadastro).</td></tr>`;
    return;
  }
  const listaFiltrada = acervoFirestoreCache.filter((lamina) => {
    if (filtroStatusAtual === "ativa") return lamina.status === "ativa";
    if (filtroStatusAtual === "inativa") return lamina.status !== "ativa";
    return true;
  });
  if (listaFiltrada.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="py-12 text-center text-xs font-mono text-slate-400 italic">Nenhuma lâmina corresponde ao filtro selecionado.</td></tr>`;
    return;
  }
  let rowsHtml = "";
  listaFiltrada.forEach((lamina) => {
    const totalPinos = (lamina.pinos || []).length;
    const idSafe = escaparHTML(String(lamina.id || ""));
    const isAtiva = lamina.status === "ativa";
    const badgeStatus = isAtiva
      ? `<span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200/60 text-emerald-700 text-[11px] font-medium"><span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span> Ativa</span>`
      : `<span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-600 text-[11px] font-medium"><span class="w-1.5 h-1.5 rounded-full bg-slate-400"></span> Inativa</span>`;
    const botaoAlternar = isAtiva
      ? `<button type="button" data-cms-action="toggle" data-id="${idSafe}" class="text-slate-600 hover:text-slate-900 px-2 py-1.5 rounded-lg hover:bg-slate-100 border border-slate-200/60 transition-all text-xs font-medium cursor-pointer">Inativar</button>`
      : `<button type="button" data-cms-action="toggle" data-id="${idSafe}" class="text-emerald-700 hover:text-emerald-800 px-2 py-1.5 rounded-lg hover:bg-emerald-50 border border-emerald-200/60 transition-all text-xs font-medium cursor-pointer">Ativar</button>`;
    const nomeTopico = formatarNomeTopico(lamina.topico);
    rowsHtml += `
      <tr class="hover:bg-slate-50/80 transition-colors border-b border-slate-100">
        <td class="py-3 px-4"><div class="flex flex-col"><span class="text-xs font-semibold text-slate-900">${escaparHTML(lamina.nome || "Peça Morfológica")}</span><span class="font-mono text-[11px] text-slate-400 mt-0.5">${idSafe}</span></div></td>
        <td class="py-3 px-4 text-xs text-slate-600 capitalize font-medium">${escaparHTML(lamina.disciplina || "histologia")}</td>
        <td class="py-3 px-4 text-xs text-slate-600 max-w-[220px] truncate" title="${escaparHTML(nomeTopico)}">${escaparHTML(nomeTopico)}</td>
        <td class="py-3 px-4 text-xs text-slate-600">${escaparHTML(lamina.coloracao || "Padrão")}</td>
        <td class="py-3 px-4 text-center whitespace-nowrap">${badgeStatus}</td>
        <td class="py-3 px-4 text-center"><div class="flex justify-center"><span class="flex items-center justify-center w-6 h-6 rounded-md bg-slate-100 border border-slate-200 text-slate-700 text-xs font-medium">${totalPinos}</span></div></td>
        <td class="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
          <button type="button" data-cms-action="edit" data-id="${idSafe}" class="text-teal-700 hover:text-teal-800 hover:bg-teal-50 px-2.5 py-1.5 rounded-lg border border-teal-200/60 transition-all text-xs font-medium cursor-pointer">Editar no Canvas</button>
          ${botaoAlternar}
          <button type="button" data-cms-action="delete" data-id="${idSafe}" class="text-slate-400 hover:text-rose-600 px-2 py-1.5 rounded-lg hover:bg-rose-50 transition-all text-xs font-medium cursor-pointer" title="Excluir Lâmina">
            <svg class="w-4 h-4 inline-block -mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
          </button>
        </td>
      </tr>
    `;
  });
  tbody.innerHTML = rowsHtml;
}

export async function alternarStatusCms(id) {
  if (!getAuthenticatedUser()) {
    alert("Sessão administrativa expirada ou não autenticada. Faça login novamente.");
    return;
  }
  const lamina = acervoFirestoreCache.find((item) => item.id === id);
  if (!lamina) return;
  const novoStatus = lamina.status === "ativa" ? "inativa" : "ativa";
  try {
    if (typeof db !== "undefined" && db) {
      await saveSlide(db.collection("laminas").doc(id), "update", { status: novoStatus }, lamina.revisaoEditorial ?? 0);
      invalidarCacheBusca();
      exibirToastDiscreto(
        `Lamina "${lamina.nome}" alterada para: ${novoStatus === "ativa" ? "Ativa e Publicada" : "Inativa (Rascunho)"}`,
        novoStatus === "ativa" ? "emerald" : "blue"
      );
    } else {
      alert("Comunicacao com o Cloud Firestore indisponivel no momento.");
    }
  } catch (error) {
    console.error("[Cloud Firestore] Erro ao alternar status da lamina:", error);
    alert(error.message || "Falha ao atualizar o status.");
  }
}

export async function editarLaminaCms(id) {
  let lamina = acervoFirestoreCache.find((item) => item.id === id);
  if (!lamina && typeof db !== "undefined" && db) {
    try {
      const docSnap = await db.collection("laminas").doc(id).get();
      if (docSnap.exists) lamina = { id: docSnap.id, ...docSnap.data() };
    } catch (err) {
      console.error("[Cloud Firestore] Erro ao buscar documento para edicao:", err);
    }
  }
  if (!lamina) { alert("Nao foi possivel localizar os dados da lamina para edicao."); return; }
  alternarTopicoCms("editor");
  laminaEmEdicaoId = id;
  revisaoEmEdicao = lamina.revisaoEditorial ?? 0;
  const nomeInput = document.getElementById("dashNomeLamina");
  const disciplinaSelect = document.getElementById("dashSelectDisciplina");
  const topicoSelect = document.getElementById("dashSelectTopico");
  const coloracaoSelect = document.getElementById("dashSelectColoracao");
  const statusSelect = document.getElementById("statusLamina");
  const imgUrlInput = document.getElementById("dashImgUrl");
  const editorTexto = document.getElementById("dashEditorTexto");
  if (nomeInput) nomeInput.value = lamina.nome || "";
  if (disciplinaSelect) { disciplinaSelect.value = lamina.disciplina || "histologia"; atualizarTopicosCms(lamina.disciplina || "histologia"); }
  if (topicoSelect && lamina.topico) {
    const slugTop = String(lamina.topico).trim();
    const existsOpt = Array.from(topicoSelect.options).some((opt) => opt.value === slugTop);
    if (!existsOpt) {
      const opt = document.createElement("option");
      opt.value = slugTop;
      opt.textContent = formatarNomeTopico(slugTop);
      topicoSelect.appendChild(opt);
    }
    topicoSelect.value = slugTop;
  }
  if (coloracaoSelect && lamina.coloracao) {
    coloracaoSelect.value = lamina.coloracao;
    if (!coloracaoSelect.value && lamina.coloracao.toLowerCase().includes("desgaste")) {
      coloracaoSelect.value = "Desgaste";
    }
  }
  if (statusSelect) statusSelect.value = lamina.status || "inativa";
  // Carrega maxMagnification ao editar
  const maxMagSelect = document.getElementById("dashMaxMagnification");
  if (maxMagSelect) maxMagSelect.value = String(lamina.objetivaCaptura || lamina.maxMagnification || 40);
  const urlImagem = captureImagePath(lamina);
  imagemOriginalEmEdicao = urlImagem;
  imagemDasMarcacoes = urlImagem;
  if (imgUrlInput) imgUrlInput.value = urlImagem;
  populateCalibration(acervoFirestoreCache, lamina, true);
  const assetSelect = document.getElementById("dashAssetSelector");
  if (assetSelect) {
    assetSelect.value = urlImagem;
  }
  if (editorTexto) editorTexto.innerHTML = removerConteudoPerigoso(lamina.descricaoHTML || lamina.descricao || "");

  destruirTrackersEditor();
  if (viewerInstance && typeof viewerInstance.clearOverlays === "function") viewerInstance.clearOverlays();

  editorPins = (lamina.pinos || []).map((pin, i) => {
    const rawEndX = pin.endX != null ? pin.endX : pin.end_x;
    const rawEndY = pin.endY != null ? pin.endY : pin.end_y;
    return {
      id: pin.id || `pin_${Date.now()}_${i}`,
      rotulo: pin.rotulo || pin.nome || `${i + 1}`,
      type: pin.type || "pin",
      x: Number(pin.x) || 0,
      y: Number(pin.y) || 0,
      zoom: pin.zoom != null ? Number(pin.zoom) : null,
      radius: pin.radius != null ? Number(pin.radius) : (pin.type === "circle" ? 250 : null),
      endX: rawEndX != null ? Number(rawEndX) : null,
      endY: rawEndY != null ? Number(rawEndY) : null,
      angle: pin.angle != null ? Number(pin.angle) : null,
      stroke_color: pin.stroke_color || "#d4af37",
      fill_color: pin.fill_color || null
    };
  });

  editorQuestoes = (lamina.questoes || []).map((q, i) => {
    const qX = q.x !== null && q.x !== undefined && q.x !== "" ? Number(q.x) : NaN;
    const qY = q.y !== null && q.y !== undefined && q.y !== "" ? Number(q.y) : NaN;
    const temCoord = Number.isFinite(qX) && Number.isFinite(qY);
    const qClone = {
      ...q,
      id: q.id || `q_${Date.now()}_${i}`,
      numero: q.numero || (i + 1),
      titulo: q.titulo || q.enunciado || "",
      gabarito: q.gabarito || q.resposta || q.respostaEsperada || "",
      x: temCoord ? qX : null,
      y: temCoord ? qY : null
    };
    return qClone;
  });

  modoCriacaoQuestao = false;
  atualizarEstadoBotaoModoQuestao();
  alternarImportacaoQuestoesCms(false);
  atualizarInterfaceListaPinos();
  atualizarDropdownPinosVinculacao();
  atualizarInterfaceListaQuestoes();
  inicializarEventosPreviewInterativo();

  const isDzi = urlImagem.endsWith(".dzi") || urlImagem.includes(".dzi?");
  await carregarImagemNoEditor(urlImagem, isDzi, false);

  const txtBtnPublicar = document.getElementById("txtBtnPublicar");
  const btnCancelar = document.getElementById("btnCancelarEdicao");
  const statusBox = document.getElementById("dashCmsStatus");
  if (txtBtnPublicar) txtBtnPublicar.textContent = "Salvar Alteracoes";
  if (btnCancelar) btnCancelar.classList.remove("hidden");
  if (statusBox) statusBox.classList.add("hidden");
  const campoFoco = document.getElementById("dashNomeLamina");
  if (campoFoco) { campoFoco.scrollIntoView({ behavior: "smooth", block: "center" }); campoFoco.focus(); }
  exibirToastDiscreto(`Modo de Edicao ativo para: ${lamina.nome}`, "blue");
}

export async function excluirLaminaCms(idLamina, nomeLamina) {
  if (!idLamina) return;
  if (!getAuthenticatedUser()) {
    alert("Sessão administrativa expirada ou não autenticada. Faça login novamente.");
    return;
  }
  const alvoNome = nomeLamina || idLamina;
  if (!confirm(`Tem certeza que deseja excluir a lamina "${alvoNome}"? Esta acao nao podera ser desfeita.`)) return;
  try {
    if (typeof db !== "undefined" && db) {
      const registro = acervoFirestoreCache.find(item => item.id === idLamina);
      if (!registro) throw new Error('Reabra o acervo antes de excluir a lâmina.');
      await saveSlide(db.collection("laminas").doc(idLamina), "delete", {}, registro.revisaoEditorial ?? 0);
      invalidarCacheBusca();
      if (laminaEmEdicaoId === idLamina) resetarFormularioDashboard();
      exibirToastDiscreto("Lamina removida do acervo (metadados deletados). Arquivo fisico preservado.", "red");
    } else {
      alert("Conexao com Cloud Firestore indisponivel para exclusao.");
    }
  } catch (error) {
    console.error("[Cloud Firestore] Falha ao excluir documento:", error);
    alert(error.message || "Falha ao excluir a lâmina.");
  }
}

export function resetarFormularioDashboard() {
  laminaEmEdicaoId = null;
  revisaoEmEdicao = 0;
  imagemOriginalEmEdicao = "";
  imagemDasMarcacoes = "";
  const nomeInput = document.getElementById("dashNomeLamina");
  const disciplinaSelect = document.getElementById("dashSelectDisciplina");
  const coloracaoSelect = document.getElementById("dashSelectColoracao");
  const statusSelect = document.getElementById("statusLamina");
  const imgUrlInput = document.getElementById("dashImgUrl");
  const editorTexto = document.getElementById("dashEditorTexto");
  const statusBox = document.getElementById("dashCmsStatus");
  if (nomeInput) nomeInput.value = "";
  if (disciplinaSelect) { disciplinaSelect.value = "histologia"; atualizarTopicosCms("histologia"); }
  if (coloracaoSelect) coloracaoSelect.value = "H&E";
  if (statusSelect) statusSelect.value = "inativa";
  const maxMagSelect = document.getElementById("dashMaxMagnification");
  if (maxMagSelect) maxMagSelect.value = "40";
  populateCalibration(acervoFirestoreCache, null, true);
  if (imgUrlInput) imgUrlInput.value = "";
  if (editorTexto) editorTexto.innerHTML = "";
  if (statusBox) { statusBox.innerHTML = ""; statusBox.classList.add("hidden"); }
  const txtBtnPublicar = document.getElementById("txtBtnPublicar");
  const btnCancelar = document.getElementById("btnCancelarEdicao");
  if (txtBtnPublicar) txtBtnPublicar.textContent = "Cadastrar Lamina";
  if (btnCancelar) btnCancelar.classList.add("hidden");
  editorPins = [];
  editorQuestoes = [];
  modoCriacaoQuestao = false;
  atualizarEstadoBotaoModoQuestao();
  alternarImportacaoQuestoesCms(false);
  atualizarInterfaceListaPinos();
  atualizarDropdownPinosVinculacao();
  atualizarInterfaceListaQuestoes();
  definirModoAnotacao("pin");
  const assetSelect = document.getElementById("dashAssetSelector");
  if (assetSelect) assetSelect.value = "assets/histologia/osso_maduro_desgaste_ct_3.0.dzi";
  destruirTrackersEditor();
  if (viewerInstance && typeof viewerInstance.clearOverlays === "function") viewerInstance.clearOverlays();
  carregarImagemNoEditor("assets/histologia/osso_maduro_desgaste_ct_3.0.dzi", true, true);
  exibirToastDiscreto("Formulario redefinido para o modo de novo cadastro.", "emerald");
}

function exibirToastDiscreto(mensagem, tipo) {
  tipo = tipo || "emerald";
  const toastId = "palas-cms-toast";
  let toast = document.getElementById(toastId);
  if (!toast) {
    toast = document.createElement("div");
    toast.id = toastId;
    toast.className = "fixed bottom-6 right-6 z-[100] px-5 py-3.5 rounded-2xl bg-white/95 backdrop-blur-md border border-slate-200 text-slate-800 text-xs font-mono font-medium shadow-xl transition-all duration-300 translate-y-20 opacity-0 pointer-events-none flex items-center gap-3";
    document.body.appendChild(toast);
  }
  let corPonto = "bg-emerald-500";
  if (tipo === "red") corPonto = "bg-rose-500";
  else if (tipo === "blue") corPonto = "bg-blue-500";
  else if (tipo === "amber") corPonto = "bg-amber-500";
  toast.textContent = "";
  const dot = document.createElement("span");
  dot.className = `w-2.5 h-2.5 rounded-full ${corPonto} shrink-0`;
  const msgSpan = document.createElement("span");
  msgSpan.textContent = String(mensagem || "");
  toast.append(dot, msgSpan);
  toast.classList.remove("translate-y-20", "opacity-0");
  toast.classList.add("translate-y-0", "opacity-100");
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => {
    toast.classList.add("translate-y-20", "opacity-0");
    toast.classList.remove("translate-y-0", "opacity-100");
  }, 4000);
}

export function atualizarTopicosCms(disciplina, preservarSelecao = false) {
  const seletorTopico = document.getElementById("dashSelectTopico");
  if (!seletorTopico) return;
  const valorAnterior = preservarSelecao ? seletorTopico.value : "";
  const lista = getModulesByDiscipline(disciplina || "histologia");
  let optionsHtml = "";
  lista.forEach((item) => {
    optionsHtml += `<option value="${escaparHTML(item.id)}">${escaparHTML(item.title)}</option>`;
  });
  seletorTopico.innerHTML = optionsHtml;
  if (valorAnterior && Array.from(seletorTopico.options).some((opt) => opt.value === valorAnterior)) {
    seletorTopico.value = valorAnterior;
  }
}

export async function carregarImagemNoEditor(urlParam, isDziParam, isAutoLoad) {
  const inputUrl = document.getElementById("dashImgUrl");
  const url = normalizeImagePath(urlParam !== undefined ? urlParam : inputUrl?.value);
  if (inputUrl) inputUrl.value = url;
  populateCalibration(acervoFirestoreCache);
  let isDzi = isDziParam;
  if (isDzi === undefined) {
    const radioSelected = document.querySelector('input[name="dashImgType"]:checked');
    isDzi = radioSelected ? radioSelected.value === "dzi" : false;
    if (url && (url.endsWith(".dzi") || url.includes(".dzi?"))) isDzi = true;
  }
  if (!url) { alert("Por favor, informe o caminho valido da imagem antes de carregar no canvas."); if (inputUrl) inputUrl.focus(); return; }
  const containerId = "osd-editor-viewer";
  const container = document.getElementById(containerId);
  if (!container) { console.warn(`[Palas Atlas CMS] Container #${containerId} nao encontrado.`); return; }
  destruirTrackersEditor();
  if (viewerInstance && typeof viewerInstance.destroy === "function") { viewerInstance.destroy(); viewerInstance = null; }
  if (imagemDasMarcacoes !== url || (!laminaEmEdicaoId && !isAutoLoad)) {
    editorPins = [];
    editorQuestoes = [];
    modoCriacaoQuestao = false;
    atualizarEstadoBotaoModoQuestao();
    atualizarInterfaceListaPinos();
    atualizarDropdownPinosVinculacao();
    atualizarInterfaceListaQuestoes();
  }
  imagemDasMarcacoes = url;
  let tileSourcesConfig = url;
  if (!isDzi) {
    try { tileSourcesConfig = { type: "image", url: await imagemParaVisor(url, laminaEmEdicaoId) }; }
    catch (error) { alert(error.message); return; }
    if (imagemDasMarcacoes !== url) return;
  }
  if (typeof window.OpenSeadragon !== "function" && typeof window.App?.garantirOpenSeadragon === "function") {
    try { await window.App.garantirOpenSeadragon(); } catch (e) {}
    if (imagemDasMarcacoes !== url) return;
  }
  if (typeof window.OpenSeadragon !== "function") { console.error("[Palas Atlas CMS] Biblioteca OpenSeadragon nao carregada."); return; }


  viewerInstance = window.OpenSeadragon({
    id: containerId,
    prefixUrl: "https://cdnjs.cloudflare.com/ajax/libs/openseadragon/4.1.0/images/",
    tileSources: tileSourcesConfig,
    tileRetryMax: 3,
    timeout: 90000,
    tileRetryDelay: 3500, // 3 retentativas cobrem a janela de 10 s com recuperação rápida.
    showNavigationControl: false,
    showNavigator: true,
    navigatorPosition: "BOTTOM_RIGHT",
    navigatorWidth: "160px",
    navigatorHeight: "120px",
    navigatorBackground: "rgba(10, 10, 10, 0.85)",
    navigatorBorderColor: "#3b82f6",
    navigatorAutoFade: false,
    animationTime: 0.4,
    blendTime: 0.1,
    constrainDuringPan: true,
    maxZoomPixelRatio: 1,
    visibilityRatio: 1
  });

  const protegerFonteEditor = (item) => {
    if (isDzi) window.slideSecurity?.protegerFonte(item?.source, laminaEmEdicaoId || '');
  };

  if (isDzi && viewerInstance.world) {
    viewerInstance.world.addHandler("add-item", ({ item }) => {
      protegerFonteEditor(item);
    });
  }

  const initialMaxMag = Number(document.getElementById("dashMaxMagnification")?.value) || 40;
  const initialMpp = (40 / initialMaxMag) * 0.156;
  if (typeof viewerInstance.scalebar === "function") {
    viewerInstance.scalebar({
      type: window.OpenSeadragon.ScalebarType.MICROSCOPE,
      location: window.OpenSeadragon.ScalebarLocation.BOTTOM_LEFT,
      pixelsPerMeter: Math.round(1e6 / initialMpp),
      color: "#f8fafc",
      backgroundColor: "rgba(23, 23, 23, 0.85)",
      fontFamily: "sans-serif",
      barThickness: 2,
      xOffset: 24,
      yOffset: 24
    });
  }
  viewerInstance.addHandler("open-failed", (event) => {
    console.error("[Palas Atlas CMS] Erro ao carregar imagem no OpenSeadragon:", event);
    alert(`O sistema nao localizou o arquivo "${url}". Verifique se o arquivo existe no servidor.`);
  });
  viewerInstance.addHandler("open", () => {
    // Calibração e Análise Óptica Automática do DZI no CMS
    const item = viewerInstance.world && viewerInstance.world.getItemCount() > 0 ? viewerInstance.world.getItemAt(0) : null;
    protegerFonteEditor(item);
    const maxMagEl = document.getElementById("dashMaxMagnification");
    const maxMag = maxMagEl ? Number(maxMagEl.value) || 40 : 40;
    atualizarCardAnaliseOpticaCms(item, maxMag);

    // Normaliza coordenadas 0..1 legadas antes de renderizar no editor
    const cs = item && typeof item.getContentSize === "function" ? item.getContentSize() : null;
    if (cs && cs.x > 1 && cs.y > 1) {
      editorPins.forEach((p) => {
        if (p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1) {
          p.x = Math.round(p.x * cs.x * 100) / 100;
          p.y = Math.round(p.y * cs.y * 100) / 100;
          if (p.radius > 0 && p.radius <= 1) p.radius *= cs.x;
          if (p.endX != null && p.endX >= 0 && p.endX <= 1 && p.endY != null && p.endY >= 0 && p.endY <= 1) {
            p.endX = Math.round(p.endX * cs.x * 100) / 100;
            p.endY = Math.round(p.endY * cs.y * 100) / 100;
          }
        }
      });
      editorQuestoes.forEach((q) => {
        if (q.x >= 0 && q.x <= 1 && q.y >= 0 && q.y <= 1) {
          q.x = Math.round(q.x * cs.x * 100) / 100;
          q.y = Math.round(q.y * cs.y * 100) / 100;
        }
      });
    }

    destruirTrackersEditor();
    if (typeof viewerInstance.clearOverlays === "function") viewerInstance.clearOverlays();
    if (editorPins.length > 0) {
      editorPins.forEach((p) => renderizarPinoNoCanvas(p));
      atualizarInterfaceListaPinos();
      atualizarDropdownPinosVinculacao();
    }
    if (editorQuestoes.length > 0) {
      editorQuestoes.forEach((q) => renderizarQuestaoNoCanvas(q));
      atualizarInterfaceListaQuestoes();
    }
  });
  viewerInstance.addHandler("canvas-click", (event) => {
    if (!event.quick) return;
    const viewportPoint = viewerInstance.viewport.pointFromPixel(event.position);
    const imagePoint = viewerInstance.viewport.viewportToImageCoordinates(viewportPoint);
    if (modoCriacaoQuestao) {
      const novaQuestao = {
        id: 'q_' + Date.now(),
        numero: editorQuestoes.length + 1,
        titulo: '',
        gabarito: '',
        x: Math.round(imagePoint.x * 100) / 100,
        y: Math.round(imagePoint.y * 100) / 100
      };
      editorQuestoes.push(novaQuestao);
      modoCriacaoQuestao = false;
      atualizarEstadoBotaoModoQuestao();
      renderizarQuestaoNoCanvas(novaQuestao);
      atualizarInterfaceListaQuestoes();
      setTimeout(() => {
        const inputElem = document.getElementById(`dashQuestaoTitulo_${novaQuestao.id}`);
        if (inputElem) {
          inputElem.focus();
          inputElem.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }, 50);
      exibirToastDiscreto(`Questão Q${novaQuestao.numero} adicionada. Digite o enunciado.`, "emerald");
      return;
    }

    if (modoAnotacaoAtual === "circle") {
      adicionarPinoEditor(imagePoint.x, imagePoint.y, null, null, "circle", { radius: raioCirculoAtual });
      exibirToastDiscreto(`Círculo adicionado com raio de ${raioCirculoAtual}px`, "emerald");
    } else if (modoAnotacaoAtual === "arrow") {
      if (!setaPontoOrigem) {
        setaPontoOrigem = { x: Math.round(imagePoint.x * 100) / 100, y: Math.round(imagePoint.y * 100) / 100 };
        const arrowStatus = document.getElementById("dashArrowStatusText");
        if (arrowStatus) {
          arrowStatus.innerHTML = `<span class="text-amber-300 font-bold">Origem marcada (X:${Math.round(setaPontoOrigem.x)}, Y:${Math.round(setaPontoOrigem.y)}).</span> Agora clique na ponta do alvo / célula.`;
        }
        exibirToastDiscreto("Início da haste fixado. Clique no alvo celular.", "amber");
      } else {
        const x1 = setaPontoOrigem.x;
        const y1 = setaPontoOrigem.y;
        const x2 = Math.round(imagePoint.x * 100) / 100;
        const y2 = Math.round(imagePoint.y * 100) / 100;
        const dx = x2 - x1;
        const dy = y2 - y1;
        const angulo = Math.round(Math.atan2(dy, dx) * (180 / Math.PI) * 10) / 10;

        adicionarPinoEditor(x1, y1, null, null, "arrow", {
          endX: x2,
          endY: y2,
          angle: angulo,
          stroke_color: "#d4af37"
        });

        setaPontoOrigem = null;
        const arrowStatus = document.getElementById("dashArrowStatusText");
        if (arrowStatus) {
          arrowStatus.textContent = "Clique 1: Ponto de início da haste. Clique 2: Ponta da seta sobre a estrutura celular.";
        }
        exibirToastDiscreto("Seta direcional cadastrada com sucesso!", "emerald");
      }
    } else {
      adicionarPinoEditor(imagePoint.x, imagePoint.y, null, null, "pin");
    }
  });
}

/**
 * Atualiza o card de calibração óptica automática do DZI no CMS.
 * Extrai largura, altura e megapixels nativos do DZI e calcula
 * as proporções exatas de cada lente objetiva em relação à resolução de captura.
 */
export function atualizarCardAnaliseOpticaCms(item, maxMagNominal) {
  const card = document.getElementById("dashDziOpticalCard");
  if (!card) return;

  const maxMag = Number(maxMagNominal) || 40;
  let w = 0, h = 0;

  if (item && item.source && item.source.dimensions) {
    w = item.source.dimensions.x;
    h = item.source.dimensions.y;
  }

  if (w <= 0 || h <= 0) {
    card.classList.add("hidden");
    return;
  }

  const badgeEl = document.getElementById("dashDziBadgeMag");
  let calibration;
  try { calibration = readCalibration(); } catch { calibration = null; }
  const mppCalculado = calibration ? Number(calibration.mpp).toFixed(3) : '—';
  if (viewerInstance?.scalebar) {
    viewerInstance.scalebar({ type: window.OpenSeadragon.ScalebarType.MICROSCOPE,
      location: window.OpenSeadragon.ScalebarLocation.BOTTOM_LEFT,
      pixelsPerMeter: calibration ? 1e6 / calibration.mpp : 0 });
  }
  const summaryEl = document.getElementById("dashDziLineSummary");
  const fotoTexto = calibration?.fotoLargura && calibration?.fotoAltura
    ? ` • 1 foto ${calibration.fotoLargura}×${calibration.fotoAltura}`
    : "";
  if (summaryEl) summaryEl.textContent = `${w} × ${h} px • ${maxMag}x (${mppCalculado} µm/px)${fotoTexto}`;
  if (badgeEl) badgeEl.textContent = `Nativa: ${maxMag}x`;

  card.classList.remove("hidden");
}

export function adicionarPinoEditor(x, y, customLabel, customId, tipo = "pin", geomData = null) {
  if (!viewerInstance || !viewerInstance.viewport) return;
  const secureSuffix = (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function")
    ? crypto.randomUUID().slice(0, 8)
    : (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function"
        ? Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, "0")).join("")
        : String(Date.now()));
  const pinId = customId || `pin_${Date.now()}_${secureSuffix}`;
  const numeroSequencial = editorPins.length + 1;
  const rotulo = customLabel || `P${numeroSequencial}`;
  const pinoData = {
    id: pinId,
    rotulo: rotulo,
    type: tipo || "pin",
    x: Math.round(x * 100) / 100,
    y: Math.round(y * 100) / 100,
    radius: tipo === "circle" ? (Number(geomData?.radius) || raioCirculoAtual || 250) : null,
    endX: tipo === "arrow" ? (geomData?.endX != null ? Math.round(geomData.endX * 100) / 100 : null) : null,
    endY: tipo === "arrow" ? (geomData?.endY != null ? Math.round(geomData.endY * 100) / 100 : null) : null,
    angle: tipo === "arrow" ? (geomData?.angle ?? null) : null,
    stroke_color: geomData?.stroke_color || "#d4af37",
    fill_color: geomData?.fill_color || null
  };
  editorPins.push(pinoData);
  renderizarPinoNoCanvas(pinoData);
  atualizarInterfaceListaPinos();
  atualizarDropdownPinosVinculacao();
}

function renderizarPinoNoCanvas(pinoData) {
  if (!viewerInstance || !viewerInstance.viewport || !window.OpenSeadragon) return;

  // 1. ANOTAÇÃO TIPO CÍRCULO (Delimitação Geométrica Escalável com Zoom)
  if (pinoData.type === "circle") {
    const r = Number(pinoData.radius) || 250;
    const imgRect = new window.OpenSeadragon.Rect(pinoData.x - r, pinoData.y - r, 2 * r, 2 * r);
    const vpRect = viewerInstance.viewport.imageToViewportRectangle(imgRect);
    const rotuloSafe = escaparHTML(pinoData.rotulo || "");

    const circleElem = document.createElement("div");
    circleElem.id = `editor-pin-${pinoData.id}`;
    circleElem.className = "editor-pin-circle group relative flex items-center justify-center cursor-pointer select-none";
    circleElem.style.cssText = "width:100%; height:100%; pointer-events:auto; z-index:30;";
    circleElem.innerHTML = `
      <div class="circle-ring w-full h-full rounded-full border-2 border-[#d4af37] bg-[#d4af37]/10 hover:bg-[#d4af37]/25 hover:border-amber-300 transition-all shadow-[0_0_15px_rgba(212,175,55,0.4)] flex items-center justify-center relative">
        <span class="pin-badge text-[10px] font-mono font-bold text-[#d4af37] bg-black/80 px-2 py-0.5 rounded-full border border-[#d4af37]/50 shadow-md pointer-events-none">${rotuloSafe}</span>
      </div>
      <div class="absolute bottom-full mb-2 opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none whitespace-nowrap bg-neutral-950/95 text-white text-[11px] px-3 py-1 rounded-xl border border-white/[0.08] shadow-2xl font-mono backdrop-blur-xl z-50">
        ${rotuloSafe} &bull; Círculo (R: ${Math.round(r)}px)
      </div>
    `;

    const tracker = new window.OpenSeadragon.MouseTracker({
      element: circleElem,
      clickHandler: (e) => {
        e.originalEvent.stopPropagation();
        e.originalEvent.preventDefault();
        const point = viewerInstance.viewport.imageToViewportCoordinates(new window.OpenSeadragon.Point(pinoData.x, pinoData.y));
        viewerInstance.viewport.panTo(point);
        destacarPinoTemporariamente(pinoData.id);
      }
    });
    circleElem._osdTracker = tracker;
    _editorTrackers.push(tracker);

    viewerInstance.addOverlay({ element: circleElem, location: vpRect });
    return;
  }

  // 2. ANOTAÇÃO TIPO SETA (Vetor Direcional com Ponta e Haste Escaláveis)
  if (pinoData.type === "arrow") {
    const x1 = pinoData.x;
    const y1 = pinoData.y;
    const x2 = pinoData.endX != null ? pinoData.endX : x1 + 100;
    const y2 = pinoData.endY != null ? pinoData.endY : y1 + 100;

    const pad = Math.max(30, Math.hypot(x2 - x1, y2 - y1) * 0.08);
    const minX = Math.min(x1, x2) - pad;
    const minY = Math.min(y1, y2) - pad;
    const maxX = Math.max(x1, x2) + pad;
    const maxY = Math.max(y1, y2) + pad;
    const w = Math.max(1, maxX - minX);
    const h = Math.max(1, maxY - minY);

    const imgRect = new window.OpenSeadragon.Rect(minX, minY, w, h);
    const vpRect = viewerInstance.viewport.imageToViewportRectangle(imgRect);

    const svgX1 = x1 - minX;
    const svgY1 = y1 - minY;
    const svgX2 = x2 - minX;
    const svgY2 = y2 - minY;
    const markerIdSafe = `editor-marker-arrow-${String(pinoData.id || "").replace(/[^a-zA-Z0-9_-]/g, "_")}`;
    const rotuloSafe = escaparHTML(pinoData.rotulo || "");

    const arrowElem = document.createElement("div");
    arrowElem.id = `editor-pin-${pinoData.id}`;
    arrowElem.className = "editor-pin-arrow group relative cursor-pointer select-none";
    arrowElem.style.cssText = "width:100%; height:100%; pointer-events:auto; z-index:30;";
    arrowElem.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" class="w-full h-full overflow-visible" style="filter: drop-shadow(0 0 6px rgba(212,175,55,0.6));">
        <defs>
          <marker id="${markerIdSafe}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#d4af37" />
          </marker>
        </defs>
        <line x1="${svgX1}" y1="${svgY1}" x2="${svgX2}" y2="${svgY2}" stroke="#d4af37" stroke-width="4" stroke-linecap="round" marker-end="url(#${markerIdSafe})" />
        <circle cx="${svgX1}" cy="${svgY1}" r="5" fill="#d4af37" stroke="#ffffff" stroke-width="1.5" />
      </svg>
      <div class="pin-badge absolute bg-neutral-950/90 text-[#d4af37] border border-[#d4af37]/40 text-[10px] font-mono px-1.5 py-0.5 rounded shadow pointer-events-none" style="left:${(svgX1 / w) * 100}%; top:${(svgY1 / h) * 100}%; transform: translate(-50%, -120%);">
        ${rotuloSafe}
      </div>
      <div class="absolute opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none whitespace-nowrap bg-neutral-950/95 text-white text-[11px] px-3 py-1 rounded-xl border border-white/[0.08] shadow-2xl font-mono backdrop-blur-xl z-50" style="left:${(svgX2 / w) * 100}%; top:${(svgY2 / h) * 100}%; transform: translate(-50%, -130%);">
        ${rotuloSafe} &bull; Seta (Alvo: ${Math.round(x2)}, ${Math.round(y2)})
      </div>
    `;

    const tracker = new window.OpenSeadragon.MouseTracker({
      element: arrowElem,
      clickHandler: (e) => {
        e.originalEvent.stopPropagation();
        e.originalEvent.preventDefault();
        const targetPoint = viewerInstance.viewport.imageToViewportCoordinates(new window.OpenSeadragon.Point(x2, y2));
        viewerInstance.viewport.panTo(targetPoint);
        destacarPinoTemporariamente(pinoData.id);
      }
    });
    arrowElem._osdTracker = tracker;
    _editorTrackers.push(tracker);

    viewerInstance.addOverlay({ element: arrowElem, location: vpRect });
    return;
  }

  // 3. ANOTAÇÃO TIPO PIN CLÁSSICO (Ponto Ancorado Fixo com Glow)
  const rotuloSafe = escaparHTML(pinoData.rotulo || "");
  const pinElem = document.createElement("div");
  pinElem.id = `editor-pin-${pinoData.id}`;
  pinElem.className = "editor-pin group relative flex items-center justify-center cursor-pointer z-30 transition-transform duration-200 hover:scale-125";
  pinElem.title = `Pino ${pinoData.rotulo} (X: ${pinoData.x}, Y: ${pinoData.y})`;
  pinElem.innerHTML = `
    <div class="w-4 h-4 bg-[#d4af37] border-2 border-white rounded-full shadow-[0_0_15px_rgba(212,175,55,0.6)] animate-pulse"></div>
    <div class="pin-badge absolute bottom-full mb-2 opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none whitespace-nowrap bg-neutral-950/90 text-white text-[11px] px-3 py-1 rounded-xl border border-white/[0.08] shadow-2xl font-mono backdrop-blur-xl">
      ${rotuloSafe}
    </div>
  `;

  const tracker = new window.OpenSeadragon.MouseTracker({
    element: pinElem,
    clickHandler: (e) => {
      e.originalEvent.stopPropagation();
      e.originalEvent.preventDefault();
      const point = viewerInstance.viewport.imageToViewportCoordinates(new window.OpenSeadragon.Point(pinoData.x, pinoData.y));
      viewerInstance.viewport.panTo(point);
      destacarPinoTemporariamente(pinoData.id);
    }
  });
  pinElem._osdTracker = tracker;
  _editorTrackers.push(tracker);

  const location = viewerInstance.viewport.imageToViewportCoordinates(new window.OpenSeadragon.Point(pinoData.x, pinoData.y));
  viewerInstance.addOverlay({ element: pinElem, location: location, placement: window.OpenSeadragon.Placement.CENTER });
}

function destacarPinoTemporariamente(pinId) {
  const pinElem = document.getElementById(`editor-pin-${pinId}`);
  if (!pinElem) return;

  const ring = pinElem.querySelector(".circle-ring");
  const svg = pinElem.querySelector("svg");
  const point = pinElem.querySelector("div > div, .animate-pulse");

  if (ring) {
    ring.classList.add("!border-amber-300", "ring-4", "ring-amber-500/50", "scale-105");
    setTimeout(() => { if (ring) ring.classList.remove("!border-amber-300", "ring-4", "ring-amber-500/50", "scale-105"); }, 1600);
  } else if (svg) {
    svg.style.filter = "drop-shadow(0 0 16px rgba(245,158,11,1))";
    setTimeout(() => { if (svg) svg.style.filter = "drop-shadow(0 0 6px rgba(212,175,55,0.6))"; }, 1600);
  } else if (point) {
    point.classList.add("!bg-amber-400", "ring-4", "ring-amber-500/50", "scale-150");
    setTimeout(() => { if (point) point.classList.remove("!bg-amber-400", "ring-4", "ring-amber-500/50", "scale-150"); }, 1600);
  }
}

function atualizarInterfaceListaPinos() {
  const containerLista = document.getElementById("dashListaPinos");
  const contadorBadge = document.getElementById("dashTotalPinosBadge");
  if (contadorBadge) contadorBadge.textContent = `${editorPins.length} ${editorPins.length === 1 ? "Marcação" : "Marcações"}`;
  if (!containerLista) return;

  if (!containerLista.__cmsPinsDelegated) {
    containerLista.__cmsPinsDelegated = true;
    containerLista.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-pin-action]");
      if (!btn) return;
      const action = btn.getAttribute("data-pin-action");
      const pid = btn.getAttribute("data-pin-id");
      if (!pid) return;
      if (action === "focus") focarPinoEditor(pid);
      else if (action === "edit") editarRotuloPinoCms(pid);
      else if (action === "delete") excluirPinoCms(pid);
    });
  }

  if (editorPins.length === 0) {
    containerLista.innerHTML = `<p class="text-slate-500 text-xs py-6 text-center border border-dashed border-slate-200 rounded-xl font-mono">Nenhuma marcação na imagem. Selecione Ponto, Círculo ou Seta e clique no canvas para adicionar.</p>`;
    return;
  }
  let html = `<div class="space-y-2">`;
  editorPins.forEach((p) => {
    let icone = "P";
    let tipoTexto = "Ponto";
    let detalhesGeom = `X: ${Math.round(p.x)} &bull; Y: ${Math.round(p.y)}`;
    
    if (p.type === "circle") {
      icone = "C";
      tipoTexto = `Círculo (R: ${Math.round(p.radius || 250)}px)`;
      detalhesGeom = `Centro: (${Math.round(p.x)}, ${Math.round(p.y)})`;
    } else if (p.type === "arrow") {
      icone = "S";
      tipoTexto = "Seta Direcional";
      const ex = p.endX != null ? p.endX : p.x;
      const ey = p.endY != null ? p.endY : p.y;
      detalhesGeom = `De (${Math.round(p.x)}, ${Math.round(p.y)}) &rarr; (${Math.round(ex)}, ${Math.round(ey)})`;
    }

    const idSafe = escaparHTML(String(p.id || ""));
    const rotuloSafe = escaparHTML(p.rotulo || "");

    html += `
      <div class="p-3 flex items-center justify-between bg-slate-50 border border-slate-200/80 rounded-xl hover:bg-white transition-colors">
        <div class="flex items-center gap-3 min-w-0">
          <div class="w-7 h-7 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 font-mono text-[10px] font-bold flex items-center justify-center shadow-2xs shrink-0">
            ${icone}
          </div>
          <div class="flex flex-col min-w-0">
            <div class="flex items-center gap-1.5 min-w-0">
              <span class="text-xs text-slate-900 font-mono font-medium truncate">${rotuloSafe}</span>
              <span class="text-[9px] px-1.5 py-0.2 rounded bg-amber-50 text-amber-800 border border-amber-200/60 font-mono shrink-0">${tipoTexto}</span>
            </div>
            <span class="text-[10px] text-slate-500 font-mono mt-0.5">${detalhesGeom}</span>
          </div>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <button type="button" data-pin-action="focus" data-pin-id="${idSafe}" class="text-teal-700 hover:text-teal-900 text-[10px] font-mono cursor-pointer transition-colors uppercase tracking-wider">Focar</button>
          <span class="text-slate-300 text-[10px]">|</span>
          <button type="button" data-pin-action="edit" data-pin-id="${idSafe}" class="text-slate-600 hover:text-slate-900 text-[10px] font-mono cursor-pointer transition-colors uppercase tracking-wider">Editar</button>
          <span class="text-slate-300 text-[10px]">|</span>
          <button type="button" data-pin-action="delete" data-pin-id="${idSafe}" class="text-rose-600 hover:text-rose-800 text-[10px] font-mono cursor-pointer transition-colors uppercase tracking-wider">Excluir</button>
        </div>
      </div>
    `;
  });
  html += `</div>`;
  containerLista.innerHTML = html;
}

function atualizarDropdownPinosVinculacao() {
  const seletor = document.getElementById("dashSelectPinoVinculo");
  if (!seletor) return;
  if (editorPins.length === 0) { seletor.innerHTML = `<option value="">Nenhum pino cadastrado na lamina...</option>`; return; }
  let opt = `<option value="">Selecione um pino para vincular...</option>`;
  editorPins.forEach((p) => { opt += `<option value="${escaparHTML(String(p.id || ""))}">${escaparHTML(p.rotulo || "")} &bull; X:${Math.round(p.x)} Y:${Math.round(p.y)}</option>`; });
  seletor.innerHTML = opt;
}

export function editarRotuloPinoCms(pinId) {
  const pino = editorPins.find((item) => item.id === pinId);
  if (!pino) return;
  const novoRotulo = prompt("Informe o novo rotulo curto para exibicao neste marcador:", pino.rotulo);
  if (novoRotulo !== null && novoRotulo.trim() !== "") {
    pino.rotulo = novoRotulo.trim();
    const elem = document.getElementById(`editor-pin-${pino.id}`);
    if (elem) { const spanTexto = elem.querySelector("span, .pin-badge"); if (spanTexto) spanTexto.textContent = pino.rotulo; elem.title = `Pino ${pino.rotulo} (X: ${pino.x}, Y: ${pino.y})`; }
    atualizarInterfaceListaPinos();
    atualizarDropdownPinosVinculacao();
  }
}

export function excluirPinoCms(pinId) {
  const index = editorPins.findIndex((item) => item.id === pinId);
  if (index === -1) return;
  const elem = document.getElementById(`editor-pin-${pinId}`);
  if (elem) {
    if (elem._osdTracker) {
      try { elem._osdTracker.destroy(); } catch (e) {}
      _editorTrackers = _editorTrackers.filter((t) => t !== elem._osdTracker);
      elem._osdTracker = null;
    }
    if (viewerInstance) {
      try { viewerInstance.removeOverlay(elem); } catch (e) {}
    }
  }
  editorPins.splice(index, 1);
  atualizarInterfaceListaPinos();
  atualizarDropdownPinosVinculacao();
}

export function vincularTextoAoPino() {
  const selectPino = document.getElementById("dashSelectPinoVinculo");
  if (!selectPino || !selectPino.value) { alert("Por favor, selecione primeiro qual pino deseja associar no dropdown."); if (selectPino) selectPino.focus(); return; }
  const pinId = selectPino.value;
  const pinoVerificado = editorPins.find((item) => item.id === pinId);
  if (!pinoVerificado) { alert("O pino selecionado nao esta ativo na sessao atual."); return; }
  const selecao = window.getSelection();
  if (!selecao || selecao.rangeCount === 0 || selecao.toString().trim() === "") { alert("Selecione primeiramente o trecho anatomico no texto antes de clicar em vincular."); return; }
  const range = selecao.getRangeAt(0);
  const textoSelecionado = range.toString();
  const spanLink = document.createElement("span");
  spanLink.className = "pin-link inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-200/80 border border-slate-300 text-slate-900 hover:bg-slate-200 transition-colors cursor-pointer text-xs font-medium";
  spanLink.setAttribute("data-pin-id", pinId);
  spanLink.contentEditable = "false";
  const dot = document.createElement("span");
  dot.className = "w-1.5 h-1.5 rounded-full bg-teal-600 shrink-0";
  const labelSpan = document.createElement("span");
  labelSpan.textContent = textoSelecionado;
  spanLink.append(dot, labelSpan);
  spanLink.title = `Vinculo ativo com ${pinoVerificado.rotulo}`;
  range.deleteContents();
  range.insertNode(spanLink);
  selecao.removeAllRanges();
  inicializarEventosPreviewInterativo();
}

export function focarPinoEditor(pinId) {
  if (!viewerInstance || !viewerInstance.viewport || !window.OpenSeadragon) return;
  const pinoData = editorPins.find((item) => String(item.id) === String(pinId));
  if (!pinoData) return;

  const targetX = (pinoData.type === "arrow" && pinoData.endX != null) ? pinoData.endX : pinoData.x;
  const targetY = (pinoData.type === "arrow" && pinoData.endY != null) ? pinoData.endY : pinoData.y;
  const pontoViewport = viewerInstance.viewport.imageToViewportCoordinates(
    new window.OpenSeadragon.Point(Number(targetX) || 0, Number(targetY) || 0)
  );

  const homeZoom = viewerInstance.viewport.getHomeZoom() || 1;
  const currentZoom = viewerInstance.viewport.getZoom();
  let targetZoom = Math.max(currentZoom, homeZoom * 2.8);
  if (viewerInstance.viewport.maxZoomLevel) {
    targetZoom = Math.min(targetZoom, viewerInstance.viewport.maxZoomLevel * 0.95);
  }

  viewerInstance.viewport.zoomTo(targetZoom, pontoViewport, false);
  viewerInstance.viewport.panTo(pontoViewport, false);
  viewerInstance.viewport.applyConstraints();
  destacarPinoTemporariamente(pinId);
}

export function inicializarEventosPreviewInterativo() {
  const editor = document.getElementById("dashEditorTexto");
  if (!editor || editor._eventosInteracaoInjetados) return;

  // Intercepta colagem no editor para inserir texto puro sem execCommand obsoleto
  editor.addEventListener("paste", (evento) => {
    evento.preventDefault();
    const textoPuro = (evento.clipboardData || window.clipboardData).getData("text/plain") || "";
    const selecao = window.getSelection();
    if (!selecao || selecao.rangeCount === 0) return;
    const range = selecao.getRangeAt(0);
    range.deleteContents();
    const textNode = document.createTextNode(textoPuro);
    range.insertNode(textNode);
    range.setStartAfter(textNode);
    range.collapse(true);
    selecao.removeAllRanges();
    selecao.addRange(range);
  });

  // Clique direto no hiperlink do editor
  editor.addEventListener("click", (evento) => {
    const alvo = evento.target.closest(".pin-link, [data-pin-id]");
    if (!alvo) return;
    const pinId = alvo.getAttribute("data-pin-id");
    if (!pinId) return;
    focarPinoEditor(pinId);
  });

  editor._eventosInteracaoInjetados = true;
}

export function osdEditorAction(acao) {
  if (!viewerInstance || !viewerInstance.viewport) return;
  if (acao === "zoomIn") viewerInstance.viewport.zoomTo(viewerInstance.viewport.getZoom() * 1.5);
  else if (acao === "zoomOut") viewerInstance.viewport.zoomTo(viewerInstance.viewport.getZoom() * 0.67);
  else if (acao === "reset") viewerInstance.viewport.goHome();
  else if (acao === "center") viewerInstance.viewport.panTo(viewerInstance.viewport.getHomeBounds().getCenter());
}

/**
 * Submissao do formulario.
 * CHAVES CANONICAS GRAVADAS:
 *   nome, disciplina, topico, coloracao,
 *   imagemUrl     (CRITICO - URL do .dzi ou imagem estatica),
 *   descricaoHTML (CRITICO - HTML do texto descritivo com pin-link),
 *   status, pinos
 */
export async function publicarLaminaCms() {
  if (!getAuthenticatedUser()) {
    alert("Sessão administrativa expirada ou não autenticada. Faça login novamente.");
    return;
  }
  const nome = (document.getElementById("dashNomeLamina") || { value: "" }).value.trim();
  const disciplina = (document.getElementById("dashSelectDisciplina") || { value: "histologia" }).value.trim();
  const topico = (document.getElementById("dashSelectTopico") || { value: "epitelial" }).value.trim();
  const coloracao = (document.getElementById("dashSelectColoracao") || { value: "H&E" }).value.trim();
  const statusEl = document.getElementById("statusLamina");
  const status = statusEl ? statusEl.value : "inativa";
  const imgUrlEl = document.getElementById("dashImgUrl");
  const imagemUrl = normalizeImagePath(imgUrlEl?.value);
  const descEl = document.getElementById("dashEditorTexto");
  const rawDescHTML = descEl ? descEl.innerHTML : "";
  const descricaoHTML = sanitizarHTMLDescricao(rawDescHTML);
  if (!nome || !imagemUrl) { alert("Os campos 'Nome da Peca / Lamina' e 'Caminho do arquivo / pasta' sao obrigatorios para gravacao."); return; }
  const pinos = (imagemDasMarcacoes === imagemUrl ? editorPins : []).map((p) => ({
    id: p.id,
    rotulo: p.rotulo,
    type: p.type || "pin",
    x: p.x,
    y: p.y,
    zoom: p.zoom != null ? p.zoom : null,
    radius: p.type === "circle" ? p.radius : null,
    endX: p.type === "arrow" ? (p.endX != null ? p.endX : p.end_x) : null,
    endY: p.type === "arrow" ? (p.endY != null ? p.endY : p.end_y) : null,
    angle: p.type === "arrow" ? p.angle : null,
    stroke_color: p.stroke_color || "#d4af37",
    fill_color: p.fill_color || null
  }));
  const questoes = (imagemDasMarcacoes === imagemUrl ? editorQuestoes : []).map((q) => ({
    ...q,
    id: q.id,
    numero: q.numero,
    titulo: (q.titulo || "").trim(),
    gabarito: (q.gabarito || "").trim(),
    x: Number.isFinite(q.x) ? q.x : null,
    y: Number.isFinite(q.y) ? q.y : null
  }));
  // Coleta maxMagnification individual da lâmina
  const maxMagEl = document.getElementById("dashMaxMagnification");
  const maxMagnification = maxMagEl ? Number(maxMagEl.value) || 40 : 40;
  let calibration;
  try { calibration = readCalibration({ validateRange: true }); } catch (error) { alert(error.message); return; }
  const laminaData = {
    nome,
    disciplina,
    topico,
    coloracao,
    imagemUrl,
    descricaoHTML,
    status,
    pinos,
    questoes,
    maxMagnification,
    objetivaCaptura: maxMagnification,
    ...calibration,
    dataModificacao: new Date().toISOString()
  };
  if (laminaEmEdicaoId && imagemUrl !== imagemOriginalEmEdicao) {
    // update() conserva os campos omitidos, inclusive a prévia e o manifesto da captura antiga.
    Object.assign(laminaData, {
      dziUrl: /\.dzi(?:[?#]|$)/i.test(imagemUrl) ? imagemUrl : null,
      previewImage: null, thumbnailUrl: null, defaultCenter: null, opticsUrl: null, perfilOptico: null, fatorReducao: null
    });
  }
  const statusBox = document.getElementById("dashCmsStatus");
  const btnPub = document.getElementById("btnPublicarCms");
  if (btnPub) btnPub.disabled = true;
  try {
    let idGravado = laminaEmEdicaoId;
    if (typeof db !== "undefined" && db) {
      if (laminaEmEdicaoId) {
        await saveSlide(db.collection("laminas").doc(laminaEmEdicaoId), "update", laminaData, revisaoEmEdicao);
        invalidarCacheBusca();
        exibirToastDiscreto("Lâmina atualizada com sucesso no Cloud Firestore!", "emerald");
      } else {
        const docRef = db.collection("laminas").doc();
        idGravado = docRef.id;
        await saveSlide(docRef, "create", laminaData);
        invalidarCacheBusca();
        exibirToastDiscreto("Nova lâmina cadastrada no Cloud Firestore!", "emerald");
        if (statusBox) {
          const corBadge = status === "ativa" ? "text-emerald-800" : "text-rose-700";
          const idSafe = escaparHTML(String(idGravado || ""));
          statusBox.innerHTML = `
            <div class="font-bold uppercase tracking-wider ${corBadge}">Lâmina cadastrada (${escaparHTML(String(status).toUpperCase())})</div>
            <div class="mt-1 text-slate-600 text-xs font-mono">ID: ${idSafe} (${pinos.length} marcações, ${questoes.length} questões vinculadas)</div>
            <a href="microscopio.html?id=${encodeURIComponent(String(idGravado || ""))}" target="_blank" rel="noopener noreferrer" class="mt-3 px-4 py-2 rounded-xl bg-white hover:bg-teal-50 text-teal-800 border border-teal-200 hover:border-teal-300 text-xs font-mono uppercase tracking-wider shadow-xs inline-flex items-center gap-2 cursor-pointer transition-all duration-200 no-underline">
              <span>Testar no Microscópio</span>
              <span>&rarr;</span>
            </a>
          `;
          statusBox.classList.remove("hidden");
        }
      }

      if (laminaEmEdicaoId) {
        resetarFormularioDashboard();
        return;
      }
    } else {
      console.warn("[Cloud Firestore] SDK indisponivel.");
      alert("SDK do Cloud Firestore nao inicializado. Verifique o firebase-config.js.");
    }
  } catch (err) {
    console.error("[Cloud Firestore] Erro de escrita:", err);
    alert(err.message || "Falha ao gravar no Cloud Firestore.");
  } finally {
    if (btnPub) btnPub.disabled = false;
  }
}

/* ============================================================================
 * SISTEMA DE QUESTÕES PRÁTICAS / SIMULADO DE BANCADA (PALAS ATLAS)
 * ============================================================================ */

export function ativarModoNovaQuestao() {
  if (!viewerInstance || !viewerInstance.viewport) {
    alert("Carregue uma lâmina no canvas antes de posicionar uma questão.");
    modoCriacaoQuestao = false;
    atualizarEstadoBotaoModoQuestao();
    return;
  }
  modoCriacaoQuestao = !modoCriacaoQuestao;
  atualizarEstadoBotaoModoQuestao();
  if (modoCriacaoQuestao) {
    exibirToastDiscreto("Modo de questão ativo: clique na lâmina para posicionar a questão.", "amber");
  }
}

function atualizarEstadoBotaoModoQuestao() {
  const btn = document.getElementById("btnAtivarModoQuestao");
  if (!btn) return;
  if (modoCriacaoQuestao) {
    btn.className = "w-full bg-amber-50 text-amber-800 border border-amber-300 ring-2 ring-amber-200 rounded-lg py-2 px-3 text-xs font-semibold uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer animate-pulse";
    btn.innerHTML = `<span class="w-2 h-2 rounded-full bg-amber-500 animate-ping shrink-0"></span><span id="txtBtnAtivarModoQuestao">Clique na lâmina para posicionar a questão</span>`;
  } else {
    btn.className = "w-full bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-lg py-2 px-3 text-xs font-semibold uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer";
    btn.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"></span><span id="txtBtnAtivarModoQuestao">+ Nova Questão na Lâmina</span>`;
  }
}

function renderizarQuestaoNoCanvas(q) {
  if (!viewerInstance || !viewerInstance.viewport || !window.OpenSeadragon) return;

  const elemExistente = document.getElementById(`editor-qpin-${q.id}`);
  if (elemExistente) {
    if (elemExistente._osdTracker) {
      try { elemExistente._osdTracker.destroy(); } catch (e) {}
      _editorTrackers = _editorTrackers.filter((t) => t !== elemExistente._osdTracker);
      elemExistente._osdTracker = null;
    }
    try { viewerInstance.removeOverlay(elemExistente); } catch (e) {}
    if (elemExistente.parentNode) elemExistente.parentNode.removeChild(elemExistente);
  }

  if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) return;

  const qElem = document.createElement("div");
  qElem.id = `editor-qpin-${q.id}`;
  qElem.className = "editor-qpin group relative flex items-center justify-center cursor-pointer z-40 transition-transform duration-200 hover:scale-125 select-none";
  qElem.title = `Questão Q${q.numero}: ${q.titulo || 'Clique para focar'} (X: ${q.x}, Y: ${q.y})`;

  const numSafe = escaparHTML(String(q.numero || ""));
  qElem.innerHTML = `
    <div class="qpin-badge px-2 py-0.5 rounded-full bg-amber-400 text-neutral-950 font-mono font-bold text-[10px] tracking-wider border-2 border-white shadow-[0_0_16px_rgba(245,158,11,0.7)] flex items-center gap-1 animate-pulse transition-all">
      <span>Q${numSafe}</span>
    </div>
    <div class="absolute bottom-full mb-2 opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none whitespace-nowrap bg-neutral-950/95 text-neutral-200 text-[11px] px-3 py-1.5 rounded-xl border border-amber-400/30 shadow-2xl font-mono backdrop-blur-xl max-w-xs truncate">
      <span class="text-amber-400 font-bold mr-1">Q${numSafe}:</span>
      <span class="qpin-title">${escaparHTML(q.titulo || 'Questão sem enunciado')}</span>
    </div>
  `;

  const tracker = new window.OpenSeadragon.MouseTracker({
    element: qElem,
    clickHandler: (e) => {
      e.originalEvent.stopPropagation();
      e.originalEvent.preventDefault();
      focarQuestaoNoEditor(q.id);
    }
  });
  qElem._osdTracker = tracker;
  _editorTrackers.push(tracker);

  const location = viewerInstance.viewport.imageToViewportCoordinates(new window.OpenSeadragon.Point(q.x, q.y));
  viewerInstance.addOverlay({
    element: qElem,
    location: location,
    placement: window.OpenSeadragon.Placement.CENTER
  });
}

function destacarQuestaoTemporariamente(id) {
  const qElem = document.getElementById(`editor-qpin-${id}`);
  if (!qElem) return;
  const badge = qElem.querySelector(".qpin-badge");
  if (!badge) return;
  badge.classList.add("ring-4", "ring-amber-300", "ring-offset-2", "ring-offset-black", "!scale-125");
  setTimeout(() => {
    if (badge) badge.classList.remove("ring-4", "ring-amber-300", "ring-offset-2", "ring-offset-black", "!scale-125");
  }, 1600);
}

export function focarQuestaoNoEditor(id) {
  const q = editorQuestoes.find((item) => item.id === id);
  if (!q) return;

  if (viewerInstance && viewerInstance.viewport && Number.isFinite(q.x) && Number.isFinite(q.y)) {
    const point = viewerInstance.viewport.imageToViewportCoordinates(new window.OpenSeadragon.Point(q.x, q.y));
    viewerInstance.viewport.panTo(point);
    destacarQuestaoTemporariamente(q.id);
  }

  const card = document.getElementById(`card-questao-${q.id}`);
  if (card) {
    card.scrollIntoView({ behavior: "smooth", block: "nearest" });
    card.classList.add("ring-2", "ring-amber-400/70", "!bg-amber-50");
    setTimeout(() => {
      card.classList.remove("ring-2", "ring-amber-400/70", "!bg-amber-50");
    }, 1500);
  }

  const inputEl = document.getElementById(`dashQuestaoTitulo_${q.id}`);
  if (inputEl) {
    inputEl.focus();
  }
}

export function atualizarTituloQuestaoCms(id, value) {
  const q = editorQuestoes.find((item) => item.id === id);
  if (!q) return;
  q.titulo = value || "";

  const qElem = document.getElementById(`editor-qpin-${q.id}`);
  if (qElem) {
    qElem.title = `Questão Q${q.numero}: ${q.titulo || 'Clique para focar'} (X: ${q.x}, Y: ${q.y})`;
    const titleSpan = qElem.querySelector(".qpin-title");
    if (titleSpan) {
      titleSpan.textContent = q.titulo || "Questão sem enunciado";
    }
  }
}

export function atualizarGabaritoQuestaoCms(id, value) {
  const q = editorQuestoes.find((item) => item.id === id);
  if (!q) return;
  q.gabarito = value || "";
}

function normalizarTextoPino(valor) {
  return String(valor || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function resolverCoordenadasPorPino(pinRef) {
  const refRaw = String(pinRef || "").trim();
  if (!refRaw || !Array.isArray(editorPins) || editorPins.length === 0) return null;

  const refLower = refRaw.toLowerCase();
  const refNorm = normalizarTextoPino(refRaw);

  const pin =
    editorPins.find((p) => String(p.id || "").trim() === refRaw) ||
    editorPins.find((p) => String(p.rotulo || "").trim().toLowerCase() === refLower) ||
    editorPins.find((p) => normalizarTextoPino(p.rotulo) === refNorm) ||
    editorPins.find((p) => refNorm && normalizarTextoPino(p.rotulo).includes(refNorm));

  if (!pin) return null;

  const round2 = (n) => Math.round(n * 100) / 100;
  if (pin.type === "arrow") {
    const endX = Number(pin.endX != null ? pin.endX : pin.end_x);
    const endY = Number(pin.endY != null ? pin.endY : pin.end_y);
    if (Number.isFinite(endX) && Number.isFinite(endY)) {
      return { x: round2(endX), y: round2(endY), matched: true };
    }
  }

  const pX = Number(pin.x);
  const pY = Number(pin.y);
  if (Number.isFinite(pX) && Number.isFinite(pY)) {
    return { x: round2(pX), y: round2(pY), matched: true };
  }
  return null;
}

export function alternarImportacaoQuestoesCms(forceOpen) {
  const box = document.getElementById("dashImportarQuestoesBox");
  const ta = document.getElementById("dashImportarQuestoesJson");
  const errEl = document.getElementById("dashImportarQuestoesErro");
  if (!box) return;

  const deveAbrir = typeof forceOpen === "boolean" ? forceOpen : box.classList.contains("hidden");
  box.classList.toggle("hidden", !deveAbrir);
  if (errEl) {
    errEl.textContent = "";
    errEl.classList.add("hidden");
  }
  if (!deveAbrir && forceOpen === false && ta) {
    ta.value = "";
  } else if (deveAbrir && ta) {
    ta.focus();
  }
}

export function importarQuestoesJsonCms() {
  const ta = document.getElementById("dashImportarQuestoesJson");
  const errEl = document.getElementById("dashImportarQuestoesErro");
  const chkSub = document.getElementById("dashImportarSubstituirQuestoes");
  const mostrarErro = (msg) => {
    if (errEl) {
      errEl.textContent = msg;
      errEl.classList.remove("hidden");
    }
    exibirToastDiscreto(msg, "rose");
  };

  if (!ta) return;
  let raw = (ta.value || "").trim();
  raw = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();

  if (!raw) {
    mostrarErro("Cole o JSON das questões antes de importar.");
    return;
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    mostrarErro("JSON inválido. Verifique vírgulas, aspas e colchetes.");
    return;
  }

  const lista = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.questoes) ? parsed.questoes : null);
  if (!lista || lista.length === 0) {
    mostrarErro("Informe um array JSON com pelo menos 1 questão.");
    return;
  }

  const novas = [];
  const naoEncontrados = [];
  const baseTs = Date.now();

  lista.forEach((item, idx) => {
    if (!item || typeof item !== "object") return;
    const titulo = String(item.pergunta ?? item.titulo ?? item.enunciado ?? "").trim();
    if (!titulo) return;
    const gabarito = String(item.gabarito ?? item.resposta ?? item.respostaEsperada ?? "").trim();

    let x = null;
    let y = null;
    const rawX = item.x !== null && item.x !== undefined && item.x !== "" ? Number(item.x) : NaN;
    const rawY = item.y !== null && item.y !== undefined && item.y !== "" ? Number(item.y) : NaN;
    if (Number.isFinite(rawX) && Number.isFinite(rawY)) {
      x = Math.round(rawX * 100) / 100;
      y = Math.round(rawY * 100) / 100;
    } else {
      const pinRef = item.pino ?? item.pin ?? item.pinId ?? item.pinRotulo ?? "";
      if (String(pinRef).trim()) {
        const resolved = resolverCoordenadasPorPino(pinRef);
        if (resolved && resolved.matched) {
          x = resolved.x;
          y = resolved.y;
        } else {
          naoEncontrados.push(String(pinRef).trim());
        }
      }
    }

    novas.push({
      id: `q_${baseTs}_${idx}`,
      numero: idx + 1,
      titulo,
      gabarito,
      x,
      y
    });
  });

  if (novas.length === 0) {
    mostrarErro("Nenhuma questão válida encontrada (cada item precisa de 'pergunta' ou 'titulo').");
    return;
  }

  if (chkSub && chkSub.checked) {
    editorQuestoes.forEach((item) => {
      const qElem = document.getElementById(`editor-qpin-${item.id}`);
      if (qElem) {
        if (qElem._osdTracker) {
          try { qElem._osdTracker.destroy(); } catch (e) {}
          _editorTrackers = _editorTrackers.filter((t) => t !== qElem._osdTracker);
          qElem._osdTracker = null;
        }
        if (viewerInstance) {
          try { viewerInstance.removeOverlay(qElem); } catch (e) {}
        }
        if (qElem.parentNode) qElem.parentNode.removeChild(qElem);
      }
    });
    editorQuestoes = [];
  }

  const imgUrlAtual = normalizeImagePath((document.getElementById("dashImgUrl") || { value: "" }).value);
  if (imgUrlAtual) {
    imagemDasMarcacoes = imgUrlAtual;
  }

  editorQuestoes = editorQuestoes.concat(novas);
  editorQuestoes.forEach((item, idx) => {
    item.numero = idx + 1;
  });

  if (viewerInstance && viewerInstance.viewport) {
    editorQuestoes.forEach((item) => renderizarQuestaoNoCanvas(item));
  }
  atualizarInterfaceListaQuestoes();
  alternarImportacaoQuestoesCms(false);

  if (naoEncontrados.length > 0) {
    exibirToastDiscreto(
      `${novas.length} questões importadas (sem pino correspondente para: ${naoEncontrados.join(", ")}). Clique em 'Salvar Alteracoes'.`,
      "amber"
    );
  } else {
    exibirToastDiscreto(
      `${novas.length} ${novas.length === 1 ? "questão importada" : "questões importadas"}. Clique em 'Salvar Alteracoes' para publicar.`,
      "emerald"
    );
  }
}

export function excluirQuestaoCms(id) {
  const index = editorQuestoes.findIndex((item) => item.id === id);
  if (index === -1) return;

  const qElem = document.getElementById(`editor-qpin-${id}`);
  if (qElem) {
    if (qElem._osdTracker) {
      try { qElem._osdTracker.destroy(); } catch (e) {}
      _editorTrackers = _editorTrackers.filter((t) => t !== qElem._osdTracker);
      qElem._osdTracker = null;
    }
    if (viewerInstance) {
      try { viewerInstance.removeOverlay(qElem); } catch (e) {}
    }
    if (qElem.parentNode) qElem.parentNode.removeChild(qElem);
  }

  editorQuestoes.splice(index, 1);

  editorQuestoes.forEach((item, idx) => {
    item.numero = idx + 1;
  });

  if (viewerInstance && viewerInstance.viewport) {
    editorQuestoes.forEach((item) => {
      renderizarQuestaoNoCanvas(item);
    });
  }

  atualizarInterfaceListaQuestoes();
  exibirToastDiscreto("Questão excluída do simulado.", "blue");
}

function atualizarInterfaceListaQuestoes() {
  const badgeTotal = document.getElementById("dashTotalQuestoesBadge");
  const containerLista = document.getElementById("dashListaQuestoes");

  if (badgeTotal) {
    badgeTotal.textContent = `${editorQuestoes.length} ${editorQuestoes.length === 1 ? "Questão" : "Questões"}`;
  }

  if (!containerLista) return;

  if (!containerLista.__cmsQuestoesDelegated) {
    containerLista.__cmsQuestoesDelegated = true;
    containerLista.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-q-action]");
      if (!btn) return;
      const action = btn.getAttribute("data-q-action");
      const qid = btn.getAttribute("data-q-id");
      if (!qid) return;
      if (action === "focus") focarQuestaoNoEditor(qid);
      else if (action === "delete") excluirQuestaoCms(qid);
    });
    containerLista.addEventListener("input", (e) => {
      const taTitulo = e.target.closest("textarea[data-q-input-id]");
      if (taTitulo) {
        const qid = taTitulo.getAttribute("data-q-input-id");
        if (qid) atualizarTituloQuestaoCms(qid, taTitulo.value);
        return;
      }
      const taGabarito = e.target.closest("textarea[data-q-gabarito-id]");
      if (taGabarito) {
        const qid = taGabarito.getAttribute("data-q-gabarito-id");
        if (qid) atualizarGabaritoQuestaoCms(qid, taGabarito.value);
      }
    });
  }

  if (editorQuestoes.length === 0) {
    containerLista.innerHTML = `
      <p class="text-slate-500 text-xs py-6 px-4 text-center border border-dashed border-slate-200 rounded-xl font-mono leading-relaxed">
        Nenhuma questão cadastrada para esta lâmina. Clique em '+ Nova Questão na Lâmina' e marque o ponto no canvas à direita.
      </p>
    `;
    return;
  }

  let html = `<div class="space-y-3">`;
  editorQuestoes.forEach((q) => {
    const qIdSafe = escaparHTML(String(q.id || ""));
    const numSafe = escaparHTML(String(q.numero || ""));
    const temCoord = Number.isFinite(q.x) && Number.isFinite(q.y);
    html += `
      <div id="card-questao-${qIdSafe}" class="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl hover:bg-white transition-all space-y-2.5 group">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <span class="w-6 h-6 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 font-mono text-[10px] font-bold flex items-center justify-center shrink-0">
              Q${numSafe}
            </span>
            <span class="text-[10px] text-slate-500 font-mono uppercase tracking-wider">Simulado de Bancada</span>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            ${temCoord ? `
              <button 
                type="button" 
                data-q-action="focus"
                data-q-id="${qIdSafe}"
                class="px-2 py-1 rounded bg-white hover:bg-teal-50 text-slate-700 hover:text-teal-800 border border-slate-200 text-[10px] font-mono uppercase tracking-wider transition-colors cursor-pointer"
                title="Focar este ponto no canvas">
                Focar
              </button>
            ` : ''}
            <button 
              type="button" 
              data-q-action="delete"
              data-q-id="${qIdSafe}"
              class="px-2 py-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 hover:text-rose-900 border border-rose-200 text-[10px] font-mono uppercase tracking-wider transition-colors cursor-pointer"
              title="Excluir questão">
              Excluir
            </button>
          </div>
        </div>

        <div class="space-y-1">
          <label for="dashQuestaoTitulo_${qIdSafe}" class="block text-[10px] font-mono uppercase tracking-wider text-slate-500">Pergunta</label>
          <textarea 
            id="dashQuestaoTitulo_${qIdSafe}" 
            data-q-input-id="${qIdSafe}"
            rows="2"
            placeholder="Título / Pergunta da questão..." 
            class="w-full bg-white border border-slate-200 focus:border-teal-700 text-xs text-slate-900 rounded-lg p-2.5 outline-none transition-colors font-sans placeholder-slate-400 resize-y leading-relaxed">${escaparHTML(q.titulo || '')}</textarea>
        </div>

        <div class="space-y-1">
          <label for="dashQuestaoGabarito_${qIdSafe}" class="block text-[10px] font-mono uppercase tracking-wider text-teal-800">Gabarito / Resposta esperada</label>
          <textarea 
            id="dashQuestaoGabarito_${qIdSafe}" 
            data-q-gabarito-id="${qIdSafe}"
            rows="3"
            placeholder="Resposta esperada (exibida ao aluno ao clicar em Ver gabarito)..." 
            class="w-full bg-white border border-slate-200 focus:border-teal-700 text-xs text-slate-800 rounded-lg p-2.5 outline-none transition-colors font-sans placeholder-slate-400 resize-y leading-relaxed">${escaparHTML(q.gabarito || '')}</textarea>
        </div>

        <div class="flex items-center justify-between text-[10px] font-mono text-slate-500 pt-0.5 border-t border-slate-200/70">
          <span>Localização:</span>
          <span class="text-slate-600 font-mono">${temCoord ? `X: ${Math.round(q.x)} &bull; Y: ${Math.round(q.y)}` : 'Geral (lâmina inteira)'}</span>
        </div>
      </div>
    `;
  });
  html += `</div>`;
  containerLista.innerHTML = html;
}

/* ============================================================================
 * GESTÃO DINÂMICA DE MÓDULOS & RESUMOS MORFOLÓGICOS (CMS CURRICULAR)
 * ============================================================================ */

const DOC_ID_READONLY_CLS = "w-full bg-slate-100 border border-slate-200 text-slate-500 rounded-lg px-3.5 py-2 text-xs font-mono select-all cursor-not-allowed";
const DOC_ID_EDITABLE_CLS = "w-full bg-slate-50 border border-slate-200 text-slate-900 rounded-lg px-3.5 py-2 text-xs font-mono focus:bg-white focus:border-teal-700 focus:outline-none";

function configurarEstadoUiModulo({ novo = false, canDelete = false, baseModule = false } = {}) {
  const banner = document.getElementById("cmsNovoModuloBanner");
  const docIdInput = document.getElementById("cmsModuloDocId");
  const docIdHint = document.getElementById("cmsModuloDocIdHint");
  const catInput = document.getElementById("cmsModuloCategoria");
  const btnExcluir = document.getElementById("btnExcluirModuloCms");
  const txtBtn = document.getElementById("txtBtnSalvarModulo");

  if (banner) banner.classList.toggle("hidden", !novo);
  if (docIdHint) docIdHint.classList.toggle("hidden", !novo);
  if (docIdInput) {
    docIdInput.readOnly = !novo;
    docIdInput.className = novo ? DOC_ID_EDITABLE_CLS : DOC_ID_READONLY_CLS;
    docIdInput.placeholder = novo ? "ex: sistema-digestorio" : "";
  }
  if (catInput) {
    catInput.disabled = !novo && baseModule;
  }
  if (btnExcluir) {
    btnExcluir.classList.toggle("hidden", novo || !canDelete);
  }
  if (txtBtn) {
    txtBtn.textContent = novo ? "Criar Capítulo no Firestore" : "Salvar Alterações no Firestore";
  }
}

export function popularSelectModulosCms() {
  const select = document.getElementById("cmsModuloSelect");
  if (!select) return;

  const valorAtual = modoNovoModulo ? "__novo__" : (moduloEmEdicaoId || select.value);
  select.innerHTML = "";

  if (modoNovoModulo) {
    const novoOpt = document.createElement("option");
    novoOpt.value = "__novo__";
    novoOpt.textContent = "— Novo capítulo (em criação) —";
    select.appendChild(novoOpt);
  }

  Object.keys(DISCIPLINE_META).forEach((discKey) => {
    const topicos = getModulesByDiscipline(discKey);
    if (!topicos || topicos.length === 0) return;

    const group = document.createElement("optgroup");
    group.label = DISCIPLINE_META[discKey].groupLabel || discKey.toUpperCase();

    topicos.forEach((topico) => {
      const opt = document.createElement("option");
      opt.value = topico.id;
      opt.textContent = topico.title;
      opt.dataset.disciplina = discKey;
      group.appendChild(opt);
    });

    select.appendChild(group);
  });

  if (valorAtual && Array.from(select.options).some((opt) => opt.value === valorAtual)) {
    select.value = valorAtual;
  }
}

export function iniciarNovoModuloCms() {
  modoNovoModulo = true;
  moduloEmEdicaoId = null;
  moduloEmEdicaoDisciplina = "histologia";
  slugEditadoManualmente = false;
  refEditadaManualmente = false;

  const docIdInput = document.getElementById("cmsModuloDocId");
  const tituloInput = document.getElementById("cmsModuloTitulo");
  const catInput = document.getElementById("cmsModuloCategoria");
  const refInput = document.getElementById("cmsModuloReferencia");
  const listaAssoc = document.getElementById("cmsListaLaminasAssociadas");
  const badgeAssoc = document.getElementById("cmsTotalLaminasVinculadasBadge");

  if (tituloInput) tituloInput.value = "";
  if (docIdInput) docIdInput.value = "";
  if (catInput) catInput.value = "histologia";
  if (refInput) refInput.value = getDisciplineDefaultBibliography("histologia");

  configurarEstadoUiModulo({ novo: true, canDelete: false, baseModule: false });

  summaryPointsEmEdicao = [{ label: "", text: "" }];
  laminasDoModuloCache = [];
  renderizarRepeaterSummaryPoints();

  if (badgeAssoc) badgeAssoc.textContent = "0 vinculadas";
  if (listaAssoc) {
    listaAssoc.innerHTML = `
      <div class="col-span-full py-4 px-4 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
        Após criar o capítulo, você poderá vincular lâminas a ele na aba 'Editor &amp; Cadastro'.
      </div>
    `;
  }

  popularSelectModulosCms();
  if (tituloInput) tituloInput.focus();
}

export function cancelarNovoModuloCms() {
  modoNovoModulo = false;
  slugEditadoManualmente = false;
  refEditadaManualmente = false;
  configurarEstadoUiModulo({ novo: false, canDelete: false, baseModule: false });
  popularSelectModulosCms();
  const select = document.getElementById("cmsModuloSelect");
  const proximoId = (select && select.value && select.value !== "__novo__")
    ? select.value
    : (select?.options?.[0]?.value || "conjuntivo");
  if (proximoId && proximoId !== "__novo__") {
    const disc = select?.selectedOptions?.[0]?.dataset?.disciplina || "histologia";
    carregarModuloParaEdicao(proximoId, disc);
  }
}

export function onTituloModuloInput(val) {
  if (!modoNovoModulo || slugEditadoManualmente) return;
  const docIdInput = document.getElementById("cmsModuloDocId");
  if (docIdInput) {
    docIdInput.value = gerarSlugModulo(val);
  }
}

export function onDocIdModuloInput(val) {
  if (!modoNovoModulo) return;
  slugEditadoManualmente = String(val || "").trim().length > 0;
}

export function onDisciplinaModuloAlterada(disc) {
  const slug = normalizeDisciplineSlug(disc, "histologia");
  moduloEmEdicaoDisciplina = slug;
  if (modoNovoModulo && !refEditadaManualmente) {
    const refInput = document.getElementById("cmsModuloReferencia");
    if (refInput) refInput.value = getDisciplineDefaultBibliography(slug);
  }
}

export function onModuloSelecionado(topicoId) {
  if (!topicoId || topicoId === "__novo__") return;
  modoNovoModulo = false;
  slugEditadoManualmente = false;
  refEditadaManualmente = false;
  const select = document.getElementById("cmsModuloSelect");
  const selectedOpt = select ? select.selectedOptions[0] : null;
  const mod = getModuleById(topicoId);
  const disciplina = selectedOpt?.dataset?.disciplina || mod?.disciplina || "histologia";
  carregarModuloParaEdicao(topicoId, disciplina);
}

export async function carregarModuloParaEdicao(topicoId, disc = "histologia") {
  if (!topicoId || topicoId === "__novo__") return;
  modoNovoModulo = false;
  slugEditadoManualmente = false;
  refEditadaManualmente = false;

  const modLocal = getModuleById(topicoId);
  moduloEmEdicaoId = topicoId;
  moduloEmEdicaoDisciplina = normalizeDisciplineSlug(disc || modLocal?.disciplina, "histologia");

  const docIdInput = document.getElementById("cmsModuloDocId");
  const tituloInput = document.getElementById("cmsModuloTitulo");
  const catInput = document.getElementById("cmsModuloCategoria");
  const refInput = document.getElementById("cmsModuloReferencia");
  const select = document.getElementById("cmsModuloSelect");

  popularSelectModulosCms();
  if (select && select.value !== topicoId) {
    select.value = topicoId;
  }
  if (docIdInput) docIdInput.value = topicoId;

  const ehBase = isBaseModule(topicoId);
  configurarEstadoUiModulo({ novo: false, canDelete: !ehBase, baseModule: ehBase });

  const nomeCurricular = modLocal?.title || topicoId;
  const discPadrao = modLocal?.disciplina || moduloEmEdicaoDisciplina || "histologia";
  const refPadrao = modLocal?.bibliographicReference || getDisciplineDefaultBibliography(discPadrao);

  const pontosPadrao = modLocal?.defaultSummaryPoints ? [...modLocal.defaultSummaryPoints] : [
    { label: "Definição", text: `Aspectos gerais e delimitação morfológica de ${nomeCurricular}.` },
    { label: "Componentes Estruturais", text: "Organização celular, elementos estromais e matriz de sustentação." },
    { label: "Critérios Diagnósticos", text: "Critérios ópticos de identificação ao microscópio de luz e colorações específicas." },
    { label: "Classificação Funcional", text: "Subdivisão tecidual e correlação com a fisiologia e patologia médica." }
  ];

  let docData = null;
  if (typeof db !== "undefined" && db) {
    try {
      const snap = await db.collection("modulos").doc(topicoId).get();
      if (snap.exists) {
        docData = snap.data();
      }
    } catch (e) {
      console.warn("[CMS] Aviso ao buscar dados do módulo no Firestore:", e);
    }
  }

  if (docData && docData.title) {
    const discDoc = normalizeDisciplineSlug(docData.disciplina || docData.category, discPadrao);
    moduloEmEdicaoDisciplina = discDoc;
    if (tituloInput) tituloInput.value = docData.title || nomeCurricular;
    if (catInput) catInput.value = discDoc;
    if (refInput) refInput.value = docData.bibliographicReference || refPadrao;

    if (Array.isArray(docData.summaryPoints) && docData.summaryPoints.length > 0) {
      summaryPointsEmEdicao = docData.summaryPoints.map((p) => ({
        label: p.label || "Tópico",
        text: p.text || p.desc || ""
      }));
    } else if (Array.isArray(docData.summaryPoints) && !ehBase) {
      summaryPointsEmEdicao = [];
    } else {
      summaryPointsEmEdicao = pontosPadrao.map((p) => ({ label: p.label, text: p.text || p.desc }));
    }
  } else {
    if (tituloInput) tituloInput.value = nomeCurricular;
    if (catInput) catInput.value = discPadrao;
    if (refInput) refInput.value = refPadrao;
    if (Array.isArray(modLocal?.summaryPoints) && modLocal.summaryPoints.length > 0) {
      summaryPointsEmEdicao = modLocal.summaryPoints.map((p) => ({
        label: p.label || "Tópico",
        text: p.text || p.desc || ""
      }));
    } else {
      summaryPointsEmEdicao = pontosPadrao.map((p) => ({ label: p.label, text: p.text || p.desc }));
    }
  }

  renderizarRepeaterSummaryPoints();
  carregarLaminasAssociadasModulo(topicoId);
}

export async function carregarLaminasAssociadasModulo(topicoId) {
  const container = document.getElementById("cmsListaLaminasAssociadas");
  const badge = document.getElementById("cmsTotalLaminasVinculadasBadge");
  laminasDoModuloCache = [];

  if (!container) return;

  const alvoId = String(topicoId || "").toLowerCase().trim();
  const alvoTitulo = (getModuleById(topicoId)?.title || "").toLowerCase().trim();
  let laminas = acervoFirestoreCache.filter((l) => {
    const t = String(l.topico || "").toLowerCase().trim();
    return Boolean(t) && (t === alvoId || (alvoTitulo && t === alvoTitulo));
  });

  if (laminas.length === 0 && typeof db !== "undefined" && db) {
    try {
      const snap = await db.collection("laminas").where("topico", "==", topicoId).get();
      snap.forEach((d) => laminas.push({ id: d.id, ...d.data() }));
    } catch (e) {}
  }

  laminasDoModuloCache = laminas;

  if (badge) {
    badge.textContent = `${laminas.length} ${laminas.length === 1 ? "vinculada" : "vinculadas"}`;
  }

  if (laminas.length === 0) {
    container.innerHTML = `
      <div class="col-span-full py-4 px-4 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
        Nenhuma lâmina vinculada a este tópico no acervo. Você pode cadastrar uma lâmina para este módulo na aba 'Editor &amp; Cadastro'.
      </div>
    `;
    return;
  }

  container.innerHTML = laminas.map((lam) => `
    <div class="bg-slate-50 border border-slate-200/80 rounded-xl p-3 flex items-center justify-between gap-2.5 hover:bg-white hover:border-slate-300 transition-all">
      <div class="min-w-0">
        <span class="text-xs font-bold text-slate-900 truncate block">${escaparHTML(lam.nome || "Lâmina")}</span>
        <span class="text-[10px] font-mono text-slate-500 block">${escaparHTML(lam.coloracao || "Coloração")}</span>
      </div>
      <span class="px-2 py-0.5 rounded-full text-[9px] font-mono font-medium shrink-0 ${lam.status === 'ativa' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/60' : 'bg-rose-50 text-rose-700 border border-rose-200/60'}">
        ${escaparHTML(lam.status || 'ativa')}
      </span>
    </div>
  `).join("");
}

export function renderizarRepeaterSummaryPoints() {
  const container = document.getElementById("cmsSummaryPointsList");
  if (!container) return;

  if (!container.__cmsSummaryDelegated) {
    container.__cmsSummaryDelegated = true;
    container.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-point-remove]");
      if (!btn) return;
      const idx = Number(btn.getAttribute("data-point-remove"));
      if (!isNaN(idx)) removerPontoResumoCms(idx);
    });
    container.addEventListener("input", (e) => {
      const lbl = e.target.closest("input[data-point-label]");
      if (lbl) {
        const idx = Number(lbl.getAttribute("data-point-label"));
        if (!isNaN(idx)) atualizarPontoResumoLabel(idx, lbl.value);
        return;
      }
      const txt = e.target.closest("textarea[data-point-text]");
      if (txt) {
        const idx = Number(txt.getAttribute("data-point-text"));
        if (!isNaN(idx)) atualizarPontoResumoText(idx, txt.value);
      }
    });
  }

  if (!summaryPointsEmEdicao || summaryPointsEmEdicao.length === 0) {
    container.innerHTML = `
      <div class="p-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
        Nenhum tópico adicionado. Clique no botão '+ Adicionar Tópico' acima para incluir marcadores no Resumo Morfológico.
      </div>
    `;
    return;
  }

  container.innerHTML = summaryPointsEmEdicao.map((ponto, idx) => `
    <div class="bg-slate-50 border border-slate-200/80 rounded-xl p-4 sm:p-5 space-y-3 group hover:border-slate-300 transition-all duration-200">
      <div class="flex items-center justify-between gap-3 border-b border-slate-200/60 pb-2.5">
        <div class="flex items-center gap-2">
          <span class="w-6 h-6 rounded-lg bg-teal-50 border border-teal-200/60 text-teal-800 text-[11px] font-mono font-bold flex items-center justify-center">
            ${idx + 1}
          </span>
          <span class="text-xs font-semibold text-slate-800">Tópico ${idx + 1}</span>
        </div>
        <button 
          type="button" 
          data-point-remove="${idx}"
          class="text-slate-400 hover:text-rose-600 p-1 rounded-lg hover:bg-rose-50 transition-colors cursor-pointer text-xs font-medium flex items-center gap-1">
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
          </svg>
          <span>Remover</span>
        </button>
      </div>

      <div class="space-y-1.5">
        <label class="text-[11px] font-medium text-slate-600 block">Rótulo / Título do Tópico (Label)</label>
        <input 
          type="text" 
          data-point-label="${idx}"
          value="${escaparHTML(ponto.label || '')}" 
          placeholder="Ex: Matriz Extracelular, Células Principais, Definição..." 
          class="w-full bg-white border border-slate-200 focus:border-teal-700 text-slate-900 rounded-lg px-3.5 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-teal-700 shadow-2xs transition-all" />
      </div>

      <div class="space-y-1.5">
        <label class="text-[11px] font-medium text-slate-600 block">Texto Descritivo e Detalhamento Morfológico</label>
        <textarea 
          rows="3" 
          data-point-text="${idx}"
          placeholder="Descreva minuciosamente os critérios histológicos, composição química, populações celulares ou relevância diagnóstica..." 
          class="w-full bg-white border border-slate-200 focus:border-teal-700 text-slate-900 rounded-lg px-3.5 py-2.5 text-xs focus:outline-none focus:ring-1 focus:ring-teal-700 scrollbar-thin leading-relaxed shadow-2xs transition-all">${escaparHTML(ponto.text || '')}</textarea>
      </div>
    </div>
  `).join("");
}

export function atualizarPontoResumoLabel(idx, val) {
  if (summaryPointsEmEdicao[idx]) {
    summaryPointsEmEdicao[idx].label = val;
  }
}

export function atualizarPontoResumoText(idx, val) {
  if (summaryPointsEmEdicao[idx]) {
    summaryPointsEmEdicao[idx].text = val;
  }
}

export function adicionarPontoResumoCms() {
  summaryPointsEmEdicao.push({
    label: "Novo Critério Morfológico",
    text: ""
  });
  renderizarRepeaterSummaryPoints();
  const inputs = document.querySelectorAll("#cmsSummaryPointsList input");
  if (inputs.length > 0) {
    const ultimo = inputs[inputs.length - 1];
    ultimo.focus();
    ultimo.select();
  }
}

export function removerPontoResumoCms(idx) {
  if (idx >= 0 && idx < summaryPointsEmEdicao.length) {
    summaryPointsEmEdicao.splice(idx, 1);
    renderizarRepeaterSummaryPoints();
  }
}

export async function salvarModuloFirestore() {
  if (!getAuthenticatedUser()) {
    mostrarToastCms("Sessão administrativa expirada ou não autenticada. Faça login novamente.", "erro");
    return;
  }
  if (!modoNovoModulo && !moduloEmEdicaoId) {
    mostrarToastCms("Selecione um módulo antes de salvar.", "erro");
    return;
  }

  const btn = document.getElementById("btnSalvarModuloCms");
  const txtBtn = document.getElementById("txtBtnSalvarModulo");
  const titulo = (document.getElementById("cmsModuloTitulo")?.value || "").trim();
  const catVal = (document.getElementById("cmsModuloCategoria")?.value || "").trim();
  const docIdVal = (document.getElementById("cmsModuloDocId")?.value || "").trim();
  const referencia = (document.getElementById("cmsModuloReferencia")?.value || "").trim();

  if (!titulo) {
    mostrarToastCms("O título do capítulo é obrigatório.", "erro");
    return;
  }

  const pontosValidos = summaryPointsEmEdicao
    .map((p) => ({
      label: (p.label || "").trim(),
      text: (p.text || "").trim()
    }))
    .filter((p) => p.label.length > 0 || p.text.length > 0);

  if (!modoNovoModulo && pontosValidos.length === 0) {
    mostrarToastCms("Adicione pelo menos um tópico ao Resumo Morfológico.", "erro");
    return;
  }

  const targetId = modoNovoModulo ? gerarSlugModulo(docIdVal || titulo) : moduloEmEdicaoId;
  if (modoNovoModulo && !isValidModuleId(targetId)) {
    mostrarToastCms("Informe um identificador válido (letras, números e hífens) para o novo capítulo.", "erro");
    return;
  }

  const modExistente = modoNovoModulo ? getModuleById(targetId) : getModuleById(moduloEmEdicaoId);
  if (modoNovoModulo && modExistente) {
    mostrarToastCms(`Já existe um capítulo com o identificador "${targetId}". Escolha outro título ou ID.`, "erro");
    return;
  }

  if (btn) btn.disabled = true;
  if (txtBtn) txtBtn.textContent = "Salvando no Firestore...";

  try {
    if (typeof db === "undefined" || !db) {
      throw new Error("Conexão com Firestore indisponível.");
    }

    await requireCuratorSession(getAuthenticatedUser());

    if (modoNovoModulo) {
      const existenteSnap = await db.collection("modulos").doc(targetId).get();
      if (existenteSnap.exists && existenteSnap.data()?.title) {
        mostrarToastCms(`Já existe um capítulo com o identificador "${targetId}" no Firestore.`, "erro");
        return;
      }
    }

    const disciplina = modoNovoModulo
      ? normalizeDisciplineSlug(catVal, "histologia")
      : (modExistente?.disciplina || normalizeDisciplineSlug(catVal, moduloEmEdicaoDisciplina || "histologia"));

    const agoraISO = new Date().toISOString();
    const payload = {
      id: targetId,
      title: titulo,
      disciplina,
      category: getDisciplineLabel(disciplina),
      bibliographicReference: referencia || getDisciplineDefaultBibliography(disciplina),
      summaryPoints: pontosValidos,
      associatedSlides: modoNovoModulo ? [] : laminasDoModuloCache.map((l) => l.id),
      updatedAtISO: agoraISO
    };

    if (modoNovoModulo) {
      payload.order = getNextOrderForDiscipline(disciplina);
      payload.custom = true;
      payload.createdAtISO = agoraISO;
    } else if (modExistente) {
      if (Number.isFinite(modExistente.order)) payload.order = modExistente.order;
      if (modExistente.custom) payload.custom = true;
    }

    if (typeof firebase !== "undefined" && firebase.firestore && firebase.firestore.FieldValue) {
      payload.updatedAt = firebase.firestore.FieldValue.serverTimestamp();
    }

    await db.collection("modulos").doc(targetId).set(payload, { merge: true });
    upsertLocalModule(targetId, payload);

    const foiCriacao = modoNovoModulo;
    modoNovoModulo = false;
    slugEditadoManualmente = false;
    refEditadaManualmente = false;
    moduloEmEdicaoId = targetId;
    moduloEmEdicaoDisciplina = disciplina;

    const docIdInput = document.getElementById("cmsModuloDocId");
    if (docIdInput) docIdInput.value = targetId;

    const ehBase = isBaseModule(targetId);
    configurarEstadoUiModulo({ novo: false, canDelete: !ehBase, baseModule: ehBase });
    popularSelectModulosCms();
    const select = document.getElementById("cmsModuloSelect");
    if (select) select.value = targetId;
    atualizarTopicosCms(document.getElementById("dashSelectDisciplina")?.value || "histologia", true);
    renderizarTabelaAcervo();

    if (foiCriacao) {
      carregarLaminasAssociadasModulo(targetId);
      mostrarToastCms(`Capítulo "${titulo}" criado e sincronizado em tempo real!`, "sucesso");
    } else {
      mostrarToastCms(`Capítulo "${titulo}" salvo e sincronizado em tempo real!`, "sucesso");
    }
  } catch (erro) {
    console.error("[CMS] Erro ao salvar módulo no Firestore:", erro);
    mostrarToastCms(`Erro ao salvar: ${erro.message || erro}`, "erro");
  } finally {
    if (btn) btn.disabled = false;
    if (txtBtn) {
      txtBtn.textContent = modoNovoModulo ? "Criar Capítulo no Firestore" : "Salvar Alterações no Firestore";
    }
  }
}

export async function excluirModuloCms() {
  if (!getAuthenticatedUser()) {
    mostrarToastCms("Sessão administrativa expirada ou não autenticada. Faça login novamente.", "erro");
    return;
  }
  if (modoNovoModulo || !moduloEmEdicaoId) {
    mostrarToastCms("Selecione um capítulo personalizado existente para excluir.", "erro");
    return;
  }
  if (isBaseModule(moduloEmEdicaoId)) {
    mostrarToastCms("Capítulos estruturais padrão do currículo não podem ser excluídos.", "erro");
    return;
  }

  const modAtual = getModuleById(moduloEmEdicaoId);
  const nomeExibicao = modAtual?.title || moduloEmEdicaoId;
  const alvoId = moduloEmEdicaoId.toLowerCase().trim();
  const alvoTitulo = nomeExibicao.toLowerCase().trim();

  const vinculadas = acervoFirestoreCache.filter((l) => {
    const t = String(l.topico || "").toLowerCase().trim();
    return Boolean(t) && (t === alvoId || (alvoTitulo && t === alvoTitulo));
  });
  if (vinculadas.length > 0 || laminasDoModuloCache.length > 0) {
    mostrarToastCms(`Não é possível excluir "${nomeExibicao}" enquanto houver lâminas vinculadas a ele. Reatribua as lâminas primeiro.`, "erro");
    return;
  }

  if (!confirm(`Tem certeza que deseja excluir o capítulo "${nomeExibicao}"? Esta ação não poderá ser desfeita.`)) {
    return;
  }

  const btnExcluir = document.getElementById("btnExcluirModuloCms");
  if (btnExcluir) btnExcluir.disabled = true;
  try {
    if (typeof db === "undefined" || !db) {
      throw new Error("Conexão com Firestore indisponível.");
    }
    await requireCuratorSession(getAuthenticatedUser());
    await db.collection("modulos").doc(moduloEmEdicaoId).delete();
    removeLocalModule(moduloEmEdicaoId);
    moduloEmEdicaoId = null;
    popularSelectModulosCms();
    atualizarTopicosCms(document.getElementById("dashSelectDisciplina")?.value || "histologia", true);
    renderizarTabelaAcervo();
    mostrarToastCms(`Capítulo "${nomeExibicao}" excluído com sucesso.`, "sucesso");

    const select = document.getElementById("cmsModuloSelect");
    const primeiroId = select?.options?.[0]?.value;
    if (primeiroId) {
      const disc = select?.selectedOptions?.[0]?.dataset?.disciplina || "histologia";
      await carregarModuloParaEdicao(primeiroId, disc);
    }
  } catch (erro) {
    console.error("[CMS] Erro ao excluir módulo no Firestore:", erro);
    mostrarToastCms(`Erro ao excluir: ${erro.message || erro}`, "erro");
  } finally {
    if (btnExcluir) btnExcluir.disabled = false;
  }
}

export function mostrarToastCms(mensagem, tipo = "sucesso") {
  const container = document.getElementById("cmsToastContainer");
  if (!container) return;

  const toast = document.createElement("div");
  const isSucesso = tipo === "sucesso";

  toast.className = `pointer-events-auto transform transition-all duration-300 ease-out translate-y-4 opacity-0 flex items-start gap-3 p-4 rounded-2xl shadow-xl border backdrop-blur-md ${
    isSucesso
      ? 'bg-white border-emerald-200 text-slate-800'
      : 'bg-white border-rose-200 text-slate-800'
  }`;

  const iconeHtml = isSucesso
    ? `<div class="w-6 h-6 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0 text-emerald-700">
         <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7"/></svg>
       </div>`
    : `<div class="w-6 h-6 rounded-full bg-rose-50 border border-rose-200 flex items-center justify-center shrink-0 text-rose-700">
         <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M6 18L18 6M6 6l12 12"/></svg>
       </div>`;

  toast.innerHTML = `
    ${iconeHtml}
    <div class="flex-1 min-w-0 pt-0.5">
      <h5 class="text-xs font-mono font-bold uppercase tracking-wider ${isSucesso ? 'text-emerald-800' : 'text-rose-800'}">
        ${isSucesso ? 'Sincronização Cloud Firestore' : 'Atenção no Salvamento'}
      </h5>
      <p class="text-xs font-sans text-slate-600 mt-0.5 leading-snug">${escaparHTML(mensagem)}</p>
    </div>
    <button type="button" class="text-slate-400 hover:text-slate-800 shrink-0 p-1 cursor-pointer" onclick="this.parentElement.remove()">
      &times;
    </button>
  `;

  container.appendChild(toast);

  requestAnimationFrame(() => {
    toast.classList.remove("translate-y-4", "opacity-0");
    toast.classList.add("translate-y-0", "opacity-100");
  });

  setTimeout(() => {
    toast.classList.add("translate-y-2", "opacity-0");
    setTimeout(() => toast.remove(), 300);
  }, 4500);
}

export function encerrarPainelCms() {
  if (stopSync) { stopSync(); stopSync = null; }
  modoCriacaoQuestao = false;
  setaPontoOrigem = null;
  clearTimeout(_editorAutoLoadTimer);
  _editorAutoLoadTimer = null;
  if (typeof _cmsAuthUnsub === "function") {
    try { _cmsAuthUnsub(); } catch (e) {}
    _cmsAuthUnsub = null;
  }
  if (typeof _unsubDashboardAcervo === "function") {
    try { _unsubDashboardAcervo(); } catch (e) {}
    _unsubDashboardAcervo = null;
  }
  if (typeof _unsubDashboardModulos === "function") {
    try { _unsubDashboardModulos(); } catch (e) {}
    _unsubDashboardModulos = null;
  }
  _acervoCarregado = false;
  _acervoErro = null;
  destruirTrackersEditor();
  if (viewerInstance && typeof viewerInstance.destroy === "function") {
    try { viewerInstance.destroy(); } catch (e) {}
    viewerInstance = null;
  }
  if (!getAuthenticatedUser()) {
    acervoFirestoreCache = [];
    const tbody = document.getElementById("tabelaAcervoCms");
    if (tbody) tbody.innerHTML = "";
    resetarFormularioDashboard();
  }
}

// inicializarPainelCms() e chamada pelo main.js via window.App.inicializarPainelCms()
// quando frenteAtiva === "dashboard" no renderView. Nao executar aqui automaticamente.

window.App = window.App || {};
Object.assign(window.App, {
  inicializarPainelCms, encerrarPainelCms, toggleDashboard, alternarTopicoCms, filtroAcervoCms,
  alternarStatusCms, renderizarTabelaAcervo, reconectarAcervoCms: conectarAcervoCmsFirestore,
  editarLaminaCms, excluirLaminaCms, resetarFormularioDashboard,
  atualizarTopicosCms, carregarImagemNoEditor, adicionarPinoEditor,
  editarRotuloPinoCms, excluirPinoCms, vincularTextoAoPino,
  inicializarEventosPreviewInterativo, osdEditorAction, publicarLaminaCms,
  ativarModoNovaQuestao, atualizarTituloQuestaoCms, atualizarGabaritoQuestaoCms, alternarImportacaoQuestoesCms, importarQuestoesJsonCms, excluirQuestaoCms, focarQuestaoNoEditor,
  focarPinoEditor,
  atualizarCardAnaliseOpticaCms,
  carregarListaDeAssets, onAssetSelecionado, alternarModoCaminhoManual,
  definirModoAnotacao, onAtualizarRaioCirculo,
  popularSelectModulosCms, onModuloSelecionado, carregarModuloParaEdicao,
  iniciarNovoModuloCms, cancelarNovoModuloCms, onTituloModuloInput, onDocIdModuloInput,
  onDisciplinaModuloAlterada, excluirModuloCms,
  renderizarRepeaterSummaryPoints, atualizarPontoResumoLabel, atualizarPontoResumoText,
  adicionarPontoResumoCms, removerPontoResumoCms, salvarModuloFirestore, mostrarToastCms
});
