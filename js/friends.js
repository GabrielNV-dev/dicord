import { db } from "./firebase.js";
import { doc, getDoc, setDoc, collection, query, where, onSnapshot, updateDoc, deleteDoc, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $, avatar, empty, btn, confirmTap, hhmm, dayLabel, openModal, closeModal, toast, icon } from "./utils.js";
import { state } from "./state.js";
import { callPeerUid, startCall } from "./call.js";
import { chatRef } from "./meta.js";
import { isOnline, presenceText, presenceKind, bannerOf } from "./social.js";
import { prefs, notify, setBadge } from "./notify.js";
import { sfx } from "./sound.js";
import { burst } from "./fx.js";
import { showView, setTab, currentTab, onTab } from "./nav.js";

let reqIn = {}, reqOut = {};   // pedidos recebidos / enviados (por id)
let unsubs = [];
let tickTimer = null;
const watch = new Map();       // uid do amigo -> { user, meta, unsubs }
let onOpen = () => {}, onGone = () => {}, onHome = () => {};

const reqId = (from, to) => from + "_" + to;

export const friendInfo = uid => watch.get(uid);

export function friendList() {
  return [
    ...Object.entries(reqIn).filter(([, r]) => r.status === "accepted").map(([id, r]) => ({ uid: r.from, username: r.fromName, req: id })),
    ...Object.entries(reqOut).filter(([, r]) => r.status === "accepted").map(([id, r]) => ({ uid: r.to, username: r.toName, req: id }))
  ];
}

export function openContact(f) {
  const u = watch.get(f.uid)?.user;
  avatar($("ct-av"), f.username, u?.photo);
  $("ct-name").textContent = f.username;
  $("ct-banner").style.background = bannerOf(u?.banner);
  $("ct-dot").dataset.kind = presenceKind(u);
  $("ct-status").textContent = [u?.statusText, presenceText(u)].filter(Boolean).join(" · ");
  $("ct-about").textContent = u?.about || "Sem descrição.";
  $("ct-since").textContent = u?.createdAt?.toDate ? u.createdAt.toDate().toLocaleDateString("pt-BR", { day: "numeric", month: "long", year: "numeric" }) : "—";
  const mute = () => $("ct-mute").textContent = prefs.isMuted(f.uid) ? "Reativar notificações" : "Silenciar notificações";
  mute();
  $("ct-mute").onclick = () => { prefs.setMuted(f.uid, !prefs.isMuted(f.uid)); mute(); renderLists(); };
  $("ct-remove").onclick = () => confirmTap($("ct-remove"), async () => {
    const req = friendList().find(x => x.uid === f.uid)?.req;
    if (!req) return;
    try { await deleteDoc(doc(db, "requests", req)); closeModal("contact"); sfx("delete"); }
    catch (e) { console.warn(e); toast("Não foi possível desfazer a amizade."); }
  });
  openModal("contact");
}

export function initFriends({ onOpen: open, onGone: gone, onHome: home }) {
  onOpen = open;
  onGone = gone;
  onHome = home;
  document.addEventListener("callchange", renderLists);
  $("friend-search").oninput = renderLists;
  $("friend-filter").oninput = renderLists;
  onTab(renderLists);

  const goHome = tab => { onHome(); showView("friends"); $("app").classList.toggle("chatting", !!tab); if (tab) setTab(tab); };
  $("home").onclick = () => goHome();
  $("nav-friends").onclick = () => goHome(currentTab());
  $("new-dm").onclick = () => goHome("add");

  $("add-form").onsubmit = async ev => {
    ev.preventDefault();
    const me = state.me;
    const msg = $("add-msg"), name = $("add-user").value.trim();
    if (!name) return;
    msg.textContent = "";
    const fail = t => { msg.textContent = t; sfx("error"); };
    try {
      const hit = await getDoc(doc(db, "usernames", name.toLowerCase()));
      if (!hit.exists()) return fail("Usuário não encontrado.");
      const uid = hit.data().uid;
      if (uid === me.uid) return fail("Esse é você mesmo.");
      const theirs = await getDoc(doc(db, "users", uid));
      const id1 = reqId(me.uid, uid), id2 = reqId(uid, me.uid);
      if (reqOut[id1] || reqIn[id2]) return fail("Já existe um pedido ou amizade com essa pessoa.");
      await setDoc(doc(db, "requests", id1), {
        from: me.uid, fromName: me.username, to: uid, toName: theirs.data().username,
        status: "pending", createdAt: serverTimestamp()
      });
      $("add-user").value = "";
      msg.textContent = "Pedido enviado para " + theirs.data().username + ".";
      sfx("send");
    } catch (e) { fail("Não foi possível enviar: " + e.message); }
  };

  document.addEventListener("click", e => { if (!e.target.closest("#friend-menu, .more-btn")) $("friend-menu").classList.add("hidden"); });
}

