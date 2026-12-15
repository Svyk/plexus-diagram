// Poster L3: marks as structure (spec P6). Lifted strokes and highlight rectangles grouped into marks, classed and
// linked. Scenes are drawn in sheet millimetres on a Letter sheet; text lines are given as sheet fractions.
import assert from "node:assert/strict";
import test from "node:test";

import { MARK_KINDS, classifyMarks, clusterStrokes, noteRows, penWidth, textLineBoxes } from "../src/model/lift/classify.js";
import { liftPhoto } from "../src/model/lift/index.js";
import { makeCase } from "./fixtures/lift-synth.js";
import { stopwatch } from "./fixtures/cpu-clock.js";

const SHEET = { w: 216, h: 279 };

const sample = (fn, len, step = 0.25) => {
  const n = Math.max(2, Math.ceil(len / step));
  const out = [];
  for (let k = 0; k <= n; k += 1) out.push({ ...fn(k / n), p: 0.5 });
  return out;
};
const stroke = (points, color = "#1f3f9f", width = 0.5) => ({ points, color, width });
// A written word: a row of loops about 2.4 mm high (as the bench generator writes them).
const wordPts = (x, y, len, ph = 0) => sample((t) => {
  const u = t * len;
  return { x: x + u - 0.75 * Math.sin(2.1 * u), y: y - 1.15 * Math.cos(2.1 * u) - 1.4 * Math.max(0, Math.sin(u * 0.9 + ph)) ** 8 };
}, len * 4, 0.15);
const line = (a, b, color, width) => stroke(sample((t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }), Math.hypot(b.x - a.x, b.y - a.y)), color, width);
// An arrow: a shaft and two short strokes back from the head.
const arrow = (tail, head, color = "#1f3f9f") => {
  const ang = Math.atan2(head.y - tail.y, head.x - tail.x);
  const out = [line(tail, head, color, 0.6)];
  for (const d of [2.6, -2.6]) out.push(line(head, { x: head.x - 3 * Math.cos(ang + d / 6), y: head.y - 3 * Math.sin(ang + d / 6) }, color, 0.6));
  return out;
};
// Printed lines: 25..190 mm across, 2.6 mm tall, every 6 mm from y0.
const textRows = (y0, n, x0 = 25, x1 = 190) => Array.from({ length: n }, (_, k) => ({ x: x0 / SHEET.w, y: (y0 + 6 * k) / SHEET.h, w: (x1 - x0) / SHEET.w, h: 2.6 / SHEET.h }));
const rect = (x0, y0, x1, y1, color = "yellow") => ({ x: x0 / SHEET.w, y: y0 / SHEET.h, w: (x1 - x0) / SHEET.w, h: (y1 - y0) / SHEET.h, color });
const mm = (p) => ({ x: p.x * SHEET.w, y: p.y * SHEET.h });

test("a word traced as several strokes is one cluster; another word and another colour are not", () => {
  const pts = wordPts(30, 40, 9);
  const parts = [pts.slice(0, 20), pts.slice(21, 40), pts.slice(41, 62), pts.slice(63)];
  const strokes = [...parts.map((p) => stroke(p)), stroke(wordPts(50, 40, 7)), line({ x: 29, y: 40 }, { x: 40, y: 40.4 }, "#c8202a", 0.5)];
  const cl = clusterStrokes(strokes);
  assert.equal(new Set(cl.slice(0, 4)).size, 1);
  assert.ok(cl[0] >= 0);
  assert.notEqual(cl[4], cl[0]);
  assert.notEqual(cl[5], cl[0]);
});

test("a looped margin note of three words in one row is one mark holding all its strokes", () => {
  const strokes = [stroke(wordPts(3, 120, 5)), stroke(wordPts(8.6, 120, 4)), stroke(wordPts(13.4, 120, 4.5))];
  const marks = classifyMarks({ strokes, highlights: [] }, { lines: textRows(60, 20), sheet: SHEET });
  assert.equal(marks.length, 1);
  assert.deepEqual(marks[0].strokes, [0, 1, 2]);
  assert.equal(marks[0].id, "m1");
});

