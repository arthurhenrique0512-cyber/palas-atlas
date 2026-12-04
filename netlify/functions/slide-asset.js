const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { publishedAsset } = require('./_shared/slide-publication');
const { verifyFirebaseIdToken, getHeader, isBlockedBot, isCrossSiteRequest } = require('./_shared/wsi-security');

const types = { '.dzi': 'application/xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png', '.webp': 'image/webp' };

exports.handler = async event => {
  const headers = {
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin'
  };
  const reply = statusCode => ({ statusCode, headers, body: '' });
  if (!['GET', 'HEAD'].includes(event.httpMethod)) return reply(405);
  if (isBlockedBot(event.headers) || isCrossSiteRequest(event.headers)) return reply(403);
  const file = event.queryStringParameters?.file || '';
  const ext = path.extname(file).toLowerCase();
  if (!/^[\w .-]+$/.test(file) || file.includes('..') || !Object.hasOwn(types, ext)) return reply(404);
  const rootDir = path.resolve('assets', 'histologia');
  const resolvedPath = path.resolve(rootDir, file);
  if (!resolvedPath.startsWith(rootDir + path.sep)) return reply(404);
  const documentId = event.queryStringParameters?.doc;
  try {
    // O descritor XML contém apenas a geometria. Cada leitura dos pixels passa pela autorização.
    if (ext !== '.dzi') {
      const bearer = getHeader(event.headers, 'authorization');
      const curator = bearer && await verifyFirebaseIdToken(bearer, process.env.FIREBASE_PROJECT_ID || 'palas-atlas').catch(() => null);
      if (!curator && !await publishedAsset(file, documentId)) return reply(403);
    }
    const bytes = await readFile(resolvedPath);
    return { statusCode: 200, headers: { ...headers, 'Content-Type': types[ext] },
      isBase64Encoded: true, body: event.httpMethod === 'HEAD' ? '' : bytes.toString('base64') };
  } catch (error) { return reply(error.code === 'ENOENT' ? 404 : 503); }
};
