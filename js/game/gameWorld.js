// Mundo do jogo: um mar com a SUA ilha no centro e as ilhas dos outros jogadores em volta,
// tudo em hexágonos, vista inclinada, desenhado em canvas. Só desenha e detecta toques;
// os dados vêm de fora (getData) e as ações voltam por hooks.
import { BUILDINGS, isTower, TRAVEL_MS, expandCost } from "./gameConfig.js";
import { TILT, layout, ownerColor } from "./gameLayout.js";

const TW = 96, TH = 48;   // medidas dos desenhos isométricos dos prédios (1 unidade = 1 hexágono)
const pt = (gx, gy, z = 0) => [(gx - gy) * TW / 2, (gx + gy) * TH / 2 - z];
const hash = (a, b = 0) => { let h = (a * 374761393 + b * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177 | 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const strHash = s => { let h = 2166136261; for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; };
const sh = (hex, f) => { const n = parseInt(hex.slice(1), 16); const k = v => Math.max(0, Math.min(255, v * f | 0)); return `rgb(${k(n >> 16)},${k(n >> 8 & 255)},${k(n & 255)})`; };
const poly = (c, pts, fill, stroke) => { c.beginPath(); pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath(); c.fillStyle = fill; c.fill(); if (stroke) { c.strokeStyle = stroke; c.lineWidth = 1; c.stroke(); } };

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

/* ---------- geometria hexagonal ---------- */
const S = 46, R3 = Math.sqrt(3);
const hp = (q, r) => [S * 1.5 * q, S * R3 * (r + q / 2) * TILT];
const CORN = [0, 1, 2, 3, 4, 5].map(i => [S * Math.cos(i * Math.PI / 3), S * Math.sin(i * Math.PI / 3) * TILT]);
const hexPts = (x, y, k = 1) => CORN.map(([a, b]) => [x + a * k, y + b * k]);
const ringOf = (q, r) => Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
// 6 terrenos colados no Centro + 10 no segundo anel (os 8 primeiros já vêm abertos; os outros se compram)
export const SLOT_HEX = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1], [2, -1], [-2, 1], [1, 1], [-1, -1], [0, 2], [-2, 0], [2, 0], [-2, 2], [2, -2], [-1, 2]];
const slotAt = (q, r) => SLOT_HEX.findIndex(s => s[0] === q && s[1] === r);
const WALL_PTS = [[3, 0], [0, 3], [-3, 3], [-3, 0], [0, -3], [3, -3]].map(([q, r]) => hp(q, r).map(v => v * 1.33));

const TILES = [];
for (let q = -3; q <= 3; q++) for (let r = -3; r <= 3; r++) { const ring = ringOf(q, r); if (ring > 3) continue; const [x, y] = hp(q, r); TILES.push({ q, r, ring, x, y, slot: slotAt(q, r) }); }
TILES.sort((a, b) => a.y - b.y || a.x - b.x);
const HQ_TILE = TILES.find(t => !t.q && !t.r);

const GROUP_COL = { Economia: "#f2c230", "Habitação": "#f1e2c0", Militar: "#6f8a3c", "Defesa": "#8f959f" };

/** Formato fixo de cada ilha (tiles que existem, cor do chão, árvores): só depende do dono, então vai para o cache. */
const geoCache = new Map();
function geo(uid) {
  let g = geoCache.get(uid); if (g) return g;
  const sd = strHash(uid), tiles = [], trees = [];
  for (const T of TILES) {
    const h = hash(T.q + (sd % 97), T.r + ((sd >> 8) % 89));
    if (T.ring === 3 && h < .2) continue;                                       // borda irregular
    const sand = T.ring === 3 || (T.ring === 2 && T.slot < 0 && h > .86);
    tiles.push({ ...T, sand, tone: .94 + hash(T.q * 7 + 3, T.r * 5 + sd % 31) * .12 });
    if (T.slot >= 0 || T.ring < 2) continue;
    const n = sand ? (h < .5 ? 1 : 0) : (h < .6 ? 1 + ((hash(T.r, T.q + 9) * 3) | 0) : 0);
    for (let i = 0; i < n; i++) trees.push({ x: T.x + (hash(T.q + i, T.r * 3) - .5) * S * 1.05, y: T.y + (hash(T.q * 3, T.r + i) - .5) * S * .5 * TILT * 2, s: .75 + hash(T.q + i * 5, T.r) * .5, palm: sand });
  }
  const slotTile = []; for (const T of tiles) if (T.slot >= 0) slotTile[T.slot] = T;
  geoCache.set(uid, g = { tiles, trees, slotTile });
  return g;
}

