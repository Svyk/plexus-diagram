// Poster P4: lift a photo back, the planning half. Pure: no DOM, no Roam calls. The lift core (./lift/) gives pen
// strokes (sheet mm) and highlighter rectangles (sheet fractions), and with P6 a list of marks (notes, arrows,
// highlights, underlines, sidebars, drawings). The sheet record says where the paper sat: a board sheet's `rect` is
// the world rectangle the whole paper covered, a PDF sheet's `box` is where the page image sat on the paper (mm).
// This module turns a lift result into what Apply writes: ink items, highlight blocks on the PDF, note cards, board
// connections, pen notes. Fingerprints ({ k, b }: a mark class and its box in sheet mm, rounded to 0.5) let a second
// photo of the same paper add only new marks.

import { PALETTE } from "./schema.js";
import {
  ANNOT_COLORS, INK_KEY, INK_POINTS_MAX, NOTE_KEY, annotColor, cleanStrokes, hashProps, highlightProps, highlightString, inkPaths,
  notesAnchorPlan, simplifyStroke as simplifyPageStroke, strokesBox, validHighlightProps,
} from "./pdf-annotate.js";
import { INK_MAX_CHARS, INK_MAX_PATHS, INK_MAX_POINTS, INK_MAX_WIDTH, INK_PAD, normalizeInkItem, simplifyStroke } from "./ink.js";

export const LIFT_CAP = 4000;
export const FINGERPRINT_IOU = 0.6;
// Writes one Apply may make (Roam's undo holds 50 changes; the record and the kept photo need two of them).
export const LIFT_WRITE_CAP = 40;
// A note card made with nothing typed gets one empty line per handwriting row, at most this many.
export const NOTE_LINES_MAX = 30;
// The text of a planned note: what was typed, or one empty line per handwriting row.
export const noteString = (n) => (n?.text ? String(n.text) : "\n".repeat(Math.max(0, (Number(n?.lines) || 1) - 1)));
export const CLIP_OVERLAP = 0.5;
// Marks closer than this (mm) on the paper go into one ink item or one pen note.
export const CLUSTER_MM = 8;
export const BAND_LAYER = "band";
export const RAW_LAYER = "raw";
export const INK_LAYER = "ink";
export const NOTE_LAYER = "note";
export const EDGE_LAYER = "edge";
export const MARK_CODES = Object.freeze({ pen: "p", drawing: "d", note: "n", arrow: "a", highlight: "h", underline: "u", sidebar: "s", other: "o" });

const finite = (n) => typeof n === "number" && Number.isFinite(n);
const half = (n) => Math.round(n * 2) / 2;
const r1 = (n) => Math.round(n * 10) / 10;
const r5 = (n) => Math.round(n * 100000) / 100000;
const clamp01 = (n) => Math.min(1, Math.max(0, n));

export const couldNotLineUp = (reason) => reason === "could-not-line-up" || reason === "could not line up";

// Whether the dialog warns that the photo did not line up. The core says "not-lined-up" when its residual is over the
// limit, but on a sparse sheet (a few small cards on white) thin rules and small type blur, so a lined-up photo runs
// over too. There, a photo whose four finder marks and code were all read, with no print lifted as ink (not suspect),
// is held by the marks themselves: no warning.
export function shouldWarnLineUp(res) {
  if (res?.reason !== "not-lined-up") return false;
  return !(res.sparse === true && res.marked === true && res.codeOk === true && res.suspect !== true && Number(res.markScore) >= 1);
}

// ---- fingerprints ----

export const fingerprintOf = (kind, box) => ({ k: MARK_CODES[kind] || String(kind || "?"), b: box.map(half) });

// Intersection over union of two [x, y, w, h] boxes; a box under 0.5 a side is padded to 0.5.
export function boxIou(a, b) {
  const pad = (v) => [v[0], v[1], Math.max(0.5, v[2]), Math.max(0.5, v[3])];
  const A = pad(a);
  const B = pad(b);
  const w = Math.min(A[0] + A[2], B[0] + B[2]) - Math.max(A[0], B[0]);
  const h = Math.min(A[1] + A[3], B[1] + B[3]) - Math.max(A[1], B[1]);
  if (w <= 0 || h <= 0) return 0;
  const inter = w * h;
  return inter / (A[2] * A[3] + B[2] * B[3] - inter);
}

// Stored fingerprints, cleaned: { k, b } (and `uid` when the entry names the block it became). Malformed ones go.
export function cleanFingerprints(list) {
  const out = [];
  for (const f of Array.isArray(list) ? list : []) {
    if (typeof f?.k !== "string" || !Array.isArray(f.b) || f.b.length !== 4 || !f.b.every(finite)) continue;
    out.push({ k: f.k, b: f.b.map(half), ...(typeof f.uid === "string" && f.uid ? { uid: f.uid } : {}) });
  }
  return out;
}

// Two boxes whose every edge lies within this (mm) are the same mark: a thin underline or side bar found again 0.1 mm
// off rounds to the next half millimetre and then shares no area at all.
export const FINGERPRINT_NEAR_MM = 1;
const nearBox = (a, b) => Math.abs(a[0] - b[0]) <= FINGERPRINT_NEAR_MM && Math.abs(a[1] - b[1]) <= FINGERPRINT_NEAR_MM
  && Math.abs(a[0] + a[2] - b[0] - b[2]) <= FINGERPRINT_NEAR_MM && Math.abs(a[1] + a[3] - b[1] - b[3]) <= FINGERPRINT_NEAR_MM;
// F2-4: a speck (both sides at most this, mm) inside a lifted mark's box is what the redrawn ink did not quite cover
// on a new photo of the sheet, not a new mark, whatever kind it reads as.
export const RESIDUE_MM = 3;
const insideBox = (inner, outer, pad) => inner[0] >= outer[0] - pad && inner[1] >= outer[1] - pad
  && inner[0] + inner[2] <= outer[0] + outer[2] + pad && inner[1] + inner[3] <= outer[1] + outer[3] + pad;
const residueOf = (existing, fp) => fp.b[2] <= RESIDUE_MM && fp.b[3] <= RESIDUE_MM && existing.some((e) => insideBox(fp.b, e.b, FINGERPRINT_NEAR_MM));
export const isLifted = (existing, fp) => existing.some((e) => e.k === fp.k && (nearBox(e.b, fp.b) || boxIou(e.b, fp.b) >= FINGERPRINT_IOU)) || residueOf(existing, fp);

// The fingerprints still standing for one sheet: every board item or edge whose `plexus.lift.sheet` is the record
// (its own fp or fps), and every `lifted` entry of the record whose block still exists. Undo or delete makes a mark
// liftable again.
export function standingFingerprints({ items = [], lifted = [], exists = () => true } = {}) {
  const out = [];
  for (const lift of items) {
    for (const f of Array.isArray(lift?.fp) ? lift.fp : lift?.fp ? [lift.fp] : []) out.push(f);
  }
  for (const f of cleanFingerprints(lifted)) if (f.uid && exists(f.uid)) out.push(f);
  return cleanFingerprints(out);
}

// The record's `lifted` after an Apply: what was there and still exists, plus the entries whose blocks landed,
// newest last, at most LIFT_CAP.
export function nextLifted(before, landed, exists = () => true) {
  const kept = cleanFingerprints(before).filter((f) => f.uid && exists(f.uid));
  return [...kept, ...cleanFingerprints(landed).filter((f) => f.uid)].slice(-LIFT_CAP);
}

// ---- the dialog's knobs ----

