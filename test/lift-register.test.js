// Poster L1-3: fine registration of a warped photo against the rendered original.
import assert from "node:assert/strict";
import test from "node:test";

import { warpPlane } from "../src/model/lift/homography.js";
import { toGray } from "../src/model/lift/raster.js";
import { REGISTER_LIMIT, affineToH, gradientMagnitude, refineRegistration } from "../src/model/lift/register.js";
import { makeSheet, renderSheet } from "./fixtures/lift-synth.js";

const W = 640;
const H = 828;
const desc = makeSheet(21);
const original = toGray(renderSheet(desc, W, H, { pens: false, highlights: false, marks: false }));

// The photo raster, displaced: P(A x) = original(x), so P = original warped by A^-1.
function displaced(A) {
  const [a, b, c, d, e, f] = A;
  const det = a * e - b * d;
  const inv = [e / det, -b / det, (b * f - c * e) / det, -d / det, a / det, (c * d - a * f) / det, 0, 0, 1];
  return warpPlane(original, W, H, inv, W, H);
}

const apply = (A, x, y) => [A[0] * x + A[1] * y + A[2], A[3] * x + A[4] * y + A[5]];

test("gradientMagnitude is scaled to mean 1", () => {
  const g = gradientMagnitude(original, W, H);
  const mean = g.reduce((s, v) => s + v, 0) / g.length;
  assert.ok(Math.abs(mean - 1) < 1e-3);
});

test("refineRegistration recovers a shift of several pixels to a third of a pixel", () => {
  const truth = [1, 0, 4.6, 0, 1, -3.3];
  const r = refineRegistration(displaced(truth), original, W, H);
  for (const [x, y] of [[0, 0], [W, 0], [W, H], [0, H], [W / 2, H / 2]]) {
    const [u, v] = apply(r.A, x, y);
    const [p, q] = apply(truth, x, y);
    assert.ok(Math.hypot(u - p, v - q) < 0.35, `at ${x},${y}: ${u - p}, ${v - q}`);
  }
  assert.ok(r.residual < r.before);
  assert.equal(r.ok, true);
  assert.ok(r.moved > 4);
});

test("refineRegistration recovers a small rotation and scale", () => {
  const ang = (1.2 * Math.PI) / 180;
  const s = 1.01;
  const cx = W / 2, cy = H / 2;
  const a = s * Math.cos(ang), b = -s * Math.sin(ang), d = s * Math.sin(ang), e = s * Math.cos(ang);
  const truth = [a, b, cx - a * cx - b * cy + 1.5, d, e, cy - d * cx - e * cy - 0.8];
  const r = refineRegistration(displaced(truth), original, W, H);
  for (const [x, y] of [[0, 0], [W, 0], [W, H], [0, H]]) {
    const [u, v] = apply(r.A, x, y);
    const [p, q] = apply(truth, x, y);
    assert.ok(Math.hypot(u - p, v - q) < 0.6, `corner ${x},${y}: ${Math.hypot(u - p, v - q)}`);
  }
});

test("an aligned pair stays put and reads as lined up", () => {
  const r = refineRegistration(original, original, W, H);
  assert.ok(r.moved < 0.1, `moved ${r.moved}`);
  assert.ok(r.residual <= REGISTER_LIMIT);
  assert.deepEqual(affineToH([1, 0, 2, 0, 1, 3]), [1, 0, 2, 0, 1, 3, 0, 0, 1]);
});

test("a different page does not line up", () => {
  const other = toGray(renderSheet(makeSheet(99), W, H, { pens: false, highlights: false, marks: false }));
  const r = refineRegistration(other, original, W, H);
  assert.equal(r.ok, false);
  assert.ok(r.residual > REGISTER_LIMIT);
});
