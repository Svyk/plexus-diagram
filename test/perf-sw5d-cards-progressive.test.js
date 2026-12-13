// SW5-D: refreshRegionLayers walks only shells with a region layer (no querySelector per mounted shell on a zoom
// step), a sync that only adds shells inserts them (a run of neighbours as one fragment) without moving placed shells,
// and the content row scheduler stays inside its slice budget across many cards.
import test from "node:test";
import assert from "node:assert/strict";
import { createDomStub } from "./fixtures/dom-stub.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { imageRegionString } from "../src/model/image-region.js";
import { createItemRenderer } from "../src/view/cards.js";
import { createRowScheduler } from "../src/view/progressive.js";

const plx = (o) => ({ plexus: o });
const raw = (uid, string, props, kids = [], order = 0) => ({
  ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": props, ":block/children": kids,
});
const uidOf = (i) => `note${String(i).padStart(5, "0")}`;
const noteRaw = (i) => raw(uidOf(i), `Note ${i}`, plx({ x: (i % 10) * 220, y: Math.floor(i / 10) * 180, w: 200, h: 160 }), [], i);
const frac = { rx: 0.25, ry: 0.25, rw: 0.5, rh: 0.5 };
const imageRaw = () => raw("img00001", "![](http://img/a.png)", plx({ x: 0, y: 4000, w: 200, h: 160 }), [
  raw("box00001", "{{[[plexus-regions]]}}", plx({ type: "regions" }), [
    raw("reg00001", imageRegionString("img00001", frac, "Spot"), {}),
  ]),
]);
const boardOf = (kids) => buildBoard(raw("b1", "{{[[diagram]]:B}}", plx({ v: 2 }), kids));

function harness() {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const host = {
    renderString(node, string) { node.textContent = string; },
    renderBlock() {},
    unmount() {},
    renderPage() {},
    blockString: () => null,
    pullTree: () => [],
    pageOutline: () => ({ exists: true, blocks: [] }),
    watchPage: () => () => {},
    pageUid: () => null,
  };
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  doc.body.append(sectionsLayer, itemsLayer);
  const idle = [];
  const r = createItemRenderer({
    doc, host, session: {}, itemsLayer, sectionsLayer,
    timers: { idle(fn) { idle.push(fn); return () => {}; }, later() { return () => {}; } },
  });
  const drain = () => { let n = 0; while (idle.length && n++ < 500) idle.shift()({ timeRemaining: () => 1000, didTimeout: false }); };
  const mountAll = (board) => {
    r.setLod("detail", 1);
    r.scheduleContent({ visibleRect: { x: -9999, y: -9999, w: 40000, h: 40000 }, zoom: 1, tier: "detail" });
    drain();
  };
  return { stub, restore, doc, r, itemsLayer, sectionsLayer, drain, mountAll };
}

// Counts querySelector / querySelectorAll on every node under `root` (the shells' bodies included).
function countQueries(root) {
  let n = 0;
  const undo = [];
  const walk = (node) => {
    if (!node || node.nodeType !== 1) return;
    for (const name of ["querySelector", "querySelectorAll"]) {
      const orig = node[name];
      if (typeof orig !== "function") continue;
      node[name] = function counted(...args) { n += 1; return orig.apply(this, args); };
      undo.push(() => { node[name] = orig; });
    }
    for (const kid of node._kids || node.children || []) walk(kid);
  };
  walk(root);
  return { count: () => n, undo: () => { for (const fn of undo) fn(); } };
}

const itemOrder = (layer) => {
  const out = [];
  const walk = (node) => {
    for (const kid of node._kids || []) {
      if (kid.nodeType !== 1) continue;
      const uid = kid.getAttribute?.("data-uid");
      if (uid && kid.classList?.contains("pxd-item")) out.push(uid);
      else if (kid.classList?.contains("pxd-bucket")) walk(kid);
    }
  };
  walk(layer);
  return out;
};

