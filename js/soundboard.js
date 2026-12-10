// Efeitos sonoros na chamada (como a "mesa de som" do Discord).
//  - sons prontos são sintetizados na hora (WebAudio): nenhum arquivo de áudio;
//  - cada pessoa pode guardar até 5 sons próprios (até 6 s), só visíveis para ela;
//  - o som toca em todo mundo pelo canal de dados da chamada (P2P), seja chamada 1 a 1 ou ligação em grupo/canal de voz;
//  - botão para não ouvir os efeitos dos outros.
import { userPrefs } from "./audio.js";
import { db } from "./firebase.js";
import { bump } from "./stats.js";
import { collection, doc, getDocs, setDoc, deleteDoc, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $, toast } from "./utils.js";
import { state } from "./state.js";
import { audioContext, soundPrefs } from "./sound.js";
import { callInfo, sendCallData, onCallData } from "./call.js";
import { roomInfo, sendGroupData, onGroupData } from "./groupcall.js";

// chamada 1 a 1 ou ligação em grupo: o que estiver em andamento
const inCall = () => !!(callInfo() || roomInfo());
const sendData = obj => callInfo() ? sendCallData(obj) : sendGroupData(obj);

const MAX_S = 6;              // duração máxima de um som próprio
const MAX_CUSTOM = 5;         // quantos sons próprios cada pessoa guarda
const RATE = 12000;           // 12 kHz mono 16 bits: ~144 KB para 6 s (cabe no Firestore)
const MAX_B64 = 300000;       // limite do data URL (igual ao das regras)
const COOLDOWN = 2500;        // pausa entre dois efeitos de quem envia
const CHUNK = 15000;          // pedaços enviados pelo canal de dados
const SLOTS = ["s0", "s1", "s2", "s3", "s4"];
const WAV = /^data:audio\/wav;base64,[A-Za-z0-9+/=]+$/;

const get = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch (e) { return d; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignora */ } };

/* ---------- sons prontos (sintetizados) ---------- */
let noiseBuf = null;
function env(g, T, a, d, v) {
  g.gain.setValueAtTime(0.0001, T);
  g.gain.exponentialRampToValueAtTime(v, T + a);
  g.gain.exponentialRampToValueAtTime(0.0001, T + d);
}
function osc(c, dest, { type = "sine", f0, f1 = f0, t = 0, d = .2, v = .3, a = .01, filt }) {
  const T = c.currentTime + t, o = c.createOscillator(), g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, T);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, T + d);
  env(g, T, a, d, v);
  let n = o;
  if (filt) { const f = c.createBiquadFilter(); f.type = filt[0]; f.frequency.value = filt[1]; f.Q.value = filt[2] || 1; o.connect(f); n = f; }
  n.connect(g).connect(dest);
  o.start(T); o.stop(T + d + .05);
}
function noise(c, dest, { t = 0, d = .1, v = .3, filt = ["bandpass", 1500, 1], a = .004 }) {
  if (!noiseBuf) {
    noiseBuf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const ch = noiseBuf.getChannelData(0);
    for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
  }
  const T = c.currentTime + t, s = c.createBufferSource(), g = c.createGain(), f = c.createBiquadFilter();
  s.buffer = noiseBuf;
  f.type = filt[0]; f.frequency.value = filt[1]; f.Q.value = filt[2] || 1;
  env(g, T, a, d, v);
  s.connect(f).connect(g).connect(dest);
  s.start(T, Math.random()); s.stop(T + d + .05);
}

