import { db } from "./firebase.js";
import { collection, doc, addDoc, updateDoc, deleteDoc, deleteField, query, where, orderBy, limitToLast, onSnapshot, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $, avatar, toast, btn, confirmTap, hhmm, dayLabel, clock, safeImage, safeAudio, openModal, closeModal } from "./utils.js";
import { gifButton, gifImage, safeGif } from "./gifs.js";
import { state } from "./state.js";
import { bump } from "./stats.js";
import { renderLists, friendList, friendInfo, isTyping, openContact } from "./friends.js";
import { showView } from "./nav.js";
import { sfx } from "./sound.js";
import { chatId, preview, bumpLast, replaceLast, setTyping, markRead } from "./meta.js";
import { presenceText } from "./social.js";
import { compressImage, record, MAX_MEDIA, MAX_AUDIO_S } from "./media.js";
import { burst } from "./fx.js";
import { callInfo } from "./call.js";

const MAX_CHARS = 1000;          // limite do texto puro (igual ao das regras do Firestore)
const MAX_SEGS = 60;             // limite de trechos formatados por mensagem
const WINDOW_MS = 15 * 60 * 1000; // prazo para editar/apagar
const PAGE = 60;                 // mensagens carregadas por vez
const COLORS = [
  ["Vermelho", "#ed4245"], ["Laranja", "#f0883e"], ["Amarelo", "#fee75c"], ["Verde", "#57f287"],
  ["Verde-água", "#5fd0b8"], ["Azul", "#5ca4ff"], ["Roxo", "#b388ff"], ["Rosa", "#ff73fa"]
];
const REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
const EMOJIS = ("😀 😄 😁 😆 😅 🤣 😂 🙂 😉 😊 😇 🥰 😍 🤩 😘 😋 😜 🤪 🤗 🤭 🤔 🤨 😐 🙄 😏 😬 😌 😴 🤤 🤒 🤯 🥳 😎 🤓 😕 😟 😮 😳 🥺 😢 😭 😱 😤 😡 🤬 💀 💩 🤡 👻 👽 " +
  "👍 👎 👌 ✌️ 🤞 🤟 🤙 👈 👉 👆 👇 ✋ 👋 👏 🙌 🤝 🙏 💪 👀 🧠 ❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 💕 💯 💥 ✨ 🔥 🎉 🎊 🎁 🎂 ⭐ 🌈 ☀️ 🌙 ⚡ ❄️ 🌹 🌻 🍀 " +
  "🐶 🐱 🦊 🐻 🐼 🐸 🐵 🦄 🍕 🍔 🍟 🌭 🍿 🍣 🍩 🍫 🍓 🍉 ☕ 🍺 🥤 ⚽ 🏀 🎮 🎧 🎸 🎬 📚 💻 📱 💡 💰 🚗 ✈️ 🚀 🏠 ⏰ ✅ ❌ ❓ ❗").split(" ");

let unsubChat = null;
let sweepTimer = null;
let editingId = null;
let replying = null;             // { id, uid, text }
let editor;
let pageSize = PAGE;
let recorder = null, recTimer = null, recStarting = false;
let typingAt = 0, typingOff = null;
let unseen = 0;
const cache = new Map();         // id -> dados da mensagem exibida
const nodes = new Map();         // id -> { el, sig }
const drafts = new Map();        // uid -> rascunho
const msgsCol = (other = state.current.uid) => collection(db, "chats", chatId(state.me.uid, other), "messages");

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
function syncEmpty() {
  const empty = !editor.textContent && !editor.querySelector("br");
  editor.classList.toggle("is-empty", empty);
  const showSend = !empty || editingId !== null;
  $("btn-send").classList.toggle("hidden", !showSend);
  $("btn-mic").classList.toggle("hidden", showSend);
  $("text").dataset.placeholder = state.current ? "Conversar com @" + state.current.username : "Conversar";
}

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

function loadEditor(m) {
  editor.innerHTML = "";
  if (m) fillRich(editor, m, true);
  syncEmpty();
  updateCount();
}

function startEditing(id) {
  const m = cache.get(id);
  if (!m) return;
  cancelReply();
  editingId = id;
  loadEditor(m);
  $("edit-bar").classList.remove("hidden");
  caretToEnd();
}

function stopEditing() {
  if (editingId === null) return;
  editingId = null;
  $("edit-bar").classList.add("hidden");
  clearEditor();
}

