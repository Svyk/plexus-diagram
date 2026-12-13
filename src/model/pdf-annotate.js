// HEP-11. Pen notes and typed notes on PDF pages. Pure: page coordinates, the Roam highlight block a note becomes,
// and the overlay items a page's saved notes draw. No Roam calls, no DOM.
//
// A note is an ordinary Roam PDF highlight, in the shape Roam's own reader writes (docs/roadmap-3.md, "Roam native
// PDF Annotator"): on the PDF's page under "Notes by [[User]]" → "[[Date]]", string `<text> #h/<colour>`, props
// `:pdf-highlight {:type "text" :content {:text} :position {:boundingRect {:x1 :y1 :x2 :y2 :width :height
// :pageNumber} :rects [same] :pageNumber} :id "<block uid>"}` plus the hash keys Roam's other highlights on that
// page carry (`:pdf-content-hash`, `:pdf-fingerprints`). The rect is in react-pdf-highlighter's scaled space: x1..x2
// are the page's own pixels and width/height the page size, so Roam's reader marks the same spot at any zoom.
// The pen strokes or the typed text go in ONE plain child (Roam's note convention: the first non-highlight child),
// with Plexus' own `plexus-ink` / `plexus-note` prop on that child. The highlight block itself carries nothing but
// Roam's keys.

import { plainKeys } from "./schema.js";

export const ANNOT_COLORS = ["yellow", "red", "green", "blue", "purple"];
export const ANNOT_HEX = { yellow: "#e0a800", red: "#d9363e", green: "#29a35a", blue: "#2f6fde", purple: "#8a4fd6" };
export const INK_KEY = "plexus-ink";
export const NOTE_KEY = "plexus-note";
export const PEN_LABEL = "Pen note";
export const NOTE_LABEL = "Note";
// Ink is stored in page space: 0..INK_SPACE on both axes, so it redraws at any zoom.
export const INK_SPACE = 1000;
export const NOTE_TEXT_MAX = 2000;
export const INK_POINTS_MAX = 6000;
const NOTE_HALF = 0.012;
const PEN_PAD = 0.004;
const MIN_SPAN = 0.004;

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const round = (v, places) => {
  const f = 10 ** places;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
};

export function annotColor(name) {
  return ANNOT_COLORS.includes(name) ? name : "yellow";
}

