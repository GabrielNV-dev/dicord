// Animações do perfil: entrada, avatar, fundo do cartão, banner e partículas.
// Tudo vem de listas fixas (nada de CSS livre) e respeita "reduzir movimento".
export const AV_ANIMS = [
  { id: "none", name: "Nenhuma" }, { id: "pulse", name: "💗 Pulso" }, { id: "float", name: "☁️ Flutuar" },
  { id: "bounce", name: "⬆️ Pular" }, { id: "wobble", name: "🌀 Balançar" }, { id: "heartbeat", name: "❤️ Batida" },
  { id: "ring", name: "🌈 Anel girando" }
];
export const BG_ANIMS = [
  { id: "none", name: "Nenhuma" }, { id: "shimmer", name: "✨ Reflexo" }, { id: "aurora", name: "🌌 Aurora" },
  { id: "breathe", name: "🫧 Respirar" }, { id: "scan", name: "📺 Varredura" }
];
export const BN_ANIMS = [
  { id: "none", name: "Nenhuma" }, { id: "pan", name: "↔️ Deslizar" }, { id: "shimmer", name: "💫 Brilho" }, { id: "breathe", name: "🌓 Respirar" }
];
export const ENTERS = [
  { id: "none", name: "Nenhuma" }, { id: "rise", name: "⬆️ Subir" }, { id: "zoom", name: "🔍 Zoom" },
  { id: "flip", name: "🔄 Virar" }, { id: "slide", name: "➡️ Deslizar" }, { id: "bounce", name: "🏀 Quicar" }
];
export const PARTICLES = [
  { id: "none", name: "Nenhuma" }, { id: "stars", name: "⭐ Estrelas" }, { id: "sparkles", name: "✨ Brilhos" },
  { id: "hearts", name: "💗 Corações" }, { id: "snow", name: "❄️ Neve" }, { id: "bubbles", name: "🫧 Bolhas" },
  { id: "petals", name: "🌸 Pétalas" }, { id: "embers", name: "🔥 Brasas" }, { id: "fireflies", name: "🟡 Vagalumes" }
];
const ok = (list, v) => list.some(x => x.id === v) ? v : "none";
export const avAnimOf = v => ok(AV_ANIMS, v);
export const bgAnimOf = v => ok(BG_ANIMS, v);
export const bnAnimOf = v => ok(BN_ANIMS, v);
export const enterOf = v => ok(ENTERS, v);
export const particlesOf = v => ok(PARTICLES, v);

