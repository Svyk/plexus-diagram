// Shared board writes for the AI tools and window.PlexusDiagram.
// The AI path passes context so asUser stamps the AI. The public path passes none, so the write is the human's.
import { buildBoard, worldRects } from "./board.js";
import { MAX_GROUP_WRITES } from "../host/roam.js";
import { boardVersion } from "./public-api.js";
import { CARD_FONT_MAX, CARD_FONT_MIN, DEFAULT_SIZES, DIRS, PALETTE, styleColor } from "./schema.js";
import { SHAPES, canonicalShape, shapeDefaultSize } from "./shapes.js";

export const ADD_CAP = 45;

export function boardUidOf(raw) {
  const s = String(raw ?? "").trim().replace(/^\(\(/, "").replace(/\)\)$/, "").trim();
  if (!s) throw new Error("Give a board uid");
  return s;
}

export function boardsMatching(rows, page) {
  const needle = String(page ?? "").trim().toLowerCase();
  const list = Array.isArray(rows) ? rows : [];
  return list.filter((r) => !needle || String(r.pageTitle ?? "").toLowerCase().includes(needle));
}

export function publicBoardRows(rows, page) {
  return boardsMatching(rows, page).map((r) => ({
    uid: r.uid,
    title: r.title,
    pageUid: r.pageUid,
    pageTitle: r.pageTitle,
    cards: r.count,
  }));
}

// Where new things go: left of the board, below everything (or the origin on an empty board).
export function boardArea(board, rects) {
  let left = Infinity;
  let bottom = -Infinity;
  for (const item of board.items.values()) {
    if (item.parentUid !== board.uid) continue;
    const r = rects.get(item.uid);
    if (!r) continue;
    left = Math.min(left, r.x);
    bottom = Math.max(bottom, r.y + r.h);
  }
  return Number.isFinite(left) ? { x: left, y: bottom + 80 } : { x: 0, y: 0 };
}

export function autoPlace(n, area, { w = 280, h = 160, gap = 40, cols = 4 } = {}) {
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({ x: area.x + (i % cols) * (w + gap), y: area.y + Math.floor(i / cols) * (h + gap) });
  }
  return out;
}

const NOT_BOARD = "Not a Plexus board. Open it in Roam and run Plexus Diagram: Enhance this diagram first.";

export function loadPlexusBoard(raw, pullBoard) {
  const uid = boardUidOf(raw);
  const pulled = typeof pullBoard === "function" ? pullBoard(uid) : null;
  if (boardVersion(pulled) !== 2) throw new Error(NOT_BOARD);
  const board = buildBoard(pulled);
  if (!board) throw new Error(NOT_BOARD);
  return { uid, board };
}

export function assertCardBatch(cards) {
  const list = Array.isArray(cards) ? cards : [];
  if (!list.length) throw new Error("Give at least one card");
  if (list.length > ADD_CAP) throw new Error("At most 45 cards per call (Roam undo holds 50 changes)");
  return list;
}

// joinPlaced: a card that brought its own x and y still joins the section (the public API).
// Otherwise only auto-placed cards do, including rows past the section's bottom; auto-fit grows it around them.
export function placeCards(board, cards, section, { joinPlaced = false } = {}) {
  const rects = worldRects(board);
  let area = boardArea(board, rects);
  let cols = 4;
  let into = null;
  if (section) {
    const sec = board.items.get(boardUidOf(section));
    if (!sec || sec.type !== "section") throw new Error(`Not a section on this board: ${section}`);
    const r = rects.get(sec.uid);
    area = { x: r.x + 24, y: r.y + 60 };
    cols = Math.max(1, Math.floor((r.w - 24) / 320));
    into = sec.uid;
  }
  const slots = autoPlace(cards.length, area, { cols });
  return cards.map((c, i) => {
    const text = String(c?.text ?? "").trim();
    if (!text) throw new Error("Every card needs text");
    const placed = Number.isFinite(c.x) && Number.isFinite(c.y);
    const card = { string: text, x: placed ? c.x : slots[i].x, y: placed ? c.y : slots[i].y };
    if (into && (joinPlaced || !placed)) card.into = into;
    return card;
  });
}

