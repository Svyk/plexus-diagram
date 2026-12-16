import { PASS_THROUGH_FIXED, parseAttr } from "./attr.js";

export const DEFAULT_LABEL = "about";
export const QUOTE_ATTR = "quote";
export const MAX_LABEL = 60;

// A pass-through test from a list, a Set or a function. roam/meta always passes through.
export function passTest(passThrough) {
  if (typeof passThrough === "function") return (n) => n === PASS_THROUGH_FIXED || !!passThrough(n);
  const set = passThrough instanceof Set ? passThrough : new Set(Array.isArray(passThrough) ? passThrough : []);
  return (n) => n === PASS_THROUGH_FIXED || set.has(n);
}

export const isReservedName = (name) => name === QUOTE_ATTR || name.startsWith("BT_attr");

// { ok: true, label } with the trimmed label, or { ok: false, reason }. "invalid" (beyond the contract's list): the
// label would not read back as the same attribute name (unbalanced [[ ]], a whole [[link]], only class tags).
export function checkLabel(label, { passThrough = [] } = {}) {
  if (typeof label !== "string") return { ok: false, reason: "empty" };
  const t = label.trim();
  if (!t) return { ok: false, reason: "empty" };
  if (/[\r\n]/.test(t)) return { ok: false, reason: "line-break" };
  if (t.includes(":")) return { ok: false, reason: "has-colons" };
  if (t.length > MAX_LABEL) return { ok: false, reason: "too-long" };
  if (isReservedName(t)) return { ok: false, reason: "reserved" };
  if (passTest(passThrough)(t)) return { ok: false, reason: "pass-through" };
  const back = parseAttr(`${t}:: x`);
  if (!back || back.name !== t) return { ok: false, reason: "invalid" };
  return { ok: true, label: t };
}
