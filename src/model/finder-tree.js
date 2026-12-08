// The board finder (N1, docs/re-heptabase-navigation.md section 12): the tree a hover on the Plexus Diagrams entry
// shows. Pure. Built from the Atlas index's entries in memory: daily diagrams under their month, the others under their
// page, pages that share a namespace under it, and a nested board under the board it sits in. Loaded with the Atlas
// piece only (the finder view imports it); start code never reaches it.
import { PALETTE } from "./schema.js";
import { dayLabel, displayName, matchesQuery, parseDay, prepareQuery, searchKey, splitTitle } from "./atlas-layout.js";

export const FINDER_MAX_ROWS = 500;
export const FINDER_RECENT_MAX = 5;
export const DAILY_ID = "g:daily";
export const PAGES_ID = "g:pages";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const cmpText = (a, b) => {
  const la = String(a).toLowerCase();
  const lb = String(b).toLowerCase();
  if (la < lb) return -1;
  if (la > lb) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
};

const cmpOrderPath = (a, b) => {
  const pa = Array.isArray(a?.orderPath) ? a.orderPath : [];
  const pb = Array.isArray(b?.orderPath) ? b.orderPath : [];
  const n = Math.min(pa.length, pb.length);
  for (let i = 0; i < n; i += 1) {
    const d = (Number(pa[i]) || 0) - (Number(pb[i]) || 0);
    if (d) return d;
  }
  if (pa.length !== pb.length) return pa.length - pb.length;
  return cmpText(a?.uid ?? "", b?.uid ?? "");
};

const boardId = (uid) => `b:${uid}`;
const pageId = (title) => `p:${title}`;
const monthId = (key) => `m:${key}`;

