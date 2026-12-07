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
