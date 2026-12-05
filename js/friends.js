import { db } from "./firebase.js";
import { doc, getDoc, setDoc, collection, query, where, onSnapshot, updateDoc, deleteDoc, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $, avatar, empty, btn, confirmTap, hhmm, dayLabel, openModal, closeModal, toast } from "./utils.js";
import { state } from "./state.js";
import { callPeerUid } from "./call.js";
import { chatRef } from "./meta.js";
import { isOnline, presenceText } from "./social.js";
import { prefs, notify, setBadge } from "./notify.js";
import { burst } from "./fx.js";

let reqIn = {}, reqOut = {};   // pedidos recebidos / enviados (por id)
let unsubs = [];
let tickTimer = null;
const watch = new Map();       // uid do amigo -> { user, meta, unsubs }
let onOpen = () => {}, onGone = () => {};

const reqId = (from, to) => from + "_" + to;

export const friendInfo = uid => watch.get(uid);

export function friendList() {
  return [
    ...Object.entries(reqIn).filter(([, r]) => r.status === "accepted").map(([id, r]) => ({ uid: r.from, username: r.fromName, req: id })),
    ...Object.entries(reqOut).filter(([, r]) => r.status === "accepted").map(([id, r]) => ({ uid: r.to, username: r.toName, req: id }))
  ];
}