// um listener de perfil e um de resumo para cada amigo
function syncWatchers() {
  const list = friendList(), ids = new Set(list.map(f => f.uid));
  for (const [uid, w] of watch) {
    if (ids.has(uid)) continue;
    w.unsubs.forEach(u => u());
    watch.delete(uid);
  }
  list.forEach(f => {
    if (watch.has(f.uid)) return;
    const w = { user: null, meta: null, unsubs: [], seenAt: undefined };
    watch.set(f.uid, w);
    w.unsubs.push(onSnapshot(doc(db, "users", f.uid), s => { w.user = s.data(); changed(f.uid); }, console.warn));
    w.unsubs.push(onSnapshot(chatRef(f.uid), s => {
      w.meta = s.data() || {};
      const last = w.meta.last, at = last?.at?.toMillis?.() || 0;
      if (w.seenAt !== undefined && at > w.seenAt && last.uid === f.uid && !prefs.isMuted(f.uid)) {
        if (document.hidden || state.current?.uid !== f.uid) notify(f.username, last.text);
        else sfx("receive");
      }
      if (at || w.seenAt === undefined) w.seenAt = Math.max(at, w.seenAt || 0);
      changed(f.uid);
    }, console.warn));
  });
}

function changed(uid) {
  renderLists();
  document.dispatchEvent(new CustomEvent("friendchange", { detail: uid }));
}

export function startFriends() {
  const uid = state.me.uid;
  let firstIn = true, firstOut = true;
  const update = () => { syncWatchers(); renderLists(); };
  unsubs.push(onSnapshot(query(collection(db, "requests"), where("to", "==", uid)), s => {
    const before = reqIn;
    reqIn = {}; s.forEach(d => reqIn[d.id] = d.data());
    if (!firstIn && Object.entries(reqIn).some(([id, r]) => r.status === "pending" && !before[id])) sfx("request");
    firstIn = false;
    update(); checkGone();
  }));
  unsubs.push(onSnapshot(query(collection(db, "requests"), where("from", "==", uid)), s => {
    const before = reqOut;
    reqOut = {}; s.forEach(d => reqOut[d.id] = d.data());
    if (!firstOut) Object.entries(reqOut).forEach(([id, r]) => {
      if (r.status === "accepted" && before[id]?.status === "pending") {
        toast(r.toName + " aceitou seu pedido 🎉");
        sfx("success");
        burst("🎉");
      }
    });
    firstOut = false;
    update(); checkGone();
  }));
  tickTimer = setInterval(() => { renderLists(); document.dispatchEvent(new CustomEvent("friendchange", { detail: state.current?.uid })); }, 20000);
}

// fecha a conversa aberta se a amizade acabou
function checkGone() {
  if (state.current && !friendList().some(f => f.uid === state.current.uid)) onGone();
}

export function stopFriends() {
  unsubs.forEach(u => u()); unsubs = [];
  clearInterval(tickTimer);
  watch.forEach(w => w.unsubs.forEach(u => u()));
  watch.clear();
  reqIn = {}; reqOut = {};
  setBadge(0);
  $("friend-search").value = $("friend-filter").value = "";
  for (const m of [dmRows, listRows, railRows]) m.clear();
  for (const id of ["friends", "fv-list", "rail-list", "incoming", "outgoing", "active-list"]) $(id).replaceChildren();
}

export const isTyping = (meta, uid) => {
  const t = meta?.typing?.[uid];
  return !!t?.toMillis && Date.now() - t.toMillis() < 8000;
};

/* ---------- desenho das listas ----------
   As linhas são reaproveitadas, para as animações de entrada não se repetirem. */
const dmRows = new Map(), listRows = new Map(), railRows = new Map();

function cached(map, uid, build) {
  let el = map.get(uid);
  if (!el) { el = build(); map.set(uid, el); }
  return el;
}

// só mexe no DOM se a ordem mudou
function place(box, els) {
  if (els.length !== box.children.length || els.some((el, i) => box.children[i] !== el)) box.replaceChildren(...els);
}

function paintAvatar(wrap, f) {
  const u = watch.get(f.uid)?.user;
  avatar(wrap.querySelector(".avatar"), f.username, u?.photo);
  const dot = wrap.querySelector(".dot");
  if (dot) dot.dataset.kind = presenceKind(u);
}

const avWrap = '<div class="av-wrap"><div class="avatar"></div><i class="dot"></i></div>';

