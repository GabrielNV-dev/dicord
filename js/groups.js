// Grupos privados: até 10 participantes (você + 9 amigos), só amigos, só texto.
import { db } from "./firebase.js";
import { collection, doc, addDoc, updateDoc, query, where, orderBy, limitToLast, onSnapshot, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $, toast, avatar } from "./utils.js";
import { state } from "./state.js";
import { friendList } from "./friends.js";

const MAX_MEMBERS = 10;          // contando o criador
const MAX_FRIENDS = MAX_MEMBERS - 1;
let unsubGroups = null, stopMessages = null, activeGroup = null, groups = [];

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
    info.append(el("b", "", groupTitle(g)), el("small", "", plural(g.members.length)));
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
  head.append(back, titles);
  const body = el("div", "group-body"); body.id = "group-body";
  const form = el("form", "group-compose"); form.id = "group-compose";
  const input = el("input"); input.id = "group-message"; input.maxLength = 1000; input.placeholder = "Enviar mensagem ao grupo…"; input.autocomplete = "off";
  const send = el("button", "primary", "Enviar"); send.type = "submit";
  form.append(input, send); form.onsubmit = sendMessage;
  panel.append(head, body, form); overlay.append(panel); document.body.append(overlay);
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
      row.append(el("b", "", mine ? "Você" : (g.memberNames?.[m.uid] || "Membro")), el("p", "", m.text || ""));
      if (m.createdAt?.toDate) row.append(el("time", "", m.createdAt.toDate().toLocaleString("pt-BR", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })));
      messages.append(row);
    });
    messages.scrollTop = messages.scrollHeight;
  }, e => { console.error(e); toast("Não foi possível carregar as mensagens do grupo."); });
  $("group-message").focus();
}

async function sendMessage(e) {
  e.preventDefault();
  const input = $("group-message"), text = input.value.trim();
  if (!text || !activeGroup) return;
  const g = activeGroup; input.value = "";
  try {
    await addDoc(collection(db, "groups", g.id, "messages"), { uid: state.me.uid, text, createdAt: serverTimestamp() });
    // mantém a lista ordenada pela última mensagem (regras só permitem alterar "last")
    updateDoc(doc(db, "groups", g.id), { last: { text: text.slice(0, 1000), uid: state.me.uid, at: serverTimestamp() } }).catch(() => {});
  } catch (err) { console.error(err); input.value = text; toast("Não foi possível enviar a mensagem."); }
}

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
    if (activeGroup) { const fresh = groups.find(g => g.id === activeGroup.id); if (fresh) activeGroup = fresh; }
  }, e => console.warn("Grupos:", e));
}
export function stopGroups() {
  if (unsubGroups) unsubGroups(); unsubGroups = null;
  closeGroup(); groups = []; renderGroupList();
}
