// Perfil (foto, recado, preferências) e presença (online / visto por último).
import { db } from "./firebase.js";
import { doc, onSnapshot, updateDoc, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $, avatar, toast, hhmm, dayLabel, openModal, closeModal } from "./utils.js";
import { state } from "./state.js";
import { prefs } from "./notify.js";
import { squarePhoto } from "./media.js";
import { soundPrefs, sfx, startLoop, stopLoop, isLooping } from "./sound.js";

const BEAT = 45000, ONLINE_MS = 110000;
const STATUS = { online: "Disponível", idle: "Ausente", dnd: "Não perturbe", invisible: "Invisível" };
let timer = null, unsubMe = null, draftPhoto = "";

const mine = () => doc(db, "users", state.me.uid);
const beat = (online = true) => {
  if (!state.me) return Promise.resolve();
  // invisível: não atualiza o "visto por último" e aparece offline
  const data = state.me.status === "invisible" ? { online: false } : { online, lastSeen: serverTimestamp() };
  return updateDoc(mine(), data).catch(console.warn);
};
export const setInCall = incall => state.me && updateDoc(mine(), { incall }).catch(console.warn);
export const presenceKind = u => isOnline(u) ? (u.status === "idle" || u.status === "dnd" ? u.status : "online") : "off";

export const isOnline = u => !!u?.online && !!u.lastSeen && Date.now() - u.lastSeen.toMillis() < ONLINE_MS;

export function presenceText(u) {
  if (isOnline(u)) return { idle: "ausente", dnd: "não perturbe" }[u.status] || "online";
  if (!u?.lastSeen) return "offline";
  const d = u.lastSeen.toDate();
  return `visto ${dayLabel(d).toLowerCase()} às ${hhmm(d)}`;
}

function paintMe() {
  const me = state.me;
  avatar($("me-av"), me.username, me.photo);
  const s = me.status || "online";
  $("me-status").textContent = STATUS[s];
  $("me-dot").dataset.kind = s === "invisible" ? "off" : s;
}

export function startSocial() {
  let first = true;
  unsubMe = onSnapshot(mine(), s => {
    const d = s.data();
    if (!d || !state.me) return;
    Object.assign(state.me, { photo: d.photo || "", about: d.about || "", receipts: d.receipts !== false, status: STATUS[d.status] ? d.status : "online" });
    paintMe();
    if (first) { first = false; beat(); setInCall(false); }
  });
  timer = setInterval(() => { if (!document.hidden) beat(); }, BEAT);
}

export function stopSocial() {
  clearInterval(timer);
  if (unsubMe) unsubMe();
  unsubMe = null;
}

export const goOffline = () => beat(false);

export function initSocial() {
  document.addEventListener("visibilitychange", () => beat(!document.hidden));
  addEventListener("pagehide", () => beat(false));

  $("open-profile").onclick = () => {
    const me = state.me;
    draftPhoto = me.photo || "";
    avatar($("pf-av"), me.username, draftPhoto);
    $("pf-about").value = me.about || "";
    $("pf-status").value = me.status || "online";
    $("pf-notify").checked = prefs.notify && window.Notification?.permission === "granted";
    $("pf-receipts").checked = me.receipts !== false;
    openModal("profile");
  };
  $("pf-pick").onclick = () => $("pf-file").click();
  $("pf-remove").onclick = () => { draftPhoto = ""; avatar($("pf-av"), state.me.username); };
  $("pf-file").onchange = async e => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    try { draftPhoto = await squarePhoto(f); avatar($("pf-av"), state.me.username, draftPhoto); }
    catch (err) { toast("Não foi possível ler essa imagem."); }
  };
  $("pf-notify").onchange = async e => {
    if (!e.target.checked) return;
    const p = window.Notification ? await Notification.requestPermission() : "denied";
    if (p !== "granted") { e.target.checked = false; toast("O navegador não liberou as notificações."); }
  };
  $("pf-save").onclick = async () => {
    prefs.notify = $("pf-notify").checked;
    try {
      const status = $("pf-status").value;
      await updateDoc(mine(), { photo: draftPhoto, about: $("pf-about").value.trim(), receipts: $("pf-receipts").checked, status });
      state.me.status = status;
      beat();
      sfx("success");
      closeModal("profile");
      toast("Perfil salvo ✨", 2500);
    } catch (e) { console.warn(e); toast("Não foi possível salvar o perfil."); }
  };

  // sons (dentro das configurações)
  const stopTests = () => ["ring", "wait"].forEach(n => stopLoop(n));
  $("open-settings").addEventListener("click", () => {
    $("st-effects").checked = soundPrefs.effects;
    $("st-music").checked = soundPrefs.music;
    $("st-volume").value = soundPrefs.volume;
  });
  $("st-effects").onchange = e => { soundPrefs.effects = e.target.checked; stopTests(); sfx("success"); };
  $("st-music").onchange = e => { soundPrefs.music = e.target.checked; stopTests(); };
  $("st-volume").oninput = e => { soundPrefs.volume = +e.target.value; };
  $("st-volume").onchange = () => sfx("receive");
  document.querySelectorAll("[data-test]").forEach(b => b.onclick = () => sfx(b.dataset.test));
  document.querySelectorAll("[data-loop]").forEach(b => b.onclick = () => {
    const was = isLooping(b.dataset.loop);
    stopTests();
    if (!was) startLoop(b.dataset.loop);
  });
  document.addEventListener("settingsclosed", stopTests);

  // fechar janelas: botão, clique fora ou Esc
  document.querySelectorAll(".modal:not(#settings)").forEach(m => m.addEventListener("click", e => {
    if (e.target === m || e.target.closest("[data-close]")) closeModal(m.id);
  }));
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") document.querySelectorAll(".modal:not(#settings)").forEach(m => closeModal(m.id));
  });
}
