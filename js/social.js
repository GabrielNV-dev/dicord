// Perfil (foto, recado, preferências) e presença (online / visto por último).
import { db } from "./firebase.js";
import { doc, onSnapshot, updateDoc, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $, avatar, toast, hhmm, dayLabel, openModal, closeModal } from "./utils.js";
import { state } from "./state.js";
import { prefs } from "./notify.js";
import { squarePhoto } from "./media.js";

const BEAT = 45000, ONLINE_MS = 110000;
let timer = null, unsubMe = null, draftPhoto = "";

const mine = () => doc(db, "users", state.me.uid);
const beat = (online = true) => state.me
  ? updateDoc(mine(), { online, lastSeen: serverTimestamp() }).catch(console.warn)
  : Promise.resolve();

export const isOnline = u => !!u?.online && !!u.lastSeen && Date.now() - u.lastSeen.toMillis() < ONLINE_MS;

export function presenceText(u) {
  if (isOnline(u)) return "online";
  if (!u?.lastSeen) return "offline";
  const d = u.lastSeen.toDate();
  return `visto ${dayLabel(d).toLowerCase()} às ${hhmm(d)}`;
}

function paintMe() {
  const me = state.me;
  avatar($("me-av"), me.username, me.photo);
}

export function startSocial() {
  unsubMe = onSnapshot(mine(), s => {
    const d = s.data();
    if (!d || !state.me) return;
    Object.assign(state.me, { photo: d.photo || "", about: d.about || "", receipts: d.receipts !== false });
    paintMe();
  });
  beat();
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
    $("pf-sound").checked = prefs.sound;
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
    prefs.sound = $("pf-sound").checked;
    prefs.notify = $("pf-notify").checked;
    try {
      await updateDoc(mine(), { photo: draftPhoto, about: $("pf-about").value.trim(), receipts: $("pf-receipts").checked });
      closeModal("profile");
      toast("Perfil salvo ✨", 2500);
    } catch (e) { console.warn(e); toast("Não foi possível salvar o perfil."); }
  };

  // fechar janelas: botão, clique fora ou Esc
  document.querySelectorAll(".modal:not(#settings)").forEach(m => m.addEventListener("click", e => {
    if (e.target === m || e.target.closest("[data-close]")) m.classList.add("hidden");
  }));
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") document.querySelectorAll(".modal:not(#settings)").forEach(m => m.classList.add("hidden"));
  });
}
