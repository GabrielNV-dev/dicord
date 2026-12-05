// Sons (gerados na hora, sem arquivos), notificações do navegador e contador no título.
import { $ } from "./utils.js";

const get = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch (e) { return d; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignora */ } };

export const prefs = {
  get sound() { return get("papo-sound", "1") === "1"; },
  set sound(v) { set("papo-sound", v ? "1" : "0"); },
  get notify() { return get("papo-notify", "0") === "1"; },
  set notify(v) { set("papo-notify", v ? "1" : "0"); },
  isMuted: uid => get("papo-mute-" + uid, "0") === "1",
  setMuted: (uid, v) => set("papo-mute-" + uid, v ? "1" : "0")
};

let ctx = null;
function tone(freq, at, dur, vol = 0.06) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = freq;
  g.gain.setValueAtTime(vol, ctx.currentTime + at);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + at + dur);
  o.connect(g).connect(ctx.destination);
  o.start(ctx.currentTime + at);
  o.stop(ctx.currentTime + at + dur);
}

export function play(kind) {
  if (!prefs.sound || !ctx) return;
  if (kind === "send") tone(660, 0, 0.09, 0.03);
  else if (kind === "receive") { tone(740, 0, 0.12); tone(988, 0.09, 0.16); }
  else if (kind === "ring") [0, 0.18, 0.36].forEach((t, i) => tone(660 + i * 165, t, 0.22));
}

export function notify(title, body) {
  play("receive");
  if (prefs.notify && document.hidden && window.Notification?.permission === "granted") {
    try {
      const n = new Notification(title, { body, icon: "assets/logo.svg", tag: title });
      n.onclick = () => { focus(); n.close(); };
    } catch (e) { /* alguns celulares só permitem via service worker */ }
  }
}

export const setBadge = n => { document.title = n ? `(${n}) Papo` : "Papo"; };

export function initNotify() {
  // o navegador só libera áudio depois de um gesto do usuário
  addEventListener("pointerdown", () => {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    ctx.resume();
  });
  // toque enquanto houver chamada recebida na tela
  let ring = null;
  new MutationObserver(() => {
    const ringing = !$("incoming-call").classList.contains("hidden");
    if (ringing && !ring) { play("ring"); ring = setInterval(() => play("ring"), 1800); }
    else if (!ringing && ring) { clearInterval(ring); ring = null; }
  }).observe($("incoming-call"), { attributes: true, attributeFilter: ["class"] });
}
