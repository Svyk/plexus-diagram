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
