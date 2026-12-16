// The Atlas view (spec-plexus-atlas.md sections 5 and 6, drag feedback; spec-plexus-levels.md sections 4, 5, 7, 8
// and 9). One overlay built once and kept attached, shown and hidden with `display`. One canvas draws the whole
// map of the place shown (the root or a level); the DOM holds only the toolbar with its breadcrumb, a hover tip, a
// toast and, while open, a context menu, the New sub-page popover or the empty-level block. Nothing per diagram or
// per page is in the DOM. The view never touches history: it asks for a level with `onLevel`.
//
// Speed rules: show() paints inside the call from what the index already holds. Pan, zoom, hover and search make
// no layout read and no Roam read (the canvas box comes from the caller's insets and the window size). One rAF, only
// while something changes. Listeners attach on show and detach on hide. The view never touches history, location,
// roamAlphaAPI or the host: opening, closing and navigation are the caller's `on…` callbacks.
import { drawBoardPreview, previewTheme, previewThemeKey } from "./board-preview-canvas.js";
import { FLOAT_SELECTOR, floatOwnsKeys } from "./float-surface.js";
import { motionAllowed } from "./motion.js";
import { boardMark } from "../model/finder-tree.js";
import { UNFOLD_MAX, createUnfold } from "./atlas-unfold.js";
import { COLOR_FALLBACK, MORE_CHIP, activeTileActions, drawAtlas, nestChipsDrawn } from "./atlas-draw.js";
import { cleanTagName, collectAtlasTags, displayTag, entryHasTag, extractBlockTags, tagKey } from "../model/atlas-tags.js";
import { ACTIVE_DAYS_DEFAULT } from "../model/atlas-active.js";
import { isComposingKey } from "./editor-keys.js";
import { sharedBgBudget } from "../bg-budget.js";
import { createAtlasRecount } from "../model/atlas-recount.js";
import { liftClearOfCovers } from "./toast-clear.js";
import { drawingCoverKey } from "../model/plexus-library.js";
import {
  LOD_FEW_PX, MAX_ZOOM, MIN_ZOOM, THUMB_H, TILE_W,
  arrangeKey, arrangeLayout, arrangedPositions, countsLine, crumbsOf, displayName, fitCamera, focusAfterDelete, hitTest, layoutAtlas, levelOfDiagram, matchesQuery, nearestFree, neighbourTile, nestedTree, parentTitle, parseDay, prepareQuery,
  searchKey, splitTitle, unionRect, visibleNodes,
} from "../model/atlas-layout.js";

const TOOLBAR_SPACE = 56;
const DRAG_PX = 4;
const MOTION_MS = 180;
// R7 A1-a: a deleted board's tile fades out over this long before the level closes the gap.
const TILE_FADE_MS = 160;
const FADE_MS = 100;
const SETTLE_MS = 140;
const RETURN_MS = 2000;
const EDGE_PX = 48;
const EDGE_SPEED = 16;
const MIN_FIT_TILE_PX = 120;
const LEVEL_TOP_MAX = 48; // R6 N1-e: the top margin of a short level
const TOAST_MS = 4000;
const RECOUNT_SOON_MS = 150;
const CLICK_GUARD_MS = 450;
// R6 N1-b: a tile's `+ N more` list gets a filter field above this many boards.
const NEST_FILTER_MIN = 12;
const ENTER_MS = 160;
const CRUMBS_MAX = 4;
const LAYOUT_CACHE_MAX = 8;

const SVG_NS = "http://www.w3.org/2000/svg";

