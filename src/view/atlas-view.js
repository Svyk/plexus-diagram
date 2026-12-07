// The Atlas view (spec-plexus-atlas.md sections 5 and 6, drag feedback). One overlay built once and kept attached,
// shown and hidden with `display`. One canvas draws the whole map; the DOM holds only the toolbar, a hover tip, a
// toast and, while open, a context menu. Nothing per diagram is in the DOM.
//
// Speed rules: show() paints inside the call from what the index already holds. Pan, zoom, hover and search make
// no layout read and no Roam read (the canvas box comes from the caller's insets and the window size). One rAF, only
// while something changes. Listeners attach on show and detach on hide. The view never touches history, location,
// roamAlphaAPI or the host: opening, closing and navigation are the caller's `on…` callbacks.
import { previewTheme, previewThemeKey } from "./board-preview-canvas.js";
import { COLOR_FALLBACK, drawAtlas } from "./atlas-draw.js";
import {
  LOD_FEW_PX, MAX_ZOOM, MIN_ZOOM, THUMB_H, TILE_W,
  displayName, fitCamera, hitTest, layoutAtlas, matchesQuery, neighbourTile, prepareQuery, searchKey, unionRect, visibleNodes,
} from "../model/atlas-layout.js";

const TOOLBAR_SPACE = 56;
const DRAG_PX = 4;
const MOTION_MS = 180;
const FADE_MS = 100;
const SETTLE_MS = 140;
const RETURN_MS = 2000;
const EDGE_PX = 48;
const EDGE_SPEED = 16;
const MIN_FIT_TILE_PX = 120;
const TOAST_MS = 4000;
const CLICK_GUARD_MS = 450;

const SVG_NS = "http://www.w3.org/2000/svg";

