// Live clippings (poster round, P2). A clipping is a source pin (plexus-pin, kind pdf): a page rectangle
// shown as the typeset region of the PDF. This module is pure: rect maths, which highlights overlap a
// rectangle, the paint list, render sizes, the paragraph around a selection. No DOM, no Roam.

import { HIGHLIGHT_COLORS, highlightModel } from "./highlight.js";
import { pdfMacroUrl } from "./pdf.js";
import { parseRegion } from "./regions.js";
import { plainKeys } from "./schema.js";

export const CLIP_WIDTH = 360;
export const CLIP_HEADER = 40;
export const CLIP_BUCKET = 256;
export const CLIP_MAX_PX = 2048;
export const CLIP_MIN_FRAC = 0.02;

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : NaN);
const round = (v) => Math.round(v * 10000) / 10000;
const clamp01 = (v) => Math.min(1, Math.max(0, v));

// { x, y, w, h } in page fractions from [x, y, w, h] or an object. null when it is empty.
export function clipRect(frac) {
  const r = Array.isArray(frac) ? { x: frac[0], y: frac[1], w: frac[2], h: frac[3] } : frac;
  if (!r) return null;
  const x = num(Number(r.x));
  const y = num(Number(r.y));
  const w = num(Number(r.w));
  const h = num(Number(r.h));
  if (!(w > 0) || !(h > 0) || Number.isNaN(x) || Number.isNaN(y)) return null;
  return { x, y, w, h };
}

export const fracOf = (rect) => [round(rect.x), round(rect.y), round(rect.w), round(rect.h)];

// Who refers to a pin, at most three blocks (one is the clipping card itself): a reshape asks before it rewrites the pin.
export const PIN_REFS_PULL = "[:block/uid {(limit :block/_refs 3) [:block/uid]}]";

// The clipping a card's referenced block describes, or null. The string test first: this runs on card paints.
export function clippingOfString(string) {
  if (typeof string !== "string" || !string.includes("plexus-pin")) return null;
  const region = parseRegion(string);
  if (!region || region.kind !== "pdf" || region.supported !== true || region.error) return null;
  return { pdfUid: region.drawingUid, page: region.pg, frac: region.f.slice(), caption: region.caption || "" };
}

