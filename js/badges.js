/* ==========================================================
   Insígnias do Papo.

   Elas NÃO ficam guardadas: são calculadas na hora a partir de
     • stats/{uid}      contadores (mensagens, minutos de voz, partidas…)
     • ratings/{uid}    rating do xadrez
     • users/{uid}      tempo de conta (createdAt) e perfil preenchido
   Assim, para criar uma insígnia nova basta adicionar uma linha em
   BADGES abaixo: ninguém precisa "receber" nada no banco.

   check(c) devolve { cur, goal }  → desbloqueada quando cur >= goal.
   c = { ageDays, s (stats), rating, user, unlocked (nº das outras) }
   ========================================================== */

// Dono do Papo: só esta conta tem a insígnia DONO (o id da conta não muda e ninguém consegue imitar)
export const OWNER_UID = "AZg9QdXcl5NbyOxF0m30jmo5OyJ2";
export const isOwner = uid => uid === OWNER_UID;

export const TIERS = {
  bronze:   { name: "Bronze",   color: "#cd7f32" },
  prata:    { name: "Prata",    color: "#b8c4d6" },
  ouro:     { name: "Ouro",     color: "#f5c542" },
  diamante: { name: "Diamante", color: "#6fd8ff" },
  dono:     { name: "Exclusiva", color: "#ff4d6d" }
};
export const TIER_ORDER = ["bronze", "prata", "ouro", "diamante", "dono"];

export const CATS = [
  { id: "especial", name: "Especiais" },
  { id: "tempo",   name: "Tempo de casa" },
  { id: "conversa", name: "Conversa" },
  { id: "voz",     name: "Voz" },
  { id: "jogos",   name: "Jogos" },
  { id: "studio",  name: "Studio" },
  { id: "perfil",  name: "Perfil" }
];

export const GAME_IDS = ["chess", "battleship", "damas", "reversi", "lig4", "velha"];
const n = (s, k) => Number(s?.[k]) || 0;
const played = s => GAME_IDS.reduce((a, g) => a + n(s, "p_" + g), 0);
const wins = s => GAME_IDS.reduce((a, g) => a + n(s, "w_" + g), 0);
const wonIn = s => GAME_IDS.filter(g => n(s, "w_" + g) > 0).length;

const age = (id, name, icon, tier, days, desc) => ({ id, cat: "tempo", name, icon, tier, desc, check: c => ({ cur: Math.floor(c.ageDays), goal: days }), unit: "dias" });
const stat = (id, cat, name, icon, tier, key, goal, desc, unit = "") => ({ id, cat, name, icon, tier, desc, check: c => ({ cur: n(c.s, key), goal }), unit });
const win = (id, name, icon, tier, game, goal, desc) => ({ id, cat: "jogos", name, icon, tier, desc, check: c => ({ cur: n(c.s, "w_" + game), goal }), unit: "vitórias" });

