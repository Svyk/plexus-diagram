// R4. <html class="pxd-sidebar-pdf"> while Roam's right sidebar holds a PDF. It replaces a .roam-app:has() rule: a
// :has() anchor above the board re-ran its style invalidation on every DOM change inside the board.

import { notedSpeedFlags } from "../settings.js";

export const SIDEBAR_PDF_CLASS = "pxd-sidebar-pdf";
const PDF = ".rm-pdf-container";

// #right-sidebar by id and .rm-right-sidebar by class: both indexed lookups, no document walk.
// W7-W1-5: the class list is a live collection, and after any DOM change (every key typed) reading it walks the whole
// document again. barState remembers that the last look found no sidebar, so a change with no sidebar added skips it.
const barState = new WeakMap();
let sidebarScans = 0;
export function sidebarPdfScans() { return sidebarScans; }
const sidebars = (doc) => {
  sidebarScans += 1;
  const out = [];
  const byId = doc?.getElementById?.("right-sidebar");
  if (byId) out.push(byId);
  for (const el of doc?.getElementsByClassName?.("rm-right-sidebar") || []) if (el !== byId) out.push(el);
  if (doc && typeof doc === "object") barState.set(doc, out.length > 0);
  return out;
};
const BAR_SELECTOR = "#right-sidebar, .rm-right-sidebar";
const isSidebar = (node) => node?.id === "right-sidebar" || Boolean(node?.classList?.contains?.("rm-right-sidebar"));
const holdsPdf = (node) => Boolean(node?.matches?.(PDF) || node?.querySelector?.(PDF));

// SVG elements and pure edge/label layers inside a board can never be or hold a Roam sidebar or PDF container.
const isBoardGraphics = (node) => {
  if (!node) return false;
  if (node.ownerSVGElement || node.tagName === "svg" || node.tagName === "SVG") return true;
  const cls = typeof node.className === "string" ? node.className : "";
  return Boolean(cls && /\bpxd-(edges|labels|label)\b/.test(cls));
};

// True when these MutationRecords may have changed whether the sidebar holds a PDF. A record inside the board
// costs one contains() per sidebar; board SVG/label batches skip the lookup entirely and repeated targets check once.
export function sidebarPdfDirty(records, marked, doc = globalThis.document) {
  // No PDF shown and no sidebar open at the last look: only a sidebar being added can change that.
  let skipOn = true;
  try { skipOn = notedSpeedFlags().sidebarSkip !== false; } catch { skipOn = true; }
  if (skipOn && !marked && doc && barState.get(doc) === false && !doc.getElementById?.("right-sidebar")) {
    for (const record of records || []) {
      if (isBoardGraphics(record.target)) continue;
      for (const node of record.addedNodes || []) {
        if (node?.nodeType !== 1 || isBoardGraphics(node)) continue;
        let holds = isSidebar(node);
        if (!holds) { try { holds = Boolean(node.querySelector?.(BAR_SELECTOR)); } catch { holds = true; } }
        if (holds) { barState.delete(doc); return true; }
      }
    }
    return false;
  }
  let bars = null;
  const seenTargets = new Set();
  for (const record of records || []) {
    const target = record.target;
    if (isBoardGraphics(target)) continue;
    if (!bars) bars = sidebars(doc);
    if (!seenTargets.has(target)) {
      seenTargets.add(target);
      if (bars.some((bar) => bar === target || bar.contains?.(target))) return true;
    }
    for (const node of record.addedNodes || []) {
      if (node.nodeType === 1 && (isSidebar(node) || (bars.length && bars.some((bar) => node.contains?.(bar))))) return true;
    }
    if (!marked) continue;
    for (const node of record.removedNodes || []) {
      if (node.nodeType === 1 && (isSidebar(node) || holdsPdf(node))) return true;
    }
  }
  return false;
}

export function syncSidebarPdf(doc) {
  const html = doc?.documentElement;
  if (!html?.classList) return false;
  const on = sidebars(doc).some(holdsPdf);
  if (html.classList.contains(SIDEBAR_PDF_CLASS) !== on) html.classList.toggle(SIDEBAR_PDF_CLASS, on);
  return on;
}
