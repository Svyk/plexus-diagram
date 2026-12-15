import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { noteSpeedFlags } from "../src/settings.js";
import { setTaskAttrNames } from "../src/model/tasks.js";
import { createItemRenderer } from "../src/view/cards.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const blk = (uid, string, plexus, order, children = []) => ({
  ":block/uid": uid, ":block/string": string, ":block/order": order,
  ":block/props": plexus ? { ":plexus": plexus } : {}, ":block/children": children,
});
const CARD = { ":x": 0, ":y": 0, ":w": 200, ":h": 100 };
const rawBoard = (children) => ({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Test}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": children });
const visible = { x: -10000, y: -10000, w: 20000, h: 20000 };

function harness(children, rendererOptions = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const host = { renderString(node, string) { node.textContent = string; }, unmount() {}, blockString: () => null, pullTree: () => [], pullBoard: () => null, pagePreview: () => ({ exists: false, blocks: [] }) };
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  doc.body.append(sectionsLayer); doc.body.append(itemsLayer);
  const idle = [];
  const timers = { idle(fn) { idle.push(fn); return () => {}; }, later(fn) { return () => {}; } };
  const r = createItemRenderer({ doc, host, session: {}, itemsLayer, sectionsLayer, timers, ...rendererOptions });
  let board = buildBoard(rawBoard(children));
  r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
  r.setLod("detail", 1);
  r.scheduleContent({ visibleRect: visible, zoom: 1, tier: "detail" });
  while (idle.length) idle.shift()({ timeRemaining: () => 10, didTimeout: false });
  const reload = (next, dirty) => { board = buildBoard(rawBoard(next)); r.sync({ board, rects: worldRects(board), dirty, structural: true }); };
  return { r, reload, shell: (uid) => r.shellOf(uid), done() { r.dispose(); restore(); } };
}


const many = (n) => Array.from({ length: n }, (_, i) => blk(`card${String(i).padStart(5, "0")}`, `Card ${i}`, { ":x": (i % 40) * 220, ":y": Math.floor(i / 40) * 120, ":w": 200, ":h": 100 }, i));

test.afterEach(() => { noteSpeedFlags(null); setTaskAttrNames(null); });

test("P2-3: an unchanged pass over 1,500 cards allocates no slot arrays and reads the day once", () => {
  const h = harness(many(1500));
  const RealDate = globalThis.Date;
  try {
    h.r.setShowBadges(true);
    h.r.setBadges(new Map([["card00001", { refs: 2, boards: 0, open: 0, done: 0 }]]));
    h.r.setChanged(null);
    const before = h.r.badgeAllocStats();
    const builds = h.r.badgeBuildCount();
    assert.ok(before.arrays >= 1000, "each painted record owns one slot array");
    let dates = 0;
    globalThis.Date = class CountingDate extends RealDate { constructor(...a) { super(...a); dates += 1; } };
    h.r.setChanged(null);
    globalThis.Date = RealDate;
    const after = h.r.badgeAllocStats();
    assert.equal(after.arrays, before.arrays, "no new arrays on an unchanged pass");
    assert.equal(after.passKeys - before.passKeys, 1, "one pass key for 1,500 cards");
    assert.equal(dates, 1, "Date is read once for the pass");
    assert.equal(h.r.badgeBuildCount(), builds, "nothing rebuilt");
  } finally { globalThis.Date = RealDate; h.done(); }
});

test("P2-3: a changed input still rebuilds exactly that card", () => {
  const h = harness(many(60));
  try {
    h.r.setShowBadges(true);
    h.r.setBadges(new Map([["card00001", { refs: 2, boards: 0, open: 0, done: 0 }]]));
    h.r.setChanged(null);
    const n0 = h.r.badgeBuildCount();
    h.r.setBadges(new Map([["card00001", { refs: 3, boards: 0, open: 0, done: 0 }]]));
    assert.equal(h.r.badgeBuildCount(), n0 + 1);
    const arrays = h.r.badgeAllocStats().arrays;
    h.r.setBadges(new Map([["card00001", { refs: 4, boards: 0, open: 0, done: 0 }]]));
    assert.equal(h.r.badgeAllocStats().arrays, arrays, "the slot array is reused");
  } finally { h.done(); }
});