function pine(c, x, y, s, t, ph) {
  const sw = Math.sin(t / 900 + ph) * 1.2 * s;
  c.fillStyle = "#6b4a2a"; c.fillRect(x - 2 * s, y - 8 * s, 4 * s, 8 * s);
  for (let i = 0; i < 3; i++) { const w = (17 - i * 4) * s, y0 = y - (6 + i * 9) * s; poly(c, [[x - w, y0], [x + w, y0], [x + sw * (i + 1) / 3, y0 - 17 * s]], i % 2 ? "#3ea53f" : "#2f9a3a", "rgba(0,0,0,.12)"); }
}
function palm(c, x, y, s, t, ph) {
  const sw = Math.sin(t / 700 + ph) * 3 * s;
  c.strokeStyle = "#8a6238"; c.lineWidth = 3 * s; c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + 4 * s, y - 16 * s, x + 6 * s + sw / 2, y - 30 * s); c.stroke();
  for (let i = 0; i < 6; i++) { const a = i / 6 * 6.283 + ph; c.fillStyle = i % 2 ? "#2f9e44" : "#40b34e"; c.beginPath(); c.ellipse(x + 6 * s + sw / 2 + Math.cos(a) * 9 * s, y - 30 * s + Math.sin(a) * 4 * s, 10 * s, 3 * s, a, 0, 7); c.fill(); }
}

/* ---------- câmera ---------- */
let cv, c, get, hooks, raf = 0, W = 0, H = 0, dpr = 1, panelW = () => 0, ro, mini = null, mctx = null;
const view = { cx: 0, cy: -12, z: 1 };
let tgt = null, floats = [], hoverSlot = -1, hoverIsland = "", lastOthers = null, lastUid = "", POS = new Map();

const cam = () => { const aw = Math.max(200, W - panelW()), base = Math.max(.34, Math.min(.74, Math.min(aw / 1000, H / 640))), s = base * view.z; return { s, ox: aw / 2, oy: H * .52 }; };
const toWorld = (sx, sy) => { const k = cam(); return [view.cx + (sx - k.ox) / k.s, view.cy + (sy - k.oy) / k.s]; };
const clampZ = z => Math.max(.18, Math.min(2.4, z));

function positions(d) {
  if (d.others !== lastOthers || d.uid !== lastUid) { lastOthers = d.others; lastUid = d.uid; POS = layout(d.uid, d.others || []); }
  return POS;
}

/* ---------- uma ilha ---------- */
const FOOT = [262, 178];   // meia largura/altura da ilha na tela (raio do toque)

