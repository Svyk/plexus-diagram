// Round 9: Roam's new attribute model (attributes-data-model-new.md), derived from block strings and child nodes.
// Pure: no Roam calls, one import (text-fast, a trim that ignores the page's String.prototype). Every reader, arrow label and write plan goes through this module.

import { trim, trimStart } from "../text-fast.js";
import { clearParseMemos, memoOf } from "./parse-memo.js";
import { checkLabel as coreCheckLabel } from "../vendor/margin/core/labels.js";
const NAME_RE = /^\s*([^:\n]{1,60})::/;
const CLASS_RE = /[ \t]*(?:#\[\[\.(?:[^[\]]|\[\[[^[\]]*\]\])*\]\]|#\.[^\s#[\],]+)/g;
const TAG_Y = /#([^\s,#[\]]+)/y;
const BLOCK_Y = /\(\(([\w-]+)\)\)/y;
export const PASS_THROUGH_FIXED = "roam/meta";

// R10 Y4: advanced settings (settings.js sets them). commaRefs: a comma between refs separates values, so
// `[[a]], [[b]]` is two values (3.59.0 and the default read it as one text value). remoteProxies: the host's
// attrKids also returns the attributes under blocks elsewhere that are exactly the entity's ref.
const OPTIONS = { commaRefs: false, remoteProxies: false };

// R11: views that show attribute values (Kanban, Table) repaint when an option changes; called only on a real change.
const optionListeners = new Set();

export function onAttrOptions(fn) {
  if (typeof fn !== "function") return () => {};
  optionListeners.add(fn);
  return () => { optionListeners.delete(fn); };
}

export function setAttrOptions(next = {}) {
  const before = `${OPTIONS.commaRefs}|${OPTIONS.remoteProxies}`;
  if (next && typeof next === "object") {
    if ("commaRefs" in next) OPTIONS.commaRefs = next.commaRefs === true;
    if ("remoteProxies" in next) OPTIONS.remoteProxies = next.remoteProxies === true;
  }
  const now = attrOptions();
  if (`${now.commaRefs}|${now.remoteProxies}` !== before) {
    clearParseMemos();
    for (const fn of [...optionListeners]) {
      try { fn(now); } catch { /* a view that is gone */ }
    }
  }
  return now;
}

export function attrOptions() {
  return { commaRefs: OPTIONS.commaRefs, remoteProxies: OPTIONS.remoteProxies };
}

const stripClass = (s) => (s.indexOf("#") === -1 ? s : s.replace(CLASS_RE, ""));
const isSpace = (c) => c === 32 || c === 9 || c === 10 || c === 13;

// Index after the `]]` that closes the `[[` at i, or -1.
function wikiEnd(s, i, to) {
  let depth = 0;
  for (let j = i; j < to - 1; j++) {
    if (s.charCodeAt(j) === 91 && s.charCodeAt(j + 1) === 91) { depth++; j++; }
    else if (s.charCodeAt(j) === 93 && s.charCodeAt(j + 1) === 93) {
      depth--; j++;
      if (depth === 0) return j + 1;
    }
  }
  return -1;
}

function balanced(s) {
  if (s.indexOf("[") === -1 && s.indexOf("]") === -1) return true;
  let depth = 0;
  for (let j = 0; j < s.length - 1; j++) {
    if (s.startsWith("[[", j)) { depth++; j++; }
    else if (s.startsWith("]]", j)) { depth--; j++; if (depth < 0) return false; }
  }
  return depth === 0;
}

// { tokens, classTags } when s[from, to) holds only refs, class tags and whitespace; null otherwise.
function scanRefs(s, from, to) {
  const tokens = [];
  const classTags = [];
  const comma = OPTIONS.commaRefs;
  let i = from;
  while (i < to) {
    const c = s.charCodeAt(i);
    if (isSpace(c) || (comma && c === 44)) { i++; continue; }
    if (c === 35 && s.startsWith("#[[", i)) {
      const end = wikiEnd(s, i + 1, to);
      if (end < 0) return null;
      const inner = s.slice(i + 3, end - 2);
      if (inner.startsWith(".")) classTags.push(s.slice(i, end));
      else if (trim(inner)) tokens.push({ raw: s.slice(i, end), key: inner, type: "tag", at: i });
      else return null;
      i = end;
      continue;
    }
    if (c === 91 && s.charCodeAt(i + 1) === 91) {
      const end = wikiEnd(s, i, to);
      if (end < 0) return null;
      const inner = s.slice(i + 2, end - 2);
      if (!trim(inner)) return null;
      tokens.push({ raw: s.slice(i, end), key: inner, type: "page", at: i });
      i = end;
      continue;
    }
    if (c === 40 && s.charCodeAt(i + 1) === 40) {
      BLOCK_Y.lastIndex = i;
      const m = BLOCK_Y.exec(s);
      if (!m || i + m[0].length > to) return null;
      tokens.push({ raw: m[0], key: m[1], type: "block", at: i });
      i += m[0].length;
      continue;
    }
    if (c === 35) {
      TAG_Y.lastIndex = i;
      const m = TAG_Y.exec(s);
      if (!m || i + m[0].length > to) return null;
      if (m[1].startsWith(".")) classTags.push(m[0]);
      else tokens.push({ raw: m[0], key: m[1], type: "tag", at: i });
      i += m[0].length;
      continue;
    }
    return null;
  }
  return { tokens, classTags };
}

const nameOf = memoOf(nameOfRaw);
function nameOfRaw(raw) {
  const t = trim(stripClass(raw));
  if (!t || !balanced(t)) return null;
  if (t.startsWith("[[") && wikiEnd(t, 0, t.length) === t.length) return trim(t.slice(2, -2)) || null;
  return t;
}

// The attribute page title of a block string, or null. Class tags stripped, refs resolved one level deep.
export function attrName(s) {
  if (typeof s !== "string") return null;
  const m = NAME_RE.exec(s);
  return m ? nameOf(m[1]) : null;
}

export function parseAttr(s) {
  if (typeof s !== "string" || s.indexOf("::") === -1) return null;
  const m = NAME_RE.exec(s);
  if (!m) return null;
  const name = nameOf(m[1]);
  if (!name) return null;
  const tailAt = m[0].length;
  const tail = s.slice(tailAt);
  const scan = scanRefs(s, tailAt, s.length);
  const classTags = scan ? scan.classTags : (tail.match(CLASS_RE) || []).map((x) => trim(x));
  const base = { name, nameRaw: trim(m[1]), tailAt, classTags };
  if (scan && scan.tokens.length) return { ...base, kind: "refs", tokens: scan.tokens, text: "" };
  const text = scan ? "" : trim(stripClass(tail));
  if (!text) return { ...base, kind: "blank", tokens: [], text: "" };
  const lead = tail.length - trimStart(tail).length;
  return { ...base, kind: "text", tokens: [], text, textAt: tailAt + lead };
}

// Every ref when the text is refs-only (class tags ignored), else null.
export function refTokens(text) {
  const s = String(text ?? "");
  const r = scanRefs(s, 0, s.length);
  return r && r.tokens.length ? r.tokens : null;
}

// { title } | { uid } when the string is exactly one reference (class tags and whitespace around it allowed).
export function singleRefOf(string) {
  const s = String(string ?? "");
  if (parseAttr(s)) return null;
  const r = scanRefs(s, 0, s.length);
  if (!r || r.tokens.length !== 1) return null;
  const t = r.tokens[0];
  return t.type === "block" ? { uid: t.key } : { title: t.key };
}

export function valueKey(raw) {
  const s = trim(String(raw ?? ""));
  const m = /^#?\[\[([^\]]+)\]\]$/.exec(s) || /^#([^\s,#\[\]]+)$/.exec(s);
  return trim(m ? m[1] : s);
}

// The key a raw value compares by: the ref's title or uid when it is one ref, else valueKey.
function keyOf(raw) {
  const s = String(raw ?? "");
  const r = scanRefs(s, 0, s.length);
  return r && r.tokens.length === 1 ? r.tokens[0].key : valueKey(stripClass(s));
}

export function entityRefOf(item) {
  const t = item?.target;
  if (item?.kind === "page" && t?.kind === "page" && t.title) return t.uid ? { title: t.title, uid: t.uid } : { title: t.title };
  if (item?.kind === "block" && t?.kind === "block" && t.uid) return { uid: t.uid };
  return null;
}

export function entityKey(ref) {
  if (ref?.title) return `t:${ref.title}`;
  if (ref?.uid) return `u:${ref.uid}`;
  return null;
}

function passTest(passThrough) {
  if (typeof passThrough === "function") return (n) => n === PASS_THROUGH_FIXED || !!passThrough(n);
  const set = passThrough instanceof Set ? passThrough : new Set(Array.isArray(passThrough) ? passThrough : []);
  return (n) => n === PASS_THROUGH_FIXED || set.has(n);
}

export const isPassThrough = (name, passThrough) => passTest(passThrough)(name);

// R11: the blocks of an entity (attrKids nodes) a view watches besides the entity itself, since an entity watch sees
// only its own children's strings: every Name:: block with children, every bare Name:: (an empty one too, so its first
// value child repaints), and the same again inside a pass-through block (roam/meta::), two levels down at most.
// `max` bounds how many uids come back.
export function attrWatchUids(kids, passThrough, max = Infinity) {
  const out = [];
  const pass = passTest(passThrough);
  const walk = (list, depth) => {
    for (const k of Array.isArray(list) ? list : []) {
      if (out.length >= max) return;
      const id = k?.uid ?? k?.[":block/uid"] ?? null;
      const string = String(k?.string ?? k?.[":block/string"] ?? "");
      if (!id || string.indexOf("::") === -1) continue;
      const list2 = k?.children ?? k?.[":block/children"];
      const n = Array.isArray(list2) ? list2.length : Number(k?.kids) || 0;
      const p = parseAttr(string);
      const through = Boolean(p) && pass(p.name);
      if (n > 0 || p?.kind === "blank" || through) out.push(id);
      if (through && depth < 2 && Array.isArray(list2)) walk(list2, depth + 1);
    }
  };
  walk(kids, 1);
  return out;
}

function norm(n) {
  if (!n || typeof n !== "object") return null;
  const ch = n.children ?? n[":block/children"];
  const children = Array.isArray(ch) ? ch : null;
  return {
    uid: n.uid ?? n[":block/uid"] ?? null,
    string: String(n.string ?? n[":block/string"] ?? ""),
    order: n.order ?? n[":block/order"],
    children,
    kids: children ? children.length : (typeof n.kids === "number" ? n.kids : 0),
  };
}

function sortedNorm(list) {
  const out = [];
  let ordered = false;
  for (const raw of list || []) {
    const node = norm(raw);
    if (!node) continue;
    if (typeof node.order === "number") ordered = true;
    out.push(node);
  }
  if (ordered) {
    const idx = new Map(out.map((x, i) => [x, i]));
    out.sort((a, b) => {
      const ao = typeof a.order === "number" ? a.order : Infinity;
      const bo = typeof b.order === "number" ? b.order : Infinity;
      return ao - bo || idx.get(a) - idx.get(b);
    });
  }
  return out;
}

const hide = (o, k, v) => Object.defineProperty(o, k, { value: v, enumerable: false, writable: true, configurable: true });

function tokenValue(t, node, order, parent, kids, whole) {
  return { kind: t.type === "block" ? "block" : "page", key: t.key, raw: t.raw, uid: node.uid, at: t.at, whole, kids, src: node.string, order, parent };
}

function build(node, p, ctx, parent, via, order, depth) {
  const values = [];
  const relKids = [];
  let partial = false;
  const kidsLoaded = !!node.children;
  const subKids = p.kind !== "blank" && node.kids > 0;
  if (p.kind === "text") {
    values.push({ kind: "text", key: p.text, raw: p.text, uid: node.uid, at: p.textAt, whole: false, kids: subKids, src: node.string, order, parent });
  } else if (p.kind === "refs") {
    for (const t of p.tokens) values.push(tokenValue(t, node, order, parent, subKids, false));
  }
  if (kidsLoaded) {
    const kids = sortedNorm(node.children);
    for (let i = 0; i < kids.length; i++) {
      const child = kids[i];
      const s = child.string;
      if (s.indexOf("::") !== -1 && parseAttr(s)) { relKids.push(child); continue; }
      if (p.kind !== "blank") continue;
      const childOrder = typeof child.order === "number" ? child.order : i;
      const r = scanRefs(s, 0, s.length);
      if (r) {
        for (const t of r.tokens) values.push(tokenValue(t, child, childOrder, node.uid, child.kids > 0, r.tokens.length === 1));
        continue;
      }
      const text = trim(stripClass(s));
      if (!text) continue;
      values.push({ kind: "node", key: valueKey(text), raw: text, uid: child.uid, at: s.length - s.trimStart().length, whole: true, kids: child.kids > 0, src: s, order: childOrder, parent: node.uid });
    }
  } else if (p.kind === "blank" && node.kids > 0) partial = true;
  const rel = [];
  if (relKids.length && depth > 0) collect(relKids, node.uid, [], depth - 1, ctx, rel);
  const form = p.kind !== "blank" ? "tail" : values.length || partial ? "children" : "empty";
  const a = {
    name: p.name,
    uid: node.uid,
    nameRaw: p.nameRaw,
    form,
    tail: p.kind === "blank" ? null : p.kind,
    values,
    subKids,
    rel,
    via,
    classTags: p.classTags,
    string: node.string,
    tailAt: p.tailAt,
    parent,
    order,
    partial,
  };
  hide(a, "_node", node);
  hide(a, "_ctx", { ctx, parent, via, order, depth });
  return a;
}

function collect(list, parent, via, depth, ctx, out) {
  const kids = sortedNorm(list);
  for (let i = 0; i < kids.length; i++) {
    const node = kids[i];
    if (node.string.indexOf("::") === -1) continue;
    const p = parseAttr(node.string);
    if (!p) continue;
    const order = typeof node.order === "number" ? node.order : i;
    if (ctx.pass(p.name)) {
      if (depth > 0 && node.children) collect(node.children, node.uid, [...via, node.uid], depth - 1, ctx, out);
      continue;
    }
    out.push(build(node, p, ctx, parent, via, order, depth));
  }
}

// The assertions of an entity from its child nodes. opts: { passThrough, depth = 4, parent } (parent: the entity's
// block or page uid, used for restore ops).
export function assertionsOf(kids, opts = {}) {
  const ctx = { pass: passTest(opts.passThrough) };
  const out = [];
  collect(kids, opts.parent ?? null, [], opts.depth ?? 4, ctx, out);
  return out;
}

export function valuesFor(assertions, name) {
  const out = [];
  for (const a of assertions || []) if (a.name === name) out.push(...a.values);
  return out;
}

export function displayValue(assertion, resolve) {
  return (assertion?.values || []).map((v) => {
    if (v.kind === "page") return v.key;
    if (v.kind === "block") {
      const r = typeof resolve === "function" ? resolve(v.key) : null;
      return typeof r === "string" ? r : v.raw;
    }
    return v.raw;
  }).join(" ");
}

function hits(tokens, target) {
  if (typeof target === "string") target = { title: target };
  return tokens.some((t) => (t.type === "block" ? target?.uid != null && t.key === target.uid : target?.title != null && t.key === target.title));
}

// chain[0] is the source block, each next entry its parent ({ string } block or { title } page). null for a mention,
// else { name, source, attr, entity, proxy }. null too when the chain ends before the entity is known.
export function assertedRef(chain, target, opts = {}) {
  const pass = passTest(opts.passThrough);
  const src = chain?.[0];
  if (!src || typeof src.string !== "string") return null;
  let at = -1;
  let name = null;
  const p = parseAttr(src.string);
  if (p) {
    if (p.kind !== "refs" || pass(p.name) || !hits(p.tokens, target)) return null;
    at = 0;
    name = p.name;
  } else {
    const toks = refTokens(src.string);
    const up = chain[1];
    if (!toks || !hits(toks, target) || typeof up?.string !== "string") return null;
    const pp = parseAttr(up.string);
    if (!pp || pp.kind !== "blank" || pass(pp.name)) return null;
    at = 1;
    name = pp.name;
  }
  const maxHops = (opts.depth ?? 4) + 1;
  for (let i = at + 1, hops = 0; i < chain.length && hops < maxHops; i++, hops++) {
    const node = chain[i];
    if (!node) return null;
    if (node.title != null && typeof node.string !== "string") {
      return { name, source: src.uid ?? null, attr: chain[at].uid ?? null, entity: { title: node.title }, proxy: false };
    }
    const s = String(node.string ?? "");
    const np = s.indexOf("::") !== -1 ? parseAttr(s) : null;
    if (np) {
      if (pass(np.name)) continue;
      return null;
    }
    const ref = singleRefOf(s);
    const entity = ref || { uid: node.uid ?? null };
    return { name, source: src.uid ?? null, attr: chain[at].uid ?? null, entity, proxy: !!ref };
  }
  return null;
}

// ---- write plans ----

const firstOf = (assertions, name) => (assertions || []).find((a) => a.name === name) || null;
const tailSuffix = (a) => (a.classTags?.length ? ` ${a.classTags.join(" ")}` : "");
const head = (a) => a.string.slice(0, a.tailAt);
const setTail = (a, x) => `${head(a)} ${x}${tailSuffix(a)}`;
const strOp = (uid, before, string) => (string === before ? null : { op: "string", uid, string });
const delOp = (uid, parent, order, string) => ({ op: "delete", uid, restore: { parent: parent ?? null, order: order ?? null, string } });

function replaceAt(s, at, len, x) {
  return s.slice(0, at) + x + s.slice(at + len);
}

function removeAt(s, at, len) {
  let a = s.slice(0, at);
  let b = s.slice(at + len);
  if (OPTIONS.commaRefs) {
    // The comma that separated the value goes with it: the one after it, else the one before it.
    const after = /^\s*,/.exec(b);
    const before = /,\s*$/.exec(a);
    if (after) b = b.slice(after[0].length);
    else if (before && !b.trim()) a = a.slice(0, a.length - before[0].length);
  }
  if (!a) b = b.trimStart();
  else if (/\s$/.test(a) && /^\s/.test(b)) b = b.slice(1);
  else if (!b.trim()) a = a.trimEnd();
  return a + b;
}

// Rewrites the block that holds v: a token is replaced in place; a node value becomes x (its class tags kept).
function rewrite(v, x) {
  if (v.kind === "node") {
    const tags = (v.src.match(CLASS_RE) || []).map((t) => t.trim());
    return strOp(v.uid, v.src, tags.length ? `${x} ${tags.join(" ")}` : x);
  }
  return strOp(v.uid, v.src, replaceAt(v.src, v.at, v.raw.length, x));
}

// Set the value to raw. `all` (Kanban, sections): with several values, replace the tail or write nothing.
// Without it (lanes): change the first value, or swap when raw is a later one.
export function planSetValue({ name, assertions, raw, home = null, all = false, passThrough } = {}) {
  const x = String(raw ?? "").trim();
  if (!name || !x || isPassThrough(name, passThrough) || parseAttr(x)) return null;
  const a = firstOf(assertions, name);
  if (!a) return home ? { op: "create", parent: home, string: `${name}:: ${x}` } : null;
  if (a.partial) return null;
  const k = keyOf(x);
  const values = a.values;
  if (values.length === 1 && values[0].key === k) return null;
  if (a.form === "empty") return strOp(a.uid, a.string, setTail(a, x));
  if (a.form === "tail") {
    if (a.tail === "text") return strOp(a.uid, a.string, setTail(a, x));
    if (all && values.length > 1) return null;
    if (values.length === 1) return strOp(a.uid, a.string, replaceAt(a.string, values[0].at, values[0].raw.length, x));
    const j = values.findIndex((v) => v.key === k);
    if (j === 0) return null;
    if (j > 0) {
      const v0 = values[0];
      const vj = values[j];
      const s = replaceAt(a.string, vj.at, vj.raw.length, v0.raw);
      return strOp(a.uid, a.string, replaceAt(s, v0.at, v0.raw.length, vj.raw));
    }
    return strOp(a.uid, a.string, replaceAt(a.string, values[0].at, values[0].raw.length, x));
  }
  if (values.length === 1) return rewrite(values[0], x);
  if (all || values.some((v) => v.key === k)) return null;
  return rewrite(values[0], x);
}

// Clear the value (lane "none").
export function planClearValue({ name, assertions } = {}) {
  const a = firstOf(assertions, name);
  if (!a || a.partial) return null;
  if (a.form === "tail") {
    if (a.subKids || a.values.length !== 1) return null;
    return strOp(a.uid, a.string, `${head(a)}${tailSuffix(a)}`);
  }
  if (a.form === "children") {
    if (a.values.length !== 1) return null;
    const v = a.values[0];
    if (v.kids || !v.whole) return null;
    return delOp(v.uid, v.parent, v.order, v.src);
  }
  return null;
}

// Margin notes: whether a label can name a link attribute. The shared core's checkLabel decides (any colon, a line
// break, over 60 characters, `quote`, BT_attr*, a pass-through name, or a name that would not read back: "invalid"), so
// the board, the lift and the other margin-notes hosts give the same answer. { ok, label } or { ok: false, reason }.
export const LINK_QUOTE_ATTR = "quote";
export function checkLinkLabel(label, { passThrough } = {}) {
  return coreCheckLabel(label, { passThrough });
}

const quoteChild = (c) => {
  const p = parseAttr(String(c?.string ?? c?.[":block/string"] ?? ""));
  return Boolean(p) && p.name === LINK_QUOTE_ATTR;
};

// Margin notes unlink (`ref` given, the mirror of planAddValue): remove one reference from the first assertion of that
// name that holds it. The attribute block goes only when that was its last value and it has no children but `quote::`
// ones (children it has not loaded count as other children). A value child that has children of its own keeps them:
// only the reference leaves its string. A note block is never touched.
function planUnlink(assertions, name, ref) {
  const k = keyOf(ref);
  if (!k) return null;
  for (const a of assertions || []) {
    if (a.name !== name || a.partial) continue;
    const i = a.values.findIndex((v) => v.kind === "block" && v.key === k);
    if (i < 0) continue;
    const v = a.values[i];
    const node = a._node;
    const kids = node?.children;
    const known = Array.isArray(kids) || !(node?.kids > 0);
    const list = Array.isArray(kids) ? kids : [];
    const others = list.filter((c) => nodeUid(c) !== v.uid && !quoteChild(c));
    if (a.values.length === 1 && known && !others.length) return delOp(a.uid, a.parent, a.order, a.string);
    if (a.form === "tail") return strOp(a.uid, a.string, removeAt(a.string, v.at, v.raw.length));
    if (v.whole && !v.kids) return delOp(v.uid, v.parent, v.order, v.src);
    return strOp(v.uid, v.src, removeAt(v.src, v.at, v.raw.length));
  }
  return null;
}

// Remove one value (drag out of a bound section). key: a value key or raw ref. With `ref` instead: the margin notes
// unlink rule (planUnlink).
export function planRemoveValue({ name, assertions, key, ref } = {}) {
  if (ref != null && key == null) return planUnlink(assertions, name, ref);
  const a = firstOf(assertions, name);
  const k = keyOf(key);
  if (!a || a.partial || !k) return null;
  const i = a.values.findIndex((v) => v.key === k);
  if (i < 0) return null;
  if (a.values.length === 1) {
    if (a.form === "children" && (a.values[0].kids || a.rel.length)) return null;
    return delOp(a.uid, a.parent, a.order, a.string);
  }
  const v = a.values[i];
  if (a.form === "tail") return strOp(a.uid, a.string, removeAt(a.string, v.at, v.raw.length));
  if (v.whole) return v.kids ? null : delOp(v.uid, v.parent, v.order, v.src);
  return strOp(v.uid, v.src, removeAt(v.src, v.at, v.raw.length));
}

// Add a ref value (Write to graph). Nothing when the ref is already a value of any assertion of that name.
export function planAddValue({ name, assertions, ref, home = null, passThrough } = {}) {
  const r = String(ref ?? "").trim();
  if (!name || !r || isPassThrough(name, passThrough)) return null;
  const k = keyOf(r);
  const mine = (assertions || []).filter((a) => a.name === name);
  if (mine.some((a) => a.values.some((v) => v.key === k))) return null;
  const a = mine[0];
  if (!a) return home ? { op: "create", parent: home, string: `${name}:: ${r}` } : null;
  if (a.partial) return null;
  if (a.form === "tail" && a.tail === "text") return home ? { op: "create", parent: home, string: `${name}:: ${r}` } : null;
  if (a.form === "tail") {
    const sep = OPTIONS.commaRefs && a.values.length > 1 && a.string.slice(a.tailAt).includes(",") ? ", " : " ";
    return strOp(a.uid, a.string, `${a.string.replace(/\s+$/, "")}${sep}${r}`);
  }
  return { op: "create", parent: a.uid, string: r };
}

const nodeUid = (c) => c?.uid ?? c?.[":block/uid"] ?? null;

// The assertions after one planned op, for chaining plans on a working copy. opts.passThrough applies to new blocks
// when the list is empty.
export function applyAttrOp(assertions, op, opts = {}) {
  const list = assertions || [];
  if (!op) return list.slice();
  const out = [];
  let owned = false;
  for (const a of list) {
    const node = a._node;
    const meta = a._ctx;
    if (!node || !meta) { out.push(a); continue; }
    let next = node;
    if (op.op === "string" && op.uid === node.uid) next = { ...node, string: String(op.string ?? "") };
    else if (op.op === "delete" && op.uid === node.uid) { owned = true; continue; }
    else if (op.op === "create" && op.parent === node.uid) {
      if (node.children || node.kids === 0) {
        const kids = node.children || [];
        const top = kids.reduce((m, c) => Math.max(m, Number(c?.order ?? c?.[":block/order"] ?? -1)), -1);
        next = { ...node, children: [...kids, { uid: op.uid ?? null, string: String(op.string ?? ""), order: top + 1 }], kids: kids.length + 1 };
      } else next = { ...node, kids: node.kids + 1 };
    } else if (node.children && node.children.some((c) => nodeUid(c) === op.uid)) {
      if (op.op === "string") next = { ...node, children: node.children.map((c) => (nodeUid(c) === op.uid ? { ...norm(c), string: String(op.string ?? "") } : c)) };
      else if (op.op === "delete") {
        const children = node.children.filter((c) => nodeUid(c) !== op.uid);
        next = { ...node, children, kids: children.length };
      }
    }
    if (next === node) { out.push(a); continue; }
    owned = true;
    const p = parseAttr(next.string);
    if (!p || meta.ctx.pass(p.name)) continue;
    out.push(build(next, p, meta.ctx, meta.parent, meta.via, meta.order, meta.depth));
  }
  const homes = new Set(list.filter((a) => !a.via?.length).map((a) => a.parent));
  if (op.op === "create" && !owned && (!list.length || homes.has(op.parent) || homes.has(null))) {
    const p = parseAttr(String(op.string ?? ""));
    const ctx = list.find((a) => a._ctx)?._ctx.ctx || { pass: passTest(opts.passThrough) };
    if (p && !ctx.pass(p.name)) {
      const node = { uid: op.uid ?? null, string: String(op.string), order: undefined, children: [], kids: 0 };
      const order = list.reduce((m, a) => Math.max(m, typeof a.order === "number" ? a.order : -1), -1) + 1;
      out.push(build(node, p, ctx, op.parent ?? null, [], order, opts.depth ?? 4));
    }
  }
  return out;
}

// ---- harcs (tests and a later oracle only) ----

const arr = (x) => (Array.isArray(x) ? x : x ? [x] : []);
const uidOf = (x) => x?.[":block/uid"] ?? null;

// A :harc/_e pull (or a list of harc maps) to assertions of the same shape as assertionsOf.
export function harcAssertions(pulled) {
  const harcs = [];
  for (const x of arr(pulled)) {
    if (x && Array.isArray(x[":harc/_e"])) harcs.push(...x[":harc/_e"]);
    else if (x) harcs.push(x);
  }
  return harcs.map((h) => {
    const a = arr(h[":harc/a"])[0];
    const vsrc = arr(h[":harc/v-source"]);
    const values = arr(h[":harc/v"]).map((v, i) => {
      const src = uidOf(vsrc[i] ?? vsrc[0]);
      if (v?.[":harc/v-string"] != null) return { kind: "text", key: String(v[":harc/v-string"]), raw: String(v[":harc/v-string"]), uid: src };
      if (v?.[":node/title"] != null) return { kind: "page", key: v[":node/title"], raw: `[[${v[":node/title"]}]]`, uid: src };
      if (uidOf(v) === src) {
        const text = stripClass(String(v?.[":block/string"] ?? "")).trim();
        return { kind: "node", key: valueKey(text), raw: text, uid: src };
      }
      return { kind: "block", key: uidOf(v), raw: `((${uidOf(v)}))`, uid: src };
    });
    return {
      name: a?.[":node/title"] ?? null,
      uid: uidOf(arr(h[":harc/a-source"])[0]),
      values,
      harc: uidOf(h),
      entity: uidOf(arr(h[":harc/e"])[0]),
    };
  });
}

// R11: where a pulled tree's refs and attribute names sit (block uid + its tokens), sorted. An edit that changes only
// plain text keeps it, so a page card's page watch reads the board's links again only when a ref came or went.
// At most `cap` blocks are read.
const SIG_RE = /#?\[\[[^\]]*\]\]|#[^\s#[\],]+|\(\([\w-]+\)\)|^\s*[^:\n]{1,60}::/g;
export function refSignature(node, cap = 4000) {
  const parts = [];
  let left = cap;
  const stack = [node];
  while (stack.length && left > 0) {
    const n = stack.pop();
    if (!n || typeof n !== "object") continue;
    left -= 1;
    const string = n[":block/string"] ?? n.string;
    if (typeof string === "string" && string) {
      const hits = string.match(SIG_RE);
      if (hits) parts.push(`${n[":block/uid"] ?? n.uid ?? ""}:${hits.join("|")}`);
    }
    const kids = n[":block/children"] ?? n.children;
    if (Array.isArray(kids)) for (const k of kids) stack.push(k);
  }
  return parts.sort().join("\n");
}

// R11: whether a watched page's refs changed since its last fire (`memo`: title -> signature, updated here). With no
// earlier fire the pull before (when Roam gave one) is the baseline; with neither, it counts as a change.
export function pageRefsChanged(memo, title, after, before) {
  const sig = refSignature(after);
  const was = memo.has(title) ? memo.get(title) : (before ? refSignature(before) : undefined);
  memo.set(title, sig);
  return was !== sig;
}
