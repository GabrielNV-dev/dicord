/* Batalha Naval como Atividade da chamada.
   Cada jogador posiciona seus barcos (ou sorteia) e depois fica pronto.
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

const NAMES = ["Porta-aviões", "Encouraçado", "Cruzador", "Submarino", "Destroyer"];

// casas de um barco a partir da ponta; null se sair do mar ou encostar em cima de outro
function shipCells(draft, i, start, horizontal) {
  const len = FLEET[i], [r, c] = rc(start);
  if ((horizontal ? c : r) + len > N) return null;
  const cells = Array.from({ length: len }, (_, k) => start + k * (horizontal ? 1 : N));
  return draft.some((s, j) => j !== i && s && s.cells.some(x => cells.includes(x))) ? null : cells;
}

// barco visto de cima, desenhado deitado (100 unidades por casa)
function shipArt(i, len) {
  const w = len * 100;
  const hull = i === 3
    ? `<rect x="6" y="22" width="${w - 12}" height="56" rx="28"/>`
    : `<path d="M8 24Q8 18 18 18H${w - 70}Q${w - 22} 24 ${w - 4} 50Q${w - 22} 76 ${w - 70} 82H18Q8 82 8 76Z"/>`;
  const gun = x => `<path d="M${x} 50h42" stroke="#26333d" stroke-width="9"/><circle cx="${x}" cy="50" r="17" fill="#9fb0bb" stroke="#26333d" stroke-width="4"/>`;
  const block = (x, bw) => `<rect x="${x}" y="32" width="${bw}" height="36" rx="8" fill="#c3d0d8" stroke="#26333d" stroke-width="4"/>`;
  const deck = [
    `<path d="M30 50H${w - 70}" stroke="#f2d16b" stroke-width="5" stroke-dasharray="26 18"/><rect x="230" y="18" width="90" height="22" rx="5" fill="#c3d0d8"/>`,
    gun(70) + block(150, 90) + gun(285),
    gun(60) + block(125, 70) + `<circle cx="215" cy="50" r="11" fill="#26333d"/>`,
    block(120, 60) + `<path d="M40 50h60M200 50h55" stroke="#26333d" stroke-width="6" stroke-linecap="round"/>`,
    block(45, 55) + gun(130)
  ][i];
  return `<g fill="${i === 3 ? "#4d6270" : "#718694"}" stroke="#1d2931" stroke-width="5">${hull}</g>${deck}`;
}

function shipNode(i, cells, cls = "") {
  const len = cells.length, horizontal = cells[1] - cells[0] === 1, [r, c] = rc(cells[0]);
  const n = h("div", "sea-ship " + cls);
  Object.assign(n.style, { left: c * 10 + "%", top: r * 10 + "%", width: (horizontal ? len : 1) * 10 + "%", height: (horizontal ? 1 : len) * 10 + "%" });
  const w = len * 100;
  n.innerHTML = `<svg viewBox="0 0 ${horizontal ? w : 100} ${horizontal ? 100 : w}" aria-hidden="true"><g${horizontal ? "" : ' transform="translate(100 0) rotate(90)"'}>${shipArt(i, len)}</g></svg>`;
  return n;
}

function allShipCells(player) { return player.ships.flatMap(s => s.cells); }
function allHit(player) { return player.ships.length && allShipCells(player).every(c => player.shots.some(s => s.cell === c && s.hit)); }
function statusText(d, me, last) {
  const p = side(d, me), foe = otherUid(d, me);
  if (!p) return "Entre na partida para jogar.";
  if (!foe) return "Aguardando outro jogador entrar.";
  if (!p.ready) return "Posicione seus barcos e fique pronto.";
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
    let data = null, pending = false, joining = false;
    const draft = FLEET.map(() => null);
    let pick = 0, horizontal = true, hover = null;
    root.classList.add("battleship");
    const wrap = h("div", "sea-wrap");
    const status = h("div", "sea-status");
    const boards = h("div", "sea-boards");
    const ownBox = h("section", "sea-side"), foeBox = h("section", "sea-side");
    const ownTitle = h("h3", "", "Sua frota"), foeTitle = h("h3", "", "Tabuleiro inimigo");
    const own = h("div", "sea-board"), foe = h("div", "sea-board");
    const actions = h("div", "sea-actions");
    ownBox.append(ownTitle, own); foeBox.append(foeTitle, foe); boards.append(ownBox, foeBox);
    const tray = h("div", "sea-tray");
    wrap.append(status, boards, tray, actions); root.append(wrap);

    const me = () => api.me.uid;
    const run = fn => api.act((d) => fn(d)).then(ok => { pending = false; if (!ok) api.toast("Essa ação não está disponível agora."); }).catch(e => { pending = false; console.warn(e); api.toast("Não foi possível atualizar a batalha."); });

    const placing = () => { const p = side(data || {}, me()); return !!p && !p.ready; };
    function rotate() { horizontal = !horizontal; render(); }
    function place(n) {
      const at = draft.findIndex(s => s?.cells.includes(n));
      if (at >= 0) {                       // tocar num barco já colocado pega ele de volta
        horizontal = draft[at].cells[1] - draft[at].cells[0] === 1;
        draft[at] = null; pick = at;
      } else if (pick !== null) {
        const cells = shipCells(draft, pick, n, horizontal);
        if (!cells) return api.toast("O barco não cabe aí. Tente outra casa ou gire.");
        draft[pick] = { cells };
        const next = draft.indexOf(null);
        pick = next < 0 ? null : next;
      }
      render();
    }
    function shuffle() { randomFleet().forEach((s, i) => draft[i] = s); pick = null; render(); }
    function clear() { draft.fill(null); pick = 0; render(); }
    const onKey = e => { if (e.key.toLowerCase() === "r" && placing() && !e.ctrlKey && !e.metaKey && !e.target.closest?.("input, textarea, [contenteditable]")) rotate(); };
    let keyDoc = null;                     // muda quando a janela flutua

    function prepare() {
      if (pending || draft.includes(null)) return;
      pending = true;
      run(d => {
        const uid = me(), p = d.players?.[uid];
        if (!p || p.ready || Object.keys(d.players).length > 2) return null;
        const players = { ...d.players, [uid]: { ...p, ships: draft.map(s => ({ cells: s.cells })), shots: [], ready: true } };
        const ids = Object.keys(players);
        return { ...d, players, turn: ids.length === 2 && players[ids[0]].ready && players[ids[1]].ready ? ids[0] : d.turn, last: null };
      });
    }
    function fire(n) {
      if (!data) return;
      const rival = otherUid(data, me());
      const why = pending ? "Aguarde, o tiro anterior ainda está sendo enviado."
        : !side(data, me()) ? "Você está só assistindo esta partida."
        : data.winner ? "A partida já terminou."
        : !rival ? "Ainda falta o adversário entrar na atividade."
        : !side(data, rival).ready ? "O adversário ainda não ficou pronto."
        : data.turn !== me() ? "Ainda não é a sua vez."
        : side(data, me()).shots.some(s => s.cell === n) ? "Você já atirou nessa casa." : "";
      if (why) { status.textContent = why; api.toast(why); return; }
      const foe = otherUid(data, me()), p = side(data, me()), target = side(data, foe);
      if (!foe || !p?.ready || !target?.ready || p.shots.some(s => s.cell === n)) return;
      pending = true;
      run(d => {
        const uid = me(), opp = otherUid(d, uid), mine = d.players?.[uid], enemy = d.players?.[opp];
        if (!opp || d.winner || d.turn !== uid || !mine?.ready || !enemy?.ready || mine.shots.some(s => s.cell === n)) return null;
        const hit = allShipCells(enemy).includes(n);
        const players = { ...d.players, [uid]: { ...mine, shots: [...mine.shots, { cell: n, hit }] } };
        const winner = allHit({ ...enemy, shots: players[uid].shots });
        return { ...d, players, winner: winner ? uid : null, turn: winner ? uid : opp, last: { by: uid, cell: n, hit } };
      });
    }

    function setupBoard(box, mine) {
      const layer = h("div", "sea-layer");
      const cells = Array.from({ length: N * N }, (_, n) => {
        const b = h("button", "sea-cell"); b.type = "button";
        const [r, c] = rc(n); b.setAttribute("aria-label", `${String.fromCharCode(65 + c)}${r + 1}`);
        b.onclick = () => mine ? (placing() && place(n)) : fire(n);
        if (mine) {
          b.onpointerenter = b.onfocus = () => { hover = n; paintPreview(); };
          b.oncontextmenu = e => { if (placing()) { e.preventDefault(); rotate(); } };
        }
        return b;
      });
      box.append(...cells, layer);
      if (mine) box.onpointerleave = () => { hover = null; paintPreview(); };
      return { cells, layer };
    }
    const ownGrid = setupBoard(own, true), foeGrid = setupBoard(foe, false);

    function paintPreview() {
      ownGrid.layer.querySelector(".preview")?.remove();
      ownGrid.cells.forEach(b => b.classList.remove("blocked"));
      if (!placing() || pick === null || hover === null || draft.some(s => s?.cells.includes(hover))) return;
      const cells = shipCells(draft, pick, hover, horizontal);
      if (cells) ownGrid.layer.append(shipNode(pick, cells, "preview"));
      else ownGrid.cells[hover].classList.add("blocked");
    }

    function paintBoard(grid, owner, d) {
      const mine = owner === me(), p = side(d, owner);
      const attacks = (mine ? side(d, otherUid(d, me())) : side(d, me()))?.shots || [];
      // espectador: o "inimigo" é o primeiro jogador, então os tiros vêm do outro
      const marks = new Map((side(d, me()) ? attacks : side(d, otherUid(d, owner))?.shots || []).map(s => [s.cell, s]));
      grid.cells.forEach((b, n) => {
        b.className = "sea-cell";
        if (marks.has(n)) b.classList.add(marks.get(n).hit ? "hit" : "miss");
        if (!mine && side(d, me())?.ready && d.turn === me() && !d.winner && !marks.has(n)) b.classList.add("targetable");
      });
      const ships = mine && placing() ? draft : (p?.ships || []);
      grid.layer.replaceChildren();
      ships.forEach((s, i) => {
        if (!s) return;
        const sunk = s.cells.every(c => marks.get(c)?.hit);
        if (mine || sunk || d.winner) grid.layer.append(shipNode(i, s.cells, sunk ? "sunk" : ""));
      });
    }

    function paintTray() {
      tray.replaceChildren();
      tray.hidden = !placing();
      if (tray.hidden) return;
      FLEET.forEach((len, i) => {
        const b = h("button", "sea-pick" + (i === pick ? " on" : "") + (draft[i] ? " placed" : "")); b.type = "button";
        b.setAttribute("aria-pressed", i === pick);
        b.innerHTML = `<svg viewBox="0 0 ${len * 100} 100" style="width:${len * 16}px" aria-hidden="true">${shipArt(i, len)}</svg>`;
        b.append(h("small", "", NAMES[i] + (draft[i] ? " ✓" : "")));
        b.onclick = () => { draft[i] = null; pick = i; render(); };
        tray.append(b);
      });
    }

    function render() {
      if (!data) return;
      const last = data.last;
      status.textContent = statusText(data, me(), last);
      ownTitle.textContent = `${side(data, me())?.name || "Sua frota"} · Sua frota`;
      foeTitle.textContent = `Tabuleiro inimigo${otherUid(data, me()) ? " · " + side(data, otherUid(data, me())).name : ""}`;
      paintBoard(ownGrid, me(), data);
      paintBoard(foeGrid, otherUid(data, me()) || "", data);
      paintTray(); paintPreview();
      own.classList.toggle("placing", placing());
      foeBox.hidden = placing();
      boards.classList.toggle("solo", placing());
      if (keyDoc !== root.ownerDocument) {
        keyDoc?.removeEventListener("keydown", onKey);
        keyDoc = root.ownerDocument; keyDoc.addEventListener("keydown", onKey);
      }
      actions.replaceChildren();
      const p = side(data, me());
      if (p && !p.ready) {
        const btn = (label, fn, cls = "") => { const b = h("button", cls, label); b.type = "button"; b.onclick = fn; actions.append(b); return b; };
        btn(horizontal ? "Girar (deitado)" : "Girar (em pé)", rotate);
        btn("Sortear", shuffle);
        btn("Limpar", clear);
        btn("Ficar pronto", prepare, "primary").disabled = draft.includes(null);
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
        if (d.winner && d.players?.[me()] && Object.keys(d.players).length === 2) api.recordResult(d.winner === me() ? "w" : "l");
        if (!d.players?.[me()] && Object.keys(d.players || {}).length < 2 && !joining) {
          joining = true;
          run(cur => {
            if (cur.players?.[me()] || Object.keys(cur.players || {}).length >= 2) return null;
            return { ...cur, players: { ...cur.players, [me()]: { uid: me(), name: api.me.username, ships: [], shots: [], ready: false } } };
          }).finally(() => { joining = false; });
        }
      },
      pill(d) { const p = side(d, me()); if (d.winner) return { text: d.winner === me() ? "vitória" : "derrota", attn: false }; if (!p?.ready) return { text: "prepare sua frota", attn: true }; return { text: d.turn === me() ? "sua vez" : "vez do adversário", attn: d.turn === me() }; },
      destroy() { keyDoc?.removeEventListener("keydown", onKey); root.classList.remove("battleship"); root.replaceChildren(); }
    };
  }
};
