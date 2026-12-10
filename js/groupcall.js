/* ==========================================================
   Ligação em grupo (voz e vídeo) — até 10 pessoas.

   Cada participante se conecta direto com todos os outros (malha WebRTC).
   O Firestore só serve de sinalização:

   groups/{gid}.activeCall = { id, by, byName, video, at }   ← "tem ligação rolando"
   groups/{gid}/calls/{callId}/peers/{uid}
       name, sid, joinedAt, at, cam, mic, screen             ← quem está na ligação (screen = está compartilhando a tela)
   groups/{gid}/calls/{callId}/signals/*
       from, fromName, fromSid, to, toSid, type, payload     ← offer / answer / candidate

   Cada conexão já nasce com 4 linhas de mídia + 1 canal de dados, para nunca precisar renegociar:
     áudio (microfone) · vídeo (câmera) · vídeo (tela) · áudio (som da tela) · canal "fx" (efeitos sonoros).
   Compartilhar a tela é só trocar a trilha das linhas de "tela" (replaceTrack).

   Regra para não haver "briga" de ofertas: quem ENTRA depois liga para
   quem já estava lá (comparando joinedAt do servidor).
   ========================================================== */
import { micConstraints, trackMic } from "./audio.js";
import { db } from "./firebase.js";
import { getRtcConfig } from "./config.js";
import { collection, doc, setDoc, updateDoc, deleteDoc, addDoc, getDocFromServer, onSnapshot, query, where, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $, toast, avatar } from "./utils.js";
import { state } from "./state.js";
import { deleteAll } from "./cleanup.js";
import { sfx, audioContext } from "./sound.js";
import { setInCall } from "./social.js";
import { friendInfo } from "./friends.js";
import { callInfo } from "./call.js";

const STALE_MS = 90000;      // sem sinal de vida há tanto tempo = ligação/participante morto
const BEAT_MS = 20000;       // batimento de presença
const CONNECT_MS = 30000;    // tempo máximo para a mídia de um participante conectar
const SCREEN_TOTAL_BPS = 6000000;   // teto de envio da tela somado entre todos os participantes (a malha manda uma cópia para cada um)

let gc = null;               // ligação de grupo em andamento
let ui = null;               // elementos da tela

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const ms = v => v?.toMillis?.() ?? null;
const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const emit = () => document.dispatchEvent(new Event("groupcallchange"));

/* ---------- consultas usadas pela tela de grupos ---------- */
export function activeCallOf(g) {
  const a = g?.activeCall;
  if (!a || !a.id) return null;
  const t = ms(a.at);
  if (t !== null && Date.now() - t > STALE_MS) return null;
  return a;
}
export const inGroupCall = () => gc?.group ? gc.group.id : null;
// sala de voz de servidor em que estou (ou null)
// sala em que estou (grupo ou canal de voz): usada pelas Atividades
export const roomInfo = () => gc ? { base: gc.base, callId: gc.callId, title: gc.title } : null;
export const voiceRoom = () => gc?.voice ? { serverId: gc.voice.serverId, channelId: gc.voice.channelId } : null;

/* ---------- canal de dados (efeitos sonoros) ---------- */
const dataListeners = new Set();
export const onGroupData = fn => { dataListeners.add(fn); };
// manda para todo mundo da ligação; devolve false se não havia ninguém para receber
export function sendGroupData(obj) {
  if (!gc) return false;
  const raw = JSON.stringify(obj);
  let sent = false;
  gc.peers.forEach(p => {
    if (p.dc?.readyState !== "open") return;
    try { p.dc.send(raw); sent = true; } catch (e) { console.warn("Canal de dados:", e); }
  });
  return sent;
}
function setupDc(c, p, dc) {
  p.dc = dc;
  dc.onmessage = e => {
    let m; try { m = JSON.parse(e.data); } catch (err) { return; }
    if (m?.sb) dataListeners.forEach(fn => fn(m.sb, { uid: p.uid, username: p.name }));
  };
}

/* ---------- mídia ---------- */
function mediaError(e) {
  if (e.name === "NotAllowedError") return "Permissão negada para microfone/câmera.";
  if (e.name === "NotFoundError" || e.name === "OverconstrainedError") return "Microfone ou câmera não encontrado.";
  if (e.name === "NotReadableError") return "Microfone ou câmera já está em uso por outro app.";
  return "Não foi possível acessar o microfone/câmera.";
}
const VIDEO = { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24 } };   // leve: são várias conexões
const getMedia = video => navigator.mediaDevices.getUserMedia({
  audio: micConstraints(),
  video: video ? VIDEO : false
}).then(trackMic);

