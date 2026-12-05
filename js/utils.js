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
  $(id).classList.remove("hidden");
  $(id).querySelector("[data-close]")?.focus();
}
export const closeModal = id => $(id).classList.add("hidden");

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
