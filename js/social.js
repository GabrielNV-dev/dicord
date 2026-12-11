// Perfil (foto, recado, preferências) e presença (online / visto por último).
import { db } from "./firebase.js";
import { doc, onSnapshot, updateDoc, setDoc, deleteDoc, deleteField, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $, avatar, toast, hhmm, dayLabel, openModal, closeModal } from "./utils.js";
import { state } from "./state.js";
import { prefs } from "./notify.js";
import { avatarUpload, bannerImage } from "./media.js";
import { FONTS, NAME_FX, fontOf, fxOf, nameColorOf, loadFont } from "./profile-style.js";
import { systemReduced, forced, setForced } from "./motion.js";
import { AV_ANIMS, BG_ANIMS, BN_ANIMS, ENTERS, PARTICLES, avAnimOf, bgAnimOf, bnAnimOf, enterOf, particlesOf, applyAnim, replayEnter } from "./profile-anim.js";
import { BANNER_COLORS, bannerOf, accentOf, renderCard, bannerImgOf, rememberBanner, avatarGifOf, rememberAvatar, paintAvatarGif, normalizeLink, medal, openBadges, FRAMES, CSTYLES, frameOf, cstyleOf, applyLook, LOOK_KEYS, cleanLook, hasStyle2 } from "./profile-card.js";
import { evaluate, badgeById } from "./badges.js";
import { ctxOf } from "./stats.js";
import { soundPrefs, sfx, startLoop, stopLoop, isLooping } from "./sound.js";

const BEAT = 45000, ONLINE_MS = 110000;
const STATUS = { online: "Disponível", idle: "Ausente", dnd: "Não perturbe", invisible: "Invisível" };
const ACCENTS = ["#8b6cff", "#5865f2", "#3ee6a8", "#f2b66d", "#ff5d73", "#e59bd6", "#5fd0b8", "#9bb8ff"];
export const dotKind = s => s === "invisible" ? "off" : (s || "online");
let timer = null, unsubMe = null;
// rascunho do editor: img = imagem/GIF do banner ("" = sem imagem); imgChanged = precisa gravar
let draft = { photo: "", banner: "#5865f2", accent: "#8b6cff", img: "", imgChanged: false, showcase: [], frame: "none", cardStyle: "default",
  avatarGif: "", avatarChanged: false, nameFont: "default", bodyFont: "default", nameFx: "none", nameColor: "",
  avAnim: "none", bgAnim: "none", bnAnim: "none", enter: "none", particles: "none",
  looks: [null, null], active: 0 };   // looks = os dois estilos; os campos acima são sempre o estilo aberto agora
let refreshSwatches = [];

// troca qual estilo está sendo editado (guarda o atual antes)
const lookOfDraft = () => Object.fromEntries(LOOK_KEYS.map(k => [k, draft[k]]));
function editStyle(i) {
  draft.looks[draft.active] = lookOfDraft();
  if (!draft.looks[i]) {                         // criando o estilo 2: começa como cópia do 1
    draft.looks[i] = { ...draft.looks[0] };
    toast("Estilo 2 criado a partir do estilo 1. Mude o que quiser!", 3000);
  }
  draft.active = i;
  Object.assign(draft, draft.looks[i]);
  paintPreview();
  replayEnter($("pf-preview"), draft.enter);
}
function removeStyle2() {
  draft.looks[draft.active] = lookOfDraft();
  draft.looks[1] = null;
  draft.active = 0;
  Object.assign(draft, draft.looks[0]);
  paintPreview();
}
function paintStyleBar() {
  const box = $("pf-styles"), has2 = !!draft.looks[1];
  const tab = (label, i) => {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = label; b.className = draft.active === i ? "on" : "";
    b.setAttribute("role", "tab"); b.setAttribute("aria-selected", String(draft.active === i));
    b.onclick = () => { if (draft.active !== i) editStyle(i); };
    return b;
  };
  box.replaceChildren(tab("Estilo 1", 0), tab(has2 ? "Estilo 2" : "+ Criar estilo 2", 1));
  $("pf-style-del").classList.toggle("hidden", !has2);
}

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
  if (me.hasAvatarGif) avatarGifOf(me.uid, me).then(img => { if (state.me === me && img) paintAvatarGif($("me-av"), img); });
  const s = me.status || "online";
  $("me-status").textContent = me.statusText || STATUS[s];
  $("me-dot").dataset.kind = dotKind(s);
  paintPop();
}

