// Board view: DOM root, layers, render scheduler, culling, LOD (spec 3.2). One rAF loop that
// runs only when dirty; pan/zoom write one transform on .pxd-world plus the grid background.
// Entry used by feature.js: mountBoardView(...) → { root, setFullscreen, fit, dispose, stats, setSettings,
// state, exportSvg, copyOutline }.
//
// 1.2 wiring: three-tier LOD flipped by class during a gesture, board backgrounds (pattern + tone), live
// section auto-fit preview, context menu, clipboard, focus, presentation, card badges, back-to-content.

import { CARD_REFS_MAX } from "../model/card-refs.js";
import { deskTargetOf } from "../model/desk.js";
import { wantsGraphLink } from "../model/mark-ends.js";
import { quoteKey, spanWantsGraphLink } from "../model/span-ends.js";
import { notedSpeedFlags, readOneClickEdit } from "../settings.js";
import { createPartSizer } from "../part-sizer.js";
import { sharedBgBudget } from "../bg-budget.js";
import { frameSliceMs } from "../frame-clock.js";
import { createLibraryPreview } from "../host/library-preview.js";
import { createPlexusLibrary } from "../host/roam-plexus.js";
import { addedToast, belowHeader, clearLanding, dropOutcome, gridLayout, landing, layoutBounds, LIB_GHOST_MAX_PX, stackCount } from "../model/library-drop.js";
import { createHitShield } from "./hit-shield.js";
import { buildEdgeEndpoints } from "./edge-endpoints.js";
import { createGestureUnderlay } from "./gesture-underlay.js";
import { createQuietAnims } from "./quiet-anims.js";
import { sharedTaskProbe } from "../long-tasks.js";
import { createInputProfile } from "../input-profile.js";
import { BOARD_PATTERNS, BOARD_TONES, DEFAULT_BOARD_CARD, DEFAULT_SIZES, LANE_SIZE, PAGE_CARD, PALETTE, STICKY_COLOR, STICKY_SIZE, UNTITLED_BOARD, classifyString, dailyPageTitle, hexColor, isUntitledBoard, parseLoneImage, readPlexus, plainText, setPlainTextCache } from "../model/schema.js";
import { selfShortcut, shortcutString } from "../model/shortcut.js";
import { UPLOAD_ACCEPT, UPLOAD_MAX_FILES, UPLOAD_TEXT_MAX, fileKind, readUploadText, rightOfContent, rowLayout, uploadString } from "../model/upload-plan.js";
import { boardChatDoc, chatCards } from "../model/board-chat.js";
import { unnamedBoardPlaceholder } from "../model/crumbs.js";
import { imageCardSize, isLoneImageString, normalizeStackEntry, pictureSizeOf, readBitmapSize, stackCards } from "../model/image-aspect.js";
import { TABLE_SIZE, keyGate, ownershipOf, tablePointerTarget } from "../model/roam-table.js";
import { DRAWING_DROP_TOAST, drawingRefString, droppedDrawingUids } from "../model/drawing-card.js";
import { annotatePlan } from "../model/annotate.js";
import { canExpandCard, compassExpandTarget, planCompassExpand, writeCompassExpand } from "../model/compass-expand.js";
import { bindingLabel, parseBinding } from "../model/bucket.js";
import { extractHighlights, rewriteBgTag } from "../model/highlighter.js";
import { activeInViewport, boardContents, boardContentsTree } from "../model/contents.js";
import { readCompassRelations } from "../model/compass-relations.js";
import {
  PILE_FRAGMENT_CAP,
  RECENT_DAYS,
  SOURCE_LABELS,
  candidatesFromRows,
  candidatesFromSelection,
  groupByLinks,
  journalDaysOnBoard,
  readDayFragments,
  recentDayUids,
  registerPilesTarget,
} from "../model/piles.js";
import { openPilesOverlay, openPilesPicker } from "./piles-overlay.js";
import { setHitGridEnabled } from "../model/hit-grid.js";
import { boundsOf, buildBoard, connectedUids, containerAt, descendantsOf, displayRects, edgeAnchor, edgeAnchorLookup, edgesTouching, hitTest, sameColorUids, sectionAllUids, sectionFitClearPlan, sectionFitPlan, sectionNoteUid, sidebarOutlineUids, worldRects } from "../model/board.js";
import { trailBadges, trailPoints } from "../model/trails.js";
import { landmarkDots, landmarkUids, walkStops } from "../model/landmarks.js";
import { boardLink, copyLinkText, hashFromUrl, pageUidFromHash, pxdTarget } from "../model/deeplink.js";
import { createHayIndex, extractItemImageKeys, findOnBoard } from "../model/find.js";
import { readMindPreset, writeMindPreset } from "../model/mindmap.js";
import { mindDropAt, mindNeighbor } from "../model/mind-tree.js";
import { mindKeyAction } from "./mind-view.js";
import { attrLegend, parseAttrStyles, styleAttrLinks } from "../model/attr-styles.js";
import { HIGHLIGHT_COLORS, highlightModel, noteActionPlan } from "../model/highlight.js";
import { cleanPdfTitle, coverModel, embedSplit, isRoamGraphFile, parsedDocTitle, pdfCardForUrl, pdfFileTitle, pdfMacroUrl, readerRule } from "../model/pdf.js";
import { KEPT_PARSE_WAIT_MS, answerSource, gestureSource, matchParsedBlock, notePendingPin, pasteCardPlan, pinOpenFallback, pinOpenPlan, readWithSource, refOpenPlan, sourceOpenPlan, waitKeptParse } from "../model/pdf-pin.js";
import { parseRegion } from "../model/regions.js";
import { isMetaBanner } from "../model/title-cap.js";
import { createSharpStore } from "./sharp-store.js";
import { COVER_MAX_W, WARM_AFTER_MS, coverKey, coverState, densityTicks, sharpPick, warmPlan } from "../model/pdf-cover.js";
import { PDF_MARK, uidFromMark } from "../model/pdf-drag.js";
import { createCoverStore } from "../host/cover-store.js";
import { chipsForPdf } from "../model/pdf-chips.js";
import { expandDateHighlights, highlightRows, placeHighlights } from "../model/highlight-pick.js";
import { extractBlockImages, isDailyTitle, isEncryptedUploadUrl, libraryQuickItem, parsePageRange } from "../model/library.js";
import { highlightLensTag, lensBright, lensCatalog, tagsForCard } from "../model/lens.js";
import { HALO_PULL_LIGHT, company, haloRefs, headerText, readHaloPull } from "../model/halo.js";
import { openHaloPopover } from "./halo-pop.js";
import { timelineQuery } from "../model/timeline.js";
import { createOpenStore, edgeOpens } from "../model/strength.js";
import { applyDust, applyStrength, clearLens } from "./strength-lens.js";
import { openWhyPopover } from "./why-pop.js";
import { inReaderText, leavesBoardPointer } from "./overlay-hit.js";
import { mountContextsDrawer } from "./contexts-drawer.js";
import { mountMemoryLane } from "./lane-bar.js";
import { breadcrumb, snippetOf } from "../model/contexts.js";
import { linkMention, suggestPairs } from "../model/suggest.js";
import { dropNamespace } from "../model/namespace.js";
import { isBareTask, isTaskAttr, isTaskString, setTaskAttrNames, taskMeta, taskState } from "../model/tasks.js";
import { createBt } from "../host/bt.js";
import { createTaskPopover } from "./task-popover.js";
import { floatOwnsKeys, inFloat, markFloat } from "./float-surface.js";
import { createTaskCompleter } from "./task-complete.js";
import { placeNearAnchor } from "./avoid.js";
import { neighborLayout } from "../model/neighbors.js";
import { LINKED_CARD_MODES, clearRight, linkedCardsMessage } from "../model/linked-cards.js";
import { isQueryString, queryResultLayout, queryResultUids } from "../model/query.js";
import {
  alignRects,
  center,
  distributeRects,
  fitDensest,
  fitViewport,
  gridBackground,
  paintDotGrid,
  invZoom,
  screenPx,
  lodFonts,
  lodTier,
  panToShow,
  rectsIntersect,
  screenToWorld,
  viewportFromWorldRect,
  visibleWorldRect,
  worldToScreen,
  zoomAt,
} from "../model/geometry.js";
import { cameraForCard } from "../model/zoom-open.js";
import { itemSig } from "../model/boardsnap.js";
import { captionForView, selectionViewRect } from "../model/view-save.js";
import { PLEXUS_MIME, copyPayload, editorPastePlan, imageMarkdown, inlineAtCaret, parseClipboard, parsePastedText } from "../model/clipboard.js";
import { PICTURE_MAX_SIDE, pictureString } from "../model/picture.js";
import { canvasFileName, exportCanvas as canvasExport } from "../model/json-canvas.js";
import { boardToMarkdown, boardToRefOutline, boardToSvg, dropExternalImages, imageSrc, MD_KIDS_DEPTH, MD_KIDS_LIMIT, parseCssColor, pngFileName, sliceBoard, sliceRegion } from "../model/export.js";
import { CREATE_TOOLS, createInteractions, emptyLabelShouldDeleteEdge, whyLabelField } from "./interactions.js";
import { openPagePicker } from "./board-picker.js";
import { createItemRenderer, dropEmbedPoster, isTextEntryTarget, isVisibleTextEntry, pageBodyWantsWheel, paintEmbedPoster, syncBoardHighlighter } from "./cards.js";
import { createTearOff } from "./tear-off.js";
import { selectionFromDocument } from "./sidebar-drag.js";
import { createReadPane, highlightDropPlan, originBeside, placeDecision, placeManyPlan, readerJumpPlan } from "./read-pane.js";
import { createEpubPane } from "./epub-pane.js";
import { epubCardState, parseEpubSource } from "../model/epub-source.js";
import { createVideoPane } from "./video-pane.js";
import { planTimestampCard } from "../model/video.js";
import { parseVideoSource, parseVideoTimestamp } from "../model/video-macro.js";
import { createPageChips } from "./page-chips.js";
import { SIDEBAR_WAIT_MS, jumpSidebarPdf, pdfTargetsMatch, sidebarPageEl, sidebarPdfContainer, waitForSidebarPdf, watchNodeGone } from "./pin-reveal.js";
import { createCardMotionRelay } from "./card-parse-motion.js";
import { runChartToTable } from "./chart-table.js";
import { askThemeChanged, openAskAI } from "./ask-ai.js";
import { setAskSettings } from "../model/ask-setting.js";
import { BASKET_MESSAGES, basketFor, makePart, pillText } from "../model/ask-basket.js";
import { graphOfWindow } from "../model/ask-models.js";
import { BUILTIN_OPTIONS, readParsedUrls } from "./parse-view.js";
import { createCoverSrcCache } from "./library-covers.js";
import { createPdfWarm } from "./pdf-warm.js";
import { createFirstPageRenderer, createPdfMetaLookup, detectPdfjs, firstPageAllowed } from "./pdf-first-page.js";
import { createThemeFollow, sampleRoam } from "./theme-follow.js";
import { applyPdfReaderDark, pdfReaderDarkOn } from "./pdf-reader-dark.js";
import { PDF_DARK_CLASSES, createPdfFlip, pdfDarkClass } from "./pdf-flip.js";
import { createClippings } from "./clipping-view.js";
import { boundsOfRects, clipCardSize, fracOf, highlightGeometry, highlightShapes, highlightsInClips, padRect, reshapedCardSize, clippingOfString, canSetExtent, pdfBlockForUrl } from "../model/clipping.js";
import { openViewDialog } from "./view-dialog.js";
import { viewMapModel } from "./minimap-svg.js";
import { openRegionDeleteDialog } from "./region-delete-dialog.js";
import { imageRegionRows, regionDeleteCopy, regionRefCount, renameRegionCaption } from "../model/region-menu.js";
import { boardKeyIsOutside } from "./offscreen.js";
import { editorKeyAction, inputBlockRole, isComposingKey } from "./editor-keys.js";
import { createEdgeLayer, labelEditChoice } from "./edges.js";
import { createChrome, LINK_MODES } from "./chrome.js";
import { cameraRectOf, regionCamera, setCameraFromView } from "./region-hover-geom.js";
import { mountRegionMark } from "./region-mark.js";
import { syncEmptyHint } from "./empty-hint.js";
import { applyMotionClasses, motionProfile, resolveMotion } from "./motion.js";
import { mountTable } from "./table-view.js";
import { mountKanban } from "./kanban-view.js";
import { mountGallery } from "./gallery-view.js";
import { openStudyModal } from "./study-modal.js";
import { registerBoardCommands } from "./command-sheet.js";
import { createChuteCtl } from "./chute-view.js";
import { createOutlineDropCtl } from "./outline-drop.js";
import { chuteAtPoint, chuteSendPlan, chuteToast } from "../model/chute.js";
import { pageRefsChanged } from "../model/attr-model.js";
import { laneAvoidRects, laneFields } from "../model/attr-lanes.js";
import { PROP_CHIPS_CAP } from "../model/prop-chips.js";
import { tableRows } from "../model/table.js";
import { PANEL_WIDTH_DEFAULT, PANEL_WIDTH_MAX, nextPanelWidth } from "../model/info.js";
import { isTogglePanelShortcut, maxCoexistPanelWidth, panelShedPlan } from "../model/panel-nav.js";
import { LONG_PRESS_CANCEL_PX, LONG_PRESS_MS, longPressAt } from "../model/touch.js";
import { closeTab, openTab, tabAt } from "../model/tabs.js";
import { createPanel, parseDropPayload } from "./panel.js";
import { endPanelDrag, onPanelDragEnd, panelDrag } from "./panel-drag.js";
import { createDragGhost } from "./drag-ghost.js";
import { CARD_MIME } from "../model/drop.js";
import { parseWebCardSource } from "../model/web-link.js";
import { createWebReader } from "./web-pane.js";
import { createInbox } from "./inbox.js";
import { REASONS as FOLLOW_REASONS, createFollowTray } from "./follow-tray.js";
import { createQueryFilter } from "./query-filter.js";
import { filterBright, filterLabel, filterQueryUid, intersectBright } from "../model/query-filter.js";
import { FOLLOW_MIME, JOURNAL_DEFAULT_DAYS, JOURNAL_MAX_DAYS, followCapText, journalUid, sourceText, textSourceUid } from "../model/follow.js";
import { handleOfficeDrop, handleParseDrop } from "../model/drop.js";
import { officeTargetFromText } from "../model/anydoc-to-parse.js";
import { createAnydocHost } from "../host/anydoc.js";
import { createParseStore, imageKey, readableParse, restorableTitle } from "../host/parse-store.js";
import { createSemantic } from "../host/semantic.js";
import { identHaystack, identMatches, pdfRowName, pdfRowSub } from "../model/pdf-ident.js";
import { createPdfNames } from "./pdf-names.js";
import { notifyPdfNames, setPdfNameResolver } from "../model/pdf-name-for.js";
import { DEPOT_BUILD } from "../host/build-flavor.js";
import { acquireSharedClipEngine, cancelSharedClipEngine, clipModelInfo } from "../host/clip-web.js";
import { TYPING_PAUSE_MS, VECTOR_RETRY_MS, createImageIndex, fetchViaProxy, imageFeedItem, isProxyableUrl } from "../host/image-index.js";
import { acquireSharedImageVectorStore } from "../host/image-vectors.js";
import { createPdfTextIndex } from "../host/pdf-text-index.js";
import { openPdfDocument, unparsedPdfJobs } from "../host/pdf-text-open.js";
import { openPdfForText, pdfJsForText } from "./pdf-js-for-text.js";
import { createHelperClient } from "../host/parse-helper-client.js";
import { boxForQuery, pdfTextActivate } from "../model/pdf-text-search.js";
import {
  NEUTRAL_PROMPTS,
  filterImageItems,
  imageFilterActive,
  imageFilterNeedsMeta,
  meanVector,
  meaningPrompt,
  searchImages,
  searchImagesByMeaning,
  similarImages,
  splitImageQuery,
  withImageKind,
} from "../model/image-search.js";
// IMG-1: picture kind counts for the Add panel.
import { imageKindCounts } from "../model/image-kinds.js";
import { createFigureImages, getFigureImages, setFigureImages, shrinkImage } from "../host/figure-image.js";
import { imageDoc } from "../model/ai-context.js";
import { sha256Hex } from "../model/parse-hash.js";
import { inlinePdfCards, migrationLines, pdfPageBaseTitle, pdfPageName, planPdfMigration, uniquePageTitle } from "../model/pdf-page.js";
import { highlightAsk, highlightPart } from "../model/highlight-ask.js";
import { openPdfPagesDialog } from "./pdf-pages-dialog.js";
import { liftTextSource, loadTextSource, openPdfPrintDialog, openPosterDialog, openTextPrintDialog } from "./print-dialog.js";
import { openLift } from "./lift-dialog.js";
import { createHlRunner, liveAiFor } from "./hl-actions.js";
import { openHlRulesEditor } from "./hl-actions-editor.js";
import { hlColorOf, hlRuledRows } from "../model/hl-rules.js";
import { quickLook } from "../host/lift-photo.js";
import { sheetsOnBoard } from "../model/print-sheet.js";
import { knownSheetIds } from "../model/lift-apply.js";
import { openCalendarDialog } from "./calendar-dialog.js";
import { daysFromTransfer, endDaysDrag } from "../model/library-calendar.js";
import { oldTableCards, planTableCaptions, tableCaptionLines } from "../model/table-captions.js";
import { queryFoldLines, queryNudgeKey, shouldNudgeQueries } from "../model/query-fold.js";
import { dataUrlToBlob } from "./parse-crop.js";
import { sharedDeviceOcr } from "../host/device-ocr.js";
import { createHelperImageOcr } from "../host/helper-image-ocr.js";
import { scheduleTitleLexiconWarm } from "./title-lexicon-warm.js";
import { hasCachedLexicon } from "../model/lexicon-cache.js";
import { createParseActions, freeSpotBeside } from "./parse-actions.js";
import { createPartsIndex } from "../host/parts-index.js";
import { searchParts } from "../model/parts-search.js";
import { createMenu } from "./menu.js";
import { createShortcutSheet } from "./shortcut-sheet.js";
import { createTypeAhead } from "./type-ahead.js";
import { createTooltip } from "./tooltip.js";
import { findShortcut } from "./shortcuts.js";
import { applyStatusPicks, buildMenu } from "./menu-model.js";
import { statusApi, statusPalette } from "../model/status-tags.js";
import { createQuickLook, hasOpenRoamOverlay } from "./quicklook.js";
import { LIKE_MULTI_MAX, LIKE_MULTI_MIN, boardPictures, cardLikeTarget, pictureResolver, selectionLikeTargets } from "../model/board-pictures.js";
import { boardCramped, freeBoardArea, pdfDockLift } from "../model/card-face.js";
import { createPresenter } from "./present.js";
import { createClipboardIO, dragHasImages, filesFromDataTransfer, pdfFilesFromDataTransfer, writeClipboard } from "./clipboard-io.js";
import { applyFullscreenChrome, watchRouteExit } from "./fullscreen.js";
import { embedOwnerUid } from "../discovery.js";
import {
  ATTRIBUTE_TEMPLATE,
  FOCUS_MS,
  backgroundImage,
  highlightHits,
  sectionPair,
  thumbnailBudget,
  timerStep,
  versionPeekRequest,
  zoomThreshold,
} from "../model/section6.js";
import { mountLater, mountPrintSheet } from "./later-views.js";
import { cellElementOf, cellUidOf, isTableCard } from "./table-cells.js";
import { CHANGE_CAP, changedSince, changedToggle, createVisitStore } from "../model/changes.js";
import { commentTargetUid } from "../model/comments.js";
import { LOCKED_TOAST, isBoardLocked, isItemLocked, isOwnLocked } from "../model/lock.js";
import { INK_DEFAULT_WIDTH, INK_SNAPSHOT_MAX_SIDE, INK_SNAPSHOT_PAD, INK_STRING, inkItemHit, inkKey, inkSnapshotString, isInkItem, isInkSnapshotString, normalizeInkItem } from "../model/ink.js";
import { inkDrawingApi } from "../session-ink.js";
import { createInkLayer } from "./ink-layer.js";
import { openCardFocusPopover } from "./card-focus-popover.js";
import { legendTopForToolbar } from "./avoid.js";
import { endpointUnderPointer, focusEnds, imageSourceOf, pickSmallestRegion, regionDropPlan, regionUidFromHover, wireStart } from "../model/endpoints.js";
import { imageRegionFrac, paintedRectOfElement } from "../model/image-region.js";
import { CARD_TEXT, NOT_CARD_TEXT, TAP_EDIT_CLASS } from "./tap-edit.js";
import { isShape, shapeDefaultSize } from "../model/shapes.js";
import { createShapeGallery } from "./shape-gallery.js";
import { createBoardLookup } from "../model/on-board.js";

const SVG_NS = "http://www.w3.org/2000/svg";
// A lift reads when its candidate cards were made (F2-6).
const CREATED_PULL = "[:block/uid :create/time]";
export const SHAPE_TOOL_KEY = "plexus-diagram:shape-tool";
// Add ▸ Shape drops a shape this size (the Shape tool's click size).
const SHAPE_MENU_SIZE = { w: 160, h: 100 };

// The board under the pointer. Focus inside a board wins over this; fullscreen does not.
let pointerBoard = null;

// Neutral text embeddings cached once per engine and model key for meaning-score bias correction.
const neutralVecByEngine = new WeakMap();

// Sidebar window ids look like sidebar-window-sidebar-block-<uid> or sidebar-outline- / mentions.
// F1: the toast for a Write to graph result; a value already there wrote nothing.
export function writeToGraphMessage(r) {
  if (r?.ok) return r.reason === "exists" ? "Already in the graph" : "Written to the graph";
  return `Not written: ${r?.reason || "unknown"}`;
}

export function sidebarMountKind(nativeEl) {
  const win = nativeEl?.closest?.(".rm-sidebar-window");
  if (!win) return "main";
  const id = String(win.id || "");
  if (id.includes("mentions")) return "mentions";
  if (id.includes("outline")) return "outline";
  return "block";
}

// Main keeps the 1.2 key. A sidebar copy adds the window kind. An embed adds the
// embed block uid, so two copies of one board do not share a pan or overwrite the main camera.
export function viewportStorageId(nativeEl, boardUid, readString) {
  const kind = sidebarMountKind(nativeEl);
  if (kind !== "main") return `${boardUid}:${kind}`;
  const owner = embedOwnerUid(nativeEl, readString);
  if (owner) return `${boardUid}:embed:${owner}`;
  return boardUid;
}
const DEFAULT_HEIGHT = 560;

// Chrome refuses canvases past ~16k px a side or ~268M px in all; toBlob then gives null. Stay well inside both.
export const PNG_MAX_SIDE = 16384;
export const PNG_MAX_AREA = 64e6;
export function pngScale(w, h, maxSide = PNG_MAX_SIDE) {
  const width = Math.max(1, w), height = Math.max(1, h);
  return Math.min(2, maxSide / width, maxSide / height, Math.sqrt(PNG_MAX_AREA / (width * height)) * 0.999);
}

function rasterizeSvg(doc, svg, maxSide = PNG_MAX_SIDE) {
  return new Promise((resolve, reject) => {
    const Img = doc.defaultView?.Image || globalThis.Image;
    if (typeof Img !== "function" || typeof URL === "undefined" || typeof Blob === "undefined") { resolve(null); return; }
    const img = new Img();
    let url = "";
    try { url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })); }
    catch { resolve(null); return; }
    img.onload = () => {
      try {
        const canvas = doc.createElement("canvas");
        const w = img.naturalWidth || img.width || 1;
        const h = img.naturalHeight || img.height || 1;
        const scale = pngScale(w, h, maxSide);
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const g = canvas.getContext?.("2d");
        if (!g || typeof canvas.toBlob !== "function") { URL.revokeObjectURL(url); resolve(null); return; }
        g.setTransform(scale, 0, 0, scale, 0, 0);
        g.drawImage(img, 0, 0, w, h);
        canvas.toBlob((blob) => { URL.revokeObjectURL(url); resolve(blob); }, "image/png");
      } catch (err) { try { URL.revokeObjectURL(url); } catch { /* already revoked */ } reject(err); }
    };
    img.onerror = () => { try { URL.revokeObjectURL(url); } catch { /* already revoked */ } resolve(null); };
    img.src = url;
  });
}

// A card made by a gesture is junk only when the block, the model and the open editor are all blank.
// Roam debounces the block string, so the editor text is what the user actually typed.
export function freshCardIsBlank({ blockString, itemString, contentCount = 0, editorText = "" } = {}) {
  if (contentCount > 0) return false;
  // A task block that still holds only its TODO marker is as empty as a blank card.
  return ![blockString, itemString, editorText].some((s) => !isBareTask(s) && String(s ?? "").trim());
}

function editingPlainText(root) {
  const editor = root.querySelector?.(".pxd-item--editing .pxd-item__editor");
  if (!editor) return "";
  const areas = typeof editor.querySelectorAll === "function" ? [...editor.querySelectorAll("textarea")] : [];
  if (areas.length) return areas.map((t) => t.value || "").join("\n");
  return typeof editor.textContent === "string" ? editor.textContent : "";
}

// Roam's textarea is controlled. A DOM write only sticks when the native setter fires input.
function commitTextareaValue(el, value) {
  if (!el) return;
  const view = el.ownerDocument?.defaultView || globalThis;
  const Proto = view.HTMLTextAreaElement;
  const set = Proto && Object.getOwnPropertyDescriptor(Proto.prototype, "value")?.set;
  if (typeof set === "function") {
    try { set.call(el, value); } catch { el.value = value; }
  } else el.value = value;
  try {
    const Ev = view.Event || globalThis.Event;
    if (typeof Ev === "function" && typeof el.dispatchEvent === "function") {
      el.dispatchEvent(new Ev("input", { bubbles: true }));
      el.dispatchEvent(new Ev("change", { bubbles: true }));
    }
  } catch { /* stub event */ }
}
const MIN_HEIGHT = 240;
const RESUME_MS = 120;
const GESTURE_END_MS = 16;
// A settle after a zoom re-places every edge whose arrow size changed (2,114 on the PhD main board, ~0.2 s in one
// task): a render frame places this many and the next frame takes the rest.
const EDGE_SLICE = 250;
const VP_PERSIST_MS = 500;
const SECTION_TITLE_ALLOWANCE = 32; // px: section title pill (20 + padding) plus its 4px lift, fits above the frame
const CULL_MARGIN = 1;
// Shells and edges join the DOM within this fraction of a screen around the view (a big board's virtual shells); the
// body mount keeps CULL_MARGIN. A whole screen on each side attached 755 shells at zoom 0.2 on the PhD main board.
const ATTACH_MARGIN = 0.35;
const BADGE_TTL_MS = 120000;
// R6 S7: the badge reads are for the cards in view, so the idle gate runs them before other held work.
const BADGE_JOB = { view: true };
const BADGE_CHUNK = 12;
const NATIVE_MENU_TARGETS = ".rm-page-ref, .rm-block-ref, [data-link-uid], a[href], img";

// An <img> inside an unedited lone-picture card is routed by the board view (select on click, Quick Look on dblclick)
// instead of opening Roam's lightbox. Pictures inside cards that hold other content keep Roam's behaviour.
function lonePictureImg(node) {
  if (!node || typeof node.closest !== "function") return null;
  const img = node.closest("img");
  if (!img) return null;
  const card = img.closest(".pxd-item--lone-image");
  if (!card || card.classList?.contains?.("pxd-item--editing")) return null;
  return card;
}

// A checkbox toggles and an image opens Roam's viewer. A page or block ref navigates.
// These must not be turned into "enter edit" by the card's own click.
function nativeClickKind(node) {
  if (!node || typeof node.closest !== "function") return null;
  if (node.closest("img")) return lonePictureImg(node) ? null : "image";
  if (node.closest(".pxd-task-check")) return "checkbox";
  const box = node.closest("input, label, .check-container");
  if (box) {
    const tag = String(box.tagName || "").toLowerCase();
    if (tag === "input") {
      if (String(box.getAttribute?.("type") || "").toLowerCase() === "checkbox") return "checkbox";
    } else if (box.classList?.contains("check-container") || box.querySelector?.('input[type="checkbox"]')) {
      return "checkbox";
    }
  }
  if (node.closest("[data-link-uid], .rm-page-ref, .rm-block-ref")) return "ref";
  return null;
}

// E2. A press on a card's own letters, where a click can put the caret. Refs, links, checkboxes, pictures, buttons,
// grips, child rows, the linked references drawer and a rendered query are not text. An empty card's body counts, so
// a click there can start typing. Only on a shell that paintShell marked as tap-editable (TAP_EDIT_CLASS), the same
// class the text cursor keys on.
export function cardTextHit(node, card) {
  if (!node || typeof node.closest !== "function" || !card) return false;
  if (!card.classList?.contains?.(TAP_EDIT_CLASS)) return false;
  if (nativeClickKind(node) || node.closest(NOT_CARD_TEXT)) return false;
  if (node.closest(CARD_TEXT)) return true;
  return Boolean(card.classList?.contains?.("pxd-item--empty")) && Boolean(node.closest(".pxd-item__body"));
}

// renderString draws a checkbox with no block of its own, so the click has to flip the card string.
// A page linked from more than ten blocks asks before data.page.update rewrites every reference.
export function pageRenameNeedsConfirm(refCount) {
  return Number(refCount) > 10;
}

// An arrow end handle sits half under the card it ends on, so the card wins the browser hit-test there.
// A pointer within `radius` px of a handle centre grabs the handle instead.
// This scan reads layout (getBoundingClientRect). Gesture code uses edgeEndNearWorld instead.
export function edgeEndNear(root, x, y, radius = 10) {
  const handles = root?.querySelectorAll?.(".pxd-edge__end");
  if (!handles?.length) return null;
  let best = null;
  let bestD = radius;
  for (const h of handles) {
    const r = h.getBoundingClientRect();
    const d = Math.hypot(r.left + r.width / 2 - x, r.top + r.height / 2 - y);
    if (d <= bestD) { best = h; bestD = d; }
  }
  if (!best) return null;
  const edge = best.closest?.(".pxd-edge");
  return { kind: "edge-end", uid: edge?.dataset?.uid || edge?.getAttribute?.("data-uid"), end: best.dataset?.end || best.getAttribute?.("data-end") };
}

// Handle centres stored in world space when the edge renders. `radius` is screen px.
// `zoom` turns the world distance into screen px, so a pan never has to read layout.
export function edgeEndNearWorld(centers, world, radius = 10, zoom = 1) {
  if (!world || !centers?.length) return null;
  const z = zoom || 1;
  let best = null;
  let bestD = radius;
  for (const h of centers) {
    if (!h || !Number.isFinite(h.x) || !Number.isFinite(h.y)) continue;
    const d = Math.hypot((h.x - world.x) * z, (h.y - world.y) * z);
    if (d <= bestD) { best = h; bestD = d; }
  }
  if (!best) return null;
  return { kind: "edge-end", uid: best.uid, end: best.end };
}

// A cover slice used to repaint 20 cards and recount highlights together (104–122 ms). The duty gap
// is applied after the slice, so the count has to be its own part. Six cards, then the count.
export const COVER_PART = 6;
export function createCoverRepaintJob({ takeUrls, repaint, count, partSize = COVER_PART } = {}) {
  let uids = null;
  let at = 0;
  let counting = false;
  return () => {
    if (counting) {
      counting = false;
      uids = null;
      at = 0;
      try { count?.(); } catch { /* count */ }
      return true;
    }
    if (!uids) {
      uids = [...(takeUrls?.() || [])];
      at = 0;
      if (!uids.length) {
        counting = true;
        return false;
      }
    }
    const part = uids.slice(at, at + partSize);
    at += part.length;
    if (part.length) repaint?.(part);
    if (at < uids.length) return false;
    counting = true;
    return false;
  };
}

export function toggleTodoAt(string, index = 0) {
  if (typeof string !== "string") return null;
  const marks = [...string.matchAll(/\{\{\[\[(?:TODO|DONE)\]\]\}\}/g)];
  const mark = marks[index];
  if (!mark) return null;
  const next = mark[0].includes("TODO") ? "{{[[DONE]]}}" : "{{[[TODO]]}}";
  return string.slice(0, mark.index) + next + string.slice(mark.index + mark[0].length);
}
const BADGE_MAX = 60;
const NOTE_KINDS = ["note", "block", "page"];

// E2-5: every frame and timer callback runs inside a long-task probe span named by its caller (view.longTasks()).
// E3-3: a job scheduled without a label is named after the function that scheduled it ("timer@scheduleUnmounts"), so
// view.longTasks() names every deferred job (QA4: a 3-4 s `timer` task after a detail pan had no name). The call site is
// captured with a short stack (no formatting) and read only for a span that is kept.
const siteLabel = (kind) => {
  const keep = Error.stackTraceLimit;
  let err = null;
  try { Error.stackTraceLimit = 5; err = new Error(); } catch { return kind; } finally { Error.stackTraceLimit = keep; }
  return () => {
    const lines = String(err?.stack || "").split("\n").slice(3);
    for (const line of lines) {
      const name = /at (?:Object\.|async )?([\w$.]+) /.exec(line.trim())?.[1] || "";
      if (name && !/^(later|frame|idle|bgIdle|bgRun|setTimer|setTimeout|Object|Array|Promise)$/.test(name)) return `${kind}@${name}`;
    }
    return kind;
  };
};
export function createTimers({ phase = () => "" } = {}) {
  const active = new Set();
  const probe = sharedTaskProbe();
  const run = (label, fn, arg) => probe.span(label, () => fn(arg), phase());
  const later = (fn, ms, label = siteLabel("timer")) => {
    const id = setTimeout(() => { active.delete(entry); run(label, fn); }, ms);
    const entry = () => { clearTimeout(id); active.delete(entry); };
    active.add(entry);
    return entry;
  };
  const frame = (fn, label = siteLabel("frame")) => {
    const raf = globalThis.requestAnimationFrame;
    let entry;
    if (typeof raf === "function") {
      const id = raf((t) => { active.delete(entry); run(label, fn, t); });
      entry = () => { globalThis.cancelAnimationFrame?.(id); active.delete(entry); };
    } else {
      const id = setTimeout(() => { active.delete(entry); run(label, fn, Date.now()); }, 16);
      entry = () => { clearTimeout(id); active.delete(entry); };
    }
    active.add(entry);
    return entry;
  };
  const idle = (fn, label = siteLabel("idle")) => {
    const ric = globalThis.requestIdleCallback;
    let entry;
    if (typeof ric === "function") {
      const id = ric((d) => { active.delete(entry); run(label, fn, d); });
      entry = () => { globalThis.cancelIdleCallback?.(id); active.delete(entry); };
    } else {
      const id = setTimeout(() => { active.delete(entry); run(label, fn, { timeRemaining: () => 8, didTimeout: true }); }, 0);
      entry = () => { clearTimeout(id); active.delete(entry); };
    }
    active.add(entry);
    return entry;
  };
  // P8 U2: background reads (badge card stats, changed rows) on the shared budget: quiet after input, 30 ms, 25%.
  // Visible card content keeps `idle`.
  // A parked view (page left, crumb park) spends none of the shared budget: pauseBg() takes its background work off
  // the budget and resumeBg() puts it back, where it left off.
  let bgPaused = false;
  const bgArmed = new Map();
  // opts: { direct, view } for the idle gate (bg-budget.js, R6 S7).
  const bgIdle = (fn, label = "view", opts = null) => {
    if (typeof globalThis.requestIdleCallback !== "function" || notedSpeedFlags().bgBudget === false) return idle(fn);
    let entry;
    let cancel = null;
    const arm = () => { cancel = sharedBgBudget().idle((d) => { active.delete(entry); bgArmed.delete(entry); fn(d); }, { label, direct: opts?.direct, view: opts?.view }); };
    entry = () => { cancel?.(); cancel = null; active.delete(entry); bgArmed.delete(entry); };
    bgArmed.set(entry, { arm, off: () => { cancel?.(); cancel = null; } });
    if (!bgPaused) arm();
    active.add(entry);
    return entry;
  };
  // A job in parts on the shared budget (sharedBgBudget().run); the returned function stops it.
  const bgRun = (part, opts) => {
    let entry;
    let stop = null;
    const arm = () => {
      stop = sharedBgBudget().run((d) => {
        let done = true;
        try { done = part(d) === true; } finally { if (done) { active.delete(entry); bgArmed.delete(entry); } }
        return done;
      }, opts);
    };
    entry = () => { const s = stop; stop = null; active.delete(entry); bgArmed.delete(entry); s?.(); };
    bgArmed.set(entry, { arm, off: () => { const s = stop; stop = null; s?.(); } });
    if (!bgPaused) arm();
    active.add(entry);
    return entry;
  };
  const pauseBg = () => {
    if (bgPaused) return;
    bgPaused = true;
    for (const b of bgArmed.values()) b.off();
  };
  const resumeBg = () => {
    if (!bgPaused) return;
    bgPaused = false;
    for (const b of [...bgArmed.values()]) b.arm();
  };
  return { later, frame, idle, bgIdle, bgRun, pauseBg, resumeBg, count: () => active.size, cancelAll: () => { for (const c of [...active]) c(); active.clear(); bgArmed.clear(); } };
}

const ANNOTATE_TOAST = "Drop the image into the drawing";

// Survives the board unmount that follows RoamPlexus.open, so it is not tied to one view. The extension's
// unload calls clearPinnedToast(), which drops the node and its timer.
let pinned = null;

export function clearPinnedToast() {
  const entry = pinned;
  pinned = null;
  if (!entry) return;
  try { entry.cancel?.(); } catch { /* timer already fired */ }
  try { entry.node.remove(); } catch { /* already gone */ }
}

export function pinAnnotateToast(doc, win = globalThis) {
  const body = doc?.body;
  if (!body || typeof doc.createElement !== "function") return;
  clearPinnedToast();
  try { body.querySelector(".pxd-toast--pin")?.remove(); } catch { /* none yet */ }
  const node = doc.createElement("div");
  node.className = "pxd-toast pxd-toast--pin";
  node.setAttribute("role", "status");
  const span = doc.createElement("span");
  span.className = "pxd-toast__text";
  span.textContent = ANNOTATE_TOAST;
  node.append(span);
  body.append(node);
  const id = win.setTimeout?.(() => { if (pinned?.node === node) pinned = null; try { node.remove(); } catch { /* already gone */ } }, 6000);
  pinned = { node, cancel: () => win.clearTimeout?.(id) };
}

export function isDarkHost(root, doc = globalThis.document) {
  const has = (el, name) => Boolean(el?.classList?.contains?.(name));
  let node = root;
  while (node) {
    if (has(node, "bp3-dark") || has(node, "rm-dark-theme") || has(node, "bt-theme-dark")) return true;
    if (has(node, "roam-body") && has(node, "dark")) return true;
    node = node.parentElement;
  }
  const body = doc?.body;
  const html = doc?.documentElement;
  if (has(html, "bp3-dark") || has(body, "bt-theme-dark") || has(body, "bp3-dark") || has(body, "rm-dark-theme")) return true;
  if (has(body, "roam-body") && has(body, "dark")) return true;
  return false;
}

const rgbOf = (value) => {
  const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%)?)?\s*\)$/.exec(String(value ?? "").trim());
  if (!m) return null;
  const a = m[4] == null ? 1 : Number(m[4]) / (m[5] ? 100 : 1);
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a };
};

// True while the hit is inside a PDF reader that has Interact on. The board must not
// preventDefault that pointerdown, or page nav and the native fullscreen control never run.
export function pdfClickShield(target) {
  return Boolean(target?.closest?.(".pxd-pdf-live"));
}

// Native fullscreen owns Escape (the browser leaves it). Interact without fullscreen ends on Escape.
// Anything else keeps the board's own Escape chain.
export function pdfEscapeAction({ live, fullscreen } = {}) {
  if (fullscreen) return "native";
  if (live) return "end-interact";
  return "pass";
}

// Top-level blocks have the page as parent and no string, so the parent string defaults to "".
export const CONTEXTS_QUERY = "[:find ?u ?s ?pt ?t ?ps :in $ ?uid :where [?c :block/uid ?uid] [?b :block/refs ?c] [?b :block/uid ?u] [?b :block/string ?s] [?b :create/time ?t] [?b :block/page ?pg] [?pg :node/title ?pt] [?b :block/parents ?p] [?p :block/children ?b] [(get-else $ ?p :block/string \"\") ?ps]]";

export const PDF_HIGHLIGHTS_LABEL = "Add highlights";

const DATE_BLOCK = /^\[\[([^\[\]]+)\]\]$/;
const BLOCK_REF = /^\(\(([^()\s]+)\)\)$/;

function pageKey(page) {
  return page == null ? "none" : String(page);
}

export function isDateBlockString(string) {
  const match = DATE_BLOCK.exec(String(string ?? "").trim());
  return Boolean(match && isDailyTitle(match[1]));
}

// A date drop is ((uid)). A [[page]] string is not expanded here.
export function dateDropExpansion(dropString, block) {
  const text = String(dropString ?? "").trim();
  if (DATE_BLOCK.test(text)) return null;
  if (!BLOCK_REF.test(text)) return null;
  if (!block || !isDateBlockString(block.string)) return null;
  const uids = expandDateHighlights(block);
  if (!uids) return null;
  return { uids, message: `Add ${uids.length} highlights under this date?` };
}

// E6: the ghost's kind icon for an Add panel row (Blueprint icon names).
// R7 L1-a: set once the panel has been opened on this device; until then the Library button carries a dot.
export const LIBRARY_SEEN_KEY = "plexus-diagram:library-seen";

const PANEL_GHOST_ICONS = { block: "paragraph", page: "document", image: "media", pdf: "manual", board: "graph", journal: "calendar" };

export function planDroppedCards(list, { blockOf, confirm, card, page, at, blockString, grab = null } = {}) {
  const rows = Array.isArray(list) ? list : [];
  const w = Number(card?.w) || 0;
  const h = Number(card?.h) || 0;
  const pw = Number(page?.w) || w;
  const ph = Number(page?.h) || h;
  const x = Number(at?.x) || 0;
  const y = Number(at?.y) || 0;
  const isPage = (string) => DATE_BLOCK.test(String(string).trim());
  let dropY = y - h / 2;
  const placed = [];
  for (const entry of rows) {
    const raw = String(entry?.string ?? "");
    if (!isPage(raw)) {
      let block = null;
      try { block = typeof blockOf === "function" ? blockOf(raw) : null; } catch { block = null; }
      const expansion = dateDropExpansion(raw, block);
      if (expansion) {
        let ok = false;
        try { ok = typeof confirm === "function" && confirm(expansion.message) === true; } catch { ok = false; }
        if (!ok) return null;
        for (const uid of expansion.uids) {
          placed.push({ string: `((${uid}))`, x: x - w / 2, y: dropY });
          dropY += h + 24;
        }
        continue;
      }
    }
    if (isPage(raw)) {
      placed.push({ string: raw, x: x - pw / 2, y: dropY, w: pw, h: ph });
      dropY += ph + 24;
    } else {
      const pic = pictureSizeOf(entry);
      const sized = pic && isLoneImageString(raw, blockString) ? imageCardSize(pic.w, pic.h, w) : null;
      if (sized != null) {
        placed.push({ string: raw, x: x - w / 2, y: dropY, w: sized.w, h: sized.h });
        dropY += sized.h + 24;
      } else {
        placed.push({ string: raw, x: x - w / 2, y: dropY });
        dropY += h + 24;
      }
    }
  }
  // E6: a row dragged from the Add panel lands under the point it was grabbed at, as its ghost showed: the first
  // card's grab point goes to the drop point and the rest keep their places below it.
  const fx = Number(grab?.fx);
  const fy = Number(grab?.fy);
  if (placed.length && Number.isFinite(fx) && Number.isFinite(fy)) {
    const first = placed[0];
    const fw = Number(first.w) || w;
    const fh = Number(first.h) || h;
    const dx = x - fw * fx - first.x;
    const dy = y - fh * fy - first.y;
    for (const row of placed) { row.x += dx; row.y += dy; }
  }
  return placed;
}

export function lensRowLabel(tag) {
  const name = String(tag ?? "");
  if (!name) return "";
  if (name.startsWith("h/") && highlightLensTag(name.slice(2)) === name) return name.slice(2);
  return `#${name}`;
}

export function highlightPickerList(rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const placed = row?.placed === true;
    return {
      ...row,
      placed,
      enabled: !placed,
      disabled: placed,
      checked: placed || row?.selected === true,
    };
  });
}

export function highlightPickerRows(rows, { color, page } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const colorOn = typeof color === "string" && color !== "";
  const pageOn = typeof page === "string" && page !== "";
  return list.filter((row) => {
    if (!row) return false;
    if (colorOn && row.color !== color) return false;
    if (pageOn && pageKey(row.page) !== page) return false;
    return true;
  });
}

// Select all on the current colour and page. Placed rows stay out of the place set.
export function selectHighlightPage(rows, { color, page } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const colorOn = typeof color === "string" && color !== "";
  const pageOn = typeof page === "string" && page !== "";
  return list.map((row) => {
    if (!row || row.placed === true) return { ...row, selected: false };
    if (colorOn && row.color !== color) return row;
    if (pageOn && pageKey(row.page) !== page) return row;
    return { ...row, selected: true };
  });
}

const HL_GLYPH = "M5.5 9.5L10.5 2.5l3 2.2-5 7zM5.5 9.5l-.9 2.7 3.9-.5M2 14.5h7";

// The header icon: a highlighter glyph, the highlight count when there is one, and the "Add highlights" tooltip.
export function pdfHighlightButton(doc, onClick, count = 0) {
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.className = "pxd-pdf-highlights pxd-chrome";
  btn.setAttribute("aria-label", PDF_HIGHLIGHTS_LABEL);
  btn.setAttribute("aria-expanded", "false");
  btn.setAttribute("data-tip", "pdf.highlights");
  if (typeof doc.createElementNS === "function") {
    const svg = doc.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "pxd-pdf-highlights__glyph");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("aria-hidden", "true");
    const path = doc.createElementNS(SVG_NS, "path");
    path.setAttribute("d", HL_GLYPH);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.4");
    path.setAttribute("stroke-linejoin", "round");
    svg.append(path);
    btn.append(svg);
  }
  const num = doc.createElement("span");
  num.className = "pxd-pdf-highlights__count";
  btn.append(num);
  setHighlightCount(btn, count);
  const stop = (event) => {
    event.preventDefault?.();
    event.stopPropagation?.();
  };
  btn.addEventListener("pointerdown", stop);
  btn.addEventListener("mousedown", stop);
  btn.addEventListener("dblclick", stop);
  btn.addEventListener("click", (event) => {
    stop(event);
    onClick?.(event);
  });
  return btn;
}

// The count shows only above zero. Returns the text it painted.
export function setHighlightCount(btn, count) {
  const n = Number(count);
  const text = Number.isFinite(n) && n > 0 ? String(Math.floor(n)) : "";
  const num = btn?.querySelector?.(".pxd-pdf-highlights__count");
  if (num && num.textContent !== text) num.textContent = text;
  if (num) {
    if (text) num.removeAttribute?.("hidden");
    else num.setAttribute?.("hidden", "");
  }
  btn?.setAttribute?.("data-count", text || "0");
  return text;
}

export function openHighlightDialog(doc, { rows, origin, avoid, onPlace, onClose } = {}) {
  let rowsState = (Array.isArray(rows) ? rows : []).map((row) => ({ ...row, selected: false }));
  const at = origin && typeof origin === "object" ? origin : { x: 0, y: 0 };
  const root = doc.createElement("div");
  root.className = "pxd-highlight-dialog pxd-popover pxd-chrome";
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", "Add highlights");
  const stop = (event) => {
    event.preventDefault?.();
    event.stopPropagation?.();
  };
  root.addEventListener("pointerdown", (event) => event.stopPropagation?.());
  root.addEventListener("mousedown", (event) => event.stopPropagation?.());

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    root.remove();
    onClose?.();
  };
  root.close = close;

  const title = doc.createElement("div");
  title.className = "pxd-popover__title";
  title.textContent = "Add highlights";
  root.append(title);

  const filters = doc.createElement("div");
  filters.className = "pxd-hl-filters";
  const colorSel = doc.createElement("select");
  colorSel.className = "pxd-hl-color";
  colorSel.setAttribute("aria-label", "Colour");
  const pageSel = doc.createElement("select");
  pageSel.className = "pxd-hl-page";
  pageSel.setAttribute("aria-label", "Page");
  const colors = [];
  const pages = [];
  for (const row of rowsState) {
    if (row.color && !colors.includes(row.color)) colors.push(row.color);
    const key = pageKey(row.page);
    if (!pages.some((entry) => entry[0] === key)) pages.push([key, row.page == null ? "No page" : `Page ${row.page}`]);
  }
  const colorOrder = new Map(HIGHLIGHT_COLORS.map((name, index) => [name, index]));
  colors.sort((a, b) => (colorOrder.get(a) ?? 99) - (colorOrder.get(b) ?? 99));
  pages.sort((a, b) => {
    if (a[0] === "none") return 1;
    if (b[0] === "none") return -1;
    return Number(a[0]) - Number(b[0]);
  });
  const addOption = (select, value, label) => {
    const opt = doc.createElement("option");
    opt.value = value;
    opt.setAttribute("value", value);
    opt.textContent = label;
    select.append(opt);
  };
  addOption(colorSel, "", "All colours");
  for (const name of colors) addOption(colorSel, name, name);
  addOption(pageSel, "", "All pages");
  for (const [value, label] of pages) addOption(pageSel, value, label);
  const allBtn = doc.createElement("button");
  allBtn.type = "button";
  allBtn.className = "pxd-btn pxd-hl-all";
  allBtn.textContent = "Select all on page";
  allBtn.setAttribute("aria-label", "Select all on page");
  filters.append(colorSel, pageSel, allBtn);
  root.append(filters);

  const list = doc.createElement("div");
  list.className = "pxd-hl-list";
  root.append(list);

  const actions = doc.createElement("div");
  actions.className = "pxd-hl-actions";
  const gridBtn = doc.createElement("button");
  gridBtn.type = "button";
  gridBtn.className = "pxd-btn pxd-hl-grid";
  gridBtn.textContent = "Place as grid";
  gridBtn.setAttribute("aria-label", "Place as grid");
  const columnBtn = doc.createElement("button");
  columnBtn.type = "button";
  columnBtn.className = "pxd-btn pxd-hl-column";
  columnBtn.textContent = "Place as column";
  columnBtn.setAttribute("aria-label", "Place as column");
  actions.append(gridBtn, columnBtn);
  root.append(actions);

  const groupLabel = (row) => {
    const raw = typeof row?.group === "string" ? row.group.trim() : "";
    const text = raw.replace(/^\[\[([^\[\]]+)\]\]$/, "$1").trim();
    return text || "Other";
  };
  const imageUrlInRow = (row) => {
    if (typeof row?.imageUrl === "string" && /^(?:https?:\/\/|data:image\/)/i.test(row.imageUrl)) return row.imageUrl;
    const raw = typeof row?.string === "string" ? row.string : (typeof row?.snippet === "string" ? row.snippet : "");
    const m = /!\[[^\]]*\]\((https?:\/\/[^\s)]+|data:image\/[^\s)]+)\)/i.exec(raw);
    return m ? m[1] : "";
  };
  const paint = () => {
    list.replaceChildren();
    const shown = highlightPickerRows(highlightPickerList(rowsState), { color: colorSel.value, page: pageSel.value });
    let lastGroup = null;
    for (const row of shown) {
      const label = groupLabel(row);
      if (label !== lastGroup) {
        lastGroup = label;
        const head = doc.createElement("div");
        head.className = "pxd-hl-group";
        head.textContent = label;
        list.append(head);
      }
      const line = doc.createElement("label");
      line.className = "pxd-hl-row";
      line.setAttribute("data-uid", row.uid || "");
      line.setAttribute("data-enabled", row.enabled ? "true" : "false");
      const box = doc.createElement("input");
      box.className = "pxd-hl-check";
      box.type = "checkbox";
      box.checked = row.checked === true;
      box.disabled = row.disabled === true;
      if (row.disabled) box.setAttribute("disabled", "");
      box.setAttribute("data-uid", row.uid || "");
      box.addEventListener("change", () => {
        if (row.placed) return;
        const live = rowsState.find((item) => item.uid === row.uid);
        if (live && live.placed !== true) live.selected = box.checked === true;
      });
      const bar = doc.createElement("span");
      bar.className = "pxd-hl-bar";
      bar.setAttribute("data-color", row.color || "gray");
      const imgUrl = imageUrlInRow(row);
      const isArea = row.image === true || Boolean(imgUrl) || /^!\[/.test(String(row.snippet || ""));
      let thumb = null;
      if (imgUrl) {
        thumb = doc.createElement("img");
        thumb.className = "pxd-hl-row__thumb";
        thumb.setAttribute("src", imgUrl);
        thumb.setAttribute("alt", "Area highlight");
      }
      const text = doc.createElement("span");
      text.className = "pxd-hl-row__text";
      const cleanSnippet = String(row.snippet || "").replace(/!\[[^\]]*\]\([^)]*\)/g, "").trim();
      text.textContent = cleanSnippet || (isArea ? "Area highlight" : (row.uid || ""));
      const page = doc.createElement("span");
      page.className = "pxd-hl-rowpage";
      page.textContent = row.page == null ? "" : `p. ${row.page}`;
      if (thumb) line.append(box, bar, thumb, text, page);
      else line.append(box, bar, text, page);
      if (typeof row.note === "string" && row.note.trim()) {
        const mark = doc.createElement("span");
        mark.className = "pxd-hl-note";
        mark.setAttribute("aria-label", "Note");
        mark.textContent = "Note";
        line.append(mark);
      }
      list.append(line);
    }
  };
  const place = (mode) => {
    const obstacles = typeof avoid === "function" ? avoid() : avoid;
    const result = placeHighlights(rowsState, { mode, origin: at, avoid: obstacles });
    if (!result.items.length) return;
    onPlace?.(result.items, { omitted: result.omitted || 0 });
    close();
  };
  colorSel.addEventListener("change", paint);
  pageSel.addEventListener("change", paint);
  allBtn.addEventListener("click", (event) => {
    stop(event);
    rowsState = selectHighlightPage(rowsState, { color: colorSel.value, page: pageSel.value });
    paint();
  });
  gridBtn.addEventListener("click", (event) => { stop(event); place("grid"); });
  columnBtn.addEventListener("click", (event) => { stop(event); place("column"); });
  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      stop(event);
      close();
      return;
    }
    event.stopPropagation?.();
  });
  paint();
  return root;
}

// True only when the host is measurably light: no dark marker, and the first opaque background up the chain
// (Roam paints only <body>; the app wrappers are transparent) has high luminance. The OS color-scheme hint must not
// darken a board that sits on a light host, so a confirmed-light host opts out of the prefers-color-scheme rules.
// Luminance (0-1) of the first opaque background at or above root, or null. Roam paints only <body>.
function hostLuma(root, win) {
  if (typeof win?.getComputedStyle !== "function") return null;
  for (let node = root; node; node = node.parentElement) {
    let color;
    try { color = rgbOf(win.getComputedStyle(node)?.backgroundColor); } catch { return null; }
    if (!color || color.a < 0.5) continue;
    return (0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b) / 255;
  }
  return null;
}

export function isLightHost(root, doc = globalThis.document, win = globalThis.window) {
  if (isDarkHost(root, doc)) return false;
  const luma = hostLuma(root, win);
  return luma != null && luma > 0.6;
}

// A dark theme with none of Roam's dark markers (a custom CSS theme) still gets the dark board (same 0.4 cut as
// theme-follow's hostDark).
export function isDarkLookingHost(root, doc = globalThis.document, win = globalThis.window) {
  if (isDarkHost(root, doc)) return true;
  const luma = hostLuma(root, win);
  return luma != null && luma < 0.4;
}

function graphName(win = globalThis.window) {
  const m = /#\/app\/([^/]+)/.exec(String(win?.location?.hash || ""));
  return m ? decodeURIComponent(m[1]) : "graph";
}

function createLocalViewportStore({ storage, graph, timers }) {
  const key = (uid) => `plexus-diagram:vp:${graph}:${uid}`;
  const pending = new Map();
  return {
    get(uid) {
      try {
        const raw = storage?.getItem?.(key(uid));
        if (!raw) return null;
        const v = JSON.parse(raw);
        return Number.isFinite(v?.x) && Number.isFinite(v?.y) && Number.isFinite(v?.zoom) ? v : null;
      } catch { return null; }
    },
    set(uid, vp) {
      if (!storage?.setItem) return;
      const write = () => { pending.delete(uid); try { storage.setItem(key(uid), JSON.stringify({ x: vp.x, y: vp.y, zoom: vp.zoom })); } catch { /* quota */ } };
      if (pending.has(uid)) { pending.get(uid).vp = vp; return; }
      const entry = { vp, cancel: timers.later(() => write(), VP_PERSIST_MS) };
      pending.set(uid, entry);
    },
    flush() { for (const [uid, e] of pending) { e.cancel(); try { storage?.setItem?.(key(uid), JSON.stringify(e.vp)); } catch { /* quota */ } } pending.clear(); },
  };
}

// The Roam host has no toast, so the reader's "Copied" / "Could not copy" / "Pinned p. N" went nowhere.
// Methods still resolve on the host through the prototype.
export function readPaneHost(host, toast) {
  if (!host || typeof host.toast === "function") return host;
  const wrapped = Object.create(host);
  wrapped.toast = (message) => toast(message);
  return wrapped;
}

function buildBoardView(onFail, {
  host,
  session,
  mountEl,
  nativeEl = null,
  settings,
  onRequestFullscreen,
  // Atlas (section 5): the toolbar's All diagrams button, and the key stand-down while the Atlas is open.
  onAllDiagrams = null,
  isAtlasOpen = null,
  onSwitchBoard = null,
  onCloseSwitchBoard = null,
  fullscreen = false,
  version = "",
  crumbs = null,
  hostPage = null,
  onHostPage = null,
  previewBoard = null,
  shortcutFace = null,
  askAI = null,
  onOpenBoard = null,
  onBoardLink = null, // R7 F1: (uid, linkEl) -> true when a link in a card to a board opened it on the surface
  // Levels section 10: opening a board on its own route (Boards panel, a card's own page). The feature opens it
  // full screen; without it the host opens the block.
  onOpenDiagram = null,
  onCrumb = null,
  onRenamedBoard = null,
  onHistoryBack = null,
  onHistoryForward = null,
  // R6 N1-a: the header's Back button. `backInfo()` → { label } | null (hidden); `onBack()` goes there.
  onBack = null,
  backInfo = null,
  // R6 F1b S2: true while the board is on the surface; its full screen does not follow the route.
  holdFullscreen = null,
  keysElsewhere = null, // R6 F1b S2: true while this board is parked under the surface (another board has the keys)
  initialViewport = null,
  routeUid = session.uid,
  autofocus = false,
  onSetDefaults = null,
  // R7 C1: opens the Plexus Diagram command sheet (the board menu's Commands… row).
  onOpenCommands = null,
  perfLog = null,
  lifecycle = null,
  onSelectTab = null,
  tabStore = null,
  boardsOf = null,
  snapshot = null,
  tableThumb = null,
  onTableShown = null,
  onFirstPaint = null,
  onSettled = null,
  sidebarDrag = null,
  speedLedger = null, // W7 Q1-2: the gesture ledger (src/speed-ledger.js); fed only with the speed flag slowLog on
  createImageBitmap: createBitmap = null,
  // R6 M1-a: the Add menu's Shape gallery. Pass null to list the shapes as rows.
  shapeGallery = (o) => createShapeGallery({ doc: globalThis.document, ...o }),
} = {}) {
  const doc = globalThis.document;
  const win = globalThis.window;
  // The settings object can be swapped (setSettings); chrome and the controller read through a stable proxy.
  let settingsRef = settings;
  const readSetting = (k) => (typeof settingsRef?.get === "function" ? settingsRef.get(k) : settingsRef?.[k]);
  const settingsProxy = { get: readSetting };
  // PXD-29. Off is 3.40.0: a query refetches on a timer, every click settles, titles are measured on every paint.
  const stepOn = () => { try { return notedSpeedFlags().stepSettle !== false; } catch { return true; } };
  try { setPlainTextCache(stepOn); } catch { /* titles */ }
  // One bridge for the life of the board. enabled is read again on every tool lookup, including after setSettings.
  const bt = createBt({
    enabled: () => readSetting("better-tasks") === true,
    win,
  });
  const setting = (k, d) => {
    const v = readSetting(k);
    return v === undefined || v === null ? d : v;
  };
  const flag = (k, d) => {
    const v = setting(k, d);
    return v === false || v === "false" ? false : v === true || v === "true" ? true : Boolean(v);
  };
  let motionMq = null;
  try { motionMq = win?.matchMedia?.("(prefers-reduced-motion: reduce)") || null; } catch { motionMq = null; }
  const prefersReducedMotion = () => Boolean(motionMq?.matches);
  const currentMotion = () => resolveMotion(setting("motion", "full"), prefersReducedMotion());
  // What the board is doing when a long task lands (view.longTasks()). Read late: the state is declared further down.
  // eslint-disable-next-line no-use-before-define
  const taskPhase = () => { try { return boardPhase(); } catch { return ""; } };
  const timers = createTimers({ phase: taskPhase });
  const listeners = [];
  const observers = [];
  const subs = [];
  // Set before any document or window listener runs. A suspended board stays
  // registered and returns immediately, so dispose can still remove the same functions.
  let suspended = false;
  const listen = (el, type, fn, opts) => {
    const wrapped = (event) => {
      if (suspended) return;
      return fn(event);
    };
    el.addEventListener(type, wrapped, opts);
    const off = () => {
      el.removeEventListener(type, wrapped, opts);
      const at = listeners.lastIndexOf(off);
      if (at >= 0) listeners.splice(at, 1);
    };
    listeners.push(off);
    return off;
  };
  // observe() targets, so resume can attach the same observer to the same nodes.
  const observed = new WeakMap();
  const trackObserver = (observer) => {
    if (!observer || observed.has(observer)) return observer;
    const records = [];
    observed.set(observer, records);
    const observe = typeof observer.observe === "function" ? observer.observe.bind(observer) : null;
    const unobserve = typeof observer.unobserve === "function" ? observer.unobserve.bind(observer) : null;
    const disconnect = typeof observer.disconnect === "function" ? observer.disconnect.bind(observer) : null;
    if (observe) {
      observer.observe = (target, options) => {
        const at = records.findIndex((row) => row.target === target);
        const row = { target, options };
        if (at >= 0) records[at] = row;
        else records.push(row);
        return observe(target, options);
      };
    }
    if (unobserve) {
      observer.unobserve = (target) => {
        const at = records.findIndex((row) => row.target === target);
        if (at >= 0) records.splice(at, 1);
        return unobserve(target);
      };
    }
    if (disconnect) {
      observer.disconnect = () => {
        records.length = 0;
        return disconnect();
      };
    }
    return observer;
  };
  const suspendObservers = () => {
    for (const obs of observers) {
      const records = observed.get(obs) || [];
      obs._pxdHeld = records.map((row) => ({ target: row.target, options: row.options }));
      try { obs.disconnect(); } catch { /* already off */ }
    }
  };
  const resumeObservers = () => {
    for (const obs of observers) {
      const held = obs._pxdHeld || [];
      obs._pxdHeld = null;
      for (const row of held) {
        try { obs.observe(row.target, row.options); } catch { /* the node is gone */ }
      }
    }
  };
  const el = (tag, cls, parent) => {
    const node = doc.createElement(tag);
    node.className = cls;
    parent?.append(node);
    return node;
  };
  const svg = (cls, parent) => {
    const node = doc.createElementNS(SVG_NS, "svg");
    node.setAttribute("class", cls);
    if (node.classList && !node.classList.contains(cls)) node.className = cls;
    parent?.append(node);
    return node;
  };

  const boardUid = session.uid;
  const graph = host?.graph || graphName(win);
  const storage = globalThis.localStorage;
  let dateMode = "attribute";
  let strengthOn = false;
  // "Changed since last visit": the stamp is per board per device; the pull runs in idle and only while the toggle is on.
  const visitStore = createVisitStore({ storage, graph });
  const prevVisit = visitStore.get(boardUid);
  if (prevVisit == null) visitStore.set(boardUid, Date.now());
  let changedOn = false;
  let changedRows = [];
  let changedGen = 0;
  const changedModel = () => ({ on: changedOn, hasBaseline: prevVisit != null, since: prevVisit, rows: changedRows });
  const refreshChanged = () => {
    if (disposed) return;
    const gen = ++changedGen;
    if (!changedOn || prevVisit == null) {
      changedRows = [];
      itemsR.setChanged(null);
      panel.refreshChanged?.();
      return;
    }
    timers.bgIdle(() => {
      if (disposed || gen !== changedGen) return;
      const b = board();
      if (!b || typeof host?.editTimes !== "function") return;
      const cards = [];
      for (const item of b.items.values()) {
        if (item.type !== "card") continue;
        cards.push(item);
        if (cards.length >= CHANGE_CAP) break;
      }
      const uids = [];
      for (const card of cards) uids.push(card.uid, commentTargetUid(card) || card.uid);
      let pulled;
      try { pulled = host.editTimes(uids); } catch { pulled = null; }
      if (!(pulled instanceof Map)) return;
      const nodes = new Map();
      for (const card of cards) {
        const parts = [pulled.get(card.uid), pulled.get(commentTargetUid(card) || card.uid)].filter(Boolean);
        if (parts.length) nodes.set(card.uid, parts);
      }
      changedRows = changedSince(nodes, prevVisit, (uid) => plainText(b.items.get(uid)?.title || b.items.get(uid)?.string || "", 80) || "Card");
      itemsR.setChanged(new Set(changedRows.map((row) => row.uid)));
      panel.refreshChanged?.();
    });
  };
  let dustPeriod = "off";
  let strengthScores = null;
  let dustAges = null;
  let strengthGen = 0;
  let strengthStale = false;
  let dustGen = 0;
  let openStore = null;
  let timelineRows = null;
  let timelineCacheUid = "";
  let timelinePending = null;
  let timelinePendingUid = "";
  const trackOpensOn = () => readSetting("track-opens") === true;
  const bumpOpen = (uid) => {
    if (!uid || !openStore) return;
    try { openStore.bump(uid); } catch { /* storage */ }
  };
  const vpStore = host?.viewports || host?.viewportStore || createLocalViewportStore({ storage, graph, timers });
  const tabsStore = tabStore || host?.tabs || null;
  let memoryTabs = [];
  const readTabs = () => {
    if (typeof tabsStore?.get === "function") {
      try {
        const stored = tabsStore.get();
        if (Array.isArray(stored)) return stored;
      } catch { /* the session list still paints */ }
    }
    return memoryTabs;
  };
  const openBoardTab = (entry) => {
    if (typeof tabsStore?.open === "function") {
      const next = tabsStore.open(entry);
      memoryTabs = next?.tabs || [];
      return next;
    }
    const next = openTab(readTabs(), entry);
    memoryTabs = next.tabs;
    try { tabsStore?.set?.(next.tabs); } catch { /* quota */ }
    return next;
  };
  const closeBoardTab = (uid) => {
    if (typeof tabsStore?.close === "function") {
      const next = tabsStore.close(uid);
      memoryTabs = next?.tabs || [];
      return next;
    }
    const next = closeTab(readTabs(), uid);
    memoryTabs = next.tabs;
    try { tabsStore?.set?.(next.tabs); } catch { /* quota */ }
    return next;
  };
  // The inline height belongs to the mount (the route board), not to whichever nested board it is showing.
  const heightKey = `plexus-diagram:h:${graph}:${routeUid}`;

  // ------------------------------------------------------------ DOM
  const root = el("div", "pxd-root", mountEl);
  // Per-interaction root state lives in data-* attributes, never classes: other extensions ship
  // [class*="…"] selectors (zotero-roam), so any class change on the root restyles the whole board subtree.
  // A write with the value already there still re-runs every attribute rule over the board (Chrome does not compare),
  // so a flag that is already in that state is left alone.
  const setRootFlag = (name, on) => {
    const attr = `data-pxd-${name}`;
    if (typeof root.hasAttribute === "function" && root.hasAttribute(attr) === Boolean(on)) return;
    if (on) root.setAttribute(attr, "");
    else root.removeAttribute(attr);
  };
  // E2: the text cursor shows where a click would start an edit (every card's text with "Edit with one click").
  const syncOneClickFlag = () => setRootFlag("one-click", readOneClickEdit());
  syncOneClickFlag();
  // FIX-TYPE-1: keys typed before a new card's textarea is live are kept and replayed into it.
  const typeAhead = createTypeAhead({
    doc,
    later: (fn, ms) => timers.later(fn, ms),
    isTarget: (node) => String(node?.tagName || "").toLowerCase() === "textarea" && Boolean(root.contains?.(node) && node.closest?.(".pxd-item")),
  });
  root.tabIndex = 0;
  root.setAttribute("tabindex", "0");
  root.setAttribute("role", "region");
  root.setAttribute("aria-roledescription", "whiteboard");
  root.setAttribute("aria-label", "Diagram");
  root.dataset.tool = "select";
  root.setAttribute("data-tool", "select");
  root.dataset.board = boardUid;
  const viewport = el("div", "pxd-viewport", root);
  const grid = el("div", "pxd-grid", viewport);
  const world = el("div", "pxd-world", viewport);
  const sectionsLayer = el("div", "pxd-sections", world);
  const edgesSvg = svg("pxd-edges", world);
  const labelsLayer = el("div", "pxd-labels", world);
  const itemsLayer = el("div", "pxd-items", world);
  const overlaySvg = svg("pxd-overlay", world);
  // R11 HEP-10: the Pen's live layer, made the first time the Pen is armed, and the ink cards the eraser has marked.
  let inkLayer = null;
  let inkMarked = [];
  const penState = { color: "", width: INK_DEFAULT_WIDTH, eraser: false };
  // PXD-2: where the zoom variables go (paintZoomVar). Fixed for the mount: a host that changed later would leave the
  // old one's values shadowing or missing.
  const zoomVarScope = (() => { try { return notedSpeedFlags().zoomVarScope !== false; } catch { return true; } })();
  let inboxCtl = null;
  let followCtl = null;
  const emptyHint = el("div", "pxd-empty pxd-chrome", root);
  const resizeGrip = el("div", "pxd-resize-grip pxd-chrome", root);
  resizeGrip.title = "Drag to resize the board";
  // The dark/light class follows the host: decided at mount, then again whenever the host flips (Roam's auto theme
  // follows the OS, and the theme extensions toggle their marker classes on <html>/<body>).
  let repaintItemStyles = () => {};
  let themeKey = null;
  let themeFollow = null;
  // Computed-style sampling stays off the mount task. applyLooks refreshes tokens only after the first applyTheme.
  let themeReady = false;
  try {
    themeFollow = createThemeFollow({
      doc,
      root,
      timers,
      getMode: () => (setting("theme", "follow-roam") === "plexus" ? "plexus" : "follow-roam"),
    });
  } catch { themeFollow = null; }
  // G2. One dark-mode class for PDF pages. The filter itself lives in CSS and only runs while the board is dark.
  const applyPdfDark = () => {
    const want = pdfDarkClass(readSetting("pdf-dark"));
    for (const name of PDF_DARK_CLASSES) root.classList.toggle(name, name === want);
  };
  const applyReaderDark = () => {
    let background = "";
    try { background = sampleRoam(doc).background; } catch { background = ""; }
    applyPdfReaderDark(doc, pdfReaderDarkOn(readSetting("pdf-reader-dark"), doc, background));
  };
  const applyTheme = () => {
    const dark = isDarkLookingHost(mountEl, doc, globalThis.window);
    root.classList.toggle("pxd-root--dark", dark);
    root.classList.toggle("pxd-root--light", !dark && isLightHost(mountEl, doc, globalThis.window));
    applyPdfDark();
    applyReaderDark();
    const hl = syncBoardHighlighter(doc, root);
    try { themeFollow?.apply?.(); } catch { /* theme */ }
    themeReady = true;
    // Cards repaint only when the dark flag or the highlighter flips, not on every html/body class change.
    const key = `${dark}|${hl}`;
    const flipped = themeKey !== null && key !== themeKey;
    themeKey = key;
    // The cover caches --pxd-card. A theme class change that does not flip dark mode still has to redraw it.
    if (!disposed) {
      try { underlay.dropColors?.(); } catch { /* cover */ }
      try { paintOverviewCover(); } catch { /* cover */ }
    }
    if (!flipped || disposed) return;
    try { askThemeChanged(); } catch { /* chat */ }
    repaintItemStyles();
    scheduleContent();
  };
  // applyTheme reads computed style (isLightHost, theme follow). That read stays off the mount task; the first
  // frame applies it. A dark/light class change after mount still comes through the mutation observer.

  // ------------------------------------------------------------ state
  // Main keeps the 1.2 key. A sidebar copy adds the window kind. An embed keeps its own key.
  const readBlock = (id) => {
    try { return host?.blockString?.(id); } catch { return null; }
  };
  const inSidebar = sidebarMountKind(nativeEl) !== "main";
  const vpId = viewportStorageId(nativeEl, boardUid, readBlock);
  const embedCopy = vpId !== boardUid && vpId.startsWith(`${boardUid}:embed:`);
  let vp = vpStore.get(vpId);
  // Start from the main camera, but never write that key from this copy.
  if (!vp && embedCopy) {
    const main = vpStore.get(boardUid);
    if (main && Number.isFinite(main.x) && Number.isFinite(main.y) && Number.isFinite(main.zoom) && main.zoom > 0) {
      vp = { x: main.x, y: main.y, zoom: main.zoom };
    }
  }
  if (
    initialViewport
    && Number.isFinite(initialViewport.x)
    && Number.isFinite(initialViewport.y)
    && Number.isFinite(initialViewport.zoom)
    && initialViewport.zoom > 0
  ) {
    vp = { x: initialViewport.x, y: initialViewport.y, zoom: initialViewport.zoom };
  }
  let size = { width: 0, height: 0 };
  let rootRect = { left: 0, top: 0, width: 0, height: 0 };
  // Screen rects of the visible board chrome (rail, bars, panels) with an approach halo, read at most once per sweep
  // key or second. A sweep over them drops the hit shield so hover and clicks reach the chrome at once.
  let chromeZoneCache = null;
  let disposed = false;
  let inputProfile = null;
  let disposing = false;
  let released = false;
  let gesturing = false;
  let quiet = null; // W7 Q1 (quietAnims): endless animations that cannot be seen are paused (src/view/quiet-anims.js)
  let gestureHeld = false;
  let gestureLive = false;
  let zoomAnimLive = false;
  let ledgerKind = ""; // the ledger gesture this view opened
  let isFullscreen = false;
  let pointerInside = Boolean(mountEl?.matches?.(":hover"));
  let suppressClick = false;
  let swallowMouseUp = false;
  let linkMode = setting("graph-links", "all");
  let suggestMode = "off";
  let suggestWarned = false;
  let suggestSelKey = "";
  const suggestDismissed = new Set();
  let whyPop = null;
  let contextsDrawer = null;
  let memoryLane = null;
  let lanePreview = false;
  let laneMarks = null; // { future, fresh } sets from the last lane frame; re-applied after every card re-sync
  let lanePreviewLayout = null;
  let linksMenu = null;
  let selection = { items: [], edge: null, link: null };
  let liveRects = null; // Map override during move/resize preview
  let grown = new Set(); // section uids whose shells show a live auto-fit preview
  let pushed = new Set(); // E1: shells a growing card pushes out of its way in the typing preview (nothing written)
  let tier = "detail"; // 'detail' | 'map' | 'overview'
  let bgPattern; // effective board pattern / tone; undefined until applyBackground() runs
  let bgTone;
  let bgHex = null;
  let bgImage = null;
  let bgOverride = false;
  let bgFlat = false;
  let timerHud = null;
  let timerState = null;
  let timerTick = null;
  let focusOn = false;
  let focusKey = null;
  let lensTag = null;
  let lensIndex = new Map();
  // PXD-17: the query card filtering the board, and the last result uids it read (null while the first read runs).
  let filterCard = null;
  let filterResults = null;
  let filterPartial = false;
  let filterCtl = null;
  let filterPill = null;
  let highlightDialog = null;
  let highlightDialogAnchor = null;
  let presentSet = null;
  let sendPending = null; // uids waiting for a target board picked in the Boards tab
  let menuCtx = null;
  // WS-D: bullet tear-off, highlight drag-out and the selection pill (view/tear-off.js). Built once ctl exists.
  let tearOff = null;
  let lastMenuRowUid = null;
  let regionMark = null;
  let lastPayload = null; // last copy payload, so a menu paste can restore the plexus items
  let lastPointer = null; // last pointer position in client coords, converted with a fresh measure() at paste time
  let lastPointerTarget = null;
  // WS6: the gesture rules for ports and grips key on data-pxd-gesture, set only on the shells whose handles can show
  // during the gesture: the selected ones and the ones the pointer is over. The root flag named every port and grip.
  const GESTURE_MARK = "data-pxd-gesture";
  const SHELL_SELECTOR = ".pxd-item, .pxd-section";
  const gestureMarked = new Set();
  const markGestureShell = (node) => {
    if (!node || gestureMarked.has(node) || typeof node.setAttribute !== "function") return;
    node.setAttribute(GESTURE_MARK, "");
    gestureMarked.add(node);
  };
  // A mark changes nothing on a selected shell under the pointer (the port rule is :not(:hover)) or on a hovered shell
  // that is selected or a section (the grip rules name unselected cards): those are left unmarked.
  const isShellNode = (n) => Boolean(n?.classList?.contains?.("pxd-item") || n?.classList?.contains?.("pxd-section"));
  const shellAtOrAbove = (n) => (isShellNode(n) ? n : n?.closest?.(SHELL_SELECTOR) || null);
  const hoverChain = (target) => {
    const out = [];
    let node = shellAtOrAbove(target);
    for (let i = 0; node && i < 8; i += 1) {
      out.push(node);
      node = shellAtOrAbove(node.parentElement);
    }
    return out;
  };
  const markGestureShells = () => {
    const hovered = hoverChain(lastPointerTarget);
    for (const node of hovered) {
      if (node.classList?.contains?.("pxd-item") && !node.classList.contains("pxd-item--selected")) markGestureShell(node);
    }
    for (const uid of selection.items) {
      const node = itemsR?.shellOf?.(uid);
      if (node && !hovered.includes(node)) markGestureShell(node);
    }
  };
  const clearGestureShells = () => {
    for (const node of gestureMarked) node.removeAttribute?.(GESTURE_MARK);
    gestureMarked.clear();
  };
  let backVisible = false;
  let badgeTimer = null;
  // key -> { at, stats }. Every write bumps badgeRev, so badgeStatsByUid (read by each snapshot capture) can reuse its
  // map until a count changes (stress board: a 1,570-item walk on every capture, up to 365 ms in a drag pan).
  let badgeRev = 0;
  const badgeCache = new (class BadgeCache extends Map {
    set(key, value) { badgeRev += 1; return super.set(key, value); }
    delete(key) { badgeRev += 1; return super.delete(key); }
    clear() { badgeRev += 1; super.clear(); }
  })();
  const badgePending = new Set(); // keys with a stats query queued or running
  let resumeTimer = null;
  let settleTimer = null;
  let searchMatches = [];
  let searchIndex = -1;
  let searchQuery = "";
  let frameHandle = null;
  let fsDispose = () => {};
  let fsParked = false;
  let routeOff = () => {};
  const dirty = { viewport: false, items: new Set(), edges: new Set(), structural: false, all: true, selection: false, links: false, ctx: false, minimap: false, resync: false };

  const board = () => session.board;

  // A sidebar root has no enhanced ancestor, so the collapsed board mounts here as a canvas.
  // Outline lists each top-level block (and Connections) without writing :block/open.
  // Rows render when they come within about a screen of the outline scroller, and unmount
  // past about three screens, keeping the last height so the scroll position stays put.
  // The Outline/Board choice is per board on this device. Opening does not write it.
  const OUTLINE_NEAR = "100% 0px";
  const OUTLINE_FAR = "300% 0px";
  const sidebarModeKey = `plexus-diagram:sidebar-mode:${graph}:${boardUid}`;
  let outlineMode = false;
  let outlineHost = null;
  let outlineKey = "";
  let outlineBtn = null;
  let boardBtn = null;
  let outlineNear = null;
  let outlineFar = null;
  const outlined = new WeakSet();
  let outlineLiveUid = null;
  const outlineRead = (id) => {
    const item = board()?.items.get(id);
    if (typeof item?.string === "string" && item.string.trim()) return item.string;
    try {
      const text = host?.blockString?.(id);
      return typeof text === "string" ? text : "";
    } catch { return ""; }
  };
  const outlineCover = (source) => {
    try { return host?.pdfCover?.(source) ?? null; } catch { return null; }
  };
  const outlineHeavies = (uid) => {
    const posters = [];
    const seenUid = new Set();
    const seenPoster = new Set();
    const add = (poster, fallback) => {
      if (!poster) return;
      const mount = poster.uid || fallback || "";
      const key = `${mount}\u0001${poster.kind || ""}\u0001${poster.title || ""}\u0001${poster.url || ""}`;
      if (seenPoster.has(key)) return;
      seenPoster.add(key);
      posters.push(mount ? { ...poster, uid: mount } : poster);
    };
    const fromText = (text, id) => {
      const split = embedSplit(text, { read: outlineRead, cover: outlineCover, uid: id });
      for (const poster of split.posters) add(poster, id);
    };
    const walk = (id, depth) => {
      if (!id || depth > 8 || seenUid.has(id)) return;
      seenUid.add(id);
      fromText(outlineRead(id), id);
      const item = board()?.items.get(id);
      for (const member of item?.members || []) walk(member, depth + 1);
      for (const kid of item?.content || []) {
        const kidUid = kid?.[":block/uid"] || kid?.uid || "";
        if (kidUid) walk(kidUid, depth + 1);
        else fromText(kid?.[":block/string"] ?? kid?.string ?? "", id);
      }
    };
    if (uid) walk(uid, 0);
    return posters;
  };
  const readSidebarMode = () => {
    try {
      const v = storage?.getItem?.(sidebarModeKey);
      return v === "outline" || v === "board" ? v : "";
    } catch { return ""; }
  };
  const writeSidebarMode = (mode) => {
    try { storage?.setItem?.(sidebarModeKey, mode); } catch { /* quota or private mode */ }
  };
  const forgetObserver = (obs) => {
    if (!obs) return;
    try { obs.disconnect(); } catch { /* already off */ }
    const i = observers.indexOf(obs);
    if (i >= 0) observers.splice(i, 1);
  };
  // leaveOutline, clearOutline, and dispose all come through here, so a hot reload cannot leave a scroll watcher up.
  const disconnectOutline = () => {
    const near = outlineNear;
    const far = outlineFar;
    outlineNear = null;
    outlineFar = null;
    forgetObserver(near);
    forgetObserver(far);
  };
  const rowHeight = (row) => {
    try {
      const h = row.getBoundingClientRect?.().height;
      if (h > 0) return h;
    } catch { /* stub */ }
    const off = Number(row.offsetHeight) || 0;
    return off > 0 ? off : 0;
  };
  const closeOutlineLive = () => {
    const prev = outlineLiveUid;
    outlineLiveUid = null;
    if (!prev || !outlineHost) return;
    for (const row of [...outlineHost.children]) {
      if (!row.querySelector?.(".pxd-embed-live")) continue;
      const live = row.querySelector(".pxd-rs__live");
      try { if (live) host?.unmount?.(live); } catch { /* stub */ }
      outlined.delete(row);
      try { row.replaceChildren(); } catch { /* stub */ }
      row.style.height = "";
      renderOutlineRow(row);
    }
  };
  const openOutlineEmbed = (uid) => {
    if (!uid) return;
    const rule = readerRule(outlineLiveUid, uid);
    if (rule.close == null && rule.open === (outlineLiveUid || null)) return;
    outlineLiveUid = rule.open || null;
    try { itemsR?.closeEmbed?.(); } catch { /* cards */ }
    if (!outlineHost) return;
    for (const row of [...outlineHost.children]) {
      const heavies = outlineHeavies(row.dataset?.uid);
      const hit = heavies.some((poster) => (poster.uid || row.dataset?.uid) === uid);
      const live = row.querySelector?.(".pxd-embed-live");
      if (!hit && !live) continue;
      const node = live?.querySelector?.(".pxd-rs__live");
      try { if (node) host?.unmount?.(node); } catch { /* stub */ }
      outlined.delete(row);
      try { row.replaceChildren(); } catch { /* stub */ }
      row.style.height = "";
      renderOutlineRow(row);
    }
  };
  const renderOutlineRow = (row) => {
    if (disposed || !row || outlined.has(row)) return;
    if (!outlineHost?.contains?.(row)) return;
    const uid = row.dataset?.uid || "";
    const heavies = uid ? outlineHeavies(uid) : [];
    if (heavies.length) {
      const own = outlineRead(uid);
      const ownSplit = embedSplit(own, { read: outlineRead, cover: outlineCover, uid });
      if (!ownSplit.posters.length && own.trim()) {
        const text = el("div", "pxd-outline-rest", row);
        text.textContent = plainText(own);
      }
      for (const poster of heavies) {
        const mount = poster.uid || uid;
        if (outlineLiveUid && mount === outlineLiveUid) {
          const liveWrap = el("div", "pxd-embed-poster pxd-embed-live", row);
          liveWrap.setAttribute("data-pxd-embed", mount);
          if (poster.kind) liveWrap.setAttribute("data-kind", poster.kind);
          const live = el("div", "pxd-rs__live", liveWrap);
          try { host?.renderBlock?.(live, mount); } catch { /* host */ }
        } else {
          const node = paintEmbedPoster(doc, row, { ...poster, uid: mount }, (id) => openOutlineEmbed(id || mount));
          const onFocus = () => openOutlineEmbed(mount);
          node.addEventListener("focusin", onFocus);
          const offs = node._pxdFocusOffs || (node._pxdFocusOffs = []);
          offs.push(() => node.removeEventListener("focusin", onFocus));
        }
      }
      row.style.height = "";
      outlined.add(row);
      return;
    }
    if (typeof host?.renderBlock !== "function") return;
    try { host.renderBlock(row, uid); } catch { return; }
    row.style.height = "";
    outlined.add(row);
  };
  const releaseOutlineRow = (row) => {
    if (!row || !outlined.has(row)) return;
    if (row.querySelector?.(".pxd-embed-live")) outlineLiveUid = null;
    for (const node of row.querySelectorAll?.(".pxd-embed-poster") || []) {
      const offs = node._pxdFocusOffs;
      if (offs) for (const off of offs.splice(0)) off();
      dropEmbedPoster(node);
    }
    const h = rowHeight(row);
    const live = row.querySelector?.(".pxd-rs__live");
    try { if (live) host?.unmount?.(live); } catch { /* stub */ }
    try { host?.unmount?.(row); } catch { /* stub */ }
    try { row.replaceChildren(); } catch { /* stub */ }
    if (h > 0) row.style.height = `${Math.ceil(h)}px`;
    outlined.delete(row);
  };
  const dropOutlineRow = (row) => {
    try { outlineNear?.unobserve?.(row); } catch { /* stub */ }
    try { outlineFar?.unobserve?.(row); } catch { /* stub */ }
    releaseOutlineRow(row);
  };
  const ensureOutlineObserver = () => {
    const IO = globalThis.IntersectionObserver;
    if (typeof IO !== "function" || !outlineHost) return false;
    if (outlineNear && outlineFar) return true;
    disconnectOutline();
    try {
      outlineNear = trackObserver(new IO((entries) => {
        if (disposed || suspended || !outlineMode) return;
        for (const entry of entries) if (entry.isIntersecting) renderOutlineRow(entry.target);
      }, { root: outlineHost, rootMargin: OUTLINE_NEAR }));
      outlineFar = trackObserver(new IO((entries) => {
        if (disposed || suspended || !outlineMode) return;
        for (const entry of entries) if (!entry.isIntersecting) releaseOutlineRow(entry.target);
      }, { root: outlineHost, rootMargin: OUTLINE_FAR }));
    } catch {
      disconnectOutline();
      return false;
    }
    observers.push(outlineNear, outlineFar);
    return true;
  };
  const watchOutlineRow = (row) => {
    if (!ensureOutlineObserver()) {
      renderOutlineRow(row);
      return;
    }
    try {
      outlineNear.observe(row);
      outlineFar.observe(row);
    } catch {
      renderOutlineRow(row);
    }
  };
  const clearOutline = () => {
    outlineLiveUid = null;
    disconnectOutline();
    if (!outlineHost) return;
    for (const row of [...outlineHost.children]) releaseOutlineRow(row);
    outlineHost.replaceChildren();
  };
  const syncOutline = (force = false) => {
    if (!outlineMode || !outlineHost || disposed) return;
    const uids = sidebarOutlineUids(board());
    const key = uids.join("\n");
    if (!force && key === outlineKey) return;
    outlineKey = key;
    if (force) clearOutline();
    const have = new Map();
    for (const row of [...outlineHost.children]) {
      const uid = row.dataset?.uid;
      if (uid && !have.has(uid)) have.set(uid, row);
    }
    const keep = new Set(uids);
    for (const [uid, row] of have) {
      if (keep.has(uid)) continue;
      dropOutlineRow(row);
      row.remove();
      have.delete(uid);
    }
    let cursor = outlineHost.firstChild;
    for (const uid of uids) {
      let row = have.get(uid);
      if (!row) {
        row = el("div", "pxd-sidebar-outline__row");
        row.dataset.uid = uid;
        row.setAttribute("data-uid", uid);
        if (cursor) outlineHost.insertBefore(row, cursor);
        else outlineHost.append(row);
        watchOutlineRow(row);
      } else if (row !== cursor) {
        outlineHost.insertBefore(row, cursor);
      }
      cursor = row.nextElementSibling;
    }
  };
  let tableMode = false;
  let tableCtl = { open() {}, close() {}, refresh() {}, dispose() {} };
  let kanbanMode = false;
  let kanbanCtl = { open() {}, close() {}, refresh() {}, dispose() {} };
  let galleryMode = false;
  let galleryCtl = { open() {}, close() {}, refresh() {}, isOpen() { return false; }, dispose() {} };
  let studyCtl = null;
  const closeStudy = () => {
    try { studyCtl?.close?.(); } catch { /* gone */ }
    studyCtl = null;
  };
  let offBoardCommands = () => {};
  // R10: the link legend is painted later; Kanban, Table and Gallery hide it (no links are drawn there).
  let legendForMode = () => {};
  let lastOverlayClose = 0;
  const noteOverlayClosed = () => { lastOverlayClose = Date.now(); };
  let laterCtl = { open() { return false; }, close() {}, refresh() {}, isOpen() { return false; }, dispose() {} };
  const leaveOutline = () => {
    outlineMode = false;
    root.classList.remove("pxd-root--outline");
    outlineBtn?.classList.toggle("pxd-mode__btn--on", false);
    boardBtn?.classList.toggle("pxd-mode__btn--on", true);
    outlineKey = "";
    disconnectOutline();
    clearOutline();
  };
  const disarmPenForView = () => {
    if (root.dataset.tool === "pen") {
      void inkLayer?.commitNow?.();
      ctl.setTool("select");
    }
  };
  const setTable = (on) => {
    const next = Boolean(on);
    if (next) disarmPenForView();
    if (next && outlineMode) leaveOutline();
    if (next && kanbanMode) setKanban(false);
    if (next && galleryMode) setGallery(false);
    if (next) laterCtl.close();
    tableMode = next;
    root.classList.toggle("pxd-root--table", tableMode);
    chrome?.toolbar?.setTable?.(tableMode);
    if (tableMode) tableCtl.open();
    else tableCtl.close();
    legendForMode();
  };
  const setKanban = (on) => {
    const next = Boolean(on);
    if (next) disarmPenForView();
    if (next && outlineMode) leaveOutline();
    if (next && tableMode) setTable(false);
    if (next && galleryMode) setGallery(false);
    if (next) laterCtl.close();
    kanbanMode = next;
    root.classList.toggle("pxd-root--kanban", kanbanMode);
    chrome?.toolbar?.setKanban?.(kanbanMode);
    if (kanbanMode) kanbanCtl.open();
    else kanbanCtl.close();
    legendForMode();
  };
  const setGallery = (on, opts = null) => {
    const next = Boolean(on);
    if (next) disarmPenForView();
    if (next && outlineMode) leaveOutline();
    if (next && tableMode) setTable(false);
    if (next && kanbanMode) setKanban(false);
    if (next) laterCtl.close();
    galleryMode = next;
    root.classList.toggle("pxd-root--gallery", galleryMode);
    chrome?.toolbar?.setGallery?.(galleryMode);
    if (galleryMode) galleryCtl.open(opts || {});
    else galleryCtl.close();
    legendForMode();
  };
  const setOutline = (on) => {
    outlineMode = Boolean(on);
    if (outlineMode) disarmPenForView();
    if (outlineMode && tableMode) setTable(false);
    if (outlineMode && kanbanMode) setKanban(false);
    if (outlineMode && galleryMode) setGallery(false);
    root.classList.toggle("pxd-root--outline", outlineMode);
    outlineBtn?.classList.toggle("pxd-mode__btn--on", outlineMode);
    boardBtn?.classList.toggle("pxd-mode__btn--on", !outlineMode);
    if (outlineMode) syncOutline(true);
    else { outlineKey = ""; clearOutline(); }
  };
  if (inSidebar) {
    root.classList.add("pxd-root--sidebar");
    const modeBar = el("div", "pxd-mode pxd-chrome", root);
    modeBar.setAttribute("role", "group");
    modeBar.setAttribute("aria-label", "Sidebar view");
    const modeBtn = (cls, label, on) => {
      const b = doc.createElement("button");
      b.type = "button";
      b.className = `pxd-mode__btn ${cls}`;
      b.textContent = label;
      b.setAttribute("aria-label", label);
      modeBar.append(b);
      listen(b, "click", on);
      return b;
    };
    outlineBtn = modeBtn("pxd-mode__outline", "Outline", () => { writeSidebarMode("outline"); setOutline(true); });
    boardBtn = modeBtn("pxd-mode__board", "Board", () => { writeSidebarMode("board"); setOutline(false); });
    outlineHost = el("div", "pxd-sidebar-outline pxd-chrome", root);
  }

  const rects = () => session.rects || worldRects(board());
  const effectiveRects = () => {
    if (!liveRects) return rects();
    const merged = new Map(rects());
    for (const [k, v] of liveRects) merged.set(k, v);
    return merged;
  };
  // Paint and hit-test. Stored rects stay on `rects()` so a collapse never writes section h.
  let itemsReady = false;
  // WS6: paintRects() runs many times a frame (hit tests, edges, attach). Each call re-checked every stored rect and
  // item against the displayRects memo and walked every item for PDFs (stress board: 179-193 ms self time in a
  // drag-pan, 91 ms in a zoom-btn run). With no live preview the stored rects Map is replaced, never edited, when the
  // board changes, so the result is kept per (board, rects, renderer board, open-reader rev) and only the PDF items
  // of that board are walked. A live preview (move, resize, edit growth) computes every call as before.
  // paintEpoch moves when the card renderer syncs a different board: drawnRect reads the renderer's own board.
  let paintEpoch = 0;
  let paintSyncedBoard = null;
  let paintCache = null;
  const pdfUidsMemo = new WeakMap();
  const pdfUidsOf = (b) => {
    const memo = pdfUidsMemo.get(b);
    if (memo && memo.items === b.items && memo.size === b.items.size) return memo.uids;
    const uids = [];
    for (const item of b.items.values()) if (item?.kind === "pdf") uids.push(item.uid);
    pdfUidsMemo.set(b, { items: b.items, size: b.items.size, uids });
    return uids;
  };
  const openPdfRevNow = () => {
    try { return typeof itemsR?.openPdfRev === "function" ? itemsR.openPdfRev() : 0; } catch { return 0; }
  };
  const computePaintRects = (b, base) => {
    const shown = b ? displayRects(b, base) : base;
    if (!b || !itemsReady) return shown;
    // An open PDF reader is drawn larger than its model rect; arrows attach at the reader's border.
    let out = shown;
    if (typeof itemsR.drawnRect !== "function") return out;
    for (const uid of pdfUidsOf(b)) {
      const item = b.items.get(uid);
      if (item?.kind !== "pdf") continue;
      const own = shown.get(item.uid);
      // From the rect being painted now: the renderer's last rects are the size before a resize commit.
      const drawn = own ? itemsR.drawnRect?.(item.uid, own) : null;
      if (!drawn || !own || (drawn.w === own.w && drawn.h === own.h)) continue;
      if (out === shown) out = new Map(shown);
      out.set(item.uid, drawn);
    }
    return out;
  };
  const paintRects = () => {
    const b = board();
    if (liveRects || !b) return computePaintRects(b, effectiveRects());
    const base = rects();
    const rev = openPdfRevNow();
    const c = paintCache;
    if (c && c.b === b && c.base === base && c.items === b.items && c.size === b.items.size && c.ready === itemsReady && c.epoch === paintEpoch && c.rev === rev) return c.out;
    const out = computePaintRects(b, base);
    paintCache = { b, base, items: b.items, size: b.items.size, ready: itemsReady, epoch: paintEpoch, rev, out };
    return out;
  };

  // Non-overlapping placement beside a reader's source card: starts right of the card and steps clear of existing
  // cards and sections via clearLanding, so repeated or neighbor-adjacent adds never stack on top of another card.
  const clearBeside = (live, { w = DEFAULT_SIZES.card.w, h = DEFAULT_SIZES.card.h } = {}) => {
    const start = live ? originBeside(live) : screenToWorld(vp, { x: size.width / 3, y: size.height / 3 });
    const b = board();
    const r = rects();
    const obstacles = [];
    if (b && r) {
      for (const item of b.items.values()) {
        const box = r.get(item.uid);
        if (!box || !(box.w > 0) || !(box.h > 0)) continue;
        const pad = item.type === "section" ? 32 : 0;
        obstacles.push({ x: box.x, y: box.y - pad, w: box.w, h: box.h + pad });
      }
    }
    const spot = clearLanding({ x: start.x, y: start.y, w, h }, obstacles, { snap: setting("snap-grid", false) === true });
    return { x: spot.x, y: spot.y };
  };

  let readPane = null;
  // HEP-14: the web reader exists only after a web card's Read or Fetch (read piece).
  let webReader = null;
  const ensureWebReader = () => {
    if (webReader || disposed) return webReader;
    webReader = createWebReader({
      doc,
      root,
      host,
      session,
      itemOf: (uid) => board()?.items?.get?.(uid) || null,
      rectOf: (uid) => rects().get(uid) || null,
      placeBeside: (uid, sz) => {
        const card = board()?.items?.get?.(uid);
        const live = card ? (rects().get(card.uid) || { x: card.x, y: card.y, w: card.w, h: card.h }) : null;
        return clearBeside(live, sz);
      },
      toast: (message) => { if (!disposed) chrome.toast.show({ message }); },
      onPrint: (uid) => { openTextPrint(textPrintSpec(board()?.items?.get?.(uid))); },
    });
    return webReader;
  };
  const isWebItem = (item) => Boolean(item?.type === "card" && item.kind === "note" && parseWebCardSource(item.string));
  // HEP-12: the video side pane, built on the first Play.
  let videoPane = null;
  // Cover bytes stay local. The store and the warm mount exist only after a card asks, or a reader settles.
  let coverStore = null;
  let pdfWarm = null;
  let pdfFlip = null;
  let pdfHoverUid = "";
  let coverPaintAt = 0;
  let coverWarmWait = null;
  let readingCard = "";
  // WS10: the items Map whose PDF titles a reading change last read (big boards read them once per Map).
  let readingTitlesFor = null;
  // WS10: past 400 items a PDF-only change (title, reading card, cover) repaints only the PDF cards, in budgeted parts.
  const bigPdfRepaint = () => (board()?.items?.size || 0) > 400 && notedSpeedFlags().bgBudget !== false;
  // repaintPdfTitlesSoon is defined further down; a call before that (none expected) repaints every shell.
  const pdfTitlesSoon = () => {
    try { repaintPdfTitlesSoon(); } catch {
      try { itemsR?.repaintStyles?.(); } catch { /* paint */ }
    }
  };
  const coverFaces = new Map();
  const coverGen = new Map();
  const flashedMarks = [];
  // Below 420 × 280 screen px of board (a stacked reader under a narrow board) the minimap would sit on the cards.
  const syncCramped = () => {
    let box = null;
    let bar = null;
    try { box = viewport.getBoundingClientRect?.(); } catch { box = null; }
    try { bar = root.querySelector?.(".pxd-toolbar")?.getBoundingClientRect?.() || null; } catch { bar = null; }
    const want = boardCramped(freeBoardArea(box, bar));
    if (root.classList.contains("pxd-root--cramped") !== want) root.classList.toggle("pxd-root--cramped", want);
  };
  // SW5-A: the legend sits below the toolbar (two rows when it wraps). Its top is written from the toolbar box measure()
  // already reads (the board's ResizeObserver watches the toolbar), never from a read inside paintLegend: that read
  // came right after the legend's DOM writes and forced a layout on every render (334 ms in a zoom-button burst).
  let lastLegendTop = "";
  const writeLegendTop = (h) => {
    const next = `${legendTopForToolbar(Number(h) > 0 ? Number(h) : 0)}px`;
    if (next === lastLegendTop) return;
    lastLegendTop = next;
    root.style.setProperty("--pxd-legend-top", next);
  };
  const measure = () => {
    const r = root.getBoundingClientRect();
    let box = null;
    let bar = null;
    try { box = viewport.getBoundingClientRect?.(); } catch { box = null; }
    try { bar = root.querySelector?.(".pxd-toolbar")?.getBoundingClientRect?.() || null; } catch { bar = null; }
    if (bar) writeLegendTop(bar.height);
    rootRect = { left: r.left || 0, top: r.top || 0, width: r.width || 0, height: r.height || 0 };
    chromeZoneCache = null;
    size = { width: rootRect.width, height: rootRect.height };
    root.classList.toggle("pxd-root--narrow", size.width > 0 && size.width < 560);
    readPane?.layout?.(size.width);
    reconcileRightPanes("resize");
    const want = boardCramped(freeBoardArea(box, bar));
    if (root.classList.contains("pxd-root--cramped") !== want) root.classList.toggle("pxd-root--cramped", want);
  };

  // ------------------------------------------------------------ layers
  // A throw after the renderer exists must dispose it. Otherwise a retrying reconcile leaks a listener set per tick.
  onFail.push(
    () => { try { pdfFlip?.destroy?.(); pdfFlip = null; } catch { /* flip */ } },
    () => { try { pdfWarm?.cancelAll?.(); libWarm?.cancelAll?.(); } catch { /* warm */ } },
    () => readPane?.dispose?.(),
    () => epubPane?.dispose?.(),
    () => videoPane?.dispose?.(),
    () => itemsR?.dispose?.(),
    () => routeOff(),
    () => fsDispose(),
    () => subs.splice(0).forEach((off) => { try { off?.(); } catch { /* already off */ } }),
    () => listeners.splice(0).forEach((off) => { try { off(); } catch { /* already off */ } }),
    () => observers.splice(0).forEach((o) => { try { o.disconnect(); } catch { /* already off */ } }),
    () => timers.cancelAll(),
    () => root.remove(),
  );
  let itemsR = null;
  // Assigned with the sweep below; entering an edit drops a shield a sweep left up over the field.
  let dropSweepShield = () => {};
  let syncRowPortAtPointer = () => {};
  try { setHitGridEnabled(notedSpeedFlags().hitGrid !== false); } catch { /* flags */ }
  let openPinFromChip = () => false;
  let notePdfMeta = () => "";
  // The first-page identity's title for a PDF url, from the identity cache ("" until it is loaded and known).
  let identTitleOf = () => "";
  const parsedTitles = new Map();
  // Page-1 lines behind a parsed title, for the metadata banner check (url → { pageTitle, lines }).
  const parsedEvidence = new Map();
  let pdfDisplayTitle = (card) => {
    const title = typeof card?.title === "string" ? card.title.trim() : "";
    return title && title !== "PDF" && !title.startsWith("{{") ? title : "PDF";
  };
  // INSTANT-1. Snapshot shells handed to the renderer once each, by uid. A face whose
  // sig no longer matches the live item is dropped; the card stays bare until its body mounts.
  const snapShells = snapshot?.shells instanceof Map ? snapshot.shells : null;
  const snapItems = new Map((snapshot?.snap?.items || []).map((item) => [item.uid, item]));
  const adoptShell = snapShells ? (uid, item) => {
    const node = snapShells.get(uid);
    if (!node) return null;
    snapShells.delete(uid);
    const old = snapItems.get(uid);
    if (old && item && old.sig !== itemSig(item)) {
      for (const child of [...(node.children || [])]) {
        if (child.classList?.contains("pxd-item__body")) child.replaceChildren?.();
      }
      node.classList?.remove("pxd-item--thumb");
    }
    return node;
  } : null;
  let paintOverviewCover = () => {};
  // E2-2: the cover on the underlay holds boxes for in-view cards with no shell in the DOM (refreshGapCover).
  let gapCover = false;
  let refreshGapCover = () => {};
  let shellContentFrame = null;
  const queueShellContent = () => {
    if (shellContentFrame || disposed || suspended) return;
    shellContentFrame = timers.frame(() => {
      shellContentFrame = null;
      if (disposed || suspended || gesturing || wheelLayer || deferReveal() || tier === "overview") return;
      scheduleContent();
    }, "shell-content");
  };
  const pageRefSigs = new Map(); // R11: page title -> refSignature of its last watched pull
  // Poster P2: live clippings. The piece loads when the first pin card paints. Once the board is disposed there are
  // none (null): a lift, print or highlight action still running must not build a new one, whose PDF would leak.
  let clippingsObj = null;
  const clippings = () => (disposed ? null : (clippingsObj ||= createClippings({
    doc,
    host,
    getLib: () => { const found = detectPdfjs(win); return found?.workerReady ? found.lib : null; },
    onOpen: (pinUid, event) => openClipping(pinUid, event),
    onReshape: (info) => reshapeClipping(info),
    onHighlight: (info) => { void highlightFromClipping(info); },
    onMarks: (cardUid) => onClipMarks(cardUid),
  })));
  // Margin notes BE: a clipping repainted its highlights. An arrow end on one of them follows (measured again).
  // The highlights it shows go to the session's derived links (setLinkMarks), once the camera is still.
  const onClipMarks = (cardUid) => {
    if (disposed) return;
    if (blockCards.has(cardUid)) scheduleAnchors();
    queueClipMarks();
  };
  let clipMarksDue = false;
  let clipMarksTimer = null;
  const pushClipMarks = () => {
    clipMarksTimer = null;
    if (disposed || !clippingsObj || typeof session.setLinkMarks !== "function") { clipMarksDue = false; return; }
    if (gesturing) return; // settle() pushes it
    clipMarksDue = false;
    try { session.setLinkMarks(clippingsObj.markIndex()); } catch { /* links follow on the next push */ }
  };
  const queueClipMarks = () => {
    clipMarksDue = true;
    if (!clipMarksTimer) clipMarksTimer = timers.later(pushClipMarks, 120);
  };
  itemsR = createItemRenderer({
    // DC: the count a drop chute's pill shows (none until a chute exists).
    chuteCount: (uid) => chuteCtl?.countOf(uid) || 0,
    clippings: {
      supports: (spec) => clippings()?.supports(spec) ?? false,
      mount: (parent, info) => clippings()?.mount(parent, info) ?? null,
    },
    doc,
    host,
    session,
    itemsLayer,
    sectionsLayer,
    timers,
    adoptShell,
    onOverviewQueue: () => paintOverviewCover({ quiet: true }),
    onShells: (info) => {
      try { edgesR.flushWaiting?.(); } catch { /* the edge layer follows the shells */ }
      // E2-2: boxes stood in for in-view cards still queued; the ones just built drop off the canvas.
      if (gapCover) refreshGapCover();
      // SW6: when shellQueue builds and attaches visible shells on a virtual big board (e.g. after a pan/jump via
      // promoteQueue -> pumpPriorityFrame), the earlier scheduleContent() ran before those shells existed in `shells`,
      // leaving them permanently bare. Once the promoted batch finishes (priorityLeft === 0), queue one coalesced pass.
      if (itemsR.isVirtual?.() && info?.attached > 0 && !(info?.priorityLeft > 0) && !slicing && !gesturing && !wheelLayer && !deferReveal() && tier !== "overview") {
        queueShellContent();
      }
    },
    tableThumb,
    onTableShown,
    onBulletPointerDown: (event, info) => tearOff?.bulletDown(event, info),
    bulletClickSuppressed: () => tearOff?.clickSuppressed() === true,
    onEpubOpen: (state, item) => openEpub(state, item),
    onWebCard: (uid, action) => {
      const reader = ensureWebReader();
      if (!reader) return;
      if (action === "fetch") void reader.fetch(uid);
      else {
        if (readPane?.isOpen?.()) readPane.close?.({ notify: true });
        if (epubPane?.isOpen?.()) epubPane.close?.();
        if (videoPane?.isOpen?.()) videoPane.close?.();
        void reader.open(uid);
      }
    },
    onRefRowClick: (uid, event) => {
      if (!uid || !board()?.items.has(uid)) return;
      if (itemsR.isEditing() && itemsR.editingUid() !== uid) void exitEdit();
      const multi = Boolean(event?.metaKey || event?.ctrlKey || event?.shiftKey);
      if (multi) {
        const next = new Set(selection.items);
        if (next.has(uid)) next.delete(uid);
        else next.add(uid);
        ctl.select([...next]);
      } else {
        const alreadyOnly = selection.items.length === 1 && selection.items[0] === uid && !selection.edge && !selection.link;
        if (!alreadyOnly) ctl.select([uid]);
        else if (!gesturing && !itemsR.isEditing() && !enteringEdit && !chrome.ctx.isOpen()) {
          dirty.selection = true;
          schedule();
        }
      }
      // L5-A: clear any Roam block multiselect inside this board (never touching selections outside the board).
      const ui = host?.api?.ui;
      let inBoard = Boolean(root.querySelector?.(".block-highlight-blue"));
      if (!inBoard && typeof ui?.multiselect?.getSelectedBlocks === "function") {
        try {
          const list = ui.multiselect.getSelectedBlocks();
          if (Array.isArray(list) && list.length) {
            inBoard = list.some((entry) => {
              const bUid = String(entry?.["block-uid"] || entry?.uid || "");
              return Boolean(bUid && root.querySelector?.(`[data-uid="${bUid}"], [data-pxd-row="${bUid}"]`));
            });
          }
        } catch { /* api */ }
      }
      if (inBoard) {
        try {
          if (typeof ui?.clearBlockSelection === "function") ui.clearBlockSelection();
          else if (typeof ui?.multiselect?.clear === "function") ui.multiselect.clear();
          else if (typeof ui?.multiselect?.clearSelection === "function") ui.multiselect.clearSelection();
          else if (typeof ui?.multiselect?.setSelectedBlocks === "function") ui.multiselect.setSelectedBlocks([]);
        } catch { /* api */ }
        try {
          for (const node of root.querySelectorAll?.(".block-highlight-blue") || []) {
            node.classList?.remove?.("block-highlight-blue");
          }
        } catch { /* dom */ }
      }
      try {
        const active = doc.activeElement;
        const onBoard = Boolean(active) && (active === root || root.contains?.(active)) && !isTextEntryTarget(active);
        if (!itemsR.isEditing() && !onBoard) root.focus({ preventScroll: true });
      } catch { /* stub */ }
    },
    onEditChange: (uid) => {
      if (uid) {
        dropSweepShield();
        // A double click edits through the renderer: the bar goes in the same frame.
        try { cancelHoverGrace(); hoverUid = null; chrome.ctx.hide(); chromeZoneCache = null; } catch { /* chrome not built yet */ }
      } else {
        swallowEnterUp = false;
        swallowTabUp = false;
      }
      tearOff?.editChanged(uid);
      setRootFlag("editing", Boolean(uid));
      session.setEditing?.(uid || null);
      if (!uid && grown.size) { liveRects = null; resetGrown(); } // the edit ended: the commit (growToFit) takes over
      if (!uid && pushed.size) { liveRects = null; settlePushed(); }
    },
    onEditResize: (uid, h) => {
      const r = board() && rects().get(uid);
      // A grip resize of the editing card owns its rects while it runs (no push preview from the editor's height).
      if (disposed || !r || ctl.isGesturing()) return;
      // Preview only: the card's live height grows the section around it and pushes what it now covers (E1); nothing
      // is written. The commit on exit (growToFit) runs the same plan in one undo step.
      liveRects = new Map();
      // E3: a fixed-height card scrolls inside; it does not grow, so it pushes nothing.
      const grew = h > r.h && !board().items.get(uid)?.fixedH;
      if (grew) liveRects.set(uid, { ...r, h });
      previewFit([uid], grew ? { grew: new Map([[uid, r]]) } : {});
    },
    onGrow: (uid, h, opts) => {
      // E1: the shells the commit will push glide there; the ones the preview already moved stay where they are.
      const r = board() && rects().get(uid);
      if (board()?.items.get(uid)?.fixedH) return undefined;
      if (r && h > r.h) glideShells(pushPlan(uid, { ...r, h }, r)?.moved || []);
      else if (r && opts?.shrink) easeHeights([uid]); // E3: the card eases down to its text
      return session.growToFit?.(uid, h, opts);
    },
    onOpenBoard: (uid, opts) => { void openBoard(uid, opts); },
    onRenameBoard: (uid, title) => session.renameBoard?.(uid, title),
    shortcutInfo: (uid) => {
      let trail = [session.uid];
      try { trail = [...crumbList.map((c) => c?.uid), session.uid]; } catch { /* crumbs not set up yet */ }
      const self = selfShortcut(uid, trail);
      let face = null;
      try { face = typeof shortcutFace === "function" ? shortcutFace(uid) : null; } catch { face = null; }
      return face ? { ...face, self } : (self ? { self } : null);
    },
    onRemoveShortcut: (uid) => { if (uid && !disposed) { ctl.select([uid]); ctl.deleteSelection(false); } },
    onRenamePage: (from, to) => {
      const n = Number(host?.pageRefCount?.(from)) || 0;
      const go = () => host?.renamePage?.(from, to);
      if (!pageRenameNeedsConfirm(n)) return go();
      chrome.toast.show({
        message: `${n} blocks link to ${from}. Rename it to ${to}?`,
        action: { label: "Rename", run: () => { void go(); } },
      });
      return false;
    },
    onBadgeClick: (uid, action) => {
      if (action === "comments") {
        const item = board()?.items.get(uid);
        const thread = item ? badgeCache.get(badgeKeyOf(item))?.stats?.commentThread : null;
        if (thread && host?.openCommentThread?.(thread)) return;
      }
      ctl.select([uid]);
      panel.open("related");
    },
    bt,
    onTaskChip: (uid, kind, anchor) => taskPop.open(uid, kind, anchor),
    propChipsOf: (uid) => session.cardPropChips?.(uid) ?? [],
    onPageLayout: (uid) => { if (blockCards.has(uid)) scheduleAnchors(); },
    // R11: a page card's page gained or lost a ref (a new `Owner:: [[Jane]]`): the board's arrows and legend read again.
    // A text-only edit keeps the page's ref signature and reads nothing.
    onPageWatch: (title, after, before) => {
      if (disposed || suspended || !after) return;
      if (pageRefsChanged(pageRefSigs, title, after, before)) session.refreshLinks?.();
    },
    onToast: (message) => chrome.toast.show({ message }),
    pdfChips: (item) => pdfChipsFor(item),
    onPdfPulse: (uids) => { for (const uid of uids || []) pulseItem(uid); },
    onPdfOpen: (uid, page) => { void itemsR.openPdfAt?.(uid, page); },
    onEmbedOpen: () => closeOutlineLive(),
    onHighlightOpen: (item, opts) => openHighlightAs(item, opts?.mode),
    onHighlightMenu: (item, anchor) => openHighlightMenu(item, anchor),
    onHighlightNote: (uid) => { void openHighlightNote(uid); },
    interopOn: () => readSetting("interop") !== false,
    coverImage: (url) => coverImageFor(url),
    pdfMetaTitle: (url) => notePdfMeta(url),
    pdfIdentTitle: (url) => identTitleOf(url),
    readingUid: () => readingCard,
    onPdfOpenRequest: (uid) => { try { itemsR.openPdf?.(uid); } catch { /* host */ } },
    // Parse opens the reader on the card's page (page 1 unless the card was flipped), so the outline starts at
    // the top instead of at the last page Roam remembered. A reader already on this card keeps its page.
    onPdfParse: (uid) => {
      const already = readPane?.isOpen?.() === true && readPane?.cardUid?.() === uid;
      if (already) { try { itemsR.openPdf?.(uid); } catch { /* host */ } }
      else { try { void itemsR.openPdfAt?.(uid, pdfFlip?.pageOf?.(uid) || 1); } catch { /* host */ } }
      try { ensureReadPane().parse?.(); } catch { /* pane */ }
    },
    pdfCardPage: (uid) => pdfFlip?.pageOf?.(uid) || 1,
    onHighlightHover: (uid, on) => { try { flashPaneMarks(uid, on); } catch { /* pane */ } },
    onPinOpen: (pinUid, event) => openPinFromChip(pinUid, event),
    onVideoOpen: (uid, opts) => { openVideo(uid, { seconds: opts?.seconds ?? null }); },
    onReadPane: (detail) => {
      if (!detail?.open) {
        readPane?.close?.({ notify: false });
        if (!disposed && panel?.isOpen?.()) panel.setWidth?.(panelWidth);
        if (!disposed) armCoverWarmLater(700, { replace: true });
        return;
      }
      try { epubPane?.close?.({ notify: false }); } catch { /* pane */ }
      try { pdfWarm?.cancelAll?.(); libWarm?.cancelAll?.(); } catch { /* warm */ }
      // HEP-12/14: one pane docks right at a time.
      if (videoPane?.isOpen?.() === true) videoPane.close({ notify: false });
      try { webReader?.close?.(); } catch { /* pane */ }
      let cover = null;
      try { cover = detail.source ? host?.pdfCover?.(detail.source, { fresh: true }) : null; } catch { cover = null; }
      ensureReadPane().open?.({
        cardUid: detail.cardUid || "",
        blockUid: detail.blockUid,
        page: detail.page,
        highlightUid: detail.highlightUid,
        title: pdfDisplayTitle(board()?.items.get(detail.cardUid || "") || { string: detail.source || "" }, detail.source || ""),
        source: detail.source || "",
        pageUid: cover?.pageUid || "",
        pageTitle: cover?.pageTitle || cover?.title || "",
      });
      reconcileRightPanes("read");
      // The board area just narrowed. Keep the PDF's card in view beside its reader.
      const cardUid = detail.cardUid || "";
      timers.frame(() => {
        if (disposed || !cardUid) return;
        measure();
        const r = rects().get(cardUid);
        if (!r) return;
        // centerOn uses the whole root; the board area now ends where the pane begins. The viewport is still
        // sliding to its new edge here, so the width comes from the pane's own box (offsets ignore its slide-in).
        const paneEl = readPane?.element?.();
        const beside = !root.classList.contains("pxd-root--read-stack") && paneEl?.offsetLeft > 0;
        const w = beside ? paneEl.offsetLeft : (Number(root.querySelector?.(".pxd-viewport")?.getBoundingClientRect?.()?.width) || size.width);
        const y = size.height / 2 - (r.y + r.h / 2) * vp.zoom;
        moveViewport({ x: w / 2 - (r.x + r.w / 2) * vp.zoom, y, zoom: vp.zoom });
      });
    },
  });
  itemsReady = true;
  let sheddingRight = false;
  let reconcileRightPanes = () => {};
  // The pane, its DOM and its listeners exist only once a PDF is opened. Most boards have no PDF.
  const ensureReadPane = () => {
    if (readPane) return readPane;
    readPane = makeReadPane();
    try { readPane?.layout?.(size.width); } catch { /* first layout on the next resize */ }
    return readPane;
  };
  // HEP-13: the EPUB reader. Made on the first Read; it docks where the PDF reader docks, so one closes the other.
  let epubPane = null;
  const epubStateOf = (item) => {
    if (!item || item.type !== "card") return null;
    let ref = null;
    if (item.kind === "block" && item.target?.uid) { try { ref = host?.blockString?.(item.target.uid) ?? null; } catch { ref = null; } }
    try { return epubCardState(item, ref, host); } catch { return null; }
  };
  const placeEpubHighlight = (uid) => {
    if (disposed || typeof uid !== "string" || !uid) return;
    const b = board();
    for (const it of b?.items.values() || []) {
      if (it?.target?.kind === "block" && it.target.uid === uid) { pulseItem(it.uid); return; }
    }
    const card = b?.items.get(epubPane?.cardUid?.() || "");
    const live = card ? (rects().get(card.uid) || { x: card.x, y: card.y, w: card.w, h: card.h }) : null;
    const at = clearBeside(live, { w: 300, h: 140 });
    const made = session.addRefCards?.([{ string: `((${uid}))`, x: at.x, y: at.y, w: 300, h: 140 }]);
    Promise.resolve(made).then((uids) => {
      if (!disposed && Array.isArray(uids) && uids.length) ctl.select(uids);
    }).catch(() => {});
  };
  const ensureEpubPane = () => {
    if (epubPane) return epubPane;
    epubPane = createEpubPane({
      doc,
      root,
      host,
      storage,
      toast: (message) => toast(message),
      onPlace: (uid) => placeEpubHighlight(uid),
      onPrint: (spec) => { openTextPrint({ kind: "epub", ...spec }); },
      margin: () => session.ensureMargin?.() ?? null,
      onClose: () => { if (!disposed) { try { measure(); chrome.ctx.reposition(); } catch { /* chrome */ } } },
      onHighlightsChange: ({ cardUid } = {}) => {
        if (!disposed && cardUid && board()?.items.has(cardUid)) { try { itemsR.repaintItems?.([cardUid]); } catch { /* paint */ } }
      },
    });
    return epubPane;
  };
  // A book card opens its book; a highlight card opens its book at the passage.
  const openEpub = (state, item) => {
    if (disposed || !state) return;
    let epubUid = state.epubUid || "";
    let source = state.source || null;
    let cardUid = state.kind === "book" ? item?.uid || "" : "";
    if (state.kind === "highlight") {
      epubUid = state.highlight?.epubUid || "";
      let str = null;
      try { str = host?.blockString?.(epubUid) ?? null; } catch { str = null; }
      source = parseEpubSource(str);
      for (const it of board()?.items.values() || []) {
        const st = it?.type === "card" && (it.kind === "note" || it.kind === "block") ? epubStateOf(it) : null;
        if (st?.kind === "book" && st.epubUid === epubUid) { cardUid = it.uid; break; }
      }
    }
    if (!epubUid || !source) { toast("The book of this highlight is not found."); return; }
    if (readPane?.isOpen?.()) readPane.close?.({ notify: true });
    if (videoPane?.isOpen?.()) videoPane.close?.();
    webReader?.close?.();
    void ensureEpubPane().open({ epubUid, cardUid, source, highlightUid: state.kind === "highlight" ? state.highlightUid : "" }).then(() => {
      if (!disposed) { try { measure(); chrome.ctx.reposition(); } catch { /* chrome */ } }
    }).catch(() => {});
  };
  // HEP-12: the video block a card plays: its own {{[[video]]}} / lone link, or the block a ((ref)) card points at.
  const videoUidOfItem = (item) => {
    if (!item || item.type !== "card") return "";
    if (item.kind === "note" && parseVideoSource(item.string || "")) return item.uid;
    if (item.kind === "block" && item.target?.uid) {
      let ref = "";
      try { ref = host?.blockString?.(item.target.uid) || ""; } catch { ref = ""; }
      if (parseVideoSource(ref)) return item.target.uid;
      const ts = parseVideoTimestamp(ref);
      if (ts?.videoUid) return ts.videoUid;
    }
    const own = item.kind === "note" ? parseVideoTimestamp(item.string || "") : null;
    return own?.videoUid || "";
  };
  const cardOfVideo = (videoUid) => {
    for (const it of board()?.items.values() || []) {
      if (it?.type !== "card") continue;
      if (it.uid === videoUid || it.target?.uid === videoUid) return it;
    }
    return null;
  };
  const openVideo = (videoUid, { seconds = null } = {}) => {
    if (disposed || !videoUid) return false;
    let source = "";
    try { source = host?.blockString?.(videoUid) || ""; } catch { source = ""; }
    if (!parseVideoSource(source)) { toast("That timestamp's video is not here"); return false; }
    if (readPane?.isOpen?.() === true) readPane.close?.({ notify: true });
    if (epubPane?.isOpen?.() === true) epubPane.close?.();
    webReader?.close?.();
    if (!videoPane) {
      videoPane = createVideoPane({
        doc,
        root,
        host,
        toast: (message) => toast(message),
        onLayout: () => { if (!disposed) timers.frame(() => { if (!disposed) measure(); }); },
        onPlace: (line, { videoUid: vid, cardUid } = {}) => {
          const card = board()?.items.get(cardUid || "") || cardOfVideo(vid);
          const live = card ? (rects().get(card.uid) || { x: card.x, y: card.y, w: card.w, h: card.h }) : null;
          const at = clearBeside(live, { w: 280, h: 80 });
          const plan = planTimestampCard({ videoUid: vid, seconds: line.seconds, text: line.text, lineUid: line.uid, x: at.x, y: at.y });
          if (!plan) return null;
          const existing = line.uid ? [...(board()?.items.values() || [])].find((it) => it?.target?.uid === line.uid) : null;
          if (existing) { pulseItem(existing.uid); return existing.uid; }
          const made = session.addRefCards?.([plan]);
          Promise.resolve(made).then((uids) => {
            if (!disposed && Array.isArray(uids) && uids.length) ctl.select(uids);
          }).catch(() => {});
          return made;
        },
      });
    }
    const card = cardOfVideo(videoUid);
    return videoPane.open({ videoUid, source, cardUid: card?.uid || "", seconds });
  };
  // A {{[[video-timestamp]]}} badge in a card: open its video (the macro's ((ref)), else the card's own video) there.
  const openVideoTsFromClick = (event) => {
    const badge = event.target?.closest?.(".pxd-video-ts");
    if (!badge || !root.contains(badge) || badge.closest?.(".pxd-item--editing")) return false;
    const seconds = Number(badge.getAttribute("data-seconds"));
    let vid = badge.getAttribute("data-video-uid") || "";
    if (!vid) {
      const cardUid = badge.closest?.(".pxd-item[data-uid]")?.getAttribute?.("data-uid") || "";
      vid = videoUidOfItem(board()?.items.get(cardUid));
    }
    if (!vid) return false;
    openVideo(vid, { seconds: Number.isFinite(seconds) ? seconds : 0 });
    return true;
  };
  let sidebarChips = null;
  let sidebarHost = null;
  let sidebarParsed = null;
  let sidebarGen = 0;
  let keptParseGen = 0;
  let sidebarUnwatch = null;
  let sidebarWake = null;
  function pinPdfTarget(plan) {
    const uid = String(plan?.pdfUid || "").trim();
    if (!uid) return null;
    let source = "";
    try { source = host?.blockString?.(uid) || ""; } catch { source = ""; }
    if (!source) {
      try {
        const b = board();
        if (b) {
          for (const it of b.items.values()) {
            if (!it || it.kind !== "pdf") continue;
            const blockUid = it.target?.kind === "block" ? it.target.uid : it.uid;
            if (it.uid === uid || blockUid === uid || it.target?.uid === uid) { source = it.string || ""; break; }
          }
        }
      } catch { source = ""; }
    }
    return { uid, url: pdfMacroUrl(source) || "" };
  }
  function parseMatchesPin(want) {
    if (!want || !readPane?.parsedDoc?.()) return false;
    return pdfTargetsMatch({
      uid: readPane?.blockUid?.() || "",
      url: readPane?.sourceUrl?.() || "",
    }, want);
  }
  function dropSidebarChips() {
    sidebarUnwatch?.();
    sidebarUnwatch = null;
    try { sidebarChips?.dispose?.(); } catch { /* gone */ }
    sidebarChips = null;
    sidebarHost = null;
    sidebarParsed = null;
  }
  function boardPdfItem(pdfUid) {
    const b = board();
    if (!b || !pdfUid) return null;
    for (const it of b.items.values()) {
      if (!it || it.kind !== "pdf") continue;
      const blockUid = it.target?.kind === "block" ? it.target.uid : it.uid;
      if (it.uid === pdfUid || blockUid === pdfUid || it.target?.uid === pdfUid) return it;
    }
    return null;
  }
  // Jump only the sidebar PDF that is this pin. Shift-click waits until that window exists.
  // Show parsed uses the open reader when it is this file, otherwise the cached parse for the url.
  async function revealSidebarPin(plan) {
    if (disposed || !plan) return false;
    const want = pinPdfTarget(plan);
    if (!want) return false;
    const gen = ++sidebarGen;
    const alive = () => !disposed && gen === sidebarGen;
    const started = Date.now();
    const sleep = (ms) => new Promise((resolve) => {
      const cancel = timers.later(() => {
        if (sidebarWake === wake) sidebarWake = null;
        resolve();
      }, ms);
      const wake = () => { cancel(); resolve(); };
      sidebarWake?.();
      sidebarWake = wake;
    });
    try {
      const box = await waitForSidebarPdf({
        doc,
        want,
        readString: readBlock,
        timeout: Math.max(0, SIDEBAR_WAIT_MS - (Date.now() - started)),
        sleep,
        alive,
      });
      if (!alive() || !box) return false;
      if (Number.isInteger(plan.page) && plan.page >= 1) {
        try { jumpSidebarPdf(doc, plan.page, want, readBlock); } catch { /* field */ }
      }
      let parsed = parseMatchesPin(want) ? readPane?.parsedDoc?.() || null : null;
      if (!parsed && want.url) {
        try { parsed = await loadParsedFor({ url: want.url }); } catch { parsed = null; }
      }
      if (!alive()) return false;
      sidebarParsed = parsed || null;
      if (!sidebarParsed) return true;
      if (sidebarHost !== box) dropSidebarChips();
      sidebarParsed = parsed;
      sidebarHost = box;
      sidebarUnwatch?.();
      sidebarUnwatch = watchNodeGone(box, doc, () => {
        if (sidebarHost !== box) return;
        dropSidebarChips();
      });
      if (!sidebarChips) {
        sidebarChips = createPageChips({
          doc,
          host: box,
          getParsed: () => sidebarParsed,
          pageEl: (n) => sidebarPageEl(box, n),
          pageOf: (n) => (sidebarParsed?.pages || []).find((row) => row?.n === n) || null,
          storage,
        });
      }
      try { sidebarChips.setShown(true); } catch { /* chips */ }
      const block = matchParsedBlock(sidebarParsed, plan);
      if (block && alive()) {
        try { sidebarChips.flash(block.id); } catch { /* chips */ }
      }
      return true;
    } catch {
      return false;
    }
  }
  function openCopiedSource(plan, { shift = false } = {}) {
    if (!plan?.pdfUid) return false;
    if (shift) {
      try { host?.openInSidebar?.(plan.pdfUid); } catch { /* host */ }
      try { revealSidebarPin(plan); } catch { /* sidebar */ }
      return true;
    }
    const want = pinPdfTarget(plan);
    const sidebar = Boolean(want && sidebarPdfContainer(doc, want, readBlock));
    const choice = sourceOpenPlan({ sidebar, card: Boolean(boardPdfItem(plan.pdfUid)) });
    if (choice === "reader") return openPin(plan);
    if (choice === "sidebar") {
      try { revealSidebarPin(plan); } catch { /* sidebar */ }
      return true;
    }
    try { host?.openInSidebar?.(plan.pdfUid); } catch { /* host */ }
    void revealSidebarPin(plan).then((found) => {
      if (found || disposed) return;
      let pageUid = "";
      try { pageUid = host?.blockPageUid?.(plan.pdfUid) || ""; } catch { pageUid = ""; }
      const fallback = pinOpenFallback({ opened: false, plan, pageUid, now: Date.now() });
      if (fallback?.openPage) {
        notePendingPin(fallback.pending);
        try { host?.openPage?.(fallback.openPage); } catch { /* host */ }
        return;
      }
      try { host?.openBlock?.(plan.pdfUid); } catch { /* host */ }
    });
    return true;
  }
  function openPin(detail) {
    const plan = detail && typeof detail === "object" ? detail : null;
    const pdfUid = plan?.pdfUid || "";
    const b = board();
    if (disposed || !b || !pdfUid) return false;
    const item = boardPdfItem(pdfUid);
    if (!item) {
      try { revealSidebarPin(plan); } catch { /* sidebar */ }
      return false;
    }
    const blockUid = item.target?.kind === "block" ? item.target.uid : item.uid;
    // A ref card's own string is ((uid)). The PDF macro lives on the block it points at.
    const source = pdfSourceOfItem(item) || item.string || "";
    try { epubPane?.close?.({ notify: false }); } catch { /* pane */ }
    try { if (videoPane?.isOpen?.()) videoPane.close?.({ notify: false }); } catch { /* pane */ }
    try { webReader?.close?.(); } catch { /* pane */ }
    ensureReadPane().open?.({
      cardUid: item.uid,
      blockUid,
      page: plan.page,
      frac: plan.frac,
      source,
      title: pdfDisplayTitle(item),
    });
    void revealKeptParse(plan, source);
    try { revealSidebarPin(plan); } catch { /* sidebar */ }
    return true;
  }
  // restore() misses a stale kept parse, and it can lose the race to the page flash.
  async function revealKeptParse(plan, source) {
    const gen = ++keptParseGen;
    const pane = readPane;
    const url = pdfMacroUrl(typeof source === "string" ? source : "");
    if (!url) {
      try { pane?.flashFrac?.(plan?.frac, plan?.page); } catch { /* flash */ }
      return;
    }
    let parsed = null;
    try {
      parsed = await waitKeptParse(() => loadParsedFor({ url }), { timeout: KEPT_PARSE_WAIT_MS });
    } catch { parsed = null; }
    if (disposed || gen !== keptParseGen || !pane?.isOpen?.()) return;
    const live = pane.sourceUrl?.() || "";
    if (live && live !== url) return;
    if (parsed?.blocks) {
      try { pane.showKeptParse?.(parsed, { page: plan?.page, frac: plan?.frac }); } catch { /* parse */ }
      return;
    }
    try { pane.flashFrac?.(plan?.frac, plan?.page); } catch { /* flash */ }
  }
  openPinFromChip = (pinUid, event) => {
    let text = "";
    try { text = host?.blockString?.(pinUid) || ""; } catch { text = ""; }
    const region = parseRegion(text);
    if (!region) return false;
    region.uid = pinUid;
    const plan = pinOpenPlan(region);
    if (!plan) return false;
    return openCopiedSource(plan, { shift: Boolean(event?.shiftKey) });
  };
  let parseActionsObj = null;
  const revealParsed = (uids) => {
    const uid = Array.isArray(uids) ? uids.find((id) => typeof id === "string" && id) : "";
    if (!uid || disposed) return;
    const run = (left) => {
      if (disposed) return;
      try { measure(); } catch { /* layout */ }
      const rect = rects().get(uid);
      if (!rect) {
        if (left > 0) timers.frame(() => run(left - 1));
        return;
      }
      const box = size.width && size.height ? size : { width: 800, height: 560 };
      const next = panToShow(vp, box, rect, { pad: 24 });
      if (next.moved) moveViewport({ x: next.x, y: next.y, zoom: next.zoom });
      if (itemsR.shellOf?.(uid)) pulseItem(uid);
      else if (left > 0) timers.frame(() => { if (!disposed) pulseItem(uid); });
    };
    timers.frame(() => run(8));
  };
  const placeParseBeside = (pdfUid, sz) => {
    const items = [...(board()?.items.values() || [])];
    const rs = rects();
    const rectOf = (it) => rs.get(it.uid) || { x: it.x, y: it.y, w: it.w, h: it.h };
    const card = board()?.items.get(pdfUid) || board()?.items.get(readPane?.cardUid?.() || "");
    if (card) return freeSpotBeside(rectOf(card), sz, items.filter((it) => it !== card).map(rectOf));
    const c = screenToWorld(vp, { x: size.width / 2, y: size.height / 2 });
    return { x: c.x - (sz?.w || 0) / 2, y: c.y - (sz?.h || 0) / 2 };
  };
  // A reader → board insert leaves focus in the reader, whose keys belong to Roam, so ⌘Z undid only the
  // last write (the Source:: child). The board root takes focus, without scrolling, so ⌘Z undoes the gesture.
  const focusBoardAfterInsert = () => {
    if (disposed) return;
    if (itemsR?.isEditing?.()) return;
    const active = doc.activeElement;
    if (active && active !== doc.body && !active.closest?.(".pxd-read") && !root.contains?.(active) && isTextEntryTarget(active)) return;
    try { root.focus({ preventScroll: true }); } catch { /* stub */ }
  };
  const parseActions = () => {
    if (!parseActionsObj) {
      parseActionsObj = createParseActions({
        session,
        store: createParseStore({ indexedDB: doc.defaultView?.indexedDB }),
        placeBeside: placeParseBeside,
        toWorld: (pt) => { measure(); return screenToWorld(vp, { x: pt.x - rootRect.left, y: pt.y - rootRect.top }); },
        toast: (message) => toast(message),
        select: (uids) => { if (!disposed) ctl.select(uids); },
        show: (uids) => { if (!disposed) revealParsed(uids); },
        focus: () => focusBoardAfterInsert(),
        upload: (file) => host.uploadFile?.(file),
        linkSources: () => readSetting("link-answer-sources") !== false,
        pdfSourceOf: (item) => pdfSourceOfItem(item),
      });
    }
    return parseActionsObj;
  };
  let cardMotion = null;
  const makeReadPane = () => (createReadPane({
    doc,
    root,
    onParseMotion: (cardUid, event) => {
      if (disposed || !cardUid) return;
      if (!cardMotion) cardMotion = createCardMotionRelay({ doc, root, pageOf: (uid) => pdfFlip?.pageOf?.(uid) || 1 });
      cardMotion.handle(cardUid, event);
    },
    host: readPaneHost(host, (message) => toast(message)),
    deviceOcr: sharedDeviceOcr(),
    onNote: (row) => { void openHighlightNote(row?.uid); },
    // MN-3: the margin API, made by the reader on its first open (never at board start).
    margin: () => session.ensureMargin?.() ?? null,
    // MN-3: a margin note and the highlights it links to, placed beside the PDF in one write (one undo step).
    onPlaceMany: (rows) => {
      const items = [...(board()?.items.values() || [])];
      const card = board()?.items.get(readPane?.cardUid?.() || "");
      const live = card ? (rects().get(card.uid) || { x: card.x, y: card.y, w: card.w, h: card.h }) : null;
      const list = Array.isArray(rows) ? rows : [];
      const origin = clearBeside(live, { w: 300, h: Math.max(140, list.length * 160 - 20) });
      const { create: made, pulse } = placeManyPlan(list, items, origin);
      for (const uid of pulse) pulseItem(uid);
      if (!made.length) return;
      Promise.resolve(session.addRefCards?.(made)).then((uids) => {
        if (!disposed && Array.isArray(uids) && uids.length) ctl.select(uids);
      }).catch(() => {});
    },
    onClip: (spec) => { void placeClipping(spec); },
    onPrintPages: (pdfUid, source) => { openPdfPrint(pdfUid, source); },
    onLiftPhoto: (pdfUid) => { void liftPdfPhoto(pdfUid); },
    onNewHighlights: (rows, { blockUid } = {}) => { hlTrigger(rows.map((r) => ({ ...r, pdfUid: blockUid || "" }))); },
    hlArmed: () => hlRulesNow().length > 0,
    clips: (blockUid) => clipsOnBoard(blockUid),
    graph,
    storage,
    cards: () => [...(board()?.items.values() || [])].filter((it) => it?.kind === "pdf"),
    placed: () => [...(board()?.items.values() || [])],
    titleOf: (card) => pdfDisplayTitle(card),
    coverSrc: (detail) => {
      const url = pdfMacroUrl(detail?.source || "");
      if (!url) return "";
      const face = coverImageFor(url);
      return face?.state === "ready" && face.src ? face.src : "";
    },
    onClose: () => {
      itemsR?.closeEmbed?.();
      if (!disposed && panel?.isOpen?.()) panel.setWidth?.(panelWidth);
    },
    onLayout: (_box, meta) => {
      if (meta?.source === "open" || meta?.source === "coexist") return;
      reconcileRightPanes(meta?.source === "split" ? "split" : "resize");
    },
    onSwitch: (uid) => { itemsR?.openPdf?.(uid); },
    onSnapshot: (liveEl, info) => takeCoverSnapshot(liveEl, info),
    // WS10: on a big board a reading change repaints the two cards whose reading class flips, not every shell (a
    // whole-board repaint was 315 ms on the stress board), and the PDF titles are read once per items Map.
    onReadingChange: (uid) => {
      const next = typeof uid === "string" ? uid : "";
      if (next === readingCard) return;
      const prev = readingCard;
      readingCard = next;
      const big = bigPdfRepaint();
      const items = board()?.items;
      if (next && !disposed && !(big && items && readingTitlesFor === items)) {
        readingTitlesFor = items || null;
        for (const it of items?.values() || []) {
          if (it?.kind !== "pdf") continue;
          try { pdfDisplayTitle(it); } catch { /* title */ }
        }
      }
      if (!disposed) {
        if (big) {
          const uids = [prev, next].filter((u) => u && items?.has(u));
          if (uids.length) { try { itemsR.repaintItems(uids); } catch { /* paint */ } }
        } else itemsR.repaintStyles({ highlighter: false });
      }
      if (!disposed) { try { chrome.ctx.reposition(); chrome.toolbar.scheduleDock?.(); } catch { /* chrome */ } }
    },
    onHighlightsChange: ({ cardUid, count } = {}) => {
      if (disposed) return;
      clippingsObj?.refresh();
      if (!cardUid) return;
      const n = Number.isFinite(Number(count)) ? Math.max(0, Math.floor(Number(count))) : 0;
      if (pdfCountCache.get(cardUid) === n) return;
      pdfCountCache.set(cardUid, n);
      try { host?.invalidateCoverIndex?.(); } catch { /* cache */ }
      const have = itemsR.shellOf?.(cardUid)?.querySelector?.(".pxd-pdf-highlights");
      if (have) setHighlightCount(have, n);
      try { itemsR.repaintItems?.([cardUid]); } catch { /* paint */ }
    },
    onParsedTitle: (url, title, lines) => {
      if (disposed || typeof url !== "string" || !url || !title) return;
      if (Array.isArray(lines)) parsedEvidence.set(url, { pageTitle: title, lines });
      if (parsedTitles.get(url) === title) return;
      parsedTitles.set(url, title);
      // WS10: a big board repaints the PDF cards in budgeted parts (repaintPdfTitlesSoon, which also refreshes the
      // switcher) instead of every shell in this task.
      if (bigPdfRepaint()) { pdfTitlesSoon(); return; }
      try { itemsR?.repaintStyles?.(); } catch { /* paint */ }
      try { readPane?.refreshCards?.(); } catch { /* switcher */ }
    },
    onHover: (uid, on) => {
      if (!on || typeof uid !== "string" || !uid) return;
      for (const item of board()?.items.values() || []) {
        if (item?.target?.uid === uid) pulseItem(item.uid);
      }
    },
    session: parseActions(),
    settings: { get: (id) => readSetting(id) },
    setSetting: (id, value) => (typeof onSetDefaults === "function" ? onSetDefaults({ [id]: value }) : undefined),
    onAskHighlight: (row, { basket = false, url = "", cardUid = "" } = {}) => {
      if (row?.uid) void askHighlight(row.uid, { basket, url, pdfCard: cardUid });
    },
    onPlace: (row) => {
      const items = [...(board()?.items.values() || [])];
      const card = board()?.items.get(readPane?.cardUid?.() || "");
      const live = card ? (rects().get(card.uid) || { x: card.x, y: card.y, w: card.w, h: card.h }) : null;
      const decision = placeDecision(row, items, clearBeside(live, { w: 300, h: 140 }));
      if (decision.kind === "pulse") {
        if (decision.uid) pulseItem(decision.uid);
        return;
      }
      if (decision.kind !== "create") return;
      const made = session.addRefCards?.([decision.item]);
      Promise.resolve(made).then((uids) => {
        if (!disposed && Array.isArray(uids) && uids.length) ctl.select(uids);
      }).catch(() => {});
    },
  }));
  // The header highlight count follows the same signal as the cover-face count: every card repaint re-reads it.
  const rawRepaintStyles = itemsR.repaintStyles.bind(itemsR);
  itemsR.repaintStyles = (...args) => {
    const out = rawRepaintStyles(...args);
    if (!disposed) { try { refreshPdfHighlightCounts(); } catch { /* count */ } }
    return out;
  };
  repaintItemStyles = () => { if (!disposed) itemsR.repaintStyles(); };
  // P8 U2. PDF titles land in the background after an open (stored parse titles, first-page names, metadata, the
  // title lexicon), each one a whole-board repaint (PhD main board: 110-200 ms each, four of them). They now share one
  // budgeted repaint of the PDF cards, 20 per part; a title that lands mid-run starts it again when it ends.
  let pdfTitleJob = null;
  let pdfTitleAgain = false;
  const repaintPdfTitlesSoon = () => {
    if (disposed) return;
    if (notedSpeedFlags().bgBudget === false) {
      try { itemsR?.repaintStyles?.(); } catch { /* paint */ }
      try { readPane?.refreshCards?.(); } catch { /* switcher */ }
      return;
    }
    if (pdfTitleJob) { pdfTitleAgain = true; return; }
    let uids = null;
    let at = 0;
    // P8 U2: the highlight counts and the switcher refresh are parts of their own (with the last repaint, 180 ms).
    let tail = 0;
    const sizer = createPartSizer({ max: 20, start: 5 });
    const clock = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now());
    pdfTitleJob = timers.bgRun((deadline) => {
      if (disposed) { pdfTitleJob = null; return true; }
      if (tail === 1) { tail = 2; try { refreshPdfHighlightCounts(); } catch { /* count */ } return false; }
      if (tail === 2) { pdfTitleJob = null; try { readPane?.refreshCards?.(); } catch { /* switcher */ } return true; }
      if (!uids) {
        uids = [];
        for (const it of board()?.items.values() || []) if (it?.kind === "pdf") uids.push(it.uid);
        at = 0;
      }
      const n = sizer.size((deadline?.timeRemaining?.() ?? 20) - 2);
      const part = uids.slice(at, at + n);
      at += part.length;
      const t0 = clock();
      if (part.length) { try { itemsR.repaintItems(part); } catch { /* paint */ } }
      sizer.note(part.length, clock() - t0);
      if (at < uids.length) return false;
      if (pdfTitleAgain) { pdfTitleAgain = false; uids = null; return false; }
      tail = 1;
      return false;
    }, { label: "pdfTitles", partMs: 4, view: true });
  };

  // PDF covers. Nothing here runs at mount: the renderer asks coverImageFor on first paint,
  // and the warm timer arms only when the setting is on.
  const coverWarmOn = () => {
    const v = readSetting("pdf-cover-warm");
    return v === true || v === "true";
  };
  const ensureCoverStore = () => {
    if (coverStore) return coverStore;
    coverStore = createCoverStore({ indexedDB: win?.indexedDB, storage });
    return coverStore;
  };
  const warmTimers = {
    setTimeout: (fn, ms) => (typeof win?.setTimeout === "function" ? win.setTimeout(fn, ms) : setTimeout(fn, ms)),
    clearTimeout: (id) => (typeof win?.clearTimeout === "function" ? win.clearTimeout(id) : clearTimeout(id)),
  };
  // P32-2. pdf.js is probed once per view, when the first warm is needed: Roam's own build, if it is a
  // global with a worker configured, draws page 1 without a reader. Otherwise the hidden mount does.
  let firstPage = null;
  let pdfjsProbe = null;
  let pdfMeta = null;
  // A probe that found no usable pdf.js is not final: Roam may load it later, so the next call looks again.
  const probePdfjs = () => {
    if (pdfjsProbe && firstPage) return pdfjsProbe;
    const found = detectPdfjs(win);
    pdfjsProbe = { found: Boolean(found), key: found?.key || "", version: found?.version || "", workerReady: Boolean(found?.workerReady) };
    if (found && found.workerReady) {
      firstPage = createFirstPageRenderer({ doc, lib: found.lib, timers: warmTimers });
      pdfMeta = createPdfMetaLookup({ lib: found.lib });
    }
    return pdfjsProbe;
  };
  const aliasOfCard = (card) => {
    const title = typeof card?.title === "string" ? card.title.trim() : "";
    if (!title || title === "PDF" || title.startsWith("{{") || title.startsWith("((")) return "";
    return title;
  };
  const textOfCard = (card, src) => {
    const raw = typeof card?.string === "string" ? card.string.trim() : "";
    const body = raw || (typeof src === "string" ? src.trim() : "");
    if (!body || body.startsWith("{{") || body.startsWith("((")) return "";
    return body;
  };
  // A PDF parsed before (any session) names itself from the cache, so the switcher and the cards show
  // its title without opening it. IndexedDB only; nothing is parsed or fetched.
  const storedQueued = new Set();
  let titleStore = null;
  const noteStoredTitle = (key) => {
    if (storedQueued.has(key)) return;
    storedQueued.add(key);
    if (!titleStore) titleStore = createParseStore({ indexedDB: doc.defaultView?.indexedDB });
    restorableTitle(titleStore, key, BUILTIN_OPTIONS).then((found) => {
      const title = found?.title || "";
      if (disposed || !title || parsedTitles.get(key)) return;
      parsedTitles.set(key, title);
      parsedEvidence.set(key, { pageTitle: title, lines: found.lines || [] });
      repaintPdfTitlesSoon();
    }).catch(() => {});
  };
  const parseStoreShared = () => {
    if (!titleStore) titleStore = createParseStore({ indexedDB: doc.defaultView?.indexedDB });
    return titleStore;
  };
  // Pictures for Ask AI: uploaded to the graph on Send (never on open), remembered in the parse store.
  const figureImages = createFigureImages({
    store: { getMeta: (k) => parseStoreShared().getMeta?.(k), putMeta: (k, v) => parseStoreShared().putMeta?.(k, v) },
    upload: (file) => host.uploadFile(file),
    encrypted: () => host?.graphEncrypted?.() === true,
    enabled: () => readSetting("ask-figure-images") !== false,
    fetchFn: (...args) => globalThis.fetch(...args),
    shrink: (blob) => shrinkImage(blob, { doc }),
  });
  setFigureImages(figureImages);
  setAskSettings({ model: () => String(readSetting("ask-model") || "auto") });
  // The cached crop of a parsed figure. Rendering a missing one needs the open PDF, so a search row without a cached crop asks text-only.
  const figureSpecFor = (parsed, block) => {
    const key = parsed?.sha256 ? imageKey(parsed.sha256, block.id) : "";
    const url = typeof block.image?.url === "string" ? block.image.url : typeof block.url === "string" ? block.url : "";
    let cached;
    const crop = async () => {
      if (cached !== undefined) return cached;
      let src = "";
      try { const got = key ? await parseStoreShared().getImage(key) : ""; src = typeof got === "string" ? got : ""; } catch { src = ""; }
      cached = src || null;
      return cached;
    };
    return { key, url, name: `figure-p${block.page ?? 0}`, getBlob: async () => { const src = await crop(); return src ? dataUrlToBlob(src) : null; }, getThumb: crop };
  };
  // An image card on the board: the image's own URL goes straight to the model; its words and page title are the context.
  // R6 M1-f: Chat. Ask AI over the selected cards, or the whole board (reading order, capped) when nothing is
  // selected: one document of the cards' text, shown as one removable context chip. An answer card lands right of
  // those cards. Needs the Live AI Assistant's public API; without it the menu item is off with the reason.
  const chatMenuState = () => {
    const api = win?.LiveAI_API;
    let ok = Boolean(api && typeof api.generate === "function");
    if (ok && typeof api.isAvailable === "function") { try { ok = Boolean(api.isAvailable()); } catch { ok = false; } }
    return { available: ok, reason: api ? "Pick a model in Live AI Assistant" : "Needs the Live AI Assistant extension" };
  };
  const chatTextOf = (item) => {
    if (!item || item.type === "section") return "";
    if (item.kind === "page") return item.target?.title ? `Page: ${item.target.title}` : "";
    let text = String(item.string ?? "");
    if (item.kind === "block" && item.target?.uid) {
      try { text = host?.blockString?.(item.target.uid) ?? text; } catch { /* keep the card's own text */ }
    }
    return plainText(text, 2000);
  };
  const openBoardChat = () => {
    const b = board();
    if (!b || disposed) return null;
    const picked = selection.items.filter((u) => b.items.has(u));
    const r = rects();
    const uids = picked.length ? picked : [...b.items.keys()];
    const { cards, total } = chatCards(uids.map((uid) => {
      const rect = r.get(uid);
      return { uid, text: () => chatTextOf(b.items.get(uid)), x: rect?.x, y: rect?.y };
    }));
    if (!cards.length) { toast(picked.length ? "The selected cards have no text to ask about" : "This board has no text to ask about"); return null; }
    const chatDoc = boardChatDoc({ title: b.title || "", cards, total, selected: picked.length > 0 });
    const place = rightOfContent(cards.map((c) => r.get(c.uid)).filter(Boolean)) || viewCenterWorld();
    return (askAI || openAskAI)({
      doc: chatDoc,
      wholeDoc: true,
      document: doc,
      toast: (message) => toast(message),
      addCard: ({ markdown }) => parseActions().insertAnswerCard({ markdown, x: place.x, y: place.y }),
    });
  };
  const askAboutImageCard = (item) => {
    const text = String(item?.string ?? "");
    const m = /!\[([^\]]*)\]\(([^)\s]+)\)/.exec(text);
    const url = m ? m[2] : "";
    const alt = m ? m[1] : "";
    const rest = text.replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
    const caption = [alt, rest].filter(Boolean).join(" — ");
    let title = "";
    try { title = host?.pageTitleOf?.(item?.uid) || ""; } catch { title = ""; }
    if (!title) title = board()?.title || "";
    return openAskAI({
      doc: imageDoc({ caption, title }),
      blockId: "img",
      document: doc,
      toast: (message) => toast(message),
      image: { key: "", url, caption: caption || "Image", name: "image", thumb: url },
      addCard: ({ markdown }) => parseActions().insertAnswerCard({ markdown, pdfUid: item.uid, pdfBlockUid: item.uid }),
    });
  };
  // Ask AI about a parsed PDF: one part (blockId, page) or the whole document. The answer card lands beside the PDF.
  const loadParsedFor = async ({ url = "", sha256 = "", engine = "builtin", optsHash = "" }) => {
    let parsed = null;
    try {
      const store = parseStoreShared();
      parsed = sha256 ? await store.getParse(sha256, engine, optsHash) : null;
      if (!parsed && url) parsed = await readableParse(store, url, { plainOptions: BUILTIN_OPTIONS });
    } catch { parsed = null; }
    return parsed;
  };
  const askAboutParsed = async ({ pdfUid = "", url = "", sha256 = "", engine = "builtin", optsHash = "", blockId = "", page = null, wholeDoc = false }) => {
    const parsed = await loadParsedFor({ url, sha256, engine, optsHash });
    if (disposed) return null;
    if (!parsed) { toast("Parse not found. Open the PDF and parse it again"); return null; }
    const figure = blockId && parsed.blocks?.[blockId]?.type === "figure" ? parsed.blocks[blockId] : null;
    return openAskAI({
      doc: parsed,
      ...(figure ? { image: figureSpecFor(parsed, figure) } : {}),
      ...(blockId ? { blockId } : {}),
      ...(page != null ? { page } : {}),
      ...(wholeDoc ? { wholeDoc: true } : {}),
      document: doc,
      pdfName: () => askPdfName(pdfUid, url),
      jumpPage: (n) => { if (pdfUid) void itemsR?.openPdfAt?.(pdfUid, n); },
      toast: (message) => toast(message),
      addCard: ({ markdown }) => parseActions().insertAnswerCard({ markdown, pdfUid, pdfBlockUid: pdfBlockOfCard(pdfUid), ...answerSource({ doc: parsed, blockId, pdfUid, wholeDoc }) }),
    });
  };
  // Chart -> table for a figure found in the search panel. The table lands beside the PDF card, the figure is its Source::.
  const chartAboutParsed = async ({ pdfUid = "", url = "", sha256 = "", engine = "builtin", optsHash = "", blockId = "" }) => {
    let parsed = null;
    try {
      const store = parseStoreShared();
      parsed = sha256 ? await store.getParse(sha256, engine, optsHash) : null;
      if (!parsed && url) parsed = await readableParse(store, url, { plainOptions: BUILTIN_OPTIONS });
    } catch { parsed = null; }
    if (disposed) return null;
    if (!parsed) { toast("Parse not found. Open the PDF and parse it again"); return null; }
    const figure = blockId && parsed.blocks?.[blockId]?.type === "figure" ? parsed.blocks[blockId] : null;
    if (!figure) return null;
    return runChartToTable({
      doc: parsed,
      blockId,
      image: figureSpecFor(parsed, figure),
      toast: (message) => toast(message),
      addTable: ({ table }) => parseActions().insertChartTable({ table, pdfUid, pdfBlockUid: pdfBlockOfCard(pdfUid), ...answerSource({ doc: parsed, blockId, pdfUid }) }),
    });
  };
  // ---- Ask about several parts: the basket (in memory, per graph, up to 8) and its pill ----
  const askBasket = basketFor(graphOfWindow(win));
  const addedToBasket = (part) => { if (part) toast(BASKET_MESSAGES[askBasket.add(part)]); };
  const addParsedToBasket = async ({ pdfUid = "", url = "", sha256 = "", engine = "builtin", optsHash = "", blockId = "", page = null, wholeDoc = false }) => {
    const parsed = await loadParsedFor({ url, sha256, engine, optsHash });
    if (disposed) return;
    if (!parsed) { toast("Parse not found. Open the PDF and parse it again"); return; }
    const figure = blockId && parsed.blocks?.[blockId]?.type === "figure" ? parsed.blocks[blockId] : null;
    const focus = { ...(blockId ? { blockId } : {}), ...(page != null ? { page } : {}), ...(wholeDoc ? { wholeDoc: true } : {}) };
    addedToBasket(makePart({ doc: parsed, focus, pdfUid, url, image: figure ? figureSpecFor(parsed, figure) : null, source: answerSource({ doc: parsed, blockId, pdfUid, wholeDoc }) }));
  };
  const addImageToBasket = (item) => {
    const text = String(item?.string ?? "");
    const m = /!\[([^\]]*)\]\(([^)\s]+)\)/.exec(text);
    const url = m ? m[2] : "";
    const rest = text.replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
    const caption = [m ? m[1] : "", rest].filter(Boolean).join(" — ");
    let title = "";
    try { title = host?.pageTitleOf?.(item?.uid) || ""; } catch { title = ""; }
    if (!title) title = board()?.title || "";
    const part = makePart({ doc: imageDoc({ caption, title }), focus: { blockId: "img" }, pdfUid: item.uid, url: item.uid, image: { key: "", url, caption: caption || "Image", name: "image", thumb: url }, source: { sourceUid: item.uid }, kind: "image" });
    part.label = ["Image", caption && caption.length > 40 ? `${caption.slice(0, 39)}…` : caption, title].filter(Boolean).join(" · ");
    addedToBasket(part);
  };
  // Ask AI (or add to the question) about one native highlight: a highlight card, or a drawer row in the reader.
  // pdfCard: the board card of the PDF, when known, so a page citation can open it.
  const askHighlight = async (uid, { basket = false, url: knownUrl = "", pdfCard = "" } = {}) => {
    if (!uid) return null;
    let bag = null;
    try { bag = host?.blockProps?.(uid) || null; } catch { bag = null; }
    let children = [];
    try { children = host?.pullTree?.(uid, 1, 20) || []; } catch { children = []; }
    const highlight = bag ? highlightModel({ props: bag.props, string: bag.string, pageTitle: bag.pageTitle, children: (children || []).map((c) => ({ string: c?.string ?? "", props: c?.props ?? {} })) }) : null;
    if (!highlight) { toast("That highlight could not be read"); return null; }
    let url = knownUrl;
    if (!url) {
      try { url = host?.pdfPageUrl?.(host?.blockPageUid?.(uid) || "") || ""; } catch { url = ""; }
    }
    const parsed = url ? await loadParsedFor({ url }) : null;
    if (disposed) return null;
    const ask = highlightAsk({ highlight, string: bag.string, uid, parsed, title: bag.pageTitle || "" });
    if (!ask) { toast("Nothing to ask about in that highlight"); return null; }
    const cardUid = pdfCard || (url ? pdfCardUidFor("", url) : "") || "";
    if (basket) { addedToBasket(highlightPart(ask, { uid, pdfUid: cardUid, url })); return null; }
    return openAskAI({
      doc: ask.doc,
      ...ask.focus,
      ...(ask.image ? { image: ask.image } : {}),
      document: doc,
      jumpPage: (n) => { if (cardUid) void itemsR?.openPdfAt?.(cardUid, n); },
      toast: (message) => toast(message),
      addCard: ({ markdown }) => parseActions().insertAnswerCard({ markdown, pdfUid: cardUid || uid, pdfBlockUid: pdfBlockOfCard(cardUid), ...ask.source }),
    });
  };
  // ---- print for markup ----
  // Poster P3: one print dialog at a time. Nothing is written until its Print button.
  let printDialog = null;
  const closePrintDialog = () => {
    const open = printDialog;
    printDialog = null;
    try { open?.close?.(); } catch { /* gone */ }
  };
  const showPrintDialog = (open) => {
    closePrintDialog();
    const made = open();
    printDialog = made;
    root.append(made.el);
    made.focus?.();
    return made;
  };
  const printContext = () => ({
    doc,
    host,
    graph: (() => { try { return String(host?.graphName?.() || ""); } catch { return ""; } })(),
    toast: (message) => toast(message),
    renderImage: async (spec, opts) => (await clippings()?.renderImage(spec, opts)) ?? null,
    write: (records, targetUid) => session.writeSheets?.({ targetUid, records }),
    onClose: () => { printDialog = null; },
  });
  const openPosterPrint = () => {
    const b = board();
    if (!b) return null;
    const a = screenToWorld(vp, { x: 0, y: 0 });
    const c = screenToWorld(vp, { x: size.width, y: size.height });
    const context = printContext();
    return showPrintDialog(() => openPosterDialog({
      ...context,
      boardUid,
      board: b,
      rects: rects(),
      selected: selection.items,
      viewRect: { x: a.x, y: a.y, w: c.x - a.x, h: c.y - a.y },
      blockText: readBlock,
      imageHrefs: async (uids) => {
        const hrefs = new Map();
        for (const item of b.items.values()) {
          if (item.kind !== "image" || (uids && !uids.includes(item.uid))) continue;
          const data = await dataUrlFor(imageSrc(item.string));
          if (data) hrefs.set(item.uid, data);
        }
        return hrefs;
      },
      write: (records) => context.write(records, boardUid),
    }));
  };
  // pdfUid is the {{[[pdf]]}} block: its records go under it.
  const openPdfPrint = (pdfUid, source = "") => {
    const url = pdfMacroUrl(source || host?.blockString?.(pdfUid) || "");
    if (!pdfUid || !url) { toast("This PDF cannot be printed here"); return null; }
    const context = printContext();
    return showPrintDialog(() => openPdfPrintDialog({
      ...context,
      pdfUid,
      url,
      pageCount: async () => (await clippings()?.pageCount(pdfUid, { waitMs: 15000 })) ?? 0,
      write: (records) => context.write(records, pdfUid),
    }));
  };
  // MN-12: a web article, an EPUB chapter or a Roam page laid out line by line for markup. Read when the dialog opens;
  // the records go under this board.
  const openTextPrint = (spec) => {
    if (!spec) return null;
    const context = printContext();
    return showPrintDialog(() => openTextPrintDialog({
      ...context,
      boardUid,
      load: () => loadTextSource(spec, { host, fetch: doc.defaultView?.fetch?.bind?.(doc.defaultView) }),
      write: (records) => context.write(records, boardUid),
    }));
  };
  const textPrintSpec = (item) => {
    if (isWebItem(item)) return { kind: "web", cardUid: item.uid, string: item.string, content: item.content || [] };
    if (item?.type === "card" && item.kind === "page") return { kind: "page", title: item.target?.title || item.title || "" };
    return null;
  };
  // ---- programmable highlights (Poster P7) ----
  // The board's colour -> action rules sit in its props (session.hlRules). The runner and the editor are the lazy piece
  // hlact: loaded the first time a highlight of a ruled colour appears or the editor opens. Nothing runs at board open,
  // and nothing is read for highlights while the board has no rule.
  let hlRunner = null;
  let hlEditor = null;
  const hlRulesNow = () => { try { return session.hlRules?.() || []; } catch { return []; } };
  const hlCardOf = (pdfUid, url) => (pdfUid || url ? pdfCardUidFor(pdfUid, url) : "");
  const hlPdfOf = (hlUid) => {
    let url = "";
    try { url = host?.pdfPageUrl?.(host?.blockPageUid?.(hlUid) || "") || ""; } catch { url = ""; }
    const card = url ? hlCardOf("", url) : "";
    return card ? pdfBlockOfCard(card) : "";
  };
  // The board item the result is linked to: the highlight's card, a clipping made from it, else the PDF's card.
  const hlAnchorOf = (hlUid, pdfUid) => {
    const items = [...(board()?.items.values() || [])];
    const own = items.find((it) => it?.kind === "highlight" && it.target?.uid === hlUid);
    if (own) return own.uid;
    const clip = items.find((it) => it?.target?.kind === "block" && session.clipOfCard?.(it.uid) === hlUid);
    if (clip) return clip.uid;
    let url = "";
    try { url = pdfMacroUrl(host?.blockString?.(pdfUid) || ""); } catch { url = ""; }
    return hlCardOf(pdfUid, url);
  };
  const hlPlace = (anchorUid, sz, index = 0) => {
    const r = anchorUid ? rects().get(anchorUid) : null;
    const live = r ? { ...r, y: r.y + index * ((sz?.h || 0) + 24) } : null;
    return clearBeside(live, sz);
  };
  // Pages and PDFs of the graph that may be the cited paper (titles only; the runner scores them).
  const hlLibraryRows = (ref, needles = []) => {
    const rows = [];
    const seen = new Set();
    for (const needle of needles) {
      for (const p of host?.searchPages?.(needle, 30) || []) {
        if (!p?.uid || seen.has(p.uid)) continue;
        seen.add(p.uid);
        rows.push({ kind: "page", uid: p.uid, title: p.title });
      }
    }
    for (const b of host?.listPdfBlocks?.(300) || []) {
      if (!b?.uid || seen.has(b.uid)) continue;
      seen.add(b.uid);
      rows.push({ kind: "pdf", uid: b.uid, title: [b.pageTitle, parsedTitles.get(b.url) || "", pdfFileTitle(b.url)].filter(Boolean).join(" ") });
    }
    return rows;
  };
  const hlTitleOf = (pdfUid) => {
    let url = "";
    try { url = pdfMacroUrl(host?.blockString?.(pdfUid) || ""); } catch { url = ""; }
    const card = hlCardOf(pdfUid, url);
    const item = card ? board()?.items.get(card) : null;
    return item ? pdfDisplayTitle(item) : (url ? pdfFileTitle(url) : "");
  };
  const ensureHlRunner = () => {
    if (hlRunner || disposed) return hlRunner;
    hlRunner = createHlRunner({
      session,
      host,
      toast: (message) => { if (!disposed) toast(message); },
      rules: hlRulesNow,
      pageText: async (pdfUid, n) => (await clippings()?.pageText(pdfUid, n, { waitMs: 15000 })) ?? null,
      pageCount: async (pdfUid) => (await clippings()?.pageCount(pdfUid, { waitMs: 15000 })) ?? 0,
      pdfOf: hlPdfOf,
      anchorOf: hlAnchorOf,
      place: hlPlace,
      libraryRows: hlLibraryRows,
      titleOf: hlTitleOf,
      ai: liveAiFor(win, storage),
    });
    return hlRunner;
  };
  // rows: [{ uid, color, pdfUid?, note? }] from the reader, a lift or a selection. Only ruled colours go on.
  const hlTrigger = (rows, { manual = false } = {}) => {
    if (disposed || !rows?.length) return null;
    const rules = hlRulesNow();
    if (!rules.length) return null;
    const ruled = manual ? rows : hlRuledRows(rules, rows);
    if (!ruled.length) return null;
    return ensureHlRunner()?.run(ruled, { manual }) || null;
  };
  // The highlights of selected cards: a highlight card's own, a clipping's (made from it, or the highlights inside its
  // rectangle), at most six.
  const hlRowsOfItems = (uids) => {
    const out = [];
    const seen = new Set();
    const add = (uid, color, pdfUid = "") => {
      if (!uid || seen.has(uid) || out.length >= 6) return;
      seen.add(uid);
      let string = "";
      try { string = host?.blockString?.(uid) || ""; } catch { string = ""; }
      out.push({ uid, color: color || hlColorOf(string), pdfUid });
    };
    for (const id of uids) {
      const item = board()?.items.get(id);
      if (!item) continue;
      if (item.kind === "highlight" && item.target?.uid) { add(item.target.uid, ""); continue; }
      if (item.target?.kind !== "block") continue;
      const own = session.clipOfCard?.(item.uid);
      if (own) { add(own, ""); continue; }
      const clip = clippingOfString(host?.blockString?.(item.target.uid) || "");
      if (!clip) continue;
      let tree = [];
      try {
        const cover = host?.pdfCover?.(host?.blockString?.(clip.pdfUid) || "") || null;
        tree = cover?.pageUid ? host?.pdfHighlightTree?.(cover.pageUid) || [] : [];
      } catch { tree = []; }
      const shapes = highlightShapes(tree);
      const inside = highlightsInClips(shapes, [{ page: clip.page, frac: clip.frac }]);
      for (const s of shapes) if (inside.has(s.uid)) add(s.uid, s.color, clip.pdfUid);
    }
    return out;
  };
  const isHlCard = (item) => Boolean(item) && (item.kind === "highlight" || (item.target?.kind === "block" && (Boolean(session.clipOfCard?.(item.uid)) || Boolean(clippingOfString(host?.blockString?.(item.target.uid) || "")))));
  const runHlOnSelection = (uids) => {
    const rows = hlRowsOfItems(uids);
    if (!rows.length) { toast("No highlights in the selection"); return null; }
    return hlTrigger(rows, { manual: true });
  };
  const closeHlEditor = () => {
    const open = hlEditor;
    hlEditor = null;
    try { open?.close?.(); } catch { /* gone */ }
  };
  const openHlEditor = () => {
    if (disposed) return null;
    closeHlEditor();
    const made = openHlRulesEditor({
      doc,
      win,
      rules: hlRulesNow(),
      onSave: async (list) => {
        await session.setHlRules?.(list);
        if (!disposed && list.length) { try { readPane?.armHighlights?.(); } catch { /* pane */ } }
      },
      onClose: () => { if (hlEditor === made) hlEditor = null; },
    });
    hlEditor = made;
    root.append(made.el);
    made.focus?.();
    return made;
  };
  // ---- lift a photo back (Poster P4) ----
  // One lift at a time. Nothing is written until its Apply; closing the board or opening another lift ends the run.
  let liftRun = null;
  // Image cards whose quick look found corner marks: their card menu offers "Lift onto board…". L7: so does every
  // image card on a board that has print sheets, so the offer is still there after its toast fades or a reload.
  const liftOffers = new Map();
  const liftSheetsHere = () => { try { return sheetsOnBoard(host, boardUid).some((r) => !r.foreign); } catch { return false; } };
  const LIFT_AUTHOR_QUERY = "[:find ?title :in $ ?uid :where [?u :user/uid ?uid] [?u :user/display-page ?p] [?p :node/title ?title]]";
  const LIFT_HASH_QUERY = "[:find ?h :in $ ?u :where [?p :block/uid ?u] [?p :pdf/content-hash ?h]]";
  const closeLift = () => {
    const open = liftRun;
    liftRun = null;
    try { open?.close?.(); } catch { /* gone */ }
  };
  const liftInkKey = () => `plexus-diagram:lift-ink:${graph}:${boardUid}`;
  const liftInkShown = () => { try { return storage?.getItem?.(liftInkKey()) === "1"; } catch { return false; } };
  const showLiftInk = (on) => {
    try { if (on) storage?.setItem?.(liftInkKey(), "1"); else storage?.removeItem?.(liftInkKey()); } catch { /* private mode */ }
    root.classList?.toggle?.("pxd-root--lift-ink", on);
  };
  const hasRawLift = (b) => { for (const item of b?.items?.values?.() || []) if (item.lift?.layer === "raw") return true; return false; };
  root.classList?.toggle?.("pxd-root--lift-ink", liftInkShown());
  const pickPhoto = () => new Promise((resolve) => {
    if (disposed) { resolve(null); return; }
    const input = doc.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.setAttribute("accept", "image/*");
    input.className = "pxd-upload-input";
    input.style.display = "none";
    let settled = false;
    const done = (file) => { if (settled) return; settled = true; input.remove(); resolve(file || null); };
    input.addEventListener("change", () => done(input.files?.[0] || null), { once: true });
    input.addEventListener("cancel", () => done(null), { once: true });
    doc.body.append(input);
    try { input.click(); } catch { done(null); }
  });
  const liftAuthor = () => {
    try {
      const userUid = String(win?.roamAlphaAPI?.user?.uid?.() || "");
      const rows = userUid && typeof host?.q === "function" ? host.q(LIFT_AUTHOR_QUERY, userUid) : null;
      return rows?.[0]?.[0] ? String(rows[0][0]) : "";
    } catch { return ""; }
  };
  const liftContext = (kind, targetUid, photo, photoUrl = "") => ({
    doc,
    win,
    host,
    kind,
    targetUid,
    photo,
    photoUrl,
    session,
    board: () => board(),
    rects: () => rects(),
    blockText: readBlock,
    renderImage: async (spec, opts) => (await clippings()?.renderImage(spec, opts)) ?? null,
    pageText: async (pdfUid, n) => (await clippings()?.pageText(pdfUid, n, { waitMs: 15000 })) ?? null,
    // One read for the cards a lift's original could draw: a card made after the print was not on paper.
    createdAt: (uids) => {
      const out = new Map();
      for (const row of host?.pullMany?.(CREATED_PULL, uids) || []) {
        const uid = row?.[":block/uid"];
        if (typeof uid === "string" && Number.isFinite(row[":create/time"])) out.set(uid, row[":create/time"]);
      }
      return out;
    },
    imageHrefs: async (uids) => {
      const hrefs = new Map();
      for (const item of board()?.items?.values?.() || []) {
        if (item.kind !== "image" || (uids && !uids.includes(item.uid))) continue;
        const data = await dataUrlFor(imageSrc(item.string));
        if (data) hrefs.set(item.uid, data);
      }
      return hrefs;
    },
    pdfPageUid: (pdfUid) => { try { return host?.pdfCover?.(host?.blockString?.(pdfUid) || "", { fresh: true })?.pageUid || ""; } catch { return ""; } },
    authorTitle: liftAuthor,
    contentHash: (pageUid) => { try { const rows = host?.q?.(LIFT_HASH_QUERY, pageUid); return typeof rows?.[0]?.[0] === "string" ? rows[0][0] : ""; } catch { return ""; } },
    refreshClips: (pdfUid) => clippings()?.refresh(pdfUid),
    // MN-13: a printed text sheet's source as it reads now (an EPUB's book must be open in the reader); a mark to place
    // by hand opens its block in the sidebar; notes start with what the image helper reads, when it runs.
    textSource: (record) => {
      const src = record?.source || {};
      const book = src.kind === "epub" && epubPane?.epubUid?.() === src.uid ? epubPane.book?.() || null : null;
      return liftTextSource(record, { host, fetch: doc.defaultView?.fetch?.bind?.(doc.defaultView), book });
    },
    jumpTo: (source, blockId) => {
      const uid = source?.kind === "page" ? blockId : source?.kind === "web" ? source.cardUid : source?.kind === "epub" ? source.epubUid : "";
      if (uid) host?.openInSidebar?.(uid, "block");
    },
    canReadHandwriting: () => imageHelperOcr().ready(),
    readHandwriting: async (blob) => {
      const text = await imageHelperOcr().readImageBlob({ blob });
      if (text === null && !disposed) toast("Turn on the image helper to read handwriting");
      return text;
    },
    keepPhotos: readSetting("keep-lifted-photos") !== false,
    toast: (message) => { if (!disposed) toast(message); },
    mount: (el) => root.append(el),
    onLifted: (rows) => { hlTrigger(rows); },
    onClose: () => { liftRun = null; },
  });
  const startLift = (kind, targetUid, photo, photoUrl = "") => {
    if (!photo || !targetUid || disposed) return null;
    closeLift();
    liftRun = openLift(liftContext(kind, targetUid, photo, photoUrl));
    return liftRun;
  };
  const liftBoardPhoto = async () => {
    const photo = await pickPhoto();
    return photo ? startLift("board", boardUid, photo) : null;
  };
  const liftPdfPhoto = async (pdfUid) => {
    if (!pdfUid) return null;
    const photo = await pickPhoto();
    return photo ? startLift("pdf", pdfUid, photo) : null;
  };
  // An image card's picture, lifted: its bytes are read again, and the picture already in the graph is the kept photo.
  const liftImageCard = async (item) => {
    const src = imageSrc(item?.string || (item?.target?.uid ? readBlock(item.target.uid) : "") || "");
    const known = liftOffers.get(item?.uid);
    let photo = known?.file || null;
    if (!photo && src && typeof host?.getFile === "function") { try { photo = await host.getFile(src); } catch { photo = null; } }
    if (!photo) { toast("Couldn't read that picture"); return null; }
    return startLift("board", boardUid, photo, src);
  };
  // A picture dropped or pasted on its own: a quick look for corner marks (decoded small, given up after 1.5 s). With
  // marks the new card offers a lift; without, nothing changes.
  const offerLift = (file, cardUid) => {
    let knownIds = [];
    try { knownIds = knownSheetIds(sheetsOnBoard(host, boardUid)); } catch { knownIds = []; }
    void Promise.resolve(quickLook(file, { win, knownIds })).then((look) => {
      if (disposed || !look?.offer || !cardUid) return;
      liftOffers.set(cardUid, { file });
      chrome.toast.show({ message: "This looks like a printed sheet", action: { label: "Lift onto board?", run: () => { void liftImageCard(board()?.items?.get?.(cardUid) || { uid: cardUid }); } } });
    }).catch(() => {});
  };

  // ---- PDFs on their own pages ----
  // "Move PDFs to their own pages": dry run in a dialog, then one undo group. This board only.
  let pdfPagesDialog = null;
  // Resolves the command promise of the dialog on screen. Closing the dialog any other way than Apply (replaced by
  // another command, cancelled, the view disposed) settles it with null so nobody awaits it forever.
  let pdfPagesPending = null;
  const closePdfPagesDialog = () => {
    try { pdfPagesDialog?.close?.(); } catch { /* gone */ }
    pdfPagesDialog = null;
    const settle = pdfPagesPending;
    pdfPagesPending = null;
    settle?.(null);
  };
  const planPdfPages = async () => {
    const b = board();
    if (!b) return null;
    const store = parseStoreShared();
    const shaOf = new Map();
    for (const item of inlinePdfCards(b)) {
      const url = pdfMacroUrl(pdfSourceOfItem(item));
      if (!url || shaOf.has(url)) continue;
      let hit = null;
      try { hit = await store.findByUrl(url); } catch { hit = null; }
      shaOf.set(url, hit?.sha256 || "");
    }
    if (disposed || board() !== b) return null;
    return planPdfMigration(b, {
      graph: (() => { try { return String(host?.graphName?.() || graphOfWindow(win) || ""); } catch { return ""; } })(),
      urlOf: (item) => pdfMacroUrl(pdfSourceOfItem(item)),
      layoutOf: (id) => session.layoutOf?.(id) || null,
      findPage: ({ url }) => host?.findPdfPage?.({ url, sha: shaOf.get(url) || "" }) || null,
      pageExists: (title) => host?.pageExists?.(title) === true,
      titleFor: (item) => pdfDisplayTitle(item),
      aliasOf: (item) => aliasOfCard(item),
      refsOf: (item) => {
        let rows = [];
        try { rows = host?.q?.("[:find ?s :in $ ?u :where [?b :block/uid ?u] [?r :block/refs ?b] [?r :block/string ?s]]", item.uid) || []; } catch { rows = []; }
        return rows.map((row) => (Array.isArray(row) ? row[0] : row)).filter((v) => typeof v === "string");
      },
      now: () => Date.now(),
      newUid: () => host?.generateUid?.() || "",
    });
  };
  const movePdfsToPages = async () => {
    if (disposed) return null;
    closePdfPagesDialog();
    if (typeof host?.createPage !== "function" || typeof session.movePdfsToPages !== "function") { toast("Moving PDFs is not available here"); return null; }
    const plan = await planPdfPages();
    if (disposed || !plan) return null;
    if (!plan.moves.length) {
      toast(plan.skipped.length ? "No PDF on this board can move to its own page" : "Every PDF on this board already has its own page");
      return { moved: 0 };
    }
    return new Promise((resolve) => {
      pdfPagesPending = resolve;
      pdfPagesDialog = openPdfPagesDialog(doc, {
        count: plan.moves.length,
        lines: migrationLines(plan),
        onApply: () => {
          pdfPagesPending = null;
          closePdfPagesDialog();
          Promise.resolve(session.movePdfsToPages(plan)).then((res) => {
            if (disposed) return resolve(res);
            if (res?.refused) toast("This board changed. Run the command again");
            else if (res?.moved) toast(`Moved ${res.moved} ${res.moved === 1 ? "PDF" : "PDFs"} to ${res.moved === 1 ? "its own page" : "their own pages"}`, true);
            resolve(res);
          }, () => { if (!disposed) toast("Couldn't move the PDFs"); resolve(null); });
        },
        onCancel: () => { closePdfPagesDialog(); resolve(null); },
      });
      root.append(pdfPagesDialog.el);
      pdfPagesDialog.focus?.();
    });
  };
  // "Fold tables under captions": old-form table cards become a folded caption block over the table. Same dry-run
  // dialog, one undo entry. This board only.
  const foldTableCaptions = async () => {
    if (disposed) return null;
    closePdfPagesDialog();
    if (typeof session.foldTableCaptions !== "function") { toast("Folding tables is not available here"); return null; }
    const b = board();
    if (!b) return null;
    const plan = planTableCaptions(b, {
      graph: (() => { try { return String(host?.graphName?.() || graphOfWindow(win) || ""); } catch { return ""; } })(),
      layoutOf: (id) => session.layoutOf?.(id) || null,
      newUid: () => host?.generateUid?.() || "",
    });
    if (!plan.folds.length) {
      toast("Every table on this board already has a caption");
      return { folded: 0 };
    }
    const n = plan.folds.length;
    return new Promise((resolve) => {
      pdfPagesPending = resolve;
      pdfPagesDialog = openPdfPagesDialog(doc, {
        count: n,
        lines: tableCaptionLines(plan),
        label: "Fold tables under captions",
        headText: `Fold ${n} ${n === 1 ? "table" : "tables"} on this board under ${n === 1 ? "a caption" : "captions"}? `
          + "Each card becomes a one-line caption with the table folded under it, so the outline stops drawing every row.",
        applyText: "Fold",
        onApply: () => {
          pdfPagesPending = null;
          closePdfPagesDialog();
          Promise.resolve(session.foldTableCaptions(plan)).then((res) => {
            if (disposed) return resolve(res);
            if (res?.refused) toast("This board changed. Run the command again");
            else if (res?.folded) toast(`Folded ${res.folded} ${res.folded === 1 ? "table" : "tables"} under ${res.folded === 1 ? "a caption" : "captions"}`, true);
            resolve(res);
          }, () => { if (!disposed) toast("Couldn't fold the tables"); resolve(null); });
        },
        onCancel: () => { closePdfPagesDialog(); resolve(null); },
      });
      root.append(pdfPagesDialog.el);
      pdfPagesDialog.focus?.();
    });
  };
  // "Fold queries on this page": every {{query}} Roam draws on this board's page (outside every board) moves under a
  // folded caption. Same dry-run dialog, one undo entry.
  const foldPageQueries = async (plan = null) => {
    if (disposed) return null;
    closePdfPagesDialog();
    if (typeof session.queryFoldPlan !== "function" || typeof session.foldPageQueries !== "function") { toast("Folding queries is not available here"); return null; }
    const p = plan || session.queryFoldPlan();
    if (!p.folds.length) {
      toast("No open query on this page");
      return { folded: 0 };
    }
    const n = p.folds.length;
    const noun = n === 1 ? "query" : "queries";
    return new Promise((resolve) => {
      pdfPagesPending = resolve;
      pdfPagesDialog = openPdfPagesDialog(doc, {
        count: n,
        lines: queryFoldLines(p),
        label: "Fold queries on this page",
        headText: `Fold ${n} ${noun} on this page under ${n === 1 ? "a caption" : "captions"}? `
          + "Roam draws every open query before the page shows; a folded one runs when you open its caption.",
        applyText: "Fold",
        onApply: () => {
          pdfPagesPending = null;
          closePdfPagesDialog();
          Promise.resolve(session.foldPageQueries(p)).then((res) => {
            if (disposed) return resolve(res);
            if (res?.refused === "bulk") { /* the session already said why */ }
            else if (res?.refused) toast("This page changed. Run the command again");
            else if (res?.folded) toast(`Folded ${res.folded} ${res.folded === 1 ? "query" : "queries"} under ${res.folded === 1 ? "a caption" : "captions"}`, true);
            resolve(res);
          }, () => { if (!disposed) toast("Couldn't fold the queries"); resolve(null); });
        },
        onCancel: () => { closePdfPagesDialog(); resolve(null); },
      });
      root.append(pdfPagesDialog.el);
      pdfPagesDialog.focus?.();
    });
  };
  // After an open that Roam held: one quiet toast per page per device when the page has open queries. Never writes.
  const queryNudge = (entry) => {
    if (disposed || typeof session.queryFoldPlan !== "function") return false;
    let pageUid = "";
    try { pageUid = String(host?.blockPageUid?.(boardUid) || ""); } catch { pageUid = ""; }
    if (!pageUid) return false;
    const key = queryNudgeKey(graph, pageUid);
    let seen = false;
    try { seen = storage?.getItem?.(key) != null; } catch { seen = false; }
    if (!shouldNudgeQueries({ entry, seen })) return false;
    const plan = session.queryFoldPlan({ limit: 5000 });
    if (disposed || !plan.folds.length) return false;
    try { storage?.setItem?.(key, String(Date.now())); } catch { /* storage is optional */ }
    const k = plan.folds.length;
    const secs = Math.max(1, Math.round((Number(entry.firstPaintMs) - Number(entry.paintTaskMs)) / 100) / 10);
    chrome.toast.show({
      message: `Roam took ${secs} s to draw ${k} ${k === 1 ? "query" : "queries"} on this page before the board could show.`,
      action: { label: "Fold them", run: () => { void foldPageQueries(); } },
    });
    return true;
  };
  // "Fold sections in the outline" / "Unfold sections": Roam's own fold on the section blocks (never page or board
  // cards). A preview with the count, one undo entry. This board only.
  const foldSections = async (fold = true) => {
    if (disposed) return null;
    closePdfPagesDialog();
    if (typeof session.sectionFoldPlan !== "function" || typeof session.foldSections !== "function") { toast("Folding sections is not available here"); return null; }
    const plan = session.sectionFoldPlan(fold);
    if (plan.refused === "setting") { toast("Turn on \"Collapse outline\" in the Plexus settings to fold sections"); return { changed: 0, refused: "setting" }; }
    if (!plan.uids.length) { toast(plan.fold ? "Every section on this board is already folded" : "No section on this board is folded"); return { changed: 0 }; }
    const n = plan.uids.length;
    const noun = n === 1 ? "section" : "sections";
    const b = board();
    const titles = plan.uids.map((id) => b?.items.get(id)?.title || "Untitled section");
    const lines = titles.slice(0, 12);
    if (titles.length > lines.length) lines.push(`and ${titles.length - lines.length} more`);
    return new Promise((resolve) => {
      pdfPagesPending = resolve;
      pdfPagesDialog = openPdfPagesDialog(doc, {
        count: n,
        lines,
        label: plan.fold ? "Fold sections in the outline" : "Unfold sections",
        headText: plan.fold
          ? `Fold ${n} ${noun} in the Roam outline? Cards, pages and boards keep their contents; only the section rows collapse.`
          : `Unfold ${n} ${noun} in the Roam outline?`,
        applyText: plan.fold ? "Fold" : "Unfold",
        onApply: () => {
          pdfPagesPending = null;
          closePdfPagesDialog();
          Promise.resolve(session.foldSections(plan)).then((res) => {
            if (disposed) return resolve(res);
            if (res?.refused) toast("This board changed. Run the command again");
            else if (res?.changed) toast(`${plan.fold ? "Folded" : "Unfolded"} ${res.changed} ${res.changed === 1 ? "section" : "sections"}`, true);
            resolve(res);
          }, () => { if (!disposed) toast("Couldn't change the sections"); resolve(null); });
        },
        onCancel: () => { closePdfPagesDialog(); resolve(null); },
      });
      root.append(pdfPagesDialog.el);
      pdfPagesDialog.focus?.();
    });
  };
  // A PDF dropped from the computer: the file goes to its own page (an existing page with the same file is reused)
  // and the board gets a [[page]] card.
  const addPdfFiles = async (files, at) => {
    if (!files?.length) return;
    if (typeof host?.uploadFile !== "function" || typeof session.addPdfPageCards !== "function") { toast("PDF upload is not available here"); return; }
    const rows = [];
    const titles = new Set();
    const h = DEFAULT_SIZES.pdf?.h || 420;
    let failed = 0;
    for (const file of files) {
      let sha = "";
      try { sha = await sha256Hex(new Uint8Array(await file.arrayBuffer())); } catch { sha = ""; }
      if (disposed) return;
      const pos = { x: at.x, y: at.y + rows.length * (h + 24) };
      const found = sha ? host?.findPdfPage?.({ sha }) : null;
      if (found?.title && found.pdfUid) { rows.push({ title: found.title, ...pos }); continue; }
      // Roam's own page for this file (highlights only): its :pdf/url is the file, so nothing is uploaded again.
      let known = "";
      try { known = found?.uid ? host?.pdfPageUrl?.(found.uid) || "" : ""; } catch { known = ""; }
      if (found?.title && known) { rows.push({ title: found.title, pageUid: found.uid, url: known, ...pos }); continue; }
      let url = "";
      try { url = await host.uploadFile(file); } catch (err) {
        if (err?.message === "upload-unavailable") { if (!disposed) toast("PDF upload is not available here"); return; }
        failed += 1;
        continue;
      }
      if (disposed) return;
      if (found?.title) { rows.push({ title: found.title, pageUid: found.uid, url, ...pos }); continue; }
      const title = uniquePageTitle(pdfPageBaseTitle({ fileName: file?.name || "" }), (t) => titles.has(t) || host?.pageExists?.(t) === true);
      titles.add(title);
      rows.push({ title, newPage: true, pageUid: host?.generateUid?.() || undefined, url, ...pos });
    }
    if (!rows.length) { if (failed) toast("Couldn't upload the PDF"); return; }
    const made = await Promise.resolve(session.addPdfPageCards(rows)).catch(() => null);
    if (disposed) return;
    if (Array.isArray(made) && made.length) { ctl.select(made); toast(failed ? `Added ${made.length} of ${files.length} PDFs` : `Added ${made.length} ${made.length === 1 ? "PDF" : "PDFs"}`, true); }
  };
  // The PDF's real name for the Ask AI chips and the context (the same name the Add panel row shows).
  const askPdfName = (pdfUid, url) => {
    try { return pdfNameOf({ uid: pdfUid || "", url: url || "" }).title || ""; } catch { return ""; }
  };
  const openBasketAsk = () => openAskAI({
    multi: {
      basket: askBasket,
      jump: (part, n) => { if (part?.kind !== "image" && part?.pdfUid) void itemsR?.openPdfAt?.(part.pdfUid, n || 1); },
    },
    pdfName: (part) => (part?.url || part?.pdfUid ? askPdfName(part.pdfUid, part.url) : ""),
    document: doc,
    toast: (message) => toast(message),
    addCard: ({ markdown, parts }) => parseActions().insertAnswerCard({
      markdown,
      pdfUid: parts?.[0]?.pdfUid || "",
      pdfBlockUid: pdfBlockOfCard(parts?.[0]?.pdfUid || ""),
      sources: (parts || []).map((p) => ({ pdfUid: p.pdfUid || "", url: p.url || "", ...(p.source || {}) })),
    }),
  });
  let basketPill = null;
  const paintBasketPill = () => {
    const n = askBasket.size();
    if (!n) { basketPill?.remove(); basketPill = null; return; }
    if (!basketPill) {
      basketPill = doc.createElement("button");
      basketPill.type = "button";
      basketPill.className = "pxd-basket pxd-chrome";
      basketPill.setAttribute("data-tip", "ask.basket");
      for (const type of ["pointerdown", "mousedown", "dblclick"]) basketPill.addEventListener(type, (event) => event.stopPropagation());
      basketPill.addEventListener("click", (event) => { event.stopPropagation(); openBasketAsk(); });
      root.append(basketPill);
    }
    basketPill.textContent = pillText(n);
    basketPill.setAttribute("aria-label", `Ask AI about ${n} part${n === 1 ? "" : "s"}`);
  };
  const offBasketPill = askBasket.subscribe(paintBasketPill);
  paintBasketPill();
  const pdfCardUidFor = (pdfUid, url) => {
    const items = [...(board()?.items.values() || [])].filter((it) => it?.kind === "pdf");
    if (pdfUid && items.some((it) => it.uid === pdfUid)) return pdfUid;
    return pdfCardForUrl(url, items.map((it) => ({ uid: it.uid, source: pdfSourceOfItem(it) }))) || "";
  };
  const metaQueued = new Set();
  let metaTail = Promise.resolve();
  // The title the cover warm read from page 1, when no parse names the PDF.
  const warmTitleOf = (key) => {
    const face = coverFaces.get(key);
    const title = typeof face?.pageTitle === "string" ? cleanPdfTitle(face.pageTitle) : "";
    return title ? { pageTitle: title, lines: face.titleLines || [] } : null;
  };
  notePdfMeta = (url) => {
    const key = typeof url === "string" ? url.trim() : "";
    if (!key) return "";
    const parsedOnly = parsedTitles.get(key) || "";
    if (!parsedOnly) noteStoredTitle(key);
    const warm = parsedOnly ? null : warmTitleOf(key);
    const parsedKnown = parsedOnly || warm?.pageTitle || "";
    const evidence = parsedOnly ? parsedEvidence.get(key) : warm;
    try { probePdfjs(); } catch { return parsedKnown; }
    if (!pdfMeta) return parsedKnown;
    const meta = cleanPdfTitle(pdfMeta.title(key));
    // A metadata Title that only repeats the journal banner of page 1 loses to the page's own title.
    const banner = meta && parsedKnown && isMetaBanner(meta, { pageTitle: parsedKnown, lines: evidence?.lines || [] });
    const known = (banner ? "" : meta) || parsedKnown;
    if (!known && !metaQueued.has(key)) {
      metaQueued.add(key);
      const meta = pdfMeta;
      const job = metaTail.then(() => meta.want(key)).catch(() => "");
      metaTail = job.then(() => {}, () => {});
      job.then((got) => {
        if (disposed || !got) return;
        repaintPdfTitlesSoon();
        try {
          if (readPane?.isOpen?.() !== true) return;
          const card = board()?.items.get(readPane.cardUid?.() || "");
          if (card && typeof readPane.setTitle === "function") readPane.setTitle(pdfDisplayTitle(card));
          readPane.refreshCards?.();
        } catch { /* title */ }
      });
    }
    return known;
  };
  pdfDisplayTitle = (card, source) => {
    const src = typeof source === "string" && source ? source : pdfSourceOfItem(card);
    const url = pdfMacroUrl(src);
    // A [[page]] PDF card is a PDF on its own page: the page title names it, never a parsed or metadata title.
    // The card's title is its alias or the page name (board.js), so an alias still wins.
    const pageName = typeof card?.target?.page === "string" && card.target.page ? (aliasOfCard(card) || pdfPageName(card.target.page)) : "";
    const ownPage = pageName ? coverModel({ alias: pageName }).title : "";
    if (ownPage && ownPage !== "PDF") return ownPage;
    // The page-1 identity names the paper; the file's metadata Title only stands in until it is known.
    const identTitle = url ? identTitleOf(url) : "";
    const metadataTitle = url && !identTitle ? notePdfMeta(url) : "";
    let cover = null;
    try { cover = src ? host?.pdfCover?.(src) : null; } catch { cover = null; }
    return coverModel({
      metadataTitle,
      identTitle,
      alias: aliasOfCard(card),
      text: textOfCard(card, src),
      title: typeof cover?.title === "string" ? cover.title : "",
      url: (typeof cover?.url === "string" && cover.url) || url,
      count: cover?.count,
    }).title;
  };
  const ensurePdfWarm = () => {
    if (pdfWarm) return pdfWarm;
    probePdfjs();
    pdfWarm = createPdfWarm({
      doc,
      root,
      host,
      store: ensureCoverStore(),
      timers: warmTimers,
      // Looked up per call: pdf.js may turn up after the warm was made. No renderer yet reads as busy for a
      // title (nothing is stored) and as no image for a cover (the hidden reader draws it).
      renderFirst: (spec) => {
        if (!firstPage) return spec?.titleOnly ? { busy: true } : null;
        return spec?.titleOnly && firstPage.busy() ? { busy: true } : firstPage.render(spec);
      },
    });
    return pdfWarm;
  };
  // R8 LB-a: the library's PDF covers. The same store and key as the board's cards; its own warm instance so a
  // library cover does not spend the board's WARM_MAX, with the same renderer (pdf.js page 1, else the hidden reader).
  let libWarm = null;
  const libCoverSrc = createCoverSrcCache();
  const ensureLibWarm = () => {
    if (libWarm) return libWarm;
    probePdfjs();
    libWarm = createPdfWarm({
      doc,
      root,
      host,
      store: ensureCoverStore(),
      timers: warmTimers,
      max: 1000,
      renderFirst: (spec) => {
        if (!firstPage) return spec?.titleOnly ? { busy: true } : null;
        return firstPage.busy() ? (spec?.titleOnly ? { busy: true } : null) : firstPage.render(spec);
      },
    });
    return libWarm;
  };
  const coverFreeFns = new Set();
  const libraryCoverPeek = async (url) => {
    const key = coverKey(url);
    if (!key) return null;
    if (libCoverSrc.has(key)) return libCoverSrc.get(key);
    const face = coverFaces.get(key);
    if (face?.state === "ready" && face.src) return face.src;
    let record = null;
    try { record = await ensureCoverStore().get(key); } catch { record = null; }
    const image = imageOfCover(record);
    const src = image ? await srcOfCover(image) : "";
    if (src) libCoverSrc.set(key, src);
    return src || null;
  };
  const libraryCoverMake = async (url, string) => {
    const key = coverKey(url);
    const uid = /^\(\(([^()\s]+)\)\)$/.exec(String(string || "").trim())?.[1] || "";
    // A board going away is not the PDF failing: the cell tries again in the next board's library.
    if (disposed || !coverWarmOn()) return { busy: true };
    if (!key || !uid || !isRoamGraphFile(key, graph)) return null;
    let hash = "";
    try { const c = host?.pdfCover?.(string); hash = typeof c?.hash === "string" ? c.hash.trim() : ""; } catch { hash = ""; }
    const warm = ensureLibWarm();
    // R8 LB-d4: the session's cap is spent: a failure for the session, not a retry.
    if (warm.full?.()) return null;
    // Only the hidden Roam reader can draw this one (no pdf.js, or an encrypted upload) and a Roam reader is in view:
    // busy before a job starts. Cells pdf.js can draw still go ahead.
    if ((!firstPage || !firstPageAllowed(key)) && warm.readerInView?.()) return { busy: true };
    const jobUid = `lib:${uid}`;
    let record = null;
    try { record = await warm.request({ uid: jobUid, blockUid: uid, url: key, ...(hash ? { hash } : {}) }); } catch { record = null; }
    if (disposed) return { busy: true };
    const outcome = warm.outcome(jobUid);
    // Skipped (a Roam reader is open, no renderer yet) or still idle is not a failure: try again later.
    if (!record && (outcome === "skipped" || outcome === "idle" || outcome === "loading")) return { busy: true };
    const image = imageOfCover(record);
    const src = image ? await srcOfCover(image) : "";
    if (!src) return null;
    libCoverSrc.set(key, src);
    // A PDF card on this board waiting for the same cover reads it again.
    const face = coverFaces.get(key);
    if (face && face.state !== "ready") dropCover(key);
    return { src };
  };
  const libraryCoverSource = {
    peek: (url) => libraryCoverPeek(url),
    make: (url, string) => libraryCoverMake(url, string),
    // R8 LB-d3: only files in Roam's own storage for this graph get a cover made.
    allow: (url) => isRoamGraphFile(coverKey(url), graph),
    // R8 LB-d2: "Prepare PDF covers in the background" off means the library makes none either; peek still paints.
    busy: () => !coverWarmOn() || gesturing || disposed || suspended || Boolean(pdfWarm?.running?.()) || Boolean(firstPage?.busy?.())
      || readPane?.isOpen?.() === true || Boolean(pdfFlip?.live?.()),
    // R10 Y2: told when a board gesture ends, so the library's cover queue starts then instead of after its busy wait.
    onFree: (fn) => {
      if (typeof fn !== "function") return () => {};
      coverFreeFns.add(fn);
      return () => coverFreeFns.delete(fn);
    },
    budget: () => (notedSpeedFlags().bgBudget === false ? null : sharedBgBudget()),
  };
  // R9 B3: roam-plexus drawings and library shapes in the library. One adapter per board; read-only. Its covers wait
  // on the board's gesture, suspend, read-pane and PDF-flip checks (not the PDF-cover setting) and share the budget.
  const plexusLib = createPlexusLibrary({
    win,
    host,
    setting: () => readSetting("interop") !== false,
    idle: (fn) => timers.bgIdle(fn, "plexus-library"),
    busy: () => gesturing || disposed || suspended || Boolean(pdfWarm?.running?.()) || Boolean(firstPage?.busy?.())
      || readPane?.isOpen?.() === true || Boolean(pdfFlip?.live?.()),
  });
  // A mount that throws later must not leave the adapter's window listeners behind.
  onFail.push(() => plexusLib.dispose());
  // The settings handler re-checks the adapter: interop on or off tells the library's listeners as well.
  const plexusListeners = new Set();
  const libraryPlexus = {
    ...plexusLib,
    onChange(fn) {
      if (typeof fn !== "function") return () => {};
      const off = plexusLib.onChange(fn);
      plexusListeners.add(fn);
      return () => { off(); plexusListeners.delete(fn); };
    },
    cover: { ...plexusLib.cover, budget: libraryCoverSource.budget },
  };
  const plexusRecheck = () => {
    if (!plexusLib.available()) plexusLib.cover.cancel();
    for (const fn of [...plexusListeners]) { try { fn(); } catch { /* listener */ } }
  };
  const coverReport = () => ({
    on: coverWarmOn(),
    pdfjs: pdfjsProbe || { found: null },
    firstPage: firstPage ? firstPage.report() : null,
    warm: pdfWarm ? pdfWarm.report() : null,
    lib: libWarm ? libWarm.report() : null,
    why: warmWhy,
    titles: [...coverFaces.entries()].map(([url, face]) => ({
      url: url.slice(-12),
      state: face?.state || "",
      title: typeof face?.pageTitle === "string" ? face.pageTitle.slice(0, 60) : null,
      stale: face?.titleStale === true,
      tries: titleTries.get(url) || 0,
    })),
  });
  const pdfBlockUid = (item) => {
    if (item?.target?.kind === "block" && typeof item.target.uid === "string" && item.target.uid) return item.target.uid;
    return typeof item?.uid === "string" ? item.uid : "";
  };
  // A card uid -> the pdf block it shows (a [[page]] or ((ref)) card points elsewhere). Pins live under that block.
  const pdfBlockOfCard = (cardUid) => {
    const item = cardUid ? board()?.items.get(cardUid) : null;
    return item?.kind === "pdf" ? pdfBlockUid(item) : (cardUid || "");
  };
  // W7 Z1-1 (speed flag coverKeyMemo): a PDF card that points at another block read that block's string from Roam
  // (a pull) for its cover key on every canvas paint, cover warm and sharp-cover pass: 343 ms of Roam pull in a
  // rail-zoom run on the stress board. The key is kept per card while the board object and the card's own string
  // are the same (a data change rebuilds the board), and at most COVER_ROWS_TTL_MS, like coverRowsIndex.
  const coverKeyMemo = new Map();
  const coverKeyStats = { reads: 0, hits: 0, flagReads: 0 };
  // F1b-1: a loop reads the flag once at its top and hands it to coverUrlOf / canvasCoverOf; a lone call reads it itself.
  const coverKeyMemoOn = () => { coverKeyStats.flagReads += 1; try { return notedSpeedFlags().coverKeyMemo !== false; } catch { return false; } };
  const coverUrlOf = (item, memoOn) => {
    if (!item) return coverKey(pdfMacroUrl(pdfSourceOfItem(item)));
    if (!(memoOn === undefined ? coverKeyMemoOn() : memoOn)) return coverKey(pdfMacroUrl(pdfSourceOfItem(item)));
    const current = board();
    const at = Date.now();
    const memo = typeof item.uid === "string" ? coverKeyMemo.get(item.uid) : null;
    if (memo && memo.board === current && memo.string === item.string && memo.target === (item.target?.uid || "") && Math.abs(at - memo.at) < COVER_ROWS_TTL_MS) {
      coverKeyStats.hits += 1;
      return memo.key;
    }
    coverKeyStats.reads += 1;
    const key = coverKey(pdfMacroUrl(pdfSourceOfItem(item)));
    if (typeof item.uid === "string") {
      if (memo?.board !== current && coverKeyMemo.size > 4096) coverKeyMemo.clear();
      coverKeyMemo.set(item.uid, { board: current, string: item.string, target: item.target?.uid || "", at, key });
    }
    return key;
  };
  const wholePage = (value) => {
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 ? n : null;
  };
  // PXD-1: one walk of the board's highlights per board (and at most per 30 s, for page urls that change under a
  // board that did not), keyed by cover. Each PDF card walked every item with two host reads per highlight on every
  // shell paint: ~150 ms of the PhD main board's open tail and its zoom-in to detail.
  let coverRowsMemo = null;
  const COVER_ROWS_TTL_MS = 30000;
  const coverRowsIndex = () => {
    const current = board();
    const at = Date.now();
    if (coverRowsMemo && coverRowsMemo.board === current && Math.abs(at - coverRowsMemo.at) < COVER_ROWS_TTL_MS) return coverRowsMemo.byKey;
    const byKey = new Map();
    for (const other of current?.items.values() || []) {
      if (other?.kind !== "highlight" || !other.target?.uid) continue;
      let pageUid = "";
      let pageUrl = "";
      try { pageUid = host?.blockPageUid?.(other.target.uid) || ""; } catch { pageUid = ""; }
      try { pageUrl = pageUid ? (host?.pdfPageUrl?.(pageUid) || "") : ""; } catch { pageUrl = ""; }
      const key = coverKey(pageUrl);
      if (!key) continue;
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push({ page: other.highlight?.page, color: other.highlight?.color || "", highlight: other.highlight });
    }
    coverRowsMemo = { board: current, at, byKey };
    return byKey;
  };
  const rowsForCover = (url) => {
    const key = coverKey(url);
    if (!key) return [];
    return [...coverRowsIndex().get(key) || []];
  };
  const ticksFor = (url, pageCount) => {
    const rows = rowsForCover(url);
    const ticks = densityTicks(rows, pageCount);
    const total = Number(pageCount);
    const pages = [];
    for (const row of rows) {
      const page = wholePage(row?.page) || wholePage(row?.highlight?.page);
      if (!page || !Number.isInteger(total) || total < 1 || page > total) continue;
      pages.push(page);
    }
    return ticks.map((tick, i) => (pages[i] != null ? { ...tick, page: pages[i] } : tick));
  };
  const sharpStore = createSharpStore({ revoke: (src) => globalThis.URL?.revokeObjectURL?.(src), later: (fn, ms) => timers.later(fn, ms) });
  const sharpFaces = { get: (url) => sharpStore.get(url) };
  let sharpTimer = null;
  const sharpOf = (url, face) => {
    const sharp = sharpFaces.get(url);
    if (!sharp?.src || !(Number(sharp.w) > Number(face?.w || 0))) return face;
    return {
      ...face,
      state: face?.state === "loading" || !face?.state ? "ready" : face.state,
      src: sharp.src,
      w: sharp.w,
      h: sharp.h ?? face?.h ?? null,
    };
  };
  const presentFace = (url, face) => {
    if (!face || face.state === "loading") return sharpOf(url, { state: "loading", w: face?.w ?? null });
    return sharpOf(url, {
      state: face.state,
      src: face.src || "",
      w: face.w ?? null,
      h: face.h ?? null,
      ticks: ticksFor(url, face.pageCount),
      lastPage: face.lastPage ?? null,
      pageCount: face.pageCount ?? null,
    });
  };
  const imageOfCover = (record) => {
    if (!record || typeof record !== "object") return null;
    const last = readSetting("pdf-cover") === "last-read";
    const primary = last ? record.last : record.first;
    const fallback = last ? record.first : record.last;
    return primary || fallback || null;
  };
  const uidForCoverUrl = (url) => {
    const key = coverKey(url);
    if (!key) return "";
    const memoOn = coverKeyMemoOn();
    for (const item of board()?.items.values() || []) {
      if (item?.kind === "pdf" && coverUrlOf(item, memoOn) === key) return item.uid;
    }
    return "";
  };
  const titleFace = (record) => ({
    pageTitle: typeof record?.pageTitle === "string" ? record.pageTitle : null,
    titleStale: record?.titleStale === true,
    titleLines: Array.isArray(record?.titleLines) ? record.titleLines : [],
  });
  const emptyFace = (state, record) => ({
    state: state === "ready" ? "none" : state,
    src: "",
    w: record?.w ?? null,
    h: record?.h ?? null,
    lastPage: record?.lastPage ?? null,
    pageCount: record?.pageCount ?? null,
    ...titleFace(record),
  });
  const srcOfCover = async (image) => {
    if (typeof image === "string") return image.startsWith("data:") ? image : "";
    const data = await blobToDataUrl(image);
    return typeof data === "string" && data.startsWith("data:") ? data : "";
  };
  // A loaded cover repaints the cards that show it; covers that land in one turn share one pass.
  // Repainting every shell per cover was 14.5 s on the PhD main board (122 PDF covers × 1,512 shells).
  let coverRepaint = null;
  let coverJob = null;
  let coverRepaintCalls = 0;
  const coverRepaintUids = [];
  // Overview CSS hides the PDF body. A detached shell and a shell outside the attach rect are the same:
  // painting them is work the user cannot see. storedDerived off keeps today's full walk.
  const coverCullOn = () => {
    try { return notedSpeedFlags().storedDerived !== false; } catch { return true; }
  };
  const coverBodyOnScreen = (item) => {
    if (tier === "overview") return false;
    if (itemsR.attachedUid?.(item.uid) !== true) return false;
    if (!(size.width > 0) || !(size.height > 0)) return true;
    const rect = rects().get(item.uid);
    if (!rect || !(rect.w > 0) || !(rect.h > 0)) return false;
    return rectsIntersect(rect, visibleWorldRect(vp, size, ATTACH_MARGIN));
  };
  const takeCoverUids = (urls) => {
    const uids = [];
    const cull = coverCullOn();
    const memoOn = coverKeyMemoOn();
    for (const item of board()?.items.values() || []) {
      if (item?.kind !== "pdf" || !urls?.has(coverUrlOf(item, memoOn))) continue;
      if (cull && !coverBodyOnScreen(item)) continue;
      uids.push(item.uid);
    }
    coverRepaintCalls += 1;
    coverRepaintUids.push(...uids);
    return uids;
  };
  const repaintForCover = (url) => {
    if (disposed) return;
    // Covers land from IndexedDB after an open. Six cards per part, then the highlight count on its own,
    // on the shared budget (partMs 20). bgBudget off still repaints in one turn.
    if (notedSpeedFlags().bgBudget !== false) {
      if (!coverRepaint) {
        coverRepaint = new Set();
        const step = createCoverRepaintJob({
          takeUrls: () => {
            const urls = coverRepaint;
            coverRepaint = null;
            return takeCoverUids(urls);
          },
          repaint: (part) => itemsR.repaintItems(part),
          count: () => { try { refreshPdfHighlightCounts(); } catch { /* count */ } },
        });
        coverJob = timers.bgRun(() => {
          if (disposed) { coverJob = null; coverRepaint = null; return true; }
          const done = step() === true;
          if (done) coverJob = null;
          return done;
        }, { label: "covers", partMs: 20, direct: true });
      }
      coverRepaint.add(url);
      return;
    }
    if (!coverRepaint) {
      coverRepaint = new Set();
      const run = () => {
        const urls = coverRepaint;
        coverRepaint = null;
        if (disposed || !urls?.size) return;
        const uids = takeCoverUids(urls);
        if (uids.length) itemsR.repaintItems(uids);
        try { refreshPdfHighlightCounts(); } catch { /* count */ }
      };
      Promise.resolve().then(run);
    }
    coverRepaint.add(url);
  };
  const loadCover = (url) => {
    const gen = (coverGen.get(url) || 0) + 1;
    coverGen.set(url, gen);
    coverFaces.set(url, { state: "loading" });
    let pending = null;
    try { pending = ensureCoverStore().get(url); } catch { pending = Promise.resolve(null); }
    Promise.resolve(pending).then(async (record) => {
      if (disposed || coverGen.get(url) !== gen) return;
      const image = imageOfCover(record);
      if (!image) {
        const warm = pdfWarm ? pdfWarm.outcome(uidForCoverUrl(url)) : "idle";
        coverFaces.set(url, emptyFace(coverState(null, warm), record));
      } else {
        const src = await srcOfCover(image);
        if (disposed || coverGen.get(url) !== gen) return;
        coverFaces.set(url, src
          ? { state: "ready", src, w: record?.w ?? null, h: record?.h ?? null, lastPage: record?.lastPage ?? null, pageCount: record?.pageCount ?? null, ...titleFace(record) }
          : emptyFace("error", record));
      }
      repaintForCover(url);
      if (underlay.isShown()) { ovDirty = true; schedule(); }
      if (!disposed && typeof record?.pageTitle === "string" && record.pageTitle) {
        try { readPane?.refreshCards?.(); } catch { /* switcher */ }
      }
      scheduleSharpCovers();
    }).catch(() => {
      if (disposed || coverGen.get(url) !== gen) return;
      coverFaces.set(url, emptyFace("none", null));
      repaintForCover(url);
    });
  };
  // R4: decoded cover images for the canvas boxes (gesture-underlay paintCovers). A card with a cover in coverFaces
  // gets its image once it has decoded; the decode redraws the canvas. Capped like the faces.
  const canvasCovers = new Map();
  const CANVAS_COVERS_MAX = 320;
  const PUBLIC_COVER_URL = /^https?:\/\//i;
  const ENC_COVER_URL = /\.enc(?:[?#]|$)/i;
  const canvasCoverOf = (item, memoOn) => {
    if (!item || (item.kind !== "pdf" && item.kind !== "image")) return null;
    try { if (notedSpeedFlags().canvasCovers === false) return null; } catch { return null; }
    let src = null;
    if (item.kind === "pdf") {
      let key = "";
      const memo = memoOn === undefined ? coverKeyMemoOn() : memoOn;
      if (memo) { try { key = coverUrlOf(item, true); } catch { key = ""; } } else key = coverKey(pdfMacroUrl(pdfSourceOf(item)));
      if (!key) return null;
      const face = coverFaces.get(key);
      // A card never built (overview canvas) asks the cover store once; the load redraws the canvas.
      if (!face) { loadCover(key); return null; }
      // PXD-1: the image only. presentFace also builds the highlight ticks, a walk of every board item per PDF card,
      // and this runs per card on every canvas frame (map-tier pan on the PhD main board: ~50 ms a frame).
      src = face.state !== "loading" ? sharpOf(key, { state: face.state, src: face.src || "", w: face.w ?? null })?.src : null;
    } else {
      // Standalone public non-.enc image cards on an unencrypted graph can also draw straight on the burst/overview
      // canvas so fast panning across a figure gallery never flashes plain grey boxes.
      const encrypted = typeof host?.graphEncrypted === "function"
        ? host.graphEncrypted()
        : (typeof host?.isEncrypted === "function" ? host.isEncrypted() : null);
      if (encrypted !== false) return null;
      const parsed = parseLoneImage(item.string);
      if (!parsed || !PUBLIC_COVER_URL.test(parsed.url) || ENC_COVER_URL.test(parsed.url)) return null;
      src = parsed.url;
    }
    if (!src) return null;
    let img = canvasCovers.get(src);
    if (!img) {
      const Img = win?.Image;
      if (typeof Img !== "function") return null;
      img = new Img();
      img.decoding = "async";
      img.onload = () => {
        if (disposed) return;
        ovDirty = true;
        if (underlay.isShown()) schedule();
      };
      img.src = src;
      canvasCovers.set(src, img);
      if (canvasCovers.size > CANVAS_COVERS_MAX) canvasCovers.delete(canvasCovers.keys().next().value);
      return null;
    }
    return img.complete && img.naturalWidth > 0 ? img : null;
  };
  const coverImageFor = (url) => {
    const key = coverKey(url);
    if (!key) return null;
    const face = coverFaces.get(key);
    const sharp = sharpFaces.get(key);
    if (face?.state === "loading") {
      if (sharp?.src) return { state: "ready", src: sharp.src, w: sharp.w, h: sharp.h ?? null };
      return { state: "loading" };
    }
    if (face) return presentFace(key, face);
    loadCover(key);
    if (sharp?.src) return { state: "ready", src: sharp.src, w: sharp.w, h: sharp.h ?? null };
    return { state: "loading" };
  };
  const refreshSharpCovers = () => {
    sharpTimer = null;
    if (disposed || gesturing) return;
    try { probePdfjs(); } catch { return; }
    if (!firstPage) return;
    if (firstPage.busy()) {
      sharpTimer = timers.later(() => refreshSharpCovers(), 400);
      return;
    }
    const dpr = Number(win?.devicePixelRatio) > 0 ? Number(win.devicePixelRatio) : 1;
    const zoom = Number(vp?.zoom) > 0 ? Number(vp.zoom) : 1;
    const view = size.width ? visibleWorldRect(vp, size, 0) : null;
    const cards = [];
    const memoOn = coverKeyMemoOn();
    for (const item of board()?.items.values() || []) {
      if (!item || item.kind !== "pdf") continue;
      const url = coverUrlOf(item, memoOn);
      if (!url || !firstPageAllowed(url)) continue;
      const rect = rects().get(item.uid);
      if (!rect) continue;
      cards.push({ url, cardW: rect.w, collapsed: item.collapsed, onScreen: !view || rectsIntersect(rect, view) });
    }
    const picked = sharpPick({
      cards,
      zoom,
      dpr,
      tier,
      gesturing,
      coverW: (url) => sharpFaces.get(url)?.w || coverFaces.get(url)?.w || COVER_MAX_W,
    });
    if (!picked) return;
    const token = sharpStore.begin(picked.url);
    Promise.resolve(firstPage.render({ url: picked.url, maxW: picked.maxW, title: false })).then((result) => {
      if (disposed) return;
      if (!sharpStore.current(picked.url, token)) return;
      if (!result?.blob || typeof globalThis.URL?.createObjectURL !== "function") {
        sharpStore.fail(picked.url, token, picked.maxW);
        scheduleSharpCovers();
        return;
      }
      let src = "";
      try { src = globalThis.URL.createObjectURL(result.blob); } catch { src = ""; }
      if (!src) {
        sharpStore.fail(picked.url, token, picked.maxW);
        scheduleSharpCovers();
        return;
      }
      // Record the size we asked for. A render that comes back smaller must not
      // be queued again, or each new blob rebuilds the card and drops the flipper.
      const drawn = Number(result.w) > 0 ? Number(result.w) : 0;
      if (!sharpStore.commit(picked.url, token, { src, w: Math.max(drawn, picked.maxW), h: result.h || 0, failed: false })) return;
      // WS10: a sharp cover only changes PDF cards; a big board repaints those in budgeted parts.
      if (bigPdfRepaint()) pdfTitlesSoon();
      else { try { itemsR?.repaintStyles?.(); } catch { /* paint */ } }
      try { syncPdfFlip?.(); } catch { /* flip follows the new paper */ }
      scheduleSharpCovers();
    }).catch(() => {
      if (disposed) return;
      if (sharpStore.fail(picked.url, token, picked.maxW)) scheduleSharpCovers();
    });
  };
  const scheduleSharpCovers = () => {
    if (disposed || sharpTimer) return;
    sharpTimer = timers.later(() => {
      sharpTimer = null;
      if (disposed || gesturing) return;
      refreshSharpCovers();
    }, 250);
  };
  const dropCover = (url) => {
    const key = coverKey(typeof url === "string" ? url : "");
    if (!key) return;
    coverFaces.delete(key);
    coverGen.set(key, (coverGen.get(key) || 0) + 1);
    if (disposed) return;
    if (bigPdfRepaint()) pdfTitlesSoon();
    else itemsR.repaintStyles();
  };
  // A title-only pass leaves the images alone: merge the new title into the ready face so the cover stays
  // painted (dropCover would show the skeleton until the store read finishes).
  const refreshCoverTitle = (url, record) => {
    const face = coverFaces.get(url);
    if (disposed || !face || face.state !== "ready" || !record) return false;
    coverFaces.set(url, { ...face, ...titleFace(record) });
    if (bigPdfRepaint()) pdfTitlesSoon();
    else itemsR.repaintStyles();
    if (typeof record.pageTitle === "string" && record.pageTitle) {
      try { readPane?.refreshCards?.(); } catch { /* switcher */ }
    }
    return true;
  };
  const forgetCovers = () => {
    const keys = new Set([...coverFaces.keys(), ...coverGen.keys()]);
    coverFaces.clear();
    for (const key of keys) coverGen.set(key, (coverGen.get(key) || 0) + 1);
  };
  const clearFlashedMarks = () => {
    for (const node of flashedMarks) node.classList?.remove("pxd-read__mark-flash");
    flashedMarks.length = 0;
  };
  // flashParts lives inside the pane and scrolls. Hover only toggles the same class.
  const flashPaneMarks = (highlightUid, on) => {
    clearFlashedMarks();
    if (!on || typeof highlightUid !== "string" || !highlightUid) return;
    if (readPane?.isOpen?.() !== true) return;
    const card = board()?.items.get(readPane.cardUid?.() || "");
    if (!card || card.kind !== "pdf") return;
    const pdfUrl = coverUrlOf(card);
    if (!pdfUrl) return;
    let pageUid = "";
    let pageUrl = "";
    try { pageUid = host?.blockPageUid?.(highlightUid) || ""; } catch { pageUid = ""; }
    try { pageUrl = pageUid ? (host?.pdfPageUrl?.(pageUid) || "") : ""; } catch { pageUrl = ""; }
    if (coverKey(pageUrl) !== pdfUrl) return;
    const live = root.querySelector?.(".pxd-read__live");
    const nodes = live?.querySelectorAll?.(PDF_MARK) || [];
    for (const node of nodes) {
      let found = null;
      try { found = uidFromMark(node); } catch { found = null; }
      if (found?.uid !== highlightUid) continue;
      node.classList?.add("pxd-read__mark-flash");
      flashedMarks.push(node);
    }
  };
  const readerIsLive = () => {
    try {
      if (readPane?.isOpen?.() === true) return true;
      if (pdfFlip?.live?.()) return true;
      const nodes = root.querySelectorAll?.(".rm-pdf-container") || [];
      for (const node of nodes) {
        if (typeof node.closest === "function" && node.closest(".pxd-pdf-warm, .pxd-read")) continue;
        return true;
      }
    } catch { /* stub */ }
    return false;
  };
  const saveDataOn = () => {
    try { return win?.navigator?.connection?.saveData === true; } catch { return false; }
  };
  const coverHashOf = (item) => {
    try {
      const cover = host?.pdfCover?.(pdfSourceOfItem(item));
      return typeof cover?.hash === "string" ? cover.hash.trim() : "";
    } catch { return ""; }
  };
  let warmWhy = "";
  // Title reads per url: real reads only (a busy renderer is not a try), at most TITLE_TRIES_MAX per view,
  // spaced by TITLE_BACKOFF_MS × 2^(tries − 1).
  const titleTries = new Map();
  const titleNextAt = new Map();
  const TITLE_TRIES_MAX = 3;
  const TITLE_BACKOFF_MS = 3000;
  const titleAsks = new Map();
  const TITLE_ASKS_MAX = 12;
  // Nothing to warm yet but work is pending (covers still loading, a title waiting on backoff or on a busy
  // renderer): look again after IDLE_RETRY_MS × 2^n, at most IDLE_RETRY_MAX times in a row.
  let idleRetries = 0;
  const IDLE_RETRY_MS = 1000;
  const IDLE_RETRY_MAX = 6;
  // `anyRenderer`: wanted once pdf.js turns up (counts as pending work, so the look is repeated, boundedly).
  const titleWanted = (url, { anyRenderer = false } = {}) => {
    const face = coverFaces.get(url);
    if (face?.state !== "ready") return false;
    if (typeof face.pageTitle === "string" && face.titleStale !== true) return false;
    return !parsedTitles.get(url) && (anyRenderer || Boolean(firstPage)) && firstPageAllowed(url) && (titleTries.get(url) || 0) < TITLE_TRIES_MAX;
  };
  const considerCoverWarm = () => {
    warmWhy = "off";
    if (disposed || suspended || !coverWarmOn() || !coverPaintAt) return;
    const since = Date.now() - coverPaintAt;
    if (since < WARM_AFTER_MS) { warmWhy = "early"; armCoverWarm(); return; }
    if (gesturing) { warmWhy = "gesture"; return; }
    try { probePdfjs(); } catch { /* no renderer */ }
    const cards = [];
    const visible = new Set();
    const view = size.width ? visibleWorldRect(vp, size, 0) : null;
    const r = rects();
    const now = Date.now();
    let pending = 0;
    const memoOn = coverKeyMemoOn();
    for (const item of board()?.items.values() || []) {
      if (item?.kind !== "pdf") continue;
      const url = coverUrlOf(item, memoOn);
      const blockUid = pdfBlockUid(item);
      if (!url || !blockUid) continue;
      const rect = r.get(item.uid);
      if (view && rect && rectsIntersect(rect, view)) visible.add(item.uid);
      // A card never painted has no face yet: read its cover record (IndexedDB only) so its title can be checked.
      if (!coverFaces.has(url)) { loadCover(url); pending += 1; }
      else if (coverFaces.get(url)?.state === "loading") pending += 1;
      const wanted = titleWanted(url);
      const due = now >= (titleNextAt.get(url) || 0);
      if (wanted ? !due : titleWanted(url, { anyRenderer: true })) pending += 1;
      cards.push({
        uid: item.uid,
        blockUid,
        kind: "pdf",
        hasCover: coverFaces.get(url)?.state === "ready",
        needsTitle: wanted && due,
        url,
        item,
      });
    }
    let plan = null;
    try {
      plan = warmPlan({
        cards,
        visible,
        hasLive: readerIsLive() || Boolean(pdfFlip?.live?.()),
        hasPane: readPane?.isOpen?.() === true,
        sinceOpenMs: since,
        done: pdfWarm ? pdfWarm.spent() : 0,
        inFlight: pdfWarm ? pdfWarm.running() : false,
        saveData: saveDataOn(),
        moving: gesturing,
        offscreenTitles: true,
      });
    } catch { plan = null; }
    if (!plan || gesturing) {
      const titles = cards.filter((c) => c.needsTitle).length;
      warmWhy = `no plan: ${cards.length} cards, ${visible.size} visible, ${cards.filter((c) => c.hasCover).length} covered, ${titles} need a title, ${pending} pending, retry ${idleRetries}`;
      if ((pending || titles) && !gesturing && idleRetries < IDLE_RETRY_MAX) {
        const wait = IDLE_RETRY_MS * 2 ** idleRetries;
        idleRetries += 1;
        armCoverWarmLater(wait);
      }
      return;
    }
    idleRetries = 0;
    const picked = cards.find((row) => row.uid === plan.uid);
    if (!picked) return;
    // The cover hash is read for the one card that warms (host.pdfCover is a graph read).
    const { item: pickedItem, ...card } = picked;
    const hash = coverHashOf(pickedItem);
    if (hash) card.hash = hash;
    warmWhy = `warm ${card.uid}${card.needsTitle ? " (title)" : ""}`;
    // Idle first: the warm waits for a quiet frame (at most 2 s), and a gesture that started meanwhile wins.
    const start = () => {
      if (disposed || suspended) return;
      if (gesturing || readPane?.isOpen?.() === true || pdfFlip?.live?.()) {
        armCoverWarmLater(600);
        return;
      }
      // A title-only pass waits for the shared renderer (a sharp cover may hold it) instead of spending a try.
      if (card.needsTitle && card.hasCover && firstPage?.busy?.()) {
        warmWhy = `renderer busy for ${card.uid}`;
        armCoverWarmLater(600);
        return;
      }
      const triedBefore = firstPage ? Number(firstPage.report().tried) || 0 : 0;
      let job = null;
      try { job = ensurePdfWarm().request(card); } catch { job = null; }
      const next = () => {
        // One PDF at a time: when a job ends, look again for the next visible PDF without a cover.
        if (disposed || suspended) return;
        if (coverWarmWait) { coverWarmWait(); coverWarmWait = null; }
        coverWarmWait = timers.later(() => { coverWarmWait = null; considerCoverWarm(); }, 400);
      };
      Promise.resolve(job).then((record) => {
        if (disposed) return;
        const face = coverFaces.get(card.url);
        const tried = firstPage ? (Number(firstPage.report().tried) || 0) > triedBefore : false;
        if (card.needsTitle && tried) {
          const n = (titleTries.get(card.url) || 0) + 1;
          titleTries.set(card.url, n);
          titleNextAt.set(card.url, Date.now() + TITLE_BACKOFF_MS * 2 ** (n - 1));
        } else if (card.needsTitle) {
          // Asked but nothing was read (busy, superseded): no try is spent, but the asks are bounded too.
          const asks = (titleAsks.get(card.url) || 0) + 1;
          titleAsks.set(card.url, asks);
          if (asks >= TITLE_ASKS_MAX) titleTries.set(card.url, TITLE_TRIES_MAX);
          else titleNextAt.set(card.url, Date.now() + 1000);
        }
        if (record && face?.state === "ready" && card.hasCover) refreshCoverTitle(card.url, record);
        else if (record || face?.state !== "ready") dropCover(card.url);
        next();
      }).catch(() => next());
    };
    if (typeof win?.requestIdleCallback === "function") {
      try { win.requestIdleCallback(() => start(), { timeout: 2000 }); return; } catch { /* fall through */ }
    }
    start();
  };
  const armCoverWarmLater = (ms, { replace = false } = {}) => {
    if (disposed || suspended || !coverWarmOn() || !coverPaintAt) return;
    if (coverWarmWait) {
      if (!replace) return;
      coverWarmWait();
      coverWarmWait = null;
    }
    coverWarmWait = timers.later(() => {
      coverWarmWait = null;
      considerCoverWarm();
    }, ms);
  };
  const armCoverWarm = () => {
    if (coverWarmWait) { coverWarmWait(); coverWarmWait = null; }
    if (disposed || suspended || !coverWarmOn() || !coverPaintAt) return;
    const wait = Math.max(0, WARM_AFTER_MS - (Date.now() - coverPaintAt));
    coverWarmWait = timers.later(() => {
      coverWarmWait = null;
      considerCoverWarm();
    }, wait);
  };
  const takeCoverSnapshot = (liveEl, info) => {
    const spec = info && typeof info === "object" ? info : {};
    const settle = spec.as === "settle";
    let job = null;
    try {
      job = ensurePdfWarm().snapshotFrom(liveEl, {
        page: settle ? 1 : spec.page,
        url: spec.url,
        pageCount: spec.pageCount,
        as: settle ? "first" : "last",
      });
    } catch { job = null; }
    Promise.resolve(job).then(() => {
      if (!disposed) dropCover(spec.url);
    }).catch(() => {
      if (!disposed) dropCover(spec.url);
    });
  };
  const taskPop = createTaskPopover({ doc, root, bt, toast: (m) => chrome.toast.show(m) });
  const taskDone = createTaskCompleter({ doc, getRoot: () => root, host, bt, win });
  let betterTasksOn = false;
  const taskCardUids = () => {
    const b = board();
    if (!b) return [];
    return [...b.items.values()].filter((it) => it.type === "card" && it.kind === "note" && isTaskString(it.string)).map((it) => it.uid);
  };
  const applyTaskSettings = () => {
    const on = readSetting("better-tasks") === true;
    if (!on) {
      itemsR.setTaskChips("none");
      // Bodies mounted while the integration was on keep the light checkbox until they rebuild.
      if (betterTasksOn) {
        betterTasksOn = false;
        const uids = taskCardUids();
        if (uids.length) { itemsR.expireContent(uids); scheduleContent(); }
      }
      return;
    }
    itemsR.setTaskChips(String(setting("task-chips", "full")));
    if (betterTasksOn) return;
    betterTasksOn = true;
    // Attribute labels can be renamed in Better Tasks: once it answers, redraw the task cards that read them.
    void bt.prime().then((names) => {
      if (!names || disposed || readSetting("better-tasks") !== true) return;
      setTaskAttrNames(names);
      const uids = taskCardUids();
      if (uids.length) { itemsR.expireContent(uids); scheduleContent(); }
    });
  };
  applyTaskSettings();
  const edgesR = createEdgeLayer({
    doc,
    svg: edgesSvg,
    labelsLayer,
    overlaySvg,
    virtualOff: () => { try { return notedSpeedFlags().virtualEdges === false; } catch { return false; } },
    deferPark: () => { try { return notedSpeedFlags().idlePark !== false; } catch { return false; } },
    onParkDue: () => armEdgePark(),
    bucketed: () => { try { return notedSpeedFlags().bucketLayers !== false && Boolean(itemsR.isBig?.()); } catch { return false; } },
    onLabelCommit: (uid, label) => session.updateEdge?.(uid, { label }),
    blockText: (uid) => host?.blockString?.(uid),
    onHover: (uid, on) => hoverRows(uid, on),
    childHint: (cardUid, blockUid) => itemsR.foldedChild?.(cardUid, blockUid) === true,
  });
  edgesR.setCanvasTier?.(() => overviewCanvasOn());
  // E3-1: far edges left by a settle are parked here, in background slices once the camera has been still.
  let edgeParkJob = null;
  function armEdgePark() {
    if (edgeParkJob || disposed) return;
    edgeParkJob = timers.bgRun((d) => {
      const done = edgesR.parkSome(d);
      if (done) edgeParkJob = null;
      return done;
    }, { label: "edge-park", partMs: 1000 }); // one part (PARK_PART edges) a slice: the cost is the browser's, not ours
  }

  // NAV-3 / MEM-8. Queries run when Info opens or a lens turns on, not while the board is mounting.
  const timelineTargetUid = (item) => {
    if (!item || item.type === "section" || item.type === "text") return "";
    if (item.target?.kind === "page") {
      try { return host?.pageUid?.(item.target.title) || ""; } catch { return ""; }
    }
    if (item.target?.uid) return item.target.uid;
    return item.uid || "";
  };
  const timelineIds = () => {
    const ids = [];
    const seen = new Set();
    const add = (id) => {
      const s = String(id || "").trim();
      if (!s || seen.has(s)) return;
      seen.add(s);
      ids.push(s);
    };
    add(board()?.uid || boardUid);
    const b = board();
    if (b) for (const item of b.items.values()) if (item?.type === "card") add(timelineTargetUid(item));
    return ids;
  };
  const loadTimelineRows = () => {
    const uid = board()?.uid || boardUid;
    if (timelineRows && timelineCacheUid === uid) return Promise.resolve(timelineRows);
    if (timelinePending && timelinePendingUid === uid) return timelinePending;
    const ids = timelineIds();
    if (!ids.length || typeof host?.q !== "function") return Promise.resolve(timelineRows || []);
    const spec = timelineQuery(ids);
    let job;
    try {
      job = Promise.resolve(host.q(spec.query, ...spec.args)).then((rows) => {
        const list = Array.isArray(rows) ? rows : [];
        if (!disposed && (board()?.uid || boardUid) === uid) {
          timelineRows = list;
          timelineCacheUid = uid;
        }
        return list;
      }).catch(() => []);
    } catch {
      return Promise.resolve([]);
    }
    timelinePending = job;
    timelinePendingUid = uid;
    const clear = () => {
      if (timelinePending === job) {
        timelinePending = null;
        timelinePendingUid = "";
      }
    };
    job.then(clear, clear);
    return job;
  };
  const aliasTimelineRows = (rows) => {
    const list = Array.isArray(rows) ? rows : [];
    const b = board();
    if (!b) return list;
    const byTarget = new Map();
    for (const item of b.items.values()) {
      if (item?.type !== "card") continue;
      const target = timelineTargetUid(item);
      if (!target) continue;
      if (!byTarget.has(target)) byTarget.set(target, []);
      byTarget.get(target).push(item.uid);
    }
    const out = [];
    for (const row of list) {
      const key = Array.isArray(row) ? String(row[0] ?? "") : String(row?.cardUid ?? "");
      const owners = byTarget.get(key) || [];
      if (!owners.length) { out.push(row); continue; }
      for (const itemUid of owners) {
        if (Array.isArray(row)) out.push([itemUid, row[1], row[2], row[3], row[4]]);
        else out.push({ ...row, cardUid: itemUid });
      }
    }
    return out;
  };
  const pulseTimeline = (uids) => {
    const wanted = uids instanceof Set ? uids : new Set(uids || []);
    const b = board();
    if (!b) return;
    for (const item of b.items.values()) {
      if (item?.type !== "card") continue;
      const target = timelineTargetUid(item);
      if (wanted.has(item.uid) || (target && wanted.has(target))) pulseItem(item.uid);
    }
  };
  const edgeList = () => edgesR?.groups?.() || root.querySelectorAll?.(".pxd-edge") || [];
  const dustShells = () => (itemsR?.shellEls ? itemsR.shellEls().filter((el) => el.classList?.contains("pxd-item")) : [...(root.querySelectorAll?.(".pxd-item[data-uid]") || [])]);
  const paintLenses = () => {
    if (disposed) return;
    if (strengthOn && strengthScores) {
      try { applyStrength(edgeList(), strengthScores); } catch { /* paint */ }
      if (!strengthStale) {
        for (const uid of board()?.edges?.keys?.() || []) {
          if (strengthScores.has(uid)) continue;
          strengthStale = true;
          setTimeout(() => { strengthStale = false; if (!disposed) void refreshStrength(); }, 300);
          break;
        }
      }
    }
    if (dustPeriod && dustPeriod !== "off" && dustAges) {
      try { applyDust(dustShells(), dustAges, dustPeriod); } catch { /* paint */ }
    }
  };
  const boardsFor = (uid) => {
    if (!uid) return [];
    try {
      if (typeof boardsOf === "function") {
        const list = boardsOf(uid);
        if (Array.isArray(list)) return list.map((row) => (row && typeof row === "object" ? row.uid : row)).filter(Boolean);
      }
    } catch { /* cache */ }
    try {
      const list = win?.PlexusDiagram?.boardsWith?.(uid);
      return Array.isArray(list) ? list.map((row) => row?.uid).filter(Boolean) : [];
    } catch { return []; }
  };
  const shareCount = (a, b) => {
    const left = new Set(boardsFor(a));
    let n = 0;
    for (const id of boardsFor(b)) if (id !== boardUid && left.has(id)) n += 1;
    return n;
  };
  const endTarget = (itemUid) => timelineTargetUid(board()?.items.get(itemUid)) || itemUid || "";
  const ensureOpenStore = () => {
    if (!trackOpensOn()) return openStore;
    if (!openStore) openStore = createOpenStore({ storage, graph, enabled: true });
    else openStore.setEnabled(true);
    return openStore;
  };
  const askRows = (query, ids) => {
    if (!ids.length || typeof host?.q !== "function") return Promise.resolve([]);
    try {
      return Promise.resolve(host.q(query, ids)).then((rows) => (Array.isArray(rows) ? rows : [])).catch(() => []);
    } catch { return Promise.resolve([]); }
  };
  const refreshStrength = async () => {
    const gen = ++strengthGen;
    if (!strengthOn) {
      strengthScores = null;
      try { clearLens(edgeList(), []); } catch { /* paint */ }
      if (dustPeriod !== "off" && dustAges) {
        try { applyDust(dustShells(), dustAges, dustPeriod); } catch { /* paint */ }
      }
      return;
    }
    ensureOpenStore();
    const edges = [...(board()?.edges?.values?.() || [])];
    const ids = [];
    const seen = new Set();
    const ends = [];
    const add = (id) => {
      const s = String(id || "").trim();
      if (!s || seen.has(s)) return;
      seen.add(s);
      ids.push(s);
    };
    for (const edge of edges) {
      const from = endTarget(edge.from);
      const to = endTarget(edge.to);
      ends.push({ uid: edge.uid, from, to });
      add(from);
      add(to);
    }
    if (!ids.length) {
      if (gen !== strengthGen || !strengthOn || disposed) return;
      strengthScores = new Map();
      paintLenses();
      return;
    }
    const [refRows, editRows] = await Promise.all([
      askRows("[:find ?u ?ru :in $ [?u ...] :where [?e :block/uid ?u] [?r :block/refs ?e] [?r :block/uid ?ru]]", ids),
      askRows("[:find ?u ?t :in $ [?u ...] :where [?e :block/uid ?u] [?e :edit/time ?t]]", ids),
    ]);
    if (disposed || gen !== strengthGen || !strengthOn) return;
    const refCount = new Map();
    const edgeUids = new Set(edges.map((e) => e.uid));
    for (const row of refRows) {
      if (!Array.isArray(row) || row.length < 2 || edgeUids.has(String(row[1]))) continue;
      const key = String(row[0]);
      refCount.set(key, (refCount.get(key) || 0) + 1);
    }
    const editAt = new Map();
    for (const row of editRows) {
      if (Array.isArray(row) && row.length >= 2 && Number.isFinite(Number(row[1]))) editAt.set(String(row[0]), Number(row[1]));
    }
    const now = Date.now();
    const track = Boolean(openStore && openStore.enabled);
    const scores = new Map();
    for (const edge of ends) {
      const times = [editAt.get(edge.from), editAt.get(edge.to)].filter((n) => Number.isFinite(n));
      const components = {
        refs: (refCount.get(edge.from) || 0) + (refCount.get(edge.to) || 0),
        shared: shareCount(edge.from, edge.to),
        now,
      };
      if (times.length) components.editTime = Math.max(...times);
      if (track) components.opens = edgeOpens(openStore, edge.from, edge.to);
      scores.set(edge.uid, { components, trackOpens: track, now });
    }
    strengthScores = scores;
    try { applyStrength(edgeList(), strengthScores); } catch { /* paint */ }
  };
  const refreshDust = async () => {
    const gen = ++dustGen;
    if (!dustPeriod || dustPeriod === "off") {
      dustAges = null;
      try { clearLens([], dustShells()); } catch { /* paint */ }
      if (strengthOn && strengthScores) {
        try { applyStrength(edgeList(), strengthScores); } catch { /* paint */ }
      }
      return;
    }
    const cards = [...(board()?.items?.values?.() || [])].filter((it) => it?.type === "card");
    const ids = [];
    const seen = new Set();
    const pairs = [];
    for (const card of cards) {
      const target = timelineTargetUid(card) || card.uid;
      pairs.push({ uid: card.uid, target });
      if (target && !seen.has(target)) { seen.add(target); ids.push(target); }
    }
    if (!ids.length) {
      if (gen !== dustGen || dustPeriod === "off" || disposed) return;
      dustAges = new Map();
      paintLenses();
      return;
    }
    const rows = await askRows("[:find ?u ?e ?c :in $ [?u ...] :where [?b :block/uid ?u] [(get-else $ ?b :edit/time -1) ?e] [(get-else $ ?b :create/time -1) ?c]]", ids);
    if (disposed || gen !== dustGen || dustPeriod === "off") return;
    const by = new Map();
    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      const edit = Number(row[1]);
      const create = Number(row[2]);
      by.set(String(row[0]), {
        edit: Number.isFinite(edit) && edit >= 0 ? edit : null,
        create: Number.isFinite(create) && create >= 0 ? create : null,
      });
    }
    const now = Date.now();
    const ages = new Map();
    for (const pair of pairs) {
      const hit = by.get(pair.target) || {};
      const age = { now };
      if (hit.edit != null) age.editTime = hit.edit;
      if (hit.create != null) age.createTime = hit.create;
      ages.set(pair.uid, age);
    }
    dustAges = ages;
    try { applyDust(dustShells(), dustAges, dustPeriod); } catch { /* paint */ }
  };

  // BA-3: block ends follow their row. Row offsets are measured only for edges that have block ends, in one
  // batched frame, whenever the page body scrolls or re-renders, or the card moves, resizes or folds.
  const blockCards = new Set();
  let blockSig = "";
  let anchorFrame = false;
  // Margin notes BE: the derived links that end on a mark (session.links with toBlock), and whether any is measured.
  let markLinks = [];
  let linkMeasured = false;
  const refreshBlockCards = () => {
    blockCards.clear();
    const b = board();
    if (!b) return false;
    for (const e of b.edges.values()) {
      if (e.fromBlock) blockCards.add(e.from);
      if (e.toBlock) blockCards.add(e.to);
    }
    for (const l of markLinks) blockCards.add(l.to);
    const sig = [...blockCards].sort().join(",");
    if (sig !== blockSig) { blockSig = sig; itemsR.setLayoutWatch?.(blockCards); }
    return blockCards.size > 0;
  };
  const runAnchors = () => {
    anchorFrame = false;
    const b = board();
    if (disposed || suspended || !b) return;
    refreshBlockCards();
    const next = new Map();
    for (const e of b.edges.values()) {
      if (!e.fromBlock && !e.toBlock) continue;
      const m = {};
      if (e.fromBlock) { const x = itemsR.measureRow(e.from, e.fromBlock); if (x) m.from = x; }
      if (e.toBlock) { const x = itemsR.measureRow(e.to, e.toBlock, e.toQuote || ""); if (x) m.to = x; }
      if (m.from || m.to) next.set(e.uid, m);
    }
    const changed = edgesR.setMeasures(next);
    if (changed.size) edgesR.update({ board: b, edgeUids: changed, rects: paintRects(), zoom: vp.zoom });
    markLinkedRows(b, next);
    // Margin notes BE: derived links into a mark inside a clipping follow the mark like an edge end does. A board with
    // no such link does nothing here (markLinks is set once per links change).
    if (markLinks.length || linkMeasured) {
      const linkNext = new Map();
      for (const l of markLinks) {
        const x = itemsR.measureRow(l.to, l.toBlock, l.toQuote || "");
        if (x) linkNext.set(l.key, { to: x });
      }
      edgesR.setLinkMeasures?.(linkNext);
      linkMeasured = linkNext.size > 0;
    }
  };
  // RF-2: every row a block arrow ends on shows in the edge's color, with a tooltip naming the other end.
  const rowEdges = new Map(); // `${card}|${row}` → [edge uids], kept for hover in both directions
  let rowMarkKey = "";
  const edgeTone = (e) => (PALETTE.includes(e.color) ? `var(--pxd-${e.color}-line)` : hexColor(e.color) || "var(--pxd-edge)");
  const cardName = (b, uid) => {
    const it = b.items.get(uid);
    const t = String(it?.title ?? "").trim();
    return t || (it?.kind === "page" ? "page" : "card");
  };
  const markLinkedRows = (b, measured) => {
    rowEdges.clear();
    const groups = new Map();
    for (const e of b.edges.values()) {
      const m = measured.get(e.uid);
      if (!m) continue;
      for (const end of ["from", "to"]) {
        const row = end === "from" ? e.fromBlock : e.toBlock;
        if (!row || !m[end]?.rendered) continue;
        const card = end === "from" ? e.from : e.to;
        const other = cardName(b, end === "from" ? e.to : e.from);
        const key = `${card}|${row}`;
        const g = groups.get(key) || { card, row, edges: [], color: edgeTone(e), tips: [] };
        g.edges.push(e.uid);
        g.tips.push(`${end === "to" ? "Linked from" : "Links to"} ${other}${e.label ? ` \u00b7 ${e.label}` : ""}`);
        groups.set(key, g);
      }
    }
    for (const [key, g] of groups) rowEdges.set(key, g.edges);
    const marks = [...groups.values()].map((g) => ({ card: g.card, row: g.row, edges: g.edges, color: g.color, tip: g.tips.join(" | ") }));
    // runAnchors repeats on scroll. Skip the row attribute rewrite when the edge list, color and tip match.
    const markKey = JSON.stringify(marks.map((g) => [g.card, g.row, g.edges.join(" "), g.color, g.tip]).sort((a, b) => String(a[0] + a[1]).localeCompare(String(b[0] + b[1]))));
    if (markKey === rowMarkKey) return;
    rowMarkKey = markKey;
    itemsR.markRows(marks);
    if (selection.edge) { syncChildEnds(); syncRegionMarks(); }
  };
  // The arrow lights its rows and the row lights its arrows. Each side sets only its own class, so no loop.
  const hoverRows = (edgeUid, on) => {
    const e = board()?.edges.get(edgeUid);
    if (!e) return;
    if (e.fromBlock) itemsR.setRowHot(e.from, e.fromBlock, on);
    if (e.toBlock && e.toQuote) itemsR.setSpanState?.(e.to, e.toBlock, e.toQuote, "hot", on);
    else if (e.toBlock) itemsR.setRowHot(e.to, e.toBlock, on);
    paintKidsDots(e, "hot", on);
  };
  // UX4 C1: an arrow to a child of a folded card puts a dot in its colour on that card's Children badge while the arrow
  // is hovered or selected; a selected arrow to a shown child row gives the row the drop-target look.
  const kidsDots = new Map(); // card uid -> Map(why -> color)
  const paintKidsDots = (e, why, on) => {
    for (const end of ["from", "to"]) {
      const card = end === "from" ? e.from : e.to;
      const block = end === "from" ? e.fromBlock : e.toBlock;
      const reasons = kidsDots.get(card) || new Map();
      if (on && block && itemsR.foldedChild?.(card, block)) reasons.set(why, edgeTone(e));
      else reasons.delete(why);
      if (reasons.size) kidsDots.set(card, reasons); else kidsDots.delete(card);
      const color = reasons.get("hot") || reasons.get("sel") || null;
      itemsR.setKidsTarget?.(card, color, Boolean(color));
    }
  };
  let selectedChildEdge = null;
  const syncChildEnds = () => {
    if (selectedChildEdge) paintKidsDots(selectedChildEdge, "sel", false);
    selectedChildEdge = null;
    const e = selection.edge ? board()?.edges.get(selection.edge) : null;
    const ends = [];
    if (e?.fromBlock) ends.push({ card: e.from, row: e.fromBlock });
    if (e?.toBlock && !e.toQuote) ends.push({ card: e.to, row: e.toBlock });
    itemsR.setRowsSelected?.(ends);
    if (e && ends.length) { selectedChildEdge = { from: e.from, to: e.to, fromBlock: e.fromBlock, toBlock: e.toBlock, color: e.color }; paintKidsDots(e, "sel", true); }
  };
  // The end of `edgeUid` that is a child of a folded card ("to" first), or null.
  const childEndOf = (edgeUid) => {
    const e = board()?.edges.get(edgeUid);
    if (!e) return null;
    if (e.toBlock && itemsR.foldedChild?.(e.to, e.toBlock)) return "to";
    if (e.fromBlock && itemsR.foldedChild?.(e.from, e.fromBlock)) return "from";
    return null;
  };
  let regionOn = [];
  const syncRegionMarks = () => {
    for (const prev of regionOn) {
      if (prev.quote) itemsR.setSpanState?.(prev.card, prev.uid, prev.quote, "on", false);
      else itemsR.setRegionOn?.(prev.card, prev.uid, false);
    }
    regionOn = [];
    const add = (card, uid, quote = "") => {
      if (!card || !uid) return;
      if (quote) itemsR.setSpanState?.(card, uid, quote, "on", true);
      else itemsR.setRegionOn?.(card, uid, true);
      regionOn.push({ card, uid, quote });
    };
    const e = selection.edge ? board()?.edges.get(selection.edge) : null;
    if (e) { add(e.from, e.fromBlock); add(e.to, e.toBlock, e.toQuote || ""); }
    if (selection.region) add(selection.region.card, selection.region.uid);
  };
  listen(root, "pointerover", (event) => {
    if (event.buttons) return;
    const row = event.target?.closest?.(".pxd-row--linked, [data-pxd-edges]");
    if (!row) return;
    for (const uid of String(row.getAttribute("data-pxd-edges") || "").split(" ").filter(Boolean)) { edgesR.setHover(uid, true); hoverRows(uid, true); }
  });
  listen(root, "pointerout", (event) => {
    const row = event.target?.closest?.(".pxd-row--linked, [data-pxd-edges]");
    if (!row || row.contains?.(event.relatedTarget)) return;
    for (const uid of String(row.getAttribute("data-pxd-edges") || "").split(" ").filter(Boolean)) { edgesR.setHover(uid, false); hoverRows(uid, false); }
  });
  let extRegion = null;
  const regionUidsOnBoard = () => {
    const set = new Set();
    for (const node of root.querySelectorAll?.("[data-pxd-region]") || []) {
      const id = node.getAttribute?.("data-pxd-region");
      if (id) set.add(id);
    }
    return set;
  };
  const paintExt = (uid) => {
    if (uid === extRegion) return;
    if (extRegion) itemsR.setRegionExt?.(extRegion, false);
    extRegion = uid || null;
    if (extRegion) itemsR.setRegionExt?.(extRegion, true);
  };
  listen(doc, "pointerover", (event) => {
    paintExt(regionUidFromHover(event.target, regionUidsOnBoard()));
  }, true);
  listen(doc, "pointerout", (event) => {
    if (!extRegion) return;
    const next = regionUidFromHover(event.relatedTarget, regionUidsOnBoard());
    if (next === extRegion) return;
    paintExt(next);
  }, true);
  function scheduleAnchors() {
    if (disposed || anchorFrame) return;
    anchorFrame = true;
    timers.frame(runAnchors);
  }

  const schedule = () => {
    if (disposed || suspended || frameHandle) return;
    frameHandle = timers.frame((t) => { frameHandle = null; if (gestureHeld || ledgerKind) gestureFrame(t); renderFrame(); }, "render");
  };
  // RF-4: the hover toolbar waits HOVER_GRACE ms before it hides or switches to another card, so the pointer can
  // travel from the card to the bar. Declared here because setViewport (pan/zoom) hides it at once.
  const HOVER_GRACE = 400;
  let hoverUid = null;
  let hoverPending = null; // { cancel }
  function cancelHoverGrace() {
    if (hoverPending) { hoverPending.cancel?.(); hoverPending = null; }
  }
  function hideHover() {
    cancelHoverGrace();
    if (hoverUid) {
      hoverUid = null;
      // L5-B: never hide a selection-owned context toolbar when clearing stale hover state on pan/zoom.
      if (!selectionOwnsBar()) { chrome.ctx.hide(); chromeZoneCache = null; }
    }
  }
  const markViewport = () => { dirty.viewport = true; schedule(); };
  const markAll = () => { dirty.all = true; dirty.structural = true; schedule(); };

  // ------------------------------------------------------------ viewport
  // A settle's heavy work (level of detail, attach, badges, thumbnails, covers) runs in parts under 8 ms on the
  // shared background budget. The next camera move or gesture cancels the parts still waiting.
  let settleGen = 0;
  let settleJob = null;
  let settleFrame = null;
  let settleLive = false;
  let settleYield = false;
  // W7 Z1-3: the settle's animation-frame parts (applyLod .. settleAttach) are still running.
  let settleFramesLive = false;
  // A settle that fired during a gesture is not done. A quiet click does not start one, but it does not drop this one.
  let settleOwed = false;
  let gestureSnap = "";
  const gestureKey = () => `${vp.x}|${vp.y}|${vp.zoom}|${(selection.items || []).join("\u0001")}|${selection.edge || ""}|${selection.link || ""}|${selection.region ? `${selection.region.card || ""}:${selection.region.uid || ""}` : ""}`;
  const cancelSettleParts = () => {
    settleGen += 1;
    const stop = settleJob;
    settleJob = null;
    const stopFrame = settleFrame;
    settleFrame = null;
    settleLive = false;
    settleFramesLive = false;
    try { stop?.(); } catch { /* gone */ }
    try { stopFrame?.(); } catch { /* gone */ }
  };
  // N3: the "busiest area" note is up; the next viewport change after the fit that showed it takes it down.
  let busyShown = false;
  const setViewport = (next) => {
    if (!next) return;
    if (stepOn()) cancelSettleParts();
    vp = { x: next.x, y: next.y, zoom: next.zoom };
    // N3: the "busiest area" note goes with the next camera move after the fit that showed it.
    if (busyShown) {
      busyShown = false;
      chrome.busyArea?.setVisible?.(false);
    }
    try { sharedBgBudget().noteCamera(); } catch { /* budget */ }
    if (hoverUid) hideHover();
    // Fix R3 (live L1): an open arrow label pill follows every camera zoom (wheel, keys, buttons), not only settles.
    if (edgesR.isEditingLabel?.()) edgesR.labelZoom?.(vp.zoom);
    markViewport();
    // Buttons, Fit, search and edit-zoom change the viewport outside a gesture: re-evaluate LOD + content.
    if (!gesturing) settle();
  };
  // Button zoom, Fit, and present steps ease the world transform. Pan and wheel do not:
  // a transition on every pointer frame would lag the camera.
  let zoomOff = null;
  // WS2: the eased transform runs on its own compositor layer. Without will-change Chromium re-rastered the board's
  // tiles on every transition frame (stress board, 13 zoom clicks: 11,511 raster tasks, 15 s of GPU tasks). A burst of
  // clicks keeps one layer: it goes when the last animation has ended and its settle is done, not between clicks.
  let zoomLayer = false;
  let zoomLayerWait = null;
  const worldLayerStyle = () => (worldLayer() || zoomLayer ? "transform" : "");
  const dropZoomLayer = () => {
    zoomLayerWait?.();
    zoomLayerWait = null;
    if (!zoomLayer) return;
    zoomLayer = false;
    world.style.willChange = worldLayerStyle();
  };
  const releaseZoomLayerSoon = () => {
    zoomLayerWait?.();
    zoomLayerWait = null;
    if (!zoomLayer || zoomOff || disposed) return;
    if (settleTimer || settleJob || settleFrame || gesturing) {
      zoomLayerWait = timers.later(() => { zoomLayerWait = null; releaseZoomLayerSoon(); }, RESUME_MS);
      return;
    }
    dropZoomLayer();
  };
  const clearZoomAnim = () => {
    if (zoomOff) { zoomOff(); zoomOff = null; }
    setZooming(false);
    dropZoomLayer();
  };
  const armZoomAnim = () => {
    const ms = motionProfile(currentMotion()).zoomMs;
    if (zoomOff) { zoomOff(); zoomOff = null; }
    // E3: never start a zoom transition while first-open or settle slices are still attaching on the main thread.
    if (ms <= 0 || edgeSlicing || slicing || queuedOverview()) {
      setZooming(false);
      dropZoomLayer();
      return;
    }
    setZooming(true);
    zoomLayerWait?.();
    zoomLayerWait = null;
    if (!zoomLayer) {
      zoomLayer = true;
      world.style.willChange = "transform";
    }
    zoomOff = timers.later(() => {
      zoomOff = null;
      if (disposed) return;
      setZooming(false);
      releaseZoomLayerSoon();
    }, ms);
  };
  const animateViewport = (next) => { armZoomAnim(); setViewport(next); };
  const moveViewport = (next) => { clearZoomAnim(); setViewport(next); };
  // Screen strips a fit must keep content out of: the toolbar, an open side panel, and the title pill that floats
  // above a section sitting on the top edge of the fitted bounds.
  const fitInsets = (bounds) => {
    const rr = root.getBoundingClientRect?.() || rootRect;
    const tb = chrome.toolbar.el?.getBoundingClientRect?.();
    const pel = panel.el?.style?.display !== "none" ? panel.el?.getBoundingClientRect?.() : null;
    const dockBar = root.classList?.contains?.("pxd-root--dock-left") ? root.querySelector?.(".pxd-dock__bar") : null;
    const dockParent = dockBar?.parentElement;
    const db = dockBar && dockParent?.style?.display !== "none" ? dockBar.getBoundingClientRect?.() : null;
    const b = board();
    const r = b ? rects() : null;
    const titled = Boolean(bounds && b && [...b.items.values()].some((it) => it.type === "section" && r.get(it.uid) && r.get(it.uid).y <= bounds.y + 0.5));
    return {
      top: (tb?.height ? Math.max(0, tb.bottom - (rr.top || 0)) : 0) + (titled ? SECTION_TITLE_ALLOWANCE : 0),
      right: pel?.width ? Math.max(0, Math.min(size.width, (rr.left || 0) + size.width - pel.left)) : 0,
      left: db?.width ? Math.max(0, Math.min(size.width * 0.25, db.right - (rr.left || 0))) : 0,
    };
  };
  const fitTo = (bounds, opts = {}) => {
    if (!size.width || !size.height) measure();
    animateViewport(fitViewport(bounds, size, { padding: 64, maxZoom: opts.maxZoom ?? 1.5, insets: fitInsets(bounds) }));
  };
  // N3: a board too big to fit even at the minimum zoom fits its densest group instead (fitDensest), and a note
  // near Back to content says so, with a Fit all that shows everything at the minimum zoom (fitEverything).
  const fitEverything = () => fitTo(boundsOf([...rects().values()]));
  const fitAll = () => {
    if (!size.width || !size.height) measure();
    const list = [...rects().values()];
    const view = size.width ? visibleWorldRect(vp, size, 0) : null;
    const prefer = view ? { x: view.x + view.w / 2, y: view.y + view.h / 2 } : null;
    const fit = fitDensest(list, size, { padding: 64, maxZoom: 1.5, insets: fitInsets(boundsOf(list)), prefer });
    if (!fit.partial) {
      fitEverything();
      return;
    }
    fitTo(fit.bounds);
    busyShown = true;
    chrome.busyArea?.setVisible?.(true);
  };
  const fitSelection = (uids) => {
    for (const uid of uids || []) itemsR.ensureShell?.(uid);
    const r = rects();
    const b = boundsOf((uids || []).map((u) => r.get(u)).filter(Boolean));
    if (b) fitTo(b, { maxZoom: 1 });
  };
  const centerOn = (worldPoint) => {
    moveViewport({ x: size.width / 2 - worldPoint.x * vp.zoom, y: size.height / 2 - worldPoint.y * vp.zoom, zoom: vp.zoom });
  };

  // ------------------------------------------------------------ LOD
  const mapThreshold = () => zoomThreshold(board()?.plexus?.lodZoom, setting("map-zoom", "0.45"));
  // Classes and font variables are written only when the tier changes (renderFrame) or a viewport settles.
  // Each write is skipped when the value is already there: a settle that lands inside a wheel burst repainted the
  // same tier and fonts, and every attribute or inherited-variable write on the root restyles the whole board
  // (PhD main board: 3,500 elements per settle).
  const rootPainted = new Map();
  // PXD-2 (speed flag zoomVarScope, read once at mount): the zoom variables are written on the two layers whose
  // shells read them (sections, cards), not on the root. An inherited custom property written on the root restyles
  // every element of the board (1,560-card bench at overview: 36k elements, 169 ms), the edge layer alone 21k, and
  // the edges read none of them. The edge layer's two readers (end handles, child marks) carry the values inline.
  const zoomVarHosts = zoomVarScope ? [sectionsLayer, itemsLayer] : [root];
  const zoomVarValues = new Map();
  const paintZoomVar = (name, value) => {
    zoomVarValues.set(name, value);
    for (const host of zoomVarHosts) host.style.setProperty(name, value);
  };
  const paintRoot = (name, value) => {
    if (rootPainted.get(name) === value) return;
    rootPainted.set(name, value);
    if (name === "data-pxd-lod") root.setAttribute(name, value);
    else paintZoomVar(name, value);
  };
  // E probe: attached shells at each tier flip (the restyle the flip costs).
  const flipStats = { flips: 0, attachedAtFlip: [] };
  let paintedTier = null;
  const paintTier = () => {
    if (paintedTier !== tier) {
      if (paintedTier !== null) {
        flipStats.flips += 1;
        flipStats.attachedAtFlip.push(itemsR.attachedCount?.() ?? 0);
        if (flipStats.attachedAtFlip.length > 20) flipStats.attachedAtFlip.shift();
      }
      paintedTier = tier;
    }
    paintRoot("data-pxd-lod", tier);
    const f = lodFonts(vp.zoom);
    paintRoot("--pxd-map-font", `${f.map}px`);
    paintRoot("--pxd-ui", String(f.ui));
    paintRoot("--pxd-overview-font", `${f.section}px`);
    itemsR.setLod(tier, vp.zoom);
  };
  // PO-5: one write per zoom change (a pan never touches it); the grips size themselves from it with calc().
  let invZoomAt = 0;
  const paintInvZoom = () => {
    if (vp.zoom === invZoomAt) return;
    invZoomAt = vp.zoom;
    paintZoomVar("--pxd-inv-zoom", String(invZoom(vp.zoom)));
    paintZoomVar("--pxd-screen-px", String(screenPx(vp.zoom)));
    if (zoomVarScope) edgesR.setZoomVars?.({ "--pxd-inv-zoom": zoomVarValues.get("--pxd-inv-zoom"), "--pxd-screen-px": zoomVarValues.get("--pxd-screen-px") });
  };
  const applyLod = () => {
    const was = tier;
    const next = lodTier(vp.zoom, tier, { threshold: mapThreshold() });
    // E3: a held tier flips with the far shells already out of the DOM (the flip restyles what is attached).
    if (next !== was && size.width && styledUnderlay()) itemsR.detachFar?.(visibleWorldRect(vp, size, ATTACH_MARGIN));
    tier = next;
    paintTier();
    // The edge layer parks its links on the canvas tier and puts them back off it, in this flip (no render waits).
    if (tier !== was && edgesR.syncLinks?.()) ovDirty = true;
    paintInvZoom();
    // A tier held through a big-board gesture flips here, with what the frame-time flip does besides painting.
    if (tier !== was) {
      quiet?.sweepSoon();
      pdfFlip?.setLod?.(tier);
      // WS10: the dock only changes on the overview tier (chrome.css hides its buttons there), so a detail/map flip
      // does not lay it out again.
      if (was === "overview" || tier === "overview") chrome.toolbar.scheduleDock?.();
      if (was !== "detail" && tier === "detail" && size.width) itemsR.promoteQueue?.(visibleWorldRect(vp, size, 0));
      // C2: the queue that waited on the overview canvas builds the new view first, nearest the centre.
      if (was === "overview" && size.width) itemsR.promoteQueue?.(visibleWorldRect(vp, size, 0), { nearest: true });
    }
  };
  const scheduleContent = () => {
    if (disposed || suspended || gesturing || !board()) return;
    // A null previous board marks every item dirty. Later diffs pass only the dirty uids.
    const changed = dirty.all ? null : dirty.items;
    itemsR.scheduleContent({ visibleRect: visibleWorldRect(vp, size, CULL_MARGIN), attachRect: visibleWorldRect(vp, size, ATTACH_MARGIN), zoom: vp.zoom, tier, dirty: changed });
  };
  // "Back to content": shown when no item intersects the visible world rect.
  const updateBackToContent = () => {
    if (disposed || suspended) return;
    let show = false;
    if (size.width && size.height) {
      const r = rects();
      if (r.size) {
        const view = visibleWorldRect(vp, size, 0);
        show = true;
        for (const rect of r.values()) if (rectsIntersect(rect, view)) { show = false; break; }
      }
    }
    if (show === backVisible) return;
    backVisible = show;
    chrome.backToContent.setVisible(show);
  };

  // ------------------------------------------------------------ card badges (read-only)
  const badgeKeyOf = (item) => (item.target.kind === "page" ? `page:${item.target.title}` : `uid:${item.target.uid || item.uid}`);
  const badgeTargetOf = (item) => (item.target.kind === "page" ? { kind: "page", title: item.target.title } : { kind: "block", uid: item.target.uid || item.uid });
  const visibleBadgeItems = () => {
    const b = board();
    if (!b) return [];
    const view = visibleWorldRect(vp, size, 0);
    const r = rects();
    const out = [];
    for (const item of b.items.values()) {
      if (out.length >= BADGE_MAX) break;
      if (item.type !== "card" || item.kind === "board" || item.kind === "image") continue;
      const rect = r.get(item.uid);
      if (rect && rectsIntersect(rect, view)) out.push(item);
    }
    return out;
  };
  const applyBadges = () => {
    if (disposed) return;
    const map = new Map();
    for (const item of visibleBadgeItems()) {
      const hit = badgeCache.get(badgeKeyOf(item));
      if (hit) map.set(item.uid, hit.stats);
    }
    itemsR.setBadges(map);
  };
  const refreshBadges = () => {
    if (disposed || !board()) return;
    // A gesture swallows this read. With stepSettle the gesture-end of a click that changed nothing does not
    // run, so the read arms again and goes once the gesture is over. The flag off keeps the old drop.
    if (gesturing) {
      if (stepOn()) scheduleBadges(RESUME_MS);
      return;
    }
    itemsR.setShowBadges(flag("show-card-badges", true));
    if (!flag("show-card-badges", true) || tier !== "detail" || typeof host?.cardStats !== "function") return;
    const items = visibleBadgeItems();
    const now = Date.now();
    const misses = [];
    const seen = new Set();
    for (const item of items) {
      const key = badgeKeyOf(item);
      const hit = badgeCache.get(key);
      if ((hit && now - hit.at < BADGE_TTL_MS) || seen.has(key) || badgePending.has(key)) continue;
      seen.add(key);
      misses.push({ key, target: badgeTargetOf(item) });
    }
    if (!misses.length) { applyBadges(); return; }
    // The stats queries scan the graph on the main thread. One cardStats call is four queries whatever
    // the chunk size, so a host that can step them does one query per idle slice. The cache is written
    // when the job finishes. A host with only cardStats keeps the old chunked call.
    for (const m of misses) badgePending.add(m.key);
    if (typeof host.cardStatsJob === "function") {
      const job = host.cardStatsJob(misses.map((m) => m.target), { boardUid });
      const pump = () => {
        if (disposed) return;
        let done = false;
        try { done = job.step() === true; } catch {
          // A throw is not a finished read. Drop the pending keys and leave the cache empty so the next change asks again.
          for (const m of misses) badgePending.delete(m.key);
          return;
        }
        if (!done) { timers.bgIdle(pump, "badges", BADGE_JOB); return; }
        const res = job.result();
        const at = Date.now();
        for (const m of misses) {
          badgePending.delete(m.key);
          const stats = res instanceof Map ? res.get(m.key) : res?.[m.key];
          badgeCache.set(m.key, { at, stats: stats || { refs: 0, boards: 0, open: 0, done: 0 } });
        }
        timers.bgIdle(() => { if (!disposed) applyBadges(); }, "badges-paint", BADGE_JOB);
      };
      timers.bgIdle(pump, "badges", BADGE_JOB);
      return;
    }
    const runChunk = (list) => {
      if (disposed) return;
      const chunk = list.slice(0, BADGE_CHUNK);
      const rest = list.slice(BADGE_CHUNK);
      let res;
      try { res = host.cardStats(chunk.map((m) => m.target), { boardUid }); } catch { res = undefined; }
      const at = Date.now();
      for (const m of chunk) {
        badgePending.delete(m.key);
        if (res === undefined) continue;
        const stats = res instanceof Map ? res.get(m.key) : res?.[m.key];
        badgeCache.set(m.key, { at, stats: stats || { refs: 0, boards: 0, open: 0, done: 0 } });
      }
      // P8 U2: the repaint in its own slice (read + repaint in one were 130 ms slices on the PhD main board).
      timers.bgIdle(() => {
        if (disposed) return;
        applyBadges();
        if (rest.length) timers.bgIdle(() => runChunk(rest), "badges", BADGE_JOB);
      }, "badges-paint", BADGE_JOB);
    };
    timers.bgIdle(() => runChunk(misses), "badges", BADGE_JOB);
  };
  // INSTANT-3. Badge counts from the snapshot paint in the first frame. They are
  // stamped stale, so the idle refresh still reads the graph once.
  const seedSnapshotBadges = () => {
    const b = board();
    if (!b || !snapItems.size || !flag("show-card-badges", true)) return;
    let seeded = 0;
    for (const item of b.items.values()) {
      const stats = snapItems.get(item.uid)?.badges;
      if (!stats || item.type !== "card" || !item.target) continue;
      const key = badgeKeyOf(item);
      if (badgeCache.has(key)) continue;
      badgeCache.set(key, { at: 0, stats: { refs: 0, boards: 0, open: 0, done: 0, ...stats } });
      seeded += 1;
    }
    if (seeded) applyBadges();
  };
  // A trusted open already has counts. Stamp every card fresh, zeros where the store has no row,
  // so the idle refresh does not read the graph for a card the stored map left out.
  const seedStoredBadges = () => {
    if (disposed) return;
    try { if (notedSpeedFlags().storedDerived === false) return; } catch { /* default on */ }
    if (typeof host?.storedDerived !== "function") return;
    let got = null;
    try { got = host.storedDerived(boardUid); } catch { got = null; }
    const badges = got?.badges;
    if (!badges || typeof badges.get !== "function") return;
    const b = board();
    if (!b) return;
    const at = Date.now();
    const zero = { refs: 0, boards: 0, open: 0, done: 0 };
    for (const item of b.items.values()) {
      if (item.type !== "card" || !item.target) continue;
      const key = badgeKeyOf(item);
      const stats = badges.get(key) || zero;
      badgeCache.set(key, { at, stats: { ...zero, ...stats } });
    }
    applyBadges();
  };
  // Last known counts per card uid, for the open snapshot.
  let badgeMemo = null;
  const badgeMemoStats = { builds: 0, hits: 0 };
  const badgeStatsByUid = () => {
    const b = board();
    if (!b) return new Map();
    if (badgeMemo && badgeMemo.board === b && badgeMemo.rev === badgeRev) {
      badgeMemoStats.hits += 1;
      return badgeMemo.map;
    }
    const out = new Map();
    for (const item of b.items.values()) {
      if (item.type !== "card" || !item.target) continue;
      const hit = badgeCache.get(badgeKeyOf(item));
      if (hit?.stats) out.set(item.uid, hit.stats);
    }
    badgeMemoStats.builds += 1;
    badgeMemo = { board: b, rev: badgeRev, map: out };
    return out;
  };
  const scheduleBadges = (ms = 0) => {
    if (disposed || suspended) return;
    badgeTimer?.();
    badgeTimer = timers.later(() => { badgeTimer = null; refreshBadges(); }, ms);
  };

  let suspendedBoard = null;
  let edgesZoomAt = NaN;
  let wheelLayer = false;
  // Query reads wait out a gesture, a wheel burst, and a settle that is still in parts.
  try { itemsR.setQueryBusy(() => Boolean(gesturing || wheelLayer || settleLive)); } catch { /* query */ }
  // R4 (speed flag zoomNoLayer): a Ctrl/pinch zoom burst paints the world on the main thread each frame instead of
  // scaling a will-change layer. On a zoom-out the compositor showed the scaled layer before the newly revealed area
  // was rastered: a blank frame 3 ms after the last one (QA5 B/C zoom-out #10, checkerboarding). Pans keep the layer.
  let zoomGesture = false;
  let zoomWheel = false;
  const zoomNoLayer = () => { try { return notedSpeedFlags().zoomNoLayer !== false; } catch { return false; } };
  const worldLayer = () => (gesturing || wheelLayer) && !((zoomGesture || zoomWheel) && zoomNoLayer());
  let minimapAt = -Infinity;
  const MINIMAP_WHEEL_MS = 150;
  const perfNow = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now());
  // Arrow heads are max(8 + 2w, 6 / zoom): above 0.6 they do not change; below, in 25% steps.
  const zoomHeadsOn = () => { try { return notedSpeedFlags().zoomHeads !== false; } catch { return true; } };
  const edgeZoomKey = (z) => (!(z > 0) ? "" : `${z >= 0.6 ? "hi" : Math.round(Math.log(z) / Math.log(1.25))}:${z < 0.3}`);
  // A camera frame attaches what it brings near, a few shells and edges at a time. (One batch every ~90 ms with a
  // larger budget was tried on the PhD main board and measured worse: bigger batches, longer recalcs.)
  // A wheel burst, a drag pan or a pinch attaches nothing until it settles (gesture-underlay.js has the numbers);
  // the underlay shows what is not in the DOM yet. Kill switch: speed flag deferReveal.
  const underlay = createGestureUnderlay({ doc, world, root, before: () => edgesSvg });
  let underlayDrawn = false;
  const deferOn = () => { try { return notedSpeedFlags().deferReveal !== false; } catch { return true; } };
  const styledUnderlay = () => { try { return notedSpeedFlags().styledUnderlay !== false; } catch { return true; } };
  const deferReveal = () => {
    if (!wheelLayer && !gesturing) return false;
    if (gesturing) { const kind = ctl.gestureKind?.(); if (kind && kind !== "pan" && kind !== "pinch") return false; }
    return deferOn() && Boolean(itemsR.isVirtual?.());
  };
  // Shell builds follow the same burst as the reveal cull. The flag is on before the event's hit-test,
  // and off again when the burst ends, which rearms the priority frame and the background pump.
  // E6 (perf2, speed flag dragLayer): a drag of DRAG_LAYER_MIN+ moving items. Their edges ride one layer and each moving
  // shell is its own compositor layer for the drag (will-change), so a pointer frame is transforms only.
  const DRAG_LAYER_MIN = 24;
  let dragRide = null;
  const dragLayerWanted = (set) => {
    try { if (notedSpeedFlags().dragLayer === false) return false; } catch { return false; }
    return gesturing && ctl.gestureKind?.() === "move" && set.size >= DRAG_LAYER_MIN;
  };
  const beginDragRide = (b, set) => {
    const shells = [];
    // E2-6: the moving shells ride one group per layer (cards.js beginDragGroup); per-shell layers otherwise.
    const grouped = Boolean(itemsR.beginDragGroup?.(set));
    if (!grouped) {
      for (const uid of set) {
        const el = itemsR.shellOf(uid);
        if (el?.style) { el.style.willChange = "transform"; shells.push(el); }
      }
    }
    dragRide = { shells, grouped, edges: edgesR.beginDrag(b, set), turn: 0 };
  };
  // The edges that cross the moving set and have an end near the view, at most DRAG_EDGE_BUDGET a frame (the rest of
  // them in turn on the next frames). An edge far from the view is placed by the drop's commit (or stays where it
  // was on a cancel, which is where it belongs).
  const DRAG_EDGE_BUDGET = 300;
  const rideCrossing = (b, touching) => {
    const inner = edgesR.dragInner() || new Set();
    const view = size.width ? visibleWorldRect(vp, size, ATTACH_MARGIN) : null;
    const r = paintRects();
    const near = [];
    for (const uid of touching) {
      if (inner.has(uid)) continue;
      const e = b.edges.get(uid);
      if (!e) continue;
      const a = r.get(e.from), c = r.get(e.to);
      if (view && !(a && rectsIntersect(a, view)) && !(c && rectsIntersect(c, view))) continue;
      near.push(uid);
    }
    if (near.length <= DRAG_EDGE_BUDGET) return near;
    const start = dragRide.turn % near.length;
    dragRide.turn += DRAG_EDGE_BUDGET;
    const out = near.slice(start, start + DRAG_EDGE_BUDGET);
    if (out.length < DRAG_EDGE_BUDGET) out.push(...near.slice(0, DRAG_EDGE_BUDGET - out.length));
    return out;
  };
  const endDragRide = () => {
    if (!dragRide) return;
    const ride = dragRide;
    dragRide = null;
    for (const el of ride.shells) { try { el.style.willChange = ""; } catch { /* gone */ } }
    if (ride.grouped) { try { itemsR.endDragGroup?.(); } catch { /* renderer */ } }
    const b = board();
    edgesR.endDrag(b ? { board: b, rects: paintRects(), zoom: vp.zoom } : null);
  };
  const bgHoldKey = {};
  // W7 Q1 (quietAnims): the board's endless CSS animations (another extension's task checkbox spins) that cannot be
  // seen stop ticking. Busy: a gesture or wheel burst, an armed zoom animation, a settle (its timer or its parts).
  // The box is read fresh at the sweep (an idle slot, layout clean): the cached rootRect goes stale when the Roam page
  // scrolls under the board, and a stale box would keep a seen checkbox frozen.
  if (notedSpeedFlags().quietAnims !== false) quiet = createQuietAnims({ root, win, boardRect: () => root.getBoundingClientRect(), isBusy: () => gesturing || wheelLayer || Boolean(zoomOff) || Boolean(settleTimer) || settleLive, schedule: (fn) => timers.bgIdle(fn, "quiet-anims") });
  // W7 Q1-2: the gesture ledger gets the view's own gestures (KINDS words; resize, marquee and the rest have none).
  const ledgerOn = () => { try { return Boolean(speedLedger) && notedSpeedFlags().slowLog !== false; } catch { return false; } };
  const RAIL_STEP = "rail zoom step";
  const gestureLedgerKind = () => {
    if (wheelLayer && !gesturing) return zoomWheel ? "wheel or pinch zoom" : "wheel pan";
    if (zoomGesture) return "wheel or pinch zoom";
    let k = null;
    try { k = ctl.gestureKind?.(); } catch { k = null; }
    return k === "pan" ? "pan drag" : k === "pinch" ? "wheel or pinch zoom" : k === "move" ? "card drag" : "";
  };
  function ledgerBegin(kind) {
    if (!kind || kind === ledgerKind || !ledgerOn()) return;
    ledgerKind = kind;
    try { speedLedger.begin(kind, "view"); } catch { /* ledger */ }
  }
  function ledgerEnd(kind = "") {
    if (!ledgerKind || (kind && kind !== ledgerKind)) return;
    ledgerKind = "";
    try { speedLedger?.end?.("view"); } catch { /* ledger */ }
  }
  // The background hold opening is a gesture's start: pause them all and open its ledger gesture. A pointer gesture
  // holds from its pointerdown, so it starts when it first moves (a click hushes nothing and books nothing); a wheel
  // burst at once. The hold's close asks a sweep only when the gesture went live (a click that never moved hushed nothing).
  function syncGestureHold(on) {
    if (on !== gestureHeld) {
      gestureHeld = on;
      if (!on) {
        const wasLive = gestureLive;
        gestureLive = false;
        if (ledgerKind !== RAIL_STEP) ledgerEnd();
        if (wasLive) quiet?.sweepSoon();
        return;
      }
    } else if (!on) return;
    if (!gestureLive) {
      let moved = wheelLayer || zoomGesture;
      if (!moved) { try { moved = Boolean(ctl.gestureMoved?.()); } catch { moved = false; } }
      if (!moved) return;
      gestureLive = true;
      quiet?.hush();
    }
    ledgerBegin(gestureLedgerKind());
  }
  // The view's render frame while a gesture is open: a held pointer gesture that moved starts; the ledger books it.
  function gestureFrame(t) {
    if (gestureHeld && !gestureLive) syncGestureHold(true);
    if (ledgerKind) { try { speedLedger.frame(t); } catch { /* ledger */ } }
  }
  // The zoom animation (rail buttons, Fit) arming and clearing, with the root's zooming flag.
  function setZooming(on) {
    setRootFlag("zooming", on);
    if (on === zoomAnimLive) return;
    zoomAnimLive = on;
    if (on) { quiet?.hush(); ledgerBegin(RAIL_STEP); }
    else { quiet?.sweepSoon(); ledgerEnd(RAIL_STEP); }
  }
  // A card's own scroller can bring a paused checkbox into view without a settle.
  let quietScroll = null;
  if (quiet) listen(root, "scroll", () => { quietScroll?.(); quietScroll = timers.later(() => { quietScroll = null; quiet?.sweepSoon(); }, 300); }, { capture: true, passive: true });
  const gestureJobsOn = () => {
    try { return notedSpeedFlags().gestureJobs !== false; } catch { return true; }
  };
  // isBig waits for the first sync. A cold key still has the session board.
  const gestureBoardBig = () => {
    try { if (itemsR.isBig?.()) return true; } catch { /* renderer */ }
    return (board()?.items?.size || 0) > CARD_REFS_MAX;
  };
  const syncShellHold = () => {
    const hold = deferReveal();
    if (hold) cancelSlice();
    else if (dirty.edges.size && !disposed && !suspended) schedule(); // E3-1: edge slices held by the burst
    try { itemsR.holdShells?.(hold); } catch { /* renderer */ }
    // E5: no background slice while a gesture or a wheel burst is open; the quiet after it starts at its settle.
    try { sharedBgBudget().hold(bgHoldKey, !disposed && !suspended && (gesturing || wheelLayer)); } catch { /* budget */ }
    syncGestureHold(!disposed && !suspended && (gesturing || wheelLayer));
  };
  // "burst": every unattached item and edge (showUnderlay); "cover": only the overview-fast queue.
  let underlayKind = "";
  // The tier the boxes were drawn for: a burst canvas kept through a settle that flipped the tier is drawn again.
  let underlayTier = "";
  // W7 Z1-5 (wheelNoAlloc): the burst underlay's box for each card and the [from, to] pair for each edge are kept per
  // board and updated in place, so a burst redraw (each time the camera leaves the drawn window) builds no new object
  // per card and edge. Off, every redraw built them all again (stress board: ~6,400 objects a redraw).
  const burstEntries = new Map();
  const burstPairs = new Map();
  let burstBoard = null;
  const wheelNoAllocOn = () => { try { return notedSpeedFlags().wheelNoAlloc !== false; } catch { return false; } };
  const burstEntry = (item, rect, memoOn) => {
    let entry = burstEntries.get(item.uid);
    if (!entry) { entry = { uid: item.uid, rect, color: "", title: "", cover: "", coverFit: "cover" }; burstEntries.set(item.uid, entry); }
    entry.rect = rect;
    entry.color = item.color || "";
    entry.title = item.title || "";
    entry.cover = canvasCoverOf(item, memoOn);
    entry.coverFit = item.kind === "image" ? "contain" : "cover";
    const shape = item.type === "text" && item.shape ? item.shape : undefined;
    if (shape !== undefined || "shape" in entry) entry.shape = shape;
    if (item.mind && item.mindLayout) {
      const m = entry.mind;
      if (!m || m.layout !== item.mindLayout || m.dx !== item.mindDx || m.dy !== item.mindDy) entry.mind = { layout: item.mindLayout, dx: item.mindDx, dy: item.mindDy };
    } else if ("mind" in entry) entry.mind = undefined;
    return entry;
  };
  const showUnderlay = () => {
    // C2: the overview canvas is the underlay already. A pan or a zoom burst does not redraw it (unless it no longer
    // covers the view sharply, E2-1).
    if (overviewCanvasOn() && paintOverviewCanvas({ band: false })) return;
    // E2-1: a burst canvas that the camera has left, or zoomed past its resolution, is drawn again (fills only).
    if (underlayDrawn && underlayKind === "burst" && size.width && !underlay.covers(visibleWorldRect(vp, size, 0), vp.zoom, win?.devicePixelRatio || 1)) underlayDrawn = false;
    if (underlayDrawn) return;
    underlayDrawn = true;
    underlayKind = "burst";
    const b = board();
    if (!b) return;
    const r = paintRects();
    const items = [];
    const keep = wheelNoAllocOn();
    if (!keep || burstBoard !== b) { burstEntries.clear(); burstPairs.clear(); burstBoard = keep ? b : null; }
    const memoOn = coverKeyMemoOn();
    for (const item of b.items.values()) {
      if (item.type === "section") continue;
      const rect = r.get(item.uid);
      if (!rect || itemsR.attachedUid(item.uid)) continue;
      if (!keep) { items.push({ uid: item.uid, rect, color: item.color || "", title: item.title || "", cover: canvasCoverOf(item, memoOn), coverFit: item.kind === "image" ? "contain" : "cover", ...(item.type === "text" && item.shape ? { shape: item.shape } : {}), ...(item.mind && item.mindLayout ? { mind: { layout: item.mindLayout, dx: item.mindDx, dy: item.mindDy } } : {}) }); continue; }
      items.push(burstEntry(item, rect, memoOn));
    }
    const edges = [];
    if (edgesR.isVirtual?.(b)) {
      for (const e of b.edges.values()) {
        if (edgesR.edgeShown(e.uid)) continue;
        const a = r.get(e.from), c = r.get(e.to);
        if (!a || !c) continue;
        if (!keep) { edges.push([a, c]); continue; }
        let pair = burstPairs.get(e.uid);
        if (!pair || pair[0] !== a || pair[1] !== c) { pair = [a, c]; burstPairs.set(e.uid, pair); }
        edges.push(pair);
      }
    }
    underlayTier = tier;
    underlay.draw({ items, edges, zoom: vp.zoom, dpr: win?.devicePixelRatio || 1, styled: styledUnderlay(), tier, view: underlayView() });
  };
  // E2-1: the camera's world rect, for the underlay's window and titles (null before the first measure).
  const underlayView = () => (size.width ? visibleWorldRect(vp, size, 0) : null);
  const endUnderlay = () => { underlayDrawn = false; };
  // Live at map zoom drops the snapshot while shells are still queued. Those cards stay as boxes on the
  // gesture underlay (pointer-events none) until the pump or a hit builds them. A gesture hides that canvas
  // when it settles; draw the queue again afterwards. A zoom from that cover into detail keeps the boxes
  // until the queue is empty. Opening already at detail does not paint them.
  let coverUids = new Set();
  // W7 Z1-3: see releaseUnderlay.
  const coverOnceOn = () => { try { return notedSpeedFlags().coverOncePerSettle !== false; } catch { return false; } };
  const coverStats = { released: 0, painted: 0, held: 0, skipped: 0 };
  let coverReleaseFrame = null;
  // F1b-2: the queued hand-off paint was skipped because a press began in that frame. A press that ends as a plain
  // click has no settle to paint it, so the no-settle end of the gesture runs the release then.
  let coverReleaseSkipped = false;
  // A card counts as drawn when its shell exists. A parked or detached shell was painted and then
  // taken out of the document, so it still counts. Map-zoom cover boxes are the same card colour as
  // the board, so they do not. Overview still releases an edge onto those boxes (3.31.0). An end
  // outside the view never holds the edge (the edge layer): a long arrow to an off-screen card is
  // drawn while an in-view card that is still empty keeps its arrows back. The open snapshot paints
  // its own edges, so a card that is only in the snapshot does not release a live edge.
  const endpointReady = (uid) => {
    if (!uid) return false;
    if (itemsR.shellOf?.(uid)) return true;
    return tier === "overview" && coverUids.has(uid);
  };
  // E3-1: the cover was drawn again for every pump chunk (QA4 B zoom-in: a full-size bitmap raster per chunk, ~20 in a
  // settle). A box under an attached shell is hidden by the shell, so a `quiet` call (the queue or the shells changed)
  // draws again only when the canvas no longer shows what it should: an in-view card with no shell and no box, the
  // rects or the tier changed (a box at a card's old place), or nothing is left to cover (hide).
  let coverRects = null;
  // paintRects() is a new Map each call: the key is the board, the stored rects and the live (edit) rects.
  const coverStamp = () => ({ b: board(), r: rects(), live: liveRects });
  const sameCoverStamp = (k) => Boolean(k) && k.b === board() && k.r === rects() && k.live === liveRects;
  const coverCurrent = (items) => {
    if (!underlay.isShown() || underlayKind !== "cover" || !sameCoverStamp(coverRects) || underlayTier !== tier || !size.width) return false;
    const view = visibleWorldRect(vp, size, 0);
    const drawn = underlay.drawnUids();
    for (const item of items) if (!drawn.has(item.uid) && rectsIntersect(item.rect, view)) return false;
    return true;
  };
  paintOverviewCover = ({ quiet = false } = {}) => {
    if (disposed) return;
    // W7 Z1-3: a quiet repaint (the shell queue or the attached shells changed) while the settle's frame parts or its
    // slices run, or while its hand-off paint is queued, is the paint that hand-off makes anyway: the burst canvas or
    // the cover already up shows every unattached card until then.
    if (quiet && coverOnceOn() && (coverReleaseFrame || settleFramesLive || slicing) && !overviewCanvasOn()) { coverStats.held += 1; return; }
    if (overviewCanvasOn()) {
      ovDirty = true;
      if (!wheelLayer) paintOverviewCanvas({ band: !gesturing });
      return;
    }
    if (underlayDrawn) return;
    gapCover = false;
    try { if (notedSpeedFlags().overviewFast === false) { coverUids = new Set(); if (!paintGapCover(quiet)) underlay.hide(); return; } } catch { coverUids = new Set(); return; }
    if (tier === "detail" && itemsR.coverHeld?.() !== true) {
      coverUids = new Set();
      if (!paintGapCover(quiet)) underlay.hide();
      return;
    }
    const items = itemsR.pendingBoxes?.() || [];
    // E2-2: a built shell that is not in the DOM yet (a slice still to come) keeps its box as well.
    if (styledUnderlay()) items.push(...gapBoxes(new Set(items.map((item) => item.uid))));
    if (!items.length) { coverUids = new Set(); underlay.hide(); return; }
    if (quiet && coverCurrent(items)) return;
    coverUids = new Set(items.map((item) => item.uid));
    coverRects = coverStamp();
    underlayKind = "cover";
    // E1: the open snapshot drew the arrows; an arrow still held back for a queued end is a hairline here until then.
    const edges = [];
    const b = styledUnderlay() ? board() : null;
    if (b && edgesR.isVirtual?.(b)) {
      const r = paintRects();
      for (const e of b.edges.values()) {
        if (edgesR.edgeShown(e.uid) || !(coverUids.has(e.from) || coverUids.has(e.to))) continue;
        const a = r.get(e.from), c = r.get(e.to);
        if (a && c) edges.push([a, c]);
      }
    }
    underlayTier = tier;
    underlay.draw({ items, edges, zoom: vp.zoom, dpr: win?.devicePixelRatio || 1, styled: styledUnderlay(), tier, view: underlayView() });
  };
  const releaseNow = () => {
    // E2-2: the cover that follows is drawn here; with underlayDrawn still set it returned at once, and an in-view card
    // still queued for its shell (a zoom into a part of the board the open had not built yet) showed nothing until the
    // pump built it (QA3 zoom-in: 123 of 139 cards for ~0.6 s).
    underlayDrawn = false;
    underlay.hide();
    coverStats.painted += 1;
    paintOverviewCover();
  };
  // W7 Z1-3 (speed flag coverOncePerSettle): the hand-off cover was painted in the task that had just attached shells
  // and flipped the tier, so its canvas calls (the title font, the first draw into a resized bitmap) forced the style
  // recalc of the whole board: 504 ms of a rail-zoom run in paintOverviewCover under settleAttach, 80-100 ms a paint.
  // It is painted once, at the start of the next frame, after the browser has done that style pass in its own frame;
  // the canvas up now (the burst at the new zoom, or the last cover) stays until then. Requests in between share it.
  const releaseUnderlay = () => {
    coverReleaseSkipped = false;
    if (overviewCanvasOn() && paintOverviewCanvas()) return;
    coverStats.released += 1;
    if (!coverOnceOn()) { releaseNow(); return; }
    if (coverReleaseFrame) return;
    coverReleaseFrame = timers.frame(() => {
      coverReleaseFrame = null;
      if (disposed || suspended) return;
      // A gesture or a new settle's slices own the canvas now; their own hand-off paints the cover.
      if (gesturing || wheelLayer || slicing) { coverStats.skipped += 1; coverReleaseSkipped = true; return; }
      if (overviewCanvasOn() && paintOverviewCanvas()) return;
      releaseNow();
    }, "cover-release");
  };
  // E2-2 (styledUnderlay): the in-view cards with no shell in the DOM (queued for a build, or built and not attached
  // yet), as boxes. Drawn after a settle hands off at detail, and redrawn as shells are built until none is left.
  const gapBoxes = (skip = null) => {
    const b = board();
    if (!b || !size.width || !itemsR.isVirtual?.()) return [];
    const view = visibleWorldRect(vp, size, 0);
    const r = paintRects();
    const out = [];
    const memoOn = coverKeyMemoOn();
    for (const item of b.items.values()) {
      if (item.type === "section" || skip?.has(item.uid)) continue;
      const rect = r.get(item.uid);
      if (!rect || !rectsIntersect(rect, view) || itemsR.attachedUid(item.uid)) continue;
      out.push({ uid: item.uid, rect, color: item.color || "", title: item.title || "", cover: canvasCoverOf(item, memoOn), coverFit: item.kind === "image" ? "contain" : "cover" });
    }
    return out;
  };
  const paintGapCover = (quiet = false) => {
    if (!styledUnderlay()) return false;
    const items = gapBoxes();
    if (!items.length) return false;
    gapCover = true;
    if (quiet && coverCurrent(items)) return true;
    coverRects = coverStamp();
    underlayKind = "cover";
    underlayTier = tier;
    underlay.draw({ items, edges: [], zoom: vp.zoom, dpr: win?.devicePixelRatio || 1, styled: true, tier, view: underlayView() });
    return true;
  };
  refreshGapCover = () => {
    if (disposed || suspended || underlayDrawn || gesturing || wheelLayer || slicing || underlayKind !== "cover") return;
    paintOverviewCover({ quiet: true });
  };
  // C2. Overview tier of a big board on the underlay canvas (speed flag overviewCanvas, on by default since PXD-6).
  // Below zoom 0.2 a card is a coloured box of ~15x10 screen pixels with its header hidden (extension.css), and the
  // PhD main board built ~1,558 shells there that the overview CSS then hid (~1 s of pump CPU at open). On this tier
  // the card shells are not built or attached (cards.js canvasTier); one fillRect per card and hairline edges on the
  // underlay instead. The canvas sits inside .pxd-world, so a pan is the world transform and never redraws it.
  // Redraws: the zoom band (at the settle), the item set and rects, edges, colours (theme), selection, search and
  // focus. Sections, the selected card and an edited card stay real shells. Presses resolve through the model
  // (hitTest): a click selects on pointerup, a drag pans, a double click or a context menu builds that one shell.
  // Not drawn on this tier: the dust lens, strength lens, lane marks and badges (they paint shells; there are none).
  let ovDirty = true;
  let ovLook = "overview";
  // The tier this zoom shows (no hysteresis), for the canvas look; the overview look below 0.2 (styledUnderlay off: always).
  const canvasLook = () => (styledUnderlay() ? lodTier(vp.zoom, "detail", { threshold: mapThreshold() }) : "overview");
  let ovBand = null;
  let ovModel = null;
  let ovRects = null;
  let ovAttached = -1;
  // W4-C: derived links ride the canvas too. session.links is replaced on every change; the legend's hidden names and
  // the attr styles filter them. (Not dirty.links: every settle sets it, and a pan must not redraw.)
  let ovLinkSrc = null;
  let ovLinkKey = "";
  let ovLinks = 0;
  let ovDraws = 0;
  let ovItems = 0;
  let canvasSearch = null;
  let canvasFocus = null;
  const ovBandOf = (z) => Math.round(Math.log(z > 0 ? z : 1) / Math.log(1.5));
  const overviewCanvasOn = () => tier === "overview" && Boolean(itemsR.canvasTier?.());
  const paintOverviewCanvas = ({ band = true } = {}) => {
    if (disposed || suspended) return false;
    const b = board();
    if (!b) return false;
    const nextBand = ovBandOf(vp.zoom);
    const shown = underlay.isShown() && underlayKind === "overview";
    // The item set, rects and edges are one model: a new board or rects object is a change.
    // A tier flip inside a camera frame draws before the settle detaches the card shells: the attached count is part
    // of the key (selection changes, the other way a card attaches here, set ovDirty themselves).
    const model = rects();
    const attached = itemsR.attachedCount?.() ?? 0;
    const linkSrc = session.links || null;
    let linkKey = "";
    try { if (linkSrc?.length) linkKey = [...hiddenAttrs].join("\u0001"); } catch { linkKey = ""; }
    if (b !== ovModel || model !== ovRects || attached !== ovAttached || linkSrc !== ovLinkSrc || linkKey !== ovLinkKey) ovDirty = true;
    const sharp = !size.width || underlay.covers(visibleWorldRect(vp, size, 0), vp.zoom, win?.devicePixelRatio || 1);
    // E3-4: the boxes take the look of the tier this zoom shows, also inside a burst (the tier itself flips at the
    // settle). At 0.3 the canvas drew flat overview blocks with no titles until the settle, then the map shells landed
    // in the dark card look with titles (QA4 C ovmap #10 -> #11).
    const look = canvasLook();
    if (shown && !ovDirty && sharp && look === ovLook && (!band || nextBand === ovBand)) { underlayDrawn = true; return true; }
    ovDirty = false;
    ovLook = look;
    ovBand = nextBand;
    ovModel = b;
    ovRects = model;
    ovAttached = attached;
    ovLinkSrc = linkSrc;
    ovLinkKey = linkKey;
    const r = paintRects();
    const sel = new Set(selection.items);
    const items = [];
    const memoOn = coverKeyMemoOn();
    for (const uid of b.order) {
      const item = b.items.get(uid);
      if (!item || item.type === "section") continue;
      const rect = r.get(uid);
      if (!rect || itemsR.attachedUid(uid)) continue;
      const hit = Boolean(canvasSearch?.has(uid));
      const dim = Boolean((canvasSearch && !hit) || (canvasFocus && !canvasFocus.has(uid)));
      items.push({ uid, rect, color: item.color || "", title: item.title || "", dim, hit, selected: sel.has(uid), cover: canvasCoverOf(item, memoOn), coverFit: item.kind === "image" ? "contain" : "cover", ...(item.type === "text" && item.shape ? { shape: item.shape } : {}), ...(item.mind && item.mindLayout ? { mind: { layout: item.mindLayout, dx: item.mindDx, dy: item.mindDy } } : {}) });
    }
    const edges = [];
    for (const e of b.edges.values()) {
      if (edgesR.edgeShown(e.uid)) continue;
      const a = r.get(e.from), c = r.get(e.to);
      if (a && c) edges.push([a, c]);
    }
    // The links the edge layer parked on this tier (all but a selected one), after the legend's filter.
    const links = [];
    let linkList = [];
    try { if (linkSrc?.length) linkList = paintedLinks(); } catch { linkList = []; }
    for (const l of linkList) {
      if (edgesR.linkShown?.(l.key)) continue;
      const a = r.get(l.from), c = r.get(l.to);
      if (a && c) links.push([a, c]);
    }
    underlayDrawn = true;
    underlayKind = "overview";
    coverUids = new Set();
    ovDraws += 1;
    ovItems = items.length;
    ovLinks = links.length;
    underlay.drawOverview({ items, edges, links, zoom: vp.zoom, dpr: win?.devicePixelRatio || 1, view: underlayView(), look });
    return true;
  };
  // C1. The settle after a fit or a zoom out on a big board attached every near shell and edge in one task (PhD MAIN
  // at fit: ~1,500 shells and ~2,114 edges, 60-120 ms, most of the zoom-in tier flip). It attaches one slice per
  // frame instead, nearest the view centre first (selected and editing cards before that), and the underlay boxes
  // stay up until both queues are empty. A burst that starts meanwhile stops the slices; its own settle resumes them.
  // Kill switch: speed flag slicedSettle.
  const SETTLE_SHELLS = 48;
  const SETTLE_EDGES = 120;
  const SETTLE_SLICE_MS = 6;
  // E3-5 (perf2, speed flag adaptiveSlices): the browser's attach cost is not in our 6 ms (QA4 crumb back: 12 slices of
  // 120-374 ms with ~4 ms of Plexus JS each). The time from one slice to the next is that frame: past one long frame
  // the next slice takes half (down to SLICE_MIN_SHELLS), under a short one it doubles back (up to SETTLE_SHELLS). The
  // resume and the hand-back from the overview canvas, where every shell attaches into a restyled board, start at 24.
  const SLICE_MIN_SHELLS = 12;
  const RESUME_SLICE_SHELLS = 24;
  const SLICE_LONG_MS = 50;
  const SLICE_SHORT_MS = 24;
  // PERF5-P4 (speed flag sliceGrow): live, most of a long slice frame is a fixed cost of any frame that attaches into the
  // board (Roam's :has() anchors restyle every inline-styled element: QA5 zoom-out settle 36-40 tasks / 5.5 s with
  // 2-8 ms of Plexus each). Halving there doubles the frames that pay it. A long frame in which the slice's own script
  // was under a quarter of it doubles the budget instead (up to SLICE_GROW_MAX, the script budget scaled with it); a
  // frame that grew with the slice (1.6x the last one after a bigger slice) still halves it.
  const SLICE_GROW_MAX = 384;
  const SLICE_MS_MAX = 40;
  let sliceShells = SETTLE_SHELLS;
  let sliceAt = 0;
  let sliceJs = 0;
  let lastGap = 0;
  let lastShells = 0;
  const sliceLog = [];
  const adaptiveOn = () => { try { return notedSpeedFlags().adaptiveSlices !== false; } catch { return false; } };
  const growOn = () => { try { return notedSpeedFlags().sliceGrow !== false; } catch { return false; } };
  const sliceEdgeBudget = () => (adaptiveOn() ? Math.round((SETTLE_EDGES * sliceShells) / SETTLE_SHELLS) : SETTLE_EDGES);
  // W7 Z1-4 (hzBudget): the slice is scaled to the display's frame (frame-clock.js); at 60 Hz it is SETTLE_SLICE_MS.
  const sliceMs = () => {
    const base = frameSliceMs(SETTLE_SLICE_MS);
    return adaptiveOn() && growOn() && sliceShells > SETTLE_SHELLS ? Math.min(SLICE_MS_MAX, (base * sliceShells) / SETTLE_SHELLS) : base;
  };
  const adaptSlice = () => {
    const gap = sliceAt ? perfNow() - sliceAt : 0;
    const used = sliceShells;
    if (!adaptiveOn()) sliceShells = SETTLE_SHELLS;
    else if (gap > SLICE_LONG_MS) {
      const scaled = lastGap > 0 && used > lastShells && gap >= lastGap * 1.6;
      if (growOn() && !scaled && sliceJs * 4 < gap) sliceShells = Math.min(SLICE_GROW_MAX, sliceShells * 2);
      else sliceShells = Math.max(SLICE_MIN_SHELLS, Math.floor(sliceShells / 2));
    } else if (gap && gap < SLICE_SHORT_MS && sliceShells < SETTLE_SHELLS) sliceShells = Math.min(SETTLE_SHELLS, sliceShells * 2);
    if (gap) { lastGap = gap; lastShells = used; }
    sliceLog.push(sliceShells);
    if (sliceLog.length > 60) sliceLog.shift();
  };
  let sliceFrame = null;
  let slicing = false;
  const resumeView = () => {
    suspended = false;
    bindBoardCommands();
    if (galleryMode) galleryCtl.open({ preserve: true });
    try { chrome.toolbar.setSwitcherOpen(false); } catch { /* gone */ }
    resumeObservers();
    try { itemsR.resumeShells?.(); } catch { /* shells */ }
    try { itemsR.refreshLinkedRefs?.(); } catch { /* linked */ }
    timers.resumeBg();
    armCoverWarm();
    // The DOM was kept while parked. Only a board that changed meanwhile needs the full pass (a change that lands
    // later arrives through the session as usual); otherwise the camera, selection and minimap are enough.
    // A shell queue still open has to sync before the pump arms again, even when the board object is the same.
    // E1 (perf2): the same board with shells still queued syncs its shells only. The full pass also re-placed every
    // edge (PhD main board crumb back: ~2,000 edges re-pathed, 1,936 `d` rewrites per edge part) though no edge moved.
    if (board() !== suspendedBoard || (itemsR.queuedCount?.() > 0 && notedSpeedFlags().keepFullscreen === false)) {
    dirty.all = true;
    dirty.structural = true;
    } else if (itemsR.queuedCount?.() > 0) {
    dirty.resync = true;
    dirty.viewport = true;
    dirty.selection = true;
    dirty.minimap = true;
    } else {
    dirty.viewport = true;
    dirty.selection = true;
    dirty.minimap = true;
    }
    suspendedBoard = null;
    if (!dirty.all) sliceResume();
    schedule();
  };
  // E2-5 (perf2, speed flag slicedResume): a kept big board comes back with its RESUME_SHELLS shells nearest the view
  // centre; the rest leave the DOM before it un-parks and come back in the settle's slices over styled boxes (the
  // bridge snapshot fades out on top). Crumb back to PhD MAIN at fit rendered ~1,500 shells in one 514-595 ms task.
  // E3-5: 48 (was 96), and the trim runs in unpark() before the root shows again: removing ~1,450 shells from a root
  // that had just un-parked was layout work in the resume task (QA4 crumb back: `resume` 416 ms, 403 of them Plexus).
  // While parked the root is content-visibility:hidden, so the removals there cost no style or layout.
  const RESUME_SHELLS = 48;
  let resumeTrimmed = false;
  const trimForResume = () => {
    resumeTrimmed = false;
    try { if (notedSpeedFlags().slicedResume === false) return false; } catch { return false; }
    if (!sliceWanted() || (itemsR.attachedCount?.() || 0) <= RESUME_SHELLS * 2) return false;
    const rect = visibleWorldRect(vp, size, ATTACH_MARGIN);
    resumeTrimmed = Boolean(itemsR.keepNearest?.(rect, RESUME_SHELLS));
    return resumeTrimmed;
  };
  const sliceResume = () => {
    const trimmed = resumeTrimmed || trimForResume();
    resumeTrimmed = false;
    if (!trimmed) return;
    underlayDrawn = false;
    showUnderlay();
    beginSlice(RESUME_SLICE_SHELLS);
    settleAttach();
  };
  const boardPhase = () => (suspended ? "parked" : wheelLayer ? "wheel" : gesturing ? (ctl.gestureKind?.() || "zoom") : slicing ? "slice" : settleTimer ? "settling" : "idle");
  const slicedSettleOn = () => { try { return notedSpeedFlags().slicedSettle !== false; } catch { return true; } };
  const sliceWanted = () => slicedSettleOn() && Boolean(size.width) && Boolean(itemsR.isVirtual?.());
  let sliceNeedsContent = false;
  const endSlice = () => {
    sliceFrame?.();
    sliceFrame = null;
    slicing = false;
    sliceNeedsContent = false;
    itemsR.sliceAttach?.(null);
  };
  // The canvas stays as it is; the next burst draws it again for what is attached by then.
  const cancelSlice = () => {
    if (!slicing) return;
    endSlice();
    underlayDrawn = false;
  };
  // Call before the settle's content pass: that pass then attaches one slice.
  const beginSlice = (start = 0) => {
    // A new settle starts at the full budget; the resume (sliceResume) and the hand-back from the canvas at 24.
    if (!slicing) sliceShells = start || SETTLE_SHELLS;
    if (!adaptiveOn()) sliceShells = SETTLE_SHELLS;
    sliceAt = 0;
    sliceJs = 0;
    lastGap = 0;
    lastShells = 0;
    if (sliceWanted()) {
      sliceLog.push(sliceShells);
      if (sliceLog.length > 60) sliceLog.shift();
      itemsR.sliceAttach?.({ budget: sliceShells, ms: sliceMs() });
    }
    else endSlice();
  };
  const sliceEdges = (rect) => (rect ? edgesR.cull?.(rect, { budget: sliceEdgeBudget(), ms: sliceMs() }) || 0 : 0);
  const sliceStep = () => {
    sliceFrame = null;
    if (!slicing) return;
    if (disposed || suspended) { endSlice(); return; }
    if (gesturing || wheelLayer) { cancelSlice(); return; }
    const rect = visibleWorldRect(vp, size, ATTACH_MARGIN);
    adaptSlice();
    const t0 = perfNow();
    const added = (itemsR.attachLeft?.() || 0) > 0 ? (itemsR.reveal?.(rect, sliceShells, sliceMs()) || 0) : 0;
    if (added > 0 && tier !== "overview") sliceNeedsContent = true;
    const edgesPending = dirty.edges.size > EDGE_SLICE || edgeSlicing;
    const edgesLeft = edgesPending ? 0 : sliceEdges(rect);
    sliceAt = perfNow();
    sliceJs = sliceAt - t0;
    const stillShells = (itemsR.attachLeft?.() || 0) > 0;
    if (sliceNeedsContent && !stillShells && tier !== "overview" && !gesturing && !wheelLayer) {
      sliceNeedsContent = false;
      scheduleContent();
    }
    if (edgesLeft || stillShells || edgesPending) { sliceFrame = timers.frame(sliceStep, "slice"); return; }
    endSlice();
    releaseUnderlay();
  };
  // The settle's edge pass and underlay hand-off (after beginSlice and the content pass).
  const settleAttach = () => {
    const rect = size.width ? visibleWorldRect(vp, size, ATTACH_MARGIN) : null;
    const edgesPending = dirty.edges.size > EDGE_SLICE || edgeSlicing;
    if (!sliceWanted()) {
      endSlice();
      if (rect && !edgesPending) edgesR.cull?.(rect);
      releaseUnderlay();
      return;
    }
    const edgesLeft = edgesPending ? 0 : sliceEdges(rect);
    if (!edgesLeft && !((itemsR.attachLeft?.() || 0) > 0)) { endSlice(); releaseUnderlay(); return; }
    // A burst's canvas (or the overview canvas being left) already shows every box that is not attached; a fit (no
    // burst) or the overview cover draws it.
    // E2-1: the overview canvas being left is drawn again in the new tier's card look (fill, border, radius, title), so
    // a map shell that attaches over its box changes nothing (it was a flat line-colour block: the pop at ~0.3).
    const stale = styledUnderlay() && ((underlayKind === "burst" && underlayTier !== tier) || (underlayKind === "overview" && tier !== "overview"));
    if (underlay.isShown() && !stale && (underlayKind === "burst" || underlayKind === "overview")) underlayDrawn = true;
    else { underlayDrawn = false; showUnderlay(); }
    slicing = true;
    sliceAt = perfNow();
    sliceFrame?.();
    sliceFrame = timers.frame(sliceStep, "slice");
  };
  const revealNear = (cameraMoved = true) => {
    if (!size.width) return;
    const view = visibleWorldRect(vp, size, 0);
    const near = visibleWorldRect(vp, size, ATTACH_MARGIN);
    const queued = cameraMoved && tier !== "overview" && (itemsR.queuedCount?.() || 0) > 0;
    if (queued) itemsR.promoteQueue?.(view, { nearest: true });
    const added = itemsR.reveal?.(near) || 0;
    if (!(dirty.edges.size > EDGE_SLICE || edgeSlicing)) edgesR.reveal?.(near);
    // SW6: a minimap jump or centerOn lands outside deferReveal; if shells are still queued in this view, paint the
    // gap cover at once so cards never vanish behind floating arrows.
    if (queued) {
      paintGapCover();
    }
    if (cameraMoved && added > 0 && tier !== "overview" && !gesturing && !wheelLayer && !deferReveal() && !slicing) {
      if ((itemsR.attachLeft?.() || 0) > 0 && sliceWanted()) {
        sliceNeedsContent = true;
        slicing = true;
        sliceAt = perfNow();
        sliceFrame?.();
        sliceFrame = timers.frame(sliceStep, "slice");
      } else {
        scheduleContent();
      }
    }
  };

  const paintGrid = () => {
    // A background image is sized and placed once (cover, centred); the pattern pitch would tile it.
    if (bgImage) return;
    if (bgPattern === "dots") { paintDotGrid(grid, vp); return; }
    const g = gridBackground(vp, bgPattern);
    if (!g) return;
    grid.style.backgroundSize = `${g.size}px ${g.size}px`;
    grid.style.backgroundPosition = `${g.x}px ${g.y}px`;
    if (bgPattern === "grid") {
      const mod = (v) => ((v % g.major) + g.major) % g.major;
      grid.style.setProperty("--pxd-grid-major", `${g.major}px`);
      grid.style.setProperty("--pxd-grid-major-x", `${mod(vp.x)}px`);
      grid.style.setProperty("--pxd-grid-major-y", `${mod(vp.y)}px`);
    }
  };
  // A long frame used to let the settle timer run between two queued wheel events: the settle attached a batch and
  // dropped the hit shield, the next wheel raised it again (a hover change over the board), that frame ran past
  // 120 ms, and the loop repeated (PhD main board: the first pan after an open, p95 152 ms with 6 s of long tasks).
  // A settle waits while input is still queued, at most SETTLE_WAIT_MS.
  const SETTLE_WAIT_MS = 600;
  let settleWaitAt = 0;
  const inputPending = () => {
    try { return Boolean(win?.navigator?.scheduling?.isInputPending?.({ includeContinuous: true })); } catch { return false; }
  };
  // Arrow sizes, link heads and the label cut-off follow the zoom: re-place every edge only when they change.
  // A pan settle on the PhD main board re-placed all 2,114 edges (~0.4 s each time the wheel paused).
  // WS6: a zoom-in on a big board named all 2,116 edges (nine EDGE_SLICE frames on the stress board's zoom-btn run).
  // On a virtual edge board the render parks an attached edge that is far from the new view (edges.js edgeFar: the
  // attach view widened by 1/8 a side) whether it is named or not, and reveal or cull place a parked or unbuilt edge
  // whole at the render's zoom when it comes near. The edges that must be named are the ones that stay attached (heads
  // sized for the old zoom) and the ones coming into view: an end box, or the box of both ends, meeting that widened
  // view (a superset of edgeNear's boxes-or-centre-segment test). Block-end edges are always named (screen-pixel pills).
  // Null keeps the old set: small or non-virtual board, no size yet, a structural or full frame pending, no edgeShown.
  const edgeZoomStats = { narrowed: 0, named: 0 };
  const zoomInEdges = () => {
    const b = board();
    if (!b || dirty.all || dirty.structural || !size.width || b.edges.size <= EDGE_SLICE) return null;
    if (typeof edgesR?.edgeShown !== "function" || edgesR.isVirtual?.(b) !== true) return null;
    const attach = visibleWorldRect(vp, size, ATTACH_MARGIN);
    const view = { x: attach.x - attach.w / 8, y: attach.y - attach.h / 8, w: attach.w * 1.25, h: attach.h * 1.25 };
    const pr = paintRects();
    const anchorOf = edgeAnchorLookup(b);
    const out = new Set();
    for (const e of b.edges.values()) {
      if (e.fromBlock || e.toBlock) { out.add(e.uid); continue; }
      const a = pr.get(anchorOf(e.from, e.homeFrom));
      const c = pr.get(anchorOf(e.to, e.homeTo));
      // An end with no rect never counts as far (edgeNear): keep it named.
      if (!a || !c) { if (edgesR.edgeShown(e.uid) || a || c) out.add(e.uid); continue; }
      const x0 = Math.min(a.x, c.x);
      const y0 = Math.min(a.y, c.y);
      const x1 = Math.max(a.x + a.w, c.x + c.w);
      const y1 = Math.max(a.y + a.h, c.y + c.h);
      if (x0 < view.x + view.w && x1 > view.x && y0 < view.y + view.h && y1 > view.y) out.add(e.uid);
    }
    return out;
  };
  const markEdgeZoom = () => {
    if (vp.zoom === edgesZoomAt) return;
    const full = edgeZoomKey(vp.zoom) !== edgeZoomKey(edgesZoomAt);
    const zoomedOut = vp.zoom < (Number.isFinite(edgesZoomAt) ? edgesZoomAt : Number(edgesR.placedZoom?.()) || 0);
    edgesZoomAt = vp.zoom;
    // Zoom-out only: a zoom-in's old path (every edge dirty, EDGE_SLICE a frame, the far ones parked by the cull)
    // kept the settle task smaller than resizing the near heads in it (bench, 3x CPU: max 431-467 vs 511-575 ms).
    const heads = full && zoomHeadsOn() && zoomedOut && !dirty.all && !dirty.structural ? edgesR.resizeHeads?.(vp.zoom, size.width ? visibleWorldRect(vp, size, ATTACH_MARGIN) : null) : null;
    if (heads) {
      for (const uid of heads) dirty.edges.add(uid);
      for (const e of board()?.edges.values() || []) if (e.fromBlock || e.toBlock) dirty.edges.add(e.uid);
    } else if (full) {
      const near = !zoomedOut ? zoomInEdges() : null;
      if (near) { edgeZoomStats.narrowed += 1; edgeZoomStats.named = near.size; }
      dirty.edges = near || new Set(board()?.edges.keys() || []);
      dirty.links = true;
    } else {
      // Block-end pills are sized in screen pixels.
      for (const e of board()?.edges.values() || []) if (e.fromBlock || e.toBlock) dirty.edges.add(e.uid);
    }
  };
  // One part, then yield. The shared slice is 30 ms; this job stops at 8 so a click never grows a long task.
  // partMs jumps after a yield so the budget does not run a second part in the same idle callback.
  const SETTLE_PART_MS = 8;
  const queueSettleParts = (parts) => {
    cancelSettleParts();
    const gen = settleGen;
    const list = parts.filter((fn) => typeof fn === "function");
    if (!list.length || disposed) return;
    settleLive = true;
    settleYield = false;
    const pump = (deadline) => {
      if (gen !== settleGen || disposed) { settleLive = false; return true; }
      settleYield = false;
      const start = perfNow();
      const roomOf = () => {
        try { return typeof deadline?.timeRemaining === "function" ? deadline.timeRemaining() : SETTLE_PART_MS; }
        catch { return SETTLE_PART_MS; }
      };
      while (list.length) {
        if (gen !== settleGen || disposed) { settleLive = false; return true; }
        if (perfNow() - start >= SETTLE_PART_MS || roomOf() < 1) {
          settleYield = true;
          return false;
        }
        const fn = list.shift();
        try { fn(); } catch { /* one part must not drop the rest */ }
      }
      settleLive = false;
      settleJob = null;
      return true;
    };
    // A settle that fits in 8 ms finishes in this turn (a small board, and the tests). The rest waits on the budget.
    if (pump(null) === true) return;
    const stop = timers.bgRun((deadline) => pump(deadline), {
      partMs: () => (settleYield ? 1e9 : 0),
      urgent: true,
      direct: true,
      label: "settle-part",
    });
    settleJob = typeof stop === "function" ? stop : null;
  };
  // SW6: viewport-critical settle parts (LOD flip, slice attach, content schedule) must run on animation frames, NEVER
  // behind bgBudget's 300-500 ms camera/input quiet or sweepMove's hover hold (moving the mouse after a pan starved
  // scheduleContent indefinitely, leaving every visible card bare). True background enrichments still follow on bgRun.
  const queueFrameParts = (frameParts, bgParts = []) => {
    cancelSettleParts();
    const gen = settleGen;
    const list = frameParts.filter((fn) => typeof fn === "function");
    const tail = bgParts.filter((fn) => typeof fn === "function");
    if (!list.length) {
      if (tail.length) queueSettleParts(tail);
      return;
    }
    if (disposed) return;
    settleLive = true;
    settleFramesLive = true;
    const step = () => {
      settleFrame = null;
      if (gen !== settleGen || disposed) { settleLive = false; return; }
      const start = perfNow();
      // W7 Z1-4 (hzBudget): a frame part's budget follows the display's frame.
      const partMs = frameSliceMs(SETTLE_PART_MS);
      let ran = 0;
      while (list.length) {
        if (gen !== settleGen || disposed) { settleLive = false; return; }
        if (ran > 0 && perfNow() - start >= partMs) {
          settleFrame = timers.frame(step, "settle-frame");
          return;
        }
        const fn = list.shift();
        ran += 1;
        try { fn(); } catch { /* one part must not drop the rest */ }
      }
      if (gen === settleGen) settleFramesLive = false;
      if (tail.length && gen === settleGen && !disposed) {
        queueSettleParts(tail);
        return;
      }
      settleLive = false;
    };
    step();
  };
  // stepSettle off: the whole settle stays in this timer, as in 3.40.0.
  const finishSettleSync = () => {
    hitShield.drop();
    endUnderlay();
    paintGrid();
    chrome.toolbar.setZoom(vp.zoom);
    if (wheelLayer) {
      wheelLayer = false;
      zoomWheel = false;
      world.style.willChange = worldLayerStyle();
    }
    syncShellHold();
    const fromCanvas = tier === "overview" && underlayKind === "overview" && underlay.isShown();
    applyLod();
    beginSlice(fromCanvas && tier !== "overview" && adaptiveOn() ? RESUME_SLICE_SHELLS : 0);
    scheduleContent();
    settleAttach();
    vpStore.set(vpId, vp);
    markEdgeZoom();
    dirty.minimap = true;
    // L5-B: after a wheel pan or rail zoom settles, restore a hidden selection toolbar placed for the new camera.
    if (selectionOwnsBar() && !gesturing && !itemsR.isEditing() && !enteringEdit && !panelDrag()) {
      if (!chrome.ctx.isOpen()) dirty.selection = true;
      else dirty.viewport = true;
    }
    schedule();
    updateBackToContent();
    syncRowPortAtPointer(true);
    refreshBadges();
    refreshThumbnails();
    pdfFlip?.settle?.();
    clippingsObj?.sharpen();
    if (clipMarksDue && !clipMarksTimer) pushClipMarks();
    scheduleSharpCovers();
    considerCoverWarm();
    releaseZoomLayerSoon();
    quiet?.sweepSoon();
    if (typeof onSettled === "function") { try { onSettled(); } catch { /* the owner's hook */ } }
  };
  // stepSettle on: the camera, the grid and the wheel layer end here. Level of detail, attach and content run in <=8ms
  // animation-frame parts (never blocked by bgBudget/hover); badges, thumbnails and covers follow on bgRun.
  const finishSettleStep = () => {
    hitShield.drop();
    endUnderlay();
    paintGrid();
    chrome.toolbar.setZoom(vp.zoom);
    if (wheelLayer) {
      wheelLayer = false;
      zoomWheel = false;
      world.style.willChange = worldLayerStyle();
    }
    syncShellHold();
    markEdgeZoom();
    vpStore.set(vpId, vp);
    dirty.minimap = true;
    // L5-B: after a wheel pan or rail zoom settles, restore a hidden selection toolbar placed for the new camera.
    if (selectionOwnsBar() && !gesturing && !itemsR.isEditing() && !enteringEdit && !panelDrag()) {
      if (!chrome.ctx.isOpen()) dirty.selection = true;
      else dirty.viewport = true;
    }
    updateBackToContent();
    const fromCanvas = tier === "overview" && underlayKind === "overview" && underlay.isShown();
    const prevTier = tier;
    queueFrameParts([
      () => {
        applyLod();
        if (tier === prevTier && tier !== "overview" && (itemsR.queuedCount?.() || 0) > 0 && size.width) {
          itemsR.promoteQueue?.(visibleWorldRect(vp, size, 0), { nearest: true });
        }
      },
      () => beginSlice(fromCanvas && tier !== "overview" && adaptiveOn() ? RESUME_SLICE_SHELLS : 0),
      () => scheduleContent(),
      () => settleAttach(),
      () => syncRowPortAtPointer(true),
    ], [
      () => refreshBadges(),
      () => refreshThumbnails(),
      () => { try { pdfFlip?.settle?.(); } catch { /* pdf */ } },
      () => scheduleSharpCovers(),
      () => considerCoverWarm(),
      () => releaseZoomLayerSoon(),
      () => quiet?.sweepSoon(),
      () => { if (typeof onSettled === "function") { try { onSettled(); } catch { /* the owner's hook */ } } },
    ]);
    // The edge slice is queued inside the parts above. This render has to follow it, or it parks every far edge.
    schedule();
  };
  const settle = () => {
    settleWaitAt = 0;
    armSettle();
  };
  const armSettle = () => {
    settleTimer?.();
    settleTimer = timers.later(() => {
      settleTimer = null;
      if (inputPending()) {
        if (!settleWaitAt) settleWaitAt = perfNow();
        if (perfNow() - settleWaitAt < SETTLE_WAIT_MS) { armSettle(); return; }
      }
      settleWaitAt = 0;
      // A Ctrl/pinch wheel zoom is a gesture too (interactions.js ends it 160 ms after the last tick, this timer is
      // 120 ms): returning here left the burst open for good (wheelLayer stuck on: the board stayed in burst mode, the
      // overview canvas never redrew, the zoom's edge re-place and the snapshot capture never ran). Wait for it.
      if (gesturing) {
        if (wheelLayer) { armSettle(); return; }
        if (stepOn()) settleOwed = true;
        return;
      }
      settleOwed = false;
      if (stepOn()) finishSettleStep();
      else finishSettleSync();
    }, RESUME_MS, "settle");
  };
  const refreshThumbnails = () => {
    if (disposed || gesturing || !board()) return;
    const view = visibleWorldRect(vp, size, 0);
    const r = rects();
    const candidates = [];
    for (const card of board().items.values()) {
      if (card.type !== "card" || card.kind !== "block") continue;
      const rect = r.get(card.uid);
      if (!rect || !rectsIntersect(rect, view)) continue;
      let refString = "";
      try { refString = host?.blockString?.(card.target?.uid) || ""; } catch { refString = ""; }
      if (classifyString(refString).kind !== "board") continue;
      candidates.push(card.uid);
    }
    const batch = thumbnailBudget(candidates);
    if (batch.length) itemsR.expireContent?.(batch);
  };
  const paintTimer = () => {
    if (!timerHud || !timerState) return;
    const secs = Math.ceil(timerState.remainingMs / 1000);
    const m = Math.floor(secs / 60);
    timerHud.textContent = `${m}:${String(secs % 60).padStart(2, "0")}`;
  };
  const stopTimer = () => {
    timerTick?.();
    timerTick = null;
    timerHud?.remove();
    timerHud = null;
    timerState = null;
  };
  const armTimer = () => {
    timerTick?.();
    timerTick = timers.later(() => {
      timerTick = null;
      if (!timerState?.running || disposed) return;
      timerState = timerStep(timerState, Date.now());
      paintTimer();
      if (timerState.running) armTimer();
      else toast("Focus timer done");
    }, 1000);
  };

  // ------------------------------------------------------------ selection + context bar
  const selectedItems = () => selection.items.map((u) => board()?.items.get(u)).filter(Boolean);
  const toScreenRect = (r) => {
    const p = worldToScreen(vp, { x: r.x, y: r.y });
    return { x: p.x, y: p.y, w: r.w * vp.zoom, h: r.h * vp.zoom };
  };
  const pathScreenRect = (geo, extra) => {
    const pts = [geo.start, geo.end, geo.mid].filter(Boolean).map((p) => worldToScreen(vp, p));
    for (const r of extra) pts.push({ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y + r.h });
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  };
  // Cards (screen rects) around an arrow's bar spot, so the bar can step off them and their ports.
  const CARDS_NEAR_PX = 160;
  const cardsNear = (rect, skip = null) => {
    const b = board();
    if (!b || !rect) return [];
    const r = paintRects();
    const out = [];
    for (const it of b.items.values()) {
      if (it.type === "section") continue;
      if (skip?.has(it.uid)) continue;
      const wr = r.get(it.uid);
      if (!wr) continue;
      const sr = toScreenRect(wr);
      if (sr.x > rect.x + rect.w + CARDS_NEAR_PX || sr.x + sr.w < rect.x - CARDS_NEAR_PX) continue;
      if (sr.y > rect.y + rect.h + CARDS_NEAR_PX || sr.y + sr.h < rect.y - CARDS_NEAR_PX) continue;
      out.push(sr);
      if (out.length >= 60) break;
    }
    return out;
  };
  const ctxAnchor = () => {
    const b = board();
    if (!b) return null;
    if (selection.edge) {
      const edge = b.edges.get(selection.edge);
      const geo = edgesR.geometryOf(selection.edge);
      if (!edge || !geo) return null;
      // The bar anchors on the midpoint. End cards and the label are obstacles it must miss.
      const mid = geo.mid || { x: (geo.start.x + geo.end.x) / 2, y: (geo.start.y + geo.end.y) / 2 };
      const p = worldToScreen(vp, mid);
      const rect = { x: p.x, y: p.y, w: 1, h: 1 };
      const endOf = (uid) => {
        const wr = paintRects().get(uid);
        return wr ? toScreenRect(wr) : null;
      };
      const ends = [endOf(edge.from), endOf(edge.to)].filter(Boolean);
      const near = cardsNear(rect, new Set([edge.from, edge.to].filter(Boolean)));
      let label = null;
      if (edge.label) {
        const lr = edgesR.labelRect(selection.edge);
        if (lr?.width && lr?.height) label = { x: lr.left - rootRect.left, y: lr.top - rootRect.top, w: lr.width, h: lr.height };
      }
      return { kind: "edge", rect, cards: [...ends, ...near], label };
    }
    if (selection.link) {
      const geo = edgesR.linkGeometryOf(selection.link);
      if (!geo) return null;
      return { kind: "edge", rect: pathScreenRect(geo, []) };
    }
    const r = paintRects();
    const bounds = boundsOf(selection.items.map((u) => r.get(u)).filter(Boolean));
    if (!bounds) return null;
    const rect = toScreenRect(bounds);
    return { kind: "items", rect, cards: cardsNear(rect, new Set(selection.items)) };
  };
  // WS10: on a big board a cache miss here was a synchronous host.cardStats inside renderFrame -> showCtx (243 ms when
  // a new card was selected on the stress board). It now reads in the background and shows the bar again when the
  // card is still the one selected and has refs. Small boards and bgBudget off keep the synchronous read.
  const refPending = new Set();
  const refCountSoon = (item, key) => {
    if (refPending.has(key)) return;
    refPending.add(key);
    const target = badgeTargetOf(item);
    const uid = item.uid;
    timers.bgIdle(() => {
      refPending.delete(key);
      if (disposed) return;
      let hit = badgeCache.get(key);
      if (!hit) {
        let res;
        try { res = host.cardStats([target], { boardUid }); } catch { return; }
        const stats = (res instanceof Map ? res.get(key) : res?.[key]) || { refs: 0, boards: 0, open: 0, done: 0 };
        hit = { at: Date.now(), stats };
        badgeCache.set(key, hit);
      }
      if (!(Number(hit.stats?.refs) > 0)) return;
      if (selection.edge || selection.link || selection.items.length !== 1 || selection.items[0] !== uid) return;
      try { showCtx(); } catch { /* chrome */ }
    }, "ctx-refs");
  };
  const refCountOf = (item) => {
    if (!item || item.type !== "card") return 0;
    const key = badgeKeyOf(item);
    const hit = badgeCache.get(key);
    if (hit) return Number(hit.stats?.refs) || 0;
    if (typeof host?.cardStats !== "function") return 0;
    if ((board()?.items?.size || 0) > 400 && notedSpeedFlags().bgBudget !== false) {
      refCountSoon(item, key);
      return 0;
    }
    let res;
    try { res = host.cardStats([badgeTargetOf(item)], { boardUid }); } catch { return 0; }
    const stats = (res instanceof Map ? res.get(key) : res?.[key]) || { refs: 0, boards: 0, open: 0, done: 0 };
    badgeCache.set(key, { at: Date.now(), stats });
    return Number(stats.refs) || 0;
  };
  // The faint ref arrows touching a card: the links the board draws and no connection covers.
  const faintLinksOf = (uid) => (session.links || []).filter((l) => l.from === uid || l.to === uid);
  const cardModel = (item) => (item?.type === "card" ? { ...item, refs: refCountOf(item), refLinks: faintLinksOf(item.uid).length } : item);
  const sectionModel = (item) => {
    const b = board();
    const uids = b ? [item.uid, ...descendantsOf(b, item.uid)] : [item.uid];
    return {
      ...item,
      hasNote: Boolean(b && sectionNoteUid(b, item.uid)),
      locked: Boolean(b) && uids.every((u) => b.items.get(u)?.pinned),
    };
  };
  // Block ref cards among the items; a section stands for its direct members.
  const refCardCount = (uids) => {
    const b = board();
    const seen = new Set();
    const add = (id) => {
      const it = b?.items.get(id);
      if (!it) return;
      if (it.type === "section") { for (const m of it.members) { const mi = b.items.get(m); if (mi?.type !== "section") add(m); } return; }
      if (it.type === "card" && it.kind === "block" && it.target?.kind === "block") seen.add(id);
    };
    for (const id of uids) add(id);
    return seen.size;
  };
  const applySourceOrder = (uids) => {
    const plan = session.sourceOrderPlan?.(uids);
    if (!plan) return;
    if (plan.reason) { toast(plan.reason); return; }
    const skipped = plan.skippedCards > 0 ? ` ${plan.skippedCards} ${plan.skippedCards === 1 ? "card" : "cards"} from other parents ${plan.skippedCards === 1 ? "is" : "are"} left alone.` : "";
    const label = plan.parentLabel.length > 60 ? `${plan.parentLabel.slice(0, 57)}...` : plan.parentLabel;
    const message = `Reorder ${plan.count} blocks under \u201c${label}\u201d to match the board? Cards stay where they are.${skipped}`;
    let ok = false;
    try { ok = typeof win?.confirm === "function" && win.confirm(message) === true; } catch { ok = false; }
    if (!ok) return;
    Promise.resolve(session.applySourceOrder?.(uids)).then((res) => {
      if (disposed || !res) return;
      if (res.reason || !res.moved) { toast(res.reason || "Nothing to reorder"); return; }
      toast(`Moved ${res.moved} ${res.moved === 1 ? "block" : "blocks"} to match the board`, true);
    }).catch(() => {});
  };
  const showCtx = () => {
    const b = board();
    if (!b) return chrome.ctx.hide();
    if (selection.edge) {
      const edge = b.edges.get(selection.edge);
      if (!edge) return chrome.ctx.hide();
      const endpoints = buildEdgeEndpoints({
        edge,
        board: b,
        readBlock: (uid) => { try { return host?.blockString?.(uid) ?? null; } catch { return null; } },
      });
      return chrome.ctx.show("edge", { ...edge, endpoints }, ctxAnchor);
    }
    if (selection.link) {
      const link = (session.links || []).find((l) => l.key === selection.link);
      return link ? chrome.ctx.show("link", link, ctxAnchor) : chrome.ctx.hide();
    }
    const items = selectedItems();
    if (!items.length) return chrome.ctx.hide();
    if (items.length > 1) {
      const model = {
        count: items.length,
        allPinned: items.every((i) => i.pinned),
        anyCollapsed: items.some((i) => i.type === "card" && i.collapsed),
        canFitHeight: items.some((i) => i.type === "card" && !i.collapsed && isLoneImageString(i.string, readBlock)),
      };
      return chrome.ctx.show("cards", model, ctxAnchor);
    }
    const it = items[0];
    const kind = it.type === "section" ? "section" : it.type === "text" ? "text" : it.kind === "board" ? "board" : "card";
    const model = it.type === "section" ? sectionModel(it) : cardModel(it);
    return chrome.ctx.show(kind, model, ctxAnchor);
  };

  // ------------------------------------------------------------ session mutations used by chrome
  const targetUids = () => (selection.edge ? [selection.edge] : selection.items);
  const singleItem = () => (selection.items.length === 1 ? board()?.items.get(selection.items[0]) : null);
  const selectionOwnsBar = () => Boolean(selection.edge || selection.link || selection.items.length);
  const barCard = () => {
    const sel = singleItem();
    if (sel?.type === "card") return sel;
    if (!selectionOwnsBar() && hoverUid) {
      const it = board()?.items.get(hoverUid);
      if (it?.type === "card") return it;
    }
    return null;
  };
  const mentionsUid = (item) => {
    if (!item) return null;
    if (item.target?.kind === "page") return host?.pageUid?.(item.target.title) || null;
    if (item.target?.kind === "block") return item.target.uid || null;
    return item.uid;
  };
  const openBoardOutline = () => {
    const uid = board()?.uid;
    if (uid) host?.openInSidebar?.(uid, "outline");
  };
  const openItemInSidebar = (item) => {
    if (!item) return;
    if (item.target.kind === "page") {
      const uid = host?.pageUid?.(item.target.title);
      if (uid) { bumpOpen(uid); host?.openInSidebar?.(uid, "outline"); }
    } else {
      const uid = item.target.uid || item.uid;
      bumpOpen(uid);
      host?.openInSidebar?.(uid, "block");
    }
  };
  const DESK_MESSAGES = {
    added: "Added to Desk",
    already: "Already on your Desk",
    "is-desk": "That is your Desk page",
    "no-desk": "No Desk yet: add one block from Roam's block menu (Add to Desk) first",
  };
  const addItemToDesk = async (item) => {
    const target = deskTargetOf(item);
    if (!target || typeof host?.addToDesk !== "function") return;
    let message;
    try { message = DESK_MESSAGES[(await host.addToDesk(target))?.status] || "Could not add to Desk"; } catch { message = "Could not add to Desk"; }
    if (!disposed) toast(message);
  };
  const resolveCreateBitmap = () => {
    if (typeof createBitmap === "function") return createBitmap;
    if (typeof win?.createImageBitmap === "function") return win.createImageBitmap.bind(win);
    if (typeof globalThis.createImageBitmap === "function") return globalThis.createImageBitmap;
    return null;
  };
  const stackAt = (entries, x, y, h, w = Number(setting("default-card-width", DEFAULT_SIZES.card.w)) || DEFAULT_SIZES.card.w) =>
    stackCards(entries, { x, y, defaultW: w, defaultH: h, readBlock });
  // R7 L1-d: grid (a stack from the library lands as a tidy grid, not a column) and select (the new cards end up
  // selected); then is handed the new uids.
  const addStringsBeside = (entries, { grid = false, select = false, then = null } = {}) => {
    const b = board();
    if (!b || !entries?.length) return;
    const r = rects();
    const sel = singleItem();
    const w = Number(setting("default-card-width", DEFAULT_SIZES.card.w)) || DEFAULT_SIZES.card.w;
    const h = Number(setting("default-card-height", DEFAULT_SIZES.card.h)) || DEFAULT_SIZES.card.h;
    const stacked = stackAt(entries, 0, 0, h, w);
    const planned = grid && stacked.length > 1 ? gridLayout(stacked, { defaultW: w, defaultH: h }) : stacked;
    if (!planned.length) return;
    const firstW = planned[0].w ?? w;
    const firstH = planned[0].h ?? h;
    let x; let y;
    if (sel && r.get(sel.uid)) { const sr = r.get(sel.uid); x = sr.x + sr.w + 40; y = sr.y; }
    else { const c = screenToWorld(vp, { x: size.width / 2, y: size.height / 2 }); x = c.x - firstW / 2; y = c.y - firstH / 2; }
    const avoid = [];
    for (const it of b.items.values()) {
      if (it.type === "section") continue;
      const ir = r.get(it.uid);
      if (ir) avoid.push(ir);
    }
    // R10: a bound lane is not a free spot: a card from the library lands outside it, unless the selection is in it.
    avoid.push(...laneAvoidRects(b, r, sel?.uid ?? null));
    const minX = Math.min(...planned.map((c) => c.x));
    const minY = Math.min(...planned.map((c) => c.y));
    const maxR = Math.max(...planned.map((c) => c.x + (c.w ?? w)));
    const maxB = Math.max(...planned.map((c) => c.y + (c.h ?? h)));
    x += clearRight({ x: x + minX, y: y + minY, w: maxR - minX, h: maxB - minY }, avoid);
    const placedRect = { x: x + minX, y: y + minY, w: maxR - minX, h: maxB - minY };
    void Promise.resolve(session.addRefCards?.(planned.map((card) => ({ ...card, x: card.x + x, y: card.y + y })))).then((ids) => {
      easeIn(ids);
      if (select && !disposed && Array.isArray(ids) && ids.length) ctl.select(ids);
      try { then?.(Array.isArray(ids) ? ids : [], planned); } catch { /* caller */ }
    }, () => {});
    if (!size.width || !size.height) measure();
    const box = viewSize();
    const insets = fitInsets(placedRect);
    const left = Math.max(0, Math.min(box.width - 1, insets.left || 0));
    const top = Math.max(0, Math.min(box.height - 1, insets.top || 0));
    const right = Math.max(0, Math.min(box.width - 1 - left, insets.right || 0));
    const visBox = { width: Math.max(1, box.width - left - right), height: Math.max(1, box.height - top) };
    const visVp = { x: vp.x - left, y: vp.y - top, zoom: vp.zoom };
    const pad = 24;
    const availW = Math.max(1, (visBox.width - 2 * pad) / vp.zoom);
    const availH = Math.max(1, (visBox.height - 2 * pad) / vp.zoom);
    const targetRect = placedRect.w <= availW && placedRect.h <= availH
      ? placedRect
      : { x: placedRect.x, y: placedRect.y, w: Math.min(placedRect.w, availW), h: Math.min(placedRect.h, availH) };
    const next = panToShow(visVp, visBox, targetRect, { pad });
    if (next.moved) moveViewport({ x: next.x + left, y: next.y + top, zoom: vp.zoom });
  };
  // R7 L1-c: a card added from the library eases in (160 ms) so the eye finds it. Reduced motion: no ease.
  const ARRIVE_MS = 160;
  const easeIn = (ids) => {
    if (disposed || !Array.isArray(ids) || !ids.length || currentMotion() !== "full") return;
    timers.later(() => {
      for (const id of ids) {
        const shell = itemsR.shellOf(id);
        if (!shell) continue;
        shell.classList.add("pxd-item--arrive");
        timers.later(() => { if (!disposed) shell.classList.remove("pxd-item--arrive"); }, ARRIVE_MS + 40);
      }
    }, 0);
  };
  // R7 L1-h: every library question about this board (is it here, which card, the refs a card's lines check) reads one
  // lookup, kept until the board, its item count or the session's edit epoch changes.
  const onBoardLookup = createBoardLookup(board, { epoch: () => session.editEpoch ?? 0 });
  const itemUidForString = (string) => onBoardLookup.uidOf(string);
  // A library click on an item already here goes to its card: pan it into view, select it, pulse it.
  const goToCard = (string) => {
    const uid = itemUidForString(string);
    if (!uid) return false;
    const rr = rects().get(uid);
    if (rr) {
      const next = panToShow(vp, viewSize(), rr, { pad: 48 });
      if (next.moved) moveViewport({ x: next.x, y: next.y, zoom: vp.zoom });
    }
    ctl.select([uid]);
    pulseItem(uid);
    return true;
  };
  // R7 L1-d: picked cells (Enter) or Add all: one write that skips what is already here, a tidy grid beside the
  // selection, the new cards selected, and a toast that counts both.
  const addLibraryStack = (entries) => {
    const fresh = [];
    let skipped = 0;
    for (const entry of entries || []) {
      if (itemUidForString(entry?.string)) skipped += 1;
      else fresh.push(entry);
    }
    if (!fresh.length) { if (skipped) toast(addedToast(0, skipped)); return Promise.resolve([]); }
    // R7 L1-h: the strings whose cards were written (the session writes at most LIB_STACK_MAX), for the panel's marks.
    return new Promise((resolve) => {
      if (!board()) { resolve([]); return; }
      addStringsBeside(fresh, { grid: true, select: true, then: (ids, planned) => {
        if (!disposed) toast(addedToast(ids.length || fresh.length, skipped));
        resolve((planned || fresh).slice(0, ids.length).map((e) => e.string));
      } });
    });
  };
  const openStringInSidebar = (string) => {
    const s = String(string || "");
    const page = /^\[\[(.+)\]\]$/.exec(s);
    if (page) {
      const uid = host?.pageUid?.(page[1]);
      if (uid) host?.openInSidebar?.(uid, "outline");
      return;
    }
    const ref = /^\(\(([^()]+)\)\)$/.exec(s);
    if (ref) host?.openInSidebar?.(ref[1], "block");
  };
  const boardRefs = () => onBoardLookup.refs();
  const isOnBoard = onBoardLookup.has;
  // Daily-note inbox: blocks on daily pages that cite this board's title. The first read waits for idle.
  inboxCtl = createInbox({
    doc,
    root,
    host,
    timers,
    titles: () => [typeof host?.pageTitleOf === "function" ? host.pageTitleOf(boardUid) : "", board()?.title || ""],
    onBoard: () => {
      const uids = new Set();
      for (const item of board()?.items.values() || []) {
        uids.add(item.uid);
        if (item.target?.uid) uids.add(item.target.uid);
      }
      return uids;
    },
    skip: () => new Set([boardUid]),
    place: (strings) => addStringsBeside(strings),
    // PXD-18: while the board follows its Inbox, the arrivals come through the tray and this pill stays away.
    hidden: () => followCtl?.menuState?.()?.kind === "inbox",
    follow: () => { void startFollow("inbox", boardUid); },
  });
  // PXD-9: the followed source's place tray. It reads at idle and never writes on its own.
  followCtl = createFollowTray({
    doc,
    root,
    host,
    session,
    timers,
    board,
    since: prevVisit,
    storage,
    graph,
    onLeft: (set) => itemsR.setFollowLeft?.(set),
    onParents: (map) => session.setFollowParents?.(map),
    onMoved: (map) => itemsR.setFollowMoved?.(map),
    onShowCard: (uid) => {
      const r = rects().get(uid);
      if (!r) return;
      ctl.select([uid]);
      centerOn({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
      pulseItem(uid);
    },
    onPlaced: (uids) => ctl.select(uids),
    // Leaving the Inbox source: the pill reads again (it skipped its reads meanwhile).
    onSource: (kind, was) => { if (was === "inbox" && kind !== "inbox") void inboxCtl?.refresh?.(); else inboxCtl?.sync?.(); },
    toast: (message) => toast(message),
  });

  // R11 W1-C: Sort into piles (Visual Thinking gaps 1 and 2). The picker and the ghost preview write nothing; Accept
  // makes the sections, new cards and moves inside one host group (one undo step, at most 45 writes).
  let pilesCtl = null;
  let pilesPicker = null;
  const closePiles = () => {
    pilesPicker?.close();
    pilesPicker = null;
    pilesCtl?.cancel();
    pilesCtl = null;
  };
  const pilesPage = () => {
    const b = board();
    const one = selection.items.length === 1 ? b?.items.get(selection.items[0]) : null;
    if (one?.target?.kind === "page" && one.target.title) return one.target.title;
    try { return typeof host?.pageTitleOf === "function" ? host.pageTitleOf(boardUid) || "" : ""; } catch { return ""; }
  };
  const pullDays = (pattern, uids) => (typeof host?.pullMany === "function" ? host.pullMany(pattern, uids) : []);
  const stringsOf = (uids) => {
    if (!uids.length || typeof host?.blockStrings !== "function") return null;
    try { return host.blockStrings(uids) || null; } catch { return null; }
  };
  const pilesFragments = (source, request = null) => {
    const b = board();
    if (!b) return { cands: [], exclude: [] };
    if (source === "selection") return { cands: candidatesFromSelection(b, selection.items, { resolve: readBlock }), exclude: [] };
    if (source === "follow") {
      const rows = followCtl?.rows?.() || [];
      return { cands: candidatesFromRows(rows, { board: b, strings: stringsOf(rows.filter((r) => r?.kind !== "page").map((r) => r.uid)) }), exclude: [] };
    }
    if (source === "journal") return { cands: readDayFragments({ pullMany: pullDays, uids: journalDaysOnBoard(b), board: b }), exclude: [] };
    if (source === "linked") {
      const title = pilesPage();
      if (!title) return { cands: [], exclude: [] };
      let refs = [];
      try { refs = host?.linkedRefs?.({ uid: "", kind: "page", title, target: { kind: "page", title } }, { limit: PILE_FRAGMENT_CAP }) || []; } catch { refs = []; }
      return { cands: candidatesFromRows(refs, { board: b }), exclude: [title] };
    }
    if (source === "recent") return { cands: readDayFragments({ pullMany: pullDays, uids: recentDayUids(Date.now(), request?.days || RECENT_DAYS), board: b }), exclude: [] };
    if (source === "api") {
      const uids = request?.uids || [];
      const rows = [...(request?.rows || []), ...uids.map((uid) => ({ uid }))];
      return { cands: candidatesFromRows(rows, { board: b, strings: stringsOf(uids) }), exclude: [] };
    }
    return { cands: [], exclude: [] };
  };
  const acceptPiles = async (ghosts) => {
    const list = Array.isArray(ghosts) ? ghosts : [];
    if (!list.length || disposed) return [];
    if (isBoardLocked(board())) { toast(LOCKED_TOAST); return []; }
    const made = (await Promise.resolve(session.acceptPiles?.(list)).catch(() => [])) || [];
    if (disposed) return made;
    if (made.length) {
      ctl.select(made);
      toast(`Sorted into ${made.length} ${made.length === 1 ? "pile" : "piles"}`, true);
    }
    return made;
  };
  const startPiles = (source, request = null) => {
    if (disposed || !board()) return null;
    closePiles();
    const { cands, exclude } = pilesFragments(source, request);
    if (cands.length < 2) {
      toast(cands.length ? "Only one fragment to sort" : "Nothing to sort");
      return { previewed: false, piles: 0, fragments: cands.length, ungrouped: cands.length };
    }
    const grouping = groupByLinks(cands, { exclude });
    pilesCtl = openPilesOverlay({
      doc,
      world,
      mount: root,
      board: board(),
      rects: rects(),
      cands,
      grouping,
      keepUngrouped: source !== "selection",
      semantic: { enabled: () => semanticR().enabled(), search: (q) => semanticR().search(q) },
      sourceLabel: SOURCE_LABELS[source] || (source === "api" ? "Sent fragments" : ""),
      onAccept: (ghosts) => acceptPiles(ghosts),
      onClose: () => { pilesCtl = null; },
    });
    const plan = pilesCtl.plan();
    let bounds = null;
    for (const g of plan.ghosts) bounds = bounds ? boundsOf([bounds, g.rect]) : { ...g.rect };
    if (bounds) animateViewport(fitViewport(bounds, viewSize(), { padding: 48, maxZoom: 1, insets: fitInsets(bounds) }));
    return { previewed: true, piles: plan.ghosts.length, fragments: cands.length, ungrouped: grouping.ungrouped.length };
  };
  const pilesSources = () => {
    const b = board();
    const page = pilesPage();
    const follow = followCtl?.rows?.()?.length || 0;
    const days = b ? journalDaysOnBoard(b).length : 0;
    return [
      { id: "selection", count: selection.items.length, disabled: selection.items.length < 2, note: selection.items.length < 2 ? "Select 2 or more cards" : undefined },
      { id: "follow", count: follow, disabled: follow < 2, note: follow < 2 ? "Nothing waiting" : undefined },
      { id: "journal", count: days, disabled: days < 1, note: days < 1 ? "No journal days on this board" : undefined },
      { id: "linked", label: page ? `Linked references of ${page}` : SOURCE_LABELS.linked, disabled: !page },
      { id: "recent" },
    ];
  };
  const openPilesMenu = (source = null) => {
    if (disposed || !board()) return;
    if (source) { startPiles(source); return; }
    closePiles();
    pilesPicker = openPilesPicker({
      doc,
      mount: root,
      sources: pilesSources(),
      onPick: (id) => { pilesPicker = null; startPiles(id); },
      onClose: () => { pilesPicker = null; },
    });
  };
  // HEP-6: a card row dropped on a section row (or on the Top level strip) in the Contents tab. The move is the canvas
  // drag's commitMove, so membership, fit and undo are the same as a drag: the card lands inside the section, under its
  // lowest card (its center stays inside the frame), or right of the board's top-level content.
  const contentsMove = (uid, into) => {
    const b = board();
    const item = b?.items.get(uid);
    if (!item || item.type === "section") return false;
    if (isBoardLocked(b) || isItemLocked(item, b)) { toast(LOCKED_TOAST); return false; }
    if (item.pinned) return false;
    const all = rects();
    const r = all.get(uid);
    if (!r) return false;
    let x;
    let y;
    if (into) {
      const sec = b.items.get(into);
      const sr = all.get(into);
      if (!sec || sec.type !== "section" || !sr || sectionAllUids(b, uid).includes(into)) return false;
      if (item.parentUid === into) return false;
      x = sr.x + 24;
      y = sr.y + 56;
      for (const m of sec.members) {
        const mr = all.get(m);
        if (mr && m !== uid) y = Math.max(y, mr.y + mr.h + 16);
      }
      y = Math.min(y, sr.y + sr.h - r.h / 2 - 8);
    } else {
      if (item.parentUid === b.uid) return false;
      let right = -Infinity;
      let top = Infinity;
      for (const root of b.roots) {
        const rr = all.get(root);
        if (!rr || root === uid) continue;
        right = Math.max(right, rr.x + rr.w);
        top = Math.min(top, rr.y);
      }
      x = Number.isFinite(right) ? right + 80 : 0;
      y = Number.isFinite(top) ? top : 0;
    }
    void session.commitMove?.([uid], x - r.x, y - r.y);
    return true;
  };
  const offPilesTarget = inSidebar ? () => {} : registerPilesTarget(boardUid, (request) => {
    const source = request?.source && request.source !== "api" ? request.source : "api";
    return startPiles(source, request) || { previewed: false, piles: 0, fragments: 0, ungrouped: 0 };
  });

  // PXD-17: "Use as filter" on a query card. Reads only; the dim is the focus/lens class path.
  filterCtl = createQueryFilter({
    host,
    doc,
    liveNode: (cardUid) => root.querySelector?.(`[data-uid="${cardUid}"] .pxd-item__query .pxd-rs__live`) || null,
    onResults: (res) => {
      if (disposed) return;
      filterCard = res ? res.cardUid : null;
      filterResults = res ? res.uids : null;
      filterPartial = Boolean(res?.partial);
      itemsR.setFilterCard?.(filterCard);
      applyFocus();
    },
  });

  // ------------------------------------------------------------ nested boards
  // `crumbs` entries are shared with the feature's record, so a rename shows up in both.
  let crumbList = Array.isArray(crumbs) ? crumbs.slice() : [];
  let currentHostPage = hostPage || null;
  const crumbToneOf = (b) => {
    const tone = b?.background?.tone;
    return tone && tone !== "paper" ? tone : null;
  };
  let lastCrumbTone = null;
  let lastCrumbPlaceholder = null;
  const syncCrumbMeta = (b) => {
    lastCrumbTone = crumbToneOf(b);
    lastCrumbPlaceholder = b && isUntitledBoard(b.title)
      ? unnamedBoardPlaceholder({ board: b, hostPage: currentHostPage })
      : null;
  };
  syncCrumbMeta(board());
  // The board block a card opens: the card itself (nested board), or the target of a whiteboard-shortcut
  // card (a ((ref)) to a {{[[diagram]]}} block). `uid` is an item uid, or a referenced uid the card renderer passes.
  const boardTargetOf = (uid, opts) => {
    const item = board()?.items.get(uid);
    if (item?.kind === "board") return uid;
    if (opts?.direct && uid) return uid;
    const ref = item ? (item.kind === "block" ? item.target?.uid : null) : uid;
    if (!ref || typeof host?.blockString !== "function") return null;
    return classifyString(host.blockString(ref)).kind === "board" ? ref : null;
  };
  const openBoard = async (uid, opts) => {
    const target = boardTargetOf(uid, opts);
    if (!target) return;
    if (itemsR.isEditing()) await exitEdit();
    if (disposed) return;
    // R6: a card that points at another board is a shortcut; the crumbs show where that board really lives.
    const via = target !== uid && board()?.items.get(uid)?.kind === "block" ? { ...(opts || {}), via: "shortcut" } : opts;
    if (onOpenBoard) onOpenBoard(target, via);
    else host?.openBlock?.(target);
  };
  const openOwnPage = (item) => {
    const target = item ? boardTargetOf(item.uid) : null;
    if (!target) return;
    if (onOpenDiagram) onOpenDiagram(target);
    else host?.openBlock?.(target);
  };
  // N5: the crumb's rename writes through the session, then tells the feature so its trail and history keep the name.
  const renameCurrentBoard = (title) => {
    const clean = String(title ?? "").trim();
    if (!clean || disposed || typeof session?.renameCurrentBoard !== "function") return Promise.resolve(false);
    return Promise.resolve(session.renameCurrentBoard(clean)).then((ok) => {
      if (ok) { try { onRenamedBoard?.(session.uid, clean); } catch { /* the trail keeps the old name */ } }
      return ok === true;
    }, () => false);
  };
  const goCrumb = async (index) => {
    if (itemsR.isEditing()) await exitEdit();
    if (disposed) return;
    onCrumb?.(index);
  };
  const popBoard = () => {
    if (crumbList.length > 1 && onCrumb) { void goCrumb(crumbList.length - 2); return true; }
    return false;
  };

  // ------------------------------------------------------------ 1.2 helpers
  // PXD-21: a toast's Undo reverts the change it reports, not whatever Cmd+Z would undo next. The mark is taken when
  // the toast shows; a change that was undone already or has a later change above it is left alone and says so.
  const UNDO_GONE = "Can't undo that: it was undone already or a later change came after it.";
  const changeUndo = (after) => {
    const s = session;
    if (typeof s?.undoMark !== "function" || typeof s?.undoChange !== "function") return { label: "Undo", run: () => { cancelAllInkSnapshots(); ctl.flush?.(); s?.undo?.(); } };
    const mark = s.undoMark(after);
    return {
      label: "Undo",
      run: () => {
        cancelAllInkSnapshots();
        ctl.flush?.();
        Promise.resolve(s.undoChange(mark)).then((ok) => { if (ok === false && !disposed) chrome.toast.show({ message: UNDO_GONE }); }, () => {});
      },
    };
  };
  const toast = (message, undo = false) => chrome.toast.show({ message, action: undo ? changeUndo() : undefined });
  const toggleRefArrows = () => {
    const refs = session.cardRefs;
    if (!refs) return false;
    if (refs.big) { toast("Board is too big for ref arrows (over 400 items)"); return false; }
    Promise.resolve(session.setCardRefs?.(!refs.on)).then((ok) => { if (ok === false && !disposed) toast("This board can't store that setting"); }).catch(() => {});
    return true;
  };
  const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  let linksMenuAnchor = null;
  const closeLinksMenu = () => {
    const menu = linksMenu;
    const anchor = linksMenuAnchor;
    linksMenu = null;
    linksMenuAnchor = null;
    anchor?.setAttribute?.("aria-expanded", "false");
    if (!menu) return;
    try { menu.remove(); } catch { /* a body menu must still leave */ }
    if (menu.parentElement) {
      try { menu.parentElement.removeChild(menu); } catch { /* already gone */ }
    }
  };
  const refreshSuggest = () => {
    suggestSelKey = selection.items.join("|");
    const b = board();
    if (!b || suggestMode === "off") { edgesR.setSuggest?.([]); return; }
    const cards = [];
    for (const item of b.items.values()) {
      if (item.type === "section") continue;
      const text = `${item.string || ""} ${item.title || ""}`;
      const refs = [];
      const re = /\[\[([^\]\n]+)\]\]/g;
      let match;
      while ((match = re.exec(text))) refs.push(match[1]);
      cards.push({
        uid: item.uid,
        text,
        refs,
        attrs: [],
        pageTitle: item.kind === "page" ? (item.target?.title || item.title || "") : "",
      });
    }
    const existing = new Set([...b.edges.values()].map((edge) => pairKey(edge.from, edge.to)));
    const picked = selection.items.length > 1 ? new Set(selection.items) : null;
    const result = suggestPairs(cards, { mode: suggestMode, existing, dismissed: suggestDismissed, only: picked });
    if (result.tooMany) {
      edgesR.setSuggest?.([]);
      if (!suggestWarned) { suggestWarned = true; toast("Too many cards to suggest"); }
      return;
    }
    suggestWarned = false;
    const placed = paintRects();
    const lines = [];
    for (const pair of result.pairs) {
      const a = placed.get(pair.a);
      const c = placed.get(pair.b);
      if (!a || !c) continue;
      const pa = center(a);
      const pb = center(c);
      lines.push({ x1: pa.x, y1: pa.y, x2: pb.x, y2: pb.y, reason: pair.reason, a: pair.a, b: pair.b, key: pair.key });
    }
    edgesR.setSuggest?.(lines);
  };
  const openSuggestAction = (line) => {
    closeLinksMenu();
    const menu = doc.createElement("div");
    menu.className = root.classList.contains("pxd-root--dark") ? "pxd-linksmenu pxd-root pxd-root--dark" : "pxd-linksmenu pxd-root";
    markFloat(menu);
    menu.style.position = "fixed";
    const box = line?.getBoundingClientRect?.() || { left: 8, bottom: 40 };
    menu.style.left = `${box.left || 8}px`;
    menu.style.top = `${(box.bottom || 40) + 4}px`;
    menu.style.height = "auto";
    const add = (label, run) => {
      const button = doc.createElement("button");
      button.type = "button";
      button.className = "pxd-linksmenu__row";
      button.textContent = label;
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        run();
        closeLinksMenu();
      });
      menu.append(button);
    };
    const reason = line.getAttribute("data-reason") || "";
    const a = line.getAttribute("data-a");
    const b = line.getAttribute("data-b");
    const key = line.getAttribute("data-key");
    add("Connect", () => {
      const name = /\[\[(.+?)\]\]/.exec(reason)?.[1] || "";
      if (a && b) void session.addEdge?.({ from: a, to: b, label: name });
    });
    add("Link text", () => {
      const title = /'([^']+)'/.exec(reason)?.[1] || "";
      const item = board()?.items.get(a);
      const next = item && title ? linkMention(item.string || item.title || "", title) : null;
      if (next) void session.setString?.(item.uid, next);
    });
    add("Dismiss", () => { if (key) suggestDismissed.add(key); refreshSuggest(); });
    (doc.body || root).append(menu);
    linksMenu = menu;
    tooltip?.hide?.();
  };
  const openWhy = (uid, focus = "label") => {
    const edge = board()?.edges.get(uid);
    if (!edge) return;
    whyPop?.close();
    const labelEl = edgesR.labelEl?.(uid);
    let box = labelEl?.getBoundingClientRect?.();
    if (!box || !(box.width || box.height)) {
      // An empty label is display:none and measures zero: anchor on the edge midpoint instead.
      const mid = edgesR.geometryOf?.(uid)?.mid;
      const p = mid ? worldToScreen(vp, mid) : { x: 24, y: 24 };
      const left = rootRect.left + p.x;
      const top = rootRect.top + p.y;
      box = { left, top, right: left + 56, bottom: top + 24 };
    }
    whyPop = openWhyPopover({
      doc,
      anchor: box,
      label: edge.label || "",
      why: edge.why || "",
      focus,
      relations: readCompassRelations(win),
      onSave: (next) => { whyPop = null; void session.commitWhy?.(uid, next); },
      onCancel: () => { whyPop = null; },
    });
  };
  // E4: double-click or Enter on an arrow edits its label in place, as a pill on the arrow. The why popover stays for
  // why-prompt boards and at zooms where labels are hidden. The save is commitWhy with the why unchanged: one undo step.
  const editEdgeLabel = (uid) => {
    const edge = board()?.edges.get(uid);
    const whyPrompt = setting("why-prompt", false) === true;
    const choice = labelEditChoice({ whyPrompt, zoom: vp.zoom, hasEdge: Boolean(edge) && typeof edgesR.editLabel === "function" });
    if (choice === "inline") {
      whyPop?.close();
      whyPop = null;
      const ok = edgesR.editLabel(uid, {
        zoom: vp.zoom,
        text: edge.label || "",
        relations: readCompassRelations(win),
        onCommit: (next) => session.commitWhy?.(uid, { label: next, why: board()?.edges.get(uid)?.why || "" }),
        onDeleteEmpty: () => {
          if (selection.edge === uid) ctl.deleteSelection(false);
          else void session.deleteEdges?.([uid]);
        },
      });
      if (ok) return;
    }
    openWhy(uid, whyPrompt ? "why" : "label");
  };
  const openContexts = (uid) => {
    contextsDrawer?.close();
    let raw = [];
    try {
      raw = host?.q?.(CONTEXTS_QUERY, uid) || [];
    } catch { raw = []; }
    const rows = raw.map((row) => ({ uid: row[0], time: Number(row[3]), crumb: breadcrumb(row[2], row[4]), snippet: snippetOf(row[1]) }));
    contextsDrawer = mountContextsDrawer({
      doc,
      parent: root,
      rows,
      onOpen: (blockUid, { sidebar }) => {
        if (sidebar) host?.openInSidebar?.(blockUid, "block");
        else host?.openBlock?.(blockUid);
      },
    });
  };
  const lanePaintRects = () => {
    const base = paintRects();
    if (!lanePreviewLayout) return base;
    const merged = new Map(base);
    for (const [uid, rect] of lanePreviewLayout) {
      const own = base.get(uid);
      merged.set(uid, { x: rect.x, y: rect.y, w: Number.isFinite(rect.w) ? rect.w : own?.w, h: Number.isFinite(rect.h) ? rect.h : own?.h });
    }
    return merged;
  };
  const updateLaneEdges = (b) => edgesR.update({ board: b, edgeUids: [...b.edges.keys()], rects: lanePaintRects(), zoom: vp.zoom });
  const applyLaneMarks = () => {
    const b = board();
    if (!b) return;
    for (const item of b.items.values()) {
      const el = itemsR.shellOf(item.uid);
      if (!el) continue;
      el.classList.toggle("pxd-item--future", Boolean(laneMarks?.future.has(item.uid)));
      el.classList.toggle("pxd-item--fresh", Boolean(laneMarks?.fresh.has(item.uid)));
      const moved = lanePreviewLayout?.get(item.uid);
      if (moved) el.style.transform = `translate(${moved.x}px, ${moved.y}px)`;
    }
  };
  const clearLaneMarks = () => {
    const b = board();
    laneMarks = null;
    lanePreviewLayout = null;
    for (const item of b?.items.values() || []) {
      const el = itemsR.shellOf(item.uid);
      el?.classList.remove("pxd-item--future", "pxd-item--fresh");
      if (lanePreview && el) {
        const rect = rects().get(item.uid);
        if (rect) el.style.transform = `translate(${rect.x}px, ${rect.y}px)`;
      }
    }
    lanePreview = false;
    edgesR.setLaneHidden?.([]);
    if (b) edgesR.update({ board: b, edgeUids: [...b.edges.keys()], rects: paintRects(), zoom: vp.zoom });
  };
  const toggleMemoryLane = () => {
    if (memoryLane) { memoryLane.close(); memoryLane = null; clearLaneMarks(); return; }
    const b = board();
    if (!b) return;
    const uids = [...b.items.keys(), ...b.edges.keys()];
    let times = [];
    try {
      times = uids.length && host?.q ? host.q("[:find ?u ?t :in $ [?u ...] :where [?e :block/uid ?u] [?e :create/time ?t]]", uids) || [] : [];
    } catch { times = []; }
    const timeOf = new Map(times.map((row) => [row[0], row[1]]));
    memoryLane = mountMemoryLane({
      doc,
      parent: root,
      items: uids.map((uid) => ({ uid, time: timeOf.get(uid) })),
      edges: [...b.edges.values()].map((edge) => ({ uid: edge.uid, from: edge.from, to: edge.to, time: timeOf.get(edge.uid) })),
      snapshots: b.snapshots || [],
      motion: setting("motion", "full"),
      onFrame(frame) {
        const live = board();
        if (!live) return;
        laneMarks = { future: new Set(frame.future), fresh: new Set(frame.fresh) };
        applyLaneMarks();
        edgesR.setLaneHidden?.(frame.hiddenEdges);
        updateLaneEdges(live);
      },
      onPreview(preview) {
        const live = board();
        lanePreview = true;
        lanePreviewLayout = preview.layout;
        applyLaneMarks();
        if (live) updateLaneEdges(live);
      },
    });
  };
  const openLinksMenu = (anchor) => {
    const sameAnchor = Boolean(linksMenu && anchor && linksMenuAnchor === anchor);
    closeLinksMenu();
    if (sameAnchor) return;
    const menu = doc.createElement("div");
    menu.className = root.classList.contains("pxd-root--dark") ? "pxd-linksmenu pxd-root pxd-root--dark" : "pxd-linksmenu pxd-root";
    markFloat(menu);
    menu.style.position = "fixed";
    const box = anchor?.getBoundingClientRect?.() || { left: 8, bottom: 40 };
    menu.style.left = `${box.left || 8}px`;
    menu.style.top = `${(box.bottom || 40) + 4}px`;
    menu.style.height = "auto";
    const add = (label, run) => {
      const button = doc.createElement("button");
      button.type = "button";
      button.className = "pxd-linksmenu__row";
      button.textContent = label;
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        run();
        closeLinksMenu();
      });
      menu.append(button);
    };
    const setLinks = (mode) => { linkMode = mode; chrome.toolbar.setLinkMode(linkMode); session.setLinkMode?.(linkMode); };
    add("Links off", () => setLinks("off"));
    add("Attribute links", () => setLinks("attributes"));
    add("All links", () => setLinks("all"));
    add("Suggest off", () => { suggestMode = "off"; suggestWarned = false; refreshSuggest(); });
    add("Suggest shared refs", () => { suggestMode = "shared"; refreshSuggest(); });
    add("Suggest shared and unlinked", () => { suggestMode = "both"; refreshSuggest(); });
    (doc.body || root).append(menu);
    linksMenu = menu;
    linksMenuAnchor = anchor || chrome?.toolbar?.linksButton || null;
    linksMenuAnchor?.setAttribute?.("aria-expanded", "true");
    tooltip?.hide?.();
  };
  listen(edgesSvg, "pointerdown", (event) => {
    const line = event.target?.closest?.(".pxd-suggest__line");
    if (!line) return;
    event.preventDefault();
    event.stopPropagation();
    openSuggestAction(line);
  });
  const lastSelected = () => selection.items[selection.items.length - 1] ?? null;
  const viewCenterWorld = () => screenToWorld(vp, { x: size.width / 2, y: size.height / 2 });
  const cardsIn = (uids) => {
    const b = board();
    const out = new Set();
    if (!b) return [];
    for (const uid of uids) {
      const it = b.items.get(uid);
      if (!it) continue;
      if (it.type === "card") out.add(uid);
      else if (it.type === "section") for (const d of descendantsOf(b, uid)) if (b.items.get(d)?.type === "card") out.add(d);
    }
    return [...out];
  };
  const afterCreate = (label) => (res) => {
    if (disposed) return;
    const list = Array.isArray(res) ? res : [];
    if (!list.length) return;
    ctl.select(list);
    const types = new Set(list.map((u) => board()?.items.get(u)?.type ?? "card"));
    const noun = types.size === 1 && (types.has("card") || types.has("section")) ? [...types][0] : "item";
    toast(`${label} ${list.length} ${list.length === 1 ? noun : `${noun}s`}`, true);
  };
  const copyText = (text, message) => { void writeClipboard({ text }).then((ok) => { if (!disposed) toast(ok ? message : "Copy failed"); }); };
  const openItem = (item) => {
    if (!item) return;
    if (item.kind === "board" || boardTargetOf(item.uid)) { void openBoard(item.uid); return; }
    if (item.target.kind === "page") {
      const uid = host?.pageUid?.(item.target.title);
      if (uid) {
        bumpOpen(uid);
        if (host?.api?.ui?.mainWindow?.openPage) host.api.ui.mainWindow.openPage({ page: { uid } });
        else host?.openBlock?.(uid);
      }
      return;
    }
    const openUid = item.target.uid || item.uid;
    bumpOpen(openUid);
    host?.openBlock?.(openUid);
  };

  // ------------------------------------------------------------ background (pattern + tone)
  let syncLegendTop = () => {};
  const applyBackground = () => {
    const b = board();
    const own = b?.plexus;
    chrome.toolbar.setBoardColor?.(own?.bgColor);
    chrome.toolbar.setBoardDock?.(own?.dock);
    chrome.toolbar.setLocked?.(isBoardLocked(b));
    syncPicture();
    const ownPattern = BOARD_PATTERNS.includes(own?.bg) ? own.bg : null;
    const ownHex = hexColor(own?.bgColor) || null;
    const ownTone = ownHex ? null : (BOARD_TONES.includes(own?.bgColor) ? own.bgColor : null);
    const defPattern = setting("grid", "dots");
    const defTone = setting("board-tone", "none");
    // The Flat grey canvas stands in for the default pattern (plain) and the default tone (its grey). The board's
    // own pattern and colour still win: the canvas used to hide them both with CSS.
    const flatCanvas = setting("look-canvas", "dots") === "flat-grey";
    const pattern = ownPattern ?? (flatCanvas ? "plain" : (BOARD_PATTERNS.includes(defPattern) ? defPattern : "dots"));
    const tone = ownHex ? null : (ownTone ?? (!flatCanvas && BOARD_TONES.includes(defTone) ? defTone : null));
    const flat = flatCanvas && ownTone === null && ownHex === null;
    const image = backgroundImage(own?.bgImage);
    const override = ownPattern !== null || ownTone !== null || ownHex !== null || Boolean(image);
    if (pattern === bgPattern && tone === bgTone && ownHex === bgHex && image === bgImage && override === bgOverride && flat === bgFlat) return;
    if (flat !== bgFlat) {
      root.classList.toggle("pxd-look--flat", flat);
      bgFlat = flat;
    }
    if (pattern !== bgPattern) {
      grid.className = `pxd-grid pxd-grid--${pattern}`;
      if (bgPattern === "grid") for (const v of ["--pxd-grid-major", "--pxd-grid-major-x", "--pxd-grid-major-y"]) grid.style.removeProperty?.(v);
      if (bgPattern === "dots") grid.style.removeProperty?.("--pxd-grid-fine");
      bgPattern = pattern;
      dirty.viewport = true;
      schedule();
    }
    if (tone !== bgTone) {
      if (bgTone) root.classList.remove(`pxd-bg-${bgTone}`);
      if (tone) root.classList.add(`pxd-bg-${tone}`);
      bgTone = tone;
    }
    if (ownHex !== bgHex) {
      if (ownHex) {
        root.style.backgroundColor = ownHex;
        root.style.setProperty("--pxd-label-bg", ownHex);
      } else {
        root.style.backgroundColor = "";
        root.style.removeProperty("--pxd-label-bg");
      }
      bgHex = ownHex;
    }
    if (image !== bgImage) {
      grid.style.backgroundImage = image ? `url("${image}")` : "";
      grid.style.backgroundSize = image ? "cover" : "";
      grid.style.backgroundPosition = image ? "center" : "";
      grid.style.backgroundRepeat = image ? "no-repeat" : "";
      bgImage = image;
      if (!image) paintGrid();
    }
    bgOverride = override;
    chrome.toolbar.setBackground({ pattern, tone: ownHex || tone, override });
  };
  // G3. Root classes for the three optional looks. Defaults leave today's canvas, sections, and bar. The Flat grey
  // class depends on the board's own colour too, so applyBackground sets it.
  const applyLooks = () => {
    root.classList.toggle("pxd-look--pastel", setting("look-sections", "none") === "pastel");
    root.classList.toggle("pxd-look--tint", setting("look-highlights", "bar") === "tint");
    if (!themeReady) return;
    try { themeFollow?.apply?.(); } catch { /* theme */ }
  };
  const applyMotion = () => {
    applyMotionClasses(root, currentMotion());
    applyLooks();
  };

  // ------------------------------------------------------------ focus mode
  const focusSetNow = () => {
    const b = board();
    if (presentSet) return presentSet;
    if (!focusOn || !b || !selection.items.length) return null;
    const sel = new Set(selection.items);
    const set = new Set(sel);
    for (const e of b.edges.values()) {
      if (!e.valid) continue;
      if (sel.has(e.from)) set.add(e.to);
      if (sel.has(e.to)) set.add(e.from);
    }
    for (const l of session.links || []) {
      if (sel.has(l.from)) set.add(l.to);
      if (sel.has(l.to)) set.add(l.from);
    }
    return set;
  };
  const extraTagText = (item) => {
    if (item?.kind === "highlight") return "";
    try {
      if (item?.kind === "page" && item.target?.title) {
        const page = host?.pullPage?.(item.target.title);
        return (page?.[":block/children"] || []).map((kid) => kid?.[":block/string"] || "").filter(Boolean).join("\n");
      }
      if (item?.kind === "block" && item.target?.uid) return host?.blockString?.(item.target.uid) || "";
    } catch { /* a missing page is not a tag */ }
    return "";
  };
  const rebuildLens = () => {
    const cards = [];
    for (const item of board()?.items.values() || []) {
      if (!item || item.type === "section") continue;
      const tags = tagsForCard(item, extraTagText(item));
      if (item.kind === "highlight") {
        const tag = highlightLensTag(item.highlight?.color);
        if (tag && !tags.includes(tag)) tags.push(tag);
      }
      cards.push({ uid: item.uid, tags });
    }
    const catalog = lensCatalog(cards);
    lensIndex = catalog.byUid;
    return catalog;
  };
  const filterSetNow = () => {
    if (!filterCard || !filterResults) return null;
    return filterBright(board()?.items.values(), filterResults, filterCard, (title) => host?.pageUid?.(title));
  };
  const paintFilterPill = (bright) => {
    if (!filterCard) { filterPill?.remove?.(); filterPill = null; return; }
    if (!filterPill) {
      filterPill = el("div", "pxd-qfilter pxd-chrome", root);
      filterPill.setAttribute("role", "status");
      const show = el("button", "pxd-qfilter__name", filterPill);
      show.type = "button";
      show.title = "Show the filtering card";
      const stop = el("button", "pxd-qfilter__stop", filterPill);
      stop.type = "button";
      stop.textContent = "×";
      stop.title = "Stop filtering";
      stop.setAttribute("aria-label", "Stop filtering");
      for (const node of [show, stop]) listen(node, "pointerdown", (event) => event.stopPropagation());
      listen(show, "click", (event) => {
        event.stopPropagation();
        const r = filterCard ? rects().get(filterCard) : null;
        if (!r) return;
        ctl.select([filterCard]);
        centerOn({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
        pulseItem(filterCard);
      });
      listen(stop, "click", (event) => { event.stopPropagation(); filterCtl?.stop(); });
    }
    const active = filterCtl?.active?.();
    const count = bright ? Math.max(0, bright.size - (bright.has(filterCard) ? 1 : 0)) : 0;
    const text = filterLabel(active?.title, count, { partial: filterPartial, waiting: !filterResults });
    const name = filterPill.querySelector(".pxd-qfilter__name");
    if (name && name.textContent !== text) name.textContent = text;
  };
  const applyFocus = () => {
    if (disposed) return;
    const focus = focusSetNow();
    const lensSet = lensTag ? lensBright(lensIndex, lensTag, focus) : focus;
    const filterSet = filterSetNow();
    const set = filterSet ? intersectBright(lensSet, filterSet) : lensSet;
    paintFilterPill(filterSet);
    const key = `${lensTag || ""}|${filterCard || ""}|${set ? [...set].sort().join("|") : ""}`;
    setRootFlag("focus", Boolean(set) || focusOn || Boolean(lensTag) || Boolean(filterCard));
    chrome.toolbar.setFocus(focusOn);
    chrome.toolbar.setLens?.(Boolean(lensTag));
    if (key === focusKey) return;
    focusKey = key;
    itemsR.setFocus(set);
    edgesR.setFocus(set);
    canvasFocus = set ? new Set(set) : null;
    if (overviewCanvasOn()) { ovDirty = true; paintOverviewCanvas(); }
  };
  const toggleFocus = () => {
    if (focusOn) { focusOn = false; applyFocus(); return; }
    if (!selection.items.length) { toast("Select a card to focus on it"); return; }
    focusOn = true;
    applyFocus();
  };
  const exitFocus = () => {
    if (!focusOn) return false;
    focusOn = false;
    applyFocus();
    return true;
  };

  // ------------------------------------------------------------ session actions shared by chrome and the menu
  const setFolded = (uids, value) => {
    const cards = cardsIn(uids);
    if (cards.length) void session.setCollapsedMany?.(cards, value);
  };
  const foldSelection = () => {
    const cards = cardsIn(selection.items);
    if (!cards.length) return;
    const b = board();
    void session.setCollapsedMany?.(cards, cards.some((u) => !b.items.get(u)?.collapsed));
  };
  const alignSel = (mode, uids = selection.items) => {
    const r = rects();
    const b = board();
    if (isBoardLocked(b)) { toast(LOCKED_TOAST); return; }
    const free = uids.filter((uid) => {
      const it = b?.items.get(uid);
      return it && !it.pinned && !isItemLocked(it, b);
    });
    if (!free.length && uids.some((uid) => isItemLocked(b?.items.get(uid), b))) { toast(LOCKED_TOAST); return; }
    const list = free.map((uid) => ({ uid, ...r.get(uid) })).filter((x) => Number.isFinite(x.x));
    const moved = alignRects(list, mode).map((m) => ({ ...m, w: r.get(m.uid).w, h: r.get(m.uid).h }));
    void session.commitRects?.(moved);
  };
  const distributeSel = (axis, uids = selection.items) => {
    const r = rects();
    const b = board();
    if (isBoardLocked(b)) { toast(LOCKED_TOAST); return; }
    const free = uids.filter((uid) => {
      const it = b?.items.get(uid);
      return it && !it.pinned && !isItemLocked(it, b);
    });
    if (!free.length && uids.some((uid) => isItemLocked(b?.items.get(uid), b))) { toast(LOCKED_TOAST); return; }
    const list = free.map((uid) => ({ uid, ...r.get(uid) })).filter((x) => Number.isFinite(x.x));
    const moved = distributeRects(list, axis).map((m) => ({ ...m, w: r.get(m.uid).w, h: r.get(m.uid).h }));
    void session.commitRects?.(moved);
  };
  const wrapBoardSel = (uids = selection.items) => {
    if (!uids.length) return;
    Promise.resolve(session.wrapInBoard?.(uids)).then((uid) => { if (uid) ctl.select([uid]); }).catch(() => {});
  };
  const writeEdgeToGraph = async () => {
    if (!selection.edge) return;
    const r = await session.writeToGraph?.(selection.edge);
    chrome.toast.show({ message: writeToGraphMessage(r) });
  };
  const scheduleCreatedInks = (res, seqBefore) => {
    if (disposed || !Array.isArray(res) || !res.length) return;
    const inks = movedInkUids(board(), res);
    if (!inks.length) return;
    const top = host?.undoMark?.() ?? 0;
    const foldMark = top > seqBefore ? top : 0;
    if (!foldMark) return;
    for (const u of inks) scheduleInkSnapshot(u, { delay: 0, fold: true, foldMark });
  };
  const duplicate = (uids, { dx = 24, dy = 24, asRef = false } = {}) => {
    if (!uids.length) return;
    const seqBefore = host?.undoSeq?.() ?? 0;
    Promise.resolve(session.duplicateItems?.(uids, { dx, dy, asRef })).then((res) => {
      afterCreate("Duplicated")(res);
      if (!asRef) scheduleCreatedInks(res, seqBefore);
    }).catch(() => {});
  };
  const expandOutline = (uid, patch) => {
    const preset = patch ? writeMindPreset(storage, patch) : readMindPreset(storage);
    Promise.resolve(session.expandOutline?.(uid, preset)).then((res) => {
      if (disposed || !res || typeof res !== "object") return;
      if (res.added > 0) {
        if (res.skipped > 0) toast(`Mind map: ${res.total - res.skipped} of ${res.total} branches (cap)`, true);
        else toast(`Added ${res.added} ${res.added === 1 ? "card" : "cards"} as a mind map`, true);
      }
      else toast("Nothing to expand");
    }).catch(() => {});
  };
  const extractCardHighlights = (item, rowUid) => {
    const passages = collectCardHighlights(item, { rowUid });
    if (!passages.length) { toast("No highlights on this card"); return; }
    Promise.resolve(session.extractPassages?.({ sourceCardUid: item.uid, passages })).then((res) => {
      if (disposed) return;
      const ids = (res?.cards || []).map((c) => c?.cardUid).filter(Boolean);
      if (!ids.length) return;
      ctl.select(ids);
      toast(`Extracted ${ids.length} ${ids.length === 1 ? "highlight" : "highlights"}`, true);
    }).catch(() => { if (!disposed) toast("Couldn't extract the highlights"); });
  };
  const tearOffRow = (item, rowUid, alt) => {
    const base = item.kind === "note" ? "move" : "ref";
    const mode = alt ? (base === "move" ? "ref" : "move") : base;
    const src = rects().get(item.uid) || { x: 0, y: 0, w: 0, h: 0 };
    let blockText = "";
    try { blockText = host?.blockString?.(rowUid) ?? ""; } catch { blockText = ""; }
    Promise.resolve(session.tearOffBlock?.({ sourceCardUid: item.uid, blockUid: rowUid, mode, x: src.x + src.w + 72, y: src.y, blockText })).then((res) => {
      if (disposed || !res?.cardUid) return;
      ctl.select([res.cardUid]);
      toast((res.mode || mode) === "ref" ? "Torn off as ((ref))" : "Torn off block", true);
    }).catch(() => { if (!disposed) toast("Couldn't tear off that block"); });
  };
  const spreadChildren = (uid) => {
    Promise.resolve(session.spreadChildren?.(uid)).then((res) => {
      if (disposed || !res || typeof res !== "object") return;
      if (res.added > 0) toast(`Spread ${res.added} ${res.added === 1 ? "child" : "children"} as cards`, true);
      else toast(res.skipped > 0 ? "Every child is already on the board" : "No children to spread");
    }).catch(() => {});
  };
  const fitHeight = async (uidOrUids) => {
    const list = Array.isArray(uidOrUids) ? uidOrUids : (uidOrUids ? [uidOrUids] : []);
    if (!list.length) return;
    // E3: a bottom-grip double-click on the card being edited. The editor holds the card's body, so end the edit
    // first (its typed text lands first, and the edit's own fit is skipped), then fit the rest body.
    const editingNow = itemsR.editingUid?.();
    if (editingNow && list.includes(editingNow)) {
      await exitEdit({ fit: false });
      if (disposed) return;
    }
    // E1: the siblings a growing card pushes glide to their place, as on edit exit.
    const glidePushes = (entries) => {
      const moved = new Set();
      for (const { uid, h } of entries) {
        const r = rects().get(uid);
        const target = Math.min(900, Math.ceil(h));
        if (!r || !(target > r.h)) continue;
        for (const u of pushPlan(uid, { ...r, h: target }, r)?.moved || []) moved.add(u);
      }
      if (moved.size) glideShells([...moved]);
    };
    const defaultW = Number(setting("default-card-width", DEFAULT_SIZES.card.w)) || DEFAULT_SIZES.card.w;
    const toEntry = (uid, measured) => {
      if (measured && typeof measured === "object" && Number.isFinite(measured.h) && measured.h > 0) {
        return Number.isFinite(measured.w) && measured.w > 0 ? { uid, w: measured.w, h: measured.h } : { uid, h: measured.h };
      }
      return Number.isFinite(measured) && measured > 0 ? { uid, h: measured } : null;
    };
    easeHeights(list); // E3: the height change eases (about 160 ms); off with reduced motion
    if (list.length === 1) {
      const m = itemsR.measureContent(list[0], { defaultW });
      const entry = toEntry(list[0], m);
      if (entry) glidePushes([entry]);
      if (m && typeof m === "object" && Number.isFinite(m.h) && m.h > 0) void session.fitToContent?.(list[0], m);
      else if (Number.isFinite(m) && m > 0) void session.fitToContent?.(list[0], m);
      else toast("Zoom in to measure the card");
      return;
    }
    const entries = [];
    for (const uid of list) {
      const entry = toEntry(uid, itemsR.measureContent(uid, { defaultW }));
      if (entry) entries.push(entry);
    }
    if (entries.length) glidePushes(entries);
    if (entries.length) void session.fitToContent?.(entries);
    else toast("Zoom in to measure the cards");
  };
  const startSendTo = (uids = selection.items) => {
    const list = uids.slice();
    if (!list.length) return;
    sendPending = list;
    panel.open("boards");
    toast(`Pick a board to send ${list.length} ${list.length === 1 ? "card" : "cards"} to`);
  };
  const finishSend = (uids, target) => {
    Promise.resolve(session.sendToBoard?.(uids, target)).then((res) => {
      if (disposed) return;
      if (res) { toast(`Added ${res.added} ${res.added === 1 ? "card" : "cards"} to ${res.title}`); panel.close(); }
      else toast("Couldn't send the cards to that board");
    }).catch(() => {});
  };
  const weekDates = () => {
    const d = new Date();
    const monday = d.getDate() - ((d.getDay() + 6) % 7);
    return Array.from({ length: 7 }, (_, i) => new Date(d.getFullYear(), d.getMonth(), monday + i));
  };
  const addDaily = (dates, at) => {
    Promise.resolve(session.addDailyCards?.(dates, { x: at.x, y: at.y })).then((made) => {
      if (disposed) return;
      if (Array.isArray(made) && made.length) ctl.select(made);
      else toast("Already on this board");
    }).catch(() => {});
  };
  // PG-4: a page search that adds [[Title]] as a page card. A page already on the board is selected and pulsed.
  let pagePicker = null;
  const addPage = (at = null) => {
    if (disposed) return;
    measure();
    const spot = at || screenToWorld(vp, { x: size.width / 2, y: size.height / 2 });
    pagePicker?.close();
    const picker = openPagePicker({
      doc,
      search: (text) => host?.searchPages?.(text, 30) || [],
      onPick: async (title) => {
        const b = board();
        if (!b || disposed) return false;
        for (const it of b.items.values()) {
          if (it.kind === "page" && it.target?.title === title) {
            ctl.select([it.uid]);
            pulseItem(it.uid);
            return true;
          }
        }
        const uid = await session.createCard?.({ x: spot.x - PAGE_CARD.w / 2, y: spot.y - PAGE_CARD.h / 2, string: `[[${title}]]`, w: PAGE_CARD.w, h: PAGE_CARD.h });
        if (uid && !disposed) ctl.select([uid]);
        return Boolean(uid);
      },
    });
    pagePicker = picker;
  };
  // R6 M1-d: Upload files… One pick, many files, each through the drop's mapping (images, PDFs to their own page)
  // plus video, audio, text and other files. A placeholder per file shows its state while it uploads; nothing is
  // written until every file is done, then all cards land in one undo step, in a row, selected. A file that fails
  // leaves no card and the pick gives one toast.
  const uploadFiles = async (picked, { at = null, toolbar = false } = {}) => {
    const all = Array.from(picked || []).filter(Boolean);
    const files = all.slice(0, UPLOAD_MAX_FILES);
    const leftOut = all.length - files.length;
    if (!files.length || disposed) return;
    if (typeof host?.uploadFile !== "function") { toast("Upload is not available here"); return; }
    measure();
    const cw = Number(setting("default-card-width", DEFAULT_SIZES.card.w)) || DEFAULT_SIZES.card.w;
    const ch = Number(setting("default-card-height", DEFAULT_SIZES.card.h)) || DEFAULT_SIZES.card.h;
    const pdfSize = { w: DEFAULT_SIZES.pdf?.w || cw, h: DEFAULT_SIZES.pdf?.h || 420 };
    const sizeOf = (kind) => (kind === "pdf" ? pdfSize : { w: cw, h: ch });
    const kinds = files.map(fileKind);
    const center = screenToWorld(vp, { x: size.width / 2, y: size.height / 2 });
    const start = (toolbar || !at ? rightOfContent([...rects().values()]) : null) || at || center;
    const ghosts = rowLayout(kinds.map(sizeOf), start).map((slot, i) => {
      const g = el("div", "pxd-upload-ghost", world);
      g.style.left = `${slot.x}px`;
      g.style.top = `${slot.y}px`;
      g.style.width = `${slot.w}px`;
      g.style.height = `${slot.h}px`;
      el("div", "pxd-upload-ghost__name", g).textContent = String(files[i]?.name || "File");
      const state = el("div", "pxd-upload-ghost__state", g);
      state.textContent = "Waiting…";
      return { g, state };
    });
    const mark = (i, text, cls) => {
      const gh = ghosts[i];
      if (!gh) return;
      gh.state.textContent = text;
      if (cls) gh.g.classList.add(cls);
    };
    const clear = () => { for (const gh of ghosts) gh.g.remove(); };
    const results = new Array(files.length).fill(null);
    const failed = [];
    const cut = [];
    const titles = new Set();
    const bitmapFn = resolveCreateBitmap();
    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      const kind = kinds[i];
      const name = String(file?.name || "file");
      mark(i, kind === "text" ? "Reading…" : "Uploading…", "pxd-upload-ghost--busy");
      try {
        if (kind === "text") {
          const read = await readUploadText(file);
          if (read.cut) cut.push(name);
          results[i] = { string: uploadString("text", { text: read.text, name }), ...sizeOf(kind) };
        } else if (kind === "pdf") {
          let sha = "";
          try { sha = await sha256Hex(new Uint8Array(await file.arrayBuffer())); } catch { sha = ""; }
          const found = sha ? host?.findPdfPage?.({ sha }) : null;
          let known = "";
          try { known = found?.uid && !found.pdfUid ? host?.pdfPageUrl?.(found.uid) || "" : ""; } catch { known = ""; }
          if (found?.title && found.pdfUid) results[i] = { pdf: true, title: found.title, ...pdfSize };
          else if (found?.title && known) results[i] = { pdf: true, title: found.title, pageUid: found.uid, url: known, ...pdfSize };
          else {
            const url = String(await host.uploadFile(file) || "");
            if (!url) throw new Error("upload-failed");
            if (found?.title) results[i] = { pdf: true, title: found.title, pageUid: found.uid, url, ...pdfSize };
            else {
              const title = uniquePageTitle(pdfPageBaseTitle({ fileName: name }), (t) => titles.has(t) || host?.pageExists?.(t) === true);
              titles.add(title);
              results[i] = { pdf: true, title, newPage: true, pageUid: host?.generateUid?.() || undefined, url, ...pdfSize };
            }
          }
        } else {
          const dimPromise = kind === "image" ? readBitmapSize(file, bitmapFn) : null;
          const url = String(await host.uploadFile(file) || "");
          if (!url) throw new Error("upload-failed");
          const dim = dimPromise ? await dimPromise.catch(() => null) : null;
          const fit = dim ? imageCardSize(dim.w, dim.h, cw) : null;
          results[i] = { string: uploadString(kind, { url, name }), ...(fit || sizeOf(kind)) };
        }
        mark(i, "Done", "pxd-upload-ghost--done");
      } catch (err) {
        if (err?.message === "upload-unavailable") { clear(); if (!disposed) toast("Upload is not available here"); return; }
        failed.push(name);
        mark(i, "Failed", "pxd-upload-ghost--failed");
      }
      if (disposed) { clear(); return; }
    }
    const ok = results.filter(Boolean);
    const spots = rowLayout(ok.map((r) => ({ w: r.w, h: r.h })), start);
    const rows = ok.map((r, i) => ({ ...r, x: spots[i].x, y: spots[i].y }));
    clear();
    // One toast for the pick (a toast replaces the one before): failures, then text cut short, then files left out.
    const notes = [];
    if (failed.length) {
      notes.push(ok.length ? `Couldn't upload ${failed.length === 1 ? failed[0] : `${failed.length} files`}` : (files.length === 1 ? `Couldn't upload ${failed[0]}` : "Couldn't upload the files"));
    }
    const limit = UPLOAD_TEXT_MAX.toLocaleString("en-US");
    if (cut.length) notes.push(`Only the first ${limit} characters of ${cut.length === 1 ? cut[0] : `${cut.length} text files`} were added`);
    if (leftOut > 0) notes.push(`${leftOut} ${leftOut === 1 ? "file was" : "files were"} left out (${UPLOAD_MAX_FILES} at a time)`);
    if (notes.length) toast(notes.join(". "));
    if (!rows.length) return;
    const made = await Promise.resolve(session.addUploadCards?.(rows)).catch(() => null);
    if (disposed || !Array.isArray(made) || !made.length) return;
    ctl.select(made);
    if (toolbar) fitTo(boundsOf(rows), { maxZoom: Math.max(vp.zoom, 0.25) });
  };
  let dropUploadInput = null;
  const UPLOAD_FOCUS_GRACE_MS = 1000;
  const pickUploadFiles = (opts) => {
    if (disposed) return;
    const input = doc.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.setAttribute("multiple", "");
    input.accept = UPLOAD_ACCEPT;
    input.setAttribute("accept", UPLOAD_ACCEPT);
    input.className = "pxd-upload-input";
    input.style.display = "none";
    // R3-11: the input goes on change or cancel, when the view is disposed, when a new pick starts, and, for a browser
    // with no `cancel` event (Safari before 16.4), a moment after the window gets focus back from the closed dialog
    // (a change that comes in that moment still runs).
    let cancelLate = null;
    const onFocus = () => {
      cancelLate?.();
      cancelLate = timers.later(() => { cancelLate = null; done(); }, UPLOAD_FOCUS_GRACE_MS, "upload-input");
    };
    const done = () => {
      cancelLate?.();
      cancelLate = null;
      win?.removeEventListener?.("focus", onFocus);
      input.remove();
      if (dropUploadInput === done) dropUploadInput = null;
    };
    dropUploadInput?.();
    dropUploadInput = done;
    input.addEventListener("change", () => {
      const files = Array.from(input.files || []);
      done();
      if (files.length) void uploadFiles(files, opts);
    }, { once: true });
    input.addEventListener("cancel", done, { once: true });
    win?.addEventListener?.("focus", onFocus);
    doc.body.append(input);
    try { input.click(); } catch { done(); }
  };
  // R6 M1-e: Calendar… (a range of daily-page cards in a grid or a Monday-first month calendar) and Journal ▸ Pick a
  // day… (one daily page). The dialog writes nothing; Insert is one undo step at the point that asked for it, or the
  // view centre from a toolbar. "Only days with notes" is one query, run on Insert.
  let calendarDialog = null;
  // R8 LA-a: a closed calendar dialog hands focus back to what opened it (the library's More options button), else to
  // the board, so focus never falls to the page.
  let calendarReturn = null;
  const closeCalendarDialog = ({ restore = false } = {}) => {
    const back = calendarReturn;
    calendarReturn = null;
    const had = Boolean(calendarDialog);
    const held = had && calendarDialog.el?.contains?.(doc.activeElement);
    calendarDialog?.close();
    calendarDialog = null;
    if (!had || disposed) return;
    const active = doc.activeElement;
    if (!restore && !held && active && active !== doc.body) return;
    if (back && back.isConnected !== false && back.offsetParent !== null) {
      try { back.focus({ preventScroll: true }); } catch { /* stub */ }
      if (doc.activeElement === back) return;
    }
    if (!active || active === doc.body || held) focusBoardAfterInsert();
  };
  const insertCalendar = async (choice, spot) => {
    // Keep up to date: the journals source replaces one-time cards; its tray places days as they come.
    if (choice.follow) { void startFollow("journals", choice.follow); return; }
    let days = choice.days || [];
    if (choice.onlyNotes && typeof host?.daysWithNotes === "function") {
      let have = [];
      try { have = (await host.daysWithNotes(days.map((d) => dailyPageTitle(d)))) || []; } catch { have = []; }
      if (disposed) return;
      const set = new Set(have);
      days = days.filter((d) => set.has(dailyPageTitle(d)));
      if (!days.length) { toast("No days with notes in that range"); return; }
    }
    let slow = timers.later(() => { slow = null; if (!disposed) toast(`Adding ${days.length} journal ${days.length === 1 ? "page" : "pages"}…`); }, 400);
    let res = null;
    try { res = await session.addDailyCardsAt?.({ days, layout: choice.layout, columns: choice.columns, at: spot, weekStart: choice.weekStart }); } catch { res = null; }
    if (slow) slow();
    if (disposed) return;
    const made = res?.made || [];
    const existing = res?.existing || [];
    if (!made.length && !existing.length) { toast("Couldn't add the journal pages"); return; }
    const shown = made.length ? made : existing;
    ctl.select(shown);
    fitSelection(shown);
    if (!made.length) toast("Already on this board");
  };
  const openCalendar = ({ at = null, day = false, range = null, returnTo = null } = {}) => {
    if (disposed) return;
    closeCalendarDialog();
    calendarReturn = returnTo || null;
    measure();
    const spot = at || screenToWorld(vp, { x: size.width / 2, y: size.height / 2 });
    calendarDialog = openCalendarDialog(doc, {
      mode: day ? "day" : "range",
      // R7 L2: the layout choices are remembered per device and shared with the calendar in the Add panel.
      storage,
      range,
      canFollow: !day && typeof session.followSource === "function",
      onCancel: () => closeCalendarDialog({ restore: true }),
      onInsert: (choice) => {
        calendarReturn = null;
        closeCalendarDialog();
        if (day) addDaily(choice.days.slice(0, 1), spot);
        else void insertCalendar(choice, spot);
      },
    });
    root.append(calendarDialog.el);
    calendarDialog.focus?.();
  };
  // R6 M1-c: a whiteboard shortcut is a card holding {{[[embed]]: ((board))}}. The picker opens at the point that
  // asked for it; the board being placed on is listed but refused (a shortcut to itself shows nothing new).
  const addShortcut = (at = null) => {
    if (disposed) return;
    measure();
    const spot = at || screenToWorld(vp, { x: size.width / 2, y: size.height / 2 });
    const client = worldToScreen(vp, spot);
    let boards = null;
    pagePicker?.close();
    pagePicker = openPagePicker({
      doc,
      heading: "Whiteboard shortcut",
      placeholder: "Search boards…",
      hint: "Pick a board to show here",
      none: "No matching boards",
      initial: true,
      at: { x: client.x + rootRect.left, y: client.y + rootRect.top },
      search: (text) => {
        if (!boards) {
          try { boards = host?.listBoards?.() || []; } catch { boards = []; }
        }
        const words = String(text || "").trim().toLowerCase();
        const rows = [];
        for (const b of boards) {
          if (rows.length >= 40) break;
          const title = b.title || "Untitled board";
          if (words && !`${title}\n${b.pageTitle || ""}`.toLowerCase().includes(words)) continue;
          rows.push({ title, value: b.uid, meta: b.uid === session.uid ? "This board" : (b.pageTitle || "Board") });
        }
        return rows;
      },
      onPick: async (target) => {
        if (!target || disposed) return false;
        if (target === session.uid) {
          chrome.toast.show({ message: "A board cannot hold a shortcut to itself" });
          return false;
        }
        const d = DEFAULT_BOARD_CARD;
        const uid = await session.createCard?.({ x: spot.x - d.w / 2, y: spot.y - d.h / 2, string: shortcutString(target), w: d.w, h: d.h });
        if (uid && !disposed) ctl.select([uid]);
        return Boolean(uid);
      },
    });
  };
  // ------------------------------------------------------------ clipboard actions
  const pastePoint = () => {
    measure(); // the Roam page may have scrolled since the last measure
    const screen = pointerInside && lastPointer ? { x: lastPointer.x - rootRect.left, y: lastPointer.y - rootRect.top } : { x: size.width / 2, y: size.height / 2 };
    return screenToWorld(vp, screen);
  };
  const doCopy = (uids) => {
    const b = board();
    if (!b || !uids.length) return;
    const payload = copyPayload(b, uids, rects());
    if (!payload.text) return;
    lastPayload = payload;
    void writeClipboard({ text: payload.text, mime: PLEXUS_MIME, data: payload.mime }).then((ok) => { if (!disposed) toast(ok ? "Copied" : "Copy failed"); });
  };
  const pastePlexus = (data, { clone = false } = {}, at = pastePoint()) => {
    const seqBefore = host?.undoSeq?.() ?? 0;
    Promise.resolve(session.pasteItems?.(data, { x: at.x, y: at.y, mode: clone ? "clone" : "refs" })).then((res) => {
      afterCreate("Pasted")(res);
      if (clone) scheduleCreatedInks(res, seqBefore);
    }).catch(() => {});
  };
  const pasteEntries = (entries, at = pastePoint()) => {
    Promise.resolve(session.pasteText?.(entries, { x: at.x, y: at.y })).then((res) => {
      afterCreate("Pasted")(res);
      // HEP-14: a pasted web link stays a plain card at once; reading the page waits for the user to ask.
      const list = Array.isArray(res) ? res : [];
      const one = list.length === 1 ? board()?.items.get(list[0]) : null;
      if (!disposed && isWebItem(one)) {
        chrome.toast.show({ message: "Pasted a web link", action: { label: "Fetch readable text", run: () => { void ensureWebReader()?.fetch(one.uid); } } });
      }
    }).catch(() => {});
  };
  const pasteCardAt = (data, at = pastePoint()) => {
    const plan = pasteCardPlan(data, at);
    if (!plan) return;
    const insert = plan.kind === "table" && plan.table
      ? session.insertParsedTable?.({
        x: plan.x,
        y: plan.y,
        table: plan.table,
        caption: plan.caption,
        mode: "native",
        ...(plan.sourceUid ? { sourceUid: plan.sourceUid } : {}),
      })
      : session.insertParsedCard?.({
        x: plan.x,
        y: plan.y,
        w: plan.w,
        h: plan.h,
        markdown: plan.markdown,
        ...(plan.sourceUid ? { sourceUid: plan.sourceUid } : {}),
      });
    Promise.resolve(insert).then(afterCreate("Pasted")).catch(() => {});
  };
  const pasteFromMenu = async (at, clone) => {
    let text = null;
    try { text = await globalThis.navigator?.clipboard?.readText?.(); } catch { text = null; }
    if (disposed) return;
    if (lastPayload && (text == null || text === lastPayload.text)) {
      let data = null;
      try { data = JSON.parse(lastPayload.mime); } catch { data = null; }
      if (data && Array.isArray(data.items)) { pastePlexus(data, { clone }, at); return; }
    }
    const parsed = parseClipboard({ getData: (type) => (type === "text/plain" ? (text ?? "") : ""), files: [] });
    if (parsed?.kind === "card-json") { pasteCardAt(parsed.data, at); return; }
    const entries = parsed?.kind === "text" ? parsed.entries : parsePastedText(text ?? "");
    if (entries.length) pasteEntries(entries, at);
    else toast("Nothing to paste");
  };
  const pasteImages = async (files, at = pastePoint()) => {
    if (!files?.length) return;
    if (typeof host?.uploadFile !== "function") { toast("Image upload is not available here"); return; }
    const uploaded = [];
    let failed = 0;
    const bitmapFn = resolveCreateBitmap();
    for (const file of files) {
      const dimPromise = readBitmapSize(file, bitmapFn);
      try {
        const url = await host.uploadFile(file);
        const dim = await dimPromise;
        uploaded.push({ string: `![](${url})`, ...(dim ? { w: dim.w, h: dim.h } : {}) });
      } catch (err) {
        void dimPromise.catch(() => null);
        if (err?.message === "upload-unavailable") { if (!disposed) toast("Image upload is not available here"); return; }
        failed += 1;
      }
      if (disposed) return;
    }
    if (failed && !uploaded.length) { toast("Couldn't upload the image"); return; }
    if (!uploaded.length) return;
    const w = Number(setting("default-card-width", DEFAULT_SIZES.card.w)) || DEFAULT_SIZES.card.w;
    const h = Number(setting("default-card-height", DEFAULT_SIZES.card.h)) || DEFAULT_SIZES.card.h;
    const made = await Promise.resolve(session.addRefCards?.(stackAt(uploaded, at.x, at.y, h, w))).catch(() => null);
    if (disposed) return;
    if (Array.isArray(made) && made.length) { ctl.select(made); toast(failed ? `Added ${made.length} of ${files.length} images` : `Added ${made.length} ${made.length === 1 ? "image" : "images"}`, true); }
    if (files.length === 1 && Array.isArray(made) && made.length === 1 && String(files[0]?.type || "").startsWith("image/")) offerLift(files[0], made[0]);
  };
  const editorTextarea = (node) => {
    if (!node) return null;
    if (String(node.tagName || "").toLowerCase() === "textarea") return node;
    const editor = node.closest?.(".pxd-item__editor");
    if (!editor) return null;
    const active = doc.activeElement;
    if (active && editor.contains?.(active) && String(active.tagName || "").toLowerCase() === "textarea") return active;
    return editor.querySelector?.("textarea") || null;
  };
  const remountEditor = async (cardUid) => {
    if (!cardUid || itemsR.editingUid?.() !== cardUid || disposed) return;
    await itemsR.exitEdit({ silent: true });
    if (disposed || !session.board?.items?.has?.(cardUid)) return;
    await itemsR.enterEdit(cardUid);
  };
  const pasteEditorImages = async (ta, blockUid, files) => {
    if (!files?.length || !blockUid) return;
    if (typeof host?.uploadFile !== "function") { toast("Image upload is not available here"); return; }
    const snap = { value: ta?.value ?? "", start: ta?.selectionStart, end: ta?.selectionEnd };
    const cardUid = itemsR.editingUid?.();
    const urls = [];
    let failed = 0;
    for (const file of files) {
      try { urls.push(await host.uploadFile(file)); }
      catch (err) {
        if (err?.message === "upload-unavailable") { if (!disposed) toast("Image upload is not available here"); return; }
        failed += 1;
      }
      if (disposed) return;
    }
    if (!urls.length) { if (!disposed) toast("Couldn't upload the image"); return; }
    // A drop on a card that is not being edited has no textarea; appending to an empty
    // snapshot would replace the block's text with the image.
    const taLive = !!ta && ta.isConnected !== false;
    if (taLive && ta.value !== snap.value) {
      snap.value = ta.value;
      snap.start = snap.end = Math.min(Number.isFinite(snap.start) ? snap.start : ta.value.length, ta.value.length);
    }
    if (!taLive) {
      let current = null;
      try { current = host?.blockString?.(blockUid); } catch { current = null; }
      if (typeof current !== "string") { if (!disposed) toast("Couldn't add the image to this card"); return; }
      snap.value = current;
      snap.start = snap.end = current.length;
    }
    const placed = inlineAtCaret(snap.value, snap.start, snap.end, imageMarkdown(urls));
    if (taLive) {
      commitTextareaValue(ta, placed.string);
      try { ta.setSelectionRange?.(placed.caret, placed.caret); } catch { /* caret */ }
    }
    try {
      const write = () => host.updateString(blockUid, placed.string);
      if (host.group) await host.group(write);
      else await write();
    } catch { if (!disposed) toast("Couldn't upload the image"); return; }
    if (disposed) return;
    if (failed) toast(`Added ${urls.length} of ${files.length} images`);
    await remountEditor(cardUid);
  };
  const pasteEditorBlocks = async (ta, blockUid, plan) => {
    if (!blockUid || plan?.type !== "blocks") return;
    if (typeof host?.updateString !== "function" || typeof host?.createBlock !== "function") return;
    const cardUid = itemsR.editingUid?.();
    if (ta) commitTextareaValue(ta, plan.string);
    try {
      const write = async () => {
        await host.updateString(blockUid, plan.string);
        for (const line of plan.children) await host.createBlock({ parentUid: blockUid, order: "last", string: line });
      };
      if (host.group) await host.group(write);
      else await write();
    } catch { return; }
    if (disposed) return;
    if (plan.dropped > 0) toast(`Pasted the first ${1 + plan.children.length} lines; ${plan.dropped} more were left out`);
    await remountEditor(cardUid);
  };
  const editorPaste = (event) => {
    const ta = editorTextarea(event.target) || editorTextarea(doc.activeElement);
    if (!ta || !root.contains?.(ta)) return false;
    const files = filesFromDataTransfer(event.clipboardData);
    let text = "";
    try { text = event.clipboardData?.getData?.("text/plain") ?? ""; } catch { text = ""; }
    const cardUid = itemsR.editingUid?.();
    const role = inputBlockRole(ta, cardUid);
    const plan = editorPastePlan({
      text,
      imageCount: files.length,
      value: ta.value ?? "",
      selectionStart: ta.selectionStart,
      selectionEnd: ta.selectionEnd,
      isRoot: role.role === "root",
    });
    if (!plan || plan.type === "roam") return false;
    const blockUid = role.uid || cardUid;
    if (!blockUid) return false;
    if (plan.type === "images") { void pasteEditorImages(ta, blockUid, files); return true; }
    void pasteEditorBlocks(ta, blockUid, plan);
    return true;
  };

  // ------------------------------------------------------------ context menu
  // TSK-4. Status rows exist only while Task Status Tags exposes its API; every write goes through it.
  const statusWin = () => doc?.defaultView || globalThis;
  const statusTags = {
    available: () => Boolean(statusApi(statusWin())),
    palette: () => statusPalette(statusApi(statusWin())),
  };
  const taskUidOf = (it) => (it?.target?.kind === "block" && it.target.uid ? it.target.uid : it?.uid);
  const isTaskItem = (it) => Boolean(it) && isTaskString(it.string || (it.target?.kind === "block" ? host?.blockString?.(it.target.uid) : "") || "");
  const setStatusOf = async (uid, name) => {
    const api = statusApi(statusWin());
    if (!api || !uid) return { status: "unknown", reason: "no-api" };
    try { return await api.setStatus(uid, name); } catch { return { status: "unknown", reason: "set-status-failed" }; }
  };
  const trailRows = (b) => (b?.trails || []).map((t) => ({ uid: t.uid, name: t.name }));
  const anydocHost = createAnydocHost();
  // Every highlighted passage on a card (or on one row of it): the note's own string and children, a block card's
  // target and children, a page card's outline. Blocks without ^^ are skipped before any parse.
  const HIGHLIGHT_WALK_MAX = 2000;
  const collectCardHighlights = (item, { rowUid = null } = {}) => {
    const out = [];
    if (!item || item.type !== "card") return out;
    let seen = 0;
    const take = (uid, string) => {
      const text = typeof string === "string" ? string : "";
      if (!uid || !text.includes("^^")) return;
      for (const h of extractHighlights(text)) out.push({ text: h.text, color: h.color, sourceBlockUid: uid });
    };
    const walk = (kids) => {
      for (const k of kids || []) {
        if (seen >= HIGHLIGHT_WALK_MAX) return;
        seen += 1;
        take(k?.[":block/uid"] ?? k?.uid ?? "", k?.[":block/string"] ?? k?.string ?? "");
        walk(k?.[":block/children"] ?? k?.children);
      }
    };
    const tree = (uid) => {
      try { return host?.pullTree?.(uid, 8, HIGHLIGHT_WALK_MAX) || []; } catch { return []; }
    };
    const stringOf = (uid) => {
      try { return host?.blockString?.(uid) ?? ""; } catch { return ""; }
    };
    if (rowUid && rowUid !== item.uid) {
      take(rowUid, stringOf(rowUid));
      if (out.length) return out;
    }
    if (item.kind === "note") {
      take(item.uid, item.string || "");
      walk(item.content);
    } else if (item.kind === "block" && item.target?.uid) {
      take(item.target.uid, stringOf(item.target.uid));
      walk(tree(item.target.uid));
    } else if (item.kind === "page") {
      let pageUid = item.target?.uid || "";
      if (!pageUid && item.target?.title) {
        try { pageUid = host?.pageUid?.(item.target.title) || ""; } catch { pageUid = ""; }
      }
      if (pageUid) walk(tree(pageUid));
    }
    return out;
  };
  const menuContext = (kind, uid, extra = {}) => {
    const b = board();
    const item = uid ? b?.items.get(uid) : null;
    switch (kind) {
      case "add":
      case "canvas": return { hlRulesOn: hlRulesNow().length > 0, chat: chatMenuState(), canUpload: typeof host?.uploadFile === "function", canPaste: true, snapshots: b?.snapshots || [], taskTool: readSetting("task-tool") === true, refs: session.cardRefs, shapeGallery: typeof shapeGallery === "function", mindMap: typeof session.createMindMapAt === "function" };
      case "board-menu": return { hlRulesOn: hlRulesNow().length > 0, hasLiftedInk: hasRawLift(b), liftInkShown: liftInkShown(), commands: typeof onOpenCommands === "function", canStudy: true, boardLocked: isBoardLocked(b), canUpload: typeof host?.uploadFile === "function", picture: Boolean(b?.pictureUid), pictureAt: b?.picture?.at || "", inlinePdfs: inlinePdfCards(b).length, oldTables: oldTableCards(b).length, snapshots: b?.snapshots || [], dock: b?.plexus?.dock, readOpen: root.classList?.contains?.("pxd-root--read") === true, walk: true, hasTrail: Boolean(b?.trails?.length), lens: true, filtering: Boolean(filterCard), strength: strengthOn, dust: dustPeriod, changes: typeof host?.editTimes === "function", changed: changedOn, follow: followCtl?.menuState?.() || null, refs: session.cardRefs, ...(b?.enhanced ? { chips: { picked: b.chips || [], fields: session.chipFieldsFor?.() || [] } } : {}) };
      case "card": {
        let queryText = item?.string || "";
        if (!isQueryString(queryText) && item?.target?.kind === "block") {
          try { queryText = host?.blockString?.(item.target.uid) || ""; } catch { queryText = ""; }
        }
        const canExpand = item?.kind === "page" || item?.kind === "note" || item?.kind === "block";
        const compassApi = globalThis.RoamCompass || globalThis.window?.RoamCompass || null;
        const plexusApi = globalThis.RoamPlexus || globalThis.window?.RoamPlexus || null;
        const compassOpen = typeof compassApi?.open === "function";
        const interopOn = readSetting("interop") !== false;
        const compassExpand = compassOpen && interopOn && Number(compassApi?.apiVersion) >= 2 && typeof compassApi?.neighborhood === "function" && canExpandCard(item);
        const task = isTaskItem(item) ? taskMeta(item.string, item.content) : null;
        const pdfUrl = item?.kind === "pdf" ? (pdfMacroUrl(item?.string || "") || "") : "";
        let officeText = item?.string || "";
        if (item?.target?.kind === "block") {
          try {
            const blockText = host?.blockString?.(item.target.uid);
            if (blockText) officeText = blockText;
          } catch { /* keep the card string */ }
        }
        const officeFile = anydocHost ? officeTargetFromText(officeText) : null;
        // PXD-13: a card from any owner's source (the board's or a section's) is a followed card.
        const followKeys = new Set(followCtl?.keys?.() || [session.followState?.()?.key || ""].filter(Boolean));
        const follow = item?.type === "card" ? {
          block: !isQueryString(queryText) && (item.kind === "note" || item.kind === "block" || item.kind === "page"),
          query: isQueryString(queryText),
          refs: item.kind === "note" || item.kind === "block" || item.kind === "page",
          headings: item.kind === "page",
          board: item.kind === "board" && item.uid !== boardUid,
          followed: Boolean(item.src) && followKeys.has(item.src),
          left: Boolean(followCtl?.left?.().includes(item.uid)),
        } : null;
        const rowUid = extra?.rowUid && extra.rowUid !== item?.uid ? extra.rowUid : null;
        const highlightCount = item?.type === "card" ? collectCardHighlights(item, { rowUid }).length : 0;
        const tearRow = rowUid && item?.type === "card" ? { rowUid, rowDefaultMode: item.kind === "note" ? "move" : "ref" } : {};
        const canFocusBlocks = Boolean(item?.type === "card" && (
          item.kind === "page"
          || (item.kind === "block" && (itemsR.blocksForCard?.(item.uid)?.length > 0 || (Array.isArray(item.focus) && item.focus.length > 0)))
          || (item.kind === "note" && ((item.content?.length || 0) > 0 || (Array.isArray(item.focus) && item.focus.length > 0)))
        ));
        return { ...(task ? { statusTags, status: task.status || "" } : {}), ...tearRow, itemLocked: isOwnLocked(item), canFocusBlocks, highlightCount, follow, item, resolve: pictureResolver(host), records: imgIndex?.records || null, imageVectors: imageVectorsOn(), regions: imageRegionRows(item?.content), canMakeTask: item?.type === "card" && item?.kind === "note" && !isTaskString(item.string) && !isQueryString(queryText), isBoard: item?.kind === "board", isShortcut: Boolean(item && (item.shortcut || (item.kind === "block" && boardTargetOf(item.uid)))), canComment: Boolean(commentTargetUid(item)) && typeof host?.addComment === "function", canDesk: Boolean(deskTargetOf(item)) && typeof host?.addToDesk === "function", isPdf: item?.kind === "pdf", videoUid: videoUidOfItem(item), isImage: item?.kind === "image", liftOffer: item?.kind === "image" && (liftOffers.has(item.uid) || liftSheetsHere()), isHighlight: item?.kind === "highlight", hlRun: hlRulesNow().length > 0 && isHlCard(item), clipOf: item ? (session.clipOfCard?.(item.uid) || "") : "", canSetExtent: offersExtent(item), ...(() => { const st = epubStateOf(item); return st ? { isEpub: st.kind === "book", isEpubHighlight: st.kind === "highlight" } : {}; })(), isWeb: isWebItem(item), printText: Boolean(textPrintSpec(item)), webFetched: isWebItem(item) && (item.content || []).some((c) => String(c?.[":block/string"] ?? c?.string ?? "").trim() === "Readable text"), officeFile, hasParse: Boolean(pdfUrl) && readParsedUrls(storage).has(pdfUrl), inlineReader: item?.kind === "pdf" && itemsR.inlineUid?.() === item?.uid, collapsed: Boolean(item?.collapsed), pinned: Boolean(item?.pinned), hasOutline: NOTE_KINDS.includes(item?.kind), canMind: item?.type === "card" && (item?.kind === "note" || item?.kind === "block") && !item?.tableUid, isMind: Boolean(item?.mind), mindDir: item?.mind?.dir || "", mindNode: item?.mind ? (lastMenuRowUid || mindSel?.node || item.uid) : "", canSpread: item?.kind === "note" || item?.kind === "block", isQuery: isQueryString(queryText), filtering: Boolean(item) && filterCard === item.uid, canExpand, mindPreset: readMindPreset(storage), compass: compassOpen, interop: interopOn, compassExpand, canAnnotate: item?.kind === "image" && typeof plexusApi?.create === "function", isInk: isInkItem(item), canUpload: typeof host?.uploadFile === "function", canInkDrawing: Boolean(item?.ink) && inkDrawingApi() !== null, trails: trailRows(b), landmark: item?.landmark === true, landmarkSize: item?.size || "M" };
      }
      case "section": {
        const members = item && b ? [item.uid, ...descendantsOf(b, item.uid)] : [];
        return {
          item,
          count: item?.members?.length ?? 0,
          fitOn: item?.autofit !== false,
          keepOrder: item?.keepOrder === true,
          refCards: item ? refCardCount([item.uid]) : 0,
          pinned: Boolean(item?.pinned),
          itemLocked: isOwnLocked(item),
          collapsed: Boolean(item?.collapsed),
          hasNote: Boolean(item && sectionNoteUid(b, item.uid)),
          bucket: item ? bindingLabel(session.sectionBinding?.(item.uid)) : "",
          locked: members.length > 0 && members.every((u) => b.items.get(u)?.pinned),
          trails: trailRows(b),
          landmark: item?.landmark === true,
          landmarkSize: item?.size || "M",
          dateSource: dateMode,
          follow: item && followCtl?.sectionMenuState ? followCtl.sectionMenuState(item.uid) : null,
          ...(item?.look === "lane" ? { lane: { bound: item.laneAttr || null, fields: session.laneFieldsFor?.(item.uid) ?? laneFields(tableRows(b)), fresh: item.laneAttr ? (session.laneNewValues?.(item.uid) ?? []) : [] } } : {}),
        };
      }
      case "text": return { item, chute: item?.chute || null, isInk: isInkItem(item), canUpload: typeof host?.uploadFile === "function", pinned: Boolean(item?.pinned), itemLocked: isOwnLocked(item), canInkDrawing: Boolean(item?.ink) && inkDrawingApi() !== null, trails: trailRows(b), landmark: item?.landmark === true, landmarkSize: item?.size || "M" };
      case "edge": { const e = uid ? b?.edges.get(uid) : null; return { item: e, dir: e?.dir, route: e?.route, dash: e?.dash, blockEnd: Boolean(e?.fromBlock || e?.toBlock) }; }
      case "multi": {
        const items = selection.items.map((u) => b?.items.get(u)).filter(Boolean);
        return {
          ...(items.some(isTaskItem) ? { statusTags, status: "" } : {}),
          items,
          resolve: pictureResolver(host),
          records: imgIndex?.records || null,
          count: items.length,
          refCards: refCardCount(items.map((i) => i.uid)),
          allPinned: items.length > 0 && items.every((i) => i.pinned),
          allLocked: items.length > 0 && items.every((i) => isOwnLocked(i)),
          anyCollapsed: items.some((i) => i.type === "card" && i.collapsed),
          canFitHeight: items.length > 0 && items.some((i) => i.type === "card" && !i.collapsed && isLoneImageString(i.string, readBlock)),
          sectionPair: sectionPair(items.map((i) => i.uid), (id) => b?.items.get(id)),
          trails: trailRows(b),
          hlRun: hlRulesNow().length > 0 && items.some(isHlCard),
        };
      }
      default: return {};
    }
  };
  // R11 W1-C: "Sort into piles…" in the board menu, the Add menu and a selection of two or more cards.
  const withPilesItem = (kind, items) => {
    const item = { id: "sort-piles", label: "Sort into piles…", keywords: "group cluster fragments" };
    const after = (id) => {
      const at = items.findIndex((entry) => entry.id === id);
      const out = items.slice();
      out.splice(at < 0 ? out.length : at + 1, 0, item);
      return out;
    };
    if (kind === "board-menu") return after("sort-outline");
    if (kind === "add" || kind === "canvas") return after("add-page");
    if (kind === "multi" && selection.items.length >= 2) return after("wrap-section");
    return items;
  };
  const openMenuAt = (kind, uid, client, world) => {
    if (!board()) return false;
    // The row under a right-click, taken once so a keyboard or toolbar menu never reuses a stale one.
    const rowUid = kind === "card" && uid && lastMenuRowUid && lastMenuRowUid !== uid ? lastMenuRowUid : null;
    lastMenuRowUid = null;
    const items = withPilesItem(kind, buildMenu(kind, menuContext(kind, uid, { rowUid })));
    const ok = menu.open({ x: client.x, y: client.y, items });
    if (ok) menuCtx = { kind, uid, world, selection: selection.items.slice(), rowUid };
    return ok;
  };
  const createAt = async (type, world) => {
    if (type === "sticky") {
      const d = STICKY_SIZE;
      const uid = await actions.createText({ x: world.x - d.w / 2, y: world.y - d.h / 2, look: "sticky" });
      if (uid && !disposed) { ctl.select([uid]); void enterEdit(uid); }
      return;
    }
    const d = DEFAULT_SIZES[type === "task" ? "card" : type];
    const at = { x: world.x - d.w / 2, y: world.y - d.h / 2 };
    const uid = await (type === "text" ? actions.createText(at) : type === "task" ? actions.createTask(at) : actions.createCard(at));
    if (uid && !disposed) { ctl.select([uid]); void enterEdit(uid); }
  };
  // R6 M1-a: Add ▸ Shape. Unit S1's session.createShapeAt when it is there; otherwise a shaped text at the point.
  // S1 sizes the shape by its kind, the same as the dock's Shape tool.
  const createShapeFromMenu = async (shape, world) => {
    let uid = null;
    if (typeof session.createShapeAt === "function") {
      uid = await Promise.resolve(session.createShapeAt({ shape, point: { x: world.x, y: world.y } })).catch(() => null);
    } else {
      const d = SHAPE_MENU_SIZE;
      uid = await Promise.resolve(session.createText?.({ x: world.x - d.w / 2, y: world.y - d.h / 2, w: d.w, h: d.h, shape })).catch(() => null);
    }
    if (typeof uid === "string" && uid && !disposed) { ctl.select([uid]); void enterEdit(uid); }
  };
  // A new sub-whiteboard stays on this board, selected, with its name in edit (Heptabase does the same).
  // The shell mounts a frame or two after the create resolves; at map zoom it stays selected only.
  const renameNewBoard = (uid) => {
    if (!uid || disposed) return;
    ctl.select([uid]);
    if (tier !== "detail") return;
    const run = (left) => {
      if (disposed || selection.items.length !== 1 || selection.items[0] !== uid) return;
      itemsR.ensureShell?.(uid);
      if (itemsR.renameBoard?.(uid)) return;
      if (left > 0) timers.frame(() => run(left - 1));
    };
    run(30);
  };
  let openHalo = () => {};
  let closeHalo = () => {};
  let contextLineFor = async () => "";
  let bindInfoHover = () => {};
  const showOffice = (res) => {
    if (disposed || !res) return;
    if (res.toast) toast(res.toast);
    if (Array.isArray(res.uids) && res.uids.length) ctl.select(res.uids);
    if (!res.more || !res.offer || typeof res.continue !== "function") return;
    const next = res.continue;
    chrome.toast.show({
      message: res.offer,
      action: {
        label: res.offer,
        run: () => {
          void Promise.resolve(next()).then(showOffice).catch(() => toast("Could not convert this file"));
        },
      },
    });
  };
  const runOffice = (office, world) => {
    if (!office || !anydocHost) return;
    const point = world || viewCenterWorld();
    void handleOfficeDrop({
      office,
      convert: (bytes, format) => anydocHost.convert(bytes, format),
      fetch: doc.defaultView?.fetch?.bind(doc.defaultView),
      session,
      point,
    }).then(showOffice).catch(() => toast("Could not convert this file"));
  };
  // ------------------------------------------------------------ PXD-9 follow a source
  const pageUidOf = (title) => {
    try { return host?.pageUid?.(title) || null; } catch { return null; }
  };
  // A pasted ((ref)) names a block, and that block is the whole answer.
  const refUidIn = (text) => /^\(\(([\w-]{6,64})\)\)$/.exec(String(text || "").trim())?.[1] || null;
  const blockRow = (uid, meta) => {
    let s = null;
    try { s = host?.blockString?.(uid); } catch { s = null; }
    return typeof s === "string" ? { title: plainText(sourceText(s), 80) || "(empty block)", value: uid, meta } : null;
  };
  // PXD-19: boards (from one listBoards per picker) and their sections (one pull per matching board, on demand).
  const SECTIONS_PULL = "[{(limit :block/children nil) [:block/uid :block/string :block/order :block/props {(limit :block/children nil) [:block/uid :block/string :block/order :block/props]}]}]";
  const boardPick = (owner) => {
    let boards = null;
    const sections = new Map();
    const sectionsOf = (uid) => {
      if (sections.has(uid)) return sections.get(uid);
      const out = [];
      let node = null;
      try { node = host?.pullEntity?.(SECTIONS_PULL, uid) || null; } catch { node = null; }
      const walk = (n, depth) => {
        const kids = Array.isArray(n?.[":block/children"]) ? n[":block/children"].slice() : [];
        kids.sort((x, y) => (Number(x?.[":block/order"]) || 0) - (Number(y?.[":block/order"]) || 0));
        for (const kid of kids) {
          if (readPlexus(kid?.[":block/props"])?.type !== "section") continue;
          out.push({ uid: kid[":block/uid"], title: plainText(sourceText(kid[":block/string"] || ""), 60) || "Section" });
          if (depth < 2) walk(kid, depth + 1);
        }
      };
      walk(node, 1);
      sections.set(uid, out);
      return out;
    };
    pagePicker?.close();
    pagePicker = openPagePicker({
      doc,
      heading: "Mirror a board or section",
      placeholder: "Search boards…",
      hint: "A whole board, or one of its sections",
      none: "Nothing matches",
      search: (text) => {
        if (!boards) {
          try { boards = (host?.listBoards?.() || []).filter((b) => b.uid !== boardUid); } catch { boards = []; }
        }
        const words = String(text || "").trim().toLowerCase();
        const rows = [];
        for (const b of boards) {
          if (rows.length >= 40) break;
          const title = b.title || "Untitled board";
          if (!`${title}\n${b.pageTitle || ""}`.toLowerCase().includes(words)) continue;
          rows.push({ title, value: b.uid, meta: b.pageTitle || "Board" });
          for (const sec of sectionsOf(b.uid)) {
            if (rows.length >= 40) break;
            rows.push({ title: `${title} › ${sec.title}`, value: `${b.uid}/${sec.uid}`, meta: "Section" });
          }
        }
        return rows;
      },
      onPick: async (value) => {
        const [uid, section] = String(value || "").split("/");
        return startFollow("board", uid, owner, section || undefined);
      },
    });
  };
  // `owner`: a section uid (PXD-13), or none for the board.
  const followPick = (what, owner) => {
    if (what === "board") { boardPick(owner); return; }
    const kind = what === "query" ? "query" : what === "refs" ? "refs" : what === "headings" ? "headings" : "block";
    const words = {
      block: { heading: "Follow a block's children", placeholder: "Search blocks and pages…", hint: "Type to search, or paste a ((block ref))" },
      query: { heading: "Follow a query", placeholder: "Search query blocks…", hint: "Type words from the query, or paste its ((block ref))" },
      refs: { heading: "Follow linked references of", placeholder: "Search pages…", hint: "Type to search pages, or paste a ((block ref))" },
      headings: { heading: "Follow a page by headings", placeholder: "Search pages…", hint: "Top-level H1–H3 headings become sections" },
    }[kind];
    pagePicker?.close();
    pagePicker = openPagePicker({
      doc,
      ...words,
      none: "Nothing matches",
      search: (text) => {
        const rows = [];
        const fits = (uid) => kind !== "query" || isQueryString(host?.blockString?.(uid) || "");
        const pasted = kind === "headings" ? null : refUidIn(text);
        if (pasted) {
          const row = blockRow(pasted, "Block");
          if (row && fits(pasted)) rows.push(row);
          return rows;
        }
        // A bare 9-character word may be a block uid or just a word ("Inventory"): the block it names comes first, and
        // the search runs either way.
        const word = String(text || "").trim();
        const bare = kind !== "headings" && /^[\w-]{9}$/.test(word) && fits(word) ? blockRow(word, "Block") : null;
        if (bare) rows.push(bare);
        if (kind !== "query") {
          for (const p of host?.searchPages?.(text, kind === "refs" || kind === "headings" ? 30 : 10) || []) rows.push({ title: p.title, value: p.uid || p.title, meta: "Page" });
        }
        if (kind !== "refs" && kind !== "headings") {
          for (const r of host?.searchBlocks?.(text, 40) || []) {
            if (r.uid === boardUid || r.uid === owner || (bare && r.uid === word)) continue;
            const isQ = isQueryString(r.string);
            if (kind === "query" ? !isQ : isQ) continue;
            rows.push({ title: plainText(sourceText(r.string), 80) || "(empty block)", value: r.uid, meta: r.pageTitle });
            if (rows.length >= 40) break;
          }
        }
        return rows;
      },
      onPick: async (value) => {
        const uid = kind === "headings" ? pageUidOf(value) || value : /^[\w-]{1,64}$/.test(value) && host?.blockString?.(value) != null ? value : pageUidOf(value) || value;
        return startFollow(kind, uid, owner);
      },
    });
  };
  // PXD-15: days to follow from the picker's text (blank or not a number: the default), and the four rows it offers.
  const journalPick = () => {
    pagePicker?.close();
    pagePicker = openPagePicker({
      doc,
      heading: "Follow journals",
      placeholder: "Days to follow (default 7)",
      hint: "Type a number of days, or pick this week",
      none: "Nothing matches",
      initial: true,
      search: (text) => {
        const typed = Math.floor(Number(/\d+/.exec(String(text || ""))?.[0]));
        const days = Number.isFinite(typed) ? Math.min(JOURNAL_MAX_DAYS, Math.max(1, typed)) : JOURNAL_DEFAULT_DAYS;
        const uid = journalUid({ days });
        return [
          { title: `Last ${days} days`, value: uid },
          { title: `Last ${days} days, one column per day`, value: `${uid}|columns` },
          { title: "This week", value: "week" },
          { title: "This week, one column per day", value: "week|columns" },
        ];
      },
      onPick: async (value) => {
        const [uid, mode] = String(value).split("|");
        return startFollow("journals", uid, null, undefined, { columns: mode === "columns" });
      },
    });
  };
  // `section`: PXD-19, the section of the board a "board" source mirrors.
  const startFollow = async (kind, uid, owner, section, opts = {}) => {
    if (!uid) return false;
    const refusal = session.mirrorRefusalOf?.({ kind, uid, section }) || "";
    if (refusal === "cycle" || refusal === "self") {
      toast(FOLLOW_REASONS[refusal]);
      return true;
    }
    const args = { kind, uid, ...(owner ? { owner } : {}), ...(section ? { section } : {}), ...opts };
    const ok = await session.followSource?.(args);
    if (disposed) return false;
    const why = ok ? null : session.followRefusal?.() || null;
    if (ok) {
      followCtl?.open?.(owner);
      toast(kind === "inbox" ? "Following this board's Inbox. New daily-note blocks wait under Arrivals until you place them." : "Following. New items wait in the tray until you place them.");
    } else if (why?.reason === "taken") toast(`Already followed by ${why.by}`);
    else if (why?.reason === "cap") toast(followCapText());
    else if (!owner && session.followState?.()?.pointer?.uid === uid) followCtl?.open?.();
    else if (owner && why?.reason === "unchanged") followCtl?.open?.(owner);
    else toast("Couldn't follow that source");
    return true;
  };
  const followTargetOf = (item, what) => {
    if (!item) return null;
    if (what === "query") return isQueryString(item.string) ? item.uid : item.target?.kind === "block" ? item.target.uid : null;
    if (item.target?.kind === "page") return item.target.uid || pageUidOf(item.target.title);
    if (item.target?.kind === "block" && item.target.uid) return item.target.uid;
    return item.uid;
  };
  const runFollow = (arg, item) => {
    const state = followCtl?.menuState?.() || {};
    switch (arg) {
      case "pick-block": followPick("block"); break;
      case "pick-query": followPick("query"); break;
      case "pick-refs": followPick("refs"); break;
      case "pick-journals": journalPick(); break;
      case "pick-headings": followPick("headings"); break;
      case "pick-board": followPick("board"); break;
      case "text": {
        const uid = textSourceUid(board()?.string || "");
        if (uid) void startFollow(isQueryString(host?.blockString?.(uid) || "") ? "query" : "block", uid);
        break;
      }
      case "this": void startFollow("block", followTargetOf(item, "block")); break;
      case "this-query": void startFollow("query", followTargetOf(item, "query")); break;
      case "this-refs": void startFollow("refs", followTargetOf(item, "refs")); break;
      case "this-headings": void startFollow("headings", followTargetOf(item, "refs")); break;
      case "this-board": if (item?.kind === "board") void startFollow("board", item.uid); break;
      case "inbox": void startFollow("inbox", boardUid); break;
      case "show": followCtl?.open?.(); break;
      case "tree": void session.setFollowTree?.(!state.tree); break;
      case "columns": void session.setFollowColumns?.(!state.columns); break;
      case "stop":
        void Promise.resolve(session.stopFollowing?.()).then((ok) => { if (ok && !disposed) toast("Stopped following. The cards stay on the board."); });
        break;
      case "dismiss": if (item) void session.dismissLeft?.([item.uid]); break;
      case "remove": if (item) void session.removeFollowed?.([item.uid]); break;
      default: break;
    }
  };
  // PXD-13: a section's own source. The section is the owner; its cards land inside its frame.
  const runFollowSection = (arg, item) => {
    if (item?.type !== "section") return;
    const owner = item.uid;
    const state = followCtl?.sectionMenuState?.(owner) || {};
    switch (arg) {
      case "pick-block": followPick("block", owner); break;
      case "pick-query": followPick("query", owner); break;
      case "pick-refs": followPick("refs", owner); break;
      case "pick-board": followPick("board", owner); break;
      case "show": followCtl?.open?.(owner); break;
      case "tree": void session.setFollowTree?.(!state.tree, owner); break;
      case "stop":
        void Promise.resolve(session.stopFollowing?.(owner)).then((ok) => { if (ok && !disposed) toast("Stopped following. The cards stay in the section."); });
        break;
      default: break;
    }
  };

  const onMenuPick = (id) => {
    const b = board();
    if (!b || disposed) return;
    ctl.flush?.();
    const mc = menuCtx || { kind: "canvas", uid: null, world: viewCenterWorld(), selection: [] };
    const world = mc.world || viewCenterWorld();
    const uids = mc.kind === "multi" ? selection.items.slice() : mc.uid && b.items.has(mc.uid) ? [mc.uid] : selection.items.slice();
    const item = uids.length === 1 ? b.items.get(uids[0]) ?? null : null;
    const edgeUid = mc.kind === "edge" ? mc.uid : selection.edge;
    const at = id.indexOf(":");
    const head = at < 0 ? id : id.slice(0, at);
    const arg = at < 0 ? null : id.slice(at + 1);
    switch (head) {
      case "status": {
        const name = arg === "remove" ? null : arg;
        const targets = uids.map((u) => b.items.get(u)).filter(isTaskItem).map(taskUidOf).filter(Boolean);
        if (!targets.length) break;
        if (targets.length === 1) {
          void setStatusOf(targets[0], name).then((res) => {
            if (res && res.status !== "updated" && res.status !== "unchanged") toast(`Status not changed: ${res.reason || res.status}`);
          });
        } else {
          const capped = targets.length > 45;
          void applyStatusPicks(targets, name, setStatusOf, null, (m) => toast(m?.message || String(m)))
            .then((res) => toast(`Status ${name ? `set to ${name}` : "removed"} on ${res.applied - res.rejected.length} cards${capped ? " (first 45 of the selection)" : ""}`));
        }
        break;
      }
      case "region-go":
      case "region-copy":
      case "region-rename":
      case "region-delete": {
        const region = imageRegionRows(item?.content).find((row) => row.uid === arg);
        if (head === "region-go") {
          if (region && item) view.applyShow({ kind: "img", f: region.f, cardUid: item.uid });
          break;
        }
        if (head === "region-copy") {
          if (arg) copyText(`((${arg}))`, "Reference copied");
          break;
        }
        if (head === "region-rename") {
          if (!region || !arg) break;
          askView({
            caption: region.caption,
            showCopy: false,
            dialogLabel: "Rename region",
            onSave: ({ caption }) => {
              let current = "";
              try { current = host?.blockString?.(arg) || ""; } catch { current = ""; }
              const next = renameRegionCaption(current, caption);
              if (!next || next === current || typeof host?.updateString !== "function") return;
              Promise.resolve(host.updateString(arg, next)).catch(() => { if (!disposed) toast("Couldn't rename the region"); });
            },
          });
          break;
        }
        if (!arg) break;
        let count = null;
        try {
          const raw = host?.q?.("[:find (count ?b) :in $ ?u :where [?r :block/uid ?u] [?b :block/refs ?r]]", arg);
          count = regionRefCount(raw);
        } catch { count = null; }
        const edgeRefs = [...(board()?.edges.values() || [])].filter((edge) => edge.fromBlock === arg || edge.toBlock === arg).length;
        const others = count == null ? null : Math.max(0, count - edgeRefs);
        const copy = regionDeleteCopy(others);
        if (copy == null) break;
        const remove = () => { void session.deleteRegion?.(arg); };
        if (!copy) { remove(); break; }
        closeRegionDelete();
        regionDelete = openRegionDeleteDialog(doc, {
          message: copy,
          onDelete: () => { closeRegionDelete(); remove(); },
          onOpen: () => { try { host?.openInSidebar?.(arg, "mentions"); } catch { /* sidebar missing */ } },
          onCancel: () => closeRegionDelete(),
        });
        root.append(regionDelete.el);
        regionDelete.focus?.();
        break;
      }
      case "new-card": void createAt("card", world); break;
      case "new-task": void createAt("task", world); break;
      case "make-task": if (item && item.type === "card" && item.kind === "note" && !isTaskString(item.string)) void makeTask(item.uid, item.string); break;
      case "new-text": void createAt("text", world); break;
      case "new-sticky": void createAt("sticky", world); break;
      case "new-shape": if (arg) void createShapeFromMenu(arg, world); break;
      case "new-mind-map":
        Promise.resolve(session.createMindMapAt?.({ point: { x: world.x, y: world.y } }))
          .then((uid) => { if (typeof uid === "string" && uid && !disposed) { freshItems.add(uid); ctl.select([uid]); void enterEdit(uid); } })
          .catch(() => {});
        break;
      case "new-section": {
        const d = DEFAULT_SIZES.section;
        Promise.resolve(session.createSection?.({ rect: { x: world.x - d.w / 2, y: world.y - d.h / 2, w: d.w, h: d.h } })).then((uid) => { if (uid && !disposed) ctl.select([uid]); }).catch(() => {});
        break;
      }
      case "new-lane-h":
      case "new-lane-v": {
        const vertical = head === "new-lane-v";
        const d = vertical ? LANE_SIZE.vertical : LANE_SIZE.horizontal;
        Promise.resolve(session.createSection?.({
          rect: { x: world.x - d.w / 2, y: world.y - d.h / 2, w: d.w, h: d.h },
          title: "Lane",
          look: "lane",
          axis: vertical ? "vertical" : "horizontal",
        })).then((uid) => { if (uid && !disposed) ctl.select([uid]); }).catch(() => {});
        break;
      }
      case "prop-chip":
        if (arg) {
          const was = b.chips || [];
          void Promise.resolve(session.toggleBoardChip?.(arg)).then((ok) => {
            if (disposed || ok !== false) return;
            toast(!was.includes(arg) && was.length >= PROP_CHIPS_CAP ? `Up to ${PROP_CHIPS_CAP} card properties` : "This board can't store card properties");
          }).catch(() => {});
        }
        break;
      case "prop-chip-clear":
        void Promise.resolve(session.setBoardChips?.([])).then((ok) => { if (ok === false && !disposed) toast("This board can't store card properties"); }).catch(() => {});
        break;
      case "lane-attr":
        if (item?.look === "lane" && arg) void session.bindLane?.(item.uid, arg);
        break;
      case "lane-stop":
        if (item?.look === "lane") void session.unbindLane?.(item.uid);
        break;
      case "lane-add":
        if (item?.look === "lane" && item.laneAttr) void session.addLaneValues?.(item.uid);
        break;
      case "lane-pull": {
        if (item?.look !== "lane" || !item.laneAttr) break;
        const name = item.laneAttr;
        Promise.resolve(session.pullLaneSource?.(item.uid)).then((res) => {
          if (disposed) return;
          if (res?.placed > 0) toast(`Placed ${res.placed} of ${res.total} blocks with ${name}::`);
          else toast(`No more blocks with ${name}::`);
        }).catch(() => {});
        break;
      }
      case "new-board": {
        const d = DEFAULT_BOARD_CARD;
        Promise.resolve(session.createBoard?.({ rect: { x: world.x - d.w / 2, y: world.y - d.h / 2, w: d.w, h: d.h } })).then((uid) => { if (uid && !disposed) renameNewBoard(uid); }).catch(() => {});
        break;
      }
      case "new-drawing": {
        const d = DEFAULT_SIZES.card;
        Promise.resolve(session.createDrawing?.({ x: world.x - d.w / 2, y: world.y - d.h / 2 })).then((uid) => { if (uid && !disposed) ctl.select([uid]); }).catch(() => {});
        break;
      }
      case "new-table": {
        const d = TABLE_SIZE;
        Promise.resolve(session.createTable?.({ x: world.x - d.w / 2, y: world.y - d.h / 2, w: d.w, h: d.h })).then((uid) => { if (uid && !disposed) { freshItems.add(uid); ctl.select([uid]); } }).catch(() => {});
        break;
      }
      case "template": {
        const d = DEFAULT_BOARD_CARD;
        const rect = { x: world.x - d.w / 2, y: world.y - d.h / 2, w: d.w, h: d.h };
        Promise.resolve(session.insertTemplate?.(arg, rect)).then((uid) => { if (uid && !disposed) ctl.select([uid]); }).catch(() => {});
        break;
      }
      case "export-canvas": void view.exportCanvas({ download: true }); break;
      // R6 F1b D3: the board's own route (its zoomed block). A board on the surface has no URL of its own on screen.
      case "copy-board-link": {
        const link = boardLink({ graph, boardUid, origin: win?.location?.href || "" });
        if (link) copyText(link, "Link copied");
        break;
      }
      case "import-canvas": {
        const input = doc.createElement("input");
        input.type = "file";
        input.accept = ".canvas,.json,application/json";
        input.style.display = "none";
        const done = () => input.remove();
        input.addEventListener("cancel", done);
        input.addEventListener("change", () => {
          const file = input.files?.[0];
          if (!file || disposed) { done(); return; }
          const d = DEFAULT_BOARD_CARD;
          const rect = { x: world.x - d.w / 2, y: world.y - d.h / 2, w: d.w, h: d.h };
          Promise.resolve(file.text())
            .then((text) => (disposed ? null : session.importCanvas?.(text, rect, file.name)))
            .then((uid) => { if (uid && !disposed) ctl.select([uid]); })
            .catch(() => {})
            .finally(done);
        });
        doc.body.append(input);
        input.click();
        break;
      }
      case "save-template":
        Promise.resolve(session.saveAsTemplate?.()).catch(() => {});
        break;
      case "save-snapshot":
        Promise.resolve(session.saveSnapshot?.()).catch(() => {});
        break;
      case "snapshot": {
        const snap = b.snapshots?.find((item) => item.uid === arg);
        const title = snap?.title || "this snapshot";
        chrome.toast.show({
          message: `Restore ${title}? Layouts are rewritten in groups of 45.`,
          action: { label: "Restore", run: () => { void session.restoreSnapshot?.(arg); } },
        });
        break;
      }
      case "delete-snapshot":
        Promise.resolve(session.deleteSnapshot?.(arg)).catch(() => {});
        break;
      case "save-view":
        saveCameraView();
        break;
      case "save-view-selection":
        saveSelectionView(uids);
        break;
      case "paste": void pasteFromMenu(world, false); break;
      case "paste-clone": void pasteFromMenu(world, true); break;
      case "select-all": ctl.select([...b.items.keys()]); break;
      case "fit-all": fitAll(); break;
      case "fold-all": void session.collapseAll?.(true); break;
      case "unfold-all": void session.collapseAll?.(false); break;
      case "add-today": addDaily([new Date()], world); break;
      case "add-yesterday": { const d = new Date(); addDaily([new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1)], world); break; }
      case "add-page": addPage(world); break;
      case "new-shortcut": addShortcut(world); break;
      case "new-chat": openBoardChat(); break;
      case "upload-files": pickUploadFiles(mc.kind === "canvas" && menuCtx ? { at: world } : { toolbar: true }); break;
      case "add-week": addDaily(weekDates(), world); break;
      case "pick-day": openCalendar({ at: mc.kind === "canvas" && menuCtx ? world : null, day: true }); break;
      case "add-calendar": openCalendar({ at: mc.kind === "canvas" && menuCtx ? world : null }); break;
      case "background": chrome.popover.open(); break;
      case "bar-table": setTable(!tableMode); break;
      case "bar-kanban": setKanban(!kanbanMode); break;
      case "bar-gallery": setGallery(!galleryMode); break;
      case "study-board": openStudy(); break;
      case "open-gallery-section": if (item?.type === "section") setGallery(true, { scope: "section", sectionUid: item.uid }); break;
      case "open-gallery-query": if (item) setGallery(true, { scope: "query", queryCardUid: item.uid, queryUids: queryCardResultUids(item.uid) }); break;
      case "bar-lens": toggleLens(); break;
      case "bar-focus": toggleFocus(); break;
      case "bar-present": startPresent(); break;
      case "ref-arrows": toggleRefArrows(); break;
      case "dock": void session.setBoardBackground?.({ dock: arg === "default" ? null : arg }); break;
      case "bg-image": {
        void (async () => {
          let text = "";
          try { text = await globalThis.navigator?.clipboard?.readText?.() || ""; } catch { text = ""; }
          const ok = await session.setBoardBackground?.({ bgImage: text.trim() });
          if (!disposed && !ok) toast("Copy an https image URL first");
        })();
        break;
      }
      case "gallery":
      case "timeline":
      case "graph":
        if (tableMode) setTable(false);
        if (kanbanMode) setKanban(false);
        if (galleryMode) setGallery(false);
        laterCtl.open(head);
        break;
      case "print": {
        const sheet = mountPrintSheet(doc, b);
        root.append(sheet);
        root.classList.add("pxd-root--print");
        try { win?.print?.(); } catch { /* the dialog is optional */ }
        sheet.remove();
        root.classList.remove("pxd-root--print");
        break;
      }
      case "highlights": {
        const on = !root.hasAttribute("data-pxd-highlights");
        setRootFlag("highlights", on);
        for (const card of b.items.values()) {
          const shell = itemsR.shellOf(card.uid);
          if (!shell) continue;
          shell.classList.toggle("pxd-has-highlight", on && highlightHits(card.string).length > 0);
        }
        break;
      }
      case "apply-template": if (item) void session.applyCardTemplate?.(item.uid, ATTRIBUTE_TEMPLATE); break;
      case "version-peek": {
        if (!versionPeekRequest(host?.api)) toast("Roam does not expose block history");
        else toast("Block history is available on this host");
        break;
      }
      case "date-source": {
        if (arg === "attribute" || arg === "first" || arg === "last") dateMode = arg;
        break;
      }
      case "layout-dates": {
        if (!item || item.type !== "section") break;
        const write = (rows) => {
          void session.layoutByDate?.(item.uid, { mode: dateMode, rows: aliasTimelineRows(rows) });
        };
        if (dateMode === "attribute" || (timelineRows && timelineCacheUid === b.uid)) write(timelineRows || []);
        else void loadTimelineRows().then((rows) => { if (!disposed) write(rows); });
        break;
      }
      case "changed-since": {
        const fx = changedToggle(changedOn, panel.isOpen?.() ? panel.currentTab?.() : "");
        changedOn = fx.on;
        refreshChanged();
        if (fx.open) panel.open("changed");
        if (fx.close) panel.close();
        break;
      }
      case "comment": {
        const target = commentTargetUid(item);
        if (!target || !item) break;
        askView({
          caption: "",
          showCopy: false,
          dialogLabel: "Comment",
          onSave: ({ caption }) => {
            const text = String(caption || "").trim();
            if (!text) return;
            Promise.resolve(host.addComment(target, text)).then((res) => {
              if (disposed || !res) return;
              badgeCache.delete(badgeKeyOf(item));
              refreshBadges();
              host.openCommentThread?.(res.anchorUid);
            }).catch(() => { if (!disposed) toast("Could not add the comment"); });
          },
        });
        break;
      }
      case "lens-strength": {
        strengthOn = !strengthOn;
        void refreshStrength();
        break;
      }
      case "lens-dust": {
        const next = arg && arg !== "off" ? arg : "off";
        dustPeriod = next === "6 months" || next === "1 year" || next === "2 years" || next === "off" ? next : "off";
        void refreshDust();
        break;
      }
      case "focus-timer": {
        if (item?.type === "section") void session.setSectionLook?.(item.uid, "timer");
        stopTimer();
        timerState = { remainingMs: FOCUS_MS, running: true, endsAt: Date.now() + FOCUS_MS };
        timerHud = el("div", "pxd-timer pxd-chrome", root);
        paintTimer();
        armTimer();
        break;
      }
      case "group-connect": {
        const pair = sectionPair(uids, (id) => b.items.get(id));
        if (pair) void session.addEdge?.({ from: pair[0], to: pair[1] });
        break;
      }
      case "add-bend": {
        if (!edgeUid) break;
        const edge = b.edges.get(edgeUid);
        const a = rects().get(edge?.from);
        const c = rects().get(edge?.to);
        if (!edge || !a || !c) break;
        const mid = {
          x: (a.x + a.w / 2 + c.x + c.w / 2) / 2,
          y: (a.y + a.h / 2 + c.y + c.h / 2) / 2 - 48,
        };
        void session.updateEdge?.(edgeUid, { via: [...(edge.via || []), mid] });
        break;
      }
      case "clear-bends": if (edgeUid) void session.updateEdge?.(edgeUid, { via: [] }); break;
      case "export-svg": void view.exportSvg({ download: true }); break;
      case "keep-picture": void (b?.pictureUid ? removePicture() : savePicture({ turnOn: true })); break;
      case "refresh-picture": void savePicture({ turnOn: false }); break;
      case "export-png": void exportPng(); break;
      case "copy-png": {
        let ids = uids;
        if ((!ids || !ids.length) && mc.kind === "edge" && edgeUid) {
          const edge = b.edges.get(edgeUid);
          if (edge) ids = [edge.from, edge.to];
        }
        void copySelectionPng(ids);
        break;
      }
      case "copy-outline": void view.copyOutline(); break;
      case "copy-refs": void view.copyRefOutline(); break;
      case "plexus-commands": onOpenCommands?.(); break;
      case "open-outline": openBoardOutline(); break;
      case "edit": if (item) { if (item.kind === "board") itemsR.renameBoard(item.uid); else void enterEdit(item.uid); } break;
      case "open":
        if (item?.kind === "pdf") { try { itemsR.openPdf?.(item.uid); } catch { /* host */ } break; }
        openItem(item);
        break;
      case "open-own-page": openOwnPage(item); break;
      case "open-sidebar": openItemInSidebar(item); break;
      case "add-to-desk": void addItemToDesk(item); break;
      case "read-epub":
      case "open-in-book": {
        const st = epubStateOf(item);
        if (st) openEpub(st, item);
        break;
      }
      case "read-inline": {
        if (!item || item.kind !== "pdf") break;
        if (itemsR.inlineUid?.() === item.uid) itemsR.closeInline?.();
        else itemsR.readInline?.(item.uid);
        break;
      }
      case "parse-pdf": {
        if (!item || item.kind !== "pdf") break;
        try { itemsR.openPdf?.(item.uid); } catch { /* host */ }
        try { ensureReadPane().parse?.(); } catch { /* pane */ }
        break;
      }
      case "print-poster": openPosterPrint(); break;
      case "lift-photo": void liftBoardPhoto(); break;
      case "lift-pdf": if (item?.kind === "pdf") void liftPdfPhoto(pdfBlockUid(item)); break;
      case "lift-image": if (item?.kind === "image") void liftImageCard(item); break;
      case "lift-ink": showLiftInk(!liftInkShown()); break;
      case "hl-actions": openHlEditor(); break;
      case "hl-run": void runHlOnSelection(selection.items.length > 1 ? selection.items.slice() : [item?.uid].filter(Boolean)); break;
      case "print-pdf": if (item?.kind === "pdf") openPdfPrint(pdfBlockUid(item), pdfSourceOfItem(item)); break;
      case "print-text": openTextPrint(textPrintSpec(item)); break;
      case "web-read": if (isWebItem(item)) {
        if (readPane?.isOpen?.()) readPane.close?.({ notify: true });
        if (epubPane?.isOpen?.()) epubPane.close?.();
        if (videoPane?.isOpen?.()) videoPane.close?.();
        void ensureWebReader()?.open(item.uid);
      } break;
      case "web-fetch": if (isWebItem(item)) void ensureWebReader()?.fetch(item.uid); break;
      case "convert-office": {
        const office = menuContext("card", item?.uid).officeFile;
        if (office) runOffice(office, world);
        break;
      }
      case "open-parsed": {
        if (!item || item.kind !== "pdf") break;
        try { itemsR.openPdf?.(item.uid); } catch { /* host */ }
        try { ensureReadPane().showParsed?.(); } catch { /* pane */ }
        break;
      }
      case "add-to-ask": {
        if (item?.kind === "image") { addImageToBasket(item); break; }
        if (item?.kind === "highlight") { void askHighlight(item.target?.uid, { basket: true }); break; }
        if (!item || item.kind !== "pdf") break;
        void addParsedToBasket({ pdfUid: item.uid, url: pdfUrlOf(item.uid), wholeDoc: true });
        break;
      }
      case "ask-ai": {
        if (item?.kind === "image") { askAboutImageCard(item); break; }
        if (item?.kind === "highlight") { void askHighlight(item.target?.uid); break; }
        if (!item || item.kind !== "pdf") break;
        void askAboutParsed({ pdfUid: item.uid, url: pdfUrlOf(item.uid), wholeDoc: true });
        break;
      }
      case "hl-open": if (item) openHighlightAs(item, arg); break;
      case "open-compass": {
        if (!item) break;
        const api = globalThis.RoamCompass || globalThis.window?.RoamCompass || null;
        if (typeof api?.open !== "function") break;
        let uid = null;
        if (item.target?.kind === "page") uid = host?.pageUid?.(item.target.title) || null;
        else if (item.target?.kind === "block") uid = item.target.uid || null;
        else uid = item.uid || null;
        if (uid) api.open(uid);
        break;
      }
      case "expand-compass": {
        if (!item) break;
        const api = globalThis.RoamCompass || globalThis.window?.RoamCompass || null;
        if (!(Number(api?.apiVersion) >= 2) || typeof api?.neighborhood !== "function") break;
        const target = compassExpandTarget(item);
        if (!target) break;
        void (async () => {
          let uid = target.uid || null;
          if (!uid && target.kind === "page") {
            try { uid = host?.pageUid?.(target.title) || null; } catch { uid = null; }
          }
          const nothing = () => { if (!disposed) toast("Compass found nothing connected to this card."); };
          if (!uid) { nothing(); return; }
          let hood = null;
          try { hood = api.neighborhood(uid); } catch { hood = null; }
          if (!hood || hood.missing) { nothing(); return; }
          const b = board();
          if (!b) return;
          const live = rects();
          const anchorRect = live.get(item.uid);
          const anchor = anchorRect || { x: item.x, y: item.y, w: item.w, h: item.h };
          const occupied = [];
          for (const it of b.items.values()) {
            if (it.type === "section") continue;
            const r = live.get(it.uid);
            if (r) occupied.push(r);
          }
          const cards = planCompassExpand({
            anchor: { ...anchor, uid: item.uid },
            nodes: hood.nodes,
            items: b.items.values(),
            occupied,
          });
          if (!cards.length) { nothing(); return; }
          let n = 0;
          try {
            const ids = await writeCompassExpand(session, item.uid, cards);
            n = Array.isArray(ids) ? ids.length : 0;
          } catch {
            if (!disposed) toast("Couldn't add cards from Compass");
            return;
          }
          if (disposed) return;
          if (!n) nothing();
          else toast(`Added ${n} ${n === 1 ? "card" : "cards"} from Compass.`, true);
        })();
        break;
      }
      case "annotate-drawing": {
        if (!item || item.kind !== "image") break;
        const api = globalThis.RoamPlexus || globalThis.window?.RoamPlexus || null;
        if (typeof api?.create !== "function") break;
        const live = rects().get(item.uid);
        const plan = annotatePlan({
          uid: item.uid,
          x: live?.x ?? item.x,
          y: live?.y ?? item.y,
          w: live?.w ?? item.w,
          h: live?.h ?? item.h,
        }, boardUid);
        // Create the drawing, then the ref card and the edge as one undo group. open only — never whenOpen.
        void (async () => {
          let made = null;
          try { made = await api.create(plan.create); } catch { return; }
          if (disposed) return;
          const drawingUid = typeof made === "string" ? made : made?.uid || null;
          const ref = drawingRefString(drawingUid);
          if (!drawingUid || !ref) return;
          const link = async () => {
            const placed = await Promise.resolve(session.addRefCards?.([{
              string: ref,
              x: plan.card.x,
              y: plan.card.y,
              w: plan.card.w,
              h: plan.card.h,
            }]));
            if (disposed) return;
            const refUid = Array.isArray(placed) ? placed[0] : placed || null;
            if (refUid) await Promise.resolve(session.addEdge?.({ from: refUid, to: plan.edge.to, label: plan.edge.label }));
          };
          await (host?.group ? host.group(link) : link());
          if (disposed) return;
          // openBlock leaves the board, so the board toast goes with it. Pin one on the page first.
          pinAnnotateToast(doc);
          toast("Drop the image into the drawing");
          if (typeof api.open === "function") api.open(drawingUid);
        })();
        break;
      }
      case "refresh-ink-snapshot":
        if (isInkItem(item)) {
          cancelInkSnapshot(item.uid);
          void captureInkSnapshot(item.uid, { fold: false, manual: true });
        }
        break;
      case "ink-to-drawing":
        if (item?.ink) {
          cancelInkSnapshot(item.uid);
          void session.inkToDrawing?.(item.uid);
        }
        break;
      case "open-video": {
        const vid = videoUidOfItem(item);
        let own = item?.string || "";
        if (item?.kind === "block" && item.target?.uid) { try { own = host?.blockString?.(item.target.uid) || ""; } catch { own = ""; } }
        const ts = parseVideoTimestamp(own);
        if (vid) openVideo(vid, { seconds: ts && ts.videoUid === vid ? ts.seconds : null });
        break;
      }
      case "copy": doCopy(uids); break;
      case "copy-ref": if (item) copyText(`((${item.uid}))`, "Reference copied"); break;
      case "copy-link": {
        if (!item) break;
        let pageUid = "";
        try { pageUid = host?.blockPageUid?.(boardUid) || ""; } catch { pageUid = ""; }
        if (!pageUid) pageUid = pageUidFromHash(win?.location?.hash || "");
        copyText(copyLinkText(item, { graph, pageUid }), "Link copied");
        break;
      }
      case "duplicate": duplicate(uids); break;
      case "duplicate-ref": duplicate(uids, { asRef: true }); break;
      case "color": {
        const target = mc.kind === "edge" && edgeUid ? [edgeUid] : uids;
        if (target.length) {
          const inks = mc.kind === "edge" ? [] : target.filter((u) => isInkItem(board()?.items.get(u)));
          void snapshotInksAfter(inks, () => session.setColor?.(target, arg === "none" ? null : arg));
        }
        break;
      }
      case "show-as-card": if (item) void session.setLook?.(item.uid, "card"); break;
      case "show-as-block": if (item) void session.setLook?.(item.uid, "block"); break;
      case "fold": setFolded(uids, true); break;
      case "unfold": setFolded(uids, false); break;
      case "fit-height": if (mc.kind === "multi") fitHeight(uids); else if (item) fitHeight(item.uid); break;
      case "reset-size": void session.resetSize?.(uids); break;
      case "pin": void session.setPinned?.(uids, true); break;
      case "unpin": void session.setPinned?.(uids, false); break;
      case "lock-board": void session.setBoardLocked?.(true); break;
      case "unlock-board": void session.setBoardLocked?.(false); break;
      case "lock-item": void session.setItemsLocked?.(uids, true); break;
      case "unlock-item": void session.setItemsLocked?.(uids, false); break;
      case "focus-blocks": if (item) openCardFocus(item); break;
      case "mind-map": if (item) expandOutline(item.uid); break;
      case "mind-show": if (item) void session.toggleMindMap?.(item.uid); break;
      case "mind-rotate": if (item?.mind) void session.setMind?.(item.uid, { dir: item.mind.dir === "down" ? "right" : "down" }); break;
      case "mind-copy-branch": {
        const text = item?.mind ? session.mindBranchText?.(mc.rowUid || mindSel?.node || item.uid) : "";
        if (text) copyText(text, "Branch copied as outline");
        break;
      }
      case "mind-delete-keep": {
        const node = mc.rowUid || mindSel?.node || "";
        if (item?.mind && node && node !== item.uid) void runMindAction({ action: "delete-keep-children" }, item.uid, node);
        break;
      }
      case "mind-to-cards": if (item?.mind) { setMindSel("", ""); void session.mindToCards?.(item.uid); } break;
      case "spread-children": if (item) spreadChildren(item.uid); break;
      case "show-clipping": if (item) void showHighlightAsClipping(item); break;
      case "show-highlight": if (item) void session.showAsHighlight?.(item.uid); break;
      case "set-highlight-extent": if (item) void setHighlightExtent(item); break;
      case "extract-highlights": if (item) extractCardHighlights(item, mc.rowUid || null); break;
      case "connect-from-row":
        if (item && mc.rowUid) {
          itemsR.hideRowPort?.();
          const at = mc.world || (() => { const r = rects().get(item.uid); return r ? { x: r.x + r.w, y: r.y + r.h / 2 } : world; })();
          if (ctl.startRowConnect?.(item.uid, mc.rowUid, at, "right", lastPointer ? { x: lastPointer.x - (rootRect.left || 0), y: lastPointer.y - (rootRect.top || 0) } : null)) armCapture();
        }
        break;
      case "tear-off-row":
      case "tear-off-row-alt": if (item && mc.rowUid) tearOffRow(item, mc.rowUid, head === "tear-off-row-alt"); break;
      case "neighbors": {
        if (!item || !arg) break;
        let titles = [];
        try { titles = host?.neighborPages?.(item, arg, { boardUid }) || []; } catch { titles = []; }
        const have = [];
        for (const other of b.items.values()) {
          if (other.target?.kind === "page" && other.target.title) have.push(other.target.title);
        }
        const list = neighborLayout(rects().get(item.uid), titles, { skip: have });
        if (!list.length) { toast("No pages to add"); break; }
        const made = session.addRefCards?.(list);
        Promise.resolve(made).then((ids) => {
          if (disposed) return;
          if (Array.isArray(ids) && ids.length) ctl.select(ids);
          toast(`Added ${list.length} ${list.length === 1 ? "page" : "pages"}`, true);
        }).catch(() => {});
        break;
      }
      case "linked-cards": {
        if (!item || !LINKED_CARD_MODES.includes(arg)) break;
        let refs = [];
        try { refs = host?.linkedRefBlocks?.(item, { boardUid }) || []; } catch { refs = []; }
        if (!refs.length) { toast("No linked references to add"); break; }
        Promise.resolve(session.addLinkedRefCards?.(item.uid, refs, arg)).then((res) => {
          if (disposed || !res) return;
          if (!res.added) { toast("Every linked reference is already on the board"); return; }
          if (Array.isArray(res.ids) && res.ids.length) ctl.select(res.ids);
          toast(linkedCardsMessage(res), true);
        }).catch(() => {});
        break;
      }
      case "query-filter": {
        if (!item) break;
        if (filterCard === item.uid) { filterCtl?.stop(); break; }
        const queryUid = filterQueryUid(item, (uid) => host?.blockString?.(uid));
        if (!queryUid) { toast("This card holds no query"); break; }
        filterCtl?.start({ queryUid, cardUid: item.uid });
        break;
      }
      case "query-filter-stop": filterCtl?.stop(); break;
      case "query-results": {
        if (!item) break;
        const sourceUid = isQueryString(item.string) ? item.uid : (item.target?.kind === "block" ? item.target.uid : item.uid);
        const live = root.querySelector?.(`[data-uid="${item.uid}"] .pxd-item__query .pxd-rs__live`);
        const list = queryResultLayout(rects().get(item.uid), queryResultUids(live, sourceUid));
        if (!list.length) { toast("No results in this query"); break; }
        const made = session.addRefCards?.(list);
        Promise.resolve(made).then((ids) => {
          if (disposed) return;
          if (Array.isArray(ids) && ids.length) ctl.select(ids);
          toast(`Added ${list.length} ${list.length === 1 ? "card" : "cards"} from the query`, true);
        }).catch(() => {});
        break;
      }
      case "mind-dir": if (item && arg) expandOutline(item.uid, { direction: arg }); break;
      case "mind-space": if (item && arg) expandOutline(item.uid, { spacing: arg }); break;
      case "mind-depth": if (item && arg) expandOutline(item.uid, { depth: Number(arg) }); break;
      case "mind-refs": if (item && arg) expandOutline(item.uid, { includeRefs: arg !== "skip" }); break;
      case "mind-color": if (item && arg) expandOutline(item.uid, { colorBranches: arg === "on" }); break;
      case "send-to": startSendTo(uids); break;
      case "related": panel.open("related"); break;
      case "find-related": if (item) findRelatedFor(item); break;
      case "context": {
        const sub = edgeUid ? b.edges.get(edgeUid) : item;
        if (sub && sub.type !== "section") openHalo(sub);
        break;
      }
      case "delete": case "delete-frame": ctl.deleteSelection(false); break;
      case "delete-contents": ctl.deleteSelection(true); break;
      case "rename": if (item) itemsR.renameSection(item.uid); break;
      case "select-contents": if (item?.members?.length) ctl.select(item.members); break;
      case "select-all-in-section": {
        const all = item ? sectionAllUids(b, item.uid) : [];
        if (all.length) ctl.select(all);
        break;
      }
      case "more-like-this": {
        if (!item) break;
        const target = cardLikeTarget(item, {
          resolve: pictureResolver(host),
          records: imgIndex?.records || null,
          vectorsOn: imageVectorsOn(),
        });
        if (!target) break;
        if (target.kind === "picture") {
          panel.moreLike?.({ key: target.url, name: target.name, fromBoard: true });
        } else if (target.kind === "note") {
          panel.moreLike?.({ noteText: target.text, name: target.label, fromBoard: true });
        }
        break;
      }
      case "more-like-these": {
        const selItems = uids.map((u) => b.items.get(u)).filter(Boolean);
        const pics = selectionLikeTargets(selItems, {
          resolve: pictureResolver(host),
          records: imgIndex?.records || null,
        });
        if (pics.length < LIKE_MULTI_MIN || pics.length > LIKE_MULTI_MAX) break;
        panel.moreLike?.({
          keys: pics.map((p) => p.url),
          name: `${pics.length} pictures`,
          fromBoard: true,
        });
        break;
      }
      case "select-same-color": {
        const same = item ? sameColorUids(b, item.uid) : [];
        if (same.length) ctl.select(same);
        break;
      }
      case "select-connected": {
        const linked = item ? connectedUids(b, item.uid) : [];
        if (linked.length) ctl.select(linked);
        break;
      }
      case "fit-section": if (item) void session.fitSection?.(item.uid); break;
      case "toggle-fit": if (item) void session.setFit?.(item.uid, item.autofit === false); break;
      case "tidy": {
        const target = mc.kind === "board-menu" ? b.roots : uids;
        if (tidyBlocked(b, target)) { toast({ message: LOCKED_TOAST }); break; }
        void session.tidyItems?.(target, arg);
        break;
      }
      case "sort-outline": void session.sortOutline?.(); break;
      case "sort-piles": openPilesMenu(mc.kind === "multi" ? "selection" : null); break;
      case "apply-source-order": applySourceOrder(uids); break;
      case "keep-order": if (item) void session.setKeepOrder?.(item.uid, item.keepOrder !== true); break;
      case "follow": runFollow(arg, item); break;
      case "follow-section": runFollowSection(arg, item); break;
      case "pdf-pages": void movePdfsToPages(); break;
      case "table-captions": void foldTableCaptions(); break;
      case "fold-all-in": if (item) void session.collapseAll?.(true, { within: item.uid }); break;
      case "unfold-all-in": if (item) void session.collapseAll?.(false, { within: item.uid }); break;
      case "collapse-section": if (item?.type === "section") void session.setCollapsed?.(item.uid, !item.collapsed); break;
      case "section-note": if (item?.type === "section") void session.toggleSectionNote?.(item.uid); break;
      case "bucket-bind": {
        if (item?.type !== "section") break;
        askView({
          caption: bindingLabel(session.sectionBinding?.(item.uid)),
          showCopy: false,
          dialogLabel: "Bind section",
          onSave: ({ caption }) => {
            const binding = parseBinding(caption);
            if (!binding) { toast("Use #tag or Name:: value"); return; }
            void session.bindSection?.(item.uid, binding);
          },
        });
        break;
      }
      case "bucket-write": if (item?.type === "section") void session.writeSectionToGraph?.(item.uid); break;
      case "bucket-unbind": if (item?.type === "section") void session.bindSection?.(item.uid, null); break;
      case "lock-contents": if (item?.type === "section") void session.lockSection?.(item.uid, true); break;
      case "unlock-contents": if (item?.type === "section") void session.lockSection?.(item.uid, false); break;
      case "present-section": if (item?.type === "section") startPresent(item.uid); break;
      case "size": if (item) void session.setFontSize?.(item.uid, Number(arg)); break;
      case "shape": if (item?.type === "text") void session.setItemStyle?.([item.uid], { shape: arg }); break;
      case "dir": if (edgeUid) void session.updateEdge?.(edgeUid, { dir: arg }); break;
      case "route": if (edgeUid) void session.updateEdge?.(edgeUid, { route: arg }); break;
      case "dash": if (edgeUid) void session.updateEdge?.(edgeUid, { dash: arg }); break;
      case "flip": if (edgeUid) void session.flipEdge?.(edgeUid); break;
      case "unblock": if (edgeUid) void session.updateEdge?.(edgeUid, { fromBlock: undefined, toBlock: undefined }); break;
      case "label": if (edgeUid) openWhy(edgeUid, "label"); break;
      case "edit-why": if (edgeUid) openWhy(edgeUid, "why"); break;
      case "memory-lane": toggleMemoryLane(); break;
      case "trail-add":
      case "trail-sel": {
        const targets = head === "trail-sel" ? uids.slice() : (item ? [item.uid] : []);
        const run = (trailUid) => {
          if (!trailUid) return;
          activeTrailUid = trailUid;
          if (head === "trail-sel") void session.addSelectionToTrail?.(trailUid, targets);
          else if (item) void session.addToTrail?.(trailUid, item.uid);
        };
        if (arg === "new") {
          askView({
            caption: "",
            showCopy: false,
            dialogLabel: "New trail",
            onSave: ({ caption }) => {
              activeTrailUid = null;
              Promise.resolve(session.createTrail?.(caption, targets)).then((id) => { if (id) activeTrailUid = id; }).catch(() => {});
            },
          });
        } else if (arg) run(arg);
        break;
      }
      case "landmark-toggle": if (item) void session.setLandmark?.(item.uid, { on: item.landmark !== true }); break;
      case "landmark-glyph": {
        if (!item) break;
        askView({
          caption: item.glyph || "",
          showCopy: false,
          dialogLabel: "Landmark glyph",
          onSave: ({ caption }) => { void session.setLandmark?.(item.uid, { on: true, glyph: caption }); },
        });
        break;
      }
      case "landmark-size": if (item && arg) void session.setLandmark?.(item.uid, { on: true, size: arg }); break;
      case "walk": {
        if (arg === "nearest") startWalk("nearest");
        else if (arg === "trail") startWalk("trail");
        else startWalk("reading");
        break;
      }
      case "notes": if (edgeUid) host?.openInSidebar?.(edgeUid, "block"); break;
      case "write-to-graph": void writeEdgeToGraph(); break;
      case "align": alignSel(arg, uids); break;
      case "distribute": distributeSel(arg, uids); break;
      case "same-size": if (uids.length) void session.sameSize?.(uids, uids[uids.length - 1], arg); break;
      case "wrap-section": if (uids.length) void session.wrapInSection?.(uids); break;
      case "wrap-board": wrapBoardSel(uids); break;
      case "make-chute": {
        if (!item || item.type !== "section") break;
        makeChute(item.uid, world);
        break;
      }
      case "chute-jump": if (item?.chute) chutes().jump(item.uid); break;
      case "section-to-board": {
        // R6: a sub-board named after the section takes its place and its cards move in (session.sectionToBoard).
        if (!item || item.type !== "section") break;
        Promise.resolve(session.sectionToBoard?.(item.uid, { title: item.title || plainText(item.string || "", 120) })).then((uid) => { if (uid && !disposed) ctl.select([uid]); }).catch(() => {});
        break;
      }
      default: break;
    }
  };

  // ------------------------------------------------------------ chrome + panel
  // Chrome is built before the panel, so Info is bound after createPanel.
  let openInfo = () => {};
  // Transient "next item" style from the dock options: per creation tool, in memory only, gone with the view.
  const pendingStyle = {};
  // S1-a: the Shape tool's last pick is kept per device, so the next shape drawn is the kind picked last time.
  // Read once: placeKind runs on every pointer move while the tool is armed, and storage is a synchronous read.
  let shapePick = (() => { try { const v = storage?.getItem?.(SHAPE_TOOL_KEY); return isShape(v) ? v : ""; } catch { return ""; } })();
  const lastShape = () => shapePick;
  const rememberShape = (shape) => { if (!isShape(shape)) return; shapePick = shape; try { storage?.setItem?.(SHAPE_TOOL_KEY, shape); } catch { /* private mode */ } };
  if (lastShape()) pendingStyle.shape = { shape: lastShape() };
  const pendingFor = (tool) => (ctl.getTool?.() === tool ? pendingStyle[tool] || null : null);
  // S1-a: what the armed create tool will place, and its size in board units (the ghost and the click use both).
  const placeKind = (tool) => (tool === "shape" ? (pendingFor("shape")?.shape || lastShape() || "rectangle") : tool);
  const PLACE_SIZES = { card: DEFAULT_SIZES.card, task: DEFAULT_SIZES.card, text: DEFAULT_SIZES.text, sticky: STICKY_SIZE, section: DEFAULT_SIZES.section, board: DEFAULT_BOARD_CARD, table: TABLE_SIZE };
  const placeSize = (tool) => (tool === "shape" ? shapeDefaultSize(placeKind(tool)) : tool === "mindmap" ? session.mindMapPlaceSize?.() || null : PLACE_SIZES[tool] || null);
  const placeColor = (tool) => pendingFor(tool)?.color || (tool === "sticky" ? STICKY_COLOR : "");
  let ghostOn = false;
  const showPlacementGhost = (tool, world) => {
    const size = tool && world ? placeSize(tool) : null;
    if (!size) { if (ghostOn) { edgesR?.setPlacementGhost?.(null); ghostOn = false; } return; }
    edgesR?.setPlacementGhost?.(placeKind(tool), size, world, placeColor(tool));
    ghostOn = true;
  };
  // The ghost under the last pointer position: on a pointer move, when a key arms a tool, and when the camera moves
  // under a resting pointer.
  const ghostAtPointer = () => {
    const tool = ctl.getTool?.();
    if (!CREATE_TOOLS.has(tool) || !pointerInside || !lastPointer || lastPointerTarget?.closest?.(".pxd-chrome")) { showPlacementGhost(null); return; }
    showPlacementGhost(tool, screenToWorld(vp, { x: lastPointer.x - (rootRect.left || 0), y: lastPointer.y - (rootRect.top || 0) }));
  };
  const setPending = (key, value) => {
    const tool = ctl.getTool?.();
    if (!["card", "sticky", "section", "shape"].includes(tool)) return;
    const next = { ...(pendingStyle[tool] || {}) };
    if (value === null || value === undefined) delete next[key];
    else next[key] = value;
    pendingStyle[tool] = next;
    if (tool === "shape" && key === "shape") rememberShape(value);
    chrome.toolbar.setPending?.(pendingStyle);
  };
  let tooltipCheck = () => {};
  const blockTextareaFocused = (uid) => {
    const active = doc.activeElement;
    if (String(active?.tagName || "").toLowerCase() !== "textarea") return false;
    if (itemsR.editingUid?.() === uid) return true;
    const owner = typeof active.closest === "function" ? active.closest("[data-uid]") : null;
    const id = owner?.getAttribute?.("data-uid") || owner?.dataset?.uid;
    return id === uid;
  };
  // Named swatch in tag mode: one group holds the string rewrite and the fill clear.
  const setHighlighterTag = async (name) => {
    if (disposed || typeof name !== "string" || !/^[A-Za-z0-9_]+$/.test(name)) return;
    const item = barCard();
    if (!item) return;
    const uid = item.uid;
    if (blockTextareaFocused(uid)) return;
    let current = null;
    try { current = host?.blockString?.(uid); } catch { current = null; }
    if (typeof current !== "string") current = typeof item.string === "string" ? item.string : "";
    const next = rewriteBgTag(current, name);
    const clearFill = async () => {
      if (typeof session?.setItemStyle === "function") {
        await session.setItemStyle([uid], { fill: null });
        return;
      }
      if (typeof host?.pullProps !== "function" || typeof host?.updateProps !== "function") return;
      const full = readPlexus(host.pullProps(uid));
      if (!full || !Object.prototype.hasOwnProperty.call(full, "fill")) return;
      const props = { ...full };
      delete props.fill;
      await host.updateProps(uid, props);
    };
    const write = async () => {
      if (typeof session?.setString === "function") await session.setString(uid, next);
      else if (typeof host?.updateString === "function") await host.updateString(uid, next);
      await clearFill();
    };
    if (typeof host?.group === "function") await host.group(write);
    else await write();
  };
  // The gear stores the board flag. updateProps replaces the whole plexus, so the copy keeps every key.
  const writeHighlighterFlag = async (on) => {
    if (disposed) return;
    const flag = on === true;
    // A virtual board has no props yet: the session stamps the marker in the same undo step as the flag.
    if (board()?.virtual && typeof session?.setHighlighterTags === "function") {
      await session.setHighlighterTags(flag);
      return;
    }
    let base = null;
    try {
      if (typeof host?.pullProps === "function") base = readPlexus(host.pullProps(boardUid));
    } catch { base = null; }
    const live = board()?.plexus;
    if (!base || typeof base !== "object") base = live && typeof live === "object" ? live : null;
    if (live && typeof live === "object" && live.v === 2 && (!base || base.v !== 2)) base = live;
    if (!base || typeof base !== "object") return;
    if (board()?.enhanced && base.v !== 2) return;
    if (base.highlighterTags === flag) return;
    const next = { ...base, highlighterTags: flag };
    if (live && typeof live === "object") live.highlighterTags = flag;
    if (typeof host?.updateProps !== "function") return;
    try { await host.updateProps(boardUid, next); } catch { /* leave the board mounted */ }
  };
  const pdfSourceOfItem = (item) => {
    if (item?.target?.kind === "block") {
      const text = host?.blockString?.(item.target.uid);
      return typeof text === "string" ? text : "";
    }
    return typeof item?.string === "string" ? item.string : "";
  };
  // G2. The flipper is created the first time a PDF is selected or hovered, never on a note select.
  const pdfUrlOf = (uid) => {
    const item = board()?.items.get(uid);
    if (!item || item.kind !== "pdf" || item.collapsed) return "";
    return pdfMacroUrl(pdfSourceOfItem(item));
  };
  const ensurePdfFlip = () => {
    if (pdfFlip) return pdfFlip;
    pdfFlip = createPdfFlip({
      doc,
      win,
      timers,
      urlOf: pdfUrlOf,
      hostOf: (uid) => itemsR.shellOf?.(uid)?.querySelector?.(".pxd-pdf-paper") || null,
      sizeOf: (uid) => {
        const rect = rects().get(uid);
        if (!rect) return null;
        const z = Number(vp.zoom) || 1;
        return { cssW: rect.w * z, cssH: rect.h * z, dpr: Number(win?.devicePixelRatio) || 1 };
      },
      onLive: (on) => {
        if (!on) return;
        try { pdfWarm?.cancelAll?.(); libWarm?.cancelAll?.(); } catch { /* warm */ }
      },
    });
    return pdfFlip;
  };
  const syncPdfFlip = () => {
    const items = selection.items;
    const primary = items.length ? items[items.length - 1] : "";
    const primaryItem = primary ? board()?.items.get(primary) : null;
    const hoverItem = pdfHoverUid ? board()?.items.get(pdfHoverUid) : null;
    if (primaryItem?.kind !== "pdf" && hoverItem?.kind !== "pdf" && !pdfFlip) return;
    ensurePdfFlip().assign({
      selected: primaryItem?.kind === "pdf" && !primaryItem.collapsed ? primary : "",
      hovered: hoverItem?.kind === "pdf" && !hoverItem.collapsed ? pdfHoverUid : "",
      lod: tier,
    });
    scheduleLift();
  };
  // The tool dock floats over the bottom of the board. When it sits on a hovered or selected PDF card, the card's
  // bottom controls (Open / Parse, page bar, badges) rise above it: --pxd-pdf-lift in world px on that card.
  let liftedUids = new Set();
  let liftHoverUid = "";
  // Measured in the next frame: a pane opening or a selection change must not force a layout synchronously.
  let liftFrame = null;
  const scheduleLift = () => {
    if (liftFrame || disposed) return;
    liftFrame = timers.frame(() => { liftFrame = null; liftPdfControls(); });
  };
  // Wheel pan/zoom never sets `gesturing`: measure once the wheel has been idle for LIFT_IDLE_MS instead of every frame.
  const LIFT_IDLE_MS = 120;
  let liftIdle = null;
  let liftBurst = false;
  const scheduleLiftIdle = () => {
    if (disposed) return;
    liftBurst = true;
    if (liftIdle) { liftIdle(); liftIdle = null; }
    liftIdle = timers.later(() => { liftIdle = null; liftBurst = false; scheduleLift(); }, LIFT_IDLE_MS);
  };
  const liftPdfControls = () => {
    if (disposed || gesturing) return;
    const want = new Map();
    // Only a hovered or selected PDF card has controls to lift: read no layout at all without one.
    const pdfCandidates = [];
    if (tier === "detail") {
      const ids = new Set([liftHoverUid, selection.items[selection.items.length - 1]].filter(Boolean));
      for (const uid of ids) {
        const item = board()?.items.get(uid);
        const r = item?.kind === "pdf" ? rects().get(uid) : null;
        if (r) pdfCandidates.push([uid, r]);
      }
    }
    const obstacles = [];
    if (pdfCandidates.length) {
      for (const sel of [".pxd-dock__bar", ".pxd-dock__options", ".pxd-ctx", ".pxd-minimap"]) {
        const node = root.querySelector?.(sel);
        if (!node || node.style?.display === "none") continue;
        let r = null;
        try { r = node.getBoundingClientRect?.() || null; } catch { r = null; }
        if (r?.width && r?.height) obstacles.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
      }
      let clipBottom = Infinity;
      try { clipBottom = Number(viewport.getBoundingClientRect?.()?.bottom) || Infinity; } catch { clipBottom = Infinity; }
      const z = Number(vp.zoom) || 1;
      for (const [uid, r] of pdfCandidates) {
        const lift = pdfDockLift({
          left: rootRect.left + vp.x + r.x * z,
          top: rootRect.top + vp.y + r.y * z,
          w: r.w * z,
          h: r.h * z,
        }, obstacles, z, { clipBottom });
        if (lift > 0) want.set(uid, lift);
      }
    }
    for (const uid of liftedUids) {
      if (want.has(uid)) continue;
      itemsR.shellOf?.(uid)?.style?.removeProperty?.("--pxd-pdf-lift");
    }
    for (const [uid, lift] of want) itemsR.shellOf?.(uid)?.style?.setProperty?.("--pxd-pdf-lift", `${lift}px`);
    liftedUids = new Set(want.keys());
  };
  const pdfChipsFor = (item) => chipsForPdf(item, board()?.items, {
    source: pdfSourceOfItem,
    pageUid: (uid) => host?.blockPageUid?.(uid) || "",
    pageUrl: (uid) => host?.pdfPageUrl?.(uid) || "",
  });
  // PDFH-5, after the live trace (roadmap §8 "Run 4"): Roam's note button makes one empty child under the
  // highlight, opens the highlight in the right sidebar and focuses that child. Do the same: reuse the child
  // that is already there, create one only when there is none (one undo step), never touch :pdf-highlight.
  const openHighlightNote = async (hlUid) => {
    if (typeof hlUid !== "string" || !hlUid) return;
    const api = host?.api;
    let kids = [];
    try {
      kids = api?.data?.pull?.("[{(limit :block/children nil) [:block/uid :block/string :block/order :block/props]}]", [":block/uid", hlUid])?.[":block/children"] || [];
    } catch { kids = []; }
    const plan = noteActionPlan(kids);
    // Opening a sidebar window is itself a Roam undo entry. Open first, so the create is the top step
    // and one undo removes the new note (live 2026-10-06: the other order made undo close the window).
    const sidebar = api?.ui?.rightSidebar;
    try { await sidebar?.addWindow?.({ window: { type: "block", "block-uid": hlUid } }); } catch { return; }
    const noteUid = plan.kind === "focus" ? plan.uid : await session.addHighlightNote?.(hlUid);
    if (!noteUid || disposed) return;
    timers.later(() => {
      if (disposed) return;
      const win = (sidebar?.getWindows?.() || []).find((w) => w?.["block-uid"] === hlUid);
      const windowId = win?.["window-id"];
      if (!windowId) return;
      try { api?.ui?.setBlockFocusAndSelection?.({ location: { "block-uid": noteUid, "window-id": windowId } }); } catch { /* Roam focus */ }
    }, 200);
  };
  // Poster P2: a clipping made from the reader goes beside the PDF's card.
  const placeClipping = async (spec) => {
    if (disposed || !spec?.pin) return;
    const card = board()?.items.get(spec.cardUid || "");
    const live = card ? (rects().get(card.uid) || { x: card.x, y: card.y, w: card.w, h: card.h }) : null;
    const size = clipCardSize(spec.pin.frac, spec.pageSize);
    const at = clearBeside(live, size);
    const made = await session.makeClipping?.({ pin: spec.pin, pageSize: spec.pageSize, x: at.x, y: at.y, ...(spec.hlUid ? { hlUid: spec.hlUid } : {}) });
    if (!disposed && made?.ok) { ctl.select([made.uid]); readPane?.refreshClips?.(); }
  };
  // An uploaded PDF's page has no ref to its {{pdf}} block, so the read falls back to a board card and the cached list.
  const pdfBlockOfUrl = (url) => pdfBlockForUrl(url, {
    cards: [...(board()?.items.values() || [])].filter((it) => it?.kind === "pdf")
      .map((it) => ({ uid: it.uid, blockUid: it.target?.kind === "block" ? it.target.uid : it.uid, source: pdfSourceOfItem(it) })),
    byRefs: (u) => host?.pdfBlockByUrl?.(u) || "",
    list: () => pdfBlocks(),
  });
  const showHighlightAsClipping = async (item) => {
    const hlUid = item?.target?.uid;
    if (!hlUid) return;
    const pageUid = host?.blockPageUid?.(hlUid) || "";
    const url = pageUid ? (host?.pdfPageUrl?.(pageUid) || "") : "";
    const pdfUid = pdfBlockOfUrl(url);
    const geo = highlightGeometry(host?.pullProps?.(hlUid));
    if (!pdfUid || !geo) { toast("This highlight has no page position"); return; }
    const frac = fracOf(padRect(boundsOfRects(geo.rects)));
    const caption = String(item.highlight?.text || "").replace(/\s+/g, " ").trim().slice(0, 200);
    await session.showAsClipping?.(item.uid, { hlUid, pin: { pdfUid, page: geo.page, frac, caption } });
    if (!disposed) { itemsR.repaintItems?.([item.uid]); readPane?.refreshClips?.(); }
  };
  const offersExtent = (item) => {
    const hlUid = item?.target?.kind === "block" ? session.clipOfCard?.(item.uid) : "";
    return Boolean(hlUid) && canSetExtent(host?.blockString?.(item.target.uid) || "", host?.pullProps?.(hlUid));
  };
  const setHighlightExtent = async (item) => {
    const res = await session.setHighlightExtent?.(item.uid);
    if (disposed) return;
    if (res && !res.ok) toast("This highlight has no page position");
    clippingsObj?.refresh();
    readPane?.refreshClips?.();
  };
  const reshapeClipping = ({ cardUid, pinUid, spec, frac, face } = {}) => {
    const r = rects().get(cardUid);
    if (!r || !face) return;
    const size = reshapedCardSize(r, face, spec.frac, frac);
    // LIVE-B: the new rectangle is in the pin block outside the board; the card's sync ran on the size change before
    // that write landed, so the face kept the old frame (and an arrow end kept a mark cut out). Remount it now.
    void Promise.resolve(session.reshapeClipping?.({ cardUid, pinUid, frac, w: size.w, h: size.h })).then(() => {
      if (disposed) return;
      // The shell re-reads the pin (the card's clipping spec) before the face is rebuilt from it.
      itemsR.repaintItems?.([cardUid]);
      itemsR.expireContent?.([cardUid]);
      scheduleContent();
      readPane?.refreshClips?.();
    });
  };
  // Poster P2: text selected on a clipping is highlighted by Roam's writer in the reader, so it opens there.
  const highlightFromClipping = async ({ spec, bbox, text, pageSize } = {}) => {
    if (disposed || !spec?.pdfUid) return;
    const item = boardPdfItem(spec.pdfUid);
    const source = item ? (pdfSourceOfItem(item) || item.string || "") : (host?.blockString?.(spec.pdfUid) || "");
    const blockUid = item?.target?.kind === "block" ? item.target.uid : (item?.uid || spec.pdfUid);
    const pane = ensureReadPane();
    pane.open?.({ cardUid: item?.uid || "", blockUid, page: spec.page, source, title: item ? pdfDisplayTitle(item) : "" });
    await pane.highlightText?.({ page: spec.page, bbox, pageSize, text });
    if (!disposed) clippingsObj?.refresh(spec.pdfUid);
  };
  // Poster P2: the rectangles this board clips out of one PDF (the block, or any block of the same file).
  const clipsOnBoard = (blockUid) => {
    const out = [];
    const urlOf = (uid) => pdfMacroUrl(host?.blockString?.(uid) || "");
    const url = urlOf(blockUid);
    for (const item of board()?.items.values() || []) {
      if (item?.target?.kind !== "block") continue;
      const clip = clippingOfString(host?.blockString?.(item.target.uid) || "");
      if (clip && (clip.pdfUid === blockUid || (url && urlOf(clip.pdfUid) === url))) out.push({ page: clip.page, frac: clip.frac, cardUid: item.uid });
    }
    return out;
  };
  // A click on a clipping opens the reader at its page and flashes the rectangle.
  const openClipping = (pinUid, event) => {
    if (event?.shiftKey) return openPinFromChip(pinUid, event);
    const region = parseRegion(host?.blockString?.(pinUid) || "");
    if (!region) return false;
    region.uid = pinUid;
    const plan = pinOpenPlan(region);
    if (!plan) return false;
    if (boardPdfItem(plan.pdfUid)) return openPin(plan);
    const pane = ensureReadPane();
    pane.open?.({ cardUid: "", blockUid: plan.pdfUid, page: plan.page, frac: plan.frac, source: host?.blockString?.(plan.pdfUid) || "" });
    return true;
  };
  const openHighlightInReader = async (item) => {
    if (!item || item.kind !== "highlight" || !item.target?.uid) return;
    const pageUid = host?.blockPageUid?.(item.target.uid) || "";
    const url = pageUid ? (host?.pdfPageUrl?.(pageUid) || "") : "";
    const cards = [];
    for (const other of board()?.items.values() || []) {
      if (other?.kind !== "pdf") continue;
      cards.push({ uid: other.uid, source: pdfSourceOfItem(other) });
    }
    const match = pdfCardForUrl(url, cards);
    let blockUid = "";
    if (!match && url) blockUid = pdfBlockOfUrl(url);
    const plan = readerJumpPlan({ cardUid: match || "", blockUid });
    const page = item.highlight?.page;
    if (plan.action === "card") {
      const pending = itemsR.openPdfAt?.(plan.uid, page, item.target.uid);
      itemsR.flash?.(item.uid);
      await pending;
      return;
    }
    if (plan.action === "block") {
      const pending = itemsR.openPdfBlock?.(plan.uid, page, `{{[[pdf]]: ${url}}}`, item.target.uid);
      itemsR.flash?.(item.uid);
      await pending;
      return;
    }
    try { host?.openBlock?.(item.target.uid); } catch { /* navigation can fail closed */ }
    toast(plan.toast);
  };
  // P32-4: one click on a highlight card opens it in one place. Shift-click is the sidebar (Roam's
  // convention); a plain click follows the setting; the chip's ▾ lists all three.
  const highlightOpenMode = () => (readSetting("highlight-open") === "sidebar" ? "sidebar" : "reader");
  const openHighlightAs = (item, mode) => {
    if (!item || item.kind !== "highlight") return;
    const pick = mode === "sidebar" || mode === "main" || mode === "reader" ? mode : highlightOpenMode();
    const uid = item.target?.uid || "";
    if (pick === "sidebar") {
      if (uid) { try { host?.openInSidebar?.(uid, "block"); } catch { /* host */ } }
      return;
    }
    if (pick === "main") {
      if (uid) { try { host?.openBlock?.(uid); } catch { /* host */ } }
      return;
    }
    void openHighlightInReader(item);
  };
  const openHighlightMenu = (item, anchor) => {
    if (!item || item.kind !== "highlight" || disposed) return false;
    let r = null;
    try { r = anchor?.getBoundingClientRect?.(); } catch { r = null; }
    const x = Number(r?.left) || 0;
    const y = (Number(r?.bottom) || 0) + 2;
    const items = [
      { id: "hl-open:reader", label: "Open in reader" },
      { id: "hl-open:sidebar", label: "Open in sidebar", hint: "Shift Click" },
      { id: "hl-open:main", label: "Open page in main" },
    ];
    const ok = menu.open({ x, y, items });
    if (ok) menuCtx = { kind: "card", uid: item.uid, world: viewCenterWorld(), selection: [] };
    return ok;
  };
  const chrome = createChrome({
    doc,
    root,
    version,
    settings: settingsProxy,
    timers,
    crumbs: crumbList,
    hostPage: currentHostPage,
    board: board(),
    on: {
      chromeRebuilt: () => { tooltipCheck(); bindInfoHover(); },
      ctxPlaced: () => { if (liftedUids.size || liftHoverUid || selection.items.length) (liftBurst ? scheduleLiftIdle : scheduleLift)(); },
      openBoard: () => { const it = singleItem(); if (it) void openBoard(it.uid); },
      openOwnPage: () => openOwnPage(singleItem()),
      renameBoard: () => { const it = singleItem(); if (it) itemsR.renameBoard(it.uid); },
      crumb: (index) => { void goCrumb(index); },
      hostPage: (page, how) => { onHostPage?.(page, how); },
      back: () => { onBack?.(); },
      backInfo: typeof backInfo === "function" ? () => backInfo() : null,
      previewBoard: typeof previewBoard === "function" ? (uid) => previewBoard(uid) : undefined,
      renameCurrent: (title) => renameCurrentBoard(title),
      ...(typeof onSwitchBoard === "function" ? {
        switchBoard: (anchor) => onSwitchBoard(anchor, { returnFocus: root, setOpen: (v) => chrome.toolbar.setSwitcherOpen(v) }),
        closeSwitchBoard: (anchor) => onCloseSwitchBoard?.(anchor),
      } : {}),
      allDiagrams: () => { onAllDiagrams?.(); },
      wrapBoard: () => wrapBoardSel(),
      saveViewSelection: () => saveSelectionView(selection.items.slice()),
      setTool: (tool, lock) => ctl.setTool(tool, lock),
      togglePanel: () => panel.toggle(),
      toggleLibrary: () => toggleLibrary(),
      libraryNew: () => { try { return storage?.getItem?.(LIBRARY_SEEN_KEY) == null; } catch { return false; } },
      openAddMenu: ({ x, y } = {}) => {
        const ok = openMenuAt("add", null, { x: x ?? 0, y: y ?? 0 }, viewCenterWorld());
        if (ok) {
          chrome.toolbar.newButton?.setAttribute?.("aria-expanded", "true");
          tooltip.hide();
        }
      },
      openInfo: () => openInfo(),
      cycleLinks: () => cycleLinks(),
      openLinksMenu: (anchor) => openLinksMenu(anchor),
      toggleTable: () => setTable(!tableMode),
      toggleKanban: () => setKanban(!kanbanMode),
      toggleGallery: () => setGallery(!galleryMode),
      zoomIn: () => animateViewport(zoomAt(vp, { x: size.width / 2, y: size.height / 2 }, 1.2)),
      zoomOut: () => animateViewport(zoomAt(vp, { x: size.width / 2, y: size.height / 2 }, 1 / 1.2)),
      zoomReset: () => animateViewport(zoomAt(vp, { x: size.width / 2, y: size.height / 2 }, 1 / vp.zoom)),
      fit: () => fitAll(),
      toggleMinimap: () => chrome.minimap.setVisible(!chrome.minimap.isVisible()),
      toggleFullscreen: () => requestFullscreen(!isFullscreen),
      editBlock: () => editBoardBlock(),
      savePng: () => { void exportPng(); },
      openOutline: () => openBoardOutline(),
      setColor: (c) => {
        const uids = targetUids();
        if (uids.length) {
          const inks = uids.filter((u) => isInkItem(board()?.items.get(u)));
          void snapshotInksAfter(inks, () => session.setColor?.(uids, c));
        } else setPending("color", c);
      },
      setHighlightColor: (name) => {
        const it = singleItem() || barCard();
        if (it?.kind !== "highlight" || !it.target?.uid) return;
        void session.setHighlightColor?.(it.target.uid, name);
      },
      openInReader: () => { void openHighlightInReader(singleItem() || barCard()); },
      onTag: (name) => { void setHighlighterTag(name); },
      onGear: (flag) => { void writeHighlighterFlag(flag); },
      tagMode: () => board()?.plexus?.highlighterTags === true,
      setLook: (look) => {
        if (selection.items.length) { for (const uid of selection.items) void session.setLook?.(uid, look); }
        else setPending("look", look);
      },
      setPenColor: (c) => setPen({ color: c || "" }),
      setPenWidth: (w) => setPen({ width: w }),
      togglePenEraser: () => setPen({ eraser: !penState.eraser }),
      penDone: () => { void inkLayer?.commitNow(); ctl.setTool("select"); },
      setShape: (shape) => {
        if (selection.items.length) {
          void session.setItemStyle?.(selection.items.slice(), { shape });
          rememberShape(shape);
          pendingStyle.shape = { ...(pendingStyle.shape || {}), shape };
        } else setPending("shape", shape);
      },
      edit: () => { const it = singleItem(); if (it) void enterEdit(it.uid); },
      openSidebar: () => openItemInSidebar(singleItem()),
      collapse: () => { const it = singleItem(); if (it) void session.setCollapsed?.(it.uid, !it.collapsed); },
      toggleOpen: () => {
        const it = barCard();
        if (!it) return;
        if (it.kind === "note" || it.kind === "block") itemsR.toggleKids(it.uid);
        else void session.setBlockOpen?.(it.uid, it.open === false);
      },
      showRefs: () => {
        const it = barCard();
        if (it?.target?.kind === "block" && it.target.uid) { openContexts(it.target.uid); return; }
        const uid = mentionsUid(it);
        if (uid) host?.openInSidebar?.(uid, "mentions");
      },
      related: () => panel.open("related"),
      delete: () => ctl.deleteSelection(false),
      rename: () => { const it = singleItem(); if (it) itemsR.renameSection(it.uid); },
      selectContents: () => { const it = singleItem(); if (it?.members?.length) ctl.select(it.members); },
      selectAllInSection: () => {
        const it = singleItem();
        const all = it ? sectionAllUids(board(), it.uid) : [];
        if (all.length) ctl.select(all);
      },
      selectSameColor: () => {
        const it = singleItem();
        const same = it ? sameColorUids(board(), it.uid) : [];
        if (same.length) ctl.select(same);
      },
      selectConnected: () => {
        const it = singleItem();
        const linked = it ? connectedUids(board(), it.uid) : [];
        if (linked.length) ctl.select(linked);
      },
      setFontSize: (n) => { const it = singleItem(); if (it) void session.setFontSize?.(it.uid, n); },
      edgeDir: (dir) => { if (selection.edge) void session.updateEdge?.(selection.edge, { dir }); },
      flip: () => { if (selection.edge) void session.flipEdge?.(selection.edge); },
      unblock: () => { if (selection.edge) void session.updateEdge?.(selection.edge, { fromBlock: undefined, toBlock: undefined }); },
      loadEdgeEndTree: (end) => {
        const b = board();
        const edge = selection.edge ? b?.edges.get(selection.edge) : null;
        const item = edge ? b.items.get(edge[end]) : null;
        if (!item || item.type !== "card") return [];
        if (item.kind === "note") {
          const pulled = host?.pullTree?.(item.uid, 5, 120);
          if (pulled && typeof pulled.then === "function") {
            return pulled.then((list) => (Array.isArray(list) && list.length ? list : (item.content || []))).catch(() => item.content || []);
          }
          return Array.isArray(pulled) && pulled.length ? pulled : (item.content || []);
        }
        if (item.kind === "block") {
          const targetUid = item.target?.uid || item.uid;
          return host?.pullTree?.(targetUid, 5, 120) ?? (item.content || []);
        }
        if (item.kind === "page") {
          const pageUid = item.target?.uid || pageUidOf(item.title || "");
          return pageUid ? (host?.pullTree?.(pageUid, 5, 120) ?? []) : [];
        }
        return [];
      },
      setEdgeEnd: (end, blockUid) => {
        const b = board();
        const edgeUid = selection.edge;
        const edge = edgeUid ? b?.edges.get(edgeUid) : null;
        if (!edge || (end !== "from" && end !== "to")) return;
        const blockKey = end === "from" ? "fromBlock" : "toBlock";
        const nextBlock = blockUid || undefined;
        if ((edge[blockKey] ?? "") === (nextBlock ?? "")) return;
        const candFrom = end === "from" ? (nextBlock ?? "") : (edge.fromBlock ?? "");
        const candTo = end === "to" ? (nextBlock ?? "") : (edge.toBlock ?? "");
        for (const other of b.edges.values()) {
          if (other.uid !== edgeUid && other.from === edge.from && other.to === edge.to && (other.fromBlock ?? "") === candFrom && (other.toBlock ?? "") === candTo) {
            toast("That connection already exists");
            ctl.selectEdge?.(other.uid);
            return;
          }
        }
        Promise.resolve(session.updateEdge?.(edgeUid, { [blockKey]: nextBlock })).then(() => {
          if (disposed || selection.edge !== edgeUid) return;
          dirty.edges.add(edgeUid);
          dirty.selection = true;
          syncChildEnds();
          syncRegionMarks();
          schedule();
        }).catch(() => {});
      },
      route: (route) => { if (selection.edge) void session.updateEdge?.(selection.edge, { route }); },
      dash: (dash) => { if (selection.edge) void session.updateEdge?.(selection.edge, { dash }); },
      weight: (weight) => { if (selection.edge) void session.updateEdge?.(selection.edge, { weight }); },
      label: () => { if (selection.edge) openWhy(selection.edge, "label"); },
      notes: () => { if (selection.edge) host?.openInSidebar?.(selection.edge, "block"); },
      writeToGraph: () => writeEdgeToGraph(),
      pinRefs: () => {
        const links = faintLinksOf(selection.items[0]);
        if (!links.length) return;
        Promise.resolve(session.pinLinks?.(links)).then((made) => {
          if (disposed || !Array.isArray(made)) return;
          toast(made.length ? `Pinned ${made.length} ref arrow${made.length === 1 ? "" : "s"}${links.length > made.length ? `. ${links.length - made.length} left: pin again` : ""}` : "Those arrows are already connections", made.length > 0);
        }).catch(() => {});
      },
      removeGraphLink: () => {
        const link = (session.links || []).find((l) => l.key === selection.link);
        if (!link || link.kind !== "attr") return;
        Promise.resolve(session.removeGraphLink?.(link)).then((res) => {
          if (disposed) return;
          toast(res?.ok ? "Link removed from the graph" : "That link is not in the graph", Boolean(res?.ok));
        }).catch(() => {});
      },
      pinLink: () => {
        const link = (session.links || []).find((l) => l.key === selection.link);
        if (link) Promise.resolve(session.pinLink?.(link)).then((uid) => { if (uid) ctl.selectEdge(uid); }).catch(() => {});
      },
      openSource: (uid) => host?.openInSidebar?.(uid, "block"),
      align: (mode) => alignSel(mode),
      distribute: (axis) => distributeSel(axis),
      wrap: () => { if (selection.items.length) void session.wrapInSection?.(selection.items); },
      navigate: (worldPoint) => centerOn(worldPoint),
      searchFilter: (text) => searchFilter(text),
      searchNext: (dir) => searchNext(dir),
      searchClosed: () => { noteOverlayClosed(); try { root.focus({ preventScroll: true }); } catch { /* stub */ } },
      // 1.2
      pin: (on) => { if (selection.items.length) void session.setPinned?.(selection.items, Boolean(on)); },
      fitHeight: () => { const it = singleItem(); if (it) fitHeight(it.uid); else if (selection.items.length > 1) fitHeight(selection.items); },
      copyRef: () => { const it = singleItem(); if (it) copyText(`((${it.uid}))`, "Reference copied"); },
      markRegion: () => {
        const it = singleItem() || barCard();
        const area = it?.kind === "highlight" && it.highlight?.image === true;
        if (!it || (it.kind !== "image" && !area)) return;
        const card = root.querySelector(`[data-uid="${it.uid}"]`);
        const img = card?.querySelector?.("img.rm-inline-img");
        if (!img) { toast("The image is not ready"); return; }
        regionMark?.destroy?.();
        const cardUid = it.uid;
        const parentUid = area ? it.target?.uid : cardUid;
        if (!parentUid) { toast("The image is not ready"); return; }
        regionMark = mountRegionMark({
          doc,
          root,
          img,
          onConfirm: ({ frac, caption }) => {
            const uid = host.generateUid();
            try {
              const pending = navigator.clipboard.writeText(`((${uid}))`);
              if (pending && typeof pending.catch === "function") pending.catch(() => {});
            } catch { /* clipboard can be missing; the region write still runs */ }
            if (area) session.addHighlightRegion(parentUid, frac, caption, uid);
            else session.addImageRegion(cardUid, frac, caption, uid);
            toast("Region made, ref copied");
            regionMark = null;
          },
          onCancel: () => {
            regionMark?.destroy?.();
            regionMark = null;
          },
        });
      },
      duplicate: () => duplicate(selection.items),
      sendTo: () => startSendTo(),
      expandOutline: () => { const it = singleItem(); if (it) expandOutline(it.uid); },
      fitSection: () => { const it = singleItem(); if (it) void session.fitSection?.(it.uid); },
      toggleFit: () => { const it = singleItem(); if (it) void session.setFit?.(it.uid, it.autofit === false); },
      tidy: (mode) => {
        const b = board();
        if (!selection.items.length) return;
        if (tidyBlocked(b, selection.items)) { toast({ message: LOCKED_TOAST }); return; }
        void session.tidyItems?.(selection.items, mode);
      },
      unlockBoard: () => { void session.setBoardLocked?.(false); },
      foldAll: (value) => { const it = singleItem(); if (it) void session.collapseAll?.(Boolean(value), { within: it.uid }); },
      collapseSection: () => { const it = singleItem(); if (it?.type === "section") void session.setCollapsed?.(it.uid, !it.collapsed); },
      sectionNote: () => { const it = singleItem(); if (it?.type === "section") void session.toggleSectionNote?.(it.uid); },
      lockSection: (on) => { const it = singleItem(); if (it?.type === "section") void session.lockSection?.(it.uid, on !== false); },
      presentSection: () => { const it = singleItem(); if (it?.type === "section") startPresent(it.uid); },
      fold: (value) => setFolded(selection.items, Boolean(value)),
      sameSize: (mode) => { if (selection.items.length) void session.sameSize?.(selection.items, lastSelected(), mode); },
      toggleFocus: () => toggleFocus(),
      toggleLens: () => toggleLens(),
      present: () => startPresent(),
      refreshPicture: () => { void savePicture({ turnOn: false }); },
      openMore: ({ x, y } = {}) => {
        const ok = openMenuAt("board-menu", null, { x: x ?? 0, y: y ?? 0 }, viewCenterWorld());
        if (ok) {
          chrome.toolbar.moreButton?.setAttribute?.("aria-expanded", "true");
          tooltip.hide();
        }
      },
      backToContent: () => fitAll(),
      fitEverything: () => { busyShown = false; chrome.busyArea?.setVisible?.(false); fitEverything(); },
      setBackground: (patch) => {
        Promise.resolve(session.setBoardBackground?.(patch)).then((ok) => { if (ok === false && !disposed) toast("This board can't store a background"); }).catch(() => {});
      },
      useBackgroundAsDefault: () => {
        if (typeof onSetDefaults !== "function") return;
        const patch = { grid: bgPattern, "board-tone": bgTone || "none" };
        // The Flat grey canvas replaces the default pattern and tone: saving a pattern or a tone switches it back to
        // Dots, so the new default shows on every board.
        if (setting("look-canvas", "dots") === "flat-grey" && (bgPattern !== "plain" || bgTone)) patch["look-canvas"] = "dots";
        onSetDefaults(patch);
        toast("Saved as the default background");
      },
    },
  });
  if (pendingStyle.shape) chrome.toolbar.setPending?.(pendingStyle);
  // PL-3: one hover tooltip for every chrome control, read live from the `tooltips` / `tooltip-delay` settings.
  const tooltip = createTooltip({ doc, root, timers, setting: readSetting });
  tooltipCheck = () => tooltip.check();
  const lensPop = el("div", "pxd-popover pxd-lens pxd-chrome", root);
  lensPop.style.display = "none";
  lensPop.setAttribute("role", "dialog");
  lensPop.setAttribute("aria-label", "Tag lens");
  let lensOffs = [];
  const closeLens = () => {
    lensOffs.splice(0).forEach((off) => off());
    lensPop.style.display = "none";
    chrome.toolbar.lensButton?.setAttribute?.("aria-expanded", "false");
  };
  const paintLens = () => {
    const catalog = rebuildLens();
    lensPop.replaceChildren();
    const title = el("div", "pxd-popover__title", lensPop);
    title.textContent = "Tag lens";
    const all = el("button", `pxd-lens__row${lensTag ? "" : " is-on"}`, lensPop);
    all.type = "button";
    all.textContent = "All cards";
    all.setAttribute("aria-label", "All cards");
    all.dataset.tag = "";
    all.setAttribute("data-tag", "");
    if (!catalog.tags.length) {
      const empty = el("div", "pxd-lens__empty", lensPop);
      empty.textContent = "No tags on this board";
    }
    for (const tag of catalog.tags) {
      const label = lensRowLabel(tag);
      const row = el("button", `pxd-lens__row${tag === lensTag ? " is-on" : ""}`, lensPop);
      row.type = "button";
      row.textContent = label;
      row.setAttribute("aria-label", label);
      row.dataset.tag = tag;
      row.setAttribute("data-tag", tag);
    }
  };
  const openLens = () => {
    if (lensPop.style.display !== "none") { closeLens(); return; }
    paintLens();
    lensPop.style.display = "";
    const btn = chrome.toolbar.lensButton;
    btn?.setAttribute?.("aria-expanded", "true");
    tooltip.hide();
    const rootRect = root.getBoundingClientRect();
    const b = btn?.getBoundingClientRect?.() || { left: rootRect.left, top: rootRect.top, right: rootRect.left, bottom: rootRect.top };
    placeNearAnchor(lensPop, b, root, { gap: 6, skip: btn?.closest?.(".pxd-toolbar, .pxd-dock") || null });
    const onDown = (event) => {
      if (suspended) return;
      if (lensPop.contains(event.target) || btn?.contains?.(event.target)) return;
      closeLens();
    };
    const onKey = (event) => {
      if (isAtlasOpen?.() === true) return;
      if (suspended || event.key !== "Escape") return;
      event.preventDefault?.();
      event.stopPropagation?.();
      closeLens();
      noteOverlayClosed();
    };
    doc.addEventListener("pointerdown", onDown, true);
    doc.addEventListener("keydown", onKey, true);
    lensOffs = [() => doc.removeEventListener("pointerdown", onDown, true), () => doc.removeEventListener("keydown", onKey, true)];
  };
  const toggleLens = () => openLens();
  listen(lensPop, "click", (event) => {
    const row = event.target?.closest?.(".pxd-lens__row");
    if (!row || disposed) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    const tag = row.dataset?.tag || row.getAttribute?.("data-tag") || "";
    lensTag = tag || null;
    if (lensTag) rebuildLens();
    closeLens();
    focusKey = null;
    applyFocus();
  });

  let activeTrailUid = null;
  let trailPath = null;
  let trailD = "";
  let mmMarks = null;
  let mmSig = "";
  const currentTrail = (b) => {
    const trails = b?.trails || [];
    if (!trails.length) return null;
    return trails.find((t) => t.uid === activeTrailUid) || trails[0];
  };
  let askTrailName = () => {};
  let startWalk = () => {};
  const paintTrailPath = (b, shown) => {
    const trail = currentTrail(b);
    const pts = trail ? trailPoints(trail.stops, shown) : [];
    if (pts.length < 2) {
      if (trailPath) { trailPath.remove(); trailPath = null; trailD = ""; }
      return;
    }
    const d = pts.map((p, i) => `${i ? "L" : "M"}${p.x} ${p.y}`).join(" ");
    if (!trailPath) {
      trailPath = doc.createElementNS(SVG_NS, "path");
      trailPath.setAttribute("class", "pxd-trail");
      trailPath.setAttribute("fill", "none");
      overlaySvg.append(trailPath);
    }
    if (d !== trailD) { trailD = d; trailPath.setAttribute("d", d); }
  };
  const syncTrailPaint = (b) => {
    if (!b || !itemsR) return;
    const trail = currentTrail(b);
    itemsR.setTrailBadges?.(trail ? trailBadges(trail) : new Map());
    paintTrailPath(b, paintRects());
  };
  // Overlay on the minimap element. The canvas clear lives in chrome.js and would wipe a canvas draw.
  const paintLandmarkDots = (b, shown) => {
    if (!landmarkUids(b).length) {
      if (mmMarks) { mmMarks.remove(); mmMarks = null; mmSig = ""; }
      return;
    }
    const dots = landmarkDots(b, shown, vp, size);
    const sig = dots.map((d) => `${d.uid}:${d.glyph}:${Math.round(d.x)}:${Math.round(d.y)}`).join("|");
    if (sig === mmSig && mmMarks) return;
    mmSig = sig;
    if (!mmMarks) mmMarks = el("div", "pxd-minimap__marks", chrome.minimap.el);
    mmMarks.replaceChildren();
    for (const dot of dots) {
      const n = el("span", "pxd-minimap__mark", mmMarks);
      n.textContent = dot.glyph || "•";
      n.style.left = `${dot.x}px`;
      n.style.top = `${dot.y}px`;
    }
  };
  const PANEL_WIDTH_KEY = "plexus-diagram:panel-width";
  const LIB_TYPES_KEY = `plexus-diagram:libtypes:${graph}`;
  const SORT_KEY = "plexus-diagram:panel-sort";
  let partsIdx = null;
  let offPartsChange = null;
  const partsIndex = () => {
    if (!partsIdx) {
      partsIdx = createPartsIndex({
        store: createParseStore({ indexedDB: doc.defaultView?.indexedDB }),
        listPdfs: () => pdfBlocks(),
        budget: sharedBgBudget(),
      });
      offPartsChange = partsIdx.onChange(() => { try { panel?.refreshSearch?.("parts"); } catch { /* panel gone */ } });
    }
    return partsIdx;
  };
  // Image search: the index fills in the background after a search lists images, never while typing.
  let imgIndex = null;
  let imgStore = null;
  let imgList = null;
  let imgFiltered = null;
  let imgFigCache = null;
  const FIG_THUMB_CACHE_MAX = 80;
  const figThumbCache = new Map();
  let priorityFeeds = null;
  let imgBlockMeta = null;
  let imgBlockMetaChecked = null;
  let imgBlockOnBoard = null;
  let imgBlockOnBoardChecked = null;
  let boardMemberCache = null;
  let imgDetailsEpoch = 0;
  let imgDetailsChain = Promise.resolve();
  let imgDetailsWake = null;
  const resetImageCaches = () => {
    imgDetailsEpoch += 1;
    imgDetailsWake?.();
    imgList = null;
    imgFiltered = null;
    imgFigCache = null;
    figThumbCache.clear();
    priorityFeeds = null;
    imgBlockMeta = null;
    imgBlockMetaChecked = null;
    imgBlockOnBoard = null;
    imgBlockOnBoardChecked = null;
    boardMemberCache = null;
  };
  let stopImgEnqueue = null;
  let imgVecLease = null;
  let imgClipLease = null;
  let viewClipAc = new AbortController();
  let imgStoragePersisted = false;
  let textDownload = null;
  let textUnavailable = "";
  let textUnavailableAt = 0;
  let activeTextEmbeds = 0;
  let watchedTextPromise = null;
  let lastVectorIndexed = 0;
  let indexWorked = false;
  let textWorked = false;
  const queryVecCache = new Map();
  const QUERY_VEC_CACHE_MAX = 20;

  const abortViewClip = () => {
    try { viewClipAc.abort(); } catch { /* gone */ }
    viewClipAc = new AbortController();
  };
  const cancelImgEnqueue = () => {
    if (!stopImgEnqueue) return;
    try { stopImgEnqueue(); } catch { /* gone */ }
    stopImgEnqueue = null;
  };
  const imageVectorsOn = () => !DEPOT_BUILD && readSetting("image-vectors") === true;
  const persistStorageOnce = () => {
    if (imgStoragePersisted) return;
    imgStoragePersisted = true;
    try { void doc.defaultView?.navigator?.storage?.persist?.(); } catch { /* best effort */ }
  };
  const maybeExpireTextUnavailable = () => {
    if (textUnavailable && textUnavailableAt > 0 && Date.now() - textUnavailableAt >= VECTOR_RETRY_MS) {
      textUnavailable = "";
      textUnavailableAt = 0;
    }
  };
  const reportIndexStatus = (base) => {
    const st = base || imgIndex?.status?.() || {};
    const merged = {
      ...st,
      ...(textDownload && !st.vectorDownload ? { vectorDownload: textDownload } : {}),
      ...(textUnavailable && !st.vectorUnavailable ? { vectorUnavailable: textUnavailable } : {}),
    };
    try { panel.setIndexing?.(merged); } catch { /* panel gone */ }
  };
  const onWinOnline = () => {
    if (disposed || !imageVectorsOn()) return;
    const hadUnavail = Boolean(textUnavailable || imgIndex?.status?.().vectorUnavailable);
    textUnavailable = "";
    textUnavailableAt = 0;
    if (!hadUnavail) return;
    if (suspended) {
      imgIndex?.clearVectorUnavailable?.();
      return;
    }
    reportIndexStatus();
    void imgIndex?.resumeVectors?.({ force: true });
  };
  let onlineWired = false;
  const ensureOnlineListener = () => {
    if (onlineWired || disposed || !doc.defaultView?.addEventListener) return;
    onlineWired = true;
    doc.defaultView.addEventListener("online", onWinOnline);
    listeners.push(() => { try { doc.defaultView?.removeEventListener?.("online", onWinOnline); } catch { /* gone */ } });
  };
  const vectorStore = () => {
    if (DEPOT_BUILD) return null;
    if (!imgVecLease) {
      const info = clipModelInfo();
      if (!info) return null;
      imgVecLease = acquireSharedImageVectorStore({
        indexedDB: doc.defaultView?.indexedDB,
        modelKey: info.key,
        dim: info.dim,
        graph,
      });
    }
    return imgVecLease.store;
  };
  const clipEngine = () => {
    if (DEPOT_BUILD) return null;
    ensureOnlineListener();
    if (!imgClipLease) {
      const win = doc.defaultView;
      imgClipLease = acquireSharedClipEngine({
        fetch: win?.fetch?.bind?.(win),
        caches: win?.caches,
        crypto: win?.crypto,
        Worker: win?.Worker,
        createObjectURL: win?.URL?.createObjectURL ? (b) => win.URL.createObjectURL(b) : undefined,
        revokeObjectURL: win?.URL?.revokeObjectURL ? (u) => win.URL.revokeObjectURL(u) : undefined,
        gpu: win?.navigator?.gpu ?? null,
      });
    }
    return imgClipLease.engine;
  };
  const waitNeutral = (promise, signal) => {
    if (!signal) return promise;
    if (signal.aborted) return Promise.resolve(null);
    return new Promise((resolve) => {
      const onAbort = () => resolve(null);
      signal.addEventListener("abort", onAbort, { once: true });
      promise.then(
        (v) => { signal.removeEventListener("abort", onAbort); resolve(v); },
        () => { signal.removeEventListener("abort", onAbort); resolve(null); },
      );
    });
  };
  const getNeutralVector = (engine, modelKey, dim, signal) => {
    if (!engine || disposed || !imageVectorsOn()) return Promise.resolve(null);
    let byModel = neutralVecByEngine.get(engine);
    if (!byModel) {
      byModel = new Map();
      neutralVecByEngine.set(engine, byModel);
    }
    const key = String(modelKey || "");
    const existing = byModel.get(key);
    if (existing?.vector) return Promise.resolve(existing.vector);
    if (!existing?.promise) {
      const runSignal = viewClipAc.signal;
      const promise = (async () => {
        const vecs = [];
        for (const prompt of NEUTRAL_PROMPTS) {
          if (disposed || !imageVectorsOn() || runSignal.aborted) return null;
          const vec = await engine.embedText(prompt, { signal: runSignal });
          if (!vec) return null;
          vecs.push(vec);
        }
        const mean = meanVector(vecs, dim);
        if (mean) {
          byModel.set(key, { vector: mean, promise: null });
          return mean;
        }
        if (byModel.get(key)?.promise === promise) byModel.delete(key);
        return null;
      })().catch(() => {
        if (byModel.get(key)?.promise === promise) byModel.delete(key);
        return null;
      });
      byModel.set(key, { vector: null, promise });
    }
    return waitNeutral(byModel.get(key).promise, signal);
  };
  const embedQueryText = async (qText, signal) => {
    if (disposed || !imageVectorsOn()) return null;
    const cacheKey = qText.toLowerCase();
    if (queryVecCache.has(cacheKey)) {
      const hit = queryVecCache.get(cacheKey);
      queryVecCache.delete(cacheKey);
      queryVecCache.set(cacheKey, hit);
      return hit;
    }
    const engine = clipEngine();
    if (!engine || disposed || !imageVectorsOn()) return null;
    const myViewSignal = viewClipAc.signal;
    const callAc = new AbortController();
    const onCallAbort = () => callAc.abort(signal?.reason);
    const onViewAbort = () => callAc.abort(myViewSignal.reason);
    if (signal?.aborted || myViewSignal.aborted) {
      callAc.abort(signal?.aborted ? signal.reason : myViewSignal.reason);
    } else {
      signal?.addEventListener?.("abort", onCallAbort, { once: true });
      myViewSignal.addEventListener("abort", onViewAbort, { once: true });
    }
    activeTextEmbeds += 1;
    try {
      const vec = await engine.embedText(qText, {
        signal: callAc.signal,
        onProgress: (ev) => {
          if (disposed || !imageVectorsOn() || callAc.signal.aborted) return;
          if (ev && ev.total > 0) {
            textDownload = { phase: ev.phase || "text", loaded: ev.loaded, total: ev.total };
            reportIndexStatus();
          }
        },
      });
      activeTextEmbeds = Math.max(0, activeTextEmbeds - 1);
      if (activeTextEmbeds === 0 && !engine.loading?.().text) {
        textDownload = null;
        reportIndexStatus();
      }
      if (disposed || !imageVectorsOn()) return null;
      if (queryVecCache.size >= QUERY_VEC_CACHE_MAX) {
        const oldest = queryVecCache.keys().next().value;
        if (oldest !== undefined) queryVecCache.delete(oldest);
      }
      queryVecCache.set(cacheKey, vec);
      return vec;
    } catch (error) {
      activeTextEmbeds = Math.max(0, activeTextEmbeds - 1);
      const keepAlive = !disposed && imageVectorsOn() && !myViewSignal.aborted;
      const bgText = keepAlive ? engine.whenTextReady?.() || null : null;
      const stillLoading = activeTextEmbeds > 0 || Boolean(bgText) || Boolean(keepAlive && engine.loading?.().text);
      if (!stillLoading) {
        textDownload = null;
      } else if (bgText && bgText !== watchedTextPromise) {
        watchedTextPromise = bgText;
        const unsub = engine.onPhaseProgress?.("text", (ev) => {
          if (disposed || !imageVectorsOn() || myViewSignal.aborted) return;
          if (ev && ev.total > 0) {
            textDownload = { phase: ev.phase || "text", loaded: ev.loaded, total: ev.total };
            reportIndexStatus();
          }
        }, myViewSignal);
        bgText.then(
          () => {},
          (err) => {
            if (!disposed && imageVectorsOn() && err?.name !== "AbortError" && err?.clipStage === "start") {
              textUnavailable = String(err?.message || "could not start picture model").slice(0, 200);
              textUnavailableAt = Date.now();
            }
          },
        ).finally(() => {
          try { unsub?.(); } catch { /* ignore */ }
          if (watchedTextPromise === bgText) watchedTextPromise = null;
          if (!disposed && activeTextEmbeds === 0 && !engine.loading?.().text) {
            textDownload = null;
            reportIndexStatus();
          }
        });
      }
      if (error?.name !== "AbortError" && error?.clipStage === "start") {
        textUnavailable = String(error?.message || "could not start picture model").slice(0, 200);
        textUnavailableAt = Date.now();
      }
      reportIndexStatus();
      return null;
    } finally {
      signal?.removeEventListener?.("abort", onCallAbort);
      myViewSignal.removeEventListener("abort", onViewAbort);
    }
  };

  const likeRecordWaiters = new Set();
  let helperImageOcr = null;
  const imageHelperOcr = () => {
    if (!helperImageOcr) helperImageOcr = createHelperImageOcr({ helper: () => imageHelper() });
    return helperImageOcr;
  };
  const imageIndex = () => {
    if (!imgIndex) {
      ensureOnlineListener();
      imgIndex = createImageIndex({
        indexedDB: doc.defaultView?.indexedDB,
        Image: doc.defaultView?.Image,
        proxyUrl: () => host?.corsProxyUrl?.() || "",
        ocr: sharedDeviceOcr(),
        helperText: (path) => imageHelper().ocrImagePath(path),
        helperOcr: imageHelperOcr(),
        vectors: vectorStore,
        clip: clipEngine,
        // IMG-1: pictures indexed before kinds existed are read once more to sort them.
        kindBackfill: true,
        settings: {
          colors: () => readSetting("image-index-colors") !== false,
          readText: () => readSetting("image-read-text") === true,
          proxyRead: () => readSetting("image-proxy-read") === true,
          vectors: imageVectorsOn,
        },
        onProgress: (st) => {
          reportIndexStatus(st);
          for (const wake of [...likeRecordWaiters]) wake();
          const indexed = Number(st?.vectorIndexed) || 0;
          if (indexed > lastVectorIndexed) {
            lastVectorIndexed = indexed;
            indexWorked = true;
          } else if (indexed < lastVectorIndexed) {
            lastVectorIndexed = indexed;
          }
          const textPending = Number(st?.textPending) || 0;
          if (textPending > 0) textWorked = true;
          let textDone = false;
          if (textWorked && textPending === 0) {
            textWorked = false;
            textDone = true;
          }
          if (st?.busy) indexWorked = true;
          const allDone = indexWorked && !st?.busy;
          if (allDone) indexWorked = false;
          // Words read from pictures reach an open library search too, not only the board search.
          if (allDone || textDone) {
            try { panel?.refreshSearch?.("pictures"); } catch { /* panel gone */ }
          }
          if ((textDone || allDone) && searchQuery && !disposed) {
            if (hay?.ready?.()) {
              if (hay.refreshImages(board())) runSearchScan();
            } else {
              runSearchScan();
            }
          }
        },
      });
    }
    return imgIndex;
  };
  const prepareImageList = (rows) => {
    const encrypted = host?.graphEncrypted?.() === true;
    const getFile = encrypted && host?.canGetFile?.() !== false && typeof host?.getFile === "function"
      ? (url) => host.getFile(url)
      : null;
    const items = [];
    const feed = [];
    for (const r of rows) {
      const searchText = r.searchText;
      const rawHay = typeof searchText === "string" && searchText
        ? searchText
        : [r.name, r.string, r.pageTitle].filter(Boolean).join("\n");
      const item = {
        kind: "image",
        key: r.url,
        uid: r.uid,
        string: r.string,
        url: r.url,
        name: r.name,
        pageTitle: r.pageTitle,
        edited: r.edited,
        count: r.count,
        blocks: Array.isArray(r.blocks) && r.blocks.length
          ? r.blocks
          : [{ uid: r.uid, string: r.string, pageTitle: r.pageTitle, edited: r.edited, name: r.name, named: true }],
        hay: rawHay.toLowerCase(),
      };
      items.push(item);
      const fed = imageFeedItem(item, { encrypted, getFile });
      if (fed) feed.push(fed);
    }
    return { list: rows, items, feed, enqueued: false };
  };
  const listImageBlocksCached = (tag, days) => {
    if (!tag && !days) {
      if (!imgList) imgList = prepareImageList(host.listImageBlocks() || []);
      return imgList;
    }
    const key = `${tag}\0${days}`;
    const now = Date.now();
    if (imgFiltered && imgFiltered.key === key && now - imgFiltered.at < 30000) return imgFiltered.prepared;
    const opts = {};
    if (tag) opts.tag = tag;
    if (days) opts.days = days;
    const prepared = prepareImageList(host.listImageBlocks(undefined, opts) || []);
    imgFiltered = { key, at: now, prepared };
    return prepared;
  };
  const IMAGE_META_SLICE = 400;
  const IMAGE_ONBOARD_SLICE = 400;
  const imageDetailsYield = (signal) => new Promise((resolve) => {
    let cancel = null;
    const done = () => {
      if (imgDetailsWake === wake) imgDetailsWake = null;
      signal?.removeEventListener?.("abort", wake);
      resolve();
    };
    const wake = () => { if (cancel) cancel(); done(); };
    imgDetailsWake = wake;
    signal?.addEventListener?.("abort", wake, { once: true });
    cancel = timers.later(done, 0);
  });
  const readImageBlockDetails = async (items, { meta, onBoard }, signal, epoch) => {
    if (disposed || signal?.aborted || epoch !== imgDetailsEpoch) {
      return { ok: false, metaMap: null, onBoardSet: null };
    }
    if ((!meta && !onBoard) || !items.length) {
      return { ok: true, metaMap: imgBlockMeta, onBoardSet: imgBlockOnBoard };
    }
    if (typeof host?.imageBlockDetails !== "function") {
      return { ok: false, metaMap: null, onBoardSet: null };
    }
    const needMetaUids = [];
    const needOnBoardUids = [];
    const seenMeta = new Set();
    const seenOnBoard = new Set();
    for (const item of items) {
      if (meta) {
        const blocks = Array.isArray(item.blocks) && item.blocks.length ? item.blocks : [{ uid: item.uid }];
        for (const b of blocks) {
          const uid = b?.uid;
          if (!uid || seenMeta.has(uid)) continue;
          seenMeta.add(uid);
          if (!imgBlockMetaChecked?.has(uid)) needMetaUids.push(uid);
        }
      }
      if (onBoard) {
        const blocks = Array.isArray(item.allBlocks) && item.allBlocks.length
          ? item.allBlocks
          : (Array.isArray(item.blocks) && item.blocks.length ? item.blocks : [{ uid: item.uid }]);
        for (const b of blocks) {
          const uid = b?.uid;
          if (!uid || seenOnBoard.has(uid)) continue;
          seenOnBoard.add(uid);
          if (!imgBlockOnBoardChecked?.has(uid)) needOnBoardUids.push(uid);
        }
      }
    }
    const slices = [];
    for (let i = 0; i < needMetaUids.length; i += IMAGE_META_SLICE) slices.push({ kind: "meta", uids: needMetaUids.slice(i, i + IMAGE_META_SLICE) });
    for (let i = 0; i < needOnBoardUids.length; i += IMAGE_ONBOARD_SLICE) slices.push({ kind: "onBoard", uids: needOnBoardUids.slice(i, i + IMAGE_ONBOARD_SLICE) });
    let failed = false;
    for (let i = 0; i < slices.length; i += 1) {
      if (disposed || signal?.aborted || epoch !== imgDetailsEpoch) {
        return { ok: false, metaMap: null, onBoardSet: null };
      }
      const { kind, uids } = slices[i];
      let got = null;
      try { got = host.imageBlockDetails(uids, { meta: kind === "meta", onBoard: kind === "onBoard" }); } catch { got = null; }
      if (kind === "meta") {
        if (got?.meta instanceof Map) {
          if (!imgBlockMeta) imgBlockMeta = new Map();
          if (!imgBlockMetaChecked) imgBlockMetaChecked = new Set();
          for (const [uid, m] of got.meta.entries()) imgBlockMeta.set(uid, m);
          for (const uid of uids) imgBlockMetaChecked.add(uid);
        } else {
          failed = true;
          break;
        }
      } else {
        if (got?.onBoard instanceof Set) {
          if (!imgBlockOnBoard) imgBlockOnBoard = new Set();
          if (!imgBlockOnBoardChecked) imgBlockOnBoardChecked = new Set();
          for (const uid of got.onBoard) imgBlockOnBoard.add(uid);
          for (const uid of uids) imgBlockOnBoardChecked.add(uid);
        } else {
          failed = true;
          break;
        }
      }
      if (i === slices.length - 1) break;
      if (signal?.aborted || disposed || epoch !== imgDetailsEpoch) {
        return { ok: false, metaMap: null, onBoardSet: null };
      }
      await imageDetailsYield(signal);
      if (signal?.aborted || disposed || epoch !== imgDetailsEpoch) {
        return { ok: false, metaMap: null, onBoardSet: null };
      }
    }
    if (failed || disposed || signal?.aborted || epoch !== imgDetailsEpoch) {
      return { ok: false, metaMap: null, onBoardSet: null };
    }
    if (meta && !imgBlockMeta) imgBlockMeta = new Map();
    if (onBoard && !imgBlockOnBoard) imgBlockOnBoard = new Set();
    return { ok: true, metaMap: imgBlockMeta, onBoardSet: imgBlockOnBoard };
  };
  // Serialized: a call that arrives mid-read waits, then reads only what is still unchecked.
  const ensureImageBlockDetails = (items, opts = {}, signal = null) => {
    const epoch = imgDetailsEpoch;
    const run = imgDetailsChain.then(() => readImageBlockDetails(items, opts, signal, epoch));
    imgDetailsChain = run.catch(() => {});
    return run;
  };
  const boardImageMembership = () => {
    const b = board();
    if (!b?.items) return { uids: new Set(), urls: new Set() };
    if (boardMemberCache && boardMemberCache.items === b.items && boardMemberCache.size === b.items.size) {
      return boardMemberCache.member;
    }
    const uids = new Set();
    const urls = new Set();
    const readBlock = (uid) => {
      const ix = ensureHay();
      return ix ? ix.blockText(uid) : blockResolve(uid);
    };
    const addUrls = (str) => {
      if (typeof str !== "string" || !str) return;
      for (const img of extractBlockImages(str)) if (img.url) urls.add(img.url);
    };
    for (const item of b.items.values()) {
      if (item.uid) uids.add(item.uid);
      if (item.target?.uid) uids.add(item.target.uid);
      if (item.target?.refUid) uids.add(item.target.refUid);
      const own = /^\(\(([^()\s]+)\)\)$/.exec(String(item.string ?? "").trim());
      if (own) uids.add(own[1]);
      addUrls(item.string);
      if (item.kind === "block" && item.target?.uid) addUrls(readBlock(item.target.uid));
      if (item.kind === "highlight" && item.highlight?.image === true) {
        if (typeof item.highlight.text === "string") addUrls(item.highlight.text);
        else if (item.target?.uid) addUrls(readBlock(item.target.uid));
      }
    }
    const member = { uids, urls };
    boardMemberCache = { items: b.items, size: b.items.size, member };
    return member;
  };
  const LIKE_WAIT_MS = 3000;
  const hasImageRecord = (index, key) => {
    const rec = index?.records?.get?.(key);
    return Boolean(rec && (rec.failed || (Array.isArray(rec.palette) && rec.palette.length > 0)));
  };
  const isLikeSourceReady = (index, key, { vectors = null, waitForVectors = false } = {}) => {
    if (vectors && typeof vectors.rowIndex === "function" && vectors.rowIndex(key) >= 0) return true;
    const rec = index?.records?.get?.(key);
    if (rec?.failed) return true;
    const colorsOn = readSetting("image-index-colors") !== false;
    if (!waitForVectors || !imageVectorsOn() || !vectors) return colorsOn ? hasImageRecord(index, key) : true;
    const st = index?.status?.();
    if (st?.vectorUnavailable) return colorsOn ? hasImageRecord(index, key) : true;
    if ((!colorsOn || hasImageRecord(index, key)) && st && !st.busy && !(Number(st.vectorPending) || 0) && !(Number(st.pending) || 0)) return true;
    return false;
  };
  const waitForImageRecords = (index, keys, { timeoutMs = LIKE_WAIT_MS, signal = null, vectors = null, waitForVectors = false } = {}) => {
    const readyOne = (k) => isLikeSourceReady(index, k, { vectors, waitForVectors });
    const pending = keys.filter((k) => !readyOne(k));
    if (!pending.length || disposed || signal?.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      let cancelTimer = null;
      const finish = () => {
        if (done) return;
        done = true;
        likeRecordWaiters.delete(check);
        if (cancelTimer) cancelTimer();
        signal?.removeEventListener?.("abort", finish);
        resolve();
      };
      const check = () => {
        if (disposed || signal?.aborted || pending.every(readyOne)) finish();
      };
      likeRecordWaiters.add(check);
      signal?.addEventListener?.("abort", finish, { once: true });
      cancelTimer = timers.later(finish, timeoutMs);
      check();
    });
  };
  const bytesToDataUrl = (bytes, mime = "image/png") => {
    if (!bytes || !bytes.length) return "";
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    const btoaFn = doc?.defaultView?.btoa || globalThis.btoa;
    return typeof btoaFn === "function" ? `data:${mime};base64,${btoaFn(bin)}` : "";
  };
  const figureThumbSrc = async (raw) => {
    if (typeof raw === "string") return raw;
    if (raw instanceof Uint8Array) return bytesToDataUrl(raw);
    if (raw instanceof ArrayBuffer) return bytesToDataUrl(new Uint8Array(raw));
    if (raw && typeof raw.arrayBuffer === "function") {
      try {
        const buf = await raw.arrayBuffer();
        return bytesToDataUrl(new Uint8Array(buf), raw.type || "image/png");
      } catch { return ""; }
    }
    return "";
  };
  const rememberFigThumb = (key, thumb) => {
    if (figThumbCache.has(key)) figThumbCache.delete(key);
    figThumbCache.set(key, thumb);
    while (figThumbCache.size > FIG_THUMB_CACHE_MAX) {
      const oldest = figThumbCache.keys().next().value;
      figThumbCache.delete(oldest);
    }
  };
  const attachFigureThumbs = async (rows, signal) => {
    if (!Array.isArray(rows) || !rows.length) return rows;
    const readCrop = imgStore
      ? (typeof imgStore.peekImage === "function" ? imgStore.peekImage : typeof imgStore.getImage === "function" ? imgStore.getImage : null)
      : null;
    if (!readCrop) return rows;
    const epoch = imgDetailsEpoch;
    return Promise.all(rows.map(async (r) => {
      if (!r || r.kind !== "figure" || r.thumb || !r.key) return r;
      if (figThumbCache.has(r.key)) {
        const cached = figThumbCache.get(r.key);
        return cached ? { ...r, thumb: cached } : r;
      }
      if (signal?.aborted || disposed) return r;
      try {
        const got = await readCrop.call(imgStore, r.key);
        const thumb = await figureThumbSrc(got);
        if (!disposed && epoch === imgDetailsEpoch) rememberFigThumb(r.key, thumb || "");
        return thumb ? { ...r, thumb } : r;
      } catch {
        return r;
      }
    }));
  };
  const searchImageCards = async ({
    text,
    images,
    figures,
    pages,
    like,
    fromBoard = false,
    exclude = null,
    tag = "",
    days = 0,
    dayMode = "edited",
    orphan = false,
    createdBy = "",
    editedBy = "",
    refs = false,
    children = false,
    under = "",
    thisBoard = false,
    parsed = false,
    highlights = false,
    kind = "",
  }, limit, opts = {}) => {
    // IMG-1: a kind narrows pictures like kind:<id> typed in the box (searchImages and meaning search read it there).
    if (kind) text = withImageKind(text, kind);
    const signal = opts?.signal || null;
    if (signal?.aborted || disposed) return { images: [], figures: [] };
    const index = imageIndex();
    await index.load();
    if (signal?.aborted || disposed) return { images: [], figures: [] };
    let vStore = null;
    if (imageVectorsOn()) {
      persistStorageOnce();
      vStore = vectorStore();
      if (vStore) {
        await vStore.load();
        if (signal?.aborted || disposed) return { images: [], figures: [] };
        if (vStore.count() > lastVectorIndexed) lastVectorIndexed = vStore.count();
      }
      if (!imageVectorsOn()) vStore = null;
    }
    const cleanTag = String(tag || "").trim();
    const cleanDays = Math.max(0, Math.floor(Number(days) || 0));
    const listDays = dayMode === "created" ? 0 : cleanDays;
    const imgFilter = { days: cleanDays, dayMode, orphan, createdBy, editedBy, refs, children, under, thisBoard, parsed, highlights };
    const pdfOnly = parsed === true || highlights === true;
    const preparedImg = images && !pdfOnly && typeof host?.listImageBlocks === "function"
      ? listImageBlocksCached(cleanTag, listDays)
      : null;
    let imgItems = preparedImg ? preparedImg.items : [];
    if (imgItems.length && imageFilterActive(imgFilter)) {
      const needMeta = imageFilterNeedsMeta(imgFilter);
      const needOnBoard = orphan === true;
      const epoch = imgDetailsEpoch;
      let itemsForFilter = imgItems;
      if (needOnBoard && (cleanTag || listDays > 0)) {
        const fullImg = listImageBlocksCached("", 0);
        const allByKey = new Map();
        for (const fullItem of fullImg?.items || []) {
          if (fullItem?.key && Array.isArray(fullItem.blocks) && fullItem.blocks.length) {
            allByKey.set(fullItem.key, fullItem.blocks);
          }
        }
        itemsForFilter = imgItems.map((item) => {
          const fullBlocks = allByKey.get(item.key);
          return fullBlocks ? { ...item, allBlocks: fullBlocks } : item;
        });
      }
      const details = await ensureImageBlockDetails(itemsForFilter, { meta: needMeta, onBoard: needOnBoard }, signal);
      if (!details.ok || signal?.aborted || disposed || epoch !== imgDetailsEpoch) return { images: [], figures: [] };
      const member = thisBoard === true ? boardImageMembership() : null;
      imgItems = filterImageItems(itemsForFilter, imgFilter, {
        metaMap: details.metaMap,
        onBoardSet: details.onBoardSet,
        boardUids: member?.uids || null,
        boardUrls: member?.urls || null,
      });
    }
    const figBlockedByFilter = Boolean(
      cleanTag
      || cleanDays > 0
      || orphan === true
      || thisBoard === true
      || String(under || "").trim()
      || String(createdBy || "").trim()
      || String(editedBy || "").trim()
      || refs === true
      || children === true
      || highlights === true
    );
    let preparedFig = null;
    if (figures && !figBlockedByFilter && typeof host?.listPdfBlocks === "function") {
      if (!imgStore) imgStore = createParseStore({ indexedDB: doc.defaultView?.indexedDB });
      const rawParts = await partsIndex().get();
      if (signal?.aborted || disposed) return { images: [], figures: [] };
      if (imgFigCache && imgFigCache.raw === rawParts) {
        preparedFig = imgFigCache;
      } else {
        const items = [];
        const feed = [];
        for (const r of rawParts) {
          if (r.kind === "figure" && r.sha256) {
            const key = imageKey(r.sha256, r.blockId);
            items.push({ ...r, key, hay: r.lower });
            feed.push({ key, bytes: () => imgStore.getImage(key) });
          }
        }
        imgFigCache = { raw: rawParts, items, feed, enqueued: false };
        preparedFig = imgFigCache;
      }
    }
    if (!imageVectorsOn()) vStore = null;
    const figItems = preparedFig ? preparedFig.items : [];
    const needImgEnqueue = Boolean(preparedImg && !preparedImg.enqueued && preparedImg.feed.length);
    const needFigEnqueue = Boolean(preparedFig && !preparedFig.enqueued && preparedFig.feed.length);
    if (needImgEnqueue || needFigEnqueue) {
      cancelImgEnqueue();
      stopImgEnqueue = timers.later(() => {
        stopImgEnqueue = null;
        if (disposed) return;
        const batch = [];
        if (needImgEnqueue && !preparedImg.enqueued) {
          preparedImg.enqueued = true;
          for (let i = 0; i < preparedImg.feed.length; i += 1) batch.push(preparedImg.feed[i]);
        }
        if (needFigEnqueue && !preparedFig.enqueued) {
          preparedFig.enqueued = true;
          for (let i = 0; i < preparedFig.feed.length; i += 1) batch.push(preparedFig.feed[i]);
        }
        if (batch.length) void index.enqueue(batch);
        else reportIndexStatus(index.status());
      }, TYPING_PAUSE_MS);
    } else if (!preparedImg?.feed?.length && !preparedFig?.feed?.length) {
      reportIndexStatus(index.status());
    }
    const cap = Math.max(1, Math.floor(Number(limit) || 40));
    if (like) {
      const excludeList = text ? splitImageQuery(text).exclude : [];
      if (Array.isArray(exclude)) {
        for (const ex of exclude) {
          const clean = String(ex ?? "").trim().toLowerCase();
          if (clean && !excludeList.includes(clean)) excludeList.push(clean);
        }
      }
      const likeCandidates = figItems.length ? (imgItems.length ? imgItems.concat(figItems) : figItems) : imgItems;
      if (like && typeof like === "object" && !Array.isArray(like) && like.kind === "note") {
        const noteText = String(like.text || "").trim().slice(0, 200);
        maybeExpireTextUnavailable();
        if (!noteText || !imageVectorsOn() || !vStore || vStore.count() === 0 || textUnavailable || index.status().vectorUnavailable) {
          return { similar: true, order: [], images: [], figures: [] };
        }
        const qVec = await embedQueryText(noteText, signal);
        if (!qVec || signal?.aborted || disposed || !imageVectorsOn()) {
          return { similar: true, order: [], images: [], figures: [] };
        }
        const engine = clipEngine();
        const neutralVector = engine
          ? await getNeutralVector(engine, vStore.modelKey || clipModelInfo()?.key || "", vStore.dim || 512, signal)
          : null;
        if (signal?.aborted || disposed || !imageVectorsOn()) {
          return { similar: true, order: [], images: [], figures: [] };
        }
        const found = similarImages(
          likeCandidates,
          index.records,
          null,
          cap + 1,
          {
            vectors: vStore,
            queryVector: qVec,
            neutralVector,
            ...(excludeList.length ? { exclude: excludeList } : {}),
            ...(pages ? { pages } : {}),
          },
        );
        const hasMore = found.rows.length > cap;
        const pageRows = hasMore ? found.rows.slice(0, cap) : found.rows;
        const order = await attachFigureThumbs(pageRows.map((r) => (r.kind === "figure" ? r : { ...r, kind: "image" })), signal);
        if (signal?.aborted || disposed || !imageVectorsOn()) {
          return { similar: true, order: [], images: [], figures: [] };
        }
        return {
          similar: found.ok,
          ...(hasMore ? { more: true } : {}),
          order,
          images: order.filter((r) => r.kind !== "figure"),
          figures: order.filter((r) => r.kind === "figure"),
        };
      }
      const sourceKeys = (Array.isArray(like) ? like : [like]).filter((k) => typeof k === "string" && k);
      const uniqueSources = [...new Set(sourceKeys)];
      const waitForVectors = Boolean(imageVectorsOn() && vStore && !index.status().vectorUnavailable);
      const unread = fromBoard
        ? uniqueSources.filter((k) => {
            if (vStore && vStore.rowIndex(k) >= 0) return false;
            if (index?.records?.get?.(k)?.failed) return false;
            return waitForVectors ? true : !hasImageRecord(index, k);
          })
        : [];
      if (unread.length) {
        const encrypted = host?.graphEncrypted?.() === true;
        const getFile = encrypted && host?.canGetFile?.() !== false && typeof host?.getFile === "function"
          ? (url) => host.getFile(url)
          : null;
        const figByKey = new Map((preparedFig?.feed || []).map((f) => [f.key, f]));
        const imgByKey = new Map((preparedImg?.feed || []).map((f) => [f.key, f]));
        const priorityFeed = [];
        for (const k of unread) {
          const hit = figByKey.get(k) || imgByKey.get(k) || imageFeedItem({ key: k, url: k }, { encrypted, getFile });
          if (hit) priorityFeed.push(hit);
        }
        if (priorityFeed.length) {
          if (signal?.aborted || disposed) return { images: [], figures: [] };
          cancelImgEnqueue();
          index.pause(0);
          if (!priorityFeeds) priorityFeeds = new Map();
          for (const f of priorityFeed) priorityFeeds.set(f.key, f);
          const unreadSet = new Set(unread);
          const stBefore = index.status();
          const hasQueued = (Number(stBefore?.pending) || 0) > 0
            || (Number(stBefore?.vectorPending) || 0) > 0
            || (Number(stBefore?.textPending) || 0) > 0;
          if (hasQueued) {
            index.stop();
            const rest = [];
            const seenRest = new Set(unreadSet);
            const pushFeed = (feed) => {
              if (!Array.isArray(feed)) return;
              for (const f of feed) {
                if (!f?.key || seenRest.has(f.key)) continue;
                seenRest.add(f.key);
                rest.push(f);
              }
            };
            if (preparedImg?.feed?.length) {
              preparedImg.enqueued = true;
              pushFeed(preparedImg.feed);
            }
            if (preparedFig?.feed?.length) {
              preparedFig.enqueued = true;
              pushFeed(preparedFig.feed);
            }
            if (imgList?.enqueued && imgList !== preparedImg) pushFeed(imgList.feed);
            if (imgFiltered?.prepared?.enqueued && imgFiltered.prepared !== preparedImg) pushFeed(imgFiltered.prepared.feed);
            if (imgFigCache?.enqueued && imgFigCache !== preparedFig) pushFeed(imgFigCache.feed);
            if (priorityFeeds) pushFeed([...priorityFeeds.values()]);
            await index.enqueue([...priorityFeed, ...rest]);
          } else {
            await index.enqueue(priorityFeed);
            if (!signal?.aborted && !disposed && (needImgEnqueue || needFigEnqueue)) {
              stopImgEnqueue = timers.later(() => {
                stopImgEnqueue = null;
                if (disposed) return;
                const batch = [];
                if (needImgEnqueue && !preparedImg.enqueued) {
                  preparedImg.enqueued = true;
                  for (const f of preparedImg.feed) if (!unreadSet.has(f.key)) batch.push(f);
                }
                if (needFigEnqueue && !preparedFig.enqueued) {
                  preparedFig.enqueued = true;
                  for (const f of preparedFig.feed) if (!unreadSet.has(f.key)) batch.push(f);
                }
                if (batch.length) void index.enqueue(batch);
              }, TYPING_PAUSE_MS);
            }
          }
          if (signal?.aborted || disposed) return { images: [], figures: [] };
          await waitForImageRecords(index, unread, { timeoutMs: LIKE_WAIT_MS, signal, vectors: vStore, waitForVectors });
          if (signal?.aborted || disposed) return { images: [], figures: [] };
          if (!imageVectorsOn()) vStore = null;
        }
      }
      const found = similarImages(
        likeCandidates,
        index.records,
        sourceKeys.length === 1 ? sourceKeys[0] : sourceKeys,
        cap + 1,
        {
          ...(vStore ? { vectors: vStore } : {}),
          ...(excludeList.length ? { exclude: excludeList } : {}),
          ...(pages ? { pages } : {}),
        },
      );
      const hasMore = found.rows.length > cap;
      const pageRows = hasMore ? found.rows.slice(0, cap) : found.rows;
      const order = await attachFigureThumbs(pageRows.map((r) => (r.kind === "figure" ? r : { ...r, kind: "image" })), signal);
      if (signal?.aborted || disposed) return { images: [], figures: [] };
      return {
        similar: found.ok,
        ...(found.failed ? { similarFailed: true } : {}),
        ...(hasMore ? { more: true } : {}),
        order,
        images: order.filter((r) => r.kind !== "figure"),
        figures: order.filter((r) => r.kind === "figure"),
      };
    }
    const rawLitImages = searchImages(imgItems, index.records, { text }, cap + 1);
    const rawLitFigures = searchImages(figItems, index.records, { text, pages }, cap + 1);
    const moreLit = rawLitImages.length > cap || rawLitFigures.length > cap;
    const litImages = rawLitImages.length > cap ? rawLitImages.slice(0, cap) : rawLitImages;
    const litFigures = await attachFigureThumbs(
      rawLitFigures.length > cap ? rawLitFigures.slice(0, cap) : rawLitFigures,
      signal,
    );
    if (signal?.aborted || disposed) return { images: [], figures: [] };
    let meaning = null;
    maybeExpireTextUnavailable();
    const qText = meaningPrompt(text);
    const { words } = splitImageQuery(text);
    if (imageVectorsOn() && vStore && vStore.count() > 0 && qText && words.length > 0 && !textUnavailable && !index.status().vectorUnavailable) {
      const excludeKeys = new Set([...litImages, ...litFigures].map((r) => r.key));
      const allCandidates = figItems.length ? (imgItems.length ? imgItems.concat(figItems) : figItems) : imgItems;
      meaning = (async () => {
        if (disposed || !imageVectorsOn() || signal?.aborted) return [];
        const qVec = await embedQueryText(qText, signal);
        if (!qVec || signal?.aborted || disposed || !imageVectorsOn()) return [];
        const engine = clipEngine();
        const neutralVector = engine
          ? await getNeutralVector(engine, vStore.modelKey || clipModelInfo()?.key || "", vStore.dim || 512, signal)
          : null;
        if (signal?.aborted || disposed || !imageVectorsOn()) return [];
        const rawRows = searchImagesByMeaning(
          allCandidates,
          index.records,
          { text, pages, queryVector: qVec, neutralVector, vectors: vStore, excludeKeys },
          cap + 1,
        );
        const moreMeaning = rawRows.length > cap;
        const rows = moreMeaning ? rawRows.slice(0, cap) : rawRows;
        const withThumbs = await attachFigureThumbs(rows, signal);
        if (signal?.aborted || disposed || !imageVectorsOn()) return [];
        return moreMeaning ? { rows: withThumbs, more: true } : withThumbs;
      })();
    }
    return {
      images: litImages,
      figures: litFigures,
      ...(moreLit ? { more: true } : {}),
      ...(meaning ? { meaning } : {}),
    };
  };
  // PDF rows in the Add panel are named by what the PDF is (pdf-names.js). Built on first panel use.
  const MEANING_KEY = "plexus-diagram:panel-meaning";
  let pdfNames = null;
  let pdfListWanted = false;
  let pdfBlockList = null;
  // R7 L2-e: the list is a regex over every block (about 230 ms live). A reopen within a minute keeps it; a card
  // added or removed on this board still drops it at once.
  let pdfBlockAt = 0;
  const PDF_LIST_KEEP_MS = 60_000;
  let parsedUrlSet = null;
  const pdfBlocks = () => {
    if (pdfBlockList) return pdfBlockList;
    try { pdfBlockList = host?.listPdfBlocks?.(1000) || []; } catch { pdfBlockList = []; }
    pdfBlockAt = Date.now();
    return pdfBlockList;
  };
  let pdfText = null;
  let imageHelperClient = null;
  const imageHelper = () => {
    if (!imageHelperClient) {
      imageHelperClient = createHelperClient({
        settings: settingsProxy,
        setSetting: (id, value) => (typeof onSetDefaults === "function" ? onSetDefaults({ [id]: value }) : undefined),
        fetch: doc.defaultView?.fetch?.bind?.(doc.defaultView),
        storage: (() => { try { return doc.defaultView?.localStorage; } catch { return undefined; } })(),
      });
    }
    return imageHelperClient;
  };
  const pdfTextIndex = () => {
    if (!pdfText) {
      pdfText = createPdfTextIndex({
        budget: sharedBgBudget(),
        later: (fn, ms) => timers.later(fn, ms),
        indexedDB: doc.defaultView?.indexedDB,
        openPdf: (url) => openPdfForText({
          disposed,
          url,
          allow: firstPageAllowed,
          found: pdfJsForText(win, doc),
          open: (lib) => openPdfDocument(lib, url, { allow: firstPageAllowed }),
        }),
        onReady: (hash) => {
          try {
            if (pdfText?.paused?.()) return;
            panel?.refreshSearch?.("pdf-text", { hash });
          } catch { /* panel gone */ }
        },
      });
    }
    return pdfText;
  };
  let stopPdfTextFeed = null;
  const feedPdfText = () => {
    try { stopPdfTextFeed?.(); } catch { /* gone */ }
    // A timer, not the background budget. Creating the database has to happen when the panel
    // opens. Quiet time and requestIdleCallback were leaving it uncreated on a busy Roam window.
    stopPdfTextFeed = timers.later(() => {
      stopPdfTextFeed = null;
      if (disposed || !panel.isOpen()) return;
      void (async () => {
        const index = pdfTextIndex();
        try { await index.whenLoaded(); } catch { /* empty cache */ }
        if (disposed || !panel.isOpen()) return;
        let rows = [];
        try { rows = await partsIndex().get(); } catch { rows = []; }
        if (disposed) return;
        index.noteParsed(rows);
        const known = new Set((index.docs || []).map((doc) => doc.url).filter(Boolean));
        const jobs = unparsedPdfJobs(rows, pdfBlocks(), firstPageAllowed).filter((job) => !known.has(job.url));
        index.enqueue(jobs);
        try { panel.refreshSearch?.("pdf-text"); } catch { /* panel gone */ }
      })();
    }, 0);
  };
  const pdfNameInfo = new Map();
  const pdfNamesR = () => {
    if (pdfNames) return pdfNames;
    const idle = typeof win?.requestIdleCallback === "function"
      ? (fn) => { const id = win.requestIdleCallback(fn, { timeout: 1500 }); return () => { try { win.cancelIdleCallback(id); } catch { /* gone */ } }; }
      : (fn) => timers.later(fn, 30);
    pdfNames = createPdfNames({
      store: parseStoreShared(),
      lib: () => { const found = detectPdfjs(win); return found?.workerReady ? found.lib : null; },
      readParse: async (url) => {
        const doc = await readableParse(parseStoreShared(), url, { plainOptions: BUILTIN_OPTIONS });
        return doc ? { doc, title: parsedTitles.get(url) || parsedDocTitle(doc) } : null;
      },
      idle,
      onChange: (urls) => {
        if (disposed) return;
        panel.refreshPdfNames(urls);
        // A PDF card here whose identity just landed gets its title now: that card only, not the board.
        const landed = new Set(urls || []);
        const uids = [];
        for (const it of board()?.items.values() || []) {
          if (it.kind === "pdf" && landed.has(pdfMacroUrl(pdfSourceOfItem(it)))) uids.push(it.uid);
        }
        if (uids.length) {
          try { itemsR?.repaintItems?.(uids); } catch { /* paint */ }
          try { readPane?.refreshCards?.(); } catch { /* switcher */ }
        }
        notifyPdfNames(urls);
      },
      timers: warmTimers,
    });
    return pdfNames;
  };
  let identLoadStarted = false;
  identTitleOf = (url) => {
    if (!url) return "";
    const names = pdfNamesR();
    if (!identLoadStarted) {
      identLoadStarted = true;
      void names.load().then(() => {
        if (disposed) return;
        // A whole-board repaint only when a PDF card here now has a first-page title to show.
        let named = false;
        for (const it of board()?.items.values() || []) {
          if (it.kind === "pdf" && names.get(pdfMacroUrl(pdfSourceOfItem(it)))?.title) { named = true; break; }
        }
        if (!named) return;
        repaintPdfTitlesSoon();
      }).catch(() => {});
    }
    const got = names.get(url);
    return got && typeof got.title === "string" ? got.title : "";
  };
  // One sync name for chips and rows elsewhere: a card uid or a file url in, "" when nothing real is known.
  subs.push(setPdfNameResolver((key) => {
    const b = board();
    let item = b?.items.get(key);
    if (item?.kind !== "pdf") {
      item = null;
      for (const it of b?.items.values() || []) {
        if (it.kind === "pdf" && pdfMacroUrl(pdfSourceOfItem(it)) === key) { item = it; break; }
      }
    }
    if (item) return pdfDisplayTitle(item);
    const ident = pdfNames?.get(key) || null;
    return pdfRowName({
      parsedTitle: parsedTitles.get(key) || "",
      coverTitle: warmTitleOf(key)?.pageTitle || "",
      metaTitle: pdfMeta ? pdfMeta.title(key) : "",
      ident,
      url: key,
    }).title;
  }));
  const pdfNameOf = (card) => {
    const url = typeof card?.url === "string" ? card.url : "";
    const uid = typeof card?.uid === "string" ? card.uid : "";
    // Keyed by uid and url: Ask AI asks for parts with no PDF block uid, and one "" entry would name every PDF alike.
    const infoKey = `${uid}\n${url}`;
    let info = pdfNameInfo.get(infoKey);
    if (!info) {
      try { info = host?.pdfNameInfo?.(uid, url) || {}; } catch { info = {}; }
      // Only a real answer is kept: an empty one (no PDF page yet) is asked again next time.
      if (info.ownTitle || info.pdfPageTitle) pdfNameInfo.set(infoKey, info);
    }
    const names = pdfNamesR();
    const ident = names.get(url);
    const meta = ident?.meta && cleanPdfTitle(ident.meta).toLowerCase() !== String(ident.venue || "").toLowerCase() ? ident.meta : "";
    const named = pdfRowName({
      ownTitle: info.ownTitle || "",
      pdfPageTitle: info.pdfPageTitle || "",
      parsedTitle: parsedTitles.get(url) || "",
      coverTitle: warmTitleOf(url)?.pageTitle || "",
      metaTitle: meta || (pdfMeta ? pdfMeta.title(url) : ""),
      ident,
      url,
      pending: Boolean(url) && !ident && !names.known(url),
    });
    return { title: named.title, loading: named.loading, sub: pdfRowSub({ ident, pageTitle: card?.pageTitle || "", title: named.title }) };
  };
  const wantPdfNames = (cards, { front = false, all = false } = {}) => {
    const names = pdfNamesR();
    void names.want((cards || []).map((c) => c?.url).filter(Boolean), { front });
    if (!all || pdfListWanted) return;
    pdfListWanted = true;
    void names.want(pdfBlocks().map((r) => r.url));
  };
  let semantic = null;
  const semanticR = () => semantic || (semantic = createSemantic({ api: () => win?.roamAlphaAPI ?? globalThis.roamAlphaAPI }));
  const findRelatedFor = (item) => {
    const target = item?.target;
    if (!target || (target.kind === "page" ? !target.title : !target.uid)) return;
    let query = "";
    try { query = host?.relatedText?.(target) || ""; } catch { query = ""; }
    if (!query) query = String(item.title || item.string || "").slice(0, 600);
    const exclude = target.kind === "page" ? `[[${target.title}]]` : `((${target.uid}))`;
    panel.findRelated({ query, label: item.title || target.title || "this card", exclude });
  };
  const openPdfTextHit = (hit, { add = false, needle = "" } = {}) => {
    if (!hit || disposed) return false;
    const boardUid = pdfCardUidFor(hit.pdfUid || "", hit.url || "");
    const item = boardUid ? board()?.items.get(boardUid) : null;
    let next = hit;
    if (!item && !hit.pdfUid && !hit.blockUid && hit.url) {
      const block = (pdfBlocks() || []).find((row) => row && row.url === hit.url);
      if (block?.uid) next = { ...hit, pdfUid: block.uid };
    }
    const plan = pdfTextActivate(next, { add: add === true, item });
    if (!plan) return false;
    if (plan.action === "add") {
      if (hit.blockId) {
        void parseActions().sendParsedToBoard({
          sha256: hit.sha256, engine: hit.engine || "builtin", optsHash: hit.optsHash || "", ids: [hit.blockId],
          pdfUid: hit.pdfUid || "", pdfBlockUid: hit.pdfUid || "",
          kind: hit.kind === "table" || hit.kind === "figure" || hit.kind === "formula" ? hit.kind : "blocks",
        });
        return true;
      }
      const uid = next.pdfUid || hit.pdfUid || "";
      if (!uid) return false;
      addStringsBeside([`((${uid}))`]);
      return true;
    }
    if (plan.action === "sidebar") {
      const uid = next.pdfUid || hit.pdfUid || "";
      if (!uid) return false;
      try { host?.openInSidebar?.(uid, "block"); } catch { return false; }
      return true;
    }
    const openReader = (detail) => {
      if (disposed) return false;
      try { epubPane?.close?.({ notify: false }); } catch { /* pane */ }
      try { if (videoPane?.isOpen?.()) videoPane.close?.({ notify: false }); } catch { /* pane */ }
      try { webReader?.close?.(); } catch { /* pane */ }
      try { ensureReadPane().open?.(detail); } catch { return false; }
      return true;
    };
    const opened = openReader(plan);
    const hasFrac = Array.isArray(plan.frac) && plan.frac.length >= 4;
    const query = needle || hit.needle || hit.snippet?.hit || hit.text || "";
    const found = !hasFrac && hit.url ? detectPdfjs(win) : null;
    if (!hasFrac && found?.workerReady && query) {
      void (async () => {
        let handle = null;
        try {
          handle = await openPdfDocument(found.lib, hit.url, { allow: firstPageAllowed });
          if (disposed || !handle) return;
          const page = await handle.readPage(Number(hit.page) || 1);
          if (disposed) return;
          const frac = boxForQuery(page, hit.snippet?.hit || query);
          if (frac) openReader({ ...plan, frac });
        } catch { /* the page stays open */ }
        finally { try { await handle?.close?.(); } catch { /* gone */ } }
      })();
    }
    return opened;
  };
  // R7 L1-a: the Library button. Open on another tab: show the library; open on the library: close.
  const toggleLibrary = () => {
    if (panel.isOpen() && panel.currentTab() === "search") panel.close();
    else panel.open("search");
  };
  // R7 L1-b: "For this board" under Recent. Pages linked from a few cards here that are not on the board yet, read
  // one card per background slice (the Related source), after the library's first paint.
  const LIBRARY_VIEW_KEY = "plexus-diagram:library-view";
  const LIBRARY_NOT_ON_KEY = "plexus-diagram:library-not-on";
  let libraryPreviewInst = null;
  const libraryPreviewR = () => (libraryPreviewInst ||= createLibraryPreview({ host, budget: notedSpeedFlags().bgBudget === false || typeof globalThis.requestIdleCallback !== "function" ? null : sharedBgBudget(), later: (fn) => timers.later(fn, 0) }));
  const BOARD_SUGGEST_SEEDS = 6;
  const readBoardSuggestions = (cap) => new Promise((resolve) => {
    const b = board();
    if (!b || typeof host?.related !== "function") { resolve([]); return; }
    const seeds = [];
    for (const item of b.items.values()) {
      if (seeds.length >= BOARD_SUGGEST_SEEDS) break;
      if (!item || item.type === "section" || item.kind === "board" || item.target?.kind === "board") continue;
      const t = item.target;
      if (t?.kind === "page" && t.title) seeds.push({ kind: "page", title: t.title });
      else if (t?.kind === "block" && (t.refUid || t.uid)) seeds.push({ kind: "block", uid: t.refUid || t.uid });
      else if (item.uid) seeds.push({ kind: "block", uid: item.uid });
    }
    const out = [];
    const seen = new Set();
    let at = 0;
    const boardUid = root?.dataset?.board;
    const step = () => {
      if (disposed || at >= seeds.length || out.length >= cap) { resolve(out); return; }
      const key = seeds[at];
      at += 1;
      let list = [];
      try { list = host.related(key, 8, { boardUid }) || []; } catch { list = []; }
      for (const rel of Array.isArray(list) ? list : []) {
        const t = rel?.target || {};
        const string = t.kind === "page" && t.title ? `[[${t.title}]]` : t.uid ? `((${t.uid}))` : "";
        if (!string || seen.has(string) || isOnBoard(string)) continue;
        seen.add(string);
        out.push({ string, label: rel.relation || "related", text: rel.text || t.title || t.uid || "", kind: t.kind || "page" });
        if (out.length >= cap) break;
      }
      timers.bgIdle(step, "library-board", { direct: true });
    };
    timers.bgIdle(step, "library-board", { direct: true });
  });
  // R7 L1-h: one read per board. The answer is kept until the board, its item count or the session's edit epoch
  // changes, so every empty search after the first shows it without asking Roam again.
  let suggestMemo = null;
  const boardSuggestions = (cap = 12) => {
    const b = board();
    const epoch = session.editEpoch ?? 0;
    if (suggestMemo && suggestMemo.board === b && suggestMemo.size === b?.items?.size && suggestMemo.epoch === epoch && suggestMemo.cap === cap) return suggestMemo.result;
    const result = readBoardSuggestions(cap);
    suggestMemo = { board: b, size: b?.items?.size, epoch, cap, result };
    result.then((rows) => { if (suggestMemo?.result === result && disposed) suggestMemo = null; }, () => { if (suggestMemo?.result === result) suggestMemo = null; });
    return result;
  };
  let panelWidth = PANEL_WIDTH_DEFAULT;
  try {
    const stored = Number(storage?.getItem?.(PANEL_WIDTH_KEY));
    if (Number.isFinite(stored)) panelWidth = nextPanelWidth(stored, 0);
  } catch { /* private mode */ }
  const panel = createPanel({
    doc,
    root,
    host,
    timers,
    width: panelWidth,
    on: {
      addBeside: (entry, meta) => addStringsBeside([normalizeStackEntry(entry, meta)]),
      addMany: (entries) => addStringsBeside(entries),
      addStack: (entries) => addLibraryStack(entries),
      focusBoard: () => focusBoardAfterInsert(),
      boardRefs,
      confirm: (message) => {
        const ask = win?.confirm;
        if (typeof ask !== "function") return true;
        try { return ask(message) === true; } catch { return false; }
      },
      isOnBoard,
      boardSuggestions: (cap) => boardSuggestions(cap),
      goToCard,
      openInSidebar: openStringInSidebar,
      preview: libraryPreviewR(),
      loadLibraryView: () => { try { return storage?.getItem?.(LIBRARY_VIEW_KEY) || ""; } catch { return ""; } },
      saveLibraryView: (v) => { try { storage?.setItem?.(LIBRARY_VIEW_KEY, v); } catch { /* private mode */ } },
      // R8 LB-a: PDF covers for library cells, from the board's cover cache and cover code.
      libraryCover: libraryCoverSource,
      // R9 B3: roam-plexus drawings and shapes (chips, search, covers, open).
      plexus: libraryPlexus,
      // R8 LB-c: Space on a library result opens the board's Quick Look on a preview item (nothing written or placed).
      quickLook: (entry) => {
        const item = libraryQuickItem(entry, { blockString: (uid) => { try { return host?.blockString?.(uid); } catch { return ""; } } });
        return Boolean(item) && quicklook.open(item) === true;
      },
      isQuickLookOpen: () => quicklook.isOpen(),
      closeQuickLook: () => { quicklook.close(); },
      // R8 LB-b: Not on this board is kept per device with the panel's other choices.
      loadNotOnBoard: () => { try { return storage?.getItem?.(LIBRARY_NOT_ON_KEY) === "1"; } catch { return false; } },
      saveNotOnBoard: (v) => { try { if (v) storage?.setItem?.(LIBRARY_NOT_ON_KEY, "1"); else storage?.removeItem?.(LIBRARY_NOT_ON_KEY); } catch { /* private mode */ } },
      opened: (open) => {
        if (open) {
          try { storage?.setItem?.(LIBRARY_SEEN_KEY, "1"); } catch { /* private mode */ }
        }
        if (open) reconcileRightPanes("panel");
        else if (readPane?.isOpen?.()) readPane.setCoexistWidth?.(null, { notify: false });
        chrome.toolbar.setPanel(open);
        if (!open) {
          sendPending = null;
          indexWorked = false;
          cancelImgEnqueue();
          abortViewClip();
          textDownload = null;
          try { imgIndex?.stop?.(); } catch { /* gone */ }
          try { imgIndex?.cancelVectors?.({ cancelEngine: false }); } catch { /* gone */ }
          reportIndexStatus();
          pdfNames?.stop();
          // The feed's first idle slice is not the whole read. stop() also closes a document already opening.
          try { stopPdfTextFeed?.(); } catch { /* gone */ }
          stopPdfTextFeed = null;
          try { pdfText?.stop?.(); } catch { /* gone */ }
          resetImageCaches();
        }
        else {
          partsIdx?.invalidate();
          resetImageCaches();
          pdfNameInfo.clear();
          pdfListWanted = false;
          if (Date.now() - pdfBlockAt > PDF_LIST_KEEP_MS) pdfBlockList = null;
          parsedUrlSet = null;
          // The PDF list the keyword search matches names against: read after first paint, at most once a minute.
          timers.later(() => { if (!disposed && panel.isOpen()) pdfBlocks(); }, 0);
          feedPdfText();
          void pdfNamesR().load().then((n) => { if (n && !disposed && panel.isOpen()) panel.refreshPdfNames([]); });
        }
      },
      loadTypes: () => {
        try {
          const raw = storage?.getItem?.(LIB_TYPES_KEY);
          const list = raw ? JSON.parse(raw) : null;
          return Array.isArray(list) ? list : null;
        } catch { return null; }
      },
      pdfTitle: (url) => parsedTitles.get(url) || "",
      // Parsed PDFs filter: the parse store's urls, read once per 30 s (and again on each panel opening).
      parsedUrls: async () => {
        const now = Date.now();
        if (parsedUrlSet && now - parsedUrlSet.at < 30000) return parsedUrlSet.set;
        let list = [];
        try { list = (await parseStoreShared().parsedUrls?.()) || []; } catch { list = []; }
        parsedUrlSet = { at: now, set: new Set(list) };
        return parsedUrlSet.set;
      },
      isParsed: async (url) => { try { return Boolean(url) && Boolean(await parseStoreShared().findByUrl(url)); } catch { return false; } },
      highlightCount: (string) => { try { return host?.pdfCover?.(string)?.count || 0; } catch { return 0; } },
      userNames: () => { try { return host?.userNames?.() || []; } catch { return []; } },
      loadSort: () => { try { return storage?.getItem?.(SORT_KEY) || ""; } catch { return ""; } },
      saveSort: (id) => { try { storage?.setItem?.(SORT_KEY, id); } catch { /* private mode */ } },
      pdfName: (card) => pdfNameOf(card),
      wantPdfNames: (cards, opts) => wantPdfNames(cards, opts),
      pdfList: () => pdfBlocks(),
      pdfMatch: (url, terms) => {
        const ident = pdfNames?.get(url);
        return ident && identMatches(ident, terms) ? identHaystack(ident) : "";
      },
      semantic: {
        enabled: () => semanticR().enabled(),
        peek: (q) => semanticR().peek(q),
        search: (q, opts) => semanticR().search(q, opts),
      },
      loadMeaning: () => { try { return storage?.getItem?.(MEANING_KEY) !== "0"; } catch { return true; } },
      saveMeaning: (on) => { try { storage?.setItem?.(MEANING_KEY, on ? "1" : "0"); } catch { /* private mode */ } },
      saveTypes: (types) => { try { storage?.setItem?.(LIB_TYPES_KEY, JSON.stringify(types)); } catch { /* private mode */ } },
      searchImages: searchImageCards,
      // IMG-1: picture kinds for the Add panel's kind chips, and a kind set by hand (kept across reloads).
      // Counts read an index that is already open; they never open one (no DB before Search is used).
      imageKindCounts: () => { try { return imgIndex ? imageKindCounts(imgIndex.records) : {}; } catch { return {}; } },
      setImageKind: (key, kind) => imageIndex().setKind(key, kind),
      imageVectorsOn,
      typing: () => { cancelImgEnqueue(); imgIndex?.pause(); pdfText?.pause(); },
      searchPdfText: (query, limit) => {
        try { return pdfTextIndex().search(query, limit); } catch { return []; }
      },
      pdfDocMatches: (hash, text) => {
        try { return pdfTextIndex().docMatches(hash, text); } catch { return true; }
      },
      openPdfHit: (hit) => openPdfTextHit(hit, { add: false }),
      openPdfText: (hit, opts) => openPdfTextHit(hit, opts || {}),
      searchParts: async (query, limit) => {
        if (typeof host?.listPdfBlocks !== "function") return [];
        const rows = await partsIndex().get();
        try { pdfTextIndex().noteParsed(rows); } catch { /* index */ }
        return searchParts(rows, query, limit);
      },
      addPart: (payload) => { void parseActions().sendParsedToBoard(payload); },
      openPart: (row) => {
        if (!row || row.kind === "figure") return false;
        return openPdfTextHit(row, { add: false }) === true;
      },
      askPart: (row) => {
        void askAboutParsed({ pdfUid: pdfCardUidFor(row?.pdfUid || "", row?.url || "") || row?.pdfUid || "", url: row?.url || "", sha256: row?.sha256 || "", engine: row?.engine || "builtin", optsHash: row?.optsHash || "", blockId: row?.blockId || "", page: row?.page ?? null });
      },
      chartPart: (row) => {
        void chartAboutParsed({ pdfUid: pdfCardUidFor(row?.pdfUid || "", row?.url || "") || row?.pdfUid || "", url: row?.url || "", sha256: row?.sha256 || "", engine: row?.engine || "builtin", optsHash: row?.optsHash || "", blockId: row?.blockId || "" });
      },
      basketPart: (row) => {
        void addParsedToBasket({ pdfUid: pdfCardUidFor(row?.pdfUid || "", row?.url || "") || row?.pdfUid || "", url: row?.url || "", sha256: row?.sha256 || "", engine: row?.engine || "builtin", optsHash: row?.optsHash || "", blockId: row?.blockId || "", page: row?.page ?? null });
      },
      listBoards: () => Promise.resolve(host?.listBoards?.()).then((rows) => rows || []),
      openBoardByUid: (uid) => {
        if (sendPending) { const list = sendPending; sendPending = null; finishSend(list, uid); return; }
        if (onOpenDiagram) onOpenDiagram(uid);
        else host?.openBlock?.(uid);
      },
      addBoardCard: (uid) => addStringsBeside([shortcutString(uid)]),
      getOutline: () => boardContents(board()),
      // HEP-6: the folding Contents outline. Block ref titles come from what the host already holds (no Roam read).
      getContentsTree: ({ filter } = {}) => boardContentsTree(board(), { filter, resolve: (id) => host?.blockStringCached?.(id) ?? null }),
      boardKey: () => boardUid,
      contentsActive: () => (size.width > 0 && size.height > 0 ? activeInViewport(board(), visibleWorldRect(vp, size, 0), { rects: rects() }) : null),
      contentsMove: ({ uid, into }) => contentsMove(uid, into),
      outlineClick: (uid) => { fitSelection([uid]); ctl.select([uid]); },
      contentsClick: ({ kind, uid }) => {
        if (kind === "trail") {
          activeTrailUid = uid;
          const b = board();
          syncTrailPaint(b);
          const trail = b?.trails?.find((t) => t.uid === uid);
          const refs = (trail?.stops || []).map((st) => st?.ref).filter((ref) => ref && b.items.has(ref));
          if (refs.length) fitSelection(refs);
        } else if (kind === "view") {
          const view = board()?.views?.find((row) => row.uid === uid);
          if (!view?.v) return;
          // The saved frame lands beside the open panel, not under it.
          const rect = { x: view.v[0], y: view.v[1], w: view.v[2], h: view.v[3] };
          if (rect.w > 0 && rect.h > 0) animateViewport(fitViewport(rect, viewSize(), { padding: 0, maxZoom: 4, insets: fitInsets(rect) }));
        } else { fitSelection([uid]); ctl.select([uid]); }
      },
      isFullscreen: () => isFullscreen,
      openSidebarEditor: (item) => openItemInSidebar(item),
      openRef: (uid) => host?.openInSidebar?.(uid, "block"),
      focusInfoTab: (uid) => ctl.select([uid]),
      maxWidth: () => {
        const mountWidth = size.width || rootRect.width || Number(root.getBoundingClientRect?.()?.width) || 0;
        const readOpen = readPane?.isOpen?.() === true;
        if (!readOpen || !mountWidth) return PANEL_WIDTH_MAX;
        const readBox = readPane?.box?.() || { width: 360, stacked: mountWidth < 720 };
        return maxCoexistPanelWidth({
          mountWidth,
          readOpen,
          readWidth: readBox.width,
          readStacked: readBox.stacked,
          hasRail: root.classList.contains("pxd-root--rail"),
        });
      },
      rememberWidth: (w) => {
        const mountWidth = size.width || rootRect.width || Number(root.getBoundingClientRect?.()?.width) || 0;
        const readOpen = readPane?.isOpen?.() === true;
        const readBox = readOpen ? (readPane?.box?.() || { width: 360, stacked: mountWidth > 0 && mountWidth < 720 }) : null;
        const max = readOpen && mountWidth > 0
          ? maxCoexistPanelWidth({
            mountWidth,
            readOpen,
            readWidth: readBox.width,
            readStacked: readBox.stacked,
            hasRail: root.classList.contains("pxd-root--rail"),
          })
          : PANEL_WIDTH_MAX;
        const next = nextPanelWidth(w, 0, { max });
        panelWidth = next;
        try { storage?.setItem?.(PANEL_WIDTH_KEY, String(next)); } catch { /* private mode */ }
      },
      listViews: () => {
        const b = board();
        // Each map draws only the cards that meet its frame, 40 at most (the same filter as the region preview).
        return (b?.views || []).map((view) => ({ ...view, items: viewMapModel(b, view.v, view.ids).cards.map((card) => card.rect) }));
      },
      goView: (uid) => goToView(uid),
      copyView: (uid) => {
        try { globalThis.navigator?.clipboard?.writeText?.(`((${uid}))`); } catch { /* clipboard is a manual check */ }
      },
      renameView: (uid) => renameSavedView(uid),
      deleteView: (uid) => {
        Promise.resolve(session.deleteView?.(uid)).then(() => { if (!disposed) panel.refreshViews?.(); }).catch(() => {});
      },
      contextLine: (subject) => contextLineFor(subject),
      loadJournal: async (date) => {
        try {
          if (typeof host?.dailyBlocks === "function") return await Promise.resolve(host.dailyBlocks(date));
        } catch { /* a missing day is an empty list */ }
        return { rows: [] };
      },
      // R7 L2: the calendar's remembered choices, the daily pages on this board, a day added at the view centre, a run
      // placed by the Calendar tool's insert, and its dialog for the rest. The month reads are made in the panel.
      storage,
      pagesOnBoard: () => {
        const titles = new Set();
        for (const item of board()?.items.values() || []) if (item.kind === "page" && item.target?.title) titles.add(item.target.title);
        return titles;
      },
      addDays: (dates) => { measure(); addDaily(dates, screenToWorld(vp, { x: size.width / 2, y: size.height / 2 })); },
      placeDays: (choice) => { measure(); void insertCalendar(choice, screenToWorld(vp, { x: size.width / 2, y: size.height / 2 })); },
      moreDayOptions: (span, { from = null } = {}) => openCalendar({ range: span, returnTo: from || doc.activeElement }),
      listChanged: () => changedModel(),
      loadChanged: () => refreshChanged(),
      selectChanged: (uid) => { fitSelection([uid]); ctl.select([uid]); },
      listTrails: () => board()?.trails || [],
      activeTrail: () => currentTrail(board())?.uid || "",
      stopTitle: (ref) => board()?.items.get(ref)?.title || ref,
      selectTrail: (uid) => { activeTrailUid = uid; syncTrailPaint(board()); },
      newTrail: () => askTrailName("", (caption) => {
        Promise.resolve(session.createTrail?.(caption)).then((id) => { if (id) activeTrailUid = id; }).catch(() => {});
      }),
      renameTrail: (uid) => {
        const trail = (board()?.trails || []).find((t) => t.uid === uid);
        askTrailName(trail?.name || "", (caption) => { void session.renameTrail?.(uid, caption); });
      },
      deleteTrail: (uid) => { void session.deleteTrail?.(uid); if (activeTrailUid === uid) activeTrailUid = null; },
      moveStop: (stopUid, index) => { void session.moveStop?.(stopUid, index); },
      walkTrail: (uid, fromRef) => { if (uid) activeTrailUid = uid; startWalk("trail", fromRef); },
      ensureTimeline: () => loadTimelineRows(),
      openDay: (pageUid) => { try { host?.openInSidebar?.(pageUid, "block"); } catch { /* host */ } },
      showOnBoard: (uids) => pulseTimeline(uids),
      style: {
        setItemStyle: (patch) => { if (selection.items.length) void session.setItemStyle?.(selection.items, patch); },
        resetItems: () => { if (selection.items.length) void session.resetItemStyle?.(selection.items); },
        setSectionStyle: (patch) => { if (selection.items.length) void session.setSectionStyle?.(selection.items, patch); },
        resetSections: () => { if (selection.items.length) void session.resetSectionStyle?.(selection.items); },
        setEdge: (patch) => { if (selection.edge) void session.updateEdge?.(selection.edge, patch); },
        resetEdge: () => { if (selection.edge) void session.updateEdge?.(selection.edge, { dir: "one", route: "curve", dash: "solid", weight: 1, color: null }); },
        setDefaults: (patch) => { void session.setSectionDefaults?.(patch); },
        resetDefaults: () => { void session.resetSectionDefaults?.(); },
        setBackground: (patch) => {
          Promise.resolve(session.setBoardBackground?.(patch)).then((ok) => { if (ok === false && !disposed) toast("This board can't store a background"); }).catch(() => {});
        },
      },
    },
  });
  reconcileRightPanes = (opening = "resize") => {
    if (disposed || sheddingRight) return;
    const liveW = Number(root.getBoundingClientRect?.()?.width) || 0;
    const mountWidth = liveW || size.width || rootRect.width || 0;
    const panelOpen = panel.isOpen?.() === true;
    const readOpen = readPane?.isOpen?.() === true;
    if (!panelOpen && !readOpen) return;
    if (panelOpen && !readOpen) {
      if (panel.currentWidth?.() !== panelWidth) panel.setWidth?.(panelWidth);
      return;
    }
    if (readOpen && !panelOpen) {
      if (opening !== "split") readPane?.setCoexistWidth?.(null, { notify: false });
      return;
    }
    const readBox = opening === "split"
      ? (readPane?.box?.() || { width: 360, stacked: mountWidth > 0 && mountWidth < 720 })
      : (readPane?.preferredBox?.() || readPane?.box?.() || { width: 360, stacked: mountWidth > 0 && mountWidth < 720 });
    const plan = panelShedPlan({
      mountWidth,
      panelOpen,
      readOpen,
      panelWidth,
      readWidth: readBox.width,
      readStacked: readBox.stacked,
      hasRail: root.classList.contains("pxd-root--rail"),
      opening: opening === "split" ? "resize" : opening,
    });
    sheddingRight = true;
    try {
      if (plan.fitsBoth) {
        panel.setWidth?.(plan.panelWidth);
        if (opening !== "split") {
          const cap = plan.readWidth < readBox.width ? plan.readWidth : null;
          readPane?.setCoexistWidth?.(cap, { notify: false });
        }
        return;
      }
      if (plan.closePanel && panelOpen) {
        panel.close();
        if (opening !== "split") readPane?.setCoexistWidth?.(null, { notify: false });
      }
      if (plan.closeRead && readOpen) {
        readPane?.close?.({ notify: true });
        panel.setWidth?.(panelWidth);
      }
    } finally {
      sheddingRight = false;
    }
  };
  let viewDialog = null;
  let regionDelete = null;
  let cardFocusPop = null;
  const closeViewDialog = () => {
    viewDialog?.close();
    viewDialog = null;
  };
  const closeRegionDelete = () => {
    regionDelete?.close();
    regionDelete = null;
  };
  const closeCardFocus = () => {
    cardFocusPop?.close();
    cardFocusPop = null;
  };
  onFail.unshift(() => closeCardFocus());
  const tidyBlocked = (b, targetUids) => {
    if (isBoardLocked(b)) return true;
    for (const id of targetUids || []) {
      const it = b?.items?.get(id);
      if (!it) continue;
      if (isItemLocked(it, b)) return true;
      if (it.type === "section" && (it.members || []).some((m) => isItemLocked(b.items.get(m), b))) return true;
    }
    return false;
  };
  const openCardFocus = (item) => {
    if (!item || item.type !== "card") return;
    closeCardFocus();
    const blocks = itemsR.blocksForCard?.(item.uid) || [];
    const cardEl = root.querySelector?.(`[data-uid="${item.uid}"]`);
    const anchor = cardEl?.getBoundingClientRect?.() || null;
    cardFocusPop = openCardFocusPopover({
      doc,
      root,
      anchor,
      title: item.title || item.target?.title || "",
      blocks,
      selectedUids: item.focus || null,
      onApply: (uids) => { void session.setCardFocus?.(item.uid, uids); },
      onShowAll: () => { void session.setCardFocus?.(item.uid, null); },
      onClose: () => { cardFocusPop = null; },
    });
  };
  let cutting = false; // a cut carries its regions in the clip snapshot, so it does not ask
  const regionsLostBy = (uids) => {
    const b = board();
    let count = 0;
    let first = null;
    for (const uid of uids || []) {
      const item = b?.items.get(uid);
      if (item?.kind !== "image") continue;
      const rows = imageRegionRows(item.content);
      count += rows.length;
      first = first || rows[0]?.uid || null;
    }
    return { count, first };
  };
  const viewSize = () => (size.width > 0 && size.height > 0 ? size : { width: 800, height: 560 });
  const sectionCaptions = () => {
    const b = board();
    if (!b) return [];
    const world = rects();
    const out = [];
    for (const item of b.items.values()) {
      if (item.type !== "section") continue;
      out.push({ title: item.title, rect: world.get(item.uid) });
    }
    return out;
  };
  askTrailName = (caption, onSave) => {
    askView({
      caption: caption || "",
      showCopy: false,
      dialogLabel: "Trail name",
      onSave: ({ caption: next }) => onSave?.(next),
    });
  };
  const askView = ({ caption, showCopy, dialogLabel, onSave }) => {
    closeViewDialog();
    viewDialog = openViewDialog(doc, {
      caption,
      showCopy,
      dialogLabel,
      onSave: (result) => {
        closeViewDialog();
        onSave(result);
      },
      onCancel: () => closeViewDialog(),
    });
    root.append(viewDialog.el);
    viewDialog.focus();
  };
  const commitView = ({ caption, v, ids, copy }) => {
    const pending = session.addView?.({ caption, v, ids });
    if (copy && pending?.uid) {
      try { globalThis.navigator?.clipboard?.writeText?.(`((${pending.uid}))`); } catch { /* clipboard is a manual check */ }
    }
    Promise.resolve(pending).then(() => { if (!disposed) panel.refreshViews?.(); }).catch(() => {});
  };
  const saveCameraView = () => {
    const b = board();
    if (!b || disposed) return;
    const rect = visibleWorldRect(vp, viewSize(), 0);
    const centerPt = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
    askView({
      caption: captionForView(sectionCaptions(), centerPt, b.title),
      showCopy: true,
      onSave: ({ caption, copy }) => commitView({ caption, v: rect, ids: [], copy }),
    });
  };
  const saveSelectionView = (picked) => {
    const b = board();
    if (!b || disposed) return;
    const list = (picked || []).filter((id) => b.items.has(id)).slice(0, 24);
    const world = list.map((id) => rects().get(id)).filter(Boolean);
    const rect = selectionViewRect(world);
    if (!rect) return;
    const centerPt = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
    askView({
      caption: captionForView(sectionCaptions(), centerPt, b.title),
      showCopy: true,
      onSave: ({ caption, copy }) => commitView({ caption, v: rect, ids: list, copy }),
    });
  };
  const renameSavedView = (uid) => {
    const view = board()?.views?.find((row) => row.uid === uid);
    if (!view) return;
    askView({
      caption: view.caption,
      showCopy: false,
      onSave: ({ caption }) => {
        Promise.resolve(session.renameView?.(uid, caption)).then(() => { if (!disposed) panel.refreshViews?.(); }).catch(() => {});
      },
    });
  };
  const goToView = (uid) => {
    const view = board()?.views?.find((row) => row.uid === uid);
    if (!view?.v) return;
    const next = viewportFromWorldRect({ x: view.v[0], y: view.v[1], w: view.v[2], h: view.v[3] }, viewSize());
    if (next) setViewport(next);
  };
  openInfo = () => {
    const it = singleItem();
    if (it && it.type !== "section") panel.addInfoTab(it);
    else panel.open("info");
  };
  const syncProps = () => {
    const b = board();
    if (!b) return;
    panel.setStyleState?.({
      items: selection.items.map((id) => b.items.get(id)).filter(Boolean),
      edge: selection.edge ? b.edges.get(selection.edge) : null,
      board: b,
    });
  };
  const menu = createMenu({
    doc,
    root,
    motion: () => setting("motion", "full"),
    timers: { setTimeout: (fn, ms) => timers.later(fn, ms, "menu-hover"), clearTimeout: (cancel) => { if (typeof cancel === "function") cancel(); } },
    galleries: typeof shapeGallery === "function" ? {
      shape: ({ pick }) => shapeGallery({ onPick: (shape) => pick(`new-shape:${shape}`), current: pendingStyle.shape?.shape || null }),
    } : null,
    on: {
      pick: (id) => onMenuPick(id),
      closed: () => {
        menuCtx = null;
        chrome.toolbar.moreButton?.setAttribute?.("aria-expanded", "false");
        chrome.toolbar.newButton?.setAttribute?.("aria-expanded", "false");
      },
    },
  });
  const quicklook = createQuickLook({
    doc,
    root,
    host,
    timers,
    on: {
      getRefCount: (item) => badgeCache.get(badgeKeyOf(item))?.stats?.refs,
      titleOf: (item) => (item?.libPdf ? item.title || "" : pdfDisplayTitle(item)),
      pdfOf: (item) => (item?.libPdf ? { url: item.libPdf.url || "", page: 1 } : { url: pdfUrlOf(item.uid), page: pdfFlip?.pageOf?.(item.uid) || 1 }),
      pictures: () => {
        const b = board();
        if (!b) return [];
        const rs = rects();
        return boardPictures(b, pictureResolver(host), (uid) => rs?.get?.(uid));
      },
      itemOf: (uid) => board()?.items?.get?.(uid) || null,
      imageInfo: async (url) => {
        if (!url) return null;
        const index = imageIndex();
        await index.load();
        return index.records?.get?.(url) || null;
      },
      proxyImage: async (url) => {
        if (readSetting("image-proxy-read") !== true) return null;
        const proxyUrl = host?.corsProxyUrl?.() || "";
        if (!proxyUrl || !isProxyableUrl(url)) return null;
        const winFetch = doc.defaultView?.fetch?.bind?.(doc.defaultView) || globalThis.fetch?.bind?.(globalThis);
        const got = await fetchViaProxy(url, { proxyUrl, fetch: winFetch });
        return got.ok ? got.blob : null;
      },
      moreLike: (entry) => {
        if (!entry?.url || disposed) return;
        laterCtl.close();
        panel.moreLike?.({ key: entry.url, name: entry.name || "Image", fromBoard: true });
      },
      toast: (message) => { if (!disposed) toast(message); },
      // R9 B3: a library drawing or shape's picture (roam-plexus thumbnail or the shape's SVG), never a Roam render.
      libraryPicture: (pic) => plexusLib.picture(pic),
    },
  });
  const presenter = createPresenter({
    doc,
    root,
    timers,
    on: {
      step: (s) => { presentSet = s.members; fitTo(s.rect, { maxZoom: 1.2 }); applyFocus(); },
      exit: () => { presentSet = null; applyFocus(); },
    },
  });
  const startPresent = (only) => {
    quicklook.close();
    const opts = only ? { only } : undefined;
    if (!presenter.start(board(), rects(), opts)) toast("Nothing to present");
  };
  startWalk = (mode, fromRef) => {
    quicklook.close();
    const b = board();
    if (!b) return false;
    const world = rects();
    const vis = visibleWorldRect(vp, viewSize(), 0);
    let stops = walkStops(b, world, { mode, screen: vis, trail: currentTrail(b) });
    if (fromRef) {
      const at = stops.findIndex((stop) => stop.uid === fromRef);
      if (at > 0) stops = stops.slice(at);
    }
    if (!presenter.start(b, world, { stops })) { toast("Nothing to walk"); return false; }
    return true;
  };
  chrome.minimap.setVisible(setting("show-minimap", true) !== false);
  chrome.toolbar.setLinkMode(linkMode);

  const cycleLinks = () => {
    linkMode = LINK_MODES[(LINK_MODES.indexOf(linkMode) + 1) % LINK_MODES.length];
    chrome.toolbar.setLinkMode(linkMode);
    session.setLinkMode?.(linkMode);
  };

  // Legend visibility is view state. Hiding a name filters the paint; it does not write.
  const hiddenAttrs = new Set();
  const legend = el("div", "pxd-legend pxd-chrome", root);
  legend.hidden = true;
  legend.setAttribute("hidden", "");
  // Fallback with no ResizeObserver: one read of the toolbar box, deferred to a frame (never right after a DOM write).
  syncLegendTop = () => {
    const tb = chrome.toolbar?.el;
    if (!tb) return;
    writeLegendTop(tb.getBoundingClientRect?.()?.height || tb.offsetHeight || 0);
  };
  let legendTopFrame = false;
  const deferLegendTop = () => {
    if (legendTopFrame || typeof globalThis.ResizeObserver === "function") return;
    legendTopFrame = true;
    timers.frame(() => { legendTopFrame = false; if (!disposed) syncLegendTop(); });
  };
  const attrStyleMap = () => parseAttrStyles(setting("attr-styles", ""));
  const paintedLinks = () => styleAttrLinks(session.links || [], attrStyleMap(), hiddenAttrs);
  // SW5-A: memoized on what the legend shows (rows, colours, on/off, view mode). A render, zoom or new card with the
  // same rows writes nothing (it used to replace every row and measure the toolbar each time).
  let legendKey = null;
  const legendStats = { paints: 0, skips: 0 };
  const paintLegend = () => {
    const rows = attrLegend(session.links || [], hiddenAttrs, attrStyleMap());
    const off = !rows.length || tableMode || kanbanMode || galleryMode;
    let key = off ? "off" : "";
    if (!off) for (const row of rows) key += `${row.name}\u0001${row.color}\u0001${row.on ? 1 : 0}\u0002`;
    if (key === legendKey) { legendStats.skips += 1; return; }
    legendKey = key;
    legendStats.paints += 1;
    legend.replaceChildren();
    if (off) {
      legend.hidden = true;
      legend.setAttribute("hidden", "");
      return;
    }
    deferLegendTop();
    legend.hidden = false;
    legend.removeAttribute("hidden");
    for (const row of rows) {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = `pxd-legend__row pxd-c-${row.color}${row.on ? "" : " is-off"}`;
      btn.setAttribute("data-attr", row.name);
      btn.setAttribute("aria-pressed", row.on ? "true" : "false");
      btn.title = row.on ? `Hide ${row.name}` : `Show ${row.name}`;
      btn.setAttribute("aria-label", btn.title);
      btn.textContent = row.name;
      legend.append(btn);
    }
  };
  legendForMode = () => { if (!disposed) paintLegend(); };
  listen(legend, "click", (ev) => {
    const btn = ev.target?.closest?.(".pxd-legend__row");
    if (!btn || disposed) return;
    ev.preventDefault();
    ev.stopPropagation();
    const name = btn.getAttribute("data-attr") || "";
    if (!name) return;
    if (hiddenAttrs.has(name)) hiddenAttrs.delete(name);
    else hiddenAttrs.add(name);
    if (selection.link) {
      const current = (session.links || []).find((l) => l.key === selection.link);
      const shown = current?.kind === "attr" ? current.labels?.[0] : "";
      if (shown && hiddenAttrs.has(shown)) selection.link = null;
    }
    dirty.links = true;
    dirty.selection = true;
    schedule();
  });

  // ------------------------------------------------------------ board search
  const nestedBoards = (b) => {
    const out = [];
    if (!b || typeof host?.pullBoard !== "function") return out;
    const seen = new Set();
    for (const item of b.items.values()) {
      const target = item.kind === "board" ? item.uid : (item.kind === "block" ? boardTargetOf(item.uid) : null);
      if (!target || target === b.uid || seen.has(target)) continue;
      seen.add(target);
      let raw = null;
      try { raw = host.pullBoard(target, { prime: false }); } catch { raw = null; }
      if (!raw) continue;
      let child = null;
      try { child = buildBoard(raw); } catch { child = null; }
      if (child?.items) out.push({ parentUid: item.uid, board: child });
    }
    return out;
  };
  const paintSearch = (b, hits, q) => {
    const bright = new Set((hits || []).map((h) => h.focus));
    canvasSearch = q ? bright : null;
    if (overviewCanvasOn()) { ovDirty = true; paintOverviewCanvas(); }
    for (const item of b?.items.values() || []) {
      const shell = itemsR.shellOf(item.uid);
      const on = Boolean(q) && bright.has(item.uid);
      shell?.classList.toggle("pxd-item--dim", Boolean(q) && !on);
      shell?.classList.toggle("pxd-item--hit", on);
    }
    const edges = q ? new Set((hits || []).filter((h) => h.kind === "edge").map((h) => h.uid)) : null;
    edgesR.setSearch(edges);
  };
  let hay = null;
  let searchScan = null;
  let searchScans = 0;
  let searchKeys = 0;
  const SEARCH_DEBOUNCE_MS = 120;
  let hayStop = null;
  let hayNoted = false;
  let hayNestsReady = false;
  let hayNests = [];
  let hayPlan = null;
  const blockResolve = (uid) => {
    try { return host?.blockString?.(uid) ?? null; } catch { return null; }
  };
  const imageTextResolve = (item, resolvedText, resolveFn = blockResolve, preKeys = null) => {
    const records = imgIndex?.records;
    if (!records || !records.size || !item) return "";
    const keys = Array.isArray(preKeys) ? preKeys : extractItemImageKeys(item, resolvedText, resolveFn);
    if (!keys.length) return "";
    const texts = [];
    for (let i = 0; i < keys.length; i += 1) {
      const rec = records.get(keys[i]);
      if (rec && !rec.failed && typeof rec.text === "string" && rec.text) texts.push(rec.text);
    }
    return texts.join("\n");
  };
  const ensureHay = () => {
    if (!hay) hay = createHayIndex({ resolve: blockResolve, imageText: imageTextResolve });
    return hay;
  };
  const openBoardFind = () => {
    hay?.refreshImages?.(board());
    chrome.search.open();
  };
  let hayNestResets = 0;
  let hayNestSig = 0;
  const resetHayNests = () => {
    hayNestResets += 1;
    hayPlan = null;
    hayNests = [];
    hayNestsReady = false;
    hayNoted = false;
  };
  const hayNestTarget = (item) => {
    if (item?.kind === "board") return item.uid;
    if (item?.kind === "block" && item.target?.uid) {
      const text = ensureHay().blockText(item.target.uid);
      if (classifyString(text || "").kind === "board") return item.target.uid;
    }
    return null;
  };
  // SW5-A: a structural change (a card added, deleted or moved, an arrow drawn) re-pulled every nested board and
  // re-noted the whole index (208 ms on connect, 207 ms on undo). The nests change only when a nested-board card or
  // a board ref is added or removed, so the changed uids are checked against the planned nests first; anything else is
  // left to ix.touch, which sweeps membership in slices. No dirty set, or a plan still discovering: reset as before.
  const nestsChanged = (b, d) => {
    const plan = hayPlan;
    if (!plan || plan.discovering || !b || !d || plan.uid !== b.uid || typeof d[Symbol.iterator] !== "function") return true;
    let parents = plan.parents;
    if (!parents) { parents = new Set(plan.list.map((spec) => spec.parentUid)); plan.parents = parents; }
    for (const uid of d) {
      if (parents.has(uid)) return true;
      const item = b.items.get(uid);
      if (!item) continue;
      const target = hayNestTarget(item);
      if (target && target !== b.uid && !plan.seen.has(target)) return true;
    }
    return false;
  };
  // One nested pull per slice and at most HAY_NEST_MS of discovery. Block-ref text is cached on the index, so a key
  // never calls the host.
  const HAY_NEST_MS = 4;
  const advanceNests = (b, deadline = null) => {
    const ix = ensureHay();
    if (!hayPlan || hayPlan.uid !== b.uid) {
      hayPlan = { uid: b.uid, items: [...b.items.values()], di: 0, list: [], seen: new Set(), pi: 0, discovering: true };
      hayNests = [];
    }
    const plan = hayPlan;
    const t0 = globalThis.performance?.now?.() ?? Date.now();
    const elapsed = () => (globalThis.performance?.now?.() ?? Date.now()) - t0;
    const out = () => elapsed() >= HAY_NEST_MS || (deadline && typeof deadline.timeRemaining === "function" && deadline.timeRemaining() <= 0);
    while (plan.discovering) {
      if (plan.di >= plan.items.length) { plan.discovering = false; break; }
      if (plan.di > 0 && (plan.di & 31) === 0 && out()) return "yield";
      const item = plan.items[plan.di++];
      const target = item?.kind === "board" || item?.kind === "block" ? hayNestTarget(item) : null;
      if (!target || target === b.uid || plan.seen.has(target)) continue;
      plan.seen.add(target);
      plan.list.push({ parentUid: item.uid, target });
    }
    if (plan.pi < plan.list.length) {
      const spec = plan.list[plan.pi++];
      let raw = null;
      try { raw = host?.pullBoard?.(spec.target, { prime: false }); } catch { raw = null; }
      let child = null;
      if (raw) { try { child = buildBoard(raw); } catch { child = null; } }
      if (child?.items) hayNests.push({ parentUid: spec.parentUid, board: child });
      return "yield";
    }
    return "done";
  };
  const hayPart = (deadline) => {
    if (notedSpeedFlags().searchHay === false) return true;
    const b = board();
    if (!b?.items) return true;
    const ix = ensureHay();
    if (!hayNestsReady) {
      if (advanceNests(b, deadline) === "yield") return "yield";
      hayNestsReady = true;
    }
    if (!hayNoted) {
      ix.note(b, hayNests);
      hayNoted = true;
    }
    return ix.step(deadline);
  };
  const armHay = () => {
    if (notedSpeedFlags().searchHay === false) return;
    if (hayStop) return;
    const ix = ensureHay();
    if (hayNoted && hayNestsReady && ix.ready()) return;
    hayStop = sharedBgBudget().run((deadline) => {
      let res = false;
      try { res = hayPart(deadline); }
      catch (err) { res = true; console.error("[plexus-diagram] search hay", err); }
      if (res === true) { hayStop = null; return true; }
      return res === "yield" ? "yield" : false;
    }, { partMs: 6, label: "search-hay", direct: () => !disposed && Boolean(chrome?.search?.isOpen?.()) });
  };
  const cancelSearchScan = () => {
    if (!searchScan) return;
    const cancel = searchScan;
    searchScan = null;
    cancel();
  };
  const writeSearchCount = (text) => {
    const countEl = root.querySelector(".pxd-search__count");
    const node = countEl?.firstChild;
    if (node?.nodeType === 3) { if (node.textContent !== text) node.textContent = text; }
    else if (countEl) countEl.textContent = text;
  };
  const runSearchScan = () => {
    const cancel = searchScan;
    searchScan = null;
    if (cancel) cancel();
    if (disposed) return;
    const b = board();
    const q = searchQuery;
    if (!b || !q) return;
    if (notedSpeedFlags().searchHay !== false) {
      const ix = ensureHay();
      if (ix.ready()) searchMatches = ix.find(b, q);
      else {
        searchMatches = findOnBoard(b, q, nestedBoards(b), blockResolve, imageTextResolve);
        searchScans += 1;
      }
    } else {
      searchMatches = findOnBoard(b, q, nestedBoards(b), blockResolve, imageTextResolve);
      searchScans += 1;
    }
    paintSearch(b, searchMatches, q);
    writeSearchCount(String(searchMatches.length));
  };
  const searchFilter = (text) => {
    const b = board();
    const q = String(text || "").trim().toLowerCase();
    const starting = !searchQuery && Boolean(q);
    searchQuery = q;
    searchIndex = -1;
    setRootFlag("searching", Boolean(q));
    if (!q) {
      cancelSearchScan();
      searchMatches = [];
      paintSearch(b, searchMatches, q);
      return 0;
    }
    searchKeys += 1;
    if (notedSpeedFlags().searchHay !== false && b) {
      const ix = ensureHay();
      if (ix.ready()) {
        if (starting) ix.refreshImages(b);
        cancelSearchScan();
        searchMatches = ix.find(b, q);
        paintSearch(b, searchMatches, q);
        return searchMatches.length;
      }
      armHay();
      // A 1,500-card cold scan is the 280 ms key. A normal board still answers on the key.
      if (gestureJobsOn() && gestureBoardBig()) {
        cancelSearchScan();
        const prev = searchMatches.length;
        // The board window, so a test clock can flush this wait. No window: the shared timer.
        const view = root.ownerDocument?.defaultView || globalThis.window;
        if (view && typeof view.setTimeout === "function") {
          const id = view.setTimeout(() => runSearchScan(), SEARCH_DEBOUNCE_MS);
          searchScan = () => { view.clearTimeout(id); };
        } else searchScan = timers.later(() => runSearchScan(), SEARCH_DEBOUNCE_MS);
        return prev;
      }
    }
    cancelSearchScan();
    searchMatches = b ? findOnBoard(b, q, nestedBoards(b), blockResolve, imageTextResolve) : [];
    searchScans += 1;
    paintSearch(b, searchMatches, q);
    return searchMatches.length;
  };
  const searchNext = (dir = 1) => {
    if (searchScan) runSearchScan();
    if (!searchMatches.length) return;
    searchIndex = (searchIndex + dir + searchMatches.length) % searchMatches.length;
    const hit = searchMatches[searchIndex];
    if (hit?.focus && board()?.items.has(hit.focus)) {
      ctl.select([hit.focus]);
      fitSelection([hit.focus]);
    }
    paintSearch(board(), searchMatches, searchQuery);
    const countEl = root.querySelector(".pxd-search__count");
    // PERF5-P3: edit the count's text node in place (a child-list change restyles every shell under Roam's :has()).
    const label = `${searchIndex + 1}/${searchMatches.length}`;
    const node = countEl?.firstChild;
    if (node?.nodeType === 3) { if (node.textContent !== label) node.textContent = label; } else if (countEl) countEl.textContent = label;
  };

  // ------------------------------------------------------------ editing
  let enteringEdit = 0;
  let makingChildFor = null;
  const enterEdit = async (uid, opts) => {
    // DC: a drop chute's string is its target's reference, not text to edit.
    if (board()?.items.get(uid)?.chute) return false;
    // S1-b: a mind map has no card editor; editing it edits its root node.
    if (board()?.items.get(uid)?.mind) {
      ctl.select([uid]);
      setMindSel(uid, uid);
      await runMindAction({ action: "edit" }, uid, uid);
      return true;
    }
    // The bar goes on the press, not after Roam's hydrate wait.
    cancelHoverGrace();
    hoverUid = null;
    chrome.ctx.hide();
    chromeZoneCache = null;
    enteringEdit += 1;
    try {
      ctl.select([uid]);
      itemsR.ensureShell?.(uid);
      // Editing at map zoom is unreadable: bring the card to a working zoom first.
      if (tier !== "detail") { fitSelection([uid]); applyLod(); scheduleContent(); }
      // v3.49: an existing note or block card (double-click, Enter) has no textarea for ~100 ms while Roam mounts the
      // editor; keys typed then went to board shortcuts (h, r, t, n). Keep them for the textarea, as for a new card.
      const armedHere = !typeAhead.isArmed() && armsOnEdit(uid);
      if (armedHere) typeAhead.arm();
      // Keys typed ahead go in the frame the textarea takes focus. flush() is a no-op once it has replayed.
      const onReady = (input) => {
        try { opts?.onReady?.(input); } catch { /* caller */ }
        typeAhead.flush(input || doc.activeElement);
      };
      const ok = await itemsR.enterEdit(uid, { ...(opts || {}), onReady });
      if (ok) {
        chrome.ctx.hide();
        typeAhead.flush(doc.activeElement);
        // The edit opened but no card textarea has focus: stop holding keys so they reach whatever has it.
        if (armedHere && typeAhead.isArmed()) typeAhead.cancel();
      } else {
        typeAhead.cancel();
        if (!disposed && !itemsR.isEditing()) { dirty.selection = true; schedule(); }
      }
      return ok;
    } finally {
      enteringEdit = Math.max(0, enteringEdit - 1);
    }
  };
  // Only note and block cards edit in a Roam textarea mounted after the gesture. Not when a card textarea already has
  // focus (moving between rows), not page cards, stickies, tables or images.
  const armsOnEdit = (uid) => {
    const item = board()?.items.get(uid);
    if (!item || item.type !== "card" || (item.kind !== "note" && item.kind !== "block")) return false;
    const active = doc.activeElement;
    if (String(active?.tagName || "").toLowerCase() === "textarea" && root.contains?.(active)) return false;
    return true;
  };
  // Cards/text created by a gesture and left empty are removed on edit exit (no junk cards).
  const freshItems = new Set();
  const freshTasks = new Set();
  const defaultTaskProject = () => String(setting("task-default-project", "") || "").trim().replace(/^\[\[|\]\]$/g, "");
  // The default project is applied once, when the new task has text, through Better Tasks.
  const settleFreshTask = (uid) => {
    if (!freshTasks.delete(uid)) return;
    const project = defaultTaskProject();
    if (!project || !bt.available()) return;
    const text = host?.blockString?.(uid);
    if (!isTaskString(text) || isBareTask(text)) return;
    void bt.modify(uid, { attributes: { project } });
  };
  const makeTask = async (uid, string) => {
    await session.setString?.(uid, `{{[[TODO]]}} ${String(string || "").trim()}`.trimEnd());
    const project = defaultTaskProject();
    if (project && bt.available()) void bt.modify(uid, { attributes: { project } });
  };
  const exitEdit = async (opts) => {
    const uid = itemsR.editingUid?.();
    const editorText = editingPlainText(root);
    await itemsR.exitEdit(opts);
    if (uid && freshItems.delete(uid)) {
      const item = session.board?.items?.get(uid);
      const text = host?.blockString?.(uid);
      if (item && freshCardIsBlank({
        blockString: text,
        itemString: item.string,
        contentCount: (item.content || []).filter((c) => !isTaskAttr(c)).length,
        editorText,
      })) {
        freshTasks.delete(uid);
        await session.deleteItems?.([uid]);
      }
    }
    if (uid) settleFreshTask(uid);
    if (!disposed) { dirty.selection = true; schedule(); }
  };

  // ------------------------------------------------------------ fullscreen
  // The strip lives inside .pxd-root so chrome tokens and overlay hit-testing apply. Leaving fullscreen keeps the list.
  let tabStrip = null;
  let tabStripOff = null;
  const dropTabStrip = () => {
    tabStrip?.remove();
    tabStrip = null;
    tabStripOff?.();
    tabStripOff = null;
  };
  const paintTabStrip = (tabs, current) => {
    // P32-6: one tab is just the board you are on. The strip shows from two tabs up; the list,
    // its persistence and Cmd+1..9 do not depend on the strip being painted.
    if (!isFullscreen || setting("show-board-trail", false) !== true || !Array.isArray(tabs) || tabs.length < 2) {
      dropTabStrip();
      root.classList.remove("pxd-root--fstabs", "pxd-root--has-fstabs");
      root.style.setProperty("--pxd-tabs-h", "0px");
      return;
    }
    root.classList.add("pxd-root--fstabs");
    if (!tabStrip || !root.contains(tabStrip)) {
      // A nested board opened in place reuses this root; a strip the previous view left must not stay.
      for (const stray of root.querySelectorAll?.(".pxd-fstabs") || []) if (stray.parentElement === root) stray.remove();
      tabStripOff?.();
      tabStrip = el("div", "pxd-fstabs pxd-chrome");
      tabStrip.setAttribute("role", "tablist");
      tabStrip.setAttribute("aria-label", "Boards");
      // .pxd-chrome already keeps the board's own pointer handling off the strip; one tracked click listener.
      tabStripOff = listen(tabStrip, "click", (event) => {
        event.preventDefault?.();
        event.stopPropagation();
        const closer = event.target?.closest?.(".pxd-fstab__x");
        const tab = event.target?.closest?.(".pxd-fstab");
        const uid = (closer || tab)?.getAttribute?.("data-uid");
        if (!uid) return;
        if (closer) closeFullscreenTab(uid);
        else selectFullscreenTab(uid);
      });
      root.prepend(tabStrip);
    }
    tabStrip.replaceChildren();
    for (const tab of tabs) {
      const on = tab.uid === current;
      const node = el("div", `pxd-fstab${on ? " pxd-fstab--on" : ""}`, tabStrip);
      node.setAttribute("role", "tab");
      node.setAttribute("data-uid", tab.uid);
      node.dataset.uid = tab.uid;
      node.setAttribute("aria-selected", on ? "true" : "false");
      const name = el("span", "pxd-fstab__name", node);
      name.textContent = tab.title || "Untitled board";
      const x = el("button", "pxd-btn pxd-fstab__x", node);
      x.type = "button";
      x.textContent = "×";
      x.setAttribute("aria-label", `Close ${tab.title || "board"}`);
      x.setAttribute("data-uid", tab.uid);
    }
    // tabs.css reserves the strip's row on this class (it was .pxd-root--fstabs:not(:has(.pxd-fstab))).
    root.classList.toggle("pxd-root--has-fstabs", tabs.length > 0);
    const h = Math.round(Number(tabStrip.offsetHeight) || 0);
    root.style.setProperty("--pxd-tabs-h", `${h > 0 ? h : 0}px`);
  };
  const selectFullscreenTab = (uid) => {
    if (!uid || uid === (board()?.uid || boardUid)) return;
    onSelectTab?.(uid);
  };
  const closeFullscreenTab = (uid) => {
    const next = closeBoardTab(uid);
    const tabs = next?.tabs || [];
    const current = board()?.uid || boardUid;
    if (uid !== current) {
      paintTabStrip(tabs, current);
      return;
    }
    const neighbor = next?.index >= 0 ? tabs[next.index] : null;
    paintTabStrip(tabs, neighbor?.uid || "");
    if (neighbor?.uid && neighbor.uid !== current) onSelectTab?.(neighbor.uid);
  };
  const syncFullscreenTabs = () => {
    if (!isFullscreen) {
      paintTabStrip([], "");
      return;
    }
    const b = board();
    const entry = { uid: b?.uid || boardUid, title: b?.title || "" };
    let next = openBoardTab(entry);
    // A board deleted since it was opened (or a test board cleaned up) drops out of the list.
    const exists = (uid) => {
      if (typeof host?.blockExists !== "function") return true;
      try { return host.blockExists(uid) !== false; } catch { return true; }
    };
    for (const tab of [...(next?.tabs || [])]) {
      if (tab.uid !== entry.uid && !exists(tab.uid)) next = closeBoardTab(tab.uid) || next;
    }
    paintTabStrip(next?.tabs || [], entry.uid);
  };
  // Boot fits against 800×560 when the camera is not stored, because measuring there would read layout in the
  // mount task. The first frame measures and fits again when this is set.
  let refitWhenMeasured = false;
  const applyFullscreen = (on) => {
    isFullscreen = Boolean(on);
    fsDispose();
    fsDispose = applyFullscreenChrome(mountEl, isFullscreen, doc);
    root.classList.toggle("pxd-root--fullscreen", isFullscreen);
    chrome.toolbar.setFullscreen(isFullscreen);
    resizeGrip.style.display = isFullscreen ? "none" : "";
    if (isFullscreen) { root.style.height = ""; }
    else applyInlineHeight();
    syncFullscreenTabs();
    timers.frame(() => {
      if (disposed || suspended) return;
      applyTheme();
      measure();
      if (refitWhenMeasured) {
        refitWhenMeasured = false;
        if (size.width && size.height) {
          const live = board();
          const rs = live ? rects() : new Map();
          vp = fitViewport(boundsOf([...rs.values()]), size, { padding: 64, maxZoom: 1 });
          applyLod();
        }
      }
      markViewport();
    });
  };
  const requestFullscreen = (on) => {
    applyFullscreen(on);
    onRequestFullscreen?.(Boolean(on));
  };

  // Inline "Edit Block": the raw {{[[diagram]]}} textarea. Esc unmounts it and the canvas is still here.
  let blockEdit = null;
  const closeBlockEdit = () => {
    if (!blockEdit) return;
    const node = blockEdit;
    blockEdit = null;
    node.remove();
    try { host?.unmount?.(node); } catch { /* not mounted */ }
  };
  const editBoardBlock = () => {
    if (blockEdit || disposed) return;
    const node = el("div", "pxd-block-edit pxd-chrome", root);
    for (const type of ["pointerdown", "pointerup", "mousedown", "click", "dblclick", "wheel"]) {
      node.addEventListener(type, (event) => event.stopPropagation());
    }
    blockEdit = node;
    try { host?.renderBlock?.(node, boardUid); }
    catch { closeBlockEdit(); return; }
    openRawBlockEditor(node);
  };
  // renderBlock shows the diagram. Native's own Edit Block control turns that into the raw textarea.
  const openRawBlockEditor = (node) => {
    if (node.querySelector?.("textarea")) return;
    const buttons = [...(node.querySelectorAll?.("button") || [])];
    const native = buttons.find((b) => (b.getAttribute?.("title") || b.title) === "Edit Block");
    if (!native) return;
    native.click?.();
    if (node.querySelector?.("textarea")) return;
    const propsKey = Object.keys(native).find((k) => k.startsWith("__reactProps"));
    const onClick = propsKey && native[propsKey]?.onClick;
    if (typeof onClick === "function") {
      onClick({ preventDefault() {}, stopPropagation() {}, target: native, currentTarget: native });
    }
  };

  // ------------------------------------------------------------ inline height
  const readHeight = () => {
    try { const v = Number(storage?.getItem?.(heightKey)); return Number.isFinite(v) && v >= MIN_HEIGHT ? v : Number(setting("default-height", DEFAULT_HEIGHT)) || DEFAULT_HEIGHT; } catch { return DEFAULT_HEIGHT; }
  };
  const applyInlineHeight = (h = readHeight()) => {
    root.style.height = `${h}px`;
    if (mountEl?.style) { mountEl.style.height = `${h}px`; mountEl.style.minHeight = `${h}px`; }
  };
  let heightDrag = null;
  const onHeightMove = (event) => {
    if (suspended || !heightDrag) return;
    const h = Math.max(MIN_HEIGHT, Math.round(heightDrag.h0 + (event.clientY - heightDrag.y0)));
    heightDrag.h = h;
    applyInlineHeight(h);
  };
  const onHeightUp = () => {
    if (suspended || !heightDrag) return;
    try { storage?.setItem?.(heightKey, String(heightDrag.h)); } catch { /* quota */ }
    heightDrag = null;
    doc.removeEventListener("pointermove", onHeightMove, true);
    doc.removeEventListener("pointerup", onHeightUp, true);
    measure();
    markViewport();
  };
  listen(resizeGrip, "pointerdown", (event) => {
    event.stopPropagation();
    event.preventDefault();
    heightDrag = { y0: event.clientY, h0: rootRect.height || readHeight(), h: rootRect.height || readHeight() };
    doc.addEventListener("pointermove", onHeightMove, true);
    doc.addEventListener("pointerup", onHeightUp, true);
  });

  // ------------------------------------------------------------ section auto-fit preview
  // While items are dragged or resized, sections that must grow around them are shown grown (shells only).
  // Nothing is written: the commit runs the real fit in one transaction, cancel snaps the shells back.
  const resetGrown = () => {
    if (!grown.size) return;
    const ids = [...grown];
    grown = new Set();
    itemsR.resetRects(rects(), ids);
  };
  // E1: pushed shells ease to their place (160 ms, transform only) so the eye sees why they moved. The class comes off
  // once they settle, so a later drag of the same card is not eased.
  const GLIDE_MS = 160;
  const glideTimers = new Map();
  const glideShells = (uids) => {
    for (const u of uids) {
      itemsR.setGlide?.(u, true);
      glideTimers.get(u)?.();
      glideTimers.set(u, timers.later(() => {
        glideTimers.delete(u);
        itemsR.setGlide?.(u, false);
      }, GLIDE_MS + 60));
    }
  };
  const easeTimers = new Map();
  const easeHeights = (uids) => {
    for (const u of uids) {
      itemsR.setHeightEase?.(u, true);
      easeTimers.get(u)?.();
      easeTimers.set(u, timers.later(() => {
        easeTimers.delete(u);
        itemsR.setHeightEase?.(u, false);
      }, GLIDE_MS + 60));
    }
  };
  // The clear plan for one card grown from `before` to `grownRect`: which units it pushes and where (world rects).
  // With "Auto-fit sections" off a grown root card still pushes (sections do not fit); a card inside a section does not.
  const pushPlan = (uid, grownRect, before, base = rects()) => {
    const b = board();
    if (!b) return null;
    const fitSections = flag("auto-fit-sections", true);
    if (!fitSections && b.items.get(uid)?.parentUid !== b.uid) return null;
    const world = new Map(base);
    world.set(uid, grownRect);
    return sectionFitClearPlan(b, world, [uid], { grownCards: new Map([[uid, before]]), fitSections });
  };
  // The edit ended. The commit (if the card did grow) lands within a frame or two at the same rects as the preview, so
  // the pushed shells are left in place now and snapped to the model a moment later: a commit that did not come (or
  // pushed less) glides them back, one that did moves nothing.
  // A shell the user is dragging by then is left to the drag; a shell already where the model has it does not glide.
  const settlePushed = () => {
    const ids = [...pushed];
    pushed = new Set();
    if (!ids.length) return;
    timers.later(() => {
      if (disposed) return;
      const busy = new Set(ctl.gestureUids?.() || []);
      const model = rects();
      const off = ids.filter((u) => {
        if (busy.has(u)) return false;
        const at = itemsR.shownRect?.(u);
        const want = model.get(u);
        return Boolean(at && want) && (at.x !== want.x || at.y !== want.y || at.w !== want.w || at.h !== want.h);
      });
      if (!off.length) return;
      glideShells(off);
      itemsR.resetRects(model, off);
    }, 240);
  };
  const previewFit = (touched, { parentOf, skip, grew } = {}) => {
    const b = board();
    if (!b) return;
    // "Auto-fit sections" off: no section preview, but a growing root card still pushes its siblings (E1).
    const fitSections = flag("auto-fit-sections", true);
    if (!fitSections) {
      const rootGrew = new Map([...(grew ?? new Map())].filter(([u]) => b.items.get(u)?.parentUid === b.uid));
      if (!rootGrew.size && !pushed.size) return;
      grew = rootGrew;
      touched = [...rootGrew.keys()];
    }
    let plan;
    let pushWorld = null;
    if (grew?.size && touched.length) {
      // A card growing while it is edited: sections fit around it and the siblings it now covers move (E1).
      const clear = sectionFitClearPlan(b, effectiveRects(), touched, { parentOf, skip, grownCards: grew, fitSections });
      plan = clear.grown;
      pushWorld = new Map();
      for (const [u, rect] of clear.world) if (b.items.get(u)?.type !== "section" || !clear.grown.some((g) => g.uid === u)) pushWorld.set(u, rect);
    } else {
      plan = touched.length ? sectionFitPlan(b, effectiveRects(), touched, { parentOf, skip }) : [];
    }
    const next = new Set(plan.map((p) => p.uid));
    const stale = [...grown].filter((u) => !next.has(u));
    if (stale.length) itemsR.resetRects(rects(), stale);
    const live = itemsR.previewSectionRects(plan.map(({ uid, rect }) => ({ uid, x: rect.x, y: rect.y, w: rect.w, h: rect.h })));
    if (!liveRects) liveRects = new Map();
    for (const [uid, rect] of live) liveRects.set(uid, rect);
    grown = next;
    if (pushWorld || pushed.size) {
      const nextPushed = new Set(pushWorld ? [...pushWorld.keys()].filter((u) => !next.has(u)) : []);
      const back = [...pushed].filter((u) => !nextPushed.has(u));
      const moving = [...nextPushed].filter((u) => {
        const at = pushWorld.get(u);
        const was = liveRects.get(u) ?? rects().get(u);
        return at && (!was || was.x !== at.x || was.y !== at.y);
      });
      glideShells([...back, ...moving]);
      if (back.length) itemsR.resetRects(rects(), back);
      if (nextPushed.size) {
        const shown = itemsR.previewRects([...nextPushed].map((u) => ({ uid: u, ...pushWorld.get(u) })));
        for (const [u, rect] of shown) liveRects.set(u, rect);
      }
      pushed = nextPushed;
      if (back.length || nextPushed.size) {
        const set = new Set([...back, ...nextPushed]);
        const links = paintedLinks();
        const linkKeys = new Set(links.filter((l) => set.has(l.from) || set.has(l.to)).map((l) => l.key));
        edgesR.update({ board: b, edgeUids: edgesTouching(b, set), rects: paintRects(), zoom: vp.zoom, linkKeys, links });
      }
    }
  };

  // ------------------------------------------------------------ controller
  const shortcutSheet = createShortcutSheet({ doc, root, settings: settingsProxy });
  // One line beside the pointer while a Connect drag is over an image ("⌥ to mark a region").
  let connectHintEl = null;
  const showConnectHint = (text, screen) => {
    if (!text) {
      connectHintEl?.remove?.();
      connectHintEl = null;
      return;
    }
    if (!connectHintEl) {
      connectHintEl = doc.createElement("div");
      connectHintEl.className = "pxd-connect-hint";
      connectHintEl.setAttribute("role", "status");
      root.append(connectHintEl);
    }
    if (connectHintEl.textContent !== text) connectHintEl.textContent = text;
    if (screen) {
      connectHintEl.style.left = `${Math.round(screen.x + 14)}px`;
      connectHintEl.style.top = `${Math.round(screen.y + 18)}px`;
    }
  };

  const actions = {
    board,
    rects,
    hitRects: () => paintRects(),
    viewport: () => vp,
    size: () => size,
    setViewport: moveViewport,
    animateViewport,
    fitAll,
    fitSelection,
    onSelection: (sel) => {
      selection = { items: sel.items || [], edge: sel.edge || null, link: sel.link || null, region: sel.region || null };
      if (selectionOwnsBar()) { cancelHoverGrace(); hoverUid = null; }
      dirty.selection = true;
      panel.setSelection(singleItem());
      syncRegionMarks();
      syncChildEnds();
      schedule();
    },
    onTool: (tool, locked) => {
      root.dataset.tool = tool;
      root.setAttribute("data-tool", tool);
      syncPenTool(tool);
      if (tooltip.isVisible()) tooltip.hide();
      chrome.toolbar.setTool(tool, locked);
      ghostAtPointer();
    },
    onHover: (uid) => {
      itemsR.setHover(uid);
      const kind = ctl.gestureKind?.();
      // DC: hovering a chute draws its dashed line to the section. A board without one builds nothing here.
      if (kind !== "move" && (chuteCtl || hasChutes())) chutes().hover(typeof uid === "string" && board()?.items.get(uid)?.chute?.ok ? uid : null);
      // A card drag's hover is a board or day target; its unfold comes through dropReveal.
      if (kind !== "move") itemsR.dropRevealOn?.(kind === "connect" || kind === "edge-end" ? uid : null);
      pdfHoverUid = typeof uid === "string" ? uid : "";
      syncPdfFlip();
    },
    setGesturing: (on, info) => {
      const wasWheelZoom = zoomGesture;
      gesturing = Boolean(on);
      zoomGesture = gesturing && Boolean(info?.wheelZoom);
      // BFB-2: a drag reads each card block's spans once; pointer up, Escape and cancel all end here.
      if (gesturing) itemsR.beginSpanDrag?.(); else itemsR.endSpanDrag?.();
      itemsR.setPeekBlocked?.(gesturing);
      guardSelection(gesturing && Boolean(ctl.gestureKind?.()));
      if (!gesturing) {
        hitShield.drop();
        endUnderlay();
        // SW6: wheel zoom ends after WHEEL_ZOOM_IDLE_MS (160 ms); drop wheelLayer and cancel the re-arming settleTimer
        // here so we settle on the very next frame instead of waiting another full RESUME_MS cycle.
        if (wasWheelZoom && wheelLayer) {
          wheelLayer = false;
          zoomWheel = false;
          settleTimer?.();
          settleTimer = null;
        }
        for (const fn of [...coverFreeFns]) { try { fn(); } catch { /* panel gone */ } }
      }
      setRootFlag("gesturing", gesturing);
      if (gesturing) markGestureShells();
      else clearGestureShells();
      world.style.willChange = worldLayerStyle();
      syncShellHold();
      if (gesturing) {
        gestureSnap = gestureKey();
        if (stepOn() && settleLive) settleOwed = true;
        if (stepOn()) cancelSettleParts();
        resumeTimer?.();
        resumeTimer = null;
        itemsR.setPaused(true);
        chrome.ctx.hide();
        menu.close();
        try { pdfWarm?.cancelAll?.(); libWarm?.cancelAll?.(); } catch { /* warm */ }
      } else {
        // Only a gesture that actually moved swallows its click; a plain click must reach links and chrome.
        if (info?.moved) {
          suppressClick = true;
          swallowMouseUp = true;
          timers.later(() => { suppressClick = false; swallowMouseUp = false; }, 0);
        }
        liveRects = null;
        resetGrown();
        endDragRide();
        // A click that changed neither the camera nor the selection has nothing to settle.
        if (stepOn() && !info?.moved && gestureKey() === gestureSnap) {
          itemsR.setPaused(false);
          // L3B: setGesturing(true) hid the context bar; if a frame fired mid-press and cleared dirty.selection
          // (or the card was already selected), restore the bar now that the gesture ended.
          if (selectionOwnsBar() && !itemsR.isEditing() && !enteringEdit && !chrome.ctx.isOpen()) {
            dirty.selection = true;
            schedule();
          }
          // No settle. A badge read that was waiting out the gesture still goes; it is not a camera settle.
          if (settleOwed) { settleOwed = false; settle(); }
          else {
            refreshBadges();
            if (coverReleaseSkipped) releaseUnderlay();
          }
          syncRowPortAtPointer(true);
          return;
        }
        settleOwed = false;
        resumeTimer = timers.later(() => {
          resumeTimer = null;
          itemsR.setPaused(false);
          if (!stepOn()) {
            applyLod();
            paintGrid();
            chrome.toolbar.setZoom(vp.zoom);
            beginSlice();
            scheduleContent();
            settleAttach();
            vpStore.set(vpId, vp);
            dirty.selection = true;
            schedule();
            updateBackToContent();
            syncRowPortAtPointer(true);
            refreshBadges();
            considerCoverWarm();
            scheduleSharpCovers();
            return;
          }
          paintGrid();
          chrome.toolbar.setZoom(vp.zoom);
          markEdgeZoom();
          vpStore.set(vpId, vp);
          dirty.selection = true;
          updateBackToContent();
          const fromCanvas = tier === "overview" && underlayKind === "overview" && underlay.isShown();
          const prevTier = tier;
          queueFrameParts([
            () => {
              applyLod();
              if (tier === prevTier && tier !== "overview" && (itemsR.queuedCount?.() || 0) > 0 && size.width) {
                itemsR.promoteQueue?.(visibleWorldRect(vp, size, 0), { nearest: true });
              }
            },
            () => beginSlice(fromCanvas && tier !== "overview" && adaptiveOn() ? RESUME_SLICE_SHELLS : 0),
            () => scheduleContent(),
            () => settleAttach(),
            () => syncRowPortAtPointer(true),
          ], [
            () => refreshBadges(),
            () => considerCoverWarm(),
            () => scheduleSharpCovers(),
            () => releaseZoomLayerSoon(),
            () => quiet?.sweepSoon(),
            () => { if (typeof onSettled === "function") { try { onSettled(); } catch { /* the owner's hook */ } } },
          ]);
          schedule();
        }, wasWheelZoom ? 0 : GESTURE_END_MS, "gesture-end");
      }
    },
    showMarquee: (rect, kind) => edgesR.setMarquee(rect, kind, kind === "shape" ? placeKind("shape") : ""),
    showPlacementGhost: (tool, world) => showPlacementGhost(tool, world),
    placeSize: (tool) => placeSize(tool),
    showLasso: (points) => edgesR.setLasso(points),
    showRegionPen: (points) => edgesR.setRegionPen?.(points),
    showGuides: (guides) => edgesR.setGuides(guides),
    previewMove: (uids, dx, dy) => {
      const b = board();
      if (!b) return;
      const set = new Set(uids);
      for (const u of uids) for (const d of descendantsOf(b, u)) set.add(d);
      // E6: a big moving set rides one layer (edges.js beginDrag); its shells ride one group per layer (E2-6), from the
      // first moving frame on.
      if ((dx || dy) && !dragRide && dragLayerWanted(set)) beginDragRide(b, set);
      liveRects = itemsR.previewMove(uids, dx, dy, b, rects());
      // C2: selected cards with no shell move on the overview canvas (the frame redraws it).
      if (overviewCanvasOn()) ovDirty = true;
      if (dragRide) edgesR.dragBy(dx, dy);
      // A moved item joins the section under its center; that section grows around it (preview only).
      const top = new Set(uids);
      const eff = effectiveRects();
      previewFit(uids, {
        parentOf: (u) => (top.has(u) && eff.get(u) ? containerAt(b, center(eff.get(u)), { exclude: set, rects: eff }) : b.items.get(u)?.parentUid),
      });
      for (const u of grown) set.add(u);
      const links = paintedLinks();
      const linkKeys = new Set(links.filter((l) => set.has(l.from) || set.has(l.to)).map((l) => l.key));
      const touching = edgesTouching(b, set);
      edgesR.update({ board: b, edgeUids: dragRide ? rideCrossing(b, touching) : touching, rects: paintRects(), zoom: vp.zoom, linkKeys, links });
      dirty.minimap = true;
      schedule();
    },
    previewRects: (list) => {
      const b = board();
      if (!b) return;
      liveRects = itemsR.previewRects(list);
      if (blockCards.size) scheduleAnchors();
      const set = new Set(list.map((r) => r.uid));
      previewFit(list.map((r) => r.uid), { skip: new Set(list.filter((r) => b.items.get(r.uid)?.type === "section").map((r) => r.uid)) });
      for (const u of grown) set.add(u);
      const links = paintedLinks();
      const linkKeys = new Set(links.filter((l) => set.has(l.from) || set.has(l.to)).map((l) => l.key));
      edgesR.update({ board: b, edgeUids: edgesTouching(b, set), rects: paintRects(), zoom: vp.zoom, linkKeys, links });
      dirty.minimap = true;
      schedule();
    },
    cancelPreview: () => resetGrown(),
    showGhosts: (list) => edgesR.setGhosts(list),
    duplicateItems: (uids, opts) => duplicate(uids, opts),
    outlineDragMove: (p) => {
      if (!outlineDropCtl && !isPointOutsideBoard(p?.client)) return null;
      const res = outlineDrop()?.move(p) || null;
      if (res?.outside) hitShield.drop();
      return res;
    },
    outlineDragDrop: (p) => outlineDropCtl?.drop(p),
    outlineDragCancel: () => outlineDropCtl?.cancel(),
    openMenu: ({ kind, uid, screen, world }) => {
      const at = screen || { x: 0, y: 0 };
      return openMenuAt(kind, uid, { x: rootRect.left + at.x, y: rootRect.top + at.y }, world || screenToWorld(vp, at));
    },
    foldSelection,
    toggleFocus,
    exitFocus,
    quickLook: () => {
      if (quicklook.isOpen()) { quicklook.close(); return; }
      if (hasOpenRoamOverlay(doc)) return;
      const uid = lastSelected();
      const it = uid ? board()?.items.get(uid) : null;
      if (it && it.type !== "section") quicklook.open(it);
    },
    closeQuickLook: () => quicklook.close(),
    saveView: () => saveCameraView(),
    closeOverlay: () => {
      if (outsideMenu) { closeOutsideMenu(); noteOverlayClosed(); return true; }
      if (linksMenu) { closeLinksMenu(); noteOverlayClosed(); return true; }
      if (lensPop.style.display !== "none") { closeLens(); noteOverlayClosed(); return true; }
      if (whyPop) { whyPop.close(); whyPop = null; noteOverlayClosed(); return true; }
      if (contextsDrawer) { contextsDrawer.close(); contextsDrawer = null; noteOverlayClosed(); return true; }
      if (memoryLane) { memoryLane.close(); memoryLane = null; clearLaneMarks(); noteOverlayClosed(); return true; }
      if (viewDialog) {
        closeViewDialog();
        noteOverlayClosed();
        return true;
      }
      if (regionDelete) { closeRegionDelete(); noteOverlayClosed(); return true; }
      if (cardFocusPop) { closeCardFocus(); noteOverlayClosed(); return true; }
      if (pdfPagesDialog) { pdfPagesDialog.cancel?.(); noteOverlayClosed(); return true; }
      if (!laterCtl.isOpen()) return false;
      laterCtl.close();
      noteOverlayClosed();
      return true;
    },
    overlayEscapeRecent: () => Date.now() - lastOverlayClose < 600,
    present: () => startPresent(),
    presentActive: () => presenter.isActive(),
    presentNext: () => presenter.next(),
    presentPrev: () => presenter.prev(),
    exitPresent: () => presenter.stop(),
    expandOutline: (uid) => expandOutline(uid),
    fitHeight: (uid) => fitHeight(uid),
    fitSection: (uid) => session.fitSection?.(uid),
    resetSize: (uids) => session.resetSize?.(uids),
    showTempWire: (spec) => {
      if (!spec) { edgesR.setTempWire(null, rects(), vp.zoom); return; }
      const boxes = rects();
      const box = boxes.get(spec.from);
      let fromPoint;
      if (spec.fromBlock && box) {
        try { fromPoint = wireStart(box, itemsR.measureRow(spec.from, spec.fromBlock), spec.point) || undefined; } catch { fromPoint = undefined; }
      }
      edgesR.setTempWire(fromPoint ? { ...spec, fromPoint } : spec, boxes, vp.zoom);
    },
    blockTarget: (pt, opts) => blockTargetAt(pt, opts),
    clearBlockTarget: () => clearBlockTarget(),
    // v3.50: the block a card is zoomed in on ("" when it shows its whole outline).
    focusedBlockOf: (uid) => itemsR.focusedBlockOf?.(uid) || "",
    // PXD-5: a card held over a folded card with children unfolds it (the arrow's hover wait); null folds it back.
    dropReveal: (uid) => itemsR.dropRevealOn?.(notedSpeedFlags().cardRowDrop === false ? null : uid),
    revealedRects: (rects) => (notedSpeedFlags().cardRowDrop === false ? null : itemsR.revealedRects?.(rects) || null),
    rowDropGhost: (uids) => itemsR.ghostMoving?.(uids),
    // The hover unfold stays (session-only) so the new ref shows; the gesture end right after would fold it back.
    refIntoRow: async (uids, cardUid, rowUid) => {
      itemsR.keepDropReveal?.(cardUid);
      const res = await session.refIntoRow?.(uids, rowUid);
      if (!res || disposed) return;
      let text = "";
      try { text = String(host?.blockString?.(rowUid) ?? "").trim(); } catch { /* row gone */ }
      if (text.length > 40) text = `${text.slice(0, 39)}…`;
      const what = res.added === 1 ? "a ref" : `${res.added} refs`;
      chrome.toast.show({ message: text ? `Added ${what} under “${text}”` : `Added ${what} under the row`, action: { label: "Undo", run: () => res.undo() } });
    },
    revealBlockEnd: (edgeUid, end) => revealBlockEnd(edgeUid, end),
    childEndOf: (edgeUid) => childEndOf(edgeUid),
    openOutside: (uid) => openOutside(uid),
    updateEdge: (uid, patch) => session.updateEdge?.(uid, patch),
    commitMove: (uids, dx, dy) => {
      const moved = (dx || dy) ? movedInkUids(board(), uids) : [];
      return snapshotInksAfter(moved, () => session.commitMove?.(uids, dx, dy), { directUids: uids });
    },
    commitRects: (list) => {
      const ids = (list || []).map((r) => r?.uid).filter(Boolean);
      const resized = ids.filter((u) => isInkItem(board()?.items.get(u)));
      return snapshotInksAfter(resized, () => session.commitRects?.(list), { directUids: ids });
    },
    imageAspectOf: (uid) => itemsR.imageAspectOf?.(uid) || null,
    tableFitHeightOf: (uid, w) => itemsR.tableFitHeightOf?.(uid, w) ?? null,
    highlightFitHeightOf: (uid, w) => itemsR.highlightFitHeightOf?.(uid, w) ?? null,
    createCard: (p) => { typeAhead.arm(); return Promise.resolve(session.createCard?.({ x: p.x, y: p.y, ...(pendingFor("card") || {}) })).then((uid) => { if (uid) freshItems.add(uid); else typeAhead.cancel(); return uid; }); },
    createTable: (p) => Promise.resolve(session.createTable?.({ x: p.x, y: p.y, w: p.w, h: p.h })).then((uid) => { if (uid) freshItems.add(uid); return uid; }),
    // A task card is a plain TODO block. Plexus writes the marker only; attributes come from Better Tasks.
    rescheduleTasks: (uids, day) => {
      const b = board();
      if (!b || !bt.available()) return;
      const tasks = (uids || []).filter((u) => { const it = b.items.get(u); return it?.type === "card" && it.kind === "note" && isTaskString(it.string); });
      if (!tasks.length) return;
      void Promise.all(tasks.map((u) => bt.modify(u, { attributes: { due: day.iso } }))).then((all) => {
        if (disposed) return;
        const bad = all.find((r) => !r.ok);
        chrome.toast.show({ message: bad ? `Better Tasks could not set the due date: ${bad.reason}` : `Due ${day.title}` });
      });
    },
    createTask: (p) => { typeAhead.arm(); return Promise.resolve(session.createCard?.({ x: p.x, y: p.y, string: "{{[[TODO]]}} " })).then((uid) => { if (uid) { freshItems.add(uid); freshTasks.add(uid); } else typeAhead.cancel(); return uid; }); },
    createText: (p) => {
      typeAhead.arm();
      const spec = { x: p.x, y: p.y };
      if (p.look) spec.look = p.look;
      if (typeof p.w === "number") spec.w = p.w;
      if (typeof p.h === "number") spec.h = p.h;
      if (p.color) spec.color = p.color;
      if (p.shape) spec.shape = p.shape;
      const sticky = pendingFor("sticky");
      if (p.look === "sticky" && sticky?.color) spec.color = sticky.color;
      const shaped = pendingFor("shape");
      if (p.shape && shaped?.shape) spec.shape = shaped.shape;
      // A sticky or a shape persists even when it is left empty (a blank shape is a diagram element, as from Add ▸
      // Shape); only plain text is swept when it ends blank.
      return Promise.resolve(session.createText?.(spec)).then((uid) => { if (uid && p.look !== "sticky" && !p.shape) freshItems.add(uid); if (!uid) typeAhead.cancel(); return uid; });
    },
    // The Mind map tool's click: the root lands centred on the point, like the Add menu's Mind map.
    createMindMapAt: (p) => { typeAhead.arm(); return Promise.resolve(session.createMindMapAt?.({ point: p.point })).then((uid) => { if (uid) freshItems.add(uid); else typeAhead.cancel(); return uid; }); },
    createSection: (p) => session.createSection?.({ rect: p.rect, ...(pendingFor("section")?.color ? { color: pendingFor("section").color } : {}) }),
    createBoard: (p) => Promise.resolve(session.createBoard?.({ rect: p.rect })).then((uid) => { if (uid && !disposed) renameNewBoard(uid); return uid; }),
    // DC: drop chutes. Only called on a board that has one.
    chuteAt: (world, client, exclude) => (hasChutes() ? chuteAtPoint(board(), rects(), world, exclude) || chutes().dockAt(client, exclude || null) : null),
    chuteDragOver: (uid) => { if (uid || chuteCtl) chutes().dragOver(uid); },
    chuteClick: (uid, { remove = false } = {}) => chuteClick(uid, remove),
    sendToChute: (chuteUid, uids) => sendToChute(chuteUid, uids),
    moveIntoBoard: async (uids, boardUid, dx = 0, dy = 0) => {
      const fly = startFlyInto(uids, boardUid);
      const res = await session.moveIntoBoard?.(uids, boardUid);
      if (!res) { fly.cancel(); void session.commitMove?.(uids, dx, dy); return; }
      pulseItem(boardUid);
      chrome.toast.show({ message: `Moved to ${res.title}`, action: { label: "Undo", run: () => res.undo() } });
    },
    openBoard: (uid) => openBoard(uid),
    isBoardCard: (uid) => Boolean(boardTargetOf(uid)),
    popBoard,
    historyBack: () => onHistoryBack?.(),
    historyForward: () => onHistoryForward?.(),
    wrapInSection: (uids) => session.wrapInSection?.(uids),
    deleteItems: (uids, opts) => {
      const cancelDeletingInks = () => {
        for (const u of movedInkUids(board(), uids)) cancelInkSnapshot(u);
      };
      const lost = cutting ? { count: 0 } : regionsLostBy(uids);
      if (!lost.count) {
        cancelDeletingInks();
        return session.deleteItems?.(uids, opts);
      }
      const noun = lost.count === 1 ? "region" : "regions";
      return new Promise((resolve) => {
        closeRegionDelete();
        regionDelete = openRegionDeleteDialog(doc, {
          message: `This image has ${lost.count} ${noun}. Deleting it breaks every reference to ${lost.count === 1 ? "it" : "them"}. Delete anyway?`,
          onDelete: () => { cancelDeletingInks(); closeRegionDelete(); resolve(session.deleteItems?.(uids, opts)); },
          onOpen: () => { try { host?.openInSidebar?.(lost.first, "mentions"); } catch { /* sidebar missing */ } },
          onCancel: () => { closeRegionDelete(); resolve(null); },
        });
        root.append(regionDelete.el);
        regionDelete.focus?.();
      });
    },
    deleteEdges: (uids) => session.deleteEdges?.(uids),
    deleteRegion: (uid) => session.deleteRegion?.(uid),
    editRegionCaption: ({ region } = {}) => {
      if (!region) return;
      let current = "";
      try { current = host?.blockString?.(region) || ""; } catch { current = ""; }
      const parsed = parseRegion(current);
      askView({
        caption: parsed?.caption || "",
        showCopy: false,
        dialogLabel: "Region caption",
        onSave: ({ caption }) => { void session.setRegionCaption?.(region, caption); },
      });
    },
    addEdge: (spec) => Promise.resolve(session.addEdge?.(graphLinkSpec(spec))).then((uid) => {
      if (uid && setting("why-prompt", false) === true) openWhy(uid, "why");
      return uid;
    }),
    addRegionEndpoint: (spec) => Promise.resolve(session.addRegionEndpoint?.(spec)).then((uid) => {
      if (uid && setting("why-prompt", false) === true) openWhy(uid, "why");
      return uid;
    }),
    // What is under a Connect release: a region outline (reuse) or an image card (image, with its picture rect).
    regionDrop: ({ from, client } = {}) => {
      if (!client || typeof doc.elementsFromPoint !== "function") return null;
      let card = null;
      const marks = [];
      for (const node of doc.elementsFromPoint(client.x, client.y) || []) {
        const itemEl = node.closest?.(".pxd-item");
        if (!itemEl) continue;
        if (itemEl.closest?.(".pxd-root") !== root) {
          if (!card) return null;
          break;
        }
        if (!card) card = itemEl;
        if (itemEl !== card) break;
        const mark = node.matches?.("[data-pxd-region]") ? node : node.closest?.("[data-pxd-region]");
        if (!mark || !card.contains(mark)) continue;
        const id = mark.getAttribute?.("data-pxd-region") || "";
        if (!id || marks.some((row) => row.uid === id)) continue;
        const area = Number(mark.getAttribute?.("data-pxd-area"));
        const r = mark.getBoundingClientRect?.();
        marks.push({ uid: id, area: Number.isFinite(area) && area > 0 ? area : (r?.width || 0) * (r?.height || 0) });
      }
      const regionUid = pickSmallestRegion(marks);
      if (!card) return null;
      const uid = card.getAttribute?.("data-uid") || card.dataset?.uid;
      if (!uid || uid === from) return null;
      const item = board()?.items.get(uid);
      if (!item) return null;
      const read = (id) => { try { return host?.blockString?.(id); } catch { return null; } };
      const source = item.kind === "image" ? { ok: true } : imageSourceOf(item, read);
      if (!source.ok && !regionUid) return null;
      const media = card.querySelector?.(".pxd-item__media") || card.querySelector?.(".pxd-pdf-cover") || card.querySelector?.("img") || card;
      const img = media.matches?.("img") ? media : media.querySelector?.("img");
      const zoom = vp?.zoom || 1;
      const painted = img ? paintedRectOfElement(img, { zoom }) : null;
      const box = painted || media.getBoundingClientRect?.();
      if (!box || !(box.width > 0) || !(box.height > 0)) return regionDropPlan({ from, imageUid: uid, regionUid });
      const rootBox = root.getBoundingClientRect?.() || { left: 0, top: 0 };
      const origin = screenToWorld(vp, { x: (box.left || 0) - (rootBox.left || 0), y: (box.top || 0) - (rootBox.top || 0) });
      const imageRect = { x: origin.x, y: origin.y, w: box.width / zoom, h: box.height / zoom };
      return regionDropPlan({ from, imageUid: uid, regionUid, imageRect });
    },
    // Option box on an image under Connect: the region is written now and the arrow starts from it.
    addRegionOn: ({ uid, frac, poly } = {}) => {
      const regionUid = host?.generateUid?.();
      if (!uid || !regionUid || typeof session.addRegionOn !== "function") return null;
      Promise.resolve(session.addRegionOn({ on: uid, frac, uid: regionUid, poly })).then((made) => {
        // Refused (read-only source): the arrow from that region cannot be written either.
        if (!made && ctl.gestureKind() === "connect") ctl.cancel();
      }).catch(() => {});
      return regionUid;
    },
    connectHint: (text, screen) => showConnectHint(text, screen),
    // Fix R4 + L5-C: typed text still waiting for Roam's save lands first, and any stale Plexus focus (e.g. render-page-…)
    // is resynced before undo/redo runs, so Roam never applies undo to a dead editor window instead of the board action.
    undo: () => {
      cancelAllInkSnapshots();
      ctl.flush?.();
      const p = itemsR?.flushPending?.();
      const run = () => {
        try { host?.resyncStaleFocus?.(); } catch { /* host */ }
        return session.undo?.();
      };
      return Promise.resolve(p ? p.then(run) : run()).finally(() => itemsR?.refreshShown?.());
    },
    redo: () => {
      cancelAllInkSnapshots();
      ctl.flush?.();
      const p = itemsR?.flushPending?.();
      const run = () => {
        try { host?.resyncStaleFocus?.(); } catch { /* host */ }
        return session.redo?.();
      };
      return Promise.resolve(p ? p.then(run) : run()).finally(() => itemsR?.refreshShown?.());
    },
    changeUndo: (after) => changeUndo(after),
    undoSeq: () => session.undoSeq?.(),
    enterEdit: (uid, opts) => enterEdit(uid, opts),
    oneClickEdit: () => readOneClickEdit(),
    openPage: (uid, { sidebar = false } = {}) => {
      const item = board()?.items.get(uid);
      if (item?.kind !== "page") return;
      const pageUid = host?.pageUid?.(item.target?.title || item.title);
      if (!pageUid) return;
      if (sidebar) host?.openInSidebar?.(pageUid, "outline");
      else host?.openPage?.(pageUid);
    },
    exitEdit: () => exitEdit(),
    isEditing: () => itemsR.isEditing(),
    editingUid: () => itemsR.editingUid(),
    autocompleteOpen: () => itemsR.autocompleteOpen(),
    renameSection: (uid) => itemsR.renameSection(uid),
    renamePage: (uid) => itemsR.renamePage(uid),
    editLabel: (uid) => editEdgeLabel(uid),
    memoryLane: () => toggleMemoryLane(),
    openBlock: (uid) => host?.openBlock?.(uid),
    toast: (t) => chrome.toast.show(t),
    openSearch: () => openBoardFind(),
    toggleShortcuts: () => shortcutSheet.toggle(),
    openInfo: () => openInfo(),
    addInfoTab: (uid) => {
      const item = board()?.items.get(uid);
      if (item && item.type !== "section") panel.addInfoTab(item);
    },
    cycleLinks,
    isFullscreen: () => isFullscreen,
    setFullscreen: (on) => requestFullscreen(on),
    selectBoardTab: (index) => {
      if (!isFullscreen) return false;
      const tab = tabAt(readTabs(), index);
      if (!tab) return false;
      if (tab.uid === (board()?.uid || boardUid)) return true;
      onSelectTab?.(tab.uid);
      return true;
    },
    setSpace: (on) => setRootFlag("space", Boolean(on)),
  };
  // BA-2: highlight the page-card row (or title header) under the pointer while an arrow end is dragged.
  let targetEl = null;
  let targetCls = "";
  let targetMarks = [];
  let targetSpan = null;
  const clearBlockTarget = () => {
    if (targetSpan) {
      itemsR.setSpanState?.(targetSpan.uid, targetSpan.block, targetSpan.quote, "target", false);
      targetSpan = null;
    }
    if (targetMarks.length) {
      for (const node of targetMarks) node.classList.remove("pxd-clip__mark--target");
      targetMarks = [];
    }
    if (!targetEl) return;
    targetEl.classList.remove(targetCls);
    targetEl = null;
  };
  // Margin notes BE: the highlight under a client point inside a live clipping, by geometry (marks take no pointer).
  // Margin notes BE (D3): an arrow drawn to a highlight (a highlight card, or a mark inside a clipping) also writes the
  // graph link. The session checks the rest (the source card's target is a block, the label).
  const graphLinkSpec = (spec) => {
    if (!spec || spec.graphLink !== undefined) return spec;
    const toItem = board()?.items.get(spec.to);
    // Margin notes BE-4: an arrow that ends on words of a block writes the span link.
    if (spec.toQuote) return spanWantsGraphLink(spec, toItem) ? { ...spec, graphLink: true } : spec;
    const marks = spec.toBlock ? clippingsObj?.markIndex?.() : null;
    return wantsGraphLink(spec, toItem, marks) ? { ...spec, graphLink: true } : spec;
  };
  const clipMarkUnder = (node, client) => {
    if (!clippingsObj || !client) return "";
    const face = node?.closest?.(".pxd-clip");
    if (!face) return "";
    try { return clippingsObj.markAt(face, client.x, client.y) || ""; } catch { return ""; }
  };
  // PXD-5 rowsOnly: a held card takes a child row only (no page title, table cell, region or pin). `exclude` holds the
  // dragged cards, which sit under the pointer above the target.
  // BFB-2: the span target of the last move is held over this one. When the pointer is still on the same highlight
  // node it is kept as it is (no span read, no outline rebuilt); a span of the same words keeps its outline; anything
  // else takes it off.
  const blockTargetAt = (pt, opts) => {
    const held = targetSpan;
    targetSpan = null;
    clearBlockTarget();
    let out = null;
    try { out = blockTargetScan(pt, opts, held); } finally {
      if (held && (!targetSpan || targetSpan.key !== held.key)) itemsR.setSpanState?.(held.uid, held.block, held.quote, "target", false);
    }
    return out;
  };
  const blockTargetScan = (pt, { rowsOnly = false, exclude = null } = {}, held = null) => {
    if (!pt || typeof doc.elementsFromPoint !== "function") return null;
    if (rowsOnly && notedSpeedFlags().cardRowDrop === false) return null;
    for (const node of doc.elementsFromPoint(pt.x, pt.y) || []) {
      const card = node.closest?.(".pxd-item");
      if (!card) continue;
      if (card.closest?.(".pxd-root") !== root) return null;
      const uid = card.dataset?.uid || card.getAttribute?.("data-uid");
      if (exclude?.has(uid)) continue;
      if (rowsOnly) {
        if (isTableCard(card) || cellElementOf(node)) return null;
        const row = node.closest?.("[data-pxd-row]");
        if (!row || !card.contains(row) || row.closest?.(".pxd-item__editor")) return null;
        targetEl = row;
        targetCls = "pxd-row--target";
        targetEl.classList.add(targetCls);
        return { uid, row: row.getAttribute?.("data-pxd-row") || row.dataset?.pxdRow || null, header: false };
      }
      if (isTableCard(card)) {
        const cell = cellUidOf(node, { pullTree: host?.pullTree });
        targetEl = cell ? cellElementOf(node) : null;
        targetCls = "pxd-row--target";
        targetEl?.classList.add(targetCls);
        return { uid, row: cell, header: false, cell: Boolean(cell) };
      }
      const mark = node.closest?.("[data-pxd-region], [data-pxd-pin]");
      if (mark && card.contains(mark)) {
        const region = mark.getAttribute?.("data-pxd-region") || null;
        const pin = mark.getAttribute?.("data-pxd-pin") || null;
        targetEl = mark;
        targetCls = "pxd-region-hit--hot";
        targetEl.classList.add(targetCls);
        return { uid, row: region || pin, header: false, region: Boolean(region) };
      }
      const clipHl = clipMarkUnder(node, pt);
      if (clipHl) {
        targetMarks = itemsR.clipMarksOf?.(uid, clipHl) || [];
        for (const m of targetMarks) m.classList.add("pxd-clip__mark--target");
        return { uid, row: clipHl, header: false, mark: true };
      }
      // Margin notes BE-4: ^^highlighted words^^ in the card's text (or a child row's) are an end of their own. A card
      // whose rendered spans do not match its string offers none (spanAt says null) and the card stays the end.
      const hl = !rowsOnly && node.closest?.(".rm-highlight");
      if (hl) {
        if (held && held.el === hl && held.uid === uid) {
          targetSpan = held;
          return { ...held.out };
        }
        const span = itemsR.spanAt?.(uid, pt, hl) || null;
        if (span) {
          const key = `${uid}|${span.block}|${quoteKey(span.quote)}`;
          const out = { uid, row: span.block, header: false, span: true, quote: span.quote, spanRow: span.row || "" };
          targetSpan = { uid, block: span.block, quote: span.quote, key, el: hl, out };
          if (!held || held.key !== key) itemsR.setSpanState?.(uid, span.block, span.quote, "target", true);
          return { ...out };
        }
      }
      if (!card.classList.contains("pxd-item--page")) {
        // v3.50: a card zoomed in on a child takes the arrow end on that child (or on a grandchild row under the
        // pointer). The crumb bar is not a block.
        const focusedUid = itemsR.focusedBlockOf?.(uid) || "";
        if (focusedUid) {
          if (node.closest?.(".pxd-focus__crumb") || node.closest?.(".pxd-item__editor")) return null;
          const kid = node.closest?.("[data-pxd-row]");
          if (kid && card.contains(kid)) {
            targetEl = kid;
            targetCls = "pxd-row--target";
            targetEl.classList.add(targetCls);
            return { uid, row: kid.getAttribute?.("data-pxd-row") || kid.dataset?.pxdRow || focusedUid, header: false };
          }
          targetEl = card.querySelector?.(".pxd-outline--zoomed") || null;
          targetCls = "pxd-row--target";
          targetEl?.classList.add(targetCls);
          return { uid, row: focusedUid, header: false };
        }
        // UX4 B2: a child row of a note or block card takes the arrow end. Anywhere else on the card is the whole card.
        if (notedSpeedFlags().childDrop === false) return null;
        const kid = node.closest?.("[data-pxd-row]");
        if (!kid || !card.contains(kid) || kid.closest?.(".pxd-item__editor")) return null;
        targetEl = kid;
        targetCls = "pxd-row--target";
        targetEl.classList.add(targetCls);
        return { uid, row: kid.getAttribute?.("data-pxd-row") || kid.dataset?.pxdRow || null, header: false };
      }
      const row = node.closest?.("[data-pxd-row]");
      const header = row ? null : node.closest?.(".pxd-item__header");
      targetEl = row || header || null;
      targetCls = row ? "pxd-row--target" : "pxd-item__header--target";
      targetEl?.classList.add(targetCls);
      return { uid, row: row ? row.getAttribute?.("data-pxd-row") || row.dataset?.pxdRow || null : null, header: Boolean(header) };
    }
    return null;
  };
  // Arrows that stayed on another board. One row opens that board on the other card. Several rows
  // open a list; its listeners exist only while the list is open.
  let outsideMenu = null;
  const closeOutsideMenu = () => {
    if (!outsideMenu) return;
    const menu = outsideMenu;
    outsideMenu = null;
    try { menu.node.remove(); } catch { /* already gone */ }
    try { doc.removeEventListener("pointerdown", menu.onDown, true); } catch { /* stub */ }
    try { win.removeEventListener("keydown", menu.onKey, true); } catch { /* stub */ }
  };
  const openOutside = (cardUid) => {
    const list = board()?.outsides?.get(cardUid) || [];
    if (!list.length || disposed) return;
    if (list.length === 1) {
      closeOutsideMenu();
      onOpenBoard?.(list[0].boardUid, { focus: list[0].otherUid });
      return;
    }
    closeOutsideMenu();
    let shell = null;
    for (const node of root.querySelectorAll(".pxd-item")) {
      if ((node.dataset?.uid || node.getAttribute?.("data-uid")) === cardUid) { shell = node; break; }
    }
    const node = doc.createElement("div");
    node.className = "pxd-out-menu";
    for (const row of list) {
      const button = doc.createElement("button");
      button.type = "button";
      button.className = "pxd-out-menu__row";
      button.textContent = `from ${row.otherTitle} on ${row.boardTitle}`;
      button.addEventListener("pointerdown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        closeOutsideMenu();
        onOpenBoard?.(row.boardUid, { focus: row.otherUid });
      });
      node.append(button);
    }
    // On the root it is outside the layers that carry the zoom variables (zoomVarScope).
    if (!shell && zoomVarScope) for (const [name, value] of zoomVarValues) node.style.setProperty(name, value);
    (shell || root).append(node);
    const onDown = (ev) => {
      if (node.contains?.(ev.target)) return;
      closeOutsideMenu();
    };
    const onKey = (ev) => {
      if (isAtlasOpen?.() === true) return;
      if (ev.key !== "Escape" || isTextEntryTarget(ev.target)) return;
      closeOutsideMenu();
    };
    outsideMenu = { node, onDown, onKey };
    doc.addEventListener("pointerdown", onDown, true);
    win.addEventListener("keydown", onKey, true);
  };

  // BA-3: a clamped marker scrolls the card body to the row and flashes it; a row that is not rendered opens the block.
  // A housed end opens the board card and centres the moved card.
  const revealBlockEnd = (edgeUid, end) => {
    const e = board()?.edges.get(edgeUid);
    if (!e) return false;
    const stored = end === "from" ? e.from : e.to;
    const home = end === "from" ? e.homeFrom : e.homeTo;
    if (home?.cardUid && !board().items.has(stored)) {
      onOpenBoard?.(home.cardUid, { focus: stored });
      return true;
    }
    const card = stored;
    const block = end === "from" ? e.fromBlock : e.toBlock;
    if (!block) return false;
    if (itemsR.revealRow(card, block)) return true;
    // UX4 C1: a child of a folded card: unfold it for this session and focus that child under the crumb (no write).
    if (itemsR.foldedChild?.(card, block)) return itemsR.unfoldForFocus?.(card, block) === true;
    host?.openInSidebar?.(block, "block");
    return false;
  };

  // R11 HEP-10: Pen. The ink cards an eraser trail (world points) touches, that may be erased.
  const inkHitsAt = (trail, radius) => {
    const b = board();
    if (!b || !trail?.length) return [];
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
    for (const p of trail) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    const r = rects();
    const out = [];
    for (const it of b.items.values()) {
      if (!it.ink) continue;
      const box = r.get(it.uid);
      if (!box || box.x > x1 + radius || box.x + box.w < x0 - radius || box.y > y1 + radius || box.y + box.h < y0 - radius) continue;
      if (inkItemHit(it.ink, box, trail, radius)) out.push(it.uid);
    }
    return session.erasableInk ? session.erasableInk(out) : out;
  };
  const markInkErase = (uids) => {
    for (const uid of inkMarked) root.querySelector?.(`.pxd-item[data-uid="${uid}"]`)?.classList?.remove("pxd-item--ink-erase");
    inkMarked = [...(uids || [])];
    for (const uid of inkMarked) root.querySelector?.(`.pxd-item[data-uid="${uid}"]`)?.classList?.add("pxd-item--ink-erase");
  };
  const ensureInkLayer = () => {
    if (inkLayer || disposed) return inkLayer;
    inkLayer = createInkLayer({
      doc,
      root,
      prepare: () => measure(),
      toWorld: (cx, cy) => screenToWorld(vp, { x: cx - rootRect.left, y: cy - rootRect.top }),
      toClient: (w) => {
        const p = worldToScreen(vp, w);
        return { x: p.x + rootRect.left, y: p.y + rootRect.top };
      },
      onCommit: async (group) => {
        if (disposing || disposed) return session.commitInkGroup?.(group);
        const b0 = board();
        if (!b0 || isBoardLocked(b0)) return session.commitInkGroup?.(group);
        const made = normalizeInkItem(group?.strokes, { color: group?.color, width: group?.width });
        if (!made) return session.commitInkGroup?.(group);
        const parent0 = containerAt(b0, { x: made.rect.x + made.rect.w / 2, y: made.rect.y + made.rect.h / 2 }, { rects: rects() });
        const parentItem = parent0 && parent0 !== b0.uid ? b0.items.get(parent0) : null;
        if (parentItem && isItemLocked(parentItem, b0)) return session.commitInkGroup?.(group);
        const snapshot = await captureNewInkSnapshot(made);
        if (disposing || disposed) {
          if (snapshot?.url) { try { await host?.deleteFile?.(snapshot.url); } catch { /* best effort */ } }
          return null;
        }
        const uid = await session.commitInkGroup?.({ ...group, ...(snapshot?.string ? { string: snapshot.string } : {}) });
        if (!uid && snapshot?.url) {
          try { await host?.deleteFile?.(snapshot.url); } catch { /* best effort */ }
        }
        return uid;
      },
      eraseCandidates: (trail, radius) => inkHitsAt(trail, radius),
      onErase: (uids) => {
        for (const u of uids || []) cancelInkSnapshot(u);
        void session.eraseInk?.(uids);
      },
      markErasing: (uids) => markInkErase(uids),
      isLocked: () => isBoardLocked(board()),
      onLocked: () => toast(LOCKED_TOAST),
      spaceHeld: () => root.hasAttribute?.("data-pxd-space") === true,
      later: (fn, ms) => {
        let live = true;
        timers.later(() => { if (live) fn(); }, ms);
        return () => { live = false; };
      },
    });
    inkLayer.setPen(penState);
    inkLayer.setEraser(penState.eraser);
    return inkLayer;
  };
  const paintPen = () => chrome?.toolbar?.setPenState?.({ ...penState });
  const setPen = (next) => {
    Object.assign(penState, next);
    if (inkLayer) {
      inkLayer.setPen({ color: penState.color, width: penState.width });
      if (inkLayer.isEraser() !== penState.eraser) inkLayer.setEraser(penState.eraser);
    }
    paintPen();
  };
  const syncPenTool = (tool) => {
    if (tool === "pen") ensureInkLayer()?.arm(true);
    else if (inkLayer) {
      inkLayer.arm(false);
      if (penState.eraser) { penState.eraser = false; paintPen(); }
    }
  };
  const ctl = createInteractions({ actions, settings: settingsProxy });
  ctl.setTool("select");
  let tearTargetEl = null;
  let tearTargetCls = "";
  const clearTearTarget = () => {
    if (!tearTargetEl) return;
    tearTargetEl.classList.remove(tearTargetCls);
    tearTargetEl = null;
    tearTargetCls = "";
  };
  const tearCardTargetAt = (x, y, { excludeCardUid = "", excludeBlockUid = "" } = {}) => {
    clearTearTarget();
    const list = typeof doc.elementsFromPoint === "function"
      ? (doc.elementsFromPoint(x, y) || [])
      : (typeof doc.elementFromPoint === "function" ? [doc.elementFromPoint(x, y)].filter(Boolean) : null);
    if (!list) return null;
    const b = board();
    if (!b) return null;
    for (const node of list) {
      if (node.closest?.(".pxd-tear-ghost, .pxd-tear-tether, .pxd-hit-shield")) continue;
      const card = node.closest?.(".pxd-item--card");
      if (!card) continue;
      if (card.closest?.(".pxd-root") !== root) return null;
      const uid = card.dataset?.uid || card.getAttribute?.("data-uid") || "";
      if (!uid || uid === excludeCardUid) return null;
      const item = b.items.get(uid);
      if (!item || item.type !== "card") return null;
      if (item.kind === "note") {
        if (item.tableUid || item.mind || isQueryString(item.string) || isTableCard(card)) return null;
      } else if (item.kind === "block") {
        if (!item.target?.uid || item.tableUid || item.shortcut || isTableCard(card)) return null;
        let refStr = "";
        try { refStr = host?.blockString?.(item.target.uid) ?? ""; } catch { refStr = ""; }
        if (typeof refStr === "string" && (classifyString(refStr).kind === "board" || isQueryString(refStr))) return null;
      } else if (item.kind !== "page") {
        return null;
      }
      const row = node.closest?.("[data-pxd-row]");
      const rowUid = row && card.contains(row) && !row.closest?.(".pxd-item__editor")
        ? (row.getAttribute?.("data-pxd-row") || row.dataset?.pxdRow || "")
        : "";
      if (rowUid && rowUid !== excludeBlockUid && rowUid !== uid) {
        tearTargetEl = row;
        tearTargetCls = "pxd-row--target";
        tearTargetEl.classList.add(tearTargetCls);
        let rowText = "";
        try { rowText = String(host?.blockString?.(rowUid) ?? row.textContent ?? "").trim(); } catch { rowText = ""; }
        return { cardUid: uid, cardTitle: item.title || "", rowUid, rowText };
      }
      tearTargetEl = card;
      tearTargetCls = "pxd-item--drop";
      tearTargetEl.classList.add(tearTargetCls);
      return { cardUid: uid, cardTitle: item.title || "", rowUid: null, rowText: "" };
    }
    return null;
  };
  tearOff = createTearOff({
    doc,
    root,
    session,
    host,
    viewport: () => vp,
    blockedRects: () => { measure(); return chromeZones(); },
    select: (ids) => ctl.select(ids),
    toast: (message, undo) => toast(message, undo === true),
    editingUid: () => itemsR.editingUid(),
    itemOf: (uid) => board()?.items.get(uid) ?? null,
    cardTargetAt: tearCardTargetAt,
    clearCardTarget: clearTearTarget,
    dropReveal: (uid) => itemsR.dropRevealOn?.(uid),
    keepDropReveal: (uid) => itemsR.keepDropReveal?.(uid),
    // A highlight press that never moved is an ordinary press and release on the card.
    onTap: (down, up) => {
      if (disposed || !down) return;
      down.__pxdTearTap = true;
      onBoardPointerDown(down);
      if (up) onDocUp(up);
    },
    onDragChange: (active) => { if (active) { hideHover(); chrome.ctx.hide(); chromeZoneCache = null; itemsR.setHover(null); itemsR.hideRowPort?.(); } },
  });

  // ------------------------------------------------------------ DOM events → controller
  const targetOf = (t, event = null) => {
    if (!t || typeof t.closest !== "function") return { kind: "empty" };
    if (t.closest(".pxd-chrome") || inReaderText(t)) return { kind: "chrome" };
    const out = t.closest(".pxd-out");
    if (out && !t.closest(".pxd-out-menu")) {
      const owner = out.closest(".pxd-item, .pxd-section");
      return { kind: "out-arrow", uid: owner?.dataset?.uid || owner?.getAttribute?.("data-uid") };
    }
    // v3.50: the hover dot on a child row starts an arrow from that block.
    const rowPort = t.closest(".pxd-row-port");
    if (rowPort) {
      const owner = rowPort.closest?.(".pxd-item");
      return {
        kind: "port",
        uid: rowPort.dataset?.uid || owner?.dataset?.uid || owner?.getAttribute?.("data-uid") || "",
        side: "right",
        row: rowPort.dataset?.row || rowPort.getAttribute?.("data-pxd-row-port") || "",
      };
    }
    const port = t.closest(".pxd-port");
    if (port) {
      const owner = port.closest(".pxd-item, .pxd-section");
      return { kind: "port", uid: owner?.dataset?.uid || owner?.getAttribute?.("data-uid"), side: port.dataset?.side || port.getAttribute?.("data-side") };
    }
    const grip = t.closest(".pxd-grip");
    if (grip) {
      const owner = grip.closest(".pxd-item, .pxd-section");
      return { kind: "grip", uid: owner?.dataset?.uid || owner?.getAttribute?.("data-uid"), part: grip.dataset?.part || grip.getAttribute?.("data-part") };
    }
    const endHandle = t.closest(".pxd-edge__end");
    if (endHandle) return { kind: "edge-end", uid: endHandle.closest(".pxd-edge")?.dataset?.uid || endHandle.closest(".pxd-edge")?.getAttribute?.("data-uid"), end: endHandle.dataset?.end || endHandle.getAttribute?.("data-end") };
    const childMark = t.closest(".pxd-edge__child");
    if (childMark) return { kind: "edge-marker", uid: childMark.closest(".pxd-edge")?.dataset?.uid || childMark.closest(".pxd-edge")?.getAttribute?.("data-uid"), end: childMark.dataset?.end || childMark.getAttribute?.("data-end") };
    const clamped = t.closest(".pxd-edge__bend--clamped");
    if (clamped) return { kind: "edge-marker", uid: clamped.closest(".pxd-edge")?.dataset?.uid || clamped.closest(".pxd-edge")?.getAttribute?.("data-uid"), end: clamped.dataset?.end || clamped.getAttribute?.("data-end") };
    const label = t.closest(".pxd-label");
    if (label) {
      const key = label.dataset?.key || label.getAttribute?.("data-key");
      if (key) return { kind: "link", key };
      return { kind: "label", uid: label.dataset?.uid || label.getAttribute?.("data-uid") };
    }
    const edge = t.closest(".pxd-edge");
    if (edge) return { kind: "edge", uid: edge.dataset?.uid || edge.getAttribute?.("data-uid") };
    const link = t.closest(".pxd-link");
    if (link) return { kind: "link", key: link.dataset?.key || link.getAttribute?.("data-key") };
    const title = t.closest(".pxd-section__title");
    if (title) return { kind: "section-title", uid: title.closest(".pxd-section")?.dataset?.uid || title.closest(".pxd-section")?.getAttribute?.("data-uid") };
    const border = t.closest(".pxd-section__edge");
    if (border) return { kind: "section-border", uid: border.closest(".pxd-section")?.dataset?.uid || border.closest(".pxd-section")?.getAttribute?.("data-uid") };
    const item = t.closest(".pxd-item");
    // Q3: a mind map's frame is not drawn, so the space between its branches is canvas (a drag there pans, as on a
    // 500-node map that fills the view). Its nodes and count bubbles carry the map.
    if (item?.classList?.contains("pxd-item--mind") && !t.closest("[data-mind-node], [data-mind-open], .pxd-item__header")) return { kind: "empty" };
    if (item) {
      const hit = { kind: "item", uid: item.dataset?.uid || item.getAttribute?.("data-uid"), part: t.closest(".pxd-item__header") ? "header" : "body" };
      // DC: a broken chute's remove button.
      if (t.closest(".pxd-chute__remove")) { hit.part = "chute-remove"; return hit; }
      const regionMark = t.closest("[data-pxd-region]");
      if (regionMark && item.contains(regionMark)) {
        hit.row = regionMark.getAttribute?.("data-pxd-region") || "";
        hit.region = true;
        return hit;
      }
      const pinMark = t.closest("[data-pxd-pin]");
      if (pinMark && item.contains(pinMark)) {
        hit.row = pinMark.getAttribute?.("data-pxd-pin") || "";
        return hit;
      }
      // Margin notes BE: a highlight inside a live clipping starts an arrow (Connect, or Option-drag).
      if (event && (event.altKey || ctl.getTool() === "connect")) {
        const hl = clipMarkUnder(t, { x: event.clientX, y: event.clientY });
        if (hl) {
          hit.row = hl;
          hit.mark = true;
          return hit;
        }
      }
      // PG-3: the page-card row under the pointer (not for a link, checkbox or image inside it).
      const native = nativeClickKind(t);
      const row = native ? null : t.closest("[data-pxd-row]");
      if (row) hit.row = row.getAttribute?.("data-pxd-row") || row.dataset?.pxdRow || "";
      else if (!native && isTableCard(item)) {
        const cell = cellUidOf(t, { pullTree: host?.pullTree });
        if (cell) hit.row = cell;
      }
      if (!hit.row && hit.part === "body" && cardTextHit(t, item)) hit.text = true;
      return hit;
    }
    return { kind: "empty" };
  };
  // Pan, marquee and card drag never use a handle. Only an edge-end drag, a connect, or a press that
  // might start one looks at handle centres, and it uses the world points stored at render.
  const END_GESTURE = new Set(["edge-end", "connect"]);
  const NO_END_GESTURE = new Set(["pan", "marquee", "move", "lasso", "resize", "place", "section-draw", "board-draw", "region-end", "region-start", "label"]);
  const edgeEndWanted = (type, event) => {
    const kind = ctl.gestureKind();
    if (NO_END_GESTURE.has(kind)) return false;
    if (END_GESTURE.has(kind)) return true;
    if (type !== "pointerdown" && type !== "dblclick" && type !== "contextmenu") return false;
    if (event.button === 1) return false;
    return true;
  };
  const handleCenters = () => {
    const uid = selection.edge;
    const geo = uid ? edgesR.geometryOf?.(uid) : null;
    if (!geo?.start || !geo?.end) return null;
    return [
      { uid, end: "from", x: geo.start.x, y: geo.start.y },
      { uid, end: "to", x: geo.end.x, y: geo.end.y },
    ];
  };
  // Map and overview go live before every shell exists. A press on a queued card's rect is still that card.
  const queuedOverview = () => {
    if (tier === "detail") return false;
    try { if (notedSpeedFlags().overviewFast === false) return false; } catch { return false; }
    return (itemsR.queuedCount?.() || 0) > 0;
  };
  const promoteQueued = (hit) => {
    if (!hit?.uid) return null;
    if (itemsR.attachNow) itemsR.attachNow(hit.uid);
    else itemsR.ensureShell?.(hit.uid);
    if (hit.part === "title") return { kind: "section-title", uid: hit.uid };
    if (hit.part === "border") return { kind: "section-border", uid: hit.uid };
    return { kind: "item", uid: hit.uid };
  };
  // Fix R3 (live L1, E4): edges and labels sit under the cards, so an arrow's end drawn on its card (a nested board
  // card holding the moved end) catches no double-click: the card does. A double-click on a card looks under it at the
  // point for an arrow, or its label, that ends on that card, and edits that label instead.
  // Fix R4: a page card's header still renames the page; a board card's header has no double-click of its own, so an
  // arrow end there is found too. Text and rows stay with the card, as does the card being edited.
  const edgeUnderCard = (event, target) => {
    if (target?.kind !== "item" || !target.uid || typeof doc.elementsFromPoint !== "function") return null;
    if (target.text || target.row || itemsR?.editingUid?.() === target.uid) return null;
    const b = board();
    if (target.part === "header" && b?.items.get(target.uid)?.kind === "page") return null;
    let stack = null;
    try { stack = doc.elementsFromPoint(event.clientX || 0, event.clientY || 0); } catch { return null; }
    const touches = (uid) => {
      const e = uid ? b?.edges.get(uid) : null;
      return Boolean(e && [e.from, e.to, e.homeFrom?.cardUid, e.homeTo?.cardUid].includes(target.uid));
    };
    // Fix R4 (live L2): the label of an arrow that ends on this card wins over the card. Its box is read directly: a
    // card drawn on the canvas tier leaves the press on the viewport, and the label is not in the point's stack.
    const x = Number(event.clientX) || 0;
    const y = Number(event.clientY) || 0;
    for (const [uid, e] of b?.edges || []) {
      if (!touches(uid) || !e) continue;
      const label = edgesR.labelEl?.(uid);
      if (!label || label.dataset?.key || label.getAttribute?.("data-key")) continue;
      let r = null;
      try { r = label.getBoundingClientRect?.(); } catch { r = null; }
      if (r && r.width > 0 && r.height > 0 && x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height) {
        return { kind: "label", uid };
      }
    }
    for (const el of stack || []) {
      if (!el || !root.contains?.(el)) continue;
      const label = el.closest?.(".pxd-label");
      if (label && !(label.dataset?.key || label.getAttribute?.("data-key"))) {
        const uid = label.dataset?.uid || label.getAttribute?.("data-uid");
        if (touches(uid)) return { kind: "label", uid };
        continue;
      }
      const edgeEl = el.closest?.(".pxd-edge");
      const uid = edgeEl ? edgeEl.dataset?.uid || edgeEl.getAttribute?.("data-uid") : null;
      if (touches(uid)) return { kind: "edge", uid };
    }
    return null;
  };
  const normalize = (event, type = event.type) => {
    const screen = { x: (event.clientX || 0) - rootRect.left, y: (event.clientY || 0) - rootRect.top };
    const world = screenToWorld(vp, screen);
    let target = targetOf(event.target, event);
    if (target.kind === "empty" && overviewCanvasOn() && (type === "pointerdown" || type === "dblclick" || type === "contextmenu")) {
      // C2: a press on a canvas card is still empty space (a drag pans) and carries the card for the click.
      const hit = hitTest(board(), world, rects());
      if (hit?.uid && board()?.items.get(hit.uid)?.type !== "section") {
        if (type === "pointerdown") target = { kind: "empty", canvasUid: hit.uid };
        else target = promoteQueued(hit) || target;
      }
    }
    if (target.kind === "empty" && !target.canvasUid && (queuedOverview() || slicing)) {
      const next = promoteQueued(hitTest(board(), world, rects()));
      if (next) target = next;
    }
    // Fix R4 (live L2): after the canvas and queued promotions, so a card drawn on the canvas tier is checked too.
    if (type === "dblclick") target = edgeUnderCard(event, target) || target;
    if (edgeEndWanted(type, event)) {
      const near = edgeEndNearWorld(handleCenters(), world, 10, vp.zoom || 1);
      if (near) target = near;
    }
    return {
      type,
      screen,
      client: { x: event.clientX || 0, y: event.clientY || 0 },
      world,
      target,
      button: event.button ?? 0,
      buttons: event.buttons ?? 0,
      shift: Boolean(event.shiftKey),
      alt: Boolean(event.altKey),
      meta: Boolean(event.metaKey),
      ctrl: Boolean(event.ctrlKey),
      key: event.key,
      code: event.code,
      deltaX: event.deltaX || 0,
      deltaY: event.deltaY || 0,
      pointerId: event.pointerId,
      isPrimary: event.isPrimary,
      pointerType: event.pointerType,
    };
  };

  // Speed log only. Event Timing for a click inside .pxd-root, and pan fps from the gesture's rAF deltas.
  const armSpeedLog = () => {
    if (!flag("speed-log", false) || !perfLog?.armEvent) return;
    perfLog.armEvent(lifecycle);
  };
  armSpeedLog();
  let captured = false;
  // Touch and pen only. A mouse still uses the contextmenu event. No setPointerCapture.
  let pressWatch = null;
  const touchIds = new Set();
  const clearPressWatch = () => {
    pressWatch?.cancel?.();
    pressWatch = null;
  };
  const notePressMove = (event) => {
    if (!pressWatch) return;
    if (pressWatch.pointerId != null && event.pointerId != null && event.pointerId !== pressWatch.pointerId) return;
    const dist = Math.hypot((event.clientX || 0) - pressWatch.x, (event.clientY || 0) - pressWatch.y);
    if (dist > pressWatch.moved) pressWatch.moved = dist;
    if (pressWatch.moved >= LONG_PRESS_CANCEL_PX) clearPressWatch();
  };
  const endPress = (event) => {
    if (event?.pointerId != null) touchIds.delete(event.pointerId);
    else touchIds.clear();
    if (!pressWatch) return;
    if (pressWatch.pointerId == null || event?.pointerId == null || event.pointerId === pressWatch.pointerId) clearPressWatch();
  };
  const armLongPress = (event) => {
    const kind = event.pointerType;
    if (kind !== "touch" && kind !== "pen") return;
    if ((event.button ?? 0) !== 0) return;
    if (leavesBoardPointer(event.target) || inReaderText(event.target)) return;
    // A primary pointer starts a new touch sequence; ids whose pointerup never reached us are stale.
    if (event.isPrimary === true) touchIds.clear();
    if (event.pointerId != null) touchIds.add(event.pointerId);
    if (touchIds.size >= 2) {
      clearPressWatch();
      return;
    }
    clearPressWatch();
    const watch = {
      x: event.clientX || 0,
      y: event.clientY || 0,
      moved: 0,
      pointerId: event.pointerId,
      target: event.target,
      cancel: null,
    };
    watch.cancel = timers.later(() => {
      if (pressWatch !== watch || disposed) return;
      const moved = watch.moved;
      pressWatch = null;
      if (longPressAt(moved, LONG_PRESS_MS) !== "open") return;
      ctl.cancel();
      onRootContextMenu({
        type: "contextmenu",
        target: watch.target,
        clientX: watch.x,
        clientY: watch.y,
        button: 2,
        defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() {},
      });
    }, LONG_PRESS_MS);
    pressWatch = watch;
  };
  let lastUpEvent = null;
  let lastCancelEvent = null;
  const cancelActiveDrag = () => {
    if (ctl.isGesturing()) ctl.cancel();
    outlineDropCtl?.cancel?.();
    hitShield.drop();
    releaseCapture();
  };
  const onWinBlur = () => {
    if (suspended) return;
    if (ctl.isGesturing() || outlineDropCtl?.isActive?.()) cancelActiveDrag();
  };
  const onDocMove = (event) => {
    notePressMove(event);
    if (suspended || !ctl.isGesturing()) return;
    // Without setPointerCapture, releasing outside the window delivers no pointerup;
    // the next move arrives with buttons === 0 and must cancel the active drag.
    if (event.buttons === 0 && (outlineDropCtl?.isActive?.() || (event.pointerType === "mouse" && ctl.gestureKind() === "move"))) {
      cancelActiveDrag();
      return;
    }
    ctl.handle(normalize(event, "pointermove"));
    // Once a drag has moved, its click is gone, so its moves can land on the shield (the document listener reads
    // coordinates only).
    if (ctl.gestureMoved?.() && !outlineDropCtl?.isActive?.()) hitShield.raise();
  };
  const onDocUp = (event) => {
    if (event && event === lastUpEvent) return;
    lastUpEvent = event || null;
    endPress(event);
    if (suspended) return;
    if ((event?.target === win || event?.clientX < 0 || event?.clientY < 0) && outlineDropCtl?.isActive?.()) {
      cancelActiveDrag();
      return;
    }
    if (!ctl.isGesturing()) {
      outlineDropCtl?.cancel?.();
      return releaseCapture();
    }
    const panning = ctl.gestureKind() === "pan";
    ctl.handle(normalize(event, "pointerup"));
    if (panning && flag("speed-log", false)) perfLog?.endPan?.();
    // preventDefault on pointerdown suppresses the click, so a stationary ref opens here.
    // A drag sets suppressClick before this line and must not navigate.
    if (nativeClickKind(event.target) === "ref" && !suppressClick) openRefFromClick(event);
    // A gesture that outlives the release (an Option box on an image) keeps following the pointer.
    if (!ctl.isGesturing()) releaseCapture();
  };
  const onDocCancel = (event) => {
    if (event && event === lastCancelEvent) return;
    lastCancelEvent = event || null;
    endPress(event);
    if (suspended) return;
    const panning = ctl.gestureKind() === "pan";
    ctl.handle({ type: "pointercancel" });
    outlineDropCtl?.cancel?.();
    hitShield.drop();
    if (panning && flag("speed-log", false)) perfLog?.endPan?.();
    releaseCapture();
  };
  // A gesture that starts without a press on the board (the menu's "Connect from this block") follows the pointer
  // through the same document listeners a drag uses; the gesture end releases them.
  const armCapture = () => {
    if (captured || !ctl.isGesturing()) return;
    captured = true;
    doc.addEventListener("pointermove", onDocMove, true);
    doc.addEventListener("pointerup", onDocUp, true);
    doc.addEventListener("pointercancel", onDocCancel, true);
    win?.addEventListener?.("pointerup", onDocUp, true);
    win?.addEventListener?.("pointercancel", onDocCancel, true);
    win?.addEventListener?.("blur", onWinBlur);
  };
  const releaseCapture = () => {
    if (!captured) return;
    captured = false;
    doc.removeEventListener("pointermove", onDocMove, true);
    doc.removeEventListener("pointerup", onDocUp, true);
    doc.removeEventListener("pointercancel", onDocCancel, true);
    win?.removeEventListener?.("pointerup", onDocUp, true);
    win?.removeEventListener?.("pointercancel", onDocCancel, true);
    win?.removeEventListener?.("blur", onWinBlur);
  };
  // Completing a repeating task makes Better Tasks write the next occurrence on a daily or project page, not on
  // the board. Look for it after the click and offer to add it.
  const watchRecurrence = (uid) => {
    const item = uid ? board()?.items?.get(uid) : null;
    const meta = item && isTaskString(item.string) ? taskMeta(item.string, item.content) : null;
    if (!meta || meta.done || !meta.repeat || !bt.available()) return;
    const query = plainText(item.string, 80);
    const look = (attempt) => {
      if (disposed) return;
      void bt.search({ query, status: "TODO", max_results: 10 }).then((tasks) => {
        if (disposed) return;
        const next = tasks.find((t) => t.uid !== uid && !board()?.items?.has(t.uid) && t.attributes?.repeat);
        if (next) {
          const due = String(next.due || "").replace(/^\[\[|\]\]$/g, "");
          chrome.toast.show({ message: `Next occurrence${due ? ` on ${due}` : ""}`, action: { label: "Add to board", run: () => { void session.addBlockRef?.(next.uid); } } });
        } else if (attempt < 3) timers.later(() => look(attempt + 1), 2000);
      });
    };
    timers.later(() => look(1), 1500);
  };
  const flipMarker = (uid) => {
    const next = toggleTodoAt(board()?.items?.get(uid)?.string, 0);
    if (next != null) session.setString?.(uid, next);
  };
  const completeLightCheck = async (uid, box) => {
    if (readSetting("better-tasks") !== true) return;
    const item = board()?.items?.get(uid);
    if (!item || !isTaskString(item.string)) return;
    const wasDone = taskState(item.string) === "DONE";
    box.classList?.toggle("pxd-task-check--done", !wasDone);
    box.setAttribute?.("aria-checked", wasDone ? "false" : "true");
    if (wasDone) {
      const res = bt.available() ? await bt.modify(uid, { status: "TODO" }) : { ok: false };
      if (!res.ok && !disposed) flipMarker(uid);
      return;
    }
    watchRecurrence(uid);
    const res = await taskDone.complete(uid);
    if (res.ok || disposed) return;
    const via = await bt.modify(uid, { status: "DONE" });
    if (!via.ok && !disposed) flipMarker(uid);
  };
  const toggleClickedTodo = (node) => {
    // RE-5: a task card's checkbox is a light span. Done goes through Better Tasks' own checkbox path (RE-1) so the
    // Completed date and the next occurrence happen; un-doing goes through bt_modify. Either falls back to the marker.
    const light = node?.closest?.(".pxd-task-check");
    if (light) {
      const uid = light.closest?.(".pxd-item")?.getAttribute?.("data-uid");
      if (uid) void completeLightCheck(uid, light);
      return;
    }
    const card = node?.closest?.(".pxd-item");
    const uid = card?.getAttribute?.("data-uid") || card?.dataset?.uid;
    if (!uid) return;
    const stringRoot = node.closest?.(".pxd-item__string") || card;
    const boxes = [...stringRoot.querySelectorAll('input[type="checkbox"]')];
    const hit = node.closest?.("input, label, .check-container");
    const input = String(hit?.tagName || "").toLowerCase() === "input" ? hit : hit?.querySelector?.('input[type="checkbox"]');
    const index = input ? boxes.indexOf(input) : 0;
    const next = toggleTodoAt(board()?.items?.get(uid)?.string, index < 0 ? 0 : index);
    if (next == null) return;
    session.setString?.(uid, next);
  };
  let tablePointer = null;
  const inRoamTable = (node) => {
    const hostNode = tablePointerTarget(node);
    return Boolean(hostNode && root.contains(hostNode));
  };
  const tablePressSkip = ".pxd-table-overlay, .pxd-roam-table__open, .rg-root, .rg-col-resize, .rg-row-resize, .pxd-table-caption";
  const shieldTablePress = (event) => {
    try { if (notedSpeedFlags().tableCaptionEdit === false) return; } catch { return; }
    if (event.target?.closest?.(tablePressSkip)) return;
    event.preventDefault();
  };
  // A press that only ends an edit (editing card A, the press lands on card B or the canvas) owns its click: a
  // [[link]] under it must not navigate off the board on the pointerup or the click that follows.
  let editExitHold = 0;
  const holdEditExitClick = () => {
    const token = ++editExitHold;
    suppressClick = true;
    const release = () => { if (token === editExitHold) suppressClick = false; };
    const onUp = () => {
      doc.removeEventListener?.("pointerup", onUp, true);
      doc.removeEventListener?.("pointercancel", onUp, true);
      timers.later(release, 0);
    };
    doc.addEventListener?.("pointerup", onUp, true);
    doc.addEventListener?.("pointercancel", onUp, true);
    // A pointerup that never arrives must not leave every later click swallowed; a press still held keeps it.
    const fallback = () => {
      if (token !== editExitHold || disposed) return;
      if (ctl.isGesturing()) { timers.later(fallback, 1000); return; }
      doc.removeEventListener?.("pointerup", onUp, true);
      doc.removeEventListener?.("pointercancel", onUp, true);
      release();
    };
    timers.later(fallback, 1000);
  };
  let onBoardPointerDown;
  listen(root, "pointerdown", onBoardPointerDown = (event) => {
    lastPointerTarget = event.target || null;
    if (leavesBoardPointer(event.target) || inReaderText(event.target)) return;
    if (inRoamTable(event.target) && !event.__pxdGrab) {
      tablePointer = event.target;
      shieldTablePress(event);
      return;
    }
    // Interact is on: this click belongs to the reader. preventDefault or stopPropagation would block page nav.
    if (pdfClickShield(event.target)) return;
    else if (root.querySelector?.(".pxd-pdf-live")) itemsR.endPdfInteract();
    // A highlight drag-out owns its press; a tap on it comes back through here with __pxdTearTap.
    if (tearOff?.ownsPress(event) && !event.__pxdTearTap) {
      event.stopPropagation?.();
      event.preventDefault?.();
      return;
    }
    // The linked-references drawer drags a mention out. preventDefault would cancel that drag and move the card.
    if (event.target?.closest?.(".pxd-refs")) {
      event.stopPropagation();
      return;
    }
    // A rendered checkbox is not a Roam block control. Flip that TODO and leave the card alone.
    if (nativeClickKind(event.target) === "checkbox") { toggleClickedTodo(event.target); return; }
    if (mindPress(event)) return;
    measure();
    const ev = normalize(event, "pointerdown");
    const editingUid = itemsR.editingUid();
    const native = nativeClickKind(event.target);
    // E3: a grip on the editing card resizes it with the edit open (the press is cancelled, so the caret keeps focus).
    const ownGrip = Boolean(editingUid) && ev.target.kind === "grip" && ev.target.uid === editingUid;
    if (editingUid && !(ev.target.kind === "item" && ev.target.uid === editingUid) && !ownGrip && native !== "image") holdEditExitClick();
    // Keep Roam's block handlers out of the overlay. Cancelling pointerdown also suppresses the compat
    // mousedown that Roam's page refs navigate on, so a drag that starts on a [[link]] moves the card.
    // An image must keep its click so Roam can open the viewer. A ref is opened from pointerup.
    if (!(editingUid && ev.target.kind === "item" && ev.target.uid === editingUid && ev.target.part !== "header")) {
      event.stopPropagation();
      if ((native !== "image" || ev.alt) && ev.target.kind !== "label" && (ev.target.kind !== "section-title" || ev.alt)) event.preventDefault();
    }
    ctl.handle(ev);
    if (ev.target.kind === "port" && ev.target.row && ctl.gestureKind() === "connect") itemsR.hideRowPort?.();
    if (flag("speed-log", false) && ctl.gestureKind() === "pan") perfLog?.beginPan?.();
    if (ctl.isGesturing() && !captured) {
      // No setPointerCapture: capture retargets click/dblclick to the root, which made double-click on a card
      // create a phantom card and swallowed [[link]] clicks. Document/window listeners already follow the drag.
      armCapture();
    } else if (!ctl.isGesturing() && captured) {
      releaseCapture();
    }
    try {
      // Focus already on the board (and not in a text field) needs no move; root.focus() flushes pending style.
      const active = doc.activeElement;
      const onBoard = Boolean(active) && (active === root || root.contains?.(active)) && !isTextEntryTarget(active);
      if (!editingUid && ev.target.kind !== "label" && !onBoard) root.focus({ preventScroll: true });
    } catch { /* stub */ }
    armLongPress(event);
  });
  // Capture runs before a grid cell or a live sticky body can stop the bubble. A move past the
  // threshold hands the original press to the board; a click that stays put is left to the cell.
  const GRAB_SKIP = ".pxd-port, .pxd-row-port, .pxd-grip, .pxd-chrome, .rg-col-resize, .rg-row-resize, .pxd-roam-table__open, .pxd-table-overlay, .pxd-refs";
  let grab = null;
  const grabOffs = [];
  const clearGrab = () => {
    while (grabOffs.length) {
      try { grabOffs.pop()(); } catch { /* already off */ }
    }
    grab = null;
  };
  const fieldTarget = (node) => {
    const tag = String(node?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return true;
    if (node?.isContentEditable) return true;
    const ce = node?.getAttribute?.("contenteditable");
    return ce === "" || ce === "true";
  };
  const onGrabMove = (event) => {
    if (!grab) return;
    if (grab.id != null && event.pointerId != null && event.pointerId !== grab.id) return;
    const dx = (Number(event.clientX) || 0) - grab.x;
    const dy = (Number(event.clientY) || 0) - grab.y;
    if (Math.hypot(dx, dy) < 4) return;
    if (ctl.isGesturing()) { clearGrab(); return; }
    const down = grab.down;
    clearGrab();
    down.__pxdGrab = true;
    onBoardPointerDown(down);
    onDocMove(event);
  };
  const onGrabEnd = (event) => {
    if (!grab) return;
    if (grab.id != null && event.pointerId != null && event.pointerId !== grab.id) return;
    clearGrab();
  };
  listen(root, "pointerdown", (event) => {
    if ((event.button ?? 0) !== 0) return;
    // A ((pin)) ref navigates on the mousedown after this press. Cancel the press here
    // so that mousedown never starts, without a second listener on the root.
    if (stealPinPress(event)) return;
    if (leavesBoardPointer(event.target) || inReaderText(event.target)) return;
    // A highlighted passage on a resting card drags out as its own card (view/tear-off.js).
    if (ctl.getTool() === "select" && !inRoamTable(event.target) && tearOff?.highlightDown(event)) return;
    const item = event.target?.closest?.(".pxd-item");
    if (!item || !root.contains(item)) return;
    const uid = item.getAttribute?.("data-uid") || item.dataset?.uid;
    if (!uid || itemsR.editingUid?.() === uid) return;
    if (event.target?.closest?.(GRAB_SKIP)) return;
    // A bullet drag tears the block off (cards.js hands it to view/tear-off.js); it must not move the card too.
    if (tearOff && event.target?.closest?.(".pxd-outline__bullet") && !event.target.closest(".pxd-link-peek")) return;
    // Connect from a cell, row, region, or pin starts immediately. A card move still waits for 4px.
    if (ctl.getTool() === "connect") {
      const endUid = endpointUnderPointer(event.target, (node) => {
        const card = node?.closest?.(".pxd-item");
        if (!card || !isTableCard(card)) return null;
        return cellUidOf(node, { pullTree: host?.pullTree });
      }) || clipMarkUnder(event.target, { x: event.clientX, y: event.clientY });
      if (endUid) {
        event.__pxdGrab = true;
        onBoardPointerDown(event);
        return;
      }
    }
    if (nativeClickKind(event.target)) return;
    const stickyBody = Boolean(item.classList?.contains("pxd-item--sticky") && event.target?.closest?.(".pxd-item__body"));
    if (!stickyBody && fieldTarget(event.target)) return;
    if (!stickyBody && !inRoamTable(event.target) && !event.target?.closest?.(".pxd-item__body, .pxd-item__header")) return;
    if (grab) clearGrab();
    grab = { id: event.pointerId, x: Number(event.clientX) || 0, y: Number(event.clientY) || 0, down: event };
    grabOffs.push(listen(doc, "pointermove", onGrabMove, true));
    grabOffs.push(listen(doc, "pointerup", onGrabEnd, true));
    grabOffs.push(listen(doc, "pointercancel", onGrabEnd, true));
  }, true);
  // The mouseup that ends a drag must not reach a [[link]] the pointer happens to be over (it moved with the card).
  listen(doc, "mouseup", (event) => {
    if (!swallowMouseUp) return;
    swallowMouseUp = false;
    event.stopImmediatePropagation();
    event.preventDefault();
  }, true);
  // mousedown/mouseup: inner React roots (renderString links) see them first; Roam's block handlers do not.
  // A pin press that arrived as mousedown alone (no pointerdown) is stolen on this same listener.
  for (const type of ["mousedown", "mouseup"]) {
    listen(root, type, (event) => {
      if (type === "mousedown" && stealPinPress(event)) return;
      if (leavesBoardPointer(event.target) || inReaderText(event.target)) return;
      if (inRoamTable(event.target)) {
        if (type === "mousedown") {
          shieldTablePress(event);
          if (event.defaultPrevented) event.stopPropagation();
        }
        return;
      }
      const native = nativeClickKind(event.target);
      if (native === "checkbox" || native === "image") return;
      const editing = itemsR.editingUid();
      if (editing && event.target?.closest?.(".pxd-item--editing")) return;
      event.stopPropagation();
    });
  }
  listen(root, "dragstart", (event) => {
    if (leavesBoardPointer(event.target) || inReaderText(event.target) || inRoamTable(event.target) || event.target?.closest?.(".pxd-item--editing, .pxd-refs__row")) return;
    event.preventDefault();
  });
  // Capture phase only cancels the click that ends a drag. Shielding Roam's block-edit handlers happens in
  // the bubble phase, after renderString's own React roots inside cards have handled [[link]] clicks.
  listen(root, "click", (event) => {
    // A gesture still running after its release (Option box on an image) also owns the click.
    if (suppressClick || ctl.isGesturing()) { event.stopPropagation(); event.preventDefault(); return; }
    if (inRoamTable(event.target)) return;
    if (!leavesBoardPointer(event.target) && !inReaderText(event.target)) {
      const loneCard = lonePictureImg(event.target);
      if (loneCard && root.contains(loneCard)) {
        event.stopPropagation();
        event.preventDefault();
        const uid = loneCard.getAttribute?.("data-uid") || loneCard.dataset?.uid;
        if (uid && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
          if (!selection.items.includes(uid)) ctl.select([uid]);
          else if (!gesturing && !itemsR.isEditing() && !enteringEdit && !chrome.ctx.isOpen()) {
            dirty.selection = true;
            schedule();
          }
        }
        return;
      }
    }
    if (openVideoTsFromClick(event)) { event.stopPropagation(); event.preventDefault(); return; }
    // Roam's page-ref handlers stop click propagation inside the card's React root, so links are routed here,
    // in the capture phase, before the target sees the click.
    if (openRefFromClick(event)) { event.stopPropagation(); event.preventDefault(); }
  }, true);
  // Static card content: [[page]] / #tag / attr refs carry data-link-uid, ((block)) refs .rm-block-ref[data-uid].
  // Click opens them (Shift: right sidebar), matching Roam; editing cards keep Roam's own handling.
  // pointerup and the click that follows are one gesture, so the second call is a no-op.
  let lastRefKey = "";
  let lastRefAt = 0;
  // A ((pin)) press never reaches Roam, and the board stays on this page, so Roam's block-ref
  // hover (a portaled .rm-zoom) never gets the leave that would close it. The article's own
  // .rm-zoom is inline, not a portal, and is left alone.
  const dismissRoamHoverPopups = () => {
    const root = doc?.body || doc;
    if (typeof root?.querySelectorAll !== "function") return;
    const matched = [...root.querySelectorAll(".bp3-portal, .bp3-overlay")];
    for (const node of matched) {
      if (node.closest?.(".pxd-root")) continue;
      if (!node.querySelector?.(".rm-zoom")) continue;
      if (matched.some((other) => other !== node && other.contains?.(node))) continue;
      try {
        const Ctor = doc?.defaultView?.MouseEvent || globalThis.MouseEvent;
        if (typeof Ctor === "function") {
          const ev = new Ctor("mouseleave", { bubbles: true });
          node.querySelector(".rm-zoom")?.dispatchEvent?.(ev);
          node.dispatchEvent?.(ev);
        }
      } catch { /* the node is still removed */ }
      try { node.remove?.(); } catch { /* already gone */ }
    }
  };
  const openRefFromClick = (event) => {
    const t = event.target;
    if (!t?.closest || !t.closest(".pxd-item") || t.closest(".pxd-item--editing")) return false;
    const api = host?.api;
    // A block alias ([text](((uid)))) is an a.rm-alias--block carrying the block's uid in data-link-uid.
    const blockAlias = t.closest(".rm-alias--block[data-link-uid]");
    const page = blockAlias ? null : t.closest("[data-link-uid]");
    const block = blockAlias || t.closest(".rm-block-ref[data-uid]");
    const uid = page?.getAttribute("data-link-uid") || block?.getAttribute("data-link-uid") || block?.getAttribute("data-uid");
    if (!uid) return false;
    let pinJump = null;
    if (block && !page) {
      let string = "";
      try { string = host?.blockString?.(uid) || ""; } catch { string = ""; }
      const decided = refOpenPlan({ uid, string, shiftKey: Boolean(event.shiftKey) });
      if (decided.kind === "pin") pinJump = decided;
    }
    if (!pinJump && !api?.ui) return false;
    const key = `${uid}:${event.shiftKey ? 1 : 0}:${pinJump ? "pin" : "ref"}`;
    const now = Date.now();
    if (key === lastRefKey && now - lastRefAt < 500) return true;
    lastRefKey = key;
    lastRefAt = now;
    // R7 F1: a plain click on a link to a board (an alias or a ref) opens it on the surface; false: Roam's route below.
    if (!pinJump && !page && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && (event.button ?? 0) === 0
      && typeof onBoardLink === "function" && onBoardLink(uid, block) === true) return true;
    if (pinJump) {
      dismissRoamHoverPopups();
      // The pin block lives under plexus-pins. Open the PDF at the region, not that list.
      openCopiedSource(pinJump.plan, { shift: pinJump.mode === "sidebar" });
      return true;
    }
    if (event.shiftKey) api.ui.rightSidebar?.addWindow?.({ window: { type: page ? "outline" : "block", "block-uid": uid } });
    else if (page) api.ui.mainWindow?.openPage?.({ page: { uid } });
    else api.ui.mainWindow?.openBlock?.({ block: { uid } });
    return true;
  };
  // Assigned after openRefFromClick. A press before that returns false and the board handles it.
  let stealPinPress = () => false;
  stealPinPress = (event) => {
    if (event.button != null && event.button !== 0) return false;
    // While a card is being edited, a press on a pin elsewhere only ends the edit (onBoardPointerDown holds its click).
    if (itemsR.editingUid?.()) return false;
    const block = event.target?.closest?.(".rm-block-ref[data-uid]");
    if (!block || !event.target?.closest?.(".pxd-item") || event.target?.closest?.(".pxd-item--editing")) return false;
    const uid = block.getAttribute?.("data-uid") || "";
    let string = "";
    try { string = host?.blockString?.(uid) || ""; } catch { string = ""; }
    if (refOpenPlan({ uid, string, shiftKey: Boolean(event.shiftKey) }).kind !== "pin") return false;
    if (!openRefFromClick(event)) return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  };
  listen(root, "click", (event) => {
    const kind = nativeClickKind(event.target);
    if (kind === "image" || kind === "checkbox") return;
    if (inRoamTable(event.target)) return;
    // An Open button in a face adopted from the open snapshot is plain DOM until the card's body mounts again (the live
    // button stops its own click). Its board opens from here.
    const open = event.target?.closest?.(".pxd-item__open");
    if (open) {
      const uid = open.getAttribute?.("data-open-board") || open.closest?.(".pxd-item[data-uid]")?.getAttribute?.("data-uid");
      if (uid) void openBoard(uid, open.classList?.contains?.("pxd-shortcut__open") ? { via: "shortcut" } : undefined);
    }
    if (!leavesBoardPointer(event.target) && !inReaderText(event.target)) event.stopPropagation();
  });
  // R4: a "block"-look card hides its header at detail, so a table card there has no caption row to
  // double-click. Its folded table (outside an interactive Roam Grid) and the table bar stand in for it.
  const captionByTable = (target) => {
    try { if (notedSpeedFlags().tableCaptionEdit === false) return false; } catch { return false; }
    const card = target?.closest?.(".pxd-item.pxd-card--block.pxd-item--roam-table");
    if (!card || !root.contains(card)) return false;
    const lod = root.getAttribute?.("data-pxd-lod");
    if (lod === "map" || lod === "overview") return false;
    return !target.closest?.(tablePressSkip);
  };
  listen(root, "dblclick", (event) => {
    // Return before preventDefault so a triple-click can still select the text.
    if (leavesBoardPointer(event.target) || inReaderText(event.target) || (inRoamTable(event.target) && !captionByTable(event.target)) || event.target?.closest?.(".pxd-refs")) return;
    const loneCard = lonePictureImg(event.target);
    if (loneCard && root.contains(loneCard)) {
      event.stopPropagation();
      event.preventDefault();
      const uid = loneCard.getAttribute?.("data-uid") || loneCard.dataset?.uid;
      const it = uid ? board()?.items.get(uid) : null;
      if (it && it.type !== "section") {
        ctl.select([uid]);
        if (!hasOpenRoamOverlay(doc)) quicklook.open(it);
      }
      return;
    }
    if (nativeClickKind(event.target)) return;
    event.stopPropagation();
    event.preventDefault();
    // S1-b: a double-click on a node edits that node; anywhere else in a map does nothing (the map has no card editor).
    const mindItem = mindCardOf(event.target);
    if (mindItem) {
      const nodeUid = event.target?.closest?.("[data-mind-node]")?.getAttribute?.("data-mind-node");
      if (nodeUid && !event.target?.closest?.(".pxd-mind__node--editing")) {
        setMindSel(mindItem.uid, nodeUid);
        void runMindAction({ action: "edit" }, mindItem.uid, nodeUid);
      }
      return;
    }
    measure();
    ctl.handle(normalize(event, "dblclick"));
  });
  // A press that lands on the shield is handed to the element under it (the board reads presses from pointerdown).
  let sweepPointer = () => false;
  const sweepHoldKey = {};
  let sweepRects = null;
  let sweepKey = "";
  const sweepStamp = { z: NaN, x: NaN, y: NaN, n: -1 };
  let sweepHeld = false;
  let sweepRest = null;
  const HOVER_REST_MS = 80;
  // A card, label or title being edited: the shield over the field hides it from Roam Caret's elementFromPoint probe,
  // which then drops its caret on every pointer move.
  const isAnyEditing = () => {
    if (itemsR.isEditing?.() || edgesR.isEditingLabel?.()) return true;
    const active = doc?.activeElement;
    return Boolean(active && root?.contains?.(active) && isTextEntryTarget(active));
  };
  const hitShield = createHitShield({
    doc,
    root,
    // Big boards only: on a normal board the raise and drop cost a 55-80 ms frame per pan and save nothing.
    enabled: () => { try { return notedSpeedFlags().hitShield !== false && Boolean(itemsR.isBig?.() ?? itemsR.isVirtual?.()) && !isAnyEditing(); } catch { return false; } },
    later: (fn, ms) => timers.later(fn, ms),
    onSweep: (event) => sweepPointer(event),
    onLeave: () => {
      if (ghostOn) showPlacementGhost(null);
      tablePointer = null;
      pointerInside = false;
      if (pointerBoard === root) pointerBoard = null;
      itemsR.hideRowPort?.();
    },
    onWheel: (event) => (disposed || suspended ? false : wheelBurst(event)),
    onPress: (target, event) => {
      const Ctor = doc.defaultView?.PointerEvent || globalThis.PointerEvent;
      if (typeof Ctor !== "function") return;
      target.dispatchEvent(new Ctor("pointerdown", {
        bubbles: true, cancelable: true, composed: true, view: doc.defaultView,
        clientX: event.clientX, clientY: event.clientY, screenX: event.screenX, screenY: event.screenY,
        button: event.button, buttons: event.buttons, detail: event.detail,
        ctrlKey: event.ctrlKey, shiftKey: event.shiftKey, altKey: event.altKey, metaKey: event.metaKey,
        pointerId: event.pointerId, pointerType: event.pointerType, isPrimary: event.isPrimary,
      }));
    },
  });
  // A drag must not start a text selection. This was user-select:none on the root while gesturing, which
  // restyled the whole board at every gesture start. The listener is on only while a pointer gesture runs.
  const onSelectStart = (event) => {
    if (!gesturing || isTextEntryTarget(event.target)) return;
    event.preventDefault?.();
  };
  let selectGuard = false;
  const guardSelection = (on) => {
    if (on === selectGuard) return;
    selectGuard = on;
    if (on) doc.addEventListener?.("selectstart", onSelectStart, true);
    else doc.removeEventListener?.("selectstart", onSelectStart, true);
  };
  const WHEEL_MEASURE_MS = 150;
  let wheelMeasuredAt = -Infinity;
  // The burst after its first event comes from the hit shield (the targets below are what the first event saw).
  const wheelBurst = (event) => {
    itemsR.cancelCardPeek?.();
    // The outer Roam page scrolls without any pointer event on the board, so the root is measured again; inside a
    // wheel burst that read forced a style recalc of the whole board on every event (PhD main board: ~14 ms each).
    const t = perfNow();
    if (!wheelLayer || t - wheelMeasuredAt > WHEEL_MEASURE_MS) { measure(); wheelMeasuredAt = t; }
    // The hit-test inside this wheel builds the queued card under the pointer unless the hold is already on.
    // Raise the burst before normalize. A wheel the controller ignores puts the layer back.
    const openedBurst = !wheelLayer && !gesturing && deferOn() && Boolean(itemsR.isVirtual?.());
    zoomWheel = Boolean(event.ctrlKey || event.metaKey || setting("wheel", "pan") === "zoom");
    if (openedBurst) {
      wheelLayer = true;
      world.style.willChange = worldLayerStyle();
      syncShellHold();
    }
    const handled = ctl.handle(normalize(event, "wheel"));
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
      // A wheel pan or zoom is not a pointer gesture, so the world was never its own layer and every wheel frame
      // repainted every shell and edge (PhD main board at map zoom: ~60% of a pan). The settle drops the layer.
      if (!wheelLayer && !gesturing) {
        wheelLayer = true;
        world.style.willChange = worldLayerStyle();
      }
      syncShellHold();
      // Pan bursts only: a zoom burst re-tiers the board under the cursor, and the hover change the shield causes at
      // its start and end measured slower there (zoom-in p95 168 -> 268-300 ms on the PhD main board).
      if (!event.ctrlKey && !event.metaKey) hitShield.raise();
      else hitShield.drop();
      settle();
    } else if (openedBurst) {
      wheelLayer = false;
      world.style.willChange = worldLayerStyle();
      syncShellHold();
    }
    return handled;
  };
  listen(root, "wheel", (event) => {
    if (leavesBoardPointer(event.target)) return;
    if (!event.ctrlKey && !event.metaKey && inRoamTable(event.target)) { event.stopPropagation(); return; }
    // PG-1: a plain wheel scrolls a long page card's body until it hits an end; Cmd/Ctrl+wheel still zooms.
    if (pageBodyWantsWheel(event.target, event)) { event.stopPropagation(); return; }
    wheelBurst(event);
  }, { passive: false });
  // Right-click: the controller decides what was hit and asks us to open the menu; an editing card keeps the
  // browser's own menu (the controller returns false there). A long-press calls this same function.
  const onRootContextMenu = (event) => {
    if (leavesBoardPointer(event.target) || inReaderText(event.target) || inRoamTable(event.target)) return;
    event.stopPropagation?.();
    // Roam's own menu for a ref / tag already handled this (its React root ran first); links and images keep the browser's.
    if (event.defaultPrevented) return;
    const native = event.target?.closest?.(NATIVE_MENU_TARGETS);
    // An image card's picture fills the card: there it is the card, so its menu (Lift onto board…) can be reached.
    const picture = native?.tagName === "IMG" && board()?.items?.get?.(native.closest?.("[data-uid]")?.getAttribute?.("data-uid"))?.kind === "image";
    if (native && native.closest?.(".pxd-item__body") && !picture) return;
    lastMenuRowUid = event.target?.closest?.("[data-pxd-row]")?.getAttribute?.("data-pxd-row") || null;
    measure();
    const handled = ctl.handle(normalize(event, "contextmenu"));
    lastMenuRowUid = null;
    if (handled) event.preventDefault?.();
  };
  listen(root, "contextmenu", onRootContextMenu);
  const hoverCardAt = (uid) => {
    const it = uid ? board()?.items.get(uid) : null;
    return it && it.type === "card" ? it : null;
  };
  const openHover = (it) => {
    hoverUid = it.uid;
    const anchor = () => {
      const r = rects().get(it.uid);
      if (!r) return null;
      const rect = toScreenRect(r);
      return { kind: "items", rect, cards: cardsNear(rect, new Set([it.uid])) };
    };
    chrome.ctx.show(it.kind === "board" ? "board" : "card", cardModel(it), anchor);
    chromeZoneCache = null;
  };
  const showHover = (uid) => {
    if (gesturing || itemsR.isEditing()) { cancelHoverGrace(); hoverUid = null; return; }
    if (selectionOwnsBar()) { cancelHoverGrace(); hoverUid = null; return; }
    const it = hoverCardAt(uid);
    if (hoverUid && chrome.ctx.isOpen()) {
      // Back on the card whose bar is up: the grace is void.
      if (it && it.uid === hoverUid) { cancelHoverGrace(); return; }
      // Onto another card: switch at once (no wait, no hide/show flicker).
      if (it) { cancelHoverGrace(); openHover(it); return; }
      // Off every card onto empty canvas: keep the bar for the grace, so the pointer can reach it.
      if (hoverPending) return;
      const pending = { cancel: null };
      pending.cancel = timers.later(() => {
        hoverPending = null;
        if (disposed || gesturing || itemsR.isEditing() || selectionOwnsBar()) { hoverUid = null; return; }
        hideHover();
      }, HOVER_GRACE);
      hoverPending = pending;
      return;
    }
    cancelHoverGrace();
    if (!it) { if (hoverUid) { hoverUid = null; chrome.ctx.hide(); } return; }
    openHover(it);
  };
  const CHROME_ZONES = ".pxd-rail, .pxd-toolbar, .pxd-palette, .pxd-dock__options, .pxd-dock__more-menu, .pxd-minimap, .pxd-props, .pxd-legend, .pxd-panel, .pxd-ctx, .pxd-menu, .pxd-popover, .pxd-read, .pxd-video, .pxd-web-pane, .pxd-fstabs";
  const CHROME_ZONE_STALE_MS = 1000;
  const chromeZones = () => {
    const now = perfNow();
    if (chromeZoneCache && chromeZoneCache.key === sweepKey && now - chromeZoneCache.at < CHROME_ZONE_STALE_MS) return chromeZoneCache.zones;
    const zones = [];
    let nodes = [];
    try { nodes = root.querySelectorAll?.(CHROME_ZONES) || []; } catch { nodes = []; }
    const rootLeft = rootRect.left || 0;
    const rootRight = rootLeft + (rootRect.width || 0);
    const dockLeft = root.classList?.contains?.("pxd-root--dock-left");
    for (const node of nodes) {
      let r = null;
      try { r = node.getBoundingClientRect?.(); } catch { r = null; }
      if (!r || !(r.width > 0) || !(r.height > 0)) continue;
      const right = r.right ?? r.left + r.width;
      const bottom = r.bottom ?? r.top + r.height;
      // The rail's halo runs to the board's right edge and a left tool bar's halo runs to the left edge,
      // so slamming the pointer to either edge never raises the hit shield over the chrome.
      if (node.classList?.contains("pxd-rail")) zones.push({ left: r.left - 14, top: r.top - 8, right: Math.max(right, rootRight) + 8, bottom: bottom + 8 });
      else if (dockLeft && node.classList?.contains("pxd-palette")) zones.push({ left: Math.min(r.left, rootLeft) - 8, top: r.top - 8, right: right + 10, bottom: bottom + 8 });
      else zones.push({ left: r.left - 6, top: r.top - 6, right: right + 6, bottom: bottom + 6 });
    }
    chromeZoneCache = { key: sweepKey, at: now, zones };
    return zones;
  };
  const pointInChrome = (x, y) => {
    for (const z of chromeZones()) {
      if (x >= z.left && x <= z.right && y >= z.top && y <= z.bottom) return true;
    }
    return false;
  };
  dropSweepShield = () => {
    if (sweepRest) { sweepRest(); sweepRest = null; }
    sweepHeld = false; try { sharedBgBudget().hold(sweepHoldKey, false); } catch { /* budget */ }
    hitShield.drop();
  };
  // H1-1 (rowPortLazy): the model answers first (no card under the pointer, or a chrome zone: hide, no DOM read); a
  // settle asks for one frame read, taken at the start of a frame before the settle's own writes, and nothing runs again
  // while the camera, the board and the pointer are as the last read saw them.
  let rowSyncAt = null;
  let rowSyncFrame = null;
  const rowPortLazyOn = () => { try { return notedSpeedFlags().rowPortLazy !== false; } catch { return true; } };
  const rowSyncStamp = () => ({ x: vp.x, y: vp.y, zoom: vp.zoom, px: lastPointer.x, py: lastPointer.y, b: board(), r: rects() });
  const rowSyncSame = (a) => Boolean(a && rowSyncAt && a.x === rowSyncAt.x && a.y === rowSyncAt.y && a.zoom === rowSyncAt.zoom
    && a.px === rowSyncAt.px && a.py === rowSyncAt.py && a.b === rowSyncAt.b && a.r === rowSyncAt.r);
  const rowPortBlocked = () => disposed || gesturing || isAnyEditing() || !pointerInside || tearOff?.dragging() || hitShield.isUp();
  const rowPortModelHasCard = () => {
    if (tier !== "detail") return false;
    const b = board();
    if (!b) return false;
    const screen = { x: lastPointer.x - (rootRect.left || 0), y: lastPointer.y - (rootRect.top || 0) };
    const hit = hitTest(b, screenToWorld(vp, screen), paintRects());
    return hit?.part === "body" && b.items.get(hit.uid)?.type === "card";
  };
  const readRowPort = () => {
    rowSyncAt = rowSyncStamp();
    let under = null;
    try { under = doc.elementFromPoint(lastPointer.x, lastPointer.y); } catch { under = null; }
    if (under && root.contains?.(under)) itemsR.rowPortOver?.({ target: under, buttons: 0, force: true });
    else itemsR.hideRowPort?.();
  };
  syncRowPortAtPointer = (deferred = false) => {
    if (rowPortBlocked()) return;
    if (!lastPointer || typeof doc.elementFromPoint !== "function") return;
    if (!rowPortLazyOn()) { readRowPort(); return; }
    if (!rowPortModelHasCard()) { rowSyncAt = null; itemsR.hideRowPort?.(); return; }
    // F1b-3: the same stamp skips only while the dot is still up; a dot hidden since (a sweep onto another card, a body
    // re-render, a leave) is read again at the same pixel.
    if (rowSyncSame(rowSyncStamp()) && (itemsR.rowPortCardUid?.() || "")) return;
    const run = () => {
      if (rowPortBlocked() || !lastPointer) return;
      if (pointInChrome(lastPointer.x, lastPointer.y)) { rowSyncAt = null; itemsR.hideRowPort?.(); return; }
      readRowPort();
    };
    if (!deferred) { run(); return; }
    if (rowSyncFrame) return;
    rowSyncFrame = timers.frame(() => { rowSyncFrame = null; run(); }, "row-port-sync");
  };
  // Both callers (sweepPointer and the pointermove handler) have already checked isAnyEditing().
  const sweepMove = (event) => {
    lastPointer = { x: event.clientX || 0, y: event.clientY || 0 };
    pointerInside = true;
    pointerBoard = root;
    const b = board();
    const itemCount = b?.items?.size || 0;
    if (sweepStamp.z !== vp.zoom || sweepStamp.x !== vp.x || sweepStamp.y !== vp.y || sweepStamp.n !== itemCount) {
      sweepStamp.z = vp.zoom; sweepStamp.x = vp.x; sweepStamp.y = vp.y; sweepStamp.n = itemCount;
      sweepKey = `${vp.zoom}|${vp.x}|${vp.y}|${itemCount}`;
      sweepRects = null;
    }
    // Onto the rail or other chrome (or its approach halo): the shield must not sit over it.
    if (pointInChrome(event.clientX || 0, event.clientY || 0)) {
      dropSweepShield();
      itemsR.setHover(null);
      rowSyncAt = null;
      itemsR.hideRowPort?.();
      return false;
    }
    let big = false;
    try { big = notedSpeedFlags().hitShield !== false && Boolean(itemsR.isBig?.()); } catch { big = false; }
    if (big) hitShield.raise();
    if (!sweepHeld) { sweepHeld = true; try { sharedBgBudget().hold(sweepHoldKey, true); } catch { /* budget */ } }
    try { setHitGridEnabled(notedSpeedFlags().hitGrid !== false); } catch { /* flags */ }
    if (!sweepRects) sweepRects = paintRects();
    const screen = { x: (event.clientX || 0) - (rootRect.left || 0), y: (event.clientY || 0) - (rootRect.top || 0) };
    const hit = b ? hitTest(b, screenToWorld(vp, screen), sweepRects) : null;
    const item = hit?.part === "body" ? b.items.get(hit.uid) : null;
    const uid = item?.type === "card" ? hit.uid : null;
    const portCard = itemsR.rowPortCardUid?.() || "";
    if (portCard && portCard !== (uid || "")) { rowSyncAt = null; itemsR.hideRowPort?.(); }
    itemsR.setHover(uid);
    if (sweepRest) { sweepRest(); sweepRest = null; }
    sweepRest = timers.later(() => {
      sweepRest = null;
      if (disposed) return;
      sweepHeld = false; try { sharedBgBudget().hold(sweepHoldKey, false); } catch { /* budget */ }
      hitShield.drop();
      const card = uid ? board()?.items.get(uid) : null;
      const nextLift = card?.kind === "pdf" ? uid : "";
      if (nextLift !== liftHoverUid) { liftHoverUid = nextLift; scheduleLift(); }
      showHover(uid);
      syncRowPortAtPointer();
    }, HOVER_REST_MS);
    return true;
  };
  sweepPointer = (event) => {
    if (!gestureJobsOn() || event?.buttons || isAnyEditing()) {
      if (isAnyEditing()) dropSweepShield();
      return false;
    }
    return sweepMove(event);
  };
  listen(root, "pointermove", (event) => {
    pointerInside = true;
    pointerBoard = root;
    tablePointer = inRoamTable(event.target) ? event.target : null;
    lastPointer = { x: event.clientX || 0, y: event.clientY || 0 };
    lastPointerTarget = event.target || null;
    // S1-a: an armed create tool shows what a click would place, at its real size, under the pointer.
    if (CREATE_TOOLS.has(ctl.getTool?.()) && !gesturing && !event.buttons) ghostAtPointer();
    else if (ghostOn) showPlacementGhost(null);
    // v3.50: the child-row connect dot follows the hovered row (no write when the row is the same).
    if (!gesturing) itemsR.rowPortOver?.(event);
    if (tearOff?.dragging()) return;
    const editing = isAnyEditing();
    if (editing && (hitShield.isUp() || sweepRest)) dropSweepShield();
    if (gesturing) markGestureShells();
    if (event.target?.closest?.(".pxd-chrome")) {
      // A shield left up from a sweep never stays over chrome the pointer reached.
      if (hitShield.isUp() || sweepRest) dropSweepShield();
      // The bar, its bridge and its popovers count as the card: hovering them keeps the toolbar.
      if (hoverPending && event.target.closest(".pxd-ctx")) cancelHoverGrace();
      return;
    }
    // The sweep is the big-board cost. A normal board still builds the card and shows the toolbar on this move.
    if (gestureJobsOn() && !event.buttons && gestureBoardBig()) {
      // Editing on a big board: no sweep and no hover toolbar while the pointer crosses other cards.
      if (editing) itemsR.setHover(null);
      else sweepMove(event);
      return;
    }
    if (sweepRest) { sweepRest(); sweepRest = null; }
    sweepHeld = false; try { sharedBgBudget().hold(sweepHoldKey, false); } catch { /* budget */ }
    const pdfNode = event.target?.closest?.(".pxd-item--pdf");
    const pdfUnder = pdfNode?.getAttribute?.("data-uid") || "";
    if (pdfUnder !== liftHoverUid) { liftHoverUid = pdfUnder; scheduleLift(); }
    const node = event.target?.closest?.(".pxd-item--card");
    let uid = node?.getAttribute?.("data-uid") || node?.dataset?.uid || null;
    if (!uid && queuedOverview() && !overviewCanvasOn() && !event.target?.closest?.(".pxd-item, .pxd-section")) {
      const screen = { x: (event.clientX || 0) - (rootRect.left || 0), y: (event.clientY || 0) - (rootRect.top || 0) };
      const hit = hitTest(board(), screenToWorld(vp, screen), rects());
      if (hit?.part === "body") {
        itemsR.ensureShell?.(hit.uid);
        uid = hit.uid;
      }
    }
    showHover(uid);
  });
  // The root is a clipped box, never a scroller: focus, scrollIntoView and Roam's reader can still move it, which slides the pane header under Roam's top bar.
  const pinScroll = (node) => () => {
    if (node && (node.scrollTop || node.scrollLeft)) { node.scrollTop = 0; node.scrollLeft = 0; }
  };
  listen(root, "scroll", pinScroll(root));
  if (mountEl) listen(mountEl, "scroll", () => { if (isFullscreen) pinScroll(mountEl)(); });
  listen(root, "pointerenter", () => { pointerInside = true; pointerBoard = root; });
  listen(root, "pointerleave", (event) => {
    // Raising hitShield covers the board from document.body and fires pointerleave on root.
    // Keep pointerInside and the child-row connect dot while the shield owns the hover sweep.
    if (hitShield.isUp() || (event?.relatedTarget && event.relatedTarget === hitShield.element?.())) return;
    if (ghostOn) showPlacementGhost(null);
    tablePointer = null;
    pointerInside = false;
    if (pointerBoard === root) pointerBoard = null;
    rowSyncAt = null;
    itemsR.hideRowPort?.();
  });
  const closeHighlightDialog = () => {
    const node = highlightDialog;
    const anchor = highlightDialogAnchor;
    highlightDialog = null;
    highlightDialogAnchor = null;
    anchor?.setAttribute?.("aria-expanded", "false");
    if (node && typeof node.close === "function") node.close();
    else node?.remove?.();
  };
  const dateBlockForDrop = (dropString) => {
    const text = String(dropString ?? "").trim();
    const match = BLOCK_REF.exec(text);
    if (!match) return null;
    const uid = match[1];
    let string = null;
    try { string = host?.blockString?.(uid); } catch { string = null; }
    if (typeof string !== "string" || !isDateBlockString(string)) return null;
    let children = [];
    try {
      const tree = host?.pdfHighlightTree?.(uid);
      children = Array.isArray(tree) ? tree : [];
    } catch { children = []; }
    return { uid, string, children };
  };
  const pdfSourceOf = (item) => {
    if (item?.target?.kind === "block") {
      try { return host?.blockString?.(item.target.uid) || ""; } catch { return ""; }
    }
    return typeof item?.string === "string" ? item.string : "";
  };
  const openHighlightPicker = (item, anchor) => {
    if (disposed || item?.kind !== "pdf") return;
    closeHighlightDialog();
    let pageUid = null;
    try { pageUid = host?.pdfCover?.(pdfSourceOf(item), { fresh: true })?.pageUid || null; } catch { pageUid = null; }
    let tree = [];
    try {
      const pulled = pageUid ? host?.pdfHighlightTree?.(pageUid) : [];
      tree = Array.isArray(pulled) ? pulled : [];
    } catch { tree = []; }
    const placed = [...(board()?.items.values() || [])];
    const rows = highlightRows(tree, { placed });
    if (pdfCountCache.get(item.uid) !== rows.length) {
      pdfCountCache.set(item.uid, rows.length);
      const have = anchor?.classList?.contains?.("pxd-pdf-highlights")
        ? anchor
        : itemsR.shellOf?.(item.uid)?.querySelector?.(".pxd-pdf-highlights");
      if (have) setHighlightCount(have, rows.length);
    }
    const live = rects().get(item.uid);
    const origin = {
      x: (live?.x ?? item.x ?? 0) + (live?.w ?? item.w ?? 0) + 40,
      y: live?.y ?? item.y ?? 0,
    };
    const node = openHighlightDialog(doc, {
      rows,
      origin,
      avoid: () => {
        const b = board();
        const r = rects();
        const out = [];
        for (const it of b?.items.values() || []) {
          if (it.type === "section") continue;
          const ir = r.get(it.uid);
          if (ir) out.push(ir);
        }
        return out;
      },
      onPlace: (items, { omitted = 0 } = {}) => {
        if (!items?.length) return;
        if (omitted > 0) toast(`Placed ${items.length}. ${omitted} left: run Add highlights again.`);
        const made = session.addRefCards?.(items);
        Promise.resolve(made).then((uids) => {
          if (!disposed && Array.isArray(uids) && uids.length) ctl.select(uids);
        }).catch(() => {});
      },
      onClose: () => {
        highlightDialog = null;
        highlightDialogAnchor?.setAttribute?.("aria-expanded", "false");
        highlightDialogAnchor = null;
      },
    });
    highlightDialog = node;
    highlightDialogAnchor = anchor || null;
    anchor?.setAttribute?.("aria-expanded", "true");
    tooltip.hide();
    root.append(node);
    if (anchor?.getBoundingClientRect) {
      placeNearAnchor(node, anchor.getBoundingClientRect(), root, { gap: 6 });
    }
  };
  // Header text is replaced when the card body mounts, so the button stays on the card.
  // `changed` is the set of item uids this sync touched (null: all). The highlight count is a graph read, so a
  // button that is already there is refreshed only when its card changed.
  // WS2: each count is a graph query (host.pdfCover). On a big board a structural edit or the PDF title tail asked for
  // every PDF at once (stress board: 123 queries, a 144 ms task). With more than PDF_COUNT_SYNC_MAX buttons to fill,
  // the counts run on the shared background budget, PDF_COUNT_PART a part, and a new button shows the last known
  // count meanwhile. Small boards, bgBudget off and fastPdfCounts off keep the one synchronous pass.
  const PDF_COUNT_SYNC_MAX = 6;
  const PDF_COUNT_BUILD_MAX = 8;
  const PDF_COUNT_PART = 5;
  // Wall clock for one part of counts, and the most cover-index warm steps one count job waits for.
  const PDF_COUNT_MS = 4;
  const PDF_WARM_MAX = 4;
  const PDF_WARM_JOB_MAX = 200;
  const pdfCountCache = new Map(); // pdf item uid -> last count read
  let pdfCountJob = null;
  const pdfCountQueue = new Set();
  const pdfCountStats = { queries: 0, jobs: 0, parts: 0 };
  const slicePdfCounts = () => {
    try {
      const f = notedSpeedFlags();
      return f.fastPdfCounts !== false && f.bgBudget !== false;
    } catch { return false; }
  };
  const readPdfCount = (item) => {
    let count = 0;
    pdfCountStats.queries += 1;
    try { count = Number(host?.pdfCover?.(pdfSourceOf(item))?.count) || 0; } catch { count = 0; }
    pdfCountCache.set(item.uid, count);
    return count;
  };
  const queuePdfCounts = (uids) => {
    for (const uid of uids) pdfCountQueue.add(uid);
    if (pdfCountJob || !pdfCountQueue.size) return;
    pdfCountStats.jobs += 1;
    let warmSteps = 0;
    let warmJob = null;
    let warmDone = false;
    pdfCountJob = timers.bgRun((deadline) => {
      if (disposed) { pdfCountJob = null; pdfCountQueue.clear(); return true; }
      // WS5+WS6: a count can be the read that builds the whole cover index (coverIndexNow, 165 ms in one part). When
      // the host can build it in steps, this job takes one step a turn first; the counts then read the warm index.
      // Handles both { step() } job objects (WS5 roam.js) and boolean-returning warmers (stubs).
      if (!warmDone && typeof host?.warmCoverIndexJob === "function") {
        if (typeof host.coverIndexReady === "function" && host.coverIndexReady() === true) {
          warmDone = true;
        } else {
          let warm = true;
          let cap = PDF_WARM_MAX;
          try {
            if (warmJob) {
              cap = PDF_WARM_JOB_MAX;
              warm = warmJob.step() === true;
            } else {
              const res = host.warmCoverIndexJob();
              if (res && typeof res.step === "function") {
                warmJob = res;
                cap = PDF_WARM_JOB_MAX;
                warm = warmJob.step() === true;
              } else {
                warm = res === true;
              }
            }
          } catch { warm = true; }
          warmSteps += 1;
          if (!warm && warmSteps < cap) {
            pdfCountStats.parts += 1;
            return false;
          }
          warmDone = true;
        }
      }
      const t0 = perfNow();
      const b = board();
      let n = 0;
      for (const uid of pdfCountQueue) {
        if (n >= PDF_COUNT_PART) break;
        if (n > 0 && perfNow() - t0 >= PDF_COUNT_MS) break;
        if (n > 0 && typeof deadline?.timeRemaining === "function" && deadline.timeRemaining() <= 0) break;
        pdfCountQueue.delete(uid);
        const item = b?.items.get(uid);
        if (item?.kind !== "pdf") continue;
        const have = itemsR.shellOf?.(uid)?.querySelector?.(".pxd-pdf-highlights");
        if (!have) continue;
        setHighlightCount(have, readPdfCount(item));
        n += 1;
      }
      pdfCountStats.parts += 1;
      if (pdfCountQueue.size) return false;
      pdfCountJob = null;
      return true;
    }, { partMs: 4, label: "pdf-counts" });
  };
  const refreshPdfHighlightCounts = () => {
    const b = board();
    if (!b) return;
    const due = [];
    for (const item of b.items.values()) {
      if (item?.kind !== "pdf") continue;
      const have = itemsR.shellOf?.(item.uid)?.querySelector?.(".pxd-pdf-highlights");
      if (have) due.push([item, have]);
    }
    if (due.length > PDF_COUNT_SYNC_MAX && slicePdfCounts()) {
      queuePdfCounts(due.map(([item]) => item.uid));
      return;
    }
    for (const [item, have] of due) {
      pdfCountQueue.delete(item.uid);
      setHighlightCount(have, readPdfCount(item));
    }
  };
  // The PDF and highlight cards of a board, as one string (count, uids, targets), kept per board object.
  const pdfSigMemo = new WeakMap();
  let lastPdfSig = null;
  let lastPdfBoard = null;
  const pdfHighlightSig = (b) => {
    if (!b?.items) return "";
    const memo = pdfSigMemo.get(b);
    if (memo && memo.items === b.items && memo.size === b.items.size) return memo.sig;
    const parts = [];
    for (const item of b.items.values()) {
      if (item?.kind !== "pdf" && item?.kind !== "highlight") continue;
      parts.push(`${item.kind}:${item.uid}>${item.target?.uid ?? ""}`);
    }
    const sig = `${b.uid}|${parts.length}|${parts.join(",")}`;
    pdfSigMemo.set(b, { items: b.items, size: b.items.size, sig });
    return sig;
  };
  const ensurePdfHighlightButtons = (changed = null) => {
    if (disposed) return;
    const b = board();
    if (!b) return;
    const need = [];
    for (const item of b.items.values()) {
      if (item?.kind !== "pdf") continue;
      const shell = itemsR.shellOf?.(item.uid);
      if (!shell) continue;
      const have = shell.querySelector?.(".pxd-pdf-highlights");
      if (have && changed && !changed.has(item.uid)) continue;
      need.push([item, shell, have]);
    }
    // A full pass (open, structural edit) on a board with many PDF shells reads no counts in this frame. A partial
    // pass whose sync rebuilt many PDF shells (their buttons are new) waits on the budget too.
    const deferCounts = need.length > PDF_COUNT_BUILD_MAX && slicePdfCounts();
    for (const [item, shell, have] of need) {
      const count = deferCounts ? (pdfCountCache.get(item.uid) ?? 0) : readPdfCount(item);
      if (have) { if (!deferCounts) setHighlightCount(have, count); continue; }
      const btn = pdfHighlightButton(doc, () => openHighlightPicker(item, btn), count);
      btn.classList.add("pxd-hl-add");
      shell.append(btn);
    }
    if (deferCounts) queuePdfCounts(need.map(([item]) => item.uid));
  };
  const dropEffectFor = (effectAllowed) => {
    const a = String(effectAllowed || "uninitialized");
    if (a === "all" || a === "uninitialized" || /copy/i.test(a)) return "copy";
    if (/move/i.test(a)) return "move";
    if (/link/i.test(a)) return "link";
    return "copy";
  };
  // E6: an Add panel row dragged over the board shows the card it will become: a translucent card at landing size
  // and board zoom, under the grab point, hidden off the board. The section it would land in takes the drop
  // highlight. Built on the first dragover, moved by dragover (transform only), gone on dragend, drop or Escape.
  let panelGhost = null;
  let panelGhostSize = null;
  let panelSection = null;
  let panelPoint = "";
  const fromPanel = (event) => {
    const drag = panelDrag();
    if (!drag) return null;
    const types = event?.dataTransfer?.types;
    if (types && typeof types[Symbol.iterator] === "function" && !Array.from(types).includes(CARD_MIME)) return null;
    return drag;
  };
  const panelLandingSize = (drag) => {
    const w = Number(setting("default-card-width", DEFAULT_SIZES.card.w)) || DEFAULT_SIZES.card.w;
    const h = Number(setting("default-card-height", DEFAULT_SIZES.card.h)) || DEFAULT_SIZES.card.h;
    let first = null;
    try {
      // The drop's own sizing rule (page, image, plain card), read once per drag; no date expansion here.
      first = drag.string ? planDroppedCards([{ string: drag.string, ...(drag.size || {}) }], { card: { w, h }, page: PAGE_CARD, at: { x: 0, y: 0 }, blockString: readBlock })?.[0] : null;
    } catch { first = null; }
    return { w: Number(first?.w) || w, h: Number(first?.h) || h };
  };
  const setPanelSection = (uid) => {
    if (uid === panelSection) return;
    panelSection = uid;
    itemsR.setHover(uid);
  };
  // Leaving the board hides the ghost at once; it comes back on the next dragover inside. Listened only while a
  // ghost is up, so a board at rest carries no extra listener.
  let offPanelLeave = null;
  const onPanelLeave = (event) => {
    if (!panelGhost) return;
    const to = event.relatedTarget;
    if (to && root.contains?.(to)) return;
    panelGhost.element?.()?.classList?.add?.("pxd-ghost--away");
    panelPoint = "";
    setPanelSection(null);
    if (libOutline) libOutline.style.display = "none";
  };
  // R7 L1-d: the landing outline (one element: the card, or the whole grid of a stack, snapped like the drop) and the
  // outcome line under the ghost (New card, Into <section>, Already on this board…, Not here). Built with the ghost,
  // moved by transform, gone with it.
  let libOutline = null;
  let libLabel = null;
  let libAlready = 0;
  let libLands = 0;
  let libLabelText = "";
  const libBox = (cls) => {
    const n = doc.createElement("div");
    n.className = cls;
    n.setAttribute("aria-hidden", "true");
    root.append(n);
    return n;
  };
  // R8 LA-d: on the bare board a landing lies clear of sections and of cards, except a card under the pointer. The rects
  // are gathered once per drag (the board does not change under a drag); the outline and the drop call the same rule.
  let libObstacles = null;
  const SECTION_TITLE_ROOM = 32;
  const landingObstacles = () => {
    if (libObstacles) return libObstacles;
    const b = board();
    const r = rects();
    const out = [];
    if (b) {
      for (const item of b.items.values()) {
        const rect = r?.get?.(item.uid);
        if (!rect || !(rect.w > 0) || !(rect.h > 0)) continue;
        out.push(item.type === "section"
          ? { x: rect.x, y: rect.y - SECTION_TITLE_ROOM, w: rect.w, h: rect.h + SECTION_TITLE_ROOM, section: true }
          : { x: rect.x, y: rect.y, w: rect.w, h: rect.h });
      }
    }
    libObstacles = out;
    return out;
  };
  const onBareBoard = (into) => !into || into === board()?.uid;
  // R10 Y2: the board header's bottom edge in board units, plus a gap: a library stack lands below it. Null when the
  // top bar is not measured.
  const headerLine = () => {
    try {
      const tb = chrome.toolbar.el?.getBoundingClientRect?.();
      if (!tb?.height || chrome.toolbar.el?.style?.display === "none") return null;
      const rr = root.getBoundingClientRect?.() || rootRect;
      return screenToWorld(vp, { x: 0, y: Math.max(0, tb.bottom - (rr.top || 0)) + 12 }).y;
    } catch { return null; }
  };
  // R8 LA-f2: the drag keeps the last answer and reuses it while the land rect and the card under the pointer are the
  // same (with snap on the rect changes once per grid cell); the drop always asks afresh.
  let libClear = null;
  const clearInput = (land, p) => {
    // A section is always kept clear (the drop is not into it); a card the pointer is over may be landed on.
    const under = (o) => !o.section && p.x >= o.x && p.x <= o.x + o.w && p.y >= o.y && p.y <= o.y + o.h;
    const all = landingObstacles();
    const kept = [];
    let skipped = "";
    for (let i = 0; i < all.length; i += 1) { if (under(all[i])) skipped += `${i},`; else kept.push(all[i]); }
    return { kept, key: `${land.x},${land.y},${land.w},${land.h}|${skipped}|${setting("snap-grid", false) === true}` };
  };
  const clearOfBoard = (land, p, { reuse = false, input = null } = {}) => {
    const { kept, key } = input || clearInput(land, p);
    if (reuse && libClear?.key === key) return { ...libClear.out };
    const out = clearLanding(land, kept, { snap: setting("snap-grid", false) === true });
    const box = { x: out.x, y: out.y, w: out.w, h: out.h };
    libClear = { key, out: box };
    return { ...box };
  };
  // R8 LA-f2: at most one landing search per animation frame during a drag. A move that would search again in the same
  // frame keeps the outline where it is and paints the latest point on the next frame.
  let libClearFrame = false;
  let libPaintLater = null;
  const searchedThisFrame = () => {
    if (libClearFrame) return true;
    libClearFrame = true;
    timers.frame(() => {
      libClearFrame = false;
      const later = libPaintLater;
      libPaintLater = null;
      if (later && panelGhost && !disposed) paintLibDrop(...later);
    });
    return false;
  };
  const paintLibDrop = (drag, { x, y, onBoard, into, p }) => {
    libPaintLater = null;
    if (!libLabel) libLabel = libBox("pxd-lib-outcome");
    const section = into ? (board()?.items?.get?.(into)?.title || "") : "";
    const text = dropOutcome({ zone: onBoard ? "board" : "out", section, count: drag.count, already: libAlready, lands: libLands, what: drag.what });
    if (text !== libLabelText) { libLabelText = text; libLabel.textContent = text; }
    libLabel.classList.toggle("pxd-lib-outcome--no", !onBoard);
    const fresh = drag.count > 1 ? libLands : 1;
    if (!onBoard || !fresh) {
      if (libOutline) libOutline.style.display = "none";
      libLabel.style.transform = `translate3d(${(x - rootRect.left + 14).toFixed(1)}px, ${(y - rootRect.top + 18).toFixed(1)}px, 0)`;
      return;
    }
    const first = panelGhostSize;
    const bounds = fresh > 1 ? layoutBounds(gridLayout(Array.from({ length: fresh }, () => ({ ...first })))) : first;
    let land = landing({ point: p, grab: drag.grab, first, bounds, snap: setting("snap-grid", false) === true });
    if (fresh > 1) land = belowHeader(land, headerLine(), { snap: setting("snap-grid", false) === true });
    if (onBareBoard(into)) {
      const input = clearInput(land, p);
      if (input.key !== libClear?.key && searchedThisFrame() && libOutline) { libPaintLater = [drag, { x, y, onBoard, into, p }]; return; }
      land = clearOfBoard(land, p, { reuse: true, input });
      if (fresh > 1) land = belowHeader(land, headerLine(), { snap: setting("snap-grid", false) === true });
    }
    if (!libOutline) libOutline = libBox("pxd-lib-landing");
    libOutline.style.display = "";
    const tl = worldToScreen(vp, { x: land.x, y: land.y });
    libOutline.style.width = `${(land.w * vp.zoom).toFixed(1)}px`;
    libOutline.style.height = `${(land.h * vp.zoom).toFixed(1)}px`;
    libOutline.style.transform = `translate3d(${tl.x.toFixed(1)}px, ${tl.y.toFixed(1)}px, 0)`;
    const ghostAt = panelGhost?.dropPoint?.();
    const lx = ghostAt ? ghostAt.x - rootRect.left : tl.x;
    const ly = ghostAt ? ghostAt.y + ghostAt.h - rootRect.top + 6 : tl.y + first.h * vp.zoom + 6;
    libLabel.style.transform = `translate3d(${lx.toFixed(1)}px, ${ly.toFixed(1)}px, 0)`;
  };
  const clearLibDrop = () => {
    for (const n of [libOutline, libLabel]) { try { n?.remove?.(); } catch { /* gone */ } }
    libOutline = null;
    libLabel = null;
    libLabelText = "";
    libAlready = 0;
    libLands = 0;
    libObstacles = null;
    libClear = null;
    libPaintLater = null;
  };
  const clearPanelGhost = (how = "cancel") => {
    clearLibDrop();
    if (offPanelLeave) { offPanelLeave(); offPanelLeave = null; }
    const g = panelGhost;
    panelGhost = null;
    panelGhostSize = null;
    panelPoint = "";
    if (g) { try { g[how === "land" ? "land" : "cancel"](); } catch { /* gone */ } }
    if (panelSection) setPanelSection(null);
  };
  listeners.push(onPanelDragEnd((reason) => clearPanelGhost(reason === "drop" ? "land" : "cancel")));
  listeners.push(() => clearPanelGhost("cancel"));
  // The section under the first card's centre for a panel drag at world point `p`: the outline, the outcome line and
  // a stack drop all read this one answer (the board's uid when no section is there).
  const panelSectionAt = (p, drag) => {
    const { w, h } = panelGhostSize || panelLandingSize(drag);
    const centre = { x: p.x - w * drag.grab.fx + w / 2, y: p.y - h * drag.grab.fy + h / 2 };
    const b = board();
    try { return b ? containerAt(b, centre, { rects: rects() }) : null; } catch { return null; }
  };
  const trackPanelDrag = (event) => {
    const drag = fromPanel(event);
    if (!drag || disposed) return;
    const x = Number(event.clientX) || 0;
    const y = Number(event.clientY) || 0;
    if (!panelGhost) {
      measure();
      panelGhostSize = panelLandingSize(drag);
      if (drag.count > 1) {
        const counted = stackCount({ strings: drag.strings, isHere: onBoardLookup.has });
        libAlready = counted.already;
        libLands = counted.lands;
      } else {
        libAlready = onBoardLookup.has(drag.string) ? 1 : 0;
        libLands = 1;
      }
      panelGhost = createDragGhost({
        doc,
        root,
        pane: panel?.el || null,
        from: drag.from,
        pointer: { x, y },
        content: { kind: "text", text: drag.title || "Card", icon: PANEL_GHOST_ICONS[drag.kind] || "document" },
        // R7 L1-d: landing size × zoom, but never wider than about 320 px on screen; the outline shows the true size.
        zoom: Math.min(vp.zoom, LIB_GHOST_MAX_PX / Math.max(1, panelGhostSize.w)),
        width: panelGhostSize.w,
        height: panelGhostSize.h,
        grab: drag.grab,
      });
      panelGhost.element?.()?.classList?.add?.("pxd-ghost--panel");
      if (drag.count > 1) {
        const node = panelGhost.element?.();
        node?.classList?.add?.("pxd-ghost--stack");
        node?.setAttribute?.("data-count", String(libLands));
      }
      if (!offPanelLeave) offPanelLeave = listen(root, "dragleave", onPanelLeave);
    } else {
      panelGhost.move(x, y);
    }
    const node = panelGhost.element?.();
    const onBoard = panelGhost.zone?.() === "board";
    node?.classList?.toggle?.("pxd-ghost--away", !onBoard);
    // dragover repeats while the pointer rests: the section is looked up only when the pointer moves.
    const key = `${Math.round(x)},${Math.round(y)},${onBoard ? 1 : 0}`;
    if (key === panelPoint) return;
    panelPoint = key;
    if (!onBoard) { setPanelSection(null); paintLibDrop(drag, { x, y, onBoard: false, into: null, p: null }); return; }
    const p = screenToWorld(vp, { x: x - rootRect.left, y: y - rootRect.top });
    const into = panelSectionAt(p, drag);
    setPanelSection(into || null);
    paintLibDrop(drag, { x, y, onBoard: true, into, p });
  };
  // Fix R3: a panel row over the Add panel itself (or anywhere its ghost is hidden) is not over the board: no drop.
  const panelDragAway = (event) => Boolean(fromPanel(event))
    && Boolean(event.target?.closest?.(".pxd-panel") || (panelGhost && panelGhost.zone?.() !== "board"));
  const onDragAccept = (event) => {
    trackPanelDrag(event);
    if (panelDragAway(event)) {
      if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
      return;
    }
    const editor = event.target?.closest?.(".pxd-item__editor");
    if (editor) {
      if (!dragHasImages(event.dataTransfer)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = dropEffectFor(event.dataTransfer.effectAllowed);
  };
  // R7 L1-d: a picked stack from the library lands as a tidy grid from the grab point, skipping cards already here,
  // in one write; the new cards end up selected and a toast counts both.
  const dropLibraryStack = (list, p, drag) => {
    const fresh = [];
    let skipped = 0;
    for (const row of list) {
      if (itemUidForString(row.string)) skipped += 1;
      else fresh.push(row);
    }
    if (!fresh.length) { toast(addedToast(0, skipped)); return; }
    const w = Number(setting("default-card-width", DEFAULT_SIZES.card.w)) || DEFAULT_SIZES.card.w;
    const h = Number(setting("default-card-height", DEFAULT_SIZES.card.h)) || DEFAULT_SIZES.card.h;
    let sized = null;
    try { sized = planDroppedCards(fresh, { card: { w, h }, page: PAGE_CARD, at: { x: 0, y: 0 }, blockString: readBlock }); } catch { sized = null; }
    if (!Array.isArray(sized) || !sized.length) return;
    const grid = gridLayout(sized, { defaultW: w, defaultH: h });
    let land = landing({ point: p, grab: drag.grab, first: grid[0], bounds: layoutBounds(grid), snap: setting("snap-grid", false) === true });
    // R7 L1-h/L1-i: one drop has one target, the one the drag showed. A section takes the whole stack and grows to fit
    // it; on the bare board every card stays on the board. R8 LA-d: there the grid lies clear of sections and cards.
    const at = panelSectionAt(p, drag);
    const b = board();
    const into = at && (at === b?.uid || b?.items?.get?.(at)?.type === "section") ? at : null;
    // R10 Y2: a stack lands below the board header, as its outline showed.
    if (grid.length > 1) land = belowHeader(land, headerLine(), { snap: setting("snap-grid", false) === true });
    if (onBareBoard(into)) {
      land = clearOfBoard(land, p);
      if (grid.length > 1) land = belowHeader(land, headerLine(), { snap: setting("snap-grid", false) === true });
    }
    const cards = grid.map((c) => ({ ...c, x: c.x + land.x, y: c.y + land.y, ...(into ? { into } : {}) }));
    Promise.resolve(session.addRefCards?.(cards)).then((uids) => {
      if (disposed) return;
      const made = Array.isArray(uids) ? uids : [];
      if (made.length) { ctl.select(made); easeIn(made); }
      toast(addedToast(made.length || fresh.length, skipped));
    }).catch(() => {});
  };
  listen(root, "dragenter", onDragAccept);
  listen(root, "dragover", onDragAccept);
  listen(root, "drop", (event) => {
    const editor = event.target?.closest?.(".pxd-item__editor");
    if (editor) {
      const files = filesFromDataTransfer(event.dataTransfer);
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      const ta = editorTextarea(event.target) || editorTextarea(editor);
      const cardUid = itemsR.editingUid?.();
      const role = inputBlockRole(ta || event.target, cardUid);
      void pasteEditorImages(ta, role.uid || cardUid, files);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    // E6: a row from the Add panel lands under its grab point; its ghost settles into the new card. Released where the
    // ghost is hidden (over the panel), it cancels: no card.
    const paneDrag = fromPanel(event);
    if (paneDrag) trackPanelDrag(event);
    if (panelDragAway(event)) { endPanelDrag("cancel"); return; }
    endPanelDrag("drop");
    if (event.target?.closest?.(".pxd-read, .pxd-video, .pxd-web-pane")) return;
    measure();
    const p = screenToWorld(vp, { x: event.clientX - rootRect.left, y: event.clientY - rootRect.top });
    const pdfFiles = pdfFilesFromDataTransfer(event.dataTransfer);
    if (pdfFiles.length) { void addPdfFiles(pdfFiles, p); return; }
    const files = filesFromDataTransfer(event.dataTransfer);
    if (files.length) { void pasteImages(files, p); return; }
    // R7 L2: a run of days dragged out of the calendar is placed from the drop spot by the Calendar tool's insert.
    const run = daysFromTransfer(event.dataTransfer);
    if (run) { endDaysDrag(); void insertCalendar({ ...run, days: run.days.slice() }, p); return; }
    // PXD-9: a row dragged out of this board's follow tray becomes a ref card that remembers its source. A row from
    // another board's tray (or from a source this board no longer follows) falls through to the plain ref card below.
    let followed = null;
    try { followed = JSON.parse(event.dataTransfer?.getData?.(FOLLOW_MIME) || "null"); } catch { followed = null; }
    // PXD-13: a section's row carries its owner; it is placed only while that section still follows the same source.
    const owned = typeof followed?.owner === "string" && followed.owner ? followed.owner : null;
    const followKey = owned
      ? session.followOwners?.()?.owners?.find((o) => o.uid === owned && !o.over && !o.dup)?.key || ""
      : session.followState?.()?.key || "";
    if (followed?.uid && followed.board === boardUid && followKey && followed.src === followKey) {
      void Promise.resolve(session.placeFollowed?.([followed], owned ? { at: p, owner: owned } : { at: p })).then((res) => {
        if (!disposed && res?.uids?.length) ctl.select(res.uids);
      }).catch(() => {});
      return;
    }
    const resolveUid = (u) => (host?.cardStringForUid ? host.cardStringForUid(u) : `((${u}))`);
    const knownBlock = typeof host?.blockString === "function" ? (u) => host.blockString(u) != null : null;
    const selection = sidebarDrag?.consume?.(event.dataTransfer) || selectionFromDocument(doc, { known: knownBlock });
    const list = parseDropPayload(event.dataTransfer, {
      resolveUid,
      graph: host?.graph || "",
      office: Boolean(anydocHost),
      selection,
      altKey: Boolean(event.altKey),
    });
    if (!list.length) return;
    if (list.every((row) => row.office)) {
      list.forEach((row, index) => runOffice(row.office, { x: p.x, y: p.y + index * 184 }));
      return;
    }
    if (list.length === 1 && list[0].parse) {
      const payload = { ...list[0].parse, withSource: gestureSource(readWithSource(storage), Boolean(event.altKey)) };
      void handleParseDrop({
        payload,
        store: createParseStore({ indexedDB: doc.defaultView?.indexedDB }),
        session,
        point: p,
        toast: (message) => toast(message),
        upload: (file) => host.uploadFile?.(file),
      }).then((res) => {
        if (disposed) return;
        if (Array.isArray(res?.uids) && res.uids.length) {
          ctl.select(res.uids);
          revealParsed(res.uids);
          focusBoardAfterInsert();
        }
      }).catch(() => {});
      return;
    }
    if (paneDrag && list.length > 1) { dropLibraryStack(list, p, paneDrag); return; }
    const dropped = highlightDropPlan(list, [...(board()?.items.values() || [])]);
    if (dropped.kind === "pulse") {
      if (dropped.uid) pulseItem(dropped.uid);
      return;
    }
    const w = Number(setting("default-card-width", DEFAULT_SIZES.card.w)) || DEFAULT_SIZES.card.w;
    const h = Number(setting("default-card-height", DEFAULT_SIZES.card.h)) || DEFAULT_SIZES.card.h;
    // A [[page]] drop stays a page card. A ((uid)) whose block is a date expands only after confirm.
    const planned = planDroppedCards(list, {
      blockOf: dateBlockForDrop,
      confirm: (message) => {
        const ask = win?.confirm;
        if (typeof ask !== "function") return false;
        try { return ask(message) === true; } catch { return false; }
      },
      card: { w, h },
      page: PAGE_CARD,
      at: p,
      blockString: readBlock,
      grab: paneDrag?.grab || null,
    });
    if (!planned) return;
    // R7 L1-d: with snap to grid on, a panel drop lands where its outline showed: the first card's corner on the grid.
    if (paneDrag && planned.length && setting("snap-grid", false) === true) {
      const land = landing({ point: p, grab: paneDrag.grab, first: planned[0], snap: true });
      const dx = land.x - planned[0].x;
      const dy = land.y - planned[0].y;
      for (const card of planned) { card.x += dx; card.y += dy; }
    }
    // R8 LA-d: one library card on the bare board follows the stack's rule: clear of sections and cards.
    if (paneDrag && planned.length === 1 && onBareBoard(panelSectionAt(p, paneDrag))) {
      const c = planned[0];
      const w0 = Number(c.w) || w;
      const h0 = Number(c.h) || h;
      const moved = clearOfBoard({ x: c.x, y: c.y, w: w0, h: h0 }, p);
      c.x = moved.x;
      c.y = moved.y;
    }
    if (droppedDrawingUids(planned.map((x) => x.string), (id) => host?.blockString?.(id)).length) toast(DRAWING_DROP_TOAST);
    const fromReader = Boolean(doc.activeElement?.closest?.(".pxd-read"));
    const made = session.addRefCards?.(planned);
    const fromSelection = list.length === 1 && list[0].fromSelection === true;
    const same = !fromSelection && planned.length === list.length && planned.every((row, i) => row.string === list[i].string);
    const offer = same ? dropNamespace(list.map((x) => x.string)) : null;
    Promise.resolve(made).then((uids) => {
      if (Array.isArray(uids) && uids.length) {
        ctl.select(uids);
        if (fromReader) focusBoardAfterInsert();
        if (fromSelection && !disposed) toast("Added linked card", true);
      }
      if (!offer || !Array.isArray(uids) || disposed) return;
      const mine = offer.indexes.map((i) => uids[i]).filter(Boolean);
      if (!mine.length) return;
      chrome.toast.show({
        message: `Group under ${offer.parent}`,
        action: { label: `Group under ${offer.parent}`, run: () => { void session.groupUnder?.(mine, offer.parent); } },
      });
    }).catch(() => {});
  });

  const openFocusedCardMenu = (hostEl) => {
    const uid = hostEl.dataset?.uid || hostEl.getAttribute?.("data-uid");
    const item = uid ? board()?.items.get(uid) : null;
    if (!item) return false;
    const kind = item.type === "section" ? "section" : item.type === "text" ? "text" : "card";
    const rect = hostEl.getBoundingClientRect();
    const box = root.getBoundingClientRect();
    const screen = { x: (rect.left || 0) - (box.left || 0), y: (rect.bottom || 0) - (box.top || 0) };
    const ok = openMenuAt(kind, uid, { x: rect.left || 0, y: rect.bottom || 0 }, screenToWorld(vp, screen));
    if (ok) menu.focusFirst?.();
    return ok;
  };
  // R10: Cmd+Z / Cmd+Shift+Z while Kanban or Table is open. True when it ran the board's undo or redo.
  const viewModeUndo = (event) => {
    const k = String(event.key || "").toLowerCase();
    if (!(event.metaKey || event.ctrlKey) || event.altKey || k !== "z") return false;
    if (isVisibleTextEntry(event.target) || isVisibleTextEntry(doc.activeElement)) return false;
    if (!ownsKeyboard()) return false;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
    const run = event.shiftKey ? actions.redo : actions.undo;
    void Promise.resolve(run()).catch(() => {}).finally(() => {
      if (disposed) return;
      if (kanbanMode) kanbanCtl.refresh({ reread: true });
      if (tableMode) tableCtl.refresh({ reread: true });
    });
    return true;
  };
  const ownsKeyboard = () => {
    if (isAtlasOpen?.() === true) return false;
    if (keysElsewhere?.() === true) return false;
    const active = doc.activeElement;
    // A Plexus floating surface (finder, board chooser, Parse PDF) has the keys while focus is inside it.
    if (inFloat(active)) return false;
    // A modal dialog outside this board (Convert all) has the keys.
    const modal = active?.closest?.('[aria-modal="true"]');
    if (modal && !root.contains(modal)) return false;
    const activeRoot = active?.closest?.(".pxd-root");
    if (activeRoot) return activeRoot === root;
    if (pointerBoard) return pointerBoard === root;
    return isFullscreen;
  };
  let outsideQuiet = null;
  let swallowEnterUp = false;
  let swallowTabUp = false;
  // ---------------------------------------------------------------- S1-b mind maps
  // mindSel: the node picked inside a selected map ({ card, node }). The card stays the board selection, so the board's
  // own commands (move, copy, delete the map) keep working; the map's keys act on the node.
  let mindSel = null;
  const setMindSel = (card, node) => {
    mindSel = card && node ? { card, node } : null;
    itemsR.selectMindNode?.(card || "", node || "");
  };
  const mindCardOf = (target) => {
    const cardEl = target?.closest?.(".pxd-item--mind");
    const uid = cardEl?.getAttribute?.("data-uid") || "";
    const item = uid ? board()?.items.get(uid) : null;
    return item?.mind ? item : null;
  };
  // After a node is added: select it and open its editor; keys typed meanwhile are kept for its textarea.
  const editNewMindNode = (card, pending) => {
    typeAhead.arm();
    Promise.resolve(pending).then(async (id) => {
      if (!id || disposed) { typeAhead.cancel(); return; }
      setMindSel(card, id);
      const ok = await itemsR.editMindNode?.(card, id);
      if (ok) typeAhead.flush(doc.activeElement);
      else typeAhead.cancel();
    }).catch(() => typeAhead.cancel());
  };
  const runMindAction = async (act, card, node) => {
    const item = board()?.items.get(card);
    const layout = item?.mindLayout;
    if (!layout) return;
    if (act.commit) await itemsR.exitMindEdit?.();
    switch (act.action) {
      case "child": editNewMindNode(card, session.addMindChild?.(node)); break;
      case "sibling": editNewMindNode(card, session.addMindSibling?.(node, { above: Boolean(act.above) })); break;
      case "parent": { const p = layout.nodes.get(node)?.parentUid; if (p) setMindSel(card, p); break; }
      case "edit": {
        typeAhead.arm();
        if (act.text) typeAhead.take(act.event);
        const ok = await itemsR.editMindNode?.(card, node);
        if (ok) typeAhead.flush(doc.activeElement);
        else typeAhead.cancel();
        break;
      }
      case "end": await itemsR.exitMindEdit?.(); setMindSel(card, node); try { root.focus({ preventScroll: true }); } catch { /* stub */ } break;
      case "deselect": setMindSel(card, ""); break;
      case "move": { const next = mindNeighbor(layout, node, act.key); if (next) setMindSel(card, next); break; }
      case "reorder": void session.reorderMindNode?.(node, act.step); break;
      case "delete": {
        const n = layout.nodes.get(node);
        if (!n) break;
        const below = n.kids.length + n.hidden;
        if (below > 0) {
          let ok = false;
          try { ok = typeof win?.confirm === "function" && win.confirm(`Delete this node and the ${below} ${below === 1 ? "node" : "nodes"} under it?`) === true; } catch { ok = false; }
          if (!ok) break;
        }
        const parent = layout.nodes.get(n.parentUid);
        const at = parent ? parent.kids.indexOf(node) : -1;
        const next = parent ? (parent.kids[at - 1] || parent.kids[at + 1] || parent.uid) : card;
        await session.deleteMindNode?.(node);
        setMindSel(card, next);
        break;
      }
      // R11 HEP-18: Option+Delete. The node goes, its children take its place; the first child (else a neighbour) is picked.
      case "delete-keep-children": {
        const n = layout.nodes.get(node);
        if (!n || !n.parentUid) break;
        const parent = layout.nodes.get(n.parentUid);
        const at = parent ? parent.kids.indexOf(node) : -1;
        const next = n.kids[0] || (parent ? (parent.kids[at - 1] || parent.kids[at + 1] || parent.uid) : card);
        const ok = await session.mindDeleteKeepChildren?.(node);
        if (ok) setMindSel(card, next);
        break;
      }
      default: break;
    }
  };
  // Window capture, after the board's ownership gates. While a node is edited only Enter, Tab and Escape are taken;
  // a selected map with no node picked takes Tab (a first child) and Enter or F2 (edit the root).
  const mindKeys = (event) => {
    const ed = itemsR.mindEditing?.();
    let card = "";
    let node = "";
    let implicit = false;
    if (ed) {
      const holder = itemsR.shellOf?.(ed.card)?.querySelector?.(`[data-mind-node="${ed.node}"]`);
      if (!holder || !holder.contains?.(event.target)) return false;
      card = ed.card;
      node = ed.node;
    } else {
      if (selection.items.length !== 1 || isTextEntryTarget(event.target)) return false;
      const item = board()?.items.get(selection.items[0]);
      if (!item?.mind) { if (mindSel) mindSel = null; return false; }
      card = item.uid;
      if (mindSel?.card === card && item.mindLayout?.nodes.has(mindSel.node)) node = mindSel.node;
      else { node = card; implicit = true; }
    }
    const act = mindKeyAction(event, { editing: Boolean(ed), root: node === card, autocomplete: Boolean(ed) && Boolean(itemsR.autocompleteOpen?.()) });
    if (!act) return false;
    if (implicit && !(act.action === "child" || (act.action === "edit" && !act.text))) return false;
    if (act.action === "edit" && act.text) act.event = event;
    else {
      event.preventDefault();
      event.stopPropagation();
    }
    if (event.key === "Tab") swallowTabUp = true;
    void runMindAction(act, card, node);
    return true;
  };
  // A press inside a map. The count bubble opens its node; a node is picked (and can be dragged onto another node to
  // become its child, or between two to reorder); the root is picked and the press goes on to move the map.
  let mindDrag = null;
  // The holder's rect and scale are read once, when the drag starts; a move maps through them with no layout read.
  const mindFrameOf = (uid) => {
    const holder = itemsR.shellOf?.(uid)?.querySelector?.(".pxd-mind");
    const box = holder?.getBoundingClientRect?.();
    const width = Number(holder?.offsetWidth) || 0;
    if (!box || !(box.width > 0) || !(width > 0)) return null;
    return { holder, left: box.left, top: box.top, scale: box.width / width };
  };
  const mindLocal = (item, frame, client) => ({
    x: (client.x - frame.left) / frame.scale + (item.mindDx || 0),
    y: (client.y - frame.top) / frame.scale + (item.mindDy || 0),
  });
  // Only the one node that carries the drop class is touched, and only when the target or the mode changes.
  const setMindDrop = (d, drop) => {
    const key = drop ? `${drop.mode}:${drop.target}` : "";
    if (key === d.dropKey) return;
    if (d.dropEl) d.dropEl.classList.remove(`pxd-mind__node--drop-${d.dropMode}`);
    d.dropKey = key;
    d.dropEl = null;
    d.dropMode = "";
    if (!drop) return;
    const sel = `[data-mind-node="${drop.target}"]`;
    const el = d.frame?.holder?.querySelector?.(sel) || itemsR.shellOf?.(d.card)?.querySelector?.(sel);
    if (!el) return;
    el.classList.add(`pxd-mind__node--drop-${drop.mode}`);
    d.dropEl = el;
    d.dropMode = drop.mode;
  };
  const stepMindDrag = (d) => {
    d.stopFrame = null;
    const live = board()?.items.get(d.card);
    if (!d.frame) d.frame = live?.mindLayout ? mindFrameOf(d.card) : null;
    const p = live?.mindLayout && d.frame ? mindLocal(live, d.frame, d.at) : null;
    d.drop = p ? mindDropAt(live.mindLayout, d.node, p) : null;
    setMindDrop(d, d.drop);
  };
  const endMindDrag = (commit) => {
    const d = mindDrag;
    mindDrag = null;
    if (!d) return;
    for (const [type, fn] of d.offs) doc.removeEventListener(type, fn, true);
    // A drop answers the last pointer position, even when its frame has not run yet.
    if (d.stopFrame) { d.stopFrame(); if (commit) stepMindDrag(d); }
    d.el?.classList.remove("pxd-mind__node--dragging");
    setMindDrop(d, null);
    if (commit && d.moved && d.drop) void session.moveMindNode?.(d.node, d.drop.parent, d.drop.order);
  };
  const mindPress = (event) => {
    const target = event.target;
    const ed = itemsR.mindEditing?.();
    if (ed) {
      const holder = target?.closest?.(".pxd-mind__node--editing");
      if (holder && holder.getAttribute("data-mind-node") === ed.node) return true;
      void itemsR.exitMindEdit?.();
    }
    if (event.button != null && event.button !== 0) return false;
    // Q3: an armed tool owns the press (Connect starts an arrow from the node, Hand pans, a placing tool places).
    if (ctl.getTool?.() !== "select") return false;
    const bubble = target?.closest?.("[data-mind-open]");
    const nodeEl = bubble ? null : target?.closest?.("[data-mind-node]");
    if (!bubble && !nodeEl) return false;
    const item = mindCardOf(bubble || nodeEl);
    if (!item) return false;
    if (bubble) {
      event.stopPropagation();
      event.preventDefault();
      void session.setNodeOpen?.(bubble.getAttribute("data-mind-open"), true, item.uid);
      return true;
    }
    const node = nodeEl.getAttribute("data-mind-node");
    if (!selection.items.includes(item.uid) || selection.items.length !== 1) ctl.select([item.uid]);
    setMindSel(item.uid, node);
    if (node === item.uid) return false;
    event.stopPropagation();
    event.preventDefault();
    try { root.focus({ preventScroll: true }); } catch { /* stub */ }
    const start = { x: Number(event.clientX) || 0, y: Number(event.clientY) || 0 };
    const d = { card: item.uid, node, el: nodeEl, start, at: start, moved: false, drop: null, offs: [], frame: null, stopFrame: null, dropEl: null, dropKey: "", dropMode: "" };
    const onMove = (ev) => {
      const at = { x: Number(ev.clientX) || 0, y: Number(ev.clientY) || 0 };
      if (!d.moved && Math.hypot(at.x - start.x, at.y - start.y) < 4) return;
      if (!d.moved) { d.moved = true; nodeEl.classList.add("pxd-mind__node--dragging"); }
      d.at = at;
      if (!d.stopFrame) d.stopFrame = timers.frame(() => { if (mindDrag === d) stepMindDrag(d); });
    };
    const onUp = () => endMindDrag(true);
    const onCancel = () => endMindDrag(false);
    d.offs = [["pointermove", onMove], ["pointerup", onUp], ["pointercancel", onCancel]];
    endMindDrag(false);
    mindDrag = d;
    for (const [type, fn] of d.offs) doc.addEventListener(type, fn, true);
    return true;
  };

  const onKeyDown = (event) => {
    if (isAtlasOpen?.() === true) return;
    // E5. A key inside an IME composition belongs to the input method: Enter confirms a candidate, Escape cancels it,
    // Backspace edits it. No board shortcut, no editor action (new line, child, delete card), no edit exit.
    if (isComposingKey(event)) return;
    // Q3: Escape during a mind node drag puts the node back: no move is written.
    if (event.key === "Escape" && mindDrag) {
      event.preventDefault();
      event.stopPropagation();
      endMindDrag(false);
      return;
    }
    // R11 W1-C: Escape cancels the Sort into piles picker or preview (nothing written); a pile title owns its keys.
    if (pilesPicker?.isOpen?.() || pilesCtl?.isOpen?.()) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closePiles();
        return;
      }
      if (event.target?.closest?.(".pxd-piles")) return;
    }
    // A Plexus floating surface outside this board (finder, board chooser, Parse PDF, Ask AI, Add to board), or a modal
    // one anywhere, owns every key while focus is in it, on a button or a row as much as in its field: nothing here
    // runs, so the board behind it does not change.
    // Fix R4: the links menu is a floating surface on the body; Escape with focus on its rows closes it here.
    if (event.key === "Escape" && linksMenu && (linksMenu.contains?.(event.target) || linksMenu.contains?.(doc.activeElement))) {
      event.preventDefault();
      event.stopPropagation();
      closeLinksMenu();
      noteOverlayClosed();
      return;
    }
    if (floatOwnsKeys(root, event.target, doc.activeElement)) return;
    // HEP-13: keys typed in the EPUB reader are the reader's; Escape there closes its bar, then the reader.
    // MFA-1: a margin note (Roam's editor, the kit's buttons), the label editor, pick mode's bar and the pane's own
    // fields take their keys first: Escape there ends the edit or the pick, and the pane's bubble listener does the rest.
    if (event.target?.closest?.(".pxd-epub")) {
      if (epubPane?.inMargin?.(event.target) || isTextEntryTarget(event.target)) return;
      // Pick mode's own window listener (registered after this one) cancels the pick wherever focus is in the pane.
      if (epubPane?.margin?.column?.()?.pick?.active) return;
      if (event.key === "Escape" && epubPane?.isOpen?.()) {
        event.preventDefault();
        event.stopPropagation();
        epubPane.escape?.();
      }
      return;
    }
    // Fix R3: an arrow label edited in place (E4) and the crumb's name field (N5) own their keys before any step of the
    // board's Escape ladder below (a focused child, a live reader, a popover): their own handlers commit or cancel.
    // Delete or Backspace in an empty label still deletes the arrow.
    if (event.target?.closest?.(".pxd-label--editing") || doc.activeElement?.closest?.(".pxd-label--editing")) {
      const editingLabel = whyLabelField(event.target, doc.activeElement);
      if (emptyLabelShouldDeleteEdge({
        key: event.key,
        meta: event.metaKey,
        ctrl: event.ctrlKey,
        alt: event.altKey,
        shift: event.shiftKey,
        edgeSelected: Boolean(selection.edge),
        inLabel: Boolean(editingLabel),
        empty: String(editingLabel?.textContent ?? "").trim() === "",
      })) {
        event.preventDefault();
        event.stopPropagation();
        whyPop?.close();
        whyPop = null;
        ctl.deleteSelection(false);
      }
      return;
    }
    if (event.target?.closest?.(".pxd-crumb__field")) return;
    if (event.key === "Enter") swallowEnterUp = false;
    if (event.key === "Tab") swallowTabUp = false;
    if (typeAhead.take(event)) return;
    // v3.50: a gesture still running (the sticky "Connect from this block" arrow or an active drag/Option-drag,
    // even when started from an edited card's header) owns Escape before focus step-back and ownership gates.
    const activeDrag = Boolean(ctl.gestureMoved?.() || outlineDropCtl?.isActive?.());
    if (event.key === "Escape" && ctl.isGesturing() && (activeDrag || !isTextEntryTarget(event.target))) {
      event.preventDefault();
      event.stopPropagation();
      ctl.escape();
      outlineDropCtl?.cancel?.();
      hitShield.drop();
      releaseCapture();
      return;
    }
    // True when this Escape is the reader's, and the side effect has already run. Native fullscreen
    // returns true without preventDefault so the browser can leave fullscreen and the card stays up.
    const consumePdfEscape = () => {
      if (event.key !== "Escape") return false;
      const liveNode = root.querySelector?.(".pxd-pdf-live");
      const fsEl = doc.fullscreenElement;
      const action = pdfEscapeAction({
        // Card edit, Quick Look, and a presentation keep Escape. Native fullscreen still wins.
        live: Boolean(liveNode) && !itemsR.isEditing() && !quicklook.isOpen() && !presenter.isActive(),
        fullscreen: Boolean(fsEl && (liveNode || fsEl.closest?.(".pxd-pdf-live, .rm-pdf-container") || fsEl.querySelector?.(".rm-pdf-container"))),
      });
      if (action === "end-interact") {
        event.preventDefault();
        event.stopPropagation();
        itemsR.endPdfInteract();
        return true;
      }
      if (action === "native") return true;
      return false;
    };
    // LIVE-M: Cmd+Z on a reader button (the strip marker Escape leaves focus on) is the board's undo: the reader has
    // none of its own. Live, four presses there changed nothing. A text field in the reader keeps Cmd+Z.
    const readerUndo = Boolean(event.target?.closest?.(".pxd-read")) && (event.metaKey || event.ctrlKey) && !event.altKey
      && String(event.key).toLowerCase() === "z" && !isTextEntryTarget(event.target);
    if ((event.target?.closest?.(".pxd-read") && !readerUndo) || event.target?.closest?.(".pxd-ask")) return;
    // The arrow label lives on document.body. It is outside the board, but it is not a Roam edit.
    // Delete and Backspace in the empty label delete the arrow. A Caret .cs-sel wrapper still counts.
    const inWhy = Boolean(event.target?.closest?.(".pxd-why") || doc.activeElement?.closest?.(".pxd-why"));
    if (inWhy) {
      const whyField = whyLabelField(event.target, doc.activeElement);
      if (emptyLabelShouldDeleteEdge({
        key: event.key,
        meta: event.metaKey,
        ctrl: event.ctrlKey,
        alt: event.altKey,
        shift: event.shiftKey,
        edgeSelected: Boolean(selection.edge),
        inLabel: Boolean(whyField),
        empty: String(whyField?.value ?? whyField?.textContent ?? "").trim() === "",
      })) {
        event.preventDefault();
        event.stopPropagation();
        whyPop?.close();
        whyPop = null;
        ctl.deleteSelection(false);
      }
      return;
    }
    // A keystroke outside the board is a Roam transaction. Drop live card renders first,
    // before any board lookup, and put them back shortly after typing stops.
    if (isVisibleTextEntry(event.target) && !root.contains?.(event.target)) {
      itemsR.quiet(true);
      if (outsideQuiet) outsideQuiet();
      outsideQuiet = timers.later(() => {
        outsideQuiet = null;
        if (!disposed) itemsR.quiet(false);
      }, 700);
      return;
    }
    if (outsideQuiet) { outsideQuiet(); outsideQuiet = null; itemsR.quiet(false); }
    if (event.target?.closest?.(".pxd-view-dialog")) {
      if (event.key === "Escape") closeViewDialog();
      return;
    }
    if (highlightDialog) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeHighlightDialog();
      }
      return;
    }
    // Nothing selected and the key is outside every board: do not read the model.
    // Escape still ends PDF interact, or stays with native fullscreen, when the reader is up.
    // A fullscreen board, or one under the pointer, still owns a key whose focus sits on the body.
    if (!isFullscreen && pointerBoard !== root && boardKeyIsOutside(event.target, selection.items.length > 0)) {
      const overlay = menu.isOpen() || shortcutSheet.isOpen() || chrome.popover.isOpen() || chrome.changelog?.isOpen() || blockEdit;
      if (!overlay && consumePdfEscape()) return;
      return;
    }
    // Outline mode is real Roam blocks. Canvas shortcuts stay off so a key there is not a board command.
    if (outlineMode && !event.target?.closest?.(".pxd-mode")) return;
    // R10: Kanban and Table keep Cmd+Z and Cmd+Shift+Z for the board's undo and redo (a text field keeps its own).
    if ((tableMode || kanbanMode) && viewModeUndo(event)) return;
    if (tableMode && !event.target?.closest?.(".pxd-toolbar__table")) return;
    if (kanbanMode && !event.target?.closest?.(".pxd-toolbar__kanban")) return;
    if (galleryMode) {
      if (quicklook.isOpen()) {
        const k = String(event.key || "");
        if (k === "Escape" || (!event.metaKey && !event.ctrlKey && !event.altKey && k.toLowerCase() === "q")) {
          event.preventDefault();
          event.stopPropagation();
          quicklook.close();
        }
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setGallery(false);
        return;
      }
      if (!event.target?.closest?.(".pxd-toolbar__gallery")) return;
    }
    // The Add to board picker sits outside every root. Escape closes it; other keys stay with its filter.
    const addBoard = doc.querySelector?.(".pxd-addboard");
    if (addBoard) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        addBoard.dispatchEvent(new CustomEvent("pxd-close"));
      }
      return;
    }
    // The open menu owns the keyboard; Quick Look and a presentation only let their own keys through.
    if (menu.isOpen()) return;
    if (shortcutSheet.isOpen()) {
      if (event.key === "Escape" || event.key === "?") {
        event.preventDefault();
        event.stopPropagation();
        shortcutSheet.close();
      }
      return;
    }
    if (quicklook.isOpen()) {
      const k = String(event.key || "");
      if (k === "Escape" || (!event.metaKey && !event.ctrlKey && !event.altKey && k.toLowerCase() === "q")) {
        event.preventDefault();
        event.stopPropagation();
        quicklook.close();
      } else if (
        ((event.metaKey || event.ctrlKey) && !event.altKey && k.toLowerCase() === "z")
        || (event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && k === "F10")
        || k === " " || k === "Spacebar" || k === "ArrowUp" || k === "ArrowDown"
        || k === "PageUp" || k === "PageDown" || k === "Home" || k === "End"
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (laterCtl.isOpen()) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        laterCtl.close();
        noteOverlayClosed();
      }
      return;
    }
    if (mindKeys(event)) return;
    const cardHost = doc.activeElement?.closest?.(".pxd-item, .pxd-section");
    const chord = { key: event.key, code: event.code, shift: event.shiftKey, alt: event.altKey, meta: event.metaKey, ctrl: event.ctrlKey };
    if (cardHost && root.contains(cardHost) && findShortcut(chord, "view")?.action === "cardMenu") {
      event.preventDefault();
      event.stopPropagation();
      openFocusedCardMenu(cardHost);
      return;
    }
    if (event.key === "Escape" && blockEdit && !doc.querySelector?.(".rm-autocomplete__results")) {
      event.preventDefault();
      event.stopPropagation();
      closeBlockEdit();
      return;
    }
    if (event.key === "Escape" && itemsR.closeCardPeek?.()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    // S4: Escape closes the open panel tool picker before the board's Escape ladder runs.
    if (event.key === "Escape" && panel.isPickerOpen?.()) {
      panel.closePicker?.({ restoreFocus: true });
      noteOverlayClosed();
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    // R8 LA-a: Escape with focus in the library follows the library's one rule (close what is open, then the search
    // field, then the panel). The board's ladder below (a focused child, the selection, up a level) waits for the board.
    if (event.key === "Escape" && !itemsR.isEditing() && panel.el?.contains?.(doc.activeElement)) return;
    // A focused child steps back one crumb level. Editing and an open peek close first.
    if (event.key === "Escape" && !itemsR.isEditing() && itemsR.stepFocus?.()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key === "Escape" && hoverUid) hideHover();
    // Escape closes the Background popover before the controller's chain (selection, up a level, fullscreen) runs.
    if (event.key === "Escape" && chrome.popover.isOpen()) { chrome.popover.close(); noteOverlayClosed(); event.preventDefault(); event.stopPropagation(); return; }
    if (event.key === "Escape" && chrome.toolbar.closeMoreOnEscape?.(event)) { noteOverlayClosed(); return; }
    if (event.key === "Escape" && chrome.changelog?.isOpen()) { chrome.changelog.close(); noteOverlayClosed(); event.preventDefault(); event.stopPropagation(); return; }
    if (event.key === "Escape" && lensPop.style.display !== "none") { closeLens(); noteOverlayClosed(); event.preventDefault(); event.stopPropagation(); return; }
    if (!event.metaKey && !event.ctrlKey && !event.altKey && String(event.key).toLowerCase() === "q" && hasOpenRoamOverlay(doc)) return;
    if (presenter.isActive() && !["Escape", "ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "PageDown", "PageUp", " ", "p", "P"].includes(event.key)) return;
    // A live reader takes Escape before the board chain (selection, up a level, board fullscreen).
    if (consumePdfEscape()) return;
    const findKey = (event.metaKey || event.ctrlKey) && !event.altKey && String(event.key).toLowerCase() === "f";
    const findInSearch = event.target?.closest?.(".pxd-search") || doc.activeElement?.closest?.(".pxd-search");
    if (findKey && findInSearch && root.contains?.(findInSearch)) {
      event.preventDefault();
      event.stopPropagation();
      openBoardFind();
      return;
    }
    const isUndoKey = (event.metaKey || event.ctrlKey) && !event.altKey && String(event.key).toLowerCase() === "z";
    // Q3: Cmd+Z in a board name field still holding its first name goes to the board's undo, not the empty field.
    if (isUndoKey && !event.shiftKey && itemsR.dropUntouchedRename?.(event.target)) {
      try { root.focus?.({ preventScroll: true }); } catch { /* stub */ }
    }
    const visibleInputFocused = isVisibleTextEntry(event.target) || isVisibleTextEntry(doc.activeElement);
    const inputFocused = isUndoKey
      ? visibleInputFocused
      : (isTextEntryTarget(event.target) || isTextEntryTarget(doc.activeElement));
    if (isUndoKey && !visibleInputFocused && isTextEntryTarget(doc.activeElement)) {
      const wasInBoard = Boolean(root.contains?.(doc.activeElement));
      try { doc.activeElement?.blur?.(); } catch { /* blur stale hidden/detached input */ }
      if (wasInBoard) { try { root.focus?.({ preventScroll: true }); } catch { /* stub */ } }
    }
    if (!inputFocused && ctl.getTool() === "pen" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
      && String(event.key).toLowerCase() === "e") {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) setPen({ eraser: !penState.eraser });
      return;
    }
    const labelField = whyLabelField(event.target, doc.activeElement);
    if (emptyLabelShouldDeleteEdge({
      key: event.key,
      meta: event.metaKey,
      ctrl: event.ctrlKey,
      alt: event.altKey,
      shift: event.shiftKey,
      edgeSelected: Boolean(selection.edge),
      inLabel: Boolean(labelField),
      // An in-place label is a contenteditable span: its text, never a value property.
      empty: String((labelField?.classList?.contains?.("pxd-label--editing") ? labelField.textContent : labelField?.value ?? labelField?.textContent) ?? "").trim() === "",
    })) {
      event.preventDefault();
      event.stopPropagation();
      whyPop?.close();
      whyPop = null;
      ctl.deleteSelection(false);
      return;
    }
    if ((event.key === "p" || event.key === "P") && !event.metaKey && !event.ctrlKey && !event.altKey && root.querySelector?.(".pxd-region-layer")) return;
    if (inputFocused) {
      const inside = root.contains?.(event.target) || root.contains?.(doc.activeElement);
      if (!inside && !itemsR.isEditing()) return;
      // Mod+Alt+\ toggles the panel even when panel.open("search") autofocused its search box,
      // but never inside a Roam block editor (card editor or Info panel mount). Check that any
      // matched .rm-block__input sits inside this board root — the board itself is hosted inside
      // Roam's diagram block .rm-block__input ancestor.
      const roamEditInside = (node) => {
        const hit = node?.closest?.(".rm-block-input, .rm-block__input, .pxd-panel__info-mount, .pxd-item__editor");
        return Boolean(hit && hit !== root && root.contains?.(hit));
      };
      const inRoamEdit = itemsR.isEditing() || roamEditInside(event.target) || roamEditInside(doc.activeElement);
      if (!inRoamEdit && setting("enable-shortcuts", true) !== false && ownsKeyboard() && isTogglePanelShortcut(event)) {
        event.preventDefault();
        event.stopPropagation();
        panel.toggle();
        return;
      }
      // Cmd+Z and Cmd+Shift+Z belong to a visible focused editor. Board undo runs only when no visible editor has focus.
      if (isUndoKey) return;
    } else if (!ownsKeyboard()) {
      return;
    }
    const tableKey = ownershipOf({ target: event.target, active: doc.activeElement, pointerTarget: tablePointer, boardRoot: root });
    if (keyGate(event, tableKey).yield) return;
    // Roam dropped focus to <body> mid-edit: put it back on the editor instead of running a board shortcut.
    if (!inputFocused && itemsR.isEditing() && event.key !== "Escape") { itemsR.recoverFocus(); return; }
    if (!inputFocused && setting("enable-shortcuts", true) !== false && isTogglePanelShortcut(event)) {
      event.preventDefault();
      event.stopPropagation();
      panel.toggle();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key === ".") {
      const typingElsewhere = inputFocused && !itemsR.isEditing() && !event.target?.closest?.("[data-pxd-row]");
      if (!typingElsewhere) {
        let cardUid = "";
        let blockUid = "";
        const rowEl = event.target?.closest?.("[data-pxd-row]");
        if (rowEl) {
          blockUid = rowEl.getAttribute("data-pxd-row") || "";
          cardUid = rowEl.closest?.(".pxd-item")?.getAttribute?.("data-uid") || "";
        }
        if (itemsR.isEditing()) {
          const editUid = itemsR.editingUid();
          const rootUid = itemsR.editingRootUid ? itemsR.editingRootUid() : editUid;
          const ta = String(event.target?.tagName || "").toLowerCase() === "textarea" ? event.target : doc.activeElement;
          const role = inputBlockRole(ta, rootUid);
          if (role.role === "child" && role.uid) {
            cardUid = editUid || cardUid;
            blockUid = role.uid;
          }
        }
        if (!blockUid) {
          const hot = itemsR.hotRow?.();
          // Hover is the newer intent, even when another card is selected.
          // Nothing hovered leaves the selection alone and focuses no child.
          if (hot) {
            cardUid = hot.card;
            blockUid = hot.uid;
          }
        }
        if (cardUid && blockUid) {
          event.preventDefault();
          event.stopPropagation();
          const focusUid = cardUid;
          const rowUid = blockUid;
          void (async () => {
            if (itemsR.isEditing()) await exitEdit();
            itemsR.focusInside?.(focusUid, rowUid);
          })();
          return;
        }
      }
    }
    if (inputFocused && itemsR.isEditing()) {
      if (event.target?.closest?.(".pxd-table-caption")) return;
      const ta = String(event.target?.tagName || "").toLowerCase() === "textarea" ? event.target : doc.activeElement;
      if (ta && String(ta.tagName || "").toLowerCase() === "textarea" && !ta.closest?.(".CodeMirror, .rm-code-block")) {
        const uid = itemsR.editingUid();
        // The card's own block: a block-ref card edits its target, and a page card or a zoomed-in child has none.
        const rootUid = itemsR.editingRootUid ? itemsR.editingRootUid() : uid;
        const role = inputBlockRole(ta, rootUid);
        const action = editorKeyAction({
          key: event.key,
          composing: isComposingKey(event),
          shift: event.shiftKey,
          meta: event.metaKey,
          ctrl: event.ctrlKey,
          alt: event.altKey,
          autocomplete: itemsR.autocompleteOpen(),
          isRoot: Boolean(rootUid) && role.role === "root",
          fresh: freshItems.has(uid),
          value: ta.value || "",
          selectionStart: Number.isFinite(ta.selectionStart) ? ta.selectionStart : 0,
          selectionEnd: Number.isFinite(ta.selectionEnd) ? ta.selectionEnd : (Number.isFinite(ta.selectionStart) ? ta.selectionStart : 0),
          enterMode: setting("enter-in-card", "newline"),
        });
        // Roam's own Enter handler never sees the key. The browser's default action
        // still types the newline, so Roam's onChange records it as it does Shift+Enter.
        // A scripted insert changed the textarea but Roam saved the old string.
        // Roam must miss the matching keyup too: an Enter keyup with no keydown leaves
        // its editor stale, and the next keystroke reset the text to the saved string.
        if (action.type === "newline") {
          event.stopPropagation();
          event.stopImmediatePropagation?.();
          swallowEnterUp = true;
          return;
        }
        // Tab on the card's own block would indent the card under the block above it, off the board.
        if (action.type === "block-root-tab") {
          event.preventDefault();
          event.stopPropagation();
          event.stopImmediatePropagation?.();
          swallowTabUp = true;
          return;
        }
        if (action.type === "make-child") {
          const cardUid = uid;
          const item = board()?.items.get(cardUid);
          // Only note and block cards have child outlines; stickies/text/image/highlight keep Roam's soft newline.
          const canAddChild = item?.type === "card" && (item.kind === "note" || item.kind === "block");
          if (canAddChild) {
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation?.();
            swallowEnterUp = true;
            if (makingChildFor === cardUid) return;
            makingChildFor = cardUid;
            // Clear fresh before awaiting so early Escape while addCardChild is in-flight cannot delete the card.
            const wasFresh = freshItems.delete(cardUid);
            // Text typed since the last save rides with the child write: the re-render would show the saved string.
            const parentUid = item.kind === "block" && item.target?.uid ? item.target.uid : cardUid;
            const draft = ta.value || "";
            let stored = null;
            try { stored = host?.blockStrings?.([parentUid], { fresh: true })?.get(parentUid); } catch { stored = null; }
            if (typeof stored !== "string") {
              try { stored = host?.blockString?.(parentUid); } catch { stored = null; }
            }
            if (typeof stored !== "string") stored = parentUid === cardUid ? String(item.string ?? "") : null;
            // v3.49: keys typed while the child is written and mounted are kept for the child's textarea. The parent's
            // textarea still has focus meanwhile, so it is held: nothing typed now lands in the parent.
            const armedHere = !typeAhead.isArmed();
            if (armedHere) typeAhead.arm({ hold: ta });
            const dropKeys = () => { if (armedHere) typeAhead.cancel(); };
            const onReady = (input) => { typeAhead.flush(input || doc.activeElement); };
            const made = draft !== stored ? session.addCardChild?.(cardUid, { string: draft, blockUid: parentUid }) : session.addCardChild?.(cardUid);
            void Promise.resolve(made).then(async (child) => {
              if (!child) {
                dropKeys();
                if (wasFresh && !disposed && itemsR.editingUid?.() === cardUid) freshItems.add(cardUid);
                return;
              }
              if (disposed || itemsR.editingUid?.() !== cardUid) { dropKeys(); return; }
              // Roam's editor is live: the new block shows up in it, and focusing it there skips the remount.
              let inPlace = false;
              try { inPlace = (await itemsR.focusChildInPlace?.(cardUid, child, { onReady })) === true; } catch { inPlace = false; }
              if (disposed) { dropKeys(); return; }
              if (inPlace) {
                typeAhead.flush(doc.activeElement);
                if (armedHere && typeAhead.isArmed()) typeAhead.cancel();
                return;
              }
              if (itemsR.editingUid?.() !== cardUid) { dropKeys(); return; }
              await exitEdit();
              if (disposed || itemsR.isEditing()) { dropKeys(); return; }
              const ok = await itemsR.enterEdit(cardUid, { row: child, onReady });
              if (ok) {
                typeAhead.flush(doc.activeElement);
                if (armedHere && typeAhead.isArmed()) typeAhead.cancel();
              } else dropKeys();
            }).catch(() => { dropKeys(); }).finally(() => {
              if (makingChildFor === cardUid) makingChildFor = null;
            });
            return;
          }
        }
        if (action.type === "delete-card") {
          event.preventDefault();
          event.stopPropagation();
          void exitEdit();
          return;
        }
      }
    }
    // Tab walks the outline only while focus is on the board itself: not for a resting pointer, and not on a toolbar control.
    const focused = doc.activeElement;
    const onCard = Boolean(focused?.closest?.(".pxd-item, .pxd-section"));
    const onChrome = Boolean(focused?.closest?.(".pxd-chrome"));
    const tabOwned = Boolean(focused) && !onCard && (focused === root || (Boolean(root.contains?.(focused)) && !onChrome));
    // Enter and Space belong to the focused control. They must not rename the selection.
    // Roam cancels Enter before a button's own activation, so Enter clicks that button here. Space still does.
    if (onChrome && root.contains(focused) && (event.key === "Enter" || event.key === " ")) {
      if (event.key === "Enter" && String(focused.tagName || "").toLowerCase() === "button" && !focused.disabled) {
        event.preventDefault();
        focused.click();
      }
      return;
    }
    // G2. Enter opens the pane. Plain arrows flip the selected PDF. Shift-arrows still nudge.
    // Space stays "hold to pan". A key inside the reader, or a flipper that is not live, falls through.
    if (!inputFocused && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey
      && !event.target?.closest?.(".pxd-read, .rm-pdf-container, .pxd-pdf-reader")) {
      const only = selection.items.length === 1 ? board()?.items.get(selection.items[0]) : null;
      if (only?.kind === "pdf" && event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        try { itemsR.openPdf?.(only.uid); } catch { /* host */ }
        return;
      }
      if (only?.kind === "pdf" && pdfFlip?.consumeKey?.(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
    }
    // POL-4. A trail stop, the region layer, and an open panel tool picker handle their own arrows and Escape.
    const pickerOwned = panel.isPickerOpen?.() && (
      event.target?.closest?.(".pxd-panel__picker-pop, .pxd-panel__picker-btn, .pxd-panel__mru-btn")
      || doc.activeElement?.closest?.(".pxd-panel__picker-pop, .pxd-panel__picker-btn, .pxd-panel__mru-btn")
    );
    const owned = event.target?.closest?.(".pxd-trail__stop, .pxd-region-layer") || pickerOwned;
    if (owned && root.contains(owned)) return;
    const handled = ctl.handle({ type: "keydown", key: event.key, code: event.code, shift: event.shiftKey, alt: event.altKey, meta: event.metaKey, ctrl: event.ctrlKey, repeat: event.repeat === true, inputFocused, tabOwned });
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
      if (isUndoKey) event.stopImmediatePropagation?.();
    }
  };
  const onKeyUp = (event) => {
    if (isAtlasOpen?.() === true) return;
    if (isComposingKey(event)) return;
    // No floating-surface guard here: everything below only releases what a board keydown started (a Space hold, a
    // nudge, a kept type-ahead key, a swallowed Enter or Tab). A key pressed on the board and released in a surface
    // must still end its hold, or the board stays in hand mode.
    if (typeAhead.takeUp(event)) return;
    if (swallowEnterUp && event.key === "Enter") {
      swallowEnterUp = false;
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      return;
    }
    if (swallowTabUp && event.key === "Tab") {
      swallowTabUp = false;
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      return;
    }
    ctl.handle({ type: "keyup", key: event.key, code: event.code });
  };
  // A typed edit anywhere else in Roam lands on Roam's undo stack: the grouped undo log no longer maps onto it.
  // A floating surface's own field (the finder's search) is not a Roam edit; Roam's block editor in a reader's margin
  // note is, though the reader is a floating surface: without this, one Cmd+Z after typing a note walked Roam's stack
  // one entry out of step (the text and the note went, the highlight stayed).
  listen(doc, "input", (event) => {
    const t = event.target;
    const noteEdit = String(t?.id || "").startsWith("block-input-") && Boolean(webReader?.inMargin?.(t) || epubPane?.inMargin?.(t) || readPane?.inMargin?.(t));
    if (noteEdit || (!root.contains?.(t) && !inFloat(t))) host?.invalidateUndo?.();
  }, true);
  // Capture phase: Roam's document-level shortcuts (Delete/Backspace on block selection, etc.) stop propagation
  // before a bubble listener on window. onKeyDown returns early for any text input outside the board.
  listen(win, "keydown", onKeyDown, true);
  listen(win, "keyup", onKeyUp, true);
  listen(win, "beforeinput", typeAhead.takeInput, true);
  listen(win, "textInput", typeAhead.takeText, true);
  // The new card's textarea took focus: replay the kept keys on the next frame, once Roam has bound it.
  listen(win, "focusin", (event) => {
    if (!typeAhead.isArmed() || !root.contains?.(event.target)) return;
    timers.frame(() => { if (!disposed && doc.activeElement === event.target) typeAhead.flush(event.target); });
  }, true);

  // ------------------------------------------------------------ clipboard
  const clip = createClipboardIO({
    doc,
    root,
    ownsKeyboard,
    isTextEntry: isTextEntryTarget,
    on: {
      emptyEdgeLabel: (event) => {
        if (isAtlasOpen?.() === true) return false;
        if (!selection.edge) return false;
        const node = event?.target?.classList?.contains?.("pxd-why__label") || event?.target?.closest?.(".pxd-label--editing")
          ? (event.target.classList?.contains?.("pxd-why__label") ? event.target : event.target.closest?.(".pxd-label--editing"))
          : (doc.activeElement?.classList?.contains?.("pxd-why__label")
            ? doc.activeElement
            : doc.activeElement?.closest?.(".pxd-label--editing"));
        if (!node) return false;
        return String((node.classList?.contains?.("pxd-label--editing") ? node.textContent : node.value ?? node.textContent) ?? "").trim() === "";
      },
      getPayload: ({ cut = false } = {}) => {
        const b = board();
        if (cut && (isBoardLocked(b) || (selection.items || []).some((u) => isItemLocked(b?.items?.get(u), b)))) {
          toast({ message: LOCKED_TOAST });
          return null;
        }
        if (selection.edge && !selection.items?.length) {
          const edge = b?.edges.get(selection.edge);
          if (!edge) return null;
          const text = edge.string || `((${selection.edge}))`;
          const payload = { text, mime: JSON.stringify({ kind: "edge", uid: selection.edge, string: text }) };
          lastPayload = payload;
          return payload;
        }
        if (!b || !selection.items.length) return null;
        const payload = copyPayload(b, selection.items, rects());
        if (!payload.text) return null;
        // A cut deletes the blocks, so the payload carries a snapshot of them for the paste to clone from.
        if (cut) {
          const snapshot = session.snapshotItems?.(selection.items);
          if (snapshot) {
            try { payload.mime = JSON.stringify({ ...JSON.parse(payload.mime), snapshot }); } catch { /* keep refs */ }
          }
        }
        lastPayload = payload;
        return payload;
      },
      cutDone: () => {
        const b = board();
        if (isBoardLocked(b) || (selection.items || []).some((u) => isItemLocked(b?.items?.get(u), b))) {
          toast({ message: LOCKED_TOAST });
          return;
        }
        if (selection.edge && !selection.items?.length) {
          ctl.deleteSelection(false);
          return;
        }
        cutting = true;
        try { ctl.deleteSelection(true); } finally { cutting = false; }
      },
      pastePlexus: (data, opts) => pastePlexus(data, opts),
      pasteText: (entries) => pasteEntries(entries),
      pasteImages: (files) => { void pasteImages(files); },
      pasteCardJson: (data) => { pasteCardAt(data, pastePoint()); },
      editorPaste,
    },
  });
  onFail.unshift(() => clip.dispose());

  // ------------------------------------------------------------ session events
  subs.push(session.on("change", ({ dirty: d, structural } = {}) => {
    if (disposed || suspended) return;
    paintEpoch += 1;
    // A card added or removed can change which PDFs exist. The next search reads the list once.
    if (structural) {
      pdfBlockList = null;
      try { partsIdx?.invalidate(); } catch { /* index gone */ }
    }
    // Query rows stay put across a zoom. A real graph change reads them again once the board is idle.
    if (stepOn() && (structural || !d || (typeof d.size === "number" ? d.size > 0 : d.length > 0))) {
      try { itemsR.noteQueryGraph(); } catch { /* query */ }
    }
    const b = board();
    const current = crumbList[crumbList.length - 1];
    if (current && b) {
      const title = b.title || UNTITLED_BOARD;
      const dirtyBoard = !d || (typeof d.has === "function" ? d.has(boardUid) : Array.isArray(d) && d.includes(boardUid));
      const nextTone = crumbToneOf(b);
      const toneChanged = dirtyBoard && nextTone !== lastCrumbTone;
      const titleChanged = current.title !== title;
      const unnamed = isUntitledBoard(b.title);
      let touchedItems = structural || !d;
      if (!touchedItems && unnamed && d) {
        for (const uid of d) {
          if (b.items.has(uid)) { touchedItems = true; break; }
        }
      }
      const nextPlaceholder = unnamed && touchedItems
        ? unnamedBoardPlaceholder({ board: b, hostPage: currentHostPage })
        : lastCrumbPlaceholder;
      const placeholderChanged = unnamed && nextPlaceholder !== lastCrumbPlaceholder;
      if (titleChanged || toneChanged || placeholderChanged) {
        current.title = title;
        if (toneChanged) current.color = nextTone;
        lastCrumbTone = nextTone;
        lastCrumbPlaceholder = unnamed ? nextPlaceholder : null;
        chrome.toolbar.setCrumbs(crumbList, { hostPage: currentHostPage, board: b });
        if (titleChanged) {
          // An Undo of a crumb rename, or an edit in Roam: the feature's trail, history and other boards follow.
          // Fix R4: an untitled board passes "" (the Atlas then names it by its first card, dimmed).
          try { onRenamedBoard?.(session.uid, b.title || ""); } catch { /* the trail keeps the old name */ }
        }
      }
    }
    if (structural || !d) dirty.structural = true;
    if (d && b) {
      for (const uid of d) {
        if (b.edges.has(uid)) dirty.edges.add(uid); else dirty.items.add(uid);
      }
    } else dirty.all = true;
    if (!d || d.has?.(boardUid)) applyBackground();
    if (notedSpeedFlags().searchHay !== false) {
      const ix = ensureHay();
      if (structural && nestsChanged(b, d)) { hayNestSig += 1; resetHayNests(); }
      ix.touch(b, d, Boolean(structural));
      armHay();
    }
    ctl.reconcile();
    dirty.selection = true;
    schedule();
    quiet?.sweepSoon(); // W7 Q1: an undo, a remote edit or a layout command can move a paused card into view
    if (outlineMode) syncOutline();
    if (tableMode) tableCtl.refresh();
    if (kanbanMode) kanbanCtl.refresh();
    if (galleryMode) galleryCtl.refresh();
    if (laterCtl.isOpen()) laterCtl.refresh();
    panel.refreshViews?.();
    syncChuteDock();
  }));
  if (notedSpeedFlags().searchHay !== false) armHay();
  markLinks = (session.links || []).filter((l) => l.toBlock);
  subs.push(session.on("links", () => {
    if (disposed) return;
    const had = markLinks.length;
    markLinks = (session.links || []).filter((l) => l.toBlock);
    if (suspended) return;
    dirty.links = true;
    schedule();
    if (markLinks.length || had) scheduleAnchors();
  }));
  subs.push(session.on("sync", (state) => { if (disposed || suspended) return; chrome.toolbar.setSync(state); }));
  subs.push(session.on("toast", (t) => { if (disposed || suspended) return; chrome.toast.show(t); }));
  // PXD-5: a ref is about to land under this row. A block card reads its rows from outside the board, so it watches it.
  subs.push(session.on("rowref", (rowUid) => { if (disposed || suspended) return; itemsR.followRefRows?.(rowUid); }));
  tableCtl = mountTable({
    doc,
    root,
    host,
    getBoard: board,
  });
  let kanbanBtOn = null;
  const syncKanbanTask = () => {
    const on = readSetting("better-tasks") === true;
    if (kanbanBtOn === on) return;
    const wasOpen = kanbanMode;
    kanbanCtl.dispose();
    const next = mountKanban({
      doc,
      root,
      host,
      bt,
      getBoard: board,
      toast: (message) => toast(message),
      ...(on ? { completeTask: (uid) => taskDone.complete(uid) } : {}),
    });
    kanbanCtl = next;
    kanbanBtOn = on;
    if (wasOpen) kanbanCtl.open();
  };
  syncKanbanTask();
  const goToBoardCard = (uid) => {
    const b = board();
    if (!b?.items?.has?.(uid)) return;
    let target = uid;
    let walk = uid;
    while (walk && walk !== b.uid) {
      const it = b.items.get(walk);
      if (!it) break;
      if (it.type === "section" && it.collapsed) target = it.uid;
      walk = it.parentUid;
    }
    ctl.select([target]);
    const shown = target !== uid ? displayRects(b, rects()).get(target) : null;
    if (shown) {
      itemsR.ensureShell?.(target);
      fitTo(shown, { maxZoom: 1 });
    } else {
      fitSelection([target]);
    }
  };
  const queryCardResultUids = (cardUid) => {
    const b = board();
    const item = cardUid ? b?.items?.get?.(cardUid) : null;
    if (!item) return [];
    const sourceUid = isQueryString(item.string) ? item.uid : (item.target?.kind === "block" ? item.target.uid : item.uid);
    const live = root.querySelector?.(`[data-uid="${item.uid}"] .pxd-item__query .pxd-rs__live`);
    return queryResultUids(live, sourceUid);
  };
  const openStudy = () => {
    if (disposed) return;
    closeStudy();
    const b = board();
    if (!b) return;
    studyCtl = openStudyModal({
      doc,
      win,
      root,
      board: b,
      getBoard: () => board(),
      boardTitle: b.title || "",
      host,
      onGoToCard: (uid) => {
        if (galleryMode) setGallery(false);
        if (tableMode) setTable(false);
        if (kanbanMode) setKanban(false);
        goToBoardCard(uid);
      },
      onClose: () => { studyCtl = null; },
      toast: (message) => toast(message),
    });
  };
  const bindBoardCommands = () => {
    offBoardCommands();
    offBoardCommands = registerBoardCommands(root, [
      ["Study this board", () => openStudy()],
      // DC: the selected section gets a chute in the middle of the view.
      ["Make a drop chute for the selected section", () => {
        const one = selection.items.length === 1 ? board()?.items.get(selection.items[0]) : null;
        if (one?.type !== "section") { toast("Select one section first"); return; }
        makeChute(one.uid, viewCenterWorld());
      }],
    ]);
  };
  bindBoardCommands();
  onFail.push(() => { offBoardCommands(); offBoardCommands = () => {}; });
  galleryCtl = mountGallery({
    doc,
    win,
    root,
    host,
    getBoard: board,
    coverSource: libraryCoverSource,
    plexusCover: plexusLib.cover,
    queryUidsFor: queryCardResultUids,
    onQuickLook: (card) => {
      const item = card?.cardUid ? board()?.items?.get?.(card.cardUid) : null;
      if (item && item.type !== "section") quicklook.open(item);
      else if (card?.sourceUid && typeof host?.openInSidebar === "function") host.openInSidebar(card.sourceUid);
    },
    onGoToCard: (card) => {
      setGallery(false);
      if (card?.cardUid) goToBoardCard(card.cardUid);
      else if (card?.sourceUid && typeof host?.openInSidebar === "function") host.openInSidebar(card.sourceUid);
    },
    onClose: () => setGallery(false),
  });
  laterCtl = mountLater({
    doc,
    win,
    root,
    host,
    getBoard: board,
    rectOf: (uid) => rects().get(uid),
    sizeOf: (url) => {
      const rec = url ? imgIndex?.records?.get?.(url) : null;
      return rec && rec.w > 0 && rec.h > 0 ? { w: rec.w, h: rec.h } : null;
    },
    onClose: () => laterCtl.close(),
    onOpenCard: (uid) => {
      const item = board()?.items?.get?.(uid);
      if (item && item.type !== "section") quicklook.open(item);
    },
    onGoToCard: (uid) => goToBoardCard(uid),
    isQuickLookOpen: () => quicklook.isOpen(),
  });
  if (inSidebar) setOutline(readSidebarMode() === "outline");

  // ------------------------------------------------------------ observers
  const RO = globalThis.ResizeObserver;
  if (typeof RO === "function") {
    try {
      const ro = trackObserver(new RO(() => {
        if (disposed || suspended) return;
        measure(); markViewport(); chrome.ctx.reposition(); chrome.toolbar.scheduleDock?.();
        quiet?.sweepSoon(); // W7 Q1: a bigger box (fullscreen, a sidebar closing) can show a card whose animations are paused
      }));
      ro.observe(root);
      if (chrome.toolbar?.el) ro.observe(chrome.toolbar.el);
      observers.push(ro);
      // The board area shrinks and grows with the reader (beside or stacked). The minimap and the context bar's
      // overflow follow it, including after the pane closes.
      // The viewport edge slides for ~180 ms when the pane opens or closes; measure once it has settled
      // instead of forcing a layout on every frame of the slide while the reader loads.
      let areaWait = null;
      const area = trackObserver(new RO(() => {
        if (disposed || suspended) return;
        areaWait?.();
        areaWait = timers.later(() => {
          areaWait = null;
          if (disposed || suspended) return;
          syncCramped();
          chrome.ctx.reposition();
          chrome.toolbar.scheduleDock?.();
        }, 240);
      }));
      area.observe(viewport);
      observers.push(area);
    } catch { /* stub */ }
  }
  const MO = globalThis.MutationObserver;
  if (typeof MO === "function") {
    try {
      let settle = null;
      // E5: our own body class (fullscreen) and other extensions toggle html/body classes often; each applyTheme reads
      // computed style (a forced recalc of the page: getPropertyValue 337 ms in the PhD open tail). Only a change
      // outside the pxd- classes can change the theme.
      const classKey = () => [doc.documentElement, doc.body].map((n) => String(n?.className?.baseVal ?? n?.className ?? "").split(/\s+/).filter((c) => c && !c.startsWith("pxd-")).sort().join(" ")).join("|");
      let lastClassKey = classKey();
      const mo = trackObserver(new MO(() => {
        if (disposed || suspended) return;
        if (notedSpeedFlags().gestureQuiet !== false) {
          const key = classKey();
          if (key === lastClassKey) return;
          lastClassKey = key;
        }
        applyTheme();
        settle?.(); // a host background may still be transitioning when its marker class flips: measure once more after it
        settle = timers.later(() => { settle = null; if (!disposed && !suspended) applyTheme(); }, 300);
      }));
      for (const node of [doc.documentElement, doc.body]) if (node) mo.observe(node, { attributes: true, attributeFilter: ["class"] });
      observers.push(mo);
    } catch { /* stub */ }
  }
  try {
    const mq = win?.matchMedia?.("(prefers-color-scheme: dark)");
    if (mq?.addEventListener) listen(mq, "change", () => { if (!disposed) applyTheme(); });
  } catch { /* no matchMedia */ }
  try {
    if (motionMq?.addEventListener) listen(motionMq, "change", () => { if (!disposed) applyMotion(); });
  } catch { /* no matchMedia */ }
  try { themeFollow?.start?.(); } catch { /* theme */ }
  // R6 F1b S2: a board on the surface (or flipped onto it) is full screen over a route that is not its own: the
  // feature closes it when Roam routes; the route check would take it out of full screen on its own history entries.
  routeOff = watchRouteExit({ boardUid: routeUid, onExit: () => { if (isFullscreen && holdFullscreen?.() !== true) requestFullscreen(false); }, win });

  // ------------------------------------------------------------ render frame
  let firstPainted = false;
  // R4: the camera last written to the world transform, i.e. the one the next painted frame shows.
  let paintedVp = null;
  // WS2: the edge uids the last edge render saw on the board, so a local render can name the edges added since.
  const LOCAL_EDGE_MAX = 32;
  let renderedEdgeUids = null;
  let renderedEdgeBoard = null;
  const edgeRenderStats = { renders: 0, local: 0, lastPart: 0 };
  const noteRenderedEdges = (b) => {
    renderedEdgeBoard = b?.uid || null;
    renderedEdgeUids = new Set(b?.edges?.keys?.() || []);
  };
  const localEdgeRender = (b) => {
    if (!renderedEdgeUids || renderedEdgeBoard !== b.uid || b.edges.size <= EDGE_SLICE) return null;
    const named = dirty.items.size + dirty.edges.size;
    if (named > LOCAL_EDGE_MAX) return null;
    const part = new Set();
    for (const uid of b.edges.keys()) if (!renderedEdgeUids.has(uid)) part.add(uid);
    if (part.size > LOCAL_EDGE_MAX) return null;
    for (const uid of dirty.edges) if (b.edges.has(uid)) part.add(uid);
    if (dirty.items.size) {
      for (const uid of edgesTouching(b, dirty.items)) part.add(uid);
      // A container a card joined or left may change its frame: edges drawn to it move with it.
      const ups = new Set();
      for (const uid of dirty.items) {
        let p = b.items.get(uid)?.parentUid;
        while (p && p !== b.uid && !ups.has(p)) { ups.add(p); p = b.items.get(p)?.parentUid; }
      }
      if (ups.size) for (const e of b.edges.values()) if (ups.has(e.from) || ups.has(e.to)) part.add(e.uid);
    }
    return part;
  };
  const renderFrame = () => {
    if (disposed || suspended) return;
    const b = board();
    if (!b) return;
    // The mount task no longer measures. The first shell frame reads the board size before it appends cards,
    // so the open split still sees the view. A later read, after those cards, is a different frame.
    if (!size.width) measure();
    if (!coverPaintAt) {
      coverPaintAt = Date.now();
      armCoverWarm();
      scheduleTitleLexiconWarm({
        win,
        hasPdf: () => [...b.items.values()].some((it) => it?.kind === "pdf"),
        ocr: sharedDeviceOcr,
        cached: hasCachedLexicon,
        isDisposed: () => disposed,
        onWarm: () => repaintPdfTitlesSoon(),
        setTimer: (fn, ms) => timers.later(fn, ms),
      });
    }
    let itemsChanged = false;
    if (dirty.all || dirty.structural || dirty.items.size || dirty.resync) {
      // Live preview rects (edit growth, drag fit) ride along: a sync for a dirty card must not snap grown section shells back.
      itemsR.sync({
        board: b,
        rects: paintRects(),
        dirty: dirty.all || dirty.resync ? null : dirty.items,
        structural: dirty.structural || dirty.resync,
        view: size.width ? visibleWorldRect(vp, size, CULL_MARGIN) : null,
        attachView: size.width ? visibleWorldRect(vp, size, ATTACH_MARGIN) : null,
      });
      // drawnRect reads the renderer's own board: after it syncs another board, paintRects() is computed again.
      if (paintSyncedBoard !== b) { paintSyncedBoard = b; paintEpoch += 1; }
      if (laneMarks || lanePreviewLayout) applyLaneMarks();
      // WS6: a structural edit that left every PDF and highlight card as it was (a note card or a section added or
      // removed) refreshes only the cards it touched. The full pass re-read all 123 counts (165-230 ms after each edit).
      // A structural change on the same board object was made in place: its signature cannot be compared.
      const pdfSig = pdfHighlightSig(b);
      const pdfSame = pdfSig === lastPdfSig && b !== lastPdfBoard;
      lastPdfSig = pdfSig;
      lastPdfBoard = b;
      ensurePdfHighlightButtons(dirty.all || (dirty.structural && !pdfSame) ? null : dirty.items);
      syncEmptyHint(emptyHint, b);
      if (inboxCtl && (dirty.all || dirty.structural)) inboxCtl.sync();
      itemsChanged = true;
      syncTrailPaint(b);
      if ((dirty.all || dirty.structural) && panel.currentTab?.() === "trails") panel.refreshTrails?.();
      if (!firstPainted) {
        firstPainted = true;
        // Snapshot shells the live board did not keep (deleted since) go with the snapshot root.
        snapShells?.clear();
        // The cover and the first shells are presented in this frame. An overview-fast open (map or
        // overview, shells still queued) takes the snapshot off on the next frame. Detail zoom, and
        // overviewFast off, take it off in the frame that finishes the in-view shells.
        if (typeof onFirstPaint === "function") {
          const fire = () => {
            if (!disposed) {
              try { onFirstPaint({ slicesPending: Boolean(edgeSlicing || queuedOverview()) }); } catch { /* the owner's hook */ }
            }
          };
          const done = () => {
            if (disposed) return;
            if (queuedOverview()) timers.frame(fire);
            else fire();
          };
          if (typeof itemsR.whenViewBuilt === "function") itemsR.whenViewBuilt(done);
          else done();
        }
      }
    }
    const edgesDue = dirty.all || dirty.structural || dirty.links || dirty.edges.size;
    // A collapse dirties only the section. Edges into its members still have to move
    // onto the short frame, even when no edge block itself changed.
    const itemsMoveEdges = dirty.items.size && !dirty.all && !dirty.structural;
    let edgeRest = null;
    // E3-1: a zoom settle's edge slices (the whole board re-placed for the new zoom, EDGE_SLICE a frame) wait while a
    // burst holds the reveal. They kept building and placing ~180 edges in every wheel frame of the next zoom (QA4 B
    // zoom-in runs 1-2 started while the fit's slices were still going). The settle re-dirties them for its own zoom.
    let edgesHeld = false;
    if (edgesDue && !dirty.all && !dirty.structural && !dirty.links && dirty.edges.size > EDGE_SLICE && deferReveal()) {
      edgesHeld = true;
      edgeRest = dirty.edges;
    }
    if ((edgesDue && !edgesHeld) || itemsMoveEdges) {
      const shown = paintRects();
      if (edgesDue && !edgesHeld) {
        // An edge-only change used to call update(), which moves the path and skips
        // paintEdge, so dash and color never reached the DOM until a full render.
        const links = paintedLinks();
        let part = dirty.all || dirty.structural || (dirty.links && !dirty.edges.size) ? null : dirty.edges;
        // WS2: one card or edge added, removed or reparented on a big board re-placed every edge (stress board,
        // 2,116 edges: a 200 ms frame per add). The edges it can move are the dirty ones, the ones touching the dirty
        // items (and their members), the ones on their containers, and any edge added since the last render.
        // A removed edge needs no name: render() drops every element whose edge left the board.
        // WS6: a links change rides along (adding one card also fires "links"): skipLinks stays false below, so the
        // links layer is placed whole while only the local user edges are re-placed (243 ms build/add-card frame).
        const local = part === null && dirty.structural && !dirty.all && localEdgeRender(b);
        if (local) part = local;
        // A dirty set bigger than one slice still splits (a zoom settle). The first render has no dirty
        // set. Only an overview-fast open places one slice of it. Detail zoom places every edge here.
        const sliceSource = part || (queuedOverview() && b.edges.size > EDGE_SLICE ? b.edges.keys() : null);
        if (sliceSource && (part ? part.size : b.edges.size) > EDGE_SLICE) {
          const slice = new Set();
          edgeRest = new Set();
          for (const uid of sliceSource) (slice.size < EDGE_SLICE ? slice : edgeRest).add(uid);
          part = slice;
        }
        edgesR.render({ board: b, rects: shown, links, coveredEdges: session.coveredEdges || new Set(), selection, zoom: vp.zoom, dirty: part, view: size.width ? visibleWorldRect(vp, size, ATTACH_MARGIN) : null, skipLinks: edgeSlicing && !dirty.links, drawn: endpointReady, parkCap: stepOn() ? 400 : null });
        edgeRenderStats.renders += 1;
        if (local) { edgeRenderStats.local += 1; edgeRenderStats.lastPart = local.size; }
        else edgeRenderStats.lastPart = part ? part.size : b.edges.size;
        noteRenderedEdges(b);
        paintLegend();
        if (suggestMode !== "off") refreshSuggest();
      }
      if (itemsMoveEdges) {
        const links = paintedLinks();
        edgesR.update({ board: b, edgeUids: edgesTouching(b, dirty.items), rects: shown, zoom: vp.zoom, linkKeys: new Set(links.map((l) => l.key)), links });
        if (suggestMode !== "off") refreshSuggest();
      }
      if (lanePreviewLayout) updateLaneEdges(b);
    }
    // PXD-29: a button, fit, or reset zoom is not a gesture, so deferReveal stays false and this frame used to
    // attach and repaint the grid on the click (stress board: ~136 ms to paint). The camera transform is the frame.
    // A zoom that crosses a tier still flips here, so search lands on the detail cover in that frame. Attach, the
    // grid, the zoom label, the minimap and the panel wait for the settle, which the next press cancels.
    let zoomStep = false;
    let flippedToOverview = false;
    if (dirty.viewport) {
      const cameraMoved = !paintedVp || paintedVp.x !== vp.x || paintedVp.y !== vp.y || paintedVp.zoom !== vp.zoom;
      zoomStep = stepOn() && !gesturing && !wheelLayer && paintedVp != null && paintedVp.zoom !== vp.zoom;
      const stepOut = zoomStep && vp.zoom < paintedVp.zoom;
      const nextTier = lodTier(vp.zoom, tier, { threshold: mapThreshold() });
      const willFlipToOverview = nextTier !== tier && !deferReveal() && nextTier === "overview";
      world.style.transform = `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})`;
      paintedVp = { x: vp.x, y: vp.y, zoom: vp.zoom };
      inkLayer?.redraw();
      if (ghostOn) ghostAtPointer();
      // Big boards keep far shells and edges out of the DOM: put back what this camera brings near.
      if (!zoomStep && size.width && !deferReveal()) {
        // This frame already sliced the edge render. reveal() would build another batch of the same edges.
        if (edgeRest) itemsR.reveal?.(visibleWorldRect(vp, size, ATTACH_MARGIN));
        else revealNear(cameraMoved);
      } else if (!zoomStep && size.width) showUnderlay();
      // WS2: a button zoom-out on a big board brings unattached cards into view before the settle attaches them.
      // The underlay paints their fills; it is drawn again only when the camera leaves what it covers.
      // When this frame flips directly to the overview canvas tier, skip the throwaway burst raster and let
      // paintOverviewCanvas draw boxes + edges + parked links in one pass below.
      else if (stepOut && !willFlipToOverview && size.width && itemsR.isVirtual?.()) showUnderlay();
      // Roam Caret re-places its caret when a field on the board is focused and the camera moves.
      const focused = doc.activeElement;
      if (focused?.tagName === "TEXTAREA" && root.contains(focused)) {
        try { win?.dispatchEvent?.(new win.CustomEvent("plexus-diagram:camera")); } catch { /* no caret */ }
      }
      if (!zoomStep) {
        itemsR.setZoom(vp.zoom);
        if (!gesturing) paintInvZoom(); // the resume path (applyLod) paints it once the gesture ends
      }
      // On a big board a mid-burst flip restyled every attached shell (PhD main board: 117-175 ms frames, twice in a
      // zoom from overview to detail); the shells scale with the world until the settle flips the tier.
      if (nextTier !== tier && !deferReveal()) {
        const prevTier = tier;
        tier = nextTier;
        flippedToOverview = prevTier !== "overview" && tier === "overview";
        paintTier();
        if (edgesR.syncLinks?.()) ovDirty = true;
        pdfFlip?.setLod?.(tier);
        if (prevTier === "overview" || tier === "overview") chrome.toolbar.scheduleDock?.();
        if (prevTier !== "detail" && tier === "detail" && size.width) itemsR.promoteQueue?.(visibleWorldRect(vp, size, 0));
        if (prevTier === "overview" && size.width) itemsR.promoteQueue?.(visibleWorldRect(vp, size, 0), { nearest: true });
      }
      if (!zoomStep) {
        // A moving grid is a repaint of the page every frame (PhD page: paint + layerize ~20 ms); with the world as
        // its own layer and nothing else written, a frame is a compositor move. The grid holds still during a drag
        // or a wheel burst on a big board and catches up when it settles.
        if (!gesturing && !deferReveal()) paintGrid();
        // The zoom label is text: a new value every zoom frame was a layout and a page hit test. Big-board bursts
        // show the value at the settle.
        if (!deferReveal()) chrome.toolbar.setZoom(vp.zoom);
      }
      if (tooltip.isVisible()) tooltip.hide();
      // offsetHeight in place() forces layout. During a gesture or a wheel burst the toolbar height
      // does not change, and that read was the long task on a 300-card board; the settle places it.
      // The frame that just built shells must not read it either: that read lands on the next frame.
      // S5B: style controls live inside the right panel, so no left-edge placement work is needed here.
    }
    if (dirty.viewport && !gesturing && liftedUids.size + (liftHoverUid ? 1 : 0) + selection.items.length > 0) liftBurst = true;
    const selectedEdgeDirty = Boolean(selection.edge && edgesDue && (dirty.all || dirty.structural || dirty.edges.has(selection.edge)));
    if (dirty.selection || itemsChanged) {
      itemsR.setSelection(selection.items, { solo: selection.items.length === 1 && !selection.edge && !selection.link });
      if (gesturing) markGestureShells();
      syncPdfFlip();
      edgesR.setSelection({ edge: selection.edge, link: selection.link });
      if (selectedEdgeDirty) { syncChildEnds(); syncRegionMarks(); }
      if (suggestMode !== "off" && selection.items.join("|") !== suggestSelKey) refreshSuggest();
      if (!gesturing && !itemsR.isEditing() && !enteringEdit) showCtx(); else chrome.ctx.hide();
      scheduleLift();
      syncProps();
      if (lensTag && dirty.structural) rebuildLens();
      if (focusOn || lensTag || filterCard) applyFocus();
    } else if (selectedEdgeDirty) {
      syncChildEnds();
      syncRegionMarks();
      if (!gesturing && !itemsR.isEditing() && !enteringEdit && chrome.ctx.isOpen()) showCtx();
    } else if (dirty.viewport) {
      if (chrome.ctx.isOpen()) chrome.ctx.reposition();
      else if (selectionOwnsBar() && !gesturing && !wheelLayer && !itemsR.isEditing() && !enteringEdit && !panelDrag()) showCtx();
    }
    if (dirty.viewport && !gesturing && liftedUids.size + (liftHoverUid ? 1 : 0) + selection.items.length > 0) scheduleLiftIdle();
    // The filtering card left the board (deleted, moved out): its filter ends with it.
    if (filterCard && itemsChanged && board() && !board().items.has(filterCard)) filterCtl?.stop();
    else if (filterCard && (itemsChanged || (dirty.viewport && !gesturing))) filterCtl?.poke();
    // During a wheel pan or zoom the minimap and landmark dots repaint at most every MINIMAP_WHEEL_MS (they rebuilt
    // their marks every frame, and every DOM write inside Roam's block re-runs its :has() checks); the settle paints them.
    const wheelMinimap = (wheelLayer && !itemsChanged && !dirty.minimap) || (Boolean(dragRide) && !itemsChanged);
    if ((itemsChanged || dirty.minimap || (dirty.viewport && !gesturing && !zoomStep)) && !(wheelMinimap && perfNow() - minimapAt < MINIMAP_WHEEL_MS)) {
      minimapAt = perfNow();
      const shown = paintRects();
      chrome.minimap.update({ board: b, rects: shown, vp, size });
      // The landmark dots are DOM inside the board: rebuilt mid-burst they cost a style recalc and layout per
      // rebuild. The minimap canvas follows the camera; the dots follow at the settle.
      if (!(deferReveal() && !itemsChanged) && !dragRide) paintLandmarkDots(b, shown);
    }
    // HEP-6: the Contents row in view follows the camera once it settles (the panel checks its tab first).
    if (dirty.viewport && !gesturing && panel.isOpen?.() !== false) panel.refreshContentsActive?.();
    if (itemsChanged && !gesturing) {
      scheduleContent();
      updateBackToContent();
      // The outline is only rebuilt for an open panel on its outline tab; opening it renders it then.
      if (panel.isOpen?.() !== false) panel.refreshOutline();
      if (dirty.all || dirty.structural) scheduleBadges(50);
    }
    if (edgesDue || itemsChanged || itemsMoveEdges) {
      if (refreshBlockCards()) scheduleAnchors();
      else {
        edgesR.setMeasures(new Map());
        markLinkedRows(b, new Map());
      }
    }
    // R7 L2-f + Q1: a card added, removed or dropped re-marks an open panel (the calendar's ring, the cells' On board).
    // A structural change marks even mid-gesture, so the marks are right when the gesture ends.
    // R8 LA-f1: refreshMarks is told whether the frame changed the board; a camera-only frame does no library work.
    if (searchMatches.length || root.hasAttribute("data-pxd-searching") || ((dirty.all || dirty.structural || (itemsChanged && !gesturing)) && panel.isOpen?.() === true)) panel.refreshMarks({ structural: Boolean(dirty.all || dirty.structural || itemsChanged) });
    if (itemsChanged || edgesDue || itemsMoveEdges) paintLenses();
    // The open's sliced edge render and a settle's badge pass leave the model as it was: no redraw for those.
    if (overviewCanvasOn()) {
      if (dirty.selection) ovDirty = true;
      if (!wheelLayer && (!zoomStep || flippedToOverview)) paintOverviewCanvas({ band: false });
    }
    dirty.minimap = false;
    dirty.viewport = false;
    dirty.items = new Set();
    dirty.edges = edgeRest || new Set();
    dirty.structural = false;
    dirty.all = false;
    dirty.resync = false;
    dirty.selection = false;
    dirty.links = false;
    edgeSlicing = Boolean(edgeRest) && !edgesHeld;
    if (edgeRest && !edgesHeld) schedule();
  };
  let edgeSlicing = false;

  // ------------------------------------------------------------ outline drop (Unit D)
  // Lazy piece: inflated only when an Option-drag actually leaves the board.
  let outlineDropCtl = null;
  const isPointOutsideBoard = (pt) => {
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return false;
    const r = root?.getBoundingClientRect?.();
    const inRect = Boolean(r && r.width > 0 && r.height > 0 && pt.x >= r.left && pt.x <= r.right && pt.y >= r.top && pt.y <= r.bottom);
    if (!inRect) return true;
    if (typeof doc?.elementFromPoint !== "function") return false;
    let el = null;
    try { el = doc.elementFromPoint(pt.x, pt.y); } catch { el = null; }
    if (!el) return false;
    if (el === root || root.contains?.(el) || el.classList?.contains?.("pxd-hit-shield")) return false;
    return true;
  };
  const outlineDrop = () => {
    if (!outlineDropCtl && !disposed) {
      outlineDropCtl = createOutlineDropCtl({
        doc,
        win,
        root,
        boardUid: session.uid,
        host,
        ownsBlock: (id) => Boolean(id && (id === session.uid || session.hasBlock?.(id))),
        onRefused: (message) => toast(message || "Drop on a Roam outline"),
        onDrop: (uids, target, opts) => {
          const mark = host?.undoSeq?.() ?? 0;
          Promise.resolve(session.dropToOutline?.(uids, target, opts)).then((res) => {
            if (disposed || !res?.count) return;
            const noun = opts?.alias ? (res.count === 1 ? "alias" : "aliases") : (res.count === 1 ? "reference" : "references");
            const top = host?.undoMark?.() ?? 0;
            const canUndo = top > mark && typeof host?.undoTopIs === "function";
            toast(`Dropped ${res.count} ${noun}`, canUndo ? { action: "Undo", onAction: () => { if (host.undoTopIs(top)) void session.undo?.(); } } : undefined);
          }).catch(() => {});
        },
      });
    }
    return outlineDropCtl;
  };

  // ------------------------------------------------------------ drop chutes (DC)
  // Built on first use, on a board that has a chute: a board without one does no chute work.
  let chuteCtl = null;
  const chutes = () => {
    if (!chuteCtl && !disposed) {
      chuteCtl = createChuteCtl({
        doc,
        win,
        root,
        overlaySvg,
        board,
        rects,
        shellOf: (u) => itemsR.shellOf?.(u) || null,
        getViewport: () => ({ x: vp.x, y: vp.y, zoom: vp.zoom }),
        setViewport: (next) => animateViewport(next),
        showTarget: (uid) => { itemsR.ensureShell?.(uid); const r = rects().get(uid); if (r) fitTo(r, { maxZoom: 1 }); timers.later(() => { if (!disposed) pulseItem(uid); }, 0); },
        onSend: (uid, uids) => sendToChute(uid, uids),
        later: (fn, ms) => timers.later(fn, ms),
      });
    }
    return chuteCtl;
  };
  const hasChutes = () => Boolean(board()?.chutes?.length);
  // The tool dock's chute strip: built when the board has a chute, removed when it has none. No chute, no work.
  function syncChuteDock() {
    if (disposed) return;
    const list = board()?.chutes;
    if (list?.length) chutes().syncDock(list);
    else if (chuteCtl) chuteCtl.syncDock([]);
  }
  syncChuteDock();
  // Hover at rest: the pill's dashed line to its section. Element enter/leave only; a board without chutes returns at once.
  const chuteShellAt = (t) => t?.closest?.(".pxd-item--chute") || null;
  listen(root, "pointerover", (event) => {
    if (event.buttons || !(chuteCtl || hasChutes())) return;
    const shell = chuteShellAt(event.target);
    const uid = shell?.getAttribute?.("data-uid");
    if (uid && board()?.items.get(uid)?.chute?.ok) chutes().hover(uid);
  });
  listen(root, "pointerout", (event) => {
    if (!chuteCtl) return;
    const shell = chuteShellAt(event.target);
    if (shell && !shell.contains?.(event.relatedTarget)) chuteCtl.hover(null);
  });
  // A new pill at `point`, selected. One write, one undo step.
  const makeChute = (targetUid, point) => {
    if (isBoardLocked(board())) { toast(LOCKED_TOAST); return; }
    Promise.resolve(session.createChute?.({ target: targetUid, point })).then((uid) => { if (uid && !disposed) ctl.select([uid]); }).catch(() => {});
  };
  // A drop on a chute: the cards go into its section at free spots (or into its nested board) in one undo step.
  const sendToChute = (chuteUid, uids) => {
    const b = board();
    if (!b || disposed) return null;
    const plan = chuteSendPlan(b, rects(), uids, chuteUid, { locked: (item) => isItemLocked(item, b) });
    if (!plan.ok) { toast(chuteToast(plan)); return null; }
    const n = plan.send.length;
    if (plan.kind === "board") {
      return Promise.resolve(session.moveIntoBoard?.(plan.send, plan.target)).then((res) => {
        if (!res || disposed) return;
        chutes().noteSent(chuteUid, n);
        pulseItem(plan.target);
        chrome.toast.show({ message: chuteToast(plan, n), action: { label: "Undo", run: () => res.undo() } });
      }).catch(() => {});
    }
    return Promise.resolve(session.commitMove?.(plan.send, 0, 0, { into: plan.target, at: plan.at })).then(() => {
      if (disposed) return;
      chutes().noteSent(chuteUid, n);
      toast(chuteToast(plan, n), true);
    }).catch(() => {});
  };

  // A click on a pill (not a drag): go to its section, with a short Back. A broken one offers removal.
  const chuteClick = (uid, remove) => {
    const item = board()?.items.get(uid);
    if (!item?.chute || disposed) return;
    const drop = () => { if (!isBoardLocked(board())) actions.deleteItems([uid]); else toast(LOCKED_TOAST); };
    if (remove) { drop(); return; }
    if (item.chute.ok) { chutes().jump(uid); return; }
    chrome.toast.show({ message: chuteToast({ ok: false, reason: "broken" }), action: { label: "Remove", run: drop } });
  };

  // ------------------------------------------------------------ deep link
  const pulseItem = (uid) => {
    const shell = itemsR.shellOf(uid);
    if (!shell) return;
    const ms = motionProfile(currentMotion()).pulseMs;
    shell.classList.remove("pxd-item--pulse");
    if (ms <= 0) return;
    void shell.offsetWidth;
    shell.classList.add("pxd-item--pulse");
    timers.later(() => { if (!disposed) shell.classList.remove("pxd-item--pulse"); }, ms);
  };
  // The card shrinks into the board card. The write is not delayed. Reduced and off skip the flight.
  const FLY_MS = 200;
  const readShift = (el) => {
    const m = /translate\(\s*(-?[\d.]+)px,\s*(-?[\d.]+)px\s*\)/.exec(el?.style?.transform || "");
    return m ? { x: Number(m[1]), y: Number(m[2]) } : { x: 0, y: 0 };
  };
  const startFlyInto = (uids, boardUid) => {
    const ghosts = [];
    const hidden = [];
    const cancel = () => {
      for (const ghost of ghosts) ghost.remove();
      for (const el of hidden) el.classList.remove("pxd-item--into");
    };
    if (motionProfile(currentMotion()).zoomMs < 150) return { cancel };
    const target = itemsR.shellOf?.(boardUid);
    if (!target) return { cancel };
    const dest = readShift(target);
    const dw = parseFloat(target.style.width) || 0;
    const dh = parseFloat(target.style.height) || 0;
    for (const uid of uids || []) {
      if (!uid || uid === boardUid) continue;
      const shell = itemsR.shellOf?.(uid);
      if (!shell) continue;
      const from = readShift(shell);
      const w = parseFloat(shell.style.width) || 0;
      const h = parseFloat(shell.style.height) || 0;
      shell.classList.add("pxd-item--into");
      hidden.push(shell);
      const ghost = doc.createElement("div");
      ghost.className = "pxd-fly";
      ghost.style.width = `${w}px`;
      ghost.style.height = `${h}px`;
      ghost.style.transformOrigin = "center center";
      ghost.style.opacity = "1";
      ghost.style.transform = `translate(${from.x}px, ${from.y}px)`;
      world.append(ghost);
      ghosts.push(ghost);
      const tx = dest.x + dw / 2 - w / 2;
      const ty = dest.y + dh / 2 - h / 2;
      timers.frame(() => {
        if (disposed || ghost.isConnected === false) return;
        ghost.style.transition = `transform ${FLY_MS}ms ease-out, opacity ${FLY_MS}ms ease-out`;
        ghost.style.transform = `translate(${tx}px, ${ty}px) scale(0.2)`;
        ghost.style.opacity = "0";
      });
      timers.later(() => { if (!disposed) ghost.remove(); }, FLY_MS + 40);
    }
    return { cancel };
  };
  const haloCache = new Map();
  const haloPending = new Map();
  const haloButtons = new Set();
  let haloPop = null;
  let haloWait = null;
  let haloGen = 0;
  const sectionTitle = (originUid) => {
    const b = board();
    let uid = originUid;
    let guard = 0;
    while (uid && b && uid !== b.uid && guard < 40) {
      const item = b.items.get(uid);
      if (!item) break;
      if (item.type === "section") return item.title || "";
      uid = item.parentUid;
      guard += 1;
    }
    return "";
  };
  const boardCount = (target) => {
    let n = 1;
    if (!target) return n;
    try {
      const list = win?.PlexusDiagram?.boardsWith?.(target);
      if (Array.isArray(list) && list.length) {
        const here = board()?.uid;
        n = list.some((row) => row && row.uid === here) ? list.length : list.length + 1;
      }
    } catch { n = 1; }
    return n;
  };
  const cardLabel = (uid) => {
    const title = String(board()?.items.get(uid)?.title || "").trim();
    if (!title || title.length > 40) return "card";
    return title;
  };
  const loadHalo = (subject) => {
    const uid = subject?.uid;
    if (!uid) return Promise.resolve(null);
    const hit = haloCache.get(uid);
    if (hit && Date.now() - hit.at < 60000) return Promise.resolve(hit.model);
    const pending = haloPending.get(uid);
    if (pending) return pending;
    const job = (async () => {
      try {
      let pulled = null;
      try { pulled = host?.pullEntity?.(HALO_PULL_LIGHT, uid) || null; } catch { pulled = null; }
      const read = readHaloPull(pulled);
      const refs = haloRefs(typeof host?.q === "function" ? host.q.bind(host) : null, uid);
      const b = board();
      const cardUids = [];
      if (b) for (const item of b.items.values()) {
        if (item?.type === "card" && item.uid) cardUids.push(item.uid);
      }
      const stamps = new Map();
      if (cardUids.length && typeof host?.q === "function") {
        let found = [];
        try {
          found = host.q("[:find ?u ?t :in $ [?u ...] :where [?e :block/uid ?u] [?e :create/time ?t]]", cardUids) || [];
        } catch { found = []; }
        for (const row of found) {
          if (Array.isArray(row) && row.length >= 2) stamps.set(row[0], row[1]);
        }
      }
      const rows = cardUids.map((id) => ({
        uid: id,
        created: id === uid && read.created != null ? read.created : stamps.get(id),
      }));
      if (!rows.some((row) => row.uid === uid)) rows.push({ uid, created: read.created });
      const origin = subject.from ? subject.from : uid;
      const target = subject.target?.uid || uid;
      const model = {
        created: read.created,
        edited: read.edited,
        userName: read.userName,
        board: b?.title || "",
        section: sectionTitle(origin),
        with: company(rows, uid).map((id) => ({ uid: id, label: cardLabel(id) })),
        refTimes: refs.times,
        refTotal: refs.total,
        boards: boardCount(target),
      };
      haloCache.set(uid, { at: Date.now(), model });
      return model;
      } catch { return null; }
    })();
    haloPending.set(uid, job);
    job.finally(() => { if (haloPending.get(uid) === job) haloPending.delete(uid); });
    return job;
  };
  const haloSubjectNow = () => {
    const b = board();
    if (!b || disposed) return null;
    if (selection.edge) {
      const edge = b.edges.get(selection.edge);
      if (edge) return edge;
    }
    const it = singleItem();
    if (it && it.type !== "section") return it;
    return null;
  };
  const showHalo = async (subject, anchor) => {
    const gen = haloGen;
    const model = await loadHalo(subject);
    if (disposed || !model || gen !== haloGen) return;
    try { haloPop?.close(); } catch { /* already closed */ }
    haloPop = openHaloPopover({
      doc,
      anchor,
      model,
      pageExists: (label) => {
        try { return Boolean(host?.pageUid?.(label)); } catch { return false; }
      },
      renderString: (el, string) => host?.renderString?.(el, string),
      unmount: (el) => { try { host?.unmount?.(el); } catch { /* already gone */ } },
      onPulse: (id) => { if (!disposed) pulseItem(id); },
      dustAge: subject && !subject.from && !subject.to
        ? (itemsR.shellOf(subject.uid)?.getAttribute?.("data-dust-age") || "")
        : "",
    });
  };
  openHalo = (subject, anchor) => {
    const sub = subject?.uid ? subject : haloSubjectNow();
    if (!sub?.uid || sub.type === "section") return;
    const btn = root.querySelector?.(".pxd-toolbar__info");
    const box = anchor || btn?.getBoundingClientRect?.() || { left: 24, top: 24, right: 56, bottom: 48 };
    void showHalo(sub, box);
  };
  contextLineFor = async (subject) => {
    if (!subject?.uid || subject.type === "section") return "";
    const model = await loadHalo(subject);
    return model ? headerText(model) : "";
  };
  closeHalo = () => {
    haloGen += 1;
    haloWait?.();
    haloWait = null;
    try { haloPop?.close(); } catch { /* already closed */ }
    haloPop = null;
  };
  bindInfoHover = () => {
    const btn = root.querySelector?.(".pxd-toolbar__info");
    if (!btn || haloButtons.has(btn)) return;
    haloButtons.add(btn);
    const armHalo = () => {
      haloWait?.();
      haloWait = timers.later(() => {
        haloWait = null;
        if (!disposed) openHalo();
      }, 400);
    };
    listen(btn, "pointerenter", armHalo);
    listen(btn, "mouseenter", armHalo);
    listen(btn, "pointerleave", () => { haloWait?.(); haloWait = null; });
    listen(btn, "mouseleave", () => { haloWait?.(); haloWait = null; });
    listen(btn, "pointerdown", () => { haloWait?.(); haloWait = null; });
  };
  bindInfoHover();
  listen(doc, "pointerdown", (event) => {
    if (event.target?.closest?.(".pxd-halo")) return;
    haloGen += 1;
    haloWait?.();
    haloWait = null;
    if (!haloPop?.el) return;
    try { haloPop.close(); } catch { /* already closed */ }
    haloPop = null;
  }, true);
  const fracParts = (frac) => {
    if (Array.isArray(frac)) return { rx: Number(frac[0]), ry: Number(frac[1]), rw: Number(frac[2]), rh: Number(frac[3]) };
    const src = frac || {};
    return { rx: Number(src.rx), ry: Number(src.ry), rw: Number(src.rw), rh: Number(src.rh) };
  };
  const pulseFraction = (img, frac) => {
    const ms = motionProfile(currentMotion()).pulseMs;
    if (!(ms > 0) || !img) return;
    const imgBox = paintedRectOfElement(img, { zoom: vp?.zoom || 1 }) || img.getBoundingClientRect?.();
    const rootBox = root.getBoundingClientRect?.() || { left: 0, top: 0 };
    if (!imgBox || !(imgBox.width > 0) || !(imgBox.height > 0)) return;
    const f = fracParts(frac);
    if (![f.rx, f.ry, f.rw, f.rh].every((n) => Number.isFinite(n))) return;
    const node = doc.createElement("div");
    node.className = "pxd-item--pulse";
    node.style.position = "absolute";
    node.style.pointerEvents = "none";
    node.style.left = `${(imgBox.left - rootBox.left) + f.rx * imgBox.width}px`;
    node.style.top = `${(imgBox.top - rootBox.top) + f.ry * imgBox.height}px`;
    node.style.width = `${f.rw * imgBox.width}px`;
    node.style.height = `${f.rh * imgBox.height}px`;
    root.append(node);
    timers.later(() => { if (!disposed) node.remove(); }, ms);
  };
  const consumeDeepLink = (hash = win?.location?.hash || "") => {
    if (disposed) return false;
    const target = pxdTarget(hash);
    if (!target?.cardUid) return false;
    const b = board();
    const edge = b?.edges?.get(target.cardUid);
    if (!b || (!b.items.has(target.cardUid) && !edge)) return false;
    let pageUid = "";
    try { pageUid = host?.blockPageUid?.(boardUid) || ""; } catch { pageUid = ""; }
    if (target.pageUid && pageUid && target.pageUid !== pageUid) return false;
    // RF-3: a connection block's uid lands on the connection: select it, frame both cards, pulse them.
    if (edge && !b.items.has(target.cardUid)) {
      ctl.selectEdge(edge.uid);
      const ends = focusEnds(b, edge);
      fitSelection(ends.length ? ends : [edge.from, edge.to]);
      for (const uid of (ends.length ? ends : [edge.from, edge.to])) {
        if (itemsR.shellOf(uid)) pulseItem(uid);
        else timers.frame(() => { if (!disposed) pulseItem(uid); });
      }
      const revealEnd = (card, block) => {
        if (!card || !block) return;
        itemsR.revealRow(card, block);
      };
      revealEnd(b.items.has(edge.from) ? edge.from : null, edge.fromBlock);
      revealEnd(b.items.has(edge.to) ? edge.to : null, edge.toBlock);
      for (const end of [edge.from, edge.to]) {
        if (b.items.has(end)) continue;
        const inner = b.edges.get(end);
        if (!inner) continue;
        const card = b.items.has(inner.from) ? inner.from : (b.items.has(inner.to) ? inner.to : null);
        const block = b.items.has(inner.from) ? inner.fromBlock : inner.toBlock;
        revealEnd(card, block);
      }
      return true;
    }
    ctl.select([target.cardUid]);
    fitSelection([target.cardUid]);
    if (itemsR.shellOf(target.cardUid)) pulseItem(target.cardUid);
    else timers.frame(() => { if (!disposed) pulseItem(target.cardUid); });
    return true;
  };
  listen(win, "hashchange", (event) => {
    const fromEvent = hashFromUrl(event?.newURL);
    consumeDeepLink(fromEvent || undefined);
  });

  // ------------------------------------------------------------ boot
  applyFullscreen(fullscreen);
  if (autofocus) { try { root.focus({ preventScroll: true }); } catch { /* stub */ } }
  if (!vp) {
    refitWhenMeasured = true;
    const b = board();
    const r = b ? rects() : new Map();
    vp = fitViewport(boundsOf([...r.values()]), { width: 800, height: 560 }, { padding: 64, maxZoom: 1 });
  }
  applyBackground();
  applyMotion();
  applyLod();
  // E5: an open is a camera change too: the post-open background jobs wait until it has been still for a while.
  try { sharedBgBudget().noteCamera(); } catch { /* budget */ }
  itemsR.setShowBadges(flag("show-card-badges", true));
  seedSnapshotBadges();
  seedStoredBadges();
  try { host.onBoardVerified?.(boardUid, () => { if (!disposed) seedStoredBadges(); }); } catch { /* listener */ }
  let offDerived = null;
  try { offDerived = host.onDerivedRefreshed?.(boardUid, () => { if (!disposed) seedStoredBadges(); }) || null; } catch { offDerived = null; }
  dirty.viewport = true;
  markAll();
  consumeDeepLink();
  timers.later(() => { if (!disposed && !suspended) { scheduleContent(); updateBackToContent(); } }, 0);

  // ------------------------------------------------------------ API
  const localDay = (date = new Date()) => {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  };
  const blobToDataUrl = async (blob) => {
    if (!blob) return "";
    const Reader = globalThis.FileReader;
    if (typeof Reader === "function") {
      return new Promise((resolve) => {
        const reader = new Reader();
        reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
        reader.onerror = () => resolve("");
        try { reader.readAsDataURL(blob); } catch { resolve(""); }
      });
    }
    if (typeof blob.arrayBuffer === "function" && typeof globalThis.btoa === "function") {
      try {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let bin = "";
        for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
        return `data:${blob.type || "application/octet-stream"};base64,${globalThis.btoa(bin)}`;
      } catch { return ""; }
    }
    return "";
  };
  const dataUrlFor = async (src) => {
    if (typeof src !== "string" || !src) return "";
    if (src.startsWith("data:")) return src;
    const enc = isEncryptedUploadUrl(src);
    if (typeof host?.getFile === "function") {
      try {
        const file = await host.getFile(src);
        const data = await blobToDataUrl(file);
        if (data.startsWith("data:")) return data;
      } catch { /* try next for non-enc */ }
    }
    // Encrypted (.enc) files decrypt only through host.getFile — never fetch or proxy them, never persist readable bytes.
    if (enc) return "";
    const winFetch = doc.defaultView?.fetch?.bind?.(doc.defaultView) || globalThis.fetch?.bind?.(globalThis);
    if (typeof winFetch === "function") {
      try {
        const res = await winFetch(src, { mode: "cors" });
        if (res?.ok) {
          const data = await blobToDataUrl(await res.blob());
          if (data.startsWith("data:")) return data;
        }
      } catch { /* CORS blocked */ }
    }
    if (readSetting("image-proxy-read") === true) {
      const proxyUrl = host?.corsProxyUrl?.() || "";
      if (proxyUrl && isProxyableUrl(src) && typeof winFetch === "function") {
        try {
          const got = await fetchViaProxy(src, { proxyUrl, fetch: winFetch });
          if (got?.ok && got.blob) {
            const data = await blobToDataUrl(got.blob);
            if (data.startsWith("data:")) return data;
          }
        } catch { /* fail soft */ }
      }
    }
    return "";
  };
  // R7 X1-a. What the export draws under the board: the canvas as it shows now (computed, so a board's own tone or
  // colour, the default tone, Flat grey and Follow Roam all come out as painted), or "transparent" by setting.
  const computedOf = (node, prop) => {
    try { return String(win?.getComputedStyle?.(node)?.getPropertyValue?.(prop) || "").trim(); } catch { return ""; }
  };
  // A grid token as a colour: the custom property when it is a plain colour, else a probe that lets the browser resolve
  // it (a color-mix or a var chain). Export only; nothing on a hot path.
  const tokenColor = (expr, name) => {
    const own = name ? computedOf(grid, name) : "";
    if (parseCssColor(own)) return own;
    let probe = null;
    try {
      probe = doc.createElement("span");
      probe.style.color = expr;
      grid.append(probe);
      return computedOf(probe, "color");
    } catch { return ""; } finally { probe?.remove?.(); }
  };
  const exportBackground = () => {
    if (setting("export-background", "board background") === "transparent") return "transparent";
    return {
      surface: computedOf(root, "background-color"),
      // A background image hides the pattern on screen; the picture keeps the tone under it.
      pattern: bgImage ? "plain" : (bgPattern || "dots"),
      dot: tokenColor("var(--pxd-grid-dot)", "--pxd-grid-dot"),
      major: bgPattern === "grid" ? tokenColor("var(--pxd-grid-major-line, var(--pxd-border-strong))", "") : "",
    };
  };
  const pictureSrcOf = (item) => {
    if (item.kind === "image") return imageSrc(item.string);
    if (item.kind === "block" && item.target?.uid && !item.kids) {
      const raw = readBlock(item.target.uid);
      if (typeof raw === "string" && classifyString(raw).kind === "image") return imageSrc(raw);
    }
    return "";
  };
  const svgOf = async (b, uids = null, { dark = root.classList.contains("pxd-root--dark"), background = exportBackground(), crop = null, padding = undefined, imageInset = undefined, rectsMap = null } = {}) => {
    const pictured = uids ? sliceBoard(b, uids) : b;
    const hrefs = new Map();
    for (const item of pictured.items.values()) {
      const src = pictureSrcOf(item);
      if (!src) continue;
      const data = await dataUrlFor(src);
      if (data) hrefs.set(item.uid, data);
    }
    const opts = { dark, imageHrefs: hrefs, background, blockText: readBlock };
    if (crop) opts.crop = crop;
    if (padding !== undefined) opts.padding = padding;
    if (imageInset !== undefined) opts.imageInset = imageInset;
    const text = boardToSvg(pictured, rectsMap || rects(), opts);
    return dropExternalImages(text);
  };

  // Unit B: cropped PNG snapshot of the board region under an ink item, with the ink strokes on top.
  // Fails soft (leaves INK_STRING or prior string) when rasterization or upload is unavailable.
  const INK_SNAPSHOT_DEBOUNCE_MS = 400;
  const inkSnapTimers = new Map();
  const inkSnapGen = new Map();
  const cancelInkSnapshot = (uid) => {
    const stop = inkSnapTimers.get(uid);
    if (stop) { stop(); inkSnapTimers.delete(uid); }
    inkSnapGen.set(uid, (inkSnapGen.get(uid) || 0) + 1);
  };
  const cancelAllInkSnapshots = () => {
    for (const u of [...inkSnapTimers.keys()]) cancelInkSnapshot(u);
    for (const u of [...inkSnapGen.keys()]) cancelInkSnapshot(u);
  };
  const inkSnapshotKey = (b, r, uid) => {
    const item = b?.items.get(uid);
    const box = r?.get?.(uid);
    if (!isInkItem(item) || !box) return "";
    return `${item.color || ""}|${inkKey(item.ink)}|${box.x},${box.y},${box.w},${box.h}`;
  };
  // Relative signature of the ink and every item intersecting its padded crop box, so a rigid section move whose
  // ink/card geometry did not change produces the same key and skips re-uploading an identical PNG.
  const inkRegionKey = (b, r, uid) => {
    const item = b?.items.get(uid);
    const box = r?.get?.(uid);
    if (!isInkItem(item) || !box) return "";
    const pad = INK_SNAPSHOT_PAD;
    const cropBox = { x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2 };
    const sliced = sliceRegion(b, r, cropBox, { topUids: [uid] });
    const parts = [`${item.color || ""}|${inkKey(item.ink)}|${Math.round(box.w * 10)},${Math.round(box.h * 10)}`];
    for (const id of sliced.order) {
      if (id === uid) continue;
      const it = sliced.items.get(id);
      const ir = r.get(id);
      if (!it || !ir) continue;
      const rx = Math.round((ir.x - box.x) * 10);
      const ry = Math.round((ir.y - box.y) * 10);
      const rw = Math.round(ir.w * 10);
      const rh = Math.round(ir.h * 10);
      const body = isInkItem(it) ? inkKey(it.ink) : String(it.string ?? "");
      parts.push(`${id}:${rx},${ry},${rw},${rh}:${it.color || ""}:${body}`);
    }
    return parts.join("\n");
  };
  const snapshotInksAfter = (inks, run, { directUids = null } = {}) => {
    if (!inks?.length) return run();
    const b0 = board();
    const r0 = rects();
    const beforeRegion = new Map();
    const beforeSnap = new Map();
    const direct = directUids ? new Set(directUids) : null;
    for (const u of inks) {
      const it = b0?.items.get(u);
      if (!isInkItem(it) || it.pinned || isItemLocked(it, b0)) continue;
      beforeRegion.set(u, inkRegionKey(b0, r0, u));
      beforeSnap.set(u, inkSnapshotKey(b0, r0, u));
    }
    if (!beforeRegion.size) return run();
    const seqBefore = host?.undoSeq?.() ?? 0;
    return Promise.resolve(run()).then((res) => {
      if (!disposed) {
        const top = host?.undoMark?.() ?? 0;
        const foldMark = top > seqBefore ? top : 0;
        if (foldMark) {
          const b1 = board();
          const r1 = rects();
          for (const [u, prevRegion] of beforeRegion) {
            const it1 = b1?.items.get(u);
            if (!isInkItem(it1) || it1.pinned || isItemLocked(it1, b1)) continue;
            const regionChanged = inkRegionKey(b1, r1, u) !== prevRegion;
            const directNeedsInitial = (!direct || direct.has(u)) && !isInkSnapshotString(it1.string) && inkSnapshotKey(b1, r1, u) !== beforeSnap.get(u);
            if (regionChanged || directNeedsInitial) {
              scheduleInkSnapshot(u, { delay: INK_SNAPSHOT_DEBOUNCE_MS, fold: true, foldMark });
            }
          }
        }
      }
      return res;
    });
  };
  const movedInkUids = (b, uids) => {
    if (!b || !uids?.length) return [];
    const out = new Set();
    for (const u of uids) {
      const it = b.items.get(u);
      if (isInkItem(it)) out.add(u);
      else if (it?.type === "section") {
        for (const d of descendantsOf(b, u)) {
          if (isInkItem(b.items.get(d))) out.add(d);
        }
      }
    }
    return [...out];
  };
  async function captureNewInkSnapshot(made) {
    if (disposing || disposed || !made) return null;
    if (typeof host?.uploadFile !== "function") return null;
    const b0 = board();
    const r0 = rects();
    const box0 = made.rect;
    if (!b0 || !box0 || !(box0.w > 0) || !(box0.h > 0)) return null;
    const tempUid = "__pxd-pending-ink__";
    const tempItem = {
      uid: tempUid,
      type: "text",
      kind: "text",
      x: box0.x,
      y: box0.y,
      w: box0.w,
      h: box0.h,
      color: made.ink?.color || "",
      ink: made.ink,
      string: INK_STRING,
      title: INK_STRING,
    };
    const items = new Map(b0.items);
    items.set(tempUid, tempItem);
    const synthBoard = { ...b0, items, order: [...(b0.order || []), tempUid] };
    const synthRects = new Map(r0);
    synthRects.set(tempUid, box0);
    const pad = INK_SNAPSHOT_PAD;
    const cropBox = { x: box0.x - pad, y: box0.y - pad, w: box0.w + pad * 2, h: box0.h + pad * 2 };
    const sliced = sliceRegion(synthBoard, synthRects, cropBox, { topUids: [tempUid] });
    try {
      const dark = root.classList.contains("pxd-root--dark");
      const svg = await svgOf(sliced, null, { dark, background: null, crop: box0, padding: pad, imageInset: 1, rectsMap: synthRects });
      if (disposing || disposed) return null;
      const blob = await rasterizeSvg(doc, svg, INK_SNAPSHOT_MAX_SIDE);
      if (!blob || disposing || disposed) return null;
      const file = typeof File === "function" ? new File([blob], "ink-sketch.png", { type: "image/png" }) : blob;
      const url = String(await host.uploadFile(file) || "").trim();
      if (!url) return null;
      return { url, string: inkSnapshotString(url) };
    } catch {
      return null;
    }
  }
  async function captureInkSnapshot(uid, { fold = true, foldMark = null, manual = false } = {}) {
    if (disposed || !uid) return false;
    const b0 = board();
    const item0 = b0?.items.get(uid);
    if (!isInkItem(item0)) return false;
    if (isBoardLocked(b0) || isItemLocked(item0, b0)) {
      if (manual && !disposed) toast(LOCKED_TOAST);
      return false;
    }
    if (typeof host?.uploadFile !== "function") {
      if (manual && !disposed) toast("Snapshot failed");
      return false;
    }
    const r0 = rects();
    const box0 = r0.get(uid);
    if (!box0 || !(box0.w > 0) || !(box0.h > 0)) {
      if (manual && !disposed) toast("Snapshot failed");
      return false;
    }
    const gen = (inkSnapGen.get(uid) || 0) + 1;
    inkSnapGen.set(uid, gen);
    const startKey = inkSnapshotKey(b0, r0, uid);
    const startRegion = inkRegionKey(b0, r0, uid);
    const isFresh = () => {
      if (disposed || inkSnapGen.get(uid) !== gen) return false;
      const cur = board();
      const it = cur?.items.get(uid);
      if (!isInkItem(it) || isBoardLocked(cur) || isItemLocked(it, cur)) return false;
      if (fold && it.pinned) return false;
      if (typeof host?.blockExists === "function" && host.blockExists(uid) === false) return false;
      const rNow = rects();
      if (inkSnapshotKey(cur, rNow, uid) !== startKey) return false;
      if (inkRegionKey(cur, rNow, uid) !== startRegion) return false;
      if (fold && foldMark != null && typeof host?.undoTopIs === "function" && !host.undoTopIs(foldMark)) return false;
      return true;
    };
    const dropUpload = async (url) => {
      if (!url) return;
      try { await host?.deleteFile?.(url); } catch { /* best effort */ }
    };
    if (!isFresh()) return false;
    const pad = INK_SNAPSHOT_PAD;
    const cropBox = { x: box0.x - pad, y: box0.y - pad, w: box0.w + pad * 2, h: box0.h + pad * 2 };
    const sliced = sliceRegion(b0, r0, cropBox, { topUids: [uid] });
    try {
      const dark = root.classList.contains("pxd-root--dark");
      const svg = await svgOf(sliced, null, { dark, background: null, crop: box0, padding: pad, imageInset: 1 });
      if (!isFresh()) return false;
      const blob = await rasterizeSvg(doc, svg, INK_SNAPSHOT_MAX_SIDE);
      if (!blob) {
        if (manual && !disposed) toast("Snapshot failed");
        return false;
      }
      // Recheck staleness BEFORE uploading so superseded captures never leave orphan PNGs in Roam storage.
      if (!isFresh()) return false;
      const file = typeof File === "function" ? new File([blob], `ink-sketch-${uid}.png`, { type: "image/png" }) : blob;
      const url = String(await host.uploadFile(file) || "").trim();
      if (!url) {
        if (manual && !disposed) toast("Snapshot failed");
        return false;
      }
      if (!isFresh()) {
        await dropUpload(url);
        return false;
      }
      const ok = await session.setInkSnapshot?.(uid, inkSnapshotString(url), { fold, foldMark });
      if (!ok) await dropUpload(url);
      if (manual && !disposed) toast(ok ? "Snapshot updated" : "Snapshot failed");
      return Boolean(ok);
    } catch {
      if (manual && !disposed) toast("Snapshot failed");
      return false;
    }
  }
  function scheduleInkSnapshot(uid, { delay = INK_SNAPSHOT_DEBOUNCE_MS, fold = true, foldMark = null } = {}) {
    if (disposed || !uid) return;
    cancelInkSnapshot(uid);
    if (!(delay > 0)) {
      void captureInkSnapshot(uid, { fold, foldMark, manual: false });
      return;
    }
    const cancel = timers.later(() => {
      inkSnapTimers.delete(uid);
      void captureInkSnapshot(uid, { fold, foldMark, manual: false });
    }, delay);
    inkSnapTimers.set(uid, cancel);
  }
  const pngName = (b) => {
    let pageTitle = "";
    try { pageTitle = host?.pageTitleOf?.(b.uid) || ""; } catch { pageTitle = ""; }
    return pngFileName({ boardTitle: b.title || UNTITLED_BOARD, pageTitle, date: localDay() });
  };
  async function pngBlob(b, uids = null) {
    return rasterizeSvg(doc, await svgOf(b, uids));
  }
  async function exportPng() {
    const b = board();
    if (!b) return false;
    try {
      const blob = await pngBlob(b);
      if (!blob) { if (!disposed) toast("PNG failed"); return false; }
      const url = URL.createObjectURL(blob);
      const a = doc.createElement("a");
      a.href = url;
      a.download = pngName(b);
      doc.body.append(a);
      a.click();
      a.remove();
      timers.later(() => URL.revokeObjectURL(url), 4000);
      if (!disposed) toast("Saved PNG");
      return true;
    } catch {
      if (!disposed) toast("PNG failed");
      return false;
    }
  }
  const pictureTitle = (b) => {
    const title = String(b.title || "").trim();
    if (title && title.toLowerCase() !== UNTITLED_BOARD.toLowerCase()) return title;
    let pageTitle = "";
    try { pageTitle = host?.pageTitleOf?.(b.uid) || ""; } catch { pageTitle = ""; }
    return String(pageTitle).trim() || title || "board";
  };
  function syncPicture() {
    const p = board()?.picture;
    chrome.toolbar.setPicture?.({ on: Boolean(p), at: p?.at || "" });
  }
  // Old picture files are left in Roam's storage, as Roam does for a deleted image block: undo can bring the old block
  // back, and a copied board or template can point at the same file.
  let pictureBusy = null;
  async function savePicture({ turnOn = false } = {}) {
    if (pictureBusy) { toast("Picture is already updating"); return false; }
    const b = board();
    if (!b) return false;
    if (!turnOn && !b.pictureUid) { toast("Turn on Keep a static picture first (board menu)"); return false; }
    if (typeof host?.uploadFile !== "function") { toast("Upload is not available here"); return false; }
    let done;
    pictureBusy = new Promise((resolve) => { done = resolve; });
    try {
      // The static picture stays light on the plain theme colour: it stands in for the board on clients without
      // Plexus, light or dark, and a grid would only add bytes to every copy of the file.
      const blob = await rasterizeSvg(doc, await svgOf(b, null, { dark: false, background: null }), PICTURE_MAX_SIDE);
      if (!blob || disposed) { if (!disposed) toast("Picture failed"); return false; }
      const file = new File([blob], pngName(b), { type: "image/png" });
      const url = String(await host.uploadFile(file) || "");
      if (!url) { if (!disposed) toast("Picture failed"); return false; }
      const had = Boolean(board()?.pictureUid);
      const kept = await session.keepPicture({
        at: new Date().toISOString(),
        string: pictureString({ url, title: pictureTitle(b), date: localDay() }),
        create: turnOn,
      });
      if (!kept) { try { await host.deleteFile?.(url); } catch { /* nothing points at it */ } if (!disposed) toast("Static picture is off"); return false; }
      if (!disposed) { toast(had ? "Static picture updated" : "Static picture saved"); syncPicture(); }
      return true;
    } catch {
      if (!disposed) toast("Picture failed");
      return false;
    } finally {
      pictureBusy = null;
      done();
    }
  }
  async function removePicture() {
    if (pictureBusy) await pictureBusy;
    const dropped = await session.dropPicture();
    if (dropped === false) return false;
    if (!disposed) { toast("Static picture removed"); syncPicture(); }
    return true;
  }
  async function copySelectionPng(uids) {
    const b = board();
    if (!b || !uids?.length) { if (!disposed) toast("PNG failed"); return false; }
    try {
      const blob = await pngBlob(b, uids);
      const Item = globalThis.ClipboardItem;
      const write = globalThis.navigator?.clipboard?.write;
      if (!blob || typeof Item !== "function" || typeof write !== "function") { if (!disposed) toast("Copy failed"); return false; }
      await write.call(globalThis.navigator.clipboard, [new Item({ "image/png": blob })]);
      if (!disposed) toast("Copied PNG");
      return true;
    } catch {
      if (!disposed) toast("Copy failed");
      return false;
    }
  }

  const replaceCrumbs = (list, opts = undefined) => {
    crumbList = Array.isArray(list) ? list.slice() : [];
    if (opts && "hostPage" in opts) currentHostPage = opts.hostPage || null;
    const b = board();
    syncCrumbMeta(b);
    chrome.toolbar.setCrumbs(crumbList, { hostPage: currentHostPage, board: b });
  };
  const view = {
    refreshStatuses() { itemsR?.refreshStatuses?.(); kanbanCtl?.refresh?.(); },
    root,
    controller: ctl,
    setCrumbs(list, opts) { if (!disposed) replaceCrumbs(list, opts); },
    setFullscreen(on) { if (Boolean(on) !== isFullscreen) applyFullscreen(on); },
    fit() { fitAll(); },
    // Select and pulse a card or connection by uid, without a page check (feature.js enters a nested board first).
    walkTrail(trailUid) {
      if (disposed || !board()) return false;
      if (trailUid) activeTrailUid = trailUid;
      startWalk("trail");
      return true;
    },
    focusUid(uid) {
      const ok = consumeDeepLink(`#?pxd=${encodeURIComponent(uid)}`);
      // A board inline on a long page: bring it on screen so the pulse is seen.
      if (ok && !isFullscreen) { try { mountEl?.scrollIntoView?.({ block: "center" }); } catch { /* no layout */ } }
      return ok;
    },
    // Session focus of a child block. Nothing is written.
    focusInside(cardUid, blockUid) {
      if (disposed) return false;
      return itemsR.focusInside?.(cardUid, blockUid) === true;
    },
    // Folded card: session reveal, then the row. A closed page or board card uses setBlockOpen.
    unfoldForFocus(cardUid, blockUid) {
      if (disposed) return false;
      itemsR.ensureShell?.(cardUid);
      return itemsR.unfoldForFocus?.(cardUid, blockUid) === true;
    },
    rowMounted(cardUid, blockUid) {
      if (disposed) return false;
      if (!blockUid || blockUid === cardUid) return Boolean(itemsR.shellOf?.(cardUid));
      return itemsR.rowMounted?.(cardUid, blockUid) === true;
    },
    cardWorldRect(uid) {
      if (disposed) return null;
      return itemsR.cardWorldRect?.(uid) || rects().get(uid) || null;
    },
    // Readable zoom, then centre. Zoom only increases. The board on a long page scrolls into view.
    centerCard(cardUid) {
      if (disposed || !cardUid || !board()?.items.has(cardUid)) return false;
      itemsR.ensureShell?.(cardUid);
      ctl.select([cardUid]);
      const rect = itemsR.cardWorldRect?.(cardUid) || rects().get(cardUid);
      const next = cameraForCard(vp, rect, size);
      if (next) {
        moveViewport(next);
        applyLod();
        scheduleContent();
      }
      if (!isFullscreen) {
        try { mountEl?.scrollIntoView?.({ block: "center" }); } catch { /* layout */ }
      }
      return true;
    },
    showAt(next) {
      if (disposed || !next) return false;
      const zoom = Number(next.zoom);
      if (!Number.isFinite(next.x) || !Number.isFinite(next.y) || !(zoom > 0)) return false;
      moveViewport({ x: next.x, y: next.y, zoom });
      applyLod();
      scheduleContent();
      return true;
    },
    viewport: () => ({ x: vp.x, y: vp.y, zoom: vp.zoom }),
    restoreViewport(next) {
      if (disposed || !next) return;
      const zoom = Number(next.zoom);
      if (!Number.isFinite(next.x) || !Number.isFinite(next.y) || !(zoom > 0)) return;
      moveViewport({ x: next.x, y: next.y, zoom });
    },
    // A kept board comes back into a new mount element (Roam re-rendered the page).
    // Point the view at it and re-apply fullscreen chrome or the inline height there.
    // Crumbs and board history: keep a parked root in its mount, unrendered (content-visibility:hidden keeps its
    // style and layout). Removing it dropped every computed style, and the way back restyled the whole board before
    // the first paint (PhD main board: 13,762 elements, 166 ms, plus 33 ms of layout).
    // E1 (perf2): a fullscreen board parks too (keepFullscreen). The mount's chrome belongs to whichever board shows:
    // a parked board lets go of its placement observers and takes them back when it shows again, and disposing it
    // while parked leaves the mount's fullscreen alone.
    park() {
      if (disposed || !root.parentElement || !(size.width > 0)) return false;
      if (chrome.toolbar.switchButton) onCloseSwitchBoard?.(chrome.toolbar.switchButton);
      root.style.width = `${size.width}px`;
      root.setAttribute("data-pxd-parked", "");
      if (isFullscreen) {
        try { fsDispose(); } catch { /* no chrome applied */ }
        fsDispose = () => {};
        fsParked = true;
      }
      return true;
    },
    unpark() {
      if (!root.hasAttribute?.("data-pxd-parked")) return;
      // E3-5: the far shells leave while the root is still unrendered; resume() slices them back in.
      if (suspended && board() === suspendedBoard && !(itemsR.queuedCount?.() > 0)) { try { trimForResume(); } catch { resumeTrimmed = false; } }
      root.removeAttribute("data-pxd-parked");
      root.style.width = "";
      if (fsParked) {
        fsParked = false;
        if (isFullscreen && !disposed) fsDispose = applyFullscreenChrome(mountEl, true, doc);
      }
    },
    rebind(nextMount) {
      if (disposed || !nextMount) return;
      // Crumbs and board history park and bring back a view in the same mount: put the root back (it was removed).
      if (nextMount === mountEl) {
        if (root.parentElement !== mountEl) mountEl.append(root);
        return;
      }
      try { fsDispose(); } catch { /* no chrome applied */ }
      fsDispose = () => {};
      mountEl = nextMount;
      if (root.parentElement !== mountEl) mountEl.append(root);
      applyFullscreen(isFullscreen);
    },
    // Park every observer, frame, and document listener. The same functions stay
    // registered so dispose can still remove them. Resume paints one frame.
    suspend() {
      if (disposed || suspended) return;
      suspended = true;
      try { ctl.cancel(); } catch { /* gone */ }
      try { outlineDropCtl?.cancel?.(); } catch { /* gone */ }
      try { releaseCapture(); } catch { /* gone */ }
      hitShield.drop();
      try { quicklook.close(); } catch { /* gone */ }
      try { closeStudy(); } catch { /* gone */ }
      try { offBoardCommands(); offBoardCommands = () => {}; } catch { /* gone */ }
      try { if (galleryMode) galleryCtl.close(); } catch { /* gone */ }
      try { laterCtl.close(); } catch { /* gone */ }
      try { if (chrome.toolbar.switchButton) onCloseSwitchBoard?.(chrome.toolbar.switchButton); } catch { /* gone */ }
      try { chrome.toolbar.setSwitcherOpen(false); } catch { /* gone */ }
      try { sharedBgBudget().hold(bgHoldKey, false); } catch { /* budget */ }
      suspendedBoard = board();
      if (frameHandle) { const cancel = frameHandle; frameHandle = null; cancel(); }
      if (settleTimer) { settleTimer(); settleTimer = null; }
      if (resumeTimer) { resumeTimer(); resumeTimer = null; }
      if (badgeTimer) { badgeTimer(); badgeTimer = null; }
      if (outsideQuiet) { outsideQuiet(); outsideQuiet = null; }
      if (coverWarmWait) { coverWarmWait(); coverWarmWait = null; }
      cancelImgEnqueue();
      cancelAllInkSnapshots();
      abortViewClip();
      textDownload = null;
      try { imgIndex?.stop?.(); } catch { /* gone */ }
      try { imgIndex?.cancelVectors?.({ cancelEngine: false }); } catch { /* gone */ }
      try { pdfWarm?.cancelAll?.(); libWarm?.cancelAll?.(); } catch { /* warm */ }
      try { cancelHoverGrace(); } catch { /* none armed */ }
      try { clearZoomAnim(); } catch { /* none armed */ }
      // The priority shell pump is its own rAF. pauseBg holds the budget job, not that frame.
      try { itemsR.pauseShells?.(); } catch { /* shells */ }
      // The PDF title, cover and badge jobs wait on the shared budget; a parked board must not spend it.
      timers.pauseBg();
      suspendObservers();
    },
    resume() {
      if (disposed || !suspended) return;
      sharedTaskProbe().span("resume", resumeView, "resume");
    },
    cameraRect() {
      return cameraRectOf({ x: vp.x, y: vp.y, zoom: vp.zoom }, viewSize());
    },
    // E2-5 probe: the long tasks seen since load (PerformanceObserver "longtask"), each with the Plexus job time inside
    // it by job name (render, settle, gesture-end, slice, resume, shells, bg:<label>...) and the board's phase.
    longTasks() {
      return sharedTaskProbe().longTasks();
    },
    // PERF5-P1 probe: first call arms Event Timing + Long Animation Frames, later calls return per-key delay / handlers /
    // presentation, slow frames with their render and style+layout phases, and scripts by source file (input-profile.js).
    typingProfile(opts) {
      if (!inputProfile) inputProfile = createInputProfile({ win: globalThis, spans: () => sharedTaskProbe().spans() });
      return inputProfile.read(opts);
    },
    // PXD-9 F10 probe: the follow tray's source key, reads, the last read's length and wait, and the quiet period it sets
    // (null: no source).
    followStats() {
      return followCtl?.stats?.() || null;
    },
    // Card bodies that took 50 ms or more to mount ({ uid, kind, ms, at }), to name a long "content" task.
    slowMounts() {
      return itemsR.slowMounts?.() || [];
    },
    applyShow(region) {
      if (disposed || !region) return;
      if (region.kind === "img") {
        let nudged = false;
        const place = (left) => {
          if (disposed) return;
          const card = rects().get(region.cardUid);
          const shell = itemsR.shellOf(region.cardUid);
          const img = shell?.querySelector?.("img");
          const shellBox = shell?.getBoundingClientRect?.();
          const imgBox = (img && paintedRectOfElement(img, { zoom: vp?.zoom || 1 })) || img?.getBoundingClientRect?.();
          const ready = card && shellBox && imgBox
            && shellBox.width > 0 && shellBox.height > 0
            && imgBox.width > 0 && imgBox.height > 0;
          if (!ready) {
            if (card && !nudged) {
              nudged = true;
              setViewport(regionCamera({
                imageRect: { x: card.x, y: card.y, w: card.w, h: card.h },
                frac: [0, 0, 1, 1],
                size: viewSize(),
              }));
            }
            if (left > 0) timers.later(() => place(left - 1), 100);
            return;
          }
          const imageRect = {
            x: card.x + ((imgBox.left - shellBox.left) / shellBox.width) * card.w,
            y: card.y + ((imgBox.top - shellBox.top) / shellBox.height) * card.h,
            w: (imgBox.width / shellBox.width) * card.w,
            h: (imgBox.height / shellBox.height) * card.h,
          };
          const shown = imageRegionFrac(region) || (Array.isArray(region.f) ? { rx: region.f[0], ry: region.f[1], rw: region.f[2], rh: region.f[3] } : null);
          setViewport(regionCamera({ imageRect, frac: shown || region.f, size: viewSize() }));
          timers.frame(() => { if (!disposed) pulseFraction(img, shown || region.f); });
        };
        place(20);
        return;
      }
      if (region.kind !== "view") return;
      setViewport(setCameraFromView(region.v, viewSize()));
      const pulseLater = (id, left) => {
        if (disposed || left < 0) return;
        if (itemsR.shellOf(id)) { pulseItem(id); return; }
        timers.later(() => pulseLater(id, left - 1), 100);
      };
      for (const id of region.ids || []) pulseLater(id, 15);
    },
    // Swap the settings object (feature.js calls this when a setting changes) and re-apply what depends on it.
    setSettings(next) {
      if (disposed) return;
      // Settings objects are replaced on change; a reattach hands back the same one. Re-applying it re-sampled Roam's
      // styles and re-placed every edge (0.5 s on a crumb back to the PhD main board).
      if (next === settingsRef) return;
      syncOneClickFlag();
      const minimapBefore = setting("show-minimap", true) !== false;
      const trailBefore = setting("show-board-trail", false) === true;
      const opensBefore = trackOpensOn();
      const interopBefore = readSetting("interop") !== false;
      const coverBefore = readSetting("pdf-cover");
      const warmBefore = coverWarmOn();
      const proxyBefore = readSetting("image-proxy-read") === true;
      const vectorsBefore = imageVectorsOn();
      settingsRef = next;
      if (!proxyBefore && readSetting("image-proxy-read") === true && !suspended) {
        void imgIndex?.retryBlocked?.();
      }
      if (!vectorsBefore && imageVectorsOn()) {
        textUnavailable = "";
        textUnavailableAt = 0;
        if (!suspended) {
          persistStorageOnce();
          void imgIndex?.resumeVectors?.({ force: true });
        } else {
          imgIndex?.clearVectorUnavailable?.();
        }
      } else if (vectorsBefore && !imageVectorsOn()) {
        textDownload = null;
        textUnavailable = "";
        textUnavailableAt = 0;
        abortViewClip();
        cancelSharedClipEngine();
        imgIndex?.cancelVectors?.();
        reportIndexStatus();
      }
      if ((setting("show-board-trail", false) === true) !== trailBefore) syncFullscreenTabs();
      applyPdfDark();
      applyReaderDark();
      if (readSetting("pdf-cover") !== coverBefore) {
        forgetCovers();
        itemsR.repaintStyles();
      }
      if (coverWarmOn() !== warmBefore) {
        if (coverWarmOn()) armCoverWarm();
        else {
          if (coverWarmWait) { coverWarmWait(); coverWarmWait = null; }
          try { pdfWarm?.cancelAll?.(); libWarm?.cancelAll?.(); } catch { /* warm */ }
        }
      }
      if (openStore) {
        try { openStore.setEnabled(trackOpensOn()); } catch { /* storage */ }
      }
      if (opensBefore !== trackOpensOn() && strengthOn) void refreshStrength();
      if (interopBefore !== (readSetting("interop") !== false)) {
        const live = board();
        if (live) for (const item of live.items.values()) {
          if (item?.kind === "drawing-ref" || item?.kind === "region-ref" || item?.shapeRef !== undefined) dirty.items.add(item.uid);
        }
        plexusRecheck();
      }
      armSpeedLog();
      const nextLinks = setting("graph-links", "all");
      if (nextLinks !== linkMode && LINK_MODES.includes(nextLinks)) {
        linkMode = nextLinks;
        chrome.toolbar.setLinkMode(linkMode);
        session.setLinkMode?.(linkMode);
      }
      applyBackground();
      applyMotion();
      applyLod();
      const minimapNow = setting("show-minimap", true) !== false;
      if (minimapNow !== minimapBefore) chrome.minimap.setVisible(minimapNow);
      chrome.toolbar.applyControls?.();
      itemsR.setShowBadges(flag("show-card-badges", true));
      applyTaskSettings();
      if (readSetting("task-tool") !== true && ctl.getTool() === "task") ctl.setTool("select");
      syncKanbanTask();
      dirty.links = true;
      scheduleContent();
      scheduleBadges(0);
      dirty.viewport = true;
      schedule();
    },
    state() {
      return {
        zoom: vp.zoom,
        lod: tier,
        pattern: bgPattern,
        tone: bgTone ?? null,
        focus: focusOn,
        lens: lensTag,
        present: presenter.isActive(),
        selection: [...selection.items],
        mounted: itemsR.mountedCount(),
        menuOpen: menu.isOpen(),
      };
    },
    // "Find related" for the selected card: Roam semantic search on its text, results in the Add panel.
    // R7 L1-a: "Open the library" in the Plexus command sheet.
    openLibrary() {
      if (disposed) return false;
      panel.open("search");
      return true;
    },
    // R8 LA-b: a board was deleted or brought back somewhere: the library's board rows follow.
    libraryBoardsChanged(uids) {
      if (disposed) return;
      try { panel.boardsChanged?.(uids); } catch { /* panel */ }
    },
    findRelated() {
      const item = board()?.items.get(selection.items[0] || "");
      if (item && item.type !== "section") { findRelatedFor(item); return true; }
      return false;
    },
    // Serializes the board to SVG text; with download it also offers the file through a temporary link.
    async exportSvg({ download = true } = {}) {
      const b = board();
      if (!b) return "";
      const text = boardToSvg(b, rects(), { dark: root.classList.contains("pxd-root--dark"), background: exportBackground(), blockText: readBlock });
      if (download) {
        try {
          const blob = new Blob([text], { type: "image/svg+xml" });
          const url = URL.createObjectURL(blob);
          const a = doc.createElement("a");
          a.href = url;
          a.download = `${String(b.title || UNTITLED_BOARD).replace(/[\\/:*?"<>|]+/g, "-").trim() || "board"}.svg`;
          doc.body.append(a);
          a.click();
          a.remove();
          timers.later(() => URL.revokeObjectURL(url), 4000);
        } catch { /* no Blob / URL in this environment: the text is still returned */ }
      }
      return text;
    },
    // Serializes the board to JSON Canvas text; with download it also offers a .canvas file.
    async exportCanvas({ download = true } = {}) {
      const b = board();
      if (!b) return "";
      const resolve = (id) => {
        try { const s = host?.blockString?.(id); return typeof s === "string" ? s : null; } catch { return null; }
      };
      const { canvas, leftOut } = canvasExport(b, rects(), { resolve });
      const text = `${JSON.stringify(canvas, null, "\t")}\n`;
      if (download && leftOut && !disposed) toast(`${leftOut} ${leftOut === 1 ? "arrow" : "arrows"} to an arrow left out: JSON Canvas has none`);
      if (download) {
        try {
          const blob = new Blob([text], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const a = doc.createElement("a");
          a.href = url;
          a.download = canvasFileName(b.title);
          doc.body.append(a);
          a.click();
          a.remove();
          timers.later(() => URL.revokeObjectURL(url), 4000);
        } catch { /* no Blob / URL in this environment: the text is still returned */ }
      }
      return text;
    },
    async exportPng() { return exportPng(); },
    refreshInkSnapshot(uid) {
      if (!uid || disposed) return Promise.resolve(false);
      cancelInkSnapshot(uid);
      return captureInkSnapshot(uid, { fold: false, manual: true });
    },
    refreshPicture() { return savePicture({ turnOn: false }); },
    pictureState() { const p = board()?.picture; return { on: Boolean(p), at: p?.at || "" }; },
    addPage(at = null) { addPage(at); },
    movePdfsToPages() { return movePdfsToPages(); },
    foldTableCaptions() { return foldTableCaptions(); },
    foldPageQueries() { return foldPageQueries(); },
    queryNudge(entry) { return queryNudge(entry); },
    foldSections(fold = true) { return foldSections(fold); },
    toggleRefArrows() { return toggleRefArrows(); },
    newDrawing(at = null) {
      const d = DEFAULT_SIZES.card;
      const world = at || { x: 80, y: 80 };
      return session.createDrawing?.({ x: world.x - d.w / 2, y: world.y - d.h / 2 });
    },
    openPin,
    addBeside(entry, meta) { addStringsBeside([normalizeStackEntry(entry, meta)]); },
    async copyOutline() {
      const b = board();
      if (!b) return "";
      // X1-a (r8): block refs print the referenced text; one bounded batch read per level (host.blockStrings).
      const blockTexts = (uids) => {
        if (typeof host?.blockStrings === "function") return host.blockStrings(uids);
        return new Map(uids.map((u) => [u, host?.blockString?.(u) ?? null]));
      };
      // R10 Y3-5: a block-reference or embed card prints the referenced block's children too (one tree read per such card).
      const blockKids = typeof host?.pullTree === "function" ? (uids) => new Map(uids.map((u) => [u, host.pullTree(u, MD_KIDS_DEPTH, MD_KIDS_LIMIT)])) : null;
      const text = boardToMarkdown(b, rects(), { blockTexts, blockKids });
      const ok = await writeClipboard({ text });
      if (!disposed) toast(ok ? "Outline copied" : "Copy failed");
      return text;
    },
    async copyRefOutline() {
      const b = board();
      if (!b) return "";
      const text = boardToRefOutline(b, rects(), { resolve: (u) => host?.blockString?.(u) ?? null });
      const ok = await writeClipboard({ text });
      if (!disposed) toast(ok ? "References copied" : "Copy failed");
      return text;
    },
    repaintThumb(uid) { return disposed ? false : itemsR.repaintThumb?.(uid) === true; },
    // INSTANT-1. What the open snapshot is captured from. Read-only; no layout read.
    snapshotSource() {
      if (disposed || suspended) return null;
      const b = board();
      if (!b) return null;
      let height = 0;
      if (!isFullscreen) {
        height = parseFloat(root.style?.height) || 0;
      }
      return {
        root,
        board: b,
        rects: paintRects(),
        vp: { ...vp },
        height,
        width: size.width || 0,
        shellOf: (uid) => itemsR.shellOf(uid),
        badges: badgeStatsByUid(),
        threshold: mapThreshold(),
        gesturing: Boolean(gesturing),
      };
    },
    stats() {
      return { timers: timers.count(), listeners: listeners.length + (captured ? 3 : 0), observers: observers.length, mounted: itemsR.mountedCount(), shells: itemsR.shellCount(), edgePlacements: edgesR.placements?.() ?? 0, edgesAttached: edgesR.attachedCount?.() ?? 0, coverRepaints: coverRepaintUids.length, coverRepaintUids: coverRepaintUids.slice(), coverRepaintCalls };
    },
    searchStats() { return { scans: searchScans, keys: searchKeys }; },
    // SW5-A probe: legend paints vs memo hits, and the search index's nested-board resets.
    sw5aStats() { return { legend: { ...legendStats }, legendTop: lastLegendTop, hayNestResets, hayNestSig }; },
    // WS2 probe: local edge renders, the PDF count job, the badge memo and the zoom layer.
    ws2Stats() {
      return {
        edges: { ...edgeRenderStats },
        edgeZoom: { ...edgeZoomStats },
        pdfCounts: { ...pdfCountStats, queued: pdfCountQueue.size, running: Boolean(pdfCountJob) },
        badges: { ...badgeMemoStats, rev: badgeRev },
        zoomLayer,
      };
    },
    // E probe (perf2): what the view shows for the cards in the camera right now. A card is painted by its attached
    // shell or by a box on the underlay; `missing` cards show nothing (a blank or partial frame when > 0).
    paintAudit() {
      const b = board();
      if (!b || !size.width) return { inView: 0, attached: 0, covered: 0, missing: 0, lod: tier };
      // R4: the camera the DOM shows. A wheel moves vp at once; its render frame applies it with the reveal.
      const view = visibleWorldRect(paintedVp || vp, size, 0);
      const r = paintRects();
      const under = underlay.isShown() ? underlay.drawnUids() : null;
      let inView = 0, attached = 0, covered = 0;
      for (const item of b.items.values()) {
        if (item.type === "section") continue;
        const rect = r.get(item.uid);
        if (!rect || !rectsIntersect(rect, view)) continue;
        inView += 1;
        if (itemsR.attachedUid(item.uid)) attached += 1;
        else if (under?.has(item.uid)) covered += 1;
      }
      // F1b-2: boxes on the canvas for a card no longer on the board (a box a delete leaves), and boxes under an attached shell.
      let gone = 0, under2 = 0;
      if (under) for (const uid of under) { if (!b.items.has(uid)) gone += 1; else if (itemsR.attachedUid(uid)) under2 += 1; }
      return { inView, attached, covered, missing: inView - attached - covered, gone, underShells: under2, lod: tier, edges: edgesR.attachedCount?.() ?? 0 };
    },
    // C2 probe: whether the overview canvas tier is on, and how many times it was drawn.
    flipStats() {
      return { flips: flipStats.flips, attachedAtFlip: flipStats.attachedAtFlip.slice() };
    },
    // E3 probe: underlay bitmap redraws and reallocations since the mount.
    underlayStats() {
      return { ...underlay.stats(), cover: { ...coverStats }, coverKey: { ...coverKeyStats }, shown: underlay.isShown(), kind: underlay.isShown() ? underlayKind : "" };
    },
    // W7 Q1 probe: the quiet animations' counters (null with the flag off).
    quietAnims() {
      return quiet ? quiet.stats() : null;
    },
    // E3-5 probe: the shell budget of each recent settle slice (adaptiveSlices).
    sliceStats() {
      return { budgets: sliceLog.slice(), shells: sliceShells };
    },
    openSlicesPending() {
      let prebuild = true;
      try { prebuild = notedSpeedFlags().canvasPrebuild !== false; } catch { prebuild = true; }
      return Boolean(edgeSlicing || (prebuild && queuedOverview()));
    },
    overviewCanvasStats() {
      return { on: overviewCanvasOn(), draws: ovDraws, items: ovItems, links: ovLinks, shown: underlay.isShown() && underlayKind === "overview" };
    },
    // P32 live probes: cover source (pdf.js or hidden reader) and the pane's fit path. Read-only.
    pdfProbe() {
      return { covers: coverReport(), libCovers: panel?.libraryCoverStats?.() || null, fit: readPane?.fitInfo?.() || null, inline: itemsR.inlineUid?.() || "" };
    },
    // R8 LB-d: the library's cover source (cache read, cover make, busy), for tests and the live probe.
    libraryCoverSource() {
      return libraryCoverSource;
    },
    // R9 B3: the library's roam-plexus adapter, as the panel gets it (tests and the live probe).
    libraryPlexus() {
      return libraryPlexus;
    },
    pdfTextStats() {
      try {
        const got = pdfText?.counts?.() || { docs: 0, pages: 0, queue: 0 };
        return { docs: Number(got.docs) || 0, pages: Number(got.pages) || 0, queue: Number(got.queue) || 0 };
      } catch {
        return { docs: 0, pages: 0, queue: 0 };
      }
    },
    dispose() {
      if (disposing) return;
      disposing = true;
      try { inkLayer?.dispose(); } catch { /* gone */ }
      inkLayer = null;
      try { chuteCtl?.dispose(); } catch { /* gone */ }
      chuteCtl = null;
      disposed = true;
      cancelAllInkSnapshots();
      imgDetailsEpoch += 1;
      try { imgDetailsWake?.(); } catch { /* gone */ }
      try { offDerived?.(); } catch { /* gone */ }
      inputProfile?.dispose();
      inputProfile = null;
      try { sharedBgBudget().hold(bgHoldKey, false); } catch { /* budget */ }
      try { quietScroll?.(); quiet?.dispose(); ledgerEnd(); } catch { /* gone */ } quiet = null;
      sweepHeld = false; try { sharedBgBudget().hold(sweepHoldKey, false); } catch { /* budget */ }
      if (pdfTitleJob) { const stop = pdfTitleJob; pdfTitleJob = null; stop(); }
      if (coverJob) { const stop = coverJob; coverJob = null; stop(); }
      hitShield.drop();
      underlay.dispose();
      guardSelection(false);
      closePdfPagesDialog();
      closePrintDialog();
      closeLift();
      closeHlEditor();
      if (hlRunner) { try { hlRunner.dispose(); } catch { /* runner */ } hlRunner = null; }
      closeCalendarDialog();
      dropUploadInput?.();
      if (getFigureImages() === figureImages) setFigureImages(null);
      const step = (fn) => {
        try { fn(); } catch (error) { console.warn("[plexus-diagram] dispose step failed", error); }
      };
      // Each step stands alone. A throw used to set disposed and skip the body popover and the window listeners.
      step(() => perfLog?.cancelPan?.());
      step(() => { sidebarGen += 1; sidebarWake?.(); sidebarWake = null; dropSidebarChips(); });
      step(() => { dropTabStrip(); root.classList.remove("pxd-root--fstabs", "pxd-root--has-fstabs"); });
      step(() => closeLinksMenu());
      step(() => closeOutsideMenu());
      step(() => { whyPop?.close(); whyPop = null; });
      step(() => { contextsDrawer?.close(); contextsDrawer = null; });
      step(() => {
        if (!memoryLane) return;
        memoryLane.close();
        memoryLane = null;
        clearLaneMarks();
      });
      step(() => { offBasketPill(); basketPill?.remove(); basketPill = null; });
      step(() => { inboxCtl?.dispose(); inboxCtl = null; });
      step(() => { libraryPreviewInst?.cancel?.(); libraryPreviewInst = null; });
      step(() => { followCtl?.dispose(); followCtl = null; });
      step(() => { closePiles(); offPilesTarget(); closeCardFocus(); });
      step(() => { filterCtl?.dispose(); filterCtl = null; filterPill?.remove?.(); filterPill = null; });
      step(() => closeHalo());
      step(() => endMindDrag(false));
      step(() => { regionMark?.destroy?.(); regionMark = null; });
      step(() => visitStore.set(boardUid, Date.now()));
      step(() => closeViewDialog());
      step(() => closeHighlightDialog());
      step(() => { webReader?.dispose(); webReader = null; });
      step(() => closeLens());
      step(() => pagePicker?.close());
      step(() => closeBlockEdit());
      step(() => { if (pointerBoard === root) pointerBoard = null; });
      step(() => disconnectOutline());
      step(() => clearOutline());
      step(() => closeStudy());
      step(() => { offBoardCommands(); offBoardCommands = () => {}; });
      step(() => tableCtl.dispose());
      step(() => kanbanCtl.dispose());
      step(() => galleryCtl.dispose());
      step(() => taskPop.dispose());
      step(() => laterCtl.dispose());
      step(() => stopTimer());
      step(() => { touchIds.clear(); clearPressWatch(); });
      step(() => ctl.cancel());
      step(() => releaseCapture());
      step(() => { if (heightDrag) onHeightUp(); });
      step(() => {
        doc.removeEventListener("pointermove", onDocMove, true);
        doc.removeEventListener("pointerup", onDocUp, true);
        doc.removeEventListener("pointercancel", onDocCancel, true);
        win?.removeEventListener?.("pointerup", onDocUp, true);
        win?.removeEventListener?.("pointercancel", onDocCancel, true);
        win?.removeEventListener?.("blur", onWinBlur);
        doc.removeEventListener("pointermove", onHeightMove, true);
        doc.removeEventListener("pointerup", onHeightUp, true);
      });
      step(() => subs.splice(0).forEach((off) => { try { off?.(); } catch { /* already off */ } }));
      step(() => routeOff());
      step(() => fsDispose());
      step(() => { if (!root.hasAttribute?.("data-pxd-parked")) applyFullscreenChrome(mountEl, false, doc); });
      step(() => { try { vpStore.set(vpId, vp); } catch { /* the store can refuse a write */ } });
      step(() => vpStore.flush?.());
      step(() => resumeTimer?.());
      step(() => settleTimer?.());
      step(() => frameHandle?.());
      step(() => badgeTimer?.());
      step(() => menu.dispose());
      step(() => { tearOff?.dispose(); tearOff = null; });
      step(() => { outlineDropCtl?.dispose?.(); outlineDropCtl = null; });
      step(() => quicklook.dispose());
      step(() => presenter.dispose());
      step(() => clip.dispose());
      step(() => { try { pdfWarm?.cancelAll?.(); libWarm?.cancelAll?.(); } catch { /* warm */ } });
      step(() => {
        sharpStore.dispose();
        sharpTimer?.();
        sharpTimer = null;
      });
      step(() => { try { themeFollow?.stop?.(); } catch { /* theme */ } });
      step(() => { if (coverWarmWait) { coverWarmWait(); coverWarmWait = null; } });
      step(() => readPane?.dispose?.());
      step(() => { epubPane?.dispose?.(); epubPane = null; });
      step(() => { videoPane?.dispose?.(); videoPane = null; });
      step(() => { cardMotion?.dispose(); cardMotion = null; });
      step(() => { pdfFlip?.destroy?.(); pdfFlip = null; });
      step(() => { clippingsObj?.dispose(); clippingsObj = null; });
      step(() => { pdfWarm?.cancelAll?.(); libWarm?.cancelAll?.(); libCoverSrc.clear(); });
      step(() => { plexusListeners.clear(); plexusLib.dispose(); });
      step(() => itemsR.dispose());
      step(() => edgesR.dispose());
      step(() => { offPartsChange?.(); partsIdx?.dispose(); partsIdx = null; });
      step(() => { try { hayStop?.(); } catch { /* index */ } hayStop = null; });
      step(() => { cancelImgEnqueue(); try { viewClipAc.abort(); } catch { /* gone */ } });
      step(() => imgIndex?.dispose());
      step(() => { imgClipLease?.release(); imgClipLease = null; });
      step(() => { imgVecLease?.release(); imgVecLease = null; });
      step(() => queryVecCache.clear());
      step(() => figThumbCache.clear());
      step(() => { try { stopPdfTextFeed?.(); } catch { /* gone */ } stopPdfTextFeed = null; pdfText?.stop?.(); });
      step(() => pdfNames?.dispose());
      step(() => panel.dispose());
      step(() => tooltip.dispose());
      step(() => chrome.dispose());
      step(() => listeners.splice(0).forEach((off) => { try { off(); } catch { /* already off */ } }));
      step(() => observers.splice(0).forEach((o) => { try { o.disconnect(); } catch { /* already off */ } }));
      step(() => timers.cancelAll());
      step(() => root.remove());
      // The acquirer (feature.js) owns session.release(); a second release here destroyed shared sessions.
      released = true;
      disposing = false;
    },
  };
  return view;
}

export function mountBoardView(options = {}) {
  const onFail = [];
  try {
    return buildBoardView(onFail, options);
  } catch (error) {
    for (const fn of onFail.splice(0)) {
      try { fn(); } catch (cleanupError) { console.warn("[plexus-diagram] dispose step failed", cleanupError); }
    }
    throw error;
  }
}
