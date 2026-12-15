// Poster L2-2: liftPhoto tells renderOriginal what the photo showed: the sheet id read from the code (null if none),
// whether the code passed its check, the page corners in photo pixels (TL TR BR BL), and whether marks were found.
import assert from "node:assert/strict";
import test from "node:test";

import { liftPhoto } from "../src/model/lift/index.js";
import { cornerError, makeCase } from "./fixtures/lift-synth.js";

function recorder(c) {
  const calls = [];
  const renderOriginal = (w, h, info) => {
    calls.push({ w, h, info });
    // A promise, as pdf.js renders are.
    return Promise.resolve(c.renderOriginal(w, h));
  };
  return { calls, renderOriginal };
}

test("marked photo: renderOriginal gets the id, codeOk true, the page corners and marked", async () => {
  const c = makeCase(6, { long: 1600 });
  const rec = recorder(c);
  const r = await liftPhoto(c.photo, { renderOriginal: rec.renderOriginal, sheetSize: c.desc.sheet });
  assert.equal(r.ok, true);
  assert.equal(rec.calls.length, 1);
  const { w, h, info } = rec.calls[0];
  assert.deepEqual([w, h], [r.size.w, r.size.h]);
  assert.equal(info.sheetId, c.desc.sheet.id);
  assert.equal(info.codeOk, true);
  assert.equal(info.marked, true);
  assert.equal(info.corners.length, 4);
  assert.ok(cornerError(info.corners, c.truth.pageCorners) < 3, `corner error ${cornerError(info.corners, c.truth.pageCorners)}`);
});

test("marked photo with a damaged code: sheetId null, codeOk false, still marked with page corners", async () => {
  const c = makeCase(6, { long: 1600, codeFlip: 3 });
  const rec = recorder(c);
  const r = await liftPhoto(c.photo, { renderOriginal: rec.renderOriginal, sheetSize: c.desc.sheet });
  assert.equal(r.codeOk, false);
  const { info } = rec.calls[0];
  assert.equal(info.sheetId, null);
  assert.equal(info.codeOk, false);
  assert.equal(info.marked, true);
  assert.ok(cornerError(info.corners, c.truth.pageCorners) < 3);
});

test("unmarked photo: sheetId null, codeOk false, marked false, corners from the page outline", async () => {
  const c = makeCase(1003, { long: 1600, marks: false });
  const rec = recorder(c);
  const r = await liftPhoto(c.photo, { renderOriginal: rec.renderOriginal, sheetSize: c.desc.sheet });
  assert.equal(r.ok, true);
  const { info } = rec.calls[0];
  assert.deepEqual([info.sheetId, info.codeOk, info.marked], [null, false, false]);
  assert.ok(cornerError(info.corners, c.truth.pageCorners) < 4, `corner error ${cornerError(info.corners, c.truth.pageCorners)}`);
});
