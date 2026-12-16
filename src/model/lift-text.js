// MN-13: marks lifted from a printed text sheet, read back through its line map. We printed every line ourselves, so a
// highlighter band, an underline or a bar beside the text is a character range of a known block, never a guess at
// words in a scan. Pure: no DOM, no Roam. Boxes come from the lift result in sheet fractions; the map is in mm.

import { decodeTextMap, fontOf, lineAt, linesBeside, marginOf, rangesInBox, visibleText as printedText } from "./print-text.js";
import { spansOf, visibleText as coreText, wrapSpan } from "../vendor/margin/core/index.js";

const finite = (n) => typeof n === "number" && Number.isFinite(n);
const fracOk = (b) => b && [b.x, b.y, b.w, b.h].every(finite);

// The sheet a lift reads: a decoded map (decodeTextMap), or null when the record holds none.
export const textSheetOf = (record) => (record?.map ? decodeTextMap(record) : record?.lines ? record : null);

// A box in sheet fractions (the lift result's) as { x, y, w, h } in mm.
export const mmOf = (b, sheet) => ({ x: b.x * sheet.w, y: b.y * sheet.h, w: b.w * sheet.w, h: b.h * sheet.h });

const textOf = (texts, id) => {
  if (!texts || id === null || id === undefined) return null;
  const v = typeof texts === "function" ? texts(id) : texts instanceof Map ? texts.get(id) : null;
  const s = typeof v === "string" ? v : v?.text;
  return typeof s === "string" ? s : null;
};

// Ranges of one block that overlap or touch (or are only white space apart, when the text is known) become one.
// Input [{ block, start, end }] in any order; output sorted by first appearance of the block, then start.
export function unionRanges(list, texts = null) {
  const order = new Map();
  for (const r of list || []) if (r && !order.has(r.block)) order.set(r.block, order.size);
  const sorted = (list || []).filter((r) => r && r.end > r.start).map((r) => ({ block: r.block, start: r.start, end: r.end }))
    .sort((a, b) => order.get(a.block) - order.get(b.block) || a.start - b.start);
  const out = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && last.block === r.block) {
      const text = textOf(texts, r.block);
      const gap = r.start <= last.end ? "" : text && text.length >= r.start ? text.slice(last.end, r.start) : null;
      if (r.start <= last.end || (gap !== null && !gap.trim()) || (gap === null && r.start - last.end <= 1)) {
        last.end = Math.max(last.end, r.end);
        continue;
      }
    }
    out.push(r);
  }
  return out;
}

// The text line an underline stroke sits under: a line of the sheet that the stroke overlaps across, whose box holds
// the stroke's middle or ends just above it. The nearest to where an underline is drawn (just under the baseline).
export function lineOver(sheet, box) {
  if (!sheet?.lines || !(box?.w > 0)) return null;
  const cy = box.y + box.h / 2;
  let best = null;
  let dist = Infinity;
  for (const line of sheet.lines) {
    if (line.block === null) continue;
    const [lx, ly, lw, lh] = line.box;
    const over = Math.min(lx + lw, box.x + box.w) - Math.max(lx, box.x);
    if (over < Math.min(box.w, lw) * 0.3) continue;
    const want = ly + lh * 0.9;
    const d = Math.abs(cy - want);
    if (d < lh * 0.75 && d < dist) { dist = d; best = line; }
  }
  return best;
}

