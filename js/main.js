/**
 * Roteador e Controlador Principal do Palas Atlas
 * Responsável por gerenciar a navegação, transições de tela e vinculação de estado.
 */
import { setFrenteAtiva, subscribe, getState } from "./state.js";
import { initGlobalSearch } from "./search-engine.js?v=20261207v3";
import { initHomeShowcase } from "./home-showcase.js?v=20261207v3";
import {
  abrirTopico,
  abrirDisciplinaHome,
  encerrarListenersCatalogo,
  initModulesSync
} from "./histology-catalog.js?v=20261207v3";

const _externalScriptPromises = new Map();
function loadExternalScript(src, integrity = "", isReady = null, timeoutMs = 6000) {
  if (typeof isReady === "function" && isReady()) return Promise.resolve();
  if (_externalScriptPromises.has(src)) return _externalScriptPromises.get(src);
  const promise = new Promise((resolve, reject) => {
    const existing = Array.from(document.scripts || []).find((s) => s.src === src);
    let targetEl = existing;
    let timer = null;
    let settled = false;
    let onLoad = null;
    let onError = null;
    let onWinLoad = null;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (targetEl && onLoad) targetEl.removeEventListener("load", onLoad);
      if (targetEl && onError) targetEl.removeEventListener("error", onError);
      if (onWinLoad) window.removeEventListener("load", onWinLoad);
    };

    const finish = (ok, err) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (ok) {
        if (targetEl) targetEl.dataset.loaded = "true";
        resolve();
      } else {
        _externalScriptPromises.delete(src);
        reject(err || new Error(`Falha ao carregar ${src}`));
      }
    };

    if (existing) {
      if (existing.dataset.loaded === "true" || (typeof isReady === "function" && isReady())) {
        finish(true);
        return;
      }
      if (document.readyState === "complete") {
        if (typeof isReady === "function" && isReady()) finish(true);
        else finish(false, new Error(`Falha ao carregar ${src}`));
        return;
      }
      onLoad = () => finish(true);
      onError = () => finish(false, new Error(`Falha ao carregar ${src}`));
      onWinLoad = () => {
        if (existing.dataset.loaded === "true" || (typeof isReady === "function" && isReady())) {
          finish(true);
        } else {
          finish(false, new Error(`Falha ao carregar ${src}`));
        }
      };
      existing.addEventListener("load", onLoad, { once: true });
      existing.addEventListener("error", onError, { once: true });
      window.addEventListener("load", onWinLoad, { once: true });
      timer = setTimeout(() => {
        if (typeof isReady === "function" && isReady()) finish(true);
        else finish(false, new Error(`Timeout ao carregar ${src}`));
      }, timeoutMs);
      return;
    }

    const script = document.createElement("script");
    targetEl = script;
    script.src = src;
    script.async = true;
    if (integrity) {
      script.integrity = integrity;
      script.crossOrigin = "anonymous";
    }
    onLoad = () => finish(true);
    onError = () => finish(false, new Error(`Falha ao carregar ${src}`));
    script.addEventListener("load", onLoad, { once: true });
    script.addEventListener("error", onError, { once: true });
    timer = setTimeout(() => {
      if (typeof isReady === "function" && isReady()) finish(true);
      else finish(false, new Error(`Timeout ao carregar ${src}`));
    }, timeoutMs);
    document.head.appendChild(script);
  });
  _externalScriptPromises.set(src, promise);
  return promise;
}

const OSD_SCRIPT_URL = "https://cdnjs.cloudflare.com/ajax/libs/openseadragon/4.1.0/openseadragon.min.js";
const OSD_SCRIPT_SRI = "sha384-4BsIv4BUV37POdA1NZ6UcVAsFk96MQXmFLog7pWs+JP+a8k2XjilfManEVdWDxTe";
const SCALEBAR_SCRIPT_URL = "https://cdn.jsdelivr.net/gh/usnistgov/OpenSeadragonScalebar@e30716c06939e1dbccaeba7472ba1b98a1f047da/openseadragon-scalebar.js";
const SCALEBAR_SCRIPT_SRI = "sha384-YYQLpFEducqCJ56VBYs7OkD3YHPPdvGqv/90pylgbWFd5FNnYfgVBXlHTRP0h3Ru";

