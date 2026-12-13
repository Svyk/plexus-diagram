// RE-2: popovers, the child peek and card menus stay clear of board chrome. The obstacles are the visible dock,
// board bar, rail, minimap, Properties panel and side panel; placement is the PO-3 placer with those rects.

import { placePopover } from "../relchips.js";

export const CHROME_SELECTOR = ".pxd-toolbar, .pxd-dock, .pxd-dock__options, .pxd-dock__more-menu, .pxd-rail, .pxd-minimap, .pxd-props, .pxd-panel";

const visible = (node, win) => {
  if (!node || node.hidden || node.style?.display === "none") return false;
  try {
    const style = win?.getComputedStyle?.(node);
    if (style && (style.display === "none" || style.visibility === "hidden")) return false;
  } catch { /* no computed style */ }
  return true;
};

// Viewport rects of the chrome that is on screen right now. `skip` leaves out nodes that hold the anchor itself
// (a popover opened from the dock may sit over the dock's own button, never over its neighbours).
export function chromeObstacles(root, { win = root?.ownerDocument?.defaultView, skip = null } = {}) {
  const out = [];
  let nodes = [];
  try { nodes = [...(root?.querySelectorAll?.(CHROME_SELECTOR) || [])]; } catch { nodes = []; }
  for (const node of nodes) {
    if (skip && (node === skip || node.contains?.(skip))) continue;
    if (!visible(node, win)) continue;
    const r = node.getBoundingClientRect?.();
    if (!r || !(r.right > r.left) || !(r.bottom > r.top)) continue;
    out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
  }
  return out;
}

// Puts `node` (absolute inside `root`) beside the viewport rect `anchor`. Returns the placement.
// `origin` is the positioned ancestor the left/top are measured from (default: the root).
export function placeNearAnchor(node, anchor, root, { gap = 6, skip = null, origin = root, win = root?.ownerDocument?.defaultView } = {}) {
  const r = root?.getBoundingClientRect?.();
  const o = origin?.getBoundingClientRect?.() || r;
  if (!node || !anchor || !r) return null;
  node.style.maxHeight = "";
  node.style.overflowY = "";
  const size = { w: Number(node.offsetWidth) || 180, h: Number(node.offsetHeight) || 120 };
  const innerW = Number(win?.innerWidth) || 0;
  const innerH = Number(win?.innerHeight) || 0;
  const left = innerW > 0 ? Math.max(r.left, 0) : r.left;
  const top = innerH > 0 ? Math.max(r.top, 0) : r.top;
  const rawRight = r.right || r.left + size.w;
  const rawBottom = r.bottom || r.top + size.h;
  const right = innerW > 0 ? Math.min(rawRight, innerW) : rawRight;
  const bottom = innerH > 0 ? Math.min(rawBottom, innerH) : rawBottom;
  const at = placePopover({
    anchor,
    size,
    viewport: {
      left,
      top,
      right: right > left ? right : rawRight,
      bottom: bottom > top ? bottom : rawBottom,
    },
    gap,
    obstacles: chromeObstacles(root, { win, skip }),
  });
  node.style.left = `${Math.round(at.left - o.left)}px`;
  node.style.top = `${Math.round(at.top - o.top)}px`;
  if (at.maxHeight) {
    node.style.maxHeight = `${at.maxHeight}px`;
    node.style.overflowY = "auto";
  }
  return at;
}

// R10 UI polish: legend chip sits below the full rendered height of the board toolbar (single or wrapped second row).
export function legendTopForToolbar(toolbarHeight, { top = 8, gap = 8, min = 56 } = {}) {
  const h = Number(toolbarHeight);
  if (!Number.isFinite(h) || h <= 0) return min;
  return Math.max(min, Math.ceil(top + h + gap));
}

// R10 UI polish: left safe bound for card toolbars so they never sit over a left-docked tool rail (.pxd-dock).
export function leftDockClearance(dockRect, rootRect, { margin = 8 } = {}) {
  if (!dockRect || !rootRect) return margin;
  const w = Number(dockRect.width) || Math.max(0, (Number(dockRect.right) || 0) - (Number(dockRect.left) || 0));
  const h = Number(dockRect.height) || Math.max(0, (Number(dockRect.bottom) || 0) - (Number(dockRect.top) || 0));
  if (!(w > 0 && h > 0)) return margin;
  const relLeft = (Number(dockRect.left) || 0) - (Number(rootRect.left) || 0);
  const relRight = (Number(dockRect.right) || 0) - (Number(rootRect.left) || 0);
  if (relLeft > 40 || h < w) return margin;
  return Math.max(margin, Math.ceil(relRight + margin));
}

// R10 UI polish: when top/bottom spots for a card toolbar are blocked by the top edge or a neighbour card, pick the
// roomier side beside the card (right or left) if at least `minWidth` fits clear of the left dock and right chrome.
export function chooseBesideRoom({ anchor, leftLimit = 8, rightLimit = 0, gap = 12, margin = 8, minWidth = 140 } = {}) {
  if (!anchor || !(rightLimit > leftLimit)) return null;
  const rightStart = anchor.x + anchor.w + gap;
  const rightRoom = Math.floor(rightLimit - margin - rightStart);
  const leftEnd = anchor.x - gap;
  const leftRoom = Math.floor(leftEnd - leftLimit);
  const candidates = [];
  if (rightRoom >= minWidth) candidates.push({ side: "right", room: rightRoom, left: rightStart });
  if (leftRoom >= minWidth) candidates.push({ side: "left", room: leftRoom, left: leftLimit });
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.room - a.room);
  return candidates[0];
}

export const pointAnchor = (x, y) => ({ left: x, top: y, right: x + 1, bottom: y + 1 });
