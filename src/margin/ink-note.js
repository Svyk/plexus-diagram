// MN-14: a margin note lifted from paper keeps the writer's own strokes. Pure: what a note block's `plexus-ink` prop
// holds, as strokes in one even space cropped to the ink, and the SVG markup the margin draws them with. No DOM here.
//
// Stored ink (`plexus-ink`, written by the lift planners in src/model/lift-apply.js and the PDF pen in
// src/model/pdf-annotate.js): { v: 1, color, paths, page?, sheet?: { w, h }, box? } where each path is "M x y L x y ..."
// in 0..INK_SPACE on both axes of its page or sheet. A sheet's size (MN-13) or the PDF page's size (the highlight the
// pen note sits on) says how wide one unit of x is against one unit of y; without either the page counts as square.
import { ANNOT_HEX, INK_KEY, INK_SPACE, safeInkPath } from "../model/pdf-annot-read.js";

// The note box draws ink at most this tall; taller ink scales down.
export const INK_NOTE_MAX_H = 160;
// The larger view a click opens.
export const INK_BIG_MAX_W = 480;
export const INK_BIG_MAX_H = 360;
// A page drawn this wide shows handwriting at about its paper size: ink is never drawn larger than that in the box.
export const INK_NATURAL_PAGE_PX = 600;
// The smallest side a mark is drawn at (one dot, a tick).
export const INK_MIN_SIDE = 16;
// A pen line is 2.2 px on a page shown 612 px wide (the reader's own pen): as a share of the page width, in ink units.
export const INK_PEN_UNITS = (2.2 / 612) * INK_SPACE;
export const INK_LINE_MIN = 1;
export const INK_LINE_MAX = 2.2;
// A highlighter stroke (a colour with alpha) is drawn wider.
export const INK_MARKER_FACTOR = 3;
// The note surfaces the kit and the Diagram paint behind a margin note, per theme (kit.css --mgn-panel, the Diagram's
// --pxd-card). Ink must read on all of them.
export const INK_SURFACES = Object.freeze({ light: Object.freeze(["#ffffff", "#fffdf8"]), dark: Object.freeze(["#30404d", "#2a2b2f"]) });
export const INK_MIN_CONTRAST = 3;
// The target a too-faint stroke is moved to: a little above the minimum, so rounding never lands under it.
const INK_TARGET = 3.3;
const DEFAULT_INK = "#202020";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const r1 = (n) => {
  const v = Math.round(n * 10) / 10;
  return Object.is(v, -0) ? 0 : v;
};

// The ink a block's props hold, or null. props: the block's :block/props (keys with or without the leading colon).
function inkProp(props) {
  if (!isObj(props)) return null;
  const raw = props[INK_KEY] ?? props[`:${INK_KEY}`];
  return isObj(raw) ? raw : null;
}
const field = (o, k) => (isObj(o) ? (o[k] ?? o[`:${k}`]) : undefined);

function sizeOf(v) {
  const w = Number(field(v, "w") ?? field(v, "width"));
  const h = Number(field(v, "h") ?? field(v, "height"));
  return w > 0 && h > 0 ? { w, h } : null;
}

// The box around a path's points (x, y*ky), folded into acc = [x1, y1, x2, y2]. A hand scan: stored paths hold only
// M, L, digits, dots, minus signs and spaces (safeInkPath), and this runs for every stroke of every note mounted.
function foldPath(d, ky, acc) {
  let i = 0;
  const n = d.length;
  let axis = 0;
  let count = 0;
  let x = 0;
  while (i < n) {
    let c = d.charCodeAt(i);
    if (!(c === 45 || c === 46 || (c >= 48 && c <= 57))) { i += 1; continue; }
    let neg = false;
    if (c === 45) { neg = true; i += 1; c = d.charCodeAt(i); }
    let v = 0;
    while (c >= 48 && c <= 57) { v = v * 10 + (c - 48); i += 1; c = d.charCodeAt(i); }
    if (c === 46) {
      i += 1;
      c = d.charCodeAt(i);
      let f = 0.1;
      while (c >= 48 && c <= 57) { v += (c - 48) * f; f *= 0.1; i += 1; c = d.charCodeAt(i); }
    }
    if (neg) v = -v;
    if (axis === 0) { x = v; axis = 1; continue; }
    axis = 0;
    count += 1;
    const y = v * ky;
    if (x < acc[0]) acc[0] = x;
    if (x > acc[2]) acc[2] = x;
    if (y < acc[1]) acc[1] = y;
    if (y > acc[3]) acc[3] = y;
  }
  return count;
}

