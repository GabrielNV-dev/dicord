/* ==========================================================
   Atividades da chamada (jogos para jogar enquanto conversam).

   O botão "Atividades" aparece em toda chamada: ligação 1:1, ligação em
   grupo e canal de voz de servidor. Quem escolhe um jogo cria uma "sessão"
   que todos na mesma chamada recebem em tempo real.

   Onde fica a sessão (um documento por chamada):
     chamada 1:1      calls/{id}/activity/main
     ligação de grupo groups/{gid}/calls/{callId}/activity/main
     canal de voz     servers/{sid}/channels/{cid}/calls/main/activity/main

   activity/main = {
     sid       identifica a sessão (muda a cada jogo novo)
     game      id do jogo ("chess"...)
     by, byName, names   quem criou / nomes de quem já jogou
     data      estado do jogo, em JSON (texto)
     rev       sobe a cada mudança
     updatedAt
   }

   Todas as mudanças passam por uma transação (api.act), então dois toques
   ao mesmo tempo nunca estragam o estado. Os jogos ficam em js/games/.
   ========================================================== */
import { db } from "./firebase.js";
import { doc, collection, onSnapshot, setDoc, deleteDoc, getDoc, runTransaction, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $, toast } from "./utils.js";
import { state } from "./state.js";
import { sfx } from "./sound.js";
import { callInfo, hangup } from "./call.js";
import { roomInfo } from "./groupcall.js";
import { GAMES, gameById } from "./games/index.js";
import { recordGame } from "./stats.js";

const STALE_MS = 3 * 3600 * 1000;      // sessão sem mexer há 3 h = esquecida
const FRESH_MS = 90 * 1000;            // sessão criada há menos que isso abre sozinha para todos

let ctx = null;          // { key, path } da chamada atual
let unsub = null;
const slots = new Map(); // um por jogo aberto: id -> { id, def, sid, sess, inst, body }
const quittable = () => [...slots.values()].find(s => s.inst?.canQuit?.());
const refresh = () => slots.forEach(s => s.inst?.update(parse(s.sess), s.sess));
let ui = null;
let timer = null;
let warned = false;

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const ms = v => v?.toMillis?.() ?? Date.now();
const ref = id => doc(db, ...ctx.path.slice(0, -1), id);   // um documento por jogo

const GAMEPAD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 11h4M8 9v4M15 12h.01M18 10h.01"/><path d="M17.3 5H6.7a4 4 0 0 0-4 3.6C2.6 9.4 2 14.5 2 16a3 3 0 0 0 3 3c1 0 1.500-.5 2-1l1.400-1.400a2 2 0 0 1 1.400-.6h4.400a2 2 0 0 1 1.400.6L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.500-.6-6.600-.7-7.400A4 4 0 0 0 17.300 5z"/></svg>';

/* ---------- em que chamada estou? ---------- */
function currentContext() {
  const c = callInfo();
  if (c) return c.connected ? { key: "c:" + c.id, path: ["calls", c.id, "activity", "main"] } : null;
  const r = roomInfo();
  if (r && r.callId) return { key: "r:" + [...r.base, r.callId].join("/"), path: [...r.base, "calls", r.callId, "activity", "main"] };
  return null;
}

function sync() {
  const next = state.me ? currentContext() : null;
  if ((next?.key || null) === (ctx?.key || null)) return;
  if (ctx?.key.startsWith("r:")) markLeft();      // saí da ligação em grupo no meio da partida
  teardown();
  ctx = next;
  if (!ctx) return;
  warned = false;
  if (ctx.key.startsWith("r:")) unsubPeers = onSnapshot(collection(db, ...ctx.path.slice(0, -2), "peers"),
    s => { present = new Set(s.docs.map(d => d.id)); }, e => console.warn("Presença:", e));
  const subs = GAMES.map(def => onSnapshot(ref(def.id), snap => onSession(def, snap), err => {
    console.warn("Atividades:", err);
    if (!warned) { warned = true; toast("Sem permissão para atividades. Publique as regras novas do Firestore (firestore.rules)."); }
  }));
  unsub = () => subs.forEach(u => u());
}

function teardown() {
  unsub?.(); unsub = null;
  unsubPeers?.(); unsubPeers = null; present = null; gone.clear();
  clearGame();
  ctx = null;
}

function clearGame() {
  [...slots.keys()].forEach(dropSlot);
  closePicker();
  paintLive();
}

/* ---------- sessão ---------- */
function parse(d) { try { return JSON.parse(d.data); } catch (e) { return null; } }

