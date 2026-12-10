// R7 L2: the Journal tab as a calendar. Month matrix, marks, ranges, the day pack, the month read, the shared
// Calendar choices, the view's keys and drags, and the board's drop of a run of days. Made-up graph and pages only.
import assert from "node:assert/strict";
import test from "node:test";

import {
  CAL_CHOICES_KEY,
  DAYS_MIME,
  bandPart,
  beginDaysDrag,
  dayKey,
  dayMarks,
  dayPack,
  dayPreview,
  daysDrag,
  daysFromTransfer,
  daysInMonth,
  endDaysDrag,
  keyDay,
  markLevel,
  monthMatrix,
  rangeClick,
  rangeFromPreset,
  rangeLabel,
  rangeSpan,
  rangeSweep,
  readCalChoices,
  weekdayName,
  writeCalChoices,
} from "../src/model/library-calendar.js";
import { CAL_MAX_DAYS, daysLayout, presetRange, CAL_GAP } from "../src/model/calendar-plan.js";
import { PAGE_IDS_Q, createLibraryDays } from "../src/host/library-days.js";
import { mountLibraryCalendar, LCAL_HOVER_MS } from "../src/view/library-calendar.js";
import { openCalendarDialog } from "../src/view/calendar-dialog.js";
import { isTextEntryTarget } from "../src/view/cards.js";
import { dailyPageTitle } from "../src/model/schema.js";
import { CARD_MIME } from "../src/model/drop.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { createHost } from "../src/host/roam.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const D = (y, m, d) => new Date(y, m - 1, d);
const ymd = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()];
const WED = D(2026, 12, 9);
const memStorage = () => {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), map };
};

// ---- Model ------------------------------------------------------------------------------------------------------------

test("L2 model: the month matrix for both week starts, six rows, neighbour days marked out", () => {
  const mon = monthMatrix(2026, 11, 1);
  assert.equal(mon.weeks.length, 6);
  assert.ok(mon.weeks.every((w) => w.length === 7));
  assert.deepEqual(ymd(mon.weeks[0][0].date), [2026, 11, 30], "December 2026 starts on a Tuesday: Monday the 30th leads");
  assert.equal(mon.weeks[0][0].inMonth, false);
  assert.deepEqual(ymd(mon.weeks[0][1].date), [2026, 12, 1]);
  const sun = monthMatrix(2026, 11, 0);
  assert.deepEqual(ymd(sun.weeks[0][0].date), [2026, 11, 29], "Sunday first: the 29th leads");
  assert.deepEqual(ymd(sun.weeks[0][2].date), [2026, 12, 1]);
  const inMonth = mon.weeks.flat().filter((c) => c.inMonth).map((c) => c.day);
  assert.equal(inMonth.length, 31);
  assert.equal(mon.weeks[0][1].key, "2026-12-01");
  assert.deepEqual(ymd(keyDay("2026-12-01")), [2026, 12, 1]);
  assert.equal(dayKey(WED), "2026-12-09");
});

test("L2 model: leap Februaries", () => {
  assert.equal(daysInMonth(2028, 1), 29);
  assert.equal(daysInMonth(2027, 1), 28);
  assert.equal(daysInMonth(2100, 1), 28);
  assert.equal(daysInMonth(2000, 1), 29);
  const feb = monthMatrix(2028, 1, 1).weeks.flat().filter((c) => c.inMonth);
  assert.equal(feb.length, 29);
  assert.deepEqual(ymd(feb[28].date), [2028, 2, 29]);
});

test("L2 model: mark levels say how much a daily page holds; created count, ring, today, faint", () => {
  assert.deepEqual([0, 1, 5, 6, 20, 21, 400].map(markLevel), [0, 1, 1, 2, 2, 3, 3]);
  const m = dayMarks({ exists: true, count: 7, createdCount: 3 }, { onBoard: true, today: true, inMonth: true });
  assert.deepEqual([m.dots, m.created, m.ring, m.today, m.faint, m.empty], [2, 3, true, true, false, false]);
  const blank = dayMarks(null, { inMonth: false });
  assert.deepEqual([blank.dots, blank.created, blank.ring, blank.faint, blank.empty], [0, 0, false, true, true]);
  const p = dayPreview(WED, { exists: true, count: 4, createdCount: 2, editedCount: 1, lines: ["Line one", "Line two", "Line three"] });
  assert.equal(p.title, "December 9th, 2026");
  assert.match(p.counts, /4 blocks/);
  assert.match(p.counts, /2 pages created/);
  assert.equal(p.lines.length, 2);
  assert.equal(dayPreview(WED, {}).counts, "Nothing on this day");
  assert.equal(dayPreview(WED, null).counts, "", "not read yet: no claim either way");
  assert.equal(weekdayName(WED), "Wednesday");
});

