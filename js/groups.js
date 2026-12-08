// Grupos privados: até 10 participantes (você + 9 amigos), só amigos, só texto.
import { db } from "./firebase.js";
import { bump } from "./stats.js";
import { collection, doc, addDoc, updateDoc, query, where, orderBy, limitToLast, onSnapshot, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $, toast, avatar } from "./utils.js";
import { gifButton, gifImage, safeGif } from "./gifs.js";
import { state } from "./state.js";
import { friendList } from "./friends.js";
import { joinGroupCall, leaveGroupCall, activeCallOf, inGroupCall } from "./groupcall.js";
import { sfx, startLoop, stopLoop } from "./sound.js";

const MAX_MEMBERS = 10;          // contando o criador
const MAX_FRIENDS = MAX_MEMBERS - 1;
let refreshTimer = null, unsubGroups = null, stopMessages = null, activeGroup = null, groups = [];

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const button = (text, cls, fn) => { const b = el("button", cls, text); b.type = "button"; b.onclick = fn; return b; };
const groupTitle = g => g.name || g.members.map(uid => g.memberNames?.[uid] || "Membro").join(", ");
const plural = n => `${n} participante${n === 1 ? "" : "s"}`;

/* ---------- janela de criação ---------- */
function openCreate() {
  document.getElementById("group-create-overlay")?.remove();
  const friends = friendList();

  const overlay = el("div", "group-overlay"); overlay.id = "group-create-overlay";
  overlay.onclick = e => { if (e.target === overlay) overlay.remove(); };
  const panel = el("section", "group-create-panel");
  panel.setAttribute("role", "dialog"); panel.setAttribute("aria-label", "Criar grupo");

  const head = el("header", "group-head");
  head.append(el("b", "", "Criar grupo"), button("×", "icon", () => overlay.remove()));
  head.lastChild.setAttribute("aria-label", "Fechar");

  // regras do grupo, sempre visíveis
  const rules = el("ul", "group-rules");
  ["Até 10 pessoas: você + 9 amigos.",
   "Só amigos aceitos podem entrar.",
   "Só quem está no grupo lê e envia mensagens.",
   "Por enquanto é só conversa por texto (sem chamada em grupo)."]
    .forEach(t => rules.append(el("li", "", t)));

  const name = el("input"); name.id = "group-name"; name.placeholder = "Nome do grupo (opcional)"; name.maxLength = 40;
  name.setAttribute("aria-label", "Nome do grupo");

  const selected = new Set();
  const chips = el("div", "group-chips");
  const search = el("input"); search.type = "search"; search.placeholder = "Buscar amigos"; search.setAttribute("aria-label", "Buscar amigos");
  const choices = el("div", "group-choices"); choices.id = "group-choices";
  const counter = el("small", "group-counter");
  const create = button("Criar grupo", "primary", submit);
  create.disabled = true;
  const footer = el("footer", "group-create-footer"); footer.append(counter, create);

  function refresh() {
    const n = selected.size;
    counter.textContent = `${n}/${MAX_FRIENDS} amigos · ${n + 1}/${MAX_MEMBERS} participantes`;
    create.disabled = n < 1;
    chips.replaceChildren(...friends.filter(f => selected.has(f.uid)).map(f =>
      button(f.username + " ×", "group-chip", () => { selected.delete(f.uid); paint(); })));
  }
  function paint() {
    const term = search.value.trim().toLowerCase();
    choices.replaceChildren();
    if (!friends.length) {
      const box = el("div", "group-empty");
      box.append(el("p", "", "Você ainda não tem amigos para montar um grupo."),
        button("Adicionar amigo", "primary", () => { overlay.remove(); $("new-dm").click(); }));
      choices.append(box);
    } else {
      const list = friends.filter(f => f.username.toLowerCase().includes(term));
      if (!list.length) choices.append(el("div", "group-empty", "Nenhum amigo encontrado."));
      list.forEach(f => {
        const label = el("label", "group-choice");
        const check = el("input"); check.type = "checkbox"; check.checked = selected.has(f.uid);
        check.disabled = !check.checked && selected.size >= MAX_FRIENDS;
        check.onchange = () => { check.checked ? selected.add(f.uid) : selected.delete(f.uid); paint(); };
        const av = el("span", "avatar sm"); avatar(av, f.username);
        label.append(av, el("span", "gc-name", f.username), check);
        choices.append(label);
      });
    }
    refresh();
  }
  search.oninput = paint;

  async function submit() {
    if (!selected.size) return toast("Selecione pelo menos um amigo.");
    const members = [state.me.uid, ...selected];
    const memberNames = { [state.me.uid]: state.me.username };
    friends.forEach(f => { if (selected.has(f.uid)) memberNames[f.uid] = f.username; });
    const gname = name.value.trim();
    create.disabled = true; create.textContent = "Criando…";
    try {
      const ref = await addDoc(collection(db, "groups"), {
        name: gname, owner: state.me.uid, members, memberNames,
        createdAt: serverTimestamp(), last: { text: "Grupo criado", uid: state.me.uid, at: serverTimestamp() }
      });
      overlay.remove();
      openGroup({ id: ref.id, name: gname, members, memberNames });
    } catch (e) {
      console.error(e);
      toast("Não foi possível criar o grupo. Publique as regras novas do Firestore.");
      create.disabled = false; create.textContent = "Criar grupo";
    }
  }

  panel.append(head, rules, name, chips, search, choices, footer);
  overlay.append(panel); document.body.append(overlay);
  paint(); name.focus();
}

