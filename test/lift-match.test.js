// Poster L2-4: before subtracting, the original is blurred to the photo's sharpness and its grey levels mapped to the
// photo's (Nakai, Iwata, Kise 2008, 3.1 and 3.2).
import assert from "node:assert/strict";
import test from "node:test";

import { inkMask, matchOriginal } from "../src/model/lift/separate.js";
import { liftPhoto } from "../src/model/lift/index.js";
import { boxBlur, toGray } from "../src/model/lift/raster.js";
import { makeCase, makeSheet, originalRenderer } from "./fixtures/lift-synth.js";

const W = 600, H = 780;
const tone = (v) => 40 + (v / 255) ** 1.3 * 212;

function photoOf(orig, blurTwice) {
  const b = blurTwice ? boxBlur(boxBlur(orig, W, H, 1), W, H, 1) : orig;
  const out = new Float32Array(W * H);
  let s = 7;
  for (let i = 0; i < out.length; i += 1) {
    s = (s * 1103515245 + 12345) >>> 0;
    out[i] = Math.max(0, Math.min(255, tone(b[i]) + ((s >>> 16) / 65536 - 0.5) * 4));
  }
  return out;
}

test("matchOriginal finds the photo's blur and its tone curve", () => {
  const orig = toGray(originalRenderer(makeSheet(41, { pens: 0, highlights: 0 }))(W, H));
  const m = matchOriginal(photoOf(orig, true), orig, W, H);
  assert.equal(m.blur, 3, "twice 3 x 3");
  const count = new Uint32Array(32);
  for (const v of orig) count[Math.min(31, (v * 32 / 256) | 0)] += 1;
  for (let b = 0; b < 32; b += 1) {
    if (count[b] < 3000) continue;
    const got = m.map[b];
    assert.ok(Math.abs(got - tone(((b + 0.5) * 256) / 32)) < 12, `bin ${b}: ${got}`);
  }
  // Sharp photo: no blur picked.
  assert.ok(matchOriginal(photoOf(orig, false), orig, W, H).blur <= 1);
  let err = 0;
  const photo = photoOf(orig, true);
  for (let i = 0; i < orig.length; i += 1) err += Math.abs(m.plane[i] - photo[i]);
  assert.ok(err / orig.length < 4, `mean difference ${err / orig.length}`);
});

test("a grey figure printed darker than its original is not ink once the original is matched", () => {
  // Original: white page with a light grey box; the printer made the box 105 darker.
  const n = W * H;
  const orig = { width: W, height: H, data: new Uint8ClampedArray(n * 4).fill(255) };
  const photo = { width: W, height: H, data: new Uint8ClampedArray(n * 4).fill(255) };
  for (let y = 200; y < 400; y += 1) for (let x = 150; x < 450; x += 1) {
    const k = (y * W + x) * 4;
    orig.data[k] = orig.data[k + 1] = orig.data[k + 2] = 200;
    photo.data[k] = photo.data[k + 1] = photo.data[k + 2] = 95;
  }
  const plain = inkMask(photo, orig, { scale: 4 });
  let before = 0;
  for (let i = 0; i < n; i += 1) before += plain.penMask[i] | plain.otherMask[i];
  assert.ok(before > 10000, "unmatched: the box reads as ink");
  const m = matchOriginal(toGray(photo), toGray(orig), W, H);
  const r = inkMask(photo, orig, { scale: 4, matched: m.plane });
  let after = 0;
  for (let i = 0; i < n; i += 1) after += r.penMask[i] | r.otherMask[i];
  assert.equal(after, 0);
});

test("liftPhoto reports the match it used", async () => {
  const c = makeCase(6, { long: 1400 });
  const r = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet });
  assert.ok(r.matched && Number.isInteger(r.matched.blur) && r.matched.map.length === 32);
  const off = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet, match: false });
  assert.equal(off.matched, null);
});
