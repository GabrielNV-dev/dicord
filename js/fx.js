// Efeitos: ondinha nos botões e chuva de emojis.
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function burst(emoji, x = innerWidth / 2, y = innerHeight * 0.7, n = 16) {
  if (calm()) return;
  for (let i = 0; i < n; i++) {
    const s = document.createElement("span");
    s.className = "particle";
    s.textContent = emoji;
    s.setAttribute("aria-hidden", "true");
    s.style.left = x + "px";
    s.style.top = y + "px";
    s.style.setProperty("--dx", (Math.random() - .5) * 260 + "px");
    s.style.setProperty("--dy", -60 - Math.random() * 220 + "px");
    s.style.setProperty("--rot", (Math.random() - .5) * 140 + "deg");
    s.style.animationDelay = Math.random() * 120 + "ms";
    document.body.append(s);
    setTimeout(() => s.remove(), 1300);
  }
}

export function initFx() {
  document.addEventListener("pointerdown", e => {
    const b = e.target.closest("button.primary, .send-btn, .row.friend, .card .go");
    if (!b || calm()) return;
    const r = b.getBoundingClientRect(), d = Math.max(r.width, r.height);
    const s = document.createElement("span");
    s.className = "ripple";
    s.style.width = s.style.height = d + "px";
    s.style.left = e.clientX - r.left - d / 2 + "px";
    s.style.top = e.clientY - r.top - d / 2 + "px";
    b.append(s);
    setTimeout(() => s.remove(), 600);
  });
}
