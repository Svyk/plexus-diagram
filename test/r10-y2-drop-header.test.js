// R10 Y2 item 5: a library stack dropped near the top of the view lands below the board header (the top bar), never
// partly under it. The outline while dragging and the drop both clamp the same way.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { belowHeader, gridLayout, landing, layoutBounds } from "../src/model/library-drop.js";

test("Y2-5: a landing above the header line moves down to it; one below stays", () => {
  const grid = gridLayout(Array.from({ length: 4 }, () => ({ w: 300, h: 120 })));
  const land = landing({ point: { x: 500, y: 30 }, grab: { fx: 0.5, fy: 0.5 }, first: grid[0], bounds: layoutBounds(grid) });
  assert.ok(land.y < 60, "the stack would start under the header");
  const out = belowHeader(land, 60);
  assert.equal(out.y, 60);
  assert.equal(out.x, land.x);
  assert.equal(out.w, land.w);
  assert.equal(out.h, land.h);
  const low = { ...land, y: 200 };
  assert.deepEqual(belowHeader(low, 60), low);
  assert.deepEqual(belowHeader(land, null), land, "no header measured: unchanged");
});

test("Y2-5: with snap on, the clamped landing stays on the grid", () => {
  const out = belowHeader({ x: 0, y: -40, w: 300, h: 120 }, 61, { snap: true, pitch: 20 });
  assert.equal(out.y, 80, "the next grid line below the header");
});

test("Y2-5: the board view clamps the stack outline and the stack drop below its top bar", () => {
  const src = readFileSync(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  assert.match(src, /belowHeader\(/);
  const uses = src.match(/belowHeader\(land, headerLine\(\)/g) || [];
  assert.equal(uses.length >= 2, true, "both the outline and the drop clamp");
});