function drawIsland(o) {
  const { isl, uid, x, y, t, lite, now } = o, g = geo(uid), mine = o.mine;
  c.save(); c.translate(x, y);
  // águas rasas em volta
  for (const [k, a] of [[1.75, .15], [1.38, .22]]) { c.fillStyle = `rgba(160,235,255,${a})`; for (const T of g.tiles) if (T.ring > 1) poly(c, hexPts(T.x, T.y + 12, k), c.fillStyle); }
  // terreno
  for (const T of g.tiles) {
    const lockedSlot = T.slot >= 0 && T.slot >= isl.slotCount;
    let top = T.sand ? "#ecd49a" : ((T.q + T.r) & 1 ? "#6fbf55" : "#79c75d"), side = T.sand ? "#c9a96a" : "#4f8f3a";
    if (T.slot >= 0) top = lockedSlot ? "#a9bd86" : "#a8d67a";
    if (!lite) for (let i = 0; i < 3; i++) { const a = CORN[i], b = CORN[i + 1], hh = 15; poly(c, [[T.x + a[0], T.y + a[1]], [T.x + b[0], T.y + b[1]], [T.x + b[0], T.y + b[1] + hh], [T.x + a[0], T.y + a[1] + hh]], sh(side, [.66, .82, .95][i]), "rgba(0,0,0,.14)"); }
    poly(c, hexPts(T.x, T.y), sh(top, T.tone), "rgba(0,0,0,.09)");
  }
  // brilho no chão em volta do Centro (cor do dono)
  { const col = mine ? "#7dffb0" : ownerColor(uid), gl = c.createRadialGradient(HQ_TILE.x, HQ_TILE.y, 2, HQ_TILE.x, HQ_TILE.y, 62); gl.addColorStop(0, "rgba(255,255,255,.75)"); gl.addColorStop(.4, col); gl.addColorStop(1, "rgba(0,0,0,0)");
    c.globalAlpha = .5; c.fillStyle = gl; c.beginPath(); c.ellipse(HQ_TILE.x, HQ_TILE.y, 62, 62 * TILT, 0, 0, 7); c.fill(); c.globalAlpha = 1; }
  // objetos em ordem de profundidade
  const items = [], add = (d, fn) => items.push([d, fn]);
  const pl = o.place, free = [];
  add(HQ_TILE.y + 1, () => { c.save(); c.translate(HQ_TILE.x, HQ_TILE.y + 2); c.scale(.82, .82); if (lite) prism(c, 0, 0, 1.2, 1.2, 34, "#e8dfc9"); else DRAW.center(c, 0, 0, t); c.restore(); });
  for (let i = 0; i < SLOT_HEX.length; i++) {
    const T = g.slotTile[i]; if (!T) continue;
    const id = isl.slots?.[`s${i}`] || "";
    if (i < isl.slotCount && id) {
      const rep = isTower(id) && (isl.repair?.[`s${i}`] || 0) > now;
      add(T.y + 2, () => {
        c.save(); c.translate(T.x, T.y + 2); c.scale(.88, .88); if (rep) c.globalAlpha = .45;
        if (lite) prism(c, 0, 0, .7, .7, 26, GROUP_COL[BUILDINGS[id].group] || "#bbb"); else DRAW[id](c, 0, 0, t);
        c.restore(); if (rep && !lite) { c.font = "20px sans-serif"; c.textAlign = "center"; c.fillText("🔧", T.x, T.y - 44); }
      });
    } else if (mine && i < isl.slotCount) {
      free.push(T);
      add(T.y, () => { if (lite) return; const pulse = .55 + Math.sin(t / 380 + i) * .25; c.fillStyle = pl ? `rgba(160,255,90,${.25 + pulse * .35})` : `rgba(255,255,255,${pulse * .3})`; poly(c, hexPts(T.x, T.y, .84), c.fillStyle); c.fillStyle = `rgba(255,255,255,${pulse})`; c.font = "bold 26px sans-serif"; c.textAlign = "center"; c.fillText(pl ? "⌛" : "+", T.x, T.y + 9 - Math.sin(t / 380 + i) * 2); });
    } else if (mine && !lite) {
      add(T.y, () => { c.font = "18px sans-serif"; c.textAlign = "center"; c.globalAlpha = .8; c.fillText(i === isl.slotCount ? "🏞️" : "🔒", T.x, T.y + 5); c.globalAlpha = 1;
        if (i === isl.slotCount) { c.font = "bold 12px sans-serif"; c.fillStyle = "#fff"; c.strokeStyle = "rgba(0,0,0,.6)"; c.lineWidth = 3; const tx = "🪙 " + expandCost(isl.slotCount); c.strokeText(tx, T.x, T.y + 22); c.fillText(tx, T.x, T.y + 22); } });
    }
  }
  if (!lite) {
    for (const tr of g.trees) add(tr.y, () => (tr.palm ? palm : pine)(c, tr.x, tr.y, tr.s, t, tr.x));
    // tropas em casa passeando em frente ao Centro
    const kinds = Object.keys(TROOP_COL); let si = 0;
    for (const k of kinds) for (let i = 0; i < Math.min(5, isl.troops?.[k] || 0); i++, si++) {
      const a = si * 2.4 + t / 4000 * (si % 2 ? 1 : -1), px = Math.cos(a) * S * 1.7 * .8, py = 30 + Math.sin(a) * S * .5 * .8;
      add(py + 1, () => { c.save(); c.translate(px, py); c.scale(1.25, 1.25); soldier(c, 0, 0, TROOP_COL[k], t, si); c.restore(); });
    }
  }
  // muralha: anel em volta da ilha, com espessura (trechos de lado para a câmera mostram o topo)
  if (isl.walls > 0) {
    const H1 = 9 + isl.walls * 6, TK = 11, steps = lite ? 4 : 10;
    for (let e = 0; e < 6; e++) {
      const [ax, ay] = WALL_PTS[e], [bx, by] = WALL_PTS[(e + 1) % 6], mx = (ax + bx) / 2, my = (ay + by) / 2, ml = Math.hypot(mx, my) || 1, nx = mx / ml * TK, ny = my / ml * TK * TILT * 1.2, back = my / ml < -.2;
      const lit = .66 + .34 * Math.abs(Math.sin(e + 1));
      for (let k = 0; k < steps; k++) {
        const x0 = ax + (bx - ax) * k / steps, y0 = ay + (by - ay) * k / steps, x1 = ax + (bx - ax) * (k + 1) / steps, y1 = ay + (by - ay) * (k + 1) / steps;
        const ox = back ? 0 : nx, oy = back ? 0 : ny;   // trechos da frente mostram a face de fora; os de trás, a de dentro
        add((y0 + y1) / 2 + 6, () => {
          poly(c, [[x0 + ox, y0 + oy], [x1 + ox, y1 + oy], [x1 + ox, y1 + oy - H1], [x0 + ox, y0 + oy - H1]], sh("#b9b6ad", lit), "rgba(0,0,0,.22)");
          poly(c, [[x0, y0 - H1], [x1, y1 - H1], [x1 + nx, y1 + ny - H1], [x0 + nx, y0 + ny - H1]], sh("#d6d3c8", Math.min(1.1, lit + .15)), "rgba(0,0,0,.15)");
          if (!lite && k % 2 === 0) poly(c, [[x0 + nx / 2, y0 + ny / 2 - H1], [x1 + nx / 2, y1 + ny / 2 - H1], [x1 + nx / 2, y1 + ny / 2 - H1 - 5], [x0 + nx / 2, y0 + ny / 2 - H1 - 5]], sh("#cfccc2", lit));
        });
      }
    }
  }
  items.sort((a, b) => a[0] - b[0]); for (const [, fn] of items) fn();
  // escudo ativo: cúpula azul
  if (isl.shieldUntil > now) {
    const gy = -34, pulse = .5 + Math.sin(t / 500) * .15, gr = c.createRadialGradient(0, gy, 60, 0, gy, 300);
    gr.addColorStop(0, "rgba(120,200,255,0)"); gr.addColorStop(1, `rgba(120,200,255,${.26 * pulse + .08})`);
    c.fillStyle = gr; c.beginPath(); c.ellipse(0, gy, 300, 190, 0, 0, 7); c.fill(); c.strokeStyle = `rgba(190,235,255,${pulse})`; c.lineWidth = 2.5; c.stroke();
  }
  // raio de luz sobre o Centro (da sua ilha: bem alto; das outras: curto, na cor do dono)
  if (!lite || mine) {
    const col = mine ? "#7dffb0" : ownerColor(uid), hgt = mine ? 1500 : 230, gr = c.createLinearGradient(0, -70, 0, -70 - hgt);
    gr.addColorStop(0, col); gr.addColorStop(1, "rgba(255,255,255,0)");
    c.globalAlpha = .28; c.fillStyle = gr; c.fillRect(-9, -70 - hgt, 18, hgt); c.globalAlpha = .95; c.fillRect(-2.2, -70 - hgt, 4.4, hgt); c.globalAlpha = 1;
  }
  // seleção / passar o mouse
  if (o.sel || o.hover) { c.strokeStyle = o.sel ? `rgba(255,${90 + (Math.sin(t / 220) * 40 | 0)},90,.95)` : "rgba(255,255,255,.55)"; c.lineWidth = o.sel ? 4 : 3; c.setLineDash([14, 9]); c.beginPath(); c.ellipse(0, -6, FOOT[0] + 14, FOOT[1] + 8, 0, 0, 7); c.stroke(); c.setLineDash([]); }
  // terreno sob o mouse (só na sua ilha)
  if (mine && hoverSlot >= 0 && !lite) { const T = g.slotTile[hoverSlot]; if (T) { c.strokeStyle = pl && hoverSlot < isl.slotCount && !isl.slots?.[`s${hoverSlot}`] ? "#b6ff6a" : "#fff"; c.lineWidth = 3; c.beginPath(); hexPts(T.x, T.y, .95).forEach(([px, py], i) => i ? c.lineTo(px, py) : c.moveTo(px, py)); c.closePath(); c.stroke(); } }
  c.restore();
}

