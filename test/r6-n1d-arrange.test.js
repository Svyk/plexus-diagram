// R6 N1-d: tiles, stacks and empty sub-page chips can be arranged by hand in a page level. The first drag keeps every
// tile's place; snap to neighbours and an 8 px grid (Alt off); no overlaps; Esc cancels; Tidy up goes back (with Undo);
// nothing is written when a level opens, one debounced write per drop; smooth with 150 tiles.
import test from "node:test";
import assert from "node:assert/strict";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createAtlasView } from "../src/view/atlas-view.js";
import { createAtlasShell, ARRANGE_WRITE_MS } from "../src/atlas-shell.js";
import { arrangeKey, arrangeLayout, arrangedPositions, layoutAtlas, nearestFree } from "../src/model/atlas-layout.js";
import { createNameTree } from "../src/model/atlas-names.js";

const MINI = { count: 1, aspect: 5 / 3, empty: false, bounds: { x: 0, y: 0, w: 100, h: 60 }, rects: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.2, type: "card", kind: "block", color: null, title: "A card" }], edges: [] };
const entry = (uid, extra = {}) => ({ uid, title: `Board ${uid}`, kind: "plexus", pageUid: "pgG", pageTitle: "Garden", orderPath: [0], mini: MINI, miniState: "full", cards: 2, boards: 0, parent: null, ...extra });
const boards = (n) => Array.from({ length: n }, (_, i) => entry(`g${i}`, { orderPath: [i] }));
function namesOf(titles) {
  const tree = createNameTree();
  tree.load(titles.filter((t) => t.includes("/")));
  tree.setKnown(titles.filter((t) => !t.includes("/")), []);
  return tree;
}
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("arrangeLayout: stored places apply, group boxes go, unplaced tiles take the nearest free spot, chips move with their tile", () => {
  const list = [...boards(3), entry("kid", { parent: "g0", orderPath: [0, 0] }), entry("s1", { pageUid: "pgR", pageTitle: "Garden/Roses" })];
  const auto = layoutAtlas(list, { level: "Garden", names: namesOf(["Garden", "Garden/Roses"]) });
  assert.ok(auto.nodes.some((n) => n.type === "container"), "the automatic level has group boxes");
  const all = arrangedPositions(auto);
  assert.ok(all["b:g0"] && all["p:pgR"], "boards keyed by uid, pages by page uid");
  const g0 = auto.tileOf.get("g0");
  const placed = arrangeLayout(auto, { "b:g0": { x: 2000, y: 1000 } });
  assert.equal(placed.arranged, true);
  assert.equal(placed.nodes.some((n) => n.type === "container"), false, "no group boxes");
  const m = placed.tileOf.get("g0");
  assert.deepEqual([m.rect.x, m.rect.y], [2000, 1000]);
  if (g0.chips?.length) assert.equal(m.chips[0].rect.x - m.rect.x, g0.chips[0].rect.x - g0.rect.x, "chips keep their place in the tile");
  const leaves = placed.nodes;
  for (let i = 0; i < leaves.length; i += 1) for (let j = i + 1; j < leaves.length; j += 1) assert.equal(overlap(leaves[i].rect, leaves[j].rect), false, `${leaves[i].id} / ${leaves[j].id}`);
  const spot = nearestFree({ x: 0, y: 0 }, 100, 50, [{ x: 0, y: 0, w: 100, h: 50 }]);
  assert.equal(overlap({ ...spot, w: 100, h: 50 }, { x: 0, y: 0, w: 100, h: 50 }), false);
  assert.equal(arrangeKey({ type: "container", id: "section:diagrams" }), null);
});