/* ---------- responder ---------- */
const nameOf = uid => uid === state.me.uid ? "Você" : state.current.username;

function startReply(id) {
  const m = cache.get(id);
  if (!m) return;
  stopEditing();
  replying = { id, uid: m.uid, text: preview(m) };
  $("reply-who").textContent = nameOf(m.uid);
  $("reply-text").textContent = replying.text;
  $("reply-bar").classList.remove("hidden");
  caretToEnd();
}

function cancelReply() {
  replying = null;
  $("reply-bar").classList.add("hidden");
}

/* ---------- digitando ---------- */
function typing() {
  const other = state.current?.uid;
  if (!other || editingId !== null) return;
  if (!editor.textContent) return stopTyping();
  if (Date.now() - typingAt > 3000) { typingAt = Date.now(); setTyping(other, true); }
  clearTimeout(typingOff);
  typingOff = setTimeout(stopTyping, 4000);
}

function stopTyping() {
  clearTimeout(typingOff);
  if (typingAt && state.current) setTyping(state.current.uid, false);
  typingAt = 0;
}

/* ---------- envio ---------- */
async function post(data, other = state.current.uid) {
  const full = { uid: state.me.uid, text: "", ...data, createdAt: serverTimestamp() };
  try {
    const sending = addDoc(msgsCol(other), full);
    if (!full.call) sfx("send");
    await sending;
    if (!full.call) bump("msgs");
    await bumpLast(other, full);
    return true;
  } catch (e) {
    console.warn(e);
    sfx("error");
    toast("Não foi possível enviar. Confira se as novas regras do Firestore foram publicadas.");
    return false;
  }
}

function takeReply() {
  const r = replying;
  cancelReply();
  return r ? { replyTo: r } : {};
}

async function sendMessage() {
  if (!state.current) return;
  const { text, rich } = serialize(editor);
  if (!text.trim()) return;
  if (text.length > MAX_CHARS) return toast("A mensagem passa de " + MAX_CHARS + " caracteres.");
  let richOk = rich;
  if (rich && rich.length > MAX_SEGS) { richOk = null; toast("Formatação simplificada: havia trechos demais."); }
  $("emoji-pop").classList.add("hidden");

  if (editingId !== null) {
    const id = editingId, other = state.current.uid;
    const isLast = [...cache.keys()].pop() === id, old = cache.get(id);
    stopEditing();
    try {
      await updateDoc(doc(msgsCol(), id), {
        text, rich: richOk || deleteField(), editedAt: serverTimestamp()
      });
      if (isLast) replaceLast(other, preview({ ...old, text }));
    } catch (e) {
      console.warn(e);
      toast("Não foi possível editar. O prazo de 15 minutos pode ter acabado.");
    }
    return;
  }

  stopTyping();
  clearEditor();
  if (/^(parabéns|parabens|feliz aniversário)/i.test(text)) burst("🎉");
  await post({ text, ...(richOk ? { rich: richOk } : {}), ...takeReply() });
}

async function sendImage(file) {
  if (!file || !state.current) return;
  if (!file.type.startsWith("image/")) return toast("Escolha um arquivo de imagem.");
  const other = state.current.uid;
  let image;
  try { image = await compressImage(file); }
  catch (e) { return toast("Não foi possível preparar essa imagem."); }
  if (state.current?.uid !== other) return;
  const { text } = serialize(editor);
  clearEditor();
  await post({ image, text: text.slice(0, MAX_CHARS), ...takeReply() });
}

/* ---------- áudio ---------- */
async function startRecording() {
  if (recorder || recStarting || !state.current) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return toast("Este navegador não grava áudio (use HTTPS ou localhost).");
  const other = state.current.uid;
  recStarting = true;
  let r;
  try { r = await record(); }
  catch (e) { return toast("Não foi possível acessar o microfone."); }
  finally { recStarting = false; }
  if (state.current?.uid !== other) return r.cancel();
  recorder = r;
  const t0 = Date.now();
  $("rec-time").textContent = "0:00";
  $("rec-bar").classList.remove("hidden");
  $("send").classList.add("recording");
  recTimer = setInterval(() => {
    const s = (Date.now() - t0) / 1000;
    $("rec-time").textContent = clock(s);
    if (s >= MAX_AUDIO_S) finishRecording(true);
  }, 250);
}

