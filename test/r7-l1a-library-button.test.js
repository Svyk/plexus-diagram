import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { LIBRARY_SEEN_KEY, mountBoardView } from "../src/view/board-view.js";
import { buildBoard } from "../src/model/board.js";
import { buildMenu, MENU_KINDS } from "../src/view/menu-model.js";
import { TIP_TEXT, tipIdForClass } from "../src/view/tooltip-text.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const q = (root, sel) => root.querySelector(sel);

function boardTree() {
  return {
    ":block/uid": "boardL1A01",
    ":block/string": "{{[[diagram]]: Library way in}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      { ":block/uid": "cardL1A001", ":block/string": "Alpha", ":block/order": 0, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 200, ":h": 100 } } },
    ],
  };
}

function mount({ seen = false } = {}) {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restoreDom = stub.install();
  const prevRO = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  if (seen) stub.localStorage.setItem(LIBRARY_SEEN_KEY, "1");
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const session = { board: buildBoard(boardTree()), on: () => () => {}, subscribe: () => () => {}, touch: () => {}, ensureMeta: () => Promise.resolve() };
  const host = {
    graph: "test-graph",
    storage: stub.localStorage,
    blockString: () => "",
    blockStrings: () => new Map(),
    listBoards: () => Promise.resolve([]),
    renderBlock: () => () => {},
    unmountBlock: () => {},
    openBlock: () => {},
    openInSidebar: () => {},
    searchPages: () => [],
    searchBlocks: () => [],
    pdfCover: () => null,
    userNames: () => [],
  };
  const view = mountBoardView({ doc: stub.document, mountEl, session, host, fullscreen: true });
  const restore = () => {
    try { view.dispose?.(); } catch { /* gone */ }
    globalThis.ResizeObserver = prevRO;
    restoreDom();
  };
  return { stub, view, root: view.root, restore };
}

test("L1-a: the Library button is the first control after the board name, tinted, worded, with its tooltip and key", () => {
  const f = mount();
  try {
    const bar = q(f.root, ".pxd-toolbar");
    const kids = [...bar.children];
    const crumbs = kids.findIndex((n) => n.classList.contains("pxd-crumbs"));
    assert.ok(crumbs >= 0);
    const lib = kids[crumbs + 1];
    assert.ok(lib.classList.contains("pxd-toolbar__lib"), "the library group follows the crumbs");
    const btn = q(lib, ".pxd-toolbar__library");
    assert.ok(btn, "Library button");
    assert.equal(btn.classList.contains("pxd-toolbar__add"), true, "it opens the same panel as the old Add");
    assert.equal(q(btn, ".pxd-toolbar__library-label").textContent, "Library");
    assert.ok(q(btn, ".bp3-icon-book"));
    assert.equal(btn.getAttribute("data-tip"), "toolbar.library");
    assert.equal(tipIdForClass(btn.className), "toolbar.library");
    assert.match(TIP_TEXT["toolbar.library"].desc, /pages, blocks, PDFs, pictures and days/);
    assert.equal(TIP_TEXT["toolbar.library"].key, "⌘⌥\\");
    const plus = q(lib, ".pxd-toolbar__new");
    assert.ok(plus, "a plain + right after it");
    assert.ok((plus.previousElementSibling ?? [...lib.children][[...lib.children].indexOf(plus) - 1]) === btn, "plus sits right after Library");
    assert.match(TIP_TEXT["toolbar.new"].desc, /card, text, shape, mind map, section, board/);
    // The old + in the second group is gone: one panel button only.
    assert.equal(f.root.querySelectorAll(".pxd-toolbar__add").length, 1);
  } finally { f.restore(); }
});

