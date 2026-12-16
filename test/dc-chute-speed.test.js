// DC item 8: a 400-item board with 10 chutes resolves a drop (the pointer moves over a chute, then the plan) in
// under 4 ms before the write. A board with no chute does no chute work on pointer move or pointer up.
import test from "node:test";
import assert from "node:assert/strict";

import { buildBoard, worldRects } from "../src/model/board.js";
import { chuteAtPoint, chuteSendPlan } from "../src/model/chute.js";
import { createInteractions } from "../src/view/interactions.js";
import { stopwatch } from "./fixtures/cpu-clock.js";

const node = (uid, string, plexus, kids = []) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": 0,
  ":block/props": { ":plexus": plexus },
  ":block/children": kids,
});
const id = (p, i) => `${p}${String(i).padStart(5, "0")}`;

// 10 sections of 20 cards, 10 chutes (one per section), 180 loose cards: 400 items.
function bigBoard({ chutes = 10 } = {}) {
  const kids = [];
  for (let s = 0; s < 10; s += 1) {
    const members = [];
    for (let c = 0; c < 20; c += 1) members.push(node(id(`m${s}x`, c), `Leaf ${s}.${c}`, { ":x": 24 + (c % 5) * 220, ":y": 56 + Math.floor(c / 5) * 100, ":w": 200, ":h": 80 }));
    kids.push(node(id("sect", s), `Tea shelf ${s}`, { ":type": "section", ":x": 5000 + (s % 5) * 1300, ":y": Math.floor(s / 5) * 700, ":w": 1200, ":h": 500 }, members));
  }
  for (let k = 0; k < chutes; k += 1) kids.push(node(id("chut", k), `((${id("sect", k)}))`, { ":type": "text", ":x": 0, ":y": k * 60, ":w": 160, ":h": 32, ":fixedH": true, ":chute": true }));
  const loose = 400 - kids.length - 200;
  for (let i = 0; i < loose; i += 1) kids.push(node(id("card", i), `Cup ${i}`, { ":x": 400 + (i % 15) * 230, ":y": Math.floor(i / 15) * 110, ":w": 200, ":h": 80 }));
  return buildBoard({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Shelf}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": kids });
}

test("400 items, 10 chutes: a drop resolves in under 4 ms before the write", () => {
  const b = bigBoard();
  assert.equal(b.items.size, 400);
  assert.equal(b.chutes.length, 10);
  const r = worldRects(b);
  const uids = [id("card", 0), id("card", 1), id("card", 2), id("card", 3), id("card", 4)];
  const exclude = new Set(uids);
  // Twelve pointer moves over the board, the last on chute 7, then the plan: what a drop does before commitMove.
  const path = Array.from({ length: 12 }, (_, i) => ({ x: 900 - i * 75, y: 7 * 60 + 16 }));
  const once = () => {
    let hit = null;
    for (const p of path) hit = chuteAtPoint(b, r, p, exclude);
    return chuteSendPlan(b, r, uids, hit);
  };
  for (let i = 0; i < 20; i += 1) once();
  let best = Infinity;
  let plan = null;
  for (let i = 0; i < 15; i += 1) {
    const elapsed = stopwatch();
    plan = once();
    best = Math.min(best, elapsed());
  }
  assert.equal(plan.ok, true);
  assert.equal(plan.target, id("sect", 7));
  assert.equal(plan.send.length, 5);
  console.log(`chute drop resolve, 400 items / 10 chutes: ${best.toFixed(3)} ms`);
  assert.ok(best < (process.env.CI ? 8 : 4), `${best} ms`);
});

test("a board with no chute: pointer move and pointer up of a drag never reach the chute code", () => {
  const b = bigBoard({ chutes: 0 });
  assert.deepEqual(b.chutes, []);
  const r = worldRects(b);
  const calls = [];
  const rec = (name) => (...args) => { calls.push(name); };
  const actions = new Proxy({
    board: () => b,
    rects: () => r,
    viewport: () => ({ x: 0, y: 0, zoom: 1 }),
    size: () => ({ width: 1600, height: 900 }),
    editingUid: () => null,
    isEditing: () => false,
    autocompleteOpen: () => false,
    isFullscreen: () => false,
  }, { get: (t, k) => (k in t ? t[k] : rec(k)) });
  const ctl = createInteractions({ actions, settings: { get: () => undefined } });
  const ev = (type, world, extra = {}) => ({ type, screen: { ...world }, world, target: { kind: "empty" }, button: 0, buttons: 1, shift: false, alt: false, meta: false, ctrl: false, ...extra });
  ctl.handle(ev("pointerdown", { x: 500, y: 40 }, { target: { kind: "item", uid: id("card", 0), part: "body" } }));
  for (let i = 1; i <= 20; i += 1) ctl.handle(ev("pointermove", { x: 500 - i * 20, y: 40 + i * 10 }));
  ctl.handle(ev("pointerup", { x: 100, y: 240 }, { buttons: 0 }));
  assert.equal(calls.filter((n) => /chute/i.test(n)).length, 0, calls.filter((n) => /chute/i.test(n)).join(","));
  assert.equal(calls.filter((n) => n === "commitMove").length, 1);
});