function dropSlot(id) {
  const s = slots.get(id);
  if (!s) return;
  closeFloating(s);
  s.inst?.destroy?.(); s.panel.remove(); s.pill.remove(); slots.delete(id);
  paintLive();
}

function onSession(def, snap) {
  const id = def.id;
  if (!snap.exists()) {
    if (slots.has(id)) toast(`${def.name} foi encerrado.`);
    return dropSlot(id);
  }
  const d = snap.data({ serverTimestamps: "estimate" });
  if (Date.now() - ms(d.updatedAt) > STALE_MS) return dropSlot(id);   // esquecida
  const data = parse(d);
  if (!data) return;
  const fresh = Date.now() - ms(d.updatedAt) < FRESH_MS;
  ensureUI();
  let slot = slots.get(id);
  if (!slot || slot.sid !== d.sid) {
    if (!slot) { slot = makeWindow(def); slots.set(id, slot); }
    slot.inst?.destroy?.();
    const body = el("div", "act-body");
    slot.body.replaceWith(body);
    Object.assign(slot, { body, sid: d.sid, sess: d });
    slot.inst = def.mount(body, api(slot));
    const mine = d.by === state.me.uid;
    slot.open = mine || fresh;
    if (slot.open) front(slot);
    if (!mine && fresh) { toast(`${d.byName} começou ${def.name}.`); sfx("open"); }
  }
  slot.sess = d;
  slot.inst.update(data, d);
  paintSlot(slot);
}

/* ---------- presença e abandono ---------- */
let unsubPeers = null, present = null;
const gone = new Map();                 // uid -> desde quando sumiu da ligação
const GONE_MS = 15000;                  // tolerância para queda rápida ou recarregar
const LEFT = "papo-abandono";
function isGone(uid) {
  if (!present || present.has(uid)) { gone.delete(uid); return false; }
  if (!gone.has(uid)) {
    gone.set(uid, Date.now());
    setTimeout(refresh, GONE_MS + 200);
  }
  return Date.now() - gone.get(uid) >= GONE_MS;
}
// anota a derrota no aparelho (funciona mesmo fechando a aba) e aplica assim que der
function markLeft() {
  const slot = quittable(), opponent = slot?.inst.opponent();
  if (!opponent || !state.me) return;
  try { localStorage.setItem(LEFT, JSON.stringify({ uid: state.me.uid, opponent, key: SEASON + slot.sid + ":" + (parse(slot.sess)?.n || 1) })); } catch (e) {}
  setTimeout(applyLeft, 500);
}
async function applyLeft() {
  try {
    const p = JSON.parse(localStorage.getItem(LEFT) || "null");
    if (!p || p.uid !== state.me?.uid) return;
    const other = await getRating(p.opponent), r = doc(db, "ratings", p.uid);
    await runTransaction(db, async tx => {
      const old = current((await tx.get(r)).data());
      if (old.lastSid !== p.key) tx.set(r, nextRecord(old, other, 0, p.key));
    });
    localStorage.removeItem(LEFT);
  } catch (e) { console.warn("Abandono:", e); }
}
function nextRecord(old, opponentRating, score, key) {
  const rating = Math.max(100, Math.round(Number(old.rating) || START_RATING));
  const expected = 1 / (1 + 10 ** ((opponentRating - rating) / 400));
  const n = k => Number(old[k]) || 0;
  return {
    rating: Math.max(100, Math.round(rating + RATING_K * (score - expected))),
    games: n("games") + 1, wins: n("wins") + (score === 1 ? 1 : 0),
    draws: n("draws") + (score === 0.5 ? 1 : 0), losses: n("losses") + (score === 0 ? 1 : 0),
    lastSid: key, updatedAt: serverTimestamp()
  };
}

const START_RATING = 400;
// registros sem esta marca são da escala antiga (1200) e recomeçam em 400.
// Vai dentro de lastSid para não exigir mudança nas regras do Firestore.
const SEASON = "v400:";
const current = d => String(d?.lastSid || "").startsWith(SEASON) ? d : {};
const RATING_K = 32;

async function getRating(uid) {
  if (!uid) return START_RATING;
  try {
    const snap = await getDoc(doc(db, "ratings", uid));
    return Math.max(100, Math.round(Number(current(snap.data()).rating) || START_RATING));
  } catch (e) {
    console.warn("Rating:", e);
    return START_RATING;
  }
}