test("L1-a: Library opens the library tab, shows pressed, closes on a second press, and switches from another tab", () => {
  const f = mount();
  try {
    const btn = q(f.root, ".pxd-toolbar__library");
    btn.click();
    const panel = q(f.root, ".pxd-panel");
    assert.notEqual(panel.style.display, "none");
    assert.notEqual(q(f.root, ".pxd-panel__pane--search").style.display, "none");
    assert.equal(btn.classList.contains("pxd-btn--active"), true);
    assert.equal(btn.getAttribute("aria-pressed"), "true");
    btn.click();
    assert.equal(panel.style.display, "none");
    assert.equal(btn.getAttribute("aria-pressed"), "false");
    // Open on Info, then Library shows the library instead of closing.
    f.view.openLibrary();
    f.stub.dispatch([...f.root.querySelectorAll(".pxd-panel__tab")].find((b) => b.dataset.tab === "info"), "click", { button: 0 });
    assert.notEqual(q(f.root, ".pxd-panel__pane--info").style.display, "none");
    btn.click();
    assert.notEqual(panel.style.display, "none");
    assert.notEqual(q(f.root, ".pxd-panel__pane--search").style.display, "none");
  } finally { f.restore(); }
});

test("L1-a: a first-run dot marks the Library until the panel has opened once on this device", () => {
  const f = mount();
  try {
    assert.equal(f.stub.localStorage.getItem(LIBRARY_SEEN_KEY), null);
    assert.ok(q(f.root, ".pxd-toolbar__library-dot"), "dot on first run");
    q(f.root, ".pxd-toolbar__library").click();
    assert.ok(!q(f.root, ".pxd-toolbar__library-dot"), "gone once pressed");
    assert.equal(f.stub.localStorage.getItem(LIBRARY_SEEN_KEY), "1");
  } finally { f.restore(); }
  const g = mount({ seen: true });
  try {
    assert.ok(!q(g.root, ".pxd-toolbar__library-dot"), "no dot once seen");
  } finally { g.restore(); }
});

test("L1-a: the plain + opens the grouped Add menu under it (no Paste or board actions)", () => {
  const f = mount();
  try {
    const plus = q(f.root, ".pxd-toolbar__new");
    plus.click();
    assert.equal(plus.getAttribute("aria-expanded"), "true");
    const ids = [...f.root.querySelectorAll(".pxd-menu__item")].map((n) => n.getAttribute("data-id"));
    for (const id of ["new-card", "upload-files", "add-journal", "add-calendar", "new-text", "add-shape", "add-section", "new-board", "new-shortcut"]) {
      assert.ok(ids.includes(id), id);
    }
    for (const id of ["paste", "select-all", "fit-all", "board-sub"]) assert.equal(ids.includes(id), false, id);
  } finally { f.restore(); }
});

test("L1-a: the add menu kind is the canvas menu's Add part", () => {
  assert.ok(MENU_KINDS.includes("add"));
  const add = buildMenu("add", { canPaste: true, canUpload: true });
  const canvas = buildMenu("canvas", { canPaste: true, canUpload: true });
  const cut = canvas.findIndex((x) => x.id === "paste");
  const head = canvas.slice(0, cut);
  while (head.length && head[head.length - 1].separator) head.pop();
  assert.deepEqual(add.map((x) => x.id), head.map((x) => x.id));
  assert.equal(add.some((x) => x.id === "paste"), false);
  assert.equal(add[add.length - 1].separator, undefined);
});

test("L1-a: 'Open the library' is in the Plexus command sheet only (the palette does not grow)", () => {
  const src = readFileSync(new URL("../src/feature.js", import.meta.url), "utf8");
  const start = src.indexOf("const sheetOnlyActions = [");
  const sheetOnly = src.slice(start, src.indexOf("];", start));
  assert.match(sheetOnly, /\["Plexus Diagram: Open the library", openLibraryCommand\]/);
  // The sheet row drops either prefix, so it reads "Open the library" before and after C1 renames the rest.
  assert.match(src, /label\.replace\(\/\^Plexus\(\?: Diagram\)\?: \/, ""\)/);
  const s2 = src.indexOf("const sheetActions = [");
  assert.equal(src.slice(s2, src.indexOf("];", s2)).includes("Open the library"), false);
});
