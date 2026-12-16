// H1-2: a uniform grid over item rects for hitTest. A cell holds the paint-order indices of the items whose rect
// touches it; a query reads one cell, so a pointer move costs a few candidates and not every item on the board.
// The grid caches geometry only: item type, exclusion and the section bands are read live by the caller.

const MIN_ITEMS = 64; // under this a linear pass is as cheap as the cell lookup
const MIN_CELL = 40;
const BIG_CELLS = 36; // a rect over more cells than this stays in one shared list
const REBUILD_GAP_MS = 100;

const finite = Number.isFinite;
const now = () => (typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now());

const grids = new WeakMap(); // rects Map -> grid
let enabled = true;
let lastBuildAt = -Infinity;
let builds = 0;

export function setHitGridEnabled(on) { enabled = on !== false; }
export function hitGridBuilds() { return builds; }
export function resetHitGrid() { lastBuildAt = -Infinity; builds = 0; }

function median(values) {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

function buildGrid(board, rects) {
  const order = board.order;
  const spans = [];
  const ws = [];
  const hs = [];
  for (let i = 0; i < order.length; i++) {
    const r = rects.get(order[i]);
    if (!r || !finite(r.x) || !finite(r.y) || !finite(r.w) || !finite(r.h) || r.w < 0 || r.h < 0) continue;
    spans.push(i, r);
    if (r.w > 0) ws.push(r.w);
    if (r.h > 0) hs.push(r.h);
  }
  const cell = Math.max(MIN_CELL, median(ws), median(hs));
  const cells = new Map();
  const big = [];
  for (let k = 0; k < spans.length; k += 2) {
    const i = spans[k];
    const r = spans[k + 1];
    const x0 = Math.floor(r.x / cell);
    const x1 = Math.floor((r.x + r.w) / cell);
    const y0 = Math.floor(r.y / cell);
    const y1 = Math.floor((r.y + r.h) / cell);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > BIG_CELLS) { big.push(i); continue; }
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const key = `${cx},${cy}`;
        const list = cells.get(key);
        if (list) list.push(i); else cells.set(key, [i]);
      }
    }
  }
  return { cell, cells, big, order, orderLen: order.length, items: board.items, itemCount: board.items.size, rectCount: rects.size };
}

// The grid for (board, rects), or null when the linear pass should run: grid off, a small board, or a `rects` object
// that is new on every call (a drag in flight) while the last build is less than 100 ms old.
export function gridFor(board, rects) {
  if (!enabled || !board || !rects || typeof rects.get !== "function") return null;
  if ((board.order?.length || 0) < MIN_ITEMS) return null;
  let g = grids.get(rects);
  if (g && g.order === board.order && g.orderLen === board.order.length && g.items === board.items
    && g.itemCount === board.items.size && g.rectCount === rects.size) return g;
  const t = now();
  if (t - lastBuildAt < REBUILD_GAP_MS) return null;
  g = buildGrid(board, rects);
  grids.set(rects, g);
  lastBuildAt = t;
  builds += 1;
  return g;
}

// Candidate indices for a point, ascending paint order (cell list merged with the shared big-rect list).
export function candidatesAt(grid, point) {
  if (!point || !finite(point.x) || !finite(point.y)) return [];
  const list = grid.cells.get(`${Math.floor(point.x / grid.cell)},${Math.floor(point.y / grid.cell)}`);
  const big = grid.big;
  if (!big.length) return list || [];
  if (!list) return big;
  const out = [];
  let a = 0;
  let b = 0;
  while (a < list.length && b < big.length) out.push(list[a] < big[b] ? list[a++] : big[b++]);
  while (a < list.length) out.push(list[a++]);
  while (b < big.length) out.push(big[b++]);
  return out;
}
