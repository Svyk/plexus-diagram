// A Plexus floating surface: a layer that takes the keyboard while focus is inside it (the board finder, the multi-board
// chooser, the Parse PDF dialog, Ask AI, Add to board, Convert all, the cloud send sheet, the shortcut sheet).
// Fix R3: one rule for every surface. Each calls markFloat (modal when it blocks what is behind it); test
// hepta-r3-float-surfaces.test.js fails on a dialog that sets aria-modal by hand or a surface left unmarked. Every board's and the Atlas's window
// capture key handler stands down for it, whatever element inside has focus (a button, a row, the layer itself), so
// Arrow, Backspace, Delete, Enter and Escape there never reach a board mounted behind it.
import { notedSpeedFlags } from "../settings.js";

export const FLOAT_ATTR = "data-pxd-float";
export const FLOAT_SELECTOR = `[${FLOAT_ATTR}]`;

// modal: the surface blocks the page behind it (a backdrop): it also gets aria-modal="true".
// W7-W1-5: the modal surfaces markFloat made, so a key does not run querySelectorAll over the document. A key drops
// every surface that is not in the document: each caller marks and appends a surface in one task, and a surface that is
// shown again (the video pane) calls markFloat again on each open. hepta-r3-float-surfaces.test.js keeps every modal
// surface on markFloat.
const modals = new Set();
export function floatModalCount() { return modals.size; }
export function markFloat(el, { modal = false } = {}) {
  if (!el?.setAttribute) return el;
  el.setAttribute(FLOAT_ATTR, "");
  if (modal) {
    el.setAttribute("aria-modal", "true");
    modals.add(el);
  }
  return el;
}

// The keys belong to a surface, not to the board or Atlas `root` that asks: the key's target or the focused element is
// in a surface outside that root, or the key's target is in a modal one inside it (the key reaches that surface's own
// handlers as it bubbles; a key aimed elsewhere while focus rests in it is left to the root, which knows its overlays).
export function floatOwnsKeys(root, target, active) {
  const surfaceOf = (node) => (node && typeof node.closest === "function" ? node.closest(FLOAT_SELECTOR) : null);
  const t = surfaceOf(target);
  if (t && (!root?.contains?.(t) || t.getAttribute?.("aria-modal") === "true")) return true;
  const a = surfaceOf(active);
  if (a && !root?.contains?.(a)) return true;
  // Fix R4: an open modal surface outside the root owns the keys wherever focus went (a press on its title or list
  // padding leaves focus on the body).
  const doc = root?.ownerDocument || target?.ownerDocument || active?.ownerDocument || globalThis.document;
  let setOn = true;
  try { setOn = notedSpeedFlags().floatSet !== false; } catch { setOn = true; }
  if (!setOn) {
    // F1a-2: flag off, the 3.67.0 document lookup (the set is not walked, so it is not kept either).
    modals.clear();
    for (const m of doc?.querySelectorAll?.('[aria-modal="true"]') || []) {
      if (m.hasAttribute?.(FLOAT_ATTR) && m.isConnected !== false && !root?.contains?.(m)) return true;
    }
    return false;
  }
  for (const m of modals) {
    if (m.isConnected === false) {
      modals.delete(m);
      continue;
    }
    if (typeof doc?.contains === "function" && !doc.contains(m)) continue;
    if (m.getAttribute?.("aria-modal") === "true" && m.hasAttribute?.(FLOAT_ATTR) && !root?.contains?.(m)) return true;
  }
  return false;
}

// True when any of the nodes (the key's target, the focused element) sits inside a floating surface.
export function inFloat(...nodes) {
  for (const node of nodes) {
    if (node && typeof node.closest === "function" && node.closest(FLOAT_SELECTOR)) return true;
  }
  return false;
}

// A floating surface sits outside every board root, so it takes the host's tone: Roam's markers, then the body's
// background (never the OS setting first). "dark", "light" or "".
export function hostTone(doc, win) {
  const has = (node, name) => Boolean(node?.classList?.contains?.(name));
  const body = doc?.body;
  const html = doc?.documentElement;
  for (const node of [html, body]) {
    if (has(node, "bp3-dark") || has(node, "rm-dark-theme") || has(node, "bt-theme-dark")) return "dark";
    if (has(node, "roam-body") && has(node, "dark")) return "dark";
  }
  for (const node of [body, html]) {
    let bg = "";
    try { bg = String(win?.getComputedStyle?.(node)?.backgroundColor || ""); } catch { bg = ""; }
    const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%)?)?/.exec(bg);
    if (!m) continue;
    const alpha = m[4] == null ? 1 : Number(m[4]) / (m[5] ? 100 : 1);
    if (alpha < 0.5) continue;
    const luma = (0.2126 * m[1] + 0.7152 * m[2] + 0.0722 * m[3]) / 255;
    return luma < 0.4 ? "dark" : luma > 0.6 ? "light" : "";
  }
  return "";
}
