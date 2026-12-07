/**
 * ============================================================================
 * STORE REATIVO DE MÓDULOS E CAPÍTULOS CURRICULARES (SINGLE SOURCE OF TRUTH)
 * ============================================================================
 * Centraliza os capítulos base e os capítulos dinâmicos/renomeados do Cloud
 * Firestore (`collection("modulos")`), propagando qualquer alteração de título,
 * resumo morfológico ou criação/exclusão de capítulo em tempo real para todo o site.
 */
import { db } from "./firebase-config.js";
import { catalogData } from "./catalog-data.js?v=20261207v3";

export const DISCIPLINE_META = {
  histologia: {
    id: "histologia",
    label: "Histologia",
    groupLabel: "Histologia Básica & Especial",
    bibliografia: "Junqueira & Carneiro — Histologia Básica"
  },
  patologia: {
    id: "patologia",
    label: "Patologia",
    groupLabel: "Patologia Geral & Especial",
    bibliografia: "Robbins & Cotran — Bases Patológicas das Doenças"
  },
  parasitologia: {
    id: "parasitologia",
    label: "Parasitologia",
    groupLabel: "Parasitologia Médica",
    bibliografia: "Neves — Parasitologia Humana"
  },
  microbiologia: {
    id: "microbiologia",
    label: "Microbiologia",
    groupLabel: "Microbiologia Clínica",
    bibliografia: "Murray — Microbiologia Médica"
  }
};

