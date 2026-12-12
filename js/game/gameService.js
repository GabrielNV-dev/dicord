// Sincronização do jogo de ilhas com o Firestore (única parte que fala com o banco).
//
// Regras de ouro do desenho (o projeto não tem servidor, só Firestore + regras):
//  - cada documento tem UM escritor estável (o dono da base, o dono da guarnição, etc.);
//  - efeitos entre jogadores usam documentos "de reivindicação" que as regras conferem:
//      battles  (saque e sobreviventes: o atacante resgata uma vez só),
//      gifts    (doações: o aliado resgata e o documento some),
//      attacks  (ataque em voo; quem chegar primeiro resolve, atacante ou defensor);
//  - toda alteração da própria base é uma transação: lê, valida (gameLogic) e grava.
import { db } from "../firebase.js";
import {
  doc, collection, getDoc, getDocs, getDocFromServer, runTransaction, onSnapshot, query, where, limit, deleteDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { state } from "../state.js";
import * as G from "./gameLogic.js";
import { resolveBattle } from "./combatEngine.js";
import { TRAVEL_MS, LOOT_PCT, ALLIANCE, TROOP_TYPES } from "./gameConfig.js";
import { stableOrder } from "./gameLayout.js";

export { GameError } from "./gameLogic.js";
const bad = msg => { throw new G.GameError(msg); };

/* ---------- estado em memória (a interface só lê daqui) ---------- */
const S = {
  ready: false,
  island: null,        // minha base (documento, sem projeção de ouro)
  alliance: null,      // minha aliança { id, name, tag, leader, members, names }
  attacksIn: [], attacksOut: [],
  battles: [],         // histórico (mais novos primeiro)
  garrHosted: [],      // guarnições aliadas na MINHA base
  garrMine: [],        // minhas tropas estacionadas em ilhas de aliados
  invites: [], gifts: [],
  players: []          // lista de outras ilhas (carregada sob demanda)
};
export const getGame = () => S;

const listeners = new Set();
export const onGame = fn => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = (event, data) => listeners.forEach(fn => { try { fn(S, event, data); } catch (e) { console.error(e); } });

let unsubs = [], allianceUnsub = null, timer = null, started = false, offset = 0, gen = 0;
export const now = () => Date.now() + offset;           // relógio ajustado ao do servidor
const me = () => state.me.uid;

/* ---------- referências ---------- */
const islRef = uid => doc(db, "islands", uid);
const allyRef = id => doc(db, "alliances", id);
const col = name => collection(db, name);

// ids que, em ordem alfabética, vêm do mais novo para o mais velho (assim limit() pega os recentes)
const genId = () => (9999999999999 - Date.now()).toString(36).padStart(9, "0") + "_" + Math.random().toString(36).slice(2, 8);

const normTroops = t => Object.fromEntries(TROOP_TYPES.map(k => [k, Math.max(0, Number(t?.[k]) | 0)]));

/** Documento do Firestore -> ilha pura (nunca confie em campos ausentes). */
export function fromDoc(d) {
  const slots = {};
  for (const [k, v] of Object.entries(d.slots || {})) slots[k] = typeof v === "string" ? v : "";
  const i = {
    name: String(d.name || ""), builders: Number(d.builders) | 0, jobs: structuredClone(d.jobs || {}), hq: d.hq ? { c: d.hq.c | 0, r: d.hq.r | 0 } : null, tag: String(d.tag || ""), aid: String(d.aid || ""),
    gold: Number(d.gold) || 0, goldAt: Number(d.goldAt) || 0,
    slotCount: Number(d.slotCount) || 8, slots, walls: Number(d.walls) | 0,
    troops: normTroops(d.troops), out: normTroops(d.out),
    shieldUntil: Number(d.shieldUntil) || 0, repair: { ...(d.repair || {}) },
    wins: Number(d.wins) | 0, losses: Number(d.losses) | 0
  };
  return G.derive(G.toLevel(i, i.slotCount));
}

/** Ilha pura -> campos gravados (lista fechada: é o que as regras aceitam). */
function docOf(i) {
  G.derive(i);
  return {
    name: i.name, builders: i.builders | 0, jobs: i.jobs || {}, hq: i.hq || null, tag: i.tag, aid: i.aid, gold: i.gold, goldAt: i.goldAt,
    slotCount: i.slotCount, slots: i.slots, walls: i.walls, troops: i.troops, out: i.out,
    shieldUntil: i.shieldUntil, repair: i.repair, wins: i.wins, losses: i.losses,
    rate: i.rate, cap: i.cap, popCap: i.popCap, pop: i.pop, towers: i.towers,
    updatedAt: serverTimestamp()
  };
}

/* ---------- início: a base nasce junto com a conta ---------- */
async function ensureIsland() {
  const uid = me(), ref = islRef(uid);
  await runTransaction(db, async tx => {
    const s = await tx.get(ref), t = now();
    if (!s.exists()) {
      tx.set(ref, { ...docOf(G.newIsland(state.me.username, t)), createdAt: serverTimestamp() });
      return;
    }
    const isl = G.settle(fromDoc(s.data()), t);
    isl.name = state.me.username;
    if (isl.aid) {                                  // saiu/foi expulso da aliança enquanto estava fora?
      const a = await tx.get(allyRef(isl.aid));
      if (!a.exists() || !a.data().members.includes(uid)) { isl.aid = ""; isl.tag = ""; }
    }
    tx.update(ref, docOf(isl));
  });
  try {                                              // ajusta o relógio ao do servidor
    const s = await getDocFromServer(ref), ts = s.data()?.updatedAt?.toMillis?.();
    if (ts) offset = Math.max(-36e5, Math.min(36e5, ts - Date.now()));
  } catch (e) { /* segue com o relógio local */ }
}

export async function startGame() {
  if (started || !state.me) return;
  started = true;
  const my = ++gen, uid = me();
  try { await ensureIsland(); } catch (e) { console.warn("Ilha:", e); }
  if (my !== gen) return;

  const seen = { in: new Set(), battles: null, invites: null, gifts: null };
  const sub = (q, fn) => unsubs.push(onSnapshot(q, fn, e => console.warn("Jogo:", e.code || e)));

  sub(islRef(uid), s => {
    S.island = s.exists() ? fromDoc(s.data()) : null;
    S.ready = true;
    watchAlliance();
    emit("island");
  });

  const attackOf = d => {
    const a = d.data(), sent = a.sentAt?.toMillis?.();
    return { id: d.id, ...a, sentMs: sent ?? now(), pending: !sent };
  };
  sub(query(col("attacks"), where("defender", "==", uid)), snap => {
    S.attacksIn = snap.docs.map(attackOf);
    for (const a of S.attacksIn) if (!seen.in.has(a.id)) { seen.in.add(a.id); emit("incoming", a); }
    emit("attacks");
  });
  sub(query(col("attacks"), where("attacker", "==", uid)), snap => { S.attacksOut = snap.docs.map(attackOf); emit("attacks"); });

  sub(query(col("battles"), where("parts", "array-contains", uid), limit(40)), snap => {
    const list = snap.docs.map(d => ({ id: d.id, ...d.data(), atMs: d.data().at?.toMillis?.() || now() }));
    list.sort((a, b) => (a.id < b.id ? -1 : 1));       // ids invertidos: menor id = mais novo
    if (seen.battles) for (const b of list) if (!seen.battles.has(b.id)) emit("battle", b);
    seen.battles = new Set(list.map(b => b.id));
    S.battles = list;
    emit("battles");
  });

  sub(query(col("garrisons"), where("host", "==", uid)), snap => { S.garrHosted = snap.docs.map(d => ({ id: d.id, ...d.data() })); emit("garrisons"); });
  sub(query(col("garrisons"), where("guest", "==", uid)), snap => { S.garrMine = snap.docs.map(d => ({ id: d.id, ...d.data() })); emit("garrisons"); });

  sub(query(col("allyInvites"), where("to", "==", uid)), snap => {
    S.invites = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    if (seen.invites) for (const i of S.invites) if (!seen.invites.has(i.id)) emit("invite", i);
    seen.invites = new Set(S.invites.map(i => i.id));
    emit("invites");
  });
  sub(query(col("gifts"), where("to", "==", uid)), snap => {
    S.gifts = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    if (seen.gifts) for (const g of S.gifts) if (!seen.gifts.has(g.id)) emit("gift", g);
    seen.gifts = new Set(S.gifts.map(g => g.id));
    emit("gifts");
  });

  timer = setInterval(tick, 1000);
}

export function stopGame() {
  gen++; started = false;
  unsubs.forEach(u => u()); unsubs = [];
  allianceUnsub?.(); allianceUnsub = null;
  clearInterval(timer); timer = null;
  Object.assign(S, { ready: false, island: null, alliance: null, attacksIn: [], attacksOut: [], battles: [], garrHosted: [], garrMine: [], invites: [], gifts: [], players: [] });
  emit("reset");
}

let allianceId = "";
function watchAlliance() {
  const aid = S.island?.aid || "";
  if (aid === allianceId) return;
  allianceId = aid;
  allianceUnsub?.(); allianceUnsub = null;
  S.alliance = null;
  if (!aid) { emit("alliance"); return; }
  allianceUnsub = onSnapshot(allyRef(aid), s => {
    S.alliance = s.exists() ? { id: s.id, ...s.data() } : null;
    emit("alliance");
  }, e => console.warn("Aliança:", e.code || e));
}

/* ---------- relógio do jogo: resolve ataques que chegaram e resgata o que é meu ---------- */
const busy = new Set();
let chain = Promise.resolve();
const later = fn => { chain = chain.then(fn).catch(e => console.warn("Jogo:", e?.message || e)); };

function tick() {
  const t = now(), uid = me();
  for (const a of [...S.attacksIn, ...S.attacksOut]) {
    if (a.pending) continue;
    // o atacante resolve na hora; o defensor espera um instante (cobre quem fechou a aba)
    const wait = a.attacker === uid ? 0 : 3000;
    if (t >= a.sentMs + TRAVEL_MS + wait && !busy.has(a.id)) {
      busy.add(a.id);
      resolveAttack(a.id).catch(e => console.warn("Resolução:", e?.message || e)).finally(() => setTimeout(() => busy.delete(a.id), 4000));
    }
  }
  for (const b of S.battles) if (b.attacker === uid && !b.claimed && !busy.has("c" + b.id)) { busy.add("c" + b.id); later(() => claimBattle(b.id)); }
  for (const g of S.gifts) if (!busy.has("g" + g.id)) { busy.add("g" + g.id); later(() => claimGift(g.id)); }
  // obra pronta: grava logo, para o prédio começar a valer
  if (S.island && Object.values(S.island.jobs).some(j => G.jobEnd(j) <= t) && !busy.has("j")) { busy.add("j"); later(() => mutate((i, n) => G.settle(i, n)).finally(() => busy.delete("j"))); }
  emit("tick");
}

/* ---------- ações sobre a própria base ---------- */
async function mutate(fn) {
  const ref = islRef(me());
  return runTransaction(db, async tx => {
    const s = await tx.get(ref);
    if (!s.exists()) bad("Sua base ainda não foi criada. Aguarde um instante.");
    const next = fn(fromDoc(s.data()), now());
    tx.update(ref, docOf(next));
    return next;
  });
}
export const build = (key, type) => mutate((i, t) => G.build(i, key, type, t));
export const demolish = key => mutate((i, t) => G.demolish(i, key, t));
export const assign = (key, n) => mutate((i, t) => G.assign(i, key, n, t));
export const hireBuilder = () => mutate((i, t) => G.hireBuilder(i, t));
export const expand = () => mutate((i, t) => G.expand(i, t));
export const upgradeWall = () => mutate((i, t) => G.upgradeWall(i, t));
export const recruit = (type, lots) => mutate((i, t) => G.recruit(i, type, lots, t));

/** Ouro e tudo o mais "agora" (inclui o que os prédios já produziram, sem gravar). */
export const projected = () => (S.island ? G.settle(S.island, now()) : null);

/* ---------- jogadores ---------- */
export async function loadPlayers() {
  const snap = await getDocs(query(col("islands"), limit(200)));
  // ordem estável (conta mais antiga primeiro): é ela que define onde cada base fica no mapa
  S.players = stableOrder(snap.docs.filter(d => d.id !== me() && d.data().hq).map(d => ({ uid: d.id, ...fromDoc(d.data()), updatedMs: d.data().updatedAt?.toMillis?.() || 0, createdMs: d.data().createdAt?.toMillis?.() || 0 })));
  emit("players");
  return S.players;
}

export async function chooseHq(c, r) {
  const others = await loadPlayers();
  return mutate((i, t) => G.found(i, { c, r }, others, t));
}

/* ---------- ataque ---------- */
export async function sendAttack(targetUid, troops) {
  const uid = me();
  if (targetUid === uid) bad("Você não pode atacar a própria base.");
  const id = genId();
  await runTransaction(db, async tx => {
    const mine = await tx.get(islRef(uid)), target = await tx.get(islRef(targetUid));
    if (!mine.exists()) bad("Sua base ainda não foi criada.");
    if (!target.exists()) bad("Essa base não existe.");
    const t = now(), meI = fromDoc(mine.data()), them = fromDoc(target.data());
    if (meI.aid) {
      const al = await tx.get(allyRef(meI.aid));
      if (al.exists() && al.data().members.includes(targetUid)) bad("Aliados não se atacam (pacto de não-agressão).");
    }
    if (!meI.hq || !them.hq) bad("Os dois precisam ter uma base no mapa.");
    if (G.isShielded(them, t)) bad("Essa base está com escudo ativo.");
    const next = G.sendOut(meI, troops, t);
    tx.update(islRef(uid), docOf(next));
    tx.set(doc(db, "attacks", id), {
      attacker: uid, attackerName: meI.name, defender: targetUid, defenderName: them.name,
      troops: normTroops(troops), sentAt: serverTimestamp(), parts: [uid, targetUid]
    });
  });
  return id;
}

/** Resolve um ataque que já chegou. Qualquer um dos dois lados pode chamar; só um consegue. */
async function resolveAttack(id) {
  const aRef = doc(db, "attacks", id);
  const pre = await getDoc(aRef);
  const A0 = pre.exists() ? pre.data() : null;
  if (!A0) return;
  const gSnap = await getDocs(query(col("garrisons"), where("host", "==", A0.defender)));
  const gRefs = gSnap.docs.map(d => d.ref);

  await runTransaction(db, async tx => {
    const aS = await tx.get(aRef);
    if (!aS.exists()) return;                        // o outro lado já resolveu
    const A = aS.data(), sentMs = A.sentAt?.toMillis?.();
    if (!sentMs || now() < sentMs + TRAVEL_MS) throw new Error("ainda em viagem");
    const defRef = islRef(A.defender), dS = await tx.get(defRef);
    const gS = []; for (const r of gRefs) gS.push(await tx.get(r));
    let members = [];
    if (dS.exists() && dS.data().aid) { const al = await tx.get(allyRef(dS.data().aid)); if (al.exists()) members = al.data().members || []; }

    const t = now(), sent = normTroops(A.troops), zero = G.zeroTroops();
    let result, loot = 0, bounced = false, defNext = null;
    const def = dS.exists() ? G.settle(fromDoc(dS.data()), t) : null;
    const guests = gS.filter(s => s.exists() && members.includes(s.data().guest));
    if (!def || !def.hq || G.isShielded(def, t)) {
      bounced = true;
      result = { won: false, attackerSurvivors: sent, attackerLosses: zero, defenderLosses: {}, garrisonLosses: {}, destroyedTowers: [],
        log: [def && !def.hq ? "O alvo não tem base no mapa. As tropas voltaram para casa." : def ? "A base alvo ganhou escudo antes da chegada. As tropas voltaram para casa." : "A base alvo não existe mais. As tropas voltaram para casa."] };
    } else {
      result = resolveBattle({
        attackers: sent,
        defender: { ...G.defenseOf(def, t), garrisons: guests.map(s => ({ uid: s.data().guest, troops: s.data().troops })) }
      });
      if (result.won) loot = Math.floor(def.gold * LOOT_PCT);
      defNext = G.applyHit(def, { loot, losses: result.defenderLosses, shield: result.won, towersDown: result.won ? result.destroyedTowers : [] }, t);
    }

    const bId = id;
    tx.set(doc(db, "battles", bId), {
      attacker: A.attacker, attackerName: A.attackerName, defender: A.defender, defenderName: A.defenderName,
      parts: [...new Set([A.attacker, A.defender, ...guests.map(s => s.data().guest)])],
      won: !!result.won, bounced, loot, sent, survivors: result.attackerSurvivors,
      defLosses: result.defenderLosses || {}, garrLosses: result.garrisonLosses || {},
      destroyed: result.won ? result.destroyedTowers : [], log: (result.log || []).slice(0, 8),
      claimed: false, at: serverTimestamp()
    });
    tx.delete(aRef);
    if (defNext) {
      const d = docOf(defNext);
      tx.update(defRef, { gold: d.gold, goldAt: d.goldAt, troops: d.troops, shieldUntil: d.shieldUntil, repair: d.repair, pop: d.pop, updatedAt: d.updatedAt, lastBattle: bId });
    }
    for (const s of guests) {
      const lost = result.garrisonLosses?.[s.data().guest];
      if (!lost) continue;
      const left = normTroops(s.data().troops);
      for (const k of TROOP_TYPES) left[k] = Math.max(0, left[k] - (lost[k] | 0));
      tx.update(s.ref, { troops: left, lastBattle: bId });
    }
  });
}

/** O atacante resgata saque e sobreviventes (uma única vez por batalha). */
async function claimBattle(id) {
  const bRef = doc(db, "battles", id);
  await runTransaction(db, async tx => {
    const bS = await tx.get(bRef), iS = await tx.get(islRef(me()));
    if (!bS.exists() || !iS.exists()) return;
    const b = bS.data();
    if (b.attacker !== me() || b.claimed) return;
    const next = G.applyClaim(fromDoc(iS.data()), { loot: b.loot || 0, survivors: normTroops(b.survivors), sent: normTroops(b.sent), won: !!b.won }, now());
    tx.update(islRef(me()), { ...docOf(next), claimBattle: id });
    tx.update(bRef, { claimed: true });
  });
}

async function claimGift(id) {
  const gRef = doc(db, "gifts", id);
  await runTransaction(db, async tx => {
    const gS = await tx.get(gRef), iS = await tx.get(islRef(me()));
    if (!gS.exists() || !iS.exists() || gS.data().to !== me()) return;
    const isl = G.settle(fromDoc(iS.data()), now());
    isl.gold = Math.min(isl.cap, isl.gold + (gS.data().net | 0));
    tx.update(islRef(me()), { ...docOf(isl), claimGift: id });
    tx.delete(gRef);
  });
}

/* ---------- guarnição aliada ---------- */
const garrId = (host, guest) => host + "_" + guest;

export async function sendGarrison(hostUid, troops) {
  const uid = me();
  if (hostUid === uid) bad("Escolha a base de um aliado.");
  await runTransaction(db, async tx => {
    const mine = await tx.get(islRef(uid)), host = await tx.get(islRef(hostUid)), gRef = doc(db, "garrisons", garrId(hostUid, uid));
    const gS = await tx.get(gRef);
    if (!mine.exists() || !host.exists()) bad("Ilha não encontrada.");
    const meI = fromDoc(mine.data());
    const al = meI.aid ? await tx.get(allyRef(meI.aid)) : null;
    if (!al?.exists() || !al.data().members.includes(hostUid)) bad("Só dá para estacionar tropas na base de um aliado.");
    const next = G.sendOut(meI, troops, now());
    const add = normTroops(troops), cur = gS.exists() ? normTroops(gS.data().troops) : G.zeroTroops(), sentCur = gS.exists() ? normTroops(gS.data().sent) : G.zeroTroops();
    for (const k of TROOP_TYPES) { cur[k] += add[k]; sentCur[k] += add[k]; }
    tx.update(islRef(uid), docOf(next));
    tx.set(gRef, { host: hostUid, guest: uid, hostName: host.data().name || "", guestName: meI.name, troops: cur, sent: sentCur, updatedAt: serverTimestamp() });
  });
}

export async function recallGarrison(hostUid) {
  const uid = me(), gRef = doc(db, "garrisons", garrId(hostUid, uid));
  await runTransaction(db, async tx => {
    const gS = await tx.get(gRef), iS = await tx.get(islRef(uid));
    if (!gS.exists() || !iS.exists()) return;
    const next = G.bringHome(fromDoc(iS.data()), normTroops(gS.data().troops), normTroops(gS.data().sent), now());
    tx.update(islRef(uid), docOf(next));
    tx.delete(gRef);
  });
}

/* ---------- doações ---------- */
export async function donate(toUid, amount) {
  amount = Number(amount) | 0;
  const uid = me();
  await runTransaction(db, async tx => {
    const mine = await tx.get(islRef(uid)), to = await tx.get(islRef(toUid));
    if (!mine.exists() || !to.exists()) bad("Ilha não encontrada.");
    const meI = fromDoc(mine.data());
    const al = meI.aid ? await tx.get(allyRef(meI.aid)) : null;
    if (!al?.exists() || !al.data().members.includes(toUid)) bad("Só dá para doar ouro a aliados.");
    const t = now(), c = G.checkDonation(meI, fromDoc(to.data()), amount, t);
    c.me.gold -= amount;
    tx.update(islRef(uid), docOf(c.me));
    tx.set(doc(db, "gifts", genId()), { from: uid, fromName: meI.name, to: toUid, amount, net: c.net, fee: c.fee, at: serverTimestamp() });
  });
}

/* ---------- alianças ---------- */
export async function createAlliance(name, tag) {
  name = G.cleanAllianceName(name); tag = G.cleanTag(tag);
  if (name.length < 3) bad("O nome da aliança precisa ter pelo menos 3 letras.");
  if (tag.length < 2) bad("A tag precisa ter de 2 a 5 letras ou números.");
  const uid = me();
  await runTransaction(db, async tx => {
    const iS = await tx.get(islRef(uid)), aS = await tx.get(allyRef(tag));
    if (!iS.exists()) bad("Sua base ainda não foi criada.");
    if (aS.exists()) bad("Essa tag já está em uso. Escolha outra.");
    const isl = G.payAllianceCost(fromDoc(iS.data()), now());
    isl.aid = tag; isl.tag = tag.toUpperCase();
    tx.update(islRef(uid), docOf(isl));
    tx.set(allyRef(tag), { name, tag: tag.toUpperCase(), leader: uid, leaderName: isl.name, members: [uid], names: { [uid]: isl.name }, createdAt: serverTimestamp() });
  });
}

export async function inviteToAlliance(toUid) {
  const aid = S.island?.aid;
  if (!aid) bad("Você não está em uma aliança.");
  await runTransaction(db, async tx => {
    const aS = await tx.get(allyRef(aid)), tS = await tx.get(islRef(toUid));
    if (!aS.exists()) bad("Aliança não encontrada.");
    const a = aS.data();
    if (a.leader !== me()) bad("Só o líder pode convidar.");
    if (a.members.length >= ALLIANCE.maxMembers) bad(`A aliança já tem ${ALLIANCE.maxMembers} membros.`);
    if (!tS.exists()) bad("Essa base não existe.");
    if (tS.data().aid) bad("Essa pessoa já está em uma aliança.");
    tx.set(doc(db, "allyInvites", aid + "_" + toUid), {
      aid, aname: a.name, tag: a.tag, from: me(), fromName: a.leaderName, to: toUid, toName: tS.data().name || "", at: serverTimestamp()
    });
  });
}

export async function acceptInvite(invId) {
  const uid = me();
  await runTransaction(db, async tx => {
    const iv = await tx.get(doc(db, "allyInvites", invId)), iS = await tx.get(islRef(uid));
    if (!iv.exists()) bad("Esse convite não existe mais.");
    const aS = await tx.get(allyRef(iv.data().aid));
    if (!aS.exists()) bad("Essa aliança não existe mais.");
    const a = aS.data(), isl = fromDoc(iS.data());
    if (isl.aid) bad("Você já está em uma aliança. Saia dela primeiro.");
    if (a.members.length >= ALLIANCE.maxMembers) bad("Essa aliança já está cheia.");
    isl.aid = aS.id; isl.tag = a.tag;
    tx.update(islRef(uid), docOf(isl));
    tx.update(allyRef(aS.id), { members: [...a.members, uid], names: { ...a.names, [uid]: isl.name } });
    tx.delete(doc(db, "allyInvites", invId));
  });
}
export const declineInvite = invId => deleteDoc(doc(db, "allyInvites", invId));

export async function leaveAlliance() {
  const uid = me(), aid = S.island?.aid;
  if (!aid) return;
  await runTransaction(db, async tx => {
    const aS = await tx.get(allyRef(aid)), iS = await tx.get(islRef(uid));
    if (iS.exists()) { const isl = fromDoc(iS.data()); isl.aid = ""; isl.tag = ""; tx.update(islRef(uid), docOf(isl)); }
    if (!aS.exists()) return;
    const a = aS.data(), members = a.members.filter(m => m !== uid);
    if (!members.length) { tx.delete(allyRef(aid)); return; }
    const names = { ...a.names }; delete names[uid];
    const leader = a.leader === uid ? members[0] : a.leader;
    tx.update(allyRef(aid), { members, names, leader, leaderName: names[leader] || "" });
  });
}

export async function kickMember(targetUid) {
  const aid = S.island?.aid;
  await runTransaction(db, async tx => {
    const aS = await tx.get(allyRef(aid));
    if (!aS.exists() || aS.data().leader !== me()) bad("Só o líder pode remover membros.");
    if (targetUid === me()) bad("Use “Sair da aliança”.");
    const a = aS.data(), names = { ...a.names }; delete names[targetUid];
    tx.update(allyRef(aid), { members: a.members.filter(m => m !== targetUid), names });
  });
}

/* ---------- recomeçar do zero ---------- */
export async function resetProgress() {
  const uid = me();
  if (S.attacksIn.length || S.attacksOut.length) bad("Espere os ataques em andamento terminarem para resetar.");
  if (S.island && G.sumTroops(S.island.out) > 0) bad("Chame de volta as tropas que estão fora (ataque ou guarnição) antes de resetar.");
  if (S.island?.aid) await leaveAlliance();            // a aliança é parte do progresso: sai antes
  await runTransaction(db, async tx => {
    const s = await tx.get(islRef(uid));
    if (!s.exists()) bad("Sua base ainda não foi criada.");
    if (G.sumTroops(fromDoc(s.data()).out) > 0) bad("Há tropas fora de casa. Chame-as de volta primeiro.");
    tx.update(islRef(uid), docOf(G.newIsland(state.me.username, now())));   // ouro 600, 8 slots vazios, sem tropas, muralha, escudo ou placar
  });
}
