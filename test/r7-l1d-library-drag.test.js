import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { parseDropPayload } from "../src/model/drop.js";
import { addedToast, dropOutcome, gridLayout, inHand, landing, layoutBounds, LIB_GHOST_MAX_PX } from "../src/model/library-drop.js";
import { DEFAULT_SIZES } from "../src/model/schema.js";
import { mountBoardView } from "../src/view/board-view.js";
import { CARD_MIME, createPanel } from "../src/view/panel.js";
import { beginPanelDrag, endPanelDrag, panelDrag } from "../src/view/panel-drag.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const dt = (data) => ({ getData: (t) => data[t] ?? "", types: Object.keys(data), effectAllowed: "copy", dropEffect: "none" });
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

test("L1-d model: a stack is a tidy grid from the first card; the outline and the drop share one landing", () => {
  const grid = gridLayout([{ w: 300, h: 120 }, { w: 300, h: 200 }, { w: 400, h: 120 }, { w: 300, h: 120 }], { gap: 24 });
  assert.deepEqual(grid.map(({ x, y }) => [x, y]), [[0, 0], [424, 0], [0, 224], [424, 224]], "two columns as wide as their widest card; rows as tall as their tallest");
  assert.deepEqual(layoutBounds(grid), { x: 0, y: 0, w: 724, h: 344 });
  const free = landing({ point: { x: 1000, y: 500 }, grab: { fx: 0.5, fy: 0.18 }, first: { w: 300, h: 120 } });
  assert.deepEqual(free, { x: 850, y: 478.4, w: 300, h: 120 });
  const snapped = landing({ point: { x: 1000, y: 500 }, grab: { fx: 0.5, fy: 0.18 }, first: { w: 300, h: 120 }, bounds: { w: 724, h: 344 }, snap: true });
  assert.deepEqual(snapped, { x: 840, y: 480, w: 724, h: 344 }, "the corner on the 24 px grid; the box is the stack");
});

test("L1-d model: the outcome line and the toast", () => {
  assert.equal(dropOutcome({ zone: "board" }), "New card");
  assert.equal(dropOutcome({ zone: "board", section: "Ideas" }), "Into Ideas");
  assert.equal(dropOutcome({ zone: "board", already: 1 }), "Already on this board: adds a second card");
  assert.equal(dropOutcome({ zone: "pane" }), "Not here");
  assert.equal(dropOutcome({ zone: "board", count: 5, already: 2 }), "3 new cards · 2 already here");
  assert.equal(dropOutcome({ zone: "board", count: 2, section: "Ideas" }), "2 new cards into Ideas");
  assert.equal(dropOutcome({ zone: "board", what: inHand({ kind: "page", title: "Garden plan" }) }), "Page: Garden plan · New card");
  assert.equal(inHand({ kind: "line", title: "one two three four five six seven" }), "Block: one two three four five six…");
  assert.equal(dropOutcome({ zone: "out", what: "Page: X" }), "Not here");
  assert.equal(addedToast(3, 2), "3 added, 2 already here");
  assert.equal(addedToast(3, 0), "3 added");
  assert.equal(addedToast(0, 2), "2 already here");
});

test("L1-d: a stack payload parses into one entry per card, sizes kept, capped at 50", () => {
  const list = [{ string: "[[A]]" }, { string: "((bbbbbbbbb))", w: 320, h: 200 }, { string: "  " }];
  assert.deepEqual(parseDropPayload(dt({ [CARD_MIME]: JSON.stringify({ list }) })), [{ string: "[[A]]" }, { string: "((bbbbbbbbb))", w: 320, h: 200 }]);
  const many = Array.from({ length: 60 }, (_, i) => ({ string: `[[P${i}]]` }));
  assert.equal(parseDropPayload(dt({ [CARD_MIME]: JSON.stringify({ list: many }) })).length, 50);
});