// A DocumentFragment stand-in: the layer takes its children in one call, as a real fragment insert does.
function fragmentLayer(doc, layer) {
  const calls = { append: 0, insertBefore: 0, fragments: 0 };
  doc.createDocumentFragment = () => {
    const f = doc.createElement("div");
    f.__frag = true;
    return f;
  };
  const kidsOf = (node) => (node?.__frag ? [...node._kids] : [node]);
  const origAppend = layer.append.bind(layer);
  const origInsert = layer.insertBefore.bind(layer);
  layer.append = (...nodes) => {
    calls.append += 1;
    for (const node of nodes) {
      if (node?.__frag) calls.fragments += 1;
      origAppend(...kidsOf(node));
    }
  };
  layer.insertBefore = (node, ref) => {
    calls.insertBefore += 1;
    if (node?.__frag) {
      calls.fragments += 1;
      for (const kid of kidsOf(node)) origInsert(kid, ref);
      return node;
    }
    return origInsert(node, ref);
  };
  return calls;
}

test("refreshRegionLayers does no querySelector when no mounted card has a region layer", () => {
  const h = harness();
  try {
    const board = boardOf(Array.from({ length: 60 }, (_, i) => noteRaw(i)));
    h.r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
    h.mountAll(board);
    const q = countQueries(h.itemsLayer);
    h.r.setZoom(2);
    h.r.setZoom(0.75);
    h.r.setZoom(1.25);
    q.undo();
    assert.equal(q.count(), 0, "a zoom step on a board without region layers queries no card body");
  } finally { h.restore(); }
});

test("refreshRegionLayers touches only the image card and still re-places its layer", () => {
  const h = harness();
  try {
    const board = boardOf([...Array.from({ length: 40 }, (_, i) => noteRaw(i)), imageRaw()]);
    h.r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
    h.mountAll(board);
    const shell = h.r.shellOf("img00001");
    const layer = shell.querySelector(".pxd-region-hits");
    assert.ok(layer, "the image card has a region layer");
    assert.equal(layer.getAttribute("data-pxd-wait"), null);
    // The picture lands after the mount (the stub host renders none): the zoom step finds it and waits for decode.
    const img = h.doc.createElement("img");
    img.naturalWidth = 0;
    img.naturalHeight = 0;
    layer.parentElement.append(img);
    const others = Array.from({ length: 40 }, (_, i) => countQueries(h.r.shellOf(uidOf(i))));
    h.r.setZoom(2);
    assert.equal(layer.getAttribute("data-pxd-wait"), "1", "an undecoded picture keeps the layer waiting");
    img.naturalWidth = 400;
    img.naturalHeight = 300;
    h.r.setZoom(1.5);
    for (const q of others) q.undo();
    assert.equal(others.reduce((n, q) => n + q.count(), 0), 0, "note cards are not queried");
    assert.equal(layer.getAttribute("data-pxd-wait"), null, "the zoom step re-placed the layer once the picture decoded");
  } finally { h.restore(); }
});

test("a removed image card leaves the region index; the next zoom step reads nothing", () => {
  const h = harness();
  try {
    const kids = [...Array.from({ length: 10 }, (_, i) => noteRaw(i)), imageRaw()];
    const board = boardOf(kids);
    h.r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
    h.mountAll(board);
    assert.ok(h.r.shellOf("img00001")?.querySelector(".pxd-region-hits"));
    const next = boardOf(kids.slice(0, 10));
    h.r.sync({ board: next, rects: worldRects(next), dirty: null, structural: true });
    assert.equal(h.r.shellOf("img00001"), null);
    const q = countQueries(h.itemsLayer);
    h.r.setZoom(3);
    q.undo();
    assert.equal(q.count(), 0);
  } finally { h.restore(); }
});

test("fifty new cards go in as one fragment and no placed shell moves", () => {
  const h = harness();
  try {
    const first = boardOf(Array.from({ length: 30 }, (_, i) => noteRaw(i)));
    h.r.sync({ board: first, rects: worldRects(first), dirty: null, structural: true });
    const placed = Array.from({ length: 30 }, (_, i) => h.r.shellOf(uidOf(i)));
    const calls = fragmentLayer(h.doc, h.itemsLayer);
    let moved = 0;
    for (const el of placed) {
      const orig = el.remove.bind(el);
      el.remove = () => { moved += 1; orig(); };
    }
    const next = boardOf(Array.from({ length: 80 }, (_, i) => noteRaw(i)));
    h.r.sync({ board: next, rects: worldRects(next), dirty: new Set(Array.from({ length: 50 }, (_, i) => uidOf(30 + i))), structural: true });
    assert.equal(moved, 0, "the 30 placed shells stay where they are");
    assert.equal(calls.append + calls.insertBefore, 1, "one layer insert for the 50 fresh shells");
    assert.equal(calls.fragments, 1);
    assert.deepEqual(itemOrder(h.itemsLayer), next.order);
  } finally { h.restore(); }
});

