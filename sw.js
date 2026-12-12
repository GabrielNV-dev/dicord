/* Service worker do Papo: deixa o app instalável e abre o "casco" mesmo offline.
   Estratégia: rede primeiro (sempre pega a versão nova) e cai para o cache se a
   rede falhar. Só mexe em arquivos do próprio site; Firebase/WebRTC passam direto.
   Para forçar atualização do cache, mude a VERSION. */
const VERSION = "papo-v10";

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.includes("/desktop/")) return;   // instalador: sempre direto da rede, sem cache

  e.respondWith(
    fetch(req)
      .then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const hit = await caches.match(req, { ignoreSearch: true });
        if (hit) return hit;
        if (req.mode === "navigate") {
          const shell = await caches.match("./index.html") || await caches.match("./");
          if (shell) return shell;
        }
        return Response.error();
      })
  );
});
