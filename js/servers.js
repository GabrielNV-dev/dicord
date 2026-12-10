/* ==========================================================
   Servidores (estilo comunidade): canais de texto e de voz, convites e membros.

   servers/{id}
     name, owner, members[], memberNames{uid:nome}, icon (data URL), inviteCode,
     channels: [{ id, name, type: "text" | "voice" }], createdAt
   servers/{id}/channels/{cid}/messages/*      mensagens dos canais de texto
   servers/{id}/channels/{cid}/calls/main/*    sala do canal de voz (ver groupcall.js)
   servers/{id}/joins/{uid}                    "ticket" de quem entrou por convite
   invites/{codigo}                            { serverId, serverName }  → abre o convite
   explore/{id}                                vitrine dos servidores públicos (o dono mantém)
   ========================================================== */
import { db } from "./firebase.js";
import {
  collection, doc, setDoc, updateDoc, deleteDoc, getDoc, getDocs, addDoc, limit, onSnapshot, query, where, orderBy,
  limitToLast, documentId, serverTimestamp, arrayUnion, arrayRemove, deleteField
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $, toast, avatar, safeImage, hhmm, dayLabel, confirmTap } from "./utils.js";
import { gifButton, gifImage, safeGif } from "./gifs.js";
import { state } from "./state.js";
import { squarePhoto } from "./media.js";
import { showView } from "./nav.js";
import { presenceKind } from "./social.js";
import { openProfile } from "./profile-view.js";
import { bump } from "./stats.js";
import { sfx } from "./sound.js";
import { joinVoiceChannel, leaveGroupCall, voiceRoom } from "./groupcall.js";

const MAX_MEMBERS = 50;
const STALE_MS = 90000;

/* ---------- utilidades ---------- */
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const rid = (n = 8) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("");
const inviteCode = () => rid(8).toUpperCase();
const slug = s => s.toLowerCase().trim().replace(/\s+/g, "-").replace(/[^\p{L}\p{N}_-]/gu, "").slice(0, 30);
const ms = v => v?.toMillis?.() ?? null;
const COLORS = ["#5fd0b8", "#f2b66d", "#9bb8ff", "#e59bd6", "#b5d97a", "#ff9d8a"];
const colorOf = s => COLORS[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
const store = {
  get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignora */ } }
};