async function finishRecording(send) {
  const r = recorder;
  if (!r) return;
  recorder = null;
  clearInterval(recTimer);
  $("rec-bar").classList.add("hidden");
  $("send").classList.remove("recording");
  if (!send) return r.cancel();
  const other = state.current.uid, extra = takeReply();
  const { audio, dur } = await r.stop();
  if (audio.length > MAX_MEDIA) return toast("O áudio ficou grande demais. Grave um mais curto.");
  await post({ audio, dur, ...extra }, other);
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

function insertEmoji(e) {
  editor.focus();
  const sel = getSelection();
  if (!sel.anchorNode || !editor.contains(sel.anchorNode)) caretToEnd();
  if (editor.textContent.length + e.length <= MAX_CHARS) document.execCommand("insertText", false, e);
}

function runSearch() {
  const term = $("msg-search").value.trim().toLocaleLowerCase("pt-BR");
  let n = 0, last = null;
  nodes.forEach(({ el }, id) => {
    const hit = !!term && (cache.get(id)?.text || "").toLocaleLowerCase("pt-BR").includes(term);
    el.classList.toggle("hit", hit);
    el.classList.toggle("dim", !!term && !hit);
    if (hit) { n++; last = el; }
  });
  $("search-count").textContent = term ? n + (n === 1 ? " resultado" : " resultados") : "";
  return last;
}

function closeSearch() {
  $("search-bar").classList.add("hidden");
  $("msg-search").value = "";
  runSearch();
}

const atBottom = () => { const b = $("msgs"); return b.scrollHeight - b.scrollTop - b.clientHeight < 80; };
function toEnd(smooth) {
  const b = $("msgs");
  b.scrollTo({ top: b.scrollHeight, behavior: smooth ? "smooth" : "auto" });
}
function syncToEnd() {
  const end = atBottom();
  if (end) unseen = 0;
  $("to-end").classList.toggle("hidden", end || !state.current);
  $("to-end-n").textContent = unseen;
  $("to-end-n").classList.toggle("hidden", !unseen);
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
  document.addEventListener("selectionchange", refreshActive);

  const emoji = $("emoji-pop");
  EMOJIS.forEach(e => emoji.append(btn(e, "", () => insertEmoji(e))));
  emoji.addEventListener("mousedown", e => e.preventDefault());
  $("btn-emoji").onclick = () => emoji.classList.toggle("hidden");
  const gif = gifButton(() => {
    const other = state.current?.uid;
    if (!other) return null;
    emoji.classList.add("hidden");
    return url => {
      const extra = state.current?.uid === other ? takeReply() : {};
      post({ gif: url, ...extra }, other);
    };
  }, "icon gif-btn");
  gif.id = "btn-gif";
  $("btn-emoji").before(gif);
  $("btn-format").onclick = () => {
    const on = !bar.classList.toggle("hidden");
    $("btn-format").setAttribute("aria-pressed", String(on));
    editor.focus();
  };
  $("btn-pins").onclick = openPins;
  $("btn-profile").onclick = $("peer-info").onclick = () => state.current && openContact(state.current);
  $("back-friends").onclick = () => $("app").classList.remove("chatting");
  document.addEventListener("click", e => { if (!e.target.closest("#pins-pop, #btn-pins, #toasts")) closePins(); });
  // ao atender, abre a conversa de quem ligou
  document.addEventListener("callphase", e => { if (e.detail.phase === "connecting") openChat(e.detail.peer); });
  document.addEventListener("calllog", e => post({ call: e.detail.call }, e.detail.peer));
  $("call-return").onclick = $("vp-open").onclick = () => {
    const peer = callInfo()?.peer;
    if (peer) openChat(peer);
  };
  document.addEventListener("click", e => {
    if (!e.target.closest(".fmt-wrap")) closePop();
    if (!e.target.closest("#emoji-pop, #btn-emoji")) emoji.classList.add("hidden");
    if (!e.target.closest(".msg")) document.querySelectorAll(".msg.show-acts").forEach(m => m.classList.remove("show-acts"));
  });

  $("btn-image").onclick = () => $("file-image").click();
  $("file-image").onchange = e => { sendImage(e.target.files[0]); e.target.value = ""; };
  $("btn-mic").onclick = startRecording;
  $("rec-cancel").onclick = () => finishRecording(false);
  $("rec-send").onclick = () => finishRecording(true);

  // arrastar uma foto para a conversa
  const main = document.querySelector("main");
  main.addEventListener("dragover", e => {
    if (!state.current || !e.dataTransfer.types.includes("Files")) return;
    e.preventDefault(); main.classList.add("drop");
  });
  main.addEventListener("dragleave", e => { if (!main.contains(e.relatedTarget)) main.classList.remove("drop"); });
  main.addEventListener("drop", e => {
    main.classList.remove("drop");
    if (!state.current || !e.dataTransfer.files.length) return;
    e.preventDefault(); sendImage(e.dataTransfer.files[0]);
  });

  editor.addEventListener("focus", () => document.execCommand("styleWithCSS", false, true));
  editor.addEventListener("input", e => {
    if (!editor.textContent && e.inputType && e.inputType.startsWith("delete")) editor.innerHTML = "";
    syncEmpty();
    updateCount();
    typing();
  });
  editor.addEventListener("beforeinput", e => {
    if (e.inputType.startsWith("insert") && editor.textContent.length + (e.data ? e.data.length : 1) > MAX_CHARS) e.preventDefault();
  });
  // cola sempre como texto puro (sem trazer HTML/estilos de fora); imagem colada é enviada
  editor.addEventListener("paste", e => {
    e.preventDefault();
    const file = [...e.clipboardData.files].find(f => f.type.startsWith("image/"));
    if (file) return sendImage(file);
    const room = MAX_CHARS - editor.textContent.length;
    const t = (e.clipboardData.getData("text/plain") || "").slice(0, Math.max(0, room));
    if (t) document.execCommand("insertText", false, t);
  });
  editor.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMessage(); }
    else if (e.key === "Escape") { stopEditing(); cancelReply(); }
  });

  $("send").onsubmit = ev => { ev.preventDefault(); sendMessage(); };
  $("edit-cancel").onclick = () => { stopEditing(); editor.focus(); };
  $("reply-cancel").onclick = () => { cancelReply(); editor.focus(); };
  $("back").onclick = () => closeChat();

  $("btn-search").onclick = () => { $("search-bar").classList.remove("hidden"); $("msg-search").focus(); };
  $("search-close").onclick = closeSearch;
  $("msg-search").oninput = () => runSearch()?.scrollIntoView({ block: "center" });
  $("msg-search").onkeydown = e => { if (e.key === "Escape") closeSearch(); };

  $("msgs").addEventListener("scroll", () => { syncToEnd(); if (atBottom()) readIfVisible(); });
  $("to-end").onclick = () => toEnd(true);

  document.addEventListener("friendchange", e => {
    if (state.current && e.detail === state.current.uid) { paintHeader(); paintTicks(); paintTyping(); readIfVisible(); }
  });
  document.addEventListener("visibilitychange", readIfVisible);
  syncEmpty();
}

