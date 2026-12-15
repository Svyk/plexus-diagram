// Synthetic photos of marked-up printed sheets for the lift tests and bench. Everything is drawn here from a seed:
// a page of fake typeset text, pen strokes, highlighter bands, the corner marks and sheet code, then a camera view
// (tilt up to 25 degrees, roll, offset) over a table, a lighting gradient, paper tint, noise and JPEG q70 artefacts
// (a real 8 x 8 DCT quantise at the q70 tables, 4:2:0 chroma; only the lossless entropy coding is left out).
// Ground truth is kept: mark centres in photo pixels, the pen mask, the highlighter bands.

import { MARK_LAYOUT, codeCells, encodeSheetCode, markCenters } from "../../src/model/lift/marks.js";

export const LETTER = Object.freeze({ w: 215.9, h: 279.4 });

export function rng(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Marker inks as printed-paper multipliers; close to, not copied from, the lift's own table.
export const MARKERS = Object.freeze({
  yellow: [255, 238, 80],
  green: [160, 235, 130],
  blue: [130, 200, 252],
  pink: [252, 150, 205],
  purple: [195, 160, 242],
  orange: [255, 178, 90],
  red: [252, 115, 112],
});
const PENS = [[25, 25, 35], [28, 48, 150], [185, 30, 40]];
const PRINT = [22, 22, 26];

// Glyph strokes in a unit x-height box (x right, y down from the x-height line; 1 = baseline).
const GLYPHS = [
  [[0, 0, 0.18, 1], [0, 0, 1, 0.16], [0.82, 0, 0.18, 1]],
  [[0, 0, 0.18, 1], [0.82, 0, 0.18, 1], [0, 0, 1, 0.16], [0, 0.84, 1, 0.16]],
  [[0.4, -0.55, 0.2, 1.55]],
  [[0, 0, 0.18, 1], [0, 0, 1, 0.16], [0, 0.44, 1, 0.14], [0, 0.84, 1, 0.16]],
  [[0.4, 0.1, 0.2, 0.9], [0.4, -0.35, 0.2, 0.2]],
  [[0, 0, 0.18, 1], [0, 0, 1, 0.16], [0, 0.84, 1, 0.16]],
  [[0, 0, 0.18, 1.5], [0, 0, 1, 0.16], [0.82, 0, 0.18, 0.6], [0, 0.5, 1, 0.14]],
  [[0, 0, 0.18, 1], [0, 0, 0.8, 0.16]],
  [[0.4, -0.5, 0.2, 1.5], [0.05, 0, 0.9, 0.15]],
  [[0, 0, 1, 0.16], [0, 0.44, 1, 0.14], [0, 0.84, 1, 0.16], [0, 0, 0.18, 0.5], [0.82, 0.5, 0.18, 0.5]],
];

function pushRect(list, x, y, w, h) { list.push(x, y, w, h); }

// A sheet: text lines, words, glyph rectangles, an optional grey figure, pen strokes and highlighter bands, in mm.
export function makeSheet(seed, opts = {}) {
  const R = rng(seed * 7919 + 17);
  const size = opts.size || LETTER;
  const sheet = { w: size.w, h: size.h, id: 1 + Math.floor(R() * ((1 << 20) - 2)) };
  const rects = [];
  const lines = [];
  const left = 26;
  const right = sheet.w - 26;
  const top = 28;
  const bottom = sheet.h - 34;
  const pitch = 5.2;
  const xh = 1.75;
  let figure = null;
  if (R() < 0.4) {
    const fy = top + 40 + R() * 80;
    figure = { x: left + 10, y: fy, w: right - left - 20, h: 34 };
  }
  let y = top;
  let lineInPara = 0;
  let paraLen = 4 + Math.floor(R() * 6);
  // opts.sparse: no body text, only the table (opts.table, default on when sparse): a thin strip of small text.
  // opts.table: { y, rows, cols } in mm / counts: a ruled table (0.25 mm rules around every cell) of small text;
  // each row is one entry of `lines`, its cells the `words`. desc.table keeps the geometry.
  let table = null;
  const tableOpt = opts.table || (opts.sparse ? {} : null);
  if (tableOpt) {
    const rows = tableOpt.rows ?? 3;
    const cols = tableOpt.cols ?? 5;
    const rowH = 5;
    const ty = tableOpt.y ?? 120;
    const tx0 = left + 8;
    const tx1 = right - 8;
    const colW = (tx1 - tx0) / cols;
    const rule = 0.25;
    const sxh = 1.3;
    table = { x0: tx0, x1: tx1, y0: ty, y1: ty + rows * rowH, rows, cols, rowH, rule, colX: [], lines: [] };
    for (let c = 0; c <= cols; c += 1) {
      table.colX.push(tx0 + c * colW);
      pushRect(rects, tx0 + c * colW - rule / 2, ty - rule / 2, rule, rows * rowH + rule);
    }
    for (let r = 0; r <= rows; r += 1) pushRect(rects, tx0, ty + r * rowH - rule / 2, tx1 - tx0, rule);
    for (let r = 0; r < rows; r += 1) {
      const base = ty + r * rowH + rowH / 2 + sxh / 2;
      const words = [];
      for (let c = 0; c < cols; c += 1) {
        let x = tx0 + c * colW + 1.2;
        const end = x + (colW - 2.4) * (0.45 + R() * 0.5);
        const wx0 = x;
        while (x < end) {
          const gw = 0.9 + R() * 0.4;
          for (const [gx, gy, ww, hh] of GLYPHS[Math.floor(R() * GLYPHS.length)]) {
            pushRect(rects, x + gx * gw * 0.85, base - sxh + gy * sxh, Math.max(0.25, ww * gw * 0.85), Math.max(0.22, hh * sxh));
          }
          x += gw + 0.2;
        }
        words.push({ x0: wx0, x1: x - 0.2 });
      }
      table.lines.push({ top: base - sxh * 1.6, base, bottom: base + sxh * 0.6, words, row: r });
    }
  }
  while (!opts.sparse && y + pitch < bottom) {
    if (table && y + pitch > table.y0 - 4 && y < table.y1 + 4) { y = table.y1 + 6; continue; }
    if (figure && y + pitch > figure.y - 3 && y < figure.y + figure.h + 3) { y = figure.y + figure.h + 6; continue; }
    const base = y + 3.6;
    const short = lineInPara === paraLen - 1;
    const end = short ? left + (right - left) * (0.3 + R() * 0.5) : right;
    let x = left + (lineInPara === 0 ? 5 : 0);
    const words = [];
    while (x < end - 4) {
      const n = 2 + Math.floor(R() * 7);
      const wx0 = x;
      for (let g = 0; g < n && x < end - 1.5; g += 1) {
        const gw = 1.25 + R() * 0.55;
        for (const [gx, gy, ww, hh] of GLYPHS[Math.floor(R() * GLYPHS.length)]) {
          pushRect(rects, x + gx * gw * 0.85, base - xh + gy * xh, Math.max(0.3, ww * gw * 0.85), Math.max(0.28, hh * xh));
        }
        x += gw + 0.25;
      }
      words.push({ x0: wx0, x1: x - 0.25 });
      x += 1.3 + R() * 0.4;
    }
    lines.push({ top: base - xh * 1.6, base, bottom: base + xh * 0.6, words });
    y += pitch;
    lineInPara += 1;
    if (lineInPara >= paraLen) { lineInPara = 0; paraLen = 4 + Math.floor(R() * 6); y += pitch * 0.8; }
  }

  if (table) {
    lines.push(...table.lines);
    lines.sort((a, b) => a.base - b.base);
  }
  // Highlighter bands over runs of words.
  const highlights = [];
  const names = Object.keys(MARKERS);
  // opts.table.band (row index): one band across that whole table row, over every vertical rule.
  if (table && Number.isInteger(tableOpt.band)) {
    const r0 = table.y0 + tableOpt.band * table.rowH;
    highlights.push({ color: tableOpt.bandColor || "yellow", x0: table.x0 + 0.6, x1: table.x1 - 0.6, y0: r0 + 0.7, y1: r0 + table.rowH - 0.7, wobble: R() * 1000, table: true });
  }
  const nh = opts.highlights ?? 2 + Math.floor(R() * 3);
  const usedLines = new Set();
  for (let k = 0; k < nh && lines.length; k += 1) {
    let li = Math.floor(R() * lines.length);
    for (let tries = 0; tries < 10 && (usedLines.has(li) || usedLines.has(li - 1) || usedLines.has(li + 1)); tries += 1) li = Math.floor(R() * lines.length);
    usedLines.add(li);
    const line = lines[li];
    if (line.words.length < 2) continue;
    const a = Math.floor(R() * (line.words.length - 1));
    const b = Math.min(line.words.length - 1, a + 1 + Math.floor(R() * 6));
    const color = names[Math.floor(R() * names.length)];
    highlights.push({
      color,
      x0: line.words[a].x0 - 0.8,
      x1: line.words[b].x1 + 0.8,
      y0: line.base - xh * 1.9,
      y1: line.base + xh * 0.75,
      wobble: R() * 1000,
    });
  }

  // Pen strokes.
  const pens = [];
  const np = opts.pens ?? 3 + Math.floor(R() * 4);
  const pick = (arr) => arr[Math.floor(R() * arr.length)];
  const sample = (fn, len, step = 0.25) => {
    const n = Math.max(2, Math.ceil(len / step));
    const pts = [];
    for (let i = 0; i <= n; i += 1) pts.push(fn(i / n));
    return pts;
  };
  for (let k = 0; k < np; k += 1) {
    const color = pick(PENS);
    const width = 0.6 + R() * 0.5;
    const kind = Math.floor(R() * 5);
    const line = lines[Math.floor(R() * lines.length)];
    let pts;
    if (kind === 0 && line.words.length > 1) {
      const a = Math.floor(R() * (line.words.length - 1));
      const x0 = line.words[a].x0;
      const x1 = line.words[Math.min(line.words.length - 1, a + 1 + Math.floor(R() * 4))].x1;
      const y0 = line.base + 1.3;
      const tilt = (R() - 0.5) * 1.2;
      const ph = R() * 6;
      pts = sample((t) => ({ x: x0 + (x1 - x0) * t, y: y0 + tilt * t + 0.25 * Math.sin(ph + t * 9) }), x1 - x0);
    } else if (kind === 1 && line.words.length) {
      const wd = pick(line.words);
      const cx = (wd.x0 + wd.x1) / 2;
      const cy = line.base - xh * 0.5;
      const rx = (wd.x1 - wd.x0) / 2 + 2 + R();
      const ry = 3.1 + R() * 0.6;
      const t0 = R() * 6.28;
      pts = sample((t) => {
        const a = t0 + t * 6.28 * 1.08;
        const jr = 1 + 0.05 * Math.sin(a * 3 + t0);
        return { x: cx + rx * jr * Math.cos(a), y: cy + ry * jr * Math.sin(a) };
      }, 2 * Math.PI * Math.max(rx, ry));
    } else if (kind === 2) {
      // A handwritten note in the side or top margin: a looped trochoid.
      const side = R();
      let x0, y0, len;
      if (side < 0.4) { x0 = 3.5; y0 = 40 + R() * (sheet.h - 100); len = 17; }
      else if (side < 0.8) { x0 = sheet.w - 22.5; y0 = 40 + R() * (sheet.h - 100); len = 17; }
      else { x0 = 40 + R() * 60; y0 = 13 + R() * 6; len = 60 + R() * 40; }
      const v = 1;
      const a = 0.9 + R() * 0.3;
      const b = 1.4 + R() * 0.4;
      const om = 1.6 + R() * 0.4;
      const T = len;
      pts = sample((t) => {
        const s = t * T;
        return { x: x0 + v * s - a * Math.sin(om * s), y: y0 - b * Math.cos(om * s) + 0.3 * Math.sin(s * 0.3) };
      }, len * 3, 0.2);
    } else if (kind === 3) {
      // A bar in the margin beside a paragraph.
      const xL = R() < 0.5 ? 18.5 + R() * 3 : sheet.w - 21.5 + R() * 3;
      const ya = line.top;
      const yb = Math.min(sheet.h - 40, ya + 12 + R() * 25);
      pts = sample((t) => ({ x: xL + 0.4 * Math.sin(t * 5), y: ya + (yb - ya) * t }), yb - ya);
    } else {
      // An arrow from the margin to a word.
      const wd = line.words.length ? pick(line.words) : { x0: 60, x1: 70 };
      const tx = wd.x0 - 0.5;
      const ty = line.base - xh * 0.5;
      const sx = 5 + R() * 10;
      const sy = ty + (R() - 0.5) * 30;
      const shaft = sample((t) => ({ x: sx + (tx - sx) * t, y: sy + (ty - sy) * t + 1.5 * Math.sin(t * 3.14) }), Math.hypot(tx - sx, ty - sy));
      pens.push({ color, width, points: shaft });
      const ang = Math.atan2(ty - sy, tx - sx);
      for (const d of [2.6, -2.6]) {
        const hx = tx - 3 * Math.cos(ang + d / 6);
        const hy = ty - 3 * Math.sin(ang + d / 6);
        pts = sample((t) => ({ x: tx + (hx - tx) * t, y: ty + (hy - ty) * t }), 3);
        pens.push({ color, width, points: pts });
      }
      continue;
    }
    pens.push({ color, width, points: pts });
  }
  // Pen over highlighter (opts.penOverHighlight): each band gets a coloured stroke written across it, a zigzag
  // through the band and a line struck along its middle, so ink and marker overlap.
  if (opts.penOverHighlight) {
    for (const hl of highlights) {
      const color = PENS[1 + Math.floor(R() * (PENS.length - 1))];
      const width = 0.6 + R() * 0.4;
      const x0 = hl.x0 + 2;
      const x1 = Math.min(hl.x1 - 2, x0 + 30);
      const ya = hl.y0 + 0.8;
      const yb = hl.y1 - 0.8;
      pens.push({ color, width, points: sample((t) => ({ x: x0 + (x1 - x0) * t, y: ya + (yb - ya) * (0.5 + 0.5 * Math.sin(t * 6 * Math.PI)) }), (x1 - x0) * 3) });
      pens.push({ color, width, points: sample((t) => ({ x: x0 + (hl.x1 - 2 - x0) * t, y: (ya + yb) / 2 + 0.2 * Math.sin(t * 7) }), hl.x1 - 2 - x0) });
    }
  }
  return { sheet, rects: Float32Array.from(rects), lines, figure, highlights, pens, table };
}

// ---- rasterising ----

function compositeRect(data, W, H, sx, sy, r, color, alpha) {
  const ax = r[0] * sx, ay = r[1] * sy, bx = (r[0] + r[2]) * sx, by = (r[1] + r[3]) * sy;
  const x0 = Math.max(0, Math.floor(ax)), x1 = Math.min(W, Math.ceil(bx));
  const y0 = Math.max(0, Math.floor(ay)), y1 = Math.min(H, Math.ceil(by));
  for (let y = y0; y < y1; y += 1) {
    const cy = Math.min(by, y + 1) - Math.max(ay, y);
    if (cy <= 0) continue;
    for (let x = x0; x < x1; x += 1) {
      const cx = Math.min(bx, x + 1) - Math.max(ax, x);
      if (cx <= 0) continue;
      const a = cx * cy * alpha;
      const k = (y * W + x) * 4;
      data[k] = data[k] * (1 - a) + color[0] * a;
      data[k + 1] = data[k + 1] * (1 - a) + color[1] * a;
      data[k + 2] = data[k + 2] * (1 - a) + color[2] * a;
    }
  }
}

// Coverage of one stroke: { x0, y0, w, h, cov } in pixels.
function strokeCoverage(points, widthMm, W, H, sx, sy) {
  const r = (widthMm / 2) * (sx + sy) / 2;
  const pts = points.map((p) => ({ x: p.x * sx, y: p.y * sy }));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  x0 = Math.max(0, Math.floor(x0 - r - 2)); y0 = Math.max(0, Math.floor(y0 - r - 2));
  x1 = Math.min(W, Math.ceil(x1 + r + 2)); y1 = Math.min(H, Math.ceil(y1 + r + 2));
  const w = Math.max(0, x1 - x0);
  const h = Math.max(0, y1 - y0);
  const cov = new Float32Array(w * h);
  for (let k = 0; k + 1 < pts.length; k += 1) {
    const a = pts[k], b = pts[k + 1];
    const ex0 = Math.max(x0, Math.floor(Math.min(a.x, b.x) - r - 1)), ex1 = Math.min(x1, Math.ceil(Math.max(a.x, b.x) + r + 1));
    const ey0 = Math.max(y0, Math.floor(Math.min(a.y, b.y) - r - 1)), ey1 = Math.min(y1, Math.ceil(Math.max(a.y, b.y) + r + 1));
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = dx * dx + dy * dy || 1e-9;
    for (let y = ey0; y < ey1; y += 1) for (let x = ex0; x < ex1; x += 1) {
      const px = x + 0.5, py = y + 0.5;
      let t = ((px - a.x) * dx + (py - a.y) * dy) / len;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(a.x + t * dx - px, a.y + t * dy - py);
      const c = Math.max(0, Math.min(1, r - d + 0.5));
      const i = (y - y0) * w + (x - x0);
      if (c > cov[i]) cov[i] = c;
    }
  }
  return { x0, y0, w, h, cov };
}

// Render the sheet at W x H pixels. parts: { text, figure, highlights, pens, marks } (all true by default).
export function renderSheet(desc, W, H, parts = {}) {
  const p = { text: true, figure: true, highlights: true, pens: true, marks: true, ...parts };
  const sx = W / desc.sheet.w;
  const sy = H / desc.sheet.h;
  const data = new Float32Array(W * H * 4).fill(255);
  if (p.figure && desc.figure) {
    const f = desc.figure;
    compositeRect(data, W, H, sx, sy, [f.x, f.y, f.w, f.h], [205, 205, 210], 1);
    for (let k = 0; k < 6; k += 1) compositeRect(data, W, H, sx, sy, [f.x + 4 + k * (f.w - 10) / 6, f.y + f.h - 4 - k * 4, 5, 4 + k * 4 - 1], [70, 90, 130], 1);
    compositeRect(data, W, H, sx, sy, [f.x, f.y, f.w, 0.35], PRINT, 1);
    compositeRect(data, W, H, sx, sy, [f.x, f.y + f.h - 0.35, f.w, 0.35], PRINT, 1);
  }
  if (p.text) {
    const r = desc.rects;
    for (let i = 0; i < r.length; i += 4) compositeRect(data, W, H, sx, sy, [r[i], r[i + 1], r[i + 2], r[i + 3]], PRINT, 0.97);
  }
  if (p.highlights) {
    for (const hl of desc.highlights) {
      const ink = MARKERS[hl.color];
      const x0 = Math.max(0, Math.floor(hl.x0 * sx)), x1 = Math.min(W, Math.ceil(hl.x1 * sx));
      for (let x = x0; x < x1; x += 1) {
        const xm = (x + 0.5) / sx;
        const wob = 0.18 * Math.sin(hl.wobble + xm * 0.9) + 0.1 * Math.sin(hl.wobble * 2 + xm * 2.3);
        const ya = (hl.y0 + wob) * sy, yb = (hl.y1 + wob) * sy;
        const cxv = Math.min(hl.x1 * sx, x + 1) - Math.max(hl.x0 * sx, x);
        for (let y = Math.max(0, Math.floor(ya)); y < Math.min(H, Math.ceil(yb)); y += 1) {
          const c = Math.max(0, Math.min(1, cxv)) * Math.max(0, Math.min(yb, y + 1) - Math.max(ya, y)) * 0.92;
          const k = (y * W + x) * 4;
          for (let ch = 0; ch < 3; ch += 1) data[k + ch] *= 1 - c + c * ink[ch] / 255;
        }
      }
    }
  }
  if (p.pens) {
    for (const pen of desc.pens) {
      const s = strokeCoverage(pen.points, pen.width, W, H, sx, sy);
      for (let y = 0; y < s.h; y += 1) for (let x = 0; x < s.w; x += 1) {
        const a = s.cov[y * s.w + x] * 0.96;
        if (!a) continue;
        const k = ((y + s.y0) * W + x + s.x0) * 4;
        for (let ch = 0; ch < 3; ch += 1) data[k + ch] = data[k + ch] * (1 - a) + pen.color[ch] * a;
      }
    }
  }
  if (p.marks) {
    const m = MARK_LAYOUT.module;
    const half = (MARK_LAYOUT.finder * m) / 2;
    for (const c of markCenters(desc.sheet)) {
      compositeRect(data, W, H, sx, sy, [c.x - half, c.y - half, 2 * half, 2 * half], [0, 0, 0], 1);
      compositeRect(data, W, H, sx, sy, [c.x - half + m, c.y - half + m, 2 * half - 2 * m, 2 * half - 2 * m], [255, 255, 255], 1);
      compositeRect(data, W, H, sx, sy, [c.x - half + 2 * m, c.y - half + 2 * m, 2 * half - 4 * m, 2 * half - 4 * m], [0, 0, 0], 1);
    }
    const bits = encodeSheetCode(desc.sheet.id).slice();
    // A damaged code (a smudge or a fold over one cell) for the codeOk-false cases.
    if (Number.isInteger(p.codeFlip)) bits[p.codeFlip] = bits[p.codeFlip] ? 0 : 1;
    codeCells(desc.sheet).forEach((cell, i) => {
      if (bits[i]) compositeRect(data, W, H, sx, sy, [cell.x, cell.y, cell.w, cell.h], [0, 0, 0], 1);
    });
  }
  const out = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < out.length; i += 1) out[i] = data[i];
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  return { width: W, height: H, data: out };
}

