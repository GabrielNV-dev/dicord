// Mundo do jogo: um mar com a SUA ilha no centro e as ilhas dos outros jogadores em volta,
// tudo em hexágonos, vista inclinada, desenhado em canvas. Só desenha e detecta toques;
// os dados vêm de fora (getData) e as ações voltam por hooks.
import { BUILDINGS, isTower, TRAVEL_MS, sideOf, BUILD_SECONDS, TOWER_RANGE, BATTLE_MS } from "./gameConfig.js";
import { TILT, S, MAP, cellPx, pxCell, SLOT_OFF, foundError, ownerColor } from "./gameLayout.js";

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
  college(c, x, y, t) {
    prism(c, x, y, .95, .75, 30, "#d9a577");
    for (let i = 0; i < 3; i++) face(c, x, y, .95, .75, "l", .14 + i * .28, .3 + i * .28, 12, 24, "#9ad1ff");
    pyr(c, x, y, 1.05, .85, 30, 18, "#7a2f3a"); flag(c, x, y, 46, "#ffd23f", t);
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

/* ---------- mapa de grama ---------- */
const CORN = [0, 1, 2, 3, 4, 5].map(i => [S * Math.cos(i * Math.PI / 3), S * Math.sin(i * Math.PI / 3) * TILT]);
const hexPath = (x, y, k = 1) => { c.beginPath(); CORN.forEach(([a, b], i) => i ? c.lineTo(x + a * k, y + b * k) : c.moveTo(x + a * k, y + b * k)); c.closePath(); };
const hex = (x, y, fill, stroke, k = 1, w = 1) => { hexPath(x, y, k); if (fill) { c.fillStyle = fill; c.fill(); } if (stroke) { c.strokeStyle = stroke; c.lineWidth = w; c.stroke(); } };
// vizinho de cada lado (coluna par / ímpar), na mesma ordem das arestas
const NEI = [[[1, 0], [0, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]], [[1, 1], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, 0]]];
const END = cellPx(MAP - 1, MAP - 1);

let cv, c, get, hooks, raf = 0, W = 0, H = 0, dpr = 1, panelW = () => 0, mini = null, floats = [], hover = null, lastHome = "";
const view = { cx: END[0] / 2, cy: END[1] / 2, z: 1 };
let tgt = null;
const cam = () => { const aw = Math.max(200, W - panelW()); return { s: Math.max(.55, Math.min(1, aw / 900)) * view.z, ox: aw / 2, oy: H * .5 }; };
const toWorld = (sx, sy) => { const k = cam(); return [view.cx + (sx - k.ox) / k.s, view.cy + (sy - k.oy) / k.s]; };
const clampZ = z => Math.max(.2, Math.min(2.4, z));
const bases = d => [...(d.p?.hq ? [{ uid: d.uid, isl: d.p, mine: true }] : []), ...(d.others || []).filter(o => o.hq).map(o => ({ uid: o.uid, isl: o }))];
const cellsOf = isl => [[0, 0], ...SLOT_OFF.slice(0, isl.slotCount)].map(([dc, dr], i) => ({ c: isl.hq.c + dc, r: isl.hq.r + dr, i: i - 1 }));
const center = uid => { const d = get(), b = d && bases(d).find(x => x.uid === (uid || d.uid)); return b ? cellPx(b.isl.hq.c, b.isl.hq.r) : [END[0] / 2, END[1] / 2]; };

function ground() {
  c.fillStyle = "#3f7f34"; c.fillRect(0, 0, W, H);
  const k = cam(), [x0, y0] = toWorld(0, 0), [x1, y1] = toWorld(W, H);
  c.save(); c.translate(k.ox, k.oy); c.scale(k.s, k.s); c.translate(-view.cx, -view.cy);
  c.fillStyle = "#72bb55"; c.fillRect(0, 0, END[0], END[1]);
  if (k.s > .32) {
    const a = pxCell(x0, y0), b = pxCell(x1, y1);
    for (let q = Math.max(0, a.c - 1); q <= Math.min(MAP - 1, b.c + 1); q++) for (let r = Math.max(0, a.r - 1); r <= Math.min(MAP - 1, b.r + 1); r++) {
      const [x, y] = cellPx(q, r), h = hash(q, r);
      hex(x, y, h < .33 ? "#6fb852" : h < .66 ? "#77c059" : "#7cc45d", "rgba(30,80,20,.16)");
      if (h > .86) { c.fillStyle = "#4f9a3c"; for (const dx of [-5, 0, 5]) c.fillRect(x + dx + (h - .93) * 200, y - (dx ? 3 : 6), 2, dx ? 4 : 7); }
    }
  }
}

