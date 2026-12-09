// S1-b: a mind map is one Roam outline drawn as a tree. Model, board build, session writes, view body and keys.
import assert from "node:assert/strict";
import test from "node:test";

import {
  mindLayout, mindNeighbor, mindDropAt, readMind, writeMind, MIND_MAP_GAPS, mindOutline, mindRowMeasure,
} from "../src/model/mind-tree.js";
import { boardToSvg } from "../src/model/export.js";
import { exportCanvas } from "../src/model/json-canvas.js";
import { itemSig } from "../src/model/boardsnap.js";
import { createInteractions } from "../src/view/interactions.js";
import { normalizeItemLayout, serializeItemLayout } from "../src/model/schema.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { createMindBody, mindKeyAction, MIND_PAD } from "../src/view/mind-view.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

const tree = (uid, string, children = [], open = true) => ({ uid, string, children, open });
// Root A with B (children B1, B2) and C.
const sample = () => tree("A", "Topic", [tree("B", "Left", [tree("B1", "one"), tree("B2", "two")]), tree("C", "Right")]);

test("S1-b plexus.mind is read and written on cards only; the default map stores {}", () => {
  assert.deepEqual(readMind(true), { dir: "right", spacing: "normal", colors: "branch" });
  assert.equal(readMind(null), null);
  assert.deepEqual(writeMind({ dir: "down" }), { dir: "down" });
  assert.deepEqual(writeMind({}), {});
  assert.deepEqual(normalizeItemLayout({ mind: { dir: "down", spacing: "x" } }).mind, { dir: "down", spacing: "normal", colors: "branch" });
  assert.equal(normalizeItemLayout({ type: "text", mind: {} }).mind, undefined);
  assert.deepEqual(serializeItemLayout({ x: 1, y: 2, mind: { dir: "right" } }), { x: 1, y: 2, mind: {} });
  assert.deepEqual(serializeItemLayout({ x: 1, y: 2, mind: { dir: "down" } }).mind, { dir: "down" });
  assert.equal("mind" in serializeItemLayout({ x: 1, y: 2, mind: null }), false);
});

test("S1-b layout: children 100 from the parent's edge, sibling subtrees 24 apart, parent centred on its children", () => {
  const L = mindLayout(sample(), {});
  const A = L.nodes.get("A"), B = L.nodes.get("B"), C = L.nodes.get("C"), B1 = L.nodes.get("B1"), B2 = L.nodes.get("B2");
  assert.deepEqual([A.x, A.y], [0, 0]);
  assert.equal(B.x, A.x + A.w + MIND_MAP_GAPS.normal.h);
  assert.equal(C.x, B.x);
  assert.equal(B1.x, B.x + B.w + 100);
  // B1 and B2 are 24 apart; B sits on their middle.
  assert.equal(B2.y - (B1.y + B1.h), 24);
  assert.equal(B.y + B.h / 2, (B1.y + B2.y + B2.h) / 2);
  // B's subtree (B1+B2) and C are 24 apart, and A sits on the middle of both.
  assert.equal(C.y - (B2.y + B2.h), 24);
  assert.equal(A.y + A.h / 2, (B1.y + C.y + C.h) / 2);
  assert.deepEqual(L.links, [["A", "B"], ["B", "B1"], ["B", "B2"], ["A", "C"]]);
  // Vertical: the axes swap.
  const V = mindLayout(sample(), { dir: "down" });
  assert.equal(V.nodes.get("B").y, V.nodes.get("A").h + 100);
});

test("S1-b collapse is the block's own open state: a closed node hides its subtree and counts it", () => {
  const t = sample();
  t.children[0].open = false;
  const L = mindLayout(t, {});
  assert.equal(L.nodes.has("B1"), false);
  assert.equal(L.nodes.get("B").hidden, 2);
  assert.deepEqual(L.links, [["A", "B"], ["A", "C"]]);
});