// cartão que abre ao clicar no avatar (como no Discord)
let popFresh = false;      // a animação de entrada só toca quando o cartão abre
function paintPop() {
  if (!popOpen()) return;
  const me = state.me, s = me.status || "online";
  renderCard($("mp-card"), { uid: me.uid, name: me.username, user: me, kind: dotKind(s), sub: me.statusText || "", since: me.since, enter: popFresh });
  popFresh = false;
  $("mp-sdot").dataset.kind = dotKind(s);
  $("mp-slabel").textContent = STATUS[s];
}
const popOpen = () => !$("me-pop").classList.contains("hidden");
function closePop() { $("me-pop").classList.add("hidden"); $("mp-sub").classList.add("hidden"); $("mp-status").classList.remove("open"); }
async function pickStatus(status) {
  closePop();
  try {
    await updateDoc(mine(), { status });
    state.me.status = status;
    paintMe();
    beat();
    sfx("success");
  } catch (e) { console.warn(e); toast("Não foi possível trocar o status."); }
}

const val = id => $(id).value.trim();
function draftUser() {
  return { photo: draft.photo, banner: draft.banner, accent: draft.accent, about: val("pf-about"), statusText: val("pf-text"),
    pronouns: val("pf-pron"), location: val("pf-loc"), link: normalizeLink(val("pf-link")), interests: val("pf-int"),
    showcase: draft.showcase, hasBannerImg: !!draft.img, frame: draft.frame, cardStyle: draft.cardStyle,
    nameFont: draft.nameFont, bodyFont: draft.bodyFont, nameFx: draft.nameFx, nameColor: draft.nameColor,
    avAnim: draft.avAnim, bgAnim: draft.bgAnim, bnAnim: draft.bnAnim, enter: draft.enter, particles: draft.particles };
}
function paintPreview() {
  const me = state.me, status = $("pf-status").value, u = draftUser();
  renderCard($("pf-preview"), { uid: me.uid, name: me.username, user: u, kind: dotKind(status), sub: u.statusText || STATUS[status],
    since: me.since, stats: { s: me.stats || {}, rating: me.rating }, bannerImg: draft.img, avatarGif: draft.avatarGif, noSwitch: true });
  $("pf-count").textContent = $("pf-about").value.length + "/190";
  $("pf-bn-clear").classList.toggle("hidden", !draft.img);
  refreshSwatches.forEach(f => f());
  paintStyleBar();
  paintLookPickers();
  paintTextPickers();
  paintAnimPickers();
  paintShowcasePicker();
  $("pf-gif-clear").classList.toggle("hidden", !draft.avatarGif);
  $("pf-motion-warn").classList.toggle("hidden", !(systemReduced() && !forced()));
  $("pf-nc-clear").classList.toggle("hidden", !draft.nameColor);
}