// Pen pixels (coverage over one half) at W x H.
export function renderPenMask(desc, W, H) {
  const sx = W / desc.sheet.w;
  const sy = H / desc.sheet.h;
  const mask = new Uint8Array(W * H);
  for (const pen of desc.pens) {
    const s = strokeCoverage(pen.points, pen.width, W, H, sx, sy);
    for (let y = 0; y < s.h; y += 1) for (let x = 0; x < s.w; x += 1) {
      if (s.cov[y * s.w + x] > 0.5) mask[(y + s.y0) * W + x + s.x0] = 1;
    }
  }
  return mask;
}

// Pixels where pen cannot be told from print: printed dark pixels grown by `grow` pixels.
export function printMask(desc, W, H, grow = 2) {
  const img = renderSheet(desc, W, H, { highlights: false, pens: false, marks: false });
  const dark = new Uint8Array(W * H);
  for (let i = 0; i < dark.length; i += 1) {
    const k = i * 4;
    if (0.299 * img.data[k] + 0.587 * img.data[k + 1] + 0.114 * img.data[k + 2] < 160) dark[i] = 1;
  }
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    if (!dark[y * W + x]) continue;
    for (let dy = -grow; dy <= grow; dy += 1) for (let dx = -grow; dx <= grow; dx += 1) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < W && yy < H) out[yy * W + xx] = 1;
    }
  }
  return out;
}

