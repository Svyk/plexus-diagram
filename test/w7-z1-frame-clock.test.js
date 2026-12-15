// W7 Z1-4 (speed flag hzBudget): the display's frame interval is measured from requestAnimationFrame stamps and the
// in-gesture slices follow it. At 60 Hz every budget is what it was; the measurement loop never outlives its samples.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { BG_SLICE_MS, GATE_SLICE_MS, STARVE_SLICE_MS, createBgBudget } from "../src/bg-budget.js";
import { FRAME_60_MS, createFrameClock, frameSliceMs, resetSharedFrameClock, sharedFrameClock } from "../src/frame-clock.js";
import { noteSpeedFlags } from "../src/settings.js";

afterEach(() => { noteSpeedFlags(null); resetSharedFrameClock(); });

// A display with a frame every `ms`: requestAnimationFrame callbacks queue, flush() runs one frame.
function display(ms, { matchMedia = true } = {}) {
  let t = 1000;
  const frames = [];
  const idles = [];
  const listeners = new Map();
  const win = {
    devicePixelRatio: 2,
    document: { visibilityState: "visible", addEventListener: (type, fn) => listeners.set(`doc:${type}`, fn), removeEventListener() {} },
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener() {},
    ...(matchMedia ? { matchMedia: () => ({ addEventListener() {}, removeEventListener() {} }) } : {}),
  };
  const clock = createFrameClock({
    win,
    raf: (fn) => { frames.push(fn); return frames.length; },
    caf: () => {},
    idle: (fn) => { idles.push(fn); return idles.length; },
    setTimer: () => 0,
    clearTimer: () => {},
  });
  const flush = () => { const list = frames.splice(0); t += ms; for (const fn of list) fn(t); return list.length; };
  const runIdle = () => { const list = idles.splice(0); for (const fn of list) fn(); return list.length; };
  const measure = () => { runIdle(); let n = 0; while (flush() && n < 100) n += 1; return n; };
  return { clock, frames, idles, listeners, flush, runIdle, measure, setMs: (v) => { ms = v; } };
}

test("Z1-4 frame clock: 16.7 until measured; a 240 Hz display measures ~4.2 ms and the loop stops", () => {
  const d = display(1000 / 240);
  assert.equal(d.clock.frameMs(), FRAME_60_MS, "the 60 Hz value before any measurement");
  const ran = d.measure();
  assert.equal(ran, 21, "21 frames: 20 intervals");
  assert.ok(Math.abs(d.clock.frameMs() - 1000 / 240) < 0.01, `measured ${d.clock.frameMs()}`);
  assert.equal(d.frames.length, 0, "no requestAnimationFrame left queued after the measurement");
  assert.equal(d.idles.length, 0, "no idle callback left queued");
  assert.equal(d.clock.sliceMs(8), (8 * d.clock.frameMs()) / FRAME_60_MS);
  assert.equal(d.clock.sliceMs(6), 1.5, "clamped at 1.5 ms");
  assert.equal(d.clock.sliceMs(1), 1, "never over the base");
  assert.ok(Math.abs(d.clock.sliceMs(BG_SLICE_MS) - 7.485) < 0.01);
});

test("Z1-4 frame clock: at 60 Hz every scaled constant stays exactly what it is", () => {
  for (const hz of [60, 59.94, 62]) {
    const d = display(1000 / hz);
    d.clock.measure();
    d.measure();
    for (const base of [6, 8, BG_SLICE_MS, GATE_SLICE_MS, STARVE_SLICE_MS, 4, 12]) assert.equal(d.clock.sliceMs(base), base, `${hz} Hz, ${base} ms`);
  }
});

test("Z1-4 frame clock: a resize or a return from hidden measures again; a busy median is dropped", () => {
  const d = display(1000 / 120);
  d.clock.measure();
  d.measure();
  assert.ok(Math.abs(d.clock.frameMs() - 1000 / 120) < 0.01);
  d.setMs(1000 / 240);
  d.listeners.get("resize")();
  d.measure();
  assert.ok(Math.abs(d.clock.frameMs() - 1000 / 240) < 0.01, "measured again after a resize");
  d.setMs(1000 / 60);
  d.listeners.get("doc:visibilitychange")();
  d.measure();
  assert.ok(Math.abs(d.clock.frameMs() - 1000 / 60) < 0.01, "measured again after coming back");
  d.setMs(80);
  d.listeners.get("resize")();
  d.measure();
  assert.ok(Math.abs(d.clock.frameMs() - 1000 / 60) < 0.01, "80 ms frames are a busy thread: the last value stays");
  assert.equal(d.clock.state().dropped, 1);
});

test("Z1-4 frame clock: a window with no matchMedia (a test stub) is never measured", () => {
  const d = display(1000 / 240, { matchMedia: false });
  assert.equal(d.clock.frameMs(), FRAME_60_MS);
  assert.equal(d.idles.length, 0);
  assert.equal(d.frames.length, 0);
});

test("Z1-4 frameSliceMs: scaled with hzBudget on, the base with it off", () => {
  sharedFrameClock().setFrameMs(1000 / 240);
  noteSpeedFlags({});
  assert.ok(frameSliceMs(8) < 2.1 && frameSliceMs(8) > 1.9, `${frameSliceMs(8)}`);
  noteSpeedFlags({ hzBudget: false });
  assert.equal(frameSliceMs(8), 8);
});

// The background budget: a slice that runs while the camera is moving (here a starved job, the one kind that runs
// during input) is cut to the display's frame; with no camera move it keeps its full budget (same throughput idle).
function budgetSlice({ camera, liveSlice }) {
  let t = 0;
  const idles = [];
  const b = createBgBudget({
    win: {},
    now: () => t,
    ric: (fn) => { idles.push(fn); return idles.length; },
    cic: () => {},
    setTimer: (fn, ms) => { t += ms; fn(); return 1; },
    clearTimer: () => {},
    quietMs: 0,
    cameraQuietMs: 500,
    ...(liveSlice ? { liveSlice } : {}),
  });
  t = 10_000;
  if (camera) b.noteCamera();
  let left = null;
  b.idle((d) => { left = d.timeRemaining(); }, { quiet: 0, urgent: true });
  idles.shift()({ timeRemaining: () => 50, didTimeout: false });
  b.dispose();
  return left;
}

test("Z1-4 bg budget: a slice while the camera moves follows the display's frame; idle slices keep 30 ms", () => {
  sharedFrameClock().setFrameMs(1000 / 240);
  noteSpeedFlags({});
  const live = budgetSlice({ camera: true, liveSlice: frameSliceMs });
  const idle = budgetSlice({ camera: false, liveSlice: frameSliceMs });
  const old = budgetSlice({ camera: true, liveSlice: null });
  assert.ok(live > 0 && live < 8, `in-gesture slice at 240 Hz: ${live}`);
  assert.equal(idle, BG_SLICE_MS, "no gesture live: the full slice");
  assert.equal(old, BG_SLICE_MS, "the 3.67.0 budget took 30 ms in the gesture");
});
