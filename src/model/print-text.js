// MN-12: print text that reflows (a web article, an EPUB chapter, a Roam page) for markup. We break the lines
// ourselves, so every printed line is one known character range of one block, and the sheet record keeps that line
// map: a later lift reads a highlighter band or a margin note through it instead of guessing columns from a scan.
// Pure: no DOM, no Roam. `measure(text, font)` is given (canvas measureText in the browser, a fixed width in tests).
// Units are mm throughout.

import { PAPER_SIZES } from "./lift/index.js";
import { renderMarks } from "./lift/marks.js";
import { contentBox, marginMm } from "./print-sheet.js";

export const TEXT_KINDS = Object.freeze(["p", "h1", "h2", "h3", "li", "quote", "ph"]);
export const TEXT_PAPERS = Object.freeze(["letter", "a4"]);
export const MAX_TEXT_SHEETS = 60;
export const MAX_PAGE_BLOCKS = 2000;
// The font every text sheet is set in. The same stack is measured (canvas) and printed (SVG), on the same machine.
export const TEXT_FAMILY = "Georgia, \"Times New Roman\", Times, serif";
export const LEADING = 1.38;
// Body size in mm: 10.5 pt for one column, 9.5 pt for two.
const BODY = { 1: 3.7, 2: 3.35 };
const STYLE = {
  p: { scale: 1, weight: 400, style: "normal" },
  h1: { scale: 1.5, weight: 700, style: "normal" },
  h2: { scale: 1.28, weight: 700, style: "normal" },
  h3: { scale: 1.1, weight: 700, style: "normal" },
  li: { scale: 1, weight: 400, style: "normal" },
  quote: { scale: 1, weight: 400, style: "italic" },
  ph: { scale: 0.9, weight: 400, style: "italic" },
  title: { scale: 1.75, weight: 700, style: "normal" },
  head: { scale: 1, weight: 400, style: "normal" },
};
const HEAD_SIZE = 2.6;
const HEAD_GAP = 2.5;
const INDENT = 5;
const QUOTE_INDENT = 6;
const BULLET = "•";
// Space after a block and before a heading, in body lines.
const AFTER = 0.45;
const BEFORE_HEADING = 0.7;
// Note margin and gaps (mm). One column: one wide margin; two columns: a narrow margin beside each, on its outer side.
export const NOTE_MARGIN = { 1: 58, 2: 16 };
const NOTE_GAP = { 1: 6, 2: 3 };
const GUTTER = 6;
const SHEET_MARGIN = "narrow";

const r2 = (n) => Math.round(n * 100) / 100;
// Line boxes are kept to 0.1 mm, so the printed sheet and its stored map hold the very same numbers.
const r1 = (n) => Math.round(n * 10) / 10;
const kindOf = (k) => (TEXT_KINDS.includes(k) ? k : "p");

// The layout the dialog chose, with every value clamped. side: "right" | "left" | "outer" (outer: right on the first
// sheet, left on the second, for two-sided printing; two columns have a margin on both sides).
export function normalizeLayout(layout = {}) {
  const paper = TEXT_PAPERS.includes(layout.paper) ? layout.paper : "letter";
  const columns = Number(layout.columns) === 2 ? 2 : 1;
  const side = ["right", "left", "outer"].includes(layout.side) ? layout.side : "right";
  const want = Number(layout.noteMargin);
  const note = Number.isFinite(want) && want >= 0 ? Math.min(columns === 1 ? 90 : 30, want) : NOTE_MARGIN[columns];
  const size = Number(layout.size) > 1.5 && Number(layout.size) < 8 ? Number(layout.size) : BODY[columns];
  return { paper, columns, side, note: r2(note), size: r2(size) };
}

export const fontOf = (kind, size) => {
  const s = STYLE[kind] || STYLE.p;
  return { family: TEXT_FAMILY, size: r2(size * s.scale), weight: s.weight, style: s.style };
};
export const lineHeightOf = (kind, size) => r2(fontOf(kind, size).size * LEADING);

// The boxes of one sheet: head row, text columns, note margins ([x, y, w, h], mm). margins[i] belongs to columns[i].
export function sheetFrame(layout, index = 0) {
  const lay = normalizeLayout(layout);
  const size = PAPER_SIZES[lay.paper];
  const area = contentBox(size, marginMm(SHEET_MARGIN));
  const head = [r2(area.x), r2(area.y), r2(area.w), r2(HEAD_SIZE * 1.4)];
  const top = area.y + head[3] + HEAD_GAP;
  const h = area.y + area.h - top;
  const box = (x, w) => [r2(x), r2(top), r2(w), r2(h)];
  if (lay.columns === 2) {
    const gap = NOTE_GAP[2];
    const w = (area.w - 2 * lay.note - 2 * gap - GUTTER) / 2;
    const c0 = area.x + lay.note + gap;
    const c1 = c0 + w + GUTTER;
    return {
      w: size.w, h: size.h, head,
      columns: [box(c0, w), box(c1, w)],
      margins: [box(area.x, lay.note), box(c1 + w + gap, lay.note)],
    };
  }
  const gap = NOTE_GAP[1];
  const w = area.w - lay.note - gap;
  const right = lay.side === "right" || (lay.side === "outer" && index % 2 === 0);
  return right
    ? { w: size.w, h: size.h, head, columns: [box(area.x, w)], margins: [box(area.x + w + gap, lay.note)] }
    : { w: size.w, h: size.h, head, columns: [box(area.x + lay.note + gap, w)], margins: [box(area.x, lay.note)] };
}