const ICON = {
  hash: '<path d="M5 9h14M5 15h14M10 3 8 21M16 3l-2 18"/>',
  speaker: '<path d="M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  invite: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M19 8v6M16 11h6"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  people: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M16 4a4 4 0 0 1 0 8M18 15a6 6 0 0 1 4 6"/>',
  camera: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  crown: '<path d="m3 8 4.5 4L12 5l4.5 7L21 8l-2 11H5z"/>'
};
const svg = (n, cls = "") => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n]}</svg>`;
const iconBtn = (name, label, cls, fn) => {
  const b = el("button", "icon " + (cls || "")); b.type = "button"; b.title = label; b.setAttribute("aria-label", label);
  b.innerHTML = svg(name); if (fn) b.onclick = e => { e.stopPropagation(); fn(e); };
  return b;
};

/* ---------- estado ---------- */
let servers = [];
let unsubServers = null, unsubMsgs = null;
let unsubUsers = [], usersKey = "";
let unsubVoice = [], voiceKey = "";
let activeId = null, activeCh = null;
let pendingOpen = null;
let membersOpen = !matchMedia("(max-width: 900px)").matches;
let tick = null, firstPaint = true;
const users = new Map();          // uid -> perfil (foto, presença)
const voicePeers = new Map();     // channelId -> [{ uid, name }]

const current = () => servers.find(s => s.id === activeId) || null;
const channelsOf = s => Array.isArray(s?.channels) ? s.channels : [];
const channelOf = (s, id) => channelsOf(s).find(c => c.id === id) || null;
const isOwner = s => !!s && s.owner === state.me?.uid;
const memberName = (s, uid) => s.memberNames?.[uid] || "Ex-membro";

/* ---------- janelas ---------- */
function modal(build) {
  const wrap = el("div", "modal srv-modal"), card = el("div", "modal-card srv-card");
  wrap.append(card);
  const onKey = e => { if (e.key === "Escape") close(); };
  const close = () => { wrap.remove(); document.removeEventListener("keydown", onKey); };
  wrap.addEventListener("mousedown", e => { if (e.target === wrap) close(); });
  document.addEventListener("keydown", onKey);
  document.body.append(wrap);
  build(card, close);
  return close;
}
const closeBtn = close => { const b = iconBtn("close", "Fechar", "srv-x", close); return b; };
const h2 = t => el("h2", "srv-h", t);
const sub = t => el("p", "srv-sub", t);
const field = (label, input) => { const l = el("label", "srv-field", label); l.append(input); return l; };
const textInput = (value, max, placeholder = "") => {
  const i = el("input"); i.type = "text"; i.value = value || ""; i.maxLength = max; i.placeholder = placeholder; i.autocomplete = "off";
  return i;
};
const actions = (...btns) => { const d = el("div", "srv-actions"); d.append(...btns); return d; };
const btn = (text, cls, fn) => { const b = el("button", cls || "", text); b.type = "button"; if (fn) b.onclick = () => fn(b); return b; };

// caixa "deixar público" + descrição que aparece na vitrine
function publicToggle(isPublic, description) {
  const wrap = el("div", "srv-pub");
  const lab = el("label", "check");
  const box = el("input"); box.type = "checkbox"; box.checked = !!isPublic;
  lab.append(box, el("span", "", "Servidor público: aparece em Explorar e qualquer pessoa entra sem convite"));
  const desc = el("textarea"); desc.maxLength = 200; desc.rows = 2; desc.value = description || "";
  desc.placeholder = "Conte em uma frase do que é o servidor (aparece em Explorar)";
  const descField = field("Descrição", desc);
  const paint = () => descField.classList.toggle("hidden", !box.checked);
  box.onchange = paint; paint();
  wrap.append(lab, descField);
  return { el: wrap, get public() { return box.checked; }, get description() { return desc.value.trim(); } };
}

function iconPicker(initial) {
  let value = safeImage(initial) ? initial : "";
  const wrap = el("label", "srv-icon-pick"), input = el("input");
  input.type = "file"; input.accept = "image/*"; input.hidden = true;
  const view = el("span", "srv-icon-view"), plus = el("i", "srv-icon-plus", "+");
  wrap.append(input, view, plus);
  const paint = () => {
    wrap.classList.toggle("has", !!value);
    if (value) { view.textContent = ""; view.style.background = `center / cover url("${value}")`; }
    else { view.style.background = ""; view.innerHTML = svg("camera") + "<small>Enviar</small>"; }
  };
  input.onchange = async () => {
    const f = input.files[0]; input.value = "";
    if (!f) return;
    try {
      const v = await squarePhoto(f);
      if (v.length > 38000) throw new Error("grande");
      value = v; paint();
    } catch (e) { toast("Não foi possível usar essa imagem."); }
  };
  paint();
  return { el: wrap, get value() { return value; }, clear() { value = ""; paint(); } };
}

/* ---------- criar servidor (passo 1: molde, passo 2: nome e ícone) ---------- */
const TEMPLATES = {
  own:     { label: "Criar o meu",       ico: "🛠️", text: ["geral"], voice: ["Geral"] },
  games:   { label: "Jogos",             ico: "🎮", text: ["geral", "clipes", "procurando-grupo"], voice: ["Lobby", "Equipe 1", "Equipe 2"] },
  friends: { label: "Amigos",            ico: "💗", text: ["geral", "memes", "fotos"], voice: ["Papo", "Música"] },
  study:   { label: "Grupo de estudos",  ico: "📚", text: ["avisos", "geral", "materiais", "dúvidas"], voice: ["Sala de estudos", "Sala silenciosa"] },
  club:    { label: "Clube escolar",     ico: "🏫", text: ["avisos", "geral", "eventos"], voice: ["Reunião", "Geral"] }
};

function openCreateServer() {
  modal((card, close) => {
    card.classList.add("center");
    card.append(closeBtn(close), h2("Criar seu servidor"),
      sub("Seu servidor é onde você e seus amigos se reúnem. Crie o seu e comece a interagir."));
    const list = el("div", "srv-templates");
    const row = (key, own) => {
      const b = el("button", "srv-tpl" + (own ? " own" : "")); b.type = "button";
      b.append(el("span", "tpl-ico", TEMPLATES[key].ico), el("span", "tpl-name", TEMPLATES[key].label), el("span", "tpl-go", "›"));
      b.onclick = () => { close(); openPersonalize(key); };
      return b;
    };
    list.append(row("own", true), el("h4", "", "Começar de um molde"), ...["games", "friends", "study", "club"].map(k => row(k)));
    const join = el("div", "srv-join");
    join.append(el("b", "", "Já tem um convite?"), btn("Entrar em um servidor", "", () => { close(); openJoin(); }),
      btn("Ou explore servidores públicos", "link srv-regen", () => { close(); openExplore(); }));
    card.append(list, join);
  });
}

function openPersonalize(key) {
  modal((card, close) => {
    card.classList.add("center");
    const picker = iconPicker("");
    const name = textInput(`Servidor de ${state.me.username}`, 40);
    card.append(closeBtn(close), h2("Personalize o seu servidor"),
      sub("Deixe seu novo servidor com a sua cara dando um nome e um ícone a ele. Se quiser, é possível mudar depois."),
      picker.el, field("Nome do servidor *", name));
    const pub = publicToggle(false, "");
    card.append(pub.el,
      el("p", "srv-fine", "Ao criar um servidor, você concorda em manter um ambiente respeitoso para todos."));
    const create = btn("Criar", "primary", async b => {
      const n = name.value.trim();
      if (!n) { name.focus(); return toast("Dê um nome ao servidor."); }
      b.disabled = true; b.textContent = "Criando…";
      try {
        // se o banco não responder (rede bloqueada, regras fora do ar), não fica travado em "Criando…"
        await Promise.race([
          createServer(n, picker.value, TEMPLATES[key], pub.public, pub.description),
          new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error("tempo esgotado"), { code: "timeout" })), 15000))
        ]);
        close();
      } catch (e) {
        console.error("Criar servidor:", e);
        const code = e?.code || e?.message || "erro";
        toast(code === "permission-denied"
          ? "Sem permissão (permission-denied). Publique o firestore.rules novo no Firebase Console."
          : code === "timeout"
            ? "O banco não respondeu. Veja sua conexão e se as regras do Firestore foram publicadas."
            : `Não foi possível criar o servidor (${code}).`, 8000);
        b.disabled = false; b.textContent = "Criar";
      }
    });
    card.append(actions(btn("Voltar", "link", () => { close(); openCreateServer(); }), create));
    name.onkeydown = e => { if (e.key === "Enter") create.click(); };
    name.focus(); name.select();
  });
}

async function createServer(name, icon, tpl, isPublic = false, description = "") {
  const id = doc(collection(db, "servers")).id, code = inviteCode(), me = state.me;
  const channels = [
    ...tpl.text.map(n => ({ id: rid(), name: slug(n), type: "text" })),
    ...tpl.voice.map(n => ({ id: rid(), name: n, type: "voice" }))
  ];
  await setDoc(doc(db, "servers", id), {
    name, owner: me.uid, members: [me.uid], memberNames: { [me.uid]: me.username },
    icon: icon || "", channels, inviteCode: code, public: !!isPublic, description, createdAt: serverTimestamp()
  });
  await setDoc(doc(db, "invites", code), { serverId: id, serverName: name, createdAt: serverTimestamp() });
  pendingOpen = id;
  tryPendingOpen();
  sfx("success");
}

/* ---------- entrar por convite ---------- */
const parseCode = v => {
  const m = String(v).match(/convite=([A-Za-z0-9]+)/);
  return (m ? m[1] : String(v).trim().split(/[\s/]+/).pop()).replace(/[^A-Za-z0-9]/g, "").toUpperCase();
};

function openJoin(prefill = "") {
  modal((card, close) => {
    card.classList.add("center");
    const input = textInput(prefill, 200, "Cole o link ou o código do convite");
    const err = el("p", "srv-err"), preview = el("div", "srv-preview");
    card.append(closeBtn(close), h2("Entrar em um servidor"),
      sub("Cole o link ou o código que alguém te enviou."), field("Convite *", input), err, preview);
    const go = btn("Continuar", "primary", async b => {
      err.textContent = ""; preview.replaceChildren();
      const code = parseCode(input.value);
      if (code.length < 4) { err.textContent = "Cole um link ou código de convite válido."; return; }
      b.disabled = true;
      try {
        const snap = await getDoc(doc(db, "invites", code));
        if (!snap.exists()) { err.textContent = "Convite inválido ou expirado."; return; }
        const inv = snap.data();
        const mine = servers.find(s => s.id === inv.serverId);
        if (mine) { close(); return openServer(mine.id); }
        preview.append(el("b", "", `Você foi convidado para ${inv.serverName}`),
          btn("Entrar no servidor", "primary", async jb => {
            jb.disabled = true;
            try { await joinServer(inv.serverId, code); close(); }
            catch (e) {
              console.error(e); jb.disabled = false;
              err.textContent = "Não foi possível entrar. O convite pode ter sido trocado ou o servidor está lotado (máx. " + MAX_MEMBERS + " pessoas).";
            }
          }));
      } catch (e) { console.error(e); err.textContent = "Não foi possível abrir o convite agora."; }
      finally { b.disabled = false; }
    });
    card.append(actions(btn("Voltar", "link", () => { close(); openCreateServer(); }), go));
    input.onkeydown = e => { if (e.key === "Enter") go.click(); };
    input.focus();
    if (prefill) go.click();
  });
}

async function joinServer(serverId, code) {
  const me = state.me;
  await setDoc(doc(db, "servers", serverId, "joins", me.uid), { code, createdAt: serverTimestamp() });
  await updateDoc(doc(db, "servers", serverId), { members: arrayUnion(me.uid), [`memberNames.${me.uid}`]: me.username });
  getDoc(doc(db, "servers", serverId))
    .then(snap => updateDoc(doc(db, "explore", serverId), { count: (snap.data()?.members || []).length }))
    .catch(() => { /* servidor privado: não está na vitrine */ });
  pendingOpen = serverId;
  tryPendingOpen();
  sfx("join");
}

/* ---------- convidar ---------- */
function openInvite() {
  const s = current(); if (!s) return;
  modal((card, close) => {
    const link = `${location.origin}${location.pathname}?convite=${s.inviteCode}`;
    card.append(closeBtn(close), h2(`Convidar pessoas para ${s.name}`),
      sub("Envie este link a quem você quer chamar. Quem tiver conta no Papo entra com um clique."));
    const linkIn = textInput(link, 300); linkIn.readOnly = true; linkIn.onfocus = () => linkIn.select();
    const copyLink = btn("Copiar", "primary", async b => { await copy(link); b.textContent = "Copiado!"; setTimeout(() => { b.textContent = "Copiar"; }, 1800); });
    const rowLink = el("div", "srv-copy"); rowLink.append(linkIn, copyLink);
    const code = el("div", "srv-code");
    code.append(el("small", "", "Ou use o código"), el("b", "", s.inviteCode), btn("Copiar código", "", async b => { await copy(s.inviteCode); b.textContent = "Copiado!"; setTimeout(() => { b.textContent = "Copiar código"; }, 1800); }));
    card.append(field("Link do convite", rowLink), code);
    if (isOwner(s)) {
      card.append(btn("Gerar novo código (o antigo para de funcionar)", "link srv-regen", async b => {
        b.disabled = true;
        try { await regenInvite(s); close(); toast("Novo convite gerado."); setTimeout(openInvite, 250); }
        catch (e) { console.error(e); b.disabled = false; toast("Não foi possível gerar outro convite."); }
      }));
    }
  });
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); } catch (e) {
    const t = el("textarea"); t.value = text; document.body.append(t); t.select();
    try { document.execCommand("copy"); } catch (err) { /* ignora */ } t.remove();
  }
}
async function regenInvite(s) {
  const code = inviteCode();
  await setDoc(doc(db, "invites", code), { serverId: s.id, serverName: s.name, createdAt: serverTimestamp() });
  await updateDoc(doc(db, "servers", s.id), { inviteCode: code });
  await deleteDoc(doc(db, "invites", s.inviteCode)).catch(console.warn);
}

/* ---------- editar / sair / excluir ---------- */
function openEditServer() {
  const s = current(); if (!s || !isOwner(s)) return;
  modal((card, close) => {
    card.classList.add("center");
    const picker = iconPicker(s.icon), name = textInput(s.name, 40);
    card.append(closeBtn(close), h2("Editar servidor"), picker.el);
    if (picker.value) card.append(btn("Remover ícone", "link srv-regen", () => picker.clear()));
    const pub = publicToggle(s.public, s.description);
    card.append(field("Nome do servidor *", name), pub.el);
    const save = btn("Salvar", "primary", async b => {
      const n = name.value.trim();
      if (!n) return toast("Dê um nome ao servidor.");
      b.disabled = true;
      try {
        await updateDoc(doc(db, "servers", s.id), { name: n, icon: picker.value, public: pub.public, description: pub.description });
        await setDoc(doc(db, "invites", s.inviteCode), { serverId: s.id, serverName: n, createdAt: serverTimestamp() }).catch(console.warn);
        close();
      } catch (e) { console.error(e); b.disabled = false; toast("Não foi possível salvar."); }
    });
    card.append(actions(btn("Cancelar", "link", close), save));
    name.onkeydown = e => { if (e.key === "Enter") save.click(); };
  });
}

function openLeave() {
  const s = current(); if (!s) return;
  const owner = isOwner(s);
  modal((card, close) => {
    card.append(closeBtn(close), h2(owner ? `Excluir ${s.name}` : `Sair de ${s.name}`),
      sub(owner ? "Isso apaga o servidor para todos os membros e não pode ser desfeito."
                : s.public ? "Você deixa de ver os canais. Dá para voltar depois por Explorar."
                           : "Você deixa de ver os canais. Para voltar, vai precisar de um novo convite."));
    const go = btn(owner ? "Excluir servidor" : "Sair do servidor", "danger", async b => {
      b.disabled = true;
      try {
        if (voiceRoom()?.serverId === s.id) await leaveGroupCall();
        if (owner) {
          await deleteDoc(doc(db, "explore", s.id)).catch(console.warn);
          await deleteDoc(doc(db, "invites", s.inviteCode)).catch(console.warn);
          await deleteDoc(doc(db, "servers", s.id));
        } else {
          await updateDoc(doc(db, "servers", s.id), { members: arrayRemove(state.me.uid), [`memberNames.${state.me.uid}`]: deleteField() });
          deleteDoc(doc(db, "servers", s.id, "joins", state.me.uid)).catch(console.warn);
          if (s.public) updateDoc(doc(db, "explore", s.id), { count: s.members.length - 1 }).catch(() => {});
        }
        close();
      } catch (e) { console.error(e); b.disabled = false; toast("Não foi possível concluir."); }
    });
    card.append(actions(btn("Cancelar", "link", close), go));
  });
}

async function kick(s, uid) {
  try {
    await updateDoc(doc(db, "servers", s.id), { members: arrayRemove(uid), [`memberNames.${uid}`]: deleteField() });
    deleteDoc(doc(db, "servers", s.id, "joins", uid)).catch(console.warn);
    toast(`${memberName(s, uid)} foi removido do servidor.`);
  } catch (e) { console.error(e); toast("Não foi possível expulsar."); }
}

/* ---------- canais ---------- */
function openChannelForm(type, existing) {
  const s = current(); if (!s || !isOwner(s)) return;
  modal((card, close) => {
    const text = (existing?.type || type) === "text";
    const name = textInput(existing?.name || "", 30, text ? "novo-canal" : "Novo canal de voz");
    card.append(closeBtn(close), h2(existing ? "Editar canal" : text ? "Criar canal de texto" : "Criar canal de voz"));
    if (text) card.append(sub("Nomes de canais de texto ficam em minúsculas, com hífen no lugar de espaços."));
    card.append(field("Nome do canal", name));
    const save = btn(existing ? "Salvar" : "Criar canal", "primary", async b => {
      const n = text ? slug(name.value) : name.value.trim().slice(0, 30);
      if (!n) { name.focus(); return toast("Dê um nome ao canal."); }
      if (!existing && channelsOf(s).length >= 25) return toast("Limite de 25 canais.");
      b.disabled = true;
      try {
        const list = existing
          ? channelsOf(s).map(c => c.id === existing.id ? { ...c, name: n } : c)
          : [...channelsOf(s), { id: rid(), name: n, type: text ? "text" : "voice" }];
        await updateDoc(doc(db, "servers", s.id), { channels: list });
        close();
      } catch (e) { console.error(e); b.disabled = false; toast("Não foi possível salvar o canal."); }
    });
    const bar = [btn("Cancelar", "link", close), save];
    if (existing) {
      const texts = channelsOf(s).filter(c => c.type === "text").length;
      const del = btn("Excluir canal", "danger", async b => {
        if (existing.type === "text" && texts <= 1) return toast("O servidor precisa de pelo menos um canal de texto.");
        if (!b.dataset.sure) { b.dataset.sure = "1"; b.textContent = "Confirmar exclusão?"; return; }
        b.disabled = true;
        try { await updateDoc(doc(db, "servers", s.id), { channels: channelsOf(s).filter(c => c.id !== existing.id) }); close(); }
        catch (e) { console.error(e); b.disabled = false; toast("Não foi possível excluir."); }
      });
      bar.unshift(del);
    }
    card.append(actions(...bar));
    name.onkeydown = e => { if (e.key === "Enter") save.click(); };
    name.focus(); name.select();
  });
}

/* ---------- barra lateral esquerda (rail) ---------- */
function paintServerIcon(node, s) {
  if (safeImage(s.icon)) { node.textContent = ""; node.style.background = `center / cover url("${s.icon}")`; return; }
  const ac = s.name.split(/\s+/).filter(Boolean).map(w => [...w][0]).join("").slice(0, 4) || "?";
  node.textContent = ac;
  node.style.background = colorOf(s.name);
  node.dataset.len = String(ac.length);
}

/* ---------- explorar servidores públicos ---------- */
function openExplore() {
  modal((card, close) => {
    card.classList.add("srv-explore");
    const search = textInput("", 60, "Buscar servidor pelo nome ou descrição");
    search.type = "search";
    const grid = el("div", "srv-grid"), info = el("p", "srv-sub", "Carregando…");
    card.append(closeBtn(close), h2("Explorar servidores"),
      sub("Servidores que os donos deixaram públicos. Entre em qualquer um, sem precisar de convite."),
      search, info, grid);
    let list = [];
    const paint = () => {
      const q = search.value.trim().toLowerCase();
      const shown = list.filter(x => !q || (x.name + " " + (x.description || "")).toLowerCase().includes(q));
      grid.replaceChildren();
      info.textContent = !list.length ? "Ainda não há servidores públicos. Deixe o seu público em Editar servidor!"
        : !shown.length ? "Nenhum servidor com esse nome." : "";
      for (const x of shown) {
        const c = el("article", "srv-ex");
        const av = el("span", "avatar srv-av"); paintServerIcon(av, x);
        const head = el("div", "srv-ex-head"); head.append(av, el("b", "", x.name));
        const full = x.count >= MAX_MEMBERS, mine = servers.some(s => s.id === x.id);
        const go = mine ? btn("Abrir", "", () => { close(); openServer(x.id); })
          : btn(full ? "Lotado" : "Entrar", "primary", async b => {
            b.disabled = true; b.textContent = "Entrando…";
            try { await joinServer(x.id, x.inviteCode); close(); }
            catch (e) {
              console.error(e); b.disabled = false; b.textContent = "Entrar";
              toast("Não deu para entrar: o servidor pode ter lotado ou deixado de ser público.");
            }
          });
        if (full && !mine) go.disabled = true;
        const foot = el("div", "srv-ex-foot");
        foot.append(el("small", "", `${x.count} ${x.count === 1 ? "membro" : "membros"}`), go);
        c.append(head, el("p", "", x.description || "Sem descrição."), foot);
        grid.append(c);
      }
    };
    search.oninput = paint;
    getDocs(query(collection(db, "explore"), orderBy("count", "desc"), limit(60)))
      .then(snap => { list = snap.docs.map(d => ({ id: d.id, ...d.data() })); paint(); })
      .catch(e => {
        console.error("Explorar:", e);
        info.textContent = e?.code === "permission-denied"
          ? "Sem permissão. Publique o firestore.rules novo no Firebase Console."
          : "Não foi possível carregar os servidores agora.";
      });
    search.focus();
  });
}

// o dono mantém a vitrine em dia: nome, ícone, descrição, convite e número de membros
const synced = new Map();
function syncExplore() {
  for (const s of servers) {
    if (s.owner !== state.me?.uid) continue;
    const data = s.public ? {
      name: s.name, icon: s.icon || "", description: s.description || "", inviteCode: s.inviteCode,
      count: (s.members || []).length, ownerName: s.memberNames?.[s.owner] || ""
    } : null;
    const key = JSON.stringify(data);
    if (synced.get(s.id) === key) continue;
    synced.set(s.id, key);
    const ref = doc(db, "explore", s.id);
    (data ? setDoc(ref, { ...data, updatedAt: serverTimestamp() }) : deleteDoc(ref))
      .catch(e => { synced.delete(s.id); console.warn("Explorar:", e); });
  }
}

function renderRail() {
  const box = $("server-list");
  box.replaceChildren();
  $("server-sep").classList.toggle("hidden", !servers.length);
  const room = voiceRoom();
  for (const s of servers) {
    const b = el("button", "rail-btn srv" + (s.id === activeId ? " on" : "") + (room?.serverId === s.id ? " calling" : ""));
    b.type = "button"; b.title = s.name; b.setAttribute("aria-label", s.name);
    const av = el("span", "avatar srv-av"); paintServerIcon(av, s);
    b.append(av); b.onclick = () => openServer(s.id);
    box.append(b);
  }
}

/* ---------- barra lateral do servidor (canais) ---------- */
function renderSide() {
  const s = current();
  if (!s) return;
  $("srv-name").textContent = s.name;
  const box = $("srv-channels");
  box.replaceChildren();
  const owner = isOwner(s), room = voiceRoom();

  const section = (title, type) => {
    const head = el("div", "chan-head");
    head.append(el("span", "", title));
    if (owner) head.append(iconBtn("plus", type === "text" ? "Criar canal de texto" : "Criar canal de voz", "chan-add", () => openChannelForm(type)));
    box.append(head);
  };

  section("Canais de Texto", "text");
  for (const c of channelsOf(s).filter(x => x.type === "text")) {
    const row = el("div", "chan" + (c.id === activeCh ? " on" : ""));
    const b = el("button", "chan-btn"); b.type = "button";
    b.innerHTML = svg("hash", "chan-ico"); b.append(el("span", "chan-name", c.name));
    b.onclick = () => selectChannel(c.id, true);
    row.append(b);
    if (owner) row.append(iconBtn("gear", "Editar canal", "chan-gear", () => openChannelForm("text", c)));
    box.append(row);
  }

  section("Canais de Voz", "voice");
  for (const c of channelsOf(s).filter(x => x.type === "voice")) {
    const here = room?.channelId === c.id;
    const row = el("div", "chan voice" + (here ? " live" : ""));
    const b = el("button", "chan-btn"); b.type = "button";
    b.innerHTML = svg("speaker", "chan-ico"); b.append(el("span", "chan-name", c.name));
    b.onclick = () => voiceClick(s, c);
    row.append(b);
    if (owner) row.append(iconBtn("gear", "Editar canal", "chan-gear", () => openChannelForm("voice", c)));
    box.append(row);
    const inside = voicePeers.get(c.id) || [];
    if (inside.length) {
      const ul = el("div", "vc-users");
      for (const p of inside) {
        const u = el("div", "vc-user"), av = el("span", "avatar");
        avatar(av, p.name || "?", users.get(p.uid)?.photo);
        u.append(av, el("span", "", p.name || "Membro"));
        ul.append(u);
      }
      box.append(ul);
    }
  }
}

function voiceClick(s, c) {
  const room = voiceRoom();
  if (room?.channelId === c.id && room.serverId === s.id) { $("gcall")?.classList.remove("min"); return; }
  joinVoiceChannel(s, c, false);
}

/* ---------- abrir servidor / canal ---------- */
function tryPendingOpen() {
  if (pendingOpen && servers.some(s => s.id === pendingOpen)) { const id = pendingOpen; pendingOpen = null; openServer(id); }
}

function openServer(id) {
  const s = servers.find(x => x.id === id);
  if (!s) return;
  activeId = id;
  const saved = store.get("papo-srv-ch-" + id);
  const first = channelsOf(s).find(c => c.id === saved && c.type === "text") || channelsOf(s).find(c => c.type === "text");
  $("app").classList.remove("chatting");
  showView("server");
  watchUsers(s); watchVoice(s);
  renderRail(); renderSide(); renderMembers();
  selectChannel(first?.id || null, false);
  sfx("open");
}

function selectChannel(chId, focusMain) {
  const s = current(); if (!s) return;
  activeCh = chId;
  if (chId) store.set("papo-srv-ch-" + s.id, chId);
  if (focusMain) $("app").classList.add("chatting");
  renderSide();
  const ch = channelOf(s, chId);
  $("srv-ch-name").textContent = ch ? ch.name : "";
  $("srv-input").placeholder = ch ? `Conversar em #${ch.name}` : "";
  $("srv-input").disabled = !ch;
  if (unsubMsgs) unsubMsgs();
  unsubMsgs = null; firstPaint = true;
  $("srv-msgs").replaceChildren();
  if (!ch) return;
  const q = query(collection(db, "servers", s.id, "channels", ch.id, "messages"), orderBy("createdAt", "asc"), limitToLast(150));
  unsubMsgs = onSnapshot(q, snap => {
    if (activeCh !== ch.id) return;
    renderMessages(snap.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) })), s, ch);
  }, e => { console.error(e); toast("Não foi possível carregar o canal. Publique as regras novas do Firestore."); });
  if (focusMain || !matchMedia("(max-width: 720px)").matches) $("srv-input").focus({ preventScroll: true });
}