// inkBoxOf(props, { page }) -> { strokes, box, aspect, color, ky } | null (null when the block has no ink).
//   strokes: [{ d, color }], each path as stored (checked by safeInkPath). The drawing space is even: x in thousandths
//   of the page width as stored, y stored times ky (page or sheet height over width), so a circle stays round.
//   box: { x, y, w, h } around every point in that space; aspect: w / h. page: the size of the page the ink was
//   drawn on, when the props carry no sheet size (a PDF pen note: its highlight's page).
export function inkBoxOf(props, { page = null } = {}) {
  const ink = inkProp(props);
  if (!ink) return null;
  const paths = field(ink, "paths");
  if (!Array.isArray(paths) || !paths.length) return null;
  const size = sizeOf(field(ink, "sheet")) || sizeOf(page);
  const ky = size ? size.h / size.w : 1;
  const color = typeof field(ink, "color") === "string" ? field(ink, "color") : "";
  const strokes = [];
  const acc = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of paths) {
    const d = safeInkPath(typeof p === "string" ? p : field(p, "d"));
    if (!d || !foldPath(d, ky, acc)) continue;
    const own = typeof p === "string" ? null : field(p, "color");
    strokes.push({ d, color: typeof own === "string" && own ? own : color });
  }
  if (!strokes.length || !finite(acc[0])) return null;
  const w = acc[2] - acc[0];
  const h = acc[3] - acc[1];
  return { strokes, box: { x: acc[0], y: acc[1], w, h }, aspect: h > 0 ? (w > 0 ? w / h : 0) : Infinity, color, ky };
}

// The box the ink is drawn in: the strokes' box with a small pad that also holds a line's round caps.
export function inkViewBox(box) {
  const pad = Math.max(3, 0.04 * Math.max(box.w, box.h));
  return { x: box.x - pad, y: box.y - pad, w: box.w + 2 * pad, h: box.h + 2 * pad };
}

// The drawn size in CSS px for a box at most `width` wide and `maxH` tall, never above the ink's paper size.
export function inkDrawSize(box, { width = 240, maxH = INK_NOTE_MAX_H, natural = 1 } = {}) {
  const v = inkViewBox(box);
  const aspect = v.w / v.h;
  const nat = (v.w / INK_SPACE) * INK_NATURAL_PAGE_PX * natural;
  let w = Math.min(Number(width) > 0 ? Number(width) : 240, nat, maxH * aspect);
  let h = w / aspect;
  const side = Math.max(w, h);
  if (side < INK_MIN_SIDE) {
    w *= INK_MIN_SIDE / side;
    h *= INK_MIN_SIDE / side;
  }
  return { w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)), view: v };
}

// The pen line at a drawn scale (px per even unit), between 1 and 2.2 CSS px.
export function inkLineWidth(scale) {
  const px = INK_PEN_UNITS * (Number(scale) > 0 ? Number(scale) : 0);
  return r1(Math.min(INK_LINE_MAX, Math.max(INK_LINE_MIN, px)));
}

// inkSvg({ strokes, box }, { width, theme, maxH }) -> one <svg> string, one <path> per stroke (inside one <g> that
// moves the ink into its crop), cropped to the ink with a small pad. width: the most CSS px it may take; the height follows the ink's own shape, at most maxH. Colours go
// through readableInk for the theme; a line is 1 to 2.2 px at the drawn size (vector-effect keeps it there when CSS
// narrows the svg).
export function inkSvg(ink, { width = 240, theme = "light", maxH = INK_NOTE_MAX_H, natural = 1 } = {}) {
  if (!ink?.strokes?.length || !ink.box) return "";
  const size = inkDrawSize(ink.box, { width, maxH, natural });
  const v = size.view;
  const scale = size.w / v.w;
  const line = inkLineWidth(scale);
  const colors = new Map();
  const colorOf = (c) => {
    const key = c || "";
    if (!colors.has(key)) colors.set(key, { color: readableInk(key || DEFAULT_INK, theme), marker: isMarkerInk(key) });
    return colors.get(key);
  };
  const base = colorOf(ink.color);
  // The stored paths as they are, moved into the crop and stretched to the even space by one transform.
  const ky = Number(ink.ky) > 0 ? Number(ink.ky) : 1;
  let out = `<svg xmlns="http://www.w3.org/2000/svg" class="pxd-mgn-ink__svg" viewBox="0 0 ${r1(v.w)} ${r1(v.h)}" width="${size.w}" height="${size.h}" fill="none" stroke="${base.color}" stroke-width="${line}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><g transform="matrix(1 0 0 ${Math.round(ky * 1e5) / 1e5} ${r1(-v.x)} ${r1(-v.y)})">`;
  for (const s of ink.strokes) {
    const c = s.color && s.color !== ink.color ? colorOf(s.color) : base;
    let attrs = "";
    if (c !== base) attrs += ` stroke="${c.color}"`;
    if (c.marker) attrs += ` stroke-width="${r1(Math.min(8, line * INK_MARKER_FACTOR))}"`;
    out += `<path d="${s.d}"${attrs} vector-effect="non-scaling-stroke"/>`;
  }
  return `${out}</g></svg>`;
}

