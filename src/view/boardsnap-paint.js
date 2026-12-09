// INSTANT-1. Capture a settled board into a snapshot, and paint a snapshot in one
// turn before any Roam read. The painted root uses the live classes (.pxd-root,
// .pxd-item, .pxd-section, header/body) so the cards look and sit exactly like the
// live ones. Shells carry .pxd-item--snap and no listeners; the live renderer adopts
// them by uid, so a persisting card keeps its DOM node through the handoff.

import { lodFonts, lodTier, invZoom, screenPx, gridBackground, paintDotGrid, fitViewport } from "../model/geometry.js";
import { boundsOf } from "../model/board.js";
import { notedSpeedFlags } from "../settings.js";
import {
  SNAP_VERSION,
  SNAP_MAX_ITEMS,
  SNAP_MAX_BOXES,
  LAYER_MAX_NODES,
  buildFace,
  captureFace,
  cleanClasses,
  isSnapViewport,
  itemSig,
  boardStamp,
} from "../model/boardsnap.js";

export const SNAP_CLASS = "pxd-item--snap";
const CHROME_KEEP = /(^|\s)(pxd-toolbar|pxd-rail|pxd-palette|pxd-dock|pxd-mode|pxd-minimap|pxd-props|pxd-resize-grip|pxd-tabs|pxd-fstabs)(\s|$)/;
export const SNAP_ROOT_CLASS = "pxd-snap-root";

