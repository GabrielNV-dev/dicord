/* ==========================================================
   Xadrez como Atividade da chamada.

   Estado guardado (data):
     moves  lista de lances ("e2e4", "e7e8q")
     white  { uid, name } | null      (quem está sentado de brancas)
     black  { uid, name } | null
     over   null | { reason, winner }  (xeque-mate, desistência, acordo...)
     draw   null | "w" | "b"           (quem propôs empate)
     n      número da partida (sobe a cada revanche)
   Todo lance é conferido de novo dentro de api.act() com o estado mais recente.
   ========================================================== */
import * as E from "./chess-engine.js";

const GLYPH = { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟\uFE0E" };
const PIECE_PT = { k: "rei", q: "dama", r: "torre", b: "bispo", n: "cavalo", p: "peão" };
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const COLOR_PT = { w: "brancas", b: "pretas" };
const REASON = {
  checkmate: "Xeque-mate!", stalemate: "Empate por afogamento.", material: "Empate por material insuficiente.",
  fifty: "Empate pela regra dos 50 lances.", repetition: "Empate por repetição de posição.", agreement: "Empate por acordo."
};

// notação em português: C (cavalo), B (bispo), T (torre), D (dama), R (rei)
const ptSan = s => s.replace(/^[NBRQK]/, c => ({ N: "C", B: "B", R: "T", Q: "D", K: "R" }[c])).replace(/=([NBRQ])/, (_, c) => "=" + { N: "C", B: "B", R: "T", Q: "D" }[c]);

const h = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };

const sideOf = (d, uid) => (d.white?.uid === uid ? "w" : d.black?.uid === uid ? "b" : null);
const turnOf = d => (d.moves.length % 2 === 0 ? "w" : "b");

const cache = { key: "", val: null };
function replayCached(moves) {
  const k = moves.join(" ");
  if (cache.key !== k || !cache.val) { cache.val = E.replay(moves); cache.key = k; }
  return cache.val;
}

