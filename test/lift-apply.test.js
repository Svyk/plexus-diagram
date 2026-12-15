// Poster P4: the lift planner. Fingerprints, the sheet lookup, the board plan (ink per card area, highlights onto
// clippings, notes, arrows), the PDF plan, and the words under a highlight.
import assert from "node:assert/strict";
import test from "node:test";

import {
  FOREIGN_TEXT, LIFT_CAP, NO_CODE_TEXT, noteString, NO_RECORD_TEXT, alreadyLifted, annotColorOf, boardInkColor, boxIou,
  clipFor, couldNotLineUp, fingerprintOf, isLifted, lookupSheet, marksOf, nextLifted, pdfWriteOps, planBoardLift,
  planCounts, planPdfLift, positionOfRects, separateOptionsFor, sheetSizes, standingFingerprints, textInBox,
} from "../src/model/lift-apply.js";

const SHEET = { w: 200, h: 100 };
// A board record whose paper covers world (0, 0)-(1000, 500): 5 world units per mm.
const RECORD = { uid: "rec1", id: 7, kind: "board", paper: "letter", w: 200, h: 100, rect: { x: 0, y: 0, w: 1000, h: 500 } };
const stroke = (x0, y0, x1, y1, color = "#202020") => ({ points: [{ x: x0, y: y0, p: 0.5 }, { x: x1, y: y1, p: 0.5 }], width: 0.5, color });
const result = (over = {}) => ({ ok: true, reason: "", sheet: SHEET, strokes: [], highlights: [], ...over });

test("fingerprints round to half a millimetre and match by kind and overlap", () => {
  const fp = fingerprintOf("pen", [10.26, 20.74, 5.1, 3]);
  assert.deepEqual(fp, { k: "p", b: [10.5, 20.5, 5, 3] });
  assert.ok(boxIou([0, 0, 10, 10], [1, 0, 10, 10]) > 0.6);
  assert.ok(isLifted([{ k: "p", b: [0, 0, 10, 10] }], { k: "p", b: [1, 0, 10, 10] }));
  assert.equal(isLifted([{ k: "h", b: [0, 0, 10, 10] }], { k: "p", b: [1, 0, 10, 10] }), false);
  assert.equal(isLifted([{ k: "p", b: [0, 0, 10, 10] }], { k: "p", b: [8, 0, 10, 10] }), false);
});

test("a fingerprint stands only while its block exists; the record keeps at most 4000", () => {
  const lifted = [{ k: "h", b: [1, 1, 2, 2], uid: "gone" }, { k: "h", b: [5, 5, 2, 2], uid: "here" }];
  const standing = standingFingerprints({ items: [{ fp: [{ k: "p", b: [0, 0, 3, 3] }] }], lifted, exists: (uid) => uid === "here" });
  assert.deepEqual(standing.map((f) => f.k + f.b[0]), ["p0", "h5"]);
  const many = Array.from({ length: LIFT_CAP }, (_, i) => ({ k: "h", b: [i, 0, 1, 1], uid: `u${i}` }));
  const next = nextLifted(many, [{ k: "h", b: [0.26, 0, 1, 1], uid: "new" }]);
  assert.equal(next.length, LIFT_CAP);
  assert.deepEqual(next[next.length - 1], { k: "h", b: [0.5, 0, 1, 1], uid: "new" });
});

test("strength 50 is the core's default separation; more strength picks up fainter ink", () => {
  assert.deepEqual(separateOptionsFor(50), { margin: 45, strong: 90, hlChroma: 0.15 });
  const more = separateOptionsFor(100);
  assert.ok(more.margin < 45 && more.strong < 90 && more.hlChroma < 0.15);
  assert.ok(couldNotLineUp("could not line up") && couldNotLineUp("could-not-line-up") && !couldNotLineUp("not-lined-up"));
});

test("without marks every pen stroke is ink and every highlighter rectangle a highlight", () => {
  const marks = marksOf(result({ strokes: [stroke(10, 10, 20, 12)], highlights: [{ color: "yellow", x: 0.1, y: 0.5, w: 0.2, h: 0.05 }] }));
  assert.deepEqual(marks.map((m) => [m.id, m.kind]), [["p1", "pen"], ["h1", "highlight"]]);
  const listed = marksOf(result({ strokes: [stroke(10, 10, 20, 12)], marks: [] }));
  assert.deepEqual(listed.map((m) => m.kind), ["pen"]);
});

