// MN-13 item 6: generated photos of a printed text sheet. The sheet is laid out by print-text (the line map a real
// print records), each printed character drawn as glyph strokes where the map puts it; highlighter bands, underlines
// and handwritten notes with arrows go over known word ranges. makePhoto (lift-synth) adds the camera warp, blur, noise
// and JPEG of the L-series. Made-up neutral text only.
import { encodeTextMap, layoutText, monoMeasure } from "../../src/model/print-text.js";
import { textSheetOf } from "../../src/model/lift-text.js";
import { makePhoto, originalRenderer, rng } from "./lift-synth.js";

export const TEXT_MEASURE = monoMeasure(0.5);
const WORDS = ["tea", "leaves", "steep", "slowly", "in", "water", "that", "has", "just", "come", "off", "the", "boil", "and",
  "a", "colour", "deepens", "minute", "by", "cup", "bridge", "river", "stone", "arch", "carries", "road", "across", "cable",
  "tower", "span", "deck", "pier", "kettle", "green", "black", "pot", "warm", "morning", "cold", "light"];
const PRINT = [22, 22, 26];
const INK = [25, 25, 35];
// Glyph strokes in a unit x-height box (as lift-synth's, a few shapes).
const GLYPHS = [
  [[0, 0, 0.18, 1], [0, 0, 1, 0.16], [0.82, 0, 0.18, 1]],
  [[0, 0, 0.18, 1], [0.82, 0, 0.18, 1], [0, 0, 1, 0.16], [0, 0.84, 1, 0.16]],
  [[0.4, -0.55, 0.2, 1.55]],
  [[0, 0, 0.18, 1], [0, 0, 1, 0.16], [0, 0.44, 1, 0.14], [0, 0.84, 1, 0.16]],
  [[0, 0, 0.18, 1], [0, 0, 1, 0.16], [0, 0.84, 1, 0.16]],
  [[0, 0, 0.18, 1.5], [0, 0, 1, 0.16], [0.82, 0, 0.18, 0.6], [0, 0.5, 1, 0.14]],
];

const sample = (fn, len, step = 0.25) => {
  const n = Math.max(2, Math.ceil(len / step));
  const pts = [];
  for (let i = 0; i <= n; i += 1) pts.push(fn(i / n));
  return pts;
};

// The sheet: { desc (lift-synth's shape), record, sheet (decoded map), texts (Map block -> text), lines (body lines with
// words: [{ x0, x1, start, end }], base, top, bottom) }.
export function textSheet(seed) {
  const R = rng(seed * 6151 + 29);
  const blocks = [];
  for (let i = 0; i < 6; i += 1) {
    const n = 30 + Math.floor(R() * 30);
    blocks.push({ id: `blk${String(seed).padStart(3, "0")}${String(i).padStart(3, "0")}`, text: Array.from({ length: n }, () => WORDS[Math.floor(R() * WORDS.length)]).join(" "), kind: "p" });
  }
  const title = "Notes on tea and bridges";
  const plan = layoutText({ title, blocks, layout: { paper: "letter" }, measure: TEXT_MEASURE });
  const s0 = plan.sheets[0];
  const record = { w: s0.w, h: s0.h, layout: plan.layout, map: encodeTextMap(plan, 0, { title, measure: TEXT_MEASURE }) };
  const sheet = textSheetOf(record);
  const texts = new Map(blocks.map((b) => [b.id, b.text]));
  const rects = [];
  const lines = [];
  for (const line of sheet.lines) {
    const text = line.block === null ? title : texts.get(line.block) || "";
    const seg = text.slice(line.start, line.end);
    if (!seg.length) continue;
    const [x, y, w, h] = line.box;
    const size = h / 1.38;
    const base = y + (h - size) / 2 + 0.8 * size;
    const xh = 0.5 * size;
    const cw = w / seg.length;
    const words = [];
    let ws = -1;
    for (let i = 0; i <= seg.length; i += 1) {
      const ch = seg[i];
      if (ch && ch !== " ") {
        if (ws < 0) ws = i;
        for (const [gx, gy, gw, gh] of GLYPHS[(ch.charCodeAt(0) * 7 + i) % GLYPHS.length]) {
          rects.push(x + i * cw + 0.08 * cw + gx * cw * 0.8, base - xh + gy * xh, Math.max(0.25, gw * cw * 0.8), Math.max(0.25, gh * xh));
        }
      } else if (ws >= 0) {
        words.push({ x0: x + ws * cw, x1: x + i * cw, start: line.start + ws, end: line.start + i });
        ws = -1;
      }
    }
    if (line.block !== null) lines.push({ block: line.block, top: base - xh * 1.6, base, bottom: base + xh * 0.6, xh, words, line });
  }
  const desc = { sheet: { w: s0.w, h: s0.h, id: 1 + Math.floor(R() * ((1 << 20) - 2)) }, rects: Float32Array.from(rects), lines, figure: null, highlights: [], pens: [], table: null, marks: [] };
  return { desc, record, sheet, texts, lines, R };
}