function preview(hq, others) {
  const ok = !foundError(hq, others), [x, y] = cellPx(hq.c, hq.r);
  for (const [dc, dr] of [[0, 0], ...SLOT_OFF.slice(0, 8)]) hex(...cellPx(hq.c + dc, hq.r + dr), ok ? "rgba(255,255,255,.35)" : "rgba(220,50,50,.45)", ok ? "#fff" : "#8b1e1e", .95, 2);
  hex(x, y, null, "#ffd23f", .8, 4);
}

const cube = (q, r) => [q, r - (q - (q & 1)) / 2];
const hexDist = (a, b) => { const [ax, az] = cube(a.c, a.r), [bx, bz] = cube(b.c, b.r), dx = ax - bx, dz = az - bz; return Math.max(Math.abs(dx), Math.abs(dz), Math.abs(dx + dz)); };
function range(at, n) {
  for (let q = at.c - n; q <= at.c + n; q++) for (let r = at.r - n - 1; r <= at.r + n + 1; r++)
    if (hexDist(at, { c: q, r }) <= n) hex(...cellPx(q, r), "rgba(255,60,40,.17)", "rgba(190,30,20,.35)", .9);
}

/** Batalha ao vivo: tropas avançam, as torres atiram em quem entra no alcance. */
function battles(d, t) {
  for (const { b, t0 } of d.watching || []) {
    const p = (t - t0) / BATTLE_MS, base = bases(d).find(x => x.uid === b.defender);
    if (p < 0 || p > 1 || !base) continue;
    const sum = o => Object.values(o || {}).reduce((s, v) => s + (v | 0), 0), total = sum(b.sent);
    if (!total) continue;
    const n = Math.min(24, total), alive = Math.round(sum(b.survivors) * n / total), [hx, hy] = cellPx(base.isl.hq.c, base.isl.hq.r);
    const kinds = Object.keys(TROOP_COL).flatMap(k => Array(Math.ceil((b.sent[k] | 0) * n / total)).fill(k));
    const units = [];
    for (let i = 0; i < n; i++) {
      const walk = Math.min(1, p / .75), dist = 420 - 340 * walk, a = 2.3 + (i % 8) * .22;
      const x = hx + Math.cos(a) * (dist + (i % 3) * 22), y = hy + Math.sin(a) * (dist + (i % 3) * 22) * TILT;
      const dies = i >= alive ? .2 + .6 * (i - alive + 1) / (n - alive + 1) : 2;
      if (p < dies) { units.push([x, y]); c.save(); c.translate(x, y); soldier(c, 0, 0, TROOP_COL[kinds[i] || "base"], t, i); c.restore(); }
      else if (p < dies + .05) { c.font = "20px sans-serif"; c.textAlign = "center"; c.fillText("💥", x, y); }
    }
    for (const q of cellsOf(base.isl)) {
      const key = "s" + q.i, id = base.isl.slots?.[key], reach = TOWER_RANGE[id];
      if (!reach || base.isl.jobs?.[key] || ((base.isl.repair?.[key] || 0) > d.now() && !b.destroyed?.includes(key))) continue;
      if (p > .8 && b.destroyed?.includes(key)) { const [x, y] = cellPx(q.c, q.r); c.font = "30px sans-serif"; c.textAlign = "center"; c.fillText("🔥", x, y - 20); continue; }
      const [x, y] = cellPx(q.c, q.r), target = units.find(([ux, uy]) => Math.hypot(ux - x, (uy - y) / TILT) <= reach * 80 + 40);
      const shot = (t / 450 + q.i * .37) % 1;
      if (target && shot < .55) { const k = shot / .55, sx = x + (target[0] - x) * k, sy = y - 45 + (target[1] - y + 45) * k; line(c, [sx, sy], [sx + (target[0] - x) * .08, sy + (target[1] - y + 45) * .08], id === "tower_cannon" ? "#222" : "#fff1a8", id === "tower_cannon" ? 7 : 3); }
    }
    c.font = "bold 18px sans-serif"; c.textAlign = "center"; c.lineWidth = 4; c.strokeStyle = "rgba(0,0,0,.7)"; c.fillStyle = "#fff";
    const label = p < .85 ? `⚔️ ${b.attackerName} atacando · AO VIVO` : b.won ? `🏆 ${b.attackerName} venceu` : "🛡️ A defesa segurou";
    c.strokeText(label, hx, hy - 190); c.fillText(label, hx, hy - 190);
  }
}