test("the sheet lookup: code read, unknown code, no code, foreign, picked", () => {
  const mine = { uid: "a", id: 5, w: 200, h: 100, made: 2 };
  const foreign = { uid: "b", id: 9, w: 200, h: 100, foreign: true };
  assert.equal(lookupSheet({ info: { codeOk: true, sheetId: 5, marked: true }, records: [mine, foreign] }).record, mine);
  assert.deepEqual(lookupSheet({ info: { codeOk: true, sheetId: 9, marked: true }, records: [mine, foreign] }), { status: "stop", message: FOREIGN_TEXT });
  assert.equal(lookupSheet({ info: { codeOk: true, sheetId: 6, marked: true }, records: [mine] }).message, NO_RECORD_TEXT);
  assert.equal(lookupSheet({ info: { codeOk: false, sheetId: null, marked: true }, records: [mine] }).message, NO_CODE_TEXT);
  assert.equal(lookupSheet({ info: { codeOk: false, marked: false }, records: [mine], picked: "a" }).record, mine);
  assert.deepEqual(sheetSizes([mine, { ...mine, uid: "c" }, { w: 100, h: 200 }]), [{ w: 200, h: 100 }, { w: 100, h: 200 }]);
});

test("pen ink becomes one ink item per card it sits over, in world units, with its fingerprints", () => {
  const cards = [{ uid: "c1", rect: { x: 0, y: 0, w: 300, h: 200 } }, { uid: "c2", rect: { x: 600, y: 0, w: 300, h: 200 } }];
  const res = result({ strokes: [stroke(10, 10, 20, 12), stroke(20, 20, 25, 25), stroke(130, 10, 140, 12)] });
  const plan = planBoardLift({ record: RECORD, result: res, cards });
  assert.equal(plan.ink.length, 2);
  const first = plan.ink.find((g) => g.key.startsWith("card:c1"));
  assert.equal(first.strokes.length, 2);
  assert.deepEqual(first.strokes[0].points[0], { x: 50, y: 50, p: 0.5 });
  assert.equal(first.fps.length, 2);
  assert.equal(first.layer, "ink");
  assert.deepEqual(planCounts(plan), { pen: 3, highlights: 0, notes: 0, arrows: 0, other: 0, total: 3 });
});

test("highlighter over a clipping becomes a highlight on its PDF page; away from one, a translucent band", () => {
  // The clipping's face shows the page's top half at world (100, 100)-(500, 300).
  const clip = { uid: "clip1", rect: { x: 96, y: 60, w: 408, h: 244 }, face: { x: 100, y: 100, w: 400, h: 200 }, spec: { pdfUid: "pdf1", page: 3, frac: [0, 0, 1, 0.5] } };
  const res = result({ highlights: [{ color: "pink", x: 0.2, y: 0.3, w: 0.2, h: 0.04 }, { color: "yellow", x: 0.8, y: 0.8, w: 0.1, h: 0.04 }] });
  const plan = planBoardLift({ record: RECORD, result: res, clips: [clip] });
  assert.equal(plan.highlights.length, 1);
  const h = plan.highlights[0];
  assert.equal(h.pdfUid, "pdf1");
  assert.equal(h.page, 3);
  assert.equal(h.colour, "red");
  assert.deepEqual(h.rects, [{ x1: 0.25, y1: 0.125, x2: 0.75, y2: 0.175 }]);
  const band = plan.ink.find((g) => g.layer === "band");
  assert.ok(band, "the second highlight is a band");
  assert.equal(band.color, "yellow");
});

test("a turned, cropped or flipped clipping keeps its highlights as ink", () => {
  const base = { uid: "clip1", rect: { x: 0, y: 0, w: 500, h: 300 }, face: { x: 0, y: 0, w: 500, h: 300 }, spec: { pdfUid: "p", page: 1, frac: [0, 0, 1, 1] } };
  const box = { x: 10, y: 10, w: 20, h: 20 };
  assert.equal(clipFor([base], box), base);
  assert.equal(clipFor([{ ...base, crop: [0, 0, 1, 1] }], box), null);
  assert.equal(clipFor([{ ...base, flip: true }], box), null);
  assert.equal(clipFor([{ ...base, angle: 90 }], box), null);
});