export const BUILTIN = [
  { id: "quack", name: "quack", icon: "🦆", fn: (c, o) => {
    [0, .24].forEach(t => {
      osc(c, o, { type: "sawtooth", f0: 640, f1: 330, t, d: .17, v: .5, filt: ["bandpass", 1200, 3] });
      osc(c, o, { type: "square", f0: 320, f1: 170, t, d: .17, v: .15, filt: ["lowpass", 1500] });
    });
  } },
  { id: "clap", name: "palmas", icon: "👏", fn: (c, o) => {
    for (let i = 0; i < 16; i++) noise(c, o, { t: i * .105 + Math.random() * .04, d: .06, v: .55 * (1 - i / 22), filt: ["bandpass", 1700 + Math.random() * 600, .8] });
  } },
  { id: "horn", name: "buzina", icon: "📢", fn: (c, o) => {
    [[0, .35], [.45, .35], [.9, .9]].forEach(([t, d]) => [466, 587, 698].forEach(f =>
      osc(c, o, { type: "sawtooth", f0: f, t, d, v: .16, a: .02, filt: ["lowpass", 3200] })));
  } },
  { id: "cricket", name: "grilos", icon: "🦗", fn: (c, o) => {
    for (let g = 0; g < 4; g++) for (let i = 0; i < 4; i++)
      osc(c, o, { f0: 4600, t: g * .5 + i * .065, d: .05, v: .13, a: .005 });
  } },
  { id: "sad", name: "trombone triste", icon: "🎺", fn: (c, o) => {
    [[311, 311, 0, .45], [293, 293, .5, .45], [277, 277, 1, .45], [262, 215, 1.5, 1]].forEach(([f0, f1, t, d]) =>
      osc(c, o, { type: "sawtooth", f0, f1, t, d, v: .3, a: .04, filt: ["lowpass", 950] }));
  } },
  { id: "tss", name: "ba dum tss", icon: "🥁", fn: (c, o) => {
    osc(c, o, { f0: 170, f1: 45, d: .2, v: .9 });
    osc(c, o, { f0: 170, f1: 45, t: .22, d: .2, v: .9 });
    noise(c, o, { t: .5, d: .14, v: .6, filt: ["bandpass", 2500, 1] });
    noise(c, o, { t: .5, d: 1, v: .35, filt: ["highpass", 6500, .7], a: .01 });
    osc(c, o, { f0: 90, f1: 40, t: .5, d: .25, v: .8 });
  } },
  { id: "boing", name: "boing", icon: "🌀", fn: c => {
    const T = c.currentTime, o = c.createOscillator(), g = c.createGain(), l = c.createOscillator(), lg = c.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(150, T);
    o.frequency.exponentialRampToValueAtTime(900, T + .12);
    o.frequency.exponentialRampToValueAtTime(220, T + .8);
    l.frequency.value = 26; lg.gain.value = 70;
    l.connect(lg).connect(o.frequency);
    env(g, T, .01, .85, .6);
    o.connect(g).connect(c._sbOut);
    o.start(T); l.start(T); o.stop(T + .9); l.stop(T + .9);
  } },
  { id: "pum", name: "pum", icon: "💨", fn: c => {
    const T = c.currentTime, o = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain(), t = c.createGain(), l = c.createOscillator(), lg = c.createGain();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(110, T);
    o.frequency.exponentialRampToValueAtTime(48, T + .75);
    f.type = "lowpass"; f.frequency.value = 320;
    t.gain.value = .5; l.frequency.value = 34; lg.gain.value = .5;
    l.connect(lg).connect(t.gain);
    env(g, T, .02, .8, .9);
    o.connect(f).connect(t).connect(g).connect(c._sbOut);
    o.start(T); l.start(T); o.stop(T + .85); l.stop(T + .85);
  } },
  { id: "siren", name: "sirene", icon: "🚨", fn: c => {
    const T = c.currentTime, o = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain();
    o.type = "square";
    for (let i = 0; i < 6; i++) o.frequency.setValueAtTime(i % 2 ? 1000 : 700, T + i * .33);
    f.type = "lowpass"; f.frequency.value = 2200;
    g.gain.setValueAtTime(.0001, T);
    g.gain.exponentialRampToValueAtTime(.16, T + .03);
    g.gain.setValueAtTime(.16, T + 1.8);
    g.gain.exponentialRampToValueAtTime(.0001, T + 2);
    o.connect(f).connect(g).connect(c._sbOut);
    o.start(T); o.stop(T + 2.05);
  } },
  { id: "pew", name: "pew pew", icon: "🔫", fn: (c, o) => {
    [0, .26, .52].forEach(t => {
      osc(c, o, { f0: 2200, f1: 180, t, d: .22, v: .3 });
      osc(c, o, { type: "square", f0: 1100, f1: 90, t, d: .22, v: .08 });
    });
  } }
];

/* ---------- reprodução ---------- */
let out = null, current = null;
const decoded = new Map();   // hash -> AudioBuffer

function bus() {
  const c = audioContext();
  if (!out) { out = c.createGain(); out.connect(c.destination); }
  out.gain.value = Math.max(.15, soundPrefs.volume / 100) * .9;
  const b = c.createGain();
  b.connect(out);
  c._sbOut = b;
  return { c, b };
}

function stopCurrent() {
  if (!current) return;
  const { c, b, timer } = current;
  clearTimeout(timer);
  try { b.gain.cancelScheduledValues(c.currentTime); b.gain.setTargetAtTime(0, c.currentTime, .03); } catch (e) { /* ignora */ }
  current = null;
}