// The core's separation options for a Strength slider 0..100 (50 = the core's defaults). More picks up fainter ink.
export function separateOptionsFor(strength) {
  const v = Number(strength);
  const s = Math.min(100, Math.max(0, Number.isFinite(v) ? v : 50)) / 50 - 1;
  const lerp = (mid, lo, hi) => (s >= 0 ? mid + (lo - mid) * s : mid + (hi - mid) * -s);
  return {
    margin: Math.round(lerp(45, 25, 65)),
    strong: Math.round(lerp(90, 60, 120)),
    hlChroma: Math.round(lerp(0.15, 0.08, 0.22) * 1000) / 1000,
  };
}

// Which toggle a mark kind answers to.
// Heavy filled shapes and stamps the core reports as `result.other` answer to "other"; a drawing is pen ink.
export const toggleOf = (kind) => (kind === "highlight" ? "highlighter" : "pen");

// The regions of result.other, as marks: { id, kind: "other", color, box (sheet fractions) }. Only when the "other"
// toggle is on (it is off by default).
export function otherMarks(result, toggles = {}) {
  if (toggles.other !== true) return [];
  const out = [];
  (Array.isArray(result?.other) ? result.other : []).forEach((r, i) => {
    const b = r?.box;
    if (fracBoxOk(b) && b.w > 0 && b.h > 0) out.push({ id: `o${i + 1}`, kind: "other", color: typeof r.color === "string" ? r.color : "", box: { x: b.x, y: b.y, w: b.w, h: b.h } });
  });
  return out;
}

// ---- marks ----

const fracBoxOk = (b) => b && [b.x, b.y, b.w, b.h].every(finite);

function strokeFracBox(stroke, sheet) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of stroke?.points || []) {
    if (!finite(p?.x) || !finite(p?.y)) continue;
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  if (!Number.isFinite(x0)) return null;
  return { x: x0 / sheet.w, y: y0 / sheet.h, w: (x1 - x0) / sheet.w, h: (y1 - y0) / sheet.h };
}

const MARK_KINDS = new Set(["highlight", "underline", "sidebar", "note", "arrow", "drawing"]);

// The marks of a lift result. With the core's `marks` (P6) those, as they are; without them (or empty) every pen
// stroke is a mark of its own ("pen": plain ink) and every highlighter rectangle a highlight.
export function marksOf(result) {
  const sheet = result?.sheet;
  if (!sheet || !(sheet.w > 0) || !(sheet.h > 0)) return [];
  const listed = Array.isArray(result.marks) ? result.marks.filter((m) => m && typeof m.id === "string" && MARK_KINDS.has(m.kind) && fracBoxOk(m.box)) : [];
  if (listed.length) {
    return listed.map((m) => ({
      ...m,
      strokes: Array.isArray(m.strokes) ? m.strokes.filter(Number.isInteger) : [],
      highlights: Array.isArray(m.highlights) ? m.highlights.filter(Number.isInteger) : [],
      lines: Array.isArray(m.lines) ? m.lines.filter(fracBoxOk) : [],
    }));
  }
  const out = [];
  (result.strokes || []).forEach((s, i) => {
    const box = strokeFracBox(s, sheet);
    if (box) out.push({ id: `p${i + 1}`, kind: "pen", color: s.color || "", box, strokes: [i], highlights: [], lines: [], tail: null, head: null, from: null, to: null, anchor: null, score: 1 });
  });
  (result.highlights || []).forEach((h, i) => {
    if (fracBoxOk(h)) out.push({ id: `h${i + 1}`, kind: "highlight", color: h.color || "yellow", box: { x: h.x, y: h.y, w: h.w, h: h.h }, strokes: [], highlights: [i], lines: [], tail: null, head: null, from: null, to: null, anchor: null, score: 1 });
  });
  return out;
}

export const noteMarks = (result) => marksOf(result).filter((m) => m.kind === "note");

const mmBox = (b, sheet) => [b.x * sheet.w, b.y * sheet.h, b.w * sheet.w, b.h * sheet.h];
const markFingerprint = (m, sheet) => fingerprintOf(m.kind, mmBox(m.box, sheet));

// The marks already lifted from this sheet (by fingerprint): their ids.
export function alreadyLifted(result, existing) {
  const sheet = result?.sheet;
  const known = cleanFingerprints(existing);
  return marksOf(result).filter((m) => isLifted(known, markFingerprint(m, sheet))).map((m) => m.id);
}

// ---- colours ----

const PALETTE_HUE = { red: 0, orange: 25, yellow: 48, green: 142, teal: 174, blue: 217, indigo: 239, purple: 271, pink: 330 };
const ANNOT_HUE = { red: 0, yellow: 48, green: 142, blue: 217, purple: 271 };

function hsl(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? "").trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  const d = mx - mn;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h;
  if (mx === r) h = ((g - b) / d) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s, l };
}

function nearestHue(h, table) {
  let best = "";
  let bestD = Infinity;
  for (const [name, hue] of Object.entries(table)) {
    const d0 = Math.abs(h - hue);
    const d = Math.min(d0, 360 - d0);
    if (d < bestD) { bestD = d; best = name; }
  }
  return best;
}

// A pen colour read from the photo (#rrggbb) as a board ink colour: dull or dark ink is "" (the board's text colour,
// right in light and dark), coloured ink the nearest palette name.
export function boardInkColor(hex) {
  const c = hsl(hex);
  if (!c || c.s < 0.25 || c.l < 0.15) return "";
  return nearestHue(c.h, PALETTE_HUE);
}

// A highlighter or pen colour as one of the five colours Roam's PDF reader writes.
export function annotColorOf(color) {
  if (ANNOT_COLORS.includes(color)) return color;
  if (color === "pink" || color === "orange") return color === "pink" ? "red" : "yellow";
  if (PALETTE.includes(color)) return annotColor(nearestHue(PALETTE_HUE[color] ?? 48, ANNOT_HUE));
  const c = hsl(color);
  if (!c || c.s < 0.25 || c.l < 0.15) return "blue";
  return nearestHue(c.h, ANNOT_HUE);
}

// ---- geometry ----

// A sheet point (mm) on the board: the record's rect is the whole paper in world units.
export const sheetToWorld = (rect, sheet, x, y) => ({ x: rect.x + (x / sheet.w) * rect.w, y: rect.y + (y / sheet.h) * rect.h });

// A sheet point (mm) on a PDF sheet's page, as page fractions: `box` is where the page image sat (mm).
export const sheetToPage = (box, x, y) => ({ x: (x - box.x) / box.w, y: (y - box.y) / box.h });

const worldRectOfMm = (rect, sheet, b) => {
  const a = sheetToWorld(rect, sheet, b[0], b[1]);
  const c = sheetToWorld(rect, sheet, b[0] + b[2], b[1] + b[3]);
  return { x: a.x, y: a.y, w: c.x - a.x, h: c.y - a.y };
};

function insideFraction(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  const area = Math.max(1e-9, a.w * a.h);
  return w > 0 && h > 0 ? (w * h) / area : 0;
}

// The clipping whose printed page face holds at least half of a world box; the last one (on top) wins a tie. A
// clipping with no face (folded, or one whose face could not be placed) never takes a highlight: its marks stay ink.
// Neither does a turned, cropped or flipped picture of one: it no longer shows the page the way its spec says.
export const clipTransformed = (c) => Boolean(c?.crop) || (Number(c?.angle) && Math.abs(Number(c.angle)) > 1e-6) || Boolean(c?.flip)
  || (Array.isArray(c?.scale) && c.scale.some((k) => Number(k) < 0));
