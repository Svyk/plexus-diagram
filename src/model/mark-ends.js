// Margin notes round, unit BE: an arrow end on one highlight. A highlight painted inside a live clipping (a "mark") and
// a ^^span^^ inside a card's text are inner ends, like an image region. Pure: no DOM, no Roam.

const finite = (n) => (typeof n === "number" && Number.isFinite(n) ? n : null);

function box(r) {
  if (!r || typeof r !== "object") return null;
  const x = finite(r.x ?? r.left);
  const y = finite(r.y ?? r.top);
  const w = finite(r.w ?? r.width);
  const h = finite(r.h ?? r.height);
  if (x === null || y === null || w === null || h === null || !(w > 0) || !(h > 0)) return null;
  return { x, y, w, h };
}

function union(rects) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.w);
    maxY = Math.max(maxY, r.y + r.h);
  }
  return maxX > minX && maxY > minY ? { x: minX, y: minY, w: maxX - minX, h: maxY - minY } : null;
}

function cut(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x;
  const h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

// One box per highlight uid of a clipping's paint list (paintList: rects in fractions of the clipping face).
export function markBoxes(list) {
  const byUid = new Map();
  for (const item of list || []) {
    const uid = item?.uid;
    const r = box(item);
    if (!uid || !r) continue;
    if (!byUid.has(uid)) byUid.set(uid, []);
    byUid.get(uid).push(r);
  }
  const out = new Map();
  for (const [uid, rects] of byUid) {
    const u = union(rects);
    if (u) out.set(uid, { ...u, rects });
  }
  return out;
}

// The highlight under a point given in fractions of the face, or "". A point on two highlights takes the smaller one.
export function markAt(list, fx, fy) {
  if (!Number.isFinite(fx) || !Number.isFinite(fy)) return "";
  let best = "";
  let bestArea = Infinity;
  for (const [uid, b] of markBoxes(list)) {
    const on = b.rects.some((r) => fx >= r.x && fx <= r.x + r.w && fy >= r.y && fy <= r.y + r.h);
    if (!on) continue;
    const area = b.w * b.h;
    if (area < bestArea) { best = uid; bestArea = area; }
  }
  return best;
}

// The measure of an arrow end on a mark, in the shape endOn (view/edges.js) takes for a region: the face as the
// picture and the mark's box as fractions of it. Client rects in, world units out (divided by zoom). The part of the
// mark that shows: inside the face and inside `clipTo` (the card body). null when none of it shows, so the end falls
// back to the card edge.
export function clipMarkMeasure({ card, face, clipTo = null, marks, zoom = 1 } = {}) {
  const c = box(card);
  const f = box(face);
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  if (!c || !f) return null;
  const rects = (marks || []).map(box).filter(Boolean);
  if (!rects.length) return null;
  let seen = cut(union(rects) || f, f);
  const limit = box(clipTo);
  if (seen && limit) seen = cut(seen, limit);
  if (!seen) return null;
  return {
    region: true,
    mark: true,
    frac: { rx: (seen.x - f.x) / f.w, ry: (seen.y - f.y) / f.h, rw: seen.w / f.w, rh: seen.h / f.h },
    image: { x: (f.x - c.x) / z, y: (f.y - c.y) / z, w: f.w / z, h: f.h / z },
  };
}

// highlight uid -> [clipping card uids], from [{ cardUid, uids }] (one entry per clipping on the board).
export function markIndexOf(entries) {
  const out = new Map();
  for (const entry of entries || []) {
    const card = entry?.cardUid;
    if (!card) continue;
    for (const uid of entry.uids || []) {
      if (!uid) continue;
      if (!out.has(uid)) out.set(uid, []);
      const list = out.get(uid);
      if (!list.includes(card)) list.push(card);
    }
  }
  return out;
}

export function markIndexKey(index) {
  if (!(index instanceof Map) || !index.size) return "";
  return [...index].map(([uid, cards]) => `${uid}=${[...cards].sort().join(",")}`).sort().join(";");
}

// A derived link's key. A link into a mark keeps its inner end, so two links from one note into two marks of one
// clipping are two arrows.
export const linkKeyOf = (from, to, block) => (block ? `${from}->${to}#${block}` : `${from}->${to}`);

// The path of a derived link that ends on a mark: the curve to the card's edge, then on to the mark. `geo` is
// edgePath's result with toPoint at hit.point; `inner` is regionInnerEnd's inner ({ from, tip, angle }).
export function linkIntoMark(geo, inner) {
  if (!geo?.d || !inner?.tip) return geo;
  const t = inner.tip;
  const e = geo.end;
  const angle = Math.atan2(t.y - e.y, t.x - e.x);
  const n = (v) => Math.round(v * 100) / 100;
  return { ...geo, d: `${geo.d}L${n(t.x)} ${n(t.y)}`, end: { x: t.x, y: t.y }, endAngle: Number.isFinite(angle) ? angle : geo.endAngle };
}

// Margin notes D3: whether an arrow being made ends on a highlight, so it also writes the graph link: its toBlock is a
// mark the clipping card `spec.to` shows (markIndex: hl uid -> card uids), or it has no toBlock and the card it ends on
// is a highlight card. A spec that already says graphLink keeps its answer.
export function wantsGraphLink(spec, toItem, markIndex) {
  if (!spec || spec.graphLink !== undefined) return Boolean(spec?.graphLink);
  if (spec.toBlock) return Boolean(markIndex?.get?.(spec.toBlock)?.includes?.(spec.to));
  return toItem?.type === "card" && toItem.kind === "highlight";
}