function mount({ children = [], zoom = 0.5, snap = false } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  stub.localStorage.setItem("plexus-diagram:vp:Svy:board0001", JSON.stringify({ x: 0, y: 0, zoom }));
  const board = buildBoard({
    ":block/uid": "board0001",
    ":block/string": "{{[[diagram]]:Test}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": children,
  });
  const mutations = [];
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), busy: false, mutations,
    on: () => () => {},
    release() {},
    setLinkMode() {},
    addRefCards(list) { mutations.push(["addRefCards", list]); return Promise.resolve(list.map((_, i) => `n${i}`)); },
  };
  const host = {
    graph: "Svy",
    renderString() {}, renderBlock() {}, renderPage() {}, unmount() {},
    pagePreview: () => null, pullTree: () => [], blockString: () => null, pageUid: () => null,
    openBlock() {}, openInSidebar() {}, searchPages: () => [], searchBlocks: () => [], related: () => [],
    cardStringForUid: (u) => `((${u}))`,
  };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const settings = { get: (key) => (key === "snap-grid" ? snap : undefined) };
  const view = mountBoardView({ host, session, mountEl, settings, version: "1.1.0" });
  stub.flushFrames();
  return { stub, restore, view, mutations };
}

const section = {
  ":block/uid": "sectA0001",
  ":block/string": "Ideas",
  ":block/order": 0,
  ":block/props": { ":plexus": { ":type": "section", ":x": 0, ":y": 0, ":w": 1200, ":h": 800 } },
  ":block/children": [],
};
const onBoard = {
  ":block/uid": "card00001",
  ":block/string": "[[Here]]",
  ":block/order": 1,
  ":block/props": { ":plexus": { ":type": "card", ":x": 2000, ":y": 2000, ":w": 300, ":h": 120 } },
  ":block/children": [],
};

