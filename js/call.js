/* ==========================================================
   Chamadas de voz e vídeo (WebRTC) entre amigos.

   O áudio/vídeo vai direto de um navegador para o outro (P2P).
   O Firestore serve só de "sinalização": troca a oferta (offer),
   a resposta (answer) e os candidatos ICE entre as duas pessoas.

   calls/{id}
     from, fromName, to, toName, video, status, offer, answer, createdAt
     status: ringing → active → ended   (ou ringing → declined)
   calls/{id}/callerCandidates/*  e  calls/{id}/calleeCandidates/*
   ========================================================== */
import { db } from "./firebase.js";
import { rtcConfig } from "./config.js";
import { collection, doc, addDoc, setDoc, updateDoc, onSnapshot, query, where, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $, avatar, toast } from "./utils.js";
import { state } from "./state.js";

const RING_TIMEOUT = 45000;   // desiste de chamar após 45 s
const STALE_MS = 90000;       // ignora chamadas "tocando" mais antigas que isso

let call = null;              // chamada em andamento
let incoming = null;          // { id, data } chamada tocando, ainda não atendida
let unsubIncoming = null;

/* ---------- mídia ---------- */
function mediaError(e) {
  if (e.name === "NotAllowedError") return "Permissão negada para microfone/câmera.";
  if (e.name === "NotFoundError" || e.name === "OverconstrainedError") return "Microfone ou câmera não encontrado.";
  if (e.name === "NotReadableError") return "Microfone ou câmera já está em uso por outro app.";
  return "Não foi possível acessar o microfone/câmera.";
}

const getMedia = video => navigator.mediaDevices.getUserMedia({
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  video: video ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false
});

/* ---------- interface ---------- */
const setStatus = t => { $("call-status").textContent = t; };

function showCallUI(c) {
  const name = c.peer.username;
  $("call-name").textContent = name;
  avatar($("call-av"), name);
  $("stage").classList.toggle("novideo", !c.video);
  $("c-cam").classList.toggle("hidden", !c.video);
  $("local-video").classList.toggle("hidden", !c.video);
  for (const b of [$("c-mic"), $("c-cam")]) {
    b.classList.remove("off");
    b.setAttribute("aria-pressed", "false");
  }
  $("local-video").srcObject = c.stream;
  $("remote-video").srcObject = c.remote;
  $("call").classList.remove("hidden");
  $("c-end").focus();
}

function showIncoming(d) {
  avatar($("ic-av"), d.fromName);
  $("ic-name").textContent = d.fromName;
  $("ic-kind").textContent = d.video ? "Chamada de vídeo" : "Chamada de voz";
  $("incoming-call").classList.remove("hidden");
  $("ic-accept").focus();
}
const hideIncoming = () => $("incoming-call").classList.add("hidden");

function toggleTrack(kind, button) {
  if (!call) return;
  const tracks = kind === "audio" ? call.stream.getAudioTracks() : call.stream.getVideoTracks();
  if (!tracks.length) return;
  const on = !tracks[0].enabled;
  tracks.forEach(t => { t.enabled = on; });
  button.classList.toggle("off", !on);
  button.setAttribute("aria-pressed", String(!on));
}

/* ---------- conexão ---------- */
function newCall(id, peer, video, role, stream) {
  call = {
    id, peer, video, role, stream,
    pc: null, remote: new MediaStream(),
    unsubs: [], pending: [], remoteSet: false, answered: false,
    timers: {}, startedAt: 0
  };
  return call;
}

async function setRemote(c, desc) {
  await c.pc.setRemoteDescription(desc);
  c.remoteSet = true;
  // candidatos que chegaram antes da descrição remota
  for (const cand of c.pending) c.pc.addIceCandidate(cand).catch(console.warn);
  c.pending = [];
}

function addCandidate(c, data) {
  const cand = new RTCIceCandidate(data);
  if (!c.remoteSet) c.pending.push(cand);
  else c.pc.addIceCandidate(cand).catch(console.warn);
}