// animações do perfil (cada botão mostra a animação rodando, quando dá)
function paintAnimPickers() {
  const make = (box, list, key, demo) => {
    if (!box.children.length) {
      for (const o of list) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "opt-tile"; b.dataset.id = o.id;
        b.setAttribute("role", "radio"); b.setAttribute("aria-label", o.name);
        b.append(demo(o), Object.assign(document.createElement("span"), { textContent: o.name }));
        b.onclick = () => { draft[key] = o.id; paintPreview(); if (key === "enter") replayEnter($("pf-preview"), o.id); };
        box.append(b);
      }
    }
    for (const b of box.children) b.setAttribute("aria-checked", String(b.dataset.id === draft[key]));
  };
  const emoji = o => { const d = document.createElement("span"); d.className = "anim-demo"; d.textContent = o.name.split(" ")[0].length <= 3 && o.id !== "none" ? o.name.split(" ")[0] : "∅"; return d; };
  make($("pf-avanim"), AV_ANIMS, "avAnim", o => {
    const d = document.createElement("span"), w = document.createElement("span"), a = document.createElement("span");
    d.className = "anim-demo fx-frame"; w.className = "pcard-av av-wrap"; a.className = "avatar";
    d.style.setProperty("--acc", draft.accent);
    a.style.background = "linear-gradient(135deg,#7c5cff,#ff8a5c)";
    if (o.id !== "none") d.dataset.av = o.id;
    w.append(a); d.append(w);
    return d;
  });
  make($("pf-bgfx"), BG_ANIMS, "bgAnim", o => {
    const d = document.createElement("span");
    d.className = "anim-demo fx-frame";
    d.style.setProperty("--acc", draft.accent);
    applyAnim(d, { bgAnim: o.id }, { live: false });
    return d;
  });
  make($("pf-bnanim"), BN_ANIMS, "bnAnim", o => {
    const d = document.createElement("span"), b = document.createElement("span");
    d.className = "anim-demo bn fx-frame"; b.className = "pcard-banner has-img";
    b.style.cssText = "position:absolute;inset:0;height:100%;background:linear-gradient(90deg,#f66,#66f,#3dd,#f66) center/300% 100%";
    if (o.id !== "none") d.dataset.bn = o.id;
    d.append(b);
    return d;
  });
  make($("pf-enter"), ENTERS, "enter", emoji);
  make($("pf-particles"), PARTICLES, "particles", emoji);
}

// fonte do nome, efeito do nome e fonte do texto (cada botão já mostra o resultado)
function paintTextPickers() {
  const make = (box, list, key, demo) => {
    if (!box.children.length) {
      for (const o of list) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "opt-tile"; b.dataset.id = o.id;
        b.setAttribute("role", "radio"); b.setAttribute("aria-label", o.name);
        b.append(demo(o), Object.assign(document.createElement("span"), { textContent: o.name }));
        b.onclick = () => { draft[key] = o.id; paintPreview(); };
        box.append(b);
      }
    }
    for (const b of box.children) b.setAttribute("aria-checked", String(b.dataset.id === draft[key]));
  };
  const fontDemo = o => {
    loadFont(o.id);
    const d = document.createElement("span");
    d.className = "font-demo";
    d.textContent = "Aa Papo";
    if (o.family) d.style.fontFamily = o.family;
    return d;
  };
  make($("pf-nfonts"), FONTS, "nameFont", fontDemo);
  make($("pf-bfonts"), FONTS, "bodyFont", fontDemo);
  make($("pf-nfx"), NAME_FX, "nameFx", o => {
    const d = document.createElement("span"), n = document.createElement("span");
    d.className = "font-demo fx fx-frame";
    n.className = "pcard-name";             // pega o mesmo efeito do nome no cartão
    n.textContent = "Nome";
    d.append(n);
    d.style.setProperty("--acc", draft.accent);
    if (o.id !== "none") d.dataset.nfx = o.id;
    return d;
  });
}

// escolha da borda e do estilo do cartão (cada botão já mostra o efeito)
function paintLookPickers() {
  const make = (box, list, key, demo) => {
    if (!box.children.length) {
      for (const o of list) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "opt-tile"; b.dataset.id = o.id;
        b.setAttribute("role", "radio"); b.setAttribute("aria-label", o.name);
        b.append(demo(o), Object.assign(document.createElement("span"), { textContent: o.name }));
        b.onclick = () => { draft[key] = o.id; paintPreview(); };
        box.append(b);
      }
    }
    for (const b of box.children) b.setAttribute("aria-checked", String(b.dataset.id === draft[key]));
  };
  make($("pf-frames"), FRAMES, "frame", o => {
    const d = document.createElement("span");
    d.className = "opt-demo" + (o.id === "none" ? " none" : "");
    if (o.id === "none") d.textContent = "∅";
    else applyLook(d, { frame: o.id });
    return d;
  });
  make($("pf-cstyles"), CSTYLES, "cardStyle", o => {
    const d = document.createElement("span");
    d.className = "opt-demo cs";
    d.style.setProperty("--acc", draft.accent);
    d.append(document.createElement("i"), document.createElement("i"));
    applyLook(d, { cardStyle: o.id });
    return d;
  });
  // a cor de destaque muda o visual das miniaturas de estilo
  for (const d of $("pf-cstyles").querySelectorAll(".opt-demo")) d.style.setProperty("--acc", draft.accent);
}

