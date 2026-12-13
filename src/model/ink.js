// R11 HEP-10: Pen on the board. Pure ink model: pointer samples, stroke simplification, pressure-width outlines as
// smooth SVG paths, bounds, the stored `plexus.ink` value, eraser hit tests and Excalidraw freedraw elements.
//
// A stroke is { points: [{ x, y, p }] } in world units, p the pressure 0..1 (0.5 for a mouse or trackpad).
// Stored ink (a text item's `plexus.ink`): { v: 1, color, width, vw, vh, paths } where vw/vh is the box the strokes
// were drawn in and each path is one stroke's centre line, "x y p x y p ...": x and y in that box to 0.1, p in
// percent. The outline is derived when the card renders, so the eraser and the Excalidraw export keep the real line.

import { PALETTE } from "./schema.js";

export const INK_VERSION = 1;
export const INK_GROUP_MS = 1000;
export const INK_DEFAULT_PRESSURE = 0.5;
export const INK_WIDTHS = Object.freeze({ thin: 2, medium: 4, thick: 8 });
export const INK_DEFAULT_WIDTH = INK_WIDTHS.medium;
export const INK_PAD = 6;
export const INK_MAX_PATHS = 300;
export const INK_MAX_CHARS = 60000;
export const INK_MAX_POINTS = 2000;
export const INK_STRING = "Ink sketch";
export const INK_ERASER_RADIUS = 10;
// Pressure scales the half width between 0.4x and 1.6x: 0.5 (a mouse) draws the chosen width.
const P_MIN = 0.4;
const P_SPAN = 1.2;
const MIN_WIDTH = 0.5;
const MAX_WIDTH = 64;

const finite = (n) => typeof n === "number" && Number.isFinite(n);
const clamp01 = (n) => (finite(n) ? Math.max(0, Math.min(1, n)) : INK_DEFAULT_PRESSURE);
const r1 = (n) => Math.round(n * 10) / 10;
const fmt = (n) => {
  const v = r1(n);
  return Object.is(v, -0) ? "0" : String(v);
};

// Palette name, lowercase #rrggbb, or "" (the board's text colour).
export function inkColor(v) {
  if (PALETTE.includes(v)) return v;
  if (typeof v === "string" && /^#[0-9a-f]{6}$/.test(v.trim().toLowerCase())) return v.trim().toLowerCase();
  return "";
}

export function inkWidth(v) {
  return finite(v) ? Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, r1(v))) : INK_DEFAULT_WIDTH;
}

// The pressure a pointer event reports. Only a pen's reading is trusted: a mouse reports 0.5 while pressed (or 0), and
// a finger 0 or 1 depending on the browser.
export function samplePressure(ev) {
  if (ev?.pointerType === "pen" && finite(ev.pressure) && ev.pressure > 0) return clamp01(ev.pressure);
  return INK_DEFAULT_PRESSURE;
}

// A stylus's eraser end (or its barrel eraser button) is button 5, bit 32 in `buttons`.
export function isPenEraser(ev) {
  return ev?.pointerType === "pen" && (Number(ev.buttons) & 32) === 32;
}

export function inkSample(ev, world) {
  return { x: world.x, y: world.y, p: samplePressure(ev) };
}

const radiusOf = (width, p) => (width / 2) * (P_MIN + P_SPAN * clamp01(p));

// Drops samples closer than minDist to the last kept one; the last sample always stays.
export function decimate(points, minDist = 0.75) {
  const list = Array.isArray(points) ? points.filter((pt) => pt && finite(pt.x) && finite(pt.y)) : [];
  if (list.length < 3) return list.map((pt) => ({ x: pt.x, y: pt.y, p: clamp01(pt.p) }));
  const d2 = minDist * minDist;
  const out = [{ x: list[0].x, y: list[0].y, p: clamp01(list[0].p) }];
  for (let i = 1; i < list.length - 1; i += 1) {
    const a = out[out.length - 1];
    const b = list[i];
    if ((b.x - a.x) ** 2 + (b.y - a.y) ** 2 >= d2) out.push({ x: b.x, y: b.y, p: clamp01(b.p) });
  }
  const last = list[list.length - 1];
  out.push({ x: last.x, y: last.y, p: clamp01(last.p) });
  return out;
}

