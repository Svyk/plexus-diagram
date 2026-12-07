// Fix round BC, must-fix 1 and 2: a Plexus floating surface (the board chooser, the board finder, the Parse PDF dialog)
// owns every key while focus is inside it, on a button or a row as much as in a field. A full-screen board mounted
// before it opened (so its window capture handler runs first) and the Atlas stand down: Arrow, Backspace, Delete,
// Enter and Escape change nothing on the board.
import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { mountBoardView } from "../src/view/board-view.js";
import { openBoardChooser } from "../src/view/board-chooser.js";
import { createBoardFinder } from "../src/view/board-finder.js";
import { openAskAI } from "../src/view/ask-ai.js";
import { createConvertDialog } from "../src/view/convert-dialog.js";
import { FLOAT_SELECTOR, inFloat, markFloat } from "../src/view/float-surface.js";
import { isTextEntryTarget } from "../src/view/cards.js";
import { resetSharedBgBudget } from "../src/bg-budget.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function pulled() {
  const item = (uid, string, plexus, order) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": { ":plexus": plexus }, ":block/children": [] });
  return {
    ":block/uid": "board0001",
    ":block/string": "{{[[diagram]]:Test}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      item("cardAAAA1", "Alpha", { ":x": 0, ":y": 0, ":w": 200, ":h": 100 }, 0),
      item("cardBBBB2", "Beta", { ":x": 300, ":y": 0, ":w": 200, ":h": 100 }, 1),
    ],
  };
}

function mountFullscreen() {
  const stub = createDomStub();
  const restoreDom = stub.install();
  const realNow = globalThis.performance.now;
  globalThis.performance.now = () => 1_000_000;
  resetSharedBgBudget();
  stub.localStorage.setItem("plexus-diagram:vp:Svy:board0001", JSON.stringify({ x: 0, y: 0, zoom: 1 }));
  const board = buildBoard(pulled());
  const mutations = [];
  const rec = (name) => (...args) => { mutations.push([name, ...args]); return Promise.resolve(`${name}-uid`); };
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), busy: false, mutations,
    on() { return () => {}; }, release() {}, setLinkMode() {},
  };
  for (const name of ["commitMove", "commitRects", "createCard", "createText", "createSection", "deleteItems", "deleteEdges", "setColor",
    "setCollapsed", "setString", "growToFit", "addEdge", "updateEdge", "undo", "redo", "setCollapsedMany", "setPinned", "duplicateItems"]) session[name] = rec(name);
  let undoDropped = 0;
  const host = {
    graph: "Svy",
    renderString(el, string) { el.textContent = string; },
    renderBlock() {}, renderPage() {}, unmount() {},
    pagePreview: () => ({ uid: "pg", exists: true, blocks: [] }),
    pullTree: () => [], blockString: () => null, pageUid: () => null,
    invalidateUndo: () => { undoDropped += 1; },
  };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "1.2.0", autofocus: false, fullscreen: true });
  const flush = async () => { stub.flushFrames(); await tick(); stub.flushIdle(); stub.flushFrames(); };
  const restore = () => { view.dispose(); globalThis.performance.now = realNow; resetSharedBgBudget(); restoreDom(); };
  return { stub, view, root: view.root, mutations, flush, restore, undoDropped: () => undoDropped };
}

const KEYS = ["ArrowDown", "ArrowRight", "Backspace", "Delete", "Enter", "Escape"];

// Presses every key with focus on `target` (a non-input element inside the surface) and asserts the board is as it was.
async function pressAll(f, target, label) {
  for (const key of KEYS) {
    target.focus?.();
    if (!target.isConnected) break; // the surface's own Escape or Enter closed it
    f.stub.dispatch(f.stub.window, "keydown", { key });
    f.stub.dispatch(f.stub.window, "keyup", { key });
    await tick();
    f.stub.flushFrames();
    assert.deepEqual(f.mutations, [], `${label}: ${key} wrote nothing on the board`);
    assert.deepEqual(f.view.state().selection, ["cardAAAA1"], `${label}: ${key} left the selection`);
    assert.ok(f.root.classList.contains("pxd-root--fullscreen"), `${label}: ${key} kept the board full screen`);
    assert.equal(f.root.querySelector(".pxd-item--editing"), null, `${label}: ${key} started no card edit`);
  }
}

test("float surface: the marker matches the surface and anything inside it", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const box = stub.document.createElement("div");
    const btn = stub.document.createElement("button");
    box.append(btn);
    stub.document.body.append(box);
    assert.equal(inFloat(btn), false);
    markFloat(box, { modal: true });
    assert.equal(box.getAttribute("aria-modal"), "true");
    assert.ok(box.matches?.(FLOAT_SELECTOR) ?? true);
    assert.equal(inFloat(null, btn), true);
    assert.equal(inFloat(box), true);
    const plain = stub.document.createElement("div");
    markFloat(plain);
    assert.equal(plain.getAttribute("aria-modal"), null, "not modal unless asked");
  } finally { restore(); }
});