const finite = (n) => typeof n === "number" && Number.isFinite(n);
// A board's own #rrggbb background, as the live root carries it inline (the browser reads it back as rgb()).
const ROOT_BG = /^(#[0-9a-f]{6}|rgb\(\d{1,3}, \d{1,3}, \d{1,3}\))$/i;
const rootBg = (value) => (typeof value === "string" && ROOT_BG.test(value.trim()) ? value.trim() : "");

function rootVars(root) {
  const out = {};
  const style = root?.style;
  if (!style) return out;
  const n = Number(style.length) || 0;
  for (let i = 0; i < n; i += 1) {
    const name = style[i];
    if (typeof name !== "string" || !name.startsWith("--pxd-")) continue;
    const value = typeof style.getPropertyValue === "function" ? style.getPropertyValue(name) : "";
    if (value) out[name] = String(value).trim();
  }
  return out;
}

const skipChrome = (el) => {
  const cls = typeof el.getAttribute === "function" ? String(el.getAttribute("class") || "") : "";
  return /(^|\s)(pxd-ports|pxd-handles|pxd-grip|pxd-port|pxd-item__editor|pxd-ctx|pxd-tip|pxd-table-thumb)(\s|$)/.test(cls);
};

// Reads classes, inline styles, attributes and text only. No layout read, no Roam call.
// `prev` is the last snapshot: a card whose body is unmounted now keeps its old face
// while its sig still matches. `thumbs` collects data URLs by key.
export function captureBoardSnap(args = {}) {
  const capture = createBoardSnapCapture(args);
  while (!capture.step(Infinity)) { /* all parts now */ }
  return capture.result();
}

// P8 U2. The same capture in parts: step(ms, clock) captures items until `ms` is spent and is true when finished;
// result() is the snapshot (null when the board had no snapshot). One item at least per step.
export function createBoardSnapCapture({
  uid,
  root,
  board,
  rects,
  vp,
  height = 0,
  width = 0,
  shellOf,
  badges = null,
  tableThumbKey = null,
  threshold = 0.45,
  prev = null,
  thumbs = new Map(),
  now = Date.now,
} = {}) {
  let done = false;
  let out = null;
  const finish = (value) => { done = true; out = value; return true; };
  if (!board?.items || !rects || !isSnapViewport(vp) || typeof shellOf !== "function" || board.items.size > SNAP_MAX_BOXES) finish(null);
  let faced = null;
  let prevItems = null;
  const items = [];
  let order = [];
  let at = 0;
  if (!done) {
    faced = board.items.size > SNAP_MAX_ITEMS ? nearestFaces(board, rects, vp, width, height) : null;
    prevItems = new Map((prev?.items || []).map((item) => [item.uid, item]));
    order = Array.isArray(board.order) ? board.order : [...board.items.keys()];
  }
  const one = (id) => {
    const item = board.items.get(id);
    const rect = rects.get(id);
    const el = shellOf(id);
    if (!item || !rect || !el) return;
    const section = item.type === "section";
    const sig = itemSig(item);
    const cls = cleanClasses(typeof el.getAttribute === "function" ? el.getAttribute("class") : el.className);
    const bare = cls.includes("pxd-item--bare") || cls.includes("pxd-item--collapsed");
    // A big board: a bare box for a card away from the camera (the painter draws no face off screen anyway).
    if (faced && !section && !faced.has(id)) {
      const box = shellBox(el) || rect;
      const out = { uid: id, section, x: box.x, y: box.y, w: box.w, h: box.h, cls: cls.join(" "), sig };
      if (item.parentUid && item.parentUid !== board.uid) out.parent = item.parentUid;
      const stats = badges?.get?.(id);
      if (stats) out.badges = stats;
      items.push(out);
      return;
    }
    let face = captureFace(el, { thumbs, skip: skipChrome });
    const old = prevItems.get(id);
    // A bare body at map zoom is not a face; the last detail face with the same sig is.
    if (!section && bare && old?.face && old.sig === sig && !cls.includes("pxd-item--collapsed")) {
      face = mergeBareFace(face, old.face);
    }
    const box = shellBox(el) || rect;
    const out = {
      uid: id,
      section,
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
      cls: cls.join(" "),
      sig,
      face,
    };
    if (item.parentUid && item.parentUid !== board.uid) out.parent = item.parentUid;
    const stats = badges?.get?.(id);
    if (stats) out.badges = stats;
    const thumb = tableThumbKey?.(item);
    if (thumb) out.thumb = thumb;
    items.push(out);
  };
  const assemble = () => {
    const world = root?.querySelector?.(".pxd-world");
    const edgesEl = world?.querySelector?.("svg.pxd-edges");
    const labelsEl = world?.querySelector?.(".pxd-labels");
    const gridEl = root?.querySelector?.(".pxd-grid");
    const bg = rootBg(root?.style?.backgroundColor);
    const layer = (el) => (el ? captureFace(el, { thumbs, maxNodes: LAYER_MAX_NODES, maxChars: 64 * 1024 }) : null);
    // The toolbar, dock, rail, minimap and props bar, so the snapshot frame is the live frame.
    const chrome = [];
    for (const child of [...(root?.children || [])]) {
      const cls = String(child.getAttribute?.("class") || "");
      if (!CHROME_KEEP.test(cls) || child.hasAttribute?.("hidden")) continue;
      const face = captureFace(child, { thumbs, maxNodes: 300, maxChars: 8 * 1024, canvases: true });
      if (face) chrome.push(face);
    }
    return {
      v: SNAP_VERSION,
      uid: uid || board.uid,
      stamp: boardStamp(board, rects),
      savedAt: now(),
      height: finite(height) ? height : 0,
      width: finite(width) ? width : 0,
      threshold: finite(threshold) ? threshold : 0.45,
      vp: { x: vp.x, y: vp.y, zoom: vp.zoom },
      rootCls: typeof root?.getAttribute === "function" ? root.getAttribute("class") || "" : "",
      rootStyle: rootVars(root),
      grid: gridEl ? { c: cleanClasses(gridEl.getAttribute?.("class") || "").join(" "), ...(bg ? { bg } : {}) } : null,
      edges: layer(edgesEl),
      labels: layer(labelsEl),
      chrome,
      items,
    };
  };
  return {
    step(ms = Infinity, clock = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now())) {
      if (done) return true;
      const t0 = clock();
      do { one(order[at]); at += 1; } while (at < order.length && clock() - t0 < ms);
      if (at >= order.length) finish(assemble());
      return done;
    },
    result: () => out,
  };
}

// The SNAP_MAX_ITEMS cards nearest the camera centre among those in the painted view (a quarter view each side).
function nearestFaces(board, rects, vp, width, height) {
  const w = (width || 1600) / vp.zoom;
  const h = (height || 1000) / vp.zoom;
  const x = -vp.x / vp.zoom - w * 0.25;
  const y = -vp.y / vp.zoom - h * 0.25;
  const cx = x + w * 0.75;
  const cy = y + h * 0.75;
  const near = [];
  for (const [id, r] of rects) {
    if (!r || r.x > x + w * 1.5 || r.x + r.w < x || r.y > y + h * 1.5 || r.y + r.h < y) continue;
    if (board.items.get(id)?.type === "section") continue;
    near.push([id, (r.x + r.w / 2 - cx) ** 2 + (r.y + r.h / 2 - cy) ** 2]);
  }
  near.sort((a, b) => a[1] - b[1]);
  return new Set(near.slice(0, SNAP_MAX_ITEMS).map(([id]) => id));
}