// The tree: { roots, nodes: Map(id → node), boardOf: Map(uid → node) }. A node is
// { id, kind: "group" | "month" | "namespace" | "page" | "board", label, path, prefix, uid, entry, parent, children }.
// `path` is the text a query is matched against for a container (the full page title); `prefix` is a board's day.
export function buildFinderTree(entries) {
  const nodes = new Map();
  const boardOf = new Map();
  const make = (id, kind, label, extra = {}) => {
    const node = {
      id, kind, label, path: label, prefix: "", uid: null, entry: null, parent: null, children: [],
      fromPage: false, pageLabel: "", pagePath: "", ...extra,
    };
    nodes.set(id, node);
    return node;
  };
  const daily = make(DAILY_ID, "group", "Daily notes");
  const pages = make(PAGES_ID, "group", "Pages");
  const attach = (parent, child) => {
    child.parent = parent.id;
    parent.children.push(child);
  };

  // A page node, with a namespace node for every prefix of its title that is not itself a page.
  const pageNode = (title, asPage) => {
    const id = pageId(title);
    let node = nodes.get(id);
    if (node) {
      if (asPage && node.kind === "namespace") node.kind = "page";
      return node;
    }
    const parts = splitTitle(title);
    node = make(id, asPage ? "page" : "namespace", parts.length > 1 ? parts[parts.length - 1] : title, { path: title });
    if (parts.length > 1) attach(pageNode(parts.slice(0, -1).join("/"), false), node);
    else attach(pages, node);
    return node;
  };

  const list = Array.isArray(entries) ? entries.filter((e) => e && typeof e.uid === "string" && e.uid) : [];
  const byUid = new Map(list.map((e) => [e.uid, e]));
  for (const e of list) {
    const name = displayName(e);
    boardOf.set(e.uid, make(boardId(e.uid), "board", name.text, { uid: e.uid, entry: e, dim: name.dim, prefix: e.day ? dayLabel(e.day) : "" }));
  }
  // A board's home: the board it sits in when that board is on the same page and the walk up has no cycle; else its
  // month or page.
  const homeOf = (e) => {
    const parent = e.parent && byUid.get(e.parent);
    if (parent && parent.pageUid === e.pageUid) {
      const seen = new Set([e.uid]);
      let up = parent;
      while (up && !seen.has(up.uid)) {
        seen.add(up.uid);
        up = up.parent && up.parent !== up.uid ? byUid.get(up.parent) : null;
      }
      if (!up) return boardOf.get(parent.uid);
    }
    const d = e.day ? parseDay(e.day) : null;
    if (d) {
      const key = `${d.year}-${String(d.month + 1).padStart(2, "0")}`;
      let month = nodes.get(monthId(key));
      if (!month) {
        month = make(monthId(key), "month", `${MONTHS[d.month]} ${d.year}`, { key });
        attach(daily, month);
      }
      return month;
    }
    return pageNode(String(e.pageTitle || e.pageUid || "Untitled page"), true);
  };
  for (const e of list) attach(homeOf(e), boardOf.get(e.uid));

  // S1 (G1): skip empty single-child namespace prefixes (joining A/B as in the Atlas) and collapse single-board leaf
  // pages into one directly clickable board row (preserving page subtitle/path and keeping nested boards as children).
  const collapseNamespaces = (parent) => {
    for (let i = 0; i < parent.children.length; i += 1) {
      let c = parent.children[i];
      while (c.kind === "namespace" && c.children.length === 1 && (c.children[0].kind === "namespace" || c.children[0].kind === "page")) {
        const only = c.children[0];
        nodes.delete(c.id);
        only.label = `${c.label}/${only.label}`;
        only.parent = parent.id;
        parent.children[i] = only;
        c = only;
      }
      if (c.kind === "namespace" || c.kind === "page") collapseNamespaces(c);
    }
  };
  const collapseSingleBoardPages = (parent) => {
    for (let i = 0; i < parent.children.length; i += 1) {
      const c = parent.children[i];
      if (c.kind === "namespace" || c.kind === "page") collapseSingleBoardPages(c);
      if (c.kind === "page" && c.children.length === 1 && c.children[0].kind === "board") {
        const b = c.children[0];
        nodes.delete(c.id);
        b.parent = parent.id;
        parent.children[i] = b;
        b.fromPage = true;
        b.pagePath = c.path;
        if (b.dim && b.label === "Untitled") {
          b.label = c.label;
          b.dim = false;
          b.pageLabel = "";
        } else if (b.label.trim().toLowerCase() === c.label.trim().toLowerCase()) {
          b.pageLabel = "";
        } else {
          b.pageLabel = c.label;
        }
      }
    }
  };
  collapseNamespaces(pages);
  collapseSingleBoardPages(pages);

  // Sort each level: months newest first, boards in a month by day (newest first) then outline order; under Pages and
  // namespaces children sort by name; on a page or parent board, own boards come first in outline order, then sub-pages
  // (including collapsed single-board sub-pages) by name.
  const cmpPageItem = (a, b) => cmpText(a.label, b.label) || cmpText(a.pagePath || a.path, b.pagePath || b.path) || cmpText(a.id, b.id);
  const sortKids = (node) => {
    if (!node.children.length) return;
    if (node.id === DAILY_ID) node.children.sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0));
    else if (node.kind === "month") {
      node.children.sort((a, b) => {
        const da = a.entry?.day || "";
        const db = b.entry?.day || "";
        if (da !== db) return da < db ? 1 : -1;
        return cmpOrderPath(a.entry, b.entry);
      });
    } else if (node.id === PAGES_ID || node.kind === "namespace") {
      node.children.sort(cmpPageItem);
    } else {
      node.children.sort((a, b) => {
        const ab = a.kind === "board" && !a.fromPage;
        const bb = b.kind === "board" && !b.fromPage;
        if (ab !== bb) return ab ? -1 : 1;
        if (ab) return cmpOrderPath(a.entry, b.entry);
        return cmpPageItem(a, b);
      });
    }
    for (const kid of node.children) sortKids(kid);
  };
  const roots = [daily, pages].filter((g) => g.children.length);
  for (const root of roots) sortKids(root);
  return { roots, nodes, boardOf };
}

const ancestorsOf = (tree, node) => {
  const out = [];
  const seen = new Set();
  let id = node?.parent;
  while (id && !seen.has(id)) {
    seen.add(id);
    out.push(id);
    id = tree.nodes.get(id)?.parent ?? null;
  }
  return out;
};

// Which containers start open with no query: the two top-level groups. Folded containers that hold `current` still
// reveal only the single ancestor branch leading to `current` without exploding siblings.
export function autoOpenIds() {
  return new Set([DAILY_ID, PAGES_ID]);
}

const nodeMatches = (node, words) => {
  if (!words.length) return false;
  if (node.kind === "board") return matchesQuery(searchKey(node.entry), words);
  if (node.kind === "page" || node.kind === "namespace") return matchesQuery(String(node.path).toLowerCase(), words);
  return false;
};