function setup({ list = boards(4), names = ["Garden", "Garden/Roses", "Garden/Empty"], motion = false } = {}) {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  const doc = stub.document;
  const mount = doc.createElement("div");
  doc.body.append(mount);
  const index = {
    entries: () => list, get: (uid) => list.find((e) => e.uid === uid) || null, version: () => 1, subscribe: () => () => {},
    refresh: () => Promise.resolve(), ensureMinis() {}, names: () => namesOf(names),
  };
  const sets = [];
  const store = new Map();
  const reads = [];
  const arrangement = {
    get: (k) => { reads.push(k); return store.get(k) || null; },
    set: (k, v) => { sets.push([k, v]); if (v) store.set(k, v); else store.delete(k); },
  };
  const log = [];
  const cb = (name) => (...args) => log.push([name, ...args]);
  const view = createAtlasView({
    doc, win: stub.window, mount,
    insets: () => ({ top: 40, right: 0, bottom: 0, left: 0 }),
    watchInsets: () => () => {},
    index,
    getRecent: () => [],
    flags: { atlasMotion: motion },
    onOpen: cb("open"), onOpenSidebar: cb("sidebar"), onGoTo: cb("goto"), onOpenPage: cb("page"), onNew: cb("new"),
    onConvert: cb("convert"), onCopyRef: cb("copyref"), onClose: cb("close"), onLevel: cb("level"),
    actions: { canDrop: () => ({ ok: true, label: "Move" }), move: async (uid, target) => { log.push(["move", uid, target]); return { ok: true }; } },
    arrangement,
  });
  const root = mount.querySelector(".pxd-atlas");
  const canvas = root.querySelector(".pxd-atlas__canvas");
  const fire = (target, type, init = {}) => stub.dispatch(target, type, { button: 0, ...init });
  const at = (r, fx = 0.5, fy = 0.5) => ({ clientX: r.left + r.x + r.w * fx, clientY: r.top + r.y + r.h * fy });
  const drag = (from, to, init = {}) => {
    fire(canvas, "pointerdown", from);
    fire(canvas, "pointermove", { clientX: from.clientX + 2, clientY: from.clientY + 1, ...init });
    fire(canvas, "pointermove", { clientX: (from.clientX + to.clientX) / 2, clientY: (from.clientY + to.clientY) / 2, ...init });
    fire(canvas, "pointermove", { ...to, ...init });
    stub.flushFrames();
  };
  const key = (k) => stub.dispatch(doc.body, "keydown", { key: k });
  const world = (r) => { const c = view.stats().camera; return { x: (r.x - c.tx) / c.zoom, y: (r.y - c.ty) / c.zoom }; };
  return { stub, restore, doc, root, canvas, view, log, sets, store, reads, fire, at, drag, key, world };
}

test("opening and panning a level writes nothing; the first drop arranges it, keeping every other tile's exact place: one write", () => {
  const t = setup();
  try {
    t.view.show({ level: "Garden" });
    t.fire(t.canvas, "wheel", { deltaY: 40, clientX: 700, clientY: 450 });
    t.stub.flushFrames();
    assert.deepEqual(t.sets, [], "nothing written on open, pan or zoom");
    assert.ok(t.view.containerScreenRect("section:diagrams"), "the automatic level has its group box");
    const before = Object.fromEntries(["g1", "g2", "g3"].map((u) => [u, t.world(t.view.nodeScreenRect(`tile:${u}`))]));
    const r0 = t.view.nodeScreenRect("tile:g0");
    t.drag(t.at(r0), { clientX: 1300, clientY: 820 });
    assert.deepEqual(t.sets, [], "nothing written while dragging");
    t.fire(t.canvas, "pointerup", { clientX: 1300, clientY: 820 });
    assert.equal(t.sets.length, 1, "one write per drop");
    const [key, positions] = t.sets[0];
    assert.equal(key, "pgG", "the level is kept under its page's uid");
    for (const u of ["g1", "g2", "g3"]) {
      assert.ok(Math.abs(positions[`b:${u}`].x - before[u].x) < 0.01 && Math.abs(positions[`b:${u}`].y - before[u].y) < 0.01, `${u} keeps its place`);
    }
    const dropped = positions["b:g0"];
    assert.equal(dropped.x % 8, 0, "on the 8 px grid");
    assert.equal(dropped.y % 8, 0);
    assert.equal(t.view.containerScreenRect("section:diagrams"), null, "group boxes go once arranged");
    assert.deepEqual(t.log.filter((l) => l[0] === "move" || l[0] === "open"), [], "an arrange is not a move or an open");
  } finally { t.restore(); }
});