// The shell's own inline box (what the renderer drew, PDF caps included). No layout read.
function shellBox(el) {
  const style = el?.style;
  if (!style) return null;
  const m = /translate\(\s*(-?[\d.e+-]+)px\s*,\s*(-?[\d.e+-]+)px\s*\)/.exec(String(style.transform || ""));
  const w = parseFloat(style.width);
  const h = parseFloat(style.height);
  if (!m || !Number.isFinite(w) || !Number.isFinite(h)) return null;
  const x = Number(m[1]);
  const y = Number(m[2]);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y, w, h } : null;
}

// Keep the live header (title may have changed) and take the old body.
function mergeBareFace(live, old) {
  const kids = Array.isArray(live?.k) ? live.k.slice() : [];
  const oldBody = (old?.k || []).find((kid) => typeof kid === "object" && String(kid.c || "").split(" ").includes("pxd-item__body"));
  if (!oldBody) return live;
  const index = kids.findIndex((kid) => typeof kid === "object" && String(kid.c || "").split(" ").includes("pxd-item__body"));
  if (index >= 0) kids[index] = oldBody;
  else kids.push(oldBody);
  return { ...(live || { t: "div" }), k: kids };
}

// The paint camera: the board's own resolution order (initial, stored, then the
// camera the snapshot was taken with). Fit only when none exists.
export function resolveSnapViewport({ initial, stored, snap, size } = {}) {
  if (isSnapViewport(initial)) return { x: initial.x, y: initial.y, zoom: initial.zoom };
  if (isSnapViewport(stored)) return { x: stored.x, y: stored.y, zoom: stored.zoom };
  if (isSnapViewport(snap?.vp)) return { ...snap.vp };
  const rects = (snap?.items || []).map((item) => ({ x: item.x, y: item.y, w: item.w, h: item.h }));
  const box = size && size.width > 0 && size.height > 0 ? size : { width: snap?.width || 800, height: snap?.height || 560 };
  return fitViewport(boundsOf(rects), box, { padding: 64, maxZoom: 1 });
}

function setVar(el, name, value) {
  try { el.style.setProperty(name, value); } catch { /* stub style */ }
}

function applyCamera(state) {
  const { vp, world, grid, root, threshold, pattern } = state;
  world.style.transform = `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})`;
  const tier = lodTier(vp.zoom, state.tier || "detail", { threshold });
  state.tier = tier;
  root.setAttribute("data-pxd-lod", tier);
  const f = lodFonts(vp.zoom);
  setVar(root, "--pxd-map-font", `${f.map}px`);
  setVar(root, "--pxd-ui", String(f.ui));
  setVar(root, "--pxd-overview-font", `${f.section}px`);
  setVar(root, "--pxd-inv-zoom", String(invZoom(vp.zoom)));
  setVar(root, "--pxd-screen-px", String(screenPx(vp.zoom)));
  if (grid) {
    if (pattern === "dots") paintDotGrid(grid, vp);
    const g = pattern === "dots" ? null : gridBackground(vp, pattern);
    if (g) {
      grid.style.backgroundSize = `${g.size}px ${g.size}px`;
      grid.style.backgroundPosition = `${g.x}px ${g.y}px`;
      // The grid pattern's major lines take the live pitch too (the stylesheet's 120px fits zoom 1 at the origin only).
      if (pattern === "grid") {
        const mod = (v) => ((v % g.major) + g.major) % g.major;
        setVar(grid, "--pxd-grid-major", `${g.major}px`);
        setVar(grid, "--pxd-grid-major-x", `${mod(vp.x)}px`);
        setVar(grid, "--pxd-grid-major-y", `${mod(vp.y)}px`);
      }
    }
  }
}

function el(doc, tag, cls, parent) {
  const node = doc.createElement(tag);
  if (cls) node.className = cls;
  if (parent) parent.append(node);
  return node;
}

