import { db } from "./firebase.js";
import { doc, getDoc, setDoc, collection, query, where, onSnapshot, updateDoc, deleteDoc, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $, avatar, empty, btn } from "./utils.js";
import { state } from "./state.js";
import { callPeerUid } from "./call.js";

let reqIn = {}, reqOut = {};   // pedidos recebidos / enviados (por id)
let unsubs = [];
let onOpen = () => {};

const reqId = (from, to) => from + "_" + to;

export function initFriends({ onOpen: open }) {
  onOpen = open;
  document.addEventListener("callchange", renderLists);   // marca/desmarca "Em chamada"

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
}

export function startFriends() {
  const uid = state.me.uid;
  unsubs.push(onSnapshot(query(collection(db, "requests"), where("to", "==", uid)), s => {
    reqIn = {}; s.forEach(d => reqIn[d.id] = d.data()); renderLists();
  }));
  unsubs.push(onSnapshot(query(collection(db, "requests"), where("from", "==", uid)), s => {
    reqOut = {}; s.forEach(d => reqOut[d.id] = d.data()); renderLists();
  }));
}

export function stopFriends() {
  unsubs.forEach(u => u()); unsubs = [];
  reqIn = {}; reqOut = {};
}

function makeRow(name) {
  const row = document.createElement("div"); row.className = "row";
  const av = document.createElement("div"); av.className = "avatar"; avatar(av, name);
  const n = document.createElement("span"); n.className = "n"; n.textContent = name;
  row.append(av, n); return row;
}

export function renderLists() {
  const inc = $("incoming"), out = $("outgoing"), fr = $("friends");
  inc.innerHTML = out.innerHTML = fr.innerHTML = "";

  const pendIn = Object.entries(reqIn).filter(([, r]) => r.status === "pending");
  const pendOut = Object.entries(reqOut).filter(([, r]) => r.status === "pending");
  const friends = [
    ...Object.values(reqIn).filter(r => r.status === "accepted").map(r => ({ uid: r.from, username: r.fromName })),
    ...Object.values(reqOut).filter(r => r.status === "accepted").map(r => ({ uid: r.to, username: r.toName }))
  ].sort((a, b) => a.username.localeCompare(b.username));

  if (!pendIn.length) inc.append(empty("Nenhum pedido."));
  pendIn.forEach(([id, r]) => {
    const row = makeRow(r.fromName);
    const acts = document.createElement("div"); acts.className = "acts";
    const ok = btn("Aceitar", "primary", () => updateDoc(doc(db, "requests", id), { status: "accepted" }));
    const no = btn("Recusar", "", () => deleteDoc(doc(db, "requests", id)));
    acts.append(ok, no); row.append(acts); inc.append(row);
  });

  if (!pendOut.length) out.append(empty("Nenhum pedido."));
  pendOut.forEach(([id, r]) => {
    const row = makeRow(r.toName);
    const acts = document.createElement("div"); acts.className = "acts";
    acts.append(btn("Cancelar", "", () => deleteDoc(doc(db, "requests", id))));
    row.append(acts); out.append(row);
  });

  if (!friends.length) fr.append(empty("Você ainda não tem amigos. Envie um pedido acima."));
  friends.forEach(f => {
    const row = makeRow(f.username);
    if (state.current && state.current.uid === f.uid) row.classList.add("on");
    if (callPeerUid() === f.uid) {
      const live = document.createElement("span");
      live.className = "live";
      live.textContent = "Em chamada";
      row.append(live);
    }
    row.onclick = () => onOpen(f);
    fr.append(row);
  });
}