/* ---------- tela ---------- */
function ensureUI() {
  if (ui) return ui;
  const root = el("div", "gcall hidden"); root.id = "gcall";
  root.setAttribute("role", "dialog"); root.setAttribute("aria-label", "Ligação em grupo");

  const head = el("header", "gc-head");
  const titles = el("div", "gc-titles");
  const title = el("b"), sub = el("small");
  titles.append(title, sub);
  const minBtn = el("button", "icon gc-min-btn", "▁"); minBtn.type = "button"; minBtn.title = "Minimizar"; minBtn.setAttribute("aria-label", "Minimizar ligação");
  head.append(titles, minBtn);

  const grid = el("div", "gc-grid");

  const bar = el("footer", "gc-bar");
  const mk = (cls, label, svg) => {
    const b = el("button", "gc-btn " + cls); b.type = "button"; b.title = label; b.setAttribute("aria-label", label);
    b.innerHTML = svg; return b;
  };
  const S = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  const mic = mk("mic", "Silenciar microfone", S('<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M19 10v1a7 7 0 0 1-14 0v-1M12 18v4"/><path class="slash" d="M3 3l18 18"/>'));
  const cam = mk("cam", "Ligar câmera", S('<rect x="2" y="6" width="14" height="12" rx="2"/><path d="m22 8-6 4 6 4z"/><path class="slash" d="M3 3l18 18"/>'));
  const act = mk("act act-trigger", "Atividades", S('<path d="M6 11h4M8 9v4M15 12h.01M18 10h.01"/><path d="M17.3 5H6.7a4 4 0 0 0-4 3.6C2.6 9.4 2 14.5 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.4-1.4a2 2 0 0 1 1.4-.6h4.4a2 2 0 0 1 1.4.6L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.5-.6-6.6-.7-7.4A4 4 0 0 0 17.3 5z"/>'));
  const share = mk("share", "Compartilhar tela", S('<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4M12 13V8M9.5 10.5 12 8l2.5 2.5"/>'));
  const sfxBtn = mk("sfx", "Efeitos sonoros", S('<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>'));
  sfxBtn.setAttribute("aria-haspopup", "dialog");
  const sfxMute = mk("gc-sfxmute", "Não ouvir efeitos sonoros dos outros", S('<path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/><path class="slash" d="M3 3l18 18"/>'));
  const end = mk("end", "Sair da ligação", S('<path d="M3 15c5-6 13-6 18 0l-3 3-3-2v-3a10 10 0 0 0-6 0v3l-3 2z"/>'));
  if (!navigator.mediaDevices?.getDisplayMedia) share.classList.add("hidden");   // celulares em geral não compartilham tela
  bar.append(mic, cam, share, act, sfxBtn, sfxMute, end);

  root.append(head, grid, bar);
  document.body.append(root);
  ui = { root, title, sub, grid, mic, cam, share, end, minBtn };

  mic.onclick = toggleMic;
  cam.onclick = toggleCam;
  share.onclick = toggleScreen;
  sfxBtn.onclick = e => { e.stopPropagation(); document.dispatchEvent(new CustomEvent("opensoundboard", { detail: { anchor: sfxBtn } })); };
  sfxMute.onclick = e => { e.stopPropagation(); document.dispatchEvent(new Event("togglesfxmute")); };
  act.onclick = e => { e.stopPropagation(); document.dispatchEvent(new CustomEvent("openactivities", { detail: { anchor: act } })); };
  end.onclick = leaveGroupCall;
  minBtn.onclick = () => {
    const on = root.classList.toggle("min");
    minBtn.textContent = on ? "▢" : "▁";
    minBtn.title = on ? "Expandir" : "Minimizar";
  };
  new MutationObserver(applyDeaf).observe($("u-deaf"), { attributes: true, attributeFilter: ["class"] });
  addEventListener("pagehide", () => { if (gc) leaveGroupCall(); });
  return ui;
}