let _openSeadragonPromise = null;
function garantirOpenSeadragon() {
  const hasOsd = () => typeof window !== "undefined" && typeof window.OpenSeadragon === "function";
  const hasScalebar = () => typeof window !== "undefined" && typeof window.OpenSeadragon?.Viewer?.prototype?.scalebar === "function";
  if (hasOsd() && hasScalebar()) {
    return Promise.resolve();
  }
  if (!_openSeadragonPromise) {
    _openSeadragonPromise = loadExternalScript(OSD_SCRIPT_URL, OSD_SCRIPT_SRI, hasOsd)
      .then(() =>
        loadExternalScript(SCALEBAR_SCRIPT_URL, SCALEBAR_SCRIPT_SRI, hasScalebar).catch(() => {})
      )
      .catch((err) => {
        _openSeadragonPromise = null;
        throw err;
      });
  }
  return _openSeadragonPromise;
}

// Lazy loading sob demanda do dashboard-engine para otimizar o bundle do aluno
let _dashboardEnginePromise = null;
function carregarDashboardEngine() {
  garantirOpenSeadragon().catch((err) => {
    console.warn("[Palas Atlas] OpenSeadragon indisponível:", err);
  });
  if (!_dashboardEnginePromise) {
    _dashboardEnginePromise = import("./dashboard-engine.js?v=20261207v4");
  }
  return _dashboardEnginePromise;
}

function toggleDashboard() {
  const currentState = getState();
  if (currentState && currentState.frenteAtiva === "dashboard") {
    goHome();
  } else {
    selecionarFrente("dashboard");
  }
}

// Cache dos nós do DOM
const elements = {
  pgHome: null,
  pgHistologia: null,
  pgDashboard: null,
  sideDrawer: null,
  drawerBackdrop: null
};

/**
 * Inicializa referências do DOM, vincula listeners estáticos e inscreve a reatividade.
 */
function init() {
  elements.pgHome = document.getElementById("pgHome");
  elements.pgHistologia = document.getElementById("pgHistologia");
  elements.pgDashboard = document.getElementById("pgDashboard");
  elements.sideDrawer = document.getElementById("sideDrawer");
  elements.drawerBackdrop = document.getElementById("drawerBackdrop");

  // Iniciar motor de busca, vitrines reativas e sincronização curricular da Home
  initGlobalSearch();
  initHomeShowcase();
  initModulesSync();

  if (elements.drawerBackdrop && elements.sideDrawer) {
    // Retira o menu lateral de dentro do pgHome (que pode estar oculto) e o insere no escopo global
    document.body.appendChild(elements.drawerBackdrop);
    document.body.appendChild(elements.sideDrawer);
    elements.drawerBackdrop.addEventListener("click", fecharMenuLateral);
  }

  // Listener global para fechamento do menu lateral e modal do guia de uso via tecla ESC
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" || event.key === "Esc") {
      fecharModalAjuda();
      fecharMenuLateral();
    }
  });

  // Listener de Scroll para Header Dinâmico
  const headerMin = document.getElementById("palasMinimalHeader");
  
  if (headerMin) {
    const handleDynamicNavbarScroll = () => {
      if (getState().frenteAtiva === "dashboard") return;
      const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
      if (scrollY > 16) {
        headerMin.classList.add("shadow-[0_8px_30px_-8px_rgba(15,23,42,0.10)]");
      } else {
        headerMin.classList.remove("shadow-[0_8px_30px_-8px_rgba(15,23,42,0.10)]");
      }
    };

    window.addEventListener("scroll", handleDynamicNavbarScroll, { passive: true });
    handleDynamicNavbarScroll();
  }

  const desktopNav = document.getElementById("desktopNavLinks");
  if (desktopNav) {
    desktopNav.addEventListener("click", (event) => {
      const link = event.target.closest('a[href^="#"]');
      if (!link) return;
      if (!getState().frenteAtiva) return; // na Home, comportamento nativo
      event.preventDefault();
      const targetId = link.getAttribute("href").slice(1);
      goHome();
      setTimeout(() => {
        document.getElementById(targetId)?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 80);
    });
  }

  // Inscreve a função de renderização no gerenciador reativo
  subscribe(renderView);

  // Verifica parâmetros de rota (Deep Linking)
  const urlParams = new URLSearchParams(window.location.search);
  let frenteParam = urlParams.get("frente");
  let topicoParam = urlParams.get("topico");
  if (frenteParam === "admin" || frenteParam === "cms") {
    frenteParam = "dashboard";
  }
  if (frenteParam && topicoParam) {
    const discTopico = frenteParam === "histologia" ? "histologia" : "histologia";
    abrirTopico(topicoParam, discTopico, true);
  } else if (frenteParam && ["histologia", "patologia", "parasitologia", "microbiologia"].includes(frenteParam)) {
    renderView(getState());
    abrirDisciplinaHome(frenteParam, true);
  } else if (frenteParam === "dashboard") {
    setFrenteAtiva("dashboard");
  } else {
    // Executa a renderização inicial baseada no estado nulo (Home)
    renderView(getState());
  }

  // Remove o splash screen — app pronto
  if (typeof window.__appReady === 'function') window.__appReady();
}