function clickable(el, fn) {
  el.tabIndex = 0;
  el.setAttribute("role", "button");
  el.onclick = fn;
  el.onkeydown = e => { if (e.key === "Enter" && e.target === el) fn(); };
}

function subtitle(f) {
  const w = watch.get(f.uid), u = w?.user;
  if (callPeerUid() === f.uid) return ["Em chamada com você", true];
  if (isTyping(w?.meta, f.uid)) return ["digitando…", true];
  if (u?.incall && isOnline(u)) return ["🔊 Em voz", true];
  if ((u?.statusText || u?.about) && isOnline(u)) return [u.statusText || u.about, false];
  const t = presenceText(u);
  return [t[0].toUpperCase() + t.slice(1), false];
}

function dmRow(f) {
  const el = cached(dmRows, f.uid, () => {
    const d = document.createElement("div");
    d.className = "row dm";
    d.innerHTML = avWrap + '<div class="info"><span class="n"></span><small class="last"></small></div>' +
      '<div class="side"><time></time><b class="badge"></b></div>';
    return d;
  });
  const q = s => el.querySelector(s);
  const meta = watch.get(f.uid)?.meta || {}, last = meta.last;
  paintAvatar(el, f);
  q(".n").textContent = f.username + (prefs.isMuted(f.uid) ? " 🔕" : "");
  const typing = isTyping(meta, f.uid), calling = callPeerUid() === f.uid;
  q(".last").textContent = calling ? "Em chamada" : typing ? "digitando…"
    : last ? (last.uid === state.me.uid ? "Você: " : "") + last.text : "Diga oi 👋";
  q(".last").classList.toggle("live", typing || calling);
  const d = last?.at?.toDate?.();
  q("time").textContent = d ? (dayLabel(d) === "Hoje" ? hhmm(d) : d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })) : "";
  const unread = meta.unread?.[state.me.uid] || 0;
  q(".badge").textContent = unread > 99 ? "99+" : unread || "";
  el.classList.toggle("on", state.current?.uid === f.uid);
  el.classList.toggle("unread", !!unread);
  clickable(el, () => onOpen(f));
  return el;
}

function openMenu(f, anchor) {
  const menu = $("friend-menu");
  const item = (label, fn, cls = "") => btn(label, cls, () => { menu.classList.add("hidden"); fn(); });
  menu.replaceChildren(
    item("Chamada de voz", () => { onOpen(f); startCall(f, false); }),
    item("Chamada de vídeo", () => { onOpen(f); startCall(f, true); }),
    item("Ver perfil", () => openContact(f)),
    item(prefs.isMuted(f.uid) ? "Reativar notificações" : "Silenciar", () => { prefs.setMuted(f.uid, !prefs.isMuted(f.uid)); renderLists(); }),
    item("Desfazer amizade…", () => openContact(f), "warn")
  );
  menu.classList.remove("hidden");
  const r = anchor.getBoundingClientRect();
  menu.style.top = Math.min(r.bottom + 4, innerHeight - menu.offsetHeight - 8) + "px";
  menu.style.left = Math.max(8, r.right - menu.offsetWidth) + "px";
  sfx("tap");
}

function listRow(f) {
  const el = cached(listRows, f.uid, () => {
    const d = document.createElement("div");
    d.className = "row person";
    d.innerHTML = avWrap + '<div class="info"><span class="n"></span><small></small></div><div class="acts"></div>';
    d.querySelector(".acts").append(
      icon("chat", "Conversar", "round-btn chat-btn"),
      icon("dots", "Mais opções", "round-btn more-btn"));
    return d;
  });
  paintAvatar(el, f);
  el.querySelector(".n").textContent = f.username;
  const [text, live] = subtitle(f);
  const s = el.querySelector("small");
  s.textContent = text;
  s.classList.toggle("live", live);
  clickable(el, () => onOpen(f));
  el.querySelector(".chat-btn").onclick = e => { e.stopPropagation(); onOpen(f); };
  el.querySelector(".more-btn").onclick = e => { e.stopPropagation(); openMenu(f, e.currentTarget); };
  return el;
}

function requestRow(id, name, incoming) {
  const row = document.createElement("div");
  row.className = "row person";
  row.innerHTML = '<div class="av-wrap"><div class="avatar"></div></div><div class="info"><span class="n"></span><small></small></div><div class="acts"></div>';
  avatar(row.querySelector(".avatar"), name);
  row.querySelector(".n").textContent = name;
  row.querySelector("small").textContent = incoming ? "Quer ser seu amigo" : "Pedido enviado";
  const acts = row.querySelector(".acts");
  const del = () => deleteDoc(doc(db, "requests", id));
  if (incoming) {
    acts.append(
      btn("Aceitar", "primary", () => { sfx("success"); burst("🎉"); updateDoc(doc(db, "requests", id), { status: "accepted" }); }),
      btn("Recusar", "", () => { sfx("delete"); del(); }));
  } else acts.append(btn("Cancelar", "", del));
  return row;
}

