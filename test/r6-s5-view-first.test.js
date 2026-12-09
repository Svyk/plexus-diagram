// R6 F1b S5 (viewFirst): a big detail open builds the cards nearest the centre first and the rest of the view in
// frame chunks before live; the off-screen rest and the margin bodies wait for the background budget. The body
// observer of roam-stack costs one matches and one querySelectorAll per added node.
import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { createItemRenderer } from "../src/view/cards.js";
import { installRoamStack, syncBoardClass } from "../src/view/roam-stack.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const blk = (uid, string, plexus, order) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": order,
  ":block/props": plexus ? { ":plexus": plexus } : {},
  ":block/children": [],
});
const rawBoard = (children) => ({
  ":block/uid": "board0001",
  ":block/string": "{{[[diagram]]:Test}}",
  ":block/props": { ":plexus": { ":v": 2 } },
  ":block/children": children,
});

const VIEW = { x: 0, y: 0, w: 1000, h: 800 };
// 60 cards in a grid inside VIEW (one exactly at the centre), 100 far away.
function board() {
  const children = [];
  for (let i = 0; i < 60; i += 1) {
    const col = i % 10;
    const row = Math.floor(i / 10);
    children.push(blk(`in${String(i).padStart(7, "0")}`, `in ${i}`, { ":x": 20 + col * 96, ":y": 20 + row * 120, ":w": 80, ":h": 60 }, i));
  }
  children.push(blk("centre001", "centre", { ":x": 480, ":y": 380, ":w": 40, ":h": 40 }, 60));
  for (let i = 0; i < 100; i += 1) {
    children.push(blk(`out${String(i).padStart(6, "0")}`, `out ${i}`, { ":x": 20000 + (i % 10) * 96, ":y": 20000 + Math.floor(i / 10) * 120, ":w": 80, ":h": 60 }, 61 + i));
  }
  return children;
}

const freezeClock = () => {
  const prev = globalThis.performance;
  globalThis.performance = { now: () => 0 };
  return () => { globalThis.performance = prev; };
};

function open({ settings = {} } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const host = {
    stats: {},
    renderString(node, string) { node.textContent = string; },
    renderBlock(node, uid) { node.textContent = uid; },
    unmount() {},
    blockString: () => null,
    pullTree: () => [],
    pullBoard: () => null,
    pagePreview: () => ({ exists: false, blocks: [] }),
  };
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  doc.body.append(sectionsLayer, itemsLayer);
  const frameQueue = [];
  const bgParts = [];
  const timers = {
    frame(fn) { frameQueue.push(fn); return () => { const i = frameQueue.indexOf(fn); if (i >= 0) frameQueue.splice(i, 1); }; },
    idle() { return () => {}; },
    later() { return () => {}; },
    bgRun(part, opts) { const row = { part, opts }; bgParts.push(row); return () => { const i = bgParts.indexOf(row); if (i >= 0) bgParts.splice(i, 1); }; },
  };
  const r = createItemRenderer({ doc, host, session: {}, itemsLayer, sectionsLayer, timers, settings });
  const b = buildBoard(rawBoard(board()));
  r.setLod("detail", 1);
  r.sync({ board: b, rects: worldRects(b), dirty: null, structural: true, view: VIEW });
  let live = false;
  r.whenViewBuilt(() => { live = true; });
  return { r, board: b, frameQueue, bgParts, live: () => live, done() { r.dispose(); restore(); } };
}

const inView = (h) => h.board.order.filter((uid) => !uid.startsWith("out")).length;

test("viewFirst: a big detail open builds 16 shells nearest the centre, then the view in chunks, then goes live", () => {
  const thaw = freezeClock();
  const h = open();
  try {
    assert.equal(h.r.shellCount(), 16, "the first live frame builds the nearest 16");
    assert.ok(h.r.shellOf("centre001"), "the card at the centre is one of them");
    assert.equal(h.r.shellOf("in0000000"), null, "a corner card waits");
    assert.equal(h.live(), false, "live (and the snapshot) waits for the whole view");
    let frames = 0;
    let last = h.r.shellCount();
    while (h.frameQueue.length && frames < 40 && !h.live()) {
      frames += 1;
      h.frameQueue.shift()();
      const now = h.r.shellCount();
      assert.ok(now - last <= 30, `a frame chunk builds at most 30 shells (${now - last})`);
      last = now;
    }
    assert.ok(frames >= 2, `frames ${frames}`);
    assert.equal(h.live(), true);
    for (const uid of h.board.order) if (!uid.startsWith("out")) assert.ok(h.r.shellOf(uid), uid);
    assert.equal(h.r.shellCount(), inView(h), "no off-screen shell before live");
    // The off-screen rest leaves the frames for the background budget.
    while (h.frameQueue.length) h.frameQueue.shift()();
    assert.equal(h.bgParts.length, 1);
    assert.equal(h.bgParts[0].opts.label, "shells");
    assert.equal(h.r.shellOf("out000000"), null);
    h.bgParts[0].part({ timeRemaining: () => 0 });
    assert.ok(h.r.shellCount() > inView(h), "a background part builds off-screen shells");
  } finally {
    h.done();
    thaw();
  }
});

test("viewFirst off: the open builds every in-view shell in its first frame and pumps the rest in frames", () => {
  const thaw = freezeClock();
  const h = open({ settings: { viewFirst: false } });
  try {
    assert.equal(h.r.shellCount(), inView(h));
    assert.equal(h.live(), true);
    while (h.frameQueue.length) h.frameQueue.shift()();
    assert.equal(h.bgParts.length, 0);
    assert.equal(h.r.shellCount(), h.board.order.length);
  } finally {
    h.done();
    thaw();
  }
});

test("roam-stack: an added node costs one matches and one querySelectorAll, and a trapped overlay still lifts its card", () => {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const off = installRoamStack(doc);
  try {
    syncBoardClass(doc, true);
    const root = doc.createElement("div");
    root.className = "pxd-root";
    const card = doc.createElement("div");
    card.className = "pxd-item";
    root.append(card);
    doc.body.append(root);
    stub.flushMutations();
    const shell = doc.createElement("div");
    shell.className = "pxd-item";
    let matches = 0;
    let all = 0;
    const m = shell.matches.bind(shell);
    const q = shell.querySelectorAll.bind(shell);
    shell.matches = (sel) => { matches += 1; return m(sel); };
    shell.querySelectorAll = (sel) => { all += 1; return q(sel); };
    root.append(shell);
    stub.flushMutations();
    assert.equal(matches, 1, `matches calls ${matches}`);
    assert.equal(all, 1, `querySelectorAll calls ${all}`);
    const pop = doc.createElement("div");
    pop.className = "bp3-popover";
    card.append(pop);
    stub.flushMutations();
    assert.ok(card.classList.contains("pxd-item--pop"), "the card holding a popover is raised");
  } finally {
    off();
    restore();
  }
});
