// Motor de efeitos das bordas do perfil (canvas 2D, sem bibliotecas).
// mountFx(node, frame, { outside, accent }) desenha em volta/por cima de `node`:
//   outside: canvas fixo maior que o elemento (efeitos saem da borda para fora).
//   senão:   canvas dentro do elemento (cartões pequenos, recortado pelo cartão).
// Pausa sozinho quando o elemento está escondido, a aba está em segundo plano
// ou o sistema pede "reduzir movimento".
const TAU = Math.PI * 2;
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = a => a[(Math.random() * a.length) | 0];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)");

/* ---------- cores e sprites ---------- */
const hexRgb = h => { const n = parseInt((/^#[0-9a-f]{6}$/i.test(h) ? h : "#8b6cff").slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const SPR = new Map();
function sprite(rgb, soft = 0.35) {        // bolha de luz com borda suave
  const key = rgb.join(",") + soft;
  if (SPR.has(key)) return SPR.get(key);
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d"), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, `rgba(${rgb},1)`); r.addColorStop(soft, `rgba(${rgb},.55)`); r.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  SPR.set(key, c);
  return c;
}
function ramp(stops, n = 16) {             // sequência de sprites do nascimento até a morte
  return Array.from({ length: n }, (_, i) => {
    const u = i / (n - 1);
    let k = 0;
    while (k < stops.length - 2 && u > stops[k + 1][0]) k++;
    const [u0, c0] = stops[k], [u1, c1] = stops[k + 1];
    return sprite(mix(c0, c1, clamp((u - u0) / (u1 - u0), 0, 1)));
  });
}
const FIRE = {
  fire: [[0, [255, 245, 190]], [.25, [255, 175, 45]], [.6, [255, 78, 10]], [.85, [140, 20, 5]], [1, [40, 8, 8]]],
  blueflame: [[0, [225, 245, 255]], [.25, [110, 190, 255]], [.6, [35, 90, 255]], [.85, [15, 25, 140]], [1, [5, 5, 40]]],
  soulfire: [[0, [235, 255, 240]], [.25, [110, 255, 170]], [.6, [20, 200, 110]], [.85, [5, 90, 55]], [1, [2, 30, 20]]],
  lava: [[0, [255, 225, 130]], [.25, [255, 120, 25]], [.6, [200, 35, 5]], [.85, [80, 12, 5]], [1, [20, 4, 4]]]
};
const rampCache = {};
const rampOf = (name, acc) => {
  const key = name === "aura" ? "aura" + acc : name;
  if (!rampCache[key]) {
    const stops = name === "aura"
      ? (a => [[0, mix(a, [255, 255, 255], .85)], [.3, mix(a, [255, 255, 255], .35)], [.65, a], [.9, mix(a, [0, 0, 0], .6)], [1, mix(a, [0, 0, 0], .9)]])(hexRgb(acc))
      : FIRE[name];
    rampCache[key] = ramp(stops);
  }
  return rampCache[key];
};

/* ---------- perímetro do retângulo ---------- */
function at(R, s) {
  const { x, y, w, h } = R, P = 2 * (w + h);
  s = ((s % P) + P) % P;
  if (s < w) return { x: x + s, y, nx: 0, ny: -1, side: "t" };
  s -= w; if (s < h) return { x: x + w, y: y + s, nx: 1, ny: 0, side: "r" };
  s -= h; if (s < w) return { x: x + w - s, y: y + h, nx: 0, ny: 1, side: "b" };
  s -= w; return { x, y: y + h - s, nx: -1, ny: 0, side: "l" };
}
const perim = R => at(R, Math.random() * 2 * (R.w + R.h));
// ponto sobre a borda, já levemente para fora (modo "outside") ou para dentro
function edge(E, away = 0) {
  const p = perim(E.R), d = E.outside ? away : -Math.min(away, 3);
  p.x += p.nx * d; p.y += p.ny * d;
  return p;
}
// faixa lateral (esquerda/direita) onde chuva e matrix podem cair sem cobrir o conteúdo
function strip(E) {
  const { R } = E, W = E.outside ? E.bleed : 16, left = Math.random() < .5;
  return { x: E.outside ? (left ? R.x - rnd(2, W) : R.x + R.w + rnd(2, W)) : (left ? R.x + rnd(1, W) : R.x + R.w - rnd(1, W)), left };
}
const inCard = (E, x, y, pad = 6) => x > E.R.x + pad && x < E.R.x + E.R.w - pad && y > E.R.y + pad && y < E.R.y + E.R.h - pad;

/* ---------- campo de vento: gira em volta da janela ---------- */
function flow(E, x, y) {
  const cx = E.R.x + E.R.w / 2, cy = E.R.y + E.R.h / 2, dx = x - cx, dy = y - cy, l = Math.hypot(dx, dy) || 1;
  let tx = -dy / l, ty = dx / l;
  const j = Math.sin(x * .03 + E.t * 1.3) * .55 + Math.cos(y * .04 - E.t) * .55, c = Math.cos(j), s = Math.sin(j);
  return [tx * c - ty * s, tx * s + ty * c];
}

/* ---------- relâmpago com ramificações ---------- */
function bolt(x1, y1, x2, y2, disp, out, depth = 0) {
  if (disp < 2.5 || depth > 6) { out.push([x1, y1, x2, y2]); return; }
  const mx = (x1 + x2) / 2 + rnd(-disp, disp), my = (y1 + y2) / 2 + rnd(-disp, disp);
  bolt(x1, y1, mx, my, disp / 2, out, depth + 1);
  bolt(mx, my, x2, y2, disp / 2, out, depth + 1);
}
function makeBolt(E, len, col) {
  const p = edge(E, 0), ang = Math.atan2(p.ny, p.nx) + rnd(-.7, .7), segs = [], main = [];
  const x2 = p.x + Math.cos(ang) * len, y2 = p.y + Math.sin(ang) * len;
  bolt(p.x, p.y, x2, y2, len * .28, main);
  segs.push(...main.map(s => [...s, 1]));
  for (let b = 0; b < 3; b++) {
    const m = pick(main), a = ang + rnd(-1, 1), l = len * rnd(.25, .5), br = [];
    bolt(m[2], m[3], m[2] + Math.cos(a) * l, m[3] + Math.sin(a) * l, l * .25, br);
    segs.push(...br.map(s => [...s, .5]));
  }
  E.ps.push({ k: "bolt", segs, age: 0, life: rnd(.25, .42), col });
}

/* ---------- tipos de partícula: upd(p,E,dt) -> vivo?, draw(c,p,E) ---------- */
const alive = p => (p.age / p.life) < 1;
const KINDS = {
  flame: {
    blend: "lighter",
    upd(p, E, dt) {
      p.age += dt;
      p.vx += (Math.sin(E.t * p.f + p.y * .045 + p.ph) * p.turb + p.ax) * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy *= 1 - .25 * dt;
      return alive(p);
    },
    draw(c, p, E) {
      const u = p.age / p.life, r = E.ramp, s = p.size * (1 - u * .55) * 2;
      c.globalAlpha = clamp((1 - u) * p.a * Math.min(1, u * 14), 0, 1);
      const w = s * (p.wide || .7), h = s * (p.tall || 1.9), sway = Math.sin(E.t * p.f + p.ph) * w * .18;
      c.drawImage(r[Math.min(15, (u * 16) | 0)], p.x - w / 2 + sway * u, p.y - h * .7, w, h);
    }
  },
  ember: {
    blend: "lighter",
    upd(p, E, dt) { p.age += dt; p.vx += Math.sin(E.t * 3 + p.ph) * 40 * dt; p.x += p.vx * dt; p.y += p.vy * dt; return alive(p); },
    draw(c, p, E) {
      const u = p.age / p.life, s = p.size * 5 * (1 - u * .5);
      c.globalAlpha = clamp((1 - u) * (.55 + .45 * Math.sin(E.t * 22 + p.ph)), 0, 1);
      c.drawImage(sprite(p.col, .2), p.x - s / 2, p.y - s / 2, s, s);
    }
  },
  smoke: {
    blend: "source-over",
    upd(p, E, dt) { p.age += dt; p.vx += Math.sin(E.t * .9 + p.ph) * 18 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.size += p.grow * dt; return alive(p); },
    draw(c, p) {
      const u = p.age / p.life, s = p.size * 2;
      c.globalAlpha = p.a * Math.sin(u * Math.PI);
      c.drawImage(sprite(p.col, .1), p.x - s / 2, p.y - s / 2, s, s);
    }
  },
  glow: {   // luz suave genérica (névoa, nebulosa, brilho)
    blend: "lighter",
    upd(p, E, dt) { p.age += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.size += (p.grow || 0) * dt; return alive(p); },
    draw(c, p) {
      const u = p.age / p.life, s = p.size * 2;
      c.globalAlpha = p.a * Math.sin(u * Math.PI);
      c.drawImage(sprite(p.col, .25), p.x - s / 2, p.y - s / 2, s, s);
    }
  },
  drop: {
    blend: "source-over",
    upd(p, E, dt) {
      p.age += dt; p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.splash && p.vy > 0 && p.y > E.R.y + E.R.h + rnd(0, 10)) { p.age = p.life; if (p.splash) E.ps.push({ k: "ripple", x: p.x, y: E.R.y + E.R.h + rnd(2, 10), r: 2, age: 0, life: .7, col: p.col }); }
      return alive(p);
    },
    draw(c, p) {
      const u = p.age / p.life, r = p.size, sp = Math.hypot(p.vx, p.vy) || 1;
      c.globalAlpha = clamp(1 - u * u, 0, 1);
      const [R, G, B] = p.col;
      c.strokeStyle = `rgba(${R},${G},${B},.45)`; c.lineWidth = r * .8; c.lineCap = "round";
      c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x - p.vx / sp * r * 2.6, p.y - p.vy / sp * r * 2.6); c.stroke();
      c.fillStyle = `rgba(${R},${G},${B},.85)`;
      c.beginPath(); c.arc(p.x, p.y, r, 0, TAU); c.fill();
      c.fillStyle = "rgba(255,255,255,.8)";
      c.beginPath(); c.arc(p.x - r * .3, p.y - r * .35, r * .35, 0, TAU); c.fill();
    }
  },
  bubble: {
    blend: "lighter",
    upd(p, E, dt) { p.age += dt; p.x += Math.sin(E.t * 2.4 + p.ph) * 14 * dt; p.y += p.vy * dt; return alive(p); },
    draw(c, p) {
      const u = p.age / p.life, r = p.size;
      c.globalAlpha = clamp(Math.sin(u * Math.PI) * 1.2, 0, 1);
      c.strokeStyle = "rgba(210,245,255,.9)"; c.lineWidth = 1.2;
      c.beginPath(); c.arc(p.x, p.y, r, 0, TAU); c.stroke();
      c.fillStyle = "rgba(120,210,255,.18)"; c.fill();
      c.strokeStyle = "rgba(255,255,255,.95)"; c.lineWidth = 1.4;
      c.beginPath(); c.arc(p.x, p.y, r * .65, Math.PI * 1.1, Math.PI * 1.55); c.stroke();
    }
  },
  ripple: {
    blend: "lighter",
    upd(p, E, dt) { p.age += dt; p.r += (p.sp || 30) * dt; return alive(p); },
    draw(c, p) {
      const u = p.age / p.life, [R, G, B] = p.col;
      c.globalAlpha = (1 - u) * .8; c.strokeStyle = `rgb(${R},${G},${B})`; c.lineWidth = 1.5;
      c.beginPath(); c.ellipse(p.x, p.y, p.r, p.r * .38, 0, 0, TAU); c.stroke();
    }
  },
  streak: {   // fio de vento com rastro
    blend: "lighter",
    upd(p, E, dt) {
      p.age += dt;
      const [fx, fy] = flow(E, p.x, p.y);
      let vx = fx * p.sp, vy = fy * p.sp;
      if (inCard(E, p.x, p.y, -4)) { vx += (p.x < E.R.x + E.R.w / 2 ? -1 : 1) * 120; }
      p.x += vx * dt; p.y += vy * dt;
      p.t += dt; if (p.t > .03) { p.t = 0; p.h.push([p.x, p.y]); if (p.h.length > p.n) p.h.shift(); }
      return alive(p);
    },
    draw(c, p) {
      const u = p.age / p.life, fade = Math.sin(u * Math.PI), h = p.h;
      c.lineCap = "round";
      for (let i = 1; i < h.length; i++) {
        const k = i / h.length;
        c.globalAlpha = k * k * fade * .7; c.lineWidth = .6 + k * p.w;
        c.strokeStyle = p.col;
        c.beginPath(); c.moveTo(h[i - 1][0], h[i - 1][1]); c.lineTo(h[i][0], h[i][1]); c.stroke();
      }
    }
  },
  leaf: {     // folha/pétala/detrito levado pelo vento
    blend: "source-over",
    upd(p, E, dt) {
      p.age += dt;
      const [fx, fy] = flow(E, p.x, p.y);
      p.x += fx * p.sp * dt; p.y += fy * p.sp * dt + 10 * dt; p.rot += p.vr * dt;
      return alive(p);
    },
    draw(c, p) { drawLeaf(c, p, Math.sin(p.age / p.life * Math.PI)); }
  },
  petal: {
    blend: "source-over",
    upd(p, E, dt) {
      p.age += dt; p.rot += p.vr * dt;
      p.x += (Math.sin(E.t * 1.3 + p.ph) * 28 + p.wind) * dt; p.y += p.vy * dt;
      return alive(p) && p.y < E.R.y + E.R.h + E.bleed + 20;
    },
    draw(c, p) { drawPetal(c, p, E_alpha(p)); }
  },
  snow: {
    blend: "source-over",
    upd(p, E, dt) { p.age += dt; p.rot += p.vr * dt; p.x += Math.sin(E.t * 1.1 + p.ph) * 18 * dt; p.y += p.vy * dt; return alive(p); },
    draw(c, p) {
      const u = p.age / p.life;
      c.globalAlpha = clamp(Math.sin(u * Math.PI) * 1.4, 0, 1) * p.a;
      c.strokeStyle = c.fillStyle = "#eaf8ff"; c.lineWidth = 1;
      if (p.size < 2.6) { c.beginPath(); c.arc(p.x, p.y, p.size * .6, 0, TAU); c.fill(); return; }
      c.save(); c.translate(p.x, p.y); c.rotate(p.rot); c.beginPath();
      for (let i = 0; i < 3; i++) {
        const a = i * Math.PI / 3, dx = Math.cos(a) * p.size, dy = Math.sin(a) * p.size;
        c.moveTo(-dx, -dy); c.lineTo(dx, dy);
        for (const s of [-1, 1]) { const bx = dx * .55 * s, by = dy * .55 * s; c.moveTo(bx, by); c.lineTo(bx + Math.cos(a + 1) * p.size * .3 * s, by + Math.sin(a + 1) * p.size * .3 * s); }
      }
      c.stroke(); c.restore();
    }
  },
  glint: {    // brilho em cruz que pisca
    blend: "lighter",
    upd(p, E, dt) { p.age += dt; if (p.vy) p.y += p.vy * dt; return alive(p); },
    draw(c, p, E) {
      const u = p.age / p.life, a = Math.sin(u * Math.PI), s = p.size * (.4 + a);
      const col = p.hue != null ? `hsl(${(p.hue + E.t * 60) % 360} 100% 70%)` : p.col;
      c.globalAlpha = a; c.strokeStyle = col; c.lineWidth = 1.2; c.lineCap = "round";
      c.beginPath(); c.moveTo(p.x - s, p.y); c.lineTo(p.x + s, p.y); c.moveTo(p.x, p.y - s); c.lineTo(p.x, p.y + s); c.stroke();
      c.globalAlpha = a * .9; c.fillStyle = "#fff"; c.beginPath(); c.arc(p.x, p.y, s * .22, 0, TAU); c.fill();
    }
  },
  debris: {
    blend: "source-over",
    upd(p, E, dt) { p.age += dt; p.vy += 460 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt; return alive(p); },
    draw(c, p) {
      const u = p.age / p.life;
      c.globalAlpha = clamp(1 - u * u * u, 0, 1);
      c.save(); c.translate(p.x, p.y); c.rotate(p.rot); c.fillStyle = p.col; c.beginPath();
      p.shape.forEach(([a, r], i) => { const x = Math.cos(a) * r * p.size, y = Math.sin(a) * r * p.size; i ? c.lineTo(x, y) : c.moveTo(x, y); });
      c.closePath(); c.fill();
      c.fillStyle = "rgba(255,255,255,.18)"; c.fill(); c.restore();
    }
  },
  bolt: {
    blend: "lighter",
    upd(p, E, dt) { p.age += dt; return alive(p); },
    draw(c, p, E) {
      const u = p.age / p.life, a = (1 - u) * (Math.random() < .25 ? .35 : 1);
      c.lineCap = "round"; c.lineJoin = "round";
      for (const [w, col, al] of [[14, p.col[1], .3], [6, p.col[0], .7], [2.4, "#ffffff", 1]]) {
        c.globalAlpha = Math.min(1, a * al); c.strokeStyle = col;
        for (const s of p.segs) { c.lineWidth = w * s[4]; c.beginPath(); c.moveTo(s[0], s[1]); c.lineTo(s[2], s[3]); c.stroke(); }
      }
    }
  },
  arc: {     // faísca curta que corre pela borda
    blend: "lighter",
    upd(p, E, dt) { p.age += dt; return alive(p); },
    draw(c, p) {
      c.globalAlpha = (1 - p.age / p.life) * .9; c.strokeStyle = p.col; c.lineWidth = 1.2;
      c.beginPath();
      p.pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y));
      c.stroke();
    }
  },
  star: {
    blend: "lighter",
    upd(p, E, dt) { p.age += dt; return alive(p); },
    draw(c, p, E) {
      const u = p.age / p.life, a = Math.sin(u * Math.PI) * (.6 + .4 * Math.sin(E.t * p.tw + p.ph));
      c.globalAlpha = clamp(a, 0, 1); c.fillStyle = p.col;
      c.beginPath(); c.arc(p.x, p.y, p.size, 0, TAU); c.fill();
      if (p.size > 1.3) { c.globalAlpha = clamp(a * .35, 0, 1); c.drawImage(sprite([200, 210, 255]), p.x - p.size * 4, p.y - p.size * 4, p.size * 8, p.size * 8); }
    }
  },
  shoot: {
    blend: "lighter",
    upd(p, E, dt) { p.age += dt; p.x += p.vx * dt; p.y += p.vy * dt; return alive(p); },
    draw(c, p) {
      const u = p.age / p.life, sp = Math.hypot(p.vx, p.vy), tx = p.x - p.vx / sp * 90, ty = p.y - p.vy / sp * 90;
      const g = c.createLinearGradient(p.x, p.y, tx, ty);
      g.addColorStop(0, "rgba(255,255,255,.95)"); g.addColorStop(1, "rgba(120,160,255,0)");
      c.globalAlpha = Math.sin(u * Math.PI); c.strokeStyle = g; c.lineWidth = 1.8; c.lineCap = "round";
      c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(tx, ty); c.stroke();
    }
  },
  glyphs: {   // coluna de chuva digital
    blend: "lighter",
    upd(p, E, dt) {
      p.age += dt; p.y += p.vy * dt;
      p.t += dt; if (p.t > .09) { p.t = 0; p.ch = p.ch.map(c => Math.random() < .25 ? pick(GLYPHS) : c); }
      return p.y - p.ch.length * 13 < E.R.y + E.R.h + E.bleed + 10 && alive(p);
    },
    draw(c, p) {
      c.font = "12px ui-monospace,Consolas,monospace"; c.textAlign = "center";
      for (let i = 0; i < p.ch.length; i++) {
        const y = p.y - i * 13, k = 1 - i / p.ch.length;
        c.globalAlpha = i === 0 ? 1 : k * k * .85;
        c.fillStyle = i === 0 ? "#d8ffe3" : "#1dff6a";
        c.fillText(p.ch[i], p.x, y);
      }
    }
  },
  drip: {    // escorre da borda de cima (ácido e sangue)
    blend: "source-over",
    upd(p, E, dt) {
      if (p.phase === 0) {
        p.len += p.gs * dt; p.gs *= 1 - .35 * dt;
        if (p.len >= p.max) { p.phase = 1; p.y = E.R.y + p.len; p.vy = 20; }
      } else {
        p.vy += 520 * dt; p.y += p.vy * dt;
        if (p.y > E.R.y + E.R.h + 4) {
          for (let i = 0; i < 4; i++) E.ps.push({ k: "drop", x: p.x, y: E.R.y + E.R.h, vx: rnd(-50, 50), vy: -rnd(40, 120), g: 420, size: rnd(1.2, 2.2), age: 0, life: .6, col: p.col });
          return false;
        }
      }
      return true;
    },
    draw(c, p, E) {
      const [R, G, B] = p.col, r = p.r;
      c.fillStyle = c.strokeStyle = `rgb(${R},${G},${B})`;
      if (p.phase === 0) {
        c.lineWidth = r * .9; c.lineCap = "round";
        c.beginPath(); c.moveTo(p.x, E.R.y); c.lineTo(p.x, E.R.y + p.len); c.stroke();
        c.beginPath(); c.arc(p.x, E.R.y + p.len, r * 1.25, 0, TAU); c.fill();
        c.fillStyle = "rgba(255,255,255,.55)"; c.beginPath(); c.arc(p.x - r * .4, E.R.y + p.len - r * .4, r * .4, 0, TAU); c.fill();
      } else {
        c.beginPath(); c.moveTo(p.x, p.y - r * 3.2); c.quadraticCurveTo(p.x + r, p.y - r * .5, p.x, p.y + r); c.quadraticCurveTo(p.x - r, p.y - r * .5, p.x, p.y - r * 3.2); c.fill();
        c.beginPath(); c.arc(p.x, p.y, r * 1.1, 0, TAU); c.fill();
        c.fillStyle = "rgba(255,255,255,.5)"; c.beginPath(); c.arc(p.x - r * .35, p.y - r * .3, r * .38, 0, TAU); c.fill();
      }
    }
  },
  icicle: {
    blend: "source-over",
    upd(p, E, dt) {
      if (p.fall) { p.vy += 500 * dt; p.fy += p.vy * dt; if (p.fy > E.R.h) return false; }
      else if (Math.random() < dt * .05) { p.fall = true; p.vy = 0; p.fy = p.len; }
      return true;
    },
    draw(c, p, E) {
      const x = p.x, y = E.R.y, w = p.w, l = p.len;
      const g = c.createLinearGradient(x, y, x, y + l);
      g.addColorStop(0, "rgba(220,245,255,.95)"); g.addColorStop(.6, "rgba(150,215,255,.75)"); g.addColorStop(1, "rgba(235,252,255,.95)");
      c.globalAlpha = 1; c.fillStyle = g;
      c.beginPath(); c.moveTo(x - w, y); c.lineTo(x + w, y); c.lineTo(x + w * .15, y + l); c.lineTo(x - w * .15, y + l); c.closePath(); c.fill();
      c.strokeStyle = "rgba(255,255,255,.85)"; c.lineWidth = 1; c.beginPath(); c.moveTo(x - w * .35, y + 1); c.lineTo(x - w * .05, y + l * .85); c.stroke();
      if (p.fall) { c.fillStyle = "rgba(190,235,255,.9)"; c.beginPath(); c.arc(x, y + p.fy, 2, 0, TAU); c.fill(); }
    }
  },
  rain: {
    blend: "source-over",
    upd(p, E, dt) {
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.y > E.R.y + E.R.h + E.bleed) return false;
      // bateu na borda de cima da janela: respinga
      if (p.vy > 0 && p.y > E.R.y - 1 && p.y < E.R.y + 12 && p.x > E.R.x && p.x < E.R.x + E.R.w) {
        for (let i = 0; i < 3; i++) E.ps.push({ k: "drop", x: p.x, y: E.R.y, vx: rnd(-40, 40), vy: -rnd(50, 110), g: 480, size: 1.1, age: 0, life: .4, col: [190, 215, 255] });
        return false;
      }
      return !inCard(E, p.x, p.y, 2);
    },
    draw(c, p) {
      c.globalAlpha = p.a; c.strokeStyle = "rgba(190,215,255,.9)"; c.lineWidth = 1; c.lineCap = "round";
      c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x - p.vx * .035, p.y - p.vy * .035); c.stroke();
    }
  },
  slice: {   // falha de vídeo
    blend: "lighter",
    upd(p, E, dt) { p.age += dt; return alive(p); },
    draw(c, p) { c.globalAlpha = (1 - p.age / p.life) * .8; c.fillStyle = p.col; c.fillRect(p.x, p.y, p.w, p.h); }
  }
};
const GLYPHS = "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾅﾆﾇﾈﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾗﾘﾜ0123456789".split("");
const E_alpha = p => Math.sin(p.age / p.life * Math.PI);

