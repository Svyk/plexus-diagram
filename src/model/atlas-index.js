// Plexus Atlas, data (docs/spec-plexus-atlas.md section 3). Pure: no DOM, no Roam globals. Reads go through the injected
// host, timers through the injected timers, time through the injected clock. Nothing persists: memory only.
import { isDiagramString, storedLayoutIn } from "../discovery.js";
import { readNative } from "../host/migrate.js";
import { boardPreview } from "./board.js";
import { STARVE_MS, sharedBgBudget } from "../bg-budget.js";
import { countCards, itemKind } from "./board-counts.js";
import { createNameTree, splitTitle } from "./atlas-names.js";
import { crumbBoardName } from "./crumbs.js";
import { readFollow } from "./follow.js";
import { isContainerString } from "./regions.js";
import { bareAttrUids, stripTrailingBlockTags, tagsFromBoard } from "./atlas-tags.js";
import { boardColor, classifyString, DEFAULT_SIZES, FIT_PAD, firstLine, isUntitledBoard, parseBoardRef, parseBoardTitle, readPlexus, SCHEMA_VERSION, UNTITLED_BOARD } from "./schema.js";

export const ATLAS_ASPECT = 5 / 3;
export const MINI_MAX_RECTS = 120;
export const MINI_MAX_EDGES = 120;
export const MEMBERS_PER_READ = 6;
export const MEMBERS_LIMIT = 60;
export const CONNECTIONS_LIMIT = 120;
export const SLICE_MS = 8;
// SW5-C: the index's own idle slices stop at 6 ms (8 ms slices of the prewarm were long tasks under a big board's
// settle). The budget loop's default stays SLICE_MS for other callers.
export const ATLAS_SLICE_MS = 6;
// F1a-5: a background index job still waiting in the shared budget after this long runs from the old idle callback
// (a hold that is never released, or no idle gate to starve it out). Longer than the budget's own STARVE_MS.
export const ATLAS_STARVE_MS = Math.round(STARVE_MS * 1.5);
// Names (docs/spec-plexus-levels.md section 3): a refresh reads them at most once in this long.
export const NAMES_EVERY_MS = 10000;
export const UNTITLED = "Untitled";
export const DAILY_UID_RE = /^(\d{2})-(\d{2})-(\d{4})$/;
const CONTAINER_TYPES = new Set(["edges", "snapshots", "regions", "trails", "picture", "sheets"]);
const PREVIEW_TITLE = 40;
const PREVIEW_MIN = { w: DEFAULT_SIZES.card.w * 2, h: DEFAULT_SIZES.card.h * 2 };

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const str = (v) => (typeof v === "string" ? v : "");
const num = (v) => (Number.isFinite(v) ? v : null);
const pad2 = (n) => String(n).padStart(2, "0");
const listOf = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
const kidsOf = (node) => {
  const kids = Array.isArray(node?.[":block/children"]) ? node[":block/children"] : [];
  return kids
    .map((c, i) => ({ c, i }))
    .sort((a, b) => (a.c?.[":block/order"] ?? a.i) - (b.c?.[":block/order"] ?? b.i) || a.i - b.i)
    .map(({ c }) => c)
    .filter(isObject);
};

// ---- rows to entries -------------------------------------------------------------------------------------------

// The day of a page: `YYYY-MM-DD` from its MM-DD-YYYY uid, else from :log/id, else null.
export function dayOf(pageUid, logId) {
  const m = DAILY_UID_RE.exec(str(pageUid));
  if (m) return `${m[3]}-${m[1]}-${m[2]}`;
  if (Number.isFinite(logId)) {
    const d = new Date(logId);
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  }
  return null;
}

// The parent chain of a Read 1 row, immediate parent first, ending with the page: [{ uid, string, order, title, logId, page }].
const pageStamp = (page) => {
  const t = num(page?.[":page/edit-time"]);
  const n = str(page?.[":page/edit-nonce"]);
  return t == null && !n ? null : `${t ?? ""}:${n}`;
};

export function chainOf(row) {
  const out = [];
  const seen = new Set();
  let up = listOf(row?.[":block/_children"])[0];
  while (isObject(up)) {
    const uid = str(up[":block/uid"]);
    if (!uid || seen.has(uid)) break;
    seen.add(uid);
    const page = typeof up[":node/title"] === "string";
    out.push({
      uid,
      string: str(up[":block/string"]),
      order: num(up[":block/order"]),
      title: page ? up[":node/title"] : "",
      logId: num(up[":log/id"]),
      page,
      // R7 A4: Roam stamps the page's edit time and a new nonce on every write to the page, a child made, moved or
      // deleted under a board included (the board block's own :edit/time does not move for those).
      stamp: page ? pageStamp(up) : null,
    });
    if (page) break;
    up = listOf(up[":block/_children"])[0];
  }
  return out;
}

// The diagram macro wherever it sits in a block, with whatever it holds (a title, a ((ref)), nested {{…}}).
const DIAGRAM_MACRO = /\{\{\s*(?:\[\[diagram\]\]|diagram)(?=[\s:}(])(?:[^{}]|\{\{[^{}]*\}\})*\}\}/gi;

// The Atlas entry's title. The board's own title (parseBoardTitle) when it has one; otherwise, for a diagram written
// inside a sentence (`text {{[[diagram]]}} more text`), the text around it with the macro removed and spaces collapsed.
export function atlasTitle(string) {
  const own = parseBoardTitle(string);
  if (own) return own;
  const stripped = stripTrailingBlockTags(string);
  if (stripped) return parseBoardTitle(stripped.macro);
  return str(string).replace(DIAGRAM_MACRO, " ").replace(/\s+/g, " ").trim();
}

// One entry from one Read 1 row, or null when the block is not a diagram. parent/root/boards come from entriesFromRows.
export function entryFromRow(row) {
  if (!isObject(row)) return null;
  const uid = str(row[":block/uid"]);
  const string = str(row[":block/string"]);
  if (!uid || !isDiagramString(string)) return null;
  const plexus = readPlexus(row[":block/props"]);
  const chain = chainOf(row);
  const last = chain[chain.length - 1];
  // A chain that does not end on a page (an orphan block, or a cycle cut by the visited set) is left out.
  if (!last?.page) return null;
  const pageLink = last;
  const blocks = chain.filter((c) => !c.page).reverse();
  const order = num(row[":block/order"]);
  const diagramAncestors = blocks.filter((c) => isDiagramString(c.string)).map((c) => c.uid);
  return {
    uid,
    string,
    title: atlasTitle(string),
    kind: plexus?.v === SCHEMA_VERSION ? "plexus" : "roam",
    restored: plexus?.native === true,
    follow: Boolean(readFollow(plexus)) || Boolean(parseBoardRef(string)),
    // R6 L1: the board's own background colour (a tone or a hex), for the open's panel.
    bg: boardColor(plexus?.bgColor) || null,
    pageUid: pageLink.uid,
    pageTitle: pageLink.title,
    pageStamp: pageLink.stamp ?? null,
    day: dayOf(pageLink.uid, pageLink.logId),
    parentUid: chain[0]?.uid ?? "",
    order,
    ancestors: blocks.map((c) => c.uid),
    orderPath: [...blocks.map((c) => c.order ?? 0), order ?? 0],
    parent: diagramAncestors.length ? diagramAncestors[diagramAncestors.length - 1] : null,
    root: diagramAncestors.length ? diagramAncestors[0] : null,
    created: num(row[":create/time"]),
    edited: num(row[":edit/time"]),
    mini: null,
    miniState: "none",
    stamp: null,
    cards: null,
    boards: 0,
    refs: null,
    tags: tagsFromBoard(string),
  };
}

