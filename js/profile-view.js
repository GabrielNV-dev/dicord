// Janela de perfil em duas colunas: quem é a pessoa à esquerda;
// atividade, amigos em comum e servidores em comum à direita.
import { db } from "./firebase.js";
import { doc, getDoc, setDoc, deleteDoc, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $, avatar, safeImage, openModal, closeModal, toast, btn, confirmTap, empty } from "./utils.js";
import { state } from "./state.js";
import { accentOf, paintBanner, bannerImgOf, avatarGifOf, paintAvatarGif, medal, openBadges, safeLink, applyLook, withStyle, hasStyle2, styleSwitch } from "./profile-card.js";
import { evaluate, bestOf, badgeById, pinOwner, isOwner, ownerTag } from "./badges.js";
import { loadStats, ctxOf } from "./stats.js";
import { friendList, friendInfo, requestWith, sendRequest, acceptRequest, renderLists } from "./friends.js";
import { presenceKind, presenceText, dotKind } from "./social.js";
import { myServers, showServer } from "./servers.js";
import { openChat } from "./chat.js";
import { startCall } from "./call.js";
import { prefs } from "./notify.js";
import { sfx } from "./sound.js";

let cur = null;          // { uid, name, user, tab, mutual, style }
let noteTimer = null, pendingNote = null;

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const isMe = () => cur.uid === state.me.uid;
const friendOf = uid => friendList().find(f => f.uid === uid);
const longDate = d => d.toLocaleDateString("pt-BR", { day: "numeric", month: "short", year: "numeric" });
const noteRef = uid => doc(db, "users", state.me.uid, "notes", uid);

/** Abre o perfil de qualquer pessoa. `user` é opcional: se faltar, é lido do banco. */
export async function openProfile({ uid, name, user }) {
  flushNote();
  const known = uid === state.me.uid ? { ...state.me, createdAt: undefined } : (friendInfo(uid)?.user || user);
  const p = cur = { uid, name, user: known || {}, tab: "activity", mutual: null, style: 0 };
  hideMenu();
  paintAll();
  loadNote(p);
  openModal("pview");
  loadMutualFriends(p);
  if (!known) {
    try {
      const s = await getDoc(doc(db, "users", uid));
      if (cur === p && s.exists()) { p.user = s.data(); paintAll(); }
    } catch (e) { console.warn("Perfil:", e); }
  }
}

function paintAll() {
  paintHead();
  paintActions();
  paintInfo();
  paintTabs();
}

/* ---------- topo: banner, foto, nome e insígnias ---------- */
function paintHead() {
  const p = cur;
  if (!hasStyle2(p.user)) p.style = 0;
  const u = withStyle(p.user, p.style);
  const hasData = Object.keys(u).length > 0;     // a entrada só toca quando o perfil já tem dados
  $("pview").style.setProperty("--acc", accentOf(u.accent));
  applyLook($("pview").querySelector(".pv-win"), u, { live: true, outside: true, enter: !p.entered && hasData });
  if (hasData) p.entered = true;

  const banner = $("pv-banner");
  paintBanner(banner, u);
  bannerImgOf(p.uid, u).then(img => { if (cur === p && img) paintBanner(banner, u, img); });

  avatar($("pv-av"), p.name, u.photo);
  $("pv-av").classList.remove("is-gif");
  avatarGifOf(p.uid, u).then(img => { if (cur === p && img) paintAvatarGif($("pv-av"), img); });
  paintDot();
  $("pv-name").textContent = p.name;
  if (isOwner(p.uid)) $("pv-name").append(" ", ownerTag());
  $("pv-user").textContent = u.usernameLower || p.name.toLowerCase();
  $("pv-pron").textContent = u.pronouns || "";
  // se a pessoa tem dois estilos, quem vê pode alternar entre eles
  const sw = $("pv-styles");
  if (hasStyle2(p.user)) sw.replaceChildren(styleSwitch(p.style, i => { p.style = i; p.entered = false; paintHead(); }));
  else sw.replaceChildren();
  sw.classList.toggle("hidden", !hasStyle2(p.user));

  const box = $("pv-badges");
  box.classList.add("hidden");
  const since = sinceOf(p);
  const stats = isMe() && state.me.stats ? Promise.resolve({ s: state.me.stats, rating: state.me.rating }) : loadStats(p.uid);
  stats.then(d => {
    if (cur !== p) return;
    const list = evaluate(ctxOf(u, since, d, p.uid));
    const chosen = (u.showcase || []).map(badgeById).map(b => list.find(x => x.b === b)).filter(x => x?.done);
    const top = pinOwner(list, (chosen.length ? chosen : bestOf(list)).slice(0, 3));
    box.replaceChildren(...top.map(x => medal(x.b, { size: "sm" })));
    box.classList.toggle("hidden", !top.length);
    box.onclick = () => openBadges({ uid: p.uid, name: p.name, user: u, since });
  });
}