function makeTile(name, photo, local) {
  const root = el("div", "gt" + (local ? " local" : ""));
  const video = document.createElement("video");
  video.autoplay = true; video.playsInline = true; video.muted = !!local;
  const av = el("div", "gt-av"), a = el("span", "avatar"); avatar(a, name, photo); av.append(a);
  const label = el("div", "gt-name"), mic = el("i", "gt-mic"), nm = el("span", "", local ? name + " (você)" : name);
  label.append(mic, nm);
  const status = el("small", "gt-status");
  root.append(video, av, label, status);
  ui.grid.append(root);
  return { root, video, status };
}
// janela grande com a tela de alguém (ou a minha, só para eu conferir)
function makeScreenTile(name, local, onMute) {
  const root = el("div", "gt gt-screen" + (local ? " local-screen" : ""));
  const video = document.createElement("video");
  video.autoplay = true; video.playsInline = true; video.muted = !!local;
  const label = el("div", "gt-name"); label.append(el("span", "", local ? "Sua tela" : "Tela de " + name));
  const acts = el("div", "gt-acts");
  const btn = (txt, title) => { const b = el("button", "gt-act", txt); b.type = "button"; b.title = title; b.setAttribute("aria-label", title); return b; };
  const fs = btn("⛶", "Tela cheia");
  fs.onclick = () => document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen?.().catch(() => {});
  acts.append(fs);
  let vol = null;
  if (!local) {
    vol = btn("🔊", "Silenciar o som desta tela");
    vol.onclick = () => onMute(vol);
    acts.append(vol);
  }
  root.append(video, label, acts);
  ui.grid.prepend(root);
  ui.grid.classList.add("has-screen");
  return { root, video, vol };
}
function dropScreenTile(t) {
  if (!t) return;
  if (document.fullscreenElement === t.root) document.exitFullscreen().catch(() => {});
  t.video.srcObject = null;
  t.root.remove();
  if (ui) ui.grid.classList.toggle("has-screen", !!ui.grid.querySelector(".gt-screen"));
}
// mostra ou esconde a tela de um participante conforme ele avisou na presença
function syncScreenTile(c, p) {
  if (p.screen && !p.screenTile) {
    p.screenTile = makeScreenTile(p.name, false, btn => {
      p.screenMuted = !p.screenMuted;
      applyDeaf();
      btn.textContent = p.screenMuted ? "🔇" : "🔊";
      btn.title = p.screenMuted ? "Ouvir o som desta tela" : "Silenciar o som desta tela";
    });
    p.screenTile.video.srcObject = p.screenStream;
    p.screenTile.video.muted = $("u-deaf").classList.contains("off") || p.screenMuted;
    p.screenTile.video.play?.().catch(() => {});
    toast(p.name + " está compartilhando a tela.");
    sfx("shareOn");
  } else if (!p.screen && p.screenTile) {
    dropScreenTile(p.screenTile);
    p.screenTile = null;
    sfx("shareOff");
  }
}
function paintTile(t, { cam, mic, status }) {
  if (cam !== undefined) t.root.classList.toggle("has-cam", !!cam);
  if (mic !== undefined) t.root.classList.toggle("muted", mic === false);
  if (status !== undefined) t.status.textContent = status;
}
function layout() {
  if (!gc) return;
  const n = gc.peers.size + 1;
  ui.grid.dataset.n = String(Math.min(n, 10));
  ui.sub.textContent = `${n} ${n === 1 ? "pessoa" : "pessoas"} · ${clock()}`;
}
const clock = () => {
  const s = Math.floor((Date.now() - gc.startedAt) / 1000);
  return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
};
function applyDeaf() {
  if (!gc) return;
  const deaf = $("u-deaf").classList.contains("off");
  gc.peers.forEach(p => {
    p.tile.video.muted = deaf;
    if (p.screenTile) p.screenTile.video.muted = deaf || !!p.screenMuted;
  });
}
function paintControls() {
  if (!gc) return;
  const micOn = gc.stream.getAudioTracks()[0]?.enabled !== false;
  ui.mic.classList.toggle("off", !micOn);
  ui.mic.setAttribute("aria-pressed", String(!micOn));
  ui.cam.classList.toggle("off", !gc.videoTrack);
  ui.cam.setAttribute("aria-pressed", String(!!gc.videoTrack));
  ui.cam.title = ui.cam.ariaLabel = gc.videoTrack ? "Desligar câmera" : "Ligar câmera";
  ui.share.classList.toggle("on", !!gc.screen);
  ui.share.setAttribute("aria-pressed", String(!!gc.screen));
  ui.share.title = ui.share.ariaLabel = gc.screen ? "Parar de compartilhar" : "Compartilhar tela";
  paintTile(gc.me.tile, { mic: micOn, cam: !!gc.videoTrack });
}