test("S1-b arrows travel the tree and a drop lands as a child, before or after, never inside its own subtree", () => {
  const L = mindLayout(sample(), {});
  assert.equal(mindNeighbor(L, "A", "ArrowRight"), "B");
  assert.equal(mindNeighbor(L, "B", "ArrowDown"), "C");
  assert.equal(mindNeighbor(L, "B1", "ArrowLeft"), "B");
  assert.equal(mindNeighbor(L, "C", "ArrowDown"), null);
  const C = L.nodes.get("C");
  assert.deepEqual(mindDropAt(L, "B1", { x: C.x + 5, y: C.y + C.h / 2 }), { mode: "child", target: "C", parent: "C", order: "last" });
  assert.equal(mindDropAt(L, "B", { x: L.nodes.get("B2").x + 2, y: L.nodes.get("B2").y + 2 }), null);
  const B2 = L.nodes.get("B2");
  assert.deepEqual(mindDropAt(L, "C", { x: B2.x + 4, y: B2.y + 1 }), { mode: "before", target: "B2", parent: "B", order: 1 });
});

test("S1-b copy branch as outline: indented Roam text of the node and its whole subtree, closed parts included", () => {
  const t = sample();
  t.children[0].open = false;
  assert.equal(mindOutline(t, "B"), "- Left\n    - one\n    - two");
  assert.equal(mindOutline(t, "A").split("\n").length, 5);
});

const seedMind = (fake, extra = {}, { k1Open = true } = {}) => fake.seedBoard({
  uid: "brd", string: "{{[[diagram]]:B}}", props: { plexus: { v: 2 } },
  children: [{
    uid: "mm", string: "Topic", props: { plexus: { x: 100, y: 200, mind: {}, ...extra } },
    children: [
      { uid: "k1", string: "First", open: k1Open, children: [{ uid: "k11", string: "deep", children: [] }] },
      { uid: "k2", string: "Second", children: [] },
    ],
  }, { uid: "nn", string: "Plain note", props: { plexus: { x: 600, y: 0, w: 240, h: 120 } }, children: [{ uid: "nk", string: "kid", children: [] }] }],
});

function openSession(extra, opts) {
  resetSessions();
  const stub = createDomStub();
  const restore = stub.install();
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.trackUndo = true;
  seedMind(fake, extra, opts);
  const host = createHost({ api: fake.api, storage: stub.localStorage, graph: "g" });
  const session = acquireSession("brd", { host, raf: (fn) => fn(), linkDelay: 0, settings: { "graph-links": "off" } });
  return { fake, session, restore };
}
const kidsOf = (fake, uid) => fake.block(uid).children.slice();
const undos = (fake) => fake.calls.filter((c) => c[0] === "undo").length;

test("S1-b a mind card is drawn as its tree: the root stays on its stored point and the frame wraps the tree", () => {
  const { session, restore } = openSession();
  try {
    const board = session.board;
    const item = board.items.get("mm");
    assert.ok(item.mind && item.mindLayout, "a mind card has a layout");
    const L = item.mindLayout;
    const root = L.nodes.get("mm");
    // The frame starts MIND_PAD before the tree's bounds; the root's top-left is the stored x/y.
    assert.equal(item.x + MIND_PAD - L.bounds.x + root.x, 100);
    assert.equal(item.y + MIND_PAD - L.bounds.y + root.y, 200);
    assert.equal(item.w, L.bounds.w + MIND_PAD * 2);
    assert.equal(item.h, L.bounds.h + MIND_PAD * 2);
    assert.deepEqual(L.order, ["mm", "k1", "k11", "k2"]);
    const r = worldRects(board).get("mm");
    assert.deepEqual([r.w, r.h], [item.w, item.h]);
    assert.equal(board.items.get("nn").mind, undefined, "a plain card is not a map");
  } finally { restore(); }
});

test("S1-b moving a mind card stores the root's point, never the frame's, and never a size", async () => {
  const { fake, session, restore } = openSession();
  try {
    await session.commitMove(["mm"], 30, -10);
    await fake.flush();
    const p = fake.block("mm").props.plexus;
    assert.deepEqual([p.x, p.y, p.w, p.h], [130, 190, undefined, undefined]);
    assert.deepEqual(p.mind, {});
  } finally { restore(); }
});

