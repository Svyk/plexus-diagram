// Fullscreen placement, ported from 0.6 canvas.js:66-190. The board fills the article pane:
// below `.rm-topbar`, to the right of the left sidebar, left of the right sidebar. Observers
// follow sidebar animation. The RoamJS breadcrumbs get `.pxd-fs-hide-crumb` while a board is fullscreen.

import { routeLeftZoomedDiagram } from "../discovery.js";
import { notedSpeedFlags } from "../settings.js";
import { BODY_COVER, BODY_FULLSCREEN, bodyAttrsOn, hasBodyState, setBodyState } from "../body-state.js";

const SIDEBAR_SELECTORS = [".roam-sidebar-container", ".rm-left-sidebar", "#roam-sidebar-container"];
const RIGHT_SIDEBAR_SELECTORS = ["#right-sidebar", ".rm-right-sidebar", "[class*=\"right-sidebar\"]"];
const RIGHT_INSET_COLLAPSE_PX = 8;

function raf(callback) {
  const fn = globalThis.requestAnimationFrame;
  if (typeof fn === "function") {
    const id = fn(callback);
    return () => globalThis.cancelAnimationFrame?.(id);
  }
  const id = setTimeout(callback, 16);
  return () => clearTimeout(id);
}

function firstMatch(root, selectors) {
  if (!root?.querySelector) return null;
  for (const selector of selectors) {
    const el = root.querySelector(selector);
    if (el) return el;
  }
  return null;
}

// SW5-A: the topbar's bottom, cached per document while a ResizeObserver on the topbar sees no resize (each
// fullscreen and nested mount read it again). No observer: read every time, as before. A different or detached topbar
// element reads again.
const topbarCache = new WeakMap();
const topbarEntries = new Set();
export const topbarStats = { reads: 0, hits: 0 };
function topbarEntry(root, topbar) {
  let entry = topbarCache.get(root);
  if (entry && entry.el === topbar) return entry;
  if (entry) {
    topbarEntries.delete(entry);
    try { entry.ro?.disconnect?.(); } catch { /* gone */ }
  }
  entry = { root, el: topbar, bottom: null, ro: null };
  const RO = root?.defaultView?.ResizeObserver || globalThis.ResizeObserver;
  if (typeof RO === "function") {
    try {
      const ro = new RO(() => { entry.bottom = null; });
      ro.observe(topbar);
      entry.ro = ro;
    } catch { entry.ro = null; }
  }
  topbarCache.set(root, entry);
  if (entry.ro) topbarEntries.add(entry);
  return entry;
}
export function disposeTopbarCache() {
  for (const entry of topbarEntries) {
    try { entry.ro?.disconnect?.(); } catch { /* gone */ }
    entry.ro = null;
    entry.bottom = null;
    if (entry.root && typeof entry.root === "object") topbarCache.delete(entry.root);
  }
  topbarEntries.clear();
}
export function topbarOffset(root = globalThis.document) {
  const topbar = root?.querySelector?.(".rm-topbar");
  if (!topbar?.getBoundingClientRect) return 0;
  const entry = root && typeof root === "object" ? topbarEntry(root, topbar) : null;
  if (entry?.ro && entry.bottom != null && topbar.isConnected !== false) { topbarStats.hits += 1; return entry.bottom; }
  topbarStats.reads += 1;
  const raw = topbar.getBoundingClientRect().bottom;
  const bottom = Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : 0;
  if (entry?.ro) entry.bottom = bottom;
  return bottom;
}

export function sidebarOffset(root = globalThis.document) {
  const sidebar = firstMatch(root, SIDEBAR_SELECTORS);
  if (!sidebar?.getBoundingClientRect) return 0;
  const rect = sidebar.getBoundingClientRect();
  if (!(Number(rect.width) > 0)) return 0;
  const right = Number(rect.right);
  return Number.isFinite(right) ? Math.max(0, Math.round(right)) : 0;
}