const isTextField = (t) => {
  if (!t || typeof t !== "object") return false;
  const tag = String(t.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  if (t.isContentEditable) return true;
  if (typeof t.getAttribute === "function" && t.getAttribute("contenteditable") === "true") return true;
  return Boolean(t.closest?.("[contenteditable=\"true\"]"));
};
// Roam's popovers and dialogs (the top bar's date picker, menus) are Blueprint portals.
const BP_LAYER = ".bp3-popover, .bp3-overlay, .bp3-portal";

const ease = (t) => 1 - (1 - t) ** 3;
const lerp = (a, b, t) => a + (b - a) * t;

// The tile menu for an entry: [label, action id] in order.
export function tileMenuItems(e) {
  const items = [["Open", "open"], ["Open in sidebar", "sidebar"], ["Go to block", "goto"]];
  if (e?.parent) items.push(["Move out to page", "out"]);
  if (e && e.kind !== "plexus") items.push(["Convert to Plexus board", "convert"]);
  items.push(["Copy block reference", "copyref"]);
  return items;
}

export function createAtlasView({
  doc = globalThis.document,
  win = globalThis.window,
  mount = null,
  insets = () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  watchInsets = null,
  index,
  actions = null,
  getRecent = () => [],
  settings = null,
  flags = null,
  perf = null,
  onOpen = () => {},
  onOpenSidebar = () => {},
  onGoTo = () => {},
  onOpenPage = () => {},
  onNew = () => {},
  onConvert = () => {},
  onCopyRef = () => {},
  onClose = () => {},
} = {}) {
  const now = () => (typeof win?.performance?.now === "function" ? win.performance.now() : Date.now());
  const setting = (key, def) => {
    const v = typeof settings?.get === "function" ? settings.get(key) : settings?.[key];
    return v === undefined || v === null ? def : v;
  };
  const flagOn = (name) => {
    const v = typeof flags === "function" ? flags(name) : typeof flags?.get === "function" ? flags.get(name) : flags?.[name];
    return v !== false;
  };

  // ---------------------------------------------------------------- DOM (built once)
  const el = (tag, cls, parent, text) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    parent?.append(node);
    return node;
  };
  const icon = (parent, paths) => {
    const svg = doc.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", "14");
    svg.setAttribute("height", "14");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "pxd-atlas__icon");
    const path = doc.createElementNS(SVG_NS, "path");
    path.setAttribute("d", paths);
    svg.append(path);
    parent.append(svg);
    return svg;
  };

  const root = el("div", "pxd-atlas pxd-tokens");
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", "Plexus Diagrams");
  root.style.display = "none";
  const bar = el("div", "pxd-atlas__bar", root);
  el("span", "pxd-atlas__title", bar, "Plexus Diagrams");
  const search = el("input", "pxd-atlas__search", bar);
  search.type = "search";
  search.setAttribute("aria-label", "Search diagrams");
  search.setAttribute("placeholder", "Search diagrams…");
  search.placeholder = "Search diagrams…";
  search.setAttribute("spellcheck", "false");
  const count = el("span", "pxd-atlas__count", bar);
  const countText = doc.createTextNode("");
  count.append(countText);
  const chips = el("div", "pxd-atlas__chips", bar);
  const chip = (label, region) => {
    const b = el("button", "pxd-atlas__chip", chips, label);
    b.type = "button";
    b.dataset.region = region;
    return b;
  };
  const chipRecent = chip("Recent", "region:recent");
  const chipDaily = chip("Daily notes", "region:daily");
  const chipPages = chip("Pages", "region:pages");
  const btn = (cls, label, title) => {
    const b = el("button", `pxd-atlas__btn ${cls}`, bar, label);
    b.type = "button";
    b.setAttribute("title", title);
    b.setAttribute("aria-label", title);
    return b;
  };
  const fitBtn = btn("pxd-atlas__fit", "Fit", "Fit the whole map (0)");
  const newBtn = btn("pxd-atlas__new", "New diagram", "New diagram on today's daily page");
  const closeBtn = btn("pxd-atlas__close", "", "Close (Esc)");
  icon(closeBtn, "M4 4l8 8M12 4l-8 8");
  const canvas = el("canvas", "pxd-atlas__canvas", root);
  canvas.setAttribute("aria-hidden", "true");
  const ctx = (() => { try { return canvas.getContext?.("2d") || null; } catch { return null; } })();
  const tip = el("div", "pxd-atlas__tip", root);
  tip.setAttribute("role", "tooltip");
  tip.style.display = "none";
  const toastEl = el("div", "pxd-atlas__toast", root);
  toastEl.setAttribute("role", "status");
  toastEl.style.display = "none";
  // `mount` is an element or a function that picks one now (the shell's mount rule). show() appends the root again
  // when Roam has rebuilt that element or the root was detached.
  const mountEl = () => {
    try { return (typeof mount === "function" ? mount() : mount) || doc.body || null; } catch { return doc.body || null; }
  };
  const attachRoot = () => {
    const parent = mountEl();
    if (parent && (!root.isConnected || root.parentElement !== parent)) parent.append?.(root);
  };
  attachRoot();

  // ---------------------------------------------------------------- state
  let destroyed = false;
  let open = false;
  let size = { w: 1, h: 1 };
  let box = { top: 0, right: 0, bottom: 0, left: 0 };
  let dpr = 1;
  let layout = null;
  let layoutDirty = true;
  let layoutAspect = 16 / 10;
  let recentKey = "";
  let cam = { tx: 0, ty: 0, zoom: 1 };
  let camSet = false;
  let coldCam = null; // the camera shown while the layout had no tiles yet (first open before the index has rows)
  let fitted = false;
  let preZoomCam = null;
  let focusId = null;
  let markId = null;
  let hoverId = null;
  let hoverPart = null;
  let hoverText = "";
  let cursor = "";
  let matches = null;
  let queryWords = [];
  let gesture = null;
  let raf = null;
  let camAnim = null;
  let slide = null;
  let autopan = null;
  let themeKey = "";
  let theme = null;
  let colors = { ...COLOR_FALLBACK };
  let lastFrame = { clipped: new Map(), visible: [] };
  let settleTimer = null;
  let fadeTimer = null;
  let stopWatch = null;
  let leftAt = 0;
  let refreshing = false;
  let menu = null;
  let lastOpenClick = { uid: null, at: 0 };
  const timers = new Set();
  const attached = [];
  const stats = { draws: 0, layouts: 0, lastDrawMs: 0, showMs: 0, ensureCalls: 0, refreshCalls: 0 };
  const unsubscribe = typeof index?.subscribe === "function" ? index.subscribe(onIndexChange) : null;

  const later = (fn, ms) => {
    const id = win.setTimeout(() => { timers.delete(id); fn(); }, ms);
    timers.add(id);
    return id;
  };
  const cancel = (id) => {
    if (id == null) return;
    timers.delete(id);
    win.clearTimeout(id);
  };
  const listen = (target, type, fn, opts) => {
    if (!target?.addEventListener) return;
    target.addEventListener(type, fn, opts);
    attached.push([target, type, fn, opts]);
  };
  const detachAll = () => {
    while (attached.length) {
      const [target, type, fn, opts] = attached.pop();
      try { target.removeEventListener(type, fn, opts); } catch { /* gone */ }
    }
  };
  const motionOn = () => {
    if (!flagOn("atlasMotion")) return false;
    try { return !win.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches; } catch { return true; }
  };
  const entryOf = (uid) => (uid ? index?.get?.(uid) || null : null);
  const nameOf = (uid) => displayName(entryOf(uid));
  const entries = () => index?.entries?.() || [];

  // ---------------------------------------------------------------- geometry
  const world = (p) => ({ x: (p.x - cam.tx) / cam.zoom, y: (p.y - cam.ty) / cam.zoom });
  const local = (ev) => ({ x: (Number(ev.clientX) || 0) - box.left, y: (Number(ev.clientY) || 0) - box.top });
  const clampZoom = (z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

  const measure = () => {
    let ins;
    try { ins = insets?.() || {}; } catch { ins = {}; }
    const next = { top: Math.max(0, Number(ins.top) || 0), right: Math.max(0, Number(ins.right) || 0), bottom: Math.max(0, Number(ins.bottom) || 0), left: Math.max(0, Number(ins.left) || 0) };
    for (const side of ["top", "right", "bottom", "left"]) {
      const v = `${next[side]}px`;
      if (root.style[side] !== v) root.style[side] = v;
    }
    box = next;
    const vw = Number(win.innerWidth) || 0;
    const vh = Number(win.innerHeight) || 0;
    size = { w: Math.max(1, vw - box.left - box.right), h: Math.max(1, vh - box.top - box.bottom) };
    dpr = Math.min(3, Math.max(1, Number(win.devicePixelRatio) || 1));
    const cw = Math.max(1, Math.round(size.w * dpr));
    const ch = Math.max(1, Math.round(size.h * dpr));
    if (canvas.width !== cw) canvas.width = cw;
    if (canvas.height !== ch) canvas.height = ch;
    const sw = `${size.w}px`;
    const sh = `${size.h}px`;
    if (canvas.style.width !== sw) canvas.style.width = sw;
    if (canvas.style.height !== sh) canvas.style.height = sh;
  };

  // The board's signals (board-view isDarkHost / isDarkLookingHost / isLightHost): dark markers on an ancestor,
  // <body> or <html>; failing those, the luma of the first opaque background up the tree. Read on show only.
  const hostTone = () => {
    const has = (node, name) => Boolean(node?.classList?.contains?.(name));
    for (let node = root.parentElement; node; node = node.parentElement) {
      if (has(node, "bp3-dark") || has(node, "rm-dark-theme") || has(node, "bt-theme-dark")) return "dark";
      if (has(node, "roam-body") && has(node, "dark")) return "dark";
    }
    const body = doc.body;
    const html = doc.documentElement;
    if (has(html, "bp3-dark") || has(body, "bp3-dark") || has(body, "bt-theme-dark") || has(body, "rm-dark-theme")) return "dark";
    if (has(body, "roam-body") && has(body, "dark")) return "dark";
    try {
      for (let node = root.parentElement; node; node = node.parentElement) {
        const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%)?)?/.exec(String(win.getComputedStyle?.(node)?.backgroundColor || ""));
        if (!m) continue;
        const alpha = m[4] == null ? 1 : Number(m[4]) / (m[5] ? 100 : 1);
        if (alpha < 0.5) continue;
        const luma = (0.2126 * m[1] + 0.7152 * m[2] + 0.0722 * m[3]) / 255;
        return luma < 0.4 ? "dark" : luma > 0.6 ? "light" : "";
      }
    } catch { /* no styles */ }
    return "";
  };
  const applyTheme = () => {
    const tone = hostTone();
    root.classList.toggle("pxd-tokens--dark", tone === "dark");
    root.classList.toggle("pxd-tokens--light", tone === "light");
    const key = previewThemeKey(doc, root);
    if (key === themeKey && theme) return;
    themeKey = key;
    theme = previewTheme(doc, root);
    let style = null;
    try { style = win.getComputedStyle?.(root) || null; } catch { style = null; }
    const read = (name, fb) => {
      try { return String(style?.getPropertyValue?.(name) || "").trim() || fb; } catch { return fb; }
    };
    colors = {
      surface: read("--pxd-surface", COLOR_FALLBACK.surface),
      card: read("--pxd-card", COLOR_FALLBACK.card),
      border: read("--pxd-border", COLOR_FALLBACK.border),
      strong: read("--pxd-border-strong", COLOR_FALLBACK.strong),
      text: read("--pxd-text", COLOR_FALLBACK.text),
      muted: read("--pxd-muted", COLOR_FALLBACK.muted),
      accent: read("--pxd-accent", COLOR_FALLBACK.accent),
      accentSoft: read("--pxd-accent-soft", COLOR_FALLBACK.accentSoft),
      danger: read("--pxd-red-line", COLOR_FALLBACK.danger),
      chrome: read("--pxd-chrome-bg", COLOR_FALLBACK.chrome),
      font: theme?.font || COLOR_FALLBACK.font,
    };
  };

  // ---------------------------------------------------------------- layout and camera
  const relayout = (animate) => {
    const old = layout;
    layout = layoutAtlas(entries(), { recent: currentRecent, aspect: layoutAspect });
    layoutDirty = false;
    stats.layouts += 1;
    if (animate && old && motionOn()) {
      const from = new Map();
      for (const n of old.nodes) from.set(n.id, n.rect);
      slide = { from, start: now() };
    } else slide = null;
    if (focusId && !layout.byId.has(focusId)) {
      const uid = old?.byId?.get(focusId)?.uid;
      focusId = uid && layout.tileOf.has(uid) ? layout.tileOf.get(uid).id : null;
    }
    if (markId && !layout.byId.has(markId)) markId = null;
    chipRecent.style.display = layout.byId.has("region:recent") ? "" : "none";
    chipDaily.style.display = layout.byId.has("region:daily") ? "" : "none";
    chipPages.style.display = layout.byId.has("region:pages") ? "" : "none";
    if (matches) runSearch({ move: false });
    else setCount(`${entries().length} ${entries().length === 1 ? "diagram" : "diagrams"}`);
  };
  let currentRecent = [];

  const rectOf = (n) => {
    if (!slide) return n.rect;
    const from = slide.from.get(n.id);
    if (!from) return n.rect;
    const t = ease(Math.min(1, (now() - slide.start) / MOTION_MS));
    return { x: lerp(from.x, n.rect.x, t), y: lerp(from.y, n.rect.y, t), w: lerp(from.w, n.rect.w, t), h: lerp(from.h, n.rect.h, t) };
  };

  const fitAll = () => fitCamera(layout?.bounds, size, { top: TOOLBAR_SPACE, margin: 24, maxZoom: 1 });
  const fitRect = (rect, maxZoom = 1) => fitCamera(rect, size, { top: TOOLBAR_SPACE, margin: 32, maxZoom });
  const firstCamera = () => {
    const fit = fitAll();
    if (TILE_W * fit.zoom >= MIN_FIT_TILE_PX || !layout?.bounds) return { cam: fit, fitted: true };
    const zoom = MIN_FIT_TILE_PX / TILE_W;
    return { cam: { tx: 24 - layout.bounds.x * zoom, ty: TOOLBAR_SPACE + 12 - layout.bounds.y * zoom, zoom }, fitted: false };
  };
  // The first camera is chosen when the layout first has tiles, in the frame that first draws them. A pan or zoom made
  // while the map was still empty is kept.
  const hasTiles = () => Boolean(layout?.tileOf?.size);
  const chooseFirstCamera = () => {
    if (camSet || !hasTiles()) return false;
    const moved = coldCam && (cam.tx !== coldCam.tx || cam.ty !== coldCam.ty || cam.zoom !== coldCam.zoom);
    if (moved) fitted = false;
    else {
      camAnim?.resolve?.();
      camAnim = null;
      const first = firstCamera();
      cam = first.cam;
      fitted = first.fitted;
    }
    camSet = true;
    coldCam = null;
    return true;
  };
  const tileVisible = (n) => {
    const x = n.rect.x * cam.zoom + cam.tx;
    const y = n.rect.y * cam.zoom + cam.ty;
    return x >= 0 && y >= TOOLBAR_SPACE - 8 && x + n.rect.w * cam.zoom <= size.w && y + n.rect.h * cam.zoom <= size.h && TILE_W * cam.zoom >= LOD_FEW_PX * 0.5;
  };
  const centreOn = (n, zoom = cam.zoom) => {
    const z = TILE_W * zoom < LOD_FEW_PX ? Math.max(zoom, MIN_FIT_TILE_PX / TILE_W) : zoom;
    const cx = n.rect.x + n.rect.w / 2;
    const cy = n.rect.y + n.rect.h / 2;
    return { tx: size.w / 2 - cx * z, ty: (size.h + TOOLBAR_SPACE) / 2 - cy * z, zoom: z };
  };

  const setCam = (next, { animate = false, ms = MOTION_MS } = {}) => {
    const to = { tx: next.tx, ty: next.ty, zoom: clampZoom(next.zoom) };
    if (animate && motionOn() && open) {
      return new Promise((resolve) => {
        camAnim?.resolve?.();
        camAnim = { from: { ...cam }, to, start: now(), ms, resolve };
        invalidate();
      });
    }
    camAnim?.resolve?.();
    camAnim = null;
    cam = to;
    invalidate();
    settleSoon();
    return Promise.resolve();
  };

  // ---------------------------------------------------------------- drawing
  function invalidate() {
    if (!open || raf != null || destroyed) return;
    raf = win.requestAnimationFrame?.(frame) ?? null;
  }
  function frame() {
    raf = null;
    if (!open || destroyed) return;
    let more = false;
    const t = now();
    if (camAnim) {
      const k = Math.min(1, (t - camAnim.start) / camAnim.ms);
      const e = ease(k);
      const { from, to } = camAnim;
      // Zoom eases in log space so the move feels even at every scale.
      const z = Math.exp(lerp(Math.log(from.zoom), Math.log(to.zoom), e));
      const s = (z - from.zoom) / ((to.zoom - from.zoom) || 1);
      const f = Math.abs(to.zoom - from.zoom) < 1e-9 ? e : s;
      cam = { tx: lerp(from.tx, to.tx, f), ty: lerp(from.ty, to.ty, f), zoom: z };
      if (k >= 1) {
        cam = { ...to };
        const done = camAnim.resolve;
        camAnim = null;
        done?.();
        settleSoon();
      } else more = true;
    }
    if (slide && t - slide.start >= MOTION_MS) slide = null;
    else if (slide) more = true;
    if (autopan && gesture?.kind === "drag") {
      cam = { ...cam, tx: cam.tx + autopan.dx, ty: cam.ty + autopan.dy };
      updateDrag();
      more = true;
    }
    draw();
    if (more) invalidate();
  }
  function draw() {
    if (!ctx || !open) return;
    const t0 = now();
    const d = gesture?.kind === "drag" ? gesture : null;
    lastFrame = drawAtlas(ctx, {
      size, dpr, cam, layout, rectOf, entryOf, nameOf, theme: theme || previewTheme(doc, root), colors,
      focusId, markId, hoverId, hoverPart, matches, now, sliding: Boolean(slide),
      drag: d ? {
        nodeId: d.nodeId,
        ghost: d.ghost,
        targetRect: d.targetNode ? rectOf(d.targetNode) : null,
        ok: d.ok,
        label: d.label,
        px: d.p.x,
        py: d.p.y,
      } : null,
    });
    stats.draws += 1;
    stats.lastDrawMs = now() - t0;
  }

  // ---------------------------------------------------------------- thumbnails and refresh
  const needsMini = (e) => Boolean(e) && (!e.mini || e.miniState !== "full" || e.stale === true);
  function requestMinis() {
    if (!open || !layout || typeof index?.ensureMinis !== "function") return;
    const cx = (size.w / 2 - cam.tx) / cam.zoom;
    const cy = (size.h / 2 - cam.ty) / cam.zoom;
    const view = { x: -cam.tx / cam.zoom, y: -cam.ty / cam.zoom, w: size.w / cam.zoom, h: size.h / cam.zoom };
    const seen = new Set();
    const list = [];
    for (const n of visibleNodes(layout, view)) {
      if (n.type !== "tile" || seen.has(n.uid)) continue;
      seen.add(n.uid);
      if (!needsMini(entryOf(n.uid))) continue;
      const dx = n.rect.x + n.rect.w / 2 - cx;
      const dy = n.rect.y + n.rect.h / 2 - cy;
      list.push({ uid: n.uid, d: dx * dx + dy * dy });
    }
    if (!list.length) return;
    list.sort((a, b) => a.d - b.d);
    stats.ensureCalls += 1;
    try { index.ensureMinis(list.map((x) => x.uid)); } catch { /* index */ }
  }
  function settleSoon() {
    if (!open) return;
    cancel(settleTimer);
    settleTimer = later(() => { settleTimer = null; requestMinis(); }, SETTLE_MS);
  }
  function refreshOpen() {
    if (!open || refreshing || typeof index?.refresh !== "function") return;
    refreshing = true;
    stats.refreshCalls += 1;
    let done;
    try { done = Promise.resolve(index.refresh()); } catch { done = Promise.resolve(); }
    done.catch(() => {}).then(() => {
      refreshing = false;
      requestMinis();
    });
  }
  function onIndexChange(change = {}) {
    if (destroyed) return;
    if (change?.membership) {
      layoutDirty = true;
      if (open) {
        const cold = !camSet;
        if (cold) layoutAspect = size.w / Math.max(1, size.h - TOOLBAR_SPACE);
        relayout(!cold);
        if (cold) chooseFirstCamera();
        invalidate();
        settleSoon();
      }
      return;
    }
    if (open) invalidate();
  }

  // ---------------------------------------------------------------- search
  const setCount = (text) => { if (countText.textContent !== text) countText.textContent = text; };
  function runSearch({ move = true } = {}) {
    queryWords = prepareQuery(search.value);
    const all = entries();
    if (!queryWords.length) {
      matches = null;
      setCount(`${all.length} ${all.length === 1 ? "diagram" : "diagrams"}`);
      invalidate();
      return;
    }
    matches = new Set();
    for (const e of all) if (matchesQuery(searchKey(e), queryWords)) matches.add(e.uid);
    setCount(`${matches.size} of ${all.length}`);
    if (layout) {
      const rects = [];
      let first = null;
      for (const n of layout.nodes) {
        if (n.type !== "tile" || n.recent || !matches.has(n.uid)) continue;
        first ??= n;
        rects.push(n.rect);
      }
      const focused = layout.byId.get(focusId);
      if (!focused || !matches.has(focused.uid)) focusId = first?.id ?? null;
      if (move && rects.length) {
        fitted = false;
        setCam(fitRect(unionRect(rects), 1), { animate: true });
      }
    }
    invalidate();
  }
  const clearSearch = () => {
    search.value = "";
    runSearch({ move: false });
  };
  const openFocused = (sidebar) => {
    let n = layout?.byId?.get(focusId);
    if (matches && (!n || !matches.has(n.uid))) n = layout?.nodes?.find((x) => x.type === "tile" && !x.recent && matches.has(x.uid)) || null;
    if (!n?.uid) return;
    if (sidebar) onOpenSidebar(n.uid);
    else openTile(n.uid);
  };
  const openTile = (uid) => {
    const t = now();
    if (lastOpenClick.uid === uid && t - lastOpenClick.at < CLICK_GUARD_MS) return;
    lastOpenClick = { uid, at: t };
    onOpen(uid);
  };

  // ---------------------------------------------------------------- tip, cursor
  const setCursor = (c) => {
    if (cursor === c) return;
    cursor = c;
    canvas.style.cursor = c;
  };
  const showTip = (text, p) => {
    if (!text) {
      if (hoverText) {
        hoverText = "";
        tip.style.display = "none";
      }
      return;
    }
    if (hoverText !== text) {
      hoverText = text;
      tip.textContent = text;
      tip.style.display = "";
    }
    const x = Math.min(p.x + 12, size.w - 240);
    tip.style.transform = `translate(${Math.max(4, Math.round(x))}px, ${Math.round(p.y + 18)}px)`;
  };
  const hover = (p) => {
    const w = world(p);
    const hit = layout ? hitTest(layout, w.x, w.y) : null;
    const id = hit?.node?.id ?? null;
    const part = hit?.part ?? null;
    if (id !== hoverId || part !== hoverPart) {
      hoverId = id;
      hoverPart = part;
      invalidate();
    }
    const n = hit?.node;
    const clickable = n && (n.type === "tile" || part === "header");
    setCursor(clickable ? "pointer" : "grab");
    // A container whose name was left out at this zoom is named by the tip anywhere over it.
    const named = n && (n.type === "tile" ? part === "caption" || TILE_W * cam.zoom < LOD_FEW_PX : part === "header" || lastFrame.omitted?.has(n.id));
    const clipped = named ? lastFrame.clipped.get(n.id) : "";
    const small = n?.type === "tile" && TILE_W * cam.zoom < LOD_FEW_PX && !clipped ? captionOf(n) : "";
    showTip(clipped || small, p);
  };
  const captionOf = (n) => {
    const e = entryOf(n.uid);
    const name = nameOf(n.uid).text;
    return e?.day ? `${e.day} · ${name}` : name;
  };

  // ---------------------------------------------------------------- drag and drop
  const homeOf = (n) => {
    // The container a dragged tile sits in, for "move out": the container around the board's own container when it
    // holds nested boards, else the container around the tile.
    const own = layout?.byId?.get(`board:${n.uid}`);
    const start = !n.recent && own ? own : n;
    const home = layout?.byId?.get(start.parentId);
    return home?.role === "board" ? home.id : null;
  };
  const resolveTarget = (p) => {
    const g = gesture;
    const w = world(p);
    // Still over the tile the drag started on: a wobble during a click, never a move (out, or to its own page).
    const own = g.node?.rect;
    if (own && w.x >= own.x && w.x <= own.x + own.w && w.y >= own.y && w.y <= own.y + own.h) return null;
    const hit = hitTest(layout, w.x, w.y, { skip: g.nodeId });
    const n = hit?.node;
    if (!n) return null;
    if (n.type === "tile") {
      if (n.recent || n.uid === g.uid) return null;
      return { node: n, target: { type: "board", uid: n.uid } };
    }
    if (n.role === "board") {
      if (n.uid === g.uid) return null;
      if (n.id === g.homeId && entryOf(g.uid)?.parent) return { node: n, target: { type: "out" } };
      return { node: n, target: { type: "board", uid: n.uid } };
    }
    if (n.role === "page" && n.uid) return { node: n, target: { type: "page", uid: n.uid } };
    return null;
  };
  const keyOf = (t) => (t ? `${t.type}:${t.uid || ""}` : "");
  function updateDrag() {
    const g = gesture;
    if (!g || g.kind !== "drag") return;
    const r = resolveTarget(g.p);
    const key = keyOf(r?.target);
    if (key !== g.targetKey) {
      g.targetKey = key;
      g.targetNode = r?.node || null;
      g.target = r?.target || null;
      if (r?.target) {
        let verdict;
        try { verdict = actions?.canDrop?.(g.uid, r.target) || { ok: false, label: "" }; } catch { verdict = { ok: false, label: "" }; }
        g.ok = Boolean(verdict.ok);
        g.label = String(verdict.label || "");
      } else {
        g.ok = false;
        g.label = "";
      }
    }
    const k = Math.max(0.5, Math.min(1, cam.zoom));
    const gw = g.node.rect.w * k;
    const gh = g.node.rect.h * k;
    g.ghost = { x: g.p.x - g.grab.x * gw, y: g.p.y - g.grab.y * gh, w: gw, h: gh };
  }
  const updateAutopan = (p) => {
    const g = gesture;
    if (!g || g.kind !== "drag") { autopan = null; return; }
    const top = TOOLBAR_SPACE;
    const push = (d) => (d < EDGE_PX ? ((EDGE_PX - Math.max(0, d)) / EDGE_PX) * EDGE_SPEED : 0);
    const dx = push(p.x) - push(size.w - p.x);
    const dy = push(p.y - top + EDGE_PX / 2) - push(size.h - p.y);
    autopan = dx || dy ? { dx, dy } : null;
    if (autopan) invalidate();
  };
  const startDrag = (g) => {
    const n = g.hit.node;
    const w = world(g.start);
    g.kind = "drag";
    g.nodeId = n.id;
    g.node = n;
    g.uid = n.uid;
    g.homeId = homeOf(n);
    g.grab = { x: (w.x - n.rect.x) / n.rect.w, y: (w.y - n.rect.y) / n.rect.h };
    g.targetKey = null;
    hideTipNow();
    setCursor("grabbing");
    closeMenu();
  };
  const cancelDrag = () => {
    if (gesture?.kind !== "drag") return false;
    gesture = null;
    autopan = null;
    setCursor("grab");
    invalidate();
    return true;
  };
  const doMove = async (uid, target) => {
    if (!actions?.move) return;
    let res;
    try { res = await actions.move(uid, target); } catch (error) { res = { ok: false, label: String(error?.message || "Move failed") }; }
    if (destroyed) return;
    if (res?.ok) {
      api.toast({
        message: res.label || "Moved",
        ms: 10000,
        action: typeof res.undo === "function" ? { label: "Undo", run: () => res.undo() } : null,
      });
    } else if (res?.label) api.toast({ message: res.label });
  };
  const drop = () => {
    const g = gesture;
    gesture = null;
    autopan = null;
    setCursor("grab");
    invalidate();
    if (!g?.target) return;
    if (!g.ok) {
      if (g.label) api.toast({ message: g.label });
      return;
    }
    doMove(g.uid, g.target);
  };
  const hideTipNow = () => showTip("", { x: 0, y: 0 });

  // ---------------------------------------------------------------- context menu
  let menuRuns = [];
  function closeMenu() {
    menuRuns = [];
    if (!menu) return false;
    try { menu.remove(); } catch { /* gone */ }
    menu = null;
    return true;
  }
  const openMenu = (n, p) => {
    closeMenu();
    const runs = {
      open: () => openTile(n.uid),
      sidebar: () => onOpenSidebar(n.uid),
      goto: () => onGoTo(n.uid),
      out: () => doMove(n.uid, { type: "out" }),
      convert: () => onConvert(n.uid),
      copyref: () => onCopyRef(n.uid),
    };
    const items = tileMenuItems(entryOf(n.uid)).map(([label, id]) => [label, runs[id]]);
    menu = el("div", "pxd-atlas__menu", root);
    menu.setAttribute("role", "menu");
    menuRuns = items.map(([, run]) => run);
    items.forEach(([label], i) => {
      const b = el("button", "pxd-atlas__menu-item", menu, label);
      b.type = "button";
      b.setAttribute("role", "menuitem");
      b.dataset.i = String(i);
    });
    const mh = items.length * 30 + 10;
    const x = Math.max(4, Math.min(p.x, size.w - 210));
    const y = Math.max(4, Math.min(p.y, size.h - mh - 4));
    menu.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  };

  // ---------------------------------------------------------------- input handlers
  const stop = (ev) => ev.stopPropagation?.();
  const onPointerDown = (ev) => {
    stop(ev);
    if (ev.button !== 0) return;
    if (menu) closeMenu();
    const p = local(ev);
    const w = world(p);
    camAnim?.resolve?.();
    camAnim = null;
    gesture = { kind: "press", start: p, p, hit: layout ? hitTest(layout, w.x, w.y) : null, last: p };
    if (doc.activeElement === search && !search.value) search.blur?.();
  };
  // Not on pointerdown: a cancelled pointerdown drops the mousedown that Blueprint closes its popovers on.
  const onCanvasMouseDown = (ev) => { if (ev.button === 0) ev.preventDefault?.(); };
  const onPointerMove = (ev) => {
    if (!open) return;
    const p = local(ev);
    const g = gesture;
    if (!g) {
      if (ev.target === canvas) hover(p);
      else if (hoverId || hoverText) {
        hoverId = null;
        hoverPart = null;
        hideTipNow();
        invalidate();
      }
      return;
    }
    if (g.kind === "press") {
      const moved = Math.hypot(p.x - g.start.x, p.y - g.start.y);
      if (moved <= DRAG_PX) return;
      if (g.hit?.node?.type === "tile") startDrag(g);
      else {
        g.kind = "pan";
        setCursor("grabbing");
        hideTipNow();
      }
    }
    if (g.kind === "pan") {
      fitted = false;
      cam = { ...cam, tx: cam.tx + (p.x - g.last.x), ty: cam.ty + (p.y - g.last.y) };
      g.last = p;
      invalidate();
      return;
    }
    if (g.kind === "drag") {
      g.p = p;
      updateDrag();
      updateAutopan(p);
      invalidate();
    }
  };
  const onPointerUp = (ev) => {
    const g = gesture;
    if (!g) return;
    if (g.kind === "drag") {
      g.p = local(ev);
      updateDrag();
      drop();
      return;
    }
    gesture = null;
    if (g.kind === "pan") {
      setCursor("grab");
      settleSoon();
      return;
    }
    click(g.hit, ev);
  };
  const click = (hit, ev) => {
    const n = hit?.node;
    if (!n) return;
    if (n.type === "tile") {
      focusId = n.id;
      invalidate();
      if (ev.altKey) onGoTo(n.uid);
      else if (ev.metaKey || ev.ctrlKey || ev.shiftKey) onOpenSidebar(n.uid);
      else openTile(n.uid);
      return;
    }
    if (hit.part !== "header") return;
    if (n.role === "page" && n.uid) {
      onOpenPage(n.uid);
      return;
    }
    fitted = false;
    setCam(fitRect(n.rect, 1.5), { animate: true });
  };
  const onDblClick = (ev) => {
    stop(ev);
    const w = world(local(ev));
    const hit = layout ? hitTest(layout, w.x, w.y) : null;
    if (hit && (hit.node.type === "tile" || hit.part === "header")) return;
    fitted = true;
    setCam(fitAll(), { animate: true });
  };
  const onContextMenu = (ev) => {
    stop(ev);
    ev.preventDefault?.();
    const p = local(ev);
    const w = world(p);
    const hit = layout ? hitTest(layout, w.x, w.y) : null;
    if (hit?.node?.type === "tile") {
      focusId = hit.node.id;
      invalidate();
      openMenu(hit.node, p);
    } else closeMenu();
  };
  const onWheel = (ev) => {
    stop(ev);
    ev.preventDefault?.();
    closeMenu();
    camAnim?.resolve?.();
    camAnim = null;
    const p = local(ev);
    const pinch = Boolean(ev.ctrlKey || ev.metaKey);
    const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? size.h : 1;
    const dx = (Number(ev.deltaX) || 0) * unit;
    const dy = (Number(ev.deltaY) || 0) * unit;
    fitted = false;
    if (pinch || setting("wheel", "pan") === "zoom") {
      const z = clampZoom(cam.zoom * Math.exp(-dy * (pinch ? 0.01 : 0.002)));
      const k = z / cam.zoom;
      cam = { tx: p.x - (p.x - cam.tx) * k, ty: p.y - (p.y - cam.ty) * k, zoom: z };
    } else cam = { ...cam, tx: cam.tx - dx, ty: cam.ty - dy };
    hideTipNow();
    invalidate();
    settleSoon();
  };
  const zoomBy = (factor) => {
    const p = { x: size.w / 2, y: (size.h + TOOLBAR_SPACE) / 2 };
    const z = clampZoom(cam.zoom * factor);
    const k = z / cam.zoom;
    fitted = false;
    setCam({ tx: p.x - (p.x - cam.tx) * k, ty: p.y - (p.y - cam.ty) * k, zoom: z }, { animate: true });
  };
  const moveFocus = (dir) => {
    if (!layout) return;
    let from = layout.byId.get(focusId);
    if (!from) {
      const view = { x: -cam.tx / cam.zoom, y: -cam.ty / cam.zoom, w: size.w / cam.zoom, h: size.h / cam.zoom };
      from = visibleNodes(layout, view).find((n) => n.type === "tile") || layout.nodes.find((n) => n.type === "tile");
      if (from) focusId = from.id;
      invalidate();
      return;
    }
    const next = neighbourTile(layout, from.id, dir);
    if (!next) return;
    focusId = next.id;
    if (!tileVisible(next)) setCam(centreOn(next), { animate: true });
    else invalidate();
  };
  const onKey = (ev) => {
    if (!open || destroyed) return;
    const t = ev.target;
    if (t === search) return;
    if (!root.contains(t) && (isTextField(t) || t?.closest?.(BP_LAYER))) return;
    const key = ev.key;
    if ((key === "Enter" || key === " ") && t !== canvas && root.contains(t) && String(t.tagName || "").toLowerCase() === "button") return;
    const handled = () => {
      ev.preventDefault?.();
      ev.stopPropagation?.();
    };
    if (menu) {
      if (key === "Escape") { closeMenu(); handled(); }
      return;
    }
    if (key === "Escape") {
      handled();
      if (cancelDrag()) return;
      if (search.value) { clearSearch(); return; }
      onClose();
      return;
    }
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (gesture?.kind === "drag") return;
    if (key === "/") { handled(); focusSearch(); return; }
    if (key === "ArrowLeft" || key === "ArrowRight" || key === "ArrowUp" || key === "ArrowDown") {
      handled();
      moveFocus(key.slice(5).toLowerCase());
      return;
    }
    if (key === "Enter") { handled(); openFocused(ev.shiftKey); return; }
    if (key === "0" || key === "Home") { handled(); fitted = true; setCam(fitAll(), { animate: true }); return; }
    if (key === "+" || key === "=") { handled(); zoomBy(1.25); return; }
    if (key === "-" || key === "_") { handled(); zoomBy(0.8); return; }
    if (typeof key === "string" && key.length === 1 && key.trim()) {
      // Typing starts a search: the key lands in the box, no matter where focus was.
      handled();
      search.value = `${search.value}${key}`;
      focusSearch();
      runSearch();
    }
  };
  const focusSearch = () => {
    try { search.focus({ preventScroll: true }); } catch { search.focus?.(); }
  };
  const onSearchKey = (ev) => {
    ev.stopPropagation?.();
    if (ev.key === "Escape") {
      ev.preventDefault?.();
      if (search.value) clearSearch();
      else {
        search.blur?.();
        onClose();
      }
    } else if (ev.key === "Enter") {
      ev.preventDefault?.();
      openFocused(ev.shiftKey);
    } else if (ev.key === "ArrowDown") {
      ev.preventDefault?.();
      search.blur?.();
      moveFocus("down");
    }
  };
  const onInsets = () => {
    if (!open) return;
    measure();
    if (fitted) cam = fitAll();
    draw();
  };
  const onEnter = () => {
    if (leftAt && now() - leftAt >= RETURN_MS) refreshOpen();
    leftAt = 0;
  };
  const onLeave = () => {
    leftAt = now();
    if (hoverId || hoverText) {
      hoverId = null;
      hoverPart = null;
      hideTipNow();
      invalidate();
    }
  };

  const onChip = (ev) => {
    const n = layout?.byId?.get(ev.currentTarget?.dataset?.region);
    if (!n) return;
    fitted = false;
    const rect = n.id === "region:recent" ? n.rect : { ...n.rect, h: Math.min(n.rect.h, n.rect.w * Math.max(0.2, (size.h - TOOLBAR_SPACE) / Math.max(1, size.w))) };
    setCam(fitRect(rect, 1), { animate: true });
  };
  const onFit = () => { fitted = true; setCam(fitAll(), { animate: true }); };
  // Clicks inside the overlay: the menu's items and the toast's action are delegated here, and nothing reaches Roam.
  const onRootClick = (ev) => {
    stop(ev);
    const item = ev.target?.closest?.(".pxd-atlas__menu-item");
    if (item && menu?.contains(item)) {
      const run = menuRuns[Number(item.dataset.i)];
      closeMenu();
      run?.();
      return;
    }
    const action = ev.target?.closest?.(".pxd-atlas__toast-action");
    if (action && toastEl.contains(action)) {
      const run = toastAction;
      toastClose?.();
      try { run?.(); } catch { /* action */ }
    }
  };

  const attach = () => {
    listen(canvas, "pointerdown", onPointerDown);
    listen(canvas, "mousedown", onCanvasMouseDown);
    listen(canvas, "dblclick", onDblClick);
    listen(canvas, "contextmenu", onContextMenu);
    listen(canvas, "wheel", onWheel, { passive: false });
    listen(root, "pointerdown", stop);
    listen(root, "click", onRootClick);
    listen(root, "dblclick", stop);
    listen(root, "contextmenu", stop);
    listen(root, "wheel", stop);
    listen(root, "pointerenter", onEnter);
    listen(root, "pointerleave", onLeave);
    listen(search, "input", () => runSearch());
    listen(search, "keydown", onSearchKey);
    for (const c of [chipRecent, chipDaily, chipPages]) listen(c, "click", onChip);
    listen(fitBtn, "click", onFit);
    listen(newBtn, "click", () => onNew());
    listen(closeBtn, "click", () => onClose());
    listen(win, "pointermove", onPointerMove, true);
    listen(win, "pointerup", onPointerUp, true);
    listen(win, "keydown", onKey, true);
    listen(win, "focus", refreshOpen);
    listen(win, "resize", onInsets);
  };

  // ---------------------------------------------------------------- public API
  let toastSeq = 0;
  let toastTimer = null;
  let toastAction = null;
  let toastClose = null;
  const api = {
    show({ focusUid = null } = {}) {
      if (destroyed) return;
      const t0 = now();
      const wasOpen = open;
      cancel(fadeTimer);
      fadeTimer = null;
      root.classList.remove("pxd-atlas--fading");
      open = true;
      attachRoot();
      if (root.style.display !== "") root.style.display = "";
      measure();
      applyTheme();
      let recent = [];
      try { recent = (getRecent?.() || []).filter((u) => typeof u === "string"); } catch { recent = []; }
      const rk = recent.join("|");
      if (rk !== recentKey) {
        recentKey = rk;
        currentRecent = recent;
        layoutDirty = true;
      }
      if (layoutDirty || !layout) {
        if (!camSet) layoutAspect = size.w / Math.max(1, size.h - TOOLBAR_SPACE);
        relayout(wasOpen);
      }
      if (!camSet && !chooseFirstCamera() && !coldCam) {
        cam = firstCamera().cam;
        fitted = false;
        coldCam = { ...cam };
      }
      const target = focusUid ? layout.tileOf.get(focusUid) : null;
      if (target) {
        focusId = target.id;
        markId = target.id;
        if (!tileVisible(target)) {
          cam = centreOn(target);
          fitted = false;
        }
      } else markId = null;
      if (!wasOpen) {
        attach();
        try { stopWatch = typeof watchInsets === "function" ? watchInsets(onInsets) : null; } catch { stopWatch = null; }
      }
      draw();
      stats.showMs = now() - t0;
      try {
        const evt = { kind: "atlas-show", ms: stats.showMs, drawMs: stats.lastDrawMs, nodes: layout?.nodes?.length || 0, cold: !wasOpen };
        if (typeof perf === "function") perf(evt);
        else perf?.record?.(evt);
      } catch { /* perf */ }
      // Reads wait for the next task: the paint above is what the click shows.
      if (!wasOpen) later(() => refreshOpen(), 0);
    },
    hide({ fade = false } = {}) {
      if (!open) return;
      const finish = () => {
        fadeTimer = null;
        open = false;
        root.style.display = "none";
        root.classList.remove("pxd-atlas--fading");
        detachAll();
        try { stopWatch?.(); } catch { /* watcher */ }
        stopWatch = null;
        if (raf != null) win.cancelAnimationFrame?.(raf);
        raf = null;
        camAnim?.resolve?.();
        camAnim = null;
        slide = null;
        autopan = null;
        gesture = null;
        refreshing = false;
        for (const id of [...timers]) cancel(id);
        settleTimer = null;
        toastTimer = null;
        toastAction = null;
        toastClose = null;
        toastEl.style.display = "none";
        toastEl.replaceChildren();
        closeMenu();
        hideTipNow();
        hoverId = null;
        hoverPart = null;
        leftAt = 0;
        if (preZoomCam) {
          cam = preZoomCam;
          preZoomCam = null;
        }
      };
      if (fade && motionOn()) {
        root.classList.add("pxd-atlas--fading");
        cancel(fadeTimer);
        fadeTimer = later(finish, FADE_MS);
      } else finish();
    },
    isOpen: () => open,
    zoomIntoTile(uid) {
      const n = layout?.tileOf?.get(uid);
      if (!open || !n) return Promise.resolve();
      if (!preZoomCam) preZoomCam = { ...cam };
      focusId = n.id;
      const thumb = { x: n.rect.x, y: n.rect.y, w: n.rect.w, h: THUMB_H };
      const to = fitCamera(thumb, size, { margin: 0, top: 0, maxZoom: MAX_ZOOM });
      return setCam(to, { animate: true });
    },
    focusTile(uid) {
      const n = layout?.tileOf?.get(uid);
      if (!n) return;
      focusId = n.id;
      if (open && !tileVisible(n)) setCam(centreOn(n), { animate: true });
      else invalidate();
    },
    toast({ message = "", action = null, ms = TOAST_MS } = {}) {
      toastSeq += 1;
      const seq = toastSeq;
      cancel(toastTimer);
      toastEl.replaceChildren();
      const text = el("span", "pxd-atlas__toast-text", toastEl, String(message));
      toastAction = null;
      if (action?.label) {
        const b = el("button", "pxd-atlas__toast-action", toastEl, action.label);
        b.type = "button";
        toastAction = () => action.run?.();
      }
      toastEl.style.display = "";
      const close = () => {
        if (seq !== toastSeq) return;
        cancel(toastTimer);
        toastTimer = null;
        toastAction = null;
        toastClose = null;
        toastEl.style.display = "none";
        toastEl.replaceChildren();
      };
      toastClose = close;
      if (open && Number(ms) > 0) toastTimer = later(close, Number(ms));
      const handle = {
        update(next) { if (seq === toastSeq) text.textContent = String(next); },
        close,
      };
      return handle;
    },
    // Where a board's tile is on screen (CSS px relative to the canvas), for tests and the live harness.
    tileScreenRect(uid, { recent = false } = {}) {
      const n = recent ? layout?.byId?.get(`recent:${uid}`) : layout?.tileOf?.get(uid);
      if (!n) return null;
      return { x: n.rect.x * cam.zoom + cam.tx, y: n.rect.y * cam.zoom + cam.ty, w: n.rect.w * cam.zoom, h: n.rect.h * cam.zoom, left: box.left, top: box.top };
    },
    containerScreenRect(id) {
      const n = layout?.byId?.get(id);
      if (!n) return null;
      return { x: n.rect.x * cam.zoom + cam.tx, y: n.rect.y * cam.zoom + cam.ty, w: n.rect.w * cam.zoom, h: n.rect.h * cam.zoom, left: box.left, top: box.top };
    },
    stats: () => ({ ...stats, layoutNodes: layout?.nodes?.length || 0, camera: { ...cam }, focusId, matches: matches ? matches.size : null }),
    destroy() {
      if (destroyed) return;
      api.hide();
      destroyed = true;
      for (const id of [...timers]) cancel(id);
      try { unsubscribe?.(); } catch { /* index */ }
      try { root.remove(); } catch { /* gone */ }
    },
  };
  return api;
}