test("marks: anchored note under its highlight, loose note as a card, arrow between cards", () => {
  const clip = { uid: "clip1", rect: { x: 0, y: 0, w: 1000, h: 250 }, face: { x: 0, y: 0, w: 1000, h: 250 }, spec: { pdfUid: "pdf1", page: 1, frac: [0, 0, 1, 1] } };
  const cards = [clip, { uid: "c2", rect: { x: 600, y: 300, w: 300, h: 150 } }];
  const res = result({
    strokes: [stroke(10, 10, 30, 10), stroke(60, 30, 80, 32), stroke(20, 70, 40, 80), stroke(100, 60, 140, 75)],
    highlights: [{ color: "yellow", x: 0.05, y: 0.08, w: 0.2, h: 0.05 }],
    marks: [
      { id: "m1", kind: "highlight", color: "yellow", box: { x: 0.05, y: 0.08, w: 0.2, h: 0.05 }, strokes: [], highlights: [0] },
      { id: "m2", kind: "note", color: "#202020", box: { x: 0.3, y: 0.28, w: 0.12, h: 0.05 }, strokes: [1], anchor: "m1" },
      { id: "m3", kind: "note", color: "#202020", box: { x: 0.1, y: 0.7, w: 0.1, h: 0.1 }, strokes: [2] },
      { id: "m4", kind: "arrow", color: "#202020", box: { x: 0.5, y: 0.6, w: 0.2, h: 0.15 }, strokes: [3], tail: { x: 0.1, y: 0.1 }, head: { x: 0.7, y: 0.75 } },
    ],
  });
  const texts = new Map([["m2", "see p. 4"], ["m3", "follow up"]]);
  const plan = planBoardLift({ record: RECORD, result: res, texts, clips: [clip], cards });
  assert.equal(plan.highlights.length, 1);
  assert.deepEqual(plan.highlights[0].notes.map((n) => n.text), ["see p. 4"]);
  assert.deepEqual(plan.notes.map((n) => n.text), ["follow up"]);
  assert.equal(plan.edges.length, 1);
  assert.deepEqual(plan.edges[0].from, { uid: "clip1" });
  assert.deepEqual(plan.edges[0].to, { uid: "c2" });
  // The raw ink of the highlight's note, the loose note and the arrow stays as a hidden layer.
  assert.ok(plan.ink.every((g) => g.layer === "raw"));
  assert.deepEqual(planCounts(plan), { pen: 0, highlights: 1, notes: 2, arrows: 1, other: 0, total: 4 });
});

test("a note without typed text stays ink", () => {
  const res = result({ strokes: [stroke(20, 70, 40, 80)], marks: [{ id: "m3", kind: "note", color: "#202020", box: { x: 0.1, y: 0.7, w: 0.1, h: 0.1 }, strokes: [0] }] });
  const plan = planBoardLift({ record: RECORD, result: res });
  assert.equal(plan.notes.length, 0);
  assert.equal(plan.ink.length, 1);
  assert.equal(plan.ink[0].layer, "ink");
});

test("re-lift: marks already lifted are listed and nothing new leaves nothing to apply", () => {
  const res = result({ strokes: [stroke(10, 10, 20, 12)] });
  const first = planBoardLift({ record: RECORD, result: res });
  const fps = first.ink.flatMap((g) => g.fps);
  const again = planBoardLift({ record: RECORD, result: res, existing: fps });
  assert.deepEqual(again.already, ["p1"]);
  assert.equal(planCounts(again).total, 0);
  assert.deepEqual(alreadyLifted(res, fps), ["p1"]);
});

test("toggles leave out a class of marks", () => {
  const res = result({ strokes: [stroke(10, 10, 20, 12)], highlights: [{ color: "yellow", x: 0.5, y: 0.5, w: 0.1, h: 0.05 }] });
  const plan = planBoardLift({ record: RECORD, result: res, toggles: { pen: false } });
  assert.deepEqual(planCounts(plan), { pen: 0, highlights: 1, notes: 0, arrows: 0, other: 0, total: 1 });
});

test("a plan over the write cap leaves the rest for the next lift", () => {
  const strokes = Array.from({ length: 60 }, (_, i) => stroke(3 * i + 1, 1, 3 * i + 1.5, 1.2));
  // 60 strokes 3 mm apart in one row cluster into one item; put them far apart instead.
  const far = Array.from({ length: 60 }, (_, i) => stroke((i % 10) * 19 + 1, Math.floor(i / 10) * 15 + 1, (i % 10) * 19 + 2, Math.floor(i / 10) * 15 + 1.5));
  const plan = planBoardLift({ record: RECORD, result: result({ strokes: far }), cap: 40 });
  assert.equal(plan.ink.length, 40);
  assert.equal(plan.later.length, 20);
  assert.ok(strokes.length);
});