test("Esc cancels an arrange drag; Alt turns snapping off; a drop onto another tile is nudged to a free spot", () => {
  const t = setup();
  try {
    t.view.show({ level: "Garden" });
    const r0 = t.view.nodeScreenRect("tile:g0");
    t.drag(t.at(r0), { clientX: 1200, clientY: 800 });
    t.key("Escape");
    t.fire(t.canvas, "pointerup", { clientX: 1200, clientY: 800 });
    assert.deepEqual(t.sets, [], "Esc: nothing written");
    assert.deepEqual(t.view.nodeScreenRect("tile:g0"), r0, "the tile is back");
    t.drag(t.at(r0, 0.5, 0.5), { clientX: 1203, clientY: 805 }, { altKey: true });
    t.fire(t.canvas, "pointerup", { clientX: 1203, clientY: 805, altKey: true });
    const free = t.sets.at(-1)[1]["b:g0"];
    assert.ok(free.x % 8 !== 0 || free.y % 8 !== 0, "Alt: no grid");
    const s1 = t.view.nodeScreenRect("stack:Garden/Roses") || t.view.nodeScreenRect("chip:Garden/Roses");
    assert.ok(s1, "the sub-page is on the level");
    const id = t.view.nodeScreenRect("stack:Garden/Roses") ? "stack:Garden/Roses" : "chip:Garden/Roses";
    const target = t.view.nodeScreenRect("tile:g2");
    t.drag(t.at(s1), t.at(target));
    t.fire(t.canvas, "pointerup", t.at(target));
    const after = t.view.nodeScreenRect(id);
    for (const u of ["g0", "g1", "g2", "g3"]) assert.equal(overlap(after, t.view.nodeScreenRect(`tile:${u}`)), false, `no overlap with ${u}`);
  } finally { t.restore(); }
});

test("Tidy up returns the level to the automatic layout with an Undo; Fit frames every tile in both modes; toolbar order", async () => {
  const t = setup();
  try {
    t.view.show({ level: "Garden" });
    const order = [...t.root.querySelectorAll(".pxd-atlas__btn")].map((b) => b.className.match(/pxd-atlas__(open-page|sub|tidy|fit|new)\b/)?.[1]).filter(Boolean);
    assert.deepEqual(order, ["open-page", "sub", "tidy", "fit", "new"], "Open page, New sub-page, Tidy up, Fit, New diagram");
    const tidy = t.root.querySelector(".pxd-atlas__tidy");
    assert.equal(tidy.style.display, "none", "automatic: no Tidy up");
    const r0 = t.view.nodeScreenRect("tile:g0");
    t.drag(t.at(r0), { clientX: 1340, clientY: 860 });
    t.fire(t.canvas, "pointerup", { clientX: 1340, clientY: 860 });
    assert.equal(tidy.style.display, "", "arranged: Tidy up shows");
    t.fire(t.root.querySelector(".pxd-atlas__fit"), "click");
    t.stub.flushFrames();
    for (const u of ["g0", "g1", "g2", "g3"]) {
      const r = t.view.nodeScreenRect(`tile:${u}`);
      assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= 1400 && r.y + r.h <= 900, `Fit frames ${u}`);
    }
    t.fire(tidy, "click");
    assert.deepEqual(t.sets.at(-1), ["pgG", null], "Tidy up forgets the places");
    assert.ok(t.view.containerScreenRect("section:diagrams"), "automatic again");
    const undo = t.root.querySelector(".pxd-atlas__toast-action");
    assert.ok(undo, "an Undo");
    t.fire(undo, "click");
    assert.ok(t.sets.at(-1)[1]?.["b:g0"], "Undo puts the places back");
    assert.equal(t.view.containerScreenRect("section:diagrams"), null);
  } finally { t.restore(); }
});

test("150 tiles: dragging builds no layout per pointer move", () => {
  const t = setup({ list: boards(150) });
  try {
    t.view.show({ level: "Garden" });
    const r = t.view.nodeScreenRect("tile:g5");
    const layouts = t.view.stats().layouts;
    t.fire(t.canvas, "pointerdown", t.at(r));
    for (let i = 1; i <= 40; i += 1) {
      t.fire(t.canvas, "pointermove", { clientX: t.at(r).clientX + i * 7, clientY: t.at(r).clientY + i * 3 });
      t.stub.flushFrames();
    }
    // Back near its own place (not over another tile, which would be a move into that board) and drop there.
    t.fire(t.canvas, "pointermove", { clientX: t.at(r).clientX + 9, clientY: t.at(r).clientY + 5 });
    t.stub.flushFrames();
    assert.equal(t.view.stats().layouts, layouts, "no layout while the tile moves");
    t.fire(t.canvas, "pointerup", { clientX: t.at(r).clientX + 9, clientY: t.at(r).clientY + 5 });
    t.stub.flushTimers();
    assert.equal(t.sets.length, 1, "one write for the drop");
  } finally { t.restore(); }
});

