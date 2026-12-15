// Poster L3: marks as structure (spec P6). Lifted strokes and highlight rectangles grouped into marks, classed and
// linked. Scenes are drawn in sheet millimetres on a Letter sheet; text lines are given as sheet fractions.
import assert from "node:assert/strict";
import test from "node:test";

import { MARK_KINDS, classifyMarks, clusterStrokes } from "../src/model/lift/classify.js";
import { liftPhoto } from "../src/model/lift/index.js";
import { makeCase } from "./fixtures/lift-synth.js";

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

test("liftPhoto returns its marks: each stroke in at most one, every highlight in a highlight mark", async () => {
  const c = makeCase(6, { long: 1800 });
  const r = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet });
  assert.equal(r.ok, true);
  assert.ok(r.marks.length > 0);
  const seen = new Set();
  for (const m of r.marks) for (const s of m.strokes) { assert.ok(!seen.has(s), `stroke ${s} in two marks`); seen.add(s); }
  const hlIdx = r.marks.flatMap((m) => m.highlights).sort((a, b) => a - b);
  assert.deepEqual(hlIdx, r.highlights.map((_, i) => i));
  assert.ok(r.marks.every((m) => m.kind === "highlight" ? m.highlights.length > 0 : m.strokes.length > 0));
});