// One case: `count` highlights (some running over a line end), `notes` handwritten notes in the right margin, each with
// an arrow to a highlight that ends its line; truth: { highlights: [{ block, start, end, line }], notes: [{ box, anchor }] }.
export function textCase(seed, { count = 5, notes = 0, underlines = 0, long = 1800 } = {}) {
  const t = textSheet(seed);
  const { desc, lines, R } = t;
  const truth = { highlights: [], underlines: [], notes: [] };
  const used = new Set();
  const free = (k) => !used.has(k) && !used.has(k - 1) && !used.has(k + 1) && !used.has(k + 2) && !used.has(k - 2);
  const colors = ["yellow", "green", "blue", "pink"];
  const pick = (want) => {
    for (let tries = 0; tries < 200; tries += 1) {
      const k = 1 + Math.floor(R() * (lines.length - 3));
      if (free(k) && want(k)) return k;
    }
    return -1;
  };
  const band = (ln, a, b, color) => {
    const j = () => (R() - 0.5) * 0.6;
    desc.highlights.push({ color, x0: ln.words[a].x0 - 0.8 + j(), x1: ln.words[b].x1 + 0.8 + j(), y0: ln.base - ln.xh * 1.9, y1: ln.base + ln.xh * 0.75, wobble: R() * 1000 });
  };
  // Highlights that end their line, for notes to point at; then the rest.
  const ends = [];
  for (let i = 0; i < count; i += 1) {
    const forNote = i < notes;
    const k = pick((k) => lines[k].words.length >= 6 && (forNote || lines[k + 1].block === lines[k].block));
    if (k < 0) break;
    used.add(k);
    const ln = lines[k];
    const color = colors[Math.floor(R() * colors.length)];
    const last = ln.words.length - 1;
    if (forNote) {
      const a = last - 1 - Math.floor(R() * 3);
      band(ln, a, last, color);
      truth.highlights.push({ block: ln.block, start: ln.words[a].start, end: ln.words[last].end, color });
      ends.push({ k, ln, h: truth.highlights.length - 1 });
    } else if (R() < 0.3 && lines[k + 1].block === ln.block && lines[k + 1].words.length >= 3) {
      // Over the line end: the tail of this line and the head of the next, one mark.
      used.add(k + 1);
      const a = last - Math.floor(R() * 2);
      const nx = lines[k + 1];
      const b = Math.floor(R() * 2);
      band(ln, a, last, color);
      band(nx, 0, b, color);
      truth.highlights.push({ block: ln.block, start: ln.words[a].start, end: nx.words[b].end, color, two: true });
    } else {
      const a = Math.floor(R() * (ln.words.length - 4));
      const b = Math.min(last, a + Math.floor(R() * 4));
      band(ln, a, b, color);
      truth.highlights.push({ block: ln.block, start: ln.words[a].start, end: ln.words[b].end, color });
    }
  }
  for (let i = 0; i < underlines; i += 1) {
    const k = pick((k) => lines[k].words.length >= 6);
    if (k < 0) break;
    used.add(k);
    const ln = lines[k];
    const a = Math.floor(R() * (ln.words.length - 4));
    const b = a + 1 + Math.floor(R() * 2);
    const x0 = ln.words[a].x0;
    const x1 = ln.words[b].x1;
    desc.pens.push({ color: [185, 30, 40], width: 0.6, points: sample((u) => ({ x: x0 + (x1 - x0) * u, y: ln.base + 1.3 + 0.2 * Math.sin(u * 9) }), x1 - x0) });
    truth.underlines.push({ block: ln.block, start: ln.words[a].start, end: ln.words[b].end });
  }
  // Notes: two handwritten words in the right margin beside the line of their highlight, an arrow to its end.
  const mar = t.sheet.margins[0];
  for (const e of ends) {
    const y = (e.ln.top + e.ln.bottom) / 2;
    const x0 = mar[0] + 14 + R() * 6;
    const ids = [];
    let x = x0;
    for (let wd = 0; wd < 2; wd += 1) {
      const len = 5 + R() * 3;
      const om = 1.9 + R() * 0.4;
      const ph = R() * 6;
      const xs = x;
      desc.pens.push({ color: INK, width: 0.5, points: sample((s) => {
        const u = s * len;
        return { x: xs + u - 0.75 * Math.sin(om * u), y: y - 1.15 * Math.cos(om * u) - 1.4 * Math.max(0, Math.sin(u * 0.9 + ph)) ** 8 + 0.2 * Math.sin(u * 2.3 + ph) };
      }, len * 4, 0.15) });
      ids.push(desc.pens.length - 1);
      x += len + 2;
    }
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const id of ids) for (const p of desc.pens[id].points) { bx0 = Math.min(bx0, p.x); by0 = Math.min(by0, p.y); bx1 = Math.max(bx1, p.x); by1 = Math.max(by1, p.y); }
    const tail = { x: bx0 - 2, y: (by0 + by1) / 2 };
    const head = { x: e.ln.words[e.ln.words.length - 1].x1 + 1.8, y };
    desc.pens.push({ color: INK, width: 0.6, points: sample((s) => ({ x: tail.x + (head.x - tail.x) * s, y: tail.y + (head.y - tail.y) * s + 0.6 * Math.sin(s * 3.14) }), Math.hypot(head.x - tail.x, head.y - tail.y)) });
    const ang = Math.atan2(head.y - tail.y, head.x - tail.x);
    for (const d of [2.6, -2.6]) {
      const hx = head.x - 2.6 * Math.cos(ang + d / 6);
      const hy = head.y - 2.6 * Math.sin(ang + d / 6);
      desc.pens.push({ color: INK, width: 0.6, points: sample((s) => ({ x: head.x + (hx - head.x) * s, y: head.y + (hy - head.y) * s }), 2.6) });
    }
    truth.notes.push({ box: { x0: bx0, y0: by0, x1: bx1, y1: by1 }, anchor: e.h });
  }
  const { photo } = makePhoto(desc, { seed, width: Math.round((long * 3) / 4), height: long });
  return { ...t, truth, photo, renderOriginal: originalRenderer(desc) };
}