// A pointer over a page, as fractions of that page's box. Outside the box: null, unless clamp.
export function pageFraction(clientX, clientY, rect, { clamp = false } = {}) {
  const x = Number(clientX);
  const y = Number(clientY);
  const left = Number(rect?.left);
  const top = Number(rect?.top);
  const w = Number(rect?.width);
  const h = Number(rect?.height);
  if (![x, y, left, top, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return null;
  const fx = (x - left) / w;
  const fy = (y - top) / h;
  if (!clamp && (fx < 0 || fx > 1 || fy < 0 || fy > 1)) return null;
  return { fx: clamp01(fx), fy: clamp01(fy) };
}

function pageOf(page) {
  const pageNumber = Number(page?.pageNumber);
  const width = Number(page?.width);
  const height = Number(page?.height);
  if (!Number.isInteger(pageNumber) || pageNumber < 1) return null;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  return { pageNumber, width: round(width, 2), height: round(height, 2) };
}

// Fractions {x1,y1,x2,y2} → Roam's scaled rect on that page.
export function scaledRect(box, page) {
  const p = pageOf(page);
  if (!p || !isObject(box)) return null;
  const xs = [Number(box.x1), Number(box.x2)].map(clamp01);
  const ys = [Number(box.y1), Number(box.y2)].map(clamp01);
  if (![...xs, ...ys].every(Number.isFinite)) return null;
  const x1 = Math.min(...xs);
  const x2 = Math.max(...xs);
  const y1 = Math.min(...ys);
  const y2 = Math.max(...ys);
  if (x2 - x1 <= 0 || y2 - y1 <= 0) return null;
  return {
    x1: round(x1 * p.width, 2),
    y1: round(y1 * p.height, 2),
    x2: round(x2 * p.width, 2),
    y2: round(y2 * p.height, 2),
    width: p.width,
    height: p.height,
    pageNumber: p.pageNumber,
  };
}

export function highlightPositionFor(box, page) {
  const rect = scaledRect(box, page);
  if (!rect) return null;
  return { boundingRect: rect, rects: [{ ...rect }], pageNumber: rect.pageNumber };
}

// The rect stored on a highlight, back as page fractions.
export function rectFractions(rect) {
  if (!isObject(rect)) return null;
  const r = plainKeys(rect);
  const w = Number(r.width);
  const h = Number(r.height);
  const vals = [r.x1, r.y1, r.x2, r.y2].map(Number);
  if (!(w > 0) || !(h > 0) || !vals.every(Number.isFinite)) return null;
  return { x1: clamp01(vals[0] / w), y1: clamp01(vals[1] / h), x2: clamp01(vals[2] / w), y2: clamp01(vals[3] / h) };
}

function cleanStroke(points) {
  const out = [];
  for (const p of Array.isArray(points) ? points : []) {
    const x = Array.isArray(p) ? Number(p[0]) : Number(p?.fx ?? p?.x);
    const y = Array.isArray(p) ? Number(p[1]) : Number(p?.fy ?? p?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const q = [clamp01(x), clamp01(y)];
    const last = out[out.length - 1];
    if (last && last[0] === q[0] && last[1] === q[1]) continue;
    out.push(q);
  }
  return out;
}

function segDist(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  if (len === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

// Ramer-Douglas-Peucker on page fractions. Iterative, so a long stroke does not grow the stack.
export function simplifyStroke(points, tolerance = 0.0012) {
  const pts = cleanStroke(points);
  if (pts.length <= 2) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let far = -1;
    let dist = tolerance;
    for (let i = a + 1; i < b; i += 1) {
      const d = segDist(pts[i], pts[a], pts[b]);
      if (d > dist) { dist = d; far = i; }
    }
    if (far >= 0) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

export function cleanStrokes(strokes) {
  const out = [];
  let total = 0;
  for (const stroke of Array.isArray(strokes) ? strokes : []) {
    const pts = simplifyStroke(stroke);
    if (!pts.length) continue;
    if (total + pts.length > INK_POINTS_MAX) break;
    total += pts.length;
    out.push(pts);
  }
  return out;
}

// The box around the strokes, padded, at least MIN_SPAN on each side.
export function strokesBox(strokes, pad = PEN_PAD) {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const stroke of strokes || []) {
    for (const [x, y] of stroke) {
      if (x < x1) x1 = x;
      if (y < y1) y1 = y;
      if (x > x2) x2 = x;
      if (y > y2) y2 = y;
    }
  }
  if (!Number.isFinite(x1)) return null;
  const grow = (lo, hi) => {
    let a = lo - pad;
    let b = hi + pad;
    if (b - a < MIN_SPAN) {
      const mid = (a + b) / 2;
      a = mid - MIN_SPAN / 2;
      b = mid + MIN_SPAN / 2;
    }
    if (a < 0) { b -= a; a = 0; }
    if (b > 1) { a -= b - 1; b = 1; }
    return [clamp01(a), clamp01(b)];
  };
  const [ax, bx] = grow(x1, x2);
  const [ay, by] = grow(y1, y2);
  return { x1: round(ax, 5), y1: round(ay, 5), x2: round(bx, 5), y2: round(by, 5) };
}

// SVG path data in page space (0..INK_SPACE), one path per stroke. A tap is a zero-length line (round caps draw a dot).
export function inkPaths(strokes) {
  const s = INK_SPACE;
  return (strokes || []).map((stroke) => {
    const pts = stroke.map(([x, y]) => `${round(x * s, 1)} ${round(y * s, 1)}`);
    if (pts.length === 1) return `M${pts[0]}L${pts[0]}`;
    return `M${pts[0]}L${pts.slice(1).join(" ")}`;
  });
}

const PATH_RE = /^M[0-9.\s-]+(L[0-9.\s-]+)?$/;
// Only M/L commands with numbers: anything else in a stored prop is dropped before it reaches the DOM.
export function safeInkPath(d) {
  return typeof d === "string" && d.length <= 60000 && PATH_RE.test(d) ? d : "";
}

// Compact Excalidraw freedraw elements in page pixels, for a Roam Plexus drawing of the same ink.
export function inkElements(strokes, { color = "yellow", width = INK_SPACE, height = INK_SPACE, strokeWidth = 2 } = {}) {
  const hex = ANNOT_HEX[annotColor(color)];
  const w = Number(width) > 0 ? Number(width) : INK_SPACE;
  const h = Number(height) > 0 ? Number(height) : INK_SPACE;
  return (strokes || []).map((stroke, i) => {
    const px = stroke.map(([x, y]) => [x * w, y * h]);
    const [ox, oy] = px[0];
    const pts = px.map(([x, y]) => [round(x - ox, 1), round(y - oy, 1)]);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return {
      type: "freedraw",
      id: `pxd-ink-${i}`,
      x: round(ox, 1),
      y: round(oy, 1),
      width: round(Math.max(...xs) - Math.min(...xs), 1),
      height: round(Math.max(...ys) - Math.min(...ys), 1),
      strokeColor: hex,
      backgroundColor: "transparent",
      strokeWidth,
      roughness: 0,
      opacity: 100,
      points: pts,
      simulatePressure: true,
    };
  });
}

export function highlightString(label, color) {
  const text = String(label ?? "").replace(/\s+/g, " ").replace(/#h\/[A-Za-z]+/g, "").trim() || NOTE_LABEL;
  return `${text} #h/${annotColor(color)}`;
}

function recordOf(props) {
  if (!isObject(props)) return null;
  const flat = plainKeys(props);
  const raw = flat["pdf-highlight"];
  return isObject(raw) ? raw : null;
}

function walk(nodes, visit, depth = 0) {
  if (!Array.isArray(nodes) || depth > 6) return;
  for (const node of nodes) {
    if (!isObject(node)) continue;
    if (visit(node) === false) continue;
    walk(node.children, visit, depth + 1);
  }
}

// The hash keys Roam put on this PDF's other highlights, else the page's own :pdf/content-hash. Never invented.
export function hashProps(tree, pageAttrs = {}) {
  let found = null;
  walk(tree, (node) => {
    if (found) return false;
    if (!recordOf(node.props)) return true;
    const flat = plainKeys(node.props);
    const out = {};
    if (typeof flat["pdf-content-hash"] === "string" && flat["pdf-content-hash"]) out["pdf-content-hash"] = flat["pdf-content-hash"];
    if (Array.isArray(flat["pdf-fingerprints"])) out["pdf-fingerprints"] = flat["pdf-fingerprints"].map((v) => (typeof v === "string" ? v : null));
    if (Object.keys(out).length) found = out;
    return false;
  });
  if (found) return found;
  const out = {};
  if (typeof pageAttrs?.contentHash === "string" && pageAttrs.contentHash) out["pdf-content-hash"] = pageAttrs.contentHash;
  if (Array.isArray(pageAttrs?.fingerprints) && pageAttrs.fingerprints.length) {
    out["pdf-fingerprints"] = pageAttrs.fingerprints.map((v) => (typeof v === "string" ? v : null));
  }
  return out;
}

export function highlightProps({ uid, text, position, hash = {} }) {
  return {
    "pdf-highlight": { type: "text", content: { text: String(text ?? "") }, position, id: uid },
    ...hash,
  };
}

const RECT_KEYS = ["x1", "y1", "x2", "y2", "width", "height", "pageNumber"];
function rectOk(rect) {
  if (!isObject(rect)) return false;
  if (!RECT_KEYS.every((k) => finite(rect[k]))) return false;
  if (!(rect.width > 0 && rect.height > 0 && rect.x2 > rect.x1 && rect.y2 > rect.y1)) return false;
  if (rect.x1 < 0 || rect.y1 < 0 || rect.x2 > rect.width || rect.y2 > rect.height) return false;
  return Number.isInteger(rect.pageNumber) && rect.pageNumber >= 1;
}

// The guard every planned highlight passes before it is written: exactly Roam's keys, every number finite.
export function validHighlightProps(props, uid) {
  if (!isObject(props)) return false;
  const allowed = new Set(["pdf-highlight", "pdf-content-hash", "pdf-fingerprints"]);
  if (!Object.keys(props).every((k) => allowed.has(k))) return false;
  const rec = props["pdf-highlight"];
  if (!isObject(rec) || rec.type !== "text" || rec.id !== uid || typeof uid !== "string" || !uid) return false;
  if (!isObject(rec.content) || typeof rec.content.text !== "string" || !rec.content.text) return false;
  const pos = rec.position;
  if (!isObject(pos) || !rectOk(pos.boundingRect) || !Array.isArray(pos.rects) || !pos.rects.length) return false;
  if (!pos.rects.every((r) => rectOk(r) && r.pageNumber === pos.boundingRect.pageNumber)) return false;
  if (pos.pageNumber !== pos.boundingRect.pageNumber) return false;
  if ("pdf-content-hash" in props && (typeof props["pdf-content-hash"] !== "string" || !props["pdf-content-hash"])) return false;
  if ("pdf-fingerprints" in props && !Array.isArray(props["pdf-fingerprints"])) return false;
  return true;
}

const NOTES_RE = /^Notes by \[\[(.+)\]\]$/;

// Where the highlight goes: the PDF page → "Notes by [[author]]" → "[[date]]". Creates only the missing levels.
// Without an author title, a page with exactly one "Notes by" block uses it.
export function notesAnchorPlan(tree, { pageUid, authorTitle, dateTitle, generateUid } = {}) {
  if (!pageUid) return { error: "no-page" };
  if (!dateTitle) return { error: "no-date" };
  if (typeof generateUid !== "function") return { error: "no-uid" };
  const top = (Array.isArray(tree) ? tree : []).filter(isObject);
  const notesBlocks = top.filter((n) => NOTES_RE.test(String(n.string ?? "")));
  let author = typeof authorTitle === "string" ? authorTitle.trim() : "";
  if (!author && notesBlocks.length === 1) author = NOTES_RE.exec(notesBlocks[0].string)[1];
  if (!author) return { error: "no-author" };
  const ops = [];
  const notesString = `Notes by [[${author}]]`;
  let notes = notesBlocks.find((n) => n.string === notesString) || null;
  let notesUid = notes?.uid || "";
  if (!notesUid) {
    notesUid = generateUid();
    ops.push({ type: "create", parentUid: pageUid, uid: notesUid, string: notesString, order: "last" });
  }
  const dateString = `[[${dateTitle}]]`;
  const day = (notes?.children || []).find((n) => isObject(n) && n.string === dateString);
  let dateUid = day?.uid || "";
  if (!dateUid) {
    dateUid = generateUid();
    ops.push({ type: "create", parentUid: notesUid, uid: dateUid, string: dateString, order: "last" });
  }
  return { ops, notesUid, dateUid, author };
}

function basePlan(args, { box, label, child }) {
  const page = pageOf(args.page);
  if (!page) return { ok: false, reason: "no-page-size" };
  const position = highlightPositionFor(box, page);
  if (!position) return { ok: false, reason: "no-rect" };
  const anchor = notesAnchorPlan(args.tree, args);
  if (anchor.error) return { ok: false, reason: anchor.error };
  const color = annotColor(args.color);
  const highlightUid = args.generateUid();
  const childUid = args.generateUid();
  const text = String(label ?? "").replace(/\s+/g, " ").trim() || NOTE_LABEL;
  const props = highlightProps({ uid: highlightUid, text, position, hash: hashProps(args.tree, args.pageAttrs) });
  if (!validHighlightProps(props, highlightUid)) return { ok: false, reason: "bad-props" };
  const ops = [
    ...anchor.ops,
    { type: "create", parentUid: anchor.dateUid, uid: highlightUid, string: highlightString(text, color), order: "last", props },
    { type: "create", parentUid: highlightUid, uid: childUid, string: child.string, order: "last", props: child.props },
  ];
  return { ok: true, ops, highlightUid, childUid, position, color, page: page.pageNumber, box };
}

// Freehand strokes on one page (arrays of [fx, fy] page fractions) → the highlight around them plus one ink child.
export function planPdfPenNote(args = {}) {
  const strokes = cleanStrokes(args.strokes);
  if (!strokes.length) return { ok: false, reason: "no-ink" };
  const box = strokesBox(strokes);
  if (!box) return { ok: false, reason: "no-ink" };
  const color = annotColor(args.color);
  const paths = inkPaths(strokes);
  const ink = { v: 1, color, page: Number(args.page?.pageNumber) || 0, paths };
  if (args.excalidraw) ink.elements = inkElements(strokes, { color, width: args.page?.width, height: args.page?.height });
  const count = strokes.length;
  const childString = String(args.text ?? "").trim() || `✎ Ink · ${count} stroke${count === 1 ? "" : "s"}`;
  const plan = basePlan(args, { box, label: args.label || PEN_LABEL, child: { string: childString, props: { [INK_KEY]: ink } } });
  if (plan.ok) {
    plan.paths = paths;
    plan.strokes = strokes;
    if (ink.elements) plan.elements = ink.elements;
  }
  return plan;
}

// A click on a page plus typed text → a small highlight at that spot and the text as its note child.
export function planPdfTextNote(args = {}) {
  const fx = Number(args.point?.fx);
  const fy = Number(args.point?.fy);
  if (!Number.isFinite(fx) || !Number.isFinite(fy)) return { ok: false, reason: "no-point" };
  const text = String(args.text ?? "").replace(/\r\n?/g, "\n").trim().slice(0, NOTE_TEXT_MAX);
  if (!text) return { ok: false, reason: "no-text" };
  const page = pageOf(args.page);
  const ratio = page ? page.width / page.height : 1;
  const hx = NOTE_HALF;
  const hy = NOTE_HALF * ratio;
  const cx = Math.min(1 - hx, Math.max(hx, fx));
  const cy = Math.min(1 - hy, Math.max(hy, fy));
  const box = { x1: round(cx - hx, 5), y1: round(cy - hy, 5), x2: round(cx + hx, 5), y2: round(cy + hy, 5) };
  const color = annotColor(args.color);
  const note = { v: 1, color, page: page?.pageNumber || 0, x: round(fx, 5), y: round(fy, 5) };
  const plan = basePlan(args, { box, label: args.label || NOTE_LABEL, child: { string: text, props: { [NOTE_KEY]: note } } });
  if (plan.ok) plan.text = text;
  return plan;
}

function childMarker(node) {
  if (!isObject(node?.props)) return null;
  const flat = plainKeys(node.props);
  if (isObject(flat[INK_KEY])) return { kind: "ink", data: flat[INK_KEY] };
  if (isObject(flat[NOTE_KEY])) return { kind: "note", data: flat[NOTE_KEY] };
  return null;
}

function colorOfString(string) {
  const m = /#h\/([A-Za-z]+)/.exec(String(string ?? ""));
  const name = m ? m[1].toLowerCase() : "";
  return ANNOT_COLORS.includes(name) ? name : "yellow";
}

// Saved pen notes and typed notes on one page of the PDF's highlight tree, as overlay items in page fractions.
export function pdfAnnotationsOnPage(tree, pageNumber) {
  const want = Number(pageNumber);
  const out = [];
  if (!Number.isInteger(want) || want < 1) return out;
  walk(tree, (node) => {
    const rec = recordOf(node.props);
    if (!rec) return true;
    const pos = isObject(rec.position) ? rec.position : null;
    const rect = isObject(pos?.boundingRect) ? pos.boundingRect : null;
    if (!rect || Number(rect.pageNumber) !== want) return false;
    const box = rectFractions(rect);
    if (!box) return false;
    const color = colorOfString(node.string);
    for (const child of Array.isArray(node.children) ? node.children : []) {
      const mark = childMarker(child);
      if (!mark) continue;
      if (mark.kind === "ink") {
        const paths = (Array.isArray(mark.data.paths) ? mark.data.paths : []).map(safeInkPath).filter(Boolean);
        if (paths.length) out.push({ kind: "ink", uid: node.uid || "", childUid: child.uid || "", color, paths, box });
      } else {
        const x = finite(mark.data.x) ? clamp01(mark.data.x) : (box.x1 + box.x2) / 2;
        const y = finite(mark.data.y) ? clamp01(mark.data.y) : (box.y1 + box.y2) / 2;
        out.push({ kind: "note", uid: node.uid || "", childUid: child.uid || "", color, text: String(child.string ?? ""), x, y, box });
      }
      break;
    }
    return false;
  });
  return out;
}

// Every annotated page in the tree: Map<pageNumber, items>.
export function pdfAnnotationsByPage(tree) {
  const pages = new Set();
  walk(tree, (node) => {
    const rec = recordOf(node.props);
    if (!rec) return true;
    const n = Number(rec.position?.boundingRect?.pageNumber);
    if (Number.isInteger(n) && n >= 1 && (node.children || []).some((c) => childMarker(c))) pages.add(n);
    return false;
  });
  const out = new Map();
  for (const n of [...pages].sort((a, b) => a - b)) out.set(n, pdfAnnotationsOnPage(tree, n));
  return out;
}
