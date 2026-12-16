import { PASS_THROUGH_FIXED, isBlank, parseAttr, refTokens, refsOnly } from "./attr.js";
import { DEFAULT_LABEL, QUOTE_ATTR, checkLabel, isReservedName, passTest } from "./labels.js";
import { PASS_DEPTH, attrValues, quoteOf, readLinks, sortedChildren } from "./links.js";

// Write plans for links between a note and its anchors. Every plan is pure: it reads the note tree and returns ops in
// execution order. op = { op: "create", uid, parent, order: "last"|number, string } | { op: "update", uid, string }
// | { op: "delete", uid }. newUid is the caller's uid maker (Roam's util.generateUID).

const UID_RE = /^[\w-]+$/;
const str = (n) => (typeof n?.string === "string" ? n.string : "");
const fail = (reason) => ({ ok: false, reason, ops: [] });
const none = () => ({ ok: true, ops: [] });

export function normQuote(quote) {
  if (typeof quote !== "string") return null;
  const q = quote.trim();
  return q || null;
}

// { node, parent } for uid anywhere under root (root included, parent null), or null.
export function findNode(root, uid) {
  if (!root || uid == null) return null;
  if (root.uid === uid) return { node: root, parent: null };
  const stack = [root];
  while (stack.length) {
    const n = stack.pop();
    for (const c of Array.isArray(n.children) ? n.children : []) {
      if (!c || typeof c !== "object") continue;
      if (c.uid === uid) return { node: c, parent: n };
      stack.push(c);
    }
  }
  return null;
}

const isQuoteBlock = (n) => {
  const s = str(n);
  return s.indexOf("::") !== -1 && parseAttr(s)?.name === QUOTE_ATTR;
};

// Drop s[at, at + len) and one bordering space, so the neighbours stay one gap apart.
function removeAt(s, at, len) {
  let a = s.slice(0, at);
  let b = s.slice(at + len);
  if (!a) b = b.trimStart();
  else if (/\s$/.test(a) && /^\s/.test(b)) b = b.slice(1);
  else if (!b.trim()) a = a.trimEnd();
  return a + b;
}

// The attribute block and value of a link as the tree holds it now, or null when it is gone or changed.
function locate(note, link) {
  if (!link || typeof link !== "object") return null;
  const hit = findNode(note, link.attrUid);
  if (!hit || hit.node === note) return null;
  const attr = hit.node;
  const p = parseAttr(str(attr));
  if (!p || p.name !== link.label || isReservedName(p.name) || p.name === PASS_THROUGH_FIXED) return null;
  const values = attrValues(attr, p);
  const value = values.find((v) => v.valueUid === link.valueUid && v.index === link.index && v.target === link.target);
  return value ? { attr, parent: hit.parent, p, values, value } : null;
}

// The attribute blocks a new reference with this label may join, in outline order (pass-through blocks walked like
// readLinks does): a refs-only tail, or a bare block whose non-attribute children are refs-only or blank. Blocks with
// a quote:: child are span links and never take a second reference.
function joinable(note, label, pass) {
  const out = [];
  const walk = (list, depth) => {
    for (const c of list) {
      const s = str(c);
      if (s.indexOf("::") === -1) continue;
      const p = parseAttr(s);
      if (!p) continue;
      if (pass(p.name)) {
        if (depth <= PASS_DEPTH) walk(sortedChildren(c), depth + 1);
        continue;
      }
      if (p.name !== label) continue;
      const kids = sortedChildren(c);
      if (kids.some(isQuoteBlock)) continue;
      if (refsOnly(p.tail)) {
        out.push({ node: c, p, kind: "tail" });
        continue;
      }
      if (!isBlank(p.tail)) continue;
      const ok = kids.every((k) => {
        const ks = str(k);
        if (ks.indexOf("::") !== -1 && parseAttr(ks)) return true;
        return !ks.trim() || refsOnly(ks);
      });
      if (ok) out.push({ node: c, p, kind: "children" });
    }
  };
  walk(sortedChildren(note), 1);
  return out;
}

