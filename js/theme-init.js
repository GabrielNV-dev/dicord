// Script comum (não-módulo), carregado no <head> para aplicar o tema salvo
// antes da primeira pintura da página.
try {
  const r = document.documentElement, ls = localStorage;
  r.dataset.theme = ls.getItem("papo-theme") || "aurora";
  if (ls.getItem("papo-motion") === "on") r.dataset.motion = "on";
  // cor de destaque escolhida pela pessoa
  const acc = ls.getItem("papo-accent");
  if (/^#[0-9a-f]{6}$/i.test(acc || "")) {
    const n = parseInt(acc.slice(1), 16);
    const ink = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) > 160 ? "#14112a" : "#ffffff";
    r.style.setProperty("--accent", acc); r.style.setProperty("--mine", acc);
    r.style.setProperty("--accent-ink", ink); r.style.setProperty("--mine-text", ink);
  }
  // fundo personalizado (conversas ou site inteiro)
  const w = JSON.parse(ls.getItem("papo-wall") || "{}"), css = ls.getItem("papo-wall-css");
  if (w.kind && w.kind !== "none" && css) {
    r.style.setProperty("--wall", css);
    r.style.setProperty("--wall-dim", (w.dim ?? 40) + "%");
    r.style.setProperty("--wall-blur", (w.blur ?? 0) + "px");
    r.dataset.wall = w.scope === "app" ? "app" : "chat";
  }
} catch (e) { /* localStorage indisponível: fica no tema padrão */ }

// se o Firebase não carregar, a tela de abertura não pode ficar presa
setTimeout(() => document.getElementById("splash")?.classList.add("out"), 6000);