// The block ranges one mark of a text sheet stands for: [{ block, start, end }] in printed offsets, words whole.
// result: the lift result (its highlights and strokes); opts: { texts, measure, size } as rangesInBox takes them.
//   highlight: the words under each highlighter band;
//   underline: the words above it (the printed line segment the classifier tied it to, else the line it sits under);
//   sidebar:   the whole lines beside it in the column it stands next to.
export function markRanges(sheet, mark, result, opts = {}) {
  const S = result?.sheet;
  if (!sheet?.lines || !mark || !S || !(S.w > 0) || !(S.h > 0)) return [];
  const parts = [];
  const read = (b) => { for (const r of rangesInBox(sheet, b, opts)) parts.push(r); };
  if (mark.kind === "highlight") {
    const rects = (mark.highlights || []).map((i) => result.highlights?.[i]).filter(fracOk);
    for (const h of rects.length ? rects : [mark.box]) if (fracOk(h)) read(mmOf(h, S));
  } else if (mark.kind === "underline") {
    const segs = (mark.lines || []).filter(fracOk);
    for (const seg of segs) read(mmOf(seg, S));
    if (!parts.length && fracOk(mark.box)) {
      const b = mmOf(mark.box, S);
      const line = lineOver(sheet, b);
      if (line) read({ x: b.x, y: line.box[1], w: b.w, h: line.box[3] });
    }
  } else if (mark.kind === "sidebar") {
    if (fracOk(mark.box)) for (const r of linesBeside(sheet, mmOf(mark.box, S))) parts.push(r);
    if (!parts.length) for (const seg of (mark.lines || []).filter(fracOk)) read(mmOf(seg, S));
  } else return [];
  return unionRanges(parts, opts.texts);
}

const KIND = { highlight: "highlight", underline: "underline", sidebar: "bar" };

// Every highlight, underline and sidebar of a lift result as ranges: [{ markId, kind: "highlight" | "underline" |
// "bar", color, ranges }]. Marks that fall on no printed words are left out.
export function textMarks(sheetIn, result, marks, opts = {}) {
  const sheet = textSheetOf(sheetIn);
  const out = [];
  if (!sheet) return out;
  for (const m of marks || []) {
    if (!KIND[m?.kind]) continue;
    const ranges = markRanges(sheet, m, result, opts);
    if (ranges.length) out.push({ markId: m.id, kind: KIND[m.kind], color: m.color || "", ranges });
  }
  return out;
}

// The lines a margin note sits beside when nothing ties it to a mark: the whole lines of its column its box stands
// next to (at least half their height), else the one line at its middle. [{ block, start, end }].
export function linesBesideNote(sheetIn, box) {
  const sheet = textSheetOf(sheetIn);
  if (!sheet?.lines || !box) return [];
  const got = linesBeside(sheet, box);
  if (got.length) return got;
  const { column } = marginOf(sheet, { x: box.x + box.w / 2, y: box.y + box.h / 2 });
  if (column < 0) return [];
  const line = lineAt(sheet, box.y + box.h / 2, column);
  return line && line.block !== null ? [{ block: line.block, start: line.start, end: line.end }] : [];
}

// The printed words of a range ("" when the text is not known).
export function rangeText(texts, range) {
  const text = textOf(texts, range?.block);
  return text === null ? "" : text.slice(Math.max(0, range.start), Math.max(0, range.end)).replace(/\s+/g, " ").trim();
}

// Where a range lies on the sheet, one box per line it touches: [[x, y, w, h]] mm (for the dialog's preview). Cut in
// proportion to the measured width (texts + measure) or to the character count.
export function rangeBoxes(sheetIn, range, { texts = null, measure = null, size = 0 } = {}) {
  const sheet = textSheetOf(sheetIn);
  const out = [];
  if (!sheet?.lines || !range) return out;
  for (const line of sheet.lines) {
    if (line.block !== range.block) continue;
    const s = Math.max(line.start, range.start);
    const e = Math.min(line.end, range.end);
    if (e <= s) continue;
    const [lx, ly, lw, lh] = line.box;
    const text = textOf(texts, line.block);
    const seg = text && text.length >= line.end ? text.slice(line.start, line.end) : null;
    const font = measure && seg ? fontOf(line.kind, size || 3.7) : null;
    const full = font ? measure(seg, font) || 1 : 0;
    const n = line.end - line.start || 1;
    const xAt = (i) => (font ? lx + (lw * measure(seg.slice(0, i - line.start), font)) / full : lx + (lw * (i - line.start)) / n);
    const x0 = xAt(s);
    out.push([x0, ly, Math.max(0.2, xAt(e) - x0), lh]);
  }
  return out;
}

