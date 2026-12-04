// O Firestore é a origem editorial. Uma pendência no Supabase não pode prolongar a publicação.
const seeded = new Map([
  ['a3oRvXvJpMKAtU2RE85q', 'lamina-real1'], ['96ZYqoM2SV8p4fB2QgeM', 'osso_maduro_desgaste_ct'],
  ['FFGk5d9kOAct5HIDdjQ7', 'osso_maduro_desgaste_ct_2.0'], ['cw3XGCgUwN71XdlwkUe5', 'osso_maduro_desgaste_ct_3.0']
]);
const sources = ['imagemUrl', 'dziUrl', 'imageUrl', 'caminhoImagemBase'];
const previews = ['thumbnailUrl', 'previewImage', 'imagemCapa', 'capaUrl'];
const fields = ['status', ...sources, ...previews];
const mask = new URLSearchParams(fields.map(key => ['mask.fieldPaths', key]));
const inFlight = new Map();
const root = () => 'https://firestore.googleapis.com/v1/projects/' +
  encodeURIComponent(process.env.FIREBASE_PROJECT_ID || 'palas-atlas') + '/databases/(default)/documents';
const origins = () => ['https://palasatlas.com', 'https://www.palasatlas.com', process.env.URL, process.env.DEPLOY_PRIME_URL].filter(Boolean);

function filename(value) {
  if (!value) return null;
  try {
    const url = new URL(value, origins()[0]);
    if (!origins().includes(url.origin)) return null;
    return decodeURIComponent(url.pathname).match(/^\/(?:assets\/histologia\/)?([^/]+)$/)?.[1];
  } catch { return null; }
}

function assetNames(doc) {
  if (doc?.fields?.status?.stringValue !== 'ativa') return [];
  const id = doc.name.split('/').pop();
  const value = key => doc.fields[key]?.stringValue?.trim();
  const source = sources.map(value).find(Boolean) || (seeded.has(id) && seeded.get(id) + '.dzi');
  const image = filename(source);
  const automatic = image?.replace(/\.dzi$/i, '-preview.jpg');
  const previous = filename(value('dziUrl'))?.replace(/\.dzi$/i, '-preview.jpg');
  const canonical = seeded.has(id) && seeded.get(id) + '-preview.jpg';
  const explicit = previews.map(key => filename(value(key))).filter(name =>
    name && (name === automatic || (name !== previous && name !== canonical)));
  return [image, automatic, ...explicit].filter(Boolean);
}

async function readDocument(id) {
  if (id === '.' || id === '..' || id.includes('/') || Buffer.byteLength(id) > 1500) return null;
  const response = await fetch(root() + '/laminas/' + encodeURIComponent(id) + '?' + mask, { signal: AbortSignal.timeout(4500) });
  if ([403, 404].includes(response.status)) return null;
  if (!response.ok) throw new Error('Consulta da lâmina indisponível.');
  return response.json();
}

const active = { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'ativa' } } };
async function queryPublished(filter) {
  const where = filter ? { compositeFilter: { op: 'AND', filters: [active, filter] } } : active;
  const response = await fetch(root() + ':runQuery', {
    method: 'POST', signal: AbortSignal.timeout(4500), headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery: {
      from: [{ collectionId: 'laminas' }], select: { fields: fields.map(fieldPath => ({ fieldPath })) }, where
    } })
  });
  if (!response.ok) throw new Error('Catálogo de publicação indisponível.');
  return (await response.json()).map(row => row.document).filter(Boolean);
}

async function findAsset(name, id) {
  if (id) return assetNames(await readDocument(id)).includes(name) ? id : null;
  const primary = name.replace(/-preview\.jpg$/i, '.dzi');
  const seed = [...seeded].find(([, slug]) => slug + '.dzi' === primary);
  if (seed && assetNames(await readDocument(seed[0])).includes(name)) return seed[0];
  // URLs antigas, sem ID editorial. Consulte apenas os registros que apontam para o arquivo.
  const keys = /\.dzi$/i.test(name) ? sources : [...sources, ...previews];
  for (const key of keys) {
    const paths = new Set();
    for (const base of new Set([name, primary])) {
      paths.add(base);
      paths.add('assets/histologia/' + base);
      paths.add('/assets/histologia/' + base);
      for (const origin of origins()) paths.add(origin + '/assets/histologia/' + base);
    }
    const matches = await queryPublished({ fieldFilter: { field: { fieldPath: key }, op: 'IN',
      value: { arrayValue: { values: Array.from(paths, stringValue => ({ stringValue })) } } } });
    const doc = matches.find(row => assetNames(row).includes(name));
    if (doc) return doc.name.split('/').pop();
  }
  return null;
}

function publishedAsset(name, id = '') {
  const key = JSON.stringify([name, id]);
  if (!inFlight.has(key)) inFlight.set(key, findAsset(name, id).finally(() => inFlight.delete(key)));
  return inFlight.get(key);
}

const publishedDocument = (slug, id) => publishedAsset(slug + '.dzi', id);
async function publishedAssets() {
  return new Set((await queryPublished()).flatMap(assetNames));
}
module.exports = { publishedDocument, publishedAsset, publishedAssets };
