// R1-3 (speed flag slowLog): the gesture ledger. How the user's own gestures went: pan drag, wheel or pinch zoom, rail
// zoom step, card drag, typing in a card, opening a board. Fixed-size histograms only (typed arrays), no per-event
// objects, no text, no ids. Memory only; "Copy speed report" prints it under "Your gestures".
//
// Interface the view can call: ledger.begin(kind, "view"), ledger.frame(ts), ledger.end("view") (W7 Q1-2: the board view
// does, at its background hold and its zoom animation; a frame stamp seen twice counts once). The ledger also watches window
// input in the capture phase (wheel, pointer drag, keys in a card, the rail zoom buttons) so it works without any
// view edit. Frames come from a requestAnimationFrame loop that runs only while a gesture is live.
//
// TODO(Z1): src/frame-clock.js (unit Z1) will own the display frame interval; pass its reader as `frameMs`. Until it
// is merged the ledger measures the median of 20 requestAnimationFrame gaps once, at the first arm.

// Frame-interval buckets in display frames: 1x, 2x, 3-4x, 5-8x, more.
export const FRAME_BUCKETS = ["1x", "2x", "3-4x", "5-8x", "more"];
// Fine histogram edges (ms) for the percentiles. The last bucket is open.
const FRAME_EDGES = [4, 6, 8, 10, 12, 14, 17, 21, 25, 33, 42, 50, 67, 100, 150, 250, 400, 800];
// Event Timing durations (ms).
const EVENT_EDGES = [24, 32, 40, 48, 64, 80, 100, 128, 160, 200, 300, 500, 800, 1500];
export const HITCH_FRAMES = 1.5;
export const GESTURE_FRAME_MS = 50;

export const KINDS = ["pan drag", "wheel pan", "wheel or pinch zoom", "rail zoom step", "card drag", "typing", "opening a board"];

