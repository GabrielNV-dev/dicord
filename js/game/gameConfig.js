// Ilhas do Papo: TODOS os números do jogo ficam aqui (custos, produção, status).
// Mexeu aqui, mexeu no jogo: o restante do código só lê estas tabelas.

export const TICK_MS = 15000;                 // os prédios geram ouro a cada 15 s
export const OFFLINE_CAP_MS = 20 * 60 * 1000; // ganho offline limitado a 20 min
export const MAX_TICKS = OFFLINE_CAP_MS / TICK_MS; // 80

export const START_GOLD = 600;
export const BASE_INCOME = 20;   // renda básica do Centro: só vale enquanto não há NENHUM prédio de produção (evita ficar travado sem ouro)
export const BASE_SLOTS = 8;
export const MAX_SLOTS = 63;
export const LEVELS = [8, 15, 24, 35, 48, 63]; // terrenos livres em 3x3, 4x4 ... 8x8
export const sideOf = n => 3 + LEVELS.indexOf(n);
export const CENTER = { id: "center", name: "Centro da Base", icon: "🏛️", pop: 10, vault: 2500 }; // vem de graça, não ocupa slot
export const expandCost = n => [1000, 2500, 5000, 8000, 12000][LEVELS.indexOf(n)]; // 3x3→4x4 ... 7x7→8x8

export const MAX_TOWERS = 4;
export const MAX_WALL = 5;
export const WALL_HP_PER_LEVEL = 350;
export const wallCost = level => 500 * level;          // custo para chegar ao nível `level`
export const wallHp = level => WALL_HP_PER_LEVEL * level;

export const TRAVEL_MS = 30 * 1000;           // tempo de viagem do ataque
export const MAX_ROUNDS = 5;
export const LOOT_PCT = 0.25;                 // saque: 25% do ouro do cofre
export const SHIELD_MS = 15 * 60 * 1000;      // escudo após ataque bem-sucedido
export const REPAIR_MS = 3 * 60 * 1000;       // torre derrotada fica em reparo
export const CANNON_VS_HEAVY = 1.25;          // canhão: +25% contra Soldado Pesado

export const ALLIANCE = { cost: 1000, maxMembers: 5, donationFee: 0.10 };
export const MIN_DONATION = 20;

// ---------- prédios (slot = ocupa 1 espaço da ilha) ----------
export const BUILDINGS = {
  farm:      { id: "farm",      name: "Fazenda",               icon: "🌾", group: "Economia",  cost: 600,  gold: 120,  desc: "+120 ouro / 15 s" },
  mine:      { id: "mine",      name: "Mineração",             icon: "⛏️", group: "Economia",  cost: 1500, gold: 350,  desc: "+350 ouro / 15 s" },
  oil:       { id: "oil",       name: "Escavação de Petróleo", icon: "🛢️", group: "Economia",  cost: 3200, gold: 850,  desc: "+850 ouro / 15 s" },
  bank:      { id: "bank",      name: "Banco / Cofre",         icon: "🏦", group: "Economia",  cost: 800,  vault: 3000, desc: "+3.000 de capacidade no cofre" },
  house:     { id: "house",     name: "Casa",                  icon: "🏠", group: "Habitação", cost: 400,  pop: 15,    desc: "+15 vagas de população" },
  apartment: { id: "apartment", name: "Apartamento",           icon: "🏢", group: "Habitação", cost: 1100, pop: 50,    desc: "+50 vagas de população" },
  college:   { id: "college",   name: "Faculdade",             icon: "🎓", group: "Habitação", cost: 900,  desc: "Forma construtores" },
  cabin:     { id: "cabin",     name: "Cabana",                icon: "🏚️", group: "Militar",   cost: 650,  unlocks: ["base", "archer"], desc: "Recruta Soldado Base e Arqueiro" },
  camp:      { id: "camp",      name: "Acampamento",           icon: "⛺", group: "Militar",   cost: 1400, unlocks: ["base", "archer", "heavy", "sniper"], desc: "Recruta Pesado e Sniper (e os básicos)" },
  tower_archer:   { id: "tower_archer",   name: "Torre de Arqueiros", icon: "🏹", group: "Defesa", cost: 550,  tower: true, hp: 250, atk: 45,  desc: "250 HP · 45 ATK" },
  tower_cannon:   { id: "tower_cannon",   name: "Canhão Costeiro",    icon: "💣", group: "Defesa", cost: 1200, tower: true, hp: 450, atk: 110, bonusVsHeavy: CANNON_VS_HEAVY, desc: "450 HP · 110 ATK · +25% contra Pesados" },
  tower_sentinel: { id: "tower_sentinel", name: "Torre Sentinela",    icon: "🗼", group: "Defesa", cost: 2200, tower: true, hp: 350, atk: 210, focusMaxAtk: true, desc: "350 HP · 210 ATK · mira no maior ATK" }
};
export const BUILD_ORDER = ["farm", "mine", "oil", "bank", "house", "apartment", "college", "cabin", "camp", "tower_archer", "tower_cannon", "tower_sentinel"];
export const isTower = id => !!BUILDINGS[id]?.tower;

// ---------- tropas (compradas em lotes) ----------
export const TROOP_TYPES = ["base", "archer", "heavy", "sniper"];
export const TROOPS = {
  base:   { id: "base",   name: "Soldado Base",   icon: "🗡️", lot: 5, cost: 250, pop: 1, hp: 40,  atk: 10, needs: "cabin" },
  archer: { id: "archer", name: "Arqueiro",       icon: "🏹", lot: 2, cost: 250, pop: 1, hp: 25,  atk: 35, needs: "cabin" },
  heavy:  { id: "heavy",  name: "Soldado Pesado", icon: "🛡️", lot: 5, cost: 800, pop: 2, hp: 140, atk: 28, needs: "camp" },
  sniper: { id: "sniper", name: "Sniper",         icon: "🎯", lot: 3, cost: 800, pop: 2, hp: 45,  atk: 95, needs: "camp" }
};
export const lotPop = t => TROOPS[t].lot * TROOPS[t].pop;

// obras: tempo (s) com 1 construtor; com N construtores na mesma obra divide por N
export const BUILD_SECONDS = { house: 45, farm: 60, cabin: 90, tower_archer: 90, bank: 120, college: 150, mine: 180, tower_cannon: 180, camp: 240, apartment: 300, tower_sentinel: 360, oil: 480 };
export const MAX_BUILDERS = 4;   // formados na Faculdade, além do Mestre de obras que todo mundo tem
export const BUILDER_COST = 400;

export const TOWER_RANGE = { tower_archer: 2, tower_cannon: 2, tower_sentinel: 3 }; // hexágonos (por enquanto só visual)
export const BATTLE_MS = 20000; // duração da batalha na tela