test("L2 model: a click picks a day, Shift-click and a sweep make one run either way round", () => {
  let r = rangeClick({ anchor: null, end: null }, D(2026, 12, 3));
  assert.equal(rangeSpan(r).single, true);
  r = rangeClick(r, D(2026, 12, 8), { shift: true });
  let s = rangeSpan(r);
  assert.deepEqual([ymd(s.start), ymd(s.end), s.days.length, s.multi], [[2026, 12, 3], [2026, 12, 8], 6, true]);
  r = rangeClick(r, D(2026, 12, 1), { shift: true });
  s = rangeSpan(r);
  assert.deepEqual([ymd(s.start), ymd(s.end)], [[2026, 12, 1], [2026, 12, 3]], "the anchor stays; the run flips");
  r = rangeClick(r, D(2026, 12, 5));
  assert.equal(rangeSpan(r).single, true, "a plain click starts again");
  s = rangeSpan(rangeSweep(D(2026, 12, 10), D(2026, 12, 7)));
  assert.deepEqual([ymd(s.start), ymd(s.end), s.days.length], [[2026, 12, 7], [2026, 12, 10], 4]);
  const band = rangeSweep(D(2026, 12, 7), D(2026, 12, 10));
  assert.deepEqual([6, 7, 8, 10, 11].map((d) => bandPart(band, D(2026, 12, d))), ["", "start", "mid", "end", ""]);
});

test("L2 model: presets for both week starts, and the 92-day cap is said in the label", () => {
  const p = (id, ws) => { const s = rangeSpan(rangeFromPreset(id, WED, ws)); return [ymd(s.start), ymd(s.end)]; };
  assert.deepEqual(p("this-week", 1), [[2026, 12, 7], [2026, 12, 13]]);
  assert.deepEqual(p("this-week", 0), [[2026, 12, 6], [2026, 12, 12]]);
  assert.deepEqual(p("last-7", 1), [[2026, 12, 3], [2026, 12, 9]]);
  assert.deepEqual(p("this-month", 1), [[2026, 12, 1], [2026, 12, 31]]);
  assert.deepEqual(p("last-month", 1), [[2026, 11, 1], [2026, 11, 30]]);
  const long = rangeSpan(rangeSweep(D(2026, 1, 1), D(2026, 4, 30)));
  assert.equal(long.total, 120);
  assert.equal(long.days.length, CAL_MAX_DAYS);
  assert.equal(long.capped, true);
  assert.match(rangeLabel(long, CAL_MAX_DAYS), /120 days, first 92 placed/);
  assert.equal(rangeLabel(rangeSpan(rangeSweep(D(2026, 1, 1), D(2026, 1, 5))), CAL_MAX_DAYS), "5 days");
  const sunWeek = presetRange("this-week", WED, 0);
  assert.deepEqual([ymd(sunWeek.start), ymd(sunWeek.end)], [[2026, 12, 6], [2026, 12, 12]]);
  assert.deepEqual(ymd(presetRange("this-week", WED).start), [2026, 12, 7], "the dialog's default is still Monday");
});

test("L2 model: a Sunday-first calendar layout puts Sunday in the first column", () => {
  const size = { w: 100, h: 50 };
  const days = [D(2026, 12, 6), D(2026, 12, 7)];
  const mon = daysLayout(days, { layout: "calendar", at: { x: 0, y: 0 }, size });
  const sun = daysLayout(days, { layout: "calendar", at: { x: 0, y: 0 }, size, weekStart: 0 });
  const col = (p) => p.x / (size.w + CAL_GAP);
  assert.deepEqual(mon.map(col), [6, 0]);
  assert.deepEqual(sun.map(col), [0, 1]);
});

test("L2 model: the day pack is page, blocks, created, edited; empty sections and repeats are left out", () => {
  const info = {
    exists: true,
    uid: "12-09-2026",
    count: 2,
    rows: [{ uid: "r1", string: "((r1))", text: "First note" }, { uid: "r2", string: "((r2))", text: "Second note" }],
    lines: ["First note", "Second note"],
    created: [{ uid: "p1", title: "Garden plan" }],
    createdCount: 1,
    edited: [{ uid: "p1", title: "Garden plan" }, { uid: "p2", title: "Reading list" }],
    editedCount: 2,
  };
  const pack = dayPack(WED, info);
  assert.deepEqual(pack.sections.map((s) => s.id), ["page", "blocks", "created", "edited"]);
  assert.deepEqual(pack.sections[3].items.map((c) => c.string), ["[[Reading list]]"], "a page made that day is not listed twice");
  assert.equal(pack.empty, false);
  const blocksOnly = dayPack(WED, { exists: true, count: 1, rows: [info.rows[0]], lines: ["First note"] });
  assert.deepEqual(blocksOnly.sections.map((s) => s.id), ["page", "blocks"]);
  const none = dayPack(WED, { exists: false, count: 0, rows: [] });
  assert.equal(none.empty, true);
  assert.deepEqual(none.sections, []);
});

test("L2 model: Calendar choices are remembered per device and read back the same by both places", () => {
  const storage = memStorage();
  assert.deepEqual(readCalChoices(storage), { layout: "calendar", columns: 7, onlyNotes: false, weekStart: 1 });
  writeCalChoices(storage, { layout: "grid", columns: 4 });
  writeCalChoices(storage, { onlyNotes: true, weekStart: 0 });
  assert.deepEqual(readCalChoices(storage), { layout: "grid", columns: 4, onlyNotes: true, weekStart: 0 });
  assert.ok(storage.map.has(CAL_CHOICES_KEY));
  storage.setItem(CAL_CHOICES_KEY, "{not json");
  assert.equal(readCalChoices(storage).layout, "calendar", "a broken entry falls back to the defaults");
});