// ---- margin notes read as an arrow ----
// A note written in line with its arrow often lifts as one arrow: the head drawn next to the print is lost with the
// print, and the note's words then read as the head. A text sheet knows its note margins, so handwriting there that an
// arrow holds is split off as a note, and the arrow ties it to the marked passage at its other end (within
// SPLIT_REACH_MM). Only for text sheets: the lift core and other sheets are untouched. Returns the result (a copy when
// a note was split off).
export const SPLIT_REACH_MM = 8;
const ANCHOR_KINDS = new Set(["highlight", "underline", "sidebar"]);
const pathLen = (pts) => {
  let n = 0;
  for (let i = 1; i < pts.length; i += 1) n += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return n;
};
const ptsBox = (list) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const pts of list) for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return x1 >= x0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
};
const boxDistMm = (p, b) => Math.hypot(Math.max(b.x - p.x, 0, p.x - b.x - b.w), Math.max(b.y - p.y, 0, p.y - b.y - b.h));

export function splitMarginNotes(result, sheetIn) {
  const sheet = textSheetOf(sheetIn);
  const S = result?.sheet;
  if (!result?.ok || !sheet || !S || !(S.w > 0) || !(S.h > 0) || !Array.isArray(result.marks)) return result;
  const margins = sheet.margins || [];
  const inMargin = (p) => margins.some((m) => p.x >= m[0] && p.x <= m[0] + m[2] && p.y >= m[1] && p.y <= m[1] + m[3]);
  const strokes = result.strokes || [];
  const pts = (i) => (strokes[i]?.points || []).filter((p) => finite(p?.x) && finite(p?.y));
  const ranged = result.marks.filter((m) => ANCHOR_KINDS.has(m.kind) && fracOk(m.box));
  const frac = (b) => ({ x: b.x / S.w, y: b.y / S.h, w: b.w / S.w, h: b.h / S.h });
  let split = false;
  const marks = [];
  for (const m of result.marks) {
    const ids = Array.isArray(m?.strokes) ? m.strokes.filter((i) => pts(i).length >= 2) : [];
    if (m?.kind !== "arrow" || m.linksNote || ids.length < 2) { marks.push(m); continue; }
    // The shaft: the stroke whose ends lie furthest apart (a written word can hold more ink than a short shaft).
    const chordOf = (i) => { const p = pts(i); return Math.hypot(p[p.length - 1].x - p[0].x, p[p.length - 1].y - p[0].y); };
    const shaft = ids.reduce((a, b) => (chordOf(b) > chordOf(a) ? b : a));
    const words = ids.filter((i) => {
      if (i === shaft) return false;
      const p = pts(i);
      const b = ptsBox([p]);
      const len = pathLen(p);
      const chord = Math.hypot(p[p.length - 1].x - p[0].x, p[p.length - 1].y - p[0].y);
      return inMargin({ x: b.x + b.w / 2, y: b.y + b.h / 2 }) && (len < 0.5 || chord / len < 0.9);
    });
    if (words.reduce((n, i) => n + pathLen(pts(i)), 0) < 4) { marks.push(m); continue; }
    const nb = ptsBox(words.map(pts));
    const line = pts(shaft);
    const a = line[0];
    const b = line[line.length - 1];
    const [tail, head] = boxDistMm(a, nb) <= boxDistMm(b, nb) ? [a, b] : [b, a];
    if (inMargin(head)) { marks.push(m); continue; }
    let to = null;
    let best = SPLIT_REACH_MM;
    for (const r of ranged) {
      const d = boxDistMm(head, mmOf(r.box, S));
      if (d < best) { best = d; to = r.id; }
    }
    const noteId = `${m.id}n`;
    const rest = ids.filter((i) => !words.includes(i));
    const restBox = ptsBox(rest.map(pts)) || ptsBox([line]);
    marks.push({ id: noteId, kind: "note", color: strokes[words[0]]?.color || m.color || "", box: frac(nb), strokes: words, highlights: [], lines: [],
      tail: null, head: null, from: null, to: null, anchors: to ? [{ mark: to, via: "arrow", by: m.id }] : [], anchor: to, linksNote: null, score: m.score ?? 1 });
    marks.push({ ...m, strokes: rest, box: frac(restBox), tail: { x: tail.x / S.w, y: tail.y / S.h }, head: { x: head.x / S.w, y: head.y / S.h }, from: noteId, to, linksNote: to ? noteId : null });
    split = true;
  }
  return split ? { ...result, marks } : result;
}

