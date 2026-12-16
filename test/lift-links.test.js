// Margin notes L7-1: one handwritten note tied to several marked passages. Each arrow or plain line from the note to a
// highlight, underline or side bar is one anchor; with none, the nearest passage beside the note is the one anchor.
// Scenes are drawn in sheet millimetres on a Letter sheet, as in lift-classify.test.js.
import assert from "node:assert/strict";
import test from "node:test";

import { classifyMarks } from "../src/model/lift/classify.js";

const SHEET = { w: 216, h: 279 };
const sample = (fn, len, step = 0.25) => {
  const n = Math.max(2, Math.ceil(len / step));
  const out = [];
  for (let k = 0; k <= n; k += 1) out.push({ ...fn(k / n), p: 0.5 });
  return out;
};
const stroke = (points, color = "#202020", width = 0.5) => ({ points, color, width });
const wordPts = (x, y, len, ph = 0) => sample((t) => {
  const u = t * len;
  return { x: x + u - 0.75 * Math.sin(2.1 * u), y: y - 1.15 * Math.cos(2.1 * u) - 1.4 * Math.max(0, Math.sin(u * 0.9 + ph)) ** 8 };
}, len * 4, 0.15);
const line = (a, b, color = "#202020", width = 0.5) => stroke(sample((t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }), Math.hypot(b.x - a.x, b.y - a.y)), color, width);
const arrow = (tail, head, color = "#202020") => {
  const ang = Math.atan2(head.y - tail.y, head.x - tail.x);
  const out = [line(tail, head, color, 0.6)];
  for (const d of [2.6, -2.6]) out.push(line(head, { x: head.x - 3 * Math.cos(ang + d / 6), y: head.y - 3 * Math.sin(ang + d / 6) }, color, 0.6));
  return out;
};
const textRows = (y0, n, x0 = 25, x1 = 190) => Array.from({ length: n }, (_, k) => ({ x: x0 / SHEET.w, y: (y0 + 6 * k) / SHEET.h, w: (x1 - x0) / SHEET.w, h: 2.6 / SHEET.h }));
const rect = (x0, y0, x1, y1, color = "yellow") => ({ x: x0 / SHEET.w, y: y0 / SHEET.h, w: (x1 - x0) / SHEET.w, h: (y1 - y0) / SHEET.h, color });
const leftNote = (y = 97) => [stroke(wordPts(3, y, 5)), stroke(wordPts(9.6, y, 4))];
const classify = (strokes, highlights = []) => classifyMarks({ strokes, highlights }, { lines: textRows(60, 18), sheet: SHEET });
const holding = (marks, s) => marks.find((m) => m.strokes.includes(s));
const hlOf = (marks, i) => marks.find((m) => m.highlights.includes(i));

test("a note with an arrow to each of two highlights anchors to both, top one first", () => {
  const strokes = [...leftNote(), ...arrow({ x: 16, y: 96 }, { x: 40, y: 84.3 }), ...arrow({ x: 16, y: 98 }, { x: 40, y: 109.3 })];
  const marks = classify(strokes, [rect(41, 107.8, 90, 110.8, "yellow"), rect(41, 82.8, 90, 85.8, "green")]);
  const note = holding(marks, 0);
  const [up, down] = [hlOf(marks, 1), hlOf(marks, 0)];
  const [a1, a2] = [holding(marks, 2), holding(marks, 5)];
  assert.equal(note.kind, "note");
  assert.deepEqual(note.anchors, [{ mark: up.id, via: "arrow", by: a1.id }, { mark: down.id, via: "arrow", by: a2.id }]);
  assert.equal(note.anchor, up.id, "anchor stays the first anchor");
  assert.deepEqual([a1.linksNote, a2.linksNote], [note.id, note.id]);
});

test("a plain line to an underline and an arrow to a side bar: two anchors, the line read as a link (not a drawing)", () => {
  const strokes = [
    ...leftNote(),
    line({ x: 16, y: 96 }, { x: 39, y: 87.3 }),
    line({ x: 40, y: 87.3 }, { x: 85, y: 87.5 }, "#c8202a"),
    ...arrow({ x: 16, y: 98 }, { x: 191, y: 112 }),
    line({ x: 194, y: 108 }, { x: 194.3, y: 127 }, "#1f3f9f", 0.6),
  ];
  const marks = classify(strokes);
  const note = holding(marks, 0);
  const link = holding(marks, 2);
  const [ul, ar, sb] = [holding(marks, 3), holding(marks, 4), holding(marks, 7)];
  assert.deepEqual([ul.kind, sb.kind, link.kind], ["underline", "sidebar", "arrow"]);
  assert.deepEqual(note.anchors, [{ mark: ul.id, via: "line", by: link.id }, { mark: sb.id, via: "arrow", by: ar.id }]);
  assert.equal(link.linksNote, note.id);
});