test("S1-b Tab adds a child (opening a closed parent), Enter a sibling below, Shift+Enter one above: each one undo step", async () => {
  const { fake, session, restore } = openSession({}, { k1Open: false });
  try {
    const c = await session.addMindChild("k1");
    await fake.flush();
    assert.deepEqual(kidsOf(fake, "k1"), ["k11", c]);
    assert.equal(fake.block("k1").open, true);
    const below = await session.addMindSibling("k1");
    await fake.flush();
    assert.deepEqual(kidsOf(fake, "mm"), ["k1", below, "k2"]);
    const above = await session.addMindSibling("k1", { above: true });
    await fake.flush();
    assert.deepEqual(kidsOf(fake, "mm"), [above, "k1", below, "k2"]);
    const before = undos(fake);
    await session.undo();
    await fake.flush();
    assert.deepEqual(kidsOf(fake, "mm"), ["k1", below, "k2"]);
    assert.equal(undos(fake) - before, 1);
    // The root never gets a sibling.
    assert.equal(await session.addMindSibling("mm"), null);
  } finally { restore(); }
});

test("S1-b reorder and re-parent: down, up, into another node, and to a later place under the same parent", async () => {
  const { fake, session, restore } = openSession();
  try {
    await session.reorderMindNode("k1", 1);
    await fake.flush();
    assert.deepEqual(kidsOf(fake, "mm"), ["k2", "k1"]);
    await session.reorderMindNode("k1", -1);
    await fake.flush();
    assert.deepEqual(kidsOf(fake, "mm"), ["k1", "k2"]);
    await session.moveMindNode("k11", "k2", "last");
    await fake.flush();
    assert.deepEqual(kidsOf(fake, "k2"), ["k11"]);
    assert.deepEqual(kidsOf(fake, "k1"), []);
    // A drop after k2 (index 2 counted with k1 still in place) ends with k1 last.
    await session.moveMindNode("k1", "mm", 2);
    await fake.flush();
    assert.deepEqual(kidsOf(fake, "mm"), ["k2", "k1"]);
    // Never into its own subtree, never the root.
    assert.equal(await session.moveMindNode("k2", "k11", "last"), false);
    assert.equal(await session.moveMindNode("mm", "k2", "last"), false);
  } finally { restore(); }
});

test("S1-b delete removes a node with its subtree in one step; the root is not deleted this way", async () => {
  const { fake, session, restore } = openSession();
  try {
    await session.deleteMindNode("k1");
    await fake.flush();
    assert.equal(fake.block("k1"), null);
    assert.equal(fake.block("k11"), null);
    assert.deepEqual(kidsOf(fake, "mm"), ["k2"]);
    assert.equal(await session.deleteMindNode("mm"), false);
  } finally { restore(); }
});

test("S1-b Show as mind map and Show as card are one props write each; rotate flips the direction on the root", async () => {
  const { fake, session, restore } = openSession();
  try {
    await session.toggleMindMap("nn");
    await fake.flush();
    assert.deepEqual(fake.block("nn").props.plexus.mind, {});
    assert.equal(session.board.items.get("nn").mind?.dir, "right");
    assert.equal(fake.block("nn").string, "Plain note");
    await session.setMind("nn", { dir: "down" });
    await fake.flush();
    assert.deepEqual(fake.block("nn").props.plexus.mind, { dir: "down" });
    await session.toggleMindMap("nn");
    await fake.flush();
    const p = fake.block("nn").props.plexus;
    assert.equal(p.mind, undefined);
    assert.equal(session.board.items.get("nn").mind, undefined);
    assert.deepEqual(kidsOf(fake, "nn"), ["nk"], "the outline is untouched");
  } finally { restore(); }
});

test("S1-b createMindMapAt centres a new root on the point in one write", async () => {
  const { fake, session, restore } = openSession();
  try {
    const size = session.mindMapPlaceSize();
    const id = await session.createMindMapAt({ point: { x: 1000, y: 500 } });
    await fake.flush();
    const p = fake.block(id).props.plexus;
    assert.deepEqual(p.mind, {});
    assert.equal(p.x, 1000 - size.w / 2);
    assert.equal(p.y, 500 - size.h / 2);
    assert.equal(p.w, undefined);
  } finally { restore(); }
});