function playBuiltin(id) {
  const s = BUILTIN.find(x => x.id === id);
  if (!s) return;
  stopCurrent();
  const { c, b } = bus();
  s.fn(c, b);
  current = { c, b, timer: setTimeout(() => { current = null; }, 3000) };
}

const hash = s => { let h = 5381; for (let i = 0; i < s.length; i += 7) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return s.length + ":" + (h >>> 0).toString(36); };

async function toBuffer(url, key) {
  if (decoded.has(key)) return decoded.get(key);
  if (!WAV.test(url) || url.length > MAX_B64) throw new Error("áudio inválido");
  const bin = atob(url.slice(url.indexOf(",") + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const buf = await audioContext().decodeAudioData(bytes.buffer);
  if (buf.duration > MAX_S + .3) throw new Error("áudio longo demais");
  decoded.set(key, buf);
  if (decoded.size > 40) decoded.delete(decoded.keys().next().value);
  return buf;
}

async function playCustom(url, key) {
  const buf = await toBuffer(url, key);
  stopCurrent();
  const { c, b } = bus();
  const src = c.createBufferSource();
  src.buffer = buf;
  src.connect(b);
  src.start();
  src.stop(c.currentTime + MAX_S + .1);
  current = { c, b, timer: setTimeout(() => { current = null; }, (buf.duration + .2) * 1000) };
}

/* ---------- envio e recebimento pela chamada ---------- */
let lastSend = 0, lastRecv = 0;
let sentKeys = new Set();            // sons próprios que o outro lado já guardou nesta chamada
const incomingParts = new Map();     // key -> { name, parts: [], total }
const remoteCache = new Map();       // key -> data URL (só durante a chamada)
let myList = [];                     // [{ slot, name, audio, dur }]
let loaded = false;

const muted = () => get("papo-sb-mute", "0") === "1";
const deaf = () => $("u-deaf").classList.contains("off");

function canSend() {
  if (!inCall()) { toast("Entre em uma chamada para usar os efeitos sonoros."); return false; }
  const now = Date.now();
  if (now - lastSend < COOLDOWN) { toast("Calma! Espere um instante entre os efeitos.", 1500); return false; }
  lastSend = now;
  return true;
}

function useBuiltin(id) {
  if (!canSend()) return;
  playBuiltin(id);
  sendData({ sb: { t: "b", id } });
}

async function useCustom(item) {
  if (!canSend()) return;
  const key = hash(item.audio);
  try { await playCustom(item.audio, key); }
  catch (e) { console.warn(e); toast("Não foi possível tocar esse som."); return; }
  if (sentKeys.has(key)) return sendData({ sb: { t: "r", k: key } });
  const total = Math.ceil(item.audio.length / CHUNK);
  if (!sendData({ sb: { t: "s", k: key, n: item.name.slice(0, 20), total } })) return;
  for (let i = 0; i < total; i++) sendData({ sb: { t: "p", k: key, i, d: item.audio.slice(i * CHUNK, (i + 1) * CHUNK) } });
  sentKeys.add(key);
}

function accept(peer) {
  const now = Date.now();
  if (muted() || deaf() || now - lastRecv < 1500) return false;   // anti-spam no destino também
  lastRecv = now;
  return true;
}

async function onData(m, peer) {
  if (!m || typeof m !== "object" || userPrefs(peer?.uid).nosfx) return;
  const ik = k => (peer?.uid || "") + ":" + k;      // cada remetente tem as suas partes e o seu cache
  try {
    if (m.t === "b" && typeof m.id === "string") {
      if (!accept(peer) || !BUILTIN.some(s => s.id === m.id)) return;
      playBuiltin(m.id);
      toast(`🔊 ${peer.username}: ${BUILTIN.find(s => s.id === m.id).name}`, 1800);
    } else if (m.t === "s" && typeof m.k === "string" && Number.isInteger(m.total) && m.total > 0 && m.total <= 25) {
      incomingParts.set(ik(m.k), { name: String(m.n || "som").slice(0, 20), parts: [], total: m.total, size: 0 });
    } else if (m.t === "p" && typeof m.k === "string" && typeof m.d === "string" && m.d.length <= CHUNK + 10) {
      const p = incomingParts.get(ik(m.k));
      if (!p || !Number.isInteger(m.i) || m.i < 0 || m.i >= p.total) return;
      p.parts[m.i] = m.d;
      p.size += m.d.length;
      if (p.size > MAX_B64) return incomingParts.delete(ik(m.k));
      if (p.parts.filter(Boolean).length === p.total) {
        incomingParts.delete(ik(m.k));
        const url = p.parts.join("");
        if (!WAV.test(url) || url.length > MAX_B64) return;
        remoteCache.set(ik(m.k), { url, name: p.name });
        if (!accept(peer)) return;
        await playCustom(url, m.k);
        toast(`🔊 ${peer.username}: ${p.name}`, 1800);
      }
    } else if (m.t === "r" && typeof m.k === "string") {
      const r = remoteCache.get(ik(m.k));
      if (!r || !accept(peer)) return;
      await playCustom(r.url, m.k);
      toast(`🔊 ${peer.username}: ${r.name}`, 1800);
    }
  } catch (e) { console.warn("Efeito sonoro recebido:", e); }
}

/* ---------- sons próprios (Firestore: users/{uid}/sounds/s0..s4) ---------- */
const mineCol = () => collection(db, "users", state.me.uid, "sounds");

async function loadMine() {
  if (loaded || !state.me) return;
  try {
    const snap = await getDocs(mineCol());
    myList = snap.docs.filter(d => SLOTS.includes(d.id)).map(d => ({ slot: d.id, ...d.data() }))
      .sort((a, b) => SLOTS.indexOf(a.slot) - SLOTS.indexOf(b.slot));
    loaded = true;
  } catch (e) { console.warn("Meus sons:", e); toast("Não foi possível carregar seus sons. Confira as regras do Firestore."); }
}

function wavFrom(pcm) {
  const n = pcm.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const str = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); str(8, "WAVE"); str(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 32767, true);
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return "data:audio/wav;base64," + btoa(s);
}

async function fileToSound(file) {
  const src = await audioContext().decodeAudioData(await file.arrayBuffer());
  if (src.duration > MAX_S + .2) throw new Error(`O som tem ${src.duration.toFixed(1)} s. O máximo é ${MAX_S} s.`);
  const len = Math.max(1, Math.ceil(Math.min(src.duration, MAX_S) * RATE));
  const off = new OfflineAudioContext(1, len, RATE);
  const s = off.createBufferSource();
  s.buffer = src;
  s.connect(off.destination);
  s.start();
  const pcm = (await off.startRendering()).getChannelData(0);
  let peak = 0.0001;
  for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
  const k = .85 / peak;                       // normaliza: nenhum som fica muito mais alto que os outros
  for (let i = 0; i < pcm.length; i++) pcm[i] *= k;
  const audio = wavFrom(pcm);
  if (audio.length > MAX_B64) throw new Error("O som ficou grande demais.");
  return { audio, dur: Math.round(src.duration * 10) / 10 };
}

async function addSound(file) {
  const slot = SLOTS.find(s => !myList.some(m => m.slot === s));
  if (!slot) return toast(`Você já tem ${MAX_CUSTOM} sons. Remova um para adicionar outro.`);
  try {
    const { audio, dur } = await fileToSound(file);
    const name = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 14) || "meu som";
    await setDoc(doc(mineCol(), slot), { name, audio, dur, createdAt: serverTimestamp() });
    bump("sounds");
    myList.push({ slot, name, audio, dur });
    myList.sort((a, b) => SLOTS.indexOf(a.slot) - SLOTS.indexOf(b.slot));
    render();
    toast("Som adicionado.", 2000);
  } catch (e) {
    console.warn(e);
    toast(e.message && /máximo|grande/.test(e.message) ? e.message : "Não foi possível usar esse arquivo de áudio.");
  }
}

