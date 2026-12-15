// Poster L2-5: subtraction as a windowed minimum difference on grey values, the window sized per patch from the
// registration's patch residual (Nakai, Iwata, Kise 2008, 3.4), in place of L1's fixed 2 px window.
import assert from "node:assert/strict";
import test from "node:test";

import { windowRadii, windowedMin } from "../src/model/lift/separate.js";
import { minFilter } from "../src/model/lift/raster.js";
import { liftPhoto } from "../src/model/lift/index.js";
import { makeCase, maskIoU, renderPenMask } from "./fixtures/lift-synth.js";

test("windowedMin uses each patch's own radius", () => {
  const w = 40, h = 30;
  const plane = new Float32Array(w * h);
  let s = 3;
  for (let i = 0; i < plane.length; i += 1) { s = (s * 1103515245 + 12345) >>> 0; plane[i] = (s >>> 16) % 256; }
  const win = { gw: 2, gh: 1, r: Uint8Array.from([1, 3]) };
  const got = windowedMin(plane, w, h, win);
  const m1 = minFilter(plane, w, h, 1);
  const m3 = minFilter(plane, w, h, 3);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = y * w + x;
    assert.equal(got[i], x < 20 ? m1[i] : m3[i], `(${x}, ${y})`);
  }
  assert.deepEqual(Array.from(windowedMin(plane, w, h, { gw: 1, gh: 1, r: Uint8Array.from([2]) })), Array.from(minFilter(plane, w, h, 2)));
});

test("windowRadii: small residual gives 1 px, large or unmeasured gives the cap", () => {
  const field = { gw: 4, gh: 1, measured: Uint8Array.from([1, 1, 1, 0]), outliers: Uint8Array.from([0, 0, 1, 0]), resid: Float32Array.from([0.05, 0.4, 0.05, 0]) };
  assert.deepEqual(Array.from(windowRadii(field).r), [1, 2, 2, 2]);
  assert.deepEqual(Array.from(windowRadii(field, { max: 3, k: 10 }).r), [2, 3, 3, 3]);
});

test("the windowed subtraction keeps more pen near print than L1's fixed 2 px window", async () => {
  const c = makeCase(6, { long: 1800 });
  const lift = (windowOpts) => liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet, windowOpts });
  const win = await lift(undefined);
  const dil = await lift({ min: 2, max: 2 });
  const truth = renderPenMask(c.desc, win.size.w, win.size.h);
  const a = maskIoU(win.penMask, truth);
  const b = maskIoU(dil.penMask, truth);
  assert.ok(a > b + 0.005, `full-mask pen IoU window ${a}, fixed ${b}`);
});