/** Plaquinha com avatar e nome acima de cada ilha (tamanho constante na tela, mesmo afastando o zoom). */
function plate(x, y, k, isl, uid, o) {
  const name = o.mine ? "Você" : isl.name || "Ilha", tag = isl.tag ? `[${isl.tag}] ` : "", col = o.mine ? "#7dffb0" : ownerColor(uid);
  c.save(); c.translate(x, y); c.scale(k, k);
  c.font = "bold 13px sans-serif"; const label = tag + name + (isl.shieldUntil > o.now ? "  🛡️" : ""), w = Math.max(70, c.measureText(label).width + 52);
  c.fillStyle = "rgba(14,18,32,.82)"; c.beginPath(); if (c.roundRect) c.roundRect(-w / 2, -16, w, 32, 16); else c.rect(-w / 2, -16, w, 32); c.fill();
  c.strokeStyle = col; c.lineWidth = 2; c.stroke();
  c.fillStyle = col; c.beginPath(); c.arc(-w / 2 + 17, 0, 12, 0, 7); c.fill();
  c.fillStyle = "#10141f"; c.textAlign = "center"; c.font = "bold 13px sans-serif"; c.fillText((name[0] || "?").toUpperCase(), -w / 2 + 17, 5);
  c.fillStyle = "#fff"; c.textAlign = "left"; c.fillText(label, -w / 2 + 36, 5);
  if (o.ally) { c.font = "11px sans-serif"; c.fillStyle = "#57d28a"; c.fillText("🤝 aliado", -w / 2 + 36, 27); }
  c.restore();
}