/* ---------- mensagens ---------- */
function linkify(text) {
  const frag = document.createDocumentFragment();
  text.split(/(https?:\/\/[^\s<>"']+)/g).forEach((part, i) => {
    if (i % 2) {
      const a = el("a", "", part); a.href = part; a.target = "_blank"; a.rel = "noopener noreferrer"; frag.append(a);
    } else if (part) frag.append(document.createTextNode(part));
  });
  return frag;
}

function welcome(s, ch) {
  const first = channelsOf(s).find(c => c.type === "text")?.id === ch.id;
  const w = el("div", "srv-welcome");
  w.append(el("h1", "", first ? `Bem-vindo(a) a ${s.name}` : `Bem-vindo(a) a #${ch.name}!`),
    el("p", "", first ? "Este é seu servidor, novinho em folha. Aqui vão algumas dicas para ajudar você a começar."
                      : `Este é o começo do canal #${ch.name}.`));
  if (first) {
    const card = (ico, text, fn) => {
      const b = el("button", "srv-tip"); b.type = "button";
      b.append(el("span", "tip-ico", ico), el("span", "tip-text", text), el("span", "tpl-go", "›")); b.onclick = fn; return b;
    };
    w.append(card("🧑‍🤝‍🧑", "Convide seus amigos", openInvite));
    if (isOwner(s)) w.append(card("🖼️", "Personalize seu servidor com um ícone", openEditServer));
    w.append(card("💬", "Envie sua primeira mensagem", () => $("srv-input").focus()));
  }
  return w;
}

function renderMessages(list, s, ch) {
  const box = $("srv-msgs");
  const atBottom = firstPaint || box.scrollHeight - box.scrollTop - box.clientHeight < 90;
  const prev = box.scrollTop;
  box.replaceChildren();
  if (!list.length) { box.append(welcome(s, ch)); firstPaint = false; return; }
  const owner = isOwner(s);
  let last = null;
  for (const m of list) {
    const when = m.createdAt?.toDate ? m.createdAt.toDate() : new Date();
    if (!last || last.when.toDateString() !== when.toDateString()) {
      const d = el("div", "sm-day"); d.append(el("span", "", dayLabel(when))); box.append(d); last = null;
    }
    const cont = last && last.uid === m.uid && when - last.when < 5 * 60000;
    const row = el("article", "sm" + (cont ? " cont" : ""));
    const left = el("div", "sm-left");
    if (cont) left.append(el("time", "", hhmm(when)));
    else { const av = el("span", "avatar"); avatar(av, m.name || memberName(s, m.uid), users.get(m.uid)?.photo); left.append(av); }
    const body = el("div", "sm-body");
    if (!cont) {
      const head = el("header", "sm-head"), nm = el("b", "sm-name", m.name || memberName(s, m.uid));
      nm.style.color = colorOf(m.name || m.uid);
      head.append(nm, el("time", "", `${dayLabel(when)} ${hhmm(when)}`));
      body.append(head);
    }
    const txt = el("div", "sm-text");
    if (safeGif(m.gif)) txt.append(gifImage(m.gif, () => { if (atBottom) box.scrollTop = box.scrollHeight; }));
    else txt.append(linkify(m.text || ""));
    body.append(txt);
    row.append(left, body);
    if (m.uid === state.me.uid || owner) {
      const del = el("button", "sm-del", "×"); del.type = "button"; del.title = "Apagar mensagem"; del.setAttribute("aria-label", "Apagar mensagem");
      del.onclick = () => confirmTap(del, () => deleteDoc(doc(db, "servers", s.id, "channels", ch.id, "messages", m.id)).catch(e => { console.error(e); toast("Não foi possível apagar."); }));
      row.append(del);
    }
    box.append(row);
    last = { uid: m.uid, when };
  }
  box.scrollTop = atBottom ? box.scrollHeight : prev;
  firstPaint = false;
}

async function sendMessage(e) {
  e.preventDefault();
  const s = current(), input = $("srv-input"), text = input.value.trim();
  if (!s || !activeCh || !text) return;
  input.value = ""; autoGrow();
  try {
    await addDoc(collection(db, "servers", s.id, "channels", activeCh, "messages"),
      { uid: state.me.uid, name: state.me.username, text, createdAt: serverTimestamp() });
    bump("msgs");
    sfx("send");
  } catch (err) { console.error(err); input.value = text; autoGrow(); toast("Não foi possível enviar a mensagem."); }
}
function autoGrow() {
  const t = $("srv-input");
  t.style.height = "auto";
  t.style.height = Math.min(t.scrollHeight, 140) + "px";
}

/* ---------- membros ---------- */
function watchUsers(s) {
  const key = s.id + ":" + s.members.join(",");
  if (key === usersKey) return;
  usersKey = key;
  unsubUsers.forEach(u => u());
  unsubUsers = [];
  for (let i = 0; i < s.members.length; i += 10) {
    const chunk = s.members.slice(i, i + 10);
    unsubUsers.push(onSnapshot(query(collection(db, "users"), where(documentId(), "in", chunk)), snap => {
      snap.docChanges().forEach(ch => { if (ch.type === "removed") users.delete(ch.doc.id); else users.set(ch.doc.id, ch.doc.data()); });
      if (activeId === s.id) { renderMembers(); }
    }, e => console.warn("Membros:", e)));
  }
}

function renderMembers() {
  const s = current(), box = $("srv-members");
  box.classList.toggle("hidden", !membersOpen);
  $("srv-toggle-members").setAttribute("aria-pressed", String(membersOpen));
  if (!s) return;
  box.replaceChildren();
  const rows = s.members.map(uid => {
    const u = users.get(uid);
    const kind = uid === state.me.uid ? (presenceKind(u) === "off" ? "online" : presenceKind(u)) : (u ? presenceKind(u) : "off");
    return { uid, name: memberName(s, uid), u, kind };
  }).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  const on = rows.filter(r => r.kind !== "off"), off = rows.filter(r => r.kind === "off");
  const group = (title, list) => {
    if (!list.length) return;
    box.append(el("h4", "mem-title", `${title} — ${list.length}`));
    for (const r of list) {
      const row = el("div", "mem" + (r.kind === "off" ? " off" : ""));
      const wrap = el("div", "av-wrap"), av = el("div", "avatar"), dot = el("i", "dot");
      avatar(av, r.name, r.u?.photo); dot.dataset.kind = r.kind; wrap.append(av, dot);
      row.append(wrap, el("span", "mem-name", r.name));
      row.tabIndex = 0; row.setAttribute("role", "button"); row.title = "Ver perfil";
      const see = () => openProfile({ uid: r.uid, name: r.name, user: r.u });
      row.onclick = see;
      row.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); see(); } };
      if (r.uid === s.owner) { const c = el("span", "mem-crown"); c.title = "Dono do servidor"; c.innerHTML = svg("crown"); row.append(c); }
      else if (isOwner(s)) {
        const k = el("button", "mem-kick", "Expulsar"); k.type = "button";
        k.onclick = e => { e.stopPropagation(); confirmTap(k, () => kick(s, r.uid)); };
        row.append(k);
      }
      box.append(row);
    }
  };
  group("Online", on);
  group("Offline", off);
}

