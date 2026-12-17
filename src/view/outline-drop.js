// Lazy view controller for Option-dragging cards/sections out of a board into any Roam outline
// (main article, right sidebar, page/zoom view — never inside a Plexus board's own card editors).
// No setPointerCapture, no pull watches, no graph writes until drop, rAF-throttled hit-testing.
import { isDiagramString } from "../discovery.js";
import { decideOutlinePlacement, isBoardTreeNode, OUTLINE_PARENTS_PULL } from "../model/outline-drop.js";
import { classifyString } from "../model/schema.js";
import { blockUidOfInput } from "./cards.js";

export const BADGE_REF = "⌥ Ref";
export const BADGE_ALIAS = "⌥⇧ Alias";
export const BADGE_NONE = "Drop on a Roam outline";

const UID_RE = /^[\w-]{1,64}$/;
const FORBIDDEN_CLOSEST = ".pxd-root, .pxd-portal, .pxd-mount, .pxd-outline-badge, .pxd-outline-line, .pxd-hit-shield, .roam-sidebar-container, .roam-left-sidebar, .rm-topbar, .bp3-overlay, .bp3-portal";
const BOARD_DOM_SELECTOR = ".rm-diagram, .pxd-mount, .pxd-root, button.rm-xparser-default-diagram, .pxd-outline-native, .rm-diagram-title-panel";
const OUTLINE_HOST = ".roam-article, #right-sidebar, .rm-right-sidebar, .rm-sidebar-outline, .roam-body-main";
const INPUT_SELECTOR = ".rm-block__input, textarea[id^='block-input-'], .roam-block[id]";
const ROW_SCAN_CAP = 64;
const ROW_SLACK_PX = 8;
const ANCESTRY_CHECKED_SYM = Symbol.for("pxd.outline.ancestryChecked");

const validUid = (u) => (typeof u === "string" && UID_RE.test(u) ? u : "");

function ownBlockMain(container) {
  return Array.from(container?.children || []).find((c) => c?.classList?.contains?.("rm-block-main")) || null;
}

function isBoardRowMain(main) {
  if (!main) return false;
  if (main.querySelector?.(BOARD_DOM_SELECTOR)) return true;
  const input = main.querySelector?.(INPUT_SELECTOR);
  const text = typeof input?.value === "string" && input.value ? input.value : String(input?.textContent ?? main.textContent ?? "");
  return classifyString(text).kind === "board";
}

function hasBoardZoomOrHeader(topContainer) {
  if (!topContainer) return false;
  const scope = topContainer.closest?.(".rm-sidebar-window, .rm-sidebar-outline, .rm-zoom-block-wrapper, .roam-article") || topContainer.parentElement;
  if (!scope) return false;
  const zooms = scope.querySelectorAll?.(".rm-zoom") || [];
  for (const zoom of zooms) {
    if (zoom.closest?.(".pxd-root") || zoom.closest?.(".roam-block-container")) continue;
    if (zoom.querySelector?.(`.pxd-zoomchip, ${BOARD_DOM_SELECTOR}`)) return true;
    for (const item of zoom.querySelectorAll?.(".rm-zoom-item") || []) {
      if (isDiagramString(item.textContent || "")) return true;
    }
  }
  const headers = scope.querySelectorAll?.(".rm-title-display, h1, .window-headers") || [];
  for (const h of headers) {
    if (h.closest?.(".pxd-root") || h.closest?.(".roam-block-container")) continue;
    if (h.querySelector?.(BOARD_DOM_SELECTOR)) return true;
    if (isDiagramString(h.textContent || "")) return true;
  }
  return false;
}

function isZoomedRootContainer(container) {
  if (!container) return false;
  const parent = container.parentElement;
  if (!parent || parent.classList?.contains?.("rm-block-children")) return false;
  if (parent.closest?.(".roam-block-container")) return false;
  if (container.closest?.(".rm-zoom-block-wrapper")) return true;
  if (container.closest?.(".rm-sidebar-window, .rm-sidebar-outline")) return true;
  if (parent.querySelector?.(".rm-zoom")) return true;
  const scope = container.closest?.(".roam-article");
  if (scope && scope !== parent) {
    for (const z of scope.querySelectorAll?.(".rm-zoom") || []) {
      if (!z.closest?.(".pxd-root") && !z.closest?.(".roam-block-container")) return true;
    }
  }
  return false;
}