/**
 * Alterna a visibilidade dos containeres de acordo com o estado da aplicação.
 * @param {Object} state - Estado imutável atual da aplicação.
 */
function renderView(state) {
  // Controle de scroll global: força rolagem para o topo absoluto (0, 0) a cada transição de rota/frente
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });

  const allPages = [
    elements.pgHome,
    elements.pgHistologia,
    elements.pgDashboard
  ];

  // Oculta sistematicamente todos os contentores
  allPages.forEach((page) => {
    if (page && !page.classList.contains("hidden")) {
      page.classList.add("hidden");
    }
  });

  // Aplica o comportamento do Header Global de acordo com a página
  const headerMin = document.getElementById("palasMinimalHeader");
  const brandLogo = document.querySelector("#palasMinimalHeader brand-logo");
  const btnOpenDrawer = document.getElementById("btnOpenDrawer");
  const btnVoltarGlobal = document.getElementById("btnVoltarGlobal");
  const headerVoltarDivider = document.getElementById("headerVoltarDivider");
  
  const isHomePage = !state.frenteAtiva;
  const isDashboard = state.frenteAtiva === 'dashboard';

  const footerLight = document.getElementById("footer-light");

  if (isDashboard) {
    if (footerLight) footerLight.classList.add("hidden");
  } else {
    if (footerLight) footerLight.classList.remove("hidden");
  }

  const logoLink = document.getElementById("headerBrandLink");

  const mainContainer = document.getElementById("mainRouterContainer");
  if (mainContainer) {
    if (isDashboard || isHomePage) {
      mainContainer.className = "flex-1 w-full flex flex-col transition-all duration-300 pt-0";
    } else {
      mainContainer.className = "flex-1 w-full flex flex-col transition-all duration-300 pt-16 sm:pt-[70px]";
    }
  }

  if (isDashboard) {
    // CMS / PAINEL DO DESENVOLVEDOR: Oculta a navegação pública para dar lugar à barra superior exclusiva do CMS
    if (headerMin) {
      headerMin.classList.add("hidden");
    }
  } else if (isHomePage) {
    // HOME: Barra Superior Arquitetônica com Logo Grande (size="lg") à Esquerda e Glassmorphism
    if (headerMin) {
      headerMin.classList.remove("hidden");
      headerMin.className = "palas-header-glass sticky top-0 z-50 w-full backdrop-blur-md border-b border-slate-200/70 shadow-[0_4px_20px_-4px_rgba(15,23,42,0.05)] transition-all duration-300 pointer-events-auto";
    }
    if (brandLogo) {
      brandLogo.setAttribute("is-home", "true");
      brandLogo.setAttribute("theme", "light-bg");
      brandLogo.setAttribute("size", "lg");
    }
    if (logoLink) {
      logoLink.className = "group inline-flex items-center gap-2.5 py-1.5 px-1 transition-all duration-200 cursor-pointer select-none no-underline shrink-0";
    }
    if (btnOpenDrawer) btnOpenDrawer.className = "lg:hidden h-9 px-2.5 sm:px-3.5 rounded-xl bg-slate-100/90 hover:bg-slate-900 text-slate-700 hover:text-white border border-slate-200/90 hover:border-slate-900 flex items-center justify-center gap-2 active:scale-95 transition-all duration-200 cursor-pointer focus:outline-none shadow-2xs shrink-0";
    if (btnVoltarGlobal) {
      btnVoltarGlobal.classList.add("hidden");
      btnVoltarGlobal.classList.remove("flex");
    }
    if (headerVoltarDivider) {
      headerVoltarDivider.classList.add("hidden");
    }
  } else {
    // SUBPÁGINAS DO ACERVO: Barra Superior com Botão Voltar + Divisor + Logotipo agrupados à esquerda
    if (headerMin) {
      headerMin.classList.remove("hidden");
      headerMin.className = "palas-header-glass fixed top-0 left-0 right-0 z-50 w-full border-b border-slate-200/90 transition-all duration-300 pointer-events-auto shadow-xs";
    }
    if (brandLogo) {
      brandLogo.setAttribute("is-home", "false");
      brandLogo.setAttribute("theme", "light-bg");
      brandLogo.setAttribute("size", "sm");
    }
    if (logoLink) {
      logoLink.className = "group inline-flex items-center gap-2.5 py-1.5 px-1 transition-all duration-200 cursor-pointer select-none no-underline shrink-0";
    }
    if (btnOpenDrawer) btnOpenDrawer.className = "lg:hidden h-10 px-2.5 sm:px-3.5 rounded-xl bg-slate-100/90 hover:bg-slate-900 text-slate-700 hover:text-white border border-slate-200/90 hover:border-slate-900 flex items-center justify-center gap-2 active:scale-95 transition-all duration-200 cursor-pointer focus:outline-none shadow-2xs shrink-0";
    if (btnVoltarGlobal) {
      btnVoltarGlobal.className = "min-h-[44px] lg:min-h-[38px] text-slate-700 hover:text-slate-950 bg-slate-100/90 hover:bg-slate-200/70 border border-slate-200/90 rounded-xl transition-all text-xs font-sans font-semibold flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 cursor-pointer active:scale-95 shrink-0";
      btnVoltarGlobal.classList.remove("hidden");
      btnVoltarGlobal.classList.add("flex");
    }
    if (headerVoltarDivider) {
      headerVoltarDivider.classList.remove("hidden");
    }
  }

  // Garante que o menu lateral seja fechado em transições de tela
  fecharMenuLateral();
  
  // Encerra listeners e instâncias do CMS se não estiver no dashboard
  if (state.frenteAtiva !== "dashboard" && window.App && typeof window.App.encerrarPainelCms === "function") {
    window.App.encerrarPainelCms();
  }
  // Encerra listeners do catálogo quando na Home ou no Dashboard
  if ((!state.frenteAtiva || state.frenteAtiva === "dashboard") && window.App && typeof window.App.encerrarListenersCatalogo === "function") {
    window.App.encerrarListenersCatalogo();
  }

  // Renderização do Hub de Acesso (Home)
  if (!state.frenteAtiva) {
    if (elements.pgHome) elements.pgHome.classList.remove("hidden");
    return;
  }

  // Renderização das frentes ativas na Home
  if (["histologia", "patologia", "parasitologia", "microbiologia"].includes(state.frenteAtiva)) {
    if (elements.pgHistologia) elements.pgHistologia.classList.remove("hidden");
    const subCatalog = document.getElementById("histoSubCatalog");
    const isTopicOpen = subCatalog && !subCatalog.classList.contains("hidden");
    const urlParams = new URLSearchParams(window.location.search);
    const topicoParam = urlParams.get("topico");

    if (!isTopicOpen && !topicoParam) {
      if (window.App && typeof window.App.voltarParaDisciplinaHome === "function") {
        window.App.voltarParaDisciplinaHome(state.frenteAtiva);
      }
    }
  } else if (state.frenteAtiva === "dashboard") {
    if (elements.pgDashboard) elements.pgDashboard.classList.remove("hidden");
    carregarDashboardEngine().then(() => {
      if (window.App && typeof window.App.inicializarPainelCms === "function") {
        window.App.inicializarPainelCms();
      }
    }).catch(err => {
      console.error("[Palas Atlas] Falha ao carregar dashboard-engine.js sob demanda:", err);
    });
  }
}