function bucketOf(edges, ms) {
  for (let i = 0; i < edges.length; i += 1) if (ms < edges[i]) return i;
  return edges.length;
}
function percentile(hist, edges, p) {
  let total = 0;
  for (const n of hist) total += n;
  if (!total) return 0;
  const want = Math.max(1, Math.ceil(total * p));
  let seen = 0;
  for (let i = 0; i < hist.length; i += 1) {
    seen += hist[i];
    if (seen >= want) return i < edges.length ? edges[i] : edges[edges.length - 1] * 2;
  }
  return 0;
}
const median = (list) => {
  if (!list.length) return 0;
  const s = [...list].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const r1 = (n) => Math.round((Number(n) || 0) * 10) / 10;

function newStat() {
  return {
    gestures: 0,
    frames: 0,
    spanMs: 0,
    hitchMs: 0,
    worstFrame: 0,
    rel: new Uint32Array(FRAME_BUCKETS.length),
    fine: new Uint32Array(FRAME_EDGES.length + 1),
    events: 0,
    eventHist: new Uint32Array(EVENT_EDGES.length + 1),
    eventWorst: 0,
    owners: new Map(), // owner -> { n, ms } for frames of 50 ms and more
  };
}

export function createSpeedLedger({
  win = globalThis,
  now = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now()),
  raf = (fn) => (typeof win.requestAnimationFrame === "function" ? win.requestAnimationFrame(fn) : 0),
  caf = (id) => { try { win.cancelAnimationFrame?.(id); } catch { /* gone */ } },
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  frameMs = null, // () => ms, from Z1's frame clock when it exists
  enabled = () => true,
} = {}) {
  const stats = new Map();
  const stat = (kind) => {
    let s = stats.get(kind);
    if (!s) { s = newStat(); stats.set(kind, s); }
    return s;
  };
  let live = ""; // the gesture kind now live
  // W7 Q1-2: a gesture the board view opened (begin(kind, "view")). Until the view ends it (end("view")) the window
  // listeners neither switch nor end it: the view knows the kind exactly and when its gesture is over.
  let viewKind = "";
  let liveStart = 0;
  let lastTs = 0;
  let rafId = 0;
  let measured = 0;
  let measuring = false;
  let observer = null;
  let listening = false;
  const timers = new Map();

  const frameInterval = () => {
    let v = 0;
    if (typeof frameMs === "function") { try { v = Number(frameMs()) || 0; } catch { v = 0; } }
    return v > 2 && v < 100 ? v : measured > 2 ? measured : 1000 / 60;
  };

  // The median of 20 requestAnimationFrame gaps, once. Called at idle after load, never during a gesture.
  const measureFrame = () => {
    if (measured || measuring || frameMs) return;
    measuring = true;
    const gaps = [];
    let prev = 0;
    const tick = (ts) => {
      if (prev) gaps.push(ts - prev);
      prev = ts;
      if (gaps.length < 20) { raf(tick); return; }
      measuring = false;
      measured = Math.min(100, Math.max(2, median(gaps)));
    };
    raf(tick);
  };

  const onFrame = (ts) => {
    rafId = 0;
    if (!live) return;
    frame(ts);
    rafId = raf(onFrame);
  };

  function begin(kind, by) {
    if (!enabled() || !kind) return;
    if (by === "view") viewKind = kind;
    else if (viewKind) return;
    if (live === kind) return;
    if (live) end("all");
    live = kind;
    liveStart = now();
    lastTs = 0;
    stat(kind).gestures += 1;
    if (!rafId) rafId = raf(onFrame);
  }

  // One painted frame at timestamp ts (ms).
  function frame(ts) {
    if (!live) return;
    const t = Number(ts) || now();
    if (lastTs) {
      const dt = t - lastTs;
      if (dt > 0 && dt < 5000) {
        const s = stat(live);
        const fm = frameInterval();
        s.frames += 1;
        const k = dt / fm;
        s.rel[k < 1.5 ? 0 : k < 2.5 ? 1 : k < 4.5 ? 2 : k < 8.5 ? 3 : 4] += 1;
        s.fine[bucketOf(FRAME_EDGES, dt)] += 1;
        if (dt > s.worstFrame) s.worstFrame = dt;
        if (dt > fm * HITCH_FRAMES) s.hitchMs += dt - fm * HITCH_FRAMES;
      }
    }
    lastTs = t;
  }

  function end(by) {
    if (by === "view") viewKind = "";
    else if (viewKind && by !== "all") return;
    if (!live) return;
    const s = stat(live);
    s.spanMs += Math.max(0, now() - liveStart);
    live = "";
    lastTs = 0;
    if (rafId) { caf(rafId); rafId = 0; }
  }

  // A frame of 50 ms or more while a gesture was live, with the owner the slow log named for it.
  function attribute(kind, owner, ms) {
    if (!kind || !owner) return;
    const s = stat(kind);
    const o = s.owners.get(owner) || { n: 0, ms: 0 };
    o.n += 1;
    o.ms += Number(ms) || 0;
    s.owners.set(owner, o);
  }

  // A discrete input: an Event Timing duration, or an opening's time to live.
  function discrete(kind, ms) {
    if (!enabled() || !kind) return;
    const s = stat(kind);
    const d = Number(ms) || 0;
    s.events += 1;
    s.eventHist[bucketOf(EVENT_EDGES, d)] += 1;
    if (d > s.eventWorst) s.eventWorst = d;
  }

  // A timer-ended gesture (wheel, typing, rail step): extend the end by `ms` from now.
  const hold = (kind, ms) => {
    begin(kind);
    const old = timers.get(kind);
    if (old != null) clearTimer(old);
    timers.set(kind, setTimer(() => { timers.delete(kind); if (live === kind) end(); }, ms));
  };

  const inBoard = (t) => { try { return Boolean(t?.closest?.(".pxd-root")); } catch { return false; } };
  const kindOfClick = (t) => { try { return t?.closest?.(".pxd-rail__zoom-in, .pxd-rail__zoom-out") ? "rail zoom step" : ""; } catch { return ""; } };
  let down = null;
  const onWheel = (e) => {
    if (!inBoard(e.target)) return;
    hold(e.ctrlKey || e.metaKey ? "wheel or pinch zoom" : "wheel pan", 160);
  };
  const onDown = (e) => {
    if (e.button != null && e.button !== 0) return;
    const t = e.target;
    if (!inBoard(t)) return;
    let editing = false;
    try { editing = Boolean(t.closest?.("input, textarea, button, [contenteditable='true'], .rm-block__input")); } catch { /* gone */ }
    if (editing) return;
    let onCard = false;
    try { onCard = Boolean(t.closest?.(".pxd-item")); } catch { /* gone */ }
    down = { kind: onCard ? "card drag" : "pan drag", x: e.clientX, y: e.clientY };
  };
  const onMove = (e) => {
    if (!down) return;
    if (live !== down.kind && Math.hypot((e.clientX || 0) - (down.x || 0), (e.clientY || 0) - (down.y || 0)) > 4) begin(down.kind);
  };
  const onUp = () => {
    if (!down) return;
    if (live === down.kind) end();
    down = null;
  };
  const onKey = (e) => {
    let typing = false;
    try { typing = Boolean(inBoard(e.target) && e.target?.closest?.("textarea, [contenteditable='true'], .rm-block__input")); } catch { /* gone */ }
    if (typing) hold("typing", 800);
  };
  const onClick = (e) => {
    const kind = kindOfClick(e.target);
    if (kind) hold(kind, 600);
  };

  const listeners = [["wheel", onWheel], ["pointerdown", onDown], ["pointermove", onMove], ["pointerup", onUp], ["pointercancel", onUp], ["keydown", onKey], ["click", onClick]];
  function attach() {
    if (listening || typeof win?.addEventListener !== "function") return;
    listening = true;
    for (const [type, fn] of listeners) { try { win.addEventListener(type, fn, { capture: true, passive: true }); } catch { /* no window */ } }
    const PO = win?.PerformanceObserver;
    if (typeof PO === "function") {
      try {
        observer = new PO((list) => {
          for (const e of list.getEntries()) {
            const name = e.name;
            let kind = "";
            if (name === "keydown" || name === "keypress" || name === "beforeinput" || name === "input") kind = inBoard(e.target) ? "typing" : "";
            else if (name === "click" || name === "pointerup") kind = kindOfClick(e.target);
            if (kind) discrete(kind, e.duration);
          }
        });
        observer.observe({ type: "event", durationThreshold: 16, buffered: false });
      } catch { observer = null; }
    }
  }
  function detach() {
    viewKind = "";
    end("all");
    for (const id of timers.values()) clearTimer(id);
    timers.clear();
    if (listening) {
      listening = false;
      for (const [type, fn] of listeners) { try { win.removeEventListener(type, fn, { capture: true }); } catch { /* gone */ } }
    }
    try { observer?.disconnect?.(); } catch { /* gone */ }
    observer = null;
    down = null;
  }

  function snapshot() {
    const fm = frameInterval();
    const out = [];
    for (const [kind, s] of stats) {
      const owners = [...s.owners].map(([owner, o]) => ({ owner, n: o.n, ms: Math.round(o.ms) })).sort((a, b) => b.ms - a.ms);
      out.push({
        kind,
        gestures: s.gestures,
        frames: s.frames,
        frameMs: r1(fm),
        rel: Object.fromEntries(FRAME_BUCKETS.map((b, i) => [b, s.rel[i]])),
        p50: percentile(s.fine, FRAME_EDGES, 0.5),
        p95: percentile(s.fine, FRAME_EDGES, 0.95),
        hitchPerSec: s.spanMs > 0 ? r1((s.hitchMs / s.spanMs) * 1000) : 0,
        worst: Math.round(s.worstFrame),
        events: s.events,
        eventP50: percentile(s.eventHist, EVENT_EDGES, 0.5),
        eventP95: percentile(s.eventHist, EVENT_EDGES, 0.95),
        eventWorst: Math.round(s.eventWorst),
        owners,
      });
    }
    return out;
  }

  return {
    arm() { attach(); measureFrame(); },
    measure: measureFrame,
    armed: () => listening,
    attach,
    detach,
    begin,
    frame,
    end,
    attribute,
    discrete,
    live: () => live,
    frameInterval,
    snapshot,
    clear() { viewKind = ""; end("all"); stats.clear(); },
  };
}