function drawBase(b, d, t, now, lite) {
  const { isl, uid, mine } = b, col = mine ? "#ffffff" : ownerColor(uid), cells = cellsOf(isl), own = new Set(cells.map(q => q.c + "," + q.r));
  cells.sort((a, z) => cellPx(a.c, a.r)[1] - cellPx(z.c, z.r)[1]);
  for (const q of cells) hex(...cellPx(q.c, q.r), "#a9d77c", "rgba(60,100,30,.35)", .96);
  if (!lite && (mine ? d.showRange : d.selected === uid)) for (const q of cells) {
    const n = TOWER_RANGE[isl.slots?.["s" + q.i]];
    if (q.i >= 0 && n) range(q, n);
  }
  if (mine && TOWER_RANGE[d.place] && hover && own.has(hover.c + "," + hover.r)) range(hover, TOWER_RANGE[d.place]);
  // cerca da prot; vira muralha conforme o nível
  const H1 = isl.walls * 5;
  for (const q of cells) {
    const [x, y] = cellPx(q.c, q.r);
    NEI[q.c & 1].forEach(([dc, dr], e) => {
      if (own.has((q.c + dc) + "," + (q.r + dr))) return;
      const p = [x + CORN[e][0], y + CORN[e][1]], n = [x + CORN[(e + 1) % 6][0], y + CORN[(e + 1) % 6][1]];
      if (H1) poly(c, [p, n, [n[0], n[1] - H1], [p[0], p[1] - H1]], "#b9b6ad", "rgba(0,0,0,.3)");
      line(c, [p[0], p[1] - H1], [n[0], n[1] - H1], d.selected === uid ? "#ff5a5a" : col, 4);
    });
  }
  for (const q of cells) {
    const [x, y] = cellPx(q.c, q.r), id = q.i < 0 ? "center" : isl.slots?.["s" + q.i];
    if (id) {
      c.save(); c.translate(x, y + 2); const k = q.i < 0 ? .62 : .85; c.scale(k, k);
      const job = isl.jobs?.["s" + q.i], left = job ? Math.max(0, job.left - (now - job.at) * job.n) : 0;
      if (left) c.globalAlpha = .45;
      if (q.i >= 0 && isTower(id) && (isl.repair?.["s" + q.i] || 0) > now) c.globalAlpha = .45;
      if (lite) prism(c, 0, 0, .7, .7, 26, "#e8dfc9"); else DRAW[id](c, 0, 0, t);
      c.restore();
      if (left) {
        const done = 1 - left / (BUILD_SECONDS[id] * 1000);
        c.fillStyle = "rgba(14,18,32,.85)"; c.fillRect(x - 23, y + 8, 46, 8); c.fillStyle = "#ffb02e"; c.fillRect(x - 21, y + 10, 42 * done, 4);
        for (let i = 0; i < job.n; i++) { c.save(); c.translate(x - 20 + i * 10, y + 7); soldier(c, 0, 0, "#ff9a1f", t, i); c.restore(); }
      }
    } else if (mine && !lite) { c.fillStyle = "rgba(255,255,255,.75)"; c.font = "bold 22px sans-serif"; c.textAlign = "center"; c.fillText("+", x, y + 7); }
  }
  const [hx, hy] = cellPx(isl.hq.c, isl.hq.r), top = Math.min(...cells.map(q => cellPx(q.c, q.r)[1])) - 75;
  if (!lite) Object.keys(TROOP_COL).forEach((k, n) => { if (isl.troops?.[k]) c.save(), c.translate(hx - 24 + n * 15, hy + 24), soldier(c, 0, 0, TROOP_COL[k], t, n), c.restore(); });
  const name = (isl.tag ? `[${isl.tag}] ` : "") + (mine ? "Você" : isl.name || "Base") + (isl.shieldUntil > now ? " 🛡️" : "");
  c.font = "bold 14px sans-serif"; c.textAlign = "center"; const w = c.measureText(name).width + 20;
  c.fillStyle = "rgba(14,18,32,.82)"; c.fillRect(hx - w / 2, top, w, 24); c.fillStyle = col; c.fillText(name, hx, top + 17);
}