const sinceOf = p => p.uid === state.me.uid ? state.me.since : p.user.createdAt?.toDate?.();

function paintDot() {
  $("pv-dot").dataset.kind = isMe() ? dotKind(state.me.status) : presenceKind(cur.user);
  $("pv-dot").title = isMe() ? "" : presenceText(cur.user);
}

/* ---------- botões ---------- */
const SVG = {
  chat: '<path d="M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5z"/>',
  friend: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M16 11l2 2 4-4"/>',
  dots: '<path d="M5 12h.01M12 12h.01M19 12h.01"/>'
};
function action(icon, label, cls, fn, text) {
  const b = el("button", "pv-btn " + cls);
  b.type = "button";
  b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SVG[icon]}</svg>`;
  if (text) b.append(el("span", "", text));
  else { b.title = label; b.setAttribute("aria-label", label); }
  b.onclick = e => { e.stopPropagation(); fn(b); };
  return b;
}

const message = friend => { closeModal("pview"); openChat(friend); };

function paintActions() {
  const box = $("pv-actions"), friend = friendOf(cur.uid), req = requestWith(cur.uid);
  const { uid, name } = cur;
  box.replaceChildren();
  if (isMe()) {
    box.append(btn("Editar perfil", "pv-btn primary", () => { closeModal("pview"); $("mp-edit").click(); }));
  } else if (friend) {
    box.append(
      action("chat", "Mensagem", "primary", () => message(friend), "Mensagem"),
      action("friend", "Amizade", "", b => toggleMenu(b, [
        ["Desfazer amizade", "warn", item => confirmTap(item, () => unfriend(friend))]
      ])));
  } else if (req?.incoming) {
    box.append(btn("Aceitar pedido", "pv-btn primary", () => acceptRequest(req.id)));
  } else if (req) {
    const b = btn("Pedido enviado", "pv-btn", () => {});
    b.disabled = true;
    box.append(b);
  } else {
    box.append(btn("Adicionar amigo", "pv-btn primary", async b => {
      b.disabled = true;
      try { await sendRequest(uid, name); sfx("send"); }
      catch (e) { console.warn(e); b.disabled = false; toast("Não foi possível enviar o pedido."); }
    }));
  }
  box.append(action("dots", "Mais opções", "", b => toggleMenu(b, [
    friend && ["Chamada de voz", "", () => { message(friend); startCall(friend, false); }],
    friend && ["Chamada de vídeo", "", () => { message(friend); startCall(friend, true); }],
    friend && [prefs.isMuted(uid) ? "Reativar notificações" : "Silenciar notificações", "", () => { prefs.setMuted(uid, !prefs.isMuted(uid)); renderLists(); hideMenu(); }],
    ["Copiar ID do usuário", "", async () => {
      hideMenu();
      try { await navigator.clipboard.writeText(uid); toast("ID copiado."); }
      catch (e) { toast("Não foi possível copiar."); }
    }]
  ].filter(Boolean))));
}

function toggleMenu(anchor, items) {
  const menu = $("pv-menu");
  const same = menu.anchor === anchor && !menu.classList.contains("hidden");
  hideMenu();
  if (same) return;
  menu.replaceChildren(...items.map(([label, cls, fn]) => btn(label, cls, fn)));
  menu.style.left = anchor.offsetLeft + "px";
  menu.style.top = anchor.offsetTop + anchor.offsetHeight + 6 + "px";
  menu.anchor = anchor;
  menu.classList.remove("hidden");
}
const hideMenu = () => $("pv-menu").classList.add("hidden");

async function unfriend(friend) {
  try { await deleteDoc(doc(db, "requests", friend.req)); hideMenu(); sfx("delete"); }
  catch (e) { console.warn(e); toast("Não foi possível desfazer a amizade."); }
}

/* ---------- informações ---------- */
function section(title, ...nodes) {
  const s = el("section", "pv-sec");
  s.append(el("h4", "", title), ...nodes);
  return s;
}

function paintInfo() {
  const u = cur.user, out = [];
  if (u.about) out.push(section("Sobre mim", el("p", "", u.about)));

  const chips = [];
  if (u.location) chips.push(el("span", "pcard-chip", "📍 " + u.location));
  const link = safeLink(u.link);
  if (link) {
    const a = el("a", "pcard-chip link", "🔗 " + link.host);
    a.href = link.href; a.target = "_blank"; a.rel = "noopener noreferrer nofollow";
    chips.push(a);
  }
  String(u.interests || "").split(",").map(s => s.trim()).filter(Boolean).slice(0, 5)
    .forEach(t => chips.push(el("span", "pcard-chip tag", t)));
  if (chips.length) { const row = el("div", "pcard-chips"); row.append(...chips); out.push(section("Informações", row)); }

  const since = sinceOf(cur);
  if (since) out.push(section("Membro desde", el("p", "", longDate(since))));

  // amizades antigas não têm acceptedAt: vale a data do pedido
  const req = requestWith(cur.uid);
  const when = req?.status === "accepted" && (req.acceptedAt || req.createdAt)?.toDate?.();
  if (when) out.push(section("Amigos desde", el("p", "", longDate(when))));
  $("pv-info").replaceChildren(...out);
}

/* ---------- nota particular ---------- */
async function loadNote(p) {
  const box = $("pv-note");
  $("pv-note-sec").classList.toggle("hidden", p.uid === state.me.uid);
  box.value = "";
  box.disabled = true;
  if (p.uid === state.me.uid) return;
  try {
    const s = await getDoc(noteRef(p.uid));
    if (cur !== p) return;
    box.value = s.data()?.text || "";
    box.disabled = false;
    box.placeholder = "Clique para adicionar uma nota";
  } catch (e) {
    console.warn("Nota:", e);
    if (cur === p) box.placeholder = "Não foi possível carregar a nota";
  }
}

function flushNote() {
  clearTimeout(noteTimer);
  if (!pendingNote) return;
  const { ref, text } = pendingNote;
  pendingNote = null;
  (text ? setDoc(ref, { text, at: serverTimestamp() }) : deleteDoc(ref))
    .catch(e => { console.warn("Nota:", e); toast("Não foi possível salvar a nota."); });
}

/* ---------- abas ---------- */
// amigos em comum: cruza a minha lista com a que a pessoa publica (só amigos dela conseguem ler)
async function loadMutualFriends(p) {
  if (p.uid === state.me.uid || !friendOf(p.uid)) return;
  try {
    const s = await getDoc(doc(db, "users", p.uid, "social", "friends"));
    if (cur !== p || !s.exists()) return;
    const theirs = new Set(s.data().uids);
    p.mutual = friendList().filter(f => theirs.has(f.uid));
    paintTabs();
  } catch (e) { console.warn("Amigos em comum:", e); }
}

const mutualServers = () => myServers().filter(s => s.members.includes(cur.uid));

function paintTabs() {
  const servers = isMe() ? [] : mutualServers();
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const tabs = [["activity", "Atividade"]];
  if (!isMe()) tabs.push(
    ["friends", cur.mutual ? plural(cur.mutual.length, "amigo mútuo", "amigos mútuos") : "Amigos mútuos"],
    ["servers", plural(servers.length, "servidor mútuo", "servidores mútuos")]);

  $("pv-tabs").replaceChildren(...tabs.map(([id, label]) => {
    const b = el("button", "pv-tab" + (cur.tab === id ? " on" : ""), label);
    b.type = "button";
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(cur.tab === id));
    b.onclick = () => { cur.tab = id; paintTabs(); };
    return b;
  }));

  const body = $("pv-body");
  if (cur.tab === "friends") {
    const list = cur.mutual;
    body.replaceChildren(...(!list ? [empty(friendOf(cur.uid) ? "A lista ainda não está disponível." : "Adicione como amigo para ver os amigos em comum.")]
      : !list.length ? [empty("Vocês não têm amigos em comum.")]
      : list.map(f => row(f.username, friendInfo(f.uid)?.user?.photo, () => openProfile({ uid: f.uid, name: f.username })))));
  } else if (cur.tab === "servers") {
    body.replaceChildren(...(!servers.length ? [empty("Vocês não têm servidores em comum.")]
      : servers.map(s => row(s.name, s.icon, () => { closeModal("pview"); showServer(s.id); }))));
  } else body.replaceChildren(activity());
}

function row(name, photo, fn) {
  const b = el("button", "pv-row"), av = el("span", "avatar");
  b.type = "button";
  avatar(av, name, safeImage(photo) ? photo : "");
  b.append(av, el("span", "", name));
  b.onclick = fn;
  return b;
}

function activity() {
  const u = isMe() ? state.me : cur.user;
  const online = isMe() || presenceKind(u) !== "off";
  const items = [];
  if (online && u.incall) items.push(["🔊", "Em uma chamada"]);
  if (u.statusText) items.push(["💬", u.statusText]);
  if (items.length) {
    const list = el("div", "pv-acts");
    for (const [ico, text] of items) { const c = el("div", "pv-act"); c.append(el("span", "", ico), el("b", "", text)); list.append(c); }
    return list;
  }
  const box = el("div", "pv-empty"), friend = friendOf(cur.uid);
  box.append(el("b", "", `${cur.name} não tem nenhuma atividade para compartilhar aqui`));
  if (friend) box.append(
    el("p", "", `Que tal puxar assunto com ${cur.name}?`),
    action("chat", "Mensagem", "", () => message(friend), "Mensagem"));
  return box;
}

export function initProfileView() {
  $("pv-note").oninput = e => {
    if (!cur) return;
    pendingNote = { ref: noteRef(cur.uid), text: e.target.value.trim() };
    clearTimeout(noteTimer);
    noteTimer = setTimeout(flushNote, 700);
  };
  $("pv-note").onblur = flushNote;
  $("pview").addEventListener("click", e => { if (!e.target.closest("#pv-menu")) hideMenu(); });

  // mantém a janela em dia enquanto está aberta (sem mexer na nota)
  const open = () => cur && state.me && !$("pview").classList.contains("hidden");
  document.addEventListener("friendchange", e => {
    if (!open() || e.detail !== cur.uid) return;
    const u = friendInfo(cur.uid)?.user;
    if (!u) return;
    const before = JSON.stringify(cur.user.style2 || null);
    cur.user = u;
    if (before !== JSON.stringify(u.style2 || null)) paintHead();   // a pessoa criou/mudou/tirou o estilo 2
    else paintDot();
    if (cur.tab === "activity") paintTabs();
  });
  document.addEventListener("requestschange", () => {
    if (!open()) return;
    hideMenu();
    paintActions();
    paintInfo();
    if (!friendOf(cur.uid)) cur.mutual = null;
    else if (!cur.mutual) loadMutualFriends(cur);
    paintTabs();
  });
}
