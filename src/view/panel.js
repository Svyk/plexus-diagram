// Add panel (spec 3.5): Search (pages + blocks), Related (for the selected card), Boards (every diagram
// board in the graph) and Contents (sections, landmarks, trails and saved views in outline order).
// Rows click-add beside the selection and drag onto the board with a custom MIME.

import { askAiIcon } from "./ask-icon.js";
import { closeInfoTab, infoTabList, markCurrentBoard, nextPanelWidth, PANEL_WIDTH_DEFAULT, PANEL_WIDTH_MAX, PANEL_WIDTH_MIN } from "../model/info.js";
import { PANEL_GROUPS, PANEL_PRIMARY_TABS, isKnownPanelTab, isSecondaryTab, mruSlotTab, panelTabMeta, recordPanelTab } from "../model/panel-nav.js";
import { mountTimeline } from "./timeline.js";
import { LIBRARY_DOC_TYPES, LIBRARY_PART_TYPES, LIBRARY_PLEXUS_TYPES, PARSE_PART_TYPES, isEncryptedUploadUrl, libraryCard, libraryFilterActive, librarySelective, normalizeLibraryFilter, queryTerms } from "../model/library.js";
import { sharedEncThumbs } from "../host/enc-thumbs.js";
import { markTerms } from "../model/pdf-ident.js";
import { rowsSig } from "../model/contents.js";
import { mountContentsTab } from "./contents-tab.js";
import { mergeSemantic } from "../model/semantic.js";
import { PART_LABELS, partSnippet } from "../model/parts-search.js";
import { PDF_TEXT_OPEN_TIP } from "../model/pdf-text-search.js";
import { COLOR_ANCHORS, COLOR_NAMES } from "../model/color.js";
import { CARD_MIME, PARSE_MIME, parseDropPayload } from "../model/drop.js";
import { shortcutString } from "../model/shortcut.js";
import { DEFAULT_BOARD_CARD } from "../model/schema.js";
import { mountLibraryCalendar, syncDayListSections } from "./library-calendar.js";
import { roamLibraryDays } from "../host/library-days.js";
import { timeAgo } from "../model/changes.js";
import { DEFAULT_SORT, metaFilterActive, metaLine, normalizeMetaFilter, normalizeSort, SORTS, sortLabel } from "../model/search-sort.js";
import { minimapSvg } from "./minimap-svg.js";
import { DEFAULT_WINDOW_NOTE, FILTER_DEBOUNCE_MS, browseEmptyText, wantsFilterBrowse } from "../model/filter-browse.js";
import { DEPOT_BUILD } from "../host/build-flavor.js";
import { positiveSearchText, splitImageQuery, withImageKind } from "../model/image-search.js";
import { IMAGE_KINDS, imageKindName } from "../model/image-kinds.js";
import { createPanelGrid } from "./panel-grid.js";
import { beginPanelDrag, blankDragImage, endPanelDrag, panelDrag, panelGrab } from "./panel-drag.js";
import { ADD_ALL_ASK, inHand, LIB_STACK_MAX } from "../model/library-drop.js";
import { createPropsPanel } from "./props-panel.js";
import { createLibraryCovers } from "./library-covers.js";
import { PREVIEW_MAX_AGE } from "../host/library-preview.js";
import { motionAllowed } from "./motion.js";

export { CARD_MIME, parseDropPayload };
const DEBOUNCE_MS = 150;
// R8 LA-c: after a key (one character added or removed) the quiet gap before a library query follows the typing rhythm:
// 1.35 x the longest of the last three gaps between keys, at least DEBOUNCE_MS, at most QUIET_MAX_MS. A gap longer than
// QUIET_MAX_MS is a pause, not rhythm. A paste or a whole new text waits DEBOUNCE_MS.
export const QUIET_MAX_MS = 700;
const QUIET_FACTOR = 1.35;
const NARROW_KINDS = new Set(["page", "daily", "block", "board"]);
// R8 LA-e: while the PDF-text index builds, its notices re-run the search at most once per PDF_REFRESH_GAP_MS, and once
// after the last notice.
const PDF_REFRESH_GAP_MS = 5000;
// R10 Y2: how long one part of a typed search may hold the main thread before the next part waits for a new task.
const SEARCH_SLICE_MS = 12;
const UNDER_PAUSE_MS = 200;
const BROWSE_SORTS = new Set(["edited", "created", "oldest", "title"]);
const LIMIT = 40;
const BOARD_SUGGEST_CAP = 12;
const LIBRARY_NARROW_PX = 360;
// R7 L1-b: picking the active sort again flips it, where a reverse exists.
const SORT_FLIP = Object.freeze({ created: "oldest", oldest: "created" });
const SORT_UP = new Set(["oldest", "title"]);
// R7 L1-c: kinds that show as card cells, and their type icons.
export const NOT_ON_LABEL = "Not on this board";
export const NOT_ON_CLASS = "pxd-panel--not-on";
const CELL_ICONS = Object.freeze({ page: "document", daily: "calendar", block: "paragraph", board: "grid-view", pdf: "manual", image: "media", web: "globe-network", drawing: "draw", shape: "polygon-filter" });
const CELL_LINES = 4;
// R7 L1-f: Show more blocks unfolds this many more top-level blocks of a page or day card.
const CELL_MORE = 10;
// Semantic search waits for a pause in typing; keyword results never wait for it.
export const SEMANTIC_PAUSE_MS = 300;
export const THUMB_PAUSE_MS = 600;
export const SEMANTIC_HINT = "Turn on Roam's semantic search: Settings → Graph → Semantic search";
export const IMAGE_VECTORS_HINT = "Search pictures by what they show: Settings → Plexus Diagram";

function knownSize(item) {
  const w = Number(item?.w);
  const h = Number(item?.h);
  return w > 0 && h > 0 ? { w, h } : null;
}

// R7 Q1: Cmd+P / Ctrl+P is Roam's command palette (and the way to the Plexus Diagram command sheet). The panel keeps
// every other key, so this one combination passes through from its fields and buttons.
const isSpaceKey = (event) => {
  const k = String(event?.key || "");
  return (k === " " || k === "Spacebar") && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
};

export function isRoamPaletteKey(event) {
  return Boolean(event && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && (event.key === "p" || event.key === "P"));
}

