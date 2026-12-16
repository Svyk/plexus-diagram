// The Atlas controller (docs/spec-plexus-atlas.md sections 3, 5 and 7). Start code: the two entries, the history
// rules and the recent list live here from load; the index, the actions and the view come from the lazy piece and are
// made on the first prewarm, hover or open, never at load. Everything the controller needs from the feature is passed
// in, so src/feature.js only wires it.
import { ATLAS_STATE_KEY, createAtlasRoute } from "./model/atlas-route.js";
import { createAtlasTab } from "./view/atlas-tab.js";
import { createTopbarButton } from "./view/topbar-button.js";
import { fullscreenInsets } from "./view/fullscreen.js";
import { createAtlasIndex } from "./model/atlas-index.js";
import { createAtlasActions } from "./model/atlas-actions.js";
import { createAtlasView } from "./view/atlas-view.js";
import { createBoardFinder } from "./view/board-finder.js";
import { createPressGrow, pressSurface } from "./view/press-grow.js";
import { createBoardDeleter } from "./view/board-delete-flow.js";
import { motionAllowed } from "./view/motion.js";
import { createPlexusLibrary } from "./host/roam-plexus.js";

export const RECENT_MAX = 12;
// The one-shot full screen for a board opened from a tile. The spec names no number: long enough for a cold
// openBlock and mount on a big graph, short enough that a later ordinary zoom to the same board is not forced.
export const FORCED_FULLSCREEN_MS = 5000;
// R6 F1b S4: the rest on a tile or a finder row that warms the board's open.
export const HOVER_WARM_MS = 150;
const PREWARM_IDLE_TIMEOUT_MS = 2000;
const REVEAL_TRIES = 8;
const REVEAL_STEP_MS = 250;
// A daily page's uid (MM-DD-YYYY). The index has the same pattern; start code keeps its own copy.
const DAILY_PAGE_UID = /^\d{2}-\d{2}-\d{4}$/;
const asLevel = (level) => (typeof level === "string" && level ? level : null);

export const recentKey = (graph) => `plexus-diagram:atlas-recent:${graph || ""}`;

