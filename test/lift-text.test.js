// MN-13 item 1: marks on a printed text sheet read back as character ranges through the sheet's line map.
import assert from "node:assert/strict";
import test from "node:test";

import { encodeTextMap, layoutText, monoMeasure } from "../src/model/print-text.js";
import { lineOver, linesBesideNote, markRanges, rangeBoxes, rangeText, textMarks, textSheetOf, unionRanges } from "../src/model/lift-text.js";

const measure = monoMeasure(0.5);
const WORDS = ["tea", "leaves", "steep", "slowly", "in", "water", "that", "has", "just", "come", "off", "the", "boil", "and", "a", "colour", "deepens", "minute", "by", "cup"];
const para = (n, seed = 0) => Array.from({ length: n }, (_, i) => WORDS[(i * 7 + seed) % WORDS.length]).join(" ");

function sheetCase() {
  const blocks = [{ id: "a", text: para(40, 1) }, { id: "b", text: para(70, 3) }, { id: "c", text: para(25, 5) }];
  const plan = layoutText({ title: "A note on tea", blocks, layout: { paper: "letter" }, measure });
  const record = { w: plan.sheets[0].w, h: plan.sheets[0].h, layout: plan.layout, map: encodeTextMap(plan, 0, { title: "A note on tea", measure }) };
  const texts = new Map(blocks.map((b) => [b.id, b.text]));
  return { plan, record, sheet: textSheetOf(record), texts, size: plan.layout.size };
}

// A box over characters [s, e) of one line, in mm (char-proportional, as the mono measure prints).
const xOf = (line, i) => line.box[0] + (line.box[2] * (i - line.start)) / (line.end - line.start);
const charBox = (line, s, e, { top = 0.1, bottom = 0.95 } = {}) => {
  const [, y, , h] = line.box;
  return { x: xOf(line, s), y: y + h * top, w: xOf(line, e) - xOf(line, s), h: h * (bottom - top) };
};
const frac = (b, S) => ({ x: b.x / S.w, y: b.y / S.h, w: b.w / S.w, h: b.h / S.h });
const wordAt = (text, i) => {
  let s = i;
  let e = i;
  while (s > 0 && text[s - 1] !== " ") s -= 1;
  while (e < text.length && text[e] !== " ") e += 1;
  return [s, e];
};

test("a highlighter band reads as the whole words under it, a band over two lines as one range", () => {
  const { sheet, record, texts } = sheetCase();
  const S = { w: record.w, h: record.h };
  const lines = sheet.lines.filter((l) => l.block === "a");
  const l0 = lines[0];
  const text = texts.get("a");
  // From the middle of the second word to the middle of the fourth: the band covers more than half of each.
  const [w2s, w2e] = wordAt(text, l0.start + text.slice(l0.start).indexOf(" ") + 1);
  const w4 = wordAt(text, w2e + 1 + text.slice(w2e + 1).indexOf(" ") + 1);
  const box = charBox(l0, w2s + 1, w4[1] - 1);
  const result = { sheet: S, highlights: [frac(box, S)] };
  const mark = { id: "h1", kind: "highlight", box: frac(box, S), highlights: [0], lines: [] };
  assert.deepEqual(markRanges(sheet, mark, result, { texts, measure, size: record.layout.size }), [{ block: "a", start: w2s, end: w4[1] }]);
  // Two bands: the end of line 0 and the start of line 1 join into one range of block a.
  const l1 = lines[1];
  const tail = charBox(l0, l0.end - 8, l0.end);
  const head = charBox(l1, l1.start, l1.start + 6);
  const two = { sheet: S, highlights: [frac(tail, S), frac(head, S)] };
  const got = markRanges(sheet, { id: "h2", kind: "highlight", box: frac(tail, S), highlights: [0, 1], lines: [] }, two, { texts, measure, size: record.layout.size });
  assert.equal(got.length, 1);
  assert.equal(got[0].block, "a");
  assert.equal(got[0].end, wordAt(text, l1.start + 5)[1]);
  assert.equal(got[0].start, wordAt(text, l0.end - 4)[0]);
});

