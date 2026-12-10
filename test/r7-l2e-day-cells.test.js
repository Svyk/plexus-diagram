// R7 L2-e: the selected day's sections are the Library's cells (Cards view) or rows (List view), with one shared
// Cards | List choice. Made-up pages only.
import assert from "node:assert/strict";
import test from "node:test";

import { createPanel } from "../src/view/panel.js";
import { dailyPageTitle } from "../src/model/schema.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const D = (y, m, d) => new Date(y, m - 1, d);
const tick = () => new Promise((r) => setTimeout(r, 0));
const timers = { later: () => () => {}, frame: () => () => {} };

const decData = () => ({
  "2026-11": {
    year: 2026, month: 11, complete: true, readAt: 1,
    days: Object.fromEntries(Array.from({ length: 31 }, (_, i) => [i + 1, {
      title: dailyPageTitle(D(2026, 12, i + 1)),
      exists: i + 1 === 2,
      count: i + 1 === 2 ? 3 : 0,
      rows: i + 1 === 2 ? [{ uid: "x1", string: "((x1))", text: "Seed the beds" }] : [],
      lines: i + 1 === 2 ? ["Seed the beds"] : [],
      created: i + 1 === 2 ? [{ uid: "g1", title: "Garden plan" }, { uid: "g2", title: "Tool shed" }] : [],
      createdCount: i + 1 === 2 ? 2 : 0,
      edited: [], editedCount: 0,
    }])),
  },
});

function fakePreview() {
  const queue = [];
  return {
    queue,
    request(key, cb) { queue.push({ key, cb }); },
    cancel() { queue.length = 0; },
    flush() { for (const { key, cb } of queue.splice(0)) cb({ lines: [{ uid: `${key}-l1`, text: `first line of ${key}` }] }); },
  };
}

async function setup({ view = "cards" } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const months = new Map(Object.entries(decData()));
  const reader = {
    peekMonth: (y, m) => months.get(`${y}-${m}`) || null,
    readMonth: (y, m) => Promise.resolve(months.get(`${y}-${m}`) || null),
    peekYear: () => null,
    readYear: () => Promise.resolve(null),
  };
  const preview = fakePreview();
  const saved = [];
  const added = [];
  const went = [];
  const on = {
    now: () => D(2026, 12, 2).getTime() + 13 * 3600e3,
    calendarReader: () => reader,
    loadJournal: () => ({ rows: [] }),
    preview,
    loadLibraryView: () => view,
    saveLibraryView: (v) => saved.push(v),
    isOnBoard: (s) => s === "[[Garden plan]]",
    goToCard: (s) => { went.push(s); return true; },
    addBeside: (s) => added.push(s),
  };
  const panel = createPanel({ doc: stub.document, root, host: {}, timers, on });
  panel.open("journal");
  await tick();
  await tick();
  const cal = () => root.querySelector(".pxd-lcal");
  const dayRows = () => [...root.querySelectorAll(".pxd-lcal__list .pxd-panel__row")];
  const byString = (s) => dayRows().find((r) => r.dataset.string === s);
  return { stub, restore, root, panel, preview, saved, added, went, cal, dayRows, byString };
}

test("L2-e: in Cards view the day's sections are Library cells with a body, foot line and hover buttons", async () => {
  const f = await setup();
  try {
    const rows = f.dayRows();
    assert.ok(rows.length >= 4, `the daily page, a block and two pages made that day (${rows.length})`);
    assert.equal(rows.every((r) => r.classList.contains("pxd-panel__row--cell")), true, "every day item is a cell");
    assert.equal(f.cal().classList.contains("pxd-panel__pane--cards"), true, "the calendar wears the Cards look");
    const garden = f.byString("[[Garden plan]]");
    assert.equal(Boolean(garden.querySelector(".pxd-panel__cell-body")), true, "a body whose height is reserved");
    assert.equal(Boolean(garden.querySelector(".pxd-panel__cell-age")), true, "a foot line");
    assert.equal(Boolean(garden.querySelector(".pxd-panel__cell-add")), true, "the hover +");
    assert.equal(Boolean(garden.querySelector(".pxd-panel__cell-side")), true, "the sidebar button");
    assert.equal(garden.classList.contains("pxd-panel__row--on"), true, "On board state");
  } finally { f.restore(); }
});

