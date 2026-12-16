import { readLinks } from "./links.js";
import { normText } from "./spans.js";

// The margin model: which notes sit beside which anchors, in reading order. Pure.

function hash36(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

// The id of an anchor: the block uid alone, or uid~hash of the normalised quote for a span of that block.
export function anchorId(uid, quote) {
  const q = typeof quote === "string" ? normText(quote) : "";
  return q ? `${uid}~${hash36(q)}${q.length.toString(36)}` : String(uid);
}

// anchors: [{ uid, quote? }] in reading order. notes: [{ uid, string, children, parent? }] (parent: the uid of the block
// the note sits under). Returns { notes, byAnchor }:
// - notes: [{ uid, node, links, anchors, first }] ordered by first anchor (reading order), then uid; notes that reach
//   no anchor come last (first: null). links: readLinks output plus { anchorId, elsewhere, implicit }. A quoted link
//   lands on its span anchor, else on its block's anchor; an unquoted link on its block's anchor, else the block's first
//   span anchor; otherwise it is elsewhere (anchorId null). A note that is a child of an anchor block and has no
//   attribute link to that block gets one implicit link first (label "", form "parent").
// - byAnchor: Map anchorId -> [{ note: uid, link }] for every anchor, in note order.
export function buildMargin({ anchors = [], notes = [], passThrough = [] } = {}) {
  const ids = [];
  const index = new Map();
  const byUid = new Map();
  for (const a of Array.isArray(anchors) ? anchors : []) {
    if (!a || a.uid == null) continue;
    const id = anchorId(a.uid, a.quote);
    if (index.has(id)) continue;
    index.set(id, ids.length);
    ids.push(id);
    if (!byUid.has(a.uid)) byUid.set(a.uid, []);
    byUid.get(a.uid).push(id);
  }
  const blockAnchor = (uid) => (index.has(String(uid)) ? String(uid) : (byUid.get(uid)?.[0] ?? null));
  const out = [];
  const seen = new Set();
  for (const node of Array.isArray(notes) ? notes : []) {
    if (!node || node.uid == null || seen.has(node.uid)) continue;
    seen.add(node.uid);
    const links = [];
    const raw = readLinks(node, { passThrough });
    const parent = node.parent;
    if (parent != null && byUid.has(parent) && !raw.some((l) => l.target === parent)) {
      links.push({ label: "", target: parent, quote: null, attrUid: null, valueUid: null, form: "parent", index: 0, meta: false, anchorId: blockAnchor(parent), elsewhere: false, implicit: true });
    }
    for (const l of raw) {
      let id = null;
      if (l.quote != null) {
        const span = anchorId(l.target, l.quote);
        id = index.has(span) ? span : (index.has(l.target) ? l.target : null);
      } else {
        id = blockAnchor(l.target);
      }
      links.push({ ...l, anchorId: id, elsewhere: id === null, implicit: false });
    }
    const mine = [...new Set(links.filter((l) => l.anchorId !== null).map((l) => l.anchorId))].sort((a, b) => index.get(a) - index.get(b));
    out.push({ uid: node.uid, node, links, anchors: mine, first: mine.length ? index.get(mine[0]) : null });
  }
  out.sort((a, b) => {
    const fa = a.first ?? Infinity;
    const fb = b.first ?? Infinity;
    if (fa !== fb) return fa - fb;
    return a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0;
  });
  const byAnchor = new Map(ids.map((id) => [id, []]));
  for (const n of out) for (const link of n.links) if (link.anchorId !== null) byAnchor.get(link.anchorId).push({ note: n.uid, link });
  return { notes: out, byAnchor };
}