test("a card added mid-board goes in before its right neighbour; a run of two is one fragment", () => {
  const h = harness();
  try {
    const kids = Array.from({ length: 20 }, (_, i) => noteRaw(i));
    const first = boardOf(kids);
    h.r.sync({ board: first, rects: worldRects(first), dirty: null, structural: true });
    const calls = fragmentLayer(h.doc, h.itemsLayer);
    const extra = (i, order) => raw(`mid${String(i).padStart(6, "0")}`, `Mid ${i}`, plx({ x: 5, y: 5, w: 200, h: 160 }), [], order);
    const withMid = [...kids.slice(0, 7), extra(1, 7), extra(2, 7), ...kids.slice(7)].map((k, i) => ({ ...k, ":block/order": i }));
    const next = boardOf(withMid);
    h.r.sync({ board: next, rects: worldRects(next), dirty: null, structural: true });
    assert.deepEqual(itemOrder(h.itemsLayer), next.order);
    assert.equal(calls.insertBefore, 1, "one insert before the right neighbour");
    assert.equal(calls.fragments, 1);
    assert.equal(calls.append, 0);
  } finally { h.restore(); }
});

test("a reorder with a new card falls back to the full placement and keeps board order", () => {
  const h = harness();
  try {
    const kids = Array.from({ length: 12 }, (_, i) => noteRaw(i));
    const first = boardOf(kids);
    h.r.sync({ board: first, rects: worldRects(first), dirty: null, structural: true });
    const swapped = [kids[3], ...kids.slice(0, 3), ...kids.slice(4), noteRaw(40)].map((k, i) => ({ ...k, ":block/order": i }));
    const next = boardOf(swapped);
    h.r.sync({ board: next, rects: worldRects(next), dirty: null, structural: true });
    assert.deepEqual(itemOrder(h.itemsLayer), next.order);
  } finally { h.restore(); }
});

test("a board reordered in place (same object) and given a new card still ends in board order", () => {
  const h = harness();
  try {
    const board = boardOf(Array.from({ length: 12 }, (_, i) => noteRaw(i)));
    h.r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
    const extra = boardOf([noteRaw(50)]);
    const uid = uidOf(50);
    board.items.set(uid, extra.items.get(uid));
    const moved = board.order.splice(2, 1)[0];
    board.order.push(moved, uid);
    h.r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
    assert.deepEqual(itemOrder(h.itemsLayer), board.order);
  } finally { h.restore(); }
});

test("a fresh shell under a held burst waits for the next full placement", () => {
  const h = harness();
  try {
    const first = boardOf(Array.from({ length: 10 }, (_, i) => noteRaw(i)));
    h.r.sync({ board: first, rects: worldRects(first), dirty: null, structural: true });
    h.r.holdShells(true);
    const second = boardOf(Array.from({ length: 11 }, (_, i) => noteRaw(i)));
    h.r.sync({ board: second, rects: worldRects(second), dirty: null, structural: true });
    h.r.holdShells(false);
    const third = boardOf(Array.from({ length: 12 }, (_, i) => noteRaw(i)));
    h.r.sync({ board: third, rects: worldRects(third), dirty: null, structural: true });
    assert.deepEqual(itemOrder(h.itemsLayer), third.order, "the burst's shell is placed too");
  } finally { h.restore(); }
});