// bolinhas de cor + seletor livre
function swatches(box, colors, get, set, label) {
  box.replaceChildren();
  const btns = colors.map(c => {
    const b = document.createElement("button");
    b.type = "button"; b.dataset.c = c; b.style.background = c;
    b.setAttribute("role", "radio"); b.setAttribute("aria-label", label + " " + c);
    b.onclick = () => { set(c); paintPreview(); };
    box.append(b);
    return b;
  });
  const free = document.createElement("input");
  free.type = "color"; free.className = "swatch-free"; free.title = "Escolher outra cor"; free.setAttribute("aria-label", "Outra cor");
  free.oninput = () => { set(free.value); paintPreview(); };
  box.append(free);
  refreshSwatches.push(() => {
    btns.forEach(b => b.setAttribute("aria-checked", String(b.dataset.c.toLowerCase() === get().toLowerCase())));
    free.value = get();
    free.classList.toggle("on", !colors.some(c => c.toLowerCase() === get().toLowerCase()));
  });
}

// escolha das (até 3) insígnias em destaque
function paintShowcasePicker() {
  const me = state.me, box = $("pf-showcase");
  const list = evaluate(ctxOf(me, me.since, { s: me.stats, rating: me.rating }, me.uid)).filter(x => x.done);
  box.replaceChildren();
  if (!list.length) { const p = document.createElement("small"); p.className = "hint"; p.textContent = "Converse, jogue e participe para desbloquear insígnias."; box.append(p); return; }
  for (const x of list) {
    const on = draft.showcase.includes(x.b.id);
    const b = document.createElement("button");
    b.type = "button"; b.className = "sc-chip" + (on ? " on" : "");
    b.setAttribute("aria-pressed", String(on));
    b.append(medal(x.b, { size: "sm" }), document.createTextNode(" " + x.b.name));
    b.onclick = () => {
      if (on) draft.showcase = draft.showcase.filter(i => i !== x.b.id);
      else if (draft.showcase.length >= 3) return toast("Você pode destacar até 3 insígnias.", 2500);
      else draft.showcase = [...draft.showcase, x.b.id];
      paintPreview();
    };
    box.append(b);
  }
}