export function clipFor(clips, box) {
  let best = null;
  let bestF = 0;
  for (const c of clips || []) {
    if (!c?.face || !(c.face.w > 0) || !(c.face.h > 0) || clipTransformed(c)) continue;
    const f = insideFraction(box, c.face);
    if (f >= CLIP_OVERLAP && f >= bestF) { best = c; bestF = f; }
  }
  return best;
}

// A world box on a clipping's face as page fractions { x1, y1, x2, y2 } (the face shows `spec.frac` of the page).
export function pageBoxOnClip(clip, box) {
  const [fx, fy, fw, fh] = clip.spec.frac;
  const u = (x) => clamp01(fx + ((x - clip.face.x) / clip.face.w) * fw);
  const v = (y) => clamp01(fy + ((y - clip.face.y) / clip.face.h) * fh);
  const out = { x1: r5(u(box.x)), y1: r5(v(box.y)), x2: r5(u(box.x + box.w)), y2: r5(v(box.y + box.h)) };
  return out.x2 > out.x1 && out.y2 > out.y1 ? out : null;
}

// The card under a world point (sections are not cards); the smallest one wins.
function cardAt(cards, p, pad = 0) {
  let best = null;
  for (const c of cards || []) {
    const r = c.rect;
    if (!r || p.x < r.x - pad || p.x > r.x + r.w + pad || p.y < r.y - pad || p.y > r.y + r.h + pad) continue;
    if (!best || r.w * r.h < best.rect.w * best.rect.h) best = c;
  }
  return best;
}

// The card that holds at least half of a world box (ink over a card groups per card).
function cardHolding(cards, box) {
  let best = null;
  let bestF = 0;
  for (const c of cards || []) {
    if (!c.rect) continue;
    const f = insideFraction(box, c.rect);
    if (f >= CLIP_OVERLAP && (f > bestF || (f === bestF && best && c.rect.w * c.rect.h < best.rect.w * best.rect.h))) { best = c; bestF = f; }
  }
  return best;
}

// Union-find over boxes: boxes closer than `gap` share a cluster. Returns a cluster index per box.
function clusters(boxes, gap) {
  const parent = boxes.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i];
      const b = boxes[j];
      const dx = Math.max(0, Math.max(a[0], b[0]) - Math.min(a[0] + a[2], b[0] + b[2]));
      const dy = Math.max(0, Math.max(a[1], b[1]) - Math.min(a[1] + a[3], b[1] + b[3]));
      if (dx <= gap && dy <= gap) parent[find(i)] = find(j);
    }
  }
  return boxes.map((_, i) => find(i));
}

// ---- ink items ----

// A band's height class: bands within about a quarter of each other's height share an ink item (one item, one width).
const heightClass = (w) => Math.round(Math.log(Math.max(0.5, w)) / Math.log(1.25));

// An upper bound of the characters one stroke takes in a stored ink item (normalizeInkItem: simplified, at most
// INK_MAX_POINTS points of "x y p", each number at most 7 characters).
const strokeChars = (points) => Math.min(INK_MAX_POINTS, simplifyStroke(points, 0.35).length) * 20 + 1;

// The ink item for lifted strokes (world units). A pen's width cap would flatten a highlighter band or an Other region,
// whose stroke width is its box height: a wider stroke is stored scaled down, and the item keeps its world size (the
// card scales its ink into its box).
export function liftInkItem(strokes, { color = "", width } = {}) {
  const w = Number(width);
  if (!(w > INK_MAX_WIDTH)) return normalizeInkItem(strokes, { color, width });
  const s = INK_MAX_WIDTH / w;
  const scaled = (strokes || []).map((st) => ({ points: (st?.points || []).map((p) => ({ x: p.x * s, y: p.y * s, p: p.p })) }));
  const made = normalizeInkItem(scaled, { color, width: INK_MAX_WIDTH, pad: INK_PAD * s, tolerance: 0.35 * s });
  if (!made) return null;
  const r = made.rect;
  return { rect: { x: r.x / s, y: r.y / s, w: r.w / s, h: r.h / s }, ink: made.ink };
}

// ---- the board plan ----