// A renderOriginal for liftPhoto: the sheet without marks, pens or highlighter, cached per size.
export function originalRenderer(desc) {
  const cache = new Map();
  return (W, H) => {
    const key = `${W}x${H}`;
    if (!cache.has(key)) cache.set(key, renderSheet(desc, W, H, { highlights: false, pens: false, marks: false }));
    return cache.get(key);
  };
}

// ---- camera ----

function rotation(tiltDeg, axisDeg, rollDeg) {
  const t = (tiltDeg * Math.PI) / 180;
  const ax = Math.cos((axisDeg * Math.PI) / 180);
  const ay = Math.sin((axisDeg * Math.PI) / 180);
  const c = Math.cos(t), s = Math.sin(t), C = 1 - c;
  const Rt = [
    c + ax * ax * C, ax * ay * C, ay * s,
    ay * ax * C, c + ay * ay * C, -ax * s,
    -ay * s, ax * s, c,
  ];
  const r = (rollDeg * Math.PI) / 180;
  const Rz = [Math.cos(r), -Math.sin(r), 0, Math.sin(r), Math.cos(r), 0, 0, 0, 1];
  const out = new Array(9).fill(0);
  for (let i = 0; i < 3; i += 1) for (let j = 0; j < 3; j += 1) for (let k = 0; k < 3; k += 1) out[i * 3 + j] += Rz[i * 3 + k] * Rt[k * 3 + j];
  return out;
}