export function startSocial() {
  let first = true;
  unsubMe = onSnapshot(mine(), s => {
    const d = s.data();
    if (!d || !state.me) return;
    Object.assign(state.me, {
      photo: d.photo || "", about: d.about || "", banner: bannerOf(d.banner), accent: accentOf(d.accent), statusText: d.statusText || "",
      frame: frameOf(d.frame), cardStyle: cstyleOf(d.cardStyle),
      pronouns: d.pronouns || "", location: d.location || "", link: d.link || "", interests: d.interests || "",
      showcase: Array.isArray(d.showcase) ? d.showcase.filter(id => badgeById(id)).slice(0, 3) : [],
      hasBannerImg: !!d.hasBannerImg, bannerAt: d.bannerAt || 0,
      hasAvatarGif: !!d.hasAvatarGif, avatarAt: d.avatarAt || 0,
      nameFont: fontOf(d.nameFont), bodyFont: fontOf(d.bodyFont), nameFx: fxOf(d.nameFx), nameColor: nameColorOf(d.nameColor),
      avAnim: avAnimOf(d.avAnim), bgAnim: bgAnimOf(d.bgAnim), bnAnim: bnAnimOf(d.bnAnim), enter: enterOf(d.enter), particles: particlesOf(d.particles),
      style2: hasStyle2(d) ? cleanLook(d.style2) : null,
      profileLoaded: true,
      since: d.createdAt?.toDate?.() || null, receipts: d.receipts !== false, status: STATUS[d.status] ? d.status : "online"
    });
    paintMe();
    document.dispatchEvent(new Event("profilechange"));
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

  swatches($("pf-banners"), BANNER_COLORS, () => draft.banner, c => { draft.banner = c; }, "Cor do banner");
  swatches($("pf-accents"), ACCENTS, () => draft.accent, c => { draft.accent = c; }, "Cor de destaque");
  ["pf-status", "pf-text", "pf-about", "pf-pron", "pf-loc", "pf-link", "pf-int"].forEach(id => $(id).addEventListener("input", paintPreview));

  // clicar no avatar abre o cartão
  $("open-profile").onclick = e => { e.stopPropagation(); if (popOpen()) closePop(); else { popFresh = true; $("me-pop").classList.remove("hidden"); paintPop(); } };
  $("mp-status").onclick = e => { e.stopPropagation(); const h = $("mp-sub").classList.toggle("hidden"); $("mp-status").classList.toggle("open", !h); };
  $("mp-sub").querySelectorAll("[data-s]").forEach(b => b.onclick = e => { e.stopPropagation(); pickStatus(b.dataset.s); });
  $("mp-copy").onclick = async () => {
    closePop();
    try { await navigator.clipboard.writeText(state.me.uid); toast("ID copiado.", 2000); }
    catch (e) { toast("Não foi possível copiar o ID."); }
  };
  $("mp-badges").onclick = () => { closePop(); openBadges({ uid: state.me.uid, name: state.me.username, user: state.me, since: state.me.since }); };
  $("mp-edit").onclick = async () => {
    closePop();
    const me = state.me;
    draft = { photo: me.photo || "", banner: bannerOf(me.banner), accent: accentOf(me.accent), img: "", imgChanged: false, showcase: [...(me.showcase || [])],
      frame: frameOf(me.frame), cardStyle: cstyleOf(me.cardStyle),
      avatarGif: "", avatarChanged: false, nameFont: fontOf(me.nameFont), bodyFont: fontOf(me.bodyFont), nameFx: fxOf(me.nameFx), nameColor: nameColorOf(me.nameColor),
      avAnim: avAnimOf(me.avAnim), bgAnim: bgAnimOf(me.bgAnim), bnAnim: bnAnimOf(me.bnAnim), enter: enterOf(me.enter), particles: particlesOf(me.particles), looks: [null, null], active: 0 };
    draft.looks = [lookOfDraft(), me.style2 ? cleanLook(me.style2) : null];
    $("pf-about").value = me.about || "";
    $("pf-text").value = me.statusText || "";
    $("pf-pron").value = me.pronouns || "";
    $("pf-loc").value = me.location || "";
    $("pf-link").value = me.link || "";
    $("pf-int").value = me.interests || "";
    $("pf-status").value = me.status || "online";
    $("pf-notify").checked = prefs.notify && window.Notification?.permission === "granted";
    $("pf-receipts").checked = me.receipts !== false;
    paintPreview();
    openModal("profile");
    if (me.hasBannerImg) { const img = await bannerImgOf(me.uid, me); if (!draft.imgChanged) { draft.img = img; paintPreview(); } }
    if (me.hasAvatarGif) { const g = await avatarGifOf(me.uid, me); if (!draft.avatarChanged) { draft.avatarGif = g; paintPreview(); } }
  };
  document.addEventListener("click", e => { if (popOpen() && !e.target.closest("#me-pop")) closePop(); });
  $("pf-pick").onclick = () => $("pf-file").click();
  $("pf-remove").onclick = () => { draft.photo = ""; if (draft.avatarGif || state.me.hasAvatarGif) { draft.avatarGif = ""; draft.avatarChanged = true; } paintPreview(); };
  $("pf-gif-clear").onclick = () => { draft.avatarGif = ""; draft.avatarChanged = true; paintPreview(); };
  $("pf-motion-on").onclick = () => { setForced(true); toast("Animações ligadas. Reabra o cartão para ver as partículas.", 3500); paintPreview(); };
  $("pf-replay").onclick = () => replayEnter($("pf-preview"), draft.enter);
  $("pf-nc-clear").onclick = () => { draft.nameColor = ""; paintPreview(); };
  $("pf-style-del").onclick = removeStyle2;
  swatches($("pf-ncolors"), ACCENTS, () => draft.nameColor, c => { draft.nameColor = c; }, "Cor do nome");
  $("pf-file").onchange = async e => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    try {
      const r = await avatarUpload(f);
      draft.photo = r.photo; draft.avatarGif = r.gif; draft.avatarChanged = true;
      paintPreview();
      if (r.gif) toast("GIF carregado: ele anima no seu cartão e perfil. Nas listas aparece o 1º quadro.", 4500);
    } catch (err) {
      toast(err.message === "gif-grande" ? "Esse GIF é grande demais (máx. ~500 KB). Reduza em ezgif.com e tente de novo." : "Não foi possível ler essa imagem.", 5000);
    }
  };
  $("pf-bn-pick").onclick = () => $("pf-bn-file").click();
  $("pf-bn-clear").onclick = () => { draft.img = ""; draft.imgChanged = true; paintPreview(); };
  $("pf-bn-file").onchange = async e => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    try { draft.img = await bannerImage(f); draft.imgChanged = true; paintPreview(); }
    catch (err) {
      toast(err.message === "gif-grande" ? "Esse GIF é grande demais (máx. ~500 KB). Reduza em ezgif.com e tente de novo." : "Não foi possível ler essa imagem.", 5000);
    }
  };
  $("pf-notify").onchange = async e => {
    if (!e.target.checked) return;
    const p = window.Notification ? await Notification.requestPermission() : "denied";
    if (p !== "granted") { e.target.checked = false; toast("O navegador não liberou as notificações."); }
  };
  $("pf-save").onclick = async () => {
    prefs.notify = $("pf-notify").checked;
    const save = $("pf-save");
    save.disabled = true;
    try {
      const status = $("pf-status").value, me = state.me;
      draft.looks[draft.active] = lookOfDraft();
      const look1 = cleanLook(draft.looks[0]);     // estilo 1 nos campos de sempre (quem tem app antigo vê esse)
      const data = {
        photo: draft.photo, ...look1,
        style2: draft.looks[1] ? cleanLook(draft.looks[1]) : deleteField(),
        about: val("pf-about").slice(0, 190), statusText: val("pf-text").slice(0, 60),
        pronouns: val("pf-pron").slice(0, 20), location: val("pf-loc").slice(0, 30),
        link: normalizeLink(val("pf-link")), interests: val("pf-int").slice(0, 120),
        showcase: draft.showcase.slice(0, 3), receipts: $("pf-receipts").checked, status
      };
      if (val("pf-link") && !data.link) { toast("Esse link não parece válido."); return; }
      if (draft.imgChanged) {
        const at = Date.now(), banner = doc(db, "users", me.uid, "media", "banner");
        if (draft.img) await setDoc(banner, { img: draft.img, at }); else await deleteDoc(banner).catch(() => {});
        Object.assign(data, { hasBannerImg: !!draft.img, bannerAt: at });
        rememberBanner(me.uid, at, draft.img);
      }
      if (draft.avatarChanged) {
        const at = Date.now(), av = doc(db, "users", me.uid, "media", "avatar");
        if (draft.avatarGif) await setDoc(av, { img: draft.avatarGif, at }); else await deleteDoc(av).catch(() => {});
        Object.assign(data, { hasAvatarGif: !!draft.avatarGif, avatarAt: at });
        rememberAvatar(me.uid, at, draft.avatarGif);
      }
      await updateDoc(mine(), data);
      state.me.status = status;
      beat();
      sfx("success");
      closeModal("profile");
      toast("Perfil salvo ✨", 2500);
    } catch (e) { console.warn(e); toast("Não foi possível salvar o perfil. Publique as regras novas do Firestore (firestore.rules)."); }
    finally { save.disabled = false; }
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
    if (e.key !== "Escape") return;
    closePop();
    document.querySelectorAll(".modal:not(#settings)").forEach(m => closeModal(m.id));
  });
}