// ---- The month read -------------------------------------------------------------------------------------------------

function madeUpGraph() {
  const pages = new Map();
  const records = [];
  const day = (d, kids) => pages.set(dailyPageTitle(d), { ":block/uid": dayKey(d), ":node/title": dailyPageTitle(d), ":block/children": kids });
  day(D(2026, 12, 2), [{ ":block/uid": "a1", ":block/string": "Walk the dog", ":block/order": 1 }, { ":block/uid": "a0", ":block/string": "Coffee first", ":block/order": 0 }]);
  day(D(2026, 12, 9), Array.from({ length: 8 }, (_, i) => ({ ":block/uid": `b${i}`, ":block/string": `Note ${i}`, ":block/order": i })));
  const at = (d, h) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h).getTime();
  const page = (uid, title, made, edit) => records.push({ ":block/uid": uid, ":node/title": title, ":create/time": made, ":edit/time": edit });
  page("c1", "Garden plan", at(D(2026, 12, 2), 9), at(D(2026, 12, 9), 11));
  page("c0", "Bread recipe", at(D(2026, 12, 2), 8), at(D(2026, 12, 2), 8));
  page("c2", dailyPageTitle(D(2026, 12, 9)), at(D(2026, 12, 9), 7), at(D(2026, 12, 9), 12));
  page("c3", "Old page", at(D(2026, 11, 30), 7), at(D(2026, 11, 30), 7));
  page("e1", "Reading list", at(D(2026, 10, 1), 7), at(D(2026, 12, 9), 10));
  page("n0", "No times", undefined, undefined);
  const calls = { pull: 0, pullMany: 0, pageChunks: 0, q: 0, writes: 0 };
  // Page eids are numbers (index + 100); daily pages are read by title.
  const byEid = (e) => (typeof e === "number" ? records[e - 100] || null : pages.get(e[1]) || null);
  return {
    calls,
    pullMany: (_pattern, eids) => {
      calls.pullMany += 1;
      if (typeof eids[0] === "number") calls.pageChunks += 1;
      return eids.map(byEid);
    },
    pull: (_pattern, e) => { calls.pull += 1; return byEid(e); },
    q: (query) => {
      calls.q += 1;
      assert.equal(query, PAGE_IDS_Q, "the only query is the page ids");
      return records.map((_, i) => i + 100);
    },
  };
}

test("L2 reads: one month read gives counts, first lines, pages made and edited by day; no writes", async () => {
  const g = madeUpGraph();
  const reader = createLibraryDays({ pullMany: g.pullMany, pull: g.pull, q: g.q, budget: () => null });
  assert.equal(reader.peekMonth(2026, 11), null, "peeking never reads");
  assert.equal(g.calls.pullMany + g.calls.q, 0);
  const parts = [];
  const m = await reader.readMonth(2026, 11, { onPart: (x) => parts.push(x.complete) });
  assert.equal(m.complete, true);
  assert.equal(parts.length, 2, "the days, then the pages");
  assert.equal(g.calls.pullMany - g.calls.pageChunks, 1, "one pull for the month's daily pages");
  assert.equal(g.calls.q, 1, "one query for the page ids");
  assert.equal(g.calls.pageChunks, 1);
  assert.deepEqual([m.days[2].exists, m.days[2].count, m.days[2].lines], [true, 2, ["Coffee first", "Walk the dog"]]);
  assert.equal(m.days[9].count, 8);
  assert.equal(m.days[3].exists, false);
  assert.deepEqual(m.days[2].created.map((p) => p.title), ["Bread recipe", "Garden plan"], "in the order made");
  assert.equal(m.days[9].createdCount, 0, "a daily page is not a page created that day");
  assert.deepEqual(m.days[9].edited.map((p) => p.title), ["Garden plan", "Reading list"], "the latest edit first");
  assert.equal(m.days[2].editedCount, 0, "a page made and edited the same day counts once, as created");
  assert.equal(g.calls.writes, 0);
  const again = await reader.readMonth(2026, 11);
  assert.equal(again, m);
  assert.equal(g.calls.pullMany, 2, "the session cache answers");
  await reader.readMonth(2026, 11, { fresh: true });
  assert.equal(g.calls.pullMany, 3, "today's month is read again when asked fresh");
  assert.equal(g.calls.q, 1, "a young page index is kept");
  const nov = await reader.readMonth(2026, 10);
  assert.equal(g.calls.q, 1, "the next month is a lookup in the same index");
  assert.equal(g.calls.pageChunks, 1);
  assert.deepEqual(nov.days[30].created.map((p) => p.title), ["Old page"]);
  const y = await reader.readYear(2026);
  assert.deepEqual([y.months[11].days, y.months[11].blocks], [2, 10]);
});

