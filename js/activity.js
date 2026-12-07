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
import { doc, onSnapshot, setDoc, deleteDoc, getDoc, runTransaction, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $, toast } from "./utils.js";
import { state } from "./state.js";
import { sfx } from "./sound.js";
import { callInfo } from "./call.js";
import { roomInfo } from "./groupcall.js";
import { GAMES, gameById } from "./games/index.js";

const STALE_MS = 3 * 3600 * 1000;      // sessão sem mexer há 3 h = esquecida
const FRESH_MS = 90 * 1000;            // sessão criada há menos que isso abre sozinha para todos

let ctx = null;          // { key, path } da chamada atual
let unsub = null;
let sess = null;         // último documento recebido
let game = null;         // { def, sid, inst }
let ui = null;
let panelOpen = false;
let timer = null;
let warned = false;

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const ms = v => v?.toMillis?.() ?? Date.now();
const ref = () => doc(db, ...ctx.path);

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
  teardown();
  ctx = next;
  if (!ctx) return;
  warned = false;
  unsub = onSnapshot(ref(), onSession, err => {
    console.warn("Atividades:", err);
    if (!warned) { warned = true; toast("Sem permissão para atividades. Publique as regras novas do Firestore (firestore.rules)."); }
  });
}

function teardown() {
  unsub?.(); unsub = null;
  clearGame();
  ctx = null;
}

function clearGame() {
  if (pipWindow) closeFloating();
  game?.inst?.destroy?.();
  game = null; sess = null; panelOpen = false;
  if (ui) { ui.panel.classList.add("hidden"); ui.pill.classList.add("hidden"); ui.body.replaceChildren(); }
  closePicker();
  paintLive();
}

/* ---------- sessão ---------- */
function parse(d) { try { return JSON.parse(d.data); } catch (e) { return null; } }

function onSession(snap) {
  if (!snap.exists()) {
    if (sess) toast("A atividade foi encerrada.");
    return clearGame();
  }
  const d = snap.data({ serverTimestamps: "estimate" });
  if (Date.now() - ms(d.updatedAt) > STALE_MS) return clearGame();   // esquecida: trata como se não existisse
  const data = parse(d);
  const def = gameById(d.game);
  const fresh = Date.now() - ms(d.updatedAt) < FRESH_MS;
  ensureUI();

  if (!game || game.sid !== d.sid) {
    const first = !sess || sess.sid !== d.sid;
    game?.inst?.destroy?.();
    ui.body.replaceChildren();
    sess = d;
    game = { def, sid: d.sid, inst: null };
    if (def && data) game.inst = def.mount(ui.body, api());
    else ui.body.append(el("p", "act-empty", "Esta atividade não é suportada nesta versão do Papo."));
    ui.icon.textContent = def?.icon || "🎮";
    ui.title.textContent = def?.name || "Atividade";
    panelOpen = first && (fresh || d.by === state.me.uid);
    if (first && d.by !== state.me.uid && fresh) { toast(`${d.byName} começou ${def?.name || "uma atividade"}.`); sfx("open"); }
  }
  sess = d;
  ui.sub.textContent = `Iniciado por ${d.byName}`;
  if (data) game.inst?.update(data, d);
  paintPanel();
}

const START_RATING = 1200;
const RATING_K = 32;

async function getRating(uid) {
  if (!uid) return START_RATING;
  try {
    const snap = await getDoc(doc(db, "ratings", uid));
    return snap.exists() ? Math.max(100, Math.round(Number(snap.data().rating) || START_RATING)) : START_RATING;
  } catch (e) {
    console.warn("Rating:", e);
    return START_RATING;
  }
}

// Cada jogador grava apenas o próprio rating. O sid da partida impede pontuar duas vezes.
async function recordRating({ winner, whiteUid, blackUid }) {
  const me = state.me;
  if (!me || !game || !sess || !whiteUid || !blackUid || ![whiteUid, blackUid].includes(me.uid)) return null;
  if (sess.rated?.[me.uid]) return getRating(me.uid);

  const mine = me.uid;
  const opponent = mine === whiteUid ? blackUid : whiteUid;
  const score = winner ? (winner === (mine === whiteUid ? "w" : "b") ? 1 : 0) : 0.5;
  const opponentRating = await getRating(opponent);
  const ratingRef = doc(db, "ratings", mine);
  const sid = game.sid;
  let result = null;

  await runTransaction(db, async tx => {
    const ratingSnap = await tx.get(ratingRef);
    const sessionSnap = await tx.get(ref());
    if (!sessionSnap.exists() || sessionSnap.data().sid !== sid) return;
    const old = ratingSnap.exists() ? ratingSnap.data() : {};
    if (old.lastSid === sid || sessionSnap.data().rated?.[mine]) {
      result = Math.max(100, Math.round(Number(old.rating) || START_RATING));
      return;
    }
    const rating = Math.max(100, Math.round(Number(old.rating) || START_RATING));
    const expected = 1 / (1 + 10 ** ((opponentRating - rating) / 400));
    const nextRating = Math.max(100, Math.round(rating + RATING_K * (score - expected)));
    const games = Number(old.games) || 0;
    const wins = Number(old.wins) || 0;
    const draws = Number(old.draws) || 0;
    const losses = Number(old.losses) || 0;
    tx.set(ratingRef, {
      rating: nextRating, games: games + 1,
      wins: wins + (score === 1 ? 1 : 0),
      draws: draws + (score === 0.5 ? 1 : 0),
      losses: losses + (score === 0 ? 1 : 0),
      lastSid: sid, updatedAt: serverTimestamp()
    }, { merge: true });
    tx.update(ref(), {
      rated: { ...(sessionSnap.data().rated || {}), [mine]: true },
      updatedAt: serverTimestamp()
    });
    result = nextRating;
  });
  return result;
}