/* ---------- barcos de ataque entre ilhas ---------- */
function ships(t, d, pos) {
  const now = d.now(), me = pos.get(d.uid) || [0, 0], out = [];
  const lerp = (a, b, p) => [a[0] + (b[0] - a[0]) * p, a[1] + (b[1] - a[1]) * p - Math.sin(p * Math.PI) * 38];
  for (const a of d.attacksIn || []) {
    if (a.pending) continue; const pr = Math.max(0, Math.min(1, (now - a.sentMs) / TRAVEL_MS)), from = pos.get(a.attacker) || [Math.cos(hash(strHash(a.id)) * 6.28) * 820, Math.sin(hash(strHash(a.id)) * 6.28) * 480];
    out.push({ p: lerp(from, me, pr), from, to: me, col: "#e03131", label: a.attackerName, right: me[0] > from[0] });
  }
  for (const a of d.attacksOut || []) {
    if (a.pending) continue; const pr = Math.max(0, Math.min(1, (now - a.sentMs) / TRAVEL_MS)), to = pos.get(a.defender) || [Math.cos(hash(strHash(a.defender)) * 6.28) * 820, Math.sin(hash(strHash(a.defender)) * 6.28) * 480];
    out.push({ p: lerp(me, to, pr), from: me, to, col: "#2f80ed", label: "➜ " + a.defenderName, right: to[0] > me[0] });
  }
  for (const s of out) { c.strokeStyle = s.col === "#e03131" ? "rgba(255,90,90,.45)" : "rgba(255,255,255,.4)"; c.lineWidth = 3; c.setLineDash([10, 12]); c.lineDashOffset = -t / 40; c.beginPath(); c.moveTo(s.from[0], s.from[1] - 10); c.lineTo(s.to[0], s.to[1] - 10); c.stroke(); c.setLineDash([]); }
  out.sort((a, b) => a.p[1] - b.p[1]);
  for (const s of out) { c.save(); c.translate(s.p[0], s.p[1]); c.scale(1.35, 1.35); boat(c, 0, 0, t, s.col, s.right, s.label); c.restore(); }
}

