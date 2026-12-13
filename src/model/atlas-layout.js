// The Atlas map (spec-plexus-atlas.md section 4) and its levels (spec-plexus-levels.md section 4). Pure and
// deterministic: the same entries, recent list, aspect, level, names and made-this-session titles give the same
// nodes. World units are CSS px at zoom 1. Nothing here stores a position: groups come from where each diagram block
// lives (daily page, page, namespace, parent board). Cost follows diagrams and drawn nodes, never titles.

import { parentTitle, splitTitle } from "./atlas-names.js";
import { crumbBoardName } from "./crumbs.js";
import { UNTITLED_BOARD } from "./schema.js";

export const TILE_W = 220;
export const THUMB_H = 132;
export const CAPTION_H = 30;
export const CAPTION_H_PARENT = 44;
export const GAP = 16;
export const HEADER_H = 26;
export const REGION_HEADER_H = 34;
export const PAD = 12;
export const REGION_GAP = 48;
export const RECENT_MAX = 8;
export const MAX_DEPTH = 3;
export const THUMB_ASPECT = TILE_W / THUMB_H;

// Nested board cards (a board holding child boards shows its children as chips instead of recursive green frames).
export const NEST_W_COMPACT = TILE_W;
export const NEST_W_WIDE = 320;
export const NEST_HEAD_H = 34;
export const NEST_FOOT_H = 24;
export const NEST_CHIP_H = 24;
export const NEST_CHIP_GAP = 5;
export const NEST_CHIP_PAD = 8;
export const NEST_CHIPS_MAX = 8;
export const NEST_SHEET_PX = 4;
export const NEST_MAX_DEPTH_CUE = 2;

// Levels (spec-plexus-levels.md sections 4 and 13).
export const PAGE_OPEN_MAX = 6;
export const STACK_W = 220;
export const STACK_H = 162;
export const CHIP_W = 168;
export const CHIP_H = 28;
export const CHIP_MAX = 24;
const CHIP_GAP = 8;
const LEVEL_COLS_MAX = 16;

// Level of detail by on-screen tile width (section 5).
export const LOD_TINT_PX = 28;
export const LOD_FEW_PX = 110;
export const LOD_FULL_PX = 260;
export const LOD_PLAIN_PX = 200;
export const LOD_FEW_RECTS = 12;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const tileH = (via) => THUMB_H + (via ? CAPTION_H_PARENT : CAPTION_H);
const headerOf = (role) => (role === "region" ? REGION_HEADER_H : HEADER_H);

export function parseDay(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ""));
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const date = Number(m[3]);
  if (month < 0 || month > 11 || date < 1 || date > 31) return null;
  const weekday = new Date(Date.UTC(year, month, date)).getUTCDay();
  return { year, month, date, weekday };
}

// `Sun 6` inside a month container; `Sun, Dec 6, 2026` where the month is not on screen (Recent, search).
export function dayLabel(day, { long = false } = {}) {
  const d = parseDay(day);
  if (!d) return "";
  const wd = DAYS[d.weekday].slice(0, 3);
  return long ? `${wd}, ${MONTHS[d.month].slice(0, 3)} ${d.date}, ${d.year}` : `${wd} ${d.date}`;
}

const cmpOrderPath = (a, b) => {
  const pa = Array.isArray(a?.orderPath) ? a.orderPath : [];
  const pb = Array.isArray(b?.orderPath) ? b.orderPath : [];
  const n = Math.min(pa.length, pb.length);
  for (let i = 0; i < n; i += 1) {
    const d = (Number(pa[i]) || 0) - (Number(pb[i]) || 0);
    if (d) return d;
  }
  if (pa.length !== pb.length) return pa.length - pb.length;
  return String(a?.uid ?? "") < String(b?.uid ?? "") ? -1 : String(a?.uid ?? "") > String(b?.uid ?? "") ? 1 : 0;
};

const cmpText = (a, b) => {
  const la = String(a).toLowerCase();
  const lb = String(b).toLowerCase();
  if (la < lb) return -1;
  if (la > lb) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
};

// Display name (section 3): delegates to crumbBoardName (the one naming function shared with crumbs, finder and Atlas).
// `dim` marks a name the user did not type.
export function displayName(entry) {
  const title = String(entry?.title || "");
  const named = crumbBoardName({ title, rawTitle: title, mini: entry?.mini || null });
  if (named.placeholder) {
    return { text: named.title === UNTITLED_BOARD ? "Untitled" : named.title, dim: true };
  }
  return { text: named.title, dim: false };
}

export function countsLine(entry) {
  const parts = [];
  if (Number.isFinite(entry?.cards)) parts.push(`${entry.cards} ${entry.cards === 1 ? "card" : "cards"}`);
  if (Number(entry?.boards) > 0) parts.push(`${entry.boards} ${entry.boards === 1 ? "board" : "boards"}`);
  return parts.join(" · ");
}

// ---------------------------------------------------------------- names (spec-plexus-levels.md section 3)

// splitTitle and parentTitle are the name tree's (atlas-names.js), re-exported for the view and the tests.
export { splitTitle, parentTitle };

// The crumbs under the root for a level: each ancestor title with its last part as the label.
export function crumbsOf(level) {
  const parts = splitTitle(level);
  const out = [];
  let full = "";
  for (const part of parts) {
    full = full ? `${full}/${part}` : part;
    out.push({ title: full, label: part });
  }
  return out;
}

// ---------------------------------------------------------------- grouping (width independent)

const pageTitleOf = (e) => String(e?.pageTitle || e?.pageUid || "Untitled page");
const pathOf = (title) => {
  const parts = splitTitle(title);
  return parts.length ? parts : [title];
};

