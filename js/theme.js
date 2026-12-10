import { $, openModal, closeModal } from "./utils.js";
import { systemReduced, forced, setForced } from "./motion.js";

const KEY = "papo-theme";
const THEMES = [
  { id: "aurora", name: "Aurora" },
  { id: "light", name: "Claro" },
  { id: "ash",   name: "Cinza" },
  { id: "dark",  name: "Escuro" },
  { id: "onyx",  name: "Onyx" },
  { id: "papo",  name: "Papo" }
];

const saved = () => {
  try { return localStorage.getItem(KEY); } catch (e) { return null; }
};

export function applyTheme(id) {
  document.documentElement.dataset.theme = id;
  try { localStorage.setItem(KEY, id); } catch (e) { /* ignora */ }
  document.querySelectorAll("#themes .theme").forEach(b =>
    b.setAttribute("aria-checked", String(b.dataset.themeId === id)));
}

export function initTheme() {
  const list = $("themes");
  THEMES.forEach(t => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "theme";
    b.setAttribute("role", "radio");
    b.dataset.themeId = t.id;
    // o preview recebe data-theme, então usa as cores do próprio tema
    b.innerHTML =
      `<span class="prev" data-theme="${t.id}"><i class="p-side"></i>` +
      `<span class="p-main"><i class="p-line"></i><i class="p-line me"></i><i class="p-line"></i></span></span>` +
      `<span class="label">${t.name}</span>`;
    b.onclick = () => {
      // transição suave entre temas, onde o navegador suporta
      if (document.startViewTransition) document.startViewTransition(() => applyTheme(t.id));
      else applyTheme(t.id);
    };
    list.append(b);
  });
  applyTheme(saved() || "aurora");

  // animações: o sistema pode pedir "reduzir movimento"; aqui a pessoa pode escolher ver mesmo assim
  const paintMotion = () => {
    $("st-motion").checked = forced();
    $("st-motion-hint").textContent = systemReduced()
      ? (forced() ? "Seu sistema pede menos movimento, mas as animações do Papo estão ligadas por você." : "Seu sistema/navegador está com \"reduzir movimento\" ligado, por isso nada se mexe.")
      : "Seu sistema não pede para reduzir o movimento: as animações já aparecem.";
  };
  $("st-motion").onchange = e => { setForced(e.target.checked); paintMotion(); };
  document.addEventListener("motionchange", paintMotion);
  paintMotion();

  const modal = $("settings");
  const open = () => { openModal("settings"); $("st-close").focus(); };
  const close = () => {
    closeModal("settings");
    document.dispatchEvent(new Event("settingsclosed"));
    $("open-settings").focus();
  };
  $("open-settings").onclick = open;
  $("logout").addEventListener("click", close);
  $("st-close").onclick = close;
  modal.addEventListener("click", e => { if (e.target === modal) close(); });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && !modal.classList.contains("hidden")) close();
  });
}
