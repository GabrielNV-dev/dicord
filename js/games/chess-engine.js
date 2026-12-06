/* ==========================================================
   Motor de xadrez (sem tela, sem internet): regras completas.
   - lances legais, xeque, xeque-mate, afogamento
   - roque, en passant, promoção
   - empate por material insuficiente, repetição (3x) e regra dos 50 lances
   - notação SAN (e2e4 -> "e4", "Cf3"...)

   A partida inteira é guardada só como lista de lances ("e2e4", "e7e8q").
   Quem recebe a lista refaz a partida com replay(): assim é impossível
   os dois lados discordarem do tabuleiro.

   Casas: 0 = a1, 7 = h1, 56 = a8, 63 = h8  (índice = linha*8 + coluna).
   Peças: maiúscula = brancas (PNBRQK), minúscula = pretas (pnbrqk).
   ========================================================== */
export const FILES = "abcdefgh";
const KN = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
const KG = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const RD = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const BD = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

export const sqName = s => FILES[s & 7] + ((s >> 3) + 1);
export const sqParse = n => (n.charCodeAt(0) - 97) + (n.charCodeAt(1) - 49) * 8;
export const colorOf = p => (p === p.toUpperCase() ? "w" : "b");
export const kind = p => p.toLowerCase();
export const other = c => (c === "w" ? "b" : "w");
export const moveStr = m => sqName(m.from) + sqName(m.to) + (m.promo || "");

export function startPos() {
  const b = Array(64).fill(null);
  const back = "RNBQKBNR";
  for (let f = 0; f < 8; f++) {
    b[f] = back[f]; b[8 + f] = "P";
    b[48 + f] = "p"; b[56 + f] = back[f].toLowerCase();
  }
  return { board: b, turn: "w", cast: { K: true, Q: true, k: true, q: true }, ep: -1, half: 0, full: 1 };
}

// Só para testes: lê uma posição em notação FEN.
export function fromFen(fen) {
  const [rows, turn, cast = "-", ep = "-", half = "0", full = "1"] = fen.trim().split(/\s+/);
  const board = Array(64).fill(null);
  rows.split("/").forEach((row, i) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) f += +ch;
      else board[(7 - i) * 8 + f++] = ch;
    }
  });
  return {
    board, turn, ep: ep === "-" ? -1 : sqParse(ep), half: +half, full: +full,
    cast: { K: cast.includes("K"), Q: cast.includes("Q"), k: cast.includes("k"), q: cast.includes("q") }
  };
}

/* ---------- ataques e xeque ---------- */
export function attacked(pos, s, by) {
  const b = pos.board, f = s & 7, r = s >> 3;
  const at = (ff, rr) => (ff >= 0 && ff < 8 && rr >= 0 && rr < 8 ? b[rr * 8 + ff] : null);
  const w = by === "w";
  const [P, N, B, R, Q, K] = w ? ["P", "N", "B", "R", "Q", "K"] : ["p", "n", "b", "r", "q", "k"];
  const pr = w ? r - 1 : r + 1;
  if (at(f - 1, pr) === P || at(f + 1, pr) === P) return true;
  for (const [df, dr] of KN) if (at(f + df, r + dr) === N) return true;
  for (const [df, dr] of KG) if (at(f + df, r + dr) === K) return true;
  const ray = (dirs, a, c) => {
    for (const [df, dr] of dirs) {
      let ff = f + df, rr = r + dr;
      while (ff >= 0 && ff < 8 && rr >= 0 && rr < 8) {
        const p = b[rr * 8 + ff];
        if (p) { if (p === a || p === c) return true; break; }
        ff += df; rr += dr;
      }
    }
    return false;
  };
  return ray(RD, R, Q) || ray(BD, B, Q);
}

export const kingSq = (pos, c) => pos.board.indexOf(c === "w" ? "K" : "k");
export const inCheck = (pos, c) => { const k = kingSq(pos, c); return k >= 0 && attacked(pos, k, other(c)); };

