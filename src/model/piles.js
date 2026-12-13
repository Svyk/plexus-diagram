// Visual Thinking gaps 1 and 2: Sort into piles. Loose fragments (selected cards, the Following tray, journal days on
// the board, a page's linked references, or the last 7 daily pages) are grouped into piles by the [[pages]] and #tags
// they share, shown as ghost sections, and written only on Accept: one undo step, at most 45 writes. Grouping by
// meaning (Roam's semantic search) runs only when the user asks for it, on the leftovers.
// Pure except readDayFragments, which takes the host's pullMany and makes one read.

import { worldRects } from "./board.js";
import { isBoardLocked, isItemLocked } from "./lock.js";
import { dailyUid, stepDay, startOfDay } from "./journal.js";
import { pageTitleToDate } from "./resurface.js";
import { DEFAULT_SIZES, plainText } from "./schema.js";

export const PILE_WRITE_CAP = 45;
export const PILE_SEMANTIC_CAP = 20;
export const RECENT_DAYS = 7;
export const PILE_MAX = 12;
export const PILE_MIN = 2;
export const PILE_FRAGMENT_CAP = 80;
export const PILE_SOURCES = Object.freeze(["selection", "follow", "journal", "linked", "recent"]);
export const SOURCE_LABELS = Object.freeze({
  selection: "Selection",
  follow: "Following tray",
  journal: "Journal days on this board",
  linked: "Linked references",
  recent: "Recent fragments (7 days)",
});
export const UNGROUPED_TITLE = "Ungrouped";
export const MEANING_REASON = "Grouped by meaning";
export const DAY_PATTERN = "[:block/uid :node/title {(limit :block/children nil) [:block/uid :block/string :block/order]}]";

const PAD = 24;
const TITLE_BAND = 56;
const SLOT_GAP = 16;
const PILE_GAP = 80;
const SHELF_W = 2600;
const MAX_COLS = 3;
const SKIP_KEYS = new Set(["todo", "done", "embed", "query", "table", "diagram", "kanban", "pdf", "video", "youtube", "roam/render", "attr"]);

// ---------------------------------------------------------------- refs