test("S1-b mind body: one SVG for the links, a node per block, a count bubble on a closed node; repaint reuses nodes", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const body = stub.document.createElement("div");
    const view = createMindBody({ doc: stub.document, body });
    const t = sample();
    const L = mindLayout(t, {});
    view.paint(L, { dx: L.bounds.x - MIND_PAD, dy: L.bounds.y - MIND_PAD });
    assert.equal(body.querySelectorAll("svg").length, 1);
    assert.equal(body.querySelectorAll(".pxd-mind__node").length, 5);
    assert.equal(body.querySelectorAll(".pxd-mind__link").length, 4);
    const b = view.nodeEl("B");
    t.children[0].open = false;
    view.paint(mindLayout(t, {}), {});
    assert.equal(view.nodeEl("B"), b, "the same element");
    assert.equal(body.querySelectorAll(".pxd-mind__node").length, 3);
    const bubble = body.querySelectorAll(".pxd-mind__count")[0];
    assert.equal(bubble.getAttribute("data-mind-open"), "B");
    assert.equal(bubble.textContent, "2");
    view.select("C");
    assert.ok(view.nodeEl("C").className.includes("pxd-mind__node--selected"));
    view.dispose();
    assert.equal(body.children.length, 0);
  } finally { restore(); }
});

const key = (k, mods = {}) => ({ key: k, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...mods });

test("S1-b keys on a selected node: Tab child, Shift+Tab parent, Enter below, Shift+Enter above, F2 or a letter edits", () => {
  const on = { editing: false, root: false };
  assert.deepEqual(mindKeyAction(key("Tab"), on), { action: "child" });
  assert.deepEqual(mindKeyAction(key("Tab", { shiftKey: true }), on), { action: "parent" });
  assert.deepEqual(mindKeyAction(key("Enter"), on), { action: "sibling" });
  assert.deepEqual(mindKeyAction(key("Enter", { shiftKey: true }), on), { action: "sibling", above: true });
  assert.deepEqual(mindKeyAction(key("F2"), on), { action: "edit" });
  assert.deepEqual(mindKeyAction(key("x"), on), { action: "edit", text: "x" });
  assert.deepEqual(mindKeyAction(key("Delete"), on), { action: "delete" });
  assert.deepEqual(mindKeyAction(key("ArrowDown"), on), { action: "move", key: "ArrowDown" });
  assert.deepEqual(mindKeyAction(key("ArrowDown", { metaKey: true }), on), { action: "reorder", step: 1 });
  assert.deepEqual(mindKeyAction(key("ArrowUp", { ctrlKey: true }), on), { action: "reorder", step: -1 });
  assert.deepEqual(mindKeyAction(key("Escape"), on), { action: "deselect" });
  // The root: Enter edits it (it has no siblings) and it cannot be deleted from here.
  assert.deepEqual(mindKeyAction(key("Enter"), { editing: false, root: true }), { action: "edit" });
  assert.equal(mindKeyAction(key("Delete"), { editing: false, root: true }), null);
  // Board chords stay the board's.
  assert.equal(mindKeyAction(key("z", { metaKey: true }), on), null);
  assert.equal(mindKeyAction(key("c", { metaKey: true }), on), null);
});

test("S1-b keys while a node is edited: Enter and Tab end the edit and add; Escape ends it; the rest is Roam's", () => {
  const ed = { editing: true, root: false };
  assert.deepEqual(mindKeyAction(key("Enter"), ed), { action: "sibling", commit: true });
  assert.deepEqual(mindKeyAction(key("Tab"), ed), { action: "child", commit: true });
  assert.deepEqual(mindKeyAction(key("Escape"), ed), { action: "end" });
  assert.equal(mindKeyAction(key("Enter", { shiftKey: true }), ed), null);
  assert.equal(mindKeyAction(key("a"), ed), null);
  assert.equal(mindKeyAction(key("Backspace"), ed), null);
  // An open autocomplete keeps Enter, Tab and Escape.
  assert.equal(mindKeyAction(key("Enter"), { ...ed, autocomplete: true }), null);
  assert.equal(mindKeyAction(key("Escape"), { ...ed, autocomplete: true }), null);
  // The root has no siblings: Enter just ends the edit.
  assert.deepEqual(mindKeyAction(key("Enter"), { editing: true, root: true }), { action: "end" });
});

