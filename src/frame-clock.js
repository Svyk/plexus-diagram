import { notedSpeedFlags } from "./settings.js";

// W7 Z1-4 (speed flag hzBudget). Every in-gesture slice was a fixed number of milliseconds sized for a 60 Hz display.
// At 240 Hz (a frame is 4.2 ms) one 8 ms slice spans two frames, so a pan or a zoom animation hitched although the
// total work was small. The frame clock measures the display's frame interval from requestAnimationFrame stamps (the
// median of FRAME_SAMPLES intervals, taken in an idle period) and scales a slice budget to it: sliceMs(base) is base
// times frameMs / 16.7, clamped to [SLICE_MIN_MS, base]. At 60 Hz every budget stays what it was. It measures again
// when the window comes back from hidden, is resized, or moves to a screen with another pixel ratio. No
// requestAnimationFrame loop runs while idle: a measurement is FRAME_SAMPLES + 1 frames, then it stops.
export const FRAME_60_MS = 16.7;
export const FRAME_SAMPLES = 20;
export const SLICE_MIN_MS = 1.5;
// A median this far under 60 Hz counts as 60 Hz (a busy 60 Hz display measures 16.4-17 ms): the budgets stay exact.
const SIXTY_FLOOR_MS = 15.5;
// A median past this is a busy main thread, not a display: the measurement is dropped and tried again later.
const FRAME_MAX_MS = 40;
const RETRY_MS = 5000;

export function createFrameClock({
  win = globalThis,
  raf = (fn) => (typeof win?.requestAnimationFrame === "function" ? win.requestAnimationFrame(fn) : null),
  caf = (id) => { try { win?.cancelAnimationFrame?.(id); } catch { /* gone */ } },
  idle = (fn) => (typeof win?.requestIdleCallback === "function" ? win.requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 200)),
  setTimer = (fn, ms) => { const id = setTimeout(fn, ms); try { id?.unref?.(); } catch { /* fake timer */ } return id; },
  clearTimer = (id) => clearTimeout(id),
  // A window that cannot say when it moved to another screen (no matchMedia: a test stub) is not measured.
  canMeasure = () => typeof win?.matchMedia === "function",
} = {}) {
  let measured = 0;
  let measuring = false;
  let wanted = false;
  let rafId = null;
  let idleArmed = false;
  let retryId = null;
  let listening = false;
  let mq = null;
  let mqFn = null;
  const stats = { measures: 0, frames: 0, dropped: 0, last: [] };
  const stamps = [];

  const finish = () => {
    measuring = false;
    rafId = null;
    const deltas = [];
    for (let i = 1; i < stamps.length; i += 1) {
      const d = stamps[i] - stamps[i - 1];
      if (d > 0 && Number.isFinite(d)) deltas.push(d);
    }
    stamps.length = 0;
    if (deltas.length < FRAME_SAMPLES / 2) return;
    deltas.sort((a, b) => a - b);
    const mid = deltas[Math.floor((deltas.length - 1) / 2)];
    stats.last = deltas.slice(0, 5);
    if (!(mid > 0) || mid > FRAME_MAX_MS) {
      stats.dropped += 1;
      if (retryId == null) retryId = setTimer(() => { retryId = null; arm(); }, RETRY_MS);
      return;
    }
    measured = mid;
    stats.measures += 1;
  };
  const onFrame = (t) => {
    if (!measuring) return;
    stats.frames += 1;
    stamps.push(Number(t));
    if (stamps.length > FRAME_SAMPLES) { finish(); return; }
    rafId = raf(onFrame);
  };
  const start = () => {
    idleArmed = false;
    if (measuring || !wanted) return;
    wanted = false;
    measuring = true;
    stamps.length = 0;
    rafId = raf(onFrame);
    if (rafId == null) measuring = false;
  };
  // Measure in the next idle period ("while nothing else runs").
  const arm = () => {
    try { if (!canMeasure()) return; } catch { return; }
    wanted = true;
    listen();
    if (idleArmed || measuring) return;
    idleArmed = true;
    try { idle(start); } catch { idleArmed = false; }
  };
  const stale = () => { arm(); };
  const onVisible = () => { if (win?.document?.visibilityState !== "hidden") arm(); };
  const watchRatio = () => {
    try {
      if (mq && mqFn) mq.removeEventListener?.("change", mqFn);
      const dpr = Number(win?.devicePixelRatio) || 1;
      mq = typeof win?.matchMedia === "function" ? win.matchMedia(`(resolution: ${dpr}dppx)`) : null;
      mqFn = () => { watchRatio(); arm(); };
      mq?.addEventListener?.("change", mqFn);
    } catch { mq = null; }
  };
  const listen = () => {
    if (listening || typeof win?.addEventListener !== "function") return;
    listening = true;
    try { win.addEventListener("resize", stale, { passive: true }); } catch { /* no window */ }
    try { win.document?.addEventListener?.("visibilitychange", onVisible); } catch { /* no document */ }
    watchRatio();
  };

  const frameMs = () => {
    if (!measured && !measuring && !idleArmed && retryId == null) arm();
    return measured || FRAME_60_MS;
  };
  // base scaled by the display's frame (a 240 Hz display: a quarter), never under SLICE_MIN_MS nor over base.
  const sliceMs = (base) => {
    const f = frameMs();
    if (!(base > 0)) return base;
    if (f >= SIXTY_FLOOR_MS) return base;
    return Math.max(Math.min(SLICE_MIN_MS, base), Math.min(base, (base * f) / FRAME_60_MS));
  };
  const dispose = () => {
    if (rafId != null) caf(rafId);
    rafId = null;
    measuring = false;
    if (retryId != null) clearTimer(retryId);
    retryId = null;
    if (!listening) return;
    listening = false;
    try { win.removeEventListener("resize", stale); } catch { /* gone */ }
    try { win.document?.removeEventListener?.("visibilitychange", onVisible); } catch { /* gone */ }
    try { if (mq && mqFn) mq.removeEventListener?.("change", mqFn); } catch { /* gone */ }
    mq = null;
  };
  return {
    frameMs,
    sliceMs,
    measure: arm,
    // Tests and the live probe: the measured interval (0 until measured) and the counters.
    state: () => ({ measured, measuring, frames: stats.frames, measures: stats.measures, dropped: stats.dropped }),
    // Tests: a known display.
    setFrameMs: (ms) => { measured = Number(ms) > 0 ? Number(ms) : 0; },
    dispose,
  };
}

let shared = null;
export function sharedFrameClock() {
  if (!shared) shared = createFrameClock();
  return shared;
}
export function resetSharedFrameClock() {
  shared?.dispose();
  shared = null;
}
const hzOn = () => { try { return notedSpeedFlags().hzBudget !== false; } catch { return false; } };
// A slice that runs while a gesture or a zoom animation is in flight, or a frame part: scaled with hzBudget on.
export function frameSliceMs(base) {
  if (!hzOn()) return base;
  try { return sharedFrameClock().sliceMs(base); } catch { return base; }
}
// The display's frame interval with hzBudget on (16.7 until measured, and with it off).
export function displayFrameMs() {
  if (!hzOn()) return FRAME_60_MS;
  try { return sharedFrameClock().frameMs(); } catch { return FRAME_60_MS; }
}
