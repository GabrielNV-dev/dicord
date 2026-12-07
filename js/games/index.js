/* ==========================================================
   Lista de jogos das Atividades.

   COMO ADICIONAR UM JOGO NOVO (ex.: jogo da velha)
   1) Crie js/games/velha.js com um "export default" neste formato:

      export default {
        id: "velha",                 // curto, sem espaços (vai para o banco)
        name: "Jogo da velha",
        icon: "❌",
        blurb: "Descrição curta que aparece no menu.",
        init(me) { return { ... }; },            // estado inicial (objeto simples, vira JSON)
        mount(root, api) {                       // desenha dentro de "root"
          // api.me           -> { uid, username }
          // api.act(fn)      -> muda o estado de forma segura para todos:
          //                     fn(estadoAtual, sessao) devolve o NOVO estado
          //                     (ou null para cancelar). Devolve Promise<boolean>.
          // api.toast(texto) / api.sfx("nome")
          return {
            update(data, sessao) { },               // redesenhe com o estado novo
            pill(data) { return { text: "sua vez", attn: true }; },   // (opcional) texto da bolinha minimizada
            destroy() {}
          };
        }
      };

   2) Importe aqui embaixo e coloque na lista GAMES. Pronto: não precisa
      mexer em mais nada, nem nas regras do Firestore.

   Dica: o estado inteiro vai num único texto (até ~30 mil caracteres) e todos
   recebem a cada mudança. Guarde só o essencial (ex.: a lista de lances).
   ========================================================== */
import chess from "./chess-ui.js";
import battleship from "./battleship-ui.js";
import { table, damas, reversi, lig4, velha, ppt } from "./classics.js";

export const GAMES = [chess, battleship, ...[damas, reversi, lig4, velha, ppt].map(table)];
export const gameById = id => GAMES.find(g => g.id === id);