// ---- Roam page blocks: printed offsets back to the block string ----
// A page prints each block as PT's visibleText (print-text.js): formatting marks gone, ((refs)) as the words they point
// at. A range of those printed characters maps back to the string through its toSource; an end inside a token that
// printed as several characters (a resolved ((ref))) runs to the end of that token, so a reference is never cut.

// { start, end } in the block string for printed [start, end), or null. opts.resolve as visibleText takes it.
export function sourceRange(string, start, end, { resolve = null } = {}) {
  const src = String(string ?? "");
  const vt = printedText(src, { resolve });
  const n = vt.text.length;
  const s = Math.max(0, Math.min(n, Math.floor(start)));
  const e = Math.max(s, Math.min(n, Math.floor(end)));
  if (e <= s) return null;
  const at = vt.toSource(s);
  let k = e;
  const last = vt.toSource(e - 1);
  while (k < n && vt.toSource(k) === last) k += 1;
  const to = k < n ? vt.toSource(k) : src.length;
  return to > at ? { start: at, end: to } : null;
}

// The words Roam shows for a source range of a block string (the margin-notes core's visibleText, which a quote::
// is matched against), white space squashed.
export function shownQuote(string, start, end) {
  const vt = coreText(String(string ?? ""));
  let out = "";
  for (let k = 0; k < vt.text.length; k += 1) {
    const at = vt.toSource(k);
    if (at >= start && at < end) out += vt.text[k];
  }
  return out.replace(/\s+/g, " ").trim();
}

// Wrap several source ranges of one block string in ^^ ^^, right to left so earlier offsets hold. Ranges that overlap
// or touch join first. A range that overlaps a highlight already there takes it in (one span over both); one that
// lies inside a highlight already there is already done. { string, done: [i], failed: [{ index, reason }] } with i
// the index of the input range.
export function wrapRanges(string, ranges) {
  let s = String(string ?? "");
  const list = (ranges || []).map((r, index) => ({ start: r.start, end: r.end, index })).filter((r) => r.end > r.start).sort((a, b) => a.start - b.start);
  const groups = [];
  for (const r of list) {
    const last = groups[groups.length - 1];
    if (last && r.start <= last.end) { last.end = Math.max(last.end, r.end); last.ids.push(r.index); } else groups.push({ start: r.start, end: r.end, ids: [r.index] });
  }
  const done = [];
  const failed = [];
  for (const g of groups.reverse()) {
    let res = wrapSpan(s, { start: g.start, end: g.end });
    if (!res.ok && res.reason === "overlaps-highlight") {
      const hit = spansOf(s).filter((sp) => sp.start < g.end && sp.end > g.start);
      let a = Math.min(g.start, ...hit.map((sp) => sp.start));
      let b = Math.max(g.end, ...hit.map((sp) => sp.end));
      let t = s;
      // Only the markers go (a colour tag before a span stays, so no offset left of `a` moves).
      for (const sp of hit.slice().sort((x, y) => y.start - x.start)) t = t.slice(0, sp.start) + t.slice(sp.start + 2, sp.end - 2) + t.slice(sp.end);
      b -= 4 * hit.length;
      if (a > t.length) a = t.length;
      res = wrapSpan(t, { start: a, end: b });
    }
    if (res.ok) { s = res.string; done.push(...g.ids); } else if (res.reason === "already-highlighted") done.push(...g.ids);
    else for (const index of g.ids) failed.push({ index, reason: res.reason });
  }
  return { string: s, done: done.sort((x, y) => x - y), failed };
}
