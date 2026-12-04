import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import tileAuth from '../../netlify/functions/tile-auth.js';
import proxy from '../../netlify/functions/tile-proxy.js';
import manifest from '../../netlify/functions/assets-manifest.js';
import flatAsset from '../../netlify/functions/slide-asset.js';

const slug = 'lamina-real1';
const event = queryStringParameters => ({httpMethod: 'GET', headers: {'client-ip':'192.0.2.41'}, queryStringParameters});

test('o manifesto e os bytes da prévia acompanham retirada, republicação e troca da captura', async t => {
  let active = true, source = slug + '.dzi';
  const doc = () => ({name:'projects/demo/databases/(default)/documents/laminas/a3oRvXvJpMKAtU2RE85q',
    fields:{status:{stringValue:active ? 'ativa' : 'inativa'}, imagemUrl:{stringValue:source}}});
  t.mock.method(globalThis, 'fetch', async url => {
    assert.match(url, /^https:\/\/firestore.googleapis.com\//);
    if (url.endsWith(':runQuery')) return Response.json(active ? [{document:doc()}] : []);
    return active ? Response.json(doc()) : new Response(null,{status:403});
  });
  const catalog = async () => JSON.parse((await manifest.handler(event({}))).body);
  const image = () => flatAsset.handler(event({file:slug+'-preview.jpg'}));
  assert.deepEqual((await catalog()).assets.map(a=>a.id), [slug]);
  const okImage = await image();
  assert.equal(okImage.isBase64Encoded, true);
  assert.equal(okImage.headers['Cross-Origin-Resource-Policy'], 'same-origin');
  const botReq = { httpMethod: 'GET', headers: { 'user-agent': 'curl/8.0' }, queryStringParameters: { file: slug + '-preview.jpg' } };
  assert.equal((await flatAsset.handler(botReq)).statusCode, 403);
  const crossReq = { httpMethod: 'GET', headers: { 'sec-fetch-site': 'cross-site' }, queryStringParameters: { file: slug + '-preview.jpg' } };
  assert.equal((await flatAsset.handler(crossReq)).statusCode, 403);
  active=false;
  assert.equal((await catalog()).total,0);
  assert.equal((await image()).statusCode,403);
  const deniedAuth = await tileAuth.handler({
    httpMethod: 'GET',
    headers: { 'client-ip': '192.0.2.41', origin: 'https://palasatlas.com' },
    queryStringParameters: { id: slug }
  });
  assert.equal(deniedAuth.statusCode, 403);
  assert.equal(deniedAuth.headers['Content-Type'], 'application/json');
  assert.equal(deniedAuth.headers['Access-Control-Allow-Origin'], 'https://palasatlas.com');
  assert.equal(typeof JSON.parse(deniedAuth.body).error, 'string');
  active=true;
  assert.equal((await image()).statusCode,200);
  source='outra.dzi';
  assert.equal((await catalog()).total,0);
  assert.equal((await image()).statusCode,403);
});

test('vinte azulejos usam cinco blocos, sem varrer o catálogo, e a mudança de IP renova o ticket', async t => {
  globalThis.window={location:new URL('https://atlas.test/')};
  t.after(()=>{ delete globalThis.window; });
  const { SlideSecurityEngine } = await import('../../js/slide-security.js');
  const engine = new SlideSecurityEngine();
  const id='pele', rendered=[], failures=[];
  let ip='192.0.2.11', issues=0, blocks=0, reads=0, active=true;
  t.mock.method(globalThis,'fetch',async url=>{
    const target=new URL(url,window.location.href);
    if(target.hostname==='firestore.googleapis.com'){
      assert.match(target.pathname,/\/documents\/laminas\/pele$/);
      reads++;
      return active ? Response.json({name:target.pathname,fields:{status:{stringValue:'ativa'},imagemUrl:{stringValue:slug+'.dzi'}}})
        : new Response(null,{status:403});
    }
    const request=event(Object.fromEntries(target.searchParams));
    request.headers['client-ip']=ip;
    let result;
    if(target.pathname==='/api/tile-auth'){
      assert.equal(target.searchParams.get('doc'),id);
      issues++;
      result=await tileAuth.handler(request);
    }else{
      assert.equal(target.pathname,'/api/tile');
      blocks++;
      result=await proxy.handler(request);
    }
    return new Response(result.body,{status:result.statusCode,headers:result.headers});
  });
  const source={getNumTiles:()=>({x:10,y:37}),downloadTileStart:job=>rendered.push(job.src)};
  engine.protegerFonte(source,id);
  const show=(x,y)=>source.downloadTileStart({src:'assets/histologia/'+slug+'_files/14/'+x+'_'+y+'.jpg',
    jobId:1,userData:{},finish:(_image,_request,error)=>failures.push(error)});
  for(let y=0;y<2;y++) for(let x=0;x<10;x++) await show(x,y);
  assert.equal(rendered.length,20);
  assert.ok(rendered.every(image=>image.startsWith('data:image/jpeg;base64,')));
  assert.deepEqual([issues,blocks,reads],[1,5,6]);
  ip='192.0.2.12';
  await Promise.all([show(0,2),show(2,2)]);
  assert.equal(issues,2);
  assert.equal(rendered.length,22);
  assert.deepEqual(failures,[]);
  active=false;
  await show(0,4);
  assert.equal(rendered.length,22);
  assert.equal(failures.length,1);
});

test('a publicação vigente autoriza emissão e leitura; retirada, troca de imagem e falha do catálogo bloqueiam o arquivo', async t => {
  let status = 'inativa', source = slug + '.dzi', available = true, exists = true;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.match(url, /^https:\/\/firestore.googleapis.com\//);
    if (!available) return new Response(null, {status:503});
    const doc = {name:'projects/demo/databases/(default)/documents/laminas/amostra',
      fields:{status:{stringValue:status}, imagemUrl:{stringValue:source}}};
    if (url.endsWith(':runQuery')) {
      const filters = JSON.parse(options.body).structuredQuery.where.compositeFilter.filters;
      assert.equal(filters[0].fieldFilter.value.stringValue, 'ativa');
      assert.equal(filters[1].fieldFilter.op, 'IN');
      return Response.json(exists && status === 'ativa' ? [{document:doc}] : []);
    }
    if (!url.includes('/laminas/amostra?')) return new Response(null, {status:404});
    return exists ? Response.json(doc) : new Response(null, {status:404});
  });
  const issue = () => tileAuth.handler(event({id:slug}));
  assert.equal((await issue()).statusCode, 403);
  status = 'ativa';
  const issued = await issue();
  assert.equal(issued.statusCode, 200);
  const tile = () => proxy.handler(event({t:JSON.parse(issued.body).token,p:slug+'_files/0/0_0.jpg'}));
  const ok = await tile();
  assert.equal(ok.statusCode, 200);
  assert.match(ok.headers['Cache-Control'], /no-store/);
  status = 'inativa';
  assert.equal((await tile()).statusCode, 403);
  status = 'ativa';
  source = 'https://outro.invalid/assets/histologia/'+slug+'.dzi';
  assert.equal((await tile()).statusCode, 403);
  source = 'outra.dzi';
  assert.equal((await tile()).statusCode, 403);
  exists = false;
  assert.equal((await tile()).statusCode, 403);
  available = false;
  assert.equal((await tile()).statusCode, 503);
});

