// Script comum (não-módulo), carregado no <head> para aplicar o tema salvo
// antes da primeira pintura da página.
try {
  document.documentElement.dataset.theme = localStorage.getItem("papo-theme") || "dark";
} catch (e) { /* localStorage indisponível: fica no tema padrão */ }