function segDist2(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  let t = len ? ((px - ax) * dx + (py - ay) * dy) / len : 0;
  t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx - px;
  const y = ay + t * dy - py;
  return x * x + y * y;
}

// Ramer-Douglas-Peucker on x/y; a point whose pressure differs from the chord's by more than 0.15 is kept too, so a
// press change survives a straight line. Iterative, so a long stroke cannot overflow the stack.
export function simplifyStroke(points, tolerance = 0.35) {
  const list = decimate(points, 0);
  if (list.length <= 2) return list;
  const keep = new Uint8Array(list.length);
  keep[0] = 1;
  keep[list.length - 1] = 1;
  const tol2 = tolerance * tolerance;
  const stack = [[0, list.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    const a = list[s];
    const b = list[e];
    let at = -1;
    let worst = tol2;
    for (let i = s + 1; i < e; i += 1) {
      const pt = list[i];
      const d = segDist2(pt.x, pt.y, a.x, a.y, b.x, b.y);
      const t = (i - s) / (e - s);
      const dp = Math.abs(pt.p - (a.p + (b.p - a.p) * t));
      const score = dp > 0.15 ? Math.max(d, tol2 + dp) : d;
      if (score > worst) { worst = score; at = i; }
    }
    if (at > 0) {
      keep[at] = 1;
      stack.push([s, at], [at, e]);
    }
  }
  const out = [];
  for (let i = 0; i < list.length; i += 1) if (keep[i]) out.push(list[i]);
  return out;
}

function circlePath(x, y, r) {
  return `M${fmt(x - r)} ${fmt(y)}a${fmt(r)} ${fmt(r)} 0 1 0 ${fmt(2 * r)} 0a${fmt(r)} ${fmt(r)} 0 1 0 ${fmt(-2 * r)} 0Z`;
}

// The outline polygon of one stroke: the left edge, a round end cap, the right edge back, a round start cap.
export function strokeOutline(points, width = INK_DEFAULT_WIDTH) {
  const pts = Array.isArray(points) ? points : [];
  const n = pts.length;
  if (n < 2) return [];
  const left = [];
  const right = [];
  for (let i = 0; i < n; i += 1) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const r = radiusOf(width, pts[i].p);
    left.push([pts[i].x - dy * r, pts[i].y + dx * r]);
    right.push([pts[i].x + dy * r, pts[i].y - dx * r]);
  }
  const cap = (pt, from, steps = 4) => {
    const r = radiusOf(width, pt.p);
    const out = [];
    const start = Math.atan2(from[1] - pt.y, from[0] - pt.x);
    for (let k = 1; k < steps; k += 1) {
      const ang = start - (Math.PI * k) / steps;
      out.push([pt.x + Math.cos(ang) * r, pt.y + Math.sin(ang) * r]);
    }
    return out;
  };
  return [...left, ...cap(pts[n - 1], left[n - 1]), ...right.reverse(), ...cap(pts[0], right[n - 1])];
}

// A closed outline drawn as quadratic Béziers through the edge midpoints, so the edge reads smooth at any zoom.
export function outlinePath(outline) {
  const v = outline;
  const n = v.length;
  if (n < 3) return "";
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const m0 = mid(v[n - 1], v[0]);
  let d = `M${fmt(m0[0])} ${fmt(m0[1])}`;
  for (let i = 0; i < n; i += 1) {
    const c = v[i];
    const m = mid(c, v[(i + 1) % n]);
    d += `Q${fmt(c[0])} ${fmt(c[1])} ${fmt(m[0])} ${fmt(m[1])}`;
  }
  return `${d}Z`;
}

// One stroke as a filled SVG path; a single tap is a dot.
export function strokePath(points, width = INK_DEFAULT_WIDTH) {
  const pts = Array.isArray(points) ? points.filter((pt) => pt && finite(pt.x) && finite(pt.y)) : [];
  if (!pts.length) return "";
  if (pts.length === 1) return circlePath(pts[0].x, pts[0].y, Math.max(0.5, radiusOf(width, pts[0].p)));
  return outlinePath(strokeOutline(pts, width));
}

