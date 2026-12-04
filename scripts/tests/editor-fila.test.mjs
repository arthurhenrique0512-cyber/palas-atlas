import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as nextTurn} from 'node:timers/promises';

test('o formulário antigo, a conta fora da política e o recibo divergente preservam a edição vigente', async t => {
  const records = new Map(), nodes = new Map();
  let snapshot;
  const db = {
    collection(name) { return {
      doc(id) { return {id, path:name+'/'+id}; },
      where() { return {onSnapshot(fn) { snapshot=fn; return ()=>{}; }}; }
    }; },
    async runTransaction(callback) {
      const next = new Map(records);
      const result = await callback({
        get:async ref=>({exists:records.has(ref.path),data:()=>structuredClone(records.get(ref.path))}),
        set:(ref,value)=>next.set(ref.path,value),
        update:(ref,value)=>next.set(ref.path,{...next.get(ref.path),...value}),
        delete:ref=>next.delete(ref.path)
      });
      records.clear();
      for (const [key,value] of next) records.set(key,value);
      return result;
    }
  };
  const user = {getIdTokenResult:async()=>({claims:{admin:true},token:'local'}),getIdToken:async()=>'local'};
  globalThis.firebase = {apps:[{}],app:()=>({}),firestore:()=>db,auth:()=>({currentUser:user})};
  globalThis.window = {dispatchEvent(){}};
  globalThis.document = {getElementById(id){ if (!nodes.has(id)) nodes.set(id,{}); return nodes.get(id); }};
  t.after(()=>{ delete globalThis.firebase; delete globalThis.window; delete globalThis.document; });
  let permitted = true, receipt = 'conflict';
  t.mock.method(globalThis,'fetch',async (url,request)=>{
    assert.equal(url,'/api/sync-supabase');
    if (request.method === 'GET') return Response.json({curator:permitted},{status:permitted ? 200 : 401});
    const {laminaId,revision} = JSON.parse(request.body);
    if (receipt === 'conflict') return new Response(null,{status:409});
    return Response.json({success:true,laminaId,revision:receipt === 'incorrect' ? revision+1 : revision});
  });
  const {saveSlide,watchSlideSync} = await import('../../js/editor-sync.js');
  const ref = db.collection('laminas').doc('pele');
  records.set(ref.path,{nome:'Pele',status:'ativa'});
  const old = structuredClone(records.get(ref.path));
  await saveSlide(ref,'update',{status:'inativa'},0);
  await assert.rejects(saveSlide(ref,'update',{...old,descricaoHTML:'B'},0),{code:'editor/conflict'});
  permitted=false;
  await assert.rejects(saveSlide(ref,'update',{status:'ativa'},1),/autorizada/);
  assert.equal(records.get(ref.path).status,'inativa');
  const job = 'sincronizacaoLaminas/pele';
  assert.equal(records.get(job).revision,1);
  permitted=true;
  const stop = watchSlideSync(user);
  const original = records.get(ref.path);
  records.set(ref.path, { ...original, revisaoEditorial: 0 });
  snapshot({docs:[{id:'pele',data:()=>records.get(job)}]});
  await nextTurn();
  assert.match(nodes.get('slideSyncText').textContent, /diverge do documento/);
  assert.equal(records.get(job).pending, true);
  records.set(ref.path, original);
  nodes.get('retrySlideSync').onclick();
  snapshot({docs:[{id:'pele',data:()=>records.get(job)}]});
  await nextTurn();
  assert.match(nodes.get('slideSyncText').textContent,/divergente/);
  assert.equal(records.get(job).pending,true);
  receipt='incorrect';
  nodes.get('retrySlideSync').onclick();
  await nextTurn();
  assert.equal(records.get(job).pending,true);
  receipt='confirmed';
  nodes.get('retrySlideSync').onclick();
  await nextTurn();
  assert.equal(records.get(job).pending,false);
  snapshot({docs:[]});
  assert.match(nodes.get('slideSyncText').textContent,/Salvo por completo/);
  stop();
});