/* ---------- quem está falando ---------- */
function meterOf(stream) {
  if (!stream.getAudioTracks().length) return null;
  const ctx = audioContext(), src = ctx.createMediaStreamSource(stream), an = ctx.createAnalyser();
  an.fftSize = 512; src.connect(an);
  const data = new Uint8Array(an.fftSize);
  return {
    stop: () => { try { src.disconnect(); } catch (e) { /* já solto */ } },
    level() { an.getByteTimeDomainData(data); return Math.sqrt(data.reduce((a, v) => a + (v - 128) ** 2, 0) / data.length); }
  };
}
function runMeters(c) {
  c.timers.meter = setInterval(() => {
    if (gc !== c) return;
    const all = [c.me, ...c.peers.values()];
    for (const x of all) {
      try {
        x.meter ||= meterOf(x === c.me ? c.stream : x.stream);
        const live = x === c.me ? c.stream.getAudioTracks()[0]?.enabled !== false : x.mic !== false;
        x.tile.root.classList.toggle("speaking", !!x.meter && live && x.meter.level() > 4);
      } catch (e) { /* áudio ainda não disponível */ }
    }
  }, 150);
}

/* ---------- sinalização ---------- */
const col = (c, name) => collection(db, ...c.base, "calls", c.callId, name);
const peerRef = (c, uid) => doc(db, ...c.base, "calls", c.callId, "peers", uid);
const groupRef = c => doc(db, ...c.base);

async function sendSig(c, p, type, payload) {
  try {
    await addDoc(col(c, "signals"), {
      from: state.me.uid, fromName: state.me.username, fromSid: c.sid,
      to: p.uid, toSid: p.sid, type, payload: JSON.stringify(payload), createdAt: serverTimestamp()
    });
  } catch (e) {
    console.error("Sinalização:", e);
    if (gc === c && !c.sigFailed) { c.sigFailed = true; toast("Sem permissão para trocar dados da ligação. Publique as regras novas do Firestore."); }
  }
}

/* ---------- conexões com cada participante ---------- */
function addPeer(c, uid, d) {
  const photo = friendInfo(uid)?.user?.photo;
  const p = {
    uid, sid: d.sid, name: d.name || "Membro", cam: !!d.cam, mic: d.mic !== false,
    pc: null, stream: new MediaStream(), pending: [], remoteSet: false, videoSender: null,
    screen: !!d.screen, screenStream: new MediaStream(), screenTile: null, screenMuted: false,
    screenVSender: null, screenASender: null, dc: null,
    tile: makeTile(d.name || "Membro", photo, false), meter: null, connected: false, timers: {}
  };
  p.tile.video.srcObject = p.stream;
  Object.assign(p.tile.root.dataset, { uid, name: p.name });
  p.tile.video.muted = $("u-deaf").classList.contains("off");
  paintTile(p.tile, { cam: p.cam, mic: p.mic, status: "Conectando…" });
  const early = c.early.get(uid + ":" + d.sid);
  if (early) { p.pending.push(...early); c.early.delete(uid + ":" + d.sid); }
  c.peers.set(uid, p);
  layout();
  syncScreenTile(c, p);
  document.dispatchEvent(new Event("grouppeers"));
  return p;
}

// posição da linha entre as do mesmo tipo (0 = câmera/microfone, 1 = tela)
const kindIndex = (pc, t) => {
  const kind = t.receiver.track.kind;
  return pc.getTransceivers().filter(x => x.receiver.track.kind === kind).indexOf(t);
};

// limita o quanto da tela cada participante recebe, para a conexão de quem compartilha aguentar
function applyScreenBitrate(c) {
  if (!c.screen) return;
  const bps = Math.round(Math.min(2500000, Math.max(500000, SCREEN_TOTAL_BPS / Math.max(1, c.peers.size))));
  c.peers.forEach(p => {
    const s = p.screenVSender;
    if (!s) return;
    try {
      const pr = s.getParameters();
      if (!pr.encodings?.length) return;              // ainda não negociou: refaz quando conectar
      pr.encodings[0].maxBitrate = bps;
      s.setParameters(pr).catch(() => {});
    } catch (e) { /* sem suporte */ }
  });
}