export const DEFAULT_SUMMARY_POINTS = {
  osseo: [
    {
      label: "Definição",
      text: "Tecido conjuntivo especializado e mineralizado, principal constituinte do esqueleto adulto. Fornece suporte mecânico aos tecidos moles, alavanca para locomoção, proteção a órgãos vitais e atua como a principal reserva corporal de íons cálcio e fosfato."
    },
    {
      label: "Componentes da Matriz",
      text: "Matriz óssea calcificada composta por porção orgânica (cerca de 95% de colágeno tipo I associado a proteoglicanos e glicoproteínas como osteonectina e osteocalcina) e porção inorgânica (cristais de hidroxiapatita de fosfato de cálcio depositados ordenadamente sobre as fibrilas colágenas)."
    },
    {
      label: "Células Principais",
      text: "Osteoblastos (células jovens da superfície responsáveis pela síntese e mineralização do osteoide), osteócitos (células maduras residentes em lacunas, conectadas por canalículos para trocas metabólicas) e osteoclastos (células gigantes multinucleadas especializadas na reabsorção óssea enzimática)."
    },
    {
      label: "Subtipos e Classificação",
      text: "Ósseo Compacto (cortical densa sem cavidades visíveis, organizada em Sistemas de Havers ou ósteons concêntricos e canais vasculares de Volkmann) e Ósseo Esponjoso (rede tridimensional de trabéculas ósseas que delimitam cavidades intercomunicantes preenchidas por medula óssea hematopoiética ou adiposa)."
    }
  ],
  conjuntivo: [
    {
      label: "Definição",
      text: "Tecido de origem mesodérmica amplamente distribuído pelo organismo, responsável pela sustentação estrutural, conexão entre diferentes tecidos, preenchimento de espaços, isolamento de órgãos, via de trânsito vascular e defesa imunológica contra patógenos."
    },
    {
      label: "Componentes da Matriz",
      text: "Abundante matriz extracelular (MEC) constituída por Substância Fundamental Amorfa (gel aquoso viscoso rico em ácido hialurônico, glicosaminoglicanos sulfatados e proteoglicanos) e Fibras Estruturais (fibras colágenas tipo I e III de alta resistência à tração, fibras elásticas flexíveis e fibras reticulares de sustentação estromal)."
    },
    {
      label: "Células Principais",
      text: "Células residentes (fibroblastos ativamente secretores de matriz, fibrócitos fusiformes quiescentes, macrófagos fagocitários residentes e mastócitos granulosos ricos em histamina e heparina) e células transitórias de defesa (plasmócitos produtores de anticorpos, linfócitos, neutrófilos e eosinófilos)."
    },
    {
      label: "Subtipos e Classificação",
      text: "Conjuntivo Frouxo (distribuição equilibrada e delicada entre células, fibras finas e substância amorfa; altamente flexível e vascularizado, suporta epitélios e envolve vasos) e Conjuntivo Denso (predomínio expressivo de feixes espessos de colágeno tipo I; divide-se em Denso Não Modelado, com feixes entrelaçados na derme profunda e cápsulas de órgãos, e Denso Modelado, com feixes rigorosamente paralelos em tendões e ligamentos)."
    }
  ],
  epitelial: [
    {
      label: "Definição",
      text: "Tecido avascular composto por células contíguas intimamente unidas por complexos juncionais, com escassa substância intercelular. Recobre superfícies externas (pele), reveste cavidades corpóreas internas (mucosas e serosas) e forma o parênquima das glândulas secretoras."
    },
    {
      label: "Componentes da Matriz",
      text: "Praticamente ausente no espaço intercelular. O epitélio repousa invariavelmente sobre uma lâmina basal acelular (rede de colágeno tipo IV, laminina, entactina e perlecan) que o ancora ao conjuntivo subjacente e através da qual difusamente chegam gases e nutrientes."
    },
    {
      label: "Células Principais",
      text: "Células poliédricas com evidente polaridade morfológica e funcional: polo apical (voltado para a luz ou superfície, frequentemente dotado de microvilosidades ou cílios), polos laterais (unidos por zônulas de oclusão, zônulas de adesão e desmossomos) e polo basal (ancorado por hemidesmossomos)."
    },
    {
      label: "Subtipos e Classificação",
      text: "Epitélios de Revestimento (simples pavimentoso, simples cúbico, simples prismático, estratificado pavimentoso queratinizado ou não queratinizado, pseudoestratificado colunar ciliado e de transição/urotélio) e Epitélios Glandulares (exócrinos acinares, tubulares ou alveolares dotados de ductos; e endócrinos cordonais ou vesiculares desprovidos de ductos com secreção hematogênica)."
    }
  ],
  adiposo: [
    {
      label: "Definição",
      text: "Variedade especializada de tecido conjuntivo no qual predominam células adiposas (adipócitos). Constitui o principal reservatório energético do corpo na forma de triglicerídeos neutros, além de atuar no isolamento térmico, proteção mecânica e como órgão endócrino ativo (produtor de leptina e adipocinas)."
    },
    {
      label: "Componentes da Matriz",
      text: "Matriz escassa envolvida por uma delicada trama de fibras reticulares (colágeno tipo III) que contorna individualmente cada célula, acompanhada por uma densa malha de capilares contínuos que supre as elevadas demandas metabólicas de lipólise e lipogênese."
    },
    {
      label: "Células Principais",
      text: "Adipócitos uniloculares (células esféricas grandes com gota lipídica única que ocupa quase todo o citoplasma e desloca o núcleo para a periferia) e adipócitos multiloculares (células menores, poligonais, com núcleo central esférico e numerosas gotículas lipídicas associadas a mitocôndrias ricas em citocromos)."
    },
    {
      label: "Subtipos e Classificação",
      text: "Tecido Adiposo Unilocular / Branco (mais abundante, responsável pela estocagem de lipídios em adultos, modelagem corporal e secreção de adiponectina) e Tecido Adiposo Multilocular / Marrom (presente sobretudo no feto e recém-nascido, especializado na termogênese sem tremor via proteína desacopladora UCP-1 / termogenina)."
    }
  ],
  cartilaginoso: [
    {
      label: "Definição",
      text: "Forma especializada de tecido conjuntivo de suporte com consistência rígida e firme, dotada de notável elasticidade mecânica. É avascular, desprovido de vasos linfáticos e nervos, dependendo integralmente da difusão de nutrientes a partir do tecido conjuntivo vascularizado adjacente (pericôndrio)."
    },
    {
      label: "Componentes da Matriz",
      text: "Matriz extracelular altamente hidratada (cerca de 75% de água ligada a proteoglicanos com cadeias de condroitim-sulfato e queratam-sulfato associadas a ácido hialurônico / agrecano) entremeada por fibras de colágeno tipo II ou fibras elásticas que suportam forças intensas de compressão."
    },
    {
      label: "Células Principais",
      text: "Condroblastos (células basofílicas jovens da camada condrogênica do pericôndrio, com intensa atividade de secreção de matriz) e condrócitos (células arredondadas maduras alojadas em cavidades da matriz denominadas lacunas, isoladas ou dispostas em grupos isógenos coronários ou axiais)."
    },
    {
      label: "Subtipos e Classificação",
      text: "Cartilagem Hialina (mais comum, matriz vítrea com colágeno tipo II; fossas nasais, laringe, anéis traqueais e superfícies articulares), Cartilagem Elástica (semelhante à hialina, porém acrescida de densa rede de fibras elásticas; epiglote e pavilhão auditivo) e Fibrocartilagem (sem pericôndrio, com feixes densos de colágeno tipo I; discos intervertebrais, meniscos e sínfise púbica)."
    }
  ],
  muscular: [
    {
      label: "Definição",
      text: "Tecido composto por células alongadas de origem mesodérmica (fibras musculares ou miócitos) especializadas na contratilidade ativa e na geração de força de tração através da transformação de energia química (ATP) em movimento mecânico corporal ou visceral."
    },
    {
      label: "Componentes da Matriz",
      text: "Bainhas conjuntas organizadas em camadas concêntricas que transmitem a contração aos tendões e osso: Endomísio (fina lâmina de fibras reticulares contornando cada miócito individual), Perimísio (feixes colágenos que agrupam fascículos musculares) e Epimísio (cápsula externa de conjuntivo denso que recobre o músculo inteiro)."
    },
    {
      label: "Células Principais",
      text: "Miócitos cujo citoplasma (sarcoplasma) é preenchido longitudinalmente por miofilamentos finos de actina associada a troponina e tropomiosina, e filamentos grossos de miosina, regulados por ciclos intracelulares de liberação e recaptação de cálcio pelo retículo sarcoplasmático."
    },
    {
      label: "Subtipos e Classificação",
      text: "Estriado Esquelético (fibras cilíndricas muito longas, multinucleadas com núcleos estritamente periféricos; controle voluntário e contração rápida), Estriado Cardíaco (células ramificadas mononucleadas com núcleos centrais, unidas transversalmente por discos intercalares com desmossomos e junções comunicantes; contração involuntária e vigorosa) e Muscular Liso (células fusiformes uninucleadas centrais sem sarcômeros transversais; contração lenta, sustentada e involuntária em vísceras e vasos sanguíneos)."
    }
  ],
  nervoso: [
    {
      label: "Definição",
      text: "Tecido com altíssima especialização funcional voltado para a percepção de estímulos do meio externo e interno, integração e processamento de informações neurais e deflagração de impulsos elétricos para efetores musculares ou glandulares."
    },
    {
      label: "Componentes da Matriz",
      text: "Praticamente destituído de matriz extracelular conjuntiva clássica (salvo em meninges e bainhas periféricas); a sustentação física, isolamento elétrico e regulação iônica e nutricional são executados pelo neurópilo (trama interdigitada contínua de axônios, dendritos e processos citoplasmáticos da neuroglia)."
    },
    {
      label: "Células Principais",
      text: "Neurônios (unidades funcionais excitáveis formadas por corpo celular/soma rico em corpúsculos de Nissl, dendritos ramificados receptores de estímulos e um único axônio condutor de potenciais de ação) e Células da Glia (astrócitos de suporte e barreira hematoencefálica, oligodendrócitos mielinizantes centrais, micróglia de fagocitose imunológica e células ependimárias de revestimento ventricular)."
    },
    {
      label: "Subtipos e Classificação",
      text: "Sistema Nervoso Central / SNC (estruturado em Substância Cinzenta, onde residem os corpos neuronais, sinapses e neurópilo, e Substância Branca, formada por tratos de fibras axonais mielinizadas) e Sistema Nervoso Periférico / SNP (nervos periféricos revestidos por endoneuro, perineuro e epineuro, gânglios sensitivos e motores com células satélites, e células de Schwann mielinizantes)."
    }
  ],
  circulatorio: [
    {
      label: "Definição",
      text: "Circuito tubular fechado e contínuo responsável por impulsionar e conduzir sangue e linfa por todos os tecidos do corpo humano, viabilizando o transporte de gases respiratórios (oxigênio e gás carbônico), nutrientes, hormônios, mediadores químicos e elementos celulares de defesa."
    },
    {
      label: "Componentes da Matriz",
      text: "Lâmina basal subendotelial contínua ou descontínua associada a lâminas elásticas concêntricas (interna e externa) e estroma conjuntivo perivascular (túnica adventícia rica em colágeno tipo I, fibras elásticas, fibroblastos e vasa vasorum)."
    },
    {
      label: "Células Principais",
      text: "Células endoteliais poligonais pavimentosas (monocamada com permeabilidade seletiva que sintetiza óxido nítrico, endotelina, prostaciclina e expressa moléculas de adesão leucocitária), pericitos (células contráteis pericapilares com potencial regenerativo) e células musculares lisas da túnica média reguladoras do diâmetro luminal e resistência vascular periférica."
    },
    {
      label: "Subtipos e Classificação",
      text: "Artérias (elásticas de condução com paredes amortecedoras de pulso e musculares de distribuição), Microcirculação (arteríolas reguladoras de resistência pré-capilar; capilares contínuos sem fenestras, fenestrados com poros filtrantes e sinusoides de trajeto tortuoso com amplas fendas; e vênulas pós-capilares) e Veias (vasos de capacitância dotados de túnica adventícia espessa e válvulas intraluminais que impedem o refluxo centrífugo)."
    }
  ]
};