export function readRecent(storage, graph) {
  try {
    const raw = storage?.getItem?.(recentKey(graph));
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((u) => typeof u === "string" && u).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

// N2: when each board was last opened, for the board chooser's "2 h ago". Kept beside the recents (which stay a
// plain uid list), capped at VISITED_MAX boards; the oldest visits go first.
export const VISITED_MAX = 200;
export const visitedKey = (graph) => `plexus-diagram:atlas-visited:${graph || ""}`;

export function readVisited(storage, graph) {
  try {
    const raw = storage?.getItem?.(visitedKey(graph));
    const map = raw ? JSON.parse(raw) : {};
    if (!map || typeof map !== "object" || Array.isArray(map)) return {};
    const out = {};
    for (const [uid, at] of Object.entries(map)) if (uid && Number.isFinite(at) && at > 0) out[uid] = at;
    return out;
  } catch {
    return {};
  }
}

export function pushRecent(storage, graph, uid, at = Date.now()) {
  if (!uid) return readRecent(storage, graph);
  const next = [uid, ...readRecent(storage, graph).filter((u) => u !== uid)].slice(0, RECENT_MAX);
  try { storage?.setItem?.(recentKey(graph), JSON.stringify(next)); } catch { /* storage is a convenience */ }
  if (Number.isFinite(at) && at > 0) {
    const seen = readVisited(storage, graph);
    seen[uid] = at;
    const keep = Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, VISITED_MAX);
    try { storage?.setItem?.(visitedKey(graph), JSON.stringify(Object.fromEntries(keep))); } catch { /* storage is a convenience */ }
  }
  return next;
}

// A tile that will not mount a Plexus board has no first paint to wait for (section 5, step 5).
export function willPaintEntry(entry, { autoEnhance = true } = {}) {
  if (!entry) return true;
  if (entry.restored) return false;
  if (entry.kind === "plexus") return true;
  if (entry.kind === "native") return false;
  return autoEnhance !== false;
}

// Where the Atlas root lives: the last child of Roam's main column, so a pointer leaving the hover-out left sidebar
// onto the Atlas enters `.roam-body-main` and Roam's onMouseEnter there slides the sidebar back. Fallbacks for a
// document without it.
export function atlasMountOf(doc) {
  return doc?.querySelector?.(".roam-body-main") || doc?.getElementById?.("app") || doc?.body || null;
}

// R6 N1-d: one write per drop, after the hand has settled.
export const ARRANGE_WRITE_MS = 400;

export function createAtlasShell({
  active = () => true, // the extension is on (Enabled): nothing opens, prewarms or reads while it is off
  doc = globalThis.document,
  win = globalThis.window,
  host,
  history = win?.history,
  storage = null,
  graph = () => "",
  settings = () => ({}),
  flags = () => ({}),
  known = () => [],
  perf = null,
  idle = null,
  now = () => Date.now(),
  hashUid = () => null, // the uid in the current route (page or zoomed block)
  onScreenUid = () => null, // the board shown in the main window, if any
  openInPlace = () => false, // steps the zoomed mount back to a board on its trail; true when it did
  openBoard = () => false, // R6 F1b S2: shows the board on the surface (no route); false: Roam's route opens it
  beforeLeave = () => {}, // R6 F1b S2: a leave for a Roam page or block; the surface steps aside first
  onOpenChange = () => {}, // NAV-1: the map showed or hid (the feature keeps its route guard in step)
  warmBoard = () => {}, // R6 F1b S4: warms one board's open (its snapshot read, its pictures decoded); uid null cancels
  createBoard = async () => null, // makes a new board and returns its uid (New diagram)
  renameBoard = async () => false, // R6 N1-c: renames a board from its tile (one write, one undo step); true when it wrote
  // R6 N1-d: the store for hand-arranged page levels ({ read() -> object | null, write(object) }), one value for all
  // graphs keyed by graph name. Read once; written once per drop after ARRANGE_WRITE_MS. Null: levels cannot be arranged.
  arrangedStore = null,
  convertOne = async () => {}, // Plexus Diagram: Enhance for one uid
  onMoved = () => {}, // after a move and after its Undo: path cache and crumbs
  // R7 A1-a: why a delete must wait (uids -> reason or null), and the feature's per-board stores to clear after one
  // (uids -> storage keys removed). Without forgetBoards the tile menu has no Delete.
  deleteBusy = () => null,
  forgetBoards = null,
  forgetBoardKeys = null, // R7 A3: uids -> per-board storage keys removed (when the undo window ends)
  pageToast = null,
  boardsChanged = () => {}, // R8 LA-b: uids -> a board was deleted or brought back (open views' libraries follow)
  factories = {},
} = {}) {
  const make = {
    index: factories.index || createAtlasIndex,
    actions: factories.actions || createAtlasActions,
    view: factories.view || createAtlasView,
    finder: factories.finder || createBoardFinder,
    press: factories.press || createPressGrow,
  };
  const setting = (id, def) => {
    const v = settings()?.[id];
    return v === undefined || v === null ? def : v;
  };
  const flagsNow = () => {
    try { return flags() || {}; } catch { return {}; }
  };
  const isActive = () => {
    try { return active() !== false; } catch { return false; }
  };

  let index = null;
  let actions = null;
  let view = null;
  let finder = null; // the board finder (N1), made on the first flyout
  let disposed = false;
  let prewarmed = false;
  let wantPrewarm = false;
  let prewarmCancel = null;
  let forced = null; // { uid, expiresAt }
  // A board's All diagrams on a cold or stale index: the board the root was opened for, tried again once on the next
  // membership change (levels section 5). Dropped by anything else that goes through the shell, and when the Atlas hides.
  let pendingFocus = null; // { focusUid, off }
  const dropPendingFocus = () => {
    const p = pendingFocus;
    pendingFocus = null;
    try { p?.off?.(); } catch { /* index gone */ }
  };
  const seen = new Set();
  const mountedMeta = new Map();
  const revealTimers = new Set();
  const checkTimers = new Set();

  const later = (fn, ms) => {
    const set = typeof win?.setTimeout === "function" ? win.setTimeout.bind(win) : setTimeout;
    const clear = typeof win?.clearTimeout === "function" ? win.clearTimeout.bind(win) : clearTimeout;
    const id = set(fn, ms);
    return () => clear(id);
  };

  // R6 F1b S1: the open's grow (press feedback). Made on the first open; a grow that is running owns the frame, so the
  // route waits one painted frame before it asks Roam to route (the compositor then keeps the grow moving through the
  // route's long task), and the canvas zoom under it is skipped.
  let press = null;
  const pressGrow = () => {
    if (!press && !disposed) {
      const reduced = () => !motionAllowed(setting("motion", "full"), win);
      try { press = make.press({ doc, win, later, reduced }); } catch { press = null; }
    }
    return press;
  };
  const growing = () => {
    try { const g = press?.current?.(); return Boolean(g && g.animation && !g.ended()); } catch { return false; }
  };
  // Where a board opened from here shows: the article pane under the top bar (today's full screen).
  const boardRect = () => {
    let ins = null;
    try { ins = fullscreenInsets(doc); } catch { ins = null; }
    const vw = Number(win?.innerWidth) || 0;
    const vh = Number(win?.innerHeight) || 0;
    if (!ins || !(vw > 0) || !(vh > 0)) return null;
    return { x: ins.left, y: ins.top, w: vw - ins.left - ins.right, h: vh - ins.top - ins.bottom };
  };
  const afterFrame = (fn) => {
    const raf = win?.requestAnimationFrame;
    if (typeof raf === "function") {
      try { raf.call(win, () => later(fn, 0)); return; } catch { /* no frames */ }
    }
    later(fn, 16);
  };
  // R6 L1: the colour the board will have, from the index entry and the look settings (no Roam read).
  const surfaceOf = (uid) => {
    let bg = null;
    try { bg = index?.get?.(uid)?.bg ?? null; } catch { bg = null; }
    return pressSurface({ bg, defTone: setting("board-tone", "none"), flat: setting("look-canvas", "dots") === "flat-grey" });
  };
  function startPress(uid) {
    const g = pressGrow();
    if (!g || !uid) return null;
    let pressed = null;
    try { pressed = view?.isOpen?.() ? view.pressPicture?.(uid) || null : null; } catch { pressed = null; }
    const to = boardRect();
    try { return g.grow({ from: pressed?.rect || null, to, picture: pressed?.picture || null, uid, surface: surfaceOf(uid) }); } catch { return null; }
  }
  // The board is on screen: the grow fades out over it.
  const settlePress = (uid) => { try { press?.settle?.(uid); } catch { /* grow */ } };

  // R6 F1b S4: a rest of HOVER_WARM_MS on a tile or a finder row warms that board's open. One board at a time; moving
  // to another board or off the boards cancels it. The warm itself is the feature's (no watch, no write).
  let hoverUid = null;
  let hoverCancel = null;
  function hoverBoard(uid) {
    const next = typeof uid === "string" && uid ? uid : null;
    if (next === hoverUid) return;
    hoverUid = next;
    if (hoverCancel) { hoverCancel(); hoverCancel = null; }
    try { warmBoard(null); } catch { /* warm */ }
    if (!next || disposed || !isActive()) return;
    hoverCancel = later(() => {
      hoverCancel = null;
      if (hoverUid !== next || disposed) return;
      try { warmBoard(next); } catch { /* warm */ }
    }, HOVER_WARM_MS);
  }

  // R6 N1-d: hand-arranged levels. Opening, panning and hovering write nothing; a drop or a Tidy up writes once,
  // debounced, and places that no longer exist are left out of the next save (the view saves only live tiles).
  let arranged = null;
  let arrangedCancel = null;
  const arrangedAll = () => {
    if (arranged) return arranged;
    let v = null;
    try { v = arrangedStore?.read?.() ?? null; } catch { v = null; }
    if (typeof v === "string") { try { v = JSON.parse(v); } catch { v = null; } }
    arranged = v && typeof v === "object" && !Array.isArray(v) ? v : {};
    return arranged;
  };
  const flushArranged = () => {
    if (arrangedCancel) { arrangedCancel(); arrangedCancel = null; }
    try { void Promise.resolve(arrangedStore?.write?.(arranged)).catch(() => {}); } catch { /* storage */ }
  };
  const arrangement = arrangedStore ? {
    get: (key) => {
      const v = arrangedAll()?.[graph()]?.[key];
      return v && typeof v === "object" ? v : null;
    },
    set: (key, positions) => {
      if (!key) return;
      const all = { ...arrangedAll() };
      const mine = { ...(all[graph()] || {}) };
      if (positions && typeof positions === "object") mine[key] = positions;
      else delete mine[key];
      all[graph()] = mine;
      arranged = all;
      if (arrangedCancel) arrangedCancel();
      arrangedCancel = later(() => { arrangedCancel = null; flushArranged(); }, ARRANGE_WRITE_MS);
    },
  } : null;

  const knownUids = () => {
    const out = new Set(seen);
    try { for (const uid of known() || []) if (uid) out.add(uid); } catch { /* best effort */ }
    return [...out];
  };

  const wrapActions = (a) => ({
    canDrop: (uid, target) => a.canDrop(uid, target),
    upTarget: (uid) => a.upTarget?.(uid) ?? null,
    editTags: typeof a.editTags === "function" ? (uid, diff) => a.editTags(uid, diff) : null,
    queryActive: typeof a.queryActive === "function" ? (opts) => a.queryActive(opts) : null,
    async move(uid, target) {
      const result = await a.move(uid, target);
      if (!result?.ok) return result;
      try { onMoved(); } catch { /* crumbs are a convenience */ }
      const undo = result.undo;
      return {
        ...result,
        async undo() {
          await undo();
          try { onMoved(); } catch { /* crumbs */ }
        },
      };
    },
  });

  // `quiet`: the background prewarm. Its failure is logged at debug level; an open the user asked for warns.
  function build({ quiet = false } = {}) {
    if (view || disposed) return view;
    try {
      return buildNow();
    } catch (error) {
      // A build that fails (a host without the Atlas reads, a document without the DOM it needs) leaves nothing half made.
      try { index?.dispose?.(); } catch { /* index */ }
      index = null;
      actions = null;
      view = null;
      (quiet ? console.debug : console.warn)("[plexus-diagram] All diagrams could not start", error);
      return null;
    }
  }

  function buildNow() {
    index = make.index({ host, known: knownUids, flags: flagsNow, now });
    for (const info of mountedMeta.values()) {
      try { index.upsertBoard?.(info); } catch { /* index */ }
    }
    actions = wrapActions(make.actions({ host, index, settings: { get: (id) => settings()?.[id] } }));
    view = make.view({
      doc,
      win,
      mount: () => atlasMountOf(doc),
      insets: () => fullscreenInsets(doc),
      watchInsets,
      index,
      actions,
      getRecent: () => readRecent(storage, graph()),
      settings: { get: (id) => settings()?.[id] },
      flags: (name) => flagsNow()[name],
      perf,
      onOpen: openTileUid,
      onHoverBoard: (uid) => hoverBoard(uid),
      onOpenSidebar: (uid) => { try { host.openInSidebar?.(uid, "block"); } catch { /* sidebar */ } },
      onGoTo: goToBlock,
      onOpenPage: openPage,
      onNew: newDiagram,
      onRename: (uid, title) => renameBoard(uid, title),
      onEditTags: actions.editTags,
      onQueryActive: actions.queryActive,
      activeBoardUid: () => onScreenUid(),
      onDelete: typeof forgetBoards === "function" ? (uid) => { askDelete(uid); } : null,
      onHide: () => { try { deleter?.mapClosed?.(); } catch { /* dialog */ } },
      arrangement,
      onLevel,
      onOpenPageTitle: openPageTitle,
      onNewPage: newPage,
      currentPage,
      onConvert: convert,
      onCopyRef: copyRef,
      onClose: () => { dropPendingFocus(); route.close(); },
      // R10 X1: roam-plexus drawings in the map, behind the same setting as the library's; opening one leaves the map.
      plexus: () => createPlexusLibrary({ win, host, setting: () => setting("interop", true) !== false, idle: typeof idle === "function" ? (fn) => idle(fn) : null }),
      // NAV-1: a drawing that is the route already opens with no navigation, so the map closes (back by depth) instead of hiding.
      onLeaveFor: (go, uid) => {
        dropPendingFocus();
        try { beforeLeave(); } catch { /* surface */ }
        route.leave({ samePage: Boolean(uid) && uid === hashUid(), go });
      },
    });
    return view;
  }

  // One ResizeObserver on the main column while open (section 5): the right sidebar opening and window resizes.
  function watchInsets(cb) {
    const RO = win?.ResizeObserver;
    const target = doc.querySelector?.(".rm-article-wrapper");
    if (typeof RO !== "function" || !target) return () => {};
    const ro = new RO(() => { try { cb(); } catch { /* view gone */ } });
    ro.observe(target);
    return () => ro.disconnect();
  }

  const route = createAtlasRoute({
    history,
    href: () => win?.location?.href ?? "",
    hash: () => win?.location?.hash ?? "",
    now,
    later,
    // `level` is always a string or null: the view reads a missing level as "keep what is on screen".
    show: ({ focusUid = null, tileUid = null, level = null, fromId = null, back = false } = {}) => {
      if (!build()) return;
      const wasOpen = Boolean(view.isOpen?.());
      view.show({ focusUid: focusUid || tileUid || null, level: asLevel(level), fromId: fromId || null, back: Boolean(back) });
      markOpen(true);
      // S1: a Back from a board onto the map shrinks the board's rectangle into its tile.
      if (back && tileUid && !wasOpen) shrinkInto(tileUid);
    },
    hide: ({ fade = false } = {}) => {
      dropPendingFocus();
      if (view?.isOpen?.()) view.hide({ fade });
      markOpen(false);
    },
    isShowing: () => Boolean(view?.isOpen?.()),
    // S1: the grow is the feedback; the canvas zoom under it would only cost frames.
    zoom: (uid) => (view && index?.get?.(uid) && !growing() ? view.zoomIntoTile(uid) : Promise.resolve()),
    navigate: (uid) => {
      const go = () => {
        // R6 F1b S2: on the surface the route stays; the board's paint ends the cover as before.
        let shown = false;
        try { shown = openBoard(uid) === true; } catch { shown = false; }
        if (shown) return;
        forced = { uid, expiresAt: now() + FORCED_FULLSCREEN_MS };
        try { void Promise.resolve(host.openBlock?.(uid)).catch(() => {}); } catch { /* navigation */ }
      };
      // S1: one painted frame first, so the compositor has the grow before Roam's route render blocks the main thread.
      if (growing()) afterFrame(go);
      else go();
    },
  });

  // R6 N1-a: where the last board opened through here came from, for the board header's Back: the map level shown, or
  // the board on screen before a switcher or finder jump. Valid while the route is still that board's.
  let origin = null; // { uid, from: { kind: "atlas", level } | { kind: "board", uid } }
  function noteOrigin(uid, here) {
    let from = null;
    if (view?.isOpen?.()) {
      let level = null;
      try { level = asLevel(view.level?.()); } catch { level = null; }
      from = { kind: "atlas", level };
    } else if (here && here !== uid) from = { kind: "board", uid: here };
    origin = uid && from ? { uid, from } : null;
  }
  function openTileUid(uid) {
    dropPendingFocus();
    const entry = index?.get?.(uid) || null;
    const here = onScreenUid();
    noteOrigin(uid, here);
    // The root (or a board between) of a nested board on screen: its route is already the page, so the mount steps
    // back to it in place, and an open Atlas closes onto it.
    if (uid && uid !== here) {
      let stepped = false;
      try { stepped = openInPlace(uid) === true; } catch { stepped = false; }
      if (stepped) { route.openTile(uid, { onScreen: uid }); return; }
    }
    const willPaint = willPaintEntry(entry, { autoEnhance: setting("auto-enhance", true) });
    // S1: feedback in the frame of the press, for an open that will paint a board.
    if (uid && uid !== here && willPaint) startPress(uid);
    route.openTile(uid, { onScreen: here, willPaint });
  }

  // S1: closing a board back to the map: the board's rectangle shrinks into its tile (laid out by the show just made).
  function shrinkInto(uid) {
    const g = pressGrow();
    const from = boardRect();
    if (!g || !from) return;
    let to = null;
    try { to = view?.pressPicture?.(uid)?.rect || null; } catch { to = null; }
    try { g.shrink({ from, to, surface: surfaceOf(uid) }); } catch { /* grow */ }
  }

  function revealBlock(uid) {
    let tries = 0;
    const step = () => {
      if (disposed) return;
      let node = null;
      try { node = doc.querySelector?.(`.roam-article [id$="-${uid}"]`) || null; } catch { node = null; }
      if (node?.scrollIntoView) {
        node.scrollIntoView({ block: "center" });
        return;
      }
      if ((tries += 1) >= REVEAL_TRIES) return;
      let cancel = null;
      cancel = later(() => { revealTimers.delete(cancel); step(); }, REVEAL_STEP_MS);
      revealTimers.add(cancel);
    };
    step();
  }

  function goToBlock(uid) {
    dropPendingFocus();
    try { beforeLeave(); } catch { /* surface */ }
    const entry = index?.get?.(uid) || null;
    const pageUid = entry?.pageUid || null;
    const samePage = Boolean(pageUid) && pageUid === hashUid();
    route.leave({
      samePage,
      go: () => {
        if (samePage || !pageUid) {
          if (!pageUid) void Promise.resolve(host.openBlock?.(uid)).catch(() => {});
          else revealBlock(uid);
          return;
        }
        void Promise.resolve(host.openPage?.(pageUid)).then(() => revealBlock(uid), () => {});
      },
    });
  }

  function openPage(pageUid) {
    dropPendingFocus();
    try { beforeLeave(); } catch { /* surface */ }
    const samePage = Boolean(pageUid) && pageUid === hashUid();
    route.leave({ samePage, go: samePage ? null : () => { void Promise.resolve(host.openPage?.(pageUid)).catch(() => {}); } });
  }

  // Whether a page exists: the name tree when it knows, else one pull (0.1 ms).
  function pageKnown(title) {
    let has = null;
    try { has = index?.names?.()?.has?.(title) ?? null; } catch { has = null; }
    if (has === true) return true;
    try { return Boolean(host.pageUid?.(title)); } catch { return false; }
  }

  // New diagram (levels section 7): at the root today's daily page; in a level the level's page, made first when it is
  // a namespace with no page (the feature's createBoard calls ensurePage; the shell tells the index it made it).
  // A call while an earlier one is still awaiting createBoard is ignored (a double-click makes one board).
  let creating = false;
  // R6 N1-c: New diagram makes the board and stays in the map: the view selects the new tile and puts its name in
  // edit. Opening it stays a second act (a click, a double-click or Enter on the selected tile).
  async function newDiagram({ pageTitle = null } = {}) {
    if (creating) return null;
    const title = asLevel(pageTitle);
    const made = title ? !pageKnown(title) : false;
    let uid = null;
    creating = true;
    try { uid = await createBoard({ pageTitle: title }); } catch (error) {
      if (view?.isOpen?.()) view.toast({ message: "Could not create the board", ms: 3000 });
      console.warn("[plexus-diagram] New diagram failed", error);
      return null;
    } finally {
      creating = false;
    }
    if (!uid) return null;
    if (made) { try { index?.noteCreated?.(title); } catch { /* index */ } }
    index?.touchAll?.();
    dropPendingFocus();
    return { uid };
  }

  // The view asks for a level (enter, crumb, Esc up, Go to). The route pushes the visit and shows it in this call; a
  // level whose title the name tree does not know yet is checked with one pull in the next task, never in the click.
  function onLevel(level, hints = {}) {
    if (disposed) return;
    dropPendingFocus();
    const lvl = asLevel(level);
    route.setLevel(lvl, { fromId: hints?.fromId ?? null });
    if (!lvl || namesHas(lvl) !== null) return;
    let cancel = null;
    cancel = later(() => {
      checkTimers.delete(cancel);
      if (disposed || !index || namesHas(lvl) !== null) return;
      let uid = null;
      try { uid = host.pageUid?.(lvl) || null; } catch { uid = null; }
      try { index.noteKnown?.(lvl, Boolean(uid)); } catch { /* index */ }
    }, 0);
    checkTimers.add(cancel);
  }
  function namesHas(title) {
    try {
      const v = index?.names?.()?.has?.(title);
      return v === true || v === false ? v : null;
    } catch { return null; }
  }

  // New sub-page (levels section 7): nothing is written when the page exists; else one page.create.
  async function newPage(fullTitle) {
    const title = typeof fullTitle === "string" ? fullTitle.trim() : "";
    if (!title) return { ok: false, title, existed: false, reason: "The name is empty" };
    if (pageKnown(title)) {
      try { index?.noteKnown?.(title, true); } catch { /* index */ }
      return { ok: true, title, existed: true, reason: null };
    }
    try { await host.createPage({ title }); } catch (error) {
      console.warn("[plexus-diagram] New sub-page failed", title, error);
      return { ok: false, title, existed: false, reason: "Could not make the page" };
    }
    try { index?.noteCreated?.(title); } catch { /* index */ }
    return { ok: true, title, existed: false, reason: null };
  }

  // Open page by title (a level, a stack, a chip): the page is made first when it is a namespace with no page, then
  // the right sidebar, or the Atlas leaves for Roam's page view as openPage does.
  async function openPageTitle(title, { sidebar = false } = {}) {
    const name = asLevel(title);
    if (!name || disposed) return;
    let uid = null;
    try { uid = host.pageUid?.(name) || null; } catch { uid = null; }
    const found = Boolean(uid);
    if (!uid) {
      // Made only when the name tree says it does not exist (the Create & open page label). A page the tree still has,
      // or does not know, was deleted or renamed: nothing is written, and the next click shows Create.
      if (namesHas(name) !== false) {
        try { index?.noteKnown?.(name, false); } catch { /* index */ }
        if (view?.isOpen?.()) view.toast({ message: "This page was deleted or renamed", ms: 3000 });
        return;
      }
      try { uid = (await host.ensurePage?.(name)) || null; } catch (error) {
        console.warn("[plexus-diagram] Create page failed", name, error);
        uid = null;
      }
      if (!uid) {
        if (view?.isOpen?.()) view.toast({ message: "Could not make the page", ms: 3000 });
        return;
      }
      try { index?.noteCreated?.(name); } catch { /* index */ }
    }
    if (disposed) return;
    if (sidebar) {
      // The Atlas stays: a page the name tree still had as missing (made elsewhere inside the 10 s) is known now.
      if (found && namesHas(name) !== true) { try { index?.noteKnown?.(name, true); } catch { /* index */ } }
      try { void Promise.resolve(host.openInSidebar?.(uid, "outline")).catch(() => {}); } catch { /* sidebar */ }
      return;
    }
    openPage(uid);
  }

  // The page under the Atlas (the Go to chip): the page of the uid in the route, a block's own page; null on a daily
  // page or when nothing resolves. The view calls it after a paint only.
  function currentPage() {
    const uid = hashUid();
    if (!uid) return null;
    let res = null;
    try { res = host.pullEntity?.("[:block/uid :node/title :log/id {:block/page [:block/uid :node/title :log/id]}]", uid) || null; } catch { res = null; }
    if (!res) return null;
    let node = res;
    if (typeof res[":node/title"] !== "string") {
      const page = res[":block/page"];
      node = Array.isArray(page) ? page[0] : page;
    }
    const title = node?.[":node/title"];
    if (typeof title !== "string" || !title) return null;
    if (node[":log/id"] != null || DAILY_PAGE_UID.test(String(node[":block/uid"] ?? ""))) return null;
    return { title };
  }

  async function convert(uid) {
    try {
      await convertOne(uid);
      index?.touch?.(uid);
      index?.touchAll?.();
      if (view?.isOpen?.()) {
        view.toast({ message: "Converted to a Plexus board", ms: 2500 });
        void index?.refresh?.();
      }
    } catch (error) {
      if (view?.isOpen?.()) view.toast({ message: "Convert failed; the diagram is unchanged", ms: 3500 });
      console.warn("[plexus-diagram] Convert failed", uid, error);
    }
  }

  // R7 A1-a: Delete board. The deleter (Atlas piece) is made on the first ask.
  let deleter = null;
  function boardDeleter() {
    if (!deleter && !disposed) {
      deleter = createBoardDeleter({
        doc,
        win,
        host,
        index: () => index,
        view: () => view,
        later,
        motion: () => motionAllowed(setting("motion", "full"), win),
        busy: (uids) => deleteBusy(uids),
        forget: (uids) => forgetBoards?.(uids) || [],
        forgetStored: (uids) => [...(forgetBoardKeys?.(uids) || []), ...forgetInShell(uids)],
        docToast: typeof pageToast === "function" ? pageToast : null,
        changed: (uids) => boardsChanged(uids),
      });
    }
    return deleter;
  }
  function askDelete(uid) {
    try { return boardDeleter()?.ask(uid) ?? null; } catch (error) {
      console.warn("[plexus-diagram] Delete board could not start", uid, error);
      return null;
    }
  }
  // The shell's own lists keyed by board uid: recents, visits, hand-arranged spots. Returns the keys it rewrote.
  function forgetInShell(uids) {
    const gone = new Set((uids || []).filter(Boolean));
    const touched = [];
    if (!gone.size) return touched;
    const g = graph();
    for (const uid of gone) { seen.delete(uid); mountedMeta.delete(uid); }
    const recent = readRecent(storage, g);
    const keepRecent = recent.filter((u) => !gone.has(u));
    if (keepRecent.length !== recent.length) {
      try { storage?.setItem?.(recentKey(g), JSON.stringify(keepRecent)); touched.push(recentKey(g)); } catch { /* storage */ }
    }
    const visited = readVisited(storage, g);
    if ([...gone].some((u) => u in visited)) {
      for (const u of gone) delete visited[u];
      try { storage?.setItem?.(visitedKey(g), JSON.stringify(visited)); touched.push(visitedKey(g)); } catch { /* storage */ }
    }
    if (arrangedStore) {
      const all = arrangedAll();
      const mine = all?.[g];
      if (mine && typeof mine === "object") {
        let changed = false;
        const next = {};
        for (const [lvl, spots] of Object.entries(mine)) {
          if (!spots || typeof spots !== "object") { next[lvl] = spots; continue; }
          const kept = { ...spots };
          for (const u of gone) if (`b:${u}` in kept) { delete kept[`b:${u}`]; changed = true; }
          next[lvl] = kept;
        }
        if (changed) {
          arranged = { ...all, [g]: next };
          flushArranged();
          touched.push(`arranged:${g}`);
        }
      }
    }
    return touched;
  }

  async function copyRef(uid) {
    let ok = false;
    try {
      await win?.navigator?.clipboard?.writeText?.(`((${uid}))`);
      ok = true;
    } catch { ok = false; }
    if (view?.isOpen?.()) view.toast({ message: ok ? "Block reference copied" : "Could not copy the block reference", ms: 2000 });
  }

  function prewarm() {
    if (disposed || prewarmed || !isActive()) return;
    if (flagsNow().atlasPrewarm === false) return;
    prewarmed = true;
    wantPrewarm = false;
    if (prewarmCancel) { prewarmCancel(); prewarmCancel = null; }
    if (!build({ quiet: true })) return;
    index.prewarm();
  }

  function schedulePrewarm() {
    if (prewarmed || prewarmCancel || disposed || !isActive()) return;
    if (flagsNow().atlasPrewarm === false) return;
    if (doc.hidden || doc.visibilityState === "hidden") return; // reconcile() asks again
    wantPrewarm = false;
    const run = () => { prewarmCancel = null; prewarm(); };
    if (typeof idle === "function") prewarmCancel = idle(run);
    else if (typeof win?.requestIdleCallback === "function") {
      const id = win.requestIdleCallback(run, { timeout: PREWARM_IDLE_TIMEOUT_MS });
      prewarmCancel = () => win.cancelIdleCallback?.(id);
    } else prewarmCancel = later(run, 0);
  }

  // The board finder (N1 + S5A): a hover on either entry or a click on the board header's crumb chevron.
  // Made from the lazy piece with the index, and opens a board through the same path a tile does.
  function showFinder(node, placement, opts = {}) {
    if (disposed || !isActive() || !node?.isConnected) return false;
    if (!finder) {
      if (!build({ quiet: true })) return false;
      try {
        finder = make.finder({
          doc,
          win,
          index,
          storage,
          graph,
          getRecent: () => readRecent(storage, graph()),
          currentUid: () => onScreenUid(),
          readTitle: (uid) => {
            try { return host.pullEntity?.("[:block/string]", uid)?.[":block/string"] ?? null; } catch { return null; }
          },
          onOpen: (uid) => { if (uid && !disposed) openTileUid(uid); },
          onOpenMap: (focusUid) => open(focusUid ? { focusUid } : undefined),
          onHoverBoard: (uid) => hoverBoard(uid),
        });
      } catch (error) {
        console.warn("[plexus-diagram] The board finder could not start", error);
        finder = null;
        return false;
      }
    }
    finder.show({ node, placement, ...opts });
    return true;
  }
  function toggleFinder(node, placement = "below", opts = {}) {
    if (disposed || !isActive() || !node?.isConnected) return false;
    if (finder?.isOpen?.() && finder.anchorNode?.() === node) {
      finder.hide({ refocus: true });
      return false;
    }
    return showFinder(node, placement, { sticky: true, ...opts });
  }
  const hideFinder = (node = null) => {
    try {
      if (!finder?.isOpen?.()) return;
      if (node && finder.anchorNode?.() !== node) return;
      finder.hide({ refocus: false });
    } catch { /* finder gone */ }
  };

  const tab = createAtlasTab({
    doc,
    win,
    enabled: () => setting("atlas-tab", true) !== false,
    onToggle: () => { hideFinder(); toggle(); },
    onIntent: () => prewarm(),
    onFlyout: (node) => showFinder(node, "right"),
    onHoverEnter: () => finder?.anchorEnter?.(),
    onHoverLeave: () => finder?.anchorLeave?.(),
  });
  const topbar = createTopbarButton({
    doc,
    win,
    enabled: () => setting("atlas-topbar", true) !== false,
    onToggle: () => { hideFinder(); toggle(); },
    onIntent: () => prewarm(),
    onFlyout: (node) => showFinder(node, "below"),
    onHoverEnter: () => finder?.anchorEnter?.(),
    onHoverLeave: () => finder?.anchorLeave?.(),
  });

  // Every show and hide goes through the route's two effects, so the entries learn it there: no read of the view.
  function markOpen(value) {
    tab.setOpen(value);
    topbar.setOpen(value);
    try { onOpenChange(value); } catch { /* feature */ }
  }

  // Levels section 5: a board's All diagrams button opens where that board's tile shows (its focusUid); the sidebar
  // entry, the top bar button and the command open the root, the board on screen focused when its tile is there.
  // R6 N1-a: `level` given (a board's page crumb) opens that page's level, `null` the root, with the tile focused.
  function open({ focusUid = null, level: want = undefined } = {}) {
    if (disposed || !isActive()) return;
    dropPendingFocus();
    let level = null;
    if (want !== undefined) {
      if (!build()) return;
      level = asLevel(want);
    } else if (focusUid && build()) {
      try { level = asLevel(view.levelOf?.(focusUid)); } catch { level = null; }
    }
    route.open({ focusUid: focusUid || onScreenUid() || null, level });
    let unknown = false;
    try { unknown = Boolean(focusUid) && !index?.get?.(focusUid); } catch { unknown = false; }
    if (unknown && !level && view?.isOpen?.()) armPendingFocus(focusUid);
  }

  // One try on the first membership change: still open at the root at depth 1, the level is resolved again and, when it
  // is a page, the entry is replaced in place with it. No read is added: the index's own read brings the change.
  function armPendingFocus(focusUid) {
    if (typeof index?.subscribe !== "function") return;
    const p = { focusUid, off: null };
    pendingFocus = p;
    p.off = index.subscribe((change) => {
      if (pendingFocus !== p || !change?.membership) return;
      dropPendingFocus();
      if (disposed || !view?.isOpen?.() || !route.mine() || route.level() !== null || route.depth() !== 1) return;
      let level = null;
      try { level = asLevel(view.levelOf?.(focusUid)); } catch { level = null; }
      if (level) route.open({ focusUid, level });
    });
  }

  function close() {
    dropPendingFocus();
    if (view?.isOpen?.() || route.mine()) route.close();
  }

  function toggle(opts = {}) {
    if (view?.isOpen?.()) close();
    else open(opts);
  }

  // The one place that takes both entries out; each comes back through reconcile() only when its own setting is on.
  function removeEntries() {
    hideFinder();
    tab.remove();
    topbar.remove();
  }

  // The extension turned off: both entries go now and an open Atlas closes through the route.
  function deactivate() {
    close();
    removeEntries();
    wantPrewarm = false;
    if (prewarmCancel) { prewarmCancel(); prewarmCancel = null; }
  }

  return {
    tab,
    topbar,
    route,
    built: () => Boolean(view),
    // Builds the lazy parts without the prewarm (Convert all reads the index through it).
    ensure: () => Boolean(build()),
    index: () => index,
    actions: () => actions,
    view: () => view,
    finder: () => finder,
    toggleFinder,
    hideFinder,
    // What a finder row or tile does with a board, and the board it treats as on screen.
    openTile: (uid) => openTileUid(uid),
    // R6 N1-a: the place `uid` was opened from, while the route is still on it; else null.
    backOrigin(uid) {
      if (!origin || !uid || origin.uid !== uid) return null;
      let on = null;
      try { on = hashUid(); } catch { on = null; }
      if (on !== uid) { try { on = onScreenUid(); } catch { on = null; } }
      return on === uid ? { ...origin.from } : null;
    },
    onScreen: () => onScreenUid(),
    recent: () => readRecent(storage, graph()),
    visited: () => readVisited(storage, graph()),
    prewarm,
    open,
    close,
    toggle,
    removeEntries,
    // R7 A1-a: the Delete board dialog for a uid (the tile menu's item); for the live harness too.
    askDelete,
    deleter: () => deleter,
    deactivate,
    isOpen: () => Boolean(view?.isOpen?.()),
    // NAV-1: an Atlas entry of this load is on screen (the map may be hidden over it).
    entryOnScreen: () => route.mine(),
    // NAV-1: the route on screen was asked for again: close, and go back past every Atlas entry landed on.
    dismiss(on = true) {
      if (on) dropPendingFocus();
      route.dismiss(on);
    },
    load: () => route.load(),
    // Step 3 and step 10: true when the feature's onNavigate() should be skipped.
    // Turned off, an Atlas entry Back lands on is not ours: it is cleared and the event is an ordinary navigation.
    popstate(event) {
      const state = event?.state;
      if (!isActive() && state && typeof state === "object" && state[ATLAS_STATE_KEY] === route.token) {
        try { history?.replaceState?.(null, "", win?.location?.href ?? ""); } catch { /* history */ }
        return route.popstate({ ...event, state: null }).skipNavigate === true;
      }
      return route.popstate(event).skipNavigate === true;
    },
    hashchange: () => {
      hideFinder();
      return route.hashchange();
    },
    // A board mounted (main, full screen or sidebar) or created in the session.
    // The first one arms the idle prewarm; in-memory mount data updates the index immediately without a query.
    boardMounted(uid, info = null) {
      if (uid) seen.add(uid);
      if (uid && info && typeof info === "object") {
        const merged = { ...(mountedMeta.get(uid) || {}), ...info, uid };
        mountedMeta.set(uid, merged);
        try { index?.upsertBoard?.(merged); } catch { /* index */ }
      }
      if (!prewarmed) {
        wantPrewarm = true;
        schedulePrewarm();
      }
    },
    boardPainted: (uid) => { route.painted(uid); settlePress(uid); },
    // R7 F1: a Roam link to a board opens it on the surface: the grow starts from the link's rectangle, on the plain
    // surface (a link has no picture). Null when there is no grow (no Web Animations, no board rectangle).
    pressFrom(uid, rect) {
      const g = pressGrow();
      const to = boardRect();
      if (!g || !uid || !to) return null;
      try { return g.grow({ from: rect || null, to, picture: null, uid, surface: surfaceOf(uid) }); } catch { return null; }
    },
    cancelPress: () => { try { press?.cancel?.(); } catch { /* grow */ } },
    noteOpened: (uid) => pushRecent(storage, graph(), uid, now()),
    // Levels section 10: openDiagram arms the same one-shot a tile open does, for a board it opens by openBlock.
    forceFullscreen(uid) {
      if (uid) forced = { uid, expiresAt: now() + FORCED_FULLSCREEN_MS };
    },
    takeForcedFullscreen(uid) {
      if (!forced || forced.uid !== uid) return false;
      const live = now() < forced.expiresAt;
      forced = null;
      return live;
    },
    touch: (uid) => index?.touch?.(uid),
    touchAll: () => index?.touchAll?.(),
    applyTitle: (uid, title) => index?.applyTitle?.(uid, title),
    reconcile() {
      if (disposed) return;
      tab.ensure();
      topbar.ensure();
      if (wantPrewarm) schedulePrewarm();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (arrangedCancel) flushArranged();
      try { deleter?.close?.(); } catch { /* dialog */ }
      dropPendingFocus();
      if (prewarmCancel) { prewarmCancel(); prewarmCancel = null; }
      for (const cancel of revealTimers) cancel();
      revealTimers.clear();
      for (const cancel of checkTimers) cancel();
      checkTimers.clear();
      const ours = route.mine();
      try { press?.cancel?.(); } catch { /* grow */ }
      if (hoverCancel) { hoverCancel(); hoverCancel = null; }
      route.dispose();
      tab.dispose();
      topbar.dispose();
      try { finder?.destroy?.(); } catch { /* finder */ }
      finder = null;
      try { view?.destroy?.(); } catch { /* view */ }
      try { index?.dispose?.(); } catch { /* index */ }
      view = null;
      index = null;
      actions = null;
      if (ours) { try { history?.replaceState?.(null, "", win?.location?.href ?? ""); } catch { /* history */ } }
    },
  };
}
