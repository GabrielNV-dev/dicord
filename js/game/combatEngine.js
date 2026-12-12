// Motor de combate: puro e determinístico (sem sorteio), no máximo 5 rodadas.
// Quem rodar o combate (atacante ou defensor) chega ao mesmo resultado.
//
// Ordem do dano no defensor: Muralha → Torres → Tropas defensoras (próprias e depois guarnição aliada).
// Dano nos atacantes: Pesados → Base → Arqueiros → Snipers (linha de frente primeiro),
// exceto a Sentinela, que mira o maior ATK, e o Canhão, que causa +25% em Pesados.
import { TROOPS, TROOP_TYPES, BUILDINGS, MAX_ROUNDS, wallHp } from "./gameConfig.js";

const FRONT = ["heavy", "base", "archer", "sniper"];       // ordem padrão de alvo
const EPS = 1e-9;
const alive = s => Math.max(0, Math.ceil(s.pool / s.hp - EPS));
const fmt = n => Math.round(n).toLocaleString("pt-BR");

function stackOf(type, count) {
  const t = TROOPS[type];
  return { type, hp: t.hp, atk: t.atk, pool: count * t.hp, start: count };
}

// aplica um "pacote" de dano nas pilhas de atacantes na ordem indicada
function hitAttackers(stacks, order, dmg, vsHeavy = 1) {
  for (const type of order) {
    const s = stacks.find(x => x.type === type);
    if (!s || s.pool <= EPS || dmg <= EPS) continue;
    const m = type === "heavy" ? vsHeavy : 1;
    if (dmg * m >= s.pool) { dmg -= s.pool / m; s.pool = 0; } else { s.pool -= dmg * m; dmg = 0; }
  }
}

/**
 * attackers: { base, archer, heavy, sniper }  (quantidades)
 * defender:  { walls, towers: [{ key, type }], troops: { ... }, garrisons: [{ uid, troops: { ... } }] }
 */
export function resolveBattle({ attackers, defender }) {
  const att = TROOP_TYPES.filter(t => (attackers[t] | 0) > 0).map(t => stackOf(t, attackers[t] | 0));
  const wall = { hp: wallHp(defender.walls | 0) };
  const towers = (defender.towers || []).map(t => {
    const b = BUILDINGS[t.type];
    return { key: t.key, type: t.type, hp: b.hp, atk: b.atk, bonus: b.bonusVsHeavy || 1, sentinel: !!b.focusMaxAtk };
  });
  // tropas defensoras: primeiro as da ilha, depois as guarnições aliadas
  const dstacks = [];
  for (const t of TROOP_TYPES) if ((defender.troops?.[t] | 0) > 0) dstacks.push({ owner: "own", ...stackOf(t, defender.troops[t] | 0) });
  for (const g of defender.garrisons || [])
    for (const t of TROOP_TYPES) if ((g.troops?.[t] | 0) > 0) dstacks.push({ owner: g.uid, ...stackOf(t, g.troops[t] | 0) });

  const log = [];
  const rounds = [];
  const defAlive = () => towers.some(t => t.hp > EPS) || dstacks.some(s => alive(s) > 0);
  const attAlive = () => att.reduce((n, s) => n + alive(s), 0);
  let won = false, decided = false;

  if (!att.length) { decided = true; log.push("Nenhuma tropa foi enviada."); }
  else if (!defAlive()) { won = true; decided = true; log.push("A ilha não tinha torres nem tropas: sem resistência."); }

  for (let r = 1; r <= MAX_ROUNDS && !decided; r++) {
    // 1) poder de fogo no início da rodada (as duas partes atacam ao mesmo tempo)
    let aDmg = att.reduce((n, s) => n + alive(s) * s.atk, 0);
    const packets = [];
    for (const t of towers) if (t.hp > EPS) packets.push({ dmg: t.atk, order: t.sentinel ? "maxAtk" : "front", vsHeavy: t.bonus });
    for (const s of dstacks) { const n = alive(s); if (n) packets.push({ dmg: n * s.atk, order: "front", vsHeavy: 1 }); }

    // 2) dano dos atacantes: muralha → torres → tropas
    let toWall = Math.min(aDmg, wall.hp); wall.hp -= toWall; aDmg -= toWall;
    let toTowers = 0, toTroops = 0;
    for (const t of towers) { if (aDmg <= EPS) break; if (t.hp <= EPS) continue; const d = Math.min(aDmg, t.hp); t.hp -= d; aDmg -= d; toTowers += d; }
    for (const s of dstacks) { if (aDmg <= EPS) break; if (s.pool <= EPS) continue; const d = Math.min(aDmg, s.pool); s.pool -= d; aDmg -= d; toTroops += d; }

    // 3) dano da defesa nos atacantes
    let defTotal = 0;
    for (const p of packets) {
      defTotal += p.dmg;
      const order = p.order === "maxAtk"
        ? [...att].filter(s => s.pool > EPS).sort((a, b) => b.atk - a.atk).map(s => s.type)
        : FRONT;
      hitAttackers(att, order, p.dmg, p.vsHeavy);
    }

    const a = attAlive();
    rounds.push({ n: r, wall: toWall, towers: toTowers, troops: toTroops, def: defTotal, attAlive: a });
    log.push(`Rodada ${r}: atacantes causaram ${fmt(toWall + toTowers + toTroops)} de dano` +
      (toWall ? ` (muralha ${fmt(toWall)})` : "") + `; a defesa causou ${fmt(defTotal)}. Restam ${a} atacante(s).`);

    if (a === 0) { won = false; decided = true; log.push("Todos os atacantes caíram."); }
    else if (!defAlive()) { won = true; decided = true; log.push("A defesa da ilha foi destruída."); }
  }
  if (!decided) log.push(`Fim das ${MAX_ROUNDS} rodadas: a defesa resistiu.`);

  const attackerSurvivors = {}, attackerLosses = {};
  for (const t of TROOP_TYPES) {
    const sent = attackers[t] | 0, s = att.find(x => x.type === t), left = s ? alive(s) : 0;
    attackerSurvivors[t] = left; attackerLosses[t] = sent - left;
  }
  const defenderLosses = {}, garrisonLosses = {};
  for (const s of dstacks) {
    const lost = s.start - alive(s);
    if (!lost) continue;
    if (s.owner === "own") defenderLosses[s.type] = (defenderLosses[s.type] || 0) + lost;
    else (garrisonLosses[s.owner] ||= {})[s.type] = lost;
  }
  return {
    won, rounds, log,
    attackerSurvivors, attackerLosses, defenderLosses, garrisonLosses,
    destroyedTowers: towers.filter(t => t.hp <= EPS).map(t => t.key),
    wallHpLeft: Math.max(0, Math.round(wall.hp))
  };
}
