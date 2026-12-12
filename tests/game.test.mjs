// Testes das regras puras e do combate. Rode com:  node tests/game.test.mjs
import assert from "node:assert/strict";
import { resolveBattle } from "../js/game/combatEngine.js";
import * as L from "../js/game/gameLogic.js";
import { TICK_MS, OFFLINE_CAP_MS, BUILDINGS } from "../js/game/gameConfig.js";

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
const throws = (fn, re) => assert.throws(fn, e => e instanceof L.GameError && re.test(e.message));
const T0 = 1_000_000;

t("ilha nova: 600 ouro, 8 slots, centro dá 10 vagas e cofre 2.500", () => {
  const i = L.newIsland("a", T0);
  assert.equal(i.gold, 600); assert.equal(i.slotCount, 8); assert.equal(i.cap, 2500); assert.equal(i.popCap, 10); assert.equal(i.rate, 20);
  assert.equal(Object.keys(i.slots).length, 8);
});
t("construir: custo, produção e cofre", () => {
  let i = L.newIsland("a", T0);
  i = L.build(i, "s0", "farm", T0);
  assert.equal(i.gold, 0); assert.equal(i.rate, 120);
  throws(() => L.build(i, "s0", "farm", T0), /ocupado/);
  throws(() => L.build(i, "s1", "mine", T0), /insuficiente/);
});
t("economia: 15 s por ciclo, trava no cofre e limite offline de 20 min", () => {
  let i = L.newIsland("a", T0); i = L.build(i, "s0", "farm", T0);
  assert.equal(L.settle(i, T0 + TICK_MS - 1).gold, 0);
  assert.equal(L.settle(i, T0 + TICK_MS).gold, 120);
  assert.equal(L.settle(i, T0 + 5 * TICK_MS + 3000).gold, 600);
  // 2 horas fechado, cofre pequeno: o cofre (2.500) trava o ganho
  assert.equal(L.settle(i, T0 + 2 * 3600e3).gold, 2500);
  // com cofre grande (3 bancos = 11.500): vale só 80 ciclos (20 min) = 9.600, mesmo após 5 h
  const j = L.newIsland("b", T0); j.gold = 0; j.slots.s0 = "farm"; j.slots.s1 = "bank"; j.slots.s2 = "bank"; j.slots.s3 = "bank"; L.derive(j);
  assert.equal(j.cap, 11500);
  assert.equal(L.settle(j, T0 + 5 * 3600e3).gold, 80 * 120);
  assert.equal(OFFLINE_CAP_MS / TICK_MS, 80);
});
t("ouro parado quando o cofre está cheio", () => {
  let i = L.newIsland("a", T0); i.gold = 2500; i.slots.s0 = "farm"; L.derive(i);
  assert.equal(L.settle(i, T0 + 10 * TICK_MS).gold, 2500);
});
t("limite de 4 torres", () => {
  let i = L.newIsland("a", T0); i.gold = 2500; i.slotCount = 16;
  for (let k = 8; k < 16; k++) i.slots["s" + k] = "";
  i.cap = 99999; i.gold = 2500;
  for (let k = 0; k < 4; k++) { i.gold = 1000; i = L.build(i, "s" + k, "tower_archer", T0); }
  i.gold = 1000;
  throws(() => L.build(i, "s4", "tower_archer", T0), /4 torres/);
});
t("expansão de terreno até 16 e demolição liberam slots", () => {
  let i = L.newIsland("a", T0);
  i.slots.s0 = "bank"; i.slots.s1 = "bank"; L.derive(i);            // cofre 8.500 (a última expansão custa 4.000)
  for (let k = 0; k < 8; k++) { i.gold = 8000; i = L.expand(i, T0); }
  assert.equal(i.slotCount, 16);
  i.gold = 8000; throws(() => L.expand(i, T0), /máximo/);
  i.slots.s5 = "farm"; L.derive(i); i.gold = 10; i = L.demolish(i, "s5", T0);
  assert.equal(i.slots.s5, ""); assert.equal(i.rate, 20);
  // com pouco cofre, a expansão cara não cabe: é preciso construir bancos antes
  const p = L.newIsland("p", T0); p.slotCount = 15; for (let k = 8; k < 15; k++) p.slots["s" + k] = ""; p.gold = 2500;
  throws(() => L.expand(p, T0), /insuficiente/);
});
t("muralha nível 1 a 5 custa 500 × nível", () => {
  let i = L.newIsland("a", T0); i.gold = 2500;
  i = L.upgradeWall(i, T0); assert.equal(i.gold, 2000);
  i = L.upgradeWall(i, T0); assert.equal(i.gold, 1000);
  throws(() => L.upgradeWall(i, T0), /insuficiente/ ); // nível 3 custa 1.500
});
t("recrutar: exige prédio, ouro e vagas", () => {
  let i = L.newIsland("a", T0); i.gold = 2500;
  throws(() => L.recruit(i, "base", 1, T0), /Construa Cabana/);
  i.slots.s0 = "cabin"; L.derive(i);
  i = L.recruit(i, "base", 1, T0); assert.equal(i.troops.base, 5); assert.equal(i.gold, 2250); assert.equal(i.pop, 5);
  i = L.recruit(i, "archer", 1, T0); assert.equal(i.troops.archer, 2); // pop 7/10
  throws(() => L.recruit(i, "base", 1, T0), /vagas/);                  // 7+5 > 10
  throws(() => L.recruit(i, "heavy", 1, T0), /Acampamento/);
});
t("tropas fora de casa continuam ocupando população", () => {
  let i = L.newIsland("a", T0); i.slots.s0 = "cabin"; i.gold = 2000; L.derive(i);
  i = L.recruit(i, "base", 2, T0); assert.equal(i.pop, 10);
  i = L.sendOut(i, { base: 10 }, T0); assert.equal(i.troops.base, 0); assert.equal(i.out.base, 10); assert.equal(i.pop, 10);
  throws(() => L.recruit(i, "base", 1, T0), /vagas/);
  i = L.bringHome(i, { base: 7 }, { base: 10 }, T0); assert.equal(i.troops.base, 7); assert.equal(i.out.base, 0); assert.equal(i.pop, 7);
});
t("demolir casa com tropas é bloqueado", () => {
  let i = L.newIsland("a", T0); i.slots.s0 = "house"; i.slots.s1 = "cabin"; i.gold = 2500; L.derive(i);
  i = L.recruit(i, "base", 4, T0); // 20 de pop (cap 25)
  throws(() => L.demolish(i, "s0", T0), /moradia/);
});
t("doação: taxa fixa de 10% e respeito ao cofre", () => {
  assert.deepEqual(L.donationParts(1000), { fee: 100, net: 900 });
  const a = L.newIsland("a", T0), b = L.newIsland("b", T0);
  a.gold = 2000; b.gold = 2400;
  throws(() => L.checkDonation(a, b, 500, T0), /cofre do aliado/);
  assert.equal(L.checkDonation(a, b, 100, T0).net, 90);
  throws(() => L.checkDonation(a, b, 5, T0), /mínima/);
});