test('o carregador aguarda Retry-After, isola lâminas e renova a URL de um azulejo repetido após expiração', async t => {
  globalThis.window = {location:new URL('https://palasatlas.com/microscopio.html')};
  t.after(() => { delete globalThis.window; });
  const { SlideSecurityEngine } = await import('../../js/slide-security.js');
  const engine = new SlideSecurityEngine();
  const ids = [], downloads = [];
  const requestTimes = [];
  t.mock.method(globalThis, 'fetch', async url => {
    const target = new URL(url, window.location.href);
    if (target.pathname === '/api/tile') {
      return Response.json({ [target.searchParams.get('p')]: 'data:image/jpeg;base64,' + btoa(target.searchParams.get('t')) });
    }
    const id = target.searchParams.get('id');
    ids.push(id);
    requestTimes.push(Date.now());
    if (ids.length === 2) return new Response(null, {status:429,headers:{'Retry-After':'1'}});
    return Response.json({token:id+'-'+ids.length,expiresAt:Date.now()+900000});
  });
  const source = {downloadTileStart:job=>downloads.push(new URL(job.src,window.location.href))};
  engine.protegerFonte(source);
  const job = id => ({src:'assets/histologia/'+id+'_files/0/0_0.jpg',jobId:1,userData:{},finish:assert.fail});
  const first = job('A'), second = job('B');
  await source.downloadTileStart(first);
  await Promise.all([source.downloadTileStart(second),source.downloadTileStart(job('B'))]);
  assert.deepEqual(ids,['A','B','B']);
  assert.ok(requestTimes[2]-requestTimes[1] >= 950);
  assert.deepEqual(downloads.map(u=>atob(u.href.split(',')[1])),['A-1','B-3','B-3']);
  const later = Date.now()+900001;
  t.mock.method(Date,'now',()=>later);
  await source.downloadTileStart(first);
  assert.equal(atob(downloads.at(-1).href.split(',')[1]),'A-4');
  const external = job('B');
  external.src = 'https://externo.invalid/outro_files/0/0_0.jpg';
  await source.downloadTileStart(external);
  assert.equal(downloads.at(-1).origin,'https://externo.invalid');
  assert.equal(ids.length,4);
});