const _resumoPorId = new Map();
(catalogData?.histologia?.topicos || []).forEach((t) => {
  if (t && t.id && t.resumo) _resumoPorId.set(String(t.id).toLowerCase(), t.resumo);
});

const RAW_BASE_MODULES = [
  // Histologia
  { id: "epitelial", disciplina: "histologia", title: "Tecido Epitelial de Revestimento e Glandular", shortTitle: "Epitelial", order: 0 },
  { id: "conjuntivo", disciplina: "histologia", title: "Tecido Conjuntivo Propriamente Dito", shortTitle: "Conjuntivo", order: 1 },
  { id: "adiposo", disciplina: "histologia", title: "Tecido Adiposo Unilocular e Multilocular", shortTitle: "Adiposo", order: 2 },
  { id: "cartilaginoso", disciplina: "histologia", title: "Tecido Cartilaginoso Hialino, Elástico e Fibroso", shortTitle: "Cartilaginoso", order: 3 },
  { id: "osseo", disciplina: "histologia", title: "Tecido Ósseo", shortTitle: "Ósseo", order: 4 },
  { id: "nervoso", disciplina: "histologia", title: "Tecido Nervoso e Células da Neuroglia", shortTitle: "Nervoso", order: 5 },
  { id: "muscular", disciplina: "histologia", title: "Tecido Muscular Estriado Esquelético, Cardíaco e Liso", shortTitle: "Muscular", order: 6 },
  { id: "circulatorio", disciplina: "histologia", title: "Sistema Circulatório e Microvascularização", shortTitle: "Circulatório", order: 7 },
  // Patologia
  { id: "lesao_celular", disciplina: "patologia", title: "Lesão, Adaptação e Morte Celular (Necroses e Apoptose)", shortTitle: "Lesão Celular", order: 0 },
  { id: "inflamacao", disciplina: "patologia", title: "Inflamação Aguda e Crônica", shortTitle: "Inflamação", order: 1 },
  { id: "reparo_tecidual", disciplina: "patologia", title: "Reparo Tecidual, Regeneração e Cicatrização", shortTitle: "Reparo Tecidual", order: 2 },
  { id: "hemodinamicos", disciplina: "patologia", title: "Distúrbios Hemodinâmicos e Trombose", shortTitle: "Hemodinâmicos", order: 3 },
  { id: "neoplasias", disciplina: "patologia", title: "Neoplasias e Oncologia Patológica", shortTitle: "Neoplasias", order: 4 },
  // Parasitologia
  { id: "protozoologia", disciplina: "parasitologia", title: "Protozoologia (Trypanosoma, Leishmania e Plasmodium)", shortTitle: "Protozoologia", order: 0 },
  { id: "helmintologia", disciplina: "parasitologia", title: "Helmintologia (Nematódeos, Platyhelminthes e Trematódeos)", shortTitle: "Helmintologia", order: 1 },
  { id: "ectoparasitos", disciplina: "parasitologia", title: "Ectoparasitos e Artrópodes Vetores", shortTitle: "Ectoparasitos", order: 2 },
  // Microbiologia
  { id: "bacteriologia", disciplina: "microbiologia", title: "Bacteriologia Médica (Cocos Gram+ / Cocos Gram- / Bacilos)", shortTitle: "Bacteriologia", order: 0 },
  { id: "micobaterias", disciplina: "microbiologia", title: "Micobactérias e Bacilos Álcool-Ácido Resistentes (BAAR)", shortTitle: "Micobactérias", order: 1 },
  { id: "micologia", disciplina: "microbiologia", title: "Micologia Médica e Fungos Oportunistas", shortTitle: "Micologia", order: 2 },
  { id: "virologia", disciplina: "microbiologia", title: "Virologia e Efeitos Citopatogênicos em Tecido", shortTitle: "Virologia", order: 3 }
];

