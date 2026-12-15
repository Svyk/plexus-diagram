// Poster L2-1: the lift folder stands alone. shared.js holds simplifyStroke (with decimate) and HIGHLIGHT_COLORS;
// ink.js and highlight.js re-export the very same objects, so every older import keeps working.
import assert from "node:assert/strict";
import test from "node:test";

import * as shared from "../src/model/lift/shared.js";
import * as ink from "../src/model/ink.js";
import * as highlight from "../src/model/highlight.js";

test("ink.js re-exports simplifyStroke and decimate from lift/shared.js: same function objects", () => {
  assert.equal(typeof shared.simplifyStroke, "function");
  assert.equal(ink.simplifyStroke === shared.simplifyStroke, true);
  assert.equal(ink.decimate === shared.decimate, true);
});

test("highlight.js re-exports HIGHLIGHT_COLORS from lift/shared.js: same array, same palette", () => {
  assert.equal(highlight.HIGHLIGHT_COLORS === shared.HIGHLIGHT_COLORS, true);
  assert.deepEqual(shared.HIGHLIGHT_COLORS, ["yellow", "green", "blue", "pink", "purple", "orange", "red"]);
  assert.deepEqual(highlight.HIGHLIGHT_COLORS, shared.HIGHLIGHT_COLORS);
});

test("shared.js exports exactly the moved names", () => {
  assert.deepEqual(Object.keys(shared).sort(), ["HIGHLIGHT_COLORS", "decimate", "simplifyStroke"]);
});

test("simplifyStroke from shared.js keeps its behaviour (pressure change survives a straight line)", () => {
  const line = Array.from({ length: 11 }, (_, i) => ({ x: i, y: 0, p: i === 5 ? 1 : 0.5 }));
  assert.deepEqual(shared.simplifyStroke(line, 0.35).map((pt) => pt.x), [0, 4, 5, 6, 10]);
  assert.deepEqual(shared.simplifyStroke(line.map((pt) => ({ ...pt, p: 0.5 })), 0.35).map((pt) => pt.x), [0, 10]);
});