// World box around the strokes, stroke width and pad included. null for no points.
export function strokesBounds(strokes, pad = INK_PAD, width = INK_DEFAULT_WIDTH) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const s of Array.isArray(strokes) ? strokes : []) {
    const w = finite(s?.width) ? s.width : width;
    for (const pt of Array.isArray(s?.points) ? s.points : []) {
      if (!finite(pt?.x) || !finite(pt?.y)) continue;
      const r = radiusOf(w, pt.p);
      if (pt.x - r < x0) x0 = pt.x - r;
      if (pt.y - r < y0) y0 = pt.y - r;
      if (pt.x + r > x1) x1 = pt.x + r;
      if (pt.y + r > y1) y1 = pt.y + r;
    }
  }
  if (!finite(x0)) return null;
  const p = finite(pad) ? Math.max(0, pad) : INK_PAD;
  return { x: x0 - p, y: y0 - p, w: Math.max(1, x1 - x0 + 2 * p), h: Math.max(1, y1 - y0 + 2 * p) };
}

export function encodeStroke(points, ox = 0, oy = 0) {
  const parts = [];
  for (const pt of points) parts.push(fmt(pt.x - ox), fmt(pt.y - oy), String(Math.round(clamp01(pt.p) * 100)));
  return parts.join(" ");
}

export function decodeStroke(str) {
  if (typeof str !== "string" || !str) return [];
  const nums = str.trim().split(/\s+/).map(Number);
  if (nums.length % 3 !== 0) return [];
  const out = [];
  for (let i = 0; i < nums.length && out.length < INK_MAX_POINTS; i += 3) {
    const [x, y, p] = [nums[i], nums[i + 1], nums[i + 2]];
    if (!finite(x) || !finite(y) || !finite(p)) return [];
    out.push({ x, y, p: clamp01(p / 100) });
  }
  return out;
}

// A stroke group -> the item's world box and its stored ink. Strokes are simplified, capped and moved into the box.
export function normalizeInkItem(strokes, { color = "", width = INK_DEFAULT_WIDTH, pad = INK_PAD, tolerance = 0.35 } = {}) {
  const w = inkWidth(width);
  const clean = [];
  for (const s of Array.isArray(strokes) ? strokes : []) {
    const pts = simplifyStroke(s?.points || [], tolerance).slice(0, INK_MAX_POINTS);
    if (pts.length) clean.push({ points: pts, width: w });
    if (clean.length >= INK_MAX_PATHS) break;
  }
  const box = strokesBounds(clean, pad, w);
  if (!box) return null;
  const paths = [];
  let chars = 0;
  for (const s of clean) {
    const enc = encodeStroke(s.points, box.x, box.y);
    if (chars + enc.length > INK_MAX_CHARS) break;
    chars += enc.length;
    paths.push(enc);
  }
  if (!paths.length) return null;
  const rect = { x: r1(box.x), y: r1(box.y), w: Math.max(8, r1(box.w)), h: Math.max(8, r1(box.h)) };
  return { rect, ink: { v: INK_VERSION, color: inkColor(color), width: w, vw: rect.w, vh: rect.h, paths } };
}

// The stored value, validated and bounded; null when it is not ink.
export function readInk(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (raw.v !== INK_VERSION || !Array.isArray(raw.paths)) return null;
  const vw = finite(raw.vw) && raw.vw > 0 ? raw.vw : null;
  const vh = finite(raw.vh) && raw.vh > 0 ? raw.vh : null;
  if (!vw || !vh) return null;
  const paths = [];
  let chars = 0;
  for (const p of raw.paths) {
    if (paths.length >= INK_MAX_PATHS) break;
    if (typeof p !== "string" || !p || !/^[-0-9. ]+$/.test(p)) continue;
    if (chars + p.length > INK_MAX_CHARS) break;
    chars += p.length;
    paths.push(p);
  }
  if (!paths.length) return null;
  return { v: INK_VERSION, color: inkColor(raw.color), width: inkWidth(raw.width), vw, vh, paths };
}

