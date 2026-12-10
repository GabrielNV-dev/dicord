/* Limpeza do Firestore: apaga chamadas antigas e tudo que pende delas, para o
   banco não crescer sem parar (cada chamada deixa candidatos ICE, atividades etc.).
   O Firestore NÃO apaga subcoleções sozinho quando se apaga o documento pai, então
   aqui as subcoleções vão primeiro e o documento da chamada por último. */
import { db } from "./firebase.js";
import { collection, doc, getDocs, deleteDoc, writeBatch, query, where, limit }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const CALL_SUBS = ["callerCandidates", "calleeCandidates", "activity"];
const CHUNK = 100;
const STALE_ACTIVE_MS = 3 * 3600 * 1000;   // "tocando/ativa" há mais de 3 h = esquecida
const ENDED = new Set(["ended", "declined"]);

// apaga todos os documentos de uma coleção (ou consulta), em lotes
export async function deleteAll(source) {
  let total = 0;
  for (;;) {
    const snap = await getDocs(query(source, limit(CHUNK)));
    if (snap.empty) return total;
    const batch = writeBatch(db);
    snap.docs.forEach(d => batch.delete(d.ref));
    await batch.commit();
    total += snap.size;
    if (snap.size < CHUNK) return total;
  }
}

// apaga uma chamada 1:1 inteira (candidatos, atividades e o próprio documento)
export async function purgeCall(id) {
  for (const sub of CALL_SUBS) await deleteAll(collection(db, "calls", id, sub));
  await deleteDoc(doc(db, "calls", id));
}

/* Varre as chamadas desta pessoa e apaga as que já acabaram.
   - como quem ligou ("from"): apaga encerradas/recusadas na hora;
   - como quem recebeu ("to"): só depois de 1 h (quem ligou normalmente já limpou);
   - qualquer uma ainda "tocando/ativa" há mais de 3 h é lixo de queda de rede/aba fechada.
   busyId() devolve o id da chamada em uso agora, que nunca é apagada. */
export async function sweepCalls(uid, busyId = () => null) {
  const now = Date.now();
  for (const [field, grace] of [["from", 60 * 1000], ["to", 3600 * 1000]]) {
    let snap;
    try { snap = await getDocs(query(collection(db, "calls"), where(field, "==", uid), limit(100))); }
    catch (e) { console.warn("Varredura de chamadas:", e); continue; }
    for (const d of snap.docs) {
      const data = d.data();
      const ts = data.createdAt?.toMillis?.();
      if (!ts || d.id === busyId()) continue;
      const age = now - ts;
      const dead = ENDED.has(data.status) ? age > grace : age > STALE_ACTIVE_MS;
      if (dead) await purgeCall(d.id).catch(e => console.warn("Não foi possível limpar a chamada", d.id, e));
    }
  }
}
