// R7 L2-f: review round 1 fixes for the calendar. Stale created and edited marks, the page index refresh, long runs,
// huge daily pages, a drag left live by dispose, the day list's scroll, storage defaults and the light-look marks.
// Made-up graph and pages only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { PAGE_IDS_Q, createLibraryDays } from "../src/host/library-days.js";
import { bandPart, dayKey, dayPack, endDaysDrag, readCalChoices, writeCalChoices } from "../src/model/library-calendar.js";
import { dailyPageTitle } from "../src/model/schema.js";
import { mountLibraryCalendar } from "../src/view/library-calendar.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const D = (y, m, d) => new Date(y, m - 1, d);
const at = (d, h) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h).getTime();

// Pages by eid (100 + index), daily pages by title. `q` answers the page ids and the pages edited since a time.
function graph() {
  const daily = new Map();
  const records = [];
  const day = (d, n) => daily.set(dailyPageTitle(d), {
    ":block/uid": dayKey(d),
    ":node/title": dailyPageTitle(d),
    ":block/children": Array.from({ length: n }, (_, i) => ({ ":block/uid": `${dayKey(d)}-${i}`, ":block/string": `Line ${i}`, ":block/order": i })),
  });
  const page = (uid, title, made, edit) => { records.push({ ":block/uid": uid, ":node/title": title, ":create/time": made, ":edit/time": edit }); return records.length + 99; };
  const calls = { ids: 0, other: 0, pageChunks: 0, pageReads: 0, editChunks: 0, editReads: 0, failIds: 0 };
  const live = () => records.map((r, i) => (r.gone ? null : i + 100)).filter(Boolean);
  const byEid = (e) => (typeof e === "number" ? (records[e - 100]?.gone ? null : records[e - 100] || null) : daily.get(e[1]) || null);
  return {
    calls,
    records,
    day,
    page,
    pullMany: (pattern, eids) => {
      if (typeof eids[0] === "number" && pattern === "[:edit/time]") { calls.editChunks += 1; calls.editReads += eids.length; }
      else if (typeof eids[0] === "number") { calls.pageChunks += 1; calls.pageReads += eids.length; }
      return eids.map(byEid);
    },
    pull: (_p, e) => byEid(e),
    q: (query) => {
      if (query === PAGE_IDS_Q) {
        calls.ids += 1;
        if (calls.failIds > 0) { calls.failIds -= 1; throw new Error("query failed"); }
        return live();
      }
      calls.other += 1;
      return [];
    },
  };
}

const titles = (list) => (list || []).map((p) => p.title).join(", ");

test("L2-f 1: a refreshed page index refills every other cached month; a page edited today leaves its old day", async () => {
  const g = graph();
  const e = g.page("r1", "Reading list", at(D(2026, 10, 1), 7), at(D(2026, 11, 20), 9));
  g.page("b1", "Bread recipe", at(D(2026, 11, 3), 8), at(D(2026, 11, 3), 8));
  let wall = at(D(2026, 12, 9), 12);
  const reader = createLibraryDays({ pullMany: g.pullMany, pull: g.pull, q: g.q, budget: () => null, indexAge: 60_000, wall: () => wall });
  const nov = await reader.readMonth(2026, 10);
  await reader.readMonth(2026, 11);
  assert.equal(titles(nov.days[20].edited), "Reading list");
  g.records[e - 100][":edit/time"] = at(D(2026, 12, 9), 14);
  wall = at(D(2026, 12, 9), 15);
  await reader.readMonth(2026, 11, { fresh: true });
  const dec = reader.peekMonth(2026, 11);
  assert.equal(titles(dec.days[9].edited), "Reading list", "listed on the day it was edited");
  const again = reader.peekMonth(2026, 10);
  assert.equal(titles(again.days[20].edited), "", "gone from its old day in the other cached month");
  assert.equal(again.days[20].editedCount, 0);
  assert.equal(titles(again.days[3].created), "Bread recipe", "the rest of that month is filled again from the index");
  const back = await reader.readMonth(2026, 10);
  assert.equal(titles(back.days[20].edited), "", "the cached month read is the refilled one");
});