// ---------- combate ----------
const def = (o = {}) => ({ walls: 0, towers: [], troops: {}, garrisons: [], ...o });
t("sem defesa: atacante vence sem rodadas", () => {
  const r = resolveBattle({ attackers: { base: 5 }, defender: def() });
  assert.equal(r.won, true); assert.equal(r.rounds.length, 0); assert.equal(r.attackerSurvivors.base, 5);
});
t("muralha absorve o dano antes das torres", () => {
  const r = resolveBattle({ attackers: { sniper: 3 }, defender: def({ walls: 5, towers: [{ key: "s0", type: "tower_archer" }] }) });
  assert.ok(r.rounds[0].wall > 0 && r.rounds[0].towers === 0, "rodada 1 só bate na muralha");
});
t("determinístico e no máximo 5 rodadas", () => {
  const input = { attackers: { heavy: 20, sniper: 6, base: 20 }, defender: def({ walls: 3, towers: [{ key: "s0", type: "tower_cannon" }, { key: "s1", type: "tower_sentinel" }], troops: { heavy: 10, archer: 10 } }) };
  const a = resolveBattle(structuredClone(input)), b = resolveBattle(structuredClone(input));
  assert.deepEqual(a, b); assert.ok(a.rounds.length <= 5);
});
t("canhão causa +25% em pesados", () => {
  const one = { key: "s0", type: "tower_cannon" };
  const h = resolveBattle({ attackers: { heavy: 1 }, defender: def({ towers: [one] }) });
  // 110*1.25 = 137,5 por rodada em 140 HP: sobrevive à rodada 1 e cai na 2
  assert.equal(h.rounds[0].attAlive, 1); assert.equal(h.rounds[1]?.attAlive ?? 0, 0);
  const b = resolveBattle({ attackers: { base: 3 }, defender: def({ towers: [one] }) });
  assert.equal(b.rounds[0].attAlive, 1); assert.equal(b.rounds[1].attAlive, 0); // 120 HP de base: 110 de dano deixa 1 vivo, cai na rodada 2
});
t("sentinela prioriza o maior ATK (sniper morre primeiro)", () => {
  const r = resolveBattle({ attackers: { sniper: 1, heavy: 3 }, defender: def({ towers: [{ key: "s0", type: "tower_sentinel" }] }) });
  assert.equal(r.attackerLosses.sniper, 1);      // 210 de dano mira o sniper (45 HP) e sobra
  assert.equal(r.rounds[0].attAlive, 2);       // sniper morreu e o resto do dano pegou 1 pesado
});
t("guarnição aliada defende e suas perdas são separadas", () => {
  const r = resolveBattle({ attackers: { heavy: 10, base: 10 }, defender: def({ troops: { base: 5 }, garrisons: [{ uid: "amigo", troops: { archer: 6 } }] }) });
  assert.ok(Object.keys(r.garrisonLosses).length <= 1);
  if (r.garrisonLosses.amigo) assert.ok(r.garrisonLosses.amigo.archer > 0);
});
t("empate em 5 rodadas favorece o defensor", () => {
  const r = resolveBattle({ attackers: { base: 1 }, defender: def({ walls: 5, troops: { heavy: 30 } }) });
  assert.equal(r.won, false);
});
t("defensor: saque 25%, escudo de 15 min e reparo de 3 min", () => {
  let i = L.newIsland("d", T0); i.gold = 2000; i.slots.s0 = "tower_archer"; L.derive(i);
  const h = L.applyHit(i, { loot: 500, losses: { base: 0 }, shield: true, towersDown: ["s0"] }, T0);
  assert.equal(h.gold, 1500); assert.equal(h.shieldUntil, T0 + 15 * 60e3); assert.equal(h.repair.s0, T0 + 3 * 60e3);
  assert.equal(L.isShielded(h, T0 + 14 * 60e3), true); assert.equal(L.isShielded(h, T0 + 15 * 60e3), false);
  assert.equal(L.defenseOf(h, T0 + 1000).towers.length, 0);
  assert.equal(L.defenseOf(h, T0 + 3 * 60e3).towers.length, 1);
});
t("sem prédio de produção a renda básica evita travar o jogo", () => {
  let i = L.newIsland("a", 0);
  i = L.build(i, "s0", "house", 0); i = L.demolish(i, "s0", 0);       // gastou 400 e perdeu a casa
  assert.equal(i.gold, 200);
  i = L.settle(i, 15000 * 21);                                         // ~5 min de renda básica
  assert.ok(i.gold >= 600, "volta a poder comprar uma fazenda");
  i = L.build(i, "s0", "farm", 15000 * 21);
  assert.equal(i.rate, 120, "com fazenda a renda básica some");
});

