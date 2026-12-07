/**
 * ============================================================================
 * MOTOR DO CATÁLOGO DE MICROSCOPIA DO CICLO BÁSICO E NAVEGAÇÃO HIERÁRQUICA
 * ============================================================================
 * Suporte nativo ao Ciclo Básico: Histologia, Patologia, Parasitologia e Microbiologia.
 * Nível 1 (#histoCatalog): Sumário Limpo com cards visuais contendo apenas os títulos.
 * Nível 2 (#histoSubCatalog): Gaveta Teórico-Prática com resumo acadêmico detalhado e grid de lâminas.
 *
 * Zero Emojis | Zero Truncamento | Clinical Precision UI
 */
import { db } from "./firebase-config.js";
import { catalogData } from "./catalog-data.js?v=20261207v3";
import { subscribe, setFrenteAtiva } from "./state.js";
import { escaparHTML } from "./sanitizer.js";
import { subscribeActiveSlides, getActiveSlides, isGenericStain, derivePreviewImage } from "./active-slides-store.js?v=20261207v3";
import {
  subscribeModules,
  isModulesLoaded,
  getModulesByDiscipline,
  getModuleById,
  getModuleShortTitle,
  fetchModuleById,
  getDisciplineLabel,
  getDisciplineDefaultBibliography
} from "./modules-store.js?v=20261207v3";

let disciplinaAtual = "histologia";
let _topicoAbertoId = null;
let _disciplinaAberta = "histologia";
let _modulesSyncInitialized = false;
let _unsubModulesCatalog = null;

function obterModuloDisciplinaDinamico(disc = "histologia") {
  const key = catalogData[disc] ? disc : "histologia";
  const base = catalogData[key] || catalogData.histologia;
  const topicos = getModulesByDiscipline(key).map((m) => ({
    ...m,
    titulo: m.title
  }));
  return {
    ...base,
    tituloDisciplina: getDisciplineLabel(key),
    bibliografia: getDisciplineDefaultBibliography(key),
    topicos
  };
}

function contarLaminasAtivasPorTopico(topicoId, disciplina = "histologia") {
  const slides = getActiveSlides();
  if (!Array.isArray(slides)) return 0;
  const alvoTop = String(topicoId || "").toLowerCase().trim();
  const alvoDisc = String(disciplina || "histologia").toLowerCase().trim();
  return slides.filter(
    (s) => (s.disciplina || "histologia") === alvoDisc && s.topico === alvoTop
  ).length;
}

function atualizarBadgesContagemCatalogo() {
  document.querySelectorAll("[data-topic-count-badge]").forEach((el) => {
    const topicoId = el.getAttribute("data-topic-count-badge");
    const mode = el.getAttribute("data-badge-mode") || "number";
    const qtd = contarLaminasAtivasPorTopico(topicoId, disciplinaAtual);
    if (qtd > 0) {
      if (mode === "label") {
        el.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-teal-600"></span>${qtd} ${qtd === 1 ? "lâmina" : "lâminas"}`;
      } else {
        el.textContent = String(qtd);
      }
      el.classList.remove("hidden");
    } else {
      el.classList.add("hidden");
    }
  });
}

let _catalogoStoreInscrito = false;
function garantirSincronizacaoBadgesCatalogo() {
  if (_catalogoStoreInscrito) return;
  _catalogoStoreInscrito = true;
  subscribeActiveSlides(() => {
    atualizarBadgesContagemCatalogo();
    renderizarModulosHome();
  });
}

function vincularDelegacaoTopicos(container) {
  if (!container || container.__topicClickDelegated) return;
  container.__topicClickDelegated = true;
  container.addEventListener("click", (e) => {
    const topicEl = e.target.closest("[data-open-topic-id]");
    if (topicEl) {
      const tid = topicEl.getAttribute("data-open-topic-id");
      const disc = topicEl.getAttribute("data-open-topic-disc") || "histologia";
      if (tid) abrirTopico(tid, disc);
      return;
    }
    const frenteEl = e.target.closest("[data-select-frente]");
    if (frenteEl) {
      const frente = frenteEl.getAttribute("data-select-frente");
      if (frente && window.App && typeof window.App.selecionarFrente === "function") {
        window.App.selecionarFrente(frente);
      }
      return;
    }
    if (e.target.closest("a")) return;
    const card = e.target.closest("[data-open-slide-url]");
    if (card) {
      const url = card.getAttribute("data-open-slide-url");
      if (url) window.location.href = url;
    }
  });
}

export function renderizarModulosHome() {
  const topicos = getModulesByDiscipline("histologia");
  const slides = getActiveSlides();
  const activeTopics = new Set((Array.isArray(slides) ? slides : []).map((s) => s.topico).filter(Boolean));

  const inlineWrap = document.getElementById("homeHistologiaInlineList");
  if (inlineWrap) {
    if (!inlineWrap.__homeInlineDelegated) {
      inlineWrap.__homeInlineDelegated = true;
      inlineWrap.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-home-module-topic]");
        if (!btn) return;
        e.stopPropagation();
        const tid = btn.getAttribute("data-home-module-topic");
        if (tid) abrirTopico(tid, "histologia");
      });
    }
    inlineWrap.innerHTML = topicos
      .map((mod) => {
        const hasActive = activeTopics.has(mod.id);
        const clsColor = hasActive ? "text-white/65" : "text-white/40";
        return `<button type="button" data-home-module-topic="${escaparHTML(mod.id)}" class="${clsColor} hover:text-white/90 px-0.5 py-0.5 transition-colors cursor-pointer bg-transparent border-0">${escaparHTML(mod.shortTitle || mod.title)}</button>`;
      })
      .join("");
  }

  const accWrap = document.getElementById("homeHistologiaAccordionList");
  if (accWrap) {
    if (!accWrap.__homeAccDelegated) {
      accWrap.__homeAccDelegated = true;
      accWrap.addEventListener("click", (e) => {
        const row = e.target.closest("[data-accordion-topic]");
        if (!row) return;
        const tid = row.getAttribute("data-accordion-topic");
        if (tid) abrirTopico(tid, "histologia");
      });
    }
    accWrap.innerHTML = topicos
      .map((mod, idx) => {
        const num = String(idx + 1).padStart(2, "0");
        return `
          <div data-accordion-topic="${escaparHTML(mod.id)}" class="accordion-item-row px-4 sm:px-8 py-3.5 sm:py-5 cursor-pointer flex items-center justify-between gap-3 sm:gap-4 group">
            <div class="flex items-center gap-3 sm:gap-6 min-w-0">
              <span class="accordion-num text-xs sm:text-sm select-none">${num}</span>
              <span class="accordion-sep shrink-0"></span>
              <h3 class="accordion-title font-serif text-sm sm:text-lg font-bold tracking-[-0.015em] leading-snug">${escaparHTML(mod.title)}</h3>
            </div>
            <span class="accordion-action-btn rounded-lg shadow-2xs shrink-0">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M9 5l7 7-7 7"/></svg>
            </span>
          </div>
        `;
      })
      .join("");
  }
}