export function initFriends({ onOpen: open, onGone: gone }) {
  onOpen = open;
  onGone = gone;
  document.addEventListener("callchange", renderLists);   // marca/desmarca "Em chamada"
  $("friend-search").oninput = renderLists;

  $("add-form").onsubmit = async ev => {
    ev.preventDefault();
    const me = state.me;
    const msg = $("add-msg"), name = $("add-user").value.trim();
    if (!name) return;
    msg.textContent = "";
    try {
      const hit = await getDoc(doc(db, "usernames", name.toLowerCase()));
      if (!hit.exists()) return msg.textContent = "Usuário não encontrado.";
      const uid = hit.data().uid;
      if (uid === me.uid) return msg.textContent = "Esse é você mesmo.";
      const theirs = await getDoc(doc(db, "users", uid));
      const id1 = reqId(me.uid, uid), id2 = reqId(uid, me.uid);
      if (reqOut[id1] || reqIn[id2]) return msg.textContent = "Já existe um pedido ou amizade com essa pessoa.";
      await setDoc(doc(db, "requests", id1), {
        from: me.uid, fromName: me.username, to: uid, toName: theirs.data().username,
        status: "pending", createdAt: serverTimestamp()
      });
      $("add-user").value = "";
      msg.textContent = "Pedido enviado para " + theirs.data().username + ".";
    } catch (e) { msg.textContent = "Não foi possível enviar: " + e.message; }
  };

  // janela do contato (clique no nome no topo da conversa)
  $("peer-info").onclick = () => {
    const f = state.current;
    if (!f) return;
    const u = watch.get(f.uid)?.user;
    avatar($("ct-av"), f.username, u?.photo);
    $("ct-name").textContent = f.username;
    $("ct-status").textContent = presenceText(u);
    $("ct-about").textContent = u?.about || "Disponível";
    const mute = () => $("ct-mute").textContent = prefs.isMuted(f.uid) ? "Reativar notificações" : "Silenciar notificações";
    mute();
    $("ct-mute").onclick = () => { prefs.setMuted(f.uid, !prefs.isMuted(f.uid)); mute(); renderLists(); };
    $("ct-remove").onclick = () => confirmTap($("ct-remove"), async () => {
      const req = friendList().find(x => x.uid === f.uid)?.req;
      if (!req) return;
      try { await deleteDoc(doc(db, "requests", req)); closeModal("contact"); }
      catch (e) { console.warn(e); toast("Não foi possível desfazer a amizade."); }
    });
    openModal("contact");
  };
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
      if (w.seenAt !== undefined && at > w.seenAt && last.uid === f.uid && !prefs.isMuted(f.uid)
          && (document.hidden || state.current?.uid !== f.uid)) notify(f.username, last.text);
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
  let firstOut = true;
  const update = () => {
    syncWatchers();
    renderLists();
  };
  unsubs.push(onSnapshot(query(collection(db, "requests"), where("to", "==", uid)), s => {
    reqIn = {}; s.forEach(d => reqIn[d.id] = d.data()); update(); checkGone();
  }));
  unsubs.push(onSnapshot(query(collection(db, "requests"), where("from", "==", uid)), s => {
    const before = reqOut;
    reqOut = {}; s.forEach(d => reqOut[d.id] = d.data());
    if (!firstOut) Object.entries(reqOut).forEach(([id, r]) => {
      if (r.status === "accepted" && before[id]?.status === "pending") {
        toast(r.toName + " aceitou seu pedido 🎉");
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
  $("friend-search").value = "";
}

const rows = new Map();        // reaproveita as linhas para as animações não repetirem

function makeRow(name, photo) {
  const row = document.createElement("div"); row.className = "row";
  const av = document.createElement("div"); av.className = "avatar"; avatar(av, name, photo);
  const n = document.createElement("span"); n.className = "n"; n.textContent = name;
  row.append(av, n); return row;
}

function friendRow(f) {
  let r = rows.get(f.uid);
  if (!r) {
    const el = document.createElement("div");
    el.className = "row friend";
    el.tabIndex = 0;
    el.setAttribute("role", "button");
    el.innerHTML = '<div class="av-wrap"><div class="avatar"></div><i class="dot-on"></i></div>' +
      '<div class="info"><span class="n"></span><small class="last"></small></div>' +
      '<div class="side"><time></time><b class="badge"></b></div>';
    r = { el };
    rows.set(f.uid, r);
  }
  const { el } = r, q = s => el.querySelector(s);
  const w = watch.get(f.uid), meta = w?.meta || {}, last = meta.last;
  avatar(q(".avatar"), f.username, w?.user?.photo);
  q(".n").textContent = f.username + (prefs.isMuted(f.uid) ? " 🔕" : "");
  const typing = isTyping(meta, f.uid);
  q(".last").textContent = callPeerUid() === f.uid ? "Em chamada"
    : typing ? "digitando…"
    : last ? (last.uid === state.me.uid ? "Você: " : "") + last.text : "Diga oi 👋";
  q(".last").classList.toggle("live", typing || callPeerUid() === f.uid);
  const d = last?.at?.toDate?.();
  q("time").textContent = d ? (dayLabel(d) === "Hoje" ? hhmm(d) : d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })) : "";
  const unread = meta.unread?.[state.me.uid] || 0;
  q(".badge").textContent = unread > 99 ? "99+" : unread || "";
  q(".dot-on").classList.toggle("show", isOnline(w?.user));
  el.classList.toggle("on", state.current?.uid === f.uid);
  el.onclick = () => onOpen(f);
  el.onkeydown = e => { if (e.key === "Enter") onOpen(f); };
  return el;
}

export const isTyping = (meta, uid) => {
  const t = meta?.typing?.[uid];
  return !!t?.toMillis && Date.now() - t.toMillis() < 8000;
};

export function renderLists() {
  if (!state.me) return;
  const inc = $("incoming"), out = $("outgoing"), fr = $("friends");
  inc.innerHTML = out.innerHTML = "";

  const pendIn = Object.entries(reqIn).filter(([, r]) => r.status === "pending");
  const pendOut = Object.entries(reqOut).filter(([, r]) => r.status === "pending");

  // as seções de pedidos só aparecem quando há algum
  const show = (el, on) => { el.classList.toggle("hidden", !on); el.previousElementSibling.classList.toggle("hidden", !on); };
  show(inc, pendIn.length);
  show(out, pendOut.length);

  pendIn.forEach(([id, r]) => {
    const row = makeRow(r.fromName);
    const acts = document.createElement("div"); acts.className = "acts";
    const ok = btn("Aceitar", "primary", () => { burst("🎉"); updateDoc(doc(db, "requests", id), { status: "accepted" }); });
    const no = btn("Recusar", "", () => deleteDoc(doc(db, "requests", id)));
    acts.append(ok, no); row.append(acts); inc.append(row);
  });

  pendOut.forEach(([id, r]) => {
    const row = makeRow(r.toName);
    const acts = document.createElement("div"); acts.className = "acts";
    acts.append(btn("Cancelar", "", () => deleteDoc(doc(db, "requests", id))));
    row.append(acts); out.append(row);
  });

  const at = f => watch.get(f.uid)?.meta?.last?.at?.toMillis?.() || 0;
  const all = friendList().sort((a, b) => at(b) - at(a) || a.username.localeCompare(b.username));
  const term = $("friend-search").value.trim().toLowerCase();
  const list = all.filter(f => f.username.toLowerCase().includes(term));

  const els = list.map(friendRow);
  if (!els.length) els.push(empty(term ? "Nenhuma conversa com esse nome." : "Você ainda não tem amigos. Envie um pedido acima."));
  // só mexe no DOM se a ordem mudou
  if (els.length !== fr.children.length || els.some((el, i) => fr.children[i] !== el)) fr.replaceChildren(...els);

  setBadge(all.reduce((n, f) => n + (watch.get(f.uid)?.meta?.unread?.[state.me.uid] || 0), 0) + pendIn.length);
}
