// Poster L3-0b: a highlighter band across a ruled table row is one highlight, not one per cell. The gap a printed
// rule and small type leave in the band's mask is bridged when it is made only of print and marker; an unmarked word
// between two highlights is not.
import assert from "node:assert/strict";
import test from "node:test";

import { liftPhoto } from "../src/model/lift/index.js";
import { highlightRects } from "../src/model/lift/vectorize.js";
import { makeCase } from "./fixtures/lift-synth.js";

const W = 220;
const H = 40;

function scene(markerInGap) {
  const gray = new Uint8Array(W * H).fill(255);
  const mask = new Uint8Array(W * H);
  const marker = new Uint8Array(W * H);
  // A rule at x 100..101 and small type at 103..125 (glyphs 3 px wide, 1 px apart), rows 8..32.
  for (let y = 8; y < 32; y += 1) {
    gray[y * W + 100] = 20; gray[y * W + 101] = 20;
    for (let x = 103; x < 126; x += 1) if ((x - 103) % 4 !== 3 && y > 14 && y < 26) gray[y * W + x] = 20;
  }
  for (let y = 10; y < 30; y += 1) for (let x = 20; x < 220; x += 1) {
    const i = y * W + x;
    if (gray[i] < 128) continue;
    if (x < 92 || x > 132) mask[i] = 1;
    if (x < 92 || x > 132 || markerInGap) marker[i] = 1;
  }
  return { gray, mask, marker };
}

test("pieces split by a rule and type are one highlight when the gap's paper shows marker", () => {
  const s = scene(true);
  const lines = [{ y0: 8, y1: 32 }];
  const rects = highlightRects([{ color: "yellow", mask: s.mask }], W, H, { lines, minArea: 20, maxGap: 6, gray: s.gray, marker: s.marker });
  assert.equal(rects.length, 1, JSON.stringify(rects));
  assert.ok(rects[0].x < 0.1 && rects[0].x + rects[0].w > 0.98);
  const plain = highlightRects([{ color: "yellow", mask: s.mask }], W, H, { lines, minArea: 20, maxGap: 6 });
  assert.equal(plain.length, 2, "without the original and the marker the pieces stay apart");
});

test("an unmarked word between two highlights keeps them apart", () => {
  const s = scene(false);
  const rects = highlightRects([{ color: "yellow", mask: s.mask }], W, H, { lines: [{ y0: 8, y1: 32 }], minArea: 20, maxGap: 6, gray: s.gray, marker: s.marker });
  assert.equal(rects.length, 2);
});

test("a band across a ruled table row lifts as one highlight", async () => {
  for (const seed of [1, 3]) {
    const c = makeCase(seed, { sparse: true, table: { band: 1 }, highlights: 0, pens: 0, tiltMax: 7, tiltFixed: true, long: 2400 });
    const r = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet });
    const band = c.desc.highlights[0];
    const got = r.highlights.filter((h) => h.color === band.color);
    assert.equal(got.length, 1, `seed ${seed}: ${JSON.stringify(got)}`);
    assert.ok(got[0].w > 0.9 * ((band.x1 - band.x0) / c.desc.sheet.w), `width ${got[0].w}`);
  }
});
