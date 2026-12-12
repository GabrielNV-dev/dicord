// Interface do jogo de ilhas: 5 abas dentro de uma janela + aviso de ataque sempre visível.
import { $, toast, clock } from "../utils.js";
import { initWorld, startWorld, stopWorld, resize as resizeWorld, resetView, floatText } from "./gameWorld.js";
import { state } from "../state.js";
import { notify } from "../notify.js";
import { sfx } from "../sound.js";
import * as svc from "./gameService.js";
import * as G from "./gameLogic.js";
import {
  BUILDINGS, BUILD_ORDER, TROOPS, TROOP_TYPES, CENTER, MAX_SLOTS, MAX_TOWERS, MAX_WALL, TICK_MS,
  expandCost, wallCost, wallHp, ALLIANCE, TRAVEL_MS, MIN_DONATION, isTower, lotPop, BASE_INCOME
} from "./gameConfig.js";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = n => Math.round(n || 0).toLocaleString("pt-BR");
const TABS = [["island", "🏝️ Ilha"], ["army", "⚔️ Exército"], ["players", "🗺️ Ilhas"], ["ally", "🤝 Aliança"], ["history", "📜 Batalhas"]];
let tab = "island", dialog = null, built = false;

const g = () => svc.getGame();
const run = async (fn, okMsg) => {
  try { await fn(); if (okMsg) toast(okMsg); sfx?.("click"); }
  catch (e) { toast(e instanceof G.GameError ? e.message : "Não foi possível agora. Tente de novo.", 4500); if (!(e instanceof G.GameError)) console.warn(e); }
};
const ago = ms => { const s = Math.max(0, (svc.now() - ms) / 1000 | 0); return s < 60 ? "agora" : s < 3600 ? Math.floor(s / 60) + " min" : s < 86400 ? Math.floor(s / 3600) + " h" : Math.floor(s / 86400) + " d"; };
const troopLine = t => TROOP_TYPES.filter(k => t?.[k]).map(k => `${TROOPS[k].icon} ${t[k]}`).join("  ") || "—";

/* ---------- aviso de ataque (fora da janela, sempre visível) ---------- */
function renderAlert() {
  const box = $("game-alert");
  if (!box) return;
  const t = svc.now(), list = g().attacksIn.filter(a => !a.pending && a.sentMs + TRAVEL_MS + 3000 > t);
  box.classList.toggle("hidden", !list.length);
  box.innerHTML = list.map(a => `<div class="ga-row"><b>⚠️ ${esc(a.attackerName)}</b> está atacando sua ilha! Chega em <b data-cd="${a.sentMs + TRAVEL_MS}">0:30</b>` +
    `<button type="button" class="link" data-open>Ver defesa</button></div>`).join("");
  box.querySelectorAll("[data-open]").forEach(b => b.onclick = () => { open("island"); });
  tickTimers();
}
function tickTimers() {
  const t = svc.now();
  document.querySelectorAll("#game-alert [data-cd], #game [data-cd]").forEach(el => {
    el.textContent = clock(Math.max(0, Math.ceil((+el.dataset.cd - t) / 1000)));
  });
  const p = svc.projected(), gold = $("game-gold");
  if (p && gold) gold.textContent = `🪙 ${fmt(p.gold)} / ${fmt(p.cap)}`;
  const next = $("game-next");
  if (p && next) next.textContent = p.gold >= p.cap ? "Cofre cheio" : `próximo ganho em ${Math.ceil(G.nextTickIn(p, t) / 1000)} s`;
}