test("shell: a level's places are read once and written once per burst of drops, after the hand settles", () => {
  const stub = createDomStub({});
  const restore = stub.install();
  const writes = [];
  let reads = 0;
  let viewArgs = null;
  try {
    const shell = createAtlasShell({
      doc: stub.document, win: stub.window,
      host: { openBlock() {}, openPage() {}, openInSidebar() {} },
      history: { state: null, pushState() {}, replaceState() {}, back() {} },
      graph: () => "G",
      arrangedStore: { read: () => { reads += 1; return JSON.stringify({ G: { pgG: { "b:g0": { x: 8, y: 16 } } } }); }, write: (v) => { writes.push(JSON.parse(JSON.stringify(v))); } },
      factories: {
        index: () => ({ get: () => null, prewarm() {}, touch() {}, touchAll() {}, refresh: async () => {}, entries: () => [], dispose() {} }),
        actions: () => ({ canDrop: () => ({ ok: false }), move: async () => ({ ok: false }) }),
        view: (args) => { viewArgs = args; return { show() {}, hide() {}, isOpen: () => false, toast: () => ({ update() {}, close() {} }), destroy() {} }; },
      },
    });
    shell.ensure();
    const a = viewArgs.arrangement;
    assert.deepEqual(a.get("pgG"), { "b:g0": { x: 8, y: 16 } });
    a.get("pgG");
    assert.equal(reads, 1, "read once");
    a.set("pgG", { "b:g0": { x: 24, y: 16 } });
    a.set("pgG", { "b:g0": { x: 32, y: 16 } });
    assert.deepEqual(writes, [], "not yet");
    stub.flushTimers?.();
    for (const [, fn] of [...(stub.timers?.entries?.() || [])]) fn?.();
    assert.equal(writes.length, 1, `one write after ${ARRANGE_WRITE_MS} ms`);
    assert.deepEqual(writes[0], { G: { pgG: { "b:g0": { x: 32, y: 16 } } } });
    a.set("pgG", null);
    stub.flushTimers?.();
    assert.deepEqual(writes.at(-1), { G: {} }, "Tidy up drops the level");
    shell.dispose();
  } finally { restore(); }
});

test("Q1-R 4: a drop among 900 tiles finds the nearest free spot in a few thousand rectangle tests", () => {
  const W = 220, H = 170, G = 16;
  const grid = (n) => {
    const out = [];
    for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) out.push({ x: c * (W + G), y: r * (H + G), w: W, h: H });
    return out;
  };
  // Every read of a tile's x counts: a rectangle test reads it once or twice, building the search a few times a tile.
  let reads = 0;
  const counted = grid(30).map((t) => ({ get x() { reads += 1; return t.x; }, y: t.y, w: t.w, h: t.h }));
  const want = { x: 15 * (W + G) + 30, y: 15 * (H + G) + 20 };
  const spot = nearestFree(want, W, H, counted);
  assert.equal(grid(30).some((t) => overlap({ ...spot, w: W, h: H }, t)), false, "free");
  assert.ok(reads < 40000, `tile reads ${reads}`);
  // The same answer as an exhaustive scan of the 8 px grid around a small cluster, or nearer.
  const small = grid(5);
  const wantS = { x: 2 * (W + G) + 10, y: 2 * (H + G) + 10 };
  const got = nearestFree(wantS, W, H, small);
  let best = Infinity;
  for (let x = -800; x <= 2000; x += 8) for (let y = -800; y <= 1600; y += 8) {
    const r = { x, y, w: W, h: H };
    if (small.some((t) => r.x < t.x + t.w + 7.99 && t.x < r.x + r.w + 7.99 && r.y < t.y + t.h + 7.99 && t.y < r.y + r.h + 7.99)) continue;
    best = Math.min(best, (x - wantS.x) ** 2 + (y - wantS.y) ** 2);
  }
  assert.ok((got.x - wantS.x) ** 2 + (got.y - wantS.y) ** 2 <= best, "no farther than the best grid spot");
});