function camera(desc, W, H, R, opts) {
  const f = Math.max(W, H) * (0.9 + R() * 0.3);
  const tilt = (opts.tiltMax ?? 25) * (opts.tiltFixed ? 1 : R());
  const rot = rotation(tilt, R() * 360, (R() - 0.5) * 2 * (opts.rollMax ?? 8));
  const { w, h } = desc.sheet;
  const fill = opts.fill ?? 0.78 + R() * 0.1;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const Z = (f * Math.max(h / H, w / W)) / (fill * (1 - attempt * 0.03));
    const T = [(R() - 0.5) * 0.06 * w, (R() - 0.5) * 0.06 * h, Z];
    const project = (X, Y) => {
      const qx = X - w / 2, qy = Y - h / 2;
      const px = rot[0] * qx + rot[1] * qy + T[0];
      const py = rot[3] * qx + rot[4] * qy + T[1];
      const pz = rot[6] * qx + rot[7] * qy + T[2];
      return { x: (f * px) / pz + W / 2, y: (f * py) / pz + H / 2 };
    };
    const corners = [project(0, 0), project(w, 0), project(w, h), project(0, h)];
    if (corners.every((p) => p.x > W * 0.02 && p.y > H * 0.02 && p.x < W * 0.98 && p.y < H * 0.98)) {
      return { f, rot, T, project, tilt };
    }
  }
  throw new Error("camera: sheet does not fit");
}

