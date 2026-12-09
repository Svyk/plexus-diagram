// R6 S2 (speed flag bodyAttrs): Plexus's page-wide state on <body> (a board on the page, a board full screen, the cover,
// a card editor open) as `data-` attributes, not classes. Another extension's stylesheet has `[class*="zr"] …` descendant rules; with them,
// any change to <body>'s class attribute marks every element in the document for a style recalc. Opening a board over a
// large page restyled 10,000-12,000 elements in one task (110-140 ms at a light load). An attribute only Plexus's own
// rules name invalidates just the elements those rules select. Flag off: the classes, as 3.55.0. Readers accept both.

import { notedSpeedFlags } from "./settings.js";

export const BODY_BOARD = "pxd-has-board";
export const BODY_FULLSCREEN = "pxd-has-fullscreen";
export const BODY_COVER = "pxd-fs-cover";
export const BODY_EDITING = "pxd-editing-active";
const NAMES = [BODY_BOARD, BODY_FULLSCREEN, BODY_COVER, BODY_EDITING];

export const bodyAttrName = (name) => `data-${name}`;

export function bodyAttrsOn() {
  try { return notedSpeedFlags().bodyAttrs !== false; } catch { return true; }
}

// R6 S2 (coveredChips): code that held work back while a full-screen board covered the page hears the state end here.
const watchers = new WeakMap();
export function onBodyState(body, fn) {
  if (!body || typeof fn !== "function") return () => {};
  let set = watchers.get(body);
  if (!set) watchers.set(body, (set = new Set()));
  set.add(fn);
  return () => { set.delete(fn); };
}
function notify(body, name, on) {
  const set = watchers.get(body);
  if (!set?.size) return;
  for (const fn of [...set]) {
    try { fn(name, on); } catch { /* one listener does not stop the rest */ }
  }
}

export function hasBodyState(body, name) {
  if (!body) return false;
  if (body.classList?.contains?.(name)) return true;
  try { return Boolean(body.hasAttribute?.(bodyAttrName(name))); } catch { return false; }
}

// Writes only on a change: a class or attribute set to the value it already has still schedules style invalidation.
export function setBodyState(body, name, on) {
  if (!body) return;
  const want = Boolean(on);
  const attr = bodyAttrName(name);
  if (bodyAttrsOn()) {
    let has = false;
    try { has = Boolean(body.hasAttribute?.(attr)); } catch { has = false; }
    const was = hasBodyState(body, name);
    if (want && !has) body.setAttribute?.(attr, "");
    else if (!want && has) body.removeAttribute?.(attr);
    if (body.classList?.contains?.(name)) body.classList.remove(name);
    if (was !== want) notify(body, name, want);
    return;
  }
  const was = hasBodyState(body, name);
  if (Boolean(body.classList?.contains?.(name)) !== want) body.classList?.toggle?.(name, want);
  try { if (body.hasAttribute?.(attr)) body.removeAttribute?.(attr); } catch { /* no attributes */ }
  if (was !== want) notify(body, name, want);
}

export function clearBodyState(body) {
  for (const name of NAMES) {
    try { if (body?.classList?.contains?.(name)) body.classList.remove(name); } catch { /* gone */ }
    try { if (body?.hasAttribute?.(bodyAttrName(name))) body.removeAttribute?.(bodyAttrName(name)); } catch { /* gone */ }
  }
}
