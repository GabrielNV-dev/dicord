/* Batalha Naval como Atividade da chamada.
   Cada jogador recebe uma frota aleatória e escolhe quando ficar pronto.
   O adversário só vê o resultado dos próprios tiros; a frota fica escondida na UI.
*/
const N = 10;
const FLEET = [5, 4, 3, 3, 2];
const h = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const cell = (r, c) => r * N + c;
const rc = n => [Math.floor(n / N), n % N];
const side = (d, uid) => d.players?.[uid] || null;
const otherUid = (d, uid) => Object.keys(d.players || {}).find(x => x !== uid) || null;

function randomFleet() {
  const used = new Set(), ships = [];
  for (const len of FLEET) {
    let placed = false;
    for (let tries = 0; tries < 500 && !placed; tries++) {
      const horizontal = Math.random() < .5;
      const r = Math.floor(Math.random() * (horizontal ? N : N - len + 1));
      const c = Math.floor(Math.random() * (horizontal ? N - len + 1 : N));
      const cells = Array.from({ length: len }, (_, i) => cell(r + (horizontal ? 0 : i), c + (horizontal ? i : 0)));
      if (cells.some(x => used.has(x))) continue;
      cells.forEach(x => used.add(x));
      ships.push({ cells }); placed = true;
    }
    if (!placed) return randomFleet();
  }
  return ships;
}

function allShipCells(player) { return player.ships.flatMap(s => s.cells); }
function allHit(player) { return player.ships.length && allShipCells(player).every(c => player.shots.some(s => s.cell === c && s.hit)); }
function statusText(d, me, last) {
  const p = side(d, me), foe = otherUid(d);
  if (!p) return "Entre na partida para jogar.";
  if (!foe) return "Aguardando outro jogador entrar.";
  if (!p.ready) return "Monte sua frota aleatória e fique pronto.";
  if (!d.players[foe].ready) return "Sua frota está pronta. Aguardando o adversário.";
  if (d.winner) return d.winner === me ? "Você venceu a batalha! 🏆" : "Você perdeu a batalha.";
  if (last?.by && last.by !== me) return last.hit ? "Você foi atingido. Agora é sua vez." : "O adversário errou. Agora é sua vez.";
  return d.turn === me ? "Sua vez: ataque o tabuleiro inimigo." : "Vez do adversário…";
}