/* ---------- quem está nos canais de voz ---------- */
function watchVoice(s) {
  const voices = channelsOf(s).filter(c => c.type === "voice");
  const key = s.id + ":" + voices.map(c => c.id).join(",");
  if (key === voiceKey) return;
  voiceKey = key;
  unsubVoice.forEach(u => u());
  unsubVoice = []; voicePeers.clear();
  for (const c of voices) {
    unsubVoice.push(onSnapshot(collection(db, "servers", s.id, "channels", c.id, "calls", "main", "peers"), snap => {
      voicePeers.set(c.id, snap.docs.map(d => ({ uid: d.id, ...d.data({ serverTimestamps: "estimate" }) }))
        .filter(p => Date.now() - (ms(p.at) ?? Date.now()) < STALE_MS));
      if (activeId === s.id) renderSide();
    }, e => console.warn("Voz:", e)));
  }
}

/* ---------- menu do servidor ---------- */
function toggleMenu() {
  const old = $("srv-menu");
  if (old) return old.remove();
  const s = current(); if (!s) return;
  const menu = el("div", "srv-menu"); menu.id = "srv-menu";
  const item = (label, ico, fn, cls) => {
    const b = el("button", "srv-menu-item " + (cls || "")); b.type = "button";
    b.append(el("span", "", label)); b.insertAdjacentHTML("beforeend", svg(ico));
    b.onclick = () => { menu.remove(); fn(); };
    menu.append(b);
  };
  item("Convidar pessoas", "invite", openInvite, "accent");
  if (isOwner(s)) {
    item("Editar servidor", "gear", openEditServer);
    item("Criar canal de texto", "hash", () => openChannelForm("text"));
    item("Criar canal de voz", "speaker", () => openChannelForm("voice"));
  }
  menu.append(el("i", "srv-menu-sep"));
  item(isOwner(s) ? "Excluir servidor" : "Sair do servidor", "close", openLeave, "danger");
  menu.onclick = e => e.stopPropagation();
  $("srv-banner").append(menu);
}

