// R8 M1-a: the counts on the open map follow the graph. A pass reads the page stamps of the drawn tiles and counts again
// only the boards whose page took a write; it runs in the background budget, never while the map is hidden, the window
// is not visible or a gesture runs, and stops when the map closes. M1-b item 2: every unfold chip shows its count once
// read. Made-up boards only.
import test from "node:test";
import assert from "node:assert/strict";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createAtlasView } from "../src/view/atlas-view.js";
import { createAtlasIndex } from "../src/model/atlas-index.js";
import { createAtlasRecount, RECOUNT_EVERY_MS } from "../src/model/atlas-recount.js";

const props = (plexus) => ({ ":plexus": Object.fromEntries(Object.entries(plexus).map(([k, v]) => [`:${k}`, v])) });
const card = (uid, order) => ({ ":block/uid": uid, ":block/string": `Card ${uid}`, ":block/order": order });
const KIDS = 10;
const kidUid = (i) => `rcKid${String(i).padStart(4, "0")}`;

// One page, one root board holding KIDS boards; each board holds cards. `write(uid, n)` types n cards under a board
// the way Roam does it outside the map: the page's stamp moves, the board block's own edit time does not.
function rig() {
  const page = { ":block/uid": "rcPage001", ":node/title": "Garden", ":page/edit-time": 100, ":page/edit-nonce": "n100" };
  const tops = new Map();
  const rootTop = { ":block/uid": "rcRoot001", ":block/string": "{{[[diagram]]:Root}}", ":block/props": props({ v: 2 }), ":block/children": [card("rcRootC01", 0)] };
  for (let i = 0; i < KIDS; i += 1) {
    rootTop[":block/children"].push({ ":block/uid": kidUid(i), ":block/string": `{{[[diagram]]:Kid ${i}}}`, ":block/order": i + 1, ":block/props": props({ v: 2 }) });
    tops.set(kidUid(i), { ":block/uid": kidUid(i), ":block/string": `{{[[diagram]]:Kid ${i}}}`, ":block/props": props({ v: 2 }), ":block/children": [card(`rcK${i}c0001`, 0), card(`rcK${i}c0002`, 1)] });
  }
  tops.set("rcRoot001", rootTop);
  const pageNow = () => ({ ...page });
  const rootLink = () => ({ ":block/uid": "rcRoot001", ":block/string": "{{[[diagram]]:Root}}", ":block/order": 0, ":block/_children": [pageNow()] });
  const rows = () => {
    const out = [{ ":block/uid": "rcRoot001", ":block/string": "{{[[diagram]]:Root}}", ":block/order": 0, ":create/time": 1, ":edit/time": 2, ":block/props": props({ v: 2 }), ":block/_children": [pageNow()] }];
    for (let i = 0; i < KIDS; i += 1) {
      out.push({ ":block/uid": kidUid(i), ":block/string": `{{[[diagram]]:Kid ${i}}}`, ":block/order": i + 1, ":create/time": 1, ":edit/time": 2, ":block/props": props({ v: 2 }), ":block/_children": [rootLink()] });
    }
    return out;
  };
  const calls = { stamps: 0, tops: [], list: 0 };
  const host = {
    listDiagramBlocks: () => { calls.list += 1; return rows(); },
    pullDiagramRows: () => [],
    scanDiagramUids: async () => [],
    pullBoardTop: (uid) => { calls.tops.push(uid); const t = tops.get(uid); return t ? JSON.parse(JSON.stringify(t)) : null; },
    pullBoardMembers: (uids) => uids.map((u) => ({ ":block/uid": u, ":block/children": [] })),
    pullBoardSections: (uids) => uids.map((u) => ({ ":block/uid": u, ":block/children": [] })),
    pullPageStamps: (uids) => { calls.stamps += 1; return uids.includes(page[":block/uid"]) ? [pageNow()] : []; },
    pullNative: () => null,
  };
  const write = (uid, n) => {
    const kids = tops.get(uid)[":block/children"];
    for (let i = 0; i < n; i += 1) kids.push(card(`${uid}x${kids.length}`, kids.length));
    page[":page/edit-time"] += 1;
    page[":page/edit-nonce"] = `n${page[":page/edit-time"]}`;
  };
  return { host, calls, write, tops };
}

