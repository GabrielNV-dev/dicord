/* Jogos clássicos de 2 jogadores. "table" cuida de lugares e revanche. */
const h = (t, c, x) => { const n = document.createElement(t); if (c) n.className = c; if (x !== undefined) n.textContent = x; return n; };
const button = (text, fn, cls = "") => { const b = h("button", cls, text); b.type = "button"; b.onclick = fn; return b; };
const range = n => Array.from({ length: n }, (_, i) => i);
const inside = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;
const DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1], [-1, 0], [1, 0], [0, -1], [0, 1]];

// há "k" peças iguais em linha passando pela casa i?
function line(b, cols, i, k) {
  const r = Math.floor(i / cols), c = i % cols, v = b[i];
  return [[0, 1], [1, 0], [1, 1], [1, -1]].some(([dr, dc]) => {
    let n = 1;
    for (const s of [1, -1]) for (let j = 1; ; j++) {
      const y = r + dr * j * s, x = c + dc * j * s;
      if (x < 0 || x >= cols || y < 0 || y >= b.length / cols || b[y * cols + x] !== v) break;
      n++;
    }
    return n >= k;
  });
}
const placed = (b, cols, i, turn, k) =>
  ({ s: b, turn: 1 - turn, over: line(b, cols, i, k) ? turn : b.every(x => x !== null) ? -1 : null });

export const velha = {
  id: "velha", name: "Jogo da Velha", icon: "❌", blurb: "Três em linha vence.", cols: 3,
  sides: ["X", "O"], start: () => Array(9).fill(null),
  move: (s, i, turn) => s[i] !== null ? null : placed(s.map((v, j) => j === i ? turn : v), 3, i, turn, 3)
};

export const lig4 = {
  id: "lig4", name: "Lig 4", icon: "🔴", blurb: "Solte as fichas e alinhe quatro.", cols: 7,
  sides: ["Vermelho", "Amarelo"], start: () => Array(42).fill(null),
  move(s, i, turn) {
    let j = 35 + i % 7;
    while (j >= 0 && s[j] !== null) j -= 7;
    return j < 0 ? null : placed(s.map((v, k) => k === j ? turn : v), 7, j, turn, 4);
  }
};

function flips(s, i, turn) {
  if (s[i] !== null) return [];
  return DIRS.flatMap(([dr, dc]) => {
    const got = [];
    for (let r = (i >> 3) + dr, c = (i & 7) + dc; inside(r, c); r += dr, c += dc) {
      const v = s[r * 8 + c];
      if (v === turn) return got;
      if (v === null) break;
      got.push(r * 8 + c);
    }
    return [];
  });
}
export const reversi = {
  id: "reversi", name: "Reversi", icon: "⚫", blurb: "Cerque as peças do outro para virá-las.", cols: 8,
  sides: ["Pretas", "Brancas"],
  start: () => range(64).map(i => i === 27 || i === 36 ? 1 : i === 28 || i === 35 ? 0 : null),
  hints: (s, turn) => range(64).filter(i => flips(s, i, turn).length),
  info: s => `Pretas ${s.filter(v => v === 0).length} × ${s.filter(v => v === 1).length} Brancas`,
  move(s, i, turn) {
    const f = flips(s, i, turn);
    if (!f.length) return null;
    const b = s.map((v, j) => j === i || f.includes(j) ? turn : v);
    const can = t => this.hints(b, t).length;
    if (can(1 - turn)) return { s: b, turn: 1 - turn, over: null };
    if (can(turn)) return { s: b, turn, over: null };          // o outro passa a vez
    const diff = b.filter(v => v === 0).length - b.filter(v => v === 1).length;
    return { s: b, turn, over: diff > 0 ? 0 : diff < 0 ? 1 : -1 };
  }
};

/* Damas brasileiras: captura obrigatória, lei da maioria, dama anda livre.
   Peça: 0/1 = comum, 2/3 = dama (dono = v % 2). */
