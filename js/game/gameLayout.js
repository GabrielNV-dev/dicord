// Mapa único de grama em hexágonos (colunas ímpares descem meio hexágono). Puro, dá para testar.
export const TILT = 0.6, S = 46, MAP = 120;
const R3 = Math.sqrt(3);
export const cellPx = (c, r) => [1.5 * S * c, R3 * S * (r + (c & 1) / 2) * TILT];
export function pxCell(x, y) {
  const c0 = Math.round(x / (1.5 * S));
  let best, bd = Infinity;
  for (let c = c0 - 1; c <= c0 + 1; c++) {
    const r = Math.round(y / (R3 * S * TILT) - (c & 1) / 2), [px, py] = cellPx(c, r), d = Math.hypot(x - px, (y - py) / TILT);
    if (d < bd) { bd = d; best = { c, r }; }
  }
  return best;
}
// posição de cada terreno em relação ao Centro: 3x3 primeiro, depois cada anel de expansão até 8x8
export const SLOT_OFF = [];
for (let n = 3, seen = new Set(["0,0"]); n <= 8; n++) {
  const a = -Math.floor((n - 1) / 2);
  for (let r = a; r < a + n; r++) for (let c = a; c < a + n; c++) if (!seen.has(c + "," + r)) { seen.add(c + "," + r); SLOT_OFF.push([c, r]); }
}
/** "" se dá para fundar aqui. Cada base reserva o seu 8x8, então duas nunca se sobrepõem. */
export function foundError(hq, others) {
  if (![hq.c, hq.r].every(v => Number.isInteger(v) && v >= 3 && v <= MAP - 5)) return "Muito perto da borda do mapa.";
  if (others.some(o => o.hq && Math.abs(o.hq.c - hq.c) < 8 && Math.abs(o.hq.r - hq.r) < 8)) return "Muito perto de outra base. Escolha um hexágono mais longe.";
  return "";
}

/** Ordem estável das outras ilhas: conta mais antiga primeiro, desempate pelo uid. */
export const stableOrder = list => [...list].sort((a, b) => (a.createdMs || 0) - (b.createdMs || 0) || (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0));

/** Mapa uid -> [x, y] do centro de cada ilha. `others` já vem em ordem estável. */
export function layout(myUid, others) {
  const cells = spiral(others.length + 1), pos = new Map([[myUid, cellPx(...cells[0])]]);
  others.forEach((o, i) => pos.set(o.uid, cellPx(...cells[i + 1])));
  return pos;
}

/** Cor do dono da ilha (borda do avatar, raio de luz, minimapa). */
export const OWNER_COLORS = ["#4e8cff", "#ff5a5a", "#a66bff", "#ff9a3c", "#3ed67a", "#ffd23f", "#2fd0d0", "#ff6bb5"];
export const ownerColor = uid => {
  let h = 0; for (const ch of String(uid)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return OWNER_COLORS[h % OWNER_COLORS.length];
};