// Entries by uid, the top-level ones, nested children, and the board items both places use.
function prepare(entries) {
  const byUid = new Map();
  for (const e of entries || []) if (e?.uid && !byUid.has(e.uid)) byUid.set(e.uid, e);
  // A parent link counts only when it leads to a known entry and never back to itself.
  const parentOf = (e) => {
    const p = e.parent;
    if (!p || p === e.uid || !byUid.has(p)) return null;
    const seen = new Set([e.uid]);
    for (let at = p; at; at = byUid.get(at)?.parent) {
      if (seen.has(at)) return null;
      seen.add(at);
      if (!byUid.has(at)) break;
    }
    return p;
  };
  const kids = new Map();
  const top = [];
  for (const e of byUid.values()) {
    const p = parentOf(e);
    if (p) {
      if (!kids.has(p)) kids.set(p, []);
      kids.get(p).push(e);
    } else top.push(e);
  }
  for (const list of kids.values()) list.sort(cmpOrderPath);
  const childrenOf = (uid) => kids.get(uid) || [];

  const tile = (e, via = null, role = "board") => ({ kind: "tile", role, id: `tile:${e.uid}`, uid: e.uid, via, pageUid: e.pageUid ?? null, drop: { type: "board", uid: e.uid } });
  const descMemo = new Map();
  const descendantStats = (uid) => {
    const hit = descMemo.get(uid);
    if (hit) return hit;
    const direct = childrenOf(uid);
    if (!direct.length) {
      const empty = { total: 0, maxDepth: 0, descendants: [] };
      descMemo.set(uid, empty);
      return empty;
    }
    let total = 0;
    let maxDepth = 0;
    const descendants = [];
    for (const k of direct) {
      descendants.push(k.uid);
      total += 1;
      const sub = descendantStats(k.uid);
      total += sub.total;
      if (sub.maxDepth + 1 > maxDepth) maxDepth = sub.maxDepth + 1;
      for (const d of sub.descendants) descendants.push(d);
    }
    const res = { total, maxDepth, descendants };
    descMemo.set(uid, res);
    return res;
  };
  const boardItem = (e) => {
    const list = childrenOf(e.uid);
    if (!list.length) return tile(e);
    const stats = descendantStats(e.uid);
    const depthCue = Math.min(NEST_MAX_DEPTH_CUE, stats.maxDepth);
    const hiddenLevels = Math.max(0, stats.maxDepth - 1);
    const cols = list.length >= 4 ? 2 : 1;
    const w = cols === 2 ? NEST_W_WIDE : NEST_W_COMPACT;
    const sheetReserve = depthCue * NEST_SHEET_PX;
    const frontW = w - sheetReserve;
    const overflow = list.length > NEST_CHIPS_MAX;
    const shown = overflow ? list.slice(0, NEST_CHIPS_MAX - 1) : list;
    const chipSpecs = shown.map((k) => {
      const sub = descendantStats(k.uid);
      return {
        uid: k.uid,
        title: k.title || "",
        subCount: childrenOf(k.uid).length,
        descendantCount: sub.total,
        drop: { type: "board", uid: k.uid },
      };
    });
    if (overflow) chipSpecs.push({ more: true, moreCount: list.length - shown.length, drop: null });
    const rows = Math.ceil(chipSpecs.length / cols);
    const innerW = frontW - 2 * NEST_CHIP_PAD;
    const chipW = cols === 2 ? (innerW - NEST_CHIP_GAP) / 2 : innerW;
    const chipsH = rows * NEST_CHIP_H + Math.max(0, rows - 1) * NEST_CHIP_GAP;
    const minFrontH = THUMB_H + CAPTION_H - sheetReserve;
    const frontH = Math.max(minFrontH, NEST_HEAD_H + NEST_CHIP_PAD + chipsH + NEST_CHIP_PAD + NEST_FOOT_H);
    const h = frontH + sheetReserve;
    for (let i = 0; i < chipSpecs.length; i += 1) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      chipSpecs[i].rx = NEST_CHIP_PAD + col * (chipW + NEST_CHIP_GAP);
      chipSpecs[i].ry = NEST_HEAD_H + NEST_CHIP_PAD + row * (NEST_CHIP_H + NEST_CHIP_GAP);
      chipSpecs[i].rw = chipW;
      chipSpecs[i].rh = NEST_CHIP_H;
    }
    return {
      kind: "nest",
      role: "board",
      id: `tile:${e.uid}`,
      uid: e.uid,
      pageUid: e.pageUid ?? null,
      drop: { type: "board", uid: e.uid },
      w,
      h,
      depthCue,
      hiddenLevels,
      subBoardCount: list.length,
      totalSubBoards: stats.total,
      chipSpecs,
      descendants: stats.descendants,
    };
  };
  return { byUid, top, parentOf, childrenOf, boardItem };
}

// The page tree (section 4): nodes keyed by title parts. `own` holds the top-level diagrams on the page with
// exactly that title, `total` every diagram at or below it (nested boards included), `made` a title made this
// session, `madeBelow` a title made this session at or below it. A node exists only when a diagram or a made
// title is at or below it, so walking it costs diagrams, never titles.
function pageTree(byUid, parentOf, created) {
  const root = { name: "", full: "", own: [], kids: new Map(), total: 0, made: false, madeBelow: false, pageUid: null };
  const walk = (parts, make) => {
    let at = root;
    let full = "";
    const path = [];
    for (const part of parts) {
      full = full ? `${full}/${part}` : part;
      let k = at.kids.get(part);
      if (!k) {
        if (!make) return null;
        k = { name: part, full, own: [], kids: new Map(), total: 0, made: false, madeBelow: false, pageUid: null };
        at.kids.set(part, k);
      }
      path.push(k);
      at = k;
    }
    return path;
  };
  for (const e of byUid.values()) {
    if (parseDay(e.day)) continue;
    const path = walk(pathOf(pageTitleOf(e)), true);
    for (const n of path) n.total += 1;
    const node = path[path.length - 1];
    if (!parentOf(e)) {
      node.own.push(e);
      if (node.pageUid == null && e.pageUid != null) node.pageUid = e.pageUid;
    }
  }
  if (created) {
    for (const t of created) {
      const parts = splitTitle(t);
      if (!parts.length) continue;
      const path = walk(parts, true);
      for (const n of path) n.madeBelow = true;
      path[path.length - 1].made = true;
    }
  }
  const find = (title) => {
    const parts = splitTitle(title);
    if (!parts.length) return null;
    const path = walk(parts, false);
    return path ? path[path.length - 1] : null;
  };
  return { root, find };
}

const sortedKids = (n) => [...n.kids.values()].sort((a, b) => cmpText(a.name, b.name));

// Root rule 2 (section 4): no kid, at least one own diagram, and at most PAGE_OPEN_MAX diagrams on the page,
// counting the boards nested inside its boards (`total`).
const smallLeaf = (n) => !n.kids.size && n.own.length > 0 && n.total <= PAGE_OPEN_MAX;