test("a big (virtual) board attaches only the fresh shells near the view, in board order", () => {
  const h = harness();
  try {
    const kids = Array.from({ length: 420 }, (_, i) => noteRaw(i));
    const first = boardOf(kids);
    const view = { x: 0, y: 0, w: 1200, h: 900 };
    h.r.sync({ board: first, rects: worldRects(first), dirty: null, structural: true, view, attachView: view });
    const before = itemOrder(h.itemsLayer);
    assert.ok(before.length > 0 && before.length < 420, "a virtual board attaches only shells near the view");
    let moved = 0;
    for (const uid of before) {
      const el = h.r.shellOf(uid);
      const orig = el.remove.bind(el);
      el.remove = () => { moved += 1; orig(); };
    }
    const near = (i) => raw(`near${String(i).padStart(6, "0")}`, `Near ${i}`, plx({ x: 20 + i * 5, y: 20, w: 200, h: 160 }), [], 0);
    const far = (i) => raw(`far${String(i).padStart(7, "0")}`, `Far ${i}`, plx({ x: 90000 + i * 300, y: 90000, w: 200, h: 160 }), [], 0);
    const added = [...Array.from({ length: 5 }, (_, i) => near(i)), ...Array.from({ length: 5 }, (_, i) => far(i))];
    const next = boardOf([...kids, ...added].map((k, i) => ({ ...k, ":block/order": i })));
    h.r.sync({ board: next, rects: worldRects(next), dirty: null, structural: true, view, attachView: view });
    assert.equal(moved, 0, "placed shells stay");
    const after = itemOrder(h.itemsLayer);
    for (let i = 0; i < 5; i += 1) {
      assert.ok(after.includes(`near${String(i).padStart(6, "0")}`), "a fresh shell in view is attached");
      assert.ok(!after.includes(`far${String(i).padStart(7, "0")}`), "a fresh shell far away stays detached");
    }
    const rank = new Map(next.order.map((u, i) => [u, i]));
    for (let i = 1; i < after.length; i += 1) assert.ok(rank.get(after[i - 1]) < rank.get(after[i]), "attached shells keep board order");
  } finally { h.restore(); }
});

// ---------------------------------------------------------------- row scheduler

function clockSched({ costMs, budgetMs = 8, rows = 50 } = {}) {
  let t = 0;
  const idle = [];
  const slices = [];
  let current = null;
  const sched = createRowScheduler({
    idle: (fn) => { idle.push(fn); return () => { const at = idle.indexOf(fn); if (at >= 0) idle.splice(at, 1); }; },
    now: () => t,
    budgetMs,
    render: (id) => { current.push(id); t += typeof costMs === "function" ? costMs(id) : costMs; return true; },
  });
  for (let i = 0; i < rows; i += 1) sched.add(`r${i}`, { wanted: true, near: i });
  const runSlice = () => {
    current = [];
    const start = t;
    idle.shift()({ timeRemaining: () => 1000, didTimeout: false });
    slices.push({ rows: current, ms: t - start });
  };
  return { sched, idle, slices, runSlice };
}

test("fifty card bodies mount in budgeted slices, one idle callback queued at a time", () => {
  const { sched, idle, slices, runSlice } = clockSched({ costMs: 3, budgetMs: 8 });
  assert.equal(idle.length, 1, "adding fifty rows queues one slice");
  let guard = 0;
  while (idle.length && guard++ < 100) {
    runSlice();
    assert.ok(idle.length <= 1, "never more than one slice waiting");
  }
  assert.equal(sched.pending(), 0);
  assert.equal(slices.reduce((n, s) => n + s.rows.length, 0), 50);
  for (const s of slices) assert.ok(s.ms <= 8 + 3, `a slice spent ${s.ms} ms (budget 8 plus one row)`);
  assert.equal(slices.length, Math.ceil(50 / 3));
});

test("a slow body ends its slice; the next body waits for the next callback", () => {
  const { slices, idle, runSlice } = clockSched({ costMs: (id) => (id === "r1" ? 120 : 2), rows: 6 });
  runSlice();
  assert.deepEqual(slices[0].rows, ["r0", "r1"], "the slice stops after the 120 ms body");
  assert.equal(idle.length, 1);
  runSlice();
  assert.deepEqual(slices[1].rows, ["r2", "r3", "r4", "r5"]);
  assert.equal(idle.length, 0, "nothing left, nothing queued");
});

test("pending() counts wanted rows still due; a held scheduler queues nothing", () => {
  const { sched, idle, runSlice } = clockSched({ costMs: 1, rows: 10 });
  sched.want("r9", false);
  assert.equal(sched.pending(), 9);
  sched.hold(true);
  assert.equal(idle.length, 0, "hold cancels the queued slice");
  sched.add("extra", { wanted: true });
  assert.equal(idle.length, 0, "a held scheduler does not queue");
  sched.hold(false);
  assert.equal(idle.length, 1);
  runSlice();
  assert.equal(sched.pending(), 2, "eight rows in the first 8 ms slice");
  runSlice();
  assert.equal(sched.pending(), 0);
  assert.equal(idle.length, 0);
});
