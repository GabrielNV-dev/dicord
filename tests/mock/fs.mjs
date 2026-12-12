// Firestore em memória, só o suficiente para exercitar gameService.js
const subs = new Set();
const raw = new Map();
let clock = 1_000_000_000_000;
export const setClock = t => { clock = t; };
export const dump = () => raw;
export const reset = () => { raw.clear(); subs.clear(); };
const TS = { __ts: true };
export const serverTimestamp = () => TS;
const toData = d => JSON.parse(JSON.stringify(d, (k, v) => v === TS ? { __st: 1 } : v));
const mat = d => JSON.parse(JSON.stringify(d), function (k, v) { return v && v.__st ? { toMillis: () => clock, __ms: clock } : v; });
class Ts { constructor(ms) { this.ms = ms; } toMillis() { return this.ms; } }
const deep = x => x instanceof Ts ? new Ts(x.ms) : Array.isArray(x) ? x.map(deep)
  : x && x.__ts ? new Ts(Date.now()) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, deep(v)])) : x;
const put = (key, data) => { raw.set(key, deep(data)); };
const clone = deep;
export const doc = (_db, c, id) => ({ c, id, key: c + "/" + id, path: c + "/" + id });
export const collection = (_db, c) => ({ c });
const snapOf = key => ({ id: key.split("/")[1], ref: doc(0, ...key.split("/")), exists: () => raw.has(key), data: () => (raw.has(key) ? clone(raw.get(key)) : undefined) });
export const getDoc = async r => snapOf(r.key);
export const getDocFromServer = getDoc;
export const where = (f, op, v) => ({ f, op, v });
export const limit = n => ({ limit: n });
export const query = (c, ...cs) => ({ c: c.c, cs });
const match = (d, w) => { const v = d[w.f]; return w.op === "==" ? v === w.v : w.op === "array-contains" ? Array.isArray(v) && v.includes(w.v) : false; };
const run = q => [...raw.keys()].filter(k => k.startsWith(q.c + "/")).sort().map(snapOf)
  .filter(s => q.cs.every(c => c.limit || match(s.data(), c)));
export const getDocs = async q => ({ docs: run(q) });
export const onSnapshot = (t, fn) => {
  const s = { t, fn, last: "" };
  subs.add(s); push(s);
  return () => subs.delete(s);
};
function push(s) {
  const out = s.t.key ? snapOf(s.t.key) : { docs: run(s.t) };
  const sig = JSON.stringify(s.t.key ? out.data?.() : out.docs.map(d => [d.id, d.data()]));
  if (sig === s.last) return; s.last = sig; s.fn(out);
}
const notify = () => subs.forEach(push);
export const deleteDoc = async r => { raw.delete(r.key); notify(); };
export const runTransaction = async (_db, fn) => {
  const writes = [];
  const tx = {
    get: async r => snapOf(r.key),
    set: (r, d) => writes.push(["set", r, d]),
    update: (r, d) => writes.push(["upd", r, d]),
    delete: r => writes.push(["del", r])
  };
  const res = await fn(tx);
  for (const [k, r, d] of writes) {
    if (k === "del") raw.delete(r.key);
    else if (k === "set") put(r.key, d);
    else { if (!raw.has(r.key)) throw new Error("update de doc inexistente " + r.key); raw.set(r.key, { ...raw.get(r.key), ...deep(d) }); }
  }
  notify();
  return res;
};