function isInsideBoardDom(container, { boardUid = "", known = null, ownsBlock = null } = {}) {
  let cur = container;
  let top = container;
  while (cur) {
    top = cur;
    const main = ownBlockMain(cur);
    const uid = blockUidOfContainer(cur, main, { known });
    if (uid && ((boardUid && uid === boardUid) || ownsBlock?.(uid))) return true;
    if (isBoardRowMain(main)) return true;
    cur = cur.parentElement?.closest?.(".roam-block-container") || null;
  }
  return hasBoardZoomOrHeader(top);
}

function blockUidOfContainer(container, main, { known = null } = {}) {
  const attr = validUid(container?.getAttribute?.("data-block-uid"));
  if (attr) return attr;
  const input = main?.querySelector?.(INPUT_SELECTOR) || container?.querySelector?.(INPUT_SELECTOR);
  return input ? validUid(blockUidOfInput(input, { known })) : "";
}

function visibleRowRect(el) {
  const r = el?.getBoundingClientRect?.();
  return r && r.width > 0 && r.height > 0 ? r : null;
}

function hasVisibleChildren(container) {
  const kidsWrap = Array.from(container?.children || []).find((c) => c?.classList?.contains?.("rm-block-children"));
  if (!kidsWrap) return false;
  for (const child of kidsWrap.children || []) {
    if (!child?.classList?.contains?.("roam-block-container")) continue;
    if (visibleRowRect(child)) return true;
  }
  return false;
}

function nearestRowIn(scope, clientY) {
  if (!scope?.querySelectorAll) return null;
  let best = null;
  let bestDist = Infinity;
  let seen = 0;
  for (const main of scope.querySelectorAll(".rm-block-main")) {
    if (seen >= ROW_SCAN_CAP) break;
    seen += 1;
    if (main.closest?.(".pxd-root")) continue;
    const rect = visibleRowRect(main);
    if (!rect) continue;
    const dist = clientY < rect.top ? rect.top - clientY : clientY > rect.bottom ? clientY - rect.bottom : 0;
    if (dist <= ROW_SLACK_PX && dist < bestDist) {
      const container = main.closest?.(".roam-block-container");
      if (container && !container.closest?.(".pxd-root")) {
        best = { container, main, rect };
        bestDist = dist;
        if (dist === 0) break;
      }
    }
  }
  return best;
}

function findBlockRow(el, clientY) {
  const directMain = el?.closest?.(".rm-block-main");
  if (directMain && !directMain.closest?.(".pxd-root")) {
    const container = directMain.closest?.(".roam-block-container");
    const rect = visibleRowRect(directMain);
    if (container && rect) return { container, main: directMain, rect };
  }
  const kidsWrap = el?.closest?.(".rm-block-children");
  if (kidsWrap && !kidsWrap.closest?.(".pxd-root")) {
    const hit = nearestRowIn(kidsWrap, clientY);
    if (hit) return hit;
  }
  const container = el?.closest?.(".roam-block-container");
  if (container && !container.closest?.(".pxd-root")) {
    const ownMain = Array.from(container.children || []).find((c) => c?.classList?.contains?.("rm-block-main"))
      || container.querySelector?.(".rm-block-main");
    const rect = visibleRowRect(ownMain);
    if (ownMain && rect && clientY >= rect.top - ROW_SLACK_PX && clientY <= rect.bottom + ROW_SLACK_PX) {
      return { container, main: ownMain, rect };
    }
    const hit = nearestRowIn(container, clientY);
    if (hit) return hit;
  }
  const host = el?.closest?.(OUTLINE_HOST);
  if (host) return nearestRowIn(host, clientY);
  return null;
}

// True when the client point lies outside this board's root (either outside its bounding box or over a foreign
// element layered above it).
export function isOutsideBoard({ doc = globalThis.document, root = null, client = null } = {}) {
  if (!client || !Number.isFinite(client.x) || !Number.isFinite(client.y)) return false;
  const r = root?.getBoundingClientRect?.();
  const inRect = Boolean(r && r.width > 0 && r.height > 0 && client.x >= r.left && client.x <= r.right && client.y >= r.top && client.y <= r.bottom);
  if (!inRect) return true;
  if (typeof doc?.elementFromPoint !== "function") return false;
  let el = null;
  try { el = doc.elementFromPoint(client.x, client.y); } catch { el = null; }
  if (!el) return false;
  if (root && (el === root || root.contains?.(el))) return false;
  if (el.classList?.contains?.("pxd-hit-shield") || el.classList?.contains?.("pxd-outline-badge") || el.classList?.contains?.("pxd-outline-line")) return false;
  return true;
}

