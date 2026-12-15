// W7 Q1-2: the board view opens and closes the gesture ledger's gestures itself (its background hold, its zoom
// animation) and books its own render frames, in the display's frames (Z1's frame clock). Counted with a fake clock.
import assert from "node:assert/strict";
import { test } from "node:test";

import { createSpeedLedger } from "../src/speed-ledger.js";
import { mountBig, tick } from "./fixtures/big-mount.js";

// A ledger that never runs its own frame loop, on a test clock, with every call counted.
function countedLedger(frameMs) {
  const clock = { t: 1000 };
  const real = createSpeedLedger({ win: {}, now: () => clock.t, raf: () => 0, caf: () => {}, frameMs: () => frameMs });
  const calls = { begin: [], end: [], frame: 0, discrete: 0 };
  // The stub stamps every frame 16; the wrapper steps the test clock one display frame per view frame.
  const ledger = {
    ...real,
    begin(kind, by) { calls.begin.push(`${kind}|${by || ""}`); real.begin(kind, by); },
    end(by) { calls.end.push(by || ""); real.end(by); },
    frame() { calls.frame += 1; clock.t += frameMs; real.frame(clock.t); },
    discrete(kind, ms) { calls.discrete += 1; real.discrete(kind, ms); },
  };
  return { ledger, real, calls, clock };
}

const hitches = (row) => row.rel["2x"] + row.rel["3-4x"] + row.rel["5-8x"] + row.rel.more;

test("Q1-2 ledger: a view gesture of N frames books N frames; hitches are counted in the display's frames", () => {
  for (const fm of [1000 / 240, 1000 / 60]) {
    const clock = { t: 0 };
    const l = createSpeedLedger({ win: {}, now: () => clock.t, raf: () => 0, caf: () => {}, frameMs: () => fm });
    l.begin("pan drag", "view");
    // 20 smooth frames, two that take two frames, one that takes four.
    const gaps = [...Array(20).fill(fm), fm * 2, fm * 2, fm * 4];
    let t = 500;
    l.frame(t);
    for (const g of gaps) { t += g; l.frame(t); l.frame(t); } // a stamp seen twice (the ledger's own loop) counts once
    clock.t = t;
    l.end("view");
    const row = l.snapshot().find((r) => r.kind === "pan drag");
    assert.equal(row.frames, gaps.length, `frames at ${fm.toFixed(2)} ms`);
    assert.equal(row.rel["1x"], 20);
    assert.equal(hitches(row), 3, `three hitches at ${fm.toFixed(2)} ms`);
  }
  // The 240 Hz gaps judged as 60 Hz frames (the old fixed 16.7 ms) hide every hitch.
  const l = createSpeedLedger({ win: {}, now: () => 0, raf: () => 0, caf: () => {}, frameMs: () => 1000 / 60 });
  l.begin("pan drag", "view");
  let t = 500;
  l.frame(t);
  for (const g of [...Array(20).fill(1000 / 240), 2000 / 240, 2000 / 240, 4000 / 240]) { t += g; l.frame(t); }
  assert.equal(hitches(l.snapshot()[0]), 0);
});

test("Q1-2 ledger: the window listeners neither switch nor end a gesture the view opened", () => {
  const timers = [];
  const handlers = new Map();
  const win = { addEventListener: (type, fn) => handlers.set(type, fn), removeEventListener() {} };
  const l = createSpeedLedger({ win, now: () => 0, raf: () => 0, caf: () => {}, frameMs: () => 4, setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer: () => {} });
  l.attach();
  const inBoard = { closest: (sel) => (sel === ".pxd-root" ? {} : null) };
  l.begin("wheel or pinch zoom", "view");
  handlers.get("wheel")({ target: inBoard, ctrlKey: false });
  assert.equal(l.live(), "wheel or pinch zoom", "a plain wheel tick does not switch the view's zoom to a pan");
  for (const fn of timers.splice(0)) fn();
  assert.equal(l.live(), "wheel or pinch zoom", "the wheel's quiet timer does not end it");
  l.end();
  assert.equal(l.live(), "wheel or pinch zoom");
  l.end("view");
  assert.equal(l.live(), "");
  // With no view gesture the window path works as before.
  handlers.get("wheel")({ target: inBoard, ctrlKey: false });
  assert.equal(l.live(), "wheel pan");
  l.detach();
});