function drawLeaf(c, p, a) {
  c.globalAlpha = clamp(a * 1.5, 0, 1);
  c.save(); c.translate(p.x, p.y); c.rotate(p.rot); c.scale(1, Math.cos(p.age * 3 + p.ph) * .6 + .4);
  c.fillStyle = p.col; c.beginPath();
  c.moveTo(-p.size, 0); c.quadraticCurveTo(0, -p.size * .7, p.size, 0); c.quadraticCurveTo(0, p.size * .7, -p.size, 0); c.fill();
  c.strokeStyle = "rgba(0,0,0,.25)"; c.lineWidth = .8; c.beginPath(); c.moveTo(-p.size, 0); c.lineTo(p.size, 0); c.stroke();
  c.restore();
}
function drawPetal(c, p, a) {
  c.globalAlpha = clamp(a * 1.6, 0, .92);
  c.save(); c.translate(p.x, p.y); c.rotate(p.rot); c.scale(Math.abs(Math.cos(p.age * 2.2 + p.ph)) * .75 + .25, 1);
  const s = p.size, g = c.createLinearGradient(0, -s, 0, s);
  g.addColorStop(0, p.col); g.addColorStop(1, "#ffe4ec");
  c.fillStyle = g; c.beginPath();
  c.moveTo(0, -s); c.bezierCurveTo(s * .95, -s * .6, s * .8, s * .7, 0, s); c.bezierCurveTo(-s * .8, s * .7, -s * .95, -s * .6, 0, -s);
  c.moveTo(-s * .18, -s); c.lineTo(0, -s * .72); c.lineTo(s * .18, -s);
  c.fill(); c.restore();
}

