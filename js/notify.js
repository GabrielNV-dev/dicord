// Notificações do navegador, contador no título e toque de chamada recebida.
import { $ } from "./utils.js";
import { state } from "./state.js";
import { sfx, startLoop, stopLoop } from "./sound.js";

const get = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch (e) { return d; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignora */ } };

export const prefs = {
  get notify() { return get("papo-notify", "0") === "1"; },
  set notify(v) { set("papo-notify", v ? "1" : "0"); },
  isMuted: uid => get("papo-mute-" + uid, "0") === "1",
  setMuted: (uid, v) => set("papo-mute-" + uid, v ? "1" : "0")
};

const dnd = () => state.me?.status === "dnd";

export function notify(title, body) {
  if (dnd()) return;
  sfx("receive");
  if (prefs.notify && document.hidden && window.Notification?.permission === "granted") {
    try {
      const n = new Notification(title, { body, icon: "assets/logo.svg", tag: title });
      n.onclick = () => { focus(); n.close(); };
    } catch (e) { /* alguns celulares só permitem via service worker */ }
  }
}

export const setBadge = n => { document.title = n ? `(${n}) Papo` : "Papo"; };

export function initNotify() {
  // toque enquanto houver chamada recebida na tela
  new MutationObserver(() => {
    const ringing = !$("incoming-call").classList.contains("hidden");
    if (ringing && !dnd()) startLoop("ring");
    else stopLoop("ring");
  }).observe($("incoming-call"), { attributes: true, attributeFilter: ["class"] });
}
