// Fotos e áudios vão dentro do próprio documento do Firestore (não exige Firebase Storage).
// Um documento aceita no máximo 1 MiB, por isso a compressão e os limites.
export const MAX_MEDIA = 700000;   // caracteres do data URL (igual ao das regras)
export const MAX_AUDIO_S = 90;

function loadImage(file) {
  return new Promise((ok, fail) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); ok(img); };
    img.onerror = () => { URL.revokeObjectURL(url); fail(new Error("imagem inválida")); };
    img.src = url;
  });
}

function draw(img, w, h, quality, sx = 0, sy = 0, sw = img.width, sh = img.height) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, w, h);
  g.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
  return c.toDataURL("image/jpeg", quality);
}

export async function compressImage(file) {
  const img = await loadImage(file);
  for (const [max, q] of [[1280, .82], [1080, .75], [900, .7], [700, .6]]) {
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const out = draw(img, Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k)), q);
    if (out.length <= MAX_MEDIA) return out;
  }
  throw new Error("imagem grande demais");
}

export async function squarePhoto(file) {
  const img = await loadImage(file), side = Math.min(img.width, img.height);
  return draw(img, 160, 160, .8, (img.width - side) / 2, (img.height - side) / 2, side, side);
}

const toDataURL = blob => new Promise((ok, fail) => {
  const r = new FileReader();
  r.onload = () => ok(r.result);
  r.onerror = () => fail(r.error);
  r.readAsDataURL(blob);
});

// devolve { stop(): Promise<{audio, dur}>, cancel() }
export async function record() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  let rec;
  try { rec = new MediaRecorder(stream, { audioBitsPerSecond: 32000 }); }
  catch (e) { stream.getTracks().forEach(t => t.stop()); throw e; }
  const chunks = [], started = Date.now();
  rec.ondataavailable = e => chunks.push(e.data);
  rec.start();
  const release = () => stream.getTracks().forEach(t => t.stop());
  return {
    stop: () => new Promise((ok, fail) => {
      rec.onstop = async () => {
        release();
        try {
          const audio = await toDataURL(new Blob(chunks, { type: rec.mimeType }));
          ok({ audio, dur: Math.max(1, Math.round((Date.now() - started) / 1000)) });
        } catch (e) { fail(e); }
      };
      rec.stop();
    }),
    cancel: () => { rec.onstop = null; if (rec.state !== "inactive") rec.stop(); release(); }
  };
}

/* ---------- foto de perfil (com GIF animado) ---------- */
// Devolve { photo, gif }. photo = quadrado 160x160 JPEG (1º quadro do GIF), vai no documento do
// usuário e aparece nas listas. gif = GIF original (só se couber), vai em users/{uid}/media/avatar
// e aparece animado no cartão e na janela de perfil.
export async function avatarUpload(file) {
  const photo = await squarePhoto(file);
  if (file.type !== "image/gif") return { photo, gif: "" };
  const gif = await new Promise((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(r.result);
    r.onerror = () => fail(r.error);
    r.readAsDataURL(file);
  });
  if (gif.length > MAX_GIF) throw new Error("gif-grande");
  return { photo, gif };
}

/* ---------- banner do perfil ---------- */
export const MAX_GIF = 700000;   // caracteres do data URL (igual ao das regras): ~500 KB de arquivo

// GIF mantém a animação (não passa pelo canvas); outras imagens viram faixa 3:1 comprimida.
export async function bannerImage(file) {
  if (file.type === "image/gif") {
    const url = await new Promise((ok, fail) => {
      const r = new FileReader();
      r.onload = () => ok(r.result);
      r.onerror = () => fail(r.error);
      r.readAsDataURL(file);
    });
    if (url.length > MAX_GIF) throw new Error("gif-grande");
    return url;
  }
  const img = await loadImage(file);
  const w = 720, h = 240, ratio = w / h;
  let sw = img.width, sh = img.width / ratio;
  if (sh > img.height) { sh = img.height; sw = sh * ratio; }
  return draw(img, w, h, .8, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh);
}
