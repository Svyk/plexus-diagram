// MN-13 item 8: planning a text lift is quick. A 12-sheet print of a Roam page, five marks lifted from each sheet (three
// highlights, an underline, a note with an arrow): 60 marks planned and turned into writes, ^^wraps^^ included.
import assert from "node:assert/strict";
import test from "node:test";

import { encodeTextMap, layoutText, monoMeasure } from "../src/model/print-text.js";
import { textSheetOf } from "../src/model/lift-text.js";
import { planTextLift, textWriteOps } from "../src/model/lift-apply.js";
import { stopwatch } from "./fixtures/cpu-clock.js";

const BUDGET_MS = (process.env.CI ? 2 : 1) * 30;
const measure = monoMeasure(0.5);
const WORDS = ["the", "river", "crossing", "needed", "a", "longer", "span", "than", "any", "timber", "beam", "could", "carry", "so", "iron", "chains", "were", "hung", "between", "towers"];

function job() {
  const blocks = Array.from({ length: 200 }, (_, i) => ({
    id: `blk${String(i).padStart(6, "0")}`,
    text: Array.from({ length: 50 + (i % 30) }, (_, k) => WORDS[(i * 3 + k * 7) % WORDS.length]).join(" "),
    kind: "p",
  }));
  const plan = layoutText({ title: "Chains and towers", blocks, layout: { paper: "letter" }, measure });
  const strings = new Map(blocks.map((b) => [b.id, b.text]));
  const source = { kind: "page", blocks, strings, resolve: () => "" };
  const sheets = [];
  for (let i = 0; i < 12; i += 1) {
    const s = plan.sheets[i];
    const record = { w: s.w, h: s.h, layout: plan.layout, map: encodeTextMap(plan, i, { title: "Chains and towers", measure }) };
    sheets.push({ record, result: resultFor(record) });
  }
  return { sheets, source, count: plan.sheets.length };
}

// Five marks on one sheet, drawn over the words the map puts there.
function resultFor(record) {
  const sheet = textSheetOf(record);
  const S = { w: record.w, h: record.h };
  const fr = (b) => ({ x: b.x / S.w, y: b.y / S.h, w: b.w / S.w, h: b.h / S.h });
  const body = sheet.lines.filter((l) => l.block);
  const result = { ok: true, sheet: S, strokes: [], highlights: [], marks: [] };
  const band = (l, a, b) => ({ x: l.box[0] + l.box[2] * a, y: l.box[1] + l.box[3] * 0.1, w: l.box[2] * (b - a), h: l.box[3] * 0.85 });
  [3, 12, 21].forEach((k, i) => {
    const b = band(body[k], 0.2, 0.5);
    result.highlights.push({ ...fr(b), color: "yellow" });
    result.marks.push({ id: `h${i}`, kind: "highlight", color: "yellow", box: fr(b), highlights: [i], strokes: [], lines: [] });
  });
  const ul = band(body[30], 0.1, 0.3);
  const under = { x: ul.x, y: body[30].box[1] + body[30].box[3] * 0.92, w: ul.w, h: 0.4 };
  result.strokes.push({ color: "#2050c0", width: 0.4, points: [{ x: under.x, y: under.y }, { x: under.x + under.w, y: under.y }] });
  result.marks.push({ id: "u0", kind: "underline", color: "", box: fr(under), strokes: [0], highlights: [], lines: [fr(ul)] });
  const mar = sheet.margins[0];
  const note = { x: mar[0] + 4, y: body[3].box[1], w: 24, h: 4 };
  result.strokes.push({ color: "#202020", width: 0.4, points: Array.from({ length: 40 }, (_, i) => ({ x: note.x + i * 0.6, y: note.y + 2 + Math.sin(i) })) });
  result.strokes.push({ color: "#202020", width: 0.4, points: [{ x: note.x - 1, y: note.y + 2 }, { x: body[3].box[0] + body[3].box[2] * 0.5, y: note.y + 2 }] });
  result.marks.push({ id: "n0", kind: "note", color: "#202020", box: fr(note), strokes: [1], highlights: [], lines: [], anchors: [{ mark: "h0", via: "arrow", by: "a0" }, { mark: "h1", via: "line", by: "a0" }] });
  result.marks.push({ id: "a0", kind: "arrow", color: "#202020", box: fr({ x: note.x - 30, y: note.y, w: 30, h: 4 }), strokes: [2], highlights: [], lines: [], linksNote: "n0" });
  return result;
}

const planAll = (j) => {
  let marks = 0;
  let ops = 0;
  let n = 0;
  const generateUid = () => `x${String((n += 1)).padStart(8, "0")}`;
  for (const s of j.sheets) {
    const plan = planTextLift({ record: s.record, result: s.result, source: j.source, measure, texts: new Map([["n0", "longer span"]]) });
    marks += plan.spans.length + plan.marginNotes.length + plan.keptInk.length;
    const made = textWriteOps({ plan, source: j.source, generateUid, sheetUid: "sheet" });
    ops += made.ok ? made.ops.length : 0;
  }
  return { marks, ops };
};

test(`60 marks on a 12-sheet text print plan and turn into writes in under ${BUDGET_MS} ms`, () => {
  const j = job();
  assert.ok(j.count >= 12, `${j.count} sheets`);
  const first = planAll(j);
  assert.equal(first.marks, 60, "every mark planned");
  assert.ok(first.ops >= 12 * 4, `${first.ops} writes`);
  let best = Infinity;
  for (let run = 0; run < 3; run += 1) {
    const elapsed = stopwatch();
    planAll(j);
    best = Math.min(best, elapsed());
  }
  assert.ok(best < BUDGET_MS, `${best.toFixed(1)} ms`);
});
