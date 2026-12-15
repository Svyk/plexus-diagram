// P1-3 (Speed Wave 7): bounded per-string memo for pure string classifiers. One Map per function, cleared when full.
// Only for functions whose result is a string, a boolean or null (never a fresh object a caller could change).
// settings.js turns it off with the parseMemo speed flag; off, every call computes as before.

const CAP = 4000;
// F1a-9: a longer string is computed each call and never kept (4,000 keys of 10 kB blocks would pin tens of MB).
export const MEMO_MAX_CHARS = 2000;
let on = true;
const maps = new Set();
export const memoStats = { hits: 0, misses: 0 };

export function setParseMemo(value) {
  const next = value !== false;
  if (next === on) return;
  on = next;
  if (!on) clearParseMemos();
}
export const parseMemoOn = () => on;
export function clearParseMemos() { for (const m of maps) m.clear(); }
// F1a-9: entries held across every memo (a test counter).
export function parseMemoEntries() { let n = 0; for (const m of maps) n += m.size; return n; }

// memoOf(fn) -> a function with fn's signature for one string argument. Anything that is not a string skips the memo.
export function memoOf(fn) {
  const map = new Map();
  maps.add(map);
  return (s, ...rest) => {
    if (!on || typeof s !== "string" || rest.length || s.length > MEMO_MAX_CHARS) return fn(s, ...rest);
    const hit = map.get(s);
    if (hit !== undefined) { memoStats.hits += 1; return hit.v; }
    memoStats.misses += 1;
    const v = fn(s);
    if (map.size >= CAP) map.clear();
    map.set(s, { v });
    return v;
  };
}
