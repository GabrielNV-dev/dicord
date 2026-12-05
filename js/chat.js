import { db } from "./firebase.js";
import { collection, doc, addDoc, updateDoc, deleteDoc, deleteField, query, orderBy, limit, onSnapshot, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $, toast } from "./utils.js";
import { state } from "./state.js";
import { renderLists } from "./friends.js";

const MAX_CHARS = 1000;          // limite do texto puro (igual ao das regras do Firestore)
const MAX_SEGS = 60;             // limite de trechos formatados por mensagem
const WINDOW_MS = 15 * 60 * 1000; // prazo para editar/apagar
const COLORS = [
  ["Vermelho", "#ed4245"], ["Laranja", "#f0883e"], ["Amarelo", "#fee75c"], ["Verde", "#57f287"],
  ["Verde-água", "#5fd0b8"], ["Azul", "#5ca4ff"], ["Roxo", "#b388ff"], ["Rosa", "#ff73fa"]
];

let unsubChat = null;
let sweepTimer = null;
let editingId = null;
let editor;
const cache = new Map();         // id -> dados da mensagem exibida
const chatId = (a, b) => [a, b].sort().join("_");
const msgsCol = () => collection(db, "chats", chatId(state.me.uid, state.current.uid), "messages");

/* ---------- cores ---------- */
function toHex(v) {
  if (!v) return "";
  v = v.trim().toLowerCase();
  let m = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (m) return m[1].length === 3 ? "#" + [...m[1]].map(x => x + x).join("") : v;
  m = v.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (m) return "#" + [m[1], m[2], m[3]].map(n => (+n).toString(16).padStart(2, "0")).join("");
  return "";
}

/* ---------- editor → trechos formatados ----------
   A mensagem é guardada como { text, rich }.
   text = texto puro; rich = lista de trechos { t, b, i, u, s, c }.
   Nada de HTML é guardado, então não há risco de injeção. */
function styleOf(el, st) {
  const n = { ...st };
  const tag = el.tagName;
  if (tag === "B" || tag === "STRONG") n.b = 1;
  if (tag === "I" || tag === "EM") n.i = 1;
  if (tag === "U") n.u = 1;
  if (tag === "S" || tag === "STRIKE" || tag === "DEL") n.s = 1;
  if (tag === "FONT" && el.getAttribute("color")) n.c = toHex(el.getAttribute("color"));
  const s = el.style;
  if (s) {
    const fw = s.fontWeight;
    if (fw === "bold" || fw === "bolder" || +fw >= 600) n.b = 1;
    if (s.fontStyle === "italic") n.i = 1;
    const td = s.textDecorationLine || s.textDecoration || "";
    if (td.includes("underline")) n.u = 1;
    if (td.includes("line-through")) n.s = 1;
    if (s.color) n.c = toHex(s.color);
  }
  return n;
}

function serialize(root) {
  const def = toHex(getComputedStyle(root).color);
  const segs = [];
  const push = (t, st) => {
    if (!t) return;
    const f = {};
    if (st.b) f.b = 1;
    if (st.i) f.i = 1;
    if (st.u) f.u = 1;
    if (st.s) f.s = 1;
    if (st.c && st.c !== def) f.c = st.c;
    const last = segs[segs.length - 1];
    if (last && ["b", "i", "u", "s", "c"].every(k => last[k] === f[k])) last.t += t;
    else segs.push({ t, ...f });
  };
  const walk = (node, st) => {
    node.childNodes.forEach(n => {
      if (n.nodeType === 3) push(n.nodeValue.replace(/\u00a0/g, " "), st);
      else if (n.nodeType === 1) {
        if (n.tagName === "BR") return push("\n", st);
        if (/^(DIV|P)$/.test(n.tagName) && segs.length && !segs[segs.length - 1].t.endsWith("\n")) push("\n", st);
        walk(n, styleOf(n, st));
      }
    });
  };
  walk(root, {});
  if (segs.length) {
    segs[0].t = segs[0].t.replace(/^\s+/, "");
    segs[segs.length - 1].t = segs[segs.length - 1].t.replace(/\s+$/, "");
  }
  const clean = segs.filter(x => x.t);
  const text = clean.map(x => x.t).join("");
  const formatted = clean.some(x => x.b || x.i || x.u || x.s || x.c);
  return { text, rich: formatted ? clean : null };
}

