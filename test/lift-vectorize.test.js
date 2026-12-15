// Poster L1-5: thinning, skeleton tracing, stroke widths as pressure, highlight rectangles per text line.
import assert from "node:assert/strict";
import test from "node:test";

import { highlightRects, textLines, thin, vectorizePen } from "../src/model/lift/vectorize.js";

const W = 200;
const H = 160;

function drawLine(mask, ax, ay, bx, by, r) {
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const px = x + 0.5, py = y + 0.5;
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
    if (Math.hypot(ax + t * dx - px, ay + t * dy - py) <= r) mask[y * W + x] = 1;
  }
}

const count = (m) => m.reduce((s, v) => s + v, 0);

test("thin leaves a one-pixel line along a thick stroke", () => {
  const m = new Uint8Array(W * H);
  drawLine(m, 20, 40, 180, 60, 4);
  const sk = thin(m, W, H);
  assert.ok(count(sk) > 140 && count(sk) < 175, `skeleton ${count(sk)}`);
  for (let i = 0; i < sk.length; i += 1) if (sk[i]) assert.equal(m[i], 1);
  // No 2 x 2 block survives.
  for (let y = 0; y + 1 < H; y += 1) for (let x = 0; x + 1 < W; x += 1) {
    assert.ok(!(sk[y * W + x] && sk[y * W + x + 1] && sk[(y + 1) * W + x] && sk[(y + 1) * W + x + 1]));
  }
});

test("vectorizePen turns one line into one stroke with its ends, width and pressure", () => {
  const m = new Uint8Array(W * H);
  drawLine(m, 20, 40, 180, 60, 4);
  const scale = 5;
  const strokes = vectorizePen(m, W, H, { scale });
  assert.equal(strokes.length, 1);
  const s = strokes[0];
  const a = s.points[0];
  const b = s.points[s.points.length - 1];
  const ends = [[a.x * scale, a.y * scale], [b.x * scale, b.y * scale]].sort((p, q) => p[0] - q[0]);
  assert.ok(Math.hypot(ends[0][0] - 20, ends[0][1] - 40) < 6, `start ${ends[0]}`);
  assert.ok(Math.hypot(ends[1][0] - 180, ends[1][1] - 60) < 6, `end ${ends[1]}`);
  assert.ok(Math.abs(s.width * scale - 8) < 1.6, `width ${s.width * scale}`);
  assert.ok(s.points.length < 12, `simplified to ${s.points.length}`);
  for (const p of s.points) assert.ok(p.p >= 0 && p.p <= 1);
});

test("a crossing joins into two straight strokes, not four pieces", () => {
  const m = new Uint8Array(W * H);
  drawLine(m, 20, 20, 180, 140, 3);
  drawLine(m, 20, 140, 180, 20, 3);
  const strokes = vectorizePen(m, W, H, { scale: 5 });
  assert.equal(strokes.length, 2);
});

test("a ring becomes one closed stroke", () => {
  const m = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const d = Math.hypot(x + 0.5 - 100, y + 0.5 - 80);
    if (d > 40 && d < 46) m[y * W + x] = 1;
  }
  const strokes = vectorizePen(m, W, H, { scale: 5 });
  assert.equal(strokes.length, 1);
  const pts = strokes[0].points;
  assert.ok(pts.length >= 6);
});

test("stroke colour comes from the ink layer", () => {
  const m = new Uint8Array(W * H);
  drawLine(m, 20, 40, 180, 60, 3);
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i += 1) if (m[i]) data.set([30, 50, 160, 255], i * 4);
  const [s] = vectorizePen(m, W, H, { scale: 5, colors: { width: W, height: H, data } });
  assert.equal(s.color, "#1e32a0");
});

test("textLines finds the rows of print", () => {
  const g = new Float32Array(W * H).fill(255);
  for (const y0 of [20, 50, 80]) for (let y = y0; y < y0 + 10; y += 1) for (let x = 10; x < 190; x += 4) g[y * W + x] = 0;
  assert.deepEqual(textLines(g, W, H), [{ y0: 20, y1: 30 }, { y0: 50, y1: 60 }, { y0: 80, y1: 90 }]);
});

test("highlightRects cuts a patch at the line midlines and merges pieces on one line", () => {
  const mask = new Uint8Array(W * H);
  // Two lines highlighted as one blob, and a broken band on the third.
  for (let y = 17; y < 63; y += 1) for (let x = 30; x < 150; x += 1) mask[y * W + x] = 1;
  for (let y = 77; y < 93; y += 1) for (let x = 20; x < 170; x += 1) if (x < 90 || x > 96) mask[y * W + x] = 1;
  const lines = [{ y0: 20, y1: 30 }, { y0: 50, y1: 60 }, { y0: 80, y1: 90 }];
  const rects = highlightRects([{ color: "pink", mask }], W, H, { lines, minArea: 50, maxGap: 12 });
  assert.equal(rects.length, 3);
  for (const r of rects) assert.equal(r.color, "pink");
  const third = rects.find((r) => r.y * H > 70);
  assert.ok(Math.abs(third.x * W - 20) <= 1 && Math.abs((third.x + third.w) * W - 170) <= 1);
  const first = rects.find((r) => r.y * H < 30);
  assert.ok(first.y * H >= 16 && (first.y + first.h) * H <= 41, `first ${first.y * H}..${(first.y + first.h) * H}`);
});
