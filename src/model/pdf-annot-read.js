// HEP-11. The read side of PDF pen notes and typed notes: what a highlight tree holds on one page. Kept apart from
// the write side (pdf-annotate.js, part of the reader piece) so a clipping can paint the same notes without it.

import { plainKeys } from "./schema.js";

export const ANNOT_COLORS = ["yellow", "red", "green", "blue", "purple"];
export const ANNOT_HEX = { yellow: "#e0a800", red: "#d9363e", green: "#29a35a", blue: "#2f6fde", purple: "#8a4fd6" };
export const INK_KEY = "plexus-ink";
export const NOTE_KEY = "plexus-note";
// The text of the block that holds lifted or drawn ink until the user types over it. One rule for every writer
// (the PDF pen, the PDF lift, the text-sheet lift) and for Remove ink, which deletes only a block still saying it.
export const inkMarkerString = (n) => `\u270e Ink \u00b7 ${n} stroke${n === 1 ? "" : "s"}`;
export function isInkMarker(s) {
  const m = typeof s === "string" ? /^\u270e Ink \u00b7 (\d+) stroke/.exec(s) : null;
  return Boolean(m) && s === inkMarkerString(Number(m[1]));
}
// Ink is stored in page space: 0..INK_SPACE on both axes, so it redraws at any zoom.
export const INK_SPACE = 1000;

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const clamp01 = (v) => Math.min(1, Math.max(0, v));

export function annotColor(name) {
  return ANNOT_COLORS.includes(name) ? name : "yellow";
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

const PATH_RE = /^M[0-9.\s-]+(L[0-9.\s-]+)?$/;
// Only M/L commands with numbers: anything else in a stored prop is dropped before it reaches the DOM.
export function safeInkPath(d) {
  return typeof d === "string" && d.length <= 60000 && PATH_RE.test(d) ? d : "";
}

export function recordOf(props) {
  if (!isObject(props)) return null;
  const flat = plainKeys(props);
  const raw = flat["pdf-highlight"];
  return isObject(raw) ? raw : null;
}

export function walkHighlights(nodes, visit, depth = 0) {
  if (!Array.isArray(nodes) || depth > 6) return;
  for (const node of nodes) {
    if (!isObject(node)) continue;
    if (visit(node) === false) continue;
    walkHighlights(node.children, visit, depth + 1);
  }
}

export function childMarker(node) {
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
  walkHighlights(tree, (node) => {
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