const isTextField = (t) => {
  if (!t || typeof t !== "object") return false;
  const tag = String(t.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  if (t.isContentEditable) return true;
  if (typeof t.getAttribute === "function" && t.getAttribute("contenteditable") === "true") return true;
  return Boolean(t.closest?.("[contenteditable=\"true\"]"));
};
// Roam's popovers and dialogs (the top bar's date picker, menus) are Blueprint portals; a Plexus dialog over the Atlas
// (Convert all) is marked aria-modal. role="dialog" alone is not enough: board popovers under the Atlas carry it.
const BP_LAYER = ".bp3-popover, .bp3-overlay, .bp3-portal, [aria-modal=\"true\"]";
// The Atlas's own toggles outside it (the sidebar entry, the top bar button): their Enter and Space handlers run.
// Nothing wider: a focused button of the board under the Atlas must not be pressed from here.
const OUTSIDE_CONTROL = ".pxd-nav-diagrams, .pxd-topbar-diagrams";
// The command sheet (Plexus Diagram: Commands) mounts on the body over the Atlas and takes no focus.
const COMMAND_SHEET = ".pxd-commands";

// A page made under `t` is its child only when `t` can be a namespace prefix (no white space next to a slash, no
// `[[`, no line break, no empty part): otherwise `t/Alpha` is one top-level name.
const canNestUnder = (t) => typeof t === "string" && Boolean(t) && parentTitle(`${t}/x`) === t;

const ease = (t) => 1 - (1 - t) ** 3;
const lerp = (a, b, t) => a + (b - a) * t;

// New sub-page names (section 7): trimmed; refused when empty, when a part between `/` is empty or has outer white
// space, or when it holds `[[`, `]]`, `((`, `))` or a line break. `A/B` is allowed.
export function checkSubPageName(raw) {
  const name = String(raw ?? "").trim();
  if (!name) return { ok: false, name, error: "Type a name" };
  if (/[\r\n\u2028\u2029]/.test(name)) return { ok: false, name, error: "A name cannot hold a line break" };
  if (/\[\[|\]\]|\(\(|\)\)/.test(name)) return { ok: false, name, error: "A name cannot hold [[, ]], (( or ))" };
  for (const part of name.split("/")) {
    if (!part) return { ok: false, name, error: "Each part between / needs a name" };
    if (part.trim() !== part) return { ok: false, name, error: "No spaces next to /" };
  }
  return { ok: true, name, error: "" };
}

// The menu for a page stack, chip or page container header (section 5): [label, action id] in order.
export function pageMenuItems({ exists = null, canOpenPage = true, canSidebar = true, canNewPage = true } = {}) {
  const missing = exists === false;
  const items = [["Open", "enter"]];
  if (canOpenPage) items.push([missing ? "Create page and open" : "Open page", "page"]);
  if (canSidebar) items.push([missing ? "Create page and open in sidebar" : "Open in sidebar", "pageSidebar"]);
  items.push(["New diagram here", "newHere"]);
  if (canNewPage) items.push(["New sub-page", "subHere"]);
  return items;
}

// The tile menu for an entry: [label, action id] in order.
// R7 A1-a: Delete is last, after a divider, and only for Plexus boards (a native diagram that was never enhanced is
// not ours to delete). R7 A1-c: a nested board moves up one level (the hint names where it goes); Move out to page
// shows only two or more levels deep, where it does something else. `lookup(uid)` is the index entry, `nameOf(entry)`
// its shown name.
export function tileMenuItems(e, { canRename = false, canEditTags = false, canDelete = false, lookup = null, nameOf = null } = {}) {
  const items = [["Open", "open"], ["Open in sidebar", "sidebar"], ["Go to block", "goto"]];
  if (canRename && e) items.push(["Rename", "rename"]);
  if (canEditTags && e) items.push(["Edit tags\u2026", "tags"]);
  if (e?.parent) {
    const parent = typeof lookup === "function" ? lookup(e.parent) : null;
    const grand = parent?.parent ? lookup(parent.parent) : null;
    const name = (x) => (typeof nameOf === "function" ? nameOf(x) : x?.title) || "";
    const where = parent?.parent ? name(grand) || "the board above" : e.pageTitle || "the page";
    items.push(["Move up a level", "up", { hint: where, title: parent?.parent ? `Move into ${where}` : `Move out to ${where}` }]);
    if (parent?.parent) items.push(["Move out to page", "out"]);
  }
  if (e && e.kind !== "plexus") items.push(["Convert to Plexus board", "convert"]);
  items.push(["Copy block reference", "copyref"]);
  if (canDelete && e?.kind === "plexus") items.push(["Delete board\u2026", "delete", { danger: true, divider: true }]);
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
  currentPage = null,
  onLevel = null,
  onOpenPageTitle = null,
  onNewPage = null,
  onRename = null,
  // HEP-16: edit inline `#tag` tokens on a board block in one undo step; defaults to actions.editTags when present.
  onEditTags = null,
  // Gap #4: on-demand whole-graph active pages query; defaults to actions.queryActive when present.
  onQueryActive = null,
  // R10 focus fallback: board uid currently on screen behind the Atlas, when opener & its root detached.
  activeBoardUid = null,
  // R7 A1-a: asks to delete a Plexus board (the shell reads it and shows the dialog); null: no Delete in the menu.
  onDelete = null,
  // R7 A3: the map starts to hide (any route: close, Back, a page opened, destroy). Surfaces of the map (the delete
  // dialog) close with it.
  onHide = null,
  // R6 N1-d: where a page level's hand-placed tiles are kept ({ get(key), set(key, positions | null) }); null: none.
  arrangement = null,
  // R6 F1b S4: the board tile under the pointer (uid), or null when it leaves the tiles.
  onHoverBoard = null,
  // R8 M1-a: the background budget the open map's recount passes run in (tests pass their own).
  budget = null,
  // R10 X1: roam-plexus drawings (src/host/roam-plexus.js createPlexusLibrary): a factory, called on the first show, or
  // the adapter itself; null: no Excalidraw region. `onLeaveFor(go, uid)`: the map leaves for a drawing the way a board open does.
  plexus = null,
  onLeaveFor = null,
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
  // R7 A2: the map can hold the keyboard (programmatic focus only, not in the tab order); the canvas is aria-hidden and
  // the tile's ring shows where the focus is, so the root has no outline of its own.
  root.setAttribute("tabindex", "-1");
  root.style.display = "none";
  const bar = el("div", "pxd-atlas__bar", root);
  // The title at the root; the breadcrumb `All diagrams › Projects › Alpha` in a level (section 5).
  const crumbsEl = el("nav", "pxd-atlas__crumbs", bar);
  crumbsEl.setAttribute("aria-label", "Place");
  el("span", "pxd-atlas__title", crumbsEl, "Plexus Diagrams");
  const search = el("input", "pxd-atlas__search", bar);
  search.type = "search";
  search.setAttribute("aria-label", "Search diagrams");
  search.setAttribute("placeholder", "Search diagrams…");
  search.placeholder = "Search diagrams…";
  search.setAttribute("spellcheck", "false");
  const count = el("span", "pxd-atlas__count", bar);
  const countText = doc.createTextNode("");
  count.append(countText);
  // `M in All diagrams`: shown when nothing matches in the place shown but diagrams match elsewhere.
  const allBtn = el("button", "pxd-atlas__chip pxd-atlas__all", bar, "");
  allBtn.type = "button";
  allBtn.style.display = "none";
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
  const chipDrawings = chip("Excalidraw", "region:excalidraw");
  // Lazily built on first show() so the closed DOM stays compact: Tags filter chip & Active (30d/90d) chip.
  let chipTags = null;
  let chipActive = null;
  // `Go to <page>`: the page Roam shows under the Atlas, filled in the task after the paint (section 5).
  const gotoChip = el("button", "pxd-atlas__chip pxd-atlas__goto", chips, "");
  gotoChip.type = "button";
  gotoChip.style.display = "none";
  const btn = (cls, label, title) => {
    const b = el("button", `pxd-atlas__btn ${cls}`, bar, label);
    b.type = "button";
    b.setAttribute("title", title);
    b.setAttribute("aria-label", title);
    return b;
  };
  const openPageBtn = btn("pxd-atlas__open-page", "Open page", "Open page (Shift-click: right sidebar)");
  openPageBtn.style.display = "none";
  const subBtn = btn("pxd-atlas__sub", "New sub-page", "New sub-page");
  subBtn.style.display = "none";
  // R6 N1-d: an arranged level goes back to the automatic layout (with an Undo).
  const tidyBtn = btn("pxd-atlas__tidy", "Tidy up", "Tidy up: lay this level out again");
  tidyBtn.style.display = "none";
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
  // R7 A1-a: tiles of deleted boards fading out ({ uids, start, ms }), and the tile that takes focus after the relayout.
  let fading = null;
  // R7 A3: the resolves of dropTiles promises still fading; a hide or destroy settles them (the delete must not wait on
  // a fade whose timer the hide cancelled).
  const dropWaits = new Set();
  let focusAfterDrop = null;
  let chipAfterDrop = null; // R8 M1-b: the unfold chip that takes the keyboard after a chip's board is deleted
  // R7 A1-c: a board moved from the menu keeps keyboard focus through the relayout.
  let keepFocusUid = null;
  let markId = null;
  // show({ focusUid }) for a tile the layout does not have yet (New diagram, then Back before the index read the
  // board): { uid, level }, applied once on the next layout at that level that has the tile. Dropped on any other
  // focus change, a level change and hide().
  let pendingFocus = null;
  let arriveUid = null; // R7 A2: a board coming back (Undo of a delete) takes the focus when its tile shows
  let arriveUntil = 0;
  let hoverId = null;
  let hoverPart = null;
  let hoverChipUid = null;
  let hoverActiveAct = null;
  let highlightUid = null;
  // HEP-16: tag filter chip/popover & inline Edit tags popover.
  let activeTag = null;
  let tagFilterPop = null;
  let tagEditPop = null;
  // Gap #4: on-demand whole-graph "What has been active" (30d / 90d) state.
  let activeOpen = false;
  let activeDays = ACTIVE_DAYS_DEFAULT;
  let activeIncludeDaily = false;
  let activePages = null;
  let activeMatches = null;
  let activeVer = 0;
  let activeSeq = 0;
  let activeBarEl = null;
  const editTagsFn = typeof onEditTags === "function"
    ? onEditTags
    : (typeof actions?.editTags === "function" ? (uid, diff) => actions.editTags(uid, diff) : null);
  const queryActiveFn = typeof onQueryActive === "function"
    ? onQueryActive
    : (typeof actions?.queryActive === "function" ? (opts) => actions.queryActive(opts) : null);
  let hoverText = "";
  let peekEl = null;
  let peekCanvas = null;
  let peekTitleEl = null;
  let peekMetaEl = null;
  let peekEmptyEl = null;
  let peekKidsEl = null;
  let peekUid = null;
  let peekTimer = null;
  let peekPoint = null;
  let cursor = "";
  let matches = null;
  let chipHits = null;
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
  let stopThemeWatch = null;
  let leftAt = 0;
  let refreshing = false;
  let menu = null;
  // R10 Y3-1: where the keyboard was when the map opened (the button that opened it, else its board root), and
  // whether the user asked to close (Esc at the root, the close button): then hide() gives the keyboard back there.
  let openedFrom = null;
  let openedFromRoot = null;
  let openedFromBoardUid = null;
  let closeAsked = false;
  let lastOpenClick = { uid: null, at: 0 };
  // Levels: the place shown (null is the root), a camera and focus per level for the session, the levels whose
  // `+ N more` is open (until hide), the transition in flight, the popover and the empty-level block.
  let level = null;
  const levelStates = new Map();
  const moreOpen = new Set();
  let levelSeq = 0;
  let entering = null;
  let enteredExists = null;
  let enterGuard = null;
  let pendingPopover = null;
  let pop = null;
  // R7 A1-b: the tile unfolded by `+ N more` (src/view/atlas-unfold.js) and the camera it was opened at.
  let unfold = null;
  let unfoldCam = null;
  let unfoldNodeId = null; // R7 A2: the unfolded tile; its focus ring is drawn on the box, not on the canvas
  let unfoldLevel = null; // R7 A3: the level it was unfolded on (a relayout on another level folds it)
  let unfoldQuiet = false;
  let ren = null;
  // R6 N1-d: hand-placed positions per level, read once per level from `arrangement` and kept here.
  const arrangedCache = new Map();
  let arrangeVer = 0;
  let emptyEl = null;
  let hits = null;
  let layoutGen = 0;
  // R10 X1: the roam-plexus adapter (made on the first show), its drawing rows and the search's drawing matches.
  let px = null;
  let pxOff = null;
  let drawRows = [];
  let drawKey = "";
  let drawMatches = null;
  let drawLoading = false;
  let coverGen = 0;
  let coverRunning = false;
  const covers = new Map(); // cover key -> { state: "wait" | "ready" | "none", img }
  const layoutCache = new Map();
  let crumbsFor;
  let toolbarKey = "";
  const timers = new Set();
  const attached = [];
  const stats = { draws: 0, layouts: 0, lastDrawMs: 0, showMs: 0, ensureCalls: 0, refreshCalls: 0 };
  const unsubscribe = typeof index?.subscribe === "function" ? index.subscribe(onIndexChange) : null;
  // R8 M1-a: counts follow the graph while the map is open (src/model/atlas-recount.js).
  let typedAt = -Infinity; // the last key typed in the map's search or an unfold's filter
  const TYPING_QUIET_MS = 1500;
  const drawnUids = () => {
    const out = [];
    for (const n of lastFrame.visible || []) {
      if (n?.type !== "tile" || n.role === "drawing" || n.role === "active") continue;
      if (n.uid) out.push(n.uid);
      if (n.nested && Array.isArray(n.chips)) for (const c of n.chips) if (c?.uid) out.push(c.uid);
    }
    if (unfoldOpen()) for (const uid of unfoldUids()) out.push(uid);
    return out;
  };
  const recountReady = () => live() && doc.visibilityState !== "hidden" && !gesture && !camAnim && !entering && !slide && !ren && !tagEditPop
    && now() - typedAt >= TYPING_QUIET_MS;
  const recounter = createAtlasRecount({
    index,
    // R10 Y3-3 (review N5): the speed flag bgBudget off runs the passes in plain idle callbacks, like the board does.
    budget: () => (flagOn("bgBudget") ? budget || sharedBgBudget() : null),
    idle: (fn) => {
      if (typeof win.requestIdleCallback === "function") {
        const id = win.requestIdleCallback(fn, { timeout: 2000 });
        return () => { try { win.cancelIdleCallback?.(id); } catch { /* gone */ } };
      }
      const id = later(() => fn({ timeRemaining: () => 12, didTimeout: true }), 0);
      return () => cancel(id);
    },
    later: (fn, ms) => later(fn, ms),
    cancel: (id) => cancel(id),
    drawn: drawnUids,
    ready: recountReady,
  });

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
  // R3-6: Plexus's Motion setting as well as the OS query.
  const motionOn = () => flagOn("atlasMotion") && motionAllowed(setting("motion", "full"), win);
  const entryOf = (uid) => (uid ? index?.get?.(uid) || null : null);
  const nameOf = (uid) => displayName(entryOf(uid));
  const entries = () => index?.entries?.() || [];
  const visibleEntries = () => (activeTag ? entries().filter((e) => entryHasTag(e, activeTag)) : entries());
  const compassApi = () => {
    try { return win?.RoamCompass || globalThis.RoamCompass || null; } catch { return null; }
  };
  const isCompassAvailable = () => {
    const c = compassApi();
    if (!c || typeof c.open !== "function") return false;
    try { return c.isAvailable?.() === true; } catch { return false; }
  };
  const openInCompass = (pageUid) => {
    if (!pageUid || !isCompassAvailable()) return;
    const c = compassApi();
    onClose();
    try { c.open(pageUid); } catch { /* compass */ }
  };
  const ensureExtraChips = () => {
    if (!chipTags) {
      chipTags = doc.createElement("button");
      chipTags.className = "pxd-atlas__chip pxd-atlas__tags-chip";
      chipTags.type = "button";
      chipTags.textContent = "Tags";
      chipTags.style.display = "none";
      chips.insertBefore(chipTags, gotoChip);
    }
    if (!chipActive) {
      chipActive = doc.createElement("button");
      chipActive.className = "pxd-atlas__chip pxd-atlas__active-chip";
      chipActive.type = "button";
      chipActive.textContent = "Active";
      chipActive.dataset.region = "region:active";
      chipActive.style.display = "none";
      chips.insertBefore(chipActive, gotoChip);
    }
  };
  // Both may be missing on an old index: then no chips and no made-this-session rules.
  const namesNow = () => { try { return typeof index?.names === "function" ? index.names() || null : null; } catch { return null; } };
  const createdNow = () => { try { return typeof index?.created === "function" ? index.created() || null : null; } catch { return null; } };
  const hasName = (title) => {
    const names = namesNow();
    if (!names || typeof names.has !== "function") return null;
    try {
      const v = names.has(title);
      return v === true || v === false ? v : null;
    } catch { return null; }
  };
  const levelKey = (l) => l ?? "";
  // The level the user is looking at: the one being entered during the enter ease (history and stats() name it).
  const shownLevel = () => (entering ? entering.level : level);
  const lastPart = (title) => {
    const parts = splitTitle(title);
    return parts.length ? parts[parts.length - 1] : String(title ?? "");
  };
  // Prefixes of a diagram's page title (section 3 splitting), cached per entry object.
  const prefixCache = new WeakMap();
  const prefixesOf = (e) => {
    let hit = prefixCache.get(e);
    if (hit) return hit;
    hit = [];
    if (!parseDay(e?.day)) {
      const t = String(e?.pageTitle || e?.pageUid || "Untitled page");
      const parts = splitTitle(t);
      let full = "";
      for (const part of parts.length ? parts : [t]) {
        full = full ? `${full}/${part}` : part;
        hit.push(full);
      }
    }
    prefixCache.set(e, hit);
    return hit;
  };
  // A page uid for a title, from the diagrams on it (fallback for a shell without `onOpenPageTitle`).
  const pageUidOf = (title) => {
    if (!title) return null;
    for (const e of entries()) if (e?.pageTitle === title && e.pageUid) return e.pageUid;
    return null;
  };
  // A page level is kept under its page's uid, or its title when it has no page (a namespace).
  const storeKeys = new Map();
  const storeKeyOf = (l) => {
    if (!l) return null;
    if (!storeKeys.has(l)) storeKeys.set(l, pageUidOf(l) || l);
    return storeKeys.get(l);
  };
  const positionsFor = (l) => {
    if (!l || !arrangement || typeof arrangement.get !== "function") return null;
    const k = storeKeyOf(l);
    if (!arrangedCache.has(k)) {
      let v = null;
      try { v = arrangement.get(k) || null; } catch { v = null; }
      arrangedCache.set(k, v && typeof v === "object" ? v : null);
    }
    return arrangedCache.get(k);
  };
  const savePositions = (l, positions) => {
    const k = storeKeyOf(l);
    if (!k) return;
    arrangedCache.set(k, positions || null);
    arrangeVer += 1;
    try { arrangement?.set?.(k, positions || null); } catch { /* storage */ }
  };
  const isArranged = () => level != null && Boolean(positionsFor(level));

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
    if (key === themeKey && theme) return false;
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
    return true;
  };
  const watchTheme = () => {
    const MO = win?.MutationObserver || globalThis.MutationObserver;
    if (typeof MO !== "function") return null;
    const targets = new Set();
    if (doc.documentElement) targets.add(doc.documentElement);
    if (doc.body) targets.add(doc.body);
    for (let node = root.parentElement; node; node = node.parentElement) targets.add(node);
    if (!targets.size) return null;
    const obs = new MO(() => {
      if (!open || destroyed) return;
      if (applyTheme()) invalidate();
    });
    for (const node of targets) {
      try { obs.observe(node, { attributes: true, attributeFilter: ["class"] }); } catch { /* stub */ }
    }
    return () => { try { obs.disconnect(); } catch { /* gone */ } };
  };

  // ---------------------------------------------------------------- layout and camera
  // Layouts are cached per level until membership, names, made titles or recent change (`layoutGen`), so going
  // back to a level (crumb, Esc up, Back) costs no layout.
  const chipWords = () => (level && queryWords.length ? queryWords : null);
  const computeLayout = () => {
    if (level == null && !camSet) layoutAspect = size.w / Math.max(1, size.h - TOOLBAR_SPACE);
    const aspect = level ? size.w / Math.max(1, size.h - TOOLBAR_SPACE) : layoutAspect;
    const all = moreOpen.has(levelKey(level));
    const words = chipWords();
    const tagPart = activeTag ? tagKey(activeTag) : "";
    const actPart = level == null && activeOpen ? `${activeDays}:${activeIncludeDaily ? 1 : 0}:${activeVer}` : "";
    const key = `${layoutGen}|${arrangeVer}|${all ? 1 : 0}|${words ? words.join(" ") : ""}|${tagPart}|${actPart}|${aspect.toFixed(level ? 2 : 4)}`;
    const hit = layoutCache.get(levelKey(level));
    if (hit && hit.key === key) return hit.layout;
    let next = layoutAtlas(visibleEntries(), {
      recent: currentRecent, aspect, level, names: namesNow(), created: createdNow(), allChips: all, chipFilter: words,
      drawings: level == null ? drawRows : null,
      activePages: level == null && activeOpen ? activePages : null,
      activeDays,
    });
    // R6 N1-d: an arranged level: every tile where it was dropped, the group headers gone. Not while a search filters
    // the chips (the filter shows matches only; the arrangement is kept for after).
    const placed = level && !words ? positionsFor(level) : null;
    if (placed) next = arrangeLayout(next, placed);
    stats.layouts += 1;
    layoutCache.delete(levelKey(level));
    layoutCache.set(levelKey(level), { key, layout: next });
    while (layoutCache.size > LAYOUT_CACHE_MAX) layoutCache.delete(layoutCache.keys().next().value);
    return next;
  };
  const relayout = (animate) => {
    const old = layout;
    layout = computeLayout();
    layoutDirty = false;
    // R7 A3: the unfolded tile stays open through a relayout (a rename, a background refresh) with its items rebuilt;
    // it folds only when its tile left the layout or holds no boards any more.
    if (unfold) {
      const owner = unfoldNodeId && unfoldLevel === level ? layout.byId?.get(unfoldNodeId) : null;
      const model = owner ? unfoldModel(owner) : null;
      if (!model) foldUnfold({ animate: false });
      else unfold.setItems?.(model.items, model.owner);
    }
    if (animate && old && motionOn()) {
      const from = new Map();
      for (const n of old.nodes) from.set(n.id, n.rect);
      slide = { from, start: now() };
    } else slide = null;
    if (keepFocusUid) {
      // R7 A1-c: the moved board keeps focus: its own tile, else the tile it now shows in as a chip.
      const e = entryOf(keepFocusUid);
      const tile = layout.tileOf.get(keepFocusUid) || (e?.parent ? layout.tileOf.get(e.parent) : null);
      if (tile) { focusId = tile.id; keepFocusUid = null; }
    }
    if (arriveUid) {
      if (now() > arriveUntil) arriveUid = null;
      else if (entryOf(arriveUid)) {
        const t = layout.tileOf.get(arriveUid) || layout.chipOf?.get(arriveUid)?.node || layout.nestOf?.get(arriveUid) || null;
        if (t) focusId = t.id;
        arriveUid = null;
      }
    }
    if (focusAfterDrop && fading && !fading.uids.has(focusAfterDrop) && layout.tileOf.has(focusAfterDrop)) {
      focusId = layout.tileOf.get(focusAfterDrop).id;
    }
    if (fading && ![...fading.uids].some((u) => layout.tileOf.has(u))) {
      fading = null;
      focusAfterDrop = null;
    }
    if (focusId && !layout.byId.has(focusId)) {
      const uid = old?.byId?.get(focusId)?.uid;
      focusId = uid && layout.tileOf.has(uid) ? layout.tileOf.get(uid).id : null;
    }
    if (markId && !layout.byId.has(markId)) markId = null;
    updateToolbar();
    updateEmpty();
    applySearch({ move: false });
  };
  const hasItems = () => Boolean(layout?.nodes?.some((n) => n.type !== "container"));
  let currentRecent = [];

  const rectOf = (n) => {
    const g = gesture;
    if (g?.kind === "drag" && g.arrange && !g.target && n.id === g.nodeId && g.pos) return { ...n.rect, x: g.pos.x, y: g.pos.y };
    if (!slide) return n.rect;
    const from = slide.from.get(n.id);
    if (!from) return n.rect;
    const t = ease(Math.min(1, (now() - slide.start) / MOTION_MS));
    return { x: lerp(from.x, n.rect.x, t), y: lerp(from.y, n.rect.y, t), w: lerp(from.w, n.rect.w, t), h: lerp(from.h, n.rect.h, t) };
  };

  // R6 N1-e: in a page level a short layout sits near the top with even margins instead of floating in the middle.
  // Its side margin is the one fitCamera gives (centred), its top margin the same, at most LEVEL_TOP_MAX.
  const fitAll = () => {
    const fit = fitCamera(layout?.bounds, size, { top: TOOLBAR_SPACE, margin: 24, maxZoom: 1 });
    const b = layout?.bounds;
    if (level == null || !b || !(b.w > 0) || !(b.h > 0)) return fit;
    const side = Math.max(24, (size.w - b.w * fit.zoom) / 2);
    const ty = TOOLBAR_SPACE + Math.min(side, LEVEL_TOP_MAX) - b.y * fit.zoom;
    return ty < fit.ty ? { ...fit, ty } : fit;
  };
  const fitRect = (rect, maxZoom = 1) => fitCamera(rect, size, { top: TOOLBAR_SPACE, margin: 32, maxZoom });
  const firstCamera = () => {
    const fit = fitAll();
    if (TILE_W * fit.zoom >= MIN_FIT_TILE_PX || !layout?.bounds) return { cam: fit, fitted: true };
    const zoom = MIN_FIT_TILE_PX / TILE_W;
    return { cam: { tx: 24 - layout.bounds.x * zoom, ty: TOOLBAR_SPACE + 12 - layout.bounds.y * zoom, zoom }, fitted: false };
  };
  // The first camera is chosen when the layout first has tiles, in the frame that first draws them. A pan or zoom made
  // while the map was still empty is kept.
  const chooseFirstCamera = () => {
    if (camSet || !hasItems()) return false;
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

  const COLD_FRAME_BUDGET_MS = 60;
  let lastLongFrameAt = -Infinity;
  const setCam = (next, { animate = false, ms = MOTION_MS, stallGuard = false } = {}) => {
    const to = { tx: next.tx, ty: next.ty, zoom: clampZoom(next.zoom) };
    if (animate && motionOn() && open) {
      return new Promise((resolve) => {
        camAnim?.resolve?.();
        const t0 = now();
        camAnim = { from: { ...cam }, to, start: t0, lastAt: t0, ms, frames: 0, stallGuard, resolve };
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
  function fadeOf(n) {
    if (!fading || n.type !== "tile" || !fading.uids.has(n.uid)) return null;
    if (fading.ms <= 0) return 0;
    return Math.max(0, 1 - (now() - fading.start) / fading.ms);
  }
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
      const elapsed = t - camAnim.start;
      const dt = t - camAnim.lastAt;
      // Cold-start navigation stalled a frame past budget: snap straight to the target instead of stuttering.
      if ((camAnim.stallGuard || camAnim.frames === 0) && dt > COLD_FRAME_BUDGET_MS) {
        lastLongFrameAt = t;
        cam = { ...camAnim.to };
        const done = camAnim.resolve;
        camAnim = null;
        done?.();
        settleSoon();
      } else {
        camAnim.frames += 1;
        camAnim.lastAt = t;
        const k = Math.min(1, elapsed / camAnim.ms);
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
    }
    if (slide && t - slide.start >= MOTION_MS) slide = null;
    else if (slide) more = true;
    if (fading && t - fading.start < fading.ms) more = true;
    if (unfoldCam && unfoldOpen() && (cam.zoom !== unfoldCam.zoom || cam.tx !== unfoldCam.tx || cam.ty !== unfoldCam.ty)) foldUnfold();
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
    const g0 = gesture?.kind === "drag" ? gesture : null;
    const lifting = Boolean(g0?.arrange && !g0.target);
    const d = g0 && !lifting ? g0 : null;
    const ringOnBox = Boolean(focusId && unfoldOpen() && focusId === unfoldNodeId);
    if (unfoldOpen()) unfold.setFocus?.(ringOnBox);
    lastFrame = drawAtlas(ctx, {
      size, dpr, cam, layout, rectOf, entryOf, nameOf, theme: theme || previewTheme(doc, root), colors, farNames: true,
      focusId: ringOnBox ? null : focusId, markId, hoverId, hoverPart, hoverChipUid, hoverActiveAct, highlightUid, matches, hits, chipHits, now, sliding: Boolean(slide), press: pressOf(),
      drawMatches, drawingCover,
      activeTagKey: activeTag ? tagKey(activeTag) : "",
      activeMatches,
      compassAvailable: isCompassAvailable(),
      fade: fading ? fadeOf : null,
      lift: lifting ? { id: g0.nodeId, guides: g0.guides || [] } : null,
      drag: d ? {
        nodeId: d.nodeId,
        chipUid: d.chipUid || null,
        ghost: d.ghost,
        targetRect: d.targetRect || (d.targetNode ? rectOf(d.targetNode) : null),
        ok: d.ok,
        label: d.label,
        px: d.p.x,
        py: d.p.y,
      } : null,
    });
    stats.draws += 1;
    stats.lastDrawMs = now() - t0;
    if (ren) placeRename();
  }

  // ---------------------------------------------------------------- thumbnails and refresh
  const needsMini = (e) => Boolean(e) && (!e.mini || e.miniState !== "full" || e.stale === true);
  function requestMinis() {
    requestCovers();
    if (!open || !layout || typeof index?.ensureMinis !== "function") return;
    const cx = (size.w / 2 - cam.tx) / cam.zoom;
    const cy = (size.h / 2 - cam.ty) / cam.zoom;
    const view = { x: -cam.tx / cam.zoom, y: -cam.ty / cam.zoom, w: size.w / cam.zoom, h: size.h / cam.zoom };
    const seen = new Set();
    const list = [];
    const want = (uid, n) => {
      if (!uid || seen.has(uid)) return;
      seen.add(uid);
      if (!needsMini(entryOf(uid))) return;
      const dx = n.rect.x + n.rect.w / 2 - cx;
      const dy = n.rect.y + n.rect.h / 2 - cy;
      list.push({ uid, d: dx * dx + dy * dy });
    };
    for (const n of visibleNodes(layout, view)) {
      if (n.type === "tile" && (n.role === "drawing" || n.role === "active")) continue;
      if (n.type === "tile") {
        want(n.uid, n);
        if (n.nested && Array.isArray(n.chips)) {
          for (const c of n.chips) if (c.uid) want(c.uid, n);
        }
      } else if (n.type === "stack" && Array.isArray(n.samples)) for (const uid of n.samples) want(uid, n);
    }
    list.sort((a, b) => a.d - b.d);
    // R8 M1-b: then every board the unfold lists (a chip past the tile's drawn ones was never read, so it had no count).
    if (unfoldOpen()) {
      for (const uid of unfoldUids()) {
        if (seen.has(uid)) continue;
        seen.add(uid);
        if (needsMini(entryOf(uid))) list.push({ uid, d: Infinity });
      }
    }
    if (!list.length) return;
    stats.ensureCalls += 1;
    try { index.ensureMinis(list.map((x) => x.uid)); } catch { /* index */ }
  }
  function settleSoon() {
    if (!open) return;
    cancel(settleTimer);
    settleTimer = later(() => { settleTimer = null; requestMinis(); }, SETTLE_MS);
  }
  function refreshOpen() {
    if (!live() || refreshing || typeof index?.refresh !== "function") return;
    refreshing = true;
    stats.refreshCalls += 1;
    let done;
    try { done = Promise.resolve(index.refresh({ urgent: true })); } catch { done = Promise.resolve(); }
    done.catch(() => {}).then(() => {
      refreshing = false;
      requestMinis();
    });
  }
  function onIndexChange(change = {}) {
    if (destroyed) return;
    if (change?.membership || change?.names) {
      // R8 M1-a: a write the map made (delete, Undo, move, new board) or a membership read: count the drawn tiles soon.
      if (change?.membership) recounter.kick(RECOUNT_SOON_MS);
      layoutDirty = true;
      layoutGen += 1;
      if (live()) {
        const cold = !camSet;
        relayout(!cold);
        if (cold) chooseFirstCamera();
        applyPendingFocus();
        invalidate();
        settleSoon();
      }
      return;
    }
    if (live()) {
      if (peekUid && Array.isArray(change?.minis) && change.minis.includes(peekUid) && peekPoint) renderPeek(peekUid, peekPoint);
      // R8 M1-a/M1-b: the unfolded tile's counts change in place (text only).
      if (unfoldOpen() && Array.isArray(change?.minis) && change.minis.length) syncUnfoldCounts();
      if (Array.isArray(change?.minis) && change.minis.length) updateToolbar();
      invalidate();
    }
  }

  const targetForUid = (uid) => {
    if (!uid || !layout) return null;
    const direct = layout.tileOf?.get(uid);
    if (direct) return { node: direct, rect: direct.rect };
    const chipHit = layout.chipOf?.get(uid);
    if (chipHit) return { node: chipHit.node, rect: chipHit.chip.rect };
    const nestHit = layout.nestOf?.get(uid);
    if (nestHit) return { node: nestHit, rect: nestHit.rect };
    return null;
  };

  function applyPendingFocus() {
    const p = pendingFocus;
    if (!p || entering || p.level !== level || !layout) return;
    const found = targetForUid(p.uid);
    if (!found) return;
    const target = found.node;
    pendingFocus = null;
    focusId = target.id;
    markId = target.id;
    if (!tileVisible(target)) {
      fitted = false;
      setCam(centreOn(target), { animate: true });
    }
  }

  // ---------------------------------------------------------------- roam-plexus drawings (R10 X1)
  // The adapter is made on the first show; its list is read in a task after the paint (the adapter reads the graph once
  // per keep time, on idle); covers only for drawing tiles on screen, one at a time, dropped on hide.
  const plexusNow = () => {
    if (px || destroyed || !plexus) return px;
    try { px = typeof plexus === "function" ? plexus() || null : plexus; } catch { px = null; }
    if (px && typeof px.onChange === "function") {
      try { pxOff = px.onChange(() => { if (!destroyed && open) refreshDrawings(); }); } catch { pxOff = null; }
    }
    return px;
  };
  const plexusOn = () => {
    const a = plexusNow();
    try { return Boolean(a && a.available?.() === true); } catch { return false; }
  };
  const drawKeyCache = new WeakMap();
  const drawingSearchKey = (row) => {
    let key = drawKeyCache.get(row);
    if (key !== undefined) return key;
    key = [row.name || "", row.pageTitle || "", ...(Array.isArray(row.texts) ? row.texts : [])].join(" \u0001 ").toLowerCase();
    drawKeyCache.set(row, key);
    return key;
  };
  const setDrawings = (rows) => {
    const list = Array.isArray(rows) ? rows.filter((r) => r && typeof r.uid === "string" && r.uid) : [];
    const key = list.map((r) => `${r.uid}@${r.edited}|${r.name}|${r.pageTitle}`).join("\u0002");
    if (key === drawKey) return;
    drawKey = key;
    drawRows = list;
    layoutDirty = true;
    layoutGen += 1;
    if (!live()) return;
    const cold = !camSet;
    relayout(false);
    if (cold) chooseFirstCamera();
    invalidate();
    settleSoon();
  };
  function refreshDrawings() {
    if (destroyed || !open) return;
    if (!plexusOn()) {
      if (px) { try { px.cover?.cancel?.(); } catch { /* adapter */ } }
      covers.clear();
      setDrawings([]);
      return;
    }
    if (drawLoading || typeof px.drawings !== "function") return;
    drawLoading = true;
    let job;
    try { job = Promise.resolve(px.drawings()); } catch { job = Promise.resolve([]); }
    job.catch(() => []).then((rows) => {
      drawLoading = false;
      if (destroyed || !open) return;
      setDrawings(plexusOn() ? rows : []);
      requestCovers();
    });
  }
  function drawingCover(n) {
    const hit = covers.get(drawingCoverKey(n.uid, n.edited));
    return hit?.state === "ready" ? hit.img : null;
  }
  function stopCovers() {
    coverGen += 1;
    coverRunning = false;
    for (const [k, v] of covers) if (v.state === "wait") covers.delete(k);
    try { px?.cover?.cancel?.(); } catch { /* adapter */ }
  }
  const loadImage = (src) => new Promise((resolve) => {
    const I = win?.Image;
    if (typeof I !== "function" || typeof src !== "string" || !src) { resolve(null); return; }
    let img;
    try { img = new I(); } catch { resolve(null); return; }
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    try { img.src = src; } catch { resolve(null); }
  });
  // The drawing tiles on screen without a cover yet, nearest the middle first.
  const coverTodo = () => {
    if (!open || !layout || level != null || !drawRows.length) return [];
    const view = { x: -cam.tx / cam.zoom, y: -cam.ty / cam.zoom, w: size.w / cam.zoom, h: size.h / cam.zoom };
    const cx = view.x + view.w / 2;
    const cy = view.y + view.h / 2;
    const out = [];
    for (const n of visibleNodes(layout, view)) {
      if (n.type !== "tile" || n.role !== "drawing") continue;
      const key = drawingCoverKey(n.uid, n.edited);
      if (covers.has(key)) continue;
      const dx = n.rect.x + n.rect.w / 2 - cx;
      const dy = n.rect.y + n.rect.h / 2 - cy;
      out.push({ key, d: dx * dx + dy * dy });
    }
    return out.sort((a, b) => a.d - b.d).map((x) => x.key);
  };
  // One cover at a time: peek, else make (busy: try again at the next settle); the run stops when nothing on screen
  // lacks a cover, and a hide (coverGen) drops it between steps.
  function requestCovers() {
    if (coverRunning || !live() || !px?.cover || !plexusOn()) return;
    const gen = coverGen;
    const next = () => {
      const key = gen === coverGen && live() ? coverTodo()[0] : null;
      if (!key) {
        if (gen === coverGen) coverRunning = false;
        return;
      }
      coverRunning = true;
      const slot = { state: "wait", img: null };
      covers.set(key, slot);
      const done = (img, busy) => {
        if (gen !== coverGen) return;
        if (busy) {
          covers.delete(key);
          coverRunning = false;
          return;
        }
        slot.state = img ? "ready" : "none";
        slot.img = img;
        if (img) invalidate();
        next();
      };
      const peek = (() => { try { return Promise.resolve(px.cover.peek?.(key)); } catch { return Promise.resolve(null); } })();
      peek.catch(() => null).then((src) => {
        if (gen !== coverGen) return null;
        if (src) return { src };
        try { return Promise.resolve(px.cover.make?.(key)).catch(() => null); } catch { return null; }
      }).then((made) => {
        if (gen !== coverGen) return;
        if (made?.busy) { done(null, true); return; }
        const src = made?.src || null;
        (src ? loadImage(src) : Promise.resolve(null)).then((img) => done(img, false));
      });
    };
    next();
  }
  const openDrawing = (uid, { sidebar = false } = {}) => {
    const a = plexusNow();
    if (!a || typeof a.open !== "function" || !uid) return;
    if (sidebar) {
      try { a.open(uid, { sidebar: true }); } catch { /* adapter */ }
      return;
    }
    const go = () => { try { a.open(uid, { sidebar: false }); } catch { /* adapter */ } };
    if (typeof onLeaveFor === "function") {
      try { onLeaveFor(go, uid); } catch { /* shell */ }
      return;
    }
    go();
    onClose();
  };

  // ---------------------------------------------------------------- search (section 9)
  const setCount = (text) => { if (countText.textContent !== text) countText.textContent = text; };
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  // Diagrams at or below a title: one pass over the entries, using each entry's cached prefixes.
  const diagramsBelow = (title, list = entries()) => {
    let n = 0;
    for (const e of list) if (prefixesOf(e).includes(title)) n += 1;
    return n;
  };
  const isMatchNode = (n) => (n.type === "tile"
    ? n.role === "drawing" ? Boolean(drawMatches?.has(n.uid))
      : n.role === "active" ? Boolean(activeMatches?.has(n.pageUid))
        : !n.recent && (matches.has(n.uid) || Boolean(n.nested && hits?.has(n.id)))
    : (n.type === "stack" || n.type === "chip") && hits.has(n.id));
  // Search keeps its text across places. Per keystroke: the matches over the prepared diagram keys, one prefix
  // count per matching diagram, and a level relayout only when the level has empty sub-pages to filter.
  function searchNow({ move = true } = {}) {
    const words = prepareQuery(search.value);
    const changed = words.join(" ") !== queryWords.join(" ");
    if (changed) pendingFocus = null;
    queryWords = words;
    if (changed && level && open) {
      let kids = [];
      try { kids = namesNow()?.kids?.(level) || []; } catch { kids = []; }
      if (kids.length) {
        relayout(false);
        if (!move) return;
      }
    }
    applySearch({ move });
  }
  function applySearch({ move = true } = {}) {
    const all = entries();
    const scoped = visibleEntries();
    const tagSuffix = activeTag ? ` · ${activeTag}` : "";
    if (!queryWords.length) {
      const had = matches || activeMatches;
      matches = null;
      hits = null;
      chipHits = null;
      drawMatches = null;
      activeMatches = null;
      allBtn.style.display = "none";
      const drawn = !level && drawRows.length ? ` · ${plural(drawRows.length, "drawing", "drawings")}` : "";
      if (activeTag) {
        const shownHere = level ? diagramsBelow(level, scoped) : scoped.length;
        const totalHere = level ? diagramsBelow(level, all) : all.length;
        setCount(`${shownHere} of ${totalHere} ${totalHere === 1 ? "diagram" : "diagrams"}${tagSuffix}`);
      } else {
        setCount(level ? plural(diagramsBelow(level), "diagram", "diagrams") : `${plural(all.length, "diagram", "diagrams")}${drawn}`);
      }
      if (had) invalidate();
      return;
    }
    drawMatches = new Set();
    for (const row of drawRows) if (matchesQuery(drawingSearchKey(row), queryWords)) drawMatches.add(row.uid);
    activeMatches = activeOpen && Array.isArray(activePages) ? new Set() : null;
    if (activeMatches) {
      for (const p of activePages) if (matchesQuery(String(p.pageTitle || "").toLowerCase(), queryWords)) activeMatches.add(p.pageUid);
    }
    matches = new Set();
    const below = new Map();
    for (const e of scoped) {
      if (!matchesQuery(searchKey(e), queryWords)) continue;
      matches.add(e.uid);
      for (const p of prefixesOf(e)) below.set(p, (below.get(p) || 0) + 1);
    }
    hits = new Map();
    chipHits = new Set();
    if (layout) {
      for (const n of layout.nodes) {
        if (n.type === "stack") {
          const c = below.get(n.fullTitle) || 0;
          if (c || matchesQuery(String(n.title || "").toLowerCase(), queryWords)) hits.set(n.id, c);
        } else if (n.type === "chip" && n.role !== "more" && matchesQuery(String(n.title || "").toLowerCase(), queryWords)) hits.set(n.id, 0);
        else if (n.type === "tile" && n.nested) {
          let sub = 0;
          for (const d of n.descendants || []) if (matches.has(d)) sub += 1;
          if (sub > 0) hits.set(n.id, sub);
          for (const c of n.chips || []) {
            if (!c.uid) continue;
            if (matches.has(c.uid)) { chipHits.add(c.uid); continue; }
            for (const d of n.descendants || []) {
              if (!matches.has(d)) continue;
              // Walk parent links in memory to see if `d` lives inside chip `c.uid`.
              for (let cur = entryOf(d)?.parent; cur; cur = entryOf(cur)?.parent) {
                if (cur === c.uid) { chipHits.add(c.uid); break; }
                if (cur === n.uid) break;
              }
              if (chipHits.has(c.uid)) break;
            }
          }
        }
      }
    }
    const here = level ? below.get(level) || 0 : matches.size;
    const drawn = drawRows.length ? level ? drawMatches.size ? ` · ${plural(drawMatches.size, "drawing", "drawings")}` : "" : ` · ${drawMatches.size} of ${drawRows.length} drawings` : "";
    setCount(level ? `${here} here · ${matches.size} in all${drawn}${tagSuffix}` : `${matches.size} of ${scoped.length}${drawn}${tagSuffix}`);
    let first = null;
    const rects = [];
    if (layout) {
      for (const n of layout.nodes) {
        if (!isMatchNode(n)) continue;
        first ??= n;
        rects.push(n.rect);
      }
      const focused = layout.byId.get(focusId);
      if (!focused || !isMatchNode(focused)) focusId = first?.id ?? null;
      if (move && rects.length) {
        fitted = false;
        setCam(fitRect(unionRect(rects), 1), { animate: true });
      }
    }
    const elsewhere = !rects.length && matches.size + drawMatches.size > 0 && level != null;
    allBtn.style.display = elsewhere ? "" : "none";
    if (elsewhere) {
      const text = `${matches.size + drawMatches.size} in All diagrams`;
      if (allBtn.textContent !== text) allBtn.textContent = text;
    }
    invalidate();
  }
  const clearSearch = () => {
    search.value = "";
    searchNow({ move: false });
  };
  const openFocused = (sidebar) => {
    let n = layout?.byId?.get(focusId);
    if (matches && (!n || !isMatchNode(n))) n = layout?.nodes?.find((x) => isMatchNode(x)) || null;
    if (!n) return;
    if (n.type === "stack" || n.type === "chip") {
      pageGesture(n, { shiftKey: Boolean(sidebar) }, null);
      return;
    }
    if (!n.uid) return;
    if (n.role === "drawing") openDrawing(n.uid, { sidebar: Boolean(sidebar) });
    else if (n.role === "active") {
      if (sidebar) openPageTitle(n.pageTitle, n, { sidebar: true });
      else if (n.hasBoard && n.primaryBoardUid) openTile(n.primaryBoardUid);
      else openPageTitle(n.pageTitle, n, { sidebar: false });
    } else if (sidebar) onOpenSidebar(n.uid);
    else openTile(n.uid);
  };
  const openTile = (uid) => {
    const t = now();
    if (lastOpenClick.uid === uid && t - lastOpenClick.at < CLICK_GUARD_MS) return;
    lastOpenClick = { uid, at: t };
    onOpen(uid);
  };

  // ---------------------------------------------------------------- places (sections 4 and 5)
  const canOpenPageOf = (title, node) => typeof onOpenPageTitle === "function" || Boolean(node?.uid || node?.pageUid || pageUidOf(title));
  // Open page: leave for Roam's page view, or the right sidebar. The shell makes a missing page first; with a
  // 3.52.0 shell (no `onOpenPageTitle`) the page's uid is used when one is known.
  function openPageTitle(title, node, { sidebar = false } = {}) {
    if (!title) return;
    if (typeof onOpenPageTitle === "function") {
      try { onOpenPageTitle(title, { sidebar: Boolean(sidebar) }); } catch { /* shell */ }
      return;
    }
    if (sidebar) return;
    const uid = node?.uid || node?.pageUid || pageUidOf(title);
    if (uid) onOpenPage(uid);
  }
  // Ask for another level. With `onLevel` the shell decides (history) and calls show({ level }); without it the
  // view changes level by itself.
  function requestLevel(next, { fromId = null } = {}) {
    const want = typeof next === "string" && next ? next : null;
    closeMenu();
    closePopover();
    foldUnfold({ animate: false });
    if (typeof onLevel === "function") {
      try { onLevel(want, { fromId }); } catch { /* shell */ }
      return;
    }
    api.show({ level: want, fromId });
  }
  // Inside the enter ease this goes up from the level being entered (the one history and the bar name).
  const goUpOrClose = () => {
    const here = shownLevel();
    if (here == null) {
      closeAsked = true;
      onClose();
      return;
    }
    requestLevel(parentTitle(here), {});
  };
  // A stack, a chip or a page container header (or its body on a double-click): enter, sidebar, Open page.
  function pageGesture(n, ev, p) {
    if (n.type === "chip" && n.role === "more") {
      moreOpen.add(levelKey(level));
      relayout(false);
      invalidate();
      return;
    }
    const title = n.fullTitle || n.title;
    if (!title) return;
    if (ev?.altKey) {
      openPageTitle(title, n, { sidebar: false });
      return;
    }
    if (ev?.metaKey || ev?.ctrlKey || ev?.shiftKey) {
      openPageTitle(title, n, { sidebar: true });
      return;
    }
    if (p) enterGuard = { at: now(), x: p.x, y: p.y };
    requestLevel(title, { fromId: n.id });
  }
  const guarded = (p) => Boolean(enterGuard && now() - enterGuard.at < CLICK_GUARD_MS && Math.hypot(p.x - enterGuard.x, p.y - enterGuard.y) < 8);

  // The breadcrumb: every crumb but the last is a button; more than four: the first, `…`, the last two.
  function buildCrumbs() {
    if (crumbsFor === level) return;
    crumbsFor = level;
    crumbsEl.replaceChildren();
    if (level == null) {
      el("span", "pxd-atlas__title", crumbsEl, "Plexus Diagrams");
      return;
    }
    const list = [{ title: null, label: "All diagrams" }, ...crumbsOf(level)];
    let shown = list.map((c) => ({ ...c }));
    if (list.length > CRUMBS_MAX) {
      const hidden = list[list.length - 3];
      shown = [list[0], { title: hidden.title, label: "…", more: true, full: list.slice(1, -2).map((c) => c.label).join(" › ") }, list[list.length - 2], list[list.length - 1]];
    }
    shown.forEach((c, i) => {
      if (i > 0) el("span", "pxd-atlas__sep", crumbsEl, "›").setAttribute("aria-hidden", "true");
      const last = i === shown.length - 1;
      const node = el(last ? "span" : "button", `pxd-atlas__crumb${last ? " pxd-atlas__crumb--here" : ""}${c.more ? " pxd-atlas__crumb--more" : ""}`, crumbsEl, c.label);
      if (!last) node.type = "button";
      node.dataset.level = c.title ?? "";
      if (c.title && !c.more) node.dataset.drop = c.title;
      node.setAttribute("title", c.more ? c.full : c.title ?? "All diagrams");
      if (last) node.setAttribute("aria-current", "page");
    });
  }

  // The toolbar per place (section 5): region chips and `Go to` at the root; Open page and New sub-page in a level.
  function updateToolbar() {
    buildCrumbs();
    const atRoot = level == null;
    const exists = atRoot ? null : hasName(level);
    const canOpen = !atRoot && canOpenPageOf(level, null);
    const canSub = !atRoot && typeof onNewPage === "function" && canNestUnder(level);
    const tidy = isArranged();
    const tagList = collectAtlasTags(entries());
    const hasTags = tagList.length > 0 || Boolean(activeTag);
    const canActive = atRoot && typeof queryActiveFn === "function";
    const key = `${levelKey(level)}|${exists}|${canOpen}|${canSub}|${tidy}|${hasTags}|${activeTag || ""}|${canActive}|${activeOpen}|${activeDays}|${layout?.byId?.has("region:recent")}|${layout?.byId?.has("region:daily")}|${layout?.byId?.has("region:pages")}|${layout?.byId?.has("region:excalidraw")}|${layout?.byId?.has("region:active")}`;
    if (key === toolbarKey) return;
    toolbarKey = key;
    chipRecent.style.display = atRoot && layout?.byId?.has("region:recent") ? "" : "none";
    chipDaily.style.display = atRoot && layout?.byId?.has("region:daily") ? "" : "none";
    chipPages.style.display = atRoot && layout?.byId?.has("region:pages") ? "" : "none";
    chipDrawings.style.display = atRoot && layout?.byId?.has("region:excalidraw") ? "" : "none";
    if (chipTags) {
      chipTags.style.display = hasTags ? "" : "none";
      const label = activeTag ? `${activeTag} \u00d7` : "Tags";
      if (chipTags.textContent !== label) chipTags.textContent = label;
      chipTags.classList.toggle("pxd-atlas__chip--active", Boolean(activeTag));
      chipTags.setAttribute("aria-pressed", activeTag ? "true" : "false");
      chipTags.setAttribute("title", activeTag ? `Filtered by ${activeTag} (click to change or clear)` : "Filter boards by tag or attribute");
    }
    if (chipActive) {
      chipActive.style.display = canActive ? "" : "none";
      chipActive.classList.toggle("pxd-atlas__chip--active", activeOpen);
      chipActive.setAttribute("aria-pressed", activeOpen ? "true" : "false");
      chipActive.setAttribute("title", "Show pages active in the last 30 or 90 days");
    }
    if (!atRoot) {
      gotoChip.style.display = "none";
      if (activeBarEl) activeBarEl.style.display = "none";
    } else if (activeBarEl) {
      activeBarEl.style.display = activeOpen ? "" : "none";
    }
    openPageBtn.style.display = canOpen ? "" : "none";
    if (canOpen) {
      const label = exists === false ? "Create & open page" : "Open page";
      if (openPageBtn.textContent !== label) openPageBtn.textContent = label;
      const tipText = `${label}: ${level} (Shift-click: right sidebar)`;
      openPageBtn.setAttribute("title", tipText);
      openPageBtn.setAttribute("aria-label", tipText);
    }
    subBtn.style.display = canSub ? "" : "none";
    tidyBtn.style.display = tidy ? "" : "none";
    if (canSub) {
      subBtn.setAttribute("title", `New sub-page under ${level}`);
      subBtn.setAttribute("aria-label", `New sub-page under ${level}`);
    }
    const newTip = atRoot ? "New diagram on today's daily page" : `New diagram on ${level}`;
    newBtn.setAttribute("title", newTip);
    newBtn.setAttribute("aria-label", newTip);
    const fitTip = atRoot ? "Fit the whole map (0)" : "Fit this level (0)";
    fitBtn.setAttribute("title", fitTip);
    fitBtn.setAttribute("aria-label", fitTip);
  }

  // `Go to <page>` (root only): `currentPage()` is called in the task after the paint, never in show().
  function updateGoto() {
    if (!open || level != null || typeof currentPage !== "function") {
      gotoChip.style.display = "none";
      return;
    }
    let title = null;
    try { title = currentPage()?.title ?? null; } catch { title = null; }
    if (typeof title !== "string" || !title || level != null) {
      gotoChip.style.display = "none";
      return;
    }
    if (hasName(title) !== true) {
      try { index?.noteKnown?.(title, true); } catch { /* index */ }
    }
    const text = `Go to ${title}`;
    if (gotoChip.textContent !== text) gotoChip.textContent = text;
    gotoChip.dataset.level = title;
    gotoChip.setAttribute("title", `Go to ${title}`);
    gotoChip.style.display = "";
  }

  // A level with nothing in it: a DOM block centred over the canvas (section 4). Built when needed.
  function updateEmpty() {
    // A search filtering the chips out of a level that has sub-pages is a search with no match, not an empty level.
    let filtered = false;
    if (level != null && chipWords()) {
      try { filtered = Number(namesNow()?.count?.(level)) > 0; } catch { filtered = false; }
    }
    const show = open && level != null && !filtered && layout && !layout.nodes.length;
    if (!show) {
      if (emptyEl) {
        try { emptyEl.remove(); } catch { /* gone */ }
        emptyEl = null;
      }
      return;
    }
    const exists = hasName(level);
    if (enteredExists == null && exists != null) enteredExists = exists;
    const line = exists === false ? (enteredExists === true ? "This page was deleted or renamed" : "Namespace · no page yet") : "No diagrams or sub-pages yet";
    const canSub = typeof onNewPage === "function" && canNestUnder(level);
    const canOpen = canOpenPageOf(level, null);
    const key = `${level}|${line}|${canSub}|${canOpen}`;
    if (emptyEl && emptyEl.dataset.key === key) return;
    if (!emptyEl) {
      emptyEl = el("div", "pxd-atlas__empty", root);
      emptyEl.setAttribute("role", "region");
    }
    emptyEl.replaceChildren();
    emptyEl.dataset.key = key;
    emptyEl.setAttribute("aria-label", lastPart(level));
    const name = el("div", "pxd-atlas__empty-name", emptyEl, lastPart(level));
    name.setAttribute("title", level);
    el("div", "pxd-atlas__empty-line", emptyEl, line);
    const row = el("div", "pxd-atlas__empty-row", emptyEl);
    const act = (label, id, cls) => {
      const b = el("button", `pxd-atlas__btn ${cls}`, row, label);
      b.type = "button";
      b.dataset.act = id;
      return b;
    };
    act("New diagram", "new", "pxd-atlas__new");
    if (canSub) act("New sub-page", "sub", "pxd-atlas__empty-sub");
    if (canOpen) act(exists === false ? "Create & open page" : "Open page", "open", "pxd-atlas__quiet");
  }

  // ---------------------------------------------------------------- create in place and rename (R6 N1-c)
  // Moves the camera only as much as needed to show `r` whole below the toolbar.
  function revealRect(r) {
    const z = cam.zoom;
    const sx = r.x * z + cam.tx;
    const sy = r.y * z + cam.ty;
    const sw = r.w * z;
    const sh = r.h * z;
    const m = 16;
    const top = TOOLBAR_SPACE + 8;
    let dx = 0;
    let dy = 0;
    if (sx < m) dx = m - sx;
    else if (sx + sw > size.w - m) dx = Math.max(m - sx, size.w - m - (sx + sw));
    if (sy < top) dy = top - sy;
    else if (sy + sh > size.h - m) dy = Math.max(top - sy, size.h - m - (sy + sh));
    if (!dx && !dy) return;
    fitted = false;
    void setCam({ ...cam, tx: cam.tx + dx, ty: cam.ty + dy }, { animate: true });
  }
  // A place in this level (a sub-page's stack or chip) shown selected, without entering it.
  function selectPlace(title) {
    relayout(false);
    const n = layout?.byId?.get(`stack:${title}`) || layout?.byId?.get(`chip:${title}`) || null;
    if (!n) { invalidate(); return; }
    pendingFocus = null;
    focusId = n.id;
    revealRect(n.rect);
    invalidate();
  }
  async function newHere(pageTitle, at = null) {
    finishRename(true);
    let res;
    try { res = await onNew(at ? { pageTitle, at } : { pageTitle }); } catch { res = null; }
    const uid = typeof res === "string" ? res : res?.uid || null;
    if (!uid || destroyed || !open) return;
    bornTile(uid, at);
  }
  // The new board's tile eases in, selected, with its name in edit. A board that lands under another page's stack
  // selects that stack.
  function bornTile(uid, at = null) {
    layoutGen += 1;
    relayout(false);
    // R6 N1-d: in an arranged level the new tile lands at the menu's point, else at the free spot nearest the middle
    // of the view; its place is saved with the level's (one write).
    const fresh = layout?.tileOf?.get(uid) || null;
    if (fresh && isArranged()) {
      const rw = fresh.rect.w;
      const rh = fresh.rect.h;
      const mid = world({ x: size.w / 2, y: (size.h + TOOLBAR_SPACE) / 2 });
      const want = at ? { x: at.x - rw / 2, y: at.y - rh / 2 } : { x: mid.x - rw / 2, y: mid.y - rh / 2 };
      const others = [];
      for (const n of layout.nodes) if (n.id !== fresh.id && arrangeKey(n)) others.push(n.rect);
      const spot = nearestFree(want, rw, rh, others);
      const positions = arrangedPositions(layout);
      positions[arrangeKey(fresh)] = { x: spot.x, y: spot.y };
      savePositions(level, positions);
      relayout(false);
    }
    const n = layout?.tileOf?.get(uid) || null;
    if (!n) {
      const e = entryOf(uid);
      if (e?.pageTitle) selectPlace(e.pageTitle);
      return;
    }
    pendingFocus = null;
    focusId = n.id;
    if (motionOn()) {
      const r = n.rect;
      const k = 0.86;
      slide = { from: new Map([[n.id, { x: r.x + (r.w * (1 - k)) / 2, y: r.y + (r.h * (1 - k)) / 2, w: r.w * k, h: r.h * k }]]), start: now() };
    }
    revealRect(n.rect);
    invalidate();
    beginRename(uid, { fresh: true });
  }
  // The tile's name in a field over its caption: Enter keeps a non-empty name (one write, one undo step), Esc keeps
  // the name it had, an empty name is refused. Keys are taken by the window-capture handler; Roam never sees them.
  function beginRename(uid, { fresh = false } = {}) {
    if (typeof onRename !== "function" || !open) return false;
    const n = layout?.tileOf?.get(uid);
    if (!n) return false;
    closeMenu();
    closePopover();
    foldUnfold({ animate: false });
    finishRename(true);
    const name = nameOf(uid);
    const input = el("input", "pxd-atlas__rename", root);
    input.type = "text";
    input.setAttribute("aria-label", "Board name");
    input.setAttribute("placeholder", "Untitled");
    input.setAttribute("spellcheck", "false");
    input.value = fresh || name.dim ? "" : name.text;
    input.addEventListener("keydown", (ev) => { ev.stopPropagation?.(); });
    input.addEventListener("blur", () => { if (ren?.input === input) finishRename(true); });
    ren = { uid, id: n.id, input, original: input.value };
    focusId = n.id;
    placeRename();
    try { input.focus({ preventScroll: true }); } catch { input.focus?.(); }
    try { input.select?.(); } catch { /* selection */ }
    return true;
  }
  function placeRename() {
    if (!ren) return;
    const n = layout?.byId?.get(ren.id);
    if (!n) { finishRename(false); return; }
    const r = rectOf(n);
    const z = cam.zoom;
    const sw = r.w * z;
    const w = Math.max(180, sw - 12);
    const x = r.x * z + cam.tx + (sw - w) / 2;
    const y = r.y * z + cam.ty + r.h * z - 32;
    ren.input.style.width = `${Math.round(w)}px`;
    ren.input.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }
  // `commit`: write a non-empty, changed name. Returns true when a field was open.
  function finishRename(commit) {
    const r = ren;
    if (!r) return false;
    const clean = String(r.input.value ?? "").replace(/\s+/g, " ").trim();
    ren = null;
    try { r.input.remove(); } catch { /* gone */ }
    if (commit && clean && clean !== r.original) {
      void Promise.resolve(onRename(r.uid, clean)).then((ok) => {
        if (ok && !destroyed) { layoutGen += 1; invalidate(); }
      }).catch(() => {});
    }
    try { if (open) root.focus?.({ preventScroll: true }); } catch { /* focus */ }
    return true;
  }
  function refuseRename() {
    if (!ren) return;
    ren.input.classList.add("pxd-atlas__rename--refused");
    ren.input.setAttribute("aria-invalid", "true");
  }

  // ---------------------------------------------------------------- New sub-page popover (section 7), Tags & Active
  function closePopover() {
    let closed = false;
    if (pop) {
      try { pop.el.remove(); } catch { /* gone */ }
      pop = null;
      closed = true;
    }
    if (tagFilterPop) {
      try { tagFilterPop.el.remove(); } catch { /* gone */ }
      tagFilterPop = null;
      closed = true;
    }
    if (tagEditPop) {
      try { tagEditPop.el.remove(); } catch { /* gone */ }
      tagEditPop = null;
      closed = true;
    }
    return closed;
  }

  // HEP-16: filter the map by a board tag or attribute.
  function setActiveTag(nextTag) {
    const clean = typeof nextTag === "string" && tagKey(nextTag) ? nextTag : null;
    const next = clean && activeTag && tagKey(clean) === tagKey(activeTag) ? null : clean;
    if (tagFilterPop) {
      try { tagFilterPop.el.remove(); } catch { /* gone */ }
      tagFilterPop = null;
    }
    if (next === activeTag) return;
    activeTag = next;
    layoutDirty = true;
    layoutGen += 1;
    if (!live()) return;
    relayout(true);
    if (hasItems()) {
      fitted = true;
      setCam(fitAll(), { animate: true });
    }
    invalidate();
  }

  function openTagFilterPopover() {
    if (!open || !chipTags) return;
    if (tagFilterPop) {
      closePopover();
      return;
    }
    closeMenu();
    closePopover();
    const list = collectAtlasTags(entries());
    if (!list.length && !activeTag) return;
    const box2 = el("div", "pxd-atlas__tag-pop", root);
    box2.setAttribute("role", "dialog");
    box2.setAttribute("aria-label", "Filter by tag");
    const listEl = el("div", "pxd-atlas__tag-list", box2);
    const activeK = activeTag ? tagKey(activeTag) : "";
    if (activeTag) {
      const clr = el("button", "pxd-atlas__tag-opt pxd-atlas__tag-clear", listEl, "Show all boards");
      clr.type = "button";
      clr.dataset.tagClear = "1";
      clr.setAttribute("data-tag-clear", "1");
    }
    for (const item of list) {
      const on = Boolean(activeK && item.key === activeK);
      const b = el("button", `pxd-atlas__tag-opt${on ? " pxd-atlas__tag-opt--active" : ""}`, listEl);
      b.type = "button";
      b.dataset.tagLabel = item.label;
      b.setAttribute("data-tag-label", item.label);
      el("span", "pxd-atlas__tag-opt-label", b, item.label);
      el("span", "pxd-atlas__tag-count", b, String(item.count));
    }
    let left = 12;
    let top = TOOLBAR_SPACE;
    try {
      const r = chipTags.getBoundingClientRect?.();
      if (r && (r.width || r.height)) {
        left = Math.max(8, Math.min(r.left - box.left, size.w - 260));
        top = r.bottom - box.top + 6;
      }
    } catch { /* layout */ }
    box2.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    tagFilterPop = { el: box2 };
    const first = box2.querySelector("button");
    try { first?.focus?.({ preventScroll: true }); } catch { first?.focus?.(); }
  }

  // HEP-16: inline popover to add/remove `#tag` on a board block in one undo step (never touches `{{[[diagram]]}}` or props).
  function openTagEditor(uid, p = null) {
    if (typeof editTagsFn !== "function" || !open || !uid) return false;
    const entry = entryOf(uid);
    if (!entry) return false;
    closeMenu();
    closePopover();
    foldUnfold({ animate: false });
    finishRename(true);
    const initialBlockTags = extractBlockTags(entry.string || "");
    const initialKeys = new Set(initialBlockTags.map(tagKey));
    const childOnly = (Array.isArray(entry.tags) ? entry.tags : []).filter((t) => !initialKeys.has(tagKey(t)));
    const staged = initialBlockTags.slice();

    const box2 = el("div", "pxd-atlas__tag-editor", root);
    box2.setAttribute("role", "dialog");
    box2.setAttribute("aria-label", "Edit board tags");
    el("div", "pxd-atlas__tag-editor-head", box2, `Tags · ${displayName(entry).text}`);
    const pillsEl = el("div", "pxd-atlas__tag-pills", box2);
    const row = el("div", "pxd-atlas__pop-row", box2);
    const input = el("input", "pxd-atlas__pop-input", row);
    input.type = "text";
    input.setAttribute("aria-label", "Add tag");
    input.setAttribute("placeholder", "Add #tag…");
    input.placeholder = "Add #tag…";
    input.setAttribute("spellcheck", "false");
    const addBtn = el("button", "pxd-atlas__btn pxd-atlas__tag-add", row, "Add");
    addBtn.type = "button";
    const suggestEl = el("div", "pxd-atlas__tag-suggest", box2);
    const actionsRow = el("div", "pxd-atlas__tag-editor-actions", box2);
    const cancelBtn = el("button", "pxd-atlas__btn pxd-atlas__quiet pxd-atlas__tag-cancel", actionsRow, "Cancel");
    cancelBtn.type = "button";
    const saveBtn = el("button", "pxd-atlas__btn pxd-atlas__pop-ok pxd-atlas__tag-save", actionsRow, "Save");
    saveBtn.type = "button";

    const render = () => {
      pillsEl.replaceChildren();
      for (const tag of staged) {
        const pill = el("span", "pxd-atlas__tag-pill", pillsEl);
        el("span", "pxd-atlas__tag-pill-text", pill, tag);
        const rm = el("button", "pxd-atlas__tag-pill-x", pill, "\u00d7");
        rm.type = "button";
        rm.dataset.removeTag = tag;
        rm.setAttribute("data-remove-tag", tag);
        rm.setAttribute("aria-label", `Remove ${tag}`);
      }
      for (const attr of childOnly) {
        const pill = el("span", "pxd-atlas__tag-pill pxd-atlas__tag-pill--attr", pillsEl, attr);
        pill.setAttribute("title", "Attribute from child block");
      }
      if (!staged.length && !childOnly.length) {
        el("span", "pxd-atlas__empty-line", pillsEl, "No tags yet");
      }
      suggestEl.replaceChildren();
      const stagedKeys = new Set(staged.map(tagKey));
      const suggestions = collectAtlasTags(entries())
        .filter((it) => !it.isAttr && !stagedKeys.has(it.key))
        .slice(0, 6);
      for (const s of suggestions) {
        const sb = el("button", "pxd-atlas__tag-suggest-btn", suggestEl, `+ ${s.label}`);
        sb.type = "button";
        sb.dataset.suggestTag = s.label;
        sb.setAttribute("data-suggest-tag", s.label);
      }
      suggestEl.style.display = suggestions.length ? "" : "none";
    };
    const stageAdd = (raw) => {
      const label = displayTag(raw);
      if (!label) return false;
      const k = tagKey(label);
      if (!staged.some((t) => tagKey(t) === k)) {
        staged.push(label);
        render();
      }
      input.value = "";
      return true;
    };
    const stageRemove = (tag) => {
      const k = tagKey(tag);
      const i = staged.findIndex((t) => tagKey(t) === k);
      if (i >= 0) {
        staged.splice(i, 1);
        render();
      }
    };
    const save = async () => {
      if (!tagEditPop || tagEditPop.busy) return;
      if (cleanTagName(input.value)) stageAdd(input.value);
      const stagedKeys = new Set(staged.map(tagKey));
      const remove = initialBlockTags.filter((t) => !stagedKeys.has(tagKey(t)));
      const add = staged.filter((t) => !initialKeys.has(tagKey(t)));
      const mine = tagEditPop;
      mine.busy = true;
      closePopover();
      if (!add.length && !remove.length) {
        try { if (open) root.focus?.({ preventScroll: true }); } catch { /* focus */ }
        return;
      }
      let res;
      try { res = await editTagsFn(uid, { add, remove }); } catch { res = { ok: false, label: "Could not update tags" }; }
      if (destroyed) return;
      if (res?.ok) {
        layoutGen += 1;
        if (open) {
          relayout(false);
          invalidate();
        }
      } else if (open) {
        api.toast({ message: res?.label || "Could not update tags" });
      }
      try { if (open) root.focus?.({ preventScroll: true }); } catch { /* focus */ }
    };

    render();
    let left = Math.max(12, Math.round((size.w - 310) / 2));
    let top = TOOLBAR_SPACE + 12;
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      left = Math.max(8, Math.min(Math.round(p.x), size.w - 320));
      top = Math.max(TOOLBAR_SPACE, Math.min(Math.round(p.y), size.h - 210));
    } else {
      const tr = api.tileScreenRect(uid);
      if (tr) {
        left = Math.max(8, Math.min(Math.round(tr.x), size.w - 320));
        top = Math.max(TOOLBAR_SPACE, Math.min(Math.round(tr.y + tr.h + 6), size.h - 210));
      }
    }
    box2.style.transform = `translate(${left}px, ${top}px)`;
    tagEditPop = { el: box2, uid, input, busy: false, stageAdd, stageRemove, save };
    try { input.focus({ preventScroll: true }); } catch { input.focus?.(); }
    return true;
  }

  // Gap #4: whole-graph Active (30d / 90d) controls bar and on-demand loader (never called on initial Atlas open).
  function renderActiveBar() {
    if (!activeOpen || level != null) {
      if (activeBarEl) activeBarEl.style.display = "none";
      return;
    }
    if (!activeBarEl) {
      activeBarEl = el("div", "pxd-atlas__active-bar", root);
      activeBarEl.setAttribute("role", "region");
      activeBarEl.setAttribute("aria-label", "Active pages controls");
    }
    activeBarEl.style.display = "";
    activeBarEl.replaceChildren();
    el("span", "pxd-atlas__active-label", activeBarEl, "Active:");
    const seg = el("div", "pxd-atlas__active-seg", activeBarEl);
    for (const d of [30, 90]) {
      const b = el("button", `pxd-atlas__active-seg-btn${activeDays === d ? " pxd-atlas__active-seg-btn--on" : ""}`, seg, `${d}d`);
      b.type = "button";
      b.dataset.activeDays = String(d);
      b.setAttribute("data-active-days", String(d));
      b.setAttribute("aria-pressed", activeDays === d ? "true" : "false");
    }
    const dailyBtn = el("button", `pxd-atlas__active-daily${activeIncludeDaily ? " pxd-atlas__active-daily--on" : ""}`, activeBarEl, "Include daily notes");
    dailyBtn.type = "button";
    dailyBtn.dataset.activeDaily = "1";
    dailyBtn.setAttribute("data-active-daily", "1");
    dailyBtn.setAttribute("aria-pressed", activeIncludeDaily ? "true" : "false");
    const n = Array.isArray(activePages) ? activePages.length : 0;
    el("span", "pxd-atlas__active-meta", activeBarEl, n ? `${n} active ${n === 1 ? "page" : "pages"}` : `No active pages in last ${activeDays}d`);
    const closeActive = el("button", "pxd-atlas__active-close", activeBarEl, "\u00d7");
    closeActive.type = "button";
    closeActive.dataset.activeClose = "1";
    closeActive.setAttribute("data-active-close", "1");
    closeActive.setAttribute("aria-label", "Hide Active view");
    closeActive.setAttribute("title", "Hide Active view");
  }

  function closeActiveRegion() {
    if (!activeOpen && !activeBarEl) return;
    activeSeq += 1;
    activeOpen = false;
    activePages = null;
    activeMatches = null;
    if (activeBarEl) {
      try { activeBarEl.remove(); } catch { /* gone */ }
      activeBarEl = null;
    }
    layoutDirty = true;
    layoutGen += 1;
    if (live()) {
      relayout(false);
      invalidate();
    }
  }

  function loadActivePages({ jump = false } = {}) {
    if (typeof queryActiveFn !== "function" || destroyed || !open) return;
    const seq = ++activeSeq;
    activeOpen = true;
    const apply = (rows) => {
      if (seq !== activeSeq || destroyed || !open || !activeOpen) return;
      activePages = Array.isArray(rows) ? rows : [];
      activeVer += 1;
      layoutDirty = true;
      layoutGen += 1;
      relayout(false);
      renderActiveBar();
      const region = layout?.byId?.get("region:active");
      if (jump && region) {
        fitted = false;
        const rect = { ...region.rect, h: Math.min(region.rect.h, region.rect.w * Math.max(0.2, (size.h - TOOLBAR_SPACE) / Math.max(1, size.w))) };
        setCam(fitRect(rect, 1), { animate: true });
      }
      invalidate();
    };
    let result;
    try { result = queryActiveFn({ days: activeDays, includeDaily: activeIncludeDaily }); } catch { result = []; }
    if (result && typeof result.then === "function") {
      result.then(apply, () => apply([]));
    } else {
      apply(result);
    }
  }
  // ---------------------------------------------------------------- `+ N more` unfolds the tile (R7 A1-b)
  // The tile grows in place into every board inside it (src/view/atlas-unfold.js). Built from the index in memory (no
  // Roam read). Chips open, rename and take the tile menu like tiles; Esc, Show less, a press outside, a pan or a zoom
  // fold it back.
  const unfoldOpen = () => Boolean(unfold?.isOpen?.());
  function foldUnfold({ animate = true } = {}) {
    const u = unfold;
    if (!u) return false;
    unfold = null;
    unfoldCam = null;
    unfoldNodeId = null;
    try { doc.removeEventListener("pointerdown", unfoldOutside, true); } catch { /* gone */ }
    const was = u.isOpen();
    u.fold({ animate: animate && motionOn() });
    invalidate();
    return was;
  }
  // A press outside the unfolded tile (and outside the menu or a dialog over it) folds it; on the map that press does
  // nothing else.
  function unfoldOutside(ev) {
    if (!unfoldOpen()) return;
    const t = ev.target;
    if (unfold.el.contains(t) || (menu && menu.contains(t))) return;
    if (t?.closest?.(FLOAT_SELECTOR) && !root.contains(t)) return;
    foldUnfold();
    if (t === canvas) {
      ev.stopPropagation?.();
      ev.preventDefault?.();
    }
  }
  // The unfold's chips and head for a tile, from the index (no Roam read); null when it holds no boards.
  function unfoldModel(n) {
    const list = nestedTree(entries(), n.uid);
    if (!list.length) return null;
    const items = list.map(({ uid, depth }) => {
      const e = entryOf(uid);
      const nm = nameOf(uid);
      const cards = Number(e?.cards);
      return {
        uid,
        depth,
        parent: e?.parent ?? n.uid,
        name: nm.text,
        dim: Boolean(nm.dim),
        color: boardMark(e).color || null,
        cards: e?.cards == null || !Number.isFinite(cards) ? null : cards,
        sub: Number(e?.boards) || 0,
      };
    });
    const direct = items.filter((it) => it.depth === 1).length;
    const owner = nameOf(n.uid);
    const e = entryOf(n.uid);
    const foot = [];
    if (Number.isFinite(e?.cards) && e.cards > 0) foot.push(`${e.cards} ${e.cards === 1 ? "card" : "cards"}`);
    foot.push(items.length > direct ? `${direct} ${direct === 1 ? "board" : "boards"} (${items.length} total)` : `${direct} ${direct === 1 ? "board" : "boards"}`);
    return { items, owner: { uid: n.uid, name: owner.text, dim: Boolean(owner.dim), count: direct, foot: foot.join(" \u00b7 ") } };
  }
  // R8 M1-a/M1-b: the boards the open unfold lists (all of them, up to what it can render), and their counts and the
  // owner's line in place as the index reads them. A chip shows its count once it is read; every chip is asked for.
  function unfoldUids() {
    const owner = unfoldNodeId && layout ? layout.byId?.get(unfoldNodeId) : null;
    return owner?.uid ? nestedTree(entries(), owner.uid).slice(0, UNFOLD_MAX).map((x) => x.uid) : [];
  }
  function syncUnfoldCounts() {
    const owner = unfoldNodeId && unfoldLevel === level && layout ? layout.byId?.get(unfoldNodeId) : null;
    const model = owner ? unfoldModel(owner) : null;
    if (model) unfold?.setCounts?.(model.items, model.owner);
  }
  function openUnfold(n) {
    closeMenu();
    closePopover();
    foldUnfold({ animate: false });
    const model = unfoldModel(n);
    if (!model) return;
    const { items } = model;
    const r = rectOf(n);
    const tile = { x: r.x * cam.zoom + cam.tx, y: r.y * cam.zoom + cam.ty, w: r.w * cam.zoom, h: r.h * cam.zoom };
    let me = null;
    me = createUnfold({
      doc,
      root,
      before: toastEl,
      tile,
      view: { w: size.w, h: size.h },
      top: TOOLBAR_SPACE,
      owner: model.owner,
      items,
      filterMin: NEST_FILTER_MIN,
      motion: motionOn(),
      later: (fn, ms) => { const id = later(fn, ms); return () => cancel(id); },
      onOpen: (uid) => { foldUnfold({ animate: false }); openTile(uid); },
      onMenu: (uid, pt) => openMenu({ uid }, local({ clientX: pt.x, clientY: pt.y })),
      onRename: typeof onRename === "function" ? async (uid, title) => {
        let ok = false;
        try { ok = await onRename(uid, title); } catch { ok = false; }
        if (ok && !destroyed) { layoutGen += 1; invalidate(); }
        return ok;
      } : null,
      onFolded: () => {
        if (unfold === me) {
          unfold = null;
          unfoldCam = null;
          unfoldNodeId = null;
          try { doc.removeEventListener("pointerdown", unfoldOutside, true); } catch { /* gone */ }
        }
        if (!destroyed && open && !unfoldQuiet) {
          if (layout?.byId?.has(n.id)) focusId = n.id;
          try { if (!root.contains(doc.activeElement) || doc.activeElement === doc.body) root.focus?.({ preventScroll: true }); } catch { /* focus */ }
          invalidate();
        }
      },
    });
    unfold = me;
    unfoldCam = { ...cam };
    unfoldNodeId = n.id;
    unfoldLevel = level;
    doc.addEventListener("pointerdown", unfoldOutside, true);
    requestMinis();
  }
  function openPopover() {
    if (level == null || typeof onNewPage !== "function" || !open || !canNestUnder(level)) return;
    closeMenu();
    closePopover();
    const prefix = `${level}/`;
    const box2 = el("div", "pxd-atlas__pop", root);
    box2.setAttribute("role", "dialog");
    box2.setAttribute("aria-label", "New sub-page");
    const row = el("div", "pxd-atlas__pop-row", box2);
    // The box is right to left so a long prefix loses its start, not its end (`…ong name/Alpha/`); the text inside
    // reads left to right. No layout read.
    const pre = el("span", "pxd-atlas__pop-prefix", row);
    el("span", "pxd-atlas__pop-prefix-text", pre, prefix);
    pre.setAttribute("title", prefix);
    const input = el("input", "pxd-atlas__pop-input", row);
    input.type = "text";
    input.setAttribute("aria-label", `Sub-page name under ${level}`);
    input.setAttribute("spellcheck", "false");
    const ok = el("button", "pxd-atlas__btn pxd-atlas__pop-ok", row, "Create");
    ok.type = "button";
    const err = el("div", "pxd-atlas__pop-error", box2, "");
    err.setAttribute("role", "alert");
    err.style.display = "none";
    pop = { el: box2, input, ok, err, prefix, level, busy: false };
    // Under the New sub-page button: its box is read once here (the only layout read, in a few DOM nodes).
    let left = 12;
    let top = TOOLBAR_SPACE;
    try {
      const b = (subBtn.style.display !== "none" ? subBtn : crumbsEl).getBoundingClientRect?.();
      if (b && (b.width || b.height)) {
        left = Math.max(8, Math.min(b.left - box.left, size.w - 340));
        top = b.bottom - box.top + 6;
      }
    } catch { /* layout */ }
    box2.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    try { input.focus({ preventScroll: true }); } catch { input.focus?.(); }
  }
  function popoverInput() {
    if (!pop) return;
    const check = checkSubPageName(pop.input.value);
    const full = `${pop.prefix}${check.name}`;
    const label = check.ok && hasName(full) === true ? "Open" : "Create";
    if (pop.ok.textContent !== label) pop.ok.textContent = label;
    if (pop.err.style.display !== "none") {
      pop.err.style.display = "none";
      pop.err.textContent = "";
    }
  }
  async function submitPopover() {
    if (!pop || pop.busy) return;
    const check = checkSubPageName(pop.input.value);
    if (!check.ok) {
      pop.err.textContent = check.error;
      pop.err.style.display = "";
      return;
    }
    const mine = pop;
    const full = `${mine.prefix}${check.name}`;
    const existed = hasName(full) === true;
    mine.busy = true;
    let res;
    try { res = await onNewPage(full); } catch (error) { res = { ok: false, reason: String(error?.message || "") }; }
    mine.busy = false;
    if (destroyed || pop !== mine) return;
    if (res?.ok) {
      closePopover();
      // A page that was already there: Open enters it. R6 N1-c: a new sub-page appears selected in this level instead.
      if (existed) {
        requestLevel(res.title || full);
        return;
      }
      layoutGen += 1;
      selectPlace(res.title || full);
      return;
    }
    api.toast({ message: res?.reason || "Could not make the page" });
  }

  // ---------------------------------------------------------------- level transitions (section 5)
  // The camera kept for a level is never a transitional one: a camera animation in flight is saved at its end.
  function saveLevelState() {
    levelStates.set(levelKey(level), { cam: { ...(camAnim ? camAnim.to : cam) }, fitted, focusId, camSet, coldCam: coldCam ? { ...coldCam } : null });
  }
  // Put back what saveLevelState() kept for the level shown (the enter ease was dropped): the camera to ease to.
  function restoreLevelState() {
    const st = levelStates.get(levelKey(level));
    if (!st) return { ...cam };
    camSet = Boolean(st.camSet);
    coldCam = st.coldCam ? { ...st.coldCam } : null;
    fitted = Boolean(st.fitted);
    return fitted ? fitAll() : { ...st.cam };
  }
  // A press, a wheel or a focus for the level being entered lands inside the enter ease: arrive now, so the event is
  // handled against the new level's layout.
  function finishEntry() {
    if (!entering) return false;
    const next = entering.level;
    levelSeq += 1;
    arrive(next, level, { up: false });
    invalidate();
    return true;
  }
  // The card in the parent's layout that stands for the level just left: its stack, chip or page container, else
  // the first card below it (when that level was skipped at the root).
  function cardFor(title) {
    if (!layout || !title) return null;
    const direct = layout.byId.get(`stack:${title}`) || layout.byId.get(`chip:${title}`);
    if (direct) return direct;
    const deeper = `${title}/`;
    for (const n of layout.nodes) {
      const ft = n.fullTitle;
      if (!ft || (n.type !== "stack" && n.type !== "chip" && n.role !== "page")) continue;
      if (ft === title) return n;
    }
    for (const n of layout.nodes) {
      const ft = n.fullTitle;
      if (!ft || (n.type !== "stack" && n.type !== "chip" && n.role !== "page")) continue;
      if (ft.startsWith(deeper)) return n;
    }
    return null;
  }
  const cardCamera = (rect) => fitCamera(rect, size, { margin: 0, top: TOOLBAR_SPACE, maxZoom: MAX_ZOOM });
  // Show `next`: its layout and its camera (restored, or fitted the first time). `up` eases out from the card of
  // the level just left.
  function arrive(next, prev, { up = false } = {}) {
    cancelGesture();
    // The tip named something in the level being left; the pointer has not moved, so no hover would clear it.
    if (hoverText) {
      hoverText = "";
      tip.style.display = "none";
    }
    entering = null;
    pendingFocus = null;
    level = next;
    enteredExists = level == null ? null : hasName(level);
    camAnim?.resolve?.();
    camAnim = null;
    slide = null;
    const st = levelStates.get(levelKey(next));
    camSet = Boolean(st?.camSet);
    coldCam = st?.coldCam ? { ...st.coldCam } : null;
    fitted = Boolean(st?.fitted);
    focusId = st?.focusId ?? null;
    layout = null;
    relayout(false);
    if (focusId && !layout.byId.has(focusId)) focusId = null;
    if (st) {
      cam = { ...st.cam };
      if (fitted) cam = fitAll();
    } else if (!chooseFirstCamera()) {
      cam = firstCamera().cam;
      coldCam = { ...cam };
    }
    markId = null;
    if (queryWords.length) applySearch({ move: true });
    else if (up && motionOn()) {
      const card = cardFor(prev);
      if (card) {
        const to = { ...cam };
        cam = cardCamera(card.rect);
        setCam(to, { animate: true, ms: ENTER_MS });
      }
    }
    updateToolbar();
    updateEmpty();
    if (level == null) later(updateGoto, 0);
    if (pendingPopover != null && pendingPopover === level) {
      pendingPopover = null;
      openPopover();
    }
    settleSoon();
  }
  // Open at another level: entering eases into the clicked card first; going up eases out on arrival.
  function switchLevel(next, { fromId = null } = {}) {
    cancelGesture();
    const prev = level;
    pendingFocus = null;
    const was = entering;
    levelSeq += 1;
    // Inside the enter ease: the arrival is dropped. `level`'s state was saved when the ease began and `cam` is a
    // transitional camera, so nothing is saved. Backing out to `level` eases from the camera on screen to the saved
    // one, with the card that was being entered focused.
    if (was) {
      entering = null;
      if (next === level) {
        const to = restoreLevelState();
        if (was.fromId && layout?.byId?.has(was.fromId)) focusId = was.fromId;
        updateToolbar();
        setCam(to, { animate: true, ms: ENTER_MS });
        return;
      }
    } else saveLevelState();
    const up = prev != null && (next == null || prev.startsWith(`${next}/`));
    const from = !up && fromId ? layout?.byId?.get(fromId) : null;
    if (from && motionOn()) {
      const seq = levelSeq;
      entering = { level: next, seq, fromId };
      setCam(cardCamera(from.rect), { animate: true, ms: ENTER_MS }).then(() => {
        if (seq !== levelSeq || !open || destroyed) return;
        arrive(next, prev, { up: false });
        draw();
      });
      return;
    }
    entering = null;
    arrive(next, prev, { up });
  }

  // ---------------------------------------------------------------- tip, chip peek, cursor
  const PEEK_W = 212;
  const PEEK_CANVAS_W = 196;
  const PEEK_CANVAS_H = 116;
  const PEEK_DELAY_MS = 140;

  const isDrawnOnMap = (uid) => Boolean(uid && lastFrame.visible?.some((n) => n.type === "tile" && n.uid === uid));

  const ensurePeek = () => {
    if (peekEl) return peekEl;
    peekEl = el("div", "pxd-atlas__peek", root);
    peekEl.setAttribute("role", "tooltip");
    peekEl.style.display = "none";
    const head = el("div", "pxd-atlas__peek-head", peekEl);
    peekTitleEl = el("div", "pxd-atlas__peek-title", head);
    peekMetaEl = el("div", "pxd-atlas__peek-meta", head);
    const frame = el("div", "pxd-atlas__peek-frame", peekEl);
    peekCanvas = el("canvas", "pxd-atlas__peek-canvas", frame);
    peekCanvas.setAttribute("aria-hidden", "true");
    peekEmptyEl = el("div", "pxd-atlas__peek-empty", frame);
    peekKidsEl = el("div", "pxd-atlas__peek-kids", peekEl);
    return peekEl;
  };
  const hidePeek = ({ destroy = false } = {}) => {
    cancel(peekTimer);
    peekTimer = null;
    peekUid = null;
    peekPoint = null;
    if (!peekEl) return;
    if (destroy) {
      try { peekEl.remove(); } catch { /* gone */ }
      peekEl = null;
      peekCanvas = null;
      peekTitleEl = null;
      peekMetaEl = null;
      peekEmptyEl = null;
      peekKidsEl = null;
    } else {
      peekEl.style.display = "none";
    }
  };
  const renderPeek = (uid, p) => {
    if (!open || !uid) return;
    const entry = entryOf(uid);
    if (!entry) { hidePeek(); return; }
    const boxEl = ensurePeek();
    peekUid = uid;
    peekPoint = p;
    const name = displayName(entry);
    peekTitleEl.textContent = name.text;
    peekTitleEl.classList.toggle("pxd-atlas__peek-title--dim", Boolean(name.dim));
    const meta = countsLine(entry);
    peekMetaEl.textContent = meta || (entry.kind === "native" ? "Native diagram" : "Board");
    const mini = entry.mini;
    let pCtx = null;
    try { pCtx = peekCanvas.getContext?.("2d") || null; } catch { pCtx = null; }
    if (mini && !mini.empty && mini.rects?.length && pCtx) {
      const scale = Math.min(2, dpr);
      const cw = Math.round(PEEK_CANVAS_W * scale);
      const ch = Math.round(PEEK_CANVAS_H * scale);
      if (peekCanvas.width !== cw) peekCanvas.width = cw;
      if (peekCanvas.height !== ch) peekCanvas.height = ch;
      peekCanvas.style.width = `${PEEK_CANVAS_W}px`;
      peekCanvas.style.height = `${PEEK_CANVAS_H}px`;
      pCtx.setTransform?.(scale, 0, 0, scale, 0, 0);
      pCtx.clearRect?.(0, 0, PEEK_CANVAS_W, PEEK_CANVAS_H);
      drawBoardPreview(pCtx, mini, { x: 4, y: 4, w: PEEK_CANVAS_W - 8, h: PEEK_CANVAS_H - 8 }, theme || previewTheme(doc, root), { titles: true, edges: true });
      peekCanvas.style.display = "";
      peekEmptyEl.style.display = "none";
    } else {
      peekCanvas.style.display = "none";
      peekEmptyEl.style.display = "";
      peekEmptyEl.textContent = mini?.empty ? "Empty board" : "Preview loading…";
      if (!mini && typeof index?.ensureMinis === "function") {
        try { index.ensureMinis([uid]); } catch { /* index */ }
      }
    }
    const kids = entries().filter((e) => e.parent === uid);
    if (kids.length) {
      const names = kids.slice(0, 3).map((k) => displayName(k).text);
      const extra = kids.length > 3 ? ` +${kids.length - 3}` : "";
      peekKidsEl.textContent = `Inside: ${names.join(", ")}${extra}`;
      peekKidsEl.style.display = "";
    } else {
      peekKidsEl.textContent = "";
      peekKidsEl.style.display = "none";
    }
    const px = p.x + 14 + PEEK_W <= size.w - 8 ? p.x + 14 : Math.max(8, p.x - PEEK_W - 12);
    const py = Math.max(TOOLBAR_SPACE, Math.min(p.y + 12, size.h - 196));
    boxEl.style.transform = `translate(${Math.round(px)}px, ${Math.round(py)}px)`;
    boxEl.style.display = "";
  };
  const schedulePeek = (uid, p) => {
    peekPoint = p;
    if (peekUid === uid && peekEl && peekEl.style.display !== "none") {
      const px = p.x + 14 + PEEK_W <= size.w - 8 ? p.x + 14 : Math.max(8, p.x - PEEK_W - 12);
      const py = Math.max(TOOLBAR_SPACE, Math.min(p.y + 12, size.h - 196));
      peekEl.style.transform = `translate(${Math.round(px)}px, ${Math.round(py)}px)`;
      return;
    }
    cancel(peekTimer);
    peekTimer = null;
    if (peekEl && peekEl.style.display !== "none") {
      renderPeek(uid, p);
      return;
    }
    peekTimer = later(() => {
      peekTimer = null;
      if (hoverChipUid === uid && open) renderPeek(uid, peekPoint || p);
    }, PEEK_DELAY_MS);
  };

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
  // R6 N1-b: a chip's zone counts only where the chip is drawn: in the silhouette (far out) and under 4 px a press
  // there is a press on the tile. `hitAt` is the one hit test the pointer paths use.
  const honest = (hit) => {
    if (!hit || hit.part !== "chip" || hit.node?.type !== "tile") return hit;
    const r = hit.chip?.rect;
    const z = cam.zoom;
    if (r && r.w * z >= 4 && r.h * z >= 4 && nestChipsDrawn(hit.node, z)) return hit;
    return { ...hit, part: "body", chip: null };
  };
  const hitAt = (w, opts) => (layout ? honest(hitTest(layout, w.x, w.y, opts)) : null);
  // The part a press is on, drawn pressed until the press turns into a drag or a pan, or ends.
  function pressOf() {
    const g = gesture;
    if (!g || g.kind !== "press") return null;
    const n = g.hit?.node;
    if (!n || n.type === "container") return null;
    const c = n.type === "tile" && g.hit.part === "chip" && g.hit.chip ? (g.hit.chip.more ? MORE_CHIP : g.hit.chip.uid || null) : null;
    return { id: n.id, chip: c };
  }
  let hoverBoardUid = null;
  const noteHoverBoard = (uid) => {
    if (uid === hoverBoardUid) return;
    hoverBoardUid = uid;
    try { onHoverBoard?.(uid); } catch { /* warming is optional */ }
  };
  const activeActionAt = (n, p) => {
    if (!n || n.role !== "active" || !p) return null;
    const r = rectOf(n);
    const sr = { x: r.x * cam.zoom + cam.tx, y: r.y * cam.zoom + cam.ty, w: r.w * cam.zoom, h: r.h * cam.zoom };
    const acts = activeTileActions(n, sr, { compassAvailable: isCompassAvailable() });
    for (const act of acts) {
      const ar = act.rect;
      if (p.x >= ar.x && p.x <= ar.x + ar.w && p.y >= ar.y && p.y <= ar.y + ar.h) return act.id;
    }
    return null;
  };
  const hover = (p) => {
    const w = world(p);
    const hit = hitAt(w);
    const id = hit?.node?.id ?? null;
    noteHoverBoard(hit?.node?.type === "tile" && hit.node.uid && hit.node.role !== "drawing" && hit.node.role !== "active" ? hit.node.uid : null);
    const part = hit?.part ?? null;
    const chip = part === "chip" && hit.chip ? hit.chip : null;
    const nextChipUid = chip ? (chip.more ? MORE_CHIP : chip.uid ?? null) : null;
    const nextHighlight = nextChipUid && nextChipUid !== MORE_CHIP && isDrawnOnMap(nextChipUid) ? nextChipUid : null;
    const nextActiveAct = hit?.node?.role === "active" ? activeActionAt(hit.node, p) : null;
    if (id !== hoverId || part !== hoverPart || nextChipUid !== hoverChipUid || nextHighlight !== highlightUid || nextActiveAct !== hoverActiveAct) {
      hoverId = id;
      hoverPart = part;
      hoverChipUid = nextChipUid;
      highlightUid = nextHighlight;
      hoverActiveAct = nextActiveAct;
      invalidate();
    }
    const n = hit?.node;
    const leaf = n && (n.type === "stack" || n.type === "chip");
    const clickable = n && (n.type === "tile" || leaf || part === "header");
    setCursor(clickable ? "pointer" : "grab");
    if (nextChipUid === MORE_CHIP) {
      hidePeek();
      hideTipNow();
      return;
    }
    if (nextChipUid) {
      if (nextHighlight) {
        hidePeek();
        showTip(lastFrame.clipped.get(`chip:${nextChipUid}`) || "", p);
      } else {
        hideTipNow();
        schedulePeek(nextChipUid, p);
      }
      return;
    }
    hidePeek();
    // A container whose name was left out at this zoom is named by the tip anywhere over it; a stack or chip whose
    // name was clipped (or is shorter than its title) anywhere over it.
    const named = n && (leaf || (n.type === "tile" ? part === "caption" || part === "header" || TILE_W * cam.zoom < LOD_FEW_PX : part === "header" || lastFrame.omitted?.has(n.id)));
    const clipped = named ? lastFrame.clipped.get(n.id) : "";
    const small = n?.type === "tile" && TILE_W * cam.zoom < LOD_FEW_PX && !clipped ? captionOf(n) : "";
    showTip(clipped || small, p);
  };
  const captionOf = (n) => {
    if (n.role === "drawing") return n.label ? `${n.title} · ${n.label}` : n.title || "";
    if (n.role === "active") return n.meta ? `${n.pageTitle || n.title}\n${n.meta}` : (n.pageTitle || n.title || "");
    const e = entryOf(n.uid);
    const name = nameOf(n.uid).text;
    const head = e?.day ? `${e.day} · ${name}` : name;
    return e?.tags?.length ? `${head}\n${e.tags.join(" ")}` : head;
  };

  // ---------------------------------------------------------------- drag and drop
  const homeOf = (n, isChip = false) => {
    if (isChip) return n?.parentId ?? null;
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
    // Still over the tile or chip the drag started on: a wobble during a click, never a move (out, or to its own page).
    const own = g.dragRect || g.node?.rect;
    if (own && w.x >= own.x && w.x <= own.x + own.w && w.y >= own.y && w.y <= own.y + own.h) return null;
    const hit = hitAt(w, { skip: g.skipId || g.nodeId });
    const n = hit?.node;
    if (!n) return null;
    if (n.type === "tile") {
      if (hit.part === "chip" && hit.chip?.uid) {
        if (hit.chip.uid === g.uid) return null;
        return { node: n, target: { type: "board", uid: hit.chip.uid }, targetRect: hit.chip.rect };
      }
      if (n.recent || n.uid === g.uid) return null;
      if (g.chipUid && n.uid === entryOf(g.uid)?.parent) return null;
      return { node: n, target: { type: "board", uid: n.uid } };
    }
    if (n.role === "board") {
      if (n.uid === g.uid) return null;
      if (n.id === g.homeId && entryOf(g.uid)?.parent) return { node: n, target: { type: "out" } };
      return { node: n, target: { type: "board", uid: n.uid } };
    }
    if (g.chipUid && n.id === g.homeId && entryOf(g.uid)?.parent) return { node: n, target: { type: "out" } };
    if (n.role === "page" && n.uid) return { node: n, target: { type: "page", uid: n.uid } };
    if (n.type === "stack" || (n.type === "chip" && n.role !== "more")) return { node: n, target: { type: "page", title: n.fullTitle } };
    return null;
  };
  // A crumb that is a page or namespace is a drop target (section 8). Its box is read once when the drag starts.
  const crumbTarget = (p) => {
    const g = gesture;
    if (!g?.crumbs?.length) return null;
    const cx = p.x + box.left;
    const cy = p.y + box.top;
    for (const c of g.crumbs) {
      const r = c.rect;
      if (cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom) return { node: null, crumb: c.el, target: { type: "page", title: c.title } };
    }
    return null;
  };
  const readCrumbs = () => {
    const out = [];
    for (const node of crumbsEl.querySelectorAll(".pxd-atlas__crumb")) {
      if (!node.dataset?.drop) continue;
      let r = null;
      try { r = node.getBoundingClientRect?.(); } catch { r = null; }
      if (r && r.right > r.left && r.bottom > r.top) out.push({ el: node, title: node.dataset.drop, rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } });
    }
    return out;
  };
  let hintEl = null;
  function endDropHint() {
    if (!hintEl) return;
    hintEl.classList.remove("pxd-atlas__crumb--drop", "pxd-atlas__crumb--refuse");
    hintEl = null;
  }
  const keyOf = (t) => (t ? `${t.type}:${t.uid || ""}:${t.title || ""}` : "");
  // R6 N1-d: the dragged tile follows the pointer; its edges and centre snap to a neighbour's edges and centres within
  // 6 screen px, else to the 8 px grid; Alt turns snapping off. One pass over the level's nodes, no layout.
  function arrangeMove(g) {
    const w = world(g.p);
    const rw = g.node.rect.w;
    const rh = g.node.rect.h;
    let x = w.x - g.grabW.x;
    let y = w.y - g.grabW.y;
    const guides = [];
    if (!g.alt) {
      const tol = 6 / Math.max(0.05, cam.zoom);
      let bx = null;
      let by = null;
      let gx = null;
      let gy = null;
      const xs = [x, x + rw / 2, x + rw];
      const ys = [y, y + rh / 2, y + rh];
      for (const n of layout?.nodes || []) {
        if (n.id === g.nodeId || !arrangeKey(n)) continue;
        const r = n.rect;
        const cx = [r.x, r.x + r.w / 2, r.x + r.w];
        const cy = [r.y, r.y + r.h / 2, r.y + r.h];
        for (let i = 0; i < 3; i += 1) {
          for (let j = 0; j < 3; j += 1) {
            const dx = cx[j] - xs[i];
            if (Math.abs(dx) <= tol && (bx === null || Math.abs(dx) < Math.abs(bx))) { bx = dx; gx = cx[j]; }
            const dy = cy[j] - ys[i];
            if (Math.abs(dy) <= tol && (by === null || Math.abs(dy) < Math.abs(by))) { by = dy; gy = cy[j]; }
          }
        }
      }
      if (bx !== null) { x += bx; guides.push({ axis: "x", at: gx }); } else x = Math.round(x / 8) * 8;
      if (by !== null) { y += by; guides.push({ axis: "y", at: gy }); } else y = Math.round(y / 8) * 8;
    }
    g.pos = { x, y };
    g.guides = guides;
  }
  // The drop: the level becomes arranged (every tile keeps its exact place on the first drag), the dropped tile goes
  // to the nearest free spot (a short glide when it had to move), and the level's places are saved: one write.
  function arrangeDrop(g) {
    if (!layout || level == null) return;
    const positions = arrangedPositions(layout);
    const k = arrangeKey(g.node);
    if (!k) return;
    const rw = g.node.rect.w;
    const rh = g.node.rect.h;
    const others = [];
    for (const n of layout.nodes) if (n.id !== g.nodeId && arrangeKey(n)) others.push(n.rect);
    const spot = nearestFree(g.pos, rw, rh, others);
    positions[k] = { x: spot.x, y: spot.y };
    const dropped = { x: g.pos.x, y: g.pos.y, w: rw, h: rh };
    const first = !isArranged();
    savePositions(level, positions);
    relayout(false);
    const n = layout?.byId?.get(g.nodeId);
    if (n && motionOn() && (dropped.x !== n.rect.x || dropped.y !== n.rect.y)) slide = { from: new Map([[n.id, dropped]]), start: now() };
    focusId = n ? n.id : focusId;
    updateToolbar();
    invalidate();
    if (first) toastArranged();
  }
  function toastArranged() {
    api.toast({ message: "Arranged by hand. Tidy up lays it out again", ms: 4000 });
  }
  // Tidy up: back to the automatic layout, with an Undo that puts every tile back.
  function tidyUp() {
    if (!isArranged()) return;
    const lvl = level;
    const prev = { ...positionsFor(lvl) };
    savePositions(lvl, null);
    relayout(true);
    updateToolbar();
    invalidate();
    api.toast({
      message: "Tidied up",
      ms: 10000,
      action: { label: "Undo", run: () => {
        if (destroyed || level !== lvl) return;
        savePositions(lvl, prev);
        relayout(true);
        updateToolbar();
        invalidate();
      } },
    });
  }

  function updateDrag() {
    const g = gesture;
    if (!g || g.kind !== "drag") return;
    const r = g.arrange && g.node.type !== "tile" ? null : crumbTarget(g.p) || resolveTarget(g.p);
    const key = keyOf(r?.target);
    if (key !== g.targetKey) {
      g.targetKey = key;
      g.targetNode = r?.node || null;
      g.targetRect = r?.targetRect || null;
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
      endDropHint();
      if (r?.crumb) {
        hintEl = r.crumb;
        hintEl.classList.add(g.ok ? "pxd-atlas__crumb--drop" : "pxd-atlas__crumb--refuse");
      }
    }
    if (g.arrange) arrangeMove(g);
    const k = Math.max(0.5, Math.min(1, cam.zoom));
    const baseRect = g.chipUid ? { w: TILE_W, h: THUMB_H + 30 } : g.node.rect;
    const gw = baseRect.w * k;
    const gh = baseRect.h * k;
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
    const isChip = g.hit.part === "chip" && Boolean(g.hit.chip?.uid);
    const w = world(g.start);
    const r = isChip ? g.hit.chip.rect : n.rect;
    g.kind = "drag";
    g.nodeId = n.id;
    g.node = n;
    g.chipUid = isChip ? g.hit.chip.uid : null;
    g.skipId = isChip ? `chip:${g.hit.chip.uid}` : n.id;
    g.dragRect = r;
    g.uid = isChip ? g.hit.chip.uid : n.uid;
    g.homeId = homeOf(n, isChip);
    g.grab = { x: (w.x - r.x) / Math.max(1, r.w), y: (w.y - r.y) / Math.max(1, r.h) };
    g.targetKey = null;
    g.crumbs = level != null ? readCrumbs() : [];
    // R6 N1-d: in a page level a tile, a stack or an empty sub-page chip moves where it is dropped (over a drop
    // target it still moves the board, as before). A nested board's chip is always a move.
    g.arrange = level != null && !isChip && Boolean(arrangeKey(n)) && typeof arrangement?.set === "function";
    g.grabW = { x: w.x - r.x, y: w.y - r.y };
    g.pos = { x: r.x, y: r.y };
    g.guides = [];
    hideTipNow();
    hidePeek();
    setCursor("grabbing");
    closeMenu();
    closePopover();
  };
  const cancelDrag = () => {
    if (gesture?.kind !== "drag") return false;
    endDropHint();
    gesture = null;
    autopan = null;
    setCursor("grab");
    invalidate();
    return true;
  };
  // The way out of any gesture: a drag is cancelled, a press or a pan is dropped. Window blur, pointercancel, a
  // context menu, a level change and the start of a fade.
  const cancelGesture = () => {
    if (cancelDrag() || !gesture) return;
    gesture = null;
    invalidate();
    autopan = null;
    setCursor("grab");
  };
  const onWinBlur = (ev) => { if (!ev?.target || ev.target === win) cancelGesture(); };
  // R7 A1-c: one level up (the index says where); refusals read as the drag's do.
  const moveUp = (uid) => {
    let target = null;
    try { target = actions?.upTarget?.(uid) ?? null; } catch { target = null; }
    if (!target) return;
    const verdict = actions?.canDrop?.(uid, target);
    if (verdict && !verdict.ok) {
      if (verdict.label) api.toast({ message: verdict.label });
      return;
    }
    keepFocusUid = uid;
    void doMove(uid, target);
  };
  const doMove = async (uid, target) => {
    if (!actions?.move) return;
    let res;
    try { res = await actions.move(uid, target); } catch (error) { res = { ok: false, label: String(error?.message || "Move failed") }; }
    if (destroyed || !api.isOpen()) return;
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
    endDropHint();
    gesture = null;
    autopan = null;
    setCursor("grab");
    invalidate();
    if (g?.arrange && !g.target) {
      arrangeDrop(g);
      return;
    }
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
  // R8 M1-b: the element that had the keyboard when the menu opened (a chip, the map); it gets it back on close.
  let menuReturn = null;
  function closeMenu() {
    menuRuns = [];
    if (!menu) return false;
    const had = menu.contains(doc.activeElement) || doc.activeElement === doc.body || doc.activeElement == null;
    try { menu.remove(); } catch { /* gone */ }
    menu = null;
    const back = menuReturn;
    menuReturn = null;
    if (had && open && !destroyed) {
      const to = back && back.isConnected !== false && root.contains(back) ? back : root;
      try { to.focus?.({ preventScroll: true }); } catch { to.focus?.(); }
    }
    return true;
  }
  const menuItems = () => (menu ? [...menu.querySelectorAll(".pxd-atlas__menu-item")] : []);
  function menuStep(key) {
    const list = menuItems();
    if (!list.length) return;
    const at = list.indexOf(doc.activeElement);
    let i;
    if (key === "Home") i = 0;
    else if (key === "End") i = list.length - 1;
    else if (key === "ArrowDown") i = at < 0 ? 0 : (at + 1) % list.length;
    else i = at < 0 ? list.length - 1 : (at - 1 + list.length) % list.length;
    try { list[i].focus({ preventScroll: true }); } catch { list[i].focus?.(); }
  }
  const openMenu = (n, p) => {
    if (n?.role === "drawing") {
      const uid = n.uid;
      showMenu([["Open", () => openDrawing(uid, { sidebar: false })], ["Open in sidebar", () => openDrawing(uid, { sidebar: true })]], p);
      return;
    }
    if (n?.role === "active") {
      const items = [];
      if (n.hasBoard && n.primaryBoardUid) items.push(["Open board", () => openTile(n.primaryBoardUid)]);
      items.push(["New whiteboard on page", () => { void newHere(n.pageTitle); }]);
      if (isCompassAvailable()) items.push(["Open in Compass", () => openInCompass(n.pageUid)]);
      items.push(["Open page", () => openPageTitle(n.pageTitle, n, { sidebar: false })]);
      items.push(["Open in sidebar", () => openPageTitle(n.pageTitle, n, { sidebar: true })]);
      showMenu(items, p);
      return;
    }
    const runs = {
      open: () => openTile(n.uid),
      sidebar: () => onOpenSidebar(n.uid),
      goto: () => onGoTo(n.uid),
      out: () => doMove(n.uid, { type: "out" }),
      convert: () => onConvert(n.uid),
      copyref: () => onCopyRef(n.uid),
      rename: () => {
        if (unfoldOpen() && unfold.chips().includes(n.uid)) unfold.rename(n.uid);
        else beginRename(n.uid);
      },
      tags: () => openTagEditor(n.uid, p),
      up: () => moveUp(n.uid),
      delete: () => onDelete(n.uid),
    };
    const items = tileMenuItems(entryOf(n.uid), {
      canRename: typeof onRename === "function",
      canEditTags: typeof editTagsFn === "function",
      canDelete: typeof onDelete === "function",
      lookup: entryOf,
      nameOf: (x) => (x ? displayName(x).text : ""),
    });
    showMenu(items.map(([label, id, look]) => [label, runs[id], look]), p);
  };
  // Right-click on a stack, a chip or a page container header (section 5).
  const openPageMenu = (n, p) => {
    const title = n.fullTitle || n.title;
    const exists = n.type === "container" ? true : n.exists ?? hasName(title);
    const runs = {
      enter: () => requestLevel(title, { fromId: n.id }),
      page: () => openPageTitle(title, n, { sidebar: false }),
      pageSidebar: () => openPageTitle(title, n, { sidebar: true }),
      newHere: () => { void newHere(title); },
      subHere: () => {
        if (level === title) openPopover();
        else {
          pendingPopover = title;
          requestLevel(title, {});
        }
      },
    };
    const items = pageMenuItems({
      exists,
      canOpenPage: canOpenPageOf(title, n),
      canSidebar: typeof onOpenPageTitle === "function",
      canNewPage: typeof onNewPage === "function" && canNestUnder(title),
    });
    showMenu(items.map(([label, id]) => [label, runs[id]]), p);
  };
  const showMenu = (items, p) => {
    closeMenu();
    closePopover();
    hidePeek();
    // The hover tip sits under the menu (lower layer) and would show through it.
    hideTipNow();
    menu = el("div", "pxd-atlas__menu", root);
    menu.setAttribute("role", "menu");
    menuRuns = items.map(([, run]) => run);
    let seps = 0;
    items.forEach(([label, , look], i) => {
      if (look?.divider) {
        const sep = el("div", "pxd-atlas__menu-sep", menu);
        sep.setAttribute("role", "separator");
        seps += 1;
      }
      const cls = look?.danger ? "pxd-atlas__menu-item pxd-atlas__menu-item--danger" : look?.hint ? "pxd-atlas__menu-item pxd-atlas__menu-item--hint" : "pxd-atlas__menu-item";
      const b = el("button", cls, menu, look?.hint ? null : label);
      if (look?.hint) {
        el("span", "pxd-atlas__menu-label", b, label);
        el("span", "pxd-atlas__menu-hint", b, look.hint);
      }
      if (look?.title) b.title = look.title;
      b.type = "button";
      b.setAttribute("role", "menuitem");
      b.dataset.i = String(i);
    });
    const mh = items.length * 30 + seps * 9 + 10;
    const x = Math.max(4, Math.min(p.x, size.w - 210));
    const y = Math.max(4, Math.min(p.y, size.h - mh - 4));
    menu.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    // R8 M1-b: the menu takes the keyboard (pointer or keyboard open); closing it gives the keyboard back.
    const a = doc.activeElement;
    menuReturn = a && a !== doc.body && root.contains(a) ? a : null;
    const first = menu.querySelector(".pxd-atlas__menu-item");
    try { first?.focus?.({ preventScroll: true }); } catch { first?.focus?.(); }
  };

  // ---------------------------------------------------------------- input handlers
  const stop = (ev) => ev.stopPropagation?.();
  // From the moment a fade begins the board under the Atlas has the input: every handler stands down.
  const live = () => open && fadeTimer == null && !destroyed;
  const stopLive = (ev) => { if (live()) stop(ev); };
  const onPointerDown = (ev) => {
    if (!live()) return;
    stop(ev);
    finishEntry();
    if (ev.button !== 0) return;
    finishRename(true);
    if (menu) closeMenu();
    closePopover();
    const p = local(ev);
    const w = world(p);
    camAnim?.resolve?.();
    camAnim = null;
    gesture = { kind: "press", start: p, p, hit: hitAt(w), last: p };
    if (pressOf()) invalidate();
    if (doc.activeElement === search && !search.value) search.blur?.();
  };
  // Not on pointerdown: a cancelled pointerdown drops the mousedown that Blueprint closes its popovers on.
  const onCanvasMouseDown = (ev) => { if (live() && ev.button === 0) ev.preventDefault?.(); };
  const onPointerMove = (ev) => {
    if (!live()) return;
    const p = local(ev);
    const g = gesture;
    if (!g) {
      if (ev.target === canvas) hover(p);
      else noteHoverBoard(null);
      if (ev.target !== canvas && (hoverId || hoverText || hoverChipUid || highlightUid)) {
        hoverId = null;
        hoverPart = null;
        hoverChipUid = null;
        highlightUid = null;
        hideTipNow();
        hidePeek();
        invalidate();
      }
      return;
    }
    if (g.kind === "press") {
      const moved = Math.hypot(p.x - g.start.x, p.y - g.start.y);
      if (moved <= DRAG_PX) return;
      invalidate();
      const arrangeable = level != null && g.hit?.node && g.hit.node.type !== "container" && arrangeKey(g.hit.node) && typeof arrangement?.set === "function";
      if ((g.hit?.node?.type === "tile" && g.hit.node.role !== "drawing" && g.hit.node.role !== "active") || arrangeable) startDrag(g);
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
      g.alt = Boolean(ev.altKey);
      updateDrag();
      updateAutopan(p);
      invalidate();
    }
  };
  const onPointerUp = (ev) => {
    const g = gesture;
    if (!g || !live()) return;
    if (ev.button != null && ev.button !== 0) return;
    if (g.kind === "drag") {
      g.p = local(ev);
      updateDrag();
      drop();
      return;
    }
    gesture = null;
    invalidate();
    if (g.kind === "pan") {
      setCursor("grab");
      settleSoon();
      return;
    }
    click(g.hit, ev, g.start);
  };
  const click = (hit, ev, p) => {
    const n = hit?.node;
    if (!n) return;
    // The second click of a double-click that entered a level lands on the new layout: it does nothing.
    if (p && guarded(p)) return;
    if (n.type === "stack" || n.type === "chip") {
      pendingFocus = null;
      focusId = n.id;
      invalidate();
      pageGesture(n, ev, p);
      return;
    }
    if (n.type === "tile" && n.role === "drawing") {
      pendingFocus = null;
      focusId = n.id;
      invalidate();
      openDrawing(n.uid, { sidebar: Boolean(ev.metaKey || ev.ctrlKey || ev.shiftKey) });
      return;
    }
    if (n.type === "tile" && n.role === "active") {
      pendingFocus = null;
      focusId = n.id;
      invalidate();
      const act = activeActionAt(n, p);
      const sidebar = Boolean(ev.metaKey || ev.ctrlKey || ev.shiftKey);
      if (act === "compass") { openInCompass(n.pageUid); return; }
      if (act === "board" && n.primaryBoardUid) {
        if (sidebar) onOpenSidebar(n.primaryBoardUid);
        else openTile(n.primaryBoardUid);
        return;
      }
      if (act === "new-board") { void newHere(n.pageTitle); return; }
      if (sidebar) openPageTitle(n.pageTitle, n, { sidebar: true });
      else if (ev.altKey) openPageTitle(n.pageTitle, n, { sidebar: false });
      else if (n.hasBoard && n.primaryBoardUid) openTile(n.primaryBoardUid);
      else openPageTitle(n.pageTitle, n, { sidebar: false });
      return;
    }
    if (n.type === "tile") {
      pendingFocus = null;
      focusId = n.id;
      invalidate();
      // R6 N1-b, R7 A1-b: `+ N more` has no board of its own: the tile unfolds into every board inside this one.
      if (hit.part === "chip" && hit.chip?.more) {
        openUnfold(n);
        return;
      }
      const targetUid = hit.part === "chip" && hit.chip?.uid ? hit.chip.uid : n.uid;
      if (ev.altKey) onGoTo(targetUid);
      else if (ev.metaKey || ev.ctrlKey || ev.shiftKey) onOpenSidebar(targetUid);
      else openTile(targetUid);
      return;
    }
    if (hit.part !== "header") return;
    if (n.role === "page" && n.fullTitle) {
      pageGesture(n, ev, p);
      return;
    }
    fitted = false;
    setCam(fitRect(n.rect, 1.5), { animate: true });
  };
  const onDblClick = (ev) => {
    if (!live()) return;
    stop(ev);
    const p = local(ev);
    if (guarded(p)) return;
    const w = world(p);
    const hit = hitAt(w);
    if (hit && (hit.node.type !== "container" || hit.part === "header")) return;
    // A page container's body at the root enters its level.
    if (hit && hit.node.role === "page" && hit.node.fullTitle && level == null) {
      pageGesture(hit.node, { }, p);
      return;
    }
    fitted = true;
    setCam(fitAll(), { animate: true });
  };
  const onContextMenu = (ev) => {
    if (!live()) return;
    stop(ev);
    ev.preventDefault?.();
    cancelGesture();
    finishEntry();
    const p = local(ev);
    const w = world(p);
    const hit = hitAt(w);
    const n = hit?.node;
    if (n?.type === "tile") {
      pendingFocus = null;
      focusId = n.id;
      invalidate();
      openMenu(hit.part === "chip" && hit.chip?.uid ? { uid: hit.chip.uid } : n, p);
    } else if (n && (n.type === "stack" || (n.type === "chip" && n.role !== "more") || (n.role === "page" && n.fullTitle && hit.part === "header"))) {
      if (n.type !== "container") {
        pendingFocus = null;
        focusId = n.id;
      }
      invalidate();
      openPageMenu(n, p);
    } else if (level != null && (!n || n.type === "container")) {
      // R6 N1-c: empty space in a level: New diagram here (the tile lands at the point when the level is arranged).
      const at = { x: w.x, y: w.y };
      const lvl = level;
      const items = [["New diagram here", () => { void newHere(lvl, at); }]];
      if (typeof onNewPage === "function" && canNestUnder(lvl)) items.push(["New sub-page", () => openPopover()]);
      showMenu(items, p);
    } else {
      closeMenu();
      closePopover();
    }
  };
  const onWheel = (ev) => {
    if (!live()) return;
    stop(ev);
    ev.preventDefault?.();
    finishEntry();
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
    hidePeek();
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
    pendingFocus = null;
    let from = layout.byId.get(focusId);
    if (!from) {
      const view = { x: -cam.tx / cam.zoom, y: -cam.ty / cam.zoom, w: size.w / cam.zoom, h: size.h / cam.zoom };
      const item = (n) => n.type === "tile" || n.type === "stack" || n.type === "chip";
      from = visibleNodes(layout, view).find(item) || layout.nodes.find(item);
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
    if (!live()) return;
    const t = ev.target;
    // A Plexus floating surface over the Atlas (the finder, the board chooser, Ask AI), or a modal one anywhere (Convert
    // all), has every key while focus is in it.
    if (floatOwnsKeys(root, t, doc.activeElement)) return;
    // Q1-R 12: a key that confirms an IME composition (Enter, arrows, Esc) in the tile name field, the `+ N more` filter
    // or the New sub-page field belongs to the IME, as on the board.
    if (isComposingKey(ev) && ((ren && t === ren.input) || unfold?.el?.contains?.(t) || pop?.el?.contains?.(t) || tagEditPop?.el?.contains?.(t))) {
      ev.stopPropagation?.();
      return;
    }
    // HEP-16: inline tag editor popover keys stay inside it (Enter adds tag or saves, Esc cancels without writing).
    if (tagEditPop && tagEditPop.el.contains(t)) {
      ev.stopPropagation?.();
      if (ev.key === "Escape") {
        ev.preventDefault?.();
        closePopover();
        try { if (open) root.focus?.({ preventScroll: true }); } catch { /* focus */ }
      } else if (ev.key === "Enter" && t === tagEditPop.input) {
        ev.preventDefault?.();
        if ((ev.metaKey || ev.ctrlKey) || !String(tagEditPop.input.value || "").trim()) void tagEditPop.save();
        else tagEditPop.stageAdd(tagEditPop.input.value);
      }
      return;
    }
    if (tagFilterPop && tagFilterPop.el.contains(t) && ev.key === "Escape") {
      ev.preventDefault?.();
      ev.stopPropagation?.();
      closePopover();
      try { if (open) root.focus?.({ preventScroll: true }); } catch { /* focus */ }
      return;
    }
    // R6 N1-c: the tile name field has its keys: Enter keeps a non-empty name, Esc keeps the old one.
    if (ren && t === ren.input) {
      ev.stopPropagation?.();
      if (ev.key === "Enter") {
        ev.preventDefault?.();
        if (String(ren.input.value ?? "").trim()) finishRename(true);
        else refuseRename();
      } else if (ev.key === "Escape") {
        ev.preventDefault?.();
        finishRename(false);
      } else if (ren.input.classList.contains("pxd-atlas__rename--refused")) {
        ren.input.classList.remove("pxd-atlas__rename--refused");
        ren.input.removeAttribute("aria-invalid");
      }
      return;
    }
    // R10 Y3-1: Tab and Shift+Tab stay inside the map while it is open: past its last control comes its first, and
    // before its first its last (Shift+Tab used to reach a Roam block behind the map). A menu has its own Tab below.
    // R10 F1-5: a Tab from the board the map covers (its opener's root) comes into the map too.
    const behind = Boolean(openedFromRoot && t && openedFromRoot.contains?.(t));
    if (ev.key === "Tab" && !menu && !ev.ctrlKey && !ev.metaKey && !ev.altKey && (t == null || t === doc.body || root.contains(t) || behind) && cycleTab(t, ev.shiftKey)) {
      ev.preventDefault?.();
      ev.stopPropagation?.();
      return;
    }
    // R7 A1-b: the unfolded tile has the keys while it is open (arrows, Enter, F2, Esc; typing stays in its field). A
    // menu over it keeps the keys wherever the focus is (the focus stays on the chip): Esc closes the menu first.
    if (unfoldOpen() && !menu && unfold.onKey(ev)) return;
    // A drag or a menu comes before the search box's own keys (section 5: Esc cancels a drag, else closes a menu,
    // else clears the search): with a query typed the focus stays in the box.
    if (t === search && (gesture?.kind === "drag" || menu)) {
      const key = ev.key;
      if (key !== "Escape" && key !== "Enter" && key !== "ArrowDown") return;
      ev.preventDefault?.();
      ev.stopPropagation?.();
      if (key === "Escape" && !cancelDrag()) closeMenu();
      return;
    }
    if (t === search) return;
    // The New sub-page input: its keys stay in it; Enter makes the page, Esc closes the popover.
    if (pop && pop.el.contains(t)) {
      ev.stopPropagation?.();
      if (ev.key === "Enter") {
        ev.preventDefault?.();
        void submitPopover();
      } else if (ev.key === "Escape") {
        ev.preventDefault?.();
        closePopover();
      }
      return;
    }
    // The command sheet over the Atlas has the keys while it is up: its own Esc closes it.
    if (doc.querySelector?.(COMMAND_SHEET)) return;
    if (!root.contains(t) && (isTextField(t) || t?.closest?.(BP_LAYER))) return;
    const key = ev.key;
    // Enter and Space on the Atlas's own toggle are the toggle's (it closes the Atlas), unless a tile has the keyboard
    // focus: then Enter opens that tile, as it does after a click on the toggle and a move with the arrows.
    if ((key === "Enter" || key === " ") && !root.contains(t) && t?.closest?.(OUTSIDE_CONTROL) && !(key === "Enter" && layout?.byId?.has(focusId))) return;
    // R7 A3: with a menu up, Enter and Space are the menu's: on one of its items they press that item; anywhere else
    // (a chip under an unfolded tile keeps the focus) they do nothing, so the button under the menu is not pressed.
    if (menu && (key === "Enter" || key === " ") && !menu.contains(t)) {
      ev.preventDefault?.();
      ev.stopPropagation?.();
      return;
    }
    if ((key === "Enter" || key === " ") && t !== canvas && root.contains(t) && String(t.tagName || "").toLowerCase() === "button") return;
    const handled = () => {
      ev.preventDefault?.();
      ev.stopPropagation?.();
    };
    if (menu) {
      if (key === "Escape") { closeMenu(); handled(); }
      else if (key === "ArrowDown" || key === "ArrowUp" || key === "Home" || key === "End") { handled(); menuStep(key); }
      // R8 M1-e1 / R10 Y3-2: Tab and Shift+Tab leave the menu: it closes and the keyboard goes back as on Escape, to
      // the tile or chip the menu belonged to. The key stops there (it used to move on to the search field).
      else if (key === "Tab") { handled(); closeMenu(); }
      return;
    }
    if (key === "Escape") {
      handled();
      if (cancelDrag()) return;
      if (closePopover()) return;
      if (search.value) { clearSearch(); return; }
      if (activeTag) { setActiveTag(null); return; }
      goUpOrClose();
      return;
    }
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (gesture?.kind === "drag") return;
    if (key === "F2") {
      handled();
      const n = layout?.byId?.get(focusId);
      if (n?.type === "tile" && n.uid && n.role !== "drawing" && n.role !== "active") beginRename(n.uid);
      return;
    }
    // R8 M1-b: the menu key (or Shift+F10) opens the focused tile's menu.
    if (key === "ContextMenu" || (key === "F10" && ev.shiftKey)) {
      handled();
      const n = layout?.byId?.get(focusId);
      if (n?.type === "tile" && n.uid) {
        const r = rectOf(n);
        openMenu(n, { x: r.x * cam.zoom + cam.tx + 16, y: r.y * cam.zoom + cam.ty + 16 });
      }
      return;
    }
    finishEntry();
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
      searchNow();
    }
  };
  const focusSearch = () => {
    try { search.focus({ preventScroll: true }); } catch { search.focus?.(); }
  };
  // R10 Y3-1: the map's controls a Tab reaches, in document order: shown, enabled, not taken out of the tab order.
  const TABBABLE = "button, input, textarea, select, a[href], [tabindex]";
  const tabStops = () => {
    let nodes = [];
    try { nodes = [...root.querySelectorAll(TABBABLE)]; } catch { nodes = []; }
    return nodes.filter((n) => {
      if (n === root || n.disabled || n.hidden) return false;
      if (n.tabIndex === -1 || n.getAttribute?.("tabindex") === "-1") return false;
      for (let p = n; p && p !== root; p = p.parentElement) if (p.hidden || p.style?.display === "none") return false;
      return true;
    });
  };
  // Moves the keyboard when a Tab would leave the map; true when it did. In between, the browser's own order holds.
  function cycleTab(t, back) {
    const stops = tabStops();
    if (!stops.length) return false;
    const at = stops.indexOf(t);
    let to = null;
    if (at < 0) to = back ? stops[stops.length - 1] : stops[0];
    else if (back && at === 0) to = stops[stops.length - 1];
    else if (!back && at === stops.length - 1) to = stops[0];
    if (!to) return false;
    try { to.focus({ preventScroll: true }); } catch { to.focus?.(); }
    return true;
  }
  // R10 Y3-1 & R10 Polish: after a close the user asked for, the keyboard goes back to where it was before the map
  // opened (unless moved outside the map meanwhile). When the opener button and/or its old board root detached (e.g.,
  // Shift-clicking a tile to open the right sidebar re-rendered the board behind), fall back to the active visible
  // `.pxd-root` for the same board (or any visible main board root) before falling back to `document.body`.
  const isFocusableTarget = (n) => {
    if (!n || n.isConnected === false || root.contains(n) || typeof n.focus !== "function") return false;
    for (let p = n; p && p !== doc.documentElement; p = p.parentElement) {
      if (p.hidden || p.style?.display === "none" || p.style?.visibility === "hidden") return false;
    }
    return true;
  };
  function findFallbackBoardRoot() {
    let list = [];
    try { list = [...(doc.querySelectorAll?.(".pxd-root") || [])]; } catch { list = []; }
    const valid = list.filter((n) => (
      isFocusableTarget(n)
      && !n.classList?.contains?.("pxd-sketch")
      && !n.classList?.contains?.("pxd-linksmenu")
    ));
    if (!valid.length) return null;
    const isSidebar = (n) => Boolean(n.classList?.contains?.("pxd-root--sidebar") || n.closest?.("#right-sidebar, .rm-sidebar-window"));
    let wantUid = openedFromBoardUid;
    if (!wantUid && typeof activeBoardUid === "function") {
      try { wantUid = activeBoardUid() || null; } catch { wantUid = null; }
    }
    const sameBoard = (n) => Boolean(wantUid && (n.dataset?.board === wantUid || n.getAttribute?.("data-board") === wantUid));
    return valid.find((n) => sameBoard(n) && !isSidebar(n))
      || valid.find((n) => sameBoard(n))
      || valid.find((n) => !isSidebar(n))
      || valid[0];
  }
  function giveFocusBack() {
    const a = doc.activeElement;
    if (a && a !== doc.body && a.isConnected !== false && !root.contains(a)) return;
    const to = [openedFrom, openedFromRoot].find(isFocusableTarget) || findFallbackBoardRoot();
    if (!to) return;
    try { to.focus({ preventScroll: true }); } catch { to.focus?.(); }
  }
  const onSearchKey = (ev) => {
    if (!live()) return;
    ev.stopPropagation?.();
    if (ev.key === "Escape") {
      ev.preventDefault?.();
      if (closePopover()) return;
      if (search.value) clearSearch();
      else if (activeTag) setActiveTag(null);
      else {
        search.blur?.();
        goUpOrClose();
      }
    } else if (ev.key === "Enter") {
      ev.preventDefault?.();
      finishEntry();
      openFocused(ev.shiftKey);
    } else if (ev.key === "ArrowDown") {
      ev.preventDefault?.();
      finishEntry();
      search.blur?.();
      moveFocus("down");
    }
  };
  const onInsets = () => {
    if (!open) return;
    measure();
    if (fitted) cam = fitAll();
    draw();
    placeUnfoldOnTile();
    clearToast();
  };
  // R8 M1-c: the toast moves up clear of another extension's fixed bar over the bottom of the window.
  function clearToast() {
    if (toastEl.style.display === "none") return;
    liftClearOfCovers(toastEl, doc, { scope: root, maxLift: Math.max(0, size.h - 96) });
  }
  // R8 M1-b: the unfolded box sits over its tile after the canvas changes size (it stayed where it was, and the tile's
  // ring showed beside it). Not a pan or a zoom of the user's, so it stays open.
  function placeUnfoldOnTile() {
    if (!unfoldOpen() || !layout) return;
    const owner = unfoldNodeId ? layout.byId?.get(unfoldNodeId) : null;
    if (!owner) return;
    const r = rectOf(owner);
    unfold.relocate?.({ x: r.x * cam.zoom + cam.tx, y: r.y * cam.zoom + cam.ty, w: r.w * cam.zoom, h: r.h * cam.zoom }, { w: size.w, h: size.h });
    unfoldCam = { ...cam };
  }
  const onEnter = () => {
    if (leftAt && now() - leftAt >= RETURN_MS) refreshOpen();
    leftAt = 0;
  };
  const onLeave = () => {
    leftAt = now();
    noteHoverBoard(null);
    if (hoverId || hoverText || hoverChipUid || highlightUid) {
      hoverId = null;
      hoverPart = null;
      hoverChipUid = null;
      highlightUid = null;
      hideTipNow();
      hidePeek();
      invalidate();
    }
  };

  const onChip = (ev) => {
    if (!live()) return;
    finishEntry();
    const n = layout?.byId?.get(ev.currentTarget?.dataset?.region);
    if (!n) return;
    fitted = false;
    const rect = n.id === "region:recent" ? n.rect : { ...n.rect, h: Math.min(n.rect.h, n.rect.w * Math.max(0.2, (size.h - TOOLBAR_SPACE) / Math.max(1, size.w))) };
    setCam(fitRect(rect, 1), { animate: true });
  };
  const onFit = () => {
    if (!live()) return;
    finishEntry();
    fitted = true;
    setCam(fitAll(), { animate: true });
  };
  // Clicks inside the overlay: the menu's items and the toast's action are delegated here, and nothing reaches Roam.
  const onRootClick = (ev) => {
    if (!live()) return;
    stop(ev);
    const item = ev.target?.closest?.(".pxd-atlas__menu-item");
    if (item && menu?.contains(item)) {
      const run = menuRuns[Number(item.dataset.i)];
      closeMenu();
      run?.();
      return;
    }
    const line = toastEl.contains(ev.target) ? ev.target?.closest?.(".pxd-atlas__toast-line") : null;
    const slot = line ? [toastMain, toastNote].find((x) => x?.el === line) : null;
    if (slot && ev.target?.closest?.(".pxd-atlas__toast-dismiss")) {
      const gone = slot.onDismiss;
      toastLineClose(slot);
      try { gone?.(); } catch { /* caller */ }
      return;
    }
    if (slot && ev.target?.closest?.(".pxd-atlas__toast-action")) {
      const run = slot.action;
      toastLineClose(slot);
      try { run?.(); } catch { /* action */ }
      return;
    }
    if (unfold && unfold.el.contains(ev.target)) return;
    if (tagFilterPop && tagFilterPop.el.contains(ev.target)) {
      const clr = ev.target?.closest?.(".pxd-atlas__tag-clear");
      if (clr) { setActiveTag(null); return; }
      const opt = ev.target?.closest?.(".pxd-atlas__tag-opt");
      if (opt && opt.dataset?.tagLabel) { setActiveTag(opt.dataset.tagLabel); return; }
      return;
    }
    if (tagEditPop && tagEditPop.el.contains(ev.target)) {
      const rm = ev.target?.closest?.(".pxd-atlas__tag-pill-x");
      if (rm && rm.dataset?.removeTag) { tagEditPop.stageRemove(rm.dataset.removeTag); return; }
      const sug = ev.target?.closest?.(".pxd-atlas__tag-suggest-btn");
      if (sug && sug.dataset?.suggestTag) { tagEditPop.stageAdd(sug.dataset.suggestTag); return; }
      if (ev.target?.closest?.(".pxd-atlas__tag-add")) { tagEditPop.stageAdd(tagEditPop.input.value); return; }
      if (ev.target?.closest?.(".pxd-atlas__tag-save")) { void tagEditPop.save(); return; }
      if (ev.target?.closest?.(".pxd-atlas__tag-cancel")) {
        closePopover();
        try { if (open) root.focus?.({ preventScroll: true }); } catch { /* focus */ }
        return;
      }
      return;
    }
    if (activeBarEl && activeBarEl.contains(ev.target)) {
      const dBtn = ev.target?.closest?.(".pxd-atlas__active-seg-btn");
      if (dBtn) {
        const nextDays = Number(dBtn.dataset?.activeDays) === 90 ? 90 : 30;
        if (nextDays !== activeDays) {
          activeDays = nextDays;
          loadActivePages({ jump: true });
        }
        return;
      }
      if (ev.target?.closest?.(".pxd-atlas__active-daily")) {
        activeIncludeDaily = !activeIncludeDaily;
        loadActivePages({ jump: true });
        return;
      }
      if (ev.target?.closest?.(".pxd-atlas__active-close")) {
        closeActiveRegion();
        return;
      }
      return;
    }
    if (chipTags && ev.target?.closest?.(".pxd-atlas__tags-chip") === chipTags) {
      finishEntry();
      openTagFilterPopover();
      return;
    }
    if (chipActive && ev.target?.closest?.(".pxd-atlas__active-chip") === chipActive) {
      finishEntry();
      if (!activeOpen) loadActivePages({ jump: true });
      else {
        const region = layout?.byId?.get("region:active");
        if (region) {
          fitted = false;
          const rect = { ...region.rect, h: Math.min(region.rect.h, region.rect.w * Math.max(0.2, (size.h - TOOLBAR_SPACE) / Math.max(1, size.w))) };
          setCam(fitRect(rect, 1), { animate: true });
        } else loadActivePages({ jump: true });
      }
      return;
    }
    if (pop && pop.el.contains(ev.target)) {
      if (ev.target?.closest?.(".pxd-atlas__pop-ok")) void submitPopover();
      return;
    }
    const sub = ev.target?.closest?.(".pxd-atlas__sub, .pxd-atlas__empty-sub");
    if (sub && root.contains(sub)) {
      finishEntry();
      if (pop) closePopover();
      else openPopover();
      return;
    }
    // A press on the canvas is the pointer handlers' (pointerdown already closed what it should). Its trailing click
    // must not close the `+ N more` list that the same press opened on pointerup.
    if (ev.target === canvas) return;
    closePopover();
    const crumb = ev.target?.closest?.("button.pxd-atlas__crumb");
    if (crumb && crumbsEl.contains(crumb)) {
      requestLevel(crumb.dataset.level || null, {});
      return;
    }
    if (ev.target?.closest?.(".pxd-atlas__goto") && gotoChip.dataset.level) {
      requestLevel(gotoChip.dataset.level, {});
      return;
    }
    if (ev.target?.closest?.(".pxd-atlas__all")) {
      requestLevel(null, {});
      return;
    }
    if (ev.target?.closest?.(".pxd-atlas__open-page")) {
      openPageTitle(shownLevel(), null, { sidebar: Boolean(ev.shiftKey) });
      return;
    }
    const act = ev.target?.closest?.(".pxd-atlas__empty-row button");
    if (act && emptyEl?.contains(act)) {
      if (act.dataset.act === "new") void newHere(shownLevel());
      else if (act.dataset.act === "open") openPageTitle(shownLevel(), null, { sidebar: Boolean(ev.shiftKey) });
    }
  };
  const onRootInput = (ev) => {
    typedAt = now();
    if (live() && pop && ev.target === pop.input) popoverInput();
  };

  const attach = () => {
    listen(canvas, "pointerdown", onPointerDown);
    listen(canvas, "mousedown", onCanvasMouseDown);
    listen(canvas, "dblclick", onDblClick);
    listen(canvas, "contextmenu", onContextMenu);
    listen(canvas, "wheel", onWheel, { passive: false });
    listen(root, "pointerdown", stopLive);
    listen(root, "click", onRootClick);
    listen(root, "input", onRootInput);
    listen(root, "dblclick", stopLive);
    listen(root, "contextmenu", stopLive);
    listen(root, "wheel", stopLive);
    listen(root, "pointerenter", onEnter);
    listen(root, "pointerleave", onLeave);
    listen(search, "input", () => {
      typedAt = now();
      if (!live()) return;
      finishEntry();
      searchNow();
    });
    listen(search, "keydown", onSearchKey);
    for (const c of [chipRecent, chipDaily, chipPages, chipDrawings]) listen(c, "click", onChip);
    listen(fitBtn, "click", onFit);
    listen(tidyBtn, "click", () => { if (live()) tidyUp(); });
    listen(newBtn, "click", () => { if (live()) void newHere(shownLevel()); });
    listen(closeBtn, "click", () => { if (live()) { closeAsked = true; onClose(); } });
    listen(win, "pointermove", onPointerMove, true);
    listen(win, "pointerup", onPointerUp, true);
    listen(win, "pointercancel", cancelGesture, true);
    listen(win, "blur", onWinBlur);
    listen(win, "keydown", onKey, true);
    listen(win, "focus", refreshOpen);
    // R8 M1-a: back to the window, or the window shown again: count the drawn tiles now.
    listen(win, "focus", () => recounter.kick(0));
    listen(doc, "visibilitychange", () => { if (doc.visibilityState !== "hidden") recounter.kick(0); });
    listen(win, "resize", onInsets);
  };

  // The end of a hide: now, or when the fade ends (show() during a fade runs it first).
  function finishHide() {
    cancel(fadeTimer);
    fadeTimer = null;
    open = false;
    root.style.display = "none";
    root.classList.remove("pxd-atlas--fading");
    detachAll();
    try { stopWatch?.(); } catch { /* watcher */ }
    stopWatch = null;
    try { stopThemeWatch?.(); } catch { /* watcher */ }
    stopThemeWatch = null;
    if (raf != null) win.cancelAnimationFrame?.(raf);
    raf = null;
    // The camera kept for the level is never a transitional one: the enter ease is undone, any other ease is finished.
    if (entering) {
      levelSeq += 1;
      const was = entering;
      entering = null;
      cam = restoreLevelState();
      if (was.fromId && layout?.byId?.has(was.fromId)) focusId = was.fromId;
    } else if (camAnim) cam = { ...camAnim.to };
    camAnim?.resolve?.();
    camAnim = null;
    slide = null;
    autopan = null;
    gesture = null;
    pendingFocus = null;
    refreshing = false;
    recounter.stop();
    stopCovers();
    for (const id of [...timers]) cancel(id);
    for (const done of [...dropWaits]) done();
    settleTimer = null;
    toastClear();
    closeMenu();
    closePopover();
    if (unfold) {
      const u = unfold;
      unfold = null;
      unfoldCam = null;
      try { doc.removeEventListener("pointerdown", unfoldOutside, true); } catch { /* gone */ }
      unfoldQuiet = true;
      try { u.dispose(); } finally { unfoldQuiet = false; }
    }
    hideTipNow();
    hidePeek({ destroy: true });
    hoverId = null;
    hoverPart = null;
    hoverChipUid = null;
    hoverActiveAct = null;
    highlightUid = null;
    if (activeOpen || activeBarEl) {
      activeSeq += 1;
      activeOpen = false;
      activePages = null;
      activeMatches = null;
      if (activeBarEl) {
        try { activeBarEl.remove(); } catch { /* gone */ }
        activeBarEl = null;
      }
      layoutDirty = true;
    }
    leftAt = 0;
    levelSeq += 1;
    entering = null;
    enterGuard = null;
    pendingPopover = null;
    if (moreOpen.size) {
      moreOpen.clear();
      layoutDirty = true;
    }
    gotoChip.style.display = "none";
    if (emptyEl) {
      try { emptyEl.remove(); } catch { /* gone */ }
      emptyEl = null;
    }
    endDropHint();
    if (preZoomCam) {
      cam = preZoomCam;
      preZoomCam = null;
    }
  }

  // ---------------------------------------------------------------- public API
  // R7 A3: the toast has two lines at most. The main line is the newest toast; while it is one that must stay (`keep`:
  // a delete's Undo), any other toast shows as a second line under it instead of replacing it. Each line has its own
  // timer, action and Dismiss.
  let toastMain = null;
  let toastNote = null;
  function toastLineClose(slot) {
    if (!slot || slot.closed) return;
    slot.closed = true;
    cancel(slot.timer);
    try { slot.el.remove(); } catch { /* gone */ }
    if (toastMain === slot) toastMain = null;
    if (toastNote === slot) toastNote = null;
    if (!toastMain && !toastNote) toastEl.style.display = "none";
  }
  function toastClear() {
    for (const slot of [toastMain, toastNote]) if (slot) { slot.closed = true; cancel(slot.timer); }
    toastMain = null;
    toastNote = null;
    toastEl.style.display = "none";
    toastEl.replaceChildren();
  }
  const api = {
    // show({ focusUid, level, fromId, back }): closed, it opens at that level with no ease; open at another level,
    // the transition; open at the same level, focus only. `level` left out (a 3.52.0 shell): the level shown when
    // open, else the place whose layout shows `focusUid`'s tile, else the root.
    show({ focusUid = null, level: want, fromId = null, back = false } = {}) {
      if (destroyed) return;
      const t0 = now();
      // Whenever show() runs, a tile's cover is over. A fade in flight finishes first, so this is a fresh open (the
      // tile focused, a refresh); a cover still open puts back the camera from before the tile was opened.
      if (fadeTimer != null) finishHide();
      const fromCover = preZoomCam != null;
      if (fromCover) {
        camAnim?.resolve?.();
        camAnim = null;
        cam = preZoomCam;
        preZoomCam = null;
      }
      const wasOpen = open;
      if (!wasOpen) {
        ensureExtraChips();
        const a = doc.activeElement;
        openedFrom = a && a !== doc.body && !root.contains(a) ? a : null;
        openedFromRoot = openedFrom?.closest?.(".pxd-root") || null;
        const rootUid = openedFromRoot?.dataset?.board || openedFromRoot?.getAttribute?.("data-board") || null;
        let screenUid = null;
        try { screenUid = typeof activeBoardUid === "function" ? activeBoardUid() || null : null; } catch { screenUid = null; }
        openedFromBoardUid = rootUid || screenUid || focusUid || null;
        closeAsked = false;
      }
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
        layoutGen += 1;
      }
      let next;
      if (want === undefined) next = wasOpen ? shownLevel() : focusUid ? api.levelOf(focusUid) : null;
      else next = typeof want === "string" && want ? want : null;
      if (wasOpen && entering && focusUid && next === entering.level) finishEntry();
      if (!wasOpen) {
        levelSeq += 1;
        entering = null;
        if (next !== level) {
          saveLevelState();
          arrive(next, level, {});
        } else if (layoutDirty || !layout) relayout(false);
        else {
          updateToolbar();
          updateEmpty();
        }
      } else if (next !== (entering ? entering.level : level)) switchLevel(next, { fromId });
      else if (layoutDirty || !layout) relayout(true);
      if (!entering) {
        if (!camSet && !chooseFirstCamera() && !coldCam) {
          cam = firstCamera().cam;
          fitted = false;
          coldCam = { ...cam };
        }
        const found = focusUid ? targetForUid(focusUid) : null;
        const target = found?.node || null;
        pendingFocus = focusUid && !target ? { uid: focusUid, level } : null;
        if (target) {
          focusId = target.id;
          markId = target.id;
          if (!tileVisible(target)) {
            cam = centreOn(target);
            fitted = false;
          }
        } else if (!back) markId = null;
        if (pendingPopover != null && pendingPopover === level) {
          pendingPopover = null;
          openPopover();
        }
      }
      if (!wasOpen) {
        attach();
        // R10 F1-5: the map takes the keyboard when it opens (mouse, button or command), so a Tab walks the map, not
        // the board behind it. Esc and Close give it back to openedFrom.
        const a = doc.activeElement;
        if (!a || !root.contains(a)) {
          try { root.focus({ preventScroll: true }); } catch { root.focus?.(); }
        }
        recounter.start();
        try { stopWatch = typeof watchInsets === "function" ? watchInsets(onInsets) : null; } catch { stopWatch = null; }
        try { stopThemeWatch = watchTheme(); } catch { stopThemeWatch = null; }
      }
      draw();
      stats.showMs = now() - t0;
      try {
        const evt = { kind: "atlas-show", ms: stats.showMs, drawMs: stats.lastDrawMs, nodes: layout?.nodes?.length || 0, cold: !wasOpen, level };
        if (typeof perf === "function") perf(evt);
        else perf?.record?.(evt);
      } catch { /* perf */ }
      // Reads wait for the next task: the paint above is what the click shows.
      if (!wasOpen || fromCover) later(() => refreshOpen(), 0);
      if (!wasOpen) later(() => refreshDrawings(), 0);
      if (!wasOpen && level == null) later(updateGoto, 0);
    },
    hide({ fade = false } = {}) {
      if (!open) return;
      if (fadeTimer == null) { try { onHide?.(); } catch { /* caller */ } }
      finishRename(true);
      const budgetBlown = now() - lastLongFrameAt <= 250;
      const giveBack = closeAsked;
      closeAsked = false;
      if (fade && motionOn() && !budgetBlown) {
        root.classList.add("pxd-atlas--fading");
        try { if (root.contains(doc.activeElement)) doc.activeElement.blur?.(); } catch { /* focus */ }
        cancelGesture();
        cancel(fadeTimer);
        fadeTimer = later(finishHide, FADE_MS);
      } else finishHide();
      if (giveBack) giveFocusBack();
    },
    // False once a fade has begun: the board under it has the keys, and a Back is a fresh open.
    isOpen: () => open && fadeTimer == null,
    level: () => shownLevel(),
    levelOf: (uid) => levelOfDiagram(entries(), uid, { created: createdNow() }),
    zoomIntoTile(uid) {
      const found = targetForUid(uid);
      if (!open || !found) return Promise.resolve();
      const n = found.node;
      if (!preZoomCam) preZoomCam = { ...(camAnim ? camAnim.to : cam) };
      pendingFocus = null;
      focusId = n.id;
      const r = found.rect;
      const thumb = n.nested ? r : { x: r.x, y: r.y, w: r.w, h: THUMB_H };
      const to = fitCamera(thumb, size, { margin: 0, top: 0, maxZoom: MAX_ZOOM });
      return setCam(to, { animate: true, stallGuard: true });
    },
    // R7 A2: the keyboard comes back to the map (after the delete dialog closes or Undo), unless it went somewhere
    // outside the Atlas meanwhile (a Roam block being typed in keeps it).
    claimFocus() {
      if (!open || destroyed) return false;
      const a = doc.activeElement;
      if (a && a !== doc.body && a.isConnected !== false && !root.contains(a)) return false;
      const chip = chipAfterDrop;
      chipAfterDrop = null;
      if (chip && unfoldOpen() && unfold.chips().includes(chip)) {
        unfold.setActive(chip);
        invalidate();
        return true;
      }
      try { root.focus?.({ preventScroll: true }); } catch { root.focus?.(); }
      invalidate();
      return true;
    },
    // R7 A2: after Undo of a delete, the restored board's tile (or the tile it shows in) takes the focus once the index
    // has it again (10 s at most).
    focusOnArrival(uid) {
      if (typeof uid !== "string" || !uid) return;
      const t = entryOf(uid) && layout ? layout.tileOf.get(uid) || layout.chipOf?.get(uid)?.node || layout.nestOf?.get(uid) || null : null;
      if (t) { focusId = t.id; arriveUid = null; } else { arriveUid = uid; arriveUntil = now() + 10000; }
      invalidate();
      api.claimFocus();
    },
    focusTile(uid) {
      const found = targetForUid(uid);
      if (!found) return;
      const n = found.node;
      pendingFocus = null;
      focusId = n.id;
      if (open && !tileVisible(n)) setCam(centreOn(n), { animate: true });
      else invalidate();
    },
    // R7 A1-a: the tiles of deleted boards fade out (TILE_FADE_MS, none under reduced motion); resolves when they are gone,
    // and the caller then drops them from the index (the level relays out with the usual slide). R7 A2: focus moves to
    // the tile that takes its place (focusAfterDelete: next, previous, the tile that held it, else the map itself).
    dropTiles(uids) {
      const list = (uids || []).filter(Boolean);
      const set = new Set(list);
      if (!set.size) return Promise.resolve();
      closeMenu();
      // R8 M1-b: a chip of the unfolded tile: the next chip takes the keyboard (else the one before) while the unfold
      // stays; with no chip left the unfold folds and the tile rule below applies.
      chipAfterDrop = null;
      if (unfoldOpen()) {
        const order = unfold.chips();
        const at = order.findIndex((u) => set.has(u));
        if (at >= 0) chipAfterDrop = order.slice(at + 1).find((u) => !set.has(u)) || order.slice(0, at).reverse().find((u) => !set.has(u)) || null;
      }
      focusAfterDrop = focusAfterDelete(layout, list, (u) => entryOf(u)?.parent ?? null);
      const to = focusAfterDrop ? layout?.tileOf?.get(focusAfterDrop) : null;
      focusId = to ? to.id : null;
      const ms = open && motionOn() ? TILE_FADE_MS : 0;
      fading = { uids: set, start: now(), ms };
      invalidate();
      return new Promise((resolve) => {
        if (ms <= 0) { resolve(); return; }
        const done = () => { dropWaits.delete(done); resolve(); };
        dropWaits.add(done);
        later(done, ms);
      });
    },
    // `dismiss`: a Dismiss button too, and `onDismiss` runs when it is pressed (R7 A3: a toast that stays until the user
    // is done with it). `keep`: other toasts show under this one until it ends (R7 A3: a delete's Undo).
    toast({ message = "", action = null, ms = TOAST_MS, dismiss = false, keep = false, onDismiss = null } = {}) {
      // Closed (or fading): nothing to show and no timer to close it, so a late caller gets an inert handle.
      if (destroyed || !api.isOpen()) return { update() {}, close() {} };
      const asNote = !keep && Boolean(toastMain?.keep);
      const line = el("div", `pxd-atlas__toast-line${asNote ? " pxd-atlas__toast-line--note" : ""}`);
      const text = el("span", "pxd-atlas__toast-text", line, String(message));
      const slot = { el: line, keep: Boolean(keep), action: null, onDismiss, timer: null, closed: false };
      if (action?.label) {
        const b = el("button", "pxd-atlas__toast-action", line, action.label);
        b.type = "button";
        slot.action = () => action.run?.();
      }
      if (dismiss) {
        const d = el("button", "pxd-atlas__toast-action pxd-atlas__toast-dismiss", line, "Dismiss");
        d.type = "button";
      }
      if (asNote) {
        toastLineClose(toastNote);
        toastNote = slot;
        toastEl.append(line);
      } else {
        toastLineClose(toastMain);
        toastMain = slot;
        toastEl.prepend(line);
      }
      toastEl.style.display = "";
      clearToast();
      const close = () => toastLineClose(slot);
      if (open && Number(ms) > 0) slot.timer = later(close, Number(ms));
      return {
        update(next) { if (!slot.closed) text.textContent = String(next); },
        close,
      };
    },
    // R6 F1b S1: the pressed tile in client px, clipped to the canvas, and a copy of its pixels for the open's grow.
    // One drawImage of the tile's region; null while closed or when the tile is not laid out.
    pressPicture(uid) {
      const r = open ? targetForUid(uid)?.rect : null;
      if (!r) return null;
      const x0 = Math.max(0, r.x * cam.zoom + cam.tx);
      const y0 = Math.max(0, r.y * cam.zoom + cam.ty);
      const x1 = Math.min(size.w, (r.x + r.w) * cam.zoom + cam.tx);
      const y1 = Math.min(size.h, (r.y + r.h) * cam.zoom + cam.ty);
      if (x1 - x0 < 2 || y1 - y0 < 2) return null;
      const rect = { x: box.left + x0, y: box.top + y0, w: x1 - x0, h: y1 - y0 };
      let picture = null;
      try {
        const sw = Math.max(1, Math.round((x1 - x0) * dpr));
        const sh = Math.max(1, Math.round((y1 - y0) * dpr));
        const c = doc.createElement("canvas");
        c.width = sw;
        c.height = sh;
        const ctx = c.getContext?.("2d");
        if (ctx) {
          ctx.drawImage(canvas, Math.round(x0 * dpr), Math.round(y0 * dpr), sw, sh, 0, 0, sw, sh);
          picture = c;
        }
      } catch { picture = null; }
      return { rect, picture };
    },
    // Where a board's tile (or nested chip) is on screen (CSS px relative to the canvas), for tests and the live harness.
    tileScreenRect(uid, { recent = false } = {}) {
      const r = recent ? layout?.byId?.get(`recent:${uid}`)?.rect : targetForUid(uid)?.rect;
      if (!r) return null;
      return { x: r.x * cam.zoom + cam.tx, y: r.y * cam.zoom + cam.ty, w: r.w * cam.zoom, h: r.h * cam.zoom, left: box.left, top: box.top };
    },
    // A nested tile's chip on screen: `which` is a child's uid or "more" (R6 N1-b).
    nestChipScreenRect(uid, which) {
      const n = layout?.tileOf?.get(uid);
      const c = (n?.chips || []).find((x) => (which === "more" ? x.more : x.uid === which));
      if (!c) return null;
      const r = c.rect;
      return { x: r.x * cam.zoom + cam.tx, y: r.y * cam.zoom + cam.ty, w: r.w * cam.zoom, h: r.h * cam.zoom, left: box.left, top: box.top };
    },
    nodeScreenRect(id) {
      const n = layout?.byId?.get(id);
      if (!n) return null;
      return { x: n.rect.x * cam.zoom + cam.tx, y: n.rect.y * cam.zoom + cam.ty, w: n.rect.w * cam.zoom, h: n.rect.h * cam.zoom, left: box.left, top: box.top };
    },
    containerScreenRect(id) {
      const n = layout?.byId?.get(id);
      if (!n) return null;
      return { x: n.rect.x * cam.zoom + cam.tx, y: n.rect.y * cam.zoom + cam.ty, w: n.rect.w * cam.zoom, h: n.rect.h * cam.zoom, left: box.left, top: box.top };
    },
    // R7 A1-b: the unfolded tile, for tests and the live harness (null when folded).
    unfolded: () => (unfoldOpen() ? unfold : null),
    stats: () => ({ ...stats, captions: lastFrame?.captions?.length || 0, farNames: lastFrame?.farNames || 0, layoutNodes: layout?.nodes?.length || 0, camera: { ...cam }, focusId, highlightUid, hoverChipUid, pressed: pressOf(), matches: matches ? matches.size : null, drawings: drawRows.length, drawMatches: drawMatches ? new Set(drawMatches) : null, activeTag, activeOpen, activeDays, activePages: Array.isArray(activePages) ? activePages.length : null, level: shownLevel(), entering: Boolean(entering), moving: Boolean(camAnim) }),
    destroy() {
      if (destroyed) return;
      api.hide();
      destroyed = true;
      recounter.stop();
      for (const done of [...dropWaits]) done();
      for (const id of [...timers]) cancel(id);
      try { unsubscribe?.(); } catch { /* index */ }
      try { pxOff?.(); } catch { /* adapter */ }
      pxOff = null;
      try { px?.dispose?.(); } catch { /* adapter */ }
      px = null;
      covers.clear();
      try { root.remove(); } catch { /* gone */ }
    },
  };
  return api;
}