/**
 * Encerra listeners ativos do Firestore do catálogo (módulo + lâminas)
 * evitando vazamento de inscrições ao trocar de tópico ou retornar à Home.
 */
export function encerrarListenersCatalogo() {
  _topicoAbertoId = null;
  if (window._currentModuleDocUnsubscribe && typeof window._currentModuleDocUnsubscribe === "function") {
    try { window._currentModuleDocUnsubscribe(); } catch (e) {}
    window._currentModuleDocUnsubscribe = null;
  }
  if (window._currentTopicUnsubscribe && typeof window._currentTopicUnsubscribe === "function") {
    try { window._currentTopicUnsubscribe(); } catch (e) {}
    window._currentTopicUnsubscribe = null;
  }
}

function gerarIndiceLateralInterno(modulo, topicoAtivoId, exibirSubtopicos = false) {
  let htmlItens = "";
  if (exibirSubtopicos && modulo && modulo.topicos) {
    modulo.topicos.forEach((topico) => {
      const idSafe = escaparHTML(topico.id);
      const tituloSafe = escaparHTML(topico.titulo);
      const isAtivo = topico.id === topicoAtivoId;
      const qtdLaminas = contarLaminasAtivasPorTopico(topico.id, "histologia");
      const badgeQtd = `<span data-topic-count-badge="${idSafe}" data-badge-mode="number" class="${qtdLaminas > 0 ? "" : "hidden "}shrink-0 font-sans tabular-nums text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${isAtivo ? "bg-teal-700 text-white" : "bg-teal-50 text-teal-800 border border-teal-200/80"}">${qtdLaminas}</span>`;
      if (isAtivo) {
        htmlItens += `
          <button
            type="button"
            class="bg-teal-50 text-teal-950 font-semibold border-l-2 border-teal-700 pl-3 pr-2 py-1.5 w-full text-left leading-snug break-words text-xs flex items-center justify-between gap-2 transition-colors"
            title="${tituloSafe}">
            <span class="min-w-0">${tituloSafe}</span>
            ${badgeQtd}
          </button>`;
      } else {
        htmlItens += `
          <button
            type="button"
            data-open-topic-id="${idSafe}"
            data-open-topic-disc="histologia"
            class="text-xs text-slate-600 hover:text-slate-900 hover:bg-slate-50/80 pl-3 pr-2 py-1.5 transition-colors w-full text-left leading-snug break-words cursor-pointer border-l-2 border-transparent flex items-center justify-between gap-2"
            title="${tituloSafe}">
            <span class="min-w-0">${tituloSafe}</span>
            ${badgeQtd}
          </button>`;
      }
    });
  }

  const navEmBreve = (id, label) => `
    <button
      type="button"
      data-select-frente="${escaparHTML(id)}"
      class="text-xs text-slate-500 hover:text-slate-900 hover:bg-slate-50/80 py-1.5 px-3 w-full text-left flex items-center justify-between gap-2 border-l-2 border-transparent transition-colors cursor-pointer">
      <span class="truncate">${escaparHTML(label)}</span>
      <span class="text-[11px] font-sans font-normal text-slate-400 shrink-0">Em breve</span>
    </button>
  `;

  return `
    <div>
      <span class="text-[11px] font-sans uppercase tracking-wider text-slate-500 font-semibold mb-2.5 block">Disciplinas</span>
      <div class="space-y-1">
        <button type="button" data-select-frente="histologia" class="bg-teal-50 text-teal-950 font-semibold border-l-2 border-teal-700 pl-3 py-1.5 w-full text-left flex items-center transition-colors cursor-pointer">
          <span class="truncate">Histologia</span>
        </button>
        ${navEmBreve("patologia", "Patologia")}
        ${navEmBreve("parasitologia", "Parasitologia")}
        ${navEmBreve("microbiologia", "Microbiologia")}
      </div>
    </div>

    ${htmlItens ? `
    <div>
      <span class="text-[11px] font-sans uppercase tracking-wider text-slate-500 font-semibold mb-2.5 block">Tecidos Histológicos</span>
      <div class="space-y-1">
        ${htmlItens}
      </div>
    </div>
    ` : ""}
  `;
}

function gerarIndiceLateral(modulo, topicoAtivoId, exibirSubtopicos = false) {
  return `
    <aside id="histoLateralSlot" class="space-y-6 text-xs font-sans text-slate-600 border-r border-slate-200/80 pr-6 hidden lg:block">
      ${gerarIndiceLateralInterno(modulo, topicoAtivoId, exibirSubtopicos)}
    </aside>
  `;
}

/**
 * O site opera com foco exclusivo em Histologia; barra multi-disciplinas desativada.
 */
function gerarBarraDisciplinasTopo() {
  return "";
}

function gerarBarraTopicosMobileInterno(modulo, topicoAtivoId, disc) {
  if (!modulo || !Array.isArray(modulo.topicos) || modulo.topicos.length === 0) return "";
  const pillsHtml = modulo.topicos.map((topico, idx) => {
    const num = String(idx + 1).padStart(2, "0");
    const isAtivo = topico.id === topicoAtivoId;
    const cls = isAtivo
      ? "bg-teal-900 text-white border-teal-900 font-semibold shadow-xs"
      : "bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50 border-slate-200/90";
    return `
      <button
        type="button"
        data-open-topic-id="${escaparHTML(topico.id)}"
        data-open-topic-disc="${escaparHTML(disc)}"
        class="shrink-0 flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border text-xs font-sans transition-colors cursor-pointer whitespace-nowrap ${cls}">
        <span class="font-sans tabular-nums text-[10px] opacity-75">${num}</span>
        <span>${escaparHTML(topico.titulo)}</span>
      </button>
    `;
  }).join("");

  return `
    <div class="w-full pb-1 overflow-x-auto no-scrollbar flex items-center gap-2 select-none scroll-smooth">
      ${pillsHtml}
    </div>
  `;
}