test("L2 reads: an old page index is read again on a fresh read of today's month; a refresh that fails builds it in full", async () => {
  const g = madeUpGraph();
  const reader = createLibraryDays({ pullMany: g.pullMany, pull: g.pull, q: g.q, budget: () => null, indexAge: 0 });
  await reader.readMonth(2026, 11);
  await reader.readMonth(2026, 11, { fresh: true });
  // This graph answers only the page ids: the read by edit time fails, so the refresh builds the index again.
  assert.equal(g.calls.q, 4, "ids, ids again, the failed read by edit time, then the full build's ids");
  assert.equal(reader.pageIndex().ready, true);
  assert.equal(reader.pageIndex().pages, 6);
});

test("L2 reads: with page reads off, only the daily pages are read", async () => {
  const g = madeUpGraph();
  const reader = createLibraryDays({ pullMany: g.pullMany, pull: g.pull, q: g.q, budget: () => null, pagesOff: () => true });
  const m = await reader.readMonth(2026, 11);
  assert.equal(g.calls.q, 0);
  assert.equal(m.pages, false);
  assert.equal(m.days[9].count, 8);
});

test("L2 reads: parts run as background slices through the budget, not all at once", async () => {
  const g = madeUpGraph();
  const queued = [];
  const budget = { run: (part, opts) => { queued.push({ part, opts }); } };
  const reader = createLibraryDays({ pullMany: g.pullMany, pull: g.pull, q: g.q, budget: () => budget, pageChunk: 2 });
  const done = reader.readMonth(2026, 11);
  assert.equal(queued.length, 1);
  assert.equal(queued[0].opts.direct, true);
  assert.equal(g.calls.pullMany, 0, "nothing read before the first slice");
  assert.equal(queued[0].part(), "yield");
  assert.equal(g.calls.pullMany, 1);
  assert.equal(reader.peekMonth(2026, 11).complete, false, "the marks can paint after the first part");
  assert.equal(queued[0].part(), "yield", "the page ids");
  assert.equal(g.calls.q, 1);
  assert.equal(g.calls.pageChunks, 0);
  for (let i = 0; i < 3; i += 1) assert.equal(queued[0].part(), "yield", `page chunk ${i + 1} of 3`);
  assert.equal(g.calls.pageChunks, 3, "one chunk of pages per slice");
  assert.equal(queued[0].part(), true, "the month's pages from the index");
  assert.equal((await done).complete, true);
  assert.deepEqual(reader.timings().map((t) => t.part), ["days", "index", "index", "index", "index", "pages"]);
});

// ---- The view -------------------------------------------------------------------------------------------------------

function calFor({ today = WED, data = null, storage = memStorage(), timersOn = false } = {}) {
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
  const reads = { month: 0, peek: 0 };
  const months = new Map(Object.entries(data || {}));
  const reader = {
    peekMonth: (y, m) => { reads.peek += 1; return months.get(`${y}-${m}`) || null; },
    readMonth: (y, m) => { reads.month += 1; return Promise.resolve(months.get(`${y}-${m}`) || null); },
    peekYear: () => null,
    readYear: () => Promise.resolve(null),
  };
  const added = [];
  const placed = [];
  const more = [];
  const drags = { start: 0, end: 0 };
  const cal = mountLibraryCalendar({
    doc,
    parent,
    timers,
    now: () => today.getTime() + 13 * 3600e3,
    storage,
    reader,
    loadDay: () => ({ rows: [] }),
    pagesOnBoard: () => new Set([dailyPageTitle(D(2026, 12, 2))]),
    dayCell: (p, card) => { const r = doc.createElement("div"); r.className = "row"; r.textContent = card.title || card.string || ""; p.append(r); return r; },
    startDrag: () => { drags.start += 1; },
    endDrag: () => { drags.end += 1; },
    onAddDay: (d) => added.push(d),
    onPlace: (choice) => placed.push(choice),
    onMoreOptions: (span) => more.push(span),
  });
  cal.show();
  const q = (sel) => parent.querySelector(sel);
  const cell = (key) => parent.querySelectorAll(".pxd-lcal__day").find((c) => c.dataset.key === key);
  const runTimers = () => { for (const job of pending.splice(0)) if (job.live) job.fn(); };
  const key = (k, init = {}) => stub.window.dispatchEvent({ type: "keydown", key: k, target: stub.document.activeElement, ...init });
  const focusGrid = () => { const grid = q(".pxd-lcal__grid"); grid.focus(); grid.dispatchEvent({ type: "focusin" }); return grid; };
  return { stub, restore, doc, parent, cal, q, cell, reads, added, placed, more, drags, storage, runTimers, pending, key, focusGrid, timersOn };
}

const decData = () => ({
  "2026-11": {
    year: 2026, month: 11, complete: true, readAt: 1,
    days: Object.fromEntries(Array.from({ length: 31 }, (_, i) => [i + 1, {
      title: dailyPageTitle(D(2026, 12, i + 1)),
      exists: i + 1 === 2 || i + 1 === 9,
      count: i + 1 === 9 ? 25 : i + 1 === 2 ? 3 : 0,
      rows: i + 1 === 2 ? [{ uid: "x1", string: "((x1))", text: "Seed the beds" }] : [],
      lines: i + 1 === 2 ? ["Seed the beds"] : [],
      created: i + 1 === 2 ? [{ uid: "g1", title: "Garden plan" }] : [],
      createdCount: i + 1 === 2 ? 1 : 0,
      edited: [], editedCount: 0,
    }])),
  },
});

