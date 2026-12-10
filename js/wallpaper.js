// Personalização: fundo das conversas (ou do site inteiro) e cor de destaque.
// Tudo fica neste aparelho (localStorage). O theme-init.js aplica antes da 1ª pintura.
import { $, toast } from "./utils.js";

const KEY = "papo-wall", CSS_KEY = "papo-wall-css", ACC_KEY = "papo-accent";
const root = document.documentElement;

const PRESETS = [
  { id: "none",   name: "Padrão",       css: "" },
  { id: "sunset", name: "Pôr do sol",   css: "linear-gradient(160deg,#ff7e5f,#feb47b 45%,#6a3093)" },
  { id: "ocean",  name: "Oceano",       css: "linear-gradient(160deg,#0f2027,#2c5364 50%,#4ca1af)" },
  { id: "forest", name: "Floresta",     css: "linear-gradient(160deg,#0b3d2e,#1e6b4e 50%,#a8e063)" },
  { id: "galaxy", name: "Galáxia",      css: "radial-gradient(circle at 20% 20%,#6a3093,transparent 45%),radial-gradient(circle at 80% 75%,#2b5876,transparent 50%),#0b0a1a" },
  { id: "candy",  name: "Algodão doce", css: "linear-gradient(135deg,#fbc2eb,#a6c1ee)" },
  { id: "dots",   name: "Bolinhas",     css: "radial-gradient(color-mix(in srgb,var(--accent) 40%,transparent) 1.5px,transparent 1.8px) 0 0/22px 22px,var(--bg)" },
  { id: "grid",   name: "Quadriculado", css: "linear-gradient(color-mix(in srgb,var(--text) 7%,transparent) 1px,transparent 1px) 0 0/26px 26px,linear-gradient(90deg,color-mix(in srgb,var(--text) 7%,transparent) 1px,transparent 1px) 0 0/26px 26px,var(--bg)" }
];

const load = () => {
  try { return { kind: "none", scope: "chat", dim: 40, blur: 0, color: "#3a2f6b", ...JSON.parse(localStorage.getItem(KEY) || "{}") }; }
  catch (e) { return { kind: "none", scope: "chat", dim: 40, blur: 0, color: "#3a2f6b" }; }
};
let s = load();
let css = (() => { try { return localStorage.getItem(CSS_KEY) || ""; } catch (e) { return ""; } })();

function layer() {
  if (s.kind === "preset") return PRESETS.find(p => p.id === s.preset)?.css || "";
  if (s.kind === "color") return s.color;
  return css; // imagem: já guardada pronta
}

function apply(save = true) {
  const val = layer();
  if (s.kind !== "none" && val) {
    root.style.setProperty("--wall", val);
    root.style.setProperty("--wall-dim", s.dim + "%");
    root.style.setProperty("--wall-blur", s.blur + "px");
    root.dataset.wall = s.scope;
  } else {
    root.style.removeProperty("--wall");
    delete root.dataset.wall;
  }
  if (save) {
    try {
      localStorage.setItem(KEY, JSON.stringify(s));
      localStorage.setItem(CSS_KEY, s.kind === "none" ? "" : val);
    } catch (e) {
      toast("Não deu para guardar o fundo neste aparelho (pouco espaço). Ele vale até você fechar o Papo.");
    }
  }
  paint();
}

// ---------- cor de destaque ----------
function inkFor(hex) {
  const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) > 160 ? "#14112a" : "#ffffff";
}
function setAccent(hex) {
  const props = ["--accent", "--mine", "--accent-ink", "--mine-text"];
  if (!hex) {
    props.forEach(p => root.style.removeProperty(p));
    try { localStorage.removeItem(ACC_KEY); } catch (e) {}
  } else {
    const ink = inkFor(hex);
    root.style.setProperty("--accent", hex); root.style.setProperty("--mine", hex);
    root.style.setProperty("--accent-ink", ink); root.style.setProperty("--mine-text", ink);
    try { localStorage.setItem(ACC_KEY, hex); } catch (e) {}
  }
}

