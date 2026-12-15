// Poster L1-2: homography from four points, inverse, warp, page outline guess.
import assert from "node:assert/strict";
import test from "node:test";

import { apply, homographyFrom4, invert, multiply, pageQuadGuess, rescale, warp, warpPlane } from "../src/model/lift/homography.js";
import { markCenters, readSheetCode } from "../src/model/lift/marks.js";
import { cornerError, makeCase } from "./fixtures/lift-synth.js";

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test("homographyFrom4 maps each source point onto its target", () => {
  const src = [{ x: 0, y: 0 }, { x: 215.9, y: 0 }, { x: 215.9, y: 279.4 }, { x: 0, y: 279.4 }];
  const dst = [{ x: 210.4, y: 130.2 }, { x: 1590.7, y: 88.1 }, { x: 1702.3, y: 2290.6 }, { x: 101.9, y: 2201.4 }];
  const H = homographyFrom4(src, dst);
  assert.equal(H.length, 9);
  assert.equal(H[8], 1);
  src.forEach((p, k) => {
    const q = apply(H, p);
    near(q.x, dst[k].x, 1e-6, `x${k}`);
    near(q.y, dst[k].y, 1e-6, `y${k}`);
  });
});

test("homographyFrom4 recovers a known projective map at an interior point", () => {
  const T = [1.3, 0.2, 40, -0.1, 0.9, 25, 0.0004, -0.0002, 1];
  const src = [{ x: 3, y: 4 }, { x: 300, y: 10 }, { x: 290, y: 410 }, { x: 8, y: 400 }];
  const H = homographyFrom4(src, src.map((p) => apply(T, p)));
  const p = { x: 151.5, y: 207.25 };
  const a = apply(H, p);
  const b = apply(T, p);
  near(a.x, b.x, 1e-6, "x");
  near(a.y, b.y, 1e-6, "y");
});

test("homographyFrom4 refuses bad input and three collinear points", () => {
  assert.equal(homographyFrom4([], []), null);
  assert.equal(homographyFrom4([{ x: 0, y: 0 }], [{ x: 0, y: 0 }]), null);
  const line = [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }];
  assert.equal(homographyFrom4(line, line), null);
  assert.equal(homographyFrom4([{ x: NaN, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], line), null);
});

test("invert undoes H and multiply composes", () => {
  const H = [1.3, 0.2, 40, -0.1, 0.9, 25, 0.0004, -0.0002, 1];
  const I = multiply(H, invert(H)).map((v, i, a) => v / a[8]);
  [1, 0, 0, 0, 1, 0, 0, 0, 1].forEach((v, i) => near(I[i], v, 1e-9, `I${i}`));
  assert.equal(invert([0, 0, 0, 0, 0, 0, 0, 0, 0]), null);
  const R = rescale(H, 2, 3);
  const p = apply(R, { x: 20, y: 30 });
  const q = apply(H, { x: 10, y: 15 });
  near(p.x, q.x * 3, 1e-9, "rescale x");
  near(p.y, q.y * 3, 1e-9, "rescale y");
});

test("warp samples bilinearly at pixel centres and reads transparent white outside", () => {
  const w = 8, h = 6;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const k = (y * w + x) * 4;
    data[k] = x * 20; data[k + 1] = y * 30; data[k + 2] = 7; data[k + 3] = 255;
  }
  const img = { width: w, height: h, data };
  // Identity reproduces the image.
  const same = warp(img, [1, 0, 0, 0, 1, 0, 0, 0, 1], w, h);
  assert.deepEqual(Array.from(same.data), Array.from(data));
  // A half-pixel shift averages neighbours.
  const half = warp(img, [1, 0, 0.5, 0, 1, 0, 0, 0, 1], w, h);
  assert.equal(half.data[(2 * w + 3) * 4], 70);
  // Far outside: transparent white.
  const out = warp(img, [1, 0, 100, 0, 1, 0, 0, 0, 1], 2, 2);
  assert.deepEqual(Array.from(out.data.slice(0, 4)), [255, 255, 255, 0]);
  const plane = new Float32Array(w * h).map((_, i) => i % w);
  const pw = warpPlane(plane, w, h, [1, 0, 0.5, 0, 1, 0, 0, 0, 1], w, h);
  near(pw[3], 3.5, 1e-6, "plane half shift");
});

test("pageQuadGuess finds the paper of an unmarked photo within 8 px", () => {
  for (const seed of [1, 4]) {
    const c = makeCase(seed, { long: 1600, marks: false });
    const g = pageQuadGuess(c.photo);
    assert.ok(g, `seed ${seed}`);
    const err = cornerError(g.corners, c.truth.pageCorners);
    assert.ok(err < 8, `seed ${seed} page corner error ${err}`);
    assert.ok(g.score > 0.9);
  }
});

test("pageQuadGuess returns null when nothing bright fills the frame", () => {
  const w = 200, h = 150;
  const data = new Uint8ClampedArray(w * h * 4).fill(90);
  for (let y = 10; y < 40; y += 1) for (let x = 10; x < 40; x += 1) data.fill(250, (y * w + x) * 4, (y * w + x) * 4 + 3);
  assert.equal(pageQuadGuess({ width: w, height: h, data }), null);
});

test("readSheetCode reads the id through the right homography and refuses a turned one", () => {
  const c = makeCase(5, { long: 1400 });
  const H = homographyFrom4(markCenters(c.desc.sheet), c.truth.corners);
  const read = readSheetCode(c.photo, H, c.desc.sheet);
  assert.equal(read.ok, true);
  assert.equal(read.id, c.desc.sheet.id);
  const turned = homographyFrom4(markCenters(c.desc.sheet), [1, 2, 3, 0].map((k) => c.truth.corners[k]));
  assert.equal(readSheetCode(c.photo, turned, c.desc.sheet).ok, false);
});
