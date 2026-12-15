// Pen notes and typed notes on a clipping (poster round, C2). Pure: which saved strokes and note markers fall inside
// the clipping's rectangle. Stroke paths stay in the PDF's page space (0..INK_SPACE); the view's viewBox maps and clips
// them. No DOM, no Roam.

import { INK_SPACE } from "./pdf-annot-read.js";
import { clipRect, intersect } from "./clipping.js";

export const NOTE_TITLE_MAX = 40;
export const INK_WIDTH = 2.2;

const round = (v) => Math.round(v * 10000) / 10000;
const numbersOf = (d) => (String(d).match(/-?[0-9]*\.?[0-9]+/g) || []).map(Number);

// Does the segment a-b pass through the box? Liang-Barsky, inclusive.
function crosses(ax, ay, bx, by, box) {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;
  const edges = [[-dx, ax - box.x], [dx, box.x + box.w - ax], [-dy, ay - box.y], [dy, box.y + box.h - ay]];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
    else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return true;
}

export function strokeInside(d, box) {
  const n = numbersOf(d);
  if (n.length < 2) return false;
  if (n.length === 2) return n[0] >= box.x && n[0] <= box.x + box.w && n[1] >= box.y && n[1] <= box.y + box.h;
  for (let i = 0; i + 3 < n.length; i += 2) if (crosses(n[i], n[i + 1], n[i + 2], n[i + 3], box)) return true;
  return false;
}

// `items` are pdfAnnotationsOnPage items for the clipping's page. Strokes come back with their colour; notes with their
// position as fractions of the clipping.
export function clipAnnotations(items, frac) {
  const clip = clipRect(frac);
  const out = { strokes: [], notes: [] };
  if (!clip) return out;
  const box = { x: clip.x * INK_SPACE, y: clip.y * INK_SPACE, w: clip.w * INK_SPACE, h: clip.h * INK_SPACE };
  for (const item of items || []) {
    if (item.kind === "ink") {
      for (const d of item.paths) if (strokeInside(d, box)) out.strokes.push({ uid: item.uid, color: item.color, d });
    } else if (item.kind === "note") {
      if (!intersect({ x: item.x - 1e-9, y: item.y - 1e-9, w: 2e-9, h: 2e-9 }, clip)) continue;
      const text = String(item.text || "").replace(/\s+/g, " ").trim();
      out.notes.push({
        uid: item.uid, color: item.color, title: text.slice(0, NOTE_TITLE_MAX),
        x: round((item.x - clip.x) / clip.w), y: round((item.y - clip.y) / clip.h),
      });
    }
  }
  return out;
}

// The SVG viewBox that shows exactly the clipping's rectangle of the page.
export function clipViewBox(frac) {
  const clip = clipRect(frac);
  return clip ? [clip.x, clip.y, clip.w, clip.h].map((v) => Math.round(v * INK_SPACE * 100) / 100).join(" ") : "";
}

// The reader draws its pen 2.2 px on a page at 100% (one px per PDF point). A clipping face `faceWidth` px wide
// shows `frac` of a `pageWidth` point page, so the same pen scales with it, never thinner than 1 px.
export function inkStrokeWidth({ faceWidth, frac, pageWidth }) {
  const clip = clipRect(frac);
  const w = Number(faceWidth);
  const pw = Number(pageWidth) > 0 ? Number(pageWidth) : 612;
  if (!clip || !(w > 0)) return 1;
  return Math.max(1, Math.round((INK_WIDTH * (w / clip.w)) / pw * 100) / 100);
}