export const BASE_MODULES = RAW_BASE_MODULES.map((m) => ({
  ...m,
  resumo: _resumoPorId.get(m.id) || "",
  defaultSummaryPoints: DEFAULT_SUMMARY_POINTS[m.id] || null
}));

const BASE_MODULES_MAP = new Map(BASE_MODULES.map((m) => [m.id.toLowerCase(), m]));

const CACHE_KEY = "palas_modules_v1";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const INITIAL_LOAD_TIMEOUT_MS = 2500;

const _firestoreDocs = new Map();
let _modules = [];
let _isLoaded = false;
let _lastError = null;
let _unsubscribeSnapshot = null;
let _initialLoadTimer = null;
const _listeners = new Set();

function stripAccents(str) {
  return String(str || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function normalizeDisciplineSlug(raw, fallback = "histologia") {
  const clean = stripAccents(raw).trim().toLowerCase();
  if (!clean) return fallback;
  if (clean === "histologia" || clean.includes("histolog")) return "histologia";
  if (clean === "patologia" || clean.includes("patolog")) return "patologia";
  if (clean === "parasitologia" || clean.includes("parasit")) return "parasitologia";
  if (clean === "microbiologia" || clean.includes("microbio")) return "microbiologia";
  return Object.hasOwn(DISCIPLINE_META, clean) ? clean : fallback;
}

export function getDisciplineLabel(disc) {
  const key = normalizeDisciplineSlug(disc, "histologia");
  return DISCIPLINE_META[key]?.label || "Histologia";
}

export function getDisciplineDefaultBibliography(disc) {
  const key = normalizeDisciplineSlug(disc, "histologia");
  return DISCIPLINE_META[key]?.bibliografia || DISCIPLINE_META.histologia.bibliografia;
}

export function gerarSlugModulo(texto) {
  const clean = stripAccents(texto)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return clean.slice(0, 64).replace(/-+$/g, "");
}

export function isValidModuleId(id) {
  const s = String(id || "").trim();
  return /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(s);
}

export function isBaseModule(id) {
  const key = String(id || "").trim().toLowerCase();
  return BASE_MODULES_MAP.has(key);
}

function deriveShortTitle(title, base, explicitShort) {
  const explicit = String(explicitShort || "").trim();
  if (explicit) return explicit;
  const cleanTitle = String(title || "").trim();
  if (!cleanTitle) return base?.shortTitle || "";
  if (base && stripAccents(cleanTitle).toLowerCase() === stripAccents(base.title).toLowerCase()) {
    return base.shortTitle;
  }
  const tecidoMatch = cleanTitle.match(/^Tecido\s+([A-Za-zÀ-ÿ0-9-]+)$/i);
  if (tecidoMatch && tecidoMatch[1]) {
    return tecidoMatch[1];
  }
  return cleanTitle;
}

function sanitizeSummaryPoints(rawPoints) {
  if (!Array.isArray(rawPoints)) return null;
  return rawPoints
    .map((p) => ({
      label: String(p?.label || "").trim(),
      text: String(p?.text ?? p?.desc ?? "").trim()
    }))
    .filter((p) => p.label.length > 0 || p.text.length > 0);
}

export function normalizeFirestoreModuleDoc(docId, data) {
  const id = String(docId || "").trim();
  if (!isValidModuleId(id) || !data || typeof data !== "object") return null;
  if (typeof data.title !== "string" || !data.title.trim()) return null;

  const base = BASE_MODULES_MAP.get(id.toLowerCase()) || null;
  const rawDisc = typeof data.disciplina === "string" ? data.disciplina.trim().toLowerCase() : "";
  const disciplina = Object.hasOwn(DISCIPLINE_META, rawDisc)
    ? rawDisc
    : (base ? base.disciplina : normalizeDisciplineSlug(data.category, "histologia"));

  const title = data.title.trim();
  const category = String(data.category || getDisciplineLabel(disciplina)).trim() || getDisciplineLabel(disciplina);
  const bibliographicReference =
    String(data.bibliographicReference || getDisciplineDefaultBibliography(disciplina)).trim() ||
    getDisciplineDefaultBibliography(disciplina);

  const hasSummaryPoints = Array.isArray(data.summaryPoints);
  const summaryPoints = hasSummaryPoints ? sanitizeSummaryPoints(data.summaryPoints) : null;
  const parsedOrder = data.order != null ? Number(data.order) : NaN;
  const order = Number.isFinite(parsedOrder) ? parsedOrder : (base ? base.order : 1000);

  return {
    id,
    disciplina,
    title,
    shortTitle: deriveShortTitle(title, base, data.shortTitle),
    category,
    bibliographicReference,
    summaryPoints,
    hasSummaryPoints,
    defaultSummaryPoints: base?.defaultSummaryPoints || null,
    resumo: base?.resumo || "",
    order,
    custom: !base || Boolean(data.custom),
    fromFirestore: true,
    createdAtISO: typeof data.createdAtISO === "string" ? data.createdAtISO : "",
    updatedAtISO: typeof data.updatedAtISO === "string" ? data.updatedAtISO : ""
  };
}

function buildModuleFromBase(base) {
  return {
    id: base.id,
    disciplina: base.disciplina,
    title: base.title,
    shortTitle: base.shortTitle,
    category: getDisciplineLabel(base.disciplina),
    bibliographicReference: getDisciplineDefaultBibliography(base.disciplina),
    summaryPoints: null,
    hasSummaryPoints: false,
    defaultSummaryPoints: base.defaultSummaryPoints || null,
    resumo: base.resumo || "",
    order: base.order,
    custom: false,
    fromFirestore: false,
    createdAtISO: "",
    updatedAtISO: ""
  };
}

function sortModulesDeterministic(list) {
  return [...list].sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    if (a.createdAtISO && b.createdAtISO && a.createdAtISO !== b.createdAtISO) {
      return a.createdAtISO.localeCompare(b.createdAtISO);
    }
    const byTitle = a.title.localeCompare(b.title, "pt-BR");
    if (byTitle !== 0) return byTitle;
    return a.id.localeCompare(b.id);
  });
}

