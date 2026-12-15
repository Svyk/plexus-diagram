// Poster L2-7: pen over highlighter, split by hue (Mazzei, Kaplan, Dillenbourg 2010, Fig. 4d). Pen wins the overlap
// pixels; the marker's colour comes from marker pixels only and its extent runs on under the pen, so a stroke written
// across a band neither recolours nor cuts it. The bench scores ink-pixel precision and recall beside IoU (Nakai 2008).
import assert from "node:assert/strict";
import test from "node:test";

import { inkMask } from "../src/model/lift/separate.js";
import { components } from "../src/model/lift/raster.js";
import { liftPhoto } from "../src/model/lift/index.js";
import { highlightF1, makeCase, maskPR } from "./fixtures/lift-synth.js";

const W = 400, H = 160;

function band(withPen) {
  const img = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4).fill(255) };
  const set = (x, y, c) => { const k = (y * W + x) * 4; img.data[k] = c[0]; img.data[k + 1] = c[1]; img.data[k + 2] = c[2]; };
  for (let y = 50; y < 90; y += 1) for (let x = 40; x < 360; x += 1) set(x, y, [255, 236, 80]);
  if (withPen) {
    // A blue zigzag across the band and a line struck along its middle.
    for (let x = 60; x < 200; x += 1) {
      const yc = 70 + 22 * Math.sin(((x - 60) / 140) * 6 * Math.PI);
      for (let y = Math.max(46, Math.round(yc - 3)); y <= Math.min(94, Math.round(yc + 3)); y += 1) for (let dx = -2; dx <= 2; dx += 1) set(x + dx, y, [30, 50, 150]);
    }
    for (let x = 60; x < 340; x += 1) for (let y = 67; y < 73; y += 1) set(x, y, [30, 50, 150]);
  }
  return img;
}

test("a pen written across a band: one yellow patch, the pen kept as pen", () => {
  const orig = band(false);
  for (let i = 0; i < orig.data.length; i += 4) { orig.data[i] = 255; orig.data[i + 1] = 255; orig.data[i + 2] = 255; }
  const r = inkMask(band(true), orig, { scale: 8, border: 1 });
  assert.deepEqual(r.highlights.map((h) => h.color), ["yellow"]);
  const m = r.highlights[0].mask;
  assert.equal(components(m, W, H).count, 1, "the band is one piece");
  // Its rows run the full band height across the struck line.
  for (const y of [55, 70, 85]) {
    let row = 0;
    for (let x = 40; x < 360; x += 1) row += m[y * W + x];
    assert.ok(row > 250, `row ${y}: ${row}`);
  }
  // Pen wins the overlap: the ink layer is pen-coloured on the struck line.
  const k = (70 * W + 300) * 4;
  assert.ok(r.penMask[70 * W + 300] === 1 && r.inkLayer.data[k + 2] > r.inkLayer.data[k], "pen colour on the line");
  const old = inkMask(band(true), orig, { scale: 8, border: 1, penOverHighlight: false });
  assert.ok(components(old.highlights[0].mask, W, H).count > 1, "without the split the band breaks");
});

test("liftPhoto keeps bands whole under pen strokes", async () => {
  const c = makeCase(5, { long: 1800, penOverHighlight: true });
  const r = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet });
  const f1 = highlightF1(r.highlights, c.desc);
  assert.ok(f1 > 0.93, `highlight F1 ${f1}`);
});

test("maskPR counts ink-pixel precision and recall, skipping masked pixels", () => {
  const found = Uint8Array.from([1, 1, 0, 0, 1]);
  const truth = Uint8Array.from([1, 0, 1, 0, 1]);
  assert.deepEqual(maskPR(found, truth), { precision: 2 / 3, recall: 2 / 3 });
  assert.deepEqual(maskPR(found, truth, Uint8Array.from([0, 1, 0, 0, 0])), { precision: 1, recall: 2 / 3 });
});