// Hit-tests the Roam outline under client coordinates via document.elementFromPoint.
// Never matches inside any Plexus board (.pxd-root), any board block's outline tree, topbar, left sidebar, or Blueprint overlay.
// Returns { blockUid, position: "before"|"after"|"child", line: { left, top, width } } or null.
export function resolveOutlineTarget({ doc = globalThis.document, root = null, boardUid = "", client = null, known = null, ownsBlock = null } = {}) {
  if (!doc || !client || !Number.isFinite(client.x) || !Number.isFinite(client.y)) return null;
  if (client.x < 0 || client.y < 0) return null;
  if (typeof doc.elementFromPoint !== "function") return null;
  let el = null;
  try { el = doc.elementFromPoint(client.x, client.y); } catch { el = null; }
  if (!el || el.closest?.(FORBIDDEN_CLOSEST)) return null;
  if (root && (el === root || root.contains?.(el))) return null;
  if (!el.closest?.(OUTLINE_HOST)) return null;
  const found = findBlockRow(el, client.y);
  if (!found) return null;
  const blockUid = blockUidOfContainer(found.container, found.main, { known });
  if (!blockUid) return null;
  if ((boardUid && blockUid === boardUid) || ownsBlock?.(blockUid)) return null;
  if (isInsideBoardDom(found.container, { boardUid, known, ownsBlock })) return null;
  const inputEl = found.main.querySelector?.(INPUT_SELECTOR);
  const inputRect = visibleRowRect(inputEl);
  const textLeft = inputRect ? inputRect.left : found.rect.left + 24;
  const zoomedRoot = isZoomedRootContainer(found.container);
  const placement = decideOutlinePlacement({
    clientX: client.x,
    clientY: client.y,
    rowRect: found.rect,
    textLeft,
    hasOpenChildren: hasVisibleChildren(found.container),
    forbidChild: false,
    zoomedRoot,
  });
  if (!placement) return null;
  return {
    blockUid,
    position: placement.position,
    ...(placement.order !== undefined ? { order: placement.order } : {}),
    line: placement.line,
  };
}

