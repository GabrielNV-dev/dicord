// Troca entre a tela de amigos e a conversa, e as abas da tela de amigos.
import { $ } from "./utils.js";

let tab = "online";
const hooks = new Set();
export const currentTab = () => tab;
export const onTab = fn => hooks.add(fn);

export function showView(name) {
  for (const v of ["friends", "chat", "server"]) $("view-" + v).classList.toggle("hidden", v !== name);
  $("nav-friends").classList.toggle("on", name === "friends");
  $("home").classList.toggle("on", name === "friends");
  if (name === "friends") requestAnimationFrame(moveInk);
  document.dispatchEvent(new Event("viewchange"));
}

function moveInk() {
  const b = document.querySelector(".tab.on"), ink = $("tab-ink");
  if (!b || !b.offsetWidth) return;
  ink.style.width = b.offsetWidth + "px";
  ink.style.transform = `translate(${b.offsetLeft}px, ${b.offsetTop}px)`;
}

export function setTab(name) {
  tab = name;
  document.querySelectorAll(".tab").forEach(b => {
    const on = b.dataset.tab === name;
    b.classList.toggle("on", on);
    b.setAttribute("aria-selected", String(on));
  });
  moveInk();
  const box = $("fv-body");
  box.classList.remove("swap"); void box.offsetWidth; box.classList.add("swap");
  hooks.forEach(fn => fn(name));
  if (name === "add") $("add-user").focus();
}

export function initNav() {
  document.querySelectorAll(".tab").forEach(b => b.onclick = () => setTab(b.dataset.tab));
  addEventListener("resize", moveInk);
  document.fonts?.ready.then(moveInk);
}