// Entries from Read 1 rows (and the rows of known and scanned uids), one per uid, in row order. `prev` carries the
// minis read before across a refresh; a board that turned v2 (or back) keeps its old mini but its kind follows the row.
export function entriesFromRows(rows, { prev = null } = {}) {
  const byUid = new Map();
  for (const row of listOf(rows)) {
    const e = entryFromRow(row);
    if (e && !byUid.has(e.uid)) byUid.set(e.uid, e);
  }
  const counts = new Map();
  for (const e of byUid.values()) if (e.parent) counts.set(e.parent, (counts.get(e.parent) || 0) + 1);
  const old = prev instanceof Map ? prev : new Map((prev || []).map((e) => [e.uid, e]));
  const out = [];
  for (const e of byUid.values()) {
    e.boards = counts.get(e.uid) || 0;
    const was = old.get(e.uid);
    if (was && was.mini) {
      e.mini = was.mini;
      e.miniState = was.miniState;
      e.stamp = was.stamp;
      e.cards = was.cards;
      e.refs = Array.isArray(was.refs) ? was.refs : null;
      if (was.string === e.string && was.edited === e.edited && was.pageStamp === e.pageStamp && Array.isArray(was.tags)) {
        e.tags = was.tags;
      }
      if (e.kind === "roam" && (was.kind === "native" || was.kind === "empty")) e.kind = was.kind;
    }
    out.push(e);
  }
  return out;
}

// What a layout depends on, per entry: membership, parents, pages, order, titles.
function layoutKey(e) {
  const tags = Array.isArray(e.tags) ? e.tags.join("\u0002") : "";
  return [e.parentUid, e.pageUid, e.pageTitle, e.day, e.parent, e.root, e.title, e.kind, e.restored, e.follow, e.boards, e.ancestors.join("/"), e.orderPath.join("/"), tags].join("\u0001");
}

// The difference between two entry sets: added and removed uids, uids whose layout fields changed, and
// `membership` true when anything a layout reads differs.
export function diffEntries(before, after) {
  const a = new Map((before || []).map((e) => [e.uid, e]));
  const b = new Map((after || []).map((e) => [e.uid, e]));
  const added = [];
  const removed = [];
  const changed = [];
  for (const uid of b.keys()) if (!a.has(uid)) added.push(uid);
  for (const uid of a.keys()) if (!b.has(uid)) removed.push(uid);
  for (const [uid, e] of b) {
    const was = a.get(uid);
    if (was && layoutKey(was) !== layoutKey(e)) changed.push(uid);
  }
  return { added, removed, changed, membership: Boolean(added.length || removed.length || changed.length) };
}

// ---- minis -----------------------------------------------------------------------------------------------------

// A small stable hash of a mini, so a view skips redrawing a tile whose thumbnail did not change.
export function miniStamp(mini) {
  if (!mini) return null;
  const text = JSON.stringify([mini.count, mini.aspect, mini.rects, mini.edges]);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

const containerTypeOf = (kid) => readPlexus(kid?.[":block/props"])?.type;
const isContainerKid = (kid) => CONTAINER_TYPES.has(containerTypeOf(kid)) || isContainerString(kid?.[":block/string"]);

// A top-level item that is a section: plexus type section, or a heading block with no layout (buildBoard reads a heading
// block with children as a section; Top has no grandchildren, so every layout-less heading is asked).
function isSectionKid(kid) {
  const plexus = readPlexus(kid?.[":block/props"]);
  if (plexus) return plexus.type === "section";
  return (kid?.[":block/heading"] || 0) > 0;
}

// What Read 2 Members must ask for one board after its Top: section uids in outline order, the Connections container.
export function membersPlan(top) {
  const kids = kidsOf(top);
  const sections = [];
  let connections = null;
  let items = 0;
  for (const kid of kids) {
    const uid = str(kid[":block/uid"]);
    if (!uid) continue;
    const type = containerTypeOf(kid);
    if (type === "edges") { if (!connections) connections = uid; continue; }
    if (isContainerKid(kid)) continue;
    items += 1;
    if (isSectionKid(kid)) sections.push(uid);
  }
  return { sections, connections, items };
}

// R7 A2: the tile's card count, by the Delete dialog's rule (board-counts.js): nested boards and sections are not cards,
// a section's cards count. `trees` holds each top-level section's children as the count read returned them (two levels
// with strings, a third with uids only); below the top, a child without children has none.
export function cardsFromTop(top, trees = null) {
  const got = trees instanceof Map ? trees : new Map(Object.entries(trees || {}));
  const topKids = new Set(kidsOf(top));
  return countCards([...topKids], (c) => {
    if (topKids.has(c)) {
      const kids = got.get(str(c?.[":block/uid"]));
      return Array.isArray(kids) ? kids : null;
    }
    return listOf(c?.[":block/children"]).filter(isObject);
  });
}

// The top-level children whose cards the count read has to fetch: sections, and headings whose children Top did not read.
export function sectionsToCount(top) {
  return kidsOf(top).filter((k) => itemKind(k, null) === "section").map((k) => str(k[":block/uid"])).filter(Boolean);
}

// Number of top-level items: every direct child that is not a container (Connections, snapshots, regions, trails, picture).
export function topCount(top) {
  return membersPlan(top).items;
}

// Block-ref targets placed as cards on a board (Top + already-pulled section Members, skipping Connections and other
// containers). Pure: zero extra Roam reads. Used by the board finder (S3) to nest cross-page board shortcuts.
export function boardRefsFromTop(top, members = null) {
  if (!isObject(top)) return [];
  const selfUid = str(top[":block/uid"]);
  const extra = members instanceof Map ? members : new Map(Object.entries(members || {}));
  const out = [];
  const seen = new Set();
  const collect = (node) => {
    const s = str(node?.[":block/string"]);
    if (!s) return;
    const cls = classifyString(s);
    const uid = cls.kind === "block" && cls.refUid ? cls.refUid : (parseBoardRef(s)?.uid || "");
    if (!uid || uid === selfUid || seen.has(uid)) return;
    seen.add(uid);
    out.push(uid);
  };
  for (const kid of kidsOf(top)) {
    if (isContainerKid(kid)) continue;
    collect(kid);
    const sectionKids = extra.get(kid[":block/uid"]);
    if (Array.isArray(sectionKids) && sectionKids.length) {
      const sorted = sectionKids
        .map((c, i) => ({ c, i }))
        .sort((a, b) => (a.c?.[":block/order"] ?? a.i) - (b.c?.[":block/order"] ?? b.i) || a.i - b.i)
        .map(({ c }) => c)
        .filter(isObject);
      for (const mk of sorted) if (!isContainerKid(mk)) collect(mk);
    }
  }
  return out;
}

// The board's mini from Top and (when read) Members: Top's children with each member list attached as children.
export function miniFromTop(top, members = null) {
  if (!isObject(top)) return null;
  const extra = members instanceof Map ? members : new Map(Object.entries(members || {}));
  const content = kidsOf(top).map((kid) => {
    const out = {};
    for (const key of Object.keys(kid)) if (key !== ":block/children") out[key] = kid[key];
    const got = extra.get(kid[":block/uid"]);
    if (Array.isArray(got) && got.length) out[":block/children"] = got;
    return out;
  });
  return boardPreview(
    { uid: top[":block/uid"], string: str(top[":block/string"]), content },
    { max: MINI_MAX_RECTS, maxEdges: MINI_MAX_EDGES, aspect: ATLAS_ASPECT },
  );
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// A native diagram's mini from readNative's nodes and edges, framed like boardPreview: groups draw as sections first.
export function miniFromNative(native, { max = MINI_MAX_RECTS, maxEdges = MINI_MAX_EDGES, aspect = ATLAS_ASPECT, pad = 0.12 } = {}) {
  const empty = { count: 0, aspect: 1.6, rects: [], edges: [], bounds: null, empty: true };
  const nodes = Array.isArray(native?.nodes) ? native.nodes : [];
  if (!nodes.length) return empty;
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const abs = new Map();
  const absOf = (n, seen = new Set()) => {
    if (abs.has(n.key)) return abs.get(n.key);
    let p = { x: Number(n.x) || 0, y: Number(n.y) || 0 };
    const parent = !n.absolute && n.parentNode ? byKey.get(n.parentNode) : null;
    if (parent && !seen.has(n.key)) {
      seen.add(n.key);
      const pa = absOf(parent, seen);
      p = { x: pa.x + p.x, y: pa.y + p.y };
    }
    abs.set(n.key, p);
    return p;
  };
  const world = new Map();
  for (const n of nodes) {
    const size = n.type === "group" ? DEFAULT_SIZES.section : DEFAULT_SIZES.card;
    const a = absOf(n);
    world.set(n.key, { x: a.x, y: a.y, w: Number.isFinite(n.w) && n.w > 0 ? n.w : size.w, h: Number.isFinite(n.h) && n.h > 0 ? n.h : size.h });
  }
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const r of world.values()) {
    x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h);
  }
  const bounds = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  const bw = bounds.w || 1;
  const bh = bounds.h || 1;
  let w = Math.max(bw, PREVIEW_MIN.w);
  let h = Math.max(bh, PREVIEW_MIN.h);
  const p = Math.max(FIT_PAD, pad * Math.max(bw, bh));
  const cx = bounds.x + bounds.w / 2;
  const cy = bounds.y + bounds.h / 2;
  w += 2 * p;
  h += 2 * p;
  const target = Number.isFinite(aspect) && aspect > 0 ? aspect : clamp(w / h, 0.25, 4);
  if (w / h < target) w = h * target;
  else h = w / target;
  const fx = cx - w / 2;
  const fy = cy - h / 2;
  const ordered = [...nodes.filter((n) => n.type === "group"), ...nodes.filter((n) => n.type !== "group")];
  const rects = [];
  for (const n of ordered) {
    if (rects.length >= max) break;
    const r = world.get(n.key);
    const section = n.type === "group";
    rects.push({
      x: (r.x - fx) / w, y: (r.y - fy) / h, w: r.w / w, h: r.h / h,
      type: section ? "section" : "card",
      kind: section ? "section" : "note",
      color: n.style?.color,
      title: firstLine(str(n.title)).slice(0, PREVIEW_TITLE),
    });
  }
  const edges = [];
  for (const e of Array.isArray(native?.edges) ? native.edges : []) {
    if (edges.length >= maxEdges) break;
    const a = world.get(e.from);
    const b = world.get(e.to);
    if (!a || !b) continue;
    edges.push({
      x1: (a.x + a.w / 2 - fx) / w, y1: (a.y + a.h / 2 - fy) / h,
      x2: (b.x + b.w / 2 - fx) / w, y2: (b.y + b.h / 2 - fy) / h,
    });
  }
  return { count: nodes.length, aspect: target, rects, edges, bounds, empty: false };
}