// planBoardLift({ record, result, toggles, texts, clips, cards, existing, cap }):
//   record: { uid, id, rect, w, h } (a board sheet). result: liftPhoto's result. toggles: { pen, highlighter, other }.
//   texts: Map(note mark id -> typed text). clips: [{ uid, rect, face, spec: { pdfUid, page, frac } }] the clippings
//   (face: where their page image sits in world units, as printed). cards: [{ uid, rect }] every card (not sections).
//   existing: fingerprints already standing for this sheet.
// Returns { ink: [{ key, layer, color, width, strokes: [{ points: [{ x, y, p }] }] (world), fps }],
//   highlights: [{ markId, clipUid, pdfUid, page, rects: [{ x1, y1, x2, y2 }], colour, fp, notes: [{ markId, text, fp }] }],
//   notes: [{ key, markId, text, rect, fp }], edges: [{ from, to, fp }] (from/to: { uid } a card, or { key } a new note),
//   already: [mark ids], later: [mark ids left for the next Apply], writes }.
export function planBoardLift({ record, result, toggles = {}, texts = new Map(), clips = [], cards = [], existing = [], cap = LIFT_WRITE_CAP } = {}) {
  const plan = { ink: [], highlights: [], notes: [], edges: [], already: [], later: [], writes: 0 };
  const sheet = result?.sheet;
  const rect = record?.rect;
  if (!sheet || !rect || !(rect.w > 0) || !(rect.h > 0) || !(sheet.w > 0) || !(sheet.h > 0)) return plan;
  const known = cleanFingerprints(existing);
  const strokes = result.strokes || [];
  const hls = result.highlights || [];
  const k = rect.w / sheet.w;
  const on = (kind) => toggles[toggleOf(kind)] !== false;
  const marks = marksOf(result).filter((m) => on(m.kind));
  const inkMarks = [];
  const byId = new Map();
  const worldOf = (m) => worldRectOfMm(rect, sheet, mmBox(m.box, sheet));
  const fpOf = (m) => markFingerprint(m, sheet);
  const fresh = (m) => {
    if (isLifted(known, fpOf(m))) { plan.already.push(m.id); return false; }
    return true;
  };
  const strokesOf = (m) => m.strokes.map((i) => strokes[i]).filter((s) => s?.points?.length);
  const inkOf = (m, layer) => {
    const list = strokesOf(m);
    if (list.length) inkMarks.push({ mark: m, layer, strokes: list });
  };

  // Highlights first: notes anchor to them and arrows may end on their clipping.
  for (const m of marks) {
    if (!["highlight", "underline", "sidebar"].includes(m.kind) || !fresh(m)) continue;
    const mm = m.kind === "highlight"
      ? m.highlights.map((i) => hls[i]).filter(fracBoxOk).map((h) => ({ box: mmBox(h, sheet), color: h.color || m.color }))
      : (m.lines.length ? m.lines : [m.box]).map((b) => ({ box: mmBox(b, sheet), color: m.color }));
    if (!mm.length) mm.push({ box: mmBox(m.box, sheet), color: m.color });
    const worlds = mm.map((x) => worldRectOfMm(rect, sheet, x.box));
    const clip = clipFor(clips, worldOf(m));
    const pages = clip ? worlds.map((w) => pageBoxOnClip(clip, w)).filter(Boolean) : [];
    if (clip && pages.length) {
      const entry = { markId: m.id, clipUid: clip.uid, pdfUid: clip.spec.pdfUid, page: clip.spec.page, rects: pages, colour: annotColorOf(m.kind === "highlight" ? (mm[0].color || m.color) : m.color), fp: fpOf(m), notes: [] };
      plan.highlights.push(entry);
      byId.set(m.id, { highlight: entry, clipUid: clip.uid });
      inkOf(m, RAW_LAYER);
      continue;
    }
    if (m.kind === "highlight") {
      // Highlighter away from a clipping: a translucent band per rectangle, in one band item per area.
      const bandStrokes = worlds.map((w) => ({ points: [{ x: w.x, y: w.y + w.h / 2, p: 0.5 }, { x: w.x + w.w, y: w.y + w.h / 2, p: 0.5 }], width: w.h }));
      inkMarks.push({ mark: m, layer: BAND_LAYER, strokes: bandStrokes, world: true, color: PALETTE.includes(m.color) ? m.color : "yellow" });
    } else inkOf(m, INK_LAYER);
  }
  for (const m of marks) {
    if (m.kind !== "note" || !fresh(m)) continue;
    const text = String(texts.get(m.id) ?? "").trim();
    if (!text) {
      // Nothing typed: the handwriting stays as visible ink. A note with handwriting rows also gets a card with that
      // many (empty) lines, so it is the right height for the text to be typed into.
      const lines = Math.min(NOTE_LINES_MAX, Array.isArray(m.rows) ? m.rows.length : 0);
      if (lines > 0 && !m.anchor) {
        plan.notes.push({ key: `note:${m.id}`, markId: m.id, text: "", lines, rect: worldOf(m), fp: fpOf(m) });
        byId.set(m.id, { key: `note:${m.id}` });
      }
      inkOf(m, INK_LAYER);
      continue;
    }
    const anchor = m.anchor ? byId.get(m.anchor)?.highlight : null;
    if (anchor) anchor.notes.push({ markId: m.id, text, fp: fpOf(m) });
    else {
      const key = `note:${m.id}`;
      plan.notes.push({ key, markId: m.id, text, rect: worldOf(m), fp: fpOf(m) });
      byId.set(m.id, { key });
    }
    inkOf(m, RAW_LAYER);
  }
  const cardList = cards.filter((c) => c?.uid && c.rect);
  for (const m of marks) {
    if (m.kind !== "arrow" || !fresh(m)) continue;
    const end = (id, pt) => {
      const known2 = id ? byId.get(id) : null;
      if (known2?.key) return { key: known2.key };
      if (known2?.clipUid) return { uid: known2.clipUid };
      if (!pt || !finite(pt.x) || !finite(pt.y)) return null;
      const w = sheetToWorld(rect, sheet, pt.x * sheet.w, pt.y * sheet.h);
      const hit = cardAt(cardList, w, 3 * k);
      return hit ? { uid: hit.uid } : null;
    };
    const from = end(m.from, m.tail);
    const to = end(m.to, m.head);
    const same = from && to && ((from.uid && from.uid === to.uid) || (from.key && from.key === to.key));
    if (from && to && !same) {
      plan.edges.push({ markId: m.id, from, to, fp: fpOf(m) });
      inkOf(m, RAW_LAYER);
    } else inkOf(m, INK_LAYER);
  }
  for (const m of marks) {
    if (!["pen", "drawing"].includes(m.kind) || !fresh(m)) continue;
    inkOf(m, INK_LAYER);
  }
  // Other regions: a translucent band over the box, in the region's colour (no stroke tracing).
  for (const m of otherMarks(result, toggles)) {
    if (!fresh(m)) continue;
    const w = worldOf(m);
    const band = [{ points: [{ x: w.x, y: w.y + w.h / 2, p: 0.5 }, { x: w.x + w.w, y: w.y + w.h / 2, p: 0.5 }], width: w.h }];
    inkMarks.push({ mark: m, layer: BAND_LAYER, strokes: band, world: true, color: boardInkColor(m.color), other: true });
  }

  // Ink items: per card the ink sits over, else per cluster of nearby marks; one item per area, layer and colour, and
  // for bands per height class (one ink item has one width). An item that would pass the ink caps (paths, characters)
  // goes on in a new one, so no stroke is dropped: a mark is kept in one item when it fits in one.
  const groups = new Map();
  const open = new Map();
  const opened = new Map();
  const chunkOf = (base, x, color, need) => {
    let g = open.get(base);
    if (g && g.strokes.length && (g.strokes.length + need.n > INK_MAX_PATHS || g.chars + need.chars > INK_MAX_CHARS)) g = null;
    if (!g) {
      const n = (opened.get(base) || 0) + 1;
      opened.set(base, n);
      const key = n === 1 ? base : `${base}#${n}`;
      g = { key, layer: x.layer, color, widths: [], strokes: [], fps: [], marks: [], other: x.other === true, chars: 0 };
      groups.set(key, g);
      open.set(base, g);
    }
    return g;
  };
  const free = inkMarks.map((x) => {
    const world = worldOf(x.mark);
    const card = cardHolding(cardList, world);
    return { ...x, world, card };
  });
  const loose = free.filter((x) => !x.card);
  const ids = clusters(loose.map((x) => mmBox(x.mark.box, sheet)), CLUSTER_MM);
  loose.forEach((x, i) => { x.area = `free:${ids[i]}`; });
  for (const x of free) {
    const area = x.card ? `card:${x.card.uid}` : x.area;
    const toWorld = (s) => (x.world === true || x.layer === BAND_LAYER
      ? s
      : { points: s.points.filter((p) => finite(p?.x) && finite(p?.y)).map((p) => ({ ...sheetToWorld(rect, sheet, p.x, p.y), p: finite(p.p) ? p.p : 0.5 })), width: (finite(x.mark.width) && x.mark.width > 0 ? x.mark.width : finite(s.width) && s.width > 0 ? s.width : 0.5) * k });
    const color = x.layer === BAND_LAYER ? x.color : boardInkColor(x.strokes[0]?.color || x.mark.color);
    const byBase = new Map();
    for (const s of x.strokes.map(toWorld)) {
      if (!s.points.length) continue;
      const base = `${area}|${x.layer}|${color}${x.other ? "|other" : ""}${x.layer === BAND_LAYER ? `|h${heightClass(s.width)}` : ""}`;
      if (!byBase.has(base)) byBase.set(base, []);
      byBase.get(base).push({ s, chars: strokeChars(s.points) });
    }
    for (const [base, list] of byBase) {
      chunkOf(base, x, color, { n: list.length, chars: list.reduce((n, e) => n + e.chars, 0) });
      for (const e of list) {
        const g = chunkOf(base, x, color, { n: 1, chars: e.chars });
        g.strokes.push({ points: e.s.points });
        g.widths.push(e.s.width);
        g.chars += e.chars;
        if (!g.marks.includes(x.mark.id)) {
          g.marks.push(x.mark.id);
          if (x.layer !== RAW_LAYER) g.fps.push(fpOf(x.mark));
        }
      }
    }
  }
  for (const g of groups.values()) {
    const sorted = g.widths.slice().sort((a, b) => a - b);
    plan.ink.push({ key: g.key, layer: g.layer, color: g.color, width: r1(Math.max(0.5, sorted[sorted.length >> 1] || 2)), strokes: g.strokes, fps: g.fps, marks: g.marks, ...(g.other ? { other: true } : {}) });
  }
  trimToCap(plan, cap);
  return plan;
}