test("L2 view: opens on today's month with today selected, marks drawn, the Heptabase-style head", () => {
  const f = calFor({ data: decData() });
  try {
    assert.equal(f.q(".pxd-lcal__title-text").textContent, "December 2026");
    assert.equal(f.q(".pxd-lcal__today").textContent, "Today");
    assert.ok(f.q(".pxd-lcal__split .pxd-lcal__fold"), "Today | ⌄ is one split button");
    assert.deepEqual(f.parent.querySelectorAll(".pxd-lcal__wd").map((w) => w.textContent), ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    const today = f.cell("2026-12-09");
    assert.ok(today.classList.contains("pxd-lcal__day--today"));
    assert.ok(today.classList.contains("pxd-lcal__day--sel"), "today is selected on open");
    assert.equal(today.dataset.level, "3");
    const second = f.cell("2026-12-02");
    assert.equal(second.dataset.level, "1");
    assert.ok(second.classList.contains("pxd-lcal__day--on"), "already on this board: ring");
    assert.equal(second.lastChild.textContent, "1", "one page created that day");
    assert.ok(f.cell("2026-11-30").classList.contains("pxd-lcal__day--out"));
    assert.equal(f.q(".pxd-lcal__day-weekday").textContent, "Wednesday", "two-line day heading");
    assert.equal(f.q(".pxd-lcal__day-title").textContent, "December 9th, 2026");
  } finally { f.cal.dispose(); f.restore(); }
});

test("L2 view: a click selects and lists a day's sections; nothing is written by looking", () => {
  const f = calFor({ data: decData() });
  try {
    f.cell("2026-12-02").click();
    assert.equal(f.q(".pxd-lcal__day-title").textContent, "December 2nd, 2026");
    assert.ok(f.q(".pxd-lcal__sec--page"));
    assert.ok(f.q(".pxd-lcal__sec--blocks"));
    assert.ok(f.q(".pxd-lcal__sec--created"));
    assert.equal(Boolean(f.q(".pxd-lcal__sec--edited")), false, "an empty section is left out");
    f.cell("2026-12-03").click();
    assert.match(f.q(".pxd-lcal__nothing").textContent, /Nothing on this day/);
    assert.deepEqual(f.added, []);
    assert.deepEqual(f.placed, []);
    f.q(".pxd-lcal__add-day").click();
    assert.deepEqual(f.added.map(ymd), [[2026, 12, 3]], "the add happens only when asked");
  } finally { f.cal.dispose(); f.restore(); }
});

test("L2 view: a dimmed neighbour-month day is still a day: clicking it moves to its month", () => {
  const f = calFor({ data: decData() });
  try {
    const reads = f.reads.month;
    f.cell("2026-11-30").click();
    assert.equal(f.q(".pxd-lcal__title-text").textContent, "November 2026");
    assert.deepEqual(ymd(f.cal.state().focus), [2026, 11, 30]);
    assert.ok(f.reads.month > reads, "the new month is read");
  } finally { f.cal.dispose(); f.restore(); }
});

test("L2 view: hover shows a preview after the delay from what is already read, with no read", () => {
  const f = calFor({ data: decData() });
  try {
    const reads = f.reads.month;
    const c = f.cell("2026-12-02");
    f.q(".pxd-lcal__grid").dispatchEvent({ type: "mouseover", target: c.firstChild });
    assert.equal(f.q(".pxd-lcal__tip").hidden, true, "not before the delay");
    assert.equal(f.pending.at(-1).ms, LCAL_HOVER_MS);
    f.runTimers();
    assert.equal(f.q(".pxd-lcal__tip").hidden, false);
    assert.match(f.q(".pxd-lcal__tip").textContent, /3 blocks/);
    assert.match(f.q(".pxd-lcal__tip").textContent, /Seed the beds/);
    assert.equal(f.reads.month, reads, "hover never reads Roam");
  } finally { f.cal.dispose(); f.restore(); }
});

test("L2 view: Shift-click makes a run; the foot bar places it with the remembered choices", () => {
  const storage = memStorage();
  writeCalChoices(storage, { layout: "grid", columns: 3, onlyNotes: true });
  const f = calFor({ data: decData(), storage });
  try {
    assert.equal(f.q(".pxd-lcal__foot").hidden, true);
    f.cell("2026-12-03").click();
    f.cell("2026-12-07").dispatchEvent({ type: "click", shiftKey: true });
    assert.equal(f.q(".pxd-lcal__foot").hidden, false);
    assert.equal(f.q(".pxd-lcal__count").textContent, "5 days");
    assert.equal(f.cell("2026-12-03").dataset.band, "start");
    assert.equal(f.cell("2026-12-05").dataset.band, "mid");
    assert.equal(f.cell("2026-12-07").dataset.band, "end");
    assert.equal(f.q(".pxd-lcal__notes-box").checked, true);
    assert.equal(f.q(".pxd-lcal__cols").classList.contains("pxd-input"), false, "a small number field, not the 220 px name field");
    assert.equal(f.q(".pxd-lcal__cols-wrap").hidden, false, "grid shows its columns");
    assert.match(f.q(".pxd-lcal__cols-wrap").textContent, /columns/);
    f.q(".pxd-lcal__place").click();
    assert.equal(f.placed.length, 1);
    assert.deepEqual(f.placed[0].days.map((d) => d.getDate()), [3, 4, 5, 6, 7]);
    assert.deepEqual([f.placed[0].layout, f.placed[0].columns, f.placed[0].onlyNotes], ["grid", 3, true]);
    f.parent.querySelectorAll(".pxd-lcal__seg-btn").find((b) => b.dataset.layout === "calendar").click();
    assert.equal(readCalChoices(storage).layout, "calendar", "a change is remembered for the Add menu dialog too");
    assert.equal(f.q(".pxd-lcal__cols-wrap").hidden, true, "calendar has no columns");
    f.q(".pxd-lcal__more").click();
    assert.deepEqual([ymd(f.more[0].start), ymd(f.more[0].end)], [[2026, 12, 3], [2026, 12, 7]]);
  } finally { f.cal.dispose(); f.restore(); }
});

test("L2 view: preset chips select their runs; a run over 92 days says only the first 92 are placed", () => {
  const f = calFor({ data: decData() });
  try {
    const chip = (id) => f.parent.querySelectorAll(".pxd-lcal__preset").find((b) => b.dataset.preset === id);
    chip("this-week").click();
    assert.equal(f.q(".pxd-lcal__count").textContent, "7 days");
    assert.ok(chip("this-week").classList.contains("pxd-lcal__preset--on"));
    chip("last-month").click();
    assert.equal(f.q(".pxd-lcal__count").textContent, "30 days");
    assert.equal(f.q(".pxd-lcal__title-text").textContent, "November 2026");
    chip("this-month").click();
    assert.equal(f.q(".pxd-lcal__count").textContent, "31 days");
    chip("last-7").click();
    assert.equal(f.q(".pxd-lcal__count").textContent, "7 days");
    const s = f.cal.state();
    assert.deepEqual([ymd(s.range.anchor), ymd(s.range.end)].sort(), [[2026, 12, 3], [2026, 12, 9]].sort());
    // A long Shift run: September 1st to today.
    f.cell("2026-12-09").click();
    f.q(".pxd-lcal__step").click();
    f.q(".pxd-lcal__step").click();
    f.q(".pxd-lcal__step").click();
    f.cell("2026-09-01").dispatchEvent({ type: "click", shiftKey: true });
    assert.match(f.q(".pxd-lcal__count").textContent, /100 days, first 92 placed/);
  } finally { f.cal.dispose(); f.restore(); }
});

test("L2 view: the Sunday switch on the weekday row is shared with the dialog", () => {
  const storage = memStorage();
  const f = calFor({ data: decData(), storage });
  try {
    f.q(".pxd-lcal__wk").click();
    assert.equal(f.parent.querySelectorAll(".pxd-lcal__wd")[0].textContent, "Sun");
    assert.equal(readCalChoices(storage).weekStart, 0);
    assert.equal(f.parent.querySelectorAll(".pxd-lcal__day")[0].dataset.key, "2026-11-29");
  } finally { f.cal.dispose(); f.restore(); }
});

test("L2 dialog: the Add menu's Calendar dialog opens with the remembered choices, a given range, and saves changes", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const storage = memStorage();
    writeCalChoices(storage, { layout: "grid", columns: 5, onlyNotes: true, weekStart: 0 });
    let got = null;
    const dlg = openCalendarDialog(stub.document, { today: WED, storage, range: { start: D(2026, 12, 2), end: D(2026, 12, 4) }, onInsert: (c) => { got = c; } });
    stub.document.body.append(dlg.el);
    const q = (s) => dlg.el.querySelector(s);
    dlg.focus();
    assert.equal(stub.document.activeElement === q(".pxd-cal__start"), true, "a given range focuses the start date, so Escape reaches the dialog");
    assert.equal(q(".pxd-cal__layout-grid").checked, true);
    assert.equal(q(".pxd-cal__columns").value, "5");
    assert.equal(q(".pxd-cal__only-notes").checked, true);
    assert.equal(q(".pxd-cal__sunday").checked, true);
    assert.equal(q(".pxd-cal__summary").textContent, "3 days");
    q(".pxd-cal__only-notes").checked = false;
    q(".pxd-cal__only-notes").dispatchEvent({ type: "change" });
    assert.equal(readCalChoices(storage).onlyNotes, false, "changed in the dialog, remembered for the calendar");
    q(".pxd-cal__insert").click();
    assert.deepEqual([got.days.length, got.layout, got.columns, got.weekStart], [3, "grid", 5, 0]);
    dlg.close();
  } finally { restore(); }
});

