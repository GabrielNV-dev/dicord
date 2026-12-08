/* Supressão de ruído, teste de microfone e menu de cada participante da chamada.
   As escolhas ficam salvas só neste aparelho. */
import { $, toast } from "./utils.js";
import { callInfo } from "./call.js";
import { friendList, openContact } from "./friends.js";
import { openChat } from "./chat.js";

const KEY = "papo-audio";
let prefs = { noise: true, hideNoCam: false, users: {} };
try { Object.assign(prefs, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch (e) {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (e) {} };
export const userPrefs = uid => prefs.users[uid] || { vol: 100, mute: false, nosfx: false, novideo: false, note: "" };
const setUser = (uid, patch) => { prefs.users[uid] = { ...userPrefs(uid), ...patch }; save(); apply(); };

/* ---------- microfone ----------
   O que vai para a chamada é: microfone -> ganho (volume de entrada) -> faixa de saída.
   Assim dá para trocar aparelho, filtros e volume sem reiniciar a chamada. */
const mics = new Set();              // { raw, src, gain }
let inCtx = null;
export const micConstraints = (exact) => {
  const studio = prefs.profile === "studio", voice = !prefs.profile || prefs.profile === "voice";
  const flag = k => voice ? true : studio ? false : prefs[k] !== false;
  return {
    noiseSuppression: flag("noise"), echoCancellation: flag("echo"), autoGainControl: flag("agc"),
    ...(prefs.input ? { deviceId: exact ? { exact: prefs.input } : { ideal: prefs.input } } : {})
  };
};
const inVolume = () => (prefs.inVol ?? 100) / 100;

export async function trackMic(stream) {
  const raw = stream.getAudioTracks()[0];
  if (!raw) return stream;
  inCtx ||= new AudioContext();
  await Promise.race([inCtx.resume(), new Promise(r => setTimeout(r, 800))]);
  if (inCtx.state !== "running") return stream;      // sem processamento é melhor que mudo
  const m = { raw, src: inCtx.createMediaStreamSource(new MediaStream([raw])), gain: inCtx.createGain() };
  const dest = inCtx.createMediaStreamDestination(), out = dest.stream.getAudioTracks()[0];
  m.gain.gain.value = inVolume();
  m.src.connect(m.gain).connect(dest);
  mics.add(m);
  const stop = out.stop.bind(out);
  out.stop = () => { stop(); m.raw.stop(); m.src.disconnect(); m.gain.disconnect(); mics.delete(m); };
  return new MediaStream([out, ...stream.getVideoTracks()]);
}

async function refreshMics() {
  save();
  for (const m of mics) {
    try {
      m.raw.stop();                    // libera antes, senão o navegador mantém os filtros antigos
      const raw = (await navigator.mediaDevices.getUserMedia({ audio: micConstraints(true) })
        .catch(() => navigator.mediaDevices.getUserMedia({ audio: true }))).getAudioTracks()[0];
      if (!mics.has(m)) { raw.stop(); continue; }
      m.src.disconnect(); m.raw = raw;
      m.src = inCtx.createMediaStreamSource(new MediaStream([raw])); m.src.connect(m.gain);
    } catch (e) { console.warn(e); toast("Não foi possível trocar o microfone."); }
  }
}

/* ---------- volume por pessoa (até 200%) ---------- */
let ctx = null;
const boosts = new Map();          // elemento -> { stream, id, src, gain }
const audioCtx = () => { ctx ||= new AudioContext(); if (ctx.state === "suspended") ctx.resume(); return ctx; };

const outVolume = () => (prefs.outVol ?? 100) / 100;
function sink(target) {
  const id = prefs.output || "";
  if (!target.setSinkId || target.papoSink === id || (target.papoSink === undefined && !id)) return;
  target.papoSink = id;
  target.setSinkId(id).catch(e => console.warn("Saída de áudio:", e));
}

function route(media, uid) {
  const p = userPrefs(uid), deaf = $("u-deaf").classList.contains("off");
  const silent = deaf || p.mute, stream = media.srcObject, track = stream?.getAudioTracks()[0];
  let b = boosts.get(media);
  if (b && b.id !== track?.id) { b.src.disconnect(); b.gain.disconnect(); boosts.delete(media); b = null; }
  // o <video> só vai até 100%; acima disso o som passa por um amplificador (WebAudio)
  if (p.vol > 100 && track && !b) {
    const c = audioCtx(), src = c.createMediaStreamSource(new MediaStream([track])), gain = c.createGain();
    gain.gain.value = 0; src.connect(gain).connect(c.destination);
    b = { id: track.id, src, gain }; boosts.set(media, b);
  }
  const boosted = !!b && p.vol > 100 && ctx.state === "running";
  if (b) b.gain.gain.value = boosted && !silent ? p.vol / 100 : 0;
  media.muted = boosted || silent;
  media.volume = Math.min(1, p.vol / 100) * outVolume();
  if (boosted && !silent) b.gain.gain.value = p.vol / 100 * outVolume();
  sink(media);
}

function apply() {
  const screen = $("screen-video");
  screen.volume = outVolume(); sink(screen);
  if (ctx) sink(ctx);
  const peer = callInfo()?.peer, remote = $("remote-video");
  if (peer) { route(remote, peer.uid); remote.classList.toggle("cm-novideo", userPrefs(peer.uid).novideo); }
  document.querySelectorAll(".gt[data-uid]").forEach(t => {
    route(t.querySelector("video"), t.dataset.uid);
    t.classList.toggle("cm-novideo", userPrefs(t.dataset.uid).novideo);
  });
  document.body.classList.toggle("cm-hide-nocam", prefs.hideNoCam);
  for (const [media, b] of boosts) {
    if (!media.isConnected || !media.srcObject || (media === remote && !peer)) { b.src.disconnect(); b.gain.disconnect(); boosts.delete(media); }
  }
}

/* ---------- caixas flutuantes ---------- */
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
let box = null, stopTest = null;
function close() { stopTest?.(); box?.remove(); box = null; }
function open(x, y) {
  close();
  box = el("div", "cm-box");
  document.body.append(box);
  const place = () => {
    box.style.left = Math.max(8, Math.min(x, innerWidth - box.offsetWidth - 8)) + "px";
    box.style.top = Math.max(8, Math.min(y, innerHeight - box.offsetHeight - 8)) + "px";
  };
  queueMicrotask(place);
  return box;
}
function item(text, fn, cls = "") {
  const b = el("button", "cm-item " + cls, text); b.type = "button"; b.onclick = fn; return b;
}
function check(text, value, fn) {
  const l = el("label", "cm-item"), i = el("input"); i.type = "checkbox"; i.checked = value;
  i.onchange = () => fn(i.checked);
  l.append(el("span", "", text), i); return l;
}

async function testMic(button, meter, listen = true) {
  if (stopTest) return stopTest();
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: micConstraints() }); }
  catch (e) { return toast("Não foi possível acessar o microfone."); }
  if (!button.isConnected) return stream.getTracks().forEach(t => t.stop());
  const c = audioCtx(), src = c.createMediaStreamSource(stream), an = c.createAnalyser(), hear = new Audio();
  an.fftSize = 512; src.connect(an);
  if (listen) { hear.srcObject = stream; hear.play().catch(() => {}); sink(hear); }   // ouvir a própria voz
  const data = new Uint8Array(an.fftSize);
  const timer = setInterval(() => {
    an.getByteTimeDomainData(data);
    meter.value = Math.min(1, Math.sqrt(data.reduce((a, v) => a + (v - 128) ** 2, 0) / data.length) / 40 * inVolume());
  }, 80);
  button.textContent = listen ? "Parar" : "Ouvir minha voz";
  stopTest = () => {
    button.onclick = () => testMic(button, meter);
    stopTest = null; clearInterval(timer); src.disconnect(); hear.srcObject = null;
    stream.getTracks().forEach(t => t.stop()); meter.value = 0; button.textContent = "Testar";
  };
  button.onclick = () => { stopTest(); if (!listen) testMic(button, meter); };   // só medindo -> passa a ouvir
}

