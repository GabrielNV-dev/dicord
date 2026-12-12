// Mundo do jogo: ilha em vista isométrica (de cima, na diagonal) desenhada em canvas.
// Só desenha e detecta toques; os dados vêm de fora (getData) e as ações voltam por hooks.
import { BUILDINGS, isTower, TRAVEL_MS, expandCost } from "./gameConfig.js";

const TW = 96, TH = 48, N = 11, CEN = 5;
// 8 terrenos iniciais em volta do Centro + 8 que se compram (slots 9 a 16)
export const SLOT_POS = [[3, 3], [5, 3], [7, 3], [3, 5], [7, 5], [3, 7], [5, 7], [7, 7], [1, 3], [1, 7], [9, 3], [9, 7], [3, 1], [7, 1], [3, 9], [7, 9]];

const pt = (gx, gy, z = 0) => [(gx - gy) * TW / 2, (gx + gy) * TH / 2 - z];
const hash = (a, b = 0) => { let h = (a * 374761393 + b * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177 | 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const strHash = s => { let h = 2166136261; for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; };
const sh = (hex, f) => { const n = parseInt(hex.slice(1), 16); const k = v => Math.max(0, Math.min(255, v * f | 0)); return `rgb(${k(n >> 16)},${k(n >> 8 & 255)},${k(n & 255)})`; };
const poly = (c, pts, fill, stroke) => { c.beginPath(); pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath(); c.fillStyle = fill; c.fill(); if (stroke) { c.strokeStyle = stroke; c.lineWidth = 1; c.stroke(); } };

/* ---------- terreno ---------- */
const land = [];
for (let x = 0; x < N; x++) for (let y = 0; y < N; y++) {
  const d = Math.hypot(x - CEN, y - CEN);
  if (d <= 5.05 + (hash(x, y) - .5) * .7) land.push({ x, y, d });
}
const isPath = (x, y) => (x === CEN && Math.abs(y - CEN) <= 4) || (y === CEN && Math.abs(x - CEN) <= 4);
const slotAt = (x, y) => SLOT_POS.findIndex(s => s[0] === x && s[1] === y);

/* ---------- peças isométricas ---------- */
function prism(c, gx, gy, w, d, h, col, z = 0) {
  const a = w / 2, b = d / 2;
  const A = q => pt(gx - a, gy - b, q), B = q => pt(gx + a, gy - b, q), Cc = q => pt(gx + a, gy + b, q), D = q => pt(gx - a, gy + b, q);
  poly(c, [D(z), Cc(z), Cc(z + h), D(z + h)], sh(col, .86), "rgba(0,0,0,.18)");
  poly(c, [Cc(z), B(z), B(z + h), Cc(z + h)], sh(col, .64), "rgba(0,0,0,.18)");
  poly(c, [A(z + h), B(z + h), Cc(z + h), D(z + h)], sh(col, 1.12), "rgba(0,0,0,.12)");
}
function pyr(c, gx, gy, w, d, z, h, col) {
  const a = w / 2, b = d / 2, ap = pt(gx, gy, z + h);
  poly(c, [pt(gx - a, gy + b, z), pt(gx + a, gy + b, z), ap], sh(col, .95), "rgba(0,0,0,.2)");
  poly(c, [pt(gx + a, gy + b, z), pt(gx + a, gy - b, z), ap], sh(col, .66), "rgba(0,0,0,.2)");
}
// retângulo sobre uma face (lado "l" = esquerda, "r" = direita)
function face(c, gx, gy, w, d, side, u0, u1, z0, z1, fill) {
  const a = w / 2, b = d / 2;
  const at = u => side === "l" ? [gx - a + u * w, gy + b] : [gx + a, gy + b - u * d];
  const [p0, p1] = [at(u0), at(u1)];
  poly(c, [pt(p0[0], p0[1], z0), pt(p1[0], p1[1], z0), pt(p1[0], p1[1], z1), pt(p0[0], p0[1], z1)], fill);
}
const line = (c, a, b, col, w) => { c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.strokeStyle = col; c.lineWidth = w; c.stroke(); };
const flag = (c, gx, gy, z, col, t) => { const p = pt(gx, gy, z), w = Math.sin(t / 220) * 2; line(c, p, [p[0], p[1] - 22], "#3b2a1a", 2); poly(c, [[p[0], p[1] - 22], [p[0] + 14, p[1] - 18 + w], [p[0], p[1] - 13]], col); };

/* ---------- prédios ---------- */
const DRAW = {
  center(c, x, y, t) {
    prism(c, x, y, 1.5, 1.5, 36, "#e8dfc9");
    for (const [dx, dy] of [[-.7, .7], [.7, .7], [.7, -.7], [-.7, -.7]]) { prism(c, x + dx, y + dy, .3, .3, 52, "#d9cfb4"); pyr(c, x + dx, y + dy, .38, .38, 52, 16, "#3b5bdb"); }
    face(c, x, y, 1.5, 1.5, "l", .4, .6, 0, 18, "#5b3a22"); face(c, x, y, 1.5, 1.5, "l", .2, .35, 14, 28, "#9ad1ff"); face(c, x, y, 1.5, 1.5, "l", .65, .8, 14, 28, "#9ad1ff");
    pyr(c, x, y, 1.25, 1.25, 36, 34, "#3b5bdb"); flag(c, x, y, 70, "#ff4d4d", t);
  },
  farm(c, x, y, t) {
    prism(c, x, y, .95, .95, 5, "#8fcf5a");
    for (let i = -2; i <= 2; i++) line(c, pt(x - .42, y + i * .17 + .12, 5), pt(x + .42, y + i * .17 + .12, 5), i % 2 ? "#e9c44f" : "#c9a23a", 3);
    prism(c, x - .26, y - .26, .34, .34, 22, "#d94f3d", 5); pyr(c, x - .26, y - .26, .42, .42, 27, 13, "#8a3a22");
    const k = Math.sin(t / 400) * 1.5; poly(c, [pt(x + .3, y + .3, 8 + k), pt(x + .38, y + .3, 8 + k), pt(x + .34, y + .3, 20)], "#f4d06f");
  },
  mine(c, x, y) {
    prism(c, x, y, .85, .85, 30, "#9aa0aa"); prism(c, x - .1, y - .1, .55, .55, 14, "#7d838d", 30);
    face(c, x, y, .85, .85, "l", .3, .7, 0, 16, "#1b1d22"); line(c, pt(x - .15, y + .43, 4), pt(x + .15, y + .43, 4), "#7a5a33", 2);
    prism(c, x + .25, y + .5, .22, .2, 7, "#6b4423"); poly(c, [pt(x + .2, y + .5, 14), pt(x + .3, y + .5, 14), pt(x + .27, y + .5, 8)], "#f2c230");
  },
  oil(c, x, y, t) {
    prism(c, x, y, .95, .95, 5, "#3c424d"); const g = pt(x, y, 5); c.fillStyle = "rgba(0,0,0,.75)"; c.beginPath(); c.ellipse(g[0] + 18, g[1] + 8, 18, 8, 0, 0, 7); c.fill();
    const ap = pt(x, y, 78); for (const [dx, dy] of [[-.3, .3], [.3, .3], [.3, -.3], [-.3, -.3]]) line(c, pt(x + dx, y + dy, 5), ap, "#d0d4dc", 2.5);
    line(c, pt(x - .15, y + .15, 40), pt(x + .15, y + .15, 40), "#d0d4dc", 2); line(c, pt(x - .2, y + .2, 22), pt(x + .2, y + .2, 22), "#d0d4dc", 2);
    const b = Math.sin(t / 300) * 3; line(c, pt(x + .1, y + .1, 78), [ap[0] + 26, ap[1] + 6 + b], "#ff9d2e", 5);
    prism(c, x + .32, y + .3, .2, .2, 12, "#e8742a", 5);
  },
  bank(c, x, y) {
    prism(c, x, y, .9, .8, 32, "#efe8d6"); prism(c, x, y, 1.0, .9, 4, "#c9c2ae");
    for (let i = 0; i < 4; i++) face(c, x, y, .9, .8, "l", .12 + i * .22, .2 + i * .22, 4, 30, "#fff7e0");
    pyr(c, x, y, 1.0, .9, 32, 16, "#d4a521"); const p = pt(x, y, 62); c.fillStyle = "#ffd34d"; c.beginPath(); c.arc(p[0], p[1], 9, 0, 7); c.fill(); c.fillStyle = "#8a6a00"; c.font = "bold 12px sans-serif"; c.textAlign = "center"; c.fillText("$", p[0], p[1] + 4);
  },
  house(c, x, y) { prism(c, x, y, .6, .6, 20, "#f1e2c0"); face(c, x, y, .6, .6, "l", .15, .4, 0, 13, "#6b4423"); face(c, x, y, .6, .6, "l", .55, .8, 7, 16, "#9ad1ff"); pyr(c, x, y, .74, .74, 20, 20, "#c4492f"); },
  apartment(c, x, y) {
    prism(c, x, y, .7, .7, 62, "#cdd5e4");
    for (let r = 0; r < 5; r++) for (let k = 0; k < 2; k++) { const z = 8 + r * 11; face(c, x, y, .7, .7, "l", .15 + k * .4, .4 + k * .4, z, z + 6, (r + k) % 3 ? "#ffe08a" : "#7aa7d9"); face(c, x, y, .7, .7, "r", .15 + k * .4, .4 + k * .4, z, z + 6, "#6b8fc2"); }
    prism(c, x, y, .78, .78, 4, "#8f98ab", 62);
  },
  cabin(c, x, y) { prism(c, x, y, .8, .6, 16, "#b07a42"); face(c, x, y, .8, .6, "l", .38, .62, 0, 11, "#4a2f18"); pyr(c, x, y, .94, .74, 16, 16, "#6b4423"); },
  camp(c, x, y, t) {
    for (const [dx, dy, col] of [[-.22, .25, "#6f8a3c"], [.28, .1, "#5d7633"], [-.05, -.25, "#7f9a45"]]) { pyr(c, x + dx, y + dy, .5, .5, 0, 30, col); face(c, x + dx, y + dy, .02, .02, "l", 0, 1, 0, 0, "#000"); }
    flag(c, x + .3, y - .3, 2, "#2f80ed", t);
  },
  tower_archer(c, x, y, t) {
    prism(c, x, y, .46, .46, 40, "#c2b9a6"); prism(c, x, y, .66, .66, 8, "#8b6b45", 40); pyr(c, x, y, .76, .76, 48, 20, "#a34a2b");
    face(c, x, y, .46, .46, "l", .35, .65, 12, 26, "#2c2f36"); flag(c, x, y, 68, "#e9b949", t);
  },
  tower_cannon(c, x, y) {
    prism(c, x, y, .8, .8, 22, "#8f959f"); prism(c, x, y, .86, .86, 5, "#6f757f", 22);
    const a = pt(x, y, 34), b = pt(x + .5, y + .15, 30); line(c, a, b, "#23262c", 9); line(c, a, b, "#4a4f59", 5);
    c.fillStyle = "#23262c"; c.beginPath(); c.arc(a[0], a[1], 8, 0, 7); c.fill(); for (let i = 0; i < 4; i++) prism(c, x - .3 + i * .2, y + .38, .1, .08, 5, "#555b66", 22);
  },
  tower_sentinel(c, x, y, t) {
    prism(c, x, y, .5, .5, 70, "#6a5aa8"); prism(c, x, y, .64, .64, 7, "#4a3d85", 70); pyr(c, x, y, .6, .6, 77, 28, "#2d2563");
    const p = pt(x, y, 96), g = c.createRadialGradient(p[0], p[1], 1, p[0], p[1], 15 + Math.sin(t / 250) * 3); g.addColorStop(0, "#fff"); g.addColorStop(.4, "#ff6b6b"); g.addColorStop(1, "rgba(255,80,80,0)");
    c.fillStyle = g; c.beginPath(); c.arc(p[0], p[1], 18, 0, 7); c.fill();
  }
};

function tree(c, x, y, t, s) {
  const g = pt(x, y), sw = Math.sin(t / 700 + s * 9) * 3;
  c.strokeStyle = "#7a5230"; c.lineWidth = 4; c.beginPath(); c.moveTo(g[0], g[1]); c.quadraticCurveTo(g[0] + 4, g[1] - 22, g[0] + 6 + sw / 2, g[1] - 40); c.stroke();
  for (let i = 0; i < 6; i++) { const a = i / 6 * 6.283 + s; c.fillStyle = i % 2 ? "#2f9e44" : "#3fb950"; c.beginPath(); c.ellipse(g[0] + 6 + sw / 2 + Math.cos(a) * 12, g[1] - 40 + Math.sin(a) * 5, 13, 4, a, 0, 7); c.fill(); }
}
function boat(c, x, y, t, col, dirRight, label) {
  const b = Math.sin(t / 300 + x) * 2.5; c.save(); c.translate(x, y + b); if (!dirRight) c.scale(-1, 1);
  c.fillStyle = "rgba(255,255,255,.35)"; c.beginPath(); c.ellipse(-26, 6, 24, 5, 0, 0, 7); c.fill();
  poly(c, [[-26, -2], [26, -2], [18, 12], [-18, 12]], "#7a4a24", "#4a2d14"); line(c, [0, -2], [0, -46], "#4a2d14", 3);
  poly(c, [[2, -44], [2, -8], [28, -8]], "#fff8ea", "rgba(0,0,0,.2)"); poly(c, [[-2, -40], [-2, -8], [-20, -8]], "#f2e6c9", "rgba(0,0,0,.2)");
  poly(c, [[0, -46], [12, -42], [0, -37]], col); c.restore();
  if (label) { c.font = "bold 12px sans-serif"; c.textAlign = "center"; c.fillStyle = "rgba(0,0,0,.55)"; const w = c.measureText(label).width + 10; c.fillRect(x - w / 2, y - 70, w, 18); c.fillStyle = "#fff"; c.fillText(label, x, y - 57); }
}
const TROOP_COL = { base: "#4e79ff", archer: "#3bb273", heavy: "#9aa0aa", sniper: "#f2c230" };
function soldier(c, x, y, col, t, i) { const g = pt(x, y), b = Math.abs(Math.sin(t / 260 + i)) * 2; c.fillStyle = "rgba(0,0,0,.25)"; c.beginPath(); c.ellipse(g[0], g[1], 5, 2, 0, 0, 7); c.fill(); c.fillStyle = col; c.fillRect(g[0] - 3, g[1] - 11 - b, 6, 9); c.fillStyle = "#f3c9a0"; c.beginPath(); c.arc(g[0], g[1] - 14 - b, 3.2, 0, 7); c.fill(); }

/* ---------- motor ---------- */
let cv, c, get, hooks, raf = 0, W = 0, H = 0, dpr = 1, hover = -1, panelW = () => 0, ro;
const view = { x: 0, y: 0, z: 1 };
let floats = [];
const cam = () => { const aw = W - panelW(), s = Math.max(.35, Math.min(aw / 960, H / 600)) * view.z; return { s, ox: aw / 2 + view.x, oy: H * .52 - 240 * s + view.y }; };
const toWorld = (sx, sy) => { const k = cam(); return [(sx - k.ox) / k.s, (sy - k.oy) / k.s]; };
const slotScreen = i => { const [gx, gy] = SLOT_POS[i], [x, y] = pt(gx, gy); return [x, y - 14]; };

function sea(t) {
  const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, "#0b4f9c"); g.addColorStop(.55, "#1389c9"); g.addColorStop(1, "#27b4df");
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  c.lineWidth = 1.5;
  for (let j = 0; j < H / 34 + 1; j++) { c.strokeStyle = `rgba(255,255,255,${.06 + (j % 3) * .035})`; c.beginPath(); for (let x = 0; x <= W; x += 14) { const y = j * 34 + Math.sin(x * .018 + t * .0014 + j * 1.7) * 5; x ? c.lineTo(x, y) : c.moveTo(x, y); } c.stroke(); }
}
function tileDiamond(c2, gx, gy, s, z = 0) { return [pt(gx - s / 2, gy - s / 2, z), pt(gx + s / 2, gy - s / 2, z), pt(gx + s / 2, gy + s / 2, z), pt(gx - s / 2, gy + s / 2, z)]; }

function ground(t, p) {
  for (const [s, a] of [[2.2, .16], [1.7, .22]]) { c.fillStyle = `rgba(160,235,255,${a})`; for (const l of land) poly(c, tileDiamond(c, l.x, l.y, s, -18), c.fillStyle); }
  const foam = .3 + Math.sin(t / 700) * .12; c.fillStyle = `rgba(255,255,255,${foam})`; for (const l of land) if (l.d > 4) poly(c, tileDiamond(c, l.x, l.y, 1.35, -18), c.fillStyle);
  const tiles = [...land].sort((a, b) => a.x + a.y - b.x - b.y);
  for (const l of tiles) {
    const si = slotAt(l.x, l.y), locked = si >= (p?.slotCount || 8), sand = l.d > 4.4;
    let col = sand ? "#e6cf8f" : ((l.x + l.y) % 2 ? "#74c25a" : "#6bb852");
    if (isPath(l.x, l.y) && !sand) col = "#d9c28f";
    if (si >= 0) col = locked ? "#8d9a6a" : "#b88a55";
    prism(c, l.x, l.y, 1.003, 1.003, 18, sand ? "#cdb676" : "#8a6a3f", -18);   // faixa de terra/barranco
    poly(c, tileDiamond(c, l.x, l.y, 1.003, 0), col, "rgba(0,0,0,.06)");
    if (si >= 0 && !locked) { c.strokeStyle = "rgba(255,255,255,.22)"; c.lineWidth = 1.5; c.setLineDash([6, 5]); c.beginPath(); tileDiamond(c, l.x, l.y, .86, 0).forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath(); c.stroke(); c.setLineDash([]); }
  }
}

function scene(t, d) {
  const p = d.p, items = [], seed = strHash(d.seed || "x"), now = d.now();
  const add = (depth, fn) => items.push([depth, fn]);
  add(CEN + CEN + .01, () => DRAW.center(c, CEN, CEN, t));
  for (let i = 0; i < SLOT_POS.length; i++) {
    const [gx, gy] = SLOT_POS[i], id = p.slots?.[`s${i}`] || "";
    if (i < p.slotCount && id) {
      const rep = isTower(id) && (p.repair?.[`s${i}`] || 0) > now;
      add(gx + gy, () => { c.save(); if (rep) c.globalAlpha = .45; DRAW[id](c, gx, gy, t); c.restore(); if (rep) { const q = pt(gx, gy, 60); c.font = "20px sans-serif"; c.textAlign = "center"; c.fillText("🔧", q[0], q[1]); } });
    } else if (i < p.slotCount) {
      add(gx + gy, () => { const pulse = .55 + Math.sin(t / 380 + i) * .25, q = pt(gx, gy, 0); c.fillStyle = `rgba(255,255,255,${pulse * .35})`; poly(c, tileDiamond(c, gx, gy, .8, 0), c.fillStyle); c.fillStyle = `rgba(255,255,255,${pulse})`; c.font = "bold 26px sans-serif"; c.textAlign = "center"; c.fillText("+", q[0], q[1] + 9 - Math.sin(t / 380 + i) * 2); });
    } else {
      add(gx + gy, () => { const q = pt(gx, gy, 0); c.font = "18px sans-serif"; c.textAlign = "center"; c.globalAlpha = .75; c.fillText(i === p.slotCount ? "🏞️" : "🔒", q[0], q[1] + 4); c.globalAlpha = 1;
        if (i === p.slotCount) { c.font = "bold 12px sans-serif"; c.fillStyle = "#fff"; c.strokeStyle = "rgba(0,0,0,.6)"; c.lineWidth = 3; const tx = "🪙 " + expandCost(p.slotCount); c.strokeText(tx, q[0], q[1] + 22); c.fillText(tx, q[0], q[1] + 22); } });
    }
  }
  // árvores (posições fixas por jogador)
  let n = 0; for (const l of land) { if (l.d < 3.9 || isPath(l.x, l.y) || slotAt(l.x, l.y) >= 0) continue; const r = hash(l.x + seed % 97, l.y); if (r < .42 && n++ < 16) add(l.x + l.y + .3, () => tree(c, l.x + (r - .2), l.y + (r - .2), t, r)); }
  // muralha (anel em volta da ilha)
  if (p.walls > 0) {
    const H1 = 9 + p.walls * 6, R = 4.7, steps = 56;
    for (let k = 0; k < steps; k++) {
      const a0 = k / steps * 6.2832, a1 = (k + 1) / steps * 6.2832, x0 = CEN + Math.cos(a0) * R, y0 = CEN + Math.sin(a0) * R, x1 = CEN + Math.cos(a1) * R, y1 = CEN + Math.sin(a1) * R, mid = (x0 + y0 + x1 + y1) / 2;
      add(mid + .2, () => { const lit = Math.sin(a0 + 2.3) * .22 + .78; poly(c, [pt(x0, y0, 0), pt(x1, y1, 0), pt(x1, y1, H1), pt(x0, y0, H1)], sh("#b9b6ad", lit), "rgba(0,0,0,.2)"); if (k % 2 === 0) poly(c, [pt(x0, y0, H1), pt(x1, y1, H1), pt(x1, y1, H1 + 5), pt(x0, y0, H1 + 5)], sh("#cfccc2", lit)); });
    }
  }
  // tropas em casa passeando na praça
  const kinds = Object.keys(TROOP_COL); let si = 0;
  for (const k of kinds) for (let i = 0; i < Math.min(5, p.troops?.[k] || 0); i++, si++) {
    const a = si * 2.4 + t / 4000 * (si % 2 ? 1 : -1), rr = 1.25 + (si % 3) * .25, x = CEN + Math.cos(a) * rr * .9, y = CEN + .95 + Math.sin(a) * rr * .5 + .3;
    add(x + y, () => soldier(c, x, y, TROOP_COL[k], t, si));
  }
  items.sort((a, b) => a[0] - b[0]); items.forEach(([, fn]) => fn());
}

function ships(t, d) {
  const now = d.now(), out = [];
  for (const a of d.attacksIn || []) { if (a.pending) continue; const pr = Math.max(0, Math.min(1, (now - a.sentMs) / TRAVEL_MS)), ang = hash(strHash(a.id)) * 6.28; out.push([CEN + Math.cos(ang) * (10.5 - 4.6 * pr), CEN + Math.sin(ang) * (10.5 - 4.6 * pr), "#e03131", a.attackerName, ang]); }
  for (const a of d.attacksOut || []) { if (a.pending) continue; const pr = Math.max(0, Math.min(1, (now - a.sentMs) / TRAVEL_MS)), ang = hash(strHash(a.defender)) * 6.28; out.push([CEN + Math.cos(ang) * (6 + 4.5 * pr), CEN + Math.sin(ang) * (6 + 4.5 * pr), "#2f80ed", "➜ " + a.defenderName, ang, 1]); }
  out.sort((a, b) => a[0] + a[1] - b[0] - b[1]);
  for (const [gx, gy, col, label, ang, going] of out) { const [x, y] = pt(gx, gy), dx = Math.cos(ang) - Math.sin(ang); boat(c, x, y, t, col, going ? dx > 0 : dx < 0, label); }
}

function clouds(t) {
  for (let i = 0; i < 5; i++) {
    const x = ((t / 45 + i * 340) % (W + 500)) - 250, y = 30 + (i * 131) % Math.max(200, H * .6), s = .8 + (i % 3) * .35;
    c.fillStyle = "rgba(0,30,70,.10)"; c.beginPath(); c.ellipse(x + 40, y + 120, 90 * s, 24 * s, 0, 0, 7); c.fill();   // sombra no mar
    c.fillStyle = "rgba(255,255,255,.5)"; for (const [dx, dy, r] of [[0, 0, 34], [38, -12, 42], [80, 0, 34], [40, 10, 36]]) { c.beginPath(); c.ellipse(x + dx * s, y + dy * s, r * s * 1.3, r * s * .7, 0, 0, 7); c.fill(); }
  }
}

function frame(t) {
  raf = requestAnimationFrame(frame);
  const d = get(); if (!cv || !W) return;
  c.setTransform(dpr, 0, 0, dpr, 0, 0); c.textBaseline = "alphabetic";
  sea(t);
  if (!d?.p) return;
  const k = cam();
  c.save(); c.translate(k.ox, k.oy); c.scale(k.s, k.s);
  ground(t, d.p); scene(t, d); ships(t, d);
  if (d.p.shieldUntil > d.now()) {   // escudo ativo: cúpula azul sobre a ilha
    const g = pt(CEN, CEN, 40), pulse = .5 + Math.sin(t / 500) * .15, gr = c.createRadialGradient(g[0], g[1], 60, g[0], g[1], 330);
    gr.addColorStop(0, "rgba(120,200,255,0)"); gr.addColorStop(1, `rgba(120,200,255,${.28 * pulse + .1})`);
    c.fillStyle = gr; c.beginPath(); c.ellipse(g[0], g[1], 360, 215, 0, 0, 7); c.fill(); c.strokeStyle = `rgba(190,235,255,${pulse})`; c.lineWidth = 2.5; c.stroke();
  }
  if (hover >= 0) { const [gx, gy] = SLOT_POS[hover]; c.strokeStyle = "#fff"; c.lineWidth = 3; c.beginPath(); tileDiamond(c, gx, gy, .95, 0).forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath(); c.stroke(); }
  floats = floats.filter(f => t - f.t0 < 1800);
  for (const f of floats) { const a = (t - f.t0) / 1800, [x, y] = pt(CEN, CEN, 70 + a * 60); c.globalAlpha = 1 - a; c.font = "bold 22px sans-serif"; c.textAlign = "center"; c.lineWidth = 4; c.strokeStyle = "rgba(0,0,0,.55)"; c.strokeText(f.text, x, y); c.fillStyle = "#ffd34d"; c.fillText(f.text, x, y); c.globalAlpha = 1; }
  c.restore();
  clouds(t);
}

/* ---------- toque / mouse ---------- */
function pick(sx, sy) {
  const [wx, wy] = toWorld(sx, sy); let best = -1, bd = 1e9;
  for (let i = 0; i < SLOT_POS.length; i++) { const [x, y] = slotScreen(i), dx = (wx - x) / 1, dy = (wy - y) / 1.15; const dist = Math.hypot(dx * .9, dy * 1.5); if (dist < 55 && dist < bd) { bd = dist; best = i; } }
  const [cx, cy] = pt(CEN, CEN, 14); if (Math.hypot((wx - cx) * .8, (wy - cy) * 1.3) < 60) return -2;
  return best;
}
function labelOf(i, p) {
  if (i === -2) return "Centro da Ilha — grátis · +10 de população · cofre base de 2.500";
  const id = p.slots?.[`s${i}`];
  if (i >= p.slotCount) return i === p.slotCount ? `Terreno à venda · 🪙 ${expandCost(p.slotCount)} · toque para comprar` : "Terreno bloqueado (compre o anterior primeiro)";
  return id ? `${BUILDINGS[id].name} — ${BUILDINGS[id].desc}` : "Terreno livre — toque para construir";
}

export function initWorld(canvas, getData, h) {
  cv = canvas; c = cv.getContext("2d"); get = getData; hooks = h; panelW = h.panelW || (() => 0);
  let drag = null;
  const rect = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  cv.addEventListener("pointerdown", e => { cv.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false }; });
  cv.addEventListener("pointermove", e => {
    const d = get(); if (drag) { const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (Math.hypot(dx, dy) > 6) drag.moved = true; if (drag.moved) { view.x = drag.vx + dx; view.y = drag.vy + dy; } return; }
    if (!d?.p) return; const [sx, sy] = rect(e); const i = pick(sx, sy); hover = i >= 0 ? i : -1; cv.style.cursor = i !== -1 && i !== undefined ? "pointer" : "grab";
    hooks.onHover?.(i === -1 ? null : labelOf(i, d.p), e.clientX, e.clientY);
  });
  cv.addEventListener("pointerup", e => {
    const was = drag; drag = null; if (!was || was.moved) return; const d = get(); if (!d?.p) return;
    const i = pick(...rect(e)); if (i === -1) return; hooks.onSlot?.(i === -2 ? "center" : i);
  });
  cv.addEventListener("pointerleave", () => { hover = -1; hooks.onHover?.(null); });
  cv.addEventListener("wheel", e => { e.preventDefault(); view.z = Math.max(.6, Math.min(2.2, view.z * (e.deltaY < 0 ? 1.1 : .9))); }, { passive: false });
  ro = new ResizeObserver(resize); ro.observe(cv);
  resize();
}
export function resize() { if (!cv) return; dpr = Math.min(2, window.devicePixelRatio || 1); W = cv.clientWidth; H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr; }
export const startWorld = () => { if (!raf) { resize(); raf = requestAnimationFrame(frame); } };
export const stopWorld = () => { cancelAnimationFrame(raf); raf = 0; };
export const resetView = () => { view.x = 0; view.y = 0; view.z = 1; };
export const floatText = text => floats.push({ text, t0: performance.now() });
