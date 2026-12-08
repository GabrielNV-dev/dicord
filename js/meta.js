// Resumo de cada conversa em chats/{id}: última mensagem, não lidas, "digitando" e leitura.
import { db } from "./firebase.js";
import { doc, setDoc, serverTimestamp, increment }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { state } from "./state.js";

export const chatId = (a, b) => [a, b].sort().join("_");
export const chatRef = other => doc(db, "chats", chatId(state.me.uid, other));
const merge = (other, data) => setDoc(chatRef(other), data, { merge: true }).catch(e => console.warn("Resumo da conversa:", e));

export const preview = m => m.call ? "📞 Chamada" : m.image ? "📷 " + (m.text || "Foto") : m.audio ? "🎤 Áudio" : m.gif ? "GIF" : m.text.slice(0, 80);

export const bumpLast = (other, m) => merge(other, {
  last: { text: preview(m), uid: state.me.uid, at: serverTimestamp() },
  unread: { [other]: increment(1) }
});
export const replaceLast = (other, text) => merge(other, { last: { text, uid: state.me.uid } });
export const setTyping = (other, on) => merge(other, { typing: { [state.me.uid]: on ? serverTimestamp() : null } });
export const markRead = other => merge(other, {
  unread: { [state.me.uid]: 0 },
  ...(state.me.receipts === false ? {} : { read: { [state.me.uid]: serverTimestamp() } })
});