test("nothing lifted, no marks; every mark carries the whole shape in sheet fractions", () => {
  assert.deepEqual(classifyMarks({ strokes: [], highlights: [] }, { lines: [], sheet: SHEET }), []);
  const strokes = [stroke(wordPts(3, 120, 5)), stroke(wordPts(60, 30, 6), "#c8202a")];
  const marks = classifyMarks({ strokes, highlights: [rect(40, 80, 90, 84)] }, { lines: textRows(60, 20), sheet: SHEET });
  assert.deepEqual(marks.map((m) => m.id), ["m1", "m2", "m3"]);
  // Reading order: top to bottom by box centre.
  for (let k = 1; k < marks.length; k += 1) assert.ok(marks[k].box.y + marks[k].box.h / 2 >= marks[k - 1].box.y + marks[k - 1].box.h / 2 - 0.01);
  for (const m of marks) {
    assert.ok(MARK_KINDS.includes(m.kind), m.kind);
    for (const key of ["id", "kind", "color", "box", "strokes", "highlights", "lines", "tail", "head", "from", "to", "anchor", "score"]) assert.ok(key in m, key);
    assert.ok(m.box.x >= 0 && m.box.x + m.box.w <= 1 && m.box.y >= 0 && m.box.y + m.box.h <= 1);
    assert.ok(m.score >= 0 && m.score <= 1);
  }
  const hl = marks.find((m) => m.kind === "highlight");
  assert.deepEqual([hl.color, hl.highlights, hl.strokes], ["yellow", [0], []]);
  assert.equal(marks.find((m) => m.strokes.includes(1)).color, "#c8202a");
});

test("text line segments come from the original: one per row of print, split at a wide blank gap", () => {
  // 10 px per mm; two rows of words, the second with a 30 mm gap in it.
  const w = 2160, h = 600;
  const gray = new Uint8Array(w * h).fill(255);
  const ink = (x0, y0, x1, y1) => { for (let y = y0 * 10; y < y1 * 10; y += 1) for (let x = x0 * 10; x < x1 * 10; x += 1) if ((x >> 3) % 3) gray[y * w + x] = 20; };
  for (let x = 25; x < 185; x += 12) ink(x, 10, x + 9, 13);
  for (let x = 25; x < 80; x += 12) ink(x, 18, x + 9, 21);
  for (let x = 110; x < 185; x += 12) ink(x, 18, x + 9, 21);
  const segs = textLineBoxes(gray, w, h, { pxPerMm: 10 });
  assert.equal(segs.length, 3);
  const near = (a, b, tol) => Math.abs(a - b) <= tol;
  assert.ok(near(segs[0].y * h, 100, 2) && near((segs[0].y + segs[0].h) * h, 130, 2));
  assert.ok(near(segs[1].x * w, 250, 2) && near((segs[1].x + segs[1].w) * w, 820, 6));
  assert.ok(near(segs[2].x * w, 1100, 2));
});

test("liftPhoto returns its marks and the original's text lines; a highlight mark names the line it covers", async () => {
  const c = makeCase(6, { long: 1800 });
  const r = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet });
  assert.equal(r.ok, true);
  assert.ok(r.textLines.length >= 20);
  for (const s of r.textLines) assert.ok(s.x >= 0 && s.y >= 0 && s.x + s.w <= 1 && s.y + s.h <= 1);
  assert.ok(r.marks.length > 0);
  const seen = new Set();
  for (const m of r.marks) for (const s of m.strokes) { assert.ok(!seen.has(s), `stroke ${s} in two marks`); seen.add(s); }
  const hlIdx = r.marks.flatMap((m) => m.highlights).sort((a, b) => a - b);
  assert.deepEqual(hlIdx, r.highlights.map((_, i) => i));
  for (const m of r.marks.filter((q) => q.kind === "highlight")) {
    assert.ok(m.lines.length >= 1);
    for (const l of m.lines) assert.ok(l.y < m.box.y + m.box.h && l.y + l.h > m.box.y);
  }
});

