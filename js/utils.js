export const $ = id => document.getElementById(id);

const colors = ["#5fd0b8", "#f2b66d", "#9bb8ff", "#e59bd6", "#b5d97a", "#ff9d8a"];
const colorOf = s => colors[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % colors.length];

export const avatar = (el, name) => {
  el.textContent = name[0].toUpperCase();
  el.style.background = colorOf(name);
};

export function empty(text) {
  const d = document.createElement("div");
  d.className = "empty";
  d.textContent = text;
  return d;
}

export function btn(text, cls, fn) {
  const b = document.createElement("button");
  b.textContent = text;
  if (cls) b.className = cls;
  b.onclick = e => { e.stopPropagation(); fn(); };
  return b;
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
  setTimeout(() => t.remove(), ms);
}