test("L2 view: the split button's chevron folds to the week strip; prev and next then step by week", () => {
  const f = calFor({ data: decData() });
  try {
    f.q(".pxd-lcal__fold").click();
    assert.equal(f.cal.state().folded, true);
    assert.ok(f.parent.firstChild.classList.contains("pxd-lcal--folded"));
    assert.equal(f.q(".pxd-lcal__fold").getAttribute("aria-label"), "Show the whole month");
    f.parent.querySelectorAll(".pxd-lcal__step")[1].click();
    assert.deepEqual(ymd(f.cal.state().focus), [2026, 12, 16]);
    f.parent.querySelectorAll(".pxd-lcal__step")[0].click();
    f.parent.querySelectorAll(".pxd-lcal__step")[0].click();
    assert.deepEqual(ymd(f.cal.state().focus), [2026, 12, 2]);
    f.q(".pxd-lcal__title").click();
    assert.equal(f.cal.state().folded, false, "the title unfolds too");
    f.parent.querySelectorAll(".pxd-lcal__step")[1].click();
    assert.equal(f.q(".pxd-lcal__title-text").textContent, "January 2027", "unfolded, they step by month");
    f.q(".pxd-lcal__today").click();
    assert.equal(f.q(".pxd-lcal__title-text").textContent, "December 2026");
    assert.deepEqual(ymd(f.cal.state().focus), [2026, 12, 9]);
    f.parent.querySelectorAll(".pxd-lcal__step")[0].click();
    assert.equal(f.q(".pxd-lcal__title-text").textContent, "November 2026");
    f.q(".pxd-lcal__fold").click();
    assert.equal(f.q(".pxd-lcal__title-text").textContent, "Dec 7 – 13, 2026", "folding from another month names the selected day's week");
  } finally { f.cal.dispose(); f.restore(); }
});