// Root rules 1 and 2 (section 4): skip an empty link, then a small leaf is a page container, the rest a stack.
// `levelOfDiagram` answers through this too, so the root and the level a diagram opens at stay in step.
function rootItem(top) {
  let n = top;
  while (!n.own.length && n.kids.size === 1 && !n.madeBelow) n = n.kids.values().next().value;
  return { node: n, container: smallLeaf(n) };
}

// Up to four diagrams for a stack's mosaic: the page's own top-level diagrams in outline order, then the
// diagrams below it in page title then outline order.
function samplesOf(n) {
  const out = [];
  const visit = (node) => {
    for (const e of node.own.slice().sort(cmpOrderPath)) {
      if (out.length >= 4) return;
      out.push(e.uid);
    }
    for (const k of sortedKids(node)) {
      if (out.length >= 4) return;
      visit(k);
    }
  };
  visit(n);
  return out;
}

const namesHas = (names, title) => {
  if (!names || typeof names.has !== "function") return null;
  try {
    const v = names.has(title);
    return v === true || v === false ? v : null;
  } catch { return null; }
};
const namesLoaded = (names) => {
  try { return Boolean(names?.loaded?.()); } catch { return false; }
};

function stackItem(n, label, names) {
  const exists = n.own.length || n.made ? true : namesHas(names, n.full);
  let subPages = n.kids.size;
  if (namesLoaded(names) && typeof names.count === "function") {
    const c = Number(names.count(n.full));
    if (Number.isFinite(c) && c > subPages) subPages = c;
  }
  const out = {
    kind: "stack", id: `stack:${n.full}`, role: exists === false ? "namespace" : "page", title: label, fullTitle: n.full,
    exists, diagrams: n.total, subPages, samples: samplesOf(n), drop: { type: "page", title: n.full },
  };
  if (n.pageUid != null) out.pageUid = n.pageUid;
  return out;
}

function pageContainer(n, label, boardItem) {
  const uid = n.pageUid ?? null;
  return {
    kind: "container", role: "page", id: `page:${uid ?? ""}`, uid, key: n.full, title: label, fullTitle: n.full,
    drop: uid ? { type: "page", uid } : null,
    children: n.own.slice().sort(cmpOrderPath).map((e) => boardItem(e, 1)),
  };
}

function buildRoot(prep, recent, { names, created }) {
  const { byUid, top, boardItem, parentOf } = prep;

  // Recent: uids that are still diagrams, newest first.
  const recentKids = [];
  const seenRecent = new Set();
  for (const uid of recent || []) {
    if (recentKids.length >= RECENT_MAX) break;
    if (!byUid.has(uid) || seenRecent.has(uid)) continue;
    seenRecent.add(uid);
    recentKids.push({ kind: "tile", role: "board", id: `recent:${uid}`, uid, recent: true, via: null, pageUid: byUid.get(uid).pageUid ?? null, drop: null });
  }
  const recentNode = recentKids.length ? { kind: "container", role: "recent", id: "region:recent", title: "Recent", children: recentKids, row: true } : null;

  // Daily notes: year, then month, newest first; inside a month newest day first, then outline order.
  const daily = top.filter((e) => parseDay(e.day));
  const years = new Map();
  for (const e of daily) {
    const d = parseDay(e.day);
    const ykey = String(d.year);
    const mkey = `${d.year}-${String(d.month + 1).padStart(2, "0")}`;
    if (!years.has(ykey)) years.set(ykey, new Map());
    const months = years.get(ykey);
    if (!months.has(mkey)) months.set(mkey, { month: d.month, list: [] });
    months.get(mkey).list.push(e);
  }
  const yearNodes = [...years.keys()].sort((a, b) => Number(b) - Number(a)).map((ykey) => {
    const months = years.get(ykey);
    const monthNodes = [...months.keys()].sort().reverse().map((mkey) => {
      const { month, list } = months.get(mkey);
      list.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : cmpOrderPath(a, b)));
      return { kind: "container", role: "month", id: `month:${mkey}`, key: mkey, title: MONTHS[month], drop: null, children: list.map((e) => boardItem(e, 1)) };
    });
    return { kind: "container", role: "year", id: `year:${ykey}`, key: ykey, title: ykey, drop: null, children: monthNodes };
  });
  const dailyNode = yearNodes.length ? { kind: "container", role: "region", id: "region:daily", key: "daily", title: "Daily notes", children: yearNodes, column: true } : null;

  // Pages: one item per top-level node of the page tree, alphabetical (section 4, root rules).
  const { root } = pageTree(byUid, parentOf, created);
  const items = [];
  for (const topNode of sortedKids(root)) {
    const { node, container } = rootItem(topNode);
    items.push(container ? pageContainer(node, node.full, boardItem) : stackItem(node, node.full, names));
  }
  const pagesNode = items.length ? { kind: "container", role: "region", id: "region:pages", key: "pages", title: "Pages", children: items } : null;

  return { recentNode, dailyNode, pagesNode };
}

// R10 X1: roam-plexus drawings ({ uid, name, pageTitle, edited }), newest edited first, as one root region after Pages.
// Its tiles have role "drawing": never board tiles (no tileOf entry, no board actions).
function drawingsRegion(drawings) {
  const rows = Array.isArray(drawings) ? drawings.filter((r) => r && typeof r.uid === "string" && r.uid) : [];
  if (!rows.length) return null;
  const sorted = rows.slice().sort((a, b) => (Number(b.edited) || 0) - (Number(a.edited) || 0) || (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0));
  const children = sorted.map((r) => ({
    kind: "tile", role: "drawing", id: `drawing:${r.uid}`, uid: r.uid, via: null, drop: null,
    title: String(r.name || "Drawing"), label: String(r.pageTitle || ""), edited: Number(r.edited) || 0,
  }));
  return { kind: "container", role: "region", id: "region:excalidraw", key: "excalidraw", title: "Excalidraw", children };
}

