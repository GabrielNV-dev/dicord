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

const STALE_MS = 3 * 3600 * 1000;      // sessão sem mexer há 3 h = esquecida
const FRESH_MS = 90 * 1000;            // sessão criada há menos que isso abre sozinha para todos

let ctx = null;          // { key, path } da chamada atual
let unsub = null;
const slots = new Map(); // um por jogo aberto: id -> { id, def, sid, sess, inst, body }
let active = null;       // id do jogo na aba visível
const quittable = () => [...slots.values()].find(s => s.inst?.canQuit?.());
const refresh = () => slots.forEach(s => s.inst?.update(parse(s.sess), s.sess));
let ui = null;
let panelOpen = false;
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
  if (pipWindow) closeFloating();
  slots.forEach(s => s.inst?.destroy?.());
  slots.clear(); active = null; panelOpen = false;
  if (ui) { ui.panel.classList.add("hidden"); ui.pill.classList.add("hidden"); ui.body.replaceChildren(); }
  closePicker();
  paintLive();
}

/* ---------- sessão ---------- */
function parse(d) { try { return JSON.parse(d.data); } catch (e) { return null; } }

function dropSlot(id) {
  const s = slots.get(id);
  if (!s) return;
  s.inst?.destroy?.(); s.body.remove(); slots.delete(id);
  if (active === id) active = slots.keys().next().value || null;
  if (!slots.size) clearGame(); else paintPanel();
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
    slot?.inst?.destroy?.(); slot?.body.remove();
    slot = { id, def, sid: d.sid, sess: d, body: el("div", "act-game") };
    slots.set(id, slot);
    ui.body.append(slot.body);
    slot.inst = def.mount(slot.body, api(slot));
    const mine = d.by === state.me.uid;
    // não rouba a tela de quem já está jogando outra coisa
    if (mine || (fresh && !panelOpen)) { active = id; panelOpen = true; }
    active ||= id;
    if (!mine && fresh) { toast(`${d.byName} começou ${def.name}.`); sfx("open"); }
  }
  slot.sess = d;
  slot.inst.update(data, d);
  paintPanel();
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

function show(id) { active = id; panelOpen = true; closePicker(); paintPanel(); }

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

async function endActivity() {
  if (!ctx || !active) return;
  try { await deleteDoc(ref(active)); }
  catch (e) { console.warn(e); toast("Não foi possível encerrar a atividade."); }
}

