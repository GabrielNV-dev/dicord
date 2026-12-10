// Contadores que alimentam as insígnias (mensagens, voz, partidas, sons…).
// Tudo é guardado em stats/{uid}. Os números só sobem (as regras do Firestore conferem).
import { db } from "./firebase.js";
import { doc, getDoc, setDoc, onSnapshot, runTransaction, increment, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { state } from "./state.js";
import { toast } from "./utils.js";
import { sfx } from "./sound.js";
import { callInfo } from "./call.js";
import { roomInfo } from "./groupcall.js";
import { GAME_IDS, evaluate, unlockedIds, seenUpdate } from "./badges.js";

// limite por gravação (as regras recusam mais que isso)
const CAP = { msgs: 300, callMin: 60, calls: 10, sounds: 5, night: 1, days: 1 };
const FLUSH_MS = 60000;

const pending = {};
let unsub = null, flushTimer = null, tickTimer = null, acc = 0, wasInCall = false, seenDay = false;

const today = () => new Date().toLocaleDateString("sv");       // AAAA-MM-DD, no fuso local
const mineRef = () => doc(db, "stats", state.me.uid);

export function bump(key, by = 1) {
  if (!(key in CAP)) return;
  pending[key] = (pending[key] || 0) + by;
}

export async function flush() {
  if (!state.me) return;
  const keys = Object.keys(pending).filter(k => pending[k] > 0);
  if (!keys.length) return;
  const data = { updatedAt: serverTimestamp() }, sent = {};
  for (const k of keys) { sent[k] = Math.min(pending[k], CAP[k]); data[k] = increment(sent[k]); }
  keys.forEach(k => { pending[k] -= sent[k]; });
  try { await setDoc(mineRef(), data, { merge: true }); }
  catch (e) {
    console.warn("Estatísticas:", e);
    // recusada pelas regras do Firestore: tentar de novo a cada minuto só faz o contador "piscar" na tela
    if (e?.code !== "permission-denied") keys.forEach(k => { pending[k] += sent[k]; });
  }
}

/** Registra o resultado de uma partida (uma vez por partida, mesmo recarregando a página). */
export async function recordGame(game, key, result) {
  if (!state.me || !GAME_IDS.includes(game) || !key) return;
  const ref = mineRef();
  try {
    await runTransaction(db, async tx => {
      const cur = (await tx.get(ref)).data() || {};
      if (cur["lk_" + game] === key) return;
      const upd = { ["p_" + game]: (Number(cur["p_" + game]) || 0) + 1, ["lk_" + game]: key, updatedAt: serverTimestamp() };
      if (result === "w") upd["w_" + game] = (Number(cur["w_" + game]) || 0) + 1;
      tx.set(ref, upd, { merge: true });
    });
    if (game === "chess") loadRating();
  } catch (e) { console.warn("Resultado da partida:", e); }
}

/* ---------- leitura ---------- */
const cache = new Map();    // uid -> { at, s, rating }
export async function loadStats(uid, force = false) {
  const hit = cache.get(uid);
  if (!force && hit && Date.now() - hit.at < 20000) return hit;
  const [s, r] = await Promise.all([
    getDoc(doc(db, "stats", uid)).catch(() => null),
    getDoc(doc(db, "ratings", uid)).catch(() => null)
  ]);
  const rd = r?.data(), seasonOk = String(rd?.lastSid || "").startsWith("v400:");
  const out = { at: Date.now(), s: s?.data() || {}, rating: seasonOk ? Number(rd.rating) || 0 : 0 };
  cache.set(uid, out);
  return out;
}
async function loadRating() {
  const r = await loadStats(state.me.uid, true);
  if (state.me) { state.me.rating = r.rating; checkUnlocks(); }
}

/** Dados para calcular as insígnias de alguém. */
export const ctxOf = (user, since, extra, uid) => ({
  uid: uid || user?.uid || null,
  ageDays: since ? Math.max(0, (Date.now() - since.getTime()) / 864e5) : 0,
  s: extra?.s || {}, rating: extra?.rating || 0, user: user || {}
});

/* ---------- avisos de insígnia nova ---------- */
const seenKey = () => "papo-badges:" + state.me.uid;
export function checkUnlocks() {
  const me = state.me;
  // só confere quando perfil, contadores e rating já chegaram (senão avisaria "insígnia nova" à toa)
  if (!me || !me.profileLoaded || me.stats === undefined || me.rating === undefined) return;
  // leitura do cache ou gravação ainda não confirmada pelo servidor: os números podem mudar logo depois, então não avisa agora
  if (me.statsPending || me.statsFromCache) return;
  const c = ctxOf(me, me.since, { s: me.stats, rating: me.rating }, me.uid);
  const ids = unlockedIds(c);
  let prev = null;
  try { prev = JSON.parse(localStorage.getItem(seenKey()) || "null"); } catch (e) { /* ignora */ }
  const { next, fresh: freshIds } = seenUpdate(prev, ids);      // primeira vez neste aparelho: não enche a tela de avisos
  try { localStorage.setItem(seenKey(), JSON.stringify(next)); } catch (e) { /* ignora */ }
  document.dispatchEvent(new Event("badgeschange"));
  const fresh = evaluate(c).filter(x => x.done && freshIds.includes(x.b.id));
  fresh.forEach((x, i) => setTimeout(() => { toast(`${x.b.icon} Nova insígnia: ${x.b.name}`, 5000); if (!i) sfx("success"); }, i * 900));
}

/* ---------- ciclo de vida ---------- */
function inCall() { return !!(callInfo()?.connected || roomInfo()?.callId); }

function tick() {
  const now = inCall();
  if (now && !wasInCall) bump("calls");
  wasInCall = now;
  if (now && !document.hidden) { acc += 5; if (acc >= 60) { acc = 0; bump("callMin"); } }
}

async function dailyCheck(s) {
  if (seenDay || !state.me) return;
  seenDay = true;
  const day = today();
  const upd = {};
  if (s.lastDay !== day) { upd.days = increment(1); upd.lastDay = day; }
  const h = new Date().getHours();
  const nightKey = "papo-night:" + state.me.uid;
  if (h < 5 && localStorage.getItem(nightKey) !== day) { upd.night = increment(1); try { localStorage.setItem(nightKey, day); } catch (e) { /* ignora */ } }
  if (!Object.keys(upd).length) return;
  try { await setDoc(mineRef(), { ...upd, updatedAt: serverTimestamp() }, { merge: true }); }
  catch (e) { console.warn("Dia ativo:", e); }
}

export function initStats() {
  addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });
  document.addEventListener("profilechange", checkUnlocks);
}

export function startStats() {
  seenDay = false; acc = 0; wasInCall = false;
  unsub = onSnapshot(mineRef(), { includeMetadataChanges: true }, snap => {
    if (!state.me) return;
    state.me.stats = snap.data() || {};
    state.me.statsPending = snap.metadata.hasPendingWrites;
    state.me.statsFromCache = snap.metadata.fromCache;
    cache.delete(state.me.uid);
    dailyCheck(state.me.stats);
    checkUnlocks();
  }, e => console.warn("Estatísticas:", e));
  loadRating();
  tickTimer = setInterval(tick, 5000);
  flushTimer = setInterval(flush, FLUSH_MS);
}

export async function stopStats() {
  clearInterval(tickTimer); clearInterval(flushTimer);
  unsub?.(); unsub = null;
  await flush();
  Object.keys(pending).forEach(k => delete pending[k]);
}