const REDUCED = matchMedia("(prefers-reduced-motion: reduce)");
const TAU = Math.PI * 2;
const rnd = (a, b) => a + Math.random() * (b - a);
const hexRgb = h => { const n = parseInt((/^#[0-9a-f]{6}$/i.test(h) ? h : "#8b6cff").slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };

/* ---------- partículas (canvas 2D) ---------- */
// vy < 0 sobe, vy > 0 cai. glyph = caractere desenhado; sem glyph = bolinha.
const KINDS = {
  snow:      { vy: [14, 30], vx: [-6, 6], size: [1.6, 3.6], sway: 10, color: () => "rgba(255,255,255,.85)" },
  stars:     { vy: [-2, 2], vx: [-2, 2], size: [7, 13], twinkle: true, glyph: "✦", color: () => "255,240,180" },
  sparkles:  { vy: [-14, -4], vx: [-5, 5], size: [8, 14], twinkle: true, glyph: "✧", color: a => a },
  hearts:    { vy: [-34, -16], vx: [-4, 4], size: [9, 16], sway: 12, glyph: "♥", fadeEnds: true, color: () => "255,95,150" },
  bubbles:   { vy: [-30, -12], vx: [-4, 4], size: [3, 9], sway: 8, ring: true, color: () => "170,225,255" },
  petals:    { vy: [14, 28], vx: [-8, 8], size: [9, 15], sway: 16, spin: true, glyph: "❀", color: () => "255,170,200" },
  embers:    { vy: [-60, -28], vx: [-10, 10], size: [1.4, 3.2], sway: 10, glow: true, fadeEnds: true, color: () => "255,140,40" },
  fireflies: { vy: [-4, 4], vx: [-8, 8], size: [2, 3.6], wander: true, glow: true, twinkle: true, color: () => "230,255,120" }
};

function startParticles(layer, kindId, accent) {
  const k = KINDS[kindId];
  if (!k || REDUCED.matches) return;
  const canvas = document.createElement("canvas");
  canvas.className = "pf-canvas";
  layer.append(canvas);
  const g = canvas.getContext("2d");
  const acc = hexRgb(accent).join(",");
  let W = 0, H = 0, dpr = 1, ps = [], last = performance.now();

  const spawn = (fresh = false) => {
    const up = k.vy[1] < 0, down = k.vy[0] > 0;
    const p = {
      x: rnd(0, W), s: rnd(...k.size), vx: rnd(...k.vx), vy: rnd(...k.vy),
      ph: rnd(0, TAU), r: rnd(0, TAU), vr: rnd(-1.5, 1.5), life: 0
    };
    p.y = fresh ? rnd(0, H) : up ? H + p.s : down ? -p.s : rnd(0, H);
    return p;
  };
  const fit = () => {
    dpr = Math.min(2, devicePixelRatio || 1);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = Math.max(1, Math.round(W * dpr)); canvas.height = Math.max(1, Math.round(H * dpr));
    const n = Math.max(8, Math.min(36, Math.round(W * H / 9000)));
    ps = Array.from({ length: n }, () => spawn(true));
  };
  const ro = new ResizeObserver(fit);
  ro.observe(canvas);

  const frame = now => {
    if (!canvas.isConnected) { ro.disconnect(); return; }      // cartão foi redesenhado: encerra
    requestAnimationFrame(frame);
    const dt = Math.min(.05, (now - last) / 1000);
    last = now;
    if (document.hidden || !W || !canvas.offsetParent) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const col = k.color(acc);
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      p.life += dt;
      p.ph += dt * (k.wander ? 1.4 : 1.1);
      if (k.wander) { p.vx += rnd(-14, 14) * dt; p.vy += rnd(-14, 14) * dt; p.vx *= .98; p.vy *= .98; }
      p.x += (p.vx + (k.sway ? Math.sin(p.ph) * k.sway : 0)) * dt;
      p.y += p.vy * dt;
      p.r += p.vr * dt;
      const out = p.y < -20 || p.y > H + 20 || p.x < -20 || p.x > W + 20;
      if (out) { if (k.wander) { p.x = (p.x + W) % W; p.y = (p.y + H) % H; } else { ps[i] = spawn(); continue; } }
      let a = k.twinkle ? .35 + .65 * Math.abs(Math.sin(p.ph * 1.3)) : 1;
      if (k.fadeEnds) a *= Math.max(0, Math.min(1, (k.vy[0] < 0 ? p.y : H - p.y) / (H * .45)));
      g.globalAlpha = a;
      if (k.glyph) {
        g.save(); g.translate(p.x, p.y); if (k.spin) g.rotate(p.r);
        g.font = `${p.s}px system-ui, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
        g.fillStyle = `rgb(${col})`; g.fillText(k.glyph, 0, 0); g.restore();
      } else if (k.ring) {
        g.strokeStyle = `rgba(${col},.75)`; g.lineWidth = 1;
        g.beginPath(); g.arc(p.x, p.y, p.s, 0, TAU); g.stroke();
        g.fillStyle = `rgba(${col},.12)`; g.fill();
      } else {
        if (k.glow) { g.shadowColor = `rgb(${col})`; g.shadowBlur = p.s * 4; }
        g.fillStyle = k.glow ? `rgb(${col})` : col.startsWith("rgba") ? col : `rgb(${col})`;
        g.beginPath(); g.arc(p.x, p.y, p.s, 0, TAU); g.fill();
        g.shadowBlur = 0;
      }
    }
    g.globalAlpha = 1;
  };
  requestAnimationFrame(frame);
}

/** Aplica as animações num cartão (.pcard) ou na janela de perfil (.pv-win).
 *  live: partículas rodando · enter: toca a animação de entrada agora. */
export function applyAnim(node, u = {}, { live = false, enter = false } = {}) {
  const set = (k, v) => { if (v !== "none") node.dataset[k] = v; else delete node.dataset[k]; };
  set("av", avAnimOf(u.avAnim));
  set("bg", bgAnimOf(u.bgAnim));
  set("bn", bnAnimOf(u.bnAnim));
  if (enter) replayEnter(node, u.enter);

  node.querySelector(":scope > .pf-layer")?.remove();
  const bg = bgAnimOf(u.bgAnim), pt = particlesOf(u.particles);
  if (bg === "none" && (pt === "none" || !live)) return;
  const layer = document.createElement("div");
  layer.className = "pf-layer";
  layer.setAttribute("aria-hidden", "true");
  if (bg !== "none") layer.dataset.bg = bg;
  node.append(layer);
  if (pt !== "none" && live) startParticles(layer, pt, u.accent);
}

// (re)toca a entrada: tira o atributo, força o navegador a notar e põe de volta
export function replayEnter(node, id) {
  delete node.dataset.enter;
  const e = enterOf(id);
  if (e === "none") return;
  void node.offsetWidth;
  node.dataset.enter = e;
}