// fade (E1, perf2): the live board is under the snapshot (z-index 2) and painted by now. The snapshot stops being the
// snapshot at once (class, attribute, input) and fades out over FADE_MS (opacity only), so the swap to the live board
// is a cross-fade, not a cut. Reduced motion, or no frames: removed at once.
export const SNAP_FADE_MS = 140;
// R4 (speed flag mainFade): the fade waits SNAP_FADE_HOLD frames, then steps opacity from rAF on the main thread. A CSS
// transition ran on the compositor over a live board whose tiles were not rastered yet: frames with the arrows and no
// cards (QA5 nested enter, B #39-#41 and C #85-#87, 3 ms apart). A main-thread opacity commits with the content under it.
export const SNAP_FADE_HOLD = 2;
// Cold-start stall guard: if a hold frame itself took longer than this budget, skip the fade and cut cleanly.
export const SNAP_BUDGET_BLOWN_MS = 60;
const mainFadeOn = () => { try { return notedSpeedFlags().mainFade !== false; } catch { return false; } };
function fadeOnMain(node, raf, nowMs) {
  let held = 0;
  let t0 = 0;
  let prev = nowMs();
  const step = () => {
    if (!node.parentElement) return;
    const t = nowMs();
    if (held < SNAP_FADE_HOLD) {
      if (t - prev > SNAP_BUDGET_BLOWN_MS) {
        try { node.remove(); } catch { /* already gone */ }
        return;
      }
      prev = t;
      held += 1;
      raf(step);
      return;
    }
    if (!t0) t0 = t;
    const k = Math.min(1, (t - t0) / SNAP_FADE_MS);
    node.style.opacity = String(Math.round((1 - k) * 1000) / 1000);
    if (k >= 1) { try { node.remove(); } catch { /* already gone */ } return; }
    raf(step);
  };
  raf(step);
  // A tab in the background stops rAF: the snapshot still leaves.
  setTimeout(() => { try { node.remove(); } catch { /* already gone */ } }, SNAP_FADE_MS + 2000);
}
export function removeBoardSnap(mountEl, { fade = false } = {}) {
  const nodes = mountEl?.querySelectorAll?.(`.${SNAP_ROOT_CLASS}`);
  const win = mountEl?.ownerDocument?.defaultView || globalThis.window;
  let reduce = false;
  try { reduce = Boolean(win?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches); } catch { reduce = false; }
  const raf = typeof win?.requestAnimationFrame === "function" ? win.requestAnimationFrame.bind(win) : null;
  for (const node of [...(nodes || [])]) {
    try { node.__pxdSnap?.off?.(); } catch { /* listeners already gone */ }
    if (fade && !reduce && raf && node.style) {
      try {
        node.classList?.remove?.(SNAP_ROOT_CLASS);
        node.removeAttribute?.("data-pxd-snap");
        node.setAttribute?.("aria-hidden", "true");
        node.style.pointerEvents = "none";
        node.style.willChange = "opacity";
        if (mainFadeOn()) {
          const clock = win?.performance || globalThis.performance;
          fadeOnMain(node, raf, () => (typeof clock?.now === "function" ? clock.now() : Date.now()));
          continue;
        }
        node.style.transition = `opacity ${SNAP_FADE_MS}ms linear`;
        raf(() => { node.style.opacity = "0"; });
        setTimeout(() => { try { node.remove(); } catch { /* already gone */ } }, SNAP_FADE_MS + 60);
        continue;
      } catch { /* fall through: remove now */ }
    }
    try { node.remove(); } catch { /* already gone */ }
  }
}

