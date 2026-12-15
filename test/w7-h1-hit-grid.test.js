import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { buildBoard, hitTest, worldRects } from "../src/model/board.js";
import { hitGridBuilds, resetHitGrid, setHitGridEnabled } from "../src/model/hit-grid.js";

afterEach(() => { setHitGridEnabled(true); resetHitGrid(); });

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

// A board of items with random rects. Some are sections, some overlap, some have no rect.
function makeBoard(rand, n) {
  const order = [];
  const items = new Map();
  const rects = new Map();
  for (let i = 0; i < n; i++) {
    const uid = `u${i}`;
    const section = rand() < 0.15;
    items.set(uid, { uid, type: section ? "section" : "card" });
    order.push(uid);
    if (rand() < 0.05) continue; // missing rect
    const w = section ? 200 + rand() * 900 : 60 + rand() * 260;
    const h = section ? 150 + rand() * 700 : 40 + rand() * 160;
    rects.set(uid, { x: Math.round(rand() * 2400 - 200), y: Math.round(rand() * 1800 - 200), w: Math.round(w), h: Math.round(h) });
  }
  if (n > 3) rects.set("u1", { x: 0, y: 0, w: 100000, h: 100000 }); // a huge rect (shared list)
  return { uid: "b", order, items, size: n, rects };
}

test("hitTest with the grid equals the linear pass on 2,000 random boards and points", () => {
  const rand = rng(7);
  let checked = 0;
  for (let round = 0; round < 2000; round++) {
    const board = makeBoard(rand, 64 + Math.floor(rand() * 80));
    const rects = board.rects;
    const exclude = rand() < 0.3 ? new Set([board.order[Math.floor(rand() * board.order.length)]]) : null;
    const opts = { sectionInterior: rand() < 0.5, exclude };
    for (let k = 0; k < 6; k++) {
      // some points on exact rect edges
      const pick = rects.get(board.order[Math.floor(rand() * board.order.length)]);
      const p = k < 2 && pick
        ? { x: pick.x + (k ? pick.w : 0), y: pick.y + (k ? 0 : pick.h) }
        : { x: rand() * 2800 - 300, y: rand() * 2200 - 300 };
      setHitGridEnabled(false);
      const linear = hitTest(board, p, rects, opts);
      setHitGridEnabled(true);
      resetHitGrid();
      const grid = hitTest(board, p, rects, opts);
      assert.deepEqual(grid, linear, `round ${round} point ${k}`);
      checked += 1;
    }
  }
  assert.equal(checked, 12000);
});

test("the grid is built once per rects object and reused; a new rects object inside 100 ms stays linear", () => {
  const rand = rng(11);
  const board = makeBoard(rand, 200);
  resetHitGrid();
  const p = { x: 500, y: 400 };
  for (let i = 0; i < 50; i++) hitTest(board, p, board.rects);
  assert.equal(hitGridBuilds(), 1, "one build for fifty hits on one rects object");
  for (let i = 0; i < 20; i++) hitTest(board, p, new Map(board.rects));
  assert.equal(hitGridBuilds(), 1, "a rects map replaced on every call (a drag) never rebuilds inside 100 ms");
});

test("a small board and the flag off use no grid", () => {
  const rand = rng(3);
  const small = makeBoard(rand, 20);
  resetHitGrid();
  hitTest(small, { x: 10, y: 10 }, small.rects);
  assert.equal(hitGridBuilds(), 0);
  const big = makeBoard(rand, 200);
  setHitGridEnabled(false);
  hitTest(big, { x: 10, y: 10 }, big.rects);
  assert.equal(hitGridBuilds(), 0);
});

test("a real board built from blocks gives the same hit with the grid", () => {
  const children = [];
  for (let i = 0; i < 90; i++) children.push({ ":block/uid": `c${String(i).padStart(7, "0")}`, ":block/string": `c${i}`, ":block/order": i, ":block/props": { ":plexus": { ":x": (i % 10) * 300, ":y": Math.floor(i / 10) * 200, ":w": 260, ":h": 120 } }, ":block/children": [] });
  const board = buildBoard({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:T}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": children });
  const rects = worldRects(board);
  for (const p of [{ x: 10, y: 10 }, { x: 290, y: 130 }, { x: 5000, y: 5000 }, { x: 2710, y: 1810 }]) {
    setHitGridEnabled(false);
    const a = hitTest(board, p, rects);
    setHitGridEnabled(true);
    assert.deepEqual(hitTest(board, p, rects), a);
  }
});
