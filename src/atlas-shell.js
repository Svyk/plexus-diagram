// The Atlas controller (docs/spec-plexus-atlas.md sections 3, 5 and 7). Start code: the two entries, the history
// rules and the recent list live here from load; the index, the actions and the view come from the lazy piece and are
// made on the first prewarm, hover or open, never at load. Everything the controller needs from the feature is passed
// in, so src/feature.js only wires it.
import { createAtlasRoute } from "./model/atlas-route.js";
import { createAtlasTab } from "./view/atlas-tab.js";
import { createTopbarButton } from "./view/topbar-button.js";
import { fullscreenInsets } from "./view/fullscreen.js";
import { createAtlasIndex } from "./model/atlas-index.js";
import { createAtlasActions } from "./model/atlas-actions.js";
import { createAtlasView } from "./view/atlas-view.js";

export const RECENT_MAX = 12;
// The one-shot full screen for a board opened from a tile. The spec names no number: long enough for a cold
// openBlock and mount on a big graph, short enough that a later ordinary zoom to the same board is not forced.
export const FORCED_FULLSCREEN_MS = 5000;
const PREWARM_IDLE_TIMEOUT_MS = 2000;
const REVEAL_TRIES = 8;
const REVEAL_STEP_MS = 250;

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

export function pushRecent(storage, graph, uid) {
  if (!uid) return readRecent(storage, graph);
  const next = [uid, ...readRecent(storage, graph).filter((u) => u !== uid)].slice(0, RECENT_MAX);
  try { storage?.setItem?.(recentKey(graph), JSON.stringify(next)); } catch { /* storage is a convenience */ }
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

export function createAtlasShell({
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
  createBoard = async () => null, // makes a new board and returns its uid (New diagram)
  convertOne = async () => {}, // Plexus: Enhance for one uid
  onMoved = () => {}, // after a move and after its Undo: path cache and crumbs
  factories = {},
} = {}) {
  const make = {
    index: factories.index || createAtlasIndex,
    actions: factories.actions || createAtlasActions,
    view: factories.view || createAtlasView,
  };
  const setting = (id, def) => {
    const v = settings()?.[id];
    return v === undefined || v === null ? def : v;
  };
  const flagsNow = () => {
    try { return flags() || {}; } catch { return {}; }
  };

  let index = null;
  let actions = null;
  let view = null;
  let disposed = false;
  let prewarmed = false;
  let wantPrewarm = false;
  let prewarmCancel = null;
  let forced = null; // { uid, expiresAt }
  const seen = new Set();
  const revealTimers = new Set();

  const later = (fn, ms) => {
    const set = typeof win?.setTimeout === "function" ? win.setTimeout.bind(win) : setTimeout;
    const clear = typeof win?.clearTimeout === "function" ? win.clearTimeout.bind(win) : clearTimeout;
    const id = set(fn, ms);
    return () => clear(id);
  };

  const knownUids = () => {
    const out = new Set(seen);
    try { for (const uid of known() || []) if (uid) out.add(uid); } catch { /* best effort */ }
    return [...out];
  };

  const wrapActions = (a) => ({
    canDrop: (uid, target) => a.canDrop(uid, target),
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
      onOpenSidebar: (uid) => { try { host.openInSidebar?.(uid, "block"); } catch { /* sidebar */ } },
      onGoTo: goToBlock,
      onOpenPage: openPage,
      onNew: newDiagram,
      onConvert: convert,
      onCopyRef: copyRef,
      onClose: () => route.close(),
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
    show: ({ focusUid = null, tileUid = null } = {}) => {
      if (!build()) return;
      view.show({ focusUid: focusUid || tileUid || null });
      markOpen(true);
    },
    hide: ({ fade = false } = {}) => {
      if (view?.isOpen?.()) view.hide({ fade });
      markOpen(false);
    },
    isShowing: () => Boolean(view?.isOpen?.()),
    zoom: (uid) => (view && index?.get?.(uid) ? view.zoomIntoTile(uid) : Promise.resolve()),
    navigate: (uid) => {
      forced = { uid, expiresAt: now() + FORCED_FULLSCREEN_MS };
      try { void Promise.resolve(host.openBlock?.(uid)).catch(() => {}); } catch { /* navigation */ }
    },
  });

  function openTileUid(uid) {
    const entry = index?.get?.(uid) || null;
    route.openTile(uid, {
      onScreen: onScreenUid(),
      willPaint: willPaintEntry(entry, { autoEnhance: setting("auto-enhance", true) }),
    });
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
    const samePage = Boolean(pageUid) && pageUid === hashUid();
    route.leave({ samePage, go: samePage ? null : () => { void Promise.resolve(host.openPage?.(pageUid)).catch(() => {}); } });
  }

  async function newDiagram() {
    let uid = null;
    try { uid = await createBoard(); } catch (error) {
      if (view?.isOpen?.()) view.toast({ message: "Could not create the board", ms: 3000 });
      console.warn("[plexus-diagram] New diagram failed", error);
      return;
    }
    if (!uid) return;
    index?.touchAll?.();
    route.openTile(uid, { onScreen: null, willPaint: true });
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

  async function copyRef(uid) {
    let ok = false;
    try {
      await win?.navigator?.clipboard?.writeText?.(`((${uid}))`);
      ok = true;
    } catch { ok = false; }
    if (view?.isOpen?.()) view.toast({ message: ok ? "Block reference copied" : "Could not copy the block reference", ms: 2000 });
  }

  function prewarm() {
    if (disposed || prewarmed) return;
    if (flagsNow().atlasPrewarm === false) return;
    prewarmed = true;
    wantPrewarm = false;
    if (prewarmCancel) { prewarmCancel(); prewarmCancel = null; }
    if (!build({ quiet: true })) return;
    index.prewarm();
  }

  function schedulePrewarm() {
    if (prewarmed || prewarmCancel || disposed) return;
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

  const tab = createAtlasTab({
    doc,
    win,
    enabled: () => setting("atlas-tab", true) !== false,
    onToggle: () => toggle(),
    onIntent: () => prewarm(),
  });
  const topbar = createTopbarButton({
    doc,
    win,
    enabled: () => setting("atlas-topbar", true) !== false,
    onToggle: () => toggle(),
    onIntent: () => prewarm(),
  });

  // Every show and hide goes through the route's two effects, so the entries learn it there: no read of the view.
  function markOpen(value) {
    tab.setOpen(value);
    topbar.setOpen(value);
  }

  function open({ focusUid = null } = {}) {
    if (disposed) return;
    route.open({ focusUid: focusUid || onScreenUid() || null });
  }

  function close() {
    if (view?.isOpen?.() || route.mine()) route.close();
  }

  function toggle(opts = {}) {
    if (view?.isOpen?.()) close();
    else open(opts);
  }

  // The one place that takes both entries out; each comes back through reconcile() only when its own setting is on.
  function removeEntries() {
    tab.remove();
    topbar.remove();
  }

  // The extension turned off: both entries go now and an open Atlas closes through the route.
  function deactivate() {
    close();
    removeEntries();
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
    recent: () => readRecent(storage, graph()),
    prewarm,
    open,
    close,
    toggle,
    removeEntries,
    deactivate,
    isOpen: () => Boolean(view?.isOpen?.()),
    load: () => route.load(),
    // Step 3 and step 10: true when the feature's onNavigate() should be skipped.
    popstate: (event) => route.popstate(event).skipNavigate === true,
    hashchange: () => route.hashchange(),
    // A board mounted (main, full screen or sidebar). The first one arms the idle prewarm.
    boardMounted(uid) {
      if (uid) seen.add(uid);
      if (!prewarmed) {
        wantPrewarm = true;
        schedulePrewarm();
      }
    },
    boardPainted: (uid) => route.painted(uid),
    noteOpened: (uid) => pushRecent(storage, graph(), uid),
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
    reconcile() {
      if (disposed) return;
      tab.ensure();
      topbar.ensure();
      if (wantPrewarm) schedulePrewarm();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (prewarmCancel) { prewarmCancel(); prewarmCancel = null; }
      for (const cancel of revealTimers) cancel();
      revealTimers.clear();
      const ours = route.mine();
      route.dispose();
      tab.dispose();
      topbar.dispose();
      try { view?.destroy?.(); } catch { /* view */ }
      try { index?.dispose?.(); } catch { /* index */ }
      view = null;
      index = null;
      actions = null;
      if (ours) { try { history?.replaceState?.(null, "", win?.location?.href ?? ""); } catch { /* history */ } }
    },
  };
}