/* ---------- tela ---------- */
function ensureUI() {
  if (ui) return ui;

  const panel = el("section", "act-panel hidden");
  panel.setAttribute("role", "dialog"); panel.setAttribute("aria-label", "Atividade");
  const head = el("header", "act-head");
  const icon = el("span", "act-ico"), titles = el("div", "act-titles"), title = el("b"), sub = el("small");
  titles.append(title, sub);
  const float = el("button", "act-hbtn", "Flutuar"); float.type = "button"; float.title = "Abrir em janela flutuante";
  const min = el("button", "act-hbtn", "Recolher"); min.type = "button"; min.title = "Recolher (a atividade continua)";
  const end = el("button", "act-hbtn danger", "Encerrar"); end.type = "button"; end.title = "Encerrar para todos";
  head.append(icon, titles, float, min, end);
  const body = el("div", "act-body");
  const tabs = el("nav", "act-tabs");
  panel.append(head, tabs, body);

  const pill = el("button", "act-pill hidden"); pill.type = "button";
  const pIcon = el("span", "act-pill-ico"), pText = el("span");
  pill.append(pIcon, pText);

  const pop = el("div", "act-pop hidden"); pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", "Atividades");

  document.body.append(panel, pill, pop);
  ui = { panel, tabs, icon, title, sub, body, float, min, end, pill, pIcon, pText, pop };

  // Arraste pela barra de título; os botões continuam clicáveis normalmente.
  let drag = null;
  const viewport = () => panel.ownerDocument.defaultView || window;
  const clamp = (x, y) => {
    const w = viewport();
    return {
      x: Math.max(8, Math.min(x, w.innerWidth - panel.offsetWidth - 8)),
      y: Math.max(8, Math.min(y, w.innerHeight - panel.offsetHeight - 8))
    };
  };
  head.addEventListener("pointerdown", e => {
    if (e.button !== 0 || e.target.closest("button")) return;
    const r = panel.getBoundingClientRect();
    panel.style.left = r.left + "px";
    panel.style.top = r.top + "px";
    panel.style.right = "auto";
    panel.style.animation = "none";
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: r.left, top: r.top };
    head.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  });
  head.addEventListener("pointermove", e => {
    if (!drag || drag.id !== e.pointerId) return;
    const pos = clamp(drag.left + e.clientX - drag.x, drag.top + e.clientY - drag.y);
    panel.style.left = pos.x + "px";
    panel.style.top = pos.y + "px";
  });
  const stopDrag = e => {
    if (drag?.id === e.pointerId) drag = null;
  };
  head.addEventListener("pointerup", stopDrag);
  head.addEventListener("pointercancel", stopDrag);

  float.onclick = () => toggleFloating();
  min.onclick = () => { if (pipWindow) closeFloating(); panelOpen = false; paintPanel(); };
  end.onclick = () => {
    const inst = slots.get(active)?.inst;
    if (inst?.canQuit?.()) {
      if (end.dataset.sure) { delete end.dataset.sure; end.textContent = "Encerrar"; return inst.quit(); }
      end.dataset.sure = "1"; end.textContent = "Perder a partida?";
      setTimeout(() => { delete end.dataset.sure; end.textContent = "Encerrar"; }, 3000);
      return;
    }
    if (end.dataset.sure) { delete end.dataset.sure; end.textContent = "Encerrar"; return endActivity(); }
    end.dataset.sure = "1"; end.textContent = "Confirmar?";
    setTimeout(() => { if (end.dataset.sure) { delete end.dataset.sure; end.textContent = "Encerrar"; } }, 3000);
  };
  document.addEventListener("click", e => {
    if (!ui.pop.classList.contains("hidden") && !e.target.closest(".act-pop, .act-trigger")) closePicker();
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape") closePicker(); });
  addEventListener("resize", () => { if (anchor && !ui.pop.classList.contains("hidden")) placePop(); });
  return ui;
}

function restoreFloating() {
  if (!ui?.panel || ui.panel.ownerDocument === document) {
    pipWindow = null;
    if (ui?.float) { ui.float.textContent = "Flutuar"; ui.float.title = "Abrir em janela flutuante"; }
    return;
  }
  ui.panel.classList.remove("floating");
  document.body.append(ui.panel);
  pipWindow = null;
  if (ui.float) { ui.float.textContent = "Flutuar"; ui.float.title = "Abrir em janela flutuante"; }
}

function closeFloating() {
  const w = pipWindow;
  pipWindow = null;
  if (w && !w.closed) w.close();
  restoreFloating();
}

async function toggleFloating() {
  if (pipWindow && !pipWindow.closed) { pipWindow.focus(); return; }
  const dpp = window.documentPictureInPicture;
  if (!dpp?.requestWindow) {
    return toast("Seu navegador não suporta janela flutuante. Use Chrome/Edge atualizado.");
  }
  try {
    const r = ui.panel.getBoundingClientRect();
    const w = await dpp.requestWindow({
      width: 420,
      height: 600
    });
    for (const node of document.head.querySelectorAll('link[rel="stylesheet"], style')) {
      const clone = node.cloneNode(true);
      if (clone.tagName === "LINK") clone.href = node.href;
      w.document.head.append(clone);
    }
    w.document.title = "Papo — Jogos";
    const theme = document.documentElement.getAttribute("data-theme") || "aurora";
    w.document.documentElement.setAttribute("data-theme", theme);
    w.document.body.setAttribute("data-theme", theme);
    w.document.body.style.margin = "0";
    w.document.body.style.minHeight = "100vh";
    w.document.body.style.background = "var(--panel)";
    w.document.body.style.color = "var(--text)";
    ui.panel.classList.add("floating");
    w.document.body.append(ui.panel);
    pipWindow = w;
    ui.float.textContent = "Voltar";
    ui.float.title = "Voltar para a aba principal";
    w.addEventListener("pagehide", restoreFloating, { once: true });
  } catch (e) {
    console.warn("Janela flutuante:", e);
    toast("Não foi possível abrir a janela flutuante.");
  }
}

function paintPanel() {
  const slot = slots.get(active);
  if (!ui || !slot) return;
  ui.panel.classList.toggle("hidden", !panelOpen);
  ui.pill.classList.toggle("hidden", panelOpen);
  ui.icon.textContent = slot.def.icon;
  ui.title.textContent = slot.def.name;
  ui.sub.textContent = `Iniciado por ${slot.sess.byName}`;
  ui.tabs.replaceChildren();
  let alert = null;
  slots.forEach(s => {
    s.body.hidden = s !== slot;
    const p = s.inst.pill?.(parse(s.sess)) || { text: "ao vivo" };
    if (p.attn) alert ||= { s, p };
    const b = el("button", "act-tab" + (s === slot ? " on" : "") + (p.attn ? " attn" : ""), `${s.def.icon} ${s.def.name}`);
    b.type = "button"; b.title = p.text; b.onclick = () => show(s.id);
    ui.tabs.append(b);
  });
  if (slots.size < GAMES.length) {
    const add = el("button", "act-tab act-trigger act-add", "+ Jogo"); add.type = "button";
    add.onclick = e => { e.stopPropagation(); openPicker(add); };
    ui.tabs.append(add);
  }
  const top = alert || { s: slot, p: slot.inst.pill?.(parse(slot.sess)) || { text: "ao vivo" } };
  ui.pIcon.textContent = top.s.def.icon;
  ui.pText.textContent = `${top.s.def.name} · ${top.p.text}`;
  ui.pill.classList.toggle("attn", !!alert);
  ui.pill.onclick = () => show(top.s.id);
  paintLive();
}

// marca os botões "Atividades" quando há algo rolando
function paintLive() {
  const on = !!slots.size;
  document.querySelectorAll(".act-trigger").forEach(b => b.classList.toggle("live", on));
}

/* ---------- menu de jogos ---------- */
let anchor = null;
let pipWindow = null;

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
  pop.append(el("p", "act-more", "Dá para deixar vários jogos abertos ao mesmo tempo."));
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
