import { DEPOT_BUILD } from "./host/build-flavor.js";
import { onGuardCount } from "./guard.js";
import { setAttrOptions } from "./model/attr-model.js";
import { setParseMemo } from "./model/parse-memo.js";
import { integrations, statusLine } from "./model/detect.js";
import { bindPerfReadout, perfReadoutText, readHostPerf } from "./perf-log.js";

export const SETTING_IDS = Object.freeze({
  enabled: "enabled",
  autoEnhance: "auto-enhance",
  fullscreenOnZoom: "fullscreen-on-zoom",
  atlasTab: "atlas-tab",
  atlasTopbar: "atlas-topbar",
  graphLinks: "graph-links",
  attrStyles: "attr-styles",
  wheel: "wheel",
  emptyDrag: "empty-drag",
  showMinimap: "show-minimap",
  showBoardTrail: "show-board-trail",
  controlsPosition: "controls-position",
  snapGuides: "snap-guides",
  snapGrid: "snap-grid",
  grid: "grid",
  // G3. Optional Heptabase looks. Defaults keep today's canvas, sections, and highlight bar.
  lookCanvas: "look-canvas",
  lookSections: "look-sections",
  lookHighlights: "look-highlights",
  theme: "theme",
  defaultCardWidth: "default-card-width",
  defaultCardHeight: "default-card-height",
  defaultCardLook: "default-card-look",
  enableShortcuts: "enable-shortcuts",
  showVersionBadge: "show-version-badge",
  disableOnMobile: "disable-on-mobile",
  collapseOutline: "collapse-outline",
  boardTone: "board-tone",
  mapZoom: "map-zoom",
  autoFitSections: "auto-fit-sections",
  spaceOut: "space-out",
  showCardBadges: "show-card-badges",
  cardChips: "card-chips",
  whyPrompt: "why-prompt",
  resurfaceIntervals: "resurface-intervals",
  showPalette: "show-palette",
  motion: "motion",
  enterInCard: "enter-in-card",
  toolbarLayout: "toolbar-layout",
  dockPosition: "dock-position",
  dockStyle: "dock-style",
  dockLabels: "dock-labels",
  chromeDensity: "chrome-density",
  dockOptions: "dock-options",
  tooltips: "tooltips",
  tooltipDelay: "tooltip-delay",
  taskTool: "task-tool",
  taskChips: "task-chips",
  taskDefaultProject: "task-default-project",
  betterTasks: "better-tasks",
  resurface: "resurface",
  regionsInline: "regions-inline",
  interop: "interop",
  speedLog: "speed-log",
  pdfCover: "pdf-cover",
  pdfCoverWarm: "pdf-cover-warm",
  highlightOpen: "highlight-open",
  pdfDark: "pdf-dark",
  pdfReaderDark: "pdf-reader-dark",
  parseHelperUrl: "parse-helper-url",
  parseEngineDefault: "parse-engine-default",
  parseFormula: "parse-formula",
  parseOcr: "parse-ocr",
  parsePageReader: "parse-page-reader",
  parseAutoRead: "parse-auto-read",
  keepReads: "keep-reads",
  askFigureImages: "ask-figure-images",
  askModel: "ask-model",
  linkAnswers: "link-answer-sources",
  parseLinkSafe: "parse-link-safe",
  parseNumbered: "parse-numbered",
  parseFootnotes: "parse-footnotes",
  parseFootnoteFormat: "parse-footnote-format",
  imageColors: "image-index-colors",
  imageProxyRead: "image-proxy-read",
  imageText: "image-read-text",
  imageVectors: "image-vectors",
  // Poster P4: a lifted photo is uploaded and kept under its sheet's record.
  keepLiftedPhotos: "keep-lifted-photos",
  // R7 X1: what a picture export draws under the board.
  exportBackground: "export-background",
  // R7 F1.
  boardLinksInPlace: "board-links-in-place",
  // R10 Y4: Advanced. Defaults keep 3.59.0.
  commaRefs: "comma-refs",
  remoteProxies: "remote-proxies",
  shapeCardLook: "shape-card-look",
  // Hidden. Not a panel row. JSON object, parsed by parseSpeedFlags.
  speedFlags: "speed-flags",
});

const DEFAULTS = Object.freeze({
  [SETTING_IDS.enabled]: true,
  [SETTING_IDS.autoEnhance]: true,
  [SETTING_IDS.fullscreenOnZoom]: true,
  [SETTING_IDS.atlasTab]: true,
  [SETTING_IDS.atlasTopbar]: true,
  [SETTING_IDS.graphLinks]: "all",
  [SETTING_IDS.attrStyles]: "",
  [SETTING_IDS.wheel]: "pan",
  [SETTING_IDS.emptyDrag]: "pan",
  [SETTING_IDS.showMinimap]: true,
  [SETTING_IDS.showBoardTrail]: false,
  [SETTING_IDS.controlsPosition]: "rail",
  [SETTING_IDS.snapGuides]: true,
  [SETTING_IDS.snapGrid]: false,
  [SETTING_IDS.grid]: "dots",
  [SETTING_IDS.lookCanvas]: "dots",
  [SETTING_IDS.lookSections]: "none",
  [SETTING_IDS.lookHighlights]: "bar",
  [SETTING_IDS.theme]: "follow-roam",
  [SETTING_IDS.defaultCardWidth]: 280,
  [SETTING_IDS.defaultCardHeight]: 160,
  [SETTING_IDS.defaultCardLook]: "block",
  [SETTING_IDS.enableShortcuts]: true,
  [SETTING_IDS.showVersionBadge]: true,
  [SETTING_IDS.disableOnMobile]: true,
  [SETTING_IDS.collapseOutline]: true,
  [SETTING_IDS.boardTone]: "none",
  [SETTING_IDS.mapZoom]: "0.45",
  [SETTING_IDS.autoFitSections]: true,
  [SETTING_IDS.spaceOut]: false,
  [SETTING_IDS.showCardBadges]: true,
  [SETTING_IDS.cardChips]: true,
  [SETTING_IDS.whyPrompt]: false,
  [SETTING_IDS.resurfaceIntervals]: "7,30,90,365",
  [SETTING_IDS.showPalette]: true,
  [SETTING_IDS.motion]: "full",
  [SETTING_IDS.enterInCard]: "newline",
  [SETTING_IDS.toolbarLayout]: "split",
  [SETTING_IDS.dockPosition]: "left",
  [SETTING_IDS.dockStyle]: "pill",
  [SETTING_IDS.dockLabels]: false,
  [SETTING_IDS.chromeDensity]: "comfortable",
  [SETTING_IDS.dockOptions]: true,
  [SETTING_IDS.tooltips]: true,
  [SETTING_IDS.tooltipDelay]: "350 ms",
  [SETTING_IDS.taskTool]: false,
  [SETTING_IDS.taskChips]: "full",
  [SETTING_IDS.taskDefaultProject]: "",
  [SETTING_IDS.betterTasks]: false,
  [SETTING_IDS.resurface]: true,
  [SETTING_IDS.regionsInline]: true,
  [SETTING_IDS.interop]: true,
  [SETTING_IDS.speedLog]: false,
  [SETTING_IDS.pdfCover]: "first",
  [SETTING_IDS.pdfCoverWarm]: true,
  [SETTING_IDS.highlightOpen]: "reader",
  [SETTING_IDS.pdfDark]: "dim",
  [SETTING_IDS.pdfReaderDark]: "follow",
  [SETTING_IDS.parseHelperUrl]: "http://127.0.0.1:48765",
  [SETTING_IDS.parseEngineDefault]: "auto",
  [SETTING_IDS.parseFormula]: false,
  [SETTING_IDS.parseOcr]: "auto",
  [SETTING_IDS.parsePageReader]: "all",
  [SETTING_IDS.parseAutoRead]: true,
  [SETTING_IDS.keepReads]: true,
  [SETTING_IDS.askFigureImages]: true,
  [SETTING_IDS.askModel]: "auto",
  [SETTING_IDS.linkAnswers]: true,
  [SETTING_IDS.parseLinkSafe]: true,
  [SETTING_IDS.parseNumbered]: false,
  [SETTING_IDS.parseFootnotes]: "inline",
  [SETTING_IDS.parseFootnoteFormat]: "extension",
  [SETTING_IDS.imageColors]: true,
  [SETTING_IDS.keepLiftedPhotos]: true,
  [SETTING_IDS.imageProxyRead]: false,
  [SETTING_IDS.imageText]: false,
  [SETTING_IDS.imageVectors]: false,
  [SETTING_IDS.exportBackground]: "board background",
  // R7 F1.
  [SETTING_IDS.boardLinksInPlace]: true,
  // R10 Y4.
  [SETTING_IDS.commaRefs]: false,
  [SETTING_IDS.remoteProxies]: false,
  [SETTING_IDS.shapeCardLook]: "framed",
});

