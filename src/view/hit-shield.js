// A transparent layer over the board's visible rect, at the top of the page, while a wheel burst or a moved pointer
// gesture runs. Chrome hit-tests the page for every wheel event, every pointer move, and after every layout under
// a still cursor (its hover update). On a long Roam page each of those walks the page in paint order: 12-15 ms on
// the PhD page, wherever the cursor is, because the board sits inside a z-index:0 stacking context and the page
// after it is tested first. A fixed layer at the top is hit first: 0.1 ms. Nothing renders in it.
export const SHIELD_CLASS = "pxd-hit-shield";
const SAFETY_MS = 1500;
const CLICK_WAIT_MS = 600;
const CLICK_SLOP = 12;
const CHROME_CONTROL = ".pxd-chrome button, .pxd-chrome a, .pxd-chrome [role='button']";

// A text field inside the board has focus (a card's textarea, a label or title input). The shield over it hides the
// field from elementFromPoint, which caret extensions (Roam Caret) read to decide the field is covered.
export function activeTextFieldInside(doc, root) {
  const active = doc?.activeElement;
  if (!active || !root) return false;
  let inside = active === root;
  if (!inside && typeof root.contains === "function") {
    try { inside = Boolean(root.contains(active)); } catch { inside = false; }
  }
  if (!inside) return false;
  const tag = String(active.tagName || "").toUpperCase();
  if (tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT") return true;
  if (active.isContentEditable === true) return true;
  try { return active.getAttribute?.("contenteditable") === "true"; } catch { return false; }
}

export function createHitShield({ doc, root, onWheel, onPress, onSweep, onLeave, enabled = () => true, later } = {}) {
  let el = null;
  let up = false;
  let safety = null;
  const view = () => doc?.defaultView || globalThis;

  // Root rect clipped to the window and to every clipping ancestor (Roam's scroll pane, the sidebar).
  const visibleRect = () => {
    const r = root?.getBoundingClientRect?.();
    if (!r) return null;
    const win = view();
    let left = Math.max(0, r.left);
    let top = Math.max(0, r.top);
    let right = Math.min(win.innerWidth || r.right, r.right);
    let bottom = Math.min(win.innerHeight || r.bottom, r.bottom);
    for (let a = root.parentElement; a && a !== doc.body && a !== doc.documentElement; a = a.parentElement) {
      let cs = null;
      try { cs = win.getComputedStyle?.(a); } catch { cs = null; }
      if (!cs || (cs.overflowX === "visible" && cs.overflowY === "visible")) continue;
      const q = a.getBoundingClientRect?.();
      if (!q) continue;
      left = Math.max(left, q.left); top = Math.max(top, q.top);
      right = Math.min(right, q.right); bottom = Math.min(bottom, q.bottom);
    }
    if (right - left < 8 || bottom - top < 8) return null;
    return { left, top, width: right - left, height: bottom - top };
  };

  const clearSafety = () => {
    if (typeof safety === "function") { try { safety(); } catch { /* cleared */ } }
    else if (safety != null) clearTimeout(safety);
    safety = null;
  };
  const armSafety = () => {
    clearSafety();
    safety = typeof later === "function" ? later(() => { safety = null; drop(); }, SAFETY_MS) : setTimeout(() => { safety = null; drop(); }, SAFETY_MS);
  };

  const drop = () => {
    clearSafety();
    if (!up) return;
    up = false;
    try { el?.remove?.(); } catch { /* gone */ }
  };

  const armChromeClick = (control, down) => {
    let clicked = false;
    let timer = null;
    const onClick = () => { clicked = true; };
    const cleanup = () => {
      try { control.removeEventListener?.("click", onClick, { capture: true }); } catch { /* gone */ }
      try { doc.removeEventListener?.("pointerup", onUp, true); } catch { /* gone */ }
      stopTimer();
    };
    const after = (fn, ms) => (typeof later === "function" ? later(fn, ms) : setTimeout(fn, ms));
    const stopTimer = () => {
      if (typeof timer === "function") { try { timer(); } catch { /* cleared */ } }
      else if (timer != null) clearTimeout(timer);
      timer = null;
    };
    // Released on the control (or within a small slop of the press): click it after the release's own click had
    // its turn, so a browser that does deliver the native click to the control is not clicked twice.
    const onUp = (release) => {
      try { doc.removeEventListener?.("pointerup", onUp, true); } catch { /* gone */ }
      stopTimer();
      if (clicked || control.isConnected === false) { cleanup(); return; }
      let under = null;
      try { under = doc.elementFromPoint?.(release?.clientX, release?.clientY) || null; } catch { under = null; }
      const inside = Boolean(under) && (under === control || Boolean(control.contains?.(under)));
      const near = Math.hypot((release?.clientX || 0) - (down?.clientX || 0), (release?.clientY || 0) - (down?.clientY || 0)) <= CLICK_SLOP;
      if (!inside && !near) { cleanup(); return; }
      timer = after(() => {
        timer = null;
        const skip = clicked || control.isConnected === false;
        cleanup();
        if (!skip) { try { control.click?.(); } catch { /* the control's own handler failed */ } }
      }, 0);
    };
    control.addEventListener?.("click", onClick, { capture: true, once: true });
    doc.addEventListener?.("pointerup", onUp, true);
    timer = after(cleanup, CLICK_WAIT_MS);
  };

  const build = () => {
    el = doc.createElement("div");
    el.className = SHIELD_CLASS;
    el.setAttribute("aria-hidden", "true");
    el.addEventListener("wheel", (event) => {
      armSafety();
      let handled = false;
      try { handled = onWheel?.(event) === true; } catch { handled = false; }
      // A wheel the board does not take must reach what is under the shield: Roam's pane scrolls from the next one.
      if (!handled) drop();
    }, { passive: false });
    // The cursor moved: the next events must reach what is under it. A drag (a button held) keeps the shield: the
    // board raises it on every drag move, and dropping it here rebuilt it per move.
    el.addEventListener("pointermove", (event) => {
      if (!enabled() || activeTextFieldInside(doc, root)) { drop(); return; }
      if (event?.buttons) return;
      let swept = false;
      try { swept = onSweep?.(event) === true; } catch { swept = false; }
      if (swept) { armSafety(); return; }
      drop();
    });
    // A press during the burst goes to the element under it. Board presses are read from pointerdown; the
    // compatibility mousedown that went to the shield is the one the board cancels anyway.
    el.addEventListener("pointerdown", (event) => {
      drop();
      event.preventDefault?.();
      event.stopPropagation?.();
      let target = null;
      try { target = doc.elementFromPoint(event.clientX, event.clientY); } catch { target = null; }
      if (!target) return;
      try { onPress?.(target, event); } catch { /* the press is lost, as without the shield it would not be */ }
      // The real pointerdown went to the shield, now removed, so the browser sends the click to a common ancestor,
      // never to the button under it. Chrome buttons act on click: deliver it on release, once.
      let control = null;
      try { control = target.closest?.(CHROME_CONTROL) || (target.closest?.(".pxd-chrome") ? target : null); } catch { control = null; }
      if (control) armChromeClick(control, event);
    });
    el.addEventListener("contextmenu", () => drop());
    el.addEventListener("pointerleave", (event) => {
      if (!up) return;
      try { onLeave?.(event); } catch { /* leave hook */ }
    });
  };

  // Put the layer up (or keep it up) for a gesture in progress. Cheap when already up.
  const raise = () => {
    if (!enabled() || activeTextFieldInside(doc, root)) { drop(); return false; }
    if (up) { armSafety(); return true; }
    if (!doc?.body || doc.fullscreenElement) return false;
    const rect = visibleRect();
    if (!rect) return false;
    if (!el) build();
    el.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;z-index:2147483646;background:transparent;contain:strict;`;
    doc.body.append(el);
    up = true;
    armSafety();
    return true;
  };

  return { raise, drop, isUp: () => up, element: () => el };
}