function activeCard(f) {
  const u = watch.get(f.uid).user;
  const card = document.createElement("button");
  card.type = "button";
  card.className = "card-active";
  card.innerHTML = avWrap + '<div class="info"><span class="n"></span><small></small></div>';
  paintAvatar(card, f);
  card.querySelector(".n").textContent = f.username;
  card.querySelector("small").textContent = u.incall ? "🔊 Em uma chamada" : (u.statusText || u.about);
  card.classList.toggle("voice", !!u.incall);
  card.onclick = () => onOpen(f);
  return card;
}

export function renderLists() {
  if (!state.me) return;
  const pendIn = Object.entries(reqIn).filter(([, r]) => r.status === "pending");
  const pendOut = Object.entries(reqOut).filter(([, r]) => r.status === "pending");
  const at = f => watch.get(f.uid)?.meta?.last?.at?.toMillis?.() || 0;
  const unreadOf = f => watch.get(f.uid)?.meta?.unread?.[state.me.uid] || 0;
  const all = friendList().sort((a, b) => at(b) - at(a) || a.username.localeCompare(b.username));
  const match = (f, input) => f.username.toLowerCase().includes($(input).value.trim().toLowerCase());

  // barra lateral: mensagens diretas
  const dms = all.filter(f => match(f, "friend-search")).map(dmRow);
  if (!dms.length) dms.push(empty($("friend-search").value ? "Nenhuma conversa com esse nome." : "Nenhuma conversa ainda."));
  place($("friends"), dms);

  // barra de atalhos: quem tem novidade
  place($("rail-list"), all.filter(f => unreadOf(f) || callPeerUid() === f.uid).map(f => {
    const el = cached(railRows, f.uid, () => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "rail-btn";
      b.innerHTML = '<span class="avatar"></span><b class="badge"></b>';
      return b;
    });
    paintAvatar(el, f);
    el.title = f.username;
    el.setAttribute("aria-label", "Conversa com " + f.username);
    el.querySelector(".badge").textContent = unreadOf(f) || "";
    el.classList.toggle("calling", callPeerUid() === f.uid);
    el.onclick = () => onOpen(f);
    return el;
  }));

  // tela de amigos
  const tab = currentTab();
  const pending = tab === "pending", adding = tab === "add";
  $("fv-add").classList.toggle("hidden", !adding);
  $("fv-pending").classList.toggle("hidden", !pending);
  $("fv-people").classList.toggle("hidden", pending || adding);
  const people = all.filter(f => tab !== "online" || isOnline(watch.get(f.uid)?.user))
    .filter(f => match(f, "friend-filter"))
    .sort((a, b) => a.username.localeCompare(b.username));
  $("fv-count").textContent = (tab === "online" ? "Online" : "Todos os amigos") + " — " + people.length;
  const rows = people.map(listRow);
  if (!rows.length) rows.push(empty(tab === "online" ? "Ninguém online agora." : "Nenhum amigo por aqui. Use “Adicionar amigo”."));
  place($("fv-list"), rows);

  const show = (box, items) => {
    $(box).replaceChildren(...items);
    $(box).previousElementSibling.classList.toggle("hidden", !items.length);
  };
  show("incoming", pendIn.map(([id, r]) => requestRow(id, r.fromName, true)));
  show("outgoing", pendOut.map(([id, r]) => requestRow(id, r.toName, false)));
  $("no-pending").classList.toggle("hidden", !!(pendIn.length + pendOut.length));
  $("pend-badge").textContent = pendIn.length || "";

  const active = all.filter(f => {
    const u = watch.get(f.uid)?.user;
    return isOnline(u) && (u.incall || u.statusText || u.about);
  });
  const sig = JSON.stringify(active.map(f => [f.uid, watch.get(f.uid).user.incall, watch.get(f.uid).user.about, watch.get(f.uid).user.statusText, watch.get(f.uid).user.photo?.length]));
  if ($("active-list").dataset.sig !== sig || !$("active-list").children.length) {
    $("active-list").dataset.sig = sig;
    $("active-list").replaceChildren(...(active.length ? active.map(activeCard)
      : [empty("Quando um amigo entrar em chamada ou publicar um recado, aparece aqui.")]));
  }

  const total = all.reduce((n, f) => n + unreadOf(f), 0) + pendIn.length;
  $("home-badge").textContent = pendIn.length || "";
  setBadge(total);
}
