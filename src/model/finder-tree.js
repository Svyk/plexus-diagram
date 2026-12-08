// The board finder (N1, docs/re-heptabase-navigation.md section 12): the tree a hover on the Plexus Diagrams entry
// shows. Pure. Built from the Atlas index's entries in memory: daily diagrams under their month, the others under their
// page, pages that share a namespace under it, and a nested board under the board it sits in. Loaded with the Atlas
// piece only (the finder view imports it); start code never reaches it.
import { PALETTE } from "./schema.js";
import { dayLabel, displayName, matchesQuery, parseDay, prepareQuery, searchKey, splitTitle } from "./atlas-layout.js";

export const FINDER_MAX_ROWS = 500;
export const FINDER_RECENT_MAX = 5;
export const FINDER_SORTS = ["outline", "title", "recent"];
// S3: cap linked cross-page appearances per target board so hub boards placed on 5+ boards never flood the tree.
export const FINDER_LINKED_APPEARANCES_MAX = 3;
export const FINDER_LINKED_DEPTH_MAX = 1;
const FINDER_LINKED_TOTAL_MAX = 500;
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

// The tree: { roots, nodes: Map(id → node), boardOf: Map(uid → node), sort }. A node is
// { id, kind: "group" | "month" | "namespace" | "page" | "board", label, path, prefix, uid, entry, parent, children }.
// `path` is the text a query is matched against for a container (the full page title); `prefix` is a board's day.
export function buildFinderTree(entries, { sort = "outline" } = {}) {
  const mode = FINDER_SORTS.includes(sort) ? sort : "outline";
  const nodes = new Map();
  const boardOf = new Map();
  const make = (id, kind, label, extra = {}) => {
    const node = {
      id, kind, label, path: label, prefix: "", uid: null, entry: null, parent: null, children: [],
      fromPage: false, pageLabel: "", pagePath: "", recentAt: 0, linked: false, alsoOn: 0, alsoOnNames: [], ...extra,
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
        if (b.dim) {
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

  // Compute each node's latest edit timestamp across its subtree for `recent` sort.
  const computeRecent = (node) => {
    let best = node.kind === "board" ? (Number(node.entry?.edited) || Number(node.entry?.created) || 0) : 0;
    for (const kid of node.children) {
      const k = computeRecent(kid);
      if (k > best) best = k;
    }
    node.recentAt = best;
    return best;
  };

  // Sort each level according to `mode` ("outline", "title", "recent").
  const cmpPageItem = (a, b) => cmpText(a.label, b.label) || cmpText(a.pagePath || a.path, b.pagePath || b.path) || cmpText(a.id, b.id);
  const cmpOutline = (node) => {
    if (node.id === DAILY_ID) return (a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0);
    if (node.kind === "month") {
      return (a, b) => {
        const da = a.entry?.day || "";
        const db = b.entry?.day || "";
        if (da !== db) return da < db ? 1 : -1;
        return cmpOrderPath(a.entry, b.entry);
      };
    }
    if (node.id === PAGES_ID || node.kind === "namespace") return cmpPageItem;
    return (a, b) => {
      const ab = a.kind === "board" && !a.fromPage;
      const bb = b.kind === "board" && !b.fromPage;
      if (ab !== bb) return ab ? -1 : 1;
      if (ab) return cmpOrderPath(a.entry, b.entry);
      return cmpPageItem(a, b);
    };
  };
  const cmpFor = (node) => {
    const base = cmpOutline(node);
    if (mode === "outline") return base;
    if (mode === "recent") return (a, b) => ((b.recentAt || 0) - (a.recentAt || 0)) || base(a, b);
    // "title": months stay newest first; boards inside a month or page/board sort A-Z by label.
    if (node.id === DAILY_ID) return base;
    if (node.kind === "month") return (a, b) => cmpText(a.label, b.label) || cmpOrderPath(a.entry, b.entry);
    if (node.id === PAGES_ID || node.kind === "namespace") return cmpPageItem;
    return (a, b) => {
      const ab = a.kind === "board" && !a.fromPage;
      const bb = b.kind === "board" && !b.fromPage;
      if (ab !== bb) return ab ? -1 : 1;
      if (ab) return cmpText(a.label, b.label) || cmpOrderPath(a.entry, b.entry);
      return cmpPageItem(a, b);
    };
  };
  const sortKids = (node) => {
    if (!node.children.length) return;
    node.children.sort(cmpFor(node));
    for (const kid of node.children) sortKids(kid);
  };
  const roots = [daily, pages].filter((g) => g.children.length);
  for (const root of roots) {
    computeRecent(root);
    sortKids(root);
  }

  // S3 (G2): cross-page / shortcut board nesting from already-pulled board card refs (zero extra Roam reads).
  // Primary outline children stay primary (no duplicate sibling); mutual cycles terminate via per-path visited set;
  // heavily-referenced boards are capped at FINDER_LINKED_APPEARANCES_MAX with remaining count recorded in `alsoOn`.
  const rawRefsOf = (e) => {
    if (Array.isArray(e?.refs)) return e.refs;
    if (Array.isArray(e?.linkedChildren)) return e.linkedChildren;
    return [];
  };
  const outlineAncestorsOf = (uid) => {
    const out = new Set();
    let cur = boardOf.get(uid);
    while (cur?.parent) {
      const p = nodes.get(cur.parent);
      if (!p || p.kind !== "board" || out.has(p.uid)) break;
      out.add(p.uid);
      cur = p;
    }
    return out;
  };
  const linkedTargetsByParent = new Map();
  const referencersByTarget = new Map();
  for (const e of list) {
    const home = boardOf.get(e.uid);
    if (!home) continue;
    const primaryKids = new Set(home.children.filter((c) => c.kind === "board" && !c.fromPage).map((c) => c.uid));
    const ancUids = outlineAncestorsOf(e.uid);
    const targets = [];
    const seen = new Set();
    for (const targetUid of rawRefsOf(e)) {
      if (typeof targetUid !== "string" || !targetUid || targetUid === e.uid || seen.has(targetUid)) continue;
      if (!byUid.has(targetUid) || primaryKids.has(targetUid) || ancUids.has(targetUid)) continue;
      seen.add(targetUid);
      targets.push(targetUid);
      if (!referencersByTarget.has(targetUid)) referencersByTarget.set(targetUid, []);
      referencersByTarget.get(targetUid).push(e.uid);
    }
    if (targets.length) linkedTargetsByParent.set(e.uid, targets);
  }
  const sortedReferencersByTarget = new Map();
  const allowedLinks = new Set();
  for (const [targetUid, parentUids] of referencersByTarget) {
    const sorted = parentUids.slice().sort((a, b) => {
      const ea = byUid.get(a);
      const eb = byUid.get(b);
      const ra = Number(ea?.edited) || Number(ea?.created) || 0;
      const rb = Number(eb?.edited) || Number(eb?.created) || 0;
      if (rb !== ra) return rb - ra;
      return cmpText(boardOf.get(a)?.label ?? "", boardOf.get(b)?.label ?? "") || cmpText(a, b);
    });
    sortedReferencersByTarget.set(targetUid, sorted);
    for (const parentUid of sorted.slice(0, FINDER_LINKED_APPEARANCES_MAX)) {
      allowedLinks.add(`${parentUid}\u0001${targetUid}`);
    }
  }
  // Attach direct cross-page children only (FINDER_LINKED_DEPTH_MAX = 1) in a round-robin wave across home boards so
  // the per-board cap stays exact, a single early hub cannot starve later boards' direct links, and `alsoOn` reflects
  // every omitted placement (whether dropped by the per-board cap or the total budget).
  const parentQueues = [];
  const collectParents = (node) => {
    if (node.kind === "board") {
      const targets = linkedTargetsByParent.get(node.uid);
      if (targets?.length) {
        const allowed = targets.filter((t) => allowedLinks.has(`${node.uid}\u0001${t}`));
        if (allowed.length) {
          if (mode === "title") {
            allowed.sort((a, b) => cmpText(boardOf.get(a)?.label ?? "", boardOf.get(b)?.label ?? "") || cmpText(a, b));
          } else if (mode === "recent") {
            allowed.sort((a, b) => ((boardOf.get(b)?.recentAt || 0) - (boardOf.get(a)?.recentAt || 0)) || cmpText(boardOf.get(a)?.label ?? "", boardOf.get(b)?.label ?? ""));
          }
          parentQueues.push({ node, targets: allowed, idx: 0 });
        }
      }
    }
    for (const kid of node.children) collectParents(kid);
  };
  const shownParentsByTarget = new Map();
  const linkedNodesByTarget = new Map();
  if (allowedLinks.size) {
    for (const root of roots) collectParents(root);
    let linkedCount = 0;
    let progress = true;
    while (progress && linkedCount < FINDER_LINKED_TOTAL_MAX) {
      progress = false;
      for (const q of parentQueues) {
        if (linkedCount >= FINDER_LINKED_TOTAL_MAX) break;
        if (q.idx >= q.targets.length) continue;
        const targetUid = q.targets[q.idx];
        q.idx += 1;
        progress = true;
        const home = boardOf.get(targetUid);
        if (!home) continue;
        let shown = shownParentsByTarget.get(targetUid);
        if (!shown) { shown = new Set(); shownParentsByTarget.set(targetUid, shown); }
        if (shown.size >= FINDER_LINKED_APPEARANCES_MAX) continue;
        shown.add(q.node.uid);
        const ln = make(`l:${q.node.id}:${targetUid}`, "board", home.label, {
          uid: targetUid,
          entry: home.entry,
          dim: home.dim,
          prefix: home.prefix,
          pagePath: home.pagePath || String(home.entry?.pageTitle || ""),
          recentAt: home.recentAt,
          linked: true,
          alsoOn: 0,
          alsoOnNames: [],
        });
        attach(q.node, ln);
        if (!linkedNodesByTarget.has(targetUid)) linkedNodesByTarget.set(targetUid, []);
        linkedNodesByTarget.get(targetUid).push(ln);
        linkedCount += 1;
      }
    }
    for (const [targetUid, sortedParents] of sortedReferencersByTarget) {
      const shown = shownParentsByTarget.get(targetUid);
      const omitted = sortedParents.filter((u) => !shown?.has(u));
      if (!omitted.length) continue;
      const names = omitted.map((u) => boardOf.get(u)?.label || u);
      const targetHome = boardOf.get(targetUid);
      if (targetHome) {
        targetHome.alsoOn = omitted.length;
        targetHome.alsoOnNames = names;
      }
      for (const ln of linkedNodesByTarget.get(targetUid) || []) {
        ln.alsoOn = omitted.length;
        ln.alsoOnNames = names;
      }
    }
  }
  return { roots, nodes, boardOf, sort: mode };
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

// Breadcrumb segments for a board in flat search: page path (or Daily notes + long date) followed by ancestor board labels.
export function pathSegmentsOf(tree, node) {
  if (!node || node.kind !== "board") return [];
  const boardChain = [];
  for (const ancId of ancestorsOf(tree, node)) {
    const anc = tree.nodes.get(ancId);
    if (anc?.kind === "board") boardChain.push(anc.label);
  }
  boardChain.reverse();
  const e = node.entry;
  if (e?.day && parseDay(e.day)) {
    return ["Daily notes", dayLabel(e.day, { long: true }), ...boardChain];
  }
  const rawPage = String(e?.pageTitle || e?.pageUid || "Untitled page");
  const parts = splitTitle(rawPage);
  return [...(parts.length ? parts : [rawPage]), ...boardChain];
}

// The rows on screen: [{ node, depth, open, kids, hit, revealed, flat?, pathSegments? }].
// With no query, `open` (Map id → bool) holds the user's persisted folds; folded containers that hold `current` still
// reveal only the branch leading down to `current`.
// With a non-empty query, emits a flat depth-0 list of matched boards ranked by match quality (exact -> prefix ->
// substring -> mixed -> path/date) with `pathSegments` for breadcrumb display. Cut at `max` rows; `total` counts all matches.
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
      rows.push({ node, depth, open: isOpen, kids, hit: false, revealed, flat: false });
      if (isOpen) {
        for (const kid of node.children) walk(kid, depth + 1);
      } else if (revealed) {
        for (const kid of node.children) if (activeBranch.has(kid.id)) walk(kid, depth + 1);
      }
    };
    for (const root of tree.roots) walk(root, 0);
    total = tree.boardOf.size;
    return { rows, total, cut, words, flat: false };
  }
  const rawLow = words.join(" ");
  const matched = [];
  for (const node of tree.boardOf.values()) {
    const pathSegments = pathSegmentsOf(tree, node);
    const titleLow = String(node.label || "").toLowerCase();
    const key = `${searchKey(node.entry)} \u0001 ${titleLow} \u0001 ${pathSegments.join(" ").toLowerCase()}`;
    if (!matchesQuery(key, words)) continue;
    const allInTitle = words.every((w) => titleLow.includes(w));
    const someInTitle = allInTitle || words.some((w) => titleLow.includes(w));
    let tier;
    if (titleLow === rawLow) tier = 0;
    else if (titleLow.startsWith(rawLow) || (allInTitle && words.every((w) => titleLow.startsWith(w) || titleLow.includes(` ${w}`)))) tier = 1;
    else if (allInTitle) tier = 2;
    else if (someInTitle) tier = 3;
    else tier = 4;
    let firstIdx = Infinity;
    if (someInTitle) {
      for (const w of words) {
        const at = titleLow.indexOf(w);
        if (at >= 0 && at < firstIdx) firstIdx = at;
      }
    }
    matched.push({ node, pathSegments, tier, firstIdx, len: titleLow.length });
  }
  const recentSort = tree.sort === "recent";
  matched.sort((a, b) => (
    a.tier - b.tier
    || a.firstIdx - b.firstIdx
    || a.len - b.len
    || (recentSort ? (b.node.recentAt || 0) - (a.node.recentAt || 0) : 0)
    || cmpText(a.node.label, b.node.label)
    || cmpText(a.node.uid ?? "", b.node.uid ?? "")
  ));
  total = matched.length;
  cut = matched.length > max;
  const take = matched.slice(0, max);
  for (const m of take) {
    rows.push({
      node: m.node, depth: 0, open: false, kids: false, hit: true, revealed: false, flat: true, pathSegments: m.pathSegments,
    });
  }
  return { rows, total, cut, words, flat: true };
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
const recentEntryLabel = (entry) => {
  const dn = displayName(entry);
  if (!dn.dim || (dn.text && dn.text !== "Untitled")) return dn.text;
  if (entry?.day && parseDay(entry.day)) {
    const dl = dayLabel(entry.day, { long: true });
    if (dl) return dl;
  }
  const rawPage = String(entry?.pageTitle || "").trim();
  if (rawPage) {
    const parts = splitTitle(rawPage);
    return (parts.length ? parts[parts.length - 1] : rawPage).trim() || dn.text;
  }
  return dn.text;
};

export function recentChips(uids, { get = () => null, fallback = () => null, max = FINDER_RECENT_MAX } = {}) {
  const out = [];
  const seen = new Set();
  for (const uid of Array.isArray(uids) ? uids : []) {
    if (out.length >= max) break;
    if (typeof uid !== "string" || !uid || seen.has(uid)) continue;
    seen.add(uid);
    let entry = null;
    try { entry = get(uid) || null; } catch { entry = null; }
    if (entry) { out.push({ uid, name: recentEntryLabel(entry), entry }); continue; }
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