export default {
  id: "battleship",
  name: "Batalha Naval",
  icon: "🚢",
  blurb: "Frota escondida, tiros alternados e vitória por destruição total.",

  init(me) {
    return { players: { [me.uid]: { uid: me.uid, name: me.username, ships: [], shots: [], ready: false } }, turn: null, winner: null, last: null };
  },

  mount(root, api) {
    let data = null, selected = null, pending = false, joining = false;
    root.classList.add("battleship");
    const wrap = h("div", "sea-wrap");
    const status = h("div", "sea-status");
    const boards = h("div", "sea-boards");
    const ownBox = h("section", "sea-side"), foeBox = h("section", "sea-side");
    const ownTitle = h("h3", "", "Sua frota"), foeTitle = h("h3", "", "Tabuleiro inimigo");
    const own = h("div", "sea-board"), foe = h("div", "sea-board");
    const actions = h("div", "sea-actions");
    ownBox.append(ownTitle, own); foeBox.append(foeTitle, foe); boards.append(ownBox, foeBox);
    wrap.append(status, boards, actions); root.append(wrap);

    const me = () => api.me.uid;
    const run = fn => api.act((d) => fn(d)).then(ok => { pending = false; if (!ok) api.toast("Essa ação não está disponível agora."); }).catch(e => { pending = false; console.warn(e); api.toast("Não foi possível atualizar a batalha."); });

    function prepare() {
      if (pending) return;
      pending = true;
      run(d => {
        const uid = me(), p = d.players?.[uid];
        if (!p || p.ready || Object.keys(d.players).length > 2) return null;
        const players = { ...d.players, [uid]: { ...p, ships: randomFleet(), shots: [], ready: true } };
        const ids = Object.keys(players);
        return { ...d, players, turn: ids.length === 2 && players[ids[0]].ready && players[ids[1]].ready ? ids[0] : d.turn, last: null };
      });
    }
    function fire(n) {
      if (pending || !data || data.winner || data.turn !== me()) return;
      const foe = otherUid(data, me()), p = side(data, me()), target = side(data, foe);
      if (!foe || !p?.ready || !target?.ready || p.shots.some(s => s.cell === n)) return;
      pending = true; selected = n;
      run(d => {
        const uid = me(), opp = otherUid(d, uid), mine = d.players?.[uid], enemy = d.players?.[opp];
        if (!opp || d.winner || d.turn !== uid || !mine?.ready || !enemy?.ready || mine.shots.some(s => s.cell === n)) return null;
        const hit = allShipCells(enemy).includes(n);
        const players = { ...d.players, [uid]: { ...mine, shots: [...mine.shots, { cell: n, hit }] } };
        const winner = allHit({ ...enemy, shots: mine.shots });
        return { ...d, players, winner: winner ? uid : null, turn: winner ? uid : opp, last: { by: uid, cell: n, hit } };
      });
    }

    function makeBoard(box, owner, d) {
      box.replaceChildren();
      const p = side(d, owner), myBoard = owner === me();
      const ships = new Set(myBoard ? (p?.ships?.flatMap(s => s.cells) || []) : []);
      const attacks = myBoard ? (side(d, otherUid(d, me()))?.shots || []) : (side(d, me())?.shots || []);
      const marks = new Map(attacks.map(s => [s.cell, s]));
      for (let n = 0; n < N * N; n++) {
        const b = h("button", "sea-cell"); b.type = "button";
        const [r, c] = rc(n); b.setAttribute("aria-label", `${String.fromCharCode(65 + c)}${r + 1}`);
        if (ships.has(n)) b.classList.add("ship");
        if (marks.has(n)) b.classList.add(marks.get(n).hit ? "hit" : "miss");
        if (!myBoard && data?.turn === me() && !data.winner && !marks.has(n)) b.classList.add("targetable");
        if (!myBoard) b.onclick = () => fire(n);
        box.append(b);
      }
    }
    function render() {
      if (!data) return;
      const last = data.last;
      status.textContent = statusText(data, me(), last);
      ownTitle.textContent = `${side(data, me())?.name || "Sua frota"} · Sua frota`;
      foeTitle.textContent = `Tabuleiro inimigo${otherUid(data, me()) ? " · " + side(data, otherUid(data, me())).name : ""}`;
      makeBoard(own, me(), data);
      makeBoard(foe, otherUid(data, me()) || "", data);
      actions.replaceChildren();
      const p = side(data, me());
      if (p && !p.ready) {
        const b = h("button", "primary", "Gerar frota e ficar pronto"); b.type = "button"; b.onclick = prepare; actions.append(b);
      }
      if (data.winner) {
        const b = h("span", "sea-result", data.winner === me() ? "Vitória!" : "Derrota"); actions.append(b);
      }
      if (last) {
        const t = h("small", "sea-last", `${last.hit ? "Acerto" : "Água"} em ${String.fromCharCode(65 + last.cell % N)}${Math.floor(last.cell / N) + 1}`);
        actions.append(t);
      }
    }

    return {
      update(d) {
        data = d; render();
        if (!d.players?.[me()] && Object.keys(d.players || {}).length < 2 && !joining) {
          joining = true;
          run(cur => {
            if (cur.players?.[me()] || Object.keys(cur.players || {}).length >= 2) return null;
            return { ...cur, players: { ...cur.players, [me()]: { uid: me(), name: api.me.username, ships: [], shots: [], ready: false } } };
          }).finally(() => { joining = false; });
        }
      },
      pill(d) { const p = side(d, me()); if (d.winner) return { text: d.winner === me() ? "vitória" : "derrota", attn: false }; if (!p?.ready) return { text: "prepare sua frota", attn: true }; return { text: d.turn === me() ? "sua vez" : "vez do adversário", attn: d.turn === me() }; },
      destroy() { root.classList.remove("battleship"); root.replaceChildren(); }
    };
  }
};