test("a gently curved line from a note to a highlight is a link, not a drawing", () => {
  const curve = stroke(sample((t) => ({ x: 16 + 24 * t, y: 96 - 12 * t + 4 * Math.sin(t * Math.PI) }), 30));
  const marks = classify([...leftNote(), curve], [rect(41, 82.8, 90, 85.8, "green")]);
  const note = holding(marks, 0);
  const link = holding(marks, 2);
  assert.equal(link.kind, "arrow");
  assert.equal(link.linksNote, note.id);
  assert.deepEqual(note.anchors, [{ mark: hlOf(marks, 0).id, via: "line", by: link.id }]);
  // The same curve ending on bare paper ties the note to nothing.
  const loose = stroke(sample((t) => ({ x: 16 + 24 * t, y: 96 - 12 * t + 4 * Math.sin(t * Math.PI) }), 30));
  const alone = classify([...leftNote(), loose], [rect(41, 140.8, 90, 143.8, "green")]);
  assert.equal(holding(alone, 2).linksNote, null);
  assert.deepEqual(holding(alone, 0).anchors, []);
});

test("a note with no line keeps the nearest rule: one anchor, via near", () => {
  const strokes = [line({ x: 125, y: 117.3 }, { x: 170, y: 117.5 }, "#c8202a"), stroke(wordPts(196, 115, 6)), stroke(wordPts(196, 250, 6))];
  const marks = classify(strokes, [rect(60, 59.8, 90, 62.8)]);
  const [ul, near, far] = [0, 1, 2].map((s) => holding(marks, s));
  assert.equal(near.anchor, ul.id);
  assert.deepEqual(near.anchors, [{ mark: ul.id, via: "near", by: null }]);
  assert.equal(far.anchor, null);
  assert.deepEqual(far.anchors, []);
});

test("two notes that share one highlight each anchor to it", () => {
  const strokes = [...leftNote(), ...arrow({ x: 16, y: 97 }, { x: 40, y: 103.3 }), stroke(wordPts(196, 110, 6)), ...arrow({ x: 195, y: 109 }, { x: 91, y: 103.3 })];
  const marks = classify(strokes, [rect(41, 101.8, 90, 104.8, "green")]);
  const hl = hlOf(marks, 0);
  const [left, right] = [holding(marks, 0), holding(marks, 5)];
  assert.deepEqual(left.anchors, [{ mark: hl.id, via: "arrow", by: holding(marks, 2).id }]);
  assert.deepEqual(right.anchors, [{ mark: hl.id, via: "arrow", by: holding(marks, 6).id }]);
});

test("two link lines that cross keep their own ends", () => {
  // The upper note links down to the lower highlight, the lower note up to the upper one: the lines cross.
  const strokes = [...leftNote(91), ...leftNote(115), line({ x: 16, y: 91.5 }, { x: 60, y: 113.3 }), line({ x: 16, y: 114.5 }, { x: 60, y: 89.3 })];
  const marks = classify(strokes, [rect(61, 87.8, 100, 90.8, "green"), rect(61, 111.8, 100, 114.8, "yellow")]);
  const [upper, lower] = [holding(marks, 0), holding(marks, 2)];
  assert.notEqual(upper, lower);
  assert.deepEqual(upper.anchors.map((a) => [a.mark, a.via]), [[hlOf(marks, 1).id, "line"]]);
  assert.deepEqual(lower.anchors.map((a) => [a.mark, a.via]), [[hlOf(marks, 0).id, "line"]]);
});

test("a note in the right margin linked leftwards; an arrow tail in the note's padded box but off its ink still counts", () => {
  const note = [stroke(wordPts(193, 97, 6)), stroke(wordPts(200.5, 97, 5))];
  // The tail sits under the note's words, inside its box grown by 3 mm, more than 3 mm from any of its ink.
  const strokes = [...note, ...arrow({ x: 199, y: 101.2 }, { x: 151, y: 84.3 }), ...arrow({ x: 192, y: 97 }, { x: 151, y: 109.3 })];
  const marks = classify(strokes, [rect(100, 82.8, 150, 85.8, "green"), rect(100, 107.8, 150, 110.8)]);
  const n = holding(marks, 0);
  assert.deepEqual(n.anchors.map((a) => [a.mark, a.via]), [[hlOf(marks, 0).id, "arrow"], [hlOf(marks, 1).id, "arrow"]]);
});

test("a line between two marks with no note links no note; other marks carry empty anchors", () => {
  const strokes = [line({ x: 40, y: 75.3 }, { x: 85, y: 75.5 }, "#c8202a"), ...arrow({ x: 100, y: 76 }, { x: 140, y: 90.3 })];
  const marks = classify(strokes, [rect(141, 88.8, 180, 91.8)]);
  const ar = holding(marks, 1);
  assert.equal(ar.kind, "arrow");
  assert.equal(ar.linksNote, null);
  for (const m of marks) {
    assert.deepEqual(m.anchors, []);
    if (m.kind !== "arrow") assert.equal(m.linksNote, null);
  }
});