/* ---------- sistemas: o que cada borda cria a cada instante ---------- */
// rate = partículas por segundo a cada 100 px de perímetro
function emit(E, dt, name, rate, fn) {
  E.acc[name] = (E.acc[name] || 0) + rate * (E.P / 100) * dt;
  let n = 0;
  while (E.acc[name] >= 1 && n++ < 12) { E.acc[name]--; fn(); }
  if (E.acc[name] > 12) E.acc[name] = 0;
}
function flames(E, dt, o = {}) {
  const { rate = 20, up = 1, size = [12, 22], life = [.8, 1.5], turb = 55, a = .8, wide, tall } = o;
  emit(E, dt, "flame", rate, () => {
    const p = edge(E, rnd(0, 7)), top = p.side === "t" ? 1 : p.side === "b" ? .32 : .8;
    E.ps.push({ k: "flame", x: p.x, y: p.y, vx: p.nx * rnd(0, 26) + rnd(-12, 12), vy: -rnd(80, 150) * up * top, ax: p.nx * 18,
      size: rnd(...size) * (p.side === "b" ? .8 : 1), life: rnd(...life) * (.6 + .4 * top), age: 0, f: rnd(2, 5), ph: rnd(0, TAU), turb, a, wide, tall });
  });
}
function embers(E, dt, rate, cols, o = {}) {
  emit(E, dt, "ember", rate, () => {
    const p = edge(E, rnd(0, 10));
    E.ps.push({ k: "ember", x: p.x, y: p.y, vx: p.nx * rnd(0, 30) + rnd(-15, 15), vy: -rnd(40, 130), size: rnd(1, 2.6), life: rnd(1.3, 3), age: 0, ph: rnd(0, TAU), col: pick(cols) });
  });
}
function smoke(E, dt, rate, col, a = .1, grow = 14) {
  emit(E, dt, "smoke", rate, () => {
    const p = edge(E, rnd(6, 20));
    E.ps.push({ k: "smoke", x: p.x, y: p.y, vx: p.nx * rnd(0, 14), vy: -rnd(18, 40), size: rnd(14, 26), grow, life: rnd(2, 3.6), age: 0, ph: rnd(0, TAU), col, a });
  });
}
function sparkles(E, dt, rate, o = {}) {
  emit(E, dt, "glint", rate, () => {
    const p = edge(E, rnd(-2, 12));
    E.ps.push({ k: "glint", x: p.x, y: p.y, size: rnd(2.5, 6), life: rnd(.5, 1.1), age: 0, col: o.col || "#fff", hue: o.hue ? rnd(0, 360) : null });
  });
}
function comet(c, E, o) {
  const P = E.P, head = (E.t * o.speed) % P, n = 90;
  c.globalCompositeOperation = "lighter";
  for (const off of o.heads) for (let i = 0; i < n; i++) {
    const s = head + off * P - i * 2.4, p = at(E.R, s), k = 1 - i / n, r = 3.4 * k + .5;
    const col = o.hue ? `hsl(${(s / P * 360 + E.t * 50) % 360} 100% 62%)` : o.color;
    c.globalAlpha = k * k * .75; c.fillStyle = col;
    c.beginPath(); c.arc(p.x + p.nx * (E.outside ? 2 : -2), p.y + p.ny * (E.outside ? 2 : -2), r, 0, TAU); c.fill();
    if (i === 0) { c.globalAlpha = .9; c.drawImage(sprite(o.hue ? [255, 255, 255] : o.rgb, .25), p.x - 16, p.y - 16, 32, 32); }
  }
}