test("colours: dull pen ink is the board's text colour, coloured ink the nearest palette colour", () => {
  assert.equal(boardInkColor("#222222"), "");
  assert.equal(boardInkColor("#d02020"), "red");
  assert.equal(boardInkColor("#2050d0"), "blue");
  assert.equal(annotColorOf("pink"), "red");
  assert.equal(annotColorOf("orange"), "yellow");
  assert.equal(annotColorOf("#20a040"), "green");
});

test("a PDF sheet: highlights, pen notes and notes in page fractions of the record's box", () => {
  const record = { uid: "rp", kind: "pdf", w: 200, h: 100, box: { x: 50, y: 0, w: 100, h: 100 }, page: { pageIndex: 2 } };
  const res = result({
    strokes: [stroke(60, 10, 70, 12), stroke(62, 13, 68, 14)],
    highlights: [{ color: "green", x: 0.3, y: 0.5, w: 0.2, h: 0.05 }],
  });
  const plan = planPdfLift({ record, result: res });
  assert.equal(plan.highlights.length, 1);
  assert.deepEqual(plan.highlights[0].rects, [{ x1: 0.1, y1: 0.5, x2: 0.5, y2: 0.55 }]);
  assert.equal(plan.penNotes.length, 1, "nearby strokes are one pen note");
  assert.deepEqual(plan.penNotes[0].strokes[0][0], [0.1, 0.1]);
  assert.deepEqual(planCounts(plan), { pen: 2, highlights: 1, notes: 0, arrows: 0, other: 0, total: 3 });
});

test("PDF writes: the anchor once, then a highlight with its text, a pen note and its fingerprints", () => {
  let n = 0;
  const made = pdfWriteOps({
    tree: [], pageUid: "page", authorTitle: "Svy", dateTitle: "December 14th, 2026", pageAttrs: { contentHash: "abc" },
    generateUid: () => `u${++n}`, sheetUid: "rp",
    pages: [{ page: { pageNumber: 3, width: 600, height: 800 }, highlights: [{ rects: [{ x1: 0.1, y1: 0.5, x2: 0.5, y2: 0.55 }], text: "the words", colour: "green", fp: { k: "h", b: [1, 2, 3, 4] }, notes: [] }], penNotes: [{ strokes: [[[0.1, 0.1], [0.2, 0.2]]], color: "blue", fps: [{ k: "p", b: [5, 5, 1, 1] }] }], textNotes: [] }],
  });
  assert.ok(made.ok);
  assert.equal(made.ops[0].string, "Notes by [[Svy]]");
  assert.equal(made.ops[1].string, "[[December 14th, 2026]]");
  const hl = made.ops[2];
  assert.equal(hl.string, "the words #h/green");
  const rec = hl.props["pdf-highlight"] || hl.props[":pdf-highlight"];
  assert.ok(rec);
  assert.equal(made.landing.length, 2);
  assert.deepEqual(made.landing.map((l) => l.fp.k), ["h", "p"]);
  const ink = made.ops.find((op) => op.props?.["plexus-ink"]);
  assert.equal(ink.props["plexus-ink"].lift.sheet, "rp");
});

test("highlight positions keep every line's rect and their bounding rect", () => {
  const pos = positionOfRects([{ x1: 0.1, y1: 0.1, x2: 0.5, y2: 0.12 }, { x1: 0.1, y1: 0.13, x2: 0.3, y2: 0.15 }], { pageNumber: 1, width: 100, height: 200 });
  assert.equal(pos.rects.length, 2);
  assert.deepEqual([pos.boundingRect.x1, pos.boundingRect.y1, pos.boundingRect.x2, pos.boundingRect.y2], [10, 20, 50, 30]);
});

test("the words under a highlight come from the page's text items, whole words only", () => {
  const view = { width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] };
  const items = [
    { str: "Hello brave new world", transform: [1, 0, 0, 1, 100, 700], width: 200, height: 10 },
    { str: "Second line", transform: [1, 0, 0, 1, 100, 680], width: 100, height: 10 },
  ];
  // The box takes the middle of the first line (x 150..300 of 100..300) and nothing of the second.
  assert.equal(textInBox(items, view, { x1: 0.25, y1: 0.11, x2: 0.5, y2: 0.13 }), "brave new world");
  assert.equal(textInBox(items, view, { x1: 0, y1: 0.5, x2: 1, y2: 0.6 }), "");
});

