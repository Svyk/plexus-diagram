// R6 N1-e: a page level opens readable. A short level sits near the top with even margins (not floating in the
// middle), tiles keep their full size when they fit, far out the tiles keep readable names, and a tile body is honest:
// "Empty board" for a board with no items, a plain line when its block is gone.
import test from "node:test";
import assert from "node:assert/strict";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createAtlasView } from "../src/view/atlas-view.js";
import { EMPTY_BOARD_TEXT, EMPTY_GONE_TEXT } from "../src/view/atlas-draw.js";
import { TILE_W } from "../src/model/atlas-layout.js";

const MINI = { count: 1, aspect: 5 / 3, empty: false, bounds: { x: 0, y: 0, w: 100, h: 60 }, rects: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.2, type: "card", kind: "block", color: null, title: "A card" }], edges: [] };
const EMPTY = { count: 0, aspect: 1.6, rects: [], edges: [], bounds: null, empty: true };
const entry = (uid, extra = {}) => ({ uid, title: `Board ${uid}`, kind: "plexus", pageUid: "pgG", pageTitle: "Garden", orderPath: [0], mini: MINI, miniState: "full", cards: 2, boards: 0, parent: null, ...extra });
const boards = (n) => Array.from({ length: n }, (_, i) => entry(`g${i}`, { orderPath: [i] }));

function setup(list) {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  const doc = stub.document;
  const mount = doc.createElement("div");
  doc.body.append(mount);
  const index = { entries: () => list, get: (uid) => list.find((e) => e.uid === uid) || null, version: () => 1, subscribe: () => () => {}, refresh: () => Promise.resolve(), ensureMinis() {} };
  const noop = () => {};
  const view = createAtlasView({
    doc, win: stub.window, mount,
    insets: () => ({ top: 40, right: 0, bottom: 0, left: 0 }),
    watchInsets: () => () => {},
    index,
    getRecent: () => [],
    flags: { atlasMotion: false },
    onOpen: noop, onOpenSidebar: noop, onGoTo: noop, onOpenPage: noop, onNew: noop, onConvert: noop, onCopyRef: noop, onClose: noop,
  });
  const root = mount.querySelector(".pxd-atlas");
  const canvas = root.querySelector(".pxd-atlas__canvas");
  const texts = () => canvas.__ctx.ops.filter((o) => o[0] === "fillText").map((o) => o[2]);
  const zoomTo = (z) => {
    const cur = view.stats().camera.zoom;
    stub.dispatch(canvas, "wheel", { ctrlKey: true, deltaY: -100 * Math.log(z / cur), clientX: 700, clientY: 450 });
    stub.flushFrames();
  };
  return { stub, restore, view, root, canvas, texts, zoomTo };
}

test("a short level opens near the top with even margins, its tiles at full size", () => {
  const t = setup(boards(3));
  try {
    t.view.show({ level: "Garden" });
    t.stub.flushFrames();
    const cam = t.view.stats().camera;
    assert.equal(cam.zoom, 1, "the tiles fit: a tile keeps its full width");
    assert.ok(TILE_W * cam.zoom >= 220);
    const r = t.view.nodeScreenRect("tile:g0");
    // The level's top (its group box) sits under the toolbar (TOOLBAR_SPACE 56) with a top margin of at most 48.
    const top = t.view.containerScreenRect("section:diagrams") || r;
    assert.ok(top.y >= 56 && top.y <= 56 + 48 + 1, `the level sits near the top (y ${Math.round(top.y)})`);
    assert.ok(r.y + r.h < 450, "the tiles are in the upper half, not floating in the middle");
    const left = top.x;
    const right = 1400 - (top.x + top.w);
    assert.ok(Math.abs(left - right) <= 2, "even side margins");
  } finally { t.restore(); }
});