function rebuildModules() {
  const merged = [];
  const handled = new Set();

  for (const base of BASE_MODULES) {
    const key = base.id.toLowerCase();
    const override = _firestoreDocs.get(key);
    handled.add(key);
    if (override) {
      const normalized = normalizeFirestoreModuleDoc(override.id, override.data);
      if (normalized) {
        merged.push(normalized);
        continue;
      }
    }
    merged.push(buildModuleFromBase(base));
  }

  for (const [key, entry] of _firestoreDocs.entries()) {
    if (handled.has(key)) continue;
    const normalized = normalizeFirestoreModuleDoc(entry.id, entry.data);
    if (normalized) merged.push(normalized);
  }

  _modules = sortModulesDeterministic(merged);
}

function readCachedModules() {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage?.getItem(CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      parsed.v !== 1 ||
      Date.now() - Number(parsed.savedAt || 0) >= CACHE_TTL_MS ||
      !Array.isArray(parsed.docs)
    ) {
      return;
    }
    _firestoreDocs.clear();
    for (const row of parsed.docs) {
      if (!row || !row.id || !row.data) continue;
      if (normalizeFirestoreModuleDoc(row.id, row.data)) {
        _firestoreDocs.set(String(row.id).trim().toLowerCase(), {
          id: String(row.id).trim(),
          data: row.data
        });
      }
    }
  } catch (e) {}
}