/* ---------- topo, leitura e "digitando" ---------- */
function paintHeader() {
  const f = state.current, w = friendInfo(f.uid);
  $("chat-title").textContent = f.username;
  avatar($("peer-av"), f.username, w?.user?.photo);
  const t = isTyping(w?.meta, f.uid);
  $("chat-sub").textContent = t ? "digitando…" : presenceText(w?.user);
  $("chat-sub").classList.toggle("live", t || $("chat-sub").textContent === "online");
}

let typingHide = null;
function paintTyping() {
  const on = isTyping(friendInfo(state.current.uid)?.meta, state.current.uid);
  const box = $("msgs");
  let el = box.querySelector(".typing");
  clearTimeout(typingHide);
  if (!on) return el?.remove();
  const end = atBottom();
  if (!el) {
    el = document.createElement("div");
    el.className = "typing";
    el.setAttribute("aria-label", "digitando");
    el.innerHTML = "<i></i><i></i><i></i>";
  }
  box.append(el);
  if (end) toEnd();
  typingHide = setTimeout(() => { if (state.current) { paintTyping(); paintHeader(); renderLists(); } }, 8200);
}

function paintTicks() {
  const meta = friendInfo(state.current.uid)?.meta;
  const read = state.me.receipts === false ? 0 : meta?.read?.[state.current.uid]?.toMillis?.() || 0;
  nodes.forEach(({ el }, id) => {
    const m = cache.get(id), tick = el.querySelector(".tick");
    if (!m || !tick) return;
    const sent = !!m.createdAt && !m.pending;
    const seen = sent && read >= m.createdAt.toMillis();
    tick.textContent = !sent ? "🕓" : seen ? "✓✓" : "✓";
    tick.classList.toggle("seen", seen);
    tick.title = !sent ? "Enviando" : seen ? "Lida" : "Enviada";
  });
}