test("L1-d: over the board the outcome line and one landing outline follow the drag; off it, Not here; all gone at the end", () => {
  const f = mount({ children: [section, onBoard] });
  try {
    beginPanelDrag({ string: "[[Fresh]]", title: "Fresh", kind: "page", grab: { fx: 0.5, fy: 0.18 }, what: "Page: Fresh" });
    f.stub.dispatch(f.view.root, "dragover", { clientX: 100, clientY: 80, dataTransfer: dt({ [CARD_MIME]: "" }) });
    const label = f.view.root.querySelector(".pxd-lib-outcome");
    const outline = f.view.root.querySelector(".pxd-lib-landing");
    assert.ok(label && outline, "both drawn from the first dragover");
    assert.equal(label.textContent, "Page: Fresh · Into Ideas");
    assert.equal(f.view.root.querySelectorAll(".pxd-lib-landing").length, 1, "one element");
    assert.match(outline.style.transform, /^translate3d\(/);
    f.stub.dispatch(f.view.root, "dragover", { clientX: 300, clientY: 450, dataTransfer: dt({ [CARD_MIME]: "" }) });
    assert.equal(label.textContent, "Page: Fresh · New card", "outside the section");
    endPanelDrag("dragend");
    assert.ok(!f.view.root.querySelector(".pxd-lib-outcome"));
    assert.ok(!f.view.root.querySelector(".pxd-lib-landing"));

    beginPanelDrag({ string: "[[Here]]", title: "Here", kind: "page" });
    f.stub.dispatch(f.view.root, "dragover", { clientX: 300, clientY: 450, dataTransfer: dt({ [CARD_MIME]: "" }) });
    assert.equal(f.view.root.querySelector(".pxd-lib-outcome").textContent, "Already on this board: adds a second card");
  } finally {
    endPanelDrag();
    f.view.dispose();
    f.restore();
  }
});

test("L1-d: the ghost is never wider than about 320 px on screen", () => {
  const f = mount({ zoom: 2 });
  try {
    beginPanelDrag({ string: "((aaaaaaaaa))", title: "Alpha", kind: "block" });
    f.stub.dispatch(f.view.root, "dragover", { clientX: 100, clientY: 80, dataTransfer: dt({ [CARD_MIME]: "" }) });
    const ghost = f.view.root.querySelector(".pxd-ghost");
    const scale = Number(/scale\(([\d.]+)/.exec(ghost.style.transform)?.[1]);
    assert.ok(scale * DEFAULT_SIZES.card.w <= LIB_GHOST_MAX_PX + 0.5, `on-screen width ${scale * DEFAULT_SIZES.card.w}`);
  } finally {
    endPanelDrag();
    f.view.dispose();
    f.restore();
  }
});

test("L1-d: a stack drop lands as a grid in one write, skips cards already here, selects the new ones and toasts both", async () => {
  const f = mount({ children: [onBoard] });
  try {
    const list = [{ string: "[[One]]" }, { string: "[[Here]]" }, { string: "[[Two]]" }, { string: "[[Three]]" }];
    beginPanelDrag({ string: "[[One]]", title: "One", kind: "page", count: 4, strings: list.map((e) => e.string), grab: { fx: 0.5, fy: 0.18 } });
    f.stub.dispatch(f.view.root, "dragover", { clientX: 100, clientY: 80, dataTransfer: dt({ [CARD_MIME]: "" }) });
    assert.equal(f.view.root.querySelector(".pxd-lib-outcome").textContent, "3 new cards · 1 already here");
    assert.ok(f.view.root.querySelector(".pxd-ghost").classList.contains("pxd-ghost--stack"));
    assert.equal(f.view.root.querySelector(".pxd-ghost").getAttribute("data-count"), "3", "the badge counts what lands (L1-h)");
    f.stub.dispatch(f.view.root, "drop", { clientX: 100, clientY: 80, dataTransfer: dt({ [CARD_MIME]: JSON.stringify({ list }) }) });
    const writes = f.mutations.filter((row) => row[0] === "addRefCards");
    assert.equal(writes.length, 1, "one write, one undo step");
    const cards = writes[0][1];
    assert.deepEqual(cards.map((c) => c.string), ["[[One]]", "[[Two]]", "[[Three]]"]);
    assert.equal(cards[0].y, cards[1].y, "the first row holds two cards");
    assert.ok(cards[1].x > cards[0].x + cards[0].w, "side by side with a gap");
    assert.ok(cards[2].y > cards[0].y + cards[0].h, "the third starts the next row");
    await tick(0);
    assert.deepEqual(f.view.state().selection, ["n0", "n1", "n2"]);
    assert.match(f.view.root.textContent, /3 added, 1 already here/);
  } finally {
    endPanelDrag();
    f.view.dispose();
    f.restore();
  }
});

test("L1-d: with snap to grid on, a single panel drop puts the card's corner on the grid where the outline showed", () => {
  const f = mount({ snap: true });
  try {
    beginPanelDrag({ string: "((aaaaaaaaa))", title: "Alpha", kind: "block", grab: { fx: 0.5, fy: 0.18 } });
    f.stub.dispatch(f.view.root, "dragover", { clientX: 101, clientY: 83, dataTransfer: dt({ [CARD_MIME]: "" }) });
    f.stub.dispatch(f.view.root, "drop", { clientX: 101, clientY: 83, dataTransfer: dt({ [CARD_MIME]: "((aaaaaaaaa))" }) });
    const [, list] = f.mutations.find((row) => row[0] === "addRefCards");
    assert.equal(list[0].x % 24, 0);
    assert.equal(list[0].y % 24, 0);
  } finally {
    endPanelDrag();
    f.view.dispose();
    f.restore();
  }
});

function panelSetup({ rows, on = {}, host: hostExtra = {} } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const calls = [];
  const host = { librarySearch: () => ({ rows, queries: [] }), ...hostExtra };
  const panel = createPanel({
    doc: stub.document,
    root,
    host,
    timers: { later: () => () => {}, frame: () => () => {} },
    on: {
      loadTypes: () => ["page", "block"],
      addBeside: (s) => calls.push(["addBeside", s]),
      addStack: (entries) => calls.push(["addStack", entries.map((e) => e.string)]),
      focusBoard: () => calls.push(["focusBoard"]),
      ...on,
    },
  });
  const input = root.querySelector(".pxd-panel__input");
  const results = root.querySelector(".pxd-panel__list");
  return { stub, restore, root, panel, input, results, calls };
}
const pageRows = (n) => Array.from({ length: n }, (_, i) => ({ string: `[[Page ${i}]]`, text: `Page ${i}`, kind: "page", label: "page" }));
const search = async (f, text) => {
  f.input.value = text;
  f.stub.dispatch(f.input, "keydown", { key: "Enter" });
  await tick(5);
};

test("L1-d: Cmd/Ctrl-click picks, Shift-click extends, a plain click drops the picks; the foot counts and adds them", async () => {
  const f = panelSetup({ rows: pageRows(5) });
  try {
    await search(f, "page");
    const cells = f.results.querySelectorAll(".pxd-panel__row--cell");
    assert.equal(cells.length, 5);
    const foot = f.root.querySelector(".pxd-panel__libfoot");
    assert.equal(foot.style.display, "");
    assert.equal(f.root.querySelector(".pxd-panel__libfoot-count").textContent, "5 results");
    f.stub.dispatch(cells[1], "click", { metaKey: true });
    f.stub.dispatch(cells[3], "click", { shiftKey: true });
    assert.deepEqual([...cells].map((c) => c.classList.contains("pxd-panel__row--picked")), [false, true, true, true, false]);
    assert.equal(f.root.querySelector(".pxd-panel__libfoot-count").textContent, "3 picked");
    assert.equal(f.root.querySelector(".pxd-panel__libfoot-add").textContent, "Add 3");
    f.stub.dispatch(cells[2], "click", { ctrlKey: true });
    assert.equal(cells[2].classList.contains("pxd-panel__row--picked"), false, "Ctrl-click toggles off");
    assert.equal(f.calls.length, 0, "picking adds nothing");
    f.stub.dispatch(f.root.querySelector(".pxd-panel__libfoot-add"), "click");
    assert.deepEqual(f.calls, [["addStack", ["[[Page 1]]", "[[Page 3]]"]]]);
    assert.equal(f.results.querySelectorAll(".pxd-panel__row--picked").length, 0, "the picks clear after adding");
    f.stub.dispatch(cells[0], "click", { metaKey: true });
    f.stub.dispatch(cells[4], "click");
    assert.equal(f.results.querySelectorAll(".pxd-panel__row--picked").length, 0, "a plain click drops the picks");
    assert.deepEqual(f.calls.at(-1), ["addBeside", "[[Page 4]]"]);
  } finally {
    f.panel.dispose?.();
    f.restore();
  }
});

test("L1-d: Add all adds every cell in one call; above 40 it asks first and a No adds nothing", async () => {
  const asked = [];
  let answer = false;
  // An empty library: 40 Recent rows and 6 For this board rows, 46 cells.
  const f = panelSetup({
    rows: [],
    host: { browse: (sort, limit) => ({ rows: pageRows(limit) }) },
    on: {
      loadTypes: () => null,
      confirm: (m) => { asked.push(m); return answer; },
      boardSuggestions: async () => Array.from({ length: 6 }, (_, i) => ({ string: `[[Near ${i}]]`, text: `Near ${i}`, kind: "page", label: "page" })),
    },
  });
  try {
    f.panel.open("search");
    await tick(5);
    await tick(5);
    assert.equal(f.results.querySelectorAll(".pxd-panel__row--cell").length, 46);
    assert.equal(f.root.querySelector(".pxd-panel__libfoot-count").textContent, "46 results");
    const add = f.root.querySelector(".pxd-panel__libfoot-add");
    f.stub.dispatch(add, "click");
    assert.deepEqual(asked, ["Add 46 cards to this board? The first 45 new ones go in; add the rest after."]);
    assert.equal(f.calls.length, 0);
    answer = true;
    f.stub.dispatch(add, "click");
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0][0], "addStack");
    assert.equal(f.calls[0][1].length, 46);
  } finally {
    f.panel.dispose?.();
    f.restore();
  }
});