// The word index (in its block) a character offset falls in.
export function wordIndexAt(text, offset) {
  let n = 0;
  for (let i = 0; i < Math.min(offset, text.length); i += 1) if (text[i] === " " && text[i + 1] && text[i + 1] !== " ") n += 1;
  return n;
}

// Scores of one lifted case against its truth, through the text planner (a web source of the printed blocks):
// { hl: [{ ok, startOff, endOff, found }], wrongBlock, extra, notes: [{ ok, found }] }. startOff / endOff: words between
// the found and the true first and last word (0 is exact).
export function scoreTextCase(plan, c) {
  const overlap = (r, h) => r.block === h.block && r.start < h.end && h.start < r.end;
  const spans = plan.spans.filter((sp) => !sp.beside);
  const hl = c.truth.highlights.map((h) => {
    const mine = spans.filter((sp) => sp.ranges.some((r) => overlap(r, h)));
    if (!mine.length) return { ok: false, found: false, startOff: Infinity, endOff: Infinity };
    const rs = mine.flatMap((sp) => sp.ranges.filter((r) => r.block === h.block));
    const start = Math.min(...rs.map((r) => r.start));
    const end = Math.max(...rs.map((r) => r.end));
    const text = c.texts.get(h.block);
    const startOff = Math.abs(wordIndexAt(text, start) - wordIndexAt(text, h.start));
    const endOff = Math.abs(wordIndexAt(text, end - 1) - wordIndexAt(text, h.end - 1));
    return { ok: startOff === 0 && endOff === 0 && mine.length === 1, found: true, startOff, endOff, split: mine.length };
  });
  let wrongBlock = 0;
  let extra = 0;
  for (const sp of spans) {
    const hits = c.truth.highlights.filter((h) => sp.ranges.some((r) => overlap(r, h)));
    const under = c.truth.underlines.filter((h) => sp.ranges.some((r) => overlap(r, h)));
    if (!hits.length && !under.length) { extra += 1; continue; }
    const blocks = new Set([...hits, ...under].map((h) => h.block));
    if (sp.ranges.some((r) => !blocks.has(r.block))) wrongBlock += 1;
  }
  const S = plan.sheetSize || c.desc.sheet;
  const notes = c.truth.notes.map((n) => {
    const got = plan.marginNotes.find((m) => (m.strokes || []).some((st) => st.points.some((p) => p.x >= n.box.x0 - 1 && p.x <= n.box.x1 + 1 && p.y >= n.box.y0 - 1 && p.y <= n.box.y1 + 1)));
    if (!got) return { ok: false, found: false };
    const home = spans.find((sp) => sp.markId === got.home.markId) || plan.spans.find((sp) => sp.markId === got.home.markId);
    const want = c.truth.highlights[n.anchor];
    return { ok: Boolean(home && home.ranges.some((r) => overlap(r, want))), found: true, size: S.w };
  });
  const ul = c.truth.underlines.map((u) => {
    const mine = spans.filter((sp) => sp.kind === "underline" && sp.ranges.some((r) => overlap(r, u)));
    if (mine.length !== 1) return { ok: false, found: mine.length > 0 };
    const r = mine[0].ranges.find((x) => x.block === u.block);
    return { ok: r.start === u.start && r.end === u.end, found: true };
  });
  return { hl, ul, wrongBlock, extra, notes };
}
