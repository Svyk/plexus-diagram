// P2-2: the Atlas index runs in the shared background budget. A held gesture means no index read at all; released, the
// build completes; a membership change during the hold is in the entries afterwards. Fake clock, fake idle queue.
import assert from "node:assert/strict";
import test from "node:test";
import { createBgBudget } from "../src/bg-budget.js";
import { ATLAS_STARVE_MS, createAtlasIndex } from "../src/model/atlas-index.js";

const props = (plexus) => ({ ":plexus": Object.fromEntries(Object.entries(plexus).map(([k, v]) => [`:${k}`, v])) });
const row = (uid, title) => ({ ":block/uid": uid, ":block/string": `{{[[diagram]]:${title}}}`, ":block/order": 0, ":create/time": 1, ":edit/time": 2, ":block/props": props({ v: 2 }), ":block/_children": [{ ":block/uid": `pg${uid}`, ":node/title": `Page ${title}` }] });

function harness({ gate = false } = {}) {
  let t = 10000;
  const idleQ = [];
  const timers = [];
  const budget = createBgBudget({
    win: { addEventListener() {}, removeEventListener() {} },
    now: () => t,
    ric: (fn) => { idleQ.push(fn); return idleQ.length; },
    cic: () => {},
    setTimer: (fn, ms) => { const e = { at: t + ms, fn }; timers.push(e); return e; },
    clearTimer: (e) => { const i = timers.indexOf(e); if (i >= 0) timers.splice(i, 1); },
    gestureQuiet: () => true,
    gate: () => gate,
    inputPending: () => false,
  });
  // F1a-5: the index's starvation timer on the same simulated clock.
  const later = (fn, ms) => { const e = { at: t + ms, fn }; timers.push(e); return () => { const i = timers.indexOf(e); if (i >= 0) timers.splice(i, 1); }; };
  // Advance simulated time in 50 ms steps: due timers fire, then one idle period runs what is queued.
  const run = (ms) => {
    for (let spent = 0; spent < ms; spent += 50) {
      t += 50;
      for (const e of timers.splice(0)) { if (e.at <= t) e.fn(); else timers.push(e); }
      const list = idleQ.splice(0);
      const start = t;
      for (const fn of list) fn({ didTimeout: false, timeRemaining: () => Math.max(0, 50 - (t - start)) });
    }
  };
  return { budget, run, later, idleQ };
}

// F1a-5: the old idle callback (requestIdleCallback) on the harness's idle queue.
function withRic(h, fn) {
  const g = globalThis;
  const had = Object.prototype.hasOwnProperty.call(g, "requestIdleCallback");
  const prev = g.requestIdleCallback;
  const prevCancel = g.cancelIdleCallback;
  g.requestIdleCallback = (cb) => { h.idleQ.push(cb); return h.idleQ.length; };
  g.cancelIdleCallback = () => {};
  const restore = () => {
    if (had) { g.requestIdleCallback = prev; g.cancelIdleCallback = prevCancel; }
    else { delete g.requestIdleCallback; delete g.cancelIdleCallback; }
  };
  return Promise.resolve().then(fn).finally(restore);
}

