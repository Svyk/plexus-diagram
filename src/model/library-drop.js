// R7 L1-d: where cards dragged or added from the library land, and the outcome line the drag shows under its ghost.
// Pure: the board view measures, this module plans. A stack lands as a tidy grid that starts at the first card (the
// one under the pointer) and grows right and down; the landing outline is the grid's bounds, snapped the same way the
// drop is, so what the outline shows is where the cards go.

import { GRID_PITCH, snapToGrid } from "./geometry.js";

export const LIB_GHOST_MAX_PX = 320;
export const LIB_GRID_GAP = 24;
export const ADD_ALL_ASK = 40;
// R7 L1-h: the most new cards one stack drop or Add all writes: the session's bulk cap (BULK_CARD_CAP, one Roam undo
// step), under the 50 a drop payload keeps. A test keeps the two equal.
export const LIB_STACK_MAX = 45;
const PAYLOAD_MAX = 50;

// What a stack of `strings` does when it lands: how many are here already, how many are new, and how many of the new
// ones land (the payload keeps the first 50, and at most `max` new cards are written).
export function stackCount({ strings = [], isHere = () => false, max = LIB_STACK_MAX } = {}) {
  let already = 0;
  let freshFirst = 0;
  strings.forEach((s, i) => {
    if (isHere(s)) already += 1;
    else if (i < PAYLOAD_MAX) freshFirst += 1;
  });
  return { already, fresh: strings.length - already, lands: Math.min(freshFirst, max) };
}

const num = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export const gridCols = (n) => Math.max(1, Math.ceil(Math.sqrt(Math.max(1, Number(n) || 1))));

// planned: [{ string, w, h, … }] → the same cards with x, y relative to (0, 0), row by row. A column is as wide as its
// widest card and a row as tall as its tallest, so mixed page and picture cards never overlap.
export function gridLayout(planned, { gap = LIB_GRID_GAP, cols = null, defaultW = 300, defaultH = 120 } = {}) {
  const list = Array.isArray(planned) ? planned : [];
  const n = Math.max(1, Math.min(list.length, Number(cols) > 0 ? Math.round(Number(cols)) : gridCols(list.length)));
  const colW = [];
  list.forEach((c, i) => { colW[i % n] = Math.max(colW[i % n] || 0, num(c.w, defaultW)); });
  const out = [];
  let y = 0;
  for (let start = 0; start < list.length; start += n) {
    let x = 0;
    let rowH = 0;
    list.slice(start, start + n).forEach((c, k) => {
      const w = num(c.w, defaultW);
      const h = num(c.h, defaultH);
      out.push({ ...c, x, y, w, h });
      x += colW[k] + gap;
      rowH = Math.max(rowH, h);
    });
    y += rowH + gap;
  }
  return out;
}

