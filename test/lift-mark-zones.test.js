// Poster L4-7: the finders and the code strip never come out as ink once marks were found, whether or not the code
// read: their zones follow the marks in the photo, a found strip's drift, and every side when the code did not read.
import assert from "node:assert/strict";
import test from "node:test";

import { liftPhoto } from "../src/model/lift/index.js";
import { MARK_LAYOUT, codeCells, markCenters, markZones } from "../src/model/lift/marks.js";
import { makeCase } from "./fixtures/lift-synth.js";

const HALF = (MARK_LAYOUT.finder * MARK_LAYOUT.module) / 2;
const DRIFT = { dx: 0.8, dyL: -2, dyR: -1.2 };

// Pen pixels of a lift inside rectangles given in sheet units.
function penIn(r, rects) {
  const { w, h } = r.size;
  const sx = w / r.sheet.w, sy = h / r.sheet.h;
  let n = 0;
  for (const q of rects) {
    for (let y = Math.max(0, Math.floor(q.y * sy)); y < Math.min(h, Math.ceil((q.y + q.h) * sy)); y += 1) {
      for (let x = Math.max(0, Math.floor(q.x * sx)); x < Math.min(w, Math.ceil((q.x + q.w) * sx)); x += 1) n += r.penMask[y * w + x] ? 1 : 0;
    }
  }
  return n;
}

const finders = (sheet) => markCenters(sheet).map((c) => ({ x: c.x - HALF - 0.5, y: c.y - HALF - 0.5, w: 2 * HALF + 1, h: 2 * HALF + 1 }));

test("markZones: finders and the strip, the strip moved by a found placement, a strip on every side when asked", () => {
  const sheet = { w: 215.9, h: 279.4 };
  const plain = markZones(sheet, { pad: 0 });
  assert.equal(plain.length, 5);
  const cells = codeCells(sheet);
  assert.deepEqual(plain[4], { x: cells[0].x, y: cells[0].y, w: cells[23].x + cells[23].w - cells[0].x, h: cells[0].h });
  const moved = markZones(sheet, { pad: 0, place: { dxL: -1, dyL: -2, dxR: 0.5, dyR: -1 } })[4];
  assert.ok(Math.abs(moved.x - (cells[0].x - 1)) < 1e-9 && Math.abs(moved.y - (cells[0].y - 2)) < 1e-9);
  assert.ok(Math.abs(moved.x + moved.w - (cells[23].x + cells[23].w + 0.5)) < 1e-9 && Math.abs(moved.y + moved.h - (cells[0].y + cells[0].h - 1)) < 1e-9);
  const all = markZones(sheet, { pad: 0, anySide: true });
  assert.equal(all.length, 8);
  const c = MARK_LAYOUT.inset + HALF;
  assert.ok(all.some((q) => Math.abs(q.y + q.h / 2 - c) < 1e-9 && q.w > 80), "top strip");
  assert.ok(all.some((q) => Math.abs(q.x + q.w / 2 - c) < 1e-9 && q.h > 80), "left strip");
  assert.ok(all.some((q) => Math.abs(q.x + q.w / 2 - (sheet.w - c)) < 1e-9 && q.h > 80), "right strip");
});

test("a strip drifted off the finders' line is not lifted as ink", async () => {
  const c = makeCase(61, { long: 1152, landscape: false, tiltMax: 28, codeShift: DRIFT });
  const r = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet });
  assert.equal(r.ok, true);
  assert.equal(r.codeOk, true);
  const cells = codeCells(c.desc.sheet);
  const drifted = { x: cells[0].x + DRIFT.dx - 0.5, y: cells[0].y + Math.min(DRIFT.dyL, DRIFT.dyR) - 0.5, w: cells[23].x + cells[23].w - cells[0].x + 1, h: cells[0].h + Math.abs(DRIFT.dyL - DRIFT.dyR) + 1 };
  assert.equal(penIn(r, [drifted, ...finders(c.desc.sheet)]), 0);
});

test("a code that does not read, on a photo taken upside down: no ink at the marks or at any side's strip", async () => {
  const c = makeCase(9, { long: 1600, codeFlip: 4 });
  const { width: w, height: h, data } = c.photo;
  const turned = new Uint8ClampedArray(data.length);
  for (let i = 0; i < w * h; i += 1) turned.set(data.subarray(i * 4, i * 4 + 4), (w * h - 1 - i) * 4);
  // The sheet comes out turned round, so the original is drawn turned round too.
  const render = (W, H) => {
    const o = c.renderOriginal(W, H);
    const t = new Uint8ClampedArray(o.data.length);
    for (let i = 0; i < W * H; i += 1) t.set(o.data.subarray(i * 4, i * 4 + 4), (W * H - 1 - i) * 4);
    return { width: W, height: H, data: t };
  };
  const r = await liftPhoto({ width: w, height: h, data: turned }, { renderOriginal: render, sheetSize: c.desc.sheet });
  assert.equal(r.ok, true);
  assert.equal(r.codeOk, false);
  assert.equal(r.marked, true);
  const cells = codeCells(c.desc.sheet);
  const cy = MARK_LAYOUT.inset + HALF;
  const top = { x: cells[0].x - 0.5, y: cy - cells[0].h / 2 - 0.5, w: cells[23].x + cells[23].w - cells[0].x + 1, h: cells[0].h + 1 };
  assert.equal(penIn(r, [top, ...finders(c.desc.sheet)]), 0);
});