test("L2 view: scrolling a day's cards folds the month once; the year view opens from the title", () => {
  const f = calFor({ data: decData() });
  try {
    const list = f.q(".pxd-lcal__list");
    list.scrollTop = 10;
    list.dispatchEvent({ type: "scroll" });
    assert.equal(f.cal.state().folded, false);
    list.scrollTop = 80;
    list.dispatchEvent({ type: "scroll" });
    assert.equal(f.cal.state().folded, true);
    f.q(".pxd-lcal__title").click();
    f.q(".pxd-lcal__title").click();
    assert.equal(f.cal.state().mode, "year");
    assert.equal(f.q(".pxd-lcal__year").hidden, false, "the twelve months are shown");
    assert.equal(f.parent.querySelectorAll(".pxd-lcal__ym").length, 12);
    f.parent.querySelectorAll(".pxd-lcal__ym")[2].click();
    assert.equal(f.q(".pxd-lcal__title-text").textContent, "March 2026");
    assert.equal(f.q(".pxd-lcal__year").hidden, true, "and hidden again in the month");
  } finally { f.cal.dispose(); f.restore(); }
});

test("L2 view: keys in the grid move, extend, add and clear; Roam never sees them", () => {
  const f = calFor({ data: decData() });
  try {
    const roamSaw = [];
    f.stub.document.addEventListener("keydown", (ev) => roamSaw.push(ev.key));
    f.focusGrid();
    let ev = f.key("ArrowRight");
    assert.equal(ev.propagationStopped, true);
    assert.equal(ev.defaultPrevented, true);
    assert.deepEqual(ymd(f.cal.state().focus), [2026, 12, 10]);
    f.key("ArrowDown");
    assert.deepEqual(ymd(f.cal.state().focus), [2026, 12, 17]);
    f.key("ArrowUp");
    f.key("ArrowLeft");
    assert.deepEqual(ymd(f.cal.state().focus), [2026, 12, 9]);
    f.key("PageUp");
    assert.deepEqual(ymd(f.cal.state().focus), [2026, 11, 9]);
    f.key("PageDown");
    f.key("PageDown");
    assert.deepEqual(ymd(f.cal.state().focus), [2027, 1, 9]);
    f.key("t");
    assert.deepEqual(ymd(f.cal.state().focus), [2026, 12, 9]);
    f.key("ArrowLeft");
    f.key("Home");
    assert.deepEqual(ymd(f.cal.state().focus), [2026, 12, 9]);
    f.key("ArrowRight", { shiftKey: true });
    f.key("ArrowRight", { shiftKey: true });
    assert.equal(f.q(".pxd-lcal__count").textContent, "3 days");
    f.key("Enter");
    assert.equal(f.placed.length, 1, "Enter places the run");
    f.key("Escape");
    assert.equal(rangeSpan(f.cal.state().range).multi, false, "Escape clears the run first");
    f.key("Enter");
    assert.deepEqual(f.added.map(ymd), [[2026, 12, 11]], "Enter adds the focused day");
    f.key("x");
    f.key("Escape");
    assert.equal(f.stub.document.activeElement === f.q(".pxd-lcal__grid"), false, "then Escape leaves the grid");
    assert.deepEqual(roamSaw, []);
  } finally { f.cal.dispose(); f.restore(); }
});

