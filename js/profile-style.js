// Fontes, efeitos e cor do nome no perfil. Tudo vem de listas fixas (nada de CSS livre
// vindo de outra pessoa), e as fontes do Google só são baixadas quando alguém as usa.
const HEX = /^#[0-9a-f]{6}$/i;

// id -> nome na lista, família CSS e nome na URL do Google Fonts (gf = null: já vem no app)
export const FONTS = [
  { id: "default", name: "Padrão", family: "", gf: null },
  { id: "unbounded", name: "Unbounded", family: '"Unbounded"', gf: "Unbounded:wght@600" },
  { id: "pacifico", name: "Pacifico", family: '"Pacifico", cursive', gf: "Pacifico" },
  { id: "lobster", name: "Lobster", family: '"Lobster", cursive', gf: "Lobster" },
  { id: "dancing", name: "Dancing Script", family: '"Dancing Script", cursive', gf: "Dancing+Script:wght@600" },
  { id: "satisfy", name: "Satisfy", family: '"Satisfy", cursive', gf: "Satisfy" },
  { id: "caveat", name: "Caveat", family: '"Caveat", cursive', gf: "Caveat:wght@600" },
  { id: "permanent", name: "Permanent Marker", family: '"Permanent Marker", cursive', gf: "Permanent+Marker" },
  { id: "bangers", name: "Bangers", family: '"Bangers", cursive', gf: "Bangers" },
  { id: "righteous", name: "Righteous", family: '"Righteous", sans-serif', gf: "Righteous" },
  { id: "audiowide", name: "Audiowide", family: '"Audiowide", sans-serif', gf: "Audiowide" },
  { id: "orbitron", name: "Orbitron", family: '"Orbitron", sans-serif', gf: "Orbitron:wght@600" },
  { id: "press", name: "Press Start 2P", family: '"Press Start 2P", monospace', gf: "Press+Start+2P" },
  { id: "vt323", name: "VT323", family: '"VT323", monospace', gf: "VT323" },
  { id: "bebas", name: "Bebas Neue", family: '"Bebas Neue", sans-serif', gf: "Bebas+Neue" },
  { id: "playfair", name: "Playfair Display", family: '"Playfair Display", serif', gf: "Playfair+Display:wght@600" },
  { id: "cinzel", name: "Cinzel", family: '"Cinzel", serif', gf: "Cinzel:wght@600" },
  { id: "fredoka", name: "Fredoka", family: '"Fredoka", sans-serif', gf: "Fredoka:wght@500" },
  { id: "special", name: "Special Elite", family: '"Special Elite", monospace', gf: "Special+Elite" },
  { id: "creepster", name: "Creepster", family: '"Creepster", cursive', gf: "Creepster" }
];

export const NAME_FX = [
  { id: "none", name: "Nenhum" }, { id: "glow", name: "✨ Brilho" }, { id: "gradient", name: "🎨 Degradê" },
  { id: "rainbow", name: "🌈 Arco-íris" }, { id: "shine", name: "💫 Reflexo" }, { id: "fire", name: "🔥 Fogo" }
];

export const fontOf = id => FONTS.some(f => f.id === id) ? id : "default";
export const fxOf = id => NAME_FX.some(f => f.id === id) ? id : "none";
export const nameColorOf = c => HEX.test(c || "") ? c : "";

const loaded = new Set();
export function loadFont(id) {
  const f = FONTS.find(x => x.id === id);
  if (!f || !f.gf || loaded.has(id)) return;
  loaded.add(id);
  const l = document.createElement("link");
  l.rel = "stylesheet";
  l.href = "https://fonts.googleapis.com/css2?family=" + f.gf + "&display=swap";
  document.head.append(l);
}

export const familyOf = id => FONTS.find(f => f.id === id)?.family || "";

/** Aplica fonte do nome, fonte do texto, efeito e cor do nome num cartão/janela de perfil. */
export function applyTextStyle(node, u = {}) {
  const nf = fontOf(u.nameFont), bf = fontOf(u.bodyFont), fx = fxOf(u.nameFx), nc = nameColorOf(u.nameColor);
  loadFont(nf); loadFont(bf);
  const set = (k, v) => v ? node.style.setProperty(k, v) : node.style.removeProperty(k);
  set("--nf", familyOf(nf));
  set("--bf", familyOf(bf));
  set("--nc", nc);
  if (nf !== "default") node.dataset.nf = nf; else delete node.dataset.nf;
  if (bf !== "default") node.dataset.bf = bf; else delete node.dataset.bf;
  if (fx !== "none") node.dataset.nfx = fx; else delete node.dataset.nfx;
  if (nc) node.dataset.nc = "1"; else delete node.dataset.nc;
}