/* ---------- janela principal ---------- */
export function initGame() {
  if (built) return;
  built = true;
  const toggle = () => ($("game").classList.contains("hidden") ? open() : close());
  $("open-game")?.addEventListener("click", toggle);
  $("game-back").addEventListener("click", close);
  $("rail")?.addEventListener("click", e => { if (e.target.closest(".rail-btn, #rail-list *") && !e.target.closest("#open-game")) close(); }, true);
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("game").classList.contains("hidden")) { if (dialog) closeDialog(); else close(); } });
  $("game-panel-toggle").addEventListener("click", () => { $("game").classList.toggle("no-panel"); setTimeout(resizeWorld, 0); });
  $("game-tabs").innerHTML = TABS.map(([id, label]) => `<button type="button" class="gtab" data-tab="${id}">${label}<i class="gbadge hidden" id="gb-${id}"></i></button>`).join("");
  $("game-tabs").addEventListener("click", e => { const b = e.target.closest("[data-tab]"); if (b) { tab = b.dataset.tab; if (tab === "players") svc.loadPlayers().then(render).catch(() => {}); render(); } });

  initWorld($("game-canvas"), () => ({ p: svc.projected(), attacksIn: g().attacksIn, attacksOut: g().attacksOut, now: svc.now, seed: state.me?.uid }), {
    panelW: () => ($("game").classList.contains("no-panel") || innerWidth < 800 ? 0 : $("game-panel").offsetWidth),
    onSlot: slotClick,
    onHover: (txt, x, y) => { const tip = $("game-tip"); tip.classList.toggle("hidden", !txt); if (txt) { tip.textContent = txt; tip.style.left = Math.min(innerWidth - 300, x + 16) + "px"; tip.style.top = y + 16 + "px"; } }
  });

  let lastGold = null;
  svc.onGame((_, ev, data) => {
    if (ev === "tick") {
      tickTimers(); renderAlert();
      const p = svc.projected(); if (p) { if (lastGold != null && p.gold > lastGold && !$("game").classList.contains("hidden")) floatText("+" + fmt(p.gold - lastGold)); lastGold = p.gold; }
      return;
    }
    if (ev === "incoming") { sfx?.("ring"); notify("⚠️ Ataque à sua ilha!", `${data.attackerName} está a caminho (30 s).`); toast(`⚠️ ${data.attackerName} está atacando sua ilha!`, 6000); }
    if (ev === "battle") announceBattle(data);
    if (ev === "invite") { notify("Convite de aliança", `${data.fromName} convidou você para ${data.aname}.`); toast(`🤝 Convite para a aliança ${data.aname}`, 5000); }
    if (ev === "gift") toast(`🪙 ${data.fromName} doou ${fmt(data.net)} de ouro para você`, 5000);
    if (ev === "reset") { close(); lastGold = null; renderAlert(); return; }
    renderAlert(); badges();
    if (!$("game").classList.contains("hidden")) render();
  });
}

function open(t) {
  if (t) tab = t;
  $("game").classList.remove("hidden"); $("open-game")?.classList.add("on");
  document.body.classList.add("in-game");
  resetView(); startWorld();
  if (tab === "players") svc.loadPlayers().then(() => render()).catch(() => {});
  render();
}
function close() {
  closeDialog(); $("game").classList.add("hidden"); $("open-game")?.classList.remove("on");
  document.body.classList.remove("in-game"); stopWorld();
}

/** Toque num terreno da ilha: construir, ver/demolir ou comprar terreno. */
function slotClick(i) {
  const p = svc.projected(); if (!p) return;
  if (i === "center") { showDialog(`<h3>🏛️ Centro da Ilha</h3><p class="g-hint">Vem de graça e não ocupa terreno: +10 de população e cofre base de ${fmt(CENTER.vault)}.</p><div class="g-row"><button type="button" data-x>Fechar</button></div>`, () => {}); return; }
  const key = G.slotKey(i), id = p.slots[key] || "";
  if (i > p.slotCount) { toast("Compre o terreno anterior primeiro."); return; }
  if (i === p.slotCount) { run(svc.expand, "Terreno comprado!"); return; }
  if (!id) { pickBuilding(key); return; }
  const b = BUILDINGS[id], rep = isTower(id) && !G.towerActive(p, key, svc.now());
  showDialog(`<h3>${b.icon} ${esc(b.name)}</h3><p class="g-hint">${esc(b.desc)}${rep ? " · em reparo" : ""}</p><div class="g-row"><button type="button" data-x>Fechar</button><button type="button" class="danger" data-del>Demolir (sem reembolso)</button></div>`, d => {
    d.querySelector("[data-del]").onclick = () => { closeDialog(); run(() => svc.demolish(key), "Prédio demolido"); };
  });
}