async function removeSound(slot) {
  try {
    await deleteDoc(doc(mineCol(), slot));
    myList = myList.filter(m => m.slot !== slot);
    render();
  } catch (e) { console.warn(e); toast("Não foi possível remover o som."); }
}

/* ---------- painel ---------- */
let showAll = false;
const pop = () => $("sb-pop");

function soundBtn(icon, name, fn) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "sb-item";
  const i = document.createElement("span"), n = document.createElement("span");
  i.className = "sb-ico"; i.textContent = icon;
  n.textContent = name;
  b.append(i, n);
  b.onclick = fn;
  return b;
}

function render() {
  $("sb-title").textContent = showAll ? "Todos os sons" : "Sons sugeridos";
  $("sb-all").textContent = showAll ? "Ver menos" : "Ver todos";
  const grid = $("sb-grid");
  grid.replaceChildren(...(showAll ? BUILTIN : BUILTIN.slice(0, 6)).map(s => soundBtn(s.icon, s.name, () => useBuiltin(s.id))));

  $("sb-count").textContent = `${myList.length}/${MAX_CUSTOM}`;
  const box = $("sb-mine");
  box.replaceChildren(...myList.map(m => {
    const wrap = document.createElement("div");
    wrap.className = "sb-own";
    const b = soundBtn("⭐", m.name, () => useCustom(m));
    b.title = `${m.name} (${m.dur ?? "?"} s)`;
    const x = document.createElement("button");
    x.type = "button"; x.className = "sb-del"; x.textContent = "×";
    x.setAttribute("aria-label", "Remover " + m.name); x.title = "Remover";
    x.onclick = e => { e.stopPropagation(); removeSound(m.slot); };
    wrap.append(b, x);
    return wrap;
  }));
  $("sb-add").disabled = myList.length >= MAX_CUSTOM;
}

