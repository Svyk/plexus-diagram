// R6 F1b S7 (decision D5): the background idle gate. Fake clock and idle queue: held work waits 3 s after a board went
// live and 1 s after input, runs 8 ms slices that stop on pending input, direct work is never held, work for cards in
// view goes first, and a job held 20 s runs 4 ms slices even while input continues.
import assert from "node:assert/strict";
import test from "node:test";
import { createBgBudget } from "../src/bg-budget.js";

function harness({ idleMs = 50, gate = true } = {}) {
  let t = 10000;
  let pending = false;
  const idleQ = [];
  const timers = [];
  const listeners = new Map();
  const win = {
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: (type) => listeners.delete(type),
  };
  const budget = createBgBudget({
    win,
    now: () => t,
    ric: (fn) => { idleQ.push(fn); return idleQ.length; },
    cic: () => {},
    setTimer: (fn, ms) => { const e = { at: t + ms, fn }; timers.push(e); return e; },
    clearTimer: (e) => { const i = timers.indexOf(e); if (i >= 0) timers.splice(i, 1); },
    gate: () => gate,
    inputPending: () => pending,
  });
  const h = {
    budget,
    now: () => t,
    advance(ms) { t += ms; },
    idle() {
      const start = t;
      const list = idleQ.splice(0);
      for (const fn of list) fn({ didTimeout: false, timeRemaining: () => Math.max(0, idleMs - (t - start)) });
      return list.length;
    },
    // Let `ms` pass in steps of `step`, firing due timers and an idle period at each step.
    run(ms, step = 10) {
      const end = t + ms;
      while (t < end) {
        t += step;
        for (const e of timers.splice(0)) { if (e.at <= t) e.fn(); else timers.push(e); }
        h.idle();
      }
    },
    input(type = "wheel", extra = {}) { listeners.get(type)?.({ type, ...extra }); },
    setPending(v) { pending = v; },
  };
  return h;
}

test("S7: held work waits 3 s after a board goes live, then runs", () => {
  const h = harness();
  h.budget.noteLive?.();
  let ranAt = null;
  h.budget.idle(() => { ranAt = h.now(); }, { label: "derived" });
  const t0 = h.now();
  h.run(2900);
  assert.equal(ranAt, null, "nothing in the first 3 s after live");
  h.run(400);
  assert.ok(ranAt != null && ranAt - t0 >= 3000 && ranAt - t0 <= 3300, `ran at ${ranAt - t0}`);
});

test("S7: held work waits for 1 s without input; a hover does not count", () => {
  const h = harness();
  let ran = 0;
  h.budget.run(() => { ran += 1; return true; }, { label: "check" });
  h.input("keydown");
  const t0 = h.now();
  h.run(600);
  h.input("pointermove", { buttons: 0 });
  h.run(300);
  assert.equal(ran, 0, "a key 900 ms ago still holds it");
  h.run(200);
  assert.equal(ran, 1, `ran after 1 s quiet (at ${h.now() - t0})`);
});

test("S7: a held job runs slices of 8 ms or less, and a slice stops when input is pending", () => {
  const h = harness({ idleMs: 50 });
  const slices = [];
  let start = null;
  let parts = 0;
  h.budget.run((d) => {
    if (start == null) start = h.now();
    h.advance(2);
    parts += 1;
    if (d.timeRemaining() < 2) { slices.push(h.now() - start); start = null; }
    return parts >= 40;
  }, { label: "derived", partMs: 2 });
  h.run(3000, 20);
  assert.ok(slices.length >= 3, `several slices: ${slices}`);
  assert.ok(slices.every((ms) => ms <= 8), `slices ${slices}`);
  const before = parts;
  h.setPending(true);
  start = null;
  h.run(1, 1);
  h.idle();
  assert.ok(parts - before <= 1, "one part at most while input is pending");
});

test("S7: direct work is never held by the gate", () => {
  const h = harness();
  h.budget.noteLive?.();
  let direct = 0;
  let held = 0;
  h.budget.idle(() => { direct += 1; }, { label: "covers", direct: true });
  h.budget.idle(() => { held += 1; }, { label: "derived" });
  h.run(400);
  assert.equal(direct, 1, "direct ran after the usual 300 ms quiet");
  assert.equal(held, 0, "held work still waits");
  let search = 0;
  let searchOpen = false;
  h.budget.run(() => { search += 1; return true; }, { label: "search-hay", direct: () => searchOpen });
  h.run(400);
  assert.equal(search, 0, "search closed: held");
  searchOpen = true;
  h.run(400);
  assert.equal(search, 1, "search open: not held");
});