function jumps(b, at, v, taken) {
  const out = [], king = v > 1;
  for (const [dr, dc] of DIRS.slice(0, 4)) {
    let r = (at >> 3) + dr, c = (at & 7) + dc;
    while (king && inside(r, c) && b[r * 8 + c] === null) { r += dr; c += dc; }
    const foe = r * 8 + c;
    if (!inside(r, c) || b[foe] === null || b[foe] % 2 === v % 2 || taken.includes(foe)) continue;
    for (r += dr, c += dc; inside(r, c) && b[r * 8 + c] === null; r += dr, c += dc) {
      const to = r * 8 + c, next = jumps(b, to, v, [...taken, foe]);
      out.push(...(next.length ? next : [{ to, caps: [...taken, foe] }]));
      if (!king) break;
    }
  }
  return out;
}
function checkerMoves(b, turn) {
  const caps = [], quiet = [];
  b.forEach((v, from) => {
    if (v === null || v % 2 !== turn) return;
    const free = b.map((x, i) => i === from ? null : x);       // a casa de origem fica livre na sequência
    jumps(free, from, v, []).forEach(m => caps.push({ ...m, from }));
    for (const [dr, dc] of DIRS.slice(0, 4)) {
      if (v < 2 && dr !== (turn ? 1 : -1)) continue;
      for (let r = (from >> 3) + dr, c = (from & 7) + dc; inside(r, c) && b[r * 8 + c] === null; r += dr, c += dc) {
        quiet.push({ from, to: r * 8 + c, caps: [] });
        if (v < 2) break;
      }
    }
  });
  const max = Math.max(0, ...caps.map(m => m.caps.length));
  return max ? caps.filter(m => m.caps.length === max) : quiet;
}
export const damas = {
  id: "damas", name: "Damas", icon: "⛀", blurb: "Regras brasileiras, com captura obrigatória.", cols: 8,
  sides: ["Brancas", "Pretas"], checker: true, flip: true,
  start: () => ({ b: range(64).map(i => ((i >> 3) + (i & 7)) % 2 === 0 ? null : i < 24 ? 1 : i >= 40 ? 0 : null), q: 0 }),
  board: s => s.b,
  from: (s, turn) => checkerMoves(s.b, turn).map(m => m.from),
  hints: (s, turn, sel) => checkerMoves(s.b, turn).filter(m => m.from === sel).map(m => m.to),
  move(s, to, turn, from) {
    const m = checkerMoves(s.b, turn).find(x => x.from === from && x.to === to);
    if (!m) return null;
    const b = [...s.b], v = b[from];
    b[from] = null; m.caps.forEach(i => { b[i] = null; });
    b[to] = v < 2 && (to >> 3) === (turn ? 7 : 0) ? v + 2 : v;
    const q = v > 1 && !m.caps.length ? s.q + 1 : 0;           // 20 lances só de dama = empate
    const over = !checkerMoves(b, 1 - turn).length ? turn : q >= 20 ? -1 : null;
    return { s: { b, q }, turn: 1 - turn, over };
  }
};

const HANDS = ["✊", "✋", "✌️"];
export const ppt = {
  id: "ppt", name: "Pedra, Papel, Tesoura", icon: "✂️", blurb: "Escolham ao mesmo tempo. Vale placar.",
  hands: true, sides: ["Jogador 1", "Jogador 2"], start: () => ({ pick: [null, null], last: null, score: [0, 0] }),
  move(s, i, side) {
    if (s.pick[side] !== null) return null;
    const pick = s.pick.map((v, j) => j === side ? i : v);
    if (pick.includes(null)) return { s: { ...s, pick }, turn: 0, over: null };
    const d = (pick[0] - pick[1] + 3) % 3, score = [...s.score];   // 1 = jogador 1 ganhou
    if (d) score[d === 1 ? 0 : 1]++;
    return { s: { pick: [null, null], last: pick, score }, turn: 0, over: null };
  }
};

// resumo curto do estado final: separa revanches na mesma sessão
const fnv = t => { let h = 2166136261; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };

