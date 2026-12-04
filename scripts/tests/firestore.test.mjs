import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);

// Integração com o emulador oficial. O endereço é restrito à máquina de testes.
const address = process.env.FIRESTORE_EMULATOR_HOST;
test('regras reais aplicam a mesma política à função, à publicação e à transação do CMS', {
  skip: !address && 'Defina FIRESTORE_EMULATOR_HOST para executar a integração com o emulador.'
}, async t => {
  assert.match(address,/^127\.0\.0\.1:\d+$/);
  const project = 'demo-palas-regressoes';
  const database = 'projects/'+project+'/databases/(default)';
  const root = 'http://'+address+'/v1/'+database+'/documents';
  const id = randomUUID();
  const email = id+'@example.invalid';
  const localFetch = globalThis.fetch;
  const claims = {admin:true,email,user_id:id,sub:id,aud:project,iss:'https://securetoken.google.com/'+project,
    iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+3600,firebase:{sign_in_provider:'password'}};
  const b64 = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const token = b64({alg:'none',typ:'JWT'})+'.'+b64(claims)+'.';
  const headers = bearer=>({'Content-Type':'application/json',...(bearer?{Authorization:'Bearer '+bearer}:{})});
  const s = stringValue=>({stringValue});
  const put = (path,fields,bearer='owner')=>localFetch(root+'/'+path,{method:'PATCH',headers:headers(bearer),body:JSON.stringify({fields})});
  const get = (path,bearer)=>localFetch(root+'/'+path,{headers:headers(bearer)});
  const policy = emails=>put('curadoria/politica',{modo:s('emails'),emails:{arrayValue:{values:emails.map(s)}}});
  const slidePath='laminas/'+id, jobPath='sincronizacaoLaminas/'+id;
  const fields={nome:s('Teste'),imagemUrl:s('assets/histologia/'+id+'.dzi'),status:s('inativa'),revisaoEditorial:{integerValue:'1'}};
  const enqueue = ()=>localFetch(root+':commit',{method:'POST',headers:headers(token),body:JSON.stringify({writes:[
    {update:{name:database+'/documents/'+slidePath,fields}},
    {update:{name:database+'/documents/'+jobPath,fields:{revision:{integerValue:'1'},pending:{booleanValue:true},removed:{booleanValue:false}}}}
  ]})});
  assert.equal((await policy([])).status,200);
  assert.equal((await get('curadoria/politica',token)).status,403);
  assert.equal((await enqueue()).status,403);
  assert.equal((await policy([email])).status,200);
  assert.equal((await get('curadoria/politica',token)).status,200);
  assert.equal((await put(slidePath,fields,token)).status,403);
  const written = await enqueue();
  assert.equal(written.status,200,await written.text());
  assert.equal((await get(slidePath)).status,403);
  assert.equal((await get(jobPath,token)).status,200);
  // O SDK Web finaliza uma transação de leitura por meio de precondições verify.
  const verifies = [];
  for (const path of [jobPath,slidePath]) {
    const doc = await (await get(path,token)).json();
    verifies.push({verify:doc.name,currentDocument:{updateTime:doc.updateTime}});
  }
  const consistent = await localFetch(root+':commit',{method:'POST',headers:headers(token),body:JSON.stringify({writes:verifies})});
  assert.equal(consistent.status,200,await consistent.text());
  const jobFields = (revision,pending,removed=false) => ({revision:{integerValue:String(revision)},pending:{booleanValue:pending},removed:{booleanValue:removed}});
  assert.equal((await put(jobPath,jobFields(1,false),token)).status,200);
  await put(jobPath,jobFields(8,true));
  await put(slidePath,{...fields,revisaoEditorial:{integerValue:'7'}});
  assert.equal((await put(jobPath,jobFields(8,false),token)).status,403);
  await put(slidePath,{...fields,revisaoEditorial:{integerValue:'8'}});
  assert.equal((await put(jobPath,jobFields(8,false),token)).status,200);
  const removed = await localFetch(root+':commit',{method:'POST',headers:headers(token),body:JSON.stringify({writes:[
    {delete:database+'/documents/'+slidePath},
    {update:{name:database+'/documents/'+jobPath,fields:jobFields(9,true,true)}}
  ]})});
  assert.equal(removed.status,200,await removed.text());
  assert.equal((await put(jobPath,jobFields(9,false,true),token)).status,200);
  assert.equal((await put('curadoria/politica',{modo:s('claim')},token)).status,403);

  process.env.FIREBASE_PROJECT_ID=project;
  t.after(()=>{delete process.env.FIREBASE_PROJECT_ID;});
  // Executa a consulta e a projeção dos handlers contra as próprias regras.
  t.mock.method(globalThis,'fetch',(url,options)=>{
    const target=new URL(url);
    assert.equal(target.hostname,'firestore.googleapis.com');
    return localFetch('http://'+address+target.pathname+target.search,options);
  });
  const {publishedDocument}=require('../../netlify/functions/_shared/slide-publication.js');
  assert.equal(await publishedDocument(id),null);
  assert.equal((await put(slidePath,{...fields,status:s('ativa')})).status,200);
  assert.equal(await publishedDocument(id),id);
  assert.equal(await publishedDocument(id,id),id);
  assert.equal((await put(slidePath,{...fields,status:s('Ativa')})).status,200);
  assert.equal(await publishedDocument(id,id),null);
  const preview = require('../../netlify/functions/slide-asset.js').handler;
  const manifest = require('../../netlify/functions/assets-manifest.js').handler;
  const seed = 'laminas/a3oRvXvJpMKAtU2RE85q';
  const flat = { httpMethod:'GET', headers:{}, queryStringParameters:{file:'lamina-real1-preview.jpg'} };
  const containsPele = async () => JSON.parse((await manifest(flat)).body).assets.some(row => row.id === 'lamina-real1');
  await put(seed,{status:s('ativa'),imagemUrl:s('assets/histologia/lamina-real1.dzi')});
  assert.equal(await containsPele(),true);
  assert.equal((await preview(flat)).statusCode,200);
  await put(seed,{status:s('inativa'),imagemUrl:s('assets/histologia/lamina-real1.dzi')});
  assert.equal(await containsPele(),false);
  assert.equal((await preview(flat)).statusCode,403);
  const hinted = { ...flat, queryStringParameters:{ ...flat.queryStringParameters, doc:id } };
  await put(slidePath,{status:s('ativa'),imagemUrl:s('outra.dzi'),thumbnailUrl:s('lamina-real1-preview.jpg?v=2')});
  assert.equal((await preview(hinted)).statusCode,200);
  await put(slidePath,{status:s('ativa'),imagemUrl:s('outra.dzi')});
  assert.equal((await preview(hinted)).statusCode,403);
});