function manualTimers() {
  const queue = [];
  return {
    idle(fn) { const job = { fn, live: true }; queue.push(job); return () => { job.live = false; }; },
    task(fn) { return this.idle(fn); },
    runAll(max = 2000) { let n = 0; while (queue.length && n < max) { const job = queue.shift(); if (job.live) job.fn(); n += 1; } return n; },
  };
}

// The shared budget stand-in: run(part) parts run only when the test says so.
function manualBudget() {
  const jobs = [];
  return {
    jobs,
    run(part) { const job = { part, live: true }; jobs.push(job); return () => { job.live = false; }; },
    drain(max = 500) {
      let n = 0;
      while (jobs.length && n < max) {
        const job = jobs[0];
        n += 1;
        if (!job.live) { jobs.shift(); continue; }
        const res = job.part({ timeRemaining: () => 10, didTimeout: false });
        if (res === true) jobs.shift();
      }
      return n;
    },
  };
}

async function setup({ flags = { atlasMotion: false } } = {}) {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  const doc = stub.document;
  const mount = doc.createElement("div");
  doc.body.append(mount);
  const r = rig();
  const timers = manualTimers();
  const index = createAtlasIndex({ host: r.host, timers, now: () => 0 });
  const budget = manualBudget();
  const flush = () => new Promise((res) => setTimeout(res, 0));
  const settle = async () => { for (let i = 0; i < 6; i += 1) { timers.runAll(); await flush(); } };
  index.refresh();
  await settle();
  // R8 M1-e2: the view's clock is the test's (the stub window has no performance.now, so the view fell back to
  // Date.now and the typing quiet gap ran on the wall clock).
  let clockMs = 1000;
  stub.window.performance = { now: () => clockMs };
  const advance = (ms) => { clockMs += ms; };
  const view = createAtlasView({
    doc, win: stub.window, mount, index, budget,
    insets: () => ({ top: 40, right: 0, bottom: 0, left: 0 }),
    watchInsets: () => () => {},
    getRecent: () => [],
    flags,
    onClose: () => {},
  });
  const root = mount.querySelector(".pxd-atlas");
  const canvas = root.querySelector(".pxd-atlas__canvas");
  const fire = (target, type, init = {}) => stub.dispatch(target, type, { button: 0, ...init });
  const at = (rr, fx = 0.5, fy = 0.5) => ({ clientX: rr.left + rr.x + rr.w * fx, clientY: rr.top + rr.y + rr.h * fy });
  const click = (rr) => { fire(canvas, "pointerdown", at(rr)); fire(canvas, "pointerup", at(rr)); };
  view.show({ level: "Garden" });
  stub.flushFrames();
  // The map's own reads (refresh on open, thumbnails of the drawn tiles, a first pass) finish first.
  for (let i = 0; i < 4; i += 1) { stub.flushTimers(); budget.drain(); await settle(); stub.flushFrames(); }
  // One recount pass: the pass timer fires, then its budget parts run, then the index's emits paint.
  const pass = async () => {
    stub.flushTimers();
    budget.drain();
    await settle();
    stub.flushFrames();
  };
  const chip = (uid) => [...root.querySelectorAll(".pxd-atlas__unfold-chip")].find((c) => c.dataset.uid === uid) || null;
  const chipCount = (uid) => chip(uid)?.querySelector(".pxd-atlas__unfold-cards")?.textContent ?? null;
  const unfoldNow = () => { click(view.nestChipScreenRect("rcRoot001", "more")); return root.querySelector(".pxd-atlas__unfold"); };
  return { stub, restore, doc, root, canvas, view, index, budget, timers, settle, pass, chip, chipCount, unfoldNow, fire, advance, ...r };
}