export function prepareSection(board, spec = {}) {
  const area = boardArea(board, worldRects(board));
  const num = (v, d) => (Number.isFinite(v) ? v : d);
  const rect = { x: num(spec.x, area.x), y: num(spec.y, area.y), w: num(spec.w, 640), h: num(spec.h, 400) };
  const title = String(spec.title ?? "").trim() || "Section";
  return { rect, title };
}

export function prepareEdges(board, edges) {
  const list = Array.isArray(edges) ? edges : (edges && typeof edges === "object" ? [edges] : []);
  if (!list.length) throw new Error("Give at least one connection");
  if (list.length > ADD_CAP) throw new Error("At most 45 connections per call (Roam undo holds 50 changes)");
  return list.map((edge) => {
    const from = boardUidOf(edge?.from);
    const to = boardUidOf(edge?.to);
    for (const id of [from, to]) if (!board.items.has(id)) throw new Error(`Not an item on this board: ${id}`);
    const dir = DIRS.includes(edge?.direction) ? edge.direction : "one";
    return { from, to, label: String(edge?.label ?? ""), dir };
  });
}

// Several arrows are one undo step when the session host can group writes. Otherwise each addEdge is its own step.
export async function writeEdges(session, edges) {
  const write = async () => {
    const uids = [];
    for (const edge of edges) {
      const uid = await session.addEdge(edge);
      uids.push(uid || null);
      if (!uid) break;
    }
    return uids;
  };
  if (edges.length > 1 && typeof session?.host?.group === "function") return session.host.group(write);
  return write();
}

export async function runBoardWrite({ context, raw, withSession, pullBoard, fn }) {
  const { uid } = loadPlexusBoard(raw, pullBoard);
  if (typeof withSession !== "function") throw new Error("Board not loaded");
  return withSession(uid, async (session) => {
    if (!session?.board) throw new Error("Board not loaded");
    let pending;
    let ran = false;
    const go = () => {
      ran = true;
      pending = session.asUser(context?.tokenUserUid, () => fn(session), { maxWrites: MAX_GROUP_WRITES });
      return pending;
    };
    if (typeof context?.asTokenUser === "function") context.asTokenUser(go);
    else go();
    if (!ran) throw new Error("Roam did not run the write");
    try {
      return await pending;
    } catch (err) {
      if (/one undo step holds/.test(String(err?.message))) throw err;
      throw new Error(`Roam did not save this change (${err?.message || err}). Plexus reloaded the board: read it and try again.`);
    }
  });
}

// ---- R11 HEP-17: text, shapes, mind maps, colours, moves, deletes and restore for the AI tools ----

export const TEXT_ALIGNS = Object.freeze(["left", "center", "right", "justify"]);
export const SHAPE_BORDER_WIDTH_NAMES = Object.freeze(["thin", "regular", "thick"]);
export const SHAPE_BORDER_STYLE_NAMES = Object.freeze(["solid", "dashed"]);
const UID_RE = /^[\w-]{1,36}$/;
const finite = (v) => Number.isFinite(v);

export function assertBatch(list, noun, cap = ADD_CAP) {
  const arr = Array.isArray(list) ? list : [];
  if (!arr.length) throw new Error(`Give at least one ${noun}`);
  if (arr.length > cap) throw new Error(`At most ${cap} ${noun}s per call (Roam undo holds 50 changes)`);
  return arr;
}

// A colour the board stores: a palette name or #rrggbb. null, "" or "none" clears it. Anything else throws.
export function colorArg(v, { allowClear = true } = {}) {
  if (v == null || v === "" || v === "none") {
    if (allowClear) return null;
    throw new Error("Give a colour");
  }
  const c = styleColor(typeof v === "string" ? v.trim() : v);
  if (!c) throw new Error(`Unknown colour "${v}": use ${PALETTE.join(", ")} or #rrggbb`);
  return c;
}

