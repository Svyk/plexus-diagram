// API-C. The boards list without the whole-graph scan: one index per loaded extension, checked by one cheap read per
// call. Pure; the host hands in the reads. No watches, timers or observers: nothing runs while nobody asks.
import { countCards, itemKind } from "./board-counts.js";
import { parseBoardTitle, plainKeys } from "./schema.js";

// Same pattern the host's datalog read hands to re-pattern: anchored, case-sensitive, no space trim.
export const BOARD_STRING_RE = /^\{\{(\[\[)?diagram/;
// A diagram block that does not ref the "diagram" page (`{{diagram}}`, `{{diagram ((uid))}}`) is found only by a
// string scan. An off-thread scan is asked for when the last one is this old, a main-thread one past the second age.
export const BOARDS_RESCAN_MS = 60000;
export const BOARDS_SYNC_RESCAN_MS = 600000;
// boardsWith answers kept, least recently used first out.
export const BOARDS_WITH_MAX = 64;
// API-D: the stored list of diagram blocks that do not ref the "diagram" page holds at most this many uids.
export const BARE_STORE_MAX = 500;

const SKIP_TYPES = new Set(["edges", "snapshots", "regions", "picture", "sheets"]);

// One listBoards row from the board's BOARD_META pull. null when the block is not an enhanced (plexus.v 2) board.
export function boardListRow({ uid, string, pageTitle, pageUid }, res) {
  const props = res?.[":block/props"];
  if (!props || typeof props !== "object" || plainKeys(props)?.plexus?.v !== 2) return null;
  const kids = Array.isArray(res[":block/children"]) ? res[":block/children"] : [];
  const count = kids.filter((k) => {
    const kp = k?.[":block/props"];
    const type = kp && typeof kp === "object" ? plainKeys(kp)?.plexus?.type : "";
    return !SKIP_TYPES.has(type);
  }).length;
  let boards = 0;
  for (const k of kids) if (itemKind(k, null) === "board") boards += 1;
  // Top-level children were pulled (none means none); their children's were not.
  const top = new Set(kids);
  const cards = countCards(kids, (k) => (Array.isArray(k?.[":block/children"]) ? k[":block/children"] : top.has(k) ? [] : null));
  const edited = res[":edit/time"];
  return {
    uid,
    title: parseBoardTitle(string) || "Untitled board",
    pageTitle,
    pageUid,
    count,
    cards,
    boards,
    edited: Number.isFinite(edited) ? edited : null,
  };
}

export function compareBoardRows(a, b) {
  return String(a.pageTitle).localeCompare(String(b.pageTitle)) || a.title.localeCompare(b.title);
}

// A check row: the diagram block's uid, string and edit time, and its page's uid, title and write stamp. Every
// write under a page moves that page's :page/edit-time and :page/edit-nonce (both pages for a move between two).
export function checkRowOf(node) {
  if (!node || typeof node !== "object") return null;
  const uid = node[":block/uid"];
  if (typeof uid !== "string" || !uid) return null;
  const page = node[":block/page"];
  return {
    uid,
    string: typeof node[":block/string"] === "string" ? node[":block/string"] : "",
    edited: node[":edit/time"] ?? null,
    pageUid: typeof page?.[":block/uid"] === "string" ? page[":block/uid"] : null,
    pageTitle: page?.[":node/title"],
    pageTime: page?.[":page/edit-time"] ?? null,
    pageNonce: page?.[":page/edit-nonce"] ?? null,
  };
}

// The check row as one string: equal strings mean nothing the boards list prints moved.
export const checkSig = (c) => `${c.string}\n${c.edited}\n${c.pageUid}\n${c.pageTitle}\n${c.pageTime}\n${c.pageNonce}`;
const copyRow = (row) => ({ ...row });

// reads: refRows() check rows of the blocks that ref "diagram"; rowsOf(uids) check rows of those uids (a deleted
// one is missing; null or a throw when the read failed); meta(check) the board's listBoards row, null when not a board, undefined when the read failed;
// scanNow() uids of every diagram string (main thread); lastScan() {at, uids} of the newest off-thread scan, or null;
// scanAsync() starts one; canScanAsync() true when that scan runs off the main thread.
// API-D: metaMany(cands) the rows of several at once (same answers as meta each); stored() {at, uids} of the list kept
// from an earlier load, or null; store(uids | null, at) keeps it (null: drop it); later(fn) runs fn once, in a later
// quiet idle task, and returns cancel().
export function createBoardsIndex({ reads, now = Date.now, rescanMs = BOARDS_RESCAN_MS, syncRescanMs = BOARDS_SYNC_RESCAN_MS } = {}) {
  const entries = new Map(); // uid -> { sig, row }; sig null after a failed read, so the next call reads it again
  const extra = new Set(); // diagram uids found by a scan or written here; checked by uid each call
  let scanAt = null;
  let sorted = null;
  let dropped = false;
  // Raised whenever the set of boards or their pages changes; boardsWith keeps an answer only while it is unchanged.
  let version = 0;
  let setKey = null;
  // API-D: the stored list (read once per index), a scan not yet written back, and the one correcting scan.
  let storedKey;
  let storedRead = null;
  let unsaved = false;
  // True while scanAt is the load time of a stored list: any later scan replaces it, even one stamped the same ms.
  let fromStore = false;
  let cancels = [];

  const mergeScan = (uids, at, fromScan = true) => {
    for (const uid of Array.isArray(uids) ? uids : []) if (typeof uid === "string" && uid) extra.add(uid);
    scanAt = at;
    fromStore = !fromScan;
    if (fromScan) unsaved = true;
  };
  const later = (fn) => {
    const run = () => { if (!dropped) fn(); };
    let cancel = null;
    try { cancel = reads.later ? reads.later(run) : ((id) => () => clearTimeout(id))(setTimeout(run, 0)); } catch { cancel = null; }
    if (typeof cancel === "function") cancels.push(cancel);
  };
  const readStored = () => {
    let s = null;
    try { s = reads.stored?.() ?? null; } catch { s = null; }
    const ok = s && Number.isFinite(s.at) && Array.isArray(s.uids) && s.uids.length <= BARE_STORE_MAX
      && s.uids.every((u) => typeof u === "string" && u);
    storedKey = ok ? [...s.uids].sort().join(",") : null;
    storedRead = ok ? { at: s.at, size: s.uids.length } : null;
    return ok ? s : null;
  };
  // One scan after the first call that used a stored list: off the main thread where the graph allows (its result
  // joins the next call), else the main-thread scan, in a later quiet idle task.
  // Its result joins the index in a later idle task (one check), so a caller's next answer has it.
  const settle = () => later(() => { try { check(); } catch { /* the next call checks */ } });
  const correct = () => later(() => {
    if (reads.canScanAsync?.()) {
      let run = null;
      try { run = reads.scanAsync(); } catch { run = null; }
      if (typeof run?.then === "function") run.then(settle, () => {});
      return;
    }
    let uids = null;
    try { uids = reads.scanNow(); } catch { uids = null; }
    if (Array.isArray(uids)) { mergeScan(uids, now()); settle(); }
  });

  const scanStep = () => {
    const t = now();
    let latest = null;
    try { latest = reads.lastScan?.() ?? null; } catch { latest = null; }
    if (storedKey === undefined) {
      const s = readStored();
      // A stored list stands in for the first scan; one scan corrects it later.
      if (s && !latest && scanAt == null) { mergeScan(s.uids, t, false); correct(); }
    }
    if (latest && Number.isFinite(latest.at) && (scanAt == null || latest.at > scanAt || (fromStore && latest.at >= scanAt))) mergeScan(latest.uids, latest.at);
    // No scan yet: the main-thread read the index replaces, once, so the first answer is exact.
    if (scanAt == null) { mergeScan(reads.scanNow(), t); return; }
    const age = t - scanAt;
    if (age >= syncRescanMs) mergeScan(reads.scanNow(), t);
    else if (age >= rescanMs && reads.canScanAsync?.()) {
      try { reads.scanAsync(); } catch { /* the next call asks again */ }
    }
  };

  const check = () => {
    scanStep();
    let changed = false;
    const refs = (reads.refRows() || []).filter(Boolean);
    const live = new Set(refs.map((row) => row.uid));
    const ext = [...extra].filter((uid) => !live.has(uid));
    let got = [];
    if (ext.length) {
      try { got = reads.rowsOf(ext); } catch { got = null; }
    }
    const extRows = Array.isArray(got) ? got.filter(Boolean) : [];
    if (Array.isArray(got)) {
      const found = new Set(extRows.map((row) => row.uid));
      for (const uid of ext) if (!found.has(uid)) extra.delete(uid);
    } else {
      // A failed read keeps those boards as they were; they stay in extra, so the next call reads them again.
      for (const uid of ext) live.add(uid);
    }
    for (const row of extRows) live.add(row.uid);
    const todo = [];
    for (const cand of [...refs, ...extRows]) {
      if (!BOARD_STRING_RE.test(cand.string) || typeof cand.pageUid !== "string" || typeof cand.pageTitle !== "string") {
        extra.delete(cand.uid);
        if (entries.delete(cand.uid)) changed = true;
        continue;
      }
      const sig = checkSig(cand);
      const had = entries.get(cand.uid);
      if (had && had.sig === sig) continue;
      todo.push([cand, sig]);
    }
    // API-D: several rows to read go through metaMany (props first, the deep read only for boards).
    let many = null;
    if (todo.length > 1 && reads.metaMany) {
      try { many = reads.metaMany(todo.map(([cand]) => cand)); } catch { many = null; }
    }
    todo.forEach(([cand, sig], i) => {
      const row = Array.isArray(many) ? many[i] : reads.meta(cand);
      entries.set(cand.uid, row === undefined ? { sig: null, row: null } : { sig, row });
      changed = true;
    });
    for (const uid of [...entries.keys()]) {
      if (live.has(uid)) continue;
      entries.delete(uid);
      changed = true;
    }
    if (changed || !sorted) {
      const rows = [];
      for (const e of entries.values()) if (e.row) rows.push(e.row);
      // Ties (same page, same title) go by uid: Datascript's set order was the only order before.
      sorted = rows.sort((a, b) => compareBoardRows(a, b) || (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0));
      const key = sorted.map((row) => `${row.uid}\n${row.pageUid}`).join("\n");
      if (key !== setKey) { setKey = key; version += 1; }
    }
    // API-D: after a scan, the checked diagram blocks that do not ref the page are kept for the next load, once per
    // scan and only when they differ from what is stored; the write waits for a quiet idle task.
    if (unsaved && Array.isArray(got)) {
      unsaved = false;
      const refUids = new Set(refs.map((row) => row.uid));
      const bare = [...extra].filter((uid) => !refUids.has(uid)).sort();
      const key = bare.length > BARE_STORE_MAX ? null : bare.join(",");
      if (key !== storedKey) {
        storedKey = key;
        const at = scanAt;
        later(() => { try { reads.store?.(key === null ? null : bare, at); } catch { /* storage is a cache only */ } });
      }
    }
    return sorted;
  };

  return {
    list({ limit = 200 } = {}) {
      if (dropped) return [];
      return check().slice(0, limit).map(copyRow);
    },
    // Page uids that hold an enhanced board, every board counted (no limit).
    pages() {
      if (dropped) return new Set();
      return new Set(check().map((row) => row.pageUid));
    },
    // A diagram block written here that may not ref the "diagram" page: checked by uid from the next call on.
    note(uid) {
      if (typeof uid === "string" && uid) extra.add(uid);
    },
    // The board-set version as of the last call; reads nothing.
    version: () => version,
    size: () => entries.size,
    extras: () => extra.size,
    // API-D: { at, size } of the stored list this index read (null when there was none), for the live checks.
    stored: () => storedRead,
    drop() {
      dropped = true;
      entries.clear();
      extra.clear();
      sorted = null;
      setKey = null;
      scanAt = null;
      for (const cancel of cancels) { try { cancel(); } catch { /* already ran */ } }
      cancels = [];
    },
  };
}

// boardsWith answers by target uid, each with the signature of what refers to the target. Least recently used out.
// API-D item 6: an answer made at or before `since` is a miss (get's third argument; set's fourth is when it was made).
export function createTargetCache(max = BOARDS_WITH_MAX) {
  const map = new Map();
  return {
    get(uid, sig, since = -Infinity) {
      const hit = map.get(uid);
      if (!hit || hit.sig !== sig || !(hit.at > since)) return undefined;
      map.delete(uid);
      map.set(uid, hit);
      return hit.value;
    },
    set(uid, sig, value, at = 0) {
      map.delete(uid);
      map.set(uid, { sig, value, at });
      while (map.size > max) map.delete(map.keys().next().value);
    },
    size: () => map.size,
    clear: () => map.clear(),
  };
}

// The blocks that refer to a target, as a short signature (count and two 32-bit hashes) and the set of their pages.
// Every write under a page moves its stamp, so a referrer made, deleted, edited or moved onto or off a board changes it.
export function targetRefsOf(node) {
  const refs = node && typeof node === "object" ? node[":block/_refs"] : null;
  const list = Array.isArray(refs) ? refs : refs && typeof refs.length === "number" ? Array.from(refs) : [];
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  let n = 0;
  const pages = new Set();
  for (const r of list) {
    if (!r || typeof r !== "object") continue;
    const page = r[":block/page"];
    const pageUid = typeof page?.[":block/uid"] === "string" ? page[":block/uid"] : "";
    if (pageUid) pages.add(pageUid);
    const s = `${r[":block/uid"]}|${pageUid}|${page?.[":page/edit-time"]}|${page?.[":page/edit-nonce"]};`;
    for (let i = 0; i < s.length; i += 1) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = (Math.imul(h2, 33) + c) >>> 0;
    }
    n += 1;
  }
  return { sig: node ? `${n}:${h1}:${h2}` : "none", pages };
}

// A finished thumbnail per board, width and border colour, served while the board's stamp is unchanged. stamp(uid)
// is the board's check row as a string (null: draw, keep nothing); draw(uid, maxWidth) returns the promise the API
// returns. A promise that settles to nothing is not kept.
export function createThumbnailCache({ stamp, draw, stroke = () => "", max = 32 } = {}) {
  const cache = createTargetCache(max);
  return {
    get(uid, maxWidth) {
      let sig = null;
      try { sig = stamp(uid) ?? null; } catch { sig = null; }
      const key = `${uid}|${maxWidth}|${stroke()}`;
      if (sig) {
        const hit = cache.get(key, sig);
        if (hit) return hit;
      }
      const made = draw(uid, maxWidth);
      if (!sig || typeof made?.then !== "function") return made;
      cache.set(key, sig, made);
      made.then((value) => { if (!value && cache.get(key, sig) === made) cache.set(key, "", made); }, () => cache.set(key, "", made));
      return made;
    },
    size: () => cache.size(),
    clear: () => cache.clear(),
  };
}
