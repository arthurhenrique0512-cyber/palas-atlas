/**
 * ============================================================================
 * STORE REATIVO DE LÂMINAS ATIVAS DO CLOUD FIRESTORE (SINGLE SOURCE OF TRUTH)
 * ============================================================================
 * Garante que apenas documentos com status === "ativa" sejam exibidos no site
 * público (Hero, Vitrine, Busca, Catálogo de Tópicos e Microscópio).
 *
 * `KNOWN_SLIDE_HINTS` é usado EXCLUSIVAMENTE para enriquecer metadados ausentes
 * (como coloração genérica "Outra" ou thumbnail DZI) de lâminas já confirmadas
 * como ativas no Firestore — jamais como catálogo paralelo de fallback.
 */
import { captureImagePath, normalizeImagePath, arquivoDaPrevia, imagemDoDocumento } from "./slide-capture.js?v=20261207";
import { db } from "./firebase-config.js";
import { subscribeModules, getModuleById } from "./modules-store.js?v=20261207v2";

const KNOWN_SLIDE_HINTS = {
  '96ZYqoM2SV8p4fB2QgeM': {
    stain: "Desgaste",
    maxMag: 40,
    previewImage: "assets/histologia/osso_maduro_desgaste_ct-preview.jpg"
  },
  cw3XGCgUwN71XdlwkUe5: {
    stain: "Desgaste",
    maxMag: 40,
    previewImage: "assets/histologia/osso_maduro_desgaste_ct_3.0-preview.jpg",
    subtitulo: "Ósteons, canalículos e linhas cimentantes em 40x."
  },
  FFGk5d9kOAct5HIDdjQ7: {
    stain: "Desgaste",
    maxMag: 10,
    previewImage: "assets/histologia/osso_maduro_desgaste_ct_2.0-preview.jpg",
    subtitulo: "Visão panorâmica do tecido ósseo compacto cortical."
  },
  a3oRvXvJpMKAtU2RE85q: {
    stain: "H&E",
    maxMag: 40,
    previewImage: "assets/histologia/lamina-real1-preview.jpg",
    subtitulo: "Epiderme estratificada queratinizada e derme papilar."
  }
};

export const TOPIC_LABELS = {
  epitelial: "Tecido Epitelial",
  conjuntivo: "Tecido Conjuntivo",
  adiposo: "Tecido Adiposo",
  cartilaginoso: "Tecido Cartilaginoso",
  osseo: "Tecido Ósseo",
  nervoso: "Tecido Nervoso",
  muscular: "Tecido Muscular",
  circulatorio: "Sistema Circulatório"
};

export const TOPIC_SHORT_LABELS = {
  epitelial: "Epitelial",
  conjuntivo: "Conjuntivo",
  adiposo: "Adiposo",
  cartilaginoso: "Cartilaginoso",
  osseo: "Ósseo",
  nervoso: "Nervoso",
  muscular: "Muscular",
  circulatorio: "Circulatório"
};

const DISCIPLINA_LABELS = {
  histologia: "Histologia",
  patologia: "Patologia",
  parasitologia: "Parasitologia",
  microbiologia: "Microbiologia"
};

const ORDEM_PRIORITARIA = [
  "cw3XGCgUwN71XdlwkUe5",
  "a3oRvXvJpMKAtU2RE85q",
  "FFGk5d9kOAct5HIDdjQ7"
];

const CACHE_KEY = "palas_home_slides_v1";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const PUBLIC_CACHE_FIELDS = [
  "status",
  "nome",
  "disciplina",
  "topico",
  "coloracao",
  "maxMagnification",
  "maxMag",
  "subtitulo",
  "acessos",
  "imagemUrl",
  "dziUrl",
  "imageUrl",
  "caminhoImagemBase",
  "thumbnailUrl",
  "previewImage",
  "imagemCapa",
  "capaUrl"
];

let _activeSlides = [];
let _isLoaded = false;
let _firestoreConfirmed = false;
let _earlyAttached = false;
let _lastError = null;
let _unsubscribeSnapshot = null;
let _unsubscribeModules = null;
const _listeners = new Set();

function pickPublicFields(raw = {}) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const key of PUBLIC_CACHE_FIELDS) {
    if (Object.hasOwn(raw, key) && raw[key] !== undefined) {
      out[key] = raw[key];
    }
  }
  return out;
}

function readCachedSlides() {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage?.getItem(CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      parsed.v !== 1 ||
      Date.now() - Number(parsed.savedAt || 0) >= CACHE_TTL_MS ||
      !Array.isArray(parsed.items)
    ) {
      return [];
    }
    const next = [];
    for (const item of parsed.items) {
      if (!item || !item.id || !item.data) continue;
      const normalized = normalizeActiveSlide(item.id, item.data);
      if (normalized) next.push(normalized);
    }
    return sortSlidesDeterministic(next);
  } catch (e) {
    return [];
  }
}

