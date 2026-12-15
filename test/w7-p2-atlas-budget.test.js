// P2-2: the Atlas index runs in the shared background budget. A held gesture means no index read at all; released, the
// build completes; a membership change during the hold is in the entries afterwards. Fake clock, fake idle queue.
import assert from "node:assert/strict";
import test from "node:test";
import { createBgBudget } from "../src/bg-budget.js";
import { createAtlasIndex } from "../src/model/atlas-index.js";

const props = (plexus) => ({ ":plexus": Object.fromEntries(Object.entries(plexus).map(([k, v]) => [`:${k}`, v])) });
const row = (uid, title) => ({ ":block/uid": uid, ":block/string": `{{[[diagram]]:${title}}}`, ":block/order": 0, ":create/time": 1, ":edit/time": 2, ":block/props": props({ v: 2 }), ":block/_children": [{ ":block/uid": `pg${uid}`, ":node/title": `Page ${title}` }] });

function harness() {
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
    inputPending: () => false,
  });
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
  return { budget, run };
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