export function createPanel({ doc = globalThis.document, root, host, timers, on = {}, width, encThumbs = null } = {}) {
  const listeners = [];
  const listen = (el, type, fn, opts) => {
    el.addEventListener(type, fn, opts);
    listeners.push(() => el.removeEventListener(type, fn, opts));
  };
  // Result rows come and go with every search. Their listeners are released once the row has left the panel.
  const rowOffs = [];
  let rowCap = 128;
  // E6: the row being dragged and the drag it started. A search or day change mid-drag removes the row, but its
  // dragend still arrives, so its listeners stay until the drag ends; dispose ends a drag this panel started.
  let dragRow = null;
  let myDrag = null;
  const listenRow = (el, type, fn, opts) => {
    el.addEventListener(type, fn, opts);
    rowOffs.push({ el, off: () => el.removeEventListener(type, fn, opts), seen: el.isConnected !== false, misses: 0 });
    if (rowOffs.length <= rowCap) return;
    const keep = [];
    for (const entry of rowOffs) {
      if (entry.el === dragRow) { keep.push(entry); continue; }
      if (entry.el.isConnected !== false || root?.contains?.(entry.el)) { entry.seen = true; entry.misses = 0; keep.push(entry); continue; }
      // A row never seen connected may still be under construction: it goes only after two passes.
      if (entry.seen || (entry.misses += 1) >= 2) entry.off();
      else keep.push(entry);
    }
    rowOffs.length = 0;
    rowOffs.push(...keep);
    rowCap = Math.max(128, rowOffs.length * 2);
  };
  const el = (tag, cls, parent, text) => {
    const node = doc.createElement(tag);
    node.className = cls;
    if (text !== undefined) node.textContent = text;
    parent?.append(node);
    return node;
  };

  // E6: a row dragged onto the board: keep what it becomes (title, kind, size, grab point) for the board's card
  // ghost, and hide the native drag image the board replaces. Cleared on dragend (a drop, a cancel, Escape).
  blankDragImage(doc);
  // R7 L1-d: the rows in hand dim while they are away (a picked stack lifts every picked cell).
  let lifted = [];
  const startCardDrag = (event, row, { string = "", title, kind, size = null, count = 1, strings = null, what = "", rows = null, owner = null }) => {
    noteStill();
    const rect = row?.getBoundingClientRect?.() || null;
    dragRow = owner || row || null;
    lifted = (rows || [row]).filter(Boolean);
    for (const r of lifted) r.classList?.add?.("pxd-panel__row--lifted");
    myDrag = beginPanelDrag({
      string,
      title,
      kind,
      size,
      grab: panelGrab({ pointerX: event.clientX, rowLeft: rect?.left, rowWidth: rect?.width }),
      from: rect,
      count,
      strings,
      what,
    });
    const img = blankDragImage(doc);
    try { if (img) event.dataTransfer?.setDragImage?.(img, 0, 0); } catch { /* stub */ }
    armDragFallback();
  };
  // R7 L1-h: dragend goes to the dragged row, and a row removed by a repaint mid-drag never gets it. While a drag
  // from here is live, the document's next dragend, drop or pointerup ends it the same way (a drop only after the
  // board's own drop handler has read the drag).
  let dragFallbackOff = null;
  let dragFallbackTimer = null;
  const dropDragFallback = () => {
    dragFallbackOff?.();
    dragFallbackOff = null;
    if (dragFallbackTimer != null) { try { (doc.defaultView || globalThis).clearTimeout(dragFallbackTimer); } catch { /* gone */ } }
    dragFallbackTimer = null;
  };
  const armDragFallback = () => {
    dropDragFallback();
    const mine = myDrag;
    const finish = () => { if (myDrag === mine) endCardDrag(); };
    const onEnd = (event) => {
      if (event.type !== "drop") { finish(); return; }
      if (dragFallbackTimer != null) return;
      try { dragFallbackTimer = (doc.defaultView || globalThis).setTimeout(() => { dragFallbackTimer = null; finish(); }, 0); } catch { finish(); }
    };
    const types = ["dragend", "drop", "pointerup"];
    for (const type of types) doc.addEventListener(type, onEnd, true);
    dragFallbackOff = () => { for (const type of types) doc.removeEventListener(type, onEnd, true); };
  };
  const endCardDrag = (why = "dragend") => {
    dropDragFallback();
    for (const r of lifted) r.classList?.remove?.("pxd-panel__row--lifted");
    lifted = [];
    dragRow = null;
    const mine = myDrag;
    myDrag = null;
    if (!mine || panelDrag() === mine) endPanelDrag(why === "cancel" ? "cancel" : "dragend");
  };

  const panel = el("aside", "pxd-panel pxd-chrome", root);
  panel.style.display = "none";
  if (Number.isFinite(Number(width))) panel.style.width = `${nextPanelWidth(width, 0)}px`;
  // The minimap steps left of an open panel; the panel itself sits left of the rail (rail.css).
  // R7 L1-b: below LIBRARY_NARROW_PX the type chips show icons only (their names stay as tooltips).
  const publishWidth = (w) => {
    root?.style?.setProperty?.("--pxd-panel-w", `${w}px`);
    panel.classList.toggle("pxd-panel--narrow", Number(w) < LIBRARY_NARROW_PX);
  };
  publishWidth(parseFloat(panel.style.width) || PANEL_WIDTH_DEFAULT);
  const resize = el("div", "pxd-panel__resize", panel);
  resize.title = "Resize";
  let grid = null;
  for (const type of ["pointerdown", "pointerup", "click", "dblclick", "wheel", "keydown", "keyup"]) {
    listen(panel, type, (event) => {
      // The fullscreen editor is a real Roam block. Its keys have to reach Roam (undo, indent).
      if ((type === "keydown" || type === "keyup") && event.target?.closest?.(".pxd-panel__info-mount")) return;
      if ((type === "keydown" || type === "keyup") && isRoamPaletteKey(event)) return;
      event.stopPropagation();
      // Trails controls share this listener so listenersPerBoard does not rise.
      // IMG-1: the kind chips and the Change kind menu use these same listeners (kindClick, kindKey, kindPointerDown).
      if (type === "click") { if (grid?.click(event) || kindClick(event) || pickerClick(event) || libraryClick(event)) return; trailClick(event); changedClick(event); searchClick(event); }
      else if (type === "keyup") underKey(event);
      else if (type === "pointerdown") { kindPointerDown(event); if (pickHold && !(event.target === footAdd || footAdd.contains?.(event.target))) releasePickHold(); trailPointerDown(event); }
      else if (type === "keydown") { releasePickHold(); if (kindKey(event) || pickerKey(event) || filtersKey(event) || libraryEscape(event)) return; trailKey(event); contentsKey(event); }
    });
  }
  let resizing = null;
  listen(resize, "pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const measured = panel.getBoundingClientRect?.().width;
    const styled = parseFloat(panel.style.width);
    resizing = { x: event.clientX, w: measured || styled || PANEL_WIDTH_DEFAULT };
    try { resize.setPointerCapture?.(event.pointerId); } catch { /* no capture */ }
  });
  const clampResizeWidth = (current, delta) => {
    const limit = typeof on.maxWidth === "function" ? Number(on.maxWidth()) : NaN;
    const max = Number.isFinite(limit) && limit > 0
      ? Math.min(PANEL_WIDTH_MAX, Math.max(PANEL_WIDTH_MIN, limit))
      : PANEL_WIDTH_MAX;
    return nextPanelWidth(current, delta, { max });
  };
  listen(resize, "pointermove", (event) => {
    if (!resizing) return;
    const w = clampResizeWidth(resizing.w, resizing.x - event.clientX);
    panel.style.width = `${w}px`;
    publishWidth(w);
    grid?.relayout();
  });
  listen(resize, "pointerup", (event) => {
    if (!resizing) return;
    const next = clampResizeWidth(resizing.w, resizing.x - event.clientX);
    resizing = null;
    panel.style.width = `${next}px`;
    publishWidth(next);
    grid?.relayout();
    on.rememberWidth?.(next);
  });
  const head = el("div", "pxd-panel__head", panel);
  const tabs = el("div", "pxd-panel__tabs", head);
  const tabButtons = {};
  const primaryTabBtn = ({ id, label, icon }, on) => {
    const b = el("button", `pxd-btn pxd-panel__tab pxd-panel__tab--primary${on ? " pxd-panel__tab--on" : ""}`, tabs);
    b.type = "button";
    b.title = label;
    b.setAttribute("aria-label", label);
    b.dataset.tab = id;
    b.setAttribute("data-tab", id);
    const i = el("span", `bp3-icon bp3-icon-${icon}`, b);
    i.setAttribute("aria-hidden", "true");
    el("span", "pxd-panel__tab-label", b, label);
    tabButtons[id] = b;
    return b;
  };
  for (const def of PANEL_PRIMARY_TABS) primaryTabBtn(def, def.id === "search");

  const mruWrap = el("div", "pxd-panel__mru", tabs);
  const mruBtn = el("button", "pxd-btn pxd-panel__mru-btn", mruWrap);
  mruBtn.type = "button";
  const mruIcon = el("span", "bp3-icon bp3-icon-list", mruBtn);
  mruIcon.setAttribute("aria-hidden", "true");
  const mruLabel = el("span", "pxd-panel__tab-label", mruBtn, "Contents");
  const pickerBtn = el("button", "pxd-btn pxd-panel__picker-btn", mruWrap);
  pickerBtn.type = "button";
  pickerBtn.title = "More tools";
  pickerBtn.setAttribute("aria-label", "More tools");
  pickerBtn.setAttribute("aria-haspopup", "menu");
  pickerBtn.setAttribute("aria-expanded", "false");
  el("span", "bp3-icon bp3-icon-caret-down", pickerBtn).setAttribute("aria-hidden", "true");

  // Mount pickerPop directly on panel (not head) so 100% height bounds to the panel on short inline boards.
  const pickerPop = el("div", "pxd-panel__picker-pop", panel);
  pickerPop.style.display = "none";
  pickerPop.setAttribute("role", "menu");
  pickerPop.setAttribute("aria-label", "Panel tools");
  const pickerItems = [];
  for (const group of PANEL_GROUPS) {
    el("div", "pxd-panel__picker-group", pickerPop, group.label);
    for (const def of group.tabs) {
      const b = el("button", "pxd-panel__tab pxd-panel__picker-item", pickerPop);
      b.type = "button";
      b.title = def.label;
      b.setAttribute("role", "menuitemradio");
      b.setAttribute("aria-checked", "false");
      b.setAttribute("aria-label", def.label);
      b.dataset.tab = def.id;
      b.setAttribute("data-tab", def.id);
      const ic = el("span", `bp3-icon bp3-icon-${def.icon} pxd-panel__picker-icon`, b);
      ic.setAttribute("aria-hidden", "true");
      const textCol = el("span", "pxd-panel__picker-text", b);
      el("span", "pxd-panel__picker-title", textCol, def.label);
      if (def.desc) el("span", "pxd-panel__picker-desc", textCol, def.desc);
      const check = el("span", "pxd-panel__picker-check", b, "✓");
      check.setAttribute("aria-hidden", "true");
      tabButtons[def.id] = b;
      pickerItems.push(b);
    }
  }
  let previousOpenedTabs = [];
  const pickerOpen = () => pickerPop.style.display !== "none";
  // R7 L1-h: an open popover lifts the panel above the palette. The state sits on the panel: a class change on the board
  // root can restyle every card when another extension's attribute selectors match the root.
  const syncRootPop = () => {
    let other = false;
    try { other = typesOpen() || sortPop.style.display !== "none" || moreOpen() || filtersOpen(); } catch { other = false; }
    panel.classList.toggle("pxd-panel--pop-open", pickerOpen() || other);
  };
  let pickerOutsideOff = null;
  const stopPickerOutside = () => {
    if (pickerOutsideOff) { pickerOutsideOff(); pickerOutsideOff = null; }
  };
  const onPickerOutside = (event) => {
    if (!pickerOpen()) { stopPickerOutside(); return; }
    const u = event.target;
    const inside = (n) => u && (n === u || n.contains?.(u));
    if (inside(pickerPop) || inside(pickerBtn) || inside(mruBtn)) return;
    setPickerOpen(false);
  };
  const setPickerOpen = (open) => {
    const next = Boolean(open);
    if (next) {
      try { setTypesOpen(false); } catch { /* not built yet */ }
      try { setPopsOpen(null); } catch { /* not built yet */ }
      const headH = Number(head.getBoundingClientRect?.().height) || 0;
      if (headH > 0) panel.style.setProperty?.("--pxd-panel-head-h", `${Math.ceil(headH)}px`);
      if (!pickerOutsideOff && doc?.addEventListener) {
        doc.addEventListener("pointerdown", onPickerOutside, true);
        doc.addEventListener("click", onPickerOutside, true);
        pickerOutsideOff = () => {
          doc.removeEventListener("pointerdown", onPickerOutside, true);
          doc.removeEventListener("click", onPickerOutside, true);
        };
      }
    } else {
      stopPickerOutside();
    }
    pickerPop.style.display = next ? "" : "none";
    pickerPop.classList.toggle("pxd-panel__picker-pop--open", next);
    pickerBtn.setAttribute("aria-expanded", next ? "true" : "false");
    syncRootPop();
  };
  const pickerClick = (event) => {
    const b = event.target?.closest?.(".pxd-panel__picker-item");
    const name = b?.dataset?.tab;
    if (name && pickerPop.contains?.(b) && Object.prototype.hasOwnProperty.call(tabButtons, name)) {
      setTab(name);
      return true;
    }
    return false;
  };
  const paintNav = (active) => {
    for (const [name, b] of Object.entries(tabButtons)) {
      const on = active === name;
      b.classList.toggle("pxd-panel__tab--on", on);
      if (b.getAttribute("role") === "menuitemradio") b.setAttribute("aria-checked", on ? "true" : "false");
    }
    const slotId = mruSlotTab(previousOpenedTabs, active);
    const meta = panelTabMeta(slotId) || { id: "outline", label: "Contents", icon: "list" };
    const slotOn = isSecondaryTab(active);
    mruBtn.dataset.mruTab = meta.id;
    mruBtn.setAttribute("data-mru-tab", meta.id);
    mruBtn.title = meta.label;
    mruBtn.setAttribute("aria-label", meta.label);
    mruIcon.className = `bp3-icon bp3-icon-${meta.icon}`;
    mruLabel.textContent = meta.label;
    mruBtn.classList.toggle("pxd-panel__mru-btn--on", slotOn);
    mruWrap.classList.toggle("pxd-panel__mru--on", slotOn);
  };
  const pickerKey = (event) => {
    if (!pickerOpen()) return false;
    const inPicker = event.target === pickerBtn || pickerBtn.contains?.(event.target)
      || pickerPop.contains?.(event.target)
      || event.target === mruBtn || mruBtn.contains?.(event.target);
    if (!inPicker) return false;
    if (event.key === "Escape") {
      event.preventDefault?.();
      event.stopPropagation?.();
      setPickerOpen(false);
      try { pickerBtn.focus?.({ preventScroll: true }); } catch { pickerBtn.focus?.(); }
      return true;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
      event.preventDefault?.();
      event.stopPropagation?.();
      if (!pickerItems.length) return true;
      const idx = pickerItems.indexOf(doc.activeElement);
      let nextIdx = 0;
      if (event.key === "ArrowDown") nextIdx = idx < 0 ? 0 : (idx + 1) % pickerItems.length;
      else if (event.key === "ArrowUp") nextIdx = idx < 0 ? pickerItems.length - 1 : (idx - 1 + pickerItems.length) % pickerItems.length;
      else if (event.key === "End") nextIdx = pickerItems.length - 1;
      try { pickerItems[nextIdx].focus?.({ preventScroll: true }); } catch { pickerItems[nextIdx].focus?.(); }
      return true;
    }
    return false;
  };
  paintNav("search");
  const closeBtn = el("button", "pxd-btn pxd-iconbtn pxd-panel__close", head);
  closeBtn.type = "button";
  closeBtn.title = "Close";
  closeBtn.setAttribute("aria-label", "Close");
  el("span", "bp3-icon bp3-icon-small-cross", closeBtn).setAttribute("aria-hidden", "true");
  // R7 L1-b: Cards | Calendar at the top of the Library and Calendar tabs.
  const seg = el("div", "pxd-panel__seg", panel);
  seg.setAttribute("role", "group");
  seg.setAttribute("aria-label", "Library view");
  const segBtns = new Map();
  for (const [id, label] of [["search", "Cards"], ["journal", "Calendar"]]) {
    const b = el("button", "pxd-btn pxd-panel__seg-btn", seg, label);
    b.type = "button";
    b.setAttribute("aria-label", label);
    b.dataset.seg = id;
    b.setAttribute("data-seg", id);
    b.setAttribute("aria-pressed", "false");
    segBtns.set(id, b);
  }
  const paintSeg = () => {
    const shown = tab === "search" || tab === "journal";
    seg.style.display = shown ? "" : "none";
    for (const [id, b] of segBtns) {
      b.classList.toggle("pxd-panel__seg-btn--on", id === tab);
      b.setAttribute("aria-pressed", id === tab ? "true" : "false");
    }
  };
  const searchPane = el("div", "pxd-panel__pane pxd-panel__pane--search", panel);
  const relatedPane = el("div", "pxd-panel__pane pxd-panel__pane--related", panel);
  relatedPane.style.display = "none";
  const stylePane = el("div", "pxd-panel__pane pxd-panel__pane--style", panel);
  stylePane.style.display = "none";
  let stylePanel = null;
  let lastStyleState = null;
  const ensureStylePanel = () => {
    if (!stylePanel) stylePanel = createPropsPanel({ doc, root, container: stylePane, embedded: true, on: on.style || {} });
    return stylePanel;
  };
  const input = el("input", "pxd-input pxd-panel__input", searchPane);
  input.type = "text";
  input.setAttribute("aria-label", "Search the library");
  input.placeholder = "Search the library…";
  input.setAttribute("placeholder", "Search the library…");
  const filters = el("div", "pxd-panel__filters", searchPane);
  const typeBtn = el("button", "pxd-btn pxd-panel__type-btn", filters, "All");
  typeBtn.type = "button";
  typeBtn.setAttribute("aria-label", "Filter card type");
  typeBtn.setAttribute("aria-haspopup", "true");
  typeBtn.setAttribute("aria-expanded", "false");
  const typePop = el("div", "pxd-panel__type-pop", filters);
  typePop.style.display = "none";
  typePop.setAttribute("role", "group");
  typePop.setAttribute("aria-label", "Card types");
  const typeLabels = {
    page: "Page", block: "Block", board: "Board", daily: "Daily", pdf: "PDF", image: "Image", web: "Web link",
    paragraph: "Paragraph", table: "Table", figure: "Figure", caption: "Caption", heading: "Heading", formula: "Formula", region: "Region", pin: "Pin",
    drawing: "Drawing", shape: "Shape",
  };
  const ALL_TYPES = [...LIBRARY_DOC_TYPES, ...LIBRARY_PART_TYPES];
  const typeBoxes = new Map();
  let swatches = null;
  let paintChips = null;
  // IMG-1: repaints the picture kind chips (set once the chip row exists).
  let paintKinds = null;
  let paintFilterCount = null;
  let checked = new Set(ALL_TYPES);
  // R9 B2: the roam-plexus picks (drawing, shape) live apart from `checked`, so they never reach the host's filter.
  // Empty with every base type on is All. pxHeld: the picks stand alone while roam-plexus is away, so All shows in
  // memory (not saved) until it is back.
  let pxChecked = new Set();
  let pxHeld = false;
  const pxReady = () => {
    try { return Boolean(on.plexus) && on.plexus.available?.() === true; } catch { return false; }
  };
  try {
    const saved = on.loadTypes?.();
    if (Array.isArray(saved)) {
      checked = new Set(saved.filter((t) => ALL_TYPES.includes(t)));
      pxChecked = new Set(saved.filter((t) => LIBRARY_PLEXUS_TYPES.includes(t)));
      if (checked.size === ALL_TYPES.length) pxChecked = new Set();
    }
    // R7 L1-b: a stored empty list (the old menu's Hide all) would open a blank library with no chip lit; open on All.
    if (checked.size === 0 && pxChecked.size === 0) checked = new Set(ALL_TYPES);
  } catch { /* default: every type */ }
  const holdPlexus = () => {
    const ready = pxReady();
    if (!ready && checked.size === 0 && pxChecked.size > 0) { checked = new Set(ALL_TYPES); pxHeld = true; }
    else if (ready && pxHeld) { checked = new Set(); pxHeld = false; }
  };
  holdPlexus();
  // The roam-plexus kinds this search shows: both under All, else the picks; none while roam-plexus is away.
  const pxKinds = () => {
    if (!pxReady() || pxHeld) return [];
    if (checked.size === ALL_TYPES.length && (pxChecked.size === 0 || pxChecked.size === LIBRARY_PLEXUS_TYPES.length)) return [...LIBRARY_PLEXUS_TYPES];
    return LIBRARY_PLEXUS_TYPES.filter((t) => pxChecked.has(t));
  };
  const typeBulk = el("div", "pxd-panel__type-bulk", typePop);
  const showAll = el("button", "pxd-btn pxd-panel__type-all", typeBulk, "Show all");
  showAll.type = "button";
  showAll.setAttribute("aria-label", "Show all");
  const hideAll = el("button", "pxd-btn pxd-panel__type-none", typeBulk, "Hide all");
  hideAll.type = "button";
  hideAll.setAttribute("aria-label", "Hide all");
  const pxTypeNodes = [];
  for (const [title, list] of [["Documents", LIBRARY_DOC_TYPES], ["Inside PDFs", LIBRARY_PART_TYPES], ["roam-plexus", LIBRARY_PLEXUS_TYPES]]) {
    const head = el("div", "pxd-panel__type-group", typePop, title);
    if (list === LIBRARY_PLEXUS_TYPES) pxTypeNodes.push(head);
    for (const value of list) {
      const line = el("label", "pxd-panel__type-row", typePop);
      if (list === LIBRARY_PLEXUS_TYPES) pxTypeNodes.push(line);
      line.dataset.type = value;
      const box = el("input", "pxd-panel__type-box", line);
      box.type = "checkbox";
      box.dataset.type = value;
      box.setAttribute("data-type", value);
      box.setAttribute("aria-label", typeLabels[value]);
      line.append(typeLabels[value]);
      typeBoxes.set(value, box);
    }
  }
  const paintTypes = () => {
    const shownPx = new Set(pxKinds());
    for (const [value, box] of typeBoxes) box.checked = LIBRARY_PLEXUS_TYPES.includes(value) ? shownPx.has(value) : checked.has(value);
    const ready = pxReady() && !pxHeld;
    for (const node of pxTypeNodes) node.style.display = ready ? "" : "none";
    const n = checked.size + (ready ? pxChecked.size : 0);
    const all = checked.size === ALL_TYPES.length && (!ready || pxChecked.size === 0 || pxChecked.size === LIBRARY_PLEXUS_TYPES.length);
    typeBtn.textContent = all ? "All" : n === 0 ? "None" : `${n} ${n === 1 ? "type" : "types"}`;
    if (swatches) swatches.style.display = typeof on.searchImages === "function" && (checked.has("image") || checked.has("figure")) ? "" : "none";
    paintChips?.();
  };
  paintTypes();
  const setTypesOpen = (open) => {
    if (open) {
      try { setPopsOpen(null); } catch { /* popovers not built yet */ }
      setPickerOpen(false);
    }
    typePop.style.display = open ? "" : "none";
    // The panel is its own stacking context, under the palette: lift it while the list is open.
    syncRootPop();
    typeBtn.setAttribute("aria-expanded", open ? "true" : "false");
  };
  const typesOpen = () => typePop.style.display !== "none";
  // Sort (one quiet control beside the types) and the Roam-powered filters (More). Both are popovers like the types list.
  let sort = DEFAULT_SORT;
  try { sort = normalizeSort(on.loadSort?.()); } catch { /* default */ }
  const sortBtn = el("button", "pxd-btn pxd-panel__sort-btn", filters, sortLabel(sort));
  sortBtn.type = "button";
  sortBtn.setAttribute("aria-label", "Sort results");
  sortBtn.setAttribute("aria-haspopup", "true");
  sortBtn.setAttribute("aria-expanded", "false");
  const sortPop = el("div", "pxd-panel__type-pop pxd-panel__sort-pop", filters);
  sortPop.style.display = "none";
  sortPop.setAttribute("role", "menu");
  sortPop.setAttribute("aria-label", "Sort by");
  const sortItems = new Map();
  el("div", "pxd-panel__sort-head", sortPop, "Sort by");
  for (const item of SORTS) {
    const b = el("button", "pxd-panel__sort-item", sortPop, item.label);
    b.type = "button";
    b.setAttribute("role", "menuitemradio");
    b.setAttribute("aria-label", item.label);
    b.setAttribute("data-sort", item.id);
    b.dataset.sort = item.id;
    sortItems.set(item.id, b);
  }
  const paintSort = () => {
    sortBtn.textContent = sortLabel(sort);
    sortBtn.classList.toggle("pxd-panel__sort-btn--on", sort !== DEFAULT_SORT);
    for (const [id, b] of sortItems) {
      b.setAttribute("aria-checked", id === sort ? "true" : "false");
      b.classList.toggle("pxd-panel__sort-item--on", id === sort);
      b.dataset.arrow = id === sort && id !== DEFAULT_SORT ? (SORT_UP.has(id) ? "↑" : "↓") : "";
      b.setAttribute("data-arrow", b.dataset.arrow);
    }
  };
  paintSort();
  const moreBtn = el("button", "pxd-btn pxd-panel__more-btn", filters, "More");
  moreBtn.type = "button";
  moreBtn.setAttribute("aria-label", "More filters");
  moreBtn.setAttribute("aria-haspopup", "true");
  moreBtn.setAttribute("aria-expanded", "false");
  const gridBtn = el("button", "pxd-btn pxd-panel__grid-btn", filters);
  gridBtn.type = "button";
  gridBtn.style.display = "none";
  gridBtn.setAttribute("aria-label", "Show as grid");
  gridBtn.setAttribute("title", "Show as grid");
  const gridIcon = el("span", "bp3-icon bp3-icon-grid-view", gridBtn);
  gridIcon.setAttribute("aria-hidden", "true");
  const morePop = el("div", "pxd-panel__type-pop pxd-panel__more-pop", filters);
  morePop.style.display = "none";
  morePop.setAttribute("role", "group");
  morePop.setAttribute("aria-label", "More filters");
  const field = (label, control, parent = morePop) => {
    const line = el("label", "pxd-panel__more-row", parent);
    el("span", "pxd-panel__more-label", line, label);
    line.append(control);
    return line;
  };
  const choose = (aria) => {
    const sel = el("select", "pxd-panel__more-select", null);
    sel.setAttribute("aria-label", aria);
    return sel;
  };
  const createdBySel = choose("Created by");
  const editedBySel = choose("Edited by");
  const fillUsers = (sel, names) => {
    sel.replaceChildren();
    for (const name of ["", ...names]) {
      const o = el("option", "", sel, name || "Anyone");
      o.value = name;
      o.setAttribute("value", name);
    }
  };
  fillUsers(createdBySel, []);
  fillUsers(editedBySel, []);
  field("Created by", createdBySel);
  field("Edited by", editedBySel);
  const dayModeSel = choose("Days count from");
  for (const [v, t] of [["edited", "Edited"], ["created", "Created"]]) {
    const o = el("option", "", dayModeSel, t);
    o.value = v;
    o.setAttribute("value", v);
  }
  field("Days box counts", dayModeSel);
  const underInput = el("input", "pxd-panel__more-under", null);
  underInput.type = "text";
  underInput.placeholder = "Page title";
  underInput.setAttribute("placeholder", "Page title");
  underInput.setAttribute("aria-label", "Under page");
  underInput.setAttribute("list", "pxd-panel-under-pages");
  field("Under page", underInput);
  const underList = el("datalist", "pxd-panel__more-pages", morePop);
  underList.id = "pxd-panel-under-pages";
  const check = (label, aria) => {
    const line = el("label", "pxd-panel__more-check", morePop);
    const box = el("input", "pxd-panel__more-box", line);
    box.type = "checkbox";
    box.setAttribute("aria-label", aria);
    line.append(label);
    return box;
  };
  const refsBox = check("Has linked references", "Has linked references");
  const childrenBox = check("Has children", "Has children");
  const parsedBox = check("Parsed PDFs only", "Parsed PDFs only");
  const highlightsBox = check("PDFs with highlights", "PDFs with highlights");
  const thisBoardBox = check("On this board", "On this board");
  const moreOpen = () => morePop.style.display !== "none";
  let usersLoaded = false;
  const loadUsers = () => {
    if (usersLoaded) return;
    usersLoaded = true;
    let names = [];
    try { names = on.userNames?.() || host?.userNames?.() || []; } catch { names = []; }
    const keep = [createdBySel.value, editedBySel.value];
    fillUsers(createdBySel, names);
    fillUsers(editedBySel, names);
    createdBySel.value = keep[0];
    editedBySel.value = keep[1];
  };
  const readMeta = () => normalizeMetaFilter({
    createdBy: createdBySel.value,
    editedBy: editedBySel.value,
    dayMode: dayModeSel.value,
    refs: refsBox.checked,
    children: childrenBox.checked,
    under: underInput.value,
    parsed: parsedBox.checked,
    highlights: highlightsBox.checked,
    thisBoard: thisBoardBox.checked,
  });
  const paintMore = () => {
    const n = [createdBySel.value, editedBySel.value, underInput.value.trim(), dayModeSel.value === "created" && Number(daysInput.value) > 0, refsBox.checked, childrenBox.checked, parsedBox.checked, highlightsBox.checked, thisBoardBox.checked].filter(Boolean).length + (orphanBox.checked ? 1 : 0);
    const label = n ? `More · ${n}` : "More";
    if (moreBtn.textContent !== label) moreBtn.textContent = label;
    moreBtn.classList.toggle("pxd-panel__more-btn--on", n > 0);
    paintFilterCount?.(n);
  };
  const setPopsOpen = (which) => {
    if (which != null) setPickerOpen(false);
    sortPop.style.display = which === "sort" ? "" : "none";
    sortBtn.setAttribute("aria-expanded", which === "sort" ? "true" : "false");
    morePop.style.display = which === "more" ? "" : "none";
    moreBtn.setAttribute("aria-expanded", which === "more" ? "true" : "false");
    if (which === "more") loadUsers();
    syncRootPop();
  };
  const filterRow = el("div", "pxd-panel__filters-row", filters);
  const tagInput = el("input", "pxd-panel__tag", filterRow);
  tagInput.type = "text";
  tagInput.placeholder = "#tag";
  tagInput.setAttribute("placeholder", "#tag");
  tagInput.setAttribute("aria-label", "Tag");
  const daysInput = el("input", "pxd-panel__days", filterRow);
  daysInput.type = "number";
  daysInput.min = "0";
  daysInput.placeholder = "days";
  daysInput.setAttribute("placeholder", "days");
  daysInput.setAttribute("aria-label", "Edited in the last N days");
  const pagesInput = el("input", "pxd-panel__pages", filterRow);
  pagesInput.type = "text";
  pagesInput.placeholder = "p. 3-8";
  pagesInput.setAttribute("placeholder", "p. 3-8");
  pagesInput.setAttribute("aria-label", "Page range, PDF parts only");
  const orphanLabel = el("label", "pxd-panel__orphan", filters);
  const orphanBox = el("input", "pxd-panel__orphan-box", orphanLabel);
  orphanBox.type = "checkbox";
  orphanBox.setAttribute("aria-label", "Not on any board");
  orphanLabel.append("Not on any board");
  const meaningLabel = el("label", "pxd-panel__meaning", filterRow);
  meaningLabel.title = "Also find notes by meaning (Roam semantic search)";
  const meaningBox = el("input", "pxd-panel__meaning-box", meaningLabel);
  meaningBox.type = "checkbox";
  meaningBox.setAttribute("aria-label", "Meaning");
  meaningBox.checked = (() => { try { return on.loadMeaning?.() !== false; } catch { return true; } })();
  meaningLabel.append("Meaning");
  const semanticOn = () => { try { return on.semantic?.enabled?.() === true; } catch { return false; } };
  const paintMeaning = () => { meaningLabel.style.display = semanticOn() ? "" : "none"; };
  paintMeaning();
  swatches = el("div", "pxd-panel__swatches", searchPane);
  swatches.style.display = "none";
  swatches.setAttribute("role", "group");
  swatches.setAttribute("aria-label", "Search images by colour");
  const swatchBtns = new Map();
  for (const name of COLOR_NAMES) {
    const b = el("button", "pxd-panel__swatch", swatches);
    b.type = "button";
    b.dataset.color = name;
    b.setAttribute("data-color", name);
    b.setAttribute("aria-label", name);
    b.setAttribute("aria-pressed", "false");
    b.setAttribute("title", name);
    b.style.background = COLOR_ANCHORS[name].hex;
    swatchBtns.set(name, b);
  }
  // R7 L1-b: the library head. One row of type chips, Cards | List, and one Filters button that holds every filter
  // there was (types in detail, sort, more, tag, days, pages, meaning, colour). Nothing is removed, only put away.
  const libBar = el("div", "pxd-panel__libbar", null);
  searchPane.insertBefore(libBar, filters);
  const chipRow = el("div", "pxd-panel__chips", libBar);
  chipRow.setAttribute("role", "group");
  chipRow.setAttribute("aria-label", "Show");
  const CHIP_TYPES = {
    pages: ["page"],
    blocks: ["block"],
    days: ["daily"],
    pdfs: ["pdf", ...LIBRARY_PART_TYPES.filter((t) => t !== "figure")],
    pictures: ["image", "figure"],
    boards: ["board"],
  };
  const PX_CHIPS = { drawings: "drawing", shapes: "shape" };
  const chipBtns = new Map();
  const makeChip = (id, label, icon, before = null) => {
    const b = el("button", "pxd-btn pxd-panel__chip", null);
    b.type = "button";
    b.setAttribute("aria-label", label);
    // R9 B2: the chip's words live in TIP_TEXT (tooltip-text.js); the board's tooltip shows them, not a native title.
    b.setAttribute("data-tip", `library.chip.${id}`);
    el("span", `bp3-icon bp3-icon-${icon} pxd-panel__chip-icon`, b).setAttribute("aria-hidden", "true");
    el("span", "pxd-panel__chip-label", b, label);
    b.dataset.chip = id;
    b.setAttribute("data-chip", id);
    b.setAttribute("aria-pressed", "false");
    if (before) chipRow.insertBefore(b, before);
    else chipRow.append(b);
    chipBtns.set(id, b);
    return b;
  };
  for (const [id, label, icon] of [["all", "All", "layers"], ["pages", "Pages", "document"], ["blocks", "Blocks", "paragraph"], ["days", "Days", "calendar"], ["pdfs", "PDFs", "manual"], ["pictures", "Pictures", "media"], ["boards", "Boards", "grid-view"]]) makeChip(id, label, icon);
  const pxShown = () => pxReady() && !pxHeld;
  const allTypesOn = () => checked.size === ALL_TYPES.length
    && (!pxShown() || pxChecked.size === 0 || pxChecked.size === LIBRARY_PLEXUS_TYPES.length);
  const noTypes = () => checked.size === 0 && pxChecked.size === 0;
  const chipTypes = (id) => (CHIP_TYPES[id] || []).filter((t) => ALL_TYPES.includes(t));
  const chipOn = (id) => !allTypesOn() && (PX_CHIPS[id] ? pxChecked.has(PX_CHIPS[id]) : chipTypes(id).some((t) => checked.has(t)));
  paintChips = () => {
    for (const [id, b] of chipBtns) {
      const lit = id === "all" ? allTypesOn() : chipOn(id);
      b.classList.toggle("pxd-panel__chip--on", lit);
      b.setAttribute("aria-pressed", lit ? "true" : "false");
    }
    const all = chipBtns.get("all");
    if (pxShown()) all?.setAttribute("data-tip-state", "plexus");
    else all?.removeAttribute("data-tip-state");
    paintKinds?.();
  };
  // All shows every type. A chip from All shows only that kind; more chips add kinds; the last one off is All again.
  const pickChip = (id) => {
    const px = PX_CHIPS[id];
    if (id === "all") { checked = new Set(ALL_TYPES); pxChecked = new Set(); }
    else if (allTypesOn() || noTypes()) {
      checked = px ? new Set() : new Set(chipTypes(id));
      // While roam-plexus is away its picks are kept as they are.
      pxChecked = px ? new Set([px]) : (pxShown() ? new Set() : pxChecked);
    } else if (chipOn(id)) {
      if (px) pxChecked.delete(px);
      else for (const t of chipTypes(id)) checked.delete(t);
      if (noTypes()) checked = new Set(ALL_TYPES);
    } else if (px) pxChecked.add(px);
    else for (const t of chipTypes(id)) checked.add(t);
    changeTypes();
  };
  // IMG-1: picture kinds. While Pictures is on, a row of kind chips (All plus each kind with pictures, with counts)
  // narrows the pictures by toggling a kind:<id> token in the search text, like the colour swatches. Every picture row
  // carries a quiet kind pill and a Change kind button; the menu it opens sets the kind by hand (on.setImageKind).
  const kindRow = el("div", "pxd-panel__kinds", null);
  kindRow.setAttribute("role", "group");
  kindRow.setAttribute("aria-label", "Picture kind");
  kindRow.style.display = "none";
  searchPane.insertBefore(kindRow, filters);
  let kindSig = "";
  const activeKind = () => splitImageQuery(input.value).kind || "";
  paintKinds = () => {
    const can = typeof on.searchImages === "function" && typeof on.imageKindCounts === "function";
    const active = activeKind();
    let counts = {};
    if (can) { try { counts = on.imageKindCounts() || {}; } catch { counts = {}; } }
    const shown = IMAGE_KINDS.filter((k) => Number(counts[k.id]) > 0 || k.id === active);
    const show = can && (chipOn("pictures") || Boolean(active)) && shown.length > 0;
    if (kindRow.style.display !== (show ? "" : "none")) kindRow.style.display = show ? "" : "none";
    if (!show) return;
    const sig = `${active}|${shown.map((k) => `${k.id}:${Number(counts[k.id]) || 0}`).join(",")}`;
    if (sig === kindSig) return;
    kindSig = sig;
    kindRow.replaceChildren();
    const chip = (id, label, n) => {
      const b = el("button", `pxd-btn pxd-panel__kind-chip${active === id ? " pxd-panel__kind-chip--on" : ""}`, kindRow);
      b.type = "button";
      b.dataset.kind = id;
      b.setAttribute("data-kind", id);
      b.setAttribute("aria-pressed", active === id ? "true" : "false");
      b.setAttribute("aria-label", n ? `${label}, ${n}` : label);
      b.setAttribute("data-tip", id ? "panel.kind.chip" : "panel.kind.all");
      el("span", "pxd-panel__kind-label", b, label);
      if (n) el("span", "pxd-panel__kind-count", b, String(n));
    };
    chip("", "All", 0);
    for (const k of shown) chip(k.id, k.label, Number(counts[k.id]) || 0);
  };
  const kindMenu = el("div", "pxd-panel__kind-menu", panel);
  kindMenu.style.display = "none";
  kindMenu.setAttribute("role", "menu");
  kindMenu.setAttribute("aria-label", "Picture kind");
  let kindMenuFor = null;
  const kindMenuOpen = () => kindMenu.style.display !== "none";
  const closeKindMenu = ({ focus = false } = {}) => {
    if (!kindMenuOpen()) return;
    const from = kindMenuFor;
    kindMenu.style.display = "none";
    kindMenu.replaceChildren();
    kindMenuFor = null;
    from?.setAttribute?.("aria-expanded", "false");
    if (focus && from?.isConnected !== false) { try { from.focus?.({ preventScroll: true }); } catch { from.focus?.(); } }
  };
  const openKindMenu = (btn) => {
    const key = btn?.getAttribute?.("data-kind-key") || "";
    if (!key || typeof on.setImageKind !== "function") return;
    if (kindMenuFor === btn && kindMenuOpen()) { closeKindMenu({ focus: true }); return; }
    if (kindMenuFor && kindMenuFor !== btn) kindMenuFor.setAttribute?.("aria-expanded", "false");
    kindMenu.replaceChildren();
    kindMenuFor = btn;
    btn.setAttribute("aria-expanded", "true");
    const hand = btn.getAttribute("data-kind-hand") || "";
    const item = (id, label) => {
      const b = el("button", "pxd-panel__kind-item", kindMenu, label);
      b.type = "button";
      b.setAttribute("role", "menuitemradio");
      b.setAttribute("aria-checked", hand === id ? "true" : "false");
      b.setAttribute("aria-label", label);
      b.dataset.setKind = id;
      b.setAttribute("data-set-kind", id);
      return b;
    };
    el("div", "pxd-panel__kind-head", kindMenu, "Kind");
    const first = item("", "Auto (clear)");
    for (const k of IMAGE_KINDS) item(k.id, imageKindName(k.id));
    kindMenu.style.maxHeight = "";
    kindMenu.style.display = "";
    const pr = panel.getBoundingClientRect?.() || null;
    const br = btn.getBoundingClientRect?.() || null;
    if (pr && br) {
      const mr = kindMenu.getBoundingClientRect?.() || null;
      const menuW = mr && mr.width > 20 ? mr.width : 148;
      const rawMenuH = mr && mr.height > 20 ? mr.height : 280;
      const win = doc?.defaultView || globalThis;
      const winW = Number(win?.innerWidth) || 0;
      const winH = Number(win?.innerHeight) || 0;
      const availRight = winW > 0 ? Math.min(pr.right, winW - 8) : pr.right;
      const availBottom = winH > 0 ? Math.min(pr.bottom, winH - 8) : pr.bottom;
      const availTop = winH > 0 ? Math.max(pr.top, 8) : pr.top;
      const maxH = Math.max(80, Math.floor(availBottom - availTop - 8));
      kindMenu.style.maxHeight = `${maxH}px`;
      const menuH = Math.min(rawMenuH, maxH);
      const minTop = Math.max(4, Math.round(availTop - pr.top));
      const maxTop = Math.max(minTop, Math.round(availBottom - pr.top - menuH));
      const maxLeft = Math.max(4, Math.round(availRight - pr.left - menuW - 4));
      kindMenu.style.left = `${Math.max(4, Math.min(maxLeft, Math.round(br.left - pr.left - menuW + (br.width || 24))))}px`;
      const below = Math.round(br.bottom - pr.top + 2);
      const above = Math.round(br.top - pr.top - menuH - 2);
      const fitsBelow = below + menuH <= Math.round(availBottom - pr.top);
      const top = fitsBelow ? Math.max(minTop, below) : (above >= minTop ? above : Math.max(minTop, Math.min(maxTop, below)));
      kindMenu.style.top = `${top}px`;
    }
    try { first.focus?.({ preventScroll: true }); } catch { first.focus?.(); }
  };
  const setKindOf = async (key, kind) => {
    let ok = false;
    try { ok = (await Promise.resolve(on.setImageKind(key, kind))) !== false; } catch { ok = false; }
    if (!ok || !api.isOpen()) return;
    kindSig = "";
    paintKinds();
    if (tab === "search") searchNow();
  };
  // The panel's click listener: kind chips and menu items.
  const kindClick = (event) => {
    const t = event.target;
    const pick = t?.closest?.(".pxd-panel__kind-item");
    if (pick && kindMenu.contains?.(pick)) {
      const key = kindMenuFor?.getAttribute?.("data-kind-key") || "";
      const kind = pick.getAttribute("data-set-kind") || "";
      closeKindMenu({ focus: true });
      if (key) void setKindOf(key, kind);
      return true;
    }
    const chip = t?.closest?.(".pxd-panel__kind-chip");
    if (chip && kindRow.contains?.(chip)) {
      const kind = chip.getAttribute("data-kind") || "";
      input.value = withImageKind(input.value, kind === activeKind() ? "" : kind);
      if (like) { like = null; paintLike(); }
      if (related) { related = null; paintRelated(); }
      paintSwatches();
      paintKinds();
      searchNow();
      return true;
    }
    return false;
  };
  // Escape closes the menu; arrows walk its items.
  const kindKey = (event) => {
    if (!kindMenuOpen()) return false;
    const k = String(event.key || "");
    if (k === "Escape") { event.preventDefault?.(); closeKindMenu({ focus: true }); return true; }
    if (k !== "ArrowDown" && k !== "ArrowUp") return false;
    const items = [...kindMenu.querySelectorAll(".pxd-panel__kind-item")];
    if (!items.length) return false;
    const at = items.indexOf(doc.activeElement);
    const next = items[(at + (k === "ArrowDown" ? 1 : -1) + items.length) % items.length];
    event.preventDefault?.();
    try { next.focus?.({ preventScroll: true }); } catch { next.focus?.(); }
    return true;
  };
  const kindPointerDown = (event) => {
    if (!kindMenuOpen()) return;
    const t = event.target;
    if (kindMenu.contains?.(t) || t?.closest?.(".pxd-panel__row-kind") === kindMenuFor) return;
    closeKindMenu();
  };
  // R8 LB-b: Not on this board hides results already on the board (the On board marks; no query). It sits apart from
  // the type chips and combines with them, the search, Recent, For this board and the calendar's day lists.
  const chipSep = el("span", "pxd-panel__chip-sep", chipRow);
  chipSep.setAttribute("aria-hidden", "true");
  // R9 B2: Drawings and Shapes are in the row only while roam-plexus is usable (at build, every opening, its events).
  const syncPlexus = () => {
    holdPlexus();
    const ready = pxShown();
    for (const [id, label, icon] of [["drawings", "Drawings", "draw"], ["shapes", "Shapes", "polygon-filter"]]) {
      const b = chipBtns.get(id);
      if (ready && !b) makeChip(id, label, icon, chipSep);
      else if (!ready && b) { b.remove(); chipBtns.delete(id); }
    }
    paintTypes();
  };
  syncPlexus();
  const notOnBtn = el("button", "pxd-btn pxd-panel__chip pxd-panel__chip--noton", chipRow);
  notOnBtn.type = "button";
  notOnBtn.setAttribute("aria-label", NOT_ON_LABEL);
  notOnBtn.setAttribute("data-tip", "library.chip.noton");
  el("span", "bp3-icon bp3-icon-eye-off pxd-panel__chip-icon", notOnBtn).setAttribute("aria-hidden", "true");
  el("span", "pxd-panel__chip-label", notOnBtn, NOT_ON_LABEL);
  notOnBtn.dataset.notOn = "1";
  notOnBtn.setAttribute("data-not-on", "1");
  let notOn = false;
  try { notOn = on.loadNotOnBoard?.() === true; } catch { notOn = false; }
  const paintNotOn = () => {
    notOnBtn.classList.toggle("pxd-panel__chip--on", notOn);
    notOnBtn.setAttribute("aria-pressed", notOn ? "true" : "false");
    if (notOn) notOnBtn.setAttribute("data-tip-state", "on");
    else notOnBtn.removeAttribute("data-tip-state");
    panel.classList.toggle(NOT_ON_CLASS, notOn);
  };
  const setNotOn = (next) => {
    const v = next === true;
    if (v === notOn) return;
    notOn = v;
    paintNotOn();
    try { on.saveNotOnBoard?.(v); } catch { /* storage */ }
    if (notOn) retireHidden();
    fixDayStops();
    paintFoot();
  };
  const tools = el("div", "pxd-panel__libtools", libBar);
  // R7 L2-e: the calendar's day carries a second Cards | List switch; both paint from the one choice.
  const viewBtns = [];
  const makeViewSwitch = (parent) => {
    const group = el("div", "pxd-panel__viewswitch", parent);
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Show results as");
    for (const [id, label] of [["cards", "Cards"], ["list", "List"]]) {
      const b = el("button", "pxd-btn pxd-panel__view-btn", group, label);
      b.type = "button";
      b.setAttribute("aria-label", label);
      b.dataset.libview = id;
      b.setAttribute("data-libview", id);
      viewBtns.push([id, b]);
    }
    return group;
  };
  const viewSwitch = makeViewSwitch(tools);
  let dayViewSwitch = null;
  let calendar = null;
  // The calendar's day lists (dayCell adds each), for their Tab stops and Not on this board.
  const dayLists = new Set();
  let libView = "cards";
  try { libView = on.loadLibraryView?.() === "list" ? "list" : "cards"; } catch { libView = "cards"; }
  const paintView = () => {
    searchPane.classList.toggle("pxd-panel__pane--cards", libView === "cards");
    searchPane.classList.toggle("pxd-panel__pane--list", libView !== "cards");
    calendar?.el?.classList.toggle("pxd-panel__pane--cards", libView === "cards");
    calendar?.el?.classList.toggle("pxd-panel__pane--list", libView !== "cards");
    for (const [id, b] of viewBtns) {
      b.classList.toggle("pxd-panel__view-btn--on", id === libView);
      b.setAttribute("aria-pressed", id === libView ? "true" : "false");
    }
  };
  const setLibView = (next) => {
    const v = next === "list" ? "list" : "cards";
    if (v === libView) return;
    libView = v;
    paintView();
    if (v === "cards") for (const r of [...results.querySelectorAll(".pxd-panel__row--cell"), ...(calendar?.el?.querySelectorAll(".pxd-panel__row--cell") || [])]) { watchCell(r); coverWatch(r); }
    try { on.saveLibraryView?.(v); } catch { /* storage */ }
    try { on.libraryViewChanged?.(v); } catch { /* host */ }
  };
  paintView();
  paintNotOn();
  tools.append(gridBtn);
  const filtersBtn = el("button", "pxd-btn pxd-panel__filters-btn", tools);
  filtersBtn.type = "button";
  filtersBtn.setAttribute("aria-label", "Filters");
  filtersBtn.setAttribute("aria-haspopup", "true");
  filtersBtn.setAttribute("aria-expanded", "false");
  el("span", "bp3-icon bp3-icon-filter", filtersBtn).setAttribute("aria-hidden", "true");
  el("span", "pxd-panel__filters-label", filtersBtn, "Filters");
  const filtersCount = el("span", "pxd-panel__filters-count", filtersBtn);
  filtersCount.style.display = "none";
  const filtersPop = el("div", "pxd-panel__filters-pop", libBar);
  filtersPop.style.display = "none";
  filtersPop.setAttribute("role", "group");
  filtersPop.setAttribute("aria-label", "Filters");
  filtersPop.append(filters);
  filtersPop.append(swatches);
  const filtersFoot = el("div", "pxd-panel__filters-foot", filtersPop);
  const filtersClear = el("button", "pxd-btn pxd-panel__filters-clear", filtersFoot, "Clear");
  filtersClear.type = "button";
  filtersClear.setAttribute("aria-label", "Clear filters");
  // Types show on the chips; the badge counts what sits behind the button.
  const activeFilterCount = (moreN) => {
    let n = Number(moreN) || 0;
    if (sort !== DEFAULT_SORT) n += 1;
    if (String(tagInput.value || "").trim()) n += 1;
    if (Number(daysInput.value) > 0 && dayModeSel.value !== "created") n += 1;
    if (String(pagesInput.value || "").trim()) n += 1;
    return n;
  };
  paintFilterCount = (moreN) => {
    const n = activeFilterCount(moreN);
    const text = n ? String(n) : "";
    if (filtersCount.textContent !== text) filtersCount.textContent = text;
    filtersCount.style.display = n ? "" : "none";
    filtersBtn.classList.toggle("pxd-panel__filters-btn--on", n > 0);
    filtersBtn.setAttribute("aria-label", n ? `Filters, ${n} on` : "Filters");
  };
  const filtersOpen = () => filtersPop.style.display !== "none";
  const setFiltersOpen = (open) => {
    if (!open) {
      setTypesOpen(false);
      setPopsOpen(null);
    } else setPickerOpen(false);
    filtersPop.style.display = open ? "" : "none";
    filtersBtn.setAttribute("aria-expanded", open ? "true" : "false");
    filtersBtn.classList.toggle("pxd-btn--active", open);
    syncRootPop();
  };
  const clearFilters = () => {
    sort = DEFAULT_SORT;
    try { on.saveSort?.(sort); } catch { /* storage */ }
    paintSort();
    tagInput.value = "";
    daysInput.value = "";
    pagesInput.value = "";
    underInput.value = "";
    createdBySel.value = "";
    editedBySel.value = "";
    dayModeSel.value = "edited";
    for (const box of [refsBox, childrenBox, parsedBox, highlightsBox, thisBoardBox, orphanBox]) box.checked = false;
    paintMore();
    searchNow();
  };
  const libraryClick = (event) => {
    const t = event.target;
    if (footClick(event)) return true;
    const chip = t?.closest?.(".pxd-panel__chip");
    if (chip === notOnBtn) { setNotOn(!notOn); return true; }
    if (chip && chipRow.contains?.(chip)) { pickChip(chip.dataset.chip || chip.getAttribute("data-chip")); return true; }
    const vb = t?.closest?.(".pxd-panel__view-btn");
    if (vb && (viewSwitch.contains?.(vb) || dayViewSwitch?.contains?.(vb))) { setLibView(vb.dataset.libview || vb.getAttribute("data-libview")); return true; }
    if (t === filtersBtn || filtersBtn.contains?.(t)) { setFiltersOpen(!filtersOpen()); return true; }
    if (t === filtersClear || filtersClear.contains?.(t)) { clearFilters(); return true; }
    const sb = t?.closest?.(".pxd-panel__seg-btn");
    if (sb && seg.contains?.(sb)) {
      const id = sb.dataset.seg || sb.getAttribute("data-seg");
      setTab(id);
      // R8 LA-a: the user's switch back to Cards puts the caret in the search field (a programmatic setTab does not).
      if (id === "search" && tab === "search") { try { input.focus({ preventScroll: true }); } catch { input.focus?.(); } }
      return true;
    }
    return false;
  };
  const filtersKey = (event) => {
    if (event.key !== "Escape" || !filtersOpen()) return false;
    const t = event.target;
    if (!(t === filtersBtn || filtersBtn.contains?.(t) || filtersPop.contains?.(t))) return false;
    if (typesOpen() || sortPop.style.display !== "none" || moreOpen()) return false;
    event.preventDefault?.();
    event.stopPropagation?.();
    setFiltersOpen(false);
    try { filtersBtn.focus?.({ preventScroll: true }); } catch { filtersBtn.focus?.(); }
    return true;
  };
  // R8 LA-a: one Escape rule for the library. What is open closes first (innermost: a list inside Filters, then
  // Filters, then the tab picker) and its button takes focus; else focus goes back to the search field; Escape in the
  // search field closes the panel (its own handler). Focus never falls to the page.
  const libraryEscape = (event) => {
    if (event.key !== "Escape" || event.isComposing === true || event.keyCode === 229 || tab !== "search") return false;
    const back = (b) => { try { b.focus?.({ preventScroll: true }); } catch { b.focus?.(); } };
    event.preventDefault?.();
    if (typesOpen()) { setTypesOpen(false); back(typeBtn); return true; }
    if (sortPop.style.display !== "none") { setPopsOpen(null); back(sortBtn); return true; }
    if (moreOpen()) { setPopsOpen(null); back(moreBtn); return true; }
    if (filtersOpen()) { setFiltersOpen(false); back(filtersBtn); return true; }
    if (pickerOpen()) { setPickerOpen(false); back(pickerBtn); return true; }
    if (doc.activeElement !== input) { back(input); return true; }
    api.close();
    return true;
  };
  paintTypes();
  const likeChip = el("div", "pxd-panel__like", searchPane);
  likeChip.style.display = "none";
  const likeText = el("span", "pxd-panel__like-text", likeChip);
  const likeClear = el("button", "pxd-panel__like-x", likeChip, "×");
  likeClear.type = "button";
  likeClear.setAttribute("aria-label", "Clear similar-image search");
  likeClear.setAttribute("title", "Clear");
  const relChip = el("div", "pxd-panel__like pxd-panel__rel", searchPane);
  relChip.style.display = "none";
  const relText = el("span", "pxd-panel__like-text", relChip);
  const relClear = el("button", "pxd-panel__like-x", relChip, "×");
  relClear.type = "button";
  relClear.setAttribute("aria-label", "Clear related search");
  relClear.setAttribute("title", "Clear");
  const results = el("div", "pxd-panel__list", searchPane);
  // R8 LB-a: PDF cells show the board's PDF cover (on.libraryCover is the board's cover cache and cover code).
  const covers = on.libraryCover && typeof on.libraryCover === "object"
    ? createLibraryCovers({
      doc,
      source: on.libraryCover,
      budget: (() => { try { return on.libraryCover.budget?.() || null; } catch { return null; } })(),
      later: (fn, ms) => (typeof timers?.later === "function" ? timers.later(fn, ms) : (() => { const id = setTimeout(fn, ms); return () => clearTimeout(id); })()),
      motion: () => motionAllowed(root?.dataset?.motion || "full", doc.defaultView, { unknown: false }),
    })
    : null;
  // R9 B2: roam-plexus drawing and shape cells get their own cover queue (the adapter's cover source, its own cap).
  const pxCovers = on.plexus?.cover && typeof on.plexus.cover === "object"
    ? createLibraryCovers({
      doc,
      source: on.plexus.cover,
      cap: 12,
      budget: (() => { try { return on.libraryCover?.budget?.() || null; } catch { return null; } })(),
      later: (fn, ms) => (typeof timers?.later === "function" ? timers.later(fn, ms) : (() => { const id = setTimeout(fn, ms); return () => clearTimeout(id); })()),
      motion: () => motionAllowed(root?.dataset?.motion || "full", doc.defaultView, { unknown: false }),
    })
    : null;
  const coverRoots = new Set();
  const noteStill = () => { covers?.note(); pxCovers?.note(); };
  const coverWatch = (r) => {
    const px = r?.pxdPlexus;
    if (px) {
      if (!pxCovers || !px.coverKey || libView !== "cards") return;
      const scroller = r.pxdCellRoot || results;
      if (!coverRoots.has(scroller)) { coverRoots.add(scroller); listen(scroller, "scroll", noteStill, { passive: true }); }
      pxCovers.watch(r, { url: px.coverKey, string: px.string, root: scroller });
      return;
    }
    const pdf = r?.pxdPdf;
    if (!covers || !pdf?.url || libView !== "cards") return;
    const scroller = r.pxdCellRoot || results;
    if (!coverRoots.has(scroller)) { coverRoots.add(scroller); listen(scroller, "scroll", noteStill, { passive: true }); }
    covers.watch(r, { url: pdf.url, string: pdf.string, root: scroller });
  };
  let activeRow = null;
  // R7 L1-d: in Cards view Up and Down step a visual row (the cell below or above, nearest across), measured from the
  // cells' rects; Left and Right step one cell. Without measurable rects (or in List view) Up and Down step one row.
  // R8 LA-b: a board row whose board was deleted stays in the list hidden (Undo can bring it back); keys and Add all skip it.
  const live = (r) => !r.classList.contains("pxd-panel__row--gone") && !r.classList.contains("pxd-panel__row--narrowed");
  const cellBelow = (from, down) => {
    if (!from?.classList?.contains?.("pxd-panel__row--cell") || libView !== "cards") return undefined;
    const cells = [...results.querySelectorAll(".pxd-panel__row--cell")].filter((c) => live(c) && !isHiddenRow(c));
    const i = cells.indexOf(from);
    if (i < 0) return undefined;
    const rs = cells.map((c) => c.getBoundingClientRect?.() || null);
    const me = rs[i];
    if (!me || !(me.width > 0)) return undefined;
    const cx = me.left + me.width / 2;
    // Same row within half a cell: the active cell is lifted by its hover style (about 1.5 px, subpixel).
    const tol = Math.max(2, me.height / 2);
    let rowTop = null;
    let best = null;
    let bestDx = Infinity;
    cells.forEach((c, k) => {
      const r = rs[k];
      if (!r || !(r.width > 0)) return;
      if (down ? r.top <= me.top + tol : r.top >= me.top - tol) return;
      const nearer = rowTop == null || (down ? r.top < rowTop - tol : r.top > rowTop + tol);
      if (!nearer && Math.abs(r.top - rowTop) > tol) return;
      if (nearer) { rowTop = r.top; best = null; bestDx = Infinity; }
      const dx = Math.abs(r.left + r.width / 2 - cx);
      if (dx < bestDx) { bestDx = dx; best = c; }
    });
    return best;
  };
  // R7 L1-f: the line (or Show more blocks) the keyboard stands on inside the active page or day card.
  let activeLine = null;
  const setActiveLine = (n) => {
    if (activeLine) activeLine.classList.remove("pxd-panel__cell-line--active");
    activeLine = n || null;
    if (activeLine) {
      activeLine.classList.add("pxd-panel__cell-line--active");
      try { activeLine.scrollIntoView?.({ block: "nearest" }); } catch { /* stub */ }
    }
  };
  const lineStops = (cell) => {
    const body = cell?.querySelector?.(".pxd-panel__cell-body");
    if (!body) return [];
    return [...body.querySelectorAll(".pxd-panel__cell-line--take"), ...body.querySelectorAll(".pxd-panel__cell-more")];
  };
  const setActive = (next) => {
    if (!next) return;
    setActiveLine(null);
    if (activeRow) { activeRow.classList.remove("pxd-panel__row--active"); activeRow.removeAttribute("aria-selected"); }
    activeRow = next;
    activeRow.classList.add("pxd-panel__row--active");
    activeRow.setAttribute("aria-selected", "true");
    try { activeRow.scrollIntoView?.({ block: "nearest" }); } catch { /* stub */ }
  };
  const moveActive = (dir, { across = false } = {}) => {
    const list = [...results.querySelectorAll(".pxd-panel__row")].filter((r) => live(r) && !isHiddenRow(r));
    if (!list.length) return;
    setActiveLine(null);
    if (!across && activeRow && results.contains?.(activeRow)) {
      const visual = cellBelow(activeRow, dir > 0);
      if (visual) { setActive(visual); return; }
      if (visual === null) return;
    }
    const at = list.indexOf(activeRow);
    const next = at < 0 ? list[dir < 0 ? list.length - 1 : 0] : list[Math.max(0, Math.min(list.length - 1, at + dir))];
    if (activeRow) { activeRow.classList.remove("pxd-panel__row--active"); activeRow.removeAttribute("aria-selected"); }
    activeRow = next;
    activeRow.classList.add("pxd-panel__row--active");
    activeRow.setAttribute("aria-selected", "true");
    try { activeRow.scrollIntoView?.({ block: "nearest" }); } catch { /* stub */ }
  };
  // R8 LB-c: Quick Look from the library. The board's Quick Look shows the result (on.quickLook builds a preview item
  // from the result; nothing is written or placed). While it is open, keys are taken in the window's capture phase:
  // Space or Escape close it and give focus back to the result, the arrows step to the next result and the quick look
  // follows. Roam never sees these keys.
  let kbOnCells = false;
  let qlCell = null;
  let qlKeysOn = false;
  const qlWin = doc.defaultView || null;
  const entryForQuickLook = (r, line = null) => {
    if (line) {
      const uid = line.dataset?.uid || line.getAttribute?.("data-uid") || "";
      if (uid) return { string: `((${uid}))`, kind: "block", text: line.textContent || "" };
    }
    const string = r?.dataset?.string || r?.getAttribute?.("data-string") || "";
    if (!string) return null;
    const kind = r.dataset?.kind || r.getAttribute?.("data-kind") || "page";
    const titleNode = r.querySelector?.(".pxd-panel__row-title") || r.querySelector?.(".pxd-panel__row-text");
    const text = String(r.getAttribute?.("title") || titleNode?.textContent || "").trim();
    const url = r.dataset?.pdfUrl || r.getAttribute?.("data-pdf-url") || "";
    const entry = { string, kind, text };
    if (url) entry.url = url;
    if (Number.isFinite(r.pxdCount)) entry.count = r.pxdCount;
    if (kind === "board" && Array.isArray(r.pxdBoardRead?.items) && r.pxdBoardRead.items.length) entry.map = r.pxdBoardRead.items;
    return entry;
  };
  const qlOpen = () => Boolean(qlCell) && on.isQuickLookOpen?.() === true;
  const qlReturnFocus = (cell) => {
    const target = cell && cell.getAttribute?.("tabindex") != null && cell.isConnected !== false ? cell : input;
    try { target.focus?.({ preventScroll: true }); } catch { target.focus?.(); }
    // Nothing in the quick look edits a block; if Roam's editor still holds focus, end it the Plexus way.
    const active = doc.activeElement;
    if (active?.closest?.(".rm-block__input, .rm-block-input")) {
      try { host?.endPlexusFocus?.({ within: active }); } catch { /* host */ }
    }
  };
  const roveDayStop = (from, to) => {
    if (!to || to === from) return;
    from?.setAttribute?.("tabindex", "-1");
    to.setAttribute?.("tabindex", "0");
    const list = to.parentElement;
    if (list) list.pxdTabStop = to;
  };
  const qlKeys = (onNow) => {
    if (onNow === qlKeysOn || !qlWin) return;
    qlKeysOn = onNow;
    if (onNow) qlWin.addEventListener?.("keydown", qlKey, true);
    else qlWin.removeEventListener?.("keydown", qlKey, true);
  };
  const closeQuickLook = () => {
    const cell = qlCell;
    qlCell = null;
    qlKeys(false);
    try { on.closeQuickLook?.(); } catch { /* host */ }
    qlReturnFocus(cell?.pxdQlDay ? cell : null);
  };
  // The next result for an arrow key: in the library the same step the keys take without a quick look; in a day list
  // the next or previous cell of that list.
  const qlStep = (cell, key) => {
    if (cell?.pxdQlDay) {
      const list = cell.parentElement;
      const cells = list ? [...list.querySelectorAll(".pxd-panel__row--cell")].filter((c) => live(c) && !isHiddenRow(c)) : [];
      const i = cells.indexOf(cell);
      const d = key === "ArrowDown" || key === "ArrowRight" ? 1 : -1;
      return i < 0 ? null : cells[i + d] || null;
    }
    if (key === "ArrowUp" || key === "ArrowDown") moveActive(key === "ArrowDown" ? 1 : -1);
    else moveActive(key === "ArrowRight" ? 1 : -1, { across: true });
    return activeRow;
  };
  function qlKey(event) {
    if (!qlOpen()) { qlCell = null; qlKeys(false); return; }
    if (isRoamPaletteKey(event)) return;
    const k = String(event.key || "");
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
    if (plain && (isSpaceKey(event) || k === "Escape")) {
      event.preventDefault();
      event.stopPropagation();
      closeQuickLook();
      return;
    }
    if (plain && !event.shiftKey && (k === "ArrowUp" || k === "ArrowDown" || k === "ArrowLeft" || k === "ArrowRight")) {
      event.preventDefault();
      event.stopPropagation();
      const from = qlCell;
      const next = qlStep(from, k);
      if (!next || next === from) return;
      try { on.closeQuickLook?.(); } catch { /* host */ }
      qlCell = null;
      qlKeys(false);
      if (from?.pxdQlDay) {
        roveDayStop(from, next);
        try { next.focus?.({ preventScroll: true }); } catch { next.focus?.(); }
        try { next.scrollIntoView?.({ block: "nearest" }); } catch { /* stub */ }
      }
      openQuickLook(next, { day: Boolean(from?.pxdQlDay) });
    }
  }
  function openQuickLook(cell, { line = null, day = false } = {}) {
    const entry = entryForQuickLook(cell, line);
    if (!entry || typeof on.quickLook !== "function") return false;
    let opened = false;
    try { opened = on.quickLook(entry) === true; } catch { opened = false; }
    if (!opened) return false;
    if (day) cell.pxdQlDay = true;
    qlCell = cell;
    qlKeys(true);
    return true;
  }
  const indexNote = el("div", "pxd-panel__index-note", searchPane);
  indexNote.style.display = "none";
  indexNote.setAttribute("aria-live", "polite");
  // R7 L1-d: picked cells (Cmd/Ctrl-click toggles one, Shift-click extends from the last pick). A drag from a picked
  // cell carries the whole stack, Enter on one adds it, and the foot's button adds it. A new search drops the picks.
  const picked = [];
  let pickAnchor = null;
  // R8 LB-b: with Not on this board on, a result on the board is hidden: it is not counted, picked, added or stepped to.
  const isHiddenRow = (r) => notOn && Boolean(r?.classList?.contains?.("pxd-panel__row--on"));
  // R8 LA-f3: one rule for a row that does not show (a deleted board, a narrowing key, or Not on this board), and one
  // helper that takes what such a row held: the keyboard's place and its pick.
  const rowHidden = (r) => !live(r) || isHiddenRow(r);
  const retireRow = (r) => {
    if (!r) return false;
    if (activeRow === r) { r.classList.remove("pxd-panel__row--active"); r.removeAttribute("aria-selected"); activeRow = null; }
    const i = picked.indexOf(r);
    if (i < 0) return false;
    picked.splice(i, 1);
    if (pickAnchor === r) pickAnchor = null;
    r.classList.remove("pxd-panel__row--picked");
    return true;
  };
  const retireHidden = () => {
    let any = false;
    for (const r of [activeRow, ...picked]) if (r && results.contains?.(r) && rowHidden(r) && retireRow(r)) any = true;
    return any;
  };
  // R10 Y2: a row that hid under the focus (or with the focus already on the page): a day list's next cell takes it,
  // in the results the next row becomes the active one and the search field takes the keys.
  const focusPastHidden = (r) => {
    const a = doc.activeElement;
    if (a && a !== doc.body && a !== r && !r.contains?.(a)) return;
    const list = r.parentElement;
    const day = Boolean(list) && dayLists.has(list);
    const rows = list ? [...list.querySelectorAll(day ? ".pxd-panel__row--cell" : ".pxd-panel__row")] : [];
    const at = rows.indexOf(r);
    const next = rows.slice(at + 1).find((c) => !rowHidden(c)) || rows.slice(0, Math.max(0, at)).reverse().find((c) => !rowHidden(c)) || null;
    retireRow(r);
    const take = (n) => { try { n.focus({ preventScroll: true }); } catch { n.focus?.(); } };
    if (day) {
      if (next) { roveDayStop(r, next); take(next); return; }
      const grid = calendar?.el?.querySelector?.(".pxd-lcal__grid") || null;
      if (grid) { take(grid); return; }
      take(input);
      return;
    }
    if (next) setActive(next);
    take(input);
  };
  const allCells = () => [...results.querySelectorAll(".pxd-panel__row--cell")].filter(live);
  const cellsNow = () => allCells().filter((r) => !isHiddenRow(r));
  // R7 L1-h: a refresh repaints the cells as new nodes. A pick follows its row's key onto the new cell; a pick whose
  // row left the results is dropped, the foot says how many, and Enter or the foot's button does nothing until the
  // next key or click (pickHold), so Add all never runs where picks were a moment ago.
  let pickHold = 0;
  let picksMoved = false;
  const livePicks = () => {
    let byKey = null;
    for (let i = picked.length - 1; i >= 0; i -= 1) {
      const n = picked[i];
      if (results.contains?.(n)) {
        if (rowHidden(n)) retireRow(n);
        continue;
      }
      const key = rowKeys.get(n);
      if (key && !byKey) {
        byKey = new Map();
        for (const c of cellsNow()) { const k = rowKeys.get(c); if (k && !byKey.has(k)) byKey.set(k, c); }
      }
      const next = key ? byKey.get(key) : null;
      if (next && !picked.includes(next)) {
        picked[i] = next;
        if (pickAnchor === n) pickAnchor = next;
        picksMoved = true;
      } else {
        picked.splice(i, 1);
        if (pickAnchor === n) pickAnchor = null;
        pickHold += 1;
      }
    }
    return picked;
  };
  const releasePickHold = () => {
    if (!pickHold) return false;
    pickHold = 0;
    paintFoot();
    return true;
  };
  // The foot: a quiet count ("24 results", "24+ results" while Show more has more) and Add all (Add 3 with picks).
  const foot = el("div", "pxd-panel__libfoot", searchPane);
  foot.style.display = "none";
  const footCount = el("span", "pxd-panel__libfoot-count", foot);
  footCount.setAttribute("aria-live", "polite");
  const footAdd = el("button", "pxd-btn pxd-panel__libfoot-add", foot, "Add all");
  footAdd.type = "button";
  footAdd.setAttribute("aria-label", "Add all to the board");
  let footMore = false;
  // R7 L1-d: rows that land after the first paint (meaning hits, Related, PDF parts) recount once per turn.
  let footQueued = false;
  const queueFoot = () => {
    if (footQueued) return;
    footQueued = true;
    queueMicrotask(() => { footQueued = false; paintFoot(); });
  };
  // R8 LA-f1: the foot sits inside the board, so each write restyles it; a value that did not change is not written.
  const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  const setShown = (node, shown) => { const d = shown ? "" : "none"; if (node.style.display !== d) node.style.display = d; };
  const setAttr = (node, name, value) => { if (node.getAttribute(name) !== value) node.setAttribute(name, value); };
  const setClass = (node, name, onOff) => { if (node.classList.contains(name) !== onOff) node.classList.toggle(name, onOff); };
  // R8 LB-b: a group heading whose rows Not on this board hides all of is hidden with them.
  const paintGroupsNotOn = () => {
    let head = null;
    let any = false;
    const close = () => { if (head) setClass(head, "pxd-panel__head--noton", notOn && !any); };
    for (const n of results.querySelectorAll(".pxd-panel__group, .pxd-panel__section-head, .pxd-panel__row")) {
      if (!n.classList.contains("pxd-panel__row")) { close(); head = n; any = false; } else if (live(n) && !isHiddenRow(n)) any = true;
    }
    close();
    paintDaysNotOn();
  };
  // R10 Y2 + R10 UI polish: in a calendar day list a section heading over cells that all hide goes with them,
  // visible/total counts update under "Not on this board", and a list whose every cell hides says "All on this board".
  const paintDaysNotOn = () => {
    for (const list of dayLists) {
      if (list.isConnected === false) continue;
      const res = syncDayListSections(list, { filtered: notOn, isHidden: rowHidden });
      for (const sec of res.sections) setShown(sec.head, !notOn || sec.visible > 0);
      let line = list.querySelector(".pxd-lcal__allon");
      const allOn = notOn && res.anyCell && !res.anyShown;
      if (allOn && !line) line = el("div", "pxd-panel__empty pxd-lcal__allon", list, "All on this board");
      if (line) setShown(line, allOn);
    }
  };
  const paintFoot = (more = footMore) => {
    footMore = more === true;
    const n = cellsNow().length;
    const hidden = notOn ? allCells().length - n : 0;
    setShown(foot, Boolean(n || hidden));
    // R8 LA-f4: Add all is about to hide under the focus (all it listed is on the board now): the search field takes it.
    if (!n && doc.activeElement === footAdd) { try { input.focus({ preventScroll: true }); } catch { input.focus?.(); } }
    setShown(footAdd, Boolean(n));
    setClass(foot, "pxd-panel__libfoot--noton", hidden > 0);
    paintGroupsNotOn();
    const picks = livePicks().length;
    if (picksMoved) {
      picksMoved = false;
      for (const c of cellsNow()) c.classList.toggle("pxd-panel__row--picked", picked.includes(c));
    }
    const gone = pickHold ? ` · ${pickHold} ${pickHold === 1 ? "pick" : "picks"} gone` : "";
    if (picks) {
      setText(footCount, `${picks} picked${gone}`);
      setText(footAdd, `Add ${picks}`);
      setAttr(footAdd, "aria-label", `Add ${picks} picked to the board`);
    } else {
      setText(footCount, !n && hidden
        ? `${hidden === 1 ? "The only result is" : `All ${hidden} results are`} on this board · ${NOT_ON_LABEL} is on`
        : `${n}${footMore ? "+" : ""} ${n === 1 && !footMore ? "result" : "results"}${hidden ? ` · ${hidden} on this board hidden` : ""}${gone}`);
      setText(footAdd, "Add all");
      setAttr(footAdd, "aria-label", "Add all to the board");
    }
  };
  const paintPicks = () => {
    livePicks();
    picksMoved = false;
    for (const c of cellsNow()) c.classList.toggle("pxd-panel__row--picked", picked.includes(c));
    paintFoot();
  };
  const togglePick = (r) => {
    const i = picked.indexOf(r);
    if (i >= 0) picked.splice(i, 1);
    else picked.push(r);
    pickAnchor = r;
    paintPicks();
  };
  const rangePick = (r) => {
    const cells = cellsNow();
    const a = cells.indexOf(pickAnchor);
    const b = cells.indexOf(r);
    if (a < 0 || b < 0) { togglePick(r); return; }
    for (const c of cells.slice(Math.min(a, b), Math.max(a, b) + 1)) if (!picked.includes(c)) picked.push(c);
    paintPicks();
  };
  const clearPicks = () => {
    if (pickHold) releasePickHold();
    if (!picked.length) return;
    picked.length = 0;
    pickAnchor = null;
    paintPicks();
  };
  const entryOf = (r) => (typeof r.pxdEntry === "function" ? r.pxdEntry() : { string: r.dataset?.string || "" });
  // Add all (or the picks): one write on the board side, which skips cards already here; more than 40 asks first.
  const addCells = (cells) => {
    const entries = cells.map(entryOf).filter((e) => e.string);
    if (!entries.length) return false;
    const capNote = entries.length > LIB_STACK_MAX ? ` The first ${LIB_STACK_MAX} new ones go in; add the rest after.` : "";
    if (entries.length > ADD_ALL_ASK && typeof on.confirm === "function" && on.confirm(`Add ${entries.length} cards to this board?${capNote}`) !== true) return false;
    // R7 L1-h: the board says which strings it wrote; only their cells get On board (the rest stay addable).
    const written = typeof on.addStack === "function" ? on.addStack(entries) : (on.addMany?.(entries), null);
    if (written && typeof written.then === "function") {
      written.then((list) => {
        if (panelDisposed || !Array.isArray(list) || !list.length) return;
        const done = new Set(list);
        for (const r of cellsNow()) if (done.has(entryOf(r).string)) r.classList.add("pxd-panel__row--on");
      }).catch(() => {});
    } else {
      for (const r of cells) r.classList.add("pxd-panel__row--on");
    }
    picked.length = 0;
    pickAnchor = null;
    paintPicks();
    return true;
  };
  const footClick = (event) => {
    const t = event.target;
    if (!(t === footAdd || footAdd.contains?.(t))) return false;
    livePicks();
    if (releasePickHold()) return true;
    addCells(livePicks().length ? [...picked] : cellsNow());
    return true;
  };
  const relatedHead = el("div", "pxd-panel__related-head", relatedPane);
  const relatedTitle = el("span", "pxd-panel__related-title", relatedHead, "Select a card");
  const addAll = el("button", "pxd-btn pxd-panel__add-all", relatedHead, "Add all");
  addAll.type = "button";
  addAll.setAttribute("aria-label", "Add all");
  addAll.style.display = "none";
  const relatedList = el("div", "pxd-panel__list", relatedPane);
  const boardsPane = el("div", "pxd-panel__pane pxd-panel__pane--boards", panel);
  boardsPane.style.display = "none";
  const boardsFilter = el("input", "pxd-input pxd-panel__input pxd-panel__boards-filter", boardsPane);
  boardsFilter.type = "text";
  boardsFilter.setAttribute("aria-label", "Filter boards");
  boardsFilter.placeholder = "Filter boards…";
  boardsFilter.setAttribute("placeholder", "Filter boards…");
  const viewsList = el("div", "pxd-panel__views", boardsPane);
  const boardsList = el("div", "pxd-panel__list pxd-panel__boards", boardsPane);
  let viewSig = "";
  const viewSignature = (views) => (Array.isArray(views) ? views : []).map((view) => `${view?.uid}|${view?.caption}|${(view?.v || []).join(",")}|${(view?.ids || []).join(",")}`).join("\n");
  const renderViews = () => {
    viewsList.replaceChildren();
    let views = [];
    try { views = on.listViews?.() || []; } catch { views = []; }
    viewSig = viewSignature(views);
    if (!Array.isArray(views) || !views.length) return;
    el("div", "pxd-panel__views-title", viewsList, "Views");
    for (const view of views) {
      if (!view?.uid) continue;
      const row = el("div", "pxd-view-row", viewsList);
      row.setAttribute("data-view", view.uid);
      row.append(minimapSvg(doc, { v: view.v, items: view.items || [] }));
      el("span", "pxd-view-caption", row, view.caption || "View");
      const go = el("button", "pxd-btn pxd-view-go", row, "Go");
      go.type = "button";
      go.setAttribute("data-act", "go");
      const copy = el("button", "pxd-btn pxd-view-copy", row, "Copy ref");
      copy.type = "button";
      copy.setAttribute("data-act", "copy");
      const rename = el("button", "pxd-btn pxd-view-rename", row, "Rename");
      rename.type = "button";
      rename.setAttribute("data-act", "rename");
      const del = el("button", "pxd-btn pxd-view-delete", row, "Delete");
      del.type = "button";
      del.setAttribute("data-act", "delete");
    }
  };
  listen(viewsList, "click", (event) => {
    const row = event.target?.closest?.(".pxd-view-row");
    const uid = row?.getAttribute?.("data-view");
    if (!uid) return;
    event.preventDefault?.();
    event.stopPropagation();
    const act = event.target?.closest?.("button")?.getAttribute?.("data-act");
    if (act === "go") on.goView?.(uid);
    else if (act === "copy") on.copyView?.(uid);
    else if (act === "rename") on.renameView?.(uid);
    else if (act === "delete") on.deleteView?.(uid);
  });
  const outlinePane = el("div", "pxd-panel__pane pxd-panel__pane--outline", panel);
  outlinePane.style.display = "none";
  const outlineList = el("div", "pxd-panel__list pxd-panel__outline", outlinePane);
  // R7 L2: the journal tab is the calendar view of the library (src/view/library-calendar.js), built on first show.
  const journalPane = el("div", "pxd-panel__pane pxd-panel__pane--journal", panel);
  journalPane.style.display = "none";
  const infoPane = el("div", "pxd-panel__pane pxd-panel__pane--info", panel);
  infoPane.style.display = "none";
  const trailsPane = el("div", "pxd-panel__pane pxd-panel__pane--trails", panel);
  trailsPane.style.display = "none";
  const trailsBar = el("div", "pxd-trails__bar", trailsPane);
  const trailsNew = el("button", "pxd-btn pxd-trails__new", trailsBar, "New trail");
  trailsNew.setAttribute("aria-label", "New trail");
  trailsNew.type = "button";
  trailsNew.dataset.trailAction = "new";
  const trailsList = el("div", "pxd-trails__list", trailsPane);
  const changedPane = el("div", "pxd-panel__pane pxd-panel__pane--changed", panel);
  changedPane.style.display = "none";
  const changedHead = el("div", "pxd-panel__empty", changedPane);
  const changedList = el("div", "pxd-panel__list", changedPane);
  let trailSig = "";
  let trailDrag = null;
  const infoTabsBar = el("div", "pxd-panel__infotabs", infoPane);
  const infoScroll = el("div", "pxd-panel__info", infoPane);

  let tab = "search";
  paintSeg();
  let like = null;
  let related = null;
  let semTimer = null;
  let lastInputAt = 0;
  let debounce = null;
  // R8 LA-c: the typing rhythm (gaps between keys, on the timers' clock) and the text the listed rows were found for.
  const clockNow = () => (typeof timers?.now === "function" ? timers.now() : Date.now());
  const keyGaps = [];
  let lastKeyAt = 0;
  let lastKeyText = "";
  let keyLike = false;
  // When the last text key was pressed (its keydown's time): a key a busy page held back keeps the rhythm it was typed at.
  let keyStamp = 0;
  // R8 LA-e: the last input on the timers' clock (keyStamp may be on the event clock), and the PDF-text refresh state.
  let lastInputClock = 0;
  let pdfRefreshAt = 0;
  let pdfRefreshTimer = null;
  let paintText = "";
  let selected = null;
  let relatedRows = [];
  let queryId = 0;
  const journalNow = () => (typeof on.now === "function" ? on.now() : Date.now());

  const paletteDots = (parent, palette) => {
    if (!Array.isArray(palette) || !palette.length) return;
    const wrap = el("span", "pxd-panel__dots", parent);
    for (const hex of palette.slice(0, 3)) {
      const dot = el("span", "pxd-panel__dot", wrap);
      dot.style.background = hex;
    }
  };

  const likeButton = (parent, key, name) => {
    if (!key || typeof on.searchImages !== "function") return;
    const b = el("button", "pxd-panel__row-act pxd-panel__row-like", parent);
    b.setAttribute("type", "button");
    b.setAttribute("aria-label", "More like this");
    b.setAttribute("title", "More like this");
    b.dataset.like = key;
    b.setAttribute("data-like", key);
    el("span", "bp3-icon bp3-icon-style", b).setAttribute("aria-hidden", "true");
    listenRow(b, "click", (event) => { event.stopPropagation(); startLike(key, name); });
  };

  // IMG-1: a picture's kind pill (hand-set kinds marked) and its Change kind button. The button has no listener of its
  // own: the row's click handler opens the menu.
  const kindControls = (parent, key, kind, hand) => {
    if (!key || typeof on.setImageKind !== "function") return;
    if (kind) {
      const pill = el("span", `pxd-panel__kind-pill${hand ? " pxd-panel__kind-pill--hand" : ""}`, parent, imageKindName(kind));
      pill.setAttribute("data-kind", kind);
    }
    const b = el("button", "pxd-panel__row-act pxd-panel__row-kind", parent);
    b.setAttribute("type", "button");
    b.setAttribute("aria-label", "Change kind…");
    b.setAttribute("aria-haspopup", "menu");
    b.setAttribute("aria-expanded", "false");
    b.setAttribute("data-tip", "panel.kind.change");
    b.setAttribute("data-kind-key", key);
    b.setAttribute("data-kind-hand", hand && kind ? kind : "");
    el("span", "bp3-icon bp3-icon-tag", b).setAttribute("aria-hidden", "true");
  };

  // A PDF row: file icon, its title (two lines, query words marked), then venue · pages · page.
  const paintPdf = (r, card, terms) => {
    let info = null;
    try { info = on.pdfName?.(card) || null; } catch { info = null; }
    const title = info?.title || card.text || "PDF";
    const col = r.querySelector?.(".pxd-panel__row-col") || el("span", "pxd-panel__row-col", r);
    col.replaceChildren();
    const head = el("span", "pxd-panel__row-text pxd-panel__row-text--pdf pxd-panel__row-title", col);
    for (const seg of markTerms(title, terms)) {
      if (seg.hit) el("mark", "pxd-panel__mark", head, seg.text);
      else head.append(seg.text);
    }
    const sub = info?.sub ?? card.label ?? "";
    if (sub) el("span", "pxd-panel__row-label pxd-panel__row-sub", col, sub);
    r.classList.toggle("pxd-panel__row--loading", info?.loading === true);
    r.setAttribute("title", title);
  };

  // Encrypted graphs: show cached in-memory thumbnails for .enc uploads, otherwise decrypt via host.getFile
  // (at most 3 in flight, in row order), make a thumbnail and drop the decrypted File.
  // Every object URL is revoked when its row is removed or the panel closes; the thumbnail cache stays for the session.
  const THUMB_DECRYPT_MAX = 3;
  const thumbCache = encThumbs || sharedEncThumbs();
  const thumbInflight = new Map();
  const thumbQueue = [];
  const rowThumbs = new Map();
  let thumbActive = 0;
  let thumbGen = 0;
  let thumbPauseTimer = null;
  let thumbPaused = false;
  let panelDisposed = false;

  const urlApi = () => {
    const winUrl = doc?.defaultView?.URL;
    if (typeof winUrl?.createObjectURL === "function") return winUrl;
    return typeof globalThis.URL?.createObjectURL === "function" ? globalThis.URL : null;
  };
  const revokeUrl = (objectUrl) => {
    if (!objectUrl) return;
    try { urlApi()?.revokeObjectURL?.(objectUrl); } catch { /* gone */ }
  };
  const releaseRowThumb = (rowEl) => {
    const entry = rowThumbs.get(rowEl);
    if (!entry) return;
    entry.disposed = true;
    rowThumbs.delete(rowEl);
    if (entry.objectUrl) {
      revokeUrl(entry.objectUrl);
      entry.objectUrl = "";
    }
    if (entry.img) {
      entry.img.removeAttribute("src");
      entry.img.style.visibility = "hidden";
    }
  };
  const releaseContainerThumbs = (container) => {
    if (!rowThumbs.size) return;
    for (const rowEl of [...rowThumbs.keys()]) {
      if (!container || !rowEl.parentNode || rowEl.parentNode === container || container.contains?.(rowEl)) releaseRowThumb(rowEl);
    }
  };
  const clearThumbRows = () => {
    thumbGen += 1;
    thumbQueue.length = 0;
    thumbPauseTimer?.();
    thumbPauseTimer = null;
    thumbPaused = false;
    for (const rowEl of [...rowThumbs.keys()]) releaseRowThumb(rowEl);
  };
  const rowKeys = new WeakMap();
  let shownLiteralKeys = null;
  let shownImgSemKeys = [];
  let shownImgSemMore = false;
  let shownRoamSemKeys = [];
  const sameKeys = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((k, i) => k === b[i]);
  const cardRowKey = (r) => `card:${r?.kind || ""}:${r?.string || ""}:${r?.url || ""}`;
  const semRowKey = (r) => `sem:${r?.kind || ""}:${r?.string || ""}:${r?.url || ""}`;
  const partRowKey = (p) => `part:${p?.kind || ""}:${p?.sha256 || ""}:${p?.blockId || ""}:${p?.page || 0}`;
  const pdfHitKey = (h) => `pdftext:${h?.url || h?.hash || ""}:${h?.page || 0}:${h?.snippet?.before || ""}:${h?.snippet?.hit || ""}`;
  const paletteKey = (pal) => (Array.isArray(pal) ? pal.map((p) => (typeof p === "string" ? p : (p?.hex || ""))).join(",") : "");
  const imgRowId = (img) => `img:${img?.key || img?.url || ""}:${img?.uid || ""}`;
  const figRowId = (p) => `fig:${p?.key || ""}:${p?.sha256 || ""}:${p?.blockId || ""}:${p?.page || 0}`;
  const imgSemRowId = (item) => (item?.kind === "figure" ? `imgsem-${figRowId(item)}` : `imgsem-${imgRowId(item)}`);
  const imgRowKey = (img) => `${imgRowId(img)}:${Number(img?.w) || 0}x${Number(img?.h) || 0}:${paletteKey(img?.palette)}:${img?.failed ? 1 : 0}:${img?.snippet || ""}`;
  const figRowKey = (p) => `${figRowId(p)}:${Number(p?.w) || 0}x${Number(p?.h) || 0}:${paletteKey(p?.palette)}:${p?.failed ? 1 : 0}:${p?.thumb ? 1 : 0}:${p?.text || ""}`;
  const imgSemRowKey = (item) => (item?.kind === "figure" ? `imgsem-${figRowKey(item)}` : `imgsem-${imgRowKey(item)}`);
  const removeResultNode = (node) => {
    if (!node) return;
    releaseRowThumb(node);
    grid?.removeRow?.(node);
    node.remove();
  };
  const tagRow = (node, key) => { if (node && key) rowKeys.set(node, key); return node; };
  const restoreScrollAndActive = (prevScroll, prevActiveKey) => {
    const sh = Number(results.scrollHeight);
    const ch = Number(results.clientHeight);
    const maxScroll = Number.isFinite(sh) && Number.isFinite(ch) && sh > 0 ? Math.max(0, sh - ch) : prevScroll;
    results.scrollTop = Math.max(0, Math.min(prevScroll, maxScroll));
    if (prevActiveKey) {
      const match = [...results.querySelectorAll(".pxd-panel__row")].find((n) => rowKeys.get(n) === prevActiveKey) || null;
      activeRow = match;
      if (activeRow) {
        activeRow.classList.add("pxd-panel__row--active");
        activeRow.setAttribute("aria-selected", "true");
      }
    } else {
      activeRow = null;
    }
    if (picked.length || pickHold) paintFoot();
  };
  const swapRefreshStart = (oldNodes, makeFirst) => {
    const first = makeFirst();
    for (const n of oldNodes) {
      releaseRowThumb(n);
      n.remove();
    }
    grid?.clear();
    return first;
  };
  // R8 LB-d5: covers.stop() also ends the calendar day list's watch; its cells are watched again (they stay put).
  const rewatchDayCovers = () => { for (const r of calendar?.el?.querySelectorAll(".pxd-panel__row--cell") || []) coverWatch(r); };
  const clearResults = () => {
    closeKindMenu();
    unwatchAllGone();
    dropCellQueue();
    covers?.stop();
    pxCovers?.stop();
    rewatchDayCovers();
    picked.length = 0;
    pickAnchor = null;
    pickHold = 0;
    shownLiteralKeys = null;
    shownImgSemKeys = [];
    shownImgSemMore = false;
    shownRoamSemKeys = [];
    grid?.clear();
    releaseContainerThumbs(results);
    results.replaceChildren();
  };
  const decryptAndThumb = async (rawUrl) => {
    if (panelDisposed) return null;
    const file = await Promise.resolve().then(() => host.getFile(rawUrl)).catch(() => null);
    if (!file || panelDisposed) return null;
    let thumb = null;
    try {
      if (typeof thumbCache?.make === "function" && typeof thumbCache?.set === "function") {
        thumb = thumbCache.get?.(rawUrl) || await thumbCache.make(file);
        if (panelDisposed) return null;
        if (thumb) thumb = thumbCache.set(rawUrl, thumb) || thumb;
      } else {
        thumb = await thumbCache?.putFromSource?.(rawUrl, file);
        if (panelDisposed) {
          thumbCache?.delete?.(rawUrl);
          return null;
        }
      }
    } catch { thumb = null; }
    if (panelDisposed) return null;
    return thumb || file;
  };
  const pumpThumbQueue = () => {
    if (panelDisposed || thumbPaused) return;
    while (thumbActive < THUMB_DECRYPT_MAX && thumbQueue.length) {
      const job = thumbQueue.shift();
      if (job.isGone()) continue;
      const cached = thumbCache?.get?.(job.url);
      if (cached) {
        job.apply(cached);
        continue;
      }
      const existing = thumbInflight.get(job.url);
      if (existing) {
        existing.then((blob) => { if (!job.isGone()) job.apply(blob); });
        continue;
      }
      thumbActive += 1;
      const pending = decryptAndThumb(job.url);
      thumbInflight.set(job.url, pending);
      pending.then((blob) => {
        if (thumbInflight.get(job.url) === pending) thumbInflight.delete(job.url);
        thumbActive = Math.max(0, thumbActive - 1);
        if (!job.isGone()) job.apply(blob);
        pumpThumbQueue();
      });
    }
  };
  const pauseThumbs = () => {
    thumbPaused = true;
    thumbPauseTimer?.();
    thumbPauseTimer = timers.later(() => {
      thumbPauseTimer = null;
      thumbPaused = false;
      pumpThumbQueue();
    }, THUMB_PAUSE_MS);
  };
  const loadEncryptedThumb = (rowEl, img, rawUrl) => {
    img.dataset.encSrc = rawUrl;
    img.setAttribute("data-enc-src", rawUrl);
    delete img.dataset.encFailed;
    img.removeAttribute?.("data-enc-failed");
    img.style.visibility = "hidden";
    const markFailed = () => {
      img.dataset.encFailed = "1";
      img.setAttribute?.("data-enc-failed", "1");
      grid?.markBroken?.(rowEl);
    };
    const apiUrl = urlApi();
    if (!apiUrl) { markFailed(); return; }
    const gen = thumbGen;
    const entry = { url: rawUrl, img, objectUrl: "", disposed: false };
    rowThumbs.set(rowEl, entry);
    const isGone = () => entry.disposed || gen !== thumbGen || (rowEl.isConnected === false && root.isConnected !== false);
    const apply = (blob) => {
      if (isGone()) return;
      if (!blob) { markFailed(); return; }
      let objectUrl = "";
      try { objectUrl = apiUrl.createObjectURL(blob); } catch { markFailed(); return; }
      if (!objectUrl) { markFailed(); return; }
      if (isGone()) { revokeUrl(objectUrl); return; }
      delete img.dataset.encFailed;
      img.removeAttribute?.("data-enc-failed");
      rowEl.classList.remove("pxd-panel__row--broken");
      rowEl.removeAttribute?.("data-grid-name");
      entry.objectUrl = objectUrl;
      img.setAttribute("src", objectUrl);
      img.style.visibility = "";
    };
    const cached = thumbCache?.get?.(rawUrl);
    if (cached) {
      apply(cached);
      return;
    }
    const canDecrypt = host?.canGetFile?.() !== false && typeof host?.getFile === "function";
    if (!canDecrypt) { markFailed(); return; }
    thumbQueue.push({ url: rawUrl, isGone, apply });
    pumpThumbQueue();
  };
  const restoreEncryptedThumbs = () => {
    if (host?.graphEncrypted?.() !== true) return;
    for (const img of results.querySelectorAll(".pxd-panel__thumb")) {
      const rawUrl = img.dataset?.encSrc || img.getAttribute("data-enc-src") || "";
      if (!rawUrl || img.getAttribute("src")) continue;
      const rowEl = img.closest?.(".pxd-panel__row") || img.parentNode;
      if (rowEl && !rowThumbs.has(rowEl) && !grid?.isTileDropped?.(rowEl)) loadEncryptedThumb(rowEl, img, rawUrl);
    }
  };
  grid = createPanelGrid({
    doc,
    panel,
    results,
    toggleBtn: gridBtn,
    toggleIcon: gridIcon,
    loadEncryptedThumb,
    releaseRowThumb,
    getActiveRow: () => activeRow,
    defaultWidth: PANEL_WIDTH_DEFAULT,
  });

  // ---- R7 L1-c: card cells. Title and kind paint at once; the lines under them come from on.preview (a batched read on
  // the background budget, visible cells first) and land in a body whose height is reserved.
  let cellIO = null;
  const cellIOs = new Map();
  const previewKeyOf = (string, kind) => {
    const s = String(string || "");
    // R7 L1-h: a page title may hold a line break, so the title match spans lines.
    const page = /^\[\[([\s\S]+)\]\]$/.exec(s);
    if (page && (kind === "page" || kind === "daily")) return `page:${page[1]}`;
    const ref = /^\(\(([^()]+)\)\)$/.exec(s);
    if (ref && kind === "board") return `board:${ref[1]}`;
    if (ref && (kind === "block" || kind === "web")) return `block:${ref[1]}`;
    return "";
  };
  const markInto = (node, text, terms) => {
    node.replaceChildren();
    for (const part of markTerms(text, terms)) {
      if (part.hit) el("mark", "pxd-panel__mark", node, part.text);
      else node.append(part.text);
    }
  };
  // R7 L1-f: on a page or day card each content line is that block: it drags on its own (a drag anywhere else on the
  // card drags the page), carries On board when it is here already, and Show more blocks unfolds the next ten in place.
  const takesLines = (r) => r.dataset.kind === "page" || r.dataset.kind === "daily";
  const paintLines = (r, upto) => {
    const body = r.querySelector(".pxd-panel__cell-body");
    if (!body) return;
    const lines = r.pxdLines || [];
    const take = takesLines(r);
    const terms = queryTerms(input.value);
    let here = null;
    try { here = take ? on.boardRefs?.() || null : null; } catch { here = null; }
    for (const n of [...body.querySelectorAll(".pxd-panel__cell-line, .pxd-panel__cell-moreline")]) {
      if (n.classList.contains("pxd-panel__cell-line--own")) continue;
      n.remove();
    }
    for (const line of lines.slice(0, upto)) {
      const n = el("div", "pxd-panel__cell-line", body);
      if (line.uid) { n.dataset.uid = line.uid; n.setAttribute("data-uid", line.uid); }
      markInto(n, line.text, terms);
      if (take && line.uid) {
        n.classList.add("pxd-panel__cell-line--take");
        n.setAttribute("draggable", "true");
        n.draggable = true;
        const grip = el("span", "bp3-icon bp3-icon-drag-handle-vertical pxd-panel__cell-grip", null);
        grip.setAttribute("aria-hidden", "true");
        n.insertBefore(grip, n.firstChild);
        if (here?.has?.(`((${line.uid}))`)) {
          n.classList.add("pxd-panel__cell-line--on");
          el("span", "pxd-panel__cell-line-on", n, "On board");
        }
      }
    }
    r.pxdShown = Math.min(upto, lines.length);
    if (take && (lines.length > r.pxdShown || r.pxdShown > CELL_LINES)) {
      const row = el("div", "pxd-panel__cell-moreline", body);
      if (lines.length > r.pxdShown) {
        const b = el("button", "pxd-btn pxd-panel__cell-more", row, "Show more blocks");
        b.type = "button";
        b.setAttribute("aria-label", "Show more blocks");
      }
      if (r.pxdShown > CELL_LINES) {
        const b = el("button", "pxd-btn pxd-panel__cell-fewer", row, "Show fewer");
        b.type = "button";
        b.setAttribute("aria-label", "Show fewer blocks");
      }
    }
    r.classList.toggle("pxd-panel__row--unfolded", r.pxdShown > CELL_LINES);
  };
  // Unfold from the cached read (a cache hit returns at once; a dropped cache reads again on the background budget).
  const unfoldCell = (r, more) => {
    if (!more) { paintLines(r, CELL_LINES); return; }
    const next = (r.pxdShown || 0) + CELL_MORE;
    if (typeof on.preview?.request === "function" && r.pxdCellKey) {
      on.preview.request(r.pxdCellKey, (v) => {
        if (Array.isArray(v?.lines)) r.pxdLines = v.lines;
        paintLines(r, next);
      }, { front: true });
    } else paintLines(r, next);
  };
  const paintCell = (r, v) => {
    if (!r.isConnected && root.isConnected !== false) return;
    const body = r.querySelector(".pxd-panel__cell-body");
    if (!body || r.dataset.cellFilled === "1") return;
    r.dataset.cellFilled = "1";
    r.setAttribute("data-cell-filled", "1");
    const terms = queryTerms(input.value);
    const kind = r.dataset.kind || "";
    if (v?.hl) {
      r.classList.add("pxd-panel__row--hl");
      const bar = el("span", "pxd-highlight-bar pxd-panel__cell-bar", r);
      bar.setAttribute("data-color", v.hl.color || "gray");
      bar.setAttribute("aria-hidden", "true");
      if (v.hl.text) markInto(el("div", "pxd-panel__cell-quote", body), v.hl.text, terms);
    } else if (kind === "board" && Array.isArray(v?.items) && v.items.length) {
      const xs = v.items.map((b) => b.x);
      const ys = v.items.map((b) => b.y);
      const x0 = Math.min(...xs);
      const y0 = Math.min(...ys);
      const x1 = Math.max(...v.items.map((b) => b.x + b.w));
      const y1 = Math.max(...v.items.map((b) => b.y + b.h));
      const map = minimapSvg(doc, { v: [x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)], items: v.items, size: 64, pad: 20 });
      map.setAttribute("class", "pxd-view-map pxd-panel__cell-map");
      body.append(map);
    }
    if (kind === "board") { r.pxdBoardSig = boardSig(v); r.pxdBoardCheap = boardCheap(v); r.pxdBoardRead = v; }
    const lines = Array.isArray(v?.lines) ? v.lines : [];
    if (kind === "block" && v?.text && !v.hl) markInto(el("div", "pxd-panel__cell-line pxd-panel__cell-line--own", body), v.text, terms);
    r.pxdLines = lines;
    r.pxdShown = 0;
    paintLines(r, Math.min(CELL_LINES, lines.length));
    const age = r.querySelector(".pxd-panel__cell-age");
    if (age) {
      const parts = [];
      if (kind === "board" && Number.isFinite(v?.count)) parts.push(`${v.count} ${v.count === 1 ? "card" : "cards"}`);
      if (kind === "board" && Number.isFinite(v?.count)) r.pxdCount = v.count;
      if (Number(v?.edited) > 0) parts.push(timeAgo(Number(v.edited), Number(journalNow()) || Date.now()));
      age.textContent = parts.join(" · ");
    }
    try { on.cellPainted?.(r); } catch { /* host */ }
  };
  const requestCell = (r, front) => {
    const key = r.pxdCellKey;
    if (!key || r.dataset.cellFilled === "1" || typeof on.preview?.request !== "function") return;
    on.preview.request(key, (v) => paintCell(r, v), { front });
  };
  // R8 LA-b: board rows follow their board without a new search. Each mark refresh asks the preview reader for every
  // board row (a cache hit costs nothing; an old entry is read again in the background batch, never on the typing
  // path). A board that is gone hides its row, one that came back (Undo) shows it again, and a cell whose count or
  // minimap changed paints again. A delete or a restore drops those cache entries first (boardsChanged).
  // R8 LA-f1: the signature is built once per read and kept on the read; a cheap key (count and box count) rules out
  // most changes before it.
  const boardCheap = (v) => (v?.missing === true ? "gone" : `${Number.isFinite(v?.count) ? v.count : ""}|${Array.isArray(v?.items) ? v.items.length : 0}`);
  const boardSigOf = (v) => (v?.missing === true ? "gone"
    : `${Number.isFinite(v?.count) ? v.count : ""}|${(Array.isArray(v?.items) ? v.items : []).map((b) => `${b.x},${b.y},${b.w},${b.h}`).join(";")}`);
  const boardSig = (v) => {
    if (!v || typeof v !== "object") return boardSigOf(v);
    if (typeof v.pxdSig !== "string") { try { v.pxdSig = boardSigOf(v); } catch { return boardSigOf(v); } }
    return v.pxdSig;
  };
  const boardSame = (r, v) => r.pxdBoardRead === v || (r.pxdBoardCheap === boardCheap(v) && r.pxdBoardSig === boardSig(v));
  // R10 Y2: a board row hidden because its board went watches the board block, so a board brought back by Roam's own
  // undo (after the 12 s Undo window, which tells the library nothing) shows its row again. One watch per hidden row,
  // only while the panel shows; a new search, a close or the board's return ends it.
  const goneWatches = new Map();
  const unwatchGone = (r) => {
    const off = goneWatches.get(r);
    if (!goneWatches.delete(r)) return;
    try { off?.(); } catch { /* host */ }
  };
  const unwatchAllGone = () => { for (const r of [...goneWatches.keys()]) unwatchGone(r); };
  const watchGone = (r) => {
    if (goneWatches.has(r) || typeof host?.watchBlock !== "function" || panel.style.display === "none") return;
    const key = String(r.pxdBoardKey || "");
    const uid = key.startsWith("board:") ? key.slice(6) : "";
    if (!uid) return;
    let off = null;
    try {
      off = host.watchBlock(uid, (after) => {
        if (typeof after?.[":block/string"] !== "string" || !goneWatches.has(r)) return;
        unwatchGone(r);
        try { on.preview?.forget?.(key); } catch { /* host */ }
        r.pxdFollowAsked = null;
        try { on.preview?.request?.(key, (v) => followBoard(r, v)); } catch { /* host */ }
      });
    } catch { off = null; }
    if (typeof off === "function") goneWatches.set(r, off);
  };
  const followBoard = (r, v) => {
    if (!r.isConnected && root.isConnected !== false) return;
    const gone = v?.missing === true;
    if (gone) watchGone(r);
    else unwatchGone(r);
    if (gone !== r.classList.contains("pxd-panel__row--gone")) {
      r.classList.toggle("pxd-panel__row--gone", gone);
      r.style.display = gone || r.classList.contains("pxd-panel__row--narrowed") ? "none" : "";
      if (gone) retireRow(r);
      // R8 LA-f5: the foot's count (and the Not on this board headings) follow a board that went or came back.
      queueFoot();
    }
    if (gone || r.dataset.cellFilled !== "1" || boardSame(r, v)) return;
    r.querySelector(".pxd-panel__cell-body")?.replaceChildren();
    r.dataset.cellFilled = "";
    r.removeAttribute("data-cell-filled");
    paintCell(r, v);
  };
  // R8 LA-f1: runs from boardsChanged, from an open and from a structural mark refresh at most once per preview age;
  // a row whose read is still queued is not asked again (one callback per read).
  let followAt = -Infinity;
  const followBoards = () => {
    if (panel.style.display === "none" || typeof on.preview?.request !== "function") return;
    const now = clockNow();
    followAt = now;
    for (const r of results.querySelectorAll(".pxd-panel__row")) {
      if (!r.pxdBoardKey) continue;
      if (r.pxdFollowAsked != null && now - r.pxdFollowAsked < 2 * PREVIEW_MAX_AGE) continue;
      r.pxdFollowAsked = now;
      on.preview.request(r.pxdBoardKey, (v) => { r.pxdFollowAsked = null; followBoard(r, v); });
    }
  };
  const watchCell = (r) => {
    if (libView !== "cards" || !r.pxdCellKey || r.dataset.cellFilled === "1") return;
    const Ctor = doc.defaultView?.IntersectionObserver || globalThis.IntersectionObserver;
    if (typeof Ctor !== "function") { requestCell(r, false); return; }
    const ioRoot = r.pxdCellRoot || results;
    if (ioRoot !== results) {
      // R7 L2-e: the calendar's day list scrolls on its own, so its cells get their own observer.
      let io = cellIOs.get(ioRoot);
      if (!io) {
        io = new Ctor((entries) => {
          for (const e of entries) {
            if (!e.isIntersecting) continue;
            io.unobserve?.(e.target);
            requestCell(e.target, true);
          }
        }, { root: ioRoot, rootMargin: "160px 0px" });
        cellIOs.set(ioRoot, io);
      }
      io.observe(r);
      return;
    }
    if (!cellIO) {
      cellIO = new Ctor((entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          cellIO?.unobserve?.(e.target);
          requestCell(e.target, true);
        }
      }, { root: results, rootMargin: "160px 0px" });
    }
    cellIO.observe(r);
  };
  const forgetDayCells = () => {
    for (const io of cellIOs.values()) { try { io.disconnect?.(); } catch { /* gone */ } }
    cellIOs.clear();
  };
  function dropCellQueue() {
    try { on.preview?.cancel?.(); } catch { /* host */ }
    try { cellIO?.disconnect?.(); } catch { /* gone */ }
    cellIO = null;
  }
  const makeCell = (r, card, shown, ioRoot = null) => {
    const kind = card.kind || "page";
    r.classList.add("pxd-panel__row--cell");
    r.dataset.kind = kind;
    r.setAttribute("data-kind", kind);
    if (!r.querySelector(".pxd-panel__row-icon") && !card.thumb) {
      const icon = el("span", `bp3-icon bp3-icon-${CELL_ICONS[kind] || "document"} pxd-panel__row-icon pxd-panel__cell-icon`, null);
      icon.setAttribute("aria-hidden", "true");
      r.insertBefore(icon, r.firstChild);
    }
    const terms = queryTerms(input.value);
    const title = r.querySelector(".pxd-panel__row-text");
    if (title && terms.length && typeof shown === "string" && !r.pxdCard) markInto(title, shown, terms);
    // A picture is its own content (picture-first): no body or foot line under it.
    if (!card.thumb) {
      el("div", "pxd-panel__cell-body", r);
      el("span", "pxd-panel__cell-age", r);
    }
    const acts = el("span", "pxd-panel__cell-acts", r);
    const onBoard = r.classList.contains("pxd-panel__row--on");
    const add = el("button", "pxd-btn pxd-iconbtn pxd-panel__cell-add", acts);
    add.type = "button";
    add.setAttribute("aria-label", onBoard ? "Add again" : "Add to board");
    add.setAttribute("title", onBoard ? "Add again" : "Add to board");
    el("span", "bp3-icon bp3-icon-plus", add).setAttribute("aria-hidden", "true");
    const side = el("button", "pxd-btn pxd-iconbtn pxd-panel__cell-side", acts);
    side.type = "button";
    side.setAttribute("aria-label", "Open in sidebar");
    side.setAttribute("title", "Open in sidebar");
    el("span", "bp3-icon bp3-icon-add-column-right", side).setAttribute("aria-hidden", "true");
    if (ioRoot) r.pxdCellRoot = ioRoot;
    // R9 B2: a drawing or shape is never read or rendered by the block preview; its picture comes from roam-plexus.
    if (kind === "drawing" || kind === "shape") {
      r.classList.add("pxd-panel__row--plexus");
      const uid = /^\(\(([^()\s]+)\)\)$/.exec(String(card.string || ""))?.[1] || "";
      r.pxdPlexus = { kind, uid, string: card.string, coverKey: String(card.coverKey || "") };
      coverWatch(r);
      return;
    }
    r.pxdCellKey = previewKeyOf(card.string, kind);
    watchCell(r);
    if (kind === "pdf" && card.url) { r.pxdPdf = { url: card.url, string: card.string }; coverWatch(r); }
  };
  const row = (parent, card, opts = null) => {
    queueFoot();
    const { string, label, text, kind, url, thumb, palette, likeKey, likeName } = card;
    const r = el("div", "pxd-panel__row", parent);
    r.setAttribute("draggable", "true");
    r.draggable = true;
    r.dataset.string = string;
    r.setAttribute("data-string", string);
    if (kind === "board") r.pxdBoardKey = previewKeyOf(string, "board");
    // R8 LA-c: what a key can narrow this row by, and the text the row was found for.
    if (!card.semantic && NARROW_KINDS.has(kind)) {
      r.pxdHay = [text, label, card.title, card.pageTitle, string].filter((v) => v != null && v !== "").join("\n").toLowerCase();
      r.pxdFor = paintText;
    }
    if (card.semantic) {
      r.classList.add("pxd-panel__row--sem");
      if (card.imgSemantic) {
        r.dataset.imgSem = "1";
        r.setAttribute("data-img-sem", "1");
      }
      const sem = el("span", "pxd-panel__sem", r, "≈");
      sem.setAttribute("title", "Found by meaning");
      sem.setAttribute("aria-label", "Found by meaning");
    }
    if (kind === "pdf" && typeof on.pdfName === "function") {
      r.classList.add("pxd-panel__row--pdf");
      r.dataset.pdfUrl = url || "";
      r.setAttribute("data-pdf-url", url || "");
      el("span", "bp3-icon bp3-icon-document pxd-panel__row-icon", r).setAttribute("aria-hidden", "true");
      r.pxdCard = card;
      paintPdf(r, card, queryTerms(input.value));
    }
    if (label && !thumb && !r.pxdCard) el("span", "pxd-panel__row-label", r, label);
    let thumbImg = null;
    if (thumb) {
      r.classList.add("pxd-panel__row--image");
      const img = el("img", "pxd-panel__thumb", r);
      thumbImg = img;
      img.setAttribute("alt", "");
      img.setAttribute("loading", "lazy");
      img.setAttribute("decoding", "async");
      img.setAttribute("width", "40");
      img.setAttribute("height", "40");
      if (host?.graphEncrypted?.() === true && isEncryptedUploadUrl(thumb)) loadEncryptedThumb(r, img, thumb);
      else img.setAttribute("src", thumb);
    }
    let shown = text;
    if (kind === "pdf" && url) {
      try { shown = on.pdfTitle?.(url) || text; } catch { shown = text; }
    }
    if (r.pxdCard) {
      // paintPdf drew the title column.
    } else if (thumb) {
      const col = el("span", "pxd-panel__row-col", r);
      const title = el("span", `pxd-panel__row-text pxd-panel__row-text--${kind || "page"}`, col);
      title.append(shown);
      if (card.count > 1) {
        const badge = el("span", "pxd-panel__row-count", title, ` ×${card.count}`);
        badge.setAttribute("title", `In ${card.count} blocks`);
      }
      if (card.snippet) {
        const q = splitImageQuery(input.value);
        const snipNeedle = [...q.words, ...q.textOnly].join(" ");
        paintSnippet(el("span", "pxd-panel__row-text pxd-panel__row-snip", col), partSnippet(card.snippet, snipNeedle));
      }
      if (label) el("span", "pxd-panel__row-label pxd-panel__row-sub", col, label);
    } else {
      el("span", `pxd-panel__row-text pxd-panel__row-text--${kind || "page"}`, r, shown);
    }
    paletteDots(r, palette);
    likeButton(r, likeKey, likeName);
    if (thumb && kind === "image") kindControls(r, card.kindKey, card.pictureKind, card.pictureKindHand);
    if (card.meta && sort !== DEFAULT_SORT) {
      const line = metaLine(card, sort, journalNow());
      if (line) { r.classList.add("pxd-panel__row--meta"); el("span", "pxd-panel__row-meta", r, line); }
    }
    if (on.isOnBoard?.(string)) {
      r.classList.add("pxd-panel__row--on");
      el("span", "pxd-panel__row-on", r, "On board");
    }
    const sizeNow = () => {
      const known = knownSize(card);
      if (known || !thumbImg || !url) return known;
      if (thumbImg.getAttribute?.("src") !== url) return null;
      const w = Number(thumbImg.naturalWidth);
      const h = Number(thumbImg.naturalHeight);
      return w > 0 && h > 0 ? { w, h } : null;
    };
    r.pxdEntry = () => {
      const size = sizeNow();
      return size ? { string, w: size.w, h: size.h } : { string };
    };
    listenRow(r, "click", (event) => {
      event.stopPropagation();
      const t = event.target;
      // IMG-1: Change kind opens the kind menu; it adds nothing.
      const kindBtn = t?.closest?.(".pxd-panel__row-kind");
      if (kindBtn) { openKindMenu(kindBtn); return; }
      // R7 L1-f: Show more blocks / Show fewer fold the card's lines in place; they add nothing.
      if (t?.closest?.(".pxd-panel__cell-more")) { unfoldCell(r, true); return; }
      if (t?.closest?.(".pxd-panel__cell-fewer")) { unfoldCell(r, false); return; }
      // R7 L1-d: on a cell, Cmd/Ctrl-click picks it; Shift-click extends the picks (with no picks it opens the sidebar).
      if (r.classList.contains("pxd-panel__row--cell") && !t?.closest?.(".pxd-panel__cell-acts")) {
        if (event.metaKey === true || event.ctrlKey === true) { togglePick(r); return; }
        if (event.shiftKey === true && livePicks().length) { rangePick(r); return; }
      }
      if (picked.length) clearPicks();
      // R7 L1-c: the sidebar button and Shift-click open the item in Roam's sidebar.
      if (t?.closest?.(".pxd-panel__cell-side") || (event.shiftKey === true && (typeof on.openInSidebar === "function" || r.pxdPlexus?.kind === "drawing"))) {
        // R9 B2: a drawing opens through roam-plexus; when that fails it opens as a block in the sidebar.
        let opened = false;
        if (r.pxdPlexus?.kind === "drawing" && r.pxdPlexus.uid) {
          try { opened = on.plexus?.open?.(r.pxdPlexus.uid, { sidebar: true }) === true; } catch { opened = false; }
        }
        if (!opened) { try { on.openInSidebar?.(string); } catch { /* host */ } }
        return;
      }
      // A click on an item already on the board goes to that card; + (Add again) still adds a second one.
      const forceAdd = Boolean(t?.closest?.(".pxd-panel__cell-add"));
      if (!forceAdd && typeof on.goToCard === "function" && on.isOnBoard?.(string)) {
        if (on.goToCard(string) !== false) return;
      }
      const size = sizeNow();
      if (size) on.addBeside?.(string, size);
      else on.addBeside?.(string);
      r.classList.add("pxd-panel__row--on");
      // R10 Y2: Not on this board hides the row just added: focus does not stay on it (or fall to the page).
      if (isHiddenRow(r)) focusPastHidden(r);
    });
    listenRow(r, "dragstart", (event) => {
      try {
        // R7 L1-f: a drag that starts on a content line of a page or day card takes that block.
        const line = event.target?.closest?.(".pxd-panel__cell-line--take");
        const lineUid = line && r.contains?.(line) ? (line.dataset?.uid || line.getAttribute?.("data-uid") || "") : "";
        if (lineUid) {
          const ref = `((${lineUid}))`;
          const lineText = (r.pxdLines || []).find((x) => x.uid === lineUid)?.text || line.textContent || "";
          event.stopPropagation?.();
          event.dataTransfer?.setData?.(CARD_MIME, ref);
          event.dataTransfer?.setData?.("text/plain", ref);
          if (event.dataTransfer) event.dataTransfer.effectAllowed = "copy";
          startCardDrag(event, line, { string: ref, title: lineText, kind: "block", what: inHand({ kind: "line", title: lineText }), owner: r });
          return;
        }
        const size = sizeNow();
        const title = typeof shown === "string" ? shown : String(text ?? "");
        // R7 L1-d: a drag from a picked cell carries every picked cell, in pick order, the grabbed one first.
        const stack = r.classList.contains("pxd-panel__row--picked") && livePicks().length > 1
          ? [r, ...picked.filter((c) => c !== r)]
          : null;
        if (stack) {
          const list = stack.map(entryOf).filter((e) => e.string);
          event.dataTransfer?.setData?.(CARD_MIME, JSON.stringify({ list }));
          event.dataTransfer?.setData?.("text/plain", list.map((e) => e.string).join("\n"));
          if (event.dataTransfer) event.dataTransfer.effectAllowed = "copy";
          startCardDrag(event, r, { string, title, kind: thumb ? "image" : (kind || "page"), size, count: list.length, strings: list.map((e) => e.string), rows: stack });
          return;
        }
        const cardPayload = size ? JSON.stringify({ string, w: size.w, h: size.h }) : string;
        event.dataTransfer?.setData?.(CARD_MIME, cardPayload);
        event.dataTransfer?.setData?.("text/plain", string);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = "copy";
        const what = r.classList.contains("pxd-panel__row--cell") ? inHand({ kind: kind === "block" ? "line" : kind, title }) : "";
        startCardDrag(event, r, { string, title, kind: thumb ? "image" : (kind || "page"), size, what });
      } catch { /* stub */ }
    });
    listenRow(r, "dragend", endCardDrag);
    if ((parent === results || opts?.cell) && CELL_ICONS[kind || "page"]) makeCell(r, card, shown, opts?.cellRoot || null);
    if (parent === results) {
      if (thumbImg) {
        const enc = host?.graphEncrypted?.() === true && isEncryptedUploadUrl(thumb);
        grid.addTile(r, {
          img: thumbImg,
          size: knownSize(card),
          name: shown,
          page: /^in\s+/i.test(String(label || "")) ? label : "",
          snippet: card.snippet || "",
          encUrl: enc ? thumb : "",
        });
      } else {
        grid.noteOther(r);
      }
    }
    return r;
  };

  function pictureUrl(value) {
    const s = String(value || "");
    return /^(https?:|blob:|file:|\/|data:image\/)/.test(s) ? s : "";
  }

  function paintSnippet(node, snip) {
    if (!node || !snip) return;
    if (snip.before) node.append(snip.before);
    if (snip.hit) el("mark", "pxd-panel__mark", node, snip.hit);
    if (snip.after) node.append(snip.after);
  }

  const pdfTextRow = (parent, hit) => {
    const r = el("div", "pxd-panel__row pxd-panel__row--pdftext", parent);
    r.dataset.url = hit.url || "";
    r.setAttribute("data-url", hit.url || "");
    const chip = el("button", "pxd-panel__page-chip", r, `p. ${hit.page}`);
    chip.type = "button";
    chip.setAttribute("aria-label", `Page ${hit.page}`);
    const col = el("span", "pxd-panel__row-col", r);
    if (hit.title) el("span", "pxd-panel__row-text pxd-panel__row-title", col, hit.title);
    const body = el("span", "pxd-panel__row-text pxd-panel__row-text--part", col);
    paintSnippet(body, hit.snippet);
    const shot = pictureUrl(hit.thumb);
    if (shot) {
      const img = el("img", "pxd-panel__thumb", r);
      img.setAttribute("src", shot);
      img.setAttribute("alt", "");
      img.setAttribute("loading", "lazy");
    }
    r.setAttribute("title", PDF_TEXT_OPEN_TIP);
    if (parent === results) grid.noteOther(r);
    if (hit.pdfUid) {
      r.setAttribute("draggable", "true");
      r.draggable = true;
    }
    const activate = (event) => {
      event.stopPropagation();
      const add = event.shiftKey === true;
      try {
        if (typeof on.openPdfText === "function") on.openPdfText(hit, { add, needle: input.value });
        else on.openPdfHit?.(hit);
      } catch { /* host */ }
      r.classList.add("pxd-panel__row--on");
    };
    r.pxdActivate = activate;
    listenRow(chip, "click", activate);
    listenRow(r, "click", activate);
    if (hit.pdfUid) {
      listenRow(r, "dragstart", (event) => {
        try {
          const ref = `((${hit.pdfUid}))`;
          event.dataTransfer?.setData?.(CARD_MIME, ref);
          event.dataTransfer?.setData?.("text/plain", ref);
          if (event.dataTransfer) event.dataTransfer.effectAllowed = "copy";
          startCardDrag(event, r, { string: ref, title: hit.title || `p. ${hit.page}`, kind: "pdf" });
        } catch { /* stub */ }
      });
      listenRow(r, "dragend", endCardDrag);
    }
    return r;
  };

  const partRow = (parent, part, needle) => {
    const r = el("div", "pxd-panel__row pxd-panel__row--part", parent);
    r.setAttribute("draggable", "true");
    r.draggable = true;
    r.dataset.part = part.blockId;
    r.setAttribute("data-part", part.blockId);
    r.dataset.kind = part.kind;
    const head = el("div", "pxd-panel__part-head", r);
    if (part.semantic) {
      r.classList.add("pxd-panel__row--sem");
      r.dataset.imgSem = "1";
      r.setAttribute("data-img-sem", "1");
      const sem = el("span", "pxd-panel__sem", head, "≈");
      sem.setAttribute("title", "Found by meaning");
      sem.setAttribute("aria-label", "Found by meaning");
    }
    el("span", `pxd-panel__badge pxd-panel__badge--${part.kind}`, head, PART_LABELS[part.kind] || part.kind);
    el("span", "pxd-panel__row-label", head, `p. ${part.page} · ${part.docTitle || "PDF"}`);
    const chip = el("button", "pxd-panel__page-chip", head, `p. ${part.page}`);
    chip.type = "button";
    chip.setAttribute("aria-label", `Page ${part.page}`);
    if (typeof on.askPart === "function") {
      const ask = el("button", "pxd-panel__row-act", head);
      ask.setAttribute("type", "button");
      ask.setAttribute("aria-label", "Ask AI");
      ask.setAttribute("title", "Ask AI");
      const mark = askAiIcon(doc, 16);
      if (mark) ask.append(mark);
      listenRow(ask, "click", (event) => { event.stopPropagation(); on.askPart(part); });
    }
    if (part.kind === "figure" && typeof on.chartPart === "function") {
      const chart = el("button", "pxd-panel__row-act pxd-panel__row-chart", head);
      chart.setAttribute("type", "button");
      chart.setAttribute("aria-label", "Chart to table");
      chart.setAttribute("title", "Chart → table");
      el("span", "bp3-icon bp3-icon-timeline-line-chart", chart).setAttribute("aria-hidden", "true");
      listenRow(chart, "click", (event) => { event.stopPropagation(); on.chartPart(part); });
    }
    if (typeof on.basketPart === "function") {
      const add = el("button", "pxd-panel__row-act", head, "+");
      add.setAttribute("type", "button");
      add.setAttribute("aria-label", "Add to question");
      add.setAttribute("title", "Add to question");
      listenRow(add, "click", (event) => { event.stopPropagation(); on.basketPart(part); });
    }
    const body = el("span", "pxd-panel__row-text pxd-panel__row-text--part", r);
    paintSnippet(body, partSnippet(part.text, needle));
    const shot = pictureUrl(part.thumb);
    let thumbImg = null;
    if (part.kind === "figure") r.classList.add("pxd-panel__row--image");
    if (shot) {
      const img = el("img", "pxd-panel__thumb", r);
      thumbImg = img;
      img.setAttribute("src", shot);
      img.setAttribute("alt", "");
      img.setAttribute("loading", "lazy");
      img.setAttribute("decoding", "async");
    }
    paletteDots(r, part.palette);
    if (part.kind === "figure" && !part.failed) {
      likeButton(head, part.key, `Figure p. ${part.page}`);
      kindControls(head, part.key, part.pictureKind, part.pictureKindHand);
    }
    const figSize = part.kind === "figure" ? knownSize(part) : null;
    const payload = {
      sha256: part.sha256, engine: part.engine || "builtin", optsHash: part.optsHash || "", ids: [part.blockId],
      pdfUid: part.pdfUid || "", pdfBlockUid: part.pdfUid || "",
      kind: part.kind === "table" || part.kind === "figure" || part.kind === "formula" ? part.kind : "blocks",
      ...(figSize ? figSize : {}),
    };
    const textHit = part.kind !== "figure";
    if (textHit) r.setAttribute("title", PDF_TEXT_OPEN_TIP);
    const openThis = (event) => {
      event.stopPropagation();
      const kindBtn = event.target?.closest?.(".pxd-panel__row-kind");
      if (kindBtn) { openKindMenu(kindBtn); return; }
      if (textHit && typeof on.openPdfText === "function") {
        try {
          on.openPdfText({ ...part, title: part.docTitle || part.title || "", needle: input.value }, { add: event.shiftKey === true, needle: input.value });
        } catch { /* host */ }
      } else if (on.openPart?.(part) !== true) on.addPart?.(payload);
      r.classList.add("pxd-panel__row--on");
    };
    if (textHit && typeof on.openPdfText === "function") r.pxdActivate = openThis;
    listenRow(chip, "click", openThis);
    listenRow(r, "click", openThis);
    listenRow(r, "dragstart", (event) => {
      try {
        const json = JSON.stringify(payload);
        event.dataTransfer?.setData?.(PARSE_MIME, json);
        event.dataTransfer?.setData?.("text/plain", json);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = "copy";
      } catch { /* stub */ }
    });
    if (parent === results) {
      if (part.kind === "figure") {
        grid.addTile(r, {
          img: thumbImg,
          size: figSize,
          name: part.page ? `Figure p. ${part.page}` : "Figure",
          page: part.docTitle || "",
          snippet: part.text || "",
        });
      } else {
        grid.noteOther(r);
      }
    }
    return r;
  };

  const readFilter = () => ({
    text: input.value,
    types: checked.size === ALL_TYPES.length ? [] : ALL_TYPES.filter((t) => checked.has(t)),
    pages: pagesInput.value,
    tag: tagInput.value,
    days: daysInput.value,
    orphan: orphanBox.checked === true,
    ...readMeta(),
  });

  const paintLike = () => {
    likeChip.style.display = like ? "" : "none";
    likeText.textContent = like ? `Like: ${like.name}` : "";
  };
  const imageName = (img) => {
    if (typeof img?.name === "string" && img.name.trim()) return img.name.trim();
    const alt = /!\[([^\]]*)\]/.exec(String(img?.string ?? ""));
    return (alt && alt[1].trim()) || String(img?.pageTitle || "").trim() || "image";
  };
  const imageRowCard = (img) => {
    const base = libraryCard({ kind: "block", uid: img.uid, string: img.string, pageTitle: img.pageTitle });
    const url = img.url || base.url || "";
    const thumb = img.thumb || url || base.thumb || "";
    const text = img.name || base.text;
    const count = Number(img.count) > 1 ? Math.floor(Number(img.count)) : 0;
    const size = knownSize(img);
    return {
      ...base,
      kind: "image",
      text,
      ...(url ? { url } : {}),
      ...(thumb ? { thumb } : {}),
      ...(count > 1 ? { count } : {}),
      ...(size ? size : {}),
      ...(img.semantic ? { semantic: true, imgSemantic: true } : {}),
      palette: img.palette,
      ...(img.failed ? {} : { likeKey: img.key, likeName: imageName(img), kindKey: img.key }),
      ...(img.pictureKind ? { pictureKind: img.pictureKind } : {}),
      ...(img.pictureKindHand ? { pictureKindHand: true } : {}),
      snippet: img.snippet,
    };
  };
  // Similarity mode: the source's vector or palette against every indexed image and figure, nearest first.
  const runSimilar = async (id, { refresh = false } = {}) => {
    if (typeof on.searchImages !== "function") return;
    const paintLikeEmpty = (key, msg) => {
      const nextKeys = [key];
      if (refresh && sameKeys(shownLiteralKeys, nextKeys)) return;
      const oldNodes = refresh ? [...results.children] : null;
      if (!refresh) {
        clearResults();
        activeRow = null;
      } else {
        shownImgSemKeys = [];
        shownImgSemMore = false;
        shownRoamSemKeys = [];
      }
      if (refresh && oldNodes?.length) swapRefreshStart(oldNodes, () => el("div", "pxd-panel__empty", results, msg));
      else el("div", "pxd-panel__empty", results, msg);
      shownLiteralKeys = nextKeys;
    };
    let wantImages = checked.has("image");
    let wantFigures = checked.has("figure");
    if (!wantImages && !wantFigures) {
      if (like.fromBoard) {
        wantImages = true;
        wantFigures = true;
      } else {
        paintLikeEmpty("__like_types__", "Turn on Image or Figure to compare");
        return;
      }
    }
    const filter = readFilter();
    const normFilter = normalizeLibraryFilter(filter);
    const metaActive = metaFilterActive(filter);
    const metaFilter = normalizeMetaFilter(filter);
    const pdfOnlyFilter = metaFilter.parsed || metaFilter.highlights;
    const exclude = splitImageQuery(filter.text).exclude;
    const runImg = wantImages && !pdfOnlyFilter;
    const runFig = wantFigures && !normFilter.tag && !normFilter.days && filter.orphan !== true && !nonParsedMetaActive(metaFilter);
    const base = {
      like: like.source !== undefined ? like.source : like.key,
      images: runImg,
      figures: runFig,
      ...(like.fromBoard ? { fromBoard: true } : {}),
    };
    if (filter.pages && String(filter.pages).trim()) base.pages = filter.pages;
    if (exclude.length) base.exclude = exclude;
    const imgQuery = buildImageQuery(base, normFilter, metaFilter, filter);
    if (metaFilter.parsed) imgQuery.parsed = true;
    if (metaFilter.highlights) imgQuery.highlights = true;
    const imgAc = typeof AbortController === "function" ? new AbortController() : null;
    imgMeaningAbort = imgAc;
    let found = null;
    try { found = await Promise.resolve(on.searchImages(imgQuery, browseLimit, imgAc ? { signal: imgAc.signal } : undefined)); } catch { found = null; }
    if (id !== queryId || !like) return;
    if (found?.similar === false) {
      paintLikeEmpty(
        found.similarFailed ? "__like_failed__" : "__like_waiting__",
        found.similarFailed ? "This picture can't be read" : "This image has no colours yet. Try again in a moment",
      );
      return;
    }
    const images = Array.isArray(found?.images) ? found.images : [];
    const figures = Array.isArray(found?.figures) ? found.figures : [];
    if (!images.length && !figures.length) { paintLikeEmpty("__like_none__", "No similar images"); return; }
    const order = Array.isArray(found?.order) ? found.order : null;
    const items = order
      ? order.map((item) => ({ item, figure: item.kind === "figure" }))
      : [...images.map((item) => ({ item, figure: false })), ...figures.map((item) => ({ item, figure: true }))];
    const hasMore = found?.more === true;
    const nextKeys = [
      ...items.map(({ item, figure }) => (figure ? figRowKey(item) : imgRowKey(item))),
      ...(hasMore ? ["__more__"] : []),
    ];
    if (refresh && sameKeys(shownLiteralKeys, nextKeys)) return;
    const prevScroll = refresh ? (Number(results.scrollTop) || 0) : 0;
    const prevActiveKey = refresh && activeRow && results.contains?.(activeRow) ? (rowKeys.get(activeRow) || "") : "";
    const oldNodes = refresh ? [...results.children] : null;
    if (!refresh) {
      clearResults();
      activeRow = null;
    } else {
      shownImgSemKeys = [];
      shownImgSemMore = false;
      shownRoamSemKeys = [];
    }
    const draw = ({ item, figure }) => (figure
      ? tagRow(partRow(results, item, ""), figRowId(item))
      : tagRow(row(results, imageRowCard(item)), imgRowId(item)));
    if (refresh && oldNodes?.length) {
      grid?.clear();
      draw(items[0]);
      for (const n of oldNodes) { releaseRowThumb(n); n.remove(); }
      for (let i = 1; i < items.length; i += 1) draw(items[i]);
    } else {
      items.forEach(draw);
    }
    shownLiteralKeys = nextKeys;
    showMoreRow({ more: hasMore });
    if (refresh) restoreScrollAndActive(prevScroll, prevActiveKey);
  };
  const startLike = (key, name) => {
    if (related) { related = null; paintRelated(); }
    like = { key, source: key, name: String(name || "image").slice(0, 40), fromBoard: false };
    paintLike();
    searchNow();
  };
  const clearLike = () => {
    if (!like) return;
    like = null;
    paintLike();
    searchNow();
  };
  listen(likeClear, "click", (event) => { event.stopPropagation(); clearLike(); });
  const paintRelated = () => {
    relChip.style.display = related ? "" : "none";
    relText.textContent = related ? `Related to: ${related.label}` : "";
  };
  // Through the panel's one click listener (listenersPerBoard budget). A checkbox is already toggled at click time.
  const searchClick = (event) => {
    const t = event.target;
    if (t === relClear || relClear.contains?.(t)) { related = null; paintRelated(); searchNow(); return; }
    if (t === sortBtn || sortBtn.contains?.(t)) { setPopsOpen(sortPop.style.display === "none" ? "sort" : null); return; }
    if (t === moreBtn || moreBtn.contains?.(t)) { setPopsOpen(moreOpen() ? null : "more"); return; }
    let pick = t?.closest?.("[data-sort]")?.dataset?.sort || t?.getAttribute?.("data-sort");
    if (pick && sortItems.has(pick)) {
      if (pick === sort && SORT_FLIP[pick]) pick = SORT_FLIP[pick];
      sort = normalizeSort(pick);
      try { on.saveSort?.(sort); } catch { /* storage */ }
      paintSort();
      setPopsOpen(null);
      searchNow();
      return;
    }
    if (t === meaningBox) { try { on.saveMeaning?.(meaningBox.checked); } catch { /* storage */ } searchNow(); }
  };

  const cardExcluded = (r, exclude) => {
    if (!exclude?.length || !r) return false;
    let shown = r.text;
    if (r.kind === "pdf" && r.url) {
      try { shown = on.pdfTitle?.(r.url) || r.text; } catch { shown = r.text; }
    }
    const hay = [shown, r.text, r.string, r.title].filter(Boolean).join("\n").toLowerCase();
    return exclude.some((ex) => hay.includes(ex));
  };
  const partExcluded = (p, exclude) => {
    if (!exclude?.length || !p) return false;
    const hay = [p.text, p.docTitle].filter(Boolean).join("\n").toLowerCase();
    return exclude.some((ex) => hay.includes(ex));
  };
  const pdfHitExcluded = (hit, exclude) => {
    if (!exclude?.length || !hit) return false;
    const snip = hit.snippet ? `${hit.snippet.before || ""}${hit.snippet.hit || ""}${hit.snippet.after || ""}` : "";
    const hay = [hit.title, hit.text, snip].filter(Boolean).join("\n").toLowerCase();
    return exclude.some((ex) => hay.includes(ex));
  };
  const buildImageQuery = (base, normFilter, metaFilter, filter) => {
    const out = { ...base };
    if (normFilter.tag) out.tag = normFilter.tag;
    if (normFilter.days) {
      out.days = normFilter.days;
      if (metaFilter.dayMode === "created") out.dayMode = "created";
    }
    if (filter.orphan === true) out.orphan = true;
    if (metaFilter.createdBy) out.createdBy = metaFilter.createdBy;
    if (metaFilter.editedBy) out.editedBy = metaFilter.editedBy;
    if (metaFilter.refs) out.refs = true;
    if (metaFilter.children) out.children = true;
    if (metaFilter.under) out.under = metaFilter.under;
    if (metaFilter.thisBoard) out.thisBoard = true;
    if (metaFilter.parsed) out.parsed = true;
    if (metaFilter.highlights) out.highlights = true;
    return out;
  };
  const nonParsedMetaActive = (metaFilter) => Boolean(
    metaFilter.createdBy || metaFilter.editedBy || metaFilter.refs || metaFilter.children
    || metaFilter.under || metaFilter.thisBoard || metaFilter.highlights
  );
  const semanticRowsFor = (raw, filter, parsedUrls = null, exclude = null) => {
    try {
      const rows = host?.semanticRows?.(raw, filter, LIMIT, { sort, parsedUrls, pdfList: typeof on.pdfList === "function" ? on.pdfList : null })?.rows || [];
      const kept = filter.thisBoard === true ? rows.filter((c) => on.isOnBoard?.(c.string)) : rows;
      return exclude?.length ? kept.filter((c) => !cardExcluded(c, exclude)) : kept;
    } catch { return []; }
  };
  const wantNames = (cards, opts) => {
    const pdfs = (cards || []).filter((c) => c?.kind === "pdf" && c.url);
    if (pdfs.length) { try { on.wantPdfNames?.(pdfs, opts); } catch { /* host */ } }
  };
  // Semantic hits below the keyword rows, deduped against them, each marked ≈.
  const paintSemantic = (id, cards, keywordCards, { refresh = false, restore = null } = {}) => {
    if (id !== queryId || panel.style.display === "none" || tab !== "search") return;
    const extra = mergeSemantic(keywordCards, cards, LIMIT);
    const nextKeys = extra.map(semRowKey);
    results.dataset.semCount = String(extra.length);
    results.setAttribute("data-sem-count", String(extra.length));
    if (refresh && sameKeys(shownRoamSemKeys, nextKeys)) return;
    const liveScroll = refresh ? (Number(results.scrollTop) || 0) : 0;
    const prevScroll = restore && Number(restore.scroll) > liveScroll ? Number(restore.scroll) : liveScroll;
    const liveActiveKey = refresh && activeRow && results.contains?.(activeRow) ? (rowKeys.get(activeRow) || "") : "";
    const prevActiveKey = liveActiveKey || (restore && !activeRow ? (restore.activeKey || "") : "");
    const oldNodes = [...results.querySelectorAll(".pxd-panel__row--sem, .pxd-panel__sem-head")]
      .filter((n) => !(n.dataset?.imgSem || n.getAttribute?.("data-img-sem")));
    if (!extra.length) {
      for (const n of oldNodes) removeResultNode(n);
      shownRoamSemKeys = [];
      if (refresh) restoreScrollAndActive(prevScroll, prevActiveKey);
      return;
    }
    el("div", "pxd-panel__sem-head", results, "By meaning");
    extra.forEach((c) => tagRow(row(results, c), semRowKey(c)));
    for (const n of oldNodes) removeResultNode(n);
    for (const n of [...results.querySelectorAll(".pxd-panel__empty")]) {
      if (n.classList?.contains?.("pxd-panel__hint")) continue;
      n.remove();
    }
    shownRoamSemKeys = nextKeys;
    if (refresh) {
      restoreScrollAndActive(prevScroll, prevActiveKey);
      if (restore) {
        if (activeRow && prevActiveKey && rowKeys.get(activeRow) === prevActiveKey) restore.activeKey = "";
        if ((Number(results.scrollTop) || 0) >= Number(restore.scroll || 0)) restore.scroll = 0;
      }
    }
    wantNames(extra, { front: true });
  };
  let imgMeaningAbort = null;
  let imgHintShown = false;
  const paintImageMeaning = (id, items, needle, literalKeys, hadImgGroup, { refresh = false, restore = null } = {}) => {
    if (id !== queryId || panel.style.display === "none" || tab !== "search") return;
    const list = Array.isArray(items) ? items : (Array.isArray(items?.rows) ? items.rows : []);
    const wantMore = Boolean(!Array.isArray(items) && items?.more === true);
    const seen = new Set(literalKeys || []);
    const fresh = [];
    for (const item of list) {
      const key = item?.key || item?.url || item?.blockId || "";
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      fresh.push(item);
    }
    const nextKeys = fresh.map(imgSemRowKey);
    const nextIds = fresh.map(imgSemRowId);
    const syncMeaningMore = () => {
      if (wantMore) {
        if (!results.querySelector(".pxd-panel__show-more")) {
          showMoreRow({ more: true, imgMore: true, before: results.querySelector(".pxd-panel__sem-head") });
        } else if (pendingScroll != null) {
          results.scrollTop = pendingScroll;
          pendingScroll = null;
        }
      } else {
        for (const btn of [...results.querySelectorAll('.pxd-panel__show-more[data-img-more="1"]')]) btn.remove();
        if (pendingScroll != null) {
          results.scrollTop = pendingScroll;
          pendingScroll = null;
        }
      }
      shownImgSemMore = wantMore;
    };
    if (refresh && sameKeys(shownImgSemKeys, nextKeys) && shownImgSemMore === wantMore) {
      if (pendingScroll != null) { results.scrollTop = pendingScroll; pendingScroll = null; }
      return;
    }
    const liveScroll = refresh ? (Number(results.scrollTop) || 0) : 0;
    const prevScroll = restore && Number(restore.scroll) > liveScroll ? Number(restore.scroll) : liveScroll;
    const liveActiveKey = refresh && activeRow && results.contains?.(activeRow) ? (rowKeys.get(activeRow) || "") : "";
    const prevActiveKey = liveActiveKey || (restore && !activeRow ? (restore.activeKey || "") : "");
    const oldSem = [...results.querySelectorAll('[data-img-sem="1"]')];
    if (!fresh.length) {
      if (!oldSem.length) {
        syncMeaningMore();
        return;
      }
      for (const n of oldSem) removeResultNode(n);
      const remainingImages = [...results.querySelectorAll(".pxd-panel__row--image")];
      if (!remainingImages.length) {
        for (const g of [...results.querySelectorAll(".pxd-panel__group")]) {
          if (g.textContent === "Images") g.remove();
        }
      }
      const nonSemRows = [...results.querySelectorAll(".pxd-panel__row")].filter((n) => !(n.dataset?.imgSem || n.getAttribute?.("data-img-sem")));
      if (!nonSemRows.length) el("div", "pxd-panel__empty", results, "No matches");
      shownImgSemKeys = [];
      syncMeaningMore();
      if (refresh) restoreScrollAndActive(prevScroll, prevActiveKey);
      return;
    }
    const anchor = results.querySelector(".pxd-panel__show-more, .pxd-panel__sem-head");
    const place = (node) => {
      if (anchor && anchor.parentNode === results) results.insertBefore(node, anchor);
      return node;
    };
    const isPrefix = refresh && oldSem.length > 0 && nextKeys.length > shownImgSemKeys.length
      && shownImgSemKeys.every((k, i) => nextKeys[i] === k);
    if (isPrefix) {
      for (let i = shownImgSemKeys.length; i < fresh.length; i += 1) {
        const item = fresh[i];
        const node = item.kind === "figure"
          ? partRow(results, { ...item, semantic: true }, needle)
          : row(results, imageRowCard({ ...item, semantic: true }));
        tagRow(node, nextIds[i]);
        place(node);
      }
      shownImgSemKeys = nextKeys;
      syncMeaningMore();
      restoreScrollAndActive(prevScroll, prevActiveKey);
      if (restore) {
        if (activeRow && prevActiveKey && rowKeys.get(activeRow) === prevActiveKey) restore.activeKey = "";
        if ((Number(results.scrollTop) || 0) >= Number(restore.scroll || 0)) restore.scroll = 0;
      }
      return;
    }
    const hasImgHeader = hadImgGroup || [...results.querySelectorAll(".pxd-panel__group")].some((g) => g.textContent === "Images");
    if (!hasImgHeader) {
      const head = el("div", "pxd-panel__group", results, "Images");
      place(head);
    }
    for (let i = 0; i < fresh.length; i += 1) {
      const item = fresh[i];
      const node = item.kind === "figure"
        ? partRow(results, { ...item, semantic: true }, needle)
        : row(results, imageRowCard({ ...item, semantic: true }));
      tagRow(node, nextIds[i]);
      place(node);
    }
    for (const n of oldSem) removeResultNode(n);
    for (const n of [...results.querySelectorAll(".pxd-panel__empty")]) {
      if (n.classList?.contains?.("pxd-panel__hint")) continue;
      n.remove();
    }
    shownImgSemKeys = nextKeys;
    syncMeaningMore();
    if (refresh) {
      restoreScrollAndActive(prevScroll, prevActiveKey);
      if (restore) {
        if (activeRow && prevActiveKey && rowKeys.get(activeRow) === prevActiveKey) restore.activeKey = "";
        if ((Number(results.scrollTop) || 0) >= Number(restore.scroll || 0)) restore.scroll = 0;
      }
    }
  };
  // Parsed PDFs / PDFs with highlights apply to Meaning rows too: the host keeps only the PDF rows that pass.
  const scheduleSemantic = (id, filter, keywordCards, parsedUrls = null, { exclude = null, refresh = false, restore = null } = {}) => {
    const text = String(filter.text || "").trim();
    const sem = on.semantic;
    if (!text || !meaningBox.checked || !semanticOn() || typeof host?.semanticRows !== "function" || typeof sem?.search !== "function") return;
    const cached = sem.peek?.(text);
    if (cached) paintSemantic(id, semanticRowsFor(cached.data, filter, parsedUrls, exclude), keywordCards, { refresh, restore });
    if (cached && !cached.stale) return;
    const wait = Math.max(0, SEMANTIC_PAUSE_MS - (Date.now() - lastInputAt));
    semTimer = timers.later(async () => {
      semTimer = null;
      if (id !== queryId) return;
      const t0 = Date.now();
      let raw = [];
      try {
        raw = await sem.search(text, { onFresh: (data) => paintSemantic(id, semanticRowsFor(data, filter, parsedUrls, exclude), keywordCards, { refresh, restore }) });
      } catch { raw = []; }
      if (id !== queryId) return;
      results.dataset.semMs = String(Date.now() - t0);
      results.setAttribute("data-sem-ms", String(Date.now() - t0));
      paintSemantic(id, semanticRowsFor(raw, filter, parsedUrls, exclude), keywordCards, { refresh, restore });
    }, wait);
  };
  // "Find related": semantic search on a card's text, nothing typed.
  const runRelated = async (id) => {
    clearResults();
    if (!semanticOn()) { el("div", "pxd-panel__empty pxd-panel__hint", results, SEMANTIC_HINT); return; }
    el("div", "pxd-panel__empty", results, "Finding related notes…");
    let raw = [];
    const t0 = Date.now();
    try { raw = await on.semantic.search(related.query); } catch { raw = []; }
    if (id !== queryId || !related) return;
    results.dataset.semMs = String(Date.now() - t0);
    results.setAttribute("data-sem-ms", String(Date.now() - t0));
    const cards = semanticRowsFor(raw, { ...readFilter(), text: "" }).filter((c) => !related.exclude || c.string !== related.exclude);
    clearResults();
    if (!cards.length) { el("div", "pxd-panel__empty", results, "No related notes"); return; }
    cards.forEach((c) => row(results, { ...c, semantic: false }));
    wantNames(cards, { front: true });
  };

  // Browse and type-only lists show LIMIT rows and page by LIMIT on Show more. Any new search starts at LIMIT again.
  let browseLimit = LIMIT;
  let pendingScroll = null;
  const showMoreRow = (pack) => {
    const keepPending = pack?.keepPendingScroll === true;
    if (pendingScroll != null && !keepPending) { results.scrollTop = pendingScroll; pendingScroll = null; }
    paintFoot(pack?.more === true);
    if (pack?.more !== true) return;
    const b = el("button", "pxd-btn pxd-panel__show-more", results, "Show more");
    b.type = "button";
    if (pack.imgMore) {
      b.dataset.imgMore = "1";
      b.setAttribute("data-img-more", "1");
    }
    if (pack.before && pack.before.parentNode === results) results.insertBefore(b, pack.before);
    listenRow(b, "click", (event) => {
      event.stopPropagation();
      browseLimit += LIMIT;
      void runSearch({ quiet: true, more: true });
    });
  };
  // R7 L1-b: under Recent, pages and blocks linked from this board's cards that are not on it yet. The host reads them
  // after the first paint on the background budget; a newer search drops them.
  const loadBoardSuggestions = async (id) => {
    if (typeof on.boardSuggestions !== "function") return;
    let rows = [];
    try { rows = (await on.boardSuggestions(BOARD_SUGGEST_CAP)) || []; } catch { rows = []; }
    if (id !== queryId || tab !== "search" || String(input.value || "").trim() || !Array.isArray(rows) || !rows.length) return;
    for (const n of [...results.querySelectorAll(".pxd-panel__empty")]) n.remove?.();
    el("div", "pxd-panel__section-head pxd-panel__section-head--board", results, "For this board");
    rows.slice(0, BOARD_SUGGEST_CAP).forEach((r) => tagRow(row(results, r), cardRowKey(r)));
    paintFoot();
  };
  // R9 B2: roam-plexus cards under "Drawings" and "Shapes" (one Shapes head per library when there are several).
  const plexusHead = (card, many) => {
    if (card.kind === "drawing" && card.group !== "shape") return "Drawings";
    return many && card.library ? `Shapes: ${card.library}` : "Shapes";
  };
  const paintPlexus = (cards, group) => {
    const libs = new Set(cards.filter((c) => c.kind === "shape" || c.group === "shape").map((c) => c.library || ""));
    let head = null;
    for (const card of cards) {
      const title = plexusHead(card, libs.size > 1);
      if (title !== head) { head = title; group(title)?.classList?.add("pxd-panel__group--plexus"); }
      tagRow(row(results, card), cardRowKey(card));
    }
  };
  const findPlexus = async (text, limit) => {
    const kinds = pxKinds();
    if (!kinds.length) return [];
    try {
      const got = await Promise.resolve(on.plexus.find({ text, kinds, limit }));
      return Array.isArray(got) ? got.filter((c) => c && typeof c.string === "string") : [];
    } catch { return []; }
  };
  const runPlexusOnly = async (id) => {
    const cards = await findPlexus(String(input.value || "").trim(), browseLimit + 1);
    if (id !== queryId) return;
    clearResults();
    activeRow = null;
    const more = cards.length > browseLimit;
    const shown = cards.slice(0, browseLimit);
    if (!shown.length) el("div", "pxd-panel__empty", results, String(input.value || "").trim() ? "No matches" : "No drawings or shapes");
    else paintPlexus(shown, (title) => el("div", "pxd-panel__group", results, title));
    shownLiteralKeys = shown.map(cardRowKey);
    showMoreRow({ more });
  };
  // R10 Y2: a typed search hands the main thread back between its parts (each graph query, the PDF text, the parts
  // index) once a part has run for most of a frame, and a newer search stops the rest. A part that took less runs on.
  let sliceAt = 0;
  const sliceClock = () => (typeof timers?.now === "function" ? timers.now() : (globalThis.performance?.now?.() ?? Date.now()));
  const yieldIfLong = async () => {
    if (sliceClock() - sliceAt < SEARCH_SLICE_MS) return;
    await new Promise((resolve) => { if (typeof setTimeout === "function") setTimeout(resolve, 0); else resolve(); });
    sliceAt = sliceClock();
  };
  const runSearch = async ({ quiet = false, more = false, refresh = false } = {}) => {
    sliceAt = sliceClock();
    paintText = String(input.value || "");
    if (!more && !refresh) browseLimit = LIMIT;
    if (!more) try { on.preview?.cancel?.(); } catch { /* host */ }
    pendingScroll = more ? results.scrollTop : null;
    const filter = readFilter();
    paintMore();
    const id = queryId += 1;
    const started = Date.now();
    if (results.dataset.browse) { delete results.dataset.browse; results.removeAttribute?.("data-browse"); }
    semTimer?.();
    semTimer = null;
    try { imgMeaningAbort?.abort(); } catch { /* ignore */ }
    imgMeaningAbort = null;
    if ((!quiet && !refresh) || (like && !more && !refresh) || related) clearResults();
    if (like) { await runSimilar(id, { refresh }); return; }
    if (related) { await runRelated(id); return; }
    if (checked.size === 0 && !pxKinds().length) { clearResults(); el("div", "pxd-panel__empty", results, "No card types selected"); return; }
    // R9 B2: only Drawings or Shapes picked: the roam-plexus lists answer in memory, with no host search.
    if (checked.size === 0) { await runPlexusOnly(id); return; }
    const hasPages = Boolean(String(filter.pages || "").trim());
    // Browse lists pages by time or title only; "Most linked" and the like would need every page's numbers.
    // R7 L1-b: an empty library is never blank. Best match has nothing to rank, so it lists what was edited last (Recent).
    const browseSort = BROWSE_SORTS.has(sort) ? sort : sort === DEFAULT_SORT ? "edited" : "";
    if (!libraryFilterActive(filter) && !metaFilterActive(filter) && !hasPages && browseSort && typeof host?.browse === "function") {
      let found = null;
      try { found = await Promise.resolve(host.browse(browseSort, LIMIT)); } catch { found = null; }
      if (id !== queryId) return;
      clearResults();
      const list = Array.isArray(found?.rows) ? found.rows : [];
      if (!list.length) el("div", "pxd-panel__empty", results, "No pages");
      else el("div", "pxd-panel__section-head", results, browseSort === "edited" ? "Recent" : sortLabel(browseSort));
      list.forEach((r) => tagRow(row(results, r), cardRowKey(r)));
      paintFoot(false);
      void loadBoardSuggestions(id);
      return;
    }
    // R7 L1-b: Pages or Blocks chips with an empty box. The host will not scan the whole graph for them (not
    // selective), which used to read "No matches". Pages list what was edited last; Blocks alone ask for a word.
    const typeOnly = normalizeLibraryFilter(filter);
    // A host that cannot list recent pages keeps the old search for Pages.
    const pagesBrowse = typeOnly.types.includes("page") && browseSort && typeof host?.browse === "function";
    if (!typeOnly.text && !typeOnly.tag && !typeOnly.days && !typeOnly.orphan && !hasPages && typeOnly.types.length
      && (pagesBrowse || !typeOnly.types.includes("page"))
      && !metaFilterActive(filter) && !librarySelective(filter) && !wantsFilterBrowse(filter)) {
      if (pagesBrowse) {
        let found = null;
        try { found = await Promise.resolve(host.browse(browseSort, LIMIT)); } catch { found = null; }
        if (id !== queryId) return;
        clearResults();
        const list = (Array.isArray(found?.rows) ? found.rows : []).filter((r) => (r?.kind || "page") === "page");
        if (!list.length) el("div", "pxd-panel__empty", results, "No pages");
        else el("div", "pxd-panel__section-head", results, browseSort === "edited" ? "Recent" : sortLabel(browseSort));
        list.forEach((r) => tagRow(row(results, r), cardRowKey(r)));
      } else {
        clearResults();
        el("div", "pxd-panel__empty pxd-panel__hint", results, "Type a word to find blocks");
      }
      paintFoot(false);
      return;
    }
    // Empty box + filters: the filters browse the graph themselves (filter-browse.js).
    if (wantsFilterBrowse(filter) && typeof host?.filterBrowse === "function") { await runFilterBrowse(id, filter, started, { refresh }); return; }
    if (!libraryFilterActive(filter) && !hasPages) {
      clearResults();
      if (on.semantic && !semanticOn()) el("div", "pxd-panel__empty pxd-panel__hint", results, SEMANTIC_HINT);
      return;
    }
    let pack = null;
    const libActive = libraryFilterActive(filter);
    const normFilter = normalizeLibraryFilter(filter);
    const metaActive = metaFilterActive(filter);
    const metaFilter = normalizeMetaFilter(filter);
    const pdfOnlyFilter = metaFilter.parsed || metaFilter.highlights;
    const needle = String(filter.text || "").trim();
    const parsedQuery = splitImageQuery(needle);
    const exclude = parsedQuery.exclude;
    const otherNeedle = positiveSearchText(needle);
    const textOnlyQuery = parsedQuery.textOnly.length > 0 && !otherNeedle;
    const wantImages = typeof on.searchImages === "function" && checked.has("image");
    const wantFigures = typeof on.searchImages === "function" && checked.has("figure");
    // A saved filter of only "pdf" checks no part type, so the old gate never asked for page text.
    // PDF on, with no part type picked, searches the text parts. Figures stay on the image path.
    const textPartKinds = PARSE_PART_TYPES.filter((t) => t !== "figure");
    const explicitKinds = PARSE_PART_TYPES.filter((t) => checked.has(t) && !(wantFigures && t === "figure"));
    const allOn = checked.size === ALL_TYPES.length;
    const wantPdfBody = allOn || checked.has("pdf") || explicitKinds.length > 0;
    const bodySearch = !textOnlyQuery && Boolean(otherNeedle) && !normFilter.tag && !normFilter.days && filter.orphan !== true && !metaActive;
    let pdfHits = [];
    if (bodySearch && wantPdfBody && typeof on.searchPdfText === "function") {
      try {
        const got = on.searchPdfText({ text: otherNeedle, pages: filter.pages }, LIMIT);
        if (Array.isArray(got)) pdfHits = got;
      } catch { pdfHits = []; }
    }
    const useImageSearch = wantImages && !pdfOnlyFilter && (libActive || !hasPages);
    const stripImageFromHost = wantImages;
    const hostTypes = stripImageFromHost ? ALL_TYPES.filter((t) => checked.has(t) && t !== "image") : filter.types;
    const hostFilter = { ...filter, text: otherNeedle, types: hostTypes };
    // R9 B2: with a word and no other filter, roam-plexus drawings and shapes join as their own groups (in memory, in
    // parallel with the host search). Tag, day, page and the "more" filters leave them out this round.
    const pxMixed = Boolean(otherNeedle) && !normFilter.tag && !normFilter.days && filter.orphan !== true && !hasPages
      && !metaActive && !filter.thisBoard && pxKinds().length > 0;
    await yieldIfLong();
    if (id !== queryId) return;
    const pxJob = pxMixed ? findPlexus(otherNeedle, browseLimit) : null;
    // R10 Y2: the host's rows do not wait for roam-plexus. An answer ready by paint time paints in place; a later one
    // joins after the host's groups (a refresh still waits, so its rows do not flicker).
    let pxDone = null;
    if (pxJob) pxJob.then((cards) => { pxDone = cards; }, () => { pxDone = []; });
    try {
      if (textOnlyQuery || (!libActive && hasPages) || (stripImageFromHost && !hostFilter.types.length)) {
        pack = { rows: [], queries: [] };
      } else if (typeof host?.librarySearch === "function") {
        // R10 Y2: the fourth argument lets the host pause between its queries; a host without it answers at once.
        pack = await Promise.resolve(host.librarySearch(hostFilter, browseLimit, { pdfMatch: on.pdfMatch, pdfList: on.pdfList, sort }, { pause: yieldIfLong, stale: () => id !== queryId }));
      } else {
        const q = otherNeedle;
        if (!q) {
          if (!needle) return;
          pack = { rows: [], queries: [] };
        } else {
          const [pages, blocks] = await Promise.all([
            Promise.resolve(host?.searchPages?.(q, LIMIT) || []),
            Promise.resolve(host?.searchBlocks?.(q, LIMIT) || []),
          ]);
          pack = {
            rows: [
              ...(pages || []).map((p) => ({ string: `[[${p.title}]]`, text: p.title, kind: "page", label: "page" })),
              ...(blocks || []).map((b) => libraryCard({ kind: "block", uid: b.uid, string: b.string || "", pageTitle: b.pageTitle })),
            ].slice(0, LIMIT),
            queries: [],
          };
        }
      }
    } catch { /* search failed; show nothing */ }
    if (id !== queryId) return;
    const queries = Array.isArray(pack?.queries) ? pack.queries : [];
    const ms = queries.reduce((max, q) => Math.max(max, Number(q?.ms) || 0), 0);
    results.dataset.queryMs = String(ms);
    results.setAttribute("data-query-ms", String(ms));
    const log = JSON.stringify(queries.map((q) => ({ name: q.name, ms: Math.round((Number(q.ms) || 0) * 10) / 10 })));
    results.dataset.queryLog = log;
    results.setAttribute("data-query-log", log);
    let rows = (Array.isArray(pack?.rows) ? pack.rows : []).slice(0, browseLimit);
    // What only the board knows: on this board, a kept parse, highlights (PDFs only).
    if (filter.thisBoard) rows = rows.filter((r) => on.isOnBoard?.(r.string));
    const parsedUrls = filter.parsed ? await parsedSet() : null;
    if (id !== queryId) return;
    if ((filter.parsed || filter.highlights) && typeof host?.pdfFilter === "function" && (!filter.parsed || parsedUrls)) {
      rows = host.pdfFilter(rows, { parsed: filter.parsed === true, highlights: filter.highlights === true, parsedUrls });
    } else if (filter.parsed || filter.highlights) {
      const pdfs = rows.filter((r) => r.kind === "pdf");
      const keep = await Promise.all(pdfs.map(async (r) => {
        try {
          if (filter.parsed && !(await on.isParsed?.(r.url))) return false;
          if (filter.highlights && !((await on.highlightCount?.(r.string)) > 0)) return false;
          return true;
        } catch { return false; }
      }));
      if (id !== queryId) return;
      const ok = new Set(pdfs.filter((_, i) => keep[i]));
      rows = rows.filter((r) => ok.has(r));
    }
    if (exclude.length) rows = rows.filter((r) => !cardExcluded(r, exclude));
    let pxCards = [];
    let pxLate = false;
    if (pxJob) {
      for (let i = 0; i < 8 && !pxDone; i += 1) await null;
      if (pxDone || refresh) pxCards = pxDone || await pxJob;
      else pxLate = true;
      if (id !== queryId) return;
      if (exclude.length) pxCards = pxCards.filter((r) => !cardExcluded(r, exclude));
      // A drawing or shape found by the host as a plain block shows once, in its own group.
      rows = rows.filter((r) => {
        const uid = r?.kind === "block" ? /^\(\(([^()\s]+)\)\)$/.exec(String(r.string || ""))?.[1] : "";
        if (!uid) return true;
        try { return on.plexus.owns?.(uid) !== true; } catch { return true; }
      });
    }
    let parts = [];
    const figAllowed = !normFilter.tag && !normFilter.days && filter.orphan !== true && !nonParsedMetaActive(metaFilter);
    const kinds = allOn && !wantFigures ? [] : (explicitKinds.length ? explicitKinds : (checked.has("pdf") && (otherNeedle || hasPages) ? textPartKinds : []));
    if (!textOnlyQuery && typeof on.searchParts === "function" && wantPdfBody
      && (otherNeedle || kinds.length || hasPages) && figAllowed) {
      await yieldIfLong();
      if (id !== queryId) return;
      const t0 = Date.now();
      try { parts = (await Promise.resolve(on.searchParts({ text: otherNeedle, kinds, pages: filter.pages }, LIMIT))) || []; } catch { parts = []; }
      if (id !== queryId) return;
      results.dataset.partsMs = String(Date.now() - t0);
    }
    if (exclude.length) parts = parts.filter((p) => !partExcluded(p, exclude));
    let found = { images: [], figures: [] };
    const runImg = useImageSearch;
    const runFig = wantFigures && figAllowed;
    if ((runImg || runFig) && (needle || hasPages || filter.types.length || normFilter.tag || normFilter.days || filter.orphan === true || metaActive)) {
      await yieldIfLong();
      if (id !== queryId) return;
      const imgQuery = buildImageQuery({ text: needle, images: runImg, figures: runFig, pages: filter.pages }, normFilter, metaFilter, filter);
      const imgAc = typeof AbortController === "function" ? new AbortController() : null;
      imgMeaningAbort = imgAc;
      try { found = (await Promise.resolve(on.searchImages(imgQuery, browseLimit, imgAc ? { signal: imgAc.signal } : undefined))) || found; } catch { /* keep none */ }
      if (id !== queryId) return;
      paintKinds?.();
    }
    const covered = new Set();
    for (const part of parts) {
      if (!part || part.kind === "figure") continue;
      const page = Number(part.page) || 0;
      if (part.url) covered.add(`${part.url}\n${page}`);
      if (part.sha256) covered.add(`${part.sha256}\n${page}`);
    }
    pdfHits = pdfHits.filter((hit) => {
      if (!hit) return false;
      if (exclude.length && pdfHitExcluded(hit, exclude)) return false;
      const page = Number(hit.page) || 0;
      if (hit.url && covered.has(`${hit.url}\n${page}`)) return false;
      if (hit.hash && covered.has(`${hit.hash}\n${page}`)) return false;
      return true;
    });
    const images = Array.isArray(found.images) ? found.images : [];
    const figures = Array.isArray(found.figures) ? found.figures : [];
    const textParts = [];
    const figureParts = [];
    for (const part of parts) (part?.kind === "figure" ? figureParts : textParts).push(part);
    const hasImgRows = Boolean(images.length || figureParts.length || figures.length);
    const literalImgKeys = new Set();
    images.forEach((img) => { if (img?.key || img?.url) literalImgKeys.add(img.key || img.url); });
    figureParts.forEach((part) => { if (part?.key || part?.blockId) literalImgKeys.add(part.key || part.blockId); });
    figures.forEach((part) => { if (part?.key || part?.blockId) literalImgKeys.add(part.key || part.blockId); });
    const hasMore = pack?.more === true || found?.more === true;
    const nextLiteralKeys = [
      ...rows.map(cardRowKey),
      ...textParts.map(partRowKey),
      ...pdfHits.map(pdfHitKey),
      ...images.map(imgRowKey),
      ...figureParts.map(figRowKey),
      ...figures.map(figRowKey),
      ...pxCards.map(cardRowKey),
      ...(hasMore ? ["__more__"] : []),
    ];
    const partNeedle = otherNeedle || needle;
    const figNeedle = [...parsedQuery.words, ...parsedQuery.textOnly].join(" ") || needle;
    const semFilter = { ...filter, text: otherNeedle };
    const handleMeaning = (restore = null) => {
      if (found?.meaning && typeof found.meaning.then === "function") {
        Promise.resolve(found.meaning).then((extra) => {
          if (id !== queryId) return;
          paintImageMeaning(id, extra, figNeedle, literalImgKeys, hasImgRows, { refresh, restore });
        }, () => {});
      } else if (refresh && shownImgSemKeys.length) {
        paintImageMeaning(id, [], figNeedle, literalImgKeys, hasImgRows, { refresh: true, restore });
      }
    };
    if (refresh && sameKeys(shownLiteralKeys, nextLiteralKeys)) {
      for (const r of results.querySelectorAll(".pxd-panel__row")) if (r.pxdHay != null) r.pxdFor = paintText;
      if (!textOnlyQuery) scheduleSemantic(id, semFilter, rows, parsedUrls, { exclude, refresh: true });
      handleMeaning();
      return;
    }
    const prevScroll = refresh ? (Number(results.scrollTop) || 0) : 0;
    const prevActiveKey = refresh && activeRow && results.contains?.(activeRow) ? (rowKeys.get(activeRow) || "") : "";
    const hadImgHint = refresh && Boolean(results.querySelector(".pxd-panel__img-hint"));
    const oldNodes = refresh ? [...results.children] : null;
    if (!refresh) {
      clearResults();
      activeRow = null;
    } else {
      shownImgSemKeys = [];
      shownImgSemMore = false;
      shownRoamSemKeys = [];
    }
    const anyHit = rows.length || textParts.length || pdfHits.length || images.length || figureParts.length || figures.length || pxCards.length;
    const group = (title) => el("div", "pxd-panel__group", results, title);
    let swapped = !refresh || !oldNodes?.length;
    const startWith = (makeFirst) => {
      if (swapped) return makeFirst();
      swapped = true;
      return swapRefreshStart(oldNodes, makeFirst);
    };
    if (!anyHit) startWith(() => el("div", "pxd-panel__empty", results, "No matches"));
    if (rows.length) {
      startWith(() => group("Cards"));
      rows.forEach((r) => tagRow(row(results, r), cardRowKey(r)));
    }
    if (textParts.length || pdfHits.length) {
      startWith(() => group("PDF text"));
      textParts.forEach((part) => tagRow(partRow(results, part, partNeedle), partRowKey(part)));
      pdfHits.forEach((hit) => tagRow(pdfTextRow(results, hit), pdfHitKey(hit)));
    }
    if (hasImgRows) {
      startWith(() => group("Images"));
      images.forEach((img) => tagRow(row(results, imageRowCard(img)), imgRowId(img)));
      figureParts.forEach((part) => tagRow(partRow(results, part, figNeedle), figRowId(part)));
      figures.forEach((part) => tagRow(partRow(results, part, figNeedle), figRowId(part)));
      if (!DEPOT_BUILD && (!imgHintShown || hadImgHint) && typeof on.imageVectorsOn === "function" && !on.imageVectorsOn()
        && parsedQuery.words.length > 0) {
        imgHintShown = true;
        el("div", "pxd-panel__empty pxd-panel__hint pxd-panel__img-hint", results, IMAGE_VECTORS_HINT);
      }
    }
    if (pxCards.length) {
      let firstHead = true;
      paintPlexus(pxCards, (title) => {
        if (!firstHead) return group(title);
        firstHead = false;
        let node = null;
        startWith(() => { node = group(title); return node; });
        return node;
      });
    }
    shownLiteralKeys = nextLiteralKeys;
    const waitMeaningScroll = Boolean(pendingScroll != null && !anyHit && found?.meaning && typeof found.meaning.then === "function");
    showMoreRow({ more: hasMore, keepPendingScroll: waitMeaningScroll });
    let pendingRestore = null;
    if (refresh) {
      restoreScrollAndActive(prevScroll, prevActiveKey);
      const scrollShort = (Number(results.scrollTop) || 0) < prevScroll;
      const missingActive = Boolean(prevActiveKey) && !activeRow;
      if (scrollShort || missingActive) {
        pendingRestore = { scroll: scrollShort ? prevScroll : 0, activeKey: missingActive ? prevActiveKey : "" };
      }
    }
    results.dataset.paintMs = String(Date.now() - started);
    results.setAttribute("data-paint-ms", String(Date.now() - started));
    // The whole PDF list is read only when PDFs are what the user filters for.
    wantNames(rows, { front: true, all: checked.has("pdf") && checked.size < ALL_TYPES.length });
    if (!textOnlyQuery) scheduleSemantic(id, semFilter, rows, parsedUrls, { exclude, refresh, restore: pendingRestore });
    handleMeaning(pendingRestore);
    if (pxLate) pxJob.then((cards) => joinPlexus(id, exclude.length ? cards.filter((r) => !cardExcluded(r, exclude)) : cards), () => {});
  };
  // R10 Y2: roam-plexus groups that answered after the host's rows painted: after the literal groups, before Show more
  // and the by-meaning rows.
  const joinPlexus = (id, cards) => {
    if (id !== queryId || !Array.isArray(cards) || !cards.length || panel.style.display === "none" || tab !== "search") return;
    const isTail = (n) => ["pxd-panel__show-more", "pxd-panel__sem-head", "pxd-panel__row--sem", "pxd-panel__img-hint"].some((c) => n.classList?.contains?.(c));
    const anchor = [...results.children].find(isTail) || null;
    const had = new Set(results.children);
    paintPlexus(cards, (title) => el("div", "pxd-panel__group", results, title));
    if (anchor) for (const n of [...results.children]) if (!had.has(n)) results.insertBefore(n, anchor);
    for (const n of [...results.querySelectorAll(".pxd-panel__empty")]) if (!n.classList?.contains?.("pxd-panel__hint")) n.remove();
    const keys = (shownLiteralKeys || []).filter((k) => k !== "__more__");
    const more = (shownLiteralKeys || []).includes("__more__");
    shownLiteralKeys = [...keys, ...cards.map(cardRowKey), ...(more ? ["__more__"] : [])];
    queueFoot();
  };

  // The local parse store's PDF urls (Parsed PDFs). Null when the board does not say.
  const parsedSet = async () => {
    if (typeof on.parsedUrls !== "function") return null;
    try { const got = await on.parsedUrls(); return got instanceof Set ? got : new Set(Array.isArray(got) ? got : []); } catch { return null; }
  };
  const runFilterBrowse = async (id, filter, started, { refresh = false } = {}) => {
    const parsedUrls = filter.parsed ? await parsedSet() : null;
    if (id !== queryId) return;
    const normFilter = normalizeLibraryFilter(filter);
    const metaFilter = normalizeMetaFilter(filter);
    const pdfOnlyFilter = metaFilter.parsed || metaFilter.highlights;
    const wantImages = typeof on.searchImages === "function" && checked.has("image");
    const wantFigures = typeof on.searchImages === "function" && checked.has("figure");
    const figAllowed = !normFilter.tag && !normFilter.days && filter.orphan !== true && !nonParsedMetaActive(metaFilter);
    const useImageSearch = wantImages && !pdfOnlyFilter;
    const runFig = wantFigures && figAllowed;
    const stripImageFromHost = wantImages;
    const hostFilter = stripImageFromHost
      ? { ...filter, types: ALL_TYPES.filter((t) => checked.has(t) && t !== "image") }
      : filter;
    let pack = null;
    try {
      if (stripImageFromHost && !hostFilter.types.length) {
        pack = { rows: [], queries: [] };
      } else {
        pack = await Promise.resolve(host.filterBrowse(hostFilter, browseLimit, {
          sort,
          parsedUrls,
          pdfList: typeof on.pdfList === "function" ? on.pdfList : null,
          keep: filter.thisBoard ? (s) => on.isOnBoard?.(s) === true : null,
        }));
      }
    } catch { pack = null; }
    if (id !== queryId) return;
    let images = [];
    let figures = [];
    let found = null;
    if (useImageSearch || runFig) {
      const imgAc = typeof AbortController === "function" ? new AbortController() : null;
      imgMeaningAbort = imgAc;
      try {
        found = await Promise.resolve(on.searchImages(buildImageQuery({
          text: "",
          images: useImageSearch,
          figures: runFig,
          pages: filter.pages,
        }, normFilter, metaFilter, filter), browseLimit, imgAc ? { signal: imgAc.signal } : undefined));
      } catch { found = null; }
      if (id !== queryId) return;
      images = Array.isArray(found?.images) ? found.images : [];
      figures = Array.isArray(found?.figures) ? found.figures : [];
    }
    const queries = Array.isArray(pack?.queries) ? pack.queries : [];
    const log = JSON.stringify(queries.map((q) => ({ name: q.name, ms: Math.round((Number(q.ms) || 0) * 10) / 10 })));
    results.dataset.queryLog = log;
    results.setAttribute("data-query-log", log);
    const rows = Array.isArray(pack?.rows) ? pack.rows : [];
    const hasMore = pack?.more === true || Boolean(found?.more === true);
    const nextLiteralKeys = [
      ...rows.map(cardRowKey),
      ...images.map(imgRowKey),
      ...figures.map(figRowKey),
      ...(hasMore ? ["__more__"] : []),
    ];
    if (refresh && sameKeys(shownLiteralKeys, nextLiteralKeys)) return;
    const prevScroll = refresh ? (Number(results.scrollTop) || 0) : 0;
    const prevActiveKey = refresh && activeRow && results.contains?.(activeRow) ? (rowKeys.get(activeRow) || "") : "";
    const oldNodes = refresh ? [...results.children] : null;
    if (!refresh) clearResults();
    else {
      shownImgSemKeys = [];
      shownRoamSemKeys = [];
    }
    let swapped = !refresh || !oldNodes?.length;
    const startWith = (makeFirst) => {
      if (swapped) return makeFirst();
      swapped = true;
      return swapRefreshStart(oldNodes, makeFirst);
    };
    if (pack?.defaulted && rows.length) startWith(() => el("div", "pxd-panel__empty pxd-panel__hint pxd-panel__window", results, DEFAULT_WINDOW_NOTE));
    if (!rows.length && !images.length && !figures.length) startWith(() => el("div", "pxd-panel__empty", results, browseEmptyText(pack?.spec)));
    if (images.length || figures.length) {
      if (rows.length) startWith(() => el("div", "pxd-panel__group", results, "Cards"));
      rows.forEach((r) => tagRow(row(results, r), cardRowKey(r)));
      startWith(() => el("div", "pxd-panel__group", results, "Images"));
      images.forEach((img) => tagRow(row(results, imageRowCard(img)), imgRowId(img)));
      figures.forEach((part) => tagRow(partRow(results, part, ""), figRowId(part)));
    } else if (rows.length) {
      if (!swapped) {
        swapped = true;
        grid?.clear();
        tagRow(row(results, rows[0]), cardRowKey(rows[0]));
        for (const n of oldNodes) { releaseRowThumb(n); n.remove(); }
        for (let i = 1; i < rows.length; i += 1) tagRow(row(results, rows[i]), cardRowKey(rows[i]));
      } else {
        rows.forEach((r) => tagRow(row(results, r), cardRowKey(r)));
      }
    }
    shownLiteralKeys = nextLiteralKeys;
    showMoreRow({ more: hasMore });
    if (refresh) restoreScrollAndActive(prevScroll, prevActiveKey);
    results.dataset.browse = "filter";
    results.setAttribute("data-browse", "filter");
    results.dataset.paintMs = String(Date.now() - started);
    results.setAttribute("data-paint-ms", String(Date.now() - started));
    wantNames(rows, { front: true });
  };

  let refreshTimer = null;
  // R8 LA-c: rows already listed follow the typed text at once, before any query: a row found for other text hides when
  // it does not hold every word, and shows again when it does (Backspace). The query that follows is the truth.
  const narrowKey = (v) => String(v || "").trim().replace(/\s+/g, " ").toLowerCase();
  const narrowRows = () => {
    if (tab !== "search" || like || related) return;
    const text = String(input.value || "");
    const parsed = splitImageQuery(text);
    const terms = parsed.exclude.length || parsed.textOnly.length ? [] : queryTerms(positiveSearchText(text));
    const now = narrowKey(text);
    let changed = false;
    for (const r of results.querySelectorAll(".pxd-panel__row")) {
      if (r.pxdHay == null) continue;
      const hide = terms.length > 0 && narrowKey(r.pxdFor) !== now && !terms.every((w) => r.pxdHay.includes(w));
      if (hide === r.classList.contains("pxd-panel__row--narrowed")) continue;
      changed = true;
      r.classList.toggle("pxd-panel__row--narrowed", hide);
      r.style.display = hide || r.classList.contains("pxd-panel__row--gone") ? "none" : "";
      if (hide) retireRow(r);
    }
    // The foot's count and the Not on this board headings follow the rows a key hid or showed.
    if (changed) queueFoot();
  };
  // A key adds or removes one character anywhere in the text; a paste or a new text set at once is not a key.
  const oneCharEdit = (a, b) => {
    const [short, long] = a.length < b.length ? [a, b] : [b, a];
    if (long.length - short.length !== 1) return false;
    let i = 0;
    while (i < short.length && short[i] === long[i]) i += 1;
    return short.slice(i) === long.slice(i + 1);
  };
  const quietGap = () => (keyLike && keyGaps.length
    ? Math.min(QUIET_MAX_MS, Math.max(DEBOUNCE_MS, Math.round(Math.max(...keyGaps) * QUIET_FACTOR)))
    : DEBOUNCE_MS);
  const scheduleSearch = () => {
    refreshTimer?.();
    refreshTimer = null;
    debounce?.();
    pdfRefreshTimer?.();
    pdfRefreshTimer = null;
    debounce = timers.later(() => {
      debounce = null;
      pdfRefreshAt = clockNow();
      void runSearch().then(narrowRows, () => {});
    }, quietGap());
  };
  // R8 LA-e: one PDF-text refresh at a time, at most once per PDF_REFRESH_GAP_MS. A typed search on its way covers it;
  // inside the quiet gap after a key it waits for the gap to end. It reads the index as it is when it runs, so the one
  // that follows the last notice sees the finished index.
  const runPdfRefresh = () => {
    pdfRefreshTimer = null;
    if (!api.isOpen() || tab !== "search" || related || like || debounce) return;
    const sinceKey = clockNow() - lastInputClock;
    if (lastInputClock && sinceKey < quietGap()) {
      pdfRefreshTimer = timers.later(runPdfRefresh, quietGap() - sinceKey);
      return;
    }
    pdfRefreshAt = clockNow();
    refreshTimer?.();
    refreshTimer = null;
    void runSearch({ refresh: true }).then(narrowRows, () => {});
  };
  const schedulePdfRefresh = () => {
    if (pdfRefreshTimer) return;
    pdfRefreshTimer = timers.later(runPdfRefresh, Math.max(300, pdfRefreshAt + PDF_REFRESH_GAP_MS - clockNow()));
  };
  const searchNow = () => {
    refreshTimer?.();
    refreshTimer = null;
    debounce?.();
    debounce = null;
    void runSearch().then(narrowRows, () => {});
  };
  // Filter changes (More, the days box) wait for a pause, so flipping several runs one search.
  const scheduleFilter = () => {
    paintMore();
    refreshTimer?.();
    refreshTimer = null;
    debounce?.();
    debounce = timers.later(() => { debounce = null; void runSearch(); }, FILTER_DEBOUNCE_MS);
  };
  const isLikeExcludeOnly = (text) => {
    const s = String(text || "").trim();
    if (!s) return true;
    const q = splitImageQuery(s);
    if (q.words.length || q.colors.length || q.textOnly.length) return false;
    const rest = s.replace(/-"[^"]*"|-#\[\[[^\]]*\]\]/g, "").trim();
    return !rest || rest.split(/\s+/).every((tok) => tok.startsWith("-"));
  };
  listen(input, "input", () => {
    lastInputAt = Date.now();
    kbOnCells = false;
    noteStill();
    lastInputClock = clockNow();
    const keyAt = keyStamp > 0 ? keyStamp : lastInputClock;
    keyStamp = 0;
    const keyText = String(input.value || "");
    keyLike = oneCharEdit(lastKeyText, keyText);
    const gap = keyAt - lastKeyAt;
    if (keyLike && lastKeyAt && gap >= 0 && gap < QUIET_MAX_MS) {
      keyGaps.push(gap);
      if (keyGaps.length > 3) keyGaps.shift();
    } else if (gap >= QUIET_MAX_MS) keyGaps.length = 0; // R8 LA-f8: a pause forgets the rhythm; the next keys learn it again.
    lastKeyAt = keyAt;
    lastKeyText = keyText;
    pauseThumbs();
    try { on.typing?.(); } catch { /* host */ }
    if (like && !isLikeExcludeOnly(input.value)) { like = null; paintLike(); }
    if (related) { related = null; paintRelated(); }
    paintSwatches();
    narrowRows();
    scheduleSearch();
  });
  listen(input, "keydown", (event) => {
    const k = String(event.key || "");
    if (k.length === 1 || k === "Backspace" || k === "Delete") keyStamp = Number(event.timeStamp) || 0;
  });
  listen(input, "pointerdown", () => { kbOnCells = false; });
  const paintSwatches = () => {
    const have = new Set(input.value.toLowerCase().split(/\s+/));
    for (const [name, b] of swatchBtns) b.setAttribute("aria-pressed", have.has(name) ? "true" : "false");
  };
  listen(swatches, "click", (event) => {
    const name = event.target?.closest?.("[data-color]")?.dataset?.color;
    if (!name) return;
    const tokens = input.value.split(/\s+/).filter(Boolean);
    const at = tokens.findIndex((t) => t.toLowerCase() === name);
    if (at >= 0) tokens.splice(at, 1); else tokens.push(name);
    input.value = tokens.join(" ");
    if (like) { like = null; paintLike(); }
    if (related) { related = null; paintRelated(); }
    paintSwatches();
    searchNow();
  });
  listen(tagInput, "input", scheduleSearch);
  listen(daysInput, "input", scheduleFilter);
  listen(pagesInput, "input", scheduleSearch);
  const saveTypes = () => { try { on.saveTypes?.([...checked, ...pxChecked]); } catch { /* storage */ } };
  const changeTypes = () => { pxHeld = false; paintTypes(); saveTypes(); searchNow(); };
  listen(typeBtn, "click", (event) => {
    event.stopPropagation();
    setTypesOpen(!typesOpen());
  });
  listen(showAll, "click", () => { checked = new Set(ALL_TYPES); pxChecked = new Set(); changeTypes(); });
  listen(hideAll, "click", () => { checked = new Set(); pxChecked = new Set(); changeTypes(); });
  listen(typePop, "change", (event) => {
    const box = event.target;
    const value = box?.dataset?.type;
    const px = LIBRARY_PLEXUS_TYPES.includes(value);
    if (!px && !ALL_TYPES.includes(value)) return;
    // Leaving All from the popover keeps the roam-plexus kinds All was showing.
    if (pxShown() && allTypesOn() && pxChecked.size === 0) pxChecked = new Set(LIBRARY_PLEXUS_TYPES);
    const set = px ? pxChecked : checked;
    if (box.checked) set.add(value);
    else set.delete(value);
    changeTypes();
  });
  listen(panel, "click", (event) => {
    const u = event.target;
    const inside = (n) => u && (n === u || n.contains?.(u));
    if (pickerOpen() && !inside(pickerPop) && !inside(pickerBtn) && !inside(mruBtn)) setPickerOpen(false);
    if ((sortPop.style.display !== "none" && !inside(sortPop) && !inside(sortBtn)) || (moreOpen() && !inside(morePop) && !inside(moreBtn))) setPopsOpen(null);
    if (filtersOpen() && !inside(filtersPop) && !inside(filtersBtn)) setFiltersOpen(false);
    if (!typesOpen()) return;
    const t = event.target;
    if (t && (typePop.contains?.(t) || typeBtn.contains?.(t) || t === typeBtn)) return;
    setTypesOpen(false);
  });
  listen(typePop, "keydown", (event) => {
    if (event.key === "Escape") { event.stopPropagation(); setTypesOpen(false); try { typeBtn.focus?.(); } catch { /* stub */ } }
  });
  morePop.append(orphanLabel);
  listen(morePop, "change", scheduleFilter);
  // Page titles for the Under page box: one title search after a pause in typing, not one per key (each scans every title).
  let underTimer = null;
  let underAsked = "";
  const underKey = (event) => {
    if (event.target !== underInput) return;
    const q = underInput.value.trim();
    if (q === underAsked) return;
    underAsked = q;
    underTimer?.();
    underTimer = null;
    if (q.length < 2) { underList.replaceChildren(); return; }
    underTimer = timers.later(() => {
      underTimer = null;
      let found = [];
      try { found = host?.searchPages?.(q, 12) || []; } catch { found = []; }
      underList.replaceChildren();
      for (const p of found) { const o = el("option", "", underList); o.value = p.title; o.setAttribute("value", p.title); }
    }, UNDER_PAUSE_MS);
  };
  listen(input, "keydown", (event) => {
    if (isRoamPaletteKey(event)) return;
    event.stopPropagation();
    if (event.isComposing === true || event.keyCode === 229) return;
    if (picked.length) livePicks();
    if (releasePickHold() && event.key === "Enter") { event.preventDefault(); return; }
    if (event.key === "Escape") {
      event.preventDefault();
      if (activeLine) { setActiveLine(null); return; }
      api.close();
      return;
    }
    // R8 LB-c: Space on a result chosen with the arrow keys opens a quick look of it (nothing is placed). A space typed
    // after any other key is text for the search.
    if (isSpaceKey(event) && kbOnCells && activeRow && results.contains?.(activeRow)) {
      event.preventDefault();
      openQuickLook(activeRow, { line: activeLine && activeRow.contains?.(activeLine) ? activeLine : null });
      return;
    }
    // Any other key, a click in the field or a reopened library makes the next space text again. R8 LA-f6: so does an
    // arrow that only moves the text caret; an arrow the list takes (the branches below) makes it a quick look again.
    if (!["Shift", "Meta", "Control", "Alt"].includes(String(event.key || ""))) kbOnCells = false;
    // R7 L1-f: the keyboard twin of a line drag. Right on a page or day card steps into its lines; Up and Down move
    // between them (Show more blocks is the last stop); Enter adds that block (Cmd/Ctrl+Enter keeps focus here) or
    // unfolds; Left or Escape steps back out to the card.
    if (activeLine && !(activeRow && activeRow.contains?.(activeLine) && results.contains?.(activeRow))) setActiveLine(null);
    if (activeLine && !event.shiftKey && !event.altKey) {
      const k = event.key;
      const stops = lineStops(activeRow);
      const at = stops.indexOf(activeLine);
      if (k === "ArrowUp" || k === "ArrowDown") {
        event.preventDefault();
        const next = stops[at + (k === "ArrowDown" ? 1 : -1)];
        if (next) setActiveLine(next);
        kbOnCells = true;
        return;
      }
      if (k === "ArrowLeft" || k === "Escape") {
        event.preventDefault();
        setActiveLine(null);
        if (k === "ArrowLeft") kbOnCells = true;
        return;
      }
      if (k === "Enter") {
        event.preventDefault();
        if (activeLine.classList.contains("pxd-panel__cell-more")) {
          const cell = activeRow;
          const from = cell.pxdShown || 0;
          unfoldCell(cell, true);
          setActiveLine(lineStops(cell)[from] || lineStops(cell)[0] || null);
          return;
        }
        const uid = activeLine.dataset?.uid || activeLine.getAttribute?.("data-uid") || "";
        if (uid) {
          on.addBeside?.(`((${uid}))`);
          activeLine.classList.add("pxd-panel__cell-line--on");
          if (!(event.metaKey || event.ctrlKey)) { setActiveLine(null); on.focusBoard?.(); }
        }
        return;
      }
    }
    if (event.key === "ArrowRight" && activeRow && results.contains?.(activeRow) && activeRow.classList.contains("pxd-panel__row--cell")
      && takesLines(activeRow) && lineStops(activeRow).length && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const len = String(input.value || "").length;
      if (Number(input.selectionStart ?? len) >= len && Number(input.selectionEnd ?? len) >= len) {
        event.preventDefault();
        setActiveLine(lineStops(activeRow)[0]);
        kbOnCells = true;
        return;
      }
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      moveActive(event.key === "ArrowDown" ? 1 : -1);
      kbOnCells = Boolean(activeRow);
      return;
    }
    // R7 L1-d: Left and Right step between cells once the caret cannot move further that way.
    if ((event.key === "ArrowRight" || event.key === "ArrowLeft") && activeRow && results.contains?.(activeRow)
      && activeRow.classList.contains("pxd-panel__row--cell") && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const len = String(input.value || "").length;
      const atEnd = Number(input.selectionStart ?? len) >= len && Number(input.selectionEnd ?? len) >= len;
      const atStart = Number(input.selectionStart ?? 0) <= 0 && Number(input.selectionEnd ?? 0) <= 0;
      if ((event.key === "ArrowRight" && atEnd) || (event.key === "ArrowLeft" && atStart)) {
        event.preventDefault();
        moveActive(event.key === "ArrowRight" ? 1 : -1, { across: true });
        kbOnCells = Boolean(activeRow);
        return;
      }
    }
    if (event.key === "Enter" && activeRow && results.contains?.(activeRow) && activeRow.classList.contains("pxd-panel__row--cell")) {
      event.preventDefault();
      // Enter on a picked cell adds the picks; Cmd/Ctrl+Enter adds this cell (a second card if it is on the board)
      // and keeps focus in the library; plain Enter adds (or goes to the card already here) and hands focus to the board.
      if (activeRow.classList.contains("pxd-panel__row--picked") && livePicks().length > 1) {
        if (addCells([...picked]) && !(event.metaKey || event.ctrlKey)) on.focusBoard?.();
        return;
      }
      if (event.metaKey === true || event.ctrlKey === true) {
        const add = activeRow.querySelector(".pxd-panel__cell-add");
        try { if (add) add.click(); else activeRow.click(); } catch { /* stub */ }
        return;
      }
      try { activeRow.click(); } catch { /* stub */ }
      on.focusBoard?.();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (activeRow && results.contains?.(activeRow)) {
        if (typeof activeRow.pxdActivate === "function") {
          try {
            activeRow.pxdActivate({ shiftKey: event.shiftKey === true, stopPropagation() {}, preventDefault() {} });
          } catch { /* stub */ }
          return;
        }
        try { activeRow.click(); } catch { /* stub */ }
        return;
      }
      searchNow();
    }
  });
  for (const field of [tagInput, daysInput, pagesInput]) {
    listen(field, "keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); searchNow(); }
    });
  }

  const clearSearchTimers = () => {
    debounce?.();
    debounce = null;
    semTimer?.();
    semTimer = null;
    refreshTimer?.();
    refreshTimer = null;
    // R8 LA-f8: a PDF refresh waiting for its gap goes with the rest.
    pdfRefreshTimer?.();
    pdfRefreshTimer = null;
    try { imgMeaningAbort?.abort(); } catch { /* ignore */ }
    imgMeaningAbort = null;
  };

  const setTab = (next) => {
    if (!isKnownPanelTab(next)) return;
    setPickerOpen(false);
    setTypesOpen(false);
    setPopsOpen(null);
    setFiltersOpen(false);
    if (tab === "info" && next !== "info") unmountInfo();
    if (tab === "search" && next !== "search") {
      clearSearchTimers();
      queryId += 1;
      clearThumbRows();
    }
    tab = next;
    previousOpenedTabs = recordPanelTab(previousOpenedTabs, tab);
    paintNav(tab);
    paintSeg();
    searchPane.style.display = tab === "search" ? "" : "none";
    relatedPane.style.display = tab === "related" ? "" : "none";
    boardsPane.style.display = tab === "boards" ? "" : "none";
    outlinePane.style.display = tab === "outline" ? "" : "none";
    journalPane.style.display = tab === "journal" ? "" : "none";
    infoPane.style.display = tab === "info" ? "" : "none";
    trailsPane.style.display = tab === "trails" ? "" : "none";
    changedPane.style.display = tab === "changed" ? "" : "none";
    stylePane.style.display = tab === "style" ? "" : "none";
    if (tab === "search" && panel.style.display !== "none") restoreEncryptedThumbs();
    if (tab === "changed") { on.loadChanged?.(); renderChanged(); }
    if (tab === "related") void loadRelated();
    if (tab === "boards") void loadBoards();
    if (tab === "outline") renderOutline();
    if (tab === "journal") ensureCalendar()?.show();
    else calendar?.hide();
    if (tab === "info") void loadInfo();
    if (tab === "trails") renderTrails();
    if (tab === "style") ensureStylePanel().refresh(lastStyleState || { items: [], edge: null, board: null });
  };
  const renderChanged = () => {
    let model = null;
    try { model = on.listChanged?.() || null; } catch { model = null; }
    changedList.replaceChildren();
    if (!model || !model.on) {
      changedHead.textContent = "Turn on Changed since last visit in the board menu";
      return;
    }
    if (!model.hasBaseline) {
      changedHead.textContent = "No earlier visit on this device yet";
      return;
    }
    const rows = model.rows || [];
    changedHead.textContent = `Changed (${rows.length})`;
    for (const row of rows) {
      const node = el("button", "pxd-btn pxd-changed__row", changedList, row.title || "Card");
      node.type = "button";
      node.dataset.changed = row.uid;
      node.setAttribute("data-changed", row.uid);
      const meta = el("span", "pxd-changed__meta", node, `${row.user ? `${row.user}, ` : ""}${timeAgo(row.time)}`);
      meta.setAttribute("aria-hidden", "true");
    }
  };
  const changedClick = (event) => {
    const node = event.target?.closest?.("[data-changed]");
    if (!node || !changedPane.contains(node)) return;
    event.preventDefault?.();
    on.selectChanged?.(node.dataset.changed || node.getAttribute?.("data-changed"));
  };
  const renderTrails = () => {
    let trails = [];
    let active = "";
    try { trails = on.listTrails?.() || []; } catch { trails = []; }
    try { active = on.activeTrail?.() || ""; } catch { active = ""; }
    const sig = `${active}|${trails.map((t) => `${t.uid}:${t.name}:${(t.stops || []).map((s) => `${s.uid}${s.ref}${s.note}`).join(",")}`).join(";")}`;
    if (sig === trailSig) return;
    trailSig = sig;
    // POL-4. A repaint after Alt+arrow keeps keyboard focus on the same stop.
    const focusedStop = trailsList.contains?.(doc.activeElement) ? doc.activeElement?.dataset?.stop || "" : "";
    trailsList.replaceChildren();
    if (!trails.length) {
      el("div", "pxd-panel__empty", trailsList, "No trails yet");
      return;
    }
    for (const trail of trails) {
      const row = el("div", `pxd-trail-row${trail.uid === active ? " pxd-trail-row--on" : ""}`, trailsList);
      row.dataset.trail = trail.uid;
      const head = el("div", "pxd-trail__head", row);
      const name = el("button", "pxd-btn pxd-trail__name", head, trail.name || "Trail");
      name.type = "button";
      name.dataset.trailAction = "select";
      name.dataset.trail = trail.uid;
      name.setAttribute("aria-label", trail.name || "Trail");
      const rename = el("button", "pxd-btn pxd-trail__rename", head, "Rename");
      rename.type = "button";
      rename.dataset.trailAction = "rename";
      rename.dataset.trail = trail.uid;
      rename.setAttribute("aria-label", "Rename trail");
      const walk = el("button", "pxd-btn pxd-trail__walk", head, "Walk");
      walk.type = "button";
      walk.dataset.trailAction = "walk";
      walk.dataset.trail = trail.uid;
      walk.setAttribute("aria-label", "Walk trail");
      const del = el("button", "pxd-btn pxd-trail__delete", head, "Delete");
      del.type = "button";
      del.dataset.trailAction = "delete";
      del.dataset.trail = trail.uid;
      del.setAttribute("aria-label", "Delete trail");
      const stops = el("ol", "pxd-trail__stops", row);
      for (const stop of trail.stops || []) {
        let title = stop.ref;
        try { title = on.stopTitle?.(stop.ref) || stop.ref; } catch { title = stop.ref; }
        const li = el("li", "pxd-trail__stop", stops, title || "Trail stop");
        li.dataset.stop = stop.uid;
        li.dataset.trail = trail.uid;
        li.dataset.ref = stop.ref || "";
        li.dataset.trailAction = "grip";
        li.tabIndex = 0;
        li.setAttribute("tabindex", "0");
        li.setAttribute("role", "button");
        li.setAttribute("aria-label", title || "Trail stop");
        if (stop.note) el("div", "pxd-trail__note", li, stop.note);
        if (focusedStop && stop.uid === focusedStop) {
          try { li.focus({ preventScroll: true }); } catch { li.focus?.(); }
        }
      }
    }
  };
  const trailClick = (event) => {
    const node = event.target?.closest?.("[data-trail-action]");
    if (!node || !trailsPane.contains(node)) return;
    const action = node.dataset.trailAction || node.getAttribute?.("data-trail-action");
    const id = node.dataset.trail || node.getAttribute?.("data-trail") || "";
    if (action === "grip") return;
    event.preventDefault?.();
    if (action === "new") on.newTrail?.();
    else if (action === "select" && id) { on.selectTrail?.(id); trailSig = ""; renderTrails(); }
    else if (action === "rename" && id) on.renameTrail?.(id);
    else if (action === "delete" && id) on.deleteTrail?.(id);
    else if (action === "walk" && id) on.walkTrail?.(id);
  };
  const trailKey = (event) => {
    const stop = event.target?.closest?.(".pxd-trail__stop");
    if (!stop || !trailsPane.contains(stop)) return;
    const key = event.key;
    if ((key === "ArrowUp" || key === "ArrowDown") && event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
      event.preventDefault?.();
      const items = [...stop.parentElement.querySelectorAll(".pxd-trail__stop")];
      const index = items.indexOf(stop);
      const next = index + (key === "ArrowDown" ? 1 : -1);
      if (index < 0 || next < 0 || next >= items.length) return;
      const list = stop.parentElement;
      if (key === "ArrowDown") {
        const after = items[next].nextElementSibling;
        if (after) list.insertBefore(stop, after);
        else list.append(stop);
      } else list.insertBefore(stop, items[next]);
      on.moveStop?.(stop.dataset.stop, next);
      try { stop.focus({ preventScroll: true }); } catch { stop.focus?.(); }
      return;
    }
    if ((key === "Enter" || key === " ") && !event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
      event.preventDefault?.();
      const id = stop.dataset.trail || "";
      if (id) on.walkTrail?.(id, stop.dataset.ref || "");
    }
  };
  // Document pointermove exists only while a stop is being dragged, then it is removed.
  const trailPointerDown = (event) => {
    if (event.button !== 0) return;
    const node = event.target?.closest?.("[data-trail-action=grip]");
    if (!node || !trailsPane.contains(node)) return;
    const list = node.parentElement;
    if (!list) return;
    const rows = [...list.querySelectorAll("[data-stop]")];
    const startIndex = rows.indexOf(node);
    trailDrag = { el: node, list, startIndex, y: event.clientY, moved: false, uid: node.dataset.stop };
    const move = (ev) => {
      if (!trailDrag) return;
      if (!trailDrag.moved && Math.abs(ev.clientY - trailDrag.y) < 4) return;
      trailDrag.moved = true;
      const items = [...trailDrag.list.querySelectorAll("[data-stop]")];
      let before = null;
      for (const row of items) {
        if (row === trailDrag.el) continue;
        const box = row.getBoundingClientRect?.();
        if (box && ev.clientY < box.top + box.height / 2) { before = row; break; }
      }
      if (before) trailDrag.list.insertBefore(trailDrag.el, before);
      else trailDrag.list.append(trailDrag.el);
    };
    const up = () => {
      doc.removeEventListener?.("pointermove", move);
      doc.removeEventListener?.("pointerup", up);
      const drag = trailDrag;
      trailDrag = null;
      if (!drag?.moved) return;
      const index = [...drag.list.querySelectorAll("[data-stop]")].indexOf(drag.el);
      if (index < 0 || index === drag.startIndex) return;
      on.moveStop?.(drag.uid, index);
    };
    doc.addEventListener?.("pointermove", move);
    doc.addEventListener?.("pointerup", up);
  };
  // One delegated listener on the header for primary tabs, MRU slot, and grouped tool picker (FAST-1 listenersPerBoard).
  listen(head, "click", (event) => {
    const target = event.target;
    if (target === pickerBtn || pickerBtn.contains?.(target)) {
      setPickerOpen(!pickerOpen());
      return;
    }
    if (target === mruBtn || mruBtn.contains?.(target)) {
      const slotId = mruBtn.dataset.mruTab || mruSlotTab(previousOpenedTabs, tab);
      if (isSecondaryTab(tab) && tab === slotId) setPickerOpen(!pickerOpen());
      else setTab(slotId);
      return;
    }
    const b = target?.closest?.(".pxd-panel__tab");
    const name = b?.dataset?.tab;
    if (name && head.contains?.(b) && Object.prototype.hasOwnProperty.call(tabButtons, name)) setTab(name);
  });
  // R10 Y2: the Close button gives focus to the board, not the page.
  listen(closeBtn, "click", () => api.close({ focusBoard: true }));

  // R7 L2: the calendar. Every item it lists is the Library's cell (Cards view) or row (List view), so it click-adds,
  // drags, shows On board and fills its preview after paint as Library cells do.
  // R8 LB-c: a day's cell takes focus (a click or the calendar's keys), so Space can open its quick look.
  // One Tab stop per day list (its first cell); the arrows move it, so Tab from the grid comes back to the last cell used.
  // R8 LA-f4: a cell Not on this board hides is never the list's Tab stop; the first cell that shows is.
  const dayCell = (parent, card) => {
    const r = row(parent, card, { cell: true, cellRoot: parent });
    const stop = parent.pxdTabStop;
    const first = !rowHidden(r) && (!stop || stop.isConnected === false || parent.contains?.(stop) === false || rowHidden(stop));
    if (first && stop && parent.contains?.(stop)) stop.setAttribute("tabindex", "-1");
    r.setAttribute("tabindex", first ? "0" : "-1");
    if (first) parent.pxdTabStop = r;
    dayLists.add(parent);
    return r;
  };
  const fixDayStops = () => {
    for (const list of dayLists) {
      if (list.isConnected === false) { dayLists.delete(list); continue; }
      const stop = list.pxdTabStop;
      if (stop && list.contains?.(stop) && !rowHidden(stop)) continue;
      const next = [...list.querySelectorAll(".pxd-panel__row--cell")].find((c) => !rowHidden(c));
      if (next) roveDayStop(stop && list.contains?.(stop) ? stop : null, next);
    }
  };
  // Keys on a focused day cell (the calendar passes them here): Space opens a quick look, arrows step between the
  // list's cells, Enter adds the cell as a click does.
  const dayCellKey = (event, cell) => {
    const k = String(event.key || "");
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
    if (!plain) return false;
    if (isSpaceKey(event)) return openQuickLook(cell, { day: true }) || true;
    if (k === "Enter") {
      try { cell.click(); } catch { /* stub */ }
      // R8 LA-f4: the add can hide the cell (Not on this board); focus moves on before it is lost.
      if (rowHidden(cell)) {
        const list = cell.parentElement;
        const cells = list ? [...list.querySelectorAll(".pxd-panel__row--cell")] : [];
        const at = cells.indexOf(cell);
        const next = cells.slice(at + 1).find((c) => !rowHidden(c)) || cells.slice(0, Math.max(0, at)).reverse().find((c) => !rowHidden(c)) || null;
        const grid = calendar?.el?.querySelector?.(".pxd-lcal__grid") || null;
        if (next) { roveDayStop(cell, next); try { next.focus({ preventScroll: true }); } catch { next.focus?.(); } }
        else if (grid) { try { grid.focus({ preventScroll: true }); } catch { grid.focus?.(); } }
        else on.focusBoard?.();
      }
      return true;
    }
    if (k === "ArrowUp" || k === "ArrowDown" || k === "ArrowLeft" || k === "ArrowRight") {
      cell.pxdQlDay = true;
      const next = qlStep(cell, k);
      if (next) roveDayStop(cell, next);
      if (next) { try { next.focus?.({ preventScroll: true }); } catch { next.focus?.(); } try { next.scrollIntoView?.({ block: "nearest" }); } catch { /* stub */ } }
      return true;
    }
    return false;
  };
  const ensureCalendar = () => {
    if (calendar || panelDisposed) return calendar;
    calendar = mountLibraryCalendar({
      doc,
      parent: journalPane,
      timers,
      now: journalNow,
      storage: on.storage ?? null,
      reader: on.calendarReader?.() || (host && typeof host.q === "function" ? roamLibraryDays(host) : null),
      loadDay: typeof on.loadJournal === "function" ? (date) => on.loadJournal(date.getTime()) : null,
      pagesOnBoard: () => on.pagesOnBoard?.() || null,
      dayCell,
      dayCellKey,
      beforeDay: forgetDayCells,
      afterDay: paintDaysNotOn,
      dayTools: (head) => {
        if (!dayViewSwitch) { dayViewSwitch = makeViewSwitch(null); paintView(); }
        head.append(dayViewSwitch);
      },
      startDrag: (event, cell, info) => startCardDrag(event, cell, info),
      endDrag: (why) => endCardDrag(why),
      onAddDay: (date) => on.addDays?.([date]),
      onPlace: (choice) => on.placeDays?.(choice),
      onMoreOptions: (span, opts) => on.moreDayOptions?.(span, opts),
      onOpenDay: (pageUid) => on.openDay?.(pageUid),
      onEscape: () => api.close(),
    });
    paintView();
    return calendar;
  };
  listen(addAll, "click", () => {
    const entries = relatedRows
      .filter((r) => !on.isOnBoard?.(r.string))
      .map((r) => {
        const size = knownSize(r);
        return size ? { string: r.string, w: size.w, h: size.h } : r.string;
      });
    if (entries.length) on.addMany?.(entries);
  });

  const loadRelated = async () => {
    relatedList.replaceChildren();
    relatedRows = [];
    addAll.style.display = "none";
    if (!selected || !host?.related) { relatedTitle.textContent = "Select a card"; return; }
    const target = selected.target;
    const key = target.kind === "page" ? { kind: "page", title: target.title } : { kind: "block", uid: target.uid };
    relatedTitle.textContent = selected.title || "Related";
    const id = queryId += 1;
    let list = [];
    try { list = await Promise.resolve(host.related(key, 60, { boardUid: root?.dataset?.board })) || []; } catch { list = []; }
    if (id !== queryId || tab !== "related") return;
    relatedList.replaceChildren();
    for (const rel of list) {
      const t = rel.target || {};
      const string = t.kind === "page" ? `[[${t.title}]]` : `((${t.uid}))`;
      const text = rel.text || (t.kind === "page" ? t.title : t.uid) || "";
      const size = knownSize(rel) || knownSize(t);
      relatedRows.push(size ? { string, w: size.w, h: size.h } : { string });
      row(relatedList, { string, label: rel.relation || "related", text, kind: t.kind, ...(size || {}) });
    }
    if (!list.length) el("div", "pxd-panel__empty", relatedList, "Nothing related yet");
    addAll.style.display = list.length ? "" : "none";
  };

  // ---- Boards: every diagram board in the graph. Rows open the board; the button adds a shortcut card.
  let boardRows = [];
  const renderBoards = () => {
    boardsList.replaceChildren();
    const q = String(boardsFilter.value || "").trim().toLowerCase();
    const shown = boardRows.filter((b) => !q || `${b.title || ""}\n${b.page || b.pageTitle || ""}`.toLowerCase().includes(q));
    if (!shown.length) { el("div", "pxd-panel__empty", boardsList, boardRows.length ? "No matching boards" : "No boards found"); return; }
    for (const b of shown) {
      const r = el("div", "pxd-panel__board-row", boardsList);
      r.dataset.uid = b.uid;
      r.setAttribute("data-uid", b.uid);
      // R6: dragging a board onto the canvas makes the same shortcut card as the button.
      r.setAttribute("draggable", "true");
      r.draggable = true;
      const text = el("div", "pxd-panel__board-text", r);
      el("span", "pxd-panel__board-title", text, b.title || "Untitled board");
      const page = b.page || b.pageTitle;
      if (page) el("span", "pxd-panel__board-page", text, page);
      // R7 A2: cards and boards by the Delete dialog's rule when the list has them; else the old item count.
      if (Number.isFinite(b.cards)) {
        const parts = [`${b.cards} ${b.cards === 1 ? "card" : "cards"}`];
        if (Number(b.boards) > 0) parts.push(`${b.boards} ${b.boards === 1 ? "board" : "boards"}`);
        el("span", "pxd-panel__board-count", r, parts.join(" · "));
      } else {
        const n = b.count ?? b.itemCount ?? b.items;
        if (Number.isFinite(n)) el("span", "pxd-panel__board-count", r, `${n} ${n === 1 ? "item" : "items"}`);
      }
      const add = el("button", "pxd-btn pxd-panel__board-add", r, "Add shortcut");
      add.type = "button";
      add.title = "Add a card for this board to the current board";
      add.setAttribute("aria-label", "Add shortcut");
    }
  };
  // One delegated listener: re-rendering the list never adds listeners.
  listen(boardsList, "click", (event) => {
    const row = event.target?.closest?.(".pxd-panel__board-row");
    const uid = row?.dataset?.uid ?? row?.getAttribute?.("data-uid");
    if (!uid) return;
    event.preventDefault?.();
    event.stopPropagation();
    if (event.target.closest(".pxd-panel__board-add")) on.addBoardCard?.(uid);
    else on.openBoardByUid?.(uid);
  });
  listen(boardsList, "dragstart", (event) => {
    const row = event.target?.closest?.(".pxd-panel__board-row");
    const uid = row?.dataset?.uid ?? row?.getAttribute?.("data-uid");
    if (!uid) return;
    const string = shortcutString(uid);
    try {
      event.dataTransfer?.setData?.(CARD_MIME, JSON.stringify({ string, w: DEFAULT_BOARD_CARD.w, h: DEFAULT_BOARD_CARD.h }));
      event.dataTransfer?.setData?.("text/plain", string);
      if (event.dataTransfer) event.dataTransfer.effectAllowed = "copy";
      startCardDrag(event, row, { string, title: row.querySelector?.(".pxd-panel__board-title")?.textContent || "", kind: "block", size: { w: DEFAULT_BOARD_CARD.w, h: DEFAULT_BOARD_CARD.h } });
    } catch { /* stub */ }
  });
  listen(boardsList, "dragend", endCardDrag);
  const loadBoards = async () => {
    const id = queryId += 1;
    renderViews();
    boardsList.replaceChildren();
    el("div", "pxd-panel__empty", boardsList, "Loading boards…");
    let rows = [];
    try { rows = await Promise.resolve(on.listBoards?.()) || []; } catch { rows = []; }
    if (id !== queryId || tab !== "boards") return;
    boardRows = Array.isArray(rows) ? rows.filter((b) => b && b.uid) : [];
    renderBoards();
  };
  listen(boardsFilter, "input", () => renderBoards());
  listen(boardsFilter, "keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Escape" && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); api.close(); }
  });

  // ---- Contents: sections and landmarks (outline order), trails and saved views. Rebuilt only when the sig moves.
  let outlineSig = null;
  const GROUPS = [["Sections", (k) => k === "section" || k === "landmark"], ["Trails", (k) => k === "trail"], ["Views", (k) => k === "view"]];
  // HEP-6: with on.getContentsTree the tab is the folding outline (contents-tab.js), built on first show.
  let contents = null;
  const ensureContents = () => {
    if (!contents && typeof on.getContentsTree === "function") contents = mountContentsTab({ doc, pane: outlinePane, list: outlineList, on, listen });
    return contents;
  };
  const renderOutline = () => {
    if (ensureContents()) { contents.render(); return; }
    let data = [];
    try { data = on.getOutline?.() || []; } catch { data = []; }
    const rows = Array.isArray(data) ? data : Array.isArray(data?.rows) ? data.rows : [];
    const sig = Array.isArray(data) ? rowsSig(rows) : (typeof data?.sig === "string" ? data.sig : rowsSig(rows));
    if (sig === outlineSig && outlineList.childNodes?.length) return;
    outlineSig = sig;
    outlineList.replaceChildren();
    if (!rows.length) { el("div", "pxd-panel__empty", outlineList, "Nothing on this board yet"); return; }
    for (const [label, take] of GROUPS) {
      const group = rows.filter((o) => take(o.kind || "section"));
      if (!group.length) continue;
      el("div", "pxd-panel__outline-head", outlineList, label);
      for (const o of group) {
        const kind = o.kind || "section";
        const depth = kind === "trail" || kind === "view" ? 0 : Math.max(0, Number(o.depth) || 0);
        const r = el("div", `pxd-panel__outline-row pxd-panel__outline-row--${kind}`, outlineList);
        r.dataset.uid = o.uid;
        r.setAttribute("data-uid", o.uid);
        r.dataset.kind = kind;
        r.setAttribute("data-kind", kind);
        r.dataset.depth = String(depth);
        r.setAttribute("data-depth", String(depth));
        r.setAttribute("tabindex", "0");
        r.setAttribute("role", "button");
        r.style.paddingLeft = `${8 + depth * 14}px`;
        if (kind !== "landmark") {
          const dot = el("span", `pxd-panel__outline-dot${o.color ? ` pxd-c-${o.color}` : ""}`, r);
          dot.setAttribute("aria-hidden", "true");
        }
        if (kind === "landmark" || (kind === "section" && o.glyph !== undefined)) {
          const g = el("span", "pxd-panel__outline-glyph", r, o.glyph || "\u25c6");
          g.setAttribute("aria-hidden", "true");
        }
        el("span", "pxd-panel__outline-title", r, o.title || "Untitled");
        if (kind !== "view" && Number.isFinite(o.count) && o.count > 0) el("span", "pxd-panel__outline-count", r, String(o.count));
      }
    }
  };
  const contentsActivate = (row) => {
    const uid = row?.dataset?.uid ?? row?.getAttribute?.("data-uid");
    if (!uid) return false;
    const kind = row.dataset?.kind ?? row.getAttribute?.("data-kind") ?? "section";
    if (on.contentsClick) on.contentsClick({ kind, uid });
    else if (kind === "section" || kind === "landmark") on.outlineClick?.(uid);
    return true;
  };
  const contentsKey = (event) => {
    if (contents) return;
    if (event.key !== "Enter" && event.key !== " ") return;
    const row = event.target?.closest?.(".pxd-panel__outline-row");
    if (!row || !contentsActivate(row)) return;
    event.preventDefault?.();
  };
  listen(outlineList, "click", (event) => {
    if (contents) return;
    const row = event.target?.closest?.(".pxd-panel__outline-row");
    if (!row) return;
    event.stopPropagation();
    contentsActivate(row);
  });

  // Card tabs are session state. A new panel starts empty; only the width is remembered.
  let cardTabs = [];
  const cardItems = new Map();
  let cardCurrent = null;
  let followInfoSelection = true;
  const renderCardTabs = () => {
    infoTabsBar.replaceChildren();
    for (const t of cardTabs) {
      const row = el("span", t.uid === cardCurrent ? "pxd-panel__infotab pxd-panel__infotab--on" : "pxd-panel__infotab", infoTabsBar);
      const name = el("button", "pxd-btn pxd-panel__infotab-name", row, cardItems.get(t.uid)?.title || "Untitled");
      name.type = "button";
      name.setAttribute("aria-label", name.textContent || "Untitled");
      name.dataset.uid = t.uid;
      name.setAttribute("data-uid", t.uid);
      const closer = el("button", "pxd-btn pxd-panel__infotab-x", row, "×");
      closer.type = "button";
      closer.title = "Close";
      closer.setAttribute("aria-label", "Close");
      closer.dataset.uid = t.uid;
      closer.setAttribute("data-uid", t.uid);
    }
  };
  // Inline boards are too narrow for a second editor. Fullscreen mounts Roam's renderer in the panel.
  let infoMounted = false;
  let timelineView = null;
  const unmountInfo = () => {
    if (timelineView) {
      try { timelineView.dispose(); } catch { /* already gone */ }
      timelineView = null;
    }
    if (!infoMounted) return;
    infoMounted = false;
    const prev = infoScroll.querySelector(".pxd-panel__info-mount");
    if (prev) {
      // L5-C: record any Plexus-mounted Roam window-id and blur before unmount so Roam clears focus.
      try {
        const focused = host?.api?.ui?.getFocusedBlock?.() || null;
        const fWin = String(focused?.["window-id"] || "");
        const active = doc?.activeElement;
        if (fWin && active && prev.contains?.(active)) host?.noteFocusWindow?.(fWin);
      } catch { /* api */ }
      try {
        const active = doc?.activeElement;
        if (active && active !== doc.body && prev.contains?.(active)) active.blur?.();
      } catch { /* blur */ }
      // L6-D1: Roam ends its edit of the Info window (focused-block null) before the mount goes.
      try { host?.endPlexusFocus?.({ within: prev }); } catch { /* host */ }
      try { host?.unmount?.(prev); } catch { /* already gone */ }
      try { prev.replaceChildren?.(); } catch { /* stub */ }
      try { host?.resyncStaleFocus?.(); } catch { /* host */ }
    }
  };
  // No heading: the Info heading list is an exact snapshot in unowned tests.
  // The section is created after the query so a superseded load does not leave buttons behind.
  const paintTimeline = async (id) => {
    if (id !== queryId || tab !== "info") return;
    if (infoScroll.isConnected === false) return;
    let rows = [];
    try {
      const got = await Promise.resolve(on.ensureTimeline?.());
      rows = Array.isArray(got) ? got : [];
    } catch { rows = []; }
    if (id !== queryId || tab !== "info") return;
    if (infoScroll.isConnected === false) return;
    if (timelineView) {
      try { timelineView.dispose(); } catch { /* already gone */ }
      timelineView = null;
    }
    const section = el("section", "pxd-panel__info-sec", infoScroll);
    timelineView = mountTimeline(section, {
      doc,
      rows,
      onOpenDay: (pageUid) => { try { on.openDay?.(pageUid); } catch { /* host */ } },
      onShowOnBoard: (uids) => { try { on.showOnBoard?.(uids); } catch { /* host */ } },
    });
  };
  const infoSection = (label) => {
    const section = el("section", "pxd-panel__info-sec", infoScroll);
    el("div", "pxd-panel__info-h", section, label);
    return section;
  };
  const loadInfo = async () => {
    const id = queryId += 1;
    unmountInfo();
    infoScroll.replaceChildren();
    const tabItem = cardCurrent ? cardItems.get(cardCurrent) || null : null;
    const subject = followInfoSelection ? selected : (tabItem || selected);
    if (!subject || subject.type === "section") {
      el("div", "pxd-panel__empty", infoScroll, "Select a card");
      void paintTimeline(id);
      return;
    }
    let info = null;
    try { info = await Promise.resolve(host?.cardInfo?.(subject)) ?? null; } catch { info = null; }
    if (id !== queryId || tab !== "info") return;
    unmountInfo();
    infoScroll.replaceChildren();
    if (!info) {
      el("div", "pxd-panel__empty", infoScroll, "Nothing to show");
      void paintTimeline(id);
      return;
    }
    const bodySec = infoSection("Card");
    el("div", "pxd-panel__info-body", bodySec, info.body || "");
    const mount = el("div", "pxd-panel__info-mount", bodySec);
    if (on.isFullscreen?.()) {
      try {
        if (info.kind === "page" && info.pageUid && host?.renderPage) {
          host.renderPage(mount, info.pageUid);
          infoMounted = true;
        } else if (info.uid && host?.renderBlock) {
          host.renderBlock(mount, info.uid);
          infoMounted = true;
        }
      } catch { /* render failed */ }
    } else {
      el("div", "pxd-panel__info-note", mount, "Editing in the right sidebar");
      try { on.openSidebarEditor?.(subject); } catch { /* sidebar unavailable */ }
    }
    let contextText = "";
    try {
      const line = await Promise.resolve(on.contextLine?.(subject));
      contextText = typeof line === "string" ? line : "";
    } catch { contextText = ""; }
    if (id !== queryId || tab !== "info") return;
    if (contextText) {
      const ctxSec = infoSection("Context");
      el("div", "pxd-panel__info-context", ctxSec, contextText);
    }
    const attrSec = infoSection("Attributes");
    if (!info.attributes?.length) el("div", "pxd-panel__empty", attrSec, "No attributes");
    else for (const attr of info.attributes) {
      const row = el("div", "pxd-panel__info-attr", attrSec);
      el("span", "pxd-panel__info-name", row, attr.name);
      el("span", "pxd-panel__info-value", row, attr.value);
      if (attr.from) el("span", "pxd-panel__info-from", row, `on ${attr.from}`);
    }
    const refSec = infoSection("Linked references");
    if (!info.refs?.length) el("div", "pxd-panel__empty", refSec, "No linked references");
    else for (const ref of info.refs) {
      const row = el("button", "pxd-btn pxd-panel__info-ref", refSec, ref.string || ref.uid);
      row.type = "button";
      row.setAttribute("aria-label", ref.string || ref.uid);
      row.dataset.uid = ref.uid;
      row.setAttribute("data-uid", ref.uid);
      if (ref.pageTitle) row.title = ref.pageTitle;
    }
    const boardSec = infoSection("On boards");
    const onBoards = markCurrentBoard(info.boards, root?.dataset?.board || "");
    if (!onBoards.length) el("div", "pxd-panel__empty", boardSec, "Not on any board");
    else for (const board of onBoards) {
      const row = el("button", "pxd-btn pxd-panel__info-board", boardSec);
      row.type = "button";
      row.setAttribute("aria-label", board.current ? `${board.title || "Untitled board"} (this board)` : board.title || "Untitled board");
      row.dataset.uid = board.uid;
      row.setAttribute("data-uid", board.uid);
      if (board.current) row.classList.add("pxd-panel__info-board--here");
      el("span", "pxd-panel__info-board-title", row, board.title || "Untitled board");
      if (board.pageTitle) el("span", "pxd-panel__info-board-page", row, board.pageTitle);
      if (board.current) el("span", "pxd-panel__info-board-here", row, "this board");
    }
    const tagSec = infoSection("Tags");
    if (!info.tags?.length) el("div", "pxd-panel__empty", tagSec, "No tags");
    else {
      const wrap = el("div", "pxd-panel__info-tags", tagSec);
      for (const name of info.tags) el("span", "pxd-panel__info-tag", wrap, name);
    }
    void paintTimeline(id);
  };
  listen(infoScroll, "click", (event) => {
    const board = event.target?.closest?.(".pxd-panel__info-board");
    const ref = event.target?.closest?.(".pxd-panel__info-ref");
    const node = board || ref;
    const uid = node?.dataset?.uid ?? node?.getAttribute?.("data-uid");
    if (!uid) return;
    event.preventDefault?.();
    event.stopPropagation();
    if (board) on.openBoardByUid?.(uid);
    else on.openRef?.(uid);
  });
  listen(infoTabsBar, "click", (event) => {
    const closer = event.target?.closest?.(".pxd-panel__infotab-x");
    const name = event.target?.closest?.(".pxd-panel__infotab-name");
    const node = closer || name;
    const uid = node?.dataset?.uid ?? node?.getAttribute?.("data-uid");
    if (!uid) return;
    event.preventDefault?.();
    event.stopPropagation();
    if (closer) {
      const next = closeInfoTab(cardTabs, cardCurrent, uid);
      cardTabs = next.tabs;
      if (!next.tabs.some((t) => t.uid === uid)) cardItems.delete(uid);
      cardCurrent = next.current;
      followInfoSelection = false;
      renderCardTabs();
      void loadInfo();
      return;
    }
    cardCurrent = uid;
    followInfoSelection = false;
    renderCardTabs();
    on.focusInfoTab?.(uid);
    void loadInfo();
  });

  const FAILED_STAGE_LABELS = {
    blocked: "blocked by the host site",
    dead: "link no longer works",
    http: "link no longer works",
    decrypt: "could not be decrypted",
    decode: "could not be opened",
    fetch: "could not be opened",
    palette: "could not be read for colour",
  };
  const FAILED_LABEL_ORDER = [
    "blocked by the host site",
    "link no longer works",
    "could not be decrypted",
    "could not be opened",
    "could not be read for colour",
    "could not be read",
  ];
  const failedTitle = (failed, byStage) => {
    if (!failed) return "";
    const counts = Object.create(null);
    if (byStage && typeof byStage === "object") {
      for (const [stage, raw] of Object.entries(byStage)) {
        const n = Math.max(0, Math.floor(Number(raw) || 0));
        if (n <= 0) continue;
        const label = FAILED_STAGE_LABELS[stage] || "could not be read";
        counts[label] = (counts[label] || 0) + n;
      }
    }
    const parts = [];
    for (const label of FAILED_LABEL_ORDER) {
      if (counts[label] > 0) parts.push(`${counts[label]} ${label}`);
    }
    return parts.length ? parts.join(", ") : `${failed} unreadable`;
  };

  // R9 B2: roam-plexus loading or leaving adds or removes its chips; an open library searches again when what it
  // shows changed.
  let pxOff = null;
  try {
    pxOff = on.plexus?.onChange?.(() => {
      if (panelDisposed) return;
      const before = `${pxKinds().join()}|${checked.size}`;
      syncPlexus();
      if (`${pxKinds().join()}|${checked.size}` !== before && api.isOpen() && tab === "search") searchNow();
    }) || null;
  } catch { pxOff = null; }
  const api = {
    el: panel,
    // R8 LB-a probe: the library cover queue (read-only).
    libraryCoverStats() { return covers ? covers.stats() : null; },
    // R9 B2 probe: the roam-plexus adapter and the panel's plexus cover queue (read-only).
    plexusStats() {
      if (!on.plexus) return null;
      let adapter = null;
      try { adapter = on.plexus.stats?.() || null; } catch { adapter = null; }
      return { available: pxShown(), kinds: pxKinds(), covers: pxCovers ? pxCovers.stats() : null, adapter };
    },
    open(which = tab) {
      const wasOpen = api.isOpen();
      if (!wasOpen) { kbOnCells = false; keyGaps.length = 0; }
      imgHintShown = false;
      paintMeaning();
      panel.style.display = "";
      root.setAttribute("data-pxd-panel-open", "");
      setTab(which);
      if (tab === "search") grid?.relayout();
      if (!wasOpen) on.opened?.(true);
      if (!wasOpen) syncPlexus();
      if (!wasOpen && pxShown()) { try { void Promise.resolve(on.plexus.warm?.()).catch(() => {}); } catch { /* adapter */ } }
      if (!wasOpen && (covers || pxCovers)) {
        covers?.reset();
        pxCovers?.reset();
        for (const r of results.querySelectorAll(".pxd-panel__row--cell")) coverWatch(r);
        rewatchDayCovers();
      }
      if (!wasOpen && tab === "search" && !like && !related && !String(input.value || "").trim() && !results.querySelector(".pxd-panel__row")) {
        const filter = readFilter();
        // R7 L1-b: an empty library opens on Recent (the browse list), not on a blank pane.
        if (wantsFilterBrowse(filter) || libraryFilterActive(filter) || typeof host?.browse === "function" || (checked.size === 0 && pxKinds().length > 0)) searchNow();
      }
      if (!wasOpen) { followBoards(); queueFoot(); }
      const focusTarget = which === "search" ? input : which === "boards" ? boardsFilter : null;
      if (focusTarget) { try { focusTarget.focus({ preventScroll: true }); } catch { focusTarget.focus?.(); } }
    },
    currentTab: () => tab,
    currentWidth: () => parseFloat(panel.style.width) || PANEL_WIDTH_DEFAULT,
    setWidth(w) {
      const next = nextPanelWidth(w, 0);
      panel.style.width = `${next}px`;
      publishWidth(next);
      grid?.relayout();
      return next;
    },
    previousTabs: () => [...previousOpenedTabs],
    setIndexing(arg, extra) {
      const info = arg && typeof arg === "object" ? arg : { pending: arg, ...(extra && typeof extra === "object" ? extra : {}) };
      const count = Math.max(0, Math.floor(Number(info.pending) || 0))
        + Math.max(0, Math.floor(Number(info.vectorPending) || 0));
      const failed = Math.max(0, Math.floor(Number(info.failed) || 0));
      const dl = info.vectorDownload && Number(info.vectorDownload.total) > 0 ? info.vectorDownload : null;
      const unavail = typeof info.vectorUnavailable === "string" ? info.vectorUnavailable.trim() : "";
      const bits = [];
      if (dl) {
        const loadedMb = Math.max(0, Math.round(Number(dl.loaded || 0) / 1_000_000));
        const totalMb = Math.max(1, Math.round(Number(dl.total) / 1_000_000));
        bits.push(`Getting picture model… ${loadedMb} / ${totalMb} MB`);
      }
      if (count) bits.push(`Indexing ${count} ${count === 1 ? "image" : "images"}…`);
      const reading = Math.max(0, Math.floor(Number(info.textPending) || 0));
      if (reading) bits.push(`Reading text in ${reading} ${reading === 1 ? "picture" : "pictures"}…`);
      if (unavail) bits.push("Picture model unavailable");
      if (failed) bits.push(`${failed} unreadable`);
      indexNote.textContent = bits.join(" · ");
      indexNote.style.display = bits.length ? "" : "none";
      const tip = [unavail, failedTitle(failed, info.failedByStage)].filter(Boolean).join(" · ");
      if (tip) indexNote.setAttribute("title", tip);
      else indexNote.removeAttribute("title");
    },
    refreshOutline() { if (api.isOpen() && tab === "outline") renderOutline(); },
    // HEP-6: the camera moved; the Contents row in view lights up. Nothing else is rebuilt.
    refreshContentsActive() { if (contents && api.isOpen() && tab === "outline") contents.markActive(); },
    refreshSearch(kind, info = null) {
      if (!api.isOpen() || tab !== "search" || related) return;
      if (like) {
        if (kind === "pdf-text") return;
        if (kind === "parts" && !checked.has("figure") && !like.fromBoard) return;
      } else {
        const filter = readFilter();
        const hasQuery = Boolean(String(input.value || "").trim());
        const hasPages = Boolean(String(filter.pages || "").trim());
        if (!hasQuery && !hasPages && !wantsFilterBrowse(filter) && !libraryFilterActive(filter)) return;
        if (kind) {
          const allOn = checked.size === ALL_TYPES.length;
          const wantFigures = typeof on.searchImages === "function" && checked.has("figure");
          const explicitKinds = PARSE_PART_TYPES.filter((t) => checked.has(t) && !(wantFigures && t === "figure"));
          const wantPdfBody = allOn || checked.has("pdf") || explicitKinds.length > 0;
          if (kind === "pdf-text" && (!wantPdfBody || !hasQuery)) return;
          if (kind === "parts" && !wantPdfBody && !checked.has("figure")) return;
          if (kind === "pictures" && !checked.has("image") && !checked.has("figure")) return;
        }
      }
      if (kind === "pdf-text") {
        // R10 Y2: a document that finished indexing re-runs the search only when it holds the typed words.
        const hash = info?.hash;
        if (hash && typeof on.pdfDocMatches === "function") {
          let hit = true;
          try { hit = on.pdfDocMatches(hash, positiveSearchText(String(input.value || "").trim())) === true; } catch { hit = true; }
          if (!hit) return;
        }
        schedulePdfRefresh();
        return;
      }
      refreshTimer?.();
      refreshTimer = timers.later(() => {
        refreshTimer = null;
        debounce?.();
        debounce = null;
        void runSearch({ refresh: true });
      }, 300);
    },
    refreshBoards() { if (tab === "boards") void loadBoards(); },
    // PDF identities landed: rows repaint in place; a PDF the typed words now match brings a quiet re-search.
    refreshPdfNames(urls) {
      if (!api.isOpen() || tab !== "search") return;
      const set = new Set(Array.isArray(urls) ? urls : []);
      const terms = queryTerms(input.value);
      const shown = new Set();
      for (const r of results.querySelectorAll(".pxd-panel__row--pdf")) {
        const url = r.dataset?.pdfUrl || r.getAttribute("data-pdf-url") || "";
        shown.add(url);
        if (r.pxdCard && (!set.size || set.has(url))) paintPdf(r, r.pxdCard, terms);
      }
      if (!terms.length || like || related || !checked.has("pdf") || typeof on.pdfMatch !== "function") return;
      const fresh = [...set].some((url) => { if (shown.has(url)) return false; try { return Boolean(on.pdfMatch(url, terms)); } catch { return false; } });
      if (!fresh) return;
      refreshTimer?.();
      refreshTimer = timers.later(() => { refreshTimer = null; void runSearch({ quiet: true }); }, 400);
    },
    // Card menu "Find related": semantic results for the card's text, ready to drag onto the board.
    findRelated({ query = "", label = "", exclude = "" } = {}) {
      const text = String(query || "").trim().slice(0, 600);
      if (like) { like = null; paintLike(); }
      related = { query: text, label: String(label || "this card").replace(/\s+/g, " ").trim().slice(0, 40), exclude: String(exclude || "") };
      paintRelated();
      input.value = "";
      api.open("search");
      searchNow();
    },
    moreLike({ key = "", keys = null, noteText = "", name = "", fromBoard = true } = {}) {
      if (typeof on.searchImages !== "function") return false;
      const list = Array.isArray(keys) ? keys.filter((k) => typeof k === "string" && k) : [];
      const text = typeof noteText === "string" ? noteText.trim().slice(0, 200) : "";
      let source = null;
      let label = String(name || "").replace(/\s+/g, " ").trim();
      if (list.length > 1) {
        source = list;
        if (!label) label = `${list.length} pictures`;
      } else if (list.length === 1 || (typeof key === "string" && key)) {
        source = list.length === 1 ? list[0] : key;
        if (!label) label = "image";
      } else if (text) {
        source = { kind: "note", text };
        if (!label) label = text;
      } else {
        return false;
      }
      if (related) { related = null; paintRelated(); }
      like = {
        key: typeof source === "string" ? source : "",
        source,
        name: label.slice(0, 40),
        fromBoard: Boolean(fromBoard),
      };
      input.value = "";
      paintSwatches();
      paintLike();
      api.open("search");
      searchNow();
      return true;
    },
    relatedQuery: () => related?.query || "",
    refreshChanged() { if (tab === "changed" && api.isOpen()) renderChanged(); },
    refreshTrails() {
      if (tab !== "trails" || !api.isOpen()) return;
      trailSig = "";
      renderTrails();
    },
    refreshViews() {
      if (tab !== "boards" || !api.isOpen()) return;
      let views = [];
      try { views = on.listViews?.() || []; } catch { views = []; }
      if (viewSignature(views) === viewSig) return;
      renderViews();
    },
    close({ focusBoard = false } = {}) {
      // R8 LA-a: focus held inside the panel goes to the board when the panel hides, not to the page.
      const held = (api.isOpen() && panel.contains?.(doc.activeElement)) || focusBoard === true;
      // R8 LA-f7: a quick look opened from the library does not outlive it.
      if (qlCell) { qlCell = null; qlKeys(false); try { on.closeQuickLook?.(); } catch { /* host */ } }
      setPickerOpen(false);
      setTypesOpen(false);
      setPopsOpen(null);
      // A quiet re-search waiting for a name or a refresh has nothing to show on a hidden panel.
      clearSearchTimers();
      queryId += 1;
      clearThumbRows();
      if (tab === "info") unmountInfo();
      panel.style.display = "none";
      root.removeAttribute("data-pxd-panel-open");
      covers?.stop();
      pxCovers?.stop();
      unwatchAllGone();
      try { on.plexus?.cover?.cancel?.(); } catch { /* adapter */ }
      on.opened?.(false);
      if (held) { try { on.focusBoard?.(); } catch { /* host */ } }
    },
    toggle() { if (api.isOpen()) api.close(); else api.open(); },
    isOpen: () => panel.style.display !== "none",
    isPickerOpen: () => pickerOpen(),
    closePicker({ restoreFocus = false } = {}) {
      if (!pickerOpen()) return false;
      setPickerOpen(false);
      if (restoreFocus) {
        try { pickerBtn.focus?.({ preventScroll: true }); } catch { pickerBtn.focus?.(); }
      }
      return true;
    },
    setStyleState(state) {
      lastStyleState = state || null;
      if (api.isOpen() && tab === "style") ensureStylePanel().refresh(lastStyleState || { items: [], edge: null, board: null });
    },
    setSelection(item) {
      selected = item && item.type !== "section" ? item : null;
      followInfoSelection = true;
      if (selected && cardItems.has(selected.uid)) cardCurrent = selected.uid;
      if (api.isOpen() && tab === "related") void loadRelated();
      if (api.isOpen() && tab === "info") {
        renderCardTabs();
        void loadInfo();
      }
    },
    addInfoTab(item) {
      if (!item?.uid || item.type === "section") return cardTabs.map((t) => t.uid);
      const title = item.title || String(item.string || "").split("\n")[0].slice(0, 48) || "Untitled";
      cardItems.set(item.uid, { ...item, title });
      const next = infoTabList(cardTabs, item.uid, { add: true });
      cardTabs = next.tabs;
      cardCurrent = next.current;
      followInfoSelection = false;
      const wasOpen = api.isOpen();
      panel.style.display = "";
      root.setAttribute("data-pxd-panel-open", "");
      setTab("info");
      if (!wasOpen) on.opened?.(true);
      renderCardTabs();
      void loadInfo();
      return cardTabs.map((t) => t.uid);
    },
    infoTabs: () => cardTabs.map((t) => t.uid),
    infoCurrent: () => cardCurrent,
    // R7 Q1: the badge and the add button follow the class, so a card dropped or deleted on the board shows here.
    // R8 LA-f1: the board calls this on every frame while its own search is active. Only a mark that really flipped
    // recounts the foot (and only while the library shows); board rows follow on a structural frame, at most once per
    // preview age, never on a frame that only moved the camera.
    refreshMarks({ structural = false } = {}) {
      let flipped = false;
      for (const r of panel.querySelectorAll(".pxd-panel__row")) {
        const s = r.dataset?.string || r.getAttribute("data-string");
        const onNow = Boolean(on.isOnBoard?.(s));
        const badge = [...(r.children || [])].find((c) => c.classList?.contains("pxd-panel__row-on")) || null;
        // A row an add marked ahead of the board (class on, no badge yet) counts as a flip too.
        if (r.classList.contains("pxd-panel__row--on") === onNow && Boolean(badge) === (onNow && Boolean(s))) continue;
        flipped = true;
        r.classList.toggle("pxd-panel__row--on", onNow);
        if (onNow && !badge && s) el("span", "pxd-panel__row-on", r, "On board");
        else if (!onNow && badge) badge.remove();
        const add = r.querySelector(".pxd-panel__cell-add");
        if (add) {
          add.setAttribute("aria-label", onNow ? "Add again" : "Add to board");
          add.setAttribute("title", onNow ? "Add again" : "Add to board");
        }
      }
      calendar?.refreshMarks();
      const shown = api.isOpen();
      if (flipped && notOn) {
        retireHidden();
        fixDayStops();
        if (shown) paintFoot();
      }
      if (structural && shown && clockNow() - followAt >= PREVIEW_MAX_AGE) followBoards();
    },
    // R8 LA-b: a board was deleted or brought back (the map's delete, its Undo, Roam's own undo). The board rows' cached
    // reads go and the rows follow at once when the panel shows, else at its next open. The boards it names lose their
    // reads too, listed or not: a search that ran while a board was gone may list it again later.
    boardsChanged(uids = []) {
      const keys = new Set((Array.isArray(uids) ? uids : []).filter(Boolean).map((u) => `board:${u}`));
      for (const r of results.querySelectorAll(".pxd-panel__row")) if (r.pxdBoardKey) keys.add(r.pxdBoardKey);
      for (const key of keys) { try { on.preview?.forget?.(key); } catch { /* host */ } }
      followBoards();
    },
    dispose() {
      panelDisposed = true;
      unwatchAllGone();
      if (qlCell) { qlCell = null; try { on.closeQuickLook?.(); } catch { /* host */ } }
      covers?.dispose();
      pxCovers?.dispose();
      try { pxOff?.(); } catch { /* adapter */ }
      qlKeys(false);
      stopPickerOutside();
      clearSearchTimers();
      underTimer?.();
      underTimer = null;
      queryId += 1;
      calendar?.dispose();
      contents?.dispose();
      contents = null;
      calendar = null;
      grid?.dispose();
      stylePanel?.dispose?.();
      stylePanel = null;
      clearThumbRows();
      dropCellQueue();
      forgetDayCells();
      unmountInfo();
      dropDragFallback();
      if (myDrag && panelDrag() === myDrag) endPanelDrag("cancel");
      dragRow = null;
      myDrag = null;
      listeners.splice(0).forEach((off) => off());
      rowOffs.splice(0).forEach((entry) => entry.off());
      panel.remove();
    },
  };
  return api;
}