function noisePanel(x, y) {
  const m = open(x, y), meter = el("meter");
  const test = item("Testar", () => testMic(test, meter), "cm-test");
  m.append(check("Supressão de ruído", micConstraints().noiseSuppression, async on => { prefs.noise = on; prefs.profile = "custom"; await refreshMics(); if (stopTest) { stopTest(); testMic(test, meter); } }),
    el("small", "", "Filtro do próprio navegador. Use fone no teste para evitar microfonia."), test, meter);
}

function popout(uid, name) {
  const media = callInfo()?.peer.uid === uid ? $("remote-video") : document.querySelector(`.gt[data-uid="${CSS.escape(uid)}"] video`);
  const w = media?.srcObject && window.open("", "papo-user-" + uid, "popup,width=480,height=360");
  if (!w) return toast("Não foi possível abrir. Confira se pop-ups estão permitidos.");
  const v = w.document.createElement("video");
  v.autoplay = v.playsInline = v.muted = true; v.srcObject = media.srcObject;
  v.style.cssText = "width:100%;height:100vh;object-fit:contain";
  w.document.title = name; w.document.body.style.cssText = "margin:0;background:#000";
  w.document.body.replaceChildren(v);
}

function userMenu(uid, name, x, y) {
  const m = open(x, y), p = userPrefs(uid), f = friendList().find(x => x.uid === uid);
  m.append(el("b", "", name));
  if (f) m.append(item("Perfil", () => { close(); openContact(f); }), item("Mensagem", () => { close(); openChat(f); }));
  const note = el("textarea"); note.placeholder = "Adicionar nota (só você vê)"; note.value = p.note; note.maxLength = 200;
  note.oninput = () => setUser(uid, { note: note.value });
  const label = el("span", "", `Volume do usuário: ${p.vol}%`), range = el("input");
  Object.assign(range, { type: "range", min: 0, max: 200, step: 5, value: p.vol });
  range.setAttribute("aria-label", "Volume do usuário");
  range.oninput = () => { label.textContent = `Volume do usuário: ${range.value}%`; if (range.value > 100) audioCtx(); setUser(uid, { vol: +range.value }); };
  m.append(note, label, range,
    check("Silenciar", p.mute, v => setUser(uid, { mute: v })),
    check("Silenciar efeitos sonoros", p.nosfx, v => setUser(uid, { nosfx: v })),
    check("Desativar vídeo", p.novideo, v => setUser(uid, { novideo: v })),
    check("Mostrar participantes sem vídeo", !prefs.hideNoCam, v => { prefs.hideNoCam = !v; save(); apply(); }),
    item("Usuário em nova janela", () => { close(); popout(uid, name); }),
    item("Copiar ID do usuário", () => navigator.clipboard.writeText(uid).then(() => toast("ID copiado."), () => toast("Não foi possível copiar."))));
}

