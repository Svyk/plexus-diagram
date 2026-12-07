// The Atlas map (spec-plexus-atlas.md section 4) and its levels (spec-plexus-levels.md section 4). Pure and
// deterministic: the same entries, recent list, aspect, level, names and made-this-session titles give the same
// nodes. World units are CSS px at zoom 1. Nothing here stores a position: groups come from where each diagram block
// lives (daily page, page, namespace, parent board). Cost follows diagrams and drawn nodes, never titles.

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

// Display name (section 3): the title, else the first section title in the mini, else the first card title,
// else Untitled. `dim` marks a name the user did not type.
export function displayName(entry) {
  const title = String(entry?.title || "").trim();
  if (title) return { text: title, dim: false };
  const rects = entry?.mini?.rects || [];
  for (const r of rects) if (r?.type === "section" && String(r.title || "").trim()) return { text: String(r.title).trim(), dim: true };
  for (const r of rects) if (r?.type !== "section" && String(r?.title || "").trim()) return { text: String(r.title).trim(), dim: true };
  return { text: "Untitled", dim: true };
}

export function countsLine(entry) {
  const parts = [];
  if (Number.isFinite(entry?.cards)) parts.push(`${entry.cards} ${entry.cards === 1 ? "card" : "cards"}`);
  if (Number(entry?.boards) > 0) parts.push(`${entry.boards} ${entry.boards === 1 ? "board" : "boards"}`);
  return parts.join(" · ");
}

// ---------------------------------------------------------------- names (spec-plexus-levels.md section 3)

// TODO(unit C): import from atlas-names.js
// A title is a namespace path only when it has no line break, no `[[` or `]]`, and every part between `/` is
// non-empty with no outer white space. Anything else is one name.
export function splitTitle(title) {
  if (typeof title !== "string" || !title) return [];
  if (/[\r\n\u2028\u2029]/.test(title) || title.includes("[[") || title.includes("]]")) return [title];
  const parts = title.split("/");
  if (parts.length < 2) return [title];
  for (const p of parts) if (!p || p.trim() !== p) return [title];
  return parts;
}

// TODO(unit C): import from atlas-names.js
export function parentTitle(title) {
  const parts = splitTitle(title);
  return parts.length < 2 ? null : parts.slice(0, -1).join("/");
}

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
  const flatten = (e, out) => {
    for (const k of childrenOf(e.uid)) {
      out.push(tile(k, e.uid));
      flatten(k, out);
    }
  };
  const boardItem = (e, depth) => {
    const list = childrenOf(e.uid);
    if (!list.length) return tile(e);
    const node = { kind: "container", role: "board", id: `board:${e.uid}`, uid: e.uid, title: e.title || "", pageUid: e.pageUid ?? null, drop: { type: "board", uid: e.uid }, children: [tile(e)] };
    for (const k of list) {
      if (depth < MAX_DEPTH) node.children.push(boardItem(k, depth + 1));
      else {
        node.children.push(tile(k));
        flatten(k, node.children);
      }
    }
    return node;
  };
  return { byUid, top, parentOf, boardItem };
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

// Root rules 1 and 2 (section 4): skip an empty link, then a small leaf is a page container, the rest a stack.
function rootItem(top) {
  let n = top;
  while (!n.own.length && n.kids.size === 1 && !n.madeBelow) n = n.kids.values().next().value;
  const container = !n.kids.size && n.own.length > 0 && n.own.length <= PAGE_OPEN_MAX;
  return { node: n, container };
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
  if (node.kind === "tile") return { w: TILE_W, h: tileH(node.via) };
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
    out.push({ ...tileOut(node), depth, rect: { x, y, w: TILE_W, h: tileH(node.via) } });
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
  const out = { id: t.id, type: "tile", role: "board", uid: t.uid };
  if (t.pageUid != null) out.pageUid = t.pageUid;
  if (t.via) out.via = t.via;
  if (t.recent) out.recent = true;
  if (t.drop) out.drop = t.drop;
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
export function layoutAtlas(entries, { recent = [], aspect = 16 / 10, level = null, names = null, created = null, allChips = false, chipFilter = null } = {}) {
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
  if (!best) return { ...finish(nodes, { x: 0, y: 0, w: 0, h: 0 }), level: null };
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
  return { ...finish(nodes, { x: 0, y: 0, w: best.w, h: best.h }, best.stacked && best.d && best.p ? "stacked" : best.d && best.p ? "side" : "single"), level: null };
}

// The level whose layout shows a diagram's tile: null when its tile is at the root (a daily diagram, or a page
// container by root rule 2), else its page's title. Reads nothing; costs the entries.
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
  // `end`: index after the node's subtree, so culling can skip a whole container that is off screen.
  const stack = [];
  for (let i = 0; i < nodes.length; i += 1) {
    const n = nodes[i];
    while (stack.length && !contains(nodes[stack[stack.length - 1]].rect, n.rect)) nodes[stack.pop()].end = i;
    if (stack.length) n.parentId = nodes[stack[stack.length - 1]].id;
    if (n.type === "container") stack.push(i);
    else n.end = i + 1;
    byId.set(n.id, n);
    if (n.type === "tile" && !n.recent) tileOf.set(n.uid, n);
  }
  while (stack.length) nodes[stack.pop()].end = nodes.length;
  return { nodes, bounds, byId, tileOf, arrangement };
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
  let part;
  if (hit.type === "tile") part = y < r.y + THUMB_H ? "thumb" : "caption";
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
  const key = [entry.title || "", name, entry.pageTitle || "", dateWords(entry.day)].join(" \u0001 ").toLowerCase();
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
