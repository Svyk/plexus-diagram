import { countCards, itemKind } from "./model/board-counts.js";
import pkg from "../package.json" with { type: "json" };
import { createHost } from "./host/roam.js";
import { clearBodyState, BODY_FULLSCREEN, hasBodyState, onBodyState } from "./body-state.js";
import { acquireSession as acquireSessionDefault, hasSession } from "./session.js";
import { resetSharedTaskProbe, sharedTaskProbe } from "./long-tasks.js";
import { bindBgBudgetFlag, bindBgGateFlag, bindBgGestureFlag, resetSharedBgBudget, sharedBgBudget } from "./bg-budget.js";
import { resetSharedFrameClock } from "./frame-clock.js";
import { clearPinnedToast, mountBoardView, viewportStorageId } from "./view/board-view.js";
import {
  captureSketch,
  createSketchStore,
  paintSketch,
  removeSketch,
  resolveSketchViewport,
  SKETCH_DEBOUNCE_MS,
  SKETCH_HOLD_MS,
  SKETCH_ROOT_BORDER,
} from "./view/sketch.js";
import { isTextEntryTarget } from "./view/cards.js";
import { createSidebarDrag } from "./view/sidebar-drag.js";
import { createBoardSnapStore } from "./host/boardsnap-store.js";
import { createModelStore } from "./host/model-store.js";
import { armSnapGestures, captureBoardSnap, createBoardSnapCapture, paintBoardSnap, removeBoardSnap, resolveSnapViewport } from "./view/boardsnap-paint.js";
import { boardStamp, itemSig, tableGrid } from "./model/boardsnap.js";
import { renderTableThumb, tableThumbKey, thumbBox } from "./view/table-thumb.js";
import { tableUidOf } from "./model/roam-table.js";
import { shouldNudgeQueries } from "./model/query-fold.js";
import { applyFullscreenChrome, COVER_HOLD_MS, disposeTopbarCache, holdFsCover } from "./view/fullscreen.js";
import { installRoamStack, syncBoardClass } from "./view/roam-stack.js";
import { focusOpenBlock } from "./model/card-children.js";
import { zoomBoardTarget } from "./model/zoom-board.js";
import { revealZoomedBlock } from "./model/zoom-open.js";
import { hashFromUrl, pageUidFromHash, pxdTarget } from "./model/deeplink.js";
import { openAddToBoard } from "./view/board-picker.js";
import { openBlockParse, closeBlockParse } from "./view/block-parse.js";
import { BLOCK_PARSE_LABEL, pdfSourceOf } from "./model/block-parse.js";
import { commandLabel } from "./model/command-names.js";
import { createCommandSheet, createFocusMemory } from "./view/command-sheet.js";
import { createRelChips } from "./relchips.js";
import { createBoardChips } from "./boardchips.js";
import { createCardChips } from "./cardchips.js";
import { openBoardChooser } from "./view/board-chooser.js";
import { orderBoardChoices } from "./model/board-choice.js";
import { addedZoomHost, createZoomChip } from "./view/zoom-chip.js";
import { createPrefetch } from "./prefetch.js";
import { installBoardRules } from "./model/board-rule.js";
import { createResurface } from "./view/resurface-panel.js";
import { closeOpenWhyPopovers } from "./view/why-pop.js";
import { createCardCache, createCardNoter } from "./model/card-cache.js";
import { createCardSweep } from "./model/card-sweep.js";
import { imageSrc, MD_KIDS_DEPTH, MD_KIDS_LIMIT } from "./model/export.js";
import { closeAskAI } from "./view/ask-ai.js";
import { imageRegionFrac, polygonClipPath } from "./model/image-region.js";
import { parseRegion } from "./model/regions.js";
import { boardsFromRefs, PIN_BOARDS_QUERY, pinOpenFallback, pinOpenPlan, pinPdfUrl, pxdPinTarget, takePendingPin } from "./model/pdf-pin.js";
import { pdfMacroUrl } from "./model/pdf.js";
import { mountPdfPin } from "./view/pdf-pin-view.js";
import { mountSheetChip } from "./view/sheet-chip.js";
import { isSheetString } from "./model/sheet-block.js";
import { boardPath } from "./model/board-path.js";
import { hostPageFromPull, unnamedBoardPlaceholder } from "./model/crumbs.js";
import { boardLabel, boardString, classifyString, dailyPageTitle, firstLine, isUntitledBoard, parseBoardRef, parseBoardTitle, readPlexus, setBoardTitle, UNTITLED_BOARD } from "./model/schema.js";
import { parseTrailBlock, renderTrailStrip, trailStrip } from "./model/trails.js";
import { eachRegionButton, openRegionCrop, openRegionView, regionUidForButton, resetCropUrls } from "./view/region-crop.js";
import { chromeObstacles } from "./view/avoid.js";
import { holeRect, previewImageBox, setCameraFromView } from "./view/region-hover-geom.js";
import { drawViewMap, minimapSvg, viewMapModel } from "./view/minimap-svg.js";
import { boundsOf, buildBoard, worldRects } from "./model/board.js";
import { pngNow } from "./model/board-thumb.js";
import { createHelperClient } from "./host/parse-helper-client.js";
import { closeDiagramDb } from "./host/diagram-db.js";
import { clearSharedEncThumbs } from "./host/enc-thumbs.js";
import { disposeSharedClipEngine } from "./host/clip-web.js";
import { disposeSharedImageVectorStore } from "./host/image-vectors.js";
import { createDocCache } from "./host/doc-cache.js";
import { createParseStore } from "./host/parse-store.js";
import { bindPieceSheets, pieceLoadAll, pieceLog, piecePreloadCss } from "./piece-loader.js";
import { createPdfTables } from "./host/pdf-tables.js";
import { PDF_TABLES_CAPABILITIES } from "./model/pdf-capabilities.js";
import { createAiTools, installAiMeta, installAiTools } from "./model/ai-tools.js";
import { createThumbnailCache } from "./model/boards-index.js";
import { boardBounds, createPublicApi, emitPublicEvent, fitThumbSize, installPublicApi, thumbStroke, uninstallPublicApi } from "./model/public-api.js";
import { motionAllowed, motionProfile, resolveMotion } from "./view/motion.js";
import { createShowStash, pickCameraMount, resolveRegionTarget } from "./view/region-open.js";
import { tooltipDelay } from "./view/tooltip.js";
import { mountOutlineRegion, OUTLINE_TOAST, outlineToast, pageToast } from "./view/region-outline.js";
import {
  autoEligibility,
  BLOCK_CONTAINER_SELECTOR,
  blockContainerUid,
  diagramsWithin,
  diagramUidFromLocation,
  enhancedUidGuardCss,
  embedBoardUid,
  embedOwnerUid,
  embedScope,
  findDiagramUidFromEl,
  isDiagramString,
  NATIVE_HIDDEN_CLASS,
  OUTLINE_NATIVE_CLASS,
  PREPAINT_STYLE_ID,
  REF_BUTTON_SELECTOR,
  readEnhanced,
  readEnhancedUidCache,
  routeLeftZoomedDiagram,
  storedLayoutIn,
  writeEnhancedUidCache,
} from "./discovery.js";
import { guardCallback } from "./guard.js";
import { createAtlasShell, FORCED_FULLSCREEN_MS } from "./atlas-shell.js";
import { staleBoardKeys } from "./model/board-delete.js";
import { applyJump, createBoardHistory, jumpDest, jumpPlan } from "./model/board-history.js";
import { createSurfaceRoute, surfaceEntryOf } from "./model/surface-route.js";
import { createNavGuard, routeOfHash } from "./model/nav-guard.js";
import { BOARD_PULL, boardFromMemory, boardFromPull, LINK_DRAG_PX, LINK_HOVER_MS, LINK_PULSE_CLASS, LINK_PULSE_MS, linkOf, linkPlan, plainPrimary } from "./model/board-link.js";
import { createBoardWarm, warmPrefetch } from "./board-warm.js";
import { createPacer, planConvertAll, planConvertOne } from "./model/convert-all.js";
import { runConvertAll } from "./model/convert-run.js";
import { childBoards, shortcutPlace, snapPreview } from "./model/shortcut.js";
import { createConvertDialog } from "./view/convert-dialog.js";
import { createSyncHold } from "./host/sync-hold.js";

// Plexus reads through the host cache when it has one; Roam's global pull is left as Roam made it.
function pullVia(host, pattern, entity) {
  if (typeof host?.pull === "function") return host.pull(pattern, entity);
  return host?.api?.data?.pull?.(pattern, entity) ?? null;
}
import { bindErrorStats, defaultSpeedFlags, bindSpeedFlagSource, bindStyleMarkerRescan, clearErrorStats, clearStyleMarker, normalizeSetting, noteSpeedFlags, notedSpeedFlags, onSettingsChange, parseSpeedFlags, readSettings, refreshIntegrations, SETTING_IDS, styleSheetCount } from "./settings.js";
import { applyPdfReaderDark, pdfReaderDarkOn } from "./view/pdf-reader-dark.js";
import { sampleRoam } from "./view/theme-follow.js";
import { highlighter, highlighterJob, INTEGRATION_EVENTS } from "./model/detect.js";
import { createPerfLog, hasLiveCard, perfNow } from "./perf-log.js";
import { checkBuiltins } from "./builtin-check.js";
import { createExtNames } from "./ext-names.js";
import { createSlowLog } from "./slow-log.js";
import { createSpeedLedger } from "./speed-ledger.js";
import { displayFrameMs } from "./frame-clock.js";
import { createShiftWatch } from "./view/shift-watch.js";
import { SIDEBAR_PDF_CLASS, sidebarPdfDirty, syncSidebarPdf } from "./view/sidebar-pdf.js";

// Roam reports `extension.version` as "DEV" for URL / local developer installs,
// so the toolbar badge is stamped from package.json first.
export const PACKAGE_VERSION = pkg.version;

export const RECONCILE_INTERVAL_MS = 400;
// A uid already classified as not enhanced is not pulled again for about 30s.
// An enhance command, or hashchange/popstate, clears that classification.
const NEGATIVE_TTL_MS = 30000;
// R6 N1-d: the extension setting that holds hand-arranged Atlas page levels (JSON, keyed by graph, then level).
const ARRANGED_SETTING = "atlas-arranged";
// SW5-C: the All diagrams prewarm (and every other idle read the Atlas controller asks for) waits until no board has
// opened for this long. A cold open of a big board settles for seconds; the prewarm's first read is one long query.
export const ATLAS_QUIET_MS = 3500;

// SW5-C: an idle for the Atlas controller. While a board opened less than `quietMs` ago it waits (a timer that looks
// again when the quiet would end, so a later open pushes it back), then asks `idle` for the slice. With the Atlas open
// (`open()` true) it asks at once. Returns cancel().
export function createQuietIdle({ idle, quietMs = ATLAS_QUIET_MS, busyAt = () => -Infinity, open = () => false, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  return (fn) => {
    let cancelled = false;
    let inner = null;
    let timer = null;
    const arm = () => {
      timer = null;
      if (cancelled) return;
      let isOpen = false;
      try { isOpen = open() === true; } catch { isOpen = false; }
      let since = -Infinity;
      try { since = Number(busyAt()); } catch { since = -Infinity; }
      const wait = isOpen || !Number.isFinite(since) ? 0 : quietMs - (now() - since);
      if (wait > 0) {
        timer = setTimer(arm, Math.ceil(wait));
        try { timer?.unref?.(); } catch { /* fake timer */ }
        return;
      }
      inner = idle(fn);
    };
    arm();
    return () => {
      cancelled = true;
      if (timer != null) { try { clearTimer(timer); } catch { /* gone */ } timer = null; }
      if (typeof inner === "function") { try { inner(); } catch { /* gone */ } }
      inner = null;
    };
  };
}
const MOUNT_BACKOFF_MS = [5000, 30000];
// FAST-5. Navigation keeps this many canvases, off the document, per window.
const KEEP_ALIVE_CAP = 2;
const KEEP_ALIVE_MS = 300000;
// An external openBlock/openPage is noted for this long. A later in-place crumb must not be thrown away by a stale note.
const EXTERNAL_NAV_MS = 2000;
// A pooled board past this many items comes back behind its snapshot (navigate).
const BRIDGE_MIN_ITEMS = 400;
const LEGACY_METADATA_PAGE = "plexus-diagram/metadata";
const TITLE_PANEL_CLASS = "rm-diagram-title-panel";
const NEW_BOARD_STRING = "{{[[diagram]]:Untitled board}}";
const AUTO_PATTERN = "[:block/props {(limit :block/children nil) [:block/props]}]";
const CONVERT_LABEL = "Open as Plexus board";
const CONVERT_TITLE = "Imports this diagram's shapes and arrows into a Plexus board. Plexus Diagram: Restore native diagram gives it back.";
const ANCESTORS_PATTERN = "[:block/uid :block/string :block/props {:block/page [:block/uid :node/title :log/id]} {:block/parents [:block/uid :block/string :block/props :node/title :log/id {:block/parents [:db/id]} {(limit :block/children 20) [:block/uid :block/string :block/order :block/props]}]}]";
const boardTitle = (s, resolve) => boardLabel(s, resolve);
const currentUid = (rec) => rec.crumbs[rec.crumbs.length - 1].uid;

function crumbCopy(list) {
  return (list || []).map((c) => ({
    uid: c.uid,
    title: c.title,
    ...(c.color ? { color: c.color } : {}),
    ...(c.placeholderTitle ? { placeholderTitle: c.placeholderTitle } : {}),
    ...(c.via ? { via: c.via } : {}),
  }));
}

// Warm-memory-only preview for ancestor crumb hover (zero Roam reads).
export function warmBoardPreviewFrom(uid, { atlasIndex = null, cardCache = null } = {}) {
  if (!uid) return null;
  const warmBlockString = (id) => {
    if (!id) return null;
    try {
      const b = cardCache?.blockOf?.(id);
      if (typeof b?.[":block/string"] === "string") return b[":block/string"];
      if (typeof b?.string === "string") return b.string;
    } catch { /* cache miss */ }
    try {
      const e = atlasIndex?.get?.(id);
      if (e) {
        if (typeof e.title === "string" && e.title) return e.title;
        if (typeof e.string === "string" && e.string) return e.string;
      }
    } catch { /* atlas not built */ }
    return null;
  };
  const warmTitle = (rawString) => {
    const resolved = boardTitle(rawString, warmBlockString);
    if (resolved !== UNTITLED_BOARD) return resolved;
    return parseBoardTitle(rawString) || UNTITLED_BOARD;
  };
  try {
    const entry = atlasIndex?.get?.(uid) || null;
    if (entry) {
      const title = entry.title || (entry.string ? warmTitle(entry.string) : "") || UNTITLED_BOARD;
      return { title, cards: entry.cards, boards: entry.boards, mini: entry.mini || null };
    }
  } catch { /* atlas not built */ }
  try {
    const block = cardCache?.blockOf?.(uid) || null;
    if (block?.[":block/uid"]) {
      const title = warmTitle(block[":block/string"]);
      // R7 A2: the Delete dialog's rule (model/board-counts.js).
      const kids = Array.isArray(block[":block/children"]) ? block[":block/children"] : null;
      const boards = kids ? kids.filter((k) => itemKind(k) === "board").length : 0;
      return { title, cards: kids ? countCards(kids) : null, boards, mini: null };
    }
  } catch { /* cache miss */ }
  return null;
}

export function shortcutFaceFrom(uid, { atlasIndex = null, cardCache = null, snapStore = null } = {}) {
  const base = warmBoardPreviewFrom(uid, { atlasIndex, cardCache });
  let entry = null;
  try { entry = atlasIndex?.get?.(uid) || null; } catch { entry = null; }
  let snap = null;
  try { snap = snapStore?.peek?.(uid) || null; } catch { snap = null; }
  if (!base && !snap) return null;
  let parentTitle = "";
  let kids = [];
  if (entry) {
    try { parentTitle = entry.parent ? (atlasIndex.get(entry.parent)?.title || "") : ""; } catch { parentTitle = ""; }
    try { kids = childBoards(atlasIndex.entries?.() || [], uid); } catch { kids = []; }
  }
  const fromSnap = snap ? snapPreview(snap) : null;
  return {
    title: base?.title || "",
    cards: base?.cards ?? (fromSnap ? fromSnap.count : null),
    boards: base?.boards ?? kids.length,
    place: shortcutPlace({ pageTitle: entry?.pageTitle || "", parentTitle }),
    kids,
    mini: fromSnap && !fromSnap.empty ? fromSnap : (base?.mini || null),
    fromSnap: Boolean(fromSnap && !fromSnap.empty),
  };
}

function sameTrail(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i].uid !== b[i].uid) return false;
  return true;
}

// classList.add/remove of a token that is already in the right state still writes the
// attribute in Roam, so a 400 ms reconcile was mutating every diagram's class.
function setClassToken(el, name, on) {
  const list = el?.classList;
  if (!list || typeof list.contains !== "function" || !name) return;
  const has = Boolean(list.contains(name));
  if (on) { if (!has) list.add(name); }
  else if (has) list.remove(name);
}

function cameraOf(rec) {
  try {
    const v = rec.view?.viewport?.();
    if (v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.zoom) && v.zoom > 0) {
      return { x: v.x, y: v.y, zoom: v.zoom };
    }
  } catch { /* the view has no camera */ }
  return null;
}

function shot(rec) {
  return { crumbs: crumbCopy(rec.crumbs), vp: cameraOf(rec) };
}
const PARENTS_QUERY = "[:find ?u ?s :in $ ?uid :where [?b :block/uid ?uid] [?b :block/parents ?p] [?p :block/uid ?u] [?p :block/string ?s]]";

