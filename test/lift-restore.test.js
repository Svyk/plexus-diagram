// Poster L2-6: neighbour restoration before skeletonising (Nakai, Iwata, Kise 2008, step 6). Black pen crossing black
// print loses the overlap to the subtraction; restoration grows the confident ink back so the stroke is not broken.
import assert from "node:assert/strict";
import test from "node:test";

import { inkMask } from "../src/model/lift/separate.js";
import { vectorizePen } from "../src/model/lift/vectorize.js";
import { components } from "../src/model/lift/raster.js";

const W = 240, H = 300;

function page(drawPen, pen = [25, 25, 30]) {
  const img = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4).fill(255) };
  const set = (x, y, c) => { const k = (y * W + x) * 4; img.data[k] = c[0]; img.data[k + 1] = c[1]; img.data[k + 2] = c[2]; };
  // Print: text-like bars 3 px tall every 24 px, across the middle.
  for (let y = 40; y < 260; y += 24) for (let yy = y; yy < y + 3; yy += 1) for (let x = 30; x < 210; x += 1) set(x, yy, [22, 22, 26]);
  if (drawPen) {
    // A vertical pen stroke 6 px wide crossing every bar, and a short coloured one beside the text.
    for (let y = 30; y < 270; y += 1) for (let x = 117; x < 123; x += 1) set(x, y, pen);
  }
  return img;
}

function countComponents(mask) {
  return components(mask, W, H).count;
}

test("a black stroke crossing black print stays one piece with restoration, and breaks without", () => {
  const orig = page(false);
  const photo = page(true);
  const off = inkMask(photo, orig, { scale: 8, restore: false });
  const on = inkMask(photo, orig, { scale: 8 });
  assert.ok(countComponents(off.penMask) > 3, `without: ${countComponents(off.penMask)} pieces`);
  assert.equal(countComponents(on.penMask), 1);
  // Restoration stays on the stroke: nothing more than a pixel beside the pen's columns.
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    if (on.penMask[y * W + x]) assert.ok(x >= 116 && x <= 123, `restored (${x}, ${y})`);
  }
  assert.equal(vectorizePen(on.penMask, W, H, { scale: 8 }).length, 1);
  assert.ok(vectorizePen(off.penMask, W, H, { scale: 8 }).length > 3);
  let n = 0;
  for (let i = 0; i < W * H; i += 1) n += on.restored[i];
  assert.ok(n > 100, `restored ${n} px`);
});

test("a blue stroke crossing black print is bridged too; print beside it is not pulled in", () => {
  const orig = page(false);
  const photo = page(true, [40, 70, 200]);
  // Pen over print reads black in the photo.
  for (let y = 40; y < 260; y += 24) for (let yy = y; yy < y + 3; yy += 1) for (let x = 117; x < 123; x += 1) {
    const k = (yy * W + x) * 4; photo.data[k] = 20; photo.data[k + 1] = 22; photo.data[k + 2] = 40;
  }
  const on = inkMask(photo, orig, { scale: 8 });
  assert.equal(countComponents(on.penMask), 1);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    if (on.penMask[y * W + x]) assert.ok(x >= 117 && x <= 122, `restored (${x}, ${y})`);
  }
});