export default {
  id: "chess",
  name: "Xadrez",
  icon: "♞",
  blurb: "Partida clássica para 2 jogadores. Quem não está jogando assiste ao vivo.",

  init(me) {
    return { moves: [], white: { uid: me.uid, name: me.username }, black: null, over: null, draw: null, n: 1 };
  },

  mount(root, api) {
    let data = null, sel = -1, flip = false, pending = null, pendingBase = 0, promo = null, pendingTimer = 0;
    let lastLen = -1, lastOver = false, ratingKey = "", ratingPending = false;
    const ratings = Object.create(null);

    root.classList.add("chess");
    const wrap = h("div", "ch-wrap");
    const topBar = h("div", "ch-player"), botBar = h("div", "ch-player");
    const boardBox = h("div", "ch-board-box"), board = h("div", "ch-board");
    board.setAttribute("role", "grid"); board.setAttribute("aria-label", "Tabuleiro de xadrez");
    const promoBox = h("div", "ch-promo hidden");
    boardBox.append(board, promoBox);
    const status = h("div", "ch-status"); status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite");
    const actions = h("div", "ch-actions");
    const list = h("div", "ch-moves"); list.setAttribute("aria-label", "Lances");
    wrap.append(topBar, boardBox, botBar, status, actions, list);
    root.append(wrap);

    const me = () => api.me;
    const mySide = () => sideOf(data, me().uid);
    const bothSeated = () => !!(data.white && data.black);
    const ratingOf = seat => seat ? (ratings[seat.uid] ?? 400) : 400;
    async function refreshRatings(d) {
      const ids = [d.white?.uid, d.black?.uid].filter(Boolean);
      const key = ids.join("|");
      if (!key || key === ratingKey) return;
      ratingKey = key;
      const values = await Promise.all(ids.map(uid => api.getRating(uid)));
      ids.forEach((uid, i) => { ratings[uid] = values[i]; });
      if (data === d) render();
    }

    function endOf(R) {
      if (data.over) return data.over;
      return R.status.over ? { reason: R.status.reason, winner: R.status.winner } : null;
    }

    /* ---------- ações ---------- */
    const run = (fn, onFail) => api.act((d, s) => fn(d, s)).then(ok => { if (!ok && onFail) onFail(); }).catch(e => { console.warn(e); api.toast("Não foi possível fazer isso agora."); onFail?.(); });

    function play(m) {
      const str = E.moveStr(m);
      pending = str; pendingBase = data.moves.length; sel = -1; promo = null;
      clearTimeout(pendingTimer);
      pendingTimer = setTimeout(() => { if (pending === str) { pending = null; render(); } }, 5000);
      api.sfx(m.cap ? "capture" : "piece");
      render();
      const undo = () => { if (pending === str) { pending = null; render(); } };
      run(d => {
        if (d.over) return null;
        const side = turnOf(d), seat = side === "w" ? d.white : d.black;
        if (!d.white || !d.black || !seat || seat.uid !== me().uid) return null;
        const R = E.replay(d.moves);
        if (!R.legal.some(x => E.moveStr(x) === str)) return null;
        const moves = [...d.moves, str], R2 = E.replay(moves);
        const nd = { ...d, moves, draw: null, swap: null };
        if (R2.status.over) nd.over = { reason: R2.status.reason, winner: R2.status.winner };
        return nd;
      }, undo);
    }

    const sit = color => run(d => {
      if (d[color === "w" ? "white" : "black"]) return null;
      const nd = { ...d }, mine = { uid: me().uid, name: me().username };
      const cur = sideOf(d, me().uid);
      if (cur) { if (d.moves.length) return null; nd[cur === "w" ? "white" : "black"] = null; }
      nd[color === "w" ? "white" : "black"] = mine;
      return nd;
    });
    // trocar de cor: um pede, o outro aceita (sozinho na mesa, troca direto)
    const askSwap = () => run(d => {
      if (d.moves.length || d.over || !sideOf(d, me().uid)) return null;
      return d.white && d.black ? { ...d, swap: me().uid } : { ...d, white: d.black, black: d.white, swap: null };
    });
    const answerSwap = accept => run(d => {
      if (!d.swap || d.swap === me().uid || !sideOf(d, me().uid) || d.moves.length) return null;
      return accept ? { ...d, white: d.black, black: d.white, swap: null } : { ...d, swap: null };
    });
    const opponent = () => mySide() === "w" ? data.black?.uid : data.white?.uid;
    const claim = () => run(d => {
      const s = sideOf(d, me().uid);
      return s && !d.over && d.moves.length && api.isGone((s === "w" ? d.black : d.white)?.uid)
        ? { ...d, over: { reason: "abandon", winner: s }, draw: null } : null;
    });
    const declineRematch = () => run(d => d.rematch && sideOf(d, me().uid) ? { ...d, rematch: null } : null);
    const canQuit = () => !!data && !!mySide() && bothSeated() && data.moves.length > 0 && !endOf(replayCached(data.moves));
    const resign = () => run(d => {
      const s = sideOf(d, me().uid);
      if (!s || d.over || !d.white || !d.black) return null;
      return { ...d, over: { reason: "resign", winner: E.other(s) }, draw: null };
    });
    const offerDraw = () => run(d => (sideOf(d, me().uid) && !d.over && d.white && d.black && d.moves.length) ? { ...d, draw: sideOf(d, me().uid) } : null);
    const answerDraw = accept => run(d => {
      const s = sideOf(d, me().uid);
      if (!s || !d.draw || d.draw === s || d.over) return null;
      return accept ? { ...d, over: { reason: "agreement", winner: null }, draw: null } : { ...d, draw: null };
    });
    const rematch = () => run(d => (d.over || replayCached(d.moves).status.over) && sideOf(d, me().uid)
      ? (d.white && d.black && (!d.rematch || d.rematch === me().uid)
        ? { ...d, rematch: me().uid }       // primeiro pede; só começa quando o outro aceitar
        : { moves: [], white: d.black, black: d.white, over: null, draw: null, n: (d.n || 1) + 1 }) : null);

    /* ---------- tabuleiro ---------- */
    function onSquare(s) {
      if (!canMove()) return;
      const R = current();
      if (sel >= 0) {
        const c = R.legal.filter(m => m.from === sel && m.to === s);
        if (c.length > 1) return askPromo(c);
        if (c.length === 1) return play(c[0]);
      }
      const p = R.pos.board[s];
      sel = p && E.colorOf(p) === mySide() && s !== sel ? s : -1;
      render();
    }

    function askPromo(cands) {
      promo = cands;
      render();
    }

    function current() {
      const moves = pending && data.moves.length === pendingBase ? [...data.moves, pending] : data.moves;
      return replayCached(moves);
    }

    // só dá para mexer na própria vez, com os dois lugares ocupados e sem lance em trânsito
    function canMove() {
      if (!data || pending || data.over) return false;
      const R = replayCached(data.moves);
      return !!mySide() && bothSeated() && R.pos.turn === mySide() && !R.status.over;
    }

    function drawBoard(R, end) {
      const base = mySide() || "w", bottom = flip ? E.other(base) : base;
      const last = R.hist[R.hist.length - 1];
      const myTurn = canMove();
      const targets = new Map();
      if (myTurn && sel >= 0) R.legal.filter(m => m.from === sel).forEach(m => targets.set(m.to, m));
      const kSq = R.status.check ? E.kingSq(R.pos, R.pos.turn) : -1;
      board.replaceChildren();
      for (let i = 0; i < 64; i++) {
        const r = bottom === "w" ? 7 - (i >> 3) : (i >> 3);
        const f = bottom === "w" ? (i & 7) : 7 - (i & 7);
        const s = r * 8 + f, p = R.pos.board[s];
        const q = h("button", "sq " + ((r + f) % 2 ? "light" : "dark"));
        q.type = "button";
        q.setAttribute("role", "gridcell");
        q.setAttribute("aria-label", E.sqName(s) + (p ? ", " + PIECE_PT[E.kind(p)] + " " + (E.colorOf(p) === "w" ? "branco" : "preto") : ""));
        if (last && (s === last.from || s === last.to)) q.classList.add("last");
        if (s === sel) q.classList.add("sel");
        if (s === kSq) q.classList.add("chk");
        if (targets.has(s)) q.classList.add(p || targets.get(s).ep ? "tgt-cap" : "tgt");
        if (p) {
          const pc = h("span", "pc " + E.colorOf(p), GLYPH[E.kind(p)]);
          pc.setAttribute("aria-hidden", "true");
          q.append(pc);
        }
        if ((i & 7) === 0) q.append(h("i", "co r", String(r + 1)));
        if (i >= 56) q.append(h("i", "co f", E.FILES[f]));
        q.onclick = () => onSquare(s);
        board.append(q);
      }
      board.classList.toggle("can-move", myTurn);
      board.classList.toggle("over", !!end);
    }

    function drawPromo() {
      promoBox.replaceChildren();
      promoBox.classList.toggle("hidden", !promo);
      if (!promo) return;
      const color = mySide();
      const t = h("b", "", "Promover para:");
      promoBox.append(t);
      for (const m of promo) {
        const b = h("button", "ch-promo-btn");
        b.type = "button";
        b.title = b.ariaLabel = PIECE_PT[m.promo];
        b.append(h("span", "pc " + color, GLYPH[m.promo]));
        b.onclick = () => play(m);
        promoBox.append(b);
      }
      const x = h("button", "ch-promo-x", "Cancelar");
      x.type = "button";
      x.onclick = () => { promo = null; render(); };
      promoBox.append(x);
    }

    function drawPlayer(bar, color, R, end) {
      bar.replaceChildren();
      const seat = color === "w" ? data.white : data.black;
      const turn = !end && bothSeated() && R.pos.turn === color;
      bar.classList.toggle("turn", turn);
      const chip = h("i", "ch-chip " + color);
      bar.append(chip);
      const nameBox = h("div", "ch-pname");
      if (seat) {
        const mine = seat.uid === me().uid;
        nameBox.append(h("b", "", seat.name + (mine ? " (você)" : "")), h("small", "", `${color === "w" ? "Brancas" : "Pretas"} · Rating ${ratingOf(seat)}`));
      } else {
        nameBox.append(h("b", "ch-free", "Lugar livre"), h("small", "", color === "w" ? "Brancas" : "Pretas"));
      }
      bar.append(nameBox);

      // peças capturadas por este lado + vantagem de material
      const got = R.captured[color];
      const mat = c => R.captured[c].reduce((a, p) => a + VALUE[E.kind(p)], 0);
      const diff = mat(color) - mat(E.other(color));
      const caps = h("div", "ch-caps");
      [...got].sort((a, b) => VALUE[E.kind(b)] - VALUE[E.kind(a)]).forEach(p => caps.append(h("span", "pc " + E.colorOf(p), GLYPH[E.kind(p)])));
      if (diff > 0) caps.append(h("em", "", "+" + diff));
      bar.append(caps);

      if (!seat && !end && (!mySide() || !data.moves.length)) {
        const b = h("button", "primary ch-sit", mySide() ? "Mudar para cá" : "Sentar aqui");
        b.type = "button";
        b.onclick = () => sit(color);
        bar.append(b);
      }
      if (turn) bar.append(h("span", "ch-turn", seat?.uid === me().uid ? "Sua vez" : "Pensando…"));
    }

    function statusText(R, end) {
      const nm = c => (c === "w" ? data.white : data.black)?.name || COLOR_PT[c];
      if (end) {
        if (end.reason === "abandon") return `${nm(E.other(end.winner))} saiu da partida. ${nm(end.winner)} vence! 🏆`;
        if (end.reason === "resign") return `${nm(E.other(end.winner))} desistiu. ${nm(end.winner)} vence! 🏆`;
        if (end.winner) return `${REASON[end.reason] || "Fim de jogo."} ${nm(end.winner)} (${COLOR_PT[end.winner]}) vence! 🏆`;
        return REASON[end.reason] || "Empate.";
      }
      if (!bothSeated()) return "Esperando alguém sentar do outro lado para começar.";
      const c = R.pos.turn, who = nm(c);
      let t = !data.moves.length && !pending ? `Partida pronta! Vez das brancas (${who}).` : `Vez das ${COLOR_PT[c]} (${who}).`;
      if (R.status.check) t += " Xeque!";
      if (data.draw) t += ` ${nm(data.draw)} propôs empate.`;
      return t;
    }

    function drawActions(R, end) {
      actions.replaceChildren();
      const add = (text, cls, fn) => { const b = h("button", cls || "", text); b.type = "button"; b.onclick = e => { e.stopPropagation(); fn(b); }; actions.append(b); return b; };
      const s = mySide();
      add("↻ Virar tabuleiro", "ghost", () => { flip = !flip; sel = -1; render(); });
      if (s && !data.moves.length && !end) {
        if (data.swap && data.swap !== me().uid && bothSeated()) {
          add("Aceitar troca de cor", "primary", () => answerSwap(true));
          add("Recusar", "ghost", () => answerSwap(false));
        } else if (data.swap === me().uid && bothSeated()) {
          add("Aguardando permissão…", "ghost", () => {}).disabled = true;
        } else add(bothSeated() ? "⇄ Pedir troca de cor" : "⇄ Trocar de cor", "ghost", askSwap);
      }
      if (s && bothSeated() && !end && data.moves.length) {
        if (data.draw && data.draw !== s) {
          add("Aceitar empate", "primary", () => answerDraw(true));
          add("Recusar", "ghost", () => answerDraw(false));
        } else if (!data.draw) {
          add("Propor empate", "ghost", offerDraw);
        } else {
          const w = add("Empate proposto…", "ghost", () => {}); w.disabled = true;
        }
        add("Desistir", "danger", b => {
          if (b.dataset.sure) return resign();
          b.dataset.sure = "1"; b.textContent = "Confirmar?";
          setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = "Desistir"; } }, 3000);
        });
      }
      if (s && end) {
        if (data.rematch === me().uid) add("Aguardando o outro aceitar…", "ghost", () => {}).disabled = true;
        else if (data.rematch) {
          add("Aceitar revanche (trocar cores)", "primary", rematch);
          add("Recusar", "ghost", declineRematch);
        } else add("Pedir revanche (trocar cores)", "primary", rematch);
      }
      if (canQuit() && api.isGone(opponent())) add("Reivindicar vitória", "primary", claim);
    }

    function drawMoves(R) {
      list.replaceChildren();
      R.hist.forEach((m, i) => {
        if (i % 2 === 0) list.append(h("b", "", (i / 2 + 1) + "."));
        const sp = h("span", i === R.hist.length - 1 ? "now" : "", ptSan(m.san));
        list.append(sp);
      });
      if (!R.hist.length) list.append(h("em", "", "Os lances aparecem aqui."));
      list.scrollTop = list.scrollHeight;
    }

    function render() {
      if (!data) return;
      const R = current(), end = endOf(R);
      const base = mySide() || "w", bottom = flip ? E.other(base) : base;
      drawPlayer(topBar, E.other(bottom), R, end);
      drawPlayer(botBar, bottom, R, end);
      drawBoard(R, end);
      drawPromo();
      status.textContent = statusText(R, end);
      status.classList.toggle("end", !!end);
      drawActions(R, end);
      drawMoves(R);
    }

    return {
      update(d) {
        const prevLen = data ? data.moves.length : -1, wasOver = lastOver;
        data = d;
        if (pending && d.moves.length > pendingBase) { pending = null; clearTimeout(pendingTimer); }
        if (sel >= 0 && !canMove()) sel = -1;
        if (promo && !canMove()) promo = null;
        // som do lance do adversário
        if (prevLen >= 0 && d.moves.length > prevLen && !pending) {
          const R = replayCached(d.moves), last = R.hist[R.hist.length - 1];
          if (last && sideOf(d, me().uid) !== E.other(turnOf(d))) api.sfx(last.cap ? "capture" : "piece");
        }
        const over = !!(d.over || replayCached(d.moves).status.over);
        if (over && !wasOver && prevLen >= 0) {
          const e = d.over || replayCached(d.moves).status, s = sideOf(d, me().uid);
          api.sfx(e.winner ? (s && e.winner === s ? "success" : s ? "declined" : "request") : "request");
        }
        lastOver = over; lastLen = d.moves.length;
        refreshRatings(d);
        render();
        if (over && d.white && d.black && !d.rated?.[me().uid] && !ratingPending) {
          ratingPending = true;
          const e = d.over || replayCached(d.moves).status;
          const my = sideOf(d, me().uid);      // cor que eu jogo (nada se estou só assistindo)
          if (my) api.recordResult(e.winner ? (e.winner === my ? "w" : "l") : "d", String(d.n || 1));
          api.recordRating({ winner: e.winner, whiteUid: d.white.uid, blackUid: d.black.uid })
            .then(next => { if (next) { ratings[me().uid] = next; render(); } })
            .catch(e => console.warn("Rating:", e))
            .finally(() => { ratingPending = false; });
        }
      },
      canQuit, opponent, quit: resign,
      pill(d) {
        if (d.swap && d.swap !== me().uid && sideOf(d, me().uid) && !d.moves.length) return { text: "pedido de troca de cor", attn: true };
        const R = replayCached(d.moves), s = sideOf(d, me().uid), over = d.over || R.status.over;
        if (over) return d.rematch && s && d.rematch !== me().uid ? { text: "pedido de revanche", attn: true } : { text: "fim de jogo", attn: false };
        if (!d.white || !d.black) return { text: s ? "esperando adversário" : "vaga aberta", attn: !s };
        if (d.draw && s && d.draw !== s) return { text: "empate proposto", attn: true };
        if (s && R.pos.turn === s) return { text: "sua vez", attn: true };
        return { text: s ? "vez do adversário" : "ao vivo", attn: false };
      },
      destroy() { clearTimeout(pendingTimer); root.classList.remove("chess"); root.replaceChildren(); }
    };
  }
};