// Writes the plan makes on the board and in Roam (not counting the record update and the kept photo).
export function planWrites(plan) {
  const pdfPages = new Set((plan.highlights || []).map((h) => `${h.pdfUid}:${h.page}`));
  const notesUnder = (plan.highlights || []).reduce((n, h) => n + (h.notes?.length || 0), 0);
  return (plan.ink?.length || 0) + (plan.notes?.length || 0) + (plan.edges?.length || 0) + (plan.highlights?.length || 0)
    + notesUnder + 2 * pdfPages.size + (plan.penNotes?.length || 0) * 2 + (plan.textNotes?.length || 0) * 2;
}

// Drops the least structural parts until the plan fits the cap: raw ink first (it only shadows marks written
// otherwise), then plain ink, then connections, notes and highlights. A dropped mark is not fingerprinted, so the
// next Apply of the same photo picks it up.
function trimToCap(plan, cap) {
  const order = [
    () => dropFrom(plan.ink, (g) => g.layer === RAW_LAYER, []),
    () => dropInk(plan),
    () => dropFrom(plan.edges, () => true, plan.later, (e) => [e.markId]),
    () => dropFrom(plan.notes, () => true, plan.later, (n) => [n.markId]),
    () => dropFrom(plan.penNotes || [], () => true, plan.later, (n) => n.marks),
    () => dropFrom(plan.textNotes || [], () => true, plan.later, (n) => [n.markId]),
    () => dropFrom(plan.highlights, () => true, plan.later, (h) => [h.markId, ...h.notes.map((n) => n.markId)]),
  ];
  plan.writes = planWrites(plan);
  for (const step of order) {
    while (plan.writes > cap && step()) plan.writes = planWrites(plan);
  }
  plan.later = [...new Set(plan.later)];
}

// Drops the last ink item, with every other item that holds part of one of its marks. A note card made for nothing
// typed goes with its ink (both are written or neither), and so does a connection to that card.
function dropInk(plan) {
  const at = plan.ink.length - 1;
  if (at < 0) return false;
  const gone = new Set(plan.ink[at].marks);
  const drop = new Set([at]);
  for (let grew = true; grew;) {
    grew = false;
    plan.ink.forEach((g, i) => {
      if (drop.has(i) || g.layer === RAW_LAYER || !g.marks.some((m) => gone.has(m))) return;
      drop.add(i);
      for (const m of g.marks) gone.add(m);
      grew = true;
    });
  }
  for (const i of [...drop].sort((a, b) => b - a)) plan.ink.splice(i, 1);
  const keys = new Set();
  for (let i = plan.notes.length - 1; i >= 0; i -= 1) {
    if (!gone.has(plan.notes[i].markId)) continue;
    keys.add(plan.notes[i].key);
    plan.notes.splice(i, 1);
  }
  for (let i = plan.edges.length - 1; i >= 0; i -= 1) {
    const e = plan.edges[i];
    if (!keys.has(e.from?.key) && !keys.has(e.to?.key)) continue;
    gone.add(e.markId);
    plan.edges.splice(i, 1);
  }
  plan.later.push(...gone);
  return true;
}

function dropFrom(list, pick, later, ids = null) {
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (!pick(list[i])) continue;
    const [gone] = list.splice(i, 1);
    if (ids) later.push(...ids(gone));
    return true;
  }
  return false;
}

// What Apply would add, for the dialog: { pen, highlights, notes, arrows, total }.
export function planCounts(plan) {
  // A mark split over several items (an item cap, or bands of two heights) counts once.
  const marksIn = (pick) => new Set((plan.ink || []).filter(pick).flatMap((g) => g.marks)).size;
  const ink = marksIn((g) => g.layer === INK_LAYER);
  const bands = marksIn((g) => g.layer === BAND_LAYER && !g.other);
  const other = marksIn((g) => g.other) + (plan.highlights || []).filter((h) => h.other).length;
  const pen = ink + (plan.penNotes || []).reduce((n, p) => n + p.marks.length, 0);
  const highlights = (plan.highlights || []).filter((h) => !h.other).length + bands;
  const notes = (plan.notes || []).length + (plan.highlights || []).reduce((n, h) => n + h.notes.length, 0) + (plan.textNotes || []).length;
  const arrows = (plan.edges || []).length;
  return { pen, highlights, notes, arrows, other, total: pen + highlights + notes + arrows + other };
}

// ---- the PDF plan ----

// planPdfLift({ record, result, toggles, texts, existing, cap }): record { uid, box (mm), page: { pageIndex } }.
// Returns { highlights: [{ markId, rects, colour, fp, notes }], penNotes: [{ marks, strokes: [[fx, fy]] page fractions,
// color, fp }], textNotes: [{ markId, point: { fx, fy }, text, fp }], already, later, writes }.
export function planPdfLift({ record, result, toggles = {}, texts = new Map(), existing = [], cap = LIFT_WRITE_CAP } = {}) {
  const plan = { highlights: [], penNotes: [], textNotes: [], ink: [], notes: [], edges: [], already: [], later: [], writes: 0 };
  const sheet = result?.sheet;
  const box = record?.box;
  if (!sheet || !box || !(box.w > 0) || !(box.h > 0)) return plan;
  const known = cleanFingerprints(existing);
  const strokes = result.strokes || [];
  const hls = result.highlights || [];
  const on = (kind) => toggles[toggleOf(kind)] !== false;
  const marks = marksOf(result).filter((m) => on(m.kind));
  const fpOf = (m) => markFingerprint(m, sheet);
  const fresh = (m) => {
    if (isLifted(known, fpOf(m))) { plan.already.push(m.id); return false; }
    return true;
  };
  const pageRect = (b) => {
    const a = sheetToPage(box, b[0], b[1]);
    const c = sheetToPage(box, b[0] + b[2], b[1] + b[3]);
    const out = { x1: r5(clamp01(a.x)), y1: r5(clamp01(a.y)), x2: r5(clamp01(c.x)), y2: r5(clamp01(c.y)) };
    return out.x2 > out.x1 && out.y2 > out.y1 ? out : null;
  };
  const byId = new Map();
  const pens = [];
  for (const m of marks) {
    if (!["highlight", "underline", "sidebar"].includes(m.kind) || !fresh(m)) continue;
    const rects = (m.kind === "highlight" ? m.highlights.map((i) => hls[i]).filter(fracBoxOk) : (m.lines.length ? m.lines : [m.box]))
      .map((b) => pageRect(mmBox(b, sheet))).filter(Boolean);
    if (!rects.length) continue;
    const colour = annotColorOf(m.kind === "highlight" ? (hls[m.highlights[0]]?.color || m.color) : m.color);
    const entry = { markId: m.id, rects, colour, fp: fpOf(m), notes: [] };
    plan.highlights.push(entry);
    byId.set(m.id, entry);
  }
  for (const m of otherMarks(result, toggles)) {
    if (!fresh(m)) continue;
    const rect = pageRect(mmBox(m.box, sheet));
    if (rect) plan.highlights.push({ markId: m.id, rects: [rect], colour: annotColorOf(m.color), fp: fpOf(m), notes: [], other: true });
  }
  for (const m of marks) {
    if (m.kind !== "note" || !fresh(m)) continue;
    const text = String(texts.get(m.id) ?? "").trim();
    const anchor = text && m.anchor ? byId.get(m.anchor) : null;
    if (anchor) anchor.notes.push({ markId: m.id, text, fp: fpOf(m) });
    else if (text) {
      const c = sheetToPage(box, (m.box.x + m.box.w / 2) * sheet.w, (m.box.y + m.box.h / 2) * sheet.h);
      plan.textNotes.push({ markId: m.id, point: { fx: clamp01(c.x), fy: clamp01(c.y) }, text, fp: fpOf(m) });
    } else pens.push(m);
  }
  for (const m of marks) {
    if (["highlight", "underline", "sidebar", "note"].includes(m.kind) || !fresh(m)) continue;
    pens.push(m);
  }
  // Pen marks near each other become one pen note; one that would pass a pen note's point cap (INK_POINTS_MAX)
  // goes on in another, so no stroke is dropped. A mark stays in one pen note when it fits in one.
  const ids = clusters(pens.map((m) => mmBox(m.box, sheet)), CLUSTER_MM);
  const open = new Map();
  const colors = new Map();
  const noteFor = (id, need) => {
    let g = open.get(id);
    if (g && g.points && g.points + need > INK_POINTS_MAX) g = null;
    if (!g) {
      g = { marks: [], strokes: [], fps: [], color: colors.get(id), points: 0 };
      plan.penNotes.push(g);
      open.set(id, g);
    }
    return g;
  };
  pens.forEach((m, i) => {
    const pts = m.strokes.map((s) => strokes[s]).filter((s) => s?.points?.length).map((s) => s.points
      .filter((p) => finite(p?.x) && finite(p?.y))
      .map((p) => { const q = sheetToPage(box, p.x, p.y); return [clamp01(q.x), clamp01(q.y)]; }));
    if (!pts.length) return;
    if (!colors.has(ids[i])) colors.set(ids[i], annotColorOf(strokes[m.strokes[0]]?.color || m.color));
    const costs = pts.map((s) => simplifyPageStroke(s).length);
    noteFor(ids[i], costs.reduce((n, c) => n + c, 0));
    pts.forEach((s, j) => {
      const g = noteFor(ids[i], costs[j]);
      g.strokes.push(s);
      g.points += costs[j];
      if (!g.marks.includes(m.id)) {
        g.marks.push(m.id);
        g.fps.push(fpOf(m));
      }
    });
  });
  for (const g of plan.penNotes) delete g.points;
  trimToCap(plan, cap);
  return plan;
}

