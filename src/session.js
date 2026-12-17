import { namespaceParent } from "./model/namespace.js";
import { LOCKED_TOAST, isBoardLocked, isItemLocked } from "./model/lock.js";
import { READS_KEY, mergeReads } from "./host/read-keep.js";
import { SYNC_HOLD_BATCH, SYNC_HOLD_CAP_MS, createSyncHold } from "./host/sync-hold.js";
import { CONTAINER_STRING, isContainerString, parseRegion, PIN_CONTAINER_STRING, serializeRegion } from "./model/regions.js";
import { SHEET_CONTAINER, SHEET_TYPE } from "./model/sheet-block.js";

// Poster P4: a sheet record lists at most this many lifted marks (roam-plexus uses the same cap).
const LIFT_CAP = 4000;
// How many lifted photos' keys a print record remembers.
const PHOTO_KEYS_CAP = 40;
import { PIN_REFS_PULL, clipCardSize, clippingOfString, extentPosition } from "./model/clipping.js";
import { imagePolyString, imageRegionString } from "./model/image-region.js";
import { INK_STRING } from "./model/ink.js";
import { IMAGE_CARD_MIN_W, isLoneImageString } from "./model/image-aspect.js";
import { renameRegionCaption } from "./model/region-menu.js";
import { edgeMayTarget, endpointKindOf, imageSourceOf, regionCaption } from "./model/endpoints.js";
import { planCopiedSource, planPinWrites, sourceAttrString } from "./model/pdf-pin.js";
import { backgroundImage, calendarLayout, cardTemplatePlan, zoomThreshold } from "./model/section6.js";
import { dateSource } from "./model/timeline.js";
import {
  boardPreview,
  boundsOf,
  buildBoard,
  cardAtCenter,
  containerAt,
  descendantsOf,
  diffBoards,
  edgesTouching,
  itemsInRect,
  membershipPlan,
  outlineOrder,
  readingOrder,
  sectionAdoptPlan,
  sectionFitClearPlan,
  toRelative,
  topLevelOf,
  worldRects,
} from "./model/board.js";
import { isTableRow, readOnlyTarget } from "./model/table.js";
import { bandIndexAt, bandRect, laneRow, laneRows, laneValueOf, laneView, planLaneDrop, shownBands, snapIntoBand } from "./model/attr-lanes.js";
import { assertionsOf, attrWatchUids, checkLinkLabel, entityKey, entityRefOf, isPassThrough, LINK_QUOTE_ATTR, planAddValue, refTokens, valueKey as attrValueKey } from "./model/attr-model.js";
import { readWhy, whyPlan } from "./model/why.js";
import { checkLinkLabel as checkLiftLinkLabel, linkAttrOps } from "./model/lift-links.js";
import { isInlinePdfCard, pageCardString } from "./model/pdf-page.js";
import { isOldTableCard } from "./model/table-captions.js";
import { hasQueryMacro, planQueryFolds } from "./model/query-fold.js";
import { trailString } from "./model/trails.js";
import {
  BOARD_PATTERNS,
  DOCK_POSITIONS,
  DEFAULT_BOARD_CARD,
  DEFAULT_SIZES,
  FIT_PAD,
  ITEM_STYLE_KEYS,
  MIN_SIZES,
  STICKY_COLOR,
  STICKY_SIZE,
  SCHEMA_VERSION,
  SECTION_STYLE_KEYS,
  boardColor,
  classifyString,
  firstLine,
  normalizeSectionDefaults,
  attrNameOf,
  boardString,
  dailyPageTitle,
  edgeString,
  edgeQuote,
  mergePropsForWrite,
  normalizeEdge,
  normalizeItemLayout,
  parseEdgeLabel,
  relabelEdgeString,
  plainKeys,
  readPlexus,
  semanticRef,
  styleColor,
  lookForNewString,
  serializeEdge,
  serializeItemLayout,
  setBoardTitle,
  withBoardMarker,
} from "./model/schema.js";
import { drawingCreateSpec, drawingRefString } from "./model/drawing-card.js";
import { HL_ACTIONS, HL_RESULT_KEY, hlResultOf, readHlRules, withHlRules } from "./model/hl-rules.js";
import { appendTable, isRoamTableString, parsedTableCaption, parsedTableSize, TABLE_SIZE } from "./model/roam-table.js";
import { flatRows, toGridSpec } from "./model/parse-to-grid.js";
import { escapeMarkdownText, flattenLine, linkSafeText, toRoamMarkdown } from "./model/parse-to-roam-md.js";
import {
  FOOTNOTES_HEADER, FOOTNOTE_CAP, WRITE_BUDGET, footnoteFormat, hasFootnoteTokens, planFootnotes, plainFootnotes, prepareTable,
} from "./model/footnotes.js";
import { HIGHLIGHT_COLORS, rewriteHighlightTag } from "./model/highlight.js";
import { highlighterPaletteColor } from "./model/highlighter.js";
import { inflate, rectsIntersect, unionRect } from "./model/geometry.js";
import { isShape, shapeDefaultSize } from "./model/shapes.js";
import { isBoardTreeNode, OUTLINE_PARENTS_PULL, planOutlineDrop } from "./model/outline-drop.js";
import { MIND_PAD, mindLayout, mindOutline, nodeSize, readMind, writeMind } from "./model/mind-tree.js";
import { sameSize as sameSizeRects, spaceOut as spaceOutRects, tidyRects } from "./model/layout.js";
import { coveredBy, filterLinks, linksQuery, reduceLinks } from "./model/links.js";
import { markIndexKey, wantsGraphLink } from "./model/mark-ends.js";
import { spanWantsGraphLink } from "./model/span-ends.js";
import { readLinks as coreReadLinks } from "./vendor/margin/core/links.js";
import { applyOps as coreApplyOps, findNode as coreFindNode, planLink as corePlanLink, planRelabel as corePlanRelabel, planSetQuote as corePlanSetQuote, planUnlink as corePlanUnlink } from "./vendor/margin/core/plan.js";
import { CARD_REFS_MAX, cardRefLinks, cardRefsOn, mergeLinks, treeLinks } from "./model/card-refs.js";
import { isQueryString } from "./model/query.js";
import { boardRefSource, readFollow, sourceKey, withFollow } from "./model/follow.js";
import { autoEligibility, storedLayoutIn } from "./discovery.js";
import { HOME_PULL, resolveArrowHomes, resolveOutsideArrows } from "./model/arrow-home.js";
import { MAX_GROUP_WRITES, createEchoLedger, createWriteQueue } from "./host/roam.js";
import { CAL_MAX_DAYS, daysLayout } from "./model/calendar-plan.js";
import { sharedBgBudget } from "./bg-budget.js";
import { notedSpeedFlags } from "./settings.js";
import { executeImport, planImport, readNative, readV06Entry } from "./host/migrate.js";
import { CHILD_GROW_H, kidsHeightPlan, rememberUnfoldedSize } from "./model/card-children.js";
import { embedRefUid } from "./model/shortcut.js";
import { chuteInfo, chuteSize, chuteString, chuteTargetOk, resolveChutes } from "./model/chute.js";

const UID = ":block/uid";
const STR = ":block/string";
const ORD = ":block/order";
const KIDS = ":block/children";
const PROPS = ":block/props";
const OPEN = ":block/open";

const LINK_MODES = ["off", "attributes", "all"];
const ITEM_KEYS = ["type", "x", "y", "w", "h", "color", "collapsed", "fontSize", "pinned", "locked", "focus", "min", "kids", "fixedH", "fit", "keepOrder", "look", "axis", "attr", "bands", "textColor", "align", "fill", "border", "titleSize", "titleColor", "titleFill", "areaFill", "shape", "borderWidth", "borderStyle", "landmark", "glyph", "size", "mind", "shortcut", "ink"];
const EDGE_KEYS = ["type", "from", "to", "fromSide", "toSide", "dir", "route", "dash", "weight", "color", "fromBlock", "toBlock", "via", "graphFrom", "graphTo", "toQuote"];
const MAX_PARENT_STRINGS = 200;
// A held big board whose resume Roam refused (rate limit while rebuilding an expired hold) tries again after this.
export const RESUME_RETRY_MS = 1000;
// Q3: "Show as card" on a mind map: the card's height for its rows, between the default card and this cap.
const DEFAULT_CARD_H = 160;
const MIND_CARD_MAX_H = 640;
// A parked big board's highlight watches go when the host's hold on its own watches does (SPLIT_HOLD_MS).
export const HIGHLIGHT_HOLD_MS = 60000;
// Link-query targets per idle slice on a big board.
const LINK_CHUNK = 120;
// P8 U2: a big board's links start after the board sat still this long. Each refs query has a fixed cost (~9 ms on
// the PhD main board whatever its size), so parts are LINK_PART targets (~25 ms there), one per slice unless the slice
// still has room for another.
const LINK_QUIET_MS = 1500;
const LINK_PART = 100;
// WS4 (speed flag fastStructuralPatch): the part size follows what the last read cost, aimed at this long a read.
const LINK_PART_FIRST = 48;
const LINK_PART_MIN = 24;
const LINK_PART_TARGET_MS = 12;
// The rows of the last full read stand in for a new one this long; an edit that only drops cards or adds note cards
// reads the new cards' refs alone.
const LINK_BASE_MS = 300000;
const LINK_DELTA_MAX = 60;
const DAILY_GAP = 20;
const HIGHLIGHT_WATCH_CAP = 60;

const registry = new Map();
const extensions = [];

// Roam's undo stack holds 50 changes, so one bulk add stays under it: past 45 cards only the first 45 are made.
export const BULK_CARD_CAP = 45;
// One pin batch: the Connections container (1 write) and a create per edge stay inside the 45-write undo step.
export const PIN_BATCH = 20;
// After an in-place edit (typing) the board's ref arrows are read again after this pause.
export const LOCAL_EDIT_MS = 300;
// F12. Roam's sync queue confirms one write at a time, slower the longer the queue (18k queued writes wedged a
// graph for ~30 hours on 2026-10-12). One transaction that plans this many writes asks first; past the second
// line it is refused (duplicating one big section of the PhD main board was ~18.5k creates).
export const BULK_CONFIRM_WRITES = 600;
export const BULK_REFUSE_WRITES = 3000;

// One create. The parent is the board uid. x and y default to 40. No second parent.
export function addPublicCard(opts = {}, createFn) {
  const { string = "", x, y, boardUid, create } = opts && typeof opts === "object" ? opts : {};
  const op = {
    parent: boardUid,
    string: String(string ?? ""),
    x: Number.isFinite(x) ? x : 40,
    y: Number.isFinite(y) ? y : 40,
  };
  const make = typeof create === "function" ? create : createFn;
  if (typeof make !== "function") return op;
  return make(op);
}
// One fromMarkdown call holds at most this many bullet lines. A single top-level tree
// that is larger stays one call so a nested table is never split.
export const PARSE_BLOCK_CHUNK = 400;
export const PARSE_CHUNK_CAP = 10;
// Each sent section is fromMarkdown + props (2 writes). host.group splits at 45 writes,
// and undo pops one chunk, so 45 cards would be two Plexus undo steps. 22 × 2 = 44.
export const PARSE_SECTION_CAP = Math.floor(BULK_CARD_CAP / 2);
const PARSE_TOO_LARGE = "This range is too large. Narrow it and insert again.";
const SECTION_GAP = 24;

// Indent every line from the second top-level bullet so one root carries the layout props.
export function nestMarkdownUnderFirst(markdown) {
  const lines = String(markdown ?? "").split("\n");
  let seen = 0;
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (/^- /.test(lines[i])) {
      seen += 1;
      if (seen === 2) { start = i; break; }
    }
  }
  if (start < 0) return lines.join("\n");
  return lines.map((line, i) => (i >= start && line !== "" ? `  ${line}` : line)).join("\n");
}

function bulletCount(markdown) {
  return (String(markdown ?? "").match(/^\s*- /gm) || []).length;
}

function topLevelTrees(markdown) {
  const trees = [];
  let current = null;
  for (const line of String(markdown ?? "").split("\n")) {
    if (/^- /.test(line)) {
      current = [line];
      trees.push(current);
    } else if (current) current.push(line);
  }
  return trees;
}

function chunkParsedMarkdown(markdown, blockEstimate) {
  const text = String(markdown ?? "");
  const bullets = bulletCount(text);
  const estimate = Number.isFinite(Number(blockEstimate)) ? Number(blockEstimate) : bullets;
  const ceiling = PARSE_BLOCK_CHUNK * PARSE_CHUNK_CAP;
  if (bullets > ceiling || estimate > ceiling) return { ok: false, reason: "too-large" };
  if (!text.trim() || bullets === 0) return { ok: true, chunks: [] };
  const chunks = [];
  let buf = [];
  let count = 0;
  const treeBullets = (tree) => tree.filter((line) => /^\s*- /.test(line)).length;
  for (const tree of topLevelTrees(text)) {
    const n = treeBullets(tree);
    if (count > 0 && count + n > PARSE_BLOCK_CHUNK) {
      chunks.push(buf.join("\n"));
      buf = [];
      count = 0;
    }
    buf.push(...tree);
    count += n;
  }
  if (buf.length) chunks.push(buf.join("\n"));
  if (chunks.length > PARSE_CHUNK_CAP) return { ok: false, reason: "too-large" };
  return { ok: true, chunks };
}

function advanceOrder(order, rootCount) {
  if (typeof order !== "number") return "last";
  return order + Math.max(rootCount, 1);
}

function flatTableMarkdown(table) {
  const lines = ["- {{[[table]]}}"];
  for (const row of flatRows(table)) {
    for (let c = 0; c < row.length; c += 1) {
      lines.push(`${"  ".repeat(c + 1)}- ${escapeMarkdownText(String(row[c] ?? ""))}`);
    }
  }
  return lines.join("\n");
}

function nativeTableMarkdown(table) {
  const id = typeof table?.id === "string" && table.id ? table.id : "t1";
  const block = { ...table, id, type: table?.type || "table" };
  return toRoamMarkdown({ blocks: { [id]: block }, order: [id] }, [id]).markdown;
}

// `limit` is for a gesture that already spent part of the 45-write budget on its own blocks.
export function capBulk(list, emit, limit = BULK_CARD_CAP) {
  const raw = Number(limit);
  const cap = Math.min(BULK_CARD_CAP, Math.max(0, Number.isFinite(raw) ? Math.floor(raw) : BULK_CARD_CAP));
  if (list.length <= cap) return list;
  emit("toast", { message: `Added ${cap} of ${list.length} (Roam undo holds 50 changes)` });
  return list.slice(0, cap);
}

// Registers fn(session, api); every session created afterwards runs it once before it is returned.
// Returns a function that removes the registration.
export function extendSession(fn) {
  if (typeof fn !== "function") return () => {};
  extensions.push(fn);
  return () => {
    const at = extensions.indexOf(fn);
    if (at >= 0) extensions.splice(at, 1);
  };
}

// Pull trees are plain JSON. A JSON round trip of the PhD main board's 22k blocks was ~16 ms per watch fire; this is
// ~2.5 ms. Undefined fields drop as they did.
export function cloneTree(v) {
  if (Array.isArray(v)) {
    const out = new Array(v.length);
    for (let i = 0; i < v.length; i += 1) {
      const x = v[i];
      out[i] = x !== null && typeof x === "object" ? cloneTree(x) : x === undefined ? null : x;
    }
    return out;
  }
  if (v !== null && typeof v === "object") {
    const out = {};
    for (const k in v) {
      const x = v[k];
      if (x === undefined || typeof x === "function") continue;
      out[k] = x !== null && typeof x === "object" ? cloneTree(x) : x;
    }
    return out;
  }
  return v;
}
const clone = (v) => (v == null ? v : cloneTree(v));
const round1 = (n) => Math.round(n * 10) / 10;

// WS11: a host value (`a`, as cloneTree would copy it: undefined and functions dropped, undefined array slots null)
// equals an owned value `b`.
function sameHostValue(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      const x = a[i];
      if (x === undefined ? b[i] !== null : !sameHostValue(x, b[i])) return false;
    }
    return true;
  }
  if (Array.isArray(b)) return false;
  let n = 0;
  for (const k in a) {
    const x = a[k];
    if (x === undefined || typeof x === "function") continue;
    if (!Object.prototype.hasOwnProperty.call(b, k) || !sameHostValue(x, b[k])) return false;
    n += 1;
  }
  for (const k in b) if (Object.prototype.hasOwnProperty.call(b, k) && b[k] !== undefined) n -= 1;
  return n === 0;
}

// WS11: a tree from the host (`incoming`) as an owned tree that shares every unchanged subtree with `base` (an owned,
// copy-on-write tree). Equal to clone(incoming) by value; `base` itself when nothing differs. `incoming` is never kept
// by reference (the host may write it later). Each block and children array made here goes in `fresh` when given.
// SW5-B `memo` ({ map: WeakMap, frozen(node) }): a host block found equal to an owned block that is never written in
// place again (frozen: not made since the last adopt or build) is remembered with its own fields. The same host block
// with the same field values (by reference: the host replaces a changed props map, it does not write one in place)
// merged against that same block again is equal without comparing its fields by value. Children are always walked
// (the host writes some strings in place).
function hostFieldsAre(incoming, vals) {
  let i = 0;
  for (const k in incoming) {
    if (k === KIDS) continue;
    const x = incoming[k];
    if (x === undefined || typeof x === "function") continue;
    if (vals[i] !== k || vals[i + 1] !== x) return false;
    i += 2;
  }
  return i === vals.length;
}
function hostFieldsOf(incoming) {
  const vals = [];
  for (const k in incoming) {
    if (k === KIDS) continue;
    const x = incoming[k];
    if (x === undefined || typeof x === "function") continue;
    vals.push(k, x);
  }
  return vals;
}
export function mergeIncoming(incoming, base, fresh = null, memo = null) {
  if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) return clone(incoming);
  if (!base || typeof base !== "object" || Array.isArray(base) || incoming[UID] !== base[UID]) return clone(incoming);
  let ownSame = true;
  const seen = memo ? memo.map.get(incoming) : undefined;
  const known = seen !== undefined && seen.base === base && memo.frozen(base) && hostFieldsAre(incoming, seen.vals);
  if (!known) {
    let n = 0;
    for (const k in incoming) {
      if (k === KIDS) continue;
      const x = incoming[k];
      if (x === undefined || typeof x === "function") continue;
      n += 1;
      if (!Object.prototype.hasOwnProperty.call(base, k) || !sameHostValue(x, base[k])) { ownSame = false; break; }
    }
    if (ownSame) {
      for (const k in base) if (k !== KIDS && Object.prototype.hasOwnProperty.call(base, k) && base[k] !== undefined) n -= 1;
      ownSame = n === 0;
    }
    if (ownSame && memo && memo.frozen(base)) memo.map.set(incoming, { base, vals: hostFieldsOf(incoming) });
  }
  const incKids = incoming[KIDS];
  const baseKids = base[KIDS];
  let kidsSame;
  let mergedKids;
  if (Array.isArray(incKids)) {
    const list = Array.isArray(baseKids) ? baseKids : null;
    const aligned = list && list.length === incKids.length;
    let byUid = null;
    kidsSame = Boolean(aligned);
    mergedKids = new Array(incKids.length);
    for (let i = 0; i < incKids.length; i += 1) {
      const child = incKids[i];
      if (child === undefined) { mergedKids[i] = null; kidsSame = false; continue; }
      if (!child || typeof child !== "object") { mergedKids[i] = child; kidsSame = false; continue; }
      let match = null;
      if (list) {
        const id = child[UID];
        if (aligned && list[i] && list[i][UID] === id) match = list[i];
        else if (id != null) {
          if (!byUid) {
            byUid = new Map();
            for (const b of list) if (b && typeof b === "object" && b[UID] != null) byUid.set(b[UID], b);
          }
          match = byUid.get(id) ?? null;
        }
      }
      const merged = match ? mergeIncoming(child, match, fresh, memo) : clone(child);
      mergedKids[i] = merged;
      if (kidsSame && merged !== list[i]) kidsSame = false;
    }
  } else {
    kidsSame = incKids === undefined || typeof incKids === "function" ? baseKids === undefined : sameHostValue(incKids, baseKids);
  }
  if (ownSame && kidsSame) return base;
  const out = {};
  for (const k in incoming) {
    const x = incoming[k];
    if (x === undefined || typeof x === "function") continue;
    if (k === KIDS) {
      if (mergedKids) {
        fresh?.add(mergedKids);
        out[k] = mergedKids;
      } else out[k] = x !== null && typeof x === "object" ? cloneTree(x) : x;
      continue;
    }
    // An equal field keeps the owned value (props compare by reference first downstream).
    out[k] = x !== null && typeof x === "object" ? (sameHostValue(x, base[k]) ? base[k] : cloneTree(x)) : x;
  }
  fresh?.add(out);
  return out;
}

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    const out = {};
    for (const k of Object.keys(v).sort()) if (v[k] !== undefined) out[k] = sortKeys(v[k]);
    return out;
  }
  return v;
}
const stable = (v) => (v == null ? "null" : JSON.stringify(sortKeys(v)));

// SW5-B: JSON.stringify(a) === JSON.stringify(b) without writing either text: key order counts, undefined, functions
// and symbols are left out of objects (null in arrays), a number that is not finite is null, toJSON and boxed values
// are unwrapped. `skip`: one top-level key set aside on both sides (an item's content).
const JSON_OMIT = Symbol("omit");
function jsonLeaf(v, inArray) {
  if (v === undefined || typeof v === "function" || typeof v === "symbol") return inArray ? null : JSON_OMIT;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v !== null && typeof v === "object") {
    if (typeof v.toJSON === "function") return jsonLeaf(v.toJSON(), inArray);
    if (v instanceof Number || v instanceof String || v instanceof Boolean) return jsonLeaf(v.valueOf(), inArray);
  }
  return v;
}
export function sameJsonValue(a, b, inArray = false, skip = null) {
  if (a === b && !skip) return true;
  const x = jsonLeaf(a, inArray);
  const y = jsonLeaf(b, inArray);
  if (x === y && !skip) return true;
  if (x === null || y === null || typeof x !== "object" || typeof y !== "object") return x === y;
  const xa = Array.isArray(x);
  if (xa !== Array.isArray(y)) return false;
  if (xa) {
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i += 1) if (!sameJsonValue(x[i], y[i], true, null)) return false;
    return true;
  }
  const kx = Object.keys(x);
  const ky = Object.keys(y);
  let i = 0;
  let j = 0;
  for (;;) {
    while (i < kx.length && (kx[i] === skip || jsonLeaf(x[kx[i]], false) === JSON_OMIT)) i += 1;
    while (j < ky.length && (ky[j] === skip || jsonLeaf(y[ky[j]], false) === JSON_OMIT)) j += 1;
    if (i >= kx.length || j >= ky.length) return i >= kx.length && j >= ky.length;
    if (kx[i] !== ky[j] || !sameJsonValue(x[kx[i]], y[ky[j]], false, null)) return false;
    i += 1;
    j += 1;
  }
}

function kidsOf(node) {
  const kids = Array.isArray(node?.[KIDS]) ? node[KIDS] : [];
  return kids
    .map((c, i) => ({ c, i }))
    .sort((a, b) => (a.c[ORD] ?? a.i) - (b.c[ORD] ?? b.i) || a.i - b.i)
    .map(({ c }) => c);
}

function indexTree(root) {
  const map = new Map();
  const walk = (node, parent) => {
    map.set(node[UID], { node, parent });
    for (const c of node[KIDS] ?? []) walk(c, node);
  };
  if (root) walk(root, null);
  return map;
}

function findChild(root, uid) {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    if (node[UID] === uid) return node;
    const kids = node[KIDS];
    if (Array.isArray(kids)) for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return null;
}

function refList(node) {
  const refs = node?.[":block/refs"];
  if (!refs) return [];
  const list = Array.isArray(refs) ? refs : [refs];
  return list
    .filter((ref) => ref && typeof ref === "object" && !Array.isArray(ref))
    .slice()
    .sort((a, b) => String(a[UID] ?? "").localeCompare(String(b[UID] ?? "")));
}

// True when the only differences are :block/string on uids in `allowed`.
function sameTree(a, b, allowed, state, stack) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const id = a[UID] ?? null;
  if (id !== (b[UID] ?? null)) return false;
  if (id && stack.has(id)) return true;
  if (id) stack.add(id);
  try {
    const left = a[STR] ?? "";
    const right = b[STR] ?? "";
    if (left !== right) {
      if (!id || !allowed.has(id)) return false;
      state.hit = true;
    }
    if ((a[":node/title"] ?? null) !== (b[":node/title"] ?? null)) return false;
    if ((a[ORD] ?? null) !== (b[ORD] ?? null)) return false;
    if ((a[":block/heading"] || 0) !== (b[":block/heading"] || 0)) return false;
    if ((a[OPEN] !== false) !== (b[OPEN] !== false)) return false;
    if (stable(a[PROPS] ?? null) !== stable(b[PROPS] ?? null)) return false;
    const ak = kidsOf(a);
    const bk = kidsOf(b);
    if (ak.length !== bk.length) return false;
    for (let i = 0; i < ak.length; i++) if (!sameTree(ak[i], bk[i], allowed, state, stack)) return false;
    const ar = refList(a);
    const br = refList(b);
    if (ar.length !== br.length) return false;
    for (let i = 0; i < ar.length; i++) if (!sameTree(ar[i], br[i], allowed, state, stack)) return false;
    return true;
  } finally {
    if (id) stack.delete(id);
  }
}

function contentSig(nodes) {
  const out = [];
  const walk = (list) => {
    for (const node of list || []) {
      out.push(node?.[UID] ?? "", node?.[STR] ?? "");
      const kids = node?.[KIDS];
      if (Array.isArray(kids) && kids.length) walk(kids);
    }
  };
  walk(nodes);
  return out.join("\0");
}

// A typed string can stay on the item. A string that changes what the card is has to go through buildBoard.
function canPatchString(item, string) {
  if (item.type === "section") return true;
  if (item.type === "text" && item.ink) return true;
  if (item.type === "text") return classifyString(string).kind === "note";
  if (item.kind !== "note") return false;
  return classifyString(string).kind === "note";
}

function writeItemString(item, string) {
  item.string = string;
  item.title = item.type === "section"
    ? firstLine(string)
    : item.type === "text" && item.ink
      ? INK_STRING
      : isQueryString(string) ? "Query" : firstLine(string);
}

function unknownKeys(plexus, known) {
  const out = {};
  for (const [k, v] of Object.entries(plexus ?? {})) if (!known.includes(k)) out[k] = v;
  return out;
}

function createSession(uid, { host, settings = null, virtual = false, raf, now = Date.now, idle, linkDelay = 1500, graceMs = 800, confirmBulk = null, syncHold = null } = {}) {
  const schedule = raf ?? ((fn) => {
    if (typeof globalThis.requestAnimationFrame === "function") return globalThis.requestAnimationFrame(fn);
    const t = setTimeout(fn, 0);
    t.unref?.();
    return t;
  });
  const runIdle = idle ?? ((fn) => {
    if (typeof globalThis.requestIdleCallback === "function") globalThis.requestIdleCallback(fn, { timeout: 2000 });
    else fn();
  });

  const listeners = new Map();
  // fn(t, uids, opts) inside deleteItems' own transaction: uids are every item that goes (contents included).
  const deleteHooks = [];
  const destroyHooks = [];
  // fn(t, moves, track) inside commitMove / commitRects: moves are [{ uid, from, to }] parent uids before and after;
  // the hook pushes inverse ops into track.undo for the custom undo of a big drag.
  const moveHooks = [];
  const runMoveHooks = (t, moves, track) => {
    if (!moves.length) return;
    for (const fn of moveHooks) {
      try { fn(t, moves, track); } catch (err) { console.error("[plexus session] move hook", err); }
    }
  };
  const emit = (name, payload) => {
    for (const fn of [...(listeners.get(name) ?? [])]) {
      try { fn(payload); } catch (err) { console.error("[plexus session]", err); }
    }
  };

  let busy = false;
  const queue = createWriteQueue({ onBusy: (b) => { busy = b; emit("busy", b); } });
  // First try plus three retries. The optimistic model stays until the last failure.
  const WRITE_ATTEMPTS = 4;
  let syncState = "idle";
  const setSyncState = (state) => {
    if (syncState === state) return;
    syncState = state;
    emit("sync", state);
  };
  const ledger = createEchoLedger({ graceMs, now });

  let destroyed = false;
  // Light: the linked-ref and card-stat reads that ride on the open pull run in idle time,
  // after the board has painted (INSTANT-3).
  let raw = clone(host.pullBoard(uid, { light: true }));
  let board = null;
  let editingUid = null;
  let rects = new Map();
  let emitted = null;
  let dropQueued = false;
  let rix = null;
  // WS7: the objects of `raw` (blocks and children arrays) made since the last build. Only these are written in place;
  // see the raw tree helpers.
  let owned = new WeakSet();
  // SW5-B: host blocks already found equal to a frozen block of raw (mergeIncoming).
  const mergeMemo = { map: new WeakMap(), frozen: (node) => !owned.has(node) };
  // A tree from the host (open, echo, repull) replaces the model: always a private copy, since the host keeps its
  // trees (split-watch seeds, cache entries) and writes some of them in place (patchTreeString).
  const adoptRaw = (tree) => {
    raw = tree;
    rix = null;
    owned = new WeakSet();
  };

  const highlightWatches = new Map();
  // Props reads for highlight targets, dropped whenever a highlight watch fires. A plain ref never lands here.
  const propsCache = new Map();
  let knownHighlights = new Set();
  let highlightWatchReady = false;
  let syncHighlightWatches = () => {};
  const disposeHighlightWatch = (id) => {
    const off = highlightWatches.get(id);
    if (!off) return;
    highlightWatches.delete(id);
    try { off(); } catch { /* watch already gone */ }
  };
  const disposeHighlightWatches = () => {
    for (const id of [...highlightWatches.keys()]) disposeHighlightWatch(id);
    disposeLaneWatches();
  };

  const ix = () => (rix ??= indexTree(raw));
  // Auto-enhance: a board with no :plexus yet is shown as a board but nothing is written until the first edit stamps it.
  let virtualAllowed = virtual === true;
  const autoEnhanceOn = () => (typeof settings?.get === "function" ? settings.get("auto-enhance") : settings?.["auto-enhance"]) !== false;
  const autoBoardCache = new Map();
  // Pages this session just wrote a pdf block on: the optimistic paint resolves them before Roam has the page.
  const pendingPdfPages = new Map();
  // Page cards whose page has no pdf block: not read again for NOT_PDF_PAGE_MS (the board watch does not cover pages).
  const notPdfPages = new Map();
  const NOT_PDF_PAGE_MS = 30000;
  const autoBoardOf = (id, cplexus, kids) => {
    if (!autoEnhanceOn()) return false;
    if (!autoBoardCache.has(id)) {
      let count = 0;
      try {
        const nodes = host.pullNative?.(id)?.[":diagram/nodes"];
        count = Array.isArray(nodes) ? nodes.length : 0;
      } catch { count = 0; }
      autoBoardCache.set(id, count);
    }
    return autoEligibility({ plexus: cplexus, nativeNodeCount: autoBoardCache.get(id), storedLayout: storedLayoutIn(kids) }) === "virtual";
  };
  // Block-ref outlines are pullTree results, not board children. A fold there bumps the card so the
  // next publish dirties it and the caret repaints. Note-card folds use openKey instead.
  const outlineRev = new Map();
  const bumpOutline = (id) => {
    if (!id || !board?.items.has(id)) return false;
    outlineRev.set(id, (outlineRev.get(id) || 0) + 1);
    return true;
  };
  const republishOutline = () => {
    if (!outlineRev.size) return;
    for (const id of outlineRev.keys()) outlineRev.set(id, (outlineRev.get(id) || 0) + 1);
    publish();
  };

  // `{{diagram ((uid))}}` on a board nobody has stamped follows that block (or query) without a write: the pointer is
  // derived here and lands in the props with the board marker on the first write. Memoized by board string, so a
  // keystroke rebuild does not read the source again.
  let derivedMemo = { string: null, pointer: null };
  const derivedFollow = () => {
    if (!raw) return null;
    const stored = readPlexus(raw[PROPS]);
    if (stored?.v === SCHEMA_VERSION || stored?.native === true || readFollow(stored)) return null;
    const string = raw[STR];
    if (derivedMemo.string !== string) {
      const src = boardRefSource(string);
      let pointer = null;
      let text = null;
      if (src && src !== uid) {
        try { text = host.blockString?.(src); } catch { text = null; }
        pointer = isQueryString(text) ? { kind: "query", uid: src } : { kind: "block", uid: src, tree: true };
      }
      // A source that is not readable yet is read again on the next rebuild (it may be a query once it loads).
      derivedMemo = { string: src && src !== uid && typeof text !== "string" ? null : string, pointer };
    }
    return derivedMemo.pointer;
  };

  // ---- PXD-11 attribute lanes ----
  // R9: an entity's own children (a page's top-level blocks, a ref card's referenced block) through host.attrKids, or
  // a three-level pullTree when the host has none. A write to an entity outside the board is shown at once from
  // laneWrites (the board watch does not see that block): string, delete and create patches two levels deep, keyed
  // by entityKey. Each patch drops when the host read agrees, or after LANE_WRITE_MS.
  const laneWrites = new Map(); // entityKey -> [{ op, uid, string?, parent?, at }]
  const LANE_WRITE_MS = 10000;
  const LANE_MEMO_MS = 1500;
  // R10: a lane member's entity read is kept until a pull watch on that entity (or on one of its bare Name:: blocks)
  // fires, a lane write or undo forgets it, or the watches go (park, close). An entity with no watch (past the cap, or
  // a host with no watchBlock) is read again after LANE_MEMO_MS as before. No timer re-reads anything.
  // R11: the cap counts every pull watch (entities, their Name:: and roam/meta:: blocks, proxy blocks), not entities.
  const LANE_WATCH_CAP = 400;
  let laneWatchTotal = 0;
  let laneMemo = new Map(); // entityKey -> kids
  const laneMemoAt = new Map(); // entityKey -> when read
  const laneWatches = new Map(); // entityKey -> { ref, off, attrs: Map(attrUid -> off) }
  let laneParked = false;
  let laneDirty = false;
  // A read under a watch that covers all of the entity's attribute blocks stays current; a capped one ages as before.
  const laneFresh = (key) => laneMemo.has(key) && (laneWatches.get(key)?.full === true || Date.now() - (laneMemoAt.get(key) ?? 0) < LANE_MEMO_MS);
  const laneRemember = (key, kids) => { laneMemo.set(key, kids); laneMemoAt.set(key, Date.now()); };
  const laneForget = (key) => { laneMemo.delete(key); laneMemoAt.delete(key); };
  const passNames = () => {
    try { return host.passThroughNames?.() ?? undefined; } catch { return undefined; }
  };
  function readAttrKids(ref) {
    if (typeof host.attrKids === "function") {
      try {
        const kids = host.attrKids(ref);
        if (Array.isArray(kids)) return kids;
        // F1: a failed or missing read is unknown, not empty.
        if (kids === null) return null;
      } catch { /* the pullTree read below */ }
    }
    let id = ref?.uid ?? null;
    if (!id && ref?.title) {
      try { id = host.pageUid?.(ref.title) ?? null; } catch { id = null; }
    }
    if (!id) return [];
    try { return host.pullTree?.(id, 3, 500) || []; } catch { return []; }
  }
  const kidUid = (k) => k?.uid ?? k?.[":block/uid"] ?? null;
  const kidStr = (k) => String(k?.string ?? k?.[":block/string"] ?? "");
  const kidList = (k) => {
    const list = k?.children ?? k?.[":block/children"];
    return Array.isArray(list) ? list : null;
  };
  function findKid(kids, id) {
    for (const k of kids) {
      if (kidUid(k) === id) return k;
      for (const c of kidList(k) || []) if (kidUid(c) === id) return c;
    }
    return null;
  }
  function laneAgrees(kids, w) {
    const hit = findKid(kids, w.uid);
    if (w.op === "string") return Boolean(hit) && kidStr(hit) === w.string;
    if (w.op === "delete") return !hit;
    return Boolean(hit);
  }
  function lanePatch(kids, w) {
    const ord = (list) => list.reduce((m, c) => Math.max(m, Number(c?.order ?? c?.[":block/order"] ?? -1)), -1) + 1;
    if (w.op === "create") {
      const node = { uid: w.uid, string: w.string, children: [] };
      if (kids.some((k) => kidUid(k) === w.parent)) {
        return kids.map((k) => {
          if (kidUid(k) !== w.parent) return k;
          const list = kidList(k) || [];
          return { ...k, children: [...list, { ...node, order: ord(list) }] };
        });
      }
      return [...kids, { ...node, order: ord(kids) }];
    }
    const next = (k) => (w.op === "string" ? { ...k, string: w.string } : null);
    return kids.map((k) => {
      if (kidUid(k) === w.uid) return next(k);
      const list = kidList(k);
      if (!list || !list.some((c) => kidUid(c) === w.uid)) return k;
      return { ...k, children: list.map((c) => (kidUid(c) === w.uid ? next(c) : c)).filter(Boolean) };
    }).filter(Boolean);
  }
  // `ref` is a block uid (ref card) or { title, uid? } / { uid } (page card, entity).
  function laneKids(ref) {
    const r = typeof ref === "string" ? { uid: ref } : ref;
    const key = entityKey(r);
    if (!key) return [];
    let kids;
    if (laneFresh(key)) kids = laneMemo.get(key);
    else {
      kids = readAttrKids(r);
      if (laneWatches.has(key)) {
        laneRemember(key, kids);
        watchLaneAttrs(key, kids);
      }
    }
    const list = laneWrites.get(key);
    if (!list || !Array.isArray(kids)) return kids;
    const now = Date.now();
    const live = list.filter((w) => now - w.at <= LANE_WRITE_MS && !laneAgrees(kids, w));
    if (live.length) laneWrites.set(key, live);
    else laneWrites.delete(key);
    for (const w of live) kids = lanePatch(kids, w);
    return kids;
  }
  function noteLaneWrite(key, w, ref) {
    if (!key) return;
    const list = laneWrites.get(key) || [];
    list.push({ ...w, at: Date.now() });
    laneWrites.set(key, list);
    laneForget(key);
    if (ref) laneTouched.set(key, ref);
  }
  // Entities a lane write touched; undo and redo forget them all, since their read memos hold the state before.
  const laneTouched = new Map(); // entityKey -> ref
  function settleLane(refs) {
    for (const ref of refs) {
      const key = entityKey(ref);
      if (!key) continue;
      laneWrites.delete(key);
      laneForget(key);
      try { host.forgetAttrKids?.(ref); } catch { /* memo only */ }
    }
  }
  function resetLaneState() {
    settleLane([...laneTouched.values()]);
    laneTouched.clear();
    laneWrites.clear();
    laneMemo = new Map();
    laneMemoAt.clear();
  }
  // A watched entity changed: forget its read and build the board again once (one pull, however many fired).
  function laneChanged(key) {
    if (destroyed) return;
    const w = laneWatches.get(key);
    laneForget(key);
    if (w) { try { host.forgetAttrKids?.(w.ref); } catch { /* memo only */ } }
    if (laneDirty) return;
    laneDirty = true;
    schedule(flushLanes);
  }
  function flushLanes() {
    laneDirty = false;
    if (destroyed || pausedHolds >= holders) return;
    skipLayoutOnce = true;
    onBoard(host.pullBoard(uid, { light: true }));
  }
  const offWatch = (off) => { try { off?.(); } catch { /* watch already gone */ } };
  // The entity's bare (and pass-through) Name:: blocks hold values in their children: one watch each.
  function watchLaneAttrs(key, kids) {
    const w = laneWatches.get(key);
    if (!w) return;
    // R11: empty bare Name:: blocks and those inside roam/meta:: too, and the proxy blocks that stand for the entity.
    const want = new Set(attrWatchUids(kids, passNames()));
    let proxies = null;
    try { proxies = host.attrProxyUids?.(w.ref) ?? null; } catch { proxies = null; }
    for (const id of Array.isArray(proxies) ? proxies : []) if (id) want.add(id);
    for (const [id, off] of [...w.attrs]) if (!want.has(id)) { offWatch(off); w.attrs.delete(id); laneWatchTotal -= 1; }
    w.full = true;
    for (const id of want) {
      if (w.attrs.has(id)) continue;
      if (laneWatchTotal >= LANE_WATCH_CAP) { w.full = false; break; }
      let off = null;
      try { off = host.watchBlock(id, () => laneChanged(key)); } catch { off = null; }
      w.attrs.set(id, off);
      laneWatchTotal += 1;
    }
  }
  function unwatchLane(key) {
    const w = laneWatches.get(key);
    if (!w) return;
    laneWatches.delete(key);
    offWatch(w.off);
    for (const off of w.attrs.values()) offWatch(off);
    laneWatchTotal -= 1 + w.attrs.size;
    // Nothing tells us about changes now: the read goes stale by time again.
    laneForget(key);
  }
  function disposeLaneWatches() {
    if (laneWatches.size) laneParked = true;
    for (const key of [...laneWatches.keys()]) unwatchLane(key);
  }
  // One watch per lane member entity (refs: entityKey -> ref), up to LANE_WATCH_CAP; the others are released.
  function syncLaneWatches(refs) {
    laneParked = false;
    for (const key of [...laneWatches.keys()]) if (!refs.has(key)) unwatchLane(key);
    if (typeof host.watchBlock !== "function" || destroyed) return;
    for (const [key, ref] of refs) {
      if (laneWatches.has(key)) continue;
      if (laneWatchTotal >= LANE_WATCH_CAP) break;
      let id = ref?.uid ?? null;
      if (!id && ref?.title) {
        try { id = host.pageUid?.(ref.title) ?? null; } catch { id = null; }
      }
      if (!id) continue;
      let off = null;
      try { off = host.watchBlock(id, () => laneChanged(key)); } catch { continue; }
      laneWatches.set(key, { ref, off, attrs: new Map(), full: false });
      laneWatchTotal += 1;
      if (laneMemo.has(key)) watchLaneAttrs(key, laneMemo.get(key));
    }
  }
  // After a park the watches were released: read the lanes again once.
  function resumeLanes() {
    if (!laneParked || destroyed) return;
    laneParked = false;
    if (laneDirty) return;
    laneDirty = true;
    schedule(flushLanes);
  }
  const laneResolve = (id) => {
    try {
      const text = host.blockString?.(id);
      return typeof text === "string" ? text : null;
    } catch { return null; }
  };
  // F1: a card whose target is a roam-plexus drawing or library shape block (or the library page) writes nothing
  // there. Reads the target's string and page title, so it runs only when a write is planned.
  function targetReadOnly(item) {
    if (readOnlyTarget(item)) return true;
    const t = item?.target;
    if (t?.kind !== "block" || !t.uid || t.page) return false;
    let string = null;
    let pageTitle = null;
    try { string = host.blockString?.(t.uid) ?? null; } catch { string = null; }
    try { pageTitle = host.pageTitleOf?.(t.uid) ?? null; } catch { pageTitle = null; }
    return readOnlyTarget(item, { string, pageTitle });
  }
  const laneEntity = (item) => {
    const ref = entityRefOf(item);
    return ref && item.kind === "block" ? { uid: ref.uid } : ref;
  };
  // Bound lanes only: the bands with their counts on the lane, the value mark on each member card. No work when no
  // lane is bound. The member cards' entities are read in one host.attrKidsMany call per build.
  function annotateLanes(b) {
    if (!b) return;
    const lanes = [];
    for (const item of b.items.values()) {
      if (item.type === "section" && item.look === "lane" && item.laneAttr) lanes.push(item);
    }
    if (!lanes.length) {
      if (laneWatches.size) syncLaneWatches(new Map());
      return;
    }
    const refs = new Map();
    for (const lane of lanes) {
      for (const id of lane.members || []) {
        const card = b.items.get(id);
        const ref = isTableRow(card) ? laneEntity(card) : null;
        const key = entityKey(ref);
        if (key && !refs.has(key)) refs.set(key, ref);
      }
    }
    syncLaneWatches(refs);
    // R10: only entities whose read is not current (new on the lane, or changed under a watch) are read.
    const stale = [...refs].filter(([key]) => !laneFresh(key));
    if (stale.length && typeof host.attrKidsMany === "function") {
      try {
        const res = host.attrKidsMany(stale.map(([, ref]) => ref));
        if (res instanceof Map) {
          for (const [key] of stale) {
            if (!res.has(key)) continue;
            laneRemember(key, res.get(key) ?? null);
            if (laneWatches.has(key)) watchLaneAttrs(key, laneMemo.get(key));
          }
        }
      } catch { /* laneKids reads one at a time */ }
    }
    const passThrough = passNames();
    for (const item of lanes) {
      const rows = laneRows(b, item.uid, laneKids, laneResolve, passThrough);
      const view = laneView(shownBands(item.laneBands), rows, item.laneAttr);
      item.laneView = view.bands;
      for (const [id, mark] of view.marks) {
        const card = b.items.get(id);
        if (card) card.laneMark = mark;
      }
    }
  }

  // True when a lane op edits the card's own entity (outside the board tree): a block of a direct assertion, or a new
  // attribute on a ref card's referenced block.
  function laneOpDirect(row, op) {
    for (const a of row.assertions || []) {
      if (!a.direct) continue;
      if (op.op === "string" && (a.uid === op.uid || a.values.some((v) => v.uid === op.uid))) return true;
      if (op.op === "delete" && a.values.some((v) => v.uid === op.uid)) return true;
      if (op.op === "create" && a.uid === op.parent) return true;
    }
    return op.op === "create" && Boolean(row.writeUid) && op.parent === row.writeUid;
  }

  // Lane drops for a drag: for each moved card that ends up in a bound lane, the band under its center and the one write
  // that puts its value there. Bands are the lane's shown bands (stored values, then none), read before any write. A
  // card that stays in the band it was picked up from writes nothing, so a small drag never turns where a card happens
  // to sit into its value.
  function planLaneDrops(top, plan, moved) {
    const out = { writes: [], snap: new Map() };
    for (const id of top) {
      const item = board.items.get(id);
      if (!item || !isTableRow(item)) continue;
      const lane = board.items.get(plan.get(id)?.toParent ?? item.parentUid);
      if (!lane || lane.type !== "section" || lane.look !== "lane" || !lane.laneAttr) continue;
      const laneRect = rects.get(lane.uid);
      const r = moved.get(id);
      if (!laneRect || !r) continue;
      const bands = shownBands(lane.laneBands);
      const center = (q) => ({ x: q.x + q.w / 2, y: q.y + q.h / 2 });
      const at = bandIndexAt(laneRect, lane.axis, bands.length, center(r));
      const shift = snapIntoBand(bandRect(laneRect, lane.axis, bands.length, at), lane.axis, r, laneRect, FIT_PAD);
      if (shift.dx || shift.dy) out.snap.set(id, shift);
      const was = rects.get(id);
      if (item.parentUid === lane.uid && was && bandIndexAt(laneRect, lane.axis, bands.length, center(was)) === at) continue;
      const passThrough = passNames();
      // F2: the watches see only the entity's direct Name:: blocks, so a drop reads the entity again before planning.
      const fresh = laneEntity(item);
      const freshKey = entityKey(fresh);
      if (freshKey) {
        laneForget(freshKey);
        try { host.forgetAttrKids?.(fresh); } catch { /* memo only */ }
      }
      const row = laneRow(board, item, laneKids, laneResolve, passThrough, targetReadOnly);
      // None clears a value the lane shows; a value with no band (typed in Roam, past the cap) is never cleared by it.
      const key = laneValueOf(row, lane.laneAttr).key;
      if (bands[at].none && key && !bands.some((b) => b.key === key)) continue;
      const step = planLaneDrop({ name: lane.laneAttr, row, band: bands[at], passThrough });
      if (!step) continue;
      const entity = laneEntity(item);
      out.writes.push({ ...step, ref: entity && laneOpDirect(row, step) ? entity : null });
    }
    return out;
  }

  // PXD-34: a publish that only moved or resized cards patches those rects. A create or a delete never arms this,
  // so it still builds the whole tree. Type "card" is the default and is dropped on write; x/y/w/h are the layout.
  // WS4: the tree a board was built from is kept as a plain copy (cloneTree, a few ms on the PhD main board) instead of
  // a walk that stringified every block's props (130 ms per card move there). Props compare by reference, then
  // structurally; only a block whose props really differ pays for the stringify.
  let treeId = null;
  // WS11: the raw the current board was built from (raw changes identity on every write, so equal means unchanged).
  let builtFrom = null;
  let echoSkips = 0;
  // The last buildBoard result before the session's own additions (follow pointer, virtual flags).
  let builtTop = null;
  let layoutArmed = false;
  let skipLayoutOnce = false;
  // A fresh read of the whole board (undo repull): the structural patch would keep cards built from older reads.
  let structFresh = false;
  let booted = false;
  let layoutPatchHits = 0;
  let structuralPatchHits = 0;
  // W1-2: items structuralPatch kept because their block is the same object as at the last build.
  let sameBlockHits = 0;
  let lanesBound = false;
  const LAYOUT_POS = new Set(["x", "y", "w", "h"]);
  // SW5-B: readPlexus and the item layout of a props object, read once per object. A block's props are replaced whole
  // on every write (never written in place), so an unchanged block keeps its object and its reads. Read only.
  const plexusMemo = new WeakMap();
  const layoutMemo = new WeakMap();
  const NO_PROPS_LAYOUT = normalizeItemLayout(null);
  function peekPlexus(props) {
    if (!props || typeof props !== "object") return readPlexus(props);
    let got = plexusMemo.get(props);
    if (got === undefined) { got = readPlexus(props); plexusMemo.set(props, got); }
    return got;
  }
  function peekLayout(props) {
    if (!props || typeof props !== "object") return props == null ? NO_PROPS_LAYOUT : normalizeItemLayout(readPlexus(props));
    let got = layoutMemo.get(props);
    if (got === undefined) { got = normalizeItemLayout(peekPlexus(props)); layoutMemo.set(props, got); }
    return got;
  }
  function propsBody(props) {
    if (props == null) return stable(null);
    const plain = plainKeys(props);
    if (!plain || typeof plain !== "object" || Array.isArray(plain)) return stable(plain ?? null);
    if (plain.plexus && typeof plain.plexus === "object" && !Array.isArray(plain.plexus)) {
      const body = {};
      for (const [k, v] of Object.entries(plain.plexus)) {
        if (LAYOUT_POS.has(k)) continue;
        if (k === "type" && v === "card") continue;
        body[k] = v;
      }
      plain.plexus = body;
    }
    return stable(plain);
  }
  function sameJson(a, b) {
    if (a === b) return true;
    if (a == null || b == null || typeof a !== "object" || typeof b !== "object") return false;
    if (Array.isArray(a)) {
      if (!Array.isArray(b) || a.length !== b.length) return false;
      for (let i = 0; i < a.length; i += 1) if (!sameJson(a[i], b[i])) return false;
      return true;
    }
    if (Array.isArray(b)) return false;
    let n = 0;
    for (const k in a) {
      if (!Object.prototype.hasOwnProperty.call(b, k) || !sameJson(a[k], b[k])) return false;
      n += 1;
    }
    for (const k in b) if (Object.prototype.hasOwnProperty.call(b, k)) n -= 1;
    return n === 0;
  }
  // Props equal once layout (x/y/w/h, the default card type) is set aside: what propsBody compared, without it for
  // the props that did not change.
  function sameLayoutProps(a, b) {
    if (a === b || (a == null && b == null)) return true;
    if (sameJson(a, b)) return true;
    return propsBody(a) === propsBody(b);
  }
  // kidsOf for reading only: the children array itself when it is already in order (it nearly always is).
  const NO_KIDS = [];
  function orderedKids(node) {
    const kids = node?.[KIDS];
    if (!Array.isArray(kids) || !kids.length) return NO_KIDS;
    let last = -Infinity;
    for (let i = 0; i < kids.length; i += 1) {
      const o = kids[i]?.[ORD] ?? i;
      if (typeof o !== "number" || !(o >= last)) return kidsOf(node);
      last = o;
    }
    return kids;
  }
  // WS7: raw is copy-on-write (see the raw tree helpers): once a board is built from it no block of it is written in
  // place, so the tree itself is the snapshot. Unchanged subtrees stay the same object in both, and the compares below
  // pass them on identity.
  function captureTree(node) {
    return node;
  }
  function sameLayoutTree(node, snap) {
    if (node === snap) return Boolean(node);
    if (!node || !snap) return false;
    if ((node[UID] ?? null) !== (snap[UID] ?? null)) return false;
    if ((node[STR] ?? "") !== (snap[STR] ?? "")) return false;
    if ((node[ORD] ?? null) !== (snap[ORD] ?? null)) return false;
    if ((node[OPEN] !== false) !== (snap[OPEN] !== false)) return false;
    if ((node[":block/heading"] || 0) !== (snap[":block/heading"] || 0)) return false;
    if (!sameLayoutProps(node[PROPS], snap[PROPS])) return false;
    const kids = orderedKids(node);
    const was = orderedKids(snap);
    if (kids.length !== was.length) return false;
    for (let i = 0; i < kids.length; i++) if (!sameLayoutTree(kids[i], was[i])) return false;
    return true;
  }
  function patchLayout() {
    if (treeId == null || !sameLayoutTree(raw, treeId)) return false;
    const changed = new Map();
    const walk = (node) => {
      for (const child of orderedKids(node)) {
        const item = board.items.get(child[UID]);
        if (item) {
          const layout = peekLayout(child[PROPS]);
          // A mind map stores its root's point and no size: the frame is that point plus the tree's offset, sized by
          // the tree, and the tree did not change here.
          const mind = Boolean(item.mind && item.mindLayout);
          const x = layout.x != null ? layout.x + (mind ? item.mindDx || 0 : 0) : item.x;
          const y = layout.y != null ? layout.y + (mind ? item.mindDy || 0 : 0) : item.y;
          const w = mind ? item.w : layout.w ?? item.w;
          const h = mind ? item.h : layout.h ?? item.h;
          if (x !== item.x || y !== item.y || w !== item.w || h !== item.h) changed.set(item.uid, { ...item, x, y, w, h });
        }
        walk(child);
      }
    };
    walk(raw);
    if (!changed.size) return true;
    const items = new Map();
    for (const [id, item] of board.items) items.set(id, changed.get(id) ?? item);
    board = { ...board, items };
    return true;
  }

  // WS4 (speed flag fastStructuralPatch). Every field buildBoard can read, children in order. `top`: the block is an
  // item, so its own order (an insert renumbers its siblings) and its layout are set aside; `deep`: its children too.
  function sameSubtree(a, b, top, deep) {
    if (a === b) return true;
    if (!a || !b) return false;
    let n = 0;
    for (const k in a) {
      if (k === KIDS || k === PROPS || (top && k === ORD) || a[k] === undefined) continue;
      if (!sameJson(a[k], b[k])) return false;
      n += 1;
    }
    for (const k in b) {
      if (k === KIDS || k === PROPS || (top && k === ORD) || b[k] === undefined) continue;
      n -= 1;
    }
    if (n !== 0) return false;
    if (top ? !sameLayoutProps(a[PROPS], b[PROPS]) : !sameJson(a[PROPS] ?? null, b[PROPS] ?? null)) return false;
    if (!deep) return true;
    const ka = orderedKids(a);
    const kb = orderedKids(b);
    if (ka.length !== kb.length) return false;
    for (let i = 0; i < ka.length; i += 1) if (!sameSubtree(ka[i], kb[i], false, true)) return false;
    return true;
  }
  const PATCH_MARKERS = new Set(["edges", "snapshots", "regions", "trails", "picture", "sheets"]);
  const isFiniteNum = (v) => typeof v === "number" && Number.isFinite(v);
  // One card or text block built as buildBoard builds it, alone under a bare root: the item, null when the block is
  // not an item, false when the block cannot be built apart from its siblings (a section, a marker, an auto-placed
  // card, no stored order).
  function synthItem(child, parentUid, depth) {
    if (PATCH_MARKERS.has(peekPlexus(child[PROPS])?.type)) return false;
    if (typeof child[ORD] !== "number") return false;
    let mini = null;
    try { mini = buildBoard({ [UID]: uid, [STR]: "", [KIDS]: [child] }, boardOptions()); } catch { return false; }
    if (!mini) return false;
    const item = mini.items.get(child[UID]) ?? null;
    if (!item) return mini.items.size ? false : null;
    if (item.type === "section" || mini.items.size !== 1 || !item.hasLayout) return false;
    item.parentUid = parentUid;
    item.depth = depth;
    return item;
  }
  // WS7: a section's own fields as buildBoard builds them, from its block with the children set aside (they are walked
  // on their own) under a root with the board's props (section defaults). False when that cannot stand in for the full
  // build: not a stored section (a heading section needs its children), no stored order or place, a bound lane.
  function synthSection(child, parentUid, depth) {
    if (peekPlexus(child[PROPS])?.type !== "section" || typeof child[ORD] !== "number") return false;
    let mini = null;
    try {
      mini = buildBoard({ [UID]: uid, [STR]: "", [PROPS]: raw?.[PROPS], [KIDS]: [{ ...child, [KIDS]: [] }] }, boardOptions());
    } catch { return false; }
    const item = mini?.items.get(child[UID]);
    if (!item || item.type !== "section" || mini.items.size !== 1 || !item.hasLayout) return false;
    if (item.look === "lane" && item.laneAttr) return false;
    item.parentUid = parentUid;
    item.depth = depth;
    return item;
  }
  // buildBoard's autoPlace (src/model/board.js), run again over a sibling list the patch changed: blocks with no stored
  // x/y go in columns of AUTO_ROWS to the right of their placed siblings, in sibling order. A loose item that lands
  // elsewhere is replaced by a copy. test/perf-wave2-session.test.js holds the result equal to buildBoard.
  const AUTO_GAP = 40;
  const AUTO_OFFSET = 48;
  const AUTO_ROWS = 4;
  function placeLoose(siblings, items) {
    let box = null;
    for (const s of siblings) if (s.hasLayout) box = box ? unionRect(box, s) : { x: s.x, y: s.y, w: s.w, h: s.h };
    const startX = box ? box.x + box.w + AUTO_OFFSET : 0;
    const startY = box ? box.y : 0;
    let colX = startX;
    let colW = 0;
    let y = startY;
    let n = 0;
    for (let i = 0; i < siblings.length; i += 1) {
      const item = siblings[i];
      if (item.hasLayout) continue;
      if (n > 0 && n % AUTO_ROWS === 0) { colX += colW + AUTO_GAP; colW = 0; y = startY; }
      if (item.x !== colX || item.y !== y) {
        const copy = { ...item, x: colX, y };
        siblings[i] = copy;
        items.set(copy.uid, copy);
      }
      y += item.h + AUTO_GAP;
      colW = Math.max(colW, item.w);
      n += 1;
    }
  }
  // An item whose block is unchanged but for its layout and order: the same object when nothing it shows moved.
  function reuseItem(prev, child, index, members) {
    const layout = peekLayout(child[PROPS]);
    const hasLayout = isFiniteNum(layout.x) && isFiniteNum(layout.y);
    if (hasLayout !== prev.hasLayout) return null;
    const size = DEFAULT_SIZES[prev.type];
    if (!size) return null;
    // A mind map's frame is its stored root point plus the tree's offset, sized by the tree (unchanged here).
    const mind = Boolean(prev.mind && prev.mindLayout);
    const x = hasLayout ? layout.x + (mind ? prev.mindDx || 0 : 0) : prev.x;
    const y = hasLayout ? layout.y + (mind ? prev.mindDy || 0 : 0) : prev.y;
    const w = mind ? prev.w : layout.w ?? size.w;
    const h = mind ? prev.h : layout.h ?? size.h;
    const order = child[ORD] ?? index;
    const rev = outlineRev.get(prev.uid);
    let same = x === prev.x && y === prev.y && w === prev.w && h === prev.h && order === prev.order && (!rev || rev === prev.outlineRev);
    let ids = prev.members;
    if (members) {
      const next = members.map((m) => m.uid);
      if (next.length !== ids.length || next.some((id, i) => id !== ids[i])) { same = false; ids = next; }
    }
    if (same) return prev;
    return { ...prev, x, y, w, h, order, members: ids };
  }
  // Connections as buildBoard reads them, against the items already built.
  // SW5-B `prev` ({ node, items, edges }: the Connections block, items and connections of the board being patched): a
  // connection whose block is unchanged, whose ends are no connections (now or then), and whose ends are the same
  // cards or cards with the same ref (or the same missing end) is the same object as before: its label is not read
  // again. Every other connection is built and labelled as buildBoard builds it.
  function edgeFromNode(e, eplexus, items) {
    const n = normalizeEdge(eplexus);
    const a = items.get(n.from);
    const b = items.get(n.to);
    const kids = orderedKids(e);
    const why = readWhy(kids);
    return {
      uid: e[UID],
      string: e[STR] ?? "",
      ...n,
      label: "",
      why: why?.text || "",
      whyUid: why?.uid || "",
      whyKids: why ? (kids.find((c) => c[UID] === why.uid)?.[KIDS] || []).length : 0,
      valid: Boolean(a && b),
    };
  }
  const sameEnd = (now, was) => now === was || (Boolean(now) === Boolean(was) && (!now || semanticRef(now) === semanticRef(was)));
  function patchEdges(container, items, prev = null) {
    const edges = new Map();
    if (!container) return edges;
    let oldKids = null;
    if (prev && prev.node && prev.node !== container) {
      oldKids = new Map();
      for (const k of orderedKids(prev.node)) oldKids.set(k[UID], k);
    }
    let kept = null;
    for (const e of orderedKids(container)) {
      const euid = e[UID];
      const was = prev ? prev.edges.get(euid) : undefined;
      if (was) {
        const old = prev.node === container ? e : oldKids?.get(euid);
        if (old && (old === e || sameSubtree(e, old, false, true))) {
          edges.set(euid, was);
          (kept ??= new Map()).set(euid, e);
          continue;
        }
      }
      const eplexus = peekPlexus(e[PROPS]);
      if (eplexus?.type !== "edge") continue;
      edges.set(euid, edgeFromNode(e, eplexus, items));
    }
    if (kept) {
      for (const [euid, e] of kept) {
        const was = edges.get(euid);
        const { from, to } = was;
        if (!edges.has(from) && !edges.has(to) && !prev.edges.has(from) && !prev.edges.has(to)
          && sameEnd(items.get(from), prev.items.get(from)) && sameEnd(items.get(to), prev.items.get(to))) continue;
        edges.set(euid, edgeFromNode(e, peekPlexus(e[PROPS]), items));
        kept.delete(euid);
      }
    }
    for (const edge of edges.values()) {
      if (kept?.has(edge.uid)) continue;
      const a = items.get(edge.from);
      const b = items.get(edge.to);
      const aEdge = !a ? edges.get(edge.from) : null;
      const bEdge = !b ? edges.get(edge.to) : null;
      const aOk = Boolean(a) || (aEdge && edgeMayTarget(aEdge, edges));
      const bOk = Boolean(b) || (bEdge && edgeMayTarget(bEdge, edges));
      const oneEdge = Boolean(aEdge) !== Boolean(bEdge);
      edge.valid = Boolean(a && b) || (oneEdge && aOk && bOk);
      if ((aEdge && !edgeMayTarget(aEdge, edges)) || (bEdge && !edgeMayTarget(bEdge, edges))) {
        edge.valid = false;
        edge.level = "blocked";
      }
      const srcRef = edge.fromBlock ? `((${edge.fromBlock}))` : a ? semanticRef(a) : aEdge ? `((${edge.from}))` : "";
      const dstRef = edge.toBlock ? `((${edge.toBlock}))` : b ? semanticRef(b) : bEdge ? `((${edge.to}))` : "";
      edge.label = parseEdgeLabel(edge.string, srcRef, dstRef);
    }
    return edges;
  }
  // A publish whose tree differs from the last build only in items (made, deleted, edited, moved within their parent,
  // reordered; a section's header alone, WS7) and in connections: the unchanged items are kept, each changed one is
  // built alone, auto-placed siblings are placed again, and the connections are read again when an item came or went.
  // Anything else (a block moved to another parent, the board block or a container changed, a heading section or a
  // card turned section, a bound lane) builds the whole board. The result equals buildBoard(raw).
  function structuralPatch() {
    const snap = treeId;
    const top = builtTop;
    if (!snap || !top || !raw || !board || lanesBound || pendingPdfPages.size) return false;
    if (!sameSubtree(raw, snap, false, false)) return false;
    const boardKids = orderedKids(raw);
    let containerUid = null;
    let containerIndex = -1;
    let snapshotsUid = null;
    let regionsUid = null;
    let trailsUid = null;
    let pictureUid = null;
    for (let index = 0; index < boardKids.length; index += 1) {
      const child = boardKids[index];
      const marker = peekPlexus(child[PROPS])?.type;
      if (containerUid === null && marker === "edges") { containerUid = child[UID]; containerIndex = index; }
      if (snapshotsUid === null && marker === "snapshots") snapshotsUid = child[UID];
      if (regionsUid === null && marker === "regions") regionsUid = child[UID];
      if (trailsUid === null && marker === "trails") trailsUid = child[UID];
      if (pictureUid === null && marker === "picture") pictureUid = child[UID];
    }
    if (containerUid !== top.containerUid || snapshotsUid !== top.snapshotsUid || regionsUid !== top.regionsUid
      || trailsUid !== top.trailsUid || pictureUid !== top.pictureUid) return false;
    const oldKids = orderedKids(snap);
    const nowById = new Map();
    for (const k of boardKids) nowById.set(k[UID], k);
    const oldById = new Map();
    for (const k of oldKids) oldById.set(k[UID], k);
    for (const id of [snapshotsUid, regionsUid, trailsUid, pictureUid]) {
      if (id != null && !sameSubtree(nowById.get(id), oldById.get(id), false, true)) return false;
    }
    if (regionsUid == null) {
      const a = boardKids.find((c) => isContainerString(c[STR] ?? ""));
      const b = oldKids.find((c) => isContainerString(c[STR] ?? ""));
      if ((a?.[UID] ?? null) !== (b?.[UID] ?? null)) return false;
      if (a && !sameSubtree(a, b, false, true)) return false;
    }
    const items = new Map();
    const preorder = [];
    let rebuilt = 0;
    let membership = false;
    const container = (id) => id === containerUid || id === snapshotsUid || id === regionsUid || id === trailsUid || id === pictureUid;
    const sameBlock = notedSpeedFlags().patchListeners !== false;
    const walk = (kids, olds, parentUid, depth) => {
      // W1-2: the same blocks in the same order as at the last build: each old block is the child itself.
      let aligned = sameBlock && kids.length === olds.length;
      if (aligned) for (let i = 0; i < kids.length; i += 1) if (kids[i] !== olds[i]) { aligned = false; break; }
      const oldMap = new Map();
      if (!aligned) for (const k of olds) oldMap.set(k[UID], k);
      const seen = new Set();
      const siblings = [];
      let changed = false;
      let loose = false;
      for (const child of kids) {
        const cuid = child[UID];
        if (depth === 0 && container(cuid)) continue;
        if (!aligned) seen.add(cuid);
        const old = aligned ? child : oldMap.get(cuid);
        const prev = board.items.get(cuid);
        let item = null;
        if (prev) {
          if (!old || prev.parentUid !== parentUid || prev.depth !== depth) return null;
          if (prev.laneView !== undefined || prev.laneMark !== undefined) return null;
          if (prev.type === "section") {
            // WS7: a retitled, recoloured, folded or restyled section builds its header alone; its members are
            // walked as before, so the unchanged ones are kept.
            let head = prev;
            if (!sameSubtree(child, old, true, false)) {
              head = synthSection(child, parentUid, depth);
              if (!head || head.hasLayout !== prev.hasLayout) return null;
              changed = true;
              rebuilt += 1;
            }
            items.set(cuid, head);
            preorder.push(cuid);
            const members = walk(orderedKids(child), orderedKids(old), cuid, depth + 1);
            if (!members) return null;
            item = head === prev ? reuseItem(prev, child, siblings.length, members) : { ...head, members: members.map((m) => m.uid) };
            if (!item) return null;
            items.set(cuid, item);
          } else if (sameBlock && child === old && typeof child[ORD] === "number" && (!outlineRev.get(cuid) || outlineRev.get(cuid) === prev.outlineRev)) {
            // W1-2 (patchListeners): the very block the last build read (raw copies a block before it writes it), so the
            // item it made stands; reuseItem would read the same layout again and return it.
            item = prev;
            sameBlockHits += 1;
          } else if (sameSubtree(child, old, true, true)) {
            item = reuseItem(prev, child, siblings.length, null);
            if (!item) return null;
          } else {
            item = synthItem(child, parentUid, depth);
            if (item === false) return null;
            changed = true;
            if (!item) { membership = true; continue; }
            rebuilt += 1;
          }
          if (item !== prev && (item.x !== prev.x || item.y !== prev.y || item.w !== prev.w || item.h !== prev.h || item.order !== prev.order)) changed = true;
        } else {
          if (old && sameSubtree(child, old, true, true)) continue;
          if (peekPlexus(child[PROPS])?.type === "section") {
            // WS7: a new section, its header alone, then its blocks. A block that was an item anywhere else fails
            // in that walk (a move to another parent builds the whole board).
            item = synthSection(child, parentUid, depth);
            if (!item) return null;
            items.set(cuid, item);
            preorder.push(cuid);
            const members = walk(orderedKids(child), old ? orderedKids(old) : NO_KIDS, cuid, depth + 1);
            if (!members) return null;
            item = { ...item, members: members.map((m) => m.uid) };
            items.set(cuid, item);
          } else {
            item = synthItem(child, parentUid, depth);
            if (item === false) return null;
            if (!item) continue;
          }
          changed = true;
          membership = true;
          rebuilt += 1;
        }
        if (!item.hasLayout) loose = true;
        if (!items.has(cuid)) {
          items.set(cuid, item);
          preorder.push(cuid);
        }
        siblings.push(item);
      }
      for (const old of aligned ? NO_KIDS : olds) {
        const ouid = old[UID];
        if (seen.has(ouid) || !board.items.has(ouid)) continue;
        if (board.items.get(ouid).parentUid !== parentUid) continue;
        changed = true;
        membership = true;
      }
      // WS7: blocks with no stored place sit where buildBoard's autoPlace puts them, after the placed siblings.
      if (changed && loose) placeLoose(siblings, items);
      return siblings;
    };
    const rootItems = walk(boardKids, oldKids, uid, 0);
    if (!rootItems) return false;
    // The walk visits exactly the blocks buildBoard visits; an item it did not reach is no item now (deleted, gone
    // with its section, or moved into a card). A move to another parent failed above.
    if (items.size !== board.items.size) membership = true;
    else for (const id of board.items.keys()) if (!items.has(id)) { membership = true; break; }
    let edges;
    const now = containerUid != null ? nowById.get(containerUid) : null;
    const was = containerUid != null ? oldById.get(containerUid) : null;
    if (!membership && !rebuilt && (!now || sameSubtree(now, was, false, true))) {
      // SW5-B: the same connection objects (applyArrowCache copies one before it changes it).
      edges = new Map(board.edges);
    } else {
      edges = patchEdges(now, items, { node: was, items: board.items, edges: board.edges });
    }
    const sections = preorder.filter((u) => items.get(u).type === "section");
    const rest = preorder.filter((u) => items.get(u).type !== "section");
    sections.sort((a, b) => items.get(a).depth - items.get(b).depth);
    const order = [...sections, ...rest];
    board = {
      ...top,
      items,
      roots: rootItems.map((item) => item.uid),
      order,
      containerUid,
      containerIndex,
      childCount: boardKids.length,
      edges,
      // DC: a chute built alone, or a retitled target, reads its target again.
      chutes: resolveChutes(items, order),
    };
    return true;
  }

  // In-memory fitted sizes from the one-shot picture auto-fit (never written on their own, so no undo step is added)
  // and cards whose width the user explicitly resized in this session.
  const autoFittedSizes = new Map();
  const userResized = new Set();

  // The options every buildBoard here takes (the whole board, or one card built alone by structuralPatch).
  // X2-1: text of blocks a mind map node refers to, read once off the hot path (queueMindRefs). The model build only
  // peeks: this map, then what the host already holds; it never reads Roam.
  const mindRefText = new Map();
  const mindRefTried = new Set();
  let mindRefJob = null;
  const peekText = (id) => {
    let held;
    try { held = host.blockStringCached?.(id); } catch { held = undefined; }
    if (typeof held === "string") return held;
    const got = mindRefText.get(id);
    return typeof got === "string" ? got : null;
  };
  // Refs the last build could not size: read them in one background job, then build again once. A uid is tried once
  // per session, so a ref to a deleted block does not loop.
  const queueMindRefs = () => {
    if (!board || mindRefJob || destroyed) return;
    const want = [];
    for (const item of board.items.values()) {
      for (const id of item.mindMissing || []) if (!mindRefTried.has(id)) { mindRefTried.add(id); want.push(id); }
    }
    if (!want.length) return;
    mindRefJob = sharedBgBudget().run(() => {
      mindRefJob = null;
      if (destroyed) return true;
      let got = null;
      try { got = host.blockStrings?.(want) || null; } catch { got = null; }
      let found = false;
      for (const id of want) {
        const text = got?.get?.(id);
        if (typeof text === "string") { found = true; if (mindRefText.size < 2000) mindRefText.set(id, text); }
      }
      if (found) {
        skipLayoutOnce = true;
        publish();
      }
      return true;
    }, { timeout: 1500, label: "mind-refs" });
  };
  const boardOptions = () => ({
    peekText,
    resolve: (id) => {
      try {
        const text = host.blockString?.(id);
        return typeof text === "string" ? text : null;
      } catch {
        return null;
      }
    },
    propsOf: (id) => {
      if (propsCache.has(id)) return propsCache.get(id);
      const bag = host.blockProps(id);
      propsCache.set(id, bag);
      return bag;
    },
    knownHighlight: (id) => knownHighlights.has(id),
    plexusApi: globalThis.window?.RoamPlexus ?? globalThis.RoamPlexus ?? null,
    autoBoard: autoBoardOf,
    pdfOfPage: (title) => {
      const pending = pendingPdfPages.get(title) || null;
      const miss = notPdfPages.get(title);
      if (!pending && miss && Date.now() - miss < NOT_PDF_PAGE_MS) return null;
      let live = null;
      try { live = host.pdfOfPage?.(title) || null; } catch { live = null; }
      if (live) { pendingPdfPages.delete(title); notPdfPages.delete(title); return live; }
      if (!pending) notPdfPages.set(title, Date.now());
      return pending;
    },
  });

  const rebuild = () => {
    // The index stays: every write keeps it in step (raw tree helpers), and a tree from the host resets it (adoptRaw).
    const flags = notedSpeedFlags();
    const flagOn = flags.layoutPatch !== false;
    const structOn = flagOn && flags.fastStructuralPatch !== false;
    const skip = skipLayoutOnce;
    const wantPatch = flagOn && layoutArmed && !skip && pendingPdfPages.size === 0;
    const structFull = structFresh || pendingPdfPages.size > 0;
    skipLayoutOnce = false;
    structFresh = false;
    let patched = false;
    if (wantPatch) {
      layoutPatchHits += 1;
      if (treeId) patched = patchLayout();
    }
    if (!patched && structOn && !skip && !structFull && treeId && board) {
      let ok = false;
      try { ok = structuralPatch(); } catch (err) { console.error("[plexus session] structural patch", err); ok = false; }
      if (ok) {
        patched = true;
        structuralPatchHits += 1;
        treeId = captureTree(raw);
      }
    }
    if (!patched) {
      board = raw ? buildBoard(raw, boardOptions()) : null;
      builtTop = board ? { ...board } : null;
      // A board built without a fresh copy has none: a copy of an older tree must never be matched against it.
      treeId = flagOn && raw && board && (layoutArmed || !booted || structOn) ? captureTree(raw) : null;
    }
    // The board (and treeId) now share every block of raw: the next write copies its path again.
    owned = new WeakSet();
    builtFrom = raw;
    booted = true;
    annotateLanes(board);
    lanesBound = false;
    if (board) for (const item of board.items.values()) if (item.type === "section" && item.look === "lane" && item.laneAttr) { lanesBound = true; break; }
    if (board && outlineRev.size) {
      for (const [id, rev] of outlineRev) {
        const item = board.items.get(id);
        if (item && rev) item.outlineRev = rev;
      }
    }
    if (board) {
      const pointer = derivedFollow();
      if (pointer) {
        board.plexus = withFollow(board.plexus || {}, pointer);
        board.followDerived = true;
      }
    }
    if (board && virtualAllowed && autoEnhanceOn() && !board.enhanced && !board.native) {
      board.enhanced = true;
      board.virtual = true;
    }
    if (board && autoFittedSizes.size) {
      let cloned = null;
      for (const [id, sz] of autoFittedSizes) {
        const item = board.items.get(id);
        if (!item || item.type !== "card" || item.pinned || item.collapsed) continue;
        const stored = rawPlexus(id);
        if (Number.isFinite(stored?.w) || Number.isFinite(stored?.h)) continue;
        if (item.w === sz.w && item.h === sz.h) continue;
        if (!cloned) cloned = new Map(board.items);
        cloned.set(id, { ...item, w: sz.w, h: sz.h });
      }
      if (cloned) board = { ...board, items: cloned };
    }
    rects = board ? worldRects(board) : new Map();
    knownHighlights = new Set();
    if (board) for (const item of board.items.values()) if (item.kind === "highlight" && item.target?.uid) knownHighlights.add(item.target.uid);
    if (highlightWatchReady) syncHighlightWatches();
  };

  // Where a card that left this board still lives, and which outside arrows a nested card still has.
  // One pull per structural publish. A keystroke reuses the maps. An unverified board keeps the last maps
  // and never deletes an arrow because a pull has not happened.
  let homeCache = new Map();
  let outsideCache = new Map();
  let homeJson = "[]";
  let outsideJson = "[]";
  let arrowReady = false;
  let arrowHeld = false;
  let inPublish = false;
  const cacheJson = (map) => {
    const rows = [];
    for (const [id, value] of map) rows.push([id, value]);
    rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return JSON.stringify(rows);
  };
  // SW5-B: a connection may be the same object in the last emitted board (the patch keeps unchanged ones), so one
  // whose homes change is copied (in a copied map), never written in place.
  const applyArrowCache = (target) => {
    if (!target?.edges) return;
    let next = null;
    for (const [id, edge] of target.edges) {
      const from = homeCache.get(edge.from);
      const to = homeCache.get(edge.to);
      const fromOk = from ? edge.homeFrom === from : !Object.prototype.hasOwnProperty.call(edge, "homeFrom");
      const toOk = to ? edge.homeTo === to : !Object.prototype.hasOwnProperty.call(edge, "homeTo");
      if (fromOk && toOk) continue;
      const copy = { ...edge };
      if (from) copy.homeFrom = from;
      else delete copy.homeFrom;
      if (to) copy.homeTo = to;
      else delete copy.homeTo;
      if (!next) next = new Map(target.edges);
      next.set(id, copy);
    }
    if (next) target.edges = next;
    target.outsides = outsideCache;
  };
  // A card this board already holds (just moved into a board card) answers from that tree. Roam's pull
  // still has the old parent until the write lands. The board's own parents are not in the tree.
  const localHomeNode = (id) => {
    if (!id || id === uid) return null;
    const hit = ix().get(id);
    if (!hit?.node || hit.node === raw) return null;
    const parents = [];
    let cur = hit.parent;
    while (cur?.[UID]) {
      const grand = [];
      let walk = ix().get(cur[UID])?.parent;
      while (walk?.[UID]) { grand.push({ ":db/id": grand.length + 1 }); walk = ix().get(walk[UID])?.parent; }
      parents.push({
        ":block/uid": cur[UID],
        ":block/string": cur[STR] ?? "",
        ":block/props": cur[PROPS],
        ":block/parents": grand,
      });
      cur = ix().get(cur[UID])?.parent;
    }
    return { ":block/uid": id, ":block/string": hit.node[STR] ?? "", ":block/parents": parents };
  };
  const refreshArrowCache = (target) => {
    const pullMany = (pattern, ids) => {
      let remote = [];
      try { remote = host.pullMany?.(pattern, ids) || []; } catch { remote = []; }
      if (!Array.isArray(remote)) remote = [];
      if (pattern !== HOME_PULL) return remote;
      const list = ids || [];
      if (!list.length) return remote;
      const merged = [];
      const used = new Set();
      for (const id of list) {
        const local = localHomeNode(id);
        if (local) { merged.push(local); used.add(id); continue; }
        const far = remote.find((node) => (node?.[":block/uid"] ?? node?.uid) === id);
        if (far) { merged.push(far); used.add(id); }
      }
      for (const node of remote) {
        const id = node?.[":block/uid"] ?? node?.uid;
        if (id && !used.has(id)) merged.push(node);
      }
      return merged.length ? merged : remote;
    };
    const readTitle = (id) => {
      try { return host.blockString?.(id); } catch { return null; }
    };
    const homes = resolveArrowHomes(target, pullMany, readTitle);
    const outsides = resolveOutsideArrows(target, pullMany, readTitle);
    const nextHome = cacheJson(homes);
    const nextOut = cacheJson(outsides);
    let changed = false;
    if (nextHome !== homeJson) { homeCache = homes; homeJson = nextHome; changed = true; }
    if (nextOut !== outsideJson) { outsideCache = outsides; outsideJson = nextOut; changed = true; }
    return changed;
  };
  const touchOutsides = (diff, prevBoard, nextBoard) => {
    const next = nextBoard?.outsides;
    const prevOut = prevBoard?.outsides;
    if (!next && !prevOut) return;
    const seen = new Set();
    if (next) {
      for (const [id, list] of next) {
        seen.add(id);
        if (JSON.stringify(prevOut?.get(id) ?? null) !== JSON.stringify(list)) diff.dirty.add(id);
      }
    }
    if (prevOut) for (const id of prevOut.keys()) if (!seen.has(id)) diff.dirty.add(id);
  };
  const primeArrows = () => {
    if (!board || arrowReady || host.boardUnverified?.(uid) === true) return;
    refreshArrowCache(board);
    applyArrowCache(board);
    arrowReady = true;
  };
  rebuild();
  primeArrows();
  emitted = board;
  queueMindRefs();

  let allLinks = [];
  let visibleLinks = [];
  let covered = new Set();
  let linkFingerprint = "";
  // Margin notes BE: highlight uid -> [clipping card uids], from what the board's clipping view has read (setLinkMarks).
  let linkMarks = new Map();
  let linkMarksKey = "";
  let linkRefs = linkRefKey(board);
  const initialMode = typeof settings?.get === "function" ? settings.get("graph-links") : settings?.["graph-links"];
  let linkMode = LINK_MODES.includes(initialMode) ? initialMode : "all";
  const setting = (name, fallback) => {
    const v = typeof settings?.get === "function" ? settings.get(name) : settings?.[name];
    return v == null || v === "" ? fallback : v;
  };
  const flag = (name, fallback) => {
    const v = setting(name, fallback);
    return v === true || v === "true" ? true : v === false || v === "false" ? false : fallback;
  };
  const sizeSetting = (name, fallback) => {
    const n = Number(setting(name, fallback));
    return Number.isFinite(n) && n >= 40 ? n : fallback;
  };
  const collapseOutline = () => (typeof settings?.get === "function" ? settings.get("collapse-outline") : settings?.["collapse-outline"]) !== false;

  // ---- raw tree helpers (optimistic model) ----
  const rawNode = (id) => (id === uid ? raw : ix().get(id)?.node ?? null);
  // New children go before Connections, snapshots, or a regions container so those stay last.
  const insertOrder = (parentUid) => {
    const node = raw ? rawNode(parentUid) : null;
    if (!node) return "last";
    const at = kidsOf(node).findIndex((k) => {
      const type = readPlexus(k[PROPS])?.type;
      if (type === "edges" || type === "snapshots" || type === "regions" || type === "trails" || type === SHEET_TYPE) return true;
      return isContainerString(k[":block/string"] ?? k.string ?? "");
    });
    return at >= 0 ? at : "last";
  };
  // WS7: copy-on-write. A block the board (or treeId) may share is never written in place: a write copies the blocks
  // on the path from the board root down to the block it changes, with their children arrays, and every other subtree
  // stays the same object in raw and in treeId. Objects made since the last build are in `owned` and are written in
  // place, so a transaction of many writes copies each path once. The index follows each copy, so no write walks the
  // whole tree. Nothing outside this section writes a block of raw.
  const ownCopy = (node) => {
    const copy = { ...node };
    owned.add(copy);
    return copy;
  };
  // The children array of a writable block, itself writable.
  const ownKids = (node) => {
    const kids = node[KIDS];
    if (Array.isArray(kids) && owned.has(kids)) return kids;
    const next = Array.isArray(kids) ? kids.slice() : [];
    owned.add(next);
    node[KIDS] = next;
    return next;
  };
  // `copy` took the place of `old` under `parent`: its entry, and its children's parent.
  const reindex = (copy, parent, old) => {
    if (!rix) return;
    rix.set(copy[UID], { node: copy, parent });
    const kids = copy[KIDS];
    if (!Array.isArray(kids)) return;
    for (const k of kids) {
      const hit = k ? rix.get(k[UID]) : null;
      if (hit && hit.node === k && hit.parent === old) rix.set(k[UID], { node: k, parent: copy });
    }
  };
  const indexSubtree = (node, parent) => {
    if (!rix || !node) return;
    rix.set(node[UID], { node, parent });
    for (const k of node[KIDS] ?? []) indexSubtree(k, node);
  };
  const unindex = (node) => {
    if (!rix || !node) return;
    const hit = rix.get(node[UID]);
    if (hit && hit.node === node) rix.delete(node[UID]);
    for (const k of node[KIDS] ?? []) unindex(k);
  };
  // The block `id` of raw, writable: null when raw does not hold it.
  function rawWrite(id) {
    if (!raw) return null;
    const idx = ix();
    if (id === uid) {
      if (!owned.has(raw)) {
        const old = raw;
        raw = ownCopy(old);
        reindex(raw, null, old);
      }
      return raw;
    }
    const hit = idx.get(id);
    if (!hit) return null;
    const chain = [];
    let cur = hit.node;
    for (let guard = idx.size + 1; cur && cur !== raw && guard > 0; guard -= 1) {
      chain.push(cur);
      cur = idx.get(cur[UID])?.parent ?? null;
    }
    if (cur !== raw) return null;
    let parent = rawWrite(uid);
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      let node = chain[i];
      if (!owned.has(node)) {
        const kids = ownKids(parent);
        const at = kids.indexOf(node);
        if (at < 0) return null;
        const copy = ownCopy(node);
        kids[at] = copy;
        reindex(copy, parent, node);
        node = copy;
      }
      parent = node;
    }
    return parent;
  }
  // attach() on a writable parent: siblings whose order changes are copied first. Returns the block as placed.
  function rawAttach(parent, node, order) {
    const kids = kidsOf(parent);
    if (order === "first") kids.unshift(node);
    else if (order === "last" || typeof order !== "number") kids.push(node);
    else kids.splice(Math.max(0, Math.min(order, kids.length)), 0, node);
    let placed = node;
    for (let i = 0; i < kids.length; i += 1) {
      let k = kids[i];
      if (k[ORD] === i) continue;
      if (!owned.has(k)) {
        const copy = ownCopy(k);
        kids[i] = copy;
        if (k === node) placed = copy;
        else reindex(copy, parent, k);
        k = copy;
      }
      k[ORD] = i;
    }
    owned.add(kids);
    parent[KIDS] = kids;
    reindex(placed, parent, node);
    return placed;
  }
  // detach() for raw: the block leaves its parent's children (siblings keep their order numbers) and is returned.
  function rawDetach(id) {
    const hit = ix().get(id);
    if (!hit?.parent) return null;
    const parent = rawWrite(hit.parent === raw ? uid : hit.parent[UID]);
    if (!parent) return null;
    const node = rix.get(id)?.node ?? hit.node;
    const kids = ownKids(parent);
    const at = kids.indexOf(node);
    if (at >= 0) kids.splice(at, 1);
    rix.set(id, { node, parent: null });
    return node;
  }
  const rawInsert = (parentUid, node, order) => {
    const parent = rawWrite(parentUid);
    if (!parent) return;
    const placed = rawAttach(parent, node, order);
    for (const k of placed[KIDS] ?? []) indexSubtree(k, placed);
  };
  const rawMove = (id, parentUid, order) => {
    const node = rawDetach(id);
    if (!node) return;
    const parent = rawWrite(parentUid);
    if (parent) rawAttach(parent, node, order);
    else unindex(node);
  };
  const rawDelete = (id) => { unindex(rawDetach(id)); };
  const rawProps = (id, plexus) => {
    const node = rawWrite(id);
    if (node) node[PROPS] = mergePropsForWrite(node[PROPS], plexus);
  };
  const rawString = (id, string) => {
    const node = rawWrite(id);
    if (node) node[STR] = string;
  };
  const rawOpen = (id, open) => {
    const node = rawWrite(id);
    if (node) node[OPEN] = open;
  };

  // An edge that was on the board and then vanished takes the edges that used it as an
  // end with it. The first open has nothing to compare, so a dangling arrow stays put
  // until a later reconcile sees the target disappear. Ordinary missing cards are not edges.
  // P9: while the board shows a stored model nobody has read again (host.boardUnverified), the vanished edges are only
  // noted; once the background read lands they are judged again against the fresh board.
  let heldGone = null;
  function queueDependentDrops(prev, next) {
    if (!prev?.edges || !next?.edges) return;
    const gone = [];
    for (const id of prev.edges.keys()) if (!next.edges.has(id)) gone.push(id);
    if (!gone.length) return;
    if (host.boardUnverified?.(uid) === true) {
      if (!heldGone) {
        heldGone = new Set();
        host.onBoardVerified?.(uid, () => {
          const ids = heldGone ? [...heldGone] : [];
          heldGone = null;
          if (destroyed || !board || !ids.length) return;
          dropDependentsOf(ids.filter((id) => !board.edges.has(id)));
        });
      }
      for (const id of gone) heldGone.add(id);
      return;
    }
    dropDependentsOf(gone);
  }
  function dropDependentsOf(gone) {
    if (dropQueued || !board?.edges || !gone.length) return;
    const next = board;
    const victims = [];
    for (const edge of next.edges.values()) {
      if (gone.includes(edge.from) || gone.includes(edge.to)) victims.push(edge.uid);
    }
    if (!victims.length) return;
    dropQueued = true;
    const lost = new Set(gone);
    queueMicrotask(() => {
      dropQueued = false;
      if (destroyed || !board) return;
      // A short published list is not proof of a delete: ask Roam. An edge that still exists there was lost by a read,
      // so its dependents stay, and the board is read again in full.
      let unconfirmed = false;
      for (const id of [...lost]) {
        if (host.blockExists?.(id) === true) { lost.delete(id); unconfirmed = true; }
      }
      const still = victims.filter((id) => {
        const edge = board.edges.get(id);
        return edge && (lost.has(edge.from) || lost.has(edge.to));
      });
      if (!still.length) {
        if (unconfirmed) repull();
        return;
      }
      const dropped = txn((t) => {
        for (const id of still) if (board.edges.has(id)) t.del(id);
      });
      if (unconfirmed) dropped.then(() => repull());
    });
  }

  // diffBoards with one shortcut (speed flag fastStructuralPatch): an item or connection a patch kept is the same object
  // in both boards, and an object always equals itself, so it is passed without stringifying it.
  // SW5-B: equal JSON text (key order included) without writing the text: sameJsonText(a, b) of before.
  const sameJsonText = (a, b) => sameJsonValue(a, b, false, null);
  // An item's body (everything but its content) as JSON text, the same way.
  const sameItemBody = (a, b) => a === b || sameJsonValue(a, b, false, "content");
  function diffQuick(prev, next) {
    if (!prev || !next) return diffBoards(prev, next);
    let structural = prev.containerUid !== next.containerUid
      || prev.items.size !== next.items.size
      || prev.edges.size !== next.edges.size
      || !sameJsonText(prev.roots, next.roots)
      || !sameJsonText(prev.order, next.order)
      || !sameJsonText(prev.views, next.views)
      || !sameJsonText(prev.trails || [], next.trails || []);
    const dirty = new Set();
    if (prev.string !== next.string || !sameJsonText(prev.plexus, next.plexus)) dirty.add(next.uid);
    for (const [id, item] of next.items) {
      const old = prev.items.get(id);
      if (old === item) continue;
      if (!old) { structural = true; dirty.add(id); continue; }
      if (old.parentUid !== item.parentUid || !sameJsonText(old.members, item.members)) structural = true;
      if (old.string !== item.string || old.kind !== item.kind || old.parentUid !== item.parentUid || old.order !== item.order || !sameItemBody(old, item)) dirty.add(id);
    }
    for (const [id, edge] of next.edges) {
      const old = prev.edges.get(id);
      if (old === edge) continue;
      if (!old) { structural = true; dirty.add(id); continue; }
      if (!sameJsonText(old, edge)) dirty.add(id);
    }
    return { structural, dirty };
  }

  // W1-1 (speed flag burstPublish): a commit rebuilds the model at once (a read of the board right after a write sees
  // it) but tells the listeners later, once for a burst: at the end of the task, or, when a fan-out already ran since
  // the last frame, in the next frame. A read through the session object, an undo, idle() and destroy flush it first.
  let fanoutDue = false;
  let fanoutMicro = false;
  let fanoutFrame = null;
  let frameWarm = false;
  let frameWarmHandle = null;
  let fanouts = 0;
  // Without frames (a test runtime, a worker) every burst is told at the end of its task.
  const hasFrames = () => typeof globalThis.requestAnimationFrame === "function";
  // A hidden tab runs no frames: a frame wait also ends after FANOUT_LATE_MS.
  const FANOUT_LATE_MS = 100;
  let fanoutLate = null;
  const dropFanout = () => {
    fanoutDue = false;
    if (fanoutFrame != null) { globalThis.cancelAnimationFrame?.(fanoutFrame); fanoutFrame = null; }
    if (fanoutLate != null) { clearTimeout(fanoutLate); fanoutLate = null; }
  };
  // The listeners heard a board in this frame: the next fan-out of a burst waits for the next frame.
  const coolFrame = () => {
    if (frameWarmHandle == null) return;
    const h = frameWarmHandle;
    frameWarmHandle = null;
    frameWarm = false;
    globalThis.cancelAnimationFrame?.(h.raf);
    clearTimeout(h.late);
  };
  const warmFrame = () => {
    if (!hasFrames()) return;
    frameWarm = true;
    if (frameWarmHandle != null) return;
    const h = {};
    frameWarmHandle = h;
    h.raf = globalThis.requestAnimationFrame(() => { if (frameWarmHandle === h) coolFrame(); });
    h.late = setTimeout(() => { if (frameWarmHandle === h) coolFrame(); }, FANOUT_LATE_MS);
    h.late?.unref?.();
  };
  const flushFanout = () => {
    if (!fanoutDue || inPublish || destroyed) return;
    dropFanout();
    if (!board) return;
    inPublish = true;
    try { fanout(); } finally { inPublish = false; }
  };
  const armFanout = () => {
    if (frameWarm && hasFrames()) {
      if (fanoutFrame == null) {
        fanoutFrame = globalThis.requestAnimationFrame(() => { fanoutFrame = null; flushFanout(); });
        fanoutLate = setTimeout(() => { fanoutLate = null; flushFanout(); }, FANOUT_LATE_MS);
        fanoutLate?.unref?.();
      }
      return;
    }
    if (fanoutMicro) return;
    fanoutMicro = true;
    queueMicrotask(() => { fanoutMicro = false; flushFanout(); });
  };
  // commit(): the model now, the listeners for the burst.
  const publishSoon = () => {
    if (notedSpeedFlags().burstPublish === false) return publish();
    if (inPublish) return null;
    inPublish = true;
    try {
      rebuild();
      if (!board) { dropFanout(); return null; }
      applyArrowCache(board);
    } finally {
      inPublish = false;
    }
    fanoutDue = true;
    armFanout();
    return null;
  };

  const publish = () => {
    if (inPublish) return null;
    inPublish = true;
    try {
      dropFanout();
      rebuild();
      if (!board) return null;
      return fanout();
    } finally {
      inPublish = false;
    }
  };
  // The listeners' half of a publish: the diff against the board they last heard, then links, drops and mind refs.
  const fanout = () => {
    fanouts += 1;
    warmFrame();
    applyArrowCache(board);
    const prev = emitted;
    const diffOf = notedSpeedFlags().fastStructuralPatch !== false ? diffQuick : diffBoards;
    let diff = diffOf(prev, board);
    if (host.boardUnverified?.(uid) === true) {
      if (!arrowHeld) {
        arrowHeld = true;
        try {
          host.onBoardVerified?.(uid, () => {
            arrowHeld = false;
            arrowReady = false;
            // Fresh reads behind every card: the whole board is built again, never patched.
            skipLayoutOnce = true;
            if (!destroyed) publish();
          });
        } catch { /* listener */ }
      }
    } else if (diff.structural || !arrowReady) {
      if (refreshArrowCache(board)) {
        applyArrowCache(board);
        diff = diffOf(prev, board);
      }
      arrowReady = true;
    }
    touchOutsides(diff, prev, board);
    emitted = board;
    if (diff.structural || diff.dirty.size) emit("change", diff);
    recomputeLinks(false);
    // W1-3 (patchListeners): the cards' refs only move with a card that came, went or changed its target.
    if (notedSpeedFlags().patchListeners === false || refsMayMove(diff, prev, board)) {
      linkKeyReads += 1;
      const nextRefs = linkRefKey(board);
      if (nextRefs !== linkRefs) {
        linkRefs = nextRefs;
        linkRefreshes += 1;
        refreshLinks({ edit: true, delta: onlySelfCardsCame(diff, prev, board) });
      }
    }
    queueDependentDrops(prev, board);
    queueMindRefs();
    return diff;
  };

  // The board block itself vanished (deleted, or undone away): tell the owner once so it can pop out.
  let gone = false;
  const markGone = () => {
    if (gone || destroyed) return;
    gone = true;
    disposeHighlightWatches();
    emit("gone", { uid });
  };
  // `patch` (undo, redo; speed flag fastStructuralPatch): the read shares every unchanged block with raw, and the
  // publish patches only what the undo changed (structuralPatch still builds the whole board when it must). Without it
  // (failures, external refresh) the whole board is built again from the read.
  const repull = ({ patch = false } = {}) => {
    if (destroyed) return;
    const fresh = host.pullBoard(uid, { light: true });
    if (!fresh) { markGone(); return; }
    // A watch snapshot still waiting for its frame was taken before this read: applied after it, it would put back
    // what an undo just took away (the cards of an undone Place all came back until Roam's next echo).
    latest = null;
    if (patch && raw && board && notedSpeedFlags().fastStructuralPatch !== false) {
      const merged = mergeIncoming(fresh, raw, null, mergeMemo);
      if (merged === raw && builtFrom === raw && emitted === board && !skipLayoutOnce && pendingPdfPages.size === 0) return;
      if (merged !== raw) adoptRaw(merged);
      propsCache.clear();
      publish();
      return;
    }
    adoptRaw(clone(fresh));
    propsCache.clear();
    structFresh = true;
    publish();
  };

  // ---- echo rebase ----
  // WS11: `incoming` may share blocks with raw and treeId (mergeIncoming). `fresh` holds the blocks and children arrays
  // made for it, which are written in place; any other block is copied first, with the path above it (null: every block
  // of `incoming` is its own). Returns the tree to adopt: `incoming`, or a copy of its root.
  function rebase(incoming, fresh = null) {
    const tracked = ledger.tracked();
    if (!tracked.length) return incoming;
    const ours = ix();
    const inc = indexTree(incoming);
    const incUid = incoming[UID];
    let root = incoming;
    const mine = (x) => !fresh || fresh.has(x);
    const copyNode = (node) => {
      const copy = { ...node };
      fresh?.add(copy);
      return copy;
    };
    const writableKids = (node) => {
      const kids = node[KIDS];
      if (Array.isArray(kids) && mine(kids)) return kids;
      const next = Array.isArray(kids) ? kids.slice() : [];
      fresh?.add(next);
      node[KIDS] = next;
      return next;
    };
    const relink = (copy, parent, old) => {
      inc.set(copy[UID], { node: copy, parent });
      const kids = copy[KIDS];
      if (!Array.isArray(kids)) return;
      for (const k of kids) {
        const hit = k ? inc.get(k[UID]) : null;
        if (hit && hit.node === k && hit.parent === old) inc.set(k[UID], { node: k, parent: copy });
      }
    };
    // The block `id` of the incoming tree, writable; null when it is not in that tree.
    const writable = (id) => {
      if (id === incUid) {
        if (!mine(root)) {
          const old = root;
          root = copyNode(old);
          relink(root, null, old);
        }
        return root;
      }
      const hit = inc.get(id);
      if (!hit) return null;
      const chain = [];
      let cur = hit.node;
      for (let guard = inc.size + 1; cur && cur !== root && guard > 0; guard -= 1) {
        chain.push(cur);
        cur = inc.get(cur[UID])?.parent ?? null;
      }
      if (cur !== root) return null;
      let parent = writable(incUid);
      for (let i = chain.length - 1; i >= 0; i -= 1) {
        let node = chain[i];
        if (!mine(node)) {
          const kids = writableKids(parent);
          const at = kids.indexOf(node);
          if (at < 0) return null;
          const copy = copyNode(node);
          kids[at] = copy;
          relink(copy, parent, node);
          node = copy;
        }
        parent = node;
      }
      return parent;
    };
    // The block leaves its parent's children in the incoming tree (the parent made writable first).
    const detachInc = (id) => {
      const hit = inc.get(id);
      if (!hit?.parent) return null;
      const parent = writable(hit.parent[UID]);
      if (!parent) return null;
      const node = inc.get(id)?.node ?? hit.node;
      const kids = writableKids(parent);
      const at = kids.indexOf(node);
      if (at >= 0) kids.splice(at, 1);
      return { node, parent };
    };
    for (const [id, field] of tracked) {
      if (field === "parent") {
        const mineHit = ours.get(id);
        const theirs = inc.get(id);
        const myParent = mineHit?.parent?.[UID] ?? "";
        const theirParent = theirs?.parent?.[UID] ?? "";
        if (ledger.accept(id, "parent", theirParent)) continue;
        if (myParent === theirParent) continue;
        if (!mineHit) {
          detachInc(id);
          inc.delete(id);
        } else if (!theirs) {
          if (myParent !== incUid && !inc.get(myParent)) continue;
          const target = writable(myParent);
          if (!target) continue;
          const node = { ...mineHit.node, [KIDS]: [] };
          fresh?.add(node);
          fresh?.add(node[KIDS]);
          writableKids(target).push(node);
          inc.set(id, { node, parent: target });
        } else {
          if (myParent !== incUid && !inc.get(myParent)) continue;
          const left = detachInc(id);
          const target = writable(myParent);
          if (!target) continue;
          let node = left ? left.node : inc.get(id).node;
          if (!mine(node)) {
            const old = node;
            node = copyNode(old);
            relink(node, target, old);
          }
          node[ORD] = mineHit.node[ORD];
          writableKids(target).push(node);
          inc.set(id, { node, parent: target });
        }
      } else if (field === "props") {
        const theirs = inc.get(id);
        const mineHit = ours.get(id);
        if (!theirs) continue;
        const theirPlexus = readPlexus(theirs.node[PROPS]);
        if (ledger.accept(id, "props", stable(theirPlexus))) continue;
        if (!mineHit) continue;
        const myPlexus = readPlexus(mineHit.node[PROPS]);
        const next = mergePropsForWrite(theirs.node[PROPS], myPlexus);
        if (sameJson(next, theirs.node[PROPS] ?? null)) continue;
        const node = writable(id);
        if (node) node[PROPS] = next;
      } else if (field === "string") {
        const theirs = inc.get(id);
        const mineHit = ours.get(id);
        if (!theirs) continue;
        if (ledger.accept(id, "string", theirs.node[STR] ?? "")) continue;
        if (mineHit) {
          const next = mineHit.node[STR] ?? "";
          if ((theirs.node[STR] ?? "") === next && Object.prototype.hasOwnProperty.call(theirs.node, STR)) continue;
          const node = writable(id);
          if (node) node[STR] = next;
        }
      }
    }
    return root;
  }

  // WS11: an echo equal to raw. The ledger takes each tracked value as rebase would; true when rebase would write
  // nothing (raw already holds every pending value), so the echo needs no rebuild at all.
  function settleExactEcho() {
    const tracked = ledger.tracked();
    if (!tracked.length) return true;
    const idx = ix();
    // Nothing is accepted unless every entry passes: a failed check falls through to rebase, which accepts them.
    for (const [id, field] of tracked) {
      const node = idx.get(id)?.node;
      if (!node) continue;
      // A rewrite that only drops the colons of pulled keys changes nothing a reader sees (readPlexus, plainKeys).
      if (field === "props" && !sameJson(mergePropsForWrite(node[PROPS], readPlexus(node[PROPS])), plainKeys(node[PROPS] ?? {}))) return false;
      if (field === "string" && !Object.prototype.hasOwnProperty.call(node, STR)) return false;
    }
    for (const [id, field] of tracked) {
      const hit = idx.get(id);
      if (field === "parent") ledger.accept(id, "parent", hit?.parent?.[UID] ?? "");
      else if (!hit) continue;
      else if (field === "props") ledger.accept(id, "props", stable(readPlexus(hit.node[PROPS])));
      else if (field === "string") ledger.accept(id, "string", hit.node[STR] ?? "");
    }
    return true;
  }

  // ---- watch ----
  // Uids whose string may change while this card is open: the card, its outline, and a block it cites.
  const editingScope = (root, id) => {
    const allowed = new Set([id]);
    const item = board?.items.get(id);
    if (!item) return allowed;
    const node = findChild(root, id);
    if (node) {
      const walk = (n) => {
        const nid = n?.[UID];
        if (nid) allowed.add(nid);
        for (const child of kidsOf(n)) walk(child);
      };
      walk(node);
    }
    if (item.target?.uid) allowed.add(item.target.uid);
    return allowed;
  };
  const ownerOf = (root, id) => {
    let found = null;
    const walk = (node, itemUid) => {
      if (!node || found) return;
      const nid = node[UID];
      const next = nid && board?.items.has(nid) ? nid : itemUid;
      if (nid === id) { found = next; return; }
      for (const child of kidsOf(node)) walk(child, next);
    };
    walk(root, null);
    return found;
  };
  // The watch already delivered the new string. Patch that item and skip buildBoard.
  const typingFlush = (prev, next, id) => {
    if (!board || !prev || !next || !id) return null;
    const state = { hit: false };
    if (!sameTree(prev, next, editingScope(prev, id), state, new Set()) || !state.hit) return null;
    const owner = board.items.has(id) ? id : ownerOf(next, id);
    const item = owner ? board.items.get(owner) : null;
    if (!item) return { dirty: null };
    const node = ix().get(item.uid)?.node;
    if (!node) return null;
    for (const [iid, it] of board.items) {
      if (iid === item.uid) continue;
      const other = ix().get(iid)?.node;
      if (other && (other[STR] ?? "") !== it.string) return null;
    }
    const nextString = node[STR] ?? "";
    const own = nextString !== item.string;
    if (own && !canPatchString(item, nextString)) return null;
    if (own) writeItemString(item, nextString);
    let dirty = own;
    if (item.type !== "section") {
      const kids = kidsOf(node);
      if (contentSig(item.content) !== contentSig(kids)) dirty = true;
      item.content = kids;
    }
    return { dirty: dirty ? item.uid : null };
  };
  // Active holders want the board watch. A detached holder pauses without release,
  // so the session stays alive and the pull watch drops when nobody is showing it.
  let holders = 1;
  let pausedHolds = 0;
  let latest = null;
  let scheduled = false;
  const flush = () => {
    scheduled = false;
    if (destroyed || pausedHolds >= holders || !latest) return;
    // The host's tree is copied: the split watch keeps its seeds and patches strings in place, and rebase writes the
    // copy. Our own writes never touch it after that (copy-on-write).
    // WS11 (speed flag fastStructuralPatch): only what differs from raw is copied; the rest stays raw's blocks, so
    // rebase copies before it writes one, and the patch below passes them on identity.
    const share = raw && notedSpeedFlags().fastStructuralPatch !== false;
    const fresh = share ? new WeakSet() : null;
    const incoming = share ? mergeIncoming(latest, raw, fresh, mergeMemo) : clone(latest);
    latest = null;
    const prev = raw;
    // Roam echoed exactly what the board shows (our own write coming back): settle the ledger, nothing to build. A
    // forced read (highlight colours, skipLayoutOnce) still publishes.
    if (incoming === raw && builtFrom === raw && emitted === board && board && !skipLayoutOnce && pendingPdfPages.size === 0
      && settleExactEcho()) {
      echoSkips += 1;
      return;
    }
    const next = rebase(incoming, fresh);
    if (next !== raw) adoptRaw(next);
    const typed = editingUid ? typingFlush(prev, raw, editingUid) : null;
    if (typed) {
      if (typed.dirty) {
        noteLocalEdit();
        emit("change", { structural: false, dirty: new Set([typed.dirty]) });
        if (!queue.pending) host.invalidateUndo?.();
      }
      return;
    }
    const diff = publish();
    // Our own writes and their echoes are already in the optimistic model: a change that still shows up once the
    // queue is idle is someone else's edit, so the host's grouped undo log no longer maps onto Roam's stack (the host
    // ignores the call inside its own echo window).
    if (diff && (diff.structural || diff.dirty.size) && !queue.pending) host.invalidateUndo?.();
  };
  const onBoard = (after) => {
    if (destroyed || pausedHolds >= holders) return;
    if (!after || !after[UID]) {
      if (!host.pullBoard(uid, { light: true })) markGone();
      return;
    }
    latest = after;
    if (!scheduled) { scheduled = true; schedule(flush); }
  };
  let boardWatch = () => {};
  let boardWatchOn = false;
  let resumeRetry = null;
  let highlightParked = false;
  let highlightHoldTimer = null;
  // Paused through a host handle that keeps its watches registered (big boards): no remove/add per park.
  let boardWatchHeld = false;
  if (raw && typeof host.watchBoard === "function") {
    boardWatch = host.watchBoard(uid, onBoard);
    boardWatchOn = true;
  }
  let editStringOff = () => {};
  if (typeof host.followEditString === "function") {
    try {
      const off = host.followEditString(uid, (itemUid, string) => {
        if (destroyed || !board || itemUid !== editingUid) return;
        const item = board.items.get(itemUid);
        if (!item || !canPatchString(item, string)) return;
        if (item.string === string) return;
        writeItemString(item, string);
        rawString(itemUid, string);
        noteLocalEdit();
        emit("change", { structural: false, dirty: new Set([itemUid]) });
      });
      if (typeof off === "function") editStringOff = off;
    } catch { /* host */ }
  }

  function dropBoardWatch() {
    if (!boardWatchOn) return;
    boardWatchOn = false;
    boardWatchHeld = false;
    try { boardWatch(); } catch { /* already dropped */ }
    boardWatch = () => {};
    disposeHighlightWatches();
    latest = null;
  }

  // One pull. An unchanged tree does not publish, so the view is not rebuilt.
  function catchUpBoard() {
    if (destroyed || pausedHolds >= holders) return;
    let fresh = null;
    try { fresh = host.pullBoard?.(uid, { light: true, deferRefs: true }); } catch { return; }
    if (!fresh || !fresh[UID]) {
      markGone();
      return;
    }
    let unchanged = false;
    try { unchanged = stable(fresh) === stable(raw); } catch { unchanged = false; }
    if (unchanged) return;
    latest = fresh;
    if (!scheduled) {
      scheduled = true;
      flush();
    }
  }

  function syncBoardWatch(catchUp) {
    if (destroyed) return;
    const want = holders > pausedHolds && Boolean(raw);
    if (want && boardWatchOn && boardWatchHeld) {
      // The host publishes once if the board changed while held.
      try {
        boardWatch.resume();
      } catch {
        // Roam refused the rebuild of an expired hold: still held, try again shortly.
        if (resumeRetry == null) {
          resumeRetry = setTimeout(() => { resumeRetry = null; syncBoardWatch(false); }, RESUME_RETRY_MS);
          try { resumeRetry.unref?.(); } catch { /* a browser timer has no unref */ }
        }
        return;
      }
      boardWatchHeld = false;
      // A tree that arrived in the frame before the park was kept by the skipped flush; the host will not re-send it.
      if (latest && !scheduled) { scheduled = true; schedule(flush); }
      if (highlightHoldTimer != null) { clearTimeout(highlightHoldTimer); highlightHoldTimer = null; }
      // Highlight watches went when the hold ended: rebuild them, and read their colours once.
      const hadHighlights = highlightParked;
      highlightParked = false;
      try { syncHighlightWatches(); } catch { /* highlights follow the board watch */ }
      if (hadHighlights) highlightDirty = true;
      if (highlightDirty && !highlightScheduled) { highlightScheduled = true; schedule(flushHighlights); }
    } else if (want && !boardWatchOn) {
      if (typeof host.watchBoard !== "function") return;
      boardWatch = host.watchBoard(uid, onBoard);
      boardWatchOn = true;
      try { syncHighlightWatches(); } catch { /* highlights follow the board watch */ }
      if (catchUp) catchUpBoard();
    } else if (!want && boardWatchOn && !boardWatchHeld) {
      if (typeof boardWatch.pause === "function") {
        boardWatch.pause();
        boardWatchHeld = true;
        // Each highlight watch is re-pulled on every Roam transaction: they stay as long as the host holds the
        // board's own watches (a quick return costs no watch calls), not for the whole park.
        if (highlightHoldTimer == null) {
          highlightHoldTimer = setTimeout(() => {
            highlightHoldTimer = null;
            if (destroyed || !boardWatchHeld) return;
            highlightParked = highlightParked || highlightWatches.size > 0;
            disposeHighlightWatches();
          }, HIGHLIGHT_HOLD_MS);
          try { highlightHoldTimer.unref?.(); } catch { /* a browser timer has no unref */ }
        }
      } else dropBoardWatch();
    }
  }

  // The colour tag lives on the highlight block, which is not a child of the board. One watch per target.
  // A watch only marks the board dirty; one pull per flush however many highlights changed.
  let highlightDirty = false;
  let highlightScheduled = false;
  const flushHighlights = () => {
    highlightScheduled = false;
    if (destroyed || pausedHolds >= holders || !highlightDirty) return;
    highlightDirty = false;
    propsCache.clear();
    skipLayoutOnce = true;
    onBoard(host.pullBoard(uid, { light: true }));
  };
  syncHighlightWatches = () => {
    resumeLanes();
    const live = new Set();
    if (board && !destroyed) {
      for (const item of board.items.values()) {
        if (item.kind !== "highlight") continue;
        const id = item.target?.uid;
        if (typeof id !== "string" || id === "" || live.has(id)) continue;
        // The board pull already joined this ref, so the one board watch covers its colour.
        if (typeof host.coversBlock === "function" && host.coversBlock(id)) continue;
        // Past the cap a highlight colour refreshes when the board is next pulled.
        if (live.size >= HIGHLIGHT_WATCH_CAP) break;
        live.add(id);
        if (highlightWatches.has(id) || typeof host.watchBlock !== "function") continue;
        highlightWatches.set(id, () => {});
        let off = () => {};
        try {
          const ret = host.watchBlock(id, () => {
            if (destroyed) return;
            highlightDirty = true;
            if (!highlightScheduled) { highlightScheduled = true; schedule(flushHighlights); }
          });
          if (typeof ret === "function") off = ret;
        } catch {
          highlightWatches.delete(id);
          continue;
        }
        if (destroyed || gone) {
          highlightWatches.delete(id);
          try { off(); } catch { /* board already gone */ }
          continue;
        }
        highlightWatches.set(id, off);
      }
    }
    for (const id of [...highlightWatches.keys()]) {
      if (!live.has(id)) disposeHighlightWatch(id);
    }
  };
  highlightWatchReady = true;
  syncHighlightWatches();

  // ---- write pipeline ----
  const fieldsOf = (op) => {
    if (op.op === "create") {
      const out = [["parent", op.parent]];
      if (op.props?.plexus !== undefined) out.push(["props", stable(op.props.plexus)]);
      return out;
    }
    if (op.op === "move") return [["parent", op.parent]];
    if (op.op === "delete") return [["parent", ""]];
    if (op.op === "props") return [["props", stable(op.plexus)]];
    if (op.op === "string") return [["string", op.string]];
    return [];
  };
  const settleOp = (op) => { for (const [f] of fieldsOf(op)) ledger.settle(op.uid, f); };

  async function runOp(op) {
    switch (op.op) {
      case "create":
        await host.createBlock({ parentUid: op.parent, order: op.order, uid: op.uid, string: op.string, props: op.props, open: op.open, heading: op.heading, textAlign: op.textAlign, user: op.user });
        break;
      case "move": await host.moveBlock(op.uid, op.parent, op.order, op.user); break;
      case "delete": await host.deleteBlock(op.uid, op.user); break;
      case "props": await host.updateProps(op.uid, op.plexus, op.user); break;
      case "string": await host.updateString(op.uid, op.string, op.user); break;
      case "open": await host.setOpen(op.uid, op.open, op.user); break;
      case "page": await host.createPage({ uid: op.uid, title: op.title, user: op.user }); break;
      default: break;
    }
  }

  async function runOpWithRetry(op) {
    let last = null;
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
      setSyncState(attempt === 0 ? "writing" : "retrying");
      try {
        await runOp(op);
        return;
      } catch (err) {
        last = err;
      }
    }
    throw last;
  }

  // F10. A long write list pauses between batches while Roam's sync dot says it is saving, at most SYNC_HOLD_CAP_MS
  // in all for one transaction (never when the dot is missing or the browser is offline). Only a commit holds; an
  // undo, a redo and a migration never wait. While it waits the host's undo group is closed (`suspend`): the batches
  // are separate native groups, so another session's writes cannot join this one and a foreign edit still
  // invalidates the log. A custom undo entry cannot be split, so its group stays open.
  const holder = syncHold || (typeof document === "undefined" ? null : createSyncHold());
  async function execute(list, { hold = false, suspend = false } = {}) {
    let i = 0;
    let budget = SYNC_HOLD_CAP_MS;
    try {
      for (; i < list.length; i++) {
        if (hold && holder && budget > 0 && i > 0 && i % SYNC_HOLD_BATCH === 0 && list.length > SYNC_HOLD_BATCH) {
          let held = false;
          let resume = null;
          try {
            const out = await holder.wait({
              capMs: budget,
              abort: () => destroyed,
              keepGuard: true,
              onHold: () => { held = true; setSyncState("held"); if (suspend) resume = host.suspendGroup?.() ?? null; },
            });
            if (out && Number.isFinite(out.waited)) budget -= out.waited;
          } catch { /* a failed look fails open */ }
          if (resume) resume();
          if (held) setSyncState("writing");
        }
        if (list[i].op === "keep") {
          // Past the chunk size these writes would straddle two native chunks: start a fresh one before them.
          const open = host.groupWrites?.() ?? 0;
          if (suspend && open > 0 && open + list[i].n > MAX_GROUP_WRITES) host.suspendGroup?.()?.();
          continue;
        }
        await runOpWithRetry(list[i]);
        settleOp(list[i]);
      }
      if (list.length) setSyncState("idle");
    } catch (err) {
      for (let j = i; j < list.length; j++) settleOp(list[j]);
      throw err;
    } finally {
      holder?.release?.();
    }
  }

  function coalesce(ops) {
    const out = [];
    const creates = new Map();
    const props = new Map();
    const strings = new Map();
    for (const op of ops) {
      if (op.op === "create") { out.push(op); creates.set(op.uid, op); continue; }
      if (op.op === "props") {
        const c = creates.get(op.uid);
        if (c) { c.props = mergePropsForWrite(c.props, op.plexus); continue; }
        const prev = props.get(op.uid);
        if (prev) { prev.plexus = op.plexus; continue; }
        const next = { ...op };
        props.set(op.uid, next);
        out.push(next);
        continue;
      }
      if (op.op === "string") {
        const c = creates.get(op.uid);
        if (c) { c.string = op.string; continue; }
        const prev = strings.get(op.uid);
        if (prev) { prev.string = op.string; continue; }
        const next = { ...op };
        strings.set(op.uid, next);
        out.push(next);
        continue;
      }
      out.push(op);
    }
    return out;
  }

  function handleFailure(err) {
    console.error("[plexus session] write failed", err);
    ledger.clear();
    setSyncState("failed");
    emit("toast", { message: "Couldn't save changes to Roam. Reloaded the board from the graph." });
    repull();
  }

  // One user operation is one Roam undo step: the host groups the writes of a transaction.
  const grouped = (fn, opts) => (host.group ? host.group(fn, opts) : fn());

  // A virtual board is stamped with the board marker by its first write, in the same group as that write.
  // The props op merges into any props op the transaction already holds for the board (coalesce keeps the last one).
  // Folds the outline once, like Enhance, when the collapse setting is on.
  function stampBoard(ops) {
    if (!board?.virtual) return;
    const held = ops.filter((op) => op.op === "props" && op.uid === uid);
    if (held.length) {
      const last = held[held.length - 1];
      if (last.plexus?.native === true) return; // Restore native is the user choosing native: no stamp
      last.plexus = withBoardMarker(last.plexus, true);
      rawProps(uid, last.plexus);
    } else {
      const plexus = withBoardMarker(rawPlexus(uid), true);
      ops.unshift({ op: "props", uid, plexus });
      rawProps(uid, plexus);
    }
    if (collapseOutline() && raw?.[OPEN] !== false) {
      ops.push({ op: "open", uid, open: false });
      rawOpen(uid, false);
    }
  }

  // For writes that do not go through txn: the stamp ops (empty unless the board is virtual), already in the model.
  function stampList() {
    const ops = [];
    stampBoard(ops);
    if (!ops.length) return ops;
    for (const op of ops) for (const [f, v] of fieldsOf(op)) ledger.expect(op.uid, f, v);
    publish();
    return ops;
  }

  const stampedRun = (list, fn) => queue.run(() => grouped(async () => {
    await execute(list);
    return fn();
  }));

  // F12. True when `n` planned writes may go to Roam: under the confirm line always, under the refuse line when
  // the user says yes. A no shows one toast. The caller drops the change (a transaction repulls the board).
  const askBulk = (n) => {
    if (typeof confirmBulk === "function") return confirmBulk(n) === true;
    const ask = globalThis.confirm;
    if (typeof ask !== "function") return true;
    try { return ask(`This change writes ${n} blocks to Roam at once. Roam syncs them one by one and can stall on thousands. Continue?`) === true; } catch { return false; }
  };
  function bulkAllowed(n) {
    if (!(n > BULK_CONFIRM_WRITES)) return true;
    if (n > BULK_REFUSE_WRITES) {
      emit("toast", { message: `Plexus refused ${n} writes in one change: too many for Roam's sync. Split it into smaller steps.` });
      return false;
    }
    let ok = false;
    try { ok = askBulk(n); } catch { ok = false; }
    if (!ok) emit("toast", { message: `Cancelled ${n} writes.` });
    return ok;
  }

  // Cards created in this session without an explicit stored size (w/h): eligible for a one-shot
  // auto-fit once their lone picture finishes loading, until moved, resized, fitted, or deleted.
  const autoSizePending = new Map();

  // The AI user a synchronous asUser(...) block is acting for (PXD-5). commit() reads it before any await, so every
  // op of that transaction carries it; undo and redo run the plain list and stay the human's.
  let actingUser = null;
  // The most writes one asUser(...) transaction may make (one undo step); null is unlimited.
  let actingLimit = null;

  function commit(ops, result, custom = null) {
    if (!ops.length) return Promise.resolve(result);
    const user = actingUser;
    const limit = actingLimit;
    stampBoard(ops);
    const list = coalesce(ops);
    const runList = user ? list.map((op) => (op.op === "keep" ? op : { ...op, user })) : list;
    const writes = list.filter((op) => op.op !== "keep").length;
    if (limit && writes > limit) {
      repull();
      return Promise.reject(new Error(`This change needs ${writes} writes, but one undo step holds ${limit}. Split it into smaller calls.`));
    }
    if (!bulkAllowed(writes)) {
      // The optimistic model already holds the change: read the board back from Roam.
      repull();
      return Promise.resolve(undefined);
    }
    const createdInTxn = new Set();
    for (const op of list) {
      if (op.op === "create") {
        const p = op.props?.plexus;
        if ((!p?.type || p.type === "card") && !Number.isFinite(p?.w) && !Number.isFinite(p?.h)) {
          createdInTxn.add(op.uid);
        }
      }
    }
    for (const op of list) {
      if (op.op === "delete") {
        autoSizePending.delete(op.uid);
      } else if (op.op === "string") {
        autoFittedSizes.delete(op.uid);
      } else if (!createdInTxn.has(op.uid) && autoSizePending.has(op.uid)) {
        if (op.op === "move") {
          autoSizePending.delete(op.uid);
        } else if (op.op === "props") {
          const prev = autoSizePending.get(op.uid);
          const p = op.plexus;
          if (Number.isFinite(p?.w) || Number.isFinite(p?.h)
            || (Number.isFinite(p?.x) && p.x !== prev.x)
            || (Number.isFinite(p?.y) && p.y !== prev.y)) {
            autoSizePending.delete(op.uid);
          }
        }
      }
    }
    for (const id of createdInTxn) {
      const stored = rawPlexus(id);
      if (Number.isFinite(stored?.w) || Number.isFinite(stored?.h)) continue;
      const parent = ix().get(id)?.parent?.[UID] || uid;
      autoSizePending.set(id, { parent, x: stored?.x, y: stored?.y });
    }
    for (const op of list) for (const [f, v] of fieldsOf(op)) ledger.expect(op.uid, f, v);
    publishSoon();
    const touchedInks = [];
    for (const op of list) {
      if (op.op !== "create" && op.op !== "props" && op.op !== "move") continue;
      const it = board?.items.get(op.uid);
      if (it?.ink) touchedInks.push(op.uid);
      else if (it?.type === "section") {
        for (const d of descendantsOf(board, op.uid)) {
          if (board.items.get(d)?.ink) touchedInks.push(d);
        }
      }
    }
    // A drag's inverse is installed only past the native chunk size. Smaller moves stay native so one Cmd+Z still
    // walks them with data.undo(). Fold and the other callers pass no `when` and stay one custom entry at any size.
    const active = custom && typeof custom.undo === "function" && typeof custom.redo === "function"
      && (custom.when !== "over-native-limit" || writes > MAX_GROUP_WRITES) ? custom : null;
    if (active) active.forward = list;
    const groupOpts = !active && custom?.fold
      ? { label: custom.label || "", fold: true, ...(custom.foldMark != null ? { foldMark: custom.foldMark } : {}) }
      : undefined;
    return queue.run(async () => {
      const out = await grouped(async () => {
        if (active) host.setCustomUndo?.(active);
        try {
          // A custom entry cannot be suspended: closing the chunk here would push the inverse before the later writes.
          return await execute(runList, { hold: true, suspend: !active });
        } catch (err) {
          // The inverse covers the whole list, but only part of it ran: close as a native chunk of what did.
          if (active) host.setCustomUndo?.(null);
          throw err;
        }
      }, groupOpts);
      if (touchedInks.length) {
        const mark = host.undoMark?.() || 0;
        if (mark) for (const id of touchedInks) inkUndoMarks.set(id, mark);
      }
      return out;
    // A tool call (asUser with a limit) gets the failure: an agent must not read a reverted change as done.
    }).then(() => result, (err) => { handleFailure(err); if (limit) throw err; return result; });
  }

  // Last undo mark that created, moved, resized, or recolored each ink item, for scoped snapshot folding.
  const inkUndoMarks = new Map();

  // Writes an ink block's snapshot string inside the serialized write queue.
  // When `fold: true`, folds only into `foldMark` (or the ink's own last undo mark) via `host.foldWrite` so it never
  // folds into an unrelated later action and keeps >45-card custom-undo moves as a single Cmd+Z.
  function writeInkSnapshot(id, next, { fold = false, foldMark = null } = {}) {
    if (!board || destroyed || gone) return Promise.resolve(false);
    return queue.run(async () => {
      if (!board || destroyed || gone) return false;
      const item = board.items.get(id);
      if (!item?.ink || isBoardLocked(board) || isItemLocked(item, board)) return false;
      if (fold && item.pinned) return false;
      const node = rawNode(id);
      if (!node || !readPlexus(node[PROPS])?.ink) return false;
      // Recheck the live graph right before writing: an undo, delete, or inkToDrawing may have already modified or
      // removed the block in Roam before repull updates `board.items`.
      if (typeof host.blockExists === "function" && host.blockExists(id) === false) return false;
      if (typeof host.blockProps === "function") {
        try {
          const live = host.blockProps(id);
          if (live === null || (live && !readPlexus(live.props)?.ink)) return false;
        } catch { /* host without blockProps */ }
      }
      const prev = typeof node[STR] === "string" ? node[STR] : item.string;
      if (prev === next) return true;

      const applyModel = (str) => {
        rawString(id, str);
        const it = board?.items.get(id);
        if (it) writeItemString(it, str);
        ledger.expect(id, "string", str);
        publishSoon();
      };
      const doWrite = async () => {
        await execute([{ op: "string", uid: id, string: next }], { hold: true, suspend: false });
      };

      if (fold) {
        const targetMark = foldMark != null ? foldMark : (inkUndoMarks.get(id) ?? null);
        if (typeof host.foldWrite === "function") {
          const folded = await host.foldWrite(doWrite, {
            foldMark: targetMark,
            label: "ink-snapshot",
            undo: async () => { await execute([{ op: "string", uid: id, string: prev }]); },
            redo: async () => { await execute([{ op: "string", uid: id, string: next }]); },
          });
          if (!folded) return false;
          applyModel(next);
          return true;
        }
        await grouped(doWrite, { label: "ink-snapshot", fold: true, ...(targetMark != null ? { foldMark: targetMark } : {}) });
        applyModel(next);
        return true;
      }

      await grouped(doWrite, "ink-snapshot");
      applyModel(next);
      return true;
    }).catch((err) => { handleFailure(err); return false; });
  }

  // R6 M1-d/e: one undo entry for an insert that may pass Roam's native chunk (an upload pick, a calendar). Small
  // inserts stay native. wrap(t) records the plexus of each block a fit rewrites before its first write; undo deletes
  // the new blocks, puts those props back, then deletes the pages the insert created once they are empty.
  function insertUndo() {
    const made = [];
    const pages = [];
    const before = new Map();
    const custom = {
      // Q3: an insert that made pages always takes this entry. Roam's own undo of a page create deletes the page with
      // whatever was added to it since (a highlight on a new PDF's page), and a small upload stays under the native chunk.
      get when() { return pages.length ? "always" : "over-native-limit"; },
      forward: [],
      async undo() {
        const ops = [...made].reverse().map((id) => ({ op: "delete", uid: id }));
        for (const [id, plexus] of before) if (!made.includes(id)) ops.push({ op: "props", uid: id, plexus });
        await execute(ops);
        // R3-2: a page goes only once it is empty. Roam can apply the block deletes after execute resolves, so a page
        // that still holds only this insert's blocks is looked at again; any other block (a highlight made on the
        // PDF since) keeps the page, now and for good.
        const ours = new Set(made);
        for (const { uid: pageUid, title } of pages) {
          for (let tries = 0; tries < 15; tries += 1) {
            const page = title ? host.pullPage?.(title) : null;
            if (!page || page[UID] !== pageUid) break;
            const kids = page[KIDS] || [];
            if (!kids.length) {
              try { await host.deletePage?.(pageUid); } catch { /* left for the user */ }
              break;
            }
            if (kids.some((k) => !ours.has(k?.[UID]))) break;
            await new Promise((resolve) => setTimeout(resolve, 200));
          }
        }
      },
      async redo() {
        const ops = custom.forward.filter((op) => op.op !== "page" || host.pageExists?.(op.title) !== true);
        await execute(ops);
      },
    };
    const wrap = (t) => {
      const create = t.create.bind(t);
      const props = t.props.bind(t);
      const page = typeof t.page === "function" ? t.page.bind(t) : null;
      t.create = (spec) => { const id = create(spec); made.push(id); return id; };
      t.props = (id, plexus) => { if (!before.has(id) && rawNode(id)) before.set(id, clone(rawPlexus(id))); props(id, plexus); };
      if (page) t.page = (spec) => { const id = page(spec); if (id) pages.push({ uid: id, title: spec?.title }); return id; };
    };
    return { custom, wrap };
  }

  // R3-1: one undo entry for a change that creates, moves and deletes blocks and may pass Roam's native chunk (Turn into
  // sub-board, Move into new board). wrap(t) records, before each write, what that write is about to change. Undo plays
  // the inverses in reverse order, so each recorded sibling index is right again when it is used (a deleted block comes
  // back as its whole subtree, same uids), then puts back the first props and string of every block still there.
  // Only moves between parents are recorded exactly; these transactions do not reorder blocks inside one parent.
  function structUndo() {
    const steps = [];
    const made = new Set();
    const dropped = new Set();
    const propsBefore = new Map();
    const stringBefore = new Map();
    const placeOf = (id) => {
      const hit = ix().get(id);
      if (!hit?.parent) return null;
      return { parent: hit.parent[UID] || uid, order: kidsOf(hit.parent).indexOf(hit.node) };
    };
    const treeOps = (node, parent, order, out) => {
      const id = node[UID];
      if (made.has(id)) return out;
      out.push({ op: "create", uid: id, parent, order, string: node[STR] ?? "", props: node[PROPS] ? plainKeys(clone(node[PROPS])) : undefined, open: node[OPEN] });
      kidsOf(node).forEach((k, i) => treeOps(k, id, i, out));
      return out;
    };
    const madeUnder = (node) => {
      if (made.has(node[UID])) dropped.add(node[UID]);
      for (const k of kidsOf(node)) madeUnder(k);
    };
    const custom = {
      when: "over-native-limit",
      forward: [],
      async undo() {
        const ops = [];
        for (const s of [...steps].reverse()) {
          if (s.op === "tree") ops.push(...s.ops);
          else if (s.op !== "delete" || !dropped.has(s.uid)) ops.push(s);
        }
        for (const [id, plexus] of propsBefore) ops.push({ op: "props", uid: id, plexus });
        for (const [id, string] of stringBefore) ops.push({ op: "string", uid: id, string });
        await execute(ops);
      },
      async redo() { await execute(custom.forward); },
    };
    const wrap = (t) => {
      const create = t.create.bind(t);
      const move = t.move.bind(t);
      const del = t.del.bind(t);
      const props = t.props.bind(t);
      const string = t.string.bind(t);
      t.create = (spec) => {
        const id = create(spec);
        made.add(id);
        steps.push({ op: "delete", uid: id });
        return id;
      };
      t.move = (id, parent, order) => {
        if (!made.has(id)) {
          const at = placeOf(id);
          if (at) steps.push({ op: "move", uid: id, parent: at.parent, order: at.order });
        }
        move(id, parent, order);
      };
      t.del = (id) => {
        const hit = ix().get(id);
        if (hit?.node) {
          madeUnder(hit.node);
          const at = placeOf(id);
          if (at && !made.has(id)) steps.push({ op: "tree", ops: treeOps(hit.node, at.parent, at.order, []) });
        }
        del(id);
      };
      t.props = (id, plexus) => {
        if (!made.has(id) && !propsBefore.has(id) && rawNode(id)) propsBefore.set(id, clone(readPlexus(rawNode(id)[PROPS])));
        props(id, plexus);
      };
      t.string = (id, s) => {
        if (!made.has(id) && !stringBefore.has(id) && rawNode(id)) stringBefore.set(id, rawNode(id)[STR] ?? "");
        string(id, s);
      };
    };
    return { custom, wrap };
  }

  // Custom undo for a drag or resize that may pass the native chunk size (see commit()). wrap(t) records the pre-write
  // state of every block the transaction moves or rewrites; track.undo takes the hooks' inverse ops.
  function dragUndo() {
    // Pre-drag parent, sibling order, and plexus for every block this drag writes, including a section fit
    // and the members it rebases. Captured on the first write, before that write changes the block.
    const before = new Map();
    const remember = (id) => {
      if (before.has(id)) return;
      const node = rawNode(id);
      if (!node) return;
      const hit = ix().get(id);
      before.set(id, { parent: hit?.parent?.[UID] || uid, order: node[ORD], plexus: clone(rawPlexus(id)) });
    };
    const track = { undo: [] };
    const custom = {
      when: "over-native-limit",
      async undo() {
        const moves = [];
        const propsOps = [];
        // R4: the inverse of what this drag wrote, not a diff against the model now. A late echo can put a
        // card back at its old parent in the model while Roam still has it in the new one (QA5 CSrDqKK2R).
        const wroteMove = new Set();
        const wroteProps = new Set();
        for (const op of custom.forward || []) {
          if (op.op === "move") wroteMove.add(op.uid);
          else if (op.op === "props") wroteProps.add(op.uid);
        }
        for (const [id, prev] of before) {
          const parentNow = ix().get(id)?.parent?.[UID] || uid;
          if (wroteMove.has(id) || prev.parent !== parentNow) moves.push({ op: "move", uid: id, parent: prev.parent, order: prev.order });
          if (wroteProps.has(id) || stable(rawPlexus(id)) !== stable(prev.plexus)) propsOps.push({ op: "props", uid: id, plexus: prev.plexus });
        }
        // Low original order first, per parent, so each card lands in the hole it left. Props come after the
        // move: stored x/y are relative to the parent the card is going back to.
        moves.sort((a, b) => (a.parent < b.parent ? -1 : a.parent > b.parent ? 1 : (a.order ?? 0) - (b.order ?? 0)));
        await execute([...moves, ...propsOps, ...[...track.undo].reverse()]);
      },
      async redo() { await execute(custom.forward); },
    };
    const wrap = (t) => {
      const move = t.move.bind(t);
      const props = t.props.bind(t);
      t.move = (id, parent, order) => { remember(id); move(id, parent, order); };
      t.props = (id, plexus) => { remember(id); props(id, plexus); };
    };
    return { remember, track, custom, wrap };
  }

  // E3: a new note, block or text card (not a sticky) is marked automatic in the write that creates it, so its height
  // follows its text both ways. A card created with a mark (a copy of a fixed card) keeps it. Containers stay bare.
  function markAutoHeight(plexus, string) {
    if (!plexus || typeof plexus !== "object" || Object.prototype.hasOwnProperty.call(plexus, "fixedH")) return plexus;
    if (plexus.mind) return plexus;
    const type = plexus.type ?? "card";
    const auto = type === "text" ? plexus.look !== "sticky" && !isShape(plexus.shape)
      : type === "card" && ["note", "block"].includes(classifyString(string).kind);
    return auto ? { ...plexus, fixedH: false } : plexus;
  }

  function txn(fn, custom = null) {
    layoutArmed = false;
    if (!board || destroyed || gone) return Promise.resolve(undefined);
    const ops = [];
    const t = {
      create({ parent, uid: id, string = "", plexus, open, order }) {
        plexus = markAutoHeight(plexus, string);
        const newUid = id ?? host.generateUid();
        const ord = order ?? insertOrder(parent);
        const node = { [UID]: newUid, [STR]: string, [ORD]: 0, [KIDS]: [] };
        if (plexus) node[PROPS] = { plexus: plainKeys(plexus) };
        if (open !== undefined) node[OPEN] = open;
        owned.add(node);
        owned.add(node[KIDS]);
        rawInsert(parent, node, ord);
        ops.push({ op: "create", uid: newUid, parent, order: ord, string, props: plexus ? { plexus } : undefined, open });
        return newUid;
      },
      move(id, parent, order = "last") {
        rawMove(id, parent, order);
        ops.push({ op: "move", uid: id, parent, order });
      },
      del(id) {
        rawDelete(id);
        ops.push({ op: "delete", uid: id });
      },
      props(id, plexus) {
        rawProps(id, plexus);
        ops.push({ op: "props", uid: id, plexus });
      },
      // The writes fn makes land in one native undo chunk (a fit and the pushes it makes, PXD-23).
      together(fn) {
        const at = ops.length;
        fn();
        if (ops.length > at) ops.splice(at, 0, { op: "keep", n: ops.length - at });
      },
      string(id, string) {
        rawString(id, string);
        ops.push({ op: "string", uid: id, string });
      },
      open(id, value) {
        if (!rawNode(id)) return;
        const next = value !== false;
        rawOpen(id, next);
        ops.push({ op: "open", uid: id, open: next });
      },
      // A page outside the board. Nothing in the board tree changes.
      page({ uid: id, title }) {
        const newUid = id ?? host.generateUid();
        ops.push({ op: "page", uid: newUid, title });
        return newUid;
      },
      sync: rebuild,
    };
    const result = fn(t);
    return commit(ops, result, custom);
  }

  // ---- layout helpers ----
  const rawPlexus = (id) => {
    const base = readPlexus(rawNode(id)?.[PROPS]) ?? {};
    const pointer = id === uid ? derivedFollow() : null;
    return pointer ? withFollow(base, pointer) : base;
  };

  // Stored x/y means a previous enhance already laid this board out. Auto-placed memory coords do not count.
  function hasStoredLayout() {
    for (const item of board.items.values()) {
      const stored = readPlexus(rawNode(item.uid)?.[PROPS]);
      if (stored && Number.isFinite(stored.x) && Number.isFinite(stored.y)) return true;
    }
    return false;
  }

  function itemPlexus(id, patch) {
    const item = board.items.get(id);
    const base = rawPlexus(id);
    // S1-b: a mind map's rect is the frame around its tree, but what is stored is the root's top-left and no size.
    // Every write of a rect (drag, align, tidy, fit) goes through here, so the frame offset is taken back out once.
    if (item?.mind && patch && !(Object.prototype.hasOwnProperty.call(patch, "mind") && !patch.mind)) {
      patch = { ...patch };
      if (Number.isFinite(patch.x)) patch.x = round1(patch.x - (item.mindDx || 0));
      if (Number.isFinite(patch.y)) patch.y = round1(patch.y - (item.mindDy || 0));
      delete patch.w;
      delete patch.h;
      delete patch.fixedH;
    }
    const merged = { ...base, type: item?.type ?? base.type, ...patch };
    const known = serializeItemLayout(merged);
    return { ...unknownKeys(base, ITEM_KEYS), ...known };
  }

  function edgePlexus(id, patch) {
    const base = rawPlexus(id);
    const merged = { ...normalizeEdge(base), ...patch };
    return { ...unknownKeys(base, EDGE_KEYS), ...serializeEdge(merged) };
  }

  const isLoneImageItem = (item) => Boolean(
    item && item.type === "card"
    && (item.kind === "image" || (item.kind === "block" && !item.kids && isLoneImageString(item.string, readBlock)))
  );

  // E3: the cards whose height follows their text (grow and shrink on edit exit) unless a hand-set height fixes it.
  // Stickies keep their own size rules and never carry the mark.
  // A shape keeps the size it was placed or drawn at (Q2): it grows for text that does not fit but never shrinks.
  const autoHeightItem = (item) => Boolean(
    item && !item.tableUid && !isLoneImageItem(item)
    && ((item.type === "text" && item.look !== "sticky" && !isShape(item.shape)) || (item.type === "card" && (item.kind === "note" || item.kind === "block")))
  );

  const clampSize = (type, w, h, item = null) => ({
    w: Math.max(isLoneImageItem(item) ? IMAGE_CARD_MIN_W : (MIN_SIZES[type]?.w ?? 1), w),
    h: Math.max(MIN_SIZES[type]?.h ?? 1, h),
  });

  // A section never goes below its members: keeps the frame's origin and grows the size to their padded far edges.
  const sectionFloor = (id, size) => {
    const item = board.items.get(id);
    const own = rects.get(id);
    if (item?.type !== "section" || !own || !item.members.length) return size;
    const b = boundsOf(item.members.map((m) => rects.get(m)).filter(Boolean));
    if (!b) return size;
    return { w: Math.max(size.w, b.x + b.w + FIT_PAD - own.x), h: Math.max(size.h, b.y + b.h + FIT_PAD - own.y) };
  };

  function ensureContainer(t) {
    if (board.containerUid) return board.containerUid;
    const existing = kidsOf(raw).find((k) => readPlexus(k[PROPS])?.type === "edges");
    if (existing) return existing[UID];
    return t.create({ parent: uid, order: "last", string: "Connections", plexus: { type: "edges" }, open: false });
  }

  // The region block under the card's source image (a ((ref)) card writes under the referenced image).
  // Returns its uid, or null after a toast when the card is not an image or the image is read-only.
  function writeImageRegion(t, item, frac, label, regionUid, poly) {
    const read = (id) => {
      try { return host.blockString?.(id); } catch { return null; }
    };
    const source = imageSourceOf(item, read);
    if (!source.ok) {
      emit("toast", { message: source.reason === "unread" ? "That image is on a page you can't edit." : "That card is not an image." });
      return null;
    }
    if (source.viaRef && typeof host.canEdit === "function") {
      let writable = true;
      try { writable = host.canEdit(source.uid) !== false; } catch { writable = false; }
      if (!writable) {
        emit("toast", { message: "That image is on a page you can't edit." });
        return null;
      }
    }
    const found = regionsContainerOf(item, source);
    const caption = regionCaption(label, found.count);
    const string = Array.isArray(poly) && poly.length >= 3
      ? imagePolyString(source.uid, poly, caption)
      : imageRegionString(source.uid, frac, caption);
    if (!string) return null;
    const parent = found.container || t.create({
      parent: source.uid,
      order: "last",
      string: CONTAINER_STRING,
      plexus: { type: "regions" },
      open: false,
    });
    return t.create({ parent, uid: regionUid, order: "last", string });
  }

  const REGION_REF_QUERY = "[:find ?ref :in $ ?u :where [?b :block/uid ?u] [?r :block/refs ?b] [?r :block/uid ?ref]]";

  function readBlock(id) {
    try { return host.blockString?.(id) || ""; } catch { return ""; }
  }

  // An image region we wrote (k=img) or a Roam Plexus image region (k=imgpoly / k=imgrect).
  // A pin is not one of these.
  function imageRegionBlock(id) {
    const region = parseRegion(readBlock(id));
    if (!region || region.error || !region.drawingUid) return null;
    if (region.kind === "img" && region.supported) return region;
    if (region.kind === "imgpoly" || region.kind === "imgrect") return region;
    return null;
  }

  // A child with any text keeps the region. A failed read keeps it too.
  function regionHasNotes(id) {
    let kids = null;
    try { kids = host.pullTree?.(id, 1, 40); } catch { return true; }
    if (!Array.isArray(kids)) return true;
    return kids.some((kid) => String(kid?.string ?? "").trim() !== "");
  }

  // null means the query failed: the caller keeps the region. Edge uids in `ignore` do not count.
  function foreignRefs(id, ignore) {
    if (typeof host.q !== "function") return null;
    let rows = null;
    try { rows = host.q(REGION_REF_QUERY, id); } catch { return null; }
    if (!Array.isArray(rows)) return null;
    const out = [];
    for (const row of rows) {
      const ref = Array.isArray(row) ? row[0] : row;
      if (typeof ref !== "string" || !ref || ref === id || ignore.has(ref)) continue;
      out.push(ref);
    }
    return out;
  }

  function containerHolding(regionUid, drawingUid) {
    let nodes = [];
    try { nodes = host.pullTree?.(drawingUid, 2, 80) || []; } catch { nodes = []; }
    if (!Array.isArray(nodes)) return null;
    for (const node of nodes) {
      if (!isContainerString(node?.string)) continue;
      const kids = node.children || [];
      if (kids.some((kid) => kid?.uid === regionUid)) return { uid: node.uid, kids };
    }
    return null;
  }

  // Deletes the edges, then each image-region endpoint nothing else still uses.
  // `force` deletes those regions even when another block references them (the user deleted the region).
  function removeEdges(t, uids, { force } = {}) {
    const drop = new Set();
    for (const id of uids || []) if (board.edges.has(id)) drop.add(id);
    let grew = true;
    while (grew) {
      grew = false;
      for (const edge of board.edges.values()) {
        if (drop.has(edge.uid)) continue;
        if (drop.has(edge.from) || drop.has(edge.to)) { drop.add(edge.uid); grew = true; }
      }
    }
    const forced = force instanceof Set ? force : new Set();
    const candidates = new Set(forced);
    for (const id of drop) {
      const edge = board.edges.get(id);
      if (edge?.fromBlock) candidates.add(edge.fromBlock);
      if (edge?.toBlock) candidates.add(edge.toBlock);
    }
    const used = new Set();
    for (const edge of board.edges.values()) {
      if (drop.has(edge.uid)) continue;
      if (edge.fromBlock) used.add(edge.fromBlock);
      if (edge.toBlock) used.add(edge.toBlock);
    }
    const doomed = new Set();
    for (const regionUid of candidates) {
      if (!imageRegionBlock(regionUid)) continue;
      if (!forced.has(regionUid) && used.has(regionUid)) continue;
      if (!forced.has(regionUid)) {
        if (regionHasNotes(regionUid)) continue;
        const refs = foreignRefs(regionUid, drop);
        if (refs === null || refs.length) continue;
      }
      doomed.add(regionUid);
    }
    const containers = new Set();
    for (const regionUid of doomed) {
      const region = imageRegionBlock(regionUid);
      const home = region ? containerHolding(regionUid, region.drawingUid) : null;
      if (!home?.uid) continue;
      const leftover = (home.kids || []).filter((kid) => kid?.uid && !doomed.has(kid.uid));
      if (!leftover.length) containers.add(home.uid);
    }
    for (const id of drop) t.del(id);
    for (const id of doomed) t.del(id);
    for (const id of containers) t.del(id);
  }

  function ensureTrails(t) {
    if (board.trailsUid) return board.trailsUid;
    const existing = kidsOf(raw).find((k) => readPlexus(k[PROPS])?.type === "trails");
    if (existing) return existing[UID];
    return t.create({ parent: uid, order: "last", string: "Trails", plexus: { type: "trails" }, open: false });
  }

  function trailByUid(id) {
    return (board.trails || []).find((tr) => tr.uid === id) || null;
  }

  function refOf(id) {
    const item = board.items.get(id);
    return item ? semanticRef(item) : `((${id}))`;
  }

  function edgeStringFor(from, to, dir, label, srcBlock, dstBlock) {
    return edgeString({ srcRef: refOf(from), dstRef: refOf(to), dir, label, srcBlock, dstBlock });
  }

  // The {{[[plexus-regions]]}} child of the source image, plus how many image regions it already holds.
  function regionsContainerOf(item, source) {
    let nodes = [];
    try { nodes = host.pullTree?.(source.uid, 2, 200) || []; } catch { nodes = []; }
    if (!nodes.length && source.uid === item?.uid) nodes = item.content || [];
    let container = null;
    let count = 0;
    for (const node of nodes || []) {
      const string = node?.[":block/string"] ?? node?.string ?? "";
      if (!isContainerString(string)) continue;
      container = node[":block/uid"] ?? node.uid ?? null;
      const kids = node?.[":block/children"] ?? node?.children ?? [];
      for (const kid of kids) {
        if (endpointKindOf(kid?.[":block/string"] ?? kid?.string ?? "") === "region") count += 1;
      }
      break;
    }
    return { container, count };
  }

  // ---- auto-fit ----
  // Grows auto-fit sections around the touched items (grow only), all inside the caller's txn. Grown sections
  // are written relative to their parent's final rect; direct members of a section whose origin moved are
  // rebased so their world positions stay put (this overwrites their earlier write in the same txn).
  // PXD-23: whatever a grown section would come over moves out of the way as a whole unit (sectionFitClearPlan),
  // written in this same txn, so the growth and the pushes are one undo step.
  // E1: `grew` (uid -> frame before) marks cards that grew; they push the siblings they now cover, same txn.
  // With "Auto-fit sections" off, sections never fit, but a grown root card still pushes what it now covers (E1).
  function applyFit(t, touched, { skip, grew } = {}) {
    const fitSections = flag("auto-fit-sections", true);
    let rootGrew = null;
    if (!fitSections) {
      rootGrew = new Map([...(grew ?? new Map())].filter(([id]) => board.items.get(id)?.parentUid === uid));
      if (!rootGrew.size) return;
    }
    const list = fitSections ? [...(touched ?? [])] : [...rootGrew.keys()];
    if (!list.length) return;
    t.sync();
    const opts = {};
    if (skip) opts.skip = new Set(skip);
    if (!fitSections) { opts.grownCards = rootGrew; opts.fitSections = false; }
    else if (grew?.size) opts.grownCards = grew;
    const plan = sectionFitClearPlan(board, rects, list, opts);
    if (!plan.grown.length && !plan.moved.length) return;
    const finalWorld = new Map(rects);
    for (const [id, r] of plan.world) finalWorld.set(id, r);
    const originOf = (pid) => (pid === uid ? { x: 0, y: 0 } : finalWorld.get(pid) ?? { x: 0, y: 0 });
    const relOf = (id) => {
      const r = finalWorld.get(id);
      const p = originOf(board.items.get(id).parentUid);
      return { x: round1(r.x - p.x), y: round1(r.y - p.y) };
    };
    t.together(() => {
      const grown = new Set();
      for (const { uid: sid, rect: r } of plan.grown) {
        grown.add(sid);
        t.props(sid, itemPlexus(sid, { ...relOf(sid), w: round1(r.w), h: round1(r.h) }));
      }
      // Moved units and members of a grown section whose origin moved: only a stored position that changes is written.
      const rebase = new Set(plan.moved);
      for (const { uid: sid } of plan.grown) {
        const r = finalWorld.get(sid);
        const old = rects.get(sid);
        if (Math.abs(r.x - old.x) < 0.01 && Math.abs(r.y - old.y) < 0.01) continue;
        for (const m of board.items.get(sid).members) rebase.add(m);
      }
      for (const m of rebase) {
        if (grown.has(m)) continue;
        const rel = relOf(m);
        const stored = rawPlexus(m);
        if (stored.x === rel.x && stored.y === rel.y) continue;
        t.props(m, itemPlexus(m, rel));
      }
    });
  }

  // Pushes overlapping siblings of just-moved items apart. Sections only take part when a section moved.
  function spaceOutAfter(t, moved) {
    t.sync();
    const byParent = new Map();
    for (const id of moved) {
      const it = board.items.get(id);
      if (!it) continue;
      if (!byParent.has(it.parentUid)) byParent.set(it.parentUid, []);
      byParent.get(it.parentUid).push(id);
    }
    const displacedIds = [];
    for (const [pid, here] of byParent) {
      const sibs = pid === uid ? board.roots : board.items.get(pid)?.members ?? [];
      const withSections = here.some((id) => board.items.get(id).type === "section");
      const map = new Map();
      const pinned = new Set();
      for (const s of sibs) {
        const it = board.items.get(s);
        if (!it || (it.type === "section" && !withSections)) continue;
        map.set(s, rects.get(s));
        if (it.pinned && !here.includes(s)) pinned.add(s);
      }
      const origin = pid === uid ? { x: 0, y: 0 } : rects.get(pid) ?? { x: 0, y: 0 };
      for (const d of spaceOutRects(map, new Set(here), { fixed: pinned })) {
        t.props(d.uid, itemPlexus(d.uid, { x: round1(d.x - origin.x), y: round1(d.y - origin.y) }));
        displacedIds.push(d.uid);
      }
    }
    applyFit(t, displacedIds);
  }

  const withCardLook = (layout, string) => {
    const look = lookForNewString(string, setting("default-card-look", "block"));
    const out = look ? { ...layout, look } : layout;
    // R6: an embed of a board is a whiteboard shortcut; the mark keeps it one after that board is deleted.
    const embedded = embedRefUid(string);
    if (embedded) {
      let text = null;
      try { text = host.blockString?.(embedded); } catch { text = null; }
      if (typeof text === "string" && classifyString(text).kind === "board") return { ...out, shortcut: true };
    }
    return out;
  };

  // `into` names the section the card must join (an AI tool's target); otherwise the container under its centre.
  // `into`: a section, or the board's own uid (R7 L1-i: a library stack's one target), keeps every card there; without
  // it each card's parent is the section under its centre.
  const cardAt = (t, string, x, y, size = null, into = null) => {
    const parent = into && (into === board.uid || board.items.get(into)?.type === "section") ? into
      : containerAt(board, { x: x + (size?.w ?? DEFAULT_SIZES.card.w) / 2, y: y + (size?.h ?? DEFAULT_SIZES.card.h) / 2 }, { rects });
    const rel = toRelative(board, parent, { x, y }, rects);
    const layout = withCardLook({ x: rel.x, y: rel.y }, string);
    if (Number.isFinite(size?.w)) layout.w = size.w;
    if (Number.isFinite(size?.h)) layout.h = size.h;
    return t.create({ parent, string, plexus: serializeItemLayout(layout) });
  };

  // Tear-off and extract: a stored palette name, a hex, or a Color Highlighter name (fuchsia is pink).
  const cardColorOf = (color) => styleColor(color) || highlighterPaletteColor(color) || null;
  const placedLayout = (string, x, y, size, into, color) => {
    const w = Number.isFinite(size?.w) ? size.w : DEFAULT_SIZES.card.w;
    const h = Number.isFinite(size?.h) ? size.h : DEFAULT_SIZES.card.h;
    const parent = into && board.items.get(into)?.type === "section" ? into
      : containerAt(board, { x: x + w / 2, y: y + h / 2 }, { rects });
    const rel = toRelative(board, parent, { x, y }, rects);
    const layout = withCardLook({ x: rel.x, y: rel.y }, string);
    if (Number.isFinite(size?.w)) layout.w = size.w;
    if (Number.isFinite(size?.h)) layout.h = size.h;
    const c = cardColorOf(color);
    if (c) layout.color = c;
    return { parent, layout };
  };
  // True when `ancestor` holds `id` somewhere above it in the board's raw tree.
  const rawUnder = (id, ancestor) => {
    let hit = ix().get(id);
    for (let guard = 0; hit?.parent && guard < 10000; guard += 1) {
      const pid = hit.parent[UID];
      if (pid === ancestor) return true;
      if (pid === uid) return false;
      hit = ix().get(pid);
    }
    return false;
  };
  // A block outside the board as a raw node (colon keys), from a pull or a caller's tree.
  const rawSnapshot = (tree, id, text) => {
    const conv = (n, depth) => {
      if (!n || typeof n !== "object" || depth > 64) return null;
      const nodeUid = n[UID] ?? n.uid;
      if (typeof nodeUid !== "string" || !nodeUid) return null;
      const node = { [UID]: nodeUid, [STR]: String(n[STR] ?? n.string ?? ""), [ORD]: Number.isFinite(n[ORD] ?? n.order) ? (n[ORD] ?? n.order) : 0, [KIDS]: [] };
      const props = n[PROPS] ?? n.props;
      if (props && typeof props === "object") node[PROPS] = props;
      const open = n[OPEN] ?? n.open;
      if (typeof open === "boolean") node[OPEN] = open;
      const heading = n[":block/heading"] ?? n.heading;
      if (heading != null) node[":block/heading"] = heading;
      const kids = n[KIDS] ?? n.children;
      if (Array.isArray(kids)) {
        const sorted = kids.slice().sort((a, b) => ((a?.[ORD] ?? a?.order ?? 0) - (b?.[ORD] ?? b?.order ?? 0)));
        for (const k of sorted) {
          const kid = conv(k, depth + 1);
          if (kid) { kid[ORD] = node[KIDS].length; node[KIDS].push(kid); }
        }
      }
      return node;
    };
    let source = tree;
    if (!source) {
      try {
        source = host.pull?.("[:block/uid :block/string :block/order :block/open :block/heading :block/props {(limit :block/children nil) ...}]", [":block/uid", id]);
      } catch { source = null; }
    }
    const node = conv(source, 0);
    if (node && node[UID] === id) return node;
    return { [UID]: id, [STR]: String(text || ""), [ORD]: 0, [KIDS]: [] };
  };
  const DERIVED_EDGE = { dir: "one", dash: "dashed", weight: 1, color: "gray" };
  const derivedEdge = (t, from, to, label, toBlock) => {
    const props = serializeEdge({ from, to, ...DERIVED_EDGE, ...(toBlock ? { toBlock } : {}) });
    const container = ensureContainer(t);
    return t.create({ parent: container, order: "last", string: edgeStringFor(from, to, "one", label, undefined, props.toBlock), plexus: props });
  };

  const defaultSizeFor = (item) => {
    if (item.type === "section") return DEFAULT_SIZES.section;
    if (item.type === "text") return DEFAULT_SIZES.text;
    if (item.kind === "board") return DEFAULT_BOARD_CARD;
    if (item.kind === "pdf") return DEFAULT_SIZES.pdf;
    return { w: sizeSetting("default-card-width", DEFAULT_SIZES.card.w), h: sizeSetting("default-card-height", DEFAULT_SIZES.card.h) };
  };

  // ---- links ----
  // W1-3: counters for tests: linkRefKey reads by a publish, link refreshes they started, a running link job kept.
  let linkKeyReads = 0;
  let linkRefreshes = 0;
  let linkJobKept = 0;
  const sameTarget = (a, b) => a === b || (Boolean(a) && Boolean(b) && a.kind === b.kind && (a.uid ?? null) === (b.uid ?? null) && (a.title ?? null) === (b.title ?? null));
  // False only when no item came or went and every changed item kept its type and target: linkRefKey is the same.
  function refsMayMove(diff, prev, next) {
    if (!diff || diff.structural || !prev || !next || prev.items.size !== next.items.size) return true;
    for (const id of diff.dirty) {
      const a = prev.items.get(id);
      const b = next.items.get(id);
      if (!a && !b) continue;
      if (!a || !b || a.type !== b.type || !sameTarget(a.target, b.target)) return true;
    }
    return false;
  }
  // True when the cards that came are their own blocks and no card that stayed changed its target: the link rows of
  // before stay right, and linkDelta reads the new cards alone.
  function onlySelfCardsCame(diff, prev, next) {
    if (!diff || !prev || !next) return false;
    for (const id of diff.dirty) {
      const a = prev.items.get(id);
      const b = next.items.get(id);
      if (!b || b.type !== "card") continue;
      if (a ? a.type !== "card" || !sameTarget(a.target, b.target) : b.target?.kind !== "self") return false;
    }
    return true;
  }
  // Cards only. Page refs key on the title; every other card keys on its target uid.
  function linkRefKey(b) {
    if (!b) return "";
    const parts = [];
    for (const item of b.items.values()) {
      if (item.type !== "card" || !item.target) continue;
      const t = item.target;
      parts.push(t.kind === "page" ? `p:${t.title ?? ""}` : `u:${t.uid ?? ""}`);
    }
    parts.sort();
    return parts.join("\n");
  }

  // Refs written on the board itself (a note card's text, a card's child rows) and the outline of a followed block.
  // Read from the board already built, once per board object and edit epoch; never a query and never a write.
  // Typing patches a card's string and rows in place on the same board object: that bumps the epoch, and the
  // arrows follow a short pause later (at once when editing ends, and before any pin).
  let followParents = null;
  let localEpoch = 0;
  let localEditTimer = null;
  let localMemo = { board: null, parents: null, epoch: -1, links: [] };
  let mergedMemo = { a: null, b: null, out: [] };
  function followPointer() {
    return (raw ? readFollow(readPlexus(raw[PROPS])) : null) || derivedFollow();
  }
  function localLinks() {
    if (!board || !cardRefsOn(board)) return [];
    if (localMemo.board === board && localMemo.parents === followParents && localMemo.epoch === localEpoch) return localMemo.links;
    const pointer = followPointer();
    const tree = pointer?.tree && followParents ? treeLinks(board, followParents, sourceKey(pointer)) : [];
    let links = [];
    try { links = mergeLinks(cardRefLinks(board), tree); } catch (err) { console.error("[plexus session] card refs", err); }
    localMemo = { board, parents: followParents, epoch: localEpoch, links };
    return links;
  }
  function settleLocalEdit() {
    if (localEditTimer == null) return;
    clearTimeout(localEditTimer);
    localEditTimer = null;
    if (!destroyed) recomputeLinks(false);
  }
  function noteLocalEdit() {
    localEpoch += 1;
    if (!board || !cardRefsOn(board)) return;
    if (localEditTimer != null) clearTimeout(localEditTimer);
    localEditTimer = setTimeout(() => { localEditTimer = null; if (!destroyed) recomputeLinks(false); }, LOCAL_EDIT_MS);
    localEditTimer.unref?.();
  }
  function allWithLocal() {
    const local = localLinks();
    if (!local.length) return allLinks;
    if (mergedMemo.a !== allLinks || mergedMemo.b !== local) mergedMemo = { a: allLinks, b: local, out: mergeLinks(allLinks, local) };
    return mergedMemo.out;
  }

  function recomputeLinks(force) {
    if (!board) return;
    const filtered = filterLinks(allWithLocal(), linkMode);
    const res = coveredBy(filtered, board);
    const fp = `${linkMode}|${res.visible.map((l) => `${l.key}\u0001${l.kind || ""}\u0001${(l.labels || []).join("/")}\u0001${l.color || ""}`).join(",")}|${[...res.coveredEdges].sort().join(",")}`;
    const changed = fp !== linkFingerprint;
    visibleLinks = res.visible;
    covered = res.coveredEdges;
    linkFingerprint = fp;
    if (changed || force) emit("links", { links: visibleLinks, coveredEdges: covered });
  }

  // ---- Margin notes BE: graph links written with an arrow (Svy's decision D3) ----
  const DEFAULT_LINK_LABEL = "about";
  // Margin notes BFA: the graph link an arrow writes is planned by the shared core (src/vendor/margin/core/plan.js), so
  // the Diagram writes what roam-margin-notes and Roam Plexus write for the same note, and refuses where they refuse.
  // The note is the source block's own children only (never blocks reached through a proxy elsewhere, whatever the
  // Advanced settings say). A block whose children were not read is marked `unread`; a plan that would delete it, or
  // anything above it, is refused, since the core cannot know what it would take with it.
  const normQuote = (q) => String(q ?? "").replace(/\s+/g, " ").trim();
  function graphNote(srcBlock) {
    let kids = null;
    if (typeof host.ownAttrKidsMany === "function") {
      try { kids = host.ownAttrKidsMany([{ uid: srcBlock }])?.get(entityKey({ uid: srcBlock })) ?? null; } catch { kids = null; }
    } else kids = readAttrKids({ uid: srcBlock });
    if (!Array.isArray(kids)) return null;
    const conv = (k) => {
      const list = kidList(k);
      const n = { uid: kidUid(k), string: kidStr(k), order: k?.order ?? k?.[":block/order"], children: list ? list.map(conv) : [] };
      if (!list && Number(k?.kids) > 0) n.unread = true;
      return n;
    };
    return { uid: srcBlock, string: "", children: kids.map(conv) };
  }
  const hasUnread = (n) => Boolean(n?.unread) || (n?.children || []).some(hasUnread);
  // The note after core ops, one op at a time; null when an op deletes a block whose children were not all read.
  function afterCoreOps(note, ops) {
    let cur = note;
    for (const op of ops) {
      if (op.op === "delete") {
        const hit = coreFindNode(cur, op.uid);
        if (!hit || hasUnread(hit.node)) return null;
      }
      try { cur = coreApplyOps(cur, [op]); } catch { return null; }
    }
    return cur;
  }
  // Core ops as txn ops. A block outside the board changes in Roam only; the board model is not touched.
  const runCoreOps = (t, ops) => {
    for (const op of ops || []) {
      if (op.op === "update") t.string(op.uid, op.string);
      else if (op.op === "delete") t.del(op.uid);
      else if (op.op === "create") t.create({ parent: op.parent, uid: op.uid, order: op.order ?? "last", string: op.string });
    }
  };
  const newLinkUid = () => host.generateUid();
  const coreFail = (reason) => ({ ok: false, reason: reason === "bad-target" || reason === "self" || reason === "no-note" || reason === "no-uid" ? "unresolved" : reason });
  // The note's link `name -> target` narrowed by quote ("" for a whole-block link), or { reason } when it is not there:
  // "unread" when a block that may hold it was not read in full, else "not-found".
  function graphLinkOf(note, name, target, quote) {
    const want = normQuote(quote);
    const links = coreReadLinks(note, { passThrough: passNames() ?? [] });
    const link = links.find((l) => l.label === name && l.target === target && normQuote(l.quote) === want);
    if (link) return { link };
    const unread = links.some((l) => l.label === name && l.target === target && coreFindNode(note, l.attrUid)?.node?.unread);
    return { reason: unread ? "unread" : "not-found" };
  }
  // The ops that make `label:: ((target))` under srcBlock; with `quote` the contract's span link. `note` chains on a
  // tree planned earlier in the same step. { ok, ops, exists, name, note } or { ok: false, reason }.
  function planGraphLink({ srcBlock, target, label, quote = "", note = null }) {
    const passThrough = passNames();
    const chk = checkLinkLabel(label || DEFAULT_LINK_LABEL, { passThrough });
    if (!chk.ok) return { ok: false, reason: chk.reason };
    if (!srcBlock || !target || srcBlock === target) return { ok: false, reason: "unresolved" };
    const tree = note || graphNote(srcBlock);
    if (!tree) return { ok: false, reason: "unresolved" };
    // A span link the note may already hold, in a block whose quote:: child was not read: refused, not written twice.
    if (quote && graphLinkOf(tree, chk.label, target, quote).reason === "unread") return { ok: false, reason: "unread" };
    const plan = corePlanLink(tree, { target, label: chk.label, quote: quote || null, newUid: newLinkUid, passThrough: passThrough ?? [] });
    if (!plan.ok) return coreFail(plan.reason);
    return { ok: true, ops: plan.ops, exists: plan.ops.length === 0, name: chk.label, note: coreApplyOps(tree, plan.ops) };
  }
  // The ops that take one link `name:: ((target))` (with `quote`: the span link that names those words) off srcBlock, as
  // the core's planUnlink: one reference goes; the block only when nothing but quote:: children is left under it.
  // { ok, ops, note } or { ok: false, reason } ("not-found", "sub-content", "unread", "unresolved").
  function planGraphUnlink({ srcBlock, target, name, quote = "", note = null }) {
    const tree = note || graphNote(srcBlock);
    if (!tree) return { ok: false, reason: "unresolved" };
    const at = graphLinkOf(tree, name, target, quote);
    if (!at.link) return { ok: false, reason: at.reason };
    const plan = corePlanUnlink(tree, at.link);
    if (!plan.ok) return coreFail(plan.reason);
    const after = afterCoreOps(tree, plan.ops);
    return after ? { ok: true, ops: plan.ops, note: after } : { ok: false, reason: "unread" };
  }
  // Relabel (the core's planRelabel) or a new quote for the same block (planSetQuote): one link, in place where the core
  // keeps it in place. `how` is { label } or { quote }. Same results as planGraphUnlink.
  function planGraphChange({ srcBlock, target, name, quote = "", note = null }, how) {
    const tree = note || graphNote(srcBlock);
    if (!tree) return { ok: false, reason: "unresolved" };
    const at = graphLinkOf(tree, name, target, quote);
    if (!at.link) return { ok: false, reason: at.reason };
    const passThrough = passNames() ?? [];
    const plan = "label" in how
      ? corePlanRelabel(tree, at.link, how.label, { newUid: newLinkUid, passThrough })
      : corePlanSetQuote(tree, at.link, how.quote || null, { newUid: newLinkUid, passThrough });
    if (!plan.ok) return coreFail(plan.reason);
    const after = afterCoreOps(tree, plan.ops);
    return after ? { ok: true, ops: plan.ops, note: after } : { ok: false, reason: "unread" };
  }
  // Plain words for a graph change the core refused. `what` starts the sentence ("Not removed from the graph").
  function graphRefusal(reason, what) {
    if (reason === "sub-content") return `${what}: taking this link off would turn the reference under it into a new link.`;
    if (reason === "unread" || reason === "unresolved") return `${what}: the blocks under this link could not be read.`;
    return "";
  }
  // Where an arrow's graph link lives: the source card's block (its row end first) and the target block (its row end,
  // or the card's block). Only cards whose target is a block.
  function graphEnds(from, to, fromBlock, toBlock) {
    const src = board.items.get(from);
    const dst = board.items.get(to);
    const srcBlock = fromBlock || (src?.type === "card" && src.target?.kind === "block" ? src.target.uid : "");
    const target = toBlock || (dst?.type === "card" && dst.target?.kind === "block" ? dst.target.uid : "");
    return srcBlock && target && srcBlock !== target ? { srcBlock, target } : null;
  }

  // Card eids by item, the board eid, and the distinct ref eids, or null when there is nothing to link.
  function linkInputs() {
    if (!board) return null;
    // One lookup per distinct ref. Two cards that share a page do not ask twice.
    const resolved = new Map();
    const resolveOnce = (ref) => {
      const key = ref.title != null ? `title:${ref.title}` : `uid:${ref.uid}`;
      if (resolved.has(key)) return resolved.get(key);
      const eid = host.resolveEid(ref);
      resolved.set(key, eid);
      return eid;
    };
    const boardEid = resolveOnce({ uid });
    const eidToItems = new Map();
    // Margin notes BE-4: block uid per card eid, so a span link (a row with a quote) lands on the words of that block.
    const eidToBlock = new Map();
    for (const item of board.items.values()) {
      if (item.type !== "card") continue;
      const t = item.target;
      const ref = t.kind === "page" ? { title: t.title } : { uid: t.uid };
      const eid = resolveOnce(ref);
      if (eid == null || eid === boardEid) continue;
      if (!eidToItems.has(eid)) eidToItems.set(eid, []);
      eidToItems.get(eid).push(item.uid);
      if (t.kind === "block" && t.uid) eidToBlock.set(eid, t.uid);
    }
    // A highlight on the board only as a mark inside a clipping is a link target too (it is never a source). One with
    // its own card is that card's.
    const eidToMarks = new Map();
    for (const [hl, cards] of linkMarks) {
      const ends = cards.filter((c) => board.items.has(c)).map((c) => ({ item: c, block: hl }));
      if (!ends.length) continue;
      const eid = resolveOnce({ uid: hl });
      if (eid == null || eid === boardEid || eidToItems.has(eid)) continue;
      eidToMarks.set(eid, ends);
    }
    const eids = [...eidToItems.keys(), ...eidToMarks.keys()];
    if (!eids.length || boardEid == null) return null;
    return { boardEid, eidToItems, eidToMarks, eidToBlock, eids, eidSet: new Set(eids) };
  }
  function linkRows(inputs, targets) {
    if (typeof host.linkRows === "function") return host.linkRows(inputs.boardEid, inputs.eidSet, targets) || [];
    return host.q(linksQuery(), inputs.boardEid, inputs.eids, targets) || [];
  }
  // The rows behind allLinks, the targets they were read for, and when the full read was.
  let linkBase = null;
  let linkFull = true;
  function finishLinkRows(inputs, rows, at = now()) {
    linkBase = { boardEid: inputs.boardEid, eidSet: inputs.eidSet, rows, at };
    linkFull = false;
    const parentStrings = new Map();
    let budget = MAX_PARENT_STRINGS;
    for (const row of rows) {
      const su = row[2];
      const ss = row[3];
      // host.linkRows brings the parent string with the row (null: none); only linksQuery() rows need the read.
      if (row.length > 4) {
        if (row[4] != null && attrNameOf(ss) == null) parentStrings.set(su, row[4]);
        continue;
      }
      if (budget <= 0) continue;
      if (attrNameOf(ss) == null && !parentStrings.has(su)) {
        budget--;
        const ps = host.parentString?.(su);
        if (ps != null) parentStrings.set(su, ps);
      }
    }
    allLinks = reduceLinks(rows, { eidToItems: inputs.eidToItems, eidToMarks: inputs.eidToMarks, eidToBlock: inputs.eidToBlock, parentStrings });
  }
  let linkTimer = null;
  let linkIdleId = null;
  let linkEpoch = 0;
  let linkPromise = null;
  let linkResolve = null;
  function finishLinks() {
    const done = linkResolve;
    linkPromise = null;
    linkResolve = null;
    done?.();
  }
  // An edit that only dropped cards and added cards that are their own blocks: the last rows, less the dropped cards',
  // plus one read for the new ones. A note card sits under the board and refs from under the board are not links, so
  // no row can start at it; rows only depend on which cards are on the board. Null: read everything.
  function linkDelta(inputs) {
    if (!inputs || !linkBase || !board || notedSpeedFlags().fastStructuralPatch === false) return null;
    if (inputs.boardEid !== linkBase.boardEid || now() - linkBase.at > LINK_BASE_MS) return null;
    const added = [];
    for (const eid of inputs.eids) {
      if (linkBase.eidSet.has(eid)) continue;
      for (const id of inputs.eidToItems.get(eid) || []) if (board.items.get(id)?.target?.kind !== "self") return null;
      added.push(eid);
      if (added.length > LINK_DELTA_MAX) return null;
    }
    return { added };
  }
  function runLinks() {
    linkTimer = null;
    linkIdleId = null;
    if (!destroyed) {
      let inputs = null;
      try { inputs = linkInputs(); } catch (err) { console.error("[plexus session] links", err); }
      const delta = linkFull ? null : linkDelta(inputs);
      if (delta) {
        try {
          const base = linkBase;
          const rows = base.rows.filter((row) => inputs.eidSet.has(row[0]) && inputs.eidSet.has(row[1]));
          if (delta.added.length) rows.push(...linkRows(inputs, delta.added));
          finishLinkRows(inputs, rows, base.at);
          recomputeLinks(false);
        } catch (err) { console.error("[plexus session] links", err); }
        finishLinks();
        return;
      }
      const ric = globalThis.requestIdleCallback;
      // A big board (PhD main board: ~1,000 card eids, one 1.7 s query) reads its link rows LINK_CHUNK targets
      // per idle slice; the links publish once, after the last slice.
      if (inputs && inputs.eids.length > LINK_CHUNK && typeof ric === "function" && !idle && notedSpeedFlags().bgBudget !== false) {
        const epoch = linkEpoch;
        const rows = [];
        let i = 0;
        let partMs = 25;
        const adaptive = notedSpeedFlags().fastStructuralPatch !== false;
        let part = adaptive ? LINK_PART_FIRST : LINK_PART;
        const clock = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now());
        linkJob = sharedBgBudget().run(() => {
          if (destroyed || epoch !== linkEpoch) { linkJob = null; finishLinks(); return true; }
          try {
            const t0 = clock();
            const n = part;
            rows.push(...linkRows(inputs, inputs.eids.slice(i, i + n)));
            const ms = clock() - t0;
            partMs = (partMs + ms) / 2;
            i += n;
            if (adaptive) part = Math.max(LINK_PART_MIN, Math.min(LINK_PART, Math.round((n * LINK_PART_TARGET_MS) / Math.max(ms, 0.5))));
            if (i < inputs.eids.length) return false;
            finishLinkRows(inputs, rows);
            recomputeLinks(false);
          } catch (err) { console.error("[plexus session] links", err); }
          linkJob = null;
          if (linkRerun) {
            linkRerun = false;
            scheduleLinks();
            return true;
          }
          finishLinks();
          return true;
        }, { timeout: 1000, firstQuiet: LINK_QUIET_MS, partMs: () => partMs, label: "links" });
        return;
      }
      if (inputs && inputs.eids.length > LINK_CHUNK && typeof ric === "function" && !idle) {
        const epoch = linkEpoch;
        const rows = [];
        let i = 0;
        const step = () => {
          linkIdleId = null;
          if (destroyed || epoch !== linkEpoch) { finishLinks(); return; }
          try {
            rows.push(...linkRows(inputs, inputs.eids.slice(i, i + LINK_CHUNK)));
            i += LINK_CHUNK;
            if (i < inputs.eids.length) { linkIdleId = ric(step, { timeout: 1000 }); return; }
            finishLinkRows(inputs, rows);
            recomputeLinks(false);
          } catch (err) { console.error("[plexus session] links", err); }
          finishLinks();
        };
        step();
        return;
      }
      try {
        if (inputs) finishLinkRows(inputs, linkRows(inputs, inputs.eids));
        else { allLinks = []; linkBase = null; linkFull = false; }
        recomputeLinks(false);
      } catch (err) { console.error("[plexus session] links", err); }
    }
    finishLinks();
  }
  // One rAF chain is in flight at a time. A hidden tab pauses frames, and every board change used to queue
  // another pair of closures behind the paused ones.
  let linkChain = null;
  let linkJob = null;
  let linksOwed = false;
  // W1-3: an edit's refresh while a sliced read is running lets it finish; the read then runs again for the change
  // (linkDelta: the rows of the cards that came) instead of starting over.
  let linkRerun = false;
  const linksParked = () => holders > 0 && pausedHolds >= holders;
  function parkLinks() {
    if (!linkJob && !linkChain && linkTimer == null && linkIdleId == null) return;
    cancelScheduledLinks();
    linksOwed = true;
  }
  function unparkLinks() {
    if (!linksOwed || linksParked() || destroyed) return;
    linksOwed = false;
    scheduleLinks();
  }
  function cancelScheduledLinks(keepChain = false) {
    linkRerun = false;
    linkEpoch += 1;
    if (linkJob) { const stop = linkJob; linkJob = null; stop(); }
    if (!keepChain) linkChain = null;
    if (linkTimer) clearTimeout(linkTimer);
    linkTimer = null;
    if (linkIdleId != null) {
      try { globalThis.cancelIdleCallback?.(linkIdleId); } catch { /* already gone */ }
      linkIdleId = null;
    }
  }
  // The board is already published. Two frames let a sketch handoff mount
  // .pxd-item before this query; the idle timeout is 1s so the curves still show.
  function scheduleLinks() {
    cancelScheduledLinks(true);
    // A parked board (page left, crumb park) spends no background budget: the links run again when it resumes.
    if (linksParked()) { linksOwed = true; linkChain = null; return; }
    const ric = globalThis.requestIdleCallback;
    const raf = globalThis.requestAnimationFrame;
    if (linkDelay !== 0 && !idle && typeof ric === "function" && typeof raf === "function") {
      if (linkChain) {
        linkChain.epoch = linkEpoch;
        return;
      }
      const chain = { epoch: linkEpoch };
      linkChain = chain;
      const live = () => linkChain === chain && chain.epoch === linkEpoch && !destroyed;
      raf(() => {
        if (!live()) { if (linkChain === chain) linkChain = null; return; }
        raf(() => {
          if (!live()) { if (linkChain === chain) linkChain = null; return; }
          // From here the idle callback is the pending work; a later schedule cancels it and starts a new chain.
          linkChain = null;
          linkIdleId = ric(() => {
            if (chain.epoch !== linkEpoch) return;
            linkIdleId = null;
            runLinks();
          }, { timeout: 1000 });
        });
      });
      return;
    }
    linkChain = null;
    const epoch = linkEpoch;
    linkTimer = setTimeout(() => {
      if (epoch !== linkEpoch) return;
      linkTimer = null;
      runIdle(runLinks);
    }, linkDelay);
    linkTimer.unref?.();
  }
  // `edit`: the board's cards changed under an edit, and the last rows may stand in (linkDelta). Any other refresh
  // reads every card again.
  function refreshLinks({ edit = false, delta = false } = {}) {
    if (destroyed) return Promise.resolve();
    if (linkMode === "off") return Promise.resolve();
    if (!edit) linkFull = true;
    if (!linkPromise) linkPromise = new Promise((resolve) => { linkResolve = resolve; });
    if (edit && delta && linkJob && notedSpeedFlags().patchListeners !== false) {
      linkRerun = true;
      linkJobKept += 1;
      return linkPromise;
    }
    scheduleLinks();
    return linkPromise;
  }

  // Reads lastAction after the group closes (closeChunk runs in group()'s finally).
  const runParsed = (fn) => queue.run(async () => {
    try {
      const res = await grouped(fn);
      if (!res || res.ok === false) return res;
      const writes = Number.isInteger(res.writes) ? res.writes : (host.stats.lastAction?.writes ?? 0);
      return { ...res, writes };
    } catch (err) {
      handleFailure(err);
      return { ok: false, reason: "write-failed" };
    }
  });

  const placeParsed = (x, y, w, h) => {
    const parent = containerAt(board, { x: x + w / 2, y: y + h / 2 }, { rects });
    const rel = toRelative(board, parent, { x, y }, rects);
    return { parent, rel };
  };

  // Footnotes of a parsed insert, in the Footnotes extension's format. `strings` hold the model's
  // tokens (footnotes.js). Reads the page that holds the board, writes the header (and its rule) when
  // missing plus one block per note, and returns { apply(string), notes } for the content that follows.
  // Call inside runParsed so the notes share the insert's undo group. `reserve` is the writes the
  // content itself will spend; everything stays within the 45-write budget.
  const footnoteFormatNow = () => footnoteFormat(setting("parse-footnote-format", "extension"));
  const settleFootnotes = async (strings, { anchor, reserve = 0, defs } = {}) => {
    const list = strings.map((s) => String(s ?? ""));
    const hasDefs = defs && Object.keys(defs).length > 0;
    if (!hasDefs && !hasFootnoteTokens(list)) return null;
    if (footnoteFormatNow() !== "extension") return plainFootnotes(list, { defs });
    const pageUid = (anchor && host.blockPageUid?.(anchor)) || host.blockPageUid?.(uid) || "";
    const state = pageUid ? host.footnoteState?.(pageUid, FOOTNOTES_HEADER) : null;
    const headerWrites = state && !state.headerUid ? 2 : 0;
    const cap = state ? Math.max(0, Math.min(FOOTNOTE_CAP, WRITE_BUDGET - reserve - headerWrites)) : 0;
    const plan = planFootnotes(list, {
      startAt: state ? Math.max(state.max, state.count) : 0,
      cap,
      defs,
      uid: () => host.generateUid(),
    });
    if (plan.notes.length) {
      let header = state.headerUid;
      if (!header) {
        await host.createBlock({ parentUid: pageUid, order: "last", string: "---" });
        header = host.generateUid();
        await host.createBlock({ parentUid: pageUid, order: "last", uid: header, string: FOOTNOTES_HEADER, viewType: "numbered" });
      }
      for (const note of plan.notes) {
        await host.createBlock({ parentUid: header, order: "last", uid: note.uid, string: note.text });
      }
    }
    if (plan.overflow.length) {
      emit("toast", { message: state
        ? `${plan.overflow.length} footnote${plan.overflow.length === 1 ? "" : "s"} kept as plain (N) lines (Roam undo holds 50 changes)`
        : "Footnotes kept as plain (N) lines (no page to hold them)" });
    }
    return plan;
  };

  // Reads the PDF block's region children. One group: the caller is already inside runParsed. clipping: the pin is for
  // a clipping card, so an old {{[[plexus-region]]}} pin (one a clipping cannot draw) is never reused.
  async function writePdfPin(spec, { clipping = false, skip = "" } = {}) {
    const created = [];
    if (!spec?.pdfUid || !Array.isArray(spec.frac)) return { uid: "", reused: false, created };
    let kids = [];
    try {
      const raw = host.pullTree?.(spec.pdfUid, 2, 200);
      const list = raw && typeof raw.then === "function" ? await raw : raw;
      if (Array.isArray(list)) kids = list;
    } catch { kids = []; }
    // Dedupe reads every container (old pins sit under plexus-regions); new pins go under plexus-pins.
    const boxes = kids.filter((kid) => isContainerString(kid?.string));
    const container = boxes.find((kid) => String(kid?.string || "").trim() === PIN_CONTAINER_STRING) || null;
    const regions = [];
    for (const box of boxes) {
      for (const child of box?.children || []) {
        const region = parseRegion(child?.string || "");
        if (!region) continue;
        if (clipping && !clippingOfString(child?.string || "")) continue;
        if (skip && child?.uid === skip) continue;
        if (child?.uid) region.uid = child.uid;
        regions.push(region);
      }
    }
    const plan = planPinWrites({
      ...spec,
      regions,
      containerUid: container?.uid || "",
      pinUid: host.generateUid(),
    });
    if (plan.reused) return { uid: plan.uid, reused: true, created };
    let containerUid = container?.uid || "";
    let pinUid = plan.uid;
    for (const step of plan.creates) {
      const parentUid = step.role === "pin" && !step.parentUid ? containerUid : step.parentUid;
      if (!parentUid) return { uid: "", reused: false, created };
      const made = await host.createBlock({
        parentUid,
        order: "last",
        uid: step.uid || undefined,
        string: step.string,
        open: step.open,
        props: step.props,
      });
      const id = typeof made === "string" ? made : made?.uid || step.uid || "";
      if (id) created.push({ uid: id, parentUid, string: step.string, open: step.open, props: step.props ? clone(step.props) : undefined });
      if (step.role === "container") containerUid = id;
      if (step.role === "pin") pinUid = id || pinUid;
    }
    return { uid: pinUid, reused: false, created };
  }
  // True when a block other than cardUid refers to the pin (one bounded read). A read that fails counts as shared:
  // the pin is then never rewritten.
  function pinSharedWith(pinUid, cardUid) {
    let node = null;
    try { node = host.pullEntity?.(PIN_REFS_PULL, pinUid) || null; } catch { node = null; }
    if (!node) return true;
    const refs = Array.isArray(node[":block/_refs"]) ? node[":block/_refs"] : [];
    return refs.some((r) => r?.[":block/uid"] !== cardUid);
  }
  async function citePin(parentUid, pin) {
    if (!parentUid || !pin) return "";
    const made = await writePdfPin(pin);
    if (!made.uid) return "";
    const string = sourceAttrString(made.uid);
    if (!string) return made.uid;
    await host.createBlock({ parentUid, order: "last", string });
    return made.uid;
  }

  // Folded height is session memory. A resize while children are open is the unfolded size only.
  const kidsMemory = new Map();

  // ---- session object ----
  const session = {
    uid,
    host,
    settings,
    get board() { flushFanout(); return board; },
    get editEpoch() { return localEpoch; },
    get gone() { return gone; },
    asUser(userUid, fn, { maxWrites } = {}) {
      const prev = actingUser;
      const prevLimit = actingLimit;
      actingUser = typeof userUid === "string" && userUid ? userUid : null;
      actingLimit = Number.isFinite(maxWrites) && maxWrites > 0 ? maxWrites : null;
      try { return fn(session); } finally { actingUser = prev; actingLimit = prevLimit; }
    },
    get rects() { return rects; },
    get links() { flushFanout(); return visibleLinks; },
    get linksPromise() { return linkPromise ?? Promise.resolve(); },
    get coveredEdges() { flushFanout(); return covered; },
    get busy() { return busy; },
    get linkMode() { return linkMode; },

    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
      return () => listeners.get(name)?.delete(fn);
    },

    // The view calls this with the card uid while that card is open, and null when editing ends.
    setEditing(id) {
      editingUid = typeof id === "string" && id ? id : null;
      try { host.noteEditing?.(uid, editingUid); } catch { /* host */ }
      if (!editingUid) settleLocalEdit();
    },

    idle: () => { flushFanout(); return queue.idle(); },
    // W1-1: tell the listeners now about a burst still waiting for its fan-out (tests, and readers outside the view).
    flush: () => flushFanout(),
    // W1-1: how many times the listeners were told (one per publish, one per burst).
    fanoutCount: () => fanouts,

    setLinkMode(mode) {
      if (!LINK_MODES.includes(mode)) return;
      linkMode = mode;
      recomputeLinks(true);
      if (mode !== "off" && !allLinks.length) refreshLinks();
    },
    refreshLinks: () => refreshLinks(),

    layoutPatchHits() { return layoutPatchHits; },
    structuralPatchHits() { return structuralPatchHits; },
    sameBlockHits() { return sameBlockHits; },
    linkStats() { return { keyReads: linkKeyReads, refreshes: linkRefreshes, jobKept: linkJobKept }; },
    echoSkips() { return echoSkips; },

    // DC: `opts.at` (Map uid -> world top-left) places each card on its own; `opts.into` makes every card a member of
    // that section, wherever it lands (a drop chute). Still one transaction, one undo step.
    commitMove(uids, dx, dy, opts = null) {
      const each = opts?.at instanceof Map ? opts.at : null;
      const into = typeof opts?.into === "string" && board?.items.get(opts.into)?.type === "section" ? opts.into : null;
      if (!board || (!dx && !dy && !each)) return Promise.resolve();
      for (const id of uids || []) autoSizePending.delete(id);
      const { remember, track, custom, wrap } = dragUndo();
      const touched = [];
      const done = txn((t) => {
        if (notedSpeedFlags().layoutPatch !== false) layoutArmed = true;
        wrap(t);
        const top = topLevelOf(board, uids).filter((id) => {
          const item = board.items.get(id);
          return item && !item.pinned && !isItemLocked(item, board);
        });
        if (!top.length) return;
        for (const id of top) remember(id);
        const moved = new Map(rects);
        for (const id of top) {
          const r = rects.get(id);
          const p = each?.get(id);
          moved.set(id, p ? { ...r, x: p.x, y: p.y } : { ...r, x: r.x + dx, y: r.y + dy });
        }
        const plan = new Map(membershipPlan(board, top, moved).map((p) => [p.uid, p]));
        if (into) {
          for (const id of top) {
            const m = moved.get(id);
            const rel = toRelative(board, into, { x: m.x, y: m.y }, moved);
            plan.set(id, { uid: id, fromParent: board.items.get(id).parentUid, toParent: into, x: round1(rel.x), y: round1(rel.y) });
          }
        }
        // PXD-11: bands as the user saw them, before any write; a card in a bound lane is kept inside its band.
        const drops = planLaneDrops(top, plan, moved);
        const parents = [];
        for (const id of top) {
          const item = board.items.get(id);
          const p = plan.get(id);
          const s = drops.snap.get(id);
          const at = (v, d) => (d ? round1(v + d) : v);
          const stored = rawPlexus(id);
          const fitted = !Number.isFinite(stored?.w) && !Number.isFinite(stored?.h) ? autoFittedSizes.get(id) : null;
          const sizePatch = fitted ? { w: fitted.w, h: fitted.h } : null;
          if (p) {
            if (p.toParent !== item.parentUid) parents.push({ uid: id, from: item.parentUid, to: p.toParent });
            t.move(id, p.toParent, "last");
            t.props(id, itemPlexus(id, { x: at(p.x, s?.dx), y: at(p.y, s?.dy), ...sizePatch }));
          } else {
            const r = rects.get(id);
            const m = moved.get(id);
            const ex = each?.has(id) && r ? m.x - r.x : dx;
            const ey = each?.has(id) && r ? m.y - r.y : dy;
            t.props(id, itemPlexus(id, { x: at(item.x + ex, s?.dx), y: at(item.y + ey, s?.dy), ...sizePatch }));
          }
        }
        // PXD-11 value writes; their inverses go to track.undo for the custom undo of a big drag.
        for (const w of drops.writes) {
          const key = w.ref ? entityKey(w.ref) : null;
          if (w.ref) touched.push(w.ref);
          if (w.op === "string") {
            let prev = rawNode(w.uid)?.[STR];
            if (typeof prev !== "string") prev = laneResolve(w.uid);
            t.string(w.uid, w.string);
            if (typeof prev === "string") track.undo.push({ op: "string", uid: w.uid, string: prev });
            noteLaneWrite(key, { op: "string", uid: w.uid, string: w.string }, w.ref);
          } else if (w.op === "create") {
            const made = t.create({ parent: w.parent, string: w.string, order: "last" });
            track.undo.push({ op: "delete", uid: made });
            noteLaneWrite(key, { op: "create", uid: made, parent: w.parent, string: w.string }, w.ref);
          } else if (w.op === "delete") {
            const r = w.restore || {};
            t.del(w.uid);
            track.undo.push({ op: "create", uid: w.uid, parent: r.parent, order: Number.isFinite(r.order) ? r.order : "last", string: String(r.string ?? "") });
            noteLaneWrite(key, { op: "delete", uid: w.uid }, w.ref);
          }
        }
        runMoveHooks(t, parents, track);
        applyFit(t, top);
        if (flag("space-out", false)) spaceOutAfter(t, top);
      }, custom);
      if (!touched.length) return done;
      for (const ref of touched) { try { host.forgetAttrKids?.(ref); } catch { /* memo only */ } }
      // Settled: the host read now shows the write (or its failure), so the overlay patches go.
      return done.then((v) => { settleLane(touched); return v; }, (err) => { settleLane(touched); throw err; });
    },

    commitRects(list) {
      if (!board || !list?.length) return Promise.resolve();
      for (const r of list) {
        if (!r?.uid) continue;
        autoSizePending.delete(r.uid);
        const cur = board.items.get(r.uid);
        if (cur && Number.isFinite(r.w) && Math.round(r.w) !== Math.round(cur.w)) userResized.add(r.uid);
      }
      // E3: a height set by hand stays. The card no longer follows its text on edit exit until "Fit height" clears it.
      const fixes = (item, size, r) => !r?.keepAutoH && (Boolean(r?.pinH) || autoHeightItem(item)) && Math.round(size.h) !== Math.round(item.h);
      const { track, custom, wrap } = dragUndo();
      return txn((t) => {
        if (notedSpeedFlags().layoutPatch !== false) layoutArmed = true;
        wrap(t);
        const changedSections = [];
        const fitTouched = [];
        for (const r of list) {
          const item = board.items.get(r.uid);
          if (!item || item.pinned || isItemLocked(item, board)) continue;
          fitTouched.push(r.uid);
          const parentRect = item.parentUid === uid ? { x: 0, y: 0 } : rects.get(item.parentUid) ?? { x: 0, y: 0 };
          const size = clampSize(item.type, r.w ?? item.w, r.h ?? item.h, item);
          t.props(r.uid, itemPlexus(r.uid, {
            x: round1(r.x - parentRect.x),
            y: round1(r.y - parentRect.y),
            w: round1(size.w),
            h: round1(size.h),
            ...(fixes(item, size, r) ? { fixedH: true } : {}),
          }));
          if (item.type === "section") changedSections.push(r.uid);
        }
        if (changedSections.length) {
          t.sync();
          for (const sid of changedSections) {
            const plan = sectionAdoptPlan(board, sid, rects);
            const parents = plan.filter((p) => p.toParent !== board.items.get(p.uid)?.parentUid).map((p) => ({ uid: p.uid, from: board.items.get(p.uid).parentUid, to: p.toParent }));
            for (const p of plan) {
              t.move(p.uid, p.toParent, "last");
              t.props(p.uid, itemPlexus(p.uid, { x: p.x, y: p.y }));
            }
            runMoveHooks(t, parents, track);
            if (plan.length) t.sync();
          }
        }
        applyFit(t, fitTouched, { skip: changedSections });
      }, custom);
    },

    addPublicCard({ string, x, y } = {}) {
      return txn((t) => addPublicCard({
        string,
        x,
        y,
        boardUid: uid,
        create: (op) => t.create({
          parent: op.parent,
          string: op.string,
          plexus: serializeItemLayout({ x: op.x, y: op.y }),
        }),
      }));
    },

    createCard({ x, y, string = "", w, h, color, look } = {}) {
      return txn((t) => {
        const size = { w: w ?? DEFAULT_SIZES.card.w, h: h ?? DEFAULT_SIZES.card.h };
        const parent = containerAt(board, { x: x + size.w / 2, y: y + size.h / 2 }, { rects });
        const rel = toRelative(board, parent, { x, y }, rects);
        const layout = withCardLook({ x: rel.x, y: rel.y }, string);
        if (w !== undefined) layout.w = w;
        if (h !== undefined) layout.h = h;
        if (look === "block" || look === "card") layout.look = look;
        const tone = styleColor(color);
        if (tone) layout.color = tone;
        const id = t.create({ parent, string, plexus: serializeItemLayout(layout) });
        applyFit(t, [id]);
        return id;
      });
    },

    createTable({ x, y, w, h } = {}) {
      return txn((t) => {
        const size = { w: w ?? TABLE_SIZE.w, h: h ?? TABLE_SIZE.h };
        const parent = containerAt(board, { x: x + size.w / 2, y: y + size.h / 2 }, { rects });
        const rel = toRelative(board, parent, { x, y }, rects);
        const layout = { x: rel.x, y: rel.y, w: size.w, h: size.h };
        const id = appendTable(t, { parent, plexus: serializeItemLayout(layout) });
        applyFit(t, [id]);
        return id;
      });
    },

    // "extension" (default), "plain" or "off": how a parsed insert writes footnotes.
    footnoteFormat: footnoteFormatNow,

    // Next sibling of the PDF block. No props. Chunks of 400 bullets, 10 chunks max.
    // A PDF that is already a board card gets a note card beside it instead: a sibling
    // under the board would show up as a stray card.
    insertParsedBelow({ pdfUid, markdown, blockEstimate, pin } = {}) {
      if (destroyed || gone) return Promise.resolve(undefined);
      const plan = chunkParsedMarkdown(markdown, blockEstimate);
      if (!plan.ok) {
        emit("toast", { message: PARSE_TOO_LARGE });
        return Promise.resolve({ ok: false, reason: "too-large" });
      }
      if (!plan.chunks.length) return Promise.resolve({ ok: true, uids: [], writes: 0 });
      if (board?.items?.has?.(pdfUid)) {
        const nested = nestMarkdownUnderFirst(markdown);
        if (!String(nested).trim() || bulletCount(nested) === 0) return Promise.resolve({ ok: false, reason: "empty" });
        const item = board.items.get(pdfUid);
        const rect = rects.get(pdfUid) || { x: item?.x || 0, y: item?.y || 0, w: item?.w || DEFAULT_SIZES.card.w, h: item?.h || DEFAULT_SIZES.card.h };
        const size = clampSize("card", DEFAULT_SIZES.card.w, DEFAULT_SIZES.card.h);
        const gap = 40;
        let x = (Number(rect.x) || 0) + (Number(rect.w) || 0) + gap;
        let y = Number(rect.y) || 0;
        const others = [];
        for (const [id, r] of rects) if (id !== pdfUid && r) others.push(r);
        for (let guard = 0; guard < 200; guard += 1) {
          const blocker = others.find((o) => x < o.x + o.w && x + size.w > o.x && y < o.y + o.h && y + size.h > o.y);
          if (!blocker) break;
          y = (Number(blocker.y) || 0) + (Number(blocker.h) || 0) + gap;
        }
        const { parent, rel } = placeParsed(x, y, size.w, size.h);
        const order = insertOrder(parent);
        return runParsed(async () => {
          const fn = await settleFootnotes([markdown], { anchor: pdfUid, reserve: 2 });
          const body = fn ? nestMarkdownUnderFirst(fn.apply(markdown)) : nested;
          if (fn && bulletCount(body) === 0) return { ok: false, reason: "empty" };
          const plexus = serializeItemLayout(withCardLook({ x: rel.x, y: rel.y, w: size.w, h: size.h }, body));
          const roots = await host.fromMarkdown({ parentUid: parent, order, markdown: body });
          const uid = roots[0];
          if (!uid) return { ok: false, reason: "empty" };
          await host.updateProps(uid, plexus);
          if (pin) await citePin(uid, pin);
          repull();
          return { ok: true, uid, uids: [uid], path: "card" };
        });
      }
      const loc = host.blockLocation?.(pdfUid);
      if (!loc) return Promise.resolve({ ok: false, reason: "missing" });
      return runParsed(async () => {
        let order = loc.order + 1;
        const uids = [];
        let chunks = plan.chunks;
        const fn = await settleFootnotes([markdown], { anchor: pdfUid, reserve: plan.chunks.length });
        if (fn) {
          const again = chunkParsedMarkdown(fn.apply(markdown));
          if (again.ok) chunks = again.chunks;
        }
        for (const chunk of chunks) {
          const roots = await host.fromMarkdown({ parentUid: loc.parentUid, order, markdown: chunk });
          uids.push(...roots);
          order = advanceOrder(order, roots.length);
        }
        if (pin && uids[0]) await citePin(uids[0], pin);
        repull();
        return { ok: true, uids };
      });
    },

    // One note card. Children stay in the block tree; kids stays off unless the layout says so.
    insertParsedCard({ x, y, w, h, markdown, pin, sourceUid, sourceUids } = {}) {
      if (!board || destroyed || gone) return Promise.resolve(undefined);
      const copied = planCopiedSource({ markdown, source: sourceUid });
      const nested = nestMarkdownUnderFirst(copied.markdown);
      sourceUid = copied.sourceUid;
      if (!String(nested).trim() || bulletCount(nested) === 0) return Promise.resolve({ ok: false, reason: "empty" });
      const width = Number.isFinite(w) ? w : DEFAULT_SIZES.card.w;
      const height = Number.isFinite(h) ? h : DEFAULT_SIZES.card.h;
      const size = clampSize("card", width, height);
      const { parent, rel } = placeParsed(x, y, size.w, size.h);
      const order = insertOrder(parent);
      return runParsed(async () => {
        const fn = await settleFootnotes([copied.markdown], { reserve: 2 });
        const body = fn ? nestMarkdownUnderFirst(fn.apply(copied.markdown)) : nested;
        if (fn && bulletCount(body) === 0) return { ok: false, reason: "empty" };
        const plexus = serializeItemLayout(withCardLook({ x: rel.x, y: rel.y, w: size.w, h: size.h }, body));
        const roots = await host.fromMarkdown({ parentUid: parent, order, markdown: body });
        const uid = roots[0];
        if (!uid) return { ok: false, reason: "empty" };
        await host.updateProps(uid, plexus);
        if (pin) await citePin(uid, pin);
        else if (sourceUid && sourceAttrString(sourceUid)) await host.createBlock({ parentUid: uid, order: "last", string: sourceAttrString(sourceUid) });
        // An answer over several parts cites each one: one Source:: child per part.
        for (const extra of Array.isArray(sourceUids) ? sourceUids : []) {
          if (extra && sourceAttrString(extra)) await host.createBlock({ parentUid: uid, order: "last", string: sourceAttrString(extra) });
        }
        repull();
        return { ok: true, uid };
      });
    },

    // auto = grid when Roam Grid can createTableFromModel, otherwise native.
    // grid falls back to native when the API is missing. flat repeats covered cells.
    // notes: the parse's footnote blocks on the table's page ([{ id, mark, text }]) for cell marks.
    // The card is a folded caption block (caption: the parse's table caption, else "Table · N rows") with the table under it.
    insertParsedTable({ x, y, table, mode = "auto", notes, pin, caption, sourceUid } = {}) {
      if (!board || destroyed || gone) return Promise.resolve(undefined);
      const asked = mode === "grid" || mode === "native" || mode === "flat" ? mode : "auto";
      const format = footnoteFormatNow();
      let prep = format === "off" ? { table, notes: [] } : prepareTable(table, notes, { format });
      if (prep.notes.length > WRITE_BUDGET - 8) prep = prepareTable(table, notes, { format: "plain" });
      const defs = {};
      for (const note of prep.notes) defs[note.id] = { mark: note.mark, text: linkSafeText(flattenLine(note.text)) };
      const source = table;
      table = prep.table;
      const rawSize = parsedTableSize(prep.notes.length ? source : table);
      const size = clampSize("card", rawSize.w, rawSize.h);
      const { parent, rel } = placeParsed(x, y, size.w, size.h);
      const plexus = serializeItemLayout({ x: rel.x, y: rel.y, w: size.w, h: size.h });
      const order = insertOrder(parent);
      const tryGrid = asked === "grid" || (asked === "auto" && host.canCreateGridTable?.());
      const captionText = flattenLine(String(caption || "")).trim() || parsedTableCaption(source);
      return runParsed(async () => {
        const card = host.generateUid();
        await host.createBlock({ parentUid: parent, order, uid: card, string: captionText, props: { plexus }, open: false });
        let uid = null;
        let path = asked === "flat" ? "flat" : "native";
        const draft = asked === "flat" ? flatTableMarkdown(table) : nativeTableMarkdown(table);
        const fn = await settleFootnotes([draft], { reserve: 6, defs });
        const settled = (text) => (fn ? fn.apply(text) : text);
        if (tryGrid) {
          try {
            const spec = { ...toGridSpec(table), parentUid: card, order: 0 };
            if (fn) spec.rows = spec.rows.map((row) => row.map(settled));
            if (rawSize.widths) spec.widths = rawSize.widths;
            const info = await host.createGridTable(spec);
            if (info?.uid) { uid = info.uid; path = "grid"; }
          } catch {
            uid = null;
          }
        }
        if (!uid) {
          const roots = await host.fromMarkdown({ parentUid: card, order: 0, markdown: settled(draft) });
          uid = roots[0] || null;
          path = asked === "flat" ? "flat" : "native";
        }
        if (!uid) {
          await host.deleteBlock(card);
          return { ok: false, reason: "empty" };
        }
        // The Source:: line stays under the table block, so the caption keeps exactly one child.
        if (pin) await citePin(uid, pin);
        else if (sourceUid && sourceAttrString(sourceUid)) await host.createBlock({ parentUid: uid, order: "last", string: sourceAttrString(sourceUid) });
        repull();
        return { ok: true, uid: card, tableUid: uid, path, w: size.w, h: size.h };
      });
    },

    // One card per section, stacked down from the drop point. Cap keeps one undo step.
    sendParsedToBoard({ x, y, sections, pin } = {}) {
      if (!board || destroyed || gone) return Promise.resolve(undefined);
      const list = Array.isArray(sections) ? sections.filter((section) => section && String(section.markdown ?? "").trim()) : [];
      if (!list.length) return Promise.resolve({ ok: true, uids: [], writes: 0 });
      const capped = capBulk(list, emit, PARSE_SECTION_CAP);
      const cardH = DEFAULT_SIZES.card.h;
      const cardW = DEFAULT_SIZES.card.w;
      return runParsed(async () => {
        const uids = [];
        let orderParent = null;
        let orderCursor = null;
        const fn = await settleFootnotes(capped.map((section) => section.markdown), { reserve: capped.length * 2 });
        for (let i = 0; i < capped.length; i += 1) {
          const nested = nestMarkdownUnderFirst(fn ? fn.apply(capped[i].markdown) : capped[i].markdown);
          if (bulletCount(nested) === 0) continue;
          const py = y + i * (cardH + SECTION_GAP);
          const size = clampSize("card", cardW, cardH);
          const { parent, rel } = placeParsed(x, py, size.w, size.h);
          const layout = withCardLook({ x: rel.x, y: rel.y, w: size.w, h: size.h }, nested);
          const plexus = serializeItemLayout(layout);
          let order;
          if (orderParent === parent && orderCursor != null) order = orderCursor;
          else {
            order = insertOrder(parent);
            orderParent = parent;
            orderCursor = order;
          }
          const roots = await host.fromMarkdown({ parentUid: parent, order, markdown: nested });
          const uid = roots[0];
          if (!uid) continue;
          await host.updateProps(uid, plexus);
          uids.push(uid);
          orderCursor = advanceOrder(order, roots.length);
          orderParent = parent;
        }
        if (pin && uids[0]) await citePin(uids[0], pin);
        repull();
        return { ok: true, uids };
      });
    },

    // Poster P3: the record blocks of one print, under the board or the PDF block: the collapsed "Print sheets"
    // block once, then one child per sheet. The whole print is one undo step.
    writeSheets({ targetUid, records } = {}) {
      if (destroyed || gone) return Promise.resolve({ ok: false, reason: "gone" });
      if (!targetUid || !records?.length) return Promise.resolve({ ok: false, reason: "empty" });
      return runParsed(async () => {
        const kids = host.outlineKids?.([targetUid])?.get(targetUid) || [];
        let box = kids.find((kid) => kid.string.trim() === SHEET_CONTAINER)?.uid || "";
        if (!box) {
          box = host.generateUid();
          await host.createBlock({ parentUid: targetUid, order: "last", uid: box, string: SHEET_CONTAINER, open: false, props: { plexus: { type: SHEET_TYPE } } });
        }
        const uids = [];
        for (const record of records) {
          const id = host.generateUid();
          await host.createBlock({ parentUid: box, order: "last", uid: id, string: record.string, props: record.props });
          uids.push(id);
        }
        if (targetUid === uid) repull();
        return { ok: true, uids, boxUid: box };
      });
    },

    // Poster P4: the fingerprints earlier lifts of one sheet (its record uid) left on this board: every block of the
    // board tree, items and connections alike, whose plexus carries a lift tag for that sheet, with that block's uid
    // (the caller checks the block still exists: an Undo may not have reached this tree yet). Reads only.
    liftedOnBoard(sheetUid) {
      const out = [];
      if (!sheetUid || !raw) return out;
      const walk = (node, depth) => {
        if (depth > 40) return;
        for (const kid of kidsOf(node)) {
          const lift = readPlexus(kid[PROPS])?.lift;
          if (lift && lift.sheet === sheetUid) {
            for (const f of Array.isArray(lift.fp) ? lift.fp : lift.fp ? [lift.fp] : []) out.push({ k: f.k, b: f.b, uid: kid[UID] });
          }
          walk(kid, depth + 1);
        }
      };
      walk(raw, 0);
      return out;
    },

    // Poster P4: everything one Apply of a lift writes, as ONE undo step. items: [{ key, string, rect (world),
    // layout (serializeItemLayout fields), lift }] (ink and note cards); edges: [{ from: { uid } | { key }, to, lift }];
    // external: [{ uid, parentUid, string, order, props }] creates outside the board (highlights on a PDF's page), in
    // order: one whose parent failed is skipped. landing: [{ uid, fp }]: the external blocks that carry a fingerprint;
    // the record's `lifted` gets only those that landed. photo: { file } to upload and keep under the record, or
    // { url } of a picture already in the graph. Returns { ok, landed: [uid], keys: { key: uid }, failed }.
    // L7: an edge may carry `label` (its connection text); an external create may carry `needs: [uid]`, blocks of this
    // write it refers to (it is skipped when one of them failed); attrs: [{ key, links: [{ label, uid }] }] are
    // `label:: ((uid))` blocks under a new card (key), made last through the attribute model. MN-13: an external op
    // { type: "update", uid, string, expect } rewrites a block string (it counts as landed when it worked). PF-2: only
    // over `expect`, the string the plan read: a block that reads otherwise now, or that Roam has open in its editor,
    // is skipped and returned in `stale`; an update without `expect` is refused (counted as failed).
    writeLift({ sheetUid, items = [], edges = [], external = [], landing = [], attrs = [], photo = null, photoKeys = [], dateTitle = "" } = {}) {
      if (!board || destroyed || gone) return Promise.resolve({ ok: false, reason: "gone" });
      if (!sheetUid) return Promise.resolve({ ok: false, reason: "empty" });
      return runParsed(async () => {
        const keys = new Map();
        const landed = new Set();
        let failed = 0;
        for (const item of items) {
          const r = item.rect;
          const { parent, rel } = placeParsed(r.x, r.y, r.w, r.h);
          const id = host.generateUid();
          const plexus = { ...serializeItemLayout({ ...item.layout, x: round1(rel.x), y: round1(rel.y), w: round1(r.w), h: round1(r.h) }), ...(item.lift ? { lift: item.lift } : {}) };
          try {
            await host.createBlock({ parentUid: parent, order: "last", uid: id, string: item.string, props: { plexus } });
            keys.set(item.key, id);
          } catch { failed += 1; }
        }
        const endOf = (end) => (end?.uid && board.items.has(end.uid) ? end.uid : end?.key ? keys.get(end.key) || "" : "");
        let box = "";
        for (const edge of edges) {
          const from = endOf(edge.from);
          const to = endOf(edge.to);
          if (!from || !to || from === to) { failed += 1; continue; }
          try {
            if (!box) {
              box = board.containerUid || kidsOf(raw).find((k) => readPlexus(k[PROPS])?.type === "edges")?.[UID] || "";
              if (!box) {
                box = host.generateUid();
                await host.createBlock({ parentUid: uid, order: "last", uid: box, string: "Connections", open: false, props: { plexus: { type: "edges" } } });
              }
            }
            const props = serializeEdge({ from, to, dir: "one" });
            const label = checkLiftLinkLabel(edge.label ?? "", passNames());
            await host.createBlock({ parentUid: box, order: "last", string: edgeStringFor(from, to, "one", label.ok ? label.label : "", undefined, undefined), props: { plexus: { ...props, ...(edge.lift ? { lift: edge.lift } : {}) } } });
          } catch { failed += 1; }
        }
        const dead = new Set();
        const stale = [];
        const updates = external.filter((op) => op.type === "update" && typeof op.expect === "string");
        let now = new Map();
        try { now = updates.length ? host.blockStrings(updates.map((op) => op.uid), { fresh: true }) : now; } catch { now = new Map(); }
        let editing = "";
        try { editing = updates.length ? host.focusedBlockUid?.() || "" : ""; } catch { editing = ""; }
        for (const op of external) {
          // MN-13: a text lift also rewrites block strings (^^highlights^^ on a Roam page).
          if (op.type === "update") {
            if (typeof op.expect !== "string") { failed += 1; continue; }
            if (now.get(op.uid) !== op.expect || op.uid === editing) { stale.push(op.uid); continue; }
            try {
              await host.updateString(op.uid, op.string);
              landed.add(op.uid);
            } catch { failed += 1; }
            continue;
          }
          if (dead.has(op.parentUid) || (Array.isArray(op.needs) && op.needs.some((n) => dead.has(n)))) { dead.add(op.uid); continue; }
          try {
            await host.createBlock({ parentUid: op.parentUid, order: op.order ?? "last", uid: op.uid, string: op.string, ...(op.props ? { props: op.props } : {}) });
            landed.add(op.uid);
          } catch {
            dead.add(op.uid);
            failed += 1;
          }
        }
        for (const a of attrs) {
          const home = keys.get(a.key);
          if (!home) continue;
          const pass = passNames();
          const list = (a.links || []).filter((l) => l?.uid && !dead.has(l.uid) && checkLiftLinkLabel(l.label, pass).ok);
          for (const op of linkAttrOps({ links: list, home, generateUid: () => host.generateUid(), passThrough: pass })) {
            try { await host.createBlock({ parentUid: op.parentUid, order: "last", uid: op.uid, string: op.string }); } catch { failed += 1; }
          }
        }
        // The record: what earlier lifts listed and still exists, plus what landed now (never a failed write).
        const plexus = readPlexus(host.pullProps?.(sheetUid)) || {};
        const sheet = plexus.sheet && typeof plexus.sheet === "object" ? plexus.sheet : null;
        const fresh = landing.filter((l) => landed.has(l.uid) && l.fp);
        // F2-4: the photo's keys (content hash, URL) go on the record, so the same photo lifted again adds nothing.
        const keysIn = (photoKeys || []).filter((k) => typeof k === "string" && k);
        if (sheet && (fresh.length || Array.isArray(sheet.lifted) || keysIn.length)) {
          const exists = (id) => { try { return host.blockExists?.(id) !== false; } catch { return true; } };
          const before = (Array.isArray(sheet.lifted) ? sheet.lifted : []).filter((e) => typeof e?.uid === "string" && exists(e.uid));
          const half = (n) => Math.round(n * 2) / 2;
          const lifted = [...before, ...fresh.map((l) => ({ k: l.fp.k, b: l.fp.b.map(half), uid: l.uid }))].slice(-LIFT_CAP);
          const had = Array.isArray(sheet.photos) ? sheet.photos.filter((k) => typeof k === "string") : [];
          const photos = [...had, ...keysIn.filter((k) => !had.includes(k))].slice(-PHOTO_KEYS_CAP);
          try { await host.updateProps(sheetUid, { ...plexus, sheet: { ...sheet, lifted, ...(photos.length ? { photos } : {}) } }); } catch { failed += 1; }
        }
        let photoUid = "";
        if (photo) {
          try {
            const url = photo.url || (photo.file ? await host.uploadFile(photo.file) : "");
            if (url) {
              photoUid = host.generateUid();
              await host.createBlock({ parentUid: sheetUid, order: "last", uid: photoUid, string: `![Lifted photo](${url})${dateTitle ? ` [[${dateTitle}]]` : ""}` });
            }
          } catch { failed += 1; photoUid = ""; }
        }
        repull();
        return { ok: true, landed: [...landed], keys: Object.fromEntries(keys), failed, photoUid, stale };
      });
    },

    // Poster P7: the board's highlight rules (plexus.hlRules), [] when off. Reads only.
    hlRules() {
      if (!board || destroyed || gone) return [];
      return readHlRules(rawPlexus(uid));
    },

    // Poster P7: save the board's highlight rules (an empty list turns them off). One props write, one undo step.
    setHlRules(rules) {
      const back = [];
      const custom = {
        async undo() { await execute(back); },
        async redo() { await execute(custom.forward); },
      };
      return txn((t) => {
        const base = rawPlexus(uid);
        const next = withHlRules(base, rules);
        if (stable(next) !== stable(base)) {
          back.push({ op: "props", uid, plexus: base });
          t.props(uid, next);
        }
        return true;
      }, custom);
    },

    // Poster P7: the uid of the result card a highlight already has on this board (any block of the board tree whose
    // plexus carries hlAct.uid === hlUid; with action, only that action's), or "". Reads only.
    hlResultFor(hlUid, action = "") {
      if (!hlUid || !raw) return "";
      let found = "";
      const walk = (node, depth) => {
        if (found || depth > 40) return;
        for (const kid of kidsOf(node)) {
          const tag = hlResultOf(readPlexus(kid[PROPS]));
          if (tag && tag.uid === hlUid && (!action || tag.action === action)) { found = kid[UID]; return; }
          walk(kid, depth + 1);
        }
      };
      walk(raw, 0);
      return found;
    },

    // Poster P7: the cards one highlight action makes, as ONE undo step. cards: [{ x, y, w, h, string, children:
    // [{ string, children }], look }] at world positions; each carries hlAct { uid: hlUid, action } and gets an arrow
    // from anchorUid (a board item) when given. A failed write takes back everything this call made (still inside
    // the same group), so a failed run leaves no card. Returns { ok, uids } or { ok: false, reason }.
    writeHlResult({ hlUid, action, anchorUid = "", cards = [] } = {}) {
      if (!board || destroyed || gone) return Promise.resolve({ ok: false, reason: "gone" });
      if (!hlUid || !HL_ACTIONS.includes(action) || !cards.length) return Promise.resolve({ ok: false, reason: "empty" });
      return runParsed(async () => {
        const made = [];
        const cardUids = [];
        const tag = { [HL_RESULT_KEY]: { uid: hlUid, action } };
        try {
          const writeKids = async (parentUid, kids, depth) => {
            for (const kid of Array.isArray(kids) ? kids : []) {
              const id = host.generateUid();
              await host.createBlock({ parentUid, order: "last", uid: id, string: String(kid.string ?? "") });
              if (depth < 4 && kid.children?.length) await writeKids(id, kid.children, depth + 1);
            }
          };
          const anchor = anchorUid && board.items.has(anchorUid) ? anchorUid : "";
          let box = "";
          for (const card of cards.slice(0, 3)) {
            const w = Number.isFinite(card.w) ? card.w : DEFAULT_SIZES.card.w;
            const h = Number.isFinite(card.h) ? card.h : DEFAULT_SIZES.card.h;
            const { parent, rel } = placeParsed(card.x, card.y, w, h);
            const id = host.generateUid();
            const layout = card.look === false ? { x: round1(rel.x), y: round1(rel.y), w, h } : withCardLook({ x: round1(rel.x), y: round1(rel.y), w, h }, String(card.string ?? ""));
            const plexus = { ...serializeItemLayout(layout), ...tag };
            await host.createBlock({ parentUid: parent, order: insertOrder(parent), uid: id, string: String(card.string ?? ""), props: { plexus } });
            made.push(id);
            cardUids.push(id);
            await writeKids(id, card.children, 1);
            if (!anchor) continue;
            if (!box) {
              box = board.containerUid || kidsOf(raw).find((k) => readPlexus(k[PROPS])?.type === "edges")?.[UID] || "";
              if (!box) {
                box = host.generateUid();
                await host.createBlock({ parentUid: uid, order: "last", uid: box, string: "Connections", open: false, props: { plexus: { type: "edges" } } });
                made.push(box);
              }
            }
            const edge = host.generateUid();
            await host.createBlock({ parentUid: box, order: "last", uid: edge, string: edgeStringFor(anchor, id, "one", "", undefined, undefined), props: { plexus: { ...serializeEdge({ from: anchor, to: id, dir: "one" }), ...tag } } });
            made.push(edge);
          }
        } catch {
          for (const id of made.slice().reverse()) {
            try { await host.deleteBlock(id); } catch { /* gone with its parent */ }
          }
          repull();
          return { ok: false, reason: "write-failed" };
        }
        repull();
        return { ok: true, uids: cardUids };
      });
    },

    // Copy with source. The pin (and its container, when missing) is the whole undo step.
    ensurePdfPin(spec) {
      if (destroyed || gone) return Promise.resolve({ ok: false, reason: "gone" });
      return runParsed(async () => {
        const before = Number(host.stats?.writes) || 0;
        const made = await writePdfPin(spec);
        const writes = Math.max(0, (Number(host.stats?.writes) || 0) - before);
        return { ok: Boolean(made.uid), uid: made.uid || "", reused: Boolean(made.reused), writes };
      });
    },

    // Poster P2: the pin (when new) and the card that shows it are one undo step.
    makeClipping({ pin, x, y, pageSize, hlUid } = {}) {
      if (!board || destroyed || gone) return Promise.resolve({ ok: false, reason: "gone" });
      if (!pin?.pdfUid || !Array.isArray(pin.frac)) return Promise.resolve({ ok: false, reason: "empty" });
      const wanted = clipCardSize(pin.frac, pageSize);
      const size = clampSize("card", wanted.w, wanted.h);
      const { parent, rel } = placeParsed(Number.isFinite(x) ? x : 0, Number.isFinite(y) ? y : 0, size.w, size.h);
      const order = insertOrder(parent);
      return runParsed(async () => {
        const made = await writePdfPin(pin, { clipping: true });
        if (!made.uid) return { ok: false, reason: "no-pin" };
        const card = host.generateUid();
        const layout = serializeItemLayout({ x: rel.x, y: rel.y, w: size.w, h: size.h });
        const plexus = hlUid ? { ...layout, clipOf: hlUid } : layout;
        await host.createBlock({ parentUid: parent, order, uid: card, string: `((${made.uid}))`, props: { plexus } });
        repull();
        return { ok: true, uid: card, pinUid: made.uid };
      });
    },

    // A clipping's handles rewrite the pin's rectangle and the card's size together. A pin another block refers to
    // (a second clipping, a quote card's source) is left as it is: this card gets a pin of its own, in the same undo step.
    reshapeClipping({ cardUid, pinUid, frac, w, h } = {}) {
      if (!board?.items.has(cardUid)) return Promise.resolve(undefined);
      let region = null;
      try { region = parseRegion(host.blockString?.(pinUid) || ""); } catch { region = null; }
      if (region?.kind !== "pdf" || !Array.isArray(frac)) return Promise.resolve(undefined);
      if (pinSharedWith(pinUid, cardUid)) {
        if (destroyed || gone) return Promise.resolve(undefined);
        return runParsed(async () => {
          const made = await writePdfPin({ pdfUid: region.drawingUid, page: region.pg, frac, caption: region.caption || "" }, { clipping: true, skip: pinUid });
          if (!made.uid) return { ok: false, reason: "no-pin" };
          await host.updateString(cardUid, `((${made.uid}))`);
          await host.updateProps(cardUid, itemPlexus(cardUid, { w, h }));
          repull();
          return { ok: true, uid: cardUid, pinUid: made.uid };
        });
      }
      const string = serializeRegion({ ...region, f: frac });
      return txn((t) => {
        t.string(pinUid, string);
        t.props(cardUid, itemPlexus(cardUid, { w, h }));
      });
    },

    // The highlight a clipping card was made from, or "".
    clipOfCard(cardUid) {
      const value = rawPlexus(cardUid).clipOf;
      return typeof value === "string" ? value : "";
    },

    // Rewrites the clipping's highlight so it covers the clipping's rectangle: one write, one undo step.
    setHighlightExtent(cardUid) {
      if (!board?.items.has(cardUid) || destroyed || gone) return Promise.resolve({ ok: false, reason: "gone" });
      const hlUid = this.clipOfCard(cardUid);
      const item = board.items.get(cardUid);
      const clip = item?.target?.kind === "block" ? clippingOfString(host.blockString?.(item.target.uid) || "") : null;
      if (!hlUid || !clip) return Promise.resolve({ ok: false, reason: "empty" });
      return runParsed(async () => {
        const position = extentPosition(host.pullProps?.(hlUid)?.["pdf-highlight"], clip.page, clip.frac);
        if (!position) return { ok: false, reason: "no-highlight" };
        await host.updateHighlightPosition(hlUid, position);
        return { ok: true, uid: hlUid, page: clip.page };
      });
    },

    showAsClipping(cardUid, { hlUid, pin } = {}) {
      if (!board?.items.has(cardUid) || destroyed || gone || !hlUid) return Promise.resolve({ ok: false, reason: "gone" });
      if (!pin?.pdfUid || !Array.isArray(pin.frac)) return Promise.resolve({ ok: false, reason: "empty" });
      return runParsed(async () => {
        const made = await writePdfPin(pin, { clipping: true });
        if (!made.uid) return { ok: false, reason: "no-pin" };
        await host.updateString(cardUid, `((${made.uid}))`);
        await host.updateProps(cardUid, { ...itemPlexus(cardUid, {}), clipOf: hlUid });
        repull();
        return { ok: true, uid: cardUid, pinUid: made.uid };
      });
    },

    showAsHighlight(cardUid) {
      const hlUid = board?.items.has(cardUid) ? this.clipOfCard(cardUid) : "";
      if (!hlUid) return Promise.resolve(undefined);
      const plexus = itemPlexus(cardUid, {});
      delete plexus.clipOf;
      return txn((t) => {
        t.string(cardUid, `((${hlUid}))`);
        t.props(cardUid, plexus);
      });
    },

    // The figure file and its pin are one undo. Redo recreates the pin and reuses the file url.
    // A failed pin deletes the upload and leaves no undo step.
    copyFigureFile({ spec, file } = {}) {
      if (destroyed || gone) return Promise.resolve({ ok: false, reason: "gone" });
      if (!file && !spec?.pdfUid) return Promise.resolve({ ok: false, reason: "empty" });
      const run = host.group ? (fn) => host.group(fn, "figure") : (fn) => fn();
      return queue.run(() => run(async () => {
        const created = [];
        let uploadedUrl = "";
        const dropUndo = () => {
          try { host.setCustomUndo?.(null); } catch { /* host */ }
        };
        const discardUpload = async () => {
          if (!uploadedUrl) return;
          const url = uploadedUrl;
          uploadedUrl = "";
          try { await host.deleteFile?.(url); } catch { /* already gone */ }
        };
        const discardBlocks = async () => {
          for (const row of created.splice(0).reverse()) {
            if (!row?.uid) continue;
            try { await host.deleteBlock(row.uid); } catch { /* already gone */ }
          }
        };
        const custom = {
          async undo() {
            for (const row of created.slice().reverse()) {
              if (!row?.uid) continue;
              try { await host.deleteBlock(row.uid); } catch { /* already gone */ }
            }
          },
          async redo() {
            for (const row of created) {
              try {
                await host.createBlock({
                  parentUid: row.parentUid,
                  order: "last",
                  uid: row.uid,
                  string: row.string,
                  open: row.open,
                  props: row.props,
                });
              } catch { /* already there */ }
            }
          },
        };
        try { host.setCustomUndo?.(custom); } catch { /* host */ }
        if (file) {
          try { uploadedUrl = String(await host.uploadFile(file) || ""); }
          catch {
            dropUndo();
            return { ok: false, uid: "", url: "", reused: false, reason: "upload-failed" };
          }
        }
        let made = { uid: "", reused: false, created: [] };
        if (spec?.pdfUid) {
          try { made = await writePdfPin(spec) || made; }
          catch {
            await discardUpload();
            await discardBlocks();
            dropUndo();
            return { ok: false, uid: "", url: "", reused: false, reason: "write-failed" };
          }
          for (const row of made.created || []) created.push(row);
        }
        if (spec?.pdfUid && !made.uid) {
          await discardUpload();
          await discardBlocks();
          dropUndo();
          return { ok: false, uid: "", url: "", reused: false };
        }
        // A reused pin was not created here, so its undo must not delete that pin.
        // A copy that created nothing must not spend an undo step.
        if (created.length || made.reused) {
          try { host.noteGroupedWrite?.("upload"); } catch { /* host */ }
        } else dropUndo();
        return { ok: true, uid: made.uid || "", url: uploadedUrl, reused: Boolean(made.reused) };
      }));
    },

    // Notes a kept read on the PDF block's props: one write, one undo step. Nothing else changes.
    noteRead(blockUid, entry) {
      if (destroyed || gone) return Promise.resolve({ ok: false, reason: "gone" });
      return runParsed(async () => {
        const reads = mergeReads(host.pullProps(blockUid)?.[READS_KEY], entry);
        await host.updateReads(blockUid, reads);
        return { ok: true, writes: 1 };
      });
    },

    createText({ x, y, string = "", look, w, h, color, shape } = {}) {
      return txn((t) => {
        const sticky = look === "sticky";
        const dw = sticky ? STICKY_SIZE.w : DEFAULT_SIZES.text.w;
        const dh = sticky ? STICKY_SIZE.h : DEFAULT_SIZES.text.h;
        const size = { w: typeof w === "number" ? w : dw, h: typeof h === "number" ? h : dh };
        const parent = containerAt(board, { x: x + size.w / 2, y: y + size.h / 2 }, { rects });
        const rel = toRelative(board, parent, { x, y }, rects);
        const layout = { type: "text", x: rel.x, y: rel.y };
        if (sticky || typeof w === "number") layout.w = size.w;
        if (sticky || typeof h === "number") layout.h = size.h;
        if (sticky) {
          layout.look = "sticky";
          layout.color = styleColor(color) || STICKY_COLOR;
        }
        if (isShape(shape)) layout.shape = shape;
        const id = t.create({ parent, string, plexus: serializeItemLayout(layout) });
        applyFit(t, [id]);
        return id;
      });
    },

    // DC: a drop chute for `target` (a section, or a nested whiteboard card) centred on `point`: one text block holding
    // ((target)) with plexus.chute. Never inside its own target. One write, one undo step. Resolves the new uid or null.
    createChute({ target, point } = {}) {
      const item = board?.items.get(target);
      if (!chuteTargetOk(item)) return Promise.resolve(null);
      const p = point && Number.isFinite(point.x) && Number.isFinite(point.y) ? point : { x: 0, y: 0 };
      const size = chuteSize(chuteInfo(board.items, target).title);
      return txn((t) => {
        const x = p.x - size.w / 2;
        const y = p.y - size.h / 2;
        const parent = containerAt(board, p, { exclude: new Set([target]), rects });
        const rel = toRelative(board, parent, { x, y }, rects);
        const plexus = { ...serializeItemLayout({ type: "text", x: rel.x, y: rel.y, w: size.w, h: size.h, fixedH: true }), chute: true };
        const id = t.create({ parent, string: chuteString(target), plexus });
        applyFit(t, [id]);
        return id;
      });
    },

    // S1-a: a shape centred on `point` (world), at its kind's default size unless `size` is given. One undo step.
    // For the Add menu and the Shape tool.
    createShapeAt({ shape = "rectangle", point, size } = {}) {
      const kind = isShape(shape) ? shape : "rectangle";
      const def = shapeDefaultSize(kind);
      const w = Number.isFinite(size?.w) && size.w > 0 ? size.w : def.w;
      const h = Number.isFinite(size?.h) && size.h > 0 ? size.h : def.h;
      const p = point && Number.isFinite(point.x) && Number.isFinite(point.y) ? point : { x: 0, y: 0 };
      return session.createText({ x: p.x - w / 2, y: p.y - h / 2, w, h, shape: kind });
    },

    // ---- S1-b: mind maps. A map is a card whose outline is the tree; every node is an ordinary Roam block. ----

    // The root's size for the placement ghost: an empty root pill.
    mindMapPlaceSize() {
      const size = nodeSize("Central topic", 0);
      return { w: size.w, h: size.h };
    },

    // A new map centred on `point` (world): one root block, one write, one undo step.
    createMindMapAt({ point, string = "" } = {}) {
      const p = point && Number.isFinite(point.x) && Number.isFinite(point.y) ? point : { x: 0, y: 0 };
      const size = session.mindMapPlaceSize();
      return txn((t) => {
        const parent = containerAt(board, p, { rects });
        const rel = toRelative(board, parent, { x: p.x - size.w / 2, y: p.y - size.h / 2 }, rects);
        const id = t.create({ parent, string, plexus: serializeItemLayout({ type: "card", x: rel.x, y: rel.y, mind: {} }) });
        applyFit(t, [id]);
        return id;
      });
    },

    // "Show as mind map" / "Show as card": one props write. The outline is not touched. Turning a map back into a
    // card puts the card where the frame was, at the default card size.
    toggleMindMap(id) {
      const item = board?.items.get(id);
      if (!item || item.type !== "card" || (item.kind !== "note" && item.kind !== "block") || item.tableUid) return Promise.resolve(false);
      return txn((t) => {
        // Q3: the card shows the outline the map drew (its children open in the card), not a bare title with "▸ N",
        // and starts tall enough for the rows the map showed (about one row a node, capped), so they are not cut off.
        if (item.mind) {
          const rows = Math.max(1, item.mindLayout?.order?.length || 1);
          const h = Math.min(MIND_CARD_MAX_H, Math.max(DEFAULT_CARD_H, 44 + rows * 28));
          t.props(id, itemPlexus(id, { mind: null, x: item.x, y: item.y, w: undefined, h, fixedH: false, kids: true }));
        }
        else {
          // Q3: the map's frame lands where the card was. The stored point is the root's, and the frame reaches above
          // and left of it, so without this offset each card ↔ map round trip crept up and left on the board.
          const lay = mindLayout({ uid: id, string: item.string, children: item.content || [], open: true }, {}, { refText: peekText });
          const x = round1(item.x - (lay.bounds.x - MIND_PAD));
          const y = round1(item.y - (lay.bounds.y - MIND_PAD));
          t.props(id, itemPlexus(id, { mind: {}, x, y, w: undefined, h: undefined, fixedH: undefined }));
        }
        return true;
      });
    },

    // Direction, spacing or colours of a map (Rotate mind map flips dir). One props write.
    setMind(id, patch = {}) {
      const item = board?.items.get(id);
      if (!item?.mind) return Promise.resolve(false);
      const next = writeMind({ ...readMind(item.mind), ...patch });
      return txn((t) => {
        t.props(id, itemPlexus(id, { mind: next }));
        return true;
      });
    },

    // The map a node belongs to (the card uid), or "" when the block is not inside a map on this board.
    mindOwner(nodeUid) {
      let id = nodeUid;
      for (let i = 0; id && i < 200; i += 1) {
        const item = board?.items.get(id);
        if (item) return item.mind ? id : "";
        id = ix().get(id)?.parent?.[UID] || "";
        if (id === uid) return "";
      }
      return "";
    },

    // Tab: a new last child. A closed parent opens so the new node shows. One undo step.
    addMindChild(nodeUid, { string = "" } = {}) {
      if (!session.mindOwner(nodeUid) || !rawNode(nodeUid)) return Promise.resolve(null);
      const closed = rawNode(nodeUid)[OPEN] === false;
      return txn((t) => {
        const child = t.create({ parent: nodeUid, string, order: "last" });
        if (closed) t.open(nodeUid, true);
        return child;
      });
    },

    // Enter: a sibling right below (or, with above, right above). The root has no siblings.
    addMindSibling(nodeUid, { above = false, string = "" } = {}) {
      const owner = session.mindOwner(nodeUid);
      if (!owner || owner === nodeUid) return Promise.resolve(null);
      const parent = ix().get(nodeUid)?.parent?.[UID];
      if (!parent) return Promise.resolve(null);
      const at = kidsOf(rawNode(parent)).findIndex((k) => k[UID] === nodeUid);
      if (at < 0) return Promise.resolve(null);
      return txn((t) => t.create({ parent, string, order: above ? at : at + 1 }));
    },

    // Delete a node with its whole subtree: one undo step. The root goes with the card's own delete, not here.
    deleteMindNode(nodeUid) {
      const owner = session.mindOwner(nodeUid);
      if (!owner || owner === nodeUid) return Promise.resolve(false);
      return txn((t) => { t.del(nodeUid); return true; });
    },

    // Drag and drop: re-parent or reorder. `order` counts the parent's children as they are now (the dragged node
    // still in place) or is "last". Never into its own subtree, never the root, never out of its map.
    moveMindNode(nodeUid, parentUid, order = "last") {
      const owner = session.mindOwner(nodeUid);
      if (!owner || owner === nodeUid || !rawNode(parentUid)) return Promise.resolve(false);
      if (parentUid !== owner && session.mindOwner(parentUid) !== owner) return Promise.resolve(false);
      for (let id = parentUid; id; id = ix().get(id)?.parent?.[UID]) {
        if (id === nodeUid) return Promise.resolve(false);
        if (id === owner) break;
      }
      const from = ix().get(nodeUid)?.parent?.[UID];
      const kids = kidsOf(rawNode(parentUid)).map((k) => k[UID]);
      const at = kids.indexOf(nodeUid);
      const closed = rawNode(parentUid)[OPEN] === false;
      return txn((t) => {
        if (from === parentUid && at >= 0 && order !== "last" && Number(order) > at) {
          // Roam reads a numeric order before the block leaves its place, this model after it. Up moves and "last"
          // agree in both, so a move further down the same parent goes to the end and then back up.
          t.move(nodeUid, parentUid, "last");
          if (Number(order) < kids.length) t.move(nodeUid, parentUid, Number(order) - 1);
        } else {
          t.move(nodeUid, parentUid, order);
        }
        if (closed) t.open(parentUid, true);
        return true;
      });
    },

    // Cmd/Ctrl+Up and Down: one place among the siblings. Down moves the next sibling up instead (an up move).
    reorderMindNode(nodeUid, step) {
      const owner = session.mindOwner(nodeUid);
      if (!owner || owner === nodeUid) return Promise.resolve(false);
      const parent = ix().get(nodeUid)?.parent?.[UID];
      const kids = kidsOf(rawNode(parent)).map((k) => k[UID]);
      const at = kids.indexOf(nodeUid);
      if (at < 0) return Promise.resolve(false);
      if (step < 0 && at > 0) return txn((t) => { t.move(nodeUid, parent, at - 1); return true; });
      if (step > 0 && at < kids.length - 1) return txn((t) => { t.move(kids[at + 1], parent, at); return true; });
      return Promise.resolve(false);
    },

    // "Copy branch as outline": the node's subtree as indented Roam text. No write.
    mindBranchText(nodeUid) {
      const owner = session.mindOwner(nodeUid);
      if (!owner) return "";
      return mindOutline(rawNode(owner), nodeUid);
    },

    createSection({ rect, title = "Section", color, look, axis } = {}) {
      return txn((t) => makeSection(t, rect, title, color, null, { look, axis }));
    },

    wrapInSection(uids) {
      return txn((t) => {
        const top = topLevelOf(board, uids);
        const b = boundsOf(top.map((id) => rects.get(id)));
        if (!b) return null;
        const pad = 32;
        const rect = { x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 };
        return makeSection(t, rect, "Section", undefined, top);
      });
    },

    // One undo. Creates a section titled `name`, or moves the pages into the one that already has that title.
    groupUnder(uids, title) {
      const name = String(title || "").trim();
      if (!name || !board || destroyed) return Promise.resolve(null);
      const pages = capBulk(topLevelOf(board, uids), emit).filter((id) => {
        const it = board.items.get(id);
        return it?.type !== "section" && it?.kind === "page" && namespaceParent(it.title) === name;
      });
      if (!pages.length) return Promise.resolve(null);
      const existing = [...board.items.values()].find((it) => it.type === "section" && it.title === name);
      const moving = pages.filter((id) => board.items.get(id).parentUid !== existing?.uid);
      if (!moving.length) return Promise.resolve(existing?.uid ?? null);
      return txn((t) => {
        if (existing) {
          const sec = rects.get(existing.uid);
          let y = 24;
          for (const member of existing.members) {
            const r = rects.get(member);
            if (!r || !sec) continue;
            y = Math.max(y, round1(r.y - sec.y + r.h + 16));
          }
          let x = 24;
          for (const id of moving) {
            const r = rects.get(id);
            t.move(id, existing.uid, "last");
            t.props(id, itemPlexus(id, { x, y }));
            x += round1((r?.w || DEFAULT_SIZES.card.w) + 16);
          }
          applyFit(t, [existing.uid]);
          return existing.uid;
        }
        const b = boundsOf(moving.map((id) => rects.get(id)));
        if (!b) return null;
        const pad = 32;
        const rect = { x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 };
        return makeSection(t, rect, name, undefined, moving);
      });
    },

    createBoard({ rect, title } = {}) {
      return txn((t) => {
        const d = DEFAULT_BOARD_CARD;
        const r = { x: rect?.x ?? 0, y: rect?.y ?? 0, w: rect?.w ?? d.w, h: rect?.h ?? d.h };
        const size = clampSize("card", r.w, r.h);
        const id = makeBoard(t, { x: r.x, y: r.y, w: size.w, h: size.h }, title, undefined);
        applyFit(t, [id]);
        return id;
      });
    },

    // The drawing block gets a string and no props. The ref card is the only plexus write.
    createDrawing({ x, y } = {}) {
      if (!board || destroyed || gone) return Promise.resolve(undefined);
      const spec = drawingCreateSpec(uid);
      const api = globalThis.RoamPlexus || globalThis.window?.RoamPlexus || null;
      const place = () => {
        if (api && typeof api.create === "function") {
          return Promise.resolve(api.create({ parentUid: spec.parentUid, order: spec.order }))
            .then((made) => {
              const id = made?.uid || null;
              // The drawing block is outside this host's write count. The open group still undoes it.
              if (id) host.adoptCreated?.(id);
              return id;
            });
        }
        if (typeof host.createBlock !== "function") return Promise.resolve(null);
        return Promise.resolve(host.createBlock(spec)).then((made) => (typeof made === "string" ? made : made?.uid || null));
      };
      const stamp = stampList();
      // The drawing block and its ref card are one undo step: one host group around both writes. The group is
      // taken outside the write queue (stampedRun and txn each take a queue slot, so holding it would deadlock).
      return grouped(() => {
        const placed = stamp.length
          ? stampedRun(stamp, place).catch((err) => { handleFailure(err); return null; })
          : place();
        return placed.then((drawingUid) => {
          const ref = drawingRefString(drawingUid);
          if (!ref || !board || destroyed || gone) return null;
          return txn((t) => {
            const size = { w: DEFAULT_SIZES.card.w, h: DEFAULT_SIZES.card.h };
            const px = Number.isFinite(x) ? x : 40;
            const py = Number.isFinite(y) ? y : 40;
            const parent = containerAt(board, { x: px + size.w / 2, y: py + size.h / 2 }, { rects });
            const rel = toRelative(board, parent, { x: px, y: py }, rects);
            const id = t.create({
              parent,
              string: ref,
              plexus: serializeItemLayout({ x: rel.x, y: rel.y, w: size.w, h: size.h }),
            });
            applyFit(t, [id]);
            return id;
          });
        });
      });
    },

    wrapInBoard(uids) {
      const undo = structUndo();
      return txn((t) => {
        undo.wrap(t);
        const top = topLevelOf(board, uids);
        const b = boundsOf(top.map((id) => rects.get(id)));
        if (!b) return null;
        const card = { x: b.x, y: b.y, w: Math.min(480, Math.max(240, b.w)), h: Math.min(360, Math.max(180, b.h)) };
        const boardUid = makeBoard(t, card, "", new Set(top), b);
        moveItemsInto(t, top, boardUid, { x: b.x, y: b.y }, { x: 0, y: 0 });
        applyFit(t, [boardUid]);
        return boardUid;
      }, undo.custom);
    },

    // R6 ruling 7: Turn into sub-board. A board card takes the section's place and name, the section's cards move
    // into it (the "Move into new board" path), and the emptied section goes, with any line drawn to the frame itself.
    sectionToBoard(sectionUid, { title = "" } = {}) {
      const undo = structUndo();
      return txn((t) => {
        undo.wrap(t);
        const sec = board.items.get(sectionUid);
        const r = rects.get(sectionUid);
        if (!sec || sec.type !== "section" || !r) return null;
        const inside = new Set([sectionUid, ...descendantsOf(board, sectionUid)]);
        const card = { x: r.x, y: r.y, w: Math.min(480, Math.max(240, r.w)), h: Math.min(360, Math.max(180, r.h)) };
        const boardUid = makeBoard(t, card, String(title || ""), inside, r);
        const members = [...(sec.members || [])].filter((id) => board.items.has(id));
        const b = boundsOf(members.map((id) => rects.get(id)).filter(Boolean));
        if (b) moveItemsInto(t, members, boardUid, { x: b.x, y: b.y }, { x: 0, y: 0 });
        for (const e of board.edges.values()) if (e.from === sectionUid || e.to === sectionUid) t.del(e.uid);
        t.del(sectionUid);
        applyFit(t, [boardUid]);
        return boardUid;
      }, undo.custom);
    },

    moveIntoBoard(uids, boardUid) {
      if (!board || destroyed) return Promise.resolve(null);
      const target = board.items.get(boardUid);
      if (!target || target.kind !== "board" || !target.enhanced) return Promise.resolve(null);
      const top = topLevelOf(board, uids).filter((id) => id !== boardUid && !descendantsOf(board, id).has(boardUid));
      if (!top.length) return Promise.resolve(null);
      const preview = boardPreview(target);
      const cb = preview.bounds;
      const place = cb ? { x: cb.x + cb.w + 48, y: cb.y } : { x: 0, y: 0 };
      const origin = boundsOf(top.map((id) => rects.get(id)));
      const moved = new Set(top);
      for (const id of top) for (const d of descendantsOf(board, id)) moved.add(d);
      const undoItems = top.map((id) => {
        const hit = ix().get(id);
        return { uid: id, parentUid: hit.parent[UID], order: kidsOf(hit.parent).indexOf(hit.node), plexus: clone(readPlexus(hit.node[PROPS])) };
      }).sort((a, b) => a.order - b.order);
      const undoEdges = [];
      const info = { createdContainer: null };
      return txn((t) => {
        moveItemsInto(t, top, boardUid, origin, place, { moved, undoEdges, info });
        applyFit(t, [boardUid]);
        return {
          moved: top.slice(),
          title: target.title,
          boardUid,
          undo: () => txn((u) => {
            for (const it of undoItems) {
              u.move(it.uid, it.parentUid, it.order);
              u.props(it.uid, it.plexus);
            }
            for (const e of undoEdges.sort((a, b) => a.order - b.order)) {
              if (e.deleted) u.create({ uid: e.uid, parent: e.parent, order: e.order, string: e.string, plexus: e.plexus });
              else {
                if (e.relocated) u.move(e.uid, e.parent, e.order);
                u.props(e.uid, e.plexus);
                u.string(e.uid, e.string);
              }
            }
            if (info.createdContainer) u.del(info.createdContainer);
          }),
        };
      });
    },

    renameBoard(id, title) {
      return txn((t) => {
        const cur0 = board.items.get(id);
        if (cur0?.kind !== "board" || !cur0.enhanced) return;
        const cur = rawNode(id)?.[STR];
        if (cur === undefined) return;
        const next = setBoardTitle(cur, title);
        if (next !== cur) t.string(id, next);
      });
    },

    // N5: rename the open board from its crumb. Only the title part of its own block string changes (setBoardTitle);
    // one write, one undo step. Resolves true when it wrote.
    renameCurrentBoard(title) {
      const clean = String(title ?? "").replace(/\s+/g, " ").trim();
      if (!clean) return Promise.resolve(false);
      let wrote = null;
      return txn((t) => {
        const cur = raw?.[STR];
        if (typeof cur !== "string") return false;
        const next = setBoardTitle(cur, clean);
        if (next === cur) return false;
        t.string(uid, next);
        wrote = next;
        return true;
      // A failed write still resolves the transaction (handleFailure reloads the board from Roam): the name only
      // counts as changed when the block holds what was written.
      }).then((ok) => ok === true && wrote !== null && raw?.[STR] === wrote);
    },

    addRefCards(list) {
      const items = capBulk(list ?? [], emit);
      return txn((t) => {
        const ids = items.map(({ string, x, y, w, h, into }) => cardAt(t, string, x, y, w || h ? { w, h } : null, into));
        applyFit(t, ids);
        return ids;
      });
    },

    // The stored :plexus layout of a board block (the migration copies it to the new page card).
    layoutOf(id) {
      const p = readPlexus(rawNode(id)?.[PROPS]);
      return p && typeof p === "object" ? { ...p } : null;
    },

    // True when `id` was created in this session without an explicit stored size and has not since been moved or resized.
    canAutoFitImage(id) {
      const created = autoSizePending.get(id);
      if (!created || !board) return false;
      const item = board.items.get(id);
      if (!item || item.type !== "card" || item.pinned || item.collapsed) {
        autoSizePending.delete(id);
        return false;
      }
      const stored = rawPlexus(id);
      if (Number.isFinite(stored?.w) || Number.isFinite(stored?.h)) {
        autoSizePending.delete(id);
        return false;
      }
      const parentNow = ix().get(id)?.parent?.[UID] || uid;
      if (parentNow !== created.parent || stored?.x !== created.x || stored?.y !== created.y) {
        autoSizePending.delete(id);
        return false;
      }
      return true;
    },

    consumeAutoFitImage(id) {
      return autoSizePending.delete(id);
    },

    wasResized(id) {
      return userResized.has(id);
    },

    // Applies the one-shot picture-shape fit in memory without writing to Roam or adding an undo step.
    autoFitImage(id, measured) {
      if (!id || !board || !session.canAutoFitImage(id)) return false;
      const item = board.items.get(id);
      if (!item || item.type === "section") return false;
      const h = measured && typeof measured === "object" ? measured.h : measured;
      const w = measured && typeof measured === "object" ? measured.w : undefined;
      if (!Number.isFinite(h)) return false;
      autoSizePending.delete(id);
      const targetH = Math.min(900, Math.max(MIN_SIZES[item.type]?.h ?? 1, Math.ceil(h)));
      const hasW = Number.isFinite(w);
      const minW = isLoneImageItem(item) ? IMAGE_CARD_MIN_W : (MIN_SIZES[item.type]?.w ?? 1);
      const targetW = hasW ? Math.min(1600, Math.max(minW, Math.round(w))) : item.w;
      if (targetH === item.h && targetW === item.w) return false;
      autoFittedSizes.set(id, { w: targetW, h: targetH });
      const items = new Map(board.items);
      items.set(id, { ...item, w: targetW, h: targetH });
      board = { ...board, items };
      rects = worldRects(board);
      publish();
      return true;
    },

    // R6 M1-d: one pick of uploaded files, in one undo step. A row is either a PDF page card ({ pdf: true, title, x, y,
    // pageUid?, newPage?, url? }, as addPdfPageCards) or a plain card ({ string, x, y, w?, h? }).
    addUploadCards(list) {
      const rows = capBulk(list ?? [], emit).filter((row) => row && (row.pdf ? typeof row.title === "string" && row.title : typeof row.string === "string" && row.string));
      if (!rows.length) return Promise.resolve([]);
      const undo = insertUndo();
      return txn((t) => {
        undo.wrap(t);
        const ids = [];
        for (const row of rows) {
          if (!row.pdf) {
            ids.push(cardAt(t, row.string, row.x, row.y, row.w || row.h ? { w: row.w, h: row.h } : null));
            continue;
          }
          let pageUid = row.pageUid || null;
          if (row.newPage) pageUid = t.page({ uid: pageUid || undefined, title: row.title });
          if (row.url && pageUid) {
            const string = `{{[[pdf]]: ${row.url}}}`;
            const pdfUid = t.create({ parent: pageUid, order: 0, string });
            pendingPdfPages.set(row.title, { pageUid, title: row.title, pdfUid, string });
          }
          ids.push(cardAt(t, pageCardString(row.title), row.x, row.y, DEFAULT_SIZES.pdf));
        }
        applyFit(t, ids);
        return ids;
      }, undo.custom);
    },

    // PDF cards that link the PDF's page. Each row: { title, x, y, pageUid?, newPage?: true, url? }.
    // A new page gets the `{{[[pdf]]: url}}` block first on it; an existing page only gets the card.
    addPdfPageCards(list) {
      const rows = capBulk(list ?? [], emit).filter((row) => row && typeof row.title === "string" && row.title);
      if (!rows.length) return Promise.resolve([]);
      return txn((t) => {
        const ids = [];
        for (const row of rows) {
          let pageUid = row.pageUid || null;
          if (row.newPage) pageUid = t.page({ uid: pageUid || undefined, title: row.title });
          if (row.url && pageUid) {
            const string = `{{[[pdf]]: ${row.url}}}`;
            const pdfUid = t.create({ parent: pageUid, order: 0, string });
            pendingPdfPages.set(row.title, { pageUid, title: row.title, pdfUid, string });
          }
          ids.push(cardAt(t, pageCardString(row.title), row.x, row.y, DEFAULT_SIZES.pdf));
        }
        applyFit(t, ids);
        return ids;
      });
    },

    // "Move PDFs to their own pages": apply a plan from planPdfMigration for THIS board. One undo group.
    // A pdf block that is no longer an old-style card on this board is skipped, so a second run writes nothing.
    movePdfsToPages(plan) {
      if (!plan || plan.boardUid !== uid) return Promise.resolve({ moved: 0, refused: "board" });
      let graphNow = "";
      try { graphNow = String(host.graphName?.() || ""); } catch { graphNow = ""; }
      if (plan.graph && graphNow && plan.graph !== graphNow) return Promise.resolve({ moved: 0, refused: "graph" });
      const moves = (plan.moves || []).filter((m) => isInlinePdfCard(board?.items?.get(m.pdfUid)) && m.cardUid && m.page?.title);
      if (!moves.length) return Promise.resolve({ moved: 0 });
      const moving = new Set(moves.map((m) => m.pdfUid));
      // Its own undo entry: the inverse is recorded here, from the state before the first write, and applied by
      // explicit writes. It does not depend on how many native Roam undo steps these writes made.
      const records = [];
      const edgeRecords = [];
      const custom = {
        forward: [],
        async undo() {
          const ops = [];
          for (const r of records) ops.push({ op: "delete", uid: r.newCardUid });
          const back = records.slice().sort((a, b) => (a.originalParentUid < b.originalParentUid ? -1 : a.originalParentUid > b.originalParentUid ? 1 : a.originalOrder - b.originalOrder));
          for (const r of back) {
            ops.push({ op: "move", uid: r.pdfUid, parent: r.originalParentUid, order: r.originalOrder });
            ops.push({ op: "props", uid: r.pdfUid, plexus: r.originalProps });
          }
          for (const e of edgeRecords) {
            ops.push({ op: "string", uid: e.uid, string: e.oldString });
            ops.push({ op: "props", uid: e.uid, plexus: e.oldProps });
          }
          await execute(ops);
          // Roam applies the move-back after execute resolves, so a created page can still hold its pdf block here.
          for (const r of records) {
            if (!r.pageCreated) continue;
            for (let tries = 0; tries < 15; tries += 1) {
              const page = host.pullPage?.(r.pageTitle);
              if (!page) break;
              if (!(page[":block/children"] || []).length) { await host.deletePage?.(r.pageUid); break; }
              await new Promise((resolve) => setTimeout(resolve, 200));
            }
          }
        },
        async redo() {
          const ops = custom.forward.filter((op) => op.op !== "page" || host.pageExists?.(op.title) !== true);
          await execute(ops);
        },
      };
      return txn((t) => {
        for (const m of moves) {
          const parent = rawNode(m.parentUid) ? m.parentUid : board.items.get(m.pdfUid).parentUid;
          const kids = kidsOf(rawNode(parent));
          const at = Math.max(0, kids.findIndex((k) => k[UID] === m.pdfUid));
          const pdfString = rawNode(m.pdfUid)?.[STR] || `{{[[pdf]]: ${m.url}}}`;
          const originalProps = clone(rawPlexus(m.pdfUid));
          const pageUid = m.page.uid || t.page({ uid: m.page.newUid || undefined, title: m.page.title });
          records.push({ pdfUid: m.pdfUid, originalParentUid: parent, originalOrder: at, originalProps, newCardUid: m.cardUid, pageUid, pageTitle: m.page.title, pageCreated: !m.page.uid });
          t.props(m.pdfUid, null);
          t.move(m.pdfUid, pageUid, 0);
          t.create({ parent, uid: m.cardUid, string: m.cardString, plexus: m.layout, order: at });
          pendingPdfPages.set(m.page.title, { pageUid, title: m.page.title, pdfUid: m.pdfUid, string: pdfString });
        }
        let edges = 0;
        for (const e of plan.edges || []) {
          const cur = board.edges?.get(e.uid);
          if (!cur || !(moving.has(cur.from) || moving.has(cur.to))) continue;
          edgeRecords.push({ uid: e.uid, oldString: rawNode(e.uid)?.[STR] ?? "", oldProps: clone(rawPlexus(e.uid)) });
          t.string(e.uid, e.string);
          t.props(e.uid, edgePlexus(e.uid, { from: e.from, to: e.to }));
          edges += 1;
        }
        return { moved: moves.length, edges };
      }, custom);
    },

    // "Fold tables under captions": apply a plan from planTableCaptions for THIS board. One undo entry with recorded
    // inverse writes. A table that is no longer an old-form card of this board is skipped, so a second run writes nothing.
    foldTableCaptions(plan) {
      if (!plan || plan.boardUid !== uid) return Promise.resolve({ folded: 0, refused: "board" });
      let graphNow = "";
      try { graphNow = String(host.graphName?.() || ""); } catch { graphNow = ""; }
      if (plan.graph && graphNow && plan.graph !== graphNow) return Promise.resolve({ folded: 0, refused: "graph" });
      const folds = (plan.folds || []).filter((f) => isOldTableCard(board?.items?.get(f.tableUid)) && f.captionUid);
      if (!folds.length) return Promise.resolve({ folded: 0 });
      const folding = new Set(folds.map((f) => f.tableUid));
      const records = [];
      const edgeRecords = [];
      const custom = {
        forward: [],
        async undo() {
          // Highest original order first: every slot before it still holds one block (a caption stands where its
          // table was), so each table lands right before its own caption. Captions go only after their table left.
          const back = records.slice().sort((a, b) => (a.parentUid < b.parentUid ? -1 : a.parentUid > b.parentUid ? 1 : b.order - a.order));
          const ops = [];
          for (const r of back) {
            ops.push({ op: "move", uid: r.tableUid, parent: r.parentUid, order: r.order });
            ops.push({ op: "props", uid: r.tableUid, plexus: r.props });
          }
          for (const e of edgeRecords) {
            ops.push({ op: "string", uid: e.uid, string: e.oldString });
            ops.push({ op: "props", uid: e.uid, plexus: e.oldProps });
          }
          await execute(ops);
          for (const r of back) {
            // Deleting a caption that still holds its table would delete the table: wait until a read proves the
            // table left it (its location under another parent, or the caption's children without it). A failed
            // read is "not moved yet"; if no read ever proves it, the caption stays.
            let out = false;
            for (let tries = 0; tries < 15 && !out; tries += 1) {
              let loc = null;
              try { loc = host.blockLocation?.(r.tableUid) || null; } catch { loc = null; }
              if (loc) out = loc.parentUid !== r.captionUid;
              else {
                let kids;
                try { kids = host.outlineKids?.([r.captionUid])?.get(r.captionUid); } catch { kids = undefined; }
                out = Array.isArray(kids) && !kids.some((k) => k.uid === r.tableUid);
              }
              if (!out) await new Promise((resolve) => setTimeout(resolve, 200));
            }
            if (out) await execute([{ op: "delete", uid: r.captionUid }]);
          }
        },
        async redo() {
          await execute(custom.forward);
        },
      };
      return txn((t) => {
        for (const f of folds) {
          const parent = board.items.get(f.tableUid).parentUid;
          const kids = kidsOf(rawNode(parent));
          const at = Math.max(0, kids.findIndex((k) => k[UID] === f.tableUid));
          const props = clone(rawPlexus(f.tableUid));
          records.push({ tableUid: f.tableUid, captionUid: f.captionUid, parentUid: parent, order: at, props });
          t.create({ parent, uid: f.captionUid, string: f.caption, plexus: f.layout, open: false, order: at });
          t.props(f.tableUid, null);
          t.move(f.tableUid, f.captionUid, 0);
        }
        let edges = 0;
        for (const e of plan.edges || []) {
          const cur = board.edges?.get(e.uid);
          if (!cur || ![cur.from, cur.to, cur.fromBlock, cur.toBlock].some((id) => id && folding.has(id))) continue;
          edgeRecords.push({ uid: e.uid, oldString: rawNode(e.uid)?.[STR] ?? "", oldProps: clone(rawPlexus(e.uid)) });
          const patch = { from: e.from, to: e.to };
          if (e.fromBlock) patch.fromBlock = e.fromBlock;
          if (e.toBlock) patch.toBlock = e.toBlock;
          t.string(e.uid, e.string);
          t.props(e.uid, edgePlexus(e.uid, patch));
          edges += 1;
        }
        return { folded: folds.length, edges };
      }, custom);
    },

    // "Fold queries on this page": the plan for the page that holds this board (queries outside every board).
    queryFoldPlan({ limit } = {}) {
      let pageUid = "";
      try { pageUid = String(host.blockPageUid?.(uid) || ""); } catch { pageUid = ""; }
      let graph = "";
      try { graph = String(host.graphName?.() || ""); } catch { graph = ""; }
      return planQueryFolds({
        pageUid,
        boardUid: uid,
        graph,
        limit,
        kidsOfMany: (ids) => (typeof host.outlineKids === "function" ? host.outlineKids(ids) : new Map()),
        newUid: () => host.generateUid?.() || "",
      });
    },

    // Applies a queryFoldPlan: each query that is still where the plan saw it gets a folded caption in its place and
    // moves under it. The blocks are outside the board, so this writes straight through the queue (no board model
    // change). One custom undo entry with recorded inverse writes; a second run plans nothing.
    foldPageQueries(plan) {
      if (!plan || plan.boardUid !== uid || destroyed || gone) return Promise.resolve({ folded: 0, refused: "board" });
      let graphNow = "";
      try { graphNow = String(host.graphName?.() || ""); } catch { graphNow = ""; }
      if (plan.graph && graphNow && plan.graph !== graphNow) return Promise.resolve({ folded: 0, refused: "graph" });
      const folds = [];
      for (const f of plan.folds || []) {
        if (!f?.queryUid || !f.captionUid) continue;
        let loc = null;
        try { loc = host.blockLocation?.(f.queryUid) || null; } catch { loc = null; }
        if (!loc || loc.parentUid !== f.parentUid) continue;
        const now = host.pullEntity?.("[:block/string]", f.queryUid)?.[":block/string"];
        if (!hasQueryMacro(now)) continue;
        folds.push({ ...f, order: loc.order });
      }
      if (!folds.length) return Promise.resolve({ folded: 0 });
      const list = [];
      for (const f of folds) {
        list.push({ op: "create", uid: f.captionUid, parent: f.parentUid, order: f.order, string: f.caption, open: false });
        list.push({ op: "move", uid: f.queryUid, parent: f.captionUid, order: 0 });
      }
      if (!bulkAllowed(list.length)) return Promise.resolve({ folded: 0, refused: "bulk" });
      const custom = {
        forward: list,
        async undo() {
          // Highest original order first, per parent: each query lands right before its own caption.
          const back = folds.slice().sort((a, b) => (a.parentUid < b.parentUid ? -1 : a.parentUid > b.parentUid ? 1 : b.order - a.order));
          await execute(back.map((f) => ({ op: "move", uid: f.queryUid, parent: f.parentUid, order: f.order })));
          for (const f of back) {
            // Deleting a caption that still holds its query would delete the query: wait until a read proves the
            // query left it (its location under another parent, or the caption's children without it). A failed
            // read is "not moved yet"; if no read ever proves it, the caption stays.
            let out = false;
            for (let tries = 0; tries < 15 && !out; tries += 1) {
              let loc = null;
              try { loc = host.blockLocation?.(f.queryUid) || null; } catch { loc = null; }
              if (loc) out = loc.parentUid !== f.captionUid;
              else {
                let kids;
                try { kids = host.outlineKids?.([f.captionUid])?.get(f.captionUid); } catch { kids = undefined; }
                out = Array.isArray(kids) && !kids.some((k) => k.uid === f.queryUid);
              }
              if (!out) await new Promise((resolve) => setTimeout(resolve, 200));
            }
            if (out) await execute([{ op: "delete", uid: f.captionUid }]);
          }
        },
        async redo() {
          await execute(custom.forward);
        },
      };
      return queue.run(() => grouped(async () => {
        host.setCustomUndo?.(custom);
        try {
          await execute(list, { hold: true });
        } catch (err) {
          host.setCustomUndo?.(null);
          throw err;
        }
      })).then(() => ({ folded: folds.length }), (err) => {
        console.error("[plexus session] fold queries failed", err);
        setSyncState("failed");
        emit("toast", { message: "Couldn't fold every query. Check the page in Roam." });
        return { folded: 0, failed: true };
      });
    },

    // One ref card, centered on the board's content (the origin when nothing is placed yet).
    addBlockRef(blockUid) {
      if (!blockUid || !board) return Promise.resolve(null);
      const at = cardAtCenter(boundsOf([...rects.values()]), DEFAULT_SIZES.card);
      return this.addRefCards([{ string: `((${blockUid}))`, x: at.x, y: at.y }]).then((ids) => ids?.[0] ?? null);
    },

    deleteItems(uids, opts = {}) {
      const { withContents = false, force = false } = opts || {};
      return txn((t) => {
        const protectedItem = (id) => {
          const it = board.items.get(id);
          return Boolean(it?.pinned) || isBoardLocked(board) || isItemLocked(it, board)
            || (withContents && [...descendantsOf(board, id)].some((d) => {
              const child = board.items.get(d);
              return Boolean(child?.pinned) || isItemLocked(child, board);
            }));
        };
        const set = new Set([...uids].filter((id) => board.items.has(id) && (force || !protectedItem(id))));
        if (!set.size) return;
        let edgeSet;
        if (withContents) {
          edgeSet = edgesTouching(board, set);
        } else {
          edgeSet = new Set();
          for (const e of board.edges.values()) if (set.has(e.from) || set.has(e.to)) edgeSet.add(e.uid);
          for (const id of set) {
            const item = board.items.get(id);
            if (item.type !== "section") continue;
            let survivor = item.parentUid;
            while (survivor !== uid && set.has(survivor)) survivor = board.items.get(survivor).parentUid;
            for (const m of item.members) {
              if (set.has(m)) continue;
              const r = rects.get(m);
              const rel = toRelative(board, survivor, { x: r.x, y: r.y }, rects);
              t.move(m, survivor, "last");
              t.props(m, itemPlexus(m, { x: rel.x, y: rel.y }));
            }
          }
        }
        if (deleteHooks.length) {
          const gone = new Set(set);
          if (withContents) for (const id of set) for (const d of descendantsOf(board, id)) gone.add(d);
          for (const fn of deleteHooks) {
            try { fn(t, [...gone], opts || {}); } catch (err) { console.error("[plexus session] delete hook", err); }
          }
        }
        for (const id of edgeSet) t.del(id);
        const explicit = withContents ? topLevelOf(board, set) : [...set].filter((id) => !set.has(board.items.get(id).parentUid));
        for (const id of explicit) t.del(id);
      });
    },

    setColor(uids, color) {
      return txn((t) => {
        for (const id of uids) {
          if (board.items.has(id)) t.props(id, itemPlexus(id, { color: color ?? undefined }));
          else if (board.edges.has(id)) t.props(id, edgePlexus(id, { color: color ?? undefined }));
        }
      });
    },

    setCollapsed(id, value) {
      return txn((t) => {
        if (board.items.has(id)) t.props(id, itemPlexus(id, { collapsed: value ? true : undefined }));
      });
    },

    // "Fold sections in the outline" / "Unfold sections": Roam's :block/open on SECTION blocks only. A page or board
    // card folded in Roam blanks its body (cards.js), and a card's own children are its contents. Gated on the
    // collapse-outline setting. `fold` false lists the folded sections for unfolding.
    sectionFoldPlan(fold = true) {
      const plan = { boardUid: uid, fold: fold !== false, uids: [] };
      if (!board || destroyed || gone) return plan;
      if (!collapseOutline()) return { ...plan, refused: "setting" };
      for (const item of board.items.values()) {
        if (item.type !== "section") continue;
        const node = rawNode(item.uid);
        if (!node) continue;
        const isOpen = node[OPEN] !== false;
        if (plan.fold === isOpen) plan.uids.push(item.uid);
      }
      return plan;
    },

    // Applies a sectionFoldPlan. Sections that no longer need the change are skipped. One custom undo entry; the
    // writes go through commit(), so a long list pauses between batches while Roam's sync dot says saving.
    async foldSections(plan) {
      const none = { changed: 0 };
      if (!plan || plan.boardUid !== uid || !board || destroyed || gone) return { ...none, refused: "board" };
      if (!collapseOutline()) return { ...none, refused: "setting" };
      const open = plan.fold === false;
      const ops = [];
      const back = [];
      for (const id of plan.uids || []) {
        const item = board.items.get(id);
        const node = rawNode(id);
        if (item?.type !== "section" || !node) continue;
        if ((node[OPEN] !== false) === open) continue;
        ops.push({ op: "open", uid: id, open });
        back.push({ op: "open", uid: id, open: !open });
        rawOpen(id, open);
      }
      if (!ops.length) return none;
      const custom = {
        forward: ops,
        async undo() { await execute(back); },
        async redo() { await execute(custom.forward); },
      };
      await commit(ops, undefined, custom);
      return { changed: ops.length };
    },

    // Roam :block/open on the card block only. Fold stays on plexus collapsed.
    setBlockOpen(id, open) {
      const item = board?.items.get(id);
      if (!item || item.type !== "card") return Promise.resolve(false);
      const node = rawNode(id);
      if (!node) return Promise.resolve(false);
      const next = open !== false;
      if ((node[OPEN] !== false) === next) return Promise.resolve(false);
      rawOpen(id, next);
      const stamp = stampList();
      publish();
      const write = async () => {
        await host.setOpen(id, next);
        return true;
      };
      return (stamp.length ? stampedRun(stamp, write) : queue.run(write)).catch((err) => { handleFailure(err); return false; });
    },

    // CH-1: show or hide a card's children inside it. One props write. Unfold grows from the stored
    // folded height; refold returns to it. The live open height is captured on close, so undo and a
    // remote edit replace a resize that this session planned.
    setKids(id, value, extraH = 0) {
      return txn((t) => {
        const item = board.items.get(id);
        if (!item || item.type !== "card" || (item.kind !== "note" && item.kind !== "block")) return;
        const on = value === true;
        if (Boolean(item.kids) === on) return;
        let memory = kidsMemory.get(id);
        if (!on && memory?.unfoldedH != null && round1(item.h) !== round1(memory.unfoldedH)) {
          memory = rememberUnfoldedSize(memory, round1(item.h));
        }
        const plan = kidsHeightPlan({ on, h: item.h, extraH, memory });
        kidsMemory.set(id, plan.memory);
        const patch = { kids: on ? true : undefined };
        if (plan.h !== item.h) patch.h = plan.h;
        t.props(id, itemPlexus(id, patch));
        if (on && plan.h > item.h) applyFit(t, [id]);
      });
    },

    // Shift+Enter on the card's top block. The child, the unfold, and any fit land in one native
    // undo group, so an earlier move stays on the stack. A block card's child is created under the
    // referenced block, which is the outline the card shows.
    // opts.string is the open editor's text. Roam saves it on a debounce, so typing right before Shift+Enter
    // was lost when the editor unmounted. It is written in the same transaction, before the child.
    addCardChild(id, opts = {}) {
      const item = board?.items.get(id);
      if (!item || item.type !== "card" || (item.kind !== "note" && item.kind !== "block")) return Promise.resolve(null);
      const parent = item.kind === "block" && item.target?.uid ? item.target.uid : id;
      if (opts?.blockUid && opts.blockUid !== parent) return Promise.resolve(null);
      const beforeOpen = rawNode(id)?.[OPEN] !== false;
      const live = typeof opts?.string === "string" ? opts.string : null;
      return txn((t) => {
        if (live !== null) {
          let stored = null;
          try { stored = host.blockStrings?.([parent], { fresh: true })?.get(parent); } catch { stored = null; }
          if (typeof stored !== "string") {
            try { stored = host.blockString?.(parent); } catch { stored = null; }
          }
          if (typeof stored !== "string") stored = parent === id ? String(item.string ?? "") : null;
          if (live !== stored) t.string(parent, live);
        }
        const childUid = t.create({ parent, string: "" });
        if (!item.kids) {
          const plan = kidsHeightPlan({ on: true, h: item.h, extraH: CHILD_GROW_H, memory: kidsMemory.get(id) });
          kidsMemory.set(id, plan.memory);
          t.props(id, itemPlexus(id, { kids: true, h: plan.h }));
          if (plan.h > item.h) applyFit(t, [id]);
        }
        if (!beforeOpen) t.open(id, true);
        return childUid;
      });
    },

    // :block/open on a block inside a card. One native undo, so an earlier resize stays on the stack.
    // A child of the card is in the board tree: openKey dirties the card. A block-ref's child is not,
    // so the write still goes out and outlineRev dirties that card after the write lands.
    setNodeOpen(id, open, ownerUid) {
      if (!board || destroyed || gone) return Promise.resolve(false);
      const next = open !== false;
      const node = rawNode(id);
      if (node === raw) return Promise.resolve(false);
      if (node) {
        if ((node[OPEN] !== false) === next) return Promise.resolve(false);
        return txn((t) => {
          t.open(id, next);
          return true;
        });
      }
      let known = false;
      try { known = host.blockString?.(id) != null; } catch { known = false; }
      if (!known) return Promise.resolve(false);
      return commit([{ op: "open", uid: id, open: next }], true).then((ok) => {
        if (ok && bumpOutline(ownerUid)) publish();
        return ok;
      });
    },

    setFontSize(id, size) {
      return txn((t) => {
        if (board.items.has(id)) t.props(id, itemPlexus(id, { fontSize: size }));
      });
    },

    // One undo step. Cards and text only. null clears a key. Invalid values are dropped by serialize.
    setItemStyle(uids, patch = {}) {
      return txn((t) => {
        const ids = capBulk([...new Set(uids ?? [])].filter((id) => {
          const item = board.items.get(id);
          return item && item.type !== "section";
        }), emit);
        let n = 0;
        for (const id of ids) {
          const nextPatch = {};
          for (const k of ITEM_STYLE_KEYS) {
            if (!Object.prototype.hasOwnProperty.call(patch, k)) continue;
            nextPatch[k] = patch[k] == null ? undefined : patch[k];
          }
          // S1-a: a new kind keeps the larger of the shape's size and the kind's default size.
          const item = board.items.get(id);
          if (item.type === "text" && isShape(nextPatch.shape)) {
            const r = rects.get(id);
            const def = shapeDefaultSize(nextPatch.shape);
            const w = item.w ?? r?.w ?? 0;
            const h = item.h ?? r?.h ?? 0;
            if (w < def.w || h < def.h) { nextPatch.w = Math.max(w, def.w); nextPatch.h = Math.max(h, def.h); }
          }
          const next = itemPlexus(id, nextPatch);
          if (stable(next) !== stable(rawPlexus(id))) { t.props(id, next); n++; }
        }
        return n;
      });
    },

    resetItemStyle(uids) {
      const patch = {};
      for (const k of ITEM_STYLE_KEYS) patch[k] = null;
      return this.setItemStyle(uids, patch);
    },

    setSectionStyle(uids, patch = {}) {
      return txn((t) => {
        const ids = capBulk([...new Set(uids ?? [])].filter((id) => board.items.get(id)?.type === "section"), emit);
        let n = 0;
        for (const id of ids) {
          const nextPatch = {};
          for (const k of SECTION_STYLE_KEYS) {
            if (!Object.prototype.hasOwnProperty.call(patch, k)) continue;
            nextPatch[k] = patch[k] == null ? undefined : patch[k];
          }
          const next = itemPlexus(id, nextPatch);
          if (stable(next) !== stable(rawPlexus(id))) { t.props(id, next); n++; }
        }
        return n;
      });
    },

    resetSectionStyle(uids) {
      const patch = {};
      for (const k of SECTION_STYLE_KEYS) patch[k] = null;
      return this.setSectionStyle(uids, patch);
    },

    // Board-level section defaults on plexus.defaults.section. null removes a key.
    setSectionDefaults(patch = {}) {
      return txn((t) => {
        if (!board.enhanced) return false;
        const base = rawPlexus(uid);
        const prevDefaults = base.defaults && typeof base.defaults === "object" && !Array.isArray(base.defaults) ? base.defaults : {};
        const section = prevDefaults.section && typeof prevDefaults.section === "object" ? { ...prevDefaults.section } : {};
        for (const k of SECTION_STYLE_KEYS) {
          if (!Object.prototype.hasOwnProperty.call(patch, k)) continue;
          if (patch[k] == null) delete section[k];
          else section[k] = patch[k];
        }
        const clean = normalizeSectionDefaults(section);
        const next = { ...base, defaults: { ...prevDefaults } };
        if (Object.keys(clean).length) next.defaults.section = clean;
        else {
          delete next.defaults.section;
          if (!Object.keys(next.defaults).length) delete next.defaults;
        }
        if (stable(next) !== stable(base)) t.props(uid, next);
        return true;
      });
    },

    resetSectionDefaults() {
      const patch = {};
      for (const k of SECTION_STYLE_KEYS) patch[k] = null;
      return this.setSectionDefaults(patch);
    },

    setLook(id, look) {
      return txn((t) => {
        const item = board.items.get(id);
        if (!item || item.type !== "card") return;
        if (look !== "block" && look !== "card") return;
        t.props(id, itemPlexus(id, { look }));
      });
    },

    setString(id, string) {
      return txn((t) => {
        const cur = rawNode(id)?.[STR];
        if (cur === undefined || cur === string) return;
        t.string(id, string);
      });
    },

    // The highlight block is not on the board. setString returns when rawNode misses, so this reads blockString and writes one string op.
    // PDFH-5. Roam's own note button makes one empty child under the highlight; this is the same write,
    // one undo step. The highlight block is on the PDF's page, not on this board, so it is a host write.
    addHighlightNote(highlightUid) {
      if (typeof highlightUid !== "string" || !highlightUid || destroyed) return Promise.resolve(null);
      return queue.run(() => grouped(() => host.createBlock({ parentUid: highlightUid, order: "last", string: "" })))
        .then((id) => (typeof id === "string" ? id : null), (err) => { handleFailure(err); return null; });
    },

    setHighlightColor(blockUid, name) {
      return txn((t) => {
        if (!HIGHLIGHT_COLORS.includes(name)) return;
        const cur = host.blockString?.(blockUid);
        if (cur == null) return;
        const next = rewriteHighlightTag(cur, name);
        if (next === cur) return;
        t.string(blockUid, next);
      });
    },

    // Edit exit: the card follows its text. It grows (pushing what it now covers, E1) and, with shrink (E3), also
    // shrinks to fit; neighbours are never pulled back. A fixed-height card (E3) is left as it is. One undo step.
    growToFit(id, contentHeight, { shrink = false } = {}) {
      const { custom, wrap } = dragUndo();
      return txn((t) => {
        wrap(t); // a growth whose pushes and section rebases pass the native chunk size stays one undo step
        const item = board.items.get(id);
        if (!item || item.type === "section" || item.fixedH || !Number.isFinite(contentHeight)) return;
        const target = Math.min(900, Math.ceil(contentHeight));
        if (target > item.h) {
          const before = rects.get(id) ? { ...rects.get(id) } : null;
          t.props(id, itemPlexus(id, { h: target }));
          applyFit(t, [id], before ? { grew: new Map([[id, before]]) } : {});
          return;
        }
        // E3: only a card marked automatic shrinks. No mark (a card from before E3) grows but never shrinks.
        if (!shrink || !autoHeightItem(item) || item.pinned || item.fixedH !== false) return;
        const low = Math.max(MIN_SIZES[item.type]?.h ?? 1, target);
        if (!(low < item.h - 1)) return;
        t.props(id, itemPlexus(id, { h: low }));
        applyFit(t, [id]);
      }, custom);
    },

    fitSection(id, { shrink = true } = {}) {
      return txn((t) => {
        const item = board.items.get(id);
        if (!item || item.type !== "section" || !item.members.length) return false;
        const own = rects.get(id);
        const bounds = boundsOf(item.members.map((m) => rects.get(m)));
        let next = inflate(bounds, FIT_PAD);
        if (!shrink) next = unionRect(own, next);
        const size = clampSize("section", next.w, next.h);
        next = { x: round1(next.x), y: round1(next.y), w: round1(size.w), h: round1(size.h) };
        const origin = item.parentUid === uid ? { x: 0, y: 0 } : rects.get(item.parentUid) ?? { x: 0, y: 0 };
        const write = (target, patch) => {
          const plexus = itemPlexus(target, patch);
          if (stable(plexus) !== stable(rawPlexus(target))) t.props(target, plexus);
        };
        write(id, { x: round1(next.x - origin.x), y: round1(next.y - origin.y), w: next.w, h: next.h });
        for (const m of item.members) {
          const mr = rects.get(m);
          write(m, { x: round1(mr.x - next.x), y: round1(mr.y - next.y) });
        }
        applyFit(t, [id]);
        return true;
      });
    },

    setKeepOrder(id, on) {
      return txn((t) => {
        const item = board.items.get(id);
        if (!item || item.type !== "section" || (item.keepOrder === true) === (on === true)) return;
        t.props(id, itemPlexus(id, { keepOrder: on === true ? true : undefined }));
      });
    },

    setFit(id, on) {
      return txn((t) => {
        const item = board.items.get(id);
        if (!item || item.type !== "section") return;
        const want = on === false ? false : undefined;
        if ((item.autofit === false) === (want === false)) return;
        t.props(id, itemPlexus(id, { fit: want }));
      });
    },

    // EK-2: minimize a sticky to its header. One write, one undo step; the stored size stays.
    setMinimized(id, on) {
      return txn((t) => {
        const item = board.items.get(id);
        if (!item || item.type !== "text" || item.look !== "sticky" || Boolean(item.min) === Boolean(on)) return;
        t.props(id, itemPlexus(id, { min: on ? true : undefined }));
      });
    },

    setPinned(uids, on) {
      return txn((t) => {
        for (const id of new Set(uids ?? [])) {
          const item = board.items.get(id);
          if (!item || item.pinned === Boolean(on)) continue;
          t.props(id, itemPlexus(id, { pinned: on ? true : undefined }));
        }
      });
    },

    // One undo step. Pins or unpins the section and everything inside it. Does not write x/y/w/h.
    lockSection(id, on = true) {
      const item = board?.items.get(id);
      if (!item || item.type !== "section") return Promise.resolve(false);
      return this.setPinned([id, ...descendantsOf(board, id)], Boolean(on));
    },

    // Visual Thinking Gap #1: commit Sort-into-piles ghost sections in ONE atomic transaction (one undo step, <= 45 writes).
    acceptPiles(ghosts) {
      const list = Array.isArray(ghosts) ? ghosts : [];
      if (!board || !list.length) return Promise.resolve([]);
      if (isBoardLocked(board)) {
        emit("toast", { message: LOCKED_TOAST });
        return Promise.resolve([]);
      }
      return txn((t) => {
        const made = [];
        let budget = 45;
        for (const g of list) {
          if (budget < 1 || !g?.rect) break;
          const size = clampSize("section", g.rect.w, g.rect.h);
          const sec = t.create({
            parent: uid,
            string: String(g.title || "Pile"),
            plexus: serializeItemLayout({ type: "section", x: round1(g.rect.x), y: round1(g.rect.y), w: size.w, h: size.h }),
          });
          budget -= 1;
          made.push(sec);
          for (const slot of g.slots || []) {
            if (slot.cardUid) {
              if (budget < 2) break;
              const item = board.items.get(slot.cardUid);
              if (!item || item.pinned || isItemLocked(item, board)) continue;
              t.move(slot.cardUid, sec, "last");
              t.props(slot.cardUid, itemPlexus(slot.cardUid, {
                x: round1(slot.x - g.rect.x),
                y: round1(slot.y - g.rect.y),
              }));
              budget -= 2;
            } else {
              if (budget < 1) break;
              t.create({
                parent: sec,
                string: String(slot.string ?? ""),
                plexus: serializeItemLayout({
                  type: "card",
                  x: round1(slot.x - g.rect.x),
                  y: round1(slot.y - g.rect.y),
                  w: DEFAULT_SIZES.card.w,
                  h: DEFAULT_SIZES.card.h,
                }),
              });
              budget -= 1;
            }
          }
        }
        return made;
      });
    },

    // HEP-5: Lock or unlock the board itself (`plexus.locked: true` on the board block props, one undo step).
    setBoardLocked(on) {
      const back = [];
      const custom = {
        async undo() { await execute(back); },
        async redo() { await execute(custom.forward); },
      };
      return txn((t) => {
        const flag = Boolean(on);
        const base = rawPlexus(uid);
        const next = { ...base };
        if (flag) next.locked = true;
        else delete next.locked;
        if (stable(next) !== stable(base)) {
          back.push({ op: "props", uid, plexus: base });
          t.props(uid, next);
        }
        return true;
      }, custom);
    },

    // HEP-5: Lock or unlock items/sections (`plexus.locked: true` on each item block's props, one undo step).
    setItemsLocked(uids, on) {
      const back = [];
      const custom = {
        async undo() { await execute(back); },
        async redo() { await execute(custom.forward); },
      };
      return txn((t) => {
        const flag = Boolean(on);
        for (const id of new Set(uids ?? [])) {
          const item = board.items.get(id);
          if (!item || Boolean(item.locked) === flag) continue;
          const prev = rawPlexus(id);
          back.push({ op: "props", uid: id, plexus: prev });
          t.props(id, itemPlexus(id, { locked: flag ? true : undefined }));
        }
      }, custom);
    },

    // HEP-7: Store chosen child block uids in the CARD block's `plexus.focus` props (never touches the underlying page).
    setCardFocus(id, uids) {
      const back = [];
      const custom = {
        async undo() { await execute(back); },
        async redo() { await execute(custom.forward); },
      };
      return txn((t) => {
        const item = board.items.get(id);
        if (!item || item.type !== "card") return false;
        const next = Array.isArray(uids)
          ? [...new Set(uids.filter((u) => typeof u === "string" && u.trim()).map((u) => u.trim()))].slice(0, 500)
          : [];
        const prev = rawPlexus(id);
        const target = itemPlexus(id, { focus: next.length ? next : undefined });
        if (stable(target) !== stable(prev)) {
          back.push({ op: "props", uid: id, plexus: prev });
          t.props(id, target);
        }
        return true;
      }, custom);
    },

    // Adds the description line, or deletes it. The block is a text child with look section-note.
    // No auto-fit: the section's stored size stays put.
    toggleSectionNote(id, string = "Description") {
      return txn((t) => {
        const item = board.items.get(id);
        if (!item || item.type !== "section") return null;
        const existing = item.members.find((m) => {
          const kid = board.items.get(m);
          return kid?.type === "text" && kid.look === "section-note";
        });
        if (existing) {
          t.del(existing);
          return null;
        }
        const w = Math.max(80, Math.min(360, item.w - 32));
        return t.create({
          parent: id,
          string,
          plexus: serializeItemLayout({ type: "text", look: "section-note", x: 16, y: 12, w, h: 32 }),
        });
      });
    },

    // bg / bgColor / bgImage / lodZoom: undefined leaves the key, null removes it.
    // bg is a pattern. bgColor is a tone name or #rrggbb. bgImage is an https URL, painted locked.
    // lodZoom is this board's map threshold (0.05–1.5). dock is this board's tool dock side.
    setBoardBackground({ bg, bgColor, bgImage, lodZoom, dock } = {}) {
      return txn((t) => {
        if (!board.enhanced) return false;
        let tone = bgColor;
        if (bg != null && !BOARD_PATTERNS.includes(bg)) return false;
        if (tone != null) {
          tone = boardColor(tone);
          if (!tone) return false;
        }
        let image = bgImage;
        if (image != null) {
          image = backgroundImage(image);
          if (!image) return false;
        }
        let zoom = lodZoom;
        if (zoom != null) {
          const picked = zoomThreshold(zoom, null);
          if (picked === 0.45 && Number(zoom) !== 0.45) return false;
          zoom = picked;
        }
        if (dock != null && !DOCK_POSITIONS.includes(dock)) return false;
        const base = rawPlexus(uid);
        const next = { ...base };
        for (const [key, value] of [["bg", bg], ["bgColor", tone], ["bgImage", image], ["lodZoom", zoom], ["dock", dock]]) {
          if (value === undefined) continue;
          if (value === null) delete next[key];
          else next[key] = value;
        }
        if (stable(next) !== stable(base)) t.props(uid, next);
        return true;
      });
    },

    setSectionLook(id, look) {
      return txn((t) => {
        const item = board.items.get(id);
        if (!item || item.type !== "section") return false;
        if (look != null && look !== "lane" && look !== "calendar" && look !== "timer") return false;
        t.props(id, itemPlexus(id, { look: look ?? null }));
        return true;
      });
    },

    applyCardTemplate(id, blocks) {
      return txn((t) => {
        const item = board.items.get(id);
        if (!item || item.type !== "card") return 0;
        const plan = cardTemplatePlan(blocks).slice(0, 45);
        for (const child of plan) t.create({ parent: id, order: "last", string: child.string });
        return plan.length;
      });
    },

    layoutByDate(id, opts) {
      return txn((t) => {
        const item = board.items.get(id);
        if (!item || item.type !== "section") return 0;
        const spec = opts && typeof opts === "object" ? opts : {};
        const mode = (typeof opts === "string" ? opts : spec.mode) || "attribute";
        const rows = Array.isArray(spec.rows) ? spec.rows : [];
        const cards = item.members.map((member) => board.items.get(member)).filter(Boolean);
        // The attribute source keeps 2.x placement exactly (UTC days). First/last mention come from the timeline.
        if (mode === "attribute") {
          const plan = capBulk(calendarLayout(cards), emit);
          for (const spot of plan) t.props(spot.uid, itemPlexus(spot.uid, { x: spot.x, y: spot.y }));
          return plan.length;
        }
        const spots = [];
        for (const card of cards) {
          const stamp = dateSource(card, rows, mode);
          if (stamp == null || !Number.isFinite(stamp)) continue;
          const day = new Date(stamp).getDate();
          if (!Number.isFinite(day) || day < 1) continue;
          spots.push({ uid: card.uid, x: 16 + (day - 1) * 28, y: 48, t: stamp });
        }
        spots.sort((a, b) => a.t - b.t || String(a.uid).localeCompare(String(b.uid)));
        const plan = capBulk(spots, emit);
        for (const spot of plan) t.props(spot.uid, itemPlexus(spot.uid, { x: spot.x, y: spot.y }));
        return plan.length;
      });
    },

    setCollapsedMany(uids, value) {
      return txn((t) => {
        let count = 0;
        for (const id of new Set(uids ?? [])) {
          const item = board.items.get(id);
          if (!item || item.type !== "card" || item.collapsed === Boolean(value)) continue;
          t.props(id, itemPlexus(id, { collapsed: value ? true : undefined }));
          count++;
        }
        return count;
      });
    },

    collapseAll(value, { within = null, except = [] } = {}) {
      return txn((t) => {
        const skipIds = new Set(except ?? []);
        const pool = within ? [...descendantsOf(board, within)] : [...board.items.keys()];
        let count = 0;
        for (const id of pool) {
          const item = board.items.get(id);
          if (!item || item.type !== "card" || skipIds.has(id) || item.collapsed === Boolean(value)) continue;
          t.props(id, itemPlexus(id, { collapsed: value ? true : undefined }));
          count++;
        }
        return count;
      });
    },

    // Reorder each parent's blocks so the outline matches the board. Positions stay. Moves go through the
    // host group, which splits a long run into chunks of 45 so one undo step stays inside Roam's depth.
    sortOutline() {
      return txn((t) => {
        let moves = 0;
        for (const group of readingOrder(board, rects)) {
          // The static picture stays the board's first child.
          const lead = group.parent === uid && readPlexus(kidsOf(raw)[0]?.[PROPS])?.type === "picture" ? 1 : 0;
          group.uids.forEach((id, i) => {
            const index = i + lead;
            const kids = kidsOf(rawNode(group.parent));
            const at = kids.findIndex((k) => k[UID] === id);
            if (at < 0 || at === index) return;
            t.move(id, group.parent, index);
            moves += 1;
          });
        }
        return moves;
      });
    },

    // Modes: row, column, grid, outline. A lone selected section tidies its members; otherwise each parent's
    // selected items are tidied among themselves. Writes only x and y. Resolves the number of items moved.
    // An explicit `order` (item uids) replaces the outline order for mode "outline"; unlisted items follow in reading order.
    tidyItems(uids, mode = "grid", { gap, order } = {}) {
      if (isBoardLocked(board)) return Promise.resolve(0);
      return txn((t) => {
        const top = topLevelOf(board, uids ?? []);
        const groups = new Map();
        if (top.length === 1 && board.items.get(top[0]).type === "section") {
          groups.set(top[0], board.items.get(top[0]).members.filter((m) => {
            const it = board.items.get(m);
            return it && !it.pinned && !isItemLocked(it, board);
          }));
        } else {
          for (const id of top) {
            const it = board.items.get(id);
            if (!it || it.pinned || isItemLocked(it, board)) continue;
            if (!groups.has(it.parentUid)) groups.set(it.parentUid, []);
            groups.get(it.parentUid).push(id);
          }
        }
        const opts = gap !== undefined ? { gap } : {};
        if (mode === "outline") opts.order = Array.isArray(order) ? order : outlineOrder(board);
        const moved = [];
        for (const ids of groups.values()) {
          if (ids.length < 2) continue;
          const list = ids.map((id) => {
            const it = board.items.get(id);
            return { uid: id, x: it.x, y: it.y, w: it.w, h: it.h };
          });
          for (const p of tidyRects(list, mode, opts)) {
            const it = board.items.get(p.uid);
            if (Math.abs(p.x - it.x) < 0.05 && Math.abs(p.y - it.y) < 0.05) continue;
            t.props(p.uid, itemPlexus(p.uid, { x: round1(p.x), y: round1(p.y) }));
            moved.push(p.uid);
          }
        }
        applyFit(t, moved);
        return moved.length;
      });
    },

    sameSize(uids, primaryUid, mode = "both") {
      return txn((t) => {
        const ids = [...new Set([...(uids ?? []), primaryUid])].filter((id) => board.items.has(id));
        const list = ids.map((id) => ({ uid: id, w: board.items.get(id).w, h: board.items.get(id).h }));
        const changed = [];
        for (const c of sameSizeRects(list, primaryUid, mode)) {
          const item = board.items.get(c.uid);
          if (item.pinned) continue;
          const size = sectionFloor(c.uid, clampSize(item.type, c.w, c.h, item));
          if (round1(size.w) === item.w && round1(size.h) === item.h) continue;
          t.props(c.uid, itemPlexus(c.uid, { w: round1(size.w), h: round1(size.h) }));
          changed.push(c.uid);
        }
        applyFit(t, changed);
        return changed.length;
      });
    },

    resetSize(uids) {
      return txn((t) => {
        const changed = [];
        for (const id of new Set(uids ?? [])) {
          userResized.delete(id);
          const item = board.items.get(id);
          if (!item || item.pinned) continue;
          const d = sectionFloor(id, defaultSizeFor(item));
          const w = round1(d.w);
          const h = round1(d.h);
          // E3: Reset size hands a card's height back to its text (marked automatic). Stickies never carry the mark.
          const mark = autoHeightItem(item) || item.fixedH === true;
          if (item.w === w && item.h === h && (!mark || item.fixedH === false)) continue;
          t.props(id, itemPlexus(id, mark ? { w, h, fixedH: false } : { w, h }));
          changed.push(id);
        }
        applyFit(t, changed);
        return changed.length;
      });
    },

    // Sets the height (and optional width for tall image cards) from measured content,
    // shrinking as well as growing (growToFit only grows).
    // Accepts (id, contentHeight), (id, { w, h }), or an array of { uid, h, w? } entries applied in one undo step.
    fitToContent(idOrEntries, contentHeight) {
      const entries = Array.isArray(idOrEntries)
        ? idOrEntries
        : (idOrEntries != null
          ? [contentHeight && typeof contentHeight === "object"
            ? { uid: idOrEntries, ...contentHeight }
            : { uid: idOrEntries, h: contentHeight }]
          : []);
      if (!entries.length) return Promise.resolve(0);
      for (const entry of entries) if (entry?.uid) autoSizePending.delete(entry.uid);
      const { custom, wrap } = dragUndo();
      return txn((t) => {
        wrap(t); // many cards and their pushes stay one undo step past the native chunk size
        const changed = [];
        const grew = new Map();
        for (const entry of entries) {
          const id = entry?.uid;
          const h = entry?.h;
          const w = entry?.w;
          const item = id ? board.items.get(id) : null;
          if (!item || item.type === "section" || !Number.isFinite(h)) continue;
          const targetH = Math.min(900, Math.max(MIN_SIZES[item.type]?.h ?? 1, Math.ceil(h)));
          const hasW = Number.isFinite(w);
          const minW = isLoneImageItem(item) ? IMAGE_CARD_MIN_W : (MIN_SIZES[item.type]?.w ?? 1);
          const targetW = hasW ? Math.min(1600, Math.max(minW, Math.round(w))) : item.w;
          // E3: "Fit height" hands the height back to the text (marked automatic). Stickies never carry the mark.
          const mark = autoHeightItem(item) || item.fixedH === true;
          if (targetH === item.h && (!hasW || targetW === item.w) && (!mark || item.fixedH === false)) continue;
          const needsW = !Number.isFinite(rawPlexus(id)?.w) && autoFittedSizes.has(id);
          const patch = (hasW && targetW !== item.w) || needsW ? { w: targetW, h: targetH } : { h: targetH };
          if (mark) patch.fixedH = false;
          if (targetH > item.h || (hasW && targetW > item.w)) grew.set(id, { ...rects.get(id) });
          t.props(id, itemPlexus(id, patch));
          changed.push(id);
        }
        if (changed.length) applyFit(t, changed, { grew });
        return changed.length;
      }, custom);
    },

    addDailyCards(dates, { x = 0, y = 0 } = {}) {
      return txn((t) => {
        const have = new Set();
        for (const item of board.items.values()) if (item.kind === "page") have.add(item.target.title);
        const made = [];
        // Cards land in a row from the click point, skipping any spot an existing (or just placed) card occupies.
        const size = defaultSizeFor({ type: "card", kind: "page" });
        const occupied = [...board.items.values()].filter((it) => it.type !== "section").map((it) => rects.get(it.uid)).filter(Boolean);
        let slotX = x;
        const freeSlot = () => {
          const at = () => ({ x: slotX, y, w: size.w, h: size.h });
          while (occupied.some((r) => rectsIntersect(r, at()))) slotX += size.w + DAILY_GAP;
          const spot = at();
          occupied.push(spot);
          slotX += size.w + DAILY_GAP;
          return spot.x;
        };
        for (const d of dates ?? []) {
          const date = typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)
            ? new Date(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)))
            : d;
          const title = dailyPageTitle(date);
          if (have.has(title)) continue;
          have.add(title);
          made.push(cardAt(t, `[[${title}]]`, freeSlot(), y));
        }
        applyFit(t, made);
        return made;
      });
    },

    // R6 M1-e: Calendar… `days` (Dates) laid out by daysLayout from `at` (top-left, board coordinates) at the
    // default card size. A day whose page is on the board is left where it is and returned in `existing`. One undo
    // step at any size; a card that lands in a section joins it.
    addDailyCardsAt({ days = [], layout = "grid", columns, at = { x: 0, y: 0 }, weekStart = 1 } = {}) {
      const size = defaultSizeFor({ type: "card", kind: "page" });
      const rows = daysLayout((days || []).filter((d) => d instanceof Date).slice(0, CAL_MAX_DAYS), { layout, columns, at, size, weekStart });
      if (!rows.length) return Promise.resolve({ made: [], existing: [] });
      const have = new Map();
      for (const item of board.items.values()) if (item.kind === "page" && item.target?.title) have.set(item.target.title, item.uid);
      const existing = [];
      const fresh = [];
      for (const row of rows) {
        const title = dailyPageTitle(row.date);
        if (have.has(title)) { if (have.get(title)) existing.push(have.get(title)); continue; }
        have.set(title, null);
        fresh.push({ title, x: row.x, y: row.y });
      }
      if (!fresh.length) return Promise.resolve({ made: [], existing });
      // Up to 92 cards plus the section fits pass Roam's native undo chunk: one custom entry past it.
      const undo = insertUndo();
      return Promise.resolve(txn((t) => {
        undo.wrap(t);
        const made = fresh.map((row) => cardAt(t, `[[${row.title}]]`, row.x, row.y));
        applyFit(t, made);
        return made;
      }, undo.custom)).then((res) => ({ made: Array.isArray(res) ? res : [], existing }));
    },

    // graphLink (Margin notes BE, D3): the view says `to` is a highlight (a highlight card, or a mark in a clipping).
    // The same undo step also writes `label:: ((highlight))` under the source block (label "about" when empty);
    // toQuote makes it a span link. The edge keeps graphFrom/graphTo so a later relabel moves the value.
    addEdge({ from, to, fromSide, toSide, label = "", dir = "one", fromBlock, toBlock, dash, color, weight, graphLink = false, toQuote = "" } = {}) {
      let wrote = null;
      return txn((t) => {
        if (!from || !to || from === to) return null;
        const fromItem = board.items.has(from);
        const toItem = board.items.has(to);
        const fromEdge = !fromItem ? board.edges.get(from) : null;
        const toEdge = !toItem ? board.edges.get(to) : null;
        // One end may be an edge whose own target is a card. Both ends as edges is a second level.
        if (fromEdge && toEdge) return null;
        if (!fromItem && !(fromEdge && edgeMayTarget(fromEdge, board.edges))) return null;
        if (!toItem && !(toEdge && edgeMayTarget(toEdge, board.edges))) return null;
        if (fromEdge) fromBlock = undefined;
        if (toEdge) toBlock = undefined;
        let props = serializeEdge({ from, to, dir, fromSide, toSide, fromBlock, toBlock, dash, color, weight, toQuote: toBlock ? toQuote : "" });
        const existing = [...board.edges.values()].find((e) => e.from === from && e.to === to && (e.fromBlock ?? "") === (props.fromBlock ?? "") && (e.toBlock ?? "") === (props.toBlock ?? "") && (e.toQuote ?? "") === (props.toQuote ?? ""));
        if (existing && existing.dir === dir) return existing.uid;
        if (graphLink && !fromEdge && !toEdge) {
          const ends = graphEnds(from, to, props.fromBlock, props.toBlock);
          const plan = ends ? planGraphLink({ ...ends, label, quote: props.toQuote || "" }) : null;
          if (plan?.ok) {
            runCoreOps(t, plan.ops);
            props = serializeEdge({ ...props, graphFrom: ends.srcBlock, graphTo: ends.target });
            wrote = ends.srcBlock;
          } else if (plan?.reason === "unread") {
            emit("toast", { message: graphRefusal(plan.reason, "Not written to the graph") });
          } else if (plan && plan.reason !== "unresolved") {
            emit("toast", { message: `Not written to the graph: "${String(label).trim()}" cannot name an attribute.` });
          }
        }
        const container = ensureContainer(t);
        return t.create({ parent: container, order: "last", string: edgeStringFor(from, to, dir, label, props.fromBlock, props.toBlock), plexus: props });
      }).then((res) => {
        if (wrote) { try { host.forgetAttrKids?.({ uid: wrote }); } catch { /* memo only */ } }
        return res;
      });
    },

    // Takes one bullet off a card onto the board in one undo step. "move" moves the block itself (its uid and
    // children stay); "ref" leaves it and adds a ((uid)) card. The default is "move" for a row inside the source
    // card on this board and "ref" for anything else (a page or ref card's bullet). A faint dashed "derived from"
    // arrow goes back to the source card, to the row itself when the row stays there.
    tearOffBlock(opts = {}) {
      const o = opts && typeof opts === "object" ? opts : {};
      const { sourceCardUid, blockUid, mode, x, y, w, h, into, color, label = "derived from", connect = true, blockText = "", blockTree = null } = o;
      if (!board || destroyed || gone || !sourceCardUid || !blockUid || !board.items.has(sourceCardUid)
        || blockUid === sourceCardUid || blockUid === uid) return Promise.resolve(null);
      const inBoard = ix().has(blockUid) && !board.items.has(blockUid) && rawUnder(blockUid, sourceCardUid);
      const effectiveMode = mode === "move" || mode === "ref" ? mode : inBoard ? "move" : "ref";
      if (effectiveMode === "move" && board.items.has(blockUid)) return Promise.resolve(null);
      const px = Number.isFinite(x) ? x : 0;
      const py = Number.isFinite(y) ? y : 0;
      return txn((t) => {
        let cardUid;
        if (effectiveMode === "move") {
          const known = rawNode(blockUid);
          const string = known ? String(known[STR] ?? "") : "";
          let snap = null;
          if (!known) snap = rawSnapshot(blockTree, blockUid, blockText);
          const { parent, layout } = placedLayout(known ? string : snap[STR], px, py, { w, h }, into, color);
          const order = insertOrder(parent);
          if (snap) {
            // Shown at once: the block joins the optimistic tree, and Roam gets a real move (same uid, same children).
            owned.add(snap);
            owned.add(snap[KIDS]);
            rawInsert(parent, snap, order);
          }
          t.move(blockUid, parent, order);
          // Fix R3: the moved block is a new card here: it takes the auto-height mark as a created one does.
          t.props(blockUid, markAutoHeight(serializeItemLayout(layout), known ? string : snap[STR]));
          cardUid = blockUid;
        } else {
          const string = `((${blockUid}))`;
          const { parent, layout } = placedLayout(string, px, py, { w, h }, into, color);
          cardUid = t.create({ parent, string, plexus: serializeItemLayout(layout) });
        }
        applyFit(t, [cardUid]);
        let edgeUid = null;
        if (connect !== false) {
          t.sync();
          edgeUid = derivedEdge(t, cardUid, sourceCardUid, label, effectiveMode === "ref" ? blockUid : undefined);
        }
        return { cardUid, edgeUid: edgeUid ?? null, mode: effectiveMode };
      });
    },

    // Moves (or adds a ((ref)) of) a child block from one card into another card (or under one of its child rows)
    // in one undo step. Unfolds a folded note/block target card so the dropped child shows right away.
    moveBlockToCard(opts = {}) {
      const o = opts && typeof opts === "object" ? opts : {};
      const { sourceCardUid, blockUid, targetCardUid, targetRowUid = null, mode, blockText = "", blockTree = null } = o;
      if (!board || destroyed || gone || !sourceCardUid || !blockUid || !targetCardUid) return Promise.resolve(null);
      if (!board.items.has(sourceCardUid) || !board.items.has(targetCardUid)) return Promise.resolve(null);
      if (sourceCardUid === targetCardUid || blockUid === sourceCardUid || blockUid === uid) return Promise.resolve(null);
      const targetItem = board.items.get(targetCardUid);
      if (!targetItem || targetItem.type !== "card") return Promise.resolve(null);
      let targetParentUid = "";
      if (targetRowUid && typeof targetRowUid === "string") {
        targetParentUid = targetRowUid;
      } else if (targetItem.kind === "note") {
        if (targetItem.tableUid || targetItem.mind || isQueryString(targetItem.string) || isRoamTableString(targetItem.string)) return Promise.resolve(null);
        targetParentUid = targetCardUid;
      } else if (targetItem.kind === "block") {
        const ref = targetItem.target?.uid || "";
        if (!ref || targetItem.tableUid || targetItem.shortcut) return Promise.resolve(null);
        let refStr = "";
        try { refStr = host.blockString?.(ref) ?? ""; } catch { refStr = ""; }
        if (typeof refStr === "string" && (classifyString(refStr).kind === "board" || isQueryString(refStr) || isRoamTableString(refStr))) return Promise.resolve(null);
        targetParentUid = ref;
      } else if (targetItem.kind === "page") {
        const title = targetItem.target?.title || targetItem.title || "";
        try { targetParentUid = host.pageUid?.(title) || ""; } catch { targetParentUid = ""; }
      } else {
        return Promise.resolve(null);
      }
      if (!targetParentUid || targetParentUid === blockUid || targetParentUid === uid) return Promise.resolve(null);
      const inBoard = ix().has(blockUid) && !board.items.has(blockUid) && rawUnder(blockUid, sourceCardUid);
      const effectiveMode = mode === "move" || mode === "ref" ? mode : inBoard ? "move" : "ref";
      if (effectiveMode === "move") {
        if (board.items.has(blockUid)) return Promise.resolve(null);
        if (rawUnder(targetParentUid, blockUid)) return Promise.resolve(null);
        if (!ix().has(targetParentUid) && typeof host.pullTree === "function") {
          try {
            const tree = host.pullTree(blockUid, 12, 500);
            const hasDesc = (list) => {
              for (const n of list || []) {
                const nid = n?.[UID] ?? n?.uid;
                if (nid === targetParentUid) return true;
                if (hasDesc(n?.[KIDS] ?? n?.children)) return true;
              }
              return false;
            };
            if (Array.isArray(tree) && hasDesc(tree)) return Promise.resolve(null);
          } catch { /* best-effort cycle guard */ }
        }
      }
      emit("rowref", targetParentUid);
      if (effectiveMode === "move") {
        const srcItem = board.items.get(sourceCardUid);
        if (srcItem?.kind === "block" && srcItem.target?.uid) emit("rowref", srcItem.target.uid);
      }
      return txn((t) => {
        let createdUid = null;
        if (effectiveMode === "move") {
          const known = rawNode(blockUid);
          if (!known && ix().has(targetParentUid)) {
            const snap = rawSnapshot(blockTree, blockUid, blockText);
            owned.add(snap);
            owned.add(snap[KIDS]);
            rawInsert(targetParentUid, snap, "last");
          }
          t.move(blockUid, targetParentUid, "last");
        } else {
          createdUid = t.create({ parent: targetParentUid, order: "last", string: `((${blockUid}))` });
        }
        const patch = {};
        let grow = false;
        if (targetItem.collapsed) patch.collapsed = undefined;
        if ((targetItem.kind === "note" || targetItem.kind === "block") && !targetItem.kids) {
          const memory = kidsMemory.get(targetCardUid);
          const plan = kidsHeightPlan({ on: true, h: targetItem.h, extraH: 36, memory });
          kidsMemory.set(targetCardUid, plan.memory);
          patch.kids = true;
          if (plan.h !== targetItem.h) {
            patch.h = plan.h;
            grow = plan.h > targetItem.h;
          }
        }
        if (Object.keys(patch).length) {
          t.props(targetCardUid, itemPlexus(targetCardUid, patch));
          if (grow) applyFit(t, [targetCardUid]);
        }
        if (targetItem.open === false) t.open(targetCardUid, true);
        if (targetRowUid && rawNode(targetRowUid)?.[OPEN] === false) t.open(targetRowUid, true);
        return { targetCardUid, targetParentUid, blockUid, createdUid, mode: effectiveMode };
      });
    },

    // Highlighted passages to cards in one undo step: the source block rewrites (highlight markers), the cards
    // (tinted by their highlight colour), and a faint dashed "derived from" arrow from each card to the source.
    extractPassages(opts = {}) {
      const o = opts && typeof opts === "object" ? opts : {};
      const { sourceCardUid, sourceBlockUid, passages, x, y, into, label = "derived from", connect = true } = o;
      const gap = Number.isFinite(o.gap) ? o.gap : 24;
      const cardWidth = Number.isFinite(o.cardWidth) ? o.cardWidth : 280;
      const cardHeight = Number.isFinite(o.cardHeight) ? o.cardHeight : 140;
      const empty = { cards: [], count: 0 };
      if (!board || destroyed || gone || !sourceCardUid || !board.items.has(sourceCardUid)) return Promise.resolve(empty);
      const all = (Array.isArray(passages) ? passages : passages && typeof passages === "object" ? [passages] : [])
        .filter((p) => p && typeof p === "object" && typeof p.text === "string" && p.text.trim());
      if (!all.length) return Promise.resolve(empty);
      const linked = connect !== false;
      // Writes per passage: the card, its arrow, and the first rewrite of each block. The Connections container is one
      // more when the board has none. Linked batches stop at PIN_BATCH like a pin batch.
      const hasContainer = Boolean(board.containerUid) || kidsOf(raw).some((k) => readPlexus(k[PROPS])?.type === "edges");
      const budget = BULK_CARD_CAP - (linked && !hasContainer ? 1 : 0);
      const most = linked ? PIN_BATCH : BULK_CARD_CAP;
      const seen = new Set();
      let used = 0;
      let fit = 0;
      for (const p of all) {
        const rw = p.rewriteBlock;
        const fresh = rw && typeof rw.uid === "string" && rw.uid && typeof rw.nextString === "string" && !seen.has(rw.uid);
        const cost = (linked ? 2 : 1) + (fresh ? 1 : 0);
        if (fit >= most || used + cost > budget) break;
        used += cost;
        fit += 1;
        if (fresh) seen.add(rw.uid);
      }
      const list = capBulk(all, emit, fit);
      if (!list.length) return Promise.resolve(empty);
      const rewrites = new Map();
      for (const p of list) {
        const rw = p.rewriteBlock;
        if (rw && typeof rw.uid === "string" && rw.uid && typeof rw.nextString === "string") rewrites.set(rw.uid, rw.nextString);
      }
      const src = rects.get(sourceCardUid) ?? { x: 0, y: 0, w: 0, h: 0 };
      const top = Number.isFinite(x) && Number.isFinite(y);
      const baseX = top ? x : src.x + src.w + 72;
      let nextY = top ? y : src.y;
      const target = board.items.get(sourceCardUid)?.target;
      const ownUid = target && target.kind !== "page" ? target.uid : null;
      return txn((t) => {
        for (const [bUid, nextString] of rewrites) t.string(bUid, nextString);
        const made = [];
        for (const p of list) {
          const text = p.text.trim();
          const size = { w: Number.isFinite(p.w) ? p.w : cardWidth, h: Number.isFinite(p.h) ? p.h : cardHeight };
          const px = Number.isFinite(p.x) ? p.x : baseX;
          const py = Number.isFinite(p.y) ? p.y : nextY;
          nextY += size.h + gap;
          const { parent, layout } = placedLayout(text, px, py, size, p.into || into, p.color);
          const cardUid = t.create({ parent, string: text, plexus: serializeItemLayout(layout) });
          made.push({ cardUid, edgeUid: null, text, color: layout.color ?? null, row: p.sourceBlockUid || sourceBlockUid || null });
        }
        applyFit(t, made.map((m) => m.cardUid));
        if (linked) {
          t.sync();
          for (const m of made) {
            const toBlock = m.row && m.row !== sourceCardUid && m.row !== ownUid ? m.row : undefined;
            m.edgeUid = derivedEdge(t, m.cardUid, sourceCardUid, label, toBlock);
          }
        }
        const cards = made.map(({ cardUid, edgeUid, text, color }) => ({ cardUid, edgeUid, text, color }));
        return { cards, count: cards.length };
      });
    },

    commitWhy(id, { label, why } = {}) {
      let wrote = null;
      let refused = false;
      return txn((t) => {
        const edge = board.edges.get(id);
        if (!edge) return;
        const plan = whyPlan({ label, why, prevLabel: edge.label || "", prevWhy: edge.why || "" });
        // LIVE-B: the label editor saves here. A graph-link arrow's new label moves its value, as updateEdge does, in
        // this undo step; a label that cannot name the attribute changes nothing.
        const named = plan.find((step) => step.op === "label");
        if (named && edge.graphFrom && edge.graphTo) {
          const passThrough = passNames();
          const was = checkLinkLabel(edge.label || DEFAULT_LINK_LABEL, { passThrough });
          const now = checkLinkLabel(named.label || DEFAULT_LINK_LABEL, { passThrough });
          if (!now.ok) {
            emit("toast", { message: `"${String(named.label).trim()}" cannot name the graph link; the label stays.` });
            refused = true;
            return;
          }
          const old = { srcBlock: edge.graphFrom, target: edge.graphTo, name: was.ok ? was.label : String(edge.label || DEFAULT_LINK_LABEL).trim(), quote: edge.toQuote || "" };
          if (now.label !== old.name) {
            let re = planGraphChange(old, { label: now.label });
            if (!re.ok && re.reason !== "not-found") {
              emit("toast", { message: graphRefusal(re.reason, "Not renamed in the graph") || `"${String(named.label).trim()}" cannot name the graph link; the label stays.` });
              refused = true;
              return;
            }
            if (!re.ok && was.ok) re = planGraphLink({ srcBlock: old.srcBlock, target: old.target, label: now.label, quote: old.quote });
            if (re?.ok) {
              runCoreOps(t, re.ops);
              wrote = old.srcBlock;
            }
          }
        }
        for (const step of plan) {
          // Fix R4 (live L2): only the label changes; both ends stay exactly as stored.
          if (step.op === "label") t.string(id, relabelEdgeString(edge.string, step.label) ?? edgeStringFor(edge.from, edge.to, edge.dir, step.label, edge.fromBlock, edge.toBlock));
          else if (step.op === "why") {
            if (edge.whyUid) t.string(edge.whyUid, step.text);
            else t.create({ parent: id, order: "first", string: step.text });
          } else if (step.op === "clear" && edge.whyUid) {
            // A why with notes under it is the user's outline: leave the block.
            if (edge.whyKids > 0) emit("toast", { message: "This why has notes under it. Edit it in the outline." });
            else t.del(edge.whyUid);
          }
        }
      }).then((res) => {
        if (wrote) { try { host.forgetAttrKids?.({ uid: wrote }); } catch { /* memo only */ } }
        // LIVE-B: a refused label tells the editor, which puts the stored label back on the pill.
        return refused ? { ok: false, refused: true } : res;
      });
    },

    createTrail(name, cardUids) {
      return txn((t) => {
        // The trail block, and the Trails container when this board does not have one yet, share the 45-write budget.
        const had = Boolean(board.trailsUid) || kidsOf(raw).some((k) => readPlexus(k[PROPS])?.type === "trails");
        const parent = ensureTrails(t);
        const id = t.create({ parent, order: "last", string: trailString(name), plexus: { type: "trail" }, open: true });
        const ids = [];
        for (const card of cardUids || []) if (card && board.items.has(card)) ids.push(card);
        const room = BULK_CARD_CAP - 1 - (had ? 0 : 1);
        for (const card of capBulk(ids, emit, room)) t.create({ parent: id, order: "last", string: `((${card}))`, open: true });
        return id;
      });
    },

    renameTrail(id, name) {
      return txn((t) => {
        if (!trailByUid(id)) return;
        t.string(id, trailString(name));
        const base = rawPlexus(id);
        if (base.type !== "trail") t.props(id, { ...base, type: "trail" });
      });
    },

    deleteTrail(id) {
      return txn((t) => {
        if (!trailByUid(id)) return;
        t.del(id);
      });
    },

    addToTrail(trailUid, cardUid, note) {
      return txn((t) => {
        if (!trailByUid(trailUid) || !cardUid) return null;
        const stop = t.create({ parent: trailUid, order: "last", string: `((${cardUid}))`, open: true });
        const text = typeof note === "string" ? note.trim() : "";
        if (text) t.create({ parent: stop, order: "first", string: text });
        return stop;
      });
    },

    addSelectionToTrail(trailUid, cardUids) {
      return txn((t) => {
        if (!trailByUid(trailUid)) return [];
        const ids = [];
        for (const id of cardUids || []) {
          if (!id || !board.items.has(id)) continue;
          ids.push(id);
        }
        const capped = capBulk(ids, emit);
        const made = [];
        for (const id of capped) made.push(t.create({ parent: trailUid, order: "last", string: `((${id}))`, open: true }));
        return made;
      });
    },

    moveStop(stopUid, finalIndex) {
      return txn((t) => {
        let parent = null;
        let from = -1;
        for (const trail of board.trails || []) {
          const at = (trail.stops || []).findIndex((s) => s.uid === stopUid);
          if (at >= 0) { parent = trail.uid; from = at; break; }
        }
        if (!parent) return;
        const index = Math.trunc(Number(finalIndex));
        if (!Number.isFinite(index)) { t.move(stopUid, parent, "last"); return; }
        const final = Math.max(0, index);
        if (final === from) return;
        // Roam counts a same-parent order with the moved block still in place: moving down needs one more.
        t.move(stopUid, parent, final > from ? final + 1 : final);
      });
    },

    // One id, or a list. A list is one gesture and stops at 45.
    setLandmark(id, { on, glyph, size } = {}) {
      const list = Array.isArray(id) ? id : [id];
      return txn((t) => {
        const ids = [];
        const seen = new Set();
        for (const one of list) {
          if (!one || seen.has(one) || !board.items.get(one)) continue;
          seen.add(one);
          ids.push(one);
        }
        for (const one of capBulk(ids, emit)) {
          const item = board.items.get(one);
          const nextOn = on === undefined ? item.landmark === true : Boolean(on);
          if (!nextOn) {
            t.props(one, itemPlexus(one, { landmark: false, glyph: "", size: undefined }));
            continue;
          }
          const patch = { landmark: true };
          if (glyph !== undefined) patch.glyph = glyph;
          else if (item.glyph) patch.glyph = item.glyph;
          if (size !== undefined) patch.size = size;
          else if (item.size === "S" || item.size === "L") patch.size = item.size;
          t.props(one, itemPlexus(one, patch));
        }
      });
    },

    updateEdge(id, patch = {}) {
      const wrote = new Set();
      return txn((t) => {
        const edge = board.edges.get(id);
        if (!edge) return;
        const { label, ...rest } = patch;
        const nextFrom = rest.from ?? edge.from;
        const nextTo = rest.to ?? edge.to;
        // A label edit on an arrow whose card is already missing still saves. Retargeting does not.
        if (rest.from !== undefined || rest.to !== undefined) {
          if (!nextFrom || !nextTo || nextFrom === nextTo || nextFrom === id || nextTo === id) return;
          const fromEdge = board.items.has(nextFrom) ? null : board.edges.get(nextFrom);
          const toEdge = board.items.has(nextTo) ? null : board.edges.get(nextTo);
          if (fromEdge && toEdge) return;
          if (fromEdge && !edgeMayTarget(fromEdge, board.edges)) return;
          if (toEdge && !edgeMayTarget(toEdge, board.edges)) return;
          if (!board.items.has(nextFrom) && !fromEdge) return;
          if (!board.items.has(nextTo) && !toEdge) return;
        }
        const passThrough = passNames();
        const was = checkLinkLabel(edge.label || DEFAULT_LINK_LABEL, { passThrough });
        const now = label !== undefined ? checkLinkLabel(label || DEFAULT_LINK_LABEL, { passThrough }) : was;
        const graphEdge = Boolean(edge.graphFrom && edge.graphTo);
        // Margin notes BE: an arrow that wrote its graph link moves the value to the new label's attribute. A label that
        // cannot name an attribute (quote, ::, BT_attr…) is refused: nothing changes.
        if (label !== undefined && graphEdge && !now.ok) {
          emit("toast", { message: `"${String(label).trim()}" cannot name the graph link; the label stays.` });
          return;
        }
        // Margin notes BE-4: words only on a block; an end that stays on the same block keeps its words.
        const nFromBlock = "fromBlock" in rest ? rest.fromBlock : edge.fromBlock;
        const nBlock = "toBlock" in rest ? rest.toBlock : edge.toBlock;
        let nQuote = edge.toQuote || "";
        let endSame = true;
        if ("to" in rest || "toBlock" in rest || "toQuote" in rest) {
          endSame = nextTo === edge.to && (nBlock ?? "") === (edge.toBlock ?? "");
          nQuote = "toQuote" in rest ? edgeQuote(rest.toQuote) : endSame ? edge.toQuote || "" : "";
          if (!nBlock) nQuote = "";
          rest.toQuote = nQuote;
        }
        const endMoved = ["from", "fromBlock", "to", "toBlock", "toQuote"].some((k) => k in rest);
        if (graphEdge) {
          // Margin notes BFA (review must-fix 1 and 3): the arrow and the graph say the same thing afterwards. A new label
          // is the core's relabel; other words of the same block are the core's new quote; other ends take the link off
          // the old ones and write it on the new ones in this undo step, or leave a plain board arrow when the new ends
          // cannot hold it. When the graph refuses to take the old link off, nothing changes.
          const old = { srcBlock: edge.graphFrom, target: edge.graphTo, name: was.ok ? was.label : String(edge.label || DEFAULT_LINK_LABEL).trim(), quote: edge.toQuote || "" };
          const ends = endMoved ? graphEnds(nextFrom, nextTo, nFromBlock, nBlock) : { srcBlock: edge.graphFrom, target: edge.graphTo };
          const sameEnds = Boolean(ends) && ends.srcBlock === edge.graphFrom && ends.target === edge.graphTo;
          const requoted = normQuote(nQuote) !== normQuote(edge.toQuote);
          const relabeled = label !== undefined && now.label !== old.name;
          const toItem = board.items.get(nextTo);
          const wantNew = Boolean(ends) && (nQuote
            ? spanWantsGraphLink({ toQuote: nQuote, toBlock: nBlock }, toItem)
            : wantsGraphLink({ to: nextTo, toBlock: nBlock }, toItem, linkMarks));
          const refuse = (reason, what) => {
            emit("toast", { message: graphRefusal(reason, what) || `"${String(label ?? edge.label ?? "").trim()}" cannot name the graph link; the label stays.` });
          };
          if (sameEnds && (!requoted || wantNew)) {
            let plan = requoted ? planGraphChange(old, { quote: nQuote }) : null;
            if (plan && !plan.ok && plan.reason !== "not-found") { refuse(plan.reason, "The arrow did not move"); return; }
            if (relabeled) {
              const at = plan?.ok ? { ...old, quote: nQuote, note: plan.note } : old;
              const re = planGraphChange(at, { label: now.label });
              if (!re.ok && re.reason !== "not-found") { refuse(re.reason, "Not renamed in the graph"); return; }
              if (re.ok) plan = plan?.ok ? { ok: true, ops: [...plan.ops, ...re.ops] } : re;
              else if (!plan?.ok && was.ok) {
                // The link is no longer in the graph: written again under the new label (BE).
                const on = planGraphLink({ ...ends, label: now.label, quote: nQuote });
                plan = on.ok ? on : null;
              }
            }
            if (plan?.ok) {
              runCoreOps(t, plan.ops);
              wrote.add(edge.graphFrom);
            }
          } else {
            const off = planGraphUnlink(old);
            if (!off.ok && off.reason !== "not-found") { refuse(off.reason, "The arrow did not move"); return; }
            let ops = off.ok ? off.ops : [];
            let held = null;
            if (wantNew) {
              const on = planGraphLink({ ...ends, label: now.label, quote: nQuote, note: off.ok && ends.srcBlock === old.srcBlock ? off.note : null });
              if (on.ok) {
                ops = [...ops, ...on.ops];
                held = ends;
              }
            }
            runCoreOps(t, ops);
            wrote.add(old.srcBlock);
            if (held) wrote.add(held.srcBlock);
            rest.graphFrom = held ? held.srcBlock : undefined;
            rest.graphTo = held ? held.target : undefined;
          }
        } else if (nQuote && !(endSame && nQuote === (edge.toQuote || "")) && now.ok && spanWantsGraphLink({ toQuote: nQuote, toBlock: nBlock }, board.items.get(nextTo))) {
          // Margin notes BE-4: a plain arrow moved onto highlighted words writes the span link.
          const ends = graphEnds(nextFrom, nextTo, nFromBlock, nBlock);
          const on = ends ? planGraphLink({ ...ends, label: now.label, quote: nQuote }) : null;
          if (on?.ok) {
            runCoreOps(t, on.ops);
            rest.graphFrom = ends.srcBlock;
            rest.graphTo = ends.target;
            wrote.add(ends.srcBlock);
          }
        }
        const next = edgePlexus(id, rest);
        t.props(id, next);
        const dir = rest.dir ?? edge.dir;
        const nextLabel = label ?? edge.label;
        const merged = normalizeEdge(next);
        const blocksChanged = (merged.fromBlock ?? "") !== (edge.fromBlock ?? "") || (merged.toBlock ?? "") !== (edge.toBlock ?? "");
        if (rest.dir !== undefined && rest.dir !== edge.dir || label !== undefined && label !== edge.label || blocksChanged || nextFrom !== edge.from || nextTo !== edge.to) {
          // Fix R4 (live L2): a label-only change keeps both stored ends byte for byte.
          const endsKept = !blocksChanged && nextFrom === edge.from && nextTo === edge.to && dir === edge.dir;
          const kept = endsKept ? relabelEdgeString(edge.string, nextLabel) : null;
          t.string(id, kept ?? edgeStringFor(nextFrom, nextTo, dir, nextLabel, merged.fromBlock, merged.toBlock));
        }
      }).then((res) => {
        for (const w of wrote) { try { host.forgetAttrKids?.({ uid: w }); } catch { /* memo only */ } }
        return res;
      });
    },

    // Margin notes BE: a derived link's menu "Remove link from graph". Takes the link's label off the source card's
    // block for the target (the mark's highlight, or the target card's block), in one undo step. A link with several
    // labels loses all of them. { ok, removed } or { ok: false, reason }.
    removeGraphLink(given) {
      const link = given?.key ? visibleLinks.find((l) => l.key === given.key) || given : given;
      if (!link || !board) return Promise.resolve({ ok: false, reason: "unresolved" });
      const ends = graphEnds(link.from, link.to, "", link.toBlock || "");
      if (!ends) return Promise.resolve({ ok: false, reason: "unresolved" });
      const names = (link.labels || []).filter((n) => n && n !== "mentions");
      if (!names.length) return Promise.resolve({ ok: false, reason: "not-attribute" });
      // Margin notes BFA: each label through the core's planUnlink, chained on one tree. A refusal (the reference under
      // it would become a link, or children that were not read) removes nothing at all, and says why.
      let note = null;
      let refused = "";
      const ops = [];
      for (const name of names) {
        const off = planGraphUnlink({ ...ends, name, quote: link.toQuote || "", note });
        if (off.ok) {
          ops.push(off.ops);
          note = off.note;
        } else if (off.reason !== "not-found") {
          refused = off.reason;
          break;
        }
      }
      if (refused) {
        emit("toast", { message: graphRefusal(refused, "Nothing was removed from the graph") });
        return Promise.resolve({ ok: false, reason: refused });
      }
      if (!ops.length) return Promise.resolve({ ok: false, reason: "not-found" });
      return txn((t) => {
        for (const list of ops) runCoreOps(t, list);
      }).then(() => {
        try { host.forgetAttrKids?.({ uid: ends.srcBlock }); } catch { /* memo only */ }
        refreshLinks({ edit: true });
        return { ok: true, removed: ops.length };
      });
    },

    flipEdge(id) {
      // Margin notes BE-4: an arrow that ends on words is a span link in the graph, and a span cannot be a start. Turning
      // it round would leave board and graph disagreeing, so it is refused.
      // Margin notes BFA: so is an arrow whose graph link ends on a whole highlight; graph links run note to highlight.
      const flip = board?.edges.get(id);
      if (flip?.toQuote || (flip?.graphFrom && flip?.graphTo)) {
        emit("toast", { message: flip.toQuote ? "An arrow that ends on highlighted words cannot be reversed." : "An arrow that is a link in the graph cannot be reversed." });
        return Promise.resolve(null);
      }
      return txn((t) => {
        const edge = board.edges.get(id);
        if (!edge) return;
        t.props(id, edgePlexus(id, { from: edge.to, to: edge.from, fromSide: edge.toSide, toSide: edge.fromSide, fromBlock: edge.toBlock, toBlock: edge.fromBlock }));
        t.string(id, edgeStringFor(edge.to, edge.from, edge.dir, edge.label, edge.toBlock, edge.fromBlock));
      });
    },

    deleteEdges(uids) {
      return txn((t) => { removeEdges(t, uids); });
    },

    // The outline's own Delete: the region and every arrow that ends on it, one undo.
    deleteRegion(regionUid) {
      return txn((t) => {
        const id = String(regionUid || "");
        if (!imageRegionBlock(id)) return;
        const edges = [];
        for (const edge of board.edges.values()) {
          if (edge.fromBlock === id || edge.toBlock === id) edges.push(edge.uid);
        }
        removeEdges(t, edges, { force: new Set([id]) });
      });
    },

    setRegionCaption(uid, caption) {
      return txn((t) => {
        let current = "";
        try { current = host.blockString?.(uid) || ""; } catch { return; }
        const next = renameRegionCaption(current, caption);
        if (!next || next === current) return;
        t.string(uid, next);
      });
    },

    // Region outline plus the arrow, one undo. The region lives under the source image,
    // which may be a block the card only references. A page the user cannot write is refused.
    addRegionEndpoint({ from, to, frac, fromBlock, fromSide, toSide, label = "", poly } = {}) {
      return txn((t) => {
        if (!from || !to || from === to || !board.items.has(from) || !board.items.has(to)) return null;
        const regionUid = writeImageRegion(t, board.items.get(to), frac, label, undefined, poly);
        if (!regionUid) return null;
        const container = ensureContainer(t);
        return t.create({
          parent: container,
          order: "last",
          string: edgeStringFor(from, to, "one", label, fromBlock, regionUid),
          plexus: serializeEdge({ from, to, dir: "one", fromSide, toSide, fromBlock, toBlock: regionUid }),
        });
      });
    },

    // A region alone, under the card's source image, with a known uid so an arrow can start from it at once.
    addRegionOn({ on, frac, uid, label = "", poly } = {}) {
      return txn((t) => {
        if (!on || !board.items.has(on)) return null;
        return writeImageRegion(t, board.items.get(on), frac, label, uid, poly);
      });
    },

    // A pin reads the links as they are now: a drawn arrow (it has a key) the card's text no longer has is not written.
    pinLink(given) {
      flushFanout();
      settleLocalEdit();
      const link = given?.key ? visibleLinks.find((l) => l.key === given.key) : given;
      if (!link) return Promise.resolve(null);
      const first = link?.labels?.[0];
      const label = first && first !== "mentions" ? first : "";
      // Margin notes BE-4: a span link pins onto its words and takes over the graph link (relabel moves it).
      const span = link.toBlock && link.toQuote ? { toQuote: link.toQuote, graphLink: link.kind === "attr" } : {};
      return session.addEdge({ from: link.from, to: link.to, label, dir: "one", ...(link.toBlock ? { toBlock: link.toBlock } : {}), ...span });
    },

    // Up to PIN_BATCH faint links as connections in one undo step. Links a connection already covers are skipped.
    pinLinks(given) {
      flushFanout();
      settleLocalEdit();
      const now = new Map(visibleLinks.map((l) => [l.key, l]));
      const links = (Array.isArray(given) ? given : []).map((l) => (l?.key ? now.get(l.key) : l)).filter(Boolean);
      return txn((t) => {
        const list = links;
        const seen = new Set();
        const fresh = coveredBy(list.filter((l) => l?.from && l?.to && l.from !== l.to && !seen.has(l.key) && seen.add(l.key)), board).visible;
        const made = [];
        let container = null;
        for (const link of fresh.slice(0, PIN_BATCH)) {
          if (!board.items.has(link.from) || !board.items.has(link.to)) continue;
          const first = link.labels?.[0];
          const label = first && first !== "mentions" ? first : "";
          let props = serializeEdge({ from: link.from, to: link.to, dir: "one", toBlock: link.toBlock, toQuote: link.toQuote });
          // Margin notes BFA (as pinLink): a span link pinned in a batch takes over its graph link, so a rename moves it.
          if (link.toBlock && link.toQuote && link.kind === "attr") {
            const ends = graphEnds(link.from, link.to, "", props.toBlock || "");
            const plan = ends ? planGraphLink({ ...ends, label, quote: props.toQuote || "" }) : null;
            if (plan?.ok) {
              runCoreOps(t, plan.ops);
              props = serializeEdge({ ...props, graphFrom: ends.srcBlock, graphTo: ends.target });
            }
          }
          container ??= ensureContainer(t);
          made.push(t.create({ parent: container, order: "last", string: edgeStringFor(link.from, link.to, "one", label, props.fromBlock, props.toBlock), plexus: props }));
        }
        return made;
      });
    },

    get cardRefs() {
      return { on: cardRefsOn(board), big: (board?.items?.size || 0) > CARD_REFS_MAX };
    },

    // The enhanced board's ref arrows. Under the size cap the default is on; past it the key does not matter.
    setCardRefs(on) {
      return txn((t) => {
        if (!board.enhanced) return false;
        const base = rawPlexus(uid);
        const next = { ...base, refs: on !== false };
        if (stable(next) !== stable(base)) t.props(uid, next);
        return true;
      });
    },

    // Margin notes BE: highlight uid -> [clipping card uids] for the clippings the view has read. A derived link whose
    // target is such a highlight lands on its mark. Reads only the eids of highlights that are new (linkDelta).
    setLinkMarks(index) {
      if (destroyed) return false;
      const next = index instanceof Map ? index : new Map();
      const key = markIndexKey(next);
      if (key === linkMarksKey) return false;
      linkMarksKey = key;
      linkMarks = new Map(next);
      if (linkMode !== "off" && board) refreshLinks({ edit: true });
      return true;
    },

    // The tray's child -> parent map of the followed outline. Only a tree pointer uses it.
    setFollowParents(map) {
      if (destroyed || !followPointer()?.tree) return;
      followParents = map instanceof Map && map.size ? map : null;
      recomputeLinks(false);
    },

    async writeToGraph(edgeUid) {
      const edge = board?.edges.get(edgeUid);
      if (!edge) return { ok: false, reason: "unresolved" };
      const label = String(edge.label ?? "").trim();
      if (!label) return { ok: false, reason: "empty-label" };
      if (label.includes("::")) return { ok: false, reason: "invalid-label" };
      if (/^BT_attr/i.test(label) || label.toLowerCase() === LINK_QUOTE_ATTR) return { ok: false, reason: "reserved-label" };
      if (label.length > 60) return { ok: false, reason: "too-long" };
      // Margin notes BFA: the label rules of a graph link (checkLinkLabel) hold here too.
      const chk = checkLinkLabel(label, { passThrough: passNames() });
      if (!chk.ok) {
        const reason = chk.reason === "empty" ? "empty-label" : chk.reason === "too-long" ? "too-long" : chk.reason === "reserved" || chk.reason === "pass-through" ? "reserved-label" : "invalid-label";
        return { ok: false, reason };
      }
      const src = board.items.get(edge.from);
      const dst = board.items.get(edge.to);
      if (!src || !dst) return { ok: false, reason: "unresolved" };
      const dstRef = edge.toBlock ? `((${edge.toBlock}))` : semanticRef(dst);
      let stamp = stampList();
      const write = (fn) => {
        const list = stamp;
        stamp = [];
        return list.length ? stampedRun(list, fn) : queue.run(fn);
      };
      try {
        // R9: the source entity's attributes through the attribute model. A refs-only tail gets the ref appended, a bare
        // Name:: a child, a text tail a new block; a ref that is already a value writes nothing.
        const passThrough = passNames();
        if (isPassThrough(label, passThrough)) return { ok: false, reason: "reserved-label" };
        let ref;
        if (targetReadOnly(src)) ref = { uid: src.uid };
        else if (src.kind === "page") {
          const title = src.target.title;
          let home = src.target.uid ?? null;
          if (!home) {
            try { home = host.pageUid?.(title) ?? host.pullPage?.(title)?.[UID] ?? null; } catch { home = null; }
          }
          if (!home) return { ok: false, reason: "no-page" };
          ref = { title, uid: home };
        } else {
          const srcUid = src.kind === "block" ? src.target.uid : src.uid;
          if (host.blockString(srcUid) == null) return { ok: false, reason: "unresolved" };
          ref = { uid: srcUid };
        }
        const home = ref.uid;
        const kids = readAttrKids(ref);
        if (!Array.isArray(kids)) return { ok: false, reason: "unresolved" };
        const assertions = assertionsOf(kids, { passThrough, parent: home });
        const want = refTokens(dstRef)?.[0]?.key ?? attrValueKey(dstRef);
        if (assertions.some((a) => a.name === label && a.values.some((v) => v.key === want))) return { ok: true, reason: "exists" };
        const plan = planAddValue({ name: label, assertions, ref: dstRef, home, passThrough });
        if (!plan) return { ok: false, reason: "unresolved" };
        if (plan.op === "string") await write(() => host.updateString(plan.uid, plan.string));
        else await write(() => host.createBlock({ parentUid: plan.parent, order: "last", string: plan.string }));
        try { host.forgetAttrKids?.(ref); } catch { /* memo only */ }
        return { ok: true, reason: plan.op === "create" && plan.parent === home ? "created" : "appended" };
      } catch (err) {
        emit("toast", { message: "Couldn't write the connection to the graph." });
        return { ok: false, reason: "write-failed" };
      }
    },

    async undo() {
      flushFanout();
      try {
        await queue.run(async () => { ledger.clear(); await host.undo(); });
        resetLaneState();
        repull({ patch: true });
        republishOutline();
      } catch (err) { handleFailure(err); }
    },

    // PXD-21: a toast's Undo. undoMark() resolves, once the writes already queued have run, to the id of the change
    // now on top of the undo log; undoChange(mark) undoes that change only while it is still on top (every chunk of
    // it), and resolves false when it is not: undone already, or a later change sits above it.
    // `after` (an undoSeq() taken before the change was asked for) makes a change that wrote nothing mark 0, not the
    // older change below it.
    undoMark(after) {
      return queue.idle().then(() => {
        const top = host.undoMark?.() || 0;
        return Number.isFinite(after) && top <= after ? 0 : top;
      }, () => 0);
    },

    undoSeq() {
      return host.undoSeq?.() ?? 0;
    },

    async undoChange(mark) {
      flushFanout();
      try {
        const id = await mark;
        const undone = await queue.run(async () => {
          if (!host.undoTopIs?.(id)) return false;
          ledger.clear();
          for (let i = 0; i < 64 && host.undoTopIs(id); i++) await host.undo();
          return true;
        });
        if (!undone) return false;
        resetLaneState();
        repull({ patch: true });
        republishOutline();
        return true;
      } catch (err) { handleFailure(err); return false; }
    },

    async redo() {
      flushFanout();
      try {
        await queue.run(async () => { ledger.clear(); await host.redo(); });
        resetLaneState();
        repull({ patch: true });
        republishOutline();
      } catch (err) { handleFailure(err); }
    },

    async enhance() {
      if (!board) return { enhanced: false, reason: "no-board" };
      // txn() reports a failed write through handleFailure and resolves: the sync state is the only sign of it.
      if (board.virtual) {
        await txn((t) => { t.props(uid, withBoardMarker(rawPlexus(uid), true)); });
        if (syncState === "failed") return { enhanced: false, reason: "write-failed" };
        return { enhanced: true, kind: "virtual", counts: null };
      }
      if (board.enhanced) return { enhanced: false, reason: "already" };
      // Restore leaves the edited item props in place. Importing again would overwrite that layout and duplicate connections.
      if (hasStoredLayout()) {
        await txn((t) => { t.props(uid, withBoardMarker(rawPlexus(uid), true)); });
        if (syncState === "failed") return { enhanced: false, reason: "write-failed" };
        return { enhanced: true, kind: "kept", counts: null };
      }
      let source = readV06Entry(host, uid);
      let kind = "v06";
      if (!source) {
        const native = readNative(host, uid);
        source = native.nodes.length ? native : null;
        kind = source ? "native" : "none";
      }
      const plan = planImport(board, source, { gen: () => host.generateUid() });
      // Roam skips a collapsed block's children, so an open board with an outline is collapsed in the same run.
      const collapse = collapseOutline() && raw?.[OPEN] !== false;
      let counts = null;
      try {
        counts = await queue.run(() => grouped(async () => {
          ledger.clear();
          // A failed import undoes its own writes and throws. A fold that fails after it leaves an enhanced board
          // with its outline open: that is not a failed import.
          const done = await executeImport(plan, host, board);
          if (collapse) {
            try { await host.setOpen(uid, false); } catch (err) { console.warn("[plexus session] fold after enhance failed", err); }
          }
          return done;
        }));
      } catch (err) {
        handleFailure(err);
        return { enhanced: false, reason: "write-failed" };
      }
      repull();
      return { enhanced: true, kind, counts };
    },

    setHighlighterTags(on) {
      return txn((t) => { t.props(uid, { ...rawPlexus(uid), highlighterTags: on === true }); });
    },

    allowVirtual() {
      if (destroyed) return;
      virtualAllowed = true;
      publish();
    },

    restoreNative() {
      return txn((t) => { t.props(uid, withBoardMarker(rawPlexus(uid), false)); });
    },

    // O(1) in-memory check for whether a block uid belongs to this board's block tree (zero Roam queries).
    hasBlock(id) {
      return Boolean(id && (id === uid || ix().has(id)));
    },

    // Unit D: Option-drag cards/sections from the board into a Roam outline anywhere on screen.
    // Writes one undo step via host.group (custom undo past MAX_GROUP_WRITES); never modifies or stamps the board.
    async dropToOutline(uids, target, { alias = false } = {}) {
      if (!board || destroyed || gone || !target) return null;
      let parentUid = typeof target.parentUid === "string" ? target.parentUid : "";
      let order = target.order;
      const blockUid = typeof target.blockUid === "string" ? target.blockUid : "";
      if (blockUid && (blockUid === uid || rawNode(blockUid))) return null;
      if (!parentUid) {
        if (!blockUid) return null;
        if (target.position === "child") {
          parentUid = blockUid;
          order = target.order === "last" || Number.isInteger(target.order) ? target.order : 0;
        } else if (target.zoomedRoot) {
          parentUid = blockUid;
          order = target.position === "after" ? "last" : 0;
        } else {
          const loc = host.blockLocation?.(blockUid);
          if (!loc?.parentUid) return null;
          parentUid = loc.parentUid;
          order = target.position === "before" ? loc.order : loc.order + 1;
        }
      }
      if (!parentUid || parentUid === uid || rawNode(parentUid)) return null;
      // FD-1: one pull of target's parents at drop time to refuse dropping into any board's block tree.
      const checkUid = blockUid || parentUid;
      const checkedSym = Symbol.for("pxd.outline.ancestryChecked");
      if (target[checkedSym] !== checkUid && typeof host.pullEntity === "function") {
        let pulled = null;
        try { pulled = host.pullEntity(OUTLINE_PARENTS_PULL, checkUid); } catch { pulled = null; }
        if (isBoardTreeNode(pulled, uid)) return null;
      }
      if (order === undefined || order === null) order = "last";
      const resolve = (id) => {
        try { return host.blockString?.(id) ?? null; } catch { return null; }
      };
      const plan = planOutlineDrop(board, rects, uids, { alias: Boolean(alias), resolve });
      if (!plan.nodes.length) return null;
      if (!bulkAllowed(plan.count)) return null;
      const ops = [];
      const created = [];
      const emitOps = (nodes, parent, startOrder) => {
        nodes.forEach((node, idx) => {
          const newUid = host.generateUid();
          const ord = typeof startOrder === "number" ? startOrder + idx : startOrder;
          ops.push({ op: "create", uid: newUid, parent, order: ord, string: node.string });
          created.push(newUid);
          if (node.children?.length) emitOps(node.children, newUid, 0);
        });
      };
      emitOps(plan.nodes, parentUid, order);
      const custom = {
        when: "over-native-limit",
        forward: ops,
        async undo() {
          await execute([...created].reverse().map((id) => ({ op: "delete", uid: id })));
        },
        async redo() {
          await execute(ops);
        },
      };
      const active = ops.length > MAX_GROUP_WRITES ? custom : null;
      try {
        await queue.run(() => grouped(async () => {
          if (active) host.setCustomUndo?.(active);
          try {
            await execute(ops, { hold: true, suspend: !active });
          } catch (err) {
            if (active) host.setCustomUndo?.(null);
            throw err;
          }
        }));
      } catch (err) {
        handleFailure(err);
        return null;
      }
      return { created, count: created.length, parentUid, order };
    },

    // A second mount of this board. The watch stays up when it is already live.
    retain() {
      if (destroyed) return;
      holders += 1;
      syncBoardWatch(true);
      unparkLinks();
    },

    // Drop this holder's pull watch without destroying the session.
    pauseWatches() {
      if (destroyed || pausedHolds >= holders) return;
      pausedHolds += 1;
      syncBoardWatch(false);
      if (linksParked()) parkLinks();
    },

    // Put the watch back. One pullBoard applies edits that landed while paused.
    resumeWatches() {
      if (destroyed || pausedHolds <= 0) return;
      pausedHolds -= 1;
      const wasOn = boardWatchOn && !boardWatchHeld;
      syncBoardWatch(!boardWatchOn);
      if (wasOn) catchUpBoard();
      unparkLinks();
    },

    // A ref is leaving. A paused ref already dropped its watch hold.
    forget(opts) {
      if (destroyed || holders <= 0) return;
      if (opts?.paused === true && pausedHolds > 0) pausedHolds -= 1;
      holders -= 1;
      if (holders === 0) return;
      syncBoardWatch(false);
      unparkLinks();
    },

    release() { /* replaced by acquireSession */ },
    destroy() {
      if (destroyed) return;
      flushFanout();
      dropFanout();
      destroyed = true;
      offDerived?.();
      mindRefJob?.();
      mindRefJob = null;
      try { editStringOff(); } catch { /* already dropped */ }
      try { host.noteEditing?.(uid, null); } catch { /* host */ }
      if (boardWatchOn) {
        boardWatchOn = false;
        boardWatchHeld = false;
        try { boardWatch(); } catch { /* already dropped */ }
      }
      boardWatch = () => {};
      if (resumeRetry != null) { clearTimeout(resumeRetry); resumeRetry = null; }
      if (highlightHoldTimer != null) { clearTimeout(highlightHoldTimer); highlightHoldTimer = null; }
      if (localEditTimer != null) { clearTimeout(localEditTimer); localEditTimer = null; }
      disposeHighlightWatches();
      cancelScheduledLinks();
      linkResolve?.();
      linkPromise = null;
      linkResolve = null;
      listeners.clear();
      ledger.clear();
      autoSizePending.clear();
      autoFittedSizes.clear();
      userResized.clear();
      for (const fn of destroyHooks.splice(0)) {
        try { fn(); } catch (err) { console.error("[plexus session]", err); }
      }
    },
  };

  // A nested board is one card block: the board string plus its layout and `v: 2` in a single create.
  function makeBoard(t, rect, title, exclude, centerOf = rect) {
    const parent = containerAt(board, { x: centerOf.x + centerOf.w / 2, y: centerOf.y + centerOf.h / 2 }, { rects, exclude });
    const rel = toRelative(board, parent, { x: rect.x, y: rect.y }, rects);
    return t.create({
      parent,
      string: boardString(title),
      plexus: serializeItemLayout({ x: rel.x, y: rel.y, w: rect.w, h: rect.h, v: SCHEMA_VERSION }),
      open: collapseOutline() ? false : undefined,
    });
  }

  // Moves top-level items into a child board (rebased to its origin). An arrow whose both ends move
  // follows them into the child Connections block. An arrow with one end outside stays on this board
  // and keeps the moved card's uid: nothing is rewritten or deleted for that arrow.
  function moveItemsInto(t, top, boardUid, origin, place, track = {}) {
    const moved = track.moved ?? new Set([...top].flatMap((id) => [id, ...descendantsOf(board, id)]));
    // A nested board that is only virtual (auto-enhance) gets its marker with the first card moved into it.
    if (rawPlexus(boardUid).v !== SCHEMA_VERSION) t.props(boardUid, withBoardMarker(rawPlexus(boardUid), true));
    for (const id of top) {
      const r = rects.get(id);
      t.move(id, boardUid, insertOrder(boardUid));
      t.props(id, itemPlexus(id, { x: round1(r.x - origin.x + place.x), y: round1(r.y - origin.y + place.y) }));
    }
    let childContainer = null;
    const childEdges = () => {
      if (childContainer) return childContainer;
      const existing = kidsOf(rawNode(boardUid)).find((k) => readPlexus(k[PROPS])?.type === "edges");
      if (existing) { childContainer = existing[UID]; return childContainer; }
      childContainer = t.create({ parent: boardUid, order: "last", string: "Connections", plexus: { type: "edges" }, open: false });
      if (track.info) track.info.createdContainer = childContainer;
      return childContainer;
    };
    // Snapshot first: moving one edge out renumbers its siblings, and undo needs the original positions.
    const followed = [...board.edges.values()].filter((e) => moved.has(e.from) && moved.has(e.to));
    const snapshots = new Map();
    for (const e of followed) {
      const hit = ix().get(e.uid);
      if (hit?.parent) {
        snapshots.set(e.uid, { uid: e.uid, parent: hit.parent[UID], order: kidsOf(hit.parent).indexOf(hit.node), plexus: clone(readPlexus(hit.node[PROPS])), string: hit.node[STR] ?? "", relocated: true });
      }
    }
    for (const e of followed) {
      const snapshot = snapshots.get(e.uid);
      if (snapshot) track.undoEdges?.push(snapshot);
      t.move(e.uid, childEdges(), "last");
    }
  }

  function makeSection(t, rect, title, color, adopt, lane) {
    const parent = containerAt(board, { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }, { rects });
    const rel = toRelative(board, parent, { x: rect.x, y: rect.y }, rects);
    const members = adopt ?? itemsInRect(board, rect, rects, { mode: "contain" });
    const size = clampSize("section", rect.w, rect.h);
    const layout = { type: "section", x: rel.x, y: rel.y, w: size.w, h: size.h, color };
    if (lane?.look === "lane") {
      layout.look = "lane";
      layout.axis = lane.axis === "vertical" ? "vertical" : "horizontal";
    }
    const sectionUid = t.create({
      parent,
      string: title,
      plexus: serializeItemLayout(layout),
    });
    for (const id of members) {
      if (id === sectionUid) continue;
      const r = rects.get(id);
      t.move(id, sectionUid, "last");
      t.props(id, itemPlexus(id, { x: round1(r.x - rect.x), y: round1(r.y - rect.y) }));
    }
    return sectionUid;
  }

  let offDerived = null;
  const stored = host.storedDerived?.(uid);
  if (stored?.links && linkMode !== "off" && board) {
    allLinks = stored.links;
    recomputeLinks(true);
    const takeDerived = () => {
      const next = host.storedDerived?.(uid);
      if (destroyed || !next?.links) return;
      allLinks = next.links;
      recomputeLinks(false);
    };
    host.onBoardVerified?.(uid, takeDerived);
    offDerived = host.onDerivedRefreshed?.(uid, takeDerived) || null;
  } else if (linkMode !== "off" && board) refreshLinks();

  const api = {
    uid,
    host,
    settings,
    txn,
    writeInkSnapshot,
    bulkAllowed,
    rawNode,
    ix,
    kidsOf,
    rawPlexus,
    itemPlexus,
    edgePlexus,
    laneKids,
    laneResolve,
    laneWrites,
    targetReadOnly,
    passNames,
    insertOrder,
    ensureContainer,
    edgeStringFor,
    refOf,
    applyFit,
    board: () => board,
    rects: () => rects,
    queue,
    isGone: () => gone || destroyed,
    setting,
    clone,
    round1,
    emit,
    onDestroy(fn) {
      if (typeof fn === "function") destroyHooks.push(fn);
    },
    onMoveItems(fn) {
      if (typeof fn !== "function") return () => {};
      moveHooks.push(fn);
      return () => {
        const at = moveHooks.indexOf(fn);
        if (at >= 0) moveHooks.splice(at, 1);
      };
    },
    onDeleteItems(fn) {
      if (typeof fn !== "function") return () => {};
      deleteHooks.push(fn);
      return () => {
        const at = deleteHooks.indexOf(fn);
        if (at >= 0) deleteHooks.splice(at, 1);
      };
    },
  };
  for (const fn of [...extensions]) {
    try { fn(session, api); } catch (err) { console.error("[plexus session] extension", err); }
  }
  return session;
}

export function acquireSession(boardUid, options = {}) {
  const { host } = options;
  const entry = registry.get(boardUid);
  if (entry && entry.host === host) {
    entry.refs++;
    if (options.virtual === true) entry.session.allowVirtual?.();
    entry.session.retain?.();
    return entry.session;
  }
  if (entry) {
    entry.session.destroy();
    registry.delete(boardUid);
  }
  const session = createSession(boardUid, options);
  const record = { host, session, refs: 1 };
  registry.set(boardUid, record);
  session.release = (opts) => {
    if (registry.get(boardUid) !== record || record.refs <= 0) return;
    record.refs--;
    if (record.refs === 0) {
      session.destroy();
      registry.delete(boardUid);
      return;
    }
    session.forget?.(opts);
  };
  return session;
}

// True when acquireSession(boardUid) with this host would reuse a live session (no board read).
export function hasSession(boardUid, host) {
  const entry = registry.get(boardUid);
  return Boolean(entry && entry.host === host);
}

export function resetSessions() {
  for (const record of [...registry.values()]) record.session.destroy();
  registry.clear();
}
