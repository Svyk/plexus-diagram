// R7 L1-c: what a library card cell shows under its title. One unwatched pull per item, read after the list painted,
// in batches on the background budget (visible cells first), cached for the session by key. A new search drops the
// queue; nothing here runs on the typing path.

import { countCards } from "../model/board-counts.js";
import { highlightModel } from "../model/highlight.js";

export const PREVIEW_BATCH = 10;
export const PREVIEW_LINES = 4;
export const PREVIEW_MORE = 10;
export const LINES_CAP = 200;
// R7 L1-h: a line shows on one row of the cell (or four in a highlight quote), so each kept line stops here; a huge
// block is cut before the markup pass, so a 50,000-character block costs no more than a short one.
export const PREVIEW_LINE_MAX = 280;
const RAW_LINE_MAX = PREVIEW_LINE_MAX * 8;
const CACHE_MAX = 600;
// R7 L1-h: a cached preview stands this long, then the next ask reads it again (in the background batch). Roam stamps
// :edit/time only on the edited block, never on its page or parent, so an edit-time check would miss a changed line.
export const PREVIEW_MAX_AGE = 10000;

const PAGE_PATTERN = "[:block/uid :node/title :edit/time {(limit :block/children nil) [:block/uid :block/string :block/order]}]";
const BLOCK_PATTERN = "[:block/uid :block/string :block/props :edit/time {:block/page [:node/title :block/uid]} {(limit :block/children nil) [:block/uid :block/string :block/order]}]";
// R7 L1-h: strings, headings and one level more, so the board cell counts cards by the one rule (model/board-counts.js).
const BOARD_PATTERN = "[:block/uid :edit/time {:block/page [:node/title]} {(limit :block/children 1000) [:block/uid :block/props :block/string :block/heading {(limit :block/children nil) [:block/uid :block/props :block/string :block/heading]}]}]";