test("S1-b exports: SVG draws the tree's links and every node's text; JSON Canvas gets a node per block and tree edges", () => {
  const { session, restore } = openSession();
  try {
    const board = session.board;
    const rects = worldRects(board);
    const svg = boardToSvg(board, rects, { padding: 10 });
    for (const text of ["Topic", "First", "deep", "Second"]) assert.ok(svg.includes(text), `svg has ${text}`);
    // Three links (mm-k1, k1-k11, mm-k2) are curved paths.
    const links = svg.match(/<path d="M[^"]*C[^"]*" fill="none" stroke="[^"]*" stroke-width="(2\.5|1\.5)" stroke-linecap="round"\/>/g) || [];
    assert.equal(links.length, 3, "three curved link paths");
    const { canvas } = exportCanvas(board, rects);
    const ids = canvas.nodes.map((n) => n.id);
    for (const id of ["mm", "k1", "k11", "k2"]) assert.ok(ids.includes(id), `canvas node ${id}`);
    const tree = canvas.edges.filter((e) => e.toEnd === "none").map((e) => e.id).sort();
    assert.deepEqual(tree, ["k1-k11", "mm-k1", "mm-k2"]);
    const root = canvas.nodes.find((n) => n.id === "mm");
    // The root node sits on the stored root point (100, 200).
    assert.deepEqual([root.x, root.y], [100, 200]);
  } finally { restore(); }
});

test("S1-b the snapshot sig follows the tree, and a node row measures where the node is drawn", () => {
  const { session, restore } = openSession();
  try {
    const item = session.board.items.get("mm");
    const a = itemSig(item);
    assert.equal(itemSig({ ...item }), a);
    assert.notEqual(itemSig({ ...item, mindKey: item.mindKey + "x" }), a, "a changed tree changes the face sig");
    const L = item.mindLayout;
    const k2 = L.nodes.get("k2");
    const m = mindRowMeasure(item, "k2");
    assert.deepEqual([m.rowLeft, m.rowTop, m.rowHeight], [k2.x - item.mindDx, k2.y - item.mindDy, k2.h]);
    assert.equal(m.bodyBottom, item.h);
    assert.equal(mindRowMeasure(item, "nope"), null);
  } finally { restore(); }
});