test("L1-d: a drag from a picked cell carries the stack (grabbed first) and dims every picked cell until it ends", async () => {
  const f = panelSetup({ rows: pageRows(4) });
  try {
    await search(f, "page");
    const cells = f.results.querySelectorAll(".pxd-panel__row--cell");
    f.stub.dispatch(cells[0], "click", { metaKey: true });
    f.stub.dispatch(cells[2], "click", { metaKey: true });
    const data = {};
    f.stub.dispatch(cells[2], "dragstart", { clientX: 10, dataTransfer: { setData: (k, v) => { data[k] = v; }, setDragImage() {} } });
    assert.deepEqual(JSON.parse(data[CARD_MIME]).list.map((e) => e.string), ["[[Page 2]]", "[[Page 0]]"]);
    assert.equal(panelDrag().count, 2);
    assert.ok(cells[0].classList.contains("pxd-panel__row--lifted") && cells[2].classList.contains("pxd-panel__row--lifted"));
    f.stub.dispatch(cells[2], "dragend");
    assert.equal(f.results.querySelectorAll(".pxd-panel__row--lifted").length, 0);
    // A single cell says what is in hand.
    f.stub.dispatch(cells[3], "dragstart", { clientX: 10, dataTransfer: { setData() {}, setDragImage() {} } });
    assert.equal(panelDrag().what, "Page: Page 3");
    f.stub.dispatch(cells[3], "dragend");
  } finally {
    endPanelDrag();
    f.panel.dispose?.();
    f.restore();
  }
});