function writeCachedSlides(slides) {
  if (typeof window === "undefined") return;
  try {
    if (!window.localStorage) return;
    if (!Array.isArray(slides) || slides.length === 0) {
      window.localStorage.removeItem(CACHE_KEY);
      return;
    }
    const payload = {
      v: 1,
      savedAt: Date.now(),
      items: slides.map((s) => ({
        id: s.id,
        thumbnailUrl: s.thumbnailUrl,
        data: pickPublicFields(s.raw)
      }))
    };
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
  } catch (e) {}
}

export function isGenericStain(val) {
  const clean = String(val || "").trim().toLowerCase();
  return !clean || [
    "outra",
    "outro",
    "outras",
    "geral",
    "campo microscópico",
    "campo microscopico"
  ].includes(clean);
}

function sanitizePreviewUrl(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return "";
  const lower = s.toLowerCase();
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("data:") ||
    lower.startsWith("vbscript:") ||
    lower.startsWith("//")
  ) {
    return "";
  }
  return s.replace(/^\/(?!\/)/, "");
}

export function derivePreviewImage(id, data = {}) {
  const source = sanitizePreviewUrl(captureImagePath(data));
  const legacy = normalizeImagePath(data.dziUrl);
  const oldPreview = legacy && legacy !== source ? legacy.replace(/\.dzi(?:[?#].*)?$/i, '-preview.jpg') : '';
  const seedPreview = KNOWN_SLIDE_HINTS[id]?.previewImage;
  const expected = source.replace(/\.dzi(?:[?#].*)?$/i, '-preview.jpg');
  for (const value of [data.thumbnailUrl, data.previewImage, data.imagemCapa, data.capaUrl]) {
    const url = sanitizePreviewUrl(value);
    if (!url || /\.dzi(?:[?#]|$)/i.test(url)) continue;
    const normalized = normalizeImagePath(url);
    const filename = arquivoDaPrevia(normalized);
    if (filename !== arquivoDaPrevia(expected) &&
        (filename === arquivoDaPrevia(oldPreview) || (source && filename === arquivoDaPrevia(seedPreview)))) continue;
    return imagemDoDocumento(normalized, id);
  }
  return imagemDoDocumento(expected || seedPreview || '', id);
}

function formatStainLabel(rawColoracao, maxMag, hint) {
  let base = String(rawColoracao || "").trim();
  if (isGenericStain(base)) {
    base = hint?.stain || "";
  }
  if (!base) {
    return `${maxMag}x`;
  }
  if (/\b\d+x\b/i.test(base)) {
    return base;
  }
  return `${base} · ${maxMag}x`;
}

export function normalizeActiveSlide(id, data) {
  if (!data || data.status !== "ativa") {
    return null;
  }
  const cleanId = String(id || "").trim();
  const nome = String(data.nome || "").trim();
  if (!cleanId || !nome) return null;

  const hint = KNOWN_SLIDE_HINTS[cleanId];
  const disciplina = String(data.disciplina || "histologia").trim().toLowerCase() || "histologia";
  const topico = String(data.topico || "").trim().toLowerCase();
  const maxMag = Number(data.maxMagnification || data.maxMag || hint?.maxMag) || 40;
  const coloracaoClean = !isGenericStain(data.coloracao)
    ? String(data.coloracao).trim()
    : (hint?.stain || "Coloração histológica");
  const stainBadge = formatStainLabel(data.coloracao, maxMag, hint);
  const subtitulo = String(data.subtitulo || hint?.subtitulo || "Preparação histológica digitalizada.").trim();

  const mod = topico ? getModuleById(topico) : null;
  const topicoLabel = (mod?.fromFirestore && mod.title)
    ? mod.title
    : (TOPIC_LABELS[topico] || mod?.title || (topico ? topico.charAt(0).toUpperCase() + topico.slice(1) : "Histologia"));
  const topicoShort = (mod?.fromFirestore && mod.shortTitle)
    ? mod.shortTitle
    : (TOPIC_SHORT_LABELS[topico] || mod?.shortTitle || (topico ? topico.charAt(0).toUpperCase() + topico.slice(1) : "Geral"));

  return {
    id: cleanId,
    nome,
    disciplina,
    disciplinaLabel: DISCIPLINA_LABELS[disciplina] || (disciplina.charAt(0).toUpperCase() + disciplina.slice(1)),
    topico,
    topicoLabel,
    topicoShort,
    coloracao: coloracaoClean,
    stainBadge,
    maxMagnification: maxMag,
    subtitulo,
    thumbnailUrl: derivePreviewImage(cleanId, data),
    link: `microscopio.html?id=${encodeURIComponent(cleanId)}`,
    raw: data
  };
}

function sortSlidesDeterministic(list) {
  return [...list].sort((a, b) => {
    const ia = ORDEM_PRIORITARIA.indexOf(a.id);
    const ib = ORDEM_PRIORITARIA.indexOf(b.id);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    const byName = a.nome.localeCompare(b.nome, "pt-BR");
    if (byName !== 0) return byName;
    return a.id.localeCompare(b.id);
  });
}

function notifyListeners() {
  const payload = {
    slides: _activeSlides,
    loaded: _isLoaded,
    error: _lastError
  };
  _listeners.forEach((fn) => {
    try {
      fn(payload);
    } catch (err) {
      console.error("[ActiveSlidesStore] Erro ao notificar listener:", err);
    }
  });
}

function attachEarlySlidesBootstrap() {
  if (_earlyAttached || typeof window === "undefined") return;
  const earlyPromise = window.__palasEarlySlidesPromise;
  if (!earlyPromise || typeof earlyPromise.then !== "function") return;
  _earlyAttached = true;
  earlyPromise
    .then((payload) => {
      if (_firestoreConfirmed || !payload || !Array.isArray(payload.slides)) return;
      const next = [];
      for (const row of payload.slides) {
        if (!row || !row.id || !row.data) continue;
        const normalized = normalizeActiveSlide(row.id, row.data);
        if (normalized) next.push(normalized);
      }
      if (next.length === 0) return;
      _activeSlides = sortSlidesDeterministic(next);
      writeCachedSlides(_activeSlides);
      notifyListeners();
    })
    .catch(() => {});
}

function ensureModulesSyncForSlides() {
  if (_unsubscribeModules) return;
  _unsubscribeModules = subscribeModules(() => {
    if (!_activeSlides.length) return;
    let changed = false;
    const next = _activeSlides.map((slide) => {
      const updated = normalizeActiveSlide(slide.id, slide.raw);
      if (!updated) return slide;
      if (updated.topicoLabel !== slide.topicoLabel || updated.topicoShort !== slide.topicoShort) {
        changed = true;
      }
      return updated;
    });
    if (changed) {
      _activeSlides = next;
      notifyListeners();
    }
  });
}

function ensureFirestoreSubscription() {
  attachEarlySlidesBootstrap();
  ensureModulesSyncForSlides();
  if (_unsubscribeSnapshot) return;
  if (typeof db === "undefined" || !db) {
    _isLoaded = true;
    _lastError = new Error("Firestore indisponível");
    notifyListeners();
    return;
  }

  try {
    _unsubscribeSnapshot = db
      .collection("laminas")
      .where("status", "==", "ativa")
      .onSnapshot(
        (snapshot) => {
          const next = [];
          snapshot.forEach((doc) => {
            const normalized = normalizeActiveSlide(doc.id, doc.data());
            if (normalized) next.push(normalized);
          });
          _activeSlides = sortSlidesDeterministic(next);
          _firestoreConfirmed = true;
          _isLoaded = true;
          _lastError = null;
          writeCachedSlides(_activeSlides);
          notifyListeners();
        },
        (err) => {
          _lastError = err;
          _isLoaded = true;
          console.warn("[ActiveSlidesStore] Erro no listener Firestore:", err);
          notifyListeners();
        }
      );
  } catch (err) {
    _lastError = err;
    _isLoaded = true;
    console.warn("[ActiveSlidesStore] Falha ao iniciar listener Firestore:", err);
    notifyListeners();
  }
}

export function subscribeActiveSlides(listener) {
  ensureFirestoreSubscription();
  if (typeof listener === "function") {
    _listeners.add(listener);
    listener({
      slides: _activeSlides,
      loaded: _isLoaded,
      error: _lastError
    });
  }
  return () => {
    _listeners.delete(listener);
  };
}

export function getActiveSlides() {
  ensureFirestoreSubscription();
  return _activeSlides;
}

export function isActiveSlidesLoaded() {
  return _isLoaded;
}

export function getHourlySlideIndex(length, nowMs = Date.now()) {
  const total = Number(length) || 0;
  if (total <= 0) return 0;
  return Math.floor(nowMs / 3600000) % total;
}

export function getMsUntilNextHour(nowMs = Date.now()) {
  const remainder = nowMs % 3600000;
  return (3600000 - remainder) + 150;
}

if (typeof window !== "undefined") {
  _activeSlides = readCachedSlides();

  window.addEventListener("pagehide", () => {
    if (typeof _unsubscribeSnapshot === "function") {
      try {
        _unsubscribeSnapshot();
      } catch (e) {}
      _unsubscribeSnapshot = null;
    }
    if (typeof _unsubscribeModules === "function") {
      try {
        _unsubscribeModules();
      } catch (e) {}
      _unsubscribeModules = null;
    }
  });

  window.PalasActiveSlides = {
    subscribe: subscribeActiveSlides,
    getSlides: getActiveSlides,
    isLoaded: isActiveSlidesLoaded,
    getHourlySlideIndex
  };
}