// One text item or shape from a tool spec: { kind, text, shape, color, borderWidth, borderStyle, textAlign, fontSize,
// x, y, w, h }. Sizes default to the text box or the shape's own default size.
export function textItemSpec(spec) {
  const s = spec && typeof spec === "object" ? spec : {};
  const kind = s.kind === "shape" || (s.kind !== "text" && s.shape != null) ? "shape" : "text";
  const string = String(s.text ?? "").trim();
  if (kind === "text" && !string) throw new Error("A text item needs text");
  const out = { kind, string };
  if (kind === "shape") {
    const shape = canonicalShape(s.shape == null || s.shape === "" ? "rectangle" : s.shape === "rect" ? "rectangle" : s.shape);
    if (!shape) throw new Error(`Unknown shape "${s.shape}": use one of ${SHAPES.join(", ")}`);
    out.shape = shape;
    const def = shapeDefaultSize(shape);
    out.w = finite(s.w) && s.w > 0 ? s.w : def.w;
    out.h = finite(s.h) && s.h > 0 ? s.h : def.h;
    if (s.borderWidth != null) {
      if (!SHAPE_BORDER_WIDTH_NAMES.includes(s.borderWidth)) throw new Error("borderWidth must be thin, regular or thick");
      if (s.borderWidth !== "thin") out.borderWidth = s.borderWidth;
    }
    if (s.borderStyle != null) {
      if (!SHAPE_BORDER_STYLE_NAMES.includes(s.borderStyle)) throw new Error("borderStyle must be solid or dashed");
      if (s.borderStyle === "dashed") out.borderStyle = "dashed";
    }
  } else {
    if (finite(s.w) && s.w > 0) out.w = s.w;
    if (finite(s.h) && s.h > 0) out.h = s.h;
  }
  if (s.color != null) out.color = colorArg(s.color, { allowClear: false });
  if (s.textAlign != null) {
    if (!TEXT_ALIGNS.includes(s.textAlign)) throw new Error(`textAlign must be one of ${TEXT_ALIGNS.join(", ")}`);
    out.align = s.textAlign;
  }
  if (s.fontSize != null) {
    if (!Number.isInteger(s.fontSize) || s.fontSize < CARD_FONT_MIN || s.fontSize > CARD_FONT_MAX) throw new Error(`fontSize must be a whole number from ${CARD_FONT_MIN} to ${CARD_FONT_MAX}`);
    out.fontSize = s.fontSize;
  }
  if (finite(s.x) && finite(s.y)) { out.x = s.x; out.y = s.y; }
  return out;
}

// World positions for text items and shapes: a placed one keeps its x and y, the rest go in a grid below the board's
// content (or inside `section`, which they then join). Returns the specs with x, y, w, h and `into` (section uid).
export function placeTextItems(board, specs, section) {
  const rects = worldRects(board);
  let area = boardArea(board, rects);
  let cols = 4;
  let into = null;
  if (section) {
    const sec = board.items.get(boardUidOf(section));
    if (!sec || sec.type !== "section") throw new Error(`Not a section on this board: ${section}`);
    const r = rects.get(sec.uid);
    area = { x: r.x + 24, y: r.y + 60 };
    cols = Math.max(1, Math.floor((r.w - 24) / 280));
    into = sec.uid;
  }
  const sized = specs.map((s) => ({ ...s, w: s.w ?? DEFAULT_SIZES.text.w, h: s.h ?? DEFAULT_SIZES.text.h }));
  const unplaced = sized.filter((s) => !(finite(s.x) && finite(s.y)));
  const cellW = Math.max(240, ...unplaced.map((s) => s.w));
  const cellH = Math.max(48, ...unplaced.map((s) => s.h));
  const slots = autoPlace(unplaced.length, area, { w: cellW, h: cellH, gap: 40, cols });
  let k = 0;
  return specs.map((s, i) => {
    const placed = finite(s.x) && finite(s.y);
    const at = placed ? { x: s.x, y: s.y } : slots[k++];
    const out = { ...s, x: at.x, y: at.y, w: sized[i].w, h: sized[i].h, sized: s.w != null || s.h != null };
    if (into) out.into = into;
    return out;
  });
}