function writeCachedModules() {
  if (typeof window === "undefined") return;
  try {
    if (!window.localStorage) return;
    if (_firestoreDocs.size === 0) {
      window.localStorage.removeItem(CACHE_KEY);
      return;
    }
    const docs = [];
    for (const entry of _firestoreDocs.values()) {
      docs.push({ id: entry.id, data: entry.data });
    }
    window.localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ v: 1, savedAt: Date.now(), docs })
    );
  } catch (e) {}
}

function notifyListeners() {
  const payload = {
    modules: _modules,
    loaded: _isLoaded,
    error: _lastError
  };
  _listeners.forEach((fn) => {
    try {
      fn(payload);
    } catch (err) {
      console.error("[ModulesStore] Erro ao notificar listener:", err);
    }
  });
}

function ensureModulesSubscription() {
  if (_unsubscribeSnapshot) return;
  if (typeof db === "undefined" || !db || typeof db.collection !== "function") {
    _isLoaded = true;
    return;
  }

  try {
    const col = db.collection("modulos");
    if (!col || typeof col.onSnapshot !== "function") {
      _isLoaded = true;
      return;
    }

    if (!_isLoaded && !_initialLoadTimer) {
      _initialLoadTimer = setTimeout(() => {
        _initialLoadTimer = null;
        if (!_isLoaded) {
          _isLoaded = true;
          notifyListeners();
        }
      }, INITIAL_LOAD_TIMEOUT_MS);
    }

    _unsubscribeSnapshot = col.onSnapshot(
      (snapshot) => {
        if (_initialLoadTimer) {
          clearTimeout(_initialLoadTimer);
          _initialLoadTimer = null;
        }
        _firestoreDocs.clear();
        const pushDoc = (doc) => {
          if (!doc) return;
          const rawData = typeof doc.data === "function" ? doc.data() : doc.data;
          const id = String(doc.id || rawData?.id || "").trim();
          if (normalizeFirestoreModuleDoc(id, rawData)) {
            _firestoreDocs.set(id.toLowerCase(), { id, data: rawData });
          }
        };

        if (snapshot && typeof snapshot.forEach === "function") {
          snapshot.forEach(pushDoc);
        } else if (snapshot && Array.isArray(snapshot.docs)) {
          snapshot.docs.forEach(pushDoc);
        } else if (Array.isArray(snapshot)) {
          snapshot.forEach(pushDoc);
        }

        rebuildModules();
        _isLoaded = true;
        _lastError = null;
        writeCachedModules();
        notifyListeners();
      },
      (err) => {
        if (_initialLoadTimer) {
          clearTimeout(_initialLoadTimer);
          _initialLoadTimer = null;
        }
        _lastError = err;
        _isLoaded = true;
        console.warn("[ModulesStore] Aviso no listener Firestore:", err);
        notifyListeners();
      }
    );
  } catch (err) {
    if (_initialLoadTimer) {
      clearTimeout(_initialLoadTimer);
      _initialLoadTimer = null;
    }
    _lastError = err;
    _isLoaded = true;
    console.warn("[ModulesStore] Falha ao iniciar listener Firestore:", err);
  }
}

