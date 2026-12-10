// "Reduzir movimento": o sistema (Windows "Efeitos de animação", macOS "Reduzir movimento",
// modo de economia de energia de alguns aparelhos) pode pedir que o app não anime nada.
// Respeitamos por padrão, mas a pessoa pode escolher ver as animações do Papo mesmo assim.
const KEY = "papo-motion";
const MQ = matchMedia("(prefers-reduced-motion: reduce)");

export const systemReduced = () => MQ.matches;
export const forced = () => { try { return localStorage.getItem(KEY) === "on"; } catch (e) { return false; } };
// true = não animar
export const reduced = () => MQ.matches && !forced();

export function setForced(on) {
  try { on ? localStorage.setItem(KEY, "on") : localStorage.removeItem(KEY); } catch (e) { /* ignora */ }
  if (on) document.documentElement.dataset.motion = "on"; else delete document.documentElement.dataset.motion;
  document.dispatchEvent(new Event("motionchange"));
}
