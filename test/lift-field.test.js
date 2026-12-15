// Poster L2-3: local correction after the global registration. A shift field over patches (edge-window matching,
// neighbour-median repair, a smooth bilinear field) undoes a paper curl; patches that disagree reject the photo.
import assert from "node:assert/strict";
import test from "node:test";

import { liftPhoto } from "../src/model/lift/index.js";
import { fieldAt, fieldRow, fieldUsable, localField } from "../src/model/lift/register.js";
import { toGray } from "../src/model/lift/raster.js";
import { warp } from "../src/model/lift/homography.js";
import { bandSheet, makeCase, makePhoto, makeSheet, maskIoU, originalRenderer, printMask, renderPenMask } from "./fixtures/lift-synth.js";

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

test("a photo of another page: patch shifts disagree, rejected as could-not-line-up", async () => {
  const c = makeCase(6, { long: 1400 });
  const d = makeCase(7, { long: 1400 });
  const r = await liftPhoto(c.photo, { renderOriginal: d.renderOriginal, sheetSize: c.desc.sheet });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "could-not-line-up");
  assert.ok(r.field.share > 0.34);
  const same = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet });
  assert.equal(same.ok, true);
});

// Poster L4-1: a field measured on too few patches, or on one row or one column, is not used and cannot reject.
test("fieldUsable: one measured row of a 14 x 11 grid is not usable; a field spread over the page is", () => {
  const gw = 14, gh = 11;
  const row = new Uint8Array(gw * gh);
  for (let gx = 1; gx <= 12; gx += 1) row[5 * gw + gx] = 1;
  assert.equal(fieldUsable(row, gw, gh), false);
  const col = new Uint8Array(gw * gh);
  for (let gy = 0; gy < gh; gy += 1) col[gy * gw + 3] = 1;
  assert.equal(fieldUsable(col, gw, gh), false, "one column");
  const few = new Uint8Array(gw * gh);
  for (const i of [0, 20, 40, 60, 80, 100, 120, 140]) few[i] = 1;
  assert.equal(fieldUsable(few, gw, gh), false, "8 of 154 patches");
  const spread = new Uint8Array(gw * gh);
  for (let i = 0; i < spread.length; i += 3) spread[i] = 1;
  assert.equal(fieldUsable(spread, gw, gh), true);
});

function patchShifted(img, W, H, patch, shiftOf) {
  return warp(img, I, W, H, (y, dx, dy) => {
    for (let x = 0; x < W; x += 1) {
      const s = shiftOf(Math.floor(x / patch), Math.floor(y / patch));
      dx[x] = s.x; dy[x] = s.y;
    }
  });
}

test("one row of patches that disagree: the field is not usable and does not reject", () => {
  const desc = bandSheet(5, { y0: 123, y1: 136 });
  const W = 1100, H = Math.round((W * desc.sheet.h) / desc.sheet.w);
  const img = originalRenderer(desc)(W, H);
  const patch = Math.round(H / 14);
  const moved = patchShifted(img, W, H, patch, (gx) => ({ x: gx % 2 ? 3 : -3, y: 0 }));
  const f = localField(toGray(moved), toGray(img), W, H, { patch });
  let rows = new Set();
  for (let i = 0; i < f.measured.length; i += 1) if (f.measured[i]) rows.add((i / f.gw) | 0);
  assert.equal(rows.size, 1, `measured rows ${[...rows]}`);
  assert.ok(f.share > 0.34, `outlier share ${f.share}`);
  assert.equal(f.usable, false);
  assert.equal(f.ok, true);
});

test("a well-covered page torn into patches that disagree still rejects", () => {
  const desc = makeSheet(31, { pens: 0, highlights: 0 });
  const W = 900, H = 1160;
  const img = originalRenderer(desc)(W, H);
  const patch = Math.round(H / 14);
  const moved = patchShifted(img, W, H, patch, (gx, gy) => ((gx + gy) % 2 ? { x: 3, y: 2 } : { x: -3, y: -2 }));
  const f = localField(toGray(moved), toGray(img), W, H, { patch });
  assert.equal(f.usable, true);
  assert.equal(f.ok, false, `outlier share ${f.share}`);
});

test("a drawing with one band of content lifts with no field, even when its patches disagree", async () => {
  const desc = bandSheet(5);
  const { photo } = makePhoto(desc, { seed: 5, width: 1470, height: 1960, tiltMax: 10 });
  const opts = { renderOriginal: originalRenderer(desc), sheetSize: desc.sheet };
  const r = await liftPhoto(photo, opts);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.sparse, false);
  assert.equal(r.field, null);
  assert.equal(r.reason, "");
  assert.ok(r.strokes.length >= 1);
  // A stricter outlier limit makes most of that one row disagree: still no reject.
  const strict = await liftPhoto(photo, { ...opts, field: { outlier: 0.1 } });
  assert.equal(strict.ok, true, strict.reason);
  assert.equal(strict.field, null);
});