/* ---------- ciclo de vida ---------- */
function exitServerMode() {
  activeId = null; activeCh = null;
  if (unsubMsgs) unsubMsgs();
  unsubMsgs = null;
  unsubUsers.forEach(u => u()); unsubUsers = []; usersKey = "";
  unsubVoice.forEach(u => u()); unsubVoice = []; voiceKey = ""; voicePeers.clear();
  $("srv-menu")?.remove();
  renderRail();
}

export const myServers = () => servers;
export const showServer = id => openServer(id);

export function initServers() {
  $("add-server").onclick = openCreateServer;
  $("explore-servers").onclick = openExplore;
  $("srv-menu-btn").onclick = e => { e.stopPropagation(); toggleMenu(); };
  $("srv-invite-btn").onclick = openInvite;
  $("srv-back").onclick = () => $("app").classList.remove("chatting");
  $("srv-compose").onsubmit = sendMessage;
  $("srv-input").after(gifButton(() => {
    const s = current(), ch = activeCh;
    if (!s || !ch) return null;
    return async url => {
      try {
        await addDoc(collection(db, "servers", s.id, "channels", ch, "messages"),
          { uid: state.me.uid, name: state.me.username, text: "GIF", gif: url, createdAt: serverTimestamp() });
        bump("msgs");
        sfx("send");
      } catch (err) { console.error(err); toast("Não foi possível enviar o GIF."); }
    };
  }));
  $("srv-input").addEventListener("input", autoGrow);
  $("srv-input").addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("srv-compose").requestSubmit(); }
  });
  $("srv-toggle-members").onclick = () => { membersOpen = !membersOpen; renderMembers(); };
  document.addEventListener("click", () => $("srv-menu")?.remove());

  // entrou/saiu da tela de servidor (Início, conversa, etc.)
  document.addEventListener("viewchange", () => {
    const inServer = !$("view-server").classList.contains("hidden");
    $("app").classList.toggle("in-server", inServer);
    if (!inServer && activeId) exitServerMode();
  });
  document.addEventListener("groupcallchange", () => { renderRail(); if (activeId) renderSide(); });
}

