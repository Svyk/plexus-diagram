// Visual Thinking Gap #4: whole-graph "What has been active" (30d / 90d) model for Plexus Atlas.
// Pure: no DOM, no Roam globals. Queries on demand ONLY when the user opens the Active region, never during
// initial Atlas open. Zero writes.
export const ACTIVE_DAYS_DEFAULT = 30;
export const ACTIVE_DAYS_OPTIONS = Object.freeze([30, 90]);
export const ACTIVE_MAX_PAGES = 60;
export const MS_PER_DAY = 86400000;

export const ACTIVE_MIN_W = 196;
export const ACTIVE_MAX_W = 340;
export const ACTIVE_MIN_H = 92;
export const ACTIVE_MAX_H = 156;

const DAILY_UID_RE = /^\d{2}-\d{2}-\d{4}$/;

// Bounded DataScript queries (by cutoff timestamp): pages with blocks edited or created since `?since`.
export const ACTIVE_EDITED_QUERY = `[:find ?pu ?pt ?b ?t :in $ ?since :where [?b :edit/time ?t] [(>= ?t ?since)] [?b :block/page ?p] [?p :block/uid ?pu] [?p :node/title ?pt]]`;
export const ACTIVE_CREATED_QUERY = `[:find ?pu ?pt ?b ?t :in $ ?since :where [?b :create/time ?t] [(>= ?t ?since)] [?b :block/page ?p] [?p :block/uid ?pu] [?p :node/title ?pt]]`;

const str = (v) => (typeof v === "string" ? v : "");
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function isDailyPageUid(uid) {
  return DAILY_UID_RE.test(str(uid));
}

export function formatRelativeAge(ts, now = Date.now()) {
  if (!Number.isFinite(ts) || ts <= 0) return "";
  const diff = Math.max(0, (Number.isFinite(now) ? now : Date.now()) - ts);
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return mins <= 1 ? "just now" : `${mins}m ago`;
  const hrs = Math.floor(diff / 3600000);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(diff / MS_PER_DAY);
  if (days < 14) return `${days}d ago`;
  const weeks = Math.floor(days / 7);
  if (days < 60) return `${weeks}w ago`;
  const months = Math.max(2, Math.round(days / 30));
  return `${months}mo ago`;
}

export function formatFragmentsMeta(fragments, lastEdited, now = Date.now()) {
  const n = Math.max(0, Math.floor(Number(fragments) || 0));
  const count = `${n} ${n === 1 ? "fragment" : "fragments"}`;
  const age = formatRelativeAge(lastEdited, now);
  return age ? `${count} · ${age}` : count;
}

// Normalize visual weights and tile dimensions from fragment counts on a log scale so huge pages do not crush smaller ones.
export function computeActiveWeights(items) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return [];
  const logs = list.map((it) => Math.log1p(Math.max(1, Number(it.fragments) || 1)));
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of logs) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const span = hi - lo;
  return list.map((it, i) => {
    const weight = span > 1e-9 ? clamp((logs[i] - lo) / span, 0, 1) : 0.5;
    const w = Math.round(ACTIVE_MIN_W + weight * (ACTIVE_MAX_W - ACTIVE_MIN_W));
    const h = Math.round(ACTIVE_MIN_H + weight * (ACTIVE_MAX_H - ACTIVE_MIN_H));
    return { ...it, weight, w, h };
  });
}

// Aggregate raw `[pageUid, pageTitle, blockId, timestamp]` rows into capped, weighted active-page records.
export function aggregateActiveRows(rows, { entries = [], includeDaily = false, limit = ACTIVE_MAX_PAGES, now = Date.now() } = {}) {
  const cap = Math.max(1, Math.floor(Number(limit) || ACTIVE_MAX_PAGES));
  const byPage = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!Array.isArray(row) || row.length < 4) continue;
    const pageUid = str(row[0]);
    const pageTitle = str(row[1]);
    const blockId = row[2];
    const ts = Number(row[3]);
    if (!pageUid || !pageTitle || blockId == null) continue;
    const isDaily = isDailyPageUid(pageUid);
    if (!includeDaily && isDaily) continue;
    let rec = byPage.get(pageUid);
    if (!rec) {
      rec = { pageUid, pageTitle, isDaily, blocks: new Set(), lastEdited: 0 };
      byPage.set(pageUid, rec);
    }
    rec.blocks.add(blockId);
    if (Number.isFinite(ts) && ts > rec.lastEdited) rec.lastEdited = ts;
  }

  // Index Plexus boards by pageUid (and pageTitle fallback) so active tiles know if a page already has a board.
  const boardsByUid = new Map();
  const boardsByTitle = new Map();
  const addBoard = (map, key, entry) => {
    if (!key) return;
    let arr = map.get(key);
    if (!arr) { arr = []; map.set(key, arr); }
    arr.push(entry);
  };
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e?.uid) continue;
    addBoard(boardsByUid, e.pageUid, e);
    addBoard(boardsByTitle, e.pageTitle, e);
  }
  const sortBoards = (arr) => arr.slice().sort((a, b) => {
    const pa = a.parent ? 1 : 0;
    const pb = b.parent ? 1 : 0;
    if (pa !== pb) return pa - pb;
    const oa = Array.isArray(a.orderPath) ? (Number(a.orderPath[0]) || 0) : 0;
    const ob = Array.isArray(b.orderPath) ? (Number(b.orderPath[0]) || 0) : 0;
    return oa - ob || (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0);
  });

  const ranked = [...byPage.values()]
    .map((rec) => {
      const rawBoards = boardsByUid.get(rec.pageUid) || boardsByTitle.get(rec.pageTitle) || [];
      const boards = rawBoards.length ? sortBoards(rawBoards) : [];
      const boardUids = boards.map((b) => b.uid);
      const fragments = rec.blocks.size;
      return {
        pageUid: rec.pageUid,
        pageTitle: rec.pageTitle,
        isDaily: rec.isDaily,
        fragments,
        lastEdited: rec.lastEdited,
        boardUids,
        boardCount: boardUids.length,
        primaryBoardUid: boardUids[0] || null,
        hasBoard: boardUids.length > 0,
        meta: formatFragmentsMeta(fragments, rec.lastEdited, now),
      };
    })
    .sort((a, b) => b.fragments - a.fragments || b.lastEdited - a.lastEdited || a.pageTitle.toLowerCase().localeCompare(b.pageTitle.toLowerCase()))
    .slice(0, cap);

  return computeActiveWeights(ranked);
}

// On-demand query of active pages in the last `days` (30 or 90). Read-only: zero writes.
export function queryActivePages({ host, entries = [], days = ACTIVE_DAYS_DEFAULT, includeDaily = false, limit = ACTIVE_MAX_PAGES, now = Date.now() } = {}) {
  if (!host || typeof host.q !== "function") return [];
  const span = Number(days) === 90 ? 90 : ACTIVE_DAYS_DEFAULT;
  const nowMs = Number.isFinite(now) ? now : Date.now();
  const since = Math.max(0, nowMs - span * MS_PER_DAY);
  let edited = [];
  let created = [];
  try { edited = host.q(ACTIVE_EDITED_QUERY, since) || []; } catch { edited = []; }
  try { created = host.q(ACTIVE_CREATED_QUERY, since) || []; } catch { created = []; }
  const rows = [];
  if (Array.isArray(edited)) for (const r of edited) rows.push(r);
  if (Array.isArray(created)) for (const r of created) rows.push(r);
  return aggregateActiveRows(rows, { entries, includeDaily, limit, now: nowMs });
}