async function panGesture({ flags = {}, frameMs = 1000 / 240, moves = 6 } = {}) {
  const c = countedLedger(frameMs);
  const m = mountBig({ x: 300, y: 20, zoom: 0.1 }, { flags, virtualClock: true, viewOptions: { speedLedger: c.ledger } });
  try {
    await m.pump(300); await tick(700); await m.pump(50);
    const atRest = { begin: c.calls.begin.length, end: c.calls.end.length, frame: c.calls.frame };
    const root = m.view.root;
    // A click on empty space: no movement, no gesture.
    m.stub.dispatch(root, "pointerdown", { clientX: 5, clientY: 5, button: 0, buttons: 1, pointerId: 3 });
    m.stub.flushFrames();
    m.stub.dispatch(root, "pointerup", { clientX: 5, clientY: 5, button: 0, buttons: 0, pointerId: 3 });
    m.stub.flushFrames();
    await tick(300); await m.pump(4);
    const afterClick = { begin: c.calls.begin.length, end: c.calls.end.length, frame: c.calls.frame, hushes: m.view.quietAnims?.()?.hushes ?? null };
    // A pan drag over empty space: one frame per move.
    m.stub.dispatch(root, "pointerdown", { clientX: 5, clientY: 5, button: 0, buttons: 1, pointerId: 4 });
    m.stub.flushFrames();
    for (let i = 1; i <= moves; i += 1) {
      m.stub.dispatch(root, "pointermove", { clientX: 5 + 20 * i, clientY: 5 + 10 * i, buttons: 1, pointerId: 4 });
      m.stub.flushFrames();
    }
    const during = { begin: [...c.calls.begin], frame: c.calls.frame, live: c.real.live(), hushes: m.view.quietAnims?.()?.hushes ?? null };
    m.stub.dispatch(root, "pointerup", { clientX: 5 + 20 * moves, clientY: 5 + 10 * moves, button: 0, buttons: 0, pointerId: 4 });
    m.stub.flushFrames();
    const ended = { end: [...c.calls.end], live: c.real.live() };
    for (let i = 0; i < 10; i += 1) { await tick(100); await m.pump(4); }
    const after = { frame: c.calls.frame, begin: c.calls.begin.length };
    return { atRest, afterClick, during, ended, after, row: c.real.snapshot().find((r) => r.kind === "pan drag") || null, calls: c.calls };
  } finally { m.done(); }
}

test("Q1-2 view: a pan drag opens one view gesture at its first move, books its frames and ends at the release", async () => {
  const r = await panGesture({ moves: 6 });
  assert.deepEqual(r.atRest, { begin: 0, end: 0, frame: 0 }, "no ledger call while the board opens and rests");
  assert.equal(r.afterClick.begin, 0, "a click books no gesture");
  assert.equal(r.afterClick.frame, 0, "a click books no frame");
  assert.equal(r.afterClick.hushes, 0, "a click hushes nothing");
  assert.deepEqual(r.during.begin, ["pan drag|view"]);
  assert.equal(r.during.live, "pan drag");
  assert.equal(r.during.hushes, 1, "the pan hushes once");
  assert.ok(r.during.frame >= 5 && r.during.frame <= 6, `one frame per moved frame: ${r.during.frame}`);
  assert.deepEqual(r.ended.end, ["view"]);
  assert.equal(r.ended.live, "");
  assert.equal(r.after.frame, r.during.frame, "no ledger frame after the gesture");
  assert.equal(r.after.begin, 1);
  // Every view frame was one display frame on the test clock: frames booked = view frames - the first (its baseline).
  assert.equal(r.row.frames, r.during.frame - 1);
  assert.equal(hitches(r.row), 0);
});

test("Q1-2 view: slowLog off makes no ledger call at all", async () => {
  const r = await panGesture({ flags: { slowLog: false } });
  assert.deepEqual(r.calls.begin, []);
  assert.deepEqual(r.calls.end, []);
  assert.equal(r.calls.frame, 0);
  assert.equal(r.during.hushes, 1, "quietAnims still hushes at the pan");
});

test("Q1-2 view: a rail zoom step opens a rail zoom step while its animation is armed", async () => {
  const c = countedLedger(1000 / 60);
  const m = mountBig({ x: 300, y: 20, zoom: 0.5 }, { virtualClock: true, viewOptions: { speedLedger: c.ledger } });
  try {
    await m.pump(300); await tick(700); await m.pump(50);
    const btn = m.view.root.querySelector(".pxd-rail__zoom-in");
    m.stub.dispatch(btn, "click", {});
    m.stub.flushFrames();
    const armed = m.view.root.hasAttribute("data-pxd-zooming");
    const begun = [...c.calls.begin];
    for (let i = 0; i < 10; i += 1) { await tick(100); await m.pump(4); }
    if (armed) {
      assert.deepEqual(begun, ["rail zoom step|view"]);
      assert.equal(m.view.root.hasAttribute("data-pxd-zooming"), false);
      assert.deepEqual(c.calls.end, ["view"]);
      assert.equal(c.real.live(), "");
    } else {
      // The zoom animation did not arm (slices still attaching): nothing is booked.
      assert.deepEqual(begun, []);
    }
    assert.ok(armed, "the fixture arms the zoom animation");
  } finally { m.done(); }
});
