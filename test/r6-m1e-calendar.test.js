// R6 M1-e: Journal ▸ Pick a day…, and Calendar… (a range of daily-page cards as a grid or a Monday-first calendar).
import { test } from "node:test";
import assert from "node:assert/strict";
import { CAL_GAP, CAL_MAX_DAYS, CAL_MONTH_GAP, daysLayout, followUidFor, presetRange, rangeDays } from "../src/model/calendar-plan.js";
import { dailyPageTitle } from "../src/model/schema.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { mountM1 } from "./fixtures/r6-m1-mount.js";

const D = (y, m, d) => new Date(y, m - 1, d);
const ymd = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()];
const WED = D(2026, 12, 9);

test("M1-e model: the four presets, the 92-day cap and the follow source a range can keep", () => {
  const r = (id) => { const x = presetRange(id, WED); return [ymd(x.start), ymd(x.end)]; };
  assert.deepEqual(r("this-week"), [[2026, 12, 7], [2026, 12, 13]], "Monday to Sunday");
  assert.deepEqual(r("last-7"), [[2026, 12, 3], [2026, 12, 9]]);
  assert.deepEqual(r("this-month"), [[2026, 12, 1], [2026, 12, 31]]);
  assert.deepEqual(r("last-month"), [[2026, 11, 1], [2026, 11, 30]]);
  const long = rangeDays(D(2026, 1, 1), D(2026, 4, 30));
  assert.equal(long.days.length, CAL_MAX_DAYS);
  assert.equal(long.capped, true);
  assert.equal(long.total, 120);
  assert.deepEqual(rangeDays(D(2026, 1, 3), D(2026, 1, 1)).days.map(ymd), [[2026, 1, 1], [2026, 1, 2], [2026, 1, 3]], "either order");
  assert.equal(followUidFor({ preset: "this-week", today: WED }), "week");
  assert.equal(followUidFor({ start: D(2026, 12, 3), end: WED, today: WED }), "days-7");
  assert.equal(followUidFor({ start: D(2026, 11, 1), end: D(2026, 11, 30), today: WED }), "", "a range that ends before today cannot follow");
});

test("M1-e model: grid rows by the column count; calendar puts each day in its weekday column with a gap between months", () => {
  const size = { w: 100, h: 50 };
  const days = rangeDays(D(2026, 11, 28), D(2026, 12, 2)).days;
  const grid = daysLayout(days, { layout: "grid", columns: 3, at: { x: 10, y: 20 }, size });
  assert.deepEqual(grid.map((p) => [p.x, p.y]), [[10, 20], [134, 20], [258, 20], [10, 94], [134, 94]]);
  const cal = daysLayout(days, { layout: "calendar", at: { x: 0, y: 0 }, size });
  // November 2026 starts on a Sunday: the 28th (Sat) and 29th (Sun) are in week row 4, the 30th (Mon) in row 5.
  const stepX = size.w + CAL_GAP;
  const stepY = size.h + CAL_GAP;
  assert.deepEqual(cal.slice(0, 3).map((p) => [p.x / stepX, p.y / stepY]), [[5, 4], [6, 4], [0, 5]]);
  // December starts below November's six week rows plus the month gap; the 1st is a Tuesday.
  const decTop = 6 * stepY - CAL_GAP + CAL_MONTH_GAP;
  assert.deepEqual(cal.slice(3).map((p) => [p.x / stepX, p.y]), [[1, decTop], [2, decTop]]);
});

test("M1-e session: 60 daily cards land in one write and one undo removes them all; a day already on the board is kept", async () => {
  resetSessions();
  const fake = createFakeRoam();
  fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const first = dailyPageTitle(D(2026, 1, 1));
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [{ uid: "have0001", string: `[[${first}]]`, props: { plexus: { x: -900, y: 0 } } }] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  const days = rangeDays(D(2026, 1, 1), D(2026, 3, 1)).days;
  assert.equal(days.length, 60);
  const res = await session.addDailyCardsAt({ days, layout: "calendar", at: { x: 0, y: 0 } });
  await fake.flush();
  assert.equal(res.made.length, 59);
  assert.deepEqual(res.existing, ["have0001"]);
  assert.equal(fake.block(res.made[0]).string, `[[${dailyPageTitle(D(2026, 1, 2))}]]`);
  await session.undo();
  await fake.flush();
  for (const id of res.made) assert.equal(fake.block(id) ?? null, null, `undo removed ${id}`);
  assert.ok(fake.block("have0001"), "the card that was there stays");
  session.release?.();
  resetSessions();
});

const calDialog = (m) => m.root.querySelector(".pxd-cal");
const q = (m, sel) => calDialog(m).querySelector(sel);
const preset = (m, id) => calDialog(m).querySelectorAll(".pxd-cal__preset").find((b) => b.dataset.preset === id);

