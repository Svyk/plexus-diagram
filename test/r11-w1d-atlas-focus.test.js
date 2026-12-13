// R11 W1-D (Round 10 Polish): Map Esc focus fallback after Shift-opening a tile into the right sidebar
// causes the opener button and/or its board root behind to re-render and disconnect.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createAtlasView } from "../src/view/atlas-view.js";

const MINI = {
  count: 1, aspect: 5 / 3, empty: false, bounds: { x: 0, y: 0, w: 100, h: 60 },
  rects: [{ x: 0.1, y: 0.2, w: 0.25, h: 0.25, type: "card", kind: "block", color: null, title: "Card" }],
  edges: [],
};

const entry = (uid, extra = {}) => ({
  uid, title: `Board ${uid}`, kind: "plexus", pageUid: "pg", pageTitle: "Garden",
  orderPath: [0], mini: MINI, miniState: "full", cards: 2, boards: 0, parent: null, ...extra,
});

function setup({ list = [entry("bA"), entry("bB", { orderPath: [1] })], activeBoardUid = () => "bA" } = {}) {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  const doc = stub.document;
  const mainPane = doc.createElement("div");
  mainPane.className = "roam-body-main";
  const sidebar = doc.createElement("div");
  sidebar.id = "right-sidebar";
  doc.body.append(mainPane, sidebar);

  const oldBoard = doc.createElement("div");
  oldBoard.className = "pxd-root";
  oldBoard.dataset.board = "bA";
  oldBoard.setAttribute("data-board", "bA");
  oldBoard.setAttribute("tabindex", "0");
  const opener = doc.createElement("button");
  opener.className = "pxd-board-map-btn";
  oldBoard.append(opener);
  mainPane.append(oldBoard);

  const mount = doc.createElement("div");
  mainPane.append(mount);
  const index = {
    entries: () => list,
    get: (uid) => list.find((e) => e.uid === uid) || null,
    version: () => 1,
    subscribe: () => () => {},
    refresh: () => Promise.resolve(),
    ensureMinis() {},
  };
  let view = null;
  const sidebarOpens = [];
  view = createAtlasView({
    doc, win: stub.window, mount, index,
    insets: () => ({ top: 40, right: 0, bottom: 0, left: 0 }),
    flags: { atlasMotion: false },
    activeBoardUid,
    onOpenSidebar: (uid) => sidebarOpens.push(uid),
    onClose: () => view.hide(),
  });
  const root = mount.querySelector(".pxd-atlas");
  const canvas = root.querySelector(".pxd-atlas__canvas");
  return { stub, restore, doc, mainPane, sidebar, oldBoard, opener, root, canvas, view, sidebarOpens };
}

test("Esc after Shift-clicking a tile into the sidebar focuses the re-rendered main board .pxd-root instead of body", () => {
  const t = setup();
  try {
    t.opener.focus();
    t.view.show({ focusUid: "bA", level: null });
    t.stub.flushFrames();

    // Shift-click tile bB to open it in the right sidebar.
    const r = t.view.tileScreenRect("bB");
    assert.ok(r);
    t.stub.dispatch(t.canvas, "pointerdown", { button: 0, shiftKey: true, clientX: r.left + r.x + 20, clientY: r.top + r.y + 20 });
    t.stub.dispatch(t.canvas, "pointerup", { button: 0, shiftKey: true, clientX: r.left + r.x + 20, clientY: r.top + r.y + 20 });
    assert.deepEqual(t.sidebarOpens, ["bB"]);

    // Simulate Roam re-rendering when the sidebar opens: old opener & old board root disconnect;
    // sidebar mounts bB and main pane mounts a fresh .pxd-root for bA.
    t.oldBoard.remove();
    const sidebarBoard = t.doc.createElement("div");
    sidebarBoard.className = "pxd-root pxd-root--sidebar";
    sidebarBoard.dataset.board = "bB";
    sidebarBoard.setAttribute("data-board", "bB");
    sidebarBoard.setAttribute("tabindex", "0");
    t.sidebar.append(sidebarBoard);

    const freshMainBoard = t.doc.createElement("div");
    freshMainBoard.className = "pxd-root";
    freshMainBoard.dataset.board = "bA";
    freshMainBoard.setAttribute("data-board", "bA");
    freshMainBoard.setAttribute("tabindex", "0");
    t.mainPane.append(freshMainBoard);

    // Press Esc inside the Atlas map.
    t.root.focus();
    t.stub.dispatch(t.root, "keydown", { key: "Escape" });
    assert.equal(t.view.isOpen(), false);
    assert.equal(t.doc.activeElement === freshMainBoard, true, `expected fresh main .pxd-root, got ${t.doc.activeElement?.className || t.doc.activeElement?.tagName}`);
    assert.notEqual(t.doc.activeElement, t.doc.body);
    assert.notEqual(t.doc.activeElement, sidebarBoard);
  } finally { t.restore(); }
});

test("Esc fallback skips hidden roots, sketch roots, and linksmenu roots, focusing the visible board root", () => {
  const t = setup({ activeBoardUid: () => null });
  try {
    t.opener.focus();
    t.view.show({ level: null });
    t.stub.flushFrames();
    t.oldBoard.remove();

    const hiddenRoot = t.doc.createElement("div");
    hiddenRoot.className = "pxd-root";
    hiddenRoot.style.display = "none";
    hiddenRoot.setAttribute("tabindex", "0");

    const sketchRoot = t.doc.createElement("div");
    sketchRoot.className = "pxd-root pxd-sketch";
    sketchRoot.setAttribute("tabindex", "0");

    const visibleBoard = t.doc.createElement("div");
    visibleBoard.className = "pxd-root";
    visibleBoard.dataset.board = "bOther";
    visibleBoard.setAttribute("tabindex", "0");

    t.mainPane.append(hiddenRoot, sketchRoot, visibleBoard);

    t.root.focus();
    t.stub.dispatch(t.root, "keydown", { key: "Escape" });
    assert.equal(t.view.isOpen(), false);
    assert.equal(t.doc.activeElement === visibleBoard, true);
  } finally { t.restore(); }
});

test("start code invariant: src/atlas-shell.js never spells pxd-atlas or imports atlas-tags/atlas-active", () => {
  const shell = readFileSync(new URL("../src/atlas-shell.js", import.meta.url), "utf8");
  assert.equal(shell.includes("pxd-atlas"), false, "atlas-shell.js must never spell pxd-atlas");
  assert.equal(/atlas-(tags|active)\.js/.test(shell), false, "atlas-shell.js must not import atlas-tags or atlas-active");
});
