// Poster L1-1: typed-array raster helpers shared by the lift modules.
import assert from "node:assert/strict";
import test from "node:test";

import {
  boxBlur,
  components,
  dilateMask,
  distanceSquared,
  erodeMask,
  expandPlane,
  maxFilter,
  minFilter,
  otsu,
  resizeArea,
  samplePlane,
  shrinkPlane,
  toGray,
} from "../src/model/lift/raster.js";

function brute(src, w, h, r, pick) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let v = pick === "max" ? -Infinity : Infinity;
    for (let dy = -r; dy <= r; dy += 1) for (let dx = -r; dx <= r; dx += 1) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      v = pick === "max" ? Math.max(v, src[yy * w + xx]) : Math.min(v, src[yy * w + xx]);
    }
    out[y * w + x] = v;
  }
  return out;
}

const W = 23, H = 17;
const plane = new Float32Array(W * H).map((_, i) => (i * 7919) % 251);

test("max and min filters match a brute-force window", () => {
  for (const r of [1, 3, 6]) {
    assert.deepEqual(Array.from(maxFilter(plane, W, H, r)), Array.from(brute(plane, W, H, r, "max")));
    assert.deepEqual(Array.from(minFilter(plane, W, H, r)), Array.from(brute(plane, W, H, r, "min")));
  }
});

test("boxBlur keeps a constant plane and the mean of a plane with replicated edges", () => {
  const flat = new Float32Array(W * H).fill(42);
  assert.ok(boxBlur(flat, W, H, 4).every((v) => Math.abs(v - 42) < 1e-4));
  const b = boxBlur(plane, W, H, 2);
  let s = 0;
  for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) s += plane[(8 + dy) * W + 10 + dx];
  assert.ok(Math.abs(b[8 * W + 10] - s / 25) < 1e-3);
});

test("dilate and erode a mask by a square", () => {
  const m = new Uint8Array(W * H);
  m[8 * W + 10] = 1;
  const d = dilateMask(m, W, H, 2);
  assert.equal(d.reduce((s, v) => s + v, 0), 25);
  assert.equal(erodeMask(d, W, H, 2).reduce((s, v) => s + v, 0), 1);
});

test("components labels 8-connected pieces with areas and boxes", () => {
  const w = 6, h = 4;
  const m = Uint8Array.from([
    1, 1, 0, 0, 0, 1,
    0, 0, 1, 0, 0, 1,
    0, 0, 0, 0, 0, 0,
    1, 0, 0, 0, 1, 1,
  ]);
  const cc = components(m, w, h);
  assert.equal(cc.count, 4);
  assert.deepEqual(cc.area.slice(1), [3, 2, 1, 2]);
  assert.equal(cc.labels[0], cc.labels[2 + w]);
  assert.deepEqual([cc.x0[1], cc.y0[1], cc.x1[1], cc.y1[1]], [0, 0, 2, 1]);
});

test("distanceSquared is the exact squared distance to the background", () => {
  const w = 9, h = 7;
  const m = new Uint8Array(w * h);
  for (let y = 1; y < 6; y += 1) for (let x = 1; x < 8; x += 1) m[y * w + x] = 1;
  const d = distanceSquared(m, w, h);
  assert.equal(d[0], 0);
  assert.equal(d[1 * w + 1], 1);
  assert.equal(d[3 * w + 4], 9);
  assert.equal(d[2 * w + 2], 4);
});

test("resizeArea averages blocks exactly and toGray uses Rec. 601", () => {
  const w = 4, h = 2;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) data.set([i * 10, 100, 200, 255], i * 4);
  const out = resizeArea({ width: w, height: h, data }, 2, 1);
  assert.deepEqual(Array.from(out.data), [25, 100, 200, 255, 45, 100, 200, 255]);
  const g = toGray({ width: 1, height: 1, data: Uint8ClampedArray.from([255, 0, 0, 255]) });
  assert.ok(Math.abs(g[0] - 76.245) < 1e-3);
});

test("shrink, expand and sample a plane", () => {
  const s = shrinkPlane(plane, W, H, 4);
  assert.equal(s.width, 6);
  assert.equal(s.height, 5);
  const e = expandPlane(new Float32Array(6 * 5).fill(9), 6, 5, 4, W, H);
  assert.ok(e.every((v) => Math.abs(v - 9) < 1e-5));
  const p = Float32Array.from([0, 10, 20, 30]);
  assert.equal(samplePlane(p, 2, 2, 1, 1), 15);
  assert.equal(samplePlane(p, 2, 2, -5, -5), 0);
});

test("otsu splits two populations", () => {
  const p = new Float32Array(1000);
  for (let i = 0; i < 1000; i += 1) p[i] = i < 600 ? 40 + (i % 10) : 210 + (i % 10);
  const t = otsu(p);
  assert.ok(t > 49 && t < 210, `t ${t}`);
});