/* ---------- trechos → DOM (editor e mensagens) ---------- */
function styleSpan(sp, s) {
  if (s.b) sp.style.fontWeight = "700";
  if (s.i) sp.style.fontStyle = "italic";
  const deco = [s.u ? "underline" : "", s.s ? "line-through" : ""].filter(Boolean).join(" ");
  if (deco) sp.style.textDecoration = deco;
  if (typeof s.c === "string" && /^#[0-9a-f]{6}$/i.test(s.c)) sp.style.color = s.c;   // valida: nada de CSS arbitrário
}

function fillRich(el, m, forEditor) {
  const segs = Array.isArray(m.rich) && m.rich.length ? m.rich : [{ t: m.text }];
  segs.forEach(s => {
    if (typeof s.t !== "string") return;
    const sp = document.createElement("span");
    styleSpan(sp, s);
    if (forEditor) {
      s.t.split("\n").forEach((line, i) => {
        if (i) sp.append(document.createElement("br"));
        if (line) sp.append(document.createTextNode(line));
      });
    } else sp.textContent = s.t;
    el.append(sp);
  });
}

/* ---------- editor ---------- */
const syncEmpty = () => editor.classList.toggle("is-empty", !editor.textContent && !editor.querySelector("br"));

function updateCount() {
  const n = editor.textContent.length, c = $("count");
  c.classList.toggle("hidden", n < MAX_CHARS * 0.8);
  c.textContent = n + "/" + MAX_CHARS;
}

function exec(cmd, val) {
  document.execCommand("styleWithCSS", false, true);
  document.execCommand(cmd, false, val);
}

function refreshActive() {
  const sel = getSelection();
  if (!sel.anchorNode || !editor.contains(sel.anchorNode)) return;
  document.querySelectorAll("#send [data-cmd]").forEach(b => {
    if (b.dataset.cmd === "removeFormat") return;
    let on = false;
    try { on = document.queryCommandState(b.dataset.cmd); } catch (e) { /* ignora */ }
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
  });
}

function caretToEnd() {
  editor.focus();
  const r = document.createRange();
  r.selectNodeContents(editor);
  r.collapse(false);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
}

function clearEditor() {
  editor.innerHTML = "";
  syncEmpty();
  updateCount();
}

function startEditing(id) {
  const m = cache.get(id);
  if (!m) return;
  editingId = id;
  editor.innerHTML = "";
  fillRich(editor, m, true);
  syncEmpty();
  updateCount();
  $("edit-bar").classList.remove("hidden");
  caretToEnd();
}

function stopEditing() {
  if (editingId === null) return;
  editingId = null;
  $("edit-bar").classList.add("hidden");
  clearEditor();
}

async function sendMessage() {
  if (!state.current) return;
  const { text, rich } = serialize(editor);
  if (!text.trim()) return;
  if (text.length > MAX_CHARS) return toast("A mensagem passa de " + MAX_CHARS + " caracteres.");
  let richOk = rich;
  if (rich && rich.length > MAX_SEGS) { richOk = null; toast("Formatação simplificada: havia trechos demais."); }

  if (editingId !== null) {
    const id = editingId;
    stopEditing();
    try {
      await updateDoc(doc(msgsCol(), id), {
        text, rich: richOk || deleteField(), editedAt: serverTimestamp()
      });
    } catch (e) {
      console.warn(e);
      toast("Não foi possível editar. O prazo de 15 minutos pode ter acabado.");
    }
    return;
  }

  clearEditor();
  const data = { uid: state.me.uid, text, createdAt: serverTimestamp() };
  if (richOk) data.rich = richOk;
  try { await addDoc(msgsCol(), data); }
  catch (e) { console.warn(e); toast("Não foi possível enviar a mensagem."); }
}

function buildColorPop() {
  const pop = $("color-pop");
  COLORS.forEach(([name, hex]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "swatch";
    b.style.background = hex;
    b.dataset.color = hex;
    b.title = name;
    b.setAttribute("aria-label", name);
    pop.append(b);
  });
  const d = document.createElement("button");
  d.type = "button";
  d.className = "swatch def";
  d.dataset.color = "default";
  d.textContent = "Cor padrão";
  pop.append(d);
}

export function initChat() {
  editor = $("text");
  buildColorPop();

  const bar = document.querySelector(".fmt-wrap");
  const pop = $("color-pop");
  const closePop = () => { pop.classList.add("hidden"); $("fmt-color").setAttribute("aria-expanded", "false"); };

  // mousedown com preventDefault: o clique no botão não tira a seleção do texto
  bar.addEventListener("mousedown", e => { if (e.target.closest("button")) e.preventDefault(); });
  bar.addEventListener("click", e => {
    const cmd = e.target.closest("[data-cmd]");
    if (cmd) { editor.focus(); exec(cmd.dataset.cmd); refreshActive(); return; }
    const sw = e.target.closest("[data-color]");
    if (sw) {
      editor.focus();
      const hex = sw.dataset.color === "default" ? toHex(getComputedStyle(editor).color) : sw.dataset.color;
      exec("foreColor", hex);
      $("fmt-color").style.setProperty("--fmt-color", sw.dataset.color === "default" ? "currentColor" : hex);
      closePop();
      return;
    }
    if (e.target.closest("#fmt-color")) {
      const open = pop.classList.toggle("hidden") === false;
      $("fmt-color").setAttribute("aria-expanded", String(open));
    }
  });
  document.addEventListener("click", e => { if (!e.target.closest(".fmt-wrap")) closePop(); });
  document.addEventListener("selectionchange", refreshActive);

  editor.addEventListener("focus", () => document.execCommand("styleWithCSS", false, true));
  editor.addEventListener("input", e => {
    if (!editor.textContent && e.inputType && e.inputType.startsWith("delete")) editor.innerHTML = "";
    syncEmpty();
    updateCount();
  });
  editor.addEventListener("beforeinput", e => {
    if (e.inputType.startsWith("insert") && editor.textContent.length + (e.data ? e.data.length : 1) > MAX_CHARS) e.preventDefault();
  });
  // cola sempre como texto puro (sem trazer HTML/estilos de fora)
  editor.addEventListener("paste", e => {
    e.preventDefault();
    const room = MAX_CHARS - editor.textContent.length;
    const t = (e.clipboardData.getData("text/plain") || "").slice(0, Math.max(0, room));
    if (t) document.execCommand("insertText", false, t);
  });
  editor.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMessage(); }
    else if (e.key === "Escape" && editingId !== null) stopEditing();
  });

  $("send").onsubmit = ev => { ev.preventDefault(); sendMessage(); };
  $("edit-cancel").onclick = () => { stopEditing(); editor.focus(); };
  $("back").onclick = () => $("app").classList.remove("chatting");
}