test("S7: work for cards in view runs before other held work", () => {
  const h = harness();
  h.budget.noteLive?.();
  const order = [];
  h.budget.run(() => { order.push("derived"); return true; }, { label: "derived" });
  let viewParts = 0;
  h.budget.run(() => { viewParts += 1; order.push("view"); return viewParts >= 3; }, { label: "pdfTitles", view: true });
  h.run(6000);
  assert.deepEqual(order, ["view", "view", "view", "derived"]);
});

test("S7: a job held 20 s runs 4 ms slices while input continues", () => {
  const h = harness({ idleMs: 50 });
  let parts = 0;
  const slices = [];
  let start = null;
  h.budget.run((d) => {
    if (start == null) start = h.now();
    h.advance(1);
    parts += 1;
    if (d.timeRemaining() < 1) { slices.push(h.now() - start); start = null; }
    return parts >= 1000;
  }, { label: "derived", partMs: 1 });
  for (let i = 0; i < 95; i += 1) { h.input("wheel"); h.run(200, 20); }
  assert.equal(parts, 0, "held while input continues, under 20 s");
  for (let i = 0; i < 20; i += 1) { h.input("wheel"); h.run(200, 20); }
  assert.ok(parts > 0, "ran after 20 s of holding");
  assert.ok(slices.length && slices.every((ms) => ms <= 4), `slices ${slices}`);
});

test("S7: the gate off keeps the 3.55.0 rules (300 ms quiet, no wait after live)", () => {
  const h = harness({ gate: false });
  h.budget.noteLive?.();
  let ran = 0;
  h.budget.idle(() => { ran += 1; }, { label: "derived" });
  h.run(400);
  assert.equal(ran, 1);
});

test("Q1-R 7: without requestIdleCallback a starved job runs its slices and does not spin on zero-delay timers", () => {
  let t = 10000;
  const timers = [];
  const zero = [];
  const listeners = new Map();
  const win = { addEventListener: (type, fn) => listeners.set(type, fn), removeEventListener: (type) => listeners.delete(type) };
  const prevST = globalThis.setTimeout;
  const prevCT = globalThis.clearTimeout;
  globalThis.setTimeout = (fn, ms) => { const e = { fn, ms }; zero.push(e); return e; };
  globalThis.clearTimeout = (e) => { const i = zero.indexOf(e); if (i >= 0) zero.splice(i, 1); };
  try {
    const budget = createBgBudget({
      win, // no requestIdleCallback: the built-in fallback
      now: () => t,
      setTimer: (fn, ms) => { const e = { at: t + ms, fn }; timers.push(e); return e; },
      clearTimer: (e) => { const i = timers.indexOf(e); if (i >= 0) timers.splice(i, 1); },
      gate: () => true,
      inputPending: () => false,
    });
    let parts = 0;
    let fires = 0;
    budget.run(() => { t += 1; parts += 1; return parts >= 100000; }, { label: "derived", partMs: 1 });
    const step = (ms) => {
      t += ms;
      for (const e of timers.splice(0)) { if (e.at <= t) e.fn(); else timers.push(e); }
      for (const e of zero.splice(0)) { fires += 1; e.fn(); }
    };
    const runFor = (ms) => { const end = t + ms; while (t < end) step(4); };
    for (let i = 0; i < 115; i += 1) { listeners.get("wheel")?.({ type: "wheel" }); runFor(200); }
    const before = { parts, fires };
    for (let i = 0; i < 5; i += 1) { listeners.get("wheel")?.({ type: "wheel" }); runFor(200); }
    const ran = parts - before.parts;
    const spun = fires - before.fires;
    assert.ok(ran > 0, `a job held 20 s gets slices without requestIdleCallback (ran ${ran})`);
    assert.ok(spun <= 40, `no zero-delay spin: ${spun} fallback callbacks in 1 s`);
  } finally {
    globalThis.setTimeout = prevST;
    globalThis.clearTimeout = prevCT;
  }
});
