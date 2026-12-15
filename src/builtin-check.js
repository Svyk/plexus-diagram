// R1-4: built-ins that another extension replaced. Read only: this never restores or changes anything. Run at the first
// report, not at load. A native function's source reads `[native code]`; a replaced one is timed against a plain loop
// and, when the extension's blob is known, the replacement's source is searched in it for a name.
export const CHECK_CALLS = 20000;

// The page's own Function.prototype.toString reads each function's source.
const nativeText = (fn) => {
  try { return /\[native code\]/.test(Function.prototype.toString.call(fn)); } catch { return false; }
};

// The cases: name, the function to read, and one timed use of it.
function cases(g) {
  const str = " plexus ";
  const arr = [5, 3, 9, 1, 7, 2, 8, 4, 6, 0];
  return [
    { name: "String.prototype.trim", fn: () => g.String?.prototype?.trim, run: (n) => { const f = g.String.prototype.trim; for (let i = 0; i < n; i += 1) f.call(str); } },
    { name: "String.prototype.trimStart", fn: () => g.String?.prototype?.trimStart, run: (n) => { const f = g.String.prototype.trimStart; for (let i = 0; i < n; i += 1) f.call(str); } },
    { name: "String.prototype.trimEnd", fn: () => g.String?.prototype?.trimEnd, run: (n) => { const f = g.String.prototype.trimEnd; for (let i = 0; i < n; i += 1) f.call(str); } },
    { name: "parseInt", fn: () => g.parseInt, run: (n) => { for (let i = 0; i < n; i += 1) g.parseInt("123", 10); } },
    { name: "parseFloat", fn: () => g.parseFloat, run: (n) => { for (let i = 0; i < n; i += 1) g.parseFloat("1.5"); } },
    { name: "Array.prototype.sort", fn: () => g.Array?.prototype?.sort, run: (n) => { const f = g.Array.prototype.sort; for (let i = 0; i < n; i += 1) f.call(arr.slice(), (a, b) => a - b); } },
    { name: "JSON.parse", fn: () => g.JSON?.parse, run: (n) => { for (let i = 0; i < n; i += 1) g.JSON.parse("{\"a\":1}"); } },
    { name: "Promise", fn: () => g.Promise, run: (n) => { for (let i = 0; i < n; i += 1) new g.Promise((r) => r()); } },
    { name: "setImmediate", fn: () => g.setImmediate, run: null },
  ];
}

// Which of the cases are replaced and how much slower each is than a plain loop of the same size.
// g: the global scope to read (injected in tests). now: a millisecond clock. findSource(snippet) -> Promise<name>.
// F1a-8: findSources(snippets) -> Promise<Map(snippet -> { key, name })> searches every replaced built-in's source in
// one pass over the blobs (each read once); when given, it answers for both findSource and findKey.
export async function checkBuiltins({ g = globalThis, now = () => globalThis.performance.now(), findSource = null, findKey = null, findSources = null } = {}) {
  const toString = g.Function?.prototype?.toString;
  // setImmediateBlob: the blob key of the extension that replaced setImmediate, "" when native, missing or not found.
  const out = { replaced: [], toStringReplaced: false, checked: 0, setImmediateBlob: "" };
  if (typeof toString !== "function") return out;
  out.toStringReplaced = !nativeText(toString);
  if (out.toStringReplaced) return out; // nothing it says can be trusted
  // The plain loop: the same number of iterations doing the cheapest work that cannot be removed.
  let sink = 0;
  const t0 = now();
  for (let i = 0; i < CHECK_CALLS; i += 1) sink += i & 7;
  const base = Math.max(0.05, now() - t0);
  if (sink < 0) out.checked = -1;
  const wanted = [];
  for (const c of cases(g)) {
    let fn;
    try { fn = c.fn(); } catch { fn = undefined; }
    if (typeof fn !== "function") continue;
    out.checked += 1;
    if (nativeText(fn)) continue;
    let ms = null;
    if (c.run) {
      try {
        const s = now();
        c.run(CHECK_CALLS);
        ms = now() - s;
      } catch { ms = null; }
    }
    if (findSources) {
      let src = "";
      try { src = String(Function.prototype.toString.call(fn)); } catch { src = ""; }
      const snippet = src.length > 120 ? src.slice(Math.floor(src.length / 3), Math.floor(src.length / 3) + 80) : src;
      const rec = { name: c.name, ms: ms == null ? null : Math.round(ms * 10) / 10, baseMs: Math.round(base * 10) / 10, slowdown: ms == null ? null : Math.round((ms / base) * 10) / 10, by: "" };
      out.replaced.push(rec);
      wanted.push({ rec, src, snippet, imm: c.name === "setImmediate" });
      continue;
    }
    let by = "";
    if (findSource) {
      try {
        const src = String(Function.prototype.toString.call(fn));
        // A slice from the middle of the body: the head is often a generic wrapper name.
        const snippet = src.length > 120 ? src.slice(Math.floor(src.length / 3), Math.floor(src.length / 3) + 80) : src;
        by = (await findSource(snippet)) || (await findSource(src)) || "";
      } catch { by = ""; }
    }
    let blob = "";
    if (findKey) {
      try {
        const src = String(Function.prototype.toString.call(fn));
        const snippet = src.length > 120 ? src.slice(Math.floor(src.length / 3), Math.floor(src.length / 3) + 80) : src;
        blob = (await findKey(snippet)) || (await findKey(src)) || "";
      } catch { blob = ""; }
    }
    if (c.name === "setImmediate") out.setImmediateBlob = blob;
    out.replaced.push({ name: c.name, ms: ms == null ? null : Math.round(ms * 10) / 10, baseMs: Math.round(base * 10) / 10, slowdown: ms == null ? null : Math.round((ms / base) * 10) / 10, by });
  }
  if (wanted.length) {
    let hits = null;
    try { hits = await findSources(wanted.flatMap((w) => [w.snippet, w.src])); } catch { hits = null; }
    for (const w of wanted) {
      const hit = hits?.get?.(w.snippet) || hits?.get?.(w.src) || null;
      w.rec.by = hit?.name || "";
      if (w.imm) out.setImmediateBlob = hit?.key || "";
    }
  }
  return out;
}