// A mind map outline { text, color?, children? } checked and counted. Every node is one block (one write).
export function mindOutlineSpec(outline, cap = ADD_CAP) {
  let count = 0;
  const walk = (node, depth) => {
    if (!node || typeof node !== "object") throw new Error("Every mind map node needs text");
    const text = String(node.text ?? "").trim();
    if (!text && depth === 0) throw new Error("The mind map needs a central topic (text)");
    count += 1;
    if (count > cap) return null;
    const out = { text };
    if (node.color != null) out.color = colorArg(node.color, { allowClear: false });
    const kids = node.children == null ? [] : node.children;
    if (!Array.isArray(kids)) throw new Error("children must be a list of nodes");
    out.children = [];
    for (const k of kids) {
      const c = walk(k, depth + 1);
      if (!c) return null;
      out.children.push(c);
    }
    return out;
  };
  const total = (node) => 1 + (Array.isArray(node?.children) ? node.children.reduce((a, k) => a + total(k), 0) : 0);
  const tree = walk(outline, 0);
  if (!tree) throw new Error(`This mind map has ${total(outline)} nodes, but one call makes at most ${cap} (one undo step). Add the rest with another call.`);
  return { tree, count };
}

// Where a new mind map's root goes (world): the given point, else inside the section, else below the board.
export function mindMapPoint(board, { x, y, section } = {}) {
  const rects = worldRects(board);
  let into = null;
  if (section) {
    const sec = board.items.get(boardUidOf(section));
    if (!sec || sec.type !== "section") throw new Error(`Not a section on this board: ${section}`);
    into = sec.uid;
    if (!(finite(x) && finite(y))) {
      const r = rects.get(sec.uid);
      return { x: r.x + 24, y: r.y + 60, into };
    }
  }
  if (finite(x) && finite(y)) return { x, y, into };
  return { ...boardArea(board, rects), into };
}

// Restore payloads: what delete_items took off the board, block by block, so restore_items can put it back.
// A block: { uid, parent, order, string, open?, plexus?, children: [block] }. Only plexus props round-trip.
export const RESTORE_VERSION = 1;

export function countRestoreBlocks(blocks) {
  let n = 0;
  const walk = (list) => { for (const b of list || []) { n += 1; walk(b.children); } };
  walk(blocks);
  return n;
}

export function checkRestorePayload(payload, boardUid, cap = ADD_CAP) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.blocks)) throw new Error("Give the restore object that delete_items returned");
  if (payload.board && boardUidOf(payload.board) !== boardUid) throw new Error("This restore belongs to another board");
  const n = countRestoreBlocks(payload.blocks);
  if (!n) throw new Error("Nothing to restore");
  if (n > cap) throw new Error(`Restoring ${n} blocks needs ${n} writes, but one undo step holds ${cap}`);
  const seen = new Set();
  const walk = (list, top) => {
    for (const b of list) {
      if (!b || typeof b !== "object" || typeof b.uid !== "string" || !UID_RE.test(b.uid)) throw new Error("A restore block has no valid uid");
      if (seen.has(b.uid)) throw new Error(`Block ${b.uid} appears twice in the restore`);
      seen.add(b.uid);
      if (top && (typeof b.parent !== "string" || !UID_RE.test(b.parent))) throw new Error(`Block ${b.uid} has no valid parent`);
      if (b.string != null && typeof b.string !== "string") throw new Error(`Block ${b.uid} has a string that is not text`);
      if (b.plexus != null && (typeof b.plexus !== "object" || Array.isArray(b.plexus))) throw new Error(`Block ${b.uid} has props that are not an object`);
      if (b.children != null && !Array.isArray(b.children)) throw new Error(`Block ${b.uid} has children that are not a list`);
      walk(b.children || [], false);
    }
  };
  walk(payload.blocks, true);
  return { blocks: payload.blocks, count: n };
}