const SYSTEMS = {
  fire(E, dt) { flames(E, dt); embers(E, dt, 5, [[255, 190, 70], [255, 120, 30]]); smoke(E, dt, 1.6, [60, 55, 55], .09); },
  blueflame(E, dt) { flames(E, dt, { size: [11, 20] }); embers(E, dt, 5, [[150, 210, 255], [90, 150, 255]]); smoke(E, dt, 1, [40, 50, 90], .08); },
  soulfire(E, dt) { flames(E, dt, { up: 1.15, turb: 70 }); embers(E, dt, 6, [[150, 255, 190], [90, 255, 150]]); smoke(E, dt, 1.2, [30, 70, 55], .09); },
  lava(E, dt) {
    flames(E, dt, { rate: 9, up: .55, size: [16, 28], life: [1, 1.8], turb: 20, wide: .9, tall: 1.4 });
    embers(E, dt, 7, [[255, 140, 40], [255, 80, 20]]); smoke(E, dt, 2, [30, 18, 16], .16, 20);
    emit(E, dt, "blob", 1.4, () => { const p = edge(E, 0); E.ps.push({ k: "ember", x: p.x, y: p.y, vx: p.nx * rnd(10, 60), vy: -rnd(80, 190), size: rnd(2.5, 4.5), life: rnd(.9, 1.5), age: 0, ph: rnd(0, TAU), col: [255, 170, 60] }); });
  },
  aura(E, dt) {
    flames(E, dt, { rate: 16, up: 1.5, size: [10, 18], life: [.9, 1.6], turb: 18, a: .65, wide: .55, tall: 2.4 });
    sparkles(E, dt, 2.2, { col: E.accHex });
  },
  water(E, dt) {
    emit(E, dt, "drop", 3.2, () => {
      const p = edge(E, 1);
      E.ps.push({ k: "drop", x: p.x, y: p.y, vx: p.nx * rnd(10, 70) + rnd(-15, 15), vy: p.ny * rnd(10, 60) - rnd(50, 120), g: 380, size: rnd(1.4, 3), age: 0, life: rnd(1, 1.7), col: [140, 215, 255], splash: true });
    });
    emit(E, dt, "bubble", 3, () => { const p = edge(E, rnd(0, 14)); E.ps.push({ k: "bubble", x: p.x, y: p.y, vy: -rnd(18, 45), size: rnd(2, 6), age: 0, life: rnd(2, 4), ph: rnd(0, TAU) }); });
    emit(E, dt, "ripple", 1.3, () => { const p = edge(E, 2); E.ps.push({ k: "ripple", x: p.x, y: p.y, r: 2, sp: rnd(18, 34), age: 0, life: rnd(.9, 1.6), col: [150, 225, 255] }); });
    sparkles(E, dt, 1.5, { col: "#bff3ff" });
  },
  wind(E, dt) {
    emit(E, dt, "streak", 5, () => {
      const p = edge(E, rnd(2, E.outside ? E.bleed * .8 : 8));
      E.ps.push({ k: "streak", x: p.x, y: p.y, sp: rnd(90, 170), h: [], t: 0, n: (rnd(10, 18)) | 0, w: rnd(1.5, 2.6), age: 0, life: rnd(1.8, 3), col: pick(["#eaf8ff", "#bdeeff", "#d6fff4"]) });
    });
    emit(E, dt, "leaf", 1.1, () => {
      const p = edge(E, rnd(4, 20));
      E.ps.push({ k: "leaf", x: p.x, y: p.y, sp: rnd(70, 130), size: rnd(3, 6), rot: rnd(0, TAU), vr: rnd(-6, 6), ph: rnd(0, TAU), age: 0, life: rnd(2.5, 4), col: pick(["#7cb342", "#a5c85a", "#c9b26b", "#8bc34a"]) });
    });
  },
  earth(E, dt) {
    emit(E, dt, "debris", 4, () => {
      const p = edge(E, rnd(0, 8)), n = 4 + ((Math.random() * 2) | 0);
      E.ps.push({ k: "debris", x: p.x, y: p.y, vx: p.nx * rnd(10, 60) + rnd(-25, 25), vy: -rnd(60, 190), size: rnd(2.5, 6), rot: 0, vr: rnd(-7, 7), age: 0, life: rnd(1, 1.8),
        col: pick(["#6d5a3c", "#8a6e45", "#5b4a33", "#7a7a72", "#4d6b36"]), shape: Array.from({ length: n }, (_, i) => [i / n * TAU + rnd(-.3, .3), rnd(.6, 1.1)]) });
    });
    smoke(E, dt, 3, [110, 85, 55], .16, 18);
    emit(E, dt, "leaf", 1.6, () => { const p = edge(E, rnd(2, 14)); E.ps.push({ k: "leaf", x: p.x, y: p.y, sp: rnd(40, 80), size: rnd(3, 5.5), rot: rnd(0, TAU), vr: rnd(-4, 4), ph: rnd(0, TAU), age: 0, life: rnd(2.5, 4), col: pick(["#6aa84f", "#8bbd4d", "#a37a3f"]) }); });
  },
  lightning(E, dt) {
    E.next -= dt;
    if (E.next <= 0) { E.next = rnd(.5, 1.8); makeBolt(E, rnd(80, E.outside ? 170 : 90), ["#fff59d", "#a066ff"]); if (Math.random() < .35) makeBolt(E, rnd(50, 110), ["#fff59d", "#a066ff"]); }
    emit(E, dt, "arc", 7, () => {
      const p = edge(E, 0), tx = -p.ny, ty = p.nx, L = rnd(18, 44), pts = [], d = (E.outside ? 1 : -1) * rnd(0, 3);
      for (let i = 0; i <= 7; i++) pts.push([p.x + tx * L * i / 7 + p.nx * (d + rnd(-4, 4)), p.y + ty * L * i / 7 + p.ny * (d + rnd(-4, 4))]);
      E.ps.push({ k: "arc", pts, age: 0, life: rnd(.05, .12), col: pick(["#fff7a8", "#c9a6ff", "#ffffff"]) });
    });
  },
  storm(E, dt) {
    E.next -= dt;
    if (E.next <= 0) { E.next = rnd(1.2, 3.4); makeBolt(E, rnd(90, E.outside ? 170 : 90), ["#e6f0ff", "#6f9bff"]); }
    emit(E, dt, "rain", 22, () => {
      if (Math.random() < .6) { const s = strip(E); E.ps.push({ k: "rain", x: s.x, y: E.R.y - E.bleed * .5 - rnd(0, 20), vx: -70, vy: rnd(480, 620), a: rnd(.3, .6) }); }
      else E.ps.push({ k: "rain", x: rnd(E.R.x - E.bleed, E.R.x + E.R.w + E.bleed), y: E.R.y - E.bleed, vx: -70, vy: rnd(480, 620), a: rnd(.3, .6) });
    });
    emit(E, dt, "cloud", 1.8, () => { const p = at(E.R, rnd(0, E.R.w)); E.ps.push({ k: "smoke", x: p.x, y: p.y - (E.outside ? 8 : -4), vx: rnd(-12, 12), vy: rnd(-3, 3), size: rnd(26, 46), grow: 4, life: rnd(3, 5), age: 0, ph: rnd(0, TAU), col: [70, 80, 105], a: .24 }); });
    emit(E, dt, "splash", 2, () => { const p = at(E.R, E.R.h + E.R.w + rnd(0, E.R.w)); E.ps.push({ k: "ripple", x: p.x, y: p.y + (E.outside ? 3 : -3), r: 1, sp: 22, age: 0, life: .7, col: [190, 215, 255] }); });
  },
  ice(E, dt) {
    emit(E, dt, "snow", 4.2, () => {
      const x = rnd(E.R.x - E.bleed, E.R.x + E.R.w + E.bleed), sz = rnd(1.6, 5.2);
      E.ps.push({ k: "snow", x, y: E.R.y - E.bleed - 6, vy: rnd(20, 48) * (1 + sz / 8), size: sz, rot: rnd(0, TAU), vr: rnd(-1.5, 1.5), ph: rnd(0, TAU), a: rnd(.55, .95), age: 0, life: (E.R.h + E.bleed * 2 + 12) / 36 });
    });
    emit(E, dt, "glow", 3, () => { const p = edge(E, rnd(4, 14)); E.ps.push({ k: "glow", x: p.x, y: p.y, vx: p.nx * 8, vy: rnd(6, 16), size: rnd(18, 32), grow: 8, life: rnd(2.2, 3.6), age: 0, a: .1, col: [190, 230, 255] }); });
    sparkles(E, dt, 3.6, { col: "#d8f6ff" });
  },
  shadow(E, dt) {
    smoke(E, dt, 6, [8, 0, 18], .42, 22);
    emit(E, dt, "glow", 4, () => { const p = edge(E, rnd(2, 14)); E.ps.push({ k: "glow", x: p.x, y: p.y, vx: p.nx * rnd(0, 14), vy: -rnd(18, 46), size: rnd(10, 22), grow: 6, life: rnd(1.3, 2.4), age: 0, a: .22, col: [140, 60, 255] }); });
    embers(E, dt, 3, [[180, 110, 255], [120, 60, 220]]);
  },
  sakura(E, dt) {
    emit(E, dt, "petal", 2.6, () => {
      E.ps.push({ k: "petal", x: rnd(E.R.x - E.bleed, E.R.x + E.R.w + E.bleed), y: E.R.y - E.bleed - 8, vy: rnd(24, 52), wind: rnd(-6, 18), size: rnd(4, 7.5), rot: rnd(0, TAU), vr: rnd(-2, 2), ph: rnd(0, TAU), age: 0, life: (E.R.h + E.bleed * 2 + 20) / 30, col: pick(["#ffb7c9", "#ff9fba", "#ffc9d7", "#ff8fb1"]) });
    });
    sparkles(E, dt, 1.2, { col: "#ffe1ec" });
  },
  galaxy(E, dt) {
    emit(E, dt, "star", 9, () => {
      const p = edge(E, rnd(-4, E.outside ? E.bleed : 22)), s = E.outside ? 1 : 0;
      E.ps.push({ k: "star", x: p.x + rnd(-8, 8), y: p.y + rnd(-8, 8), size: rnd(.7, 2.2), tw: rnd(3, 9), ph: rnd(0, TAU), age: 0, life: rnd(1.5, 4), col: pick(["#ffffff", "#cfd8ff", "#ffd9f5", "#bff4ff"]) });
    });
    emit(E, dt, "glow", 1.4, () => { const p = edge(E, rnd(0, 24)); E.ps.push({ k: "glow", x: p.x, y: p.y, vx: rnd(-8, 8), vy: rnd(-8, 8), size: rnd(26, 46), grow: 4, life: rnd(3, 5), age: 0, a: .1, col: pick([[120, 60, 255], [255, 80, 200], [60, 170, 255]]) }); });
    E.next -= dt;
    if (E.next <= 0) { E.next = rnd(1.6, 3.6); const x = rnd(E.R.x - E.bleed, E.R.x + E.R.w * .6), y = E.R.y - E.bleed; E.ps.push({ k: "shoot", x, y, vx: 420, vy: 230, age: 0, life: .75 }); }
  },
  matrix(E, dt) {
    emit(E, dt, "glyphs", 2.6, () => {
      const s = strip(E), n = 6 + ((Math.random() * 9) | 0);
      E.ps.push({ k: "glyphs", x: s.x, y: E.R.y - E.bleed - 4, vy: rnd(70, 150), t: 0, age: 0, life: 99, ch: Array.from({ length: n }, () => pick(GLYPHS)) });
    });
  },
  acid(E, dt) {
    emit(E, dt, "drip", .3, () => { const x = rnd(E.R.x + 8, E.R.x + E.R.w - 8); E.ps.push({ k: "drip", x, phase: 0, len: 2, max: rnd(10, 46), gs: rnd(9, 18), y: 0, vy: 0, r: rnd(2.2, 3.4), col: pick([[140, 255, 60], [110, 230, 40], [190, 255, 90]]) }); });
    emit(E, dt, "bubble", 2.4, () => { const p = edge(E, rnd(0, 10)); E.ps.push({ k: "bubble", x: p.x, y: p.y, vy: -rnd(14, 36), size: rnd(2, 5), age: 0, life: rnd(1.6, 3), ph: rnd(0, TAU) }); });
    emit(E, dt, "glow", 3, () => { const p = edge(E, rnd(2, 12)); E.ps.push({ k: "glow", x: p.x, y: p.y, vx: p.nx * 6, vy: -rnd(8, 20), size: rnd(14, 26), grow: 6, life: rnd(1.6, 2.8), age: 0, a: .16, col: [120, 255, 40] }); });
  },
  blood(E, dt) {
    emit(E, dt, "drip", .36, () => { const x = rnd(E.R.x + 8, E.R.x + E.R.w - 8); E.ps.push({ k: "drip", x, phase: 0, len: 2, max: rnd(14, 64), gs: rnd(6, 13), y: 0, vy: 0, r: rnd(2.4, 3.8), col: pick([[150, 0, 14], [185, 8, 24], [120, 0, 10]]) }); });
    emit(E, dt, "glow", 2, () => { const p = edge(E, rnd(2, 10)); E.ps.push({ k: "glow", x: p.x, y: p.y, vx: 0, vy: rnd(4, 14), size: rnd(14, 24), grow: 4, life: rnd(1.6, 2.6), age: 0, a: .1, col: [200, 10, 30] }); });
  },
  rainbow(E, dt) { sparkles(E, dt, 5, { hue: true }); },
  gold(E, dt) {
    sparkles(E, dt, 6, { col: "#ffe08a" });
    emit(E, dt, "glow", 2, () => { const p = edge(E, rnd(2, 10)); E.ps.push({ k: "glow", x: p.x, y: p.y, vx: 0, vy: -rnd(4, 14), size: rnd(10, 18), grow: 4, life: rnd(1.2, 2.2), age: 0, a: .16, col: [255, 200, 70] }); });
  },
  glitch(E, dt) {
    emit(E, dt, "slice", 15, () => {
      const p = edge(E, rnd(-4, 12)), horiz = p.side === "t" || p.side === "b";
      E.ps.push({ k: "slice", x: p.x, y: p.y, w: horiz ? rnd(20, 90) : rnd(2, 6), h: horiz ? rnd(2, 5) : rnd(14, 60), age: 0, life: rnd(.06, .22), col: pick(["#00f0ff", "#ff2bd6", "#ffffff", "#00f0ff", "#ff2bd6"]) });
    });
  }
};
const POST = {
  rainbow(c, E) { comet(c, E, { speed: 170, hue: true, heads: [0, .5] }); },
  gold(c, E) { comet(c, E, { speed: 110, color: "#ffd75e", rgb: [255, 215, 94], heads: [0] }); }
};