test("M1-a: a write elsewhere reaches the open map's counts without reopening it, the chip text in place", async () => {
  const t = await setup();
  try {
    assert.ok(t.unfoldNow(), "the root tile unfolds");
    await t.settle();
    t.stub.flushFrames();
    assert.equal(t.index.get(kidUid(1)).cards, 2);
    assert.equal(t.chipCount(kidUid(1)), "2");
    const el = t.chip(kidUid(1));
    t.write(kidUid(1), 3);
    await t.pass();
    assert.equal(t.index.get(kidUid(1)).cards, 5, "the index holds the new count");
    assert.equal(t.chipCount(kidUid(1)), "5", "the unfold chip says it");
    assert.equal(t.chip(kidUid(1)) === el, true, "the same chip element: text only, nothing rebuilt");
    assert.ok(t.root.querySelector(".pxd-atlas__unfold"), "still unfolded");
    // A pass with no write reads one stamp and nothing else.
    const tops = t.calls.tops.length;
    await t.pass();
    assert.equal(t.calls.tops.length, tops, "no board read when no page stamp moved");
  } finally { t.view.destroy(); t.restore(); }
});

test("M1-a: the tile count follows a write elsewhere (the index entry the tile footer draws from)", async () => {
  const t = await setup();
  try {
    assert.equal(t.index.get("rcRoot001").cards, 1);
    t.tops.get("rcRoot001")[":block/children"].push(card("rcRootC02", 99));
    t.write(kidUid(0), 0);
    await t.pass();
    assert.equal(t.index.get("rcRoot001").cards, 2);
  } finally { t.view.destroy(); t.restore(); }
});

test("M1-a: nothing runs while the window is hidden or after the map closes; showing the window again counts at once", async () => {
  const t = await setup();
  try {
    t.doc.visibilityState = "hidden";
    const stamps = t.calls.stamps;
    t.write(kidUid(2), 4);
    await t.pass();
    await t.pass();
    assert.equal(t.calls.stamps, stamps, "no stamp read while hidden");
    assert.equal(t.index.get(kidUid(2)).cards, 2);
    t.doc.visibilityState = "visible";
    t.stub.dispatch(t.doc, "visibilitychange", {});
    await t.pass();
    assert.equal(t.index.get(kidUid(2)).cards, 6, "back in view: counted");
    t.view.hide();
    const after = t.calls.stamps;
    t.write(kidUid(3), 2);
    for (let i = 0; i < 3; i += 1) await t.pass();
    assert.equal(t.calls.stamps, after, "closed: no pass");
    assert.equal(t.budget.jobs.filter((j) => j.live).length, 0, "no budget job left");
    assert.equal(t.stub.flushTimers(), 0, "no timer left armed by the recount");
  } finally { t.view.destroy(); t.restore(); }
});

test("M1-a: a pan in progress and typing in the search defer the pass; it runs once they end", async () => {
  const t = await setup();
  try {
    const stamps = t.calls.stamps;
    t.write(kidUid(4), 1);
    t.fire(t.canvas, "pointerdown", { clientX: 700, clientY: 600 });
    t.fire(t.stub.window, "pointermove", { clientX: 760, clientY: 640, buttons: 1 });
    await t.pass();
    assert.equal(t.calls.stamps, stamps, "deferred during the pan");
    t.fire(t.stub.window, "pointerup", { clientX: 760, clientY: 640 });
    t.stub.flushFrames();
    await t.pass();
    assert.equal(t.index.get(kidUid(4)).cards, 3, "counted after the pan");
    const search = t.root.querySelector(".pxd-atlas__search input, input.pxd-atlas__search");
    assert.ok(search, "the map has a search field");
    const before = t.calls.stamps;
    t.write(kidUid(5), 1);
    t.stub.dispatch(search, "input", {});
    // A runner that stalls between the key and the pass (GC, a loaded CI box): the wall clock jumps, the map's does not.
    const realNow = Date.now;
    Date.now = () => realNow() + 5000;
    try { await t.pass(); } finally { Date.now = realNow; }
    assert.equal(t.calls.stamps, before, "deferred while the search is typed in");
    t.advance(1600);
    await t.pass();
    await t.pass();
    assert.ok(t.calls.stamps > before, "counted once typing has been quiet for 1.5 s");
    assert.equal(t.index.get(kidUid(5)).cards, 3);
  } finally { t.view.destroy(); t.restore(); }
});

