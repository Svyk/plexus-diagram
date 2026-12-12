// R10 Y2 items 3 and 4: Not on this board in a calendar day list hides empty section headings and says when the whole
// list is on the board; a mouse Add whose row then hides, and the Close button, never leave focus on the page.
import assert from "node:assert/strict";
import test from "node:test";

import { dailyPageTitle } from "../src/model/schema.js";
import { createPanel } from "../src/view/panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = async () => { for (let i = 0; i < 8; i += 1) await new Promise((r) => setTimeout(r, 0)); };
const timers = { later: () => () => {}, frame: () => () => {} };
const D = (y, m, d) => new Date(y, m - 1, d);
const DAY = dailyPageTitle(D(2026, 12, 2));

function setup({ onBoard = new Set(), notOn = true, rows = ["Alpha", "Beta", "Gamma"] } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const month = {
    year: 2026, month: 11, complete: true, readAt: 1,
    days: Object.fromEntries(Array.from({ length: 31 }, (_, i) => [i + 1, {
      title: dailyPageTitle(D(2026, 12, i + 1)), exists: i + 1 === 2, count: i + 1 === 2 ? 1 : 0,
      rows: i + 1 === 2 ? [{ uid: "a1", string: "((a1))", text: "Walk the dog" }] : [],
      lines: [], created: [], createdCount: 0, edited: [], editedCount: 0,
    }])),
  };
  const reader = { peekMonth: (y, m) => (`${y}-${m}` === "2026-11" ? month : null), readMonth: () => Promise.resolve(month), peekYear: () => null, readYear: () => Promise.resolve(null) };
  const focused = [];
  const added = [];
  const on = {
    now: () => D(2026, 12, 2).getTime() + 13 * 3600e3,
    loadLibraryView: () => "cards",
    calendarReader: () => reader,
    loadJournal: () => ({ rows: [] }),
    isOnBoard: (s) => onBoard.has(s),
    loadNotOnBoard: () => notOn,
    saveNotOnBoard: () => {},
    addBeside: (s) => { added.push(s); onBoard.add(s); },
    focusBoard: () => { focused.push("board"); stub.document.activeElement = root; },
  };
  const host = { browse: () => ({ rows: rows.map((t) => ({ string: `[[${t}]]`, text: t, kind: "page", label: "page" })), queries: [] }) };
  const panel = createPanel({ doc: stub.document, root, host, timers, on });
  return { stub, restore, root, panel, onBoard, focused, added };
}

const shown = (n) => n && n.style.display !== "none";
const dayList = (f) => f.root.querySelector(".pxd-lcal__list");
const heads = (f) => [...dayList(f).querySelectorAll(".pxd-lcal__sec")];
const allOnLine = (f) => dayList(f).querySelector(".pxd-lcal__allon");

test("Y2-3: a day list whose every cell is on the board hides its headings and says so", async (t) => {
  const f = setup({ onBoard: new Set([`[[${DAY}]]`, "((a1))"]) });
  t.after(f.restore);
  f.panel.open("journal");
  await tick();
  assert.equal(heads(f).length, 2, "Daily page and On this day");
  assert.deepEqual(heads(f).map(shown), [false, false], "no heading over hidden cells");
  assert.ok(shown(allOnLine(f)), "a short line says the whole list is on the board");
  assert.equal(allOnLine(f).textContent, "All on this board");
});

test("Y2-3: a heading whose only cell is on the board hides; the others stay; no all-on line", async (t) => {
  const f = setup({ onBoard: new Set([`[[${DAY}]]`]) });
  t.after(f.restore);
  f.panel.open("journal");
  await tick();
  assert.deepEqual(heads(f).map(shown), [false, true]);
  assert.ok(!shown(allOnLine(f)), "no all-on line while a cell shows");
});

test("Y2-3: switching Not on this board off brings the headings back and drops the line", async (t) => {
  const f = setup({ onBoard: new Set([`[[${DAY}]]`, "((a1))"]) });
  t.after(f.restore);
  f.panel.open("journal");
  await tick();
  f.stub.dispatch(f.root.querySelector(".pxd-panel__chip--noton"), "click", { bubbles: true });
  assert.deepEqual(heads(f).map(shown), [true, true]);
  assert.ok(!shown(allOnLine(f)));
});

test("Y2-4: a mouse Add whose row then hides moves focus to the next row", async (t) => {
  const f = setup();
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  const cells = f.root.querySelectorAll(".pxd-panel__list .pxd-panel__row--cell");
  const add = cells[0].querySelector(".pxd-panel__cell-add");
  add.focus();
  f.stub.dispatch(add, "click", { bubbles: true });
  assert.deepEqual(f.added, ["[[Alpha]]"]);
  const input = f.root.querySelector(".pxd-panel__input");
  assert.notEqual(f.stub.document.activeElement, add, "focus left the hidden row");
  assert.equal(f.stub.document.activeElement, input, "the search field holds the keys");
  assert.ok(cells[1].classList.contains("pxd-panel__row--active"), "the next row is the active one");
});

test("Y2-4: a mouse Add of the last showing row gives focus to the search field", async (t) => {
  const f = setup({ rows: ["Alpha"] });
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  const cell = f.root.querySelector(".pxd-panel__list .pxd-panel__row--cell");
  f.stub.document.activeElement = f.stub.document.body;
  f.stub.dispatch(cell.querySelector(".pxd-panel__cell-add"), "click", { bubbles: true });
  assert.equal(f.stub.document.activeElement, f.root.querySelector(".pxd-panel__input"));
});

test("Y2-4: a mouse Add in a day list moves focus to the next cell", async (t) => {
  const f = setup();
  t.after(f.restore);
  f.panel.open("journal");
  await tick();
  const cells = [...dayList(f).querySelectorAll(".pxd-panel__row--cell")];
  assert.equal(cells.length, 2);
  const add = cells[0].querySelector(".pxd-panel__cell-add");
  add.focus();
  f.stub.dispatch(add, "click", { bubbles: true });
  assert.equal(f.stub.document.activeElement, cells[1], "the next day cell takes focus");
  assert.equal(cells[1].getAttribute("tabindex"), "0", "and the list's Tab stop");
});

test("Y2-4: the Close button gives focus to the board", async (t) => {
  const f = setup({ notOn: false });
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  f.stub.document.activeElement = f.stub.document.body;
  f.stub.dispatch(f.root.querySelector(".pxd-panel__close"), "click", { bubbles: true });
  assert.deepEqual(f.focused, ["board"]);
  assert.equal(f.panel.isOpen(), false);
});
