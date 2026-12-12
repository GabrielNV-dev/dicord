export async function resolve(spec, ctx, next) {
  if (spec.startsWith("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore")) return { url: new URL("./fs.mjs", import.meta.url).href, shortCircuit: true };
  if (spec === "./firebase.js" || spec === "../firebase.js") return { url: new URL("./fb.mjs", import.meta.url).href, shortCircuit: true };
  return next(spec, ctx);
}
