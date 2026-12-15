// W7 Q1 (speed flag quietAnims). Endless CSS animations that cannot be seen stop ticking on the main thread.
//
// Cards hold Roam blocks, and other extensions animate them (Task Status Tags spins an in-progress checkbox with two
// endless animations on span.checkmark::before / ::after). Chrome runs a transform or opacity animation on the
// compositor only when its target paints; a card attached in the margin outside the board's box paints nothing, so its
// animations fall back to the main thread and tick every frame (bench board at rest: 16 of 18, 45-50 style recalcs a
// second, 11-13% of the main thread). This pauses those through the Web Animations API and plays them again once seen.
//
// Rules: only CSS animations (a non-empty animationName) whose effect is endless and whose target, or a
// pseudo-element's owner, is inside root. Pause with animation.pause(), resume with animation.play(), and resume only
// what this paused: an animation someone else paused stays paused. No CSS rule, class, attribute, style or layout
// write. hush() works from the registry alone (no getAnimations, no layout read): it runs at gesture start. "Seen" is
// decided by the sweep, from the page as painted, and the sweep runs only from schedule (an idle slot), never inside a
// gesture, a zoom animation or a settle: busy then, it waits for the next sweepSoon (every busy state asks one at its
// end).
const SHELL = ".pxd-item, .pxd-section";
const VIS = { checkOpacity: true, checkVisibilityCSS: true, opacityProperty: true, visibilityProperty: true };

const isEndless = (a) => {
  try {
    if (typeof a?.animationName !== "string" || !a.animationName) return false;
    return a.effect?.getComputedTiming?.()?.iterations === Infinity;
  } catch { return false; }
};
// The element an animation runs on: the target, or the owner of a pseudo-element target (CSSPseudoElement.element).
const ownerOf = (a) => {
  try {
    const t = a?.effect?.target;
    if (!t) return null;
    if (typeof t.getBoundingClientRect === "function") return t;
    return t.element || null;
  } catch { return null; }
};
const onPseudo = (a) => {
  try {
    const e = a?.effect;
    if (typeof e?.pseudoElement === "string" && e.pseudoElement) return true;
    return Boolean(e?.target && typeof e.target.getBoundingClientRect !== "function");
  } catch { return false; }
};
const boxOf = (r) => {
  if (!r) return null;
  const left = Number(r.left) || 0, top = Number(r.top) || 0;
  const width = Number(r.width ?? ((Number(r.right) || 0) - left)) || 0;
  const height = Number(r.height ?? ((Number(r.bottom) || 0) - top)) || 0;
  return { left, top, right: left + width, bottom: top + height, width, height };
};
// A pseudo-element's owner may lay out at zero size while the pseudo paints around it: there the owner's point counts.
const hits = (a, b, point) => (point
  ? a.left <= b.right && a.left >= b.left && a.top <= b.bottom && a.top >= b.top
  : a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top);