function scaledRect(raw) {
  const r = raw && typeof raw === "object" ? raw : null;
  if (!r) return null;
  const width = num(r.width);
  const height = num(r.height);
  const x1 = num(r.x1);
  const y1 = num(r.y1);
  const x2 = num(r.x2);
  const y2 = num(r.y2);
  if (!(width > 0) || !(height > 0) || Number.isNaN(x1 + y1 + x2 + y2)) return null;
  const x = clamp01(Math.min(x1, x2) / width);
  const y = clamp01(Math.min(y1, y2) / height);
  const w = clamp01(Math.max(x1, x2) / width) - x;
  const h = clamp01(Math.max(y1, y2) / height) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

// One Roam highlight block's page geometry: { page, rects } in page fractions, or null.
export function highlightGeometry(props) {
  const bag = props && typeof props === "object" ? props : null;
  const raw = bag?.[":pdf-highlight"] ?? bag?.["pdf-highlight"];
  if (!raw || typeof raw !== "object") return null;
  const position = plainKeys(raw)?.position;
  if (!position || typeof position !== "object") return null;
  const bound = position.boundingRect;
  const page = num(bound?.pageNumber ?? position.pageNumber);
  if (!(page >= 1)) return null;
  const list = Array.isArray(position.rects) && position.rects.length ? position.rects : [bound];
  const rects = list.map(scaledRect).filter(Boolean);
  if (!rects.length) {
    const one = scaledRect(bound);
    if (one) rects.push(one);
  }
  return rects.length ? { page, rects } : null;
}

// Every highlight under a PDF page's tree (pdfHighlightTree), in document order.
export function highlightShapes(tree) {
  const out = [];
  const walk = (nodes) => {
    for (const node of nodes || []) {
      const geo = highlightGeometry(node?.props);
      if (geo && node.uid) {
        const model = highlightModel({ string: node.string, props: node.props, children: node.children });
        const color = HIGHLIGHT_COLORS.includes(model?.color) ? model.color : "yellow";
        out.push({ uid: node.uid, page: geo.page, rects: geo.rects, color, area: model?.image === true });
      }
      walk(node?.children);
    }
  };
  walk(tree);
  return out;
}

// The highlight a text selection lies on, or "": the one covering most of the selection, at least half of it.
export function highlightOfSelection(shapes, page, selection) {
  const picked = (selection || []).filter((r) => r?.w > 0 && r?.h > 0);
  const area = picked.reduce((sum, r) => sum + r.w * r.h, 0);
  if (!(area > 0)) return "";
  let best = "";
  let most = area * 0.5;
  for (const shape of shapes || []) {
    if (shape.page !== page) continue;
    let covered = 0;
    for (const r of picked) {
      let top = 0;
      for (const rect of shape.rects) {
        const hit = intersect(r, rect);
        if (hit) top += hit.w * hit.h;
      }
      covered += Math.min(top, r.w * r.h);
    }
    if (covered >= most) { best = shape.uid; most = covered; }
  }
  return best;
}

// A highlight's stored position (Roam's `:pdf-highlight :position`) moved to cover `frac` of its page. The page size
// the highlight was made with is kept, so Roam's reader marks the same spot at any zoom. null when the rectangle is
// empty, the stored size is missing, or the highlight is on another page.
export function extentPosition(record, page, frac) {
  const clip = clipRect(frac);
  const bound = record?.position?.boundingRect;
  const width = num(bound?.width);
  const height = num(bound?.height);
  const pageNumber = num(bound?.pageNumber ?? record?.position?.pageNumber);
  if (!clip || !(width > 0) || !(height > 0) || pageNumber !== page) return null;
  const two = (v) => Math.round(v * 100) / 100;
  const rect = {
    x1: two(clamp01(clip.x) * width),
    y1: two(clamp01(clip.y) * height),
    x2: two(clamp01(clip.x + clip.w) * width),
    y2: two(clamp01(clip.y + clip.h) * height),
    width,
    height,
    pageNumber,
  };
  return { boundingRect: rect, rects: [{ ...rect }], pageNumber };
}

// "Set highlight to this extent" is offered when the card's pin is a clipping and the highlight it was made from still
// has a position on that page.
export function canSetExtent(pinString, highlightBlockProps) {
  const clip = clippingOfString(pinString);
  return Boolean(clip) && highlightGeometry(highlightBlockProps)?.page === clip.page;
}

export function intersect(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x;
  const h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

export function overlapping(shapes, page, frac) {
  const clip = clipRect(frac);
  if (!clip) return [];
  return (shapes || []).filter((s) => s.page === page && s.rects.some((r) => intersect(r, clip)));
}

// Boxes to paint over a clipping, as fractions of the clipping itself (0..1), one per highlight rect.
export function paintList(shapes, page, frac) {
  const clip = clipRect(frac);
  if (!clip) return [];
  const out = [];
  for (const shape of shapes || []) {
    if (shape.page !== page) continue;
    for (const rect of shape.rects) {
      const hit = intersect(rect, clip);
      if (!hit) continue;
      out.push({
        uid: shape.uid,
        color: shape.color,
        area: shape.area,
        x: round((hit.x - clip.x) / clip.w),
        y: round((hit.y - clip.y) / clip.h),
        w: round(hit.w / clip.w),
        h: round(hit.h / clip.h),
      });
    }
  }
  return out;
}

export function paintKey(list) {
  return (list || []).map((b) => `${b.uid}:${b.color}:${b.x},${b.y},${b.w},${b.h}`).join(";");
}

// "This board": the highlights that lie, at least in part, inside one of the board's clippings.
export function highlightsInClips(shapes, clips) {
  const byPage = new Map();
  for (const clip of clips || []) {
    const rect = clipRect(clip?.frac);
    if (!rect) continue;
    if (!byPage.has(clip.page)) byPage.set(clip.page, []);
    byPage.get(clip.page).push(rect);
  }
  const out = new Set();
  for (const shape of shapes || []) {
    const rects = byPage.get(shape.page);
    if (rects && shape.rects.some((r) => rects.some((c) => intersect(r, c)))) out.add(shape.uid);
  }
  return out;
}

// Backing width for a card drawn `cssW` screen px wide, in fixed steps so a small zoom change reuses the image.
export function renderStep(cssW, dpr = 1) {
  const want = Math.max(1, num(cssW) || 1) * Math.min(2, Math.max(1, num(dpr) || 1));
  return Math.min(CLIP_MAX_PX, Math.max(CLIP_BUCKET, Math.ceil(want / CLIP_BUCKET) * CLIP_BUCKET));
}

// Canvas size and pdf.js transform offset that draw exactly `frac` of a page `pageW` x `pageH` (scale 1)
// into a canvas `step` px wide.
export function renderPlan(pageW, pageH, frac, step) {
  const clip = clipRect(frac);
  if (!clip || !(pageW > 0) || !(pageH > 0) || !(step > 0)) return null;
  let scale = step / (clip.w * pageW);
  const tall = clip.h * pageH * scale;
  if (tall > CLIP_MAX_PX * 2) scale *= (CLIP_MAX_PX * 2) / tall;
  return {
    scale,
    w: Math.max(1, Math.round(clip.w * pageW * scale)),
    h: Math.max(1, Math.round(clip.h * pageH * scale)),
    left: clip.x * pageW * scale,
    top: clip.y * pageH * scale,
  };
}

export function clipAspect(pageSize, frac) {
  const clip = clipRect(frac);
  const w = num(pageSize?.w) > 0 ? pageSize.w : 612;
  const h = num(pageSize?.h) > 0 ? pageSize.h : 792;
  return clip ? (clip.w * w) / (clip.h * h) : 1;
}

export function clipCardSize(frac, pageSize, width = CLIP_WIDTH) {
  const h = Math.round(width / clipAspect(pageSize, frac)) + CLIP_HEADER;
  return { w: width, h: Math.min(900, Math.max(80, h)) };
}

// Move one edge ("left" | "right" | "top" | "bottom") by a page fraction. The page bounds it and so does a
// minimum size.
export function reshapeRect(frac, edge, delta) {
  const r = clipRect(frac);
  if (!r) return null;
  const d = num(delta) || 0;
  let { x, y, w, h } = r;
  if (edge === "left") {
    const nx = Math.min(x + w - CLIP_MIN_FRAC, Math.max(0, x + d));
    w += x - nx;
    x = nx;
  } else if (edge === "right") w = Math.max(CLIP_MIN_FRAC, Math.min(1 - x, w + d));
  else if (edge === "top") {
    const ny = Math.min(y + h - CLIP_MIN_FRAC, Math.max(0, y + d));
    h += y - ny;
    y = ny;
  } else if (edge === "bottom") h = Math.max(CLIP_MIN_FRAC, Math.min(1 - y, h + d));
  return [round(x), round(y), round(w), round(h)];
}

export function boundsOfRects(rects) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of rects || []) {
    if (!(r?.w > 0) || !(r?.h > 0)) continue;
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
  }
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

// Text-layer spans grouped into visual lines, per column: spans share a line when their vertical middles are
// close and the gap between them is small (a two-column page keeps its columns apart).
function linesOf(spans) {
  const list = (spans || []).filter((s) => s?.w > 0 && s?.h > 0).sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const s of list) {
    const mid = s.y + s.h / 2;
    const hit = lines.find((l) => Math.abs(l.y + l.h / 2 - mid) < Math.min(l.h, s.h) * 0.6
      && s.x - (l.x + l.w) < Math.max(l.h, s.h) * 1.2 && l.x - (s.x + s.w) < Math.max(l.h, s.h) * 1.2);
    if (!hit) { lines.push({ x: s.x, y: s.y, w: s.w, h: s.h }); continue; }
    const b = boundsOfRects([hit, s]);
    Object.assign(hit, b);
  }
  return lines.sort((a, b) => a.y - b.y);
}

