// Item shells (card / text / section), static content, LOD, culling, idle-chunked mounting,
// and edit mode (spec 3.2). Roam content only ever comes from host.renderString /
// renderBlock / renderPage. The PDF cover is the one <img>: a page image the integrator
// already cached. Nothing here fetches the file or writes the graph.

import { countText } from "../model/card-face.js";
import { placeNearAnchor } from "./avoid.js";
import { createRowScheduler, isHeavyRow, mountFpsFromStamps, pushFrameStamp } from "./progressive.js";
import { frameSliceMs } from "../frame-clock.js";
import { DEFAULT_SIZES, FONT_SIZES, MIN_SIZES, PALETTE, attrNameOf, classifyString, cssColor, firstLine, hexColor, isUntitledBoard, boardLabel, parseBoardTitle, parseLoneImage, plainText } from "../model/schema.js";
import { IMAGE_CARD_CHROME_X, IMAGE_CARD_CHROME_Y, imageCardSize } from "../model/image-aspect.js";
import { isQueryString } from "../model/query.js";
import { trim } from "../text-fast.js";
import { createQueryCards } from "./query-card.js";
import { dueChip, isTaskString, taskAttrId, taskMeta, taskNamesSig } from "../model/tasks.js";
import { commentCount } from "../model/section6.js";
import { commentBadgeCount } from "../model/comments.js";
import { LINKED_REF_CAP, filterLinkedRefs, linkedRefCard, linkedRefLabel } from "../model/refs.js";
import { boardNestSummary, boardPreview, descendantsOf, sectionNoteUid } from "../model/board.js";
import { cancelPrefetch, schedulePrefetch } from "../prefetch.js";
import { outsideBadgeText, outsideTip } from "../model/arrow-home.js";
import { CARD_MIME } from "./panel.js";
import { lodForZoom, rectsIntersect } from "../model/geometry.js";
import { isShape, shapeDash, shapePadding, shapePath, shapeStrokeWidth } from "../model/shapes.js";
import { fillFromTags, highlighterTags } from "../model/highlighter.js";
import { highlightNote } from "../model/highlight.js";
import { paletteEntries, paletteVars, statusApi, statusLook, statusPalette } from "../model/status-tags.js";
import { openStatusChooser } from "./task-popover.js";
import { nudgeEditorMenus, registerEditorMenus } from "./editor-menus.js";
import { applyEditorCounterScale, REST_LINE } from "./editor-scale.js";
import { UNMOUNT_GRACE_MS, intrinsicSize, shellOffscreen, unmountDue } from "./offscreen.js";
import { isStructuralString, parseRegion } from "../model/regions.js";
import { endpointHitsOf } from "../model/endpoints.js";
import { clipMarkMeasure } from "../model/mark-ends.js";
import { quoteKey, spanAtPoint, spanIndexIn, spanMatch, spanMeasure } from "../model/span-ends.js";
import { paintedRectOfElement, polygonClipInBox } from "../model/image-region.js";
import { regionRefModel } from "../model/region-card.js";
import { imageRegionRows, regionBadge } from "../model/region-menu.js";
import { renderRegionCard, thumbRequest } from "./region-card.js";
import { continueAfterBlob } from "./blob-yield.js";
import { SOLO_CLASS, TAP_EDIT_CLASS, tapEditItem } from "./tap-edit.js";
import { mountChutePill } from "./chute-view.js";
import { inkKey, inkSvgPaths } from "../model/ink.js";
import { copyDrawingPixels, renderDrawingCard } from "./drawing-card.js";
import { PLEXUS_LIBRARIES_PREFIX, shapeRefModel } from "../model/plexus-library.js";
import { defaultInflate, shapeSvgSrc } from "../host/roam-plexus.js";
import { assertionsOf, attrOptions, displayValue } from "../model/attr-model.js";
import { renderShapeCard } from "./shape-card.js";
import { PDF_CARD_MAX, clampPdfCard, coverModel, coverOuterBox, embedSplit, pdfMacroUrl, readerRule, writeReaderPage } from "../model/pdf.js";
import { PROVIDER_LABEL, VIDEO_MACRO_RE, classifyVideoUrl, countTimestampBlocks, hasVideoTimestamp, parseVideoSource, parseVideoTimestamp } from "../model/video-macro.js";
import { paintPdfChipStrip } from "./pdf-chip-strip.js";
import { guardCallback } from "../guard.js";
import { notedSpeedFlags, onSettingsChange, parseSpeedFlags, SETTING_IDS, shapeCardLook } from "../settings.js";
import { BODY_EDITING, setBodyState } from "../body-state.js";
import { authorBlockUid, buildSourceChip, chipWithAuthor, sourceChipFor, sourceChipKey } from "../model/source-chip.js";
import { isSourceAttrString, sourcePinOf } from "../model/pdf-pin.js";
import { buildPinChip } from "./pdf-pin-view.js";
import { clippingOfString } from "../model/clipping.js";
import { SHEET_CONTAINER, isSheetString } from "../model/sheet-block.js";
import { isRoamTableString, tableUidOf } from "../model/roam-table.js";
import { fitTableHost, mountRoamTable } from "./table-card.js";
import { createBucketHost } from "./buckets.js";
import { findCell, forgetTableCells, measureCell, revealCell, watchTable } from "./table-cells.js";
import { blockUidFromNode, isComposingKey } from "./editor-keys.js";
import { quietTextarea } from "./quiet-textarea.js";
import { CARD_REFS_MAX } from "../model/card-refs.js";
import { previewThemeKey, renderBoardPreviewCanvas } from "./board-preview-canvas.js";
import { isPlainRowString } from "../model/plain-row.js";
import { createMindBody } from "./mind-view.js";
import { mindRowMeasure } from "../model/mind-tree.js";
import { childIsOpen, findBlock, focusStep, PEEK_ANIM_MS, PEEK_HOVER_MS, PEEK_LEAVE_MS, peekAllowed } from "../model/card-children.js";
import { shortcutPlace } from "../model/shortcut.js";
import { isOwnLocked } from "../model/lock.js";
import { summarizeCardFocus } from "../model/card-focus.js";
import { epubCardState } from "../model/epub-source.js";
import { mayBeWebLink, parseWebCardSource, readWebCardChildren } from "../model/web-link.js";

export { epubCardState };

const SIDES = ["top", "right", "bottom", "left"];
const CHUNK_MS = 8;
const LRU_CAP = 80;
const FAST_IMG_CAP = 300;
const PUBLIC_IMG_URL = /^https?:\/\//i;
const ENC_IMG_URL = /\.enc(?:[?#]|$)/i;
// E3-3 (perf2, speed flag quietBodies): card bodies whose last mount (Roam render included) took this long or more, by
// uid, for the session. Such a body mounts again only in a quiet background slice, never inside a pan's content pass.
const SLOW_BODY_MS = 50;
// Fix R3: after an edit exit blurs Roam's textarea, how long Plexus waits (ms per check) for Roam's own save before
// it writes the typed text itself.
export const FLUSH_RECHECK_MS = Object.freeze([0, 30, 90, 200]);
// Fix R4: how long opening the same card again waits for that pending text to land (a paced write queue can be slow).
const FLUSH_LAND_CAP_MS = 1500;
const slowBodies = new Map();
const noteBodyMs = (uid, ms) => {
  if (ms >= SLOW_BODY_MS) {
    slowBodies.delete(uid);
    slowBodies.set(uid, ms);
    if (slowBodies.size > 500) slowBodies.delete(slowBodies.keys().next().value);
  } else slowBodies.delete(uid);
};
const UNMOUNT_AFTER_MS = UNMOUNT_GRACE_MS;
const HYDRATE_CAP_MS = 900;
export const CONTENT_LIMIT = 12;
// UX3 A1: rows show to the depth Roam shows (open blocks only). CONTENT_LIMIT still caps the rows; key and poster
// walks stop after CONTENT_NODES blocks.
export const CONTENT_DEPTH = 32;
const CONTENT_NODES = 64;
const OUTLINE_CAP = 300;
const OUTLINE_FETCH = 2000;
const PAGE_WATCH_MAX = 8;
const PAGE_REFRESH_MS = 250;
const BLOCK_REFRESH_MS = 250;
const GROW_CAP = 900;
const HEADER_H = 32;
const META_H = 28;
const REF_TITLE_MAX = 120;
const HEADER_TEXT_MAX = 160;
const SHAPE_MEMO_MAX = 400;
const SHAPE_REF_PULL = "[:block/uid :block/string {(limit :block/children nil) [:block/uid :block/string]}]";
const TINY_MINI_PX = 28;
const ATTR_CHIPS_MAX = 3;
const SVG_NS = "http://www.w3.org/2000/svg";
const ROW_BOARD_W = 220;
const ROW_BOARD_H = 90;
const ROW_BOARD_THUMBS = 4;
const BOARD_KEY_DEPTH = 3;
const BOARD_KEY_NODES = 400;
const KID_ROW_H = 22;
const PEEK_DELAY_MS = 400;
const DROP_PEEK_MS = 500;
const PEEK_TOP = 12;
const PEEK_SUB = 4;
const PEEK_TEXT_MAX = 140;

const now = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now());

// Names the colour highlighter publishes as --cl-lh-* / --cl-dk-*. pxd-hl is set only when one of them is non-empty.
const HL_NAMES = ["red", "orange", "yellow", "green", "blue", "purple", "pink", "gray", "grey", "teal", "indigo"];

function bodyStyleOf(doc) {
  const view = doc?.defaultView || globalThis;
  const body = doc?.body;
  if (!body || typeof view?.getComputedStyle !== "function") return null;
  try { return view.getComputedStyle(body); } catch { return null; }
}

function hlValue(style, name) {
  if (!style || typeof style.getPropertyValue !== "function") return "";
  const value = style.getPropertyValue(name);
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

export function syncBoardHighlighter(doc, root) {
  if (!root?.classList) return false;
  const style = bodyStyleOf(doc);
  let on = false;
  if (style) {
    for (const name of HL_NAMES) {
      if (hlValue(style, `--cl-lh-${name}`) || hlValue(style, `--cl-dk-${name}`)) { on = true; break; }
    }
  }
  root.classList.toggle("pxd-hl", on);
  return on;
}

// probe(name) reads the light or dark highlighter variable, picked from the board root.
function hlProbe(style, dark) {
  return (key) => {
    const raw = String(key || "");
    const name = raw.replace(/^--cl-(?:lh|dk)-/, "").toLowerCase();
    if (!/^[a-z0-9_]+$/.test(name)) return "";
    const chosen = `${dark ? "--cl-dk-" : "--cl-lh-"}${name}`;
    if (raw.startsWith("--cl-") && raw !== chosen) return "";
    return hlValue(style, chosen);
  };
}

export function isTextEntryTarget(target) {
  if (!target || typeof target !== "object") return false;
  const tag = String(target.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  if (target.isContentEditable) return true;
  if (typeof target.getAttribute === "function" && target.getAttribute("contenteditable") === "true") return true;
  if (typeof target.closest !== "function") return false;
  // Not ".rm-block__input": the board is mounted inside the diagram block's own view-mode div of that class,
  // so an ancestor match would make every key on the board look like typing. Roam's editor is a textarea
  // (caught above). An ancestor that contains the board is a host wrapper, not an input.
  // The Ask AI window (.pxd-ask) floats over the board: every key in it is the window's, buttons included. So is
  // every key in a shape gallery (.pxd-shapes): its arrows move between shapes, not the selected cards. So is every
  // key in the Add panel's calendar (.pxd-lcal, R7 L2): arrows move between days.
  const hit = target.closest("[contenteditable=\"true\"], .pxd-label--editing, .pxd-section__title--editing, .pxd-input, .pxd-ask, .pxd-shapes, .pxd-lcal, .pxd-print-dialog, .pxd-lift-dialog");
  return Boolean(hit && !hit.querySelector?.(".pxd-root"));
}

// L5-C: true only when target is a live, visible text entry element (never a detached or display:none/hidden node).
export function isVisibleTextEntry(target) {
  if (!isTextEntryTarget(target)) return false;
  if (target.isConnected === false) return false;
  for (let node = target; node && typeof node === "object"; node = node.parentElement) {
    if (node.hidden === true || node.getAttribute?.("hidden") != null) return false;
    const style = node.style;
    if (style?.display === "none" || style?.visibility === "hidden") return false;
    const view = node.ownerDocument?.defaultView;
    if (typeof view?.getComputedStyle === "function" && node.nodeType === 1) {
      try {
        const cs = view.getComputedStyle(node);
        if (cs?.display === "none" || cs?.visibility === "hidden") return false;
      } catch { /* stub */ }
    }
  }
  return true;
}

// A plain wheel over a page card body scrolls that body until it reaches an end. Cmd/Ctrl+wheel (a pinch) is the board's.
export function pageBodyWantsWheel(target, event) {
  if (!target || typeof target.closest !== "function" || !event) return null;
  if (event.ctrlKey || event.metaKey) return null;
  const dy = Number(event.deltaY) || 0;
  if (!dy) return null;
  const list = target.closest(".pxd-drawing-region-list.is-open");
  if (list && scrollRoom(list, dy)) return list;
  const body = target.closest(".pxd-item__body");
  if (!body) return null;
  const card = body.closest?.(".pxd-item--page")
    || body.closest?.(".pxd-item--kids")
    || (body.classList?.contains?.("pxd-item__body--source") ? body.closest?.(".pxd-item") : null);
  if (!card || card.classList?.contains?.("pxd-item--editing") || card.classList?.contains?.("pxd-item--thumb")) return null;
  return scrollRoom(body, dy) ? body : null;
}

function scrollRoom(el, dy) {
  const room = (Number(el.scrollHeight) || 0) - (Number(el.clientHeight) || 0);
  if (room <= 1) return false;
  const top = Number(el.scrollTop) || 0;
  if (dy > 0 ? top >= room - 1 : top <= 0) return false;
  return true;
}

function synthesizeBlockClick(host, point = null) {
  if (!host?.dispatchEvent) return false;
  const rect = host.getBoundingClientRect?.() || { left: 0, top: 0, width: 0, height: 0 };
  const left = Number(rect.left) || 0;
  const top = Number(rect.top) || 0;
  const width = Number(rect.width) || 0;
  const height = Number(rect.height) || 0;
  const px = Number(point?.x);
  const py = Number(point?.y);
  const clientX = Number.isFinite(px) && width > 0 ? Math.max(left + 1, Math.min(left + width - 1, px)) : left + 2;
  const clientY = Number.isFinite(py) && height > 0 ? Math.max(top + 1, Math.min(top + height - 1, py)) : top + (height / 2);
  const init = {
    bubbles: true,
    cancelable: true,
    composed: true,
    button: 0,
    buttons: 1,
    detail: 1,
    clientX,
    clientY,
  };
  const Ctor = host.ownerDocument?.defaultView?.MouseEvent || globalThis.MouseEvent;
  for (const type of ["mousedown", "mouseup", "click"]) {
    const event = typeof Ctor === "function" ? new Ctor(type, init) : { type, ...init };
    host.dispatchEvent(event);
  }
  return true;
}

export function focusRoamInput(el, point = null) {
  if (!el) return false;
  try { el.focus?.({ preventScroll: true }); } catch { try { el.focus?.(); } catch { /* unfocused */ } }
  synthesizeBlockClick(el, point);
  return true;
}

// PGE-2. Offsets are screen px from getBoundingClientRect (body top to the row, then to the input).
// scrollTop is world px. A page editor is not counter-scaled, so a screen delta is divided by the board zoom.
export function pageEditScrollTop(scrollTop, inputOffset, rowOffset, zoom) {
  const base = Number(scrollTop);
  const top = Number.isFinite(base) ? base : 0;
  const row = Number(rowOffset);
  const input = Number(inputOffset);
  if (!Number.isFinite(row) || !Number.isFinite(input)) return Math.max(0, top);
  const delta = input - row;
  if (!delta) return Math.max(0, top);
  const z = Number(zoom);
  const scale = z > 0 && Number.isFinite(z) ? z : 1;
  return Math.max(0, top + delta / scale);
}

// U2. The caret is taken from the rest-state row, before renderPage replaces it.
// Fold and more controls are not part of the block string.
function pageCaretText(node) {
  if (!node || node.nodeType !== 3) return "";
  return String(node.nodeValue ?? node.textContent ?? "");
}

function pageCaretChrome(node) {
  let el = node?.nodeType === 1 ? node : node?.parentElement;
  while (el && el.nodeType === 1) {
    if (el.classList?.contains("pxd-row__fold") || el.classList?.contains("pxd-row__more") || el.classList?.contains("pxd-grip") || el.classList?.contains("pxd-port")) return true;
    if (el.classList?.contains("pxd-outline__bullet") || el.classList?.contains("pxd-outline__caret")) return true;
    if (el.hasAttribute?.("data-pxd-row")) return false;
    el = el.parentElement;
  }
  return false;
}

// W7-W1-5 (speed flag caretFrameRead): the caret keeper reads layout (three boxes, a computed style). In the
// animation frame those reads force the layout the key dirtied, before the board's own frame writes dirty it again.
// After paint (the frame, then a task) the layout is clean and the reads are free; the scroll write lands before the
// next frame. One read per frame either way: the caller's guard drops repeats until the read has run.
export function caretReadScheduler(read, { frame, later, afterPaint }) {
  return () => {
    if (typeof afterPaint === "function" && afterPaint() && typeof later === "function") frame(() => { later(read); });
    else frame(read);
  };
}

// PCW-3. The screen band [top, bottom] of a textarea's caret line, estimated from the text before the caret: the
// visual line count is the box height over the line height, and the caret's line is its logical line when nothing
// wraps, else its share of the characters. Null for a short (one or two line) box, where the box is the line.
export function textareaCaretBand(doc, active, rect) {
  if (!active || !rect || String(active.tagName || "").toUpperCase() !== "TEXTAREA") return null;
  if (typeof active.selectionStart !== "number") return null;
  const height = Number(rect.height) || 0;
  if (!(height > 44)) return null;
  const rectTop = Number(rect.top) || 0;
  const rectBottom = Number.isFinite(Number(rect.bottom)) ? Number(rect.bottom) : rectTop + height;
  let style = null;
  try { style = doc?.defaultView?.getComputedStyle?.(active) || null; } catch { style = null; }
  const layoutH = Number(active.offsetHeight) || 0;
  const scale = layoutH > 0 ? height / layoutH : 1;
  const lhPx = parseFloat(style?.lineHeight);
  const lh = (Number.isFinite(lhPx) && lhPx > 0 ? lhPx : 19.5) * scale;
  const padTop = (parseFloat(style?.paddingTop) || 0) * scale;
  const padBottom = (parseFloat(style?.paddingBottom) || 0) * scale;
  const value = String(active.value ?? "");
  const sel = Math.max(0, Math.min(value.length, active.selectionStart));
  const lines = Math.max(1, Math.round(Math.max(lh, height - padTop - padBottom) / lh));
  const logicalTotal = value.split("\n").length;
  const logicalBefore = value.slice(0, sel).split("\n").length - 1;
  const line = lines <= logicalTotal
    ? Math.min(lines - 1, logicalBefore)
    : Math.min(lines - 1, Math.floor((sel / Math.max(1, value.length)) * lines));
  const top = Math.max(rectTop, Math.min(rectBottom - lh, rectTop + padTop + line * lh));
  const bottom = Math.min(rectBottom, top + lh);
  return { top, bottom };
}

function pageCaretSize(node) {
  if (!node || pageCaretChrome(node)) return 0;
  if (node.nodeType === 3) return pageCaretText(node).length;
  const kids = node.childNodes ? Array.from(node.childNodes) : [];
  if (kids.length) {
    let n = 0;
    for (const kid of kids) n += pageCaretSize(kid);
    return n;
  }
  return node.nodeType === 1 ? String(node.textContent ?? "").length : 0;
}

function pageCaretOffset(root, node, offset) {
  const index = Math.max(0, Number(offset) || 0);
  if (!root || !node) return 0;
  if (node !== root && typeof root.contains === "function" && !root.contains(node)) return 0;
  let count = 0;
  const visit = (current) => {
    if (!current || pageCaretChrome(current)) return false;
    if (current === node) {
      if (current.nodeType === 3) {
        count += Math.min(index, pageCaretText(current).length);
        return true;
      }
      const kids = current.childNodes ? Array.from(current.childNodes) : [];
      if (kids.length) {
        const n = Math.min(index, kids.length);
        for (let i = 0; i < n; i += 1) count += pageCaretSize(kids[i]);
      } else {
        count += Math.min(index, String(current.textContent ?? "").length);
      }
      return true;
    }
    if (current.nodeType === 3) {
      count += pageCaretText(current).length;
      return false;
    }
    const kids = current.childNodes ? Array.from(current.childNodes) : [];
    for (const kid of kids) if (visit(kid)) return true;
    return false;
  };
  visit(root);
  return count;
}

function pageCaretRow(node) {
  const el = node?.nodeType === 1 ? node : node?.parentElement;
  if (!el) return null;
  if (el.matches?.("[data-pxd-row]")) return el;
  return el.closest?.("[data-pxd-row]") || null;
}

function caretHit(doc, x, y) {
  const px = Number(x);
  const py = Number(y);
  if (!doc || !Number.isFinite(px) || !Number.isFinite(py)) return null;
  let hit = null;
  try {
    if (typeof doc.caretPositionFromPoint === "function") {
      const pos = doc.caretPositionFromPoint(px, py);
      if (pos?.offsetNode) hit = { node: pos.offsetNode, offset: pos.offset };
    }
  } catch { /* point */ }
  if (!hit?.node) {
    try {
      if (typeof doc.caretRangeFromPoint === "function") {
        const range = doc.caretRangeFromPoint(px, py);
        if (range?.startContainer) hit = { node: range.startContainer, offset: range.startOffset };
      }
    } catch { /* range */ }
  }
  return hit?.node ? hit : null;
}

export function pageCaretAtPoint(doc, x, y) {
  const hit = caretHit(doc, x, y);
  if (!hit) return null;
  const rowEl = pageCaretRow(hit.node);
  const row = rowEl?.getAttribute?.("data-pxd-row") || "";
  if (!row) return null;
  return { row, offset: pageCaretOffset(rowEl, hit.node, hit.offset) };
}

// G1. A note or block card has one string, not a page row. The checkbox, grips and
// ports are not characters. task is true when the rendered title already dropped {{[[TODO]]}}.
const NOTE_CARET_SKIP = ".pxd-item__editor, .pxd-task-check, .pxd-grip, .pxd-port, .pxd-row-port, .pxd-row__fold, .pxd-row__more";

export function noteCaretAtPoint(doc, x, y) {
  const hit = caretHit(doc, x, y);
  if (!hit) return null;
  const el = hit.node.nodeType === 1 ? hit.node : hit.node.parentElement;
  if (!el || el.closest?.(NOTE_CARET_SKIP)) return null;
  const root = el.closest?.(".pxd-item__string") || el.closest?.(".pxd-rs");
  if (!root || root.closest?.(NOTE_CARET_SKIP)) return null;
  const card = root.closest?.("[data-uid]");
  return {
    uid: card?.getAttribute?.("data-uid") || "",
    offset: pageCaretOffset(root, hit.node, hit.offset),
    task: Boolean(root.classList?.contains("pxd-item__tasktext")),
  };
}

// Window id is the full segment between `block-input-` and `-<rowUid>` (matching Roam's `block-input-${windowId}-${uid}`
// id format for both `-body-outline-` and `render-page-path-` / `render-block-path-` embeds). Without a rowUid, fall back
// to the prefix before `-body-` or `data-window-id`.
// A wrong window id focuses the outline copy of the same block and Roam clears the embed.
export function pageEditWindowId(editor, rowUid = "") {
  if (!editor?.querySelectorAll) return "";
  const prefix = "block-input-";
  const suffix = rowUid ? `-${rowUid}` : "";
  let byBody = "";
  for (const node of editor.querySelectorAll(".rm-block__input, textarea, [id^='block-input-']")) {
    const id = String(node.id || node.getAttribute?.("id") || "");
    if (!id.startsWith(prefix)) continue;
    if (suffix && id.endsWith(suffix) && id.length > prefix.length + suffix.length) {
      return id.slice(prefix.length, id.length - suffix.length);
    }
    if (!byBody) {
      const bodyAt = id.indexOf("-body-");
      if (bodyAt > prefix.length) byBody = id.slice(prefix.length, bodyAt);
    }
  }
  if (byBody) return byBody;
  const own = editor.getAttribute?.("data-window-id");
  if (own) return String(own);
  const marked = editor.querySelector?.("[data-window-id]")?.getAttribute?.("data-window-id");
  return marked ? String(marked) : "";
}

// The block uid of a Roam editing input (block-input-<window>-body-outline-<page>-<uid>). Uids may hold "-", so with
// `known` every suffix after a "-" is tried, shortest first; without it a Roam 9-character tail wins.
export function blockUidOfInput(el, { known = null, fallback = "" } = {}) {
  const id = String(el?.id || el?.getAttribute?.("id") || "");
  const prefix = "block-input-";
  if (id.startsWith(prefix)) {
    const rest = id.slice(prefix.length);
    const tails = [];
    for (let i = rest.length - 1; i > 0; i -= 1) if (rest[i] === "-" && i < rest.length - 1) tails.push(rest.slice(i + 1));
    if (typeof known === "function") {
      for (const tail of tails) {
        try { if (known(tail)) return tail; } catch { /* keep looking */ }
      }
    }
    const nine = /-([A-Za-z0-9_-]{9})$/.exec(rest);
    if (nine) return nine[1];
    if (tails.length) return tails[0];
  }
  return fallback || "";
}

// The body's used font is the rest size (13px, or 14px on a block-look card, or a custom size).
// Reading the textarea would compound: its font is already the screen size.
function restFontPx(node) {
  if (!node) return 14;
  try {
    const view = node.ownerDocument?.defaultView || globalThis;
    const cs = view?.getComputedStyle?.(node);
    const raw = cs?.fontSize || cs?.getPropertyValue?.("font-size") || "";
    const n = parseFloat(raw);
    if (n > 0 && Number.isFinite(n)) return n;
  } catch { /* computed style */ }
  return 14;
}

// The rest text's font and line ratio. The ratio is --pxd-ol-lh on a Roam-outline card (1.5), else the card string's
// computed line-height over its font (1.4). A hard 1.4 made an outline card's lines 2.5 px shorter per line in edit at
// 88%. Never the textarea: its line-height is already the screen size. Stubs with no computed values get REST_LINE.
const cssNumber = (cs, prop, name) => {
  const n = parseFloat(cs?.[prop] || cs?.getPropertyValue?.(name) || "");
  return n > 0 && Number.isFinite(n) ? n : 0;
};
// v3.49: `focal` names the zoomed-in block's text. Under a child focus it is the card's top row (no card string).
// First in document order under the zoomed row: its own line comes before its children.
const FOCAL_TEXT = ".pxd-outline--zoomed .pxd-outline__line .pxd-block__text";
function restTypography(body, card = body?.parentElement, focal = false) {
  let fontPx = restFontPx(body);
  let lineRatio = REST_LINE;
  try {
    const view = body?.ownerDocument?.defaultView || globalThis;
    const str = (focal ? body?.querySelector?.(FOCAL_TEXT) : null) || body?.querySelector?.(".pxd-item__string, .pxd-item__text") || null;
    const ss = str ? view?.getComputedStyle?.(str) : null;
    const strFont = cssNumber(ss, "fontSize", "font-size");
    if (strFont > 0) fontPx = strFont;
    const cs = card ? view?.getComputedStyle?.(card) : null;
    const ol = parseFloat(cs?.getPropertyValue?.("--pxd-ol-lh") || "");
    if (ol > 0 && Number.isFinite(ol)) lineRatio = ol;
    else if (ss) {
      const raw = String(ss.lineHeight || ss.getPropertyValue?.("line-height") || "").trim();
      const line = cssNumber(ss, "lineHeight", "line-height");
      if (line > 0 && /px$/i.test(raw) && fontPx > 0) lineRatio = line / fontPx;
      else if (line > 0 && /^[0-9.]+$/.test(raw)) lineRatio = line;
    }
  } catch { /* computed style */ }
  return { fontPx, lineRatio };
}

// Page edit stays in world px, the same size as the rows it replaces. Note editors keep the counter-scale.
// `rest` is the typography read when the edit began; the rest string has left the body by a later rescale.
// v3.49: under a child focus the top block is the focal size and its children are not (rest.kidFontPx). The counter-
// scale paints one screen font on every input; the child rows get theirs back here.
function scaleCardEditor(editor, zoom, rest = null) {
  if (editor?.classList?.contains("pxd-page-edit")) return false;
  const type = rest || restTypography(editor?.parentElement);
  const on = applyEditorCounterScale(editor, zoom, type.fontPx, true, type.lineRatio);
  const kid = Number(type.kidFontPx);
  if (on && kid > 0 && kid !== type.fontPx) {
    const z = Number(zoom) || 1;
    const ratio = Number(type.lineRatio) > 0 ? Number(type.lineRatio) : REST_LINE;
    // Scope to .rm-block-children strictly inside the card editor: the board itself sits inside Roam's outer page
    // .rm-block-children, so editor.querySelectorAll(".rm-block-children textarea") would also match the top focal block.
    for (const kids of editor.querySelectorAll?.(".rm-block-children") || []) {
      for (const node of kids.querySelectorAll?.("textarea, .rm-block__input") || []) {
        node.style?.setProperty?.("font-size", `${kid * z}px`, "important");
        node.style?.setProperty?.("line-height", `${kid * ratio * z}px`, "important");
      }
    }
  }
  return on;
}

function nextFrame() {
  return new Promise((resolve) => {
    const raf = globalThis.requestAnimationFrame;
    if (typeof raf === "function") raf(() => resolve());
    else setTimeout(resolve, 16);
  });
}

export async function waitHydrateQuiet(el, capMs = HYDRATE_CAP_MS) {
  const MO = globalThis.MutationObserver;
  if (!el || typeof MO !== "function") {
    await nextFrame();
    await nextFrame();
    return;
  }
  let mutations = 0;
  const observer = new MO(() => { mutations += 1; });
  try { observer.observe(el, { childList: true, subtree: true, attributes: true, characterData: true }); } catch { /* stub */ }
  const start = Date.now();
  const grace = 250;
  let quiet = 0;
  let saw = false;
  try {
    while (Date.now() - start < capMs) {
      if (!saw && Date.now() - start >= grace) break;
      await nextFrame();
      if (mutations > 0) { saw = true; quiet = 0; } else if (saw) quiet += 1;
      mutations = 0;
      if (saw && quiet >= 2) break;
    }
  } finally {
    observer.disconnect();
  }
}

export const childString = (c) => c?.[":block/string"] ?? c?.string ?? "";
export const childKids = (c) => c?.[":block/children"] ?? c?.children ?? [];
const childUid = (c) => c?.[":block/uid"] ?? c?.uid ?? "";

// WS12: the rows of a {{[[table]]}} block as [[{ uid, string }]], from its pulled children, when the whole table is
// plain text Roam would draw unchanged. Each child is a row; the row block is column 1, its one child column 2, and
// so on. A cell with two or more children (a row span), a cell with markup, an empty or oversized table: null.
export const STATIC_TABLE_ROWS = 60;
export const STATIC_TABLE_COLS = 12;
const STATIC_TABLE_PULL = STATIC_TABLE_ROWS * (STATIC_TABLE_COLS + 1) + 1;
const countTableNodes = (kids) => {
  let n = 0;
  const stack = Array.isArray(kids) ? [...kids] : [];
  while (stack.length && n < STATIC_TABLE_PULL) {
    const node = stack.pop();
    n += 1;
    const next = childKids(node);
    if (Array.isArray(next)) for (const k of next) stack.push(k);
  }
  return n;
};
const sortedKids = (node) => {
  const kids = childKids(node);
  if (!Array.isArray(kids) || kids.length < 2) return Array.isArray(kids) ? kids : [];
  return kids
    .map((c, i) => ({ c, i }))
    .sort((a, b) => (a.c?.[":block/order"] ?? a.i) - (b.c?.[":block/order"] ?? b.i) || a.i - b.i)
    .map(({ c }) => c);
};
export function staticTableRows(kids, { rows: maxRows = STATIC_TABLE_ROWS, cols: maxCols = STATIC_TABLE_COLS } = {}) {
  const rowNodes = sortedKids({ children: kids });
  if (!rowNodes.length || rowNodes.length > maxRows) return null;
  const out = [];
  for (const row of rowNodes) {
    const cells = [];
    for (let cell = row; cell; ) {
      if (cells.length >= maxCols) return null;
      const s = childString(cell);
      if (typeof s !== "string" || !isPlainRowString(s)) return null;
      cells.push({ uid: String(childUid(cell) || ""), string: s });
      const next = childKids(cell);
      if (!Array.isArray(next) || next.length === 0) break;
      if (next.length > 1) return null;
      cell = next[0];
    }
    out.push(cells);
  }
  return out;
}

const childProps = (c) => c?.[":block/props"] ?? c?.props;

const KIDS_KINDS = ["note", "block"];
const isKidsCard = (item) => item?.type === "card" && KIDS_KINDS.includes(item.kind);
// EK-2: a sticky is a text item with the sticky look. Its body is the live Roam block, so the string is not part
// of the content key while the live editor owns it.
const isSticky = (item) => item?.type === "text" && item.look === "sticky" && !item.shape;
const STICKY_TITLE_MAX = 40;
const stickyTitleOf = (string) => {
  const line = plainText(firstLine(String(string || ""))).trim();
  return line ? line.slice(0, STICKY_TITLE_MAX) : "Note";
};
// Direct children that count as rows. Better Tasks attribute children are chips, never rows, bullets or badge counts.
const isTaskAttrString = (s) => taskAttrId(s) !== null;
const skipChildString = (s) => isTaskAttrString(s) || isStructuralString(s) || isSourceAttrString(s);
// Poster P3: the "Print sheets" block of a printed PDF holds only records.
const isSheetBox = (c) => childString(c).trim() === SHEET_CONTAINER && childKids(c).length > 0 && childKids(c).every((k) => isSheetString(childString(k)));
export const visibleKids = (list) => (list || []).filter((c) => !skipChildString(childString(c)) && !isSheetBox(c));
// A note card whose block is a task, with Better Tasks loaded, draws a light Plexus checkbox (a span, not an input, so
// it is not one of Better Tasks' 100 decorated checkboxes) and renders the rest of the title with the marker cut off.
// A click on that checkbox completes through Better Tasks' own checkbox path (src/view/task-complete.js), so the
// Completed date and the next occurrence still happen. Without Better Tasks the card flips the marker itself.
let taskBlockOn = () => false;
// TSK-3. Changes with the Task Status Tags list, so a rename or recolour repaints task cards.
let statusSig = "";
const TASK_MARK = /^\s*\{\{\[\[(?:TODO|DONE)\]\]\}\}\s?/;
const isTaskCard = (item) => item?.type === "card" && item.kind === "note" && isTaskString(item.string);
// Rows renderBlocks will draw for this list (same depth and row caps).
function kidRowsOf(list, depth = 1, budget = { n: 0 }) {
  for (const c of visibleKids(list)) {
    if (budget.n >= CONTENT_LIMIT) break;
    budget.n += 1;
    const kids = childKids(c);
    if (kids.length && childIsOpen(c) && depth < CONTENT_DEPTH) kidRowsOf(kids, depth + 1, budget);
  }
  return budget.n;
}

function cardContentKey(item, live = false, pdfOpen = false, chipSig = "", coverSig = "") {
  if (item.type === "text" && item.ink) {
    return ["ink", item.color || "", inkKey(item.ink), item.lift?.layer || ""].join("\u0001");
  }
  if (isSticky(item)) {
    return ["sticky", live ? "live" : item.string, item.min ? "m" : "", item.fontSize || "", item.textColor || "", item.align || ""].join("\u0001");
  }
  const parts = [
    item.kind, item.enhanced ? "e" : "", item.string, item.collapsed ? "c" : "", item.open === false ? "x" : "", item.kids ? "k" : "",
    item.fontSize || "", item.textColor || "", item.align || "", item.fill || "", item.border || "",
    item.borderWidth || "", item.borderStyle || "",
    item.ink ? `ink:${item.color || ""}:${inkKey(item.ink)}` : "",
    item.chute ? `chute:${item.chute.ok ? 1 : 0}:${item.chute.title}` : "",
    item.titleSize || "", item.titleColor || "", item.titleFill || "", item.areaFill || "",
    taskBlockOn(item) ? `tb${taskNamesSig()}${statusSig}` : "",
    item.kind === "pdf" ? (pdfOpen ? "o" : "") : (pdfOpen ? "h" : ""),
    item.kind === "pdf" && chipSig ? chipSig : "",
    item.kind === "pdf" && coverSig ? coverSig : "",
    item.kind === "highlight" && item.highlight ? item.highlight.color ?? "" : "",
    item.kind === "highlight" && item.highlight ? item.highlight.page ?? "" : "",
    item.kind === "highlight" && item.highlight ? item.highlight.text ?? "" : "",
    item.kind === "highlight" && item.highlight?.image === true ? "img" : "",
    item.kind === "highlight" && item.highlight?.natural ? `${item.highlight.natural.w}x${item.highlight.natural.h}` : "",
    item.kind === "highlight" && item.highlight ? item.highlight.note ?? "" : "",
  ];
  if (item.kind === "board") parts.push(item.w, item.h);
  if (item.kind === "board") {
    // The mini preview draws the child board's layout, so a layout-only change inside it must refresh the card.
    let budget = BOARD_KEY_NODES;
    const walkBoard = (kids, depth) => {
      if (depth > BOARD_KEY_DEPTH) return;
      for (const c of kids) {
        if (budget-- <= 0) return;
        parts.push(childUid(c), childString(c), JSON.stringify(childProps(c) ?? null));
        walkBoard(childKids(c), depth + 1);
      }
    };
    walkBoard(item.content || [], 1);
    return parts.join("\u0001");
  }
  let nodes = CONTENT_NODES;
  const walk = (kids, depth) => {
    if (depth > CONTENT_DEPTH) return;
    parts.push(`#${kids.length}`);
    for (const c of kids) {
      if (nodes-- <= 0) return;
      const open = childIsOpen(c);
      parts.push(childString(c), open ? "o" : "x");
      if (open) walk(childKids(c), depth + 1);
    }
  };
  walk(item.content || [], 1);
  return parts.join("\u0001");
}

// One ready/unload pair per window. Disconnected renderers are dropped when either event fires.
const regionHubs = new WeakMap();

function regionHub(win) {
  if (!win || (typeof win !== "object" && typeof win !== "function")) return null;
  let hub = regionHubs.get(win);
  if (hub) return hub;
  hub = { win, entries: new Set(), listening: false };
  const detach = () => {
    if (!hub.listening) return;
    try { win.removeEventListener?.("roam-plexus:ready", hub.onReady); } catch { /* already gone */ }
    try { win.removeEventListener?.("roam-plexus:unload", hub.onUnload); } catch { /* already gone */ }
    hub.listening = false;
  };
  const prune = () => {
    for (const entry of [...hub.entries]) {
      if (entry.root?.isConnected !== false) continue;
      hub.entries.delete(entry);
      try { entry.release?.(); } catch { /* already gone */ }
    }
    if (!hub.entries.size) detach();
  };
  const fan = (key) => {
    prune();
    for (const entry of hub.entries) {
      try { entry[key]?.(); } catch { /* one renderer */ }
    }
  };
  hub.onReady = () => fan("onReady");
  hub.onUnload = () => fan("onUnload");
  hub.attach = () => {
    if (hub.listening) return;
    win.addEventListener?.("roam-plexus:ready", hub.onReady);
    win.addEventListener?.("roam-plexus:unload", hub.onUnload);
    hub.listening = true;
  };
  regionHubs.set(win, hub);
  return hub;
}

function joinRegionHub(win, entry) {
  const hub = regionHub(win);
  if (!hub) return () => {};
  hub.entries.add(entry);
  hub.attach();
  let left = false;
  return () => {
    if (left) return;
    left = true;
    hub.entries.delete(entry);
    if (!hub.entries.size) {
      try { win.removeEventListener?.("roam-plexus:ready", hub.onReady); } catch { /* already gone */ }
      try { win.removeEventListener?.("roam-plexus:unload", hub.onUnload); } catch { /* already gone */ }
      hub.listening = false;
    }
  };
}

// Static stand-in for a video, iframe, or tweet. The live node mounts only for the one open uid.
export function paintEmbedPoster(doc, parent, model, onOpen) {
  const node = doc.createElement("div");
  node.className = "pxd-embed-poster";
  const uid = String(model?.uid || "");
  if (uid) node.setAttribute("data-pxd-embed", uid);
  if (model?.kind) node.setAttribute("data-kind", String(model.kind));
  const title = doc.createElement("div");
  title.className = "pxd-embed-poster__title";
  title.textContent = String(model?.title || "Embed");
  node.append(title);
  const label = typeof model?.label === "string" ? model.label.trim() : "";
  if (label) {
    const count = doc.createElement("div");
    count.className = "pxd-embed-poster__count";
    count.textContent = label;
    node.append(count);
  }
  const thumb = typeof model?.thumb === "string" ? model.thumb : "";
  if ((thumb.startsWith("data:image/") || thumb.startsWith("blob:")) && !/["'()]/.test(thumb)) {
    node.style.backgroundImage = `url("${thumb}")`;
  }
  // HEP-12: a video poster: its provider, a YouTube thumbnail (no iframe until Play), how many timestamps it has.
  const video = model?.video && typeof model.video === "object" ? model.video : null;
  if (video) {
    node.classList.add("pxd-video-poster");
    if (video.provider === "html5-audio") node.classList.add("pxd-video-poster--audio");
    node.setAttribute("data-provider", String(video.provider || ""));
    const poster = String(video.posterUrl || "");
    if (/^https:\/\/i\.ytimg\.com\/vi\/[\w-]+\/hqdefault\.jpg$/.test(poster)) {
      const img = doc.createElement("img");
      img.className = "pxd-video-poster__img";
      img.setAttribute("alt", "");
      img.setAttribute("loading", "lazy");
      img.setAttribute("decoding", "async");
      img.setAttribute("referrerpolicy", "no-referrer");
      img.setAttribute("draggable", "false");
      img.src = poster;
      node.prepend(img);
    }
    const pill = doc.createElement("span");
    pill.className = "pxd-video-poster__pill";
    pill.textContent = PROVIDER_LABEL[video.provider] || "Video";
    node.append(pill);
    const n = Number(model.timestamps) || 0;
    if (n > 0) {
      const chip = doc.createElement("span");
      chip.className = "pxd-video-poster__count";
      chip.textContent = `${n} timestamp${n === 1 ? "" : "s"}`;
      node.append(chip);
    }
  }
  const open = doc.createElement("button");
  open.type = "button";
  open.className = video ? "pxd-embed-open pxd-video-play pxd-chrome" : "pxd-embed-open pxd-chrome";
  open.textContent = video ? "\u25B6" : "Open";
  if (video) {
    open.setAttribute("aria-label", video.provider === "html5-audio" ? "Play audio" : "Play video");
    open.setAttribute("data-tip", "video.play");
  }
  const stop = (event) => event.stopPropagation();
  const onClick = (event) => {
    stop(event);
    if (typeof event.preventDefault === "function") event.preventDefault();
    if (uid) onOpen?.(uid);
  };
  for (const type of ["pointerdown", "mousedown", "dblclick"]) open.addEventListener(type, stop);
  open.addEventListener("click", onClick);
  node._pxdPosterOff = () => {
    for (const type of ["pointerdown", "mousedown", "dblclick"]) open.removeEventListener(type, stop);
    open.removeEventListener("click", onClick);
    node._pxdPosterOff = null;
  };
  node.append(open);
  parent?.append?.(node);
  return node;
}

// HEP-14: the head of a web page card: picture (once stored), domain, highlight count, Read and Fetch. The link
// itself is still drawn by Roam under it. Buttons route through one handler set on the head.
export function paintWebHead(doc, parent, model, onAction) {
  const head = doc.createElement("div");
  head.className = "pxd-web-card";
  const uid = String(model?.uid || "");
  if (model?.imageUrl) {
    const img = doc.createElement("img");
    img.className = "pxd-web-card__thumb";
    img.setAttribute("alt", "");
    img.setAttribute("loading", "lazy");
    img.setAttribute("referrerpolicy", "no-referrer");
    img.setAttribute("src", String(model.imageUrl));
    head.append(img);
  }
  const meta = doc.createElement("div");
  meta.className = "pxd-web-card__meta";
  head.append(meta);
  const domain = doc.createElement("span");
  domain.className = "pxd-web-card__domain";
  domain.textContent = String(model?.domain || "link");
  meta.append(domain);
  const count = Number(model?.highlights) || 0;
  if (count > 0) {
    const badge = doc.createElement("span");
    badge.className = "pxd-web-card__count";
    badge.setAttribute("data-tip", "web.count");
    badge.textContent = String(count);
    meta.append(badge);
  }
  const action = (name, label, tip) => {
    const b = doc.createElement("button");
    b.type = "button";
    b.className = `pxd-web-card__btn pxd-web-card__${name} pxd-chrome`;
    b.setAttribute("data-web-action", name);
    b.setAttribute("data-tip", tip);
    b.setAttribute("aria-label", label);
    b.textContent = label;
    meta.append(b);
  };
  action("read", "Read", "web.read");
  if (!model?.fetched) action("fetch", "Fetch readable text", "web.fetch");
  const stop = (event) => {
    const b = event.target?.closest?.("[data-web-action]");
    if (!b) return;
    event.stopPropagation();
    if (event.type !== "click") return;
    if (typeof event.preventDefault === "function") event.preventDefault();
    if (uid) onAction?.(uid, b.getAttribute("data-web-action"));
  };
  for (const type of ["pointerdown", "mousedown", "dblclick", "click"]) head.addEventListener(type, stop);
  head._pxdWebOff = () => {
    for (const type of ["pointerdown", "mousedown", "dblclick", "click"]) head.removeEventListener(type, stop);
    head._pxdWebOff = null;
  };
  parent?.append?.(head);
  return head;
}

// A note card whose block is only a web page link: { url, domain, title, imageUrl, highlights, fetched }.
export function webCardModel(item) {
  if (item?.type !== "card" || item.kind !== "note" || !mayBeWebLink(item.string)) return null;
  const source = parseWebCardSource(item.string);
  if (!source) return null;
  const kids = readWebCardChildren(item.content || []);
  return { ...source, uid: item.uid, imageUrl: kids.imageUrl, highlights: kids.highlights.length, fetched: Boolean(kids.readableUid) };
}

export function dropEmbedPoster(node) {
  try { node?._pxdPosterOff?.(); } catch { /* already off */ }
  const nested = node?.querySelectorAll?.(".pxd-embed-poster") || [];
  for (const child of nested) {
    try { child._pxdPosterOff?.(); } catch { /* already off */ }
  }
}

// loading | none | error | ready. A ready face with no src is none: there is nothing to decode.
function coverFace(image) {
  if (!image || typeof image !== "object") return "none";
  const state = image.state;
  if (state === "loading" || state === "error" || state === "none") return state;
  if (state === "ready") return typeof image.src === "string" && image.src ? "ready" : "none";
  return typeof image.src === "string" && image.src ? "ready" : "none";
}

function coverSigOf(image) {
  const state = coverFace(image);
  const src = typeof image?.src === "string" ? image.src : "";
  const last = image?.lastPage ?? "";
  const ticks = Array.isArray(image?.ticks)
    ? image.ticks.map((tick) => `${tick?.y01 ?? ""}:${tick?.color || ""}:${tick?.page ?? ""}`).join(",")
    : "";
  return [state, src, last, ticks].join("|");
}

function tickY01(tick) {
  const y = Number(tick?.y01);
  if (!Number.isFinite(y)) return 0;
  if (y < 0) return 0;
  if (y > 1) return 1;
  return y;
}

function tickPage(tick) {
  const n = Number(tick?.page);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

// The page title sits after the first " · " in the stored footer ("p. 3 · Title").
function highlightChipTitle(footer) {
  const text = typeof footer === "string" ? footer.trim() : "";
  const mark = text.indexOf(" · ");
  let title = mark >= 0 ? text.slice(mark + 3).trim() : "";
  if (!title && text && !/^p\. \d+/.test(text)) title = text;
  return title.length > 24 ? title.slice(0, 24) : title;
}

function highlightChipPage(hl) {
  const page = hl?.page;
  if (typeof page === "number" && Number.isFinite(page)) return `p. ${page}`;
  if (typeof page === "string" && page.trim()) return `p. ${page.trim()}`;
  const footer = typeof hl?.footer === "string" ? hl.footer.trim() : "";
  const match = /^p\. \d+/.exec(footer);
  return match ? match[0] : "";
}

// Same outline as the pane glyph. 28 px on the empty cover, 16 px in the source chip.
function paintPdfGlyph(doc, parent, px) {
  const ns = "http://www.w3.org/2000/svg";
  const size = String(px);
  if (typeof doc?.createElementNS === "function") {
    const svg = doc.createElementNS(ns, "svg");
    svg.setAttribute("class", "pxd-pdf-glyph");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", size);
    svg.setAttribute("height", size);
    svg.setAttribute("aria-hidden", "true");
    const path = doc.createElementNS(ns, "path");
    path.setAttribute("d", "M3.5 1.5h6L13 5v9.5H3.5v-13zM9.5 1.8V5H13");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.2");
    svg.append(path);
    parent?.append?.(svg);
    return svg;
  }
  const span = doc.createElement("span");
  span.className = "pxd-pdf-glyph";
  span.setAttribute("aria-hidden", "true");
  parent?.append?.(span);
  return span;
}

export function createItemRenderer({
  doc = globalThis.document,
  host,
  session,
  itemsLayer,
  sectionsLayer,
  timers,
  onGrow,
  onRenameCommit,
  onEditChange,
  onEditResize,
  onOpenBoard,
  onRenameBoard,
  onRenamePage,
  shortcutInfo = null,
  onRemoveShortcut = null,
  onBadgeClick,
  onPageLayout,
  // R11: a page card's page watch fired (title, the page pulled after, before when Roam gave it).
  onPageWatch = null,
  onTaskChip,
  propChipsOf = null,
  onToast,
  bt = null,
  pdfChips = null,
  onPdfPulse = null,
  onPdfOpen = null,
  onEmbedOpen = null,
  // HEP-12: (videoUid, { seconds }) opens the video side pane. Without it a video stays Roam's in-card embed.
  onVideoOpen = null,
  onReadPane = null,
  onHighlightOpen = null,
  onHighlightNote = null,
  coverImage = null,
  pdfMetaTitle = null,
  pdfIdentTitle = null,
  onPdfOpenRequest = null,
  onPdfParse = null,
  pdfCardPage = null,
  onHighlightHover = null,
  onHighlightMenu = null,
  readingUid = null,
  onPinOpen = null,
  settings: speedSettings = null,
  onOverviewQueue = null,
  onShells = null,
  interopOn = null,
  adoptShell = null,
  tableThumb = null,
  onTableShown = null,
  onBulletPointerDown = null,
  bulletClickSuppressed = null,
  onRefRowClick = null,
  // HEP-13: (state, item) for an EPUB card's Read pill or an EPUB highlight card's Open in book pill.
  onEpubOpen = null,
  onWebCard = null,
  // Poster P2: { supports(spec), mount(parent, info) }. A card on a PDF source pin draws that page rectangle.
  clippings = null,
  // DC: (uid) => cards sent through a drop chute since the board opened.
  chuteCount = null,
} = {}) {
  // Production reads the hidden setting. A test passes `settings` and does not open the panel.
  const speedOf = () => {
    if (speedSettings == null) return notedSpeedFlags();
    if (Object.prototype.hasOwnProperty.call(speedSettings, SETTING_IDS.speedFlags)) {
      return parseSpeedFlags(speedSettings[SETTING_IDS.speedFlags]);
    }
    return parseSpeedFlags(speedSettings);
  };
  // WS1 flags (boardPreviewCanvas, fastPageRows) default on. Until settings.js lists a name, parseSpeedFlags drops it,
  // so the raw settings value is read for an explicit false.
  const flagOff = (name) => {
    let flags = null;
    try { flags = speedOf(); } catch { flags = null; }
    if (flags && Object.prototype.hasOwnProperty.call(flags, name)) return flags[name] === false;
    let raw = speedSettings;
    if (raw && typeof raw === "object" && Object.prototype.hasOwnProperty.call(raw, SETTING_IDS.speedFlags)) raw = raw[SETTING_IDS.speedFlags];
    if (typeof raw === "string") { try { raw = JSON.parse(raw); } catch { raw = null; } }
    const v = raw && typeof raw === "object" ? raw[name] : undefined;
    return v === false || v === "false";
  };
  taskBlockOn = (item) => Boolean(bt?.available?.()) && isTaskCard(item);
  let pdfOpenUid = null;
  let pdfClampKey = "";
  let pdfLiveUid = null;
  // P32-5: the one PDF card that shows Roam's reader inside the card. Only the menu sets it.
  let inlineUid = null;
  let pdfLiveOff = null;
  let paneForce = null;
  let panePage = null;
  let paneHl = null;
  let openingEmbed = false;
  let selectedPrimary = null;
  let openEmbed = () => {};
  let closeEmbed = () => {};
  let ownsOpen = () => false;
  let ownHeavyUid = () => null;
  // Chip rows cost a page read per highlight. One turn on one board shares them; the next turn reads again.
  let chipMemo = null;
  const chipsFor = (item) => {
    if (item?.kind !== "pdf" || typeof pdfChips !== "function") return [];
    if (!chipMemo || chipMemo.board !== lastBoard) {
      const memo = { board: lastBoard, rows: new Map() };
      chipMemo = memo;
      queueMicrotask(() => { if (chipMemo === memo) chipMemo = null; });
    }
    const hit = chipMemo.rows.get(item.uid);
    if (hit) return hit;
    let rows = [];
    try {
      const got = pdfChips(item);
      rows = Array.isArray(got) ? got : [];
    } catch {
      rows = [];
    }
    chipMemo.rows.set(item.uid, rows);
    return rows;
  };
  const chipHandlers = (item) => ({
    later: (fn, ms) => (typeof timers?.later === "function" ? timers.later(fn, ms) : setTimeout(fn, ms)),
    onPulse: (uids) => { try { onPdfPulse?.(uids); } catch { /* host */ } },
    onOpen: (page) => { try { onPdfOpen?.(item.uid, page); } catch { /* host */ } },
  });
  const interopAllowed = () => {
    if (typeof interopOn !== "function") return true;
    try { return interopOn() !== false; } catch { return true; }
  };
  // R9 B4: a block-ref card of a roam-plexus library shape. The board pull fills item.shapeRef when it embedded the
  // target; otherwise one memoised read per target per session (pageTitleOf, then one pullMany on a library title).
  const shapeMemo = new Map();
  const knownShape = (item) => {
    if (item?.kind !== "block" || item.type !== "card") return null;
    if (item.shapeRef !== undefined) return item.shapeRef || null;
    const ref = item.target?.uid;
    return ref ? shapeMemo.get(ref) || null : null;
  };
  const shapeRefOf = (item, { read = false } = {}) => {
    if (item?.kind !== "block" || item.type !== "card" || !interopAllowed()) return null;
    if (item.shapeRef !== undefined) return item.shapeRef || null;
    const ref = item.target?.uid;
    if (!ref) return null;
    if (shapeMemo.has(ref) || !read) return shapeMemo.get(ref) || null;
    let model = null;
    try {
      // A shape block is a plain name: a macro, an attribute or a code block is never one, so it costs no read.
      const own = typeof host?.blockString === "function" ? String(host.blockString(ref) ?? "").trim() : "";
      const plain = !(own.startsWith("{{") || own.startsWith("```") || own.includes("::"));
      const title = plain ? host?.pageTitleOf?.(ref) || "" : "";
      if (typeof title === "string" && title.startsWith(PLEXUS_LIBRARIES_PREFIX) && typeof host?.pullMany === "function") {
        const node = host.pullMany(SHAPE_REF_PULL, [ref])?.[0];
        if (node) model = shapeRefModel({ string: node[":block/string"], pageTitle: title, children: node[":block/children"] });
      }
    } catch { model = null; }
    if (shapeMemo.size >= SHAPE_MEMO_MAX) shapeMemo.delete(shapeMemo.keys().next().value);
    shapeMemo.set(ref, model || null);
    return model || null;
  };
  const shapeSrcMemo = new Map();
  const shapeSrcOf = (shape) => {
    let pending = shapeSrcMemo.get(shape.key);
    if (!pending) {
      pending = shapeSvgSrc(shape.payload, defaultInflate(doc.defaultView || globalThis)).catch(() => null);
      if (shapeSrcMemo.size >= SHAPE_MEMO_MAX) shapeSrcMemo.delete(shapeSrcMemo.keys().next().value);
      shapeSrcMemo.set(shape.key, pending);
    }
    return pending;
  };
  // One pull of a reading page's children per sync. The next sync sees an author rename.
  let sourcePass = 0;
  let pageKids = new Map();
  const sourceKids = (raw) => {
    if (Array.isArray(raw)) return raw;
    if (raw && typeof raw === "object") return raw[":block/children"] || raw.children || [];
    return [];
  };
  const pageChildrenOf = (pageUid) => {
    if (!pageUid) return [];
    if (pageKids.has(pageUid)) return pageKids.get(pageUid);
    let raw = null;
    try { raw = host?.pullTree?.(pageUid, 1, 80); } catch { raw = null; }
    if (raw && typeof raw.then === "function") {
      const pass = sourcePass;
      pageKids.set(pageUid, []);
      raw.then((value) => {
        if (pass !== sourcePass) return;
        pageKids.set(pageUid, sourceKids(value));
      }).catch(() => {});
      return [];
    }
    const kids = sourceKids(raw);
    pageKids.set(pageUid, kids);
    return kids;
  };
  // R4: a body that ends in a source chip carries SOURCE_BODY (source-chip.css). A :has() there put every image in
  // the style invalidation set of each :has() anchor above the board. Every path that empties a body drops it.
  const SOURCE_BODY = "pxd-item__body--source";
  const dropFreezeWait = (rec) => {
    const w = rec?.freezeWait;
    if (!w) return;
    rec.freezeWait = null;
    try { w(); } catch { /* already off */ }
  };
  const clearBody = (rec) => {
    dropFreezeWait(rec);
    for (const head of rec.body?.querySelectorAll?.(".pxd-web-card") || []) { try { head._pxdWebOff?.(); } catch { /* already off */ } }
    if (rowPortHost && rec.body?.contains?.(rowPortHost)) hideRowPort();
    rec.body?.replaceChildren?.();
    rec.body?.classList?.remove?.(SOURCE_BODY);
    rec.body?.classList?.remove?.("pxd-item__body--has-refs");
  };
  const appendSourceChip = (body, node) => {
    body.append(node);
    body.classList?.add?.(SOURCE_BODY);
  };
  const paintPinChip = (body, children) => {
    if (!body || body.querySelector?.(".pxd-chip--source")) return;
    const pin = sourcePinOf(children);
    if (!pin) return;
    const node = buildPinChip(doc, { pinUid: pin.uid }, (uid, event) => {
      try { onPinOpen?.(uid, event); } catch { /* host */ }
    });
    if (node) appendSourceChip(body, node);
  };
  const sourceChipOf = (item) => {
    if (item?.kind !== "block") return null;
    const ref = item.target?.uid;
    if (!ref) return null;
    let refString = "";
    try { refString = host?.blockString?.(ref) || ""; } catch { refString = ""; }
    if (refString) {
      if (classifyString(refString).kind === "board") return null;
      if (isQueryString(refString)) return null;
    }
    let title = "";
    try { title = host?.pageTitleOf?.(ref) || ""; } catch { title = ""; }
    const text = typeof title === "string" ? title.trim() : "";
    if (!text.startsWith("Articles/") && !text.startsWith("Media Captures/")) return null;
    let pageUid = "";
    try { pageUid = host?.pageUid?.(text) || ""; } catch { pageUid = ""; }
    return sourceChipFor({ pageTitle: text, pageUid, pageChildren: pageChildrenOf(pageUid) });
  };
  const readingUidOf = () => {
    if (typeof readingUid !== "function") return "";
    try {
      const id = readingUid();
      return typeof id === "string" ? id : "";
    } catch {
      return "";
    }
  };
  const contentKeyFor = (item, live = false) => {
    // S1-b: a mind map keeps its mount; the tree repaints in place on every sync (only what moved changes).
    if (item?.mind) return `mind\u0001${item.collapsed ? 1 : 0}`;
    let key = cardContentKey(
      item,
      live,
      item?.kind === "pdf" ? (onReadPane ? false : pdfOpenUid === item.uid) : ownsOpen(item),
      item?.kind === "pdf" ? chipsFor(item).map((chip) => `${chip.page}:${chip.count}`).join(",") : "",
      item?.kind === "pdf" ? coverSigOf(coverImageOf(item)) : "",
    );
    if (item?.kind === "block") {
      const sig = sourceChipKey(sourceChipOf(item));
      if (sig) key += `\u0001${sig}`;
      // A clipping's rectangle lives in the pin block outside the board.
      const pinned = clippings ? host?.blockString?.(item.target?.uid) : "";
      if (typeof pinned === "string" && pinned.includes("plexus-pin")) key += `\u0001clip:${pinned}`;
    }
    if ((item?.kind === "drawing-ref" || item?.kind === "region-ref") && !interopAllowed()) key += "\u0001interop-off";
    if (item?.kind === "block") {
      const shape = knownShape(item);
      if (shape) key += interopAllowed() ? `\u0001shape:${shape.key}` : "\u0001interop-off";
    }
    const pin = sourcePinOf(item?.content);
    if (pin) key += `\u0001pin:${pin.uid}`;
    if (item?.hitsKey) key += `\u0001hits:${item.hitsKey}`;
    if (item?.outlineRev) key += `\u0001rev:${item.outlineRev}`;
    const focused = cardFocus.get(item?.uid);
    if (focused) key += `\u0001focus:${focused}`;
    if (Array.isArray(item?.focus) && item.focus.length) key += `\u0001cFocus:${item.focus.join(",")}`;
    return key;
  };
  const shells = new Map(); // uid → rec
  const gliding = new Set(); // E1: shells easing to a pushed position
  const heightEasing = new Set(); // E3: shells easing to a fitted height
  const mounted = new Map(); // uid → lastWanted (LRU order = insertion order)
  // ED-2: per-item board renders, on the same object as window.__plexusDiagram.stats.
  const noteRender = (uid) => {
    const bag = host?.stats;
    if (!bag || typeof bag !== "object") return;
    if (!bag.items || typeof bag.items !== "object") bag.items = {};
    bag.items[uid] = (Number(bag.items[uid]) || 0) + 1;
  };
  let lod = "detail";
  const cardFocus = new Map();
  // Session-only. A zoom chip unfolds a folded card without writing kids or collapsed.
  const revealCards = new Set();
  const REVEAL_H = 160;
  const revealing = (item) => Boolean(item?.uid && revealCards.has(item.uid));
  const needsRevealRoom = (item) => Boolean(
    item && (item.collapsed || item.open === false || (isKidsCard(item) && !item.kids)),
  );
  const revealHeight = (item, shownH) => {
    const base = Number(shownH) > 0 ? Number(shownH) : 0;
    if (!needsRevealRoom(item)) return base;
    const stored = Number(item?.h) > 0 ? Number(item.h) : 0;
    return Math.max(base, stored, REVEAL_H);
  };
  let hotRow = null;
  // Session-only focus and reveal of one card, dropped when the card folds or unfolds. The contentKey carries the
  // focus, so the next sync remounts the card's own outline.
  const dropFocus = (uid) => {
    if (!uid || speedOf().foldResets === false) return false;
    const had = cardFocus.delete(uid);
    const shown = revealCards.delete(uid);
    if (hotRow?.card === uid) hotRow = null;
    return had || shown;
  };
  let peekBlocked = false;
  let focusSet = null;
  let badgeMap = new Map();
  let showBadges = false;
  const picksOn = () => (lastBoard?.chips?.length || 0) > 0;
  const badgesOn = () => showBadges || picksOn();
  let trailBadgeMap = new Map();
  let taskChips = "full";
  let zoomCache = 1;
  // U2. Pointerdown on a page row, while the rest outline is still there. enterEdit reads it.
  let pagePointer = null;
  const PAGE_CARET_MS = 1000;
  const PAGE_CLICK_PX = 5;
  let paused = false;
  let editing = null;
  let contentSched = null;
  let frameSample = null;
  const frameStamps = [];
  let stampCount = 0;
  let wanted = new Set();
  let lastBoard = null;
  let lastRects = null;
  let focusGuard = null;
  let floorTeardown = null;
  let floor = null; // { start, cancel } while a focus recovery is pending
  let floorRetry = null; // cancel handle for the re-arm scheduled when the recovery cap refused a floor
  let recoveries = [];
  let lastOutsideDown = -Infinity;
  let disposed = false;
  let trackPopover = false;
  let unregisterMenus = () => {};
  let leaveRegionHub = () => {};

  // `.rm-block__input` is also the read-only block view. The caret lives on the textarea.
  // Idle renderers return before any query. The search stays inside this board's root.
  const menuRoot = itemsLayer?.closest?.(".pxd-root") || sectionsLayer?.closest?.(".pxd-root") || null;
  const menuAnchor = () => {
    if (disposed) return null;
    if (!editing && !trackPopover) return null;
    if (!editing) {
      const pop = menuRoot?.querySelector?.(".bp3-popover-open") || null;
      if (!pop) { trackPopover = false; return null; }
      return pop;
    }
    const fromEditor = editing.editor?.querySelector?.("textarea") || editing.editor?.querySelector?.(".rm-block__input");
    if (fromEditor) return fromEditor;
    if (!menuRoot?.querySelector) return null;
    return menuRoot.querySelector(".pxd-item--editing textarea")
      || menuRoot.querySelector(".bp3-popover-open")
      || null;
  };
  unregisterMenus = registerEditorMenus(doc, {
    root: menuRoot || itemsLayer || { isConnected: true },
    anchor: menuAnchor,
  });

  const later = (fn, ms, label) => (timers?.later ? timers.later(fn, ms, label) : (() => { const t = setTimeout(fn, ms); return () => clearTimeout(t); })());
  const idle = (fn, soon = false) => {
    if (timers?.idle) return timers.idle(fn);
    // A busy Roam can starve idle callbacks for hundreds of ms. Visible page rows ask for a plain task instead:
    // one 8 ms slice, then it yields again.
    if (soon) { const t = setTimeout(() => fn({ timeRemaining: () => CHUNK_MS, didTimeout: true }), 0); return () => clearTimeout(t); }
    const ric = globalThis.requestIdleCallback;
    if (typeof ric === "function") { const id = ric(fn); return () => globalThis.cancelIdleCallback?.(id); }
    const t = setTimeout(() => fn({ timeRemaining: () => CHUNK_MS, didTimeout: true }), 0);
    return () => clearTimeout(t);
  };

  const el = (tag, cls, parent) => {
    const node = doc.createElement(tag);
    node.className = cls;
    parent?.append(node);
    return node;
  };

  // v3.50: one connect dot for the whole board. It moves to the child row under the pointer and leaves on
  // pointerleave, edit, overview and dispose, so resting cards carry no extra node per row. The board root's own
  // pointermove and pointerleave listeners drive it (rowPortOver / hideRowPort): no listener of its own.
  let rowPort = null;
  let rowPortHost = null;
  let rowPortSeen = null;
  const dropRowPort = () => {
    if (!rowPort) return;
    if (!rowPortHost && !rowPort.parentNode) return;
    rowPort.remove();
    delete rowPort.dataset.uid;
    delete rowPort.dataset.row;
    rowPort.removeAttribute("data-pxd-row-port");
    rowPortHost = null;
  };
  const hideRowPort = () => {
    rowPortSeen = null;
    dropRowPort();
  };
  const rowPortLine = (card, row) => {
    if (card.classList.contains("pxd-item--page")) return row.classList.contains("pxd-row") ? row : null;
    return childWithClass(row, "pxd-outline__line");
  };
  const rowPortCardUid = () => {
    const parent = rowPort?.parentNode || rowPort?.parentElement || null;
    return rowPortHost && parent === rowPortHost ? rowPort.dataset?.uid || "" : "";
  };
  const rowPortOver = (event) => {
    if (disposed || lod !== "detail" || editing || (event?.buttons || 0) !== 0) return;
    const curParent = rowPort?.parentNode || rowPort?.parentElement || null;
    if (rowPortHost && (rowPortHost.isConnected === false || curParent !== rowPortHost)) { rowPortSeen = null; dropRowPort(); }
    const target = event?.target || null;
    // Moves inside the same element do no work, unless forced after a hit-shield drop or DOM refresh.
    if (!event?.force && target === rowPortSeen) return;
    rowPortSeen = target;
    if (rowPort && target && (target === rowPort || rowPort.contains?.(target))) return;
    const row = target?.closest?.("[data-pxd-row]");
    if (!row || row.closest?.(".pxd-item__editor") || row.closest?.(".pxd-item--editing")) { dropRowPort(); return; }
    const card = row.closest?.(".pxd-item");
    const cardUid = card?.dataset?.uid || card?.getAttribute?.("data-uid") || "";
    const rowUid = row.getAttribute?.("data-pxd-row") || "";
    if (!card || !cardUid || !rowUid || rowUid === cardUid) { dropRowPort(); return; }
    // A zoomed-in card's own ports already connect from its focused block; its grandchildren still get the dot.
    if (card.classList.contains("pxd-item--focused")
      && (row.classList.contains("pxd-outline--zoomed") || row.parentElement?.classList?.contains?.("pxd-outline--zoomed"))) { dropRowPort(); return; }
    const hostLine = rowPortLine(card, row);
    if (!hostLine) { dropRowPort(); return; }
    if (rowPort?.parentNode === hostLine && rowPort.dataset?.row === rowUid) return;
    if (!rowPort) {
      rowPort = doc.createElement("button");
      rowPort.className = "pxd-row-port";
      rowPort.type = "button";
      rowPort.setAttribute("aria-label", "Connect from block");
      rowPort.title = "Drag to connect from this block";
      rowPort.addEventListener("click", (event) => event.stopPropagation());
      rowPort.addEventListener("dblclick", (event) => event.stopPropagation());
    }
    rowPort.dataset.uid = cardUid;
    rowPort.dataset.row = rowUid;
    rowPort.setAttribute("data-pxd-row-port", rowUid);
    hostLine.append(rowPort);
    rowPortHost = hostLine;
  };

  // Iframes and PDF highlights sit in the Roam root. A shield beside that root takes the hit so pan and drag still see the card.
  const EMBED_SEL = "iframe, video, .rm-pdf-highlight, .rm-pdf-container, .twitter-tweet, .rm-xparser-default-tweet";
  const embedLive = (node) => {
    for (const child of node.children || []) if (child.classList?.contains("pxd-rs__live")) return child;
    return node;
  };
  // A board item uses its own w/h. A page-row embed has no item and uses the reader box.
  const embedBoxFor = (uid) => {
    const item = uid ? lastBoard?.items.get(uid) : null;
    if (item && (Number(item.w) > 0 || Number(item.h) > 0)) return coverOuterBox({ w: item.w, h: item.h });
    return coverOuterBox({});
  };
  const fitEmbedOuter = (node, box) => {
    if (!node?.style || !box) return;
    node.style.width = `${box.w}px`;
    node.style.height = `${box.h}px`;
    node.style.boxSizing = "border-box";
    node.style.overflow = "hidden";
  };
  const holdHeight = (node, px) => {
    if (!node?.style || !(px > 0) || node.style.minHeight) return;
    node.style.minHeight = `${Math.round(px)}px`;
  };
  // Shell height only. Edit mode owns minHeight on the card element.
  const reserveCardHeight = (rec, item) => {
    const h = Number(item?.h);
    if (!rec?.el?.style || !(h > 0) || rec.el.style.height) return;
    rec.el.style.height = `${Math.round(h)}px`;
  };
  const armEmbedShield = (node, live) => {
    if (node?.classList?.contains("pxd-embed-live") && !node.style?.height) {
      fitEmbedOuter(node, embedBoxFor(node.getAttribute?.("data-pxd-embed")));
    }
    const syncShield = () => {
      const hit = live.querySelector?.(EMBED_SEL);
      let shield = null;
      for (const child of node.children || []) if (child.classList?.contains("pxd-embed-shield")) shield = child;
      if (hit && !shield) {
        const cover = el("div", "pxd-embed-shield", node);
        cover.setAttribute("aria-hidden", "true");
      } else if (!hit && shield) shield.remove();
    };
    syncShield();
    const MO = doc.defaultView?.MutationObserver || globalThis.MutationObserver;
    if (typeof MO !== "function") return;
    const mo = new MO(guardCallback("embed-shield", () => syncShield()));
    try { mo.observe(live, { childList: true, subtree: true }); } catch { return; }
    node.__pxdEmbedMo = mo;
  };

  const embedOptsFor = (uid) => ({
    uid,
    read: (id) => {
      const item = lastBoard?.items.get(id);
      if (typeof item?.string === "string" && item.string.trim()) return item.string;
      try {
        const text = host?.blockString?.(id);
        return typeof text === "string" ? text : "";
      } catch { return ""; }
    },
    cover: (source) => {
      try { return host?.pdfCover?.(source) ?? null; } catch { return null; }
    },
  });
  const heavyMounts = (item) => {
    if (!item || item.kind === "highlight") return [];
    if (item.kind === "pdf") return [{ uid: item.uid, kind: "pdf", title: "" }];
    const out = [];
    const pushString = (string, id) => {
      if (typeof string !== "string" || !string.trim()) return;
      const split = embedSplit(string, embedOptsFor(id || item.uid));
      for (const poster of split.posters) out.push({ ...poster, uid: poster.uid || id || item.uid });
    };
    if (item.kind === "block" && item.target?.uid) {
      let text = "";
      try { text = host?.blockString?.(item.target.uid) || ""; } catch { text = ""; }
      pushString(text, item.target.uid);
    } else pushString(item.string || "", item.uid);
    let nodes = CONTENT_NODES;
    const walk = (list, depth) => {
      if (!Array.isArray(list) || depth > CONTENT_DEPTH) return;
      for (const child of list) {
        if (nodes-- <= 0) return;
        pushString(childString(child), childUid(child) || item.uid);
        walk(childKids(child), depth + 1);
      }
    };
    if (item.kind !== "page") walk(item.content, 1);
    return out;
  };
  const posterTitleOf = (item) => {
    if (!item || item.kind === "pdf" || item.kind === "highlight") return "";
    return heavyMounts(item)[0]?.title || "";
  };
  ownHeavyUid = (item) => {
    if (!item || item.collapsed || item.type === "section") return null;
    if (item.kind === "highlight" || item.kind === "image" || item.kind === "board" || item.kind === "region-ref" || item.kind === "drawing-ref") return null;
    if (shapeRefOf(item)) return null;
    if (item.kind === "pdf") return item.uid;
    return heavyMounts(item)[0]?.uid || null;
  };
  const paintLiveEmbed = (node, string, liveUid) => {
    node.classList.add("pxd-embed-live");
    if (liveUid) node.setAttribute("data-pxd-embed", liveUid);
    const box = embedBoxFor(liveUid);
    fitEmbedOuter(node, box);
    const live = el("div", "pxd-rs__live", node);
    fitEmbedOuter(live, box);
    let mountedLive = false;
    if (liveUid && host?.renderBlock) {
      try { host.renderBlock(live, liveUid); mountedLive = true; } catch { mountedLive = false; }
    }
    if (!mountedLive) {
      try { live.replaceChildren?.(); } catch { /* stub */ }
      try {
        if (host?.renderString) host.renderString(live, string);
        else live.textContent = plainText(string);
      } catch { live.textContent = plainText(string); }
    }
    armEmbedShield(node, live);
  };

  let queryCards = null;
  let queryBusy = () => false;
  const setQueryBusy = (fn) => { queryBusy = typeof fn === "function" ? fn : () => false; };
  const queryCardsOf = () => {
    if (queryCards) return queryCards;
    let storage = null;
    try { storage = (doc?.defaultView || globalThis).localStorage || null; } catch { storage = null; }
    const step = () => speedOf().stepSettle !== false;
    queryCards = createQueryCards({
      doc, host, storage, graph: () => host?.graph || "",
      keep: step,
      busy: () => step() && queryBusy(),
      idle: (fn) => {
        if (typeof timers?.bgIdle === "function") timers.bgIdle(() => fn(), "query", { direct: true });
        else if (typeof timers?.idle === "function") timers.idle(() => fn());
        else setTimeout(fn, 0);
      },
    });
    return queryCards;
  };
  const noteQueryGraph = () => { try { queryCards?.noteGraph?.(); } catch { /* query */ } };
  const invalidateQueries = (uid) => { try { queryCards?.invalidate?.(uid); } catch { /* query */ } };
  // A query Plexus can translate paints its own list after first paint. The rest stay a live Roam render.
  const mountQuery = (parent, uid, string) => {
    const own = typeof string === "string" ? queryCardsOf().mount(parent, uid, string) : null;
    if (own) return own;
    const live = el("div", "pxd-rs pxd-item__query", parent);
    const mount = el("div", "pxd-rs__live", live);
    try { host.renderBlock(mount, uid); }
    catch { mount.textContent = "Query"; }
    if (typeof string === "string") queryCardsOf().watchFallback(live, mount, uid);
    return live;
  };

  // TSK-3. Status colours and glyphs come from Task Status Tags when it is loaded, a fixed table otherwise.
  let statusPal = null;
  const statusWin = () => doc?.defaultView || globalThis;
  const palette = () => statusPal || (statusPal = statusPalette(statusApi(statusWin())));
  const statusTheme = () => (boardRoot()?.classList?.contains("pxd-root--dark") ? "dark" : "light");
  const applyStatusVars = (node, status) => {
    if (!node?.style) return;
    if (!status) {
      node.style.removeProperty?.("--pxd-status-base");
      node.style.removeProperty?.("--pxd-status-text");
      return;
    }
    const vars = paletteVars(statusLook(status, palette()), statusTheme()) || {};
    for (const [key, value] of Object.entries(vars)) node.style.setProperty?.(key, value);
  };
  const taskUidOf = (item) => (item?.target?.kind === "block" && item.target.uid ? item.target.uid : item?.uid);
  // TSK-4. Writes go through Task Status Tags only; the card re-renders from the pull-watch echo.
  const setTaskStatus = async (uid, name) => {
    const api = statusApi(statusWin());
    if (!api || !uid) return;
    let result = null;
    try { result = await api.setStatus(uid, name); } catch { result = { status: "unknown", reason: "set-status-failed" }; }
    if (result && result.status !== "updated" && result.status !== "unchanged") {
      try { onToast?.(`Status not changed: ${result.reason || result.status}`); } catch { /* toast */ }
    }
  };
  const mountStatusControl = (line, item, meta) => {
    if (!statusApi(statusWin()) || meta?.done) return;
    const ctl = el("span", "pxd-task-check__status", line);
    ctl.setAttribute("role", "button");
    ctl.setAttribute("tabindex", "0");
    const name = meta?.status || "";
    ctl.setAttribute("aria-label", name ? `Status ${name}. Change status` : "Set a status");
    ctl.title = name ? `Status: ${name}. Click to change, Shift-click to remove.` : "Set a status";
    if (name) ctl.setAttribute("data-status-name", name);
    const uid = taskUidOf(item);
    const open = (event) => {
      stopEvent(event);
      if (event.type !== "click" && !(event.type === "keydown" && (event.key === "Enter" || event.key === " "))) return;
      if (event.shiftKey && name) { void setTaskStatus(uid, null); return; }
      openStatusChooser({
        doc,
        anchor: ctl,
        palette: palette(),
        current: name,
        avoid: boardRoot(),
        onPick: (picked) => { void setTaskStatus(uid, picked); },
        onRemove: () => { void setTaskStatus(uid, null); },
      });
    };
    for (const type of ["pointerdown", "mousedown", "dblclick", "click", "keydown"]) ctl.addEventListener(type, open);
  };

  // RE-5: the checkbox is a span; the title text is the string without its TODO/DONE marker.
  const mountTaskLine = (parent, item) => {
    const meta = taskMeta(item.string, item.content);
    const line = el("div", "pxd-item__taskline", parent);
    mountStatusControl(line, item, meta);
    const box = el("span", `pxd-task-check${meta?.done ? " pxd-task-check--done" : ""}${meta?.cancelled ? " pxd-task-check--cancelled" : ""}`, line);
    if (meta?.status) {
      box.setAttribute("data-status", statusLook(meta.status, palette()).glyph);
      applyStatusVars(box, meta.status);
    }
    box.setAttribute("role", "checkbox");
    box.setAttribute("aria-checked", meta?.done ? "true" : "false");
    box.setAttribute("aria-label", meta?.done ? "Done" : "To do");
    const text = renderRoot(line, String(item.string).replace(TASK_MARK, ""), "pxd-rs pxd-item__string pxd-item__tasktext", item.uid);
    return text;
  };

  const setHidden = (node, hidden) => {
    node.hidden = hidden;
    if (hidden) node.setAttribute("hidden", "");
    else node.removeAttribute("hidden");
  };

  const REF_ROW_INTERACTIVE = "a, button, input, label, select, textarea, img, .check-container, .pxd-task-check, .rm-checkbox, .rm-page-ref, .rm-block-ref, .rm-alias, [data-link-uid]";
  const isRefRowInteractive = (target) => Boolean(target?.closest?.(REF_ROW_INTERACTIVE));
  const hasTextSelectionIn = (node) => {
    try {
      const sel = doc?.defaultView?.getSelection?.();
      if (!sel || sel.isCollapsed || !String(sel).length) return false;
      const anchor = sel.anchorNode;
      if (!anchor) return true;
      return Boolean(node?.contains?.(anchor) || anchor === node);
    } catch { return false; }
  };

  // L6-D2: Chrome never starts a text selection inside a draggable element; the press becomes a drag. So a row is a drag
  // source only for a press off its letters (bullet, gutter, blank space after the text). A press on the letters
  // drag-selects text as in Roam.
  const REF_ROW_TEXT = ".rm-block__input, .rm-block-text, .pxd-rs__live";
  const pressOnRefText = (event, row) => {
    const target = event?.target;
    const textEl = target?.closest?.(REF_ROW_TEXT);
    if (!textEl || !row?.contains?.(textEl)) return false;
    const x = Number(event.clientX);
    const y = Number(event.clientY);
    const range = Number.isFinite(x) && Number.isFinite(y) && typeof doc?.caretRangeFromPoint === "function"
      ? (() => { try { return doc.caretRangeFromPoint(x, y); } catch { return null; } })()
      : null;
    const node = range?.startContainer;
    if (!range || !node || node.nodeType !== 3 || typeof doc.createRange !== "function") {
      // No caret API (or not over a text node): an element made only of text counts as letters.
      return target !== textEl || Boolean(String(textEl.textContent || "").trim());
    }
    if (!textEl.contains?.(node)) return false;
    const len = String(node.textContent || "").length;
    const at = Math.max(0, Math.min(Number(range.startOffset) || 0, len));
    const probe = doc.createRange();
    const SLACK = 3;
    for (const [a, b] of [[at - 1, at], [at, at + 1]]) {
      if (a < 0 || b > len) continue;
      try { probe.setStart(node, a); probe.setEnd(node, b); } catch { continue; }
      for (const r of probe.getClientRects?.() || []) {
        if (x >= r.left - SLACK && x <= r.right + SLACK && y >= r.top - SLACK && y <= r.bottom + SLACK) return true;
      }
    }
    return false;
  };

  const addRefRow = (list, rec, ref, on) => {
    const payload = linkedRefCard(ref?.uid);
    if (!payload) return;
    const row = el("div", "pxd-refs__row", list);
    row.draggable = true;
    row.setAttribute("draggable", "true");
    row.dataset.uid = ref.uid;
    row.setAttribute("data-uid", ref.uid);
    const liveWrap = el("div", "pxd-rs", row);
    const live = el("div", "pxd-rs__live", liveWrap);
    try {
      if (host?.renderBlock) host.renderBlock(live, ref.uid);
      else live.textContent = String(ref.string || "");
    } catch {
      live.textContent = String(ref.string || "");
    }
    armEmbedShield(liveWrap, live);
    if (rec.keepRefs?.length) {
      if (!rec.tailRoots) rec.tailRoots = [];
      rec.tailRoots.push(liveWrap);
    } else {
      rec.roots.push(liveWrap);
    }
    // L5-A: capture-phase stop keeps mousedown/pointerdown/click from reaching Roam's inner renderBlock React root
    // (which would create a sticky blue block selection) without calling preventDefault, so HTML5 drag-out and native
    // text drag-selection keep working. Plain clicks select the page card; links/refs/checkboxes still act natively.
    let press = null;
    const onRowDown = (event) => {
      if ((event.button ?? 0) !== 0) return;
      if (isRefRowInteractive(event.target)) return;
      if (event.type === "pointerdown" || !press) {
        press = { x: Number(event.clientX) || 0, y: Number(event.clientY) || 0, moved: false, dragged: false };
        const drag = !pressOnRefText(event, row);
        row.draggable = drag;
        row.setAttribute("draggable", drag ? "true" : "false");
      }
      event.stopPropagation();
    };
    const onRowMove = (event) => {
      if (!press || press.moved) return;
      const dx = (Number(event.clientX) || 0) - press.x;
      const dy = (Number(event.clientY) || 0) - press.y;
      if (Math.hypot(dx, dy) >= 4) press.moved = true;
    };
    const onRowClick = (event) => {
      if ((event.button ?? 0) !== 0) return;
      if (isRefRowInteractive(event.target)) { press = null; return; }
      const p = press;
      press = null;
      event.stopPropagation();
      if (p?.dragged || p?.moved) return;
      if (p && Math.hypot((Number(event.clientX) || 0) - p.x, (Number(event.clientY) || 0) - p.y) >= 4) return;
      if (hasTextSelectionIn(row)) return;
      onRefRowClick?.(rec.uid, event);
    };
    on(row, "pointerdown", onRowDown, true);
    on(row, "mousedown", onRowDown, true);
    on(row, "pointermove", onRowMove, true);
    on(row, "click", onRowClick, true);
    on(row, "dblclick", stopEvent, true);
    on(row, "dragstart", (event) => {
      // L6-D2: a drag that began on the letters (selected text, a link, an inline image) is not a drag-out of the row
      // and must not drop anything on the board.
      if (row.getAttribute("draggable") === "false") {
        event.stopPropagation();
        event.preventDefault();
        return;
      }
      if (press) press.dragged = true;
      event.stopPropagation();
      try {
        event.dataTransfer?.setData?.(CARD_MIME, payload);
        event.dataTransfer?.setData?.("text/plain", payload);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = "copy";
      } catch { /* the drag still leaves the source block alone */ }
    });
  };

  // WS1: the last linked-refs read per target. On a big board the mount paints from it (or 0) and reads Roam in the
  // background, so an uncached datalog query never runs inside a card mount. Small boards read in the mount.
  // WS8: an entry is { at, refs }. Within LINKED_FRESH_MS a remount (pan back, zoom out and in) paints from it and reads
  // nothing; an older entry still paints first and is read again. Cleared on dispose and on a board switch; an edit
  // (a sync with dirty uids, expireContent) moves the epoch, so every entry paints first and is read again.
  const linkedMemo = new Map();
  const refsOpen = new Set();
  let linkedEpoch = 0;
  const LINKED_MEMO_MAX = 400;
  const LINKED_FRESH_MS = 15000;
  const linkedKeyOf = (item) => `${item?.target?.kind || item?.kind || ""}\u0000${item?.target?.title || item?.title || ""}\u0000${item?.target?.uid || item?.uid || ""}`;
  const readLinked = (item, { fresh = false } = {}) => {
    let refs = [];
    try {
      const got = host?.linkedRefs?.(item, fresh ? { limit: LINKED_REF_CAP, fresh: true } : { limit: LINKED_REF_CAP });
      if (Array.isArray(got)) refs = filterLinkedRefs(got).slice(0, LINKED_REF_CAP);
    } catch { refs = []; }
    const key = linkedKeyOf(item);
    linkedMemo.delete(key);
    linkedMemo.set(key, { at: now(), epoch: linkedEpoch, refs });
    if (linkedMemo.size > LINKED_MEMO_MAX) linkedMemo.delete(linkedMemo.keys().next().value);
    return refs;
  };
  const freshLinked = (item) => {
    const hit = linkedMemo.get(linkedKeyOf(item));
    return hit && hit.epoch === linkedEpoch && now() - hit.at < LINKED_FRESH_MS ? hit.refs : null;
  };
  const LINKED_OPEN_MIN_MS = 1000;
  const mountLinkedRefs = (body, rec, item) => {
    const deferRead = virtual() && (typeof timers?.bgIdle === "function" || typeof timers?.idle === "function");
    const key = linkedKeyOf(item);
    const hadMemo = linkedMemo.has(key);
    const fresh = freshLinked(item);
    let refs = fresh || (deferRead ? (linkedMemo.get(key)?.refs || []) : readLinked(item, { fresh: hadMemo }));
    // A pending background read: a click on the toggle reads now, so the drawer never opens on stale rows.
    let readPending = false;
    let openedFresh = false;
    let lastReadAt = now();
    const offs = [];
    const on = (node, type, fn, capture = false) => {
      node.addEventListener(type, fn, capture);
      offs.push(() => node.removeEventListener(type, fn, capture));
    };
    let cancelRead = null;
    const refOff = () => {
      for (const off of offs.splice(0)) off();
      try { cancelRead?.(); } catch { /* already ran */ }
      cancelRead = null;
      if (rec.refreshLinked === refreshLinked) rec.refreshLinked = null;
    };
    rec.refOff = refOff;
    const wasOpen = refsOpen.has(item.uid);
    const wrap = el("div", wasOpen ? "pxd-refs pxd-refs--open" : "pxd-refs", body);
    const toggle = el("button", "pxd-refs__toggle", wrap);
    toggle.type = "button";
    toggle.textContent = linkedRefLabel(refs.length);
    toggle.setAttribute("aria-label", toggle.textContent);
    toggle.setAttribute("aria-expanded", wasOpen ? "true" : "false");
    const list = el("div", "pxd-refs__list", wrap);
    setHidden(list, !wasOpen);
    for (const type of ["pointerdown", "mousedown", "dblclick"]) on(toggle, type, stopEvent);
    let filled = false;
    if (wasOpen) {
      filled = true;
      for (const ref of refs) addRefRow(list, rec, ref, on);
    }
    const applyRefs = (got) => {
      const same = got.length === refs.length && got.every((ref, i) => ref?.uid === refs[i]?.uid);
      refs = got;
      if (same) return;
      toggle.textContent = linkedRefLabel(refs.length);
      toggle.setAttribute("aria-label", toggle.textContent);
      if (!filled) return;
      list.replaceChildren();
      for (const ref of refs) addRefRow(list, rec, ref, on);
    };
    function refreshLinked() {
      if (disposed || rec.refOff !== refOff || !wrap.isConnected) return;
      if (readPending) {
        try { cancelRead?.(); } catch { /* already ran */ }
        cancelRead = null;
        readPending = false;
      }
      lastReadAt = now();
      applyRefs(readLinked(item, { fresh: true }));
    }
    rec.refreshLinked = refreshLinked;
    on(toggle, "click", (event) => {
      event.stopPropagation();
      event.preventDefault();
      const open = toggle.getAttribute("aria-expanded") !== "true";
      if (open) refsOpen.add(item.uid);
      else refsOpen.delete(item.uid);
      if (open && readPending) {
        try { cancelRead?.(); } catch { /* already ran */ }
        cancelRead = null;
        openedFresh = true;
        run();
      } else if (open && (!openedFresh || now() - lastReadAt >= LINKED_OPEN_MIN_MS)) {
        openedFresh = true;
        lastReadAt = now();
        applyRefs(readLinked(item, { fresh: true }));
      }
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
      wrap.classList.toggle("pxd-refs--open", open);
      setHidden(list, !open);
      if (!open || filled) return;
      filled = true;
      for (const ref of refs) addRefRow(list, rec, ref, on);
    });
    if (!deferRead || fresh) return;
    function run() {
      cancelRead = null;
      readPending = false;
      if (disposed || rec.refOff !== refOff) return;
      lastReadAt = now();
      applyRefs(readLinked(item, { fresh: true }));
    }
    readPending = true;
    cancelRead = typeof timers.bgIdle === "function" ? timers.bgIdle(run, "linked-refs", { direct: true }) : timers.idle(run);
    if (typeof cancelRead !== "function") cancelRead = null;
  };

  // One log per uid for the life of this renderer. A later content pass must not log again.
  const loggedRenderErrors = new Set();
  const showRenderChip = (node, uid) => {
    node.classList.add("pxd-item--error");
    const chip = el("div", "pxd-render-chip", node);
    el("span", "pxd-render-chip__label", chip).textContent = "Could not render";
    el("span", "pxd-render-chip__uid", chip).textContent = uid;
    const open = el("button", "pxd-btn pxd-render-chip__open", chip);
    open.type = "button";
    open.textContent = "Open";
    open.setAttribute("aria-label", "Open");
    for (const type of ["pointerdown", "mousedown", "dblclick", "click"]) {
      open.addEventListener(type, (event) => {
        stopEvent(event);
        if (type === "click" && uid) host?.openBlock?.(uid);
      });
    }
  };
  // Roam's renderString catches a broken {{[[roam/render]]}} and writes this phrase instead of throwing.
  const RENDER_FAIL = "Error rendering component";
  const RENDER_FAILS = [RENDER_FAIL, "Failed to render"];
  // PL-2: rows inside cards swap a failed macro for the raw text, muted, instead of a chip or Roam's grey box.
  const showPlainRow = (node, string) => {
    node.classList.add("pxd-rs--plain");
    el("span", "pxd-rs__plain", node).textContent = String(string ?? "");
  };
  // HEP-12: video posters and Roam's {{[[video-timestamp]]}} lines. A heavy-embed poster is a video when its link is a
  // known player or a media file; a lone {{[[audio]]: …}} macro, and on a card's own text a lone link to one, is too.
  const videoOfPoster = (poster) => {
    if (!poster || (poster.kind !== "video" && poster.kind !== "iframe")) return null;
    return classifyVideoUrl(poster.url, { title: poster.kind === "video" && poster.title !== "Video" ? poster.title : "", youtubeId: poster.title === "YouTube" });
  };
  const loneVideoPoster = (string, uid, bare) => {
    const text = string.trim();
    const macro = VIDEO_MACRO_RE.exec(text);
    if (macro && macro[0] !== text) return null;
    if (!macro && !bare) return null;
    const video = parseVideoSource(text, { bare });
    if (!video) return null;
    return { kind: "video", title: video.title, url: video.url, uid, thumb: "" };
  };
  const timestampCountOf = (uid) => {
    if (!uid) return 0;
    let kids = null;
    try { kids = host?.pullTree?.(uid, 2, 400); } catch { kids = null; }
    return Array.isArray(kids) ? countTimestampBlocks(kids) : 0;
  };
  const paintVideoTimestamp = (node, string, uid) => {
    const hit = parseVideoTimestamp(string);
    if (!hit) return false;
    node.classList.add("pxd-video-ts-line");
    const badge = el("button", "pxd-video-ts pxd-chrome", node);
    badge.type = "button";
    badge.textContent = `\u25B6 ${hit.displayTime}`;
    badge.setAttribute("data-video-uid", hit.videoUid);
    badge.setAttribute("data-seconds", String(hit.seconds));
    if (uid) badge.setAttribute("data-ts-uid", uid);
    badge.setAttribute("data-tip", "video.timestamp");
    badge.setAttribute("aria-label", `Play the video from ${hit.displayTime}`);
    if (hit.rest) {
      const live = el("div", "pxd-rs__live", node);
      try {
        if (host?.renderString) host.renderString(live, hit.rest);
        else live.textContent = plainText(hit.rest);
      } catch { live.textContent = plainText(hit.rest); }
    }
    return true;
  };
  const renderRoot = (parent, string, cls = "pxd-rs", uid = "", { plain = false } = {}) => {
    const node = el("div", cls, parent);
    if (!string) return node;
    if (onVideoOpen && hasVideoTimestamp(string) && paintVideoTimestamp(node, String(string), uid)) return node;
    let split = embedSplit(String(string), embedOptsFor(uid));
    if (onVideoOpen && !split.posters.length && speedOf().posters !== false) {
      const lone = loneVideoPoster(String(string), uid, / pxd-item__string(?: |$)/.test(` ${cls}`));
      if (lone) split = { posters: [lone], rest: "" };
    }
    if (split.posters.length && speedOf().posters === false) {
      paintLiveEmbed(node, string, split.posters[0].uid || uid);
      return node;
    }
    if (split.posters.length) {
      const hit = pdfOpenUid ? split.posters.find((poster) => (poster.uid || uid) === pdfOpenUid) : null;
      if (hit && lod === "detail") {
        paintLiveEmbed(node, string, hit.uid || uid);
        return node;
      }
      if (split.rest) {
        const rest = el("div", "pxd-embed-rest", node);
        rest.textContent = plainText(split.rest);
      }
      for (const poster of split.posters) {
        const mount = poster.uid || uid;
        const video = onVideoOpen ? videoOfPoster(poster) : null;
        const model = video ? { ...poster, uid: mount, video, title: video.title || poster.title, timestamps: timestampCountOf(mount) } : { ...poster, uid: mount };
        const painted = paintEmbedPoster(doc, node, model, video
          ? (id) => { try { onVideoOpen(id || mount, { seconds: null, source: video }); } catch { /* pane */ } }
          : (id) => openEmbed(id || mount));
        fitEmbedOuter(painted, embedBoxFor(mount));
      }
      return node;
    }
    const live = el("div", "pxd-rs__live", node);
    const buffered = [];
    const origError = console.error;
    console.error = (...args) => { buffered.push(args); };
    let thrown = null;
    try {
      if (host?.renderString) host.renderString(live, string);
      else live.textContent = plainText(string);
    } catch (error) {
      thrown = error;
    } finally {
      console.error = origError;
    }
    const renderedText = String(live.textContent || "");
    const failed = Boolean(thrown) || RENDER_FAILS.some((t) => renderedText.includes(t))
      || Boolean(live.querySelector?.(".rm-render-failed, .rm-api-render--failed"));
    if (!failed) {
      for (const args of buffered) origError.apply(console, args);
      armEmbedShield(node, live);
      return node;
    }
    try { host?.unmount?.(live); } catch { /* Roam had nothing to detach */ }
    try { live.remove(); } catch { /* already gone */ }
    if (plain) showPlainRow(node, string);
    else showRenderChip(node, uid);
    if (!loggedRenderErrors.has(uid)) {
      loggedRenderErrors.add(uid);
      const reported = thrown || buffered[0]?.[0] || new Error(renderedText.slice(0, 180));
      origError.call(console, reported);
    }
    return node;
  };

  // SW5-D: the shells that carry a region layer (rec.regionPlace set). refreshRegionLayers walks only these: on
  // KT_KHnsXe a querySelector per mounted shell on every zoom step was 32 ms of move/trackpad.
  const regionRecs = new Set();
  const dropRegionPlace = (rec) => {
    const w = rec?.regionPlace;
    if (!w) return;
    regionRecs.delete(rec);
    rec.regionPlace = null;
    try { w.cancel?.(); } catch { /* already off */ }
    try { w.off?.(); } catch { /* already off */ }
  };
  const unmountRootNodes = (nodes) => {
    if (!nodes?.length) return;
    for (const node of nodes) {
      if (node.classList?.contains("pxd-item__editor--sticky")) {
        try { host?.unmount?.(node); } catch { /* not mounted */ }
        continue;
      }
      const live = node.querySelector?.(".pxd-rs__live");
      if (!live && !node.classList?.contains("pxd-embed-live")) continue;
      try { node.__pxdEmbedMo?.disconnect(); } catch { /* already gone */ }
      try { host?.unmount?.(live || embedLive(node)); } catch { /* not a roam root */ }
    }
  };
  const unmountRoots = (rec) => {
    dropFreezeWait(rec);
    if (rec.mind) {
      if (mindEdit?.card === rec.uid) dropMindEdit();
      stopMindRich(rec);
      try { rec.mind.dispose(); } catch { /* already gone */ }
      rec.mind = null;
    }
    try { rec.regionNode?.pxdUnmount?.(); } catch { /* already revoked */ }
    rec.regionNode = null;
    try { rec.drawingNode?.pxdUnmount?.(); } catch { /* already revoked */ }
    rec.drawingNode = null;
    rec.drawingToken = null;
    try { rec.refOff?.(); } catch { /* already off */ }
    rec.refOff = null;
    try { rec.pageUnwatch?.(); } catch { /* already off */ }
    rec.pageUnwatch = null;
    try { rec.blockUnwatch?.(); } catch { /* already off */ }
    rec.blockUnwatch = null;
    try { rec.refRowsOff?.(); } catch { /* already off */ }
    rec.refRowsOff = null;
    try { rec.authorUnwatch?.(); } catch { /* already off */ }
    rec.authorUnwatch = null;
    try { rec.contentUnwatch?.(); } catch { /* already off */ }
    rec.contentUnwatch = null;
    rec.blockStringNode = null;
    rec.pageRoots = [];
    rec.pageHolder = null;
    rec.rowState = null;
    stopRowSched(rec);
    dropLayoutWatch(rec);
    dropRegionPlace(rec);
    rec.scrollOff?.();
    rec.scrollOff = null;
    try { rec.pdfCoverOff?.(); } catch { /* already off */ }
    rec.pdfCoverOff = null;
    try { rec.clipOff?.destroy(); } catch { /* already off */ }
    rec.clipOff = null;
    try { rec.hlHoverOff?.(); } catch { /* already off */ }
    rec.hlHoverOff = null;
    try { rec.imgFitOff?.(); } catch { /* already off */ }
    rec.imgFitOff = null;
    try { rec.imgMediaOff?.(); } catch { /* already off */ }
    rec.imgMediaOff = null;
    rec.pdfReader = null;
    if (rec.roots?.length) {
      unmountRootNodes(rec.roots);
      rec.roots = [];
    }
    if (!rec.keepRefs?.length && rec.tailRoots?.length) {
      unmountRootNodes(rec.tailRoots);
      rec.tailRoots = null;
    }
  };

  // PL-1: a row whose block is a {{[[diagram]]}} board (or an embed of one) cannot render through renderString.
  // It becomes a compact board row: a mini-map thumbnail, or a chip when the thumbnail budget is spent or the board
  // is the one on screen. PL-2: any other row that fails to render falls back to its raw text.
  let rowThumbs = ROW_BOARD_THUMBS;
  const startRows = () => { rowThumbs = ROW_BOARD_THUMBS; };
  const EMBED_RE = /^\{\{\s*(?:\[\[)?embed(?:\]\])?\s*:\s*\(\(([\w-]+)\)\)\s*\}\}$/i;
  const boardRowTarget = (uid, string) => {
    const t = String(string ?? "").trim();
    if (classifyString(t).kind === "board") return { uid, string: t };
    const m = EMBED_RE.exec(t);
    if (!m) return null;
    const inner = host?.blockString?.(m[1]);
    return typeof inner === "string" && classifyString(inner).kind === "board" ? { uid: m[1], string: inner } : null;
  };
  const mountBoardRow = (parent, cls, target) => {
    const node = el("div", `${cls} pxd-rs--board`, parent);
    const title = boardLabel(target.string, (id) => host?.blockString?.(id));
    const self = target.uid === lastBoard?.uid;
    const open = (event) => {
      stopEvent(event);
      if (event.shiftKey) host?.openInSidebar?.(target.uid, "block");
      else openBoard(target.uid);
    };
    const raw = self ? null : host?.pullBoard?.(target.uid, { prime: false });
    const content = raw?.[":block/children"] ?? raw?.children ?? [];
    if (self || !raw || rowThumbs <= 0) {
      const chip = el("button", "pxd-btn pxd-board-row pxd-board-row--chip", node);
      chip.type = "button";
      const n = self ? 0 : boardPreview({ uid: target.uid, string: target.string, content }).count;
      const label = self ? "this board" : `${n} ${n === 1 ? "item" : "items"}`;
      chip.textContent = `\u25A6 ${title} \u00B7 ${label}`;
      chip.dataset.action = "open";
      chip.setAttribute("aria-label", `Open board ${title}`);
      for (const type of ["pointerdown", "mousedown", "dblclick"]) chip.addEventListener(type, stopEvent);
      chip.addEventListener("click", open);
      return node;
    }
    rowThumbs -= 1;
    const wrap = el("div", "pxd-board-row", node);
    mountBoardBody(wrap, {
      uid: target.uid,
      string: target.string,
      content,
      w: ROW_BOARD_W + 24,
      h: ROW_BOARD_H + HEADER_H + META_H,
      title,
      enhanced: false,
    }, { openUid: target.uid });
    wrap.addEventListener("click", (event) => {
      if (!event.shiftKey || event.target?.closest?.("button")) return;
      open(event);
    });
    return node;
  };
  const mountTableHost = (parent, uid, budget, cardRect = null) => {
    const node = mountRoamTable(doc, parent, {
      uid,
      // open:false is display only: the table macro draws from the children, which must not list again as bullets.
      renderBlock: typeof host?.renderBlock === "function" ? (el, id) => host.renderBlock(el, id, { open: false }) : null,
      unmount: (el) => { try { host?.unmount?.(el); } catch { /* not a roam root */ } },
      portalParent: boardRoot(),
      cardRect,
    });
    forgetTableCells(uid);
    if (budget) budget.roots.push(node);
    return node;
  };
  // WS12 (speed flag fastTableCards): on a big board a plain-text table draws as a static <table> from the pulled
  // children instead of Roam renderBlock (dev343 KT_KHnsXe: mountTableHost 200-741 ms per zoom or pan, plus Roam's
  // own layout and a forced offsetHeight). The cells keep data-row / data-col (base 0) under .rm-table and the host
  // keeps data-pxd-table, so cell arrows resolve them as they resolve a native Roam table. A click or double click
  // inside swaps in the live table at the same place; that table uid stays live until the board is disposed.
  const upgradedTables = new Set();
  const bigBoard = () => (lastBoard?.items?.size || 0) > VIRTUAL_MIN;
  const fastTablesOn = () => !flagOff("fastTableCards");
  const staticTableOf = (tableUid, cardUid, kids) => {
    if (!tableUid || !bigBoard() || !fastTablesOn()) return null;
    if (upgradedTables.has(String(tableUid))) return null;
    if (editing?.uid && (editing.uid === cardUid || editing.uid === tableUid)) return null;
    if (!Array.isArray(kids) || !kids.length) return null;
    const rows = staticTableRows(kids);
    return rows && rows.length ? rows : null;
  };
  const mountStaticTable = (parent, uid, rows, budget, cls = "", cardRect = null) => {
    const node = el("div", "pxd-roam-table pxd-roam-table--static", parent);
    for (const name of String(cls || "").split(/\s+/)) if (name) node.classList.add(name);
    node.setAttribute("data-pxd-table", String(uid));
    node.setAttribute("data-pxd-table-uid", String(uid));
    const fit = el("div", "pxd-roam-table__fit", node);
    let liveRect = cardRect;
    node.__pxdTableFit = (nextRect) => {
      if (nextRect && typeof nextRect === "object") liveRect = nextRect;
      return fitTableHost(node, fit, fit, liveRect);
    };
    node.__pxdMeasureTableH = (w = null) => {
      const rect = Number(w) > 0 ? { ...(liveRect || {}), w: Number(w) } : liveRect;
      fitTableHost(node, fit, fit, rect);
      return Number(node.__pxdScaledH) || 0;
    };
    const wrap = el("div", "rm-table", fit);
    const table = el("table", "", wrap);
    const tbody = el("tbody", "", table);
    let width = 0;
    for (const cells of rows) width = Math.max(width, cells.length);
    for (let r = 0; r < rows.length; r += 1) {
      const tr = el("tr", "", tbody);
      for (let c = 0; c < width; c += 1) {
        const td = el("td", "", tr);
        td.setAttribute("data-row", String(r));
        td.setAttribute("data-col", String(c));
        const box = el("div", "rm-table__cell", td);
        const cell = rows[r][c];
        if (cell) el("span", "", box).textContent = cell.string;
      }
    }
    forgetTableCells(uid);
    node.__pxdTableFit(cardRect);
    const upgrade = () => {
      if (disposed || node.__pxdUpgraded || !node.isConnected) return;
      node.__pxdUpgraded = true;
      upgradedTables.add(String(uid));
      const host = node.parentElement || parent;
      const live = mountTableHost(host, uid, budget, liveRect);
      for (const name of String(cls || "").split(/\s+/)) if (name) live.classList.add(name);
      try { host.insertBefore(live, node); } catch { /* stays at the end */ }
      node.remove();
    };
    node.addEventListener("click", upgrade);
    node.addEventListener("dblclick", upgrade);
    return node;
  };
  // The table host for a card body or a row: static when staticTableOf allows it, else the live Roam table.
  const mountTableCard = (parent, tableUid, budget, { cardUid = "", kids = null, cls = "" } = {}) => {
    const cardRect = cardUid ? (shells.get(cardUid)?.rect || lastRects?.get(cardUid) || null) : null;
    const rows = staticTableOf(tableUid, cardUid, kids);
    if (rows) return mountStaticTable(parent, tableUid, rows, budget, cls, cardRect);
    const node = mountTableHost(parent, tableUid, budget, cardRect);
    for (const name of String(cls || "").split(/\s+/)) if (name) node.classList.add(name);
    return node;
  };
  const renderRowRoot = (parent, string, cls, uid) => {
    if (isRoamTableString(string)) {
      const node = mountTableHost(parent, uid);
      for (const name of String(cls || "").split(/\s+/)) if (name) node.classList.add(name);
      return node;
    }
    const target = boardRowTarget(uid, string);
    return target ? mountBoardRow(parent, cls, target) : renderRoot(parent, string, cls, uid, { plain: true });
  };

  // ---------------------------------------------------------------- shells
  const buildPorts = (parent, cls = "pxd-ports") => {
    const wrap = el("div", cls, parent);
    for (const side of SIDES) {
      const p = el("div", `pxd-port pxd-port--${side}`, wrap);
      p.dataset.side = side;
      p.setAttribute("data-side", side);
      p.title = "Drag to connect";
    }
    return wrap;
  };
  const buildGrips = (parent) => {
    for (const part of ["right", "bottom", "corner"]) {
      const g = el("div", `pxd-grip pxd-grip--${part}`, parent);
      g.dataset.part = part;
      g.setAttribute("data-part", part);
    }
  };
  // PXD-2 (speed flag handlesWrap): ports and grips share one wrapper (.pxd-handles), display:none unless the shell is
  // hovered or selected, and Blink does not style a display:none subtree. The root's gesture flag invalidated every
  // grip and ports wrapper on each gesture start and end (1,560-card bench: 6,282 elements); no rule keyed on it
  // names the wrapper. Off: the grips are the shell's own children and the ports have their own wrapper.
  const buildHandles = (parent, gripsFirst = false) => {
    if (speedOf().handlesWrap === false) {
      if (gripsFirst) buildGrips(parent);
      buildPorts(parent);
      if (!gripsFirst) buildGrips(parent);
      return;
    }
    buildGrips(buildPorts(parent, "pxd-handles"));
  };

  // INSTANT-4. A bare {{[[table]]}} card shows its PNG thumbnail instead of a grey box.
  const paintThumb = (rec, item) => {
    if (typeof tableThumb !== "function" || item?.type === "section" || !rec?.body) return;
    if (!tableUidOf(item)) return;
    let url = null;
    try { url = tableThumb(item); } catch { url = null; }
    if (typeof url !== "string" || !url.startsWith("data:image/")) {
      // No PNG yet: ask for one (drawn from the model in idle time); repaintThumb puts it in.
      if (typeof onTableShown === "function") { try { onTableShown(item); } catch { /* thumbs are optional */ } }
      return;
    }
    let img = rec.body.querySelector?.("img.pxd-table-thumb");
    if (!img) {
      img = el("img", "pxd-table-thumb", rec.body);
      img.setAttribute("alt", "");
      img.setAttribute("draggable", "false");
    }
    if (img.getAttribute?.("src") !== url) img.setAttribute("src", url);
    rec.faced = true;
    rec.thumbed = true;
    rec.el.classList.add("pxd-item--thumb");
    rec.el.classList.remove("pxd-item--bare");
  };
  const tableThumbReady = (item) => {
    if (typeof tableThumb !== "function") return false;
    try { return String(tableThumb(item) || "").startsWith("data:image/"); } catch { return false; }
  };
  // INSTANT-1. A snapshot shell for this uid becomes the live shell: same node, its
  // header and face body stay until the content pass mounts the real body.
  const adoptedNode = (item) => {
    if (typeof adoptShell !== "function") return null;
    let node = null;
    try { node = adoptShell(item.uid, item); } catch { node = null; }
    if (!node || !node.classList) return null;
    const section = item.type === "section";
    if (node.classList.contains("pxd-section") !== section) return null;
    return node;
  };
  const buildShell = (item) => {
    const rec = { uid: item.uid, type: item.type, roots: [], contentKey: null, rect: null, bare: item.type === "card" };
    const adopted = adoptedNode(item);
    if (adopted && item.type === "section") {
      adopted.replaceChildren?.();
      rec.el = adopted;
      rec.title = el("div", "pxd-section__title", adopted);
      rec.note = el("div", "pxd-section__note", adopted);
      for (const side of ["t", "r", "b", "l"]) el("div", `pxd-section__edge pxd-section__edge--${side}`, adopted);
      buildHandles(adopted, true);
    } else if (adopted) {
      const kids = [...(adopted.children || [])];
      const header = kids.find((child) => child.classList?.contains("pxd-item__header")) || null;
      const body = kids.find((child) => child.classList?.contains("pxd-item__body")) || null;
      for (const child of kids) {
        if (child !== header && child !== body) child.remove();
      }
      rec.el = adopted;
      rec.header = header || el("div", "pxd-item__header", null);
      if (!header) adopted.insertBefore?.(rec.header, adopted.firstChild || null);
      rec.body = body || el("div", "pxd-item__body", adopted);
      rec.faced = Boolean(rec.body.firstChild);
      rec.thumbed = adopted.classList.contains("pxd-item--thumb");
      buildHandles(adopted);
      if (item.kind === "page") armPageCaret(rec);
    } else if (item.type === "section") {
      const node = el("div", "pxd-section", null);
      rec.el = node;
      rec.title = el("div", "pxd-section__title", node);
      rec.note = el("div", "pxd-section__note", node);
      for (const side of ["t", "r", "b", "l"]) el("div", `pxd-section__edge pxd-section__edge--${side}`, node);
      buildHandles(node, true);
    } else {
      const node = el("div", `pxd-item pxd-item--${item.type}`, null);
      rec.el = node;
      rec.header = el("div", "pxd-item__header", node);
      rec.body = el("div", "pxd-item__body", node);
      buildHandles(node);
      if (item.kind === "page") armPageCaret(rec);
    }
    if (item.type !== "section") paintThumb(rec, item);
    if (rec.el.dataset) rec.el.dataset.uid = item.uid;
    rec.el.setAttribute("data-uid", item.uid);
    rec.el.setAttribute("role", "group");
    rec.el.tabIndex = -1;
    rec.tabStop = -1;
    const onShellFocus = (event) => {
      if (disposed || editing?.uid === rec.uid) return;
      const target = event.target;
      if (target?.closest?.(".pxd-item__editor")) return;
      const poster = target?.closest?.(".pxd-embed-poster");
      if (poster && rec.el.contains?.(poster)) {
        // HEP-12: a real click on a video poster's Play button focuses it before click fires. With the
        // video side pane wired, focusing the poster must not swap it for Roam's inline embed.
        if (typeof onVideoOpen === "function" && poster.classList?.contains?.("pxd-video-poster")) return;
        const id = poster.getAttribute("data-pxd-embed");
        if (id) openEmbed(id);
        return;
      }
      // A click focuses the cover after select. With a side pane, that must not open the reader.
      // Without a pane, the cover focus still mounts the inline reader (the only reader there is).
      if (target?.closest?.(".pxd-pdf-cover") && rec.el.contains?.(target)) {
        if (typeof onReadPane !== "function") openEmbed(rec.uid);
        return;
      }
      if (target === rec.el) {
        const heavy = ownHeavyUid(lastBoard?.items.get(rec.uid));
        if (heavy) openEmbed(heavy, { implicit: true });
      }
    };
    rec.el.addEventListener("focusin", onShellFocus);
    rec.focusOff = () => {
      rec.el.removeEventListener("focusin", onShellFocus);
      rec.focusOff = null;
    };
    shells.set(item.uid, rec);
    return rec;
  };

  const setVar = (el, name, value) => {
    if (value) el.style.setProperty(name, value);
    else el.style.removeProperty(name);
  };
  const boardRoot = () => itemsLayer?.closest?.(".pxd-root") || sectionsLayer?.closest?.(".pxd-root") || null;
  const paintTagChip = (rec, info) => {
    if (!info) {
      if (rec.tagChip) { rec.tagChip.remove(); rec.tagChip = null; }
      return;
    }
    if (!rec.tagChip || !rec.tagChip.isConnected) rec.tagChip = el("span", "pxd-hl-chip", rec.el);
    let swatch = rec.tagChip.querySelector?.(".pxd-hl-swatch");
    if (!swatch) swatch = el("span", "pxd-hl-swatch", rec.tagChip);
    swatch.style.setProperty("background", info.color);
    swatch.style.setProperty("display", "inline-block");
    swatch.style.setProperty("width", "10px");
    swatch.style.setProperty("height", "10px");
    swatch.setAttribute("aria-hidden", "true");
    let name = rec.tagChip.querySelector?.(".pxd-hl-name");
    if (!name) name = el("span", "pxd-hl-name", rec.tagChip);
    if (name.textContent !== info.name) name.textContent = info.name;
    rec.tagChip.setAttribute("data-tag", info.name);
  };
  // Props fill wins and does not call fillFromTags. A tag fill probes --cl-lh-* or --cl-dk-* on document.body.
  const tagFillOf = (item) => {
    if (!item || item.type === "section" || cssColor(item.fill, "fill")) return null;
    const tags = highlighterTags(typeof item.string === "string" ? item.string : "");
    if (!tags.bg) return null;
    const dark = Boolean(boardRoot()?.classList?.contains("pxd-root--dark"));
    const color = fillFromTags(tags, hlProbe(bodyStyleOf(doc), dark));
    return color ? { name: tags.bg, color } : null;
  };
  // Inline variables only when a key is present, so a 1.2 board with no style keys keeps its look.
  const applyStyle = (rec, item) => {
    const node = rec.el;
    if (item.type === "section") {
      const d = item.sectionDefaults || {};
      const area = item.areaFill ?? d.areaFill;
      const border = item.border ?? d.border;
      const titleSize = item.titleSize ?? d.titleSize;
      const titleColor = item.titleColor ?? d.titleColor;
      const titleFill = item.titleFill ?? d.titleFill;
      setVar(node, "--pxd-fill", cssColor(area, "fill"));
      setVar(node, "--pxd-line", cssColor(border, "line") || hexColor(item.color) || "");
      if (rec.title) {
        rec.title.style.fontSize = titleSize ? `${titleSize}px` : "";
        rec.title.style.color = cssColor(titleColor, "text") || "";
        rec.title.style.background = cssColor(titleFill, "fill") || "";
      }
      return;
    }
    const accent = hexColor(item.color);
    const propsFill = cssColor(item.fill, "fill") || "";
    const tagFill = propsFill ? null : tagFillOf(item);
    setVar(node, "--pxd-card-fs", item.fontSize ? `${item.fontSize}px` : "");
    setVar(node, "--pxd-text-fs", item.type === "text" && item.fontSize ? `${item.fontSize}px` : "");
    setVar(node, "--pxd-text-c", cssColor(item.textColor, "text") || accent || "");
    setVar(node, "--pxd-fill", propsFill || tagFill?.color || accent || "");
    setVar(node, "--pxd-line", cssColor(item.border, "line") || accent || "");
    node.style.textAlign = item.align || "";
    // S1-a: a shape's border width, dash and text align (thin, solid, centred when unset).
    const shaped = item.type === "text" && isShape(item.shape);
    setVar(node, "--pxd-shape-sw", shaped && item.borderWidth ? String(shapeStrokeWidth(item.borderWidth)) : "");
    setVar(node, "--pxd-shape-dash", shaped ? shapeDash(item.borderStyle, item.borderWidth) : "");
    setVar(node, "--pxd-shape-align", shaped && item.align ? item.align : "");
    setVar(node, "--pxd-shape-justify", shaped && item.align ? ({ left: "flex-start", right: "flex-end" }[item.align] || "center") : "");
    const stickyHex = item.type === "text" && item.look === "sticky" && !item.shape
      ? (hexColor(item.fill) || accent || "")
      : "";
    node.style.backgroundColor = stickyHex;
    paintTagChip(rec, tagFill);
  };

  // R11 HEP-10: an ink card's body is its strokes, scaled into the card with their proportions kept. The card's own
  // colour (recolour) wins over the colour they were drawn in.
  const mountInk = (body, item) => {
    const ink = item.ink;
    const svg = doc.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "pxd-ink");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("viewBox", `0 0 ${ink.vw} ${ink.vh}`);
    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    const fill = cssColor(item.color, "line") || cssColor(ink.color, "line") || "currentColor";
    const g = doc.createElementNS(SVG_NS, "g");
    g.setAttribute("style", `fill: ${fill}`);
    for (const d of inkSvgPaths(ink)) {
      const path = doc.createElementNS(SVG_NS, "path");
      path.setAttribute("d", d);
      g.append(path);
    }
    svg.append(g);
    body.append(svg);
  };

  const syncShape = (rec, item, size) => {
    const name = item?.type === "text" && isShape(item.shape) ? item.shape : "";
    if (!name) {
      if (rec.shapeEl) { rec.shapeEl.remove(); rec.shapeEl = null; rec.shapePath = null; }
      rec.shapeName = "";
      rec.shapeKey = "";
      setVar(rec.el, "--pxd-shape-pad", "");
      rec.el.classList.remove("pxd-item--shape-pad");
      return;
    }
    if (!rec.shapeEl) {
      const svg = doc.createElementNS(SVG_NS, "svg");
      svg.setAttribute("class", "pxd-shape");
      svg.setAttribute("aria-hidden", "true");
      const path = doc.createElementNS(SVG_NS, "path");
      svg.append(path);
      const before = rec.body || null;
      if (before) rec.el.insertBefore(svg, before);
      else rec.el.append(svg);
      rec.shapeEl = svg;
      rec.shapePath = path;
    }
    const w = size?.w ?? item.w;
    const h = size?.h ?? item.h;
    const key = `${name}:${w}:${h}`;
    rec.shapeName = name;
    if (rec.shapeKey === key) return;
    rec.shapeEl.setAttribute("viewBox", `0 0 ${w} ${h}`);
    rec.shapePath.setAttribute("d", shapePath({ x: 0, y: 0, w, h }, name));
    // The text sits in the shape's inner box (a triangle's text stays off its slopes). The legacy six keep their box.
    // The padding rule keys on a class, never on the style attribute: a [style] test left of a combinator would
    // re-match every card body under any element whose inline style changes (the world on every pan frame).
    const pad = shapePadding(w, h, name);
    setVar(rec.el, "--pxd-shape-pad", pad);
    rec.el.classList.toggle("pxd-item--shape-pad", Boolean(pad));
    rec.shapeKey = key;
  };

  // EK-2: the sticky header is a drag bar with a short title, a colour dot and a minimize toggle. Built once per shell.
  const stickyBtn = (parent, cls, tip, label) => {
    const b = el("button", cls, parent);
    b.type = "button";
    b.setAttribute("data-tip", tip);
    b.setAttribute("aria-label", label);
    // A press on a header control must not start a drag or change the selection.
    for (const type of ["pointerdown", "mousedown", "dblclick"]) b.addEventListener(type, stopEvent);
    return b;
  };
  const buildStickyHeader = (rec) => {
    rec.header.textContent = "";
    const title = el("span", "pxd-sticky__title", rec.header);
    const swatches = el("span", "pxd-sticky__swatches", rec.header);
    swatches.hidden = true;
    for (const color of PALETTE) {
      const sw = stickyBtn(swatches, `pxd-swatch pxd-sticky__swatch pxd-c-${color}`, "sticky.swatch", color);
      sw.setAttribute("data-color", color);
      sw.addEventListener("click", (event) => {
        event.stopPropagation();
        setStickyPicking(rec, false);
        void session?.setColor?.([rec.uid], color);
      });
    }
    const dot = stickyBtn(rec.header, "pxd-sticky__btn pxd-sticky__dot", "sticky.color", "Sticky color");
    dot.addEventListener("click", (event) => {
      event.stopPropagation();
      setStickyPicking(rec, Boolean(rec.stickyBits?.swatches.hidden));
    });
    const min = stickyBtn(rec.header, "pxd-sticky__btn pxd-sticky__min", "sticky.min", "Minimize sticky");
    min.addEventListener("click", (event) => {
      event.stopPropagation();
      const item = lastBoard?.items.get(rec.uid);
      if (item) void session?.setMinimized?.(rec.uid, !item.min);
    });
    rec.stickyBits = { title, swatches, dot, min };
  };
  const setStickyPicking = (rec, on) => {
    if (!rec.stickyBits) return;
    rec.stickyBits.swatches.hidden = !on;
    rec.stickyBits.title.hidden = on;
    rec.el.classList.toggle("pxd-sticky--picking", on);
  };
  const paintStickyHeader = (rec, item) => {
    if (!rec.stickyBits) buildStickyHeader(rec);
    const { title, min } = rec.stickyBits;
    title.textContent = stickyTitleOf(item.string);
    min.setAttribute("aria-label", item.min ? "Expand sticky" : "Minimize sticky");
    min.setAttribute("data-tip", item.min ? "sticky.expand" : "sticky.min");
    min.textContent = item.min ? "+" : "\u2212";
    rec.header.style.display = "";
    rec.header.setAttribute("data-tip", "sticky.drag");
  };
  const setHeaderTitle = (headerEl, text) => {
    if (!headerEl) return;
    const value = String(text ?? "");
    if (headerEl.hasAttribute?.("data-board-count") && !headerEl.classList?.contains("pxd-item__header--editing")) {
      let span = headerEl.querySelector?.(".pxd-item__header-title") || null;
      if (!span || headerEl.childNodes.length !== 1) {
        headerEl.replaceChildren();
        span = el("span", "pxd-item__header-title", headerEl);
      }
      span.textContent = value;
      return;
    }
    headerEl.textContent = value;
  };
  const clearBoardNestChrome = (rec) => {
    if (!rec) return;
    rec.el?.classList?.remove("pxd-item--board-nested");
    rec.el?.removeAttribute?.("data-depth-cue");
    if (rec.header) {
      rec.header.removeAttribute?.("data-board-count");
      if (rec.header.querySelector?.(".pxd-item__header-title")) {
        rec.header.textContent = rec.header.textContent || "";
      }
    }
  };
  const dropStickyHeader = (rec) => {
    rec.header.removeAttribute("data-tip");
    rec.header.textContent = "";
    rec.stickyBits = null;
    rec.el.classList.remove("pxd-sticky--picking");
  };

  const TRANSIENT_CLASSES = ["pxd-item--offscreen", "pxd-item--future", "pxd-item--fresh", "pxd-item--pulse", "pxd-item--flash", "pxd-item--roam-table", "pxd-item--into", "pxd-item--pdf-bar", "pxd-item--xfade", "pxd-item--board-nested"];
  // PXD-9: cards whose block left the board's followed source. A mark only; the card stays until the user acts.
  let followLeft = null;
  let filterCardUid = null;
  // PXD-14: cards whose block now sits under another heading of the followed page: uid -> that heading's text.
  let followMoved = null;
  const imageRegionString = (text) => {
    const region = parseRegion(text);
    return Boolean(region && region.kind === "img" && region.supported === true && region.owner === "plexus-diagram" && region.error == null);
  };

  const paintShell = (rec, item) => {
    const node = rec.el;
    if (item.type !== "section") {
      // A block-ref card's title lives in the referenced block; resolve it here so map LOD and collapsed cards keep a header.
      rec.refString = null;
      rec.refBoard = false;
      rec.refImage = false;
      rec.regionImg = false;
      rec.clipping = null;
      if (item.kind === "block" && item.target?.uid) {
        const refString = host?.blockString?.(item.target.uid);
        if (typeof refString === "string") {
          rec.refString = refString;
          const refKind = classifyString(refString).kind;
          rec.refBoard = refKind === "board";
          rec.refImage = refKind === "image";
          rec.regionImg = imageRegionString(refString);
          if (clippings) {
            const spec = clippingOfString(refString);
            if (spec && clippings.supports(spec)) rec.clipping = spec;
          }
        }
        if (rec.refBoard) rec.refTitle = boardLabel(rec.refString, (id) => host?.blockString?.(id));
        else if (rec.clipping) rec.refTitle = `p. ${rec.clipping.page}${rec.clipping.caption ? ` · ${rec.clipping.caption.slice(0, REF_TITLE_MAX)}` : ""}`;
        else rec.refTitle = typeof refString === "string" ? firstLine(refString).slice(0, REF_TITLE_MAX) : "";
      } else rec.refTitle = "";
    }
    const base = item.type === "section" ? "pxd-section" : `pxd-item pxd-item--${item.type} pxd-item--${item.kind}`;
    const cls = [base];
    // DC: a drop chute wears its target's colour, not its own.
    const tint = item.chute ? item.chute.color : item.color;
    if (PALETTE.includes(tint)) cls.push(`pxd-c-${tint}`);
    if (item.chute) cls.push(item.chute.ok ? "pxd-item--chute" : "pxd-item--chute pxd-item--chute-broken");
    if (item.collapsed && item.type !== "section" && !revealing(item)) cls.push("pxd-item--collapsed");
    if (item.type === "section" && item.collapsed) cls.push("pxd-section--collapsed");
    if (item.type === "section" && item.look === "lane") cls.push("pxd-section--lane", item.axis === "vertical" ? "pxd-lane-v" : "pxd-lane-h");
    if (!trim(item.string)) cls.push("pxd-item--empty");
    if (item.type === "text" && FONT_SIZES.includes(item.fontSize)) cls.push(`pxd-item--fs${item.fontSize}`);
    if (item.type !== "section" && item.fontSize) cls.push("pxd-fs");
    if (item.textColor) cls.push("pxd-has-textc");
    if (item.type === "text" && item.ink) cls.push("pxd-item--ink");
    // Poster P4: what a lift wrote. The raw layer hides unless the board shows lifted ink; a band is translucent.
    if (item.lift?.layer === "raw" || item.lift?.layer === "band") cls.push(`pxd-item--lift-${item.lift.layer}`);
    if (item.type === "text" && item.shape) cls.push("pxd-item--shape", `pxd-item--shape-${item.shape}`);
    else if (isSticky(item)) cls.push("pxd-item--sticky");
    else if (item.type === "text" && (item.fill || item.border)) cls.push("pxd-text-paint");
    if (rec.selected) cls.push(item.type === "section" ? "pxd-section--selected" : "pxd-item--selected");
    if (rec.solo && item.type !== "section") cls.push(SOLO_CLASS);
    const loneImage = item.type === "card" && (item.kind === "image" || (item.kind === "block" && rec.refImage && !item.kids));
    // E2: a tap on this card's text can edit it (the text cursor and cardTextHit both key on the class).
    if (tapEditItem(item) && !loneImage && !rec.clipping) cls.push(TAP_EDIT_CLASS);
    if (rec.clipping) cls.push("pxd-item--clipping");
    if (rec.hover && speedOf().gestureJobs === false) cls.push("pxd-item--drop");
    if (gliding.has(item.uid)) cls.push("pxd-item--glide");
    if (heightEasing.has(item.uid)) cls.push("pxd-item--hease");
    // Q3: a mind map's class is set where its body mounts; a class re-sync without a body render must keep it (the
    // board's node picks, drags and keys find the map by it). A map sizes to its tree, so it never shows fixed height.
    if (item.type !== "section" && item.mind) cls.push("pxd-item--mind");
    if (item.type !== "section" && item.fixedH === true && !isSticky(item) && !item.mind) cls.push("pxd-item--fixedh");
    if (editing?.uid === item.uid) {
      cls.push(editing.sticky ? "pxd-item--typing" : "pxd-item--editing");
      if (editing.focusUid) cls.push("pxd-item--focusedit");
    }
    if (isSticky(item) && item.min) cls.push("pxd-item--min");
    if (item.pinned) cls.push(item.type === "section" ? "pxd-section--pinned" : "pxd-item--pinned");
    if (isOwnLocked(item)) cls.push(item.type === "section" ? "pxd-section--locked" : "pxd-item--locked");
    if (item.landmark) {
      cls.push(item.type === "section" ? "pxd-section--landmark" : "pxd-item--landmark");
      cls.push(`pxd-landmark--${item.size === "S" || item.size === "L" ? item.size : "M"}`);
    }
    if (focusSet && !focusSet.has(item.uid)) cls.push(item.type === "section" ? "pxd-section--focus-dim" : "pxd-item--focus-dim");
    if (item.type !== "section" && followLeft?.has(item.uid)) cls.push("pxd-item--left");
    if (item.type !== "section" && filterCardUid === item.uid) cls.push("pxd-item--filtering");
    if (item.type !== "section") {
      if (isKidsCard(item)) {
        cls.push(item.kids ? "pxd-item--kids" : "pxd-item--kidsoff");
        if (speedOf().roamOutline !== false) cls.push("pxd-item--ol");
        const kidsOn = Boolean(item.kids);
        // UX4 B3: fold and unfold go back to the card's own outline. A child focus kept the crumb and rows on a folded card.
        if (rec.kidsOn !== undefined && rec.kidsOn !== kidsOn) dropFocus(item.uid);
        if (rec.kidsOn !== undefined && rec.kidsOn !== kidsOn && !motionInstant()) {
          cls.push("pxd-item--kids-anim");
          rec.kidsAnim = true;
          later(() => rec.el.classList.remove("pxd-item--kids-anim"), PEEK_ANIM_MS + 20);
        }
        rec.kidsOn = kidsOn;
        if (cardFocus.get(item.uid) && !rec.peekOpen) cls.push("pxd-item--focused");
      } else if (item.kind === "page" && speedOf().roamOutline !== false) {
        cls.push("pxd-item--ol");
      }
      if (rec.kidsBtn) cls.push("pxd-item--kidpill");
      if (rec.bare && !rec.faced) cls.push("pxd-item--bare");
      if (rec.thumbed) cls.push("pxd-item--thumb");
      if (rec.refBoard) cls.push("pxd-item--wb");
      if (rec.regionImg) cls.push("pxd-item--imgregion");
      if (item.kind === "region-ref") cls.push("pxd-item--region");
      if (item.kind === "drawing-ref") cls.push("pxd-item--drawing");
      if (shapeRefOf(item)) {
        cls.push("pxd-item--libshape");
        if (shapeCardLook() === "unframed") cls.push("pxd-item--unframed");
      }
      if (item.kind === "pdf" && pdfLiveUid === item.uid) cls.push("pxd-pdf-live");
      if (item.kind === "pdf" && readingUidOf() === item.uid) cls.push("pxd-item--reading");
      if (item.kind === "highlight" && item.highlight?.image === true) cls.push("pxd-item--image");
      if (loneImage) cls.push("pxd-item--lone-image");
      if (item.look === "block") cls.push("pxd-card--block");
      const task = isTaskCard(item) ? taskMeta(item.string, item.content) : null;
      applyStatusVars(node, task?.status || "");
      if (task) {
        cls.push("pxd-item--task");
        if (task.done) cls.push("pxd-item--task-done");
        if (task.cancelled) cls.push("pxd-item--task-cancelled");
        if (task.due?.today && !task.done) cls.push("pxd-item--task-today");
        if (task.due?.overdue) cls.push("pxd-item--overdue", "pxd-item--task-overdue");
      } else if (item.type === "card" && dueChip(item.content)?.overdue) cls.push("pxd-item--overdue");
    }
    // Classes other code toggles on the shell (offscreen shell, memory lane, pulse) survive the re-sync.
    if (item.type !== "section" && item.kind !== "board" && !rec.refBoard) clearBoardNestChrome(rec);
    for (const keep of TRANSIENT_CLASSES) if (node.classList?.contains(keep)) cls.push(keep);
    node.className = cls.join(" ");
    if (speedOf().gestureJobs !== false && rec.hover) node.setAttribute("data-pxd-hover", "");
    else node.removeAttribute("data-pxd-hover");
    if (item.type !== "section") paintMoved(node, item.uid);
    const fixedTip = item.type !== "section" && item.fixedH === true && !isSticky(item) && !item.mind;
    if (fixedTip || rec.fixedTip) {
      // E3: the bottom grip says the height is fixed and how to hand it back to the text (never on a sticky).
      const grip = node.querySelector?.(".pxd-grip--bottom");
      if (grip && fixedTip) grip.setAttribute("data-tip", "grip.fixed");
      else grip?.removeAttribute?.("data-tip");
      rec.fixedTip = fixedTip;
    }
    {
      const dueShort = item.type === "card" && cls.includes("pxd-item--task") ? taskMeta(item.string, item.content)?.due?.short : "";
      // The map tier prints it after the header text, and a pseudo element reads its own element's attribute.
      if (rec.header) {
        if (dueShort) rec.header.setAttribute("data-task-due", dueShort);
        else rec.header.removeAttribute("data-task-due");
      }
    }
    applyStyle(rec, item);
    if (item.type !== "section") syncShape(rec, item);
    if (item.type === "section") {
      if (!rec.titleRendered || rec.titleString !== item.string) {
        rec.title.textContent = item.title || "Section";
        rec.titleString = item.string;
        rec.titleRendered = false;
      }
      const noteUid = !item.collapsed && lastBoard ? sectionNoteUid(lastBoard, item.uid) : null;
      const note = noteUid ? lastBoard.items.get(noteUid) : null;
      if (rec.note) {
        if (note) {
          rec.note.style.display = "";
          rec.note.textContent = firstLine(note.string || "");
        } else rec.note.style.display = "none";
      }
    } else {
      if (isSticky(item)) paintStickyHeader(rec, item);
      else {
        if (rec.stickyBits) dropStickyHeader(rec);
        if (editing?.uid !== item.uid && !rec.renaming) setHeaderTitle(rec.header, item.type === "text" ? "" : String(rec.refTitle || item.title || "").slice(0, HEADER_TEXT_MAX));
        if (item.kind === "pdf" && editing?.uid !== item.uid && !rec.renaming) {
          const cover = pdfCoverOf(item);
          rec.pdfCover = cover;
          rec.header.textContent = String(cover.title || "PDF").slice(0, HEADER_TEXT_MAX);
        }
        if (item.kind === "highlight" && item.highlight && editing?.uid !== item.uid && !rec.renaming) {
          rec.header.textContent = firstLine(item.highlight.text || "").slice(0, HEADER_TEXT_MAX);
        }
        const posterTitle = posterTitleOf(item);
        if (posterTitle && editing?.uid !== item.uid && !rec.renaming) {
          rec.header.textContent = posterTitle.slice(0, HEADER_TEXT_MAX);
        }
        if (item.type === "text") rec.header.style.display = "none";
      }
      rec.header.classList.toggle("pxd-item__header--muted", item.kind === "board" && isUntitledBoard(item.title));
    }
    node.title = "";
    const announced = item.type === "section" ? (item.title || "Section") : String((item.kind === "pdf" && rec.pdfCover?.title) || rec.refTitle || item.title || "Untitled");
    node.setAttribute("aria-label", `${announced}, ${item.type}`);
    if (item.landmark || rec.landmarkEl) paintLandmarkMark(rec, item);
    if (isOwnLocked(item) || rec.lockMarkEl) paintLockMark(rec, item);
    if (trailBadgeMap.size || rec.trailBadge) paintTrailBadge(rec, item.uid);
    if (item.type !== "section") paintOutside(rec, item.uid);
    if (item.type === "section" ? (item.laneView || rec.laneEl) : (item.laneMark || rec.laneMarkEl)) paintLane(rec, item);
    if (item.type === "card" && (item.kind === "block" || item.kind === "page")) armLinkHover(rec, item);
    if (item.type === "card" && item.kind === "page") armPageCaret(rec);
  };

  // HEP-5: crisp corner lock badge on locked cards and sections.
  const paintLockMark = (rec, item) => {
    const locked = isOwnLocked(item);
    if (!locked) {
      if (rec.lockMarkEl) { rec.lockMarkEl.remove(); rec.lockMarkEl = null; }
      return;
    }
    if (!rec.lockMarkEl) {
      const mark = el("span", "pxd-lock-mark", rec.el);
      mark.setAttribute("title", "Locked");
      mark.setAttribute("aria-label", "Locked");
      const icon = el("span", "bp3-icon bp3-icon-lock", mark);
      icon.setAttribute("aria-hidden", "true");
      rec.lockMarkEl = mark;
    }
  };

  // PXD-11. A bound lane draws a divider and a "label count" header per band; a card in it carries its value as a
  // chip. Both exist only for bound lanes and are rebuilt only when their text changes.
  const paintLane = (rec, item) => {
    if (item.type === "section") {
      const bands = Array.isArray(item.laneView) && item.laneView.length ? item.laneView : null;
      if (!bands) {
        if (rec.laneEl) { rec.laneEl.remove(); rec.laneEl = null; rec.laneKey = null; }
        return;
      }
      const key = JSON.stringify(bands);
      if (rec.laneKey === key && rec.laneEl) return;
      if (!rec.laneEl) rec.laneEl = rec.el.querySelector?.(":scope > .pxd-lane-bands") || el("div", "pxd-lane-bands", rec.el);
      rec.laneEl.textContent = "";
      for (const band of bands) {
        const cell = el("div", band.none ? "pxd-lane-band pxd-lane-band--none" : "pxd-lane-band", rec.laneEl);
        const label = el("span", "pxd-lane-band__label", cell);
        label.textContent = `${band.label} ${band.n}`;
      }
      rec.laneKey = key;
      return;
    }
    const mark = item.laneMark;
    if (!mark) {
      if (rec.laneMarkEl) { rec.laneMarkEl.remove(); rec.laneMarkEl = null; }
      return;
    }
    if (!rec.laneMarkEl) rec.laneMarkEl = el("span", "pxd-lane-mark", rec.el);
    const chip = rec.laneMarkEl;
    chip.className = `pxd-lane-mark${mark.none ? " pxd-lane-mark--none" : ""}${mark.two ? " pxd-lane-mark--two" : ""}${mark.loose ? " pxd-lane-mark--loose" : ""}`;
    const text = mark.two ? `${mark.label} +1` : mark.label;
    if (chip.textContent !== text) chip.textContent = text;
    const tip = mark.loose
      ? `${mark.name}: ${mark.label} (no sub-lane for this value yet; Add sub-lanes in the lane menu)`
      : mark.two ? `${mark.name}: ${mark.label} (2 values; the first one sets the sub-lane)` : `${mark.name}: ${mark.label}`;
    if (chip.title !== tip) chip.title = tip;
  };

  // Created only for a real landmark or a real badge, so a board with neither adds no nodes.
  const paintLandmarkMark = (rec, item) => {
    if (!item.landmark) {
      if (rec.landmarkEl) { rec.landmarkEl.remove(); rec.landmarkEl = null; }
      return;
    }
    if (!rec.landmarkEl) rec.landmarkEl = el("span", "pxd-landmark", rec.el);
    const text = item.glyph || "";
    if (rec.landmarkEl.textContent !== text) rec.landmarkEl.textContent = text;
  };
  const paintTrailBadge = (rec, uid) => {
    const n = trailBadgeMap.get(uid);
    if (!n) {
      if (rec.trailBadge) { rec.trailBadge.remove(); rec.trailBadge = null; }
      return;
    }
    if (!rec.trailBadge) rec.trailBadge = el("span", "pxd-trail-badge", rec.el);
    const text = String(n);
    if (rec.trailBadge.textContent !== text) rec.trailBadge.textContent = text;
  };
  // Arrows that stayed on a parent board. One delegated hit on the root, no listener per card.
  const paintOutside = (rec, uid) => {
    const list = lastBoard?.outsides?.get(uid);
    if (!list?.length) {
      if (rec.outBadge) { rec.outBadge.remove(); rec.outBadge = null; }
      return;
    }
    if (!rec.outBadge) {
      rec.outBadge = el("span", "pxd-out", rec.el);
      rec.outBadge.setAttribute("role", "button");
    }
    const text = outsideBadgeText(list.length);
    if (rec.outBadge.textContent !== text) rec.outBadge.textContent = text;
    const tip = outsideTip(list);
    if (rec.outBadge.title !== tip) rec.outBadge.title = tip;
  };

  const shownRect = (uid, rect) => {
    if (!rect) return rect;
    const item = lastBoard?.items.get(uid);
    if (item?.kind !== "pdf") return rect;
    const capped = clampPdfCard(rect);
    if (capped.w === rect.w && capped.h === rect.h) return rect;
    return { ...rect, w: capped.w, h: capped.h };
  };
  const position = (rec, rect) => {
    const prev = rec.rect;
    rec.rect = rect;
    // Same rect while editing: leave the first-frame lock alone. A later rect write must not put it back.
    if (editing?.uid === rec.uid && prev && prev.x === rect.x && prev.y === rect.y && prev.w === rect.w && prev.h === rect.h) return;
    const shown = shownRect(rec.uid, rect);
    const item = lastBoard?.items.get(rec.uid);
    const baseH = item && revealing(item) ? revealHeight(item, shown.h) : shown.h;
    const nextH = rec.peekH > 0 ? rec.peekH : baseH;
    const firstPlace = rec.placedW == null || rec.placedH == null;
    const sizeChanged = firstPlace || rec.placedW !== shown.w || rec.placedH !== nextH;
    rec.placedW = shown.w;
    rec.placedH = nextH;
    rec.el.style.transform = `translate(${rect.x}px, ${rect.y}px)`;
    rec.el.style.width = `${shown.w}px`;
    if (rec.kidsAnim) void rec.el.offsetHeight;
    rec.el.style.height = `${nextH}px`;
    if (rec.kidsAnim) rec.kidsAnim = false;
    // Editing pins height !important so height:auto cannot grow the card. A resize rewrites that pin.
    if (editing?.uid === rec.uid && rec.el.classList?.contains("pxd-item--editing") && rec.el.style?.height && rec.el.style.setProperty) {
      rec.el.style.setProperty("height", rec.el.style.height, "important");
      // E3: the entry lock (min-height) follows a resize too, or a grip drag could not make the card shorter while editing.
      if (rec.el.style.minHeight) rec.el.style.minHeight = `${nextH}px`;
    }
    if (rec.shapeName) syncShape(rec, { type: "text", shape: rec.shapeName, w: rect.w, h: rect.h }, rect);
    if (sizeChanged) {
      const tableHost = tableHostOf(rec);
      if (tableHost && typeof tableHost.__pxdTableFit === "function") tableHost.__pxdTableFit({ w: shown.w, h: nextH });
      syncLoneImageMedia(rec);
    }
  };

  const bindTracked = (rec, node, type, fn) => {
    if (!node?.addEventListener || !fn) return;
    node.addEventListener(type, fn);
    if (!rec) return;
    if (!rec.rowOffs) rec.rowOffs = [];
    rec.rowOffs.push(() => node.removeEventListener(type, fn));
  };
  const dropRowOffs = (rec) => {
    const offs = rec?.rowOffs;
    if (!offs) return;
    rec.rowOffs = null;
    for (const off of offs) {
      try { off(); } catch { /* already off */ }
    }
  };
  const dropPeekListeners = (rec) => {
    try { rec?.peekOff?.(); } catch { /* already off */ }
    if (rec) rec.peekOff = null;
    dropRowOffs(rec);
  };

  const removeShell = (uid) => {
    const rec = shells.get(uid);
    if (!rec) return;
    if (pdfLiveUid === uid) endPdfInteract();
    if (pdfOpenUid === uid) pdfOpenUid = null;
    else {
      const gone = lastBoard?.items.get(uid);
      if (gone?.target?.uid && pdfOpenUid === gone.target.uid) pdfOpenUid = null;
      else if (pdfOpenUid && rec.el?.querySelector?.(`[data-pxd-embed="${pdfOpenUid}"]`)) pdfOpenUid = null;
    }
    if (selectedPrimary === uid) selectedPrimary = null;
    if (editing?.uid === uid) void exitEdit({ silent: true });
    dropPeekListeners(rec);
    dropPeek(rec);
    try { rec.focusOff?.(); } catch { /* already off */ }
    try { rec.pageCaretOff?.(); } catch { /* already off */ }
    dropEmbedPoster(rec.el);
    unmountRoots(rec);
    rec.el.remove();
    shells.delete(uid);
    mounted.delete(uid);
    // The item left the board: its session-only zoom-in goes with it.
    cardFocus.delete(uid);
    revealCards.delete(uid);
    refsOpen.delete(uid);
    if (hotRow?.card === uid) hotRow = null;
  };

  // Structural or partial sync from the model.
  let shellQueue = [];
  const placeShells = () => {
    if (typeof doc.createDocumentFragment !== "function") {
      for (const uid of lastBoard?.order || []) {
        const rec = shells.get(uid);
        if (!rec?.el) continue;
        const layer = rec.type === "section" ? sectionsLayer : itemsLayer;
        if (rec.el.parentElement !== layer || layer.lastChild !== rec.el) layer.append(rec.el);
      }
      return;
    }
    const sectionEls = [];
    const itemEls = [];
    for (const uid of lastBoard?.order || []) {
      const rec = shells.get(uid);
      if (!rec?.el) continue;
      (rec.type === "section" ? sectionEls : itemEls).push(rec.el);
    }
    sectionsHost.appendAll(sectionEls);
    itemsHost.appendAll(itemEls);
    sectionsHost.prune();
    itemsHost.prune();
  };
  // PhD main board: 1,512 shells and every edge stayed in the DOM (25k nodes), so each pan, zoom and marquee frame
  // paid style and layout for all of them. On a board past VIRTUAL_MIN items a shell is in the DOM only near the
  // view (the content cull rect), or while it is a section, selected, hovered, mounted, edited or focused. Its record
  // and element stay alive detached, so class and state writes still reach it.
  const VIRTUAL_MIN = CARD_REFS_MAX;
  const OPEN_NOW_MAX = 150;
  // Map zoom used to build all 150 priority shells in the go-live frame (~245 ms). One chunk is
  // this many shells. A frozen clock never expires PUMP_MS, so the cap is what ends the chunk.
  const OPEN_CHUNK = 30;
  // R6 F1b S5 (viewFirst): a big detail open builds this many shells, nearest the centre, in its first live frame.
  const VIEW_FIRST_NOW = 16;
  const viewFirstOn = () => { try { return speedOf().viewFirst !== false; } catch { return false; } };
  // Set by a viewFirst open: once the in-view shells exist, the rest of the queue takes background slices.
  let restInBg = false;
  const PUMP_MS = 12;
  // WS8: a background chunk (bgRun "shells") stops after 4 ms of builds, a frame chunk after 8 ms. Live sidebar-open had
  // one 161 ms bg:shells chunk: heavy shells (board previews, PDF covers) all inside the 12 ms check.
  const PUMP_BG_MS = 4;
  const PUMP_FRAME_MS = 8;
  // In-view shells still queued after the open pass, and who waits for them.
  let pendingView = null;
  const viewWaiters = [];
  const BULK_ATTACH = 64;
  // C1: while a settle slices its attach (the view sets this until its queue drains), every content pass attaches at
  // most one slice; attachLeft counts the wanted shells the last cull left detached.
  let attachSlice = null;
  let attachLeft = 0;
  let cullRect = null;
  let virtualOff = false; // the virtualShells kill switch, read once per sync
  const virtual = () => !virtualOff && (lastBoard?.items?.size || 0) > VIRTUAL_MIN;
  // C2. The overview tier of a big board is drawn on the view's underlay canvas (speed flag overviewCanvas): card
  // shells are neither built nor attached there. Sections stay DOM (keepAttached), and so do the selected, edited,
  // mounted and focused cards. With canvasPrebuild off the queue waits until the tier is left.
  let canvasOn = false;
  const canvasCards = () => canvasOn && virtual();
  // PXD-6 (speed flag canvasPrebuild): the queue builds on the canvas tier too, on the background budget and detached,
  // so the first zoom into the map band attaches shells instead of building them in 12 ms frame chunks (PhD main board
  // live: 62 of 137 in-view cards 6 s after the zoom; the next two map visits built the other ~1,450 in the background).
  const canvasPrebuild = () => { try { return speedOf().canvasPrebuild !== false; } catch { return false; } };
  // E2-1 (perf2): board cards stay real shells on the overview canvas tier, like sections: a click on one enters the
  // nested board there as it does on the DOM tiers (QA3: the canvas arm could not start a nested enter at overview).
  const keepOnCanvas = (item) => item?.type === "section" || (item?.type === "card" && item.kind === "board");
  const isAttached = (rec) => Boolean(rec?.el?.parentElement);
  const activeShellUid = () => {
    const active = doc.activeElement;
    if (!active || typeof active.closest !== "function") return null;
    return active.closest(".pxd-item[data-uid], .pxd-section[data-uid]")?.getAttribute?.("data-uid") || null;
  };
  // WS1: at detail zoom a big board lets far sections leave the DOM like cards (46 frames stayed attached miles away).
  // A board card's body is a thumbnail with no Roam root, so a mounted one may detach too (20 stayed at 107%).
  const sectionPinned = () => !virtual() || lod !== "detail";
  // W4: on the overview canvas tier a mounted body does not pin its shell. The canvas draws those cards; pinning them
  // kept 65 shells attached after a 1 s pan at 18% and redrew the whole canvas 8 times a second.
  const liveBody = (uid, rec) => mounted.has(uid) && !rec.refBoard && lastBoard?.items.get(uid)?.kind !== "board" && !canvasCards();
  const keepAttached = (uid, rec, active) => (rec.type === "section" && sectionPinned()) || uid === selectedPrimary || rec.hover
    || editing?.uid === uid || mindEdit?.card === uid || liveBody(uid, rec) || uid === active;
  // Detach box. W4: a pan back and forth at map zoom re-attached the shells it had just passed with a 1.25x box; the
  // cull keeps 1.8x while few shells are attached (FAR_WIDE_MAX). detachFar, the trim before a tier flip, stays tight.
  const FAR_WIDE_MAX = 450;
  let attachedSeen = 0;
  const farRect = (wide = false) => {
    if (!cullRect) return null;
    const m = wide && attachedSeen <= FAR_WIDE_MAX ? 0.4 : 0.125;
    return { x: cullRect.x - cullRect.w * m, y: cullRect.y - cullRect.h * m, w: cullRect.w * (1 + 2 * m), h: cullRect.h * (1 + 2 * m) };
  };
  const nearView = (uid, rect = cullRect) => {
    if (canvasCards() && !keepOnCanvas(lastBoard?.items.get(uid))) return false;
    if (!rect) return true;
    const r = drawnRect(uid, lastRects?.get(uid));
    return !r || rectsIntersect(r, rect);
  };
  let orderIndexOf = null;
  let orderIndex = new Map();
  const indexOfUid = (uid) => {
    const order = lastBoard?.order || [];
    if (orderIndexOf !== order) {
      orderIndexOf = order;
      orderIndex = new Map(order.map((u, i) => [u, i]));
    }
    return orderIndex.get(uid) ?? order.length;
  };
  const layerOf = (rec) => (rec.type === "section" ? sectionsLayer : itemsLayer);
  // R4 (bucketLayers): on a big board the layers hold their shells in buckets (buckets.js), so a shell attached or
  // detached mid-list restyles its bucket, not every later shell.
  const bucketsOn = () => {
    if (!virtual()) return false;
    try { return speedOf().bucketLayers !== false; } catch { return false; }
  };
  const sectionsHost = createBucketHost(sectionsLayer, { doc, on: bucketsOn });
  const itemsHost = createBucketHost(itemsLayer, { doc, on: bucketsOn });
  const hostOf = (rec) => (rec.type === "section" ? sectionsHost : itemsHost);
  // A shell skipped by a sync while detached: paint it now, before it shows.
  const freshen = (rec) => {
    if (!rec?.stalePaint) return;
    rec.stalePaint = false;
    const item = lastBoard?.items.get(rec.uid);
    if (!item) return;
    noteRender(rec.uid);
    paintShell(rec, item);
    const rect = lastRects?.get(rec.uid);
    rec.el.style.display = rect ? "" : "none";
    if (rect) position(rec, rect);
    if (badgesOn()) renderBadges(rec);
  };
  // One shell into its layer at its board-order place.
  const attachShell = (rec) => {
    if (!rec?.el || isAttached(rec)) return;
    freshen(rec);
    const host = hostOf(rec);
    const order = lastBoard?.order || [];
    let before = null;
    for (let j = indexOfUid(rec.uid) + 1; j < order.length; j += 1) {
      const next = shells.get(order[j]);
      if (next?.el && host.has(next.el)) { before = next.el; break; }
    }
    host.insertBefore(rec.el, before);
  };
  // Every wanted shell in board order in one pass; shells no longer wanted leave the DOM.
  const placeVirtual = (extra = null) => {
    const active = activeShellUid();
    const frag = typeof doc.createDocumentFragment === "function";
    const sectionEls = [];
    const itemEls = [];
    let placed = 0;
    for (const uid of lastBoard?.order || []) {
      const rec = shells.get(uid);
      if (!rec?.el) continue;
      if (extra?.has(rec) || keepAttached(uid, rec, active) || nearView(uid)) {
        freshen(rec);
        placed += 1;
        if (frag) (rec.type === "section" ? sectionEls : itemEls).push(rec.el);
        else layerOf(rec).append(rec.el);
      } else if (isAttached(rec)) { rec.el.remove(); noteCanvasDetach(); }
    }
    attachedSeen = placed;
    sectionsHost.appendAll(sectionEls);
    itemsHost.appendAll(itemEls);
    sectionsHost.prune();
    itemsHost.prune();
  };
  // reveal: attach only (a gesture frame), at most `budget` shells and about `ms` of attach work, nearest the rect's
  // centre first.
  const cullShells = (rect, { reveal = false, budget = Infinity, ms = Infinity } = {}) => {
    const t0 = ms < Infinity ? now() : 0;
    if (rect) cullRect = rect;
    attachLeft = 0;
    if (!virtual() || !cullRect) return [];
    const active = activeShellUid();
    let add = [];
    // Detaching uses a wider box than attaching, so shells on the border do not flip in and out on every settle.
    const far = farRect(true);
    let removed = 0;
    let staying = 0;
    for (const [uid, rec] of shells) {
      if (!rec.el) continue;
      const on = isAttached(rec);
      const want = keepAttached(uid, rec, active) || nearView(uid, on ? far : cullRect);
      if (want && !on) add.push(rec);
      else if (!want && on && !reveal) { rec.el.remove(); removed += 1; }
      else if (on) staying += 1;
    }
    attachedSeen = staying + add.length;
    // E2 (perf2): on the overview canvas tier a detached card is a box on the canvas. The canvas was drawn while
    // these shells were still attached (the tier flips in the camera frame, the detach is the settle's content
    // pass), so they showed nothing until the next redraw: draw it again in this task, before the frame paints.
    if (removed) noteCanvasDetach();
    if (!add.length) return add;
    const wanted = add.length;
    if (add.length > budget) {
      const cx = cullRect.x + cullRect.w / 2;
      const cy = cullRect.y + cullRect.h / 2;
      // Selected, hovered, editing and focused cards go first, then nearest the centre.
      const dist = (rec) => {
        if (keepAttached(rec.uid, rec, active)) return -1;
        const r = drawnRect(rec.uid, lastRects?.get(rec.uid));
        return r ? (r.x + r.w / 2 - cx) ** 2 + (r.y + r.h / 2 - cy) ** 2 : Infinity;
      };
      add = add.map((rec) => [rec, dist(rec)]).sort((a, b) => a[1] - b[1]).slice(0, budget).map(([rec]) => rec);
    }
    if (add.length > BULK_ATTACH) attachMany(new Set(add));
    else {
      add.sort((a, b) => indexOfUid(a.uid) - indexOfUid(b.uid));
      let n = 0;
      for (const rec of add) {
        attachShell(rec);
        n += 1;
        // A gesture frame stops once its slice of time is spent; the next frame takes the rest.
        if (t0 && n % 8 === 0 && now() - t0 > ms) { add.length = n; break; }
      }
    }
    attachLeft = wanted - add.length;
    return add;
  };
  // Many shells at once: one backward walk of the board order inserts each before the next attached shell of its
  // layer. Attached shells are not moved (re-appending them all was ~2,000 DOM mutations per settle at map zoom).
  const attachMany = (set) => {
    const order = lastBoard?.order || [];
    const next = new Map([[sectionsHost, null], [itemsHost, null]]);
    for (let i = order.length - 1; i >= 0; i -= 1) {
      const rec = shells.get(order[i]);
      if (!rec?.el) continue;
      const host = hostOf(rec);
      if (set.has(rec) && !isAttached(rec)) {
        freshen(rec);
        host.insertBefore(rec.el, next.get(host));
      }
      if (host.has(rec.el)) next.set(host, rec.el);
    }
    for (const rec of set) if (!isAttached(rec)) hostOf(rec).append(rec.el);
  };
  // The cover is the map-zoom stand-in for shells still queued. Opening at detail, or with overviewFast
  // off, does not paint it. Once an overview-fast open has painted it, a zoom into detail keeps it until
  // the queue is empty.
  const overviewFastOn = () => {
    try { return lod !== "detail" && speedOf().overviewFast !== false; } catch { return false; }
  };
  let coverHeld = false;
  const noteOverviewQueue = () => {
    if (shellQueue.length && overviewFastOn()) coverHeld = true;
    if (!overviewFastOn() && !coverHeld) return;
    if (!shellQueue.length) coverHeld = false;
    try { onOverviewQueue?.(); } catch { /* the view paints the cover */ }
  };
  const noteShells = (info) => { try { onShells?.(info); } catch { /* edges follow the shells */ } };
  // E2 (perf2): on the overview canvas tier a detached card is only a box on the canvas, and the canvas was drawn
  // while it was still attached (the tier flips in the camera frame; the settle's cull and the content unmounts
  // detach later). Redraw once per task, in that task, so the frame never paints a card that is in neither.
  let canvasDetachPending = false;
  const noteCanvasDetach = () => {
    if (canvasDetachPending || !canvasCards()) return;
    canvasDetachPending = true;
    queueMicrotask(() => {
      canvasDetachPending = false;
      if (canvasCards()) { try { onOverviewQueue?.(); } catch { /* the view paints the canvas */ } }
    });
  };
  // A wheel, drag-pan, or pinch burst. The view sets this for the whole burst, including the event
  // that opens it. Building or attaching here is the long frame the burst exists to avoid.
  let shellsHeld = false;
  const holdShells = (on) => {
    const next = Boolean(on);
    if (next === shellsHeld) return;
    shellsHeld = next;
    if (shellsHeld) {
      stopShellBg();
      return;
    }
    if (shellsLive) armShellPump();
  };
  // At most `limit` shells and about PUMP_MS. A priority chunk also stops when the priority prefix is gone,
  // so the far cards stay on the background budget. Returns true when the queue is empty.
  // While a burst holds shells, the chunk does nothing and the queue stays for the settle.
  let placeLater = false;
  const pumpChunk = ({ limit = 40, priority = false } = {}) => {
    const onCanvas = canvasCards();
    if (shellsHeld || (onCanvas && !canvasPrebuild())) return false;
    // Cover the queue before this chunk's shells exist. The matching call after the writes only hides an empty queue.
    // On the canvas tier the canvas draws the queued cards already, and a detached build changes nothing on it.
    if (shellQueue.length && !onCanvas) noteOverviewQueue();
    const t0 = now();
    const built = [];
    let taken = 0;
    // W7 Z1-4 (hzBudget): a frame chunk follows the display's frame (2 ms at 240 Hz); the bg chunk stays.
    const budgetMs = Math.min(PUMP_MS, priority ? frameSliceMs(PUMP_FRAME_MS) : PUMP_BG_MS);
    while (shellQueue.length && taken < limit && (taken === 0 || now() - t0 < budgetMs)) {
      if (priority && priorityLeft <= 0) break;
      const uid = shellQueue.shift();
      taken += 1;
      if (priority && priorityLeft > 0) priorityLeft -= 1;
      pendingView?.delete(uid);
      const item = lastBoard?.items.get(uid);
      if (!item || shells.has(uid)) continue;
      const rec = buildShell(item);
      const rect = lastRects?.get(uid);
      rec.el.style.display = rect ? "" : "none";
      noteRender(uid);
      paintShell(rec, item);
      if (rect) position(rec, rect);
      built.push(rec);
    }
    let attached = 0;
    if (virtual()) {
      // Shells off to the side stay detached: re-appending every shell per chunk moved 1,500 nodes 38 times.
      const active = activeShellUid();
      for (const rec of built) {
        if (keepAttached(rec.uid, rec, active) || nearView(rec.uid)) {
          attachShell(rec);
          attached += 1;
        }
      }
      if (built.length && lastContent) {
        for (const rec of built) {
          if (!isAttached(rec)) continue;
          paintOneOffscreen(rec.uid, rec, lastContent.visibleRect);
          if (lod === "detail" && rec.type === "card" && !mounted.has(rec.uid)) {
            paintCardPreview(rec, lastBoard?.items.get(rec.uid));
          }
        }
      }
    } else {
      // WS12: only this chunk's shells go in, each at its board-order place, and only they take an offscreen size.
      // placeShells re-appended every shell and paintOffscreen walked every shell on each chunk (dev343
      // open/sidebar-open: one bg:shells chunk of 138-163 ms).
      // A shell adopted from the snapshot is already in the layer, maybe out of board order: one full place puts it
      // right once the queue is empty.
      for (const rec of built) {
        if (isAttached(rec)) placeLater = true;
        else { attachShell(rec); attached += 1; }
      }
      if (placeLater && !shellQueue.length) {
        placeLater = false;
        placeShells();
      }
      // A shell built after the open pass still needs its offscreen size. The next gesture must not be the first paint.
      if (built.length && lastContent) for (const rec of built) paintOneOffscreen(rec.uid, rec, lastContent.visibleRect);
    }
    if (pendingView && !pendingView.size) viewBuilt();
    if (!shellQueue.length) { if (onCanvas) coverHeld = false; else noteOverviewQueue(); }
    if (built.length) noteShells({ built: built.length, attached, priorityLeft, queued: shellQueue.length });
    return shellQueue.length === 0;
  };
  const pumpShells = () => {
    if (shellsHeld || canvasCards()) return;
    if (pumpChunk()) return;
    if (shellQueue.length && timers?.frame) timers.frame(pumpShells, "shells");
  };
  // The rAF pump ran on nearly every frame from first paint until live (~1 s of main-thread time on top of
  // the 25% budget). At map or overview, with overviewFast, priority shells finish a chunk per frame and the
  // rest share that budget. Detail zoom and overviewFast off still use frames: live waits on them.
  let shellBg = null;
  let priorityFrame = null;
  let shellsLive = true;
  // How many leading queue entries are priority shells (nearest, plus sections) still to build.
  let priorityLeft = 0;
  const stopPriorityFrame = () => {
    priorityFrame?.();
    priorityFrame = null;
  };
  const stopShellBg = () => {
    shellBg?.();
    shellBg = null;
    stopPriorityFrame();
  };
  // R4 (adaptiveSlices): the hand-back from the overview canvas built 30 map shells per frame in one foreground task
  // each (QA5 C at 0.3: a 551 ms freeze, browser work on the attached shells). Its chunks start at HANDBACK_CHUNK, halve
  // after a long frame and double after a short one, up to OPEN_CHUNK. The open keeps OPEN_CHUNK.
  const HANDBACK_CHUNK = 12;
  let priorityLimit = OPEN_CHUNK;
  let priorityAt = 0;
  const pumpPriorityFrame = () => {
    priorityFrame = null;
    if (!shellsLive || shellsHeld || canvasCards()) return;
    if (priorityLimit < OPEN_CHUNK || priorityAt) {
      const gap = priorityAt ? now() - priorityAt : 0;
      if (gap > 50) priorityLimit = Math.max(HANDBACK_CHUNK, Math.floor(priorityLimit / 2));
      else if (gap && gap < 24) priorityLimit = Math.min(OPEN_CHUNK, priorityLimit * 2);
    }
    pumpChunk({ limit: priorityLimit, priority: true });
    priorityAt = priorityLimit < OPEN_CHUNK || priorityAt ? now() : 0;
    if (priorityLeft <= 0 || !shellQueue.length) { priorityLimit = OPEN_CHUNK; priorityAt = 0; }
    if (!shellsLive || shellsHeld) return;
    if (priorityLeft > 0 && shellQueue.length && timers?.frame) {
      priorityFrame = timers.frame(pumpPriorityFrame, "shells");
      return;
    }
    armShellPump();
  };
  const armShellPump = () => {
    if (!shellsLive || shellsHeld) return;
    if (canvasCards()) {
      stopShellBg();
      if (canvasPrebuild() && shellQueue.length && typeof timers?.bgRun === "function") shellBg = timers.bgRun(() => pumpChunk(), { label: "shells", partMs: 4 });
      return;
    }
    stopShellBg();
    if (!shellQueue.length) return;
    if (priorityLeft > 0 && timers?.frame) {
      priorityFrame = timers.frame(pumpPriorityFrame, "shells");
      return;
    }
    let fast = false;
    try { fast = lod !== "detail" && speedOf().overviewFast !== false && typeof timers?.bgRun === "function"; } catch { fast = false; }
    // R6 F1b S5: after a viewFirst open's in-view shells, the off-screen rest waits for the background budget too.
    if (!fast && restInBg && !pendingView && typeof timers?.bgRun === "function") fast = true;
    if (fast) {
      shellBg = timers.bgRun(() => pumpChunk(), { label: "shells", partMs: 4 });
      return;
    }
    if (timers?.frame) timers.frame(pumpShells, "shells");
  };
  // Park cancels the priority rAF. Resume turns the flag back on and lets the next sync arm the pump.
  const pauseShells = () => {
    shellsLive = false;
    stopShellBg();
  };
  const resumeShells = () => { shellsLive = true; };
  // A zoom into detail used to keep pumping open-time distance order, so the new view stayed empty
  // behind the priority tail. Cards inside the new view go to the front of the queue.
  const promoteQueue = (viewRect, { nearest = false } = {}) => {
    if (!viewRect || !shellQueue.length || !lastRects) return;
    const inside = [];
    const outside = [];
    for (const uid of shellQueue) {
      const rect = lastRects.get(uid);
      if (rect && rectsIntersect(rect, viewRect)) inside.push(uid);
      else outside.push(uid);
    }
    if (!inside.length) return;
    if (nearest) {
      const cx = viewRect.x + viewRect.w / 2;
      const cy = viewRect.y + viewRect.h / 2;
      const dist = (uid) => {
        const r = lastRects.get(uid);
        return (r.x + r.w / 2 - cx) ** 2 + (r.y + r.h / 2 - cy) ** 2;
      };
      inside.sort((a, b) => dist(a) - dist(b));
    }
    shellQueue = inside.concat(outside);
    priorityLeft = inside.length;
    if (nearest) {
      let adaptive = true;
      try { adaptive = speedOf().adaptiveSlices !== false; } catch { adaptive = true; }
      priorityLimit = adaptive ? HANDBACK_CHUNK : OPEN_CHUNK;
      priorityAt = 0;
    }
    armShellPump();
    noteOverviewQueue();
  };
  const viewBuilt = () => {
    pendingView = null;
    for (const fn of viewWaiters.splice(0)) { try { fn(); } catch { /* the owner's hook */ } }
  };
  // A click or hover at map zoom lands on a card whose shell is still queued. Build that one now and
  // attach it, so input hits a real item. The rest of the queue stays for the pump.
  const ensureShell = (uid) => {
    const have = shells.get(uid)?.el;
    if (have) return have;
    // A burst hit-test (the wheel's empty-canvas promote, a hover) must not build the card under the pointer.
    if (shellsHeld) return null;
    const item = lastBoard?.items.get(uid);
    if (!item || disposed) return null;
    const at = shellQueue.indexOf(uid);
    if (at >= 0) {
      shellQueue.splice(at, 1);
      if (at < priorityLeft) priorityLeft -= 1;
    }
    pendingView?.delete(uid);
    if (pendingView && !pendingView.size) viewBuilt();
    noteOverviewQueue();
    const rec = buildShell(item);
    const rect = lastRects?.get(uid);
    rec.el.style.display = rect ? "" : "none";
    noteRender(uid);
    paintShell(rec, item);
    if (rect) position(rec, rect);
    if (badgesOn()) renderBadges(rec);
    attachShell(rec);
    noteShells();
    return rec.el;
  };
  let lastHighlightKeys = new Map();
  const highlightKeyOf = (item) => {
    let hl = "";
    try { hl = JSON.stringify(item.highlight ?? null); } catch { hl = ""; }
    return `${item.string ?? ""}\u0000${item.color ?? ""}\u0000${item.target?.uid ?? ""}\u0000${item.parentUid ?? ""}\u0000${hl}`;
  };
  // view: a screen around the camera (which shells to build first, which bodies are offscreen). attachView: the tighter
  // rect a big board's shells attach within.
  // SW5-D: true while a sync built shells during a burst and left the full placement to the next one.
  let shellsUnplaced = false;
  // The board order at the last placement, copied: a structural edit may reorder the same board object in place.
  let placedOrder = null;
  let placedBoard = "";
  // prev and next hold the same uids in the same order once `fresh` (built this sync) and uids gone from the board
  // are left out: the shells already placed are still in board order, so only the fresh ones need a place.
  const sameOrderBut = (prev, next, fresh, items) => {
    if (!Array.isArray(prev) || !Array.isArray(next)) return false;
    let i = 0;
    let j = 0;
    for (;;) {
      while (i < prev.length && (fresh.has(prev[i]) || !items.has(prev[i]))) i += 1;
      while (j < next.length && fresh.has(next[j])) j += 1;
      if (i >= prev.length || j >= next.length) return i >= prev.length && j >= next.length;
      if (prev[i] !== next[j]) return false;
      i += 1;
      j += 1;
    }
  };
  // SW5-D: shells built by a sync go in at their board-order place, a run of neighbours as one fragment, and no
  // placed shell moves. placeShells / placeVirtual re-appended every placed shell for one new card (api-create-50:
  // 50 creates, each moving the whole attached layer). A big board attaches only the fresh shells near the view.
  const insertFresh = (recs) => {
    const virt = virtual();
    const active = virt ? activeShellUid() : null;
    const batch = new Set();
    for (const rec of recs) {
      if (!rec?.el || isAttached(rec)) continue;
      if (virt && !(keepAttached(rec.uid, rec, active) || nearView(rec.uid))) continue;
      batch.add(rec);
    }
    if (!batch.size) return 0;
    const order = lastBoard?.order || [];
    const next = new Map([[sectionsHost, null], [itemsHost, null]]);
    // Walking back: each run is the fresh shells between two placed shells of one layer, newest first.
    const runs = [];
    let run = null;
    for (let i = order.length - 1; i >= 0; i -= 1) {
      const rec = shells.get(order[i]);
      if (!rec?.el) continue;
      const host = hostOf(rec);
      if (batch.has(rec)) {
        const before = next.get(host);
        if (!run || run.host !== host || run.before !== before) {
          run = { host, before, els: [] };
          runs.push(run);
        }
        run.els.push(rec.el);
        continue;
      }
      if (host.has(rec.el)) next.set(host, rec.el);
    }
    const frag = typeof doc.createDocumentFragment === "function";
    for (let k = runs.length - 1; k >= 0; k -= 1) {
      const { host, before, els } = runs[k];
      els.reverse();
      if (!before) { host.appendAll(els); continue; }
      if (frag && els.length > 1) {
        const f = doc.createDocumentFragment();
        f.append(...els);
        host.insertBefore(f, before);
      } else {
        for (const el of els) host.insertBefore(el, before);
      }
    }
    if (virt) attachedSeen += batch.size;
    return batch.size;
  };
  // The fast path holds when the board is the same, the placed shells keep their order, no fresh shell was adopted
  // already attached (a snapshot shell may sit out of order), and on a small board every other shell is in the DOM.
  const freshOnly = (freshRecs, board) => {
    if (!freshRecs.length || shellsUnplaced || placeLater || !placedOrder || !placedBoard || placedBoard !== board?.uid) return false;
    if (freshRecs.some(isAttached)) return false;
    const fresh = new Set(freshRecs.map((rec) => rec.uid));
    if (!sameOrderBut(placedOrder, board.order, fresh, board.items)) return false;
    if (!virtual()) for (const [uid, rec] of shells) if (!fresh.has(uid) && rec.el && !isAttached(rec)) return false;
    return true;
  };
  const sync = ({ board, rects, dirty: changed = null, structural = false, view = null, attachView = null }) => {
    const prevBoardUid = lastBoard?.uid || "";
    const prevChips = lastBoard?.chips || [];
    sourcePass += 1;
    pageKids = new Map();
    try { virtualOff = speedOf().virtualShells === false; } catch { virtualOff = false; }
    lastBoard = board;
    if (prevBoardUid && board?.uid && prevBoardUid !== board.uid) {
      linkedMemo.clear();
      refsOpen.clear();
      cardFocus.clear();
      revealCards.clear();
      hotRow = null;
      closeCardPeek();
    }
    lastRects = rects;
    coverShift = null;
    if (structural || (changed != null && (changed.size ?? changed.length ?? 1) > 0)) linkedEpoch += 1;
    // A highlight card placed, removed or changed moves its PDF's page chips and count, though the PDF card itself did not change.
    // WS1: a structural edit that leaves every highlight as it was (a note card added or deleted, an edge) dirties no PDF.
    const hlKeys = new Map();
    // WS8: PDF cards drawn smaller than their stored rect (clampPdfCard), so hasOpenPdfReader() answers without a loop.
    let clampKey = "";
    for (const [uid, item] of board?.items || []) {
      if (item?.kind === "highlight") hlKeys.set(uid, highlightKeyOf(item));
      else if (item?.kind === "pdf") {
        const r = rects?.get?.(uid);
        if (r && (Number(r.w) > PDF_CARD_MAX || Number(r.h) > PDF_CARD_MAX)) clampKey += `${uid}:${r.w}x${r.h};`;
      }
    }
    pdfClampKey = clampKey;
    let hlChanged = hlKeys.size !== lastHighlightKeys.size;
    if (!hlChanged) for (const [uid, key] of hlKeys) if (lastHighlightKeys.get(uid) !== key) { hlChanged = true; break; }
    lastHighlightKeys = hlKeys;
    let dirty = changed;
    if (dirty != null) {
      let touched = hlChanged;
      if (!touched) for (const uid of dirty) if (board.items.get(uid)?.kind === "highlight") { touched = true; break; }
      if (touched) {
        dirty = new Set(dirty);
        for (const [uid, item] of board.items) if (item.kind === "pdf") dirty.add(uid);
      }
    }
    syncBoardHighlighter(doc, boardRoot());
    // A queue still open is the defer path again. A full sync used to clear it and build
    // every missing shell in this frame (an edit, a drop, undo, a pull-watch reseed).
    for (const uid of [...shells.keys()]) if (!board.items.has(uid)) removeShell(uid);
    if (shellQueue.length) {
      const next = [];
      let pri = 0;
      const priLimit = priorityLeft;
      for (let i = 0; i < shellQueue.length; i += 1) {
        if (!board.items.has(shellQueue[i])) continue;
        next.push(shellQueue[i]);
        if (i < priLimit) pri += 1;
      }
      shellQueue = next;
      priorityLeft = pri;
    }
    // Shells already exist and some are still queued: build the dirty uid only.
    // The first open still fills `defer` below, while shells.size is 0.
    const holdQueue = shells.size > 0 && shellQueue.length > 0;
    let orderChanged = structural;
    let defer = null;
    if (!shells.size && board.order.length > 80 && typeof timers?.frame === "function" && canvasCards()) {
      // C2: sections now (and a selected card), every other shell waits for the tier to change, nearest first.
      const now = [];
      const later = [];
      for (const uid of board.order) {
        const item = board.items.get(uid);
        if (keepOnCanvas(item) || uid === selectedPrimary) now.push(uid);
        else later.push(uid);
      }
      if (view) {
        const cx = view.x + view.w / 2;
        const cy = view.y + view.h / 2;
        const dist = (uid) => {
          const r = rects.get(uid);
          return r ? (r.x + r.w / 2 - cx) ** 2 + (r.y + r.h / 2 - cy) ** 2 : Infinity;
        };
        later.sort((a, b) => dist(a) - dist(b));
      }
      priorityLeft = 0;
      pendingView = null;
      if (later.length) defer = new Set(later);
    } else if (!shells.size && board.order.length > 80 && typeof timers?.frame === "function") {
      const now = [];
      const later = [];
      for (const uid of board.order) {
        const rect = rects.get(uid);
        if (view && rect && rectsIntersect(rect, view)) now.push(uid);
        else later.push(uid);
      }
      // R6 F1b S5: the first handful below is not in view; viewFirst splits only cards the camera sees.
      const sawView = now.length > 0;
      // A camera over empty space used to build every shell in this frame.
      if (!now.length && view) {
        const cx = view.x + view.w / 2;
        const cy = view.y + view.h / 2;
        const dist = (uid) => {
          const r = rects.get(uid);
          return r ? (r.x + r.w / 2 - cx) ** 2 + (r.y + r.h / 2 - cy) ** 2 : Infinity;
        };
        later.sort((a, b) => dist(a) - dist(b));
      }
      if (!now.length) now.push(...later.splice(0, 24));
      // PhD main board at map zoom: all 1,558 items were in view. Detail zoom and overviewFast off build the
      // OPEN_NOW_MAX nearest now and wait for the rest (3.30.0). Map or overview with overviewFast builds one
      // OPEN_CHUNK now, including in-view sections, and does not wait: the next chunks are frames, then the budget.
      let fast = false;
      try { fast = lod !== "detail" && speedOf().overviewFast !== false; } catch { fast = false; }
      const viewOpen = !fast && view && sawView && now.length > VIEW_FIRST_NOW && viewFirstOn();
      restInBg = Boolean(viewOpen);
      if (view && ((fast && now.length > OPEN_CHUNK) || now.length > OPEN_NOW_MAX || viewOpen)) {
        const cx = view.x + view.w / 2;
        const cy = view.y + view.h / 2;
        const dist = (uid) => {
          const r = rects.get(uid);
          return r ? (r.x + r.w / 2 - cx) ** 2 + (r.y + r.h / 2 - cy) ** 2 : Infinity;
        };
        const ranked = now.slice().sort((a, b) => dist(a) - dist(b));
        const sections = [];
        const cards = [];
        for (const uid of ranked) (board.items.get(uid)?.type === "section" ? sections : cards).push(uid);
        if (fast) {
          const priority = [...sections, ...cards.slice(0, OPEN_NOW_MAX)];
          const first = new Set(priority.slice(0, OPEN_CHUNK));
          const restPriority = priority.filter((uid) => !first.has(uid));
          const restSet = new Set(restPriority);
          priorityLeft = restPriority.length;
          now.length = 0;
          for (const uid of board.order) if (first.has(uid)) now.push(uid);
          const tail = [...restPriority, ...ranked.filter((uid) => !first.has(uid) && !restSet.has(uid))];
          later.unshift(...tail);
        } else if (viewOpen) {
          // R6 F1b S5: the VIEW_FIRST_NOW cards nearest the centre now, every other in-view card in priority frames
          // of PUMP_FRAME_MS, nearest first; live (and the snapshot) still waits for all of them. Up to 150 shells in
          // one frame, and every other extension's observer of the cards added, was the 276 ms go-live frame of the
          // crumb back to a cold PhD main board.
          const keep = new Set(ranked.slice(0, VIEW_FIRST_NOW));
          const rest = ranked.slice(VIEW_FIRST_NOW);
          now.length = 0;
          for (const uid of board.order) if (keep.has(uid)) now.push(uid);
          pendingView = new Set(rest);
          priorityLeft = rest.length;
          later.unshift(...rest);
        } else {
          // 3.30.0: the nearest OPEN_NOW_MAX, sections included only when they are that near. Live waits.
          const keep = new Set(ranked.slice(0, OPEN_NOW_MAX));
          const rest = ranked.slice(OPEN_NOW_MAX);
          now.length = 0;
          for (const uid of board.order) if (keep.has(uid)) now.push(uid);
          pendingView = new Set(rest);
          later.unshift(...rest);
        }
      }
      if (now.length && later.length) defer = new Set(later);
    }
    if (defer?.size) {
      shellQueue = [...defer];
      // Paint the stand-in boxes before this frame's shells. A colour read after those writes forced layout.
      noteOverviewQueue();
    }
    const held = holdQueue ? new Set(shellQueue) : null;
    const freshRecs = [];
    for (const uid of board.order) {
      if (defer?.has(uid)) continue;
      if (held?.has(uid)) {
        if (dirty?.has(uid)) {
          ensureShell(uid);
          held.delete(uid);
        }
        continue;
      }
      // A card that appeared while the queue is open joins the queue. Building it here built every missing shell.
      if (held && !shells.has(uid) && !dirty?.has(uid)) {
        shellQueue.push(uid);
        held.add(uid);
        continue;
      }
      const item = board.items.get(uid);
      let rec = shells.get(uid);
      const fresh = !rec;
      if (!rec) { rec = buildShell(item); orderChanged = true; freshRecs.push(rec); }
      const rect = rects.get(uid);
      rec.el.style.display = rect ? "" : "none";
      if (fresh || !dirty || dirty.has(uid)) {
        // A detached shell on a big board is painted when it attaches (a full sync painted all 1,558 shells of the
        // PhD main board, 0.36 s, though ~100 were in the DOM).
        if (!fresh && virtual() && !isAttached(rec) && editing?.uid !== uid && !mounted.has(uid)) {
          rec.stalePaint = true;
          if (rect) position(rec, rect);
          continue;
        }
        // Roam owns the open editor. A pull-watch echo of its text must not repaint this card or remount it.
        if (!fresh && editing?.uid === uid) {
          if (rect && (!rec.rect || rec.rect.x !== rect.x || rec.rect.y !== rect.y || rec.rect.w !== rect.w || rec.rect.h !== rect.h)) position(rec, rect);
          // UX3 A5: Shift+Enter in a card turns its children on while the editor is open. kidsoff hides the editor's
          // child outline, so the new child row would stay invisible until Escape.
          if (isKidsCard(item) && rec.kidsOn !== Boolean(item.kids)) {
            rec.kidsOn = Boolean(item.kids);
            rec.el.classList.toggle("pxd-item--kids", rec.kidsOn);
            rec.el.classList.toggle("pxd-item--kidsoff", !rec.kidsOn);
          }
        } else {
          noteRender(uid);
          paintShell(rec, item);
          if (rect) position(rec, rect);
          const key = contentKeyFor(item, rec.stickyLive);
          if (rec.mind && item.mind && rec.contentKey === key) paintMind(rec, item);
          if (rec.contentKey !== null && rec.contentKey !== key && editing?.uid !== uid) {
            if (quieted) {
              // R5 E1: while another card is being edited (quieted), scheduleContent is held; keep the visible
              // DOM in place and let quiet(false) cleanly remount on exit instead of blanking the card to bare.
              if (rec.type === "card" && !rec.frozen?.length) rec.frozen = directChildren(rec.body);
              rec.contentKey = null;
              mounted.delete(uid);
              contentSched?.drop(uid);
              rec.titleRendered = false;
            } else {
              // content changed under a mounted shell → remount on the next content pass
              dropRowOffs(rec);
              unmountRoots(rec);
              clearBody(rec);
              rec.contentKey = null;
              mounted.delete(uid);
              contentSched?.drop(uid);
              rec.titleRendered = false;
              if (rec.type === "card") { rec.bare = true; rec.el.classList.add("pxd-item--bare"); }
            }
          }
          if (badgesOn()) renderBadges(rec);
        }
      } else if (rect && (!rec.rect || rec.rect.x !== rect.x || rec.rect.y !== rect.y || rec.rect.w !== rect.w || rec.rect.h !== rect.h)) {
        position(rec, rect);
      }
    }
    if (orderChanged) {
      if (attachView || view) cullRect = attachView || view;
      // A sync during a burst used to place every near shell in that frame. The settle cull does it.
      if (shellsHeld) shellsUnplaced = true;
      else {
        if (freshOnly(freshRecs, board)) insertFresh(freshRecs);
        else {
          shellsUnplaced = false;
          if (virtual()) placeVirtual();
          else placeShells();
        }
        placedOrder = board.order.slice();
        placedBoard = board.uid || "";
      }
    }
    if (defer?.size) armShellPump();
    if (pendingView) {
      for (const uid of [...pendingView]) if (shells.has(uid) || !board.items.has(uid)) pendingView.delete(uid);
      if (!pendingView.size) viewBuilt();
    }
    if (shellQueue.length) noteOverviewQueue();
    if (shellQueue.length && shellsLive && !shellBg && !priorityFrame) armShellPump();
    const chips = board?.chips || [];
    if (chips.length !== prevChips.length || chips.some((n, i) => n !== prevChips[i])) {
      renderAllBadges();
    }
  };


  // ---------------------------------------------------------------- CH-1/CH-3: children badge and peek
  let peek = null; // { node, rec, off }
  let peekTimer = null;
  let peekLeave = null;
  const peekRoot = () => itemsLayer?.closest?.(".pxd-root") || null;
  const closePeek = () => {
    peekTimer?.();
    peekTimer = null;
    peekLeave?.();
    peekLeave = null;
    if (!peek) return;
    const p = peek;
    peek = null;
    p.off?.();
    try { p.node.remove(); } catch { /* already gone */ }
  };
  const peekRowsOf = (rec, item, done) => {
    const take = (list) => done(visibleKids(list).slice(0, PEEK_TOP));
    if (item.kind === "note") return take(item.content);
    const tree = host?.pullTree?.(item.target.uid, 2, 200);
    if (tree && typeof tree.then === "function") tree.then(take).catch(() => {});
    else take(tree);
  };
  const openPeek = (rec) => {
    peekTimer = null;
    const item = lastBoard?.items.get(rec.uid);
    const root = peekRoot();
    if (disposed || peek || !root || !rec.kidsBtn || !item || !isKidsCard(item) || editing || paused) return;
    peekRowsOf(rec, item, (rows) => {
      if (disposed || peek || !rec.kidsBtn?.isConnected || !rows.length) return;
      // UX4 B1: the peek is a menu of the card's children. A click on a row shows the card focused on that block
      // (crumb, no write), the same as a bullet click on the unfolded card. Off: a tooltip that closes on any press.
      const pick = speedOf().peekPick !== false;
      const node = el("div", pick ? "pxd-kids-peek pxd-kids-peek--pick" : "pxd-kids-peek", root);
      node.setAttribute("role", pick ? "menu" : "tooltip");
      const addRow = (block, sub) => {
        const row = el("div", sub ? "pxd-kids-peek__row pxd-kids-peek__row--sub" : "pxd-kids-peek__row", node);
        row.textContent = plainText(childString(block), PEEK_TEXT_MAX);
        const uid = childUid(block);
        if (pick && uid) {
          row.setAttribute("role", "menuitem");
          row.setAttribute("data-pxd-peek-row", uid);
        }
      };
      for (const c of rows) {
        addRow(c, false);
        for (const g of visibleKids(childKids(c)).slice(0, PEEK_SUB)) addRow(g, true);
      }
      placeNearAnchor(node, rec.kidsBtn.getBoundingClientRect(), root, { gap: 6 });
      const close = (event) => {
        if (pick && node.contains?.(event?.target)) return;
        closePeek();
      };
      const offs = [];
      const on = (target, type, fn, capture) => {
        target.addEventListener?.(type, fn, capture);
        offs.push(() => target.removeEventListener?.(type, fn, capture));
      };
      on(doc, "pointerdown", close, true);
      on(doc, "wheel", close, true);
      if (pick) {
        for (const type of ["pointerdown", "mousedown", "dblclick", "wheel"]) on(node, type, stopPress);
        on(node, "mouseenter", () => { peekLeave?.(); peekLeave = null; });
        on(node, "mouseleave", () => leavePeekSoon());
        on(node, "click", (event) => {
          stopPress(event);
          const blockUid = event.target?.closest?.("[data-pxd-peek-row]")?.getAttribute?.("data-pxd-peek-row");
          if (!blockUid) return;
          closePeek();
          focusInside(rec.uid, blockUid);
        });
      }
      peek = { node, rec, off: () => { for (const off of offs) off(); } };
    });
  };
  // The pointer crosses the gap from the Children button to the peek. Close only if it does not arrive.
  const leavePeekSoon = () => {
    peekLeave?.();
    peekLeave = later(() => { peekLeave = null; closePeek(); }, PEEK_LEAVE_MS);
  };
  const dropKidsBadge = (rec) => {
    if (!rec.kidsBtn) return;
    if (peek?.rec === rec) closePeek();
    for (const off of rec.kidsOffs || []) off();
    rec.kidsOffs = [];
    rec.kidsBtn.remove();
    rec.kidsBtn = null;
    rec.el.classList.remove("pxd-item--kidpill");
  };
  const toggleKids = (uid) => {
    const item = lastBoard?.items.get(uid);
    if (!isKidsCard(item)) return false;
    const rec = shells.get(uid);
    if (rec?.peekOpen) dropPeek(rec);
    // UX4 B1/B3: a folded card that shows a child focus (peek pick, link, zoom chip) folds back with no write.
    if (!item.kids && revealCards.has(uid) && speedOf().foldResets !== false) {
      dropFocus(uid);
      if (rec) {
        remountCard(rec);
        settleReveal(rec, uid);
      }
      return true;
    }
    dropFocus(uid);
    const on = !item.kids;
    const extra = on ? Math.ceil((Number(rec?.kidRows) || 0) * KID_ROW_H + 8) : 0;
    void session?.setKids?.(uid, on, extra);
    return true;
  };
  const syncKidsBadge = (rec, itemArg) => {
    const item = itemArg || lastBoard?.items.get(rec.uid);
    const want = Boolean(item) && isKidsCard(item) && lod === "detail" && editing?.uid !== rec.uid
      && !item.collapsed && !rec.refBoard && !rec.bare && Number(rec.kidCount) > 0;
    if (!want) return dropKidsBadge(rec);
    const text = `${item.kids ? "\u25BE" : "\u25B8"} ${rec.kidCount}`;
    if (!rec.kidsBtn) {
      const btn = el("button", "pxd-kids", rec.el);
      btn.type = "button";
      rec.kidsOffs = [];
      const on = (type, fn) => {
        btn.addEventListener(type, fn);
        rec.kidsOffs.push(() => btn.removeEventListener(type, fn));
      };
      for (const type of ["pointerdown", "mousedown", "dblclick"]) {
        on(type, (event) => { stopPress(event); peekTimer?.(); peekTimer = null; });
      }
      on("click", (event) => { stopEvent(event); closePeek(); toggleKids(rec.uid); });
      on("mouseenter", (event) => {
        if (event.buttons || peek || peekTimer) return;
        peekTimer = later(() => openPeek(rec), PEEK_DELAY_MS);
      });
      on("mouseleave", () => {
        if (peek?.rec === rec && speedOf().peekPick !== false) { peekTimer?.(); peekTimer = null; leavePeekSoon(); return; }
        closePeek();
      });
      rec.kidsBtn = btn;
      // The badge row starts right of the pill, so a chip's text is not under it.
      rec.el.classList.add("pxd-item--kidpill");
    }
    rec.kidsBtn.textContent = text;
    rec.kidsBtn.setAttribute("aria-expanded", item.kids ? "true" : "false");
    rec.kidsBtn.setAttribute("aria-label", `${rec.kidCount} ${rec.kidCount === 1 ? "child" : "children"}`);
    rec.kidsBtn.setAttribute("data-tip", "kids");
    rec.kidsBtn.setAttribute("data-tip-state", item.kids ? "on" : "off");
  };

  // ---------------------------------------------------------------- content
  const outlineRead = {
    uid: (node) => childUid(node),
    kids: (node) => childKids(node),
    label: (node) => plainText(firstLine(childString(node))).trim().slice(0, 48) || "block",
  };
  const cardLabelOf = (item) => {
    const rec = shells.get(item?.uid);
    const raw = item?.kind === "block"
      ? (rec?.refTitle || item?.title || "")
      : (item?.title || item?.string || "");
    const text = plainText(firstLine(String(raw || ""))).trim();
    return text.slice(0, 48) || "Card";
  };
  const stopPress = (event) => {
    stopEvent(event);
    event.preventDefault?.();
  };
  // A press on a bullet may become a tear-off drag (view/tear-off.js). A plain click still focuses the row.
  const bulletDown = (event, cardUid, rowUid, text, bulletEl) => {
    if (typeof onBulletPointerDown !== "function" || !cardUid || !rowUid || editing?.uid === cardUid) return;
    const cardKind = lastBoard?.items?.get?.(cardUid)?.kind || "";
    try { onBulletPointerDown(event, { cardUid, rowUid, cardKind, text: String(text || ""), bulletEl }); } catch { /* the click still works */ }
  };
  const bulletTorn = () => {
    if (typeof bulletClickSuppressed !== "function") return false;
    try { return bulletClickSuppressed() === true; } catch { return false; }
  };
  const renderBlocks = (parent, blocks, depth, budget, opts = {}) => {
    const viewOnly = opts.viewOnly === true;
    const cardUid = opts.cardUid || "";
    for (const b of blocks) {
      if (budget.n >= CONTENT_LIMIT) return;
      const s = childString(b);
      // Task attributes are chips. Their children stay in the block and are never rewritten by Plexus.
      if (skipChildString(s)) continue;
      budget.n += 1;
      const rowUid = childUid(b);
      if (isRoamTableString(s)) {
        mountTableCard(parent, rowUid, budget, { cardUid, kids: childKids(b) });
        continue;
      }
      const row = el("div", "pxd-block pxd-outline", parent);
      row.classList.toggle("pxd-outline--closed", visibleKids(childKids(b)).length > 0 && !childIsOpen(b));
      row.dataset.uid = rowUid;
      row.setAttribute("data-uid", rowUid);
      row.setAttribute("data-pxd-row", rowUid);
      const line = el("div", "pxd-outline__line", row);
      const kids = childKids(b);
      const canNest = visibleKids(kids).length > 0 && depth < CONTENT_DEPTH;
      const open = childIsOpen(b);
      if (canNest) {
        const caret = el("button", "pxd-outline__caret", line);
        caret.type = "button";
        caret.textContent = open ? "\u25BE" : "\u25B8";
        caret.setAttribute("aria-expanded", open ? "true" : "false");
        caret.setAttribute("aria-label", open ? "Fold" : "Unfold");
        const caretRec = shells.get(cardUid);
        for (const type of ["pointerdown", "mousedown", "dblclick"]) bindTracked(caretRec, caret, type, stopPress);
        const onCaret = (event) => {
          stopPress(event);
          const next = caret.getAttribute("aria-expanded") !== "true";
          caret.setAttribute("aria-expanded", next ? "true" : "false");
          caret.textContent = next ? "\u25BE" : "\u25B8";
          caret.setAttribute("aria-label", next ? "Fold" : "Unfold");
          row.classList.toggle("pxd-outline--closed", !next);
          let wrap = null;
          for (const child of row.children || []) if (child.classList?.contains("pxd-block__children")) wrap = child;
          if (wrap && next && wrap.getAttribute("data-pxd-filled") !== "1") {
            wrap.setAttribute("data-pxd-filled", "1");
            const sub = { n: budget.n, roots: [] };
            renderBlocks(wrap, kids, depth + 1, sub, opts);
            budget.n = sub.n;
            budget.roots.push(...sub.roots);
            const rec = shells.get(cardUid);
            if (rec?.roots) rec.roots.push(...sub.roots);
          }
          if (wrap) setHidden(wrap, !next);
          if (!viewOnly && rowUid) void session?.setNodeOpen?.(rowUid, next, cardUid);
        };
        bindTracked(caretRec, caret, "click", onCaret);
      }
      const bullet = el("button", "pxd-outline__bullet", line);
      bullet.type = "button";
      bullet.setAttribute("aria-label", "Focus block");
      const bulletRec = shells.get(cardUid);
      const onBullet = (event) => {
        stopPress(event);
        if (bulletTorn()) return;
        if (cardUid && rowUid) focusInside(cardUid, rowUid);
      };
      const onBulletOver = () => { if (cardUid && rowUid) hotRow = { card: cardUid, uid: rowUid }; };
      for (const type of ["mousedown", "dblclick"]) bindTracked(bulletRec, bullet, type, stopPress);
      bindTracked(bulletRec, bullet, "pointerdown", (event) => {
        stopPress(event);
        if (!viewOnly) bulletDown(event, cardUid, rowUid, s, bullet);
      });
      bindTracked(bulletRec, bullet, "click", onBullet);
      bindTracked(bulletRec, bullet, "pointerover", onBulletOver);
      const posterCount = embedSplit(String(s || ""), embedOptsFor(rowUid)).posters.length;
      holdHeight(row, posterCount ? embedBoxFor(rowUid).h : KID_ROW_H);
      const node = renderRowRoot(line, s, "pxd-rs pxd-block__text", rowUid);
      budget.roots.push(node);
      if (canNest) {
        const wrap = el("div", "pxd-block__children", row);
        if (open) {
          wrap.setAttribute("data-pxd-filled", "1");
          renderBlocks(wrap, kids, depth + 1, budget, opts);
        } else setHidden(wrap, true);
      }
    }
  };
  // UX3 A4: the focused block's bullet carries Roam's zoomed ring, on note and page cards alike.
  const markZoomed = (row) => { row?.classList?.add("pxd-outline--zoomed"); };
  // v3.49: the card shows the class while it is zoomed in on a child (the crumb is its top row, the block its heading).
  const syncFocused = (rec) => {
    if (!rec?.el) return;
    const on = Boolean(rec.uid && cardFocus.get(rec.uid)) && !rec.peekOpen;
    if (rec.el.classList.contains("pxd-item--focused") !== on) rec.el.classList.toggle("pxd-item--focused", on);
  };
  // The focused block for a note or block card. A focus whose block is gone (deleted, moved off the card) is dropped,
  // so the card draws its own text and rows instead of an empty zoom. Unknown blocks (no pull yet) keep the focus.
  const focusHitOf = (item, blocks) => {
    const focusUid = cardFocus.get(item?.uid) || "";
    if (!focusUid || !Array.isArray(blocks)) return null;
    const hit = findBlock(blocks, focusUid, outlineRead);
    if (hit) return hit;
    cardFocus.delete(item.uid);
    if (hotRow?.card === item.uid) hotRow = null;
    return null;
  };
  // One step back toward the card (the crumb's back arrow and Esc key, as the Escape key). An open editor closes first.
  const stepBackFrom = (cardUid) => {
    if (disposed || !cardUid) return;
    if (editing?.uid === cardUid && !editing.sticky) {
      void exitEdit().then(() => { if (!disposed) stepFocus(cardUid); });
      return;
    }
    stepFocus(cardUid);
  };
  const paintCrumb = (parent, item, trail) => {
    const crumb = el("div", "pxd-focus__crumb", parent);
    const crumbRec = shells.get(item.uid);
    const onBack = (event) => {
      stopPress(event);
      stepBackFrom(item.uid);
    };
    const back = el("span", "pxd-focus__back", crumb);
    back.textContent = "\u2190";
    back.setAttribute("aria-hidden", "true");
    back.title = "Back (Esc)";
    const addBtn = (label, focusId) => {
      const btn = el("button", "", crumb);
      btn.type = "button";
      btn.textContent = label;
      btn.title = label;
      btn.setAttribute("data-pxd-focus", focusId || "card");
      const onCrumb = (event) => {
        stopPress(event);
        if (editing?.uid === item.uid && !editing.sticky) {
          void exitEdit().then(() => { if (!disposed) onCrumb(event); });
          return;
        }
        if (!focusId) {
          cardFocus.delete(item.uid);
          revealCards.delete(item.uid);
          if (hotRow?.card === item.uid) hotRow = null;
          const rec = shells.get(item.uid);
          if (rec?.peekOpen) rerenderPeek(rec);
          else if (rec) {
            remountCard(rec);
            settleReveal(rec, item.uid);
          }
          return;
        }
        focusInside(item.uid, focusId);
      };
      for (const type of ["pointerdown", "mousedown", "dblclick"]) bindTracked(crumbRec, btn, type, stopPress);
      bindTracked(crumbRec, btn, "click", onCrumb);
    };
    addBtn(cardLabelOf(item), "");
    for (const step of trail || []) {
      const sep = el("span", "pxd-focus__sep", crumb);
      sep.textContent = "\u203A";
      sep.setAttribute("aria-hidden", "true");
      addBtn(step.label || "block", step.uid);
    }
    const esc = el("span", "pxd-focus__esc", crumb);
    esc.textContent = "Esc";
    esc.setAttribute("aria-hidden", "true");
    esc.title = "Back one level";
    for (const node of [back, esc]) {
      for (const type of ["pointerdown", "mousedown", "dblclick"]) bindTracked(crumbRec, node, type, stopPress);
      bindTracked(crumbRec, node, "click", onBack);
    }
    return crumb;
  };
  // HEP-7: Subtle chip showing "N of M blocks" with a quick "Show all" button when a card focuses chosen blocks.
  const paintFocusBar = (parent, cardUid, label) => {
    const bar = el("div", "pxd-card-focus-bar", parent);
    const labelEl = el("span", "pxd-card-focus-bar__label", bar);
    labelEl.textContent = String(label || "");
    const btn = el("button", "pxd-card-focus-bar__show-all", bar);
    btn.type = "button";
    btn.textContent = "Show all";
    const stop = (ev) => ev.stopPropagation();
    for (const type of ["pointerdown", "mousedown", "dblclick"]) btn.addEventListener(type, stop);
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      ev.preventDefault?.();
      try { void session?.setCardFocus?.(cardUid, null); } catch { /* host */ }
    });
    return bar;
  };

  // Returns true when the card drew a zoomed-in block (crumb + that block) instead of its whole outline.
  const paintCardKids = (body, item, budget, blocks, viewOnly = false, known = undefined) => {
    let list = blocks || [];
    const focusUid = cardFocus.get(item?.uid) || "";
    let zoomed = false;
    if (focusUid) {
      const hit = known !== undefined ? known : findBlock(list, focusUid, outlineRead);
      if (hit) {
        paintCrumb(body, item, hit.trail);
        list = [hit.block];
        zoomed = true;
      }
    } else if (!viewOnly && Array.isArray(item?.focus) && item.focus.length) {
      const summary = summarizeCardFocus(list, item.focus);
      paintFocusBar(body, item.uid, summary.label);
      if (summary.allDeleted) {
        el("div", "pxd-card-focus-empty", body, "Chosen blocks are no longer present.");
        return false;
      }
      list = summary.blocks;
    }
    renderBlocks(body, list, 1, budget, { viewOnly, cardUid: item?.uid || "" });
    if (zoomed) markZoomed(body.querySelector?.(`.pxd-block[data-pxd-row="${focusUid}"]`));
    return zoomed;
  };
  const remountCard = (rec) => {
    const item = lastBoard?.items.get(rec?.uid);
    if (!rec || !item || disposed || editing?.uid === rec.uid) return;
    dropRowOffs(rec);
    unmountRoots(rec);
    clearBody(rec);
    rec.contentKey = null;
    rec.pageKey = "";
    mounted.delete(rec.uid);
    mountContent(rec, item);
  };
  const rowReady = (rec, blockUid) => Boolean(
    rec?.el?.querySelector?.(`[data-pxd-row="${blockUid}"]`) && rec.el.querySelector?.(".pxd-focus__crumb"),
  );
  const bumpRevealHeight = (rec, item) => {
    if (!rec?.el || !item || rec.peekH > 0) return;
    const shown = shownRect(rec.uid, rec.rect || lastRects?.get(rec.uid));
    if (!shown) return;
    rec.el.style.height = `${revealHeight(item, shown.h)}px`;
  };
  const settleReveal = (rec, uid) => {
    const item = lastBoard?.items.get(uid);
    if (item && rec) paintShell(rec, item);
    if (!rec?.el || rec.peekH > 0) return;
    const shown = shownRect(uid, rec.rect || lastRects?.get(uid));
    if (shown?.h > 0) rec.el.style.height = `${shown.h}px`;
  };
  // A page or board card that Roam closed uses the same :block/open write as the card's own unfold.
  const openForFocus = (item) => {
    if (!item || item.open !== false) return;
    if (item.kind === "note" || item.kind === "block") return;
    const rec = shells.get(item.uid);
    if (!rec || rec.blockOpened) return;
    rec.blockOpened = true;
    try { void session?.setBlockOpen?.(item.uid, true); } catch { /* host */ }
  };
  const focusInside = (cardUid, blockUid) => {
    if (!cardUid || !blockUid) return false;
    const prev = cardFocus.get(cardUid) || "";
    const changed = prev !== blockUid;
    cardFocus.set(cardUid, blockUid);
    revealCards.add(cardUid);
    hotRow = { card: cardUid, uid: blockUid };
    const rec = shells.get(cardUid);
    const item = lastBoard?.items.get(cardUid);
    if (!rec || disposed) return false;
    if (rec.peekOpen) {
      rec.peekPinned = true;
      rec.peekLeave?.();
      rec.peekLeave = null;
      rerenderPeek(rec);
      armOutsidePeek();
      return true;
    }
    if (editing?.uid === cardUid) return true;
    rec.el.classList.remove("pxd-item--collapsed");
    // The grandchild row is already on screen under a child focus. Same uid can
    // keep that paint. A new uid has to remount or the crumb stays on the old block.
    if (!changed && rowReady(rec, blockUid)) {
      bumpRevealHeight(rec, item);
      return true;
    }
    if (rec.revealPending && rec.revealDeep) return false;
    if (item) openForFocus(item);
    remountCard(rec);
    if (item) bumpRevealHeight(rec, item);
    return rowReady(rec, blockUid);
  };
  // UX4 B2: an arrow held over a folded card with children unfolds it after a short wait, session-only (the zoom-chip
  // reveal), so a child row can take the drop. Leaving the card, or ending the drag, folds it back.
  let dropReveal = null; // { uid, timer, shown }
  const unrevealDrop = (entry) => {
    entry.timer?.();
    entry.timer = null;
    if (!entry.shown || cardFocus.has(entry.uid)) return;
    revealCards.delete(entry.uid);
    const rec = shells.get(entry.uid);
    if (rec && !disposed) {
      remountCard(rec);
      settleReveal(rec, entry.uid);
    }
  };
  const dropRevealOn = (uid) => {
    const want = uid && speedOf().childDrop !== false ? uid : null;
    if ((dropReveal?.uid || null) === want) return;
    if (dropReveal) {
      const prev = dropReveal;
      dropReveal = null;
      unrevealDrop(prev);
    }
    if (!want || disposed) return;
    const item = lastBoard?.items.get(want);
    const rec = shells.get(want);
    if (!item || !rec || lod !== "detail" || editing?.uid === want || !needsRevealRoom(item) || revealing(item)) return;
    const count = item.kind === "note" ? visibleKids(item.content).length : Number(rec.kidCount) || 0;
    if (count <= 0) return;
    const entry = { uid: want, timer: null, shown: false };
    entry.timer = later(() => {
      entry.timer = null;
      if (dropReveal !== entry || disposed) return;
      const live = lastBoard?.items.get(want);
      if (!live || editing?.uid === want) return;
      entry.shown = true;
      revealCards.add(want);
      rec.el.classList.remove("pxd-item--collapsed");
      remountCard(rec);
      bumpRevealHeight(rec, live);
    }, DROP_PEEK_MS);
    dropReveal = entry;
  };
  // PXD-5: a card dropped on a revealed row leaves the target unfolded (session-only, like the zoom chip), so the new
  // ref shows. The gesture end no longer folds it back.
  const keepDropReveal = (uid) => {
    if (!dropReveal || dropReveal.uid !== uid) return;
    dropReveal.timer?.();
    dropReveal = null;
  };
  // PXD-5: the held cards turn see-through while a child row under them is the drop target. null clears.
  let ghosted = [];
  const ghostMoving = (uids) => {
    for (const el of ghosted) el.classList.remove("pxd-item--rowdrop");
    ghosted = [];
    for (const uid of uids || []) {
      const rec = shells.get(uid);
      if (!rec) continue;
      rec.el.classList.add("pxd-item--rowdrop");
      ghosted.push(rec.el);
    }
  };
  // The card block itself has no child row. A child waits until its row is actually in the DOM.
  const unfoldForFocus = (cardUid, blockUid) => {
    if (!cardUid) return false;
    if (blockUid && blockUid !== cardUid) return focusInside(cardUid, blockUid);
    revealCards.add(cardUid);
    const rec = shells.get(cardUid);
    const item = lastBoard?.items.get(cardUid);
    if (!rec || !item || disposed) return false;
    if (rec.peekOpen || editing?.uid === cardUid) return true;
    if (rec.revealPending && rec.revealDeep) return true;
    rec.el.classList.remove("pxd-item--collapsed");
    openForFocus(item);
    if (needsRevealRoom(item)) {
      remountCard(rec);
      bumpRevealHeight(rec, item);
    }
    return true;
  };
  const rowMounted = (cardUid, blockUid) => {
    const rec = shells.get(cardUid);
    if (!rec?.el || !blockUid) return false;
    if (blockUid === cardUid) return true;
    return rowReady(rec, blockUid);
  };
  const cardWorldRect = (uid) => {
    const shown = lastRects?.get(uid);
    if (!shown) return null;
    const item = lastBoard?.items.get(uid);
    if (!item || !needsRevealRoom(item)) return shown;
    const h = revealHeight(item, shown.h);
    if (!(h > shown.h)) return shown;
    return { ...shown, h };
  };
  // PXD-5: an unfolded card is drawn taller than its hit rect (all its rows sit below a collapsed card's header). A card
  // drag hit-tests these boxes, or the rows below the stored height could not take the drop. Only taller cards are in it.
  const revealedRects = (rects) => {
    const out = new Map();
    for (const uid of revealCards) {
      const item = lastBoard?.items.get(uid);
      const rect = rects?.get(uid);
      const rec = shells.get(uid);
      if (!item || !rect || !rec || rec.peekH > 0) continue;
      const h = revealHeight(item, shownRect(uid, rect).h);
      if (h > rect.h) out.set(uid, { ...rect, h });
    }
    return out;
  };
  const stepFocus = (only = null) => {
    if (disposed || cardFocus.size === 0) return false;
    if (only && !cardFocus.has(only)) return false;
    const preferred = hotRow?.card && cardFocus.has(hotRow.card) ? hotRow.card : null;
    const cardUid = (typeof only === "string" && only) || preferred || cardFocus.keys().next().value;
    const blockUid = cardFocus.get(cardUid);
    if (!cardUid || !blockUid) return false;
    const item = lastBoard?.items.get(cardUid);
    const rec = shells.get(cardUid);
    const pageList = rec?.pageBlocks;
    const refList = rec?.refBlocks;
    const contentList = Array.isArray(item?.content) ? item.content : [];
    const list = Array.isArray(pageList) && pageList.length ? pageList
      : Array.isArray(refList) && refList.length ? refList : contentList;
    const hit = findBlock(list, blockUid, outlineRead);
    const step = focusStep(hit?.trail);
    if (step.uid) return focusInside(cardUid, step.uid);
    cardFocus.delete(cardUid);
    revealCards.delete(cardUid);
    if (hotRow?.card === cardUid) hotRow = null;
    if (rec?.peekOpen) rerenderPeek(rec);
    else if (rec) {
      remountCard(rec);
      settleReveal(rec, cardUid);
    }
    return true;
  };
  const peekLive = new Set();
  const notePeek = (rec) => { if (rec) peekLive.add(rec); };
  const forgetPeek = (rec) => {
    if (!rec?.peekTimer && !rec?.peekLeave && !rec?.peekOpen && !rec?.peekBusy) peekLive.delete(rec);
  };
  const dropPeek = (rec) => {
    if (!rec) return false;
    // A pull started by the hover timer must not open after leave, pan, or shell removal.
    rec.peekGen = (rec.peekGen || 0) + 1;
    rec.peekBusy = false;
    rec.peekTimer?.();
    rec.peekTimer = null;
    rec.peekLeave?.();
    rec.peekLeave = null;
    const open = Boolean(rec.peekOpen || rec.peekNode);
    if (!open) {
      forgetPeek(rec);
      return false;
    }
    for (const node of rec.peekRoots || []) {
      try { host?.unmount?.(node); } catch { /* not a roam root */ }
    }
    rec.peekRoots = [];
    try { rec.peekNode?.remove?.(); } catch { /* already gone */ }
    rec.peekNode = null;
    rec.peekBlocks = null;
    rec.peekOpen = false;
    rec.peekPinned = false;
    rec.peekH = 0;
    rec.el?.classList?.remove("pxd-item--peek");
    if (rec.rect?.h != null) rec.el.style.height = `${rec.rect.h}px`;
    forgetPeek(rec);
    releaseOutsidePeek();
    return true;
  };
  const rerenderPeek = (rec) => {
    const item = lastBoard?.items.get(rec?.uid);
    if (!rec?.peekNode || !item) return;
    for (const node of rec.peekRoots || []) {
      try { host?.unmount?.(node); } catch { /* not a roam root */ }
    }
    rec.peekNode.replaceChildren();
    const budget = { n: 0, roots: [] };
    paintCardKids(rec.peekNode, item, budget, rec.peekBlocks || [], true);
    rec.peekRoots = budget.roots;
    if (rec.roots) rec.roots.push(...budget.roots);
  };
  const finishPeek = (rec, item, blocks, gen) => {
    if (gen !== rec.peekGen) { forgetPeek(rec); return; }
    if (disposed || !rec?.el?.isConnected || rec.peekOpen || editing?.uid === item.uid) { forgetPeek(rec); return; }
    const showing = item.kind === "block" ? item.kids === true : item.collapsed === true || item.open === false ? false : true;
    const count = visibleKids(blocks).length;
    if (!peekAllowed({ tier: lod, gesturing: peekBlocked, kind: item.kind, childCount: count, showing, editing: Boolean(editing) })) { forgetPeek(rec); return; }
    const node = el("div", "pxd-link-peek", rec.body || rec.el);
    const budget = { n: 0, roots: [] };
    paintCardKids(node, item, budget, blocks || [], true);
    rec.peekNode = node;
    rec.peekBlocks = blocks || [];
    rec.peekRoots = budget.roots;
    rec.peekOpen = true;
    rec.peekPinned = false;
    notePeek(rec);
    if (rec.roots) rec.roots.push(...budget.roots);
    const baseH = Number(rec.rect?.h || item.h) || 0;
    rec.peekH = Math.min(900, Math.ceil(baseH + Math.max(budget.n, 1) * KID_ROW_H + 8));
    if (!motionInstant()) {
      rec.el.classList.add("pxd-item--peek");
      void rec.el.offsetHeight;
    }
    rec.el.style.height = `${rec.peekH}px`;
  };
  const openLinkPeek = (rec) => {
    if (rec.peekGen == null) rec.peekGen = 0;
    const gen = rec.peekGen;
    rec.peekTimer = null;
    rec.peekBusy = true;
    notePeek(rec);
    const item = lastBoard?.items.get(rec?.uid);
    const stop = () => { rec.peekBusy = false; forgetPeek(rec); };
    if (!item || disposed || rec.peekOpen || editing || gen !== rec.peekGen) { stop(); return; }
    const take = (blocks) => {
      rec.peekBusy = false;
      if (gen !== rec.peekGen) { forgetPeek(rec); return; }
      finishPeek(rec, item, blocks || [], gen);
    };
    if (item.kind === "block") {
      const tree = host?.pullTree?.(item.target?.uid, CONTENT_DEPTH, 200);
      if (tree && typeof tree.then === "function") tree.then(take).catch(stop);
      else take(tree);
      return;
    }
    if (item.kind === "page") {
      const preview = host?.pagePreview?.(item.target?.title || item.title, 64, 200);
      const apply = (page) => take(page?.blocks || []);
      if (preview && typeof preview.then === "function") preview.then(apply).catch(stop);
      else apply(preview);
      return;
    }
    stop();
  };
  const showingKids = (item) => {
    if (!item) return true;
    if (item.kind === "block") return item.kids === true;
    if (item.kind === "page") return item.collapsed !== true && item.open !== false;
    return true;
  };
  const armLinkHover = (rec) => {
    if (rec.peekArmed || !rec.el) return;
    rec.peekArmed = true;
    const node = rec.el;
    const onEnter = (event) => {
      if (event?.buttons) return;
      rec.peekLeave?.();
      rec.peekLeave = null;
      if (rec.peekOpen || rec.peekTimer) return;
      const item = lastBoard?.items.get(rec.uid);
      if (!item || editing || peekBlocked) { forgetPeek(rec); return; }
      // A whiteboard shortcut shows the board's picture; peeking would list the board's blocks as an outline.
      if (node.classList?.contains?.("pxd-item--shortcut")) { forgetPeek(rec); return; }
      // Gate before any pull. Overview, map, and a gesture must not fetch the linked block.
      if (!peekAllowed({ tier: lod, gesturing: peekBlocked, kind: item.kind, childCount: 1, showing: showingKids(item), editing: Boolean(editing) })) { forgetPeek(rec); return; }
      rec.peekTimer = later(() => openLinkPeek(rec), PEEK_HOVER_MS);
      notePeek(rec);
    };
    const onLeave = () => {
      if (rec.peekOpen && rec.peekPinned) return;
      if (!rec.peekOpen) {
        dropPeek(rec);
        return;
      }
      rec.peekLeave?.();
      rec.peekLeave = later(() => dropPeek(rec), PEEK_LEAVE_MS);
      notePeek(rec);
    };
    const onDown = () => {
      if (!rec.peekOpen) return;
      rec.peekPinned = true;
      rec.peekLeave?.();
      rec.peekLeave = null;
      armOutsidePeek();
    };
    node.addEventListener("mouseenter", onEnter);
    node.addEventListener("mouseleave", onLeave);
    node.addEventListener("pointerdown", onDown);
    rec.peekOff = () => {
      node.removeEventListener("mouseenter", onEnter);
      node.removeEventListener("mouseleave", onLeave);
      node.removeEventListener("pointerdown", onDown);
    };
  };
  let outsidePeekOn = false;
  const onOutsidePeek = (event) => {
    const pinned = [];
    for (const rec of shells.values()) if (rec.peekOpen && rec.peekPinned) pinned.push(rec);
    if (!pinned.length) return;
    if (pinned.some((rec) => rec.el?.contains?.(event.target))) return;
    closeCardPeek();
  };
  const pinnedPeek = () => {
    for (const rec of peekLive) if (rec.peekOpen && rec.peekPinned) return true;
    return false;
  };
  const releaseOutsidePeek = () => {
    if (!outsidePeekOn || pinnedPeek()) return;
    doc.removeEventListener?.("pointerdown", onOutsidePeek, true);
    outsidePeekOn = false;
  };
  const armOutsidePeek = () => {
    if (outsidePeekOn) return;
    outsidePeekOn = true;
    doc.addEventListener?.("pointerdown", onOutsidePeek, true);
  };
  const cancelCardPeek = () => {
    for (const rec of [...peekLive]) {
      if (rec.peekOpen && rec.peekPinned) continue;
      dropPeek(rec);
    }
  };
  const closeCardPeek = () => {
    let closed = false;
    for (const rec of [...peekLive]) closed = dropPeek(rec) || closed;
    releaseOutsidePeek();
    return closed;
  };
  const setPeekBlocked = (on) => {
    peekBlocked = Boolean(on);
    if (peekBlocked) cancelCardPeek();
    else flushDeferredAutoFit();
  };

  const openBoard = (uid, opts) => { if (onOpenBoard) onOpenBoard(uid, opts); else host?.openBlock?.(uid); };

  const commitBoardName = (uid, name) => (onRenameBoard || ((u, n) => session?.renameBoard?.(u, n)))(uid, name);

  const BOARD_CARD_CHIPS_MAX = 12;

  // Board card body: when the board holds sub-boards, show them as clickable chips (with grandchild counts "▸ N")
  // and mark the card with the stacked-sheet depth cue shared with the Atlas. Otherwise keep the thumbnail preview.
  // R6 whiteboard shortcut face. Memory only: shortcutInfo reads the map index, the card cache and the open
  // snapshots, never the target's blocks, and no live board mounts inside the card.
  const SHORTCUT_NAME_H = 20;
  const SHORTCUT_PLACE_H = 20;
  const SHORTCUT_CHIPS_H = 26;
  const SHORTCUT_CHIPS_MAX = 4;
  const mountShortcutBody = (rec, item, ref, { gone = false } = {}) => {
    const body = rec.body;
    rec.el.classList.add("pxd-item--shortcut");
    rec.el.classList.toggle("pxd-item--shortcut-gone", gone);
    const wrap = el("div", "pxd-shortcut", body);
    const guard = (node) => { for (const type of ["pointerdown", "mousedown", "dblclick"]) node.addEventListener(type, stopEvent); };
    if (gone) {
      el("div", "pxd-shortcut__gone", wrap).textContent = "The original board was deleted";
      const rm = el("button", "pxd-shortcut__remove", wrap);
      rm.type = "button";
      rm.textContent = "Remove shortcut";
      guard(rm);
      rm.addEventListener("click", (event) => { event.stopPropagation(); onRemoveShortcut?.(item.uid); });
      return;
    }
    let face = null;
    try { face = typeof shortcutInfo === "function" ? shortcutInfo(ref) : null; } catch { face = null; }
    // A block-look card hides its header row (block-card.css), so the face carries the board's name itself.
    el("div", "pxd-shortcut__name", wrap).textContent = face?.title || rec.refTitle || "Board shortcut";
    const where = el("div", "pxd-shortcut__where", wrap);
    const mark = el("span", "pxd-shortcut__mark bp3-icon bp3-icon-share", where);
    mark.setAttribute("aria-hidden", "true");
    // Before the map index exists (the Atlas has not opened yet) the place comes from one page-title read.
    let place = face?.place || "";
    if (!place) { try { place = shortcutPlace({ pageTitle: host?.pageTitleOf?.(ref) || "" }); } catch { place = ""; } }
    el("span", "pxd-shortcut__place", where).textContent = place || "Board shortcut";
    const kids = Array.isArray(face?.kids) && !face?.self ? face.kids : [];
    const innerW = Math.max(1, (Number(item.w) || 0) - 24);
    const innerH = Math.max(24, (Number(item.h) || 0) - HEADER_H - META_H - SHORTCUT_NAME_H - SHORTCUT_PLACE_H - (kids.length ? SHORTCUT_CHIPS_H : 0));
    const holder = el("div", "pxd-shortcut__preview", wrap);
    holder.style.height = `${innerH}px`;
    const mini = face?.mini && !face.mini.empty && Array.isArray(face.mini.rects) && face.mini.rects.length ? face.mini : null;
    if (face?.self) {
      el("div", "pxd-shortcut__note", holder).textContent = "Shortcut to a board you are inside";
    } else if (!mini) {
      el("div", "pxd-shortcut__note", holder).textContent = face ? "Open it once to see a preview" : "Preview not loaded yet";
    } else {
      // Letterbox the board's own aspect inside the card.
      const aspect = Number(mini.aspect) > 0 ? Number(mini.aspect) : innerW / innerH;
      let w = innerW;
      let h = w / aspect;
      if (h > innerH) { h = innerH; w = h * aspect; }
      w = Math.max(1, Math.round(w));
      h = Math.max(1, Math.round(h));
      const box = el("div", "pxd-shortcut__frame", holder);
      box.style.width = `${w}px`;
      box.style.height = `${h}px`;
      let painted = null;
      if (!flagOff("boardPreviewCanvas")) {
        const ratio = Number(doc.defaultView?.devicePixelRatio ?? globalThis.devicePixelRatio) || 1;
        try {
          painted = renderBoardPreviewCanvas({ doc, holder: box, preview: mini, item: { ...item, w: w + 24 }, host, root: boardRoot(), dpr: Math.min(ratio, 2), size: { w, h } });
        } catch { painted = null; }
      }
      if (!painted) {
        const canvas = el("div", "pxd-board-preview__canvas", box);
        const pct = (n) => `${Math.round(n * 10000) / 100}%`;
        for (const r of mini.rects) {
          const cls = ["pxd-mini"];
          if (r.type === "section") cls.push("pxd-mini--section");
          else if (r.type === "text") cls.push("pxd-mini--text");
          if (r.color) cls.push(`pxd-c-${r.color}`);
          const m = el("div", cls.join(" "), canvas);
          m.style.left = pct(r.x);
          m.style.top = pct(r.y);
          m.style.width = pct(r.w);
          m.style.height = pct(r.h);
        }
      }
    }
    if (kids.length) {
      const chips = el("div", "pxd-board-nest__chips pxd-shortcut__chips", wrap);
      const over = kids.length > SHORTCUT_CHIPS_MAX;
      const shown = over ? kids.slice(0, SHORTCUT_CHIPS_MAX - 1) : kids;
      for (const sub of shown) {
        const chip = el("button", "pxd-board-nest__chip", chips);
        chip.type = "button";
        chip.setAttribute("data-board", sub.uid);
        chip.setAttribute("title", sub.title);
        const glyph = el("span", "pxd-board-nest__icon", chip);
        glyph.setAttribute("aria-hidden", "true");
        glyph.textContent = "▦";
        el("span", "pxd-board-nest__label", chip).textContent = sub.title;
        guard(chip);
        chip.addEventListener("click", (event) => { event.stopPropagation(); openBoard(sub.uid, { direct: true }); });
      }
      if (over) {
        const more = el("button", "pxd-board-nest__chip pxd-board-nest__chip--more", chips);
        more.type = "button";
        more.textContent = `+ ${kids.length - shown.length} more`;
        guard(more);
        more.addEventListener("click", (event) => { event.stopPropagation(); openBoard(ref, { via: "shortcut" }); });
      }
    }
    const foot = el("div", "pxd-shortcut__foot", wrap);
    const parts = [];
    const cards = Number(face?.cards);
    const boards = Number(face?.boards);
    if (cards > 0) parts.push(`${cards} ${cards === 1 ? "card" : "cards"}`);
    if (boards > 0) parts.push(`${boards} ${boards === 1 ? "board" : "boards"}`);
    el("span", "pxd-shortcut__count", foot).textContent = parts.join(" · ");
    const open = el("button", "pxd-item__open pxd-shortcut__open", foot);
    open.type = "button";
    open.textContent = "Open";
    open.setAttribute("aria-label", "Open the board");
    open.dataset.action = "open";
    open.setAttribute("data-open-board", ref);
    guard(open);
    open.addEventListener("click", (event) => { event.stopPropagation(); openBoard(ref, { via: "shortcut" }); });
    open.addEventListener("pointerenter", () => schedulePrefetch([ref], open));
    open.addEventListener("pointerleave", () => cancelPrefetch(open));
  };

  const mountBoardBody = (body, item, { openUid = item.uid, cardEl = null, headerEl = null } = {}) => {
    const resolveRef = typeof host?.blockString === "function" ? (id) => host.blockString(id) : null;
    const nest = boardNestSummary(item, resolveRef);
    const hasSubBoards = nest.subBoards.length > 0;
    if (cardEl) {
      cardEl.classList.toggle("pxd-item--board-nested", hasSubBoards);
      if (hasSubBoards) cardEl.setAttribute("data-depth-cue", String(nest.depthCue));
      else cardEl.removeAttribute("data-depth-cue");
    }
    if (headerEl) {
      const currentText = headerEl.textContent || "";
      if (hasSubBoards) {
        headerEl.setAttribute("data-board-count", String(nest.subBoards.length));
        if (!headerEl.classList?.contains("pxd-item__header--editing")) setHeaderTitle(headerEl, currentText);
      } else {
        headerEl.removeAttribute("data-board-count");
        if (headerEl.querySelector?.(".pxd-item__header-title")) headerEl.textContent = currentText;
      }
    }
    const wrap = el("div", "pxd-item__board", body);
    let countLabel = "";
    if (hasSubBoards) {
      const nestBox = el("div", "pxd-board-nest", wrap);
      const chipsWrap = el("div", "pxd-board-nest__chips", nestBox);
      const overflow = nest.subBoards.length > BOARD_CARD_CHIPS_MAX;
      const visible = overflow ? nest.subBoards.slice(0, BOARD_CARD_CHIPS_MAX - 1) : nest.subBoards;
      for (const sub of visible) {
        const chip = el("button", "pxd-board-nest__chip", chipsWrap);
        chip.type = "button";
        chip.dataset.board = sub.uid;
        chip.setAttribute("data-board", sub.uid);
        const parts = [sub.title];
        if (sub.cardCount > 0) parts.push(`${sub.cardCount} ${sub.cardCount === 1 ? "card" : "cards"}`);
        if (sub.subCount > 0) parts.push(`${sub.subCount} ${sub.subCount === 1 ? "board" : "boards"}`);
        chip.setAttribute("title", parts.join(" · "));
        chip.setAttribute("aria-label", sub.subCount > 0 ? `${sub.title}, ${sub.subCount} nested boards` : sub.title);
        const glyph = el("span", "pxd-board-nest__icon", chip);
        glyph.setAttribute("aria-hidden", "true");
        glyph.textContent = "▦";
        const lbl = el("span", sub.untitled ? "pxd-board-nest__label pxd-board-nest__label--dim" : "pxd-board-nest__label", chip);
        lbl.textContent = sub.title;
        if (sub.subCount > 0) {
          const subBadge = el("span", "pxd-board-nest__sub", chip);
          subBadge.textContent = `▸ ${sub.subCount}`;
        }
        for (const type of ["pointerdown", "mousedown", "dblclick"]) chip.addEventListener(type, stopEvent);
        chip.addEventListener("click", (event) => {
          event.stopPropagation();
          openBoard(sub.uid, { direct: true });
        });
        chip.addEventListener("pointerenter", () => schedulePrefetch([sub.uid], chip));
        chip.addEventListener("pointerleave", () => cancelPrefetch(chip));
      }
      if (overflow) {
        const more = el("button", "pxd-board-nest__chip pxd-board-nest__chip--more", chipsWrap);
        more.type = "button";
        more.textContent = `+ ${nest.subBoards.length - visible.length} more`;
        for (const type of ["pointerdown", "mousedown", "dblclick"]) more.addEventListener(type, stopEvent);
        more.addEventListener("click", (event) => {
          event.stopPropagation();
          openBoard(openUid);
        });
      }
      const metaParts = [];
      if (nest.cardCount > 0) metaParts.push(`${nest.cardCount} ${nest.cardCount === 1 ? "card" : "cards"}`);
      const bCount = nest.subBoards.length;
      metaParts.push(nest.totalSubBoards > bCount
        ? `${bCount} ${bCount === 1 ? "board" : "boards"} (${nest.totalSubBoards} total)`
        : `${bCount} ${bCount === 1 ? "board" : "boards"}`);
      countLabel = metaParts.join(" · ");
    } else {
      const innerW = Math.max(1, (Number(item.w) || 0) - 24);
      const innerH = Math.max(40, (Number(item.h) || 0) - HEADER_H - META_H);
      const preview = boardPreview(item, { aspect: innerW / innerH });
      const holder = el("div", "pxd-board-preview", wrap);
      const refTitle = (r) => {
        let title = r.title;
        if (!title && r.ref) {
          const text = host?.blockString?.(r.ref);
          if (typeof text === "string") title = firstLine(text).slice(0, REF_TITLE_MAX);
        }
        if (!title && r.kind === "image") title = "Image";
        return title || "";
      };
      // WS1: one <canvas> instead of a div per item and an SVG line per edge. No 2D context (Node stubs) or the flag
      // off builds the DOM thumbnail below.
      let painted = null;
      if (!preview.empty && !flagOff("boardPreviewCanvas")) {
        const ratio = Number(doc.defaultView?.devicePixelRatio ?? globalThis.devicePixelRatio) || 1;
        try {
          painted = renderBoardPreviewCanvas({
            doc, holder, preview, item, host, root: boardRoot(), dpr: Math.min(ratio, 2),
            size: { w: innerW, h: innerH }, titleOf: refTitle,
          });
        } catch { painted = null; }
      }
      if (preview.empty) {
        el("div", "pxd-board-preview__empty", holder).textContent = "Empty board";
      } else if (!painted) {
        const canvas = el("div", "pxd-board-preview__canvas", holder);
        const pct = (n) => `${Math.round(n * 10000) / 100}%`;
        const addMini = (r) => {
          const cls = ["pxd-mini"];
          if (r.type === "section") cls.push("pxd-mini--section");
          else if (r.type === "text") cls.push("pxd-mini--text");
          if (r.color) cls.push(`pxd-c-${r.color}`);
          if (r.w * innerW < TINY_MINI_PX) cls.push("pxd-mini--tiny");
          const mini = el("div", cls.join(" "), canvas);
          mini.style.left = pct(r.x);
          mini.style.top = pct(r.y);
          mini.style.width = pct(r.w);
          mini.style.height = pct(r.h);
          // Ref and image cards have no text of their own: use the referenced block's first line, or the kind.
          const title = refTitle(r);
          if (title) el("div", "pxd-mini__title", mini).textContent = title;
        };
        // Sections first, then the connection hairlines, then cards on top (rects arrive sections-first).
        for (const r of preview.rects) if (r.type === "section") addMini(r);
        if (preview.edges.length) {
          const svg = doc.createElementNS(SVG_NS, "svg");
          svg.setAttribute("class", "pxd-board-preview__edges");
          svg.setAttribute("viewBox", "0 0 1 1");
          svg.setAttribute("preserveAspectRatio", "none");
          for (const e of preview.edges) {
            const line = doc.createElementNS(SVG_NS, "line");
            line.setAttribute("x1", String(e.x1));
            line.setAttribute("y1", String(e.y1));
            line.setAttribute("x2", String(e.x2));
            line.setAttribute("y2", String(e.y2));
            svg.append(line);
          }
          canvas.append(svg);
        }
        for (const r of preview.rects) if (r.type !== "section") addMini(r);
      }
      countLabel = `${preview.count} ${preview.count === 1 ? "item" : "items"}`;
    }
    if (item.enhanced && isUntitledBoard(item.title)) {
      const input = el("input", "pxd-input pxd-item__board-name", wrap);
      input.type = "text";
      input.setAttribute("aria-label", "Board name");
      input.placeholder = "Name this board…";
      input.setAttribute("placeholder", "Name this board…");
      for (const type of ["pointerdown", "mousedown", "click", "dblclick"]) input.addEventListener(type, stopEvent);
      let done = false;
      const commit = () => {
        if (done) return;
        const name = String(input.value || "").trim();
        if (!name) return;
        done = true;
        commitBoardName(item.uid, name);
      };
      input.addEventListener("keydown", (event) => {
        event.stopPropagation();
        if (isComposingKey(event)) return;
        if (event.key === "Enter") { event.preventDefault(); commit(); input.blur?.(); }
        else if (event.key === "Escape") { event.preventDefault(); input.value = ""; input.blur?.(); }
      });
      input.addEventListener("blur", commit);
    }
    const meta = el("div", "pxd-item__board-meta", wrap);
    el("span", "pxd-item__board-count", meta).textContent = countLabel;
    const open = el("button", "pxd-btn pxd-item__open", meta);
    open.type = "button";
    open.textContent = "Open";
    open.setAttribute("aria-label", "Open");
    open.dataset.action = "open";
    open.setAttribute("data-open-board", openUid);
    for (const type of ["pointerdown", "mousedown", "dblclick"]) open.addEventListener(type, stopEvent);
    open.addEventListener("click", (event) => { event.stopPropagation(); openBoard(openUid); });
  };

  // ---- page cards (PG-1): the whole outline, rows tagged data-pxd-row, folded blocks folded.
  // EK-3: how long each page card took from mount to its first paint (pull, or cache hit, plus the plain rows).
  const notePageMount = (title, ms, rows, cached) => {
    const bag = host?.stats;
    if (!bag || typeof bag !== "object") return;
    if (!Array.isArray(bag.pageMounts)) bag.pageMounts = [];
    const entry = { title, ms: Math.round(ms * 10) / 10, rows, cached, at: Math.round(now()), firstLiveMs: null, primed: null };
    bag.pageMounts.push(entry);
    if (bag.pageMounts.length > 50) bag.pageMounts.shift();
    return entry;
  };
  // A pulled outline stays cached while a page watch for that title is armed, including through the
  // debounce. The watch bumps a generation; the refresh pulls once for that generation and every card
  // of the title shares it. The last card to leave drops the cache.
  const outlineCache = new Map();
  const watchGen = new Map();
  const cacheGen = new Map();
  const watchedTitles = new Map();
  const fetchPage = (title, force = false) => {
    const hit = outlineCache.get(title);
    const watched = (watchedTitles.get(title) || 0) > 0;
    const gen = watchGen.get(title) || 0;
    if (hit && watched && !force) return hit;
    if (hit && force && cacheGen.get(title) === gen) return hit;
    const got = host?.pageOutline
      ? host.pageOutline(title, OUTLINE_FETCH)
      : host?.pagePreview?.(title, 64, OUTLINE_FETCH);
    if (got && typeof got.then !== "function") {
      outlineCache.set(title, got);
      cacheGen.set(title, gen);
    }
    return got;
  };
  const pageKeyOf = (blocks) => {
    const parts = [];
    const walk = (list) => {
      for (const c of list) {
        parts.push(childUid(c), childString(c), c.open === false ? "0" : "1");
        walk(childKids(c));
      }
    };
    walk(blocks || []);
    return parts.join("\u0001");
  };
  const countRows = (blocks) => {
    let n = 0;
    for (const c of blocks) {
      if (skipChildString(childString(c))) continue;
      n += 1;
      if (c.open !== false) n += countRows(childKids(c));
    }
    return n;
  };
  const openPageByTitle = (title, uid) => {
    const id = uid || host?.pageUid?.(title);
    if (id) host?.openPage?.(id);
  };
  const moreRow = (parent, n, title, uid) => {
    const more = el("button", "pxd-row__more", parent);
    more.type = "button";
    more.textContent = `+${n} more`;
    more.setAttribute("aria-label", `${n} more blocks, open the page`);
    for (const type of ["pointerdown", "mousedown", "dblclick"]) more.addEventListener(type, stopEvent);
    more.addEventListener("click", (event) => { stopEvent(event); openPageByTitle(title, uid); });
    return more;
  };
  // EK-3: every row paints as plain text first. The scheduler upgrades the rows on screen (heavy ones last) in idle
  // chunks; the observers tell it which rows those are. Without IntersectionObserver every row upgrades in turn.
  const upgradeRow = (rec, uid) => {
    const row = rec.rowTable?.get(uid);
    if (!row || disposed) return;
    rec.rowTable.delete(uid);
    rec.rowIO?.unobserve?.(row.plain);
    rec.rowIOHeavy?.unobserve?.(row.plain);
    if (!row.plain.isConnected) return;
    holdHeight(row.line, KID_ROW_H);
    const root = renderRowRoot(row.line, row.string, "pxd-rs pxd-block__text", uid);
    row.plain.remove();
    rec.roots.push(root);
    rec.pageRoots?.push(root);
    if (rec.mountStat && rec.mountStat.firstLiveMs === null) rec.mountStat.firstLiveMs = Math.round(now() - rec.mountStat.at);
    onPageLayout?.(rec.uid);
  };
  // `soon`: a first-screen row on a big board. It is wanted at once (idle slices upgrade it) instead of waiting for the
  // observer's first report.
  const addPlainRow = (rec, line, string, uid, soon = false) => {
    if (!rec.rowTable) return;
    holdHeight(line, KID_ROW_H);
    const heavy = isHeavyRow(string);
    const plain = el("div", `pxd-block__text pxd-block__plain${heavy ? " pxd-block__plain--heavy" : ""}`, line);
    plain.textContent = heavy ? "\u2026" : plainText(string, Infinity);
    plain.setAttribute("data-pxd-plain", uid);
    rec.rowTable.set(uid, { line, plain, string, heavy });
    const io = heavy ? rec.rowIOHeavy : rec.rowIO;
    rec.rowSched.add(uid, { heavy, wanted: !io || (soon && !heavy) });
    io?.observe(plain);
  };
  // WS1 (fastPageRows): a row Roam would render as the same text is that text. No Roam root, no scheduler row.
  const fastRowsOn = () => !flagOff("fastPageRows");
  // Big boards only: a small board's rows stay Roam renders at first paint (UX3 A2).
  const staticRowsOn = () => virtual() && fastRowsOn();
  const addStaticRow = (line, string) => {
    holdHeight(line, KID_ROW_H);
    const node = el("div", "pxd-block__text pxd-block__plain pxd-block__plain--static", line);
    node.textContent = string;
    return node;
  };
  // WS1: on a big board the first screen of a page card paints plain at once and upgrades in budgeted idle slices; a
  // synchronous Roam render per first-screen row was a 111-136 ms task per page card mount. Small boards, and either
  // flag off, keep the live first screen.
  const progressiveRows = () => {
    if (!virtual() || !fastRowsOn()) return false;
    try { return speedOf().budgetedMount !== false; } catch { return false; }
  };
  const liveRowsFor = (rec) => (progressiveRows() ? 0 : firstScreenRows(rec));
  const soonRowsFor = (rec) => (progressiveRows() ? firstScreenRows(rec) : 0);
  // EK-4: a page card that carries a block arrow re-measures its rows whenever its content changes size (a chart or an
  // image above the row loads late, a row upgrades, a fold opens). One ResizeObserver per such card, batched to a frame.
  const layoutSet = new Set();
  const dropLayoutWatch = (rec) => {
    const w = rec.layoutWatch;
    if (!w) return;
    rec.layoutWatch = null;
    try { w.ro?.disconnect(); } catch { /* already off */ }
    w.off?.();
    w.cancel?.();
  };
  const tableHostOf = (rec) => (rec?.el?.classList?.contains?.("pxd-item--roam-table") ? rec.el.querySelector?.(".pxd-roam-table") ?? null : null);
  const armLayoutWatch = (rec) => {
    const tableHost = rec.pageHolder ? null : tableHostOf(rec);
    // UX4 C1: a note card with a child-row arrow end follows its body's scroll; content changes ping from the mount.
    if (!rec.layoutWatch && !disposed && !rec.pageHolder && !tableHost && rec.body && layoutSet.has(rec.uid) && speedOf().childEndMark !== false) {
      const body = rec.body;
      const onScroll = () => pingNoteLayout(rec);
      body.addEventListener?.("scroll", onScroll, { passive: true });
      rec.layoutWatch = { off: () => body.removeEventListener?.("scroll", onScroll, { passive: true }) };
      return;
    }
    if (rec.layoutWatch || disposed || (!rec.pageHolder && !tableHost) || !layoutSet.has(rec.uid)) return;
    const RO = doc.defaultView?.ResizeObserver || globalThis.ResizeObserver;
    if (typeof RO !== "function") return;
    const w = { ro: null, off: null, cancel: null, queued: false };
    const ping = () => {
      if (w.queued || disposed) return;
      w.queued = true;
      w.cancel = frameLater(() => {
        w.queued = false;
        w.cancel = null;
        if (!disposed && rec.layoutWatch === w) onPageLayout?.(rec.uid);
      });
    };
    if (tableHost) {
      w.off = watchTable({ host: tableHost, body: rec.body, onChange: ping, doc });
    } else {
      w.ro = new RO(ping);
      try { w.ro.observe(rec.pageHolder); } catch { return; }
    }
    rec.layoutWatch = w;
  };
  const setLayoutWatch = (uids) => {
    layoutSet.clear();
    for (const uid of uids || []) layoutSet.add(uid);
    for (const [uid, rec] of shells) {
      if (layoutSet.has(uid)) armLayoutWatch(rec);
      else dropLayoutWatch(rec);
    }
  };
  const startRowSched = (rec) => {
    stopRowSched(rec);
    rec.rowTable = new Map();
    // Page rows stay on the 8 ms budget. speed-flags.budgetedMount gates card bodies only.
    rec.rowSched = createRowScheduler({ idle: (fn) => idle(fn, true), now, budgetMs: CHUNK_MS, render: (uid) => upgradeRow(rec, uid) });
    const IO = doc.defaultView?.IntersectionObserver || globalThis.IntersectionObserver;
    if (typeof IO !== "function" || !rec.body) return;
    const onSee = (entries) => {
      for (const en of entries) {
        const id = en.target?.getAttribute?.("data-pxd-plain");
        if (id) rec.rowSched?.want(id, en.isIntersecting);
      }
    };
    try {
      rec.rowIO = new IO(onSee, { root: rec.body, rootMargin: "100% 0px 100% 0px" });
      rec.rowIOHeavy = new IO(onSee, { root: rec.body, rootMargin: "0px" });
    } catch {
      rec.rowIO = null;
      rec.rowIOHeavy = null;
    }
  };
  // The row IntersectionObserver reports what is on screen. Measuring every row here forces a layout
  // on each refresh, which is the hitch while typing. Without an observer every row is already wanted.
  const primeRows = (rec) => {
    if (!rec.rowSched || !rec.rowTable?.size) return 0;
    if (rec.rowIO || rec.rowIOHeavy) return 0;
    let n = 0;
    for (const uid of rec.rowTable.keys()) {
      rec.rowSched.want(uid, true);
      n += 1;
    }
    return n;
  };
  const stopRowSched = (rec) => {
    rec.rowSched?.dispose?.();
    rec.rowSched = null;
    try { rec.rowIO?.disconnect?.(); } catch { /* already off */ }
    try { rec.rowIOHeavy?.disconnect?.(); } catch { /* already off */ }
    rec.rowIO = null;
    rec.rowIOHeavy = null;
    rec.rowTable = null;
  };
  const childWithClass = (node, cls) => {
    for (const child of node?.children || []) if (child.classList?.contains(cls)) return child;
    return null;
  };
  const buildOutlineRow = (parent, spec, rec, b) => {
    const { uid, string: s, folded, hasKids, kids, depth } = spec;
    const row = el("div", "pxd-block pxd-prow", parent);
    row.dataset.uid = uid;
    row.setAttribute("data-uid", uid);
    row.__pxdKids = kids;
    const line = el("div", "pxd-row", row);
    line.dataset.pxdRow = uid;
    line.setAttribute("data-pxd-row", uid);
    let fold = null;
    if (hasKids) {
      fold = el("button", "pxd-row__fold", line);
      fold.type = "button";
      fold.setAttribute("aria-label", folded ? "Unfold" : "Fold");
      fold.setAttribute("aria-expanded", folded ? "false" : "true");
      for (const type of ["pointerdown", "mousedown", "dblclick"]) fold.addEventListener(type, stopPress);
    }
    const focusBullet = el("button", "pxd-outline__bullet", line);
    focusBullet.type = "button";
    focusBullet.setAttribute("aria-label", "Focus block");
    const onFocusClick = (event) => {
      stopPress(event);
      if (bulletTorn()) return;
      focusInside(rec.uid, uid);
    };
    const onFocusOver = () => { hotRow = { card: rec.uid, uid }; };
    for (const type of ["mousedown", "dblclick"]) bindTracked(rec, focusBullet, type, stopPress);
    bindTracked(rec, focusBullet, "pointerdown", (event) => {
      stopPress(event);
      bulletDown(event, rec.uid, uid, s, focusBullet);
    });
    bindTracked(rec, focusBullet, "click", onFocusClick);
    bindTracked(rec, focusBullet, "pointerover", onFocusOver);
    const posters = embedSplit(s, embedOptsFor(uid)).posters;
    if (isRoamTableString(s)) {
      const root = renderRowRoot(line, s, "pxd-rs pxd-block__text", uid);
      if (root.classList?.contains("pxd-roam-table") || root.querySelector?.(".pxd-rs__live")) b.roots.push(root);
    } else if (posters.length) {
      holdHeight(row, embedBoxFor(uid).h);
      const root = renderRoot(line, s, "pxd-rs pxd-block__text", uid);
      if (root.classList?.contains("pxd-embed-live") || root.querySelector?.(".pxd-rs__live")) b.roots.push(root);
    } else if (staticRowsOn() && isPlainRowString(s)) {
      addStaticRow(line, s);
    } else if (b.live > 0 && !isHeavyRow(s)) {
      // UX3 A2: the first screen of rows is Roam's rendering at first paint, not stripped text waiting for an upgrade.
      b.live -= 1;
      holdHeight(line, KID_ROW_H);
      b.roots.push(renderRowRoot(line, s, "pxd-rs pxd-block__text", uid));
    } else {
      holdHeight(line, KID_ROW_H);
      addPlainRow(rec, line, s, uid, (b.soon || 0) > 0);
    }
    if (b.soon > 0) b.soon -= 1;
    if (!hasKids) return row;
    const wrap = el("div", "pxd-block__children", row);
    let filled = !folded;
    const fill = () => {
      if (filled) return;
      filled = true;
      startRows();
      const sub = { n: b.n, more: 0, roots: [], live: 0 };
      renderOutline(wrap, row.__pxdKids || [], sub, rec, depth + 1, uid);
      b.n = sub.n;
      if (sub.more) moreRow(wrap, sub.more, rec.pageTitle, rec.pageUid);
      if (rec.pageHolder && rec.pageHolder.isConnected !== false) { rec.pageRoots.push(...sub.roots); rec.roots.push(...sub.roots); }
    };
    if (folded) setHidden(wrap, true);
    row.classList.toggle("pxd-prow--folded", folded);
    fold.addEventListener("click", (event) => {
      stopEvent(event);
      const open = fold.getAttribute("aria-expanded") !== "true";
      if (open) fill();
      fold.setAttribute("aria-expanded", open ? "true" : "false");
      fold.setAttribute("aria-label", open ? "Fold" : "Unfold");
      row.classList.toggle("pxd-prow--folded", !open);
      setHidden(wrap, !open);
      onPageLayout?.(rec.uid);
    });
    return row;
  };
  const renderOutline = (parent, blocks, b, rec, depth = 0, parentUid = null) => {
    if (!rec.rowState) rec.rowState = new Map();
    for (const blk of blocks || []) {
      const s = childString(blk);
      if (skipChildString(s)) continue;
      const uid = childUid(blk);
      const kids = isRoamTableString(s) ? [] : childKids(blk);
      const hasKids = kids.length > 0;
      const folded = blk.open === false && hasKids;
      if (b.n >= OUTLINE_CAP) { b.more += 1 + (folded ? 0 : countRows(kids)); continue; }
      b.n += 1;
      const spec = { uid, string: s, depth, parentUid, folded, hasKids, kids };
      const row = buildOutlineRow(parent, spec, rec, b);
      rec.rowState.set(uid, { string: s, depth, parentUid, folded, hasKids });
      if (hasKids && !folded) renderOutline(childWithClass(row, "pxd-block__children"), kids, b, rec, depth + 1, uid);
    }
  };
  // Same walk as renderOutline, from the root, so a refresh can match rows already on screen.
  const outlinePlan = (blocks) => {
    const specs = [];
    let more = 0;
    let n = 0;
    const walk = (list, depth, parentUid) => {
      for (const blk of list || []) {
        const s = childString(blk);
        if (skipChildString(s)) continue;
        const uid = childUid(blk);
        const kids = isRoamTableString(s) ? [] : childKids(blk);
        const hasKids = kids.length > 0;
        const folded = blk.open === false && hasKids;
        if (n >= OUTLINE_CAP) { more += 1 + (folded ? 0 : countRows(kids)); continue; }
        n += 1;
        specs.push({ uid, string: s, depth, parentUid, folded, hasKids, kids });
        if (hasKids && !folded) walk(kids, depth + 1, uid);
      }
    };
    walk(blocks, 0, null);
    return { specs, more };
  };
  const releaseRowRoot = (rec, uid, prow) => {
    const entry = rec.rowTable?.get(uid);
    if (entry?.plain) {
      rec.rowIO?.unobserve?.(entry.plain);
      rec.rowIOHeavy?.unobserve?.(entry.plain);
      rec.rowTable.delete(uid);
      rec.rowSched?.drop?.(uid);
    }
    const line = childWithClass(prow, "pxd-row");
    const live = [...(line?.children || [])].find((node) => node.classList?.contains("pxd-rs") || node.classList?.contains("pxd-embed-live") || node.classList?.contains("pxd-rs--board"));
    if (!live) return;
    try { live.__pxdEmbedMo?.disconnect(); } catch { /* already gone */ }
    try { host?.unmount?.(live.querySelector?.(".pxd-rs__live") || embedLive(live)); } catch { /* not a roam root */ }
    if (rec.pageRoots) rec.pageRoots = rec.pageRoots.filter((node) => node !== live);
    if (rec.roots) rec.roots = rec.roots.filter((node) => node !== live);
  };
  const patchRowString = (rec, prow, spec) => {
    const line = childWithClass(prow, "pxd-row");
    const still = line ? childWithClass(line, "pxd-block__plain--static") : null;
    if (still) {
      if (fastRowsOn() && isPlainRowString(spec.string)) {
        if (still.textContent !== spec.string) still.textContent = spec.string;
        return;
      }
      still.remove();
    }
    const entry = rec.rowTable?.get(spec.uid);
    if (entry?.plain?.isConnected !== false && entry?.plain) {
      const heavy = isHeavyRow(spec.string);
      if (entry.heavy !== heavy) rec.rowSched?.retarget?.(spec.uid, { heavy });
      entry.string = spec.string;
      entry.heavy = heavy;
      entry.plain.classList.toggle("pxd-block__plain--heavy", heavy);
      entry.plain.textContent = heavy ? "\u2026" : plainText(spec.string, Infinity);
      return;
    }
    const live = [...(line?.children || [])].find((node) => node.classList?.contains("pxd-rs") || node.classList?.contains("pxd-embed-live") || node.classList?.contains("pxd-rs--board"));
    if (isRoamTableString(spec.string) && live?.classList?.contains("pxd-roam-table")) return;
    const dropLive = () => {
      try { live.__pxdEmbedMo?.disconnect(); } catch { /* already gone */ }
      try { host?.unmount?.(live.querySelector?.(".pxd-rs__live") || embedLive(live)); } catch { /* not a roam root */ }
      if (rec.pageRoots) rec.pageRoots = rec.pageRoots.filter((node) => node !== live);
      if (rec.roots) rec.roots = rec.roots.filter((node) => node !== live);
      live.remove();
    };
    if (isRoamTableString(spec.string)) {
      if (live) dropLive();
      const node = mountTableHost(line, spec.uid);
      for (const name of ["pxd-rs", "pxd-block__text"]) node.classList.add(name);
      rec.pageRoots = [...(rec.pageRoots || []), node];
      rec.roots = [...(rec.roots || []), node];
      return;
    }
    if (live?.classList?.contains("pxd-roam-table")) {
      dropLive();
      addPlainRow(rec, line, spec.string, spec.uid);
      return;
    }
    const split = embedSplit(spec.string, embedOptsFor(spec.uid));
    if (!live) {
      if (split.posters.length) {
        const root = renderRoot(line, spec.string, "pxd-rs pxd-block__text", spec.uid);
        if (root.classList?.contains("pxd-embed-live") || root.querySelector?.(".pxd-rs__live")) {
          rec.pageRoots = [...(rec.pageRoots || []), root];
          rec.roots = [...(rec.roots || []), root];
        }
      } else addPlainRow(rec, line, spec.string, spec.uid);
      return;
    }
    if (live.classList.contains("pxd-embed-live") || live.classList.contains("pxd-rs--board") || split.posters.length) {
      try { live.__pxdEmbedMo?.disconnect(); } catch { /* already gone */ }
      try { host?.unmount?.(live.querySelector?.(".pxd-rs__live") || embedLive(live)); } catch { /* not a roam root */ }
      if (rec.pageRoots) rec.pageRoots = rec.pageRoots.filter((node) => node !== live);
      if (rec.roots) rec.roots = rec.roots.filter((node) => node !== live);
      live.remove();
      const root = renderRoot(line, spec.string, "pxd-rs pxd-block__text", spec.uid);
      if (root.classList?.contains("pxd-embed-live") || root.querySelector?.(".pxd-rs__live")) {
        rec.pageRoots = [...(rec.pageRoots || []), root];
        rec.roots = [...(rec.roots || []), root];
      }
      return;
    }
    const inner = childWithClass(live, "pxd-rs__live") || embedLive(live);
    if (inner && host?.renderString) {
      try { host.renderString(inner, spec.string); return; } catch { /* plain text below */ }
    }
    if (inner) inner.textContent = plainText(spec.string, Infinity);
  };
  const syncFold = (prow, spec) => {
    const fold = childWithClass(childWithClass(prow, "pxd-row"), "pxd-row__fold");
    if (fold) {
      fold.setAttribute("aria-expanded", spec.folded ? "false" : "true");
      fold.setAttribute("aria-label", spec.folded ? "Unfold" : "Fold");
    }
    prow.classList.toggle("pxd-prow--folded", spec.folded);
    const wrap = childWithClass(prow, "pxd-block__children");
    if (wrap) setHidden(wrap, spec.folded);
  };
  const reorderProws = (parent, rows) => {
    let tail = null;
    for (const child of parent.children || []) {
      if (!child.classList?.contains("pxd-prow")) { tail = child; break; }
    }
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const next = i + 1 < rows.length ? rows[i + 1] : tail;
      if (row.parentElement === parent && row.nextElementSibling === (next || null)) continue;
      if (next && next.parentElement === parent) parent.insertBefore(row, next);
      else parent.append(row);
    }
  };
  const syncTail = (parent, cls, text) => {
    let node = null;
    for (const child of [...(parent.children || [])]) if (child.classList?.contains(cls)) node = child;
    if (text == null) { node?.remove(); return node; }
    if (!node) return null;
    if (node.textContent !== text) node.textContent = text;
    return node;
  };
  // Keeps the row elements. A string, order, or depth change patches that row and leaves every other live root mounted.
  const patchPage = (rec, holder, p) => {
    const nextKey = pageKeyOf(p.blocks);
    if (nextKey === rec.pageKey) return [];
    const prevState = rec.rowState;
    const { specs, more } = outlinePlan(p.blocks);
    const byUid = new Map();
    for (const prow of holder.querySelectorAll?.(".pxd-prow") || []) {
      const uid = prow.getAttribute?.("data-uid");
      if (uid && !byUid.has(uid)) byUid.set(uid, prow);
    }
    const keep = new Set(specs.map((spec) => spec.uid));
    for (const [uid, prow] of [...byUid]) {
      if (keep.has(uid)) continue;
      releaseRowRoot(rec, uid, prow);
      if (prow.parentElement) prow.remove();
      byUid.delete(uid);
    }
    for (const spec of specs) {
      const prow = byUid.get(spec.uid);
      if (!prow) continue;
      const hasBtn = Boolean(childWithClass(childWithClass(prow, "pxd-row"), "pxd-row__fold"));
      if (hasBtn === spec.hasKids) continue;
      releaseRowRoot(rec, spec.uid, prow);
      if (prow.parentElement) prow.remove();
      byUid.delete(spec.uid);
    }
    rec.pageTitle = p.title || rec.pageTitle || "";
    rec.pageUid = p.uid || rec.pageUid || null;
    const bucket = { n: specs.length, more: 0, roots: [] };
    const created = new Set();
    for (const spec of specs) {
      if (byUid.has(spec.uid)) continue;
      const parent = spec.parentUid
        ? (childWithClass(byUid.get(spec.parentUid), "pxd-block__children") || holder)
        : holder;
      const row = buildOutlineRow(parent, spec, rec, bucket);
      byUid.set(spec.uid, row);
      created.add(spec.uid);
    }
    for (const spec of specs) {
      const prow = byUid.get(spec.uid);
      if (!prow || created.has(spec.uid)) continue;
      prow.__pxdKids = spec.kids;
      const prev = prevState.get(spec.uid);
      if (!prev || prev.string !== spec.string) patchRowString(rec, prow, spec);
      if (!prev || prev.folded !== spec.folded || prev.hasKids !== spec.hasKids) syncFold(prow, spec);
    }
    const groups = new Map();
    for (const spec of specs) {
      const prow = byUid.get(spec.uid);
      if (!prow) continue;
      const parent = spec.parentUid
        ? (childWithClass(byUid.get(spec.parentUid), "pxd-block__children") || holder)
        : holder;
      if (!groups.has(parent)) groups.set(parent, []);
      groups.get(parent).push(prow);
    }
    for (const [parent, rows] of groups) reorderProws(parent, rows);
    if (more) {
      const text = `+${more} more`;
      if (!syncTail(holder, "pxd-row__more", text)) moreRow(holder, more, rec.pageTitle, rec.pageUid);
    } else syncTail(holder, "pxd-row__more", null);
    if (!specs.length) {
      if (!syncTail(holder, "pxd-item__placeholder", "Empty page")) el("div", "pxd-item__placeholder", holder).textContent = "Empty page";
    } else syncTail(holder, "pxd-item__placeholder", null);
    const next = new Map();
    for (const spec of specs) next.set(spec.uid, { string: spec.string, depth: spec.depth, parentUid: spec.parentUid, folded: spec.folded, hasKids: spec.hasKids });
    rec.rowState = next;
    rec.pageKey = nextKey;
    if (bucket.roots.length) rec.pageRoots = [...(rec.pageRoots || []), ...bucket.roots];
    armLayoutWatch(rec);
    onPageLayout?.(rec.uid);
    return bucket.roots;
  };
  // UX3 A2: rows that fit the card at first paint render live (detail tier only; bodies do not mount below it).
  const FIRST_SCREEN_MAX = 24;
  const firstScreenRows = (rec) => {
    if (lod !== "detail" || speedOf().richRows === false) return 0;
    const h = Number(rec?.rect?.h || lastBoard?.items.get(rec?.uid)?.h) || 0;
    return Math.min(FIRST_SCREEN_MAX, Math.ceil(h / KID_ROW_H) + 1);
  };
  // UX4 B6: a page card that turns detail before the content pass reaches it was an empty box for up to seconds on a
  // big board (zoom-in from overview). Its last outline is still cached: paint those rows as plain text at once. The
  // real mount replaces them in the same task (mountContentBody clears and paints synchronously), so the card never
  // shows an empty body between them. No Roam roots, no listeners, no data-pxd-row (not an arrow target).
  // The last outline each page card painted. Kept after the page watch (and outlineCache) is released at overview: a
  // preview may be stale, the mount that replaces it is not. Insertion order is the LRU.
  const previewRows = new Map();
  const PREVIEW_TITLES = 600;
  const notePreview = (title, blocks) => {
    if (!title || !Array.isArray(blocks) || !blocks.length || speedOf().steadyRows === false) return;
    previewRows.delete(title);
    previewRows.set(title, blocks);
    if (previewRows.size > PREVIEW_TITLES) previewRows.delete(previewRows.keys().next().value);
  };
  const PREVIEW_DEPTH = 6;
  const PREVIEW_CAP = 80;
  // PXD-4: the first zoom-in of a session has no painted outline yet. The board's ref read already pulled the page
  // (host session cache), so the preview paints that instead of an empty box. Never a Roam read.
  const PREVIEW_SEED_ROWS = 4 * FIRST_SCREEN_MAX;
  const seededRows = (item) => {
    if (speedOf().seedRows === false) return null;
    let got = null;
    try { got = host?.cachedPageOutline?.(item.target?.title || item.title, PREVIEW_SEED_ROWS); } catch { got = null; }
    return got?.exists && Array.isArray(got.blocks) ? got.blocks : null;
  };
  const paintPagePreview = (rec, item) => {
    if (lod !== "detail" || item?.kind !== "page" || !rec?.body || speedOf().steadyRows === false) return false;
    if (mounted.has(rec.uid) || editing?.uid === rec.uid || item.collapsed || item.open === false) return false;
    if (rec.body.firstElementChild || rec.body.children?.length) return false;
    if (cardFocus.has(rec.uid) || (Array.isArray(item?.focus) && item.focus.length)) return false;
    let blocks = previewRows.get(item.title);
    if (!blocks?.length) blocks = seededRows(item);
    if (!blocks) return false;
    const holder = el("div", "pxd-item__page pxd-item__page--preview", rec.body);
    holder.setAttribute("aria-hidden", "true");
    const rows = firstScreenRows(rec) || 12;
    let left = rows;
    const walk = (parent, list, depth) => {
      for (const c of list || []) {
        if (left <= 0) return;
        const str = childString(c);
        if (skipChildString(str)) continue;
        left -= 1;
        const row = el("div", "pxd-block pxd-prow", parent);
        const line = el("div", "pxd-row", row);
        holdHeight(line, KID_ROW_H);
        const kids = childKids(c);
        if (kids.length || c.kids > 0) el("span", "pxd-row__fold", line);
        el("span", "pxd-outline__bullet", line);
        el("div", "pxd-block__text pxd-block__plain", line).textContent = isHeavyRow(str) ? "\u2026" : plainText(str, Infinity);
        if (kids.length && c.open !== false && depth < PREVIEW_DEPTH) walk(el("div", "pxd-block__children", row), kids, depth + 1);
      }
    };
    walk(holder, blocks, 0);
    // As the mount: a page with no row to show (a cached page with no children) reads "Empty page".
    if (left === rows) el("div", "pxd-item__placeholder", holder).textContent = "Empty page";
    return true;
  };
  // SW6: instant lightweight preview for note and highlight cards as well as page cards, using only already-in-memory
  // data (zero Roam reads, zero React roots). Replaced atomically when mountContentBody runs on the next slice.
  const paintCardPreview = (rec, item) => {
    if (!item) return false;
    if (item.kind === "page") return paintPagePreview(rec, item);
    if (lod !== "detail" || !rec?.body || speedOf().steadyRows === false) return false;
    if (mounted.has(rec.uid) || editing?.uid === rec.uid || item.collapsed) return false;
    if (rec.body.firstElementChild || rec.body.children?.length) return false;
    if (cardFocus.has(rec.uid)) return false;
    if (item.kind === "highlight" && item.highlight?.text && item.highlight.image !== true) {
      const holder = el("div", "pxd-item__card-preview", rec.body);
      holder.setAttribute("aria-hidden", "true");
      const bar = el("div", "pxd-highlight-bar", holder);
      bar.setAttribute("data-color", String(item.highlight.color || ""));
      el("div", "pxd-item__string pxd-highlight-quote", holder).textContent = plainText(item.highlight.text, 600);
      return true;
    }
    if (item.kind === "note" && !item.tableUid && !item.mind && !isQueryString(item.string) && !isRoamTableString(item.string)) {
      const kids = item.kids ? visibleKids(item.content) : [];
      const text = plainText(item.string || "", 400);
      if (!kids.length && !text) return false;
      const holder = el("div", "pxd-item__card-preview", rec.body);
      holder.setAttribute("aria-hidden", "true");
      if (kids.length) {
        const rows = firstScreenRows(rec) || 12;
        let left = rows;
        const walk = (parent, list, depth) => {
          for (const c of list || []) {
            if (left <= 0) return;
            const str = childString(c);
            if (skipChildString(str)) continue;
            left -= 1;
            const row = el("div", "pxd-block pxd-outline", parent);
            const line = el("div", "pxd-outline__line", row);
            holdHeight(line, KID_ROW_H);
            el("span", "pxd-outline__bullet", line);
            el("div", "pxd-block__text pxd-block__plain", line).textContent = isHeavyRow(str) ? "\u2026" : plainText(str, 240);
            const sub = childKids(c);
            if (sub.length && childIsOpen(c) && depth < 3) walk(el("div", "pxd-block__children", row), sub, depth + 1);
          }
        };
        walk(holder, kids, 0);
      } else if (text.includes("\n") || text.length > 60) {
        el("div", "pxd-item__string pxd-block__plain", holder).textContent = text;
      } else {
        holder.remove();
        return false;
      }
      return true;
    }
    return false;
  };
  // First paint builds the outline. A later refresh patches rows in place.
  const paintPage = (rec, holder, p) => {
    rec.pageBlocks = p?.blocks || [];
    if (p?.exists) notePreview(p.title || rec.pageTitle, p.blocks);
    const focusUid = cardFocus.get(rec.uid) || "";
    const focused = focusUid ? findBlock(rec.pageBlocks, focusUid, outlineRead) : null;
    if (focused) {
      startRows();
      const old = new Set(rec.pageRoots || []);
      for (const node of old) {
        try { node.__pxdEmbedMo?.disconnect(); } catch { /* already gone */ }
        try { host?.unmount?.(node.querySelector?.(".pxd-rs__live") || embedLive(node)); } catch { /* not a roam root */ }
      }
      if (old.size && rec.roots) rec.roots = rec.roots.filter((node) => !old.has(node));
      startRowSched(rec);
      holder.replaceChildren();
      rec.pageRoots = [];
      rec.rowState = new Map();
      rec.pageTitle = p?.title || rec.pageTitle || "";
      rec.pageUid = p?.uid || rec.pageUid || null;
      rec.pageKey = `focus:${focusUid}`;
      paintCrumb(holder, { uid: rec.uid, string: rec.pageTitle, title: rec.pageTitle, kind: "page" }, focused.trail);
      const b = { n: 0, more: 0, roots: [], live: liveRowsFor(rec), soon: soonRowsFor(rec) };
      renderOutline(holder, [focused.block], b, rec);
      markZoomed(holder.querySelector?.(`[data-pxd-row="${focusUid}"]`)?.parentElement);
      rec.pageRoots = [...b.roots];
      onPageLayout?.(rec.uid);
      return b.roots;
    }
    const item = lastBoard?.items.get(rec.uid);
    const cardFocusUids = Array.isArray(item?.focus) && item.focus.length ? item.focus : null;
    if (!cardFocusUids && p?.exists && rec.rowState?.size && holder.querySelector?.(".pxd-prow") && !holder.querySelector?.(".pxd-card-focus-bar")) return patchPage(rec, holder, p);
    startRows();
    const old = new Set(rec.pageRoots || []);
    for (const node of old) {
      try { node.__pxdEmbedMo?.disconnect(); } catch { /* already gone */ }
      try { host?.unmount?.(node.querySelector?.(".pxd-rs__live") || embedLive(node)); } catch { /* not a roam root */ }
    }
    if (old.size && rec.roots) rec.roots = rec.roots.filter((node) => !old.has(node));
    startRowSched(rec);
    holder.replaceChildren();
    rec.pageRoots = [];
    rec.rowState = new Map();
    rec.pageTitle = p?.title || rec.pageTitle || "";
    if (!p?.exists) {
      rec.pageKey = "";
      el("div", "pxd-item__placeholder", holder).textContent = "Empty page";
      onPageLayout?.(rec.uid);
      return [];
    }
    rec.pageUid = p.uid || null;
    const summary = cardFocusUids ? summarizeCardFocus(p.blocks || [], cardFocusUids) : null;
    const shownBlocks = summary ? summary.blocks : (p.blocks || []);
    rec.pageKey = summary ? `cFocus:${cardFocusUids.join(",")}|${pageKeyOf(shownBlocks)}` : pageKeyOf(p.blocks);
    if (summary) paintFocusBar(holder, rec.uid, summary.label);
    const b = { n: 0, more: 0, roots: [], live: liveRowsFor(rec), soon: soonRowsFor(rec) };
    if (summary?.allDeleted) {
      el("div", "pxd-card-focus-empty", holder).textContent = "Chosen blocks were removed from this page.";
    } else {
      renderOutline(holder, shownBlocks, b, rec);
      if (!b.n) el("div", "pxd-item__placeholder", holder).textContent = "Empty page";
      if (b.more) moreRow(holder, b.more, rec.pageTitle, rec.pageUid);
    }
    rec.pageRoots = [...b.roots];
    rec.primed = primeRows(rec);
    armLayoutWatch(rec);
    onPageLayout?.(rec.uid);
    return b.roots;
  };

  // BA-3: where a page card row sits, relative to the card top, in world px (screen px / zoom). Null when the card
  // has no rendered outline to measure (not mounted, editing, map tier): the edge then keeps its plain side point.
  const round1 = (n) => Math.round(n * 10) / 10;
  const fracParts = (frac) => {
    if (!frac) return null;
    const v = Array.isArray(frac) ? frac : [frac.rx, frac.ry, frac.rw, frac.rh];
    if (v.length !== 4 || v.some((n) => !Number.isFinite(Number(n)))) return null;
    const [rx, ry, rw, rh] = v.map(Number);
    if (rw <= 0 || rh <= 0) return null;
    return { rx, ry, rw, rh };
  };
  const placeFrac = (node, frac) => {
    const f = fracParts(frac);
    if (!f) return;
    node.style.left = `${f.rx * 100}%`;
    node.style.top = `${f.ry * 100}%`;
    node.style.width = `${f.rw * 100}%`;
    node.style.height = `${f.rh * 100}%`;
  };
  const regionLayerSig = (layer) => [
    layer?.style?.left || "",
    layer?.style?.top || "",
    layer?.style?.width || "",
    layer?.style?.height || "",
    layer?.style?.visibility || "",
    layer?.getAttribute?.("data-pxd-wait") || "",
  ].join("|");
  const imageDecoded = (img) => (Number(img?.naturalWidth) || 0) > 0 && (Number(img?.naturalHeight) || 0) > 0;
  // An image that has not decoded must not cover the media host. Wait, collapsed, until load.
  const placeRegionLayer = (layer, hostEl, img) => {
    if (!layer || !hostEl) return;
    if (img && !imageDecoded(img)) {
      layer.setAttribute("data-pxd-wait", "1");
      layer.style.visibility = "hidden";
      layer.style.inset = "auto";
      layer.style.left = "0";
      layer.style.top = "0";
      layer.style.width = "0";
      layer.style.height = "0";
      return;
    }
    layer.removeAttribute?.("data-pxd-wait");
    layer.style.visibility = "";
    const painted = img ? paintedRectOfElement(img, { zoom: zoomCache || 1 }) : null;
    const hostBox = hostEl.getBoundingClientRect?.();
    const apart = painted && hostBox?.width > 0 && hostBox?.height > 0
      && (Math.abs(painted.left - hostBox.left) > 0.5 || Math.abs(painted.top - hostBox.top) > 0.5
        || Math.abs(painted.width - hostBox.width) > 0.5 || Math.abs(painted.height - hostBox.height) > 0.5);
    if (apart) {
      layer.style.inset = "auto";
      layer.style.left = `${((painted.left - hostBox.left) / hostBox.width) * 100}%`;
      layer.style.top = `${((painted.top - hostBox.top) / hostBox.height) * 100}%`;
      layer.style.width = `${(painted.width / hostBox.width) * 100}%`;
      layer.style.height = `${(painted.height / hostBox.height) * 100}%`;
      return;
    }
    layer.style.inset = "";
    layer.style.left = "";
    layer.style.top = "";
    layer.style.width = "";
    layer.style.height = "";
  };
  const armRegionPlace = (rec, hostEl, img, layer) => {
    if (rec.regionPlace && rec.regionPlace.img === img && rec.regionPlace.host === hostEl && rec.regionPlace.layer === layer) return;
    dropRegionPlace(rec);
    const w = { img, host: hostEl, layer, queued: false, cancel: null, off: null };
    const offs = [];
    const placeNow = () => {
      if (disposed || layer.isConnected === false || rec.regionPlace !== w) return;
      const before = regionLayerSig(layer);
      placeRegionLayer(layer, hostEl, img);
      if (regionLayerSig(layer) !== before) onPageLayout?.(rec.uid);
    };
    const queue = () => {
      if (w.queued || disposed || rec.regionPlace !== w) return;
      w.queued = true;
      w.cancel = frameLater(() => {
        w.queued = false;
        w.cancel = null;
        placeNow();
      });
    };
    if (img && (!imageDecoded(img) || img.complete === false)) {
      const onLoad = () => placeNow();
      img.addEventListener?.("load", onLoad);
      offs.push(() => img.removeEventListener?.("load", onLoad));
    }
    const RO = doc.defaultView?.ResizeObserver || globalThis.ResizeObserver;
    if (typeof RO === "function") {
      try {
        const ro = new RO(() => queue());
        if (img) ro.observe(img);
        if (hostEl && hostEl !== img) ro.observe(hostEl);
        offs.push(() => { try { ro.disconnect(); } catch { /* already off */ } });
      } catch { /* no observer */ }
    }
    w.off = () => { for (const fn of offs) { try { fn(); } catch { /* already off */ } } };
    rec.regionPlace = w;
    regionRecs.add(rec);
  };
  // No region layer on the board: nothing to read. Otherwise only the shells in regionRecs, with the layer, host and
  // picture armRegionPlace kept; a layer that left its card body (a cleared or remounted body) is skipped.
  const refreshRegionLayers = () => {
    if (!regionRecs.size) return;
    for (const rec of [...regionRecs]) {
      const w = rec.regionPlace;
      if (!w || shells.get(rec.uid) !== rec) { regionRecs.delete(rec); continue; }
      const layer = w.layer;
      const hostEl = layer?.parentElement;
      if (!hostEl || !rec.body || (hostEl !== rec.body && !rec.body.contains?.(hostEl))) continue;
      let img = w.img;
      if (img && img !== hostEl && img.parentElement && !hostEl.contains?.(img)) img = null;
      if (!img || !img.parentElement) img = hostEl.matches?.("img") ? hostEl : hostEl.querySelector?.("img");
      const before = regionLayerSig(layer);
      placeRegionLayer(layer, hostEl, img);
      if (regionLayerSig(layer) !== before) onPageLayout?.(rec.uid);
    }
  };
  // Outlines for image regions and corner marks for PDF pins. Page cards do not get either.
  const syncEndpointHits = (rec, nodes) => {
    if (!rec?.body || rec.pageHolder) return;
    const { regions, pins } = endpointHitsOf(nodes);
    const readMode = Boolean(rec.el?.classList?.contains("pxd-pdf-live"));
    let hostEl = rec.body.querySelector?.(".pxd-item__media") || null;
    if (!hostEl && readMode) {
      const page = rec.pdfReader?.querySelector?.("img, canvas");
      hostEl = page?.parentElement || rec.pdfReader || rec.body;
    } else if (!hostEl) {
      hostEl = rec.body.querySelector?.(".pxd-pdf-cover") || rec.body;
    }
    let layer = null;
    for (const child of hostEl.children || []) {
      if (child.classList?.contains("pxd-region-hits")) { layer = child; break; }
    }
    if (!regions.length && !pins.length) {
      dropRegionPlace(rec);
      layer?.remove();
      return;
    }
    if (!layer) layer = el("div", "pxd-region-hits", hostEl);
    else if (layer.parentElement !== hostEl) hostEl.append(layer);
    const img = hostEl.matches?.("img") ? hostEl : hostEl.querySelector?.("img");
    const beforePlace = regionLayerSig(layer);
    placeRegionLayer(layer, hostEl, img);
    if (regionLayerSig(layer) !== beforePlace) onPageLayout?.(rec.uid);
    armRegionPlace(rec, hostEl, img, layer);
    layer.replaceChildren();
    const areaOf = (region) => {
      const f = fracParts(region.frac);
      return f ? f.rw * f.rh : 1;
    };
    const ordered = regions.slice().sort((a, b) => areaOf(b) - areaOf(a));
    for (const region of ordered) {
      const hit = el("div", "pxd-region-hit", layer);
      hit.setAttribute("data-pxd-region", region.uid);
      const f = fracParts(region.frac);
      if (f) hit.setAttribute("data-pxd-area", String(f.rw * f.rh));
      placeFrac(hit, region.frac);
      if (region.poly?.length >= 3 && f) {
        hit.classList.add("pxd-region-hit--poly");
        const clip = polygonClipInBox(f, region.poly);
        if (clip) hit.style.clipPath = clip;
        const svg = doc.createElementNS?.("http://www.w3.org/2000/svg", "svg") || doc.createElement("svg");
        svg.setAttribute("viewBox", "0 0 100 100");
        svg.setAttribute("preserveAspectRatio", "none");
        svg.style.cssText = "position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none";
        const shape = doc.createElementNS?.("http://www.w3.org/2000/svg", "polygon") || doc.createElement("polygon");
        shape.setAttribute("points", region.poly.map((p) => `${((p.x - f.rx) / f.rw) * 100},${((p.y - f.ry) / f.rh) * 100}`).join(" "));
        shape.setAttribute("fill", "transparent");
        shape.setAttribute("stroke", "currentColor");
        shape.setAttribute("stroke-width", "1.5");
        shape.setAttribute("vector-effect", "non-scaling-stroke");
        svg.append(shape);
        hit.append(svg);
      }
    }
    pins.forEach((pin, i) => {
      const hit = el("div", "pxd-pin-hit", layer);
      hit.setAttribute("data-pxd-pin", pin.uid);
      if (readMode && fracParts(pin.frac)) placeFrac(hit, pin.frac);
      else {
        hit.style.width = "10px";
        hit.style.height = "10px";
        hit.style.right = `${6 + i * 14}px`;
        hit.style.top = "6px";
        hit.style.left = "auto";
      }
    });
  };
  const markOf = (rec, rowUid) => {
    const root = rec?.el;
    if (!root?.querySelectorAll || !rowUid) return null;
    for (const node of root.querySelectorAll("[data-pxd-region], [data-pxd-pin]")) {
      if (node.getAttribute("data-pxd-region") === rowUid || node.getAttribute("data-pxd-pin") === rowUid) return node;
    }
    return null;
  };
  // Margin notes BE: the painted boxes of one highlight inside a live clipping (one per line of the highlight).
  // BFB-3: only a clipping card with a mounted face is looked in, and only inside that face: a row-arrow end on any
  // other card costs no query here.
  const clipMarksOf = (rec, uid) => {
    const face = rec?.clipping ? rec.clipOff?.el : null;
    if (!face?.querySelectorAll || !uid) return [];
    const out = [];
    for (const node of face.querySelectorAll(".pxd-clip__mark")) if (node.getAttribute("data-uid") === uid) out.push(node);
    return out;
  };
  // Margin notes BE-4: ^^span^^ ends. The block a card's text belongs to: a child row's own uid, else the card's target
  // block (or the card itself when it is its own block). Roam's nodes are only read, never marked.
  const SPAN_SKIP = ".rm-block-ref, .rm-embed-container, .pxd-embed-live, .pxd-item__editor, .pxd-clip";
  const ownBlockOf = (uid) => {
    const item = lastBoard?.items.get(uid);
    if (!item || item.type !== "card") return "";
    return item.target?.kind === "block" && item.target.uid ? item.target.uid : item.target?.kind === "self" ? uid : "";
  };
  // The block's own rendered highlights inside the card, in document order (not those of a nested row, a block ref, an
  // embed or the editor).
  const ownSpanEls = (rec, blockUid) => {
    const body = rec?.body;
    if (!body?.querySelectorAll || !blockUid || rec.pageHolder || editing?.uid === rec.uid) return [];
    const own = ownBlockOf(rec.uid);
    const row = blockUid === own ? null : body.querySelector?.(`[data-pxd-row="${blockUid}"]`);
    if (blockUid !== own && !row) return [];
    const out = [];
    for (const node of body.querySelectorAll(".rm-highlight")) {
      const skip = node.closest?.(SPAN_SKIP);
      if (skip && rec.el.contains?.(skip)) continue;
      const near = node.closest?.("[data-pxd-row]");
      const mine = near && rec.el.contains?.(near) ? near : null;
      if (mine !== row) continue;
      out.push(node);
    }
    return out;
  };
  const blockStringOf = (rec, blockUid) => {
    let s = null;
    try { s = host?.blockString?.(blockUid); } catch { s = null; }
    if (typeof s === "string") return s;
    const item = lastBoard?.items.get(rec?.uid);
    return blockUid === rec?.uid && typeof item?.string === "string" ? item.string : "";
  };
  // BFB-2: what a card block's spans are, { els, match }. Inside a connect drag (beginSpanDrag to endSpanDrag) each
  // card block is read once: its own highlight nodes, its string and the match stay until the drag ends. Outside a drag
  // every ask reads afresh, so a settle never sees an old string.
  let spanDrag = null; // Map `${card}|${block}` -> facts, or null outside a drag
  const spanWork = { reads: 0, matches: 0 };
  const spanFacts = (rec, blockUid) => {
    const key = `${rec.uid}|${blockUid}`;
    const kept = spanDrag?.get(key);
    if (kept && kept.els.every((n) => n.isConnected !== false)) return kept;
    const els = ownSpanEls(rec, blockUid);
    let match = null;
    if (els.length) {
      spanWork.reads += 1;
      const string = blockStringOf(rec, blockUid);
      spanWork.matches += 1;
      match = spanMatch(string, els.map((n) => String(n.textContent || "")));
    }
    const facts = { els, match };
    spanDrag?.set(key, facts);
    return facts;
  };
  const beginSpanDrag = () => { if (!spanDrag) spanDrag = new Map(); };
  const endSpanDrag = () => { spanDrag = null; };
  const rectsOf = (node) => {
    let list = [];
    try { list = [...(node.getClientRects?.() || [])]; } catch { list = []; }
    if (!list.length) { const r = node.getBoundingClientRect?.(); if (r) list = [r]; }
    return list.filter((r) => r && r.width > 0 && r.height > 0);
  };
  // The span under a client point in this card: { block, quote, index } or null. Only a connect gesture asks.
  // `hitEl`: the highlight node the caller already found under the point (no second hit test then).
  const spanAt = (uid, client, hitEl = null) => {
    const rec = shells.get(uid);
    if (!rec?.body || !client) return null;
    const own = ownBlockOf(uid);
    if (!own) return null;
    const hit = hitEl && rec.el.contains?.(hitEl) ? hitEl
      : doc.elementsFromPoint?.(client.x, client.y)?.find?.((n) => n?.classList?.contains?.("rm-highlight") && rec.el.contains?.(n));
    const near = hit?.closest?.("[data-pxd-row]");
    const blockUid = near && rec.el.contains?.(near) ? near.getAttribute?.("data-pxd-row") || "" : own;
    if (!blockUid) return null;
    const { els, match } = spanFacts(rec, blockUid);
    if (!els.length) return null;
    const quotes = match?.quotes;
    if (!quotes) return null;
    const at = spanAtPoint(els.map(rectsOf), client.x, client.y);
    if (at < 0 || !quotes[at]) return null;
    return { block: blockUid, quote: quotes[at], index: at, row: blockUid === own ? "" : blockUid };
  };
  const spanElOf = (rec, blockUid, quote) => {
    const { els, match } = spanFacts(rec, blockUid);
    if (!els.length) return null;
    const at = spanIndexIn(match, quote);
    return at >= 0 ? els[at] : null;
  };
  const measureSpan = (rec, blockUid, quote) => {
    const node = rec ? spanElOf(rec, blockUid, quote) : null;
    if (!node) return null;
    return spanMeasure({
      card: rec.el.getBoundingClientRect(),
      body: rec.body.getBoundingClientRect(),
      rects: rectsOf(node),
      zoom: zoomCache || 1,
    });
  };
  // Our own outline over a span (Roam's node is not touched): one box per line, inside the card element.
  const spanOutlines = new Map(); // `${card}|${block}|${quote}` -> { node, states: Set }
  const setSpanState = (uid, blockUid, quote, state, on) => {
    const key = `${uid}|${blockUid}|${quoteKey(quote)}`;
    let rec = spanOutlines.get(key);
    if (on) {
      if (!rec) { rec = { node: null, states: new Set() }; spanOutlines.set(key, rec); }
      rec.states.add(state);
    } else if (rec) rec.states.delete(state);
    if (!rec) return false;
    const shell = shells.get(uid);
    const span = rec.states.size && shell ? spanElOf(shell, blockUid, quote) : null;
    if (!span) {
      rec.node?.remove?.();
      rec.node = null;
      if (!rec.states.size) spanOutlines.delete(key);
      return false;
    }
    if (!rec.node || rec.node.parentNode !== shell.el) {
      rec.node?.remove?.();
      rec.node = el("div", "pxd-span-ol", shell.el);
      rec.node.setAttribute("aria-hidden", "true");
    }
    const z = zoomCache || 1;
    const card = shell.el.getBoundingClientRect();
    const boxes = rectsOf(span).map((r) => ({ x: (r.left - card.left) / z, y: (r.top - card.top) / z, w: r.width / z, h: r.height / z }));
    rec.node.replaceChildren();
    for (const b of boxes) {
      const box = el("div", "pxd-span-ol__box", rec.node);
      box.style.transform = `translate(${round1(b.x)}px, ${round1(b.y)}px)`;
      box.style.width = `${round1(b.w)}px`;
      box.style.height = `${round1(b.h)}px`;
    }
    for (const s of ["target", "hot", "on"]) rec.node.classList.toggle(`pxd-span-ol--${s}`, rec.states.has(s));
    return true;
  };
  const measureClipMarks = (rec, nodes) => {
    const face = nodes[0]?.closest?.(".pxd-clip");
    if (!face) return null;
    return clipMarkMeasure({
      card: rec.el.getBoundingClientRect(),
      face: face.getBoundingClientRect(),
      clipTo: rec.body?.getBoundingClientRect?.() || null,
      marks: nodes.map((n) => n.getBoundingClientRect()),
      zoom: zoomCache || 1,
    });
  };
  const measureMarked = (rec, mark) => {
    const pin = Boolean(mark.getAttribute?.("data-pxd-pin"));
    const live = Boolean(rec.el?.classList?.contains("pxd-pdf-live"));
    if (pin && !live) return { pin: true, face: true };
    const z = zoomCache || 1;
    const card = rec.el.getBoundingClientRect();
    const r = mark.getBoundingClientRect();
    if (pin && live && r.width > 16 && r.height > 16) {
      return {
        region: true,
        pin: true,
        frac: { rx: 0, ry: 0, rw: 1, rh: 1 },
        image: {
          x: (r.left - card.left) / z,
          y: (r.top - card.top) / z,
          w: r.width / z,
          h: r.height / z,
        },
      };
    }
    if (pin) return { pin: true, face: true };
    const media = rec.el.querySelector?.(".pxd-item__media") || rec.body;
    const mb = media?.getBoundingClientRect?.() || card;
    const w = mb.width || 1;
    const h = mb.height || 1;
    const frac = {
      rx: (r.left - mb.left) / w,
      ry: (r.top - mb.top) / h,
      rw: (r.width || 0) / w,
      rh: (r.height || 0) / h,
    };
    return {
      region: true,
      frac,
      poly: polyOfMark(mark, frac),
      image: {
        x: (mb.left - card.left) / z,
        y: (mb.top - card.top) / z,
        w: mb.width / z,
        h: mb.height / z,
      },
    };
  };
  // Polygon vertices are 0–100 inside the hit (the bbox). Store them as fractions of the same box as `frac`.
  const polyOfMark = (mark, frac) => {
    if (!frac || !(frac.rw > 0) || !(frac.rh > 0)) return null;
    const raw = mark.querySelector?.("polygon")?.getAttribute?.("points") || "";
    if (!raw.trim()) return null;
    const pts = [];
    for (const pair of raw.trim().split(/\s+/)) {
      const bits = pair.split(",");
      const px = Number(bits[0]);
      const py = Number(bits[1]);
      if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
      pts.push({ x: frac.rx + (px / 100) * frac.rw, y: frac.ry + (py / 100) * frac.rh });
    }
    return pts.length >= 3 ? pts : null;
  };
  // UX4 C1 (speed flag childEndMark): a note or block card's child row is an arrow end like a page card's row. The end
  // sits on the row's own line (the row element also holds its children). A folded card has no row: the arrow keeps the
  // card edge and the edge layer draws the child mark (foldedChild).
  const childEndOn = () => speedOf().childEndMark !== false;
  const noteRowOf = (rec, rowUid) => {
    if (!rec?.body || rec.pageHolder || !rowUid || rowUid === rec.uid || !childEndOn() || tableHostOf(rec)) return null;
    const row = rec.body.querySelector?.(`[data-pxd-row="${rowUid}"]`);
    if (!row || row.closest?.(".pxd-item__editor")) return null;
    return childWithClass(row, "pxd-outline__line") || row;
  };
  const noteLayoutDue = new Set();
  const pingNoteLayout = (rec) => {
    if (!rec || rec.pageHolder || !layoutSet.has(rec.uid) || !childEndOn() || noteLayoutDue.has(rec.uid)) return;
    noteLayoutDue.add(rec.uid);
    frameLater(() => {
      noteLayoutDue.delete(rec.uid);
      if (!disposed && shells.get(rec.uid) === rec) onPageLayout?.(rec.uid);
    });
  };
  const foldedChild = (uid, rowUid) => {
    const rec = shells.get(uid);
    const item = lastBoard?.items.get(uid);
    if (!rec || !item || !rowUid || rowUid === uid || !childEndOn() || rec.pageHolder || !isKidsCard(item)) return false;
    if (item.target?.kind === "block" && item.target.uid === rowUid) return false;
    if (tableHostOf(rec)) return false;
    return !noteRowOf(rec, rowUid);
  };
  const setKidsTarget = (uid, color, on) => {
    const btn = shells.get(uid)?.kidsBtn;
    if (!btn) return;
    btn.classList.toggle("pxd-kids--target", Boolean(on));
    if (on && color) btn.style.setProperty("--pxd-kids-dot", color);
    else btn.style.removeProperty("--pxd-kids-dot");
  };
  const measureRow = (uid, rowUid, quote = "") => {
    const mindItem = lastBoard?.items.get(uid);
    if (mindItem?.mind) return mindRowMeasure(mindItem, rowUid);
    const rec = shells.get(uid);
    // Margin notes BE-4: an end on words measures the span only; a span that is not rendered falls back to the card.
    if (quote) return measureSpan(rec, rowUid, quote);
    const marked = rec ? markOf(rec, rowUid) : null;
    if (marked) return measureMarked(rec, marked);
    const clipMarks = rec ? clipMarksOf(rec, rowUid) : [];
    if (clipMarks.length) return measureClipMarks(rec, clipMarks);
    const table = rec && !rec.pageHolder && editing?.uid !== uid ? tableHostOf(rec) : null;
    if (table) return measureCell({ card: rec.el, host: table, body: rec.body, uid: rowUid, zoom: zoomCache || 1, pullTree: host?.pullTree });
    if (rec && !rec.pageHolder && editing?.uid !== uid) {
      const line = noteRowOf(rec, rowUid);
      if (!line) return null;
      const r = line.getBoundingClientRect();
      if (!r || (!r.width && !r.height)) return null;
      const z = zoomCache || 1;
      const card = rec.el.getBoundingClientRect();
      const body = rec.body.getBoundingClientRect();
      return { bodyTop: round1((body.top - card.top) / z), bodyBottom: round1((body.bottom - card.top) / z), rowTop: round1((r.top - card.top) / z), rowHeight: round1(r.height / z), rowLeft: round1((r.left - card.left) / z), rowRight: round1((r.right - card.left) / z), rendered: true };
    }
    const holder = rec?.pageHolder;
    if (!rec?.body || !holder || holder.isConnected === false || editing?.uid === uid || !rec.pageKey) return null;
    const z = zoomCache || 1;
    const card = rec.el.getBoundingClientRect();
    const body = rec.body.getBoundingClientRect();
    const out = { bodyTop: round1((body.top - card.top) / z), bodyBottom: round1((body.bottom - card.top) / z) };
    const row = holder.querySelector?.(`[data-pxd-row="${rowUid}"]`);
    const r = row ? row.getBoundingClientRect() : null;
    if (!r || (!r.width && !r.height)) return { ...out, rowTop: null, rowHeight: 0, rendered: false };
    const cardLeft = card.left;
    return { ...out, rowTop: round1((r.top - card.top) / z), rowHeight: round1(r.height / z), rowLeft: round1((r.left - cardLeft) / z), rowRight: round1((r.right - cardLeft) / z), rendered: true };
  };
  // RF-2: rows that a block arrow ends on carry a persistent mark (class, edge color, edge uids, tooltip text).
  // `entries` = [{ card, row, edges: [uid], color, tip }]; rows marked before and absent now are cleared.
  const markedRows = new Set();
  const rowOf = (uid, rowUid) => {
    const rec = shells.get(uid);
    if (rec?.pageHolder) return rec.pageHolder.querySelector?.(`[data-pxd-row="${rowUid}"]`) ?? null;
    const note = noteRowOf(rec, rowUid);
    if (note) return note;
    const table = tableHostOf(rec);
    return table ? findCell(table, rowUid, { pullTree: host?.pullTree }) : null;
  };
  const unmarkRow = (row) => {
    row.classList.remove("pxd-row--linked", "pxd-row--hot");
    row.removeAttribute("data-pxd-hot");
    row.style.removeProperty("--pxd-row-line");
    row.removeAttribute("data-pxd-edges");
    row.removeAttribute("data-tip");
    row.removeAttribute("data-tip-extra");
  };
  const markRows = (entries) => {
    const keep = new Set();
    for (const en of entries || []) {
      const row = rowOf(en.card, en.row);
      if (!row) continue;
      keep.add(row);
      row.classList.add("pxd-row--linked");
      if (en.color) row.style.setProperty("--pxd-row-line", en.color); else row.style.removeProperty("--pxd-row-line");
      row.setAttribute("data-pxd-edges", en.edges.join(" "));
      row.setAttribute("data-tip", "edge.row");
      row.setAttribute("data-tip-extra", en.tip || "");
      markedRows.add(row);
    }
    for (const row of [...markedRows]) {
      if (keep.has(row)) continue;
      markedRows.delete(row);
      unmarkRow(row);
    }
  };
  const setRegionOn = (uid, rowUid, on) => {
    const rec = shells.get(uid);
    const mark = markOf(rec, rowUid);
    mark?.classList?.toggle("pxd-region-hit--on", Boolean(on));
    if (!mark) for (const node of clipMarksOf(rec, rowUid)) node.classList.toggle("pxd-clip__mark--on", Boolean(on));
  };
  const setRegionExt = (regionUid, on) => {
    if (!regionUid) return;
    for (const rec of shells.values()) {
      const mark = markOf(rec, regionUid);
      if (!mark) continue;
      mark.classList.toggle("pxd-region-hit--ext", Boolean(on));
    }
  };
  const setRowHot = (uid, rowUid, on) => {
    const mark = markOf(shells.get(uid), rowUid);
    if (mark) {
      mark.classList.toggle("pxd-region-hit--hot", Boolean(on));
      return;
    }
    const clipMarks = clipMarksOf(shells.get(uid), rowUid);
    if (clipMarks.length) {
      for (const node of clipMarks) node.classList.toggle("pxd-clip__mark--hot", Boolean(on));
      return;
    }
    const row = rowOf(uid, rowUid);
    row?.classList?.toggle("pxd-row--hot", Boolean(on));
    if (row && !row.hasAttribute?.("data-pxd-row")) { if (on) row.setAttribute("data-pxd-hot", ""); else row.removeAttribute("data-pxd-hot"); }
    if (row && noteRowOf(shells.get(uid), rowUid) === row) paintNoteTarget(row, "hot", on);
  };
  // UX4 C1: a note card's child row shows the drop-target look while an arrow to it is hovered or selected.
  const noteTargets = new Map(); // line -> Set("hot" | "sel")
  const paintNoteTarget = (line, why, on) => {
    const set = noteTargets.get(line) || new Set();
    if (on) set.add(why); else set.delete(why);
    if (set.size) noteTargets.set(line, set); else noteTargets.delete(line);
    line.classList?.toggle("pxd-row--target", set.size > 0);
  };
  let selectedRows = [];
  const setRowsSelected = (ends) => {
    for (const line of selectedRows) paintNoteTarget(line, "sel", false);
    selectedRows = [];
    for (const { card, row } of ends || []) {
      const line = noteRowOf(shells.get(card), row);
      if (!line) continue;
      paintNoteTarget(line, "sel", true);
      selectedRows.push(line);
    }
  };
  // Scrolls the body so the row is centered and flashes it. False when the row is not on screen to scroll to.
  const revealRow = (uid, rowUid) => {
    const rec = shells.get(uid);
    const mark = markOf(rec, rowUid);
    if (mark) {
      mark.classList.add("pxd-region-hit--flash");
      try { mark.scrollIntoView?.({ block: "nearest", inline: "nearest" }); } catch { /* stub */ }
      later(() => mark.classList.remove("pxd-region-hit--flash"), 600);
      return true;
    }
    const row = rowOf(uid, rowUid);
    if (!rec?.body || !row) return false;
    if (!rec.pageHolder) {
      if (!revealCell(row, rec.body)) return false;
      row.classList.add("pxd-row--flash");
      later(() => row.classList.remove("pxd-row--flash"), 600);
      onPageLayout?.(uid);
      return true;
    }
    rec.rowSched?.renderNow?.(rowUid);
    const r = row.getBoundingClientRect();
    if (!r.width && !r.height) return false;
    const body = rec.body.getBoundingClientRect();
    const delta = (r.top + r.height / 2 - (body.top + body.height / 2)) / (zoomCache || 1);
    rec.body.scrollTop = Math.max(0, (Number(rec.body.scrollTop) || 0) + delta);
    row.classList.add("pxd-row--flash");
    later(() => row.classList.remove("pxd-row--flash"), 600);
    onPageLayout?.(uid);
    return true;
  };
  let pageWatches = 0;
  const pageListeners = new Map();
  const ensurePageWatch = (title) => {
    const existing = pageListeners.get(title);
    if (existing) return existing;
    if (pageWatches >= PAGE_WATCH_MAX || !host?.watchPage) return null;
    const fns = new Set();
    let off = null;
    try {
      off = host.watchPage(title, (after, before) => {
        watchGen.set(title, (watchGen.get(title) || 0) + 1);
        for (const fn of [...fns]) fn();
        try { onPageWatch?.(title, after, before); } catch { /* listener */ }
      });
    } catch { return null; }
    const slot = { off, fns };
    pageListeners.set(title, slot);
    pageWatches += 1;
    return slot;
  };
  const armPageWatch = (rec, item, holder) => {
    if (disposed || rec.pageUnwatch || !host?.watchPage) return;
    const slot = ensurePageWatch(item.title);
    if (!slot) return;
    let pending = null;
    const refresh = () => {
      pending = null;
      if (disposed || rec.pageHolder !== holder || holder.isConnected === false) return;
      if (editing?.uid !== rec.uid) rec.refreshLinked?.();
      let got;
      try { got = fetchPage(item.title, true); } catch { return; }
      Promise.resolve(got).then((p) => {
        if (disposed || editing?.uid === rec.uid || rec.pageHolder !== holder) return;
        let nextKey = "";
        if (p?.exists) {
          const curItem = lastBoard?.items.get(rec.uid) || item;
          const focusUids = Array.isArray(curItem?.focus) && curItem.focus.length ? curItem.focus : null;
          if (focusUids) {
            const summary = summarizeCardFocus(p.blocks || [], focusUids);
            nextKey = `cFocus:${focusUids.join(",")}|${pageKeyOf(summary.blocks)}`;
          } else {
            nextKey = pageKeyOf(p.blocks);
          }
        }
        if (nextKey === rec.pageKey) return;
        const keep = Number(rec.body?.scrollTop) || 0;
        rec.roots.push(...paintPage(rec, holder, p));
        if (rec.body && keep) rec.body.scrollTop = keep;
      }).catch(() => {});
    };
    const onWatch = () => {
      if (pending) return;
      pending = later(refresh, PAGE_REFRESH_MS, "page-refresh");
    };
    slot.fns.add(onWatch);
    watchedTitles.set(item.title, (watchedTitles.get(item.title) || 0) + 1);
    rec.pageUnwatch = () => {
      rec.pageUnwatch = null;
      slot.fns.delete(onWatch);
      const left = (watchedTitles.get(item.title) || 1) - 1;
      if (left > 0) watchedTitles.set(item.title, left);
      else {
        watchedTitles.delete(item.title);
        outlineCache.delete(item.title);
        watchGen.delete(item.title);
        cacheGen.delete(item.title);
        try { slot.off?.(); } catch { /* already off */ }
        pageListeners.delete(item.title);
        pageWatches -= 1;
      }
      pending?.();
      pending = null;
    };
  };

  // EK-2: the sticky body is the live Roam block while the sticky is on screen at detail zoom; a static render
  // otherwise (map zoom). A minimized sticky mounts nothing. Focus in the live block is the sticky's "editing"
  // state, so a click types at once and nothing swaps in or out.
  const mountSticky = (rec, item, budget) => {
    if (item.min) return;
    if (lod !== "detail" || !host?.renderBlock) {
      budget.roots.push(renderRoot(rec.body, item.string, "pxd-rs pxd-item__text", item.uid));
      return;
    }
    const editor = el("div", "pxd-item__editor pxd-item__editor--sticky", rec.body);
    // The whole body is Roam's while the block is live, so a press on the paper under the text never starts a drag.
    // The header stays the board's: that is the drag handle.
    if (!rec.bodyWired) {
      rec.bodyWired = true;
      for (const type of EDITOR_STOPPED) rec.body.addEventListener(type, (event) => { if (rec.stickyLive) event.stopPropagation(); });
      rec.body.addEventListener("click", (event) => {
        if (disposed || !rec.stickyLive || event.target?.closest?.(".rm-block")) return;
        if (editing?.uid !== rec.uid) void focusSticky(rec.uid);
      });
    }
    try { host.renderBlock(editor, item.uid); }
    catch {
      editor.remove();
      budget.roots.push(renderRoot(rec.body, item.string, "pxd-rs pxd-item__text", item.uid));
      return;
    }
    const onIn = () => { if (!disposed && editing?.uid !== rec.uid) beginStickyEdit(rec); };
    const onOut = (event) => {
      if (event.relatedTarget && editor.contains?.(event.relatedTarget)) return;
      const e = editing;
      if (!e || e.uid !== rec.uid) return;
      e.leave?.();
      e.leave = later(() => {
        if (editing !== e || disposed) return;
        if (editor.contains?.(doc.activeElement)) return;
        if (floor || !focusLost(doc.activeElement) || lastOutsideDown > now() - 300) endStickyEdit();
      }, 160);
    };
    editor.addEventListener("focusin", onIn);
    editor.addEventListener("focusout", onOut);
    rec.stickyOff = () => {
      editor.removeEventListener("focusin", onIn);
      editor.removeEventListener("focusout", onOut);
    };
    rec.editor = editor;
    rec.stickyLive = true;
    applyEditorCounterScale(editor, zoomCache);
    budget.roots.push(editor);
  };
  const detachStickyEditor = (rec) => {
    rec.stickyOff?.();
    rec.stickyOff = null;
  };
  const beginStickyEdit = (rec) => {
    if (editing && editing.uid !== rec.uid) void exitEdit({ silent: true });
    const item = lastBoard?.items.get(rec.uid);
    if (!item || !rec.editor) return;
    editing = { uid: rec.uid, rec, editor: rec.editor, targetUid: rec.uid, item, ready: true, sticky: true, fadeCancel: null, releaseCancel: null, leave: null };
    rec.el.classList.add("pxd-item--typing");
    lastOutsideDown = -Infinity;
    attachFocusGuard();
    attachFloor(editing);
    onEditChange?.(rec.uid);
    holdForEdit(true);
    nudgeEditorMenus(doc);
  };
  const endStickyEdit = () => {
    const e = editing;
    if (!e?.sticky) return;
    e.leave?.();
    editing = null;
    detachFocusGuard();
    e.rec.el.classList.remove("pxd-item--typing");
    onEditChange?.(null);
    holdForEdit(false);
    flushDeferredAutoFit();
  };
  const focusSticky = async (uid, onReady = null) => {
    const rec = shells.get(uid);
    const item = lastBoard?.items.get(uid);
    if (!rec || !item) return false;
    if (editing && editing.uid !== uid) await exitEdit();
    if (item.min) { await session?.setMinimized?.(uid, false); return true; }
    if (!rec.editor?.isConnected) {
      mountContent(rec, item);
      mounted.delete(uid);
      mounted.set(uid, now());
    }
    const editor = rec.editor;
    if (!editor) return false;
    let readyFired = false;
    const fireReady = (node) => {
      if (readyFired || typeof onReady !== "function" || disposed || rec.editor !== editor) return;
      readyFired = true;
      const ta = String(node?.tagName || "").toLowerCase() === "textarea" ? node : editor.querySelector?.("textarea") || null;
      try { onReady(ta); } catch { /* caller */ }
    };
    const early = editor.querySelector?.("textarea") || editor.querySelector?.(".rm-block__input") || editor.querySelector?.(".rm-block-text");
    if (early) {
      focusRoamInput(early);
      fireReady(early);
    }
    await waitHydrateQuiet(editor, HYDRATE_CAP_MS);
    if (disposed || rec.editor !== editor) return false;
    const input = editor.querySelector?.("textarea") || editor.querySelector?.(".rm-block__input") || editor.querySelector?.(".rm-block-text");
    if (input && !editor.contains?.(doc.activeElement)) focusRoamInput(input);
    fireReady(input);
    return true;
  };

  // PDF-1. One reader. Map lod keeps the cover at the card's own size.
  const pdfReaderBox = (uid) => {
    const item = lastBoard?.items.get(uid);
    if (onReadPane) return Boolean(item && !item.collapsed && item.kind === "pdf" && inlineUid === uid && lod === "detail");
    return Boolean(item && !item.collapsed && item.kind === "pdf" && pdfOpenUid === uid && lod === "detail");
  };
  // The open reader uses the card's own box, capped at PDF_CARD_MAX. Culling uses that box.
  const drawnRect = (uid, rect) => shownRect(uid, rect);
  // WS8: O(1) probe for the view's paintRects. drawnRect differs from a card's own rect only for a PDF card past
  // PDF_CARD_MAX (pdfClampKey, from the last sync); the open reader (pane or inline) counts too, so the answer stays
  // conservative if the reader box ever grows past the card. The rev moves whenever either input changes.
  let pdfReaderRev = 0;
  let pdfReaderSig = "";
  const openReaderUid = () => {
    if (inlineUid && pdfReaderBox(inlineUid)) return inlineUid;
    if (pdfOpenUid && pdfReaderBox(pdfOpenUid)) return pdfOpenUid;
    return "";
  };
  const readerState = () => {
    const open = openReaderUid();
    const r = open ? lastRects?.get(open) : null;
    const sig = `${open}|${r ? `${r.w}x${r.h}` : ""}|${pdfClampKey}`;
    if (sig !== pdfReaderSig) { pdfReaderSig = sig; pdfReaderRev += 1; }
    return open !== "" || pdfClampKey !== "";
  };
  const pdfSourceOf = (item) => {
    if (item?.target?.kind === "block") {
      const text = host?.blockString?.(item.target.uid);
      return typeof text === "string" ? text : "";
    }
    return typeof item?.string === "string" ? item.string : "";
  };
  const coverImageOf = (item) => {
    if (typeof coverImage !== "function") return null;
    const url = pdfMacroUrl(pdfSourceOf(item));
    if (!url) return null;
    try {
      const got = coverImage(url);
      return got && typeof got === "object" ? got : null;
    } catch {
      return null;
    }
  };
  const humanAlias = (item) => {
    const title = typeof item?.title === "string" ? item.title.trim() : "";
    if (!title || title === "PDF" || title.startsWith("{{") || title.startsWith("((")) return "";
    return title;
  };
  const humanText = (item) => {
    const text = typeof item?.string === "string" ? item.string.trim() : "";
    if (!text || text.startsWith("{{") || text.startsWith("((")) return "";
    return text;
  };
  const pdfCoverOf = (item) => {
    let cover = null;
    try { cover = host?.pdfCover?.(pdfSourceOf(item)); } catch { cover = null; }
    const url = pdfMacroUrl(pdfSourceOf(item));
    // A [[page]] card is named by its page (or its alias label); the PDF's metadata title does not override it.
    const pageNamed = Boolean(item?.target?.page);
    let metadataTitle = "";
    let identTitle = "";
    if (!pageNamed) {
      // The page-1 identity names the paper; the file's metadata Title only stands in until it is known.
      try {
        const got = typeof pdfIdentTitle === "function" && url ? pdfIdentTitle(url) : "";
        identTitle = typeof got === "string" ? got : "";
      } catch { identTitle = ""; }
      try {
        const got = !identTitle && typeof pdfMetaTitle === "function" ? pdfMetaTitle(url) : "";
        metadataTitle = typeof got === "string" ? got : "";
      } catch { metadataTitle = ""; }
    }
    const model = coverModel({
      metadataTitle,
      identTitle,
      alias: humanAlias(item),
      text: pageNamed ? "" : humanText(item),
      title: typeof cover?.title === "string" ? cover.title : "",
      url: (typeof cover?.url === "string" && cover.url) || url,
      count: cover?.count,
    });
    return { ...(cover && typeof cover === "object" ? cover : {}), ...model, image: coverImageOf(item) };
  };
  const applyPdfSize = (rec) => {
    if (!rec?.el || !rec.rect) return;
    const shown = shownRect(rec.uid, rec.rect);
    rec.el.style.width = `${shown.w}px`;
    rec.el.style.height = `${shown.h}px`;
  };
  const armPdfLiveWatch = () => {
    if (pdfLiveOff) return;
    const onKey = (event) => {
      if (event.key !== "Escape" || isTextEntryTarget(event.target)) return;
      endPdfInteract();
    };
    const onDown = (event) => {
      const reader = pdfLiveUid ? shells.get(pdfLiveUid)?.pdfReader : null;
      if (reader && event.target && reader.contains(event.target)) return;
      endPdfInteract();
    };
    doc.addEventListener?.("keydown", onKey, true);
    doc.addEventListener?.("pointerdown", onDown, true);
    pdfLiveOff = () => {
      doc.removeEventListener?.("keydown", onKey, true);
      doc.removeEventListener?.("pointerdown", onDown, true);
    };
  };
  const endPdfInteract = () => {
    const off = pdfLiveOff;
    pdfLiveOff = null;
    const uid = pdfLiveUid;
    pdfLiveUid = null;
    try { off?.(); } catch { /* already off */ }
    const rec = uid ? shells.get(uid) : null;
    rec?.el.classList.remove("pxd-pdf-live");
    const reader = rec?.pdfReader;
    if (!reader?.isConnected) return;
    try { reader.__pxdEmbedMo?.disconnect(); } catch { /* already stopped */ }
    armEmbedShield(reader, embedLive(reader));
  };
  const beginPdfInteract = (rec) => {
    const reader = rec?.pdfReader;
    if (!reader) return;
    rec.el.classList.add("pxd-pdf-live");
    pdfLiveUid = rec.uid;
    try { reader.__pxdEmbedMo?.disconnect(); } catch { /* already stopped */ }
    for (const shield of reader.querySelectorAll?.(".pxd-embed-shield") || []) shield.remove();
    armPdfLiveWatch();
  };
  const paintPdfCover = (rec, item, cover) => {
    try { rec.pdfCoverOff?.(); } catch { /* already off */ }
    rec.pdfCoverOff = null;
    rec.pdfReader = null;
    const safe = cover && typeof cover === "object" ? cover : coverModel({ count: 0 });
    const image = safe.image && typeof safe.image === "object" ? safe.image : null;
    const state = coverFace(image);
    const src = state === "ready" && typeof image.src === "string" ? image.src : "";
    const showImage = state === "ready" && src && lod === "detail";
    const titleText = String(safe.title || "PDF");
    const count = typeof safe.count === "number" && Number.isFinite(safe.count) && safe.count >= 1 ? safe.count : 0;
    const node = el("div", `pxd-pdf-cover pxd-pdf-cover--${state}`, rec.body);
    node.setAttribute("data-cover", state);
    // P32-1: the cached image also paints the map and overview tiers, as a CSS background on the paper.
    // The same data URL as the detail <img>, so the browser decodes it once per card. No DOM at those tiers.
    if (state === "ready" && src) {
      try { node.style.setProperty("--pxd-cover", `url("${src}")`); } catch { /* stub */ }
      node.setAttribute("data-cover-img", "1");
    }
    const paper = el("div", "pxd-pdf-paper", node);
    if (lod !== "overview") {
      if (showImage) {
        const img = el("img", "pxd-pdf-img", paper);
        img.alt = "";
        img.setAttribute("alt", "");
        img.setAttribute("decoding", "async");
        img.setAttribute("loading", "lazy");
        img.setAttribute("src", src);
      } else if (state === "loading") {
        const skel = el("div", "pxd-pdf-skel", paper);
        skel.setAttribute("aria-hidden", "true");
        for (let i = 0; i < 6; i += 1) el("span", "pxd-pdf-skel__line", skel);
      } else if (state === "error") {
        paintPdfGlyph(doc, paper, 28);
        el("div", "pxd-pdf-miss", paper).textContent = "Could not read";
      } else {
        paintPdfGlyph(doc, paper, 28);
      }
      // Detail ready is the page image alone. Loading and no-cover keep the title on the paper, and so does
      // map without an image. Map with an image is the page alone, as in Heptabase (P32-1).
      if ((lod === "map" && !src) || state === "loading" || state === "none") {
        const face = el("div", "pxd-pdf-title pxd-pdf-title--face", paper);
        face.textContent = titleText;
      }
    }
    const ticks = lod === "detail" && Array.isArray(image?.ticks) ? image.ticks : [];
    if (ticks.length) {
      const density = el("div", "pxd-pdf-density", node);
      density.setAttribute("aria-label", "Highlights");
      for (const tick of ticks) {
        const y01 = tickY01(tick);
        const page = tickPage(tick);
        const mark = el("button", "pxd-pdf-tick pxd-chrome", density);
        mark.type = "button";
        mark.style.top = `${y01 * 100}%`;
        mark.setAttribute("data-y01", String(y01));
        if (tick?.color) mark.setAttribute("data-color", String(tick.color));
        if (page != null) mark.setAttribute("data-page", String(page));
        mark.setAttribute("aria-label", page != null ? `Page ${page}` : "Highlight");
        const openTick = (event) => {
          stopEvent(event);
          if (event.type !== "click") return;
          try { onPdfOpen?.(item.uid, page ?? undefined); } catch { /* host */ }
        };
        for (const type of ["pointerdown", "mousedown", "dblclick"]) mark.addEventListener(type, stopEvent);
        mark.addEventListener("click", openTick);
      }
    }
    if (lod !== "overview") {
      const hover = el("div", "pxd-pdf-hover", node);
      if (!count) hover.setAttribute("hidden", "");
      const hoverTitle = el("div", "pxd-pdf-title", hover);
      hoverTitle.textContent = titleText;
      if (count) {
        const countEl = el("div", "pxd-pdf-count", hover);
        countEl.textContent = String(count);
        countEl.setAttribute("aria-label", typeof safe.label === "string" && safe.label ? safe.label : `${count} highlights`);
      }
      const coverChips = chipsFor(item);
      if (coverChips.length) paintPdfChipStrip(doc, hover, coverChips, chipHandlers(item));
      const pills = el("div", "pxd-pdf-pills", node);
      const open = el("button", "pxd-pdf-open pxd-pdf-pill pxd-chrome", pills);
      open.type = "button";
      open.textContent = "Open";
      open.setAttribute("aria-label", "Open reader");
      open.setAttribute("data-tip", "pdf.open");
      for (const type of ["pointerdown", "mousedown", "dblclick"]) open.addEventListener(type, stopEvent);
      open.addEventListener("click", (event) => {
        stopEvent(event);
        // A card flipped past page 1 opens the reader on that page; otherwise Roam's own last page stands.
        let page = 1;
        try { page = Number(pdfCardPage?.(item.uid)) || 1; } catch { page = 1; }
        if (page > 1 && typeof onPdfOpen === "function") {
          try { onPdfOpen(item.uid, page); } catch { /* host */ }
          return;
        }
        openPdf(item.uid);
      });
      const parse = el("button", "pxd-pdf-parse pxd-pdf-pill pxd-chrome", pills);
      parse.type = "button";
      parse.textContent = "Parse";
      parse.setAttribute("aria-label", "Parse PDF");
      parse.setAttribute("data-tip", "pdf.parse");
      for (const type of ["pointerdown", "mousedown", "dblclick"]) parse.addEventListener(type, stopEvent);
      parse.addEventListener("click", (event) => {
        stopEvent(event);
        try { onPdfParse?.(item.uid); } catch { /* host */ }
      });
    }
    const dot = el("span", "pxd-pdf-dot", node);
    dot.setAttribute("aria-hidden", "true");
    const pdfSelected = () => rec.selected === true || selectedPrimary === item.uid;
    const onKey = (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      if (!pdfSelected()) return;
      if (isTextEntryTarget(event.target)) return;
      const tag = String(event.target?.tagName || "").toLowerCase();
      if (tag === "button" || tag === "a" || tag === "input" || tag === "textarea" || tag === "select") return;
      if (event.target?.closest?.(".pxd-pdf-chip, .pxd-pdf-tick")) return;
      event.preventDefault?.();
      stopEvent(event);
      try { onPdfOpenRequest?.(item.uid); } catch { /* host */ }
    };
    const onDbl = (event) => {
      if (!pdfSelected()) return;
      if (event.target?.closest?.("button, a, .pxd-pdf-chip, .pxd-pdf-tick")) return;
      stopEvent(event);
      try { onPdfOpenRequest?.(item.uid); } catch { /* host */ }
    };
    rec.el.addEventListener("keydown", onKey);
    rec.el.addEventListener("dblclick", onDbl);
    rec.pdfCoverOff = () => {
      rec.el.removeEventListener("keydown", onKey);
      rec.el.removeEventListener("dblclick", onDbl);
      rec.pdfCoverOff = null;
    };
  };
  const paintPdfReader = (rec, item) => {
    const reader = el("div", "pxd-pdf-reader", rec.body);
    const readerChips = chipsFor(item);
    if (readerChips.length) paintPdfChipStrip(doc, reader, readerChips, chipHandlers(item));
    const live = el("div", "pxd-rs__live", reader);
    const uid = item.target?.kind === "block" ? item.target.uid : item.uid;
    try { host?.renderBlock?.(live, uid); } catch { /* host */ }
    armEmbedShield(reader, live);
    rec.pdfReader = reader;
    const interact = el("button", "pxd-pdf-interact pxd-chrome", reader);
    interact.type = "button";
    interact.textContent = "Interact";
    for (const type of ["pointerdown", "mousedown", "dblclick"]) interact.addEventListener(type, stopEvent);
    interact.addEventListener("click", (event) => {
      stopEvent(event);
      beginPdfInteract(rec);
    });
    reader.addEventListener("pointerdown", (event) => {
      if (!rec.el.classList.contains("pxd-pdf-live")) return;
      if (event.target?.closest?.(".pxd-chrome")) return;
      event.stopPropagation();
    });
    if (pdfLiveUid === rec.uid) beginPdfInteract(rec);
    return reader;
  };
  const remountPdf = (uid) => {
    const rec = shells.get(uid);
    const item = lastBoard?.items.get(uid);
    if (!rec || !item || editing?.uid === uid) return;
    mountContent(rec, item);
    mounted.delete(uid);
    mounted.set(uid, now());
    applyPdfSize(rec);
  };
  const shellHasEmbed = (rec, id) => {
    if (!rec?.el || !id) return false;
    const nodes = rec.el.querySelectorAll?.("[data-pxd-embed]") || [];
    for (const node of nodes) if (node.getAttribute?.("data-pxd-embed") === id) return true;
    return false;
  };
  const shellUidFor = (id) => {
    if (!id) return null;
    if (shells.has(id)) return id;
    for (const [shellUid, rec] of shells) {
      const item = lastBoard?.items.get(shellUid);
      if (item?.target?.uid === id) return shellUid;
      if (shellHasEmbed(rec, id)) return shellUid;
    }
    return null;
  };
  ownsOpen = (item) => {
    if (!pdfOpenUid || !item) return false;
    if (item.kind === "pdf") return pdfOpenUid === item.uid;
    if (item.uid === pdfOpenUid || item.target?.uid === pdfOpenUid) return true;
    if (heavyMounts(item).some((poster) => poster.uid === pdfOpenUid)) return true;
    return shellHasEmbed(shells.get(item.uid), pdfOpenUid);
  };
  const tellPane = (detail) => {
    if (typeof onReadPane !== "function") return;
    try { onReadPane(detail); } catch { /* host */ }
  };
  const paneItem = (uid) => {
    if (!uid || !lastBoard?.items) return null;
    const direct = lastBoard.items.get(uid);
    if (direct) return direct;
    for (const item of lastBoard.items.values()) {
      if (item?.target?.uid === uid) return item;
    }
    return null;
  };
  const blockUidOf = (item) => {
    if (!item) return "";
    if (item.target?.kind === "block" && item.target.uid) return item.target.uid;
    return item.uid || "";
  };
  const pageFieldOf = (box) => {
    if (!box?.querySelectorAll) return null;
    const inputs = [...box.querySelectorAll("input")];
    const pageField = inputs.find((node) => /^\d+$/.test(String(node.value || "").trim()));
    return pageField || inputs[0] || null;
  };
  openEmbed = (uid, opts = null) => {
    if (!uid || openingEmbed) return;
    // Selecting or focusing a PDF, when the side pane exists, does not open it and does not close
    // the reader that is already up. The pill, double-click, Enter, menu, and chips are not implicit.
    if (opts?.implicit === true && typeof onReadPane === "function") {
      const picked = paneItem(uid) || lastBoard?.items.get(uid);
      if (picked?.kind === "pdf") return;
    }
    // HEP-12: selecting or focusing a video card when the side pane exists keeps its poster at rest.
    if (opts?.implicit === true && typeof onVideoOpen === "function") {
      const picked = paneItem(uid) || lastBoard?.items.get(uid);
      if (picked) {
        const mounts = heavyMounts(picked);
        const hit = mounts.find((m) => m.uid === uid) || mounts[0];
        if (hit && videoOfPoster(hit)) return;
      }
    }
    // One live reader per board: opening the pane puts an inline card back to its cover. Selecting or
    // focusing the card that is reading inline (implicit) opens nothing else; an explicit open (pill,
    // double-click, highlight, menu) still goes to the pane.
    if (inlineUid && onReadPane) {
      if (uid === inlineUid && opts?.implicit === true) return;
      closeInline();
    }
    const forced = paneForce;
    paneForce = null;
    const rule = readerRule(pdfOpenUid, uid);
    if (!forced && !paneHl && rule.close == null && rule.open === (pdfOpenUid || null)) return;
    openingEmbed = true;
    try {
      const nextItem = paneItem(rule.open || uid);
      const nextIsPdf = Boolean(forced) || nextItem?.kind === "pdf";
      if (typeof onReadPane === "function" && nextIsPdf) {
        const prevShell = rule.close ? shellUidFor(rule.close) : null;
        const prevItem = rule.close ? paneItem(rule.close) : null;
        pdfOpenUid = rule.open || null;
        try { onEmbedOpen?.(pdfOpenUid); } catch { /* outline */ }
        if (rule.close) {
          if (pdfLiveUid && (pdfLiveUid === rule.close || pdfLiveUid === prevShell)) endPdfInteract();
          if (prevShell && prevItem && prevItem.kind !== "pdf") remountPdf(prevShell);
          try { onToast?.("Closed the other reader"); } catch { /* toast */ }
        }
        tellPane({
          open: true,
          cardUid: nextItem?.kind === "pdf" ? nextItem.uid : "",
          blockUid: forced?.blockUid || blockUidOf(nextItem) || uid,
          page: forced?.page ?? panePage,
          highlightUid: forced?.highlightUid || paneHl || undefined,
          source: forced?.source || (nextItem ? pdfSourceOf(nextItem) : ""),
        });
        return;
      }
      const prevShell = rule.close ? shellUidFor(rule.close) : null;
      pdfOpenUid = rule.open || null;
      try { onEmbedOpen?.(pdfOpenUid); } catch { /* outline */ }
      if (rule.close) {
        if (pdfLiveUid && (pdfLiveUid === rule.close || pdfLiveUid === prevShell)) endPdfInteract();
        if (onReadPane) {
          const prevItem = paneItem(rule.close);
          if (!prevItem || prevItem.kind === "pdf") tellPane({ open: false });
        }
        if (prevShell) remountPdf(prevShell);
        try { onToast?.("Closed the other reader"); } catch { /* toast */ }
      }
      const nextShell = rule.open ? shellUidFor(rule.open) : null;
      if (nextShell && nextShell !== prevShell) remountPdf(nextShell);
    } finally {
      openingEmbed = false;
    }
  };
  // P32-5: "Read inside the card". Explicit, from the menu only. The pane closes first (one live reader).
  const readInline = (uid) => {
    const rec = shells.get(uid);
    const item = lastBoard?.items.get(uid);
    if (!rec || !item || item.kind !== "pdf" || !onReadPane) return false;
    if (inlineUid === uid) return true;
    if (inlineUid) closeInline();
    if (pdfOpenUid) {
      pdfOpenUid = null;
      tellPane({ open: false });
    }
    inlineUid = uid;
    remountPdf(uid);
    return true;
  };
  const closeInline = () => {
    const uid = inlineUid;
    if (!uid) return false;
    inlineUid = null;
    if (pdfLiveUid === uid) endPdfInteract();
    remountPdf(uid);
    return true;
  };
  closeEmbed = () => {
    tellPane({ open: false });
    if (!pdfOpenUid && !pdfLiveUid) return;
    const prev = pdfOpenUid;
    const shell = prev ? shellUidFor(prev) : (pdfLiveUid && shells.has(pdfLiveUid) ? pdfLiveUid : null);
    const item = shell ? lastBoard?.items.get(shell) : null;
    pdfOpenUid = null;
    if (pdfLiveUid) endPdfInteract();
    if (onReadPane && item?.kind === "pdf") return;
    if (shell) remountPdf(shell);
  };
  const openPdf = (uid) => openEmbed(uid);
  const readerInput = (uid) => {
    if (onReadPane) {
      const paneBox = boardRoot()?.querySelector?.(".pxd-read .rm-pdf-container")
        || doc?.querySelector?.(".pxd-read .rm-pdf-container");
      const paneField = pageFieldOf(paneBox);
      if (paneField) return paneField;
    }
    const rec = shells.get(uid);
    return pageFieldOf(rec?.pdfReader?.querySelector?.(".rm-pdf-container"));
  };
  const openPdfAt = (uid, page, highlightUid) => {
    if (typeof uid !== "string" || uid === "") {
      paneForce = null;
      return Promise.resolve(false);
    }
    panePage = typeof page === "number" ? page : null;
    paneHl = typeof highlightUid === "string" && highlightUid ? highlightUid : null;
    try {
      if (pdfOpenUid !== uid || paneForce || paneHl) openPdf(uid);
    } finally {
      panePage = null;
      paneHl = null;
    }
    const started = now();
    const want = String(page);
    const confirm = () => {
      const input = readerInput(uid);
      if (input && input.value !== want) writeReaderPage(input, page);
    };
    const attempt = () => {
      const input = readerInput(uid);
      if (!input) return false;
      if (input.value === want) return true;
      const wrote = writeReaderPage(input, page);
      if (wrote) {
        later(confirm, 400);
        later(confirm, 1200);
      }
      return wrote && input.value === want;
    };
    if (attempt()) return Promise.resolve(true);
    return new Promise((resolve) => {
      let stop = null;
      const finish = (ok) => {
        try { stop?.(); } catch { /* already cleared */ }
        resolve(ok);
      };
      const tick = () => {
        if (attempt()) { finish(true); return; }
        if (now() - started >= 5000) { finish(false); return; }
        stop = later(tick, 100);
      };
      stop = later(tick, 100);
    });
  };
  const openPdfBlock = (blockUid, page, source, highlightUid) => {
    if (typeof blockUid !== "string" || blockUid === "") return Promise.resolve(false);
    paneForce = { blockUid, source: typeof source === "string" ? source : "", page, highlightUid };
    return openPdfAt(blockUid, page, highlightUid);
  };
  const flashItem = (uid) => {
    const shell = shells.get(uid)?.el;
    if (!shell?.classList) return;
    shell.classList.add("pxd-item--flash");
    later(() => { shell.classList.remove("pxd-item--flash"); }, 2000);
  };

  // PDF-2 / PDF-5. The bar carries the colour. An area image sets its ratio before renderString. The card stays unfilled.
  const highlightRatio = (natural) => {
    const w = natural?.w;
    const h = natural?.h;
    if (typeof w !== "number" || typeof h !== "number" || !Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return "";
    return `${w} / ${h}`;
  };
  const paintHighlight = (rec, item, budget) => {
    const hl = item.highlight;
    const uid = item.target?.uid || item.uid;
    try { rec.hlHoverOff?.(); } catch { /* already off */ }
    rec.hlHoverOff = null;
    if (typeof onHighlightHover === "function") {
      const enter = () => { try { onHighlightHover(uid, true); } catch { /* host */ } };
      const leave = () => { try { onHighlightHover(uid, false); } catch { /* host */ } };
      rec.el.addEventListener("mouseenter", enter);
      rec.el.addEventListener("mouseleave", leave);
      rec.hlHoverOff = () => {
        rec.el.removeEventListener("mouseenter", enter);
        rec.el.removeEventListener("mouseleave", leave);
        rec.hlHoverOff = null;
      };
    }
    const image = hl.image === true && lod === "detail";
    if (image) {
      const media = el("div", "pxd-highlight-media", rec.body);
      const ratio = highlightRatio(hl.natural);
      if (ratio) media.style.aspectRatio = ratio;
      if (hl.text) budget.roots.push(renderRoot(media, hl.text, "pxd-rs pxd-item__string", uid));
    }
    const bar = el("div", "pxd-highlight-bar", rec.body);
    bar.setAttribute("data-color", String(hl.color || ""));
    if (lod !== "detail") {
      const line = firstLine(hl.text || "");
      if (line) el("div", "pxd-highlight-line", rec.body).textContent = line;
      return;
    }
    if (!image && hl.text) budget.roots.push(renderRoot(rec.body, hl.text, "pxd-rs pxd-item__string pxd-highlight-quote", uid));
    rec.hlNote = typeof hl.note === "string" ? hl.note : "";
    rec.hlNoteBox = null;
    if (rec.hlNote.trim()) {
      rec.hlNoteBox = el("div", "pxd-highlight-note", rec.body);
      budget.roots.push(renderRoot(rec.hlNoteBox, rec.hlNote, "pxd-rs", uid));
    }
    const chipTitle = highlightChipTitle(hl.footer);
    const chipPage = highlightChipPage(hl);
    const foot = el("button", "pxd-highlight-foot pxd-highlight-chip pxd-chrome", rec.body);
    foot.type = "button";
    rec.hlFoot = foot;
    paintPdfGlyph(doc, foot, 16);
    if (chipTitle) el("span", "pxd-highlight-chip__title", foot).textContent = chipTitle;
    if (chipPage) el("span", "pxd-highlight-chip__page", foot).textContent = chipTitle ? ` · ${chipPage}` : chipPage;
    foot.setAttribute("aria-label", [chipTitle, chipPage].filter(Boolean).join(", ") || "Open highlight");
    // P32-4: one click does one thing. Shift-click is Roam's sidebar; a plain click follows the setting (host).
    const openFoot = (event) => {
      stopEvent(event);
      if (event.type !== "click") return;
      try { onHighlightOpen?.(item, { mode: event.shiftKey ? "sidebar" : "" }); } catch { /* host */ }
    };
    for (const type of ["pointerdown", "mousedown", "dblclick", "click"]) foot.addEventListener(type, openFoot);
    if (typeof onHighlightMenu === "function") {
      const more = el("button", "pxd-highlight-chip__more pxd-chrome", rec.body);
      more.type = "button";
      more.textContent = "▾";
      more.setAttribute("aria-label", "Where to open this highlight");
      more.setAttribute("aria-haspopup", "menu");
      const openMore = (event) => {
        stopEvent(event);
        if (event.type !== "click") return;
        try { onHighlightMenu(item, more); } catch { /* host */ }
      };
      for (const type of ["pointerdown", "mousedown", "dblclick", "click"]) more.addEventListener(type, openMore);
    }
    // PDFH-5. Note opens the highlight's note the way Roam's own note button does (sidebar, child focused).
    if (typeof onHighlightNote === "function" && item.target?.uid) {
      const noteBtn = el("button", "pxd-highlight-notebtn pxd-chrome", rec.body);
      noteBtn.type = "button";
      noteBtn.textContent = "Note";
      noteBtn.setAttribute("aria-label", "Open the note for this highlight");
      const openNote = (event) => {
        stopEvent(event);
        if (event.type !== "click") return;
        try { onHighlightNote(item.target.uid); } catch { /* host */ }
      };
      for (const type of ["pointerdown", "mousedown", "dblclick", "click"]) noteBtn.addEventListener(type, openNote);
    }
  };

  // A mounted ((uid)) card follows edits to its source. The board pull does not, and coversBlock
  // must not skip this watch. Offscreen cards never get here: content mounts only while wanted.
  const paintBlockString = (rec, refString, refUid) => {
    const body = rec.body;
    const prev = rec.blockStringNode;
    if (prev) {
      try { prev.__pxdEmbedMo?.disconnect(); } catch { /* already gone */ }
      try {
        const live = prev.querySelector?.(".pxd-rs__live");
        if (live) host?.unmount?.(live);
      } catch { /* not a roam root */ }
      const i = rec.roots?.indexOf(prev) ?? -1;
      if (i >= 0) rec.roots.splice(i, 1);
    }
    if (!body || typeof refString !== "string" || !refString.trim()) {
      prev?.remove?.();
      rec.blockStringNode = null;
      return;
    }
    try { body.querySelector?.(".pxd-item__placeholder")?.remove?.(); } catch { /* stub */ }
    const node = renderRoot(body, refString, "pxd-rs pxd-item__string", refUid);
    if (prev?.parentNode === body && typeof body.insertBefore === "function") body.insertBefore(node, prev);
    prev?.remove?.();
    rec.blockStringNode = node;
    if (!rec.roots) rec.roots = [];
    rec.roots.push(node);
  };
  const refreshBlockRef = (rec, item, after) => {
    if (disposed || editing?.uid === rec.uid || rec.body?.isConnected === false) return;
    const live = lastBoard?.items.get(rec.uid);
    if (!live || live.kind !== "block" || live.target?.uid !== item.target?.uid) return;
    const watched = after?.[":block/string"];
    const refString = typeof watched === "string" ? watched : null;
    if (refString == null || refString === rec.refString) return;
    rec.refString = refString;
    rec.refBoard = classifyString(refString).kind === "board";
    rec.refTitle = rec.refBoard ? (boardLabel(refString, (id) => host?.blockString?.(id))) : firstLine(refString).slice(0, REF_TITLE_MAX);
    if (!rec.renaming && rec.header) setHeaderTitle(rec.header, String(rec.refTitle || live.title || "").slice(0, HEADER_TEXT_MAX));
    if (rec.el) rec.el.setAttribute("aria-label", `${rec.refTitle || live.title || "Untitled"}, ${live.type}`);
    if (rec.refBoard) return;
    paintBlockString(rec, refString, live.target.uid);
  };
  // A card that mounts after its source changed off screen still holds the cached string.
  // Cards mounting together are checked against Roam in one query, after the paint.
  const freshPending = new Map(); // source uid -> [{ rec, item }]
  let freshTimer = null;
  const flushFresh = () => {
    freshTimer = null;
    if (disposed || !freshPending.size || typeof host?.blockStrings !== "function") { freshPending.clear(); return; }
    const batch = [...freshPending.entries()];
    freshPending.clear();
    let strings = null;
    try { strings = host.blockStrings(batch.map(([uid]) => uid), { fresh: true }); } catch { return; }
    for (const [uid, holders] of batch) {
      const value = strings?.get?.(uid);
      if (typeof value !== "string") continue;
      for (const { rec, item } of holders) refreshBlockRef(rec, item, { ":block/string": value });
    }
  };
  const checkBlockRefFresh = (rec, item) => {
    const ref = item.target?.uid;
    if (!ref) return;
    const list = freshPending.get(ref) || [];
    list.push({ rec, item });
    freshPending.set(ref, list);
    if (!freshTimer) freshTimer = later(flushFresh, BLOCK_REFRESH_MS, "checkBlockRefFresh");
  };
  // A highlight card shows its note (PDFH-5). The shared block watch also carries children, so
  // an edit to the note repaints just that box.
  const armHighlightWatch = (rec, item) => {
    if (disposed || rec.blockUnwatch || typeof host?.watchBlock !== "function") return;
    const ref = item.target?.uid || item.uid;
    if (!ref) return;
    let pending = null;
    let latest = null;
    let off = null;
    const apply = () => {
      pending = null;
      if (disposed || rec.body?.isConnected === false) return;
      const kids = latest?.[":block/children"];
      if (!Array.isArray(kids)) return;
      const note = highlightNote(kids);
      if (note === rec.hlNote) return;
      rec.hlNote = note;
      if (rec.hlNoteBox) {
        for (const node of [...rec.hlNoteBox.children]) { try { host?.unmount?.(node); } catch { /* not mounted */ } }
        rec.hlNoteBox.remove();
        rec.hlNoteBox = null;
      }
      if (!note.trim()) return;
      const box = doc.createElement("div");
      box.className = "pxd-highlight-note";
      if (rec.hlFoot?.parentNode === rec.body) rec.body.insertBefore(box, rec.hlFoot);
      else rec.body.append(box);
      rec.hlNoteBox = box;
      const root = renderRoot(box, note, "pxd-rs", item.uid);
      if (!rec.roots) rec.roots = [];
      rec.roots.push(root);
    };
    try {
      off = host.watchBlock(ref, (after) => {
        latest = after;
        if (!pending) pending = later(apply, BLOCK_REFRESH_MS);
      });
    } catch { return; }
    if (typeof off !== "function") return;
    rec.blockUnwatch = () => {
      rec.blockUnwatch = null;
      try { off(); } catch { /* already off */ }
      pending?.();
      pending = null;
    };
  };
  // HEP-4. The chip follows a rename of the page's Author:: block. One shared watch per author block.
  const armAuthorWatch = (rec, chip, node) => {
    if (disposed || rec.authorUnwatch || typeof host?.watchBlock !== "function") return;
    const authorUid = authorBlockUid(pageChildrenOf(chip.pageUid));
    if (!authorUid) return;
    let off = null;
    try {
      off = host.watchBlock(authorUid, (after) => {
        const next = after?.[":block/string"];
        if (typeof next !== "string" || node.isConnected === false) return;
        const fresh = chipWithAuthor(chip, next);
        if (!fresh || node.textContent === fresh.text) return;
        node.textContent = fresh.text;
        node.setAttribute("aria-label", `Open ${fresh.text}`);
      });
    } catch { return; }
    if (typeof off !== "function") return;
    rec.authorUnwatch = () => {
      rec.authorUnwatch = null;
      try { off(); } catch { /* already off */ }
    };
  };
  const armBlockWatch = (rec, item) => {
    if (disposed || rec.blockUnwatch || typeof host?.watchBlock !== "function") return;
    const ref = item.target?.uid;
    if (!ref) return;
    checkBlockRefFresh(rec, item);
    let pending = null;
    let latest = null;
    let off = null;
    try {
      off = host.watchBlock(ref, (after) => {
        latest = after;
        if (pending) return;
        pending = later(() => {
          pending = null;
          refreshBlockRef(rec, item, latest);
        }, BLOCK_REFRESH_MS);
      });
    } catch { return; }
    if (typeof off !== "function") return;
    rec.blockUnwatch = () => {
      rec.blockUnwatch = null;
      try { off(); } catch { /* already off */ }
      pending?.();
      pending = null;
    };
  };

  // PXD-5: a block card reads its source's rows once at mount, and its watch follows the source's own string. A row
  // that took a card drop is watched as well, so the new ref, its undo and later edits under that row repaint the card.
  // rec.refRows outlives a remount; the watches are re-armed with the content.
  const armRefRows = (rec) => {
    if (disposed || rec.refRowsOff || !rec.refRows?.size || typeof host?.watchBlock !== "function") return;
    let pending = null;
    const offs = [];
    for (const row of rec.refRows) {
      try {
        const off = host.watchBlock(row, () => {
          if (pending) return;
          pending = later(() => {
            pending = null;
            if (!disposed && shells.get(rec.uid) === rec) remountCard(rec);
          }, BLOCK_REFRESH_MS);
        });
        if (typeof off === "function") offs.push(off);
      } catch { /* no watch: the rows refresh on the next mount */ }
    }
    rec.refRowsOff = () => {
      rec.refRowsOff = null;
      pending?.();
      pending = null;
      for (const off of offs) { try { off(); } catch { /* already off */ } }
    };
  };
  // The session announces the row before it writes a ref under it. Every mounted block card showing that row follows it.
  const followRefRows = (rowUid) => {
    if (disposed || !rowUid) return;
    for (const [uid, rec] of shells) {
      if (!rec.blockUnwatch || lastBoard?.items.get(uid)?.kind !== "block") continue;
      if (rec.refRows?.has(rowUid) || !rec.el?.querySelector?.(`[data-pxd-row="${rowUid}"]`)) continue;
      if (!rec.refRows) rec.refRows = new Set();
      rec.refRows.add(rowUid);
      rec.refRowsOff?.();
      armRefRows(rec);
    }
  };

  const mountContentBody = (rec, item) => {
    rec.pullGen = (rec.pullGen || 0) + 1;
    const gen = rec.pullGen;
    startRows();
    noteRender(item.uid);
    rec.kidCount = 0;
    rec.kidRows = 0;
    const body = rec.body;
    if (rec.editor && editing?.uid !== item.uid) detachStickyEditor(rec);
    unmountRoots(rec);
    // A frozen card keeps its clone in the body until the new root is appended. replaceChildren would blank that frame.
    if (rec.freezeKeep) rec.freezeBefore = directChildren(body);
    else body.replaceChildren();
    body.classList?.remove?.(SOURCE_BODY);
    rec.stickyLive = false;
    rec.editor = null;
    rec.bare = false;
    rec.faced = false;
    rec.thumbed = false;
    rec.el.classList.remove("pxd-item--bare");
    rec.el.classList.remove("pxd-item--thumb");
    rec.el.classList.remove("pxd-item--roam-table");
    if (item.kind !== "board") clearBoardNestChrome(rec);
    const budget = { n: 0, roots: [] };
    if (item.collapsed && !revealing(item)) {
      rec.revealPending = false;
      rec.contentKey = contentKeyFor(item);
      rec.roots = [];
      return;
    }
    rec.el.classList.toggle("pxd-item--mind", Boolean(item.mind));
    if (item.mind) {
      mountMind(rec, item);
    } else if (isSticky(item)) {
      mountSticky(rec, item, budget);
    } else if (item.type === "text" && item.ink) {
      mountInk(body, item);
    } else if (item.type === "text" && item.chute) {
      mountChutePill(doc, body, item, chuteCount?.(item.uid) || 0);
    } else if (item.type === "text") {
      budget.roots.push(renderRoot(body, item.string, "pxd-rs pxd-item__text", item.uid));
    } else if (item.kind === "image") {
      const media = el("div", "pxd-item__media", body);
      const fastImg = fastImageSpec(item);
      if (fastImg) {
        const img = doc.createElement("img");
        img.className = "rm-inline-img pxd-fast-img";
        img.alt = fastImg.alt;
        img.decoding = "async";
        img.draggable = false;
        img.addEventListener?.("error", () => {
          fastImageFailed.add(fastImg.url);
          if (disposed || gen !== rec.pullGen || !media.isConnected) return;
          media.replaceChildren();
          const fallback = renderRoot(media, item.string, "pxd-rs", item.uid);
          rec.roots.push(fallback);
          watchLoneImageMedia(rec, item, media, { observe: true });
          watchLoneImageAutoFit(rec, item, media);
        }, { once: true });
        img.src = fastImg.url;
        media.append(img);
      } else {
        budget.roots.push(renderRoot(media, item.string, "pxd-rs", item.uid));
      }
      syncEndpointHits(rec, item.content);
      watchLoneImageMedia(rec, item, media, { observe: !fastImg });
      watchLoneImageAutoFit(rec, item, media);
    } else if (item.kind === "board") {
      mountBoardBody(body, item, { cardEl: rec.el, headerEl: rec.header });
    } else if (item.kind === "page") {
      if (item.open === false && !revealing(item)) {
        rec.revealPending = false;
        rec.roots = [];
        rec.contentKey = contentKeyFor(item);
        return;
      }
      const holder = el("div", "pxd-item__page", body);
      rec.pageHolder = holder;
      if (onPageLayout && !rec.scrollOff) {
        const onScroll = () => onPageLayout(rec.uid);
        body.addEventListener("scroll", onScroll, { passive: true });
        rec.scrollOff = () => body.removeEventListener("scroll", onScroll, { passive: true });
      }
      rec.pageTitle = item.title;
      const mountedAt = now();
      const preview = fetchPage(item.title);
      // contentKey is stamped after mountContent returns, so only the async path can be stale.
      const apply = (p, sync = false) => {
        if (gen !== rec.pullGen) return;
        if (disposed || !holder.parentElement || (!sync && rec.contentKey !== contentKeyFor(item))) return;
        const roots = paintPage(rec, holder, p);
        rec.mountStat = notePageMount(item.title, now() - mountedAt, rec.rowTable ? rec.rowTable.size : 0, outlineCache.get(item.title) === p);
        if (rec.mountStat) rec.mountStat.primed = rec.primed ?? null;
        if (sync) budget.roots.push(...roots);
        else rec.roots.push(...roots);
      };
      if (preview && typeof preview.then === "function") {
        if (revealing(item)) {
          rec.revealPending = true;
          rec.revealDeep = true;
        }
        preview.then((p) => {
          if (gen !== rec.pullGen) return;
          rec.revealPending = false;
          apply(p);
        }).catch(() => {
          if (gen === rec.pullGen) rec.revealPending = false;
        });
      } else {
        rec.revealPending = false;
        apply(preview, true);
      }
      mountLinkedRefs(body, rec, item);
      armPageWatch(rec, item, holder);
    } else if (item.kind === "region-ref") {
      mountRegionBody(rec, item);
    } else if (item.kind === "drawing-ref") {
      mountDrawingBody(rec, item);
    } else if (item.kind === "block" && shapeRefOf(item, { read: true })) {
      mountShapeBody(rec, item, shapeRefOf(item));
    } else if (item.kind === "pdf") {
      const cover = pdfCoverOf(item);
      rec.pdfCover = cover;
      if (editing?.uid !== item.uid && !rec.renaming) rec.header.textContent = String(cover.title || "PDF").slice(0, HEADER_TEXT_MAX);
      if (inlineUid === item.uid || (!onReadPane && (pdfReaderBox(item.uid) || speedOf().posters === false))) budget.roots.push(paintPdfReader(rec, item));
      else paintPdfCover(rec, item, cover);
      syncEndpointHits(rec, item.content);
    } else if (item.kind === "highlight" && item.highlight) {
      paintHighlight(rec, item, budget);
      armHighlightWatch(rec, item);
    } else if (item.kind === "block" && rec.clipping) {
      setHeaderTitle(rec.header, String(rec.refTitle || "").slice(0, HEADER_TEXT_MAX));
      rec.clipOff = clippings.mount(rec.body, { cardUid: item.uid, pinUid: item.target.uid, spec: rec.clipping });
    } else if (item.kind === "block") {
      const ref = item.target.uid;
      const refString = host?.blockString?.(ref);
      const isBoardRef = typeof refString === "string" && classifyString(refString).kind === "board";
      // R6: an embed shortcut whose board is gone still reads as a shortcut, with a way to remove it.
      const shortcutGone = item.shortcut === true && typeof refString !== "string";
      if (isBoardRef) rec.refTitle = boardLabel(refString, (id) => host?.blockString?.(id));
      else if (shortcutGone) rec.refTitle = "Board shortcut";
      else if (typeof refString === "string" && isQueryString(refString)) rec.refTitle = "Query";
      else rec.refTitle = typeof refString === "string" ? firstLine(refString).slice(0, REF_TITLE_MAX) : "";
      const blockPoster = posterTitleOf(item);
      if (blockPoster) rec.refTitle = blockPoster;
      if (editing?.uid !== item.uid) setHeaderTitle(rec.header, String(rec.refTitle || item.title || "").slice(0, HEADER_TEXT_MAX));
      if (shortcutGone) {
        mountShortcutBody(rec, item, ref, { gone: true });
      } else if (isBoardRef && typeof shortcutInfo === "function") {
        if (item.open === false && !revealing(item)) {
          rec.revealPending = false;
          rec.roots = budget.roots;
          rec.contentKey = contentKeyFor(item);
          return;
        }
        mountShortcutBody(rec, item, ref);
      } else if (isBoardRef) {
        if (item.open === false && !revealing(item)) {
          rec.revealPending = false;
          rec.roots = budget.roots;
          rec.contentKey = contentKeyFor(item);
          return;
        }
        // Whiteboard shortcut: the same thumbnail from the referenced board's children. Never renderString (a nested overlay).
        const pulled = host?.pullBoard?.(ref, { prime: false });
        mountBoardBody(body, {
          uid: ref,
          string: refString,
          content: pulled?.[":block/children"] ?? pulled?.children ?? [],
          w: item.w,
          h: item.h,
          title: rec.refTitle,
          enhanced: false,
        }, { openUid: ref, cardEl: rec.el, headerEl: rec.header });
      } else if (typeof refString === "string" && isQueryString(refString) && host?.renderBlock) {
        budget.roots.push(mountQuery(body, ref, refString));
      } else if (isRoamTableString(refString)) {
        rec.el.classList.add("pxd-item--roam-table");
        // WS12: a static table needs every cell, so the pull is deep only when a static draw is possible at all.
        // One level past the column cap and one node past the cell cap, so a wider or cut-off table reads as too big.
        const deepKids = bigBoard() && fastTablesOn() && !upgradedTables.has(String(ref)) ? host?.pullTree?.(ref, STATIC_TABLE_COLS + 1, STATIC_TABLE_PULL) : null;
        const whole = Array.isArray(deepKids) && countTableNodes(deepKids) < STATIC_TABLE_PULL;
        mountTableCard(body, ref, budget, { cardUid: item.uid, kids: whole ? deepKids : null });
        armLayoutWatch(rec);
        rec.kidCount = 0;
        rec.kidRows = 0;
        const kids = Array.isArray(deepKids) ? deepKids : host?.pullTree?.(ref, 1, 40);
        if (Array.isArray(kids)) paintPinChip(body, kids);
      } else {
        rec.blockStringNode = null;
        const imageRef = typeof refString === "string" && classifyString(refString).kind === "image";
        // v3.49: a zoomed-in block card draws the crumb and the block, not the target's text above them. The rows come
        // from the pull; if the focused block is not in it, the text goes in first after all.
        const focusWait = !imageRef && Boolean(cardFocus.get(item.uid)) && Boolean(item.kids || revealing(item));
        const putString = (into, before = null) => {
          const parent = imageRef ? el("div", "pxd-item__media", into) : into;
          const node = renderRoot(parent, refString, imageRef ? "pxd-rs" : "pxd-rs pxd-item__string", ref);
          if (before && node && node.parentNode === into && before !== node) into.insertBefore(node, before);
          rec.blockStringNode = node;
          if (imageRef && !item.kids) {
            watchLoneImageMedia(rec, item, parent, { observe: true });
            watchLoneImageAutoFit(rec, item, parent);
          }
          return node;
        };
        if (typeof refString === "string" && refString.trim() && !focusWait) budget.roots.push(putString(body));
        const deep = Boolean(item.kids || imageRef || revealing(item));
        const tree = host?.pullTree?.(ref, deep ? CONTENT_DEPTH : 1, 200);
        const apply = (blocks, sync = false) => {
          if (gen !== rec.pullGen) return;
          if (disposed || !body.isConnected || (!sync && rec.contentKey !== contentKeyFor(item))) return;
          startRows();
          if (!refString?.trim() && !blocks?.length) el("div", "pxd-item__placeholder", body).textContent = "Empty card";
          rec.kidCount = visibleKids(blocks).length;
          rec.kidRows = kidRowsOf(blocks);
          rec.refBlocks = Array.isArray(blocks) ? blocks : null;
          if (imageRef) syncEndpointHits(rec, blocks);
          if (item.kids || revealing(item)) {
            const b = { n: 0, roots: [] };
            const keyed = rec.contentKey === contentKeyFor(item);
            const focusHit = focusWait ? focusHitOf(item, blocks) : null;
            if (focusWait && !focusHit && typeof refString === "string" && refString.trim()) {
              b.roots.push(putString(body, body.firstChild));
              if (keyed) rec.contentKey = contentKeyFor(item);
            }
            paintCardKids(body, item, b, blocks || [], false, focusWait ? focusHit : undefined);
            if (sync) budget.roots.push(...b.roots);
            else rec.roots.push(...b.roots);
            syncFocused(rec);
          }
          if (!sync) syncKidsBadge(rec, item);
          if (!body.querySelector?.(".pxd-chip--source")) {
            const chip = sourceChipOf(item);
            if (chip) {
              const node = buildSourceChip(doc, chip, {
                onOpen: (uid) => { try { host?.openInSidebar?.(uid); } catch { /* host */ } },
              });
              if (node) {
                appendSourceChip(body, node);
                armAuthorWatch(rec, chip, node);
              }
            }
          }
          paintPinChip(body, blocks);
          if (!sync) pingNoteLayout(rec);
        };
        if (tree && typeof tree.then === "function") {
          if (revealing(item)) {
            rec.revealPending = true;
            rec.revealDeep = deep;
          }
          tree.then((t) => {
            if (gen !== rec.pullGen) return;
            rec.revealPending = false;
            apply(t);
          }).catch(() => {
            if (gen === rec.pullGen) rec.revealPending = false;
          });
        } else {
          rec.revealPending = false;
          apply(tree, true);
        }
        armBlockWatch(rec, item);
        armRefRows(rec);
      }
    } else if (isQueryString(item.string) && host?.renderBlock) {
      budget.roots.push(mountQuery(body, item.uid, item.string));
    } else if (tableUidOf(item)) {
      rec.el.classList.add("pxd-item--roam-table");
      mountTableCard(body, tableUidOf(item), budget, { cardUid: item.uid, kids: item.content });
      armLayoutWatch(rec);
      if (typeof onTableShown === "function") { try { onTableShown(item); } catch { /* thumbs are optional */ } }
      rec.kidCount = 0;
      rec.kidRows = 0;
      paintPinChip(body, item.content);
    } else {
      // v3.49: zoomed in on a child, the crumb names the card, so its own text is not drawn above the block again.
      const showKids = Boolean(item.kids || revealing(item));
      const focusHit = showKids ? focusHitOf(item, item.content || []) : null;
      const web = !focusHit && !taskBlockOn(item) ? webCardModel(item) : null;
      if (web) paintWebHead(doc, body, web, (uid, action) => { try { onWebCard?.(uid, action); } catch { /* host */ } });
      if (item.string?.trim() && !focusHit) budget.roots.push(taskBlockOn(item) ? mountTaskLine(body, item) : renderRoot(body, item.string, web ? "pxd-rs pxd-item__string pxd-web-card__link" : "pxd-rs pxd-item__string", item.uid));
      rec.kidCount = visibleKids(item.content).length;
      rec.kidRows = kidRowsOf(item.content);
      if (showKids) paintCardKids(body, item, budget, item.content || [], false, focusHit);
      if (!item.string?.trim() && !(item.content || []).length) {
        el("div", "pxd-item__placeholder", body).textContent = "Empty card";
      }
      paintPinChip(body, item.content);
    }
    rec.roots = budget.roots;
    rec.contentKey = contentKeyFor(item, rec.stickyLive);
    pingNoteLayout(rec);
  };

  const regionWindow = () => doc.defaultView || globalThis;
  const roamPlexus = () => {
    const api = regionWindow().RoamPlexus ?? globalThis.RoamPlexus;
    return api && typeof api === "object" ? api : null;
  };
  const drawingEditorMounted = (drawingUid) => {
    if (!drawingUid) return false;
    // Roam ids read block-input-<window>-body-outline-<page>-<uid>.
    const suffix = `-${drawingUid}`;
    for (const root of doc.querySelectorAll?.('[id^="block-input-"]') || []) {
      if (String(root.id || "").endsWith(suffix) && root.querySelector?.(".excalidraw")) return true;
    }
    return false;
  };
  const blobOf = async (value) => {
    if (value == null) return null;
    if (typeof value?.then === "function") return blobOf(await value);
    if (typeof value === "string") return value.length ? value : null;
    if (typeof value === "object") return value;
    return null;
  };
  const canvasBlob = (canvas) => new Promise((resolve) => {
    if (!canvas || typeof canvas.toBlob !== "function") { resolve(null); return; }
    try { canvas.toBlob((blob) => continueAfterBlob(() => resolve(blob || null)), "image/png"); } catch { resolve(null); }
  });
  const snapshots = new Set(); // { holder, mount, stop, done } while a fallback thumbnail renders
  const waitDrawingImg = (holder, snap) => new Promise((resolve) => {
    const start = Date.now();
    snap.done = () => resolve(null);
    const tick = () => {
      if (disposed) { resolve(null); return; }
      const img = holder.querySelector?.("img.rm-inline-img.rm-inline-img--excalidraw");
      if (img && (img.complete || img.naturalWidth > 0)) { resolve(img); return; }
      if (Date.now() - start > 2500) { resolve(img || null); return; }
      snap.stop = later(tick, 40);
    };
    tick();
  });
  const dropSnapshot = (snap) => {
    snap.stop?.();
    snap.stop = null;
    snap.done?.();
    try { host?.unmount?.(snap.mount); } catch { /* nothing mounted */ }
    snap.holder.remove?.();
    snapshots.delete(snap);
  };
  const snapshotDrawing = async (drawingUid) => {
    const root = boardRoot();
    if (!host?.renderBlock || !doc.createElement || !root || disposed) return null;
    const holder = doc.createElement("div");
    holder.className = "pxd-snap-holder";
    holder.setAttribute?.("aria-hidden", "true");
    const mount = doc.createElement("div");
    holder.append(mount);
    root.append(holder);
    const snap = { holder, mount, stop: null, done: null };
    snapshots.add(snap);
    try { host.renderBlock(mount, drawingUid, { open: false }); } catch { /* no render */ }
    const img = await waitDrawingImg(mount, snap);
    let blob = null;
    if (img && !disposed) blob = await canvasBlob(copyDrawingPixels(img, doc));
    dropSnapshot(snap);
    return blob;
  };
  const loadDrawingBlob = async (api, drawingUid) => {
    if (interopAllowed() && api && Number(api.apiVersion) >= 6 && typeof api.thumbnail === "function") {
      let shot = null;
      try { shot = await blobOf(api.thumbnail(drawingUid, { maxWidth: 160 })); } catch { shot = null; }
      if (shot == null) {
        try { shot = await blobOf(api.thumbnail(drawingUid, { maxWidth: 160, render: true })); } catch { shot = null; }
      }
      return shot;
    }
    return snapshotDrawing(drawingUid);
  };
  const mountDrawingBody = (rec, item) => {
    const ref = item.target?.uid;
    const api = roamPlexus();
    const off = rec.el.classList.contains("pxd-item--offscreen");
    const detail = lod === "detail" && !off;
    let regions;
    if (api && typeof api.regionsOf === "function" && ref) {
      try {
        const rows = api.regionsOf(ref);
        regions = Array.isArray(rows) ? rows : [];
      } catch { regions = []; }
    }
    const token = {};
    rec.drawingToken = token;
    const paint = (blob) => {
      if (disposed || rec.drawingToken !== token || !rec.body?.isConnected) return;
      rec.drawingNode = renderDrawingCard(doc, rec.body, { title: item.title || "Drawing" }, {
        tier: lod,
        visible: detail,
        blob: detail ? blob : undefined,
        regions,
        open: ({ sidebar } = {}) => {
          const live = roamPlexus();
          if (live && typeof live.open === "function") {
            if (drawingEditorMounted(ref)) return;
            try { live.open(ref, { sidebar: Boolean(sidebar) }); } catch { /* host */ }
            return;
          }
          try { host?.openBlock?.(ref); } catch { /* host */ }
          try { onToast?.("the expand control is Roam's"); } catch { /* toast */ }
        },
        addRegion: (regionUid) => {
          if (!regionUid || typeof session?.addPublicCard !== "function") return;
          try { session.addPublicCard({ string: `((${regionUid}))` }); } catch { /* one write */ }
        },
      });
    };
    paint(null);
    if (!detail || !ref) return;
    void loadDrawingBlob(api, ref).then((blob) => { if (blob) paint(blob); }).catch(() => {});
  };
  const mountShapeBody = (rec, item, shape) => {
    const ref = item.target?.uid;
    rec.el.classList.add("pxd-item--libshape");
    rec.el.classList.toggle("pxd-item--unframed", shapeCardLook() === "unframed");
    rec.refTitle = String(shape.name || "Shape").slice(0, REF_TITLE_MAX);
    if (editing?.uid !== item.uid && !rec.renaming) setHeaderTitle(rec.header, rec.refTitle);
    const off = rec.el.classList.contains("pxd-item--offscreen");
    const detail = lod === "detail" && !off;
    const token = {};
    rec.shapeToken = token;
    const paint = (src) => {
      if (disposed || rec.shapeToken !== token || !rec.body?.isConnected) return;
      rec.shapeNode = renderShapeCard(doc, rec.body, { name: shape.name, library: shape.library }, {
        tier: lod,
        visible: detail,
        src: detail ? src : null,
        look: shapeCardLook(),
        openSidebar: () => { try { host?.openInSidebar?.(ref, "block"); } catch { /* host */ } },
      });
    };
    paint(null);
    if (!detail) return;
    void shapeSrcOf(shape).then((src) => { if (src) paint(src); }).catch(() => {});
  };
  // R10 Y4: a "Shape cards" change reaches the shape cards already on the board, with no rebuild.
  const offShapeLook = onSettingsChange((id) => {
    if (id !== SETTING_IDS.shapeCardLook || disposed) return;
    const bare = shapeCardLook() === "unframed";
    for (const rec of shells.values()) {
      if (!rec?.el?.classList?.contains("pxd-item--libshape")) continue;
      rec.el.classList.toggle("pxd-item--unframed", bare);
      rec.shapeNode?.classList?.toggle("pxd-shape-card--unframed", bare);
      if (rec.shapeNode?.dataset) rec.shapeNode.dataset.look = bare ? "unframed" : "framed";
      const img = rec.shapeNode?.querySelector?.("img.pxd-shape-card__img");
      if (img?.style) img.style.background = bare ? "transparent" : "";
    }
  });
  const mountRegionBody = (rec, item) => {
    const api = regionWindow().RoamPlexus ?? null;
    const ref = item.target?.uid;
    let text = "";
    try { text = ref ? host?.blockString?.(ref) || "" : ""; } catch { text = ""; }
    const model = regionRefModel(text, api);
    const caption = model?.caption ?? item.title ?? "";
    if (model?.drawingUid) item.regionDrawing = model.drawingUid;
    const off = rec.el.classList.contains("pxd-item--offscreen");
    const detail = lod === "detail" && !off;
    rec.regionNode = renderRegionCard(doc, rec.body, { caption }, {
      tier: lod,
      visible: detail,
      maxWidth: Math.max(1, Math.round(Number(rec.rect?.w || item.w) || 160)),
      thumbnail: detail ? (opts) => {
        if (!interopAllowed()) return null;
        if (lod !== "detail" || rec.el.classList.contains("pxd-item--offscreen")) return null;
        const live = regionWindow().RoamPlexus;
        if (!ref || typeof live?.thumbnail !== "function") return null;
        return live.thumbnail(ref, { maxWidth: opts?.maxWidth });
      } : undefined,
      open: ({ sidebar } = {}) => {
        const live = regionWindow().RoamPlexus;
        if (!ref || typeof live?.open !== "function") return;
        try { live.open(ref, { region: true, sidebar: Boolean(sidebar) }); } catch { /* host */ }
      },
    });
    if (detail) rec.regionWidth = rec.rect?.w ?? item.w;
  };

  // HEP-13: a book card gets a Read pill, a highlight of a book an Open in book pill. String tests only, plus one
  // props read for a ((ref)) target whose string opens with a quote mark.
  const paintEpubPill = (rec, item) => {
    if (typeof onEpubOpen !== "function" || item.type !== "card" || (item.kind !== "note" && item.kind !== "block")) return;
    if (item.collapsed && !revealing(item)) return;
    let state = null;
    try { state = epubCardState(item, rec.refString, host); } catch { state = null; }
    rec.el.classList.toggle("pxd-item--epub", state?.kind === "book");
    rec.el.classList.toggle("pxd-item--epub-hl", state?.kind === "highlight");
    if (!state) return;
    const pill = el("button", `pxd-epub-pill pxd-epub-pill--${state.kind} pxd-chrome`, rec.body);
    pill.type = "button";
    pill.textContent = state.kind === "book" ? "Read" : "Open in book";
    pill.setAttribute("aria-label", state.kind === "book" ? `Read ${state.source.title || "this book"}` : "Open in book");
    pill.setAttribute("data-tip", state.kind === "book" ? "epub.read" : "epub.open-in-book");
    for (const type of ["pointerdown", "mousedown", "dblclick"]) pill.addEventListener(type, stopEvent);
    pill.addEventListener("click", (event) => {
      stopEvent(event);
      try { onEpubOpen(state, item); } catch { /* host */ }
    });
  };

  const mountContent = (rec, item) => {
    const frozenKeep = Boolean(rec.frozen?.length);
    rec.frozen = null;
    rec.freezeKeep = frozenKeep;
    rec.freezeBefore = null;
    try {
      reserveCardHeight(rec, item);
      mountContentBody(rec, item);
      paintEpubPill(rec, item);
      syncFocused(rec);
      syncKidsBadge(rec, item);
      // Big boards watch their cards' contents only while the card is mounted.
      if (rec.type !== "section" && !rec.contentUnwatch && typeof host?.watchContent === "function") {
        try {
          const off = host.watchContent(item.uid);
          if (typeof off === "function") rec.contentUnwatch = off;
        } catch { /* contents refresh with the next board pull */ }
      }
    } finally {
      if (frozenKeep && rec.freezeBefore?.length) {
        const before = rec.freezeBefore;
        const waiting = (rec.roots || []).filter(renderedRoot).filter((r) => !rootHasContent(r));
        if (!waiting.length) {
          dropFrozenFrame(rec.body, before);
        } else {
          // R5 E1: async Reagent/React mounts (tables, images) leave .pxd-rs__live empty until the next tick;
          // keep the frozen frame visible until the new live root populates so the neighbour never flashes blank.
          const MO = doc.defaultView?.MutationObserver || globalThis.MutationObserver;
          const mos = [];
          let cancelTimer = null;
          const finish = () => {
            rec.freezeWait = null;
            for (const mo of mos) { try { mo.disconnect(); } catch { /* already off */ } }
            mos.length = 0;
            try { cancelTimer?.(); } catch { /* already ran */ }
            cancelTimer = null;
            dropFrozenFrame(rec.body, before);
          };
          const check = () => {
            if (disposed || waiting.every(rootHasContent)) finish();
          };
          if (typeof MO === "function") {
            for (const root of waiting) {
              const live = liveRootOf(root);
              if (!live) continue;
              const mo = new MO(check);
              try { mo.observe(live, { childList: true, subtree: true }); mos.push(mo); } catch { /* stub */ }
            }
          }
          cancelTimer = later(finish, 250);
          rec.freezeWait = finish;
        }
      }
      rec.freezeKeep = false;
      rec.freezeBefore = null;
    }
  };

  const mountSectionTitle = (rec, item) => {
    noteRender(item.uid);
    const frozenKeep = Boolean(rec.frozen?.length);
    rec.frozen = null;
    let before = null;
    try {
      unmountRoots(rec);
      if (frozenKeep) before = directChildren(rec.title);
      else rec.title.replaceChildren();
      const node = renderRoot(rec.title, item.string || "Section", "pxd-rs pxd-section__title-text", item.uid);
      if (!item.string) node.textContent = "Section";
      rec.roots = [node];
      rec.titleRendered = true;
      rec.contentKey = contentKeyFor(item);
    } finally {
      if (frozenKeep) dropFrozenFrame(rec.title, before);
    }
  };

  const unmountContent = (uid) => {
    const rec = shells.get(uid);
    if (!rec || editing?.uid === uid || mindEdit?.card === uid) return;
    dropRowOffs(rec);
    unmountRoots(rec);
    if (rec.type === "section") {
      rec.title.replaceChildren();
      rec.title.textContent = lastBoard?.items.get(uid)?.title || "Section";
      rec.titleRendered = false;
    } else {
      clearBody(rec);
      dropKidsBadge(rec);
      if (rec.type === "card") { rec.bare = true; rec.faced = false; rec.el.classList.add("pxd-item--bare"); }
      const gone = lastBoard?.items.get(uid);
      if (gone) paintThumb(rec, gone);
      onPageLayout?.(uid);
    }
    rec.contentKey = null;
    mounted.delete(uid);
    contentSched?.drop(uid);
    if (virtual() && isAttached(rec) && !keepAttached(uid, rec, activeShellUid()) && !nearView(uid, farRect(true))) { rec.el.remove(); noteCanvasDetach(); }
  };

  // One card body is one scheduler row. Already mounted bodies return done so renderBlock is not called again.
  // E2-5 (perf2): card bodies whose mount (Roam render included) took SLOW_MOUNT_MS or more, the last 30, for
  // view.longTasks() (QA3: a 4.4 s single task while panning at detail, not attributed).
  const SLOW_MOUNT_MS = 50;
  const slowMounts = [];
  // E3-3 (quietBodies): a body that was slow to mount before waits for a quiet background slice, one a slice; the shell
  // shows its header and card look meanwhile. A content pass during a pan mounted one in a 700-1,265 ms task.
  const heavyQueue = new Set();
  let heavyJob = null;
  let heavyNow = false;
  const queueHeavy = (uid) => {
    heavyQueue.add(uid);
    if (heavyJob || disposed) return;
    heavyJob = timers.bgRun(() => {
      for (const uid of heavyQueue) {
        heavyQueue.delete(uid);
        if (mounted.has(uid)) continue;
        // Out of view by now: a new row when it comes back.
        if (!wanted.has(uid)) { contentSched?.drop(uid); continue; }
        heavyNow = true;
        try { timedMount(uid); } finally { heavyNow = false; }
        break;
      }
      if (heavyQueue.size) return false;
      heavyJob = null;
      return true;
    }, { label: "body:slow", partMs: 1000, direct: true });
  };
  const timedMount = (uid) => {
    inViewRows.delete(uid);
    if (!heavyNow && quietBodies() && slowBodies.has(uid) && wanted.has(uid) && !mounted.has(uid) && editing?.uid !== uid) {
      queueHeavy(uid);
      return true;
    }
    const t0 = now();
    let did = false;
    try { did = mountScheduled(uid); return did; } finally {
      const ms = now() - t0;
      if (did && mounted.has(uid)) noteBodyMs(uid, ms);
      if (ms >= SLOW_MOUNT_MS) {
        slowMounts.push({ uid, kind: lastBoard?.items.get(uid)?.kind || "", ms: Math.round(ms), at: Math.round(t0) });
        if (slowMounts.length > 30) slowMounts.shift();
      }
    }
  };
  const mountScheduled = (uid) => {
    if (disposed || paused) return false;
    if (!wanted.has(uid)) return false;
    if (mounted.has(uid)) return true;
    const rec = shells.get(uid);
    const item = lastBoard?.items.get(uid);
    if (!rec || !item || editing?.uid === uid) return true;
    if (rec.type === "section") mountSectionTitle(rec, item);
    else mountContent(rec, item);
    mounted.delete(uid);
    mounted.set(uid, now());
    evict();
    return true;
  };
  // WS8: a big board with a body still due inside the view (inViewRows, set by fillContent) pumps in a plain task, one
  // CHUNK_MS slice at a time, instead of waiting on requestIdleCallback, which a busy Roam starves for hundreds of ms
  // (live move/trackpad: 868 ms from in view to readable). Margin bodies keep the idle callback.
  const inViewRows = new Set();
  // The last content pass named an attach rect, so a body outside inViewRows is in the margin, not in view.
  let marginOnly = false;
  // SW6: tracks whether contentSched's active timer was armed on the fast contentSoon path (true) vs slow bgIdle/idle (false).
  let schedFast = false;
  const contentSoon = (fn) => {
    // Space slices by one 60 Hz frame (16 ms) with a real timeRemaining countdown so wheel-zoom frames always paint
    // between mounts instead of stacking back-to-back 0 ms timers before composite.
    // W7 Z1-4 (hzBudget): slice and spacing both follow the display's frame (same share of each frame, so the same
    // bodies a second); at 60 Hz they are CHUNK_MS and 16 ms.
    const chunkMs = frameSliceMs(CHUNK_MS);
    const gapMs = chunkMs === CHUNK_MS ? 16 : Math.max(1, Math.round((16 * chunkMs) / CHUNK_MS));
    const run = () => {
      schedFast = false;
      const t0 = now();
      fn({ timeRemaining: () => Math.max(0, chunkMs - (now() - t0)), didTimeout: false });
    };
    if (typeof timers?.later === "function") return timers.later(run, gapMs, "content-soon");
    const t = setTimeout(run, gapMs);
    return () => clearTimeout(t);
  };
  contentSched = createRowScheduler({
    idle: (fn) => {
      if (inViewRows.size && virtual()) {
        let soon = true;
        try { soon = speedOf().contentSoon !== false; } catch { soon = true; }
        if (soon) {
          schedFast = true;
          return contentSoon(fn);
        }
      }
      schedFast = false;
      // R6 F1b S5: on a big board, bodies left after the in-view ones (the margin of the content rect) mount in
      // background slices: they wait out the idle gate after live and after input, then go 8 ms at a time.
      if (marginOnly && !inViewRows.size && virtual() && viewFirstOn() && typeof timers?.bgIdle === "function") return timers.bgIdle(fn, "content-margin");
      return timers?.idle ? timers.idle(fn, "content") : idle(fn);
    },
    now,
    budgetMs: CHUNK_MS,
    render: (uid) => timedMount(uid),
    eager: () => speedOf().budgetedMount === false,
  });
  const publishMountFps = () => {
    const fps = mountFpsFromStamps(frameStamps);
    if (fps == null) return;
    const bag = host?.stats;
    if (!bag || typeof bag !== "object") return;
    bag.mountFps = fps;
  };
  const stopFrames = () => {
    if (typeof frameSample === "function") frameSample();
    frameSample = null;
  };
  // rAF stamps while card bodies are still pending. speed-log stays off; the number lives on host.stats.
  const armFrames = () => {
    if (frameSample || disposed || typeof timers?.frame !== "function") return;
    if (!contentSched.pending()) return;
    frameSample = timers.frame((t) => {
      frameSample = null;
      if (disposed) return;
      pushFrameStamp(frameStamps, Number.isFinite(t) ? t : now());
      const more = contentSched.pending() > 0;
      // W7 Z1-4 (hzBudget): mountFps is a diagnostic (host.stats). Its median sorted up to 120 deltas every frame of
      // a zoom (48 ms self time in a rail-zoom run at 240 Hz); it is worked out every 30th frame and on the last one.
      let thin = false;
      try { thin = speedOf().hzBudget !== false; } catch { thin = false; }
      stampCount += 1;
      if (!thin || !more || stampCount % 30 === 0) publishMountFps();
      if (more) armFrames();
    });
  };

  // E3-3 (quietBodies): unmounts (the 10 s grace and the LRU cap) leave in background slices, one body a part, after
  // input and camera quiet. Each Roam unmount of a big outline costs about what its mount did (QA4: a `block` body
  // 699 ms to mount), and the grace timer unmounted every due body in one task: a 3-4 s `timer` task ~4 s after a
  // detail pan on the PhD main board.
  const quietBodies = () => { try { return speedOf().quietBodies !== false && typeof timers?.bgRun === "function"; } catch { return false; } };
  const unmountQueue = new Set();
  let unmountJob = null;
  const queueUnmount = (uid) => {
    unmountQueue.add(uid);
    if (unmountJob || disposed) return;
    unmountJob = timers.bgRun(() => {
      for (const uid of unmountQueue) {
        unmountQueue.delete(uid);
        if (!mounted.has(uid) || wanted.has(uid)) continue;
        unmountContent(uid);
        break;
      }
      if (unmountQueue.size) return false;
      unmountJob = null;
      return true;
    }, { label: "unmount", partMs: 8 });
  };
  // SW6: standalone public non-.enc image cards on an unencrypted graph render a direct <img> instead of a full Roam
  // React renderString root (~200x faster mount and zero React unmount cost). Encrypted graphs, .enc URLs, and mock
  // hosts without host.graphEncrypted() / host.isEncrypted() always stay on Roam's renderString (Rule 14).
  const fastImageFailed = new Set();
  const fastImageSpec = (item) => {
    if (item?.kind !== "image") return null;
    const encrypted = typeof host?.graphEncrypted === "function"
      ? host.graphEncrypted()
      : (typeof host?.isEncrypted === "function" ? host.isEncrypted() : null);
    if (encrypted !== false) return null;
    const win = doc?.defaultView;
    if (typeof win?.Image !== "function" && typeof win?.HTMLImageElement !== "function") return null;
    const parsed = parseLoneImage(item.string);
    if (!parsed || !PUBLIC_IMG_URL.test(parsed.url) || ENC_IMG_URL.test(parsed.url) || fastImageFailed.has(parsed.url)) return null;
    return parsed;
  };
  const isFastMounted = (uid) => {
    const rec = shells.get(uid);
    if (!rec || rec.type === "section") return false;
    return Boolean(fastImageSpec(lastBoard?.items.get(uid)));
  };
  const evict = () => {
    let roam = 0;
    let fast = 0;
    for (const uid of mounted.keys()) {
      const rec = shells.get(uid);
      if (!rec || rec.type === "section") continue;
      if (isFastMounted(uid)) fast += 1;
      else roam += 1;
    }
    let dropRoam = Math.max(0, roam - LRU_CAP);
    let dropFast = Math.max(0, fast - FAST_IMG_CAP);
    if (!dropRoam && !dropFast) return;
    const victims = [];
    const pick = (onlyUnwanted) => {
      for (const uid of mounted.keys()) {
        if (!dropRoam && !dropFast) break;
        if (shells.get(uid)?.type === "section") continue;
        if (onlyUnwanted && wanted.has(uid)) continue;
        if (!onlyUnwanted && victims.includes(uid)) continue;
        if (isFastMounted(uid)) {
          if (!dropFast) continue;
          dropFast -= 1;
        } else {
          if (!dropRoam) continue;
          dropRoam -= 1;
        }
        victims.push(uid);
      }
    };
    pick(true);
    pick(false);
    if (quietBodies()) { for (const uid of victims) if (!wanted.has(uid)) queueUnmount(uid); else unmountContent(uid); return; }
    victims.forEach(unmountContent);
  };

  let unmountTimer = null;
  const scheduleUnmounts = () => {
    if (unmountTimer) return;
    unmountTimer = later(() => {
      unmountTimer = null;
      if (disposed) return;
      const t = now();
      const sliced = quietBodies();
      for (const [uid, seen] of [...mounted]) {
        if (!wanted.has(uid) && unmountDue(seen, t, UNMOUNT_AFTER_MS - 1)) { if (sliced) queueUnmount(uid); else unmountContent(uid); }
      }
      if ([...mounted.keys()].some((u) => !wanted.has(u) && !unmountQueue.has(u))) scheduleUnmounts();
    }, UNMOUNT_AFTER_MS, "unmount-due");
  };

  // Decide which items need content for the current viewport; mount in idle chunks.
  // `quieted` unmounts every live Roam root while the user types outside the board.
  // The pixels stay: each live root is swapped for a static clone of itself.
  let lastContent = null;
  let quieted = false;
  let editHeld = false;
  let freezeGen = 0;
  let freezeFrame = null;
  const editQuietOn = () => {
    try { return speedOf().editQuiet !== false; } catch { return true; }
  };
  const directChildren = (node) => {
    const list = node?.children;
    if (!list) return [];
    const out = [];
    for (let i = 0; i < list.length; i += 1) out.push(list[i]);
    return out;
  };
  // The new root is already in `container`. Dropping the previous direct children cannot leave it empty.
  const dropFrozenFrame = (container, before) => {
    if (!container || !before?.length) return;
    for (const node of before) {
      if (node?.parentElement === container) {
        try { node.remove(); } catch { /* already gone */ }
      }
    }
  };
  const cancelFreezeFrame = () => {
    const cancel = freezeFrame;
    freezeFrame = null;
    if (typeof cancel === "function") {
      try { cancel(); } catch { /* already ran */ }
    }
  };
  const LIVE_ATTR = /^(?:id|contenteditable|tabindex)$/i;
  const attrNames = (node) => {
    const attrs = node?.attributes;
    if (!attrs) return [];
    if (typeof attrs.keys === "function") return [...attrs.keys()];
    const names = [];
    if (typeof attrs.length === "number") {
      for (let i = 0; i < attrs.length; i += 1) {
        const name = attrs[i]?.name || attrs[i]?.nodeName;
        if (name) names.push(name);
      }
    }
    return names;
  };
  const stripLiveAttrs = (node) => {
    const walk = (el) => {
      if (!el || el.nodeType !== 1) return;
      for (const name of attrNames(el)) {
        if (LIVE_ATTR.test(name) || /^on/i.test(name)) {
          try { el.removeAttribute(name); } catch { /* host */ }
        }
      }
      if (typeof el.getAttribute === "function" && el.getAttribute("id") == null && el.id && !/^el-\d+$/.test(String(el.id))) el.id = "";
      const list = el.children;
      for (let i = 0; i < (list?.length || 0); i += 1) if (list[i].nodeType === 1) walk(list[i]);
    };
    walk(node);
  };
  const liveRootOf = (node) => {
    if (!node || node.nodeType !== 1) return null;
    if (node.classList?.contains("pxd-embed-live") || node.classList?.contains("pxd-rs__live") || node.classList?.contains("pxd-item__editor--sticky")) return node;
    return node.querySelector?.(".pxd-rs__live, .pxd-embed-live, .pxd-item__editor--sticky") || null;
  };
  const renderedRoot = (node) => Boolean(liveRootOf(node));
  const rootHasContent = (node) => {
    const live = liveRootOf(node);
    if (!live) return false;
    if ((live.childNodes?.length || live.children?.length || 0) > 0) return true;
    return String(live.textContent || "").trim().length > 0;
  };
  // R5 E1 + C: never clone-freeze a root whose async React/Roam render is still empty, whose <img> has not decoded
  // yet or uses a blob: URL (Roam revokes .enc blob URLs, so cloneNode blanks them), picture/highlight media roots,
  // Roam Grid tables (mounted or hidden under roam-grid-prepaint-guard while hydrating), inline PDF readers/live
  // embeds, or subtrees carrying <canvas>/<iframe>/<video>/<object>.
  const isBlobUrl = (u) => /^blob:/i.test(String(u || "").trim());
  const canFreezeRoot = (node) => {
    if (!rootHasContent(node)) return false;
    if (
      node.classList?.contains?.("pxd-pdf-reader")
      || node.classList?.contains?.("pxd-embed-live")
      || node.classList?.contains?.("pxd-roam-table--grid")
      || node.parentElement?.classList?.contains?.("pxd-item__media")
      || node.parentElement?.classList?.contains?.("pxd-highlight-media")
    ) return false;
    if (node.querySelector?.("canvas, iframe, video, object, .rg-root, [data-roam-grid-uid], .pxd-pdf-reader, .pxd-embed-live, .rm-pdf-container, .rm-pdf-viewer-container, .PdfHighlighter")) return false;
    const rmTables = node.querySelectorAll?.(".rm-table") || [];
    if (rmTables.length) {
      const view = doc?.defaultView;
      for (const tbl of rmTables) {
        if (tbl.classList?.contains?.("rg-native-hidden")) return false;
        const vis = tbl.style?.visibility || "";
        const disp = tbl.style?.display || "";
        if (vis === "hidden" || disp === "none") return false;
        if (typeof view?.getComputedStyle === "function") {
          try {
            const cs = view.getComputedStyle(tbl);
            if (cs?.visibility === "hidden" || cs?.display === "none") return false;
          } catch { /* stub */ }
        }
      }
    }
    const imgs = node.querySelectorAll?.("img") || [];
    for (const img of imgs) {
      const attrSrc = String(img.getAttribute?.("src") || "").trim();
      const propSrc = String(img.src || "").trim();
      const curSrc = String(img.currentSrc || "").trim();
      if (isBlobUrl(attrSrc) || isBlobUrl(propSrc) || isBlobUrl(curSrc)) return false;
      if (!attrSrc && !propSrc && !curSrc) return false;
      if (img.complete === false || (img.complete === true && Number(img.naturalWidth) === 0)) return false;
    }
    if (!imgs.length && node.querySelector?.(".rm-inline-img__resize, .rm-encrypted-image")) return false;
    for (const svgImg of node.querySelectorAll?.("image") || []) {
      const href = String(svgImg.getAttribute?.("href") || svgImg.getAttribute?.("xlink:href") || "").trim();
      if (isBlobUrl(href)) return false;
    }
    return true;
  };
  // One public cloneNode per live root. Child copies stay inside that call, so a stepped clock counts roots.
  const holdQuiet = (rec, uid) => {
    if (!rec || editing?.uid === uid) return;
    const roots = (rec.roots || []).filter(renderedRoot);
    if (!roots.length) return;
    if (!roots.every(canFreezeRoot)) return;
    const clones = [];
    for (const root of roots) {
      const parent = root.parentElement;
      if (!parent || typeof root.cloneNode !== "function") continue;
      const clone = root.cloneNode(true);
      stripLiveAttrs(clone);
      clone.classList?.add("pxd-quiet");
      parent.insertBefore(clone, root);
      clones.push(clone);
    }
    unmountRoots(rec);
    for (const root of roots) {
      try { root.remove(); } catch { /* already gone */ }
    }
    rec.frozen = clones.length ? clones : null;
    rec.contentKey = null;
    mounted.delete(uid);
    contentSched?.drop(uid);
  };
  const freezeMounted = () => {
    const gen = freezeGen;
    cancelFreezeFrame();
    const queue = [];
    for (const [uid, rec] of shells) queue.push([uid, rec]);
    const pump = () => {
      freezeFrame = null;
      const chunkMs = frameSliceMs(CHUNK_MS);
      while (queue.length) {
        const start = now();
        let n = 0;
        while (queue.length && (n === 0 || now() - start < chunkMs)) {
          if (gen !== freezeGen || !quieted || disposed) return;
          const [uid, rec] = queue.shift();
          if (shells.get(uid) === rec) holdQuiet(rec, uid);
          n += 1;
        }
        if (!queue.length) return;
        if (typeof timers?.frame === "function") {
          freezeFrame = timers.frame(pump);
          return;
        }
      }
    };
    pump();
  };
  const cardHeavy = (item, rec) => {
    if (!item || item.type === "section") return false;
    if (item.kind === "image" && fastImageSpec(item)) return false;
    if (isHeavyRow(item.string) || isHeavyRow(rec?.refString) || item.tableUid) return true;
    return item.kind === "image" || item.kind === "pdf" || item.kind === "board" || item.kind === "drawing-ref" || Boolean(shapeRefOf(item));
  };
  const centreDist = (uid, visibleRect) => {
    const r = drawnRect(uid, lastRects?.get(uid));
    if (!r || !visibleRect) return 0;
    const cx = (Number(visibleRect.x) || 0) + (Number(visibleRect.w) || 0) / 2;
    const cy = (Number(visibleRect.y) || 0) + (Number(visibleRect.h) || 0) / 2;
    const dx = (Number(r.x) || 0) + (Number(r.w) || 0) / 2 - cx;
    const dy = (Number(r.y) || 0) + (Number(r.h) || 0) / 2 - cy;
    return dx * dx + dy * dy;
  };
  // PERF-3. Keep this call at the start of fillContent. An editing card is never a shell.
  const cssVar = (style, name) => (typeof style.getPropertyValue === "function" ? style.getPropertyValue(name) : style[name]) || "";
  // A later pass (gesture resume) must not rewrite a shell that is already right.
  const paintOneOffscreen = (uid, rec, visibleRect) => {
    if (!rec.el || rec.type === "section") return;
    const rect = drawnRect(uid, lastRects?.get(uid));
    // A virtual board keeps far shells out of the DOM, so the attached ones never take content-visibility: toggling it
    // on the border shells at every settle was ~2,000 class and style writes per pan.
    const off = !virtual() && Boolean(visibleRect) && shellOffscreen(uid, rect, visibleRect, { editingUid: editing?.uid ?? null });
    if (rec.el.classList.contains("pxd-item--offscreen") !== off) {
      rec.el.classList.toggle("pxd-item--offscreen", off);
    }
    if (!off) {
      if (cssVar(rec.el.style, "--pxd-iw")) rec.el.style.removeProperty("--pxd-iw");
      if (cssVar(rec.el.style, "--pxd-ih")) rec.el.style.removeProperty("--pxd-ih");
      const item = lastBoard?.items.get(uid);
      if (!paused && item?.kind === "region-ref" && lod === "detail" && mounted.has(uid) && editing?.uid !== uid && thumbRequest(rec.regionWidth, rec.rect?.w)) {
        mountContent(rec, item);
      }
      return;
    }
    const [iw, ih] = intrinsicSize(rect).split(" ");
    if (cssVar(rec.el.style, "--pxd-iw") !== iw) rec.el.style.setProperty("--pxd-iw", iw);
    if (cssVar(rec.el.style, "--pxd-ih") !== ih) rec.el.style.setProperty("--pxd-ih", ih);
  };
  const paintOffscreen = (visibleRect) => {
    const virt = virtual();
    for (const [uid, rec] of shells) {
      // A detached shell is painted when it attaches.
      if (virt && !isAttached(rec)) continue;
      paintOneOffscreen(uid, rec, visibleRect);
    }
  };
  // WS1: a canvas thumbnail holds the theme colours it was drawn with. A theme switch redraws the mounted ones on the
  // next content pass (the DOM thumbnail followed the CSS variables by itself).
  const repaintStaleThumbs = (uids) => {
    let key = null;
    for (const uid of uids) {
      if (!mounted.has(uid) || editing?.uid === uid) continue;
      const rec = shells.get(uid);
      const item = lastBoard?.items.get(uid);
      if (!rec?.body || !item || (item.kind !== "board" && !rec.refBoard)) continue;
      const drawn = rec.body.querySelector?.("canvas.pxd-board-preview__canvas-el");
      if (!drawn) continue;
      if (key === null) key = previewThemeKey(doc, boardRoot());
      if (drawn.__pxdThemeKey === key) continue;
      dropRowOffs(rec);
      unmountRoots(rec);
      clearBody(rec);
      rec.contentKey = null;
      mountContent(rec, item);
    }
  };
  const MARGIN_NEAR = 1e15;
  const fillContent = ({ visibleRect, attachRect = null, zoom = zoomCache, tier = null, dirty = null } = {}) => {
    zoomCache = zoom;
    // Bodies mount within visibleRect (a screen around the view); shells join the DOM within the tighter attachRect.
    cullShells(attachRect || visibleRect, attachSlice || undefined);
    paintOffscreen(visibleRect);
    if (!lastBoard || !lastRects || !contentSched) return;
    const next = new Set();
    if ((tier ?? lodForZoom(zoom)) === "detail") {
      for (const [uid, rec] of shells) {
        const r = drawnRect(uid, lastRects.get(uid));
        if (r && rectsIntersect(r, visibleRect)) next.add(uid);
      }
      if (picksOn()) {
        for (const uid of next) {
          const rec = shells.get(uid);
          if (rec?.propsLater) { rec.propsLater = false; renderBadges(rec); }
        }
      }
    } else {
      // map / overview LOD: section titles, text items and board thumbnails, including whiteboard-shortcut cards (plain divs) stay rendered; card bodies unmount later
      // W4: on the overview canvas tier the canvas draws text, images, PDF covers and highlights. Mounting their bodies
      // there pinned their shells in the DOM over it; only sections and board cards mount.
      const onCanvas = canvasCards();
      for (const [uid, rec] of shells) {
        const r = drawnRect(uid, lastRects.get(uid));
        const kind = lastBoard.items.get(uid)?.kind;
        const keep = onCanvas
          ? rec.type === "section" || rec.refBoard || kind === "board" || (rec.type === "text" && isAttached(rec))
          : rec.type === "section" || rec.type === "text" || rec.refBoard || rec.regionImg || kind === "board" || kind === "image" || kind === "pdf" || kind === "highlight";
        if (keep && r && rectsIntersect(r, visibleRect)) next.add(uid);
      }
    }
    const inView = attachRect && attachRect !== visibleRect ? attachRect : null;
    // SW6: sections only render a one-line title and fast direct-<img> cards hold zero Roam React roots, so neither
    // steals slots from the LRU_CAP (80) Roam-root budget. Roam-root cards stay capped at LRU_CAP (keeping quiet-freeze
    // and fit-view thrash bounded), while fast gallery images get their own generous cap (FAST_IMG_CAP).
    const nextSections = [];
    const nextFastImgs = [];
    const nextRoamCards = [];
    for (const uid of next) {
      const rec = shells.get(uid);
      if (rec?.type === "section") { nextSections.push(uid); continue; }
      const item = lastBoard.items.get(uid);
      const r = drawnRect(uid, lastRects.get(uid));
      const inside = !inView || Boolean(r && rectsIntersect(r, inView));
      const entry = [uid, uid === editing?.uid ? 0 : inside ? 1 : 2, centreDist(uid, visibleRect)];
      if (fastImageSpec(item)) nextFastImgs.push(entry);
      else nextRoamCards.push(entry);
    }
    if (nextRoamCards.length > LRU_CAP || nextFastImgs.length > FAST_IMG_CAP) {
      nextRoamCards.sort((a, b) => a[1] - b[1] || a[2] - b[2]);
      nextFastImgs.sort((a, b) => a[1] - b[1] || a[2] - b[2]);
      next.clear();
      for (const uid of nextSections) next.add(uid);
      for (const [uid] of nextRoamCards.slice(0, LRU_CAP)) next.add(uid);
      for (const [uid] of nextFastImgs.slice(0, FAST_IMG_CAP)) next.add(uid);
    }
    wanted = next;
    repaintStaleThumbs(next);
    if (lod === "detail") {
      for (const uid of next) {
        if (mounted.has(uid)) continue;
        const rec = shells.get(uid);
        if (rec?.type === "card") paintCardPreview(rec, lastBoard.items.get(uid));
      }
    }
    const t = now();
    for (const uid of next) if (mounted.has(uid)) mounted.set(uid, t);
    for (const uid of shells.keys()) if (!next.has(uid)) contentSched.want(uid, false);
    // null dirty is the first open: every visible body mounts once. A later diff remounts only its uids.
    const dirtyKnown = dirty != null && typeof dirty.has === "function";
    // WS8: bodies inside attachRect (the view plus a little) go first, light then heavy, nearest first; the margin of
    // visibleRect follows in one bucket by distance. Before, every light margin body mounted ahead of a heavy one in view.
    marginOnly = Boolean(inView);
    inViewRows.clear();
    for (const uid of next) {
      const rec = shells.get(uid);
      const item = lastBoard.items.get(uid);
      if (!rec || !item) continue;
      let heavy = cardHeavy(item, rec);
      let near = centreDist(uid, visibleRect);
      let inside = false;
      if (inView) {
        const r = drawnRect(uid, lastRects.get(uid));
        inside = Boolean(r && rectsIntersect(r, inView));
        if (!inside) {
          heavy = true;
          near += MARGIN_NEAR;
        }
      }
      if (contentSched.isDone(uid)) {
        if (mounted.has(uid)) continue;
        if (dirtyKnown && !dirty.has(uid)) continue;
        if (inside) inViewRows.add(uid);
        contentSched.reopen(uid, { heavy, near, wanted: true });
        continue;
      }
      if (inside && !mounted.has(uid)) inViewRows.add(uid);
      contentSched.place(uid, { heavy, near, wanted: true });
    }
    if (!paused && inViewRows.size && virtual() && !schedFast && contentSched.pending() > 0) {
      let soon = true;
      try { soon = speedOf().contentSoon !== false; } catch { soon = true; }
      if (soon) {
        contentSched.hold(true);
        contentSched.hold(false);
      }
    }
    if (!paused && contentSched.pending() > 0) armFrames();
    if ([...mounted.keys()].some((u) => !next.has(u))) scheduleUnmounts();
  };
  const scheduleContent = (args) => {
    lastContent = args;
    if (quieted) return;
    fillContent(args);
  };
  // Detach live Roam roots so a keystroke elsewhere does not re-render every card.
  // A clone of the current DOM stays in the same element until exit mounts the live root again.
  const quiet = (on) => {
    const next = Boolean(on);
    if (!next && editHeld) return;
    if (next === quieted) {
      if (next) {
        contentSched?.hold(true);
        freezeGen += 1;
        freezeMounted();
      }
      return;
    }
    quieted = next;
    freezeGen += 1;
    if (quieted) {
      contentSched?.hold(true);
      freezeMounted();
      return;
    }
    cancelFreezeFrame();
    contentSched?.hold(false);
    // lastContent.zoom is the last content pass. setZoom during the edit is the live camera,
    // and a replay of the old pass would drop the note editor's counter-scale.
    // R5 E1: pass the live `lod` and `dirty: null` so a stale map-tier or single-card dirty pass cannot drop
    // frozen table/image neighbours from `wanted` on edit exit.
    if (lastContent) fillContent({ ...lastContent, tier: lod, zoom: zoomCache, dirty: null });
  };
  // Held for the whole edit. quiet(false) from the 700 ms outside-typing timer cannot release it.
  // Exit mounts the quieted bodies before it returns. The idle pump would leave them blank for a turn.
  const restoreEditQuiet = () => {
    for (const uid of shells.keys()) {
      if (contentSched?.isDone(uid)) continue;
      contentSched?.renderNow(uid);
    }
  };
  const holdForEdit = (on) => {
    if (!editQuietOn()) {
      if (!on && editHeld) {
        editHeld = false;
        quiet(false);
        restoreEditQuiet();
      }
      return;
    }
    const next = Boolean(on);
    if (next === editHeld) {
      if (next) quiet(true);
      return;
    }
    editHeld = next;
    quiet(next);
    if (!next) restoreEditQuiet();
  };

  const setPaused = (on) => {
    const was = paused;
    paused = Boolean(on);
    contentSched?.hold(paused);
    if (was && !paused && lod === "detail") {
      for (const [uid, rec] of shells) {
        const item = lastBoard?.items.get(uid);
        if (item?.kind !== "region-ref" || editing?.uid === uid || !mounted.has(uid)) continue;
        if (rec.el.classList.contains("pxd-item--offscreen")) continue;
        if (!thumbRequest(rec.regionWidth, rec.rect?.w)) continue;
        mountContent(rec, item);
      }
    }
  };

  const setZoom = (zoom) => {
    const next = Number(zoom);
    const prevZoom = zoomCache;
    zoomCache = next > 0 && Number.isFinite(next) ? next : 1;
    if (lastContent && lastContent.zoom !== zoomCache) lastContent = { ...lastContent, zoom: zoomCache };
    if (zoomCache !== prevZoom) {
      closePeek();
      refreshRegionLayers();
    }
    // Fix L3 D-L3-3: at zoom 1 the counter-scale takes the textarea's height off, and a settle (a grip drag's too) sets
    // the zoom again: a three-line note was left one row high. Fit it to its text again, as enterEdit does.
    if (editing?.editor && scaleCardEditor(editing.editor, zoomCache, editing.rest) === false && !editing.editor.classList?.contains("pxd-page-edit")) fitEditorText(editing.editor);
    if (zoomCache !== prevZoom) for (const rec of shells.values()) if (rec.stickyLive && rec.editor && rec.editor !== editing?.editor) applyEditorCounterScale(rec.editor, zoomCache);
  };

  const setLod = (nextLod, zoom) => {
    const prev = lod;
    lod = nextLod === "map" || nextLod === "overview" ? nextLod : "detail";
    const canvasWas = canvasOn;
    try { canvasOn = lod === "overview" && speedOf().overviewCanvas === true && speedOf().overviewFast !== false; } catch { canvasOn = false; }
    // Leaving the canvas tier: the queue that waited there builds again, the cards in view first.
    // The view promotes the cards in the new view (promoteQueue) right after.
    if (canvasWas && !canvasOn && shellQueue.length && !priorityFrame) armShellPump();
    if (!canvasWas && canvasOn) {
      stopShellBg();
      // The board cards still queued are built now (a handful); the canvas draws every other card.
      if (virtual()) for (const uid of shellQueue.filter((u) => keepOnCanvas(lastBoard?.items.get(u)))) ensureShell(uid);
      armShellPump();
    }
    setZoom(zoom);
    closePeek();
    if (lod !== "detail") { closeCardPeek(); hideRowPort(); }
    if ((prev === "detail") !== (lod === "detail")) {
      // EK-2: a sticky is the live block at detail zoom and a static render below it.
      // A pdf reader is detail-only. Map lod paints the cover at the card's own size.
      let moved = false;
      for (const [uid, rec] of shells) {
        const item = lastBoard?.items.get(uid);
        if (rec.type === "text" && rec.contentKey && editing?.uid !== uid && isSticky(item)) {
          unmountContent(uid);
          moved = true;
        } else if (item?.kind === "pdf" && mounted.has(uid) && editing?.uid !== uid) {
          unmountContent(uid);
          applyPdfSize(rec);
          moved = true;
        } else if (item?.kind === "highlight" && mounted.has(uid) && editing?.uid !== uid) {
          unmountContent(uid);
          moved = true;
        } else if (lod !== "detail" && item && mounted.has(uid) && editing?.uid !== uid && tableUidOf(item) && tableThumbReady(item)) {
          // A live table grid is 1,000+ elements that make every restyle dearer; the map tier shows its PNG instead.
          unmountContent(uid);
          moved = true;
        } else if (item && item.kind !== "pdf" && ownsOpen(item) && mounted.has(uid) && editing?.uid !== uid) {
          unmountContent(uid);
          moved = true;
        }
      }
      if (moved && lastContent && !quieted) fillContent({ ...lastContent, tier: lod, zoom: zoomCache });
      // UX4 B6: the content pass after a zoom-in waits for the gesture to settle. Page cards in view show their
      // cached rows meanwhile instead of an empty box (cullRect is the view the flip was cut for).
      if (lod === "detail" && speedOf().steadyRows !== false) {
        let left = PREVIEW_CAP;
        for (const [uid, rec] of shells) {
          if (left <= 0) break;
          if (rec.type !== "card" || !isAttached(rec) || !nearView(uid)) continue;
          if (paintCardPreview(rec, lastBoard?.items.get(uid))) left -= 1;
        }
      }
    }
    if (prev !== lod) for (const rec of shells.values()) if (rec.kidsBtn || rec.kidCount > 0) syncKidsBadge(rec);
    if (badgesOn() && (prev === "detail") !== (lod === "detail")) {
      if (lod !== "detail") {
        const pending = [];
        for (const rec of shells.values()) if (rec.badgeEl) pending.push(rec);
        const step = () => {
          for (const rec of pending.splice(0, 40)) {
            rec.badgeEl.remove();
            rec.badgeEl = null;
            rec.badgeKey = null;
          }
          if (pending.length) {
            if (timers?.frame) timers.frame(step);
            else step();
          }
        };
        // The class flip is the frame the zoom crossed. Badge removal waits for the
        // next frame when a frame timer exists, so the two do not share one long task.
        if (timers?.frame) timers.frame(step);
        else step();
      } else {
        renderAllBadges();
      }
    }
  };

  // ---------------------------------------------------------------- preview during gestures
  // Queued member cards have no shell. The cover keeps their rects until the gesture ends.
  let coverShift = null;
  // E2-6 (perf2, speed flag dragLayer): a drag of a big selection moves its attached shells into one group per layer
  // (.pxd-drag-layer, the last child of the sections and items layers, so it stacks where they did) and a pointer frame
  // writes one transform per group instead of one per shell (QA3: 125 composited shells, frame p50 200 ms). The drop
  // puts each shell back in board order at its last preview spot, in the drop's task.
  let dragGroup = null;
  const beginDragGroup = (set) => {
    if (dragGroup || disposed) return false;
    const make = (layer) => {
      const g = doc.createElement("div");
      g.className = "pxd-drag-layer";
      g.style.cssText = "position:absolute;left:0;top:0;width:0;height:0;overflow:visible;pointer-events:none;will-change:transform;";
      layer.append(g);
      return g;
    };
    const recs = [];
    for (const uid of set) {
      const rec = shells.get(uid);
      if (rec?.el && isAttached(rec)) recs.push(rec);
    }
    if (!recs.length) return false;
    const group = { sections: make(sectionsLayer), items: make(itemsLayer), recs, before: new Map(), last: null };
    for (const rec of [...recs].sort((a, b) => indexOfUid(a.uid) - indexOfUid(b.uid))) {
      group.before.set(rec, rec.el.style.transform);
      (rec.type === "section" ? group.sections : group.items).append(rec.el);
    }
    dragGroup = group;
    return true;
  };
  const endDragGroup = () => {
    const group = dragGroup;
    if (!group) return;
    dragGroup = null;
    for (const rec of group.recs) {
      if (rec.el.parentElement !== group.sections && rec.el.parentElement !== group.items) continue;
      // A shell nothing re-placed during the drag lands at its last preview spot (the commit re-places it there).
      const at = group.last?.get(rec.uid);
      if (at && rec.el.style.transform === group.before.get(rec)) rec.el.style.transform = `translate(${at.x}px, ${at.y}px)`;
      rec.el.remove();
    }
    attachMany(new Set(group.recs.filter((rec) => rec.el && !isAttached(rec) && shells.get(rec.uid) === rec)));
    group.sections.remove();
    group.items.remove();
  };
  const previewMove = (uids, dx, dy, board, rects) => {
    const set = new Set(uids);
    for (const u of uids) for (const d of descendantsOf(board, u)) set.add(d);
    if (!dx && !dy) coverShift = null;
    else {
      coverShift = new Map();
      for (const uid of set) {
        const r = rects.get(uid);
        if (!r) continue;
        coverShift.set(uid, { x: r.x + dx, y: r.y + dy, w: r.w, h: r.h });
      }
    }
    const live = new Map();
    const grouped = dragGroup;
    if (grouped) {
      const t = `translate(${dx}px, ${dy}px)`;
      grouped.sections.style.transform = t;
      grouped.items.style.transform = t;
    }
    for (const uid of set) {
      const rec = shells.get(uid);
      const r = rects.get(uid);
      if (!rec || !r) continue;
      const moved = { x: r.x + dx, y: r.y + dy, w: r.w, h: r.h };
      if (!grouped || (rec.el.parentElement !== grouped.items && rec.el.parentElement !== grouped.sections)) rec.el.style.transform = `translate(${moved.x}px, ${moved.y}px)`;
      live.set(uid, moved);
    }
    if (grouped) grouped.last = live;
    noteOverviewQueue();
    return live;
  };
  const previewRects = (list) => {
    const live = new Map();
    for (const r of list) {
      const rec = shells.get(r.uid);
      if (!rec) continue;
      position(rec, { x: r.x, y: r.y, w: r.w, h: r.h });
      live.set(r.uid, { x: r.x, y: r.y, w: r.w, h: r.h });
    }
    return live;
  };

  // Sections only: live auto-fit growth during a drag positions section shells and nothing else.
  const previewSectionRects = (list) => {
    const live = new Map();
    for (const r of list || []) {
      const rec = shells.get(r.uid);
      if (!rec || rec.type !== "section") continue;
      position(rec, { x: r.x, y: r.y, w: r.w, h: r.h });
      live.set(r.uid, { x: r.x, y: r.y, w: r.w, h: r.h });
    }
    return live;
  };
  // Snap shells back to the model rects (a cancelled or refused gesture).
  const resetRects = (rectsMap, uids = null) => {
    for (const uid of uids ? [...uids] : [...shells.keys()]) {
      const rec = shells.get(uid);
      const r = rectsMap?.get?.(uid);
      if (rec && r) position(rec, { x: r.x, y: r.y, w: r.w, h: r.h });
    }
  };
  const isLoneImageCard = (rec, item) => {
    if (!item || item.type !== "card") return false;
    if (item.kind === "image") return true;
    if (item.kind === "block" && item.target?.uid) {
      if (item.kids) return false;
      if (rec?.body?.classList?.contains?.(SOURCE_BODY)) return false;
      let refStr = typeof rec.refString === "string" ? rec.refString : null;
      if (refStr === null && typeof host?.blockString === "function") {
        try { refStr = host.blockString(item.target.uid); } catch { refStr = null; }
      }
      return typeof refStr === "string" && classifyString(refStr).kind === "image";
    }
    return false;
  };
  const imageAspectOf = (uid) => {
    const rec = shells.get(uid);
    const item = lastBoard?.items.get(uid);
    if (!rec || !item || item.type !== "card") return null;
    if (!isLoneImageCard(rec, item)) return null;
    const chromeX = IMAGE_CARD_CHROME_X;
    const chromeY = IMAGE_CARD_CHROME_Y;
    const img = rec.body?.querySelector?.(".pxd-item__media img.rm-inline-img")
      || rec.body?.querySelector?.(".pxd-item__media img")
      || rec.body?.querySelector?.("img");
    const natW = Number(img?.naturalWidth);
    const natH = Number(img?.naturalHeight);
    if (natW > 0 && natH > 0) return { ratio: natW / natH, chromeX, chromeY };
    const r = rec.rect || lastRects?.get(uid);
    const iw = (Number(r?.w) || Number(item.w) || 0) - chromeX;
    const ih = (Number(r?.h) || Number(item.h) || 0) - chromeY;
    if (iw > 0 && ih > 0) return { ratio: iw / ih, chromeX, chromeY };
    return null;
  };
  const tableFitHeightOf = (uid, width = null) => {
    const rec = shells.get(uid);
    const item = lastBoard?.items.get(uid);
    if (!rec || !item || item.type !== "card" || item.collapsed || editing?.uid === uid) return null;
    const tableHost = tableHostOf(rec);
    if (!tableHost || tableHost.classList?.contains?.("pxd-roam-table--grid") || tableHost.querySelector?.("[data-roam-grid-uid], .rg-root")) return null;
    const w = Number(width) > 0 ? Number(width) : (Number(rec.rect?.w) || Number(item.w) || 0);
    const scaledH = typeof tableHost.__pxdMeasureTableH === "function"
      ? tableHost.__pxdMeasureTableH(w)
      : (Number(tableHost.__pxdScaledH) || 0);
    if (!(scaledH > 0)) return null;
    const headerH = Number(rec.header?.offsetHeight) || 0;
    let borderY = 0;
    let padY = 0;
    try {
      const csEl = doc.defaultView?.getComputedStyle?.(rec.el);
      borderY = (parseFloat(csEl?.borderTopWidth) || 0) + (parseFloat(csEl?.borderBottomWidth) || 0);
      const csBody = doc.defaultView?.getComputedStyle?.(rec.body);
      padY = (parseFloat(csBody?.paddingTop) || 0) + (parseFloat(csBody?.paddingBottom) || 0);
    } catch { /* stub */ }
    const chromeY = borderY + padY > 0 ? borderY + padY : (headerH > 0 ? 12 : 22);
    const extra = tableHost.style?.overflowX === "auto" ? 8 : 0;
    return Math.min(900, Math.max(MIN_SIZES.card.h, Math.ceil(headerH + scaledH + chromeY + extra)));
  };
  const highlightFitHeightOf = (uid, width = null) => {
    const rec = shells.get(uid);
    const item = lastBoard?.items.get(uid);
    if (!rec || !item || item.type !== "card" || item.kind !== "highlight" || item.collapsed || editing?.uid === uid) return null;
    const body = rec.body;
    if (!body) return null;
    const elSt = rec.el?.style;
    const bodySt = body.style;
    const savedElW = elSt ? elSt.width : null;
    const savedBody = bodySt ? { flex: bodySt.flex, height: bodySt.height } : null;
    const w = Number(width) > 0 ? Math.round(Number(width)) : 0;
    if (elSt && w > 0) elSt.width = `${w}px`;
    if (bodySt) { bodySt.flex = "0 0 auto"; bodySt.height = "auto"; }
    const natural = Number(body.scrollHeight) || 0;
    if (bodySt && savedBody) { bodySt.flex = savedBody.flex; bodySt.height = savedBody.height; }
    if (elSt && w > 0) elSt.width = savedElW;
    if (!(natural > 0)) return null;
    const headerH = Number(rec.header?.offsetHeight) || 0;
    let borderY = 0;
    try {
      const csEl = doc.defaultView?.getComputedStyle?.(rec.el);
      borderY = (parseFloat(csEl?.borderTopWidth) || 0) + (parseFloat(csEl?.borderBottomWidth) || 0);
    } catch { /* stub */ }
    return Math.min(900, Math.max(MIN_SIZES.card.h, Math.ceil(headerH + natural + borderY)));
  };
  // World-unit height of a mounted card's header plus body content (or { w, h } when a tall or small lone-image card narrows);
  // null when there is nothing to measure.
  const measureContent = (uid, opts = {}) => {
    const rec = shells.get(uid);
    if (!rec || rec.type === "section" || lod !== "detail" || !mounted.has(uid) || rec.bare) return null;
    const item = lastBoard?.items.get(uid);
    if (item?.collapsed) return null;
    if (isLoneImageCard(rec, item)) {
      const img = rec.body?.querySelector?.(".pxd-item__media img.rm-inline-img")
        || rec.body?.querySelector?.(".pxd-item__media img")
        || rec.body?.querySelector?.("img");
      const natW = Number(img?.naturalWidth);
      const natH = Number(img?.naturalHeight);
      if (!(natW > 0) || !(natH > 0)) return null;
      const styledW = parseFloat(rec.el?.style?.width);
      const cardW = Number.isFinite(styledW) && styledW > 0 ? styledW : (Number(item?.w) || DEFAULT_SIZES.card.w);
      const defaultW = Number(opts?.defaultW) || DEFAULT_SIZES.card.w;
      const keepWidth = typeof opts?.keepWidth === "boolean"
        ? opts.keepWidth
        : (Math.round(cardW) !== Math.round(defaultW) || session?.wasResized?.(uid) === true);
      // In detail view, an unfolded, non-bare lone-image card hides its header (display: none), so chromeY is border only.
      const sized = imageCardSize(natW, natH, cardW, { keepWidth });
      if (!sized) return null;
      return sized.w !== cardW ? sized : sized.h;
    }
    const tableFit = tableFitHeightOf(uid, Number(item?.w) || null);
    if (tableFit != null) return tableFit;
    const highlightFit = highlightFitHeightOf(uid, Number(item?.w) || null);
    if (highlightFit != null) return highlightFit;
    // The body is a flex child of a fixed-height card, so its scrollHeight is clamped to the box. Let it take its
    // natural height for the read (a one-off user action), then put the inline styles back.
    const body = rec.body;
    const st = body?.style;
    const saved = st ? { flex: st.flex, height: st.height } : null;
    if (st) { st.flex = "0 0 auto"; st.height = "auto"; }
    const natural = Number(body?.scrollHeight) || 0;
    if (st && saved) { st.flex = saved.flex; st.height = saved.height; }
    const h = (Number(rec.header?.offsetHeight) || 0) + natural;
    return h > 0 ? h : null;
  };

  const setStyleImportant = (st, prop, camel, value) => {
    if (!st) return;
    if (typeof st.getPropertyValue === "function" && typeof st.getPropertyPriority === "function") {
      if (st.getPropertyValue(prop) === value && st.getPropertyPriority(prop) === "important") return;
      st.setProperty(prop, value, "important");
      return;
    }
    if (st[prop] === value && (!camel || st[camel] === value)) return;
    if (typeof st.setProperty === "function") st.setProperty(prop, value, "important");
    else st[prop] = value;
    if (camel) st[camel] = value;
  };
  const syncLoneImageMedia = (rec, item = null) => {
    if (!rec?.body || editing?.uid === rec.uid) return;
    if (rec.body.classList?.contains?.(SOURCE_BODY)) return;
    const lone = rec.el?.classList?.contains?.("pxd-item--lone-image")
      || Boolean(item && isLoneImageCard(rec, item));
    if (!lone) return;
    const media = rec.body.querySelector?.(".pxd-item__media");
    if (!media) return;
    const img = media.querySelector?.("img.rm-inline-img") || media.querySelector?.("img");
    if (!img) return;
    for (let cur = img.parentElement; cur && cur !== media; cur = cur.parentElement) {
      const st = cur.style;
      if (!st) continue;
      setStyleImportant(st, "display", "display", "block");
      setStyleImportant(st, "width", "width", "100%");
      setStyleImportant(st, "height", "height", "100%");
      setStyleImportant(st, "max-width", "maxWidth", "100%");
      setStyleImportant(st, "max-height", "maxHeight", "100%");
      setStyleImportant(st, "min-width", "minWidth", "0");
      setStyleImportant(st, "min-height", "minHeight", "0");
    }
    if (img.hasAttribute?.("width")) img.removeAttribute("width");
    if (img.hasAttribute?.("height")) img.removeAttribute("height");
    const ist = img.style;
    if (ist) {
      setStyleImportant(ist, "display", "display", "block");
      setStyleImportant(ist, "width", "width", "100%");
      setStyleImportant(ist, "height", "height", "100%");
      setStyleImportant(ist, "max-width", "maxWidth", "100%");
      setStyleImportant(ist, "max-height", "maxHeight", "none");
      setStyleImportant(ist, "min-width", "minWidth", "0");
      setStyleImportant(ist, "min-height", "minHeight", "0");
      setStyleImportant(ist, "object-fit", "objectFit", "contain");
      setStyleImportant(ist, "object-position", "objectPosition", "center");
      const tf = typeof ist.getPropertyValue === "function" ? ist.getPropertyValue("transform") : ist.transform;
      if (tf && tf !== "none") {
        if (typeof ist.removeProperty === "function") ist.removeProperty("transform");
        else ist.transform = "";
      }
    }
  };
  const dropImageMediaWatch = (rec) => {
    try { rec?.imgMediaOff?.(); } catch { /* already off */ }
    if (rec) rec.imgMediaOff = null;
  };
  const watchLoneImageMedia = (rec, item, media, { observe = true } = {}) => {
    dropImageMediaWatch(rec);
    if (!media || !item || !isLoneImageCard(rec, item)) return;
    const uid = item.uid;
    syncLoneImageMedia(rec, item);
    const offs = [];
    const onLoad = (event) => {
      const target = event?.target;
      if (target && String(target.tagName || "").toLowerCase() !== "img") return;
      if (disposed || shells.get(uid) !== rec) return;
      syncLoneImageMedia(rec, item);
      Promise.resolve().then(() => {
        if (!disposed && shells.get(uid) === rec) syncLoneImageMedia(rec, item);
      });
    };
    media.addEventListener?.("load", onLoad, true);
    offs.push(() => media.removeEventListener?.("load", onLoad, true));
    if (observe) {
      const MO = doc.defaultView?.MutationObserver || globalThis.MutationObserver;
      if (typeof MO === "function") {
        const mo = new MO(() => {
          if (disposed || shells.get(uid) !== rec) return;
          syncLoneImageMedia(rec, item);
        });
        try {
          mo.observe(media, { childList: true, subtree: true });
          offs.push(() => { try { mo.disconnect(); } catch { /* already off */ } });
        } catch { /* stub */ }
      }
    }
    rec.imgMediaOff = () => { for (const fn of offs) { try { fn(); } catch { /* already off */ } } };
  };

  // One-shot auto-fit for a lone-picture card created in this session without known picture dimensions.
  const autoFittedImages = new Set();
  const deferredAutoFit = new Set();
  const dropImageAutoFit = (rec) => {
    try { rec?.imgFitOff?.(); } catch { /* already off */ }
    if (rec) rec.imgFitOff = null;
  };
  const tryAutoFitImage = (uid) => {
    if (disposed || !uid || autoFittedImages.has(uid)) return;
    if (typeof session?.canAutoFitImage !== "function" || !session.canAutoFitImage(uid)) {
      dropImageAutoFit(shells.get(uid));
      deferredAutoFit.delete(uid);
      return;
    }
    if (peekBlocked || editing) {
      deferredAutoFit.add(uid);
      return;
    }
    const rec = shells.get(uid);
    if (!rec || !rec.el?.classList?.contains?.("pxd-item--lone-image")) return;
    const measured = measureContent(uid, { keepWidth: false });
    const ok = measured && typeof measured === "object"
      ? Number.isFinite(measured.h) && measured.h > 0
      : Number.isFinite(measured) && measured > 0;
    if (!ok) return;
    deferredAutoFit.delete(uid);
    autoFittedImages.add(uid);
    dropImageAutoFit(rec);
    if (typeof session.autoFitImage === "function") {
      session.autoFitImage(uid, measured);
    } else {
      session.consumeAutoFitImage?.(uid);
      void session.fitToContent?.(uid, measured);
    }
  };
  const flushDeferredAutoFit = () => {
    if (disposed || peekBlocked || editing || !deferredAutoFit.size) return;
    const list = [...deferredAutoFit];
    deferredAutoFit.clear();
    for (const uid of list) tryAutoFitImage(uid);
  };
  const watchLoneImageAutoFit = (rec, item, media) => {
    dropImageAutoFit(rec);
    if (!media || !item || !isLoneImageCard(rec, item)) return;
    if (autoFittedImages.has(item.uid)) return;
    if (typeof session?.canAutoFitImage !== "function" || !session.canAutoFitImage(item.uid)) return;
    const uid = item.uid;
    const onLoad = (event) => {
      const target = event?.target;
      if (target && String(target.tagName || "").toLowerCase() !== "img") return;
      tryAutoFitImage(uid);
    };
    media.addEventListener("load", onLoad, true);
    rec.imgFitOff = () => media.removeEventListener("load", onLoad, true);
    const existing = media.querySelector?.("img.rm-inline-img") || media.querySelector?.("img");
    if (existing && imageDecoded(existing)) {
      Promise.resolve().then(() => {
        if (!disposed) tryAutoFitImage(uid);
      });
    }
  };

  // ---------------------------------------------------------------- badges and focus (read-only, never touch the model)
  // `shown` holds the names the card's property chips already show; those are not repeated here.
  const attrChipsOf = (rec, item, shown = null) => {
    if (item.kind === "board") return [];
    const lines = [];
    const own = item.kind === "block" ? rec.refString : item.string;
    if (typeof own === "string") lines.push(...own.split("\n"));
    const out = [];
    const push = (name, raw) => {
      if (out.length >= ATTR_CHIPS_MAX || shown?.has(name)) return;
      const value = plainText(raw, 40);
      if (value) out.push(`${plainText(name, 24)}: ${value}`);
    };
    for (const line of lines) {
      const name = attrNameOf(line);
      if (name && !skipChildString(line)) push(name, line.slice(line.indexOf("::") + 2));
    }
    // R9: children through the attribute model (values under a bare Name::, pass-through blocks, no relationship attrs).
    for (const a of assertionsOf(item.content || [])) {
      if (!skipChildString(a.string)) push(a.name, displayValue(a));
    }
    return out;
  };

  // Task chips: due, project, priority, repeat, status, waiting-for and GTD. Clicking one opens its popover when
  // Better Tasks can write it; without Better Tasks they are plain read-only marks.
  const taskChipsOf = (task) => {
    const edit = Boolean(bt?.available?.()) && typeof onTaskChip === "function";
    const note = edit ? " Click to change. Changes go through Better Tasks, so Cmd+Z there is Roam's undo." : "";
    const out = [];
    if (task.due) {
      out.push({ cls: "due", text: task.due.short, title: `Due ${task.due.text}.${note}`, overdue: task.due.overdue, today: task.due.today, task: edit ? "due" : null });
    } else if (edit && taskChips === "full" && !task.done) {
      out.push({ cls: "due", text: "+ Due", title: `Set a due date.${note}`, empty: true, task: "due" });
    }
    if (taskChips !== "full") return out;
    if (task.project) out.push({ cls: "project", text: task.project, title: `Project ${task.project}.${note}`, task: edit ? "project" : null });
    if (task.priorityGlyph) out.push({ cls: "priority", text: task.priorityGlyph, title: `Priority ${task.priority}.${note}`, task: edit ? "priority" : null });
    if (task.repeat) out.push({ cls: "repeat", text: "\u21BB", title: `Repeats: ${task.repeat}.${note}`, task: edit ? "repeat" : null });
    if (task.status) out.push({ cls: "status", text: task.status, title: `Status ${task.status}` });
    if (task.waitingFor) out.push({ cls: "waiting", text: task.waitingFor, title: `Waiting for ${task.waitingFor}` });
    if (task.gtd) out.push({ cls: "gtd", text: task.gtd, title: `GTD ${task.gtd}` });
    return out;
  };

  let changedUids = null;
  let badgeBuilds = 0;
  // Everything the chip list reads, as primitives and object identities (compared one by one with ===). item.string and
  // item.content change in place on a typed edit, so both are in the list. P2-3: the values that are the same for every
  // card in one pass (day, Better Tasks editable, task names, attribute options) are read once per pass, and each record
  // keeps one slot array that is overwritten in place, so an unchanged pass allocates nothing.
  const BADGE_SLOTS = 20;
  let badgePassOn = false;
  let badgePassVal = null;
  let badgeArrayAllocs = 0;
  let badgePassKeys = 0;
  // F1b-1: the badgeMemo speed flag is read once per pass (undefined: not read yet in this pass), once per lone call.
  let badgeMemoPass;
  let badgeMemoReads = 0;
  const badgeMemoOn = () => {
    if (badgePassOn && badgeMemoPass !== undefined) return badgeMemoPass;
    badgeMemoReads += 1;
    const on = speedOf().badgeMemo !== false;
    if (badgePassOn) badgeMemoPass = on;
    return on;
  };
  const badgePassNow = () => {
    badgePassKeys += 1;
    const day = new Date();
    return {
      editable: Boolean(bt?.available?.()) && typeof onTaskChip === "function",
      names: taskNamesSig(),
      attr: attrOptionsSig(),
      day: day.getFullYear() * 10000 + day.getMonth() * 100 + day.getDate(),
    };
  };
  const slotDiff = (arr, i, v) => { if (arr[i] === v) return 0; arr[i] = v; return 1; };
  // True when every input equals the last painted one (and the record has painted before). Always leaves the slots current.
  const badgeInputsSame = (rec, item) => {
    let arr = rec.badgeIn;
    let changed = 0;
    if (!arr) { arr = rec.badgeIn = new Array(BADGE_SLOTS); badgeArrayAllocs += 1; changed = 1; }
    const pass = badgePassOn ? (badgePassVal || (badgePassVal = badgePassNow())) : badgePassNow();
    const info = badgeMap?.get?.(rec.uid) || null;
    changed |= slotDiff(arr, 0, item);
    changed |= slotDiff(arr, 1, item.string);
    changed |= slotDiff(arr, 2, item.content);
    changed |= slotDiff(arr, 3, item.kind);
    changed |= slotDiff(arr, 4, item.type);
    changed |= slotDiff(arr, 5, rec.refString);
    changed |= slotDiff(arr, 6, info?.refs);
    changed |= slotDiff(arr, 7, info?.boards);
    changed |= slotDiff(arr, 8, info?.open);
    changed |= slotDiff(arr, 9, info?.done);
    changed |= slotDiff(arr, 10, info?.comments);
    changed |= slotDiff(arr, 11, info?.commentThread);
    changed |= slotDiff(arr, 12, commentCount(lastBoard, rec.uid));
    changed |= slotDiff(arr, 13, showBadges);
    changed |= slotDiff(arr, 14, taskChips);
    changed |= slotDiff(arr, 15, lod);
    changed |= slotDiff(arr, 16, pass.editable);
    changed |= slotDiff(arr, 17, pass.names);
    changed |= slotDiff(arr, 18, pass.attr);
    changed |= slotDiff(arr, 19, pass.day);
    return changed === 0 && rec.badgeInOk === true;
  };
  const attrOptionsSig = () => { const o = attrOptions(); return `${o.commaRefs}|${o.remoteProxies}`; };
  // One pass over every shell shares one pass key.
  const renderAllBadges = () => {
    const outer = badgePassOn;
    badgePassOn = true;
    if (!outer) { badgePassVal = null; badgeMemoPass = undefined; }
    try { for (const rec of shells.values()) renderBadges(rec); } finally { if (!outer) { badgePassOn = false; badgePassVal = null; badgeMemoPass = undefined; } }
  };
  const renderBadges = (rec) => {
    const changed = Boolean(changedUids?.has(rec.uid));
    if (changed !== (rec.changedPaint === true)) {
      rec.changedPaint = changed;
      rec.el.classList.toggle("pxd-item--changed", changed);
    }
    const item = lastBoard?.items.get(rec.uid);
    const picked = picksOn();
    const visible = (showBadges || picked) && lod === "detail" && rec.type === "card" && item && editing?.uid !== rec.uid;
    const clear = () => { if (rec.badgeEl) { rec.badgeEl.remove(); rec.badgeEl = null; } rec.badgeKey = null; rec.badgeInOk = false; };
    if (!visible) return clear();
    // W7 P1-4 (badgeMemo): the chips are a function of these inputs. Same inputs as the last paint and the row still in
    // place means nothing to build. Property chips (picks) read outside state, so a picked board always builds.
    let memo = false;
    if (!picked && badgeMemoOn()) {
      memo = true;
      const same = badgeInputsSame(rec, item);
      if (same && rec.badgeKey === rec.badgeInKey && (rec.badgeEl ? rec.badgeEl.parentElement === rec.el : rec.badgeKey === null)) return;
      rec.badgeInOk = false;
    } else rec.badgeInOk = false;
    badgeBuilds += 1;
    const chips = [];
    let propChips = [];
    if (picked) {
      // No view rect yet (first sync): wait for the content pass, which knows what is on screen.
      if (cullRect && nearView(rec.uid)) {
        rec.propsLater = false;
        try { propChips = (typeof propChipsOf === "function" ? propChipsOf(rec.uid) : null) || []; } catch { propChips = []; }
      } else rec.propsLater = true;
    }
    if (!showBadges) {
      for (const c of propChips) chips.push({ cls: "prop", text: `${c.name}: ${c.text}`, title: `${c.name}:: ${c.text}` });
      const painted = paintBadges(rec, chips, clear);
      rec.badgeInOk = memo; rec.badgeInKey = rec.badgeKey;
      return painted;
    }
    const info = badgeMap?.get?.(rec.uid) || null;
    if (info?.refs > 0) chips.push({ cls: "refs", text: countText(info.refs, "ref", "refs"), title: `${countText(info.refs, "reference", "references")} to this card` });
    const regionCount = imageRegionRows(item.content).length;
    if (regionCount > 0) chips.push({ cls: "regions", text: regionBadge(regionCount), title: `${regionCount} ${regionCount === 1 ? "region" : "regions"}` });
    if (info?.boards > 0) chips.push({ cls: "boards", text: `on ${countText(info.boards, "board", "boards")}`, title: "Shown on other boards", action: "boards" });
    if (info && (info.open > 0 || info.done > 0)) chips.push({ cls: "todo", text: `${info.open || 0}/${info.done || 0}`, title: `${info.open || 0} open, ${info.done || 0} done` });
    const comments = commentBadgeCount(info?.comments ? { count: info.comments } : null, commentCount(lastBoard, rec.uid));
    if (comments > 0) chips.push({ cls: "comments", text: `${comments}`, title: `${comments} ${comments === 1 ? "comment" : "comments"}`, ...(info?.commentThread ? { action: "comments" } : {}) });
    const task = isTaskCard(item) ? taskMeta(item.string, item.content) : null;
    if (task) {
      if (taskChips !== "none") chips.unshift(...taskChipsOf(task));
    } else {
      const due = item.type === "card" ? dueChip(item.content) : null;
      if (due) chips.unshift({ cls: "due", text: due.text, title: "Due", overdue: due.overdue });
    }
    let at = 0;
    while (chips[at] && (chips[at].cls === "due" || chips[at].cls === "project" || chips[at].cls === "priority" || chips[at].cls === "repeat" || chips[at].cls === "status" || chips[at].cls === "waiting" || chips[at].cls === "gtd")) at += 1;
    chips.splice(at, 0, ...propChips.map((c) => ({ cls: "prop", text: `${c.name}: ${c.text}`, title: `${c.name}:: ${c.text}` })));
    const shown = propChips.length ? new Set(propChips.map((c) => c.name)) : null;
    for (const text of attrChipsOf(rec, item, shown)) chips.push({ cls: "attr", text });
    const painted = paintBadges(rec, chips, clear);
    rec.badgeInOk = memo; rec.badgeInKey = rec.badgeKey;
    return painted;
  };
  const paintBadges = (rec, chips, clear) => {
    if (!chips.length) return clear();
    const key = JSON.stringify(chips);
    if (rec.badgeEl && rec.badgeKey === key) return;
    clear();
    const row = el("div", "pxd-item__badges", rec.el);
    for (const chip of chips) {
      const node = el(chip.action || chip.task ? "button" : "span", `pxd-badge-chip pxd-badge-chip--${chip.cls}`, row);
      node.textContent = chip.text;
      if (chip.overdue) node.classList.add("pxd-badge-chip--overdue");
      if (chip.today) node.classList.add("pxd-badge-chip--today");
      if (chip.empty) node.classList.add("pxd-badge-chip--empty");
      if (chip.task) {
        node.type = "button";
        node.setAttribute("aria-label", chip.title || chip.text);
        node.setAttribute("data-task-chip", chip.task);
        for (const type of ["pointerdown", "mousedown", "dblclick"]) node.addEventListener(type, stopEvent);
        node.addEventListener("click", (event) => { event.stopPropagation(); onTaskChip?.(rec.uid, chip.task, node); });
      }
      if (chip.title) node.title = chip.title;
      if (chip.action) {
        node.type = "button";
        node.setAttribute("aria-label", chip.title || chip.text);
        for (const type of ["pointerdown", "mousedown", "dblclick"]) node.addEventListener(type, stopEvent);
        node.addEventListener("click", (event) => { event.stopPropagation(); onBadgeClick?.(rec.uid, chip.action); });
      }
    }
    rec.badgeEl = row;
    rec.badgeKey = key;
  };

  // The moved mark and its badge text on a card shell; a card that left the source shows that mark instead.
  const paintMoved = (el, uid) => {
    const on = Boolean(followMoved?.has(uid)) && !followLeft?.has(uid);
    el.classList?.toggle?.("pxd-item--moved", on);
    if (on) el.setAttribute?.("data-pxd-moved", `Moved to ${followMoved.get(uid) || "another heading"}`);
    else el.removeAttribute?.("data-pxd-moved");
  };
  const setFollowLeft = (set) => {
    followLeft = set instanceof Set && set.size ? set : null;
    for (const rec of shells.values()) {
      if (rec.type === "section") continue;
      rec.el.classList?.toggle?.("pxd-item--left", Boolean(followLeft?.has(rec.uid)));
      if (followMoved) paintMoved(rec.el, rec.uid);
    }
  };
  const setFollowMoved = (map) => {
    followMoved = map instanceof Map && map.size ? map : null;
    for (const rec of shells.values()) {
      if (rec.type !== "section") paintMoved(rec.el, rec.uid);
    }
  };
  // PXD-17: the query card filtering the board wears a mark, so it is clear which card dims the rest.
  const setFilterCard = (uid) => {
    filterCardUid = uid || null;
    for (const rec of shells.values()) {
      if (rec.type === "section") continue;
      rec.el.classList?.toggle?.("pxd-item--filtering", rec.uid === filterCardUid);
    }
  };
  const setChanged = (set) => {
    changedUids = set instanceof Set && set.size ? set : null;
    renderAllBadges();
  };
  let badgeSig = null;
  const badgeStatsSig = (map) => {
    if (!map?.size) return "";
    const parts = [];
    for (const [uid, info] of map) parts.push(`${uid}:${info?.refs}|${info?.boards}|${info?.open}|${info?.done}|${info?.comments}`);
    parts.sort();
    return parts.join(";");
  };
  const setBadges = (map) => {
    const next = map instanceof Map ? map : new Map();
    if (speedOf().stepSettle !== false) {
      const sig = badgeStatsSig(next);
      if (badgeSig !== null && sig === badgeSig) { badgeMap = next; return; }
      badgeSig = sig;
    }
    badgeMap = next;
    if (badgesOn()) renderAllBadges();
  };
  // The Task Status Tags list changed (ready, unload, rename, recolour): rebuild the palette and repaint tasks.
  const refreshStatuses = () => {
    statusPal = null;
    statusSig = paletteEntries(palette()).map((row) => `${row.name}:${row.glyph}:${row.light?.base}:${row.dark?.base}`).join("|");
    renderAllBadges();
    if (!lastBoard) return;
    // Task cards whose content key changed are cleared by the sync; the content pass mounts them again.
    const tasks = new Set();
    for (const [uid, item] of lastBoard.items) if (isTaskCard(item)) tasks.add(uid);
    sync({ board: lastBoard, rects: lastRects, dirty: tasks });
    if (lastContent) scheduleContent({ ...lastContent, dirty: tasks });
  };
  const setTaskChips = (mode) => {
    const next = ["full", "due only", "none"].includes(mode) ? mode : "full";
    if (next === taskChips) return;
    taskChips = next;
    renderAllBadges();
  };
  const setShowBadges = (on) => {
    const next = Boolean(on);
    if (next === showBadges) return;
    showBadges = next;
    renderAllBadges();
  };
  let trailBadgeSig = "";
  const setTrailBadges = (map) => {
    const next = map instanceof Map ? map : new Map();
    let sig = "";
    if (next.size) {
      const parts = [];
      for (const [k, v] of next) parts.push(`${k}=${v}`);
      sig = parts.join("|");
    }
    if (sig === trailBadgeSig) return;
    trailBadgeSig = sig;
    trailBadgeMap = next;
    for (const [uid, rec] of shells) {
      if (next.has(uid) || rec.trailBadge) paintTrailBadge(rec, uid);
    }
  };

  const setFocus = (uids) => {
    focusSet = uids ? new Set(uids) : null;
    for (const [uid, rec] of shells) {
      const on = Boolean(focusSet && !focusSet.has(uid));
      if (rec.focusDim === on) continue;
      rec.focusDim = on;
      rec.el.classList.toggle(rec.type === "section" ? "pxd-section--focus-dim" : "pxd-item--focus-dim", on);
    }
    if (!focusSet) return;
    const selected = selectedPrimary ? lastBoard?.items.get(selectedPrimary) : null;
    if (selected && focusSet.has(selectedPrimary)) {
      const heavy = ownHeavyUid(selected);
      if (heavy) openEmbed(heavy, { implicit: true });
      return;
    }
    const heavies = [];
    for (const uid of focusSet) {
      const heavy = ownHeavyUid(lastBoard?.items.get(uid));
      if (heavy) heavies.push(heavy);
    }
    if (heavies.length === 1) openEmbed(heavies[0], { implicit: true });
  };

  const setSelection = (uids, { solo = false } = {}) => {
    const list = Array.isArray(uids) ? uids : [];
    const set = new Set(list);
    // E2: only the one selected card is marked solo, so a selection change restyles one or two shells, not the board.
    const soloUid = solo && list.length === 1 ? list[0] : null;
    // C2: at the canvas tier the selected card is a real shell (it moves, resizes and edits like one).
    if (canvasCards() && list.length && !shells.has(list[list.length - 1])) ensureShell(list[list.length - 1]);
    let primary = null;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      if (shells.has(list[i])) { primary = list[i]; break; }
    }
    for (const [uid, rec] of shells) {
      const on = set.has(uid);
      // A new shell leaves selected unset. That is not selected, so the first pass
      // writes only the card that turned on.
      if (Boolean(rec.selected) !== on) {
        rec.selected = on;
        rec.el.classList.toggle(rec.type === "section" ? "pxd-section--selected" : "pxd-item--selected", on);
      }
      const isSolo = uid === soloUid && rec.type !== "section";
      if (Boolean(rec.solo) !== isSolo) {
        rec.solo = isSolo;
        rec.el.classList.toggle(SOLO_CLASS, isSolo);
      }
      const tab = uid === primary ? 0 : -1;
      if (rec.tabStop !== tab) {
        rec.tabStop = tab;
        rec.el.tabIndex = tab;
      }
    }
    if (primary === selectedPrimary) return;
    selectedPrimary = primary;
    if (!primary) return;
    if (virtual()) attachShell(shells.get(primary));
    const heavy = ownHeavyUid(lastBoard?.items.get(primary));
    if (heavy) openEmbed(heavy, { implicit: true });
  };
  const setHover = (uid) => {
    const jobs = speedOf().gestureJobs !== false;
    for (const [u, rec] of shells) {
      const on = u === uid;
      // Unset hover is not hovered. Clearing hover must not touch every shell.
      if (Boolean(rec.hover) === on) continue;
      rec.hover = on;
      if (jobs) {
        if (on) rec.el.setAttribute("data-pxd-hover", "");
        else rec.el.removeAttribute("data-pxd-hover");
        rec.el.classList.remove("pxd-item--drop");
      } else {
        rec.el.classList.toggle("pxd-item--drop", on);
        rec.el.removeAttribute("data-pxd-hover");
      }
    }
  };

  // ---------------------------------------------------------------- edit mode
  const onFocusSteal = (event) => {
    if (!editing) return;
    const target = event.target;
    if (!target || editing.editor.contains?.(target)) return;
    const isInput = target.classList?.contains?.("rm-block__input") || String(target.tagName || "").toLowerCase() === "textarea";
    if (!isInput) return;
    const hostEl = typeof target.closest === "function" ? target.closest("[data-uid]") : null;
    const uid = hostEl?.dataset?.uid || String(target.id || "").match(/([A-Za-z0-9_-]{9})$/)?.[1];
    if (uid !== editing.targetUid) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    event.stopImmediatePropagation?.();
  };
  const onDocPointerDown = (event) => {
    if (!editing) return;
    if (editing.rec.el.contains?.(event.target)) return;
    lastOutsideDown = now();
  };
  const attachFocusGuard = () => {
    if (focusGuard || typeof doc.addEventListener !== "function") return;
    doc.addEventListener("focus", onFocusSteal, true);
    doc.addEventListener("scroll", onFocusSteal, true);
    doc.addEventListener("pointerdown", onDocPointerDown, true);
    focusGuard = () => {
      doc.removeEventListener("focus", onFocusSteal, true);
      doc.removeEventListener("scroll", onFocusSteal, true);
      doc.removeEventListener("pointerdown", onDocPointerDown, true);
    };
  };
  const detachFocusGuard = () => {
    floorTeardown?.();
    floorTeardown = null;
    focusGuard?.();
    focusGuard = null;
  };

  // Focus floor: when Roam drops focus to <body> mid-edit (Enter creating a child block), refocus its live textarea.
  // Never writes to the graph (rule 19.2) and stands down for any real pointer or focus target outside the editor.
  const FLOOR_WINDOW_MS = 600;
  const FLOOR_POINTER_MS = 300;
  const FLOOR_MAX = 4;
  const FLOOR_SPAN_MS = 1500;
  const frameLater = (fn) => {
    if (timers?.frame) return timers.frame(fn);
    const raf = globalThis.requestAnimationFrame;
    if (typeof raf === "function") { const id = raf(fn); return () => globalThis.cancelAnimationFrame?.(id); }
    const t = setTimeout(fn, 16);
    return () => clearTimeout(t);
  };
  const rootOfLayer = () => itemsLayer?.closest?.(".pxd-root") ?? null;
  const focusLost = (a) => !a || a === doc.body || a === doc.documentElement || a === rootOfLayer();
  const findLiveTextarea = (e) => {
    const list = [...(e.editor.querySelectorAll?.("textarea") || [])];
    if (!list.length) return null;
    const ta = [...list].reverse().find((n) => String(n.id || "").startsWith("block-input-")) || list[list.length - 1];
    return ta?.isConnected ? ta : null;
  };
  const floorTick = (e) => {
    const f = floor;
    if (!f) return;
    f.cancel = null;
    const stop = () => { if (floor === f) floor = null; };
    if (editing !== e || disposed || lastOutsideDown > f.start - FLOOR_POINTER_MS || doc.hasFocus?.() === false) return stop();
    const a = doc.activeElement;
    if (e.editor.contains?.(a)) return stop();
    if (!focusLost(a)) return stop();
    const ta = findLiveTextarea(e);
    if (ta) { recoveries.push(now()); focusRoamInput(ta); return stop(); }
    if (now() - f.start < FLOOR_WINDOW_MS) f.cancel = frameLater(() => floorTick(e));
    else stop();
  };
  const armFloor = () => {
    const e = editing;
    if (!e || disposed || !e.ready || floor) return false;
    const t = now();
    recoveries = recoveries.filter((x) => t - x < FLOOR_SPAN_MS);
    if (recoveries.length >= FLOOR_MAX) {
      // The cap only rate-limits a focus ping-pong with Roam; it must not strand the editor on <body> (typing then goes
      // nowhere). Nothing else re-arms after the burst, so look again once the oldest recovery has aged out.
      if (!floorRetry) {
        floorRetry = later(() => {
          floorRetry = null;
          if (editing === e && !disposed && focusLost(doc.activeElement)) armFloor();
        }, FLOOR_SPAN_MS - (t - recoveries[0]) + 20);
      }
      return false;
    }
    floor = { start: t, cancel: null };
    floor.cancel = frameLater(() => floorTick(e));
    return true;
  };
  // PXD-1: each Roam textarea that takes focus in the card types without rewriting its text child, which restyled
  // the whole board twice a key (quiet-textarea.js). A sticky's textarea already has focus when the floor attaches.
  const quietInput = (node) => {
    try { if (speedOf().quietTextarea === false) return; } catch { /* default on */ }
    quietTextarea(node);
  };
  const attachFloor = (e) => {
    const onIn = (event) => {
      e.ready = true;
      quietInput(event?.target);
    };
    if (e.editor.contains?.(doc.activeElement)) quietInput(doc.activeElement);
    const onOut = (event) => {
      if (editing !== e || !e.ready) return;
      const to = event.relatedTarget;
      if (to) return; // focus moved to a real target (inside the editor or elsewhere)
      armFloor();
    };
    e.editor.addEventListener("focusin", onIn);
    e.editor.addEventListener("focusout", onOut);
    const MO = doc.defaultView?.MutationObserver || globalThis.MutationObserver;
    let mo = null;
    if (typeof MO === "function") {
      mo = new MO(() => { if (editing === e && e.ready && focusLost(doc.activeElement)) armFloor(); });
      try { mo.observe(e.editor, { childList: true, subtree: true }); } catch { /* stub */ }
    }
    // The editing card grows with its text: report its live height so the view can grow the section around it.
    const RO = doc.defaultView?.ResizeObserver || globalThis.ResizeObserver;
    let ro = null;
    if (typeof RO === "function" && onEditResize) {
      ro = new RO(() => { if (editing === e) onEditResize(e.uid, Number(e.rec.el?.offsetHeight) || 0); });
      try { ro.observe(e.editor); } catch { /* stub */ }
    }
    floorTeardown = () => {
      e.editor.removeEventListener("focusin", onIn);
      e.editor.removeEventListener("focusout", onOut);
      mo?.disconnect();
      ro?.disconnect();
      floor?.cancel?.();
      floor = null;
      floorRetry?.();
      floorRetry = null;
    };
  };
  const recoverFocus = () => armFloor();

  const stopEvent = (event) => event.stopPropagation();
  // Rule 19.1: keep these off the diagram block's ancestors. mouseup is NOT listed on purpose: Roam arms
  // block drag-select on the mousedown it gets from the editor and disarms it only in a document-level
  // bubble mouseup listener. Stopping mouseup leaves that state armed, and the next block that appears
  // under the resting pointer (the one Enter creates) turns the text edit into a block selection.
  // UX4 B5: Reference Path boxes on the board's ancestors (outside .pxd-root) are hidden while a card editor is open.
  // On <body>, not <html>: the live harness teardown drops <html> when it carries pxd classes.
  let bodyMarked = false;
  const markEditingBody = (on) => {
    const want = Boolean(on) && speedOf().refPathContain !== false;
    if (want === bodyMarked) return;
    bodyMarked = want;
    // An attribute under the bodyAttrs flag: a class change on <body> restyles the whole document.
    try { setBodyState(doc.body, BODY_EDITING, want); } catch { /* no body */ }
  };
  const EDITOR_STOPPED = ["pointerdown", "pointerup", "click", "dblclick", "wheel", "mousedown"];

  const EDIT_FADE_MS = 80;
  // offsetHeight is layout pixels. getBoundingClientRect is after the world scale, and using it
  // as min-height makes the card grow by that scale on the next frame.
  const boxHeight = (node) => {
    const h = Number(node?.offsetHeight) || 0;
    return h > 0 ? h : 0;
  };
  const prefersReducedMotion = () => {
    const mq = doc.defaultView?.matchMedia;
    if (typeof mq !== "function") return false;
    try { return Boolean(mq.call(doc.defaultView, "(prefers-reduced-motion: reduce)")?.matches); }
    catch { return false; }
  };
  const motionInstant = () => {
    if (prefersReducedMotion()) return true;
    const root = itemsLayer?.closest?.(".pxd-root") || sectionsLayer?.closest?.(".pxd-root") || null;
    if (!root) return false;
    if (root.classList?.contains("pxd-root--motion-off")) return true;
    const mode = root.getAttribute?.("data-motion") || "";
    return mode === "reduced" || mode === "none";
  };
  const clearEditFade = (e) => {
    e?.fadeCancel?.();
    e?.releaseCancel?.();
    e?.caretCancel?.();
    if (e) { e.fadeCancel = null; e.releaseCancel = null; e.caretCancel = null; }
  };
  // The static layer stays in the body until the editor is opaque, then this drops it.
  const dropStaticLayer = (rec) => {
    const keepRefOff = rec?.keepRefs?.length ? rec.refOff : null;
    if (keepRefOff) rec.refOff = null;
    unmountRoots(rec);
    if (keepRefOff) rec.refOff = keepRefOff;
    rec.ghost?.remove();
    rec.ghost = null;
    rec.body?.querySelector?.(".pxd-page-edit--hydrating")?.classList?.remove?.("pxd-page-edit--hydrating");
  };
  const releaseEditLock = (rec) => {
    if (!rec?.el) return;
    rec.el.style.minHeight = "";
    // Drop the edit !important pin. The value stays; only the priority goes back to the normal inline height.
    if (rec.el.style?.height) rec.el.style.height = rec.el.style.height;
    if (rec.body?.style) rec.body.style.minHeight = "";
    rec.el.classList.remove("pxd-item--xfade");
  };

  // EK-1: Roam only sizes its textarea on the next input, so a card with two lines of text opened clipped to one.
  // Give the textarea its content height once, as Roam does on input; a later input still resizes it.
  const fitEditorText = (editor) => {
    for (const ta of editor.querySelectorAll?.("textarea") || []) {
      const need = Number(ta.scrollHeight) || 0;
      if (need > (Number(ta.clientHeight) || 0) + 1 && !ta.style?.height) ta.style.height = `${need}px`;
    }
  };

  const PAGE_FOCUS_MS = 1000;
  const pageInput = (editor, row) => {
    if (row) {
      for (const node of editor.querySelectorAll?.(".rm-block__input") || []) {
        if (String(node.id || node.getAttribute?.("id") || "").endsWith(`-${row}`)) return node;
      }
      return null;
    }
    return editor.querySelector?.(".rm-block__input") || editor.querySelector?.("textarea") || null;
  };
  // PCW-2. An empty page renders Roam's "Click here to start writing" prompt, not a block input. It only makes the
  // first block when clicked, so a double-click on an empty page card used to need a second click to get a caret.
  const EMPTY_PAGE_TEXT = "click here to start writing";
  const emptyPagePrompt = (editor) => {
    if (!editor || editor.querySelector?.(".rm-block__input") || editor.querySelector?.("textarea")) return null;
    let found = null;
    if (String(editor.textContent || "").toLowerCase().includes("start writing")) {
      const stack = Array.from(editor.children || []).reverse();
      let seen = 0;
      while (stack.length && seen < 600) {
        const node = stack.pop();
        if (node?.nodeType !== 1) continue;
        seen += 1;
        const hint = String(node.getAttribute?.("data-placeholder") || "").toLowerCase();
        if (hint.includes("start writing") || String(node.textContent || "").trim().toLowerCase().startsWith(EMPTY_PAGE_TEXT)) found = node;
        const kids = node.children ? Array.from(node.children) : [];
        for (let i = kids.length - 1; i >= 0; i -= 1) stack.push(kids[i]);
      }
    }
    if (found) return found;
    for (const sel of ["#rm-first-block-input", ".rm-empty-page"]) {
      try {
        const hit = editor.querySelector?.(sel);
        if (hit) return hit;
      } catch { /* selector */ }
    }
    return null;
  };
  // Page cards focus the clicked row on the first frame its input exists. They do not wait for hydrate-quiet.
  const waitPageInput = async (editor, row, uid) => {
    const start = now();
    let input = pageInput(editor, row);
    let prompted = false;
    while (!input && now() - start < PAGE_FOCUS_MS) {
      if (!prompted) {
        const prompt = emptyPagePrompt(editor);
        if (prompt) {
          prompted = true;
          focusRoamInput(prompt);
          input = pageInput(editor, row);
          if (input) break;
        }
      }
      await new Promise((resolve) => { frameLater(resolve); });
      if (disposed || editing?.uid !== uid) return null;
      input = pageInput(editor, row);
    }
    return input || editor.querySelector?.(".rm-block__input") || editor.querySelector?.("textarea") || null;
  };
  // PCW-3. Roam's setBlockFocusAndSelection focuses the row's textarea at the caret. A synthetic click after it put the
  // caret back at the start and let the browser's focus scroll move the card. True once a textarea in the editor
  // (the asked row's, when the id says) has focus.
  const pageFocusLanded = (editor, row) => {
    const active = doc.activeElement;
    if (!active || !editor?.contains?.(active)) return false;
    if (String(active.tagName || "").toUpperCase() !== "TEXTAREA") return false;
    const id = String(active.id || "");
    return !row || !id || id.endsWith(`-${row}`);
  };
  // One frame, or 32 ms when frames are not running (a hidden tab), whichever comes first.
  const frameOrSoon = () => new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    frameLater(finish);
    if (typeof globalThis.setTimeout === "function") globalThis.setTimeout(finish, 32);
  });

  const NOTE_INPUT_MS = 400;
  const noteInput = (editor) => editor.querySelector?.("textarea") || null;
  const noteView = (editor, row) => {
    const list = editor.querySelectorAll?.(".rm-block__input") || [];
    if (!row) return list[0] || null;
    for (const node of list) {
      if (String(node.id || node.getAttribute?.("id") || "").endsWith(`-${row}`)) return node;
    }
    return null;
  };
  const waitNoteInput = async (editor, uid, row = "") => {
    const start = now();
    let input = noteInput(editor);
    let clicked = false;
    while (!input && now() - start < NOTE_INPUT_MS) {
      // FIX-TYPE-1: renderBlock first mounts Roam's view div. Roam swaps in the textarea only on a click,
      // so click it as soon as it exists instead of waiting out NOTE_INPUT_MS and the hydrate window.
      const view = clicked ? null : noteView(editor, row);
      if (view) { clicked = true; focusRoamInput(view); }
      await new Promise((resolve) => { frameLater(resolve); });
      if (disposed || editing?.uid !== uid) return null;
      input = noteInput(editor);
    }
    return input;
  };

  // A selected page card enters edit on pointerup. The board root calls preventDefault on pointerdown,
  // so a click listener never sees the gesture. The caret is stored while the rest rows still exist.
  const pageHitIgnored = (target) => Boolean(target?.closest?.(".pxd-row__fold, .pxd-row__more, .pxd-outline__bullet, .pxd-outline__caret, .pxd-focus__crumb, .pxd-grip, .pxd-port, .pxd-row-port"));
  const rememberPageCaret = (rec, event) => {
    pagePointer = null;
    if (!rec?.body || disposed) return;
    if (event.button != null && event.button !== 0) return;
    if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return;
    if (pageHitIgnored(event.target)) return;
    if (editing?.uid === rec.uid) return;
    const x = Number(event.clientX);
    const y = Number(event.clientY);
    const hit = Number.isFinite(x) && Number.isFinite(y) ? pageCaretAtPoint(doc, x, y) : null;
    const rowEl = event.target?.closest?.("[data-pxd-row]");
    const row = hit?.row || rowEl?.getAttribute?.("data-pxd-row") || "";
    if (!row) return;
    const offset = hit ? Number(hit.offset) : Number.NaN;
    pagePointer = {
      uid: rec.uid,
      row,
      offset: Number.isFinite(offset) ? offset : null,
      x: Number.isFinite(x) ? x : 0,
      y: Number.isFinite(y) ? y : 0,
      selected: Boolean(rec.selected),
      at: now(),
    };
  };
  const armPageCaret = (rec) => {
    if (!rec?.body || rec.pageCaret) return;
    rec.pageCaret = true;
    const onDown = (event) => { if (!disposed) rememberPageCaret(rec, event); };
    const onUp = (event) => {
      if (disposed) return;
      const pending = pagePointer;
      if (!pending || pending.uid !== rec.uid || !pending.selected) return;
      if (event.button != null && event.button !== 0) return;
      if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return;
      if (pageHitIgnored(event.target)) return;
      if (editing?.uid === rec.uid) return;
      const dx = (Number(event.clientX) || 0) - pending.x;
      const dy = (Number(event.clientY) || 0) - pending.y;
      if ((dx * dx) + (dy * dy) > PAGE_CLICK_PX * PAGE_CLICK_PX) return;
      enterEdit(rec.uid, {
        row: pending.row,
        ...(pending.offset != null ? { offset: pending.offset } : {}),
        client: { x: pending.x, y: pending.y },
      });
    };
    const onDbl = (event) => {
      if (disposed || editing?.uid === rec.uid) return;
      if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return;
      if (pageHitIgnored(event.target)) return;
      const x = Number(event.clientX);
      const y = Number(event.clientY);
      const hit = Number.isFinite(x) && Number.isFinite(y) ? pageCaretAtPoint(doc, x, y) : null;
      const rowEl = event.target?.closest?.("[data-pxd-row]");
      const row = hit?.row || rowEl?.getAttribute?.("data-pxd-row") || "";
      if (!row) return;
      const offset = Number(hit?.offset);
      enterEdit(rec.uid, { row, offset: Number.isFinite(offset) ? offset : 0 });
    };
    rec.body.addEventListener("pointerdown", onDown);
    rec.body.addEventListener("pointerup", onUp);
    rec.body.addEventListener("dblclick", onDbl);
    rec.pageCaretOff = () => {
      rec.body?.removeEventListener("pointerdown", onDown);
      rec.body?.removeEventListener("pointerup", onUp);
      rec.body?.removeEventListener("dblclick", onDbl);
      if (pagePointer?.uid === rec.uid) pagePointer = null;
      rec.pageCaretOff = null;
    };
  };

  // A folded table keeps the rendered grid. The caption is a one-line field in the header.
  const openTableCaption = (uid, rec, item) => {
    const table = rec.body?.querySelector?.(".pxd-roam-table") || null;
    const captionCard = Boolean(item.tableUid);
    const initial = captionCard ? String(item.string || "") : String(item.title || "");
    const field = el("textarea", "pxd-table-caption");
    field.setAttribute("rows", "1");
    field.setAttribute("aria-label", "Table caption");
    field.value = initial;
    let closed = false;
    const stopPointer = (event) => event.stopPropagation?.();
    let onKey = () => {};
    let onBlur = () => {};
    const finish = (commit) => {
      if (closed) return;
      closed = true;
      field.removeEventListener("keydown", onKey);
      field.removeEventListener("blur", onBlur);
      field.removeEventListener("pointerdown", stopPointer);
      field.removeEventListener("mousedown", stopPointer);
      const text = String(field.value ?? "");
      const write = Boolean(commit) && captionCard && text !== initial && !isRoamTableString(text);
      if (editing?.editor === field) editing = null;
      try { field.remove(); } catch { /* already gone */ }
      rec.el.classList.remove("pxd-item--editing");
      releaseEditLock(rec);
      const live = lastBoard?.items.get(uid) || item;
      if (shells.has(uid)) paintShell(rec, live);
      try { onEditChange?.(null); } catch { /* host */ }
      if (write) {
        try { session?.setString?.(uid, text); } catch { /* host */ }
      }
    };
    onKey = (event) => {
      if (isComposingKey(event)) return;
      if (event.key === "Escape") {
        event.preventDefault?.();
        event.stopPropagation?.();
        finish(false);
      } else if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault?.();
        event.stopPropagation?.();
        finish(true);
      }
    };
    onBlur = () => finish(true);
    field.addEventListener("keydown", onKey);
    field.addEventListener("blur", onBlur);
    field.addEventListener("pointerdown", stopPointer);
    field.addEventListener("mousedown", stopPointer);
    rec.header?.replaceChildren?.(field);
    editing = {
      uid, rec, editor: field, targetUid: item.uid, item, ready: true,
      tableCaption: true, tableNode: table, finish, fadeCancel: null, releaseCancel: null,
    };
    rec.el.classList.add("pxd-item--editing");
    const pinned = rec.el.style?.height;
    if (pinned && rec.el.style?.setProperty) rec.el.style.setProperty("height", pinned, "important");
    try { onEditChange?.(uid); } catch { /* host */ }
    try { field.focus({ preventScroll: true }); } catch { field.focus?.(); }
    return true;
  };

  // onReady(input) runs once, as soon as the editor's input has focus and the caret: before Roam's hydrate-quiet wait.
  // ---------------------------------------------------------------- S1-b mind maps
  // The tree is one body (mind-view.js). A node is edited with Roam's own block editor mounted in the node's text box,
  // the same renderBlock-and-focus path a card uses; it ends with the L6 rule (endPlexusFocus inside that box).
  let mindEdit = null; // { card, node, holder, root, dirty }
  // A map's node text goes through the card rows' budgeted queue: plain at paint, Roam's rendering in idle slices, the
  // nodes the observer reports on screen (or near it) first. Without an observer every queued node is wanted.
  const startMindRich = (rec) => {
    stopMindRich(rec);
    const q = { sched: null, io: null };
    q.sched = createRowScheduler({
      idle: (fn) => idle(fn, true),
      now,
      budgetMs: CHUNK_MS,
      render: (uid) => { if (!disposed && rec.mindRich === q) rec.mind?.upgrade(uid); },
    });
    const IO = doc.defaultView?.IntersectionObserver || globalThis.IntersectionObserver;
    if (typeof IO === "function") {
      try {
        q.io = new IO((entries) => {
          for (const en of entries) {
            const id = en.target?.getAttribute?.("data-mind-node");
            if (id) q.sched?.want(id, en.isIntersecting);
          }
        }, { rootMargin: "50%" });
      } catch { q.io = null; }
    }
    rec.mindRich = q;
    return q;
  };
  const stopMindRich = (rec) => {
    const q = rec.mindRich;
    if (!q) return;
    rec.mindRich = null;
    q.sched?.dispose?.();
    try { q.io?.disconnect?.(); } catch { /* already off */ }
  };
  const queueMindRich = (rec, uid, node) => {
    const q = rec.mindRich || startMindRich(rec);
    q.sched.reopen(uid, { wanted: !q.io });
    // A fresh observe reports the node's state at once, so a node already on screen is wanted on the next callback.
    if (q.io) { try { q.io.unobserve(node); q.io.observe(node); } catch { q.sched.want(uid, true); } }
  };
  const dropMindRich = (rec, uid, node) => {
    const q = rec.mindRich;
    if (!q) return;
    q.sched.want(uid, false);
    try { q.io?.unobserve?.(node); } catch { /* gone */ }
  };
  const mountMind = (rec, item) => {
    if (!rec.mind) {
      rec.mind = createMindBody({
        doc,
        body: rec.body,
        renderText: (parent, string, nodeUid) => renderRowRoot(parent, string, "pxd-rs", nodeUid),
        unmount: (node) => unmountRootNodes([node]),
        queueRich: (uid, node) => queueMindRich(rec, uid, node),
        dropRich: (uid, node) => dropMindRich(rec, uid, node),
      });
    }
    paintMind(rec, item);
  };
  const paintMind = (rec, item) => {
    if (!rec.mind || !item?.mindLayout) return;
    rec.mind.paint(item.mindLayout, { dx: item.mindDx || 0, dy: item.mindDy || 0 });
  };
  const mindOf = (cardUid) => shells.get(cardUid)?.mind || null;
  const selectMindNode = (cardUid, nodeUid) => {
    for (const rec of shells.values()) if (rec.mind && rec.uid !== cardUid) rec.mind.select("");
    mindOf(cardUid)?.select(nodeUid || "");
  };
  // Ends the editor without waiting (the card is unmounting, the board is going away). What was typed and Roam has not
  // stored yet is flushed first, on every path, so a teardown never drops the last keys; `now` writes it at once.
  const dropMindEdit = ({ now: writeNow = false } = {}) => {
    const cur = mindEdit;
    if (!cur) return;
    mindEdit = null;
    try { flushTyped({ editor: cur.holder, dirty: cur.dirty, uid: cur.card, targetUid: cur.node, focusUid: "" }, { now: writeNow }); } catch { /* host gone */ }
    cur.holder.removeEventListener?.("input", cur.onInput, true);
    cur.guardOff?.();
    try { host?.endPlexusFocus?.({ within: cur.holder }); } catch { /* host */ }
    if (cur.root) unmountRootNodes([cur.root]);
    try { host?.unmount?.(cur.holder); } catch { /* not mounted */ }
    mindOf(cur.card)?.setEditing(cur.node, false);
  };
  // Q3: the card editor's focus-loss rule for a mind node. When focus leaves the node for a real target, or after a
  // press outside it (a crumb, the map, a panel), the edit ends as if Esc was pressed, so the node does not keep its
  // edit look with Roam's focus gone. Focus dropped to <body> with no outside press is Roam re-rendering the block
  // (the hydrate swap) and leaves the edit alone.
  const guardMindEdit = (cur) => {
    let lastDown = 0;
    let leave = null;
    const onDown = (event) => { if (!cur.holder.contains?.(event.target)) lastDown = now(); };
    const onOut = (event) => {
      if (event.relatedTarget && cur.holder.contains?.(event.relatedTarget)) return;
      leave?.();
      leave = later(() => {
        leave = null;
        if (mindEdit !== cur || disposed) return;
        if (cur.holder.contains?.(doc.activeElement)) return;
        if (!focusLost(doc.activeElement) || lastDown > now() - 300) void exitMindEdit();
      }, 160);
    };
    doc.addEventListener?.("pointerdown", onDown, true);
    cur.holder.addEventListener?.("focusout", onOut);
    cur.guardOff = () => {
      leave?.();
      leave = null;
      doc.removeEventListener?.("pointerdown", onDown, true);
      cur.holder.removeEventListener?.("focusout", onOut);
    };
  };
  const exitMindEdit = async () => {
    const cur = mindEdit;
    if (!cur) return false;
    noteEditorFocusWindows(cur.holder);
    // Text Roam has not saved yet is written once its own save had a chance (the card editor's rule): dropMindEdit flushes.
    dropMindEdit();
    const rec = shells.get(cur.card);
    const item = lastBoard?.items.get(cur.card);
    if (rec && item?.mind) paintMind(rec, item);
    return true;
  };
  const waitMindNode = async (cardUid, nodeUid) => {
    const start = now();
    let node = mindOf(cardUid)?.nodeEl(nodeUid) || null;
    while (!node && now() - start < NOTE_INPUT_MS) {
      await new Promise((resolve) => { frameLater(resolve); });
      if (disposed) return null;
      node = mindOf(cardUid)?.nodeEl(nodeUid) || null;
    }
    return node;
  };
  // text: keys typed on a selected node before the editor existed, put in at the end of its text.
  const editMindNode = async (cardUid, nodeUid, { text = "" } = {}) => {
    if (mindEdit?.card === cardUid && mindEdit.node === nodeUid) return true;
    if (mindEdit) await exitMindEdit();
    if (editing) await exitEdit();
    if (!host?.renderBlock || !(await waitMindNode(cardUid, nodeUid))) return false;
    const view = mindOf(cardUid);
    const holder = view?.setEditing(nodeUid, true);
    if (!holder) return false;
    const dirty = new Map();
    const cur = { card: cardUid, node: nodeUid, holder, root: null, dirty, onInput: null };
    cur.onInput = (event) => {
      const ta = event?.target;
      if (ta && String(ta.tagName || "").toLowerCase() === "textarea" && typeof ta.value === "string") dirty.set(ta, ta.value);
    };
    holder.addEventListener?.("input", cur.onInput, true);
    mindEdit = cur;
    try { cur.root = host.renderBlock(holder, nodeUid, { open: false }) || null; } catch { cur.root = null; }
    // Roam swaps its view div for a textarea only on a click, so the click goes in as soon as the view exists.
    const takeInput = async () => {
      const start = now();
      let input = holder.querySelector?.("textarea") || null;
      let clicked = false;
      while (!input && now() - start < NOTE_INPUT_MS) {
        const viewNode = clicked ? null : holder.querySelector?.(".rm-block__input");
        if (viewNode) { clicked = true; focusRoamInput(viewNode); }
        await new Promise((resolve) => { frameLater(resolve); });
        if (disposed || mindEdit !== cur) return null;
        input = holder.querySelector?.("textarea") || null;
      }
      if (!input) return null;
      try { input.focus?.({ preventScroll: true }); } catch { /* focus */ }
      const end = String(input.value || "").length;
      try { input.setSelectionRange?.(end, end); } catch { /* range */ }
      return input;
    };
    let input = await takeInput();
    // Roam hydrates a block it has just rendered a few frames later and drops the textarea it made on the click (the
    // card editor's FIX-CARD-1 case). Wait for that, then take the editor again if focus left the node.
    if (input) {
      await waitHydrateQuiet(holder, HYDRATE_CAP_MS);
      if (disposed || mindEdit !== cur) return false;
      if (!holder.contains?.(doc.activeElement)) input = await takeInput();
    }
    if (disposed || mindEdit !== cur) return false;
    // No editor came up: end the edit, so the node does not stay in edit with nothing to type in.
    if (!input) { dropMindEdit(); return false; }
    guardMindEdit(cur);
    const end = String(input.value || "").length;
    if (text) {
      let done = false;
      try { done = doc.execCommand?.("insertText", false, text) === true; } catch { done = false; }
      if (!done && typeof input.setRangeText === "function") {
        try { input.setRangeText(text, end, end, "end"); } catch { /* range */ }
        dirty.set(input, input.value);
      }
    }
    return true;
  };

  const enterEdit = async (uid, { row = "", offset, client = null, onReady = null } = {}) => {
    const rec = shells.get(uid);
    const item = lastBoard?.items.get(uid);
    if (!rec || !item || rec.type === "section" || item.kind === "board" || item.kind === "drawing-ref" || rec.refBoard) return false;
    if (shapeRefOf(item) || rec.clipping) return false;
    if (editing?.uid === uid) return true;
    hideRowPort();
    if (virtual()) attachShell(rec);
    const pending = pagePointer;
    const fresh = Boolean(pending && pending.uid === uid && (now() - pending.at) <= PAGE_CARET_MS);
    if (fresh) pagePointer = null;
    let caretRow = String(row || "");
    const given = Number(offset);
    let caretOff = Number.isFinite(given) ? given : null;
    let clickPoint = null;
    if (fresh) {
      if (!caretRow) caretRow = String(pending.row || "");
      if (caretOff == null && pending.offset != null && (!row || row === pending.row)) {
        const n = Number(pending.offset);
        if (Number.isFinite(n)) caretOff = n;
      }
      if (Number.isFinite(pending.x) && Number.isFinite(pending.y)) clickPoint = { x: pending.x, y: pending.y };
    }
    if (isSticky(item)) return focusSticky(uid, onReady);
    // P32-5: with the reading pane, a PDF card never edits in place. The editor would mount Roam's reader
    // inside the card (the huge page on select). Open, Enter and the Open pill go to the pane instead.
    if (item.kind === "pdf" && onReadPane) return false;
    // Read click point before the first await, while the static rest DOM is still in the card.
    // Prefer explicit `client` from the pointer handler; fall back to window.event only when absent.
    const click = doc.defaultView?.event;
    let ownHit = false;
    if (!clickPoint && Number.isFinite(Number(client?.x)) && Number.isFinite(Number(client?.y))) {
      clickPoint = { x: Number(client.x), y: Number(client.y) };
    }
    if (caretOff == null) {
      let x = Number(client?.x);
      let y = Number(client?.y);
      let hasPoint = Number.isFinite(x) && Number.isFinite(y);
      if (!hasPoint && click) {
        const type = String(click?.type || "");
        const mouse = type === "dblclick" || type === "click" || type === "pointerdown" || type === "pointerup" || type === "mousedown" || type === "mouseup";
        const cx = Number(click?.clientX);
        const cy = Number(click?.clientY);
        const target = click?.target;
        if (mouse && Number.isFinite(cx) && Number.isFinite(cy) && (!target || rec.el.contains?.(target))) {
          x = cx;
          y = cy;
          hasPoint = true;
          if (!clickPoint) clickPoint = { x, y };
        }
      }
      if (hasPoint) {
        if (item.kind === "page") {
          const hit = pageCaretAtPoint(doc, x, y);
          if (hit?.row && (!caretRow || hit.row === caretRow)) {
            caretRow = hit.row;
            caretOff = hit.offset;
          }
        } else {
          const hit = noteCaretAtPoint(doc, x, y);
          if (hit && (!hit.uid || hit.uid === uid)) {
            ownHit = true;
            const mark = hit.task ? (TASK_MARK.exec(String(item.string || ""))?.[0].length || 0) : 0;
            caretOff = hit.offset + mark;
          } else if (hit?.uid && speedOf().childCaret !== false && rec.body?.querySelector?.(`[data-pxd-row="${hit.uid}"]`)) {
            // UX3 A3: a child row. The editor focuses that block, at the clicked letter, with the row kept in place.
            caretRow = hit.uid;
            caretOff = hit.offset;
          }
        }
      }
    }
    if (editing) await exitEdit();
    // Fix R4: an earlier exit of this card whose typed text still waits for Roam's own save writes it now, before the
    // editor renders the block: the editor shows that text, and no late write can land under the open editor.
    const landing = flushPending([uid, item.target?.uid]);
    if (landing) {
      let cap = null;
      reopening.add(uid);
      try {
        await Promise.race([landing, new Promise((r) => { cap = setTimeout(r, FLUSH_LAND_CAP_MS); })]);
      } finally {
        clearTimeout(cap);
        reopening.delete(uid);
      }
      if (disposed || editing || shells.get(uid) !== rec) return false;
    }
    if (tableUidOf(item) && speedOf().tableCaptionEdit !== false) return openTableCaption(uid, rec, item);
    if (!host?.renderBlock) { host?.openBlock?.(uid); return false; }
    const targetUid = item.target.kind === "block" ? item.target.uid : item.uid;
    // UX4 B1: a card focused on a child edits that block, as Roam edits a zoomed block. The crumb stays above the
    // editor. A click on the card's own text leaves the focus and edits the whole card.
    let focusUid = "";
    if (item.kind !== "page" && speedOf().editFocus !== false && cardFocus.has(uid)) {
      if (ownHit) {
        dropFocus(uid);
        remountCard(rec);
      } else focusUid = cardFocus.get(uid) || "";
    }
    const heavyUid = ownHeavyUid(item);
    if (heavyUid) {
      if (pdfOpenUid && pdfOpenUid !== heavyUid) {
        const prev = pdfOpenUid;
        const prevShell = shellUidFor(prev);
        pdfOpenUid = heavyUid;
        if (pdfLiveUid && pdfLiveUid !== uid) endPdfInteract();
        if (onReadPane) {
          const prevItem = prevShell ? lastBoard?.items.get(prevShell) : null;
          if (!prevItem || prevItem.kind === "pdf") tellPane({ open: false });
        }
        if (prevShell && prevShell !== uid) remountPdf(prevShell);
        try { onToast?.("Closed the other reader"); } catch { /* toast */ }
        try { onEmbedOpen?.(heavyUid); } catch { /* outline */ }
      } else if (pdfOpenUid !== heavyUid) {
        pdfOpenUid = heavyUid;
        try { onEmbedOpen?.(heavyUid); } catch { /* outline */ }
      }
      unmountRoots(rec);
    }
    // Measure before any mount. A 0 box (stub, detached) falls back to the stored card height.
    const pageEdit = item.kind === "page";
    // PCW-3: the resting outline's scroll, read before its rows leave the body. The editor opens at the same place.
    const prevScroll = pageEdit ? Math.max(0, Number(rec.body?.scrollTop) || 0) : 0;
    const contentH = boxHeight(rec.body);
    const lockH = pageEdit ? 0 : (boxHeight(rec.el) || contentH || Number(rec.rect?.h) || 0);
    const reduced = prefersReducedMotion();
    // Read while the rest string is still in the body: the editor's line-height must be the rest line-height.
    const rest = pageEdit ? null : restTypography(rec.body, rec.el, Boolean(focusUid));
    // v3.49: zoomed in, the top block is the focal size; its child rows keep the card's size (read from a rest row).
    if (rest && focusUid) {
      const kidText = rec.body?.querySelector?.(".pxd-outline--zoomed .pxd-block__children .pxd-block__text");
      const kidPx = kidText ? restFontPx(kidText) : restFontPx(rec.body);
      if (kidPx > 0 && kidPx !== rest.fontPx) rest.kidFontPx = kidPx;
    }
    // An empty card shows only "Empty card". Cross-fading it behind the editor left the word under the caret for
    // EDIT_FADE_MS while typing; it leaves at once instead.
    const emptyRest = !pageEdit && !rec.body?.querySelector?.(".pxd-item__string")
      && (Boolean(rec.body?.querySelector?.(".pxd-item__placeholder"))
        || (item.kind === "note" && !String(item.string || "").trim() && !(item.content || []).length && !(Number(item.childCount) > 0)));
    // PG-3: where the clicked row sits in the card, so the editor can put the same block back under the pointer.
    const clickedRow = caretRow ? rec.body.querySelector?.(`[data-pxd-row="${caretRow}"]`) : null;
    const rowOffset = clickedRow
      ? (Number(clickedRow.getBoundingClientRect?.().top) || 0) - (Number(rec.body.getBoundingClientRect?.().top) || 0)
      : null;
    let taskPad = 0;
    const taskLine = rec.body.querySelector?.(".pxd-item__taskline");
    const taskText = taskLine?.querySelector?.(".pxd-item__tasktext");
    if (taskLine && taskText) {
      const delta = (Number(taskText.offsetLeft) || 0) - (Number(taskLine.offsetLeft) || 0);
      if (delta > 1) taskPad = Math.round(delta);
    }
    const ghost = el("div", "pxd-item__ghost");
    ghost.setAttribute("aria-hidden", "true");
    // Focus edit: the card's own text and the crumb stay in place above the editor, so the focused rows do not move.
    const head = focusUid ? [...(rec.body.children || [])].filter((node) => node.classList?.contains("pxd-item__string") || node.classList?.contains("pxd-focus__crumb")) : [];
    // R5 E2: on page cards, keep the linked-references block live in place below the editor so it never vanishes on entry.
    const tail = pageEdit ? [...(rec.body.children || [])].filter((node) => node.classList?.contains("pxd-refs")) : [];
    rec.keepRefs = tail.length ? tail : null;
    if (tail.length) rec.body?.classList?.add?.("pxd-item__body--has-refs");
    else rec.body?.classList?.remove?.("pxd-item__body--has-refs");
    rec.headRoots = head.filter((node) => (rec.roots || []).includes(node));
    if (rec.headRoots.length) rec.roots = rec.roots.filter((node) => !rec.headRoots.includes(node));
    rec.tailRoots = tail.length
      ? (rec.roots || []).filter((node) => tail.some((t) => t === node || t.contains?.(node)))
      : [];
    if (rec.tailRoots.length) rec.roots = rec.roots.filter((node) => !rec.tailRoots.includes(node));
    for (const node of [...(rec.body.children || [])]) if (!head.includes(node) && !tail.includes(node)) ghost.append(node);
    const tailAnchor = tail[0] || null;
    if (tailAnchor && tailAnchor.parentElement === rec.body && typeof rec.body.insertBefore === "function") rec.body.insertBefore(ghost, tailAnchor);
    else rec.body.append(ghost);
    if (focusUid) {
      rec.el.classList.add("pxd-item--focusedit");
      const top = Number(ghost.offsetTop) || 0;
      if (top > 0) rec.el.style.setProperty?.("--pxd-focus-top", `${top}px`);
    }
    rec.ghost = ghost;
    rec.contentKey = null;
    mounted.delete(uid);
    const editor = el("div", pageEdit ? "pxd-item__editor pxd-page-edit pxd-page-edit--hydrating" : "pxd-item__editor");
    if (tailAnchor && tailAnchor.parentElement === rec.body && typeof rec.body.insertBefore === "function") rec.body.insertBefore(editor, tailAnchor);
    else rec.body.append(editor);
    if (taskPad) editor.style.setProperty("--pxd-task-pad", `${taskPad}px`);
    // UX3 A4: a child's Roam bullet in a note editor focuses that block on the card, as the display bullet does.
    // Capture on the editor, registered before Roam mounts its root here, so Roam's own zoom never runs.
    if (!pageEdit && speedOf().editBulletFocus !== false) {
      const onEditBullet = (event) => {
        const bullet = event.target?.closest?.(".rm-bullet");
        if (!bullet || !editor.contains?.(bullet) || (!focusUid && !bullet.closest?.(".rm-block-children"))) return;
        const main = bullet.closest?.(".rm-block-main");
        const input = main?.querySelector?.(".rm-block__input, textarea, [id^='block-input-']");
        const blockUid = input ? blockUidFromNode(input) : null;
        if (!blockUid || blockUid === uid || blockUid === targetUid) return;
        if (blockUid === focusUid) {
          // The zoomed block's own bullet would zoom Roam's main window. The card is already on it.
          event.preventDefault?.();
          event.stopImmediatePropagation?.();
          event.stopPropagation?.();
          return;
        }
        event.preventDefault?.();
        event.stopImmediatePropagation?.();
        event.stopPropagation?.();
        if (event.type !== "click") return;
        void exitEdit().then(() => { if (!disposed) focusInside(uid, blockUid); });
      };
      for (const type of ["click", "dblclick"]) editor.addEventListener(type, onEditBullet, true);
      editor.__pxdBulletOff = () => { for (const type of ["click", "dblclick"]) editor.removeEventListener(type, onEditBullet, true); };
    }
    // UX4 B4: Roam scrolls the window to its caret, not the card. Keep the caret row inside the card's own scroller
    // (the page editor, or a note card's body) while typing and moving between blocks.
    if (speedOf().editClip !== false) {
      let caretFrame = false;
      const keepCaret = () => {
        caretFrame = false;
        if (editing?.editor !== editor) return;
        const active = doc.activeElement;
        if (!active || !editor.contains?.(active)) return;
        const bodyBox = rec.keepRefs?.length ? rec.body?.getBoundingClientRect?.() : null;
        const scroller = pageEdit && !(rec.keepRefs?.length && Number(bodyBox?.height) > 0) ? editor : rec.body;
        const box = scroller?.getBoundingClientRect?.();
        const row = active.getBoundingClientRect?.();
        if (!box || !row || !(box.height > 0)) return;
        const z = zoomCache || 1;
        const pad = 8;
        // PCW-3: a tall block (a long paragraph) is kept in view by its caret's line, not its whole box. Keeping the
        // whole box in view scrolled the card on every key, even with the caret on the paragraph's first line.
        const band = textareaCaretBand(doc, active, row);
        const top = band ? band.top : Number(row.top);
        const bottom = band ? band.bottom : Number(row.bottom);
        let delta = 0;
        if (bottom > box.bottom - pad) delta = Math.min(bottom - box.bottom + pad, top - box.top - pad);
        else if (top < box.top + pad) delta = top - box.top - pad;
        if (!delta) return;
        scroller.scrollTop = Math.max(0, (Number(scroller.scrollTop) || 0) + delta / z);
      };
      const scheduleCaret = caretReadScheduler(keepCaret, {
        frame: frameLater,
        later: (fn) => later(fn, 0, "keep-caret"),
        afterPaint: () => speedOf().caretFrameRead !== false,
      });
      const onCaretKey = () => {
        if (caretFrame) return;
        caretFrame = true;
        scheduleCaret();
      };
      for (const type of ["input", "keyup"]) editor.addEventListener(type, onCaretKey);
      editor.__pxdCaretOff = () => { for (const type of ["input", "keyup"]) editor.removeEventListener(type, onCaretKey); };
    }
    // Rule 19.1: stop pointer/wheel at the overlay boundary BEFORE the synthetic focus click.
    for (const type of EDITOR_STOPPED) editor.addEventListener(type, stopEvent);
    const currentEdit = { uid, rec, editor, targetUid, focusUid, item, rest, ready: false, fadeCancel: null, releaseCancel: null, dirty: new Map(), edited: false };
    editing = currentEdit;
    // Every input event on a Roam block textarea marks it as typed in (ignoring embedded widget textareas).
    // exitEdit writes only those, and only when Datascript is still behind after blur.
    const dirty = currentEdit.dirty;
    const isRoamTextarea = (node) => Boolean(
      node && String(node.tagName || "").toLowerCase() === "textarea" && typeof node.value === "string"
      && (node.classList?.contains?.("rm-block__input") || node.classList?.contains?.("rm-block-input") || String(node.id || "").startsWith("block-input-"))
    );
    const onEditInput = (event) => {
      const target = event?.target;
      if (!isRoamTextarea(target)) return;
      dirty.set(target, target.value);
      currentEdit.edited = true;
    };
    // E3: keys that can add, remove or move a block without an input event (Enter on a new row, Backspace that merges,
    // Tab and Shift+Tab). Seen only: Roam still handles them. An exit after none of these, and no input, writes nothing.
    const onEditStructKey = (event) => {
      if (isComposingKey(event) || !isRoamTextarea(event?.target)) return;
      const k = event.key;
      if (k === "Enter" || k === "Backspace" || k === "Delete" || k === "Tab") currentEdit.edited = true;
    };
    const onEditFocusIn = (event) => {
      const target = event?.target;
      if (pageEdit || editing !== currentEdit || zoomCache === 1) return;
      if (String(target?.tagName || "").toLowerCase() === "textarea") {
        scaleCardEditor(editor, zoomCache, rest);
        fitEditorText(editor);
      }
    };
    editor.addEventListener("input", onEditInput, true);
    editor.addEventListener("keydown", onEditStructKey, true);
    editor.addEventListener("focusin", onEditFocusIn, true);
    editor.__pxdInputOff = () => {
      editor.removeEventListener("input", onEditInput, true);
      editor.removeEventListener("keydown", onEditStructKey, true);
      editor.removeEventListener("focusin", onEditFocusIn, true);
    };
    markEditingBody(true);
    if (pageEdit) {
      const h = rec.el.style?.height || (Number(rec.rect?.h) > 0 ? `${Math.round(Number(rec.rect.h))}px` : "");
      if (h && rec.el.style?.setProperty) rec.el.style.setProperty("height", h, "important");
    } else if (rec.el.style?.height && rec.el.style.setProperty) {
      rec.el.style.setProperty("height", rec.el.style.height, "important");
    }
    rec.el.classList.add("pxd-item--editing");
    renderBadges(rec);
    syncKidsBadge(rec, item);
    if (lockH > 0) rec.el.style.minHeight = `${lockH}px`;
    // R5 E2: page cards hold their static ghost until renderPage mounts its input so existing children do not flash blank.
    if (!pageEdit && (reduced || emptyRest)) dropStaticLayer(rec);
    else if (!pageEdit) rec.el.classList.add("pxd-item--xfade");
    lastOutsideDown = -Infinity;
    attachFocusGuard();
    attachFloor(editing);
    onEditChange?.(uid);
    holdForEdit(true);
    // Fix F-L3-1: Roam's focused block may be a card editor that is gone, holding text an undo took back; reset it
    // before this editor takes focus (that focus change is what saves it). Not while typed text still waits for Roam.
    if (!pendingFlushes.size) { try { host?.resyncStaleFocus?.(); } catch { /* host */ } }
    let ok = true;
    try {
      if (pageEdit) {
        const pageUid = host.pageUid?.(item.title);
        if (pageUid && host.renderPage) host.renderPage(editor, pageUid, { "hide-mentions?": true });
        else host.renderBlock(editor, item.uid);
      } else {
        host.renderBlock(editor, focusUid || targetUid);
      }
    } catch { ok = false; }
    if (!ok) { await exitEdit({ silent: true }); return false; }
    // EK-1: the measured box is the card's floor for the whole edit. A note editor is absolutely placed under a
    // zoom counter-scale, so it never holds the card open; only exitEdit releases the lock. A page editor stays
    // in world px (PGE-2), the same size as the rows it replaces.
    // Page cards skip the cross-fade. The outline and the editor would not match, and the fade is the delay.
    if (!pageEdit && !reduced && !emptyRest) {
      currentEdit.fadeCancel = later(() => {
        if (editing !== currentEdit) return;
        currentEdit.fadeCancel = null;
        rec.el.classList.remove("pxd-item--xfade");
        dropStaticLayer(rec);
      }, EDIT_FADE_MS);
    }
    let input = null;
    let early = null;
    let kept = false;
    let readyFired = false;
    const fireReady = (node) => {
      if (readyFired || typeof onReady !== "function" || editing !== currentEdit) return;
      readyFired = true;
      const ta = String(node?.tagName || "").toLowerCase() === "textarea" ? node : editor.querySelector?.("textarea") || null;
      try { onReady(ta); } catch { /* caller */ }
    };
    let placedScroll = null;
    // PCW-3: Roam already put the caret (setBlockFocusAndSelection, or the textarea its empty-page prompt made).
    let placed = false;
    let triedWin = "";
    if (pageEdit) {
      input = await waitPageInput(editor, caretRow, uid);
      if (disposed || editing !== currentEdit) return false;
      dropStaticLayer(rec);
      // The editor (and body when linked refs share its single scroller) opens at the rest outline's scroll, not line 1.
      const setPageScroll = (v) => {
        editor.scrollTop = v;
        if (rec.keepRefs?.length && rec.body) rec.body.scrollTop = v;
      };
      if (prevScroll > 0) setPageScroll(prevScroll);
      if (input && rowOffset !== null) {
        const inputOffset = (Number(input.getBoundingClientRect?.().top) || 0) - (Number(rec.body.getBoundingClientRect?.().top) || 0);
        const curScroll = rec.keepRefs?.length && Number(rec.body?.scrollTop) > 0 ? rec.body.scrollTop : editor.scrollTop;
        placedScroll = pageEditScrollTop(curScroll, inputOffset, rowOffset, zoomCache);
        setPageScroll(placedScroll);
      } else if (!caretRow) {
        placedScroll = prevScroll;
        // Enter or a header double-click on a scrolled card: the caret goes to the first block in view, not to the
        // first block of the page (focusing that one scrolled the card back to the top).
        if (prevScroll > 0 && input) {
          const top = Number((rec.keepRefs?.length ? rec.body : editor)?.getBoundingClientRect?.().top) || 0;
          for (const node of editor.querySelectorAll?.(".rm-block__input") || []) {
            if ((Number(node.getBoundingClientRect?.().top) || 0) >= top) { input = node; break; }
          }
        }
      }
      // The window id comes from an input inside this editor, so the caret hits the embed, not the outline.
      if (input && caretOff != null && caretRow) {
        const win = pageEditWindowId(editor, caretRow);
        const place = host?.api?.ui?.setBlockFocusAndSelection;
        if (win && typeof place === "function") {
          host?.noteFocusWindow?.(win);
          triedWin = win;
          let res = null;
          try {
            res = place({
              location: { "block-uid": caretRow, "window-id": win },
              selection: { start: caretOff, end: caretOff },
            });
          } catch { /* api */ }
          if (res && typeof res.then === "function") {
            try { await Promise.race([res, frameOrSoon()]); } catch { /* api */ }
            if (disposed || editing !== currentEdit) return false;
          }
          // Roam focuses the textarea within a frame or two. Only when it did not does the synthetic click run.
          for (let i = 0; i < 3; i += 1) {
            if (pageFocusLanded(editor, caretRow)) {
              placed = true;
              const active = doc.activeElement;
              if (!currentEdit.edited && !currentEdit.dirty?.size && typeof active?.setSelectionRange === "function" && active.selectionStart !== caretOff) {
                try { active.setSelectionRange(caretOff, caretOff); } catch { /* range */ }
              }
              break;
            }
            if (i === 2) break;
            await frameOrSoon();
            if (disposed || editing !== currentEdit) return false;
          }
        }
      } else if (input && caretOff == null && pageFocusLanded(editor, "")) {
        const active = doc.activeElement;
        if (active === input || input.contains?.(active)) placed = true;
      }
    } else {
      // FIX-CARD-1: the editor takes focus on the first frame its input exists. The old order waited for Roam's
      // hydrate-quiet window (250 ms or more) before the first focus, so a new card showed a caret but keys typed
      // in that gap went nowhere or landed after Roam swapped the input. The quiet wait still runs, and focus is only
      // taken again if Roam replaced the input meanwhile.
      const noteRow = caretRow || row || focusUid;
      early = await waitNoteInput(editor, uid, noteRow);
      if (disposed || editing !== currentEdit) return false;
      // The click on the row's view did not land (Roam focused another block): ask Roam for the row, as page cards do.
      if (noteRow && caretOff != null && early && !String(early.id || "").endsWith(`-${noteRow}`)) {
        const win = pageEditWindowId(editor, noteRow);
        const place = host?.api?.ui?.setBlockFocusAndSelection;
        if (win && typeof place === "function") {
          host?.noteFocusWindow?.(win);
          try {
            place({ location: { "block-uid": noteRow, "window-id": win }, selection: { start: caretOff, end: caretOff } });
          } catch { /* api */ }
          early = null;
        }
      }
      if (early) {
        scaleCardEditor(editor, zoomCache, rest);
        focusRoamInput(early);
        if (caretOff != null && typeof early.setSelectionRange === "function") {
          try { early.setSelectionRange(caretOff, caretOff); } catch { /* range */ }
        }
        currentEdit.ready = true;
        fireReady(early);
      }
      await waitHydrateQuiet(editor, HYDRATE_CAP_MS);
      if (disposed || editing !== currentEdit) return false;
      if (rowOffset !== null) {
        for (const node of editor.querySelectorAll?.(".rm-block__input") || []) {
          if (String(node.id || node.getAttribute?.("id") || "").endsWith(`-${noteRow}`)) { input = node; break; }
        }
        if (input) {
          const delta = (Number(input.getBoundingClientRect?.().top) || 0) - (Number(rec.body.getBoundingClientRect?.().top) || 0) - rowOffset;
          if (delta && rec.body) rec.body.scrollTop = Math.max(0, (Number(rec.body.scrollTop) || 0) + delta / (zoomCache || 1));
        }
      }
      // v3.49: the asked-for row's input first. The first .rm-block__input is the top block's view div, and focusing it
      // pulled the caret off a row (Shift+Enter's new child) that already had it.
      if (!input && noteRow) {
        for (const node of editor.querySelectorAll?.(".rm-block__input, textarea") || []) {
          if (String(node.id || node.getAttribute?.("id") || "").endsWith(`-${noteRow}`)) { input = node; break; }
        }
      }
      if (!input) input = editor.querySelector?.(".rm-block__input") || editor.querySelector?.("textarea");
      // Roam kept the input that is already focused: leave focus, caret and the user's typing alone.
      if (early && editor.contains?.(doc.activeElement) && (input === early || input?.contains?.(early) || early.contains?.(input) || input?.contains?.(doc.activeElement))) {
        kept = true;
        input = null;
      }
    }
    const placeNoteCaret = () => {
      if (pageEdit || caretOff == null || kept) return;
      const nodes = [input, editor.querySelector?.("textarea"), editor.querySelector?.(".rm-block__input")];
      for (const node of nodes) {
        if (typeof node?.setSelectionRange !== "function") continue;
        try { node.setSelectionRange(caretOff, caretOff); } catch { /* range */ }
        return;
      }
    };
    const findPageTextarea = () => {
      const active = doc.activeElement;
      if (active && editor.contains?.(active) && typeof active.setSelectionRange === "function") {
        const id = String(active.id || "");
        if (!caretRow || !id || id.endsWith(`-${caretRow}`)) return active;
      }
      if (caretRow) {
        for (const node of editor.querySelectorAll?.("textarea, .rm-block__input") || []) {
          if (typeof node.setSelectionRange !== "function") continue;
          if (String(node.id || node.getAttribute?.("id") || "").endsWith(`-${caretRow}`)) return node;
        }
      }
      const ta = editor.querySelector?.("textarea");
      if (typeof ta?.setSelectionRange === "function") return ta;
      return typeof input?.setSelectionRange === "function" ? input : null;
    };
    let pageCaretPending = Boolean(pageEdit && caretOff != null);
    let pageCaretApplied = placed;
    let pageCaretSynced = false;
    const cancelPageCaret = () => {
      pageCaretPending = false;
      currentEdit.caretCancel?.();
      currentEdit.caretCancel = null;
    };
    const placePageCaret = ({ syncRoam = false } = {}) => {
      if (!pageCaretPending || editing !== currentEdit) return false;
      if (currentEdit.edited || currentEdit.dirty?.size) { cancelPageCaret(); return true; }
      const node = findPageTextarea();
      if (!node) return false;
      if (syncRoam && !pageCaretSynced && caretRow) {
        const place = host?.api?.ui?.setBlockFocusAndSelection;
        if (typeof place === "function") {
          let focused = null;
          try { focused = host?.api?.ui?.getFocusedBlock?.() || null; } catch { focused = null; }
          const focusedWin = (focused?.["block-uid"] === caretRow && focused?.["window-id"]) ? String(focused["window-id"]) : "";
          const liveWin = focusedWin || pageEditWindowId(editor, caretRow);
          const needsResync = Boolean(liveWin) && (liveWin !== triedWin || (Boolean(focusedWin) && (!placed || node.selectionStart !== caretOff)));
          if (needsResync) {
            pageCaretSynced = true;
            triedWin = liveWin;
            host?.noteFocusWindow?.(liveWin);
            try {
              place({
                location: { "block-uid": caretRow, "window-id": liveWin },
                selection: { start: caretOff, end: caretOff },
              });
            } catch { /* api */ }
          }
        }
      }
      // On first apply, always place caretOff. On later settle checks, only restore if Roam reset a non-zero caret to 0.
      const shouldSet = !pageCaretApplied
        ? (node.selectionStart !== caretOff || node.selectionEnd !== caretOff)
        : (caretOff > 0 && node.selectionStart === 0 && node.selectionEnd === 0);
      if (shouldSet) {
        try { node.setSelectionRange(caretOff, caretOff); } catch { /* range */ }
      }
      pageCaretApplied = true;
      return true;
    };
    if (pageCaretPending) {
      const onPageCaretFocus = () => {
        if (!pageCaretPending || editing !== currentEdit) return;
        // Do not disarm on focusin: Roam's post-focus selection sync often resets selectionStart to 0 afterwards.
        placePageCaret({ syncRoam: true });
      };
      const onPageCaretUser = () => cancelPageCaret();
      const prevInputOff = editor.__pxdInputOff;
      editor.addEventListener("focusin", onPageCaretFocus, true);
      editor.addEventListener("keydown", onPageCaretUser, true);
      editor.addEventListener("keyup", onPageCaretUser, true);
      editor.addEventListener("pointerdown", onPageCaretUser, true);
      editor.__pxdInputOff = () => {
        editor.removeEventListener("focusin", onPageCaretFocus, true);
        editor.removeEventListener("keydown", onPageCaretUser, true);
        editor.removeEventListener("keyup", onPageCaretUser, true);
        editor.removeEventListener("pointerdown", onPageCaretUser, true);
        prevInputOff?.();
      };
    }
    scaleCardEditor(editor, zoomCache, rest);
    if (input && !placed) {
      focusRoamInput(input, clickPoint);
      // When Roam swaps a view div into a textarea asynchronously after the click, wait briefly for the textarea
      // before finishing caret placement so setBlockFocusAndSelection + setSelectionRange target the real textarea.
      if (pageEdit && caretOff != null && !findPageTextarea()) {
        const waitStart = now();
        while (!findPageTextarea() && now() - waitStart < NOTE_INPUT_MS) {
          await frameOrSoon();
          if (disposed || editing !== currentEdit) return false;
        }
      }
    }
    placePageCaret({ syncRoam: true });
    placeNoteCaret();
    if (pageEdit && placedScroll != null) {
      currentEdit.placedScroll = placedScroll;
      editor.scrollTop = placedScroll;
      if (rec.keepRefs?.length && rec.body) rec.body.scrollTop = placedScroll;
    }
    // A page row is 20px. Fitting the textarea to scrollHeight is what made one rest line wrap and shove the rows below.
    if (!pageEdit) fitEditorText(editor);
    // Roam writes an explicit textarea height when a note editor focuses. Apply the counter-scale again
    // after that, and once more on the next frame, so the screen font is not clipped. Page edit skips it.
    // The synthetic click lands at the textarea's left edge, so the range is set again after it.
    scaleCardEditor(editor, zoomCache, rest);
    placeNoteCaret();
    const retryPageCaret = (triesLeft) => {
      if (!pageCaretPending || editing !== currentEdit) return;
      placePageCaret({ syncRoam: true });
      if (triesLeft > 0) frameLater(() => retryPageCaret(triesLeft - 1));
    };
    if (pageCaretPending) {
      currentEdit.caretCancel = later(() => {
        currentEdit.caretCancel = null;
        if (!pageCaretPending || editing !== currentEdit) return;
        placePageCaret({ syncRoam: true });
        pageCaretPending = false;
      }, 60);
    }
    frameLater(() => {
      if (editing !== currentEdit) return;
      scaleCardEditor(editor, zoomCache, rest);
      if (!pageEdit) {
        fitEditorText(editor);
        placeNoteCaret();
      } else if (pageCaretPending) {
        retryPageCaret(2);
      }
      if (pageEdit && placedScroll != null) {
        editor.scrollTop = placedScroll;
        if (rec.keepRefs?.length && rec.body) rec.body.scrollTop = placedScroll;
      }
    });
    if (editing === currentEdit && editor.contains?.(doc.activeElement)) {
      currentEdit.ready = true;
      fireReady(doc.activeElement);
    }
    if (editing === currentEdit && !readyFired) fireReady(input);
    if (editing === currentEdit) nudgeEditorMenus(doc);
    return true;
  };

  // The block a textarea in the editor edits: Roam's block-input id, else the nearest uid-bearing node inside the
  // editor (never the card shell above it), else the block the editor was mounted on (never on a page card or inside
  // .rm-block-children, so a child/widget textarea can never overwrite the card root or [[Page]] string).
  const UID_ID = /^[A-Za-z0-9_-]{9,15}$/;
  const UID_DATA = /^[A-Za-z0-9_-]{5,15}$/;
  const typedBlockUid = (ta, e) => {
    const id = String(ta?.id || ta?.getAttribute?.("id") || "");
    if (id.startsWith("block-input-")) {
      return blockUidOfInput(ta, { known: (u) => { try { return host?.blockString?.(u) != null; } catch { return false; } } });
    }
    for (let node = ta?.parentElement; node && node !== e.editor; node = node.parentElement) {
      if (node.classList?.contains?.("rm-block-children")) return "";
      const own = String(node.id || "");
      if (UID_ID.test(own)) return own;
      const data = String(node.getAttribute?.("data-uid") || "");
      if (UID_DATA.test(data)) return data;
    }
    if (e.item?.kind === "page") return "";
    return e.focusUid || e.targetUid || "";
  };
  // Typing the user did that Roam has not stored yet (its save is debounced). Blur first, so Roam saves the normal way;
  // read Datascript fresh (blockStrings { fresh: true }) and write only what is still behind. A textarea with no input
  // event is never written, so a stub's empty value or a block Roam just re-rendered cannot overwrite stored text.
  // `now`: write at once (the board is going away; nothing would wait for Roam's own save).
  const flushTyped = (e, { now: writeNow = false } = {}) => {
    const editor = e?.editor;
    const dirty = e?.dirty;
    if (!editor || !dirty?.size) return { promise: null, rootString: null, uids: [] };
    const live = [];
    for (const ta of dirty.keys()) {
      if (!editor.contains?.(ta) || typeof ta.value !== "string") continue;
      live.push([ta, ta.value, typedBlockUid(ta, e)]);
    }
    dirty.clear();
    const active = doc.activeElement;
    if (active && active !== doc.body && editor.contains?.(active)) {
      try { active.blur?.(); } catch { /* blur */ }
    }
    let rootString = null;
    if (e.targetUid === e.uid && !e.focusUid) {
      for (const [, value, blockUid] of live) {
        if (blockUid === e.uid) rootString = value;
      }
    }
    if ((typeof host?.blockStrings !== "function" && typeof host?.blockString !== "function") || typeof host?.updateString !== "function") {
      return { promise: null, rootString, uids: [] };
    }
    // Fix R4: each entry keeps the string Datascript held at exit (`before`). It is written only while the block still
    // holds exactly that string: once it moved (Roam saved the typed text, the user typed again, an Undo ran) the
    // typed text is never written over it.
    const behind = (entries) => {
      const uids = [...new Set(entries.map(([, , u]) => u).filter(Boolean))];
      let freshMap = null;
      if (uids.length && typeof host?.blockStrings === "function") {
        try { freshMap = host.blockStrings(uids, { fresh: true }); } catch { freshMap = null; }
      }
      const out = [];
      for (const entry of entries) {
        const [ta, value, blockUid, before] = entry;
        if (!blockUid) continue;
        let stored = freshMap && typeof freshMap.get === "function" ? freshMap.get(blockUid) : undefined;
        if (typeof stored !== "string" && typeof host?.blockString === "function") {
          try { stored = host.blockString(blockUid); } catch { stored = null; }
        }
        if (typeof stored !== "string" || stored === value) continue;
        if (entry.length < 4) out.push([ta, value, blockUid, stored]);
        else if (stored === before) out.push(entry);
      }
      return out;
    };
    const first = behind(live);
    if (!first.length) return { promise: null, rootString, uids: [] };
    const write = (entries) => {
      try { host.invalidateUndo?.(); } catch { /* undo */ }
      const writes = [];
      for (const [, value, blockUid] of entries) {
        try { writes.push(Promise.resolve(host.updateString(blockUid, value)).catch(() => {})); } catch { /* write */ }
      }
      return Promise.all(writes).then(() => {});
    };
    const uids = [...new Set(first.map(([, , blockUid]) => blockUid))];
    if (writeNow) return { promise: write(first), rootString, uids };
    // Fix R3 (live L1): the blur above makes Roam save the text itself, a moment later. Writing it here too made a
    // second, empty undo step (the same string again, only :edit/time moved): Cmd+Z went layout, nothing, text. Wait
    // for Roam's own save and write only what it still has not stored when the wait ends.
    // Fix R4: the wait is a pending flush the renderer can end at once (flushNow): before the same block opens again,
    // before a board Undo/Redo or a Cmd+Z anywhere, and when the board goes away.
    let resolve = null;
    const promise = new Promise((r) => { resolve = r; });
    let left = first;
    let timer = null;
    let step = 0;
    const handle = { cardUid: e.uid, uids: new Set(uids), flushNow: null };
    const settle = (p) => {
      if (timer) { clearTimeout(timer); timer = null; }
      pendingFlushes.delete(handle);
      if (!pendingFlushes.size) undoKeyWatch(false);
      resolve(p);
      return p;
    };
    handle.flushNow = () => {
      if (!pendingFlushes.has(handle)) return promise;
      left = behind(left);
      return settle(left.length ? write(left) : Promise.resolve());
    };
    const tick = () => {
      timer = null;
      if (!pendingFlushes.has(handle)) return;
      left = behind(left);
      if (!left.length) { settle(Promise.resolve()); return; }
      if (step >= FLUSH_RECHECK_MS.length) { settle(write(left)); return; }
      timer = setTimeout(tick, FLUSH_RECHECK_MS[step++]);
    };
    pendingFlushes.add(handle);
    undoKeyWatch(true);
    timer = setTimeout(tick, FLUSH_RECHECK_MS[step++]);
    return { promise, rootString, uids };
  };
  // Fix R4: every exit whose typed text is still waiting for Roam's own save. `flushPending(uids)` ends the waits that
  // touch those blocks (all of them with no list) and writes what is still behind now.
  const pendingFlushes = new Set();
  // Cards whose editor is opening again while their earlier exit's text lands: that exit does not resize them.
  const reopening = new Set();
  // Fix F-L3-1: cards painted at exit with their typed text before the board model had it (uid -> that text). An Undo
  // soon after the exit takes the text back inside the same Roam batch, so the model never changes and no repaint
  // comes; refreshShown, after a board Undo or Redo, paints such a card again from the model.
  const shownTyped = new Map();
  const refreshShown = () => {
    for (const [uid, typed] of [...shownTyped]) {
      shownTyped.delete(uid);
      const rec = shells.get(uid);
      const item = lastBoard?.items.get(uid);
      if (disposed || !rec || !item || editing?.uid === uid || item.string === typed) continue;
      rec.contentKey = null;
      mountContent(rec, item);
      paintShell(rec, item);
      mounted.set(uid, now());
      renderBadges(rec);
    }
  };
  const flushPending = (uids = null) => {
    const want = uids ? new Set([...uids].filter(Boolean)) : null;
    const done = [];
    for (const h of [...pendingFlushes]) {
      if (want && !want.has(h.cardUid) && ![...h.uids].some((u) => want.has(u))) continue;
      done.push(h.flushNow());
    }
    return done.length ? Promise.all(done).then(() => {}) : null;
  };
  // A Cmd+Z / Cmd+Shift+Z anywhere in the window while a flush waits: the typed text lands (or is dropped, when Roam
  // already saved it) before Roam's own undo runs, so the undo never meets a write that comes later.
  let undoKeyOn = false;
  const onUndoKey = (event) => {
    if ((event.metaKey || event.ctrlKey) && !event.altKey && String(event.key || "").toLowerCase() === "z") flushPending();
  };
  const undoKeyWatch = (on) => {
    const win = doc.defaultView;
    if (!win || on === undoKeyOn) return;
    undoKeyOn = on;
    if (on) win.addEventListener("keydown", onUndoKey, true);
    else win.removeEventListener("keydown", onUndoKey, true);
  };

  // E3: only cards whose height follows their text shrink on exit (not pages, boards, pictures, PDFs, tables or stickies),
  // and only when they are marked automatic (fixedH false). A card with no mark (every card from before E3) grows when
  // its text needs it but never shrinks; a fixed card does neither. Fix R3: a card with child bullets is measured too
  // (its rest body shows the rows); a lone picture is not (its height follows the picture).
  const shrinkMeasurable = (item, rec) => Boolean(
    item && !item.collapsed && !item.tableUid && !item.ink && !isSticky(item) && !(rec && isLoneImageCard(rec, item))
    && (item.type === "text" || (item.type === "card" && (item.kind === "note" || item.kind === "block")))
  );
  // E3: did this edit change the card's text or its children? Typing, Enter/Backspace/Tab in a block, or a board model
  // that already shows a new string or child count.
  const editChanged = (e, live) => Boolean(
    e?.edited || e?.dirty?.size
    || (live && e?.item && (live.string !== e.item.string || (Number(live.childCount) || 0) !== (Number(e.item.childCount) || 0)))
  );

  // L5-C: record any Roam window-id mounted inside this Plexus editor and blur any focused element inside it
  // before unmountNode runs (unmountNode destroys React without firing onBlur, leaving Roam's focused-block stuck).
  const noteEditorFocusWindows = (editor) => {
    if (!editor) return;
    const win = pageEditWindowId(editor);
    if (win) host?.noteFocusWindow?.(win);
    try {
      const focused = host?.api?.ui?.getFocusedBlock?.() || null;
      const fUid = String(focused?.["block-uid"] || "");
      const fWin = String(focused?.["window-id"] || "");
      if (fWin) {
        const active = doc.activeElement;
        if (editor.contains?.(active)) host?.noteFocusWindow?.(fWin);
        else if (fUid) {
          const matched = pageEditWindowId(editor, fUid);
          if (matched === fWin) host?.noteFocusWindow?.(fWin);
        }
      }
    } catch { /* api */ }
  };
  const blurEditor = (editor) => {
    if (!editor) return;
    const active = doc.activeElement;
    if (active && active !== doc.body && editor.contains?.(active)) {
      try { active.blur?.(); } catch { /* blur */ }
    }
  };

  // `fit: false` leaves the card's height alone (the caller fits it itself, e.g. Fit height while editing).
  const exitEdit = async ({ silent = false, fit = true } = {}) => {
    const pop = menuRoot?.querySelector?.(".bp3-popover-open");
    trackPopover = Boolean(pop);
    if (trackPopover) nudgeEditorMenus(doc);
    const e = editing;
    // A mind map node is an edit too: whatever ends an edit ends it.
    if (!e) { if (mindEdit) await exitMindEdit(); return; }
    if (e.sticky) {
      // The live block stays mounted. Blur it so Roam saves, and drop the typing state.
      const active = doc.activeElement;
      if (active && e.editor.contains?.(active)) active.blur?.();
      try { host?.endPlexusFocus?.({ within: e.editor }); } catch { /* host */ }
      endStickyEdit();
      return;
    }
    if (e.tableCaption) {
      e.finish?.(true);
      return;
    }
    editing = null;
    clearEditFade(e);
    detachFocusGuard();
    const { rec, editor, uid, item } = e;
    // PCW-3: where the page editor (or body when linked refs share its scroller) was scrolled; the rest outline comes back there.
    const bodyS = Number(rec.body?.scrollTop) || 0;
    const edS = Number(editor?.scrollTop) || 0;
    const initS = Number(e.placedScroll) || 0;
    const editScroll = item?.kind === "page"
      ? Math.max(0, rec.keepRefs?.length
        ? (bodyS !== initS ? bodyS : (edS !== initS ? edS : Math.max(bodyS, edS)))
        : edS)
      : 0;
    let fitPlan = null;
    // E3: read before the flush clears the typed set.
    const typedIn = Boolean(e.edited || e.dirty?.size);
    noteEditorFocusWindows(editor);
    const flush = flushTyped(e);
    // L5-C: flushTyped skips blur when nothing was typed (dirty.size === 0); always blur before unmount so Roam clears focus.
    blurEditor(editor);
    applyEditorCounterScale(editor, 1);
    const contentH = Number(editor.scrollHeight) || 0;
    for (const type of EDITOR_STOPPED) editor.removeEventListener(type, stopEvent);
    editor.__pxdBulletOff?.();
    editor.__pxdCaretOff?.();
    editor.__pxdInputOff?.();
    markEditingBody(false);
    rec.keepRefs = null;
    rec.body?.classList?.remove?.("pxd-item__body--has-refs");
    dropStaticLayer(rec);
    unmountRootNodes(rec.tailRoots);
    rec.tailRoots = null;
    for (const node of rec.headRoots || []) {
      try { host?.unmount?.(node); } catch { /* not a roam root */ }
    }
    rec.headRoots = null;
    rec.el.classList.remove("pxd-item--focusedit");
    rec.el.style.removeProperty?.("--pxd-focus-top");
    // L6-D1: Roam ends its own edit of this window (focused-block null, typed text saved) while the textarea is mounted.
    try { host?.endPlexusFocus?.({ within: editor }); } catch { /* host */ }
    try { host?.unmount?.(editor); } catch { /* not mounted */ }
    editor.remove();
    // L5-C: if Roam still holds focus on this now-unmounted Plexus window (e.g. render-page-…), resync it once no flush waits.
    if (!pendingFlushes.size) { try { host?.resyncStaleFocus?.(); } catch { /* host */ } }
    rec.el.classList.remove("pxd-item--editing");
    releaseEditLock(rec);
    rec.contentKey = null;
    mounted.delete(uid);
    if (rec.type === "card") { rec.bare = true; rec.el.classList.add("pxd-item--bare"); }
    if (!silent && !disposed) {
      const baseLive = lastBoard?.items.get(uid) || item;
      const live = baseLive && flush.rootString != null && e.targetUid === uid && !e.focusUid
        ? (() => {
            const next = { ...baseLive, string: flush.rootString };
            if (next.type === "card" && !next.content?.length) {
              const nextKind = classifyString(flush.rootString).kind;
              if (nextKind === "image" || (next.kind === "image" && nextKind === "note")) next.kind = nextKind;
            }
            return next;
          })()
        : baseLive;
      if (live && live !== baseLive && baseLive.string !== live.string) shownTyped.set(uid, live.string);
      else shownTyped.delete(uid);
      if (live && shells.has(uid)) {
        mountContent(rec, live);
        paintShell(rec, live);
        syncLoneImageMedia(rec, live);
        mounted.set(uid, now());
        renderBadges(rec);
        if (editScroll > 0 && rec.body) {
          rec.body.scrollTop = editScroll;
          // Rows that paint on the next frame make the body tall enough; a scroll clamped short is set again then.
          frameLater(() => {
            if (disposed || shells.get(uid) !== rec || rec.el.classList.contains("pxd-item--editing") || !rec.body) return;
            if ((Number(rec.body.scrollTop) || 0) < editScroll - 1) rec.body.scrollTop = editScroll;
          });
        }
      }
      onEditChange?.(null);
      // E3: an exit that changed nothing writes nothing. A fixed-height card keeps the height the user gave it.
      if (fit && live && !live.fixedH && editChanged({ ...e, edited: typedIn }, live)) fitPlan = { live };
    }
    holdForEdit(false);
    flushDeferredAutoFit();
    // E3: the typed text lands first (its own undo step), then the height change: one Cmd+Z after exit undoes the
    // layout only, a second the text. Fix R3: the card is measured only once that text is in, so a block-ref or child
    // edit shows its new text; and only when the card is still there, not fixed, and not being edited again.
    if (flush.promise) {
      await flush.promise;
      if (!disposed && !pendingFlushes.size && !editing) { try { host?.resyncStaleFocus?.(); } catch { /* host */ } }
    }
    if (disposed || editing?.uid === uid || reopening.has(uid) || shells.get(uid) !== rec) return;
    const cur = lastBoard?.items.get(uid) || fitPlan?.live;
    // A written block other than the card's own string (a ref target, a child row) shows only after the rest body
    // mounts again. Fix R4: on every exit that wrote one, fixed-height cards and Fit height mid-edit included.
    if (!silent && cur && flush.promise && (flush.uids || []).some((u) => u !== uid)) {
      const shown = flush.rootString != null && e.targetUid === uid && !e.focusUid ? { ...cur, string: flush.rootString } : cur;
      rec.contentKey = null;
      mountContent(rec, shown);
      paintShell(rec, shown);
      mounted.set(uid, now());
      renderBadges(rec);
    }
    if (!fitPlan || !cur || cur.fixedH) return;
    // The card's rest body as it shows now (task chips and badges included), the same read as Fit height.
    const measured = shrinkMeasurable(cur, rec) ? measureContent(uid) : null;
    const restH = Number.isFinite(measured) && measured > 0 ? measured : 0;
    const chrome = (["page", "board"].includes(item.kind) || item.collapsed ? HEADER_H : 0) + 20;
    const need = restH > 0 ? restH : contentH + chrome;
    let fitAfter = null;
    if ((restH > 0 || contentH > 0) && item.kind !== "page" && need > cur.h) {
      const h = Math.min(GROW_CAP, need);
      if (h > cur.h) fitAfter = { h, opts: undefined };
    } else if (restH > 0 && cur.fixedH === false && !e.focusUid && need < cur.h - 1) {
      // E3: a card marked automatic also shrinks to its text (session floors it at the minimum size).
      fitAfter = { h: need, opts: { shrink: true } };
    }
    if (fitAfter) (onGrow || ((u, hh, o) => session?.growToFit?.(u, hh, o)))(uid, fitAfter.h, fitAfter.opts);
  };

  // v3.49: Shift+Enter made a child under the block being edited. Roam's renderBlock is live, so the new block shows up
  // in the open editor: focus it there instead of closing and remounting the whole editor (a 250-400 ms stall that
  // also dropped the keys typed meanwhile). False when the block does not show up in time (a collapsed parent, an
  // editor that does not follow Datascript); the caller then reopens the editor on the child.
  const focusChildInPlace = async (uid, childUid, { onReady = null, timeoutMs = 240 } = {}) => {
    const e = editing;
    if (disposed || !e || e.uid !== uid || e.sticky || e.tableCaption || e.item?.kind === "page" || !childUid || !e.editor) return false;
    const { rec, editor } = e;
    // The child must be visible in the open editor even on a card whose rows are hidden at rest.
    if (rec?.el?.classList?.contains("pxd-item--kidsoff")) rec.el.classList.remove("pxd-item--kidsoff");
    const tail = `-${childUid}`;
    const find = () => {
      let viewHit = null;
      for (const node of editor.querySelectorAll?.("textarea, .rm-block__input, [id^='block-input-']") || []) {
        if (!String(node.id || node.getAttribute?.("id") || "").endsWith(tail)) continue;
        if (String(node.tagName || "").toLowerCase() === "textarea") return node;
        if (!viewHit) viewHit = node;
      }
      if (viewHit) return viewHit;
      const box = editor.querySelector?.(`[data-uid="${childUid}"]`);
      return box?.querySelector?.("textarea") || box?.querySelector?.(".rm-block__input") || null;
    };
    const frames = Math.max(2, Math.ceil((Number(timeoutMs) || 0) / 16));
    const start = now();
    let askedAt = -1;
    let clicked = false;
    for (let i = 0; i <= frames; i += 1) {
      if (disposed || editing !== e) return false;
      const node = find();
      if (node && String(node.tagName || "").toLowerCase() === "textarea") {
        if (doc.activeElement !== node) focusRoamInput(node);
        const end = String(node.value ?? "").length;
        if (typeof node.setSelectionRange === "function") {
          try { node.setSelectionRange(end, end); } catch { /* range */ }
        }
        scaleCardEditor(editor, zoomCache, e.rest);
        fitEditorText(editor);
        e.ready = true;
        try { onReady?.(node); } catch { /* caller */ }
        // Buffered typeAhead text may have wrapped to another line inside onReady: refit immediately.
        scaleCardEditor(editor, zoomCache, e.rest);
        fitEditorText(editor);
        // Roam writes the textarea's height as it focuses; the counter-scale goes on again after that.
        frameLater(() => {
          if (editing !== e) return;
          scaleCardEditor(editor, zoomCache, e.rest);
          fitEditorText(editor);
        });
        return true;
      }
      if (node && !clicked) {
        // Roam's view div: ask Roam for the block in this editor's window and give it 2 frames before clicking.
        const win = pageEditWindowId(editor, childUid);
        const place = host?.api?.ui?.setBlockFocusAndSelection;
        if (askedAt < 0 && win && typeof place === "function") {
          askedAt = i;
          host?.noteFocusWindow?.(win);
          try { place({ location: { "block-uid": childUid, "window-id": win }, selection: { start: 0, end: 0 } }); } catch { /* api */ }
        } else if (askedAt < 0 || i - askedAt >= 2) {
          clicked = true;
          focusRoamInput(node);
        }
      }
      if (i === frames || now() - start > timeoutMs) break;
      await new Promise((resolve) => { frameLater(resolve); });
    }
    return false;
  };

  const autocompleteOpen = () => Boolean(doc.querySelector?.(".rm-autocomplete__results"));

  // Section title inline rename (plain contenteditable; writes the block string).
  const renameSection = (uid) => {
    const rec = shells.get(uid);
    const item = lastBoard?.items.get(uid);
    if (!rec || !item || rec.type !== "section") return false;
    const t = rec.title;
    unmountRoots(rec);
    t.replaceChildren();
    t.textContent = item.string || "";
    t.classList.add("pxd-section__title--editing");
    t.contentEditable = "true";
    t.setAttribute("contenteditable", "true");
    const finish = (commit) => {
      t.contentEditable = "false";
      t.removeAttribute("contenteditable");
      t.classList.remove("pxd-section__title--editing");
      t.removeEventListener("keydown", onKey);
      t.removeEventListener("blur", onBlur);
      t.removeEventListener("pointerdown", stopEvent);
      const next = String(t.textContent || "").trim();
      rec.titleRendered = false;
      rec.contentKey = null;
      mounted.delete(uid);
      if (commit && next !== item.string) (onRenameCommit || ((u, s) => session?.setString?.(u, s)))(uid, next);
      else t.textContent = item.title || "Section";
    };
    const onKey = (event) => {
      if (isComposingKey(event)) { event.stopPropagation(); return; }
      if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); finish(true); }
      else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finish(false); }
      else event.stopPropagation();
    };
    const onBlur = () => finish(true);
    t.addEventListener("keydown", onKey);
    t.addEventListener("blur", onBlur);
    t.addEventListener("pointerdown", stopEvent);
    try { t.focus({ preventScroll: true }); } catch { t.focus?.(); }
    // Start with the whole text selected so typing replaces it (Heptabase/Roam rename behavior).
    try { const d = t.ownerDocument; const r = d.createRange(); r.selectNodeContents(t); const s = d.getSelection(); s.removeAllRanges(); s.addRange(r); } catch { /* no selection API */ }
    return true;
  };

  // Board title inline rename on the card header (plain contenteditable; writes the block string).
  const renameBoard = (uid) => {
    const rec = shells.get(uid);
    const item = lastBoard?.items.get(uid);
    if (!rec || !item || item.kind !== "board" || !item.enhanced || !rec.header || rec.renaming) return false;
    const h = rec.header;
    const seed = parseBoardTitle(item.string);
    rec.renaming = true;
    h.textContent = seed;
    h.classList.add("pxd-item__header--editing");
    h.classList.remove("pxd-item__header--muted");
    h.contentEditable = "true";
    h.setAttribute("contenteditable", "true");
    const finish = (commit) => {
      if (!rec.renaming) return;
      rec.renaming = false;
      if (boardRename?.header === h) boardRename = null;
      h.contentEditable = "false";
      h.removeAttribute("contenteditable");
      h.classList.remove("pxd-item__header--editing");
      h.removeEventListener("keydown", onKey);
      h.removeEventListener("blur", onBlur);
      h.removeEventListener("pointerdown", stopEvent);
      h.removeEventListener("dblclick", stopEvent);
      const next = String(h.textContent || "").trim();
      const live = lastBoard?.items.get(uid) || item;
      setHeaderTitle(h, live.title || "");
      h.classList.toggle("pxd-item__header--muted", isUntitledBoard(live.title));
      if (commit && next !== seed) commitBoardName(uid, next);
    };
    const onKey = (event) => {
      if (isComposingKey(event)) { event.stopPropagation(); return; }
      if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); finish(true); }
      else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finish(false); }
      else event.stopPropagation();
    };
    const onBlur = () => finish(true);
    h.addEventListener("keydown", onKey);
    h.addEventListener("blur", onBlur);
    h.addEventListener("pointerdown", stopEvent);
    h.addEventListener("dblclick", stopEvent);
    boardRename = { header: h, untouched: () => String(h.textContent || "").trim() === seed, cancel: () => finish(false) };
    try { h.focus({ preventScroll: true }); } catch { h.focus?.(); }
    try { const d = h.ownerDocument; const r = d.createRange(); r.selectNodeContents(h); const sel = d.getSelection(); sel.removeAllRanges(); sel.addRange(r); } catch { /* no selection API */ }
    return true;
  };
  // Q3: the name field has nothing of its own to undo while its text is the name it started with, so Cmd+Z there ends
  // the rename and the board's undo runs (a new board's first Cmd+Z removes the board, as in a Roam block).
  let boardRename = null;
  const dropUntouchedRename = (target) => {
    const r = boardRename;
    if (!r || !r.header.isConnected || !(target === r.header || r.header.contains?.(target))) return false;
    if (!r.untouched()) return false;
    boardRename = null;
    r.cancel();
    return true;
  };

  // Page title on the card header. Commits through onRenamePage, which confirms past ten references.
  const renamePage = (uid) => {
    const rec = shells.get(uid);
    const item = lastBoard?.items.get(uid);
    if (!rec || !item || item.kind !== "page" || !rec.header || rec.renaming) return false;
    const h = rec.header;
    const seed = String(item.title || "").trim();
    rec.renaming = true;
    h.textContent = seed;
    h.classList.add("pxd-item__header--editing");
    h.contentEditable = "true";
    h.setAttribute("contenteditable", "true");
    const win = doc.defaultView;
    const finish = (commit) => {
      if (!rec.renaming) return;
      rec.renaming = false;
      h.contentEditable = "false";
      h.removeAttribute("contenteditable");
      h.classList.remove("pxd-item__header--editing");
      win?.removeEventListener("keydown", onKey, true);
      h.removeEventListener("blur", onBlur);
      h.removeEventListener("pointerdown", stopEvent);
      h.removeEventListener("dblclick", stopEvent);
      const next = String(h.textContent || "").trim();
      const live = lastBoard?.items.get(uid) || item;
      h.textContent = String(live.title || seed).slice(0, HEADER_TEXT_MAX);
      if (commit && next && next !== seed) onRenamePage?.(seed, next);
    };
    // Window capture: Roam's document listener takes Enter before a bubble listener on the header.
    const onKey = (event) => {
      const here = event.target === h || h.contains?.(event.target);
      if (!here) return;
      // E5: a composing key stays with the input method, and with this field (no board or Roam shortcut).
      if (isComposingKey(event)) { event.stopPropagation(); return; }
      if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); finish(true); }
      else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finish(false); }
    };
    const onBlur = () => finish(true);
    win?.addEventListener("keydown", onKey, true);
    h.addEventListener("blur", onBlur);
    h.addEventListener("pointerdown", stopEvent);
    h.addEventListener("dblclick", stopEvent);
    try { h.focus({ preventScroll: true }); } catch { h.focus?.(); }
    try { const d = h.ownerDocument; const r = d.createRange(); r.selectNodeContents(h); const s = d.getSelection(); s.removeAllRanges(); s.addRange(r); } catch { /* no selection API */ }
    return true;
  };

  let regionWatch = null;
  const onRegionChange = (detail) => {
    const eventUid = detail && typeof detail === "object" ? detail.uid : null;
    if (!eventUid) return;
    refreshRegionKinds(eventUid);
  };
  const bindRegionWatch = () => {
    const api = regionWindow().RoamPlexus;
    if (regionWatch === api) return;
    try { regionWatch?.removeEventListener?.("change", onRegionChange); } catch { /* already gone */ }
    regionWatch = api && typeof api.addEventListener === "function" ? api : null;
    try { regionWatch?.addEventListener("change", onRegionChange); } catch { /* foreign api */ }
  };
  const refreshRegionKinds = (eventUid) => {
    if (disposed || !lastBoard) return;
    const api = regionWindow().RoamPlexus ?? null;
    let changed = false;
    for (const item of lastBoard.items.values()) {
      if (item.type !== "card" || (item.kind !== "block" && item.kind !== "region-ref" && item.kind !== "drawing-ref")) continue;
      const ref = item.target?.kind === "block" ? item.target.uid : null;
      if (!ref) continue;
      if (item.kind === "drawing-ref") {
        // A drawing card lists its regions and thumbnail: remount when its drawing's regions change.
        if (eventUid && ref !== eventUid) continue;
        const live = shells.get(item.uid);
        if (live && mounted.has(item.uid) && editing?.uid !== item.uid) {
          unmountContent(item.uid);
          changed = true;
        }
        continue;
      }
      if (eventUid && item.regionDrawing && item.regionDrawing !== eventUid && ref !== eventUid) continue;
      let text = null;
      try { text = host?.blockString?.(ref); } catch { text = null; }
      const model = regionRefModel(typeof text === "string" ? text : "", api);
      const drawing = model?.drawingUid || item.regionDrawing || "";
      if (eventUid && drawing !== eventUid && ref !== eventUid) continue;
      const nextKind = model ? "region-ref" : "block";
      const nextTitle = model ? (model.caption ?? "") : firstLine(item.string);
      const same = item.kind === nextKind && (item.title || "") === nextTitle && (item.regionDrawing || "") === (model?.drawingUid || "");
      if (!model && item.kind !== "region-ref") continue;
      if (model) {
        item.kind = "region-ref";
        item.title = model.caption ?? "";
        item.regionDrawing = model.drawingUid;
      } else {
        item.kind = "block";
        item.title = firstLine(item.string);
        delete item.regionDrawing;
      }
      const rec = shells.get(item.uid);
      if (rec && editing?.uid !== item.uid) paintShell(rec, item);
      if (!same || eventUid) {
        changed = true;
        if (rec && mounted.has(item.uid) && editing?.uid !== item.uid) unmountContent(item.uid);
      }
    }
    if (changed && lastContent && !quieted) fillContent(lastContent);
  };
  const onRegionReady = () => { bindRegionWatch(); refreshRegionKinds(null); };
  const onRegionUnload = () => {
    try { regionWatch?.removeEventListener?.("change", onRegionChange); } catch { /* already gone */ }
    regionWatch = null;
    refreshRegionKinds(null);
  };
  const regionWin = regionWindow();
  leaveRegionHub = joinRegionHub(regionWin, {
    root: menuRoot || itemsLayer || { isConnected: true },
    onReady: onRegionReady,
    onUnload: onRegionUnload,
    release: () => {
      try { regionWatch?.removeEventListener?.("change", onRegionChange); } catch { /* already gone */ }
      regionWatch = null;
    },
  });
  bindRegionWatch();

  const dropRegionWatch = () => {
    leaveRegionHub?.();
    leaveRegionHub = () => {};
    try { regionWatch?.removeEventListener?.("change", onRegionChange); } catch { /* already gone */ }
    regionWatch = null;
    unregisterMenus?.();
    unregisterMenus = () => {};
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    offShapeLook();
    hideRowPort();
    rowPort = null;
    upgradedTables.clear();
    markEditingBody(false);
    freezeGen += 1;
    cancelFreezeFrame();
    stopShellBg();
    tellPane({ open: false });
    linkedMemo.clear();
    refsOpen.clear();
    if (freshTimer) { try { freshTimer(); } catch { /* already ran */ } freshTimer = null; }
    freshPending.clear();
    autoFittedImages.clear();
    deferredAutoFit.clear();
    try { pdfLiveOff?.(); } catch { /* already off */ }
    pdfLiveOff = null;
    pdfLiveUid = null;
    pdfOpenUid = null;
    dropRegionWatch();
    closePeek();
    closeCardPeek();
    cardFocus.clear();
    revealCards.clear();
    hotRow = null;
    if (outsidePeekOn) {
      doc.removeEventListener?.("pointerdown", onOutsidePeek, true);
      outsidePeekOn = false;
    }
    // A mind map node being edited writes its typed text now, like the card editor below.
    dropMindEdit({ now: true });
    // Fix R4: exits still waiting for Roam's save write now; nothing would be left to write them later.
    try { flushPending(); } catch { /* host gone */ }
    undoKeyWatch(false);
    if (editing?.tableCaption) {
      try { editing.finish?.(lastBoard?.items?.has?.(editing.uid) === true); } catch { /* already closed */ }
    } else if (editing) {
      const e = editing;
      clearEditFade(e);
      editing = null;
      detachFocusGuard();
      noteEditorFocusWindows(e.editor);
      try { flushTyped(e, { now: true }); } catch { /* host gone */ }
      blurEditor(e.editor);
      for (const type of EDITOR_STOPPED) e.editor.removeEventListener(type, stopEvent);
      e.editor.__pxdBulletOff?.();
      e.editor.__pxdCaretOff?.();
      e.editor.__pxdInputOff?.();
      e.rec.keepRefs = null;
      e.rec.body?.classList?.remove?.("pxd-item__body--has-refs");
      unmountRootNodes(e.rec.tailRoots);
      e.rec.tailRoots = null;
      e.rec.ghost?.remove();
      e.rec.ghost = null;
      try { host?.endPlexusFocus?.({ within: e.editor }); } catch { /* host */ }
      try { host?.unmount?.(e.editor); } catch { /* not mounted */ }
      e.editor.remove?.();
      if (!pendingFlushes.size) { try { host?.resyncStaleFocus?.(); } catch { /* host */ } }
    }
    stopFrames();
    contentSched?.dispose();
    if (unmountTimer) { unmountTimer(); unmountTimer = null; }
    for (const snap of [...snapshots]) dropSnapshot(snap);
    for (const uid of [...shells.keys()]) {
      const rec = shells.get(uid);
      rec.keepRefs = null;
      dropPeekListeners(rec);
      try { rec.focusOff?.(); } catch { /* already off */ }
      try { rec.pageCaretOff?.(); } catch { /* already off */ }
      dropEmbedPoster(rec.el);
      unmountRoots(rec);
      dropKidsBadge(rec);
      rec.el.remove();
    }
    shells.clear();
    mounted.clear();
    dropRegionWatch();
  };


  // Shells repainted in place; a PDF card whose cover (title, image) changed remounts its body.
  function repaintShells(uids) {
    if (!lastBoard) return;
    for (const uid of uids) {
      const rec = shells.get(uid);
      if (!rec || editing?.uid === uid) continue;
      const item = lastBoard.items.get(uid);
      if (!item) continue;
      paintShell(rec, item);
      // The integrator has a new cover for this card. The shell class is already current.
      if (item.kind !== "pdf" || rec.contentKey == null) continue;
      const key = contentKeyFor(item);
      if (key === rec.contentKey) continue;
      dropRowOffs(rec);
      unmountRoots(rec);
      clearBody(rec);
      rec.contentKey = null;
      mountContent(rec, item);
    }
  }
  return {
    sync,
    badgeBuildCount: () => badgeBuilds,
    badgeAllocStats: () => ({ arrays: badgeArrayAllocs, passKeys: badgePassKeys, memoReads: badgeMemoReads }),
    scheduleContent,
    quiet,
    setPaused,
    setLod,
    setZoom,
    previewMove,
    previewRects,
    previewSectionRects,
    resetRects,
    imageAspectOf,
    tableFitHeightOf,
    highlightFitHeightOf,
    measureContent,
    toggleKids,
    focusInside,
    unfoldForFocus,
    rowMounted,
    cardWorldRect,
    revealedRects,
    stepFocus,
    cancelCardPeek,
    closeCardPeek,
    setPeekBlocked,
    hotRow: () => hotRow,
    focusedBlockOf: (uid) => cardFocus.get(uid) || "",
    hideRowPort,
    rowPortOver,
    rowPortCardUid,
    setBadges,
    setQueryBusy,
    noteQueryGraph,
    invalidateQueries,
    setChanged,
    setFollowLeft,
    setFilterCard,
    setFollowMoved,
    setShowBadges,
    setTrailBadges,
    setTaskChips,
    refreshStatuses,
    setFocus,
    setSelection,
    setHover,
    dropRevealOn,
    keepDropReveal,
    ghostMoving,
    followRefRows,
    enterEdit,
    exitEdit,
    flushPending: () => flushPending(),
    refreshShown,
    focusChildInPlace,
    editMindNode,
    exitMindEdit,
    selectMindNode,
    mindEditing: () => (mindEdit ? { card: mindEdit.card, node: mindEdit.node } : null),
    mindLayoutOf: (cardUid) => mindOf(cardUid)?.layout() || null,
    editingUid: () => editing?.uid ?? null,
    editingRootUid: () => (!editing || editing.focusUid || editing.tableCaption || editing.item?.kind === "page" ? null : (editing.targetUid || editing.uid)),
    isEditing: () => Boolean(editing || mindEdit),
    recoverFocus,
    autocompleteOpen,
    renameSection,
    renameBoard,
    dropUntouchedRename,
    renamePage,
    shellOf: (uid) => shells.get(uid)?.el ?? null,
    // The rect a shell is painted at now (a preview may differ from the model).
    shownRect: (uid) => { const r = shells.get(uid)?.rect; return r ? { x: r.x, y: r.y, w: r.w, h: r.h } : null; },
    // E1: a pushed shell eases to its next transform while marked (kept through a repaint).
    setGlide: (uid, on) => {
      if (on) gliding.add(uid);
      else gliding.delete(uid);
      shells.get(uid)?.el?.classList?.toggle?.("pxd-item--glide", Boolean(on));
    },
    setHeightEase: (uid, on) => {
      if (on) heightEasing.add(uid);
      else heightEasing.delete(uid);
      shells.get(uid)?.el?.classList?.toggle?.("pxd-item--hease", Boolean(on));
    },
    ensureShell,
    holdShells,
    slowMounts: () => slowMounts.slice(),
    beginDragGroup,
    endDragGroup,
    pauseShells,
    resumeShells,
    promoteQueue,
    coverHeld: () => coverHeld,
    queuedCount: () => shellQueue.length,
    pendingBoxes() {
      const queued = new Set(shellQueue);
      const out = [];
      for (const uid of lastBoard?.order || []) {
        if (!queued.has(uid) || shells.has(uid)) continue;
        const rect = coverShift?.get(uid) || lastRects?.get(uid);
        if (rect) out.push({ uid, rect, color: lastBoard.items.get(uid)?.color || "", title: lastBoard.items.get(uid)?.title || "" });
      }
      return out;
    },
    // fn runs once every shell in the open view is built (at once when none is queued).
    whenViewBuilt(fn) {
      if (typeof fn !== "function") return;
      if (!pendingView?.size) { fn(); return; }
      let fired = false;
      const once = () => { if (!fired) { fired = true; fn(); } };
      viewWaiters.push(once);
      timers?.later?.(once, 3000);
    },
    // Every shell element, in the DOM or not (lenses paint detached shells too).
    shellEls: () => [...shells.values()].map((rec) => rec.el).filter(Boolean),
    // A gesture frame: attach shells coming into `rect` (a few per frame). Detaching waits for the settle.
    reveal(rect, budget = 48, ms = 4) {
      if (disposed || !rect || !virtual()) return 0;
      const added = cullShells(rect, { reveal: true, budget, ms });
      for (const rec of added) {
        paintOneOffscreen(rec.uid, rec, rect);
        if (lod === "detail" && rec.type === "card" && !mounted.has(rec.uid)) {
          paintCardPreview(rec, lastBoard?.items.get(rec.uid));
        }
      }
      return added.length;
    },
    // E3 (perf2): the far shells leave the DOM before a tier flip, so the flip restyles only what stays near
    // (zoom-in to detail on the PhD main board restyled ~1,500 attached overview shells for a 27-card view).
    detachFar(rect) {
      if (disposed || !rect || !virtual()) return 0;
      cullRect = rect;
      const active = activeShellUid();
      const far = farRect();
      let removed = 0;
      let staying = 0;
      for (const [uid, rec] of shells) {
        if (!isAttached(rec)) continue;
        if (keepAttached(uid, rec, active) || nearView(uid, far)) { staying += 1; continue; }
        rec.el.remove();
        removed += 1;
      }
      attachedSeen = staying;
      if (removed) noteCanvasDetach();
      return removed;
    },
    // E2-5 (perf2): a kept big board coming back (crumb back) shows its `n` attached shells nearest the centre of
    // `rect` at once; the others leave the DOM while it is still parked and come back in the view's slices, so the
    // un-park renders ~n shells instead of the whole board in one task (PhD MAIN at fit: ~1,500, 514-595 ms).
    keepNearest(rect, n) {
      if (disposed || !rect || !virtual()) return 0;
      const active = activeShellUid();
      const cx = rect.x + rect.w / 2;
      const cy = rect.y + rect.h / 2;
      const list = [];
      let pinned = 0;
      for (const [uid, rec] of shells) {
        if (!isAttached(rec)) continue;
        if (keepAttached(uid, rec, active)) { pinned += 1; continue; }
        const r = drawnRect(uid, lastRects?.get(uid));
        list.push([rec, r ? (r.x + r.w / 2 - cx) ** 2 + (r.y + r.h / 2 - cy) ** 2 : Infinity]);
      }
      if (list.length <= n) { attachedSeen = pinned + list.length; return 0; }
      list.sort((a, b) => a[1] - b[1]);
      for (let i = n; i < list.length; i += 1) list[i][0].el.remove();
      cullRect = rect;
      attachLeft = list.length - n;
      attachedSeen = pinned + n;
      noteCanvasDetach();
      return list.length - n;
    },
    // C1: a settle on a big board attaches `{ budget, ms }` per content pass until the view clears it (null).
    sliceAttach(opts) { attachSlice = opts && virtual() ? { budget: opts.budget ?? 48, ms: opts.ms ?? 6 } : null; },
    attachLeft: () => (virtual() ? attachLeft : 0),
    canvasTier: () => canvasCards(),
    // A press on a box during the pop-in: the card's shell joins the DOM now.
    attachNow(uid) {
      const el = ensureShell(uid);
      if (shellsHeld) return el;
      const rec = shells.get(uid);
      if (rec?.el && !isAttached(rec)) {
        attachShell(rec);
        paintOneOffscreen(uid, rec, lastContent?.visibleRect);
      }
      return el || rec?.el || null;
    },
    // The gesture underlay draws a box for every item whose shell is not in the DOM.
    isVirtual: () => virtual(),
    // Past VIRTUAL_MIN items whatever the virtualShells kill switch says (the hit shield matters most with it off).
    isBig: () => (lastBoard?.items?.size || 0) > VIRTUAL_MIN,
    attachedUid: (uid) => isAttached(shells.get(uid)),
    attachedCount: () => {
      let n = 0;
      for (const rec of shells.values()) if (isAttached(rec)) n += 1;
      return n;
    },
    // INSTANT-4. A table thumbnail arrived: show it on the card if its body is still bare.
    repaintThumb: (uid) => {
      const rec = shells.get(uid);
      const item = lastBoard?.items.get(uid);
      if (!rec || !item || disposed || mounted.has(uid) || editing?.uid === uid) return false;
      if (!rec.bare && !rec.thumbed) return false;
      paintThumb(rec, item);
      return rec.thumbed === true;
    },
    drawnRect: (uid, rect) => drawnRect(uid, rect ?? lastRects?.get(uid)) ?? null,
    hasOpenPdfReader: () => readerState(),
    openPdfRev: () => { readerState(); return pdfReaderRev; },
    measureRow,
    clipMarksOf: (uid, rowUid) => clipMarksOf(shells.get(uid), rowUid),
    spanAt,
    setSpanState,
    beginSpanDrag,
    endSpanDrag,
    spanStats: () => ({ ...spanWork, kept: spanDrag ? spanDrag.size : null }),
    foldedChild,
    setKidsTarget,
    setRowsSelected,
    setLayoutWatch,
    markRows,
    setRowHot,
    setRegionOn,
    setRegionExt,
    revealRow,
    // The colour-highlighter probe reads the body's computed style, a forced style recalc of the whole page.
    // A reading-card change (pane open/close) does not change the highlighter, so it skips that probe.
    repaintStyles({ highlighter = true } = {}) {
      if (highlighter) syncBoardHighlighter(doc, boardRoot());
      repaintShells(shells.keys());
    },
    // The same for these cards only (a PDF identity landed for them).
    repaintItems(uids) {
      const list = [...(uids || [])];
      repaintShells(list);
      // The cover's own title lines take the new title in place (no remount).
      for (const uid of list) {
        const rec = shells.get(uid);
        const title = rec?.pdfCover?.title;
        if (!title || editing?.uid === uid) continue;
        for (const node of rec.body?.querySelectorAll?.(".pxd-pdf-title") || []) {
          if (node.textContent !== title) node.textContent = title;
        }
      }
    },
    refreshLinkedRefs() {
      linkedEpoch += 1;
      for (const [uid, rec] of shells) {
        if (!mounted.has(uid) || editing?.uid === uid) continue;
        try { rec.refreshLinked?.(); } catch { /* host */ }
      }
    },
    expireContent(uids) {
      if (uids?.length) linkedEpoch += 1;
      for (const uid of uids || []) {
        const rec = shells.get(uid);
        if (!rec || editing?.uid === uid) continue;
        if (quieted) {
          if (rec.type === "card" && !rec.frozen?.length) rec.frozen = directChildren(rec.body);
          rec.contentKey = null;
          mounted.delete(uid);
          contentSched?.drop(uid);
          rec.titleRendered = false;
          continue;
        }
        dropRowOffs(rec);
        unmountRoots(rec);
        clearBody(rec);
        rec.contentKey = null;
        mounted.delete(uid);
        contentSched?.drop(uid);
        rec.titleRendered = false;
        if (rec.type === "card") { rec.bare = true; rec.el.classList.add("pxd-item--bare"); }
        onPageLayout?.(uid);
      }
      if (uids?.length && lastContent && !quieted) fillContent(lastContent);
    },
    openPdf,
    readInline,
    closeInline,
    inlineUid: () => inlineUid,
    openPdfAt,
    openPdfBlock,
    openEmbed,
    closeEmbed,
    endPdfInteract,
    blocksForCard(uid) {
      const rec = shells.get(uid);
      const item = lastBoard?.items.get(uid);
      if (!item) return [];
      if (item.kind === "page") {
        if (Array.isArray(rec?.pageBlocks) && rec.pageBlocks.length) return rec.pageBlocks;
        try {
          const pulled = host?.pullPage?.(item.title || item.target?.title || "", { depth: 3, cap: 200 });
          if (Array.isArray(pulled?.blocks)) return pulled.blocks;
        } catch { /* host */ }
        return [];
      }
      if (item.kind === "block") {
        if (Array.isArray(rec?.refBlocks) && rec.refBlocks.length) return rec.refBlocks;
        try {
          const pulled = item.target?.uid ? host?.pullTree?.(item.target.uid, 3, 200) : null;
          if (Array.isArray(pulled)) return pulled;
        } catch { /* host */ }
        return [];
      }
      return Array.isArray(item.content) ? item.content : [];
    },
    flash: flashItem,
    mountedCount: () => mounted.size,
    mountedUids: () => [...mounted.keys()],
    shellCount: () => shells.size,
    lod: () => lod,
    dispose,
  };
}

export { DEFAULT_SIZES };