// One page of the usual marks against printed rows at y = 60, 66, ... 162.
function classScene() {
  const strokes = [];
  const add = (...s) => strokes.push(...s) - s.length;
  const at = {};
  at.underline = add(line({ x: 40, y: 75.3 }, { x: 85, y: 75.5 }, "#c8202a", 0.5));
  at.sidebar = add(line({ x: 20, y: 84 }, { x: 20.3, y: 103 }, "#1f3f9f", 0.6));
  at.arrow = add(...arrow({ x: 6, y: 132 }, { x: 50, y: 122 }, "#1f7f3f"));
  at.note = add(stroke(wordPts(195, 150, 6), "#202020"), stroke(wordPts(202.5, 150, 5), "#202020"));
  // A ring round a word on the row at y = 108.
  at.ring = add(stroke(sample((t) => ({ x: 100 + 9 * Math.cos(t * 2.15 * Math.PI), y: 109.3 + 3.2 * Math.sin(t * 2.15 * Math.PI) }), 45), "#c8202a", 0.6));
  // A zigzag in the empty foot of the page.
  at.drawing = add(stroke(sample((t) => ({ x: 60 + 40 * t, y: 220 + (Math.floor(t * 12) % 2 ? 6 * (t * 12 % 1) : 6 - 6 * (t * 12 % 1)) }), 90), "#1f3f9f", 0.6));
  const highlights = [rect(100, 59.8, 150, 62.8, "yellow")];
  return { strokes, highlights, at, lines: textRows(60, 18) };
}

test("marks are classed by shape and place: highlight, underline, sidebar, arrow, note, ring, drawing", () => {
  const { strokes, highlights, at, lines } = classScene();
  const marks = classifyMarks({ strokes, highlights }, { lines, sheet: SHEET });
  const of = (s) => marks.find((m) => m.strokes.includes(s));
  assert.equal(marks.find((m) => m.highlights.includes(0)).kind, "highlight");
  const ul = of(at.underline);
  assert.equal(ul.kind, "underline");
  assert.equal(ul.lines.length, 1);
  assert.ok(Math.abs(ul.lines[0].y * SHEET.h - 72) < 0.5, "the row above it");
  const sb = of(at.sidebar);
  assert.equal(sb.kind, "sidebar");
  assert.ok(sb.lines.length >= 3);
  const ar = of(at.arrow);
  assert.equal(ar.kind, "arrow");
  assert.deepEqual([...ar.strokes].sort((a, b) => a - b), [at.arrow, at.arrow + 1, at.arrow + 2]);
  assert.ok(Math.hypot(mm(ar.tail).x - 6, mm(ar.tail).y - 132) < 1.5);
  assert.ok(Math.hypot(mm(ar.head).x - 50, mm(ar.head).y - 122) < 1.5);
  const nt = of(at.note);
  assert.equal(nt.kind, "note");
  assert.deepEqual(nt.strokes, [at.note, at.note + 1]);
  const ring = of(at.ring);
  assert.equal(ring.kind, "drawing");
  assert.equal(ring.lines.length, 1, "a ring names the words it holds");
  assert.equal(of(at.drawing).kind, "drawing");
  for (const m of marks) {
    if (m.kind !== "arrow") assert.deepEqual([m.tail, m.head], [null, null]);
    if (!["highlight", "underline", "sidebar", "drawing"].includes(m.kind)) assert.deepEqual(m.lines, []);
  }
});

test("an underline running on from the margin is not an underline: a headless line from paper to print points", () => {
  const strokes = [line({ x: 8, y: 75.3 }, { x: 60, y: 75.5 }, "#c8202a", 0.5)];
  const marks = classifyMarks({ strokes, highlights: [] }, { lines: textRows(60, 18), sheet: SHEET });
  assert.equal(marks[0].kind, "arrow");
  assert.ok(mm(marks[0].tail).x < 10);
});

test("an arrow joins the note at its tail to the highlight at its head, and the note anchors there", () => {
  const strokes = [stroke(wordPts(3, 97, 5), "#202020"), stroke(wordPts(9.6, 97, 4), "#202020"), ...arrow({ x: 16, y: 97.3 }, { x: 40, y: 97.3 }, "#202020")];
  const highlights = [rect(41, 95.8, 90, 98.8, "green"), rect(120, 59.8, 160, 62.8, "yellow")];
  const marks = classifyMarks({ strokes, highlights }, { lines: textRows(60, 18), sheet: SHEET });
  const note = marks.find((m) => m.kind === "note");
  const ar = marks.find((m) => m.kind === "arrow");
  const hl = marks.find((m) => m.highlights.includes(0));
  assert.deepEqual([ar.from, ar.to], [note.id, hl.id]);
  assert.equal(note.anchor, hl.id);
  for (const m of marks) {
    if (m.kind !== "arrow") assert.deepEqual([m.from, m.to], [null, null]);
    if (m.kind !== "note") assert.equal(m.anchor, null);
  }
});

