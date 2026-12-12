// Teste de fumaça da interface do jogo (DOM simulado): node --import ./tests/mock/register.mjs tests/ui-smoke.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
const { JSDOM } = await import("/home/claude/vis/node_modules/jsdom/lib/api.js");
const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8").replace(/<script[\s\S]*?<\/script>/g, "");
const dom = new JSDOM(html, { pretendToBeVisual: true });
const w = dom.window;
Object.assign(globalThis, { window: w, document: w.document, innerWidth: 1400, HTMLElement: w.HTMLElement, Node: w.Node });
w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: () => () => ({ addColorStop() {} }), set: () => true });
globalThis.ResizeObserver = class { observe() {} };
globalThis.requestAnimationFrame = () => 1; globalThis.cancelAnimationFrame = () => {};
globalThis.confirm = () => true; globalThis.Notification = undefined;

const { state } = await import("../js/state.js");
state.me = { uid: "me", username: "Voce" };
const svc = await import("../js/game/gameService.js");
const G = await import("../js/game/gameLogic.js");
const UI = await import("../js/game/gameUI.js");
const $ = id => document.getElementById(id);

const now = Date.now();
const S = svc.getGame();
S.island = G.newIsland("Voce", now); S.island.gold = 2400; G.derive(S.island); S.island.goldAt = now; S.ready = true;
const other = (uid, name, extra = {}) => ({ uid, createdMs: 1, ...G.newIsland(name, now), ...extra });
S.players = [other("u1", "Ana"), other("u2", "Beto", { shieldUntil: now + 600000 })];
UI.initGame();
$("open-game").click();
assert.ok(!$("game").classList.contains("hidden"), "janela do jogo abre");
assert.ok($("game").classList.contains("no-panel"), "painel começa fechado, como na referência");
assert.match($("hud-pop").textContent, /0\/10/);
assert.match($("game-gold").textContent, /2.400/);
assert.match($("game-next").textContent, /\/min/);

// menu de construção (tecla B / botão)
$("gb-toggle").click();
assert.ok(!$("gb-menu").classList.contains("hidden"), "menu abre");
assert.equal(document.querySelectorAll("#gb-menu [data-bi]").length, 11, "11 prédios no menu");
document.querySelector('#gb-menu [data-bi="farm"]').click();
assert.ok(!$("game-place").classList.contains("hidden"), "modo construir ativo");
assert.match($("game-place").textContent, /Fazenda/);
document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "z", bubbles: true }));
assert.ok($("game-place").classList.contains("hidden"), "Z cancela");

// avatares e cartão da ilha alvo
const av = document.querySelectorAll("#game-avatars [data-av]");
assert.equal(av.length, 3, "eu + 2 ilhas");
av[1].click();
assert.ok(!$("game-target").classList.contains("hidden"), "cartão da ilha abre");
assert.match($("game-target").textContent, /Ana/); assert.match($("game-target").textContent, /Invadir/);
assert.ok(!$("game-target").querySelector("[data-atk]").disabled, "ilha sem escudo pode ser invadida");
av[2].click();
assert.ok($("game-target").querySelector("[data-atk]").disabled, "ilha com escudo bloqueia o botão");
assert.match($("game-target").textContent, /escudo/);
$("game-target").querySelector("[data-close]").click();
assert.ok($("game-target").classList.contains("hidden"));
console.log("ok - interface do jogo: HUD, menu de construção, avatares e cartão da ilha alvo");
process.exit(0);