// Cada jogador grava apenas o próprio rating. O sid da partida impede pontuar duas vezes.
async function recordRating(slot, { winner, whiteUid, blackUid }) {
  const me = state.me;
  if (!me || !ctx || !slot.sess || !whiteUid || !blackUid || ![whiteUid, blackUid].includes(me.uid)) return null;
  
  const mine = me.uid;
  const opponent = mine === whiteUid ? blackUid : whiteUid;
  const score = winner ? (winner === (mine === whiteUid ? "w" : "b") ? 1 : 0) : 0.5;
  const opponentRating = await getRating(opponent);
  const ratingRef = doc(db, "ratings", mine);
  const sid = slot.sid, sessionRef = ref(slot.id);   // guardados: a chamada pode acabar no meio
  const key = SEASON + sid + ":" + (parse(slot.sess)?.n || 1);   // cada revanche pontua
  let result = null;

  await runTransaction(db, async tx => {
    const old = current((await tx.get(ratingRef)).data());
    const sessionSnap = await tx.get(sessionRef);
    if (!sessionSnap.exists() || sessionSnap.data().sid !== sid) return;
    if (old.lastSid === key || sessionSnap.data().rated?.[mine] === key) {
      result = Number(old.rating) || START_RATING;
      return;
    }
    const record = nextRecord(old, opponentRating, score, key);
    tx.set(ratingRef, record);
    tx.update(sessionRef, { rated: { ...(sessionSnap.data().rated || {}), [mine]: key }, updatedAt: serverTimestamp() });
    result = record.rating;
  });
  return result;
}

function api(slot) {
  return {
    get me() { return state.me; },
    getRating, isGone, toast, sfx,
    recordRating: args => recordRating(slot, args),
    // conta a partida nas estatísticas/insígnias: result = "w" | "l" | "d"; round diferencia revanches
    recordResult: (result, round = "") => recordGame(slot.id, slot.sid + ":" + round, result),
    act: fn => act(slot, fn)
  };
}

// muda o estado do jogo com segurança (transação). fn(estado, sessão) -> novo estado | null
async function act(slot, fn) {
  if (!ctx) return false;
  const r = ref(slot.id), me = state.me;
  return runTransaction(db, async tx => {
    const s = await tx.get(r);
    if (!s.exists()) return false;
    const cur = s.data();
    if (cur.sid !== slot.sid) return false;
    const next = fn(JSON.parse(cur.data), cur);
    if (!next) return false;
    tx.update(r, {
      data: JSON.stringify(next),
      names: { ...(cur.names || {}), [me.uid]: me.username },
      rev: (cur.rev || 0) + 1,
      updatedAt: serverTimestamp()
    });
    return true;
  });
}

function show(id) {
  const s = slots.get(id);
  closePicker();
  if (!s) return;
  if (s.win && !s.win.closed) return s.win.focus();
  s.open = true; front(s); paintSlot(s);
}

async function start(def) {
  closePicker();
  if (!ctx) return toast("Entre em uma chamada para usar as atividades.");
  if (slots.has(def.id)) return show(def.id);
  const me = state.me, r = ref(def.id);
  try {
    await runTransaction(db, async tx => {
      const s = await tx.get(r);            // se alguém abriu no mesmo instante, não sobrescreve
      if (s.exists() && Date.now() - ms(s.data().updatedAt) < STALE_MS) return;
      tx.set(r, {
        sid: rid(), game: def.id, by: me.uid, byName: me.username,
        names: { [me.uid]: me.username },
        data: JSON.stringify(def.init(me)), rated: {}, rev: 1, updatedAt: serverTimestamp()
      });
    });
    if (slots.has(def.id)) show(def.id);
  } catch (e) {
    console.error(e);
    toast("Não foi possível iniciar. Confira se publicou as regras novas do Firestore.");
  }
}

async function endActivity(id) {
  if (!ctx) return;
  try { await deleteDoc(ref(id)); }
  catch (e) { console.warn(e); toast("Não foi possível encerrar a atividade."); }
}