// Paint into mountEl. Returns { root, shells, state } or null. `faceOk(uid, sig)`
// may veto a stale face (the card keeps its header and an empty body).
export function paintBoardSnap(doc, mountEl, snap, vp, { thumbs = null, faceOk = null, height = 0, fullscreen = false } = {}) {
  if (!doc || !mountEl || !snap || !isSnapViewport(vp)) return null;
  removeBoardSnap(mountEl);
  let root;
  try {
    const rootCls = cleanClasses(snap.rootCls).filter((name) => name !== SNAP_ROOT_CLASS);
    if (!rootCls.includes("pxd-root")) rootCls.unshift("pxd-root");
    if (fullscreen && !rootCls.includes("pxd-root--fullscreen")) rootCls.push("pxd-root--fullscreen");
    root = el(doc, "div", `${rootCls.join(" ")} ${SNAP_ROOT_CLASS}`);
    root.setAttribute("data-pxd-snap", "1");
    root.setAttribute("aria-busy", "true");
    for (const [name, value] of Object.entries(snap.rootStyle || {})) setVar(root, name, value);
    const bg = rootBg(snap.grid?.bg);
    if (bg) root.style.backgroundColor = bg;
    root.style.position = "absolute";
    root.style.left = "0";
    root.style.top = "0";
    root.style.right = "0";
    root.style.bottom = "0";
    root.style.zIndex = "2";
    if (!fullscreen) {
      const h = height || snap.height;
      if (h) root.style.height = `${h}px`;
    } else root.style.height = "auto";
    const viewport = el(doc, "div", "pxd-viewport", root);
    const grid = el(doc, "div", cleanClasses(snap.grid?.c || "pxd-grid").join(" ") || "pxd-grid", viewport);
    const world = el(doc, "div", "pxd-world", viewport);
    const sections = el(doc, "div", "pxd-sections", world);
    const edges = snap.edges ? buildFace(doc, snap.edges, { thumbs }) : null;
    if (edges) world.append(edges);
    const labels = snap.labels ? buildFace(doc, snap.labels, { thumbs }) : null;
    if (labels) world.append(labels);
    const itemsLayer = el(doc, "div", "pxd-items", world);
    const shells = new Map();
    // Offscreen shells get no face: style recalc of the hidden faces cost more than the paint.
    // The box is the captured root size, or a generous default, plus a quarter on each side.
    const boxW = (snap.width || 1600) / vp.zoom;
    const boxH = ((fullscreen ? 0 : height || snap.height) || 1000) / vp.zoom;
    const seen = {
      x: -vp.x / vp.zoom - boxW * 0.25,
      y: -vp.y / vp.zoom - boxH * 0.25,
      w: boxW * 1.5,
      h: boxH * 1.5,
    };
    const onScreen = (item) => item.x < seen.x + seen.w && item.x + item.w > seen.x && item.y < seen.y + seen.h && item.y + item.h > seen.y;
    // A big board's far cards are not drawn at all: the live board builds them later.
    const big = (snap.items?.length || 0) > SNAP_MAX_ITEMS;
    for (const item of snap.items || []) {
      if (big && !item.section && !onScreen(item)) continue;
      const node = el(doc, "div", `${cleanClasses(item.cls).join(" ")} ${SNAP_CLASS}`, item.section ? sections : itemsLayer);
      node.setAttribute("data-uid", item.uid);
      if (node.dataset) node.dataset.uid = item.uid;
      node.style.transform = `translate(${item.x}px, ${item.y}px)`;
      node.style.width = `${item.w}px`;
      node.style.height = `${item.h}px`;
      const okFace = (!faceOk || faceOk(item.uid, item.sig) !== false) && (item.section || onScreen(item));
      for (const kid of Array.isArray(item.face?.k) ? item.face.k : []) {
        const isBody = typeof kid === "object" && String(kid.c || "").split(" ").includes("pxd-item__body");
        if (isBody && !okFace) { el(doc, "div", "pxd-item__body", node); continue; }
        if (!okFace && !item.section && typeof kid === "object" && !String(kid.c || "").split(" ").includes("pxd-item__header")) continue;
        const child = buildFace(doc, kid, { thumbs });
        if (child) node.append(child);
      }
      if (!item.section && !node.querySelector?.(".pxd-item__header")) {
        const header = el(doc, "div", "pxd-item__header");
        node.insertBefore ? node.insertBefore(header, node.firstChild || null) : node.append(header);
      }
      if (!item.section && !node.querySelector?.(".pxd-item__body")) el(doc, "div", "pxd-item__body", node);
      if (item.thumb && thumbs?.get?.(item.thumb)) paintThumbFace(doc, node, thumbs.get(item.thumb));
      shells.set(item.uid, node);
    }
    for (const face of Array.isArray(snap.chrome) ? snap.chrome : []) {
      const node = buildFace(doc, face, { thumbs });
      if (node) root.append(node);
    }
    const pattern = (cleanClasses(snap.grid?.c || "").find((name) => name.startsWith("pxd-grid--")) || "pxd-grid--dots").slice("pxd-grid--".length);
    const state = { vp: { ...vp }, world, grid, root, threshold: finite(snap.threshold) ? snap.threshold : 0.45, pattern, tier: null, moved: false };
    applyCamera(state);
    root.__pxdSnap = { state, shells };
    if (typeof mountEl.insertBefore === "function" && mountEl.firstChild) mountEl.insertBefore(root, mountEl.firstChild);
    else mountEl.append(root);
    return { root, shells, state };
  } catch {
    removeBoardSnap(mountEl);
    return null;
  }
}

export const TABLE_THUMB_CLASS = "pxd-table-thumb";