/* ---------- motor ---------- */
export const FX_FRAMES = Object.keys(SYSTEMS);

export function mountFx(node, frame, { outside = false, accent = "#8b6cff" } = {}) {
  if (!SYSTEMS[frame] || REDUCED.matches) return null;
  const canvas = document.createElement("canvas");
  const bleed = outside ? 70 : 0;
  Object.assign(canvas.style, outside
    ? { position: "fixed", pointerEvents: "none", zIndex: 80 }
    : { position: "absolute", inset: "0", width: "100%", height: "100%", pointerEvents: "none", zIndex: 3 });
  canvas.setAttribute("aria-hidden", "true");
  const host = outside ? node.parentElement : node;
  host.append(canvas);
  const c = canvas.getContext("2d");
  const E = { ps: [], acc: {}, t: 0, next: 1, bleed, outside, R: { x: 0, y: 0, w: 100, h: 100 }, P: 400, accHex: accent, ramp: null };
  const fx = { frame, canvas, host, node, outside, destroy, setAccent };
  let raf = 0, last = 0, dpr = 1, W = 0, H = 0;

  function setAccent(a) {
    E.accHex = a;
    E.ramp = frame === "aura" ? rampOf("aura", a) : FIRE[frame] ? rampOf(frame) : null;
  }
  setAccent(accent);

  function layout() {
    const r = node.getBoundingClientRect();
    if (r.width < 20) return false;
    const w = Math.round(r.width + bleed * 2), h = Math.round(r.height + bleed * 2);
    dpr = Math.min(2, devicePixelRatio || 1);
    if (outside) { canvas.style.left = r.left - bleed + "px"; canvas.style.top = r.top - bleed + "px"; canvas.style.width = w + "px"; canvas.style.height = h + "px"; }
    if (w !== W || h !== H) { E.icicles = null; W = w; H = h; canvas.width = w * dpr; canvas.height = h * dpr; }
    E.R = { x: bleed, y: bleed, w: r.width, h: r.height };
    E.P = 2 * (r.width + r.height);
    return true;
  }

  function frameFn(now) {
    raf = requestAnimationFrame(frameFn);
    const dt = Math.min(.04, (now - last) / 1000 || .016);
    last = now;
    if (!node.isConnected || document.hidden || !node.offsetWidth || !canvas.isConnected) { if (canvas.isConnected) c.clearRect(0, 0, canvas.width, canvas.height); return; }
    if (!layout()) return;
    E.t += dt;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    SYSTEMS[frame](E, dt);
    // atualiza e desenha agrupando por modo de mistura
    let next = 0;
    for (let i = 0; i < E.ps.length; i++) { const p = E.ps[i]; if (KINDS[p.k].upd(p, E, dt)) E.ps[next++] = p; }
    E.ps.length = next;
    if (E.ps.length > 700) E.ps.splice(0, E.ps.length - 700);
    for (const blend of ["source-over", "lighter"]) {
      c.globalCompositeOperation = blend;
      for (const p of E.ps) { const k = KINDS[p.k]; if (k.blend === blend) { c.save(); k.draw(c, p, E); c.restore(); } }
    }
    c.globalAlpha = 1;
    if (frame === "ice") for (const p of E.icicles ||= makeIcicles(E)) { c.save(); if (!KINDS.icicle.upd(p, E, dt)) { p.fall = false; p.fy = 0; p.len = rnd(8, 34); } KINDS.icicle.draw(c, p, E); c.restore(); }
    POST[frame]?.(c, E);
    c.globalCompositeOperation = "source-over"; c.globalAlpha = 1;
  }
  function makeIcicles(E) {
    const out = [], n = Math.max(6, Math.round(E.R.w / 22));
    for (let i = 0; i < n; i++) out.push({ k: "icicle", x: E.R.x + (i + rnd(.15, .85)) * E.R.w / n, w: rnd(2.5, 5), len: rnd(8, 34), fall: false, fy: 0, vy: 0 });
    return out;
  }
  function destroy() { cancelAnimationFrame(raf); canvas.remove(); node._fx = null; }
  raf = requestAnimationFrame(frameFn);
  node._fx = fx;
  return fx;
}