const BOARD_TONES = ["none", "paper", "gray", "red", "orange", "yellow", "green", "teal", "blue", "indigo", "purple", "pink"];
const MAP_ZOOMS = ["0.3", "0.45", "0.6"];
const TOOLTIP_DELAYS = ["instant", "350 ms", "800 ms"];
const TASK_CHIPS = ["full", "due only", "none"];
const SHAPE_CARD_LOOKS = ["framed", "unframed"];
const ADVANCED_IDS = [SETTING_IDS.commaRefs, SETTING_IDS.remoteProxies, SETTING_IDS.shapeCardLook];

// R10 Y4: the attribute model and the shape card renderer read these on every model build and card paint. Set from
// readSettings at install and from every panel change (and Reset), so a change needs no reload.
let shapeLook = "framed";
function noteAdvanced(id, value) {
  const next = normalizeSetting(id, value);
  if (id === SETTING_IDS.commaRefs) setAttrOptions({ commaRefs: next });
  else if (id === SETTING_IDS.remoteProxies) setAttrOptions({ remoteProxies: next });
  else if (id === SETTING_IDS.shapeCardLook) shapeLook = next;
}

export function shapeCardLook() {
  return shapeLook;
}

const ENUMS = Object.freeze({
  [SETTING_IDS.graphLinks]: ["off", "attributes", "all"],
  [SETTING_IDS.wheel]: ["pan", "zoom"],
  [SETTING_IDS.emptyDrag]: ["pan", "select"],
  [SETTING_IDS.controlsPosition]: ["rail", "bar"],
  [SETTING_IDS.grid]: ["dots", "lines", "grid", "plain"],
  [SETTING_IDS.lookCanvas]: ["dots", "flat-grey"],
  [SETTING_IDS.lookSections]: ["none", "pastel"],
  [SETTING_IDS.lookHighlights]: ["bar", "tint"],
  [SETTING_IDS.theme]: ["follow-roam", "plexus"],
  [SETTING_IDS.defaultCardLook]: ["block", "card"],
  [SETTING_IDS.boardTone]: BOARD_TONES,
  [SETTING_IDS.mapZoom]: MAP_ZOOMS,
  [SETTING_IDS.motion]: ["full", "reduced", "none"],
  [SETTING_IDS.enterInCard]: ["newline", "child"],
  [SETTING_IDS.toolbarLayout]: ["split", "classic", "dock-only"],
  [SETTING_IDS.dockPosition]: ["left", "bottom", "top"],
  [SETTING_IDS.dockStyle]: ["pill", "strip"],
  [SETTING_IDS.chromeDensity]: ["comfortable", "compact"],
  [SETTING_IDS.tooltipDelay]: TOOLTIP_DELAYS,
  [SETTING_IDS.taskChips]: TASK_CHIPS,
  [SETTING_IDS.pdfCover]: ["first", "last-read"],
  [SETTING_IDS.highlightOpen]: ["reader", "sidebar"],
  [SETTING_IDS.pdfDark]: ["off", "dim", "invert"],
  [SETTING_IDS.pdfReaderDark]: ["off", "follow", "on"],
  [SETTING_IDS.parseEngineDefault]: ["auto", "builtin", "docling"],
  [SETTING_IDS.parseOcr]: ["auto", "on", "off"],
  [SETTING_IDS.parsePageReader]: ["doubtful", "all"],
  [SETTING_IDS.parseFootnotes]: ["inline", "end"],
  [SETTING_IDS.parseFootnoteFormat]: ["extension", "plain", "off"],
  [SETTING_IDS.exportBackground]: ["board background", "transparent"],
  [SETTING_IDS.shapeCardLook]: SHAPE_CARD_LOOKS,
});

const NUMBERS = new Set([SETTING_IDS.defaultCardWidth, SETTING_IDS.defaultCardHeight]);

export function settingsDefaults() {
  return { ...DEFAULTS };
}

// Roam stores switches as booleans and inputs as strings; coerce to the default's type.
export function normalizeSetting(id, value) {
  const fallback = DEFAULTS[id];
  if (value == null || value === "") return fallback;
  if (typeof fallback === "boolean") {
    if (typeof value === "boolean") return value;
    if (value === "true") return true;
    if (value === "false") return false;
    return fallback;
  }
  if (NUMBERS.has(id)) {
    const n = Number(value);
    return Number.isFinite(n) && n >= 40 ? n : fallback;
  }
  if (ENUMS[id]) {
    const text = typeof value === "number" ? String(value) : value;
    return ENUMS[id].includes(text) ? text : fallback;
  }
  return value;
}