test("board chooser over a full-screen board: keys on the chooser change nothing on the board (must-fix 1)", async () => {
  const f = mountFullscreen();
  try {
    await f.flush();
    f.view.controller.select(["cardAAAA1"]);
    const rows = [{ boardUid: "b1", title: "One" }, { boardUid: "b2", title: "Two" }, { boardUid: "b3", title: "Three" }];
    let picked = null;
    // The chooser opens over the board, so the board's window capture handler runs before the chooser's.
    let chooser = openBoardChooser({ doc: f.stub.document, rows, onPick: (row) => { picked = row.boardUid; } });
    assert.equal(chooser.element.getAttribute("aria-modal"), "true", "the chooser is modal");
    assert.equal(f.stub.document.activeElement, chooser.element);
    await pressAll(f, chooser.element, "chooser");
    // Its own keys still work: Arrow moved the highlight, Enter picked, so one of them closed it.
    assert.ok(picked || !chooser.element.isConnected);
    // Again with focus on a row button (a click leaves focus there).
    chooser = openBoardChooser({ doc: f.stub.document, rows, onPick: () => {} });
    const row = chooser.element.querySelector(".pxd-boardpick__row");
    await pressAll(f, row, "chooser row");
    chooser.close();
  } finally { f.restore(); }
});

test("board finder over a full-screen board: keys on a button in the finder change nothing on the board (must-fix 2)", async () => {
  const f = mountFullscreen();
  try {
    await f.flush();
    f.view.controller.select(["cardAAAA1"]);
    const entries = [{ uid: "b1", string: "{{[[diagram]]: One}}", pageTitle: "P", page: "pg1" }];
    const finder = createBoardFinder({
      doc: f.stub.document, win: f.stub.window,
      index: { version: () => 1, entries: () => entries, get: (uid) => entries.find((e) => e.uid === uid) || null },
      getRecent: () => ["b1"],
    });
    const anchor = f.stub.document.createElement("div");
    f.stub.document.body.append(anchor);
    finder.show({ node: anchor });
    const map = finder.root().querySelector(".pxd-finder__map");
    assert.ok(map, "the Open map button");
    assert.equal(isTextEntryTarget(map), false, "a button is not a text field: the old gate let the board take its keys");
    map.focus();
    assert.equal(f.stub.document.activeElement, map);
    await pressAll(f, map, "finder button");
    // Typing in the finder's search is not a Roam edit: the board's grouped undo stays.
    finder.show({ node: anchor });
    const input = finder.root().querySelector(".pxd-finder__search");
    input.focus();
    input.value = "on";
    f.stub.dispatch(input, "input");
    assert.equal(f.undoDropped(), 0, "finder typing keeps the board's undo (should-fix 8)");
    finder.destroy();
  } finally { f.restore(); }
});

test("a focused button in any marked surface leaves the board alone; without the marker the board still owns it", async () => {
  const f = mountFullscreen();
  try {
    await f.flush();
    f.view.controller.select(["cardAAAA1"]);
    const box = f.stub.document.createElement("div");
    const btn = f.stub.document.createElement("button");
    box.append(btn);
    f.stub.document.body.append(box);
    markFloat(box);
    await pressAll(f, btn, "Parse PDF style dialog");
    box.removeAttribute("data-pxd-float");
    btn.focus();
    f.stub.dispatch(f.stub.window, "keydown", { key: "Delete" });
    await tick();
    assert.deepEqual(f.mutations[0]?.slice(0, 2), ["deleteItems", ["cardAAAA1"]], "control: an unmarked button over a full-screen board is the board's");
  } finally { f.restore(); }
});

// Fix R3 must-fix 6: the surfaces Carbon found unmarked, a modal one mounted inside the board root, the Escape ladder
// below the E4 label and N5 crumb guards, and the keyup side.
test("Fix R3: the Ask AI window and a modal Convert dialog inside the root own their keys over a full-screen board", async () => {
  const f = mountFullscreen();
  try {
    await f.flush();
    f.view.controller.select(["cardAAAA1"]);
    const listeners = new Map();
    const w = {
      LiveAI_API: undefined,
      AbortController,
      addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type) || []), fn]); },
      removeEventListener(type, fn) { listeners.set(type, (listeners.get(type) || []).filter((x) => x !== fn)); },
    };
    const doc = { schema: "pxd-parse/1", pages: [{ n: 1 }], order: ["p"], blocks: { p: { id: "p", type: "para", page: 1, text: "x" } } };
    const ask = openAskAI({ doc, blockId: "p", document: f.stub.document, window: w });
    const askBtn = f.stub.document.createElement("button");
    ask.el.append(askBtn);
    await pressAll(f, askBtn, "Ask AI");
    ask.close?.();
    askBtn.remove();
    const convert = createConvertDialog({ doc: f.stub.document, mount: f.root });
    const btn = convert.root.querySelector(".pxd-atlas-convert__btn");
    await pressAll(f, btn, "Convert inside the root");
    convert.close?.();
  } finally { f.restore(); }
});

test("Fix R3: a Space held on the board and released in a floating surface still ends the hand pan", async () => {
  const f = mountFullscreen();
  try {
    await f.flush();
    f.stub.dispatch(f.stub.window, "keydown", { key: " ", code: "Space" });
    assert.equal(f.root.hasAttribute("data-pxd-space"), true, "Space down on the board holds the hand");
    const box = markFloat(f.stub.document.createElement("div"));
    const btn = f.stub.document.createElement("button");
    box.append(btn);
    f.stub.document.body.append(box);
    btn.focus();
    f.stub.dispatch(btn, "keyup", { key: " ", code: "Space" });
    assert.equal(f.root.hasAttribute("data-pxd-space"), false, "the release ends it");
  } finally { f.restore(); }
});
