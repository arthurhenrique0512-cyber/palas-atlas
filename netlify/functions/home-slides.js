const { getHeader, isBlockedBot, isCrossSiteRequest } = require('./_shared/wsi-security');

const PUBLIC_FIELDS = [
  'status',
  'nome',
  'disciplina',
  'topico',
  'coloracao',
  'maxMagnification',
  'maxMag',
  'subtitulo',
  'acessos',
  'imagemUrl',
  'dziUrl',
  'imageUrl',
  'caminhoImagemBase',
  'thumbnailUrl',
  'previewImage',
  'imagemCapa',
  'capaUrl'
];

const KNOWN_SLIDE_HINTS = {
  '96ZYqoM2SV8p4fB2QgeM': { previewImage: 'assets/histologia/osso_maduro_desgaste_ct-preview.jpg' },
  cw3XGCgUwN71XdlwkUe5: { previewImage: 'assets/histologia/osso_maduro_desgaste_ct_3.0-preview.jpg' },
  FFGk5d9kOAct5HIDdjQ7: { previewImage: 'assets/histologia/osso_maduro_desgaste_ct_2.0-preview.jpg' },
  a3oRvXvJpMKAtU2RE85q: { previewImage: 'assets/histologia/lamina-real1-preview.jpg' }
};

const ORDEM_PRIORITARIA = [
  'cw3XGCgUwN71XdlwkUe5',
  'a3oRvXvJpMKAtU2RE85q',
  'FFGk5d9kOAct5HIDdjQ7'
];

const PLACEHOLDER_ORIGIN = 'https://palasatlas.local';

function decodeFirestoreValue(val) {
  if (!val || typeof val !== 'object') return undefined;
  if (Object.hasOwn(val, 'stringValue')) return val.stringValue;
  if (Object.hasOwn(val, 'integerValue')) return Number(val.integerValue);
  if (Object.hasOwn(val, 'doubleValue')) return Number(val.doubleValue);
  if (Object.hasOwn(val, 'booleanValue')) return Boolean(val.booleanValue);
  if (Object.hasOwn(val, 'nullValue')) return null;
  return undefined;
}

function decodeDocumentFields(doc) {
  const fields = doc?.fields || {};
  const data = {};
  for (const key of PUBLIC_FIELDS) {
    if (Object.hasOwn(fields, key)) {
      const decoded = decodeFirestoreValue(fields[key]);
      if (decoded !== undefined) data[key] = decoded;
    }
  }
  return data;
}

function sanitizePreviewUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  const lower = s.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('//')
  ) {
    return '';
  }
  return s.replace(/^\/(?!\/)/, '');
}

function normalizeImagePath(raw) {
  const pathStr = typeof raw === 'string' ? raw.trim() : '';
  if (pathStr && !pathStr.includes('/') && !/^[a-z][a-z0-9+.-]*:/i.test(pathStr)) {
    return 'assets/histologia/' + pathStr;
  }
  return pathStr.replace(/^\/assets\/histologia\//, 'assets/histologia/');
}

function captureImagePath(slide) {
  return normalizeImagePath(slide?.imagemUrl || slide?.dziUrl || slide?.imageUrl || slide?.caminhoImagemBase);
}

function arquivoDaPrevia(raw) {
  const p = normalizeImagePath(raw);
  if (!p) return '';
  try {
    const parsed = new URL(p, PLACEHOLDER_ORIGIN);
    if (parsed.origin === PLACEHOLDER_ORIGIN && parsed.pathname.startsWith('/assets/histologia/')) {
      return parsed.pathname;
    }
  } catch { /* Caminhos externos preservam valor original */ }
  return p;
}

function imagemDoDocumento(url, id) {
  if (!url || !id || id === 'local-dzi') return url;
  let image;
  try {
    image = new URL(url, PLACEHOLDER_ORIGIN);
  } catch {
    return '';
  }
  if (
    image.origin !== PLACEHOLDER_ORIGIN ||
    !/^\/assets\/histologia\/[^/]+\.(?:jpe?g|png|webp)$/i.test(image.pathname)
  ) {
    return url;
  }
  image.searchParams.set('doc', id);
  return image.pathname + image.search + image.hash;
}

function derivePreviewImage(id, data = {}) {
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
    if (
      filename !== arquivoDaPrevia(expected) &&
      (filename === arquivoDaPrevia(oldPreview) || (source && filename === arquivoDaPrevia(seedPreview)))
    ) {
      continue;
    }
    return imagemDoDocumento(normalized, id);
  }
  return imagemDoDocumento(expected || seedPreview || '', id);
}

function sortSlidesDeterministic(list) {
  return [...list].sort((a, b) => {
    const ia = ORDEM_PRIORITARIA.indexOf(a.id);
    const ib = ORDEM_PRIORITARIA.indexOf(b.id);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    const nomeA = String(a.data?.nome || '');
    const nomeB = String(b.data?.nome || '');
    const byName = nomeA.localeCompare(nomeB, 'pt-BR');
    if (byName !== 0) return byName;
    return a.id.localeCompare(b.id);
  });
}

exports.handler = async (event) => {
  const baseHeaders = {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Netlify-Vary': 'header=Sec-Fetch-Site'
  };
  const privateError = (statusCode, errorMsg) => ({
    statusCode,
    headers: { ...baseHeaders, 'Cache-Control': 'private, no-store' },
    body: errorMsg ? JSON.stringify({ error: errorMsg }) : ''
  });

  if (!['GET', 'HEAD'].includes(event.httpMethod)) {
    return privateError(405, 'Método não permitido.');
  }

  const reqHeaders = event.headers || {};
  if (isBlockedBot(reqHeaders) || isCrossSiteRequest(reqHeaders)) {
    return privateError(403, 'Acesso negado.');
  }

  const projectId = process.env.FIREBASE_PROJECT_ID || 'palas-atlas';
  const queryUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents:runQuery`;

  try {
    const response = await fetch(queryUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(4500),
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'laminas' }],
          select: { fields: PUBLIC_FIELDS.map((fieldPath) => ({ fieldPath })) },
          where: {
            fieldFilter: {
              field: { fieldPath: 'status' },
              op: 'EQUAL',
              value: { stringValue: 'ativa' }
            }
          }
        }
      })
    });

    if (!response.ok) {
      return privateError(503, 'Catálogo temporariamente indisponível.');
    }

    const rows = await response.json();
    const rawSlides = [];

    for (const row of Array.isArray(rows) ? rows : []) {
      const doc = row?.document;
      if (!doc || typeof doc.name !== 'string') continue;
      const id = doc.name.split('/').pop()?.trim();
      const data = decodeDocumentFields(doc);
      if (!id || data.status !== 'ativa' || !String(data.nome || '').trim()) continue;
      rawSlides.push({
        id,
        previewUrl: derivePreviewImage(id, data),
        data
      });
    }

    const slides = sortSlidesDeterministic(rawSlides);
    const body = event.httpMethod === 'HEAD'
      ? ''
      : JSON.stringify({
          generatedAt: new Date().toISOString(),
          total: slides.length,
          slides
        });

    return {
      statusCode: 200,
      headers: {
        ...baseHeaders,
        'Cache-Control': 'public, max-age=60, stale-while-revalidate=600',
        'Netlify-CDN-Cache-Control': 'public, durable, s-maxage=120, stale-while-revalidate=3600',
        'Netlify-Cache-Tag': 'home-slides'
      },
      body
    };
  } catch (err) {
    return privateError(503, 'Falha ao consultar lâminas ativas.');
  }
};
