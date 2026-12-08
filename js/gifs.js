// Seletor de GIFs. Funciona sem configurar nada com os GIFs do Papo (assets/gifs);
// com uma chave em config.js, também busca no KLIPY (https://klipy.com).
import { KLIPY_KEY } from "./config.js";
import { toast } from "./utils.js";

// Só estes endereços são exibidos ou enviados (as regras do Firestore repetem o filtro):
// assim ninguém consegue fazer o seu navegador carregar um endereço qualquer.
const OK = /^(assets\/gifs\/[a-z0-9-]+\.gif|https:\/\/static\.klipy\.com\/[A-Za-z0-9_.\/-]+\.(gif|webp))$/;
export const safeGif = v => typeof v === "string" && v.length <= 300 && OK.test(v);

const LOCAL = [
  ["oi", "Oi", "ola hello"], ["kkkk", "Kkkk", "rindo risada lol haha"], ["amei", "Amei", "amor coracao love"],
  ["parabens", "Parabéns", "aniversario festa happy birthday"], ["bora", "Bora!", "vamos partiu"], ["gg", "GG", "jogo vitoria"],
  ["valeu", "Valeu", "obrigado obrigada thanks"], ["triste", "Triste", "poxa chorando sad"], ["sim", "Sim", "ok certo yes"],
  ["nao", "Não", "no negativo"], ["bom-dia", "Bom dia", "manha sol"], ["boa-noite", "Boa noite", "dormir lua"]
].map(([id, title, tags]) => ({ url: `assets/gifs/${id}.gif`, preview: `assets/gifs/${id}.gif`, title, tags }));

const CATEGORIES = [["hello", "Oi", "oi"], ["lol", "Risada", "kkkk"], ["love", "Amor", "amei"], ["happy birthday", "Aniversário", "parabens"]];

const plain = s => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };

/* ---------- favoritos (ficam neste navegador) ---------- */
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* modo privado */ } }
};
function favorites() {
  try { return JSON.parse(store.get("papo-gif-fav") || "[]").filter(g => safeGif(g.url) && safeGif(g.preview)); }
  catch (e) { return []; }
}
function toggleFavorite(g) {
  const list = favorites(), i = list.findIndex(x => x.url === g.url);
  if (i >= 0) list.splice(i, 1);
  else list.unshift({ url: g.url, preview: g.preview, title: g.title });
  store.set("papo-gif-fav", JSON.stringify(list.slice(0, 60)));
  return i < 0;
}

/* ---------- KLIPY ---------- */
// identificador aleatório pedido pela API (não é o seu usuário do Papo)
function customerId() {
  let id = store.get("papo-gif-id");
  if (!id) { id = Math.random().toString(36).slice(2) + Date.now().toString(36); store.set("papo-gif-id", id); }
  return id;
}

async function klipy(term, page) {
  const params = new URLSearchParams({ page, per_page: 24, customer_id: customerId(), locale: "br", content_filter: "high" });
  if (term) params.set("q", term);
  const r = await fetch(`https://api.klipy.com/api/v1/${encodeURIComponent(KLIPY_KEY)}/gifs/${term ? "search" : "trending"}?${params}`);
  if (!r.ok) throw new Error("HTTP " + r.status);
  const json = await r.json();
  if (!json.result) throw new Error("KLIPY recusou o pedido");
  const pick = (file, sizes) => {
    for (const s of sizes) for (const f of ["webp", "gif"]) if (safeGif(file?.[s]?.[f]?.url)) return file[s][f].url;
    return "";
  };
  const items = (json.data?.data || []).map(x => ({
    url: pick(x.file, ["md", "hd", "sm"]), preview: pick(x.file, ["sm", "md", "xs"]), title: String(x.title || "GIF").slice(0, 80)
  })).filter(g => g.url && g.preview);
  return { items, more: !!json.data?.has_next };
}

/* ---------- janela ---------- */
let pop = null, anchorEl = null, onPick = null, seq = 0, timer = null;

export function closeGifs() {
  if (!pop) return;
  seq++;
  clearTimeout(timer);
  pop.remove();
  pop = null;
  anchorEl?.setAttribute("aria-expanded", "false");
}