test("a note with no arrow anchors to the marked passage beside it; one away from every mark has none", () => {
  const strokes = [
    line({ x: 125, y: 117.3 }, { x: 170, y: 117.5 }, "#c8202a", 0.5),
    stroke(wordPts(196, 115, 6), "#202020"),
    stroke(wordPts(196, 250, 6), "#202020"),
  ];
  const marks = classifyMarks({ strokes, highlights: [rect(60, 59.8, 90, 62.8)] }, { lines: textRows(60, 18), sheet: SHEET });
  const ul = marks.find((m) => m.kind === "underline");
  const [near, far] = [1, 2].map((s) => marks.find((m) => m.strokes.includes(s)));
  assert.deepEqual([near.kind, far.kind], ["note", "note"]);
  assert.equal(near.anchor, ul.id);
  assert.equal(far.anchor, null);
});

test("an arrow's ends join only marks they reach: one pointing into bare print links to nothing there", () => {
  const strokes = [...arrow({ x: 8, y: 140 }, { x: 70, y: 133.3 })];
  const marks = classifyMarks({ strokes, highlights: [rect(120, 131.8, 160, 134.8)] }, { lines: textRows(60, 18), sheet: SHEET });
  const ar = marks.find((m) => m.kind === "arrow");
  assert.deepEqual([ar.from, ar.to], [null, null]);
});

test("classing a 4000 x 3000 lift's marks adds well under 150 ms", async () => {
  const c = makeCase(4003, { long: 4000, landscape: true, notes: 3 });
  const r = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet });
  assert.equal(r.ok, true);
  const { w, h } = r.size;
  const img = c.renderOriginal(w, h);
  const gray = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i += 1) gray[i] = (img.data[i * 4] * 299 + img.data[i * 4 + 1] * 587 + img.data[i * 4 + 2] * 114) / 1000;
  classifyMarks(r, { originalGray: { width: w, height: h, data: gray } });
  let best = Infinity;
  for (let k = 0; k < 3; k += 1) {
    const stop = stopwatch();
    const marks = classifyMarks(r, { originalGray: { width: w, height: h, data: gray } });
    best = Math.min(best, stop());
    assert.ok(marks.length > 5);
  }
  console.log(`classifyMarks (text lines included) at ${w}x${h}: ${best.toFixed(1)} ms, liftPhoto classify lap ${r.timings.classify} ms`);
  assert.ok(best < 150, `${best} ms`);
});

test("text line segments reuse row bands already found (liftPhoto finds them once)", () => {
  const w = 2160, h = 300;
  const gray = new Uint8Array(w * h).fill(255);
  for (const y0 of [100, 180]) for (let y = y0; y < y0 + 30; y += 1) for (let x = 250; x < 1800; x += 1) if ((x >> 3) % 3) gray[y * w + x] = 20;
  assert.equal(textLineBoxes(gray, w, h, { pxPerMm: 10 }).length, 2);
  const segs = textLineBoxes(gray, w, h, { pxPerMm: 10, bands: [{ y0: 180, y1: 210 }] });
  assert.equal(segs.length, 1);
  assert.ok(Math.abs(segs[0].y * h - 180) < 0.5);
});

// Poster L4-2: pen marks carry their pen width (sheet units); notes carry one box per handwriting line.
test("a pen mark's width is the length-weighted median width its points draw at; a highlight has none", () => {
  const thin = stroke(wordPts(60, 30, 9), "#1f3f9f", 0.4);
  const thick = stroke(wordPts(60, 30.4, 2), "#1f3f9f", 0.9);
  const marks = classifyMarks({ strokes: [thin, thick], highlights: [rect(40, 80, 90, 84)] }, { lines: textRows(60, 20), sheet: SHEET });
  const pen = marks.find((m) => m.strokes.length);
  assert.equal(pen.width, 0.4);
  assert.equal(marks.find((m) => m.kind === "highlight").width, null);
  // Pressure: a stroke drawn heavier (p 1) over most of its length reads wider than its nominal width.
  const heavy = stroke(wordPts(60, 30, 9).map((p) => ({ ...p, p: 1 })), "#1f3f9f", 0.5);
  assert.equal(penWidth([heavy], [0]), 0.8);
});