export function startServers() {
  if (!state.me) return;
  if (unsubServers) unsubServers();
  const q = query(collection(db, "servers"), where("members", "array-contains", state.me.uid));
  unsubServers = onSnapshot(q, snap => {
    servers = snap.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) }))
      .sort((a, b) => (ms(a.createdAt) ?? Infinity) - (ms(b.createdAt) ?? Infinity));
    renderRail();
    syncExplore();
    if (activeId) {
      const s = current();
      if (!s) {                                       // fui removido ou o servidor foi excluído
        toast("Você não está mais nesse servidor.");
        $("home").click();
      } else {
        if (activeCh && !channelOf(s, activeCh)) { const f = channelsOf(s).find(c => c.type === "text"); selectChannel(f?.id || null, false); }
        watchUsers(s); watchVoice(s);
        renderSide(); renderMembers();
        if (!activeCh) { const f = channelsOf(s).find(c => c.type === "text"); if (f) selectChannel(f.id, false); }
        const ch = channelOf(s, activeCh);
        if (ch) $("srv-ch-name").textContent = ch.name;
      }
    }
    tryPendingOpen();
  }, e => console.warn("Servidores:", e));

  clearInterval(tick);
  tick = setInterval(() => { if (activeId) renderSide(); }, 30000);   // some quem ficou "preso" na sala de voz

  // link de convite (?convite=CODIGO)
  const code = new URLSearchParams(location.search).get("convite");
  if (code) {
    history.replaceState(null, "", location.pathname);
    setTimeout(() => openJoin(code), 600);
  }
}

export function stopServers() {
  if (unsubServers) unsubServers();
  unsubServers = null;
  clearInterval(tick);
  exitServerMode();
  servers = []; users.clear(); pendingOpen = null; synced.clear();
  $("server-list").replaceChildren();
  $("server-sep").classList.add("hidden");
  $("app").classList.remove("in-server");
  document.querySelectorAll(".srv-modal").forEach(m => m.remove());
}