test("L1-d keys: a lifted active cell (hover raises it about 1.5 px) does not make its row neighbour 'below'", async () => {
  const f = panelSetup({ rows: pageRows(4) });
  try {
    await search(f, "page");
    const cells = [...f.results.querySelectorAll(".pxd-panel__row--cell")];
    // Two columns as measured live: cell 0 is lifted, cell 1 sits 1.4 px lower in the same row.
    const tops = [281.1, 282.5, 434.2, 434.2];
    cells.forEach((c, i) => { c._rect = { left: (i % 2) * 159 + 270, top: tops[i], width: 150, height: 144, right: (i % 2) * 159 + 420, bottom: tops[i] + 144 }; });
    const key = (k) => f.stub.dispatch(f.input, "keydown", { key: k });
    const active = () => cells.findIndex((c) => c.classList.contains("pxd-panel__row--active"));
    key("ArrowDown");
    assert.equal(active(), 0);
    key("ArrowDown");
    assert.equal(active(), 2, "the cell under it, not its neighbour");
    key("ArrowUp");
    assert.equal(active(), 0);
  } finally {
    f.panel.dispose?.();
    f.restore();
  }
});

test("L1-d keys: Up and Down step a visual row in Cards view, Left and Right step a cell at the caret's end; Enter adds and hands focus to the board, Cmd+Enter keeps it", async () => {
  const f = panelSetup({ rows: pageRows(6) });
  try {
    await search(f, "page");
    const cells = [...f.results.querySelectorAll(".pxd-panel__row--cell")];
    cells.forEach((c, i) => { c._rect = { left: (i % 3) * 180, top: Math.floor(i / 3) * 150, width: 170, height: 144, right: (i % 3) * 180 + 170, bottom: Math.floor(i / 3) * 150 + 144 }; });
    const key = (k, extra = {}) => f.stub.dispatch(f.input, "keydown", { key: k, ...extra });
    const active = () => cells.findIndex((c) => c.classList.contains("pxd-panel__row--active"));
    key("ArrowDown");
    assert.equal(active(), 0);
    key("ArrowDown");
    assert.equal(active(), 3, "down one visual row, not one cell");
    f.input.selectionStart = f.input.selectionEnd = f.input.value.length;
    key("ArrowRight");
    assert.equal(active(), 4);
    f.input.selectionStart = f.input.selectionEnd = 1;
    key("ArrowRight");
    assert.equal(active(), 4, "mid-text the caret moves, not the cell");
    key("ArrowUp");
    assert.equal(active(), 1);
    key("Enter", { metaKey: true });
    assert.deepEqual(f.calls, [["addBeside", "[[Page 1]]"]], "Cmd+Enter adds");
    key("Enter");
    assert.deepEqual(f.calls.slice(1), [["addBeside", "[[Page 1]]"], ["focusBoard"]], "Enter adds and hands focus to the board");
  } finally {
    f.panel.dispose?.();
    f.restore();
  }
});

test("L1-d: the board leaves keys in the library to it, and the CSS keeps its rules plain", () => {
  const css = readFileSync(new URL("../src/css/r7-library.css", import.meta.url), "utf8");
  for (const sel of [".pxd-panel__row--picked", ".pxd-panel__row--lifted", ".pxd-panel__libfoot", ".pxd-lib-landing", ".pxd-lib-outcome", ".pxd-ghost--stack"]) {
    assert.ok(css.includes(sel), sel);
  }
  assert.equal(/\[[^\]]*\]\s*[>+~ ]\s*[.#\w]/.test(css.replace(/\/\*[\s\S]*?\*\//g, "")), false, "no attribute test left of a combinator");
});