export function writeInk(ink) {
  const r = readInk(ink);
  if (!r) return undefined;
  const out = { v: r.v, width: r.width, vw: r.vw, vh: r.vh, paths: r.paths };
  if (r.color) out.color = r.color;
  return out;
}

export const inkKey = (ink) => (ink ? `${ink.color}|${ink.width}|${ink.vw}|${ink.vh}|${ink.paths.length}|${ink.paths.join("/").length}|${ink.paths[0]?.slice(0, 24) || ""}|${ink.paths[ink.paths.length - 1]?.slice(-24) || ""}` : "");

const strokeCache = new WeakMap();
export function inkStrokes(ink) {
  if (!ink || typeof ink !== "object") return [];
  if (strokeCache.has(ink)) return strokeCache.get(ink);
  const out = ink.paths.map((p) => ({ points: decodeStroke(p), width: ink.width })).filter((s) => s.points.length);
  strokeCache.set(ink, out);
  return out;
}

const pathCache = new WeakMap();
// Every stroke's outline in the ink's own box (vw x vh).
export function inkSvgPaths(ink) {
  if (!ink || typeof ink !== "object") return [];
  if (pathCache.has(ink)) return pathCache.get(ink);
  const out = inkStrokes(ink).map((s) => strokePath(s.points, s.width)).filter(Boolean);
  pathCache.set(ink, out);
  return out;
}

// The ink box drawn into a rect with "xMidYMid meet": the scale and the offset of the box's origin.
export function inkFit(ink, rect) {
  const s = Math.min(rect.w / ink.vw, rect.h / ink.vh) || 1;
  return { s, ox: rect.x + (rect.w - ink.vw * s) / 2, oy: rect.y + (rect.h - ink.vh * s) / 2 };
}

function strokeHit(points, width, eraser, radius, scale = 1) {
  if (!points.length) return false;
  for (const e of eraser) {
    if (points.length === 1) {
      const pt = points[0];
      const lim = radius + radiusOf(width, pt.p) * scale;
      if ((pt.x - e.x) ** 2 + (pt.y - e.y) ** 2 <= lim * lim) return true;
      continue;
    }
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1];
      const b = points[i];
      const lim = radius + radiusOf(width, Math.max(a.p, b.p)) * scale;
      if (segDist2(e.x, e.y, a.x, a.y, b.x, b.y) <= lim * lim) return true;
    }
  }
  return false;
}

// The eraser path as world points: consecutive points further apart than the radius get points in between, so a fast
// sweep cannot jump over a thin line.
export function eraserTrail(points, radius = INK_ERASER_RADIUS) {
  const out = [];
  const step = Math.max(1, radius * 0.75);
  for (const pt of Array.isArray(points) ? points : []) {
    if (!pt || !finite(pt.x) || !finite(pt.y)) continue;
    const last = out[out.length - 1];
    if (last) {
      const d = Math.hypot(pt.x - last.x, pt.y - last.y);
      for (let k = 1; d > step && k * step < d; k += 1) out.push({ x: last.x + ((pt.x - last.x) * k * step) / d, y: last.y + ((pt.y - last.y) * k * step) / d });
    }
    out.push({ x: pt.x, y: pt.y });
  }
  return out;
}

// Indexes of the strokes (world points) that the eraser touches.
export function strokesHitByEraser(strokes, eraserPoints, radius = INK_ERASER_RADIUS) {
  const trail = eraserTrail(eraserPoints, radius);
  const out = [];
  if (!trail.length) return out;
  (Array.isArray(strokes) ? strokes : []).forEach((s, i) => {
    if (strokeHit(Array.isArray(s?.points) ? s.points : [], finite(s?.width) ? s.width : INK_DEFAULT_WIDTH, trail, radius)) out.push(i);
  });
  return out;
}

