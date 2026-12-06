// Todos os sons são sintetizados na hora (WebAudio): nenhum arquivo de áudio.
const get = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch (e) { return d; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignora */ } };

export const soundPrefs = {
  get effects() { return get("papo-sound", "1") === "1"; },
  set effects(v) { set("papo-sound", v ? "1" : "0"); },
  get music() { return get("papo-music", "1") === "1"; },
  set music(v) { set("papo-music", v ? "1" : "0"); },
  get volume() { return +get("papo-volume", "70"); },
  set volume(v) { set("papo-volume", String(v)); if (master) master.gain.value = v / 100; }
};

let ctx = null, master = null;
export function audioContext() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = soundPrefs.volume / 100;
    master.connect(ctx.destination);
  }
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  return ctx;
}

function note(freq, at, dur, vol = 0.12, type = "sine", out = master) {
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.02, dur / 4));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.05);
}

// [frequência, início, duração, volume, forma]
const FX = {
  tap:      [[520, 0, .05, .04, "triangle"]],
  nav:      [[440, 0, .07, .05], [660, .04, .08, .04]],
  open:     [[392, 0, .08, .06], [587, .05, .12, .05]],
  close:    [[587, 0, .08, .05], [392, .05, .12, .05]],
  send:     [[660, 0, .07, .07, "triangle"], [990, .05, .09, .05, "triangle"]],
  receive:  [[784, 0, .12, .12], [1047, .09, .18, .1]],
  react:    [[880, 0, .08, .08], [1319, .06, .12, .07]],
  delete:   [[300, 0, .1, .08, "square"], [180, .07, .16, .06, "square"]],
  error:    [[220, 0, .14, .09, "sawtooth"], [185, .13, .22, .08, "sawtooth"]],
  request:  [[659, 0, .12, .1], [659, .16, .12, .1], [880, .32, .22, .1]],
  success:  [[523, 0, .14, .1], [659, .09, .14, .1], [784, .18, .14, .1], [1047, .27, .3, .1]],
  mute:     [[520, 0, .09, .1, "triangle"], [330, .07, .13, .1, "triangle"]],
  unmute:   [[330, 0, .09, .1, "triangle"], [520, .07, .13, .1, "triangle"]],
  deafen:   [[440, 0, .08, .1, "triangle"], [330, .07, .08, .1, "triangle"], [220, .14, .18, .1, "triangle"]],
  undeafen: [[220, 0, .08, .1, "triangle"], [330, .07, .08, .1, "triangle"], [440, .14, .18, .1, "triangle"]],
  join:     [[392, 0, .14, .12], [523, .1, .14, .12], [784, .2, .28, .11]],
  leave:    [[784, 0, .14, .11], [523, .1, .14, .11], [330, .2, .3, .11]],
  declined: [[466, 0, .18, .12, "square"], [349, .22, .18, .1, "square"], [233, .44, .4, .1, "square"]],
  piece:    [[250, 0, .05, .14, "triangle"], [170, .02, .08, .1, "sine"]],
  capture:  [[190, 0, .06, .16, "square"], [120, .03, .1, .12, "triangle"], [300, .02, .05, .05, "sawtooth"]],
  shareOn:  [[587, 0, .1, .1], [880, .08, .1, .1], [1175, .16, .2, .08]],
  shareOff: [[1175, 0, .1, .08], [880, .08, .1, .09], [587, .16, .2, .09]]
};

export function sfx(name) {
  if (!soundPrefs.effects || !ctx || !FX[name]) return;
  FX[name].forEach(n => note(...n));
}

/* ---------- laços: toque de chamada, tom de espera e música de espera ---------- */
const hz = midi => 440 * 2 ** ((midi - 69) / 12);

const LOOPS = {
  // chamada recebida: melodia curta e animada
  ring: { every: 2.4, play(out) {
    [76, 79, 83, 88, 83, 79].forEach((m, i) => note(hz(m), i * .13, .22, .14, "triangle", out));
    [76, 83, 88].forEach((m, i) => note(hz(m), 1 + i * .13, .3, .12, "triangle", out));
  } },
  // tom de "chamando" (quando a música está desligada)
  ringback: { every: 3, play(out) {
    note(425, 0, 1, .07, "sine", out);
    note(480, 0, 1, .04, "sine", out);
  } },
  // música de espera original: quatro acordes calmos com arpejo e baixo
  wait: { every: 2.8, play(out, bar) {
    const chords = [[60, 64, 67, 71], [57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 64]];
    const c = chords[bar % chords.length];
    c.forEach(m => note(hz(m), 0, 2.9, .025, "sine", out));
    note(hz(c[0] - 12), 0, 1.3, .08, "sine", out);
    note(hz(c[2] - 12), 1.4, 1.3, .06, "sine", out);
    [0, 1, 2, 3, 2, 1, 3, 2].forEach((n, i) => note(hz(c[n] + 12), i * .35, .5, i % 4 ? .035 : .055, "triangle", out));
    if (bar % 2) [3, 2].forEach((n, i) => note(hz(c[n] + 24), 1.75 + i * .5, .6, .02, "sine", out));
  } }
};

const running = new Map();

export function startLoop(name) {
  if (running.has(name) || !ctx) return;
  if (name === "wait" ? !soundPrefs.music : !soundPrefs.effects) return;
  const out = ctx.createGain();
  out.connect(master);
  let bar = 0;
  const step = () => LOOPS[name].play(out, bar++);
  step();
  running.set(name, { out, timer: setInterval(step, LOOPS[name].every * 1000) });
}

export function stopLoop(name) {
  const l = running.get(name);
  if (!l) return;
  running.delete(name);
  clearInterval(l.timer);
  l.out.gain.setTargetAtTime(0, ctx.currentTime, .05);
  setTimeout(() => l.out.disconnect(), 400);
}

export const isLooping = name => running.has(name);

export function initSound() {
  // o navegador só libera áudio depois de um gesto da pessoa
  addEventListener("pointerdown", audioContext, true);
  addEventListener("keydown", audioContext, true);
  document.addEventListener("click", e => {
    if (e.target.closest(".tab, .nav-item, .rail-btn, .dm, .theme")) sfx("nav");
    else if (e.target.closest("[data-close]")) sfx("close");
  });
}