function marches(d) {
  for (const [list, out] of [[d.attacksIn, false], [d.attacksOut, true]]) for (const a of list || []) {
    if (a.pending) continue;
    const p = Math.max(0, Math.min(1, (d.now() - a.sentMs) / TRAVEL_MS)), from = center(a.attacker), to = center(a.defender), col = out ? "#2f80ed" : "#e03131";
    const x = from[0] + (to[0] - from[0]) * p, y = from[1] + (to[1] - from[1]) * p;
    c.setLineDash([10, 12]); line(c, from, to, col, 3); c.setLineDash([]);
    for (let i = 0; i < 4; i++) { c.save(); c.translate(x - 21 + i * 14, y + (i % 2) * 8); soldier(c, 0, 0, col, performance.now(), i); c.restore(); }
  }
}

function frame(t) {
  raf = requestAnimationFrame(frame);
  const d = get(); if (!cv || !W) return;
  const home = d?.p?.hq ? d.uid + d.p.hq.c + "," + d.p.hq.r : "";
  if (home !== lastHome) { lastHome = home; if (home) resetView(); }
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (tgt) { view.cx += (tgt[0] - view.cx) * .14; view.cy += (tgt[1] - view.cy) * .14; if (Math.hypot(tgt[0] - view.cx, tgt[1] - view.cy) < 1) tgt = null; }
  ground();
  if (d?.p) {
    const k = cam(), now = d.now(), all = bases(d).sort((a, b) => a.isl.hq.r - b.isl.hq.r);
    for (const b of all) drawBase(b, d, t, now, k.s < .4);
    const cand = d.p.hq ? null : d.pick || hover;
    if (cand) preview(cand, d.others || []);
    marches(d);
    battles(d, t);
    floats = floats.filter(f => t - f.t0 < 1800);
    for (const f of floats) { const a = (t - f.t0) / 1800, [x, y] = center(f.uid); c.globalAlpha = Math.max(0, 1 - a); c.font = "bold 22px sans-serif"; c.textAlign = "center"; c.fillStyle = "#ffd34d"; c.fillText(f.text, x, y - 70 - a * 60); c.globalAlpha = 1; }
  }
  c.restore();
  if (mini && d?.p) {
    const m = mini.getContext("2d"), w = mini.width, h = mini.height;
    m.fillStyle = "#72bb55"; m.fillRect(0, 0, w, h);
    for (const b of bases(d)) { const [x, y] = cellPx(b.isl.hq.c, b.isl.hq.r); m.fillStyle = b.mine ? "#fff" : ownerColor(b.uid); m.fillRect(x / END[0] * w - 3, y / END[1] * h - 3, 7, 7); }
    const [ax, ay] = toWorld(0, 0), [bx, by] = toWorld(W, H); m.strokeStyle = "#fff"; m.strokeRect(ax / END[0] * w, ay / END[1] * h, (bx - ax) / END[0] * w, (by - ay) / END[1] * h);
  }
}