// Floating badge + Roam-style drop line controller for Option-drag out of a board.
export function createOutlineDropCtl({
  doc = globalThis.document,
  win = doc?.defaultView || globalThis,
  root = null,
  boardUid = "",
  host = null,
  ownsBlock = null,
  onDrop = null,
  onRefused = null,
} = {}) {
  let active = false;
  let pending = null;
  let lastTarget = null;
  let rafId = 0;
  let badgeEl = null;
  let lineEl = null;
  let shiftBound = false;

  const known = typeof host?.blockString === "function" ? (u) => host.blockString(u) != null : null;

  const ensureUi = () => {
    if (!doc?.body) return;
    if (!badgeEl) {
      badgeEl = doc.createElement("div");
      badgeEl.className = "pxd-outline-badge pxd-tokens";
      badgeEl.setAttribute("aria-hidden", "true");
      doc.body.append(badgeEl);
    }
    if (!lineEl) {
      lineEl = doc.createElement("div");
      lineEl.className = "pxd-outline-line pxd-tokens";
      lineEl.setAttribute("aria-hidden", "true");
      lineEl.style.display = "none";
      doc.body.append(lineEl);
    }
  };

  const paint = (client, target, shift) => {
    ensureUi();
    if (!badgeEl || !lineEl) return;
    const label = target ? (shift ? BADGE_ALIAS : BADGE_REF) : BADGE_NONE;
    badgeEl.textContent = label;
    badgeEl.classList.toggle("pxd-outline-badge--none", !target);
    badgeEl.classList.toggle("pxd-outline-badge--alias", Boolean(target && shift));
    const vw = Number(win?.innerWidth) || 1280;
    const vh = Number(win?.innerHeight) || 800;
    const bx = Math.max(8, Math.min(vw - 180, Math.round(client.x + 14)));
    const by = Math.max(8, Math.min(vh - 36, Math.round(client.y + 14)));
    badgeEl.style.transform = `translate3d(${bx}px, ${by}px, 0)`;

    if (target?.line) {
      lineEl.style.display = "";
      lineEl.style.width = `${Math.round(target.line.width)}px`;
      lineEl.style.transform = `translate3d(${Math.round(target.line.left)}px, ${Math.round(target.line.top - 1)}px, 0)`;
      lineEl.classList.toggle("pxd-outline-line--child", target.position === "child");
    } else {
      lineEl.style.display = "none";
    }
  };

  const onShiftKey = (event) => {
    if (!active || !pending || event?.key !== "Shift") return;
    const nextShift = Boolean(event.shiftKey);
    if (pending.shift === nextShift) return;
    pending.shift = nextShift;
    paint(pending.client, lastTarget, pending.shift);
  };

  const onWinCancel = () => {
    if (active) clear();
  };

  const bindWin = () => {
    if (shiftBound) return;
    shiftBound = true;
    win?.addEventListener?.("keydown", onShiftKey, true);
    win?.addEventListener?.("keyup", onShiftKey, true);
    win?.addEventListener?.("blur", onWinCancel);
    win?.addEventListener?.("pointercancel", onWinCancel, true);
  };

  const unbindWin = () => {
    if (!shiftBound) return;
    shiftBound = false;
    win?.removeEventListener?.("keydown", onShiftKey, true);
    win?.removeEventListener?.("keyup", onShiftKey, true);
    win?.removeEventListener?.("blur", onWinCancel);
    win?.removeEventListener?.("pointercancel", onWinCancel, true);
  };

  const clear = () => {
    active = false;
    pending = null;
    lastTarget = null;
    if (rafId) {
      try { win?.cancelAnimationFrame?.(rafId); } catch { /* stub */ }
      rafId = 0;
    }
    unbindWin();
    try { badgeEl?.remove?.(); } catch { /* gone */ }
    try { lineEl?.remove?.(); } catch { /* gone */ }
    badgeEl = null;
    lineEl = null;
  };

  const hoverKnown = boardUid ? (u) => u === boardUid : null;

  const runFrame = () => {
    rafId = 0;
    if (!active || !pending) return;
    // Zero Roam queries during pointermove: graph ancestry is resolved once on drop.
    lastTarget = resolveOutlineTarget({ doc, root, boardUid, client: pending.client, known: hoverKnown, ownsBlock });
    paint(pending.client, lastTarget, pending.shift);
  };

  const schedule = () => {
    if (rafId || !active) return;
    const req = win?.requestAnimationFrame;
    if (typeof req === "function") rafId = req(runFrame);
    else runFrame();
  };

  return {
    isActive: () => active,
    target: () => lastTarget,
    move({ uids = [], client = null, shift = false, buttons } = {}) {
      if (buttons === 0) {
        if (active) clear();
        return null;
      }
      if (!isOutsideBoard({ doc, root, client })) {
        if (active) clear();
        return null;
      }
      active = true;
      pending = { uids, client: { x: client.x, y: client.y }, shift: Boolean(shift) };
      bindWin();
      schedule();
      return { outside: true };
    },
    drop({ uids = [], client = null, shift } = {}) {
      const finalClient = client || pending?.client || null;
      const finalShift = shift !== undefined ? Boolean(shift) : Boolean(pending?.shift);
      const target = finalClient
        ? resolveOutlineTarget({ doc, root, boardUid, client: finalClient, known, ownsBlock })
        : lastTarget;
      clear();
      if (!target) return null;
      if (typeof host?.pullEntity === "function") {
        let pulled = null;
        try { pulled = host.pullEntity(OUTLINE_PARENTS_PULL, target.blockUid); } catch { pulled = null; }
        if (isBoardTreeNode(pulled, boardUid)) {
          onRefused?.(BADGE_NONE);
          return null;
        }
        target[ANCESTRY_CHECKED_SYM] = target.blockUid;
      }
      onDrop?.(uids, target, { alias: finalShift });
      return target;
    },
    cancel: clear,
    dispose: clear,
  };
}