test("L2-f 2: coming back after a minute reads edit times in chunks and pulls again only the pages edited since, at normal priority; deletions leave", async () => {
  const g = graph();
  for (let i = 0; i < 6; i += 1) g.page(`p${i}`, `Page ${i}`, at(D(2026, 12, 2 + i), 8), at(D(2026, 12, 2 + i), 8));
  const gone = g.page("g1", "Gone soon", at(D(2026, 12, 10), 8), at(D(2026, 12, 10), 8));
  const queued = [];
  const budget = { run: (part, opts) => { queued.push({ part, opts }); } };
  const drain = () => {
    for (let n = 0; n < 200 && queued.length; n += 1) {
      const job = queued[0];
      const r = job.part();
      if (r !== "yield") queued.shift();
    }
  };
  let wall = at(D(2026, 12, 9), 12);
  const reader = createLibraryDays({ pullMany: g.pullMany, pull: g.pull, q: g.q, budget: () => budget, indexAge: 60_000, pageChunk: 2, wall: () => wall });
  reader.readMonth(2026, 11);
  drain();
  assert.equal(reader.pageIndex().ready, true);
  const built = { ...g.calls };
  assert.equal(built.ids, 1);
  assert.equal(built.pageReads, 7, "the first build reads every page once");

  g.records[100 - 100][":edit/time"] = at(D(2026, 12, 9), 14);
  g.records[gone - 100].gone = true;
  wall = at(D(2026, 12, 9), 15);
  const done = reader.readMonth(2026, 11, { fresh: true });
  const jobs = [];
  for (let n = 0; n < 200 && queued.length; n += 1) {
    const job = queued[0];
    if (!jobs.includes(job)) jobs.push(job);
    if (job.part() !== "yield") queued.shift();
  }
  await done;
  const refresh = jobs.find((j) => /refresh/.test(j.opts?.label || ""));
  assert.equal(Boolean(refresh), true, "the index refresh runs as its own background job");
  assert.equal(refresh.opts.urgent === true, false, "not urgent: typing holds it back");
  assert.equal(refresh.opts.quiet === 0 || refresh.opts.firstQuiet === 0, false, "the usual quiet times");
  assert.equal(g.calls.ids - built.ids, 1, "one read of the page ids");
  assert.equal(g.calls.other, 0, "no datalog scan by edit time");
  assert.equal(g.calls.editReads - built.editReads, 6, "every remaining page's edit time, once");
  assert.equal(g.calls.editChunks - built.editChunks, 3, "in chunks, one per slice");
  assert.equal(g.calls.pageReads - built.pageReads, 1, "only the page edited since is pulled again");
  assert.equal(reader.pageIndex().ready, true);
  const dec = reader.peekMonth(2026, 11);
  assert.equal(titles(dec.days[9].edited), "Page 0", "the edit is in");
  assert.equal(titles(dec.days[10].created), "", "a deleted page leaves its day");
  assert.equal(titles(dec.days[2].created), "Page 0", "its made day stays");

  g.calls.failIds = 1;
  wall = at(D(2026, 12, 9), 17);
  const before = g.calls.pageReads;
  const again = reader.readMonth(2026, 11, { fresh: true });
  drain();
  await again;
  assert.equal(g.calls.pageReads - before, 6, "a refresh whose page ids cannot be read builds the index again in full");
  assert.equal(reader.pageIndex().ready, true);
  assert.equal(titles(reader.peekMonth(2026, 11).days[9].edited), "Page 0");
});

test("L2-f 3: where a day sits in a long run is worked out without listing the run's days", () => {
  const range = { anchor: D(2024, 1, 1), end: D(2026, 12, 31) };
  const RealDate = globalThis.Date;
  let made = 0;
  class Counting extends RealDate {
    constructor(...args) { super(...args); made += 1; }
    static [Symbol.hasInstance](x) { return x instanceof RealDate; }
  }
  globalThis.Date = Counting;
  let parts = "";
  try {
    for (let i = 0; i < 42; i += 1) parts += bandPart(range, new RealDate(2026, 11, i + 1))[0] || "-";
  } finally { globalThis.Date = RealDate; }
  assert.equal(made < 400, true, `42 cells made ${made} dates`);
  assert.equal(parts.slice(0, 31), "m".repeat(30) + "e");
  assert.equal(bandPart(range, D(2024, 1, 1)), "start");
  assert.equal(bandPart(range, D(2023, 12, 31)), "");
  assert.equal(bandPart({ anchor: D(2026, 12, 9), end: D(2026, 12, 9) }, D(2026, 12, 9)), "");
});