/* ---------- mar e nuvens ---------- */
function sea(t) {
  const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, "#0b4f9c"); g.addColorStop(.55, "#1389c9"); g.addColorStop(1, "#27b4df");
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  const k = cam(), offX = -view.cx * k.s, offY = -view.cy * k.s; c.lineWidth = 1.5;
  for (let j = -1; j < H / 34 + 2; j++) { c.strokeStyle = `rgba(255,255,255,${.06 + (((j % 3) + 3) % 3) * .035})`; c.beginPath(); for (let x = -20; x <= W + 20; x += 14) { const y = j * 34 + (offY % 34) + Math.sin((x - offX) * .018 + t * .0014 + j * 1.7) * 5; x > -20 ? c.lineTo(x, y) : c.moveTo(x, y); } c.stroke(); }
}
function clouds(t) {
  const k = cam();
  for (let i = 0; i < 5; i++) {
    const x = (((t / 45 + i * 340 - view.cx * k.s * .35) % (W + 500)) + (W + 500)) % (W + 500) - 250, y = 30 + (i * 131) % Math.max(200, H * .6), s = .8 + (i % 3) * .35;
    c.fillStyle = "rgba(0,30,70,.10)"; c.beginPath(); c.ellipse(x + 40, y + 120, 90 * s, 24 * s, 0, 0, 7); c.fill();
    c.fillStyle = "rgba(255,255,255,.3)"; for (const [dx, dy, r] of [[0, 0, 34], [38, -12, 42], [80, 0, 34], [40, 10, 36]]) { c.beginPath(); c.ellipse(x + dx * s, y + dy * s, r * s * 1.3, r * s * .7, 0, 0, 7); c.fill(); }
  }
}

/* ---------- quadro ---------- */
function frame(t) {
  raf = requestAnimationFrame(frame);
  const d = get(); if (!cv || !W) return;
  c.setTransform(dpr, 0, 0, dpr, 0, 0); c.textBaseline = "alphabetic";
  if (tgt) { view.cx += (tgt.cx - view.cx) * .14; view.cy += (tgt.cy - view.cy) * .14; if (tgt.z) view.z += (tgt.z - view.z) * .14; if (Math.hypot(tgt.cx - view.cx, tgt.cy - view.cy) < .6 && (!tgt.z || Math.abs(tgt.z - view.z) < .01)) tgt = null; }
  sea(t);
  if (!d?.p) return;
  const k = cam(), pos = positions(d), now = d.now(), lite = k.s < .4;
  const list = [{ uid: d.uid, isl: d.p, mine: true }, ...(d.others || []).map(o => ({ uid: o.uid, isl: o, mine: false }))];
  const vis = [];
  for (const it of list) {
    const [x, y] = pos.get(it.uid) || [0, 0], sx = (x - view.cx) * k.s + k.ox, sy = (y - view.cy) * k.s + k.oy;
    if (!it.mine && (sx + 300 * k.s < 0 || sx - 300 * k.s > W || sy + 260 * k.s < 0 || sy - 260 * k.s > H)) continue;
    vis.push({ ...it, x, y });
  }
  vis.sort((a, b) => a.y - b.y);
  c.save(); c.translate(k.ox, k.oy); c.scale(k.s, k.s); c.translate(-view.cx, -view.cy);
  for (const it of vis) drawIsland({ ...it, t, now, lite, place: it.mine ? d.place : "", sel: d.selected === it.uid, hover: hoverIsland === it.uid && d.selected !== it.uid, ally: d.allies?.has(it.uid) });
  ships(t, d, pos);
  const pk = Math.max(1, Math.min(3, .8 / k.s));
  for (const it of vis) plate(it.x, it.y - 215, pk, it.isl, it.uid, { mine: it.mine, now, ally: d.allies?.has(it.uid) });
  floats = floats.filter(f => t - f.t0 < 1800);
  for (const f of floats) { const a = (t - f.t0) / 1800, [fx, fy] = pos.get(f.uid || d.uid) || [0, 0]; c.globalAlpha = 1 - a; c.font = "bold 22px sans-serif"; c.textAlign = "center"; c.lineWidth = 4; c.strokeStyle = "rgba(0,0,0,.55)"; c.strokeText(f.text, fx, fy - 90 - a * 60); c.fillStyle = "#ffd34d"; c.fillText(f.text, fx, fy - 90 - a * 60); c.globalAlpha = 1; }
  c.restore();
  clouds(t);
  drawMini(d, pos);
}

