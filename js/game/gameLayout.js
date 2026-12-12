// Onde cada ilha fica no mar (puro, sem tela nem Firebase, por isso dá para testar).
// Você sempre fica no centro; as outras ilhas giram em volta, em anéis hexagonais:
// 1º anel = 6 ilhas coladas na sua, 2º anel = 12, e assim por diante.
// A ordem é a da criação da conta (a mais antiga fica mais perto), então uma ilha
// nova entra no anel de fora e ninguém "pula" de lugar quando alguém se cadastra.

export const TILT = 0.6;     // achatamento vertical da vista inclinada
export const LAT = 400;      // distância entre ilhas vizinhas (pixels do mundo)
const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];

/** As n primeiras células de uma espiral hexagonal a partir de (0,0). */
export function spiral(n) {
  const out = [[0, 0]];
  for (let k = 1; out.length < n; k++) {
    let q = -k, r = k;
    for (let i = 0; i < 6; i++) for (let j = 0; j < k; j++) { out.push([q, r]); q += DIRS[i][0]; r += DIRS[i][1]; }
  }
  return out.slice(0, n);
}

export const cellPx = (q, r) => [1.5 * LAT * q, Math.sqrt(3) * LAT * (r + q / 2) * TILT];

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