/**
 * Aciona o seletor de frentes no store reativo com suporte a History API.
 * Para Histologia expande os módulos na Home; para as demais destaca o card correspondente.
 * @param {string} frente - Identificador ('histologia', 'patologia', 'parasitologia', 'microbiologia').
 * @param {boolean} skipHistory - Impede o pushState se a chamada vier de um evento popstate.
 */
function selecionarFrente(frente, skipHistory = false) {
  if (["histologia", "patologia", "parasitologia", "microbiologia"].includes(frente)) {
    if (window.App && typeof window.App.abrirDisciplinaHome === "function") {
      window.App.abrirDisciplinaHome(frente);
      return;
    }
  }

  if (!skipHistory) {
    history.pushState({ frente: frente }, "", `?frente=${frente}`);
  }
  
  setFrenteAtiva(frente);
}

/**
 * Reseta a disciplina ativa, retornando ao Hub Inicial.
 */
function goHome(skipHistory = false) {
  if (window.App && typeof window.App.encerrarListenersCatalogo === "function") {
    window.App.encerrarListenersCatalogo();
  }
  if (!skipHistory) {
    history.pushState({ frente: null }, "", window.location.pathname);
  }
  setFrenteAtiva(null);
}

// A escuta de popstate completa está localizada na seção de utilitários globais do histórico.