// Gap #4: whole-graph "What has been active" (30d / 90d) region, shown on demand when the user opens Active.
// Its tiles have role "active" and proportional w/h from fragment counts: never board tiles.
function activeRegion(activePages, activeDays = 30) {
  const rows = Array.isArray(activePages) ? activePages.filter((p) => p && typeof p.pageUid === "string" && p.pageUid) : [];
  if (!rows.length) return null;
  const span = Number(activeDays) === 90 ? 90 : 30;
  const children = rows.map((p) => ({
    kind: "tile",
    role: "active",
    id: `active:${p.pageUid}`,
    uid: p.pageUid,
    pageUid: p.pageUid,
    pageTitle: String(p.pageTitle || ""),
    title: String(p.pageTitle || ""),
    fragments: Number(p.fragments) || 0,
    lastEdited: Number(p.lastEdited) || 0,
    meta: String(p.meta || ""),
    boardCount: Number(p.boardCount) || 0,
    primaryBoardUid: p.primaryBoardUid || null,
    hasBoard: Boolean(p.hasBoard),
    weight: Number.isFinite(p.weight) ? p.weight : 0.5,
    w: Number(p.w) || TILE_W,
    h: Number(p.h) || 112,
    via: null,
    drop: null,
  }));
  return { kind: "container", role: "region", id: "region:active", key: "active", title: `Active · Last ${span}d`, children };
}

// Lowercase chip labels, cached by the name tree's children array (it is the same array until the tree changes).
const lowerCache = new WeakMap();
const lowerLabels = (list, cut) => {
  let hit = lowerCache.get(list);
  if (hit && hit.cut === cut) return hit.labels;
  hit = { cut, labels: list.map((t) => String(t).slice(cut).toLowerCase()) };
  lowerCache.set(list, hit);
  return hit.labels;
};

// A level (section 4): Diagrams, Sub-pages, Empty sub-pages, each left out when empty. No skipping.
function buildLevel(prep, level, { names, created, allChips, chipFilter }) {
  const { byUid, parentOf, boardItem } = prep;
  const { find } = pageTree(byUid, parentOf, created);
  const node = find(level);
  const sections = [];
  const own = node ? node.own.slice().sort(cmpOrderPath) : [];
  if (own.length) sections.push({ kind: "container", role: "region", id: "section:diagrams", key: "diagrams", title: "Diagrams", children: own.map((e) => boardItem(e, 1)) });
  const kids = node ? sortedKids(node) : [];
  if (kids.length) sections.push({ kind: "container", role: "region", id: "section:subpages", key: "subpages", title: "Sub-pages", children: kids.map((k) => stackItem(k, k.name, names)) });
  let all = [];
  if (names && typeof names.kids === "function") {
    try { all = names.kids(level) || []; } catch { all = []; }
  }
  if (all.length) {
    const shown = new Set(kids.map((k) => k.full));
    const cut = level.length + 1;
    const labels = lowerLabels(all, cut);
    const words = Array.isArray(chipFilter) && chipFilter.length ? chipFilter : null;
    const chips = [];
    let more = 0;
    for (let i = 0; i < all.length; i += 1) {
      const full = all[i];
      if (shown.has(full)) continue;
      if (words && !matchesQuery(labels[i], words)) continue;
      if (!allChips && chips.length >= CHIP_MAX) {
        more += 1;
        continue;
      }
      const exists = namesHas(names, full);
      chips.push({ kind: "chip", id: `chip:${full}`, role: exists === false ? "namespace" : "page", title: String(full).slice(cut), fullTitle: full, exists, drop: { type: "page", title: full } });
    }
    if (more) chips.push({ kind: "chip", id: "chip:more", role: "more", title: `+ ${more} more`, moreCount: more, drop: null });
    if (chips.length) sections.push({ kind: "container", role: "region", id: "section:empty", key: "empty", title: "Empty sub-pages", gap: CHIP_GAP, children: chips });
  }
  return sections;
}

// ---------------------------------------------------------------- placement

// Measures a node with content wrapping at `maxW`: returns its size and keeps each child's offset on the node
// (`_pos`) for `emit`. No node objects are built here, so trying many widths stays cheap.
function measure(node, maxW) {
  if (node.kind === "tile") {
    if (node.role === "active") return { w: Number(node.w) || TILE_W, h: Number(node.h) || 112 };
    return { w: TILE_W, h: tileH(node.via) };
  }
  if (node.kind === "nest") return { w: node.w, h: node.h };
  if (node.kind === "stack") return { w: STACK_W, h: STACK_H };
  if (node.kind === "chip") return { w: CHIP_W, h: CHIP_H };
  const head = headerOf(node.role);
  const gap = node.gap ?? GAP;
  const innerMax = Math.max(TILE_W, maxW - 2 * PAD);
  const pos = new Array(node.children.length);
  let x = 0;
  let y = 0;
  let rowH = 0;
  let width = 0;
  for (let i = 0; i < node.children.length; i += 1) {
    const p = measure(node.children[i], innerMax);
    if (node.column) {
      if (y > 0) y += gap;
      pos[i] = { x: PAD, y: head + y };
      y += p.h;
      width = Math.max(width, p.w);
      continue;
    }
    if (x > 0 && !node.row && x + gap + p.w > innerMax) {
      y += rowH + gap;
      x = 0;
      rowH = 0;
    }
    if (x > 0) x += gap;
    pos[i] = { x: PAD + x, y: head + y };
    x += p.w;
    rowH = Math.max(rowH, p.h);
    width = Math.max(width, x);
  }
  if (!node.column) y += rowH;
  node._pos = pos;
  node._size = { w: Math.max(width, TILE_W) + 2 * PAD, h: head + y + PAD };
  return node._size;
}

// Writes the nodes of a measured subtree in pre-order with absolute rects.
function emit(node, x, y, depth, out) {
  if (node.kind === "tile") {
    const w = node.role === "active" ? (Number(node.w) || TILE_W) : TILE_W;
    const h = node.role === "active" ? (Number(node.h) || 112) : tileH(node.via);
    out.push({ ...tileOut(node), depth, rect: { x, y, w, h } });
    return;
  }
  if (node.kind === "nest") {
    out.push(nestOut(node, x, y, depth));
    return;
  }
  if (node.kind === "stack" || node.kind === "chip") {
    out.push(leafOut(node, depth, node.kind === "stack" ? { x, y, w: STACK_W, h: STACK_H } : { x, y, w: CHIP_W, h: CHIP_H }));
    return;
  }
  out.push(containerOut(node, depth, { x, y, w: node._size.w, h: node._size.h }));
  for (let i = 0; i < node.children.length; i += 1) emit(node.children[i], x + node._pos[i].x, y + node._pos[i].y, depth + 1, out);
}

