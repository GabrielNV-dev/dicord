// Cartão de perfil (usado no menu do avatar e na prévia do editor) e a janela com todas as
// insígnias. O perfil aberto de uma pessoa fica em profile-view.js.
import { db } from "./firebase.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $, avatar, safeImage, openModal } from "./utils.js";
import { state } from "./state.js";
import { CATS, TIERS, evaluate, bestOf, badgeById, pinOwner, isOwner, ownerTag } from "./badges.js";
import { loadStats, ctxOf } from "./stats.js";
import { mountFx, FX_FRAMES } from "./frames-fx.js";
import { applyTextStyle } from "./profile-style.js";
import { applyAnim, avAnimOf, bgAnimOf, bnAnimOf, enterOf, particlesOf } from "./profile-anim.js";
import { fontOf, fxOf, nameColorOf } from "./profile-style.js";

export const BANNER_COLORS = ["#5865f2", "#3ba55d", "#eb459e", "#f0b232", "#ed4245", "#1abc9c", "#9b59b6", "#80848e"];
const HEX = /^#[0-9a-f]{6}$/i;
export const colorOr = (c, fallback) => HEX.test(c || "") ? c : fallback;
export const bannerOf = c => colorOr(c, BANNER_COLORS[0]);
export const accentOf = c => colorOr(c, "#8b6cff");

/* ---------- bordas elementais e estilos de cartão ---------- */
export const FRAMES = [
  { id: "none", name: "Sem borda" }, { id: "fire", name: "🔥 Fogo" }, { id: "blueflame", name: "🔵 Fogo azul" },
  { id: "soulfire", name: "👻 Fogo fantasma" }, { id: "lava", name: "🌋 Lava" }, { id: "water", name: "💧 Água" },
  { id: "storm", name: "⛈️ Tempestade" }, { id: "wind", name: "🌪️ Vento" }, { id: "earth", name: "🌿 Terra" },
  { id: "lightning", name: "⚡ Raio" }, { id: "ice", name: "❄️ Gelo" }, { id: "shadow", name: "🌑 Sombra" },
  { id: "sakura", name: "🌸 Sakura" }, { id: "galaxy", name: "🌌 Galáxia" }, { id: "matrix", name: "💚 Matrix" },
  { id: "acid", name: "☣️ Ácido" }, { id: "blood", name: "🩸 Sangue" }, { id: "rainbow", name: "🌈 RGB" },
  { id: "gold", name: "👑 Ouro" }, { id: "glitch", name: "📺 Glitch" }, { id: "aura", name: "✨ Aura" }
];
export const CSTYLES = [
  { id: "default", name: "Padrão" }, { id: "glass", name: "Vidro" }, { id: "neon", name: "Neon" },
  { id: "gradient", name: "Degradê" }, { id: "terminal", name: "Terminal" }, { id: "royal", name: "Real" },
  { id: "sunset", name: "🌅 Pôr do sol" }, { id: "ocean", name: "🌊 Oceano" }, { id: "forest", name: "🌲 Floresta" },
  { id: "candy", name: "🍬 Algodão-doce" }, { id: "midnight", name: "🌌 Meia-noite" }
];
export const frameOf = v => FRAMES.some(f => f.id === v) ? v : "none";
export const cstyleOf = v => CSTYLES.some(c => c.id === v) ? v : "default";

/* ---------- dois estilos de perfil ----------
   O estilo 1 fica nos campos de sempre do usuário; o estilo 2 fica em user.style2.
   Só o visual muda entre eles (cores, borda, fontes, animações); foto, imagem do banner
   e textos são os mesmos. Tudo passa pelas listas fixas antes de ser usado. */
export const LOOK_KEYS = ["banner", "accent", "frame", "cardStyle", "nameFont", "bodyFont", "nameFx", "nameColor",
  "avAnim", "bgAnim", "bnAnim", "enter", "particles"];
export const cleanLook = (l = {}) => ({
  banner: bannerOf(l.banner), accent: accentOf(l.accent), frame: frameOf(l.frame), cardStyle: cstyleOf(l.cardStyle),
  nameFont: fontOf(l.nameFont), bodyFont: fontOf(l.bodyFont), nameFx: fxOf(l.nameFx), nameColor: nameColorOf(l.nameColor),
  avAnim: avAnimOf(l.avAnim), bgAnim: bgAnimOf(l.bgAnim), bnAnim: bnAnimOf(l.bnAnim), enter: enterOf(l.enter), particles: particlesOf(l.particles)
});
export const hasStyle2 = u => !!u?.style2 && typeof u.style2 === "object" && !Array.isArray(u.style2);
/** O usuário visto com o estilo n (0 = principal, 1 = segundo). */
export const withStyle = (u, n) => n === 1 && hasStyle2(u) ? { ...u, ...cleanLook(u.style2) } : u;