// ---------- imagem ----------
const readURL = f => new Promise((ok, no) => {
  const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f);
});
async function shrink(file, max, q) {
  const img = new Image();
  img.src = URL.createObjectURL(file);
  await img.decode();
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(img.src);
  return c.toDataURL("image/jpeg", q);
}
function useImage(src) {
  css = `url("${src}") center/cover no-repeat`;
  s.kind = "image";
  apply();
}
async function fromFile(file) {
  if (!file || !file.type.startsWith("image/")) return toast("Escolha um arquivo de imagem.");
  try {
    // GIF pequeno fica como está, para continuar animado
    if (file.type === "image/gif" && file.size <= 2.5e6) return useImage(await readURL(file));
    if (file.type === "image/gif") toast("GIF grande: vai como imagem parada.");
    let data = await shrink(file, 1920, 0.82);
    if (data.length > 2.5e6) data = await shrink(file, 1280, 0.7);
    useImage(data);
  } catch (e) { toast("Não consegui abrir essa imagem."); }
}
function fromLink(raw) {
  let u;
  try { u = new URL(raw.trim()); } catch (e) { return toast("Esse link não parece válido."); }
  if (!/^https?:$/.test(u.protocol)) return toast("Use um link que comece com http ou https.");
  const test = new Image();
  test.onload = () => { useImage(u.href.replace(/["()\\]/g, encodeURIComponent)); $("wall-url").value = ""; };
  test.onerror = () => toast("Não consegui carregar a imagem desse link.");
  test.src = u.href;
}

// ---------- interface ----------
function tile(id, name, bg) {
  const b = document.createElement("button");
  b.type = "button"; b.className = "wall"; b.dataset.wall = id;
  b.setAttribute("role", "radio"); b.title = name;
  b.style.setProperty("--sw", bg || "var(--bg)");
  b.innerHTML = `<span>${name}</span>`;
  return b;
}
function paint() {
  document.querySelectorAll("#walls .wall").forEach(b => {
    const id = b.dataset.wall;
    const on = id === "custom" ? (s.kind === "image" || s.kind === "color")
      : id === "none" ? s.kind === "none" : (s.kind === "preset" && s.preset === id);
    b.setAttribute("aria-checked", String(on));
  });
  const custom = document.querySelector('#walls .wall[data-wall="custom"]');
  if (custom) {
    custom.classList.toggle("hidden", !(s.kind === "image" || s.kind === "color"));
    custom.style.setProperty("--sw", s.kind === "color" ? s.color : css);
  }
  $("wall-dim").value = s.dim; $("wall-blur").value = s.blur;
  $("wall-color").value = s.color;
  $("wall-app").checked = s.scope === "app";
  $("wall-opts").classList.toggle("off", s.kind === "none");
}

export function initWallpaper() {
  const box = $("walls");
  PRESETS.forEach(p => box.append(tile(p.id, p.name, p.css)));
  box.append(tile("custom", "Meu fundo", ""));
  box.onclick = e => {
    const b = e.target.closest(".wall"); if (!b) return;
    const id = b.dataset.wall;
    if (id === "custom") return;
    s.kind = id === "none" ? "none" : "preset"; s.preset = id;
    apply();
  };
  $("wall-upload").onclick = () => $("wall-file").click();
  $("wall-file").onchange = e => { fromFile(e.target.files[0]); e.target.value = ""; };
  $("wall-url-ok").onclick = () => fromLink($("wall-url").value);
  $("wall-url").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); fromLink(e.target.value); } };
  $("wall-color").oninput = e => { s.kind = "color"; s.color = e.target.value; apply(false); };
  $("wall-color").onchange = () => apply();
  $("wall-app").onchange = e => { s.scope = e.target.checked ? "app" : "chat"; apply(); };
  $("wall-dim").oninput = e => { s.dim = +e.target.value; apply(false); };
  $("wall-blur").oninput = e => { s.blur = +e.target.value; apply(false); };
  $("wall-dim").onchange = $("wall-blur").onchange = () => apply();

  // cor de destaque
  const acc = $("st-accent");
  const cur = (() => { try { return localStorage.getItem(ACC_KEY); } catch (e) { return null; } })();
  acc.value = cur || getComputedStyle(root).getPropertyValue("--accent").trim() || "#8b6cff";
  acc.oninput = e => setAccent(e.target.value);
  $("st-accent-reset").onclick = () => {
    setAccent(null);
    acc.value = getComputedStyle(root).getPropertyValue("--accent").trim() || "#8b6cff";
  };

  apply(false);
}
