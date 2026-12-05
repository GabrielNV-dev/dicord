import { db } from "./firebase.js";
import { collection, addDoc, query, orderBy, limit, onSnapshot, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $ } from "./utils.js";
import { state } from "./state.js";
import { renderLists } from "./friends.js";

let unsubChat = null;
const chatId = (a, b) => [a, b].sort().join("_");

function placeholder(text) {
  const p = document.createElement("div");
  p.className = "placeholder";
  p.textContent = text;
  return p;
}

export function initChat() {
  $("send").onsubmit = async ev => {
    ev.preventDefault();
    const text = $("text").value.trim();
    if (!text || !state.current) return;
    $("text").value = "";
    await addDoc(collection(db, "chats", chatId(state.me.uid, state.current.uid), "messages"), {
      uid: state.me.uid, text, createdAt: serverTimestamp()
    });
  };
  $("back").onclick = () => $("app").classList.remove("chatting");
}

export function openChat(friend) {
  const me = state.me;
  state.current = friend;
  $("app").classList.add("chatting");
  $("chat-title").textContent = friend.username;
  $("send").classList.remove("hidden");
  $("call-btns").classList.remove("hidden");
  $("msgs").innerHTML = "";
  renderLists();
  if (unsubChat) unsubChat();
  const q = query(collection(db, "chats", chatId(me.uid, friend.uid), "messages"), orderBy("createdAt", "asc"), limit(200));
  unsubChat = onSnapshot(q, snap => {
    const box = $("msgs");
    const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    box.innerHTML = "";
    if (snap.empty) box.append(placeholder("Nenhuma mensagem ainda. Diga oi para " + friend.username + "."));
    snap.forEach(d => {
      const m = d.data();
      const el = document.createElement("div"); el.className = "msg" + (m.uid === me.uid ? " mine" : "");
      el.textContent = m.text;
      const t = document.createElement("time");
      t.textContent = m.createdAt ? m.createdAt.toDate().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "enviando…";
      el.append(t); box.append(el);
    });
    if (atEnd || snap.metadata.hasPendingWrites) box.scrollTop = box.scrollHeight;
  });
  $("text").focus();
}

export function closeChat() {
  if (unsubChat) unsubChat();
  unsubChat = null;
  state.current = null;
  $("chat-title").textContent = "Conversas";
  $("send").classList.add("hidden");
  $("call-btns").classList.add("hidden");
  $("msgs").replaceChildren(placeholder("Escolha um amigo na lista para abrir a conversa, ou envie um pedido de amizade pelo nome de usuário."));
}