/**
 * Faixa compacta de tópicos da disciplina ativa para Mobile e Tablet (lg:hidden)
 */
function gerarBarraTopicosMobile(modulo, topicoAtivoId, disc) {
  const interno = gerarBarraTopicosMobileInterno(modulo, topicoAtivoId, disc);
  if (!interno) return "";
  return `<div id="histoMobilePillsSlot" class="lg:hidden mb-5">${interno}</div>`;
}

/**
 * Constrói o Card de Resumo Morfológico Acadêmico
 */
function gerarCardResumoMorfologico(topicoItem, moduloItem) {
  let pontos = [];
  if (topicoItem.summaryPoints && Array.isArray(topicoItem.summaryPoints) && topicoItem.summaryPoints.length > 0) {
    pontos = topicoItem.summaryPoints.map((p) => ({
      label: p.label || "Critério",
      desc: p.text || p.desc || ""
    }));
  } else if (topicoItem.pontosChave && Array.isArray(topicoItem.pontosChave) && topicoItem.pontosChave.length > 0) {
    pontos = topicoItem.pontosChave;
  } else if (topicoItem.defaultSummaryPoints && Array.isArray(topicoItem.defaultSummaryPoints) && topicoItem.defaultSummaryPoints.length > 0) {
    pontos = topicoItem.defaultSummaryPoints.map((p) => ({
      label: p.label || "Critério",
      desc: p.text || p.desc || ""
    }));
  } else {
    const texto = (topicoItem.resumo || "").replace(/<[^>]*>/g, " ").trim();
    if (texto) {
      const frases = texto.split(/(?<=\.)\s+/).filter((f) => f.trim().length > 15);
      if (frases.length >= 4) {
        pontos = [
          { label: "Definição", desc: frases[0] },
          { label: "Componentes da Matriz", desc: frases[1] },
          { label: "Células Principais", desc: frases[2] },
          { label: "Subtipos e Classificação", desc: frases.slice(3).join(" ") }
        ];
      } else if (frases.length >= 3) {
        pontos = [
          { label: "Definição", desc: frases[0] },
          { label: "Componentes da Matriz", desc: frases[1] },
          { label: "Células e Classificação", desc: frases.slice(2).join(" ") }
        ];
      } else if (frases.length > 0) {
        pontos = frases.map((f, i) => ({
          label: i === 0 ? "Definição" : (i === 1 ? "Componentes Principais" : "Classificação Funcional"),
          desc: f
        }));
      }
    }
  }

  if (pontos.length === 0) {
    pontos = [
      { label: "Definição", desc: "Corte histológico preparado para análise microscópica em alta resolução." },
      { label: "Critérios Morfológicos", desc: "Consulte as lâminas de microscopia abaixo para identificação detalhada das estruturas diagnósticas deste corte." }
    ];
  }

  const itensHtml = pontos.map((p) => {
    const labelLimpo = String(p.label || "").trim();
    const descLimpa = String(p.desc ?? p.text ?? "").trim();
    return `
      <li class="list-none leading-relaxed text-xs sm:text-sm">
        ${labelLimpo ? `<strong class="font-semibold text-slate-950">${escaparHTML(labelLimpo)}:</strong>` : ""}
        ${descLimpa ? `<span class="text-slate-600${labelLimpo ? " ml-1" : ""}">${escaparHTML(descLimpa)}</span>` : ""}
      </li>
    `;
  }).join("");

  const refBib = moduloItem.bibliographicReference || moduloItem.bibliografia || "Junqueira & Carneiro — Histologia Básica";

  return `
    <div class="palas-console-panel bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-6 shadow-[0_4px_20px_rgb(15,23,42,0.03)] mb-6 sm:mb-8">
      <div class="flex items-center gap-2 pb-3 mb-4 border-b border-slate-100">
        <span class="w-1.5 h-4 rounded-full bg-teal-700"></span>
        <h2 class="text-xs font-semibold uppercase tracking-wider text-slate-500">Resumo Morfológico</h2>
      </div>
      <ul class="list-none space-y-3 sm:space-y-3.5">
        ${itensHtml}
      </ul>
      <div class="mt-5 pt-3.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <span class="italic font-sans text-[11px] text-slate-500">Baseado em ${escaparHTML(refBib)}</span>
        <span class="font-sans text-[10.5px] uppercase tracking-wider text-slate-400">Referência Acadêmica</span>
      </div>
    </div>
  `;
}

function gerarSkeletonResumoMorfologico() {
  return `
    <div data-summary-skeleton="true" class="palas-console-panel bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-6 shadow-[0_4px_20px_rgb(15,23,42,0.03)] mb-6 sm:mb-8" aria-label="Carregando resumo morfológico">
      <div class="flex items-center gap-2 pb-3 mb-4 border-b border-slate-100">
        <span class="w-1.5 h-4 rounded-full bg-teal-700"></span>
        <h2 class="text-xs font-semibold uppercase tracking-wider text-slate-500">Resumo Morfológico</h2>
      </div>
      <div class="space-y-3.5 animate-pulse">
        <div class="space-y-1.5">
          <div class="h-3.5 w-32 rounded bg-slate-200/80"></div>
          <div class="h-3 w-full rounded bg-slate-100"></div>
          <div class="h-3 w-11/12 rounded bg-slate-100"></div>
        </div>
        <div class="space-y-1.5">
          <div class="h-3.5 w-40 rounded bg-slate-200/80"></div>
          <div class="h-3 w-full rounded bg-slate-100"></div>
          <div class="h-3 w-5/6 rounded bg-slate-100"></div>
        </div>
        <div class="space-y-1.5">
          <div class="h-3.5 w-28 rounded bg-slate-200/80"></div>
          <div class="h-3 w-10/12 rounded bg-slate-100"></div>
        </div>
      </div>
    </div>
  `;
}