export const BADGES = [
  // ----- exclusivas (only: só aparecem para quem tem) -----
  { id: "dono", cat: "especial", name: "DONO", icon: "👑", tier: "dono", only: true, unit: "",
    desc: "Criador do Papo. Só existe uma.", check: c => ({ cur: isOwner(c.uid) ? 1 : 0, goal: 1 }) },

  // ----- tempo de casa -----
  age("calouro",  "Calouro",         "🌱", "bronze",   7,   "Faz uma semana que você está no Papo."),
  age("veterano", "Veterano",        "🎖️", "prata",    60,  "Dois meses de casa. Já viu muita coisa por aqui."),
  age("anciao",   "Ancião do Papo",  "🏛️", "ouro",     180, "Seis meses de Papo. Respeito."),
  age("lenda",    "Lenda Fundadora", "👑", "diamante", 365, "Um ano inteiro. Você faz parte da história."),
  stat("frequentador", "tempo", "Frequentador", "🔥", "bronze", "days", 7,   "Entrou em 7 dias diferentes.", "dias"),
  stat("fiel",         "tempo", "Fiel",         "💜", "prata",  "days", 30,  "Entrou em 30 dias diferentes.", "dias"),
  stat("morador",      "tempo", "Morador",      "🏠", "ouro",   "days", 100, "Entrou em 100 dias diferentes.", "dias"),
  stat("coruja",       "tempo", "Coruja",       "🦉", "bronze", "night", 3,  "Ficou no Papo de madrugada em 3 dias.", "dias"),

  // ----- conversa -----
  stat("tagarela", "conversa", "Tagarela",      "💬", "bronze", "msgs", 100,  "Enviou 100 mensagens.", "msgs"),
  stat("papeiro",  "conversa", "Papeiro",       "🗣️", "prata",  "msgs", 1000, "Enviou 1.000 mensagens.", "msgs"),
  stat("locutor",  "conversa", "Voz do Papo",   "📣", "ouro",   "msgs", 5000, "Enviou 5.000 mensagens.", "msgs"),

  // ----- voz -----
  stat("ligacao",  "voz", "Primeira Ligação",    "📞", "bronze", "calls",   1,   "Fez parte de uma chamada.", "chamadas"),
  stat("vozativa", "voz", "Voz Ativa",           "🔊", "prata",  "callMin", 60,  "Passou 1 hora em chamadas.", "min"),
  stat("maratona", "voz", "Maratonista de Voz",  "🎧", "ouro",   "callMin", 600, "Passou 10 horas em chamadas.", "min"),

  // ----- jogos -----
  { id: "primeira", cat: "jogos", name: "Primeira Vitória", icon: "🏆", tier: "bronze", desc: "Venceu uma partida contra outra pessoa.", unit: "vitórias", check: c => ({ cur: wins(c.s), goal: 1 }) },
  { id: "competidor", cat: "jogos", name: "Competidor", icon: "🎮", tier: "prata", desc: "Jogou 25 partidas.", unit: "partidas", check: c => ({ cur: played(c.s), goal: 25 }) },
  { id: "viciado", cat: "jogos", name: "Sem Largar o Controle", icon: "🕹️", tier: "ouro", desc: "Jogou 100 partidas.", unit: "partidas", check: c => ({ cur: played(c.s), goal: 100 }) },
  { id: "multijogo", cat: "jogos", name: "Craque de Tudo", icon: "🎲", tier: "prata", desc: "Venceu em 4 jogos diferentes.", unit: "jogos", check: c => ({ cur: wonIn(c.s), goal: 4 }) },
  win("peao",       "Peão Promovido",     "♟️", "bronze", "chess", 1,  "Venceu sua primeira partida de xadrez."),
  win("estrategista", "Estrategista",     "♞",  "prata",  "chess", 10, "Venceu 10 partidas de xadrez."),
  { id: "mestre-xadrez", cat: "jogos", name: "Mestre do Xadrez", icon: "♛", tier: "ouro", desc: "Chegou a 800 de rating no xadrez.", unit: "rating", check: c => ({ cur: c.rating || 0, goal: 800 }) },
  { id: "gm-xadrez", cat: "jogos", name: "Grande Mestre", icon: "♚", tier: "diamante", desc: "Chegou a 1100 de rating no xadrez.", unit: "rating", check: c => ({ cur: c.rating || 0, goal: 1100 }) },
  win("almirante", "Almirante",           "⚓", "prata",  "battleship", 10, "Venceu 10 batalhas navais."),
  win("rei-damas", "Rei das Damas",       "🤴", "prata",  "damas", 10,  "Venceu 10 partidas de damas."),
  win("reversi",   "Mestre do Reversi",   "⚫", "prata",  "reversi", 10, "Venceu 10 partidas de reversi."),
  win("lig4",      "Lig 4 Imbatível",     "🔴", "prata",  "lig4", 10,   "Venceu 10 partidas de Lig 4."),
  win("velha",     "Gênio da Velha",      "❌", "bronze", "velha", 10,  "Venceu 10 jogos da velha. Sim, é possível."),

  // ----- studio (efeitos sonoros próprios) -----
  stat("estagiario", "studio", "Estagiário de Estúdio", "🎚️", "bronze", "sounds", 1, "Criou seu primeiro efeito sonoro.", "sons"),
  stat("produtor",   "studio", "Produtor",              "🎛️", "prata",  "sounds", 3, "Criou 3 efeitos sonoros.", "sons"),
  stat("pro-studio", "studio", "Profissional Studio",   "🎙️", "ouro",   "sounds", 5, "Montou o estúdio completo: 5 efeitos sonoros.", "sons"),

  // ----- perfil -----
  { id: "caprichado", cat: "perfil", name: "Perfil Caprichado", icon: "✨", tier: "bronze", desc: "Preencheu foto, sobre mim, status, local e interesses.", unit: "campos",
    check: c => { const u = c.user || {}; return { cur: [u.photo, u.about, u.statusText, u.location, u.interests, u.pronouns || u.link].filter(Boolean).length, goal: 5 }; } },
  { id: "animado", cat: "perfil", name: "Banner Animado", icon: "🎞️", tier: "prata", desc: "Colocou uma imagem ou GIF no banner.", unit: "",
    check: c => ({ cur: c.user?.hasBannerImg ? 1 : 0, goal: 1 }) },
  { id: "colecionador", cat: "perfil", name: "Colecionador", icon: "🧿", tier: "ouro", desc: "Desbloqueou 12 insígnias.", unit: "insígnias", meta: true,
    check: c => ({ cur: c.unlocked || 0, goal: 12 }) }
];