function announceBattle(b) {
  const me = state.me.uid, mine = b.attacker === me;
  let msg;
  if (b.bounced) msg = mine ? `🛡️ ${b.defenderName} ganhou escudo — suas tropas voltaram.` : `🛡️ O ataque de ${b.attackerName} foi barrado pelo escudo.`;
  else if (mine) msg = b.won ? `🏆 Vitória sobre ${b.defenderName}! Saque: ${fmt(b.loot)} 🪙` : `💀 Derrota contra ${b.defenderName}.`;
  else if (b.defender === me) msg = b.won ? `💥 ${b.attackerName} venceu e levou ${fmt(b.loot)} 🪙` : `🛡️ Você defendeu a ilha contra ${b.attackerName}!`;
  else msg = b.won ? `🤝 ${b.attackerName} derrotou ${b.defenderName}, onde suas tropas defendiam.` : `🤝 Suas tropas ajudaram a defender ${b.defenderName}.`;
  toast(msg, 6000); notify("Papo · Ilhas", msg);
}

function badges() {
  const s = g(), set = (id, n) => { const el = $("gb-" + id); if (!el) return; el.textContent = n; el.classList.toggle("hidden", !n); };
  set("ally", s.invites.length + s.gifts.length); set("history", 0);
  const rail = $("open-game"); rail?.classList.toggle("alert", s.attacksIn.some(a => !a.pending));
}

function render() {
  if (!$("game") || $("game").classList.contains("hidden")) return;
  const s = g(), body = $("game-body");
  $("game-title").textContent = `🏝️ ${s.island?.name ? "Ilha de " + s.island.name : "Ilhas"}`;
  document.querySelectorAll(".gtab").forEach(b => b.classList.toggle("on", b.dataset.tab === tab));
  if (!s.ready || !s.island) { body.innerHTML = `<p class="g-empty">Preparando sua ilha…</p>`; return; }
  if (document.activeElement?.matches?.("#game-body input")) return;   // não atropela quem está digitando
  body.innerHTML = ({ island: viewIsland, army: viewArmy, players: viewPlayers, ally: viewAlly, history: viewHistory })[tab](s, svc.projected());
  bind(body);
  tickTimers();
}

/* ---------- aba: Minha Ilha ---------- */
function viewIsland(s, p) {
  const shield = p.shieldUntil > svc.now() ? `<span class="g-chip ok">🛡️ Escudo <b data-cd="${p.shieldUntil}"></b></span>` : `<span class="g-chip">Sem escudo</span>`;
  const more = p.slotCount < MAX_SLOTS ? `<button type="button" data-expand>🏞️ Comprar terreno (🪙 ${fmt(expandCost(p.slotCount))})</button>` : `<span class="g-chip ok">Ilha no tamanho máximo</span>`;
  const wall = p.walls < MAX_WALL
    ? `<button type="button" data-wall>Subir muralha → nível ${p.walls + 1} (🪙 ${fmt(wallCost(p.walls + 1))})</button>` : `<span class="g-chip ok">Muralha no máximo</span>`;
  return `
  <div class="g-stats">
    <div class="g-stat"><small>Produção</small><b>+${fmt(p.rate)} / ${TICK_MS / 1000} s</b></div>
    <div class="g-stat"><small>Cofre</small><b>${fmt(p.cap)}</b></div>
    <div class="g-stat"><small>População</small><b>${p.pop} / ${p.popCap}</b></div>
    <div class="g-stat"><small>Torres</small><b>${p.towers} / ${MAX_TOWERS}</b></div>
    <div class="g-stat"><small>Vitórias · Derrotas</small><b>${p.wins} · ${p.losses}</b></div>
  </div>
  <div class="g-row">${shield}${p.aid ? `<span class="g-chip">🤝 [${esc(p.tag)}]</span>` : ""}</div>
  <div class="g-center"><span class="gi">${CENTER.icon}</span><div><b>${CENTER.name}</b><small>Grátis · +${CENTER.pop} de população · cofre base de ${fmt(CENTER.vault)} · não ocupa slot</small></div></div>
  <div class="g-row">${more}</div>
  <p class="g-hint">🗺️ Toque nos terrenos da ilha para construir, ver ou demolir. Arraste para mover o mapa e use a roda do mouse para dar zoom.</p>
  <div class="g-wall"><div><b>🧱 Muralha nível ${p.walls}</b><small>${p.walls ? `+${fmt(wallHp(p.walls))} HP · absorve todo o dano primeiro` : "Ainda não construída (não ocupa slot)"}</small></div>${wall}</div>
  <p class="g-hint">Ouro offline rende por até 20 min. Com o cofre cheio a produção para. Sem nenhum prédio de produção, o Centro rende uma renda básica de ${BASE_INCOME} de ouro por ciclo para você nunca ficar travado.</p>
  <div class="g-row g-reset"><button type="button" class="danger" data-reset>⚠️ Recomeçar do zero</button></div>`;
}