/* ---------- tela: uma janela por jogo ---------- */
function ensureUI() {
  if (ui) return ui;
  const pills = el("div", "act-pills");
  const pop = el("div", "act-pop hidden"); pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", "Atividades");
  document.body.append(pills, pop);
  ui = { pills, pop };
  document.addEventListener("click", e => {
    if (!ui.pop.classList.contains("hidden") && !e.target.closest(".act-pop, .act-trigger")) closePicker();
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape") closePicker(); });
  addEventListener("resize", () => { if (anchor && !ui.pop.classList.contains("hidden")) placePop(); });
  addEventListener("pagehide", () => slots.forEach(closeFloating));
  return ui;
}

const front = slot => slots.forEach(s => { s.panel.style.zIndex = s === slot ? 1155 : 1150; });

function makeWindow(def) {
  const panel = el("section", "act-panel hidden");
  panel.setAttribute("role", "dialog"); panel.setAttribute("aria-label", def.name);
  const head = el("header", "act-head"), titles = el("div", "act-titles"), sub = el("small");
  titles.append(el("b", "", def.name), sub);
  const btn = (text, cls) => { const b = el("button", cls, text); b.type = "button"; return b; };
  const float = btn("Flutuar", "act-hbtn"), min = btn("Recolher", "act-hbtn"), end = btn("Encerrar", "act-hbtn danger");
  head.append(el("span", "act-ico", def.icon), titles, float, min, end);
  const body = el("div", "act-body");
  panel.append(head, body);
  const pill = btn("", "act-pill hidden"), pText = el("span");
  pill.append(el("span", "act-pill-ico", def.icon), pText);
  document.body.append(panel);
  ui.pills.append(pill);
  // cada janela nasce um pouco deslocada para não cobrir a outra
  const k = GAMES.indexOf(def);
  if (k && innerWidth > 720) { panel.style.right = 16 + k * 48 + "px"; panel.style.top = 16 + k * 24 + "px"; }

  const slot = { id: def.id, def, panel, body, sub, float, pill, pText, open: false, win: null, inst: null };

  // arraste pela barra de título
  let drag = null;
  panel.addEventListener("pointerdown", () => front(slots.get(def.id)), true);
  head.addEventListener("pointerdown", e => {
    if (slot.win || e.button !== 0 || e.target.closest("button")) return;
    const r = panel.getBoundingClientRect();
    Object.assign(panel.style, { left: r.left + "px", top: r.top + "px", right: "auto", animation: "none" });
    drag = { id: e.pointerId, x: e.clientX - r.left, y: e.clientY - r.top };
    head.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  });
  head.addEventListener("pointermove", e => {
    if (drag?.id !== e.pointerId) return;
    panel.style.left = Math.max(8, Math.min(e.clientX - drag.x, innerWidth - panel.offsetWidth - 8)) + "px";
    panel.style.top = Math.max(8, Math.min(e.clientY - drag.y, innerHeight - panel.offsetHeight - 8)) + "px";
  });
  head.onpointerup = head.onpointercancel = () => { drag = null; };

  float.onclick = () => slot.win ? closeFloating(slot) : openFloating(slot);
  min.onclick = () => { closeFloating(slot); slot.open = false; paintSlot(slot); };
  pill.onclick = () => show(def.id);
  const reset = () => { delete end.dataset.sure; end.textContent = "Encerrar"; };
  end.onclick = () => {
    const quit = slot.inst?.canQuit?.();
    if (end.dataset.sure) { reset(); return quit ? slot.inst.quit() : endActivity(def.id); }
    end.dataset.sure = "1"; end.textContent = quit ? "Perder a partida?" : "Confirmar?";
    setTimeout(reset, 3000);
  };
  return slot;
}

function closeFloating(slot) {
  const w = slot.win;
  if (!w) return;
  slot.win = null;
  slot.panel.classList.remove("floating");
  document.body.append(slot.panel);
  slot.float.textContent = "Flutuar";
  if (!w.closed) w.close();
}

// A janela "sempre no topo" do navegador é uma só: os outros jogos abrem em pop-up comum.
async function openFloating(slot) {
  const dpp = window.documentPictureInPicture;
  const usePip = dpp?.requestWindow && ![...slots.values()].some(s => s.pip && s.win);
  try {
    const w = usePip
      ? await dpp.requestWindow({ width: 420, height: 600 })
      : window.open("", "papo-" + slot.id, "popup,width=420,height=600");
    if (!w) return toast("O navegador bloqueou o pop-up. Permita pop-ups para este site.");
    w.document.head.replaceChildren();
    for (const node of document.head.querySelectorAll('link[rel="stylesheet"], style')) {
      const clone = node.cloneNode(true);
      if (clone.tagName === "LINK") clone.href = node.href;
      w.document.head.append(clone);
    }
    w.document.title = `Papo — ${slot.def.name}`;
    const theme = document.documentElement.getAttribute("data-theme") || "aurora";
    w.document.documentElement.setAttribute("data-theme", theme);
    w.document.body.setAttribute("data-theme", theme);
    Object.assign(w.document.body.style, { margin: "0", minHeight: "100vh", background: "var(--panel)", color: "var(--text)" });
    slot.panel.classList.add("floating");
    w.document.body.replaceChildren(slot.panel);
    slot.win = w; slot.pip = !!usePip;
    slot.float.textContent = "Voltar";
    w.addEventListener("pagehide", () => { if (slot.win === w) closeFloating(slot); }, { once: true });
  } catch (e) {
    console.warn("Janela flutuante:", e);
    toast("Não foi possível abrir a janela flutuante.");
  }
}

function paintSlot(slot) {
  slot.panel.classList.toggle("hidden", !slot.open);
  slot.pill.classList.toggle("hidden", slot.open);
  slot.sub.textContent = `Iniciado por ${slot.sess.byName}`;
  const p = slot.inst.pill?.(parse(slot.sess)) || { text: "ao vivo" };
  slot.pText.textContent = `${slot.def.name} · ${p.text}`;
  slot.pill.classList.toggle("attn", !!p.attn);
  paintLive();
}

// marca os botões "Atividades" quando há algo rolando
function paintLive() {
  const on = !!slots.size;
  document.querySelectorAll(".act-trigger").forEach(b => b.classList.toggle("live", on));
}

/* ---------- menu de jogos ---------- */
let anchor = null;

function openPicker(btn) {
  ensureUI();
  if (!ctx) return toast("Entre em uma chamada para usar as atividades.");
  anchor = btn;
  const pop = ui.pop;
  pop.replaceChildren();
  const head = el("div", "act-pop-head");
  head.append(el("b", "", "🎮 Jogos"), el("small", "", "Escolha um para jogar com a chamada"));
  pop.append(head);
  for (const def of GAMES) {
    const b = el("button", "act-card act-" + def.id); b.type = "button";
    const ic = el("span", "act-card-ico", def.icon), tx = el("span", "act-card-tx");
    tx.append(el("b", "", def.name), el("small", "", def.blurb), el("em", "act-tag", "2 jogadores"));
    b.append(ic, tx, el("span", "act-play", slots.has(def.id) ? "Abrir" : "Jogar"));
    b.onclick = () => start(def);
    pop.append(b);
  }
  pop.append(el("p", "act-more", "Cada jogo abre na sua própria janela."));
  pop.classList.remove("hidden");
  placePop();
}

function placePop() {
  const p = ui.pop, r = anchor?.getBoundingClientRect();
  p.style.visibility = "hidden";
  const w = p.offsetWidth, h = p.offsetHeight;
  if (!r || !r.width) {
    p.style.left = Math.max(8, (innerWidth - w) / 2) + "px";
    p.style.top = Math.max(8, (innerHeight - h) / 2) + "px";
  } else {
    p.style.left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8) + "px";
    const above = r.top - h - 10;
    p.style.top = (above >= 8 ? above : Math.min(r.bottom + 10, innerHeight - h - 8)) + "px";
  }
  p.style.visibility = "";
}

function closePicker() { ui?.pop.classList.add("hidden"); }

/* ---------- ligar tudo ---------- */
export function initActivities() {
  // desligar a chamada 1:1 no meio da partida: desiste primeiro, para o outro receber a vitória
  let sure = 0;
  document.addEventListener("click", async e => {
    const slot = quittable();
    if (!e.target.closest?.("#c-end") || !slot) return;
    e.stopPropagation();
    if (Date.now() - sure > 4000) { sure = Date.now(); return toast("Sair agora conta como derrota. Clique de novo para confirmar."); }
    markLeft();
    await Promise.race([slot.inst.quit(), new Promise(r => setTimeout(r, 3000))]);
    setTimeout(hangup, 1200);
  }, true);
  addEventListener("beforeunload", e => { if (quittable()) { e.preventDefault(); e.returnValue = ""; } });
  addEventListener("pagehide", markLeft, true);   // antes de a chamada ser desfeita
  for (const id of ["c-act", "vp-act"]) {
    const b = $(id);
    b.classList.add("act-trigger");
    b.onclick = e => { e.stopPropagation(); ensureUI(); ui.pop.classList.contains("hidden") ? openPicker(b) : closePicker(); };
  }
  // o botão da ligação em grupo é criado em groupcall.js e avisa por evento
  document.addEventListener("openactivities", e => {
    ensureUI();
    ui.pop.classList.contains("hidden") ? openPicker(e.detail?.anchor || null) : closePicker();
  });
  for (const ev of ["callchange", "callphase", "groupcallchange"]) document.addEventListener(ev, sync);
}

export function startActivities() {
  applyLeft();
  sync();
  clearInterval(timer);
  timer = setInterval(sync, 1000);     // a chamada 1:1 só vira "conectada" depois de um tempo; a sala do grupo ganha id depois de entrar
}

export function stopActivities() {
  clearInterval(timer); timer = null;
  teardown();
}