// Words and the white space between them, with offsets. A "\n" inside white space is a hard break.
function tokens(text) {
  const out = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    const space = /\s/.test(text[i]);
    let j = i + 1;
    while (j < n && /\s/.test(text[j]) === space) j += 1;
    out.push({ start: i, end: j, space, hard: space && text.slice(i, j).includes("\n") });
    i = j;
  }
  return out;
}

function measurer(measure, font) {
  const cache = new Map();
  return (s) => {
    let w = cache.get(s);
    if (w === undefined) {
      w = Number(measure(s, font)) || 0;
      if (cache.size < 20000) cache.set(s, w);
    }
    return w;
  };
}

// Greedy lines of one block's text, no wider than `width`: [{ start, end }] (end exclusive, no trailing space).
// A word wider than the line is cut where it fills the line. No hyphenation.
export const breakLines = (text, width, measure, font) => breakWith(String(text ?? ""), width, measurer(measure, font));

function breakWith(str, width, m) {
  const space = m(" ");
  const lines = [];
  let cur = null;
  let gap = 0;
  const cut = (start, end) => {
    // The longest prefix of str[start, end) that fits, at least one character.
    let lo = start + 1;
    let hi = end;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (m(str.slice(start, mid)) <= width) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const begin = (start, end) => {
    let at = start;
    let w = m(str.slice(at, end));
    while (w > width && end - at > 1) {
      const stop = cut(at, end);
      lines.push({ start: at, end: stop });
      at = stop;
      w = m(str.slice(at, end));
    }
    cur = { start: at, end, w };
  };
  for (const t of tokens(str)) {
    if (t.space) {
      if (t.hard && cur) { lines.push({ start: cur.start, end: cur.end }); cur = null; }
      gap = cur ? space : 0;
      continue;
    }
    const w = m(str.slice(t.start, t.end));
    if (cur && cur.w + gap + w <= width) {
      cur.end = t.end;
      cur.w += gap + w;
    } else {
      if (cur) lines.push({ start: cur.start, end: cur.end });
      begin(t.start, t.end);
    }
    gap = 0;
  }
  if (cur) lines.push({ start: cur.start, end: cur.end });
  return lines;
}

// Lays the text out on sheets.
// input: { title, blocks: [{ id, text, kind, level }], layout: { paper, columns, side, noteMargin, size }, measure,
//   maxSheets }
// Returns { layout, sheets: [{ index, w, h, head, columns, margins, lines }], blocks: Map(id -> { text, kind }),
//   total, more }. A line: { box: [x, y, w, h], block (id, null for the title), start, end, col, kind, lead }, where
// `lead` is true on the first line of a list item (it gets the bullet). `more` is true when maxSheets cut the text.
export function layoutText({ title = "", blocks = [], layout = {}, measure, maxSheets = Infinity } = {}) {
  if (typeof measure !== "function") throw new Error("layoutText needs measure(text, font)");
  const lay = normalizeLayout(layout);
  const body = lineHeightOf("p", lay.size);
  const sheets = [];
  const known = new Map();
  let more = false;
  let sheet = null;
  let col = 0;
  let y = 0;
  const open = () => {
    const frame = sheetFrame(lay, sheets.length);
    sheet = { index: sheets.length, ...frame, lines: [] };
    sheets.push(sheet);
    col = 0;
    y = frame.columns[0][1];
  };
  const bottom = () => sheet.columns[col][1] + sheet.columns[col][3];
  const atTop = () => y <= sheet.columns[col][1] + 1e-6;
  // Moves to the next column (or sheet). False when that would pass maxSheets.
  const next = () => {
    if (col + 1 < sheet.columns.length) {
      col += 1;
      y = sheet.columns[col][1];
      return true;
    }
    if (sheets.length >= maxSheets) return false;
    open();
    return true;
  };
  open();
  const measured = new Map();
  const widthFor = (kind, level) => {
    const colW = sheet.columns[0][2];
    let indent = Math.max(0, Math.min(8, Number(level) || 0)) * INDENT;
    if (kind === "quote") indent += QUOTE_INDENT;
    if (kind === "li") indent += m(kind)(`${BULLET} `);
    indent = Math.min(indent, colW * 0.6);
    return { indent, width: Math.max(colW * 0.4, colW - indent) };
  };
  function m(kind) {
    if (!measured.has(kind)) measured.set(kind, measurer(measure, fontOf(kind, lay.size)));
    return measured.get(kind);
  }
  const list = [];
  if (String(title ?? "").trim()) list.push({ id: null, text: String(title).replace(/\s+/g, " ").trim(), kind: "title", level: 0 });
  for (const b of blocks || []) {
    if (!b || b.id === null || b.id === undefined) continue;
    const text = String(b.text ?? "");
    const kind = kindOf(b.kind);
    known.set(String(b.id), { text, kind });
    if (text.trim()) list.push({ id: String(b.id), text, kind, level: Number(b.level) || 0 });
  }
  let stopped = false;
  for (let k = 0; k < list.length && !stopped; k += 1) {
    const b = list[k];
    const lh = lineHeightOf(b.kind, lay.size);
    const { indent, width } = widthFor(b.kind, b.level);
    const lines = breakWith(b.text, width, m(b.kind));
    if (!lines.length) continue;
    const heading = /^h[123]$/.test(b.kind) || b.kind === "title";
    if (heading && !atTop()) y += BEFORE_HEADING * body;
    if (heading) {
      // A heading keeps with the next line: all its lines plus the first line of what follows.
      const after = list[k + 1];
      const tail = after ? lineHeightOf(after.kind, lay.size) : 0;
      if (y + lines.length * lh + tail > bottom() + 1e-6 && !atTop() && !next()) { more = true; break; }
    }
    const mm = m(b.kind);
    for (let i = 0; i < lines.length; i += 1) {
      if (y + lh > bottom() + 1e-6 && !atTop()) {
        if (!next()) { more = true; stopped = true; break; }
      }
      const line = lines[i];
      const c = sheet.columns[col];
      sheet.lines.push({
        box: [r1(c[0] + indent), r1(y), r1(Math.min(width, mm(b.text.slice(line.start, line.end)))), lh],
        block: b.id, start: line.start, end: line.end, col, kind: b.kind, lead: b.kind === "li" && i === 0,
      });
      y += lh;
    }
    y += AFTER * body;
  }
  if (sheets.length && !sheets[sheets.length - 1].lines.length && sheets.length > 1) sheets.pop();
  return { layout: lay, sheets, blocks: known, total: sheets.length, more };
}

// A fixed-width measure for tests and for hosts with no canvas: every character is `em` of the font size wide.
export const monoMeasure = (em = 0.5) => (text, font) => String(text ?? "").length * (Number(font?.size) || 1) * em;

// canvas measureText in the text font: width in mm for a font size in mm (measured at 100 px and scaled).
export function canvasMeasure(doc) {
  let ctx = null;
  try { ctx = doc?.createElement?.("canvas")?.getContext?.("2d") || null; } catch { ctx = null; }
  if (typeof ctx?.measureText !== "function") return null;
  let last = "";
  return (text, font) => {
    const css = `${font.style === "italic" ? "italic " : ""}${font.weight >= 600 ? "700 " : ""}100px ${font.family}`;
    if (css !== last) { ctx.font = css; last = css; }
    return (ctx.measureText(String(text ?? "")).width * font.size) / 100;
  };
}

// ---- the printed sheet -----------------------------------------------------

export const BAND_COLORS = Object.freeze({ yellow: "#f2c94c", green: "#6fcf97", blue: "#7fb2f0", red: "#f28b82", purple: "#c3a6f0", orange: "#f5a65b", pink: "#f4a6c8" });
const BAND_OPACITY = 0.3;
const INK = "#1a1a1a";
const SOFT = "#6b6b6b";
const n2 = (n) => String(Math.round(n * 100) / 100);
const esc = (s) => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const textOf = (blocks, title, line) => {
  if (line.block === null) return String(title ?? "").replace(/\s+/g, " ").trim().slice(line.start, line.end);
  const b = blocks instanceof Map ? blocks.get(line.block) : null;
  return typeof b?.text === "string" ? b.text.slice(line.start, line.end) : null;
};
const baseline = (line, size) => line.box[1] + (line.box[3] - size) / 2 + size * 0.8;
const fontAttrs = (font) => `font-family="${esc(font.family)}" font-size="${n2(font.size)}"${font.weight >= 600 ? " font-weight=\"700\"" : ""}${font.style === "italic" ? " font-style=\"italic\"" : ""}`;

// The running head of a sheet: the title on the left, "n / N" on the right, cut to fit.
export function headStrings(title, index, total, head, measure) {
  const font = fontOf("head", HEAD_SIZE);
  const right = `${index + 1} / ${total}`;
  let left = String(title ?? "").replace(/\s+/g, " ").trim();
  const room = head[2] - measure(right, font) - 6;
  if (measure(left, font) > room) {
    while (left.length > 1 && measure(`${left}…`, font) > room) left = left.slice(0, -1);
    left = `${left.trimEnd()}…`;
  }
  return { left, right };
}

// Highlight bands already on the text, per line of `lines`: [{ x, y, w, h, color }]. marks: [{ block, start, end,
// color }] in block text offsets. Cut inside a line in proportion to the measured width of the words before it.
export function bandRects(lines, blocks, marks, measure, size) {
  const out = [];
  if (!marks?.length) return out;
  const byBlock = new Map();
  for (const mark of marks) {
    const id = mark?.block === null || mark?.block === undefined ? null : String(mark.block);
    if (id === null || !(Number(mark.end) > Number(mark.start))) continue;
    if (!byBlock.has(id)) byBlock.set(id, []);
    byBlock.get(id).push(mark);
  }
  for (const line of lines) {
    const list = line.block === null ? null : byBlock.get(line.block);
    if (!list) continue;
    const text = blocks.get(line.block)?.text ?? "";
    const font = fontOf(line.kind, size);
    const full = measure(text.slice(line.start, line.end), font) || 1;
    const xAt = (i) => line.box[0] + (line.box[2] * measure(text.slice(line.start, i), font)) / full;
    for (const mark of list) {
      const s = Math.max(line.start, Number(mark.start));
      const e = Math.min(line.end, Number(mark.end));
      if (e <= s) continue;
      const x = xAt(s);
      out.push({ x: r2(x), y: r2(line.box[1] + line.box[3] * 0.1), w: r2(xAt(e) - x), h: r2(line.box[3] * 0.8), color: BAND_COLORS[mark.color] ? mark.color : "yellow" });
    }
  }
  return out;
}

// The ink of one sheet's text, without the corner marks: head, bands, bullets, quote rules, lines. `skip` (a Set of
// block ids) leaves those blocks' lines out. Every line is one <text> stretched to its mapped width (textLength), so
// the browser cannot wrap or widen it.
export function textInkSvg({ sheet, total, title, blocks, marks = [], measure, size, head = null, skip = null }) {
  const parts = [];
  const h = head || headStrings(title, sheet.index, total, sheet.head, measure);
  const hf = fontOf("head", HEAD_SIZE);
  const hy = n2(sheet.head[1] + sheet.head[3] * 0.72);
  if (h.left) parts.push(`<text x="${n2(sheet.head[0])}" y="${hy}" ${fontAttrs(hf)} fill="${SOFT}">${esc(h.left)}</text>`);
  parts.push(`<text x="${n2(sheet.head[0] + sheet.head[2])}" y="${hy}" ${fontAttrs(hf)} fill="${SOFT}" text-anchor="end">${esc(h.right)}</text>`);
  const lines = skip?.size ? sheet.lines.filter((l) => l.block === null || !skip.has(l.block)) : sheet.lines;
  for (const band of bandRects(lines, blocks, marks, measure, size)) {
    parts.push(`<rect x="${n2(band.x)}" y="${n2(band.y)}" width="${n2(band.w)}" height="${n2(band.h)}" fill="${BAND_COLORS[band.color]}" fill-opacity="${BAND_OPACITY}"/>`);
  }
  for (const line of lines) {
    const text = textOf(blocks, title, line);
    if (text === null || !text) continue;
    const font = fontOf(line.kind, size);
    const y = n2(baseline(line, font.size));
    if (line.lead) {
      const bw = measure(`${BULLET} `, font);
      parts.push(`<text x="${n2(line.box[0] - bw)}" y="${y}" ${fontAttrs(font)} fill="${INK}">${BULLET}</text>`);
    }
    if (line.kind === "quote") {
      const x = n2(line.box[0] - QUOTE_INDENT / 2);
      parts.push(`<path d="M${x} ${n2(line.box[1])}v${n2(line.box[3])}" stroke="${SOFT}" stroke-width="0.5" fill="none"/>`);
    }
    parts.push(`<text x="${n2(line.box[0])}" y="${y}" ${fontAttrs(font)} fill="${line.kind === "ph" ? SOFT : INK}" textLength="${n2(line.box[2])}" lengthAdjust="spacing" xml:space="preserve">${esc(text)}</text>`);
  }
  return parts.join("");
}

// One printed text sheet: white paper, the text ink, the corner marks and the sheet code.
export function textSheetSvg(plan, index, { id, title = "", marks = [], measure }) {
  const sheet = plan.sheets[index];
  const ink = textInkSvg({ sheet, total: plan.total, title, blocks: plan.blocks, marks, measure, size: plan.layout.size });
  const code = renderMarks({ w: sheet.w, h: sheet.h, id });
  return `<svg xmlns="http://www.w3.org/2000/svg" class="pxd-print-sheet" data-sheet="${esc(id)}" width="${n2(sheet.w)}mm" height="${n2(sheet.h)}mm" viewBox="0 0 ${n2(sheet.w)} ${n2(sheet.h)}"><rect width="${n2(sheet.w)}" height="${n2(sheet.h)}" fill="#fff"/>${ink}${code}</svg>`;
}

// ---- the sheet record (item 3) ---------------------------------------------

// A short hash of a block's text at print time (FNV-1a, 32 bit, base 36): a later lift compares it with the text then.
export function textHash(text) {
  let h = 0x811c9dc5;
  const s = String(text ?? "");
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

const tenth = (n) => Math.round(Number(n) * 10);
const box4 = (b) => b.map(r2);
const titleText = (title) => String(title ?? "").replace(/\s+/g, " ").trim();

// One sheet's line map in the compact form a record keeps (well under 4 KB for a full sheet):
//   col, mar: [[x, y, w, h]] mm; head: [x, y, w, h]; hs: [left, right] running head strings;
//   b: [[id, hash, kind, lineHeight]] the blocks on this sheet ("" is the title);
//   l: [[x, y, w, blockIndex, start, length, lead?]] x, y, w in tenths of a mm;
//   hl: [[blockIndex, start, end, color]] the highlight bands printed under the text.
export function encodeTextMap(plan, index, { title = "", marks = [], measure } = {}) {
  const sheet = plan.sheets[index];
  const size = plan.layout.size;
  const ids = new Map();
  const b = [];
  const indexOf = (line) => {
    const key = line.block === null ? "" : line.block;
    if (!ids.has(key)) {
      ids.set(key, b.length);
      const text = key === "" ? titleText(title) : plan.blocks.get(key)?.text ?? "";
      b.push([key, textHash(text), line.kind, lineHeightOf(line.kind, size)]);
    }
    return ids.get(key);
  };
  const l = sheet.lines.map((line) => {
    const row = [tenth(line.box[0]), tenth(line.box[1]), tenth(line.box[2]), indexOf(line), line.start, line.end - line.start];
    if (line.lead) row.push(1);
    return row;
  });
  const hl = [];
  for (const mark of marks || []) {
    const key = mark?.block === null || mark?.block === undefined ? null : String(mark.block);
    if (key === null || !ids.has(key) || !(Number(mark.end) > Number(mark.start))) continue;
    hl.push([ids.get(key), Number(mark.start), Number(mark.end), BAND_COLORS[mark.color] ? mark.color : "yellow"]);
  }
  const hs = typeof measure === "function" ? headStrings(title, index, plan.total, sheet.head, measure) : { left: titleText(title), right: `${index + 1} / ${plan.total}` };
  return { v: 1, col: sheet.columns.map(box4), mar: sheet.margins.map(box4), head: box4(sheet.head), hs: [hs.left, hs.right], b, l, ...(hl.length ? { hl } : {}) };
}

const arr = (v) => (Array.isArray(v) ? v : []);
const quad = (v) => Array.isArray(v) && v.length === 4 && v.every((n) => Number.isFinite(Number(n))) ? v.map(Number) : null;

// A record's map back as a sheet: { index, w, h, head, hs, columns, margins, blocks: [{ id, hash, kind, lh }], lines:
// [{ box, block, start, end, col, kind, lead }], marks: [{ block, start, end, color }] }. null when it is not a map.
export function decodeTextMap(record) {
  const map = record?.map;
  if (!map || typeof map !== "object" || !Array.isArray(map.l)) return null;
  const columns = arr(map.col).map(quad).filter(Boolean);
  if (!columns.length) return null;
  const blocks = arr(map.b).map((e) => ({ id: e?.[0] === "" ? null : String(e?.[0] ?? ""), hash: String(e?.[1] ?? ""), kind: TEXT_KINDS.includes(e?.[2]) || e?.[2] === "title" ? e[2] : "p", lh: Number(e?.[3]) || 0 }));
  const colOf = (x) => {
    let best = 0;
    columns.forEach((c, i) => { if (x >= c[0] - 0.05) best = i; });
    return best;
  };
  const lines = [];
  for (const row of map.l) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const b = blocks[Number(row[3])];
    if (!b) continue;
    const x = Number(row[0]) / 10;
    const start = Number(row[4]);
    lines.push({ box: [x, Number(row[1]) / 10, Number(row[2]) / 10, b.lh], block: b.id, start, end: start + Number(row[5]), col: colOf(x), kind: b.kind, lead: row[6] === 1 });
  }
  const marks = arr(map.hl).map((h) => ({ block: blocks[Number(h?.[0])]?.id ?? null, start: Number(h?.[1]), end: Number(h?.[2]), color: String(h?.[3] || "yellow") })).filter((m) => m.block !== null);
  return {
    index: 0, w: Number(record.w), h: Number(record.h), head: quad(map.head) || [0, 0, 0, 0], hs: arr(map.hs).map(String),
    columns, margins: arr(map.mar).map(quad).filter(Boolean), blocks, lines, marks,
  };
}

// The fields of the sheet record a text sheet adds (print-sheet sheetRecord kind "text").
// source: { kind: "web" | "epub" | "page", uid, chapter?, href?, url?, title?, offsets? }.
export function textRecordFields(plan, index, { source, title = "", marks = [], measure } = {}) {
  return {
    source: { ...source },
    layout: { ...plan.layout },
    map: encodeTextMap(plan, index, { title, marks, measure }),
  };
}

// ---- the original a lift compares the photo with (item 4) ---------------------

// A text sheet as printed, without its marks, rebuilt from its record and the text as it is now. `now`: Map or list
// of { id, text } (the source's blocks today) and the title today. A block whose text no longer hashes to what was
// printed (or that is gone) is left out and named in `changed`, so a lift can send its marks to a "place by hand"
// list instead of reading them against other words. { svg, changed: [id], titleChanged } ; svg "" when the record
// has no map.
export function textOriginalSvg(record, now, { title = "", measure } = {}) {
  const sheet = decodeTextMap(record);
  if (!sheet || typeof measure !== "function") return { svg: "", changed: [], titleChanged: false };
  const texts = new Map();
  for (const entry of now instanceof Map ? now.entries() : (now || []).map((b) => [b?.id, b])) {
    const [id, value] = entry;
    if (id === null || id === undefined) continue;
    texts.set(String(id), typeof value === "string" ? value : String(value?.text ?? ""));
  }
  const blocks = new Map();
  const changed = [];
  const skip = new Set();
  let titleChanged = false;
  for (const b of sheet.blocks) {
    if (b.id === null) {
      titleChanged = textHash(titleText(title)) !== b.hash;
      continue;
    }
    const text = texts.get(b.id);
    if (typeof text === "string" && textHash(text) === b.hash) blocks.set(b.id, { text, kind: b.kind });
    else { changed.push(b.id); skip.add(b.id); }
  }
  const lines = titleChanged ? sheet.lines.filter((l) => l.block !== null) : sheet.lines;
  const size = Number(record.layout?.size) || normalizeLayout(record.layout).size;
  const ink = textInkSvg({
    sheet: { ...sheet, lines }, total: 1, title: titleText(title), blocks, marks: sheet.marks.filter((m) => !skip.has(m.block)), measure, size,
    head: { left: sheet.hs[0] ?? "", right: sheet.hs[1] ?? "" }, skip,
  });
  const w = n2(sheet.w);
  const h = n2(sheet.h);
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#fff"/>${ink}</svg>`, changed, titleChanged };
}

// ---- reading the map (item 5): what a lift asks of a text sheet ---------------
// `sheet` is a layout sheet (layoutText().sheets[i]), a decoded record (decodeTextMap) or a record with a map. Boxes
// are [x, y, w, h] or { x, y, w, h } in sheet mm.

const sheetOf = (s) => (s?.map ? decodeTextMap(s) : s);
const boxOf = (b) => (Array.isArray(b) ? { x: b[0], y: b[1], w: b[2], h: b[3] } : { x: Number(b?.x), y: Number(b?.y), w: Number(b?.w), h: Number(b?.h) });
const textFor = (texts, id) => {
  if (!texts || id === null) return null;
  const v = typeof texts === "function" ? texts(id) : texts instanceof Map ? texts.get(id) : null;
  const s = typeof v === "string" ? v : v?.text;
  return typeof s === "string" ? s : null;
};
// How much of a line's height a box covers (0..1).
const cover = (line, b) => Math.max(0, Math.min(line.box[1] + line.box[3], b.y + b.h) - Math.max(line.box[1], b.y)) / (line.box[3] || 1);
// A band drawn a little high or low still reads the line it covers most of: at least LINE_COVER of its height.
export const LINE_COVER = 0.3;

// Consecutive ranges of one block join when the first runs to the end of its line and the next starts its next line.
function joinRanges(parts) {
  const out = [];
  for (const p of parts) {
    const last = out[out.length - 1];
    if (last && last.block === p.block && last.lineEnd === last.end && p.start === p.lineStart && p.prevEnd === last.end) {
      last.end = p.end;
      last.lineEnd = p.lineEnd;
    } else out.push({ ...p });
  }
  return out.map(({ block, start, end }) => ({ block, start, end }));
}

// The previous line of the same block (in reading order), for joining.
function prevEnds(lines) {
  const last = new Map();
  return lines.map((l) => {
    const prev = last.has(l.block) ? last.get(l.block) : -1;
    last.set(l.block, l.end);
    return prev;
  });
}

// The block ranges a highlighter box covers: [{ block, start, end }]. Inside a line the cut is proportional (to the
// measured width of the text before it when `measure` and the texts are given, else to the character count) and
// snapped to whole words: a word is in when its middle is inside the box. Several lines give several ranges, joined
// when they touch. opts: { texts: Map(id -> text) | (id) => text, measure, size }. Title lines are never returned.
export function rangesInBox(sheetIn, boxIn, { texts = null, measure = null, size = 0 } = {}) {
  const sheet = sheetOf(sheetIn);
  const b = boxOf(boxIn);
  if (!sheet?.lines || !(b.w > 0) || !(b.h > 0)) return [];
  const prev = prevEnds(sheet.lines);
  const parts = [];
  sheet.lines.forEach((line, k) => {
    if (line.block === null || cover(line, b) < LINE_COVER) return;
    const [lx, , lw] = line.box;
    if (lx + lw < b.x || lx > b.x + b.w) return;
    const text = textFor(texts, line.block);
    const n = line.end - line.start;
    const s = text && text.length >= line.end ? text.slice(line.start, line.end) : null;
    const font = measure && s ? fontOf(line.kind, size || 3.7) : null;
    const full = font ? measure(s, font) || 1 : 0;
    const xAt = (i) => (font ? lx + (lw * measure(s.slice(0, i), font)) / full : lx + (lw * i) / n);
    const words = s ? [...s.matchAll(/\S+/g)].map((m) => [m.index, m.index + m[0].length]) : Array.from({ length: n }, (_, i) => [i, i + 1]);
    let lo = -1;
    let hi = -1;
    for (const [ws, we] of words) {
      const mid = (xAt(ws) + xAt(we)) / 2;
      if (mid < b.x || mid > b.x + b.w) continue;
      if (lo < 0) lo = ws;
      hi = we;
    }
    if (lo < 0) return;
    parts.push({ block: line.block, start: line.start + lo, end: line.start + hi, lineStart: line.start, lineEnd: line.end, prevEnd: prev[k] });
  });
  return joinRanges(parts);
}

// The column a box or point sits beside: inside a column that column, inside a margin its column, else the nearest
// column by horizontal distance.
function columnBeside(sheet, x) {
  const inCol = sheet.columns.findIndex((c) => x >= c[0] && x <= c[0] + c[2]);
  if (inCol >= 0) return inCol;
  const inMar = sheet.margins.findIndex((m) => x >= m[0] && x <= m[0] + m[2]);
  if (inMar >= 0) return inMar;
  let best = 0;
  let dist = Infinity;
  sheet.columns.forEach((c, i) => {
    const d = x < c[0] ? c[0] - x : x - (c[0] + c[2]);
    if (d < dist) { dist = d; best = i; }
  });
  return best;
}

// The whole lines a side bar (a mark beside the text, in a margin or the gutter) stands next to: [{ block, start, end }]
// over the lines of the column it is beside whose height it covers at least half of, joined per block.
export function linesBeside(sheetIn, boxIn) {
  const sheet = sheetOf(sheetIn);
  const b = boxOf(boxIn);
  if (!sheet?.lines || !(b.h > 0)) return [];
  const col = columnBeside(sheet, b.x + (b.w > 0 ? b.w / 2 : 0));
  const prev = prevEnds(sheet.lines);
  const parts = [];
  sheet.lines.forEach((line, k) => {
    if (line.block === null || line.col !== col || cover(line, b) < 0.5) return;
    parts.push({ block: line.block, start: line.start, end: line.end, lineStart: line.start, lineEnd: line.end, prevEnd: prev[k] });
  });
  return joinRanges(parts);
}

// Which note margin and which column a point belongs to: { margin: index | -1 (not in a margin), column }.
// margins[i] belongs to columns[i].
export function marginOf(sheetIn, point) {
  const sheet = sheetOf(sheetIn);
  const p = Array.isArray(point) ? { x: point[0], y: point[1] } : point;
  if (!sheet?.columns?.length || !Number.isFinite(p?.x) || !Number.isFinite(p?.y)) return { margin: -1, column: -1 };
  const margin = (sheet.margins || []).findIndex((m) => p.x >= m[0] && p.x <= m[0] + m[2] && p.y >= m[1] && p.y <= m[1] + m[3]);
  return { margin, column: margin >= 0 ? margin : columnBeside(sheet, p.x) };
}

// The line of `column` at height y: the one whose box holds y, else the nearest within half a line; null when none.
export function lineAt(sheetIn, y, column = 0) {
  const sheet = sheetOf(sheetIn);
  if (!sheet?.lines || !Number.isFinite(y)) return null;
  let best = null;
  let dist = Infinity;
  for (const line of sheet.lines) {
    if (line.col !== column) continue;
    const top = line.box[1];
    const bottomY = top + line.box[3];
    if (y >= top && y < bottomY) return line;
    const d = y < top ? top - y : y - bottomY;
    if (d < dist && d <= line.box[3] / 2) { dist = d; best = line; }
  }
  return best;
}

// ---- sources (item 6): web article, EPUB chapter, Roam page as layout blocks ------------
// Each returns { title, blocks: [{ id, text, kind, level }], marks: [{ block, start, end, color }] }.

const squashSpace = (s) => String(s ?? "").replace(/[\s ]+/g, " ").trim();
const BOLD_ROW = /^\*\*([\s\S]+)\*\*$/;

// A web article: one block per readable paragraph, id `p<index>` (the paragraph index the web card uses). A stored
// heading row (`**text**`) prints as a heading without the stars. Highlights (quotes) are found by their first match.
export function webTextBlocks({ title = "", paragraphs = [], highlights = [] } = {}) {
  const blocks = [];
  (paragraphs || []).forEach((p, i) => {
    const raw = String(typeof p === "string" ? p : p?.text ?? "").replace(/​/g, "");
    const bold = BOLD_ROW.exec(raw.trim());
    blocks.push({ id: `p${i}`, text: bold ? bold[1].trim() : raw, kind: bold ? "h2" : "p", level: 0 });
  });
  const marks = [];
  for (const hl of highlights || []) {
    const quote = squashSpace(hl?.quote).toLowerCase();
    if (!quote) continue;
    for (const b of blocks) {
      const at = b.text.toLowerCase().indexOf(quote);
      if (at < 0) continue;
      marks.push({ block: b.id, start: at, end: at + quote.length, color: hl.color || "yellow" });
      break;
    }
  }
  return { title: squashSpace(title), blocks, marks };
}

const EPUB_KIND = { h1: "h1", h2: "h2", h3: "h3", h4: "h3", h5: "h3", h6: "h3", li: "li", blockquote: "quote" };

// An EPUB chapter (parseEpubBytes().chapter(i)): one block per text block, id `b<index>` (its index in
// chapter.blocks; block offset + chapter.blocks[i].start is the chapter offset EPUB highlights keep). `ranges`:
// [{ start, end, color }] in chapter text offsets (locateHighlightInChapter), split over the blocks they cross.
export function epubTextBlocks(chapter, ranges = []) {
  const blocks = [];
  const spans = [];
  (chapter?.blocks || []).forEach((b, i) => {
    if (b?.tag === "img" || typeof b?.text !== "string" || !b.text) return;
    blocks.push({ id: `b${i}`, text: b.text, kind: EPUB_KIND[b.tag] || "p", level: 0 });
    spans.push({ id: `b${i}`, start: Number(b.start) || 0, end: Number(b.end) || 0 });
  });
  const marks = [];
  for (const r of ranges || []) {
    for (const s of spans) {
      const start = Math.max(s.start, Number(r.start));
      const end = Math.min(s.end, Number(r.end));
      if (end > start) marks.push({ block: s.id, start: start - s.start, end: end - s.start, color: r.color || "yellow" });
    }
  }
  return { title: squashSpace(chapter?.title), blocks, marks };
}

// ---- Roam block strings as the words on paper ----

const PLACEHOLDER = [
  [/^\s*```/, "[code block]"],
  [/^\s*\{\{\s*(?:\[\[)?(?:embed|embed-path|embed-children)(?:\]\])?\s*:/i, "[embed]"],
  [/^\s*\{\{\s*(?:\[\[)?query(?:\]\])?\s*:/i, "[query]"],
  [/^\s*\{\{\s*(?:\[\[)?(?:table|kanban|diagram|mentions|roam\/render|pdf|video|youtube|iframe)(?:\]\])?\b/i, "[component]"],
  [/^\s*!\[[^\]]*\]\([^)]*\)\s*$/, "[image]"],
  [/^\s*:q\s/i, "[query]"],
];

// A block that prints as one placeholder line (code, embed, query, component, picture): its words, else null.
export function placeholderOf(string) {
  for (const [re, label] of PLACEHOLDER) if (re.test(String(string ?? ""))) return label;
  return null;
}

// The words of a Roam block string as printed, with a way back to the string: { text, toSource(offset), marks }.
// Formatting marks go (** __ ~~ ^^), page links keep their words ([[Tea]] -> Tea, #[[Green tea]] -> #Green tea),
// [alias](target) keeps the alias, ((uid)) becomes `resolve(uid)` (or "[ref]"), {{[[TODO]]}} / {{[[DONE]]}} become
// ☐ / ☑ and other inline {{…}} "[…]". `marks` are the ^^highlights^^, in printed offsets. toSource(i) gives the
// string offset of printed character i (an offset at the end maps to the end of the last token).
export function visibleText(string, { resolve = null } = {}) {
  const src = String(string ?? "");
  let text = "";
  const map = [];
  const marks = [];
  let hlStart = -1;
  const emit = (s, at) => { for (const ch of s) { text += ch; map.push(at); } };
  let i = 0;
  while (i < src.length) {
    const rest = src.slice(i);
    let m;
    if (rest.startsWith("^^")) {
      if (hlStart < 0) hlStart = text.length;
      else { if (text.length > hlStart) marks.push({ start: hlStart, end: text.length, color: "yellow" }); hlStart = -1; }
      i += 2;
    } else if (rest.startsWith("**") || rest.startsWith("__") || rest.startsWith("~~")) {
      i += 2;
    } else if ((m = /^\{\{\s*(?:\[\[)?(TODO|DONE)(?:\]\])?\s*\}\}\s?/.exec(rest))) {
      emit(m[1] === "DONE" ? "☑ " : "☐ ", i);
      i += m[0].length;
    } else if ((m = /^\{\{[^{}]*\}\}/.exec(rest))) {
      emit("[…]", i);
      i += m[0].length;
    } else if ((m = /^\(\(([\w-]{9,})\)\)/.exec(rest))) {
      let words = "";
      try { words = typeof resolve === "function" ? squashSpace(resolve(m[1])) : ""; } catch { words = ""; }
      emit(words ? visibleText(words).text : "[ref]", i);
      i += m[0].length;
    } else if ((m = /^!\[([^\]]*)\]\([^)]*\)/.exec(rest))) {
      emit(m[1] ? `[image: ${m[1]}]` : "[image]", i);
      i += m[0].length;
    } else if ((m = /^\[([^\]\n]*)\]\((?:\(\([\w-]+\)\)|\[\[[^\]]*\]\]|[^)\s]+)\)/.exec(rest))) {
      const inner = visibleText(m[1], { resolve });
      for (let k = 0; k < inner.text.length; k += 1) { text += inner.text[k]; map.push(i + 1 + inner.toSource(k)); }
      i += m[0].length;
    } else if ((m = /^#\[\[([^\]]*)\]\]/.exec(rest))) {
      text += "#";
      map.push(i);
      for (let k = 0; k < m[1].length; k += 1) { text += m[1][k]; map.push(i + 3 + k); }
      i += m[0].length;
    } else if (rest.startsWith("[[") || rest.startsWith("]]")) {
      i += 2;
    } else {
      text += src[i];
      map.push(i);
      i += 1;
    }
  }
  if (hlStart >= 0 && text.length > hlStart) marks.push({ start: hlStart, end: text.length, color: "yellow" });
  const toSource = (k) => {
    const n = Math.max(0, Math.min(text.length, Math.floor(Number(k) || 0)));
    if (n < text.length) return map[n];
    return src.length;
  };
  return { text, toSource, marks };
}

// A Roam page outline (host.pageOutline: [{ uid, string, heading?, children }]) as blocks, depth first, indent by
// depth, at most `limit` blocks. Ranges in the map are in printed offsets (visibleText of the block string).
export function pageTextBlocks({ title = "", blocks = [], limit = MAX_PAGE_BLOCKS, resolve = null } = {}) {
  const out = [];
  const marks = [];
  let more = false;
  const walk = (list, depth) => {
    for (const b of list || []) {
      if (out.length >= limit) { more = true; return; }
      const uid = String(b?.uid ?? "");
      if (!uid) continue;
      const string = String(b?.string ?? "");
      const ph = placeholderOf(string);
      if (ph) out.push({ id: uid, text: ph, kind: "ph", level: depth });
      else {
        const vis = visibleText(string, { resolve });
        const heading = Number(b?.heading);
        const kind = heading === 1 ? "h1" : heading === 2 ? "h2" : heading === 3 ? "h3" : "p";
        out.push({ id: uid, text: vis.text, kind, level: depth });
        for (const mk of vis.marks) marks.push({ block: uid, ...mk });
      }
      walk(b?.children, depth + 1);
      if (out.length >= limit && more) return;
    }
  };
  walk(blocks, 0);
  return { title: squashSpace(title), blocks: out, marks, more };
}
