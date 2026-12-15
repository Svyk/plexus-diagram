import { sharedTaskProbe } from "./long-tasks.js";
import { frameSliceMs } from "./frame-clock.js";

// P8 U2. One background budget for the work that follows an open (links, ref and stat priming, PDF title repaints,
// snapshot capture). A job runs in requestIdleCallback slices that stop at the idle deadline and at BG_SLICE_MS of
// work, never while wheel, pointer or key input is active or for BG_QUIET_MS after it, and a job may ask for a longer
// quiet start (derived links wait for the board to sit still). No scheduler.yield: it starves Roam's timers.
// Speed flag bgBudget off: plain requestIdleCallback as before.

export const BG_SLICE_MS = 30;
export const BG_QUIET_MS = 300;
// Background work takes at most this share of the main thread: after a slice of X ms (any job) the next slice
// (any job) waits X * (1 - BG_DUTY) / BG_DUTY ms (3X).
export const BG_DUTY = 0.25;
export const BG_GAP_MIN_MS = 5;
// E5 (perf2, speed flag gestureQuiet): no background slice while a board gesture is held (wheel burst, drag pan,
// pinch, card drag; the view holds it until its settle) or until the camera has been still this long. The open
// tail's reader, captures and primes ran inside pan bursts and the first seconds after live on the PhD main board.
export const BG_CAMERA_QUIET_MS = 500;
const INPUT_EVENTS = ["wheel", "pointerdown", "pointermove", "keydown", "touchstart", "touchmove"];
// R6 F1b S7 (speed flag idleGate, decision D5): background work waits until GATE_LIVE_MS after a board went live
// (noteLive) and GATE_INPUT_MS without pointer, wheel or key input, then runs in slices of GATE_SLICE_MS or less that
// stop when input is pending. Three exceptions: a job marked `direct` (what the user asked for: the content of cards
// in view, covers, search while it is open) keeps the rules above and is never held; a job marked `view` (work for
// cards in view) runs before the other held jobs; a held job that has waited STARVE_MS runs slices of
// STARVE_SLICE_MS or less in idle callbacks even while input continues.
export const GATE_LIVE_MS = 3000;
export const GATE_INPUT_MS = 1000;
export const GATE_SLICE_MS = 8;
export const STARVE_MS = 20000;
export const STARVE_SLICE_MS = 4;
// A held job that waits for a `view` job looks again after this long.
const VIEW_WAIT_MS = 50;
const DIRECT_LOOK_MS = 100;
const flagTrue = (v) => {
  if (typeof v === "function") { try { return v() === true; } catch { return false; } }
  return v === true;
};
const defaultInputPending = (win) => () => {
  try { return Boolean(win?.navigator?.scheduling?.isInputPending?.({ includeContinuous: true })); } catch { return false; }
};