// ---------- mapa: posição das ilhas ----------
import { spiral, layout, stableOrder, cellPx } from "../js/game/gameLayout.js";
import { SLOT_HEX } from "../js/game/gameWorld.js";
t("espiral: 1 + 6 + 12 células, sem repetir, anel 1 colado no centro", () => {
  const cells = spiral(19), keys = new Set(cells.map(c => c.join(",")));
  assert.equal(keys.size, 19);
  const dist = ([q, r]) => Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
  assert.deepEqual(cells.slice(1, 7).map(dist), [1, 1, 1, 1, 1, 1]);
  assert.deepEqual(cells.slice(7).map(dist), Array(12).fill(2));
});
t("layout: eu fico no centro e ninguém sobrepõe ninguém", () => {
  const others = stableOrder(Array.from({ length: 30 }, (_, i) => ({ uid: "u" + i, createdMs: 1000 + (i * 7919) % 31 })));
  const pos = layout("eu", others);
  assert.deepEqual(pos.get("eu"), [0, 0]);
  const pts = [...pos.values()];
  for (let a = 0; a < pts.length; a++) for (let b = a + 1; b < pts.length; b++) assert.ok(Math.hypot(pts[a][0] - pts[b][0], pts[a][1] - pts[b][1]) > 400, "ilhas muito coladas");
});
t("layout estável: conta nova entra no anel de fora e ninguém muda de lugar", () => {
  const base = stableOrder([{ uid: "b", createdMs: 20 }, { uid: "a", createdMs: 10 }, { uid: "c", createdMs: 30 }]);
  const before = layout("eu", base);
  const after = layout("eu", stableOrder([...base, { uid: "novo", createdMs: 99 }]));
  for (const o of base) assert.deepEqual(after.get(o.uid), before.get(o.uid));
});
t("terrenos: 16 posições hexagonais únicas, todas no raio 1 ou 2 e fora do Centro", () => {
  assert.equal(SLOT_HEX.length, 16);
  assert.equal(new Set(SLOT_HEX.map(s => s.join(","))).size, 16);
  for (const [q, r] of SLOT_HEX) { const d = Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)); assert.ok(d === 1 || d === 2); }
});

console.log(`\n${n} testes passaram`);