test('o carregador força refresh do token do curador após 403 e evita NaN sem claims.exp', async t => {
  const refreshCalls = [];
  const fakeUser = {
    uid: 'curador-1',
    isAnonymous: false,
    async getIdTokenResult(force = false) {
      refreshCalls.push(force);
      return {
        token: force ? 'fresh-jwt' : 'stale-jwt',
        expirationTime: new Date(Date.now() + 600000).toISOString(),
        claims: { admin: true }
      };
    }
  };
  globalThis.window = {
    location: new URL('https://palasatlas.com/microscopio.html'),
    firebase: { auth: () => ({ currentUser: fakeUser }) }
  };
  t.after(() => { delete globalThis.window; });
  const { SlideSecurityEngine } = await import('../../js/slide-security.js');
  const engine = new SlideSecurityEngine();
  let tileCalls = 0;
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const target = new URL(url, window.location.href);
    if (target.pathname === '/api/tile-auth') {
      return Response.json({ token: options.headers.Authorization === 'Bearer fresh-jwt' ? 'tok-2' : 'tok-1', curator: true, expiresAt: Date.now() + 900000 });
    }
    tileCalls++;
    if (options.headers?.Authorization === 'Bearer stale-jwt') return new Response(null, { status: 403 });
    return Response.json({ [target.searchParams.get('p')]: 'data:image/jpeg;base64,AA==' });
  });
  const drawn = [];
  const source = { downloadTileStart: job => drawn.push(job.src) };
  engine.protegerFonte(source, 'doc-1');
  await source.downloadTileStart({ src: 'assets/histologia/amostra_files/0/0_0.jpg', jobId: 1, userData: {}, finish: assert.fail });
  assert.deepEqual(refreshCalls, [false, true]);
  assert.equal(tileCalls, 2);
  assert.equal(drawn.length, 1);
  for (const ticket of engine.tickets.values()) {
    assert.ok(Number.isFinite(ticket.expiresAt) && ticket.expiresAt > Date.now());
  }
});

test('o redirect de /assets/histologia/:file passa o arquivo pelo caminho e slide-asset aceita o caminho reescrito', async t => {
  const toml = await readFile(new URL('../../netlify.toml', import.meta.url), 'utf8');
  assert.match(toml, /to\s*=\s*"\/\.netlify\/functions\/slide-asset\/:file"/);
  assert.doesNotMatch(toml, /slide-asset\?file=:file/);
  const idxManifest = toml.indexOf('from = "/assets/histologia/manifest.json"');
  const idxFile = toml.indexOf('from = "/assets/histologia/:file"');
  const idxFolder = toml.indexOf('from = "/assets/histologia/:folder/*"');
  assert.ok(idxManifest > -1 && idxFile > idxManifest && idxFolder > idxFile);

  const doc = {
    name: 'projects/demo/databases/(default)/documents/laminas/a3oRvXvJpMKAtU2RE85q',
    fields: { status: { stringValue: 'ativa' }, imagemUrl: { stringValue: slug + '.dzi' } }
  };
  t.mock.method(globalThis, 'fetch', async () => Response.json(doc));

  const dziRes = await flatAsset.handler({
    httpMethod: 'GET',
    headers: { 'client-ip': '192.0.2.41' },
    path: `/assets/histologia/${slug}.dzi`,
    queryStringParameters: {}
  });
  assert.equal(dziRes.statusCode, 200);
  assert.equal(dziRes.headers['Content-Type'], 'application/xml');

  const previewRes = await flatAsset.handler({
    httpMethod: 'GET',
    headers: { 'client-ip': '192.0.2.41' },
    path: `/.netlify/functions/slide-asset/${slug}-preview.jpg`,
    queryStringParameters: { doc: 'a3oRvXvJpMKAtU2RE85q' }
  });
  assert.equal(previewRes.statusCode, 200);
  assert.equal(previewRes.headers['Content-Type'], 'image/jpeg');
  assert.equal(previewRes.isBase64Encoded, true);

  const traversalRes = await flatAsset.handler({
    httpMethod: 'GET',
    headers: { 'client-ip': '192.0.2.41' },
    path: '/assets/histologia/..%2Fpackage.json',
    queryStringParameters: {}
  });
  assert.equal(traversalRes.statusCode, 404);

  const subDirRes = await flatAsset.handler({
    httpMethod: 'GET',
    headers: { 'client-ip': '192.0.2.41' },
    path: `/assets/histologia/${slug}_files/0/0_0.jpg`,
    queryStringParameters: {}
  });
  assert.equal(subDirRes.statusCode, 404);
});