// A table card's PNG face: an <img> in the body plus a class that shows the body at map zoom.
export function paintThumbFace(doc, shell, dataUrl) {
  if (!shell || typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) return null;
  const body = shell.querySelector?.(".pxd-item__body");
  if (!body) return null;
  let img = body.querySelector?.(`img.${TABLE_THUMB_CLASS}`);
  if (!img) {
    img = doc.createElement("img");
    img.className = TABLE_THUMB_CLASS;
    img.setAttribute("alt", "");
    img.setAttribute("draggable", "false");
    body.append(img);
  }
  if (img.getAttribute("src") !== dataUrl) img.setAttribute("src", dataUrl);
  shell.classList.add("pxd-item--thumb");
  return img;
}

// Wheel pans (pinch / ctrl-wheel zooms) and a drag pans the snapshot camera. The
// first click or key is kept for the live board; nothing else is queued.
export function armSnapGestures(painted, { win = globalThis.window, onFirstGesture = null } = {}) {
  const { root, state } = painted || {};
  if (!root || !state || typeof root.addEventListener !== "function") return () => {};
  let drag = null;
  let gestured = false;
  const wheel = (event) => {
    try { event.preventDefault?.(); } catch { /* passive */ }
    event.stopPropagation?.();
    const vp = state.vp;
    if (event.ctrlKey || event.metaKey) {
      const box = root.getBoundingClientRect?.() || { left: 0, top: 0 };
      const px = (Number(event.clientX) || 0) - (box.left || 0);
      const py = (Number(event.clientY) || 0) - (box.top || 0);
      const zoom = Math.min(4, Math.max(0.05, vp.zoom * Math.exp(-(Number(event.deltaY) || 0) * 0.01)));
      const k = zoom / vp.zoom;
      state.vp = { x: px - (px - vp.x) * k, y: py - (py - vp.y) * k, zoom };
    } else {
      state.vp = { x: vp.x - (Number(event.deltaX) || 0), y: vp.y - (Number(event.deltaY) || 0), zoom: vp.zoom };
    }
    state.moved = true;
    applyCamera(state);
  };
  const move = (event) => {
    if (!drag) return;
    const dx = (Number(event.clientX) || 0) - drag.x;
    const dy = (Number(event.clientY) || 0) - drag.y;
    if (!drag.panning && Math.hypot(dx, dy) < 4) return;
    drag.panning = true;
    state.vp = { x: drag.vp.x + dx, y: drag.vp.y + dy, zoom: drag.vp.zoom };
    state.moved = true;
    applyCamera(state);
  };
  const up = (event) => {
    const was = drag;
    drag = null;
    win?.removeEventListener?.("pointermove", move, true);
    win?.removeEventListener?.("pointerup", up, true);
    if (was && !was.panning && !gestured) {
      gestured = true;
      onFirstGesture?.([was.down, snapEvent(event)]);
    }
  };
  const down = (event) => {
    if (event.button != null && event.button !== 0) return;
    event.stopPropagation?.();
    drag = { x: Number(event.clientX) || 0, y: Number(event.clientY) || 0, vp: { ...state.vp }, panning: false, down: snapEvent(event) };
    win?.addEventListener?.("pointermove", move, true);
    win?.addEventListener?.("pointerup", up, true);
  };
  const key = (event) => {
    if (gestured || !root.isConnected) return;
    const target = event.target;
    if (target && target !== root && !root.contains?.(target) && target !== win?.document?.body) return;
    gestured = true;
    onFirstGesture?.([snapEvent(event)]);
  };
  root.addEventListener("wheel", wheel, { passive: false });
  root.addEventListener("pointerdown", down);
  root.addEventListener("keydown", key);
  const off = () => {
    root.removeEventListener("wheel", wheel, { passive: false });
    root.removeEventListener("pointerdown", down);
    root.removeEventListener("keydown", key);
    win?.removeEventListener?.("pointermove", move, true);
    win?.removeEventListener?.("pointerup", up, true);
  };
  if (root.__pxdSnap) root.__pxdSnap.off = off;
  return off;
}

function snapEvent(event) {
  const out = { type: event?.type };
  for (const key of ["key", "code", "repeat", "shiftKey", "altKey", "metaKey", "ctrlKey", "button", "buttons", "clientX", "clientY", "pointerId", "pointerType"]) {
    if (event?.[key] != null) out[key] = event[key];
  }
  return out;
}