function hasLink(links, label, target, quote) {
  return links.some((l) => l.label === label && l.target === target && (l.quote ?? null) === quote);
}

// Link note -> target under label (default "about"), optionally narrowed by quote. Already present: no ops.
export function planLink(note, { target, label = DEFAULT_LABEL, quote = null, newUid, passThrough = [] } = {}) {
  if (!note || typeof note !== "object" || note.uid == null) return fail("no-note");
  const checked = checkLabel(label ?? DEFAULT_LABEL, { passThrough });
  if (!checked.ok) return fail(checked.reason);
  const name = checked.label;
  if (typeof target !== "string" || !UID_RE.test(target)) return fail("bad-target");
  if (target === note.uid) return fail("self");
  const q = normQuote(quote);
  if (hasLink(readLinks(note, { passThrough }), name, target, q)) return none();
  const ref = `((${target}))`;
  if (q === null) {
    const spot = joinable(note, name, passTest(passThrough))[0];
    if (spot?.kind === "tail") {
      return { ok: true, ops: [{ op: "update", uid: spot.node.uid, string: `${str(spot.node).replace(/\s+$/, "")} ${ref}` }] };
    }
    if (spot) {
      if (typeof newUid !== "function") return fail("no-uid");
      return { ok: true, ops: [{ op: "create", uid: newUid(), parent: spot.node.uid, order: "last", string: ref }] };
    }
  }
  if (typeof newUid !== "function") return fail("no-uid");
  const attrUid = newUid();
  const ops = [{ op: "create", uid: attrUid, parent: note.uid, order: "last", string: `${name}:: ${ref}` }];
  if (q !== null) ops.push({ op: "create", uid: newUid(), parent: attrUid, order: "last", string: `${QUOTE_ATTR}:: ${q}` });
  return { ok: true, ops };
}

// Remove one reference. The attribute block goes with it only when that was its last value and its only other
// children are quote:: blocks. A value child that loses its last reference is deleted, or blanked when it has children.
// Refuses ("sub-content") when emptying a tail would turn a refs-only sub-content child into a new link.
export function planUnlink(note, link) {
  const at = locate(note, link);
  if (!at) return fail("not-found");
  const { attr, p, value } = at;
  const kids = sortedChildren(attr);
  if (value.form === "tail") {
    const tok = refTokens(p.tail).filter((t) => t.kind === "block")[value.index];
    const s = str(attr);
    const next = removeAt(s, p.tailAt + tok.start, tok.end - tok.start);
    const np = parseAttr(next);
    if (np && refTokens(np.tail).length) return { ok: true, ops: [{ op: "update", uid: attr.uid, string: next }] };
    const others = kids.filter((k) => !isQuoteBlock(k));
    if (!others.length) return { ok: true, ops: [{ op: "delete", uid: attr.uid }] };
    const promoted = others.some((k) => {
      const ks = str(k);
      if (ks.indexOf("::") !== -1 && parseAttr(ks)) return false;
      return refsOnly(ks) && refTokens(ks).some((t) => t.kind === "block");
    });
    if (promoted) return fail("sub-content");
    return { ok: true, ops: [{ op: "update", uid: attr.uid, string: next.replace(/\s+$/, "") }] };
  }
  const child = kids.find((k) => k.uid === value.valueUid);
  const cs = str(child);
  const tok = refTokens(cs).filter((t) => t.kind === "block")[value.index];
  const next = removeAt(cs, tok.start, tok.end - tok.start);
  if (refTokens(next).length) return { ok: true, ops: [{ op: "update", uid: child.uid, string: next }] };
  const childKids = Array.isArray(child.children) && child.children.length > 0;
  if (childKids) return { ok: true, ops: [{ op: "update", uid: child.uid, string: "" }] };
  const rest = kids.filter((k) => k !== child);
  if (rest.every(isQuoteBlock)) return { ok: true, ops: [{ op: "delete", uid: attr.uid }] };
  return { ok: true, ops: [{ op: "delete", uid: child.uid }] };
}