// marca como lida só se a conversa está visível e há algo novo
let readBusy = false;
async function readIfVisible() {
  const f = state.current;
  if (!f || document.hidden || readBusy || !atBottom()) return;
  const meta = friendInfo(f.uid)?.meta;
  if (!meta?.unread?.[state.me.uid]) return;
  readBusy = true;
  await markRead(f.uid);
  readBusy = false;
}

/* ---------- lista de mensagens ---------- */
function placeholder(text) {
  const p = document.createElement("div");
  p.className = "placeholder";
  const img = document.createElement("img");
  img.src = "assets/logo.svg";
  img.alt = "";
  const t = document.createElement("p");
  t.textContent = text;
  p.append(img, t);
  return p;
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast("Mensagem copiada.", 2000); }
  catch (e) { toast("Não foi possível copiar."); }
}

function removeMessage(id) {
  if (editingId === id) stopEditing();
  const other = state.current.uid, isLast = [...cache.keys()].pop() === id;
  sfx("delete");
  deleteDoc(doc(msgsCol(), id)).then(() => { if (isLast) replaceLast(other, "🚫 Mensagem apagada"); }).catch(e => {
    console.warn(e);
    toast("Não foi possível apagar. Só dá para apagar em até 15 minutos.");
  });
}

function react(id, emoji, at) {
  const m = cache.get(id);
  if (!m) return;
  const same = m.reactions?.[state.me.uid] === emoji;
  if (!same) sfx("react");
  if (!same && at) { const r = at.getBoundingClientRect(); burst(emoji, r.x + r.width / 2, r.y, 7); }
  updateDoc(doc(msgsCol(), id), { ["reactions." + state.me.uid]: same ? deleteField() : emoji })
    .catch(e => { console.warn(e); toast("Não foi possível reagir."); });
}

function forward(m) {
  const list = $("fw-list");
  list.replaceChildren();
  friendList().sort((a, b) => a.username.localeCompare(b.username)).forEach(f => {
    list.append(btn(f.username, "wide", async () => {
      closeModal("forward");
      const data = { text: m.text || "", forwarded: true };
      for (const k of ["rich", "image", "audio", "dur", "gif"]) if (m[k] !== undefined) data[k] = m[k];
      if (await post(data, f.uid)) toast("Encaminhada para " + f.username + ".", 2500);
    }));
  });
  openModal("forward");
}

function makeActions(el, id, m, mine, createdMs) {
  const acts = document.createElement("div");
  acts.className = "msg-acts";
  const reacts = document.createElement("div");
  reacts.className = "quick";
  REACTIONS.forEach(e => reacts.append(btn(e, "", b => { react(id, e, b); el.classList.remove("show-acts"); })));
  const row = document.createElement("div");
  row.className = "cmds";
  row.append(btn("Responder", "", () => startReply(id)), btn("Encaminhar", "", () => forward(cache.get(id))),
    btn(m.pinned ? "Desafixar" : "Fixar", "", () => pin(id, !cache.get(id).pinned)));
  if (m.text) row.append(btn("Copiar", "", () => copyText(cache.get(id).text)));
  if (mine && createdMs && Date.now() - createdMs < WINDOW_MS) {
    if (!m.audio && !m.gif && !m.forwarded) row.append(btn("Editar", "act-own", () => startEditing(id)));
    row.append(btn("Apagar", "act-own", b => confirmTap(b, () => removeMessage(id))));
  }
  acts.append(reacts, row);
  return acts;
}