/** Botõezinhos "Estilo 1 · Estilo 2" para quem está vendo o perfil. */
export function styleSwitch(active, onPick) {
  const box = el("div", "style-switch");
  box.setAttribute("role", "tablist");
  box.setAttribute("aria-label", "Estilo do perfil");
  ["Estilo 1", "Estilo 2"].forEach((label, i) => {
    const b = el("button", i === active ? "on" : "", label);
    b.type = "button";
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(i === active));
    b.onclick = e => { e.stopPropagation(); if (i !== active) onPick(i); };
    box.append(b);
  });
  return box;
}

/** Aplica borda + estilo num elemento. live = com efeitos animados (canvas);
 *  outside = o efeito também sai para fora da borda (janela de perfil). */
export function applyLook(node, { frame, cardStyle, accent } = {}, { live = false, outside = false, enter = false } = {}) {
  const f = frameOf(frame), c = cstyleOf(cardStyle), acc = accentOf(accent);
  node.classList.add("fx-frame");
  applyTextStyle(node, arguments[1]);          // fontes, efeito e cor do nome
  applyAnim(node, arguments[1], { live, enter }); // animações: entrada, avatar, fundo, banner, partículas
  node.dataset.frame = f;
  node.dataset.cs = c;
  const cur = node._fx;
  if (!live || f === "none" || !FX_FRAMES.includes(f)) { cur?.destroy(); return node; }
  if (cur && cur.frame === f && cur.outside === outside) {
    cur.setAccent(acc);
    if (!cur.canvas.isConnected) cur.host.append(cur.canvas);
    return node;
  }
  cur?.destroy();
  mountFx(node, f, { outside, accent: acc });
  return node;
}

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };

/* ---------- banner em imagem (lido sob demanda) ---------- */
const bannerCache = new Map();   // "uid:versão" -> data URL | ""
export async function bannerImgOf(uid, user) {
  if (!user?.hasBannerImg) return "";
  const key = uid + ":" + (user.bannerAt || 0);
  if (bannerCache.has(key)) return bannerCache.get(key);
  let img = "";
  try { const s = await getDoc(doc(db, "users", uid, "media", "banner")); img = s.data()?.img || ""; }
  catch (e) { console.warn("Banner:", e); }
  img = safeImage(img) ? img : "";
  bannerCache.set(key, img);
  return img;
}
export const rememberBanner = (uid, at, img) => bannerCache.set(uid + ":" + at, img);

/* ---------- foto em GIF (lida sob demanda, igual ao banner) ---------- */
const avatarCache = new Map();   // "uid:versão" -> data URL | ""
export async function avatarGifOf(uid, user) {
  if (!user?.hasAvatarGif) return "";
  const key = uid + ":" + (user.avatarAt || 0);
  if (avatarCache.has(key)) return avatarCache.get(key);
  let img = "";
  try { const s = await getDoc(doc(db, "users", uid, "media", "avatar")); img = s.data()?.img || ""; }
  catch (e) { console.warn("Foto animada:", e); }
  img = /^data:image\/gif;base64,/.test(img) ? img : "";
  avatarCache.set(key, img);
  return img;
}
export const rememberAvatar = (uid, at, img) => avatarCache.set(uid + ":" + at, img);

// troca a foto estática pelo GIF (só aceita data:image/gif)
export function paintAvatarGif(node, img) {
  if (!node || !/^data:image\/gif;base64,/.test(img || "")) return;
  node.textContent = "";
  node.style.background = `center / cover no-repeat url("${img.replace(/["\\\n]/g, "")}")`;
  node.classList.add("is-gif");
}

export function paintBanner(node, user, img) {
  node.style.background = safeImage(img) ? `center / cover no-repeat url("${img.replace(/["\\\n]/g, "")}")` : bannerOf(user?.banner);
  node.classList.toggle("has-img", safeImage(img));
}