test("L2-e: day cells fill their previews through the shared reader, and page lines become draggable blocks", async () => {
  const f = await setup();
  try {
    const keys = f.preview.queue.map((x) => x.key).sort();
    assert.equal(keys.includes("page:Garden plan"), true, `asked: ${keys.join(", ")}`);
    assert.equal(keys.includes("page:Tool shed"), true);
    f.preview.flush();
    const shed = f.byString("[[Tool shed]]");
    assert.equal(shed.dataset.cellFilled, "1");
    const line = shed.querySelector(".pxd-panel__cell-line--take");
    assert.equal(Boolean(line), true, "a page cell's lines can be dragged as blocks");
    assert.equal(line.getAttribute("draggable"), "true");
    assert.equal(Boolean(f.cal().querySelector(".pxd-panel__cell-body .pxd-lcal__lines")), false, "no second copy of the lines in the body");
  } finally { f.restore(); }
});

test("L2-e: a click adds; a click on an On board cell goes to that card", async () => {
  const f = await setup();
  try {
    f.byString("[[Tool shed]]").click();
    assert.equal(f.added.join(","), "[[Tool shed]]");
    f.byString("[[Garden plan]]").click();
    assert.equal(f.went.join(","), "[[Garden plan]]");
    assert.equal(f.added.length, 1, "going to the card adds nothing");
  } finally { f.restore(); }
});

test("L2-e: one Cards | List choice, shown on the day too; List asks for no previews and switches both places", async () => {
  const f = await setup({ view: "list" });
  try {
    assert.equal(f.cal().classList.contains("pxd-panel__pane--list"), true, "List is remembered for the calendar too");
    assert.equal(f.preview.queue.length, 0, "rows in List view ask for no previews");
    const daySwitch = f.cal().querySelector(".pxd-panel__viewswitch");
    assert.equal(Boolean(daySwitch), true, "the day carries the Cards | List switch");
    const cardsBtn = daySwitch.querySelector('[data-libview="cards"]');
    assert.equal(cardsBtn.getAttribute("aria-pressed"), "false");
    cardsBtn.click();
    assert.equal(f.cal().classList.contains("pxd-panel__pane--cards"), true);
    assert.equal(f.root.querySelector(".pxd-panel__pane--search").classList.contains("pxd-panel__pane--cards"), true, "the Library follows");
    assert.equal(f.saved.join(","), "cards");
    assert.equal(cardsBtn.getAttribute("aria-pressed"), "true");
    const libCards = f.root.querySelector('.pxd-panel__pane--search [data-libview="cards"]');
    assert.equal(libCards.getAttribute("aria-pressed"), "true", "the Library's switch shows the same side");
    assert.equal(f.preview.queue.length > 0, true, "switching to Cards fills the day's cells");
  } finally { f.restore(); }
});

test("L2-e: Cards | Calendar switches tabs both ways and shows the right side pressed", async () => {
  const f = await setup();
  try {
    const seg = (id) => f.root.querySelector(`.pxd-panel__seg [data-seg="${id}"]`);
    assert.equal(seg("journal").getAttribute("aria-pressed"), "true");
    assert.equal(seg("search").getAttribute("aria-pressed"), "false");
    seg("search").click();
    assert.equal(f.root.querySelector(".pxd-panel__pane--search").style.display, "");
    assert.equal(f.root.querySelector(".pxd-panel__pane--journal").style.display, "none");
    assert.equal(seg("search").getAttribute("aria-pressed"), "true");
    assert.equal(seg("journal").getAttribute("aria-pressed"), "false");
    seg("journal").click();
    assert.equal(f.root.querySelector(".pxd-panel__pane--journal").style.display, "");
    assert.equal(seg("journal").getAttribute("aria-pressed"), "true");
  } finally { f.restore(); }
});
