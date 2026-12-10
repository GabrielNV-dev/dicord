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
import { micConstraints, trackMic } from "./audio.js";
import { db } from "./firebase.js";
import { getRtcConfig } from "./config.js";
import { collection, doc, addDoc, setDoc, updateDoc, onSnapshot, query, where, serverTimestamp, Timestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $, avatar, toast } from "./utils.js";
import { state } from "./state.js";
import { purgeCall, sweepCalls } from "./cleanup.js";

const RING_TIMEOUT = 45000;   // desiste de chamar após 45 s
const STALE_MS = 90000;       // ignora chamadas "tocando" mais antigas que isso
const CONNECT_TIMEOUT = 25000; // tempo máximo para a mídia conectar depois do aceite
const PURGE_DELAY = 4000;     // quem ligou apaga a chamada 4 s depois do fim (dá tempo do outro lado ver "encerrada")
const EXPIRE_MS = 24 * 3600 * 1000; // campo expireAt (opcional: política TTL do Firestore, rede de segurança)
const expireAt = () => Timestamp.fromMillis(Date.now() + EXPIRE_MS);
const DROP_GRACE = 20000;     // tolerância de queda de rede antes de encerrar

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
  audio: micConstraints(),
  video: video ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false
}).then(trackMic);

/* ---------- interface ---------- */
const setStatus = t => { $("call-status").textContent = t; };

const narrow = () => matchMedia("(max-width: 720px)").matches;

function setFull(on) {
  $("call").classList.toggle("full", on);
  const b = $("c-size"), t = on ? "Minimizar chamada" : "Expandir chamada";
  b.setAttribute("aria-label", t);
  b.title = t;
  if (on) $("c-end").focus();
}

function updateStage() {
  const c = call;
  if (!c) return;
  const st = $("stage");
  st.classList.toggle("nocam", !c.video);
  st.classList.toggle("has-screen", !!c.remoteScreen);
  st.classList.toggle("novideo", !c.video && !c.remoteScreen);
  const note = $("call-note");
  note.textContent = c.screenStream ? "Você está compartilhando a tela" : "";
  note.classList.toggle("hidden", !c.screenStream);
  const sh = $("c-share");
  sh.classList.toggle("on", !!c.screenStream);
  sh.setAttribute("aria-pressed", String(!!c.screenStream));
  const t = c.screenStream ? "Parar de compartilhar" : "Compartilhar tela";
  sh.setAttribute("aria-label", t);
  sh.title = t;
}

const emit = (name, detail) => document.dispatchEvent(new CustomEvent(name, { detail }));
const phase = (p, c) => emit("callphase", { phase: p, peer: c.peer });
// o que o resto do app precisa saber sobre a chamada em andamento
export const callInfo = () => call && { id: call.id, peer: call.peer, stream: call.stream, remote: call.remote, connected: !!call.startedAt };

function announceCallChange() { document.dispatchEvent(new Event("callchange")); }

// Quem está em chamada agora (a lista de amigos usa isso para mostrar "Em chamada").
export const callPeerUid = () => call?.peer.uid ?? null;

function showCallUI(c) {
  const name = c.peer.username;
  $("call-name").textContent = name;
  avatar($("call-av"), name, c.peer.photo);
  avatar($("call-me-av"), state.me.username, state.me.photo);
  updateStage();
  $("c-cam").classList.toggle("hidden", !c.video);
  $("local-video").classList.toggle("hidden", !c.video);
  for (const b of [$("c-mic"), $("c-cam")]) {
    b.classList.remove("off");
    b.setAttribute("aria-pressed", "false");
  }
  $("local-video").srcObject = c.stream;
  $("remote-video").srcObject = c.remote;
  // microfone desligado no rodapé: a chamada já começa sem áudio
  if ($("u-mic").classList.contains("off")) {
    c.stream.getAudioTracks().forEach(t => { t.enabled = false; });
    $("c-mic").classList.add("off");
    $("c-mic").setAttribute("aria-pressed", "true");
  }
  $("call").classList.remove("hidden");
  setFull(false);
  announceCallChange();
  phase(c.role === "caller" ? "outgoing" : "connecting", c);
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
  if (kind === "audio") emit("micState", !on);
}