export const badgeById = id => BADGES.find(b => b.id === id);

/** Estado de cada insígnia para um conjunto de dados. */
export function evaluate(c) {
  const out = BADGES.filter(b => !b.meta).map(b => ({ b, ...clamp(b.check(c)) }));
  c = { ...c, unlocked: out.filter(x => x.done).length };
  for (const b of BADGES.filter(b => b.meta)) out.push({ b, ...clamp(b.check(c)) });
  // exclusivas: quem não tem nem vê (não aparecem como "bloqueadas")
  return BADGES.map(b => out.find(x => x.b === b)).filter(x => !x.b.only || x.done);
}
function clamp({ cur, goal }) { return { cur: Math.min(cur, goal), goal, done: cur >= goal, pct: Math.max(0, Math.min(100, Math.round(cur / goal * 100))) }; }

export const unlockedIds = c => evaluate(c).filter(x => x.done).map(x => x.b.id);

/** As 3 melhores desbloqueadas (usadas quando a pessoa não escolheu destaques). */
export function bestOf(list, max = 3) {
  return list.filter(x => x.done)
    .sort((a, b) => TIER_ORDER.indexOf(b.b.tier) - TIER_ORDER.indexOf(a.b.tier))
    .slice(0, max);
}

/** A insígnia DONO sempre fica em primeiro nos destaques, mesmo que não tenha sido escolhida. */
export function pinOwner(list, top, max = 3) {
  const d = list.find(x => x.b.id === "dono" && x.done);
  return d ? [d, ...top.filter(x => x !== d)].slice(0, max) : top;
}

/** Etiqueta "DONO" ao lado do nome. */
export function ownerTag() {
  const t = document.createElement("span");
  t.className = "owner-tag"; t.textContent = "DONO"; t.title = "Criador do Papo";
  return t;
}

/** Insígnias já avisadas neste aparelho.
 *  A lista só CRESCE: se os contadores oscilarem por um instante (leitura do cache sem dados, gravação que volta
 *  atrás), uma insígnia que já foi avisada não é avisada de novo. `prev` = lista guardada (null = primeira vez
 *  neste aparelho, quando não se avisa nada). Devolve { next: lista a guardar, fresh: ids a avisar agora }. */
export function seenUpdate(prev, ids) {
  const known = Array.isArray(prev) ? prev : null;
  return {
    next: [...new Set([...(known || []), ...ids])],
    fresh: known ? ids.filter(id => !known.includes(id)) : []
  };
}