// True when the eraser (world points) touches a stored ink item drawn in `rect` (world).
export function inkItemHit(ink, rect, eraserPoints, radius = INK_ERASER_RADIUS) {
  if (!ink || !rect) return false;
  const trail = eraserTrail(eraserPoints, radius);
  if (!trail.length) return false;
  const near = trail.filter((e) => e.x >= rect.x - radius && e.x <= rect.x + rect.w + radius && e.y >= rect.y - radius && e.y <= rect.y + rect.h + radius);
  if (!near.length) return false;
  const { s, ox, oy } = inkFit(ink, rect);
  // Into the ink's own box: the stroke geometry stays cached, only the eraser points move.
  const local = near.map((e) => ({ x: (e.x - ox) / s, y: (e.y - oy) / s }));
  const r = radius / s;
  return inkStrokes(ink).some((st) => strokeHit(st.points, st.width, local, r));
}

// Stored ink back to world strokes, for a card drawn in `rect`.
export function inkWorldStrokes(ink, rect) {
  const { s, ox, oy } = inkFit(ink, rect);
  return inkStrokes(ink).map((st) => ({
    width: st.width * s,
    points: st.points.map((pt) => ({ x: ox + pt.x * s, y: oy + pt.y * s, p: pt.p })),
  }));
}

const EXCALIDRAW_HEX = {
  gray: "#6b7280", red: "#dc2626", orange: "#ea580c", yellow: "#ca8a04", green: "#16a34a",
  teal: "#0d9488", blue: "#2563eb", indigo: "#4f46e5", purple: "#9333ea", pink: "#db2777",
};
export const inkHex = (color) => EXCALIDRAW_HEX[color] || inkColor(color) || "#1e1e1e";

const ID_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const defaultId = (rand) => {
  let s = "";
  for (let i = 0; i < 20; i += 1) s += ID_CHARS[Math.floor(rand() * ID_CHARS.length)];
  return s;
};

// Excalidraw freedraw elements, one per stroke, with real pressures. Coordinates stay in world units: roam-plexus
// places pasted elements itself.
export function inkToExcalidrawElements(strokes, { color = "", width = INK_DEFAULT_WIDTH, now = Date.now(), random = Math.random, id = null } = {}) {
  const makeId = typeof id === "function" ? id : () => defaultId(random);
  const seed = () => Math.floor(random() * 2 ** 31);
  const out = [];
  for (const s of Array.isArray(strokes) ? strokes : []) {
    const pts = (Array.isArray(s?.points) ? s.points : []).filter((pt) => finite(pt?.x) && finite(pt?.y));
    if (!pts.length) continue;
    const x0 = pts[0].x;
    const y0 = pts[0].y;
    let minX = 0;
    let minY = 0;
    let maxX = 0;
    let maxY = 0;
    const points = pts.map((pt) => {
      const dx = r1(pt.x - x0);
      const dy = r1(pt.y - y0);
      minX = Math.min(minX, dx);
      minY = Math.min(minY, dy);
      maxX = Math.max(maxX, dx);
      maxY = Math.max(maxY, dy);
      return [dx, dy];
    });
    const pressures = pts.map((pt) => Math.round(clamp01(pt.p) * 100) / 100);
    if (points.length === 1) {
      points.push([0.1, 0.1]);
      pressures.push(pressures[0] ?? 0.5);
    }
    out.push({
      type: "freedraw",
      id: makeId(),
      x: r1(x0),
      y: r1(y0),
      width: r1(maxX - minX),
      height: r1(maxY - minY),
      angle: 0,
      strokeColor: inkHex(color),
      backgroundColor: "transparent",
      fillStyle: "solid",
      strokeWidth: Math.max(1, Math.round(inkWidth(finite(s?.width) ? s.width : width) / 2)),
      strokeStyle: "solid",
      roughness: 0,
      opacity: 100,
      groupIds: [],
      frameId: null,
      roundness: null,
      seed: seed(),
      version: 1,
      versionNonce: seed(),
      isDeleted: false,
      boundElements: null,
      updated: now,
      link: null,
      locked: false,
      points,
      pressures,
      simulatePressure: false,
      lastCommittedPoint: null,
    });
  }
  return out;
}