/* ---------- lista de mensagens ---------- */
function placeholder(text) {
  const p = document.createElement("div");
  p.className = "placeholder";
  p.textContent = text;
  return p;
}

function actBtn(label, fn) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  b.onclick = e => { e.stopPropagation(); fn(b); };
  return b;
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast("Mensagem copiada.", 2000); }
  catch (e) { toast("Não foi possível copiar."); }
}

function removeMessage(id) {
  if (editingId === id) stopEditing();
  deleteDoc(doc(msgsCol(), id)).catch(e => {
    console.warn(e);
    toast("Não foi possível apagar. Só dá para apagar em até 15 minutos.");
  });
}

function makeActions(id, m, mine, createdMs) {
  const acts = document.createElement("div");
  acts.className = "msg-acts";
  acts.append(actBtn("Copiar", () => copyText(m.text)));
  if (mine && createdMs && Date.now() - createdMs < WINDOW_MS) {
    const ed = actBtn("Editar", () => startEditing(id));
    const del = actBtn("Apagar", b => {
      if (!b.dataset.sure) {               // primeiro toque pede confirmação
        b.dataset.sure = "1";
        b.textContent = "Confirmar?";
        b.classList.add("sure");
        setTimeout(() => {
          if (!b.isConnected) return;
          delete b.dataset.sure;
          b.textContent = "Apagar";
          b.classList.remove("sure");
        }, 3000);
        return;
      }
      removeMessage(id);
    });
    ed.classList.add("act-own");
    del.classList.add("act-own");
    acts.append(ed, del);
  }
  return acts;
}