test("a note has one row box per handwriting line; other marks have none", () => {
  const rowA = [stroke(wordPts(3, 120, 5)), stroke(wordPts(8.6, 120, 4))];
  const rowB = [stroke(wordPts(3, 124.6, 6, 1)), stroke(wordPts(10.2, 124.6, 4, 2))];
  const strokes = [...rowA, ...rowB, line({ x: 40, y: 90 }, { x: 110, y: 90.3 }, "#c8202a", 0.5)];
  const marks = classifyMarks({ strokes, highlights: [] }, { lines: textRows(60, 20), sheet: SHEET });
  const note = marks.find((m) => m.kind === "note");
  assert.ok(note, `kinds ${marks.map((m) => m.kind)}`);
  assert.equal(note.rows.length, 2);
  const [a, b] = note.rows.map((r) => ({ x0: r.x * SHEET.w, y0: r.y * SHEET.h, x1: (r.x + r.w) * SHEET.w, y1: (r.y + r.h) * SHEET.h }));
  assert.ok(a.y1 <= b.y0 + 0.5, `rows overlap ${a.y1} ${b.y0}`);
  assert.ok(a.y0 < 120 && a.y1 > 120 && b.y0 < 124.6 && b.y1 > 124.6);
  assert.ok(a.x0 < 3 && a.x1 > 11.5 && b.x1 > 13);
  for (const m of marks) if (m.kind !== "note") assert.deepEqual(m.rows, []);
  const one = classifyMarks({ strokes: rowA, highlights: [] }, { lines: textRows(60, 20), sheet: SHEET });
  assert.equal(one[0].rows.length, 1);
  assert.ok(Math.abs(one[0].rows[0].y - one[0].box.y) * SHEET.h < 0.5 && Math.abs(one[0].rows[0].h - one[0].box.h) * SHEET.h < 0.8);
});

test("noteRows: an i dot above a line stays in that line", () => {
  const strokes = [stroke(wordPts(3, 120, 6)), stroke(sample((t) => ({ x: 5 + 0.3 * t, y: 116.6 }), 0.3)), stroke(wordPts(3, 124.6, 6, 1))];
  const rows = noteRows(strokes, [0, 1, 2]);
  assert.equal(rows.length, 2);
  assert.ok(rows[0].y0 <= 116.7);
});

test("liftPhoto: every pen mark has a width near the pen drawn; written notes have rows", async () => {
  const c = makeCase(4003, { notes: 3, long: 1800 });
  const r = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet });
  assert.equal(r.ok, true);
  const pens = r.marks.filter((m) => m.kind !== "highlight");
  assert.ok(pens.length > 0);
  for (const m of pens) assert.ok(m.width > 0.2 && m.width < 1.4, `${m.kind} width ${m.width}`);
  const notes = r.marks.filter((m) => m.kind === "note");
  assert.ok(notes.length > 0);
  for (const n of notes) assert.ok(n.rows.length >= 1 && n.rows.length <= 3, `rows ${n.rows.length}`);
});

test("noteRows: one line whose ink profile dips between its top and bottom is one row", () => {
  // Two letters of one line: one heavy along the top, one heavy along the bottom, joined by short uprights. The profile
  // splits into two runs; their boxes cover the same band.
  const top = stroke([...sample((t) => ({ x: 3 + 6 * t, y: 120 }), 6), ...sample((t) => ({ x: 9, y: 120 + 2.5 * t }), 2.5)]);
  const bottom = stroke([...sample((t) => ({ x: 10, y: 122.5 - 2.5 * t }), 2.5).reverse(), ...sample((t) => ({ x: 10 + 6 * t, y: 122.5 }), 6)]);
  const rows = noteRows([top, bottom], [0, 1]);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].y0 <= 120 && rows[0].y1 >= 122.5 && rows[0].x0 <= 3 && rows[0].x1 >= 16);
});