/* ---------- menu de voz (setinha ao lado do microfone) ---------- */
function select(title, options, value, fn) {
  const l = el("label", "cm-field"), s = el("select");
  for (const [v, text] of options) s.append(new Option(text, v));
  s.value = options.some(o => o[0] === value) ? value : options[0]?.[0];
  s.onchange = () => fn(s.value);
  l.append(el("span", "", title), s); return l;
}
function slider(title, value, fn) {
  const l = el("label", "cm-field"), r = el("input"), t = el("span", "", `${title}: ${value}%`);
  Object.assign(r, { type: "range", min: 0, max: 100, value });
  r.oninput = () => { t.textContent = `${title}: ${r.value}%`; fn(+r.value); };
  l.append(t, r); return l;
}

async function voiceMenu(x, y) {
  const m = open(x, y);
  const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  if (box !== m) return;
  const list = (kind, name) => [["", "Padrão do sistema"], ...devices.filter(d => d.kind === kind && d.deviceId && d.deviceId !== "default")
    .map((d, i) => [d.deviceId, d.label || `${name} ${i + 1}`])];
  const meter = el("meter"), test = item("Testar", () => testMic(test, meter), "cm-test");
  const restartTest = () => { stopTest?.(); testMic(test, meter, false); };
  const change = async () => { await refreshMics(); restartTest(); };
  const custom = el("div");
  const paintCustom = () => custom.replaceChildren(...(prefs.profile !== "custom" ? [] :
    [["noise", "Supressão de ruído"], ["echo", "Cancelamento de eco"], ["agc", "Ganho automático"]]
      .map(([k, text]) => check(text, prefs[k] !== false, v => { prefs[k] = v; change(); }))));
  paintCustom();
  m.append(
    select("Dispositivo de entrada", list("audioinput", "Microfone"), prefs.input || "", v => { prefs.input = v; change(); }),
    select("Perfil de entrada", [["voice", "Isolamento de voz"], ["studio", "Estúdio (sem filtros)"], ["custom", "Personalizado"]], prefs.profile || "voice", v => { prefs.profile = v; paintCustom(); change(); }),
    custom);
  if (HTMLMediaElement.prototype.setSinkId) m.append(select("Dispositivo de saída", list("audiooutput", "Saída"), prefs.output || "", v => { prefs.output = v; save(); apply(); }));
  else m.append(el("small", "", "Este navegador não permite escolher o dispositivo de saída."));
  m.append(
    slider("Volume de entrada", prefs.inVol ?? 100, v => { prefs.inVol = v; save(); mics.forEach(x => { x.gain.gain.value = inVolume(); }); }),
    el("span", "", "Nível de entrada"), meter,
    slider("Volume de saída", prefs.outVol ?? 100, v => { prefs.outVol = v; save(); apply(); }),
    check("Desativar áudio", $("u-deaf").classList.contains("off"), v => { if ($("u-deaf").classList.contains("off") !== v) $("u-deaf").click(); }),
    el("small", "", "⚙ Configurações de voz: use fone para testar."), test);
  testMic(test, meter, false);
  m.style.top = Math.max(8, Math.min(y - m.offsetHeight, innerHeight - m.offsetHeight - 8)) + "px";
}