function newPc(c, p) {
  const pc = new RTCPeerConnection(c.rtc);
  p.pc = pc;
  pc.onicecandidate = e => { if (e.candidate) sendSig(c, p, "candidate", e.candidate.toJSON()); };
  pc.ondatachannel = e => setupDc(c, p, e.channel);
  pc.ontrack = e => {
    // a 2ª linha de cada tipo (vídeo/áudio) é a tela compartilhada; a 1ª é câmera/microfone
    if (kindIndex(pc, e.transceiver) === 1) {
      if (!p.screenStream.getTracks().includes(e.track)) p.screenStream.addTrack(e.track);
      p.screenTile?.video.play?.().catch(() => {});
      return;
    }
    if (!p.stream.getTracks().includes(e.track)) p.stream.addTrack(e.track);
    p.tile.video.play?.().catch(() => {});
  };
  pc.onconnectionstatechange = () => {
    if (gc !== c || p.pc !== pc) return;
    const s = pc.connectionState;
    if (s === "connected") {
      clearTimeout(p.timers.connect);
      paintTile(p.tile, { status: "" });
      applyScreenBitrate(c);
      if (!p.connected) { p.connected = true; sfx("join"); }
    } else if (s === "disconnected") {
      paintTile(p.tile, { status: "Reconectando…" });
    } else if (s === "failed") {
      paintTile(p.tile, { status: "Sem conexão" });
      toast(`Não foi possível conectar com ${p.name}. Pode ser preciso um servidor TURN (veja config.js).`, 6000);
    }
  };
  clearTimeout(p.timers.connect);
  p.timers.connect = setTimeout(() => {
    if (gc === c && p.pc === pc && pc.connectionState !== "connected") paintTile(p.tile, { status: "Sem conexão" });
  }, CONNECT_MS);
  return pc;
}

async function flushPending(p) {
  const list = p.pending; p.pending = [];
  for (const cand of list) { try { await p.pc.addIceCandidate(cand); } catch (e) { console.warn(e); } }
}

// quem chegou depois liga para quem já estava
async function callPeer(c, p) {
  try {
    const pc = newPc(c, p);
    c.stream.getAudioTracks().forEach(t => pc.addTrack(t, c.stream));
    // sempre existe uma linha de vídeo "sendrecv": ligar/desligar a câmera depois não precisa renegociar
    p.videoSender = pc.addTransceiver(c.videoTrack || "video", { direction: "sendrecv", streams: [c.stream] }).sender;
    // idem para a tela (vídeo + som da tela) e um canal de dados para os efeitos sonoros
    p.screenVSender = pc.addTransceiver(c.screen?.video || "video", { direction: "sendrecv", streams: [c.screenMS] }).sender;
    p.screenASender = pc.addTransceiver(c.screen?.audio || "audio", { direction: "sendrecv", streams: [c.screenMS] }).sender;
    setupDc(c, p, pc.createDataChannel("fx"));
    applyScreenBitrate(c);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    if (gc !== c) return;
    sendSig(c, p, "offer", { type: offer.type, sdp: offer.sdp });
  } catch (e) { console.warn("Oferta:", e); paintTile(p.tile, { status: "Sem conexão" }); }
}

async function onOffer(c, d) {
  let p = c.peers.get(d.from);
  if (p && p.sid !== d.fromSid) { dropPeer(c, d.from); p = null; }
  if (!p) p = addPeer(c, d.from, { name: d.fromName, sid: d.fromSid });
  if (p.pc) { p.pc.close(); p.pc = null; p.remoteSet = false; }
  try {
    const pc = newPc(c, p);
    await pc.setRemoteDescription(JSON.parse(d.payload));
    p.remoteSet = true;
    c.stream.getAudioTracks().forEach(t => pc.addTrack(t, c.stream));   // reaproveita a linha de áudio da oferta
    pc.getTransceivers().forEach(t => {
      const kind = t.receiver.track.kind, idx = kindIndex(pc, t);
      if (kind === "audio" && idx === 0) return;               // microfone: já saiu pelo addTrack acima
      t.direction = "sendrecv";
      if (kind === "video" && idx === 0) {
        p.videoSender = t.sender;
        if (c.videoTrack) t.sender.replaceTrack(c.videoTrack).catch(() => {});
      } else if (kind === "video") {
        p.screenVSender = t.sender;
        if (c.screen) t.sender.replaceTrack(c.screen.video).catch(() => {});
      } else {
        p.screenASender = t.sender;
        if (c.screen?.audio) t.sender.replaceTrack(c.screen.audio).catch(() => {});
      }
    });
    applyScreenBitrate(c);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    if (gc !== c) return;
    sendSig(c, p, "answer", { type: answer.type, sdp: answer.sdp });
    await flushPending(p);
  } catch (e) { console.warn("Resposta:", e); paintTile(p.tile, { status: "Sem conexão" }); }
}

