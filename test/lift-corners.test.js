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

test("L6-2: pageCorners are the paper's corners, and fed back as corners they give the same lift", async () => {
  const a = await auto();
  assert.equal(a.pageCorners.length, 4);
  // Near the true paper corners (a few photo px), not the finder centres about 18.5 mm in.
  const px = c.truth.pxPerMm;
  a.pageCorners.forEach((p, k) => {
    const t = c.truth.pageCorners[k];
    assert.ok(Math.hypot(p.x - t.x, p.y - t.y) < 2 * px, `corner ${k} is ${(Math.hypot(p.x - t.x, p.y - t.y) / px).toFixed(1)} mm off`);
  });
  const r = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: [a.sheet], corners: a.pageCorners });
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.suspect, false);
  assert.ok(Math.abs(r.strokes.length - a.strokes.length) <= 1, `${r.strokes.length} strokes, normal lift ${a.strokes.length}`);
  assert.deepEqual(r.marks.map((m) => m.kind), a.marks.map((m) => m.kind));
  // The same corners come back again.
  r.pageCorners.forEach((p, k) => assert.ok(Math.hypot(p.x - a.pageCorners[k].x, p.y - a.pageCorners[k].y) < 0.5));
});