let anchor = null;          // botão que abriu o painel (o da chamada 1 a 1 ou o da ligação em grupo)
const anchorEl = () => anchor && anchor.isConnected ? anchor : $("c-sfx");
function place() {
  const r = anchorEl().getBoundingClientRect(), p = pop();
  const w = Math.min(420, innerWidth - 16);
  p.style.width = w + "px";
  p.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
  p.style.bottom = innerHeight - r.top + 10 + "px";
}

async function openPop(from) {
  if (!inCall()) return;
  anchor = from || $("c-sfx");
  render();
  place();
  pop().classList.remove("hidden");
  anchorEl().classList.add("on");
  anchorEl().setAttribute("aria-expanded", "true");
  if (!loaded) { await loadMine(); render(); }
}
function closePop() {
  pop().classList.add("hidden");
  for (const b of new Set([$("c-sfx"), anchor])) { b?.classList.remove("on"); b?.setAttribute("aria-expanded", "false"); }
}

function paintMute() {
  const m = muted();
  const label = m ? "Ouvir efeitos sonoros dos outros" : "Não ouvir efeitos sonoros dos outros";
  document.querySelectorAll("#c-sfxmute, .gc-sfxmute").forEach(b => {      // botão da chamada 1 a 1 e o da ligação em grupo
    b.classList.toggle("off", m);
    b.setAttribute("aria-pressed", String(m));
    b.title = label;
    b.setAttribute("aria-label", label);
  });
}
function toggleMute() {
  set("papo-sb-mute", muted() ? "0" : "1");
  if (muted()) stopCurrent();
  paintMute();
  toast(muted() ? "Você não vai mais ouvir os efeitos sonoros dos outros." : "Efeitos sonoros dos outros ativados.", 2200);
}

export function initSoundboard() {
  $("c-sfx").onclick = e => { e.stopPropagation(); pop().classList.contains("hidden") ? openPop($("c-sfx")) : closePop(); };
  $("sb-all").onclick = () => { showAll = !showAll; render(); place(); };
  $("sb-add").onclick = () => $("sb-file").click();
  $("sb-file").onchange = async e => {
    const f = e.target.files[0];
    e.target.value = "";
    if (f) await addSound(f);
  };
  $("c-sfxmute").onclick = toggleMute;
  document.addEventListener("opensoundboard", e => { pop().classList.contains("hidden") ? openPop(e.detail?.anchor) : closePop(); });
  document.addEventListener("togglesfxmute", toggleMute);
  document.addEventListener("groupcallchange", paintMute);       // o botão do grupo é criado depois
  paintMute();
  document.addEventListener("click", e => { if (!pop().classList.contains("hidden") && !e.target.closest("#sb-pop")) closePop(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") closePop(); });
  addEventListener("resize", () => { if (!pop().classList.contains("hidden")) place(); });
  onCallData(onData);
  onGroupData(onData);
  // chamada começou/terminou: limpa o que é só daquela chamada
  const reset = () => {
    if (!inCall()) { closePop(); stopCurrent(); }
    sentKeys = new Set(); incomingParts.clear(); remoteCache.clear(); lastSend = 0;
  };
  document.addEventListener("callchange", reset);
  document.addEventListener("groupcallchange", reset);
  // entrou/saiu gente na ligação em grupo: quem chegou agora não tem os sons já enviados, então reenvia por inteiro
  document.addEventListener("grouppeers", () => { sentKeys = new Set(); });
}

export function stopSoundboard() {
  myList = []; loaded = false; closePop(); stopCurrent();
}