// FAST-9 + INSTANT-1. All on except edgeFingerprint. A missing key keeps its default. JSON that does not parse leaves this.
// splitWatch, virtualShells, virtualEdges and edgeFingerprint are the big-board paths (PhD stress round): each off restores the
// previous path without a release. edgeFingerprint stays off until a scratch page confirms the repair. A time-only
// stamp whose edge text and props still match the stored node writes the new fingerprint and does not read Connections.
// A string, uid, or order change still reads the block whole. Off restores the EDGES_PATTERN watch.
// overviewFast off restores the 3.30.0 open at map zoom: live waits until every shell in the view is built.
// perf2 lane E (no-flash navigation): steadyCamera, keepFullscreen, styledUnderlay, gestureQuiet, dragLayer, slicedResume, idlePark, quietBodies, adaptiveSlices; each off restores 3.34.0.
// searchHay off rebuilds every card's haystack on each search key (3.34.0).
// UX3 lane A: roamOutline off drops the Roam outline geometry on note/block cards (pxd-item--ol, ux3-outline.css).
// richRows off paints every page-card row as plain text first and upgrades it later (3.34.0).
// childCaret off enters a note card at its own block when a child row was clicked (3.34.0).
// editBulletFocus off leaves a child's Roam bullet in a note editor to Roam (zooms the main window, 3.34.0).
// tableCaptionEdit off edits a table card by swapping in the raw {{[[table]]}} source (3.34.0).
// UX4 lane B: foldResets off keeps a child focus across fold and unfold (3.35.0: the folded card went on showing the crumb and rows).
// UX4 lane B: peekPick off makes the Children peek a tooltip again (3.35.0); on, a click on a peek row focuses that block on the card.
// UX4 lane B: editFocus off edits the whole card even while it is focused on a child (3.35.0); on, the editor mounts the focused block under the crumb.
// UX4 lane B: childDrop off keeps arrows on note cards whole-card and never unfolds a folded card under a held arrow (3.35.0).
// UX4 lane B: editClip off lifts a card on Roam's textarea wrapper again, so a long page editor paints past the card (3.35.0).
// UX4 lane B: refPathContain off lets Roam's Reference Path draw on the board's ancestors while a card is edited (3.35.0: a line from the card to the page edge).
// UX4 lane C: fsCover off lets Roam's outline of a zoomed board show through when the fullscreen board is not painted (3.36.0).
// UX4 lane C: zoomHeads off re-places (repaints and re-routes) every edge when a settle lands on a new zoom step (3.36.0).
// UX4 lane C: childEndMark off draws an arrow to a note card's child at the card edge with no hint, also when the child row is shown (3.36.0).
// PXD-6: canvasPrebuild off leaves the queued card shells unbuilt on the overview canvas tier, so the first zoom into the map band builds them in frame chunks (3.37.0).
// UX4 lane B: steadyRows off leaves a page card's body empty from the zoom-in to detail until the content pass mounts it (3.35.0).
// PXD-1: quietTextarea off lets React rewrite a card editor's text child on every key, which restyles the board twice a key (3.37.0).
// PXD-2: zoomVarScope off writes the zoom variables on the board root again, which restyles every element of the board on a zoom step (3.37.0).
// PXD-2: handlesWrap off builds the grips as the shell's own children again; the gesture flag restyles every grip and ports wrapper (3.37.0).
// PXD-4: seedRows off paints a page card's zoom-in preview only from an outline painted earlier this session, so the first zoom-in of a session shows empty boxes (3.37.0).
// PXD-5: cardRowDrop off moves a card dropped on another card's child row like any other move, with no lit row (3.37.0).
// PXD-1: slicedCards off reads every enhanced board for the card cache in one task again; slicedDerived off recomputes
// a verified board's stored badges and links in one task (3.37.0).
// PXD-20: lateDetect off reads every stylesheet for the colour highlighter at install, before the board paints (about
// 80 ms per read on the PhD graph, twice); lateChips off runs the connection-chip query (300 ms) right as the board
// goes live instead of in the first quiet idle slice; warmWait off gives the snapshot read only 50 ms at install, so
// a slow cold start mounts the board live with no snapshot paint (3.38.0).
// PXD-26: slicedKeep off stores a big board's model the old way after an edit: the badges and links of the whole
// board are recomputed in one task (3.3-3.6 s on the PhD main board) inside the last part of the store job, a refresh
// read that an edit interrupted twice falls back to one whole pull, and the store happens even when the page has
// moved on (3.39.1).
// PXD-29: stepSettle off runs a query card again on each settle, settles a click that changed nothing, and measures
// canvas titles on every paint (3.40.0).
// PXD-31: gestureJobs off restores 3.40.0 for a pointer sweep, a cold search, and work that follows a canvas
// blob. Hover toggles a class and reads layout on every move, each search key scans the whole board until the
// find index is ready, the blob is stored in the turn toBlob returns, and an idle callback runs past its deadline.
// PXD-34: layoutPatch off rebuilds the whole raw tree on every publish, including a move that only changed a card's position (3.40.0).
// WS12: fastTableCards off mounts every table card on a big board through Roam renderBlock, plain-text tables included (3.43.0).
// N4: inPlaceHistory off leaves the browser history alone: Back and Forward only through the toolbar and Cmd+[ / Cmd+] (3.54.0).
// Fix R4 (live L2, F-N4-1): off by default. After an Atlas jump from a board hosted on a page, Back and Forward did
// not restore the board (the kept-view pool is keyed by board, not host page, and a full-screen mount is not kept).
// R6 F1b S7: idleGate off runs background work as 3.55.0 (no wait after a board goes live, 30 ms slices, no
// direct or in-view order). slowLog off observes no long animation frames (no slow-moment log, the speed report is empty).
// R6 F1b S5: viewFirst off builds up to 150 in-view shells in the first live frame of a big detail open, mounts margin
// bodies on plain idle callbacks and reads and mounts a snapshot board in one task, as 3.55.0. paintFirst off sets up
// the map shell, the commands, the scans and the style detection before the boards on the page paint (3.55.0 order).
// R6 F1b S2: openOnSurface off opens a board from the map, the finder, the switcher, a crumb or a card's Open through
// Roam's route to the board block (3.55.0); on, it opens on a full-screen surface over the page and the route stays.
// R6 S2: bodyAttrs off keeps Plexus's page state on <body> as classes (pxd-has-board, pxd-has-fullscreen, pxd-fs-cover),
// as 3.55.0; on, as data attributes (body-state.js: a class change on <body> restyled the whole document).
// R6 S2: coveredChips off chips every block at once, as 3.55.0; on, blocks of the main page under a full-screen board get
// their "on board" chips when the board leaves full screen.
// R6 S2: quietSnapCanvas off keeps the minimap a GPU canvas, as 3.55.0; on, a software canvas (willReadFrequently), so the
// snapshot's read of its pixels does not wait for the GPU.
// W7 H1: rowPortLazy off syncs the child-row connect dot with elementFromPoint after every settle part, as 3.67.0; on,
// the model answers first and one frame read follows. hitGrid off keeps hitTest a linear pass over every item.
// R7 F1: linkOnSurface off leaves a plain click on a Roam link to a board (a block alias, a Roam URL, a link in a card) to
// Roam's route, as 3.56.0; on, the board opens on the surface. Off whenever openOnSurface is off.
// W7 P1: parseMemo off computes every block-string classifier again on each call (task attribute names, attribute names,
// source attributes, PDF macro urls), as 3.67.0. badgeMemo off rebuilds every card's badge chips on each pass, as 3.67.0.
// W7 Z1-1: coverKeyMemo off reads a PDF card's source block from Roam for its cover key on every canvas paint, cover
// warm and sharp-cover pass (3.67.0); on, the key is kept per card while the board object and the card string stay.
// W7 Z1-2: titleFitCache off fits canvas card titles per 1/8 em bucket of width / font, cleared every 2,000 entries
// (3.67.0); on (with stepSettle), each fit is kept with the exact width / font range over which it stays the same.
// W7 Z1-3: coverOncePerSettle off paints the hand-off cover in the settle task that attached the shells (a forced style
// recalc of the board) and repaints it on each queue change inside the settle (3.67.0); on, one paint at the next frame.
// W7 Z1-4: hzBudget off sizes every in-gesture slice and frame part for 60 Hz (3.67.0); on, they follow the display's
// measured frame (frame-clock.js), so an 8 ms slice is 2 ms on a 240 Hz display. At 60 Hz nothing changes.
// W7 Z1-5: wheelNoAlloc off builds the burst underlay's card boxes and edge pairs anew on every redraw, and redraws
// on every wheel event while the view reaches past the board's edge (3.67.0); on, they are kept per board and only
// the view's overlap with the drawn content has to lie in the drawn window.
// W7 Q1: quietAnims off lets every endless CSS animation inside the board tick (3.67.0), also on cards attached outside
// the board's box, where Chrome cannot run them on the compositor; on, those are paused (and every one during a gesture
// or a zoom animation) and played again when a sweep after the settle sees them (src/view/quiet-anims.js).
// W7 F1a-2: floatSet off finds the open modal surfaces with querySelectorAll('[aria-modal="true"]') on every board key
// (3.67.0); on, it walks the surfaces markFloat made. sidebarSkip off looks up the right sidebar list on every DOM change
// (3.67.0); on, with no PDF shown and no sidebar at the last look, it checks only the added nodes for a sidebar.
const SPEED_FLAG_NAMES = ["posters", "parking", "keepAlive", "prefetch", "sketch", "budgetedMount", "snapshot", "splitWatch", "virtualShells", "virtualEdges", "hitShield", "deferReveal", "parkInPlace", "edgeFingerprint", "slicedMount", "bgBudget", "trustSnapshot", "overviewFast", "slicedSettle", "overviewCanvas", "steadyCamera", "keepFullscreen", "styledUnderlay", "gestureQuiet", "dragLayer", "editQuiet", "slicedResume", "searchHay", "tableCaptionEdit", "storedDerived", "idlePark", "quietBodies", "adaptiveSlices", "bucketLayers", "zoomNoLayer", "mainFade", "canvasCovers", "roamOutline", "richRows", "childCaret", "editBulletFocus", "searchLayerDim", "sliceGrow", "foldResets", "peekPick", "editFocus", "childDrop", "editClip", "refPathContain", "steadyRows", "fsCover", "zoomHeads", "childEndMark", "quietTextarea", "zoomVarScope", "handlesWrap", "seedRows", "canvasPrebuild", "cardRowDrop", "slicedCards", "slicedDerived", "lateDetect", "lateChips", "warmWait", "slicedKeep", "stepSettle", "gestureJobs", "layoutPatch", "boardPreviewCanvas", "fastPageRows", "fastPdfCounts", "fastStructuralPatch", "contentSoon", "fastTableCards", "atlasPrewarm", "atlasMotion", "inPlaceHistory", "idleGate", "slowLog", "viewFirst", "paintFirst", "openOnSurface", "bodyAttrs", "coveredChips", "quietSnapCanvas", "linkOnSurface", "parseMemo", "badgeMemo", "rowPortLazy", "hitGrid", "slowNames", "pieceSheets", "coverKeyMemo", "titleFitCache", "coverOncePerSettle", "hzBudget", "wheelNoAlloc", "burstPublish", "patchListeners", "caretFrameRead", "menuWatch", "atlasBudget", "quietAnims", "floatSet", "sidebarSkip"];

export function defaultSpeedFlags() {
  return { posters: true, parking: true, keepAlive: true, prefetch: true, sketch: true, budgetedMount: true, snapshot: true, splitWatch: true, virtualShells: true, virtualEdges: true, hitShield: true, deferReveal: true, parkInPlace: true, edgeFingerprint: false, slicedMount: true, bgBudget: true, trustSnapshot: true, overviewFast: true, slicedSettle: true, overviewCanvas: true, steadyCamera: true, keepFullscreen: true, styledUnderlay: true, gestureQuiet: true, dragLayer: true, editQuiet: true, slicedResume: true, searchHay: true, tableCaptionEdit: true, storedDerived: true, idlePark: false, quietBodies: false, adaptiveSlices: true, bucketLayers: true, zoomNoLayer: true, mainFade: true, canvasCovers: true, roamOutline: true, richRows: true, childCaret: true, editBulletFocus: true, searchLayerDim: true, sliceGrow: false, foldResets: true, peekPick: true, editFocus: true, childDrop: true, editClip: true, refPathContain: true, steadyRows: true, fsCover: true, zoomHeads: true, childEndMark: true, quietTextarea: true, zoomVarScope: true, handlesWrap: true, seedRows: true, canvasPrebuild: true, cardRowDrop: true, slicedCards: true, slicedDerived: true, lateDetect: true, lateChips: true, warmWait: true, slicedKeep: true, stepSettle: true, gestureJobs: true, layoutPatch: true, boardPreviewCanvas: true, fastPageRows: true, fastPdfCounts: true, fastStructuralPatch: true, contentSoon: true, fastTableCards: true, atlasPrewarm: true, atlasMotion: true, inPlaceHistory: false, idleGate: true, slowLog: true, viewFirst: true, paintFirst: true, openOnSurface: true, bodyAttrs: true, coveredChips: true, quietSnapCanvas: true, linkOnSurface: true, parseMemo: true, badgeMemo: true, rowPortLazy: true, hitGrid: true, slowNames: true, pieceSheets: true, coverKeyMemo: true, titleFitCache: true, coverOncePerSettle: true, hzBudget: true, wheelNoAlloc: true, burstPublish: true, patchListeners: true, caretFrameRead: true, menuWatch: true, atlasBudget: true, quietAnims: true, floatSet: true, sidebarSkip: true };
}