/* ---------- insígnia (medalhinha) ---------- */
export function medal(b, { size = "", locked = false } = {}) {
  const m = el("span", "medal " + b.tier + (size ? " " + size : "") + (locked ? " locked" : ""));
  m.style.setProperty("--tier", TIERS[b.tier].color);
  m.append(el("span", "medal-ico", b.icon));
  m.title = `${b.name} (${TIERS[b.tier].name}) — ${b.desc}`;
  m.setAttribute("role", "img");
  m.setAttribute("aria-label", `${b.name}, ${TIERS[b.tier].name}`);
  return m;
}

/* ---------- cartão ----------
   p = { uid, name, user, kind (bolinha), sub (texto abaixo do nome), stats?, bannerImg?, flat? }
   Se stats não vier, busca no banco. */
export function renderCard(card, p) {
  const raw = p.user || {};
  const two = hasStyle2(raw) && !p.noSwitch;
  if (!two) card._style = 0;
  const u = withStyle(raw, card._style || 0);
  const mine = p.uid === state.me?.uid;
  card.className = "pcard" + (p.flat ? " flat" : "");
  card.style.setProperty("--acc", accentOf(u.accent));
  card.replaceChildren();
  delete card.dataset.frame;
  delete card.dataset.enter;        // a entrada só toca quando p.enter pede (senão repetiria a cada redesenho)

  const banner = el("div", "pcard-banner");
  paintBanner(banner, u, p.bannerImg);
  if (p.bannerImg === undefined) bannerImgOf(p.uid, u).then(img => { if (card.isConnected && img) paintBanner(banner, u, img); });

  const body = el("div", "pcard-body");
  const wrap = el("span", "av-wrap pcard-av"), av = el("span", "avatar big"), dot = el("i", "dot");
  avatar(av, p.name, u.photo);
  if (p.avatarGif !== undefined) paintAvatarGif(av, p.avatarGif);
  else avatarGifOf(p.uid, u).then(img => { if (card.isConnected && img) paintAvatarGif(av, img); });
  dot.dataset.kind = p.kind || "off";
  wrap.append(av, dot);

  const name = el("b", "pcard-name", p.name);
  if (isOwner(p.uid)) name.append(" ", ownerTag());
  if (u.pronouns) name.append(" ", el("small", "pcard-pron", u.pronouns));
  const sub = el("span", "pcard-sub", p.sub || "");
  const badgeRow = el("div", "pcard-badges");
  body.append(wrap, name, sub, badgeRow);
  if (two) body.append(styleSwitch(card._style || 0, i => { card._style = i; renderCard(card, { ...p, enter: true }); }));

  body.append(el("p", "pcard-about", u.about || ""));

  const chips = [];
  if (u.location) chips.push(["📍", u.location]);
  const link = safeLink(u.link);
  if (link) { const a = el("a", "pcard-chip link", ""); a.append(el("span", "", "🔗"), document.createTextNode(" " + link.host)); a.href = link.href; a.target = "_blank"; a.rel = "noopener noreferrer nofollow"; chips.push(a); }
  const interests = String(u.interests || "").split(",").map(s => s.trim()).filter(Boolean).slice(0, 5);
  if (chips.length || interests.length) {
    const sec = el("div", "pcard-sec");
    const row = el("div", "pcard-chips");
    for (const c of chips) {
      if (c instanceof Node) row.append(c);
      else { const x = el("span", "pcard-chip"); x.append(el("span", "", c[0]), document.createTextNode(" " + c[1])); row.append(x); }
    }
    interests.forEach(t => row.append(el("span", "pcard-chip tag", t)));
    sec.append(el("h4", "", "Informações"), row);
    body.append(sec);
  }

  const since = u.createdAt?.toDate?.() || p.since;
  if (since) {
    const sec = el("div", "pcard-sec");
    sec.append(el("h4", "", "Membro desde"), el("p", "", since.toLocaleDateString("pt-BR", { day: "numeric", month: "long", year: "numeric" })));
    body.append(sec);
  }

  const all = el("button", "link pcard-all", "Ver todas as insígnias");
  all.type = "button";
  all.onclick = e => { e.stopPropagation(); openBadges({ uid: p.uid, name: p.name, user: u, since }); };
  body.append(all);
  card.append(banner, body);
  applyLook(card, u, { live: true, enter: !!p.enter });

  // insígnias: usa o que já sabemos (o meu) ou busca
  const paint = d => {
    if (!card.isConnected) return;
    const list = evaluate(ctxOf(u, since, d, p.uid));
    const chosen = (u.showcase || []).map(badgeById).filter(Boolean).map(b => list.find(x => x.b === b)).filter(x => x?.done);
    const show = (p.showcaseOverride ? p.showcaseOverride.map(badgeById).filter(Boolean).map(b => list.find(x => x.b === b)).filter(x => x?.done) : chosen);
    const top = pinOwner(list, (show.length ? show : bestOf(list)).slice(0, 3));
    badgeRow.replaceChildren(...top.map(x => medal(x.b)));
    badgeRow.classList.toggle("hidden", !top.length);
    all.textContent = `Ver todas as insígnias (${list.filter(x => x.done).length}/${list.length})`;
  };
  if (p.stats) paint(p.stats);
  else if (mine && state.me.stats) paint({ s: state.me.stats, rating: state.me.rating });
  else loadStats(p.uid).then(paint);
  return card;
}