function graphFromHash(hash = globalThis.location?.hash || "") {
  const match = String(hash).match(/#\/app\/([^/]+)/);
  return match ? match[1] : "unknown";
}

function pulledString(node) {
  return String(node?.[":block/string"] ?? node?.string ?? "");
}

function pulledChildren(node) {
  return node?.[":block/children"] ?? node?.children ?? [];
}

function hasMigratedMark(node) {
  for (const child of pulledChildren(node)) {
    if (/^migrated::\s*2\b/i.test(pulledString(child).trim()) || hasMigratedMark(child)) return true;
  }
  return false;
}

function uidFromLegacyString(value) {
  const token = String(value).trim().split(/\s+/)[0] || "";
  const bare = token.replace(/^(\(\(|\[\[)/, "").replace(/(\)\)|\]\])$/, "");
  return /^[\w-]{6,}$/.test(bare) ? bare : null;
}

// 0.6 boards live in [[plexus-diagram/metadata]] -> `enhanced::` -> <boardUid>. Read once at load.
export function readLegacyEnhanced(host) {
  const out = new Set();
  try {
    const pageUid = host.pageUid?.(LEGACY_METADATA_PAGE);
    if (!pageUid) return out;
    const tree = pullVia(host, "[:block/uid :block/string {(limit :block/children nil) ...}]", [":block/uid", pageUid]);
    const list = pulledChildren(tree).find((child) => /^enhanced::/i.test(pulledString(child).trim()));
    for (const entry of pulledChildren(list)) {
      const uid = uidFromLegacyString(pulledString(entry));
      if (uid && !hasMigratedMark(entry)) out.add(uid);
    }
  } catch (error) {
    console.warn("[plexus-diagram] Could not read the 0.6 enhanced list", error);
  }
  return out;
}

function isMobile(extensionAPI) {
  const flag = extensionAPI?.platform?.isMobile;
  return typeof flag === "function" ? Boolean(flag.call(extensionAPI.platform)) : Boolean(flag);
}

export async function installPlexusDiagram({
  extensionAPI,
  lifecycle,
  version,
  mountView,
  host: injectedHost,
  acquireSession: injectedAcquire,
  storage = globalThis.localStorage,
  cardSweep: cardSweepOpts = null,
}) {
  const doc = globalThis.document;
  const win = globalThis.window ?? globalThis;
  const badge = PACKAGE_VERSION || version || "DEV";
  // First disposer runs last. A why popover sits on document.body, outside every mount.
  lifecycle.add(() => {
    try { closeOpenWhyPopovers(); } catch { /* already gone */ }
    const nodes = doc?.querySelectorAll?.("[class*='pxd-']");
    const roots = [doc?.documentElement, doc?.body, doc?.head].filter(Boolean);
    const anchors = [".roam-app", ".roam-body", "#app"].map((sel) => { try { return doc?.querySelector?.(sel); } catch { return null; } }).filter(Boolean);
    // Plexus did not create html, body, head, or anything that holds the Roam app: strip our marks, never remove.
    const isHostNode = (el) => roots.includes(el) || anchors.some((anchor) => anchor === el || el.contains?.(anchor));
    for (const el of [...(nodes || [])]) {
      try {
        const classes = String(el.getAttribute?.("class") ?? el.className ?? "").split(/\s+/).filter(Boolean);
        // A Roam node (a second diagram in an embed) only carries our marker classes. React owns the node.
        if (isHostNode(el) || classes.some((name) => /^(rm-|roam-)/.test(name))) {
          for (const name of classes) if (name.startsWith("pxd-")) el.classList.remove(name);
          for (const attr of Array.from(el.attributes || [], (a) => a.name)) if (attr.startsWith("data-pxd-")) el.removeAttribute(attr);
        } else {
          el.remove();
        }
      } catch { /* already gone */ }
    }
  });

  if (!injectedHost) injectedHost = createHost();
  if (!injectedAcquire) injectedAcquire = acquireSessionDefault;
  if (!mountView) mountView = mountBoardView;
  const host = injectedHost;
  const acquireSession = injectedAcquire;
  // Registered early so it runs after the views and sessions let go: held split watches and their timers go at
  // unload instead of SPLIT_HOLD_MS later.
  lifecycle.add(() => host.dispose?.());
  const perfLog = createPerfLog();
  perfLog.bind(host.stats);
  const shiftWatch = createShiftWatch();
  // One capture-phase drag listener for the extension, not one per board (FAST-1 listener budget).
  const sidebarDrag = doc ? createSidebarDrag({ doc, host }) : null;
  if (sidebarDrag) lifecycle.add(() => sidebarDrag.dispose());
  // Same graph string the viewport store uses. host.graph wins when a test or host sets it.
  const graphKey = () => {
    if (typeof host.graph === "string" && host.graph) return host.graph;
    try {
      const match = /#\/app\/([^/?#]+)/.exec(String(globalThis.location?.hash || ""));
      if (match) return decodeURIComponent(match[1]);
    } catch { /* the hash is not a graph name */ }
    return graphFromHash();
  };
  const sketchStore = createSketchStore({
    storage,
    graph: graphKey,
    enabled: () => notedSpeedFlags().sketch !== false,
  });
  const sketchTimers = new Map();
  const sketchHandoffs = new Map();
  const snapTimers = new Map(); // rec -> settle timer
  const snapJobs = new Map(); // rec -> cancel of a capture in parts (P8 U2)
  const snapParts = new Map(); // rec -> the parts of that capture once it started
  const SNAP_SETTLE_MS = 1000;
  const SNAP_WARM_WAIT_MS = 50;
  // PXD-20 (speed flag warmWait). On a cold start the warm read (IndexedDB open, up to 20 boards parsed) often missed
  // the 50 ms: the board then mounted live in one ~1 s task with no snapshot paint. Wait up to this long instead; the
  // read resolves at once when the store is empty, so a board with no snapshot waits only as long as the read.
  const SNAP_WARM_WAIT_LONG_MS = 800;
  const openPerf = { lastOpen: null, opens: [] };
  const QUERY_NUDGE_DELAY_MS = 4000;

  let settings = readSettings(extensionAPI);
  const syncPdfReaderDark = () => {
    let background = "";
    // WS9: background only. The full sample probes every page ref and border (625 ms forced style on a big page).
    try { background = sampleRoam(doc, { backgroundOnly: true }).background; } catch { background = ""; }
    applyPdfReaderDark(doc, active() && pdfReaderDarkOn(settings[SETTING_IDS.pdfReaderDark], doc, background));
  };
  // Hidden speed-flags. The panel never lists this id, so the next gate re-reads the store.
  bindSpeedFlagSource(() => {
    try { return extensionAPI?.settings?.get?.(SETTING_IDS.speedFlags); }
    catch { return null; }
  });
  lifecycle.add(() => bindSpeedFlagSource(null));
  // INSTANT-1. Board open snapshots: own IndexedDB database, warmed into memory at install.
  // Created after the speed flags are bound, so the warm read sees this install's flags.
  const snapStore = createBoardSnapStore({
    indexedDB: win.indexedDB ?? globalThis.indexedDB,
    graph: graphKey,
    enabled: () => notedSpeedFlags().snapshot !== false,
  });
  // P9. Stored board models for the trusted open (same database, own keys).
  const modelStore = createModelStore({
    indexedDB: win.indexedDB ?? globalThis.indexedDB,
    graph: graphKey,
    enabled: () => notedSpeedFlags().trustSnapshot !== false && notedSpeedFlags().snapshot !== false,
  });
  try { host.useModelStore?.(modelStore); } catch { /* a host without stored models */ }
  const speedFlags = () => notedSpeedFlags();
  // N4: the browser's Back and Forward (and a mouse's back button) through boards opened in place.
  const boardHistory = createBoardHistory({
    history: win.history ?? null,
    href: () => win.location?.href ?? globalThis.location?.href ?? "",
    hash: () => win.location?.hash ?? globalThis.location?.hash ?? "",
    enabled: () => speedFlags().inPlaceHistory !== false,
  });
  let historySeq = 0;
  // R6 F1b S2: the surface's history entries and its memory across a reload (model/surface-route.js).
  let sessionStore = null;
  try { sessionStore = win.sessionStorage ?? null; } catch { sessionStore = null; }
  const surfaceRoute = createSurfaceRoute({
    history: win.history ?? null,
    href: () => win.location?.href ?? globalThis.location?.href ?? "",
    hash: () => win.location?.hash ?? globalThis.location?.hash ?? "",
    session: sessionStore,
    local: storage,
    graph: () => graphFromHash(win.location?.hash || ""),
  });
  // The open surface: { kind: "own" | "flip", rec, hash, box, anchor, under, before }. null when closed.
  let surface = null;
  // NAV-1: the route guard (model/nav-guard.js, made at install) and the end of a leave to the route on screen.
  let navGuard = null;
  let navLeaveUntil = 0;
  // A restore waits for Roam's article (a reload); null once tried.
  let surfaceRestore = null;
  let surfaceRestoreUntil = 0;
  // A Back across a Roam route onto a surface entry (Q1): the restore is that entry's step (no new entry), and the board
  // lives on the page Roam is drawing, so its own mount is awaited even before it exists. null: not known yet.
  let surfaceRestoreStep = false;
  let surfaceRestoreHosted = null;
  // A leave for a Roam page closed the surface: a landing on its entry in this window does not reopen it.
  let surfaceQuietUntil = 0;
  // The hash the main window was last drawn for. A popstate onto another hash lands across a route: the DOM still shows
  // the page being left, so its mounts are not candidates for the surface (they go when Roam draws the landing page).
  let drawnHash = null;
  // R7 F1: the board a Roam link opened on the surface ({ uid }), so its Back names the page; null after any other open.
  let linkOpened = null;
  bindBgBudgetFlag(() => speedFlags().bgBudget !== false);
  bindBgGestureFlag(() => speedFlags().gestureQuiet !== false);
  bindBgGateFlag(() => speedFlags().idleGate !== false);
  // R6 D6.2: the slow-moment log (memory only; "Plexus Diagram: Copy speed report" in the commands sheet).
  // R1-6 (pieceSheets): a lazy piece's CSS goes in an adopted stylesheet, not a <head> child.
  bindPieceSheets(() => notedSpeedFlags().pieceSheets !== false);
  // R1-2 (slowNames): other extensions' names, read once per blob at idle. R1-3: the gesture ledger.
  const extNames = createExtNames({
    win,
    enabled: () => speedFlags().slowNames !== false,
    schedule: (fn) => sharedBgBudget().run(() => { fn(); return true; }, { label: "ext-names", timeout: 4000 }),
  });
  // W7 Q1-2: hitches are counted in the display's own frames (Z1's frame clock; 16.7 ms with hzBudget off).
  const speedLedger = createSpeedLedger({ win, frameMs: displayFrameMs, enabled: () => speedFlags().slowLog !== false });
  const slowLog = createSlowLog({
    win,
    context: (span) => slowContext(span),
    names: extNames,
    ledger: speedLedger,
    builtins: () => checkBuiltins({ g: win, findSources: (snippets) => extNames.findSources(snippets) }),
  });
  // Q1-R 6: the flag is followed live (settings handler and each reconcile pass), not read once at install.
  // The ledger's window listeners and its Event Timing observer are attached at idle (never during install), and its
  // display frame interval is measured there once (R1-3; Z1's frame clock replaces it when merged).
  let ledgerJob = null;
  const syncSlowLog = () => {
    if (speedFlags().slowLog === false) { slowLog.stop(); speedLedger.detach(); return; }
    slowLog.start();
    if (ledgerJob || speedLedger.armed()) return;
    ledgerJob = sharedBgBudget().run(() => {
      ledgerJob = null;
      if (!stopped && speedFlags().slowLog !== false) speedLedger.arm();
      return true;
    }, { label: "ledger-arm", timeout: 5000 });
  };
  syncSlowLog();
  lifecycle.add(() => { ledgerJob?.(); ledgerJob = null; });
  lifecycle.add(() => { slowLog.stop(); speedLedger.detach(); });
  lifecycle.add(() => disposeTopbarCache());
  // Sessions outlive a settings change (they are ref-counted and kept), so they read through this accessor.
  const liveSettings = { get: (id) => settings[id] };
  let stopped = false;
  let closeAddToBoard = () => {};
  let closeCommandSheet = () => {};
  const mounts = new Map(); // native element -> record
  // view -> { rec }: the mount record a view's callbacks act for (callMountView, adoptAlive).
  const viewOwners = new WeakMap();
  const trusted = new Set(); // uids confirmed enhanced by this runtime (command results)
  const portalObservers = new Map(); // portal node -> its own added-nodes observer
  const negativeUntil = new Map(); // uid -> timestamp before which a failed pull is not repeated
  const mountFail = new Map(); // uid -> { n, until } after a thrown mount; not retried every reconcile tick
  const autoCache = new Map(); // uid -> { kind: "virtual" | "convert" | null, at } (auto-enhance decision, one read per TTL)
  const virtualUids = new Set(); // uids shown as a board with no :plexus written yet
  // The Atlas controller (src/atlas-shell.js), made at the end of install. Its lazy parts wait for first use.
  let atlasShell = null;
  // SW5-C: when a board last opened (mounted, stepped into, made); the Atlas idle waits ATLAS_QUIET_MS past it.
  let boardBusyAt = -Infinity;
  const atlasIdle = createQuietIdle({
    idle: (fn) => sharedBgBudget().idle(fn, { timeout: 2000, label: "atlas" }),
    busyAt: () => boardBusyAt,
    open: () => atlasShell?.isOpen?.() === true,
  });
  // Levels section 10: the inline mounts openDiagram navigated away from, until the one-shot would have expired.
  // onNavigate puts none of them in full screen where it stands.
  const leaving = new WeakMap();
  const convertButtons = new Map(); // native element -> { el, uid }
  const legacyUids = readLegacyEnhanced(host);
  const guardUids = new Set([...readEnhancedUidCache(storage), ...legacyUids]);
  const discoveredBoards = new Set(); // enhanced (plexus.v === 2) boards found in the graph by the card sweep
  const scannedBoards = new Set(); // bracketless {{diagram}} enhanced boards found off-thread by scanDiagramUids
  const sweepBoardUids = () => (discoveredBoards.size || scannedBoards.size
    ? new Set([...guardUids, ...discoveredBoards, ...scannedBoards])
    : guardUids);
  const discoverBoards = () => {
    let found = null;
    try {
      if (typeof host.listEnhancedBoardUids === "function") {
        found = host.listEnhancedBoardUids();
      } else if (typeof host.listDiagramBlocks === "function") {
        const rows = host.listDiagramBlocks();
        if (Array.isArray(rows)) {
          found = rows
            .filter((row) => isDiagramString(row?.[":block/string"]) && readPlexus(row?.[":block/props"])?.v === 2)
            .map((row) => row?.[":block/uid"])
            .filter((uid) => typeof uid === "string" && uid);
        }
      }
    } catch { found = null; }
    if (!Array.isArray(found)) return;
    discoveredBoards.clear();
    for (const uid of found) {
      if (typeof uid === "string" && uid) discoveredBoards.add(uid);
    }
  };
  let scannedExtraDone = false;
  const scanExtraBoardsOnce = () => {
    if (scannedExtraDone || stopped || !active() || typeof host.scanDiagramUids !== "function") return;
    scannedExtraDone = true;
    Promise.resolve(host.scanDiagramUids()).then((uids) => {
      if (stopped || !active() || !Array.isArray(uids) || !uids.length) return;
      const known = sweepBoardUids();
      const extra = uids.filter((uid) => typeof uid === "string" && uid && !known.has(uid));
      if (!extra.length) return;
      const cancel = sharedBgBudget().idle(() => {
        if (stopped || !active()) return;
        let rows = null;
        try {
          rows = typeof host.pullMany === "function" ? host.pullMany("[:block/uid :block/string :block/props]", extra) : null;
        } catch { rows = null; }
        if (!Array.isArray(rows)) return;
        let added = false;
        for (const row of rows) {
          const uid = row?.[":block/uid"];
          if (typeof uid !== "string" || !uid) continue;
          if (!isDiagramString(row?.[":block/string"])) continue;
          if (readPlexus(row?.[":block/props"])?.v !== 2) continue;
          if (!scannedBoards.has(uid)) {
            scannedBoards.add(uid);
            added = true;
          }
        }
        if (added) cardSweep.start();
      }, { timeout: 5000, label: "cards-extra" });
      lifecycle.add(cancel);
    }).catch(() => { /* off-thread scan optional */ });
  };
  let guardStyle = null;
  // RF-3: relation chips under connection blocks Roam renders outside a board. Fed by the same mutation observer.
  const relChips = createRelChips({ doc, win, host, graph: () => host.graph || graphFromHash(), openNested: (boardUid, edgeUid) => openNestedConnection(boardUid, edgeUid) });
  const cardCache = createCardCache();
  const boardChips = createBoardChips({ doc, cache: cardCache });
  const pageUidByTitle = new Map();
  const previewBoards = new Map(); // board uid -> built board for the chip hover popover; dropped when that board changes
  // API-C: finished thumbnails by board, width and border colour, checked by the board's stamp. At most 32.
  const thumbs = createThumbnailCache({
    stamp: (uid) => host.boardStamp?.(uid) ?? null,
    draw: (uid, maxWidth) => drawThumbnail(uid, maxWidth),
    stroke: () => borderStroke(),
  });
  let publicEmit = () => {};
  const pageTarget = (title) => {
    if (pageUidByTitle.has(title)) return pageUidByTitle.get(title);
    let target = "";
    try { target = host.pageUid?.(title) || ""; } catch { target = ""; }
    if (target) pageUidByTitle.set(title, target);
    return target;
  };
  // W1-2 (patchListeners): a publish that changed a few cards rewrites only those cards' cache entries.
  const cardNoter = createCardNoter({ cache: cardCache, pageUid: pageTarget });
  // F1a-4: `memo` false for a board that is only swept (not shown): its cards are written in full and the noter keeps
  // nothing of it.
  const noteCards = (board, { memo = true } = {}) => {
    if (!board?.uid || !board.items) return;
    const title = board.title || parseBoardTitle(board.string) || "";
    cardNoter.note(board, title, { patch: speedFlags().patchListeners !== false, memo });
    previewBoards.delete(board.uid);
  };
  const cardChips = createCardChips({
    doc,
    cache: cardCache,
    enabled: () => settings[SETTING_IDS.cardChips] !== false,
    pageUid: () => openPageUid(),
    // R6 S2 (coveredChips): the main page's outline under a full-screen board gets its chips when the board leaves.
    covered: (article) => speedFlags().coveredChips !== false && hasBodyState(doc?.body, BODY_FULLSCREEN)
      && Boolean(article?.closest?.(".roam-main")),
    onOpen: ({ boardUid, cardUid, sidebar }) => { void openPublic(boardUid, { card: cardUid, sidebar }); },
    onPreview: ({ boardUid, cardUid }) => chipPreview(boardUid, cardUid),
    // N2: +N lists the boards the chips do not show.
    onMore: ({ blockUid, boards, anchor }) => {
      const rows = (boards || []).map((boardUid) => ({ boardUid, cardUid: cardCache.cardOn?.(boardUid, blockUid) || blockUid, title: cardCache.titleOf?.(boardUid) }));
      chooseBoard({ rows, anchor, heading: "Also on", onPick: (row) => { void openPublic(row.boardUid, { card: row.cardUid }); } });
    },
  });
  // N2: the board shown in the main window (full screen or zoomed), at its current nested level.
  function mainBoardUid() {
    const onSurface = surfaceUid();
    if (onSurface) return onSurface;
    const zoomed = diagramUidFromLocation();
    for (const rec of mounts.values()) {
      if (isSecondaryMount(rec) || !(rec.fullscreen || (zoomed && rec.uid === zoomed))) continue;
      try { return currentUid(rec) || ""; } catch { return ""; }
    }
    return "";
  }
  // N2: one chooser for "Show on board" and +N. Everything it shows is in memory already: the Atlas recents and
  // visit times, the board on screen, the Atlas index's titles and thumbnails when the index was built. No reads.
  function chooseBoard({ rows, anchor, heading, onPick }) {
    const index = atlasShell?.built?.() ? atlasShell.index() : null;
    const entry = (uid) => { try { return index?.get?.(uid) || null; } catch { return null; } };
    const filled = (rows || []).map((row) => ({
      ...row,
      title: row.title || entry(row.boardUid)?.title || cardCache.titleOf?.(row.boardUid) || "",
      pageTitle: row.pageTitle || entry(row.boardUid)?.pageTitle || "",
    }));
    const ordered = orderBoardChoices(filled, {
      recent: atlasShell?.recent?.() || [],
      visited: atlasShell?.visited?.() || {},
      current: mainBoardUid(),
    });
    openChooser?.close?.();
    const handle = openBoardChooser({
      doc, anchor, rows: ordered, heading, onPick,
      thumb: (row) => entry(row.boardUid)?.mini || null,
      onClose: () => { if (openChooser === handle) openChooser = null; },
    });
    openChooser = handle || null;
    return handle;
  }
  // The chooser open now, if any: closed on a route change and on unload (it lives on document.body).
  let openChooser = null;
  const closeChooser = () => { const c = openChooser; openChooser = null; try { c?.close?.(); } catch { /* gone */ } };
  lifecycle.add(closeChooser);
  // N2: where a block context menu was opened, so the chooser opens there. The block's own element first.
  function blockAnchor(uid) {
    try {
      const node = uid && /^[\w-]+$/.test(uid) ? doc.querySelector?.(`.roam-block[id$="-${uid}"], textarea[id$="-${uid}"]`) : null;
      const rect = node?.getBoundingClientRect?.();
      if (rect && (rect.width || rect.height)) return rect;
    } catch { /* no element */ }
    return null;
  }
  // A zoomed block on a board page keeps Roam's outline. The chip opens that board.
  const zoomChip = createZoomChip({
    doc,
    readTarget: () => {
      const uid = diagramUidFromLocation();
      if (!uid) return null;
      return zoomBoardTarget(uid, {
        parentOf: (id) => {
          try { return host.blockLocation?.(id) ?? null; } catch { return null; }
        },
        isDiagram: (id) => {
          try { return isDiagramString(host.blockString?.(id)); } catch { return false; }
        },
        isSection: (id) => {
          let props = null;
          try { props = host.pullProps?.(id); } catch { props = null; }
          return props?.plexus?.type === "section";
        },
        blockString: (id) => {
          try { return host.blockString?.(id) || ""; } catch { return ""; }
        },
      });
    },
    onOpen: (target) => { openZoomedCard(target); },
  });
  // FAST-4. Chip hovers, crumbs, nested boards, and known refs share this warm. FAST-9 gates it with `enabled`.
  const schedulePrefetch = createPrefetch({
    doc,
    cache: cardCache,
    warm: (uid) => host.prefetchBoard?.(uid),
    isWarm: (uid) => host.prefetchBoard?.warm?.(uid) === true,
    refBoards: (uid) => host.prefetchBoard?.refBoards?.(uid) || [],
    pageBoards: (title) => host.prefetchBoard?.pageBoards?.(title) || [],
    enabled: () => speedFlags().prefetch !== false,
  });
  const publishCards = (board) => {
    if (board) {
      relChips.noteBoard(board);
      noteCards(board);
      const targets = [];
      for (const item of board.items?.values?.() || []) {
        if (item?.type === "card" && item.target?.kind === "block" && item.target.uid) targets.push(item.target.uid);
      }
      boardChips.scanUids(targets);
    } else {
      boardChips.scan(doc?.body);
    }
    cardChips.scan(doc?.body);
    relChips.scan(doc?.body);
  };
  let resurfaceRows = [];
  let resurfaceAt = 0;
  const resurfaceList = () => {
    if (resurfaceRows.length && Date.now() - resurfaceAt < 60000) return resurfaceRows;
    const entries = cardCache.entries();
    const uids = [...new Set(entries.map((row) => row.uid).filter(Boolean))];
    if (!uids.length) {
      resurfaceRows = [];
      return resurfaceRows;
    }
    let times = [];
    try {
      times = uids.length && typeof host.q === "function"
        ? host.q("[:find ?u ?t ?s :in $ [?u ...] :where [?e :block/uid ?u] [?e :create/time ?t] [?e :block/string ?s]]", uids) || []
        : [];
    } catch {
      times = [];
    }
    const byUid = new Map(times.map((row) => [row[0], row]));
    resurfaceRows = [];
    for (const row of entries) {
      const hit = byUid.get(row.uid);
      if (!hit || !Number.isFinite(hit[1])) continue;
      const line = String(hit[2] || "Card").split("\n")[0].slice(0, 80);
      resurfaceRows.push({ ...row, time: hit[1], title: `${line} · ${row.title}` });
    }
    resurfaceAt = Date.now();
    return resurfaceRows;
  };
  const resurface = createResurface({
    doc,
    pageTitle: () => doc?.querySelector?.("h1.rm-title-display")?.textContent || "",
    intervals: () => settings[SETTING_IDS.resurfaceIntervals] || "7,30,90,365",
    rows: resurfaceList,
    onOpen: ({ boardUid, cardUid }) => { void openPublic(boardUid, { card: cardUid }); },
  });
  lifecycle.add(() => relChips.dispose());
  lifecycle.add(() => boardChips.dispose());
  lifecycle.add(onBodyState(doc?.body, (name, on) => { if (name === BODY_FULLSCREEN && !on) cardChips.resume(); }));
  lifecycle.add(() => cardChips.dispose());
  lifecycle.add(() => zoomChip.drop());
  lifecycle.add(() => schedulePrefetch.dispose());
  lifecycle.add(() => resurface.dispose());
  // Inline ((trailUid)) strips. The map is filled by scanTrails; unload drops every one.
  const trailStrips = new Map();
  const trailMiss = new Map();
  lifecycle.add(() => dropAllTrailStrips());
  const editSeen = new Map();
  lifecycle.add(() => previewBoards.clear());
  lifecycle.add(() => clearPinnedToast());
  lifecycle.add(() => resetSharedBgBudget());
  lifecycle.add(() => resetSharedFrameClock());
  lifecycle.add(() => resetSharedTaskProbe());
  let cacheLoadMs = null;
  // A board that left the enhanced set or was deleted takes its chips with it.
  const dropBoardCards = (uid) => {
    if (!uid) return;
    cardCache.setBoard(uid, "", []);
    cardNoter.forget(uid);
    previewBoards.delete(uid);
    editSeen.delete(uid);
    boardChips.scan(doc?.body);
    cardChips.scan(doc?.body);
  };
  const readCardStamps = (uids) => {
    const next = new Map();
    // PXD-1: one pull_many (6 ms for the PhD graph's 277 boards) instead of an `:in $ [?u ...]` query (84 ms).
    if (typeof host.pullMany === "function") {
      let rows = null;
      try { rows = uids.length ? host.pullMany("[:block/uid :edit/time]", uids) : []; } catch { rows = null; }
      // host.pullMany answers [] on a throw: no rows at all is a failed read, never "every board is gone".
      if (!Array.isArray(rows) || (uids.length && !rows.length)) return next;
      for (const row of rows) {
        const uid = row?.[":block/uid"];
        if (typeof uid === "string") next.set(uid, row[":edit/time"] ?? null);
      }
      // Every uid the pull did not return is gone from the graph (227 of the PhD graph's 277 cached board uids):
      // no board pull for those, ~90 ms each.
      next.gone = new Set(uids.filter((uid) => !next.has(uid)));
      return next;
    }
    let edits = [];
    try {
      edits = uids.length && typeof host.q === "function"
        ? host.q("[:find ?u ?t :in $ [?u ...] :where [?b :block/uid ?u] [?b :edit/time ?t]]", uids) || []
        : [];
    } catch { edits = []; }
    for (const row of edits) {
      if (Array.isArray(row) && row.length >= 2) next.set(row[0], row[1]);
    }
    return next;
  };
  const cardsDue = (uids, next) => uids.filter((uid) => !(editSeen.has(uid) && editSeen.get(uid) === (next.has(uid) ? next.get(uid) : null)));
  const boardShown = (uid) => {
    for (const rec of mounts.values()) if (rec.session?.board?.uid === uid) return true;
    return false;
  };
  const pullCards = (uid, next) => {
    let board = null;
    let read = true;
    try {
      // Structure only: skipping refs and stat priming avoids pulling referenced pages on the fallback path.
      const pulled = host.pullBoard?.(uid, { prime: false, skipRefs: true });
      board = pulled ? buildBoard(pulled, { pdfOfPage: (title) => host.pdfOfPage?.(title) }) : null;
    } catch { board = null; read = false; }
    // The stamp is remembered only after a pull that did not throw, so a failed read is tried again.
    if (read) editSeen.set(uid, next.has(uid) ? next.get(uid) : null);
    previewBoards.delete(uid);
    if (board?.uid) noteCards(board, { memo: boardShown(board.uid) });
    else cardCache.setBoard(uid, "", []);
  };
  const finishCards = (started) => {
    for (const rec of mounts.values()) {
      if (rec.session?.board) noteCards(rec.session.board);
    }
    if (cacheLoadMs == null) cacheLoadMs = Date.now() - started;
    boardChips.scan(doc?.body);
    cardChips.scan(doc?.body);
    scanExtraBoardsOnce();
  };
  // E3-B: never run card-cache sweep slices while a board is opening, navigating into a board, running open slices,
  // or while a board gesture is held.
  let mountingDepth = 0;
  const pendingOpens = new Map(); // uid -> expiresAt
  const isBoardOpenPending = () => {
    if (mountingDepth > 0 || sketchHandoffs.size > 0) return true;
    if (pendingOpens.size) {
      const now = Date.now();
      for (const [uid, until] of pendingOpens) {
        if (until <= now) pendingOpens.delete(uid);
      }
      if (pendingOpens.size > 0) return true;
    }
    for (const rec of mounts.values()) {
      if (rec.dormant) continue;
      try { if (rec.view?.openSlicesPending?.() === true) return true; } catch { /* view gone */ }
    }
    return false;
  };
  const shownBoards = () => {
    const shown = new Map(); // uid -> its live board, or null while the mount is not live yet
    for (const rec of mounts.values()) {
      let uid = null;
      try { uid = currentUid(rec); } catch { uid = null; }
      if (!uid) continue;
      const board = rec.session?.board?.uid === uid ? rec.session.board : null;
      if (board || !shown.has(uid)) shown.set(uid, board);
    }
    return shown;
  };
  // PXD-1 + E3-B (speed flag slicedCards): reads only each board's card list (no refs, no card subtrees) in bounded
  // idle slices (12 ms / block cap), starts after first user input or a quiet period, and pauses during board opens
  // and gestures. A board shown in a mount is never pulled: its session publishes its own cards once live.
  const cardSweep = createCardSweep({
    win,
    budget: sharedBgBudget(),
    active: () => active(),
    isBlocked: isBoardOpenPending,
    discoverBoards,
    boardUids: sweepBoardUids,
    editSeen,
    readStamps: readCardStamps,
    shownBoards,
    cardListJob: typeof host.cardListJob === "function"
      ? (uid, opts) => host.cardListJob(uid, { pageUidCache: pageUidByTitle, pagePdfCache: opts?.pagePdfCache })
      : null,
    fallbackPull: pullCards,
    onBoardCards: (uid, res) => {
      previewBoards.delete(uid);
      cardCache.setBoard(uid, res?.title || "", res?.cards || []);
    },
    onBoardGone: (uid) => {
      previewBoards.delete(uid);
      cardCache.setBoard(uid, "", []);
    },
    onLiveBoard: (board) => noteCards(board, { memo: boardShown(board?.uid) }),
    scanChips: () => {
      boardChips.scan(doc?.body);
      cardChips.scan(doc?.body);
    },
    onFinish: finishCards,
    ...(cardSweepOpts && typeof cardSweepOpts === "object" ? cardSweepOpts : {}),
  });
  lifecycle.add(() => { pendingOpens.clear(); cardSweep.dispose(); });
  function refreshCardCache() {
    if (speedFlags().slicedCards === false) {
      const started = Date.now();
      discoverBoards();
      const uids = [...sweepBoardUids()];
      const next = readCardStamps(uids);
      for (const uid of cardsDue(uids, next)) pullCards(uid, next);
      finishCards(started);
      return;
    }
    cardSweep.start();
  }
  function chipPreview(boardUid, cardUid) {
    let board = null;
    for (const rec of mounts.values()) {
      if (rec.session?.board?.uid === boardUid) board = rec.session.board;
    }
    if (!board) board = previewBoards.get(boardUid) || null;
    if (!board) {
      try {
        const pulled = host.pullBoard?.(boardUid, { prime: false });
        board = pulled ? buildBoard(pulled) : null;
      } catch { board = null; }
      if (board) {
        previewBoards.set(boardUid, board);
        while (previewBoards.size > 12) previewBoards.delete(previewBoards.keys().next().value);
      }
    }
    const title = board?.title || cardCache.titleOf(boardUid);
    if (!board) return { title, section: "", svg: null };
    const rects = worldRects(board);
    const ids = [cardUid];
    for (const edge of board.edges.values()) {
      if (edge && edge.valid === false) continue;
      const other = edge.from === cardUid ? edge.to : edge.to === cardUid ? edge.from : "";
      if (!other || ids.includes(other)) continue;
      ids.push(other);
      if (ids.length >= 3) break;
    }
    const items = [];
    for (const id of ids) {
      const rect = rects.get(id);
      if (rect) items.push({ ...rect, hot: id === cardUid });
    }
    // Fix L3: the bounds plus a margin, or the card's outline sat on the very edge, half cut off (read as blank white).
    const bounds = items.length ? boundsOf(items) : null;
    const svg = bounds ? minimapSvg(doc, { v: bounds, items, size: 320, pad: Math.max(8, 0.06 * Math.max(bounds.w, bounds.h)) }) : null;
    let section = "";
    let parent = board.items.get(cardUid)?.parentUid;
    while (parent && parent !== board.uid) {
      const item = board.items.get(parent);
      if (!item) break;
      if (item.type === "section") { section = item.title || ""; break; }
      parent = item.parentUid;
    }
    return { title, section, svg };
  }
  const regionCrops = new Map(); // region button -> its destroy
  const pinPdfDocs = createDocCache();
  let pendingPin = null;
  const showStash = createShowStash();
  let showWhere = "main";
  const viewBoards = new Map();
  const VIEW_BOARD_TTL_MS = 5000;
  let outlineMark = null;
  let toastOff = () => {};
  const say = (message) => {
    toastOff();
    toastOff = outlineToast(doc, message);
  };
  lifecycle.add(() => {
    outlineMark?.destroy?.();
    outlineMark = null;
    toastOff();
    toastOff = () => {};
    for (const drop of [...regionCrops.values()]) drop();
    regionCrops.clear();
    pinPdfDocs.clear();
    closeDiagramDb(win.indexedDB ?? globalThis.indexedDB);
    clearSharedEncThumbs();
    disposeSharedClipEngine();
    disposeSharedImageVectorStore();
    viewBoards.clear();
    pendingPin = null;
    resetCropUrls();
  });

  const active = () => !stopped && settings[SETTING_IDS.enabled] !== false
    && !(settings[SETTING_IDS.disableOnMobile] && isMobile(extensionAPI));
  const syncSidebarPdfGated = () => {
    if (active()) syncSidebarPdf(doc);
    else doc?.documentElement?.classList?.remove?.(SIDEBAR_PDF_CLASS);
  };
  syncPdfReaderDark();

  // Runs last on dispose (disposers unwind in reverse): tear every mount down, restore native Roam.
  lifecycle.add(() => {
    // Q1-R 10: the surface's holder and anchor leave the article and parked boards wake; not closeSurface(), which would
    // forget the stored trail that an extension reload reopens.
    const s = surface;
    surface = null;
    if (s) {
      if (s.rec) s.rec.surface = null;
      for (const r of s.under || []) wakeUnder(r);
      try { s.anchor?.remove(); } catch { /* gone */ }
      try { s.box?.remove(); } catch { /* gone */ }
    }
    for (const native of [...convertButtons.keys()]) dropConvert(native);
    for (const rec of [...mounts.values()]) unmount(rec);
    dropCoverHold(true);
    disposeAlive();
    for (const observer of portalObservers.values()) observer.disconnect();
    portalObservers.clear();
    // Outline copies skipped by consider() carry a mark that no mount owns; clear it so unload leaves nothing.
    for (const el of [...(doc?.querySelectorAll?.(`.${OUTLINE_NATIVE_CLASS}`) || [])]) setClassToken(el, OUTLINE_NATIVE_CLASS, false);
    guardStyle?.remove?.();
    guardStyle = null;
  });

  function syncGuard() {
    if (!doc) return;
    if (!active()) {
      if (guardStyle) guardStyle.textContent = "";
      return;
    }
    if (!guardStyle) {
      guardStyle = doc.getElementById?.(PREPAINT_STYLE_ID) || doc.createElement("style");
      guardStyle.id = PREPAINT_STYLE_ID;
      if (!guardStyle.isConnected) doc.head.appendChild(guardStyle);
    }
    guardStyle.textContent = enhancedUidGuardCss(guardUids);
    try {
      writeEnhancedUidCache(guardUids, storage);
    } catch { /* storage is a cache only */ }
  }

  function markEnhanced(uid) {
    trusted.add(uid);
    guardUids.add(uid);
    negativeUntil.delete(uid);
    autoCache.delete(uid);
    virtualUids.delete(uid);
    syncGuard();
    atlasShell?.touchAll();
  }

  function markNative(uid) {
    trusted.delete(uid);
    legacyUids.delete(uid);
    guardUids.delete(uid);
    autoCache.delete(uid);
    virtualUids.delete(uid);
    syncGuard();
    dropBoardCards(uid);
    atlasShell?.touchAll();
  }

  // Auto-enhance decision for a diagram that is not a v2 board: "virtual", "convert", or null. Read once per TTL.
  function autoKind(uid) {
    if (!uid || settings[SETTING_IDS.autoEnhance] === false) return null;
    const hit = autoCache.get(uid);
    if (hit && Date.now() - hit.at < NEGATIVE_TTL_MS) return hit.kind;
    let kind = null;
    let enhanced = false;
    try {
      const pulled = pullVia(host, AUTO_PATTERN, [":block/uid", uid]);
      const plexus = readPlexus(pulled?.[":block/props"] ?? pulled?.props ?? null);
      enhanced = plexus?.v === 2;
      let nativeNodeCount = 0;
      if (!enhanced && plexus?.native !== true) {
        const nodes = host.pullNative?.(uid)?.[":diagram/nodes"];
        nativeNodeCount = Array.isArray(nodes) ? nodes.length : 0;
      }
      kind = autoEligibility({ plexus, nativeNodeCount, storedLayout: storedLayoutIn(pulled?.[":block/children"]) });
    } catch {
      kind = null;
      enhanced = false;
    }
    autoCache.set(uid, { kind, enhanced, at: Date.now() });
    return kind;
  }

  const virtualOptions = (virtual) => (virtual ? { virtual: true } : {});

  function isBoardEnhanced(uid) {
    if (trusted.has(uid) || legacyUids.has(uid)) return true;
    const until = negativeUntil.get(uid);
    if (until && until > Date.now()) return false;
    const auto = autoCache.get(uid);
    const autoFresh = Boolean(auto && Date.now() - auto.at < NEGATIVE_TTL_MS);
    if (autoFresh && auto.enhanced) {
      trusted.add(uid);
      virtualUids.delete(uid);
      autoCache.delete(uid);
      if (!guardUids.has(uid)) {
        guardUids.add(uid);
        syncGuard();
      }
      return true;
    }
    if (autoFresh && auto.kind === "virtual" && virtualUids.has(uid)) return true;
    // The auto-enhance read already classified this uid. Do not pull :block/props again.
    if (autoFresh && auto.kind !== "virtual") {
      virtualUids.delete(uid);
      negativeUntil.set(uid, Date.now() + NEGATIVE_TTL_MS);
      if (guardUids.has(uid)) {
        guardUids.delete(uid);
        syncGuard();
      }
      return false;
    }
    if (readEnhanced(host.api, uid)) {
      trusted.add(uid);
      virtualUids.delete(uid);
      autoCache.delete(uid);
      if (!guardUids.has(uid)) {
        guardUids.add(uid);
        syncGuard();
      }
      return true;
    }
    if (autoKind(uid) === "virtual") {
      virtualUids.add(uid);
      if (!guardUids.has(uid)) {
        guardUids.add(uid);
        syncGuard();
      }
      return true;
    }
    virtualUids.delete(uid);
    negativeUntil.set(uid, Date.now() + NEGATIVE_TTL_MS);
    if (guardUids.has(uid)) {
      guardUids.delete(uid);
      syncGuard();
    }
    return false;
  }

  function titlePanelOf(native) {
    for (const sibling of native.parentElement?.children || []) {
      if (sibling !== native && sibling.classList?.contains(TITLE_PANEL_CLASS)) return sibling;
    }
    return null;
  }

  function setFullscreen(rec, next) {
    rec.fullscreen = Boolean(next);
    if (rec.fullscreen && !isSecondaryMount(rec)) atlasShell?.noteOpened(currentUid(rec));
    try {
      rec.view?.setFullscreen?.(rec.fullscreen);
    } catch (error) {
      console.warn("[plexus-diagram] setFullscreen failed", error);
    }
    navGuardSync();
  }

  // One pull of :block/parents per board. A miss is not cached: the block may not be loaded yet,
  // and a later open still has to find the path. A truthy pull that is not this block, or a diagram
  // ancestor whose props have not loaded, is the same kind of miss. A structural edit or a route
  // change drops the cache, because either one can reparent a board.
  const pathCache = new Map();
  const hostPageCache = new Map();
  const clearPathCache = () => {
    pathCache.clear();
    hostPageCache.clear();
  };
  function parentsUnloaded(parents) {
    if (!Array.isArray(parents)) return true;
    for (const node of parents) {
      const string = String(node?.[":block/string"] ?? node?.string ?? "");
      if (!isDiagramString(string)) continue;
      const props = node?.[":block/props"] ?? node?.props;
      if (props == null) return true;
    }
    return false;
  }
  function warmPlaceholderFor(uid, { hostPage = null, rawBlock = null } = {}) {
    if (!uid) return "";
    let liveBoard = null;
    for (const rec of mounts.values()) {
      if (rec?.session?.uid === uid && rec.session.board) { liveBoard = rec.session.board; break; }
    }
    if (!liveBoard) {
      for (const pooled of alive.values()) {
        if (pooled?.session?.uid === uid && pooled.session.board) { liveBoard = pooled.session.board; break; }
      }
    }
    let cachedBlock = null;
    try { cachedBlock = cardCache?.blockOf?.(uid) || null; } catch { cachedBlock = null; }
    let mini = null;
    try { mini = atlasShell?.index?.()?.get?.(uid)?.mini || null; } catch { mini = null; }
    const derived = unnamedBoardPlaceholder({
      board: liveBoard,
      rawBlock: cachedBlock || rawBlock || null,
      mini,
      hostPage,
    });
    return derived && !isUntitledBoard(derived) ? derived : "";
  }
  function pathFor(uid) {
    const cached = pathCache.get(uid);
    if (cached) return cached.slice();
    const self = { uid, title: boardTitle(host.blockString?.(uid), (id) => host.blockString?.(id)) };
    let res = null;
    try { res = pullVia(host, ANCESTORS_PATTERN, [":block/uid", uid]); } catch { res = null; }
    const hp = hostPageFromPull(res);
    if (hp) hostPageCache.set(uid, hp);
    const selfPlexus = readPlexus(res?.[":block/props"] ?? res?.props);
    if (typeof selfPlexus?.bgColor === "string" && selfPlexus.bgColor && selfPlexus.bgColor !== "paper") {
      self.color = selfPlexus.bgColor;
    }
    const parents = res?.[":block/parents"];
    if (!res || res[":block/uid"] !== uid || parentsUnloaded(parents)) return [self];
    const path = boardPath(parents, self, (id) => host.blockString?.(id));
    for (const c of path) {
      if (!c.placeholderTitle && isUntitledBoard(c.title)) {
        const ph = warmPlaceholderFor(c.uid, { hostPage: hp });
        if (ph) c.placeholderTitle = ph;
      }
    }
    pathCache.set(uid, path);
    return path.slice();
  }
  function hostPageFor(uid) {
    if (!uid) return null;
    if (!hostPageCache.has(uid)) pathFor(uid);
    return hostPageCache.get(uid) || null;
  }
  // R6 N1-a: the page crumb goes up: a plain click shows the page's level in the map (a daily note: the root, with this
  // board's tile in view), the board's parent place. Cmd/Ctrl-click and the crumb's open icon open the page in Roam
  // (`how` "main"), Shift-click in the right sidebar. With the map off, or when it cannot open, the page opens as before.
  function openHostPage(rec, page, { how = "main" } = {}) {
    const uid = page?.uid;
    if (!uid) return;
    if (how === "sidebar") {
      try { void Promise.resolve(host.openInSidebar?.(uid, "outline")).catch(() => {}); } catch { /* sidebar */ }
      return;
    }
    if (how === "up" && showPageLevel(rec, page)) return;
    // R6 F1b S2: the page under the surface is already there: the surface closes onto it.
    if (rec?.surface && uid === pageUidFromHash(hashNow())) {
      closeSurface();
      return;
    }
    if (rec?.fullscreen && uid === pageUidFromHash(win.location?.hash || "")) {
      setFullscreen(rec, false);
      return;
    }
    try { void Promise.resolve(host.openPage?.(uid)).catch(() => {}); } catch { /* navigation */ }
  }
  function showPageLevel(rec, page) {
    if (!atlasShell || !active() || !rec) return false;
    const level = page?.daily === true || page?.kind === "daily" ? null : (typeof page?.title === "string" && page.title ? page.title : undefined);
    if (level === undefined) return false;
    let focusUid = null;
    try { focusUid = currentUid(rec); } catch { focusUid = null; }
    try {
      atlasShell.hideFinder?.();
      atlasShell.open({ focusUid, level });
    } catch { return false; }
    return atlasShell.isOpen?.() === true;
  }
  // R6 N1-a: the header's Back, in order: the board's own Back stack (a dive, a crumb, a tab); the place the board was
  // opened from (a map level, or the board before a switcher or finder jump) while the route is still this board's;
  // out of full screen to the page. A board inline on its page with no Back stack has nowhere to go: null (hidden).
  const levelName = (t) => {
    const parts = String(t).split("/");
    const nests = parts.length > 1 && !/[\r\n\u2028\u2029]|\[\[|\]\]/.test(t) && parts.every((x) => x && x.trim() === x);
    return nests ? parts[parts.length - 1] : String(t);
  };
  function backPlace(rec) {
    if (!rec || stopped || mounts.get(rec.native) !== rec) return null;
    if (rec.surface) return surfaceBackPlace(rec);
    const top = rec.back?.[rec.back.length - 1];
    const last = top?.crumbs?.[top.crumbs.length - 1];
    if (last) return { kind: "stack", label: `Back to ${last.placeholderTitle || last.title || UNTITLED_BOARD}` };
    if (!rec.fullscreen || isSecondaryMount(rec)) return null;
    let from = null;
    try { from = atlasShell?.backOrigin?.(currentUid(rec)) || null; } catch { from = null; }
    if (from?.kind === "atlas") return { kind: "atlas", label: from.level ? `Back to ${levelName(from.level)}'s diagrams` : "Back to All diagrams" };
    if (from?.kind === "board" && from.uid) {
      let title = "";
      try { title = boardTitle(host.blockString?.(from.uid), (id) => host.blockString?.(id)) || ""; } catch { title = ""; }
      return { kind: "board", uid: from.uid, label: `Back to ${title || UNTITLED_BOARD}` };
    }
    return { kind: "page", label: "Back to the page" };
  }
  // R6 F1b S2: on the surface the entry beneath is the place: the map level the board came from, the board before a
  // dive or a jump, or the page.
  function surfaceBackPlace(rec) {
    // R7 F1: opened from a Roam link: the entry beneath is the page the link was on.
    if (linkOpened && linkOpened.uid === currentUid(rec) && !rec.back?.[rec.back.length - 1]?.crumbs?.length) {
      return { kind: "page", label: `Back to ${routeName(surface?.hash ?? hashNow())}` };
    }
    let from = null;
    try { from = atlasShell?.backOrigin?.(currentUid(rec)) || null; } catch { from = null; }
    if (from?.kind === "atlas") return { kind: "atlas", label: from.level ? `Back to ${levelName(from.level)}'s diagrams` : "Back to All diagrams" };
    const top = rec.back?.[rec.back.length - 1];
    const last = top?.crumbs?.[top.crumbs.length - 1];
    if (last) return { kind: "stack", label: `Back to ${last.placeholderTitle || last.title || UNTITLED_BOARD}` };
    if (from?.kind === "board" && from.uid) {
      let title = "";
      try { title = boardTitle(host.blockString?.(from.uid), (id) => host.blockString?.(id)) || ""; } catch { title = ""; }
      return { kind: "board", uid: from.uid, label: `Back to ${title || UNTITLED_BOARD}` };
    }
    return { kind: "page", label: "Back to the page" };
  }
  function goBack(rec) {
    if (rec?.surface && !stopped && mounts.get(rec.native) === rec) {
      try { win.history.back(); } catch { return false; }
      return true;
    }
    const place = backPlace(rec);
    if (!place) return false;
    if (place.kind === "stack") return historyMove(rec, "back");
    if (place.kind === "atlas" || place.kind === "board") {
      // The board before a jump opens full screen again, as the jump did; the map level is the history entry beneath.
      if (place.kind === "board") { try { atlasShell?.forceFullscreen?.(place.uid); } catch { /* shell */ } }
      try { win.history?.back?.(); } catch { /* history */ }
      return true;
    }
    let page = null;
    try { page = hostPageFor(currentUid(rec)); } catch { page = null; }
    if (page?.uid) openHostPage(rec, page, { how: "main" });
    else setFullscreen(rec, false);
    return true;
  }
  // Warm-memory-only preview for ancestor crumb hover (zero new Roam reads).
  function warmBoardPreview(uid) {
    let atlasIndex = null;
    try { atlasIndex = atlasShell?.index?.() || null; } catch { atlasIndex = null; }
    return warmBoardPreviewFrom(uid, { atlasIndex, cardCache });
  }
  // R6 shortcut card face: the warm preview plus where the board lives, its child boards and its open snapshot.
  // Memory only: the atlas index, the card cache and the snapshot store. Nothing here reads Roam.
  function shortcutFace(uid) {
    let atlasIndex = null;
    try { atlasIndex = atlasShell?.index?.() || null; } catch { atlasIndex = null; }
    return shortcutFaceFrom(uid, { atlasIndex, cardCache, snapStore });
  }
  // The block tree wins when this board sits inside other boards. A top-level board keeps the
  // navigation trail (enter, back, forward) so a click history is not thrown away.
  function trailFor(uid, fallback) {
    const structural = pathFor(uid);
    if (structural.length >= 2) return structural;
    if (Array.isArray(fallback) && fallback.length && fallback[fallback.length - 1]?.uid === uid) return fallback;
    return structural;
  }
  function seedCrumbs(uid) {
    return pathFor(uid);
  }

  const isDiagramUid = (candidate) => isDiagramString(host.blockString?.(candidate));
  // An element id always names the same block, so the split is resolved once per id.
  const inputUids = new Map();
  isDiagramUid.many = (candidates) => {
    const key = candidates[candidates.length - 1] || "";
    const known = inputUids.get(key);
    if (known !== undefined) return known && isDiagramUid(known) ? known : null;
    const strings = host.blockStrings?.(candidates);
    if (!strings) return candidates.find((candidate) => isDiagramUid(candidate)) ?? null;
    const uid = candidates.find((candidate) => strings.get(candidate) != null) || "";
    if (inputUids.size > 5000) inputUids.clear();
    inputUids.set(key, uid);
    return uid && isDiagramString(strings.get(uid)) ? uid : null;
  };

  // A nested board that mounted before this parent claimed its rendered children is an outline copy.
  function unmountOutlineCopies(parent) {
    for (const other of [...mounts.values()]) {
      if (other !== parent && insideEnhancedOutline(other.native)) unmount(other);
    }
  }

  // Roam skips a collapsed block's children (not rendered, skipped by keyboard navigation), so the board block
  // is collapsed instead of hiding its outline. Once per board and graph: the user may expand it on purpose.
  // Passive mounts (hover previews, popovers) never write: the collapse would land on Roam's undo stack unasked.
  function collapseOnce(uid, native) {
    if (settings[SETTING_IDS.collapseOutline] === false || !storage?.getItem || !storage?.setItem) return;
    if (native?.closest?.(".bp3-portal")) return;
    const key = `plexus-diagram:collapsed:${graphFromHash()}:${uid}`;
    let state;
    try {
      if (storage.getItem(key)) return;
      state = pullVia(host, "[:block/open]", [":block/uid", uid]);
      if (!state) return;
      storage.setItem(key, "1"); // set BEFORE the write so a failure never loops
    } catch { return; }
    if (state[":block/open"] === false) return;
    Promise.resolve()
      .then(() => host.setOpen(uid, false))
      .catch((error) => console.warn("[plexus-diagram] Could not collapse the board block", uid, error));
  }

  // A virtual board folds with its first write (the session stamps it). Remember that so a later mount does not fold again.
  function markCollapsed(uid) {
    if (!storage?.setItem) return;
    try { storage.setItem(`plexus-diagram:collapsed:${graphFromHash()}:${uid}`, "1"); } catch { /* storage is a cache only */ }
  }

  function sketchGesturing(rec) {
    return rec?.view?.root?.hasAttribute?.("data-pxd-gesturing") === true;
  }

  function clearSketchTimer(rec) {
    const timer = sketchTimers.get(rec);
    if (timer) clearTimeout(timer);
    sketchTimers.delete(rec);
  }

  function storedSketchViewport(rec, uid) {
    try {
      const id = viewportStorageId(rec?.native, uid, (blockId) => host.blockString?.(blockId));
      let stored = host.viewports?.get?.(id) || null;
      if (!stored && id !== uid && String(id).startsWith(`${uid}:embed:`)) stored = host.viewports?.get?.(uid) || null;
      return stored;
    } catch { return null; }
  }

  function sketchMountSize(rec) {
    const box = rec?.mountEl?.getBoundingClientRect?.();
    if (box && box.width > 0 && box.height > 0) return { width: box.width, height: box.height };
    return null;
  }

  // The absolute sketch needs the mount as its containing block. Leave a positioned mount alone.
  function anchorMount(mountEl) {
    const pos = mountEl?.style?.position;
    if (mountEl?.style && (pos == null || pos === "" || pos === "static")) mountEl.style.position = "relative";
  }

  function showSketch(rec, initialViewport) {
    if (speedFlags().sketch === false) return null;
    try {
      const uid = currentUid(rec);
      const sketch = sketchStore.get(uid);
      if (!sketch?.items?.length && !sketch?.edges?.length) return null;
      const vp = resolveSketchViewport({
        stored: storedSketchViewport(rec, uid),
        initial: initialViewport,
        board: rec.session?.board,
        size: sketchMountSize(rec),
      });
      anchorMount(rec.mountEl);
      const look = speedFlags().styledUnderlay !== false ? sketchLook(rec) : null;
      const layer = paintSketch(doc, rec.mountEl, sketch, vp, { inset: rec.fullscreen ? 0 : SKETCH_ROOT_BORDER, look });
      return layer ? vp : null;
    } catch {
      try { removeSketch(rec?.mountEl); } catch { /* the live mount still proceeds */ }
      return null;
    }
  }

  // E2-3: the theme of the board root this mount showed last (a parked or live root here, else any board on the page):
  // its pxd-root-- classes and inline custom properties (theme follow writes the palette there).
  function sketchLook(rec) {
    let src = null;
    try { src = rec.mountEl?.querySelector?.(".pxd-root:not(.pxd-sketch)") || doc.querySelector?.(".pxd-root:not(.pxd-sketch)") || null; } catch { src = null; }
    const cls = [];
    const vars = {};
    if (src) {
      for (const name of String(src.className || "").split(/\s+/)) {
        if (name.startsWith("pxd-root--") && name !== "pxd-root--fullscreen") cls.push(name);
      }
      const style = src.style;
      for (let i = 0; i < (style?.length || 0); i += 1) {
        const name = style[i];
        if (typeof name === "string" && name.startsWith("--pxd-")) vars[name] = style.getPropertyValue(name);
      }
    } else if (isDarkTheme(rec)) cls.push("pxd-root--dark");
    return { cls, vars };
  }

  function forgetSketch(rec) {
    if (!rec) return;
    clearSketchTimer(rec);
    clearSnapTimer(rec);
    cancelSketchHandoff(rec);
  }

  // A stand-in is not a settled board. Saves wait until the live view is in.
  function liveSketchView(rec) {
    return Boolean(rec?.view) && rec.view.sketchStandIn !== true;
  }

  function writeSketch(rec) {
    sketchTimers.delete(rec);
    if (speedFlags().sketch === false) return;
    if (stopped || !rec || mounts.get(rec.native) !== rec || !liveSketchView(rec) || !rec.session?.board) return;
    if (sketchGesturing(rec)) { scheduleSketch(rec); return; }
    try {
      const sketch = captureSketch(rec.session.board);
      const uid = currentUid(rec);
      if (sketch && uid) sketchStore.set(uid, sketch);
    } catch { /* a bad board must not throw out of the timer */ }
  }

  function scheduleSketch(rec) {
    clearSketchTimer(rec);
    scheduleSnap(rec);
    if (speedFlags().sketch === false) return;
    if (stopped || !rec || mounts.get(rec.native) !== rec || !liveSketchView(rec)) return;
    const timer = setTimeout(() => writeSketch(rec), SKETCH_DEBOUNCE_MS);
    timer.unref?.();
    sketchTimers.set(rec, timer);
  }

  function saveSketchNow(rec) {
    // P9: the sketch is drawn from the board model alone and every change schedules its write; with no write pending
    // and one stored, it is current (a 56 ms capture in the nested-enter task on the PhD main board).
    const owed = sketchTimers.has(rec);
    clearSketchTimer(rec);
    saveSnapNow(rec);
    if (speedFlags().sketch === false) return;
    if (!rec?.view || !rec.session?.board || sketchGesturing(rec)) return;
    if (!owed && sketchStore.has(currentUid(rec))) { sketchStore.flushAll(); return; }
    try {
      const sketch = captureSketch(rec.session.board);
      const uid = currentUid(rec);
      if (!sketch || !uid) return;
      sketchStore.set(uid, sketch);
      sketchStore.flushAll();
    } catch { /* storage is optional */ }
  }


  // ---------------------------------------------------------------- INSTANT-1 open snapshots
  const snapAllowed = () => speedFlags().snapshot !== false;
  const steadyCamera = () => speedFlags().steadyCamera !== false;
  const readsNow = () => Number(host.stats?.reads) || 0;
  const runIdle = (fn) => {
    // P8 U2: snapshot captures, table thumbnails and the query nudge wait for a quiet idle slice on the shared budget.
    if (notedSpeedFlags().bgBudget !== false && typeof (win.requestIdleCallback ?? globalThis.requestIdleCallback) === "function") {
      return sharedBgBudget().idle(() => fn(), { timeout: 2000, label: "snap" });
    }
    const ric = win.requestIdleCallback ?? globalThis.requestIdleCallback;
    if (typeof ric === "function") return ric(() => fn(), { timeout: 2000 });
    const t = setTimeout(fn, 0);
    t?.unref?.();
    return t;
  };
  const isDarkTheme = (rec) => {
    try {
      if (rec?.view?.root?.classList?.contains?.("pxd-root--dark")) return true;
      return Boolean(doc?.body?.classList?.contains?.("bp3-dark"));
    } catch { return false; }
  };
  const thumbKeyOf = (item, dark) => {
    const base = tableThumbKey(item, itemSig(item));
    const box = thumbBox(item);
    return base ? `${base}:${box.width}x${box.height}:${dark ? "d" : "l"}` : "";
  };
  function tableThumbFor(rec, item) {
    if (!snapAllowed()) return null;
    const dark = isDarkTheme(rec);
    return snapStore.thumb(thumbKeyOf(item, dark)) || null;
  }
  // WS9: table thumbnails wait in one queue (by key) and render one per background step, so the browser paints
  // between two toDataURL calls (separate idle callbacks ran back to back: 205-254 ms bursts on a cold open).
  const tableThumbQueue = new Map(); // key -> { rec, item, dark }
  let tableThumbJob = null;
  const renderOneTableThumb = () => {
    for (const [key, job] of tableThumbQueue) {
      tableThumbQueue.delete(key);
      if (stopped || snapStore.thumb(key)) continue;
      const { rec, item, dark } = job;
      let url = "";
      try { url = renderTableThumb(doc, tableGrid(item), { dark, ...thumbBox(item) }); } catch { url = ""; }
      if (url && snapStore.putThumb(key, url)) {
        try { rec.view?.repaintThumb?.(item.uid); } catch { /* the card mounted its table meanwhile */ }
        scheduleSnap(rec);
      }
      return true;
    }
    return false;
  };
  const stopTableThumbs = () => {
    try { tableThumbJob?.(); } catch { /* gone */ }
    tableThumbJob = null;
    tableThumbQueue.clear();
  };
  lifecycle.add(stopTableThumbs);
  const startTableThumbs = () => {
    if (tableThumbJob || stopped || !tableThumbQueue.size) return;
    if (notedSpeedFlags().bgBudget !== false && typeof (win.requestIdleCallback ?? globalThis.requestIdleCallback) === "function") {
      let rendered = false;
      const job = sharedBgBudget().run(() => {
        rendered = false;
        if (stopped) { if (tableThumbJob === job) tableThumbJob = null; return true; }
        try { rendered = renderOneTableThumb(); } catch { rendered = true; }
        if (tableThumbQueue.size) return false;
        if (tableThumbJob === job) tableThumbJob = null;
        return true;
      }, { label: "table-thumbs", timeout: 2000, partMs: () => (rendered ? Infinity : 4) });
      tableThumbJob = job;
      return;
    }
    const step = () => {
      tableThumbJob = null;
      if (stopped) return;
      try { renderOneTableThumb(); } catch { /* that entry is gone from the queue */ }
      if (tableThumbQueue.size) arm();
    };
    const arm = () => {
      const id = runIdle(step);
      tableThumbJob = () => {
        if (typeof id === "function") { id(); return; }
        const cic = win.cancelIdleCallback ?? globalThis.cancelIdleCallback;
        if (typeof (win.requestIdleCallback ?? globalThis.requestIdleCallback) === "function" && typeof cic === "function") {
          try { cic(id); } catch { /* gone */ }
        } else clearTimeout(id);
      };
    };
    arm();
  };
  function tableShown(rec, item) {
    if (!snapAllowed() || !item?.uid) return;
    const dark = isDarkTheme(rec);
    const key = thumbKeyOf(item, dark);
    if (!key || snapStore.thumb(key) || tableThumbQueue.has(key)) return;
    tableThumbQueue.set(key, { rec, item, dark });
    startTableThumbs();
  }
  // One snapshot per mount kind: a sidebar copy has its own width, chrome and camera.
  // The main copy's key is the bare uid; another kind falls back to it, cards only.
  function snapKindOf(rec) {
    if (rec?.fullscreen) return "fullscreen";
    try { return inRightSidebar(rec?.native) ? "sidebar" : "main"; } catch { return "main"; }
  }
  const snapKey = (uid, kind) => (kind && kind !== "main" ? `${uid}@${kind}` : uid);
  function snapFor(rec, uid) {
    const kind = snapKindOf(rec);
    const own = snapStore.get(snapKey(uid, kind));
    if (own || kind === "main") return own;
    const main = snapStore.get(uid);
    return main ? { ...main, chrome: [] } : null;
  }
  function clearSnapTimer(rec) {
    const timer = snapTimers.get(rec);
    if (timer) clearTimeout(timer);
    snapTimers.delete(rec);
    const job = snapJobs.get(rec);
    snapJobs.delete(rec);
    snapParts.delete(rec);
    try { job?.(); } catch { /* done */ }
  }
  // Returns true when stored, false when there is nothing to store, null to try again later (mid gesture).
  // parts: a createBoardSnapCapture to step on the background budget; finish(capture) stores it. Without parts the
  // whole capture runs now. True/false/null as before (null: a gesture, ask again).
  function captureSnap(rec, parts = null) {
    if (!snapAllowed() || stopped || !rec?.view || rec.view.sketchStandIn === true) return false;
    let src = null;
    try { src = rec.view.snapshotSource?.() ?? null; } catch { src = null; }
    if (!src) return false;
    if (src.gesturing) return null;
    const uid = currentUid(rec);
    if (!uid) return false;
    const key = snapKey(uid, snapKindOf(rec));
    const dark = isDarkTheme(rec);
    // P8 U2. The first settle after an open from a snapshot: when the board (items, boxes, sigs, edges) and the camera
    // are what that snapshot holds, it is still the board; skip the capture (100-230 ms on the PhD main board).
    const fresh = rec.snapFresh;
    rec.snapFresh = null;
    if (fresh && fresh.key === key && fresh.dark === dark) {
      const prev = snapStore.get(key);
      const vp = src.vp;
      let same = false;
      try {
        same = Boolean(prev && prev === fresh.snap && vp && prev.vp && prev.vp.x === vp.x && prev.vp.y === vp.y && prev.vp.zoom === vp.zoom
          && prev.stamp === boardStamp(src.board, src.rects));
      } catch { same = false; }
      if (same) {
        rec.snapDirty = false;
        if (host.stats && typeof host.stats === "object") host.stats.snapSkips = (host.stats.snapSkips || 0) + 1;
        return true;
      }
    }
    const thumbs = new Map();
    let snap = null;
    if (parts) {
      let capture = null;
      try {
        capture = createBoardSnapCapture({
          ...src,
          uid,
          prev: snapStore.get(key) || snapStore.get(uid),
          thumbs,
          tableThumbKey: (item) => {
            if (!tableUidOf(item)) return null;
            const key = thumbKeyOf(item, dark);
            return key && snapStore.thumb(key) ? key : null;
          },
        });
      } catch { capture = null; }
      if (!capture) return false;
      parts.capture = capture;
      // The board, camera and theme the parts were taken under; any change and the capture is dropped.
      parts.finish = () => {
        let now = null;
        try { now = rec.view?.snapshotSource?.() ?? null; } catch { now = null; }
        // rects is a new map on every snapshotSource(): compare what it draws (the stamp), not its identity.
        if (!now || now.gesturing || now.board !== src.board || now.vp?.x !== src.vp?.x || now.vp?.y !== src.vp?.y
          || now.vp?.zoom !== src.vp?.zoom || currentUid(rec) !== uid || isDarkTheme(rec) !== dark) return null;
        const out = capture.result();
        if (!out) return false;
        let same = false;
        try { same = out.stamp === boardStamp(now.board, now.rects); } catch { same = false; }
        if (!same) return null;
        rec.snapDirty = false;
        return snapStore.set(key, out, thumbs);
      };
      return true;
    }
    try {
      snap = captureBoardSnap({
        ...src,
        uid,
        prev: snapStore.get(key) || snapStore.get(uid),
        thumbs,
        tableThumbKey: (item) => {
          if (!tableUidOf(item)) return null;
          const key = thumbKeyOf(item, dark);
          return key && snapStore.thumb(key) ? key : null;
        },
      });
    } catch { snap = null; }
    if (!snap) return false;
    rec.snapDirty = false;
    return snapStore.set(key, snap, thumbs);
  }
  // After a change or a settled camera: 1 s quiet, then an idle slot.
  function scheduleSnap(rec) {
    if (!snapAllowed() || stopped || !rec || mounts.get(rec.native) !== rec) return;
    rec.snapDirty = true;
    clearSnapTimer(rec);
    const timer = setTimeout(() => {
      snapTimers.delete(rec);
      // P8 U2: the capture in parts on the budget (one capture was 100-230 ms on the PhD main board).
      if (notedSpeedFlags().bgBudget !== false && typeof (win.requestIdleCallback ?? globalThis.requestIdleCallback) === "function") {
        let parts = null;
        let job = null;
        const end = () => { if (snapJobs.get(rec) === job) { snapJobs.delete(rec); snapParts.delete(rec); } return true; };
        job = sharedBgBudget().run((deadline) => {
          if (stopped || mounts.get(rec.native) !== rec) return end();
          if (!parts) {
            parts = {};
            snapParts.set(rec, parts);
            const r = captureSnap(rec, parts);
            if (r === null) { end(); scheduleSnap(rec); return true; }
            return parts.capture ? false : end();
          }
          // The store (pack + parse, ~30 ms) is a part of its own.
          if (!parts.captured) {
            const left = Math.max(1, deadline.timeRemaining() - 2);
            parts.captured = parts.capture.step(left);
            return false;
          }
          end();
          if (parts.finish() === null) scheduleSnap(rec);
          // P9: the stored model follows the snapshot (a big board read again in the background when its page moved).
          else if (notedSpeedFlags().trustSnapshot !== false) try { host.refreshModel?.(currentUid(rec)); } catch { /* optional */ }
          return true;
        }, { timeout: 2000, label: "snap", partMs: 4, urgent: true });
        snapJobs.set(rec, job);
        return;
      }
      runIdle(() => {
        if (stopped || mounts.get(rec.native) !== rec) return;
        if (captureSnap(rec) === null) scheduleSnap(rec);
      });
    }, SNAP_SETTLE_MS);
    timer?.unref?.();
    snapTimers.set(rec, timer);
  }
  // Leaving the board (page change, park, nested open): the live DOM is still here.
  function saveSnapNow(rec) {
    const pending = snapTimers.has(rec) || snapJobs.has(rec);
    // P8 U2: a capture in parts already under way finishes its remaining items now (a whole capture again was a
    // 250 ms task on leaving the PhD main board).
    const parts = snapParts.get(rec);
    clearSnapTimer(rec);
    if (parts?.capture) {
      let r = null;
      try { parts.capture.step(Infinity); r = parts.finish(); } catch { r = null; }
      if (r !== null) { try { void snapStore.flush(); } catch { /* storage is optional */ } return; }
    }
    if (!rec?.snapDirty && !pending) return;
    try { captureSnap(rec); } catch { /* storage is optional */ }
    try { void snapStore.flush(); } catch { /* storage is optional */ }
  }

  function openStart(rec, kind) {
    rec.openT0 = perfNow();
    rec.openReads0 = readsNow();
    rec.openKind = kind;
    rec.openSnap = false;
    rec.openPaint = null;
  }
  // What Plexus was doing during a slow moment [start, end] (performance.now ms): the opens in progress or that
  // overlapped it, and its own jobs by label.
  function slowContext({ start, end }) {
    const open = [];
    for (const e of openPerf.opens) {
      if (!Number.isFinite(e.startMs) || e.startMs > end || e.startMs + (Number(e.liveMs) || 0) < start) continue;
      open.push(`${e.kind}${e.snap ? " from snapshot" : ""}`);
    }
    // An open that never goes live (a dormant sidebar copy) is not the moment's: only one that started in the last 30 s.
    for (const rec of mounts.values()) if (rec.openT0 != null && rec.openT0 <= end && end - rec.openT0 < 30000) open.push(`${rec.openKind || "main"} (not live yet)`);
    const by = new Map();
    for (const sp of sharedTaskProbe().spans()) {
      if (sp.start + sp.ms < start || sp.start > end) continue;
      const name = typeof sp.name === "string" ? sp.name : "?";
      by.set(name, (by.get(name) || 0) + sp.ms);
    }
    const jobs = [...by].map(([name, ms]) => ({ name, ms })).sort((a, b) => b.ms - a.ms);
    return { open, jobs };
  }
  let pieceCssQueued = false;
  function publishOpen(rec, entry) {
    // R1-3: the open's time to live joins the gesture ledger. R1-6: the pieces' CSS is added at idle after the first open.
    if (entry && Number(entry.liveMs) > 0) speedLedger.discrete("opening a board", entry.liveMs);
    if (!pieceCssQueued && speedFlags().pieceSheets !== false) {
      pieceCssQueued = true;
      const stopCss = piecePreloadCss((part) => sharedBgBudget().run(part, { label: "piece-css", timeout: 6000, partMs: 4 }));
      lifecycle.add(() => stopCss());
    }
    openPerf.lastOpen = entry;
    openPerf.opens.push(entry);
    if (openPerf.opens.length > 20) openPerf.opens.shift();
  }
  // First board paint: the snapshot (snap) or the live board's first frame (no snap).
  // Queries are host reads between mount start and that paint.
  function notePaint(rec, snap) {
    if (rec.openT0 == null || rec.openPaint) return;
    atlasShell?.boardPainted(currentUid(rec));
    const queries = readsNow() - (rec.openReads0 || 0);
    const t0 = rec.openT0;
    rec.openSnap = snap;
    rec.openPaint = { queries, at: perfNow() - t0 };
    const raf = globalThis.requestAnimationFrame;
    const settle = () => {
      if (!rec.openPaint) return;
      rec.openPaint.frame = perfNow() - t0;
      if (!snap) noteLive(rec);
    };
    if (typeof raf === "function") raf(settle);
    else settle();
  }
  function noteLive(rec) {
    // R6 S7: background work waits GATE_LIVE_MS from here.
    try { sharedBgBudget().noteLive(); } catch { /* budget */ }
    if (rec.openT0 == null || !rec.openPaint) return;
    const entry = {
      uid: currentUid(rec),
      kind: rec.openKind || "main",
      snap: Boolean(rec.openSnap),
      firstPaintMs: Math.round((rec.openPaint.frame ?? rec.openPaint.at) * 10) / 10,
      paintTaskMs: Math.round(rec.openPaint.at * 10) / 10,
      liveMs: Math.round((perfNow() - rec.openT0) * 10) / 10,
      queriesBeforePaint: rec.openPaint.queries,
      queriesBeforeLive: readsNow() - (rec.openReads0 || 0),
      startMs: Math.round(rec.openT0),
    };
    rec.openT0 = null;
    publishOpen(rec, entry);
    // U1. Roam held the first paint (open {{query}} blocks on the page): offer the fold once, well after the open.
    if (shouldNudgeQueries({ entry })) {
      const t = setTimeout(() => runIdle(() => {
        if (stopped || mounts.get(rec.native) !== rec) return;
        try { rec.view?.queryNudge?.(entry); } catch { /* optional */ }
      }), QUERY_NUDGE_DELAY_MS);
      t?.unref?.();
    }
  }

  // Paint the stored snapshot into the mount in this turn. No Roam read: the camera
  // comes from the viewport store (localStorage) and the snapshot itself.
  function paintSnapFor(rec, initialViewport) {
    if (!snapAllowed() || !rec?.mountEl) return null;
    const uid = currentUid(rec);
    const snap = snapFor(rec, uid);
    if (!snap?.items?.length) return null;
    let fsOff = null;
    try {
      let stored = null;
      try {
        const id = viewportStorageId(rec.native, uid, null);
        stored = host.viewports?.get?.(id) || null;
        if (!stored && id !== uid) stored = host.viewports?.get?.(uid) || null;
      } catch { stored = null; }
      anchorMount(rec.mountEl);
      if (rec.fullscreen) fsOff = applyFullscreenChrome(rec.mountEl, true, doc);
      else if (snap.height) {
        rec.mountEl.style.height = `${snap.height}px`;
        rec.mountEl.style.minHeight = `${snap.height}px`;
      }
      // E4. A board with no stored camera fitted the snapshot to 800x560 and the live board refitted to the measured
      // mount one frame later: a ~200 ms jump after the nested board appeared (PhD MAIN, fullscreen). Fit to the mount
      // as it is (one layout read in the click's task); the live board starts at this same camera (mountSnapView).
      let size = null;
      if (steadyCamera() && !initialViewport && !stored && !snap.vp) {
        try {
          const box = rec.mountEl.getBoundingClientRect?.();
          if (box?.width > 0 && box?.height > 0) size = { width: box.width, height: box.height };
        } catch { size = null; }
      }
      const vp = resolveSnapViewport({ initial: initialViewport, stored, snap, size });
      const painted = paintBoardSnap(doc, rec.mountEl, snap, vp, { thumbs: snapStore.thumbs, fullscreen: rec.fullscreen });
      if (!painted) throw new Error("snapshot paint failed");
      painted.snap = snap;
      painted.vp = vp;
      rec.snapFresh = { key: snapKey(uid, snapKindOf(rec)), snap, dark: isDarkTheme(rec) };
      painted.fsOff = fsOff;
      painted.fullscreen = Boolean(rec.fullscreen);
      notePaint(rec, true);
      return painted;
    } catch {
      try { fsOff?.(); } catch { /* observers already gone */ }
      if (rec.fullscreen) { try { applyFullscreenChrome(rec.mountEl, false, doc); } catch { /* mount gone */ } }
      try { removeBoardSnap(rec.mountEl); } catch { /* already gone */ }
      return null;
    }
  }
  // A painted snapshot that never got a live board (cancel, park, unmount).
  function dropSnapPaint(rec, painted, { live = false, slicesPending = false } = {}) {
    if (!painted) return;
    try { painted.gestureOff?.(); } catch { /* already off */ }
    try { painted.fsOff?.(); } catch { /* observers already gone */ }
    painted.fsOff = null;
    if (!live && painted.fullscreen) { try { applyFullscreenChrome(rec.mountEl, false, doc); } catch { /* mount gone */ } }
    // E1/E3: cross-fade only once first-open slices have settled; while slices are still pending cut cleanly so the fade never stutters.
    try { removeBoardSnap(rec.mountEl, { fade: live && !slicesPending && speedFlags().styledUnderlay !== false }); } catch { /* already gone */ }
  }

  // Replay the one gesture made on the snapshot onto what is under it now.
  function replaySnapGesture(handoff, view) {
    const queued = handoff.queue?.splice(0) || [];
    for (const snap of queued) {
      const keyEvent = String(snap.type || "").startsWith("key");
      let target = keyEvent ? handoff.win : null;
      if (!keyEvent) {
        try { target = doc.elementFromPoint?.(snap.clientX, snap.clientY) || null; } catch { target = null; }
        if (!target || !view?.root?.contains?.(target)) target = view?.root ?? null;
      }
      if (typeof target?.dispatchEvent !== "function") continue;
      try { target.dispatchEvent(makeSketchEvent(snap)); } catch { /* replay is best-effort */ }
    }
  }

  function finishSnapHandoff(handoff, info = null) {
    if (!handoff || handoff.finished) return;
    handoff.finished = true;
    const rec = handoff.rec;
    const slicesPending = Boolean(info?.slicesPending || handoff.view?.openSlicesPending?.());
    try { replaySnapGesture(handoff, handoff.view); } catch { /* best-effort */ }
    noteLive(rec);
    cancelSketchHandoff(rec, { slicesPending });
    cardSweep.poke();
  }

  // A view keeps its onFirstPaint for life, and a kept-alive view outlives the record it was first mounted for. Built
  // here, not in runSnapMount (whose closures share a context holding that record), and dropped once it fires: after a
  // page leave the first record's native diagram is a detached page tree (86k nodes on the PhD board).
  function snapFirstPaint(handoff) {
    let pending = handoff;
    return (info) => {
      const once = pending;
      pending = null;
      finishSnapHandoff(once, info);
    };
  }

  function runSnapMount(handoff, standIn, { autofocus, viewport, acquire, onLive, logging, t0 }) {
    const rec = handoff.rec;
    if (handoff.cancelled || stopped || mounts.get(rec.native) !== rec) return;
    handoff.mounted = true;
    const fail = (error) => {
      handoff.cancelled = true;
      clearSketchHandoffTimers(handoff);
      sketchHandoffs.delete(rec);
      dropSnapPaint(rec, handoff.painted);
      try {
        if (error) noteMountFail(currentUid(rec), error);
        unmount(rec);
      } catch { /* already down */ }
    };
    if (typeof acquire === "function") {
      let ok = false;
      try { ok = acquire() !== false; } catch (error) { fail(error); return; }
      if (!ok) { fail(null); return; }
    }
    // P8 U3: after a sliced read the view mounts in the next task, so the acquire and the mount are two tasks.
    // R6 F1b S5 (viewFirst): without a sliced read too (a board whose split watch is still held reads in the acquire).
    if ((handoff.reader || speedFlags().viewFirst !== false) && !handoff.splitMount) {
      handoff.splitMount = true;
      nextTask(() => {
        if (handoff.cancelled || stopped || mounts.get(rec.native) !== rec || rec.view !== standIn) return;
        mountSnapView(handoff, standIn, { autofocus, viewport, onLive, logging, t0 }, fail);
      });
      return;
    }
    mountSnapView(handoff, standIn, { autofocus, viewport, onLive, logging, t0 }, fail);
  }

  function mountSnapView(handoff, standIn, { autofocus, viewport, onLive, logging, t0 }, fail) {
    const rec = handoff.rec;
    const state = handoff.painted?.state;
    // E4: the live board takes the camera the snapshot painted at, so nothing moves when it takes over.
    const painted = steadyCamera() && handoff.painted?.vp ? { ...handoff.painted.vp } : null;
    const vpNow = state?.moved ? { ...state.vp } : (viewport || painted);
    let view;
    try {
      view = callMountView(rec, autofocus, vpNow, {
        snapshot: { snap: handoff.painted.snap, shells: handoff.painted.shells },
        onFirstPaint: snapFirstPaint(handoff),
      });
    } catch (error) {
      fail(error);
      return;
    }
    if (handoff.cancelled || stopped || mounts.get(rec.native) !== rec || rec.view !== standIn) {
      try { view?.dispose?.(); } catch { /* already gone */ }
      dropSnapPaint(rec, handoff.painted);
      return;
    }
    handoff.view = view;
    handoff.live = true;
    try { handoff.flushQueued?.(); } catch { /* a queued call can fail closed */ }
    finishLive(rec, view, logging, t0);
    try { onLive?.(); } catch (error) { console.warn("[plexus-diagram] open tail failed", error); }
    // Safety: a board that never draws a frame (suspended, empty) still loses the snapshot.
    const timer = setTimeout(() => {
      handoff.holdTimer = null;
      finishSnapHandoff(handoff);
    }, SKETCH_HOLD_MS);
    timer?.unref?.();
    handoff.holdTimer = timer;
  }

  // The snapshot is on screen. One frame and a macrotask later the session is read,
  // the live board mounts and adopts the snapshot shells in its first frame.
  // P8 U3. A task boundary without the nested setTimeout clamp (4 ms after five levels).
  const nextTask = (fn) => {
    const MC = win.MessageChannel ?? globalThis.MessageChannel;
    if (typeof MC === "function") {
      const ch = new MC();
      ch.port1.onmessage = () => { ch.port1.onmessage = null; try { ch.port1.close?.(); } catch { /* closed */ } fn(); };
      ch.port2.postMessage(0);
      return;
    }
    const t = setTimeout(fn, 0);
    t?.unref?.();
  };
  // The board read of the coming acquire, in tasks of ~40 ms while the snapshot shows (speed flag slicedMount).
  // P9: the PDF covers the snapshot shows (the live board's first frame reads the cover index when there are many).
  const snapCovers = (snap) => {
    let n = 0;
    const has = (face, depth) => Boolean(face && typeof face === "object" && (typeof face.y?.["--pxd-cover"] === "string"
      || (depth < 3 && Array.isArray(face.k) && face.k.some((kid) => has(kid, depth + 1)))));
    for (const item of snap?.items || []) if (has(item?.face, 0)) n += 1;
    return n;
  };
  const prereadFor = (uid, snap = null) => {
    if (!uid || speedFlags().slicedMount === false || typeof host.prereadBoard !== "function") return null;
    if (injectedAcquire === acquireSessionDefault && hasSession(uid, host)) return null;
    try { return host.prereadBoard(uid, { trust: speedFlags().trustSnapshot !== false, covers: snapCovers(snap) }); } catch { return null; }
  };

  function beginSnapHandoff(rec, painted, { autofocus = false, viewport = null, acquire = null, onLive = null, readUid = "" } = {}) {
    const logging = settings[SETTING_IDS.speedLog] === true;
    const handoff = {
      rec,
      vp: painted.vp,
      win,
      painted,
      snapPath: true,
      cancelled: false,
      mounted: false,
      live: false,
      finished: false,
      queue: [],
      view: null,
      rafId: null,
      timeoutId: null,
      holdRaf: null,
      holdTimer: null,
      soonTimer: null,
      observer: null,
    };
    sketchHandoffs.set(rec, handoff);
    const standIn = sketchStandIn(handoff);
    rec.view = standIn;
    painted.gestureOff = armSnapGestures(painted, {
      win,
      onFirstGesture: (events) => {
        if (handoff.finished || handoff.cancelled) return;
        handoff.queue.push(...events);
      },
    });
    const opts = { autofocus, viewport, acquire, onLive, logging, t0: logging ? perfNow() : 0 };
    if (logging) shiftWatch.watchMount(rec.mountEl);
    const live = () => !handoff.cancelled && !stopped && mounts.get(rec.native) === rec;
    const start = () => {
      handoff.timeoutId = null;
      runSnapMount(handoff, standIn, opts);
    };
    // Read the board in slices first; the acquire's pullBoard takes the result when the page did not change.
    const read = () => {
      handoff.timeoutId = null;
      const reader = prereadFor(readUid, painted.snap);
      if (!reader) { start(); return; }
      handoff.reader = reader;
      const slice = () => {
        if (!live()) { reader.cancel(); return; }
        let done = true;
        try { done = reader.step(); } catch { done = true; }
        // P9: a stored model on its way from IndexedDB; no task until it is here.
        const waiting = done ? null : reader.waiting;
        if (waiting) { waiting.then(() => nextTask(slice), () => nextTask(slice)); return; }
        nextTask(done ? () => { if (live()) start(); else reader.cancel(); } : slice);
      };
      slice();
    };
    const raf = globalThis.requestAnimationFrame;
    if (typeof raf === "function") {
      handoff.rafId = raf(() => {
        handoff.rafId = null;
        if (!live()) return;
        const timer = setTimeout(read, 0);
        timer?.unref?.();
        handoff.timeoutId = timer;
      });
    } else {
      const timer = setTimeout(read, 0);
      timer?.unref?.();
      handoff.timeoutId = timer;
    }
    return standIn;
  }

  const SKETCH_INPUT = ["keydown", "keyup", "pointerdown", "pointerup"];

  function clearSketchHandoffTimers(handoff) {
    if (!handoff) return;
    if (handoff.rafId != null) {
      try { globalThis.cancelAnimationFrame?.(handoff.rafId); } catch { /* stub */ }
      handoff.rafId = null;
    }
    if (handoff.holdRaf != null) {
      try { globalThis.cancelAnimationFrame?.(handoff.holdRaf); } catch { /* stub */ }
      handoff.holdRaf = null;
    }
    for (const key of ["timeoutId", "holdTimer", "soonTimer"]) {
      if (handoff[key] == null) continue;
      clearTimeout(handoff[key]);
      handoff[key] = null;
    }
  }

  function detachSketchInput(handoff) {
    const fn = handoff?.onEvent;
    if (!fn) return;
    handoff.onEvent = null;
    if (typeof handoff.win?.removeEventListener !== "function") return;
    for (const type of SKETCH_INPUT) {
      try { handoff.win.removeEventListener(type, fn, true); } catch { /* already gone */ }
    }
  }

  function cancelSketchHandoff(rec, { slicesPending = false } = {}) {
    const handoff = rec ? sketchHandoffs.get(rec) : null;
    if (handoff) {
      handoff.cancelled = true;
      sketchHandoffs.delete(rec);
      try { handoff.reader?.cancel?.(); } catch { /* already finished */ }
      clearSketchHandoffTimers(handoff);
      detachSketchInput(handoff);
      try { handoff.observer?.disconnect?.(); } catch { /* already gone */ }
      handoff.observer = null;
      if (handoff.painted) dropSnapPaint(rec, handoff.painted, { live: handoff.live, slicesPending });
    }
    if (rec) try { removeSketch(rec.mountEl); } catch { /* already gone */ }
    if (rec?.snapPaint) {
      dropSnapPaint(rec, rec.snapPaint);
      rec.snapPaint = null;
    }
  }

  // Only input aimed at this board's own mount is held. Typing in a Roam block or clicking
  // elsewhere while a board loads must reach Roam untouched.
  function sketchHandoffOwns(handoff, event) {
    const mount = handoff.rec?.mountEl;
    const target = event?.target;
    return Boolean(target && mount?.contains?.(target));
  }

  function snapshotSketchEvent(event) {
    return {
      type: event.type,
      key: event.key,
      code: event.code,
      repeat: event.repeat,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      button: event.button,
      buttons: event.buttons,
      clientX: event.clientX,
      clientY: event.clientY,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      target: event.target ?? null,
    };
  }

  function makeSketchEvent(snap) {
    const init = { bubbles: true, cancelable: true };
    for (const key of ["key", "code", "repeat", "shiftKey", "altKey", "metaKey", "ctrlKey", "button", "buttons", "clientX", "clientY", "pointerId", "pointerType"]) {
      if (snap[key] != null) init[key] = snap[key];
    }
    const Ctor = String(snap.type || "").startsWith("key") ? globalThis.KeyboardEvent
      : String(snap.type || "").startsWith("pointer") ? globalThis.PointerEvent
      : globalThis.MouseEvent;
    if (typeof Ctor === "function") {
      try { return new Ctor(snap.type, init); } catch { /* plain event below */ }
    }
    return {
      ...init,
      type: snap.type,
      preventDefault() {},
      stopPropagation() {},
      stopImmediatePropagation() {},
    };
  }

  function attachSketchInput(handoff) {
    handoff.queue = [];
    const fn = (event) => {
      if (!event || handoff.cancelled || handoff.mounted) return;
      if (!sketchHandoffOwns(handoff, event)) return;
      handoff.queue.push(snapshotSketchEvent(event));
      try { event.stopPropagation?.(); } catch { /* frozen event */ }
      try { event.stopImmediatePropagation?.(); } catch { /* frozen event */ }
    };
    handoff.onEvent = fn;
    if (typeof handoff.win?.addEventListener !== "function") return;
    for (const type of SKETCH_INPUT) {
      try { handoff.win.addEventListener(type, fn, true); } catch { /* the window cannot listen */ }
    }
  }

  function replaySketchInput(handoff, view) {
    const queued = handoff.queue?.splice(0) || [];
    for (const snap of queued) {
      const keyEvent = String(snap.type || "").startsWith("key");
      // Board keys listen on window in capture phase; pointers go to the live root.
      const target = keyEvent
        ? handoff.win
        : (typeof view?.root?.dispatchEvent === "function" ? view.root : handoff.rec?.mountEl);
      if (typeof target?.dispatchEvent !== "function") continue;
      try { target.dispatchEvent(makeSketchEvent(snap)); } catch { /* replay is best-effort */ }
    }
  }

  function sketchStandIn(handoff) {
    const queued = [];
    const call = (name, args) => {
      const live = handoff.view;
      if (live && typeof live[name] === "function") return live[name](...args);
      queued.push([name, args]);
    };
    handoff.flushQueued = () => {
      const live = handoff.view;
      if (!live) return;
      for (const [name, args] of queued.splice(0)) {
        try { live[name]?.(...args); } catch { /* the live view rejected a queued call */ }
      }
    };
    return {
      sketchStandIn: true,
      get live() { return Boolean(handoff.view); },
      get root() { return handoff.view?.root ?? null; },
      viewport() {
        try { return handoff.view?.viewport?.() ?? handoff.vp ?? null; } catch { return handoff.vp ?? null; }
      },
      state() { try { return handoff.view?.state?.() ?? null; } catch { return null; } },
      cameraRect() { try { return handoff.view?.cameraRect?.() ?? null; } catch { return null; } },
      dispose() {
        queued.length = 0;
        const live = handoff.view;
        handoff.view = null;
        cancelSketchHandoff(handoff.rec);
        try { live?.dispose?.(); } catch { /* already gone */ }
      },
      setSettings(value) { call("setSettings", [value]); },
      setFullscreen(value) { call("setFullscreen", [value]); },
      focusUid(uid) { return call("focusUid", [uid]); },
      applyShow(spec) { call("applyShow", [spec]); },
      quiet(on) { call("quiet", [on]); },
    };
  }

  function armSketchHold(handoff) {
    const rec = handoff.rec;
    const finish = () => cancelSketchHandoff(rec);
    const look = () => {
      if (handoff.cancelled || handoff.holdRaf != null || handoff.soonTimer != null) return;
      if (!hasLiveCard(rec.mountEl)) return;
      try { handoff.observer?.disconnect?.(); } catch { /* already gone */ }
      handoff.observer = null;
      const raf = globalThis.requestAnimationFrame;
      if (typeof raf === "function") {
        handoff.holdRaf = raf(() => {
          handoff.holdRaf = null;
          finish();
        });
        return;
      }
      const timer = setTimeout(() => {
        handoff.soonTimer = null;
        finish();
      }, 0);
      timer.unref?.();
      handoff.soonTimer = timer;
    };
    look();
    if (!handoff.cancelled && handoff.holdRaf == null && handoff.soonTimer == null && typeof MutationObserver === "function" && rec.mountEl) {
      try {
        const observer = new MutationObserver(guardCallback("observer", look));
        observer.observe(rec.mountEl, { childList: true, subtree: true });
        handoff.observer = observer;
      } catch { /* the 2s timeout still removes the sketch */ }
    }
    const timer = setTimeout(() => {
      handoff.holdTimer = null;
      finish();
    }, SKETCH_HOLD_MS);
    timer.unref?.();
    handoff.holdTimer = timer;
  }

  // The view's callbacks reach its mount record through `owner`: a kept-alive view adopted by a new record (adoptAlive)
  // must navigate, snapshot and report for that record. Closing over the first record made nested opens, crumbs, tabs and
  // history no-ops after any keep-alive reattach (visit() refuses a record that is no longer mounted).
  function callMountView(rec0, autofocus, viewport, extra = {}) {
    const owner = { rec: rec0 };
    const view = mountView({
      onFirstPaint: () => notePaint(owner.rec, false),
      onSettled: () => scheduleSnap(owner.rec),
      tableThumb: (item) => tableThumbFor(owner.rec, item),
      onTableShown: (item) => tableShown(owner.rec, item),
      sidebarDrag,
      speedLedger,
      ...extra,
      host,
      session: rec0.session,
      mountEl: rec0.mountEl,
      nativeEl: rec0.native,
      settings,
      fullscreen: rec0.fullscreen,
      version: badge,
      onRequestFullscreen: (want) => {
        const next = want === undefined ? !owner.rec.fullscreen : want;
        // R6 F1b S2: leaving full screen on the surface closes it (the board on the page underneath, if any, goes back).
        if (owner.rec.surface && !next) { closeSurface(); return; }
        setFullscreen(owner.rec, next);
      },
      holdFullscreen: () => Boolean(owner.rec.surface),
      keysElsewhere: () => Boolean(owner.rec.underSurface),
      onAllDiagrams: () => {
        atlasShell?.hideFinder?.();
        atlasShell?.toggle({ focusUid: currentUid(owner.rec) });
      },
      isAtlasOpen: () => atlasShell?.isOpen() === true,
      onSwitchBoard: (anchor, { returnFocus, setOpen } = {}) => {
        const opened = atlasShell?.toggleFinder?.(anchor, "below", {
          currentUid: currentUid(owner.rec),
          returnFocus,
          onClose: () => setOpen?.(false),
        }) === true;
        setOpen?.(opened);
      },
      onCloseSwitchBoard: (anchor) => { atlasShell?.hideFinder?.(anchor || null); },
      crumbs: rec0.crumbs.slice(),
      hostPage: hostPageFor(currentUid(rec0)),
      onHostPage: (page, how) => openHostPage(owner.rec, page, how || {}),
      onBack: () => { goBack(owner.rec); },
      backInfo: () => backPlace(owner.rec),
      previewBoard: (uid) => warmBoardPreview(uid),
      shortcutFace: (uid) => shortcutFace(uid),
      routeUid: rec0.uid,
      autofocus,
      initialViewport: viewport,
      onOpenBoard: (child, opts) => {
        const here = { uid: child, title: boardTitle(host.blockString?.(child), (id) => host.blockString?.(id)) };
        let trail = trailFor(child, [...owner.rec.crumbs, here]);
        // R6: through a shortcut the crumbs show the target's own tree, with a quiet mark on the last one. Back
        // still returns to the board the shortcut sits on (visit pushes the board being left).
        if (opts?.via === "shortcut") {
          const tree = pathFor(child);
          const base = tree.length && tree[tree.length - 1]?.uid === child ? tree : [here];
          trail = base.map((c, i) => (i === base.length - 1 ? { ...c, via: "shortcut" } : c));
        }
        // Levels section 10: a primary inline board opens the child on its own zoomed route, full screen.
        // R6 F1b S2: on the surface instead when it is on: this mount flips onto it and dives (one live mount).
        if (inlinePrimary(owner.rec) && openSurface(child, { uids: uidsOf(trail), focus: opts?.focus || null })) return;
        if (inlinePrimary(owner.rec)) {
          if (!readEnhanced(host.api, child) && autoKind(child) !== "virtual") openDiagram(child);
          else enterOnZoomed(trail[0]?.uid || owner.rec.uid, trail, opts?.focus || null);
          return;
        }
        if (opts?.focus) enterNested(owner.rec, trail, opts.focus);
        else visit(owner.rec, trail);
      },
      onOpenDiagram: (uid) => { openDiagram(uid); },
      // R7 F1: a link to a board in a card (an alias, a ref) opens it on the surface.
      onBoardLink: (uid, el) => openBoardLink(uid, el),
      onSelectTab: (uid) => {
        if (!uid) return;
        visit(owner.rec, trailFor(uid, [{ uid, title: boardTitle(host.blockString?.(uid), (id) => host.blockString?.(id)) }]));
      },
      tabStore: host.tabs,
      boardsOf: (uid) => {
        try { return cardCache.boardsOf(uid); } catch { return []; }
      },
      onCrumb: (index) => visit(owner.rec, owner.rec.crumbs.slice(0, index + 1)),
      onRenamedBoard: (uid, title) => renamedBoard(uid, title),
      // R6 N1-a: Cmd+[ goes where the header's Back goes.
      onHistoryBack: () => goBack(owner.rec),
      onHistoryForward: () => historyMove(owner.rec, "forward"),
      onSetDefaults: (patch) => setDefaults(patch),
      onOpenCommands: () => { if (active()) openCommandSheet(null); },
      perfLog,
      lifecycle,
    });
    if (view && typeof view === "object") viewOwners.set(view, owner);
    return view;
  }

  function finishLive(rec, view, logging, t0) {
    rec.view = view;
    pendingOpens.delete(rec.uid);
    try { pendingOpens.delete(currentUid(rec)); } catch { /* gone */ }
    try { scheduleSketch(rec); } catch { /* the live board is already up */ }
    if (logging) perfLog.watchOpen(rec.mountEl, t0);
    cardSweep.poke();
    return view;
  }

  function runSketchMount(handoff, standIn, { autofocus, viewport, logging, t0 }) {
    const rec = handoff.rec;
    if (handoff.cancelled || stopped || mounts.get(rec.native) !== rec) return;
    handoff.mounted = true;
    detachSketchInput(handoff);
    let view;
    try {
      // E2-3: the live board takes the camera the sketch painted at (a board with no stored camera refitted a frame
      // later at another zoom, after the sketch).
      view = callMountView(rec, autofocus, viewport || (steadyCamera() && handoff.vp ? { ...handoff.vp } : null));
    } catch (error) {
      handoff.cancelled = true;
      clearSketchHandoffTimers(handoff);
      detachSketchInput(handoff);
      sketchHandoffs.delete(rec);
      try { removeSketch(rec.mountEl); } catch { /* already gone */ }
      try {
        noteMountFail(currentUid(rec), error);
        unmount(rec);
      } catch { /* already down */ }
      return;
    }
    if (handoff.cancelled || stopped || mounts.get(rec.native) !== rec || rec.view !== standIn) {
      try { view?.dispose?.(); } catch { /* already gone */ }
      try { removeSketch(rec.mountEl); } catch { /* already gone */ }
      return;
    }
    handoff.view = view;
    try { handoff.flushQueued?.(); } catch { /* a queued call can fail closed */ }
    if (handoff.cancelled || stopped || mounts.get(rec.native) !== rec || rec.view !== standIn) {
      try { view?.dispose?.(); } catch { /* already gone */ }
      try { removeSketch(rec.mountEl); } catch { /* already gone */ }
      return;
    }
    finishLive(rec, view, logging, t0);
    replaySketchInput(handoff, view);
    try { armSketchHold(handoff); } catch { cancelSketchHandoff(rec); }
  }

  function beginSketchHandoff(rec, vp, opts) {
    const handoff = {
      rec,
      vp,
      win,
      cancelled: false,
      mounted: false,
      queue: [],
      view: null,
      rafId: null,
      timeoutId: null,
      holdRaf: null,
      holdTimer: null,
      soonTimer: null,
      observer: null,
    };
    sketchHandoffs.set(rec, handoff);
    const standIn = sketchStandIn(handoff);
    rec.view = standIn;
    attachSketchInput(handoff);
    const start = () => {
      handoff.timeoutId = null;
      runSketchMount(handoff, standIn, opts);
    };
    const raf = globalThis.requestAnimationFrame;
    if (typeof raf === "function") {
      handoff.rafId = raf(() => {
        handoff.rafId = null;
        if (handoff.cancelled || stopped || mounts.get(rec.native) !== rec) return;
        const timer = setTimeout(start, 0);
        timer.unref?.();
        handoff.timeoutId = timer;
      });
    } else {
      const timer = setTimeout(start, 0);
      timer.unref?.();
      handoff.timeoutId = timer;
    }
    return standIn;
  }

  // Wake and nested opens both come through here. The clock starts at entry.
  // A stored sketch paints in this turn, then one frame and a macrotask pass
  // before mountView, so the browser can show it. The sketch stays until the
  // live world has a .pxd-item and one more frame, or SKETCH_HOLD_MS. It is
  // not a .pxd-item, so the open sample still waits for a live card.
  // No sketch: mount in this turn.
  function mountRecView(rec, { autofocus = false, viewport = null } = {}) {
    speedFlags();
    const logging = settings[SETTING_IDS.speedLog] === true;
    const t0 = logging ? perfNow() : 0;
    cancelSketchHandoff(rec);
    const vp = showSketch(rec, viewport);
    if (!vp) {
      let view;
      try {
        view = callMountView(rec, autofocus, viewport);
      } catch (error) {
        removeSketch(rec.mountEl);
        throw error;
      }
      removeSketch(rec.mountEl);
      const live = finishLive(rec, view, logging, t0);
      if (logging) shiftWatch.watchMount(rec.mountEl);
      return live;
    }
    if (logging) shiftWatch.watchMount(rec.mountEl);
    return beginSketchHandoff(rec, vp, { autofocus, viewport, logging, t0 });
  }

  async function setDefaults(patch) {
    if (stopped || !patch || typeof patch !== "object") return;
    for (const [id, value] of Object.entries(patch)) {
      try {
        await extensionAPI.settings?.set?.(id, value);
      } catch (error) {
        console.warn("[plexus-diagram] Could not save setting", id, error);
      }
      if (stopped) return;
      settings = { ...settings, [id]: normalizeSetting(id, value) };
    }
    for (const rec of [...mounts.values()]) {
      try {
        if (typeof rec.view?.setSettings === "function") rec.view.setSettings(settings);
      } catch (error) {
        console.warn("[plexus-diagram] Settings propagation failed", error);
      }
    }
    for (const entry of [...alive]) {
      try {
        if (typeof entry.view?.setSettings === "function") entry.view.setSettings(settings);
      } catch (error) {
        console.warn("[plexus-diagram] Settings propagation failed", error);
      }
    }
  }

  function mountIndexInfo(rec, uid = currentUid(rec)) {
    if (!uid) return null;
    const board = rec?.session?.board && rec.session.board.uid === uid ? rec.session.board : null;
    const hp = hostPageCache.get(uid) || (rec?.uid ? hostPageCache.get(rec.uid) : null) || null;
    const crumbs = Array.isArray(rec?.crumbs) ? rec.crumbs : [];
    const idx = crumbs.findIndex((c) => c?.uid === uid);
    const chain = idx >= 0 ? crumbs.slice(0, idx) : crumbs.filter((c) => c?.uid && c.uid !== uid);
    const parent = chain.length ? chain[chain.length - 1].uid : null;
    const rootUid = chain.length ? chain[0].uid : null;
    const ancestors = chain.map((c) => c.uid).filter(Boolean);
    let mini = null;
    let cards = null;
    if (board?.items instanceof Map) {
      // R7 A2: the Delete dialog's rule (model/board-counts.js): sections and nested boards are not cards.
      cards = 0;
      for (const it of board.items.values()) if (it && it.type !== "section" && it.kind !== "board") cards += 1;
      const rects = [];
      for (const id of board.order || []) {
        const it = board.items.get(id);
        if (!it) continue;
        rects.push({ type: it.type === "section" ? "section" : "card", title: it.title || it.string || "", color: it.color || null });
        if (rects.length >= 24) break;
      }
      if (rects.length) mini = { count: board.items.size, aspect: 1.6, rects, edges: [], empty: false };
    }
    const rawTitle = board?.title ?? crumbs[idx]?.title ?? "";
    return {
      uid,
      ...(typeof board?.string === "string" && board.string ? { string: board.string } : {}),
      ...(typeof rawTitle === "string" && rawTitle ? { title: rawTitle } : {}),
      ...(hp?.uid ? { pageUid: hp.uid } : {}),
      ...(hp?.title ? { pageTitle: hp.title } : {}),
      ...(parent ? { parent, root: rootUid, ancestors } : {}),
      kind: board?.enhanced === false ? "roam" : "plexus",
      ...(cards != null ? { cards } : {}),
      ...(mini ? { mini } : {}),
    };
  }
  function noteBoardInAtlas(rec, uid = currentUid(rec)) {
    if (!uid) return;
    boardBusyAt = Date.now();
    const info = mountIndexInfo(rec, uid);
    atlasShell?.boardMounted(uid, info);
    const board = rec?.session?.board;
    if (!board || board.uid !== uid || !(board.items instanceof Map)) return;
    const hp = hostPageCache.get(uid) || (rec?.uid ? hostPageCache.get(rec.uid) : null) || null;
    const baseAncestors = Array.isArray(info?.ancestors) ? [...info.ancestors, uid] : [uid];
    const rootUid = info?.root || uid;
    for (const item of board.items.values()) {
      if (item?.kind !== "board" || !item.uid || item.uid === uid) continue;
      atlasShell?.boardMounted(item.uid, {
        uid: item.uid,
        ...(typeof item.string === "string" && item.string ? { string: item.string } : {}),
        ...(typeof item.title === "string" && item.title ? { title: item.title } : {}),
        ...(hp?.uid ? { pageUid: hp.uid } : {}),
        ...(hp?.title ? { pageTitle: hp.title } : {}),
        parent: uid,
        root: rootUid,
        ancestors: baseAncestors,
        kind: "plexus",
      });
    }
  }

  function watchRec(rec) {
    const session = rec.session;
    const offGone = session.on?.("gone", () => {
      atlasShell?.touchAll();
      dropBoardCards(session.board?.uid || currentUid(rec));
      if (currentUid(rec) !== rec.uid) popSilent(rec);
      else unmount(rec);
    });
    const offChange = session.on?.("change", (diff) => {
      if (diff?.structural) clearPathCache();
      atlasShell?.touch(session.board?.uid || currentUid(rec));
      if (diff?.structural) atlasShell?.touchAll();
      scheduleSketch(rec);
      if (diff?.structural && session.board) {
        relChips.noteBoard(session.board);
        publishCards(session.board);
        noteBoardInAtlas(rec, session.board.uid);
        publicEmit("change", { boardUid: session.board.uid });
      }
      // Restore (or an external props edit / undo) removed :plexus: give the native diagram back.
      if (!session.board || session.board.enhanced !== false) return;
      if (currentUid(rec) !== rec.uid) {
        popSilent(rec);
      } else if (!legacyUids.has(rec.uid)) {
        markNative(rec.uid);
        unmount(rec);
      }
    });
    return () => { offGone?.(); offChange?.(); };
  }

  function forgetUid(rec, uid) {
    const keep = (entry) => entry.crumbs[entry.crumbs.length - 1]?.uid !== uid;
    rec.back = (rec.back || []).filter(keep);
    rec.forward = (rec.forward || []).filter(keep);
  }

  // A vanished nested board steps up without becoming a forward entry.
  function popSilent(rec) {
    const gone = currentUid(rec);
    if (gone === rec.uid) return;
    const was = rec.back?.length ?? 0; // the position the browser's entry on screen carries
    forgetUid(rec, gone);
    const up = rec.crumbs.slice(0, -1);
    navigate(rec, up, null, () => {
      // Stepping up to the board the back stack ends on is a Back that leaves no forward entry.
      const top = rec.back[rec.back.length - 1];
      if (top && sameTrail(top.crumbs, up)) rec.back.pop();
      // The stacks changed without a step the browser saw: its entries follow, as a toolbar step would.
      if (isSecondaryMount(rec) || !rec.historyId) return;
      const now = rec.back.length;
      if (now === was) boardHistory.resync(rec.historyId, now);
      else boardHistory.stepped(rec.historyId, was, now);
    });
  }

  // "Open on board" for a connection: open the page's board (a link's ?pxd= is dropped by Roam before a board that is
  // not mounted yet could read it, so this waits for the mount), enter a nested board through the normal navigation
  // (crumbs, history), then select the connection. If the root board never mounts, open the board block itself.
  let nestOpen = 0;
  function enterNested(rec, trail, edgeUid) {
    visit(rec, trail);
    focusWhenLive(rec, edgeUid);
  }
  function focusWhenLive(rec, edgeUid) {
    // The board's data may still be loading right after a mount (snapshot stand-in, deferred prime): retry.
    const focus = (left) => {
      if (stopped || mounts.get(rec.native) !== rec) return;
      let done = false;
      // A snapshot stand-in queues calls until the live board is in; wait for the live view instead.
      if (!rec.view?.sketchStandIn || rec.view.live) {
        try { done = Boolean(rec.view?.focusUid?.(edgeUid)); } catch { done = false; }
      }
      if (!done && left > 0) lifecycle.timeout(() => focus(left - 1), 100);
    };
    queueMicrotask(() => focus(80));
  }
  function openNestedConnection(boardUid, edgeUid) {
    if (stopped || !boardUid || !edgeUid) return false;
    const trail = seedCrumbs(boardUid);
    const root = trail[0].uid;
    // A zoomed main mount or a sidebar mount of the root is used where it is; an inline one is not. The zoomed one goes
    // full screen, as openDiagram does.
    const zoomed = zoomedMount(root, null, true);
    if (zoomed && !zoomed.fullscreen) setFullscreen(zoomed, true);
    const open = zoomed || findOpenMount(root, true);
    if (open) { enterNested(open, trail, edgeUid); return true; }
    enterOnZoomed(root, trail, edgeUid, () => {
      try { void host.openBlock?.(boardUid); } catch { /* host unavailable */ }
    });
    return true;
  }

  // Levels section 10: open the root full screen on its zoomed route, then enter the trail there (and focus).
  // About 8 s at 50 ms: a cold board can take a few seconds to mount. `miss` runs when it never does.
  function enterOnZoomed(root, trail, focusUid, miss) {
    const mine = ++nestOpen;
    const { stale } = openDiagram(root);
    waitZoomedMount(root, stale, 160, (rec) => {
      if (stopped || mine !== nestOpen) return;
      if (!rec) { miss?.(); return; }
      if (focusUid) enterNested(rec, trail, focusUid);
      else visit(rec, trail);
    });
  }

  // User navigation. History commits only after the target board actually opens.
  // `fromHistory`: the browser already stands where this goes (a surface entry landed on); nothing is written.
  function visit(rec, next, { fromHistory = false } = {}) {
    if (stopped || mounts.get(rec.native) !== rec || !next?.length) return;
    if (next[next.length - 1].uid === currentUid(rec)) return;
    const backTop = rec.back?.[rec.back.length - 1];
    const fore = rec.forward?.[rec.forward.length - 1];
    let mode = "push";
    let destVp = null;
    // R6 F1b S2: on the surface Back and Forward are the browser's; a crumb, a tab or a dive is a new entry.
    const onSurface = Boolean(rec.surface);
    if (!onSurface || fromHistory) {
      if (backTop && sameTrail(backTop.crumbs, next)) { mode = "back"; destVp = backTop.vp; }
      else if (fore && sameTrail(fore.crumbs, next)) { mode = "forward"; destVp = fore.vp; }
    }
    const leaving = shot(rec);
    navigate(rec, next, destVp, () => {
      const was = rec.back.length;
      if (mode === "back") { rec.forward.push(leaving); rec.back.pop(); }
      else if (mode === "forward") { rec.back.push(leaving); rec.forward.pop(); }
      else { rec.back.push(leaving); rec.forward = []; }
      if (fromHistory) return;
      if (onSurface) surfaceRoute.push(uidsOf(next));
      else syncBrowser(rec, was, mode);
    });
  }

  function historyMove(rec, dir) {
    if (stopped || mounts.get(rec.native) !== rec) return false;
    // R6 F1b S2: the toolbar, Cmd+[ / Cmd+] and the mouse buttons all move the browser on the surface.
    if (rec.surface) {
      try { if (dir === "back") win.history.back(); else win.history.forward(); } catch { return false; }
      return true;
    }
    const from = dir === "back" ? rec.back : rec.forward;
    if (!from?.length) return false;
    const dest = from[from.length - 1];
    const leaving = shot(rec);
    navigate(rec, dest.crumbs, dest.vp, () => {
      const was = rec.back.length;
      from.pop();
      (dir === "back" ? rec.forward : rec.back).push(leaving);
      syncBrowser(rec, was, dir);
    });
    return true;
  }

  // N4: the browser entry follows an in-place step. Main-column mounts only: a board in the right sidebar or in
  // linked references keeps its toolbar history to itself.
  function syncBrowser(rec, from, mode) {
    if (isSecondaryMount(rec)) return;
    if (!rec.historyId) rec.historyId = `m${++historySeq}`;
    const to = rec.back.length;
    if (mode === "push") boardHistory.pushed(rec.historyId, to);
    else boardHistory.stepped(rec.historyId, from, to);
  }

  // N4: a Back or Forward the browser made landed on one of a mount's entries: the mount steps to that position, in
  // one navigation however far it is. The jump is planned from the stacks as they are when it runs, not when the
  // popstate came: two quick Backs can both arrive before the first jump has run, and the second must start where
  // the first left the stacks. A newer jump on the same mount drops an older one still waiting.
  function historyJump(rec, target) {
    if (stopped || mounts.get(rec.native) !== rec || !rec.back || !rec.forward) return false;
    const seq = (rec.jumpSeq = (rec.jumpSeq || 0) + 1);
    queueMicrotask(() => {
      if (seq !== rec.jumpSeq || stopped || mounts.get(rec.native) !== rec) return;
      const plan = jumpPlan(rec.back.length, rec.forward.length, target);
      const dest = plan && jumpDest(rec, plan);
      if (!dest) return;
      const leaving = shot(rec);
      navigate(rec, dest.crumbs, dest.vp, () => {
        if (jumpDest(rec, plan) === dest) applyJump(rec, plan, leaving);
      });
    });
    return true;
  }

  // True when the event landed on a board entry of a mount on this page (then it is not a Roam navigation).
  function boardPopstate(event) {
    const hit = boardHistory.popstate(event);
    if (!hit) return false;
    let rec = null;
    for (const r of mounts.values()) if (r.historyId === hit.id) { rec = r; break; }
    // `own`: the landing of the toolbar's Back (or of a step owed while the Atlas showed), which already stepped.
    if (rec && !hit.own) historyJump(rec, hit.pos);
    // Fix R3: an entry of this page load that no mount claims (the board left and is coming back, or its kept view
    // expired) is still ours: never an ordinary navigation, which would force a zoomed board full screen again.
    return true;
  }

  // Per window, keyed by mount + board uid so the main column and the sidebar
  // never share a view. Only navigate parks a canvas here. Hibernate disposes it.
  const kept = [];

  // A canvas we can lift off the document. A sketch stand-in, a fullscreen board,
  // a board that holds focus, or a view with no root is disposed instead.
  function canKeep(rec) {
    if (speedFlags().keepAlive === false) return false;
    const view = rec?.view;
    if (!view || view.sketchStandIn === true) return false;
    // E1 (perf2): a fullscreen board is kept too. Disposing it rebuilt the PhD main board on every crumb back from a
    // nested board (snapshot, then ~1.4 s of shells popping in under grey boxes, every edge element made again).
    if (rec.fullscreen && speedFlags().keepFullscreen === false) return false;
    if (holdsFocus(rec)) {
      // The crumb, tab or card the user just clicked holds focus; parking drops it anyway. Only a text entry in
      // progress keeps the view out of the pool.
      const active = doc.activeElement;
      if (isTextEntryTarget(active)) return false;
      try { active?.blur?.(); } catch { /* focus stays where it is */ }
    }
    const root = view.root;
    return Boolean(root && typeof root.remove === "function");
  }

  function disarm(rec) {
    try { rec.off?.(); } catch { /* ignore */ }
    rec.off = null;
  }

  function disposePair(view, session, paused) {
    try { view?.dispose?.(); } catch (error) { console.warn("[plexus-diagram] view dispose failed", error); }
    try {
      if (paused) session?.release?.({ paused: true });
      else session?.release?.();
    } catch (error) { console.warn("[plexus-diagram] session release failed", error); }
  }

  function dropKept(entry) {
    const at = kept.indexOf(entry);
    if (at >= 0) kept.splice(at, 1);
    if (entry.timer != null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    disposePair(entry.view, entry.session, true);
  }

  function dropKeptFor(rec) {
    for (const entry of kept.filter((item) => item.rec === rec)) dropKept(entry);
  }

  // The mount's own board (the first crumb) goes last: crumbs back home from any depth then take the pool.
  // PhD main board: entering depth 3 dropped MAIN (the oldest of two), so the way back rebuilt it, a 0.9 s task.
  function trimKept() {
    while (kept.length > KEEP_ALIVE_CAP) dropKept(kept.find((entry) => entry.uid !== entry.rec?.uid) || kept[0]);
  }

  function remember(rec, uid, view, session) {
    for (const entry of kept.filter((item) => item.rec === rec && item.uid === uid)) dropKept(entry);
    const entry = { rec, uid, view, session, timer: null };
    entry.timer = setTimeout(() => {
      entry.timer = null;
      if (kept.includes(entry)) dropKept(entry);
    }, KEEP_ALIVE_MS);
    try { entry.timer.unref?.(); } catch { /* a fake timer has no unref */ }
    kept.push(entry);
    trimKept();
  }

  // inPlace: the crumb pool, where the mount stays on the page; the view parks its root there unrendered.
  function suspendView(view, inPlace = false) {
    try { view?.suspend?.(); } catch { /* observers are best-effort */ }
    if (inPlace && speedFlags().parkInPlace !== false) {
      try { if (view?.park?.()) return; } catch { /* fall back to removing it */ }
    }
    try { view?.root?.remove?.(); } catch { /* already off the document */ }
  }

  function resumeView(rec, view) {
    try { view?.unpark?.(); } catch { /* not parked */ }
    const root = view?.root;
    if (typeof view?.rebind === "function" && rec.mountEl) {
      try { view.rebind(rec.mountEl); } catch { /* the mount is gone */ }
    } else if (root && rec.mountEl && root.parentElement !== rec.mountEl) {
      try { rec.mountEl.append(root); } catch { /* the mount is gone */ }
    }
    try { view?.resume?.(); } catch { /* already live */ }
  }

  // Roam page navigation removes the native element. The current canvas stays off
  // the document, one per board and kind, until that same diagram comes back.
  // The crumb pool above is separate: it is keyed by the mount that is still on the page.
  const alive = [];

  function poolKind(native) {
    if (inRightSidebar(native)) return "sidebar";
    try {
      if (embedOwnerUid(native, (id) => host.blockString?.(id))) return "embed";
    } catch { /* a host without block strings is a main board */ }
    return "main";
  }

  function pageLeft(rec) {
    return rec?.native?.isConnected === false || rec?.mountEl?.isConnected === false;
  }

  function fullscreenPinned(rec) {
    if (rec?.fullscreen) return true;
    const uid = rec?.uid;
    const shown = currentUid(rec);
    for (const other of mounts.values()) {
      if (other === rec || !other.fullscreen) continue;
      if (other.native?.isConnected === false || other.mountEl?.isConnected === false) continue;
      if (other.uid === uid || other.uid === shown || currentUid(other) === uid || currentUid(other) === shown) return true;
    }
    return false;
  }

  function canPool(rec) {
    if (speedFlags().keepAlive === false) return false;
    if (stopped || !rec || fullscreenPinned(rec)) return false;
    const view = rec.view;
    if (!view || view.sketchStandIn === true || typeof view.suspend !== "function") return false;
    if (!view.root || typeof view.root.remove !== "function") return false;
    if (!rec.session?.board) return false;
    return true;
  }

  function aliveUsable(pooled) {
    return Boolean(pooled?.session?.board && pooled.view?.root && pooled.view.sketchStandIn !== true);
  }

  function dropAlive(entry) {
    const at = alive.indexOf(entry);
    if (at >= 0) alive.splice(at, 1);
    if (entry.timer != null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    disposePair(entry.view, entry.session, true);
  }

  function trimAlive() {
    while (alive.length > KEEP_ALIVE_CAP) dropAlive(alive[0]);
  }

  function rememberAlive(rec, viewport, crumbs) {
    const boardUid = rec.uid;
    const kind = rec.poolKind || poolKind(rec.native);
    for (const entry of alive.filter((item) => item.boardUid === boardUid && item.kind === kind)) dropAlive(entry);
    // Fix R3: the in-place history goes with the view, so Back onto its browser entries still steps through it.
    const entry = {
      view: rec.view, session: rec.session, boardUid, kind, viewport, crumbs, timer: null,
      back: rec.back ? [...rec.back] : [], forward: rec.forward ? [...rec.forward] : [], historyId: rec.historyId || null,
    };
    entry.timer = setTimeout(() => {
      entry.timer = null;
      if (alive.includes(entry)) dropAlive(entry);
    }, KEEP_ALIVE_MS);
    try { entry.timer.unref?.(); } catch { /* a fake timer has no unref */ }
    alive.push(entry);
    trimAlive();
  }

  function takeAlive(boardUid, kind) {
    const at = alive.findIndex((entry) => entry.boardUid === boardUid && entry.kind === kind);
    if (at < 0) return null;
    const entry = alive[at];
    alive.splice(at, 1);
    if (entry.timer != null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    return entry;
  }

  function disposeAlive() {
    for (const entry of [...alive]) dropAlive(entry);
  }

  // Same view root in the new mount. No sketch, no mountRecView. One pull on resume.
  function adoptAlive(rec, pooled) {
    const owner = pooled.view ? viewOwners.get(pooled.view) : null;
    if (owner) owner.rec = rec;
    rec.session = pooled.session;
    if (pooled.crumbs?.length) rec.crumbs = crumbCopy(pooled.crumbs);
    rec.view = pooled.view;
    rec.back = pooled.back ? [...pooled.back] : [];
    rec.forward = pooled.forward ? [...pooled.forward] : [];
    if (pooled.historyId) rec.historyId = pooled.historyId;
    try { pooled.view?.setCrumbs?.(rec.crumbs, { hostPage: hostPageFor(currentUid(rec)) }); } catch { /* the parked view keeps the path it painted */ }
    resumeView(rec, pooled.view);
    try { pooled.view?.restoreViewport?.(pooled.viewport); } catch { /* the camera is optional */ }
    try { pooled.view?.setSettings?.(settings); } catch { /* settings are optional */ }
    try { rec.session?.resumeWatches?.(); } catch { /* the watch is already live */ }
    rec.off = watchRec(rec);
    publishCards(rec.session?.board);
    try { scheduleSketch(rec); } catch { /* the live board is already up */ }
    if (settings[SETTING_IDS.speedLog] === true) perfLog.watchOpen(rec.mountEl, perfNow());
    // The browser may be on another of this mount's entries by now (two Backs while the page came back): follow it.
    if (rec.historyId && !isSecondaryMount(rec)) {
      const m = boardHistory.mark();
      if (m && m.id === rec.historyId && m.pos !== rec.back.length) historyJump(rec, m.pos);
    }
  }

  // A kept canvas for this mount is waiting: reattaching it beats any snapshot.
  function claimAliveKept(rec) {
    let kind = null;
    try { kind = rec.poolKind || poolKind(rec.native); } catch { kind = null; }
    return alive.some((entry) => entry.boardUid === rec.uid && entry.kind === kind && aliveUsable(entry));
  }

  // Page code calls roamAlphaAPI directly. A crumb click does not, so the hash can stay on the zoomed
  // board while the canvas shows an ancestor. The next open of that board has to win, including when Roam
  // replaces the native before the in-place view can follow and the alive pool would put the ancestor back.
  let externalNav = null;
  function noteExternal(uid) {
    externalNav = { uid, at: Date.now() };
  }
  function externalPending(uid) {
    const hit = externalNav;
    if (!hit || hit.uid !== uid) return false;
    if (Date.now() - hit.at > EXTERNAL_NAV_MS) {
      externalNav = null;
      return false;
    }
    return true;
  }
  function takeExternal(uid) {
    if (!externalPending(uid)) return false;
    externalNav = null;
    return true;
  }
  function followExternal(uid) {
    if (!externalPending(uid)) return;
    for (const rec of [...mounts.values()]) {
      if (mounts.get(rec.native) !== rec) continue;
      if (rec.native?.isConnected === false || rec.mountEl?.isConnected === false) continue;
      if (isSecondaryMount(rec) || rec.uid !== uid) continue;
      if (currentUid(rec) !== uid) visit(rec, pathFor(uid));
      const watched = rec;
      queueMicrotask(() => {
        if (mounts.get(watched.native) === watched && currentUid(watched) === uid) takeExternal(uid);
      });
    }
  }
  function navTargetUid(arg, key) {
    const node = arg?.[key];
    if (typeof node === "string") return node.trim();
    if (!node || typeof node !== "object") return "";
    const uid = node.uid ?? node["block-uid"];
    return typeof uid === "string" ? uid.trim() : "";
  }
  function focusChildFromNav(blockUid) {
    const parentOf = (id) => {
      try { return host.blockLocation?.(id) ?? null; } catch { return null; }
    };
    // A big-board pull does not carry :block/refs, so the page uid is not on the target yet.
    const pageUidOf = (title) => {
      try { return host.pageUid?.(title) || ""; } catch { return ""; }
    };
    const records = [];
    for (const rec of mounts.values()) {
      const items = rec.session?.board?.items;
      const focusInside = rec.view?.focusInside;
      if (!items || typeof focusInside !== "function") continue;
      records.push({ items, focusInside });
    }
    focusOpenBlock(records, blockUid, parentOf, pageUidOf);
  }
  function bindExternalNav() {
    const mw = host.api?.ui?.mainWindow;
    if (!mw) return;
    const bind = (name, key) => {
      const orig = mw[name];
      if (typeof orig !== "function" || orig.__pxdExternal) return null;
      const wrapped = function (arg, ...rest) {
        const uid = navTargetUid(arg, key);
        if (uid) noteExternal(uid);
        if (name === "openBlock" && uid) focusChildFromNav(uid);
        try {
          return orig.call(this, arg, ...rest);
        } finally {
          if (uid) followExternal(uid);
        }
      };
      wrapped.__pxdExternal = true;
      mw[name] = wrapped;
      return () => { if (mw[name] === wrapped) mw[name] = orig; };
    };
    const restore = [bind("openBlock", "block"), bind("openPage", "page")].filter(Boolean);
    if (restore.length) lifecycle.add(() => { for (const off of restore) off(); });
  }

  function claimAlive(rec, boardUid, native) {
    const pooled = takeAlive(boardUid, rec.poolKind || poolKind(native));
    const pending = externalPending(boardUid);
    const shown = pooled?.crumbs?.[pooled.crumbs.length - 1]?.uid;
    // The pooled canvas remembers the in-place ancestor. The open asked for this board, so that memory loses.
    if (pending && shown !== boardUid) {
      if (pooled) disposePair(pooled.view, pooled.session, true);
      takeExternal(boardUid);
      return false;
    }
    if (aliveUsable(pooled)) {
      adoptAlive(rec, pooled);
      if (pending) takeExternal(boardUid);
      return true;
    }
    if (pooled) disposePair(pooled.view, pooled.session, true);
    if (pending) takeExternal(boardUid);
    return false;
  }

  // Park the showing canvas. The pool holds its session ref, so release is not called.
  function detachCurrent(rec) {
    const view = rec.view;
    const session = rec.session;
    const uid = currentUid(rec);
    const keep = canKeep(rec);
    disarm(rec);
    rec.view = null;
    rec.session = null;
    if (!keep || !uid || !view || !session) {
      disposePair(view, session, false);
      return;
    }
    try { session.pauseWatches?.(); } catch { /* a session without watches just stays held */ }
    suspendView(view, true);
    remember(rec, uid, view, session);
  }

  function takeKept(rec, uid) {
    const at = kept.findIndex((entry) => entry.rec === rec && entry.uid === uid);
    if (at < 0) return null;
    const entry = kept[at];
    kept.splice(at, 1);
    if (entry.timer != null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    return entry;
  }

  // Same view root, no sketch and no mountRecView. The open sample is this turn.
  // Paint first: the parked DOM is already the board, so it shows in the click's frame. Settings, the catch-up
  // read and the watches follow after that frame (PhD main board: ~0.3-0.4 s of resume work, which used to run
  // before anything painted). A view navigated away before then is left to whoever took over.
  function afterPaint(fn) {
    const win = doc?.defaultView || globalThis;
    // Without frames (node tests, a background window with no rAF) there is no paint to wait for.
    if (typeof win.requestAnimationFrame !== "function") { fn(); return; }
    // A hidden window runs no frames; the timer covers it.
    let done = false;
    const once = () => { if (done) return; done = true; fn(); };
    win.requestAnimationFrame(() => setTimeout(once, 0));
    setTimeout(once, 500);
  }
  function reattach(rec, view) {
    rec.view = view;
    try { view?.setCrumbs?.(rec.crumbs, { hostPage: hostPageFor(currentUid(rec)) }); } catch { /* the parked view keeps the path it painted */ }
    resumeView(rec, view);
    // Fullscreen may have been entered or left on the board shown meanwhile; the mount's state wins.
    try { view?.setFullscreen?.(Boolean(rec.fullscreen)); } catch { /* the view keeps its chrome */ }
    const session = rec.session;
    const rest = () => {
      if (stopped || rec.view !== view || rec.session !== session) return;
      try { view?.setSettings?.(settings); } catch { /* settings are optional */ }
      try { session?.resumeWatches?.(); } catch { /* the watch is already live */ }
      rec.off = watchRec(rec);
      publishCards(session?.board);
      try { scheduleSketch(rec); } catch { /* the live board is already up */ }
    };
    if (speedFlags().parkInPlace === false) rest();
    else afterPaint(rest);
    if (settings[SETTING_IDS.speedLog] === true) perfLog.watchOpen(rec.mountEl, perfNow());
  }

  // In-place navigation between nested boards: same mount element, native surface and fullscreen state,
  // only the view and session are swapped. Deferred so the old view's handler stack unwinds first.
  // `commit` records history only once the target session is in hand.
  // Leaving a board detaches its view when it can be kept. Coming back reattaches that view.
  function navigate(rec, next, viewport, commit) {
    queueMicrotask(() => {
      if (stopped || mounts.get(rec.native) !== rec || !next.length) return;
      const target = next[next.length - 1].uid;
      if (target === currentUid(rec)) return;
      const virtual = !readEnhanced(host.api, target) && autoKind(target) === "virtual";
      if (!virtual && !readEnhanced(host.api, target)) {
        // Never enhance a native diagram from here; Roam opens it, full screen.
        openDiagram(target);
        return;
      }
      let pooled = takeKept(rec, target);
      if (pooled && !pooled.session?.board) {
        disposePair(pooled.view, pooled.session, true);
        pooled = null;
      }
      if (pooled) {
        try { commit?.(); } catch { /* history is optional */ }
        saveSketchNow(rec);
        forgetSketch(rec);
        detachCurrent(rec);
        rec.session = pooled.session;
        rec.crumbs = next;
        // A big parked board restyles on the way back (another extension's stylesheet change while it was parked
        // marks it all: PhD main board 150 ms). Its snapshot paints in this frame and the board takes over in the
        // next task, so the click still shows the board at once.
        const big = (pooled.session?.board?.items?.size || 0) > BRIDGE_MIN_ITEMS;
        const parked = Boolean(pooled.view?.root?.hasAttribute?.("data-pxd-parked"));
        const bridge = big && parked && speedFlags().parkInPlace !== false ? paintSnapFor(rec, null) : null;
        const take = () => {
          try {
            reattach(rec, pooled.view);
          } catch (error) {
            noteMountFail(rec.uid, error);
            unmount(rec);
          }
        };
        if (!bridge) { take(); return; }
        rec.view = pooled.view;
        afterPaint(() => {
          if (stopped || mounts.get(rec.native) !== rec || rec.view !== pooled.view) { dropSnapPaint(rec, bridge); return; }
          take();
          dropSnapPaint(rec, bridge, { live: true });
        });
        return;
      }
      // A nested board with a stored snapshot paints before its first read.
      if (snapAllowed() && snapFor(rec, target)?.items?.length) {
        try { commit?.(); } catch { /* history is optional */ }
        saveSketchNow(rec);
        forgetSketch(rec);
        detachCurrent(rec);
        rec.crumbs = next;
        openStart(rec, "nested");
        const painted = paintSnapFor(rec, viewport || null);
        if (painted) {
          try {
            rec.view = beginSnapHandoff(rec, painted, {
              autofocus: true,
              viewport: viewport || null,
              readUid: target,
              acquire: () => {
                rec.session = acquireSession(target, { host, settings: liveSettings, ...virtualOptions(virtual) });
                if (!rec.session?.board) {
                  rec.session?.release?.();
                  rec.session = null;
                  return false;
                }
                return true;
              },
              onLive: () => {
                rec.off = watchRec(rec);
                publishCards(rec.session?.board);
                noteBoardInAtlas(rec, target);
                if (!isSecondaryMount(rec)) atlasShell?.noteOpened(target);
              },
            });
          } catch (error) {
            dropSnapPaint(rec, painted);
            noteMountFail(rec.uid, error);
            unmount(rec);
          }
          return;
        }
        try {
          rec.session = acquireSession(target, { host, settings: liveSettings, ...virtualOptions(virtual) });
          if (!rec.session?.board) throw new Error("nested board is gone");
          rec.view = mountRecView(rec, { autofocus: true, viewport: viewport || null });
          rec.off = watchRec(rec);
          publishCards(rec.session?.board);
          noteBoardInAtlas(rec, target);
          if (!isSecondaryMount(rec)) atlasShell?.noteOpened(target);
        } catch (error) {
          noteMountFail(rec.uid, error);
          unmount(rec);
        }
        return;
      }
      let session;
      try {
        session = acquireSession(target, { host, settings: liveSettings, ...virtualOptions(virtual) });
      } catch (error) {
        console.warn("[plexus-diagram] Could not open the nested board", error);
        return;
      }
      if (!session?.board) {
        session?.release?.();
        return;
      }
      try { commit?.(); } catch { /* history is optional */ }
      saveSketchNow(rec);
      forgetSketch(rec);
      detachCurrent(rec);
      rec.session = session;
      rec.crumbs = next;
      openStart(rec, "nested");
      try {
        rec.view = mountRecView(rec, { autofocus: true, viewport: viewport || null });
        rec.off = watchRec(rec);
        publishCards(rec.session?.board);
        noteBoardInAtlas(rec, target);
        if (!isSecondaryMount(rec)) atlasShell?.noteOpened(target);
      } catch (error) {
        noteMountFail(rec.uid, error);
        unmount(rec);
      }
    });
  }

  function mount(uid, native, opts = {}) {
    mountingDepth += 1;
    try {
      return mountInner(uid, native, opts);
    } finally {
      mountingDepth -= 1;
      cardSweep.poke();
    }
  }

  function mountInner(uid, native, { crumbs, virtual = false, surface: onSurface = null } = {}) {
    dropConvert(native);
    const mountEl = doc.createElement("div");
    mountEl.className = "pxd-mount";
    mountEl.dataset.diagramUid = uid;
    const titlePanel = titlePanelOf(native);
    setClassToken(native, OUTLINE_NATIVE_CLASS, false);
    setClassToken(titlePanel, OUTLINE_NATIVE_CLASS, false);
    const rec = {
      uid,
      native,
      mountEl,
      titlePanel,
      titleDisplay: titlePanel ? titlePanel.style.display : "",
      session: null,
      view: null,
      virtual,
      crumbs: crumbs ?? seedCrumbs(uid),
      back: [],
      forward: [],
      fullscreen: false,
      off: null,
      // Captured while the native is still connected. Page leave detaches it first.
      poolKind: onSurface ? "surface" : poolKind(native),
      // R6 F1b S2: the surface this mount is (full screen over a route that is not its own).
      surface: onSurface || null,
    };
    setClassToken(native, NATIVE_HIDDEN_CLASS, true);
    if (titlePanel) titlePanel.style.display = "none";
    native.after(mountEl);
    mounts.set(native, rec);
    syncBoardClass(doc, true);
    // A diagram inside the right sidebar is a copy in a window the user may never scroll to.
    // Leave a gap and let the viewport watcher build the canvas only when that window is on screen.
    if (inRightSidebar(native) && typeof IntersectionObserver === "function") {
      openStart(rec, "sidebar");
      // A stored snapshot paints now and sizes the gap; the live board waits for the viewport watcher.
      rec.snapPaint = claimAliveKept(rec) ? null : paintSnapFor(rec, null);
      if (!rec.snapPaint) {
        const h = native.getBoundingClientRect?.().height || 0;
        rec.mountEl.style.minHeight = `${Math.max(160, Math.round(h))}px`;
      }
      rec.dormant = true;
      ensureViewportWatch();
      recByMount.set(mountEl, rec);
      viewportWatch?.observe(mountEl);
      applyVisibility(rec, sidebarWindows(), false);
      boardBusyAt = Date.now();
      atlasShell?.boardMounted(uid);
      publicEmit("mount", { boardUid: uid });
      return rec;
    }
    // Everything that reads the session or Roam. With a snapshot it runs after the live board is in.
    const openTail = () => {
      unmountOutlineCopies(rec);
      applyShow(rec);
      // An embed must not collapse the board. The original mount still does, once.
      if (rec.session?.board?.virtual) markCollapsed(uid);
      // The surface writes nothing on open.
      else if (!rec.surface && !embedOwnerUid(native, (id) => host.blockString?.(id))) collapseOnce(uid, native);
      if (currentUid(rec) === uid) migrateLegacy(rec);
    };
    let deferred = false;
    // A board opened from an Atlas tile or by openDiagram goes full screen once even with Fullscreen on zoom off
    // (Atlas section 5, levels section 10). Only the zoomed primary mount takes it; a mount that lands before
    // the hash leaves it for onNavigate.
    const forcedFull = !isSecondaryMount(rec) && !routeLeftZoomedDiagram(uid) && atlasShell?.takeForcedFullscreen(uid) === true;
    try {
      if (!claimAlive(rec, uid, native)) {
        openStart(rec, "main");
        // Only the main window's copy goes fullscreen; a sidebar copy of the same board would cover it.
        rec.fullscreen = Boolean(rec.surface) || ((settings[SETTING_IDS.fullscreenOnZoom] !== false || forcedFull)
          && !routeLeftZoomedDiagram(uid) && !isSecondaryMount(rec));
        if (rec.fullscreen) rec.openKind = "fullscreen";
        const painted = paintSnapFor(rec, null);
        if (painted) {
          deferred = true;
          rec.view = beginSnapHandoff(rec, painted, {
            readUid: currentUid(rec),
            acquire: () => {
              rec.session = acquireSession(currentUid(rec), { host, settings: liveSettings, ...virtualOptions(virtual) });
              return Boolean(rec.session);
            },
            onLive: () => {
              rec.off = watchRec(rec);
              publishCards(rec.session?.board);
              openTail();
              applyVisibility(rec, sidebarWindows(), false);
              noteBoardInAtlas(rec, uid);
            },
          });
        } else {
          rec.session = acquireSession(currentUid(rec), { host, settings: liveSettings, ...virtualOptions(virtual) });
          rec.view = mountRecView(rec);
          rec.off = watchRec(rec);
          publishCards(rec.session?.board);
        }
      } else {
        // A kept board left fullscreen when its page went away; a zoomed return puts it back.
        const wantFull = Boolean(rec.surface) || ((settings[SETTING_IDS.fullscreenOnZoom] !== false || forcedFull) && !routeLeftZoomedDiagram(uid) && !isSecondaryMount(rec));
        if (wantFull !== Boolean(rec.fullscreen)) setFullscreen(rec, wantFull);
        // An adopted board is already painted: the Atlas cover can go.
        atlasShell?.boardPainted(uid);
      }
    } catch (error) {
      noteMountFail(uid, error);
      unmount(rec);
      return null;
    }
    mountFail.delete(uid);
    if (!deferred) openTail();
    ensureViewportWatch();
    recByMount.set(mountEl, rec);
    viewportWatch?.observe(mountEl);
    if (!deferred) applyVisibility(rec, sidebarWindows(), false);
    noteBoardInAtlas(rec, uid);
    if (rec.surface || (!routeLeftZoomedDiagram(uid) && !isSecondaryMount(rec))) atlasShell?.noteOpened(currentUid(rec));
    publicEmit("mount", { boardUid: uid });
    return rec;
  }

  function migrateLegacy(rec) {
    const { uid, session } = rec;
    if (!legacyUids.has(uid) || readEnhanced(host.api, uid)) return;
    const key = `plexus-diagram:migrated:${graphFromHash()}:${uid}`;
    try {
      if (storage?.getItem?.(key)) return;
      storage?.setItem?.(key, "1"); // set BEFORE the call so a failure never loops
    } catch { /* fall through: without storage we still migrate once per load */ }
    if (rec.migrating) return;
    rec.migrating = true;
    Promise.resolve()
      .then(() => session.enhance())
      .then(() => markEnhanced(uid))
      .catch((error) => console.warn("[plexus-diagram] 0.6 import failed", uid, error));
  }

  function inRightSidebar(node) {
    for (let cur = node; cur; cur = cur.parentElement) {
      if (cur.id === "right-sidebar") return true;
      if (cur.classList?.contains?.("rm-sidebar-window") || cur.classList?.contains?.("rm-right-sidebar")) return true;
    }
    return false;
  }

  // An offscreen board still holds its card shells, and a keystroke is a Roam transaction
  // that walks that DOM. One viewport observer parks every mount (main page and sidebar)
  // as a sized gap. A collapsed sidebar window and a closed ancestor block are not
  // intersection changes, so reconcile parks those too. Card shells stay in offscreen.js.
  const recByMount = new WeakMap();
  let viewportWatch = null;
  let sidebarWatch = null;
  function holdsFocus(rec) {
    const active = doc.activeElement;
    if (!active) return false;
    if (rec.mountEl?.contains?.(active)) return true;
    try { return Boolean(rec.view?.root?.contains?.(active)); } catch { return false; }
  }
  function sidebarWindowEl(node) {
    for (let cur = node; cur; cur = cur.parentElement) {
      if (cur.classList?.contains?.("rm-sidebar-window")) return cur;
    }
    return null;
  }
  // Only ask Roam when a board sits in a sidebar window; reconcile runs every 400 ms.
  function sidebarWindows() {
    return null;
  }
  function sidebarWindowsFromApi() {
    let any = false;
    for (const rec of mounts.values()) {
      if (sidebarWindowEl(rec.native) || sidebarWindowEl(rec.mountEl)) { any = true; break; }
    }
    if (!any) return null;
    try {
      const list = host.api?.ui?.rightSidebar?.getWindows?.();
      return Array.isArray(list) ? list : null;
    } catch { return null; }
  }
  // The window header's caret says open or closed. Reading it costs nothing; asking Roam for
  // getWindows() on every 400 ms reconcile tick cost ~6 ms per tick with 140 sidebar windows.
  function windowIsCollapsed(win) {
    if (!win) return false;
    if (win.classList?.contains?.("rm-sidebar-window--collapsed") || win.classList?.contains?.("collapsed")) return true;
    for (const child of win.children || []) {
      if (!child.classList?.contains?.("window-headers")) continue;
      return Boolean(child.querySelector?.(".rm-caret")?.classList?.contains?.("rm-caret-closed"));
    }
    return false;
  }
  // The closed bullet sits on the block's own line, not in a nested board.
  function lineClosed(container) {
    for (const child of container.children || []) {
      if (!child.classList?.contains?.("rm-block-main") && !child.classList?.contains?.("rm-block__self")) continue;
      if (classWithin(child, "rm-bullet--closed") || classWithin(child, "rm-caret-closed")) return true;
    }
    return false;
  }
  function classWithin(node, name) {
    if (!node || node.classList?.contains?.("rm-block-children")) return false;
    if (node.classList?.contains?.(name)) return true;
    for (const child of node.children || []) {
      if (classWithin(child, name)) return true;
    }
    return false;
  }
  // The board's own block folds its outline. Only an ancestor fold hides the diagram.
  function ancestorClosed(node) {
    let own = false;
    for (let cur = node; cur; cur = cur.parentElement) {
      if (!cur.classList?.contains?.("roam-block-container")) continue;
      if (!own) { own = true; continue; }
      if (cur.classList.contains("rm-block--closed") || lineClosed(cur)) return true;
    }
    return false;
  }
  function hostHides(rec, windows) {
    const win = sidebarWindowEl(rec.native) || sidebarWindowEl(rec.mountEl);
    if (windowIsCollapsed(win, windows)) return true;
    return ancestorClosed(rec.native) || ancestorClosed(rec.mountEl);
  }
  function ensureViewportWatch() {
    if (viewportWatch || typeof IntersectionObserver !== "function") return;
    viewportWatch = new IntersectionObserver((entries) => {
      const windows = sidebarWindows();
      for (const entry of entries) {
        const rec = recByMount.get(entry.target);
        if (!rec || !mounts.has(rec.native)) continue;
        rec.seen = Boolean(entry.isIntersecting);
        // A hide collapses the box. That false reading is not "scrolled away".
        if (!hostHides(rec, windows)) rec.seenLive = rec.seen;
        applyVisibility(rec, windows, true);
      }
    }, { rootMargin: "60px" });
  }
  // fromObserver is the viewport callback. Reconcile only applies host hides,
  // so a board parked for leaving the viewport is not rebuilt on the next 400 ms pass.
  function applyVisibility(rec, windows, fromObserver) {
    if (!rec || stopped || !mounts.has(rec.native)) return;
    if (rec.fullscreen || holdsFocus(rec)) {
      if (rec.dormant) wake(rec);
      return;
    }
    const hidden = hostHides(rec, windows);
    if (hidden) {
      if (!rec.hostParked) {
        rec.seenBeforeHost = rec.seenLive === true || (rec.seenLive == null && Boolean(rec.view));
      }
      rec.hostParked = true;
      hibernate(rec, { force: true });
      return;
    }
    if (rec.hostParked) {
      rec.hostParked = false;
      const back = rec.seenBeforeHost === true || rec.seen === true;
      rec.seenBeforeHost = undefined;
      if (back) wake(rec);
      return;
    }
    if (!fromObserver) return;
    if (rec.seen === true) { if (rec.dormant) wake(rec); }
    else if (rec.seen === false) hibernate(rec);
  }
  function hibernate(rec, { force = false } = {}) {
    if (speedFlags().parking === false) return;
    if (!rec || rec.dormant || rec.fullscreen || !rec.view) return;
    if (holdsFocus(rec)) return;
    const height = rec.mountEl.getBoundingClientRect?.().height || 0;
    if (height < 40 && !force) return;
    const vp = cameraOf(rec);
    if (vp) rec.parkedVp = vp;
    rec.mountEl.style.minHeight = `${Math.max(40, Math.round(height))}px`;
    saveSketchNow(rec);
    forgetSketch(rec);
    try { rec.off?.(); } catch { /* ignore */ }
    rec.off = null;
    try { rec.view.dispose(); } catch (error) { console.warn("[plexus-diagram] hibernate failed", error); }
    try { rec.session?.release?.(); } catch (error) { console.warn("[plexus-diagram] session release failed", error); }
    rec.view = null;
    rec.session = null;
    rec.dormant = true;
    // Parking disposes the pool too. A scrolled-away mount holds no detached session.
    dropKeptFor(rec);
  }
  function wake(rec) {
    if (!rec || !rec.dormant || stopped || rec.mountEl.isConnected === false) return;
    rec.dormant = false;
    const wakeTail = () => {
      if (rec.session?.board?.virtual) markCollapsed(currentUid(rec));
      else if (!embedOwnerUid(rec.native, (id) => host.blockString?.(id))) collapseOnce(currentUid(rec), rec.native);
      if (currentUid(rec) === rec.uid) migrateLegacy(rec);
      applyShow(rec);
    };
    let painted = rec.snapPaint || null;
    rec.snapPaint = null;
    if (!painted && !claimAliveKept(rec)) {
      if (rec.openT0 == null) openStart(rec, "wake");
      painted = paintSnapFor(rec, rec.parkedVp || null);
    }
    if (painted && !claimAliveKept(rec)) {
      try {
        rec.view = beginSnapHandoff(rec, painted, {
          viewport: rec.parkedVp || null,
          readUid: currentUid(rec),
          acquire: () => {
            rec.session = acquireSession(currentUid(rec), { host, settings: liveSettings, ...virtualOptions(rec.virtual && virtualUids.has(currentUid(rec))) });
            if (!rec.session?.board) {
              rec.session?.release?.();
              rec.session = null;
              return false;
            }
            return true;
          },
          onLive: () => {
            rec.off = watchRec(rec);
            publishCards(rec.session?.board);
            wakeTail();
          },
        });
      } catch (error) {
        dropSnapPaint(rec, painted);
        noteMountFail(currentUid(rec), error);
        unmount(rec);
      }
      return;
    }
    if (painted) dropSnapPaint(rec, painted);
    rec.mountEl.style.minHeight = "";
    try {
      if (!claimAlive(rec, rec.uid, rec.native)) {
        rec.session = acquireSession(currentUid(rec), { host, settings: liveSettings, ...virtualOptions(rec.virtual && virtualUids.has(currentUid(rec))) });
        if (!rec.session?.board) {
          rec.session?.release?.();
          unmount(rec);
          return;
        }
        rec.view = mountRecView(rec, { viewport: rec.parkedVp || null });
        rec.off = watchRec(rec);
        publishCards(rec.session?.board);
      }
      if (rec.session.board.virtual) markCollapsed(currentUid(rec));
      else if (!embedOwnerUid(rec.native, (id) => host.blockString?.(id))) collapseOnce(currentUid(rec), rec.native);
      if (currentUid(rec) === rec.uid) migrateLegacy(rec);
      applyShow(rec);
    } catch (error) {
      noteMountFail(currentUid(rec), error);
      unmount(rec);
    }
  }

  // C2 (UX4): a fullscreen board unmounted while the route still opens it is about to come back; its cover stays.
  let coverHold = null;
  function dropCoverHold(force = false) {
    if (!coverHold) return;
    if (!force && Date.now() - coverHold.at < COVER_HOLD_MS && !routeLeftZoomedDiagram(coverHold.uid)) return;
    coverHold = null;
    holdFsCover(doc, false);
  }

  function unmount(rec) {
    if (!rec || !mounts.has(rec.native)) return;
    if (rec.historyId) boardHistory.forget(rec.historyId);
    if (rec.fullscreen && !stopped && active() && !routeLeftZoomedDiagram(rec.uid)) {
      coverHold = { uid: rec.uid, at: Date.now() };
      holdFsCover(doc, true);
    }
    // A zoomed board opens fullscreen. Leaving the page leaves fullscreen first, so that board
    // can be kept too; fullscreen-on-zoom puts it back when the page returns.
    if (rec.fullscreen && pageLeft(rec) && rec.view && !rec.view.sketchStandIn) setFullscreen(rec, false);
    const keep = pageLeft(rec) && canPool(rec);
    const viewport = keep ? cameraOf(rec) : null;
    const crumbs = keep ? crumbCopy(rec.crumbs) : null;
    saveSketchNow(rec);
    forgetSketch(rec);
    viewportWatch?.unobserve(rec.mountEl);
    recByMount.delete(rec.mountEl);
    mounts.delete(rec.native);
    syncBoardClass(doc, mounts.size > 0);
    const boardUid = rec.session?.board?.uid || rec.uid;
    publicEmit("unmount", { boardUid });
    let still = false;
    for (const other of mounts.values()) {
      if (other.session?.board?.uid === boardUid) still = true;
    }
    if (!still && boardUid) {
      cardNoter.forget(boardUid);
      boardChips.dispose();
      boardChips.scan(doc?.body);
      cardChips.scan(doc?.body);
    }
    try { rec.off?.(); } catch { /* ignore */ }
    rec.off = null;
    dropKeptFor(rec);
    if (keep) {
      try { rec.session?.pauseWatches?.(); } catch { /* a session without watches just stays held */ }
      suspendView(rec.view);
      rememberAlive(rec, viewport, crumbs);
      rec.view = null;
      rec.session = null;
    } else {
      try { rec.view?.dispose?.(); } catch (error) { console.warn("[plexus-diagram] view dispose failed", error); }
      try { rec.session?.release?.(); } catch (error) { console.warn("[plexus-diagram] session release failed", error); }
    }
    rec.mountEl.remove();
    setClassToken(rec.native, NATIVE_HIDDEN_CLASS, false);
    if (rec.titlePanel) rec.titlePanel.style.display = rec.titleDisplay;
    if (!stopped && active() && rec.native?.isConnected !== false) {
      const target = rec.native.closest?.(".roam-block-container") || rec.native;
      sharedBgBudget().idle(() => {
        if (!stopped && active() && target?.isConnected !== false) relChips.scan(target);
      }, { timeout: 1500, label: "chips" });
    }
  }

  const uidByNative = new WeakMap();
  const outlineOwnerByNative = new WeakMap(); // native -> uid of the enhanced board whose outline it sits in

  // A .rm-diagram inside an enhanced ancestor board's outline is Roam's bullet copy of a card, never a board to mount.
  // Roots (zoomed block, sidebar window, block-ref embeds) have no enhanced ancestor container.
  function insideEnhancedOutline(native) {
    const cached = outlineOwnerByNative.get(native);
    if (cached) {
      if (isBoardEnhanced(cached)) return true;
      outlineOwnerByNative.delete(native);
    }
    const own = native.closest?.(BLOCK_CONTAINER_SELECTOR);
    let container = own ? own.parentElement?.closest?.(BLOCK_CONTAINER_SELECTOR) : null;
    while (container) {
      const uid = blockContainerUid(container, isDiagramUid);
      if (uid && isBoardEnhanced(uid)) {
        outlineOwnerByNative.set(native, uid);
        return true;
      }
      container = container.parentElement?.closest?.(BLOCK_CONTAINER_SELECTOR);
    }
    return false;
  }

  function dropConvert(native) {
    const hit = convertButtons.get(native);
    if (!hit) return;
    convertButtons.delete(native);
    hit.el.remove();
  }

  // Auto mode: a native diagram that already has shapes stays native, with one button that imports it.
  // Importing writes many blocks, so it never happens on open.
  function syncConvert(native, uid) {
    const want = Boolean(uid) && active() && settings[SETTING_IDS.autoEnhance] !== false
      && autoCache.get(uid)?.kind === "convert"
      && native.isConnected !== false
      && !native.closest?.(".bp3-portal")
      && !insideEnhancedOutline(native);
    if (!want) {
      dropConvert(native);
      return;
    }
    const have = convertButtons.get(native);
    if (have && have.uid === uid && have.el.isConnected !== false) return;
    dropConvert(native);
    const el = doc.createElement("button");
    el.type = "button";
    el.className = "pxd-convert pxd-convert--chip";
    el.textContent = CONVERT_LABEL;
    el.title = CONVERT_TITLE;
    el.addEventListener("pointerdown", (event) => event.stopPropagation?.());
    el.addEventListener("click", (event) => {
      event.preventDefault?.();
      event.stopPropagation?.();
      if (!active() || el.disabled) return;
      el.disabled = true;
      enhanceCommand({}, uid)
        .catch((error) => console.warn("[plexus-diagram] Enhance failed", error))
        .finally(() => { el.disabled = false; });
    });
    native.after(el);
    convertButtons.set(native, { el, uid });
  }

  function consider(native, options) {
    if (stopped || !native || mounts.has(native) || native.isConnected === false) return;
    if (!active()) {
      dropConvert(native);
      return;
    }
    // A native diagram nested inside a hidden native (or inside our own overlay) is not a board of its own.
    if (native.parentElement?.closest?.(".pxd-native-hidden, .pxd-root")) return;
    const readString = (id) => host.blockString?.(id);
    let uid = uidByNative.get(native);
    if (uid === undefined) {
      uid = findDiagramUidFromEl(native, isDiagramUid) || null;
      // An embed's nearest block input is often the embed block, not the board.
      if (!uid || !isBoardEnhanced(uid)) {
        const fromEmbed = embedBoardUid(native, readString);
        if (fromEmbed && isBoardEnhanced(fromEmbed)) uid = fromEmbed;
      }
      uidByNative.set(native, uid);
    }
    // Roam draws `{{diagram ((uid))}}` as a plain button. Only that exact form is a board; `{{diagram foo}}` stays a button.
    if (native.matches?.(REF_BUTTON_SELECTOR)) {
      const ref = uid ? parseBoardRef(readString(uid)) : null;
      if (!ref || ref.colon) return;
    }
    if (!uid || !isBoardEnhanced(uid)) {
      syncConvert(native, uid);
      return;
    }
    if (insideEnhancedOutline(native)) {
      // An outline copy stays native; exempt it from the pre-paint guard so its bullet is not blank.
      setClassToken(native, OUTLINE_NATIVE_CLASS, true);
      setClassToken(titlePanelOf(native), OUTLINE_NATIVE_CLASS, true);
      return;
    }
    // One plexus root per embed. A second .rm-diagram in that same copy stays native-hidden.
    const scope = embedScope(native, readString);
    if (scope) {
      for (const rec of mounts.values()) {
        if (embedScope(rec.native, readString) === scope) {
          setClassToken(native, NATIVE_HIDDEN_CLASS, true);
          return;
        }
      }
    }
    if (mountCooling(uid)) return;
    mount(uid, native, { ...options, virtual: virtualUids.has(uid) && !trusted.has(uid) });
  }

  function noteMountFail(uid, error) {
    const prev = mountFail.get(uid);
    const n = (prev?.n || 0) + 1;
    const wait = n <= MOUNT_BACKOFF_MS.length ? MOUNT_BACKOFF_MS[n - 1] : Infinity;
    mountFail.set(uid, { n, until: wait === Infinity ? Infinity : Date.now() + wait });
    if (!prev) console.warn("[plexus-diagram] Mount failed; native diagram restored", uid, error);
  }

  function mountCooling(uid) {
    const hit = mountFail.get(uid);
    return Boolean(hit && Date.now() < hit.until);
  }

  function outlineImage(uid) {
    if (!doc || !uid) return null;
    for (const node of doc.querySelectorAll(".roam-block-container")) {
      if (node.getAttribute?.("data-block-uid") !== uid) continue;
      const img = node.querySelector?.("img.rm-inline-img");
      if (img) return img;
    }
    return null;
  }

  // Only the zoomed block itself goes fullscreen. A copy in the right sidebar, or in that page's linked
  // references (a board that mentions itself, a ref to it), stays inline: two fullscreen copies stack and the
  // top one takes every click (live 2026-10-06).
  function isSecondaryMount(rec) {
    if (isSidebarMount(rec)) return true;
    const inRefs = (node) => Boolean(node?.closest?.(".rm-reference-item, .rm-reference-main, .rm-mentions"));
    return inRefs(rec.native) || inRefs(rec.mountEl);
  }

  function isSidebarMount(rec) {
    return inRightSidebar(rec.native) || inRightSidebar(rec.mountEl);
  }

  function allowShowMount(rec) {
    const sidebar = isSidebarMount(rec);
    if (showWhere === "sidebar") return sidebar;
    if (!sidebar) return true;
    const main = [...mounts.values()].some((other) => other !== rec && other.view && !isSidebarMount(other) && (other.uid === rec.uid || currentUid(other) === rec.uid || other.uid === currentUid(rec)));
    return !main;
  }

  function applyShow(rec) {
    const entry = showStash.peek();
    if (!entry || !rec?.view) return;
    if (!allowShowMount(rec)) return;
    // One stash entry is applied once per mount. Later wakes and hash changes must not snap the camera back.
    if (rec.shown === entry) return;
    let text = "";
    try { text = host.blockString?.(entry.uid) || ""; } catch { return; }
    const region = parseRegion(text);
    const imageKind = region && !region.error && (
      (region.owner === "plexus-diagram" && region.supported === true && region.kind === "img")
      || region.kind === "imgpoly" || region.kind === "imgrect"
    );
    if (!imageKind && (region?.owner !== "plexus-diagram" || region?.supported !== true)) return;
    if (region.kind === "img" || region.kind === "imgpoly" || region.kind === "imgrect") {
      let hit = null;
      try { hit = host.showOnBoard?.(region.drawingUid) || null; } catch { hit = null; }
      if (!hit?.boardUid || !hit.cardUid) return;
      if (hit.boardUid !== currentUid(rec) && hit.boardUid !== rec.uid) return;
      rec.shown = entry;
      const shown = imageRegionFrac(region);
      try { rec.view.applyShow?.({ kind: "img", f: shown ? [shown.rx, shown.ry, shown.rw, shown.rh] : region.f, p: region.p, cardUid: hit.cardUid }); } catch { /* view gone */ }
      return;
    }
    if (region.kind !== "view") return;
    const boardUid = region.drawingUid;
    if (boardUid !== currentUid(rec)) {
      const trail = seedCrumbs(boardUid);
      if (trail[0]?.uid === rec.uid && trail.length > 1) {
        rec.shown = entry;
        visit(rec, trail);
        queueMicrotask(() => {
          if (stopped || mounts.get(rec.native) !== rec) return;
          if (currentUid(rec) !== boardUid || !rec.view) return;
          try { rec.view.applyShow?.({ kind: "view", v: region.v, ids: region.ids || [] }); } catch { /* view gone */ }
        });
        return;
      }
      if (rec.uid !== boardUid && currentUid(rec) !== boardUid) return;
    }
    if (currentUid(rec) !== boardUid) return;
    rec.shown = entry;
    try { rec.view.applyShow?.({ kind: "view", v: region.v, ids: region.ids || [] }); } catch { /* view gone */ }
  }

  function applyShowAll() {
    for (const rec of [...mounts.values()]) applyShow(rec);
  }

  function revealMain(boardUid) {
    if (!boardUid) return;
    for (const rec of mounts.values()) {
      if (isSidebarMount(rec)) continue;
      if (rec.uid !== boardUid && currentUid(rec) !== boardUid) continue;
      try { (rec.mountEl || rec.native)?.scrollIntoView?.({ block: "center" }); } catch { /* no layout */ }
    }
  }

  function openPageUid() {
    try {
      const uid = host.api?.ui?.getOpenPageOrBlockUid?.() || "";
      if (uid) return uid;
    } catch { /* the hash is the fallback */ }
    return pageUidFromHash(globalThis.location?.hash || "");
  }

  function pulseOutline(img, frac) {
    if (!img || !doc) return;
    const ms = motionProfile(resolveMotion(settings[SETTING_IDS.motion])).pulseMs;
    const f = Array.isArray(frac) ? frac : [frac?.rx, frac?.ry, frac?.rw, frac?.rh];
    const viewH = () => doc.defaultView?.innerHeight || 0;
    let node = null;
    const place = () => {
      try { img.scrollIntoView?.({ block: "center", behavior: "instant" }); } catch { /* no layout */ }
      const box = img.getBoundingClientRect?.();
      if (!box || !(box.width > 0) || !(box.height > 0)) return false;
      if (ms > 0) {
        if (!node) {
          node = doc.createElement("div");
          node.className = "pxd-item--pulse";
          node.style.position = "fixed";
          node.style.pointerEvents = "none";
          doc.body.append(node);
          const drop = () => node.remove();
          lifecycle.timeout(drop, ms);
          lifecycle.add(drop);
        }
        node.style.left = `${(box.left || 0) + Number(f[0] || 0) * box.width}px`;
        node.style.top = `${(box.top || 0) + Number(f[1] || 0) * box.height}px`;
        node.style.width = `${Number(f[2] || 0) * box.width}px`;
        node.style.height = `${Number(f[3] || 0) * box.height}px`;
      }
      const vh = viewH();
      return box.top >= 0 && box.bottom <= vh + 1;
    };
    const kick = (left) => {
      if (stopped) return;
      place();
      if (left > 0) lifecycle.timeout(() => kick(left - 1), 100);
    };
    kick(10);
  }

  function openOutlineImage(pageUid, drawingUid, frac) {
    if (!pageUid) return;
    // R6 F1b S2: the image is on a Roam page: the surface closes onto the page under it, or steps aside for another.
    if (surface) {
      if (openPageUid() === pageUid) closeSurface();
      else leaveSurface();
    }
    const landed = (left) => {
      if (stopped) return;
      const img = outlineImage(drawingUid);
      if (!img) {
        if (left > 0) lifecycle.timeout(() => landed(left - 1), 150);
        return;
      }
      pulseOutline(img, frac);
    };
    if (openPageUid() === pageUid) {
      landed(8);
      return;
    }
    try { host.openPage?.(pageUid); } catch { /* host unavailable */ }
    let tries = 0;
    const wait = () => {
      if (stopped) return;
      if (openPageUid() === pageUid) {
        landed(8);
        return;
      }
      tries += 1;
      if (tries >= 8) return;
      lifecycle.timeout(wait, 150);
    };
    lifecycle.timeout(wait, 150);
  }

  function openImageTarget(region, regionUid, shiftKey) {
    let hit = null;
    try { hit = host.showOnBoard?.(region.drawingUid) || null; } catch { hit = null; }
    let pageUid = "";
    try { pageUid = host.blockPageUid?.(region.drawingUid) || ""; } catch { pageUid = ""; }
    const target = resolveRegionTarget(hit, { blockUid: region.drawingUid, pageUid });
    if (shiftKey) {
      if (target.kind === "board") {
        try { host.openInSidebar?.(target.boardUid, "block"); } catch { /* host unavailable */ }
        applyShowAll();
      }
      return;
    }
    if (target.kind === "board") {
      revealMain(target.boardUid);
      // The stash applies when the board mounts on its zoomed route; a board already there takes it once it shows it.
      if (openDiagram(target.boardUid).rec) waitZoomedMount(target.boardUid, null, 160, (rec) => { if (rec) applyShowAll(); });
      return;
    }
    const shown = imageRegionFrac(region);
    openOutlineImage(target.pageUid, region.drawingUid, shown ? [shown.rx, shown.ry, shown.rw, shown.rh] : region.f);
  }

  function openViewTarget(region, regionUid, shiftKey) {
    const boardUid = region.drawingUid;
    if (shiftKey) {
      try { host.openInSidebar?.(boardUid, "block"); } catch { /* host unavailable */ }
      applyShowAll();
      return;
    }
    revealMain(boardUid);
    // The stash applies when the board mounts on its zoomed route; a board already there takes it once it shows it.
    if (openDiagram(boardUid).rec) waitZoomedMount(boardUid, null, 160, (rec) => { if (rec) applyShowAll(); });
  }

  function loadViewBoard(region) {
    const id = region?.drawingUid;
    if (!id) return null;
    const hit = viewBoards.get(id);
    if (hit && Date.now() - hit.at < VIEW_BOARD_TTL_MS) {
      // Least recently used goes first when the cap trims: a viewed board moves to the end.
      viewBoards.delete(id);
      viewBoards.set(id, hit);
      return hit.board;
    }
    let session = null;
    let board = null;
    try {
      session = acquireSession(id, { host, settings: liveSettings });
      board = session?.board || null;
    } catch {
      board = null;
    } finally {
      try { session?.release?.(); } catch { /* already released */ }
    }
    viewBoards.delete(id);
    viewBoards.set(id, { board, at: Date.now() });
    while (viewBoards.size > 12) viewBoards.delete(viewBoards.keys().next().value);
    return board;
  }

  function popButton(parent, text, shiftKey, onOpen) {
    const button = (parent.ownerDocument || doc).createElement("button");
    button.type = "button";
    button.textContent = text;
    button.addEventListener("pointerdown", (event) => event.stopPropagation?.());
    button.addEventListener("click", (event) => {
      event.preventDefault?.();
      event.stopPropagation?.();
      onOpen?.({ shiftKey });
    });
    parent.append(button);
    return button;
  }

  function sizedInline(node, w, h) {
    node.style.setProperty("display", "inline-block", "important");
    node.style.width = `${w}px`;
    node.style.height = `${h}px`;
  }

  function fillImagePopover(el, button, region, onOpen) {
    const popDoc = el.ownerDocument || doc;
    const crop = button?.parentElement?.querySelector?.(".pxd-region-crop");
    const img = crop?.querySelector?.("img");
    const box = previewImageBox(img?.naturalWidth, img?.naturalHeight);
    if (box) {
      const preview = popDoc.createElement("span");
      preview.className = "pxd-region-preview";
      preview.style.position = "relative";
      preview.style.overflow = "hidden";
      sizedInline(preview, box.w, box.h);
      if (img?.src) {
        const pic = popDoc.createElement("img");
        pic.alt = region.caption || "";
        pic.draggable = false;
        pic.src = img.src;
        pic.style.position = "absolute";
        pic.style.left = "0";
        pic.style.top = "0";
        pic.style.width = `${box.w}px`;
        pic.style.height = `${box.h}px`;
        const clip = region.p ? polygonClipPath(region.p) : "";
        if (clip) pic.style.clipPath = clip;
        preview.append(pic);
      }
      const shown = imageRegionFrac(region);
      const hole = holeRect(box, shown ? [shown.rx, shown.ry, shown.rw, shown.rh] : region.f);
      if (hole) {
        const veil = (x, y, w, h) => {
          if (!(w > 0) || !(h > 0)) return;
          const s = popDoc.createElement("span");
          s.className = "pxd-region-veil";
          s.style.position = "absolute";
          s.style.left = `${x}px`;
          s.style.top = `${y}px`;
          s.style.background = "rgba(0,0,0,0.4)";
          s.style.pointerEvents = "none";
          sizedInline(s, w, h);
          preview.append(s);
        };
        veil(0, 0, box.w, hole.y);
        veil(0, hole.y, hole.x, hole.h);
        veil(hole.x + hole.w, hole.y, box.w - hole.x - hole.w, hole.h);
        veil(0, hole.y + hole.h, box.w, box.h - hole.y - hole.h);
        const holeSpan = popDoc.createElement("span");
        holeSpan.className = "pxd-region-hole";
        holeSpan.style.position = "absolute";
        holeSpan.style.left = `${hole.x}px`;
        holeSpan.style.top = `${hole.y}px`;
        holeSpan.style.pointerEvents = "none";
        sizedInline(holeSpan, hole.w, hole.h);
        preview.append(holeSpan);
      }
      el.append(preview);
    }
    const caption = popDoc.createElement("span");
    caption.className = "pxd-region-pop__caption";
    caption.textContent = region.caption || "";
    el.append(caption);
    popButton(el, "Open", false, onOpen);
    popButton(el, "Open in sidebar", true, onOpen);
  }

  function fillViewPopover(el, region, onOpen) {
    const popDoc = el.ownerDocument || doc;
    const board = loadViewBoard(region);
    if (board) {
      const svg = drawViewMap(popDoc, el, viewMapModel(board, region.v, region.ids));
      const w = parseFloat(svg.style.width);
      const h = parseFloat(svg.style.height);
      if (w > 0 && h > 0) {
        svg.style.width = "480px";
        svg.style.height = `${(480 * h) / w}px`;
      }
    }
    if (region.caption) {
      const caption = popDoc.createElement("span");
      caption.textContent = region.caption;
      el.append(caption);
    }
    popButton(el, "Open", false, onOpen);
    popButton(el, "Open in sidebar", true, onOpen);
  }

  function rememberPin(hash) {
    const target = pxdPinTarget(String(hash || ""));
    if (!target?.pinUid) return;
    pendingPin = { pinUid: target.pinUid, until: Date.now() + 8000 };
  }
  function tryPendingPin() {
    if (!pendingPin) {
      const noted = takePendingPin(Date.now());
      if (noted) pendingPin = noted;
    }
    const pending = pendingPin;
    if (!pending) return;
    if (Date.now() > pending.until) { pendingPin = null; return; }
    let text = "";
    try { text = host.blockString?.(pending.pinUid) || ""; } catch { text = ""; }
    if (!text) return;
    const region = parseRegion(text);
    if (!region) { pendingPin = null; return; }
    region.uid = pending.pinUid;
    const plan = pinOpenPlan(region);
    if (!plan) { pendingPin = null; return; }
    for (const rec of mounts.values()) {
      let opened = false;
      try { opened = rec.view?.openPin?.(plan) === true; } catch { opened = false; }
      if (opened) { pendingPin = null; return; }
    }
  }
  async function loadPinCrop({ url, page, frac }) {
    const safe = pinPdfUrl(url);
    if (!safe || !Array.isArray(frac) || frac.length < 4) return "";
    const lib = (doc?.defaultView || globalThis).pdfjsLib;
    if (!lib || typeof lib.getDocument !== "function") return "";
    const lease = await pinPdfDocs.acquire(safe, async () => {
      const task = lib.getDocument({ url: safe });
      const pdf = task?.promise ? await task.promise : await task;
      return pdf && typeof pdf.getPage === "function" ? pdf : null;
    });
    if (!lease) return "";
    try {
      const pdfPage = await lease.doc.getPage(Number(page));
      if (!pdfPage || typeof pdfPage.getViewport !== "function") return "";
      const viewport = pdfPage.getViewport({ scale: 2 });
      const vw = Number(viewport?.width) || 0;
      const vh = Number(viewport?.height) || 0;
      if (!(vw > 0) || !(vh > 0)) return "";
      const left = frac[0] * vw;
      const top = frac[1] * vh;
      const width = Math.max(1, frac[2] * vw);
      const height = Math.max(1, frac[3] * vh);
      const canvas = doc.createElement("canvas");
      canvas.width = Math.ceil(width);
      canvas.height = Math.ceil(height);
      const ctx = canvas.getContext?.("2d");
      if (!ctx || typeof pdfPage.render !== "function") return "";
      const task = pdfPage.render({ canvasContext: ctx, viewport, transform: [1, 0, 0, 1, -left, -top] });
      if (task?.promise) await task.promise;
      return typeof canvas.toDataURL === "function" ? canvas.toDataURL("image/png") || "" : "";
    } finally {
      lease.release();
    }
  }
  function openPinOnBoard(plan) {
    if (!plan) return false;
    for (const rec of mounts.values()) {
      let opened = false;
      try { opened = rec.view?.openPin?.(plan) === true; } catch { opened = false; }
      if (opened) return true;
    }
    return false;
  }
  function considerRegionButton(button) {
    if (!active() || !button || button.getAttribute?.("data-plexus-owner")) return;
    const uid = regionUidForButton(button, (id) => {
      try { return host.blockString?.(id) || ""; } catch { return ""; }
    });
    if (!uid) return;
    let text = "";
    try { text = host.blockString?.(uid) || ""; } catch { return; }
    if (isSheetString(text)) {
      const chip = mountSheetChip({ doc, button });
      if (chip.el) regionCrops.set(button, () => { chip.destroy(); regionCrops.delete(button); });
      return;
    }
    const region = parseRegion(text);
    const ours = Boolean(region && region.owner === "plexus-diagram" && region.supported === true && !region.error);
    const plexusImage = Boolean(region && !region.error && (region.kind === "imgpoly" || region.kind === "imgrect"));
    if (!ours && !plexusImage) return;
    if (region.kind === "pdf") {
      if (settings[SETTING_IDS.regionsInline] === false) return;
      region.uid = uid;
      let pdfText = "";
      try { pdfText = host.blockString?.(region.drawingUid) || ""; } catch { pdfText = ""; }
      const handle = mountPdfPin({
        doc,
        button,
        region: { ...region, url: pinPdfUrl(pdfMacroUrl(pdfText)) },
        loadCrop: loadPinCrop,
        surrounding: "",
        boardsOf: async (pinUid) => {
          if (!pinUid || typeof host.q !== "function") return [];
          let rows = [];
          try { rows = host.q(PIN_BOARDS_QUERY, pinUid) || []; } catch { rows = []; }
          return boardsFromRefs(rows).map((row) => ({ ...row, title: firstLine(row.string) || row.uid }));
        },
        writeText: (value) => {
          const clip = doc?.defaultView?.navigator?.clipboard;
          if (typeof clip?.writeText === "function") return clip.writeText(value);
          return undefined;
        },
        onOpen: ({ mode, region: pin, board }) => {
          const plan = pinOpenPlan(pin);
          if (mode === "sidebar") {
            try { host.openInSidebar?.(plan?.pdfUid || pin?.drawingUid); } catch { /* host */ }
            return;
          }
          if (mode === "board" && board?.uid) {
            openDiagram(board.uid);
            return;
          }
          if (!plan) return;
          let pageUid = "";
          const opened = openPinOnBoard(plan);
          if (!opened) { try { pageUid = host.blockPageUid?.(plan.pdfUid) || ""; } catch { pageUid = ""; } }
          const fallback = pinOpenFallback({ opened, plan, pageUid, now: Date.now() });
          if (!fallback) return;
          pendingPin = fallback.pending;
          try { host.openPage?.(fallback.openPage); } catch { /* host */ }
        },
        root: doc.body,
      });
      if (handle.el) regionCrops.set(button, () => { handle.destroy(); regionCrops.delete(button); });
      return;
    }
    if (region.kind !== "img" && region.kind !== "imgpoly" && region.kind !== "imgrect" && region.kind !== "view") return;
    const box = imageRegionFrac(region);
    if (box && !region.f) region.f = [box.rx, box.ry, box.rw, box.rh];
    // Off leaves Roam's button and skips the crop. View maps stay.
    if (region.kind !== "view" && settings[SETTING_IDS.regionsInline] === false) return;
    const delayMs = tooltipDelay(settings[SETTING_IDS.tooltipDelay]);
    const obstacles = () => {
      const root = doc?.querySelector?.(".pxd-root");
      return root ? chromeObstacles(root) : [];
    };
    const onOpen = ({ shiftKey } = {}) => {
      showWhere = shiftKey ? "sidebar" : "main";
      showStash.stash({ uid });
      if (region.kind === "view") openViewTarget(region, uid, Boolean(shiftKey));
      else openImageTarget(region, uid, Boolean(shiftKey));
    };
    const buildPopover = (el) => {
      if (region.kind === "view") fillViewPopover(el, region, onOpen);
      else fillImagePopover(el, button, region, onOpen);
    };
    const handle = region.kind === "view"
      ? openRegionView({
        doc,
        button,
        region,
        onOpen,
        delayMs,
        buildPopover,
        obstacles,
        loadBoard: () => loadViewBoard(region),
      })
      : openRegionCrop({
        doc,
        button,
        region,
        onOpen,
        delayMs,
        buildPopover,
        obstacles,
        loadFile: (parsed) => {
          try {
            const src = imageSrc(host.blockString?.(parsed.drawingUid) || "");
            return src && typeof host.getFile === "function" ? host.getFile(src) : null;
          } catch {
            return null;
          }
        },
      });
    const drop = () => {
      handle.destroy();
      regionCrops.delete(button);
    };
    regionCrops.set(button, drop);
  }

  function dropAllTrailStrips() {
    for (const drop of [...trailStrips.values()]) {
      try { drop(); } catch { /* already gone */ }
    }
    trailStrips.clear();
  }

  function stopTitleOf(ref) {
    let text = "";
    try { text = host.blockString?.(ref) || ""; } catch { text = ""; }
    const line = firstLine(text) || String(text).split("\n")[0] || "";
    return line.replace(/^\[\[|\]\]$/g, "").trim().slice(0, 48);
  }

  // pullTree returns the block's children, not the block. Rebuild a node parseTrailBlock can read.
  function trailNodeFromPull(uid) {
    let raw = null;
    try { raw = host.pullTree?.(uid, 3, 40); } catch { raw = null; }
    let props = null;
    try { props = host.pullProps?.(uid) || null; } catch { props = null; }
    let string = "";
    try { string = host.blockString?.(uid) || ""; } catch { string = ""; }
    const mapKid = (n) => ({
      ":block/uid": n?.[":block/uid"] || n?.uid || "",
      ":block/string": n?.[":block/string"] ?? n?.string ?? "",
      ":block/order": n?.[":block/order"] ?? n?.order,
      ":block/props": n?.[":block/props"] ?? n?.props,
      ":block/children": (n?.[":block/children"] || n?.children || []).map(mapKid),
    });
    if (raw && !Array.isArray(raw) && (raw[":block/string"] != null || raw.string != null || raw[":block/uid"])) {
      const kids = raw[":block/children"] || raw.children || [];
      return { ...raw, ":block/uid": raw[":block/uid"] || raw.uid || uid, ":block/children": kids.map(mapKid) };
    }
    const kids = Array.isArray(raw) ? raw : [];
    return {
      ":block/uid": uid,
      ":block/string": string,
      ":block/props": props,
      ":block/children": kids.map(mapKid),
    };
  }

  function fillTrailStrip(button, uid) {
    if (!button || !uid || button.getAttribute?.("data-plexus-owner")) return;
    if ((trailMiss.get(uid) || 0) > Date.now()) return;
    const trail = parseTrailBlock(trailNodeFromPull(uid));
    if (!trail) {
      trailMiss.set(uid, Date.now() + 2000);
      return;
    }
    trailMiss.delete(uid);
    button.setAttribute("data-plexus-owner", "trail");
    if (button.style) button.style.display = "none";
    const strip = doc.createElement("div");
    if (typeof button.insertAdjacentElement === "function") button.insertAdjacentElement("afterend", strip);
    else button.parentNode?.insertBefore?.(strip, button.nextSibling);
    const boardUid = diagramAncestorUid(uid);
    renderTrailStrip(doc, strip, trailStrip(trail.stops, stopTitleOf, 8), {
      onStop(stop) {
        const home = diagramAncestorUid(stop?.uid) || boardUid;
        if (home) void openPublic(home, { card: stop.uid });
      },
      onWalk() {
        if (boardUid) void openPublic(boardUid, { walk: trail.uid });
      },
    });
    const drop = () => {
      try { strip.remove(); } catch { /* gone */ }
      if (button.style) button.style.display = "";
      button.removeAttribute?.("data-plexus-owner");
      trailStrips.delete(button);
    };
    trailStrips.set(button, drop);
  }

  function scanTrails(node) {
    if (!active() || !node) return;
    const found = [];
    if (node.matches?.("button.rm-xparser-default-plexus-trail")) found.push(node);
    if (typeof node.querySelectorAll === "function") {
      try { found.push(...node.querySelectorAll("button.rm-xparser-default-plexus-trail")); } catch { /* not an element */ }
    }
    let seen = 0;
    for (const button of found) {
      if (button.getAttribute?.("data-plexus-owner")) continue;
      if (seen >= 8) break;
      seen += 1;
      // A pasted ((trailUid)) renders the macro inside a block ref: the trail is the ref, not the block holding it.
      const ref = button.closest?.(".rm-block-ref[data-uid]");
      const block = button.closest?.(".roam-block-container[data-block-uid]") || button.closest?.(BLOCK_CONTAINER_SELECTOR);
      const id = ref?.getAttribute?.("data-uid") || block?.getAttribute?.("data-block-uid") || "";
      if (id) fillTrailStrip(button, id);
    }
  }

  function scanRegions(node) {
    if (!active()) return;
    eachRegionButton(node, considerRegionButton);
  }

  function scanAdded(node) {
    for (const diagram of diagramsWithin(node)) consider(diagram);
    // The chip scanners skip board contents, but each still searched the added subtree and its article first:
    // a board mounting 1,500 cards' Roam roots spent ~2 s there. Nodes inside a board skip them.
    if (active() && !node.closest?.(".pxd-root")) {
      relChips.scan(node);
      boardChips.scan(node);
      cardChips.scan(node);
      if (settings[SETTING_IDS.resurface] !== false) resurface.scan(node);
      if (addedZoomHost(node)) zoomChip.sync();
    }
    scanRegions(node);
    scanTrails(node);
  }

  function reconcile() {
    if (stopped) return;
    drawnHash = hashNow();
    syncSlowLog();
    if (active()) atlasShell?.reconcile();
    else atlasShell?.removeEntries();
    if (!active() && surface) closeSurface({ history: false });
    else surfaceReconcile();
    ensureSidebarWatch();
    const windows = sidebarWindows();
    for (const rec of [...mounts.values()]) {
      if (rec.native.isConnected === false || rec.mountEl.isConnected === false) unmount(rec);
      else applyVisibility(rec, windows, false);
    }
    for (const [node, observer] of portalObservers) {
      if (node.isConnected === false) {
        observer.disconnect();
        portalObservers.delete(node);
      }
    }
    for (const native of [...convertButtons.keys()]) {
      if (native.isConnected === false) dropConvert(native);
    }
    // Roam re-renders blocks and takes the button with it. Release the crop so its image URL can go.
    for (const [button, drop] of [...regionCrops]) {
      if (button.isConnected === false) drop();
    }
    for (const [button, drop] of [...trailStrips]) {
      if (button.isConnected === false) drop();
    }
    if (!active()) {
      for (const rec of [...mounts.values()]) unmount(rec);
      for (const native of [...convertButtons.keys()]) dropConvert(native);
      for (const drop of [...regionCrops.values()]) drop();
      dropAllTrailStrips();
      return;
    }
    if (!doc) return;
    tryPendingPin();
    for (const selector of [".rm-diagram", REF_BUTTON_SELECTOR]) {
      for (const diagram of doc.querySelectorAll(selector)) consider(diagram);
    }
    surfaceRestoreTick();
    dropCoverHold();
  }

  function onHash(event) {
    closeChooser();
    atlasShell?.hashchange();
    // R6 F1b S2 (D1.4): a real route change closes the surface; its entries stay, so Back opens it again.
    if (surface && hashNow() !== surface.hash) closeSurface({ history: false });
    rememberPin(hashFromUrl(event?.newURL) || event?.newURL || "");
    const target = pxdTarget(hashFromUrl(event?.newURL));
    if (target?.cardUid && showStash.peek(target.cardUid)) applyShowAll();
    onNavigate();
    navGuardSync();
  }

  // Atlas section 5 step 10: an Atlas open or close on the same hash is not a navigation.
  // Fix R3: every popstate reaches the board history, the Atlas's too: a board step owed while an Atlas entry was on
  // screen is written once that entry is gone.
  function onPopstate(event) {
    const surfaceTook = surfacePopstate(event);
    const atlasTook = atlasShell?.popstate(event) === true;
    const boardTook = boardPopstate(event);
    navLeaveLanded(event);
    navGuardSync();
    if (surfaceTook || atlasTook || boardTook) return;
    // An in-place entry from before a reload, on the same hash: not a navigation (a zoomed board the user took out of
    // full screen stays that way).
    if (boardHistory.stale(event)) return;
    onNavigate();
  }

  function onNavigate() {
    if (coverHold && routeLeftZoomedDiagram(coverHold.uid)) dropCoverHold(true);
    mountFail.clear();
    clearPathCache();
    // The route changed. A uid classified on the previous page has to be read again.
    negativeUntil.clear();
    autoCache.clear();
    for (const rec of mounts.values()) {
      // R6 F1b S2: the surface and the boards it covers keep the state it gave them until it closes.
      if (rec.surface || surface?.under?.includes(rec)) continue;
      if (routeLeftZoomedDiagram(rec.uid)) {
        if (rec.fullscreen) setFullscreen(rec, false);
      } else if (!rec.fullscreen && !isSecondaryMount(rec) && !isLeaving(rec)
        // The one-shot is taken only by the mount it is for, and only when the setting would leave it inline.
        && (settings[SETTING_IDS.fullscreenOnZoom] !== false || atlasShell?.takeForcedFullscreen(rec.uid) === true)) {
        setFullscreen(rec, true);
      }
    }
    reconcile();
    try { zoomChip.sync(); } catch { /* chip */ }
  }

  // ---- commands -------------------------------------------------------------------------------

  function focusedUid(context) {
    return context?.["block-uid"]
      || host.api?.ui?.getFocusedBlock?.()?.["block-uid"]
      || extensionAPI?.ui?.getFocusedBlock?.()?.["block-uid"]
      || null;
  }

  function diagramAncestorUid(uid) {
    if (!uid) return null;
    if (isDiagramString(host.blockString?.(uid))) return uid;
    try {
      const rows = host.q?.(PARENTS_QUERY, uid) || [];
      const hits = rows.filter((row) => isDiagramString(row[1])).map((row) => row[0]);
      if (hits.length < 2) return hits[0] ?? null;
      // Nested boards give several diagram ancestors: take the nearest, the one that has all the others above it.
      const deepest = hits.find((cand) => {
        const above = new Set((host.q?.(PARENTS_QUERY, cand) || []).map((row) => row[0]));
        return hits.every((other) => other === cand || above.has(other));
      });
      return deepest ?? hits[0];
    } catch {
      return null;
    }
  }

  function resolveBoardUid(context) {
    const fromFocus = diagramAncestorUid(focusedUid(context));
    if (fromFocus) return fromFocus;
    const onSurface = surfaceUid();
    if (onSurface) return onSurface;
    const zoomed = diagramUidFromLocation();
    if (zoomed && isDiagramString(host.blockString?.(zoomed))) return zoomed;
    const uids = new Set([...mounts.values()].map((rec) => rec.uid));
    return uids.size === 1 ? [...uids][0] : null;
  }

  // session.enhance() never throws: a board that was already v2 counts as done, any other not-enhanced result failed.
  const enhanceDone = (res) => res?.enhanced === true || res?.reason === "already";
  const enhanceOrThrow = (res) => {
    if (!enhanceDone(res)) throw new Error(res?.reason || "Convert failed");
    return res;
  };

  async function enhanceCommand(context, explicitUid = null) {
    const uid = explicitUid || resolveBoardUid(context);
    if (!uid) {
      console.info("[plexus-diagram] Focus a {{[[diagram]]}} block first");
      return;
    }
    const session = acquireSession(uid, { host, settings: liveSettings });
    let res = null;
    try {
      res = await session.enhance();
    } finally {
      session.release();
    }
    // A failed write leaves the diagram as Roam's: it is not marked enhanced. The result goes back to the caller.
    if (!enhanceDone(res)) return res;
    markEnhanced(uid);
    reconcile();
    return res;
  }

  async function restoreCommand(context) {
    const uid = resolveBoardUid(context);
    if (!uid) return;
    const session = acquireSession(uid, { host, settings: liveSettings });
    try {
      await session.restoreNative();
    } finally {
      session.release();
    }
    markNative(uid);
    for (const rec of [...mounts.values()]) if (rec.uid === uid) unmount(rec);
  }

  async function newWhiteboardCommand(context) {
    const parentUid = focusedUid(context);
    if (!parentUid) {
      console.info("[plexus-diagram] Focus a block first; the whiteboard is created under it");
      return;
    }
    const uid = host.generateUid();
    await host.createBlock({
      parentUid,
      order: "last",
      uid,
      string: NEW_BOARD_STRING,
      props: { plexus: { v: 2 } },
      open: settings[SETTING_IDS.collapseOutline] === false ? undefined : false,
    });
    markEnhanced(uid);
    boardBusyAt = Date.now();
    atlasShell?.boardMounted(uid, { uid, parentUid, string: NEW_BOARD_STRING, title: "", kind: "plexus", cards: 0 });
    atlasShell?.noteOpened(uid);
    openDiagram(uid);
  }

  // Atlas New diagram (section 5): an Untitled board as the last block of today's daily page, or in a level (levels
  // section 7) of that level's page, made first when it is a namespace with no page.
  async function createAtlasBoard({ pageTitle = null } = {}) {
    const title = typeof pageTitle === "string" && pageTitle ? pageTitle : dailyPageTitle(new Date());
    const pageUid = await host.ensurePage(title);
    if (!pageUid) return null;
    const uid = host.generateUid();
    await host.createBlock({
      parentUid: pageUid,
      order: "last",
      uid,
      string: boardString(UNTITLED_BOARD),
      props: { plexus: { v: 2 } },
      open: settings[SETTING_IDS.collapseOutline] === false ? undefined : false,
    });
    markEnhanced(uid);
    atlasShell?.boardMounted(uid, { uid, pageUid, pageTitle: title, parentUid: pageUid, string: boardString(UNTITLED_BOARD), title: "", kind: "plexus", cards: 0 });
    atlasShell?.noteOpened(uid);
    return uid;
  }

  // R6 N1-c: a board renamed from its Atlas tile (F2, the tile menu, or a new tile's name field). Only the title part of
  // its own block string changes (setBoardTitle): one write, one undo step. Every crumb that shows it follows.
  async function renameAtlasBoard(uid, title) {
    const clean = String(title ?? "").replace(/\s+/g, " ").trim();
    if (!uid || !clean) return false;
    let cur = null;
    try { cur = host.blockString?.(uid); } catch { cur = null; }
    if (typeof cur !== "string") return false;
    const next = setBoardTitle(cur, clean);
    if (next !== cur) {
      try { await host.updateString(uid, next); } catch { return false; }
    }
    renamedBoard(uid, clean);
    return true;
  }

  // N5: a board renamed from its crumb. Every trail that holds it (mounted boards and their Back and Forward entries)
  // takes the new name, so a later crumb or Back shows it; the Atlas index reads membership again on its next refresh.
  // Fix R4: title "" is an untitled board: its crumbs read "Untitled board", its Atlas entry keeps "".
  function renamedBoard(uid, title) {
    if (!uid || typeof title !== "string") return;
    const crumbTitle = title || UNTITLED_BOARD;
    const ph = isUntitledBoard(crumbTitle) ? warmPlaceholderFor(uid, { hostPage: hostPageFor(uid) }) : "";
    clearPathCache();
    const fix = (list) => {
      let hit = false;
      for (const c of list || []) {
        if (c?.uid !== uid) continue;
        const nextPh = isUntitledBoard(crumbTitle) ? ph : "";
        if (c.title !== crumbTitle || (c.placeholderTitle || "") !== nextPh) {
          c.title = crumbTitle;
          if (nextPh) c.placeholderTitle = nextPh;
          else delete c.placeholderTitle;
          hit = true;
        }
      }
      return hit;
    };
    for (const rec of mounts.values()) {
      const shown = fix(rec.crumbs);
      for (const entry of rec.back || []) fix(entry?.crumbs);
      for (const entry of rec.forward || []) fix(entry?.crumbs);
      // Another board whose trail passes through the renamed one shows the new name on its crumb.
      if (shown && rec.view?.setCrumbs) { try { rec.view.setCrumbs(rec.crumbs.slice()); } catch { /* the view keeps its trail */ } }
    }
    try { atlasShell?.applyTitle?.(uid, title); } catch { /* the Atlas reads it on open */ }
    try { atlasShell?.touchAll(); } catch { /* the Atlas reads it on open */ }
  }

  // After an Atlas move and after its Undo: paths changed, so the crumbs of mounted boards are read again.
  function refreshCrumbsAfterMove() {
    pathCache.clear();
    hostPageCache.clear();
    for (const rec of mounts.values()) {
      const uid = currentUid(rec);
      if (!uid || !rec.view?.setCrumbs) continue;
      rec.crumbs = trailFor(uid, rec.crumbs);
      try { rec.view.setCrumbs(rec.crumbs.slice(), { hostPage: hostPageFor(uid) }); } catch { /* the view keeps the path it painted */ }
    }
  }

  function allDiagramsCommand() {
    atlasShell?.toggle();
  }

  // Convert all (Atlas section 9): plan, the counts dialog, then one diagram at a time through Enhance.
  let convertAllDialog = null;
  async function convertAllCommand() {
    if (!atlasShell || convertAllDialog?.isOpen()) return;
    let stop = false;
    let running = false;
    let plan = null;
    const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
    const dialog = createConvertDialog({
      doc,
      onConvert: () => { void run(); },
      onStop: () => { stop = true; },
      onClose: () => {
        stop = true;
        if (convertAllDialog === dialog) convertAllDialog = null;
      },
    });
    convertAllDialog = dialog;
    const run = async () => {
      if (running || !plan) return;
      running = true;
      const result = await runConvertAll({
        items: plan.items,
        pacer: createPacer({ sleep }),
        hold: createSyncHold({ doc }),
        shouldStop: () => stop || stopped || !active(),
        convert: async (uid) => {
          const session = acquireSession(uid, { host, settings: liveSettings });
          let res = null;
          try { res = await session.enhance(); } finally { session.release(); }
          enhanceOrThrow(res);
        },
        // After an unload nothing more is marked: the guard style and the caches are gone with the extension.
        onConverted: (uid) => { if (!stopped) markEnhanced(uid); },
        onProgress: (p) => dialog.progress(p),
      });
      if (stopped) return;
      reconcile();
      void atlasShell?.index()?.refresh?.();
      dialog.finish({ ...result, skipped: plan.skipped.length });
    };
    try {
      if (!atlasShell.ensure()) return;
      const index = atlasShell.index();
      await index.refresh();
      const collapseOutline = settings[SETTING_IDS.collapseOutline] !== false;
      plan = await planConvertAll({
        entries: index.entries(),
        planFor: (entry) => planConvertOne(host, entry.uid, { collapseOutline, virtual: virtualUids.has(entry.uid) }),
        yieldNow: () => sleep(0),
        now: perfNow,
      });
      dialog.setPlan(plan);
    } catch (error) {
      dialog.fail("Could not read the diagrams.");
      console.warn("[plexus-diagram] Convert all failed", error);
    }
  }

  function fullscreenCommand(context) {
    const uid = resolveBoardUid(context);
    const recs = [...mounts.values()].filter((rec) => !uid || rec.uid === uid);
    const rec = recs.find((r) => r.native.isConnected !== false) || recs[0];
    if (rec) setFullscreen(rec, !rec.fullscreen);
  }

  function targetView(context) {
    const uid = resolveBoardUid(context);
    const recs = [...mounts.values()].filter((rec) => !uid || rec.uid === uid);
    const rec = recs.find((r) => r.native.isConnected !== false) || recs[0];
    return rec?.view ?? null;
  }

  function refreshPictureCommand(context) {
    return targetView(context)?.refreshPicture?.();
  }

  function exportSvgCommand(context) {
    return targetView(context)?.exportSvg?.({ download: true });
  }

  function exportCanvasCommand(context) {
    return targetView(context)?.exportCanvas?.({ download: true });
  }

  function copyOutlineCommand(context) {
    return targetView(context)?.copyOutline?.();
  }

  function addPageCommand(context) {
    return targetView(context)?.addPage?.();
  }

  // Board-scoped: the board the command targets, never every board in the graph.
  function movePdfPagesCommand(context) {
    return targetView(context)?.movePdfsToPages?.();
  }

  function foldTablesCommand(context) {
    return targetView(context)?.foldTableCaptions?.();
  }

  function foldQueriesCommand(context) {
    return targetView(context)?.foldPageQueries?.();
  }

  function foldSectionsCommand(context) {
    return targetView(context)?.foldSections?.(true);
  }

  function unfoldSectionsCommand(context) {
    return targetView(context)?.foldSections?.(false);
  }

  function findRelatedCommand(context) {
    return targetView(context)?.findRelated?.();
  }

  function openLibraryCommand(context) {
    return targetView(context)?.openLibrary?.();
  }

  function toggleRefArrowsCommand(context) {
    return targetView(context)?.toggleRefArrows?.();
  }

  function newDrawingCommand(context) {
    return targetView(context)?.newDrawing?.();
  }

  async function resurfaceCommand(context) {
    if (settings[SETTING_IDS.resurface] === false) return;
    const parentUid = focusedUid(context);
    if (!parentUid) {
      console.info("[plexus-diagram] Focus a block first");
      return;
    }
    await host.createBlock({ parentUid, order: "last", string: "{{[[plexus-resurface]]}}" });
  }

  const sheetActions = [
    [commandLabel("Enhance this diagram"), enhanceCommand],
    [commandLabel("New whiteboard here"), newWhiteboardCommand],
    [commandLabel("Restore native diagram"), restoreCommand],
    [commandLabel("Fullscreen this diagram"), fullscreenCommand],
    [commandLabel("Export board as SVG"), exportSvgCommand],
    [commandLabel("Export board as JSON Canvas"), exportCanvasCommand],
    [commandLabel("Refresh static picture"), refreshPictureCommand],
    [commandLabel("Copy board as text"), copyOutlineCommand],
  ];
  // Sheet only: no slash command and no palette entry (PF-1).
  const sheetOnlyActions = [
    [commandLabel("All diagrams"), allDiagramsCommand],
    [commandLabel("Open the library"), openLibraryCommand],
    [commandLabel("Add page…"), addPageCommand],
    [commandLabel("New drawing here"), newDrawingCommand],
    [commandLabel("Resurface here"), resurfaceCommand],
    [commandLabel("Move PDFs to their own pages"), movePdfPagesCommand],
    [commandLabel("Fold tables under captions"), foldTablesCommand],
    [commandLabel("Fold queries on this page"), foldQueriesCommand],
    [commandLabel("Fold sections in the outline"), foldSectionsCommand],
    [commandLabel("Unfold sections"), unfoldSectionsCommand],
    [commandLabel("Find related to the selected card"), findRelatedCommand],
    [commandLabel("Toggle ref arrows"), toggleRefArrowsCommand],
    [commandLabel("Convert all Roam diagrams to Plexus boards"), convertAllCommand],
    [commandLabel("Copy speed report"), copySpeedReportCommand],
  ];

  function changedSpeedFlags() {
    const now = speedFlags();
    const base = defaultSpeedFlags();
    const out = {};
    for (const k of Object.keys(base)) if (now[k] !== undefined && now[k] !== base[k]) out[k] = now[k];
    return out;
  }
  // R6 D6.2: the slow moments as text, for a bug report. No titles, block text or graph name.
  async function copySpeedReportCommand() {
    const text = await slowLog.reportFull({ version: badge, flags: changedSpeedFlags() });
    const clip = win?.navigator?.clipboard ?? globalThis.navigator?.clipboard;
    let ok = false;
    try { if (typeof clip?.writeText === "function") { await clip.writeText(text); ok = true; } } catch { ok = false; }
    say(ok ? `Speed report copied (${slowLog.moments().length + slowLog.repeating().length} slow moments)` : "Could not copy the speed report");
    return ok;
  }

  function runCommand(label, fn) {
    return (context) => {
      if (!active()) {
        console.info("[plexus-diagram] Command skipped: extension disabled");
        return;
      }
      Promise.resolve(fn(context)).catch((error) => console.warn(`[plexus-diagram] ${label} failed`, error));
    };
  }

  // R7 Q1: where focus was before Roam's palette took it (a library field, a board control), for the sheet to give back.
  const focusMemory = doc ? createFocusMemory(doc) : null;
  lifecycle.add(() => focusMemory?.dispose());
  // Roam's palette blurs the block as soon as a command runs, so the uid is captured first.
  function openCommandSheet(capturedUid) {
    closeCommandSheet();
    const storage = (() => { try { return win?.localStorage ?? null; } catch { return null; } })();
    // Fix R4: modal (its backdrop covers the page): a board or the Atlas behind it leaves every key alone.
    const sheet = createCommandSheet({
      doc,
      entries: [...sheetActions, ...sheetOnlyActions],
      storage,
      onRun: (label, fn) => {
        if (!active()) return;
        const context = capturedUid ? { "block-uid": capturedUid } : {};
        Promise.resolve(fn(context)).catch((error) => console.warn(`[plexus-diagram] ${label} failed`, error));
      },
      onClose: () => { closeCommandSheet = () => {}; },
      // Roam's palette input is gone by now: give focus back to the block that was in edit, else to the last element
      // focused before the palette opened (the library search, a board control).
      fallbackFocus: () => (capturedUid ? doc.querySelector?.(`textarea.rm-block-input[id$="-${capturedUid}"]`) ?? null : null) ?? focusMemory?.last() ?? null,
    });
    closeCommandSheet = () => sheet.close();
  }

  function startBlockParse(blockUid, string) {
    if (!blockUid || !pdfSourceOf(string)) {
      say("Parse PDF needs a block with a PDF in it.");
      return;
    }
    openBlockParse({
      doc,
      host,
      pdfTables,
      blockUid,
      string,
      say,
      // Encrypted graphs and Roam uploads only decrypt through file.get.
      fetchBytes: async (url) => {
        const file = await host.getFile?.(url);
        if (file && typeof file.arrayBuffer === "function") return new Uint8Array(await file.arrayBuffer());
        const res = await win.fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return new Uint8Array(await res.arrayBuffer());
      },
    });
  }

  async function registerCommands() {
    await lifecycle.command(extensionAPI.ui.commandPalette, {
      label: commandLabel("Commands…"),
      callback: (context) => {
        if (!active()) {
          console.info("[plexus-diagram] Command skipped: extension disabled");
          return;
        }
        openCommandSheet(focusedUid(context));
      },
    });
    await lifecycle.command(extensionAPI.ui.commandPalette, {
      label: commandLabel("New whiteboard here"),
      callback: runCommand(commandLabel("New whiteboard here"), newWhiteboardCommand),
    });
    await lifecycle.command(extensionAPI.ui.commandPalette, {
      label: commandLabel("All diagrams"),
      callback: runCommand(commandLabel("All diagrams"), allDiagramsCommand),
    });
    if (extensionAPI.ui?.slashCommand?.addCommand) {
      for (const [label, fn] of sheetActions) {
        await lifecycle.command(extensionAPI.ui.slashCommand, { label, callback: runCommand(label, fn) });
      }
    }
    // A Roam Depot install's extensionAPI.ui has no block menu: use Roam's own.
    const blockMenu = extensionAPI.ui?.blockContextMenu?.addCommand ? extensionAPI.ui.blockContextMenu : win?.roamAlphaAPI?.ui?.blockContextMenu;
    if (blockMenu?.addCommand) {
      await lifecycle.command(blockMenu, {
        label: commandLabel("Enhance"),
        "display-conditional": (event) => isDiagramString(event?.["block-string"]),
        callback: (event) => {
          if (!active()) return;
          enhanceCommand(event).catch((error) => console.warn("[plexus-diagram] Enhance failed", error));
        },
      });
      await lifecycle.command(blockMenu, {
        label: commandLabel("Show on board"),
        "display-conditional": (event) => {
          if (!active()) return false;
          const uid = event?.["block-uid"];
          if (!uid || typeof host.showOnBoard !== "function") return false;
          try {
            const hit = host.showOnBoard(uid);
            return Boolean(hit?.boardUid && hit?.cardUid && hit?.pageUid);
          } catch {
            return false;
          }
        },
        callback: (event) => {
          if (!active()) return;
          const uid = event?.["block-uid"];
          // N2: a block on several boards gets a chooser; one placement opens straight away, as before.
          let list = null;
          if (uid && typeof host.showPlacements === "function") {
            try { list = host.showPlacements(uid); } catch { list = null; }
          }
          const open = (hit) => {
            if (!hit?.pageUid || !hit?.cardUid) return;
            openNestedConnection(hit.boardUid || hit.cardUid, hit.cardUid);
          };
          // The chooser lists boards: two cards of the block on one board are one choice, opened straight away.
          if (Array.isArray(list) && new Set(list.map((h) => h?.boardUid || h?.cardUid)).size > 1) {
            chooseBoard({ rows: list, anchor: blockAnchor(uid), heading: "Show on board", onPick: open });
            return;
          }
          let hit = Array.isArray(list) ? list[0] || null : null;
          if (!Array.isArray(list)) {
            try { hit = uid ? host.showOnBoard?.(uid) : null; } catch { hit = null; }
          }
          open(hit);
        },
      });
      await lifecycle.command(blockMenu, {
        label: commandLabel("Add to board…"),
        "display-conditional": (event) => active() && Boolean(event?.["block-uid"]),
        callback: (event) => {
          if (!active()) return;
          const blockUid = event?.["block-uid"];
          if (!blockUid) return;
          closeAddToBoard();
          const picker = openAddToBoard({
            doc,
            blockUid,
            listBoards: () => host.listBoards?.() ?? [],
            onPick: async (board) => {
              if (!board?.uid || board.uid === blockUid) return false;
              let session = null;
              try {
                session = acquireSession(board.uid, { host, settings: liveSettings });
                const id = await session?.addBlockRef?.(blockUid);
                return Boolean(id);
              } catch (error) {
                console.warn("[plexus-diagram] Add to board failed", error);
                return false;
              } finally {
                session?.release?.();
              }
            },
          });
          closeAddToBoard = () => { picker.close(); closeAddToBoard = () => {}; };
        },
      });
      await lifecycle.command(blockMenu, {
        label: commandLabel("Mark image region"),
        "display-conditional": (event) => active() && classifyString(event?.["block-string"]).kind === "image",
        callback: (event) => {
          if (!active()) return;
          if (classifyString(event?.["block-string"]).kind !== "image") {
            say(OUTLINE_TOAST.notImage);
            return;
          }
          const blockUid = event?.["block-uid"];
          const img = outlineImage(blockUid);
          if (!img) {
            say(OUTLINE_TOAST.ready);
            return;
          }
          outlineMark?.destroy?.();
          outlineMark = mountOutlineRegion({
            doc,
            img,
            onConfirm: async ({ frac, caption }) => {
              outlineMark = null;
              const uid = host.generateUid?.();
              if (!uid) return;
              let session = null;
              let made = false;
              try {
                session = acquireSession(blockUid, { host, settings: liveSettings });
                // The ref is copied and the toast shown only once the write has a result.
                const result = await session?.addImageRegion?.(blockUid, frac, caption, uid);
                made = result !== null && result !== false;
              } catch (error) {
                console.warn("[plexus-diagram] Mark image region failed", error);
              } finally {
                try { session?.release?.(); } catch { /* already released */ }
              }
              if (stopped) return;
              if (!made) {
                say(OUTLINE_TOAST.failed);
                return;
              }
              try {
                const pending = globalThis.navigator?.clipboard?.writeText?.(`((${uid}))`);
                if (pending && typeof pending.catch === "function") pending.catch(() => {});
              } catch { /* the region is written; the ref can be copied from the block */ }
              say(OUTLINE_TOAST.copied);
            },
            onCancel: () => { outlineMark = null; },
          });
        },
      });
      await lifecycle.command(blockMenu, {
        label: BLOCK_PARSE_LABEL,
        "display-conditional": (event) => active() && Boolean(pdfSourceOf(event?.["block-string"])),
        callback: (event) => {
          if (!active()) return;
          startBlockParse(event?.["block-uid"], event?.["block-string"]);
        },
      });
      lifecycle.add(() => closeAddToBoard());
    }
    if (extensionAPI.ui?.slashCommand?.addCommand) {
      await lifecycle.command(extensionAPI.ui.slashCommand, {
        label: BLOCK_PARSE_LABEL,
        callback: (context) => {
          if (!active()) return undefined;
          const uid = focusedUid(context);
          // Roam keeps the typed "/Plexus Diagram: Parse" unless the callback returns a string. The block is read
          // now (Roam rewrites it right after) and the dialog opens a tick later, once Roam has done that.
          const string = uid ? host.blockString?.(uid) : "";
          setTimeout(() => {
            if (active()) startBlockParse(uid, string);
          }, 0);
          return "";
        },
      });
    }
    lifecycle.add(() => closeBlockParse());
    lifecycle.add(() => closeCommandSheet());
  }

  // ---- settings -------------------------------------------------------------------------------

  function syncSpeedLog() {
    if (stopped || settings[SETTING_IDS.speedLog] !== true) {
      perfLog.stop();
      shiftWatch.stop();
    } else {
      perfLog.start({ stats: host.stats, lifecycle });
      shiftWatch.start({ stats: host.stats, lifecycle, enabled: true });
    }
  }

  lifecycle.add(onSettingsChange((id, value) => {
    if (stopped) return;
    const next = id === SETTING_IDS.speedFlags ? parseSpeedFlags(value) : normalizeSetting(id, value);
    settings = { ...settings, [id]: next };
    if (id === SETTING_IDS.pdfReaderDark || id === SETTING_IDS.enabled || id === SETTING_IDS.disableOnMobile) {
      syncPdfReaderDark();
      syncSidebarPdfGated();
    }
    if (id === SETTING_IDS.speedFlags) { noteSpeedFlags(next); syncSlowLog(); }
    if (id === SETTING_IDS.speedLog) syncSpeedLog();
    if (id === SETTING_IDS.resurface) {
      if (next === false) {
        try { resurface.dispose(); } catch { /* already clear */ }
      } else {
        try { resurface.scan(doc?.body || doc); } catch { /* host */ }
      }
    }
    if (id === SETTING_IDS.regionsInline) {
      if (next === false) {
        for (const drop of [...regionCrops.values()]) {
          try { drop(); } catch { /* already gone */ }
        }
      } else {
        try { scanRegions(doc?.body || doc); } catch { /* host */ }
      }
    }
    if (id === SETTING_IDS.autoEnhance) {
      autoCache.clear();
      negativeUntil.clear();
      if (settings[id] === false) {
        // Boards that are only virtual give the native diagram back. Stamped boards stay boards.
        for (const rec of [...mounts.values()]) {
          const virtual = rec.session ? rec.session.board?.virtual === true : rec.virtual && virtualUids.has(rec.uid);
          if (virtual) unmount(rec);
        }
        for (const uid of [...virtualUids]) {
          virtualUids.delete(uid);
          if (!trusted.has(uid) && !legacyUids.has(uid)) guardUids.delete(uid);
        }
      }
    }
    syncGuard();
    if (!active()) {
      atlasShell?.deactivate();
      for (const rec of [...mounts.values()]) unmount(rec);
      return;
    }
    for (const rec of [...mounts.values()]) {
      try {
        if (typeof rec.view?.setSettings === "function") {
          rec.view.setSettings(settings);
        } else if (!rec.dormant) {
          const { native, crumbs } = rec;
          unmount(rec);
          consider(native, { crumbs });
        }
      } catch (error) {
        console.warn("[plexus-diagram] Settings propagation failed", error);
      }
    }
    for (const entry of [...alive]) {
      try {
        if (typeof entry.view?.setSettings === "function") entry.view.setSettings(settings);
      } catch (error) {
        console.warn("[plexus-diagram] Settings propagation failed", error);
      }
    }
    reconcile();
    cardChips.scan(doc?.body);
  }));

  // ---- install --------------------------------------------------------------------------------

  function borderStroke() {
    const probe = doc?.querySelector?.(".pxd-root") || doc?.body || doc?.documentElement;
    let color = "";
    try {
      const view = doc?.defaultView || win;
      const style = probe ? view?.getComputedStyle?.(probe) : null;
      color = style?.getPropertyValue?.("--pxd-border") || style?.borderTopColor || "";
    } catch { color = ""; }
    return thumbStroke(color);
  }

  function rasterBoard(svg, width, height) {
    return new Promise((resolve) => {
      const view = doc?.defaultView || win;
      let url = "";
      const finish = (blob) => {
        try { if (url) URL.revokeObjectURL(url); } catch { /* already revoked */ }
        resolve(blob || null);
      };
      try {
        const xml = new view.XMLSerializer().serializeToString(svg);
        url = URL.createObjectURL(new Blob([xml], { type: "image/svg+xml" }));
      } catch {
        finish(null);
        return;
      }
      const Img = view.Image;
      if (typeof Img !== "function") { finish(null); return; }
      const img = new Img();
      img.onload = () => {
        const w = Math.max(1, Math.round(width));
        const h = Math.max(1, Math.round(height));
        try {
          const now = doc.createElement("canvas");
          now.width = w;
          now.height = h;
          now.getContext("2d").drawImage(img, 0, 0, w, h);
          const blob = pngNow(now, view.atob?.bind(view));
          if (blob) { finish(blob); return; }
        } catch { /* the waiting encoders below */ }
        const Off = view.OffscreenCanvas;
        if (typeof Off === "function") {
          try {
            const canvas = new Off(w, h);
            const g = canvas.getContext("2d");
            g.drawImage(img, 0, 0, w, h);
            Promise.resolve(canvas.convertToBlob({ type: "image/png" })).then(finish, () => finish(null));
            return;
          } catch { /* hidden canvas below */ }
        }
        const canvas = doc.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        canvas.hidden = true;
        try { canvas.style.position = "fixed"; canvas.style.left = "-10000px"; } catch { /* stub */ }
        try { (doc.body || doc.documentElement).append(canvas); } catch { /* stub */ }
        try {
          const g = canvas.getContext("2d");
          g.drawImage(img, 0, 0, w, h);
          if (typeof canvas.toBlob !== "function") { canvas.remove?.(); finish(null); return; }
          canvas.toBlob((blob) => { canvas.remove?.(); finish(blob); }, "image/png");
        } catch {
          canvas.remove?.();
          finish(null);
        }
      };
      img.onerror = () => finish(null);
      img.src = url;
    });
  }

  // API-C: a finished thumbnail per board, width and border colour, kept while the board's page stamp is unchanged.
  function thumbnailBoard(boardUid, opts = {}) {
    const maxWidth = Number.isFinite(opts?.maxWidth) && opts.maxWidth > 0 ? opts.maxWidth : 160;
    return thumbs.get(boardUid, maxWidth);
  }

  function drawThumbnail(boardUid, maxWidth) {
    let pulled = null;
    // API-D: the layout read first (items and section members); the whole board only when it cannot answer.
    try { pulled = host.pullBoardLayout?.(boardUid) || host.pullBoard?.(boardUid, { prime: false }); } catch { pulled = null; }
    const board = pulled ? buildBoard(pulled) : null;
    if (!board || !doc) return Promise.resolve(null);
    const rects = worldRects(board);
    const cards = [];
    for (const item of board.items.values()) {
      if (item.type === "section") continue;
      const rect = rects.get(item.uid);
      if (rect) cards.push(rect);
    }
    const bounds = boardBounds(cards.length ? cards : [...rects.values()]);
    const fit = fitThumbSize(bounds.w, bounds.h, maxWidth);
    if (!fit) return Promise.resolve(null);
    const svg = minimapSvg(doc, { v: bounds, items: cards, size: fit.width });
    svg.setAttribute("width", String(fit.width));
    svg.setAttribute("height", String(fit.height));
    const stroke = borderStroke();
    for (const node of svg.querySelectorAll?.("[stroke]") || []) node.setAttribute("stroke", stroke);
    return rasterBoard(svg, fit.width, fit.height);
  }

  function mountSize(rec) {
    const root = rec?.view?.root || rec?.mountEl;
    const box = root?.getBoundingClientRect?.() || {};
    return {
      width: Number(box.width) || Number(rec?.mountEl?.clientWidth) || 0,
      height: Number(box.height) || Number(rec?.mountEl?.clientHeight) || 0,
    };
  }

  function mountConnected(rec) {
    if (rec?.mountEl?.isConnected === false) return false;
    if (rec?.native?.isConnected === false) return false;
    return true;
  }

  function findOpenMount(boardUid, sidebar) {
    for (const rec of mounts.values()) {
      if (!rec?.view || rec.dormant || !mountConnected(rec)) continue;
      if (rec.uid !== boardUid && currentUid(rec) !== boardUid) continue;
      if (sidebar ? isSidebarMount(rec) : !isSidebarMount(rec)) return rec;
    }
    return null;
  }

  function waitOpenMount(boardUid, sidebar, left, done) {
    const rec = findOpenMount(boardUid, sidebar);
    if (rec || left <= 0) { done(rec); return; }
    lifecycle.timeout(() => waitOpenMount(boardUid, sidebar, left - 1, done), 50);
  }

  // ---- levels section 10: a diagram always opens full screen ----------------------------------------------

  // A primary main-window mount showing `uid` (as its root or a nested board) whose route is zoomed on its root.
  // `skip` holds the mounts that were there before a navigation; `live` asks for a view that is up; `exact` for a
  // mount that shows `uid` now, not a root mount showing a nested board in place.
  function zoomedMount(uid, skip = null, live = false, exact = false) {
    for (const rec of mounts.values()) {
      if (!rec || rec.dormant || !mountConnected(rec) || (live && !rec.view)) continue;
      if (rec.uid !== uid && currentUid(rec) !== uid) continue;
      if (exact && currentUid(rec) !== uid) continue;
      if (skip?.has(rec) || isSecondaryMount(rec) || routeLeftZoomedDiagram(rec.uid)) continue;
      return rec;
    }
    return null;
  }

  // Waits only for the zoomed mount. The inline mounts in `stale` stay connected, on a route that now names
  // their board, until Roam takes the page down; none of them is ever the answer.
  function waitZoomedMount(uid, stale, left, done) {
    if (stopped) { done(null); return; }
    const rec = zoomedMount(uid, stale, true, true);
    if (rec || left <= 0) { done(rec); return; }
    lifecycle.timeout(() => waitZoomedMount(uid, stale, left - 1, done), 50);
  }

  function isLeaving(rec) {
    const until = leaving.get(rec);
    return until !== undefined && Date.now() <= until;
  }

  function inlinePrimary(rec) {
    return Boolean(rec) && !rec.fullscreen && !isSecondaryMount(rec) && routeLeftZoomedDiagram(rec.uid);
  }

  // Navigating to a diagram. 1: a primary mount on the zoomed route goes full screen where it is. 2: else arm
  // the one-shot full screen and let Roam open the board block; mount() or onNavigate takes the one-shot.
  // Returns the zoomed mount of step 1, or the mounts that were there before step 2's navigation.
  function openDiagram(uid) {
    if (stopped || !uid) return { rec: null, stale: null };
    const rec = zoomedMount(uid);
    if (rec) {
      // A root mount showing a nested board in place goes back to `uid` (followExternal did this before 3.53.0).
      if (currentUid(rec) !== uid) visit(rec, pathFor(uid));
      if (!rec.fullscreen) setFullscreen(rec, true);
      return { rec, stale: null };
    }
    const stale = new Set();
    const until = Date.now() + FORCED_FULLSCREEN_MS;
    for (const other of mounts.values()) {
      if (other.uid !== uid && currentUid(other) !== uid) continue;
      stale.add(other);
      leaving.set(other, until);
    }
    atlasShell?.forceFullscreen(uid);
    pendingOpens.set(uid, Date.now() + FORCED_FULLSCREEN_MS);
    try { Promise.resolve(host.openBlock?.(uid)).catch(() => {}); } catch { /* host unavailable */ }
    return { rec: null, stale };
  }

  // ---- R6 F1b S2: the surface ----------------------------------------------------------------------------------
  // A board opened from Plexus (a map tile, the finder, the switcher, a crumb, a card's Open) shows full screen over the
  // page on screen and Roam's route stays where it is (no route render). One live mount per board in the main window: a
  // board already inline on the page flips to full screen in place and goes back, intact, on close. Its history entries
  // are model/surface-route.js's; a real Roam route change closes it and Back to its entry opens it again.
  const hashNow = () => win.location?.hash ?? globalThis.location?.hash ?? "";
  const surfaceOn = () => speedFlags().openOnSurface !== false && active() && Boolean(doc?.body);
  const surfaceLive = () => Boolean(surface?.rec && mounts.get(surface.rec.native) === surface.rec);
  const uidsOf = (crumbs) => (crumbs || []).map((c) => c?.uid).filter(Boolean);
  function surfaceUid() {
    if (!surfaceLive()) return null;
    try { return currentUid(surface.rec) || null; } catch { return null; }
  }
  // Only a Plexus board whose block is still there opens on the surface; anything else takes Roam's route as before.
  function surfaceOpenable(uid) {
    if (!uid) return false;
    let string = null;
    try { string = host.blockString?.(uid); } catch { string = null; }
    if (string == null) return false;
    try { return readEnhanced(host.api, uid) || autoKind(uid) === "virtual"; } catch { return false; }
  }
  function crumbsFromUids(uids) {
    const all = (uids || []).filter((u) => typeof u === "string" && u);
    const last = all[all.length - 1];
    if (!last) return [];
    // Q1-R 11: a stored trail (sessionStorage, localStorage, history.state) can name blocks since deleted or turned back
    // into native diagrams. Its first uid is what mounts, so a first uid that does not open leaves the last board alone.
    const list = surfaceOpenable(all[0]) ? all.filter((u) => u === last || surfaceOpenable(u)) : [last];
    const titled = list.map((uid) => ({ uid, title: boardTitle(host.blockString?.(uid), (id) => host.blockString?.(id)) }));
    return trailFor(last, titled);
  }
  // `step`: a Back or Forward landed on a surface entry, which already holds the trail (no new entry). Returns true
  // when the surface shows `uid`.
  // `focus`: a card (or arrow) to centre and select once the board is live, as enterNested does off the surface.
  // `outgoing`: a landing across a route; every mount on screen is the page being left, so none is flipped.
  function openSurface(uid, { uids = null, step = false, focus = null, outgoing = false, via = null } = {}) {
    if (stopped || !surfaceOn() || !surfaceOpenable(uid)) return false;
    if (!step && via !== "link") linkOpened = null;
    const trail = uids?.length ? crumbsFromUids(uids) : trailFor(uid, seedCrumbs(uid));
    if (!trail.length || trail[trail.length - 1].uid !== uid) return false;
    if (surface && !surfaceLive()) dropSurface();
    // A step (Back or Forward onto a surface entry) pushes no entry; the reload record follows only an actual open.
    const opened = () => { if (step) surfaceRoute.remember(uidsOf(trail)); return true; };
    let switched = false;
    if (surface) {
      // The board is inline on the page beneath (its own mount, not the surface's): that mount takes the surface, so
      // the board is never live twice. The surface's entries stay; the new one goes on top of the one on screen.
      const own = inlineMountOf([trail[0].uid, uid]);
      if (!own || own === surface.rec) {
        const rec = surface.rec;
        if (!sameTrail(rec.crumbs, trail)) visit(rec, trail, { fromHistory: step });
        if (focus) focusWhenLive(rec, focus);
        return opened();
      }
      closeSurface({ history: false });
      switched = true;
    }
    const hash = hashNow();
    // The board (or the root of its trail) inline on the page underneath: that mount goes full screen in place.
    let flip = null;
    for (const r of outgoing ? [] : mounts.values()) {
      if (r.surface || r.fullscreen || isSecondaryMount(r) || !r.view || r.view.sketchStandIn === true || pageLeft(r)) continue;
      if (r.uid === uid || currentUid(r) === uid || r.uid === trail[0].uid) { flip = r; break; }
    }
    // A board full screen on its own route stays full screen behind the surface, parked: its jobs pause and it owns no
    // keys (setting it inline relaid out the whole board, 200-300 ms on every open over it). Woken on close.
    const under = [];
    for (const r of mounts.values()) if (r !== flip && r.fullscreen && !r.surface && !isSecondaryMount(r)) under.push(r);
    if (flip) {
      surface = { kind: "flip", rec: flip, hash, under, before: { crumbs: crumbCopy(flip.crumbs), back: flip.back, forward: flip.forward } };
      flip.surface = surface;
      flip.back = [];
      flip.forward = [];
      parkUnder(under);
      setFullscreen(flip, true);
      // A switch from the board that was up is a jump on the surface: one more entry, as a visit there makes.
      if (!step) { if (switched) surfaceRoute.push(uidsOf(trail)); else surfaceRoute.open(uidsOf(trail)); }
      if (!sameTrail(flip.crumbs, trail)) visit(flip, trail, { fromHistory: true });
      if (focus) focusWhenLive(flip, focus);
      try { atlasShell?.boardPainted(uid); } catch { /* shell */ }
      return opened();
    }
    const article = doc.querySelector?.(".roam-article") || doc.body;
    const box = doc.createElement("div");
    box.className = "pxd-surface";
    const anchor = doc.createElement("div");
    anchor.className = "pxd-surface-anchor";
    box.append(anchor);
    try { article.append(box); } catch { return false; }
    surface = { kind: "own", rec: null, hash, under, box, anchor };
    parkUnder(under);
    let rec = null;
    try { rec = mount(trail[0].uid, anchor, { crumbs: trail, surface }); } catch { rec = null; }
    if (!rec || mounts.get(anchor) !== rec) {
      const s = surface;
      surface = null;
      try { box.remove(); } catch { /* gone */ }
      for (const r of s.under) wakeUnder(r);
      return false;
    }
    surface.rec = rec;
    if (!step) {
      rec.back = [];
      rec.forward = [];
      surfaceRoute.open(uidsOf(trail));
    }
    navGuardSync();
    if (currentUid(rec) !== uid) visit(rec, trail, { fromHistory: true });
    if (focus) focusWhenLive(rec, focus);
    return opened();
  }
  // Closes the surface. `history`: back past its entries (Back to the page, the exit button, Esc). false: Roam routed
  // or is about to, and its entries stay so a Back comes to the board again.
  function closeSurface({ history = true } = {}) {
    const s = surface;
    if (!s) return false;
    surface = null;
    if (history) surfaceRoute.close();
    else surfaceRoute.forget();
    const rec = s.rec;
    if (rec) rec.surface = null;
    if (s.kind === "flip") {
      if (rec && mounts.get(rec.native) === rec) {
        rec.back = s.before.back;
        rec.forward = s.before.forward;
        setFullscreen(rec, false);
        if (!sameTrail(rec.crumbs, s.before.crumbs)) navigate(rec, s.before.crumbs, null, null);
      }
    } else {
      // The anchor goes first: the page left the board, so unmount keeps it (keep-alive kind "surface").
      try { s.anchor?.remove(); } catch { /* gone */ }
      if (rec) unmount(rec);
      try { s.box?.remove(); } catch { /* gone */ }
    }
    for (const r of s.under || []) wakeUnder(r);
    navGuardSync();
    return true;
  }
  function parkUnder(list) {
    for (const r of list) {
      r.underSurface = true;
      try { r.view?.suspend?.(); } catch { /* view gone */ }
    }
  }
  function wakeUnder(r) {
    if (!r.underSurface) return;
    r.underSurface = false;
    if (mounts.get(r.native) !== r) return;
    try { r.view?.resume?.(); } catch { /* view gone */ }
  }
  // The surface's mount went away under it (an error unmounted it).
  function dropSurface() {
    const s = surface;
    surface = null;
    surfaceRoute.forget();
    try { s?.box?.remove(); } catch { /* gone */ }
  }
  // Every popstate, before the Atlas's and the board history's. True when it was the surface's alone.
  function surfacePopstate(event) {
    const across = drawnHash != null && hashNow() !== drawnHash;
    drawnHash = hashNow();
    const hit = surfaceRoute.popstate(event);
    if (hit.kind === "closed") return true;
    if (hit.kind === "surface") {
      // NAV-1: a leave to the route on screen goes back past every surface entry it lands on.
      if (navLeaving()) {
        if (surface) closeSurface({ history: true });
        else surfaceRoute.close();
        return true;
      }
      if (Date.now() < surfaceQuietUntil) return true;
      const uid = hit.uids[hit.uids.length - 1];
      // Back across a route: Roam has not drawn the page yet. A board that lives on that page mounts there in a moment;
      // the restore waits for that mount and flips it, as after a reload, instead of mounting a second copy over it.
      // A copy inline on the page being left does not count: it leaves with that page.
      if (!surface && surfaceOn() && surfaceOpenable(uid) && boardOnPageUnder(hit.uids) && (across || !inlineMountOf(hit.uids))) {
        surfaceRestore = hit.uids.slice();
        surfaceRestoreStep = true;
        surfaceRestoreHosted = true;
        surfaceRestoreUntil = Date.now() + 5000;
        lifecycle.timeout(() => surfaceRestoreTick(), 120);
        return true;
      }
      if (openSurface(uid, { uids: hit.uids, step: true, outgoing: across })) return true;
      // The board is gone (or the surface is off): never reopened; the page underneath shows.
      if (surface) closeSurface({ history: false });
      return true;
    }
    if (!surface) return false;
    // Back onto a map level: the board closes to the map (kept, so Forward or its tile brings it back at once), as Back
    // from a board on its route does. Left open, the map would treat it as the board on screen and close onto it.
    if (hit.kind === "atlas") {
      closeSurface({ history: false });
      return false;
    }
    // Back below the surface: on the same hash it only closes; across a route Roam navigates as well.
    const same = hashNow() === surface.hash;
    closeSurface({ history: false });
    return same;
  }
  // A leave for a Roam page from the map or a card: the surface steps aside, its entries stay.
  function leaveSurface() {
    if (!surface) return;
    surfaceQuietUntil = Date.now() + 1500;
    closeSurface({ history: false });
  }
  // ---- NAV-1: the route on screen asked for again leaves the views over it (model/nav-guard.js) ------------------
  // A board full screen over a page (not on its own zoomed route, where full screen is the page itself).
  function pageCover(rec) {
    if (!rec?.fullscreen || rec.surface || rec.underSurface || isSecondaryMount(rec) || mounts.get(rec.native) !== rec) return false;
    const on = routeOfHash(hashNow())?.uid || null;
    if (!on) return true;
    let shown = null;
    try { shown = currentUid(rec); } catch { shown = null; }
    return on !== rec.uid && on !== shown;
  }
  // A Plexus view covers the main window, or one of our history entries sits on top of its route.
  function navCovering() {
    if (stopped || !active()) return false;
    if (surface || surfaceRoute.here()) return true;
    if (atlasShell && (atlasShell.isOpen() || atlasShell.entryOnScreen())) return true;
    for (const rec of mounts.values()) if (pageCover(rec)) return true;
    return false;
  }
  const navLeaving = () => navLeaveUntil > Date.now();
  // The close Back makes, for every view at once: boards full screen over the page go inline, the surface and the map
  // close through their route models (back by their depth), and each landing on another entry of theirs goes back
  // again (surfacePopstate, atlas-route dismiss) until the route's own entry is on screen.
  function leaveToRoute() {
    navLeaveUntil = Date.now() + 1500;
    for (const rec of [...mounts.values()]) if (pageCover(rec)) setFullscreen(rec, false);
    try { atlasShell?.dismiss(true); } catch { /* shell */ }
    if (surface) closeSurface({ history: true });
    else if (surfaceRoute.here()) surfaceRoute.close();
    navGuardSync();
  }
  // A landing that is no longer ours ends the leave.
  function navLeaveLanded(event) {
    if (!navLeaveUntil) return;
    const state = event?.state;
    const ours = surfaceEntryOf(state) || (state && typeof state === "object" && state.pxdAtlas != null);
    if (ours && navLeaving()) return;
    navLeaveUntil = 0;
    try { atlasShell?.dismiss(false); } catch { /* shell */ }
  }
  function navGuardSync() {
    if (!navGuard) return;
    try { navGuard.sync(navCovering()); } catch { /* guard */ }
  }
  // ---- R7 F1: Roam links to a board open on the surface ---------------------------------------------------------
  // A plain click on a block alias or a Roam URL to an enhanced board (main window or right sidebar), or on a link in a
  // card (the board view calls openBoardLink), opens the board on the surface: no hash change, no Roam route. Whether
  // the uid is a board comes from the Atlas index (memory); a uid the index does not know (cold) is read with one pull
  // of that block (F2). Anything that is not an enhanced board is left to Roam. Modifier clicks,
  // other buttons, a drag, and a click while a block is being edited keep Roam's handling.
  const linkOn = () => surfaceOn() && speedFlags().linkOnSurface !== false && settings[SETTING_IDS.boardLinksInPlace] !== false;
  const linkGraph = () => host.graph || graphFromHash(hashNow());
  const linkOrigin = () => { try { return win.location?.origin || globalThis.location?.origin || ""; } catch { return ""; } };
  const atlasIndexNow = () => { try { return atlasShell?.index?.() || null; } catch { return null; } };
  function routeName(hash) {
    const text = String(hash ?? "");
    const uid = pageUidFromHash(text);
    if (!uid) return /^#\/app\/[^/?#]+\/?$/.test(text) ? "Daily Notes" : "the page";
    let row = null;
    try { row = host.api?.data?.pull?.("[:node/title :block/string]", [":block/uid", uid]) || null; } catch { row = null; }
    const name = String(row?.[":node/title"] || row?.[":block/string"] || "").replace(/\s+/g, " ").trim();
    if (!name) return "the page";
    return name.length > 48 ? `${name.slice(0, 47)}\u2026` : name;
  }
  // The board's name in its header gives a short pulse: the link points at the board already shown.
  function pulseBoardName(uid) {
    let rec = surface?.rec || null;
    if (!rec || currentUid(rec) !== uid) rec = [...mounts.values()].find((r) => r.fullscreen && !isSecondaryMount(r) && currentUid(r) === uid) || null;
    const root = rec?.mountEl;
    const name = root?.querySelector?.(".pxd-crumb--current") || root?.querySelector?.(".pxd-crumbs") || null;
    if (!name?.classList) return;
    const cls = motionAllowed(settings[SETTING_IDS.motion] ?? "full", win) ? LINK_PULSE_CLASS : `${LINK_PULSE_CLASS}--still`;
    name.classList.remove(LINK_PULSE_CLASS, `${LINK_PULSE_CLASS}--still`);
    void name.offsetWidth;
    name.classList.add(cls);
    lifecycle.timeout(() => { try { name.classList.remove(cls); } catch { /* gone */ } }, LINK_PULSE_MS);
  }
  function boardFromPullNow(uid) {
    let row = null;
    try { row = host.api?.data?.pull?.(BOARD_PULL, [":block/uid", uid]) || null; } catch { row = null; }
    return boardFromPull(row);
  }
  // True when the link was taken: the board opened on the surface (or pulsed, already shown). False: Roam's route.
  function openBoardLink(uid, el = null) {
    if (stopped || !linkOn() || !uid) return false;
    const fullscreenUids = [];
    for (const r of mounts.values()) {
      if (r.fullscreen && !r.surface && !r.underSurface && !isSecondaryMount(r)) fullscreenUids.push(currentUid(r));
    }
    let known = boardFromMemory(uid, { index: atlasIndexNow() });
    // R7 F2: a cold index (a fresh session, the map not opened) or a uid it does not list: one pull of the clicked block
    // decides, no query. Mounting the board then arms the index's idle prewarm (boardMounted), off the click.
    if (known === "unknown") known = boardFromPullNow(uid);
    const plan = linkPlan({ uid, known, surfaceUid: surfaceUid(), fullscreenUids });
    if (!plan) return false;
    if (plan === "pulse") { pulseBoardName(uid); return true; }
    // A board deleted or turned back into a Roam diagram since the index read it: Roam's route, as before.
    if (!surfaceOpenable(uid)) return false;
    let rect = null;
    try {
      const r = el?.getBoundingClientRect?.();
      if (r && r.width > 0 && r.height > 0) rect = { x: r.left, y: r.top, w: r.width, h: r.height };
    } catch { rect = null; }
    try { atlasShell?.pressFrom?.(uid, rect); } catch { /* grow */ }
    // Set before the open: the board's header reads its Back label while it is built.
    const had = linkOpened;
    linkOpened = { uid };
    if (!openSurface(uid, { via: "link" })) {
      linkOpened = had;
      try { atlasShell?.cancelPress?.(); } catch { /* grow */ }
      return false;
    }
    return true;
  }
  let linkDown = null;
  function onLinkPointerDown(event) {
    linkDown = plainPrimary(event) ? { x: Number(event.clientX) || 0, y: Number(event.clientY) || 0 } : null;
  }
  const editingText = () => {
    const ae = doc?.activeElement;
    return Boolean(ae && (ae.tagName === "TEXTAREA" || ae.tagName === "INPUT" || ae.isContentEditable === true));
  };
  function onLinkClick(event) {
    if (stopped || !plainPrimary(event) || !linkOn() || editingText()) return;
    const hit = linkOf(event.target, { graph: linkGraph(), origin: linkOrigin() });
    if (!hit) return;
    const down = linkDown;
    linkDown = null;
    if (down && Math.hypot((Number(event.clientX) || 0) - down.x, (Number(event.clientY) || 0) - down.y) > LINK_DRAG_PX) return;
    if (!openBoardLink(hit.uid, hit.el)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  // Warm on hover, as a map tile: after LINK_HOVER_MS of rest on a board link, its snapshot and pictures (no Roam query
  // beyond the map's own hover warm, no watch, no write). Leaving the link cancels it.
  let linkHoverUid = null;
  let linkHoverTimer = null;
  function onLinkHover(event) {
    if (stopped) return;
    // Every mouseover in the document lands here: one closest walk first, and nothing else unless the pointer is on a
    // link (an alias is an `a` too) or a warm-up is waiting to be cancelled.
    const t = event?.target;
    const onLink = Boolean((t?.closest ? t : t?.parentElement)?.closest?.("a"));
    if (!onLink && linkHoverUid == null) return;
    let uid = null;
    if (onLink && linkOn()) {
      const hit = linkOf(event.target, { graph: linkGraph(), origin: linkOrigin() });
      if (hit && boardFromMemory(hit.uid, { index: atlasIndexNow() }) === "board") uid = hit.uid;
    }
    if (uid === linkHoverUid) return;
    const had = linkHoverUid;
    linkHoverUid = uid;
    if (linkHoverTimer != null) { try { win.clearTimeout(linkHoverTimer); } catch { /* timer */ } linkHoverTimer = null; }
    if (had) warmOpen(null);
    if (!uid) return;
    linkHoverTimer = win.setTimeout(() => {
      linkHoverTimer = null;
      if (!stopped && linkHoverUid === uid) warmOpen(uid);
    }, LINK_HOVER_MS);
  }
  lifecycle.add(() => { if (linkHoverTimer != null) { try { win.clearTimeout(linkHoverTimer); } catch { /* timer */ } } });
  function surfaceReconcile() {
    if (surface && !surfaceLive() && surface.rec) dropSurface();
    if (surface && hashNow() !== surface.hash) closeSurface({ history: false });
    if (surface?.kind === "own" && surface.box && surface.box.isConnected === false) {
      // React rebuilt the article under the surface without a route change: the holder goes back in.
      const article = doc.querySelector?.(".roam-article") || doc.body;
      try { article.append(surface.box); } catch { /* the reconcile below unmounts it */ }
    }
  }
  // ---- R6 F1b S4: warm on hover (board-warm.js) ------------------------------------------------------------------
  const boardWarm = createBoardWarm({
    snaps: snapStore,
    keys: (uid) => [uid, snapKey(uid, "fullscreen")],
    prefetch: warmPrefetch({
      enabled: () => speedFlags().prefetch !== false,
      idle: (fn, opts) => sharedBgBudget().idle(fn, opts),
      read: (uid) => { if (!stopped && active()) host.prefetchBoard?.(uid); },
    }),
    Image: win.Image ?? globalThis.Image,
    active: () => !stopped && active(),
  });
  function warmOpen(uid) {
    if (!uid) boardWarm.cancel();
    else void boardWarm.warm(uid);
  }

  // R7 A1-a: why a board cannot be deleted right now (null when it can): a block of it is being edited, or a board of it
  // on screen still has writes in flight.
  function deleteBusyReason(uids) {
    const set = new Set((uids || []).filter(Boolean));
    if (!set.size) return null;
    let focused = null;
    try { focused = host.api?.ui?.getFocusedBlock?.()?.["block-uid"] ?? null; } catch { focused = null; }
    if (focused && set.has(focused)) return "A block in this board is being edited. Finish the edit first.";
    for (const rec of mounts.values()) {
      let on = rec.uid;
      try { on = currentUid(rec) || rec.uid; } catch { on = rec.uid; }
      if (!set.has(rec.uid) && !set.has(on)) continue;
      if (rec.session?.busy) return "This board is still saving. Try again in a moment.";
    }
    for (const entry of kept) if (set.has(entry.uid) && entry.session?.busy) return "This board is still saving. Try again in a moment.";
    return null;
  }

  // R7 A1-a: everything this window keeps by a deleted board's uid (and its nested boards' uids) goes. R7 A3: open
  // surfaces, tabs and caches go at once (here); the per-board stored values wait for the undo window to end
  // (forgetDeletedBoardKeys), so an Undo finds them as they were.
  function forgetDeletedBoards(uids) {
    const set = new Set((uids || []).filter(Boolean));
    if (!set.size) return [];
    if (surfaceLive()) {
      let shown = null;
      try { shown = surfaceUid(); } catch { shown = null; }
      if (shown && set.has(shown)) closeSurface();
    }
    for (const entry of kept.filter((item) => set.has(item.uid))) dropKept(entry);
    warmOpen(null);
    for (const uid of set) {
      try { host.tabs?.close?.(uid); } catch { /* tabs */ }
      try { void snapStore.remove(uid); } catch { /* snapshots */ }
      try { void modelStore.forget(uid); } catch { /* models */ }
      try { cardCache.forgetBlock(uid); } catch { /* cards */ }
      cardNoter.forget(uid);
    }
    try { host.forgetBoards?.([...set]); } catch { /* host caches */ }
    clearPathCache();
    return [];
  }
  // Returns the storage keys it removed.
  function forgetDeletedBoardKeys(uids) {
    const set = new Set((uids || []).filter(Boolean));
    if (!set.size) return [];
    const keys = [];
    try { for (let i = 0; i < (storage?.length ?? 0); i += 1) keys.push(storage.key(i)); } catch { /* storage */ }
    let graph = null;
    try { graph = graphKey() || null; } catch { graph = null; }
    const stale = staleBoardKeys(keys, [...set], graph);
    for (const key of stale) { try { storage.removeItem(key); } catch { /* storage */ } }
    return stale;
  }
  lifecycle.add(() => boardWarm.cancel());

  // After the page's own boards are mounted, so a board inline on it flips instead of mounting twice.
  function surfaceRestoreTick() {
    if (!surfaceRestore || !doc?.querySelector?.(".roam-article")) return;
    const uids = surfaceRestore;
    // The board inline on the page is still mounting: wait for its view so the restore flips it (one live mount).
    const ends = new Set([uids[0], uids[uids.length - 1]]);
    const mine = [...mounts.values()].filter((r) => !r.surface && !isSecondaryMount(r) && ends.has(r.uid));
    if (surfaceRestoreHosted === null) surfaceRestoreHosted = boardOnPageUnder(uids);
    const waiting = mine.some((r) => !r.view || r.view.sketchStandIn === true) || (surfaceRestoreHosted && mine.length === 0);
    if (waiting && Date.now() < surfaceRestoreUntil) {
      lifecycle.timeout(() => surfaceRestoreTick(), 120);
      return;
    }
    const step = surfaceRestoreStep;
    surfaceRestore = null;
    surfaceRestoreStep = false;
    surfaceRestoreHosted = null;
    // A stepped restore opens only while the browser is still on that entry (a second Back in the wait moved on).
    if (step && surfaceEntryOf(win.history?.state)?.uids?.join(" ") !== uids.join(" ")) return;
    if (!surface && surfaceOn()) openSurface(uids[uids.length - 1], { uids, step });
  }
  // The trail's root or its board lives on the page in the hash (Roam draws it inline there).
  function boardOnPageUnder(uids) {
    const page = pageUidFromHash(hashNow());
    if (!page || !uids?.length) return false;
    for (const u of new Set([uids[0], uids[uids.length - 1]])) {
      try { if (hostPageFor(u)?.uid === page) return true; } catch { /* read */ }
    }
    return false;
  }
  // A live inline mount of the trail's root or its board in the main window (what openSurface flips).
  function inlineMountOf(uids) {
    const last = uids[uids.length - 1];
    const ends = new Set([uids[0], last]);
    for (const r of mounts.values()) {
      if (r.surface || r.fullscreen || isSecondaryMount(r) || !r.view || r.view.sketchStandIn === true || pageLeft(r)) continue;
      if (ends.has(r.uid) || currentUid(r) === last) return r;
    }
    return null;
  }

  function showCard(rec, cardUid) {
    try { rec.view?.focusUid?.(cardUid); } catch { /* view gone */ }
  }

  function showSavedView(rec, viewUid, left) {
    let text = "";
    try { text = host.blockString?.(viewUid) || ""; } catch { text = ""; }
    const region = parseRegion(text);
    if (!region || region.kind !== "view" || region.supported !== true) return;
    const cam = setCameraFromView(region.v, mountSize(rec));
    if (!cam) {
      if (left > 0) lifecycle.timeout(() => showSavedView(rec, viewUid, left - 1), 50);
      return;
    }
    try { rec.view?.applyShow?.({ kind: "view", v: region.v, ids: region.ids || [] }); } catch { /* view gone */ }
  }

  function aimMount(rec, opts) {
    if (!rec?.view) return;
    const viewUid = typeof opts?.view === "string" ? opts.view : (typeof opts?.region === "string" ? opts.region : "");
    if (viewUid) showSavedView(rec, viewUid, 20);
    if (opts?.card) showCard(rec, opts.card);
    if (opts?.walk) {
      const kick = (left) => {
        let started = false;
        try { started = rec.view?.walkTrail?.(opts.walk) === true; } catch { started = false; }
        if (!started && left > 0) lifecycle.timeout(() => kick(left - 1), 50);
      };
      kick(20);
    }
  }

  function liveBoard(boardUid) {
    return findOpenMount(boardUid, false) || findOpenMount(boardUid, true);
  }

  // Roam's zoom stays. The chip opens the board, session-unfolds a folded card, waits
  // for the child row, then focuses it and centres the card. A closed page or board
  // card still writes :block/open, the same path as its own unfold.
  function openZoomedCard(target) {
    const boardUid = target?.boardUid;
    const cardUid = target?.cardUid;
    const blockUid = String(target?.blockUid || "") || cardUid;
    if (!boardUid || !cardUid) return;
    void revealZoomedBlock({ boardUid, cardUid, blockUid }, {
      now: () => Date.now(),
      wait: (ms) => new Promise((resolve) => { lifecycle.timeout(resolve, ms); }),
      stopped: () => stopped,
      mountedBoard: () => (liveBoard(boardUid) ? boardUid : ""),
      openBoard: (uid) => openPublic(uid, { card: cardUid }),
      unfold: (card, block) => { liveBoard(boardUid)?.view?.unfoldForFocus?.(card, block); },
      rowMounted: (card, block) => liveBoard(boardUid)?.view?.rowMounted?.(card, block) === true,
      focus: (card, block) => {
        if (block && block !== card) liveBoard(boardUid)?.view?.focusInside?.(card, block);
      },
      centre: (card) => { liveBoard(boardUid)?.view?.centerCard?.(card); },
      camera: () => liveBoard(boardUid)?.view?.viewport?.() || null,
      cardRect: (card) => liveBoard(boardUid)?.view?.cardWorldRect?.(card) || null,
      size: () => {
        const rec = liveBoard(boardUid);
        return rec ? mountSize(rec) : null;
      },
      applyCamera: (next) => { liveBoard(boardUid)?.view?.showAt?.(next); },
    });
  }

  function openPublic(boardUid, opts = {}) {
    const sidebar = Boolean(opts?.sidebar);
    const aim = (resolve) => (rec) => {
      if (!rec) { resolve(false); return; }
      aimMount(rec, opts);
      resolve(true);
    };
    if (sidebar) {
      try { void host.openInSidebar?.(boardUid, "block"); } catch { /* host unavailable */ }
      return new Promise((resolve) => { waitOpenMount(boardUid, true, 40, aim(resolve)); });
    }
    // Levels section 10: the board opens full screen on its zoomed route. A cold board can take seconds.
    const { stale } = openDiagram(boardUid);
    return new Promise((resolve) => { waitZoomedMount(boardUid, stale, 160, aim(resolve)); });
  }

  const tablesHelper = createHelperClient({ settings: extensionAPI?.settings, setSetting: (id, value) => extensionAPI?.settings?.set?.(id, value), fetch: win.fetch?.bind(win), storage: (() => { try { return win.localStorage; } catch { return undefined; } })() });
  tablesHelper.migrateToken();
  const pdfTables = createPdfTables({
    store: createParseStore({ indexedDB: win.indexedDB }),
    helper: tablesHelper,
    fetchBytes: async (url) => {
      const res = await win.fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    },
  });
  const withSession = async (boardUid, fn) => {
    const session = acquireSession(boardUid, { host, settings: liveSettings });
    try { return await fn(session); } finally { try { session?.release?.(); } catch { /* released */ } }
  };
  const publicApi = createPublicApi({
    tablesFromPdf: (...args) => pdfTables.tablesFromPdf(...args),
    capabilities: PDF_TABLES_CAPABILITIES,
    host: {
      graphName: () => host.graph || graphFromHash(),
      listBoards: (...args) => host.listBoards?.(...args),
      q: (...args) => host.q?.(...args),
      pullBoard: (uid) => host.pullBoard?.(uid),
      targetRefs: (uid) => host.targetRefs?.(uid) ?? null,
      boardPageUids: () => host.boardPageUids?.() ?? null,
    },
    version: badge,
    withSession,
    addCard: (boardUid, string, x, y) => {
      const session = acquireSession(boardUid, { host, settings: liveSettings });
      return Promise.resolve(session?.addPublicCard?.({ string, x, y })).finally(() => {
        try { session?.release?.(); } catch { /* already released */ }
      });
    },
    openBoard: (boardUid, opts) => openPublic(boardUid, opts),
    thumbnail: (boardUid, opts) => thumbnailBoard(boardUid, opts),
  });
  publicEmit = (type, detail) => emitPublicEvent(publicApi, type, detail);
  installPublicApi(publicApi, { win });
  lifecycle.add(() => { thumbs.clear(); host.dropBoardsIndex?.(); });
  lifecycle.add(installAiTools(extensionAPI, createAiTools({
    listBoards: () => host.listBoards?.() ?? [],
    pullBoard: (uid) => host.pullBoard?.(uid),
    withSession,
    // R10 Y3-5: read_board prints block references as text.
    blockTexts: (uids) => host.blockStrings?.(uids) ?? new Map(),
    blockKids: (uids) => new Map(uids.map((u) => [u, host.pullTree?.(u, MD_KIDS_DEPTH, MD_KIDS_LIMIT) ?? []])),
  })));
  lifecycle.add(installAiMeta(extensionAPI, win));

  const api = {
    version: badge,
    stats: host.stats,
    mounts: () => [...mounts.values()].map((rec) => ({
      uid: rec.uid,
      current: currentUid(rec),
      crumbs: rec.crumbs.map((c) => c.uid),
      fullscreen: rec.fullscreen,
      connected: rec.native.isConnected !== false && rec.mountEl.isConnected !== false,
      state: rec.view?.state?.() ?? null,
    })),
    // Debug probes for live QA: each mount's current view (paintAudit, flipStats, longTasks, overviewCanvasStats).
    views: () => [...mounts.values()].map((rec) => rec.view).filter(Boolean),
    // "Open on board" for a connection (RF-3).
    openConnection: (boardUid, edgeUid) => openNestedConnection(boardUid, edgeUid),
    cardCacheMs: () => cacheLoadMs,
    // Read-only cover and title probe for each mounted board.
    pdfProbe: () => [...mounts.values()].map((rec) => {
      try { return { uid: rec.uid, ...rec.view?.pdfProbe?.() }; } catch { return { uid: rec.uid }; }
    }),
    pdfText() {
      const totals = { docs: 0, pages: 0, queue: 0 };
      for (const rec of mounts.values()) {
        let got = null;
        try { got = rec.view?.pdfTextStats?.(); } catch { got = null; }
        if (!got) continue;
        totals.docs += Number(got.docs) || 0;
        totals.pages += Number(got.pages) || 0;
        totals.queue += Number(got.queue) || 0;
      }
      return totals;
    },
    cameraRect(boardUid) {
      const rec = pickCameraMount([...mounts.values()], boardUid, isSidebarMount, currentUid);
      try { return rec?.view?.cameraRect?.() ?? null; } catch { return null; }
    },
    // INSTANT-1. Open timings: { snap, firstPaintMs, liveMs, queriesBeforePaint } per open.
    perf: openPerf,
    pieces: pieceLog,
    loadPieces: pieceLoadAll,
    bgOverruns: () => sharedBgBudget().overruns.slice(),
    // R6: the idle gate's state and the slow-moment log, for the live checks.
    bgGate: () => sharedBgBudget().gateState(),
    slowMoments: () => slowLog.moments(),
    speedReport: () => slowLog.report({ version: badge, flags: changedSpeedFlags() }),
    // R1: the report with other extensions named and the built-ins checked; the gesture ledger's data.
    speedReportFull: () => slowLog.reportFull({ version: badge, flags: changedSpeedFlags() }),
    speedLedger: () => speedLedger.snapshot(),
    slowRepeating: () => slowLog.repeating(),
    // PXD-26: the background budget's recent slices by job, [{ name: "bg:<label>", start, ms }] (2 ms and up, the
    // last 600 spans of any kind), for the live speed checks: which job a 50-100 ms task was.
    bgSpans: () => sharedTaskProbe().spans().filter((s) => typeof s.name === "string" && s.name.startsWith("bg:")).map((s) => ({ name: s.name, start: Math.round(s.start), ms: Math.round(s.ms * 10) / 10 })),
    snapshots: {
      size: () => snapStore.size(),
      has: (uid) => snapStore.has(uid),
      ready: () => snapStore.ready,
    },
    // Caller must release(). A second acquire of the same board shares the session.
    session(uid) {
      if (!uid) return null;
      return acquireSession(uid, { host, settings: liveSettings });
    },
    // The Atlas controller, for the live scenario (tools/live/stress/scenarios/atlas.mjs).
    atlas: () => atlasShell,
    // R6 F1b S2: the board on the surface (what the main view shows), or null. host/roam-lookup.js asks it first.
    surfaceUid: () => surfaceUid(),
  };
  win.__plexusDiagram = api;
  lifecycle.add(installBoardRules(api, win));
  lifecycle.add(() => {
    uninstallPublicApi(publicApi, { win });
    if (win.__plexusDiagram === api) delete win.__plexusDiagram;
  });

  syncGuard();
  // R6 F1b S6 (speed flag paintFirst, decision D7): the boards already on the page paint from their snapshots first.
  // The map shell, the commands, the document scans and the style detection follow once that frame is painted
  // (3.55.0 set all of them up before the first mount: 85-312 ms from Plexus code to a snapshot on a reload).
  let paintedFirst = false;
  if (speedFlags().paintFirst !== false && snapAllowed() && doc && active()) {
    // A dispose during these waits stops the rest of the start; the last disposer below is not registered yet.
    lifecycle.add(() => { stopped = true; });
    await warmSnapshots();
    if (stopped) return;
    // The speed log is armed before these opens so their samples are recorded.
    syncSpeedLog();
    for (const diagram of doc.querySelectorAll(".rm-diagram")) consider(diagram);
    paintedFirst = true;
    // Only the browser's own frames paint; a stubbed or test clock would hold the start until someone flushes it.
    if (browserFrames()) {
      await new Promise((resolve) => afterPaint(resolve));
      if (stopped) return;
    }
  }
  atlasShell = createAtlasShell({
    active: () => active(),
    doc,
    win,
    host,
    storage,
    graph: () => host.graph || graphFromHash(),
    settings: () => settings,
    flags: () => speedFlags(),
    known: () => [...guardUids, ...virtualUids],
    perf: (evt) => { openPerf.atlas = evt; },
    idle: atlasIdle,
    hashUid: () => pageUidFromHash(win.location?.hash || ""),
    // The board actually on screen: inside a zoomed root, the nested board shown in place (as mainBoardUid does).
    onScreenUid: () => {
      const onSurface = surfaceUid();
      if (onSurface) return onSurface;
      const zoomed = diagramUidFromLocation();
      if (!zoomed) return null;
      for (const rec of mounts.values()) {
        if (rec.uid !== zoomed || isSecondaryMount(rec)) continue;
        try { return currentUid(rec) || zoomed; } catch { return zoomed; }
      }
      return null;
    },
    // A board on the trail of the zoomed mount (its root, or a board between): step back to it in place, as a crumb
    // click does. The route to the zoomed page is already on screen, so navigating there would do nothing.
    openInPlace: (uid) => {
      const zoomed = surfaceLive() ? surface.rec.uid : diagramUidFromLocation();
      if (!uid || !zoomed) return false;
      for (const rec of mounts.values()) {
        if (rec.uid !== zoomed || isSecondaryMount(rec)) continue;
        if (surfaceLive() && rec !== surface.rec) continue;
        const i = (rec.crumbs || []).findIndex((c) => c.uid === uid);
        if (i < 0 || i === rec.crumbs.length - 1) return false;
        visit(rec, rec.crumbs.slice(0, i + 1));
        return true;
      }
      return false;
    },
    // R6 F1b S2: an open from the map, the finder or the switcher shows on the surface; false takes Roam's route.
    openBoard: (uid) => openSurface(uid),
    beforeLeave: () => leaveSurface(),
    onOpenChange: () => navGuardSync(),
    warmBoard: (uid) => warmOpen(uid),
    createBoard: createAtlasBoard,
    renameBoard: renameAtlasBoard,
    // R6 N1-d: hand-arranged page levels follow the person across devices in the extension's settings; without them,
    // in this browser's storage.
    arrangedStore: {
      read: () => {
        const api = extensionAPI?.settings;
        if (typeof api?.get === "function" && typeof api?.set === "function") return api.get(ARRANGED_SETTING) ?? null;
        return storage?.getItem?.(`plexus-diagram:arranged:${host.graph || ""}`) ?? null;
      },
      write: (value) => {
        const text = JSON.stringify(value || {});
        const api = extensionAPI?.settings;
        if (typeof api?.get === "function" && typeof api?.set === "function") return api.set(ARRANGED_SETTING, text);
        return storage?.setItem?.(`plexus-diagram:arranged:${host.graph || ""}`, text);
      },
    },
    convertOne: async (uid) => enhanceOrThrow(await enhanceCommand({}, uid)),
    onMoved: refreshCrumbsAfterMove,
    deleteBusy: deleteBusyReason,
    forgetBoards: forgetDeletedBoards,
    forgetBoardKeys: forgetDeletedBoardKeys,
    // R8 LA-b: every open board's library follows a delete and its Undo (board rows, counts, minimaps).
    boardsChanged: (uids) => {
      for (const rec of mounts.values()) { try { rec?.view?.libraryBoardsChanged?.(uids); } catch { /* view gone */ } }
    },
    // R7 A3: a delete's Undo outlives the map closing on the page's own toast.
    pageToast: (opts) => pageToast(doc, opts),
  });
  atlasShell.load();
  // R6 F1b D2: a reload with the surface open opens it again once the page is drawn.
  try { surfaceRestore = surfaceOn() ? surfaceRoute.restore() : null; } catch { surfaceRestore = null; }
  surfaceRestoreUntil = Date.now() + 5000;
  lifecycle.add(() => { surfaceRoute.dispose(); });
  lifecycle.add(() => {
    convertAllDialog?.close();
    atlasShell?.dispose();
    atlasShell = null;
  });
  await registerCommands();
  // Read the connection-block uids once the page has settled, off the install path.
  lifecycle.timeout(() => {
    if (stopped || !active()) return;
    // PXD-20 (speed flag lateChips). The connection-block query is one ~300 ms task on the PhD graph; at 600 ms it
    // landed right as the open board went live. It now waits for the first quiet idle slice.
    if (speedFlags().lateChips === false) relChips.start();
    else {
      const cancelChips = sharedBgBudget().idle(() => { if (!stopped && active()) relChips.start(); }, { timeout: 5000, label: "chips" });
      lifecycle.add(cancelChips);
    }
    if (speedFlags().slicedCards === false) refreshCardCache();
    if (settings[SETTING_IDS.resurface] !== false) resurface.scan(doc.body);
  }, 600);
  if (speedFlags().slicedCards !== false) cardSweep.armFirst();
  lifecycle.interval(() => {
    if (stopped || !active()) return;
    refreshCardCache();
  }, 60000);

  if (doc && typeof globalThis.MutationObserver === "function") {
    // WS9: Plexus's own pxd-* classes (has-board, fullscreen, pdf-reader-dark) do not change the theme; only a change
    // to the other classes re-samples, once per frame.
    const themeClassSig = () => {
      const strip = (node) => String(typeof node?.className === "string" ? node.className : "").replace(/\bpxd-[^\s]+/g, " ").replace(/\s+/g, " ").trim();
      return `${strip(doc.documentElement)}|${strip(doc.body)}`;
    };
    let lastThemeSig = themeClassSig();
    let themeFrame = null;
    const onThemeClass = () => {
      if (stopped) return;
      const sig = themeClassSig();
      if (sig === lastThemeSig) return;
      lastThemeSig = sig;
      const raf = win.requestAnimationFrame ?? globalThis.requestAnimationFrame;
      if (typeof raf !== "function") { syncPdfReaderDark(); return; }
      if (themeFrame != null) return;
      themeFrame = raf(() => { themeFrame = null; if (!stopped) syncPdfReaderDark(); });
    };
    lifecycle.add(() => {
      if (themeFrame == null) return;
      try { (win.cancelAnimationFrame ?? globalThis.cancelAnimationFrame)?.(themeFrame); } catch { /* gone */ }
      themeFrame = null;
    });
    if (doc.documentElement) lifecycle.observer(new MutationObserver(guardCallback("observer", onThemeClass)), doc.documentElement, { attributes: true, attributeFilter: ["class"] });
    if (doc.body) lifecycle.observer(new MutationObserver(guardCallback("observer", onThemeClass)), doc.body, { attributes: true, attributeFilter: ["class"] });
    lifecycle.add(() => applyPdfReaderDark(doc, false));
    const onAdded = (records) => {
      for (const record of records) {
        for (const node of record.addedNodes || []) {
          if (node.nodeType === 1) scanAdded(node);
        }
      }
    };
    const onAppChange = (records) => {
      onAdded(records);
      if (sidebarPdfDirty(records, doc.documentElement?.classList?.contains?.(SIDEBAR_PDF_CLASS), doc)) syncSidebarPdfGated();
    };
    syncSidebarPdfGated();
    lifecycle.add(() => doc.documentElement?.classList?.remove?.(SIDEBAR_PDF_CLASS));
    const app = doc.querySelector(".roam-app");
    if (app) lifecycle.observer(new MutationObserver(guardCallback("observer", onAppChange)), app, { childList: true, subtree: true });
    if (doc.body) {
      // Blueprint portals (popovers, sidebar previews) are siblings of .roam-app.
      lifecycle.observer(new MutationObserver(guardCallback("observer", (records) => {
        for (const record of records) {
          for (const node of record.addedNodes || []) {
            if (node.nodeType !== 1 || !node.classList?.contains("bp3-portal") || portalObservers.has(node)) continue;
            const observer = new MutationObserver(guardCallback("observer", onAdded));
            observer.observe(node, { childList: true, subtree: true });
            portalObservers.set(node, observer);
            scanAdded(node);
          }
        }
      })), doc.body, { childList: true });
    }
  }
  scanRegions(doc);
  scanTrails(doc?.body || doc);
  try { zoomChip.sync(); } catch { /* chip */ }
  for (const portal of doc?.querySelectorAll?.(".bp3-portal") || []) scanRegions(portal);
  // Typing outside a board is a Roam transaction. The board view drops live Roam
  // roots on its window keydown (quiet). An on-screen board stays mounted; this
  // only asks a mount that exposes quiet. Off-screen boards are parked by the
  // viewport observer, not by the key.
  let wakeTimer = null;
  let quietTimer = null;
  const wakeVisible = () => {
    wakeTimer = null;
    const height = win.innerHeight || 0;
    const windows = sidebarWindows();
    for (const rec of mounts.values()) {
      if (!rec.dormant) continue;
      if (hostHides(rec, windows)) continue;
      const box = rec.mountEl.getBoundingClientRect?.();
      if (!box) continue;
      if (box.bottom > -60 && box.top < height + 60) wake(rec);
    }
  };
  const armWake = () => {
    if (wakeTimer) clearTimeout(wakeTimer);
    wakeTimer = setTimeout(wakeVisible, 700);
  };
  const endQuiet = () => {
    quietTimer = null;
    for (const rec of mounts.values()) {
      try { rec.view?.quiet?.(false); } catch { /* view gone */ }
    }
  };
  const armQuiet = () => {
    if (quietTimer) clearTimeout(quietTimer);
    quietTimer = setTimeout(endQuiet, 700);
  };
  const quietOutside = (target) => {
    if (target?.closest?.(".pxd-why")) return;
    if (!isTextEntryTarget(target)) return;
    let asked = false;
    for (const rec of mounts.values()) {
      if (!rec?.view || rec.dormant) continue;
      if (rec.mountEl?.contains?.(target) || rec.view.root?.contains?.(target)) continue;
      if (typeof rec.view.quiet !== "function") continue;
      try {
        rec.view.quiet(true);
        asked = true;
      } catch { /* view gone */ }
    }
    if (asked) armQuiet();
  };
  if (doc && typeof doc.addEventListener === "function") {
    // `input` covers the burst. A document keydown would sit beside the command sheet's own Escape listener.
    lifecycle.event(doc, "input", (event) => quietOutside(event.target), true);
  }
  const parkMainForSidebar = () => {
    for (const rec of mounts.values()) {
      if (inRightSidebar(rec.native) || inRightSidebar(rec.mountEl)) continue;
      hibernate(rec, { force: true });
    }
    armWake();
  };
  function ensureSidebarWatch() {
    if (sidebarWatch || typeof MutationObserver !== "function") return;
    const article = doc.querySelector?.(".rm-article-wrapper");
    if (!article) return;
    let open = article.classList?.contains?.("rm-spacing--right-sidebar-open");
    sidebarWatch = new MutationObserver(guardCallback("observer", () => {
      const next = article.classList?.contains?.("rm-spacing--right-sidebar-open");
      if (next && !open) parkMainForSidebar();
      open = next;
    }));
    sidebarWatch.observe(article, { attributes: true, attributeFilter: ["class"] });
  }
  ensureSidebarWatch();
  lifecycle.add(() => { sidebarWatch?.disconnect(); sidebarWatch = null; });
  lifecycle.add(() => {
    if (wakeTimer) clearTimeout(wakeTimer);
    if (quietTimer) clearTimeout(quietTimer);
  });
  // PXD-20 (speed flag lateDetect). The full detection reads every stylesheet's rules; it waits for the first quiet
  // idle slice instead of running before the board paints. The panel rows show the cheap detection until then.
  let detectJob = null;
  let cancelDetect = null;
  const stopDetect = () => {
    if (!cancelDetect) return;
    const cancel = cancelDetect;
    cancelDetect = null;
    try { cancel(); } catch { /* gone */ }
  };
  const startDetect = () => {
    if (stopped || speedFlags().lateDetect === false) return;
    const sheets = styleSheetCount(win);
    if (cancelDetect && detectJob && (!detectJob.sheetCount() || detectJob.sheetCount() === sheets)) return;
    stopDetect();
    const DETECT_SLICE_MS = 12;
    const job = highlighterJob(win, { sheetsPerStep: 1, sliceMs: DETECT_SLICE_MS });
    detectJob = job;
    cancelDetect = sharedBgBudget().run((deadline) => {
      if (stopped || detectJob !== job) return true;
      if (!job.step(deadline)) return false;
      cancelDetect = null;
      if (job.scanned()) {
        const count = job.sheetCount();
        if (count !== styleSheetCount(win)) {
          clearStyleMarker(win);
          bindStyleMarkerRescan(win, startDetect);
          try { refreshIntegrations(win, { styles: false }); } catch { /* settings panel may be absent */ }
          startDetect();
          return true;
        }
        try { refreshIntegrations(win, { styleMarker: job.result(), styleSheets: count, styleScanned: true }); } catch { /* settings panel may be absent */ }
      } else {
        // Quick path (0 sheets scanned): refresh live without pinning styleMarker=true.
        try { refreshIntegrations(win, { styles: false }); } catch { /* settings panel may be absent */ }
      }
      return true;
    }, { timeout: 5000, label: "detect", partMs: 4, sliceMs: DETECT_SLICE_MS });
  };
  if (speedFlags().lateDetect === false) {
    try { refreshIntegrations(win); } catch { /* settings panel may be absent */ }
  } else {
    // WS5: the stylesheet read in parts of one sheet (bg:detect was one 118-147 ms task), then the rows paint once.
    bindStyleMarkerRescan(win, startDetect);
    startDetect();
  }
  lifecycle.add(() => {
    stopDetect();
    detectJob = null;
    clearStyleMarker(win);
  });
  if (typeof win.addEventListener === "function") {
    for (const name of INTEGRATION_EVENTS) {
      lifecycle.event(win, name, () => {
        if (speedFlags().lateDetect === false) {
          try { refreshIntegrations(win); } catch { /* panel */ }
          return;
        }
        const sheets = styleSheetCount(win);
        const job = detectJob;
        if (job && job.scanned() && job.sheetCount() === sheets) {
          try { refreshIntegrations(win, { styleMarker: job.result(), styleSheets: sheets, styleScanned: true }); } catch { /* panel */ }
          return;
        }
        // E3-B2: never run a synchronous full stylesheet scan on an event; drop stale cache and run sliced check.
        const running = Boolean(cancelDetect && job && (!job.sheetCount() || job.sheetCount() === sheets));
        if (!running) {
          clearStyleMarker(win);
          bindStyleMarkerRescan(win, startDetect);
          if (highlighter(win, { styles: false }).state !== "detected" || (job?.sheetCount() && job.sheetCount() !== sheets)) startDetect();
        }
        try { refreshIntegrations(win, { styles: false }); } catch { /* panel */ }
      });
    }
    // TSK-3. One set of window listeners for Task Status Tags, not one per board (FAST-1 listener budget).
    const refreshStatuses = () => { for (const rec of mounts.values()) { try { rec.view?.refreshStatuses?.(); } catch { /* next paint */ } } };
    let statusApiSeen = null;
    const followStatusApi = () => {
      const api = win.RoamTaskStatusTags;
      if (statusApiSeen === api) return;
      try { statusApiSeen?.removeEventListener?.("statuses", refreshStatuses); } catch { /* gone */ }
      statusApiSeen = api && api.apiVersion === 1 ? api : null;
      try { statusApiSeen?.addEventListener?.("statuses", refreshStatuses); } catch { /* old api */ }
      refreshStatuses();
    };
    lifecycle.event(win, "roam-task-status-tags:ready", followStatusApi);
    lifecycle.event(win, "roam-task-status-tags:unload", () => { statusApiSeen = null; refreshStatuses(); });
    lifecycle.add(() => { try { statusApiSeen?.removeEventListener?.("statuses", refreshStatuses); } catch { /* gone */ } });
    followStatusApi();
    bindExternalNav();
    // NAV-1: added after bindExternalNav, so unload takes our guard off first and that wrap finds itself on top again.
    navGuard = createNavGuard({
      win,
      doc,
      mainWindow: () => host.api?.ui?.mainWindow ?? null,
      hash: hashNow,
      covering: navCovering,
      leave: leaveToRoute,
      titleUid: (title) => host.pageUid?.(title) || null,
    });
    lifecycle.add(() => { navGuard?.dispose(); navGuard = null; });
    navGuardSync();
    lifecycle.add(installRoamStack(doc));
    lifecycle.add(() => syncBoardClass(doc, false));
    lifecycle.add(() => { try { doc.body?.classList?.remove?.("pxd-has-fullscreen"); } catch { /* gone */ } clearBodyState(doc.body); });
    lifecycle.event(win, "hashchange", onHash);
    lifecycle.event(win, "popstate", onPopstate);
    // R7 F1: Roam links to a board. Capture on the window: before Roam's own click handlers.
    lifecycle.event(win, "pointerdown", onLinkPointerDown, true);
    lifecycle.event(win, "click", onLinkClick, true);
    lifecycle.event(win, "mouseover", onLinkHover, { capture: true, passive: true });
  }
  bindErrorStats(host.stats);
  lifecycle.add(() => clearErrorStats());
  lifecycle.interval(guardCallback("reconcile", reconcile, { stats: host.stats }), RECONCILE_INTERVAL_MS);
  // The floating chat: its resize and Live AI listeners and an answer still streaming go with the extension.
  lifecycle.add(() => closeAskAI());
  lifecycle.add(() => {
    for (const rec of mounts.values()) forgetSketch(rec);
    sketchStore.dispose();
    void snapStore.dispose();
    void modelStore.dispose();
  });
  // Registered last so it runs first on dispose: nothing may mount while teardown is in flight.
  lifecycle.add(() => { stopped = true; viewportWatch?.disconnect(); });
  syncSpeedLog();
  rememberPin(win.location?.hash || doc?.location?.hash || "");
  // Boards already on the page paint from their snapshots when the warm read is quick.
  if (snapAllowed() && !paintedFirst) {
    await warmSnapshots();
    if (stopped) return;
  }
  reconcile();

  async function warmSnapshots() {
    let cap = null;
    let warmed = false;
    const waitFrom = perfNow();
    await Promise.race([
      snapStore.ready.catch(() => 0).then(() => { warmed = true; }),
      new Promise((resolve) => { cap = setTimeout(resolve, speedFlags().warmWait === false ? SNAP_WARM_WAIT_MS : SNAP_WARM_WAIT_LONG_MS); cap?.unref?.(); }),
    ]);
    if (cap) clearTimeout(cap);
    openPerf.warm = { waitedMs: Math.round(perfNow() - waitFrom), warmed };
  }
  function browserFrames() {
    try { return /\[native code\]/.test(Function.prototype.toString.call(win.requestAnimationFrame)); } catch { return false; }
  }
}

export { enhancedUidGuardCss, findDiagramUidFromEl, isDiagramString, readEnhancedUidCache, writeEnhancedUidCache };
