// MN-12 item 7: laying out a long text is fast, and none of it is start code: the layout lives in a lazy piece and
// runs only once the print dialog is open and has read the text.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { PIECES } from "../scripts/pieces.mjs";
import { MAX_PAGE_BLOCKS, layoutText, monoMeasure } from "../src/model/print-text.js";
import { openTextPrintDialog } from "../src/view/print-dialog.js";
import { stopwatch } from "./fixtures/cpu-clock.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const BUDGET_MS = (process.env.CI ? 2 : 1) * 150;
const WORDS = ["the", "river", "crossing", "needed", "a", "longer", "span", "than", "any", "timber", "beam", "could", "carry", "so", "iron", "chains", "were", "hung", "between", "towers"];
const blocks = Array.from({ length: MAX_PAGE_BLOCKS }, (_, i) => ({
  id: `uid${i}`,
  text: Array.from({ length: 25 + (i % 40) }, (_, k) => WORDS[(i * 3 + k * 7) % WORDS.length]).join(" "),
  kind: i % 25 === 0 ? "h2" : i % 4 === 1 ? "li" : "p",
  level: i % 3,
}));

test(`2,000 blocks lay out in under ${BUDGET_MS} ms with the fixed-width measure`, () => {
  for (const columns of [1, 2]) {
    layoutText({ blocks: blocks.slice(0, 50), layout: { columns }, measure: monoMeasure(0.5) });
    let best = Infinity;
    let out = null;
    for (let run = 0; run < 3; run += 1) {
      const elapsed = stopwatch();
      out = layoutText({ title: "Chains and towers", blocks, layout: { columns }, measure: monoMeasure(0.5) });
      best = Math.min(best, elapsed());
    }
    assert.ok(out.sheets.length > 60, `${columns} col: ${out.sheets.length} sheets`);
    assert.ok(best < BUDGET_MS, `${columns} col: ${best.toFixed(1)} ms`);
  }
});

test("the layout is in the lift piece and the dialog in the print piece; nothing runs before the dialog reads the text", async () => {
  assert.ok(PIECES.lift.includes("src/model/print-text.js"));
  assert.deepEqual(PIECES.print, ["src/view/print-dialog.js"]);
  const built = readFileSync(new URL("../deploy/extension.js", import.meta.url), "utf8");
  assert.ok(!built.includes("layoutText needs measure") && !built.includes("One column, notes on the right"), "deflated inside pieces");
  const stub = createDomStub();
  const restore = stub.install();
  try {
    let measured = 0;
    let release = null;
    const dialog = openTextPrintDialog({
      doc: stub.document, host: null, boardUid: "b1", storage: null,
      measure: (text, font) => { measured += 1; return String(text).length * font.size * 0.5; },
      load: () => new Promise((resolve) => { release = resolve; }),
      write: async () => ({ ok: true }),
    });
    assert.equal(measured, 0, "no layout before the text is read");
    assert.equal(dialog.state.count, 0);
    release({ title: "T", blocks: blocks.slice(0, 20), marks: [], source: { kind: "page", uid: "p" } });
    await dialog.ready;
    assert.ok(measured > 0);
    assert.ok(dialog.state.count >= 1);
    dialog.close();
  } finally { restore(); }
});