export function initAudioExtras() {
  for (const id of ["c-mic", "u-mic", "vp-mic"]) {
    const a = el("button", "cm-arrow", "⌃"); a.type = "button"; a.title = "Opções de voz"; a.setAttribute("aria-label", a.title);
    a.onclick = e => { e.stopPropagation(); const r = a.getBoundingClientRect(); voiceMenu(r.left - 120, r.top - 8); };
    $(id)?.after(a);
  }
  document.addEventListener("contextmenu", e => {
    const tile = e.target.closest(".gt[data-uid]"), peer = e.target.closest("#stage") && callInfo()?.peer;
    if (!tile && !peer) return;
    e.preventDefault();
    userMenu(tile ? tile.dataset.uid : peer.uid, tile ? tile.dataset.name : peer.username, e.clientX, e.clientY);
  });
  const b = el("button", "icon cm-noise", "〰"); b.type = "button"; b.title = "Supressão de ruído"; b.setAttribute("aria-label", b.title);
  b.onclick = () => { const r = b.getBoundingClientRect(); noisePanel(r.left, r.top - 190); };
  $("vp-end").before(b);
  document.addEventListener("pointerdown", e => { if (box && !box.contains(e.target) && e.target !== b) close(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
  setInterval(apply, 400);      // acompanha quem entra, sai e o botão de ensurdecer
}
