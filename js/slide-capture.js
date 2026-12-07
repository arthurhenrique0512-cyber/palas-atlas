import { escalaCadastradaValida } from './optics-calibration.js?v=20261207';

// O CMS também aceita o nome do arquivo sem o diretório de histologia.
export function normalizeImagePath(raw) {
  const path = typeof raw === 'string' ? raw.trim() : '';
  if (path && !path.includes('/') && !/^[a-z][a-z0-9+.-]*:/i.test(path)) {
    return 'assets/histologia/' + path;
  }
  return path.replace(/^\/assets\/histologia\//, 'assets/histologia/');
}

export function captureImagePath(slide) {
  return normalizeImagePath(slide?.imagemUrl || slide?.dziUrl || slide?.imageUrl || slide?.caminhoImagemBase);
}

// Para arquivos do atlas, os parâmetros de versão e de autorização não mudam a captura.
export function arquivoDaPrevia(raw) {
  const path = normalizeImagePath(raw);
  if (!path) return '';
  try {
    const image = new URL(path, window.location.href);
    if (image.origin === window.location.origin && image.pathname.startsWith('/assets/histologia/')) return image.pathname;
  } catch { /* Caminhos externos ou inválidos conservam sua identidade original. */ }
  return path;
}

// As dimensões, a prévia e as marcações do catálogo pertencem à imagem em que foram obtidas.
export function applyCaptureData(target, slide) {
  const imagePath = captureImagePath(slide);
  const previousPath = captureImagePath(target);
  const changed = imagePath && imagePath !== previousPath;
  const legacyDzi = normalizeImagePath(slide.dziUrl);
  const legacyPreview = legacyDzi && legacyDzi !== imagePath && /\.dzi(?:[?#]|$)/i.test(legacyDzi)
    ? legacyDzi.replace(/\.dzi(?:[?#].*)?$/i, '-preview.jpg') : '';
  const captureFields = ['maxMagnification', 'objetivaCaptura', 'mpp', 'calibracao', 'metodoCalibracao',
    'fotoLargura', 'fotoAltura', 'fatorReducao',
    'perfilOptico', 'opticsUrl', 'previewImage', 'thumbnailUrl', 'defaultCenter', 'pinos', 'questoes'];
  for (const field of captureFields) {
    const preview = ['previewImage', 'thumbnailUrl'].includes(field) && arquivoDaPrevia(slide[field]);
    const oldPreview = preview && ((changed && preview === arquivoDaPrevia(target[field])) || preview === arquivoDaPrevia(legacyPreview));
    if (oldPreview) delete target[field];
    else if (Object.hasOwn(slide, field)) target[field] = slide[field];
    else if (changed) delete target[field];
  }
  if (slide.maxMagnification && !slide.objetivaCaptura) target.objetivaCaptura = Number(slide.maxMagnification);
  if (target.mpp && !escalaCadastradaValida(target)) {
    target.mpp = 6.24 / (Number(target.objetivaCaptura || target.maxMagnification) || 40);
    target.calibracao = null;
    target.metodoCalibracao = 'estimativa_objetiva';
  }
  if (imagePath) {
    target.imagemUrl = imagePath;
    target.dziUrl = /\.dzi(?:[?#]|$)/i.test(imagePath) ? imagePath : null;
  }
}

export function imagemDoDocumento(url, id) {
  if (!url || !id || id === 'local-dzi') return url;
  let image;
  try { image = new URL(url, window.location.href); }
  catch { return ''; }
  if (image.origin !== window.location.origin ||
      !/^\/assets\/histologia\/[^/]+\.(?:jpe?g|png|webp)$/i.test(image.pathname)) return url;
  image.searchParams.set('doc', id);
  return image.pathname + image.search + image.hash;
}

// O carregador de imagens estáticas do OSD utiliza <img>, que não envia o Bearer.
export function imagemParaVisor(source, id) {
  const url = imagemDoDocumento(source, id);
  if (!url) return '';
  const local = new URL(url, window.location.href);
  const user = window.firebase?.auth?.().currentUser;
  if (!user || user.isAnonymous || local.origin !== window.location.origin ||
      !/^\/assets\/histologia\/[^/]+\.(?:jpe?g|png|webp)$/i.test(local.pathname)) return url;
  return user.getIdTokenResult().then(async session => {
    if (session.claims.admin !== true) return url;
    const response = await fetch(local.href, { headers: { Authorization: 'Bearer ' + session.token },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error('Imagem indisponível para esta conta.');
    const blob = await response.blob();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  });
}