export function createBgBudget({
  win = globalThis,
  now = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now()),
  // No requestIdleCallback (Safari, the iOS web view): a zero-delay timer, marked `fallback` so the starved branch knows
  // no real idle period will ever come.
  ric = (fn, opts) => (typeof win.requestIdleCallback === "function" ? win.requestIdleCallback(fn, opts) : setTimeout(() => fn({ timeRemaining: () => 12, didTimeout: true, fallback: true }), 0)),
  cic = (id) => { try { if (typeof win.cancelIdleCallback === "function") win.cancelIdleCallback(id); else clearTimeout(id); } catch { /* gone */ } },
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  sliceMs = BG_SLICE_MS,
  quietMs = BG_QUIET_MS,
  duty = BG_DUTY,
  enabled = () => true,
  gestureQuiet = () => false,
  cameraQuietMs = BG_CAMERA_QUIET_MS,
  gate = () => false,
  gateLiveMs = GATE_LIVE_MS,
  gateInputMs = GATE_INPUT_MS,
  gateSliceMs = GATE_SLICE_MS,
  starveMs = STARVE_MS,
  starveSliceMs = STARVE_SLICE_MS,
  inputPending = defaultInputPending(win),
  // W7 Z1-4: a slice that runs while a gesture is held or the camera moved within cameraQuietMs (a starved slice, a
  // direct job) is cut to the display's frame. Idle slices with no gesture live keep their budget.
  liveSlice = (ms) => ms,
} = {}) {
  let lastInput = -Infinity;
  let liveAt = -Infinity;
  const gateOn = () => { try { return enabled() === true && gate() === true; } catch { return false; } };
  // Jobs scheduled with a `view` option (a boolean or a function read at each slice), until they end or are cancelled.
  const viewJobs = new Set();
  const viewWaiting = (self) => {
    for (const j of viewJobs) if (j !== self && flagTrue(j.view)) return true;
    return false;
  };
  // How long the gate still holds a job back (0 = free to run).
  const gateWait = (job) => {
    if (!gateOn()) return 0;
    const w = Math.max(0, gateLiveMs - (now() - liveAt), gateInputMs - (now() - lastInput));
    if (w > 0) return w;
    return !flagTrue(job.view) && viewWaiting(job) ? VIEW_WAIT_MS : 0;
  };
  const pendingInput = () => { try { return inputPending() === true; } catch { return false; } };
  let lastCamera = -Infinity;
  const holds = new Set();
  const quietOn = () => { try { return gestureQuiet() === true; } catch { return false; } };
  // How long the gesture rules still hold background work back (0 = free to run).
  const gestureWait = () => {
    if (!quietOn()) return 0;
    if (holds.size) return quietMs;
    return Math.max(0, cameraQuietMs - (now() - lastCamera));
  };
  let listening = false;
  const firstInputWaiters = new Set();
  // A hover is not a gesture: pointermove counts only with a button down.
  const onInput = (ev) => {
    if (ev?.type === "pointermove" && !ev.buttons) return;
    lastInput = now();
    if (firstInputWaiters.size) {
      const list = [...firstInputWaiters];
      firstInputWaiters.clear();
      for (const fn of list) { try { fn(); } catch { /* ignore */ } }
    }
  };
  const listen = () => {
    if (listening || typeof win?.addEventListener !== "function") return;
    listening = true;
    for (const type of INPUT_EVENTS) {
      try { win.addEventListener(type, onInput, { capture: true, passive: true }); } catch { /* no window */ }
    }
  };
  const quietFor = () => now() - lastInput;
  let nextAt = -Infinity;
  // Slices that ran past twice the slice budget, by job label (the last 40), for the live speed checks.
  const overruns = [];
  listen();

  // fn(deadline) runs once, in a quiet idle slice. deadline.timeRemaining() is the smaller of the browser's idle time
  // and what is left of this slice's work budget; didTimeout is always false (a callback forced by its timeout in a
  // busy window gets 0 ms and should do one small part at most). Returns cancel().
  // `since`: quiet also counts from this time (a job that must wait `quiet` ms after it was scheduled).
  // `delay`: wait this long before asking for the idle slice (the duty-cycle gap of a job in parts).
  // `urgent`: no duty-cycle wait before this job's slices (it still waits for quiet and still owes a gap to others).
  // `direct`: never held by the gate. `view`: held, but before the jobs without it. Both a boolean or a function.
  // `job`: the state a job in parts shares across its slices (run() passes it).
  function idle(fn, { timeout = 1500, quiet = quietMs, since = -Infinity, delay = 0, label = "", urgent = false, sliceMs: jobSliceMs = sliceMs, direct = false, view = false, job: shared = null } = {}) {
    if (!enabled()) {
      let id = null;
      try { id = ric((d) => fn(d), { timeout }); } catch { id = null; }
      return () => { if (id != null) cic(id); };
    }
    listen();
    let idleId = null;
    let timerId = null;
    let cancelled = false;
    const job = shared || { since: -Infinity, view, own: true };
    if (job.own && view) viewJobs.add(job);
    const done = () => { if (job.own) viewJobs.delete(job); };
    const cap = Number.isFinite(jobSliceMs) && jobSliceMs > 0 ? Math.min(sliceMs, jobSliceMs) : sliceMs;
    const arm = () => {
      if (cancelled) return;
      idleId = ric(run, { timeout });
    };
    const later = (wait) => {
      timerId = setTimer(() => { timerId = null; arm(); }, Math.ceil(wait));
      try { timerId?.unref?.(); } catch { /* fake timer */ }
    };
    const run = (d) => {
      idleId = null;
      if (cancelled) return;
      const gated = gateOn() && !flagTrue(direct);
      const wait = Math.max(quiet - Math.min(quietFor(), now() - since), urgent ? 0 : nextAt - now(), gestureWait(), gated ? gateWait(job) : 0);
      let starved = false;
      if (wait > 0) {
        if (!gated || job.since === -Infinity || now() - job.since < starveMs) {
          if (gated && job.since === -Infinity) job.since = now();
          // A job whose `direct` can turn true (search opened) looks again soon.
          later(gated && typeof direct === "function" ? Math.min(wait, DIRECT_LOOK_MS) : wait);
          return;
        }
        // Held STARVE_MS: a short slice in a real idle period, whatever the input.
        if (d?.fallback === true) {
          // Q1-R 7: no idle periods here. Re-arming would spin on zero-delay timers and never run the job: wait
          // VIEW_WAIT_MS on a real timer, then run one starved slice.
          job.fellBack = !job.fellBack;
          if (job.fellBack) { later(VIEW_WAIT_MS); return; }
        } else if (d?.didTimeout || (typeof d?.timeRemaining === "function" && d.timeRemaining() <= 0)) { arm(); return; }
        starved = true;
      } else job.since = -Infinity;
      done();
      const t0 = now();
      const real = typeof d?.timeRemaining === "function" && !(starved && d.fallback === true) ? d : null;
      const baseCap = starved ? Math.min(cap, starveSliceMs) : gated ? Math.min(cap, gateSliceMs) : cap;
      let sliceCap = baseCap;
      if (holds.size || now() - lastCamera < cameraQuietMs) { try { sliceCap = Number(liveSlice(baseCap)) || baseCap; } catch { sliceCap = baseCap; } }
      const deadline = {
        didTimeout: false,
        timeRemaining: () => {
          if (!starved && (quietFor() < quietMs || gestureWait() > 0)) return 0;
          if (gated && !starved && pendingInput()) return 0;
          const left = sliceCap - (now() - t0);
          const idleLeft = real ? (d.didTimeout ? 0 : real.timeRemaining()) : left;
          return Math.max(0, Math.min(left, idleLeft));
        },
      };
      try {
        sharedTaskProbe().span(`bg:${label || "?"}`, () => fn(deadline), "bg");
      } finally {
        const spent = now() - t0;
        if (spent > 2 * sliceMs) { overruns.push({ label: label || "?", ms: Math.round(spent) }); if (overruns.length > 40) overruns.shift(); }
        // A slice of a few ms does not move the share; only real work owes a gap.
        if (duty > 0 && duty < 1 && spent >= BG_GAP_MIN_MS) nextAt = now() + (spent * (1 - duty)) / duty;
      }
    };
    if (delay > 0) {
      timerId = setTimer(() => { timerId = null; arm(); }, Math.ceil(delay));
      try { timerId?.unref?.(); } catch { /* fake timer */ }
    } else arm();
    return () => {
      cancelled = true;
      done();
      if (idleId != null) cic(idleId);
      if (timerId != null) clearTimer(timerId);
      idleId = null;
      timerId = null;
    };
  }

  // A job in parts: part(deadline) does one part and returns true when the job is finished, or "yield" to stop this
  // slice early and continue in the next quiet idle slice. Parts run while the slice has `partMs` left (one at least
  // per slice; a number or a function), then the job waits out its duty-cycle gap and the next quiet idle slice.
  function run(part, { timeout = 1500, quiet = quietMs, firstQuiet = quiet, partMs = 0, label = "", urgent = false, sliceMs: jobSliceMs = sliceMs, direct = false, view = false } = {}) {
    let cancel = null;
    let stopped = false;
    const job = { since: -Infinity, view, own: false };
    if (view) viewJobs.add(job);
    const end = () => { viewJobs.delete(job); };
    const need = () => Math.max(0.001, typeof partMs === "function" ? Number(partMs()) || 0 : partMs);
    const slice = (deadline) => {
      if (stopped) return;
      let res = false;
      do {
        try { res = part(deadline); } catch (err) { res = true; console.error("[plexus-diagram] background job", err); }
      } while (res !== true && res !== "yield" && !stopped && deadline.timeRemaining() >= need());
      if (res !== true && !stopped) cancel = idle(slice, { timeout, quiet, label, urgent, sliceMs: jobSliceMs, direct, job });
      else end();
    };
    cancel = idle(slice, { timeout, quiet: firstQuiet, since: firstQuiet > quiet ? now() : -Infinity, label, urgent, sliceMs: jobSliceMs, direct, job });
    return () => { stopped = true; end(); cancel?.(); };
  }

  return {
    idle,
    run,
    noteInput: () => { lastInput = now(); },
    // A board went live: the gate holds background work GATE_LIVE_MS from here.
    noteLive: () => { liveAt = now(); },
    // What the gate holds now, for the live checks: { on, liveMs, inputMs, views }.
    gateState: () => ({ on: gateOn(), liveMs: Math.round(now() - liveAt), inputMs: Math.round(now() - lastInput), views: viewJobs.size }),
    // The camera moved (any cause: wheel, drag, Fit, zoom buttons, an eased move).
    noteCamera: () => { lastCamera = now(); },
    // hold(key, true) while a gesture runs; hold(key, false) at its settle starts the input quiet from there.
    hold: (key, on) => {
      if (on) holds.add(key);
      else if (holds.delete(key) && quietOn()) lastInput = now();
    },
    held: () => holds.size > 0,
    onFirstInput: (fn) => {
      if (typeof fn !== "function") return () => {};
      if (lastInput > -Infinity) { fn(); return () => {}; }
      listen();
      firstInputWaiters.add(fn);
      return () => { firstInputWaiters.delete(fn); };
    },
    quietFor,
    overruns,
    dispose() {
      firstInputWaiters.clear();
      if (!listening) return;
      listening = false;
      for (const type of INPUT_EVENTS) {
        try { win.removeEventListener(type, onInput, { capture: true }); } catch { /* gone */ }
      }
    },
  };
}

// The one budget every board on the page shares.
let shared = null;
let flagOn = () => true;
let quietFlag = () => false;
let gateFlag = () => false;
export function bindBgBudgetFlag(fn) { flagOn = typeof fn === "function" ? fn : () => true; }
export function bindBgGestureFlag(fn) { quietFlag = typeof fn === "function" ? fn : () => false; }
export function bindBgGateFlag(fn) { gateFlag = typeof fn === "function" ? fn : () => false; }
export function sharedBgBudget() {
  if (!shared) shared = createBgBudget({ enabled: () => flagOn(), gestureQuiet: () => quietFlag(), gate: () => gateFlag(), liveSlice: frameSliceMs });
  return shared;
}
export function resetSharedBgBudget() {
  shared?.dispose();
  shared = null;
}
