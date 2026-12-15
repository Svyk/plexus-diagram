// Poster round F1: the lift planner's review fixes. Fingerprints match a mark found again a fraction of a millimetre
// off (LA-7); bands keep their own height (LA-4); no stroke is dropped by an ink cap (LA-5); a note card made for
// nothing typed and its ink are written together or not at all (LA-6).
import assert from "node:assert/strict";
import test from "node:test";

import { fingerprintOf, isLifted, planBoardLift, planCounts, planPdfLift } from "../src/model/lift-apply.js";
import { normalizeInkItem } from "../src/model/ink.js";
import { cleanStrokes } from "../src/model/pdf-annotate.js";

const SHEET = { w: 200, h: 100 };
// A board record whose paper covers world (0, 0)-(1000, 500): 5 world units per mm.
const RECORD = { uid: "rec1", id: 7, kind: "board", paper: "letter", w: 200, h: 100, rect: { x: 0, y: 0, w: 1000, h: 500 } };
const PDF_RECORD = { uid: "r", box: { x: 0, y: 0, w: 200, h: 100 }, page: { pageIndex: 0 } };
const stroke = (x0, y0, x1, y1, color = "#202020") => ({ points: [{ x: x0, y: y0, p: 0.5 }, { x: x1, y: y1, p: 0.5 }], width: 0.5, color });
// A zigzag pen stroke (sheet mm) that simplification keeps point for point.
const zigzag = (x0, y0, n) => ({ points: Array.from({ length: n }, (_, j) => ({ x: x0 + j * 0.05, y: y0 + (j % 2) * 0.6, p: 0.5 })), width: 0.5, color: "#202020" });
const result = (over = {}) => ({ ok: true, reason: "", sheet: SHEET, strokes: [], highlights: [], ...over });

test("LA-7: an underline or side bar found again 0.1 mm off is already lifted; one a line below is not", () => {
  const was = fingerprintOf("underline", [40.1, 100.2, 80, 0.6]);
  assert.equal(isLifted([was], fingerprintOf("underline", [40.2, 100.3, 80, 0.6])), true);
  const bar = fingerprintOf("sidebar", [10.2, 50, 0.6, 40]);
  assert.equal(isLifted([bar], fingerprintOf("sidebar", [10.3, 50.1, 0.6, 40])), true);
  assert.equal(isLifted([was], fingerprintOf("underline", [40.1, 105.2, 80, 0.6])), false, "the next line is a new underline");
  assert.equal(isLifted([was], fingerprintOf("highlight", [40.2, 100.3, 80, 0.6])), false, "another kind never matches");
  // The PDF plan: the second photo's underline is listed as already lifted and nothing is written for it.
  const mark = { id: "u1", kind: "underline", color: "red", box: { x: 40.2 / 200, y: 50.3 / 100, w: 80 / 200, h: 0.6 / 100 }, strokes: [], highlights: [], lines: [] };
  const plan = planPdfLift({ record: PDF_RECORD, result: result({ marks: [mark] }), existing: [fingerprintOf("underline", [40.1, 50.2, 80, 0.6])] });
  assert.deepEqual(plan.already, ["u1"]);
  assert.equal(plan.highlights.length, 0);
});

test("LA-4: highlighter bands of different heights in one cluster keep their own heights", () => {
  // Two highlights side by side (2 mm apart), 2 mm and 8 mm tall, away from any clipping.
  const res = result({ highlights: [{ color: "yellow", x: 0.1, y: 0.2, w: 0.1, h: 0.02 }, { color: "yellow", x: 0.21, y: 0.2, w: 0.1, h: 0.08 }] });
  const plan = planBoardLift({ record: RECORD, result: res });
  const bands = plan.ink.filter((g) => g.layer === "band");
  assert.deepEqual(bands.map((g) => g.width).sort((a, b) => a - b), [10, 40], "2 mm and 8 mm at 5 world units a mm");
  assert.equal(planCounts(plan).highlights, 2);
});

test("LA-5: a cluster past an ink item's 300 strokes goes on in another item; every stroke is written", () => {
  const strokes = Array.from({ length: 350 }, (_, i) => stroke(10 + (i % 20) * 0.5, 10 + Math.floor(i / 20) * 0.5, 10.2 + (i % 20) * 0.5, 10.2 + Math.floor(i / 20) * 0.5));
  const plan = planBoardLift({ record: RECORD, result: result({ strokes }) });
  const ink = plan.ink.filter((g) => g.layer === "ink");
  assert.ok(ink.length >= 2, "more than one item");
  assert.equal(ink.reduce((n, g) => n + g.strokes.length, 0), 350);
  for (const g of ink) {
    const made = normalizeInkItem(g.strokes, { width: g.width });
    assert.equal(made.ink.paths.length, g.strokes.length, "the item keeps every stroke it was given");
  }
  assert.equal(planCounts(plan).pen, 350, "each mark counted once");
});

test("LA-5: a cluster past an ink item's 60000 characters goes on in another item", () => {
  const strokes = Array.from({ length: 40 }, (_, i) => zigzag(10, 10 + i * 0.2, 300));
  const plan = planBoardLift({ record: RECORD, result: result({ strokes }) });
  const ink = plan.ink.filter((g) => g.layer === "ink");
  assert.equal(ink.reduce((n, g) => n + g.strokes.length, 0), 40);
  for (const g of ink) {
    const made = normalizeInkItem(g.strokes, { width: g.width });
    assert.equal(made.ink.paths.length, g.strokes.length, "no stroke cut by the character cap");
  }
});

test("LA-5: on a PDF page, pen ink past a pen note's 6000 points goes on in another pen note", () => {
  const strokes = Array.from({ length: 30 }, (_, i) => zigzag(10, 10 + i * 0.2, 300));
  const plan = planPdfLift({ record: PDF_RECORD, result: result({ strokes }) });
  assert.ok(plan.penNotes.length >= 2);
  const kept = plan.penNotes.reduce((n, p) => n + cleanStrokes(p.strokes).length, 0);
  assert.equal(kept, 30, "every stroke survives the pen note's point cap");
  assert.equal(new Set(plan.penNotes.flatMap((p) => p.marks)).size, 30);
});

test("LA-6: over the write cap, a note card made for nothing typed goes with its ink, both or neither", () => {
  const rows = [0.1, 0.15].map((y) => ({ x: 0.1, y, w: 0.3, h: 0.04 }));
  const note = { id: "n1", kind: "note", color: "#202020", box: { x: 0.1, y: 0.1, w: 0.3, h: 0.1 }, strokes: [0], highlights: [], lines: [], rows };
  const pen = { id: "p9", kind: "drawing", color: "#202020", box: { x: 0.8, y: 0.8, w: 0.05, h: 0.05 }, strokes: [1], highlights: [], lines: [] };
  const res = result({ strokes: [stroke(20, 10, 60, 12), stroke(160, 80, 170, 85)], marks: [note, pen] });
  const tight = planBoardLift({ record: RECORD, result: res, cap: 1 });
  assert.equal(tight.ink.length, 0);
  assert.equal(tight.notes.length, 0, "the card does not land without its handwriting");
  assert.ok(tight.later.includes("n1"), "the note is left for the next Apply");
  const two = planBoardLift({ record: RECORD, result: res, cap: 2 });
  assert.equal(two.notes.length, 1);
  assert.ok(two.ink.some((g) => g.marks.includes("n1")), "the card and its ink land together");
  assert.deepEqual(two.later, ["p9"]);
});
