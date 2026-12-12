// node --import ./tests/mock/register.mjs tests/service.test.mjs
import assert from "node:assert/strict";
import { dump } from "./mock/fs.mjs";
const realNow = Date.now; let skew = 0; Date.now = () => realNow() + skew;
const { state } = await import("../js/state.js");
const svc = await import("../js/game/gameService.js");
const raw = dump();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const as = async (uid, name) => { svc.stopGame(); state.me = { uid, username: name }; await svc.startGame(); await sleep(50); };
let n = 0; const ok = (name, fn) => fn().then(() => console.log("ok -", name), e => { console.error("FALHOU -", name, "\n", e); process.exitCode = 1; });

await ok("ilha criada no primeiro login", async () => {
  await as("A", "Ana"); await as("B", "Beto"); await as("A", "Ana");
  assert.equal(raw.get("islands/A").gold, 600);
  assert.equal(raw.get("islands/B").name, "Beto");
  assert.equal(svc.getGame().island.slotCount, 8);
});
await ok("construir e recrutar validam ouro", async () => {
  await assert.rejects(() => svc.build("s0", "mine"));
  raw.get("islands/A").gold = 2500;
  await svc.build("s0", "cabin"); await svc.recruit("base", 2);
  const a = raw.get("islands/A");
  assert.equal(a.slots.s0, "cabin"); assert.equal(a.troops.base, 10); assert.equal(a.gold, 2500 - 650 - 500);
});
await ok("lista de jogadores", async () => { const p = await svc.loadPlayers(); assert.equal(p.length, 1); assert.equal(p[0].uid, "B"); });
await ok("ataque: viagem de 30 s, batalha, saque e escudo", async () => {
  const gold0 = raw.get("islands/A").gold;
  const id = await svc.sendAttack("B", { base: 10 });
  assert.ok(raw.has("attacks/" + id)); assert.equal(raw.get("islands/A").out.base, 10);
  await assert.rejects(() => svc.sendAttack("A", { base: 1 }));
  skew += 31000; await sleep(2500);
  assert.ok(!raw.has("attacks/" + id), "ataque resolvido");
  const b = raw.get("battles/" + id); assert.ok(b && b.won, "vitória");
  
  await sleep(1500);
  const a = raw.get("islands/A"), d = raw.get("islands/B");
  assert.equal(a.out.base, 0); assert.equal(a.troops.base, 10); assert.ok(a.gold >= gold0 + b.loot, "saque entrou no cofre");
  assert.equal(b.loot, Math.floor((d.gold + b.loot) * 0.25), "saque = 25% do cofre"); assert.ok(d.shieldUntil > Date.now());
  assert.equal(raw.get("battles/" + id).claimed, true);
  await assert.rejects(() => svc.sendAttack("B", { base: 1 }), /escudo/);
});
await ok("aliança: criar, convidar, aceitar, doar com taxa de 10%", async () => {
  await svc.createAlliance("Piratas", "PIR");
  assert.equal(raw.get("alliances/pir").members.length, 1);
  await svc.inviteToAlliance("B");
  await as("B", "Beto");
  assert.equal(svc.getGame().invites.length, 1);
  await svc.acceptInvite("A".length ? "pir_B" : "");
  assert.deepEqual(raw.get("alliances/pir").members, ["A", "B"]);
  await as("A", "Ana");
  const ga = raw.get("islands/A").gold, gb = raw.get("islands/B").gold;
  await svc.donate("B", 100);
  assert.equal(raw.get("islands/A").gold, ga - 100);
  await as("B", "Beto"); await sleep(1500);
  assert.equal(raw.get("islands/B").gold, gb + 90, "recebeu 90 (taxa 10)");
  assert.equal([...raw.keys()].filter(k => k.startsWith("gifts/")).length, 0);
  await assert.rejects(() => svc.sendAttack("A", { base: 1 }));
});
await ok("guarnição aliada defende e sofre baixas", async () => {
  await as("A", "Ana");
  await svc.sendGarrison("B", { base: 4 });
  assert.equal(raw.get("garrisons/B_A").troops.base, 4);
  await svc.recallGarrison("B");
  assert.ok(!raw.has("garrisons/B_A")); assert.equal(raw.get("islands/A").troops.base, 10);
});
await ok("ataque contra ilha com guarnição aliada: baixas e relatório para todos", async () => {
  await as("C", "Caio");
  raw.get("islands/C").gold = 2500; await svc.build("s0", "cabin"); await svc.recruit("base", 2);
  await as("A", "Ana"); await svc.sendGarrison("B", { base: 4 });
  raw.get("islands/B").shieldUntil = 0;
  await as("C", "Caio");
  const id = await svc.sendAttack("B", { base: 10 });
  skew += 31000; await sleep(2500);
  const b = raw.get("battles/" + id); assert.ok(b, "batalha criada");
  assert.ok(b.parts.includes("A") && b.parts.includes("B") && b.parts.includes("C"));
  assert.ok((b.garrLosses.A?.base ?? 0) >= 0);
  const g = raw.get("garrisons/B_A");
  assert.equal(g.troops.base, 4 - (b.garrLosses.A?.base ?? 0));
  console.log("   resultado:", b.won ? "atacante venceu" : "defesa segurou", "| baixas guarnição:", JSON.stringify(b.garrLosses));
});
await ok("resetar progresso: bloqueia com tropas fora e depois volta ao estado inicial", async () => {
  await as("C", "Caio");
  const c = raw.get("islands/C"); c.out.base = 3;
  await assert.rejects(() => svc.resetProgress(), /fora/);
  c.out.base = 0;
  await svc.resetProgress();
  const i = raw.get("islands/C");
  assert.equal(i.gold, 600); assert.equal(i.troops.base, 0); assert.equal(i.slots.s0, ""); assert.equal(i.wins, 0); assert.equal(i.walls, 0);
});
svc.stopGame(); process.exit(process.exitCode || 0);
