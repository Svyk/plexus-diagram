import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { LINES_CAP, readPreview } from "../src/host/library-preview.js";
import { CARD_MIME, createPanel } from "../src/view/panel.js";
import { endPanelDrag, panelDrag } from "../src/view/panel-drag.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const lines = (n) => Array.from({ length: n }, (_, i) => ({ uid: `line${String(i).padStart(5, "0")}`, text: `Line ${i} of the garden plan` }));

function setup({ count = 18, here = new Set() } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const calls = [];
  const asked = [];
  const preview = {
    request(key, cb) { asked.push(key); cb({ lines: lines(count), edited: 0 }); },
    cancel() {},
  };
  const rows = [
    { string: "[[Garden plan]]", text: "Garden plan", kind: "page", label: "page" },
    { string: "((blk000001))", text: "A lone block", kind: "block", label: "in Notes" },
  ];
  const panel = createPanel({
    doc: stub.document,
    root,
    host: { librarySearch: () => ({ rows, queries: [] }) },
    timers: { later: () => () => {}, frame: () => () => {} },
    on: {
      loadTypes: () => ["page", "block"],
      preview,
      boardRefs: () => here,
      addBeside: (s) => calls.push(["addBeside", s]),
      focusBoard: () => calls.push(["focusBoard"]),
    },
  });
  const input = root.querySelector(".pxd-panel__input");
  const results = root.querySelector(".pxd-panel__list");
  return { stub, restore, root, panel, input, results, calls, asked };
}
const search = async (f, text) => {
  f.input.value = text;
  f.stub.dispatch(f.input, "keydown", { key: "Enter" });
  await tick(5);
};
const pageCell = (f) => [...f.results.querySelectorAll(".pxd-panel__row--cell")].find((c) => c.dataset.kind === "page");
const takeLines = (cell) => [...cell.querySelectorAll(".pxd-panel__cell-line--take")];

test("L1-f: a page card's lines are blocks with a grip; a block card's line is not; blocks here carry On board", async () => {
  const f = setup({ here: new Set(["((line00001))"]) });
  try {
    await search(f, "garden");
    const cell = pageCell(f);
    const ls = takeLines(cell);
    assert.equal(ls.length, 4, "four lines at rest");
    assert.equal(ls[0].dataset.uid, "line00000");
    assert.equal(ls[0].getAttribute("draggable"), "true");
    assert.ok(ls[0].querySelector(".pxd-panel__cell-grip"));
    assert.ok(ls[1].classList.contains("pxd-panel__cell-line--on"));
    assert.equal(ls[1].querySelector(".pxd-panel__cell-line-on").textContent, "On board");
    assert.equal(ls[0].classList.contains("pxd-panel__cell-line--on"), false);
    const block = [...f.results.querySelectorAll(".pxd-panel__row--cell")].find((c) => c.dataset.kind === "block");
    assert.equal(takeLines(block).length, 0, "a block card is one block already");
  } finally {
    f.panel.dispose?.();
    f.restore();
  }
});

test("L1-f: a drag from a line takes that block and says Block; a drag from elsewhere on the card takes the page", async () => {
  const f = setup();
  try {
    await search(f, "garden");
    const cell = pageCell(f);
    const line = takeLines(cell)[2];
    const data = {};
    f.stub.dispatch(line, "dragstart", { clientX: 10, dataTransfer: { setData: (k, v) => { data[k] = v; }, setDragImage() {} } });
    assert.equal(data[CARD_MIME], "((line00002))");
    assert.equal(panelDrag().what, "Block: Line 2 of the garden plan");
    assert.ok(line.classList.contains("pxd-panel__row--lifted"), "the line dims while away, not the card");
    assert.equal(cell.classList.contains("pxd-panel__row--lifted"), false);
    f.stub.dispatch(line, "dragend");
    const pageData = {};
    f.stub.dispatch(cell.querySelector(".pxd-panel__row-text"), "dragstart", { clientX: 10, dataTransfer: { setData: (k, v) => { pageData[k] = v; }, setDragImage() {} } });
    assert.equal(pageData[CARD_MIME], "[[Garden plan]]");
    assert.equal(panelDrag().what, "Page: Garden plan");
    f.stub.dispatch(cell, "dragend");
  } finally {
    endPanelDrag();
    f.panel.dispose?.();
    f.restore();
  }
});