// The name a tile shows: delegates to crumbBoardName (the one naming function shared with crumbs, finder and Atlas).
export function displayName(entry) {
  const named = crumbBoardName({ title: str(entry?.title), rawTitle: str(entry?.title), mini: entry?.mini || null });
  if (named.placeholder && named.title === UNTITLED_BOARD) return UNTITLED;
  return named.title;
}

// True when displayName is not the board's own title (the view dims it).
export function isDimName(entry) {
  return crumbBoardName({ title: str(entry?.title), rawTitle: str(entry?.title), mini: entry?.mini || null }).placeholder;
}

// ---- time-budget loop ------------------------------------------------------------------------------------------

// Runs queued reads from the idle timer, one call at a time, and yields when budgetMs have passed since the slice began.
// `next()` returns the next read (a function) or null when there is none. Nothing runs and nothing is scheduled while
// next() has nothing. onSlice(sliceResult) runs after each slice. A job marked `solo` (one Roam query that cannot be
// split, or a chunk with its own 8 ms deadline) gets a slice to itself: the slice ends before it when other reads ran,
// and right after it. `next.peekSolo()`, when given, says whether the next job is one.
export function createBudgetLoop({ idle, now, next, onSlice, budgetMs = SLICE_MS }) {
  let pending = null;
  let disposed = false;
  let running = false;
  const cancelPending = () => {
    const p = pending;
    pending = null;
    if (typeof p === "function") { try { p(); } catch { /* cancelled */ } }
  };
  const run = (deadline) => {
    pending = null;
    if (disposed) return;
    running = true;
    const start = now();
    let ran = 0;
    // A real idle period shorter than the budget ends the slice sooner (one read always runs).
    let budget = budgetMs;
    if (typeof deadline?.timeRemaining === "function") {
      let left = budgetMs;
      try { left = Number(deadline.timeRemaining()); } catch { left = budgetMs; }
      if (Number.isFinite(left)) budget = Math.max(0, Math.min(budgetMs, left));
    }
    try {
      for (;;) {
        if (ran > 0 && next.peekSolo?.()) break;
        const job = next();
        if (!job) break;
        ran += 1;
        try { job(); } catch { /* a failed read leaves that board as it was */ }
        if (job.solo || now() - start >= budget) break;
      }
    } finally {
      running = false;
    }
    try { onSlice?.({ ran, ms: now() - start }); } catch { /* subscriber */ }
    if (!disposed) kick();
  };
  // F1a-5: what is waiting for the timer is scheduled again (the idle choice may differ now); a running slice kicks
  // the next one itself.
  function hurry() {
    if (disposed || running || !pending) return;
    cancelPending();
    kick();
  }
  function kick() {
    if (disposed || pending || running) return;
    if (!next.peek()) return;
    // An idle that runs at once (tests) has already cleared `pending` by the time it returns: keep what it left.
    const mark = {};
    pending = mark;
    const cancel = idle(run);
    if (pending === mark) pending = cancel ?? mark;
  }
  return {
    kick,
    hurry,
    busy: () => Boolean(pending) || running,
    dispose() {
      disposed = true;
      cancelPending();
    },
  };
}

// ---- the index -------------------------------------------------------------------------------------------------

const flagOn = (flags, name) => {
  let bag = flags;
  if (typeof flags === "function") { try { bag = flags(); } catch { bag = null; } }
  return !(isObject(bag) && bag[name] === false);
};

// Default idle timer: requestIdleCallback when there is one, else a zero timeout. Returns a cancel function.
function defaultIdle(fn) {
  const g = globalThis;
  if (typeof g.requestIdleCallback === "function") {
    const id = g.requestIdleCallback((d) => fn(d), { timeout: 1000 });
    return () => g.cancelIdleCallback?.(id);
  }
  const id = g.setTimeout(fn, 0);
  return () => g.clearTimeout(id);
}

