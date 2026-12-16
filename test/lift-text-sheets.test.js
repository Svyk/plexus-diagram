// MN-13 item 6: generated photos of printed text sheets (layout from print-text, camera warp, blur, JPEG), lifted and
// planned: every highlight lands on its words, every note on its highlight, no mark in another block. The full count
// (100 highlights, 10 notes) is tools/lift-text-bench.mjs; this runs two sheets.
import assert from "node:assert/strict";
import test from "node:test";

import { liftPhoto } from "../src/model/lift/index.js";
import { planTextLift } from "../src/model/lift-apply.js";
import { SPLIT_REACH_MM, splitMarginNotes, textSheetOf } from "../src/model/lift-text.js";
import { TEXT_MEASURE, scoreTextCase, textCase } from "./fixtures/lift-text-synth.js";

async function liftCase(seed, opts) {
  const c = textCase(seed, opts);
  const r = splitMarginNotes(await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet }), c.record);
  assert.equal(r.ok, true);
  const blocks = [...c.texts].map(([id, text]) => ({ id, text }));
  const plan = planTextLift({ record: c.record, result: r, source: { kind: "web", cardUid: "card", blocks }, measure: TEXT_MEASURE });
  return { c, r, plan, s: scoreTextCase(plan, c) };
}

test("two generated text sheets: highlights on their words, notes on their highlights, an underline, nothing in another block", async () => {
  // Seed 4 is a sheet whose notes the core reads as part of their arrows (the split puts them back).
  for (const [seed, opts] of [[1, { count: 5, notes: 2 }], [4, { count: 5, notes: 2, underlines: 1 }]]) {
    const { s } = await liftCase(seed, opts);
    assert.deepEqual(s.hl.map((x) => x.ok), [true, true, true, true, true], `seed ${seed}`);
    assert.deepEqual(s.notes.map((x) => x.ok), [true, true], `seed ${seed}`);
    assert.ok(s.ul.every((x) => x.ok), `seed ${seed}`);
    assert.equal(s.wrongBlock, 0);
    assert.equal(s.extra, 0);
  }
});

test("splitMarginNotes: margin handwriting an arrow holds becomes a note tied to the mark at the arrow's far end", () => {
  const c = textCase(2, { count: 1, notes: 0 });
  const sheet = textSheetOf(c.record);
  const S = { w: c.record.w, h: c.record.h };
  const mar = sheet.margins[0];
  const line = sheet.lines.find((l) => l.block && l.box[2] > 60);
  const y = line.box[1] + line.box[3] / 2;
  const end = line.box[0] + line.box[2];
  const hl = { x: (end - 20) / S.w, y: line.box[1] / S.h, w: 20 / S.w, h: line.box[3] / S.h };
  const wiggle = (x0) => Array.from({ length: 30 }, (_, i) => ({ x: x0 + i * 0.2, y: y + Math.sin(i) }));
  const strokes = [
    { color: "#202020", points: [{ x: end + 2, y }, { x: mar[0] + 12, y }] },
    { color: "#202020", points: wiggle(mar[0] + 14) },
    { color: "#202020", points: wiggle(mar[0] + 22) },
  ];
  const result = { ok: true, sheet: S, strokes, highlights: [hl], marks: [
    { id: "m1", kind: "highlight", box: hl, highlights: [0], strokes: [], lines: [] },
    { id: "m2", kind: "arrow", box: { x: (end + 2) / S.w, y: (y - 1) / S.h, w: 40 / S.w, h: 2 / S.h }, strokes: [0, 1, 2], highlights: [], lines: [], tail: null, head: null, linksNote: null },
  ] };
  const got = splitMarginNotes(result, c.record);
  const note = got.marks.find((m) => m.kind === "note");
  assert.deepEqual(note.strokes, [1, 2]);
  assert.deepEqual(note.anchors, [{ mark: "m1", via: "arrow", by: "m2" }]);
  const arrow = got.marks.find((m) => m.id === "m2");
  assert.deepEqual([arrow.strokes, arrow.from, arrow.to, arrow.linksNote], [[0], note.id, "m1", note.id]);
  assert.ok(arrow.head.x * S.w < arrow.tail.x * S.w, "the head is at the text");
  // An arrow that ties a note already, or with no handwriting in the margin, is left alone.
  const tied = { ...result, marks: [result.marks[0], { ...result.marks[1], linksNote: "n9" }] };
  assert.equal(splitMarginNotes(tied, c.record), tied);
  const bare = { ...result, marks: [result.marks[0], { ...result.marks[1], strokes: [0] }] };
  assert.equal(splitMarginNotes(bare, c.record), bare);
  // A far end with no mark within reach: a note with no anchor (it goes beside its lines).
  const far = splitMarginNotes({ ...result, marks: [{ ...result.marks[0], box: { ...hl, x: hl.x - (SPLIT_REACH_MM + 30) / S.w } }, result.marks[1]] }, c.record);
  assert.deepEqual(far.marks.find((m) => m.kind === "note").anchors, []);
});