/* ---------- conexão ---------- */
function newCall(id, peer, video, role, stream) {
  call = {
    id, peer, video, role, stream,
    pc: null, remote: new MediaStream(),
    unsubs: [], pending: [], remoteSet: false, answered: false,
    timers: {}, startedAt: 0,
    candTypes: new Set(), candWriteFailed: false,
    // renegociação e compartilhamento de tela
    dc: null, dcOpen: false, negReady: false, makingOffer: false, polite: role === "callee",
    screenStream: null, screenSenders: [], remoteScreen: null, remoteScreenId: null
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

function createPeer(ref, cfg) {
  const c = call;
  const pc = new RTCPeerConnection(cfg);
  c.pc = pc;
  c.stream.getTracks().forEach(t => pc.addTrack(t, c.stream));

  // Canal de dados "negociado" (mesmo id nos dois lados, sem sinalização extra).
  // Serve para renegociar a conexão durante a chamada, por exemplo ao compartilhar a tela.
  const dc = pc.createDataChannel("sig", { negotiated: true, id: 0 });
  c.dc = dc;
  dc.onopen = () => { c.dcOpen = true; c.negReady = true; };
  dc.onclose = () => { c.dcOpen = false; };
  dc.onmessage = e => onSignal(c, e.data);
  pc.onnegotiationneeded = async () => {
    if (!c.negReady || call !== c) return;   // a primeira negociação é feita à mão
    try {
      c.makingOffer = true;
      await pc.setLocalDescription();
      sendSignal(c, { description: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
    } catch (err) { console.warn("Renegociação:", err); }
    finally { c.makingOffer = false; }
  };

  pc.ontrack = e => {
    const stream = e.streams[0];
    if (stream && c.remoteScreenId && stream.id === c.remoteScreenId) {
      // trilhas da tela compartilhada vão para o player próprio (o áudio da tela vem junto)
      if (e.track.kind === "video") {
        c.remoteScreen = stream;
        $("screen-video").srcObject = stream;
        updateStage();
        if (narrow()) setFull(true);
      }
      return;
    }
    if (!c.remote.getTracks().includes(e.track)) c.remote.addTrack(e.track);
  };

  const mine = collection(ref, c.role === "caller" ? "callerCandidates" : "calleeCandidates");
  pc.onicecandidate = e => {
    if (!e.candidate) return;
    c.candTypes.add(e.candidate.type);
    addDoc(mine, { ...e.candidate.toJSON(), expireAt: expireAt() }).catch(err => {
      console.error("Falha ao enviar candidato ICE:", err);
      if (!c.candWriteFailed) {
        c.candWriteFailed = true;
        toast("Sem permissão para trocar dados da chamada. Confira as regras do Firestore.");
      }
    });
  };
  pc.onicecandidateerror = e => console.debug("ICE candidate error", e.errorCode, e.url, e.errorText);
  pc.oniceconnectionstatechange = () => console.debug("ICE:", pc.iceConnectionState);

  pc.onconnectionstatechange = () => {
    if (call !== c) return;
    const s = pc.connectionState;
    console.debug("Conexão:", s);
    clearTimeout(c.timers.drop);
    if (s === "connected") {
      clearTimeout(c.timers.connect);
      if (!c.startedAt) {
        c.startedAt = Date.now();
        phase("connected", c);
        c.timers.tick = setInterval(tick, 1000);
      }
      tick();
    } else if (s === "disconnected") {
      setStatus("Reconectando…");
      c.timers.drop = setTimeout(() => {
        if (call === c) { toast("A conexão caiu."); hangup(); }
      }, DROP_GRACE);
    } else if (s === "failed") {
      failConnection(c);
    }
  };
  return pc;
}

// Canal para outros módulos (efeitos sonoros) usarem o mesmo canal de dados da chamada.
const dataListeners = new Set();
export const onCallData = fn => dataListeners.add(fn);
export function sendCallData(obj) {
  const c = call;
  if (!c?.dc || c.dc.readyState !== "open") return false;
  try { c.dc.send(JSON.stringify(obj)); return true; } catch (e) { return false; }
}

function sendSignal(c, obj) {
  if (c.dc && c.dc.readyState === "open") c.dc.send(JSON.stringify(obj));
}

// Mensagens do canal de dados: renegociação (padrão "perfect negotiation") e avisos de tela.
async function onSignal(c, raw) {
  if (call !== c) return;
  let msg;
  try { msg = JSON.parse(raw); } catch (e) { return; }

  if (msg.sb) { dataListeners.forEach(fn => fn(msg.sb, c.peer)); return; }

  if (msg.screen) {
    if (msg.screen.on) {
      c.remoteScreenId = msg.screen.id;
      toast(c.peer.username + " está compartilhando a tela.");
    } else {
      c.remoteScreenId = null;
      c.remoteScreen = null;
      $("screen-video").srcObject = null;
      updateStage();
    }
  }

  if (msg.description) {
    const pc = c.pc, d = msg.description;
    const collision = d.type === "offer" && (c.makingOffer || pc.signalingState !== "stable");
    if (!c.polite && collision) return;   // quem ligou ignora a oferta que colidiu; quem atendeu cede
    try {
      await pc.setRemoteDescription(d);
      if (d.type === "offer") {
        await pc.setLocalDescription();
        sendSignal(c, { description: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
      }
    } catch (err) { console.warn("Renegociação:", err); }
  }
}

async function startShare() {
  const c = call;
  if (!c) return;
  if (c.screenStream) return stopShare();
  if (!c.dcOpen) return toast("Espere a chamada conectar para compartilhar a tela.");
  let ss;
  try {
    ss = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30 } }, audio: true });
  } catch (e) {
    if (e.name !== "NotAllowedError") toast("Não foi possível compartilhar a tela.");
    return;
  }
  if (call !== c) { ss.getTracks().forEach(t => t.stop()); return; }
  c.screenStream = ss;
  const vt = ss.getVideoTracks()[0];
  if ("contentHint" in vt) vt.contentHint = "detail";     // prioriza nitidez do texto
  vt.addEventListener("ended", stopShare);                  // botão "Parar de compartilhar" do navegador
  sendSignal(c, { screen: { on: true, id: ss.id } });       // avisa ANTES de mandar as trilhas
  c.screenSenders = ss.getTracks().map(t => c.pc.addTrack(t, ss));
  updateStage();
  emit("shareState", true);
}

function stopShare() {
  const c = call;
  if (!c || !c.screenStream) return;
  const ss = c.screenStream;
  c.screenStream = null;
  sendSignal(c, { screen: { on: false } });
  c.screenSenders.forEach(s => { try { c.pc.removeTrack(s); } catch (e) { /* já removida */ } });
  c.screenSenders = [];
  ss.getTracks().forEach(t => t.stop());
  updateStage();
  emit("shareState", false);
}

// Escuta os candidatos ICE do outro lado.
// Só pode ser chamado DEPOIS que o documento da chamada existir: as regras do
// Firestore consultam o documento pai, e sem ele o listener é recusado e morre.
function listenCandidates(ref, c) {
  const theirs = collection(ref, c.role === "caller" ? "calleeCandidates" : "callerCandidates");
  c.unsubs.push(onSnapshot(theirs,
    snap => snap.docChanges().forEach(ch => { if (ch.type === "added") addCandidate(c, ch.doc.data()); }),
    err => {
      console.error("Erro ao ouvir candidatos:", err);
      if (call === c) { toast("Sem permissão para ler dados da chamada. Confira as regras do Firestore."); hangup(); }
    }));
}

function failConnection(c) {
  if (call !== c) return;
  const semRelay = !c.candTypes.has("relay");
  toast(semRelay
    ? "Não foi possível conectar. A rede dos dois lados provavelmente precisa de um servidor TURN (veja config.js)."
    : "Não foi possível conectar. Verifique a rede e tente de novo.", 8000);
  hangup();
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
    if (call !== c) return;
    if (!d) {                                   // quem ligou já limpou a chamada
      if (snap.metadata.fromCache) return;
      toast("Chamada encerrada.");
      return cleanup();
    }
    if (d.status === "declined" || d.status === "ended") {
      toast(d.status === "declined" ? c.peer.username + " recusou a chamada." : "Chamada encerrada.");
      if (d.status === "declined") c.declined = true;
      return cleanup();
    }
    if (c.role === "caller" && d.answer && !c.answered) {
      c.answered = true;
      clearTimeout(c.timers.ring);
      setStatus("Conectando…");
      armConnectWatchdog(c);
      try { await setRemote(c, d.answer); }
      catch (e) { console.warn(e); toast("Falha ao conectar."); hangup(); }
    }
  }, err => {
    console.error("Erro ao ouvir a chamada:", err);
    if (call === c) { toast("Sem permissão para acompanhar a chamada. Confira as regras do Firestore."); hangup(); }
  }));
}