export function fullscreenInsets(root = globalThis.document) {
  const topbarBottom = topbarOffset(root);
  const article = root?.querySelector?.(".rm-article-wrapper");
  if (!article?.getBoundingClientRect) return { top: topbarBottom, left: 0, right: 0, bottom: 0 };
  const rect = article.getBoundingClientRect();
  const top = Math.max(Number(rect.top) || 0, topbarBottom);
  const left = Number.isFinite(Number(rect.left)) ? Math.round(rect.left) : 0;
  const view = root.defaultView || globalThis;
  const vw = Number(view.innerWidth);
  const vh = Number(view.innerHeight);
  let right = 0;
  if (Number.isFinite(Number(rect.right)) && Number.isFinite(vw) && vw > 0) {
    const gap = vw - rect.right;
    right = gap <= RIGHT_INSET_COLLAPSE_PX ? 0 : Math.max(0, Math.round(gap));
  }
  let bottom = 0;
  if (Number.isFinite(Number(rect.bottom)) && Number.isFinite(vh) && vh > 0) bottom = Math.max(0, Math.round(vh - rect.bottom));
  return { top: Math.round(top), left, right, bottom };
}

// C2 (UX4, speed flag fsCover): `body.pxd-fs-cover` hides the article's own content under a fullscreen board
// (extension.css, native guard). Roam renders the zoomed board block's children there, and they showed through for
// about a second while the big board zoomed (zoom-slow-outline.jpg frames 18-19). The feature holds the cover while a
// fullscreen board it unmounted on its own route mounts again (Roam re-rendered the block): the gap is then the
// article background, not the outline. feature.js drops the hold (reconcile, route change, unload).
export const FS_COVER_CLASS = BODY_COVER;
export const COVER_HOLD_MS = 1500;
// WS6: the cover is one fixed element under the fullscreen mount (z-index 18 under 19), placed at the board's insets.
// `visibility: hidden` on .roam-article was inherited by every outline block under it: each fullscreen-in and -out
// restyled ~16,000 elements twice (156 ms UpdateLayoutTree each). The body class stays as the cover's state (feature.js,
// tests); the backdrop element carries its own class, so the class toggle invalidates nothing under <body>.
export const FS_BACKDROP_CLASS = "pxd-fs-backdrop";
export const FS_BACKDROP_ON = "pxd-fs-backdrop--on";
// The breadcrumbs hide by a class on the 0-2 crumb elements: a body-class rule naming them walked all of <body>.
export const FS_CRUMB_HIDE = "pxd-fs-hide-crumb";
const CRUMB_SELECTOR = "#roam-breadcrumbs-panel, .breadcrumbs-content";
let coverHeld = false;
const coverOn = () => { try { return notedSpeedFlags().fsCover !== false; } catch { return true; } };
// R6 S2: <body> state goes through body-state.js (data attributes with the bodyAttrs flag, classes without).
const hasClass = (body, name) => hasBodyState(body, name);
const setClass = (body, name, on) => setBodyState(body, name, on);
// R6 S2: another board still full screen (a board on its own route under the surface) keeps the page state; with the
// flag off a board leaving full screen clears it, as 3.55.0, and the next open sets it again.
function otherFullscreen(root, mount) {
  if (!bodyAttrsOn()) return false;
  try {
    for (const el of root?.querySelectorAll?.(".pxd-mount--fullscreen") || []) if (el !== mount) return true;
  } catch { /* no query */ }
  return false;
}
const backdrops = new WeakMap();
// Roam wraps the entire workspace (including .roam-article and .pxd-mount--fullscreen) inside `#app` which sets
// `isolation: isolate; z-index: 0`. Appending the backdrop to `document.body` placed its z-index 18 in the root
// stacking context above `#app` (z-index 0), blanking out the fullscreen board. Hosting the backdrop inside `#app`
// keeps it in the exact same stacking context as `.pxd-mount--fullscreen` (z-index 19 > 18) while sitting above
// `.roam-article` (z-index auto) and surviving React re-renders of `.roam-article`.
function backdropHost(root) {
  if (!root) return null;
  let app = null;
  try { app = root.querySelector?.("#app") || null; } catch { app = null; }
  if (app && typeof app.append === "function") return app;
  return root.body || null;
}
function backdropOf(root, make) {
  const host = backdropHost(root);
  if (!host) return null;
  const have = backdrops.get(root);
  const parent = have?.parentNode ?? have?.parentElement;
  if (have && (parent === host || parent === undefined)) return have;
  if (have) {
    try {
      if (typeof have.remove === "function") have.remove();
      else have.parentNode?.removeChild?.(have);
    } catch { /* gone */ }
    backdrops.delete(root);
  }
  if (!make || typeof root.createElement !== "function" || typeof host.append !== "function") return null;
  let el = null;
  try {
    el = root.createElement("div");
    el.className = FS_BACKDROP_CLASS;
    el.setAttribute?.("aria-hidden", "true");
    host.append(el);
  } catch { return null; }
  backdrops.set(root, el);
  return el;
}
export function fsBackdrop(root = globalThis.document) {
  return backdrops.get(root) ?? null;
}
// The backdrop is in the page while the body carries the cover class, and leaves it with the class.
function syncBackdrop(root) {
  const on = hasClass(root?.body, FS_COVER_CLASS);
  const el = backdropOf(root, on);
  if (!el) return;
  if (on) {
    if (!el.classList?.contains?.(FS_BACKDROP_ON)) el.classList?.toggle?.(FS_BACKDROP_ON, true);
    return;
  }
  backdrops.delete(root);
  try {
    if (typeof el.remove === "function") el.remove();
    else el.parentNode?.removeChild?.(el);
  } catch { /* gone */ }
}
// The colour behind the article: the first ancestor of the article wrapper (body, html) with a painted background.
// Read once per fullscreen entry, in the first placement, where style is clean.
function pageBackground(root) {
  const view = root?.defaultView;
  if (typeof view?.getComputedStyle !== "function") return "";
  let node = root.querySelector?.(".rm-article-wrapper") || root.body;
  for (let i = 0; node && i < 40; i += 1) {
    let bg = "";
    try { bg = String(view.getComputedStyle(node)?.backgroundColor || ""); } catch { bg = ""; }
    if (bg && bg !== "transparent" && !/^rgba\([^)]*,\s*0\)$/.test(bg)) return bg;
    if (node === root.documentElement) break;
    node = node.parentElement;
  }
  return "";
}
function setCrumbsHidden(root, on) {
  let list = [];
  try { list = root?.querySelectorAll?.(on ? CRUMB_SELECTOR : `.${FS_CRUMB_HIDE}`) || []; } catch { list = []; }
  for (const el of list) {
    if (Boolean(el?.classList?.contains?.(FS_CRUMB_HIDE)) !== Boolean(on)) el?.classList?.toggle?.(FS_CRUMB_HIDE, Boolean(on));
  }
}
function setCover(root, on) {
  const body = root?.body;
  if (!body?.classList) return;
  if (on) {
    coverHeld = false;
    if (coverOn()) setClass(body, FS_COVER_CLASS, true);
  } else if (!coverHeld) {
    setClass(body, FS_COVER_CLASS, false);
  }
  syncBackdrop(root);
}
export function holdFsCover(root, on) {
  const body = root?.body;
  if (!body?.classList) return;
  coverHeld = Boolean(on) && coverOn() && hasClass(body, FS_COVER_CLASS);
  if (!coverHeld && !hasClass(body, BODY_FULLSCREEN)) setClass(body, FS_COVER_CLASS, false);
  syncBackdrop(root);
}