// some com Editar/Apagar quando o prazo de 15 minutos termina
function sweepExpired() {
  const now = Date.now();
  document.querySelectorAll("#msgs .msg[data-exp]").forEach(el => {
    if (now < +el.dataset.exp) return;
    el.querySelectorAll(".act-own").forEach(b => b.remove());
    el.removeAttribute("data-exp");
    if (editingId === el.dataset.id) { toast("O prazo de 15 minutos para editar acabou."); stopEditing(); }
  });
}

export function openChat(friend) {
  const me = state.me;
  if (state.current && state.current.uid !== friend.uid) stopEditing();
  state.current = friend;
  $("app").classList.add("chatting");
  $("chat-title").textContent = friend.username;
  $("send").classList.remove("hidden");
  $("call-btns").classList.remove("hidden");
  $("msgs").innerHTML = "";
  renderLists();
  if (unsubChat) unsubChat();
  clearInterval(sweepTimer);
  sweepTimer = setInterval(sweepExpired, 15000);
  const q = query(msgsCol(), orderBy("createdAt", "asc"), limit(200));
  unsubChat = onSnapshot(q, snap => {
    const box = $("msgs");
    const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    box.innerHTML = "";
    cache.clear();
    if (snap.empty) box.append(placeholder("Nenhuma mensagem ainda. Diga oi para " + friend.username + "."));
    snap.forEach(d => {
      const m = d.data();
      cache.set(d.id, m);
      const mine = m.uid === me.uid;
      const createdMs = m.createdAt ? m.createdAt.toMillis() : 0;
      const el = document.createElement("div");
      el.className = "msg" + (mine ? " mine" : "");
      el.tabIndex = 0;
      el.dataset.id = d.id;
      if (mine && createdMs) el.dataset.exp = String(createdMs + WINDOW_MS);
      const body = document.createElement("div");
      body.className = "body";
      fillRich(body, m, false);
      const t = document.createElement("time");
      t.textContent = (m.createdAt ? m.createdAt.toDate().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "enviando…")
        + (m.editedAt ? " · editada" : "");
      el.append(body, t);
      if (m.createdAt) el.append(makeActions(d.id, m, mine, createdMs));
      el.onclick = () => el.classList.toggle("show-acts");   // no celular não há hover
      box.append(el);
    });
    if (editingId !== null && !cache.has(editingId)) stopEditing();   // a mensagem foi apagada
    if (atEnd || snap.metadata.hasPendingWrites) box.scrollTop = box.scrollHeight;
  });
  editor.focus();
}

export function closeChat() {
  if (unsubChat) unsubChat();
  unsubChat = null;
  clearInterval(sweepTimer);
  stopEditing();
  clearEditor();
  cache.clear();
  state.current = null;
  $("chat-title").textContent = "Conversas";
  $("send").classList.add("hidden");
  $("call-btns").classList.add("hidden");
  $("msgs").replaceChildren(placeholder("Escolha um amigo na lista para abrir a conversa, ou envie um pedido de amizade pelo nome de usuário."));
}