// 8 x 8 DCT quantise / dequantise at JPEG quality q with 4:2:0 chroma, in place.
const Q_LUMA = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const Q_CHROMA = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99];
const COS = (() => {
  const c = new Float64Array(64);
  for (let k = 0; k < 8; k += 1) for (let n = 0; n < 8; n += 1) c[k * 8 + n] = (k === 0 ? Math.SQRT1_2 : 1) * 0.5 * Math.cos(((2 * n + 1) * k * Math.PI) / 16);
  return c;
})();

function quantisePlane(plane, w, h, q) {
  const blk = new Float64Array(64);
  const tmp = new Float64Array(64);
  for (let by = 0; by < h; by += 8) for (let bx = 0; bx < w; bx += 8) {
    for (let y = 0; y < 8; y += 1) for (let x = 0; x < 8; x += 1) {
      const yy = Math.min(h - 1, by + y), xx = Math.min(w - 1, bx + x);
      blk[y * 8 + x] = plane[yy * w + xx] - 128;
    }
    for (let y = 0; y < 8; y += 1) for (let k = 0; k < 8; k += 1) {
      let s = 0;
      for (let n = 0; n < 8; n += 1) s += COS[k * 8 + n] * blk[y * 8 + n];
      tmp[y * 8 + k] = s;
    }
    for (let k = 0; k < 8; k += 1) for (let x = 0; x < 8; x += 1) {
      let s = 0;
      for (let n = 0; n < 8; n += 1) s += COS[k * 8 + n] * tmp[n * 8 + x];
      blk[k * 8 + x] = Math.round(s / q[k * 8 + x]) * q[k * 8 + x];
    }
    for (let n = 0; n < 8; n += 1) for (let x = 0; x < 8; x += 1) {
      let s = 0;
      for (let k = 0; k < 8; k += 1) s += COS[k * 8 + n] * blk[k * 8 + x];
      tmp[n * 8 + x] = s;
    }
    for (let y = 0; y < 8; y += 1) for (let n = 0; n < 8; n += 1) {
      let s = 0;
      for (let k = 0; k < 8; k += 1) s += COS[k * 8 + n] * tmp[y * 8 + k];
      const yy = by + y, xx = bx + n;
      if (yy < h && xx < w) plane[yy * w + xx] = s + 128;
    }
  }
}