// ---- colour ----

function parseColor(value) {
  const s = String(value ?? "").trim().toLowerCase();
  if (ANNOT_HEX[s]) return parseColor(ANNOT_HEX[s]);
  let m = /^#([0-9a-f]{3,8})$/.exec(s);
  if (m && [3, 4, 6, 8].includes(m[1].length)) {
    let hex = m[1];
    if (hex.length <= 4) hex = [...hex].map((c) => c + c).join("");
    const n = (i) => parseInt(hex.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: hex.length === 8 ? n(6) / 255 : 1 };
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(s);
  if (m) {
    let a = m[4] == null ? 1 : parseFloat(m[4]);
    if (m[4]?.endsWith("%")) a /= 100;
    const c = (x) => Math.max(0, Math.min(255, Math.round(Number(x))));
    return { r: c(m[1]), g: c(m[2]), b: c(m[3]), a: Math.max(0, Math.min(1, a)) };
  }
  return null;
}

const lin = (c) => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
export function luminanceOf({ r, g, b }) {
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
export function contrastOf(a, b) {
  const x = typeof a === "string" ? parseColor(a) : a;
  const y = typeof b === "string" ? parseColor(b) : b;
  if (!x || !y) return 0;
  const l1 = luminanceOf(x);
  const l2 = luminanceOf(y);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function toHsl({ r, g, b }) {
  const R = r / 255;
  const G = g / 255;
  const B = b / 255;
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === R) h = (G - B) / d + (G < B ? 6 : 0);
  else if (max === G) h = (B - R) / d + 2;
  else h = (R - G) / d + 4;
  return { h: h / 6, s, l };
}
function fromHsl({ h, s, l }) {
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v };
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const ch = (t) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return { r: Math.round(ch(h + 1 / 3) * 255), g: Math.round(ch(h) * 255), b: Math.round(ch(h - 1 / 3) * 255) };
}
const hex2 = (n) => n.toString(16).padStart(2, "0");
function cssOf({ r, g, b }, a) {
  if (a < 1) return `rgba(${r}, ${g}, ${b}, ${Math.round(a * 1000) / 1000})`;
  return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
}
const worstContrast = (rgb, surfaces) => Math.min(...surfaces.map((s) => contrastOf(rgb, s)));

// A colour with alpha is a highlighter stroke: drawn wider, and it keeps its translucency.
export function isMarkerInk(colour) {
  const c = parseColor(colour);
  return Boolean(c && c.a < 1);
}

// readableInk(colour, theme) -> CSS colour: the pen's colour, moved only as far as it must be to read
// on the note surface of that theme (at least 3 to 1 on every surface in INK_SURFACES). The hue and saturation stay:
// a navy line becomes a light blue in the dark theme, a pale yellow line a dark gold in the light one. A highlighter
// stroke keeps its alpha.
const readableMemo = new Map();
export function readableInk(colour, theme = "light") {
  const memo = `${theme === "dark" ? "d" : "l"}|${colour}`;
  const known = readableMemo.get(memo);
  if (known) return known;
  const out = readableInkOf(colour, theme);
  if (readableMemo.size > 256) readableMemo.clear();
  readableMemo.set(memo, out);
  return out;
}
function readableInkOf(colour, theme) {
  const dark = theme === "dark";
  const parsed = parseColor(colour) || parseColor(DEFAULT_INK);
  const alpha = parsed.a;
  const rgb = { r: parsed.r, g: parsed.g, b: parsed.b };
  const surfaces = INK_SURFACES[dark ? "dark" : "light"];
  if (worstContrast(rgb, surfaces) >= INK_MIN_CONTRAST) return cssOf(rgb, alpha);
  const hsl = toHsl(rgb);
  // Lightness only, by halving: dark theme moves up toward white, light theme down toward black.
  let lo = dark ? hsl.l : 0;
  let hi = dark ? 1 : hsl.l;
  let best = fromHsl({ ...hsl, l: dark ? 1 : 0 });
  for (let i = 0; i < 18; i += 1) {
    const mid = (lo + hi) / 2;
    const c = fromHsl({ ...hsl, l: mid });
    const ok = worstContrast(c, surfaces) >= INK_TARGET;
    if (ok) {
      best = c;
      if (dark) hi = mid;
      else lo = mid;
    } else if (dark) lo = mid;
    else hi = mid;
  }
  return cssOf(best, alpha);
}