async function onSignal(c, d) {
  if (gc !== c) return;
  if (d.type === "offer") return onOffer(c, d);
  const p = c.peers.get(d.from);
  const payload = JSON.parse(d.payload);
  if (d.type === "answer") {
    if (!p || p.sid !== d.fromSid || !p.pc) return;
    try { await p.pc.setRemoteDescription(payload); p.remoteSet = true; await flushPending(p); }
    catch (e) { console.warn("Resposta recebida:", e); }
  } else if (d.type === "candidate") {
    const cand = new RTCIceCandidate(payload);
    if (p && p.sid === d.fromSid) {
      if (p.remoteSet) p.pc.addIceCandidate(cand).catch(console.warn); else p.pending.push(cand);
    } else {                                  // chegou antes da oferta
      const k = d.from + ":" + d.fromSid;
      c.early.set(k, [...(c.early.get(k) || []), cand]);
    }
  }
}

function dropPeer(c, uid) {
  const p = c.peers.get(uid);
  if (!p) return;
  c.peers.delete(uid);
  Object.values(p.timers).forEach(clearTimeout);
  p.meter?.stop();
  if (p.pc) { p.pc.onconnectionstatechange = null; p.pc.close(); }
  p.stream.getTracks().forEach(t => t.stop?.());
  dropScreenTile(p.screenTile);
  p.tile.root.remove();
  if (p.connected && gc === c) sfx("leave");
  layout();
  applyScreenBitrate(c);
  document.dispatchEvent(new Event("grouppeers"));
}

/* ---------- presença ---------- */
function watchPeers(c) {
  c.unsubs.push(onSnapshot(col(c, "peers"), snap => {
    if (gc !== c) return;
    snap.docChanges().forEach(ch => {
      const uid = ch.doc.id;
      if (uid === state.me.uid) return;
      if (ch.type === "removed") return dropPeer(c, uid);
      const d = ch.doc.data({ serverTimestamps: "estimate" });
      let p = c.peers.get(uid);
      if (p && p.sid !== d.sid) { dropPeer(c, uid); p = null; }   // a pessoa saiu e entrou de novo
      if (p) {
        p.cam = !!d.cam; p.mic = d.mic !== false; p.screen = !!d.screen;
        paintTile(p.tile, { cam: p.cam, mic: p.mic });
        syncScreenTile(c, p);
        return;
      }
      const alive = Date.now() - (ms(d.at) ?? Date.now()) < STALE_MS;
      if (!alive) return;                            // registro "fantasma" de quem fechou o app sem sair
      p = addPeer(c, uid, d);
      const theirs = ms(d.joinedAt) ?? Date.now();
      const earlier = theirs < c.joinedAt || (theirs === c.joinedAt && uid < state.me.uid);
      if (earlier) callPeer(c, p);                   // ela já estava aqui: eu ligo
    });
  }, err => { console.error(err); toast("Sem permissão para ver os participantes. Publique as regras novas do Firestore."); }));
}

function watchSignals(c) {
  const q = query(col(c, "signals"), where("to", "==", state.me.uid));
  c.unsubs.push(onSnapshot(q, snap => {
    snap.docChanges().forEach(ch => {
      if (ch.type !== "added") return;
      const d = ch.doc.data();
      deleteDoc(ch.doc.ref).catch(() => {});
      if (d.toSid !== c.sid) return;               // era para uma entrada anterior
      c.chain = c.chain.then(() => onSignal(c, d)).catch(console.warn);
    });
  }, err => { console.error(err); toast("Sem permissão para receber dados da ligação. Publique as regras novas do Firestore."); }));
}

/* ---------- entrar / sair ---------- */
export const joinGroupCall = (g, withVideo, title) =>
  joinRoom({ base: ["groups", g.id], group: g, title, withVideo, useActive: true });

// canal de voz de servidor: sala fixa, sempre "aberta"; quem está dentro aparece nos registros de presença
export const joinVoiceChannel = (server, ch, withVideo = false) =>
  joinRoom({
    base: ["servers", server.id, "channels", ch.id], callId: "main", title: `${ch.name} · ${server.name}`,
    withVideo, useActive: false, voice: { serverId: server.id, channelId: ch.id }, minimized: true
  });