// P2-2 (flag atlasBudget): the index's slices run in the shared background budget, so none starts while a gesture, a
// zoom animation or typing holds it (a bare requestIdleCallback with a timeout fires after a second whatever the page
// is doing, and its pulls landed in the middle of a zoom burst). The budget's own starvation rule still lets the first
// build finish on a page that never idles. `budget` is injected by tests.
// F1a-5: only the background work (prewarm, reconcile scan, a refresh nobody waits on) goes through the budget. Reads
// the user waits for (an ensureMinis batch at the front, `refresh({ urgent: true })` while the Atlas is open) use the
// old idle callback. A budget job still waiting after ATLAS_STARVE_MS falls back to it too. `later(fn, ms)` returns a
// cancel function (tests inject it).
const defaultLater = (fn, ms) => {
  const id = setTimeout(fn, ms);
  try { id?.unref?.(); } catch { /* browser timer */ }
  return () => clearTimeout(id);
};
export function createAtlasIndex({ host, known = () => [], timers = null, flags = null, now = () => Date.now(), budget = null, later = defaultLater } = {}) {
  const budgetIdle = (fn) => {
    let done = false;
    let fallback = null;
    let stopStarve = null;
    const once = (d) => {
      if (done) return;
      done = true;
      stopStarve?.();
      fn(d);
    };
    const cancelBudget = (budget || sharedBgBudget()).idle(once, { label: "atlas-index", timeout: 1500 });
    if (!done) {
      stopStarve = later(() => {
        stopStarve = null;
        if (done) return;
        try { cancelBudget?.(); } catch { /* gone */ }
        fallback = defaultIdle(once);
      }, ATLAS_STARVE_MS);
    }
    return () => {
      done = true;
      try { cancelBudget?.(); } catch { /* gone */ }
      stopStarve?.();
      fallback?.();
    };
  };
  const budgetOn = () => typeof timers?.idle !== "function" && flagOn(flags, "atlasBudget");
  const bgIdle = typeof timers?.idle === "function" ? (fn) => timers.idle(fn) : (fn) => (budgetOn() ? budgetIdle(fn) : defaultIdle(fn));
  // The loop's slices: the old idle callback while a batch the user waits for is first in line.
  let loopInBudget = false;
  const loopIdle = (fn) => {
    loopInBudget = false;
    if (!budgetOn()) return bgIdle(fn);
    if (batches.length && batches[0].front === true) return defaultIdle(fn);
    loopInBudget = true;
    return budgetIdle(fn);
  };
  const idle = loopIdle;
  // Read 1 waits for the next task (spec 2: nothing is read inside the click).
  const task = typeof timers?.task === "function" ? (fn) => timers.task(fn) : bgIdle;
  let list = [];
  let byUid = new Map();
  let ver = 0;
  let disposed = false;
  let membershipStale = true;
  let prewarmed = false;
  let prewarming = false;
  let refreshing = null;
  let refreshCancel = null;
  let scanned = null; // uids from the one reconciliation scan, kept for the session
  let scanning = false;
  let scanAfter = false; // the scan waits until the prewarm's thumbnail reads are done
  const listeners = new Set();
  // Per board: where its Read 2 stands. { top, plan, next, members: Map, budget, native, stale }
  const reads = new Map();
  // Requests in priority order: the latest ensureMinis first, the prewarm last. Each is a list of uids.
  let batches = [];
  let pendingMinis = new Set();
  // Names (levels spec section 3): the tree, the titles made in this session, and the read in flight, if any:
  // { phase: "query" | "build" | "exists", steps, changed, resolve, promise }.
  const names = createNameTree();
  let created = new Set();
  let namesJob = null;
  let namesAt = null; // when the last names query ran
  let namesStale = false; // touchNames(): the next read skips the 10 s rule

  const emit = (change) => {
    for (const fn of [...listeners]) {
      try { fn(change); } catch { /* one listener does not stop the others */ }
    }
  };
  const publish = (next) => {
    list = next;
    byUid = new Map(next.map((e) => [e.uid, e]));
    ver += 1;
  };
  const replaceEntry = (uid, patch) => {
    const was = byUid.get(uid);
    if (!was) return null;
    const e = { ...was, ...patch };
    publish(list.map((x) => (x.uid === uid ? e : x)));
    return e;
  };

  // ---- Read 2 ----
  const stateOf = (uid) => {
    let s = reads.get(uid);
    if (!s) { s = { top: null, plan: null, next: 0, members: new Map(), budget: 0, native: false, needNative: false, connDone: false, done: false, counts: null, countNext: 0, trees: new Map(), attrKids: null, attrNext: 0, attrMembers: new Map() }; reads.set(uid, s); }
    return s;
  };
  const needsRead = (uid) => {
    const e = byUid.get(uid);
    if (!e) return false;
    const s = reads.get(uid);
    return !(s && s.done) || e.miniState !== "full" || countPending(s);
  };
  // R7 A2: the sections still to count (their own read, not the thumbnail's Members, which stops at 60 and at 120 rects).
  const countPending = (s) => Boolean(s?.counts && s.countNext < s.counts.length);
  // The card count once every section is counted; nothing (the tile keeps its last count) while some are not.
  const cardsPatch = (s) => (s.top && s.counts && !countPending(s) ? { cards: cardsFromTop(s.top, s.trees) } : {});
  // The next single read for one board, or null when it is complete. Each read is one host call.
  const jobFor = (uid, phase) => {
    const e = byUid.get(uid);
    if (!e) return null;
    const s = stateOf(uid);
    if (phase === "count") return s.top && !s.needNative && countPending(s) ? () => readCounts(uid) : null;
    if (s.done) return null;
    if (!s.top) {
      if (phase !== "top") return null;
      return () => readTop(uid);
    }
    if (s.needNative) return phase === "top" ? () => readNativeOf(uid) : null;
    if (phase === "top") return null;
    if (s.native) return null;
    const plan = s.plan;
    if (plan && s.next < plan.sections.length && s.budget < MINI_MAX_RECTS) {
      return () => readMembers(uid);
    }
    if (plan?.connections && !s.connDone) return () => readConnections(uid);
    if (s.attrKids && s.attrNext < s.attrKids.length) return () => readAttrValues(uid);
    s.done = true;
    return null;
  };
  // Top alone is the whole thumbnail: no section and no Connections, or Top already fills the 120 rects (then arrows
  // between section members could not draw anyway, so Members is skipped, Connections too).
  const topIsFull = (plan, attrCount = 0) => ((!plan.sections.length && !plan.connections) || plan.items >= MINI_MAX_RECTS) && attrCount === 0;
  const finishMini = (uid, mini, miniState, extra = {}) => {
    const e = byUid.get(uid);
    if (!e) return;
    replaceEntry(uid, { mini, miniState, stamp: miniStamp(mini), gone: false, ...extra });
    pendingMinis.add(uid);
  };
  const readTop = (uid) => {
    const s = stateOf(uid);
    const e = byUid.get(uid);
    let top = null;
    try { top = host.pullBoardTop(uid); } catch { top = null; }
    if (!top) {
      s.done = true;
      s.top = { ":block/uid": uid };
      // R6 N1-e: the block is not there any more (deleted since the list was read): its tile says so.
      finishMini(uid, null, "full", { cards: 0, refs: [], gone: true });
      return;
    }
    s.top = top;
    const topKids = kidsOf(top);
    s.attrKids = bareAttrUids(topKids);
    s.attrNext = 0;
    s.attrMembers = new Map();
    s.counts = sectionsToCount(top);
    s.countNext = 0;
    s.trees = new Map();
    const plan = membersPlan(top);
    s.plan = plan;
    s.budget = plan.items;
    let kind = e.kind;
    if (e.kind !== "plexus") {
      const plexus = readPlexus(top[":block/props"]);
      if (plexus?.v === SCHEMA_VERSION) kind = "plexus";
      else if (storedLayoutIn(topKids)) kind = "native";
      else {
        // Roam's own shapes decide native or empty: one more read, its own step.
        s.needNative = true;
        return;
      }
    }
    const full = topIsFull(plan, s.attrKids.length);
    if (full) s.done = true;
    const tags = tagsFromBoard(str(top[":block/string"]) || e.string, topKids, s.attrMembers);
    finishMini(uid, miniFromTop(top, s.members), full ? "full" : "top", { kind, ...cardsPatch(s), refs: boardRefsFromTop(top, s.members), tags });
  };
  const readNativeOf = (uid) => {
    const s = stateOf(uid);
    s.needNative = false;
    let native = null;
    try { native = readNative(host, uid); } catch { native = null; }
    const refs = boardRefsFromTop(s.top, s.members);
    const e = byUid.get(uid);
    const tags = tagsFromBoard(str(s.top?.[":block/string"]) || e?.string, kidsOf(s.top), s.attrMembers);
    if (native && native.nodes.length) {
      s.native = true;
      s.done = true;
      finishMini(uid, miniFromNative(native), "full", { kind: "native", ...cardsPatch(s), refs, tags });
      return;
    }
    const plan = s.plan;
    const full = topIsFull(plan, s.attrKids?.length || 0);
    if (full) s.done = true;
    finishMini(uid, miniFromTop(s.top, s.members), full ? "full" : "top", { kind: "empty", ...cardsPatch(s), refs, tags });
  };
  const rebuild = (uid) => {
    const s = stateOf(uid);
    const complete = jobFor(uid, "members") === null;
    const e = byUid.get(uid);
    const tags = tagsFromBoard(str(s.top?.[":block/string"]) || e?.string, kidsOf(s.top), s.attrMembers);
    finishMini(uid, miniFromTop(s.top, s.members), complete ? "full" : "top", { ...cardsPatch(s), refs: boardRefsFromTop(s.top, s.members), tags });
  };
  const readAttrValues = (uid) => {
    const s = stateOf(uid);
    const batch = s.attrKids.slice(s.attrNext, s.attrNext + MEMBERS_PER_READ);
    s.attrNext += batch.length;
    let rows = [];
    try { rows = host.pullBoardMembers(batch) || []; } catch { rows = []; }
    for (const row of rows) {
      const id = str(row?.[":block/uid"]);
      if (!id) continue;
      s.attrMembers.set(id, Array.isArray(row[":block/children"]) ? row[":block/children"] : []);
    }
    rebuild(uid);
  };
  const readMembers = (uid) => {
    const s = stateOf(uid);
    const batch = [];
    let budget = s.budget;
    while (s.next < s.plan.sections.length && batch.length < MEMBERS_PER_READ && budget < MINI_MAX_RECTS) {
      batch.push(s.plan.sections[s.next]);
      s.next += 1;
      budget += 1; // each asked section counts once until its members are known
    }
    const rows = host.pullBoardMembers(batch) || [];
    for (const row of rows) {
      const id = str(row?.[":block/uid"]);
      if (!id) continue;
      const kids = Array.isArray(row[":block/children"]) ? row[":block/children"] : [];
      s.members.set(id, kids);
      s.budget += kids.length;
    }
    rebuild(uid);
  };
  // R7 A2: one count read, up to six sections at a time; the last one sets the tile's card count.
  const readCounts = (uid) => {
    const s = stateOf(uid);
    const batch = s.counts.slice(s.countNext, s.countNext + MEMBERS_PER_READ);
    s.countNext += batch.length;
    let rows = [];
    try { rows = listOf(host.pullBoardSections?.(batch)); } catch { rows = []; }
    for (const row of rows) {
      const id = str(row?.[":block/uid"]);
      if (id) s.trees.set(id, listOf(row[":block/children"]).filter(isObject));
    }
    for (const id of batch) if (!s.trees.has(id)) s.trees.set(id, []);
    if (countPending(s) || !byUid.has(uid)) return;
    replaceEntry(uid, cardsPatch(s));
    pendingMinis.add(uid);
  };
  const readConnections = (uid) => {
    const s = stateOf(uid);
    s.connDone = true;
    const rows = host.pullBoardMembers([s.plan.connections], { limit: CONNECTIONS_LIMIT }) || [];
    for (const row of rows) {
      const id = str(row?.[":block/uid"]);
      if (id) s.members.set(id, Array.isArray(row[":block/children"]) ? row[":block/children"] : []);
    }
    rebuild(uid);
  };

  // ---- names ----
  // Spec section 3: a diagram's page is a known page. Only titles the tree does not already answer true for, so a key is
  // never kept for a title the loaded names list (a forced re-read that changes nothing stays no change). True when an
  // answer changed. The membership event that publishes the entries covers it: the view lays out again on either.
  const diagramPagesKnown = (entries) => {
    const mark = new Set();
    for (const e of entries) if (e?.pageTitle && names.has(e.pageTitle) !== true) mark.add(e.pageTitle);
    return mark.size ? names.setKnown([...mark], []) : false;
  };
  // Top-level names to check with pagesExist: the first parts of namespaced diagram pages and of titles made here that
  // are not themselves a diagram's page. Diagram pages are known pages (again after a load, which drops the facts about
  // titles with "/"). A failed check marks nothing missing.
  const checkTopNames = () => {
    const pages = new Set();
    for (const e of list) if (e.pageTitle) pages.add(e.pageTitle);
    const ask = new Set();
    for (const t of [...pages, ...created]) {
      const parts = splitTitle(t);
      if (parts.length >= 2 && !pages.has(parts[0])) ask.add(parts[0]);
    }
    const plain = [...pages].filter((t) => !t.includes("/"));
    let found = [];
    let failed = false;
    if (ask.size) {
      if (typeof host.pagesExist !== "function") failed = true;
      else {
        try { found = listOf(host.pagesExist([...ask])); } catch { failed = true; }
      }
    }
    const have = new Set(found);
    const top = names.setKnown([...plain, ...found], failed ? [] : [...ask].filter((t) => !have.has(t)));
    return diagramPagesKnown(list) || top;
  };
  const finishNames = () => {
    const n = namesJob;
    namesJob = null;
    if (!n) return;
    if (n.changed && !disposed) emit({ names: true });
    n.resolve(n.changed);
  };
  // The next names read: the query alone, then the build in chunks of SLICE_MS, then the existence check. Each is solo.
  const namesStep = () => {
    const n = namesJob;
    if (!n || disposed) return null;
    let job;
    if (n.phase === "query") {
      job = () => {
        namesAt = now();
        namesStale = false;
        let titles = [];
        try { titles = listOf(host.listNamespaceTitles()); } catch { titles = []; }
        n.steps = names.loadSteps(titles);
        n.phase = "build";
      };
    } else if (n.phase === "build") {
      job = () => {
        const start = now();
        if (!n.steps.step(() => now() - start >= ATLAS_SLICE_MS)) return;
        if (n.steps.changed()) n.changed = true;
        n.phase = "exists";
      };
    } else {
      job = () => {
        try { if (checkTopNames()) n.changed = true; } finally { finishNames(); }
      };
    }
    job.solo = true;
    return job;
  };
  const readNames = ({ force = false } = {}) => {
    if (disposed || typeof host?.listNamespaceTitles !== "function") return Promise.resolve(false);
    if (namesJob) return namesJob.promise;
    if (!force && !namesStale && namesAt !== null && now() - namesAt < NAMES_EVERY_MS) return Promise.resolve(false);
    let resolve = null;
    const promise = new Promise((r) => { resolve = r; });
    namesJob = { phase: "query", steps: null, changed: false, resolve, promise };
    peeked = null;
    loop.kick();
    return promise;
  };

  // The next read: the names read when one is queued, else for the first batch with work, a Top for its first board
  // without one, else that batch's next Members read. Finished batches drop off.
  const pick = () => {
    const nj = namesStep();
    if (nj) return nj;
    while (batches.length) {
      const batch = batches[0];
      for (const uid of batch) {
        const job = jobFor(uid, "top");
        if (job) return job;
      }
      for (const uid of batch) {
        const job = jobFor(uid, "count");
        if (job) return job;
      }
      for (const uid of batch) {
        const job = jobFor(uid, "members");
        if (job) return job;
      }
      batches.shift();
    }
    return null;
  };
  let peeked = null;
  const next = () => {
    const job = peeked ?? pick();
    peeked = null;
    return job;
  };
  next.peek = () => {
    if (!peeked) peeked = pick();
    return Boolean(peeked);
  };
  next.peekSolo = () => next.peek() && peeked.solo === true;
  const loop = createBudgetLoop({
    idle,
    now,
    budgetMs: ATLAS_SLICE_MS,
    next,
    onSlice: () => {
      if (scanAfter && !next.peek()) {
        scanAfter = false;
        scanOnce();
      }
      if (!pendingMinis.size) return;
      const minis = [...pendingMinis];
      pendingMinis = new Set();
      emit({ membership: false, minis });
    },
  });

  // R8 M1-a: what a recount read changed, at once (its own budget slice has ended by then).
  const flushMinis = () => {
    if (!pendingMinis.size || disposed) return;
    const minis = [...pendingMinis];
    pendingMinis = new Set();
    emit({ membership: false, minis });
  };
  // R8 M1-a: a board block under this board (top level or in a section) that the index does not hold, or holds under
  // another board: made or moved there since the last membership read. Each uid asks once.
  const askedBoards = new Set();
  const unknownBoardIn = (s) => {
    const seen = [];
    const walk = (kids, depth) => {
      for (const k of listOf(kids)) {
        if (!isObject(k)) continue;
        if (itemKind(k, null) === "board") { seen.push(str(k[":block/uid"])); continue; }
        if (depth < 3) walk(k[":block/children"], depth + 1);
      }
    };
    walk(kidsOf(s.top), 3);
    for (const kids of s.trees.values()) walk(kids, 1);
    const own = str(s.top?.[":block/uid"]);
    let unknown = false;
    for (const id of seen) {
      if (!id || askedBoards.has(id)) continue;
      const e = byUid.get(id);
      if (e && e.parent === own) continue;
      askedBoards.add(id);
      unknown = true;
    }
    return unknown;
  };

  const queue = (uids, { front }) => {
    const want = [];
    const seen = new Set();
    for (const uid of uids || []) {
      if (typeof uid !== "string" || seen.has(uid) || !byUid.has(uid)) continue;
      seen.add(uid);
      if (needsRead(uid)) want.push(uid);
    }
    if (!want.length) return;
    peeked = null;
    if (front) {
      want.front = true;
      batches.unshift(want);
      // F1a-5: a slice already waiting in the budget is asked for again from the old idle callback.
      if (loopInBudget) loop.hurry();
    } else batches.push(want);
    loop.kick();
  };

  // ---- Read 1 ----
  const readMembership = () => {
    const rows = listOf(host.listDiagramBlocks?.());
    const have = new Set();
    for (const row of rows) {
      const uid = str(row?.[":block/uid"]);
      if (uid) have.add(uid);
    }
    let extra = [];
    try { extra = listOf(known?.()); } catch { extra = []; }
    const wanted = [];
    const seen = new Set();
    for (const uid of [...extra, ...(scanned || [])]) {
      if (typeof uid !== "string" || !uid || have.has(uid) || seen.has(uid)) continue;
      seen.add(uid);
      wanted.push(uid);
    }
    const more = wanted.length ? listOf(host.pullDiagramRows?.(wanted)) : [];
    return [...rows, ...more];
  };
  const applyMembership = () => {
    const nextList = entriesFromRows(readMembership(), { prev: byUid });
    membershipStale = false;
    for (const uid of [...reads.keys()]) if (!nextList.some((e) => e.uid === uid)) reads.delete(uid);
    const diff = diffEntries(list, nextList);
    // A board whose kind moved between v2 and not v2, or that was edited, gained or lost a nested board, or was
    // restored since, reads its thumbnail again. Only marked stale here: the next ensureMinis reads it. A kind that
    // came from the old read (empty, native) falls back to roam until that read decides again.
    for (const e of nextList) {
      const was = byUid.get(e.uid);
      if (!was) continue;
      const moved = (was.kind === "plexus") !== (e.kind === "plexus");
      // R7 A4: or its page took a write since: a child typed, moved or deleted under it stamps only the page.
      const paged = e.pageStamp != null && was.pageStamp !== e.pageStamp;
      if (moved || paged || was.edited !== e.edited || was.boards !== e.boards || was.restored !== e.restored) {
        reads.delete(e.uid);
        e.miniState = e.mini ? "top" : "none";
        if (!moved && (e.kind === "empty" || e.kind === "native")) e.kind = "roam";
      }
    }
    const same = !diff.membership && nextList.length === list.length
      && nextList.every((e, i) => list[i].uid === e.uid && list[i].miniState === e.miniState && list[i].string === e.string);
    if (same) return false;
    publish(nextList);
    diagramPagesKnown(nextList);
    emit({ membership: true, minis: [] });
    return true;
  };

  // F1a-5: `urgent` (the Atlas is open and waits for it): with atlasBudget on the read runs from the old idle callback,
  // and a refresh already waiting in the budget is moved there.
  let refreshRun = null;
  let refreshSlot = null; // cancel of the scheduled run
  let refreshInBudget = false;
  const refresh = (opts) => {
    if (disposed) return Promise.resolve();
    const fast = opts?.urgent === true && budgetOn() && typeof timers?.task !== "function";
    if (refreshing) {
      if (fast && refreshInBudget && refreshRun) {
        const slot = refreshSlot;
        if (typeof slot === "function") { try { slot(); } catch { /* gone */ } }
        refreshInBudget = false;
        refreshSlot = defaultIdle(refreshRun);
      }
      return refreshing;
    }
    refreshing = new Promise((resolve) => {
      const run = () => {
        refreshCancel = null;
        refreshRun = null;
        refreshSlot = null;
        try { if (!disposed) applyMembership(); } catch { /* the index stays as it was */ }
        refreshing = null;
        // Names come in later idle slices, never in this task (at most one read in NAMES_EVERY_MS).
        if (!disposed) void readNames();
        resolve();
      };
      refreshRun = run;
      refreshInBudget = !fast && budgetOn() && typeof timers?.task !== "function";
      refreshSlot = fast ? defaultIdle(run) : task(run);
      refreshCancel = () => {
        const slot = refreshSlot;
        if (typeof slot === "function") { try { slot(); } catch { /* gone */ } }
        refreshRun = null;
        refreshSlot = null;
        refreshing = null;
        resolve();
      };
    });
    return refreshing;
  };

  const scanOnce = async () => {
    if (scanned || scanning || typeof host.scanDiagramUids !== "function") return;
    scanning = true;
    let uids = [];
    try { uids = listOf(await host.scanDiagramUids()); } catch { uids = []; }
    scanning = false;
    if (disposed) return;
    scanned = uids.filter((u) => typeof u === "string" && u);
    if (scanned.some((u) => !byUid.has(u))) await refresh();
    if (!disposed) queue(list.map((e) => e.uid), { front: false });
  };

  return {
    entries: () => list,
    get: (uid) => byUid.get(uid) ?? null,
    version: () => ver,
    subscribe(fn) {
      if (typeof fn !== "function") return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    // Idle prewarm: Read 1, Top for every board, then Members, then one reconciliation scan. Idempotent; a later call
    // after touchAll reads membership again.
    prewarm() {
      if (disposed || prewarming || !flagOn(flags, "atlasPrewarm")) return;
      if (prewarmed && !membershipStale) return;
      prewarming = true;
      refresh().then(() => {
        prewarming = false;
        if (disposed) return;
        prewarmed = true;
        scanAfter = true;
        queue(list.map((e) => e.uid), { front: false });
        if (!loop.busy()) {
          scanAfter = false;
          scanOnce();
        }
      });
    },
    refresh,
    ensureMinis(uids) {
      if (disposed) return;
      queue(uids, { front: true });
    },
    touch(uid) {
      if (!byUid.has(uid)) return;
      reads.delete(uid);
      const e = byUid.get(uid);
      if (e.miniState === "full") replaceEntry(uid, { miniState: e.mini ? "top" : "none" });
    },
    touchAll() {
      membershipStale = true;
    },
    // R8 M1-a: each page's edit stamp now (time:nonce), one host read; Map pageUid -> stamp. Empty when the host has no read.
    pageStamps(pageUids) {
      const out = new Map();
      if (disposed || typeof host?.pullPageStamps !== "function") return out;
      let rows = [];
      try { rows = listOf(host.pullPageStamps(listOf(pageUids))); } catch { rows = []; }
      for (const row of rows) {
        const uid = str(row?.[":block/uid"]);
        const stamp = uid ? pageStamp(row) : null;
        if (stamp) out.set(uid, stamp);
      }
      return out;
    },
    // R8 M1-a: count one drawn board again while the map stays open. Returns step(): one host read per call, true when
    // done. The tile keeps its thumbnail (the old section members stay until theirs are read) and its count until the
    // new count is whole, so only the text changes. A board no longer there takes the gone path of readTop; a board
    // inside it that the index does not hold yet asks for one membership read.
    recount(uid) {
      if (disposed || !byUid.has(uid)) return null;
      const old = reads.get(uid);
      reads.delete(uid);
      const s = stateOf(uid);
      if (old?.members?.size) s.members = new Map(old.members);
      return () => {
        if (disposed || !byUid.has(uid) || reads.get(uid) !== s) return true;
        const job = jobFor(uid, "top") || jobFor(uid, "count") || jobFor(uid, "members");
        if (job) {
          try { job(); } catch { /* the tile stays as it was */ }
          flushMinis();
          return false;
        }
        if (s.top && byUid.has(uid) && unknownBoardIn(s)) void refresh();
        flushMinis();
        return true;
      };
    },
    // Fix R3 (live L1, N5): a board renamed from its crumb, or the Undo of that rename. Only that entry's title
    // changes, at once, so the finder and the Atlas drop the old name without a read.
    applyTitle(uid, title) {
      const e = byUid.get(uid);
      if (!e || typeof title !== "string" || e.title === title) return;
      replaceEntry(uid, { title });
      emit({ membership: true, minis: [] });
    },
    // HEP-16: update one board's tags/string in memory right after an inline Edit tags save (zero extra reads).
    applyTags(uid, { string = null, tags = null } = {}) {
      const e = byUid.get(uid);
      if (!e) return;
      const nextString = typeof string === "string" ? string : e.string;
      const s = reads.get(uid);
      const nextTags = Array.isArray(tags)
        ? tags.slice()
        : tagsFromBoard(nextString, s?.top ? kidsOf(s.top) : null, s?.attrMembers || null);
      const nextTitle = typeof string === "string" ? atlasTitle(nextString) : e.title;
      replaceEntry(uid, { string: nextString, title: nextTitle, tags: nextTags });
      emit({ membership: true, minis: [] });
    },
    // L2B-5: add or update a session-created or mounted board directly from in-memory mount data (zero Roam queries).
    upsertBoard(info = {}) {
      if (disposed || !isObject(info)) return false;
      const uid = str(info.uid);
      if (!uid) return false;
      const rawTitle = typeof info.title === "string"
        ? info.title.trim()
        : (typeof info.string === "string" ? atlasTitle(info.string) : "");
      const cleanTitle = isUntitledBoard(rawTitle) ? "" : rawTitle;
      const existing = byUid.get(uid);
      if (existing) {
        const patch = {};
        if (typeof info.string === "string" && info.string && info.string !== existing.string) {
          patch.string = info.string;
          if (!Array.isArray(info.tags)) patch.tags = tagsFromBoard(info.string);
        }
        if (Array.isArray(info.tags)) patch.tags = info.tags.slice();
        if ((typeof info.title === "string" || typeof info.string === "string") && cleanTitle !== existing.title) patch.title = cleanTitle;
        if (!existing.pageUid && str(info.pageUid)) patch.pageUid = str(info.pageUid);
        if (!existing.pageTitle && str(info.pageTitle)) patch.pageTitle = str(info.pageTitle);
        const nextDay = str(info.day) || dayOf(patch.pageUid || existing.pageUid, num(info.logId));
        if (!existing.day && nextDay) patch.day = nextDay;
        if (Number.isFinite(info.cards) && info.cards !== existing.cards) patch.cards = info.cards;
        if (info.mini && !existing.mini) {
          patch.mini = info.mini;
          patch.miniState = "top";
          patch.stamp = miniStamp(info.mini);
        }
        if (!Object.keys(patch).length) return false;
        replaceEntry(uid, patch);
        emit({ membership: true, minis: [] });
        return true;
      }
      const parentCand = str(info.parent) || (byUid.has(str(info.parentUid)) ? str(info.parentUid) : "");
      const parent = parentCand && parentCand !== uid ? parentCand : null;
      const parentEntry = parent ? byUid.get(parent) : null;
      const pageUid = str(info.pageUid) || parentEntry?.pageUid || "";
      const pageTitle = str(info.pageTitle) || parentEntry?.pageTitle || "";
      const day = str(info.day) || parentEntry?.day || dayOf(pageUid, num(info.logId));
      const ancestors = Array.isArray(info.ancestors)
        ? info.ancestors.filter((a) => typeof a === "string" && a && a !== uid)
        : (parentEntry ? [...parentEntry.ancestors, parent] : (parent ? [parent] : []));
      const rootUid = str(info.root) || parentEntry?.root || parent || null;
      const order = num(info.order) ?? Number.MAX_SAFE_INTEGER;
      const orderPath = Array.isArray(info.orderPath) && info.orderPath.length
        ? info.orderPath.slice()
        : (parentEntry ? [...parentEntry.orderPath, order] : [order]);
      const entry = {
        uid,
        string: str(info.string),
        title: cleanTitle,
        kind: typeof info.kind === "string" && info.kind ? info.kind : "plexus",
        restored: info.restored === true,
        follow: Boolean(info.follow),
        pageUid,
        pageTitle,
        day,
        parentUid: str(info.parentUid) || parent || pageUid,
        order,
        ancestors,
        orderPath,
        parent,
        root: rootUid,
        created: num(info.created) ?? now(),
        edited: num(info.edited) ?? now(),
        mini: info.mini || null,
        miniState: info.mini ? "top" : "none",
        stamp: info.mini ? miniStamp(info.mini) : null,
        cards: Number.isFinite(info.cards) ? info.cards : null,
        boards: Number.isFinite(info.boards) ? info.boards : 0,
        refs: Array.isArray(info.refs) ? info.refs : null,
        tags: Array.isArray(info.tags) ? info.tags.slice() : tagsFromBoard(str(info.string)),
      };
      let nextList = [...list, entry];
      if (parent && byUid.has(parent)) {
        const count = nextList.filter((e) => e.parent === parent).length;
        nextList = nextList.map((e) => (e.uid === parent && e.boards !== count ? { ...e, boards: count } : e));
      }
      publish(nextList);
      diagramPagesKnown(nextList);
      emit({ membership: true, minis: [] });
      return true;
    },
    // Patch one entry after a move or its Undo. `patch` carries parentUid and order and, when the caller knows them,
    // pageUid, pageTitle, ancestors and orderPath (Undo passes the exact fields it saved). What is missing is derived
    // from the new parent. The moved board and every board inside it get new ancestors, page, day, parent and root.
    applyMove(uid, patch = {}) {
      const moved = byUid.get(uid);
      if (!moved || !isObject(patch)) return;
      const parentUid = str(patch.parentUid) || moved.parentUid;
      const order = Number.isFinite(patch.order) ? patch.order : Number.MAX_SAFE_INTEGER;
      let ancestors;
      let orderPath;
      let pageUid;
      let pageTitle;
      const onPage = (str(patch.pageUid) && patch.pageUid === parentUid) || list.some((e) => e.pageUid === parentUid);
      const via = !onPage && !byUid.has(parentUid) ? list.find((e) => e.ancestors.includes(parentUid)) : null;
      if (Array.isArray(patch.ancestors) && Array.isArray(patch.orderPath)) {
        ancestors = patch.ancestors.slice();
        orderPath = patch.orderPath.slice();
        pageUid = str(patch.pageUid) || moved.pageUid;
        pageTitle = str(patch.pageTitle) || list.find((e) => e.pageUid === pageUid)?.pageTitle || moved.pageTitle;
      } else if (byUid.has(parentUid)) {
        const p = byUid.get(parentUid);
        ancestors = [...p.ancestors, parentUid];
        orderPath = [...p.orderPath, order];
        pageUid = p.pageUid;
        pageTitle = p.pageTitle;
      } else if (onPage) {
        ancestors = [];
        orderPath = [order];
        pageUid = parentUid;
        pageTitle = str(patch.pageTitle) || list.find((e) => e.pageUid === parentUid)?.pageTitle || "";
      } else if (via) {
        const at = via.ancestors.indexOf(parentUid);
        ancestors = via.ancestors.slice(0, at + 1);
        orderPath = [...via.orderPath.slice(0, at + 1), order];
        pageUid = via.pageUid;
        pageTitle = via.pageTitle;
      } else {
        ancestors = [parentUid];
        orderPath = [0, order];
        pageUid = str(patch.pageUid) || moved.pageUid;
        pageTitle = str(patch.pageTitle) || moved.pageTitle;
      }
      const diagrams = new Set(list.map((e) => e.uid));
      for (const e of list) { if (e.parent) diagrams.add(e.parent); if (e.root) diagrams.add(e.root); }
      const relink = (e, anc, path, page, title) => {
        const ds = anc.filter((a) => diagrams.has(a));
        return {
          ...e,
          ancestors: anc,
          orderPath: path,
          pageUid: page,
          pageTitle: title,
          day: page === e.pageUid ? e.day : dayOf(page, null),
          parent: ds.length ? ds[ds.length - 1] : null,
          root: ds.length ? ds[0] : null,
        };
      };
      const movedNext = { ...relink(moved, ancestors, orderPath, pageUid, pageTitle), parentUid, order };
      const updated = new Map([[uid, movedNext]]);
      for (const e of list) {
        if (e.uid === uid) continue;
        const at = e.ancestors.indexOf(uid);
        if (at < 0) continue;
        const tail = e.ancestors.slice(at + 1);
        const tailOrders = e.orderPath.slice(at + 1);
        updated.set(e.uid, relink(e, [...ancestors, uid, ...tail], [...orderPath, ...tailOrders], pageUid, pageTitle));
      }
      let nextList = list.map((e) => updated.get(e.uid) ?? e);
      const counts = new Map();
      for (const e of nextList) if (e.parent) counts.set(e.parent, (counts.get(e.parent) || 0) + 1);
      nextList = nextList.map((e) => ((counts.get(e.uid) || 0) === e.boards ? e : { ...e, boards: counts.get(e.uid) || 0 }));
      publish(nextList);
      diagramPagesKnown(nextList);
      emit({ membership: true, minis: [] });
    },
    // A move stamped a target (kind "plexus"), or its Undo took the stamp off: the entry's kind and restored follow at
    // once, so the tile menu is right before any later refresh. Only kind and restored are patched.
    applyKind(uid, fields = {}) {
      const e = byUid.get(uid);
      if (!e || !isObject(fields)) return;
      const patch = {};
      if (typeof fields.kind === "string" && fields.kind !== e.kind) patch.kind = fields.kind;
      if (typeof fields.restored === "boolean" && fields.restored !== e.restored) patch.restored = fields.restored;
      if (!Object.keys(patch).length) return;
      replaceEntry(uid, patch);
      emit({ membership: true, minis: [] });
    },
    // R7 A1-a: boards deleted from their tile (the board and every board inside it) leave at once, without a read; the
    // boards that held them count one fewer. A later refresh reads membership as usual.
    removeBoards(uids) {
      const gone = new Set((Array.isArray(uids) ? uids : [uids]).filter((u) => typeof u === "string" && u));
      if (!gone.size || !list.some((e) => gone.has(e.uid))) return false;
      for (const uid of gone) reads.delete(uid);
      let nextList = list.filter((e) => !gone.has(e.uid));
      const counts = new Map();
      for (const e of nextList) if (e.parent) counts.set(e.parent, (counts.get(e.parent) || 0) + 1);
      nextList = nextList.map((e) => ((counts.get(e.uid) || 0) === e.boards ? e : { ...e, boards: counts.get(e.uid) || 0 }));
      publish(nextList);
      diagramPagesKnown(nextList);
      emit({ membership: true, minis: [] });
      return true;
    },
    // ---- names (levels spec section 3) ----
    names: () => names,
    readNames,
    touchNames() {
      namesStale = true;
    },
    // A page the Atlas made: in the tree at once (no read) and in created(). A new Set when it changes.
    noteCreated(title) {
      if (disposed || typeof title !== "string" || !title) return false;
      const added = names.add(title);
      const fresh = !created.has(title);
      if (fresh) created = new Set([...created, title]);
      if (added || fresh) emit({ names: true });
      return added || fresh;
    },
    // What a caller found out about one page: true from currentPage or a check, false when it is gone. An existing page
    // is a fact the next names load replaces (it can be deleted or renamed); only pages made here stay added.
    noteKnown(title, exists) {
      if (disposed || typeof title !== "string" || !title) return false;
      const changedNow = exists ? names.note(title) : names.forget(title);
      if (changedNow) emit({ names: true });
      return changedNow;
    },
    created: () => created,
    // Test and debug view of the work still queued.
    pendingReads: () => batches.reduce((n, b) => n + b.length, 0),
    dispose() {
      if (disposed) return;
      disposed = true;
      loop.dispose();
      refreshCancel?.();
      listeners.clear();
      reads.clear();
      batches = [];
      pendingMinis = new Set();
      const n = namesJob;
      namesJob = null;
      n?.resolve(false);
    },
  };
}
