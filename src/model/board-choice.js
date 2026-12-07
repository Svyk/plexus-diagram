// N2: which boards a block is on, in the order a chooser lists them. Pure; the caller passes what it already holds
// in memory (the Atlas recents, the visit times, the board on screen) so ordering never reads the graph.

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// "just now", "5 min ago", "2 h ago", "3 d ago", "5 w ago", "2 y ago". Blank when never visited.
export function agoText(at, now = Date.now()) {
  const t = Number(at);
  if (!Number.isFinite(t) || t <= 0) return "";
  const ms = Math.max(0, Number(now) - t);
  if (ms < MIN) return "just now";
  if (ms < HOUR) return `${Math.floor(ms / MIN)} min ago`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)} h ago`;
  if (ms < 14 * DAY) return `${Math.floor(ms / DAY)} d ago`;
  if (ms < 365 * DAY) return `${Math.floor(ms / (7 * DAY))} w ago`;
  return `${Math.floor(ms / (365 * DAY))} y ago`;
}

// Rows: [{ boardUid, cardUid?, title?, pageTitle?, ... }]. Last visited first (the Atlas recents order, then any other
// visit time), then never-visited boards by title. The board on screen is marked `current` and listed last: the user
// is already there. One row per board uid; extra fields are kept.
export function orderBoardChoices(rows, { recent = [], visited = {}, current = "", now = Date.now() } = {}) {
  const rank = new Map();
  (Array.isArray(recent) ? recent : []).forEach((uid, i) => { if (typeof uid === "string" && !rank.has(uid)) rank.set(uid, i); });
  const timeOf = (uid) => {
    const t = Number(visited?.[uid]);
    return Number.isFinite(t) && t > 0 ? t : 0;
  };
  const seen = new Set();
  const out = [];
  for (const row of rows || []) {
    const boardUid = typeof row?.boardUid === "string" ? row.boardUid : "";
    if (!boardUid || seen.has(boardUid)) continue;
    seen.add(boardUid);
    const title = String(row.title ?? "").trim() || "Untitled board";
    out.push({ ...row, boardUid, title, current: Boolean(current) && boardUid === current, ago: agoText(timeOf(boardUid), now) });
  }
  const key = (row) => {
    if (rank.has(row.boardUid)) return [0, rank.get(row.boardUid)];
    const t = timeOf(row.boardUid);
    return t ? [1, -t] : [2, 0];
  };
  out.sort((a, b) => {
    if (a.current !== b.current) return a.current ? 1 : -1;
    const ka = key(a);
    const kb = key(b);
    return ka[0] - kb[0] || ka[1] - kb[1] || a.title.localeCompare(b.title) || a.boardUid.localeCompare(b.boardUid);
  });
  return out;
}
