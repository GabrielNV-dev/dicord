// Regras do jogo (puras, sem Firebase): recebem a base e devolvem a base nova ou
// lançam GameError com a mensagem para o jogador. É aqui que se valida saldo, slots,
// população, limite de torres, escudo e aliança ANTES de qualquer gravação.
import { foundError } from "./gameLayout.js";
import {
  BUILD_SECONDS, MAX_BUILDERS, BUILDER_COST,
  TICK_MS, OFFLINE_CAP_MS, MAX_TICKS, START_GOLD, BASE_SLOTS, MAX_SLOTS, LEVELS, CENTER, expandCost,
  MAX_TOWERS, MAX_WALL, wallCost, SHIELD_MS, REPAIR_MS, ALLIANCE, MIN_DONATION,
  BUILDINGS, TROOPS, TROOP_TYPES, lotPop, isTower, BASE_INCOME } from "./gameConfig.js";

export class GameError extends Error {}
const fail = msg => { throw new GameError(msg); };

export const slotKey = i => "s" + i;
export const zeroTroops = () => ({ base: 0, archer: 0, heavy: 0, sniper: 0 });
export const sumTroops = t => TROOP_TYPES.reduce((n, k) => n + (t?.[k] | 0), 0);
export const troopPop = t => TROOP_TYPES.reduce((n, k) => n + (t?.[k] | 0) * TROOPS[k].pop, 0);
const clone = o => structuredClone(o);

/** Ilha nova: 600 de ouro, 8 slots livres e o Centro da Base (de graça). */
export function newIsland(name, now) {
  const slots = {};
  for (let i = 0; i < BASE_SLOTS; i++) slots[slotKey(i)] = "";
  return derive({
    name, jobs: {}, builders: 0, hq: null, tag: "", aid: "", gold: START_GOLD, goldAt: now, slotCount: BASE_SLOTS, slots, walls: 0,
    troops: zeroTroops(), out: zeroTroops(), shieldUntil: 0, repair: {}, wins: 0, losses: 0
  });
}

/** Recalcula (no próprio objeto) produção, cofre, população e torres a partir dos prédios. */
export function derive(isl) {
  let rate = 0, cap = CENTER.vault, popCap = CENTER.pop, towers = 0;
  for (const [key, id] of Object.entries(isl.slots)) {
    const b = BUILDINGS[id];
    if (!b) continue;
    if (b.tower) towers++;
    if (isl.jobs?.[key]) continue;          // em obra ainda não produz
    rate += b.gold || 0; cap += b.vault || 0; popCap += b.pop || 0;
  }
  isl.rate = rate > 0 ? rate : BASE_INCOME; isl.cap = cap; isl.popCap = popCap; isl.towers = towers;
  isl.pop = troopPop(isl.troops) + troopPop(isl.out) + (isl.builders | 0);
  return isl;
}

export const unlockedTroops = isl => {
  const set = new Set();
  for (const [key, id] of Object.entries(isl.slots)) if (!isl.jobs?.[key]) for (const t of BUILDINGS[id]?.unlocks || []) set.add(t);
  return set;
};
export const freeSlots = isl => Object.values(isl.slots).filter(v => !v).length;
export const isShielded = (isl, now) => (isl.shieldUntil || 0) > now;
export const towerActive = (isl, key, now) => !isl.jobs?.[key] && (isl.repair?.[key] || 0) <= now;

/** Ouro acumulado: 1 ciclo a cada 15 s; parado no limite do cofre; offline vale no máximo 20 min. */
export function settle(isl0, now) {
  const isl = derive(clone(isl0));
  for (const k of Object.keys(isl.repair || {})) if (isl.repair[k] <= now) delete isl.repair[k];
  const elapsed = now - isl.goldAt;
  if (elapsed > 0) {
    let ticks;
    if (elapsed > OFFLINE_CAP_MS) { ticks = MAX_TICKS; isl.goldAt = now; }
    else { ticks = Math.floor(elapsed / TICK_MS); isl.goldAt += ticks * TICK_MS; }
    if (isl.gold < isl.cap) isl.gold = Math.min(isl.cap, isl.gold + isl.rate * ticks);
  }
  if (isl.gold > isl.cap) isl.gold = isl.cap;
  return finishJobs(isl, now);
}

/** Quanto falta para o próximo ciclo de ouro, em ms (só para mostrar na tela). */
export const nextTickIn = (isl, now) => {
  const e = now - isl.goldAt;
  return e <= 0 ? TICK_MS : TICK_MS - (e % TICK_MS);
};