// ---- highlight blocks ----

// One highlight's Roam position from page-fraction rects: every rect on the page, and their bounding rect.
export function positionOfRects(rects, page) {
  const pageNumber = Number(page?.pageNumber);
  const width = Math.round(Number(page?.width) * 100) / 100;
  const height = Math.round(Number(page?.height) * 100) / 100;
  if (!Number.isInteger(pageNumber) || pageNumber < 1 || !(width > 0) || !(height > 0)) return null;
  const list = [];
  for (const r of rects || []) {
    const x1 = Math.min(r.x1, r.x2);
    const x2 = Math.max(r.x1, r.x2);
    const y1 = Math.min(r.y1, r.y2);
    const y2 = Math.max(r.y1, r.y2);
    if (![x1, x2, y1, y2].every(finite) || x2 - x1 <= 0 || y2 - y1 <= 0) continue;
    const px = (v, s) => Math.round(clamp01(v) * s * 100) / 100;
    list.push({ x1: px(x1, width), y1: px(y1, height), x2: px(x2, width), y2: px(y2, height), width, height, pageNumber });
  }
  if (!list.length) return null;
  const boundingRect = {
    x1: Math.min(...list.map((r) => r.x1)), y1: Math.min(...list.map((r) => r.y1)),
    x2: Math.max(...list.map((r) => r.x2)), y2: Math.max(...list.map((r) => r.y2)),
    width, height, pageNumber,
  };
  return { boundingRect, rects: list, pageNumber };
}

// The block creates for one PDF's share of a lift, under "Notes by [[author]]" -> "[[date]]" on the PDF's Roam page
// (Roam's own reader layout; the anchor blocks are made once for all its pages). pages: [{ page: { pageNumber, width,
// height }, highlights: [{ rects, text, colour, fp, notes }], penNotes: [{ strokes, color, fps }], textNotes: [{ point,
// text, fp }] }]. Returns { ok, ops, landing: [{ uid, fp }] } (landing: which block carries which fingerprint) or
// { ok: false, reason }.
export function pdfWriteOps({ tree, pageUid, authorTitle, dateTitle, pageAttrs, pages, generateUid, sheetUid = "" } = {}) {
  const anchor = notesAnchorPlan(tree, { pageUid, authorTitle, dateTitle, generateUid });
  if (anchor.error) return { ok: false, reason: anchor.error };
  const hash = hashProps(tree, pageAttrs);
  const ops = [...anchor.ops];
  const landing = [];
  for (const entry of pages || []) {
    const page = entry.page;
    const highlight = (position, label, colour, child) => {
      const uid = generateUid();
      const text = String(label ?? "").replace(/\s+/g, " ").trim() || "Highlight";
      const props = highlightProps({ uid, text, position, hash });
      if (!validHighlightProps(props, uid)) return "";
      ops.push({ type: "create", parentUid: anchor.dateUid, uid, string: highlightString(text, annotColor(colour)), order: "last", props });
      if (child) ops.push({ type: "create", parentUid: uid, uid: generateUid(), string: child.string, order: "last", ...(child.props ? { props: child.props } : {}) });
      return uid;
    };
    for (const h of entry.highlights || []) {
      const position = positionOfRects(h.rects, page);
      if (!position) continue;
      const uid = highlight(position, h.text, h.colour);
      if (!uid) continue;
      for (const fp of Array.isArray(h.fps) && h.fps.length ? h.fps : [h.fp]) if (fp) landing.push({ uid, fp });
      for (const n of h.notes || []) {
        const child = generateUid();
        ops.push({ type: "create", parentUid: uid, uid: child, string: String(n.text).slice(0, 2000), order: "last" });
        landing.push({ uid: child, fp: n.fp });
      }
    }
    for (const p of entry.penNotes || []) {
      const strokes = cleanStrokes(p.strokes);
      const box = strokesBox(strokes);
      if (!box) continue;
      const position = positionOfRects([box], page);
      if (!position) continue;
      const color = annotColor(p.color);
      const ink = { v: 1, color, page: page.pageNumber, paths: inkPaths(strokes), ...(sheetUid ? { lift: { sheet: sheetUid } } : {}) };
      const count = strokes.length;
      const uid = highlight(position, "Pen note", color, { string: `\u270e Ink \u00b7 ${count} stroke${count === 1 ? "" : "s"}`, props: { [INK_KEY]: ink } });
      if (uid) for (const fp of p.fps || []) landing.push({ uid, fp });
    }
    for (const n of entry.textNotes || []) {
      const ratio = page.width / page.height;
      const hx = 0.012;
      const hy = 0.012 * ratio;
      const cx = Math.min(1 - hx, Math.max(hx, n.point.fx));
      const cy = Math.min(1 - hy, Math.max(hy, n.point.fy));
      const position = positionOfRects([{ x1: cx - hx, y1: cy - hy, x2: cx + hx, y2: cy + hy }], page);
      if (!position) continue;
      const color = annotColor(n.color || "yellow");
      const uid = highlight(position, "Note", color, { string: n.text, props: { [NOTE_KEY]: { v: 1, color, page: page.pageNumber, x: r5(n.point.fx), y: r5(n.point.fy) } } });
      if (uid) landing.push({ uid, fp: n.fp });
    }
  }
  if (ops.length === anchor.ops.length) return { ok: false, reason: "nothing" };
  return { ok: true, ops, landing };
}