function tileOut(t) {
  const role = t.role === "drawing" ? "drawing" : t.role === "active" ? "active" : "board";
  const out = { id: t.id, type: "tile", role, uid: t.uid };
  if (role === "drawing") {
    out.title = t.title;
    out.label = t.label;
    out.edited = t.edited;
    return out;
  }
  if (role === "active") {
    out.pageUid = t.pageUid;
    out.pageTitle = t.pageTitle;
    out.title = t.title;
    out.fragments = t.fragments;
    out.lastEdited = t.lastEdited;
    out.meta = t.meta;
    out.boardCount = t.boardCount;
    out.primaryBoardUid = t.primaryBoardUid;
    out.hasBoard = t.hasBoard;
    out.weight = t.weight;
    return out;
  }
  if (t.pageUid != null) out.pageUid = t.pageUid;
  if (t.via) out.via = t.via;
  if (t.recent) out.recent = true;
  if (t.drop) out.drop = t.drop;
  return out;
}

function nestOut(n, x, y, depth) {
  const chips = n.chipSpecs.map((c) => {
    const rect = { x: x + c.rx, y: y + c.ry, w: c.rw, h: c.rh };
    if (c.more) return { more: true, moreCount: c.moreCount, drop: null, rect };
    return { uid: c.uid, title: c.title, subCount: c.subCount, descendantCount: c.descendantCount, drop: c.drop, rect };
  });
  const out = {
    id: n.id,
    type: "tile",
    role: "board",
    uid: n.uid,
    nested: true,
    depthCue: n.depthCue,
    hiddenLevels: n.hiddenLevels,
    subBoardCount: n.subBoardCount,
    totalSubBoards: n.totalSubBoards,
    chips,
    descendants: n.descendants,
    depth,
    rect: { x, y, w: n.w, h: n.h },
  };
  if (n.pageUid != null) out.pageUid = n.pageUid;
  if (n.drop) out.drop = n.drop;
  return out;
}

// Stacks and chips (section 13): the whole card or pill is the target.
function leafOut(n, depth, rect) {
  const out = { id: n.id, type: n.kind, role: n.role, title: n.title, depth, rect };
  if (n.kind === "stack") {
    out.fullTitle = n.fullTitle;
    out.exists = n.exists;
    out.diagrams = n.diagrams;
    out.subPages = n.subPages;
    out.samples = n.samples;
    if (n.pageUid != null) out.pageUid = n.pageUid;
  } else if (n.role === "more") out.moreCount = n.moreCount;
  else {
    out.fullTitle = n.fullTitle;
    out.exists = n.exists;
  }
  out.drop = n.drop ?? null;
  return out;
}

function containerOut(c, depth, rect) {
  const out = { id: c.id, type: "container", role: c.role, depth, rect };
  if (c.uid != null) out.uid = c.uid;
  if (c.key != null) out.key = c.key;
  if (c.title != null) out.title = c.title;
  if (c.fullTitle != null && (c.role === "page" || c.fullTitle !== c.title)) out.fullTitle = c.fullTitle;
  if (c.pageUid != null) out.pageUid = c.pageUid;
  if (c.drop) out.drop = c.drop;
  return out;
}

// Widths a region is tried at, in tile columns.
const COLUMNS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 40, 48];
const widthFor = (cols) => cols * TILE_W + (cols - 1) * GAP + 2 * PAD + 2 * PAD;

function candidates(region) {
  if (!region) return [null];
  const seen = new Map();
  for (const cols of COLUMNS) {
    const maxW = widthFor(cols);
    const size = measure(region, maxW);
    const key = `${size.w}x${size.h}`;
    if (!seen.has(key)) seen.set(key, { w: size.w, h: size.h, maxW, node: region });
  }
  return [...seen.values()];
}

// layoutAtlas(entries, { recent, aspect, level, names, created, allChips, chipFilter })
//   → { nodes, bounds, byId, tileOf, arrangement, level }
// `level` null is the root (All diagrams); a title lays out that page's or namespace's level. `names` is the name
// tree (section 3), `created` the titles made this session, `allChips` opens `+ N more`, `chipFilter` the search's
// word list (only matching chips are laid out).
export function layoutAtlas(entries, { recent = [], aspect = 16 / 10, level = null, names = null, created = null, allChips = false, chipFilter = null, drawings = null, activePages = null, activeDays = 30 } = {}) {
  const want = Number(aspect) > 0 && Number.isFinite(Number(aspect)) ? Number(aspect) : 16 / 10;
  const prep = prepare(entries);
  if (typeof level === "string" && level) return layoutLevel(prep, level, { aspect: want, names, created, allChips, chipFilter });
  const { recentNode, dailyNode, pagesNode } = buildRoot(prep, recent, { names, created });
  const top = recentNode ? { ...measure(recentNode, Infinity) } : null;
  const dailyC = candidates(dailyNode);
  const pagesC = candidates(pagesNode);
  let best = null;
  const consider = (d, p, stacked) => {
    let w = 0;
    let h = 0;
    if (d && p) {
      w = stacked ? Math.max(d.w, p.w) : d.w + REGION_GAP + p.w;
      h = stacked ? d.h + REGION_GAP + p.h : Math.max(d.h, p.h);
    } else if (d || p) {
      w = (d || p).w;
      h = (d || p).h;
    }
    if (top) {
      w = Math.max(w, top.w);
      h += (h ? REGION_GAP : 0) + top.h;
    }
    if (!w || !h) return;
    const score = Math.abs(Math.log((w / h) / want));
    const area = w * h;
    if (!best || score < best.score - 1e-9 || (Math.abs(score - best.score) <= 1e-9 && area < best.area)) best = { score, area, d, p, stacked, w, h };
  };
  for (const d of dailyC) {
    for (const p of pagesC) {
      consider(d, p, false);
      if (d && p) consider(d, p, true);
    }
  }
  const nodes = [];
  const drawNode = drawingsRegion(drawings);
  const actNode = activeRegion(activePages, activeDays);
  // Extra root regions (Excalidraw, then Active when requested) go under the rest, wide enough for clean rows.
  const putExtras = (w, h, arrangement) => {
    let outW = w;
    let outH = h;
    if (drawNode) {
      const at = outH ? outH + REGION_GAP : 0;
      const size = measure(drawNode, Math.max(outW, widthFor(4)));
      emit(drawNode, 0, at, 0, nodes);
      outW = Math.max(outW, size.w);
      outH = at + size.h;
    }
    if (actNode) {
      const at = outH ? outH + REGION_GAP : 0;
      const size = measure(actNode, Math.max(outW, widthFor(5)));
      emit(actNode, 0, at, 0, nodes);
      outW = Math.max(outW, size.w);
      outH = at + size.h;
    }
    return { ...finish(nodes, { x: 0, y: 0, w: outW, h: outH }, arrangement), level: null };
  };
  if (!best) return putExtras(0, 0, "single");
  let y = 0;
  if (recentNode) {
    measure(recentNode, Infinity);
    emit(recentNode, 0, 0, 0, nodes);
    y = top.h + REGION_GAP;
  }
  const put = (c, x, at) => {
    measure(c.node, c.maxW);
    emit(c.node, x, at, 0, nodes);
  };
  if (best.d) put(best.d, 0, y);
  if (best.p) {
    if (best.d && best.stacked) put(best.p, 0, y + best.d.h + REGION_GAP);
    else put(best.p, best.d ? best.d.w + REGION_GAP : 0, y);
  }
  return putExtras(best.w, best.h, best.stacked && best.d && best.p ? "stacked" : best.d && best.p ? "side" : "single");
}