export function jpegSim(img, quality = 70) {
  const { width: W, height: H, data } = img;
  const scaleQ = quality < 50 ? 5000 / quality : 200 - 2 * quality;
  const tab = (base) => base.map((v) => Math.max(1, Math.min(255, Math.floor((v * scaleQ + 50) / 100))));
  const ql = tab(Q_LUMA);
  const qc = tab(Q_CHROMA);
  const Y = new Float64Array(W * H);
  const cw = Math.ceil(W / 2), ch = Math.ceil(H / 2);
  const Cb = new Float64Array(cw * ch);
  const Cr = new Float64Array(cw * ch);
  const cnt = new Float64Array(cw * ch);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const k = (y * W + x) * 4;
    const r = data[k], g = data[k + 1], b = data[k + 2];
    Y[y * W + x] = 0.299 * r + 0.587 * g + 0.114 * b;
    const c = (y >> 1) * cw + (x >> 1);
    Cb[c] += -0.168736 * r - 0.331264 * g + 0.5 * b + 128;
    Cr[c] += 0.5 * r - 0.418688 * g - 0.081312 * b + 128;
    cnt[c] += 1;
  }
  for (let i = 0; i < Cb.length; i += 1) { Cb[i] /= cnt[i]; Cr[i] /= cnt[i]; }
  quantisePlane(Y, W, H, ql);
  quantisePlane(Cb, cw, ch, qc);
  quantisePlane(Cr, cw, ch, qc);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const k = (y * W + x) * 4;
    const c = (y >> 1) * cw + (x >> 1);
    const yy = Y[y * W + x], cb = Cb[c] - 128, cr = Cr[c] - 128;
    data[k] = yy + 1.402 * cr;
    data[k + 1] = yy - 0.344136 * cb - 0.714136 * cr;
    data[k + 2] = yy + 1.772 * cb;
  }
  return img;
}