function atualizarVisoesDinamicasModulos() {
  renderizarModulosHome();

  const c1 = document.getElementById("histoCatalog");
  if (c1 && !c1.classList.contains("hidden") && c1.innerHTML.trim() !== "") {
    renderizarCatalogoHistologia(disciplinaAtual);
  }

  const c2 = document.getElementById("histoSubCatalog");
  if (_topicoAbertoId && c2 && !c2.classList.contains("hidden")) {
    const topicoMod = getModuleById(_topicoAbertoId);
    if (!topicoMod) {
      voltarParaDisciplinaHome(_disciplinaAberta || "histologia");
      return;
    }

    const discKey = catalogData[_disciplinaAberta] ? _disciplinaAberta : "histologia";
    const moduloDinamico = obterModuloDisciplinaDinamico(discKey);
    const modulosConfirmados = isModulesLoaded();

    const lateralSlot = document.getElementById("histoLateralSlot");
    if (lateralSlot) {
      lateralSlot.innerHTML = gerarIndiceLateralInterno(moduloDinamico, topicoMod.id, true);
    }

    const mobileSlot = document.getElementById("histoMobilePillsSlot");
    if (mobileSlot) {
      mobileSlot.innerHTML = gerarBarraTopicosMobileInterno(moduloDinamico, topicoMod.id, discKey);
    }

    if (modulosConfirmados || topicoMod.fromFirestore) {
      const h1 = document.getElementById("tituloTopicoH1");
      if (h1) h1.textContent = topicoMod.title;
      const bcTopico = document.getElementById("breadcrumbTopico");
      if (bcTopico) bcTopico.textContent = topicoMod.title;
    }
    const bcDisc = document.getElementById("breadcrumbDisciplina");
    if (bcDisc) bcDisc.textContent = topicoMod.category || moduloDinamico.tituloDisciplina;

    const emptyTitle = document.getElementById("emptyStateTopicoTitulo");
    if (emptyTitle) {
      emptyTitle.textContent = `Espécimes para ${topicoMod.title} em fase de captura e catalogação.`;
    }

    document.querySelectorAll("#gridCatalogoLaminas [data-card-topic-label]").forEach((el) => {
      const slug = el.getAttribute("data-card-topic-label") || "";
      const discLabel = el.getAttribute("data-card-disc-label") || "Histologia";
      el.textContent = `${discLabel} · ${getModuleShortTitle(slug, slug || "Corte Histológico")}`;
    });

    const cardContainer = document.getElementById("cardResumoMorfologicoContainer");
    if (cardContainer) {
      if (modulosConfirmados) {
        const topicoAtualizado = {
          ...topicoMod,
          titulo: topicoMod.title,
          pontosChave: Array.isArray(topicoMod.summaryPoints)
            ? topicoMod.summaryPoints.map((p) => ({
                label: p.label || "Critério",
                desc: p.text || p.desc || ""
              }))
            : null
        };
        const moduloAtualizado = {
          ...moduloDinamico,
          bibliografia: topicoMod.bibliographicReference || moduloDinamico.bibliografia,
          bibliographicReference: topicoMod.bibliographicReference || moduloDinamico.bibliografia,
          tituloDisciplina: topicoMod.category || moduloDinamico.tituloDisciplina
        };
        cardContainer.innerHTML = gerarCardResumoMorfologico(topicoAtualizado, moduloAtualizado);
      } else {
        cardContainer.innerHTML = gerarSkeletonResumoMorfologico();
      }
    }

    atualizarBadgesContagemCatalogo();
  }
}

export function initModulesSync() {
  garantirSincronizacaoBadgesCatalogo();
  if (_modulesSyncInitialized) return;
  _modulesSyncInitialized = true;
  _unsubModulesCatalog = subscribeModules(() => {
    atualizarVisoesDinamicasModulos();
  });
}

/**
 * Renderiza o Nível 1 (#histoCatalog): Lista Vertical Numerada (Estilo Sumário de Livro)
 * @param {string} disciplina - Identificador da disciplina.
 */