/* ---------- aba: Exército ---------- */
function viewArmy(s, p) {
  const un = new Set(G.unlockedTroops(p)), freePop = p.popCap - p.pop;
  const cards = TROOP_TYPES.map(k => {
    const t = TROOPS[k], ok = un.has(k);
    return `<div class="g-troop ${ok ? "" : "lock"}"><span class="gi">${t.icon}</span>
      <div class="gt-info"><b>${t.name}</b><small>Lote de ${t.lot} · 🪙 ${fmt(t.cost)} · ${t.pop} pop cada · ❤️ ${t.hp} · ⚔️ ${t.atk}</small>
      <small>Em casa: <b>${p.troops[k]}</b>${p.out[k] ? ` · fora: ${p.out[k]}` : ""}</small></div>
      ${ok ? `<button type="button" data-rec="${k}">Recrutar</button>` : `<small class="gt-lock">Requer ${esc(BUILDINGS[t.needs].name)}</small>`}</div>`;
  }).join("");
  const attacks = g().attacksOut.map(a => `<div class="g-line">⚔️ Ataque a <b>${esc(a.defenderName)}</b> — ${troopLine(a.troops)} · chega em <b data-cd="${a.sentMs + TRAVEL_MS}"></b></div>`).join("");
  const garr = g().garrMine.map(x => `<div class="g-line">🤝 Em <b>${esc(x.hostName)}</b>: ${troopLine(x.troops)} <button type="button" class="link" data-recall="${x.host}">Chamar de volta</button></div>`).join("");
  const hosted = g().garrHosted.map(x => `<div class="g-line">🛡️ <b>${esc(x.guestName)}</b> defende sua ilha com ${troopLine(x.troops)}</div>`).join("");
  return `<p class="g-hint">População livre: <b>${freePop}</b>. Tropas fora de casa (em ataque ou guarnição) continuam ocupando vagas.</p>
  <div class="g-troops">${cards}</div>
  ${attacks || garr || hosted ? `<h4>Movimentos</h4>${attacks}${garr}${hosted}` : ""}`;
}

