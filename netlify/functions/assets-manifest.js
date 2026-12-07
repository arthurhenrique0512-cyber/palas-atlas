const fs = require('fs');
const path = require('path');
const { isBlockedBot, isCrossSiteRequest, getHeader, verifyFirebaseIdToken } = require('./_shared/wsi-security');
const { publishedAssets } = require('./_shared/slide-publication');

/**
 * ============================================================================
 * NETLIFY FUNCTION: /api/assets (Sanitized Assets Manifest)
 * Entrega catálogo sanitizado de lâminas, bloqueando bots e ocultando caminhos brutos
 * ============================================================================
 */

exports.handler = async function(event) {
  if (event.httpMethod !== 'GET') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  const headers = event.headers || {};

  if (isBlockedBot(headers)) {
    return {
      statusCode: 403,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Acesso automatizado ao manifesto negado.' })
    };
  }

  if (isCrossSiteRequest(headers)) {
    return {
      statusCode: 403,
      body: 'Acesso negado por política de proteção de dados.'
    };
  }

  try {
    const manifestPath = path.resolve('assets/histologia/manifest.json');
    if (!fs.existsSync(manifestPath)) {
      return {
        statusCode: 404,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: 'Manifesto não encontrado' })
      };
    }

    const raw = fs.readFileSync(manifestPath, 'utf8');
    const data = JSON.parse(raw);

    const bearer = getHeader(headers, 'authorization');
    const curator = bearer && await verifyFirebaseIdToken(bearer, process.env.FIREBASE_PROJECT_ID || 'palas-atlas').catch(() => null);
    const published = curator ? null : await publishedAssets();
    const sanitizedAssets = (data.assets || []).filter(item => {
      const rawPath = String(item?.caminho || item?.url || '');
      return Boolean(rawPath) && (curator || published.has(path.basename(rawPath)));
    }).map((item) => ({
      id: item.id,
      nome: item.nome,
      tipo: item.tipo,
      largura: item.largura || 0,
      altura: item.altura || 0,
      fotoLargura: item.fotoLargura || null,
      fotoAltura: item.fotoAltura || null,
      maxMagnification: item.maxMagnification || 40,
      caminho: item.caminho || item.url,
      preview: item.preview && (curator || published.has(path.basename(String(item.preview)))) ? item.preview : null
    }));

    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'private, no-cache, no-store, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin'
      },
      body: JSON.stringify({
        total: sanitizedAssets.length,
        geradoEm: data.geradoEm || new Date().toISOString(),
        assets: sanitizedAssets
      })
    };
  } catch (err) {
    console.error('[AssetsManifest] Erro ao processar manifesto:', err);
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Erro interno ao processar acervo.' })
    };
  }
};
