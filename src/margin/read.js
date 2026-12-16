// MN-2: the margin read. Pure: every graph read goes through `pull(pattern, uids)`, which answers an array aligned with
// `uids` (an object, null for a block that does not exist, undefined when the read failed for that entity) or null
// when the whole read failed. Attributes are parsed by the shared core only.
import { anchorId, buildMargin, parseAttr, passTest, readLinks, visibleText } from "../vendor/margin/core/index.js";
import { INK_KEY } from "../model/pdf-annot-read.js";

const ID = ":db/id";
const UID = ":block/uid";
const STR = ":block/string";
const ORDER = ":block/order";
const PROPS = ":block/props";
const TITLE = ":node/title";
const KIDS = ":block/children";
const UP = ":block/_children";
const REFS = ":block/_refs";

// A note's subtree as readLinks needs it: note -> up to four pass-through levels -> attribute -> value or quote child.
export const NOTE_DEPTH = 6;
// From a referencing block up to its note: value child -> attribute -> four pass-through levels -> note.
export const CHAIN_DEPTH = 6;
export const PREVIEW_MAX = 60;

const NODE = `${ID} ${UID} ${STR} ${ORDER}`;
function kids(depth) {
  let p = `[${NODE}]`;
  for (let i = 0; i < depth; i += 1) p = `[${NODE} {(limit :block/children nil) ${p}}]`;
  return p;
}
function chain(depth) {
  let p = `[${ID} ${UID} ${STR} ${TITLE}]`;
  for (let i = 0; i < depth; i += 1) p = `[${ID} ${UID} ${STR} ${TITLE} {:block/_children ${p}}]`;
  return p;
}
const PARENT = `{:block/_children [${ID} ${UID} ${TITLE}]}`;
// MN-14: a note's own props and its direct children's, where a lifted note keeps its ink (`plexus-ink`).
const withProps = (p) => p.replace(`[${NODE}`, `[${NODE} ${PROPS}`);

// Every pull here uses the limit form on :block/children and :block/_refs (test/children-cap.test.js).
// The anchors: their parent (the open source), their child notes with each note's subtree, and the blocks that refer
// to them with the chain of parents a note can be found in.
export const ANCHOR_PULL = `[${ID} ${UID} ${STR} ${PROPS} ${PARENT} {(limit :block/children nil) [${NODE} ${PROPS} {(limit :block/children nil) ${withProps(kids(NOTE_DEPTH - 1))}}]} {(limit :block/_refs nil) ${chain(CHAIN_DEPTH)}}]`;
// A note found through a reference: its parent and its subtree.
export const NOTE_PULL = `[${NODE} ${PROPS} ${PARENT} {(limit :block/children nil) ${withProps(kids(NOTE_DEPTH - 1))}}]`;
// Does a link target still exist.
export const EXIST_PULL = `[${ID} ${UID}]`;
// The parent of an anchor, for the watch when no read has told it yet.
export const SOURCE_PULL = `[${ID} ${UID} ${PARENT}]`;

const str = (n) => (typeof n?.[STR] === "string" ? n[STR] : "");
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// A pulled node as the core's tree: { uid, string, order, children }.
export function toTree(node) {
  if (!isObj(node) || typeof node[UID] !== "string") return null;
  const out = { uid: node[UID], string: str(node), order: Number.isFinite(node[ORDER]) ? node[ORDER] : 0, children: [] };
  for (const k of Array.isArray(node[KIDS]) ? node[KIDS] : []) {
    const t = toTree(k);
    if (t) out.children.push(t);
  }
  return out;
}

export function isHighlightProps(props) {
  if (!isObj(props)) return false;
  return ":pdf-highlight" in props || "pdf-highlight" in props;
}

// The anchors the caller gave, cleaned: [{ uid, quote }] with a trimmed quote or null, each anchor id once.
export function normAnchors(anchors) {
  const out = [];
  const seen = new Set();
  for (const a of Array.isArray(anchors) ? anchors : []) {
    const uid = typeof a === "string" ? a : a?.uid;
    if (typeof uid !== "string" || !uid) continue;
    const q = typeof a?.quote === "string" && a.quote.trim() ? a.quote.trim() : null;
    const id = anchorId(uid, q);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ uid, quote: q, id });
  }
  return out;
}

// The uid an anchor id stands for (`uid` or `uid~hash`).
export function anchorUidOf(id) {
  const s = String(id ?? "");
  const at = s.indexOf("~");
  return at < 0 ? s : s.slice(0, at);
}

function clip(text) {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  return t.length > PREVIEW_MAX ? `${t.slice(0, PREVIEW_MAX - 1)}…` : t;
}