test("L2 view: a drag that stays in the grid only selects; leaving it carries the run to the board", () => {
  const f = calFor({ data: decData() });
  try {
    const data = {};
    const dt = { types: [], setData(k, v) { data[k] = v; this.types.push(k); }, effectAllowed: "" };
    const grid = f.q(".pxd-lcal__grid");
    f.cell("2026-12-07").dispatchEvent({ type: "dragstart", dataTransfer: dt });
    assert.equal(data[CARD_MIME], "[[December 7th, 2026]]");
    assert.equal(f.drags.start, 1);
    f.cell("2026-12-10").dispatchEvent({ type: "dragover", dataTransfer: dt });
    assert.equal(f.q(".pxd-lcal__count").textContent, "4 days");
    assert.equal(daysDrag().days.length, 4, "the run as swept so far");
    assert.equal(daysFromTransfer({ types: [CARD_MIME, DAYS_MIME] }).days.length, 4);
    assert.equal(daysFromTransfer({ types: [CARD_MIME] }), null, "a plain card drag is not a run");
    f.cell("2026-12-10").dispatchEvent({ type: "drop", dataTransfer: dt });
    f.cell("2026-12-10").dispatchEvent({ type: "dragend", dataTransfer: dt });
    assert.equal(f.drags.end, 1);
    assert.equal(daysDrag(), null);
    assert.deepEqual(f.placed, [], "released in the grid: selection only");
    assert.equal(f.q(".pxd-lcal__count").textContent, "4 days");
    assert.ok(grid);
  } finally { endDaysDrag(); f.cal.dispose(); f.restore(); }
});

test("L2 board: a run dropped on the board goes through the Calendar insert at the drop spot", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const board = buildBoard({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Empty}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [] });
  const calls = [];
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(),
    on() { return () => {}; }, release() {},
    addDailyCardsAt: async (args) => { calls.push(args); return { made: [], existing: [] }; },
  };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined } });
  try {
    stub.flushFrames();
    beginDaysDrag({ days: [D(2026, 12, 7), D(2026, 12, 8), D(2026, 12, 9)], layout: "grid", columns: 2, onlyNotes: false, weekStart: 1 });
    const dt = { types: [CARD_MIME, DAYS_MIME, "text/plain"], files: [], items: [], getData: (k) => (k === CARD_MIME || k === "text/plain" ? "[[December 7th, 2026]]" : k === DAYS_MIME ? "3" : "") };
    view.root.dispatchEvent({ type: "drop", dataTransfer: dt, clientX: 100, clientY: 80 });
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].days.map((d) => d.getDate()), [7, 8, 9]);
    assert.deepEqual([calls[0].layout, calls[0].columns, calls[0].weekStart], ["grid", 2, 1]);
    assert.equal(daysDrag(), null, "the run is used once");
    assert.deepEqual(fake.writesLog(), [], "no single-day card was written instead");
  } finally { endDaysDrag(); view.dispose(); restore(); }
});

test("L2 keys: anything inside the calendar counts as text entry for the board's shortcuts", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const wrap = stub.document.createElement("div");
    wrap.className = "pxd-lcal";
    const btn = stub.document.createElement("button");
    wrap.append(btn);
    stub.document.body.append(wrap);
    assert.equal(isTextEntryTarget(btn), true);
    assert.equal(isTextEntryTarget(wrap), true);
  } finally { restore(); }
});

// ---- On board, once per task ----------------------------------------------------------------------------------------

test("L2 on board: sixty asks in one task walk the board once; a new card is seen at once, an edit after the task", async () => {
  const { createOnBoard } = await import("../src/model/on-board.js");
  let walks = 0;
  class CountingMap extends Map { values() { walks += 1; return super.values(); } }
  const items = new CountingMap();
  for (let i = 0; i < 1500; i += 1) items.set(`u${i}`, { uid: `u${i}`, string: `[[Page ${i}]]`, target: { kind: "page", title: `Page ${i}` } });
  items.set("b1", { uid: "b1", string: "((x1))", target: { kind: "block", uid: "x1" } });
  const board = { items };
  const queued = [];
  const isOnBoard = createOnBoard(() => board, { defer: (fn) => queued.push(fn) });
  let hits = 0;
  for (let i = 0; i < 60; i += 1) if (isOnBoard(`[[Page ${i * 20}]] `)) hits += 1;
  assert.equal(hits, 60);
  assert.equal(walks, 1, "one walk for the whole render");
  assert.equal(isOnBoard("((x1))"), true, "a block card by its ref");
  assert.equal(isOnBoard("[[Not here]]"), false);
  items.set("new", { uid: "new", string: "[[Fresh]]", target: { kind: "page", title: "Fresh" } });
  assert.equal(isOnBoard("[[Fresh]]"), true, "a card added in the same task is seen");
  items.get("u0").string = "[[Renamed]]";
  items.get("u0").target = { kind: "page", title: "Renamed" };
  queued.splice(0).forEach((fn) => fn());
  assert.equal(isOnBoard("[[Renamed]]"), true, "after the task the set is gathered again");
  assert.equal(isOnBoard(""), false);
  assert.equal(createOnBoard(() => null)("[[Page 1]]"), false);
});