/* ---------- lista na barra lateral ---------- */
function renderGroupList() {
  const box = $("group-list"); if (!box) return;
  box.replaceChildren();
  $("group-count").textContent = groups.length ? `(${groups.length})` : "";
  if (!groups.length) { box.append(el("div", "group-none", "Nenhum grupo ainda. Use “Criar grupo” acima.")); return; }
  [...groups].sort((a, b) => (b.last?.at?.seconds || 0) - (a.last?.at?.seconds || 0)).forEach(g => {
    const row = el("button", "group-list-item"); row.type = "button"; row.onclick = () => openGroup(g);
    const ic = el("span", "group-ic", "👥");
    const info = el("span", "group-info");
    const live = activeCallOf(g);
    info.append(el("b", "", groupTitle(g)), el("small", live ? "live" : "", live ? "● Ligação em andamento" : plural(g.members.length)));
    row.classList.toggle("in-call", !!live);
    row.append(ic, info); box.append(row);
  });
}

/* ---------- conversa do grupo ---------- */
function ensureChat() {
  if ($("group-overlay")) return;
  const overlay = el("div", "group-overlay hidden"); overlay.id = "group-overlay";
  const panel = el("section", "group-panel");
  const head = el("header", "group-head");
  const back = button("‹", "icon", closeGroup); back.setAttribute("aria-label", "Voltar");
  const titles = el("div", "group-titles");
  titles.append(el("b", "", ""), el("small", "", ""));
  titles.firstChild.id = "group-title"; titles.lastChild.id = "group-sub";
  const svg = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  const voice = button("", "icon group-call-btn", () => startFromChat(false)); voice.id = "group-voice";
  voice.title = "Ligação de voz"; voice.setAttribute("aria-label", "Ligação de voz em grupo");
  voice.innerHTML = svg('<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>');
  const video = button("", "icon group-call-btn", () => startFromChat(true)); video.id = "group-video";
  video.title = "Ligação de vídeo"; video.setAttribute("aria-label", "Ligação de vídeo em grupo");
  video.innerHTML = svg('<rect x="2" y="6" width="14" height="12" rx="2"/><path d="m22 8-6 4 6 4z"/>');
  head.append(back, titles, voice, video);
  const strip = el("div", "group-call-strip hidden"); strip.id = "group-call-strip";
  const body = el("div", "group-body"); body.id = "group-body";
  const form = el("form", "group-compose"); form.id = "group-compose";
  const input = el("input"); input.id = "group-message"; input.maxLength = 1000; input.placeholder = "Enviar mensagem ao grupo…"; input.autocomplete = "off";
  const send = el("button", "primary", "Enviar"); send.type = "submit";
  const gif = gifButton(() => {
    const g = activeGroup;
    return g && (url => postGroup(g, { text: "GIF", gif: url }));
  });
  form.append(input, gif, send); form.onsubmit = sendMessage;
  panel.append(head, strip, body, form); overlay.append(panel); document.body.append(overlay);
}

function openGroup(g) {
  ensureChat(); activeGroup = g;
  $("group-overlay").classList.remove("hidden");
  $("group-title").textContent = groupTitle(g);
  $("group-sub").textContent = `${plural(g.members.length)} · ${g.members.map(u => g.memberNames?.[u] || "Membro").join(", ")}`;
  const body = $("group-body"); body.replaceChildren();
  const messages = el("div", "group-messages"); messages.id = "group-messages"; body.append(messages);
  if (stopMessages) stopMessages();
  const q = query(collection(db, "groups", g.id, "messages"), orderBy("createdAt", "asc"), limitToLast(100));
  stopMessages = onSnapshot(q, snap => {
    messages.replaceChildren();
    if (snap.empty) messages.append(el("div", "group-none", "Nenhuma mensagem ainda. Diga olá! 👋"));
    snap.forEach(d => {
      const m = d.data(), mine = m.uid === state.me.uid;
      const row = el("article", "group-msg" + (mine ? " mine" : ""));
      row.append(el("b", "", mine ? "Você" : (g.memberNames?.[m.uid] || "Membro")), safeGif(m.gif) ? gifImage(m.gif, () => { messages.scrollTop = messages.scrollHeight; }) : el("p", "", m.text || ""));
      if (m.createdAt?.toDate) row.append(el("time", "", m.createdAt.toDate().toLocaleString("pt-BR", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })));
      messages.append(row);
    });
    messages.scrollTop = messages.scrollHeight;
  }, e => { console.error(e); toast("Não foi possível carregar as mensagens do grupo."); });
  renderCallStrip();
  $("group-message").focus();
}

