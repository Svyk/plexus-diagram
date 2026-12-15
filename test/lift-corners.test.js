// Poster L6: corners placed by hand (Retry in the lift dialog) and the corners a lift gives back for them.
import assert from "node:assert/strict";
import test from "node:test";

import { liftPhoto } from "../src/model/lift/index.js";
import { makeCase } from "./fixtures/lift-synth.js";

const c = makeCase(1, { long: 2400, landscape: false });
const sheet = c.desc.sheet;
const nearStrip = (r) => r.strokes.filter((s) => s.points.some((p) => p.y > sheet.h - 25)).length;
let autoRun = null;
const auto = () => (autoRun ||= liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: sheet }));

test("L6-1: corners placed on the paper's edge never lift the finders or the code strip as ink", async () => {
  const a = await auto();
  assert.equal(a.ok, true);
  assert.equal(a.other.length, 0);
  assert.equal(nearStrip(a), 0);
  const r = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: [sheet], corners: c.truth.pageCorners });
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.marked, false);
  assert.equal(r.other.length, 0, "no finder comes back as another region");
  assert.equal(nearStrip(r), 0, "no code cell comes back as a pen stroke");
  assert.ok(Math.abs(r.strokes.length - a.strokes.length) <= 1, `${r.strokes.length} strokes, normal lift ${a.strokes.length}`);
  assert.deepEqual(r.marks.map((m) => m.kind), a.marks.map((m) => m.kind));
});
