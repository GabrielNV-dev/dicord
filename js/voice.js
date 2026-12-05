// Controles de voz: painel "Voz conectada", microfone/áudio do rodapé,
// anel de quem está falando e sons/música conforme o andamento da chamada.
import { $, toast, avatar } from "./utils.js";
import { friendInfo } from "./friends.js";
import { state } from "./state.js";
import { callInfo, hangup } from "./call.js";
import { sfx, startLoop, stopLoop, audioContext, soundPrefs } from "./sound.js";
import { setInCall } from "./social.js";

let deaf = false;
let meters = [], meterTimer = null;

export const isCallPeer = uid => !!callInfo() && callInfo().peer.uid === uid;

// mostra a chamada no topo da conversa certa; nas outras telas, só o painel lateral
export function placeCall() {
  const c = callInfo();
  const here = !!c && state.current?.uid === c.peer.uid && !$("view-chat").classList.contains("hidden");
  $("call").classList.toggle("away", !!c && !here);
  $("call-return").classList.toggle("hidden", !c || here);
  $("voice-panel").classList.toggle("hidden", !c);
  if (c) $("vp-peer").textContent = $("call-return-name").textContent = c.peer.username;
}

function applyDeaf() {
  $("remote-video").muted = deaf;
  $("screen-video").muted = deaf;
  $("u-deaf").classList.toggle("off", deaf);
  $("u-deaf").setAttribute("aria-pressed", String(deaf));
}

function paintMic() {
  const off = $("c-mic").classList.contains("off");
  for (const id of ["u-mic", "vp-mic"]) {
    $(id).classList.toggle("off", off);
    $(id).setAttribute("aria-pressed", String(off));
  }
}

/* ---------- quem está falando ---------- */
function meter(stream, el) {
  if (!stream.getAudioTracks().length) return null;
  const ctx = audioContext(), src = ctx.createMediaStreamSource(stream), an = ctx.createAnalyser();
  an.fftSize = 512;
  src.connect(an);              // não vai para a saída: só mede o volume
  const data = new Uint8Array(an.fftSize);
  return {
    el,
    track: stream.getAudioTracks()[0],
    stop: () => src.disconnect(),
    level() {
      an.getByteTimeDomainData(data);
      return Math.sqrt(data.reduce((a, v) => a + (v - 128) ** 2, 0) / data.length);
    }
  };
}

function startMeters() {
  stopMeters();
  let mine = null, theirs = null;
  meterTimer = setInterval(() => {
    const c = callInfo();
    if (!c) return;
    try {
      mine ||= meter(c.stream, $("tile-me"));
      theirs ||= meter(c.remote, $("tile-peer"));
    } catch (e) { return; }
    meters = [mine, theirs].filter(Boolean);
    meters.forEach(m => m.el.classList.toggle("speaking", m.track.enabled && m.level() > 4));
  }, 120);
}

function stopMeters() {
  clearInterval(meterTimer);
  meters.forEach(m => { m.stop(); m.el.classList.remove("speaking"); });
  meters = [];
}

/* ---------- fases da chamada ---------- */
const stopWaiting = () => { stopLoop("wait"); stopLoop("ringback"); };

function onPhase({ detail: { phase, peer } }) {
  if (phase === "outgoing" || phase === "connecting") avatar($("call-av"), peer.username, friendInfo(peer.uid)?.user?.photo);
  if (phase === "outgoing") {
    startLoop(soundPrefs.music ? "wait" : "ringback");
  } else if (phase === "connected") {
    stopWaiting();
    sfx("join");
  } else if (phase === "ended" || phase === "declined") {
    stopWaiting();
    stopMeters();
    sfx(phase === "declined" ? "declined" : "leave");
  }
  if (phase === "outgoing" || phase === "connecting") {
    applyDeaf();
    startMeters();
    setInCall(true);
  }
  if (phase === "ended" || phase === "declined") setInCall(false);
  paintMic();
  placeCall();
}

export function initVoice() {
  document.addEventListener("callphase", onPhase);
  document.addEventListener("shareState", e => sfx(e.detail ? "shareOn" : "shareOff"));
  document.addEventListener("micState", e => { sfx(e.detail ? "mute" : "unmute"); paintMic(); });
  document.addEventListener("viewchange", placeCall);

  // fora de uma chamada, o botão define como o microfone começa na próxima
  const toggleMic = () => {
    if (callInfo()) return $("c-mic").click();
    const off = !$("u-mic").classList.contains("off");
    $("u-mic").classList.toggle("off", off);
    $("u-mic").setAttribute("aria-pressed", String(off));
    sfx(off ? "mute" : "unmute");
  };
  $("u-mic").onclick = toggleMic;
  $("vp-mic").onclick = toggleMic;
  $("u-deaf").onclick = () => {
    deaf = !deaf;
    applyDeaf();
    sfx(deaf ? "deafen" : "undeafen");
    toast(deaf ? "Áudio das chamadas desligado." : "Áudio das chamadas ligado.", 1800);
  };
  $("vp-end").onclick = hangup;
  $("vp-share").onclick = () => $("c-share").click();
  if (!navigator.mediaDevices?.getDisplayMedia) $("vp-share").classList.add("hidden");

  new MutationObserver(() => { $("vp-status").textContent = $("call-status").textContent === "Chamando…" ? "Chamando…" : "Voz conectada"; })
    .observe($("call-status"), { childList: true });
}