export function safeLink(v) {
  if (!v) return null;
  try { const url = new URL(/^https?:\/\//i.test(v) ? v : "https://" + v); return /^https?:$/.test(url.protocol) ? { href: url.href, host: url.host.replace(/^www\./, "") } : null; }
  catch (e) { return null; }
}
export const normalizeLink = v => { v = (v || "").trim(); if (!v) return ""; const l = safeLink(v); return l ? l.href.slice(0, 100) : ""; };

/* ---------- janela de insígnias ---------- */
let badgeCtx = null, badgeCat = "all";

export async function openBadges({ uid, name, user, since }) {
  const mine = uid === state.me?.uid;
  badgeCtx = { uid, name, user, since, data: mine && state.me.stats ? { s: state.me.stats, rating: state.me.rating } : null };
  badgeCat = "all";
  paintBadges();
  openModal("badges");
  if (!badgeCtx.data || !mine) {
    const d = await loadStats(uid, true);
    if (badgeCtx?.uid === uid) { badgeCtx.data = d; paintBadges(); }
  }
}

export function paintBadges() {
  if (!badgeCtx) return;
  const { uid, name, user, since, data } = badgeCtx;
  const mine = uid === state.me?.uid;
  const list = evaluate(ctxOf(user, since, data || (mine ? { s: state.me.stats, rating: state.me.rating } : null), uid));
  const done = list.filter(x => x.done).length;
  $("bd-title").textContent = mine ? "Minhas insígnias" : `Insígnias de ${name}`;
  $("bd-count").textContent = `${done} de ${list.length} desbloqueadas`;
  $("bd-bar").style.width = Math.round(done / list.length * 100) + "%";

  const tabs = $("bd-tabs");
  tabs.replaceChildren();
  for (const c of [{ id: "all", name: "Todas" }, ...CATS.filter(c => list.some(x => x.b.cat === c.id))]) {
    const b = el("button", "bd-tab" + (badgeCat === c.id ? " on" : ""), c.name);
    b.type = "button";
    b.onclick = () => { badgeCat = c.id; paintBadges(); };
    tabs.append(b);
  }

  const grid = $("bd-grid");
  grid.replaceChildren();
  const shown = list.filter(x => badgeCat === "all" || x.b.cat === badgeCat)
    .sort((a, b) => (b.done - a.done) || (b.pct - a.pct));
  for (const x of shown) {
    const card = el("div", "bd-card " + (x.done ? "done" : "todo"));
    card.append(medal(x.b, { size: "lg", locked: !x.done }));
    const tx = el("div", "bd-tx");
    const head = el("b", "", x.b.name);
    head.append(el("em", "bd-tier " + x.b.tier, TIERS[x.b.tier].name));
    tx.append(head, el("small", "", x.b.desc));
    if (!x.done) {
      const bar = el("div", "bd-prog"), fill = el("i"); fill.style.width = x.pct + "%"; bar.append(fill);
      tx.append(bar, el("small", "bd-num", `${x.cur.toLocaleString("pt-BR")} / ${x.goal.toLocaleString("pt-BR")} ${x.b.unit || ""}`.trim()));
    } else tx.append(el("small", "bd-ok", "✔ Desbloqueada"));
    card.append(tx);
    grid.append(card);
  }
}
document.addEventListener("badgeschange", () => { if (badgeCtx?.uid === state.me?.uid && !$("badges")?.classList.contains("hidden")) { badgeCtx.data = { s: state.me.stats, rating: state.me.rating }; paintBadges(); } });
