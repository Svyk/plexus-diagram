// A Plexus floating surface: a layer on document.body, outside every board root, that takes the keyboard while focus
// is inside it (the board finder, the multi-board chooser, the Parse PDF dialog). Every board's and the Atlas's window
// capture key handler stands down for it, whatever element inside has focus (a button, a row, the layer itself), so
// Arrow, Backspace, Delete, Enter and Escape there never reach a board mounted behind it.
export const FLOAT_ATTR = "data-pxd-float";
export const FLOAT_SELECTOR = `[${FLOAT_ATTR}]`;

// modal: the surface blocks the page behind it (a backdrop): it also gets aria-modal="true".
export function markFloat(el, { modal = false } = {}) {
  if (!el?.setAttribute) return el;
  el.setAttribute(FLOAT_ATTR, "");
  if (modal) el.setAttribute("aria-modal", "true");
  return el;
}

// True when any of the nodes (the key's target, the focused element) sits inside a floating surface.
export function inFloat(...nodes) {
  for (const node of nodes) {
    if (node && typeof node.closest === "function" && node.closest(FLOAT_SELECTOR)) return true;
  }
  return false;
}