// Toggle fullscreen chrome on the mount element. Returns a disposer that stops following.
export function applyFullscreenChrome(mount, on, root = globalThis.document) {
  mount?.classList?.toggle?.("pxd-mount--fullscreen", Boolean(on));
  const page = Boolean(on) || otherFullscreen(root, mount);
  setClass(root?.body, BODY_FULLSCREEN, page);
  setCover(root, page);
  setCrumbsHidden(root, page);
  if (!on) {
    if (mount?.style) {
      for (const k of ["top", "left", "right", "bottom", "width", "height", "minHeight"]) mount.style[k] = "";
    }
    return () => {};
  }
  let alive = true;
  // WS3: a write only when the value differs from the inline style already there. Rewriting the same seven properties
  // on each observer callback and frame of a sidebar slide invalidated the mount's style every time.
  const put = (name, value) => { if (mount.style[name] !== value) mount.style[name] = value; };
  const putOn = (el, name, value) => { if (el?.style && el.style[name] !== value) el.style[name] = value; };
  let roPlaced = false;
  let placedOnce = false;
  const place = () => {
    if (!alive || !mount?.style) return;
    const box = fullscreenInsets(root);
    put("top", `${box.top}px`);
    put("left", `${box.left}px`);
    put("right", `${box.right}px`);
    put("bottom", `${box.bottom}px`);
    put("width", "auto");
    put("height", "auto");
    // "0px", the form the browser reads back, so an unchanged value compares equal.
    put("minHeight", "0px");
    // The cover sits where the board does. Held past the board, it keeps the last box.
    const back = backdrops.get(root);
    if (back) {
      putOn(back, "top", `${box.top}px`);
      putOn(back, "left", `${box.left}px`);
      putOn(back, "right", `${box.right}px`);
      putOn(back, "bottom", `${box.bottom}px`);
    }
    if (!placedOnce) {
      placedOnce = true;
      if (back) {
        const bg = pageBackground(root);
        if (bg) putOn(back, "backgroundColor", bg);
      }
      // RoamJS may render its breadcrumbs after the board went fullscreen.
      setCrumbsHidden(root, true);
    }
  };
  // One frame callback at a time: the article class observer, the mount fallback and the after-animation passes share
  // it. `frames` more passes run on the frames after (a sidebar slide moves the article for a couple of frames).
  let pending = null;
  let more = 0;
  const tick = () => {
    pending = null;
    if (!alive) return;
    place();
    if (more > 0) { more -= 1; pending = raf(tick); }
  };
  const schedule = (frames = 0) => {
    more = Math.max(more, frames);
    if (!pending) pending = raf(tick);
  };
  const disconnects = [];
  const article = root?.querySelector?.(".rm-article-wrapper");
  const sidebar = firstMatch(root, SIDEBAR_SELECTORS);
  const rightSidebar = firstMatch(root, RIGHT_SIDEBAR_SELECTORS);
  const RO = globalThis.ResizeObserver;
  // POL-5. With a ResizeObserver the first place() runs in its first callback, after the browser's own
  // layout and before paint. A place() here would force a whole-page layout in the middle of the mount.
  // Its callback places at once (layout is clean then: no forced layout), whatever the number of targets that moved.
  let observed = false;
  if (typeof RO === "function") {
    try {
      const ro = new RO(() => { roPlaced = true; place(); });
      // Border box: Roam narrows the article for a docked panel (Live AI's chat) through its padding, and the
      // content box stays the same width, so a default observer never fires when the panel closes.
      if (article) { ro.observe(article, { box: "border-box" }); observed = true; }
      if (sidebar) { ro.observe(sidebar); observed = true; }
      if (rightSidebar && rightSidebar !== sidebar && rightSidebar !== article) { ro.observe(rightSidebar); observed = true; }
      disconnects.push(() => ro.disconnect());
    } catch { /* stub */ }
  }
  if (!observed) place();
  const MO = globalThis.MutationObserver;
  if (typeof MO === "function" && article) {
    try {
      // A class change on the article (sidebar toggles): the observer follows the size; the frames after the change
      // catch a move with no resize. Without an observer it places at once as well, as before.
      const mo = new MO(() => { if (!observed) place(); schedule(1); });
      mo.observe(article, { attributes: true, attributeFilter: ["class"] });
      disconnects.push(() => mo.disconnect());
    } catch { /* stub */ }
  }
  // Mount pass. With an observer it waits a frame and places only if the observer has not: a frame callback reads
  // layout before the browser's own layout, which was the 94-115 ms forced layout of fullscreen-in.
  let fallback = null;
  if (observed) fallback = raf(() => { fallback = raf(() => { fallback = null; if (alive && !roPlaced) place(); }); });
  else schedule(0);
  return () => {
    alive = false;
    pending?.();
    pending = null;
    fallback?.();
    fallback = null;
    disconnects.forEach((d) => d());
  };
}

// Exit fullscreen when the route leaves the zoomed board page.
export function watchRouteExit({ boardUid, onExit, win = globalThis.window } = {}) {
  if (!win?.addEventListener) return () => {};
  const check = () => {
    const hash = win.location?.hash || "";
    if (routeLeftZoomedDiagram(boardUid, hash)) onExit?.();
  };
  win.addEventListener("hashchange", check);
  win.addEventListener("popstate", check);
  return () => {
    win.removeEventListener("hashchange", check);
    win.removeEventListener("popstate", check);
  };
}