// Roam markup a reader does not want in a two-line preview. R7 L1-i: the line is the plain text the card would show:
// an alias shows its label, a page ref its title, a block ref its text when `refText(uid)` can give it (else a neutral
// mark), TODO and DONE a box, bold, italic, highlight and strike marks dropped, other macros dropped.
export const REF_MARK = "\u2197";
export function plainLine(text, refText = null) {
  let s = String(text ?? "")
    .replace(/\{\{\s*(?:\[\[)?(TODO|DONE)(?:\]\])?\s*\}\}/g, (m, w) => (w === "DONE" ? "\u2611 " : "\u2610 "));
  for (let i = 0; i < 3 && s.includes("{{"); i += 1) s = s.replace(/\{\{[^{}]*\}\}/g, " ");
  s = s
    .replace(/!\[([^[\]]*)\]\([^()]*\)/g, "$1")
    .replace(/\[([^[\]]*)\]\((?:\(\([^()]*\)\)|\[\[[^\]]*\]\]|[^()\s]*)\)/g, "$1")
    .replace(/\(\(([^()]*)\)\)/g, (m, uid) => {
      let got = null;
      try { got = typeof refText === "function" ? refText(uid) : null; } catch { got = null; }
      return typeof got === "string" && got ? got : REF_MARK;
    });
  return s
    .replace(/#?\[\[([^\]]*)\]\]/g, "$1")
    .replace(/^\s*[A-Za-z][\w /-]*::\s*/, "")
    .replace(/\*\*|__|\^\^|~~/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// R7 L1-i: after the raw cut, an opener left without its closer goes with what follows it, so no half markup shows.
function dropOpenTail(raw) {
  let s = raw;
  for (const [open, close] of [["{{", "}}"], ["((", "))"], ["[[", "]]"], ["](", ")"], ["[", "]"]]) {
    const i = s.lastIndexOf(open);
    if (i >= 0 && s.indexOf(close, i + open.length) < 0) s = s.slice(0, i);
  }
  return s;
}

// R7 L1-i: block refs in one preview read their text, up to REF_READS pulls; the rest show the mark.
const REF_READS = 20;
function refReader(host) {
  const seen = new Map();
  let left = REF_READS;
  return (uid) => {
    if (seen.has(uid)) return seen.get(uid);
    if (left <= 0 || typeof host?.pullEntity !== "function") return null;
    left -= 1;
    let text = null;
    try {
      const res = host.pullEntity("[:block/string]", uid);
      const raw = res?.[":block/string"];
      text = typeof raw === "string" ? plainLine(raw.slice(0, PREVIEW_LINE_MAX)).slice(0, 120) || null : null;
    } catch { text = null; }
    seen.set(uid, text);
    return text;
  };
}

// A card's place on its board from its plexus props, for the board cell's minimap. Keys come colon-prefixed from Roam.
function boxOf(props) {
  const p = props?.[":plexus"] || props?.plexus;
  if (!p || typeof p !== "object") return null;
  const num = (k) => Number(p[`:${k}`] ?? p[k]);
  const box = { x: num("x"), y: num("y"), w: num("w"), h: num("h") };
  return [box.x, box.y, box.w, box.h].every(Number.isFinite) && box.w > 0 && box.h > 0 ? box : null;
}

export function clipLine(raw, refText = null) {
  const full = String(raw ?? "");
  const text = plainLine(full.length > RAW_LINE_MAX ? dropOpenTail(full.slice(0, RAW_LINE_MAX)) : full, refText);
  return text.length > PREVIEW_LINE_MAX ? `${text.slice(0, PREVIEW_LINE_MAX).trimEnd()}…` : text;
}

const kidsOf = (node, refText = null) => (Array.isArray(node?.[":block/children"]) ? node[":block/children"] : [])
  .filter((k) => k && typeof k[":block/uid"] === "string")
  .sort((a, b) => (Number(a[":block/order"]) || 0) - (Number(b[":block/order"]) || 0))
  .map((k) => ({ uid: k[":block/uid"], text: clipLine(k[":block/string"], refText) }))
  .filter((k) => k.text)
  // R7 L1-f: Show more blocks unfolds ten at a time from this cached list; a huge page keeps its first LINES_CAP.
  .slice(0, LINES_CAP);

// key: "page:<title>" or "block:<uid>". Result: { lines: [{uid, text}], page, uid, edited, missing }.
export function readPreview(host, key) {
  const s = String(key || "");
  try {
    if (s.startsWith("page:")) {
      const res = host?.pullTitle?.(PAGE_PATTERN, s.slice(5));
      if (!res?.[":block/uid"]) return { lines: [], missing: true };
      return { uid: res[":block/uid"], page: res[":node/title"] || s.slice(5), edited: Number(res[":edit/time"]) || 0, lines: kidsOf(res, refReader(host)) };
    }
    if (s.startsWith("block:")) {
      const res = host?.pullEntity?.(BLOCK_PATTERN, s.slice(6));
      if (!res?.[":block/uid"]) return { lines: [], missing: true };
      const pageNode = Array.isArray(res[":block/page"]) ? res[":block/page"][0] : res[":block/page"];
      const refs = refReader(host);
      const own = clipLine(res[":block/string"], refs);
      let hl = null;
      try { hl = highlightModel({ props: res[":block/props"], string: res[":block/string"], pageTitle: pageNode?.[":node/title"] || "" }); } catch { hl = null; }
      return {
        ...(hl ? { hl: { color: hl.color, text: clipLine(hl.text, refs), page: hl.page } } : {}),
        uid: res[":block/uid"],
        page: pageNode?.[":node/title"] || "",
        edited: Number(res[":edit/time"]) || 0,
        text: own,
        lines: kidsOf(res, refs),
      };
    }
    if (s.startsWith("board:")) {
      const res = host?.pullEntity?.(BOARD_PATTERN, s.slice(6));
      if (!res?.[":block/uid"]) return { lines: [], missing: true };
      const pageNode = Array.isArray(res[":block/page"]) ? res[":block/page"][0] : res[":block/page"];
      const items = [];
      const kids = Array.isArray(res[":block/children"]) ? res[":block/children"] : [];
      for (const kid of kids) {
        const box = boxOf(kid?.[":block/props"]);
        if (box) items.push(box);
      }
      // Top-level children were pulled with their own children (none means none); deeper levels were not.
      const top = new Set(kids);
      const count = countCards(kids, (k) => (Array.isArray(k?.[":block/children"]) ? k[":block/children"] : top.has(k) ? [] : null));
      return { uid: res[":block/uid"], page: pageNode?.[":node/title"] || "", edited: Number(res[":edit/time"]) || 0, lines: [], items, count };
    }
  } catch { /* a failed pull reads as nothing */ }
  return { lines: [], missing: true };
}

// The library's preview reader. `budget` is the shared background budget (sharedBgBudget()); without it reads run on
// a zero-delay timer. request(key, cb, { front }) queues a key; cancel() drops the queue (a new search).
export function createLibraryPreview({ host, budget = null, later = (fn) => setTimeout(fn, 0), batch = PREVIEW_BATCH, now = () => Date.now(), maxAge = PREVIEW_MAX_AGE } = {}) {
  const cache = new Map();
  let queue = [];
  let armed = null;
  let gen = 0;
  const fresh = (key) => {
    const hit = cache.get(key);
    if (!hit) return null;
    if (now() - hit.at < maxAge) return hit.value;
    cache.delete(key);
    return null;
  };
  const remember = (key, value) => {
    cache.delete(key);
    cache.set(key, { value, at: now() });
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  };
  const run = () => {
    armed = null;
    const mine = gen;
    const take = queue.splice(0, Math.max(1, batch));
    for (const job of take) {
      if (mine !== gen) return;
      let value = fresh(job.key);
      if (!value) { value = readPreview(host, job.key); remember(job.key, value); }
      for (const cb of job.cbs) { try { cb(value); } catch { /* a cell went away */ } }
    }
    if (queue.length && mine === gen) arm();
  };
  const arm = () => {
    if (armed) return;
    if (budget && typeof budget.idle === "function") {
      let off = null;
      off = budget.idle(() => run(), { label: "library-preview", direct: true, view: true });
      armed = () => { try { off?.(); } catch { /* gone */ } };
    } else {
      const id = later(run);
      armed = () => { try { if (typeof id === "function") id(); else clearTimeout(id); } catch { /* stub */ } };
    }
  };
  return {
    peek: (key) => fresh(String(key || "")),
    request(key, cb, { front = false } = {}) {
      const k = String(key || "");
      if (!k) return;
      const hit = fresh(k);
      if (hit) { try { cb(hit); } catch { /* gone */ } return; }
      const had = queue.find((j) => j.key === k);
      if (had) {
        had.cbs.push(cb);
        if (front) { queue = [had, ...queue.filter((j) => j !== had)]; }
      } else if (front) queue.unshift({ key: k, cbs: [cb] });
      else queue.push({ key: k, cbs: [cb] });
      arm();
    },
    cancel() {
      gen += 1;
      queue = [];
      armed?.();
      armed = null;
    },
    pending: () => queue.length,
    clear() { cache.clear(); },
    // R8 LA-b: one key's read goes (a board was deleted or brought back), so the next ask reads it again.
    forget(key) { cache.delete(String(key || "")); },
  };
}