export function table(g) {
  const sideOf = (d, uid) => d.p.findIndex(x => x?.uid === uid);
  return {
    id: g.id, name: g.name, icon: g.icon, blurb: g.blurb,
    init: me => ({ p: [{ uid: me.uid, name: me.username }, null], turn: 0, s: g.start(), over: null, re: null }),
    mount(root, api) {
      let data, sel = -1, seen = "";
      const wrap = h("div", "mg mg-" + g.id);
      root.append(wrap);
      const act = fn => api.act(fn).catch(e => { console.warn(e); api.toast("Não foi possível jogar agora."); });
      const join = () => act(d => d.p[1] || sideOf(d, api.me.uid) >= 0 ? null : { ...d, p: [d.p[0], { uid: api.me.uid, name: api.me.username }] });
      const play = (i, from) => act(d => {
        const side = sideOf(d, api.me.uid);
        if (side < 0 || !d.p[1] || d.over !== null || (!g.hands && d.turn !== side)) return null;
        const r = g.move(d.s, i, g.hands ? side : d.turn, from);
        return r && { ...d, ...r };
      });
      // revanche: um pede, o outro aceita; quem começou passa a ser o segundo
      const rematch = () => act(d => d.over === null || sideOf(d, api.me.uid) < 0 ? null
        : d.re && d.re !== api.me.uid ? { p: [d.p[1], d.p[0]], turn: 0, s: g.start(), over: null, re: null }
          : { ...d, re: api.me.uid });

      function render(prev) {          // prev = estado anterior, só quando houve jogada
        const side = sideOf(data, api.me.uid), over = data.over !== null;
        const mine = side >= 0 && data.p[1] && !over && (g.hands || data.turn === side);
        const name = i => data.p[i]?.name || "vaga";
        wrap.replaceChildren(h("div", "mg-players", g.sides.map((c, i) => `${name(i)}${g.hands ? "" : ` (${c})`}`).join("  ×  ")));
        let status = !data.p[1] ? "Esperando o adversário…"
          : over ? (data.over < 0 ? "Empate!" : `${name(data.over)} venceu! 🏆`)
            : data.turn === side ? "Sua vez" : `Vez de ${name(data.turn)}`;

        if (g.hands) {
          const { pick, last, score } = data.s;
          if (data.p[1]) status = side >= 0 && pick[side] !== null ? "Esperando o outro escolher…" : "Faça sua escolha";
          const reveal = prev && last && pick.every(x => x === null) && prev.pick.some(x => x !== null);
          const row = h("div", "mg-hands");
          HANDS.forEach((x, i) => {
            const b = button(x, () => play(i), side >= 0 && pick[side] === i ? "on" : "");
            b.disabled = !mine || pick[side] !== null; row.append(b);
          });
          wrap.append(h("b", "", `${score[0]} × ${score[1]}`), h("div", "mg-last" + (reveal ? " mg-reveal" : ""), last ? `Última: ${HANDS[last[0]]} × ${HANDS[last[1]]}` : ""), row);
        } else {
          const cells = g.board ? g.board(data.s) : data.s;
          const from = mine && g.from ? g.from(data.s, side) : [];
          if (!from.includes(sel)) sel = -1;
          const hints = mine && g.hints ? g.hints(data.s, side, sel) : [];
          const grid = h("div", "mg-board");
          grid.style.gridTemplateColumns = `repeat(${g.cols},1fr)`;
          const order = range(cells.length);
          if (g.flip && side === 1) order.reverse();
          const old = prev ? (g.board ? g.board(prev) : prev) : cells;
          const changed = range(cells.length).filter(i => old[i] !== cells[i]);
          const left = changed.find(i => cells[i] === null && changed.some(j => old[j] === null && cells[j] !== null && cells[j] % 2 === old[i] % 2));
          for (const i of order) {
            const v = cells[i];
            const b = button("", () => {
              if (!mine) return;
              if (!g.from) return play(i);
              if (from.includes(i)) { sel = i; return render(); }
              if (hints.includes(i)) { const f = sel; sel = -1; play(i, f); }
            }, "mg-cell" + (g.checker && ((i >> 3) + i) % 2 ? " dk" : "") + (i === sel ? " sel" : "") + (hints.includes(i) ? " hint" : "") + (from.includes(i) ? " can" : ""));
            b.setAttribute("aria-label", `Casa ${i + 1}${v === null ? "" : ", " + g.sides[v % 2]}`);
            if (v !== null) b.append(h("span", g.id === "velha" ? "mg-xo p" + v : "mg-disc p" + (v % 2), g.id === "velha" ? g.sides[v] : v > 1 ? "♛" : ""));
            const piece = b.firstChild;
            if (piece && changed.includes(i)) {
              if (g.id === "lig4") { piece.classList.add("mg-drop"); piece.style.setProperty("--d", Math.floor(i / 7) + 1); }
              else if (g.checker && left !== undefined) {     // desliza da casa de origem
                const turned = side === 1 ? -1 : 1;
                piece.classList.add("mg-slide");
                piece.style.setProperty("--x", ((left & 7) - (i & 7)) * turned);
                piece.style.setProperty("--y", ((left >> 3) - (i >> 3)) * turned);
              } else piece.classList.add(old[i] === null ? "mg-pop" : "mg-flip");
            }
            // peça capturada some aos poucos
            if (g.checker && v === null && i !== left && old[i] !== null) b.append(h("span", "mg-disc mg-gone p" + (old[i] % 2)));
            grid.append(b);
          }
          wrap.append(grid);
          if (g.info) wrap.append(h("small", "", g.info(data.s)));
        }
        wrap.append(h("div", "mg-status", status));
        if (!data.p[1] && side < 0) wrap.append(button("Entrar na partida", join, "primary"));
        if (over && side >= 0) {
          const b = button(data.re === api.me.uid ? "Aguardando o outro aceitar…" : data.re ? "Aceitar revanche" : "Pedir revanche", rematch, "primary");
          b.disabled = data.re === api.me.uid; wrap.append(b);
        }
      }
      return {
        update(d) {
          const key = JSON.stringify(d);
          if (key === seen) return;              // repetição não corta a animação
          const prev = data && !(data.over !== null && d.over === null) ? data.s : null;
          seen = key; data = d; render(prev);
          // fim de partida entre dois jogadores: conta nas insígnias (pedra-papel-tesoura não tem fim)
          const side = sideOf(d, api.me.uid);
          if (d.over !== null && !g.hands && side >= 0 && d.p[1]) {
            api.recordResult(d.over < 0 ? "d" : d.over === side ? "w" : "l", fnv(key));
          }
        },
        pill(d) {
          const side = sideOf(d, api.me.uid);
          if (!d.p[1]) return { text: side < 0 ? "vaga aberta" : "esperando adversário", attn: side < 0 };
          if (d.over !== null) return { text: "fim de jogo", attn: !!d.re && side >= 0 && d.re !== api.me.uid };
          const my = side >= 0 && (g.hands ? d.s.pick[side] === null : d.turn === side);
          return { text: my ? "sua vez" : "em andamento", attn: my };
        },
        destroy() { wrap.remove(); }
      };
    }
  };
}