function createPeer(ref) {
  const c = call;
  const pc = new RTCPeerConnection(rtcConfig);
  c.pc = pc;
  c.stream.getTracks().forEach(t => pc.addTrack(t, c.stream));

  pc.ontrack = e => {
    if (!c.remote.getTracks().includes(e.track)) c.remote.addTrack(e.track);
  };

  const mine = collection(ref, c.role === "caller" ? "callerCandidates" : "calleeCandidates");
  const theirs = collection(ref, c.role === "caller" ? "calleeCandidates" : "callerCandidates");
  pc.onicecandidate = e => {
    if (e.candidate) addDoc(mine, e.candidate.toJSON()).catch(console.warn);
  };
  c.unsubs.push(onSnapshot(theirs, snap => {
    snap.docChanges().forEach(ch => { if (ch.type === "added") addCandidate(c, ch.doc.data()); });
  }));

  pc.onconnectionstatechange = () => {
    if (call !== c) return;
    const s = pc.connectionState;
    clearTimeout(c.timers.drop);
    if (s === "connected") {
      if (!c.startedAt) {
        c.startedAt = Date.now();
        c.timers.tick = setInterval(tick, 1000);
      }
      tick();
    } else if (s === "disconnected") {
      setStatus("Reconectando…");
      c.timers.drop = setTimeout(() => {
        if (call === c) { toast("A conexão caiu."); hangup(); }
      }, 10000);
    } else if (s === "failed") {
      toast("Não foi possível conectar. Verifique a rede (pode ser necessário um servidor TURN).");
      hangup();
    }
  };
  return pc;
}

