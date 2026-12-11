// R8 LA-a: one Escape rule in the library, and focus that never falls to the page. Made-up names only.
import assert from "node:assert/strict";
import test from "node:test";

import { createPanel } from "../src/view/panel.js";
import { mountLibraryCalendar } from "../src/view/library-calendar.js";
import { mountBoardView } from "../src/view/board-view.js";
import { buildBoard } from "../src/model/board.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const timers = { later: () => () => {}, frame: () => () => {} };

function setup() {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  let boardFocus = 0;
  const panel = createPanel({ doc: stub.document, root, host: {}, timers, on: { loadTypes: () => [], focusBoard: () => { boardFocus += 1; root.focus?.(); } } });
  panel.open("search");
  const q = (sel) => root.querySelector(sel);
  const pick = (sel, key, value) => [...root.querySelectorAll(sel)].find((n) => n.dataset[key] === value) || null;
  const key = (node, k) => stub.dispatch(node, "keydown", { key: k });
  const active = () => stub.document.activeElement;
  return { stub, restore, root, panel, q, pick, key, active, boardFocus: () => boardFocus };
}

test("LA-a: Escape on a library chip returns focus to the search field", () => {
  const f = setup();
  try {
    const chip = f.pick(".pxd-panel__chip", "chip", "boards");
    chip.focus();
    const ev = f.key(chip, "Escape");
    assert.equal(f.active() === f.q(".pxd-panel__input"), true, "the search field has focus");
    assert.equal(ev.defaultPrevented, true);
    assert.equal(f.panel.isOpen(), true, "the panel stays open");
  } finally { f.restore(); }
});

test("LA-a: Escape closes what is open first and gives focus to its button", () => {
  const f = setup();
  try {
    const chip = f.pick(".pxd-panel__chip", "chip", "pages");
    f.q(".pxd-panel__filters-btn").click();
    assert.notEqual(f.q(".pxd-panel__filters-pop").style.display, "none", "Filters is open");
    chip.focus();
    f.key(chip, "Escape");
    assert.equal(f.q(".pxd-panel__filters-pop").style.display, "none", "Filters closed");
    assert.equal(f.active() === f.q(".pxd-panel__filters-btn"), true, "its button has focus");
    // A list inside Filters (Sort) closes before Filters itself.
    f.q(".pxd-panel__filters-btn").click();
    f.q(".pxd-panel__sort-btn").click();
    const item = f.q(".pxd-panel__sort-item");
    item.focus();
    f.key(item, "Escape");
    assert.equal(f.q(".pxd-panel__sort-pop").style.display, "none", "Sort closed");
    assert.notEqual(f.q(".pxd-panel__filters-pop").style.display, "none", "Filters stays open");
    assert.equal(f.active() === f.q(".pxd-panel__sort-btn"), true, "Sort's button has focus");
    // More too.
    f.q(".pxd-panel__more-btn").click();
    const box = f.q(".pxd-panel__more-box");
    box.focus();
    f.key(box, "Escape");
    assert.equal(f.q(".pxd-panel__more-pop").style.display, "none", "More closed");
    assert.equal(f.active() === f.q(".pxd-panel__more-btn"), true, "More's button has focus");
  } finally { f.restore(); }
});

test("LA-a: Escape in the search field closes the panel and focus goes to the board, not the page", () => {
  const f = setup();
  try {
    const input = f.q(".pxd-panel__input");
    input.focus();
    f.key(input, "Escape");
    assert.equal(f.panel.isOpen(), false);
    assert.equal(f.boardFocus(), 1, "the board took focus");
    assert.equal(f.active() === f.stub.document.body, false, "focus is not on the page");
  } finally { f.restore(); }
});

test("LA-a: a click back to Cards focuses the search field; a programmatic open of another tab does not steal it", () => {
  const f = setup();
  try {
    const cal = f.pick(".pxd-panel__seg-btn", "seg", "journal");
    cal.focus();
    cal.click();
    assert.equal(f.panel.currentTab(), "journal");
    const cards = f.pick(".pxd-panel__seg-btn", "seg", "search");
    cards.focus();
    cards.click();
    assert.equal(f.panel.currentTab(), "search");
    assert.equal(f.active() === f.q(".pxd-panel__input"), true, "the user's switch puts the caret in the search field");
    // A programmatic paint of the journal tab leaves focus where it is.
    const chip = f.pick(".pxd-panel__chip", "chip", "days");
    chip.focus();
    f.panel.open("journal");
    assert.equal(f.active() === chip, true);
  } finally { f.restore(); }
});