function fakeHost(state) {
  const calls = [];
  return {
    calls,
    listDiagramBlocks() { calls.push("list"); return state.rows; },
    pullDiagramRows() { return []; },
    async scanDiagramUids() { return []; },
    pullBoardTop(uid) { calls.push("top"); return { ":block/uid": uid, ":block/string": "{{[[diagram]]}}", ":block/children": [] }; },
    pullBoardMembers(uids) { calls.push("members"); return uids.map((u) => ({ ":block/uid": u, ":block/children": [] })); },
    pullBoardSections(uids) { calls.push("sections"); return uids.map((u) => ({ ":block/uid": u, ":block/children": [] })); },
    pullNative() { return null; },
  };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

test("held gesture: no index read for 5 simulated seconds; released, the build completes with the newest rows", async () => {
  const h = harness();
  const state = { rows: [row("boardAAA1", "A")] };
  const host = fakeHost(state);
  const index = createAtlasIndex({ host, budget: h.budget, now: () => 0 });
  h.budget.hold("zoom", true);
  const p = index.refresh();
  h.run(5000);
  await flush();
  assert.equal(host.calls.length, 0, "nothing ran while the gesture held the budget");
  state.rows = [row("boardAAA1", "A"), row("boardBBB1", "B")];
  h.budget.hold("zoom", false);
  h.run(3000);
  await p;
  await flush();
  assert.ok(host.calls.includes("list"));
  assert.deepEqual(index.entries().map((e) => e.uid).sort(), ["boardAAA1", "boardBBB1"], "rows changed during the hold are in");
  index.dispose();
});

test("atlasBudget off: the index schedules by itself as in 3.67.0 (reads while the budget is held)", async () => {
  const h = harness();
  const host = fakeHost({ rows: [row("boardAAA1", "A")] });
  const index = createAtlasIndex({ host, budget: h.budget, flags: { atlasBudget: false }, now: () => 0 });
  h.budget.hold("zoom", true);
  const p = index.refresh();
  await flush();
  await p;
  assert.ok(host.calls.includes("list"), "the old path does not look at the budget");
  index.dispose();
});

test("a page that never idles still finishes the first build through the budget (idle callbacks keep coming)", async () => {
  const h = harness();
  const host = fakeHost({ rows: [row("boardAAA1", "A")] });
  const index = createAtlasIndex({ host, budget: h.budget, now: () => 0 });
  const p = index.refresh();
  h.run(2000);
  await p;
  assert.equal(index.entries().length, 1);
  index.dispose();
});

test("F1a-5: a front-queued request right after input runs within one idle period (no 1 s gate)", async () => {
  const h = harness({ gate: true });
  await withRic(h, async () => {
    const host = fakeHost({ rows: [row("boardAAA1", "A"), row("boardBBB1", "B")] });
    const index = createAtlasIndex({ host, budget: h.budget, now: () => 0, later: h.later });
    const p = index.refresh();
    h.run(2000);
    await p;
    assert.equal(index.entries().length, 2);
    host.calls.length = 0;
    h.budget.noteInput();
    index.ensureMinis(["boardAAA1"]);
    h.run(50);
    await flush();
    assert.ok(host.calls.includes("top"), `read in the first idle period: ${host.calls.join(",")}`);
    index.dispose();
  });
});

test("F1a-5: an urgent refresh while the Atlas is open, and one already waiting in the budget, run within one idle period", async () => {
  const h = harness({ gate: true });
  await withRic(h, async () => {
    const host = fakeHost({ rows: [row("boardAAA1", "A")] });
    const index = createAtlasIndex({ host, budget: h.budget, now: () => 0, later: h.later });
    h.budget.noteInput();
    const p = index.refresh({ urgent: true });
    h.run(50);
    await p;
    assert.deepEqual(host.calls, ["list"]);
    host.calls.length = 0;
    h.budget.noteInput();
    const q = index.refresh();
    h.run(50);
    assert.deepEqual(host.calls, [], "a background refresh waits for the gate");
    const r = index.refresh({ urgent: true });
    assert.equal(r, q);
    h.run(50);
    await r;
    assert.deepEqual(host.calls, ["list"]);
    index.dispose();
  });
});

test("F1a-5: the background prewarm still waits during a held gesture", async () => {
  const h = harness({ gate: true });
  await withRic(h, async () => {
    const host = fakeHost({ rows: [row("boardAAA1", "A")] });
    const index = createAtlasIndex({ host, budget: h.budget, now: () => 0, later: h.later });
    h.budget.hold("zoom", true);
    index.prewarm();
    h.run(5000);
    await flush();
    assert.equal(host.calls.length, 0);
    index.dispose();
  });
});

test("F1a-5: idleGate off and a hold that is never released: the index still finishes after ATLAS_STARVE_MS", async () => {
  const h = harness({ gate: false });
  await withRic(h, async () => {
    const host = fakeHost({ rows: [row("boardAAA1", "A")] });
    const index = createAtlasIndex({ host, budget: h.budget, now: () => 0, later: h.later });
    h.budget.hold("zoom", true);
    const p = index.refresh();
    h.run(ATLAS_STARVE_MS - 1000);
    await flush();
    assert.equal(host.calls.length, 0, "held until the starvation limit");
    h.run(2000);
    await p;
    assert.equal(index.entries().length, 1);
    index.dispose();
  });
});
