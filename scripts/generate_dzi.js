const sharp = require('sharp');
const path = require('path');
const fs = require('fs');

/**
 * Converte qualquer imagem (TIF, PNG, JPG) para Pirâmide Deep Zoom (DZI)
 * Uso: node scripts/generate_dzi.js <caminho-da-imagem> [nome-da-lamina] [diretorio-saida] [--obj 40] [--foto 1920x1080] [--mpp 0.156]
 */
function parseCliArgs(rawArgs) {
  const positional = [];
  const opts = { obj: null, fotoLargura: 1920, fotoAltura: 1080, mpp: null };
  for (let i = 0; i < rawArgs.length; i++) {
    const token = rawArgs[i];
    if (token === '--obj' && rawArgs[i + 1]) {
      const v = Number(rawArgs[++i]);
      if (Number.isFinite(v) && v > 0) opts.obj = v;
    } else if (token.startsWith('--obj=')) {
      const v = Number(token.slice(6));
      if (Number.isFinite(v) && v > 0) opts.obj = v;
    } else if (token === '--foto' && rawArgs[i + 1]) {
      const m = String(rawArgs[++i]).match(/^(\d+)\s*[x×]\s*(\d+)$/i);
      if (m) { opts.fotoLargura = parseInt(m[1], 10); opts.fotoAltura = parseInt(m[2], 10); }
    } else if (token.startsWith('--foto=')) {
      const m = token.slice(7).match(/^(\d+)\s*[x×]\s*(\d+)$/i);
      if (m) { opts.fotoLargura = parseInt(m[1], 10); opts.fotoAltura = parseInt(m[2], 10); }
    } else if (token === '--mpp' && rawArgs[i + 1]) {
      const v = Number(rawArgs[++i]);
      if (Number.isFinite(v) && v > 0) opts.mpp = v;
    } else if (token.startsWith('--mpp=')) {
      const v = Number(token.slice(6));
      if (Number.isFinite(v) && v > 0) opts.mpp = v;
    } else if (!token.startsWith('--')) {
      positional.push(token);
    }
  }
  return { positional, opts };
}

async function generateDZI() {
  const { positional: args, opts } = parseCliArgs(process.argv.slice(2));
  if (args.length === 0) {
    console.log(`
Uso: node scripts/generate_dzi.js <caminho-da-imagem> [nome-slug] [diretorio-saida] [--obj 40] [--foto 1920x1080] [--mpp 0.156]

Exemplo:
  node scripts/generate_dzi.js ./minha_foto_costurada.tif cortex-cerebral assets/histologia --obj 40 --foto 1920x1080
    `);
    process.exit(1);
  }

  const inputPath = path.resolve(args[0]);
  if (!fs.existsSync(inputPath)) {
    console.error(`[Erro] Arquivo não encontrado: ${inputPath}`);
    process.exit(1);
  }

  const defaultBase = path.basename(inputPath, path.extname(inputPath))
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_');

  const baseName = args[1] || defaultBase;
  const outDir = path.resolve(args[2] || 'assets/histologia');

  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  console.log(`[Palas Atlas DZI Generator]`);
  console.log(`- Imagem Fonte: ${inputPath}`);
  console.log(`- Nome Base:    ${baseName}`);
  console.log(`- Saída:        ${outDir}`);

  const targetDz = path.join(outDir, `${baseName}.dz`);
  const finalDzi = path.join(outDir, `${baseName}.dzi`);
  const previewJpg = path.join(outDir, `${baseName}-preview.jpg`);

  console.log(`Gerando pirâmide de Deep Zoom... Isso pode levar alguns segundos para imagens gigapixel.`);
  const start = Date.now();

  // 1. Gera o DZI e a pasta de azulejos
  await sharp(inputPath)
    .tile({
      size: 256,
      overlap: 0,
      layout: 'dz',
      format: 'jpg',
      quality: 90
    })
    .toFile(targetDz);

  // sharp gera [baseName].dz.dzi e [baseName].dz_files -> ajusta para [baseName].dzi e [baseName]_files
  const generatedDzi = `${targetDz}.dzi`;
  const generatedFiles = `${targetDz}_files`;
  const finalFiles = path.join(outDir, `${baseName}_files`);

  if (fs.existsSync(generatedDzi)) {
    if (fs.existsSync(finalDzi)) fs.unlinkSync(finalDzi);
    fs.renameSync(generatedDzi, finalDzi);
  }
  if (fs.existsSync(generatedFiles)) {
    if (fs.existsSync(finalFiles)) fs.rmSync(finalFiles, { recursive: true, force: true });
    fs.renameSync(generatedFiles, finalFiles);
  }

  // 2. Gera o preview/thumbnail otimizado progressivo para carregamento instantâneo na Home
  await sharp(inputPath)
    .resize(1000, 750, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 78, progressive: true, mozjpeg: true })
    .toFile(previewJpg);

  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  console.log(`\n🎉 Pirâmide DZI gerada com sucesso em ${elapsed}s!`);
  console.log(`- Arquivo DZI:   ${finalDzi}`);
  console.log(`- Azulejos:      ${finalFiles}/`);
  console.log(`- Thumbnail:     ${previewJpg}`);
  console.log(`\nCaminho pronto para registrar no CMS:`);
  console.log(`assets/histologia/${baseName}.dzi`);

  // Atualiza o manifesto de assets automaticamente e aplica os parâmetros ópticos informados
  try {
    const { execSync } = require('child_process');
    execSync(`node "${path.join(__dirname, 'scan_assets.js')}"`, { stdio: 'inherit' });
    const manifestPath = path.resolve(__dirname, '../assets/histologia/manifest.json');
    if (fs.existsSync(manifestPath)) {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      const entry = (manifest.assets || []).find(a => a.id === baseName);
      if (entry) {
        if (opts.obj) entry.maxMagnification = opts.obj;
        entry.fotoLargura = opts.fotoLargura;
        entry.fotoAltura = opts.fotoAltura;
        if (opts.mpp) {
          entry.mpp = opts.mpp;
        } else if (opts.obj) {
          const fatorVga = (opts.fotoLargura === 640 && opts.fotoAltura === 480) ? (1080 / 480) : 1;
          entry.mpp = Number(((6.24 * fatorVga) / opts.obj).toFixed(3));
        }
        fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
      }
    }
  } catch (e) {}
}

generateDZI().catch((err) => {
  console.error('[Erro Fatal]', err);
  process.exit(1);
});