function refKey(title) {
  return String(title ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

// The [[pages]] and #tags a block string names, once each, in text order. Macros ({{[[TODO]]}}, embeds, queries) and
// inline code are not links. Nested links count their outer title only.
export function refsInText(text) {
  let s = String(text ?? "");
  s = s.replace(/`{1,3}[^`]*`{1,3}/g, " ");
  s = s.replace(/\{\{[^{}]*(?:\{\{[^{}]*\}\}[^{}]*)*\}\}/g, " ");
  const out = [];
  const seen = new Set();
  const add = (title, tag) => {
    const clean = String(title ?? "").trim();
    const key = refKey(clean);
    if (!key || seen.has(key) || SKIP_KEYS.has(key) || key.startsWith("roam/")) return;
    seen.add(key);
    out.push({ key, title: clean, tag });
  };
  const re = /(#)?\[\[((?:[^[\]]|\[\[[^[\]]*\]\])+)\]\]|(?:^|[\s(,;:])#([\w\-/.]*[\w\-/])/g;
  let m;
  while ((m = re.exec(s))) {
    if (m[2] !== undefined) add(m[2], m[1] === "#");
    else if (m[3]) add(m[3], true);
  }
  return out;
}

// ---------------------------------------------------------------- candidates

// One fragment: { id, uid, refUid, string, text, refs, pageTitle, onBoard, cardUid? }. `string` is what a new card
// holds; an on-board fragment (cardUid) is moved, never copied.
export function makeCandidate({ uid = "", refUid = null, raw = "", title = "", pageTitle = "", onBoard = false, cardUid = null, kind = "block" } = {}) {
  const page = kind === "page" ? String(title || "").trim() : "";
  const id = cardUid || refUid || uid || (page ? `page:${refKey(page)}` : "");
  if (!id) return null;
  const rawText = page ? `[[${page}]]` : String(raw ?? "");
  const refs = refsInText(rawText);
  const text = page || plainText(rawText, 160) || rawText.trim().slice(0, 160);
  const string = page ? `[[${page}]]` : `((${refUid || uid}))`;
  const out = { id, uid: uid || refUid || "", refUid: refUid || null, string, text, refs, pageTitle: String(pageTitle || ""), onBoard: Boolean(onBoard) };
  if (cardUid) out.cardUid = cardUid;
  return out;
}

// What the board already shows, by target: block uid → card uid, page title key → card uid.
export function onBoardIndex(board) {
  const blocks = new Map();
  const pages = new Map();
  for (const it of board?.items?.values?.() || []) {
    if (it.type === "section") continue;
    const t = it.target;
    if (t?.kind === "page" && t.title) pages.set(refKey(t.title), it.uid);
    else if (t?.kind === "block" && t.uid) blocks.set(t.uid, it.uid);
    else blocks.set(it.uid, it.uid);
  }
  return { blocks, pages };
}

function dedupe(list, cap = PILE_FRAGMENT_CAP) {
  const out = [];
  const seen = new Set();
  for (const c of list) {
    if (!c || seen.has(c.id)) continue;
    seen.add(c.id);
    out.push(c);
    if (out.length >= cap) break;
  }
  return out;
}

// Selected cards (a selected section brings its cards). `resolve(uid)` reads a block ref card's text; sections and
// text labels are not fragments.
export function candidatesFromSelection(board, uids, { resolve = null, cap = PILE_FRAGMENT_CAP } = {}) {
  if (!board?.items || isBoardLocked(board)) return [];
  const out = [];
  const visit = (uid, depth) => {
    const it = board.items.get(uid);
    if (!it || depth > 32) return;
    if (it.type === "section") {
      for (const m of it.members || []) visit(m, depth + 1);
      return;
    }
    if (it.type === "text" || it.pinned || isItemLocked(it, board)) return;
    const t = it.target;
    if (t?.kind === "page" && t.title) {
      out.push(makeCandidate({ kind: "page", title: t.title, onBoard: true, cardUid: it.uid }));
      return;
    }
    let raw = it.string || "";
    if (t?.kind === "block" && t.uid && typeof resolve === "function") {
      let text = null;
      try { text = resolve(t.uid); } catch { text = null; }
      if (typeof text === "string") raw = text;
    }
    out.push(makeCandidate({ uid: it.uid, refUid: t?.kind === "block" ? t.uid : null, raw, onBoard: true, cardUid: it.uid }));
  };
  for (const uid of uids || []) visit(uid, 0);
  return dedupe(out, cap);
}

// Rows from the Following tray, linked references, journal days or the public API: { uid, kind?, title?, string?,
// text?, pageTitle?, crumb? }. Rows the board already shows are left out (they are not loose).
export function candidatesFromRows(rows, { board = null, strings = null, cap = PILE_FRAGMENT_CAP } = {}) {
  const index = board ? onBoardIndex(board) : null;
  const out = [];
  for (const row of rows || []) {
    if (!row) continue;
    if (row.kind === "page" && row.title) {
      if (index?.pages.has(refKey(row.title))) continue;
      out.push(makeCandidate({ kind: "page", title: row.title }));
      continue;
    }
    const uid = String(row.uid ?? "").trim();
    if (!uid || index?.blocks.has(uid)) continue;
    let raw = typeof row.string === "string" ? row.string : null;
    if (raw == null && strings?.get) raw = strings.get(uid);
    if (raw == null) raw = typeof row.text === "string" ? row.text : "";
    if (!String(raw).trim()) continue;
    out.push(makeCandidate({ uid, refUid: uid, raw, pageTitle: row.pageTitle || row.crumb || "" }));
  }
  return dedupe(out, cap);
}

// ---------------------------------------------------------------- journal days and recent fragments

// Day starts of the last `days` days, today last.
export function recentDayUids(now = Date.now(), days = RECENT_DAYS) {
  const today = startOfDay(now);
  const n = Math.max(1, Math.min(31, Math.floor(Number(days) || RECENT_DAYS)));
  return Array.from({ length: n }, (_, i) => dailyUid(stepDay(today, i - (n - 1))));
}

// Daily page uids of the journal page cards on the board, in board order.
export function journalDaysOnBoard(board) {
  const out = [];
  for (const it of board?.items?.values?.() || []) {
    const title = it?.target?.kind === "page" ? it.target.title : null;
    if (!title) continue;
    const at = pageTitleToDate(title);
    if (!at) continue;
    const uid = dailyUid(at);
    if (!out.includes(uid)) out.push(uid);
  }
  return out;
}

// Top-level blocks of pulled day pages (DAY_PATTERN) that are real text and not on the board: rows for
// candidatesFromRows. Newest day first; blocks in page order.
export function looseDayRows(pulled) {
  const days = (Array.isArray(pulled) ? pulled : []).filter((p) => p && typeof p === "object");
  const rows = [];
  for (const day of [...days].reverse()) {
    const title = typeof day[":node/title"] === "string" ? day[":node/title"] : "";
    const kids = Array.isArray(day[":block/children"]) ? [...day[":block/children"]] : [];
    kids.sort((a, b) => (a?.[":block/order"] ?? 0) - (b?.[":block/order"] ?? 0));
    for (const kid of kids) {
      const uid = kid?.[":block/uid"];
      const string = typeof kid?.[":block/string"] === "string" ? kid[":block/string"] : "";
      if (!uid || !string.trim()) continue;
      if (/^\s*\{\{(\[\[)?(diagram|roam\/render|query|embed)/i.test(string)) continue;
      if (!plainText(string, 40).trim() && !refsInText(string).length) continue;
      rows.push({ uid, string, pageTitle: title });
    }
  }
  return rows;
}

// One read for every day: host.pullMany(DAY_PATTERN, uids). A failed read is an empty list.
export function readDayFragments({ pullMany, uids, board = null, cap = PILE_FRAGMENT_CAP } = {}) {
  const list = Array.isArray(uids) ? uids.filter(Boolean) : [];
  if (!list.length || typeof pullMany !== "function") return [];
  let pulled = [];
  try { pulled = pullMany(DAY_PATTERN, list) || []; } catch { pulled = []; }
  return candidatesFromRows(looseDayRows(pulled), { board, cap });
}

// ---------------------------------------------------------------- grouping

function reasonFor(n, ref) {
  if (ref.tag) return `${n} tagged ${/\s/.test(ref.title) ? `#[[${ref.title}]]` : `#${ref.title}`}`;
  return `${n} mention [[${ref.title}]]`;
}

// Primary grouping, instant and deterministic: repeatedly take the link most unplaced fragments share (at least
// `min`), ties to pages over tags, then by title. A link every fragment shares (3 or more fragments) is trivial and
// skipped, as are `exclude` titles (the page whose linked references these are). The rest is ungrouped.
export function groupByLinks(cands, { min = PILE_MIN, max = PILE_MAX, exclude = [] } = {}) {
  const list = Array.isArray(cands) ? cands.filter(Boolean) : [];
  const skip = new Set((exclude || []).map(refKey));
  if (list.length >= 3) {
    const counts = new Map();
    for (const c of list) for (const r of c.refs || []) counts.set(r.key, (counts.get(r.key) || 0) + 1);
    for (const [key, n] of counts) if (n === list.length) skip.add(key);
  }
  const free = new Set(list.map((c) => c.id));
  const piles = [];
  while (piles.length < max && free.size >= min) {
    const counts = new Map();
    for (const c of list) {
      if (!free.has(c.id)) continue;
      for (const r of c.refs || []) {
        if (skip.has(r.key)) continue;
        const hit = counts.get(r.key);
        if (hit) hit.n += 1;
        else counts.set(r.key, { n: 1, ref: r });
      }
    }
    let best = null;
    for (const entry of counts.values()) {
      if (entry.n < min) continue;
      if (!best || entry.n > best.n
        || (entry.n === best.n && best.ref.tag && !entry.ref.tag)
        || (entry.n === best.n && best.ref.tag === entry.ref.tag && entry.ref.title.toLowerCase() < best.ref.title.toLowerCase())) best = entry;
    }
    if (!best) break;
    const members = list.filter((c) => free.has(c.id) && (c.refs || []).some((r) => r.key === best.ref.key)).map((c) => c.id);
    for (const id of members) free.delete(id);
    skip.add(best.ref.key);
    piles.push({ id: `links:${best.ref.key}`, kind: "links", key: best.ref.key, title: best.ref.title, reason: reasonFor(members.length, best.ref), members });
  }
  const ungrouped = list.filter((c) => free.has(c.id)).map((c) => c.id);
  return { piles, ungrouped };
}

function semanticHits(raw) {
  const out = new Set();
  for (const r of Array.isArray(raw) ? raw : []) {
    if (typeof r?.uid === "string") out.add(r.uid);
    for (const u of Array.isArray(r?.topUids) ? r.topUids : []) if (typeof u === "string") out.add(u);
  }
  return out;
}

// Secondary grouping, only on a click: each leftover (at most `cap`) asks `search(text)` (Roam's semantic search,
// rows { uid, topUids? }); two leftovers whose searches find each other share a pile. `isCancelled()` stops between
// queries. Returns { piles, ungrouped, queries, cancelled }.
export async function groupByMeaning(cands, leftovers, { search, cap = PILE_SEMANTIC_CAP, isCancelled = () => false, min = PILE_MIN } = {}) {
  const byId = new Map((cands || []).map((c) => [c.id, c]));
  const ids = (leftovers || []).filter((id) => byId.get(id)?.text);
  const asked = ids.slice(0, Math.max(0, Math.floor(Number(cap) || 0)));
  const keyTo = new Map();
  asked.forEach((id, i) => {
    const c = byId.get(id);
    for (const k of [c.refUid, c.uid, c.cardUid]) if (k) keyTo.set(k, i);
  });
  const parent = asked.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const union = (a, b) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb); };
  let queries = 0;
  let cancelled = false;
  if (typeof search === "function") {
    for (let i = 0; i < asked.length; i += 1) {
      if (isCancelled()) { cancelled = true; break; }
      let raw = [];
      try { raw = await search(byId.get(asked[i]).text.slice(0, 300)); } catch { raw = []; }
      queries += 1;
      for (const hit of semanticHits(raw)) {
        const j = keyTo.get(hit);
        if (j !== undefined && j !== i) union(i, j);
      }
    }
  }
  const groups = new Map();
  asked.forEach((id, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(id);
  });
  const piles = [];
  const grouped = new Set();
  for (const members of groups.values()) {
    if (members.length < min) continue;
    for (const id of members) grouped.add(id);
    const first = byId.get(members[0]);
    piles.push({ id: `meaning:${members[0]}`, kind: "meaning", title: plainText(first.text, 40) || "Related", reason: MEANING_REASON, members });
  }
  return { piles, ungrouped: (leftovers || []).filter((id) => !grouped.has(id)), queries, cancelled };
}

// ---------------------------------------------------------------- layout

function writesFor(member) {
  return member.cardUid ? 2 : 1;
}

// Ghost sections in free space right of the board's content, packed on shelves so none overlaps another or the
// board. Each pile: a title band, then its fragments in up to three columns. Writes: one per section plus one for
// its fit, one per new card, two per moved card (move + position). Piles are taken in order until the cap; a pile
// that does not fit whole keeps what fits (at least one fragment). `ungrouped` (ids) becomes an "Ungrouped" pile
// only with keepUngrouped.
export function planPiles(board, piles, cands, { rects = null, cap = PILE_WRITE_CAP, ungrouped = [], keepUngrouped = false, origin = null } = {}) {
  const byId = new Map((cands || []).map((c) => [c.id, c]));
  const r = rects || (board?.items ? worldRects(board) : new Map());
  const list = [...(piles || [])];
  if (keepUngrouped && ungrouped?.length) {
    list.push({ id: "ungrouped", kind: "ungrouped", title: UNGROUPED_TITLE, reason: `${ungrouped.length} share no link`, members: [...ungrouped] });
  }
  let x0 = 0;
  let y0 = 0;
  if (origin && Number.isFinite(origin.x) && Number.isFinite(origin.y)) {
    x0 = origin.x;
    y0 = origin.y;
  } else if (board?.items?.size) {
    let right = -Infinity;
    let top = Infinity;
    for (const uid of board.roots || []) {
      const rect = r.get(uid);
      if (!rect) continue;
      right = Math.max(right, rect.x + rect.w);
      top = Math.min(top, rect.y);
    }
    if (Number.isFinite(right)) { x0 = Math.round(right + PILE_GAP * 2); y0 = Math.round(top); }
  }
  const total = list.reduce((n, p) => n + (p.members?.length || 0), 0);
  let budget = Math.max(0, Math.floor(Number(cap) || 0));
  let writes = 0;
  let placed = 0;
  const ghosts = [];
  let shelfX = x0;
  let shelfY = y0;
  let shelfH = 0;
  for (const pile of list) {
    if (budget < 3) break;
    const members = [];
    let cost = 2;
    for (const id of pile.members || []) {
      const c = byId.get(id);
      if (!c) continue;
      const w = writesFor(c);
      if (cost + w > budget) break;
      cost += w;
      members.push(c);
    }
    if (!members.length) continue;
    budget -= cost;
    writes += cost;
    placed += members.length;
    const sizes = members.map((c) => {
      const rect = c.cardUid ? r.get(c.cardUid) : null;
      return { w: Math.round(rect?.w || DEFAULT_SIZES.card.w), h: Math.round(rect?.h || DEFAULT_SIZES.card.h) };
    });
    const cols = Math.min(MAX_COLS, members.length);
    const colW = Math.max(...sizes.map((s) => s.w));
    const rows = Math.ceil(members.length / cols);
    const rowH = [];
    for (let i = 0; i < rows; i += 1) rowH.push(Math.max(...sizes.slice(i * cols, i * cols + cols).map((s) => s.h)));
    const w = PAD * 2 + cols * colW + (cols - 1) * SLOT_GAP;
    const h = TITLE_BAND + rowH.reduce((a, b) => a + b, 0) + (rows - 1) * SLOT_GAP + PAD;
    if (shelfX > x0 && shelfX + w - x0 > SHELF_W) {
      shelfX = x0;
      shelfY += shelfH + PILE_GAP;
      shelfH = 0;
    }
    const rect = { x: shelfX, y: shelfY, w, h };
    const slots = members.map((c, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const y = rect.y + TITLE_BAND + rowH.slice(0, row).reduce((a, b) => a + b, 0) + row * SLOT_GAP;
      return { id: c.id, cardUid: c.cardUid || null, string: c.string, text: c.text, x: rect.x + PAD + col * (colW + SLOT_GAP), y, w: sizes[i].w, h: sizes[i].h };
    });
    ghosts.push({ id: pile.id, kind: pile.kind, title: pile.title, reason: pile.reason, rect, slots });
    shelfX += w + PILE_GAP;
    shelfH = Math.max(shelfH, h);
  }
  const dropped = Math.max(0, total - placed);
  const notice = dropped ? `Sorted ${placed} of ${total} (Roam undo holds 50 changes)` : "";
  return { ghosts, writes, placed, dropped, total, notice };
}

// ---------------------------------------------------------------- public API input and targets

function bareUid(s) {
  return String(s ?? "").trim().replace(/^\(\(/, "").replace(/\)\)$/, "").trim();
}

// sortIntoPiles input: an array of uids ("abc" or "((abc))"), an array of { uid, string|text }, or options
// { uids, fragments, source, days, title }. Returns { uids, rows, source, days, title }.
export function normalizePileRequest(input) {
  const out = { uids: [], rows: [], source: "", days: RECENT_DAYS, title: "" };
  const take = (list) => {
    for (const entry of Array.isArray(list) ? list : []) {
      if (typeof entry === "string") {
        const uid = bareUid(entry);
        if (uid && !out.uids.includes(uid)) out.uids.push(uid);
      } else if (entry && typeof entry === "object" && typeof entry.uid === "string") {
        const uid = bareUid(entry.uid);
        if (!uid) continue;
        const raw = typeof entry.string === "string" ? entry.string : typeof entry.text === "string" ? entry.text : null;
        if (raw != null) out.rows.push({ uid, string: raw, pageTitle: typeof entry.pageTitle === "string" ? entry.pageTitle : "" });
        else if (!out.uids.includes(uid)) out.uids.push(uid);
      }
    }
  };
  if (Array.isArray(input)) take(input);
  else if (input && typeof input === "object") {
    take(input.uids);
    take(input.fragments);
    if (PILE_SOURCES.includes(input.source)) out.source = input.source;
    if (Number.isFinite(input.days) && input.days > 0) out.days = Math.min(31, Math.floor(input.days));
    if (typeof input.title === "string") out.title = input.title.trim();
  } else if (typeof input === "string") take([input]);
  if (!out.source) out.source = out.uids.length || out.rows.length ? "api" : "recent";
  return out;
}

// Open board views register here so window.PlexusDiagram.sortIntoPiles can reach the one showing a board.
const targets = new Map();
const waiters = new Map();

export function registerPilesTarget(boardUid, handler) {
  if (!boardUid || typeof handler !== "function") return () => {};
  targets.set(boardUid, handler);
  const waiting = waiters.get(boardUid);
  if (waiting) {
    waiters.delete(boardUid);
    for (const resolve of waiting) resolve(handler);
  }
  return () => { if (targets.get(boardUid) === handler) targets.delete(boardUid); };
}

export function pilesTarget(boardUid) {
  return targets.get(boardUid) || null;
}

// The handler once a view of the board registers, or null after `timeoutMs`.
export function waitPilesTarget(boardUid, { timeoutMs = 8000, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (t) => clearTimeout(t) } = {}) {
  const now = targets.get(boardUid);
  if (now) return Promise.resolve(now);
  return new Promise((resolve) => {
    let timer = null;
    const done = (handler) => {
      if (timer != null) clearTimer(timer);
      resolve(handler || null);
    };
    const list = waiters.get(boardUid) || [];
    list.push(done);
    waiters.set(boardUid, list);
    timer = setTimer(() => {
      const still = waiters.get(boardUid);
      if (still) {
        const at = still.indexOf(done);
        if (at >= 0) still.splice(at, 1);
        if (!still.length) waiters.delete(boardUid);
      }
      resolve(null);
    }, timeoutMs);
  });
}