test("an underline reads the words above it: through the classifier's line segment, or the line it sits under", () => {
  const { sheet, record, texts } = sheetCase();
  const S = { w: record.w, h: record.h };
  const line = sheet.lines.find((l) => l.block === "b");
  const text = texts.get("b");
  const [s, e] = wordAt(text, line.start + 1);
  const seg = charBox(line, s, e, { top: 0.25, bottom: 0.8 });
  const under = { x: seg.x, y: line.box[1] + line.box[3] * 0.92, w: seg.w, h: 0.4 };
  const result = { sheet: S, highlights: [] };
  const viaLines = markRanges(sheet, { id: "u1", kind: "underline", box: frac(under, S), lines: [frac(seg, S)] }, result, { texts });
  assert.deepEqual(viaLines, [{ block: "b", start: s, end: e }]);
  const viaBox = markRanges(sheet, { id: "u2", kind: "underline", box: frac(under, S), lines: [] }, result, { texts });
  assert.deepEqual(viaBox, [{ block: "b", start: s, end: e }]);
  assert.equal(lineOver(sheet, under), line);
  // A stroke far below every line is no underline of any.
  const mar = sheet.margins[0];
  assert.equal(lineOver(sheet, { x: mar[0] + 4, y: under.y, w: 20, h: 0.4 }), null);
});

test("a side bar reads the whole lines beside it; a lone margin note the lines it stands next to", () => {
  const { sheet, record, texts } = sheetCase();
  const S = { w: record.w, h: record.h };
  const lines = sheet.lines.filter((l) => l.block === "b");
  const mar = sheet.margins[0];
  const bar = { x: mar[0] + 2, y: lines[1].box[1] + 0.3, w: 0.6, h: lines[3].box[1] + lines[3].box[3] - lines[1].box[1] - 0.6 };
  const got = markRanges(sheet, { id: "s1", kind: "sidebar", box: frac(bar, S), lines: [] }, { sheet: S }, { texts });
  assert.deepEqual(got, [{ block: "b", start: lines[1].start, end: lines[3].end }]);
  const note = { x: mar[0] + 6, y: lines[2].box[1] + 0.5, w: 30, h: lines[2].box[3] - 1 };
  assert.deepEqual(linesBesideNote(sheet, note), [{ block: "b", start: lines[2].start, end: lines[2].end }]);
  // A thin note between two lines still finds the line at its middle.
  const thin = { x: mar[0] + 6, y: lines[2].box[1] + lines[2].box[3] * 0.4, w: 20, h: 0.5 };
  assert.equal(linesBesideNote(sheet, thin)[0].block, "b");
});

test("textMarks lists ranged marks by kind; marks on no words are left out; rangeText and rangeBoxes", () => {
  const { sheet, record, texts } = sheetCase();
  const S = { w: record.w, h: record.h };
  const l = sheet.lines.find((x) => x.block === "c");
  const box = charBox(l, l.start, l.start + 10);
  const far = { x: 2, y: 2, w: 3, h: 3 };
  const result = { sheet: S, highlights: [frac(box, S), frac(far, S)] };
  const marks = [
    { id: "h1", kind: "highlight", color: "green", box: frac(box, S), highlights: [0], lines: [] },
    { id: "h2", kind: "highlight", color: "yellow", box: frac(far, S), highlights: [1], lines: [] },
    { id: "n1", kind: "note", box: frac(far, S), highlights: [], lines: [] },
  ];
  const got = textMarks(record, result, marks, { texts });
  assert.equal(got.length, 1);
  assert.equal(got[0].markId, "h1");
  assert.equal(got[0].kind, "highlight");
  assert.equal(got[0].color, "green");
  const words = rangeText(texts, got[0].ranges[0]);
  assert.equal(texts.get("c").startsWith(words), true);
  const boxes = rangeBoxes(record, got[0].ranges[0]);
  assert.equal(boxes.length, 1);
  assert.ok(Math.abs(boxes[0][0] - l.box[0]) < 0.01);
  assert.ok(Math.abs(boxes[0][1] - l.box[1]) < 0.01);
});

test("unionRanges joins overlapping, touching and space-apart ranges of one block, and keeps blocks apart", () => {
  const texts = new Map([["a", "one two three four"], ["b", "five six"]]);
  assert.deepEqual(unionRanges([{ block: "a", start: 8, end: 13 }, { block: "a", start: 0, end: 7 }, { block: "b", start: 0, end: 4 }], texts), [
    { block: "a", start: 0, end: 13 }, { block: "b", start: 0, end: 4 },
  ]);
  assert.deepEqual(unionRanges([{ block: "a", start: 0, end: 3 }, { block: "a", start: 8, end: 13 }], texts), [
    { block: "a", start: 0, end: 3 }, { block: "a", start: 8, end: 13 },
  ]);
  assert.deepEqual(unionRanges([{ block: "a", start: 0, end: 3 }, { block: "a", start: 4, end: 7 }]), [{ block: "a", start: 0, end: 7 }]);
});
