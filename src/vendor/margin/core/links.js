import { isBlank, parseAttr, refsOnlyTokens } from "./attr.js";
import { QUOTE_ATTR, isReservedName, passTest } from "./labels.js";

export const PASS_DEPTH = 4;

// Children sorted by :block/order; blocks without a number keep their input position after the numbered ones.
export function sortedChildren(node) {
  const raw = node?.children;
  if (!Array.isArray(raw) || !raw.length) return [];
  let clean = true;
  let sorted = true;
  let numbered = false;
  let loose = false;
  let last = -Infinity;
  for (const c of raw) {
    if (!c || typeof c !== "object") { clean = false; break; }
    if (typeof c.order === "number") {
      numbered = true;
      if (c.order < last || loose) sorted = false;
      last = c.order;
    } else loose = true;
  }
  if (clean && (sorted || !numbered)) return raw;
  const list = clean ? raw : raw.filter((c) => c && typeof c === "object");
  if (!list.some((c) => typeof c.order === "number")) return list;
  const at = new Map(list.map((c, i) => [c, i]));
  return list.slice().sort((a, b) => {
    const ao = typeof a.order === "number" ? a.order : Infinity;
    const bo = typeof b.order === "number" ? b.order : Infinity;
    return ao - bo || at.get(a) - at.get(b);
  });
}

const str = (n) => (typeof n?.string === "string" ? n.string : "");

// The text of the first quote:: child of an attribute block, trimmed; null when there is none or it is blank.
export function quoteOf(attrNode) {
  for (const k of sortedChildren(attrNode)) {
    const s = str(k);
    if (s.indexOf("::") === -1) continue;
    const p = parseAttr(s);
    if (p && p.name === QUOTE_ATTR) return p.tail.trim() || null;
  }
  return null;
}

// The values of one attribute block: [{ target, valueUid, form, index }] for each block reference, in order. A refs-only
// tail gives its refs; a blank tail gives the refs of its refs-only, non-attribute children; a text tail gives none.
export function attrValues(node, p = parseAttr(str(node))) {
  const out = [];
  if (!p) return out;
  const tail = refsOnlyTokens(p.tail);
  if (tail) {
    let index = 0;
    for (const t of tail) {
      if (t.kind === "block") out.push({ target: t.value, valueUid: node.uid, form: "tail", index: index++ });
    }
    return out;
  }
  if (!isBlank(p.tail)) return out;
  for (const k of sortedChildren(node)) {
    const s = str(k);
    if (s.indexOf("::") !== -1 && parseAttr(s)) continue;
    const toks = refsOnlyTokens(s);
    if (!toks) continue;
    let index = 0;
    for (const t of toks) {
      if (t.kind === "block") out.push({ target: t.value, valueUid: k.uid, form: "child", index: index++ });
    }
  }
  return out;
}

function walk(list, pass, meta, depth, out) {
  for (const c of list) {
    const s = str(c);
    if (s.indexOf("::") === -1) continue;
    const p = parseAttr(s);
    if (!p) continue;
    if (pass(p.name)) {
      if (depth <= PASS_DEPTH) walk(sortedChildren(c), pass, true, depth + 1, out);
      continue;
    }
    if (isReservedName(p.name)) continue;
    const values = attrValues(c, p);
    if (!values.length) continue;
    const quote = values.length === 1 ? quoteOf(c) : null;
    for (const v of values) {
      out.push({ label: p.name, target: v.target, quote, attrUid: c.uid, valueUid: v.valueUid, form: v.form, index: v.index, meta });
    }
  }
}

// Every attribute link of a note, in outline order. note = { uid, string, children: [{ uid, string, order, children }] }.
// Link = { label, target, quote, attrUid, valueUid, form: "tail"|"child", index, meta }. index: the position of the
// reference among the block references of its value block. A quote:: child of the attribute block narrows the link
// only when that block holds exactly one block reference.
export function readLinks(note, { passThrough = [] } = {}) {
  const out = [];
  walk(sortedChildren(note), passTest(passThrough), false, 1, out);
  return out;
}
