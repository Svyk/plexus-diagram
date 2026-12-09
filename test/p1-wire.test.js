// Round 6 P1: the Mind map tool's key and dock button, a dock that always fits its tools, a placement ghost for every
// create tool, and the two-level dot grid.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { resetSharedBgBudget } from "../src/bg-budget.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createChrome } from "../src/view/chrome.js";
import { SHORTCUTS, findShortcut } from "../src/view/shortcuts.js";
import { tipEntry } from "../src/view/tooltip-text.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const timers = { later: () => () => {}, frame(fn) { fn(); return () => {}; } };
const has = (node, cls) => String(node?.className || "").split(/\s+/).includes(cls);

function chromeAt(on = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const chrome = createChrome({ doc: stub.document, root, version: "1.0.0", settings: { get: () => undefined }, timers, on });
  return { stub, root, chrome, close: () => { chrome.dispose(); restore(); } };
}

// A mounted board view on a fake session: enough for the window-capture key path.
async function boardView(children = [], { session: extra = {} } = {}) {
  const stub = createDomStub();
  const restoreDom = stub.install();
  const realNow = globalThis.performance.now;
  globalThis.performance.now = () => 1_000_000;
  resetSharedBgBudget();
  const board = buildBoard({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Test}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": children });
  const calls = [];
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), busy: false,
    on() { return () => {}; }, release() {}, setLinkMode() {}, ...extra,
  };
  for (const name of ["commitMove", "commitRects", "deleteItems", "setString", "undo", "redo"]) session[name] ||= (...a) => { calls.push([name, ...a]); return Promise.resolve(null); };
  const host = {
    graph: "g", renderString(el, s) { el.textContent = s; }, renderBlock() {}, renderPage() {}, unmount() {},
    pagePreview: () => ({ uid: "pg", exists: true, blocks: [] }), pullTree: () => [], blockString: () => null, pageUid: () => null, invalidateUndo() {},
  };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "1.0.0", autofocus: false, fullscreen: true });
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const settle = async () => { stub.flushFrames(); await tick(); stub.flushIdle(); stub.flushFrames(); };
  await settle();
  const press = async (key, opts = {}, target = stub.window) => { stub.dispatch(target, "keydown", { key, ...opts }); stub.dispatch(target, "keyup", { key, ...opts }); await tick(); stub.flushFrames(); };
  const close = () => { view.dispose(); globalThis.performance.now = realNow; resetSharedBgBudget(); restoreDom(); };
  return { stub, view, session, board, calls, press, settle, close };
}

// ------------------------------------------------------------------ P1-a Mind map key and dock button

test("P1-a: O is the Mind map tool's shortcut row, after Shape, and its tooltip shows the key", async () => {
  const at = SHORTCUTS.findIndex((row) => row.tool === "mindmap");
  assert.ok(at > 0, "there is a row");
  assert.equal(SHORTCUTS[at - 1].tool, "shape");
  assert.equal(SHORTCUTS[at].keys, "O");
  assert.equal(findShortcut({ key: "o" })?.tool, "mindmap");
  assert.notEqual(findShortcut({ key: "o", meta: true })?.tool, "mindmap", "Cmd+O stays Roam's");
  assert.deepEqual(SHORTCUTS.filter((row) => row.events.some((ev) => ev.key === "o" && !ev.meta && !ev.ctrl && !ev.alt && !ev.shift)).map((row) => row.label), ["Mind map"], "nothing else takes a plain o");
  assert.equal(tipEntry("tool.mindmap").key, "O");
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  assert.match(readme, /\| Tools \| R \| Shape \|\n\| Tools \| O \| Mind map \|/);
});

test("P1-a: the dock has a Mind map button right after Shape; a click arms it and a double-click locks it", () => {
  const calls = [];
  const f = chromeAt({ setTool: (id, lock) => calls.push([id, lock]) });
  try {
    const buttons = f.root.querySelectorAll(".pxd-dock__btn");
    const ids = buttons.map((b) => b.dataset.tool);
    assert.equal(ids[ids.indexOf("shape") + 1], "mindmap");
    const btn = buttons[ids.indexOf("mindmap")];
    assert.equal(btn.getAttribute("aria-label"), "Mind map");
    assert.ok(btn.querySelector(".bp3-icon-diagram-tree"), "it has its own icon");
    assert.equal(btn.getAttribute("data-tip"), "tool.mindmap");
    btn.click();
    f.stub.dispatch(btn, "dblclick", {});
    assert.deepEqual(calls, [["mindmap", false], ["mindmap", true]]);
    f.chrome.toolbar.setTool("mindmap", false);
    assert.equal(has(btn, "pxd-dock__btn--on"), true);
  } finally { f.close(); }
});

test("P1-a: O arms the tool on the board, and does nothing while a text field or a mind map node is being edited", async () => {
  const f = await boardView();
  try {
    await f.press("o");
    assert.equal(f.view.controller.getTool(), "mindmap");
    f.view.controller.setTool("select");
    const field = f.stub.document.createElement("textarea");
    f.view.root.append(field);
    field.focus();
    await f.press("o", {}, field);
    assert.equal(f.view.controller.getTool(), "select", "a text field keeps its o");
  } finally { f.close(); }
  const item = (uid, string, plexus, order, kids = []) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": plexus ? { ":plexus": plexus } : {}, ":block/open": true, ":block/children": kids });
  const map = await boardView([item("mapRoot01", "Topic", { ":x": 0, ":y": 0, ":mind": {} }, 0, [item("kidAAAA01", "First", null, 0)])]);
  try {
    const kid = map.view.root.querySelector('[data-mind-node="kidAAAA01"]');
    map.stub.dispatch(kid, "pointerdown", { button: 0, clientX: 5, clientY: 5, pointerId: 1 });
    map.stub.dispatch(map.stub.document, "pointerup", { button: 0, clientX: 5, clientY: 5, pointerId: 1 });
    await map.settle();
    await map.press("o");
    assert.equal(map.view.controller.getTool(), "select", "a printable key on a picked node edits the node, not the tool");
  } finally { map.close(); }
});