// The level whose layout shows a diagram's tile: null when its tile is at the root (a daily diagram, or a page
// container by root rule 2), else its page's title. Reads nothing; costs the entries.
// R6 N1-b: every board nested under `uid`, in tree order, for a tile's `+ N more` list: [{ uid, depth }], depth 1 for
// a direct child. In-memory over the index entries: no Roam read.
export function nestedTree(entries, uid) {
  const { byUid, childrenOf } = prepare(entries);
  const out = [];
  if (!uid || !byUid.has(uid)) return out;
  const seen = new Set([uid]);
  const walk = (at, depth) => {
    for (const e of childrenOf(at)) {
      if (seen.has(e.uid)) continue;
      seen.add(e.uid);
      out.push({ uid: e.uid, depth });
      walk(e.uid, depth + 1);
    }
  };
  walk(uid, 1);
  return out;
}

export function levelOfDiagram(entries, uid, { created = null } = {}) {
  const { byUid, parentOf } = prepare(entries);
  let e = byUid.get(uid);
  if (!e) return null;
  const seen = new Set();
  for (let p = parentOf(e); p && !seen.has(p); p = parentOf(e)) {
    seen.add(p);
    e = byUid.get(p);
  }
  if (parseDay(e.day)) return null;
  const title = pageTitleOf(e);
  const { root } = pageTree(byUid, parentOf, created);
  const top = root.kids.get(pathOf(title)[0]);
  if (!top) return title;
  const { node, container } = rootItem(top);
  return container && node.full === title ? null : title;
}

// One width for the whole level, chosen from the viewport and the number of items (no search over widths).
function levelColumns(sections, aspect) {
  let items = 0;
  for (const sec of sections) {
    for (const c of sec.children) items += c.kind === "chip" ? 0.15 : c.kind === "container" ? 1 + c.children.length * 0.8 : 1;
  }
  const cell = (TILE_W + GAP) / (STACK_H + GAP);
  return Math.max(1, Math.min(LEVEL_COLS_MAX, Math.ceil(Math.sqrt(Math.max(1, items) * aspect / cell))));
}

function layoutLevel(prep, level, { aspect, names, created, allChips, chipFilter }) {
  const sections = buildLevel(prep, level, { names, created, allChips, chipFilter });
  const nodes = [];
  if (!sections.length) return { ...finish(nodes, { x: 0, y: 0, w: 0, h: 0 }, "level"), level };
  const maxW = widthFor(levelColumns(sections, aspect));
  let y = 0;
  let w = 0;
  for (const sec of sections) {
    const size = measure(sec, maxW);
    emit(sec, 0, y, 0, nodes);
    y += size.h + REGION_GAP;
    w = Math.max(w, size.w);
  }
  return { ...finish(nodes, { x: 0, y: 0, w, h: y - REGION_GAP }, "level"), level };
}

function finish(nodes, bounds, arrangement = "single") {
  const byId = new Map();
  const tileOf = new Map();
  const chipOf = new Map();
  const nestOf = new Map();
  // `end`: index after the node's subtree, so culling can skip a whole container that is off screen.
  const stack = [];
  for (let i = 0; i < nodes.length; i += 1) {
    const n = nodes[i];
    while (stack.length && !contains(nodes[stack[stack.length - 1]].rect, n.rect)) nodes[stack.pop()].end = i;
    if (stack.length) n.parentId = nodes[stack[stack.length - 1]].id;
    if (n.type === "container") stack.push(i);
    else n.end = i + 1;
    byId.set(n.id, n);
    if (n.type === "tile" && !n.recent && n.role !== "drawing" && n.role !== "active") tileOf.set(n.uid, n);
    if (n.nested) {
      for (const c of n.chips || []) if (c.uid) chipOf.set(c.uid, { node: n, chip: c });
      for (const d of n.descendants || []) nestOf.set(d, n);
    }
  }
  while (stack.length) nodes[stack.pop()].end = nodes.length;
  return { nodes, bounds, byId, tileOf, chipOf, nestOf, arrangement };
}