test("other regions: off by default, a translucent band over the box when on, already lifted the second time", () => {
  const other = [{ box: { x: 0.2, y: 0.4, w: 0.1, h: 0.2 }, color: "#d83b3b", area: 40 }];
  const res = result({ other, strokes: [stroke(100, 10, 110, 12)] });
  const off = planBoardLift({ record: RECORD, result: res });
  assert.equal(planCounts(off).other, 0);
  assert.equal(off.ink.filter((g) => g.other).length, 0);
  const on = planBoardLift({ record: RECORD, result: res, toggles: { other: true } });
  const band = on.ink.find((g) => g.other);
  assert.ok(band, "an ink item for the region");
  assert.equal(band.layer, "band");
  assert.equal(band.color, "red");
  assert.deepEqual(band.fps, [{ k: "o", b: [40, 40, 20, 20] }]);
  assert.equal(band.strokes.length, 1, "no stroke tracing: one band stroke");
  assert.equal(band.width, 100, "the band is as tall as the box (20 mm at 5 world units a mm)");
  assert.deepEqual(planCounts(on), { pen: 1, highlights: 0, notes: 0, arrows: 0, other: 1, total: 2 });
  const again = planBoardLift({ record: RECORD, result: res, toggles: { other: true }, existing: band.fps });
  assert.equal(planCounts(again).other, 0);
  assert.deepEqual(again.already, ["o1"]);
  const pdf = planPdfLift({ record: { uid: "r", box: { x: 0, y: 0, w: 200, h: 100 }, page: { pageIndex: 0 } }, result: res, toggles: { other: true } });
  assert.equal(planCounts(pdf).other, 1, "on a PDF page the region is a highlight over its box");
});

test("pen width: a mark's own width (sheet mm) sets the ink item's width in world units; no mark width falls back to the stroke's", () => {
  const strokes = [stroke(10, 10, 20, 12), stroke(100, 50, 110, 52)];
  const mark = (id, i, width) => ({ id, kind: "drawing", color: "#202020", box: { x: 0.05 + i * 0.06, y: 0.1, w: 0.05, h: 0.05 }, strokes: [i], highlights: [], lines: [], width });
  const wide = planBoardLift({ record: RECORD, result: result({ strokes, marks: [mark("p1", 0, 1.2)] }) });
  assert.equal(wide.ink[0].width, 6, "1.2 mm x 5 world units a mm");
  const none = planBoardLift({ record: RECORD, result: result({ strokes, marks: [mark("p1", 0, null)] }) });
  assert.equal(none.ink[0].width, 2.5, "the stroke's 0.5 mm");
  const two = planBoardLift({ record: RECORD, result: result({ strokes, marks: [mark("p1", 0, 0.8), mark("p2", 1, 1.6)] }) });
  assert.equal(two.ink.length, 1);
  assert.equal(two.ink[0].width, 8, "the median of the strokes' widths (4 and 8)");
});

test("note rows: a note with nothing typed becomes a card with one empty line per handwriting row; its ink stays visible", () => {
  const row = (y) => ({ x: 0.1, y, w: 0.3, h: 0.04 });
  const note = (over = {}) => ({ id: "n1", kind: "note", color: "#202020", box: { x: 0.1, y: 0.1, w: 0.3, h: 0.14 }, strokes: [0], highlights: [], lines: [], rows: [row(0.1), row(0.15), row(0.2)], ...over });
  const res = (n) => result({ strokes: [stroke(20, 10, 60, 12)], marks: [n] });
  const plan = planBoardLift({ record: RECORD, result: res(note()) });
  assert.equal(plan.notes.length, 1);
  assert.equal(plan.notes[0].lines, 3);
  assert.equal(noteString(plan.notes[0]), "\n\n", "three lines, all empty");
  assert.equal(plan.ink.some((g) => g.layer === "ink"), true, "the handwriting is not hidden");
  assert.equal(plan.ink.some((g) => g.layer === "raw"), false);
  const typed = planBoardLift({ record: RECORD, result: res(note()), texts: new Map([["n1", "call Lori"]]) });
  assert.equal(noteString(typed.notes[0]), "call Lori");
  const noRows = planBoardLift({ record: RECORD, result: res(note({ rows: [] })) });
  assert.equal(noRows.notes.length, 0, "no rows, no card: the note stays ink");
});
