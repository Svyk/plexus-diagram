// R6 F1b S1: same-frame feedback for an open that starts in Plexus (a map tile, a finder or switcher row, a crumb).
// One fixed element on <body> grows from the pressed tile to where the board will show, with the Web Animations API on
// `transform` and `opacity` only: the compositor keeps it moving through a long task on the main thread (a Roam route
// render, a cold mount), where the map's canvas zoom froze after one frame. The element sits at its final rectangle and
// the animation starts from the transform that maps it onto the source, so nothing is laid out per frame. When the board
// paints, `settle` fades the element out over it (the cross-fade); closing a board back to the map plays `shrink`.
// Start code: small, no Roam reads, no writes.

import { hostTone } from "./float-surface.js";

export const PRESS_GROW_CLASS = "pxd-press-grow";
export const GROW_MS = 180;
export const SETTLE_MS = 140;
// No source rectangle (a crumb, a switcher row): a short fade with a small scale-up.
export const BARE_MS = 160;
export const BARE_SCALE = 0.97;
// A board that never reports its paint: the element goes anyway.
export const HOLD_MAX_MS = 6000;
const EASE = "cubic-bezier(0.2, 0, 0, 1)";

const finite = (n) => Number.isFinite(Number(n));
export function validRect(r) {
  return Boolean(r) && finite(r.x) && finite(r.y) && Number(r.w) > 1 && Number(r.h) > 1;
}

// The transform that puts an element laid out at `to` onto `from` (origin top left).
export function mapTransform(from, to) {
  const sx = from.w / to.w;
  const sy = from.h / to.h;
  const dx = from.x - to.x;
  const dy = from.y - to.y;
  const n = (v) => Number(v.toFixed(4));
  return `translate(${n(dx)}px, ${n(dy)}px) scale(${n(sx)}, ${n(sy)})`;
}

// Keyframes for an open: grow from `from` to `to`, or the bare fade-in, or (reduced motion) a plain fade.
export function growFrames({ from = null, to, reduced = false } = {}) {
  if (reduced) return [{ opacity: 0 }, { opacity: 1 }];
  if (validRect(from) && validRect(to)) return [{ transform: mapTransform(from, to), opacity: 0.9 }, { transform: "none", opacity: 1 }];
  return [{ transform: `scale(${BARE_SCALE})`, opacity: 0 }, { transform: "none", opacity: 1 }];
}

// Keyframes for a close: the board's rectangle shrinks into its tile and fades.
export function shrinkFrames({ from, to, reduced = false } = {}) {
  if (reduced || !validRect(from) || !validRect(to)) return [{ opacity: 0.9 }, { opacity: 0 }];
  return [{ transform: "none", opacity: 0.95 }, { transform: mapTransform(to, from), opacity: 0.35 }];
}

export function prefersReducedMotion(win) {
  try { return Boolean(win?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches); } catch { return false; }
}