// ---------------------------------------------------------------- arranged levels (R6 N1-d)
// A page level the person has arranged by hand: tiles, stacks and empty sub-page chips sit where they were dropped.
// The groups' headers go (a hand-placed tile no longer belongs to the box drawn around its group). Keys are stable
// across sessions: a board by its uid, a page by its uid (title when it has none).
export const ARRANGE_GAP = 8;
export function arrangeKey(n) {
  if (!n || n.type === "container") return null;
  if (n.type === "tile") return n.uid && !n.recent ? `b:${n.uid}` : null;
  if (n.type === "stack" || n.type === "chip") {
    if (n.role === "more") return "m:more";
    return n.pageUid ? `p:${n.pageUid}` : n.fullTitle ? `t:${n.fullTitle}` : null;
  }
  return null;
}
const overlaps = (a, b, gap = 0) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
// The free spot nearest `want` (top-left) for a w×h rect among `taken`. The nearest free point is `want` itself or lies
// on the edge of some tile grown by the rect and the gap, so its x is want.x or a tile's left or right edge, and its y
// likewise. Those pairs are visited nearest first (a heap over the two sorted lists) and each is tested only against the
// tiles in its bucket cells, so a drop among 900 tiles costs a few thousand rectangle tests, not rings² × tiles.
export function nearestFree(want, w, h, taken, { gap = ARRANGE_GAP } = {}) {
  const pad = gap - 0.01;
  const CELL = 256;
  const cells = new Map();
  const cellKey = (cx, cy) => `${cx},${cy}`;
  for (const t of taken) {
    const x1 = Math.floor((t.x - gap) / CELL), x2 = Math.floor((t.x + t.w + gap) / CELL);
    const y1 = Math.floor((t.y - gap) / CELL), y2 = Math.floor((t.y + t.h + gap) / CELL);
    for (let cx = x1; cx <= x2; cx += 1) {
      for (let cy = y1; cy <= y2; cy += 1) {
        const k = cellKey(cx, cy);
        const list = cells.get(k);
        if (list) list.push(t); else cells.set(k, [t]);
      }
    }
  }
  const free = (x, y) => {
    const r = { x, y, w, h };
    const seen = new Set();
    for (let cx = Math.floor(x / CELL); cx <= Math.floor((x + w) / CELL); cx += 1) {
      for (let cy = Math.floor(y / CELL); cy <= Math.floor((y + h) / CELL); cy += 1) {
        for (const t of cells.get(cellKey(cx, cy)) || []) {
          if (seen.has(t)) continue;
          seen.add(t);
          if (overlaps(r, t, pad)) return false;
        }
      }
    }
    return true;
  };
  if (free(want.x, want.y)) return { x: want.x, y: want.y };
  const axis = (v0, lows, highs) => {
    const set = new Set([v0]);
    for (const v of lows) set.add(v);
    for (const v of highs) set.add(v);
    return [...set].sort((a, b) => Math.abs(a - v0) - Math.abs(b - v0));
  };
  const xs = axis(want.x, taken.map((t) => t.x - w - gap), taken.map((t) => t.x + t.w + gap));
  const ys = axis(want.y, taken.map((t) => t.y - h - gap), taken.map((t) => t.y + t.h + gap));
  const dx = xs.map((x) => (x - want.x) ** 2);
  const dy = ys.map((y) => (y - want.y) ** 2);
  // Min-heap of [distance, i, j]; (i, j) pushes (i + 1, j), and (i, j + 1) only from i = 0, so each pair comes once.
  const heap = [];
  const push = (i, j) => {
    if (i >= xs.length || j >= ys.length) return;
    heap.push([dx[i] + dy[j], i, j]);
    let k = heap.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (heap[p][0] <= heap[k][0]) break;
      [heap[p], heap[k]] = [heap[k], heap[p]];
      k = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1, r = l + 1;
        let m = k;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]];
        k = m;
      }
    }
    return top;
  };
  push(0, 0);
  while (heap.length) {
    const [, i, j] = pop();
    if (free(xs[i], ys[j])) return { x: xs[i], y: ys[j] };
    push(i + 1, j);
    if (i === 0) push(0, j + 1);
  }
  return { x: want.x, y: want.y };
}
// The level layout with `positions` ({ key: { x, y } }) applied. A node with no stored place keeps its automatic
// place when that is free, else the nearest free spot to it. Nested boards' chips move with their tile.
export function arrangeLayout(layout, positions) {
  if (!layout || !positions) return layout;
  const movable = [];
  for (const n of layout.nodes) if (arrangeKey(n)) movable.push(n);
  const placed = [];
  const out = [];
  const later = [];
  const move = (n, x, y) => {
    const dx = x - n.rect.x;
    const dy = y - n.rect.y;
    const m = { ...n, rect: { ...n.rect, x, y } };
    delete m.parentId;
    delete m.end;
    if (n.chips) m.chips = n.chips.map((c) => ({ ...c, rect: { ...c.rect, x: c.rect.x + dx, y: c.rect.y + dy } }));
    return m;
  };
  for (const n of movable) {
    const p = positions[arrangeKey(n)];
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      const m = move(n, p.x, p.y);
      out.push(m);
      placed.push(m.rect);
    } else later.push(n);
  }
  for (const n of later) {
    const spot = nearestFree(n.rect, n.rect.w, n.rect.h, placed);
    const m = move(n, spot.x, spot.y);
    out.push(m);
    placed.push(m.rect);
  }
  let bounds = { x: 0, y: 0, w: 0, h: 0 };
  if (out.length) {
    let x1 = Infinity;
    let y1 = Infinity;
    let x2 = -Infinity;
    let y2 = -Infinity;
    for (const n of out) {
      x1 = Math.min(x1, n.rect.x);
      y1 = Math.min(y1, n.rect.y);
      x2 = Math.max(x2, n.rect.x + n.rect.w);
      y2 = Math.max(y2, n.rect.y + n.rect.h);
    }
    bounds = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  }
  return { ...finish(out, bounds, layout.arrangement), level: layout.level, arranged: true };
}
// Every movable node's place, for the first drag that arranges a level (each keeps its exact position).
export function arrangedPositions(layout) {
  const out = {};
  for (const n of layout?.nodes || []) {
    const k = arrangeKey(n);
    if (k) out[k] = { x: n.rect.x, y: n.rect.y };
  }
  return out;
}

const contains = (outer, inner) => inner.x >= outer.x - 0.01 && inner.y >= outer.y - 0.01
  && inner.x + inner.w <= outer.x + outer.w + 0.01 && inner.y + inner.h <= outer.y + outer.h + 0.01;

// ---------------------------------------------------------------- helpers for the view

// The deepest node under a world point; tiles win over the containers around them. `part` says which band:
// a tile's `thumb` or `caption`, a container's `header` or `body`.
export function hitTest(layout, x, y, { skip = null } = {}) {
  const nodes = layout?.nodes || [];
  let hit = null;
  for (let i = 0; i < nodes.length;) {
    const n = nodes[i];
    const r = n.rect;
    const inside = x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
    if (!inside || (skip && n.id === skip)) {
      i = inside ? i + 1 : n.end ?? i + 1;
      continue;
    }
    hit = n;
    i += 1;
  }
  if (!hit) return null;
  const r = hit.rect;
  if (hit.type === "tile" && hit.nested) {
    for (const c of hit.chips || []) {
      if (c.uid && skip === `chip:${c.uid}`) continue;
      const cr = c.rect;
      if (x >= cr.x && x < cr.x + cr.w && y >= cr.y && y < cr.y + cr.h) return { node: hit, part: "chip", chip: c };
    }
    return { node: hit, part: y < r.y + NEST_HEAD_H ? "header" : "body" };
  }
  let part;
  if (hit.type === "tile" && hit.role === "active") part = "body";
  else if (hit.type === "tile") part = y < r.y + THUMB_H ? "thumb" : "caption";
  else if (hit.type === "stack" || hit.type === "chip") part = "body";
  else part = y < r.y + headerOf(hit.role) ? "header" : "body";
  return { node: hit, part };
}