// ---------- construção ----------
export function build(isl0, key, type, now) {
  const b = BUILDINGS[type];
  if (!b) fail("Prédio desconhecido.");
  const isl = settle(isl0, now);
  if (!isl.hq) fail("Escolha primeiro um hexágono no mapa.");
  if (!(key in isl.slots)) fail("Esse espaço não existe.");
  if (isl.slots[key]) fail("Esse espaço já está ocupado.");
  if (isTower(type) && isl.towers >= MAX_TOWERS) fail(`Cada base pode ter no máximo ${MAX_TOWERS} torres.`);
  if (isl.gold < b.cost) fail("Ouro insuficiente.");
  isl.gold -= b.cost;
  isl.slots[key] = type;
  isl.jobs[key] = { left: BUILD_SECONDS[type] * 1000, n: freeBuilders(isl) > 0 ? 1 : 0, at: now };
  return derive(isl);
}

export function demolish(isl0, key, now) {
  const isl = settle(isl0, now);
  const id = isl.slots[key];
  if (!id) fail("Não há nada para demolir aqui.");
  isl.slots[key] = "";
  delete isl.repair[key];
  delete isl.jobs[key];
  derive(isl);
  if (isl.pop > isl.popCap) fail("Não dá para demolir: as tropas ficariam sem moradia. Reduza o exército antes.");
  if (isl.gold > isl.cap) fail("Não dá para demolir: o cofre ficaria menor que o seu ouro. Gaste ouro antes.");
  return isl;
}

export function expand(isl0, now) {
  const isl = settle(isl0, now);
  if (isl.slotCount >= MAX_SLOTS) fail("A base já está no tamanho máximo (8x8).");
  const cost = expandCost(isl.slotCount);
  if (isl.gold < cost) fail("Ouro insuficiente (bancos aumentam o cofre).");
  isl.gold -= cost;
  return derive(toLevel(isl, LEVELS[LEVELS.indexOf(isl.slotCount) + 1]));
}

/** Ajusta para um tamanho válido (contas antigas sobem para o próximo, sem perder prédios). */
export function toLevel(isl, n) {
  isl.slotCount = LEVELS.find(v => v >= n) || MAX_SLOTS;
  for (let i = 0; i < isl.slotCount; i++) isl.slots[slotKey(i)] ||= "";
  return isl;
}

export function found(isl0, hq, others, now) {
  const isl = settle(isl0, now);
  if (isl.hq) fail("Sua base já foi fundada.");
  const why = foundError(hq, others);
  if (why) fail(why);
  isl.hq = { c: hq.c, r: hq.r };
  return isl;
}

export function upgradeWall(isl0, now) {
  const isl = settle(isl0, now);
  if (isl.walls >= MAX_WALL) fail("A muralha já está no nível máximo.");
  const cost = wallCost(isl.walls + 1);
  if (isl.gold < cost) fail("Ouro insuficiente.");
  isl.gold -= cost;
  isl.walls++;
  return derive(isl);
}

// ---------- exército ----------
export function recruit(isl0, type, lots, now) {
  const t = TROOPS[type];
  if (!t) fail("Tropa desconhecida.");
  lots = lots | 0;
  if (lots < 1 || lots > 50) fail("Quantidade de lotes inválida.");
  const isl = settle(isl0, now);
  if (!unlockedTroops(isl).has(type)) fail(`Construa ${BUILDINGS[t.needs].name} para recrutar ${t.name}.`);
  const cost = t.cost * lots;
  if (isl.gold < cost) fail("Ouro insuficiente.");
  if (isl.pop + lotPop(type) * lots > isl.popCap) fail("Sem vagas de população. Construa Casas ou Apartamentos.");
  isl.gold -= cost;
  isl.troops[type] += t.lot * lots;
  return derive(isl);
}

/** Tira tropas de casa (ataque ou guarnição): continuam contando na população em "out". */
export function sendOut(isl0, troops, now) {
  const isl = settle(isl0, now);
  let total = 0;
  for (const t of TROOP_TYPES) {
    const n = troops[t] | 0;
    if (n < 0) fail("Quantidade inválida.");
    if (n > isl.troops[t]) fail(`Você não tem ${TROOPS[t].name} suficiente em casa.`);
    total += n;
  }
  if (total < 1) fail("Escolha pelo menos uma tropa.");
  for (const t of TROOP_TYPES) { const n = troops[t] | 0; isl.troops[t] -= n; isl.out[t] += n; }
  return derive(isl);
}

/** Tropas voltam para casa (sobreviventes) e deixam de estar "fora" (as enviadas). */
export function bringHome(isl0, survivors, sent, now) {
  const isl = settle(isl0, now);
  for (const t of TROOP_TYPES) {
    isl.troops[t] += survivors?.[t] | 0;
    isl.out[t] = Math.max(0, isl.out[t] - (sent?.[t] | 0));
  }
  return derive(isl);
}

// ---------- efeitos do combate e doações ----------
export function applyClaim(isl0, { loot = 0, survivors, sent, won }, now) {
  const isl = bringHome(isl0, survivors, sent, now);
  isl.gold = Math.min(isl.cap, isl.gold + (loot | 0));
  if (won) isl.wins++; else isl.losses++;
  return isl;
}