/* ---------- lances ---------- */
function pseudo(pos) {
  const { board: b, turn: me, cast, ep } = pos, out = [];
  for (let s = 0; s < 64; s++) {
    const p = b[s];
    if (!p || colorOf(p) !== me) continue;
    const f = s & 7, r = s >> 3, t = kind(p);
    if (t === "p") {
      const dir = me === "w" ? 1 : -1, start = me === "w" ? 1 : 6, last = me === "w" ? 7 : 0, r1 = r + dir;
      if (r1 < 0 || r1 > 7) continue;
      const add = (to, cap) => {
        if (r1 === last) for (const promo of ["q", "r", "b", "n"]) out.push({ from: s, to, piece: p, cap, promo });
        else out.push({ from: s, to, piece: p, cap });
      };
      if (!b[r1 * 8 + f]) {
        add(r1 * 8 + f, null);
        if (r === start && !b[(r + 2 * dir) * 8 + f]) out.push({ from: s, to: (r + 2 * dir) * 8 + f, piece: p, cap: null, dbl: true });
      }
      for (const df of [-1, 1]) {
        const ff = f + df;
        if (ff < 0 || ff > 7) continue;
        const to = r1 * 8 + ff, c = b[to];
        if (c && colorOf(c) !== me) add(to, c);
        else if (!c && to === ep) out.push({ from: s, to, piece: p, cap: me === "w" ? "p" : "P", ep: true });
      }
    } else if (t === "n" || t === "k") {
      for (const [df, dr] of t === "n" ? KN : KG) {
        const ff = f + df, rr = r + dr;
        if (ff < 0 || ff > 7 || rr < 0 || rr > 7) continue;
        const to = rr * 8 + ff, c = b[to];
        if (!c || colorOf(c) !== me) out.push({ from: s, to, piece: p, cap: c });
      }
      if (t === "k") {
        const base = me === "w" ? 0 : 56, foe = other(me), rook = me === "w" ? "R" : "r";
        if (s === base + 4 && !attacked(pos, s, foe)) {
          if (cast[me === "w" ? "K" : "k"] && !b[base + 5] && !b[base + 6] && b[base + 7] === rook
              && !attacked(pos, base + 5, foe) && !attacked(pos, base + 6, foe))
            out.push({ from: s, to: base + 6, piece: p, cap: null, castle: "K" });
          if (cast[me === "w" ? "Q" : "q"] && !b[base + 1] && !b[base + 2] && !b[base + 3] && b[base] === rook
              && !attacked(pos, base + 3, foe) && !attacked(pos, base + 2, foe))
            out.push({ from: s, to: base + 2, piece: p, cap: null, castle: "Q" });
        }
      }
    } else {
      const dirs = t === "r" ? RD : t === "b" ? BD : [...RD, ...BD];
      for (const [df, dr] of dirs) {
        let ff = f + df, rr = r + dr;
        while (ff >= 0 && ff < 8 && rr >= 0 && rr < 8) {
          const to = rr * 8 + ff, c = b[to];
          if (!c) out.push({ from: s, to, piece: p, cap: null });
          else { if (colorOf(c) !== me) out.push({ from: s, to, piece: p, cap: c }); break; }
          ff += df; rr += dr;
        }
      }
    }
  }
  return out;
}

export function makeMove(pos, m) {
  const b = pos.board.slice(), me = pos.turn, p = b[m.from], base = me === "w" ? 0 : 56;
  b[m.from] = null;
  if (m.ep) b[m.to + (me === "w" ? -8 : 8)] = null;
  b[m.to] = m.promo ? (me === "w" ? m.promo.toUpperCase() : m.promo) : p;
  if (m.castle === "K") { b[base + 5] = b[base + 7]; b[base + 7] = null; }
  if (m.castle === "Q") { b[base + 3] = b[base]; b[base] = null; }
  const cast = { ...pos.cast };
  if (p === "K") { cast.K = false; cast.Q = false; }
  if (p === "k") { cast.k = false; cast.q = false; }
  for (const s of [m.from, m.to]) {
    if (s === 0) cast.Q = false;
    if (s === 7) cast.K = false;
    if (s === 56) cast.q = false;
    if (s === 63) cast.k = false;
  }
  return {
    board: b, turn: other(me), cast,
    ep: m.dbl ? (m.from + m.to) / 2 : -1,
    half: kind(p) === "p" || m.cap ? 0 : pos.half + 1,
    full: pos.full + (me === "b" ? 1 : 0)
  };
}