// Unlink plus link under the new label, in one op list; the quote is kept.
export function planRelabel(note, link, label, { newUid, passThrough = [] } = {}) {
  const checked = checkLabel(label, { passThrough });
  if (!checked.ok) return fail(checked.reason);
  const at = locate(note, link);
  if (!at) return fail("not-found");
  if (checked.label === link.label) return none();
  const quote = at.values.length === 1 ? quoteOf(at.attr) : null;
  return replace(note, link, { label: checked.label, quote, newUid, passThrough });
}

function replace(note, link, { label, quote, newUid, passThrough }) {
  if (typeof newUid !== "function") return fail("no-uid");
  const out = planUnlink(note, link);
  if (!out.ok) return out;
  const after = applyOps(note, out.ops);
  const add = planLink(after, { target: link.target, label, quote, newUid, passThrough });
  if (!add.ok) return add;
  return { ok: true, ops: [...out.ops, ...add.ops] };
}

// Set or clear the quote of a link. A block that holds only this one reference gets, changes or loses its quote::
// child in place; a reference that shares its block moves to a new span block of its own.
export function planSetQuote(note, link, quote, { newUid, passThrough = [] } = {}) {
  const at = locate(note, link);
  if (!at) return fail("not-found");
  const { attr, p, values } = at;
  const q = normQuote(quote);
  const quoteKids = sortedChildren(attr).filter(isQuoteBlock);
  const current = values.length === 1 ? quoteOf(attr) : null;
  if (q === current) return none();
  const others = readLinks(note, { passThrough }).filter((l) => !(l.attrUid === link.attrUid && l.valueUid === link.valueUid && l.index === link.index));
  if (hasLink(others, p.name, link.target, q)) return planUnlink(note, link);
  const line = `${QUOTE_ATTR}:: ${q}`;
  if (current !== null) {
    if (q === null) return { ok: true, ops: quoteKids.map((k) => ({ op: "delete", uid: k.uid })) };
    return { ok: true, ops: [{ op: "update", uid: quoteKids[0].uid, string: line }] };
  }
  const own = values.length === 1 && link.form === "tail" && refTokens(p.tail).length === 1;
  if (own) {
    if (quoteKids.length) return { ok: true, ops: [{ op: "update", uid: quoteKids[0].uid, string: line }] };
    if (typeof newUid !== "function") return fail("no-uid");
    return { ok: true, ops: [{ op: "create", uid: newUid(), parent: attr.uid, order: "last", string: line }] };
  }
  return replace(note, link, { label: p.name, quote: q, newUid, passThrough });
}

const clone = (n) => ({ ...n, children: Array.isArray(n.children) ? n.children.map(clone) : [] });

function renumber(list) {
  list.forEach((c, i) => { c.order = i; });
}

// The note tree after ops, as a new tree (the input is not changed). Children are kept sorted and renumbered 0..n-1,
// as Roam does. Throws on an op that names a block the tree does not hold.
export function applyOps(note, ops) {
  const root = clone(note);
  for (const op of ops || []) {
    if (op.op === "create") {
      const hit = findNode(root, op.parent);
      if (!hit) throw new Error(`applyOps: no parent ${op.parent}`);
      if (findNode(root, op.uid)) throw new Error(`applyOps: uid ${op.uid} exists`);
      const list = sortedChildren(hit.node);
      const node = { uid: op.uid, string: String(op.string ?? ""), children: [] };
      const at = op.order === "last" || typeof op.order !== "number" ? list.length : Math.max(0, Math.min(op.order, list.length));
      list.splice(at, 0, node);
      renumber(list);
      hit.node.children = list;
    } else if (op.op === "update") {
      const hit = findNode(root, op.uid);
      if (!hit) throw new Error(`applyOps: no block ${op.uid}`);
      hit.node.string = String(op.string ?? "");
    } else if (op.op === "delete") {
      const hit = findNode(root, op.uid);
      if (!hit || !hit.parent) throw new Error(`applyOps: cannot delete ${op.uid}`);
      const list = sortedChildren(hit.parent).filter((c) => c !== hit.node);
      renumber(list);
      hit.parent.children = list;
    } else {
      throw new Error(`applyOps: unknown op ${op?.op}`);
    }
  }
  return root;
}
