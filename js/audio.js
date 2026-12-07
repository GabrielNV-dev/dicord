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

/* ---------- microfone ---------- */
const mics = new Set();
export const micConstraints = () => ({ echoCancellation: true, noiseSuppression: prefs.noise, autoGainControl: true });
export function trackMic(stream) { stream.getAudioTracks().forEach(t => mics.add(t)); return stream; }
async function setNoise(on) {
  prefs.noise = on; save();
  let pending = false;
  for (const t of mics) {
    if (t.readyState === "ended") { mics.delete(t); continue; }
    try { await t.applyConstraints(micConstraints()); } catch (e) { console.warn(e); }
    if (t.getSettings().noiseSuppression !== on) pending = true;
  }
  if (pending) toast("Seu navegador só aplica essa mudança na próxima chamada.");
}

/* ---------- volume por pessoa (até 200%) ---------- */
let ctx = null;
const boosts = new Map();          // elemento -> { stream, id, src, gain }
const audioCtx = () => { ctx ||= new AudioContext(); if (ctx.state === "suspended") ctx.resume(); return ctx; };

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
  media.volume = Math.min(1, p.vol / 100);
}

function apply() {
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

async function testMic(button, meter) {
  if (stopTest) return stopTest();
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: micConstraints() }); }
  catch (e) { return toast("Não foi possível acessar o microfone."); }
  if (!button.isConnected) return stream.getTracks().forEach(t => t.stop());
  const c = audioCtx(), src = c.createMediaStreamSource(stream), an = c.createAnalyser(), hear = new Audio();
  an.fftSize = 512; src.connect(an);
  hear.srcObject = stream; hear.play().catch(() => {});       // você ouve a própria voz
  const data = new Uint8Array(an.fftSize);
  const timer = setInterval(() => {
    an.getByteTimeDomainData(data);
    meter.value = Math.min(1, Math.sqrt(data.reduce((a, v) => a + (v - 128) ** 2, 0) / data.length) / 40);
  }, 80);
  button.textContent = "Parar";
  stopTest = () => {
    stopTest = null; clearInterval(timer); src.disconnect(); hear.srcObject = null;
    stream.getTracks().forEach(t => t.stop()); meter.value = 0; button.textContent = "Testar";
  };
}

function noisePanel(x, y) {
  const m = open(x, y), meter = el("meter");
  const test = item("Testar", () => testMic(test, meter), "cm-test");
  m.append(check("Supressão de ruído", prefs.noise, async on => { await setNoise(on); if (stopTest) { stopTest(); testMic(test, meter); } }),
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

export function initAudioExtras() {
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