export function createPressGrow({
  doc = globalThis.document,
  win = globalThis.window,
  reduced = () => prefersReducedMotion(win),
  later = (fn, ms) => { const id = setTimeout(fn, ms); return () => clearTimeout(id); },
  onDone = () => {}, // (kind, reason) after the element left the document: "settled", "cancelled", "timeout", "shrunk"
} = {}) {
  let current = null; // the open in flight: one at a time

  const place = (node, r) => {
    const s = node.style;
    s.left = `${Math.round(r.x)}px`;
    s.top = `${Math.round(r.y)}px`;
    s.width = `${Math.max(1, Math.round(r.w))}px`;
    s.height = `${Math.max(1, Math.round(r.h))}px`;
  };
  const animate = (node, frames, ms) => {
    if (typeof node?.animate !== "function") return null;
    try { return node.animate(frames, { duration: ms, easing: EASE, fill: "both" }); } catch { return null; }
  };
  const makeNode = (r, picture, extra) => {
    if (!doc?.createElement || !doc.body) return null;
    const node = doc.createElement("div");
    // No Web Animations: a still panel would only hide the board, so there is no feedback element at all.
    if (typeof node.animate !== "function") return null;
    node.className = `${PRESS_GROW_CLASS} pxd-tokens${extra ? ` ${extra}` : ""}${picture ? "" : ` ${PRESS_GROW_CLASS}--plain`}`;
    // The tone comes from the host (class markers, then the painted background), never the OS setting.
    // A light host also says so: extension.css falls back to the OS dark setting for a scope with no light marker.
    try {
      const tone = hostTone(doc, win);
      if (tone === "dark") node.classList.add("pxd-tokens--dark");
      else if (tone === "light") node.classList.add("pxd-tokens--light");
    } catch { /* default tokens */ }
    node.setAttribute?.("aria-hidden", "true");
    place(node, r);
    if (picture) {
      try {
        picture.classList?.add?.(`${PRESS_GROW_CLASS}__pic`);
        node.append(picture);
      } catch { /* a plain panel then */ }
    }
    doc.body.append(node);
    return node;
  };
  const removeNode = (node) => {
    try { node?.getAnimations?.().forEach((a) => a.cancel()); } catch { /* gone */ }
    try { node?.remove?.(); } catch { /* gone */ }
  };

  // Starts the grow and returns its handle. `to` is the rectangle the board will cover; `from` the pressed tile (null:
  // the bare fade); `picture` an element (a canvas copy of the tile) or null for a plain card-coloured panel.
  function grow({ from = null, to, picture = null, uid = null } = {}) {
    if (current) current.cancel();
    if (!validRect(to)) return null;
    const node = makeNode(to, picture, null);
    if (!node) return null;
    const isReduced = (() => { try { return reduced() === true; } catch { return false; } })();
    const bare = !validRect(from);
    const anim = animate(node, growFrames({ from, to, reduced: isReduced }), bare || isReduced ? BARE_MS : GROW_MS);
    let ended = false;
    let settling = false;
    let stopHold = null;
    const finish = (reason) => {
      if (ended) return;
      ended = true;
      try { stopHold?.(); } catch { /* timer */ }
      if (current === handle) current = null;
      removeNode(node);
      try { onDone("grow", reason); } catch { /* listener */ }
    };
    const handle = {
      uid,
      node,
      animation: anim,
      bare,
      // The board painted under it: fade out over the board, then go.
      // A grow still running finishes first, so a board that paints at once is not cut in mid-flight.
      settle() {
        if (ended || settling) return;
        settling = true;
        let doneOnce = false;
        const done = () => { if (!doneOnce) { doneOnce = true; finish("settled"); } };
        const fadeOut = () => {
          if (ended) return;
          const fade = animate(node, [{ opacity: 1 }, { opacity: 0 }], SETTLE_MS);
          if (!fade) { done(); return; }
          fade.onfinish = done;
          fade.oncancel = done;
        };
        const running = anim && anim.playState === "running" && anim.finished && typeof anim.finished.then === "function";
        if (running) anim.finished.then(fadeOut, fadeOut);
        else fadeOut();
        // A finish that never comes (a hidden window stops animations): the element still goes.
        later(done, (running ? GROW_MS : 0) + SETTLE_MS + 80);
      },
      // The open failed or was replaced: the element goes at once.
      cancel() { finish("cancelled"); },
      ended: () => ended,
    };
    stopHold = later(() => finish("timeout"), HOLD_MAX_MS);
    current = handle;
    return handle;
  }

  // Closing a board back to the map: its rectangle shrinks into the tile, then goes. Fire and forget.
  function shrink({ from, to, picture = null } = {}) {
    if (!validRect(from)) return null;
    const node = makeNode(from, picture, `${PRESS_GROW_CLASS}--shrink`);
    if (!node) return null;
    const isReduced = (() => { try { return reduced() === true; } catch { return false; } })();
    const anim = animate(node, shrinkFrames({ from, to, reduced: isReduced }), isReduced ? BARE_MS : GROW_MS);
    let ended = false;
    const finish = () => {
      if (ended) return;
      ended = true;
      removeNode(node);
      try { onDone("shrink", "shrunk"); } catch { /* listener */ }
    };
    if (anim) { anim.onfinish = finish; anim.oncancel = finish; }
    later(finish, (isReduced ? BARE_MS : GROW_MS) + 80);
    return { node, animation: anim, ended: () => ended };
  }

  return {
    grow,
    shrink,
    current: () => current,
    settle(uid) {
      if (current && (!uid || !current.uid || current.uid === uid)) current.settle();
    },
    cancel() { current?.cancel(); },
  };
}
