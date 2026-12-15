// Poster L6-4: a size list with no usable entry returns ok false with a reason instead of throwing.
import assert from "node:assert/strict";
import test from "node:test";

import { findSheet, liftPhoto, probeMarks } from "../src/model/lift/index.js";
import { toGray } from "../src/model/lift/raster.js";
import { makeCase } from "./fixtures/lift-synth.js";

const c = makeCase(6, { long: 1000 });

test("L6-4: an empty size list, or one with no entry over 0, gives no-sheet-size", async () => {
  for (const sheetSize of [[], [{ w: 0, h: 0 }, null, { w: 210 }], [{ w: -1, h: 297 }]]) {
    let called = 0;
    const r = await liftPhoto(c.photo, { sheetSize, renderOriginal: (...a) => { called += 1; return c.renderOriginal(...a); } });
    assert.deepEqual([r.ok, r.reason], [false, "no-sheet-size"], JSON.stringify(sheetSize));
    assert.equal(called, 0);
    const p = probeMarks(c.photo, { sheetSize });
    assert.deepEqual([p.marked, p.reason], [false, "no-sheet-size"]);
  }
  assert.equal(findSheet(c.photo, toGray(c.photo), []), null);
  // A list with one usable entry still lifts.
  const ok = await liftPhoto(c.photo, { sheetSize: [{ w: 0, h: 0 }, c.desc.sheet], renderOriginal: c.renderOriginal });
  assert.equal(ok.ok, true, ok.reason);
});
