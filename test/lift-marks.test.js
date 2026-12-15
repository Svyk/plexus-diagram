// Poster L1-1: sheet marks, sheet code, finder detection and code reading.
import assert from "node:assert/strict";
import test from "node:test";

import {
  MARK_LAYOUT,
  MAX_SHEET_ID,
  codeCells,
  decodeSheetCode,
  detectMarks,
  encodeSheetCode,
  markCenters,
  markRects,
  orderCorners,
  renderMarks,
} from "../src/model/lift/marks.js";
import { LETTER, cornerError, makeCase } from "./fixtures/lift-synth.js";

test("MARK_LAYOUT holds the spec numbers", () => {
  assert.equal(MARK_LAYOUT.inset, 8);
  assert.equal(MARK_LAYOUT.finder, 7);
  assert.equal(MARK_LAYOUT.codeCells, 24);
  assert.equal(MARK_LAYOUT.dataBits + MARK_LAYOUT.checkBits, 24);
  assert.equal(MAX_SHEET_ID, 2 ** 20 - 1);
});

test("sheet code round-trips and its check catches every single-bit error", () => {
  for (const id of [1, 2, 7, 1000, 524287, 524288, MAX_SHEET_ID]) {
    const bits = encodeSheetCode(id);
    assert.equal(bits.length, 24);
    assert.deepEqual(decodeSheetCode(bits), { id, ok: true });
    for (let i = 0; i < 24; i += 1) {
      const bad = [...bits];
      bad[i] ^= 1;
      assert.equal(decodeSheetCode(bad).ok, false, `bit ${i} of ${id}`);
    }
  }
});

test("a blank strip, a wrong length or a bad id never reads", () => {
  assert.equal(decodeSheetCode(new Array(24).fill(0)).ok, false);
  assert.equal(decodeSheetCode(new Array(24).fill(1)).ok, false);
  assert.equal(decodeSheetCode([1, 0, 1]).ok, false);
  assert.equal(decodeSheetCode(null).ok, false);
  assert.equal(encodeSheetCode(0), null);
  assert.equal(encodeSheetCode(MAX_SHEET_ID + 1), null);
  assert.equal(encodeSheetCode(1.5), null);
});

test("mark centres sit inset plus half a finder from each corner, TL TR BR BL", () => {
  const c = markCenters(LETTER);
  const k = MARK_LAYOUT.inset + (MARK_LAYOUT.finder * MARK_LAYOUT.module) / 2;
  assert.deepEqual(c.map((p) => [+p.x.toFixed(3), +p.y.toFixed(3)]), [
    [k, k], [+(LETTER.w - k).toFixed(3), k], [+(LETTER.w - k).toFixed(3), +(LETTER.h - k).toFixed(3)], [k, +(LETTER.h - k).toFixed(3)],
  ]);
});

test("code cells run between the bottom finders on their middle line", () => {
  const cells = codeCells(LETTER);
  const [, , br, bl] = markCenters(LETTER);
  const half = (MARK_LAYOUT.finder * MARK_LAYOUT.module) / 2;
  assert.equal(cells.length, 24);
  assert.ok(cells[0].x > bl.x + half);
  assert.ok(cells[23].x + cells[23].w < br.x - half);
  for (const cell of cells) assert.ok(Math.abs(cell.y + cell.h / 2 - bl.y) < 1e-9);
  assert.equal(markRects(LETTER).length, 5);
});

test("renderMarks draws four finders and one rect per set bit, in sheet units", () => {
  const sheet = { ...LETTER, id: 0xabcde };
  const svg = renderMarks(sheet);
  assert.match(svg, /^<g class="pxd-lift-marks"/);
  assert.equal((svg.match(/<path /g) || []).length, 4);
  const ones = encodeSheetCode(0xabcde).filter(Boolean).length;
  assert.equal((svg.match(/<rect /g) || []).length, ones);
  assert.ok(svg.includes('fill-rule="evenodd"'));
  assert.ok(!svg.includes("pxd-atlas"));
  assert.equal(renderMarks({ w: "x" }), "");
  assert.equal((renderMarks(LETTER).match(/<rect /g) || []).length, 0);
});

test("orderCorners sorts four points TL TR BR BL", () => {
  const pts = [{ x: 90, y: 95 }, { x: 10, y: 12 }, { x: 8, y: 88 }, { x: 95, y: 5 }];
  assert.deepEqual(orderCorners(pts), [{ x: 10, y: 12 }, { x: 95, y: 5 }, { x: 90, y: 95 }, { x: 8, y: 88 }]);
});

test("detectMarks finds the four finders of a tilted photo within a pixel and a half", () => {
  for (const seed of [3, 8]) {
    const c = makeCase(seed, { long: 1400 });
    const found = detectMarks(c.photo);
    assert.ok(found, `seed ${seed}`);
    const err = cornerError(found.corners, c.truth.corners);
    assert.ok(err < 1.5, `seed ${seed} corner error ${err}`);
    assert.ok(found.score > 0.5);
  }
});

test("detectMarks returns null on a page with no marks", () => {
  const c = makeCase(2, { long: 1400, marks: false });
  assert.equal(detectMarks(c.photo), null);
});