// transforma endereços http(s) em links, preservando a formatação
function linkify(root) {
  root.querySelectorAll("span").forEach(sp => {
    const parts = sp.textContent.split(/(https?:\/\/[^\s<>"]+)/g);
    if (parts.length < 2) return;
    sp.replaceChildren(...parts.map((p, i) => {
      if (!(i % 2)) return document.createTextNode(p);
      const a = document.createElement("a");
      a.href = a.textContent = p;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      return a;
    }));
  });
}

const bigEmoji = t => /^(?:\p{Extended_Pictographic}|\uFE0F|\u200D|\s){1,8}$/u.test(t) && [...t.replace(/[\uFE0F\u200D\s]/g, "")].length <= 3;

function audioPlayer(m) {
  const a = document.createElement("audio");
  a.controls = true;
  a.preload = "metadata";
  a.src = m.audio;
  const box = document.createElement("div");
  box.className = "voice";
  const d = document.createElement("small");
  d.textContent = "🎤 " + clock(+m.dur || 0);
  box.append(a, d);
  return box;
}

function pin(id, on) {
  sfx(on ? "react" : "close");
  updateDoc(doc(msgsCol(), id), { pinned: on ? true : deleteField() })
    .then(() => toast(on ? "Mensagem fixada 📌" : "Mensagem desafixada.", 2000))
    .catch(e => { console.warn(e); toast("Não foi possível fixar a mensagem."); });
}

let unsubPins = null;
function closePins() {
  if (unsubPins) unsubPins();
  unsubPins = null;
  $("pins-pop").classList.add("hidden");
}
function openPins() {
  if (unsubPins) return closePins();
  $("pins-pop").classList.remove("hidden");
  sfx("open");
  unsubPins = onSnapshot(query(msgsCol(), where("pinned", "==", true)), snap => {
    const items = [];
    snap.forEach(d => {
      const m = d.data();
      const it = document.createElement("div");
      it.className = "pin-item";
      const who = document.createElement("b"), txt = document.createElement("span");
      who.textContent = nameOf(m.uid);
      txt.textContent = preview(m);
      it.append(who, txt, btn("Ir", "link", () => { closePins(); jumpTo(d.id); }), btn("Desafixar", "link", () => pin(d.id, false)));
      items.push(it);
    });
    if (!items.length) items.push(placeholderText("Nada fixado. Use “Fixar” no menu de uma mensagem."));
    $("pins-list").replaceChildren(...items);
  }, e => { console.warn(e); toast("Não foi possível ver as fixadas."); });
}
const placeholderText = t => { const d = document.createElement("div"); d.className = "empty"; d.textContent = t; return d; };

function jumpTo(id) {
  const target = nodes.get(id)?.el;
  if (!target) return toast("A mensagem não está carregada. Use “Carregar mensagens anteriores”.");
  target.scrollIntoView({ block: "center", behavior: "smooth" });
  target.classList.remove("flash"); void target.offsetWidth; target.classList.add("flash");
}

const duration = s => s < 60 ? s + " s" : s < 3600 ? Math.round(s / 60) + " min" : Math.floor(s / 3600) + " h " + Math.round(s % 3600 / 60) + " min";

// linha de histórico: "fulano iniciou uma chamada…"
function fillCall(el, m) {
  const ico = document.createElement("span");
  ico.className = "call-ico" + (m.call.ok ? "" : " missed");
  ico.textContent = "📞";
  const p = document.createElement("div");
  const who = document.createElement("b");
  who.textContent = m.uid === state.me.uid ? state.me.username : state.current.username;
  const kind = m.call.video ? "chamada de vídeo" : "chamada";
  const t = document.createElement("time");
  t.textContent = m.createdAt ? hhmm(m.createdAt.toDate()) : "";
  p.append(who, m.call.ok ? ` iniciou uma ${kind} que durou ${duration(+m.call.secs || 0)}. ` : ` fez uma ${kind} que não foi atendida. `, t);
  el.append(ico, p);
}

function fillMessage(el, id, m) {
  const mine = m.uid === state.me.uid;
  const createdMs = m.createdAt ? m.createdAt.toMillis() : 0;
  el.replaceChildren();
  if (m.call) { el.classList.add("event"); delete el.dataset.exp; return fillCall(el, m); }
  const who = mine ? state.me : { username: state.current.username, photo: friendInfo(m.uid)?.user?.photo };
  const av = document.createElement("div");
  av.className = "avatar m-av";
  avatar(av, who.username, who.photo);
  const head = document.createElement("div");
  head.className = "m-head";
  const nm = document.createElement("b"), when = document.createElement("time");
  nm.textContent = who.username;
  const date = m.createdAt?.toDate();
  when.textContent = date ? (dayLabel(date) === "Hoje" || dayLabel(date) === "Ontem" ? dayLabel(date) + " às " + hhmm(date) : date.toLocaleDateString("pt-BR") + " " + hhmm(date)) : "enviando…";
  head.append(nm, when);
  el.append(av, head);
  if (m.pinned) {
    const p = document.createElement("small");
    p.className = "fwd";
    p.textContent = "📌 Fixada";
    el.append(p);
  }
  if (m.forwarded) {
    const f = document.createElement("small");
    f.className = "fwd";
    f.textContent = "↪ Encaminhada";
    el.append(f);
  }
  if (m.replyTo && typeof m.replyTo.text === "string") {
    const q = document.createElement("button");
    q.type = "button";
    q.className = "quote";
    const who = document.createElement("b"), txt = document.createElement("span");
    who.textContent = nameOf(m.replyTo.uid);
    txt.textContent = m.replyTo.text;
    q.append(who, txt);
    q.onclick = e => { e.stopPropagation(); jumpTo(m.replyTo.id); };
    el.append(q);
  }
  if (safeImage(m.image)) {
    const img = document.createElement("img");
    img.className = "photo";
    img.alt = "Foto";
    const end = atBottom();
    img.onload = () => { if (end) toEnd(); };
    img.src = m.image;
    img.onclick = e => {
      e.stopPropagation();
      $("viewer-img").src = $("viewer-save").href = m.image;
      openModal("viewer");
    };
    el.append(img);
  }
  if (safeAudio(m.audio)) el.append(audioPlayer(m));
  if (safeGif(m.gif)) { const end = atBottom(); el.append(gifImage(m.gif, () => { if (end) toEnd(); })); }
  const text = typeof m.text === "string" ? m.text : "";
  el.classList.toggle("emoji-only", !!text && !m.image && !m.replyTo && bigEmoji(text));
  if (text) {
    const body = document.createElement("div");
    body.className = "body";
    fillRich(body, m, false);
    linkify(body);
    body.querySelectorAll("a").forEach(a => a.onclick = e => e.stopPropagation());
    el.append(body);
  }
  const meta = document.createElement("div");
  meta.className = "meta";
  const t = document.createElement("time");
  t.textContent = "(editada)";
  el.classList.toggle("edited", !!m.editedAt);
  meta.append(t);
  if (mine) { const tick = document.createElement("span"); tick.className = "tick"; meta.append(tick); }
  el.append(meta);

  const counts = {};
  Object.values(m.reactions || {}).forEach(e => { if (REACTIONS.includes(e)) counts[e] = (counts[e] || 0) + 1; });
  el.classList.toggle("reacted", !!Object.keys(counts).length);
  if (Object.keys(counts).length) {
    const box = document.createElement("div");
    box.className = "reactions";
    Object.entries(counts).forEach(([e, n]) =>
      box.append(btn(n > 1 ? e + " " + n : e, m.reactions[state.me.uid] === e ? "own" : "", b => react(id, e, b))));
    el.append(box);
  }
  if (m.createdAt) el.append(makeActions(el, id, m, mine, createdMs));
  el.classList.remove("event");
  if (mine && createdMs && Date.now() - createdMs < WINDOW_MS) el.dataset.exp = String(createdMs + WINDOW_MS);
  else delete el.dataset.exp;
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

// Só cria/atualiza o que mudou: as animações de entrada rodam uma vez só.
function render(snap, first) {
  const box = $("msgs");
  const end = first || atBottom();
  const fromHeight = box.scrollHeight, fromTop = box.scrollTop;
  const wasKnown = new Set(nodes.keys());
  const lastKnown = [...cache.values()].pop()?.createdAt?.toMillis?.() || 0;
  cache.clear();
  const children = [];
  let day = "", sentByMe = false, prev = null;

  if (snap.size >= pageSize) {
    children.push(btn("Carregar mensagens anteriores", "more", () => { pageSize += PAGE; listen(); }));
  }
  snap.forEach(d => {
    const m = d.data({ serverTimestamps: "none" });
    m.pending = d.metadata.hasPendingWrites && !m.createdAt;
    cache.set(d.id, m);
    const date = m.createdAt ? m.createdAt.toDate() : new Date();
    const label = dayLabel(date);
    if (label !== day) {
      day = label;
      const sep = document.createElement("div");
      sep.className = "day";
      sep.textContent = label;
      children.push(sep);
      prev = null;
    }
    const mine = m.uid === state.me.uid;
    let n = nodes.get(d.id);
    if (!n) {
      const el = document.createElement("div");
      const isNew = !first && (!m.createdAt || m.createdAt.toMillis() >= lastKnown);
      el.className = "msg" + (mine ? " mine" : "") + (isNew ? " enter" : "");
      el.tabIndex = 0;
      el.dataset.id = d.id;
      el.onclick = e => { if (!e.target.closest("button, a, audio, img")) el.classList.toggle("show-acts"); };   // no celular não há hover
      el.addEventListener("dblclick", () => { if (cache.get(d.id)?.uid !== state.me.uid) react(d.id, "❤️", el); });
      n = { el, sig: "" };
      nodes.set(d.id, n);
      if (isNew && !wasKnown.has(d.id)) { if (mine) sentByMe = true; else unseen++; }
    }
    // mensagens seguidas da mesma pessoa (até 7 min) ficam juntas
    const cont = !!prev && !m.call && !prev.call && !m.replyTo && prev.uid === m.uid
      && date - (prev.createdAt ? prev.createdAt.toDate() : new Date()) < 7 * 60000;
    n.el.classList.toggle("cont", cont);
    n.el.dataset.time = hhmm(date);
    prev = m;
    const sig = JSON.stringify([m.pinned, friendInfo(m.uid)?.user?.photo?.length, state.me.photo?.length, m.text, m.rich, m.reactions, m.editedAt?.toMillis?.(), m.createdAt?.toMillis?.()]);
    if (sig !== n.sig) { n.sig = sig; fillMessage(n.el, d.id, m); }
    children.push(n.el);
  });
  nodes.forEach((n, id) => { if (!cache.has(id)) { n.el.remove(); nodes.delete(id); } });
  if (!cache.size) children.push(placeholder("Nenhuma mensagem ainda. Diga oi para " + state.current.username + "."));

  // sincroniza sem recriar nós que já estão no lugar (não interrompe áudio tocando)
  const wanted = new Set(children);
  [...box.children].forEach(c => { if (!wanted.has(c)) c.remove(); });
  children.forEach((c, i) => { if (box.children[i] !== c) box.insertBefore(c, box.children[i] || null); });

  if (editingId !== null && !cache.has(editingId)) stopEditing();   // a mensagem foi apagada
  paintTicks();
  paintTyping();
  if ($("msg-search").value) runSearch();
  if (end || sentByMe) toEnd(!first);
  else if (box.scrollHeight !== fromHeight && !unseen) box.scrollTop = fromTop + box.scrollHeight - fromHeight;
  syncToEnd();
  if (end) setTimeout(readIfVisible, 100);
}

function listen() {
  if (unsubChat) unsubChat();
  let first = !nodes.size;
  const q = query(msgsCol(), orderBy("createdAt", "asc"), limitToLast(pageSize));
  unsubChat = onSnapshot(q, snap => { render(snap, first); first = false; }, e => {
    console.warn(e);
    toast("Não foi possível carregar a conversa.");
  });
}

// guarda o rascunho e limpa tudo o que pertence à conversa aberta
function leaveCurrent() {
  if (!state.current) return;
  finishRecording(false);
  stopTyping();
  stopEditing();
  cancelReply();
  const { text, rich } = serialize(editor);
  if (text) drafts.set(state.current.uid, { text, rich });
  else drafts.delete(state.current.uid);
  clearTimeout(typingHide);
  if (unsubChat) unsubChat();
  unsubChat = null;
  clearInterval(sweepTimer);
  cache.clear();
  nodes.clear();
  unseen = 0;
  pageSize = PAGE;
  closeSearch();
  closePins();
  $("emoji-pop").classList.add("hidden");
}

export function openChat(friend) {
  $("app").classList.add("chatting");
  if (state.current?.uid === friend.uid) { showView("chat"); renderLists(); return editor.focus(); }
  leaveCurrent();
  state.current = friend;
  $("send").classList.remove("hidden");
  $("call-btns").classList.remove("hidden");
  $("peer-av").classList.remove("hidden");
  $("peer-info").disabled = false;
  $("msgs").replaceChildren();
  paintHeader();
  loadEditor(drafts.get(friend.uid));
  showView("chat");
  const wrap = $("view-chat");
  wrap.classList.remove("swap"); void wrap.offsetWidth; wrap.classList.add("swap");
  sfx("open");
  renderLists();
  sweepTimer = setInterval(sweepExpired, 15000);
  listen();
  editor.focus();
}

export function closeChat(forgetDrafts) {
  leaveCurrent();
  if (forgetDrafts === true) drafts.clear();
  clearEditor();
  state.current = null;
  $("app").classList.remove("chatting");
  $("chat-title").textContent = "Conversas";
  $("chat-sub").textContent = "";
  $("send").classList.add("hidden");
  $("call-btns").classList.add("hidden");
  $("to-end").classList.add("hidden");
  $("peer-av").classList.add("hidden");
  $("peer-info").disabled = true;
  $("msgs").replaceChildren();
  showView("friends");
  renderLists();
}