export function isModulesLoaded() {
  return _isLoaded;
}

export function subscribeModules(listener) {
  ensureModulesSubscription();
  if (typeof listener === "function") {
    _listeners.add(listener);
    listener({
      modules: _modules,
      loaded: _isLoaded,
      error: _lastError
    });
  }
  return () => {
    _listeners.delete(listener);
  };
}

export function getAllModules() {
  ensureModulesSubscription();
  return _modules;
}

export function getModulesByDiscipline(disc = "histologia") {
  ensureModulesSubscription();
  const alvo = normalizeDisciplineSlug(disc, "histologia");
  return _modules.filter((m) => m.disciplina === alvo);
}

export function getModuleById(id) {
  ensureModulesSubscription();
  const key = String(id || "").trim().toLowerCase();
  if (!key) return null;
  return _modules.find((m) => m.id.toLowerCase() === key) || null;
}

export function getModuleTitle(id, fallback = "") {
  const mod = getModuleById(id);
  if (mod && mod.title) return mod.title;
  return fallback;
}

export function getModuleShortTitle(id, fallback = "") {
  const mod = getModuleById(id);
  if (mod && mod.shortTitle) return mod.shortTitle;
  return fallback;
}

export function getNextOrderForDiscipline(disc = "histologia") {
  const list = getModulesByDiscipline(disc);
  if (list.length === 0) return 0;
  let maxOrder = -1;
  for (const m of list) {
    if (Number.isFinite(m.order) && m.order < 1000 && m.order > maxOrder) {
      maxOrder = m.order;
    }
  }
  return maxOrder >= 0 ? maxOrder + 1 : list.length;
}

