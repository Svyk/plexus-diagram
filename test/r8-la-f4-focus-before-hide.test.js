// R8 LA-f4: Not on this board never hides the element that has focus. Enter on a day cell that the add hides moves
// focus to the next cell that shows; Add all that hides its own button gives focus to the search field; a day list
// whose Tab stop is hidden gets a new one. Made-up pages only.
import assert from "node:assert/strict";
import test from "node:test";

import { createPanel } from "../src/view/panel.js";
import { dailyPageTitle } from "../src/model/schema.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = () => new Promise((r) => setTimeout(r, 0));
const timers = { later: () => () => {}, frame: () => () => {} };
const D = (y, m, d) => new Date(y, m - 1, d);

function calendarSetup({ onBoard = new Set() } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const month = {
    year: 2026, month: 11, complete: true, readAt: 1,
    days: Object.fromEntries(Array.from({ length: 31 }, (_, i) => [i + 1, {
      title: dailyPageTitle(D(2026, 12, i + 1)), exists: i + 1 === 2, count: i + 1 === 2 ? 3 : 0,
      rows: [], lines: [],
      created: i + 1 === 2 ? [{ uid: "g1", title: "Garden plan" }, { uid: "g2", title: "Tool shed" }, { uid: "g3", title: "Seed list" }] : [],
      createdCount: i + 1 === 2 ? 3 : 0, edited: [], editedCount: 0,
    }])),
  };
  const reader = { peekMonth: (y, m) => (`${y}-${m}` === "2026-11" ? month : null), readMonth: (y, m) => Promise.resolve(`${y}-${m}` === "2026-11" ? month : null), peekYear: () => null, readYear: () => Promise.resolve(null) };
  const added = [];
  const on = {
    now: () => D(2026, 12, 2).getTime() + 13 * 3600e3,
    calendarReader: () => reader,
    loadJournal: () => ({ rows: [] }),
    isOnBoard: (s) => onBoard.has(s),
    loadNotOnBoard: () => true,
    saveNotOnBoard: () => {},
    addBeside: (s) => { added.push(s); onBoard.add(s); },
    focusBoard: () => { added.push("focus-board"); },
  };
  const panel = createPanel({ doc: stub.document, root, host: {}, timers, on });
  return { stub, restore, root, panel, onBoard, added };
}
const dayCells = (f) => {
  const cells = [...f.root.querySelectorAll(".pxd-lcal__list .pxd-panel__row--cell")];
  const list = cells.find((c) => c.dataset.string === "[[Tool shed]]")?.parentElement;
  return cells.filter((c) => c.parentElement === list);
};
const byString = (cells, s) => cells.find((c) => c.dataset.string === s);
const hidden = (f, r) => f.root.querySelector(".pxd-panel").classList.contains("pxd-panel--not-on") && r.classList.contains("pxd-panel__row--on");

test("LA-f4 (a): Enter on a day cell that the add hides moves focus to the next cell that shows", async (t) => {
  const f = calendarSetup();
  t.after(f.restore);
  f.panel.open("journal");
  await tick();
  await tick();
  const cells = dayCells(f);
  const garden = byString(cells, "[[Garden plan]]");
  garden.focus();
  f.stub.dispatch(garden, "focusin", {});
  f.stub.dispatch(garden, "keydown", { key: "Enter" });
  assert.deepEqual(f.added.filter((s) => s !== "focus-board"), ["[[Garden plan]]"]);
  assert.ok(hidden(f, garden), "the added cell is hidden");
  const shed = byString(cells, "[[Tool shed]]");
  assert.equal(f.stub.document.activeElement === shed, true, "focus moves to the next cell that shows");
  assert.equal(shed.getAttribute("tabindex"), "0", "and the Tab stop with it");
});

test("LA-f4 (c): a day list whose Tab stop is on the board gives the stop to the first cell that shows", async (t) => {
  // The list's cells: the day's page, then the pages made that day.
  const day = `[[${dailyPageTitle(D(2026, 12, 2))}]]`;
  const f = calendarSetup({ onBoard: new Set([day, "[[Garden plan]]"]) });
  t.after(f.restore);
  f.panel.open("journal");
  await tick();
  await tick();
  let cells = dayCells(f);
  assert.deepEqual(cells.map((c) => c.dataset.string), [day, "[[Garden plan]]", "[[Tool shed]]", "[[Seed list]]"]);
  assert.deepEqual(cells.map((c) => c.getAttribute("tabindex")), ["-1", "-1", "0", "-1"], "a hidden cell is not the stop");
  // A mark refresh that hides the stop moves it on.
  f.onBoard.add("[[Tool shed]]");
  f.panel.refreshMarks();
  cells = dayCells(f);
  assert.deepEqual(cells.map((c) => c.getAttribute("tabindex")), ["-1", "-1", "-1", "0"]);
});

test("LA-f4 (b): Add all that hides its own button moves focus to the search field first", async (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  t.after(restore);
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const onBoard = new Set();
  const on = {
    isOnBoard: (s) => onBoard.has(s),
    loadNotOnBoard: () => true,
    saveNotOnBoard: () => {},
    addStack: (entries) => { for (const e of entries) onBoard.add(e.string); return null; },
  };
  const host = { browse: () => ({ rows: [{ string: "[[Alpha]]", text: "Alpha", kind: "page", label: "page" }], queries: [] }) };
  const panel = createPanel({ doc: stub.document, root, host, timers, on });
  panel.open("search");
  await tick();
  const add = root.querySelector(".pxd-panel__libfoot-add");
  assert.notEqual(add.style.display, "none");
  add.focus();
  stub.dispatch(add, "click", { bubbles: true });
  assert.equal(add.style.display, "none", "Add all hides with nothing left to add");
  assert.equal(stub.document.activeElement === root.querySelector(".pxd-panel__input"), true, "focus is in the search field");
});