test("L1-f: Show more blocks unfolds ten more from the cached read; Show fewer folds back; neither adds", async () => {
  const f = setup({ count: 18 });
  try {
    await search(f, "garden");
    const cell = pageCell(f);
    const before = f.asked.length;
    f.stub.dispatch(cell.querySelector(".pxd-panel__cell-more"), "click");
    assert.equal(takeLines(cell).length, 14);
    assert.ok(cell.classList.contains("pxd-panel__row--unfolded"));
    assert.equal(f.asked.length, before + 1, "one read through the preview reader (a cache hit there)");
    f.stub.dispatch(cell.querySelector(".pxd-panel__cell-more"), "click");
    assert.equal(takeLines(cell).length, 18);
    assert.ok(!cell.querySelector(".pxd-panel__cell-more"), "nothing more to show");
    f.stub.dispatch(cell.querySelector(".pxd-panel__cell-fewer"), "click");
    assert.equal(takeLines(cell).length, 4);
    assert.equal(cell.classList.contains("pxd-panel__row--unfolded"), false);
    assert.equal(f.calls.length, 0);
  } finally {
    f.panel.dispose?.();
    f.restore();
  }
});

test("L1-f keys: Right steps into the lines, Up and Down move, Enter adds the block, Left steps out; Show more blocks is a stop", async () => {
  const f = setup({ count: 6 });
  try {
    await search(f, "garden");
    const cell = pageCell(f);
    const key = (k, extra = {}) => f.stub.dispatch(f.input, "keydown", { key: k, ...extra });
    key("ArrowDown");
    assert.ok(cell.classList.contains("pxd-panel__row--active"));
    f.input.selectionStart = f.input.selectionEnd = f.input.value.length;
    key("ArrowRight");
    const on = () => cell.querySelector(".pxd-panel__cell-line--active");
    assert.equal(on()?.dataset.uid, "line00000");
    key("ArrowDown");
    key("ArrowDown");
    assert.equal(on()?.dataset.uid, "line00002");
    key("Enter", { metaKey: true });
    assert.deepEqual(f.calls, [["addBeside", "((line00002))"]], "Cmd+Enter adds and stays");
    assert.equal(on()?.dataset.uid, "line00002");
    key("ArrowDown");
    key("ArrowDown");
    assert.ok(on()?.classList.contains("pxd-panel__cell-more"), "the last stop is Show more blocks");
    key("Enter");
    assert.equal(takeLines(cell).length, 6, "Enter unfolds");
    assert.equal(on()?.dataset.uid, "line00004", "the keyboard lands on the first new line");
    key("ArrowLeft");
    assert.ok(!on());
    assert.ok(cell.classList.contains("pxd-panel__row--active"), "back on the card");
    key("ArrowRight");
    key("Enter");
    assert.deepEqual(f.calls.slice(1), [["addBeside", "((line00000))"], ["focusBoard"]]);
    key("ArrowRight");
    key("Escape");
    assert.ok(!on(), "Escape steps out of the lines before it closes the panel");
  } finally {
    f.panel.dispose?.();
    f.restore();
  }
});

test("L1-f: the page read keeps at most LINES_CAP lines in order; the CSS has the line states", () => {
  const kids = Array.from({ length: LINES_CAP + 30 }, (_, i) => ({ ":block/uid": `k${i}`, ":block/string": `kid ${i}`, ":block/order": i }));
  const v = readPreview({ pullTitle: () => ({ ":block/uid": "pg", ":node/title": "P", ":block/children": kids.reverse() }) }, "page:P");
  assert.equal(v.lines.length, LINES_CAP);
  assert.equal(v.lines[0].text, "kid 0");
  const css = readFileSync(new URL("../src/css/r7-library.css", import.meta.url), "utf8");
  for (const sel of [".pxd-panel__cell-line--take", ".pxd-panel__cell-grip", ".pxd-panel__cell-line--active", ".pxd-panel__cell-more", ".pxd-panel__row--unfolded"]) {
    assert.ok(css.includes(sel), sel);
  }
});

test("L1-f: Show more blocks and Show fewer wrap onto two lines in a narrow cell instead of overlapping", () => {
  const css = readFileSync(new URL("../src/css/r7-library.css", import.meta.url), "utf8");
  const row = /\.pxd-panel__cell-moreline \{([^}]*)\}/.exec(css)?.[1] || "";
  assert.ok(/flex-wrap: wrap;/.test(row), "row wraps");
  const btn = /\.pxd-panel__cell-fewer \{([^}]*)\}/.exec(css)?.[1] || "";
  assert.ok(/flex: none;/.test(btn), "buttons keep their width");
  assert.ok(/white-space: nowrap;/.test(btn), "button text stays on one line");
});