// Host ruling 5: on a selected map, Tab adds a child under the picked node with no edit first, and Shift+Tab picks the
// node's parent. Wired through the real board view's window-capture keys.
test("S1-b board keys: Tab on a picked node adds its child without editing first; Shift+Tab picks the parent", async () => {
  const { mountBoardView } = await import("../src/view/board-view.js");
  const { resetSharedBgBudget } = await import("../src/bg-budget.js");
  const stub = createDomStub();
  const restoreDom = stub.install();
  const realNow = globalThis.performance.now;
  globalThis.performance.now = () => 1_000_000;
  resetSharedBgBudget();
  const item = (uid, string, plexus, order, kids = []) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": plexus ? { ":plexus": plexus } : {}, ":block/open": true, ":block/children": kids });
  const board = buildBoard({
    ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Test}}", ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [item("mapRoot01", "Topic", { ":x": 0, ":y": 0, ":mind": {} }, 0, [item("kidAAAA01", "First", null, 0), item("kidBBBB02", "Second", null, 1)])],
  });
  assert.ok(board.items.get("mapRoot01").mind, "the card is a map");
  const calls = [];
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), busy: false,
    on() { return () => {}; }, release() {}, setLinkMode() {},
    addMindChild(uid) { calls.push(["child", uid]); return Promise.resolve(null); },
    addMindSibling(uid) { calls.push(["sibling", uid]); return Promise.resolve(null); },
  };
  for (const name of ["commitMove", "commitRects", "deleteItems", "setString", "undo", "redo"]) session[name] = (...a) => { calls.push([name, ...a]); return Promise.resolve(null); };
  const host = {
    graph: "g", renderString(el, s) { el.textContent = s; }, renderBlock() {}, renderPage() {}, unmount() {},
    pagePreview: () => ({ uid: "pg", exists: true, blocks: [] }), pullTree: () => [], blockString: () => null, pageUid: () => null, invalidateUndo() {},
  };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "1.0.0", autofocus: false, fullscreen: true });
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const press = async (key, opts = {}) => { stub.dispatch(stub.window, "keydown", { key, ...opts }); stub.dispatch(stub.window, "keyup", { key, ...opts }); await tick(); stub.flushFrames(); };
  const picked = () => view.root.querySelector(".pxd-mind__node--selected")?.getAttribute("data-mind-node") || "";
  try {
    stub.flushFrames(); await tick(); stub.flushIdle(); stub.flushFrames();
    view.controller.select(["mapRoot01"]);
    await press("Tab");
    assert.deepEqual(calls, [["child", "mapRoot01"]], "Tab on the selected map adds a first child under the root");
    assert.equal(view.root.querySelector(".pxd-item--editing"), null, "no edit was opened first");
    const kidEl = view.root.querySelector('[data-mind-node="kidAAAA01"]');
    assert.ok(kidEl, "the map draws its nodes");
    stub.dispatch(kidEl, "pointerdown", { button: 0, clientX: 5, clientY: 5, pointerId: 1 });
    stub.dispatch(stub.document, "pointerup", { button: 0, clientX: 5, clientY: 5, pointerId: 1 });
    await tick(); stub.flushFrames();
    assert.equal(picked(), "kidAAAA01", "a press picks the node");
    await press("ArrowDown");
    assert.equal(picked(), "kidBBBB02", "the arrow travels to the next sibling");
    await press("ArrowUp");
    assert.equal(picked(), "kidAAAA01");
    await press("Tab");
    assert.deepEqual(calls.at(-1), ["child", "kidAAAA01"], "Tab adds under the picked node");
    await press("Tab", { shiftKey: true });
    assert.equal(picked(), "mapRoot01", "Shift+Tab picks the parent");
    assert.equal(calls.filter((c) => c[0] !== "child").length, 0, "nothing else was written");
  } finally {
    view.dispose(); globalThis.performance.now = realNow; resetSharedBgBudget(); restoreDom();
  }
});

test("S1-b Mind map tool: a ghost follows the pointer; a click places the root on the point, edits it, then Select", async () => {
  const board = buildBoard({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:T}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [] });
  const rects = worldRects(board);
  const calls = [];
  const actions = new Proxy({
    board: () => board, rects: () => rects, viewport: () => ({ x: 0, y: 0, zoom: 1 }), size: () => ({ width: 800, height: 600 }),
    placeSize: (tool) => (tool === "mindmap" ? { w: 180, h: 48 } : null),
    createMindMapAt: (p) => { calls.push(["createMindMapAt", p]); return Promise.resolve("map1"); },
  }, { get: (o, k) => (k in o ? o[k] : (...a) => { calls.push([k, ...a]); }) });
  const ctl = createInteractions({ actions, settings: { get: () => undefined } });
  const ev = (type, p) => ({ type, button: 0, pointerId: 1, isPrimary: true, screen: { x: p.x, y: p.y }, world: { x: p.x, y: p.y }, client: { x: p.x, y: p.y }, target: { kind: "board" } });
  ctl.setTool("mindmap");
  assert.equal(ctl.getTool(), "mindmap");
  ctl.handle(ev("pointerdown", { x: 300, y: 200 }));
  ctl.handle(ev("pointerup", { x: 300, y: 200 }));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls.filter((c) => c[0] === "createMindMapAt").map((c) => c[1]), [{ point: { x: 300, y: 200 } }]);
  assert.ok(calls.some((c) => c[0] === "enterEdit" && c[1] === "map1"), "the new root is edited at once");
  assert.equal(ctl.getTool(), "select", "the tool goes back to Select");
  assert.ok(calls.some((c) => c[0] === "showPlacementGhost" && c[1] === null), "the ghost goes away on the press");
});
