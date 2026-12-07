const { readFile, stat } = require('node:fs/promises');
const path = require('node:path');
const { publishedAsset } = require('./_shared/slide-publication');
const { verifyFirebaseIdToken, getHeader, isBlockedBot, isCrossSiteRequest } = require('./_shared/wsi-security');

const types = { '.dzi': 'application/xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png', '.webp': 'image/webp' };

function extractRequestedFile(event) {
  const queryFile = event.queryStringParameters?.file;
  if (typeof queryFile === 'string' && queryFile && queryFile !== ':file') {
    return queryFile;
  }
  let rawPath = typeof event.path === 'string' ? event.path : '';
  if (!rawPath && typeof event.rawUrl === 'string') {
    try { rawPath = new URL(event.rawUrl).pathname; } catch { return ''; }
  }
  const match = rawPath.match(/^\/(?:assets\/histologia|\.netlify\/functions\/slide-asset)\/([^/]+)$/);
  if (!match) return '';
  try { return decodeURIComponent(match[1]); } catch { return ''; }
}

function matchesIfNoneMatch(headerValue, etag) {
  if (!headerValue) return false;
  const normalizedTarget = etag.replace(/^W\//i, '').trim();
  return String(headerValue)
    .split(',')
    .some((part) => {
      const candidate = part.trim().replace(/^W\//i, '');
      return candidate === '*' || candidate === normalizedTarget;
    });
}

exports.handler = async event => {
  const baseHeaders = {
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Netlify-Vary': 'query=doc|file, header=Sec-Fetch-Site|Authorization'
  };
  const privateHeaders = {
    ...baseHeaders,
    'Cache-Control': 'private, no-store'
  };
  const reply = statusCode => ({ statusCode, headers: privateHeaders, body: '' });
  if (!['GET', 'HEAD'].includes(event.httpMethod)) return reply(405);
  if (isBlockedBot(event.headers) || isCrossSiteRequest(event.headers)) return reply(403);
  const file = extractRequestedFile(event);
  const ext = path.extname(file).toLowerCase();
  if (!/^[\w .-]+$/.test(file) || file.includes('..') || !Object.hasOwn(types, ext)) return reply(404);
  const rootDir = path.resolve('assets', 'histologia');
  const resolvedPath = path.resolve(rootDir, file);
  if (!resolvedPath.startsWith(rootDir + path.sep)) return reply(404);
  const documentId = event.queryStringParameters?.doc;
  const bearer = getHeader(event.headers, 'authorization');
  try {
    // O descritor XML contém apenas a geometria. Cada leitura dos pixels passa pela autorização.
    if (ext !== '.dzi') {
      const curator = bearer && await verifyFirebaseIdToken(bearer, process.env.FIREBASE_PROJECT_ID || 'palas-atlas').catch(() => null);
      if (!curator && !await publishedAsset(file, documentId)) return reply(403);
    }

    if (bearer) {
      const bytes = await readFile(resolvedPath);
      return {
        statusCode: 200,
        headers: { ...privateHeaders, 'Content-Type': types[ext] },
        isBase64Encoded: true,
        body: event.httpMethod === 'HEAD' ? '' : bytes.toString('base64')
      };
    }

    const info = await stat(resolvedPath);
    const etag = `"${info.size.toString(16)}-${Math.trunc(info.mtimeMs).toString(16)}"`;
    const safeDocTag = typeof documentId === 'string' ? documentId.replace(/[^a-zA-Z0-9_-]/g, '') : '';
    const publicCacheHeaders = {
      'Cache-Control': 'public, max-age=300, stale-while-revalidate=3600',
      'Netlify-CDN-Cache-Control': 'public, durable, s-maxage=300, stale-while-revalidate=86400',
      'Netlify-Cache-Tag': safeDocTag ? `slide-assets,slide-${safeDocTag}` : 'slide-assets',
      'ETag': etag
    };

    if (matchesIfNoneMatch(getHeader(event.headers, 'if-none-match'), etag)) {
      return {
        statusCode: 304,
        headers: { ...baseHeaders, ...publicCacheHeaders },
        body: ''
      };
    }

    const bytes = await readFile(resolvedPath);
    return {
      statusCode: 200,
      headers: { ...baseHeaders, ...publicCacheHeaders, 'Content-Type': types[ext] },
      isBase64Encoded: true,
      body: event.httpMethod === 'HEAD' ? '' : bytes.toString('base64')
    };
  } catch (error) { return reply(error.code === 'ENOENT' ? 404 : 503); }
};