/** Abre (ou fecha) o seletor junto do botão. `pick(url)` recebe o GIF escolhido. */
export function openGifs(anchor, pick) {
  const again = pop && anchorEl === anchor;
  closeGifs();
  if (again) return;
  anchorEl = anchor;
  onPick = pick;
  anchor.setAttribute("aria-expanded", "true");

  pop = el("div", "gif-pop");
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "GIFs");
  pop.onclick = e => e.stopPropagation();

  const top = el("div", "gif-top"), back = el("button", "gif-back hidden", "‹"), input = el("input");
  back.type = "button";
  back.setAttribute("aria-label", "Voltar");
  input.type = "search";
  input.placeholder = KLIPY_KEY ? "Buscar KLIPY" : "Buscar GIFs do Papo";
  input.setAttribute("aria-label", input.placeholder);
  top.append(back, input);

  const body = el("div", "gif-body");
  pop.append(top, body);
  if (KLIPY_KEY) pop.append(el("div", "gif-foot", "Powered by KLIPY"));
  document.body.append(pop);
  place();

  const view = (fn) => { seq++; clearTimeout(timer); body.replaceChildren(); body.scrollTop = 0; fn(); };
  const home = () => view(() => { input.value = ""; back.classList.add("hidden"); showHome(); });
  const sub = fn => view(() => { back.classList.remove("hidden"); fn(); });
  back.onclick = home;

  function showHome() {
    const grid = el("div", "gif-tiles");
    const tile = (label, img, cls, fn) => {
      const b = el("button", "gif-tile " + cls);
      b.type = "button";
      if (img) b.style.backgroundImage = `url("assets/gifs/${img}.gif")`;
      b.append(el("span", "", label));
      b.onclick = fn;
      grid.append(b);
    };
    tile("★ Favoritos", "", "fav", () => sub(() => showList(favorites(), "Toque na estrela de um GIF para guardar aqui.")));
    if (KLIPY_KEY) tile("📈 GIFs em alta", "bora", "", () => sub(() => showRemote("")));
    tile("Do Papo", "gg", "", () => sub(() => showList(LOCAL)));
    if (KLIPY_KEY) CATEGORIES.forEach(([term, label, img]) => tile(label, img, "", () => { input.value = term; sub(() => showRemote(term)); }));
    body.append(grid);
    if (!KLIPY_KEY) showList(LOCAL);
  }

  function card(g) {
    const box = el("div", "gif-item"), send = el("button", "gif-send"), img = el("img"), star = el("button", "gif-star");
    send.type = star.type = "button";
    send.title = g.title;
    img.src = g.preview;
    img.alt = g.title;
    img.loading = "lazy";
    send.append(img);
    send.onclick = () => { const fn = onPick; closeGifs(); fn(g.url); };
    const paint = on => { star.textContent = on ? "★" : "☆"; star.setAttribute("aria-label", on ? "Tirar dos favoritos" : "Favoritar"); star.classList.toggle("on", on); };
    paint(favorites().some(x => x.url === g.url));
    star.onclick = () => paint(toggleFavorite(g));
    box.append(send, star);
    return box;
  }

  function showList(items, hint = "Nenhum GIF encontrado.") {
    if (!items.length) return body.append(el("div", "gif-msg", hint));
    const grid = el("div", "gif-grid");
    grid.append(...items.map(card));
    body.append(grid);
  }

  async function showRemote(term, page = 1, grid = null) {
    const mine = seq, status = el("div", "gif-msg", "Carregando…");
    if (!grid) { grid = el("div", "gif-grid"); body.append(grid); }
    body.append(status);
    try {
      const { items, more } = await klipy(term, page);
      if (mine !== seq) return;
      status.remove();
      grid.append(...items.map(card));
      if (!grid.children.length) body.append(el("div", "gif-msg", "Nenhum GIF encontrado."));
      if (more) {
        const next = el("button", "gif-more", "Carregar mais");
        next.type = "button";
        next.onclick = () => { next.remove(); showRemote(term, page + 1, grid); };
        body.append(next);
      }
    } catch (e) {
      console.warn("GIFs:", e);
      if (mine !== seq) return;
      status.textContent = "Não foi possível carregar do KLIPY. Confira a chave e a conexão.";
    }
  }

  input.oninput = () => {
    const term = input.value.trim();
    if (!term) return home();
    seq++;
    clearTimeout(timer);
    timer = setTimeout(() => sub(() => KLIPY_KEY ? showRemote(term)
      : showList(LOCAL.filter(g => plain(g.title + " " + g.tags).includes(plain(term))))), KLIPY_KEY ? 400 : 100);
  };

  home();
  if (matchMedia("(hover: hover)").matches) input.focus();
}

function place() {
  if (!pop || !anchorEl?.isConnected) return closeGifs();
  const r = anchorEl.getBoundingClientRect(), w = pop.offsetWidth;
  pop.style.left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + "px";
  pop.style.bottom = Math.max(8, innerHeight - r.top + 8) + "px";
  pop.style.maxHeight = Math.max(220, Math.min(480, r.top - 16)) + "px";
}

/** GIF dentro de uma mensagem. */
export function gifImage(url, onload) {
  const img = el("img", "gif-msg-img");
  img.alt = "GIF";
  if (onload) img.onload = onload;
  img.onerror = () => img.replaceWith(el("small", "gif-broken", "GIF indisponível"));
  img.src = url;
  return img;
}

/** Botão "GIF" para os campos de mensagem. */
export function gifButton(pick, cls = "gif-btn") {
  const b = el("button", cls, "GIF");
  b.type = "button";
  b.title = "Enviar GIF";
  b.setAttribute("aria-label", "Enviar GIF");
  b.setAttribute("aria-haspopup", "dialog");
  b.setAttribute("aria-expanded", "false");
  b.onclick = e => {
    e.stopPropagation();
    const send = pick();               // fixa o destino na hora de abrir
    if (send) openGifs(b, send);
    else toast("Escolha uma conversa primeiro.");
  };
  return b;
}

document.addEventListener("click", closeGifs);
document.addEventListener("viewchange", closeGifs);
document.addEventListener("keydown", e => { if (e.key === "Escape") closeGifs(); });
addEventListener("resize", place);
