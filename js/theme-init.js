// Script comum (não-módulo), carregado no <head> para aplicar o tema salvo
// antes da primeira pintura da página.
try {
  document.documentElement.dataset.theme = localStorage.getItem("papo-theme") || "aurora";
  if (localStorage.getItem("papo-motion") === "on") document.documentElement.dataset.motion = "on";
} catch (e) { /* localStorage indisponível: fica no tema padrão */ }

// se o Firebase não carregar, a tela de abertura não pode ficar presa
setTimeout(() => document.getElementById("splash")?.classList.add("out"), 6000);
