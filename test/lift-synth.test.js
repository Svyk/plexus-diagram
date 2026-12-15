// Poster L1-7: the synthetic photo generator and the scores the lift gates use.
import assert from "node:assert/strict";
import test from "node:test";

import { cornerError, highlightF1, jpegSim, makeCase, makeSheet, maskIoU, renderPenMask, strokesMask } from "./fixtures/lift-synth.js";

test("cases are deterministic per seed and differ between seeds", () => {
  const a = makeCase(4, { long: 600 });
  const b = makeCase(4, { long: 600 });
  const c = makeCase(5, { long: 600 });
  assert.deepEqual(a.truth.corners, b.truth.corners);
  assert.equal(Buffer.compare(Buffer.from(a.photo.data), Buffer.from(b.photo.data)), 0);
  assert.notDeepEqual(a.truth.corners, c.truth.corners);
  assert.ok(a.truth.tilt >= 0 && a.truth.tilt <= 25);
});

test("the camera keeps the whole sheet in frame and tilts up to 25 degrees", () => {
  for (let seed = 1; seed <= 6; seed += 1) {
    const { truth, photo } = makeCase(seed, { long: 500, jpeg: 0 });
    for (const p of truth.pageCorners) assert.ok(p.x > 0 && p.y > 0 && p.x < photo.width && p.y < photo.height);
  }
  assert.equal(makeCase(7, { long: 500, tiltMax: 25, tiltFixed: true }).truth.tilt, 25);
});

test("jpegSim keeps flat colour and softens a hard edge without moving it", () => {
  const w = 32, h = 16;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) data.set(x < 13 ? [240, 240, 230, 255] : [30, 30, 40, 255], (y * w + x) * 4);
  const before = Uint8ClampedArray.from(data);
  jpegSim({ width: w, height: h, data }, 70);
  assert.ok(Math.abs(data[(8 * w + 2) * 4] - 240) <= 6);
  assert.ok(Math.abs(data[(8 * w + 28) * 4] - 30) <= 6);
  let changed = 0;
  for (let i = 0; i < data.length; i += 1) if (data[i] !== before[i]) changed += 1;
  assert.ok(changed > 0);
  assert.ok(data[(8 * w + 11) * 4] > data[(8 * w + 14) * 4]);
});

test("scores: corner error, mask IoU with a skip mask, highlight F1, stroke masks", () => {
  const sq = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  assert.equal(cornerError(sq, sq.map((p, i) => (i === 2 ? { x: 13, y: 14 } : p))), 5);
  assert.equal(maskIoU(Uint8Array.from([1, 1, 0, 0]), Uint8Array.from([1, 0, 1, 0])), 1 / 3);
  assert.equal(maskIoU(Uint8Array.from([1, 1, 0, 0]), Uint8Array.from([1, 0, 1, 0]), Uint8Array.from([0, 1, 1, 0])), 1);
  const desc = makeSheet(3, { highlights: 2 });
  const exact = desc.highlights.map((hl) => ({ color: hl.color, x: hl.x0 / desc.sheet.w, y: hl.y0 / desc.sheet.h, w: (hl.x1 - hl.x0) / desc.sheet.w, h: (hl.y1 - hl.y0) / desc.sheet.h }));
  assert.ok(highlightF1(exact, desc) > 0.99);
  const wrong = exact.map((r) => ({ ...r, color: r.color === "red" ? "blue" : "red" }));
  assert.equal(highlightF1(wrong, desc), 0);
  assert.equal(highlightF1([], desc), 0);
  const W = 400, H = Math.round(400 * desc.sheet.h / desc.sheet.w);
  const truth = renderPenMask(desc, W, H);
  const again = strokesMask(desc.pens.map((p) => ({ points: p.points, width: p.width })), desc.sheet, W, H);
  assert.ok(maskIoU(truth, again) > 0.99);
});