/**
 * Abre o menu lateral (Drawer) e exibe o fundo escurecido com transição suave.
 */
function abrirMenuLateral() {
  const drawer = document.getElementById("sideDrawer");
  const backdrop = document.getElementById("drawerBackdrop");
  if (drawer) {
    // Remove o hidden para inserir no DOM
    drawer.classList.remove("hidden");
    // Força um reflow para o navegador registrar a renderização antes da transição
    void drawer.offsetWidth;
    
    // Dispara a transição Tailwind real
    drawer.classList.remove("translate-x-full");
    drawer.classList.add("translate-x-0");
    
    // Limpa os inlines injetados anteriormente
    drawer.style.position = "";
    drawer.style.top = "";
    drawer.style.right = "";
    drawer.style.height = "";
    drawer.style.margin = "";
    drawer.style.transform = "";
  }
  if (backdrop) {
    backdrop.classList.remove("hidden");
    backdrop.style.display = "";
    backdrop.style.opacity = "";
  }
}

/**
 * Fecha o menu lateral (Drawer) e oculta o fundo escurecido.
 */
function fecharMenuLateral() {
  const drawer = document.getElementById("sideDrawer");
  const backdrop = document.getElementById("drawerBackdrop");
  if (drawer) {
    drawer.classList.remove("translate-x-0");
    drawer.classList.add("translate-x-full");
    // Aguarda o fim da animação de 300ms antes de esconder do DOM
    setTimeout(() => {
      if (drawer.classList.contains("translate-x-full")) {
        drawer.classList.add("hidden");
      }
    }, 300);
  }
  if (backdrop) {
    backdrop.classList.add("hidden");
  }
}

/**
 * Direciona para o guia integrado na Home ("Como usar o Palas Atlas").
 */