// Nodes that intersect a world rect, in draw order (containers before what they hold).
export function visibleNodes(layout, view) {
  const nodes = layout?.nodes || [];
  const out = [];
  const x2 = view.x + view.w;
  const y2 = view.y + view.h;
  for (let i = 0; i < nodes.length;) {
    const r = nodes[i].rect;
    if (r.x > x2 || r.y > y2 || r.x + r.w < view.x || r.y + r.h < view.y) {
      i = nodes[i].end ?? i + 1;
      continue;
    }
    out.push(nodes[i]);
    i += 1;
  }
  return out;
}

// The nearest tile, stack or chip in an arrow-key direction ("left", "right", "up", "down"), by centre distance
// with sideways distance weighted double. Null when nothing lies that way.
// R7 A2: the tile that takes a deleted board's place for the keyboard: the next tile in its group, else the previous one,
// else the tile of the board that held it (its own tile or the tile it shows in), else null (the map itself). `uids[0]`
// is the deleted board; the rest (boards inside it) are never chosen. `parentOf(uid)` is the board above a board.
export function focusAfterDelete(layout, uids, parentOf = () => null) {
  const gone = new Set((uids || []).filter(Boolean));
  const first = (uids || []).find(Boolean);
  if (!layout || !first) return null;
  const n = layout.tileOf?.get(first);
  if (n) {
    const group = (layout.nodes || []).filter((m) => m.type === "tile" && !m.recent && m.parentId === n.parentId);
    const at = group.indexOf(n);
    for (let i = at + 1; i < group.length; i += 1) if (!gone.has(group[i].uid)) return group[i].uid;
    for (let i = at - 1; i >= 0; i -= 1) if (!gone.has(group[i].uid)) return group[i].uid;
  }
  const holder = layout.chipOf?.get(first)?.node || layout.nestOf?.get(first) || null;
  if (holder && !gone.has(holder.uid)) return holder.uid;
  const seen = new Set();
  for (let up = parentOf(first); up && !seen.has(up); up = parentOf(up)) {
    seen.add(up);
    if (gone.has(up)) continue;
    if (layout.tileOf?.has(up)) return up;
    const shown = layout.chipOf?.get(up)?.node || layout.nestOf?.get(up);
    if (shown && !gone.has(shown.uid)) return shown.uid;
  }
  return null;
}

export function neighbourTile(layout, fromId, dir) {
  const nodes = layout?.nodes || [];
  const from = layout?.byId?.get(fromId);
  if (!from) return null;
  const cx = from.rect.x + from.rect.w / 2;
  const cy = from.rect.y + from.rect.h / 2;
  let best = null;
  let bestScore = Infinity;
  for (const n of nodes) {
    if ((n.type !== "tile" && n.type !== "stack" && n.type !== "chip") || n.id === fromId) continue;
    const dx = n.rect.x + n.rect.w / 2 - cx;
    const dy = n.rect.y + n.rect.h / 2 - cy;
    let main;
    let side;
    if (dir === "right") { main = dx; side = dy; }
    else if (dir === "left") { main = -dx; side = dy; }
    else if (dir === "down") { main = dy; side = dx; }
    else if (dir === "up") { main = -dy; side = dx; }
    else return null;
    if (main <= 1) continue;
    const score = main + 2 * Math.abs(side);
    if (score < bestScore || (score === bestScore && n.id < best.id)) {
      bestScore = score;
      best = n;
    }
  }
  return best;
}

export function unionRect(rects) {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const r of rects) {
    if (!r) continue;
    x1 = Math.min(x1, r.x);
    y1 = Math.min(y1, r.y);
    x2 = Math.max(x2, r.x + r.w);
    y2 = Math.max(y2, r.y + r.h);
  }
  return Number.isFinite(x1) ? { x: x1, y: y1, w: x2 - x1, h: y2 - y1 } : null;
}

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 4;

// Camera that fits a world rect into a screen box. Camera: screen = world * zoom + (tx, ty).
// `inset` keeps room for the toolbar (top) and a margin on the other sides.
export function fitCamera(rect, size, { margin = 24, top = 0, maxZoom = 1.5, minZoom = MIN_ZOOM } = {}) {
  const w = Math.max(1, Number(size?.w) || 1);
  const h = Math.max(1, Number(size?.h) || 1);
  if (!rect || !(rect.w > 0) || !(rect.h > 0)) return { tx: margin, ty: top + margin, zoom: 1 };
  const aw = Math.max(1, w - 2 * margin);
  const ah = Math.max(1, h - top - 2 * margin);
  const zoom = Math.min(maxZoom, Math.max(minZoom, Math.min(aw / rect.w, ah / rect.h)));
  const tx = margin + (aw - rect.w * zoom) / 2 - rect.x * zoom;
  const ty = top + margin + (ah - rect.h * zoom) / 2 - rect.y * zoom;
  return { tx, ty, zoom };
}

// ---------------------------------------------------------------- search

const dateWords = (day) => {
  const d = parseDay(day);
  if (!d) return "";
  const month = MONTHS[d.month].toLowerCase();
  const wd = DAYS[d.weekday].toLowerCase();
  return `${day} ${month} ${d.year} ${wd} ${d.date}`;
};

const keyCache = new WeakMap();

// One lowercase string per entry: title, display name, page title and date words. Cached per entry object
// (the index replaces an entry when it changes, so a stale key cannot be read back).
export function searchKey(entry) {
  if (!entry || typeof entry !== "object") return "";
  const hit = keyCache.get(entry);
  if (hit !== undefined) return hit;
  const name = displayName(entry).text;
  const tags = Array.isArray(entry.tags) && entry.tags.length ? entry.tags.join(" ") : "";
  const key = [entry.title || "", name, entry.pageTitle || "", dateWords(entry.day), tags].join(" \u0001 ").toLowerCase();
  keyCache.set(entry, key);
  return key;
}

export function prepareQuery(query) {
  return String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
}

// Every word of the query is a substring of the key.
export function matchesQuery(key, words) {
  if (!words?.length) return true;
  for (const w of words) if (!key.includes(w)) return false;
  return true;
}
