export const $ = id => document.getElementById(id);

const colors = ["#5fd0b8", "#f2b66d", "#9bb8ff", "#e59bd6", "#b5d97a", "#ff9d8a"];
const colorOf = s => colors[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % colors.length];

// só aceitamos mídia embutida (data:), nunca endereços vindos de outra pessoa
export const safeImage = v => typeof v === "string" && /^data:image\/(jpeg|png|webp|gif);base64,/.test(v);
export const safeAudio = v => typeof v === "string" && /^data:audio\/[\w.+-]+(;\s*codecs=[\w."',-]+)?;base64,/.test(v);

export const avatar = (el, name, photo) => {
  const img = safeImage(photo);
  el.textContent = img ? "" : name[0].toUpperCase();
  el.style.background = img ? `center / cover url("${photo.replace(/["\\\n]/g, "")}")` : colorOf(name);
};

export function empty(text) {
  const d = document.createElement("div");
  d.className = "empty";
  d.textContent = text;
  return d;
}

export function btn(text, cls, fn) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = text;
  if (cls) b.className = cls;
  b.onclick = e => { e.stopPropagation(); fn(b); };
  return b;
}

// primeiro toque pede confirmação
export function confirmTap(b, fn) {
  if (b.dataset.sure) { delete b.dataset.sure; return fn(); }
  const label = b.textContent;
  b.dataset.sure = "1";
  b.textContent = "Confirmar?";
  b.classList.add("sure");
  setTimeout(() => { delete b.dataset.sure; b.textContent = label; b.classList.remove("sure"); }, 3000);
}

const PATHS = {
  chat: '<path d="M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5z"/>',
  dots: '<path d="M12 5h.01M12 12h.01M12 19h.01"/>',
  pin: '<path d="M12 17v5M8 3h8l-1 6 3 4v2H6v-2l3-4z"/>'
};
export function icon(name, label, cls = "icon") {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  b.title = label;
  b.setAttribute("aria-label", label);
  b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + PATHS[name] + "</svg>";
  return b;
}

export const hhmm = d => d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

export function dayLabel(d) {
  const today = new Date(), y = new Date();
  y.setDate(y.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Hoje";
  if (d.toDateString() === y.toDateString()) return "Ontem";
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });
}

export const clock = s => Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");

export function openModal(id) {
  $(id).classList.remove("hidden", "closing");
  $(id).querySelector("[data-close]")?.focus();
}
// fecha com animação de saída
export function closeModal(id) {
  const m = $(id);
  if (m.classList.contains("hidden")) return;
  m.classList.add("closing");
  setTimeout(() => {
    if (!m.classList.contains("closing")) return;
    m.classList.remove("closing");
    m.classList.add("hidden");
  }, 180);
}

export function toast(msg, ms = 4000) {
  let box = $("toasts");
  if (!box) {
    box = document.createElement("div");
    box.id = "toasts";
    document.body.append(box);
  }
  const t = document.createElement("div");
  t.className = "toast";
  t.setAttribute("role", "status");
  t.textContent = msg;
  box.append(t);
  setTimeout(() => t.classList.add("out"), ms - 250);
  setTimeout(() => t.remove(), ms);
}