/** O que há no hexágono tocado. */
function pick(sx, sy) {
  const d = get(), q = pxCell(...toWorld(sx, sy));
  if (q.c < 0 || q.r < 0 || q.c >= MAP || q.r >= MAP) return { kind: "out" };
  if (!d.p.hq) return { kind: "found", ...q };
  for (const b of bases(d)) {
    const hit = cellsOf(b.isl).find(x => x.c === q.c && x.r === q.r);
    if (hit) return !b.mine ? { kind: "base", uid: b.uid } : { kind: "slot", i: hit.i < 0 ? "center" : hit.i };
  }
  const n = SLOT_OFF.findIndex(([dc, dr]) => d.p.hq.c + dc === q.c && d.p.hq.r + dr === q.r);
  return n >= 0 && sideOf(d.p.slotCount) < 8 ? { kind: "slot", i: n } : { kind: "out" };
}

export function initWorld(canvas, getData, h) {
  cv = canvas; c = cv.getContext("2d"); get = getData; hooks = h; panelW = h.panelW || (() => 0); mini = h.mini || null;
  const go = e => { const r = mini.getBoundingClientRect(); tgt = [(e.clientX - r.left) / r.width * END[0], (e.clientY - r.top) / r.height * END[1]]; };
  mini?.addEventListener("pointerdown", go);
  const pts = new Map(); let drag = null, pinch = 0;
  const rect = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const zoomAt = (sx, sy, f) => { const w = toWorld(sx, sy); view.z = clampZ(view.z * f); const k = cam(); view.cx = w[0] - (sx - k.ox) / k.s; view.cy = w[1] - (sy - k.oy) / k.s; tgt = null; };
  cv.addEventListener("pointerdown", e => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, rect(e)); if (pts.size > 1) { pinch = 0; drag = null; return; } const [x, y] = rect(e); drag = { x, y, cx: view.cx, cy: view.cy }; });
  cv.addEventListener("pointermove", e => {
    const [x, y] = rect(e);
    if (pts.has(e.pointerId)) pts.set(e.pointerId, [x, y]);
    if (pts.size === 2) { const [a, b] = [...pts.values()], dist = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, dist / pinch); pinch = dist; return; }
    if (drag) { if (Math.hypot(x - drag.x, y - drag.y) > 6) drag.moved = true; if (drag.moved) { const k = cam(); view.cx = drag.cx - (x - drag.x) / k.s; view.cy = drag.cy - (y - drag.y) / k.s; tgt = null; } return; }
    hover = pxCell(...toWorld(x, y)); cv.style.cursor = "pointer";
  });
  const up = e => {
    pts.delete(e.pointerId); const was = drag; drag = null;
    if (!was || was.moved || e.type === "pointercancel" || !get()?.p) return;
    const hit = pick(...rect(e));
    if (hit.kind === "found") hooks.onHex?.(hit.c, hit.r); else if (hit.kind === "slot") hooks.onSlot?.(hit.i); else hooks.onIsland?.(hit.uid || null);
  };
  cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
  cv.addEventListener("pointerleave", () => { hover = null; });
  cv.addEventListener("wheel", e => { e.preventDefault(); zoomAt(...rect(e), e.deltaY < 0 ? 1.12 : .89); }, { passive: false });
  new ResizeObserver(resize).observe(cv); resize();
}
export function resize() { if (!cv) return; dpr = Math.min(2, window.devicePixelRatio || 1); W = cv.clientWidth; H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr; if (mini) { mini.width = mini.clientWidth * 2 || 260; mini.height = mini.clientHeight * 2 || 180; } }
export const startWorld = () => { if (!raf) { resize(); raf = requestAnimationFrame(frame); } };
export const stopWorld = () => { cancelAnimationFrame(raf); raf = 0; };
export const resetView = () => { view.z = 1; [view.cx, view.cy] = center(); tgt = null; };
export const focusIsland = uid => { tgt = center(uid); };
export const floatText = text => floats.push({ text, t0: performance.now() });
export const floatAt = (uid, text) => floats.push({ text, t0: performance.now(), uid });