function calFor({ data, pagesOnBoard = () => new Set(), reader = null, budget = null, opened = [] } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const parent = doc.createElement("div");
  parent.className = "pxd-root";
  doc.body.append(parent);
  const pending = [];
  const timers = {
    later: (fn, ms) => { const job = { fn, ms, live: true }; pending.push(job); return () => { job.live = false; }; },
    frame: () => () => {},
  };
  const months = new Map(Object.entries(data || {}));
  const rd = reader || {
    peekMonth: (y, m) => months.get(`${y}-${m}`) || null,
    readMonth: (y, m) => Promise.resolve(months.get(`${y}-${m}`) || null),
    peekYear: () => null,
    readYear: () => Promise.resolve(null),
  };
  const drags = { start: 0, end: 0 };
  const cal = mountLibraryCalendar({
    doc,
    parent,
    timers,
    now: () => D(2026, 12, 9).getTime() + 13 * 3600e3,
    storage: null,
    reader: rd,
    loadDay: () => ({ rows: [] }),
    pagesOnBoard,
    budget: budget ? () => budget : undefined,
    dayCell: (p, card) => { const r = doc.createElement("div"); r.className = "row"; r.textContent = card.title || card.string || ""; p.append(r); return r; },
    startDrag: () => { drags.start += 1; },
    endDrag: () => { drags.end += 1; },
    onOpenDay: (uid) => opened.push(uid),
  });
  cal.show();
  const q = (sel) => parent.querySelector(sel);
  const cell = (key) => parent.querySelectorAll(".pxd-lcal__day").find((c) => c.dataset.key === key);
  const runTimers = () => { for (const job of pending.splice(0)) if (job.live) job.fn(); };
  return { stub, restore, doc, parent, cal, q, cell, drags, runTimers, months };
}

const monthOf = (rowsOn9, extra = {}) => ({
  year: 2026, month: 11, complete: true, readAt: 1,
  days: Object.fromEntries(Array.from({ length: 31 }, (_, i) => [i + 1, {
    title: dailyPageTitle(D(2026, 12, i + 1)),
    exists: i + 1 === 9,
    uid: i + 1 === 9 ? "day9" : "",
    count: i + 1 === 9 ? rowsOn9 : 0,
    rows: i + 1 === 9 ? Array.from({ length: Math.min(rowsOn9, 200) }, (_, k) => ({ uid: `r${k}`, string: `((r${k}))`, text: `Row ${k}` })) : [],
    lines: [],
    created: [], createdCount: 0, edited: [], editedCount: 0,
    ...(i + 1 === 9 ? extra : {}),
  }])),
});

test("L2-f 4: a huge daily page keeps 200 rows, says how many more and opens the page; the list renders in parts", async () => {
  const g = graph();
  g.day(D(2026, 12, 9), 500);
  const reader = createLibraryDays({ pullMany: g.pullMany, pull: g.pull, q: g.q, budget: () => null, pagesOff: () => true });
  const dec = await reader.readMonth(2026, 11);
  assert.equal(dec.days[9].rows.length, 200, "200 top-level rows kept");
  assert.equal(dec.days[9].count, 500, "the count is the page's");
  assert.equal(dec.days[9].rows[199].text, "Line 199", "the first 200 in page order");
  const pack = dayPack(D(2026, 12, 9), dec.days[9]);
  const blocks = pack.sections.find((s) => s.id === "blocks");
  assert.equal(blocks.items.length, 200);
  assert.equal(blocks.label, "On this day · 500");
  assert.equal(blocks.more, 300);

  const queued = [];
  const budget = { run: (part, opts) => { queued.push({ part, opts }); } };
  const opened = [];
  const f = calFor({ data: { "2026-11": monthOf(500) }, budget, opened });
  try {
    f.cell("2026-12-09").dispatchEvent({ type: "click", button: 0 });
    const shown = () => f.parent.querySelectorAll(".pxd-lcal__item").length;
    assert.equal(shown() < 200, true, `first paint holds part of the list (${shown()})`);
    assert.equal(queued.length >= 1, true, "the rest is queued on the background budget");
    for (let n = 0; n < 50 && queued.length; n += 1) { if (queued[0].part() !== "yield") queued.shift(); }
    assert.equal(shown(), 201, "the daily page and its 200 rows");
    const more = f.q(".pxd-lcal__rest");
    assert.equal(Boolean(more), true);
    assert.equal(more.textContent, "300 more on the page");
    more.dispatchEvent({ type: "click", button: 0, target: more });
    assert.equal(opened.join(), "day9", "opens the daily page");
  } finally { f.cal.dispose(); f.restore(); }
});