function abrirModalAjuda() {
  const modal = document.getElementById("helpModal");
  if (modal && !modal.classList.contains("hidden")) {
    modal.classList.add("hidden");
  }
  const pgHome = document.getElementById("pgHome");
  if (pgHome && pgHome.classList.contains("hidden")) {
    goHome();
    setTimeout(() => {
      document.getElementById("secaoComoUsar")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 120);
  } else {
    document.getElementById("secaoComoUsar")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

/**
 * Fecha o modal interativo "Como Usar o Site" (Guia de Uso).
 */
function fecharModalAjuda() {
  const modal = document.getElementById("helpModal");
  if (modal && !modal.classList.contains("hidden")) {
    modal.classList.add("hidden");
  }
}

/**
 * Utilitário global para transição rápida de rotas a partir do botão 'Voltar ao Início' e links.
 * @param {string} destino - Identificador de tela, como 'pgHome'.
 */
function navegarPara(destino) {
  if (destino === "pgHome" || !destino) {
    selecionarFrente(null);
  } else if (typeof destino === "string" && destino.startsWith("pg")) {
    const frente = destino.replace("pg", "").toLowerCase();
    selecionarFrente(frente);
  }
}

/**
 * Utilitário global para retorno de rotas utilizando o histórico do navegador.
 */
function voltarGlobal() {
  const subCatalog = document.getElementById("histoSubCatalog");
  const isTopicOpen = subCatalog && !subCatalog.classList.contains("hidden");
  if (isTopicOpen && window.App && typeof window.App.voltarParaDisciplinaHome === "function") {
    const estado = typeof getState === "function" ? getState() : null;
    window.App.voltarParaDisciplinaHome(estado && estado.frenteAtiva ? estado.frenteAtiva : "histologia");
    return;
  }
  if (window.history.length > 1) {
    history.back();
  } else {
    goHome();
  }
}

// Escuta ativa do botão Voltar/Avançar Nativo do Navegador
window.addEventListener("popstate", (event) => {
  if (event.state) {
    if (event.state.nivel === 3 && window.App.abrirLamina) {
      window.App.abrirLamina(event.state.lamina, true);
    } else if (event.state.nivel === 2 && window.App.abrirTopico) {
      window.App.abrirTopico(event.state.topico, event.state.frente, true);
    } else if (event.state.frente) {
      goHome(true);
      if (window.App && typeof window.App.abrirDisciplinaHome === "function") {
        window.App.abrirDisciplinaHome(event.state.frente);
      }
    } else {
      goHome(true);
    }
  } else {
    const urlParams = new URLSearchParams(window.location.search);
    const frente = urlParams.get("frente");
    const topico = urlParams.get("topico");
    if (frente && topico && window.App && typeof window.App.abrirTopico === "function") {
      window.App.abrirTopico(topico, frente, true);
    } else if (frente) {
      goHome(true);
      if (window.App && typeof window.App.abrirDisciplinaHome === "function") {
        window.App.abrirDisciplinaHome(frente);
      }
    } else {
      goHome(true);
    }
  }
});

// Navegação suave entre âncoras da página inicial a partir de qualquer subpágina
document.addEventListener("click", (e) => {
  const link = e.target.closest('a[href^="#"]');
  if (!link) return;
  const href = link.getAttribute("href");
  if (!href || href === "#") return;

  const pgHome = document.getElementById("pgHome");
  if (pgHome && pgHome.classList.contains("hidden")) {
    e.preventDefault();
    goHome();
    setTimeout(() => {
      const target = document.querySelector(href);
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }, 120);
  }
});

// Exposição controlada para o objeto global da janela (acessível pelo HTML e outros módulos)
window.App = window.App || {};
Object.assign(window.App, {
  selecionarFrente,
  goHome,
  toggleDashboard,
  abrirMenuLateral,
  fecharMenuLateral,
  abrirModalAjuda,
  fecharModalAjuda,
  navegarPara,
  voltarGlobal,
  garantirOpenSeadragon
});
window.toggleDashboard = toggleDashboard;

window.navegarPara = navegarPara;

// Ponto de entrada único do roteador SPA
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
