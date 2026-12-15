// Poster L2-3: local correction after the global registration. A shift field over patches (edge-window matching,
// neighbour-median repair, a smooth bilinear field) undoes a paper curl; patches that disagree reject the photo.
import assert from "node:assert/strict";
import test from "node:test";

import { liftPhoto } from "../src/model/lift/index.js";
import { fieldAt, fieldRow, localField } from "../src/model/lift/register.js";
import { toGray } from "../src/model/lift/raster.js";
import { warp } from "../src/model/lift/homography.js";
import { makeCase, makeSheet, maskIoU, originalRenderer, printMask, renderPenMask } from "./fixtures/lift-synth.js";

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];

test("localField recovers a smooth non-affine shift to a third of a pixel", () => {
  const desc = makeSheet(31, { pens: 0, highlights: 0 });
  const W = 900, H = 1160;
  const img = originalRenderer(desc)(W, H);
  const d = (x, y) => ({ x: 2.5 * Math.sin((Math.PI * x) / W) * Math.sin((2 * Math.PI * y) / H), y: -2 * Math.sin((Math.PI * y) / H) * Math.cos((1.5 * Math.PI * x) / W) });
  // The photo shows original pixel (x, y) at (x, y) - d: warped(x + d) = original(x).
  const moved = warp(img, I, W, H, (y, dx, dy) => {
    for (let x = 0; x < W; x += 1) {
      let q = { x: x + 0.5, y: y + 0.5 };
      for (let k = 0; k < 6; k += 1) { const s = d(q.x, q.y); q = { x: x + 0.5 - s.x, y: y + 0.5 - s.y }; }
      dx[x] = q.x - x - 0.5; dy[x] = q.y - y - 0.5;
    }
  });
  const f = localField(toGray(moved), toGray(img), W, H);
  assert.equal(f.ok, true);
  let worst = 0;
  let sum = 0;
  let cnt = 0;
  for (let y = 0.2 * H; y < 0.8 * H; y += 37) for (let x = 0.2 * W; x < 0.8 * W; x += 41) {
    const got = fieldAt(f, x, y);
    const want = d(x, y);
    const e = Math.hypot(got.x - want.x, got.y - want.y);
    worst = Math.max(worst, e); sum += e; cnt += 1;
  }
  assert.ok(sum / cnt < 0.35, `mean field error ${sum / cnt}`);
  assert.ok(worst < 1, `worst field error ${worst}`);
  assert.ok(f.share < 0.1, `outlier share ${f.share}`);
});

test("fieldRow is fieldAt along a row of pixel centres", () => {
  const f = { gw: 3, gh: 2, w: 300, h: 200, dx: Float32Array.from([0, 1, 2, 3, 4, 5]), dy: Float32Array.from([5, 4, 3, 2, 1, 0]) };
  const dx = new Float32Array(300);
  const dy = new Float32Array(300);
  fieldRow(f, 120, dx, dy);
  for (const x of [0, 49, 50, 77, 150, 299]) {
    const p = fieldAt(f, x + 0.5, 120.5);
    assert.ok(Math.abs(p.x - dx[x]) < 1e-5 && Math.abs(p.y - dy[x]) < 1e-5, `x ${x}`);
  }
});

test("an outlier patch takes the median of its neighbours", () => {
  const desc = makeSheet(33, { pens: 0, highlights: 0 });
  const W = 700, H = 900;
  const img = toGray(originalRenderer(desc)(W, H));
  const other = toGray(originalRenderer(makeSheet(34, { pens: 0, highlights: 0 }))(W, H));
  // One patch of the "photo" comes from another page.
  const photo = Float32Array.from(img);
  for (let y = 300; y < 400; y += 1) for (let x = 300; x < 400; x += 1) photo[y * W + x] = other[y * W + x];
  const f = localField(photo, img, W, H, { patch: 100 });
  assert.equal(f.ok, true);
  const p = fieldAt(f, 350, 350);
  assert.ok(Math.hypot(p.x, p.y) < 0.6, `repaired shift ${p.x}, ${p.y}`);
});

test("a curled sheet lifts far better with the field than without", async () => {
  const c = makeCase(2002, { long: 1800, curl: 0.5 });
  const score = (r) => maskIoU(r.penMask, renderPenMask(c.desc, r.size.w, r.size.h), printMask(c.desc, r.size.w, r.size.h, 2));
  const on = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet });
  const off = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet, field: false });
  assert.equal(on.ok, true);
  assert.ok(on.field && on.field.spread > 1, "the field moved the photo");
  assert.ok(score(on) > 0.88, `pen IoU with field ${score(on)}`);
  assert.ok(score(on) > score(off) + 0.05, `with ${score(on)} without ${score(off)}`);
  assert.equal(on.reason, "");
});

test("a photo of another page: patch shifts disagree, rejected as could not line up", async () => {
  const c = makeCase(6, { long: 1400 });
  const d = makeCase(7, { long: 1400 });
  const r = await liftPhoto(c.photo, { renderOriginal: d.renderOriginal, sheetSize: c.desc.sheet });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "could not line up");
  assert.ok(r.field.share > 0.34);
  const same = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet });
  assert.equal(same.ok, true);
});