function renderizarCatalogoHistologia(disciplina) {
  initModulesSync();
  disciplinaAtual = "histologia";

  const modulo = obterModuloDisciplinaDinamico("histologia");
  const c1 = document.getElementById("histoCatalog");
  const c2 = document.getElementById("histoSubCatalog");

  if (!c1) return;
  vincularDelegacaoTopicos(c1);

  if (c1) c1.classList.remove("hidden");
  if (c2) c2.classList.add("hidden");

  let htmlRows = "";
  let htmlSubmenu = "";

  if (modulo.topicos && modulo.topicos.length > 0) {
    modulo.topicos.forEach((topico, idx) => {
      const numFormatado = String(idx + 1).padStart(2, "0");
      const idSafe = escaparHTML(topico.id);
      const tituloSafe = escaparHTML(topico.titulo);
      const qtdLaminas = contarLaminasAtivasPorTopico(topico.id, "histologia");
      const pillLaminas = `<span data-topic-count-badge="${idSafe}" data-badge-mode="label" class="${qtdLaminas > 0 ? "hidden sm:inline-flex" : "hidden"} items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-teal-50 border border-teal-200/80 text-[11px] font-sans tabular-nums font-semibold text-teal-800 shrink-0"><span class="w-1.5 h-1.5 rounded-full bg-teal-600"></span>${qtdLaminas} ${qtdLaminas === 1 ? "lâmina" : "lâminas"}</span>`;
      htmlRows += `
        <div
          data-open-topic-id="${idSafe}"
          data-open-topic-disc="${escaparHTML(disciplinaAtual)}"
          class="px-4 sm:px-8 py-4 sm:py-5 hover:bg-teal-50/50 transition-all duration-150 cursor-pointer flex items-center justify-between gap-3 sm:gap-4 group">
          <div class="flex items-center gap-3 sm:gap-6 min-w-0">
            <span class="font-sans tabular-nums text-xs sm:text-sm font-semibold text-slate-400 group-hover:text-teal-800 transition-colors w-6 shrink-0 select-none">${numFormatado}</span>
            <span class="h-5 w-px bg-slate-200 group-hover:bg-teal-300 transition-colors shrink-0"></span>
            <h3 class="font-serif text-sm sm:text-lg text-slate-900 font-bold tracking-[-0.015em] leading-snug group-hover:text-teal-950 transition-colors">${tituloSafe}</h3>
          </div>
          <div class="flex items-center gap-2.5 shrink-0">
            ${pillLaminas}
            <span class="w-9 h-9 rounded-lg bg-slate-50 border border-slate-200/80 group-hover:border-teal-700 group-hover:bg-teal-700 flex items-center justify-center text-slate-400 group-hover:text-white shrink-0 transition-all group-hover:translate-x-0.5">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"/></svg>
            </span>
          </div>
        </div>
      `;

      htmlSubmenu += `
        <button type="button" data-open-topic-id="${idSafe}" data-open-topic-disc="${escaparHTML(disciplinaAtual)}" class="text-left text-slate-600 hover:text-teal-800 hover:bg-slate-100 text-xs font-medium py-1.5 px-3 rounded-lg transition-colors leading-snug break-words w-full">
          ${tituloSafe}
        </button>
      `;
    });
  } else {
    htmlRows = `
      <div class="py-16 px-6 flex flex-col items-center justify-center text-center">
        <h3 class="font-serif text-xl text-slate-900 font-semibold mb-2">${escaparHTML(modulo.tituloDisciplina)}</h3>
        <p class="text-slate-500 font-sans text-sm leading-relaxed max-w-md mb-6">
          Acervo em preparação.
        </p>
        <button type="button" onclick="window.App.navegarPara('pgHome')" class="px-5 py-2.5 rounded-xl bg-slate-900 text-white hover:bg-slate-800 font-sans text-xs font-semibold transition-colors cursor-pointer">
          Voltar ao Início
        </button>
      </div>
    `;
  }

  const submenuContainer = document.getElementById("sidebarSubmenu-histologia");
  if (submenuContainer) {
    vincularDelegacaoTopicos(submenuContainer);
    submenuContainer.innerHTML = htmlSubmenu;
    if (disciplinaAtual === "histologia") {
      submenuContainer.classList.remove("hidden");
      submenuContainer.classList.add("flex");
    }
  }

  c1.innerHTML = `
    <div class="w-full max-w-4xl mx-auto px-4 sm:px-6 pt-3 sm:pt-5 lg:pt-8 pb-16 sm:pb-20">
      <!-- BARRA HORIZONTAL DE DISCIPLINAS -->
      ${gerarBarraDisciplinasTopo()}

      <!-- CABEÇALHO DA DISCIPLINA -->
      <div class="mb-6 pb-5 border-b border-slate-200/90">
        <nav aria-label="Navegação estrutural" class="flex items-center gap-2 text-xs font-sans text-slate-400 mb-2 flex-wrap">
          <a href="#" onclick="window.App.navegarPara('pgHome'); return false;" class="text-slate-500 hover:text-teal-800 transition-colors no-underline">Início</a>
          <span class="text-slate-300 select-none">&rsaquo;</span>
          <span class="text-slate-900 font-semibold pointer-events-none">${escaparHTML(modulo.tituloDisciplina)}</span>
        </nav>
        <div class="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-2">
          <h2 class="text-2xl sm:text-4xl font-serif font-extrabold text-slate-900 tracking-[-0.02em]">${escaparHTML(modulo.tituloDisciplina)}</h2>
          <p class="text-xs text-slate-500 font-sans">
            <span class="text-slate-500 font-sans text-[11px] font-medium">Referência:</span> ${escaparHTML(modulo.bibliografia)}
          </p>
        </div>
      </div>

      <!-- LISTA VERTICAL NUMERADA (ESTILO SUMÁRIO DE LIVRO) -->
      <div class="palas-console-panel bg-white rounded-2xl border border-slate-200/90 shadow-[0_12px_36px_-12px_rgba(15,23,42,0.06)] divide-y divide-slate-200/80 overflow-hidden">
        ${htmlRows}
      </div>
    </div>
  `;
}

/**
 * Renderiza o Nível 2 (#histoSubCatalog): A Gaveta Teórico-Prática
 * @param {string} idTopico - Identificador do tópico selecionado.
 * @param {string} disciplina - Disciplina em escopo.
 * @param {boolean} skipHistory - Impede o pushState se a chamada vier de um evento popstate.
 */