// The words of a highlight block for a chip: a PDF highlight's stored text, else the block's visible text without
// the highlight markup (#h/colour, a leading "> ", ^^, the quote marks a web highlight wraps its words in).
export function previewOf(node, quote = null) {
  if (quote) return clip(quote);
  const props = node?.[PROPS];
  const rec = isObj(props) ? (props[":pdf-highlight"] ?? props["pdf-highlight"]) : null;
  const content = isObj(rec) ? (rec[":content"] ?? rec.content) : null;
  const stored = isObj(content) ? (content[":text"] ?? content.text) : null;
  if (typeof stored === "string" && stored.trim()) return clip(stored);
  let s = str(node).replace(/#h\/[A-Za-z]+/g, " ").replace(/^\s*>\s*/, "").replace(/\^\^/g, "");
  s = s.trim().replace(/^["“”](.*)["“”]$/s, "$1");
  return clip(visibleText(s).text);
}

// MN-14: where a note keeps handwritten ink. A pen note lifted onto a PDF holds it in its own props ("self"); a note
// lifted from a text sheet holds it in a child block ("child", src/model/lift-apply.js MN-13). page: the size of the
// PDF page under the note's highlight, which says how wide the ink's x unit is against its y unit.
const inkOfProps = (props) => {
  if (!isObj(props)) return null;
  const v = props[INK_KEY] ?? props[`:${INK_KEY}`];
  return isObj(v) ? v : null;
};
export function inkHolderOf(node, page = null) {
  if (!isObj(node) || typeof node[UID] !== "string") return null;
  if (inkOfProps(node[PROPS])) return { uid: node[UID], form: "self", props: node[PROPS], page };
  for (const k of Array.isArray(node[KIDS]) ? node[KIDS] : []) {
    if (isObj(k) && typeof k[UID] === "string" && inkOfProps(k[PROPS])) return { uid: k[UID], form: "child", props: k[PROPS], page };
  }
  return null;
}
export function pageSizeOf(node) {
  const props = node?.[PROPS];
  const rec = isObj(props) ? (props[":pdf-highlight"] ?? props["pdf-highlight"]) : null;
  const pos = isObj(rec) ? (rec[":position"] ?? rec.position) : null;
  const r = isObj(pos) ? (pos[":boundingRect"] ?? pos.boundingRect) : null;
  const w = Number(isObj(r) ? (r[":width"] ?? r.width) : NaN);
  const h = Number(isObj(r) ? (r[":height"] ?? r.height) : NaN);
  return w > 0 && h > 0 ? { w, h } : null;
}

const parentOf = (node) => (Array.isArray(node?.[UP]) && isObj(node[UP][0]) ? node[UP][0] : null);

// The note a referencing block belongs to, by the storage rules: the block is an attribute (`label:: ((a))`) or a
// refs-only value child of a bare attribute; the note is the attribute's parent, past up to four pass-through
// attribute blocks. A page is never a note. Returns the note's pulled chain node, or null.
export function noteOfRef(ref, pass) {
  let attr = ref;
  if (!parseAttr(str(ref))) {
    const up = parentOf(ref);
    const p = up && !(TITLE in up) ? parseAttr(str(up)) : null;
    if (!p || p.tail.trim()) return null;
    attr = up;
  }
  let note = parentOf(attr);
  for (let i = 0; note && i < 4; i += 1) {
    if (TITLE in note) return null;
    const p = parseAttr(str(note));
    if (!p || !pass(p.name)) break;
    note = parentOf(note);
  }
  if (!note || TITLE in note || typeof note[UID] !== "string") return null;
  // An attribute nested under an attribute block describes that relationship (Roam's attribute model): an attribute
  // block is never a note.
  if (parseAttr(str(note))) return null;
  return note;
}

const emptyResult = (list, failed) => ({
  notes: [],
  byAnchor: new Map(list.map((a) => [a.id, []])),
  anchors: new Map(list.map((a) => [a.id, { preview: a.quote ? clip(a.quote) : "" }])),
  missing: [],
  sources: [],
  labels: [],
  inks: new Map(),
  failed,
});

// One margin read. anchors: [{ uid, quote = null }] in reading order. Returns the core's buildMargin result plus
// anchors (Map anchorId -> { preview, missing? }), missing ([{ note, link }], each link also `missing: true`),
// sources ([{ uid, title, count }], the anchors' parents, most anchors first), labels (labels the links use) and
// failed (the anchor read failed: nothing is known; with partial: true, part of the read failed and the rest is
// only a part of the truth).
export function readMargin({ anchors, pull, passThrough = [] } = {}) {
  const list = normAnchors(anchors);
  if (!list.length || typeof pull !== "function") return emptyResult(list, false);
  const pass = passTest(passThrough);
  const uids = [...new Set(list.map((a) => a.uid))];
  const got = pull(ANCHOR_PULL, uids);
  if (!Array.isArray(got)) return emptyResult(list, true);
  const nodes = new Map();
  const absent = new Set();
  // A read that failed in part (one anchor unknown, the note pull lost) is not the truth: the result is marked failed
  // and partial, so the panes keep what they show until a whole read comes back.
  let partial = false;
  uids.forEach((uid, i) => {
    const n = got[i];
    if (n === null || (isObj(n) && n[UID] !== uid)) absent.add(uid);
    else if (isObj(n)) nodes.set(uid, n);
    else partial = true;
  });

  const sourceCount = new Map();
  const notes = new Map(); // uid -> { tree, parent }
  const inks = new Map(); // note uid -> { uid, form, props, page }
  const viaRef = new Map(); // note uid -> { refs: Set(ref uid), parent }
  for (const uid of uids) {
    const node = nodes.get(uid);
    if (!node) continue;
    const up = parentOf(node);
    if (up && typeof up[UID] === "string") {
      const s = sourceCount.get(up[UID]) || { uid: up[UID], title: typeof up[TITLE] === "string" ? up[TITLE] : null, count: 0 };
      s.count += 1;
      sourceCount.set(up[UID], s);
    }
    for (const k of Array.isArray(node[KIDS]) ? node[KIDS] : []) {
      // A child highlight is not a note, and neither is an attribute of the highlight block (`tags:: x`).
      if (!isObj(k) || isHighlightProps(k[PROPS]) || parseAttr(str(k))) continue;
      const tree = toTree(k);
      if (tree && !notes.has(tree.uid)) {
        notes.set(tree.uid, { tree, parent: uid });
        const ink = inkHolderOf(k, pageSizeOf(node));
        // MN14-F: a note's own ink right under a PDF highlight is also what the page layer draws on the PDF page.
        if (ink) inks.set(tree.uid, ink.form === "self" && isHighlightProps(node[PROPS]) ? { ...ink, onPdf: true } : ink);
      }
    }
    for (const r of Array.isArray(node[REFS]) ? node[REFS] : []) {
      if (!isObj(r) || typeof r[UID] !== "string") continue;
      const note = noteOfRef(r, pass);
      if (!note) continue;
      const id = note[UID];
      let entry = viaRef.get(id);
      if (!entry) {
        const np = parentOf(note);
        entry = { refs: new Set(), parent: np && typeof np[UID] === "string" ? np[UID] : null };
        viaRef.set(id, entry);
      }
      entry.refs.add(r[UID]);
    }
  }

  // Notes found through a reference and not already read as a child note: one pull for their subtrees. A note is
  // kept only when the core reads a link out of the very block that refers to the anchor.
  const need = [...viaRef.keys()].filter((id) => !notes.has(id));
  if (need.length) {
    const more = pull(NOTE_PULL, need);
    if (!Array.isArray(more)) partial = true;
    else {
      need.forEach((id, i) => {
        const n = more[i];
        if (n === undefined) { partial = true; return; }
        const tree = toTree(n);
        if (!tree || tree.uid !== id) return;
        const links = readLinks(tree, { passThrough });
        const refs = viaRef.get(id).refs;
        if (!links.some((l) => refs.has(l.valueUid) || refs.has(l.attrUid))) return;
        const np = parentOf(n);
        notes.set(id, { tree, parent: np && typeof np[UID] === "string" ? np[UID] : viaRef.get(id).parent });
        const ink = inkHolderOf(n);
        if (ink) inks.set(id, ink);
      });
    }
  }

  const input = [...notes.values()].map(({ tree, parent }) => ({ ...tree, parent }));
  const model = buildMargin({ anchors: list.map(({ uid, quote }) => ({ uid, quote })), notes: input, passThrough });

  // Targets outside the anchor list: one existence read. A deleted anchor's links are missing too.
  const known = new Set(uids);
  const outside = new Set();
  for (const n of model.notes) for (const l of n.links) if (!l.implicit && !known.has(l.target)) outside.add(l.target);
  const gone = new Set(absent);
  if (outside.size) {
    const ask = [...outside];
    const seen = pull(EXIST_PULL, ask);
    if (Array.isArray(seen)) ask.forEach((t, i) => { if (seen[i] === null || (isObj(seen[i]) && seen[i][UID] !== t)) gone.add(t); });
  }
  const missing = [];
  const labels = new Set();
  for (const n of model.notes) {
    for (const l of n.links) {
      if (l.label) labels.add(l.label);
      if (l.implicit || !gone.has(l.target)) continue;
      l.missing = true;
      missing.push({ note: n.uid, link: l });
    }
  }

  const previews = new Map();
  for (const a of list) {
    const node = nodes.get(a.uid);
    const entry = { preview: node ? previewOf(node, a.quote) : (a.quote ? clip(a.quote) : "") };
    if (absent.has(a.uid)) entry.missing = true;
    previews.set(a.id, entry);
  }
  const sources = [...sourceCount.values()].sort((a, b) => b.count - a.count);
  if (inks.size) {
    const shown = new Set(model.notes.map((n) => n.uid));
    for (const id of [...inks.keys()]) if (!shown.has(id)) inks.delete(id);
  }
  const out = { notes: model.notes, byAnchor: model.byAnchor, anchors: previews, missing, sources, labels: [...labels], inks, failed: partial };
  if (partial) out.partial = true;
  return out;
}
