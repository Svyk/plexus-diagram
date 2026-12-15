// Poster L4-8: a sparse sheet whose print sits off the marks is registered again with a wider search, and print that
// still comes back as ink is kept but flagged (suspect, "not-lined-up").
import assert from "node:assert/strict";
import test from "node:test";

import { SUSPECT_SHARE, liftPhoto, printInkShare } from "../src/model/lift/index.js";
import { makeCase } from "./fixtures/lift-synth.js";

// The original with its content moved up by mm (the photo's print then sits mm lower than the marks say).
const moved = (render, mm, sheet) => (W, H) => {
  const o = render(W, H);
  const k = Math.round((mm * H) / sheet.h);
  const d = new Uint8ClampedArray(o.data.length).fill(255);
  for (let y = 0; y < H; y += 1) {
    const ys = y + k;
    if (ys >= 0 && ys < H) d.set(o.data.subarray(ys * W * 4, (ys + 1) * W * 4), y * W * 4);
  }
  return { width: W, height: H, data: d };
};
const sparse = (seed) => makeCase(seed, { long: 1600, landscape: false, sparse: true });

test("printInkShare: pen that is the print moved reads near 1 with the move; ink elsewhere reads low", () => {
  const w = 400, h = 300, scale = 2;
  const gray = new Uint8Array(w * h).fill(255);
  for (let y = 100; y < 104; y += 1) for (let x = 50; x < 350; x += 1) gray[y * w + x] = 20;
  for (let y = 100; y < 200; y += 1) for (let x = 200; x < 203; x += 1) gray[y * w + x] = 20;
  const pen = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i += 1) if (gray[i] < 160) {
    const x = (i % w) + 10, y = ((i / w) | 0) - 6;
    pen[y * w + x] = 1;
  }
  const s = printInkShare(pen, gray, w, h, scale);
  assert.ok(s.share > 0.9, `${s.share}`);
  assert.ok(Math.abs(s.dx - 5) <= 0.5 && Math.abs(s.dy + 3) <= 0.5, `${s.dx} ${s.dy}`);
  const note = new Uint8Array(w * h);
  for (let y = 250; y < 253; y += 1) for (let x = 60; x < 140; x += 1) note[y * w + x] = 1;
  assert.ok(printInkShare(note, gray, w, h, scale).share < 0.15);
  assert.equal(printInkShare(note, new Uint8Array(w * h).fill(255), w, h, scale).share, 0);
});

test("lined-up sparse sheets are not suspect", async () => {
  for (const seed of [1, 5, 6]) {
    const c = sparse(seed);
    const r = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet });
    assert.equal(r.ok, true);
    assert.equal(r.suspect, false, `seed ${seed} share ${r.printShare}`);
    assert.ok(r.printShare < SUSPECT_SHARE);
    assert.equal(r.reason, "", `seed ${seed}`);
  }
});

test("print 12 mm off the marks: the wider registration lines it up and only the real ink is lifted", async () => {
  const c = sparse(3);
  const r = await liftPhoto(c.photo, { renderOriginal: moved(c.renderOriginal, 12, c.desc.sheet), sheetSize: c.desc.sheet });
  assert.equal(r.ok, true);
  assert.equal(r.reason, "");
  assert.equal(r.wide, true);
  assert.equal(r.suspect, false);
  // The same strokes as with the true original, give or take a piece.
  const plain = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet });
  assert.ok(Math.abs(r.strokes.length - plain.strokes.length) <= 3, `${r.strokes.length} vs ${plain.strokes.length}`);
  const off = await liftPhoto(c.photo, { renderOriginal: moved(c.renderOriginal, 12, c.desc.sheet), sheetSize: c.desc.sheet, wide: false });
  assert.equal(off.reason, "not-lined-up");
  assert.ok(off.strokes.length > 2 * plain.strokes.length);
});

test("print the registration cannot line up comes back as suspect ink with the warning", async () => {
  const c = sparse(1);
  const r = await liftPhoto(c.photo, { renderOriginal: moved(c.renderOriginal, 12, c.desc.sheet), sheetSize: c.desc.sheet });
  assert.equal(r.ok, true);
  assert.equal(r.reason, "not-lined-up");
  assert.equal(r.suspect, true);
  assert.ok(r.printShare > SUSPECT_SHARE);
  assert.ok(r.strokes.length > 0);
  assert.ok(r.marks.length > 0);
});