export function legalMoves(pos) {
  const me = pos.turn;
  return pseudo(pos).filter(m => !inCheck(makeMove(pos, m), me));
}

/* ---------- fim de jogo ---------- */
function insufficient(board) {
  const rest = board.filter(p => p && kind(p) !== "k");
  if (!rest.length) return true;
  if (rest.length === 1) return "nb".includes(kind(rest[0]));
  if (rest.every(p => kind(p) === "b")) {
    const colors = new Set();
    board.forEach((p, s) => { if (p && kind(p) === "b") colors.add(((s & 7) + (s >> 3)) % 2); });
    return colors.size === 1;
  }
  return false;
}

export function posKey(pos) {
  let ep = "";
  if (pos.ep >= 0) {   // só conta o en passant se alguém realmente puder capturar
    const r = pos.ep >> 3, f = pos.ep & 7, pr = pos.turn === "w" ? r - 1 : r + 1, P = pos.turn === "w" ? "P" : "p";
    if ((f > 0 && pos.board[pr * 8 + f - 1] === P) || (f < 7 && pos.board[pr * 8 + f + 1] === P)) ep = String(pos.ep);
  }
  const c = (pos.cast.K ? "K" : "") + (pos.cast.Q ? "Q" : "") + (pos.cast.k ? "k" : "") + (pos.cast.q ? "q" : "");
  return pos.board.map(p => p || ".").join("") + pos.turn + c + ep;
}

export function statusOf(pos, legal, keys) {
  const check = inCheck(pos, pos.turn);
  if (!legal.length) return check
    ? { over: true, reason: "checkmate", winner: other(pos.turn), check }
    : { over: true, reason: "stalemate", winner: null, check };
  if (insufficient(pos.board)) return { over: true, reason: "material", winner: null, check };
  if (pos.half >= 100) return { over: true, reason: "fifty", winner: null, check };
  const k = keys[keys.length - 1];
  if (keys.filter(x => x === k).length >= 3) return { over: true, reason: "repetition", winner: null, check };
  return { over: false, check };
}

/* ---------- notação ---------- */
const LET = { n: "N", b: "B", r: "R", q: "Q", k: "K" };
function sanOf(m, legal) {
  if (m.castle) return m.castle === "K" ? "O-O" : "O-O-O";
  const t = kind(m.piece);
  if (t === "p") {
    let s = m.cap ? FILES[m.from & 7] + "x" : "";
    s += sqName(m.to);
    return m.promo ? s + "=" + m.promo.toUpperCase() : s;
  }
  let s = LET[t];
  const same = legal.filter(o => o !== m && o.piece === m.piece && o.to === m.to);
  if (same.length) {
    if (!same.some(o => (o.from & 7) === (m.from & 7))) s += FILES[m.from & 7];
    else if (!same.some(o => (o.from >> 3) === (m.from >> 3))) s += (m.from >> 3) + 1;
    else s += sqName(m.from);
  }
  return s + (m.cap ? "x" : "") + sqName(m.to);
}

/* ---------- refaz a partida a partir da lista de lances ---------- */
export function replay(moves) {
  let pos = startPos(), legal = legalMoves(pos);
  const keys = [posKey(pos)], hist = [], captured = { w: [], b: [] };   // captured.w = peças que as brancas capturaram
  for (const str of moves) {
    const m = legal.find(x => moveStr(x) === str);
    if (!m) throw new Error("Lance inválido: " + str);
    const next = makeMove(pos, m), nl = legalMoves(next), chk = inCheck(next, next.turn);
    hist.push({ str, from: m.from, to: m.to, san: sanOf(m, legal) + (chk ? (nl.length ? "+" : "#") : ""), cap: !!m.cap, castle: m.castle });
    if (m.cap) captured[pos.turn].push(m.cap);
    pos = next; legal = nl; keys.push(posKey(pos));
  }
  return { pos, legal, hist, keys, captured, status: statusOf(pos, legal, keys) };
}