const overlapX = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > Math.min(a.w, b.w) * 0.3;

export const CLIP_PAD = Object.freeze({ x: 0.012, y: 0.006 });

export function padRect(rect, pad = CLIP_PAD) {
  const x = clamp01(rect.x - pad.x);
  const y = clamp01(rect.y - pad.y);
  return [round(x), round(y), round(clamp01(rect.x + rect.w + pad.x) - x), round(clamp01(rect.y + rect.h + pad.y) - y)];
}

// The paragraph around a selection. `spans` are the page's text rects and `selection` the selected rects,
// all in page fractions. Lines of the same column are added above and below while the gap stays under
// 0.7 of a line (a paragraph break is wider) and the line height stays alike (a heading is not body text).
export function paragraphRect(spans, selection) {
  const picked = boundsOfRects(selection);
  if (!picked) return null;
  const lines = linesOf(spans);
  const seeds = lines.filter((l) => intersect(l, picked));
  if (!seeds.length) return padRect(picked);
  const taken = new Set(seeds);
  let box = boundsOfRects(seeds);
  for (const dir of [1, -1]) {
    let edge = dir > 0 ? seeds[seeds.length - 1] : seeds[0];
    for (;;) {
      const next = lines
        .filter((l) => !taken.has(l) && overlapX(l, box) && (dir > 0 ? l.y >= edge.y + edge.h * 0.5 : l.y + l.h <= edge.y + edge.h * 0.5))
        .sort((a, b) => (dir > 0 ? a.y - b.y : b.y - a.y))[0];
      if (!next) break;
      const gap = dir > 0 ? next.y - (edge.y + edge.h) : edge.y - (next.y + next.h);
      if (gap > edge.h * 0.7 || Math.abs(next.h - edge.h) > edge.h * 0.35) break;
      taken.add(next);
      box = boundsOfRects([box, next]);
      edge = next;
    }
  }
  return padRect(boundsOfRects([box, picked]));
}