/* ---------- aba: Ilhas / Jogadores ---------- */
function viewPlayers(s, p) {
  const t = svc.now(), allies = new Set(s.alliance?.members || []), leader = s.alliance?.leader === state.me.uid;
  const rows = [...s.players].sort((a, b) => (G.powerOf(b.troops) + b.towers * 80) - (G.powerOf(a.troops) + a.towers * 80)).map(o => {
    const ally = allies.has(o.uid), sh = o.shieldUntil > t;
    const acts = [
      !ally ? `<button type="button" data-atk="${o.uid}" ${sh ? "disabled title=\"Escudo ativo\"" : ""}>⚔️ Atacar</button>` : "",
      leader && !o.aid ? `<button type="button" data-inv="${o.uid}">Convidar para Aliança</button>` : "",
      ally ? `<button type="button" data-gar="${o.uid}">Enviar Tropas de Defesa</button><button type="button" data-don="${o.uid}">Doar Ouro</button>` : ""
    ].join("");
    return `<div class="g-player"><div class="gp-top"><b>${esc(o.name)}</b>${o.tag ? `<span class="g-chip">[${esc(o.tag)}]</span>` : ""}${sh ? `<span class="g-chip ok">🛡️ <i data-cd="${o.shieldUntil}"></i></span>` : `<span class="g-chip warn">Sem escudo</span>`}${ally ? `<span class="g-chip ok">Aliado</span>` : ""}</div>
      <small>🏰 ${o.towers} torres · 🧱 nível ${o.walls} · poder das tropas ${fmt(G.powerOf(o.troops))} · 🏆 ${o.wins}</small><div class="gp-acts">${acts}</div></div>`;
  }).join("");
  return `<div class="g-row"><button type="button" data-reload>↻ Atualizar lista</button></div>${rows || `<p class="g-empty">Nenhuma outra ilha ainda. Chame amigos para jogar!</p>`}
  <p class="g-hint">Dados de defesa de cada ilha podem ter alguns minutos de atraso.</p>`;
}

/* ---------- aba: Aliança ---------- */
function viewAlly(s, p) {
  const a = s.alliance, me = state.me.uid;
  const inv = s.invites.map(i => `<div class="g-line">💌 <b>${esc(i.aname)}</b> [${esc(i.tag)}] — convite de ${esc(i.fromName)}
    <button type="button" data-acc="${i.id}">Aceitar</button><button type="button" class="link" data-dec="${i.id}">Recusar</button></div>`).join("");
  if (!a) return `${inv ? `<h4>Convites</h4>${inv}` : ""}
    <h4>Criar aliança</h4>
    <p class="g-hint">Custa 🪙 ${fmt(ALLIANCE.cost)}. Até ${ALLIANCE.maxMembers} membros, pacto de não-agressão, tropas de defesa e doações de ouro (taxa de ${ALLIANCE.donationFee * 100}%).</p>
    <div class="g-form"><input id="al-name" maxlength="24" placeholder="Nome da aliança" autocomplete="off"><input id="al-tag" maxlength="5" placeholder="Tag (2–5)" autocomplete="off"><button type="button" class="primary" data-create>Criar</button></div>`;
  const leader = a.leader === me;
  const members = a.members.map(u => `<div class="g-line">${u === a.leader ? "👑" : "👤"} <b>${esc(a.names?.[u] || "Jogador")}</b>${u === me ? " (você)" : ""}${leader && u !== me ? `<button type="button" class="link danger" data-kick="${u}">Remover</button>` : ""}</div>`).join("");
  const gifts = s.gifts.length ? `<p class="g-hint">Doações a caminho: ${s.gifts.length} (entram no cofre sozinhas).</p>` : "";
  return `<div class="g-ally-head"><h3>[${esc(a.tag)}] ${esc(a.name)}</h3><small>${a.members.length}/${ALLIANCE.maxMembers} membros</small></div>
    ${members}${gifts}
    ${leader ? `<p class="g-hint">Para convidar, abra a aba Ilhas e use “Convidar para Aliança”.</p>` : ""}
    ${inv ? `<h4>Convites</h4>${inv}` : ""}
    <div class="g-row"><button type="button" class="danger" data-leave>Sair da aliança</button></div>`;
}