// `win` may be passed (the view passes its window); nothing here needs it.
export function createQuietAnims({ root, boardRect = null, isBusy = () => false, schedule = null } = {}) {
  const known = new Set();
  const paused = new Set();
  // The last sweep's verdict per shell (or per owner outside any shell), for an animation that starts between sweeps.
  let verdict = new WeakMap();
  const counts = { sweeps: 0, hushes: 0, starts: 0, resumed: 0, asks: 0, deferred: 0 };
  let armed = false;
  let cancelSoon = null;
  let disposed = false;

  const inRoot = (el) => {
    try { return Boolean(el) && el.isConnected !== false && root.contains(el); } catch { return false; }
  };
  const busyNow = () => { try { return Boolean(isBusy()); } catch { return true; } };
  const shellOf = (el) => { try { return el.closest?.(SHELL) || null; } catch { return null; } };
  const pauseIt = (a) => {
    try {
      if (a.playState !== "running") return;
      a.pause();
      paused.add(a);
    } catch { /* gone */ }
  };
  const playIt = (a) => {
    paused.delete(a);
    try {
      if (a.playState !== "paused") return;
      a.play();
      counts.resumed += 1;
    } catch { /* gone */ }
  };

  const listOf = (el) => {
    try {
      const list = el?.getAnimations?.({ subtree: true });
      return list && typeof list[Symbol.iterator] === "function" ? list : [];
    } catch { return []; }
  };
  const visible = (el) => {
    if (typeof el.checkVisibility !== "function") return true;
    try { return el.checkVisibility(VIS) !== false; } catch { return true; }
  };

  function sweepNow() {
    counts.sweeps += 1;
    if (disposed) return;
    const list = listOf(root);
    const busy = busyNow();
    const current = new Set();
    let box = null;
    const shells = new Map();
    const judged = [new Map(), new Map()];
    const next = new WeakMap();
    const judge = (owner, pseudo) => {
      if (!box) box = boxOf(typeof boardRect === "function" ? boardRect() : null) || boxOf(root.getBoundingClientRect());
      const r = boxOf(owner.getBoundingClientRect());
      const zero = !(r.width > 0 && r.height > 0);
      if (zero && !pseudo) return false;
      if (!hits(r, box, zero)) return false;
      const shell = shellOf(owner);
      if (shell) {
        if (!shells.has(shell)) shells.set(shell, boxOf(shell.getBoundingClientRect()));
        if (!hits(r, shells.get(shell), zero)) return false;
      }
      return visible(owner);
    };
    const seen = (owner, pseudo) => {
      const memo = judged[pseudo ? 1 : 0];
      if (memo.has(owner)) return memo.get(owner);
      let ok = true;
      try { ok = judge(owner, pseudo); } catch { ok = true; }
      memo.set(owner, ok);
      const key = shellOf(owner) || owner;
      if (ok) next.set(key, true);
      else if (!next.has(key)) next.set(key, false);
      return ok;
    };
    for (const a of list) {
      if (!isEndless(a)) continue;
      const owner = ownerOf(a);
      if (!inRoot(owner)) continue;
      current.add(a);
      if (busy || !seen(owner, onPseudo(a))) {
        if (!paused.has(a)) pauseIt(a);
      } else if (paused.has(a)) playIt(a);
    }
    // A target that is gone (or an animation that ended) leaves both sets; one that is gone is never played again.
    known.clear();
    for (const a of current) known.add(a);
    for (const a of [...paused]) if (!current.has(a)) paused.delete(a);
    if (!busy) verdict = next;
  }

  function sweepSoon() {
    counts.asks += 1;
    if (disposed || armed || typeof schedule !== "function") return;
    armed = true;
    let stop = null;
    try {
      stop = schedule(() => {
        armed = false;
        cancelSoon = null;
        if (disposed) return;
        // Busy again before the slot came: no rect read now; the end of that gesture, animation or settle asks again.
        if (busyNow()) { counts.deferred += 1; return; }
        sweepNow();
      });
    } catch { armed = false; return; }
    if (armed) cancelSoon = typeof stop === "function" ? stop : null;
  }

  function hush() {
    counts.hushes += 1;
    if (disposed) return;
    for (const a of known) if (!paused.has(a)) pauseIt(a);
  }

  // A new animation (a card attached, a checkbox that changed state): kept in the registry, and paused at once when a
  // gesture is on or the last sweep saw its shell off the board. One the last sweep did not judge waits for a sweep.
  const onStart = (event) => {
    counts.starts += 1;
    if (disposed) return;
    const busy = busyNow();
    let unknown = false;
    for (const a of listOf(event?.target)) {
      if (!isEndless(a)) continue;
      const owner = ownerOf(a);
      if (!inRoot(owner)) continue;
      known.add(a);
      if (paused.has(a)) continue;
      if (busy) { pauseIt(a); continue; }
      const key = shellOf(owner) || owner;
      const v = verdict.get(key);
      if (v === false) pauseIt(a);
      else if (v !== true) unknown = true;
    }
    if (unknown) sweepSoon();
  };
  const OPTS = { capture: true, passive: true };
  try { root.addEventListener("animationstart", onStart, OPTS); } catch { /* no events */ }

  function dispose() {
    if (disposed) return;
    disposed = true;
    try { root.removeEventListener("animationstart", onStart, OPTS); } catch { /* gone */ }
    try { cancelSoon?.(); } catch { /* gone */ }
    cancelSoon = null;
    armed = false;
    for (const a of [...paused]) playIt(a);
    paused.clear();
    known.clear();
    verdict = new WeakMap();
  }

  const stats = () => ({ known: known.size, pausedByUs: paused.size, ...counts });
  return { hush, sweepSoon, sweepNow, stats, dispose };
}
