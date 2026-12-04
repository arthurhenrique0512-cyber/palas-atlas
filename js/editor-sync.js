import { db } from './firebase-config.js';
import { requireCuratorSession } from './curator.js?v=20261203';

// A revisão fica no Firestore mesmo depois de excluir a lâmina, para ordenar novas tentativas.
const jobs = () => db.collection('sincronizacaoLaminas');
export async function saveSlide(doc, operation, data = {}, expectedRevision = 0) {
  await requireCuratorSession(firebase.auth().currentUser);
  await db.runTransaction(async tx => {
    const job = jobs().doc(doc.id);
    const previous = await tx.get(job);
    const existing = await tx.get(doc);
    if (operation === 'create' ? existing.exists :
        !existing.exists || (existing.data().revisaoEditorial ?? 0) !== expectedRevision) {
      const error = new Error('Outra edição alterou ou retirou esta lâmina. Reabra o registro antes de salvar.');
      error.code = 'editor/conflict';
      throw error;
    }
    const revision = (previous.data()?.revision || 0) + 1;
    if (operation === 'delete') tx.delete(doc);
    else if (operation === 'create') tx.set(doc, { ...data, id: doc.id, revisaoEditorial: revision });
    else tx.update(doc, { ...data, revisaoEditorial: revision });
    tx.set(job, {
      revision,
      pending: true, removed: operation === 'delete',
      name: data.nome || existing?.data()?.nome || doc.id
    });
  });
}

function assertQueuedSlide(snapshot, job) {
  if (job.removed ? snapshot.exists : !snapshot.exists || snapshot.data().revisaoEditorial !== job.revision) {
    throw new Error('A revisão da fila diverge do documento no Firestore. Confira a edição antes de repetir.');
  }
}

async function sendRevision(id, expected, user) {
  const job = jobs().doc(id);
  const slideRef = db.collection('laminas').doc(id);
  const payload = await db.runTransaction(async tx => {
    const current = (await tx.get(job)).data();
    if (!current?.pending || current.revision !== expected) return null;
    const slide = await tx.get(slideRef);
    assertQueuedSlide(slide, current);
    if (current.removed) return { laminaId: id, revision: expected, removed: true };
    return { laminaId: id, revision: expected, laminaData: slide.data() };
  });
  if (!payload) return;
  const token = await user.getIdToken();
  const response = await fetch('/api/sync-supabase', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(20000)
  });
  if (response.status === 409) throw new Error('O Supabase contém uma revisão divergente. Confira os dois bancos antes de repetir.');
  const receipt = response.ok && await response.json();
  if (!receipt?.success || receipt.laminaId !== id || receipt.revision !== expected) throw new Error('Sincronização indisponível.');
  await db.runTransaction(async tx => {
    const current = (await tx.get(job)).data();
    if (current?.pending && current.revision === expected) {
      assertQueuedSlide(await tx.get(slideRef), current);
      tx.update(job, { pending: false });
    }
  });
}

export function watchSlideSync(user) {
  const panel = document.getElementById('slideSyncStatus');
  const message = document.getElementById('slideSyncText');
  const retry = document.getElementById('retrySlideSync');
  const attempted = new Map();
  let pending = [], active = true, seen = false;
  function render() {
    if (!active) return;
    const failed = pending.filter(j => attempted.get(j.id)?.failed);
    panel.hidden = !seen && !pending.length;
    retry.hidden = !failed.length;
    message.textContent = failed.length
      ? failed.map(j => j.name + ' — ' + attempted.get(j.id).failed).join(' · ')
      : pending.length ? 'Sincronização pendente: ' + pending.map(j => j.name).join(', ') : 'Salvo por completo.';
  }
  function send(j) {
    if (!active || attempted.get(j.id)?.revision === j.revision) return;
    const attempt = { revision: j.revision, failed: false };
    attempted.set(j.id, attempt);
    sendRevision(j.id, j.revision, user).catch(error => { attempt.failed = error.message || 'Sincronização pendente.'; render(); });
  }
  retry.onclick = () => {
    for (const j of pending) if (attempted.get(j.id)?.failed) { attempted.delete(j.id); send(j); }
    render();
  };
  const unsubscribe = jobs().where('pending', '==', true).onSnapshot(snapshot => {
    pending = snapshot.docs.map(d => ({ ...d.data(), id: d.id }));
    if (pending.length) seen = true;
    const ids = new Set(pending.map(j => j.id));
    for (const id of attempted.keys()) if (!ids.has(id)) attempted.delete(id);
    pending.forEach(send);
    render();
  }, () => {
    if (!active) return;
    panel.hidden = false;
    message.textContent = 'Falha ao consultar as sincronizações. Reabra o painel para tentar novamente.';
    retry.hidden = true;
  });
  return () => { active = false; unsubscribe(); retry.onclick = null; panel.hidden = true; };
}