/* ---------- aba: Histórico ---------- */
function viewHistory(s) {
  const me = state.me.uid;
  const rows = s.battles.map(b => {
    const role = b.attacker === me ? "att" : b.defender === me ? "def" : "ally";
    const win = role === "att" ? b.won : role === "def" ? !b.won : !b.won;
    const title = b.bounced ? "🛡️ Ataque barrado" : role === "att" ? (b.won ? "🏆 Vitória no ataque" : "💀 Derrota no ataque") : role === "def" ? (b.won ? "💥 Ilha invadida" : "🛡️ Defesa bem-sucedida") : "🤝 Guarnição aliada";
    return `<details class="g-battle ${win ? "w" : "l"}"><summary><b>${title}</b> · ${esc(b.attackerName)} ➜ ${esc(b.defenderName)} <small>${ago(b.atMs)}</small>${b.loot ? ` <span class="g-chip">🪙 ${fmt(b.loot)}</span>` : ""}</summary>
      <div class="g-log">${(b.log || []).map(l => `<p>${esc(l)}</p>`).join("")}
      <p>Enviadas: ${troopLine(b.sent)} · Sobreviventes: ${troopLine(b.survivors)}</p>
      <p>Perdas da defesa: ${troopLine(b.defLosses)}${b.destroyed?.length ? ` · torres em reparo: ${b.destroyed.length}` : ""}</p></div></details>`;
  }).join("");
  return rows || `<p class="g-empty">Nenhuma batalha ainda.</p>`;
}

/* ---------- ações ---------- */
function bind(root) {
  const on = (sel, key, fn) => root.querySelectorAll(sel).forEach(el => el.onclick = () => fn(el.dataset[key], el));
  on("[data-build]", "build", key => pickBuilding(key));
  on("[data-demo]", "demo", key => { if (confirm("Demolir? Não há reembolso.")) run(() => svc.demolish(key), "Prédio demolido"); });
  on("[data-reset]", "reset", () => showDialog(`<h3>⚠️ Recomeçar do zero?</h3><p class="g-hint">Apaga <b>tudo</b>: prédios, tropas, muralha, terrenos comprados, escudo, placar e a sua aliança. A ilha volta com 🪙 600 e 8 terrenos livres. Não dá para desfazer.</p><div class="g-row"><button type="button" data-x>Cancelar</button><button type="button" class="danger" data-ok>Sim, resetar tudo</button></div>`, d => {
    d.querySelector("[data-ok]").onclick = () => { closeDialog(); run(svc.resetProgress, "Ilha reiniciada. Boa sorte!"); };
  }));
  on("[data-expand]", "expand", () => run(svc.expand, "Terreno comprado!"));
  on("[data-wall]", "wall", () => run(svc.upgradeWall, "Muralha reforçada!"));
  on("[data-rec]", "rec", t => qtyDialog(`Recrutar ${TROOPS[t].name}`, [{ key: t, label: `Lotes de ${TROOPS[t].lot} (🪙 ${fmt(TROOPS[t].cost)} cada · ${lotPop(t)} pop)`, max: 20 }],
    v => run(() => svc.recruit(t, v[t]), "Tropas recrutadas!")));
  on("[data-recall]", "recall", h => run(() => svc.recallGarrison(h), "Tropas voltaram para casa"));
  on("[data-reload]", "reload", () => svc.loadPlayers().then(render));
  on("[data-atk]", "atk", u => troopDialog("Atacar", u, v => run(() => svc.sendAttack(u, v), "Tropas a caminho! Chegam em 30 s.")));
  on("[data-gar]", "gar", u => troopDialog("Enviar tropas de defesa", u, v => run(() => svc.sendGarrison(u, v), "Tropas estacionadas no aliado")));
  on("[data-don]", "don", u => qtyDialog("Doar ouro", [{ key: "gold", label: `Valor (mín. ${MIN_DONATION}; taxa fixa de ${ALLIANCE.donationFee * 100}%)`, max: 99999 }],
    v => run(() => svc.donate(u, v.gold), "Doação enviada!")));
  on("[data-inv]", "inv", u => run(() => svc.inviteToAlliance(u), "Convite enviado"));
  on("[data-acc]", "acc", id => run(() => svc.acceptInvite(id), "Você entrou na aliança!"));
  on("[data-dec]", "dec", id => run(() => svc.declineInvite(id)));
  on("[data-kick]", "kick", u => { if (confirm("Remover este membro?")) run(() => svc.kickMember(u)); });
  on("[data-leave]", "leave", () => { if (confirm("Sair da aliança? Tropas estacionadas continuam onde estão até você chamá-las de volta.")) run(svc.leaveAlliance, "Você saiu da aliança"); });
  on("[data-create]", "create", () => run(() => svc.createAlliance($("al-name").value, $("al-tag").value), "Aliança criada!"));
}