test("L2-f 4: the month and year caches keep the last 12 months and the last 3 years", async () => {
  const g = graph();
  const reader = createLibraryDays({ pullMany: g.pullMany, pull: g.pull, q: g.q, budget: () => null, pagesOff: () => true });
  for (let i = 0; i < 14; i += 1) await reader.readMonth(2025 + Math.floor(i / 12), i % 12);
  assert.equal(reader.peekMonth(2025, 0), null, "the oldest month is dropped");
  assert.equal(reader.peekMonth(2025, 1), null);
  assert.equal(Boolean(reader.peekMonth(2025, 2)), true);
  assert.equal(Boolean(reader.peekMonth(2026, 1)), true);
  await reader.readMonth(2025, 2);
  await reader.readMonth(2027, 0);
  assert.equal(Boolean(reader.peekMonth(2025, 2)), true, "a month read again counts as recent");
  assert.equal(reader.peekMonth(2025, 3), null);
  for (const y of [2021, 2022, 2023, 2024]) await reader.readYear(y);
  assert.equal(reader.peekYear(2021), null);
  assert.equal(Boolean(reader.peekYear(2022)), true);
});

test("L2-f 5: disposing the calendar mid-drag ends the drag", () => {
  const f = calFor({ data: { "2026-11": monthOf(3) } });
  try {
    const dt = { types: [], setData(k) { this.types.push(k); }, effectAllowed: "" };
    f.cell("2026-12-07").dispatchEvent({ type: "dragstart", dataTransfer: dt });
    assert.equal(f.drags.start, 1);
    f.cal.dispose();
    assert.equal(f.drags.end, 1, "the panel's drag end path ran");
  } finally { endDaysDrag(); f.restore(); }
  const g = calFor({ data: { "2026-11": monthOf(3) } });
  try {
    g.cell("2026-12-09").dispatchEvent({ type: "click", button: 0 });
    const item = g.q(".pxd-lcal__item");
    item.dispatchEvent({ type: "dragstart", target: item, bubbles: true });
    g.cal.dispose();
    assert.equal(g.drags.end, 1, "a card dragged out of the day's list ends too");
  } finally { g.restore(); }
  const h = calFor({ data: { "2026-11": monthOf(3) } });
  try {
    h.cal.dispose();
    assert.equal(h.drags.end, 0, "no drag, nothing to end");
  } finally { h.restore(); }
});

test("L2-f 6: a month read landing on the shown day keeps the list's scroll", async () => {
  const months = new Map([["2026-11", monthOf(40)]]);
  let land = null;
  const reader = {
    peekMonth: (y, m) => months.get(`${y}-${m}`) || null,
    readMonth: (_y, _m, { onPart } = {}) => new Promise((resolve) => { land = () => { onPart?.(months.get("2026-11")); resolve(months.get("2026-11")); }; }),
    peekYear: () => null,
    readYear: () => Promise.resolve(null),
  };
  const f = calFor({ reader });
  try {
    f.cell("2026-12-09").dispatchEvent({ type: "click", button: 0 });
    const list = f.q(".pxd-lcal__list");
    list.scrollTop = 180;
    months.set("2026-11", { ...monthOf(40, { created: [{ uid: "n1", title: "New page" }], createdCount: 1 }), readAt: 2 });
    land();
    await Promise.resolve();
    assert.equal(String(list.textContent).includes("New page"), true, "the day was painted again");
    assert.equal(list.scrollTop, 180, "the scroll is kept");
    f.cell("2026-12-02").dispatchEvent({ type: "click", button: 0 });
    assert.equal(list.scrollTop, 0, "another day starts at the top");
  } finally { f.cal.dispose(); f.restore(); }
});

test("L2-f 7: the Calendar choices use only the storage they are given", () => {
  const had = Object.prototype.hasOwnProperty.call(globalThis, "localStorage");
  const old = globalThis.localStorage;
  const writes = [];
  globalThis.localStorage = {
    getItem: () => JSON.stringify({ layout: "grid", columns: 3, onlyNotes: true, weekStart: 0 }),
    setItem: (k, v) => writes.push(k + v),
  };
  try {
    assert.equal(readCalChoices().layout, "calendar", "no storage given: the defaults");
    assert.equal(writeCalChoices(undefined, { columns: 5 }).columns, 5);
    assert.equal(writes.length, 0, "nothing written to the window's storage");
  } finally {
    if (had) globalThis.localStorage = old; else delete globalThis.localStorage;
  }
});