// Se a mídia não conectar a tempo, encerra explicando o motivo (em vez de ficar "Conectando…" para sempre).
function armConnectWatchdog(c) {
  clearTimeout(c.timers.connect);
  c.timers.connect = setTimeout(() => {
    if (call === c && c.pc.connectionState !== "connected") failConnection(c);
  }, CONNECT_TIMEOUT);
}

/* ---------- quem liga ---------- */
export async function startCall(peer, video) {
  if (!state.me || !peer) return;
  if (call || incoming || document.body.classList.contains("in-group-call")) return toast("Você já está em uma chamada.");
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
    const pc = createPeer(ref, await getRtcConfig());
    const offer = await pc.createOffer();
    // o documento precisa existir antes de começar a coletar candidatos
    await setDoc(ref, {
      from: state.me.uid, fromName: state.me.username,
      to: peer.uid, toName: peer.username,
      video, status: "ringing",
      offer: { type: offer.type, sdp: offer.sdp },
      createdAt: serverTimestamp(), expireAt: expireAt()
    });
    c.created = true;
    listenCandidates(ref, c);   // agora o documento existe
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
    const pc = createPeer(ref, await getRtcConfig());
    watchCall(ref, c);
    listenCandidates(ref, c);
    armConnectWatchdog(c);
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
  if (c.screenStream) c.screenStream.getTracks().forEach(t => t.stop());
  c.remote.getTracks().forEach(t => t.stop());
  if (c.pc) { c.pc.onconnectionstatechange = null; c.pc.onnegotiationneeded = null; c.pc.close(); }
  $("local-video").srcObject = null;
  $("remote-video").srcObject = null;
  $("screen-video").srcObject = null;
  // quem ligou apaga a chamada e seus candidatos/atividades para não encher o banco
  if (c.role === "caller" && c.created) setTimeout(() => purgeCall(c.id).catch(e => console.warn("Limpeza da chamada:", e)), PURGE_DELAY);
  // quem ligou registra a chamada na conversa
  if (c.role === "caller" && c.created) {
    emit("calllog", {
      peer: c.peer.uid,
      call: { video: c.video, secs: c.startedAt ? Math.round((Date.now() - c.startedAt) / 1000) : 0, ok: !!c.startedAt }
    });
  }
  $("stage").classList.remove("has-screen", "nocam");
  $("c-share").classList.remove("on");
  $("call-note").classList.add("hidden");
  $("call").classList.add("hidden");
  $("call").classList.remove("full");
  setStatus("");
  announceCallChange();
  phase(c.declined ? "declined" : "ended", c);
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
  if (navigator.mediaDevices?.getDisplayMedia) $("c-share").onclick = startShare;
  else $("c-share").classList.add("hidden");   // celulares em geral não compartilham tela
  $("c-size").onclick = () => setFull(!$("call").classList.contains("full"));
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && $("call").classList.contains("full")) setFull(false);
  });
  addEventListener("pagehide", () => { if (call) hangup(); });
}

// Escuta chamadas recebidas enquanto a pessoa estiver logada.
export function startCalls() {
  // faxina das chamadas que ficaram para trás (aba fechada, queda de rede, versões antigas)
  setTimeout(() => { if (state.me) sweepCalls(state.me.uid, () => call?.id || incoming?.id || null); }, 5000);
  const q = query(collection(db, "calls"),
    where("to", "==", state.me.uid), where("status", "==", "ringing"));
  unsubIncoming = onSnapshot(q, snap => {
    snap.docChanges().forEach(ch => {
      const d = ch.doc.data();
      if (ch.type === "added") {
        const ts = d.createdAt?.toMillis?.();
        if (ts && Date.now() - ts > STALE_MS) return;
        if (call || incoming || document.body.classList.contains("in-group-call")) {          // ocupado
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