test("M1-b: every unfold chip shows its count once its board is read, also past the chips the tile draws", async () => {
  const t = await setup();
  try {
    // Drop what the index read for the last two boards, as if the tile never asked for them.
    t.index.touch(kidUid(8));
    t.index.touch(kidUid(9));
    const box = t.unfoldNow();
    assert.ok(box);
    await t.settle();
    t.stub.flushFrames();
    const chips = [...t.root.querySelectorAll(".pxd-atlas__unfold-chip")];
    assert.equal(chips.length, KIDS);
    const without = chips.filter((c) => !c.querySelector(".pxd-atlas__unfold-cards")).map((c) => c.dataset.uid);
    assert.deepEqual(without, [], "no chip without a count once the reads are done");
  } finally { t.view.destroy(); t.restore(); }
});

test("M1-a recount: a pass reads only boards whose page stamp moved, and resumes the ones a deferral cut off", () => {
  const entries = new Map([["a", { uid: "a", pageUid: "p1", pageStamp: "1:x" }], ["b", { uid: "b", pageUid: "p2", pageStamp: "1:y" }]]);
  let stamps = new Map([["p1", "1:x"], ["p2", "1:y"]]);
  const counted = [];
  const index = {
    get: (u) => entries.get(u) || null,
    pageStamps: () => stamps,
    recount: (u) => { let n = 0; return () => { n += 1; if (n === 2) { counted.push(u); return true; } return false; }; },
  };
  const budget = manualBudget();
  const fired = [];
  let ok = true;
  const rc = createAtlasRecount({ index, budget, later: (fn, ms) => { fired.push({ fn, ms }); return fired.length; }, cancel: () => {}, drawn: () => ["a", "b"], ready: () => ok });
  rc.start();
  assert.equal(fired[0].ms, RECOUNT_EVERY_MS);
  fired.shift().fn();
  budget.drain();
  assert.deepEqual(counted, [], "no stamp moved");
  stamps = new Map([["p1", "2:z"], ["p2", "1:y"]]);
  fired.shift().fn();
  // Cut off after the stamp read: the board stays to count at the next pass.
  budget.jobs[0].part({ timeRemaining: () => 10 });
  ok = false;
  budget.drain();
  assert.deepEqual(counted, []);
  ok = true;
  fired.shift().fn();
  budget.drain();
  assert.deepEqual(counted, ["a"], "counted at the next pass");
  fired.shift().fn();
  budget.drain();
  assert.deepEqual(counted, ["a"], "and only once");
  rc.stop();
  assert.equal(rc.running(), false);
});

test("M1-a recount: the thumbnail keeps its section members while the board is counted again (no flash)", async () => {
  const timers = manualTimers();
  const section = { ":block/uid": "rcSect001", ":block/string": "Group", ":block/order": 0, ":block/props": props({ type: "section", x: 0, y: 0, w: 400, h: 300 }) };
  const top = { ":block/uid": "rcBoard01", ":block/string": "{{[[diagram]]:B}}", ":block/props": props({ v: 2 }), ":block/children": [section] };
  const members = [1, 2, 3].map((i) => ({ ":block/uid": `rcMem000${i}`, ":block/string": `M${i}`, ":block/order": i, ":block/props": props({ x: i * 50, y: 20, w: 40, h: 30 }) }));
  const page = { ":block/uid": "rcPage002", ":node/title": "Made Up", ":page/edit-time": 1 };
  const host = {
    listDiagramBlocks: () => [{ ":block/uid": "rcBoard01", ":block/string": "{{[[diagram]]:B}}", ":block/order": 0, ":edit/time": 1, ":create/time": 1, ":block/props": props({ v: 2 }), ":block/_children": [{ ...page }] }],
    pullDiagramRows: () => [],
    scanDiagramUids: async () => [],
    pullBoardTop: () => JSON.parse(JSON.stringify(top)),
    pullBoardMembers: (uids) => uids.map((u) => ({ ":block/uid": u, ":block/children": u === "rcSect001" ? members : [] })),
    pullBoardSections: (uids) => uids.map((u) => ({ ":block/uid": u, ":block/children": u === "rcSect001" ? members : [] })),
    pullNative: () => null,
  };
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  const flush = () => new Promise((r) => setTimeout(r, 0));
  index.refresh();
  for (let i = 0; i < 4; i += 1) { timers.runAll(); await flush(); }
  index.ensureMinis(["rcBoard01"]);
  for (let i = 0; i < 4; i += 1) { timers.runAll(); await flush(); }
  const full = index.get("rcBoard01").mini.rects.length;
  assert.ok(full >= 4, "section and its members drawn");
  const seen = [];
  index.subscribe(() => seen.push(index.get("rcBoard01").mini.rects.length));
  const step = index.recount("rcBoard01");
  while (step() !== true) { /* one read per call */ }
  assert.ok(seen.length > 0, "the recount published");
  assert.equal(Math.min(...seen), full, "never a thumbnail without the section's members");
  index.dispose();
});