export function layoutBounds(cards) {
  if (!Array.isArray(cards) || !cards.length) return { x: 0, y: 0, w: 0, h: 0 };
  const x0 = Math.min(...cards.map((c) => c.x));
  const y0 = Math.min(...cards.map((c) => c.y));
  const x1 = Math.max(...cards.map((c) => c.x + c.w));
  const y1 = Math.max(...cards.map((c) => c.y + c.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

// The landing rect in board units for a pointer at `point` holding the first card at `grab` (fractions of that card),
// a stack of `bounds` (from gridLayout, or the one card), snapped to the board grid when `snap` is on. The same call
// places the outline while dragging and the cards on drop.
export function landing({ point, grab, first, bounds, snap = false, pitch = GRID_PITCH }) {
  const fw = num(first?.w, 300);
  const fh = num(first?.h, 120);
  const fx = Number.isFinite(Number(grab?.fx)) ? Number(grab.fx) : 0.5;
  const fy = Number.isFinite(Number(grab?.fy)) ? Number(grab.fy) : 0.18;
  let x = Number(point?.x) - fx * fw;
  let y = Number(point?.y) - fy * fh;
  if (snap) {
    const d = snapToGrid({ x, y }, pitch, pitch);
    x += d.dx;
    y += d.dy;
  }
  const b = bounds && Number(bounds.w) > 0 ? bounds : { w: fw, h: fh };
  return { x, y, w: Number(b.w), h: Number(b.h) };
}

// R10 Y2: the top of a landing never lies above `top` (board units: the board header's bottom edge plus a gap), so a
// stack dropped near the top of the view is not partly under the header. With snap on it moves to the next grid line.
export function belowHeader(land, top, { snap = false, pitch = GRID_PITCH } = {}) {
  const t = Number(top);
  if (!land || top == null || !Number.isFinite(t) || !(Number(land.y) < t)) return land;
  const y = snap && pitch > 0 ? Math.ceil(t / pitch) * pitch : t;
  return { ...land, y };
}

const firstWords = (text, max = 6) => {
  const words = String(text || "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const head = words.slice(0, max).join(" ");
  return words.length > max ? `${head}…` : head;
};

// What is in hand, for the outcome line: a block lifted out of a page card says Block, a page or day says Page.
export function inHand({ kind = "", title = "" } = {}) {
  if (kind === "line") return `Block: ${firstWords(title)}`;
  if (kind === "page" || kind === "daily") return `Page: ${firstWords(title, 8)}`;
  return "";
}

// The line under the ghost: what letting go here will do.
export function dropOutcome({ zone = "board", section = "", count = 1, already = 0, lands = null, max = LIB_STACK_MAX, what = "" } = {}) {
  let line;
  if (zone !== "board") line = "Not here";
  else if (count > 1) {
    const fresh = Math.max(0, count - already);
    const land = lands == null ? fresh : Math.max(0, Math.min(fresh, Number(lands) || 0));
    const head = !fresh ? "Nothing new"
      : land < fresh ? `${land} of ${fresh} new cards`
        : `${fresh} new ${fresh === 1 ? "card" : "cards"}`;
    const into = section && fresh ? ` into ${section}` : "";
    const capped = land < fresh ? ` · ${max} at a time` : "";
    line = `${head}${into}${already ? ` · ${already} already here` : ""}${capped}`;
  } else if (already) line = "Already on this board: adds a second card";
  else if (section) line = `Into ${section}`;
  else line = "New card";
  return what && zone === "board" ? `${what} · ${line}` : line;
}

// The toast after a stack lands (or Add all): "3 added, 2 already here".
export function addedToast(added, skipped) {
  if (!added && skipped) return `${skipped} already here`;
  if (!skipped) return `${added} added`;
  return `${added} added, ${skipped} already here`;
}

// R8 LA-d: a landing on the bare board lies clear of what is there. `box` is the landing rect (the one card, or the whole
// stack's grid) and `obstacles` the rects it must not overlap (the view leaves out a card under the pointer). When the
// box overlaps one, it shifts the shortest way to a spot that overlaps none, `gap` apart, nearest the drop point first;
// with snap on, each spot is snapped before it is tried. The outline while dragging and the drop both call this, so the
// outline shows where the cards land. A box that overlaps nothing, or finds no free spot within three times its
// width plus height, stays where it is.
export const LAND_GAP = 16;
const LAND_NEAR = 40;
const LAND_TRIES = 2000;
const LAND_REACH = 3;
const overlaps = (x, y, w, h, o, gap) => x < o.x + o.w + gap && x + w + gap > o.x && y < o.y + o.h + gap && y + h + gap > o.y;
// R8 LA-f2: a drag asks this on every move. Spots beyond reach and repeated snapped spots are dropped before the sort,
// and each spot is tested only against the obstacles in the grid cells it covers (each obstacle is filed, gap
// included, in every cell it touches), so a packed board costs a few tests per spot. The answer is the same spot the
// plain search finds. `landingStats.searches` counts the full searches (tests).
const LAND_CELL = 400;
export const landingStats = { searches: 0 };
export function clearLanding(box, obstacles, { gap = LAND_GAP, snap = false, pitch = GRID_PITCH } = {}) {
  const b = { x: Number(box?.x), y: Number(box?.y), w: Number(box?.w), h: Number(box?.h) };
  if (![b.x, b.y, b.w, b.h].every(Number.isFinite) || !(b.w > 0) || !(b.h > 0)) return { ...box, moved: false };
  const list = (Array.isArray(obstacles) ? obstacles : [])
    .filter((o) => o && [o.x, o.y, o.w, o.h].every((v) => Number.isFinite(Number(v))) && o.w > 0 && o.h > 0);
  if (!list.some((o) => overlaps(b.x, b.y, b.w, b.h, o, 0))) return { ...b, moved: false };
  landingStats.searches += 1;
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const away = (o) => Math.max(0, Math.abs(o.x + o.w / 2 - cx) - (o.w + b.w) / 2) + Math.max(0, Math.abs(o.y + o.h / 2 - cy) - (o.h + b.h) / 2);
  // A shift is at most `reach` (x plus y); only an obstacle that close can touch a shifted box, so a big board costs
  // one pass over its rects per call, not one per spot tried.
  const reach = LAND_REACH * (b.w + b.h);
  const local = list.filter((o) => away(o) <= reach + 2 * gap);
  const near = local.length > LAND_NEAR ? [...local].sort((p, q) => away(p) - away(q)).slice(0, LAND_NEAR) : local;
  const xs = new Set([b.x]);
  const ys = new Set([b.y]);
  for (const o of near) {
    xs.add(o.x - b.w - gap);
    xs.add(o.x + o.w + gap);
    ys.add(o.y - b.h - gap);
    ys.add(o.y + o.h + gap);
  }
  // A candidate further than reach on one axis is out of reach whatever the other axis is (a snapped one moves by
  // less than one pitch). Each spot carries its distance and its first place in the plain search's x-then-y order, so
  // the sort gives the same order the plain search tried (it kept the first of equal distances).
  const slack = snap ? pitch : 0;
  const axis = (vals, at) => {
    const out = new Map();
    let i = 0;
    for (const v of vals) {
      if (Math.abs(v - at) <= reach + slack) {
        if (!snap) out.set(v, i * 2);
        else {
          const lo = Math.floor(v / pitch) * pitch;
          const hi = Math.ceil(v / pitch) * pitch;
          if (!out.has(lo)) out.set(lo, i * 2);
          if (!out.has(hi)) out.set(hi, i * 2 + 1);
        }
      }
      i += 1;
    }
    return [...out].filter(([v]) => Math.abs(v - at) <= reach);
  };
  const xl = axis(xs, b.x);
  const yl = axis(ys, b.y);
  const cap = xl.length * yl.length;
  const SX = new Float64Array(cap);
  const SY = new Float64Array(cap);
  const SD = new Float64Array(cap);
  const SK = new Float64Array(cap);
  let n = 0;
  for (const [x, rx] of xl) {
    const dx = Math.abs(x - b.x);
    for (const [y, ry] of yl) {
      const dy = Math.abs(y - b.y);
      if (dx + dy > reach || (dx === 0 && dy === 0)) continue;
      SX[n] = x;
      SY[n] = y;
      SD[n] = dx * dx + dy * dy;
      // The plain search went x, then y, then the snapped x (down, up), then the snapped y.
      SK[n] = (rx >> 1) * 4194304 + (ry >> 1) * 4 + (rx & 1) * 2 + (ry & 1);
      n += 1;
    }
  }
  // Nearest first: a plain number sort of the distances places each spot; equal distances keep the plain search's order.
  const sorted = SD.slice(0, n).sort();
  const filled = new Uint32Array(n);
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i += 1) {
    let lo = 0;
    let hi = n;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < SD[i]) lo = mid + 1; else hi = mid; }
    order[lo + filled[lo]] = i;
    filled[lo] += 1;
  }
  for (let a = 0; a < n;) {
    let e = a + 1;
    while (e < n && sorted[e] === sorted[a]) e += 1;
    for (let i = a + 1; i < e; i += 1) {
      const v = order[i];
      let j = i - 1;
      while (j >= a && SK[order[j]] > SK[v]) { order[j + 1] = order[j]; j -= 1; }
      order[j + 1] = v;
    }
    a = e;
  }
  // The cells cover the region every spot lies in; an obstacle reaching past it is filed only where it is inside.
  const x0 = b.x - reach - slack - LAND_CELL;
  const y0 = b.y - reach - slack - LAND_CELL;
  const nx = Math.ceil((2 * (reach + slack + LAND_CELL) + b.w) / LAND_CELL) + 1;
  const ny = Math.ceil((2 * (reach + slack + LAND_CELL) + b.h) / LAND_CELL) + 1;
  const cellX = (v) => Math.max(0, Math.min(nx - 1, Math.floor((v - x0) / LAND_CELL)));
  const cellY = (v) => Math.max(0, Math.min(ny - 1, Math.floor((v - y0) / LAND_CELL)));
  const cells = new Map();
  for (const o of local) {
    for (let i = cellX(o.x - gap), i1 = cellX(o.x + o.w + gap); i <= i1; i += 1) {
      for (let j = cellY(o.y - gap), j1 = cellY(o.y + o.h + gap); j <= j1; j += 1) {
        const k = i * ny + j;
        const at = cells.get(k);
        if (at) at.push(o); else cells.set(k, [o]);
      }
    }
  }
  const blocked = (x, y) => {
    for (let i = cellX(x), i1 = cellX(x + b.w); i <= i1; i += 1) {
      for (let j = cellY(y), j1 = cellY(y + b.h); j <= j1; j += 1) {
        const at = cells.get(i * ny + j);
        if (at && at.some((o) => overlaps(x, y, b.w, b.h, o, gap))) return true;
      }
    }
    return false;
  };
  for (let t = 0; t < n && t < LAND_TRIES; t += 1) {
    const x = SX[order[t]];
    const y = SY[order[t]];
    if (!blocked(x, y)) return { x, y, w: b.w, h: b.h, moved: true };
  }
  return { ...b, moved: false };
}