async function joinRoom({ base, group = null, title, withVideo, useActive, callId = "", voice = null, minimized = false }) {
  if (gc) return toast("Você já está em uma ligação. Saia dela antes.");
  if (callInfo()) return toast("Termine a chamada atual antes de entrar na ligação do grupo.");
  if (!navigator.mediaDevices?.getUserMedia) return toast("Ligações só funcionam em HTTPS ou em localhost.");
  ensureUI();

  let stream;
  try { stream = await getMedia(withVideo); }
  catch (e) { return toast(mediaError(e)); }
  if (gc) { stream.getTracks().forEach(t => t.stop()); return; }

  const me = state.me;
  const c = gc = {
    group, base, useActive, voice, title, callId, sid: rid(), stream, videoTrack: stream.getVideoTracks()[0] || null,
    screen: null, screenMS: new MediaStream(),
    peers: new Map(), early: new Map(), unsubs: [], timers: {}, chain: Promise.resolve(),
    joinedAt: 0, startedAt: Date.now(), rtc: null, active: null, me: null, sigFailed: false
  };
  document.body.classList.add("in-group-call");
  ui.title.textContent = title || "Ligação";
  ui.root.classList.remove("hidden", "min");
  ui.root.classList.toggle("min", minimized);
  ui.minBtn.textContent = minimized ? "▢" : "▁";
  ui.grid.replaceChildren();
  c.me = { tile: makeTile(me.username, me.photo, true), meter: null };
  c.me.tile.video.srcObject = c.videoTrack ? new MediaStream([c.videoTrack]) : null;
  if ($("u-mic").classList.contains("off")) c.stream.getAudioTracks().forEach(t => { t.enabled = false; });   // respeita o microfone do rodapé
  paintControls(); layout();
  emit();

  try {
    c.rtc = await getRtcConfig();
    if (c.useActive) {
      // confere no servidor se já existe ligação (evita criar duas ao mesmo tempo)
      const fresh = (await getDocFromServer(groupRef(c))).data();
      const existing = activeCallOf(fresh);
      c.callId = existing ? existing.id : doc(collection(db, ...c.base, "calls")).id;
      c.active = existing
        ? { id: existing.id, by: existing.by, byName: existing.byName, video: !!existing.video }
        : { id: c.callId, by: me.uid, byName: me.username, video: !!withVideo };
    }

    await setDoc(peerRef(c, me.uid), {
      name: me.username, sid: c.sid, joinedAt: serverTimestamp(), at: serverTimestamp(),
      cam: !!c.videoTrack, mic: c.stream.getAudioTracks()[0]?.enabled !== false, screen: false
    });
    c.joinedAt = ms((await getDocFromServer(peerRef(c, me.uid))).data().joinedAt);
    if (c.useActive) await updateDoc(groupRef(c), { activeCall: { ...c.active, at: serverTimestamp() } });
    if (gc !== c) return;

    watchSignals(c);
    watchPeers(c);
    runMeters(c);
    setInCall(true);
    sfx("join");
    c.timers.beat = setInterval(() => heartbeat(c), BEAT_MS);
    c.timers.clock = setInterval(layout, 1000);
  } catch (e) {
    console.error(e);
    if (gc === c) toast("Não foi possível entrar na ligação. Confira se publicou as regras novas do Firestore.");
    await leaveGroupCall();
  }
}

function heartbeat(c) {
  if (gc !== c) return;
  updateDoc(peerRef(c, state.me.uid), { at: serverTimestamp() }).catch(console.warn);
  if (c.useActive) updateDoc(groupRef(c), { activeCall: { ...c.active, at: serverTimestamp() } }).catch(console.warn);
}

export async function leaveGroupCall() {
  const c = gc;
  if (!c) return;
  gc = null;
  Object.values(c.timers).forEach(t => { clearTimeout(t); clearInterval(t); });
  c.unsubs.forEach(u => u());
  c.peers.forEach(p => {
    Object.values(p.timers).forEach(clearTimeout);
    p.meter?.stop();
    if (p.pc) { p.pc.onconnectionstatechange = null; p.pc.close(); }
  });
  c.me.meter?.stop();
  c.stream.getTracks().forEach(t => t.stop());
  c.videoTrack?.stop();
  c.screen?.stream.getTracks().forEach(t => t.stop());
  c.screen = null;
  const wasLast = c.peers.size === 0;
  c.peers.clear();
  if (ui) { ui.root.classList.add("hidden"); ui.grid.replaceChildren(); ui.grid.classList.remove("has-screen"); }
  if (document.fullscreenElement && ui?.root.contains(document.fullscreenElement)) document.exitFullscreen().catch(() => {});
  document.body.classList.remove("in-group-call");
  setInCall(false);
  sfx("leave");
  emit();
  if (!c.callId) return;
  try {
    await deleteDoc(peerRef(c, state.me.uid));
    // limpeza: sinais que ninguém chegou a ler e, se fui o último, as atividades (jogos) da sala
    await deleteAll(query(col(c, "signals"), where("to", "==", state.me.uid))).catch(() => {});
    if (wasLast) await deleteAll(col(c, "activity")).catch(() => {});
    if (wasLast && c.useActive) {
      const cur = (await getDocFromServer(groupRef(c))).data();
      if (cur?.activeCall?.id === c.callId) await updateDoc(groupRef(c), { activeCall: null });
    }
  } catch (e) { console.warn(e); }
}

