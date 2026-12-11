// Botão "Baixar versão desktop": baixa desktop/Papo-Atualizador.exe.
// Enquanto o .exe não estiver no repositório, avisa em vez de abrir uma página de erro.
import { $, toast } from "./utils.js";

const FILE = "desktop/Papo-Atualizador.exe";   // o atualizador (ele baixa o app); nunca o Papo-app.exe direto

export function initDesktopDownload() {
  const a = $("download-desktop");
  if (!a) return;
  // dentro do próprio app desktop (Electron) o botão não faz sentido
  if (/Electron/i.test(navigator.userAgent)) { document.documentElement.classList.add("is-desktop"); return; }
  a.addEventListener("click", async e => {
    e.preventDefault();
    a.classList.add("busy");
    try {
      const res = await fetch(FILE, { method: "HEAD", cache: "no-store" });
      if (!res.ok) throw new Error(res.status);
      const link = document.createElement("a");
      link.href = FILE; link.download = "Papo.exe";
      document.body.append(link); link.click(); link.remove();
      toast("Baixando o Papo para Windows…");
    } catch (err) {
      toast("A versão desktop ainda não está disponível. Volte em breve!");
    } finally {
      a.classList.remove("busy");
    }
  });
}