/** Defensor sofre o resultado: perdas, saque, escudo e torres em reparo. */
export function applyHit(isl0, { loot = 0, losses = {}, shield = false, towersDown = [] }, now) {
  const isl = settle(isl0, now);
  isl.gold = Math.max(0, isl.gold - loot);
  for (const t of TROOP_TYPES) isl.troops[t] = Math.max(0, isl.troops[t] - (losses[t] | 0));
  if (shield) {
    isl.shieldUntil = now + SHIELD_MS;
    for (const k of towersDown) isl.repair[k] = now + REPAIR_MS;
  }
  return derive(isl);
}

export function donationParts(amount) {
  amount = amount | 0;
  const fee = Math.max(1, Math.floor(amount * ALLIANCE.donationFee));
  return { fee, net: amount - fee };
}

export function checkDonation(isl, receiver, amount, now) {
  amount = amount | 0;
  if (amount < MIN_DONATION) fail(`A doação mínima é de ${MIN_DONATION} de ouro.`);
  const me = settle(isl, now);
  if (me.gold < amount) fail("Ouro insuficiente.");
  const them = settle(receiver, now);
  const { net } = donationParts(amount);
  if (them.cap - them.gold < net) fail("O cofre do aliado não comporta essa doação.");
  return { me, net, fee: amount - net };
}

export function payAllianceCost(isl0, now) {
  const isl = settle(isl0, now);
  if (isl.aid) fail("Você já está em uma aliança.");
  if (isl.gold < ALLIANCE.cost) fail(`Criar uma aliança custa ${ALLIANCE.cost.toLocaleString("pt-BR")} de ouro.`);
  isl.gold -= ALLIANCE.cost;
  return isl;
}

// ---------- defesa (para o motor de combate) ----------
export function defenseOf(isl, now) {
  const towers = [];
  for (const [key, id] of Object.entries(isl.slots).sort((a, b) => a[0].slice(1) - b[0].slice(1)))
    if (isTower(id) && towerActive(isl, key, now)) towers.push({ key, type: id });
  return { walls: isl.walls | 0, towers, troops: { ...isl.troops } };
}

export function powerOf(troops) {
  return TROOP_TYPES.reduce((n, t) => n + (troops?.[t] | 0) * TROOPS[t].atk, 0);
}

export function cleanTag(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5); }
export function cleanAllianceName(s) { return String(s || "").trim().replace(/\s+/g, " ").slice(0, 24); }

// ---------- construtores e obras ----------
export const totalBuilders = isl => 1 + (isl.builders | 0);
export const freeBuilders = isl => totalBuilders(isl) - Object.values(isl.jobs || {}).reduce((s, j) => s + j.n, 0);
export const jobEnd = j => (j.n ? j.at + j.left / j.n : Infinity);
export const jobLeft = (j, now) => Math.max(0, j.left - Math.max(0, now - j.at) * j.n);

/** Conclui as obras prontas; quem ficou livre vai para uma obra parada. */
function finishJobs(isl, now) {
  isl.jobs ||= {};
  for (;;) {
    const [key, job] = Object.entries(isl.jobs).sort((a, b) => jobEnd(a[1]) - jobEnd(b[1]))[0] || [];
    if (!job || jobEnd(job) > now) return derive(isl);
    delete isl.jobs[key];
    const next = Object.values(isl.jobs).find(j => !j.n);
    if (next) { next.n = job.n; next.at = Math.round(jobEnd(job)); }
  }
}

/** Põe n construtores na obra. "all" traz todos, tirando das outras. */
export function assign(isl0, key, n, now) {
  const isl = settle(isl0, now), job = isl.jobs[key];
  if (!job) fail("Essa obra já terminou.");
  for (const j of Object.values(isl.jobs)) { j.left = Math.round(jobLeft(j, now)); j.at = now; }
  if (n === "all") { for (const j of Object.values(isl.jobs)) j.n = 0; job.n = totalBuilders(isl); }
  else {
    if (n > job.n + freeBuilders(isl)) fail("Nenhum construtor livre. Tire de outra obra primeiro.");
    job.n = Math.max(0, n | 0);
  }
  return isl;
}

export function hireBuilder(isl0, now) {
  const isl = settle(isl0, now);
  if (!Object.entries(isl.slots).some(([k, id]) => id === "college" && !isl.jobs[k])) fail("Termine uma Faculdade primeiro.");
  if (isl.builders >= MAX_BUILDERS) fail("Você já tem o máximo de construtores.");
  if (isl.gold < BUILDER_COST) fail("Ouro insuficiente.");
  if (isl.pop + 1 > isl.popCap) fail("Sem vagas de população.");
  isl.gold -= BUILDER_COST;
  isl.builders++;
  return derive(isl);
}