// A photo of the marked-up sheet. opts: width, height (photo pixels), tiltMax (deg), jpeg (quality or 0), noise (sd),
// light (darkest lighting factor), marks (true), penOverHighlight (makeSheet: coloured pen across each band), codeFlip (index of one code cell drawn wrong), curl
// (peak paper bend in sheet units, 0). Returns { photo, truth: { corners, pageCorners, tilt, pxPerMm } }.
export function makePhoto(desc, opts = {}) {
  const R = rng((opts.seed ?? 1) * 104729 + 3);
  const W = opts.width || 1800;
  const H = opts.height || 2400;
  const cam = camera(desc, W, H, R, opts);
  const { w, h } = desc.sheet;
  // Paper curl (opts.curl, peak sheet units): the paper is not flat, so the sheet point seen where the flat page would
  // show (X, Y) is (X, Y) + bend(X, Y). Smooth, not affine, and zero along the paper edge.
  const curl = opts.curl || 0;
  const cR = curl ? rng((opts.seed ?? 1) * 7919 + 11) : null;
  const ph = curl ? [cR() * 6.283, cR() * 6.283, 0.7 + cR() * 0.6, 0.7 + cR() * 0.6] : null;
  const bend = (X, Y) => {
    if (!curl) return [0, 0];
    const sx = Math.sin((Math.PI * X) / w), sy = Math.sin((Math.PI * Y) / h);
    const env = sx * sy;
    return [
      curl * env * Math.sin((2 * Math.PI * Y) / h * ph[2] + ph[0]),
      curl * env * Math.cos((2 * Math.PI * X) / w * ph[3] + ph[1]),
    ];
  };
  // Where a sheet point shows on the flat page: solve q + bend(q) = c by fixed point.
  const seen = (c) => {
    let q = { x: c.x, y: c.y };
    for (let k = 0; k < 8; k += 1) {
      const [bx, by] = bend(q.x, q.y);
      q = { x: c.x - bx, y: c.y - by };
    }
    return q;
  };
  const corners = markCenters(desc.sheet).map((c) => seen(c)).map((q) => cam.project(q.x, q.y));
  const pageCorners = [cam.project(0, 0), cam.project(w, 0), cam.project(w, h), cam.project(0, h)];
  const pxPerMm = Math.hypot(pageCorners[3].x - pageCorners[0].x, pageCorners[3].y - pageCorners[0].y) / h;
  const sR = Math.min(16, pxPerMm * 1.3);
  const sheetW = Math.round(w * sR);
  const sheetH = Math.round(h * sR);
  const sheetImg = renderSheet(desc, sheetW, sheetH, { marks: opts.marks !== false, codeFlip: opts.codeFlip });
  const sd = sheetImg.data;
  const { f, rot, T } = cam;
  const n = [rot[2], rot[5], rot[8]];
  const nT = n[0] * T[0] + n[1] * T[1] + n[2] * T[2];
  const tint = opts.tint || [1, 0.975 - R() * 0.02, 0.9 + R() * 0.06];
  const lo = opts.light ?? 0.55 + R() * 0.25;
  const ga = R() * 6.283;
  const gx = Math.cos(ga), gy = Math.sin(ga);
  const noise = opts.noise ?? 3;
  const data = new Uint8ClampedArray(W * H * 4);
  const N = () => (R() + R() + R() - 1.5) * 2 * noise;
  for (let v = 0; v < H; v += 1) {
    for (let u = 0; u < W; u += 1) {
      const dx = (u + 0.5 - W / 2) / f, dy = (v + 0.5 - H / 2) / f;
      const t = nT / (n[0] * dx + n[1] * dy + n[2]);
      const Px = t * dx - T[0], Py = t * dy - T[1], Pz = t - T[2];
      let X = rot[0] * Px + rot[3] * Py + rot[6] * Pz + w / 2;
      let Y = rot[1] * Px + rot[4] * Py + rot[7] * Pz + h / 2;
      if (curl && X >= 0 && Y >= 0 && X < w && Y < h) {
        const [bx, by] = bend(X, Y);
        X += bx; Y += by;
      }
      const k = (v * W + u) * 4;
      const nu = (u / W - 0.5) * gx + (v / H - 0.5) * gy;
      const rr = ((u / W - 0.5) ** 2 + (v / H - 0.5) ** 2) * 2;
      const light = (lo + (1 - lo) * Math.max(0, Math.min(1, nu + 0.5))) * (1 - 0.12 * rr);
      let r, g, b;
      if (X >= 0 && Y >= 0 && X < w && Y < h) {
        const sxp = X * sR - 0.5, syp = Y * sR - 0.5;
        const x0 = Math.max(0, Math.min(sheetW - 1, Math.floor(sxp))), y0 = Math.max(0, Math.min(sheetH - 1, Math.floor(syp)));
        const x1 = Math.min(sheetW - 1, x0 + 1), y1 = Math.min(sheetH - 1, y0 + 1);
        const fx = Math.max(0, Math.min(1, sxp - x0)), fy = Math.max(0, Math.min(1, syp - y0));
        const s = (ch) => {
          const a = sd[(y0 * sheetW + x0) * 4 + ch], bb = sd[(y0 * sheetW + x1) * 4 + ch];
          const c = sd[(y1 * sheetW + x0) * 4 + ch], d = sd[(y1 * sheetW + x1) * 4 + ch];
          return (a + (bb - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
        };
        r = s(0) * tint[0]; g = s(1) * tint[1]; b = s(2) * tint[2];
        // Printer black is never quite black.
        r = 30 + r * (225 / 255); g = 30 + g * (225 / 255); b = 32 + b * (223 / 255);
      } else {
        const wood = 0.85 + 0.15 * Math.sin(u * 0.013 + Math.sin(v * 0.004) * 3);
        r = 96 * wood; g = 74 * wood; b = 58 * wood;
      }
      data[k] = r * light + N();
      data[k + 1] = g * light + N();
      data[k + 2] = b * light + N();
      data[k + 3] = 255;
    }
  }
  const photo = { width: W, height: H, data };
  if (opts.jpeg !== 0) jpegSim(photo, opts.jpeg || 70);
  return { photo, truth: { corners, pageCorners, tilt: cam.tilt, pxPerMm } };
}

// One full case: sheet, photo, ground truth and a renderOriginal.
export function makeCase(seed, opts = {}) {
  const desc = makeSheet(seed, opts);
  const portrait = opts.landscape === undefined ? rng(seed)() < 0.75 : !opts.landscape;
  const long = opts.long || 2400;
  const short = Math.round((long * 3) / 4);
  const { photo, truth } = makePhoto(desc, { ...opts, seed, width: portrait ? short : long, height: portrait ? long : short });
  return { desc, photo, truth, renderOriginal: originalRenderer(desc) };
}

// ---- scores ----

export function cornerError(found, truth) {
  let worst = 0;
  for (let i = 0; i < 4; i += 1) worst = Math.max(worst, Math.hypot(found[i].x - truth[i].x, found[i].y - truth[i].y));
  return worst;
}

// IoU of two masks, skipping pixels where skip is set.
export function maskIoU(a, b, skip) {
  let inter = 0, union = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (skip && skip[i]) continue;
    const x = a[i] ? 1 : 0, y = b[i] ? 1 : 0;
    inter += x & y;
    union += x | y;
  }
  return union ? inter / union : 1;
}

// Area F1 of highlight rectangles (sheet fractions) against the true bands, colour must match.
// Ink-pixel precision and recall (Nakai 2008, 3.5), pixels in skip left out, as { precision, recall }.
export function maskPR(found, truth, skip) {
  let tp = 0, fp = 0, fn = 0;
  for (let i = 0; i < truth.length; i += 1) {
    if (skip && skip[i]) continue;
    if (found[i] && truth[i]) tp += 1;
    else if (found[i]) fp += 1;
    else if (truth[i]) fn += 1;
  }
  return { precision: tp + fp ? tp / (tp + fp) : 1, recall: tp + fn ? tp / (tp + fn) : 1 };
}

export function highlightF1(rects, desc, grid = 1000) {
  const W = grid, H = Math.round((grid * desc.sheet.h) / desc.sheet.w);
  const truth = new Uint8Array(W * H);
  const found = new Uint8Array(W * H);
  const colorOf = new Array(desc.highlights.length);
  desc.highlights.forEach((hl, k) => {
    colorOf[k] = hl.color;
    const x0 = Math.round((hl.x0 / desc.sheet.w) * W), x1 = Math.round((hl.x1 / desc.sheet.w) * W);
    const y0 = Math.round((hl.y0 / desc.sheet.h) * H), y1 = Math.round((hl.y1 / desc.sheet.h) * H);
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) truth[y * W + x] = k + 1;
  });
  for (const r of rects) {
    const x0 = Math.round(r.x * W), x1 = Math.round((r.x + r.w) * W);
    const y0 = Math.round(r.y * H), y1 = Math.round((r.y + r.h) * H);
    for (let y = Math.max(0, y0); y < Math.min(H, y1); y += 1) for (let x = Math.max(0, x0); x < Math.min(W, x1); x += 1) {
      const t = truth[y * W + x];
      found[y * W + x] = t && colorOf[t - 1] === r.color ? 2 : found[y * W + x] === 2 ? 2 : 1;
    }
  }
  let tp = 0, fp = 0, fn = 0;
  for (let i = 0; i < truth.length; i += 1) {
    if (found[i] === 2) tp += 1;
    else if (found[i] === 1) fp += 1;
    if (truth[i] && found[i] !== 2) fn += 1;
  }
  if (!tp) return desc.highlights.length || rects.length ? 0 : 1;
  const p = tp / (tp + fp), r = tp / (tp + fn);
  return (2 * p * r) / (p + r);
}

// Re-render lifted strokes (sheet units, width per stroke) to a mask at W x H.
export function strokesMask(strokes, sheet, W, H) {
  const sx = W / sheet.w, sy = H / sheet.h;
  const mask = new Uint8Array(W * H);
  for (const st of strokes) {
    const pts = st.points.length === 1 ? [st.points[0], st.points[0]] : st.points;
    const s = strokeCoverage(pts, st.width, W, H, sx, sy);
    for (let y = 0; y < s.h; y += 1) for (let x = 0; x < s.w; x += 1) if (s.cov[y * s.w + x] > 0.5) mask[(y + s.y0) * W + x + s.x0] = 1;
  }
  return mask;
}