// The record's `lifted` entries for the blocks that landed: { k, b, uid } with b in sheet mm.
export function landedEntries(landing, landedUids) {
  const ok = landedUids instanceof Set ? landedUids : new Set(landedUids || []);
  return (landing || []).filter((l) => ok.has(l.uid) && l.fp).map((l) => ({ k: l.fp.k, b: l.fp.b.map(half), uid: l.uid }));
}

// ---- the words under a highlight ----

function charsInside(str, left, right, box) {
  const n = str.length;
  const width = right - left;
  let lo = -1;
  let hi = -1;
  for (let i = 0; i < n; i += 1) {
    const c = left + ((i + 0.5) / n) * width;
    if (c < box.x1 || c > box.x2) continue;
    if (lo < 0) lo = i;
    hi = i;
  }
  if (lo < 0) return null;
  const sp = (i) => /\s/.test(str[i]);
  if (lo > 0 && !sp(lo - 1) && !sp(lo)) {
    const next = str.slice(lo, hi + 1).search(/\s/);
    if (next < 0) { while (lo > 0 && !sp(lo - 1)) lo -= 1; } else lo += next;
  }
  if (hi < n - 1 && !sp(hi + 1) && !sp(hi)) {
    const part = str.slice(lo, hi + 1);
    const at = part.search(/\s\S*$/);
    if (at < 0) { while (hi < n - 1 && !sp(hi + 1)) hi += 1; } else hi = lo + at;
  }
  const text = str.slice(lo, hi + 1).trim();
  return text ? { text, start: lo } : null;
}

// The text of the pdf.js items whose middle lies inside a page box (fractions { x1, y1, x2, y2 }), in reading
// order, trimmed to whole words. items: getTextContent().items; view: { width, height, transform } at scale 1.
// "" when no text lies there (a scanned page): the highlight is then an area highlight.
export function textInBox(items, view, box) {
  const t = view?.transform;
  if (!Array.isArray(t) || t.length !== 6 || !(view.width > 0) || !(view.height > 0) || !box) return "";
  const at = (x, y) => [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]];
  const rows = [];
  for (const it of items || []) {
    const str = typeof it?.str === "string" ? it.str : "";
    const m = it?.transform;
    if (!str.trim() || !Array.isArray(m) || m.length < 6) continue;
    const [ax, ay] = at(m[4], m[5]);
    const [bx, by] = at(m[4] + (Number(it.width) || 0), m[5] + (Number(it.height) || 0));
    const cy = (ay + by) / 2 / view.height;
    const left = Math.min(ax, bx) / view.width;
    const right = Math.max(ax, bx) / view.width;
    if (cy < box.y1 || cy > box.y2 || right < box.x1 || left > box.x2) continue;
    let text = str;
    let from = Math.min(ax, bx);
    if (left < box.x1 || right > box.x2) {
      const part = charsInside(str, left, right, box);
      if (!part) continue;
      from = Math.min(ax, bx) + (part.start / str.length) * Math.abs(bx - ax);
      text = part.text;
    }
    rows.push({ str: text, x: from, y: (ay + by) / 2, h: Math.max(1, Math.abs(by - ay)) });
  }
  rows.sort((p, q) => p.y - q.y || p.x - q.x);
  const lines = [];
  for (const r of rows) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(r.y - last.y) < 0.5 * Math.max(r.h, last.h)) last.parts.push(r);
    else lines.push({ y: r.y, parts: [r] });
  }
  return lines.map((l) => l.parts.sort((p, q) => p.x - q.x).map((p) => p.str).join(" ")).join(" ").replace(/\s+/g, " ").trim();
}

// A band drawn a little high or low covers only part of a text line, so the line's middle can sit just outside it.
// With nothing under the middle, the line the box covers most (at least TEXT_COVER of its height) is read instead.
export const TEXT_COVER = 0.3;
function coveredLine(items, view, box) {
  const t = view.transform;
  const at = (x, y) => [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]];
  let best = null;
  for (const it of items || []) {
    const m = it?.transform;
    if (typeof it?.str !== "string" || !it.str.trim() || !Array.isArray(m) || m.length < 6) continue;
    const [ax, ay] = at(m[4], m[5]);
    const [bx, by] = at(m[4] + (Number(it.width) || 0), m[5] + (Number(it.height) || 0));
    const top = Math.min(ay, by) / view.height;
    const bottom = Math.max(ay, by) / view.height;
    if (Math.max(ax, bx) / view.width < box.x1 || Math.min(ax, bx) / view.width > box.x2 || !(bottom > top)) continue;
    const cover = (Math.min(bottom, box.y2) - Math.max(top, box.y1)) / (bottom - top);
    if (cover >= TEXT_COVER && (!best || cover > best.cover)) best = { cover, mid: (top + bottom) / 2 };
  }
  return best ? { ...box, y1: Math.min(box.y1, best.mid - 1e-4), y2: Math.max(box.y2, best.mid + 1e-4) } : null;
}

// The text under several rects (a highlight over two lines), joined.
export const textInRects = (items, view, rects) => (rects || []).map((r) => {
  const text = textInBox(items, view, r);
  if (text || !Array.isArray(view?.transform) || view.transform.length !== 6 || !(view.width > 0) || !(view.height > 0) || !r) return text;
  const line = coveredLine(items, view, r);
  return line ? textInBox(items, view, line) : "";
}).filter(Boolean).join(" ");

// Same-colour highlight bands that touch or overlap (vertical gap at most `gap`, page fraction) and share some x
// become one highlight before they are written: the core can split one band into a sliver and the band. Each rect of
// a merged highlight is the union of the touching rects; the fingerprints and notes of both are kept.
export function mergeBands(highlights, gap = 0) {
  const list = (highlights || []).map((h) => ({ ...h, rects: (h.rects || []).map((r) => ({ ...r })), fps: h.fps || (h.fp ? [h.fp] : []), notes: [...(h.notes || [])] }));
  const touch = (a, b) => Math.min(a.x2, b.x2) > Math.max(a.x1, b.x1) && Math.max(a.y1, b.y1) - Math.min(a.y2, b.y2) <= gap;
  const meets = (a, b) => !a.other && !b.other && a.colour === b.colour && (a.pdfUid || "") === (b.pdfUid || "") && (a.page ?? 0) === (b.page ?? 0)
    && a.rects.some((r) => b.rects.some((q) => touch(r, q)));
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < list.length && !merged; i += 1) {
      for (let j = i + 1; j < list.length && !merged; j += 1) {
        const a = list[i];
        const b = list[j];
        if (!meets(a, b)) continue;
        const rects = [...a.rects];
        for (const q of b.rects) {
          const k = rects.findIndex((r) => touch(r, q));
          if (k < 0) { rects.push(q); continue; }
          const r = rects[k];
          rects[k] = { x1: Math.min(r.x1, q.x1), y1: Math.min(r.y1, q.y1), x2: Math.max(r.x2, q.x2), y2: Math.max(r.y2, q.y2) };
        }
        rects.sort((p, q) => p.y1 - q.y1 || p.x1 - q.x1);
        list[i] = { ...a, rects, fps: [...a.fps, ...b.fps], notes: [...a.notes, ...b.notes] };
        list.splice(j, 1);
        merged = true;
      }
    }
  }
  return list;
}

// ---- the sheet ----

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const PAPER_NAMES = { a4: "A4", a3: "A3", letter: "Letter", tabloid: "Tabloid" };

