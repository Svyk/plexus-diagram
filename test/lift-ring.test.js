// Poster L5-2: a pen loop drawn round printed words is one closed drawing holding those words, never an underline,
// a sidebar or a highlight, even when print cut it into pieces and it was traced twice. Real underlines, sidebars and
// notes keep their kinds.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { classifyMarks } from "../src/model/lift/classify.js";
import { liftPhoto } from "../src/model/lift/index.js";
import { makeCase, makePhoto, markScores, originalRenderer, rpSheet } from "./fixtures/lift-synth.js";

const SHEET = { w: 279.4, h: 215.9 };
// The Roam Plexus live case's ellipse (sheet 817890): the nine pieces liftPhoto made of a pen ellipse traced twice round
// two numbers of a table, and the original's one text line segment (the table's rows), in sheet fractions.
const live = JSON.parse(fs.readFileSync(new URL("./fixtures/lift-rp-ellipse.json", import.meta.url), "utf8"));
const liveStrokes = live.strokes.map((s) => ({ color: s.color, width: s.width, points: s.points.map(([x, y, p]) => ({ x, y, p })) }));
const pts = (fn, n) => Array.from({ length: n + 1 }, (_, k) => ({ ...fn(k / n), p: 0.5 }));

test("the live case's ellipse pieces are one closed drawing holding the table line, with no underline", () => {
  const marks = classifyMarks({ strokes: liveStrokes, highlights: [], sheet: SHEET }, { lines: live.lines, sheet: SHEET });
  assert.deepEqual(marks.map((m) => m.kind), ["drawing"]);
  const [m] = marks;
  assert.equal(m.closed, true);
  assert.deepEqual(m.strokes, liveStrokes.map((_, i) => i));
  assert.equal(m.lines.length, 1);
  // The held line is clipped to the loop.
  assert.ok(m.lines[0].x >= m.box.x - 1e-9 && m.lines[0].x + m.lines[0].w <= m.box.x + m.box.w + 1e-9);
});

test("an ellipse round words in pieces, traced once or twice, is never an underline, sidebar or highlight", () => {
  const line = { x: 60 / SHEET.w, y: 96 / SHEET.h, w: 80 / SHEET.w, h: 6 / SHEET.h };
  const arc = (cx, cy, rx, ry, a0, a1) => pts((t) => {
    const a = a0 + (a1 - a0) * t;
    return { x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) };
  }, 40);
  const pen = (points) => ({ points, width: 0.6, color: "#3050a0" });
  // Cut where print crosses (four gaps of about 2 mm), then the same loop again 3 mm lower.
  const cuts = [[0.15, 1.4], [1.6, 2.95], [3.15, 4.55], [4.75, 6.1]];
  for (const twice of [false, true]) {
    const strokes = cuts.map(([a, b]) => pen(arc(100, 99, 15, 6.5, a, b)));
    if (twice) for (const [a, b] of cuts) strokes.push(pen(arc(100.5, 102, 15, 6.5, a + 0.4, b + 0.4)));
    const marks = classifyMarks({ strokes, highlights: [], sheet: SHEET }, { lines: [line], sheet: SHEET });
    assert.deepEqual(marks.map((m) => m.kind), ["drawing"], `twice ${twice}`);
    assert.equal(marks[0].closed, true);
    assert.equal(marks[0].lines.length, 1);
  }
});

test("underlines, sidebars and notes keep their kinds and are not closed", () => {
  const lines = [
    { x: 60 / SHEET.w, y: 96 / SHEET.h, w: 80 / SHEET.w, h: 4 / SHEET.h },
    { x: 60 / SHEET.w, y: 102 / SHEET.h, w: 80 / SHEET.w, h: 4 / SHEET.h },
    { x: 60 / SHEET.w, y: 108 / SHEET.h, w: 80 / SHEET.w, h: 4 / SHEET.h },
  ];
  const under = { points: pts((t) => ({ x: 70 + 40 * t, y: 101 + 0.2 * Math.sin(t * 9) }), 40), width: 0.6, color: "#3050a0" };
  const side = { points: pts((t) => ({ x: 52 + 0.3 * Math.sin(t * 5), y: 96 + 16 * t }), 40), width: 0.6, color: "#3050a0" };
  const note = { points: pts((t) => { const u = t * 20; return { x: 180 + u - 0.9 * Math.sin(1.8 * u), y: 60 - 1.5 * Math.cos(1.8 * u) }; }, 200), width: 0.5, color: "#b02030" };
  const marks = classifyMarks({ strokes: [under, side, note], highlights: [], sheet: SHEET }, { lines, sheet: SHEET });
  const kindOf = (s) => marks.find((m) => m.strokes.includes(s)).kind;
  assert.equal(kindOf(0), "underline");
  assert.equal(kindOf(1), "sidebar");
  assert.equal(kindOf(2), "note");
  assert.ok(marks.every((m) => m.closed === false));
});

test("the synthetic live case: the ellipse lifts as one closed drawing", async () => {
  const desc = rpSheet(3);
  const { photo } = makePhoto(desc, { seed: 3, width: 2400, height: 1800, tiltMax: 7, tiltFixed: true, fill: 0.84 });
  const r = await liftPhoto(photo, { renderOriginal: originalRenderer(desc), sheetSize: desc.sheet, knownIds: [817890] });
  const truth = desc.marks.find((m) => m.kind === "drawing");
  const inBox = (m) => m.box.x * SHEET.w >= truth.box.x0 - 3 && (m.box.x + m.box.w) * SHEET.w <= truth.box.x1 + 3
    && m.box.y * SHEET.h >= truth.box.y0 - 3 && (m.box.y + m.box.h) * SHEET.h <= truth.box.y1 + 3;
  const there = r.marks.filter(inBox);
  assert.deepEqual(there.map((m) => [m.kind, m.closed]), [["drawing", true]]);
  assert.ok(there[0].lines.length >= 1);
  assert.ok(!r.marks.some((m) => m.kind === "underline" || m.kind === "sidebar"));
});

test("only a loop in pieces is joined: a one-stroke loop at an arrow's head is still taken in as its head", async () => {
  // Bench case 27 (the marked set): an arrow whose head piece turns round on itself. L5-2 first took that piece, a
  // single group, as a loop and kept it out of the arrow, losing the arrow's end.
  const c = makeCase(27, { marks: true, long: 2400, curl: 0, penOverHighlight: false, notes: 0 });
  const r = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet });
  assert.equal(r.ok, true);
  const s = markScores(r, c.desc);
  assert.equal(s.arrowOk, s.arrowN);
  assert.ok(!r.marks.some((m) => m.closed && m.strokes.length === 1 && r.marks.some((a) => a.kind === "arrow" && a.to === m.id)), "no one-stroke loop split off an arrow");
});
