// Poster L5-1: the sheet's edge never lifts as pen. The registration moves the content (and the raster) against the
// paper; the side it moved the edge into widens its border band, and ink hugging one side over most of its length is
// dropped as the paper edge. A real pen line further in still lifts.
import assert from "node:assert/strict";
import test from "node:test";

import { borderInk, liftPhoto, paperBorder } from "../src/model/lift/index.js";
import { makePhoto, originalRenderer, rpSheet } from "./fixtures/lift-synth.js";

// The original with its content moved up by mm: the registration moves the photo's raster up to match, and the paper's
// bottom edge comes inside it.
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
const boxOf = (s) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of s.points) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return { x0, y0, x1, y1 };
};
const lift = async (opts, mm = 3) => {
  const desc = rpSheet(3, opts);
  const { photo } = makePhoto(desc, { seed: 3, width: 2400, height: 1800, tiltMax: 7, tiltFixed: true, fill: 0.84 });
  const render = originalRenderer(desc);
  return liftPhoto(photo, { renderOriginal: mm ? moved(render, mm, desc.sheet) : render, sheetSize: desc.sheet, knownIds: [817890] });
};

test("the Roam Plexus live case (synthetic copy): no stroke along the sheet's bottom edge", async () => {
  const r = await lift();
  assert.equal(r.ok, true);
  assert.ok(r.registration.moved > 10, `the registration moved the raster (${r.registration.moved})`);
  const edge = r.strokes.map(boxOf).filter((b) => b.x1 - b.x0 > 0.5 * r.sheet.w && b.y0 > r.sheet.h - 6);
  assert.deepEqual(edge, []);
  assert.ok(!r.marks.some((m) => m.box.w > 0.5 && m.box.y > 0.95), "no mark along the bottom");
  // Nor left in the pen mask: the bottom 4 mm hold no pen.
  const { w, h } = r.size;
  let pen = 0;
  for (let y = Math.floor(h - 4 * r.scale); y < h; y += 1) for (let x = 0; x < w; x += 1) pen += r.penMask[y * w + x];
  assert.ok(pen < 20, `${pen} pen pixels along the bottom`);
});

test("a real pen line 10 mm inside the bottom edge still lifts", async () => {
  const spanAt = (r, y) => r.strokes.map(boxOf).filter((b) => b.y0 > y - 2 && b.y1 < y + 2).reduce((t, b) => t + (b.x1 - b.x0), 0);
  // Lined up: the whole line.
  const plain = await lift({ bottomLine: true }, 0);
  assert.ok(spanAt(plain, plain.sheet.h - 10) > 200, `${spanAt(plain, plain.sheet.h - 10)}`);
  // With the edge moved 3 mm in (strokes come in the content's frame, 3 mm up): the line outside the code strip's
  // zone (L4-7 keeps the zone where the sheet puts it as well) is still there.
  const r = await lift({ bottomLine: true });
  const span = spanAt(r, r.sheet.h - 13);
  assert.ok(span > 100, `line pieces span ${span.toFixed(1)} mm`);
});

test("borderInk drops ink along a side over most of it and keeps the rest", () => {
  const sheet = { w: 279.4, h: 215.9 };
  const line = (x0, y0, x1, y1) => ({ points: [{ x: x0, y: y0, p: 0.5 }, { x: x1, y: y1, p: 0.5 }], width: 0.3, color: "#4c4036" });
  const strokes = [
    line(2, 214.2, 277, 214.2), // the live case's bottom edge
    line(1.5, 10, 1.6, 200), // the left edge
    line(30, 205.9, 240, 205.9), // a pen line 10 mm in
    line(100, 190, 105, 214), // a stroke crossing the bottom margin
    line(40, 213, 90, 213.5), // a short stroke in the margin
    line(2, 3, 200, 3), // the top edge
  ];
  const out = borderInk(strokes, sheet);
  assert.deepEqual(out.dropped.map((s) => strokes.indexOf(s)), [0, 1, 5]);
  assert.deepEqual(out.strokes.map((s) => strokes.indexOf(s)), [2, 3, 4]);
});

test("borderInk drops the edge read round a corner and keeps ink that leaves the margin", () => {
  const sheet = { w: 215.9, h: 279.4 };
  const poly = (...xy) => ({ points: xy.map(([x, y]) => ({ x, y, p: 0.5 })), width: 0.9, color: "#9d9b8f" });
  const strokes = [
    // Calibration photo 02-a: along the top, down the left side and onto the bottom.
    poly([43, 2.2], [13.6, 2.2], [3.4, 2.4], [2.7, 3.2], [2.4, 18.1], [2.4, 231.2], [2.7, 276.1], [3.4, 277.2], [4.9, 277.3]),
    // A line across the corner, its two ends in the margin.
    poly([2, 60], [60, 2]),
    // Down the left side, then into the sheet.
    poly([2, 10], [2, 200], [40, 200]),
  ];
  const out = borderInk(strokes, sheet);
  assert.deepEqual(out.dropped.map((s) => strokes.indexOf(s)), [0]);
  assert.deepEqual(out.strokes.map((s) => strokes.indexOf(s)), [1, 2]);
});

test("paperBorder widens the side the paper's edge moved into", () => {
  const scale = 7;
  const sheet = { w: 279.4, h: 215.9 };
  const W = sheet.w * scale, Hh = sheet.h * scale;
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const Hm = [scale, 0, 0, 0, scale, 0, 0, 0, 1];
  const flat = paperBorder(I, Hm, sheet, W, Hh, scale);
  const base = Math.round(scale * 1.5);
  assert.deepEqual(flat, { top: base, right: base, bottom: base, left: base });
  // The raster warped 2.3 mm down the photo (content moved up): the bottom edge sits 2.3 mm inside.
  const at = [1, 0, 0, 0, 1, 2.3 * scale, 0, 0, 1];
  const b = paperBorder(at, Hm, sheet, W, Hh, scale);
  assert.equal(b.top, base);
  assert.equal(b.bottom, base + Math.ceil(2.3 * scale));
  assert.equal(paperBorder([1, 0, 0, 0, 1, 40 * scale, 0, 0, 1], Hm, sheet, W, Hh, scale).bottom, base + 15 * scale, "capped at 15 mm");
});
