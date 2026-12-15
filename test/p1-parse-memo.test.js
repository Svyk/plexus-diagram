import test from "node:test";
import assert from "node:assert/strict";
import { memoOf, memoStats, setParseMemo, clearParseMemos } from "../src/model/parse-memo.js";
import { taskAttrId, setTaskAttrNames } from "../src/model/tasks.js";
import { attrName, parseAttr } from "../src/model/attr-model.js";
import { pdfMacroUrl } from "../src/model/pdf.js";
import { isSourceAttrString } from "../src/model/pdf-pin.js";
import { noteSpeedFlags } from "../src/settings.js";

test("memoOf: a second call with the same string does not call the function", () => {
  setParseMemo(true);
  let calls = 0;
  const f = memoOf((s) => { calls += 1; return s.length; });
  assert.equal(f("abc"), 3);
  assert.equal(f("abc"), 3);
  assert.equal(calls, 1);
  assert.equal(f(7), undefined);
});

test("memoOf: null results are remembered; the cap clears the map; off computes every time", () => {
  setParseMemo(true);
  let calls = 0;
  const f = memoOf((s) => { calls += 1; return s === "x" ? null : s; });
  f("x"); f("x");
  assert.equal(calls, 1);
  for (let i = 0; i < 4100; i++) f(`k${i}`);
  const before = calls;
  f("x");
  assert.ok(calls > before, "cleared when full");
  setParseMemo(false);
  const c = calls;
  f("x"); f("x");
  assert.equal(calls, c + 2);
  setParseMemo(true);
});

test("the parseMemo speed flag drives it", () => {
  noteSpeedFlags('{"parseMemo":false}');
  const h = memoStats.hits;
  attrName("Due:: x"); attrName("Due:: x");
  assert.equal(memoStats.hits, h);
  noteSpeedFlags(null);
  attrName("Due2:: x"); attrName("Due2:: x");
  assert.ok(memoStats.hits > h);
});

test("real classifiers: repeat calls hit the memo and answers stay right", () => {
  noteSpeedFlags(null);
  clearParseMemos();
  assert.equal(taskAttrId("BT_attrDue:: [[May 1st, 2026]]"), "due");
  const h = memoStats.hits;
  assert.equal(taskAttrId("BT_attrDue:: [[May 1st, 2026]]"), "due");
  assert.equal(taskAttrId("plain"), null);
  assert.equal(taskAttrId("plain"), null);
  assert.ok(memoStats.hits >= h + 2);
  assert.equal(attrName("Status:: Open"), "Status");
  assert.equal(parseAttr("[[Status]]:: Open").name, "Status");
  assert.equal(pdfMacroUrl("{{[[pdf]]: https://x.test/a.pdf}}"), "https://x.test/a.pdf");
  assert.equal(pdfMacroUrl("{{[[pdf]]: https://x.test/a.pdf}}"), "https://x.test/a.pdf");
  assert.equal(isSourceAttrString("nope"), false);
  assert.equal(isSourceAttrString(null), false);
});

test("renamed Better Tasks attributes clear the task memo", () => {
  noteSpeedFlags(null);
  assert.equal(taskAttrId("Deadline:: x"), null);
  setTaskAttrNames(new Map([["due", new Set(["deadline"])]]));
  assert.equal(taskAttrId("Deadline:: x"), "due");
  setTaskAttrNames(null);
  assert.equal(taskAttrId("Deadline:: x"), null);
});

// P2-1: the string classifiers the shell build calls for every card answer from the memo, and still answer as before.
import { isDrawingString } from "../src/model/drawing-card.js";
import { isQueryString } from "../src/model/query.js";
import { isRoamTableString } from "../src/model/roam-table.js";
import { isSheetString } from "../src/model/sheet-block.js";

test("P2-1: drawing, query, table and sheet classifiers are memoised and unchanged", () => {
  setParseMemo(true);
  const cases = [
    [isDrawingString, "  {{[[excalidraw]]}}", true], [isDrawingString, "{{excalidraw}} x", true], [isDrawingString, "plain", false],
    [isQueryString, " {{[[query]]: {and: [[a]]}}} ", true], [isQueryString, "{{query}}", true], [isQueryString, "no", false],
    [isRoamTableString, "{{[[table]]}}", true], [isRoamTableString, "table", false],
    [isSheetString, "\n{{[[plexus-sheet]]}}", true], [isSheetString, "x", false],
  ];
  for (const [fn, input, want] of cases) {
    assert.equal(fn(input), want, `${fn.name || "fn"} ${JSON.stringify(input)}`);
    const hits = memoStats.hits;
    assert.equal(fn(input), want);
    assert.equal(memoStats.hits, hits + 1, "the second call is a memo hit");
  }
  setParseMemo(false);
  const misses = memoStats.misses;
  assert.equal(isQueryString("{{query}}"), true);
  assert.equal(memoStats.misses, misses, "flag off computes without the memo");
  setParseMemo(true);
});