function calFor({ onEscape } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const parent = doc.createElement("div");
  parent.className = "pxd-root";
  doc.body.append(parent);
  const cal = mountLibraryCalendar({
    doc,
    parent,
    timers,
    now: () => new Date(2026, 11, 9, 13).getTime(),
    storage: null,
    reader: { peekMonth: () => null, readMonth: () => Promise.resolve(null), peekYear: () => null, readYear: () => Promise.resolve(null) },
    loadDay: () => ({ rows: [] }),
    pagesOnBoard: () => new Set(),
    onEscape,
    onMoreOptions: (span, opts) => { cal.lastMore = { span, from: opts?.from || null }; },
  });
  cal.show();
  const q = (sel) => parent.querySelector(sel);
  const key = (k, init = {}) => stub.window.dispatchEvent({ type: "keydown", key: k, target: doc.activeElement, ...init });
  const focusOn = (node) => { node.focus(); node.dispatchEvent({ type: "focusin" }); return node; };
  return { stub, restore, doc, cal, q, key, focusOn };
}

test("LA-a: Escape on the calendar grid with nothing open closes the panel through the library's rule", (t) => {
  let closed = 0;
  const f = calFor({ onEscape: () => { closed += 1; } });
  t.after(() => { f.cal.dispose?.(); f.restore(); });
  f.focusOn(f.q(".pxd-lcal__grid"));
  f.key("Escape");
  assert.equal(closed, 1, "the panel is asked to close");
});

test("LA-a: More options names its button, so the dialog can give focus back to it", (t) => {
  const f = calFor();
  t.after(() => { f.cal.dispose?.(); f.restore(); });
  const more = f.q(".pxd-lcal__more");
  more.click();
  assert.equal(Boolean(f.cal.lastMore), true, "More options asked");
  assert.equal(f.cal.lastMore.from === more, true, "the button is passed along");
});

function boardTree() {
  return {
    ":block/uid": "boardLAa01",
    ":block/string": "{{[[diagram]]: Escape test}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      { ":block/uid": "cardLAa001", ":block/string": "Alpha", ":block/order": 0, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 200, ":h": 100 } } },
    ],
  };
}

function mountBoard() {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restoreDom = stub.install();
  const prevRO = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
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

test("LA-a: Escape from the calendar's More options dialog gives focus back to the More options button", () => {
  const f = mountBoard();
  try {
    f.view.openLibrary();
    const seg = [...f.root.querySelectorAll(".pxd-panel__seg-btn")].find((n) => n.dataset.seg === "journal");
    seg.click();
    const more = f.root.querySelector(".pxd-lcal__more");
    assert.equal(Boolean(more), true, "the calendar is shown");
    more.focus();
    more.click();
    const dlg = f.root.querySelector(".pxd-cal");
    assert.equal(Boolean(dlg), true, "the dialog opened");
    const inDialog = f.stub.document.activeElement;
    assert.equal(Boolean(dlg.contains(inDialog)), true, "the dialog has focus");
    f.stub.dispatch(inDialog, "keydown", { key: "Escape" });
    assert.equal(Boolean(f.root.querySelector(".pxd-cal")), false, "the dialog closed");
    assert.equal(f.stub.document.activeElement === more, true, "focus is back on More options");
  } finally { f.restore(); }
});

test("LA-a: with board cards selected, Escape in the library is the library's: the selection stays, focus goes to the search field", () => {
  const f = mountBoard();
  try {
    f.stub.flushFrames?.();
    f.root.focus();
    f.stub.dispatch(f.root, "keydown", { key: "a", code: "KeyA", metaKey: true });
    f.stub.flushFrames?.();
    const picked = () => f.root.querySelectorAll(".pxd-item--selected").length;
    assert.equal(picked(), 1, "the board card is selected");
    f.view.openLibrary();
    const chip = [...f.root.querySelectorAll(".pxd-panel__view-btn")].find((n) => /Cards/.test(n.textContent));
    chip.focus();
    f.stub.dispatch(chip, "keydown", { key: "Escape" });
    const input = f.root.querySelector(".pxd-panel__input");
    assert.equal(f.stub.document.activeElement === input, true, "focus is in the search field");
    assert.equal(picked(), 1, "the board selection is untouched");
  } finally { f.restore(); }
});