/* ---------- controles ---------- */
function toggleMic() {
  const c = gc; if (!c) return;
  const tracks = c.stream.getAudioTracks(); if (!tracks.length) return;
  const on = !tracks[0].enabled;
  tracks.forEach(t => { t.enabled = on; });
  sfx(on ? "unmute" : "mute");
  paintControls();
  updateDoc(peerRef(c, state.me.uid), { mic: on }).catch(console.warn);
}

async function toggleCam() {
  const c = gc; if (!c) return;
  if (c.videoTrack) {
    const t = c.videoTrack; c.videoTrack = null;
    c.peers.forEach(p => p.videoSender?.replaceTrack(null).catch(() => {}));
    t.stop();
    c.me.tile.video.srcObject = null;
  } else {
    let s;
    try { s = await navigator.mediaDevices.getUserMedia({ video: VIDEO }); }
    catch (e) { return toast(mediaError(e)); }
    if (gc !== c) { s.getTracks().forEach(t => t.stop()); return; }
    c.videoTrack = s.getVideoTracks()[0];
    c.peers.forEach(p => p.videoSender?.replaceTrack(c.videoTrack).catch(() => {}));
    c.me.tile.video.srcObject = new MediaStream([c.videoTrack]);
  }
  paintControls();
  updateDoc(peerRef(c, state.me.uid), { cam: !!c.videoTrack }).catch(console.warn);
}

/* ---------- compartilhar a tela (com o som) ---------- */
async function toggleScreen() {
  const c = gc; if (!c) return;
  if (c.screen) return stopScreen();
  if (!navigator.mediaDevices?.getDisplayMedia) return toast("Este navegador não compartilha a tela.");
  let ss;
  try {
    ss = await navigator.mediaDevices.getDisplayMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      // som do sistema/aba, sem filtros de voz (eles estragariam música e jogo)
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: true },
      systemAudio: "include",           // opções que só o Chrome/Edge entendem; os outros ignoram
      selfBrowserSurface: "exclude"
    });
  } catch (e) {
    if (e.name !== "NotAllowedError") toast("Não foi possível compartilhar a tela.");
    return;
  }
  if (gc !== c || c.screen) { ss.getTracks().forEach(t => t.stop()); return; }
  const video = ss.getVideoTracks()[0], audio = ss.getAudioTracks()[0] || null;
  if ("contentHint" in video) video.contentHint = audio ? "motion" : "detail";   // com som costuma ser jogo/vídeo: prioriza fluidez; sem som, texto: prioriza nitidez
  video.addEventListener("ended", () => { if (gc === c && c.screen?.video === video) stopScreen(); });   // botão "Parar de compartilhar" do navegador
  c.screen = { stream: ss, video, audio };
  c.peers.forEach(p => {
    p.screenVSender?.replaceTrack(video).catch(() => {});
    p.screenASender?.replaceTrack(audio).catch(() => {});
  });
  applyScreenBitrate(c);
  c.screenTile = makeScreenTile(state.me.username, true);
  c.screenTile.video.srcObject = new MediaStream([video]);
  paintControls();
  sfx("shareOn");
  updateDoc(peerRef(c, state.me.uid), { screen: true }).catch(console.warn);
  if (!audio) toast("Compartilhando sem som. Para levar o som, escolha \"Tela inteira\" ou uma aba e marque \"Compartilhar áudio\".", 6500);
}

function stopScreen() {
  const c = gc; if (!c || !c.screen) return;
  const { stream } = c.screen;
  c.screen = null;
  c.peers.forEach(p => {
    p.screenVSender?.replaceTrack(null).catch(() => {});
    p.screenASender?.replaceTrack(null).catch(() => {});
  });
  stream.getTracks().forEach(t => t.stop());
  dropScreenTile(c.screenTile); c.screenTile = null;
  paintControls();
  sfx("shareOff");
  updateDoc(peerRef(c, state.me.uid), { screen: false }).catch(console.warn);
}
