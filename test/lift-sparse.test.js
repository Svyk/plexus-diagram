// Poster L3-0a: a sparse sheet (a thin ruled table of small type on a blank page) lifted at a 7 degree tilt through
// JPEG gives no "not-lined-up" warning when it is lined up, and still warns when the original is shifted.
import assert from "node:assert/strict";
import test from "node:test";

import { liftPhoto } from "../src/model/lift/index.js";
import { gradientMagnitude, matchEdgeScale, scaleOriginalEdges, edgeFraction, SPARSE_EDGES } from "../src/model/lift/register.js";
import { toGray } from "../src/model/lift/raster.js";
import { makeCase, makeSheet, renderSheet } from "./fixtures/lift-synth.js";

const SPARSE = { sparse: true, table: { band: 1 }, tiltMax: 7, tiltFixed: true, long: 2400 };

function shifted(desc, dx, dy) {
  const moved = { ...desc, figure: null, rects: desc.rects.map((v, i) => (i % 4 === 0 ? v + dx : i % 4 === 1 ? v + dy : v)) };
  return (W, H) => renderSheet(moved, W, H, { highlights: false, pens: false, marks: false });
}

test("the generator's sparse sheet is a ruled table strip and nothing else", () => {
  const d = makeSheet(1, { sparse: true });
  assert.ok(d.table);
  assert.equal(d.lines.length, d.table.rows);
  for (const l of d.lines) assert.ok(l.base > d.table.y0 && l.base < d.table.y1);
  const W = 600;
  const H = Math.round((W * d.sheet.h) / d.sheet.w);
  const g = gradientMagnitude(toGray(renderSheet(d, W, H, { highlights: false, pens: false, marks: false })), W, H);
  assert.ok(edgeFraction(g) < SPARSE_EDGES, `edge share ${edgeFraction(g)}`);
  const dense = makeSheet(1);
  const gd = gradientMagnitude(toGray(renderSheet(dense, W, H, { highlights: false, pens: false, marks: false })), W, H);
  assert.ok(edgeFraction(gd) > SPARSE_EDGES, `dense edge share ${edgeFraction(gd)}`);
});

test("edge scales: a sparse original comes down to page-of-text scale and the photo is matched to it", () => {
  const O = new Float32Array(200).fill(0);
  for (let i = 0; i < 4; i += 1) O[i * 10] = 25;
  const k = scaleOriginalEdges(O);
  assert.ok(Math.abs(O[0] - 7) < 1e-4 && Math.abs(k - 7 / 25) < 1e-6);
  const P = new Float32Array(200).fill(0.8);
  for (let i = 0; i < 4; i += 1) P[i * 10 + 1] = 3.5;
  const g = matchEdgeScale(P, O);
  assert.ok(Math.abs(g - 2) < 1e-3, `gain ${g}`);
  assert.ok(Math.abs(P[1] - 7) < 1e-3);
});

test("a page dense with print is matched too: its photo's edges come to the original's", () => {
  const O = new Float32Array(200).fill(0.5);
  for (let i = 0; i < 40; i += 1) O[i * 5] = 4;
  const P = new Float32Array(200).fill(0.25);
  for (let i = 0; i < 40; i += 1) P[i * 5] = 2;
  const g = matchEdgeScale(P, O);
  assert.ok(Math.abs(g - 2) < 1e-3, `gain ${g}`);
  assert.ok(Math.abs(P[0] - 4) < 1e-3);
});

test("ink the original lacks does not set the photo's gain (pen over highlighter on a page of print)", () => {
  const O = new Float32Array(200).fill(0.5);
  for (let i = 0; i < 40; i += 1) O[i * 5] = 4;
  const P = new Float32Array(200).fill(0.5);
  for (let i = 0; i < 40; i += 1) P[i * 5] = 4;
  for (let i = 0; i < 10; i += 1) P[i * 5 + 2] = 30;
  const before = P.slice();
  assert.equal(matchEdgeScale(P, O), 1);
  assert.deepEqual(P, before);
});

test("a lined-up sparse sheet does not warn; against a shifted original it warns, or lines up with the wider search", async () => {
  let lined = 0;
  for (const seed of [1, 4]) {
    const c = makeCase(seed, SPARSE);
    const r = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet });
    assert.equal(r.ok, true, `seed ${seed} ${r.reason}`);
    assert.equal(r.reason, "", `seed ${seed} residual ${r.residual} sharp ${r.alignment && r.alignment.sharp}`);
    assert.equal(r.sparse, true);
    assert.ok(r.strokes.length > 0 && r.highlights.length > 0);
    const off = await liftPhoto(c.photo, { renderOriginal: shifted(c.desc, 8, 5), sheetSize: c.desc.sheet, wide: false });
    assert.ok(!off.ok || off.reason === "not-lined-up", `seed ${seed} shifted: ${off.ok} ${off.reason}`);
    // L4-8: the wider second registration may find the 8 x 5 mm move; then the photo lines up and lifts as against
    // the true original; else it still warns.
    const wide = await liftPhoto(c.photo, { renderOriginal: shifted(c.desc, 8, 5), sheetSize: c.desc.sheet });
    if (wide.reason === "") {
      lined += 1;
      assert.equal(wide.wide, true);
      assert.ok(Math.abs(wide.strokes.length - r.strokes.length) <= 3, `seed ${seed} strokes ${wide.strokes.length} vs ${r.strokes.length}`);
    } else assert.equal(wide.reason, "not-lined-up");
  }
  assert.ok(lined >= 1);
});

test("a page of text is not sparse and keeps the local field", async () => {
  const c = makeCase(6, { long: 1400 });
  const r = await liftPhoto(c.photo, { renderOriginal: c.renderOriginal, sheetSize: c.desc.sheet });
  assert.equal(r.sparse, false);
  assert.ok(r.field);
  assert.equal(r.reason, "");
});