test("a level that does not fit at full size still fits on Fit, and Fit keeps the top anchor", () => {
  const t = setup(boards(40));
  try {
    t.view.show({ level: "Garden" });
    t.stub.flushFrames();
    t.stub.dispatch(t.root.querySelector(".pxd-atlas__fit"), "click", { button: 0 });
    t.stub.flushTimers();
    t.stub.flushFrames();
    const cam = t.view.stats().camera;
    assert.ok(cam.zoom < 1, "fits by zooming out");
    const top = t.view.containerScreenRect("section:diagrams") || t.view.nodeScreenRect("tile:g0");
    assert.ok(top.y >= 56 && top.y <= 56 + 48 + 1, `top anchored (y ${Math.round(top.y)})`);
  } finally { t.restore(); }
});

test("far out in a level the tiles keep readable names", () => {
  const t = setup(boards(60));
  try {
    t.view.show({ level: "Garden" });
    t.zoomTo(0.25);
    assert.ok(TILE_W * t.view.stats().camera.zoom < 72, "captions are gone at this zoom");
    const names = t.texts().filter((x) => /^Board g\d+$/.test(x));
    assert.ok(names.length >= 10, `names drawn far out (${names.length})`);
  } finally { t.restore(); }
});

test("Q1 (live): far out in a level a wide board with boards inside keeps its name even when it is wider than a caption needs", () => {
  const list = [
    entry("gBig", { title: "Board big", orderPath: [0], boards: 4 }),
    ...[0, 1, 2, 3].map((i) => entry(`k${i}`, { parent: "gBig", orderPath: [0, i] })),
    ...Array.from({ length: 30 }, (_, i) => entry(`g${i + 1}`, { orderPath: [i + 1] })),
  ];
  const t = setup(list);
  try {
    t.view.show({ level: "Garden" });
    t.zoomTo(0.25);
    const r = t.view.nodeScreenRect("tile:gBig");
    assert.ok(r && r.w >= 72, `the wide board is past the caption width (${r && Math.round(r.w)})`);
    assert.ok(t.texts().includes("Board big"), "its name is drawn");
  } finally { t.restore(); }
});

test("an empty board says Empty board; a board whose block is gone says so", () => {
  const t = setup([entry("g0", { mini: EMPTY, cards: 0 }), entry("g1", { mini: null, cards: 0, gone: true, orderPath: [1] }), entry("g2", { orderPath: [2] })]);
  try {
    t.view.show({ level: "Garden" });
    t.stub.flushFrames();
    const all = t.texts();
    assert.ok(all.includes(EMPTY_BOARD_TEXT), "Empty board");
    assert.ok(all.includes(EMPTY_GONE_TEXT), "the gone line");
    assert.equal(all.filter((x) => x === EMPTY_BOARD_TEXT || x === EMPTY_GONE_TEXT).length, 2, "only on those two tiles");
  } finally { t.restore(); }
});

test("the index marks a board whose block is gone when its thumbnail is read", async () => {
  const { createAtlasIndex } = await import("../src/model/atlas-index.js");
  const queue = [];
  const timers = {
    idle(fn) { const job = { fn, live: true }; queue.push(job); return () => { job.live = false; }; },
    task(fn) { return this.idle(fn); },
    runAll() { let n = 0; while (queue.length && n < 1000) { const j = queue.shift(); if (j.live) j.fn(); n += 1; } },
  };
  const rowOf = (uid) => ({ ":block/uid": uid, ":block/string": "{{[[diagram]]}}", ":block/order": 0, ":block/props": { ":plexus": { ":v": 2 } }, ":block/_children": [{ ":block/uid": "pgG", ":node/title": "Garden" }] });
  const host = {
    listDiagramBlocks: () => [rowOf("brdGone1")],
    pullDiagramRows: () => [],
    pullBoardTop: () => null,
    pullBoardMembers: (uids) => uids.map((u) => ({ ":block/uid": u, ":block/children": [] })),
    pullNative: () => null,
  };
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  const p = index.refresh();
  timers.runAll();
  await p;
  index.ensureMinis(["brdGone1"]);
  timers.runAll();
  assert.equal(index.get("brdGone1").gone, true, "gone");
  index.dispose();
});