test("L2-f 8: the capped count is orange text; the on-board ring passes 3:1 in light", () => {
  const css = readFileSync(new URL("../src/css/library-calendar.css", import.meta.url), "utf8");
  const rule = (sel) => {
    const i = css.indexOf(`${sel} {`);
    return i < 0 ? "" : css.slice(i, css.indexOf("}", i));
  };
  assert.equal(/color:\s*var\(--pxd-orange-text\)/.test(rule(".pxd-root .pxd-lcal.pxd-lcal--capped .pxd-lcal__count")), true);
  const ring = rule(".pxd-root .pxd-lcal__day.pxd-lcal__day--on");
  assert.equal(/var\(--pxd-muted\)/.test(ring), true, ring);
});

test("L2-f 8: adding a card from the day's list rings its day without leaving the tab", () => {
  const on = new Set();
  const f = calFor({ data: { "2026-11": monthOf(3) }, pagesOnBoard: () => on });
  try {
    f.cell("2026-12-09").dispatchEvent({ type: "click", button: 0 });
    assert.equal(f.cell("2026-12-09").classList.contains("pxd-lcal__day--on"), false);
    const item = f.q(".pxd-lcal__item");
    on.add(dailyPageTitle(D(2026, 12, 9)));
    item.dispatchEvent({ type: "click", button: 0, target: item, bubbles: true });
    f.runTimers();
    assert.equal(f.cell("2026-12-09").classList.contains("pxd-lcal__day--on"), true);
  } finally { f.cal.dispose(); f.restore(); }
});

test("L2-f 8: a day on the board keeps its ring inside a run's middle", () => {
  const css = readFileSync(new URL("../src/css/library-calendar.css", import.meta.url), "utf8");
  const sel = ".pxd-root .pxd-lcal__day.pxd-lcal__day--band-mid.pxd-lcal__day--on {";
  const i = css.indexOf(sel);
  assert.equal(i > css.indexOf(".pxd-root .pxd-lcal__day.pxd-lcal__day--band-mid {"), true, "after the run's middle");
  assert.equal(/var\(--pxd-muted\)/.test(css.slice(i, css.indexOf("}", i))), true);
});

test("L2-f 8: a card landing on the board rings its day in the open calendar, with no search running", async () => {
  const { buildBoard, worldRects } = await import("../src/model/board.js");
  const { mountBoardView } = await import("../src/view/board-view.js");
  const stub = createDomStub();
  const restore = stub.install();
  const pull = (children) => ({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Days}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": children });
  const handlers = new Map();
  const session = {
    uid: "board0001",
    board: buildBoard(pull([])),
    links: [],
    coveredEdges: new Set(),
    on(name, fn) { if (!handlers.has(name)) handlers.set(name, new Set()); handlers.get(name).add(fn); return () => handlers.get(name).delete(fn); },
    emit(name, payload) { for (const fn of [...(handlers.get(name) || [])]) fn(payload); },
    release() {},
  };
  session.rects = worldRects(session.board);
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({
    host: { graph: "Svy", renderString(el, string) { el.textContent = string; }, renderBlock() {}, unmount() {} },
    session,
    mountEl,
    settings: { get: () => undefined },
  });
  try {
    stub.flushFrames();
    view.root.querySelector(".pxd-toolbar__add").click();
    stub.flushFrames();
    view.root.querySelector(".pxd-panel [data-seg=journal]").click();
    stub.flushFrames();
    const today = new Date();
    const key = dayKey(today);
    const cell = () => view.root.querySelectorAll(".pxd-lcal__day").find((c) => c.dataset.key === key);
    assert.equal(Boolean(cell()), true, "the calendar shows today");
    assert.equal(cell().classList.contains("pxd-lcal__day--on"), false);
    const card = { ":block/uid": "cardDAY01", ":block/string": `[[${dailyPageTitle(today)}]]`, ":block/order": 0, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 200, ":h": 100 } }, ":block/children": [] };
    session.board = buildBoard(pull([card]));
    session.rects = worldRects(session.board);
    session.emit("change", { structural: true });
    for (let i = 0; i < 4; i += 1) stub.flushFrames();
    assert.equal(cell().classList.contains("pxd-lcal__day--on"), true, "the day is ringed");
  } finally { view.dispose(); restore(); }
});