export function upsertLocalModule(id, data) {
  const cleanId = String(id || "").trim();
  if (!normalizeFirestoreModuleDoc(cleanId, data)) return null;
  _firestoreDocs.set(cleanId.toLowerCase(), { id: cleanId, data: { ...data, id: cleanId } });
  rebuildModules();
  writeCachedModules();
  notifyListeners();
  return getModuleById(cleanId);
}

export function removeLocalModule(id) {
  const key = String(id || "").trim().toLowerCase();
  if (!key) return;
  _firestoreDocs.delete(key);
  rebuildModules();
  writeCachedModules();
  notifyListeners();
}

export async function fetchModuleById(id) {
  const cleanId = String(id || "").trim();
  if (!cleanId) return null;
  const existing = getModuleById(cleanId);
  if (existing) return existing;

  if (typeof db !== "undefined" && db && typeof db.collection === "function") {
    try {
      const col = db.collection("modulos");
      if (col && typeof col.doc === "function") {
        const snap = await col.doc(cleanId).get();
        if (snap && snap.exists) {
          const rawData = typeof snap.data === "function" ? snap.data() : snap.data;
          if (normalizeFirestoreModuleDoc(snap.id || cleanId, rawData)) {
            return upsertLocalModule(snap.id || cleanId, rawData);
          }
        }
      }
    } catch (e) {
      console.warn("[ModulesStore] Aviso ao buscar módulo:", cleanId, e);
    }
  }
  return null;
}

readCachedModules();
rebuildModules();

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    if (_initialLoadTimer) {
      clearTimeout(_initialLoadTimer);
      _initialLoadTimer = null;
    }
    if (typeof _unsubscribeSnapshot === "function") {
      try {
        _unsubscribeSnapshot();
      } catch (e) {}
      _unsubscribeSnapshot = null;
    }
  });

  window.PalasModules = {
    subscribe: subscribeModules,
    isLoaded: isModulesLoaded,
    getAll: getAllModules,
    getByDiscipline: getModulesByDiscipline,
    getById: getModuleById,
    getTitle: getModuleTitle,
    getShortTitle: getModuleShortTitle
  };
}