async function sendMessage(e) {
  e.preventDefault();
  const input = $("group-message"), text = input.value.trim();
  if (!text || !activeGroup) return;
  input.value = "";
  if (!await postGroup(activeGroup, { text })) input.value = text;
}

async function postGroup(g, data) {
  try {
    await addDoc(collection(db, "groups", g.id, "messages"), { uid: state.me.uid, ...data, createdAt: serverTimestamp() });
    bump("msgs");
    // mantém a lista ordenada pela última mensagem (regras só permitem alterar "last")
    updateDoc(doc(db, "groups", g.id), { last: { text: data.text.slice(0, 1000), uid: state.me.uid, at: serverTimestamp() } }).catch(() => {});
    return true;
  } catch (err) { console.error(err); toast("Não foi possível enviar a mensagem."); return false; }
}

/* ---------- ligação em grupo ---------- */
function startFromChat(video) {
  if (!activeGroup) return;
  joinGroupCall(activeGroup, video, groupTitle(activeGroup));
}

// faixa verde dentro do chat: "tem ligação rolando — Entrar"
function renderCallStrip() {
  const strip = $("group-call-strip"); if (!strip) return;
  const g = activeGroup, live = g && activeCallOf(g), mine = g && inGroupCall() === g.id;
  strip.replaceChildren();
  strip.classList.toggle("hidden", !live);
  for (const id of ["group-voice", "group-video"]) $(id).disabled = !!live && !!mine;
  if (!live) return;
  strip.append(el("span", "", mine ? "Você está na ligação" : `📞 Ligação em andamento · iniciada por ${live.byName || "alguém"}`));
  if (mine) strip.append(button("Abrir", "primary", () => $("gcall").classList.remove("min")));
  else {
    strip.append(button("Entrar", "primary", () => startFromChat(false)));
    strip.append(button("Com vídeo", "", () => startFromChat(true)));
  }
}

// aviso no topo quando alguém inicia uma ligação em um dos seus grupos
let ringTimer = null;
const seenCalls = new Map();            // groupId -> id da ligação já avisada
function hideRing() { $("group-ring")?.remove(); stopLoop("ring"); clearTimeout(ringTimer); }
function showRing(g, a) {
  hideRing();
  const box = el("div", "group-ring"); box.id = "group-ring"; box.setAttribute("role", "alert");
  const text = el("div", "gr-text");
  text.append(el("b", "", `${a.byName || "Alguém"} está ligando`), el("small", "", `no grupo ${groupTitle(g)}`));
  const go = (video) => () => { hideRing(); openGroup(g); joinGroupCall(g, video, groupTitle(g)); };
  box.append(el("span", "gr-ic", "📞"), text, button("Atender", "primary", go(false)), button("Vídeo", "", go(true)), button("Ignorar", "icon", hideRing));
  box.lastChild.textContent = "×"; box.lastChild.setAttribute("aria-label", "Ignorar");
  document.body.append(box);
  startLoop("ring");
  ringTimer = setTimeout(hideRing, 20000);
}
function checkCalls() {
  for (const g of groups) {
    const a = activeCallOf(g);
    if (!a) { seenCalls.delete(g.id); continue; }
    if (seenCalls.get(g.id) === a.id) continue;
    seenCalls.set(g.id, a.id);
    if (a.by !== state.me?.uid && !inGroupCall() && state.me?.status !== "dnd") showRing(g, a);
  }
  if ($("group-ring") && !groups.some(g => activeCallOf(g))) hideRing();
}
document.addEventListener("groupcallchange", () => { if (inGroupCall()) hideRing(); renderGroupList(); renderCallStrip(); });

function closeGroup() {
  $("group-overlay")?.classList.add("hidden");
  if (stopMessages) stopMessages();
  stopMessages = null; activeGroup = null;
}

/* ---------- ciclo de vida ---------- */
export function initGroups() {
  $("create-group").onclick = openCreate;
  $("create-group-head").onclick = openCreate;
  renderGroupList();
}
export function startGroups() {
  if (!state.me) return;
  if (unsubGroups) unsubGroups();
  const q = query(collection(db, "groups"), where("members", "array-contains", state.me.uid));
  unsubGroups = onSnapshot(q, snap => {
    groups = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderGroupList();
    if (activeGroup) { const fresh = groups.find(g => g.id === activeGroup.id); if (fresh) activeGroup = fresh; renderCallStrip(); }
    checkCalls();
  }, e => console.warn("Grupos:", e));
  clearInterval(refreshTimer);
  refreshTimer = setInterval(() => { renderGroupList(); renderCallStrip(); }, 30000);   // ligações sem sinal de vida somem sozinhas
}
export function stopGroups() {
  if (unsubGroups) unsubGroups(); unsubGroups = null;
  clearInterval(refreshTimer); hideRing(); seenCalls.clear();
  leaveGroupCall();
  closeGroup(); groups = []; renderGroupList();
}