test("Y3-3 (N5): with the bgBudget speed flag off the recount runs in plain idle callbacks, not the shared budget", async () => {
  const t = await setup({ flags: { atlasMotion: false, bgBudget: false } });
  try {
    t.budget.jobs.length = 0;
    let runs = 0;
    const run = t.budget.run;
    t.budget.run = (...args) => { runs += 1; return run(...args); };
    t.write(kidUid(1), 2);
    await t.pass();
    t.stub.flushIdle();
    await t.settle();
    t.stub.flushFrames();
    assert.equal(runs, 0, "no recount pass went to the background budget");
    assert.equal(t.index.get(kidUid(1)).cards, 4, "the count still follows the write");
    // Hidden: the plain path keeps the same rules (no read while the map cannot be seen).
    t.doc.visibilityState = "hidden";
    const stamps = t.calls.stamps;
    t.write(kidUid(2), 1);
    await t.pass();
    t.stub.flushIdle();
    await t.settle();
    assert.equal(t.calls.stamps, stamps);
    t.view.hide();
    assert.equal(t.stub.flushTimers(), 0, "no timer left armed after the map closed");
  } finally { t.view.destroy(); t.restore(); }
});

test("Y3-3 (N5): the flag on keeps the recount in the background budget", async () => {
  const t = await setup({ flags: { atlasMotion: false, bgBudget: true } });
  try {
    t.budget.jobs.length = 0;
    t.write(kidUid(1), 2);
    t.stub.flushTimers();
    assert.ok(t.budget.jobs.some((j) => j.live), "the pass is a budget job");
    t.budget.drain();
    await t.settle();
    assert.equal(t.index.get(kidUid(1)).cards, 4);
  } finally { t.view.destroy(); t.restore(); }
});

test("Y3-3 (N5): createAtlasRecount with no budget (the flag off) runs a pass's parts in one idle callback", () => {
  const entries = new Map([["a", { uid: "a", pageUid: "p1", pageStamp: "1:x" }]]);
  let stamps = new Map([["p1", "2:y"]]);
  const counted = [];
  const index = {
    get: (u) => entries.get(u) || null,
    pageStamps: () => stamps,
    recount: (u) => { let n = 0; return () => { n += 1; if (n === 3) { counted.push(u); return true; } return false; }; },
  };
  const fired = [];
  const idles = [];
  const rc = createAtlasRecount({
    index,
    budget: () => null,
    idle: (fn) => { const job = { fn, live: true }; idles.push(job); return () => { job.live = false; }; },
    later: (fn, ms) => { fired.push({ fn, ms }); return fired.length; },
    cancel: () => {},
    drawn: () => ["a"],
  });
  rc.start();
  fired.shift().fn();
  assert.equal(idles.length, 1, "one idle callback for the pass");
  idles.shift().fn({ timeRemaining: () => 10, didTimeout: false });
  assert.deepEqual(counted, ["a"], "the whole pass ran in it");
  assert.equal(fired.length, 1, "the next pass is armed");
  // stop() cancels an idle callback not yet run.
  stamps = new Map([["p1", "3:z"]]);
  fired.shift().fn();
  rc.stop();
  assert.equal(idles[0].live, false);
});