test("M1-e view: Calendar… opens a dialog; Insert sends the range and layout at the menu point, selects and fits", async () => {
  const sent = [];
  const m = mountM1({
    session: {
      addDailyCardsAt: (arg) => { sent.push(arg); return Promise.resolve({ made: arg.days.map((_, i) => `cal${i}`), existing: [] }); },
    },
  });
  try {
    m.openCanvasMenu(600, 300);
    assert.ok(m.row("add-calendar"), "the Add menu lists Calendar…");
    m.pick("add-calendar");
    assert.ok(calDialog(m), "a dialog opens");
    assert.equal(sent.length, 0, "opening writes nothing");
    preset(m, "last-7").click();
    assert.equal(q(m, ".pxd-cal__summary").textContent, "7 days");
    const grid = q(m, ".pxd-cal__layout-grid");
    grid.checked = true;
    m.stub.dispatch(grid, "change");
    const cols = q(m, ".pxd-cal__columns");
    cols.value = "4";
    m.stub.dispatch(cols, "input");
    q(m, ".pxd-cal__insert").click();
    await m.settle(4);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].days.length, 7);
    assert.equal(sent[0].layout, "grid");
    assert.equal(sent[0].columns, 4);
    assert.ok(Number.isFinite(sent[0].at.x) && Number.isFinite(sent[0].at.y), "placed at the menu point");
    assert.equal(calDialog(m), null, "the dialog closes");
    assert.deepEqual(m.view.controller.getSelection().items, sent[0].days.map((_, i) => `cal${i}`));
  } finally { m.done(); }
});

test("M1-e view: Only days with notes asks once and drops empty days", async () => {
  const sent = [];
  const asked = [];
  const follows = [];
  const m = mountM1({
    host: { daysWithNotes: (titles) => { asked.push(titles); return [titles[1], titles[3]]; } },
    session: {
      addDailyCardsAt: (arg) => { sent.push(arg); return Promise.resolve({ made: ["c1", "c2"], existing: [] }); },
      followSource: (args) => { follows.push(args); return Promise.resolve(true); },
    },
  });
  try {
    m.openCanvasMenu(600, 300);
    m.pick("add-calendar");
    preset(m, "this-week").click();
    const notes = q(m, ".pxd-cal__only-notes");
    notes.checked = true;
    m.stub.dispatch(notes, "change");
    assert.equal(asked.length, 0, "nothing is read before Insert");
    q(m, ".pxd-cal__insert").click();
    await m.settle(6);
    assert.equal(asked.length, 1, "one query, on Insert");
    assert.equal(asked[0].length, 7);
    assert.equal(sent[0].days.length, 2, "only the days with notes");
    assert.equal(follows.length, 0);
  } finally { m.done(); }
});

test("M1-e view: Keep up to date follows the journals in place of one-time cards; a past month cannot", async () => {
  const sent = [];
  const follows = [];
  const m = mountM1({
    session: {
      addDailyCardsAt: (arg) => { sent.push(arg); return Promise.resolve({ made: [], existing: [] }); },
      followSource: (args) => { follows.push(args); return Promise.resolve(true); },
    },
  });
  try {
    m.openCanvasMenu(600, 300);
    m.pick("add-calendar");
    const follow = q(m, ".pxd-cal__follow");
    preset(m, "last-month").click();
    assert.equal(follow.disabled, true, "last month cannot be followed");
    preset(m, "last-7").click();
    assert.equal(follow.disabled, false, "the last 7 days can");
    follow.checked = true;
    m.stub.dispatch(follow, "change");
    q(m, ".pxd-cal__insert").click();
    await m.settle(6);
    assert.equal(sent.length, 0, "no one-time cards");
    assert.deepEqual(follows.map((f) => [f.kind, f.uid]), [["journals", "days-7"]]);
  } finally { m.done(); }
});

test("M1-e view: Journal ▸ Pick a day… adds one daily page", async () => {
  const m = mountM1();
  try {
    m.openCanvasMenu(600, 300);
    m.pick("pick-day");
    assert.ok(calDialog(m), "the day picker opens");
    assert.equal(q(m, ".pxd-cal__layout").hidden, true);
    const input = q(m, ".pxd-cal__start");
    input.value = "2026-03-04";
    m.stub.dispatch(input, "input");
    q(m, ".pxd-cal__insert").click();
    await m.settle(3);
    const call = m.calls.find((c) => c[0] === "addDailyCards");
    assert.ok(call, "addDailyCards ran");
    assert.deepEqual(call[1].map(ymd), [[2026, 3, 4]]);
  } finally { m.done(); }
});