// The rows on screen: [{ node, depth, open, kids, hit, revealed }]. With no query, `open` (Map id → bool) holds the
// user's persisted folds; folded containers that hold `current` still reveal only the branch leading down to `current`.
// With a query, only matches, their containers (opened) and, for a matched page or namespace, everything under it.
// Cut at `max` rows; `total` counts the matched boards.
export function finderRows(tree, { query = "", open = null, current = null, max = FINDER_MAX_ROWS } = {}) {
  const words = prepareQuery(query);
  const rows = [];
  let total = 0;
  let cut = false;
  if (!words.length) {
    const auto = autoOpenIds(tree, { current });
    const here = current ? tree.boardOf.get(current) : null;
    const activeAncestors = new Set(here ? ancestorsOf(tree, here) : []);
    const activeBranch = new Set(activeAncestors);
    if (here) activeBranch.add(here.id);
    const walk = (node, depth) => {
      if (rows.length >= max) { cut = true; return; }
      const kids = node.children.length > 0;
      const isOpen = kids && (open?.has(node.id) ? open.get(node.id) : auto.has(node.id));
      const revealed = kids && !isOpen && activeAncestors.has(node.id);
      rows.push({ node, depth, open: isOpen, kids, hit: false, revealed });
      if (isOpen) {
        for (const kid of node.children) walk(kid, depth + 1);
      } else if (revealed) {
        for (const kid of node.children) if (activeBranch.has(kid.id)) walk(kid, depth + 1);
      }
    };
    for (const root of tree.roots) walk(root, 0);
    total = tree.boardOf.size;
    return { rows, total, cut, words };
  }
  // Keep: every match, every ancestor of a match, and every node under a matched container.
  const keep = new Set();
  const hits = new Set();
  const autoOpen = new Set();
  const under = (node) => {
    keep.add(node.id);
    for (const kid of node.children) under(kid);
  };
  for (const node of tree.nodes.values()) {
    if (!nodeMatches(node, words)) continue;
    hits.add(node.id);
    if (node.kind === "board") total += 1;
    keep.add(node.id);
    if (node.kind !== "board") { under(node); autoOpen.add(node.id); }
    for (const id of ancestorsOf(tree, node)) { keep.add(id); autoOpen.add(id); }
  }
  const walk = (node, depth) => {
    if (!keep.has(node.id)) return;
    if (rows.length >= max) { cut = true; return; }
    const kids = node.children.some((k) => keep.has(k.id));
    const isOpen = kids && (open?.has(node.id) ? open.get(node.id) : autoOpen.has(node.id));
    rows.push({ node, depth, open: isOpen, kids, hit: hits.has(node.id) });
    if (isOpen) for (const kid of node.children) walk(kid, depth + 1);
  };
  for (const root of tree.roots) walk(root, 0);
  return { rows, total, cut, words };
}

// Where each query word occurs in `text`, case-insensitive, as merged [start, end) ranges in order.
export function highlightRanges(text, words) {
  const s = String(text || "");
  const low = s.toLowerCase();
  const spans = [];
  for (const w of Array.isArray(words) ? words : []) {
    if (!w) continue;
    let at = low.indexOf(w);
    while (at >= 0) {
      spans.push([at, at + w.length]);
      at = low.indexOf(w, at + w.length);
    }
  }
  spans.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [];
  for (const sp of spans) {
    const last = out[out.length - 1];
    if (last && sp[0] <= last[1]) last[1] = Math.max(last[1], sp[1]);
    else out.push([sp[0], sp[1]]);
  }
  return out;
}

// The mark a chip or row shows for a board: the colour of its largest coloured section when the thumbnail is in
// memory, else its kind (plexus, native, roam, follow).
export function boardMark(entry) {
  const rects = Array.isArray(entry?.mini?.rects) ? entry.mini.rects : [];
  let best = null;
  let bestArea = 0;
  for (const r of rects) {
    if (r?.type !== "section" || !PALETTE.includes(r.color)) continue;
    const area = (Number(r.w) || 0) * (Number(r.h) || 0);
    if (area > bestArea) { best = r.color; bestArea = area; }
  }
  const kind = entry?.follow ? "follow" : entry?.kind === "plexus" ? "plexus" : entry?.kind === "native" ? "native" : entry ? "roam" : "unknown";
  return { color: best, kind };
}

// Up to FINDER_RECENT_MAX recent boards: [{ uid, name, entry }]. A uid the index does not know (cold) takes its name
// from `fallback(uid)`, and is left out when neither knows it.
export function recentChips(uids, { get = () => null, fallback = () => null, max = FINDER_RECENT_MAX } = {}) {
  const out = [];
  const seen = new Set();
  for (const uid of Array.isArray(uids) ? uids : []) {
    if (out.length >= max) break;
    if (typeof uid !== "string" || !uid || seen.has(uid)) continue;
    seen.add(uid);
    let entry = null;
    try { entry = get(uid) || null; } catch { entry = null; }
    if (entry) { out.push({ uid, name: displayName(entry).text, entry }); continue; }
    let name = null;
    try { name = fallback(uid); } catch { name = null; }
    if (typeof name === "string" && name.trim()) out.push({ uid, name: name.trim(), entry: null });
  }
  return out;
}

// The muted count a board row shows: "12" cards, "" when the index has no count.
export function countText(entry) {
  return Number.isFinite(entry?.cards) ? String(entry.cards) : "";
}