function api() {
  return {
    get me() { return state.me; },
    getRating, recordRating, act, toast, sfx
  };
}

// muda o estado do jogo com segurança (transação). fn(estado, sessão) -> novo estado | null
async function act(fn) {
  if (!ctx || !game) return false;
  const r = ref(), sid = game.sid, me = state.me;
  return runTransaction(db, async tx => {
    const s = await tx.get(r);
    if (!s.exists()) return false;
    const cur = s.data();
    if (cur.sid !== sid) return false;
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

async function start(def) {
  closePicker();
  if (!ctx) return toast("Entre em uma chamada para usar as atividades.");
  const me = state.me;
  try {
    await setDoc(ref(), {
      sid: rid(), game: def.id, by: me.uid, byName: me.username,
      names: { [me.uid]: me.username },
      data: JSON.stringify(def.init(me)), rated: {}, rev: 1, updatedAt: serverTimestamp()
    });
  } catch (e) {
    console.error(e);
    toast("Não foi possível iniciar. Confira se publicou as regras novas do Firestore.");
  }
}

async function endActivity() {
  if (!ctx) return;
  try { await deleteDoc(ref()); }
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
  panel.append(head, body);

  const pill = el("button", "act-pill hidden"); pill.type = "button";
  const pIcon = el("span", "act-pill-ico"), pText = el("span");
  pill.append(pIcon, pText);

  const pop = el("div", "act-pop hidden"); pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", "Atividades");

  document.body.append(panel, pill, pop);
  ui = { panel, icon, title, sub, body, float, min, end, pill, pIcon, pText, pop };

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
  pill.onclick = () => { panelOpen = true; paintPanel(); };
  end.onclick = () => {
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
      width: Math.max(380, Math.round(r.width)),
      height: Math.max(300, Math.round(r.height))
    });
    for (const node of document.head.querySelectorAll('link[rel="stylesheet"], style')) {
      const clone = node.cloneNode(true);
      if (clone.tagName === "LINK") clone.href = node.href;
      w.document.head.append(clone);
    }
    w.document.title = "Papo — Xadrez";
    const theme = document.documentElement.getAttribute("data-theme") || "aurora";
    w.document.documentElement.setAttribute("data-theme", theme);
    w.document.body.setAttribute("data-theme", theme);
    w.document.body.style.margin = "0";
    w.document.body.style.minHeight = "100vh";
    w.document.body.style.background = "#14112a";
    w.document.body.style.color = "#ece9ff";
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
  if (!ui || !game) return;
  ui.panel.classList.toggle("hidden", !panelOpen);
  ui.pill.classList.toggle("hidden", panelOpen);
  const data = sess && parse(sess);
  const p = (data && game.inst?.pill?.(data)) || { text: "ao vivo", attn: false };
  ui.pIcon.textContent = game.def?.icon || "🎮";
  ui.pText.textContent = `${game.def?.name || "Atividade"} · ${p.text}`;
  ui.pill.classList.toggle("attn", !!p.attn);
  paintLive();
}

// marca os botões "Atividades" quando há algo rolando
function paintLive() {
  const on = !!game;
  document.querySelectorAll(".act-trigger").forEach(b => b.classList.toggle("live", on));
}

/* ---------- menu de jogos ---------- */
let anchor = null;
let pipWindow = null;

function openPicker(btn) {
  ensureUI();
  if (!ctx) return toast("Entre em uma chamada para usar as atividades.");
  if (game) {                       // já tem jogo: abre/recolhe o painel
    panelOpen = !panelOpen || btn === null;
    return paintPanel();
  }
  anchor = btn;
  const pop = ui.pop;
  pop.replaceChildren();
  const head = el("div", "act-pop-head");
  head.append(el("b", "", "Atividades"), el("small", "", "Jogue com quem está na chamada"));
  pop.append(head);
  for (const def of GAMES) {
    const b = el("button", "act-card"); b.type = "button";
    const ic = el("span", "act-card-ico", def.icon), tx = el("span", "act-card-tx");
    tx.append(el("b", "", def.name), el("small", "", def.blurb));
    b.append(ic, tx);
    b.onclick = () => start(def);
    pop.append(b);
  }
  pop.append(el("p", "act-more", "Mais jogos em breve."));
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
  sync();
  clearInterval(timer);
  timer = setInterval(sync, 1000);     // a chamada 1:1 só vira "conectada" depois de um tempo; a sala do grupo ganha id depois de entrar
}

export function stopActivities() {
  clearInterval(timer); timer = null;
  teardown();
}
