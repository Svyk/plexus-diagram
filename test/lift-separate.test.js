// Poster L1-4: lighting flatten, ink mask, pen / highlighter / other, palette snap, ink layer.
import assert from "node:assert/strict";
import test from "node:test";

import { HIGHLIGHT_COLORS } from "../src/model/highlight.js";
import { HIGHLIGHT_INK, flattenLighting, inkMask, otherRegions, snapHighlightColor } from "../src/model/lift/separate.js";
import { MARKERS, makeSheet, maskIoU, printMask, renderPenMask, renderSheet } from "./fixtures/lift-synth.js";

const W = 720;
const H = 932;
const SCALE = W / 215.9;

test("every palette colour has marker ink and snaps to itself", () => {
  for (const name of HIGHLIGHT_COLORS) {
    assert.ok(HIGHLIGHT_INK[name], name);
    assert.equal(snapHighlightColor(HIGHLIGHT_INK[name]), name);
  }
});

test("washed-out marker colours still snap by hue", () => {
  const wash = (c, k) => c.map((v) => 255 - (255 - v) * k);
  for (const name of HIGHLIGHT_COLORS) assert.equal(snapHighlightColor(wash(MARKERS[name], 0.6)), name, name);
});

test("flattenLighting lifts a dim, tinted sheet back to white paper", () => {
  const w = 300, h = 200;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const light = 0.55 + 0.45 * (x / w);
    const k = (y * w + x) * 4;
    const ink = x > 100 && x < 104 ? 0.15 : 1;
    data[k] = 250 * light * ink; data[k + 1] = 240 * light * ink; data[k + 2] = 215 * light * ink; data[k + 3] = 255;
  }
  const flat = flattenLighting({ width: w, height: h, data });
  for (const x of [5, 150, 295]) {
    const k = (100 * w + x) * 4;
    for (let c = 0; c < 3; c += 1) assert.ok(flat.data[k + c] > 240, `x ${x} channel ${c}: ${flat.data[k + c]}`);
  }
  assert.ok(flat.data[(100 * w + 102) * 4] < 60);
});

function photoLike(desc) {
  // The marked-up sheet as a camera sees it after the warp: printer black is grey and there is a little noise.
  const img = renderSheet(desc, W, H, { marks: false });
  let s = 12345;
  for (let i = 0; i < img.data.length; i += 1) {
    if (i % 4 === 3) continue;
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    img.data[i] = 28 + img.data[i] * (226 / 255) + ((s % 7) - 3);
  }
  return img;
}

test("inkMask separates pen strokes from print with IoU over 0.9", () => {
  const desc = makeSheet(31);
  const original = renderSheet(desc, W, H, { pens: false, highlights: false, marks: false });
  const r = inkMask(photoLike(desc), original, { scale: SCALE });
  const iou = maskIoU(r.penMask, renderPenMask(desc, W, H), printMask(desc, W, H, 2));
  assert.ok(iou > 0.9, `pen IoU ${iou}`);
});

test("inkMask finds each highlighter band in its own colour", () => {
  const desc = makeSheet(32, { highlights: 3 });
  const original = renderSheet(desc, W, H, { pens: false, highlights: false, marks: false });
  const r = inkMask(photoLike(desc), original, { scale: SCALE });
  const want = [...new Set(desc.highlights.map((h) => h.color))].sort();
  assert.deepEqual(r.highlights.map((h) => h.color).sort(), want);
  for (const hl of desc.highlights) {
    const x = Math.round(((hl.x0 + hl.x1) / 2 / desc.sheet.w) * W);
    const y = Math.round(((hl.y0 + hl.y1) / 2 / desc.sheet.h) * H);
    const mask = r.highlights.find((h) => h.color === hl.color).mask;
    let hit = 0;
    for (let dx = -3; dx <= 3; dx += 1) hit += mask[y * W + x + dx];
    assert.ok(hit >= 4, `${hl.color} band centre`);
  }
  // Highlighter is never pen.
  for (const hl of r.highlights) {
    let both = 0;
    for (let i = 0; i < hl.mask.length; i += 1) if (hl.mask[i] && r.penMask[i]) both += 1;
    assert.equal(both, 0);
  }
});

test("print, the ignored rectangles and a printed colour figure are not ink", () => {
  const desc = makeSheet(33, { pens: 0, highlights: 0 });
  desc.figure = { x: 40, y: 60, w: 120, h: 34 };
  const original = renderSheet(desc, W, H, { pens: false, highlights: false, marks: false });
  const photo = photoLike(desc);
  // A black square that was not printed, inside an ignored rectangle.
  for (let y = 20; y < 40; y += 1) for (let x = 20; x < 40; x += 1) photo.data.fill(10, (y * W + x) * 4, (y * W + x) * 4 + 3);
  const r = inkMask(photo, original, { scale: SCALE, ignore: [{ x: 15, y: 15, w: 30, h: 30 }] });
  assert.equal(r.penMask.reduce((s, v) => s + v, 0), 0);
  assert.equal(r.otherMask.reduce((s, v) => s + v, 0), 0);
  assert.equal(r.highlights.length, 0);
});

test("a thick dark blob is other, and the ink layer is transparent on paper", () => {
  const desc = makeSheet(34, { pens: 0, highlights: 0 });
  const original = renderSheet(desc, W, H, { pens: false, highlights: false, marks: false });
  const photo = photoLike(desc);
  const bx = 300, by = 10;
  for (let y = by; y < by + 40; y += 1) for (let x = bx; x < bx + 60; x += 1) photo.data.fill(40, (y * W + x) * 4, (y * W + x) * 4 + 3);
  const r = inkMask(photo, original, { scale: SCALE });
  assert.equal(r.otherMask[(by + 20) * W + bx + 30], 1);
  assert.equal(r.penMask[(by + 20) * W + bx + 30], 0);
  assert.equal(r.inkLayer.data[(by + 20) * W * 4 + (bx + 30) * 4 + 3], 255);
  assert.equal(r.inkLayer.data[(H - 5) * W * 4 + 5 * 4 + 3], 0);
  assert.equal(r.inkLayer.width, W);
});

// Poster L4-3: other ink comes back as regions (box, colour, area), small specks dropped.
test("otherRegions: one entry per component with its box, photographed colour and area; specks under 4 mm2 dropped", () => {
  const w = 200, h = 100, sx = 2, sy = 2;
  const mask = new Uint8Array(w * h);
  const colors = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  for (let y = 20; y < 32; y += 1) for (let x = 40; x < 52; x += 1) {
    mask[y * w + x] = 1;
    colors.data.set([40, 60, 200, 255], (y * w + x) * 4);
  }
  for (let y = 70; y < 72; y += 1) for (let x = 10; x < 13; x += 1) mask[y * w + x] = 1;
  const out = otherRegions(mask, w, h, { sx, sy, colors });
  assert.equal(out.length, 1);
  assert.deepEqual(out[0], { box: { x: 40 / w, y: 20 / h, w: 12 / w, h: 12 / h }, color: "#283cc8", area: 36 });
});