// A selection made on a clipping, back to the PDF page's points (top-left origin), for the reader's writer.
export function clipSelectionBox(selection, frac, pageSize) {
  const clip = clipRect(frac);
  const box = boundsOfRects(selection);
  if (!clip || !box) return null;
  const x = clip.x + box.x * clip.w;
  const y = clip.y + box.y * clip.h;
  const pw = pageSize?.w > 0 ? pageSize.w : 612;
  const ph = pageSize?.h > 0 ? pageSize.h : 792;
  return [x * pw, y * ph, (x + box.w * clip.w) * pw, (y + box.h * clip.h) * ph];
}

// The card follows its face when the rectangle changes: the face grows by the same ratio as the rectangle.
export function reshapedCardSize(rect, face, from, to) {
  const w = rect.w + (to[2] / from[2] - 1) * face.w;
  const h = rect.h + (to[3] / from[3] - 1) * face.h;
  return { w: Math.max(80, Math.round(w)), h: Math.max(80, Math.round(h)) };
}

// The {{pdf}} block for a PDF page's url. A PDF card on the board first, then the page-ref read (a linked PDF), then
// the caller's cached list of the graph's PDF blocks: Roam makes no ref between an uploaded PDF's page and its block.
export function pdfBlockForUrl(url, { cards = [], byRefs = null, list = null } = {}) {
  if (typeof url !== "string" || !url) return "";
  for (const card of cards || []) {
    if (card?.uid && pdfMacroUrl(card.source || "") === url) return String(card.blockUid || card.uid);
  }
  let hit = "";
  try { hit = typeof byRefs === "function" ? byRefs(url) || "" : ""; } catch { hit = ""; }
  if (typeof hit === "string" && hit) return hit;
  let rows = null;
  try { rows = typeof list === "function" ? list() : null; } catch { rows = null; }
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row?.uid && (row.url === url || pdfMacroUrl(row.string || "") === url)) return String(row.uid);
  }
  return "";
}