/* ---------- minimapa ---------- */
const miniBox = pos => { let x0 = -500, x1 = 500, y0 = -300, y1 = 300; for (const [x, y] of pos.values()) { x0 = Math.min(x0, x - 330); x1 = Math.max(x1, x + 330); y0 = Math.min(y0, y - 220); y1 = Math.max(y1, y + 220); } return { x0, x1, y0, y1 }; };
function drawMini(d, pos) {
  if (!mini || !mctx) return;
  const w = mini.width, h = mini.height, b = miniBox(pos), sc = Math.min(w / (b.x1 - b.x0), h / (b.y1 - b.y0)), ox = (w - (b.x1 - b.x0) * sc) / 2, oy = (h - (b.y1 - b.y0) * sc) / 2;
  const m = mctx; m.clearRect(0, 0, w, h); m.fillStyle = "#0e5e9f"; m.fillRect(0, 0, w, h);
  const P = (x, y) => [ox + (x - b.x0) * sc, oy + (y - b.y0) * sc], now = d.now();
  for (const [uid, [x, y]] of pos) {
    const [px, py] = P(x, y), isl = uid === d.uid ? d.p : (d.others || []).find(o => o.uid === uid), mine = uid === d.uid;
    m.fillStyle = mine ? "#7dffb0" : d.allies?.has(uid) ? "#57d28a" : "#c8b27a"; m.beginPath(); m.ellipse(px, py, Math.max(3, 250 * sc), Math.max(2.2, 160 * sc), 0, 0, 7); m.fill();
    if (isl?.shieldUntil > now) { m.strokeStyle = "#9fdcff"; m.lineWidth = 1.2; m.stroke(); }
    if (d.selected === uid) { m.strokeStyle = "#ff5a5a"; m.lineWidth = 2; m.stroke(); }
    m.fillStyle = ownerColor(uid); m.beginPath(); m.arc(px, py, Math.max(1.8, 22 * sc), 0, 7); m.fill();
  }
  const k = cam(), [vx, vy] = P(view.cx - k.ox / k.s, view.cy - k.oy / k.s); m.strokeStyle = "#fff"; m.lineWidth = 1.5; m.strokeRect(vx, vy, W / k.s * sc, H / k.s * sc);
  mini._map = { b, sc, ox, oy };
}
function miniClick(e) {
  const m = mini?._map; if (!m) return; const r = mini.getBoundingClientRect();
  const wx = m.b.x0 + ((e.clientX - r.left) * mini.width / r.width - m.ox) / m.sc, wy = m.b.y0 + ((e.clientY - r.top) * mini.height / r.height - m.oy) / m.sc;
  tgt = { cx: wx, cy: wy };
}

/* ---------- toque / mouse ---------- */
const inEllipse = (dx, dy, rx, ry) => Math.hypot(dx / rx, dy / ry);
function pick(sx, sy) {
  const d = get(); if (!d?.p) return { kind: "sea" };
  const [wx, wy] = toWorld(sx, sy), pos = positions(d), me = pos.get(d.uid) || [0, 0];
  const lx = wx - me[0], ly = wy - me[1];
  if (inEllipse(lx, ly + 16, S * 1.0, S * 1.15) < 1) return { kind: "center" };
  let best = -1, bd = 1.05;
  for (let i = 0; i < SLOT_HEX.length; i++) { const [tx, ty] = hp(...SLOT_HEX[i]); const dist = Math.min(inEllipse(lx - tx, ly - ty, S * .98, S * .86 * TILT * 1.05), inEllipse(lx - tx, ly - ty + 22, S * .62, S * .74)); if (dist < bd) { bd = dist; best = i; } }
  if (best >= 0) return { kind: "slot", i: best };
  let hit = null, hd = 1;
  for (const o of d.others || []) { const p = pos.get(o.uid); if (!p) continue; const dist = inEllipse(wx - p[0], wy - p[1] + 8, FOOT[0], FOOT[1]); if (dist < hd) { hd = dist; hit = o.uid; } }
  if (hit) return { kind: "island", uid: hit };
  return { kind: "sea" };
}
function labelOf(h, d) {
  const p = d.p;
  if (h.kind === "center") return "Centro da Ilha — grátis · +10 de população · cofre base de 2.500";
  if (h.kind === "island") { const o = (d.others || []).find(x => x.uid === h.uid); return o ? `${o.name || "Ilha"} — clique para ver e invadir` : null; }
  if (h.kind !== "slot") return null;
  const i = h.i, id = p.slots?.[`s${i}`];
  if (i >= p.slotCount) return i === p.slotCount ? `Terreno à venda · 🪙 ${expandCost(p.slotCount)} · toque para comprar` : "Terreno bloqueado (compre o anterior primeiro)";
  return id ? `${BUILDINGS[id].name} — ${BUILDINGS[id].desc}` : d.place ? `Construir ${BUILDINGS[d.place].name} aqui` : "Terreno livre — toque para construir";
}