function tick() {
  if (!call || !call.startedAt) return;
  const s = Math.floor((Date.now() - call.startedAt) / 1000);
  setStatus(String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0"));
}

// Acompanha o documento da chamada: resposta do outro lado e encerramento.
function watchCall(ref, c) {
  c.unsubs.push(onSnapshot(ref, async snap => {
    const d = snap.data();
    if (!d || call !== c) return;
    if (d.status === "declined" || d.status === "ended") {
      toast(d.status === "declined" ? c.peer.username + " recusou a chamada." : "Chamada encerrada.");
      return cleanup();
    }
    if (c.role === "caller" && d.answer && !c.answered) {
      c.answered = true;
      clearTimeout(c.timers.ring);
      setStatus("Conectando…");
      try { await setRemote(c, d.answer); }
      catch (e) { console.warn(e); toast("Falha ao conectar."); hangup(); }
    }
  }));
}

/* ---------- quem liga ---------- */
export async function startCall(peer, video) {
  if (!state.me || !peer) return;
  if (call || incoming) return toast("Você já está em uma chamada.");
  if (!navigator.mediaDevices?.getUserMedia) return toast("Chamadas só funcionam em HTTPS ou em localhost.");

  let stream;
  try { stream = await getMedia(video); }
  catch (e) { return toast(mediaError(e)); }
  if (call || incoming) { stream.getTracks().forEach(t => t.stop()); return; }

  const ref = doc(collection(db, "calls"));
  const c = newCall(ref.id, peer, video, "caller", stream);
  showCallUI(c);
  setStatus("Chamando…");

  try {
    const pc = createPeer(ref);
    const offer = await pc.createOffer();
    // o documento precisa existir antes de começar a coletar candidatos
    await setDoc(ref, {
      from: state.me.uid, fromName: state.me.username,
      to: peer.uid, toName: peer.username,
      video, status: "ringing",
      offer: { type: offer.type, sdp: offer.sdp },
      createdAt: serverTimestamp()
    });
    await pc.setLocalDescription(offer);
    watchCall(ref, c);
    c.timers.ring = setTimeout(() => {
      if (call === c && !c.answered) { toast(peer.username + " não atendeu."); hangup(); }
    }, RING_TIMEOUT);
  } catch (e) {
    console.error(e);
    if (call === c) toast("Não foi possível iniciar a chamada.");
    await hangup();
  }
}

/* ---------- quem atende ---------- */
async function acceptIncoming() {
  if (!incoming || call) return;
  const { id, data } = incoming;
  incoming = null;
  hideIncoming();
  const ref = doc(db, "calls", id);

  let stream;
  try { stream = await getMedia(data.video); }
  catch (e) {
    toast(mediaError(e));
    updateDoc(ref, { status: "declined" }).catch(console.warn);
    return;
  }

  const c = newCall(id, { uid: data.from, username: data.fromName }, data.video, "callee", stream);
  showCallUI(c);
  setStatus("Conectando…");

  try {
    const pc = createPeer(ref);
    watchCall(ref, c);
    await setRemote(c, data.offer);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    if (call !== c) return;   // quem ligou desistiu enquanto isso
    await updateDoc(ref, { answer: { type: answer.type, sdp: answer.sdp }, status: "active" });
    c.answered = true;
  } catch (e) {
    console.error(e);
    if (call === c) toast("Não foi possível atender a chamada.");
    await hangup();
  }
}

function declineIncoming() {
  if (!incoming) return;
  const { id } = incoming;
  incoming = null;
  hideIncoming();
  updateDoc(doc(db, "calls", id), { status: "declined" }).catch(console.warn);
}

/* ---------- encerrar ---------- */
function cleanup() {
  const c = call;
  if (!c) return;
  call = null;
  Object.values(c.timers).forEach(t => { clearTimeout(t); clearInterval(t); });
  c.unsubs.forEach(u => u());
  c.stream.getTracks().forEach(t => t.stop());
  c.remote.getTracks().forEach(t => t.stop());
  if (c.pc) { c.pc.onconnectionstatechange = null; c.pc.close(); }
  $("local-video").srcObject = null;
  $("remote-video").srcObject = null;
  $("call").classList.add("hidden");
  setStatus("");
}

export async function hangup() {
  const c = call;
  if (!c) return;
  cleanup();
  try { await updateDoc(doc(db, "calls", c.id), { status: "ended" }); }
  catch (e) { console.warn(e); }
}

/* ---------- ligar tudo ---------- */
export function initCalls() {
  $("btn-voice").onclick = () => startCall(state.current, false);
  $("btn-video").onclick = () => startCall(state.current, true);
  $("ic-accept").onclick = acceptIncoming;
  $("ic-decline").onclick = declineIncoming;
  $("c-mic").onclick = () => toggleTrack("audio", $("c-mic"));
  $("c-cam").onclick = () => toggleTrack("video", $("c-cam"));
  $("c-end").onclick = hangup;
  addEventListener("pagehide", () => { if (call) hangup(); });
}

// Escuta chamadas recebidas enquanto a pessoa estiver logada.
export function startCalls() {
  const q = query(collection(db, "calls"),
    where("to", "==", state.me.uid), where("status", "==", "ringing"));
  unsubIncoming = onSnapshot(q, snap => {
    snap.docChanges().forEach(ch => {
      const d = ch.doc.data();
      if (ch.type === "added") {
        const ts = d.createdAt?.toMillis?.();
        if (ts && Date.now() - ts > STALE_MS) return;
        if (call || incoming) {          // ocupado
          updateDoc(ch.doc.ref, { status: "declined" }).catch(console.warn);
          return;
        }
        incoming = { id: ch.doc.id, data: d };
        showIncoming(d);
      } else if (ch.type === "removed" && incoming?.id === ch.doc.id) {
        incoming = null;                  // quem ligou desistiu
        hideIncoming();
        toast("Chamada perdida de " + d.fromName + ".");
      }
    });
  });
}

export function stopCalls() {
  if (unsubIncoming) unsubIncoming();
  unsubIncoming = null;
  if (incoming) { incoming = null; hideIncoming(); }
  cleanup();
}