export async function abrirTopico(idTopico, disciplina, skipHistory = false) {
  initModulesSync();
  const disc = "histologia";
  disciplinaAtual = disc;

  let topicoMod = getModuleById(idTopico);
  if (!topicoMod) {
    topicoMod = await fetchModuleById(idTopico);
  }
  if (!topicoMod) return;

  // Encerra listeners anteriores antes de montar a nova gaveta
  encerrarListenersCatalogo();

  _topicoAbertoId = topicoMod.id;
  _disciplinaAberta = topicoMod.disciplina || disc;

  const modulo = obterModuloDisciplinaDinamico(disc);
  const topico = {
    ...topicoMod,
    titulo: topicoMod.title,
    pontosChave: Array.isArray(topicoMod.summaryPoints)
      ? topicoMod.summaryPoints.map((p) => ({
          label: p.label || "Critério",
          desc: p.text || p.desc || ""
        }))
      : null
  };

  if (!skipHistory) {
    history.pushState({ frente: disc, nivel: 2, topico: topico.id }, "", `?frente=${disc}&topico=${encodeURIComponent(topico.id)}`);
  }

  // Rola suavemente para o topo absoluto da página e revela o container ANTES de notificar o state
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });

  const pgHome = document.getElementById("pgHome");
  const pgHistologia = document.getElementById("pgHistologia");
  if (pgHome) pgHome.classList.add("hidden");
  if (pgHistologia) {
    pgHistologia.classList.remove("hidden");
    pgHistologia.classList.remove("pt-14");
  }

  const c1 = document.getElementById("histoCatalog");
  const c2 = document.getElementById("histoSubCatalog");

  if (c1) c1.classList.add("hidden");
  if (c2) c2.classList.remove("hidden");

  // Garante que o header global e o espaçamento adequado sob ele permaneçam ativos
  const minimalHeader = document.getElementById("palasMinimalHeader");
  if (minimalHeader) minimalHeader.classList.remove("hidden");

  // Notifica o gerenciador de estado para sincronizar o cabeçalho e roteador
  setFrenteAtiva(disc);

  /**
   * Constrói o Card de Lâmina no formato de galeria acadêmica de espécimes
   */
  const gerarCardLaminaAcademico = (lamina) => {
    const disciplinaNome = lamina.disciplina || disciplinaAtual || "Histologia";
    const rawColor = String(lamina.coloracao || "").trim();
    const isPeleId = String(lamina.id || "") === "a3oRvXvJpMKAtU2RE85q";
    const coloracaoNome = !isGenericStain(rawColor)
      ? rawColor
      : (isPeleId ? "Hematoxilina e Eosina (H&E)" : "Coloração de Rotina");
    const nomeLamina = lamina.nome || lamina.title || "Peça Morfológica";
    const topicoKey = String(lamina.topico || "").toLowerCase().trim();
    const topicoNome = getModuleShortTitle(topicoKey, lamina.topico || "Corte Histológico");

    let badgeAumento = "40x";
    if (lamina.maxMagnification) {
      badgeAumento = `${lamina.maxMagnification}x`;
    } else if (coloracaoNome.toLowerCase().includes("100x")) {
      badgeAumento = "100x";
    } else if (coloracaoNome.toLowerCase().includes("40x")) {
      badgeAumento = "40x";
    } else if (coloracaoNome.toLowerCase().includes("20x")) {
      badgeAumento = "20x";
    } else if (coloracaoNome.toLowerCase().includes("10x")) {
      badgeAumento = "10x";
    }
    const corLower = String(coloracaoNome || "").toLowerCase();
    const tecnicaCurta = corLower.includes("desgaste")
      ? "Desgaste"
      : (corLower.includes("h&e") || corLower.includes("hematoxilina") ? "H&E" : "");
    const badgeSelo = tecnicaCurta ? `${tecnicaCurta} · ${badgeAumento}` : badgeAumento;

    const thumbSrc = derivePreviewImage(lamina.id, lamina);

    const slideIdStr = String(lamina.id || "");
    const slideUrl = `microscopio.html?id=${encodeURIComponent(slideIdStr)}`;

    return `
      <div data-open-slide-url="${escaparHTML(slideUrl)}" class="palas-card-tactile palas-card-interactive group bg-white border border-slate-200/90 rounded-2xl overflow-hidden flex flex-col justify-between cursor-pointer">
        <div>
          <div class="relative w-full aspect-[4/3] bg-slate-100 overflow-hidden border-b border-slate-200/70">
            <!-- Placeholder exibido quando a imagem falha -->
            <div class="thumb-placeholder absolute inset-0 flex-col items-center justify-center gap-1 hidden bg-slate-100">
              <svg class="w-8 h-8 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909M3.75 18h16.5M12 3v1.5M6.75 4.5l.75 1.3M17.25 4.5l-.75 1.3"/>
              </svg>
              <span class="text-xs text-slate-500 font-serif">Sem pré-visualização</span>
            </div>

            <img
              src="${escaparHTML(thumbSrc)}"
              alt="${escaparHTML(nomeLamina)}"
              class="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]"
              loading="lazy"
              onerror="this.style.display='none';var ph=this.parentElement.querySelector('.thumb-placeholder');if(ph){ph.classList.remove('hidden');ph.classList.add('flex');}"
            />
            <div class="pointer-events-none absolute inset-0 ring-1 ring-inset ring-slate-900/5"></div>

            <!-- Selo limpo de técnica e aumento -->
            <div class="absolute top-2.5 left-2.5">
              <span class="bg-white/95 backdrop-blur-md text-slate-800 border border-slate-200/90 text-[10.5px] font-sans tabular-nums font-semibold px-2.5 py-1 rounded-md shadow-sm">
                ${escaparHTML(badgeSelo)}
              </span>
            </div>
          </div>

          <!-- Título anatômico em destaque e coloração -->
          <div class="p-4 sm:p-5">
            <div class="flex items-center justify-between gap-2 text-[10.5px] font-sans tracking-[0.06em] mb-1.5">
              <span data-card-topic-label="${escaparHTML(topicoKey)}" data-card-disc-label="${escaparHTML(String(disciplinaNome))}" class="uppercase text-teal-700 font-semibold">${escaparHTML(String(disciplinaNome))} &middot; ${escaparHTML(String(topicoNome))}</span>
            </div>
            <h3 class="font-serif font-bold text-base sm:text-lg text-slate-900 group-hover:text-teal-900 transition-colors leading-snug mb-1.5">
              ${escaparHTML(nomeLamina)}
            </h3>
            <p class="text-xs text-slate-600 leading-relaxed font-sans">
              ${escaparHTML(coloracaoNome)}
            </p>
          </div>
        </div>

        <!-- Rodapé alinhado ao estilo da Home -->
        <div class="px-4 sm:px-5 pb-4 sm:pb-5 mt-auto">
          <a
            href="${escaparHTML(slideUrl)}"
            class="pt-3 border-t border-slate-100 w-full text-xs font-semibold text-teal-800 group-hover:text-teal-950 transition-colors flex items-center justify-between no-underline">
            <span>Abrir no microscópio</span>
            <span class="text-slate-400 group-hover:text-teal-800 group-hover:translate-x-0.5 transition-all">&rarr;</span>
          </a>
        </div>
      </div>
    `;
  };

  vincularDelegacaoTopicos(c2);

  const discKey = catalogData[disc] ? disc : "histologia";
  const moduloComRef = {
    ...modulo,
    bibliografia: topicoMod.bibliographicReference || modulo.bibliografia,
    bibliographicReference: topicoMod.bibliographicReference || modulo.bibliografia,
    tituloDisciplina: topicoMod.category || modulo.tituloDisciplina
  };
  const modulosConfirmados = isModulesLoaded();
  const tituloConfirmado = modulosConfirmados || Boolean(topicoMod.fromFirestore);
  const tituloRender = tituloConfirmado
    ? escaparHTML(topico.titulo)
    : `<span data-title-skeleton="true" class="inline-block h-7 w-56 rounded-lg bg-slate-200/80 animate-pulse align-middle"></span>`;
  const breadcrumbTopicoRender = tituloConfirmado ? escaparHTML(topico.titulo) : "Carregando...";
  const resumoRender = modulosConfirmados
    ? gerarCardResumoMorfologico(topico, moduloComRef)
    : gerarSkeletonResumoMorfologico();

  // Renderização 2 Colunas Limpas (Índice + Conteúdo) alinhada ao max-w-7xl
  c2.innerHTML = `
    <div class="w-full max-w-7xl mx-auto px-4 sm:px-6 pt-3 sm:pt-5 lg:pt-8 pb-16 grid grid-cols-1 lg:grid-cols-[250px_1fr] gap-6 lg:gap-10">
      ${gerarIndiceLateral(modulo, topico.id, true)}

      <div class="w-full min-w-0">
        <!-- SELETOR HORIZONTAL DE DISCIPLINAS & TÓPICOS (MOBILE & TABLET: lg:hidden) -->
        <div class="lg:hidden">
          ${gerarBarraDisciplinasTopo()}
          ${gerarBarraTopicosMobile(modulo, topico.id, discKey)}
        </div>

        <!-- MIGALHAS DE PÃO (BREADCRUMBS) -->
        <nav aria-label="Navegação estrutural" class="flex items-center gap-2 text-xs font-sans text-slate-500 mb-6 flex-wrap">
          <a href="#" onclick="window.App.goHome(); return false;" class="text-slate-500 hover:text-slate-900 transition-colors no-underline">Início</a>
          <span class="text-slate-300 select-none">&rsaquo;</span>
          <a href="#" onclick="window.App.voltarParaDisciplinaHome('${escaparHTML(discKey)}'); return false;" id="breadcrumbDisciplina" class="text-slate-500 hover:text-slate-900 transition-colors no-underline">${escaparHTML(moduloComRef.tituloDisciplina)}</a>
          <span class="text-slate-300 select-none">&rsaquo;</span>
          <span id="breadcrumbTopico" class="text-slate-900 font-medium pointer-events-none">${breadcrumbTopicoRender}</span>
        </nav>

        <!-- TÍTULO DO TÓPICO -->
        <h1 id="tituloTopicoH1" class="text-2xl lg:text-3xl font-serif font-extrabold text-slate-950 tracking-[-0.02em] mb-4">${tituloRender}</h1>

        <!-- CARD DE RESUMO MORFOLÓGICO DINÂMICO -->
        <div id="cardResumoMorfologicoContainer">
          ${resumoRender}
        </div>

        <!-- SEÇÃO DE LÂMINAS DE MICROSCOPIA ASSOCIADAS -->
        <div class="mt-8 mb-4">
          <h2 class="text-xl font-serif font-bold text-slate-900 tracking-tight mb-6">
            Lâminas de Microscopia Associadas
          </h2>
          <div id="gridCatalogoLaminas" class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5 sm:gap-6">
            <p class="text-sm text-slate-500 font-sans col-span-full">Aguardando lâminas...</p>
          </div>
        </div>

      </div>
    </div>
  `;

  // Listener em Tempo Real (onSnapshot) na coleção 'laminas' apenas com status == 'ativa'
  const renderEmptyState = (container) => {
    const tituloAtual = getModuleById(topico.id)?.title || topico.titulo;
    container.innerHTML = `
      <div class="col-span-full bg-white border border-dashed border-slate-200 rounded-2xl p-8 sm:p-10 text-center text-slate-500">
        <span class="text-xs font-sans text-slate-400 font-semibold block uppercase tracking-wider mb-1.5">Acervo em Digitalização</span>
        <h4 id="emptyStateTopicoTitulo" class="text-base sm:text-lg font-semibold text-slate-900 font-serif">Espécimes para ${escaparHTML(tituloAtual)} em fase de captura e catalogação.</h4>
        <p class="text-xs text-slate-500 font-sans mt-2 max-w-md mx-auto leading-relaxed">Novas lâminas de alta resolução para este módulo estão sendo preparadas pelo laboratório de microscopia digital.</p>
      </div>
    `;
  };

  // Exibe carregamento limpo enquanto o Firestore retorna apenas lâminas com status === 'ativa'
  const gridInicial = document.getElementById("gridCatalogoLaminas");
  if (gridInicial) {
    gridInicial.innerHTML = `
      <div class="col-span-full bg-white border border-slate-200/80 rounded-2xl p-6 text-center text-slate-500 text-xs font-sans">
        Carregando lâminas ativas do acervo...
      </div>
    `;
  }

  if (typeof db !== "undefined" && db) {
    window._currentTopicUnsubscribe = db.collection("laminas")
      .where("status", "==", "ativa")
      .onSnapshot((snapshot) => {
        const docsFirestore = [];
        const targetId = topico.id.toLowerCase().trim();
        const modAtual = getModuleById(topico.id);
        const targetTitulo = (modAtual?.title || topico.titulo || "").toLowerCase().trim();
        const targetDisc = discKey.toLowerCase();

        snapshot.forEach((doc) => {
          const data = doc.data() || {};
          if (String(data.status || "").toLowerCase().trim() !== "ativa") return;
          const topicoL = (data.topico || "").toLowerCase().trim();
          const discL = (data.disciplina || "").toLowerCase().trim();
          const discMatch = !discL || discL === targetDisc;

          if (discMatch && topicoL && (topicoL === targetId || topicoL === targetTitulo)) {
            docsFirestore.push({ ...data, id: doc.id });
          }
        });

        docsFirestore.sort((a, b) => String(a.nome || "").localeCompare(String(b.nome || ""), "pt-BR"));

        const containerGrid = document.getElementById("gridCatalogoLaminas");
        if (!containerGrid) return;

        if (docsFirestore.length === 0) {
          renderEmptyState(containerGrid);
          return;
        }

        containerGrid.innerHTML = docsFirestore.map(gerarCardLaminaAcademico).join("");
      }, (erroDeConsulta) => {
        console.error("Erro no listener onSnapshot ao buscar lâminas no Firestore:", erroDeConsulta);
        const containerGrid = document.getElementById("gridCatalogoLaminas");
        if (containerGrid) {
          renderEmptyState(containerGrid);
        }
      });
  } else {
    const containerGrid = document.getElementById("gridCatalogoLaminas");
    if (containerGrid) {
      renderEmptyState(containerGrid);
    }
  }
}