// "Letter, printed Dec 14 (sheet 3A1F2)".
export function sheetLabel(record) {
  const paper = PAPER_NAMES[record?.paper] || (record?.paper ? String(record.paper) : "Sheet");
  const d = Number(record?.made) > 0 ? new Date(Number(record.made)) : null;
  const when = d ? `, printed ${MONTHS[d.getMonth()]} ${d.getDate()}` : "";
  const page = record?.kind === "pdf" && Number.isInteger(record?.page?.pageIndex) ? `, p. ${record.page.pageIndex + 1}` : "";
  return `${paper}${page}${when} (sheet ${Number(record?.id ?? 0).toString(16).toUpperCase()})`;
}

export const GUESS_NOTE = "code partly read";
export const FOREIGN_TEXT = "Printed from a Roam Plexus drawing";
export const NO_RECORD_TEXT = "No print record on this board has that sheet code. Choose the sheet";
export const NO_CODE_TEXT = "The sheet code did not read. Choose the sheet";
export const NO_MARKS_TEXT = "No corner marks found. Choose the sheet and put the four handles on the paper corners";
export const NO_SHEETS_TEXT = "Nothing here was printed for markup yet. Print it first (Print as poster or Print pages for markup)";

// The record a photo belongs to. records: this board's (or this PDF's) records. info: what liftPhoto tells
// renderOriginal ({ sheetId, codeOk, marked }); picked: the uid the user chose.
// Returns { status: "ok", record } | { status: "pick", reason, message } | { status: "stop", message }.
export function lookupSheet({ info, records, picked = "" } = {}) {
  const list = (records || []).filter((r) => r && !r.foreign);
  if (picked) {
    const record = list.find((r) => r.uid === picked);
    if (record) return { status: "ok", record };
  }
  // A guessed code (the photo's code was damaged; the core picked the nearest known id) is "probably this sheet": the
  // record comes back with guess: true so the dialog says so and keeps the picker open.
  if ((info?.codeOk || info?.codeGuess) && info.sheetId) {
    const same = (records || []).filter((r) => r?.id === info.sheetId);
    if (same.length && same.every((r) => r.foreign)) return { status: "stop", message: FOREIGN_TEXT };
    const mine = same.find((r) => !r.foreign);
    if (mine) return info.codeOk ? { status: "ok", record: mine } : { status: "ok", record: mine, guess: true };
  }
  if (!list.length) return { status: "stop", message: NO_SHEETS_TEXT };
  if (!info?.marked) return { status: "pick", reason: "no-marks", message: NO_MARKS_TEXT };
  if (!info.codeOk || !info.sheetId) return { status: "pick", reason: "no-code", message: NO_CODE_TEXT };
  return { status: "pick", reason: "unknown-id", message: NO_RECORD_TEXT };
}

// The ids of this board's (or this PDF's) own sheet records, for the core's code guess.
export const knownSheetIds = (records) => [...new Set((records || []).map((r) => Number(r?.id)).filter((n) => Number.isInteger(n) && n > 0))];

// The sheet sizes the core may try: this board's (or PDF's) own records only, so a damaged code is not read against
// a paper nobody printed here. Foreign records count: their code still names the sheet.
export function sheetSizes(records) {
  const seen = new Set();
  const out = [];
  for (const r of records || []) {
    if (!(r?.w > 0) || !(r?.h > 0)) continue;
    const key = `${Math.round(r.w * 100)}x${Math.round(r.h * 100)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ w: r.w, h: r.h });
  }
  return out;
}

// This board's records for the picker, newest first: [{ value: uid, label }].
export const pickOptions = (records) => (records || []).filter((r) => r && !r.foreign)
  .slice().sort((a, b) => (Number(b.made) || 0) - (Number(a.made) || 0) || (b.id || 0) - (a.id || 0))
  .map((r) => ({ value: r.uid, label: sheetLabel(r) }));

// ---- the dialog's overlay ----

const HL_HEX = { yellow: "#ffd400", green: "#5fd068", blue: "#59b2f5", pink: "#f78fc6", purple: "#b78cf0", orange: "#ffa94d", red: "#ff6b6b" };

// The lifted marks in photo pixels, for the dialog to draw over the photo: result.H maps sheet mm to photo pixels.
// { strokes: [{ color, width, points: [[x, y]], done }], bands: [{ color, points: [[x, y] x4], done }] }. `done`
// marks a mark already lifted from an earlier photo.
export function overlayShapes(result, toggles = {}, already = []) {
  const H = result?.H;
  const out = { strokes: [], bands: [] };
  const sheet = result?.sheet;
  if (!Array.isArray(H) || H.length !== 9 || !sheet) return out;
  const apply = (x, y) => {
    const d = H[6] * x + H[7] * y + H[8];
    return d ? [(H[0] * x + H[1] * y + H[2]) / d, (H[3] * x + H[4] * y + H[5]) / d] : null;
  };
  const scale = Math.sqrt(Math.abs(H[0] * H[4] - H[1] * H[3])) || 1;
  const done = new Set(already);
  for (const m of marksOf(result)) {
    if (toggles[toggleOf(m.kind)] === false) continue;
    const old = done.has(m.id);
    for (const i of m.strokes) {
      const s = result.strokes?.[i];
      const pts = (s?.points || []).map((p) => apply(p.x, p.y)).filter(Boolean);
      if (pts.length) out.strokes.push({ color: /^#[0-9a-f]{6}$/i.test(s.color || "") ? s.color : "#1e1e1e", width: Math.max(1.5, (s.width || 0.5) * scale), points: pts, done: old });
    }
    for (const i of m.highlights) {
      const r = result.highlights?.[i];
      if (!fracBoxOk(r)) continue;
      const x0 = r.x * sheet.w;
      const y0 = r.y * sheet.h;
      const x1 = (r.x + r.w) * sheet.w;
      const y1 = (r.y + r.h) * sheet.h;
      const points = [apply(x0, y0), apply(x1, y0), apply(x1, y1), apply(x0, y1)];
      if (points.every(Boolean)) out.bands.push({ color: HL_HEX[r.color] || HL_HEX.yellow, points, done: old });
    }
  }
  for (const m of otherMarks(result, toggles)) {
    const x0 = m.box.x * sheet.w;
    const y0 = m.box.y * sheet.h;
    const x1 = (m.box.x + m.box.w) * sheet.w;
    const y1 = (m.box.y + m.box.h) * sheet.h;
    const points = [apply(x0, y0), apply(x1, y0), apply(x1, y1), apply(x0, y1)];
    if (points.every(Boolean)) out.bands.push({ color: /^#[0-9a-f]{6}$/i.test(m.color) ? m.color : HL_HEX.yellow, points, done: false });
  }
  return out;
}

// The ink of one note mark as a box in photo pixels (for "Read handwriting": only the note's ink is sent).
export function noteCropBox(result, mark, pad = 2) {
  const H = result?.H;
  const sheet = result?.sheet;
  if (!Array.isArray(H) || !sheet || !mark?.box) return null;
  const pts = [];
  for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
    const x = (mark.box.x + u * mark.box.w) * sheet.w + (u ? pad : -pad);
    const y = (mark.box.y + v * mark.box.h) * sheet.h + (v ? pad : -pad);
    const d = H[6] * x + H[7] * y + H[8];
    if (!d) return null;
    pts.push([(H[0] * x + H[1] * y + H[2]) / d, (H[3] * x + H[4] * y + H[5]) / d]);
  }
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x = Math.floor(Math.min(...xs));
  const y = Math.floor(Math.min(...ys));
  return { x, y, w: Math.ceil(Math.max(...xs)) - x, h: Math.ceil(Math.max(...ys)) - y };
}