const CATS = [["Economia", "💰"], ["Habitação", "🏠"], ["Militar", "⚔️"], ["Defesa", "🛡️"]];
let lastCat = "Economia";
function pickBuilding(key) {
  const draw = d => {
    const p = svc.projected(), list = BUILD_ORDER.filter(id => BUILDINGS[id].group === lastCat).map(id => {
      const b = BUILDINGS[id], full = isTower(id) && p.towers >= MAX_TOWERS, poor = p.gold < b.cost;
      const why = full ? `Limite de ${MAX_TOWERS} torres` : poor ? `Faltam 🪙 ${fmt(b.cost - p.gold)}` : "";
      return `<button type="button" class="g-opt" data-pick="${id}" ${poor || full ? "disabled" : ""}><span class="gi">${b.icon}</span><div><b>${esc(b.name)}</b><small>${esc(b.desc)}</small>${why ? `<small class="why">${why}</small>` : ""}</div><em>🪙 ${fmt(b.cost)}</em></button>`;
    }).join("");
    const chips = CATS.map(([c, ic]) => `<button type="button" class="g-cat ${c === lastCat ? "on" : ""}" data-cat="${c}">${ic} ${c}<i>${BUILD_ORDER.filter(id => BUILDINGS[id].group === c).length}</i></button>`).join("");
    d.querySelector(".g-dlg-card").innerHTML = `<h3>Construir no terreno ${+key.slice(1) + 1}</h3><div class="g-cats">${chips}</div><p class="g-hint">Seu ouro: 🪙 ${fmt(p.gold)}</p><div class="g-opts">${list}</div><div class="g-row"><button type="button" data-x>Cancelar</button></div>`;
    d.querySelectorAll("[data-cat]").forEach(b => b.onclick = () => { lastCat = b.dataset.cat; draw(d); });
    d.querySelectorAll("[data-pick]").forEach(b => b.onclick = () => { closeDialog(); run(() => svc.build(key, b.dataset.pick), "Construído!"); });
  };
  showDialog("", draw);
}

/** Seletor de quantidades (aceita mais de um campo). */
function qtyDialog(title, fields, done) {
  const html = fields.map(f => `<label class="g-qty"><span>${f.label}</span><input type="number" min="0" max="${f.max}" value="${f.def ?? 1}" data-q="${f.key}"></label>`).join("");
  showDialog(`<h3>${esc(title)}</h3>${html}<div class="g-row"><button type="button" data-x>Cancelar</button><button type="button" class="primary" data-ok>Confirmar</button></div>`, d => {
    d.querySelector("[data-ok]").onclick = () => { const v = {}; d.querySelectorAll("[data-q]").forEach(i => v[i.dataset.q] = Math.max(0, parseInt(i.value, 10) || 0)); closeDialog(); done(v); };
  });
}
function troopDialog(title, uid, done) {
  const p = svc.projected();
  const who = g().players.find(o => o.uid === uid);
  const fields = TROOP_TYPES.filter(k => p.troops[k] > 0).map(k => ({ key: k, label: `${TROOPS[k].icon} ${TROOPS[k].name} (em casa: ${p.troops[k]})`, max: p.troops[k], def: 0 }));
  if (!fields.length) { toast("Você não tem tropas em casa. Recrute na aba Exército."); return; }
  qtyDialog(`${title}${who ? " · " + who.name : ""}`, fields, done);
}

function showDialog(html, wire) {
  closeDialog();
  const d = document.createElement("div");
  d.className = "g-dialog"; d.innerHTML = `<div class="g-dlg-card">${html}</div>`;
  d.addEventListener("click", e => { if (e.target === d || e.target.closest("[data-x]")) closeDialog(); });
  $("game").append(d);
  dialog = d; wire(d);
}
function closeDialog() { dialog?.remove(); dialog = null; }