/**
 * Redireciona para o estúdio óptico completo em microscopio.html para a lâmina informada.
 * @param {string} idLamina - Identificador da lâmina.
 */
function abrirLamina(idLamina) {
  if (!idLamina) return;
  encerrarListenersCatalogo();
  window.location.href = `microscopio.html?id=${encodeURIComponent(String(idLamina))}`;
}

/**
 * Retorna ao nível especificado gerenciando a classe hidden.
 * @param {number} nivelDestino - 1 para Início com Accordion da Disciplina, 2 para Gaveta Teórica, 3 para Microscópio.
 */
function voltarNivel(nivelDestino) {
  const c1 = document.getElementById("histoCatalog");
  const c2 = document.getElementById("histoSubCatalog");

  if (!c2) return;

  const minimalHeader = document.getElementById("palasMinimalHeader");
  const pgHistologia = document.getElementById("pgHistologia");

  if (nivelDestino === 1) {
    voltarParaDisciplinaHome(disciplinaAtual);
  } else if (nivelDestino === 2) {
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    if (minimalHeader) minimalHeader.classList.remove("hidden");
    if (pgHistologia) pgHistologia.classList.remove("pt-14");
    if (c1) c1.classList.add("hidden");
    c2.classList.remove("hidden");
  }
}

function destacarCardEmBreve(disciplina) {
  const cardsWrap = document.getElementById("cardsOutrasDisciplinas");
  if (cardsWrap) {
    cardsWrap.scrollIntoView({ behavior: "smooth", block: "center" });
  } else {
    document.getElementById("secaoDisciplinas")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  const card = document.querySelector(`[data-disciplina-card="${disciplina}"]`);
  if (card) {
    card.classList.add("ring-2", "ring-teal-700/40", "shadow-md");
    setTimeout(() => {
      card.classList.remove("ring-2", "ring-teal-700/40", "shadow-md");
    }, 1500);
  }
}

/**
 * Alterna a exibição do accordion de Histologia na Home.
 * Para Patologia, Parasitologia e Microbiologia (sem tópicos), recolhe Histologia e destaca o card informativo.
 */
function toggleAccordionDisciplinas(disciplina = "histologia") {
  const containerHisto = document.getElementById("accordionContainerHistologia");
  const btnTxtHisto = document.getElementById("btnTxtHistologia");
  const arrowIconHisto = document.getElementById("arrowIconHistologia");

  if (["patologia", "parasitologia", "microbiologia"].includes(disciplina)) {
    if (containerHisto) containerHisto.classList.add("hidden");
    if (btnTxtHisto) btnTxtHisto.textContent = "Ver módulos";
    if (arrowIconHisto) arrowIconHisto.classList.remove("rotate-180");
    destacarCardEmBreve(disciplina);
    return;
  }

  if (!containerHisto) return;

  const isHidden = containerHisto.classList.contains("hidden");

  if (isHidden) {
    renderizarModulosHome();
    containerHisto.classList.remove("hidden");
    if (btnTxtHisto) btnTxtHisto.textContent = "Recolher";
    if (arrowIconHisto) arrowIconHisto.classList.add("rotate-180");
    setTimeout(() => {
      containerHisto.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, 60);
  } else {
    containerHisto.classList.add("hidden");
    if (btnTxtHisto) btnTxtHisto.textContent = "Ver módulos";
    if (arrowIconHisto) arrowIconHisto.classList.remove("rotate-180");
  }
}

function fecharAccordionOutras() {
  // Mantido como no-op por compatibilidade com chamadas externas legadas.
}

function abrirAccordionHero(disciplina = "histologia") {
  const secao = document.getElementById("secaoDisciplinas");
  const containerHisto = document.getElementById("accordionContainerHistologia");
  const btnTxtHisto = document.getElementById("btnTxtHistologia");
  const arrowIconHisto = document.getElementById("arrowIconHistologia");

  if (["patologia", "parasitologia", "microbiologia"].includes(disciplina)) {
    if (containerHisto) containerHisto.classList.add("hidden");
    if (btnTxtHisto) btnTxtHisto.textContent = "Ver módulos";
    if (arrowIconHisto) arrowIconHisto.classList.remove("rotate-180");
    destacarCardEmBreve(disciplina);
    return;
  }

  renderizarModulosHome();
  if (containerHisto) {
    containerHisto.classList.remove("hidden");
    if (btnTxtHisto) btnTxtHisto.textContent = "Recolher";
    if (arrowIconHisto) arrowIconHisto.classList.add("rotate-180");
  }

  if (secao) {
    secao.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

export function abrirDisciplinaHome(disciplina = "histologia", skipHistory = false) {
  const targetDisc = ["histologia", "patologia", "parasitologia", "microbiologia"].includes(disciplina)
    ? disciplina
    : "histologia";
  if (window.App && typeof window.App.goHome === "function") {
    window.App.goHome(skipHistory);
  }
  setTimeout(() => {
    abrirAccordionHero(targetDisc);
  }, 100);
}

export function voltarParaDisciplinaHome(disciplina = "histologia") {
  encerrarListenersCatalogo();
  abrirDisciplinaHome(disciplina || "histologia");
}

// Reativo: se frente mudar no state
subscribe((state) => {
  if (["histologia", "patologia", "parasitologia", "microbiologia"].includes(state.frenteAtiva)) {
    const c2 = document.getElementById("histoSubCatalog");
    const isTopicOpen = c2 && !c2.classList.contains("hidden");
    if (!isTopicOpen) {
      const urlParams = new URLSearchParams(window.location.search);
      const topicoParam = urlParams.get("topico");
      if (topicoParam) {
        abrirTopico(topicoParam, "histologia", true);
      }
    }
  }
});

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    if (typeof _unsubModulesCatalog === "function") {
      try {
        _unsubModulesCatalog();
      } catch (e) {}
      _unsubModulesCatalog = null;
      _modulesSyncInitialized = false;
    }
  });
}

// Expõe métodos ao namespace global window.App
window.App = {
  ...window.App,
  renderizarCatalogoHistologia,
  renderizarCatalogoDisciplina: renderizarCatalogoHistologia,
  abrirTopico,
  abrirLamina,
  voltarNivel,
  toggleAccordionDisciplinas,
  abrirAccordionHero,
  abrirDisciplinaHome,
  voltarParaDisciplinaHome,
  fecharAccordionOutras,
  encerrarListenersCatalogo,
  initModulesSync
};