export function initWorld(canvas, getData, h) {
  cv = canvas; c = cv.getContext("2d"); get = getData; hooks = h; panelW = h.panelW || (() => 0);
  mini = h.mini || null; mctx = mini ? mini.getContext("2d") : null;
  mini?.addEventListener("pointerdown", e => { e.stopPropagation(); miniClick(e); mini.setPointerCapture(e.pointerId); mini.onpointermove = ev => { if (ev.buttons) miniClick(ev); }; });
  const pts = new Map(); let drag = null, pinch = 0;
  const rect = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const zoomAt = (sx, sy, f) => { const w0 = toWorld(sx, sy); view.z = clampZ(view.z * f); const k = cam(); view.cx = w0[0] - (sx - k.ox) / k.s; view.cy = w0[1] - (sy - k.oy) / k.s; tgt = null; };
  cv.addEventListener("pointerdown", e => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); drag = null; return; } drag = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy, moved: false }; });
  cv.addEventListener("pointermove", e => {
    if (pts.has(e.pointerId)) pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pts.size === 2) { const [a, b] = [...pts.values()], dist = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) { const r = cv.getBoundingClientRect(); zoomAt((a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top, dist / pinch); } pinch = dist; return; }
    const d = get();
    if (drag) { const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (Math.hypot(dx, dy) > 6) drag.moved = true; if (drag.moved) { const k = cam(); view.cx = drag.cx - dx / k.s; view.cy = drag.cy - dy / k.s; tgt = null; } return; }
    if (!d?.p) return; const hit = pick(...rect(e));
    hoverSlot = hit.kind === "slot" ? hit.i : -1; hoverIsland = hit.kind === "island" ? hit.uid : "";
    cv.style.cursor = hit.kind === "sea" ? "grab" : "pointer";
    hooks.onHover?.(labelOf(hit, d), e.clientX, e.clientY);
  });
  const up = e => {
    pts.delete(e.pointerId); if (pts.size < 2) pinch = 0;
    const was = drag; drag = null; if (!was || was.moved || e.type === "pointercancel") return; const d = get(); if (!d?.p) return;
    const hit = pick(...rect(e));
    if (hit.kind === "center") hooks.onSlot?.("center"); else if (hit.kind === "slot") hooks.onSlot?.(hit.i); else if (hit.kind === "island") hooks.onIsland?.(hit.uid); else hooks.onIsland?.(null);
  };
  cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
  cv.addEventListener("pointerleave", () => { hoverSlot = -1; hoverIsland = ""; hooks.onHover?.(null); });
  cv.addEventListener("wheel", e => { e.preventDefault(); const r = cv.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.12 : .89); }, { passive: false });
  ro = new ResizeObserver(resize); ro.observe(cv); resize();
}
export function resize() { if (!cv) return; dpr = Math.min(2, window.devicePixelRatio || 1); W = cv.clientWidth; H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr; if (mini) { mini.width = mini.clientWidth * 2 || 360; mini.height = mini.clientHeight * 2 || 260; } }
export const startWorld = () => { if (!raf) { resize(); raf = requestAnimationFrame(frame); } };
export const stopWorld = () => { cancelAnimationFrame(raf); raf = 0; };
/** Volta a câmera para a sua ilha. */
export const resetView = () => { view.z = 1; view.cx = 0; view.cy = -12; tgt = null; };
/** Desliza a câmera até a ilha de alguém (uid) ou de volta para a sua. */
export const focusIsland = (uid, z = 1) => { const p = POS.get(uid); if (p) tgt = { cx: p[0], cy: p[1] - 12, z }; };
export const floatText = text => floats.push({ text, t0: performance.now() });
export const floatAt = (uid, text) => floats.push({ text, t0: performance.now(), uid });