export function parseSpeedFlags(raw) {
  const base = defaultSpeedFlags();
  if (raw == null || raw === "") return base;
  let obj = raw;
  if (typeof raw === "string") {
    const text = raw.trim();
    if (!text) return base;
    try { obj = JSON.parse(text); } catch { return base; }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return base;
  const out = { ...base };
  for (const name of SPEED_FLAG_NAMES) {
    if (!Object.prototype.hasOwnProperty.call(obj, name)) continue;
    const value = obj[name];
    if (value === false || value === "false") out[name] = false;
    else if (value === true || value === "true") out[name] = true;
  }
  return out;
}

let notedFlags = defaultSpeedFlags();
let speedSource = null;

export function noteSpeedFlags(raw) {
  notedFlags = parseSpeedFlags(raw);
  setParseMemo(notedFlags.parseMemo);
  return notedFlags;
}

// Cards and the feature gates read through this. A bound getter sees a hidden
// setting change on the next read. Null, "", and bad JSON are all six on.
// A throw keeps the last snapshot.
export function notedSpeedFlags() {
  if (typeof speedSource === "function") {
    try { return noteSpeedFlags(speedSource()); }
    catch { /* the snapshot stands */ }
  }
  return notedFlags;
}

export function bindSpeedFlagSource(get) {
  speedSource = typeof get === "function" ? get : null;
}

export function readSettings(extensionAPI) {
  const out = {};
  for (const id of Object.keys(DEFAULTS)) {
    let raw = null;
    try {
      raw = extensionAPI?.settings?.get?.(id);
    } catch {
      raw = null;
    }
    out[id] = normalizeSetting(id, raw);
  }
  for (const id of ADVANCED_IDS) noteAdvanced(id, out[id]);
  let speedRaw = null;
  try { speedRaw = extensionAPI?.settings?.get?.(SETTING_IDS.speedFlags); } catch { speedRaw = null; }
  out[SETTING_IDS.speedFlags] = noteSpeedFlags(speedRaw);
  return out;
}

// One-time migration marker: 3.54.1 persisted dock-position="bottom"; move existing installs to "left" once.
export const DOCK_LEFT_MIGRATED_KEY = "dock-left-migrated";

// The panel is built after this runs. Reset reads the same object at click time.
let settingsStore = null;

export async function initializeSettings(extensionAPI) {
  settingsStore = extensionAPI ?? null;
  if (extensionAPI.settings.canSet === false) return;
  if (extensionAPI.settings.get(DOCK_LEFT_MIGRATED_KEY) == null) {
    if (extensionAPI.settings.get(SETTING_IDS.dockPosition) === "bottom") {
      await extensionAPI.settings.set(SETTING_IDS.dockPosition, "left");
    }
    await extensionAPI.settings.set(DOCK_LEFT_MIGRATED_KEY, true);
  }
  for (const [id, value] of Object.entries(DEFAULTS)) {
    if (extensionAPI.settings.get(id) == null) {
      await extensionAPI.settings.set(id, value);
    }
  }
}

const listeners = new Set();

export function onSettingsChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit(id, value) {
  if (ADVANCED_IDS.includes(id)) noteAdvanced(id, value);
  if (INTEGRATION_SWITCH_IDS.has(id)) liveSwitches.set(id, normalizeSetting(id, value) === true);
  for (const fn of [...listeners]) {
    try {
      fn(id, value);
    } catch (error) {
      console.error("[plexus-diagram] Settings listener failed", error);
    }
  }
  if (INTEGRATION_SWITCH_IDS.has(id)) refreshIntegrations();
}

function switchRow(id, name, description) {
  return {
    id,
    name,
    description,
    action: { type: "switch", onChange: (event) => emit(id, event?.target?.checked ?? event) },
  };
}

function inputRow(id, name, description, extra) {
  const action = { type: "input", onChange: (event) => emit(id, event?.target?.value ?? event) };
  if (extra && typeof extra === "object") {
    if (extra.password) action.inputType = "password";
    if (extra.placeholder) action.placeholder = extra.placeholder;
  }
  return { id, name, description, action };
}

function selectRow(id, name, description, items) {
  return {
    id,
    name,
    description,
    action: { type: "select", items, onChange: (value) => emit(id, value?.target?.value ?? value) },
  };
}

// E2. "Edit with one click" belongs to this device (a trackpad and a mouse want different things), so it lives in
// localStorage, not in the extension settings that sync with the graph. The panel row is a small switch over it.
// Device settings are not SETTING_IDS: they never go through extensionAPI.settings.
export const DEVICE_SETTING_IDS = Object.freeze({ oneClickEdit: "one-click-edit" });
export const ONE_CLICK_EDIT_KEY = "plexus-diagram:one-click-edit";
function deviceStore(storage) {
  if (storage) return storage;
  try { return (globalThis.window ?? globalThis).localStorage ?? null; } catch { return null; }
}
export function readOneClickEdit(storage) {
  try { return deviceStore(storage)?.getItem?.(ONE_CLICK_EDIT_KEY) === "1"; } catch { return false; }
}
export function writeOneClickEdit(on, storage, { quiet = false } = {}) {
  try {
    const store = deviceStore(storage);
    if (on) store?.setItem?.(ONE_CLICK_EDIT_KEY, "1");
    else store?.removeItem?.(ONE_CLICK_EDIT_KEY);
  } catch { /* private window: the switch only lasts this session */ }
  if (!quiet) emit(DEVICE_SETTING_IDS.oneClickEdit, on === true);
}
function deviceSwitchRow(id, name, description, read, write) {
  function DeviceSwitch() {
    const React = reactOf();
    if (!React) return null;
    const [on, setOn] = React.useState(() => read());
    return React.createElement("label", { className: "bp3-control bp3-switch pxd-device-switch" },
      React.createElement("input", {
        type: "checkbox",
        checked: on,
        "aria-label": name,
        onChange: (event) => { const next = event?.target?.checked === true; write(next); setOn(next); },
      }),
      React.createElement("span", { className: "bp3-control-indicator" }));
  }
  return { id, name, description, action: { type: "reactComponent", component: DeviceSwitch } };
}

function groupRow(id, name, description, component) {
  return {
    id,
    name,
    description,
    action: { type: "reactComponent", component: typeof component === "function" ? component : () => null },
  };
}

// Persists each default, then tells open boards. The listener calls setSettings, so the view stays mounted.
export async function resetPlexusSettings() {
  // E2: "Edit with one click" lives on this device, outside the synced settings; a reset turns it off here too.
  // Quiet: the defaults emitted below reach every open board, which reads the switch again then.
  writeOneClickEdit(false, undefined, { quiet: true });
  const defaults = settingsDefaults();
  for (const [id, value] of Object.entries(defaults)) {
    try {
      await settingsStore?.settings?.set?.(id, value);
    } catch (error) {
      console.warn("[plexus-diagram] Could not reset setting", id, error);
    }
    emit(id, value);
  }
}

const STATUS_IDS = Object.freeze({
  betterTasks: "status-better-tasks",
  taskStatusTags: "status-task-status-tags",
  roamPlexus: "status-roam-plexus",
  compass: "status-compass",
  highlighter: "status-highlighter",
});

const STATUS_FOR = Object.freeze({
  [STATUS_IDS.betterTasks]: "better-tasks",
  [STATUS_IDS.taskStatusTags]: "task-status-tags",
  [STATUS_IDS.roamPlexus]: "roam-plexus",
  [STATUS_IDS.compass]: "compass",
  [STATUS_IDS.highlighter]: "highlighter",
});

const SWITCH_FOR = Object.freeze({
  "better-tasks": SETTING_IDS.betterTasks,
  "roam-plexus": SETTING_IDS.interop,
  compass: SETTING_IDS.interop,
});

const INTEGRATION_SWITCH_IDS = new Set([
  SETTING_IDS.betterTasks,
  SETTING_IDS.taskTool,
  SETTING_IDS.cardChips,
  SETTING_IDS.resurface,
  SETTING_IDS.regionsInline,
  SETTING_IDS.interop,
]);

const integrationText = new Map();
const integrationListeners = new Map(); // statusId -> Set<(text) => void>
const liveSwitches = new Map();

function integrationHost(win) {
  if (win) return win;
  return globalThis.window ?? globalThis;
}

function switchOn(detectId) {
  const settingId = SWITCH_FOR[detectId];
  if (!settingId) return undefined;
  if (liveSwitches.has(settingId)) return liveSwitches.get(settingId);
  let raw = null;
  try { raw = settingsStore?.settings?.get?.(settingId); } catch { raw = null; }
  if (raw == null || raw === "") return DEFAULTS[settingId] === true;
  return normalizeSetting(settingId, raw) === true;
}

function syncIntegrationText(win, opts) {
  for (const found of integrations(integrationHost(win), opts)) {
    const statusId = Object.keys(STATUS_FOR).find((id) => STATUS_FOR[id] === found.id);
    if (!statusId) continue;
    integrationText.set(statusId, statusLine(found, switchOn(found.id)));
  }
}

function reactOf() {
  const host = globalThis.window ?? globalThis;
  const React = host?.React ?? globalThis.React;
  return React && typeof React.createElement === "function" ? React : null;
}

// R6 F1b S6: with paintFirst the panel is built without detection; the first render (or the install's detection) fills it.
function integrationTextOf(statusId) {
  if (!integrationText.has(statusId)) syncIntegrationText(undefined, { styles: false });
  return integrationText.get(statusId) || "";
}

function integrationStatusComponent(statusId) {
  return function IntegrationStatus() {
    const current = integrationTextOf(statusId);
    const React = reactOf();
    if (!React) return current;
    let text = current;
    if (typeof React.useState === "function" && typeof React.useEffect === "function") {
      const [shown, setShown] = React.useState(() => integrationText.get(statusId) || "");
      React.useEffect(() => {
        let listeners = integrationListeners.get(statusId);
        if (!listeners) {
          listeners = new Set();
          integrationListeners.set(statusId, listeners);
        }
        const onUpdate = (next) => setShown(next);
        listeners.add(onUpdate);
        setShown(integrationText.get(statusId) || "");
        return () => {
          listeners.delete(onUpdate);
          if (listeners.size === 0) integrationListeners.delete(statusId);
        };
      }, []);
      text = shown;
    }
    try { return React.createElement("span", { className: "pxd-integration-status" }, text); }
    catch { return text; }
  };
}

function statusSettingRow(statusId, label, description) {
  return {
    id: statusId,
    name: label,
    description,
    action: { type: "reactComponent", component: integrationStatusComponent(statusId) },
  };
}

function paintIntegrationRows() {
  for (const [statusId, listeners] of integrationListeners) {
    const text = integrationText.get(statusId) || "";
    for (const fn of [...listeners]) {
      try { fn(text); } catch { /* unmounted */ }
    }
  }
}

export function styleSheetCount(win) {
  const doc = win?.document;
  if (!doc) return "0:0";
  let sheets = 0;
  let styles = 0;
  try { sheets = Number(doc.styleSheets?.length) || 0; } catch { sheets = 0; }
  try { styles = typeof doc.querySelectorAll === "function" ? (Number(doc.querySelectorAll("style")?.length) || 0) : 0; } catch { styles = 0; }
  return `${sheets}:${styles}`;
}

const knownStyleMarker = new WeakMap(); // host -> { marker: boolean, sheets: string }
const styleRescanHook = new WeakMap(); // host -> () => void

export function bindStyleMarkerRescan(win, fn) {
  const host = integrationHost(win);
  if (!host || typeof host !== "object") return;
  if (typeof fn === "function") styleRescanHook.set(host, fn);
  else styleRescanHook.delete(host);
}

export function clearStyleMarker(win) {
  const host = integrationHost(win);
  if (!host || typeof host !== "object") return;
  knownStyleMarker.delete(host);
  styleRescanHook.delete(host);
}

// Re-reads detection. feature.js calls this on INTEGRATION_EVENTS (ready/unload).
// E3-B + E3-B2: caches only real stylesheet-scan results keyed by stylesheet count; drops the entry when the count
// changes and lets the sliced background check re-run (never a synchronous full scan on an event).
export function refreshIntegrations(win, opts) {
  const host = integrationHost(win);
  let effective = opts;
  if (host && typeof host === "object") {
    const sheets = styleSheetCount(host);
    if (typeof opts?.styleMarker === "boolean") {
      const targetSheets = typeof opts.styleSheets === "string" ? opts.styleSheets : sheets;
      if (opts.styleScanned !== false && targetSheets === sheets) {
        knownStyleMarker.set(host, { marker: opts.styleMarker, sheets });
      } else {
        knownStyleMarker.delete(host);
      }
    } else if (opts?.styles !== false) {
      const cached = knownStyleMarker.get(host);
      if (cached && cached.sheets === sheets) {
        effective = { ...(opts || {}), styleMarker: cached.marker };
      } else {
        if (cached) knownStyleMarker.delete(host);
        const rescan = styleRescanHook.get(host);
        if (rescan) {
          effective = { ...(opts || {}), styles: false };
          try { rescan(); } catch { /* ignore */ }
        }
      }
    }
  }
  syncIntegrationText(win, effective);
  paintIntegrationRows();
}

const SETTING_ROWS = {
  [STATUS_IDS.betterTasks]: () => statusSettingRow(STATUS_IDS.betterTasks, "Better Tasks", "Due dates, projects, and repeating task completion."),
  [STATUS_IDS.taskStatusTags]: () => statusSettingRow(STATUS_IDS.taskStatusTags, "Task Status Tags", "Custom task status pills on board cards."),
  [STATUS_IDS.roamPlexus]: () => statusSettingRow(STATUS_IDS.roamPlexus, "Roam Plexus", "Shared drawings and regions with Roam Plexus."),
  [STATUS_IDS.compass]: () => statusSettingRow(STATUS_IDS.compass, "Compass", "Graph links and context shared with Compass."),
  [STATUS_IDS.highlighter]: () => statusSettingRow(STATUS_IDS.highlighter, "Colour highlighter", "Text highlight colour tags on cards."),
  [SETTING_IDS.enabled]: () => switchRow(SETTING_IDS.enabled, "Enabled", "Turn the diagram overlay on or off."),
  [SETTING_IDS.autoEnhance]: () => switchRow(SETTING_IDS.autoEnhance, "Every diagram is a Plexus board", "On (the default): every {{[[diagram]]}} opens as a Plexus board. Nothing is saved until you change the board; a diagram with Roam shapes keeps Roam's view with an Open as Plexus board button. Off: only diagrams you enhance (Plexus Diagram: Enhance) or create with New whiteboard open in Plexus."),
  [SETTING_IDS.atlasTab]: () => switchRow(SETTING_IDS.atlasTab, "Plexus Diagrams in the left sidebar", "Show the Plexus Diagrams entry under All Pages. It opens the map of every diagram; the command Plexus Diagram: All diagrams does too."),
  [SETTING_IDS.atlasTopbar]: () => switchRow(SETTING_IDS.atlasTopbar, "Plexus Diagrams button in the top bar", "Show a Plexus Diagrams button at the end of the left-hand group of Roam's top bar. It opens the map of every diagram, like the left sidebar entry; either, both or neither can be on."),
  [SETTING_IDS.fullscreenOnZoom]: () => switchRow(SETTING_IDS.fullscreenOnZoom, "Fullscreen on zoom", "Open a diagram full screen when you zoom into its block. Esc leaves it."),
  [SETTING_IDS.graphLinks]: () => selectRow(SETTING_IDS.graphLinks, "Graph links", "Show lines between cards that share a page reference or an attribute.", ["all", "attributes", "off"]),
  [SETTING_IDS.attrStyles]: () => inputRow(SETTING_IDS.attrStyles, "Attribute styles", "One JSON object. Each attribute name gets a palette color and a line: solid, dashed, or dotted."),
  [SETTING_IDS.wheel]: () => selectRow(SETTING_IDS.wheel, "Mouse wheel", "What the mouse wheel does on the board. Pinch still zooms.", ["pan", "zoom"]),
  [SETTING_IDS.emptyDrag]: () => selectRow(SETTING_IDS.emptyDrag, "Drag on empty canvas", "Pan: dragging empty space moves the board, and Shift-drag draws a selection box. Select: dragging empty space draws the box.", ["pan", "select"]),
  [SETTING_IDS.showMinimap]: () => switchRow(SETTING_IDS.showMinimap, "Show minimap", "Show the small map of the whole board."),
  [SETTING_IDS.showBoardTrail]: () => switchRow(SETTING_IDS.showBoardTrail, "Show board trail", "Show the row of boards you have opened. Off leaves that row hidden. The path inside nested boards stays."),
  [SETTING_IDS.showPalette]: () => switchRow(SETTING_IDS.showPalette, "Show tool palette", "Show the floating tool bar on the board."),
  [SETTING_IDS.motion]: () => selectRow(SETTING_IDS.motion, "Motion", "Full, reduced, or none. A system reduced-motion setting shortens Full.", ["full", "reduced", "none"]),
  [SETTING_IDS.toolbarLayout]: () => selectRow(SETTING_IDS.toolbarLayout, "Toolbar layout", "Split: board bar on top, tools in the dock. Classic: the 2.1 look, tools in the top bar. Dock only: hide the top bar until the pointer is near the top edge.", ["split", "classic", "dock-only"]),
  [SETTING_IDS.dockPosition]: () => selectRow(SETTING_IDS.dockPosition, "Tool dock position", "Where the tool bar sits: Left (default), Bottom, or Top. A board can override this from its More menu.", ["left", "bottom", "top"]),
  [SETTING_IDS.dockStyle]: () => selectRow(SETTING_IDS.dockStyle, "Dock shape", "Pill is a rounded floating dock. Strip is a flat bar.", ["pill", "strip"]),
  [SETTING_IDS.dockLabels]: () => switchRow(SETTING_IDS.dockLabels, "Show tool names under icons", "Label each tool in the dock."),
  [SETTING_IDS.chromeDensity]: () => selectRow(SETTING_IDS.chromeDensity, "Button size", "Comfortable or compact buttons for both bars.", ["comfortable", "compact"]),
  [SETTING_IDS.dockOptions]: () => switchRow(SETTING_IDS.dockOptions, "Show tool options in the dock", "Show the active tool's quick options (colors, look, shape) beside the tool bar."),
  [SETTING_IDS.tooltips]: () => switchRow(SETTING_IDS.tooltips, "Hover tooltips", "Show a name, shortcut and one-line description when you hover or focus a control. Off falls back to the browser's plain tooltip."),
  [SETTING_IDS.tooltipDelay]: () => selectRow(SETTING_IDS.tooltipDelay, "Tooltip delay", "How long to hover before a tooltip shows. Keyboard focus always shows it at once.", TOOLTIP_DELAYS),
  [SETTING_IDS.controlsPosition]: () => selectRow(SETTING_IDS.controlsPosition, "Controls", "Rail is the vertical stack on the right. Bar is the horizontal zoom group.", ["rail", "bar"]),
  [SETTING_IDS.snapGuides]: () => switchRow(SETTING_IDS.snapGuides, "Snap guides", "Line a dragged card up with its neighbours and show the guides."),
  [SETTING_IDS.snapGrid]: () => switchRow(SETTING_IDS.snapGrid, "Snap to grid", "Snap a dragged card to the 24 pixel grid. Hold Alt while dragging to skip snapping."),
  [SETTING_IDS.grid]: () => selectRow(SETTING_IDS.grid, "Default board background: pattern", "Pattern for boards that do not set their own. A board can override it from Background. Canvas: Flat grey replaces it with a plain canvas.", ["dots", "lines", "grid", "plain"]),
  [SETTING_IDS.lookCanvas]: () => selectRow(SETTING_IDS.lookCanvas, "Canvas", "Dots uses the default background pattern and tone. Flat grey is a plain canvas, the Heptabase grey, with no grid. A board's own Background still shows.", ["dots", "flat-grey"]),
  [SETTING_IDS.lookSections]: () => selectRow(SETTING_IDS.lookSections, "Section fill", "None leaves a section as it is today. Pastel washes it with its colour.", ["none", "pastel"]),
  [SETTING_IDS.lookHighlights]: () => selectRow(SETTING_IDS.lookHighlights, "Highlight cards", "Bar keeps the colour strip. Tint fills the card with the highlight colour and hides the strip.", ["bar", "tint"]),
  [SETTING_IDS.theme]: () => selectRow(SETTING_IDS.theme, "Theme", "Follow Roam uses the colours of the open graph. Plexus keeps the slate board.", ["follow-roam", "plexus"]),
  [SETTING_IDS.boardTone]: () => selectRow(SETTING_IDS.boardTone, "Default board background: tone", "Color wash for boards that do not set their own. Canvas: Flat grey replaces it with its grey.", BOARD_TONES),
  [SETTING_IDS.mapZoom]: () => selectRow(SETTING_IDS.mapZoom, "Map view below (zoom)", "Below this zoom, cards show only their title.", MAP_ZOOMS),
  [SETTING_IDS.autoFitSections]: () => switchRow(SETTING_IDS.autoFitSections, "Auto-fit sections", "Grow a section when a card is moved or resized past its edge."),
  [SETTING_IDS.spaceOut]: () => switchRow(SETTING_IDS.spaceOut, "Space out cards", "After a move, push cards apart when they overlap."),
  [SETTING_IDS.showCardBadges]: () => switchRow(SETTING_IDS.showCardBadges, "Show card badges", "Show how many references, tasks, and children a card has."),
  [SETTING_IDS.cardChips]: () => switchRow(SETTING_IDS.cardChips, "Board chips", "Show a board chip under a block that is a card on a board."),
  [SETTING_IDS.whyPrompt]: () => switchRow(SETTING_IDS.whyPrompt, "Ask why on a new connection", "After you draw a connection, open the why field."),
  [SETTING_IDS.resurfaceIntervals]: () => inputRow(SETTING_IDS.resurfaceIntervals, "Resurface intervals", "Days, separated by commas. A daily page lists cards from those many days ago."),
  [SETTING_IDS.betterTasks]: () => switchRow(SETTING_IDS.betterTasks, "Better Tasks integration", "Use Better Tasks for task chips, the light checkbox, and task edits. Off leaves the TODO marker to Roam."),
  [SETTING_IDS.taskTool]: () => switchRow(SETTING_IDS.taskTool, "Task tool", "Show the Task tool (K) in the dock. It makes a Roam TODO block; Better Tasks sets its due date and project."),
  [SETTING_IDS.resurface]: () => switchRow(SETTING_IDS.resurface, "Resurface", "Allow the resurface macro. A daily page can list cards from earlier days, and Plexus Commands can insert the button."),
  [SETTING_IDS.regionsInline]: () => switchRow(SETTING_IDS.regionsInline, "Inline region crops", "Show a region crop beside its button. Off leaves the button and hides the crop."),
  [SETTING_IDS.interop]: () => switchRow(SETTING_IDS.interop, "Roam Plexus and Compass", "Use Roam Plexus and Compass when they are loaded. Off hides Open in Compass and stops thumbnail calls."),
  [SETTING_IDS.taskChips]: () => selectRow(SETTING_IDS.taskChips, "Task chips", "What a task card shows under its title. Full: due date, project, priority, repeat, status. Due only: just the date. None: no chips.", TASK_CHIPS),
  [SETTING_IDS.taskDefaultProject]: () => inputRow(SETTING_IDS.taskDefaultProject, "Default project for new tasks", "A page name. A task made from the board gets it as its Better Tasks project. Empty uses Better Tasks' own default."),
  [DEVICE_SETTING_IDS.oneClickEdit]: () => deviceSwitchRow(DEVICE_SETTING_IDS.oneClickEdit, "Edit with one click", "On this device only. On: one click on a card's text starts editing it, with the caret where you clicked; dragging still moves the card. Off: click a card to select it, click it again (or double-click) to edit.", () => readOneClickEdit(), (on) => writeOneClickEdit(on)),
  [SETTING_IDS.enterInCard]: () => selectRow(SETTING_IDS.enterInCard, "Enter in a card", "Newline adds a line to the card's block, like a native Roam diagram. Child makes a new child block inside the card.", ["newline", "child"]),
  [SETTING_IDS.defaultCardLook]: () => selectRow(SETTING_IDS.defaultCardLook, "Default card look", "New note cards. Block is a plain Roam block. Card keeps a title row.", ["block", "card"]),
  [SETTING_IDS.defaultCardWidth]: () => inputRow(SETTING_IDS.defaultCardWidth, "Default card width", "Width of a new card, in pixels."),
  [SETTING_IDS.defaultCardHeight]: () => inputRow(SETTING_IDS.defaultCardHeight, "Default card height", "Height of a new card, in pixels."),
  [SETTING_IDS.enableShortcuts]: () => switchRow(SETTING_IDS.enableShortcuts, "Enable shortcuts", "Use keyboard shortcuts on the board."),
  [SETTING_IDS.showVersionBadge]: () => switchRow(SETTING_IDS.showVersionBadge, "Show version badge", "Show the version on the board."),
  [SETTING_IDS.disableOnMobile]: () => switchRow(SETTING_IDS.disableOnMobile, "Disable on mobile", "Do not open diagrams on a phone."),
  [SETTING_IDS.collapseOutline]: () => switchRow(SETTING_IDS.collapseOutline, "Collapse the outline", "Fold an enhanced board once, so the outline does not list every card. Opening the bullet is remembered."),
  [SETTING_IDS.speedLog]: () => switchRow(SETTING_IDS.speedLog, "Speed log", "Record open time, click-to-paint, pan frame rate, and long tasks in this tab. Nothing is sent or saved."),
  [SETTING_IDS.pdfCover]: () => selectRow(SETTING_IDS.pdfCover, "PDF card cover", "First page shows page 1. Last page read shows the page that was open when the reader closed.", ["first", "last-read"]),
  [SETTING_IDS.pdfCoverWarm]: () => switchRow(SETTING_IDS.pdfCoverWarm, "Prepare PDF covers in the background", "On. A quiet board prepares a cover for a visible PDF that does not have one: Roam's PDF engine draws page 1 when it is reachable, otherwise a hidden reader does."),
  [SETTING_IDS.highlightOpen]: () => selectRow(SETTING_IDS.highlightOpen, "Highlight click opens", "Reader: the PDF pane scrolls to the highlight. Sidebar: Roam opens the highlight block in the right sidebar. Shift-click always opens the sidebar; the chip's arrow lists every choice.", ["reader", "sidebar"]),
  [SETTING_IDS.pdfDark]: () => selectRow(SETTING_IDS.pdfDark, "PDF pages in dark mode", "When the board is dark. Off keeps white pages. Dim darkens the page. Invert flips the page colors. Marks stay readable.", ["off", "dim", "invert"]),
  [SETTING_IDS.pdfReaderDark]: () => selectRow(SETTING_IDS.pdfReaderDark, "PDF dark mode", "Off, Follow Roam, or On. Follow Roam is the default. On inverts the page canvas in Roam's own PDF window so the page matches a dark graph. Pictures drawn on the page invert with the text. Plexus paints them back when it can read their place. Highlights and parsed outlines stay. The reader beside the board is left alone.", ["off", "follow", "on"]),
  [SETTING_IDS.parseHelperUrl]: () => inputRow(SETTING_IDS.parseHelperUrl, "Parse helper address", "Address of the local parse helper. The default is http://127.0.0.1:48765. Plexus calls it only when you parse, or to read words in pictures when Read text in images is on."),
  [SETTING_IDS.parseEngineDefault]: () => selectRow(SETTING_IDS.parseEngineDefault, "Default parse engine", "Auto uses the built-in parser and offers Docling when the helper is ready. Built-in never calls the helper. Docling uses the helper.", ["auto", "builtin", "docling"]),
  [SETTING_IDS.parseFormula]: () => switchRow(SETTING_IDS.parseFormula, "Formula enrichment", "Ask Docling to read formulas as LaTeX. Off leaves a formula as a crop. This is the slow part of a Docling parse."),
  [SETTING_IDS.parseOcr]: () => selectRow(SETTING_IDS.parseOcr, "Parse OCR", "Auto lets the helper decide. On forces OCR. Off skips it. Scanned pages need OCR.", ["auto", "on", "off"]),
  [SETTING_IDS.parsePageReader]: () => selectRow(SETTING_IDS.parsePageReader, "High accuracy page reader", "All (default) reads every scanned page with the page model: better on photographed, handwritten and old printed pages, about ten times slower per scanned page. Doubtful reads only the scanned pages the recogniser is unsure of.", ["doubtful", "all"]),
  [SETTING_IDS.keepLiftedPhotos]: () => switchRow(SETTING_IDS.keepLiftedPhotos, "Keep lifted photos", "On. When a photo of a printed sheet is lifted back, the photo is uploaded to Roam and kept under that sheet's print record, so you can look at the paper again later."),
  [SETTING_IDS.imageColors]: () => switchRow(SETTING_IDS.imageColors, "Index image colours", "On. While the board search panel lists Image or Figure cards, Plexus reads each picture once, in the background, to find its main colours so you can search by colour. Nothing leaves this device."),
  [SETTING_IDS.imageProxyRead]: () => switchRow(SETTING_IDS.imageProxyRead, "Read pictures other sites block", "Off. When a picture's host blocks direct reading, Plexus sends the picture's address to Roam's own proxy so its colours and text can be indexed. Nothing else is sent."),
  [SETTING_IDS.imageText]: () => switchRow(SETTING_IDS.imageText, "Read text in images", DEPOT_BUILD
    ? "Off. On lets the board and library searches find words inside pictures, read by the local parse helper on this computer. The text stays in this device's picture index and never leaves the device. Reads at most a few dozen pictures per session."
    : "Off. On lets the board and library searches find words inside pictures, read by the in-browser reading models when they are already on this device (never downloaded for this), or else by the local parse helper. The text stays in this device's picture index and never leaves the device. Reads at most a few dozen pictures per session."),
  [SETTING_IDS.imageVectors]: () => switchRow(SETTING_IDS.imageVectors, "Search pictures by what they show", "Downloads about 75 MB once (a model from Hugging Face and its runtime from jsDelivr), and 45 MB more the first time you search with words. It runs on this device. Pictures and searches are not sent anywhere."),
  [SETTING_IDS.parseAutoRead]: () => switchRow(SETTING_IDS.parseAutoRead, "Auto-read scanned pages", DEPOT_BUILD
    ? "Read the text of a scanned page as soon as you open it, once the local helper is ready. Off waits until you press Read text."
    : "Read the text of a scanned page as soon as you open it, once the reading models are on this device. Off waits until you press Read text."),
  [SETTING_IDS.keepReads]: () => switchRow(SETTING_IDS.keepReads, "Keep reads in the graph", "After a High accuracy, helper or cloud read, upload the read as one file to the graph and note it on the PDF block, so your other computers load it instead of reading again. The built-in parse is never kept. Off uploads nothing; reads already kept still load."),
  [SETTING_IDS.askFigureImages]: () => switchRow(SETTING_IDS.askFigureImages, "Send figure images to AI", "Uploads the figure's image to your graph as a file the first time you ask about it."),
  [SETTING_IDS.askModel]: () => inputRow(SETTING_IDS.askModel, "Ask AI model", "Auto picks Claude Sonnet 5.5, then Claude Opus 5.5, Claude Sonnet 5, Gemini 3.8 Flash, Gemini 3.1 Pro, then any Claude or Gemini, then your Live AI default. Or type a model name from Live AI Assistant. A model you pick in the Ask AI window is remembered for this graph and wins.", { placeholder: "auto" }),
  [SETTING_IDS.linkAnswers]: () => switchRow(SETTING_IDS.linkAnswers, "Link answers to their sources", "When you add an AI answer as a card and its source (the PDF card, or a part card made from the same part) is on this board, draw a connection labelled source from the answer to it."),
  [SETTING_IDS.parseLinkSafe]: () => switchRow(SETTING_IDS.parseLinkSafe, "Safe links when inserting", "Wrap [[pages]], ((blocks)), {{macros}}, #tags and Name:: so a parsed insert does not create pages. On by default."),
  [SETTING_IDS.parseNumbered]: () => switchRow(SETTING_IDS.parseNumbered, "Numbered lists when inserting", "On writes ordered lists with Roam's 1. syntax. Off keeps the original number as text on a bullet."),
  [SETTING_IDS.parseFootnotes]: () => selectRow(SETTING_IDS.parseFootnotes, "Footnotes", "Inline places each note after the paragraph that cites it. End places every note after the insert.", ["inline", "end"]),
  [SETTING_IDS.parseFootnoteFormat]: () => selectRow(SETTING_IDS.parseFootnoteFormat, "PDF footnotes", "Extension writes each note under the page's #footnotes block and links it with an alias, the format of the Footnotes extension (it works without the extension). Plain keeps (N) in the text with the notes as lines. Off keeps the PDF's own marks.", ["extension", "plain", "off"]),
  [SETTING_IDS.exportBackground]: () => selectRow(SETTING_IDS.exportBackground, "Export background", "What a PNG or SVG export draws under the board. Board background is the board's tone and grid as you see them at 100 % zoom. Transparent draws no canvas, only the cards, sections and arrows.", ["board background", "transparent"]),
  [SETTING_IDS.commaRefs]: () => switchRow(SETTING_IDS.commaRefs, "Commas between refs", "Off (the default): Tags:: [[a]], [[b]] is one text value. On: each ref is its own value in lanes, Kanban, the table, arrows and chips."),
  [SETTING_IDS.remoteProxies]: () => switchRow(SETTING_IDS.remoteProxies, "Attributes reached through another block", "Off (the default): attributes under a block elsewhere that is just a card's [[page]] or ((block)) show only in Info and arrows. On: chips, lanes, Kanban and the table show them too."),
  [SETTING_IDS.shapeCardLook]: () => selectRow(SETTING_IDS.shapeCardLook, "Shape cards", "Framed (the default) shows a library shape as a picture in a card. Unframed shows only the drawing; the frame comes back while it is selected.", SHAPE_CARD_LOOKS),
  // R7 F1.
  [SETTING_IDS.boardLinksInPlace]: () => switchRow(SETTING_IDS.boardLinksInPlace, "Board links open in place", "On (the default): a plain click on a link to a Plexus board (a block alias, a Roam link to the board, a link in a card) opens the board full screen over the page you are on; Back returns to that page where you left it. Off: Roam goes to the board's block as before. Shift-click and Cmd-click always keep Roam's handling."),
};

const SETTING_GROUPS = [
  ["group-cards", "Cards", "How new cards look, and the marks on them.", [
    SETTING_IDS.defaultCardLook, SETTING_IDS.defaultCardWidth, SETTING_IDS.defaultCardHeight, DEVICE_SETTING_IDS.oneClickEdit, SETTING_IDS.enterInCard, SETTING_IDS.showCardBadges, SETTING_IDS.spaceOut,
    SETTING_IDS.pdfCover, SETTING_IDS.pdfCoverWarm, SETTING_IDS.highlightOpen, SETTING_IDS.pdfDark, SETTING_IDS.keepLiftedPhotos,
  ]],
  ["group-pdf-reader", "PDF reader", "Roam's PDF window, in the sidebar and in the main view.", [
    SETTING_IDS.pdfReaderDark,
  ]],
  ["group-integrations", "Integrations", "Sibling extensions, and the switches that turn them on.", [
    STATUS_IDS.betterTasks, SETTING_IDS.betterTasks,
    STATUS_IDS.taskStatusTags,
    SETTING_IDS.taskTool, SETTING_IDS.taskChips, SETTING_IDS.taskDefaultProject,
    STATUS_IDS.roamPlexus, STATUS_IDS.compass, SETTING_IDS.interop,
    STATUS_IDS.highlighter,
    SETTING_IDS.cardChips, SETTING_IDS.resurface, SETTING_IDS.regionsInline,
  ]],
  ["group-sections", "Sections", "How a section grows around its cards.", [
    SETTING_IDS.autoFitSections,
  ]],
  ["group-connections", "Connections", "Lines drawn from page references and attributes.", [
    SETTING_IDS.graphLinks, SETTING_IDS.attrStyles, SETTING_IDS.whyPrompt,
  ]],
  ["group-board", "Board", "The canvas, the controls, and how you move around.", [
    SETTING_IDS.enabled, SETTING_IDS.autoEnhance, SETTING_IDS.fullscreenOnZoom, SETTING_IDS.atlasTab, SETTING_IDS.atlasTopbar, SETTING_IDS.wheel, SETTING_IDS.emptyDrag, SETTING_IDS.showMinimap, SETTING_IDS.showBoardTrail, SETTING_IDS.showPalette,
    SETTING_IDS.toolbarLayout, SETTING_IDS.dockPosition, SETTING_IDS.dockStyle, SETTING_IDS.dockLabels, SETTING_IDS.chromeDensity, SETTING_IDS.dockOptions,
    SETTING_IDS.tooltips, SETTING_IDS.tooltipDelay,
    SETTING_IDS.controlsPosition, SETTING_IDS.snapGuides, SETTING_IDS.snapGrid, SETTING_IDS.grid, SETTING_IDS.boardTone,
    SETTING_IDS.lookCanvas, SETTING_IDS.lookSections, SETTING_IDS.lookHighlights, SETTING_IDS.theme,
    SETTING_IDS.mapZoom, SETTING_IDS.enableShortcuts, SETTING_IDS.showVersionBadge, SETTING_IDS.resurfaceIntervals,
    SETTING_IDS.exportBackground,
    // R7 F1.
    SETTING_IDS.boardLinksInPlace,
  ]],
  ["group-performance", "Performance", "Motion, and when the overlay stays off.", [
    SETTING_IDS.motion, SETTING_IDS.disableOnMobile, SETTING_IDS.collapseOutline, SETTING_IDS.speedLog,
  ]],
  ["group-parse", "PDF parse", "A local helper for harder PDFs, and how parsed text is inserted.", [
    SETTING_IDS.parseHelperUrl, SETTING_IDS.parseEngineDefault, SETTING_IDS.parseFormula,
    SETTING_IDS.parseOcr, SETTING_IDS.parsePageReader, SETTING_IDS.parseAutoRead, SETTING_IDS.keepReads, SETTING_IDS.askFigureImages, SETTING_IDS.askModel, SETTING_IDS.linkAnswers, SETTING_IDS.parseLinkSafe, SETTING_IDS.parseNumbered, SETTING_IDS.parseFootnotes, SETTING_IDS.parseFootnoteFormat,
  ]],
  ["group-images", "Image search", DEPOT_BUILD ? "Search inside pictures by colour and by the words in them." : "Search inside pictures by colour, by the words in them, and by what they show.", [
    SETTING_IDS.imageColors, SETTING_IDS.imageProxyRead, SETTING_IDS.imageText, ...(DEPOT_BUILD ? [] : [SETTING_IDS.imageVectors]),
  ]],
  // R10 Y4: other choices behind the 3.59.0 defaults.
  ["group-advanced", "Advanced", "Other ways to read attributes and show library shapes. The defaults match Roam's attribute model.", ADVANCED_IDS],
];

const ERROR_ROW_ID = "plexus-errors";
let panelRef = null;
let statsRef = null;
let unhookErrors = null;

function errorRow(n) {
  const text = `${n} errors`;
  return {
    id: ERROR_ROW_ID,
    name: text,
    description: "Callback errors since this copy loaded. Nothing is sent.",
    action: { type: "reactComponent", component: () => text },
  };
}

function placeErrorRow() {
  if (!panelRef) return;
  const list = panelRef.settings;
  const idx = list.findIndex((row) => row.id === ERROR_ROW_ID);
  const n = Number(statsRef?.errors) || 0;
  if (n <= 0) {
    if (idx >= 0) list.splice(idx, 1);
    return;
  }
  const row = errorRow(n);
  if (idx >= 0) list[idx] = row;
  else {
    const at = list.findIndex((entry) => entry.id === SETTING_IDS.showVersionBadge);
    list.splice(at >= 0 ? at + 1 : list.length, 0, row);
  }
}

// The installed panel (no stats argument) follows this object. A positive count shows "N errors".
export function bindErrorStats(stats) {
  statsRef = stats && typeof stats === "object" ? stats : null;
  if (!unhookErrors) unhookErrors = onGuardCount(() => placeErrorRow());
  placeErrorRow();
}

export function clearErrorStats() {
  if (unhookErrors) {
    unhookErrors();
    unhookErrors = null;
  }
  statsRef = null;
  placeErrorRow();
}

function performanceGroupRow(id, name, description) {
  const text = () => perfReadoutText(readHostPerf());
  const row = groupRow(id, name, `${description} ${text()}`, text);
  bindPerfReadout(row, description);
  return row;
}

export function createSettingsPanel({ stats } = {}) {
  // PXD-20. No stylesheet read here: the install refreshes the rows with the full detection right after.
  // R6 F1b S6: with paintFirst not even the body-variable read (a forced style pass over the whole page, 65 ms on a
  // cold start before any board painted); the first render or the install's detection fills the rows.
  let paintFirst = true;
  try { paintFirst = parseSpeedFlags(settingsStore?.settings?.get?.(SETTING_IDS.speedFlags)).paintFirst !== false; } catch { paintFirst = true; }
  if (paintFirst) integrationText.clear();
  else syncIntegrationText(undefined, { styles: false });
  const settings = [];
  for (const [id, name, description, members] of SETTING_GROUPS) {
    settings.push(id === "group-performance" ? performanceGroupRow(id, name, description) : groupRow(id, name, description));
    for (const member of members) settings.push(SETTING_ROWS[member]());
  }
  settings.push({
    id: "reset-plexus-settings",
    name: "Reset",
    description: "Put every Plexus setting back to its default. Open boards update right away.",
    action: { type: "button", content: "Reset Plexus settings", onClick: () => resetPlexusSettings() },
  });
  const panel = { tabTitle: "Plexus Diagram", settings };
  if (stats && typeof stats === "object") {
    const n = Number(stats.errors) || 0;
    if (n > 0) {
      const at = settings.findIndex((entry) => entry.id === SETTING_IDS.showVersionBadge);
      settings.splice(at >= 0 ? at + 1 : settings.length, 0, errorRow(n));
    }
    return panel;
  }
  panelRef = panel;
  placeErrorRow();
  return panel;
}
