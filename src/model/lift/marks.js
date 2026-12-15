// Shared with roam-plexus (src/vendor/lift/): keep byte for byte. Printed sheet marks: four corner finders and a
// 24-cell sheet code, their SVG, and finding them again in a photo.
//
// A sheet is { w, h, id } in sheet units (mm). Each corner carries a QR-style finder: a 7 x 7 module square, a white
// ring one module wide, a 3 x 3 core. Its outer edge sits MARK_LAYOUT.inset from the paper edge. The sheet code runs
// along the bottom margin between the two bottom finders, centred on their middle line: 24 cells, 20 data bits (the
// sheet id, most significant first) then 4 check bits (CRC-4, x^4 + x + 1, xor 0b0101 so a blank strip never reads).
// Corners are the finder centres, ordered TL TR BR BL.

import { boxBlur, toGray } from "./raster.js";

// H (row-major 3 x 3) applied to a point; kept local so this file stands alone.
function apply(H, p) {
  const d = H[6] * p.x + H[7] * p.y + H[8];
  return { x: (H[0] * p.x + H[1] * p.y + H[2]) / d, y: (H[3] * p.x + H[4] * p.y + H[5]) / d };
}

export const MARK_LAYOUT = Object.freeze({
  inset: 8,
  finder: 7,
  module: 1.5,
  codeCells: 24,
  dataBits: 20,
  checkBits: 4,
  crcPoly: 0x3,
  crcXor: 0x5,
  cellMax: 4,
  cellHeight: 2.5,
  codeGap: 3,
});

const SIZE = MARK_LAYOUT.finder * MARK_LAYOUT.module;
const HALF = SIZE / 2;
export const MAX_SHEET_ID = (1 << MARK_LAYOUT.dataBits) - 1;

const finite = (n) => typeof n === "number" && Number.isFinite(n);

// Finder centres in sheet units, TL TR BR BL.
export function markCenters(sheet) {
  const c = MARK_LAYOUT.inset + HALF;
  return [
    { x: c, y: c },
    { x: sheet.w - c, y: c },
    { x: sheet.w - c, y: sheet.h - c },
    { x: c, y: sheet.h - c },
  ];
}

// The 24 code cells, left to right, as { x, y, w, h } in sheet units.
export function codeCells(sheet) {
  const { inset, codeCells: n, cellMax, cellHeight, codeGap } = MARK_LAYOUT;
  const avail = sheet.w - 2 * (inset + SIZE + codeGap);
  const cw = Math.max(0.5, Math.min(cellMax, avail / n));
  const ch = Math.min(cellHeight, cw * 0.75);
  const x0 = sheet.w / 2 - (n * cw) / 2;
  const cy = sheet.h - inset - HALF;
  const out = [];
  for (let i = 0; i < n; i += 1) out.push({ x: x0 + i * cw, y: cy - ch / 2, w: cw, h: ch });
  return out;
}

// Areas a lift must ignore (the finders and the code strip), padded by pad sheet units.
export function markRects(sheet, pad = 1.5) {
  const out = markCenters(sheet).map((c) => ({ x: c.x - HALF - pad, y: c.y - HALF - pad, w: SIZE + 2 * pad, h: SIZE + 2 * pad }));
  const cells = codeCells(sheet);
  const a = cells[0];
  const b = cells[cells.length - 1];
  out.push({ x: a.x - pad, y: a.y - pad, w: b.x + b.w - a.x + 2 * pad, h: a.h + 2 * pad });
  return out;
}

// Areas a lift must leave out (L4-7): the four finders and the code strip, padded by opts.pad (1.5) sheet units, as
// { x, y, w, h } in sheet units. opts.place ({ dxL, dyL, dxR, dyR }, sheet units, from searchSheetCode) moves the strip
// where the code was found; opts.anySide (the code did not read, so which side holds it is not known) gives a strip
// on every side, each sized for that side's length.
export function markZones(sheet, opts = {}) {
  const pad = opts.pad ?? 1.5;
  const out = markCenters(sheet).map((c) => ({ x: c.x - HALF - pad, y: c.y - HALF - pad, w: SIZE + 2 * pad, h: SIZE + 2 * pad }));
  const cells = codeCells(sheet);
  const a = cells[0];
  const b = cells[cells.length - 1];
  const pl = opts.place || { dxL: 0, dyL: 0, dxR: 0, dyR: 0 };
  const x0 = a.x + Math.min(pl.dxL, 0) - pad;
  const x1 = b.x + b.w + Math.max(pl.dxR, 0) + pad;
  const y0 = a.y + Math.min(pl.dyL, pl.dyR) - pad;
  const y1 = a.y + a.h + Math.max(pl.dyL, pl.dyR) + pad;
  out.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  if (opts.anySide) {
    const turned = codeCells({ w: sheet.h, h: sheet.w });
    const ta = turned[0];
    const tb = turned[turned.length - 1];
    const c = MARK_LAYOUT.inset + HALF;
    const len = tb.x + tb.w - ta.x;
    // Top: the bottom strip mirrored; left and right: the turned sheet's strip along the long sides.
    out.push({ x: a.x - pad, y: c - a.h / 2 - pad, w: b.x + b.w - a.x + 2 * pad, h: a.h + 2 * pad });
    for (const x of [c, sheet.w - c]) out.push({ x: x - ta.h / 2 - pad, y: (sheet.h - len) / 2 - pad, w: ta.h + 2 * pad, h: len + 2 * pad });
  }
  return out;
}

function crc4(bits) {
  let reg = 0;
  for (const bit of bits) {
    const fb = ((reg >> 3) & 1) ^ (bit & 1);
    reg = (reg << 1) & 0xf;
    if (fb) reg ^= MARK_LAYOUT.crcPoly;
  }
  return reg ^ MARK_LAYOUT.crcXor;
}

// Sheet id (1..MAX_SHEET_ID) to 24 bits, data first. A bad id gives null.
export function encodeSheetCode(id) {
  if (!Number.isInteger(id) || id < 1 || id > MAX_SHEET_ID) return null;
  const bits = [];
  for (let i = MARK_LAYOUT.dataBits - 1; i >= 0; i -= 1) bits.push((id >> i) & 1);
  const check = crc4(bits);
  for (let i = MARK_LAYOUT.checkBits - 1; i >= 0; i -= 1) bits.push((check >> i) & 1);
  return bits;
}

// 24 bits back to { id, ok }. ok is false when the length or the check bits are wrong, or the id is 0.
export function decodeSheetCode(bits) {
  const { dataBits, checkBits } = MARK_LAYOUT;
  if (!bits || bits.length !== dataBits + checkBits) return { id: 0, ok: false };
  const data = Array.from(bits).slice(0, dataBits);
  let id = 0;
  for (const bit of data) id = id * 2 + (bit ? 1 : 0);
  let check = 0;
  for (let i = dataBits; i < dataBits + checkBits; i += 1) check = check * 2 + (bits[i] ? 1 : 0);
  const ok = id > 0 && check === crc4(data);
  return { id: ok ? id : 0, ok };
}

const num = (n) => String(Math.round(n * 1000) / 1000);

// SVG for the marks and the code, in sheet units. One <g>; finders are even-odd paths (square, hole, core).
export function renderMarks(sheet) {
  if (!sheet || !finite(sheet.w) || !finite(sheet.h)) return "";
  const m = MARK_LAYOUT.module;
  const parts = [];
  for (const c of markCenters(sheet)) {
    const sq = (half) => `M${num(c.x - half)} ${num(c.y - half)}h${num(2 * half)}v${num(2 * half)}h${num(-2 * half)}Z`;
    parts.push(`<path fill-rule="evenodd" d="${sq(HALF)}${sq(HALF - m)}${sq(HALF - 2 * m)}"/>`);
  }
  const bits = finite(sheet.id) ? encodeSheetCode(sheet.id) : null;
  if (bits) {
    codeCells(sheet).forEach((cell, i) => {
      if (bits[i]) parts.push(`<rect x="${num(cell.x)}" y="${num(cell.y)}" width="${num(cell.w)}" height="${num(cell.h)}"/>`);
    });
  }
  return `<g class="pxd-lift-marks" fill="#000" stroke="none">${parts.join("")}</g>`;
}

// ---- detection ----

// Run lengths l0..l4 look like 1:1:3:1:1 (QR finder), with room for blur and perspective.
function finderRatio(l0, l1, l2, l3, l4) {
  const total = l0 + l1 + l2 + l3 + l4;
  if (total < 7) return 0;
  const mod = total / 7;
  const tol = mod * 0.7;
  if (Math.abs(l0 - mod) > tol || Math.abs(l1 - mod) > tol || Math.abs(l3 - mod) > tol || Math.abs(l4 - mod) > tol) return 0;
  if (Math.abs(l2 - 3 * mod) > 2.2 * tol) return 0;
  return mod;
}

// Walk across the line through (at, from) in the other direction and measure the five runs. Returns
// { centre, total } or null. `get(i)` reads the binary value at position i along that line; n is its length.
function crossCheck(get, n, from, maxTotal) {
  if (!get(from)) return null;
  let a = from;
  while (a > 0 && get(a - 1)) a -= 1;
  let b = from;
  while (b < n - 1 && get(b + 1)) b += 1;
  const core = b - a + 1;
  let i = a - 1;
  let w1 = 0;
  while (i >= 0 && !get(i) && w1 <= maxTotal) { w1 += 1; i -= 1; }
  let r1 = 0;
  while (i >= 0 && get(i) && r1 <= maxTotal) { r1 += 1; i -= 1; }
  if (i < 0) return null;
  i = b + 1;
  let w2 = 0;
  while (i < n && !get(i) && w2 <= maxTotal) { w2 += 1; i += 1; }
  let r2 = 0;
  while (i < n && get(i) && r2 <= maxTotal) { r2 += 1; i += 1; }
  if (i >= n) return null;
  const mod = finderRatio(r1, w1, core, w2, r2);
  if (!mod) return null;
  return { centre: (a + b + 1) / 2, total: r1 + w1 + core + w2 + r2 };
}

function scanLines(bin, w, h, horizontal, maxTotal, hits) {
  const lines = horizontal ? h : w;
  const len = horizontal ? w : h;
  const starts = new Int32Array(len + 1);
  const lens = new Int32Array(len + 1);
  for (let line = 0; line < lines; line += 1) {
    const at = horizontal ? (i) => bin[line * w + i] : (i) => bin[i * w + line];
    let runs = 0;
    let first = at(0);
    let cur = first;
    let start = 0;
    for (let i = 1; i <= len; i += 1) {
      const v = i < len ? at(i) : -1;
      if (v !== cur) {
        starts[runs] = start;
        lens[runs] = i - start;
        runs += 1;
        start = i;
        cur = v;
      }
    }
    // Run k is black when (k even) === (first === 1).
    for (let k = first ? 0 : 1; k + 4 < runs; k += 2) {
      const mod = finderRatio(lens[k], lens[k + 1], lens[k + 2], lens[k + 3], lens[k + 4]);
      if (!mod) continue;
      const total = lens[k] + lens[k + 1] + lens[k + 2] + lens[k + 3] + lens[k + 4];
      if (total > maxTotal) continue;
      const c = starts[k + 2] + lens[k + 2] / 2;
      const ci = Math.floor(c);
      const get = horizontal ? (j) => bin[j * w + ci] : (j) => bin[ci * w + j];
      const other = horizontal ? h : w;
      const cross = crossCheck(get, other, line, maxTotal * 2);
      if (!cross) continue;
      if (cross.total < total * 0.45 || cross.total > total * 2.2) continue;
      const x = horizontal ? c : cross.centre;
      const y = horizontal ? cross.centre : c;
      hits.push(x, y, (total + cross.total) / 14);
    }
  }
}

function cluster(hits) {
  const out = [];
  for (let i = 0; i < hits.length; i += 3) {
    const x = hits[i];
    const y = hits[i + 1];
    const m = hits[i + 2];
    let found = null;
    for (const c of out) {
      const r = 2 * Math.max(m, c.m / c.n);
      if ((c.x / c.n - x) ** 2 + (c.y / c.n - y) ** 2 < r * r) { found = c; break; }
    }
    if (found) { found.x += x; found.y += y; found.m += m; found.n += 1; }
    else out.push({ x, y, m, n: 1 });
  }
  return out.map((c) => ({ x: c.x / c.n, y: c.y / c.n, module: c.m / c.n, hits: c.n }));
}

function quadArea(q) {
  let a = 0;
  for (let i = 0; i < 4; i += 1) {
    const p = q[i];
    const r = q[(i + 1) % 4];
    a += p.x * r.y - r.x * p.y;
  }
  return a / 2;
}

function convex(q) {
  let sign = 0;
  for (let i = 0; i < 4; i += 1) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const c = q[(i + 2) % 4];
    const cr = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (!cr) return false;
    const s = Math.sign(cr);
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
}

// Order four points TL TR BR BL by angle around their centroid (image y down).
export function orderCorners(pts) {
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  return [...pts].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
}

// Binary plane: 1 where the grey value is darker than 0.78 of its wide local mean (Bradley).
export function binarize(gray, w, h, radius = Math.max(8, Math.round(Math.max(w, h) / 24))) {
  const mean = boxBlur(gray, w, h, radius);
  const bin = new Uint8Array(w * h);
  for (let i = 0; i < bin.length; i += 1) bin[i] = gray[i] < mean[i] * 0.78 ? 1 : 0;
  return bin;
}

// How well a quad of finders fits a sheet (L4-5): each side's length in modules (over the mean module of its two
// finders, which perspective scales alike) against the sheet's finder spacing in modules, worst side, as a relative
// error; the smaller of the two ways round (the photo may be turned), or only as given when oneWay. Each corner of q
// carries its module (px). Infinity when no size is given.
export function quadFit(q, sizes, oneWay = false) {
  let best = Infinity;
  if (!sizes || !sizes.length) return best;
  const side = (i) => {
    const p = q[i];
    const r = q[(i + 1) % 4];
    return Math.hypot(p.x - r.x, p.y - r.y) / ((p.module + r.module) / 2);
  };
  const s = [0, 1, 2, 3].map(side);
  for (const size of sizes) {
    const c = markCenters(size);
    const ex = (c[1].x - c[0].x) / MARK_LAYOUT.module;
    const ey = (c[3].y - c[0].y) / MARK_LAYOUT.module;
    for (const [a, b] of oneWay ? [[ex, ey]] : [[ex, ey], [ey, ex]]) {
      const err = Math.max(Math.abs(s[0] / a - 1), Math.abs(s[2] / a - 1), Math.abs(s[1] / b - 1), Math.abs(s[3] / b - 1));
      if (err < best) best = err;
    }
  }
  return best;
}

// A quad fits a sheet size when every side is within this share of its length in modules.
export const QUAD_FIT_LIMIT = 0.25;

// Find the four corner finders. img is an image, or pass opts.gray (a plane of img's size); opts.sizes, the sheet
// sizes being tried ({ w, h } in sheet units). Returns { corners: [TL, TR, BR, BL] in image pixels, module (px),
// score 0..1, candidates, quads } or null. quads (L4-5) are the convex quads of consistent finders, best first, at
// most six, as { corners, modules (each corner's), module, fit (quadFit), area }: with sizes, those that fit one (fit under QUAD_FIT_LIMIT)
// come first, closest fit first, so a finder-like spot off the sheet that makes a larger quad is not taken over the
// sheet's own; the rest (and every quad when no size is given) follow, largest first. corners is quads[0]'s.
export function detectMarks(img, opts = {}) {
  const w = img.width;
  const h = img.height;
  const gray = opts.gray || toGray(img);
  const bin = binarize(gray, w, h);
  const maxTotal = Math.max(w, h) / 5;
  const hits = [];
  scanLines(bin, w, h, true, maxTotal, hits);
  scanLines(bin, w, h, false, maxTotal, hits);
  // A finder module is at least 1/800 of the photo's long side (a sheet filling under a third of the frame is not
  // read); smaller hits are print.
  const minModule = Math.max(2.5, Math.max(w, h) / 800);
  const all = cluster(hits).filter((c) => c.hits >= 3 && c.module >= minModule).sort((a, b) => b.hits - a.hits);
  const cands = all.slice(0, 10);
  if (cands.length < 4) return null;
  const quads = [];
  const n = cands.length;
  for (let a = 0; a < n; a += 1) for (let b = a + 1; b < n; b += 1) for (let c = b + 1; c < n; c += 1) for (let d = c + 1; d < n; d += 1) {
    const set = [cands[a], cands[b], cands[c], cands[d]];
    const mods = set.map((p) => p.module);
    if (Math.max(...mods) / Math.min(...mods) > 2.5) continue;
    const hitsMin = Math.min(...set.map((p) => p.hits));
    const hitsMax = Math.max(...set.map((p) => p.hits));
    if (hitsMin < hitsMax * 0.2) continue;
    const q = orderCorners(set);
    if (!convex(q)) continue;
    const area = Math.abs(quadArea(q));
    const meanMod = mods.reduce((s, v) => s + v, 0) / 4;
    // Neighbouring corners of a sheet from A5 to A3 are 60 to 300 modules apart.
    let bad = false;
    for (let i = 0; i < 4 && !bad; i += 1) {
      const p = q[i];
      const r = q[(i + 1) % 4];
      const side = Math.hypot(p.x - r.x, p.y - r.y) / meanMod;
      if (side < 60 || side > 300) bad = true;
    }
    if (bad) continue;
    quads.push({ q, area, meanMod, fit: quadFit(q, opts.sizes) });
  }
  if (!quads.length) return null;
  quads.sort((u, v) => {
    const fu = u.fit < QUAD_FIT_LIMIT, fv = v.fit < QUAD_FIT_LIMIT;
    if (fu !== fv) return fu ? -1 : 1;
    return fu ? u.fit - v.fit : v.area - u.area;
  });
  const best = quads[0];
  const score = best.q.reduce((s, p) => s + Math.min(1, p.hits / (3 * p.module)), 0) / 4;
  return {
    corners: best.q.map((p) => ({ x: p.x, y: p.y })),
    module: best.meanMod,
    score,
    candidates: all.length,
    quads: quads.slice(0, 6).map((u) => ({ corners: u.q.map((p) => ({ x: p.x, y: p.y })), modules: u.q.map((p) => p.module), module: u.meanMod, fit: u.fit, area: u.area })),
  };
}

// Black and white references from the two bottom finders through H: each finder's core and the ring two modules out,
// { x, t (mid grey), contrast }, left then right, with r (a third of a module in image px); null when either contrast
// is under 20.
function finderRefs(gray, w, h, H, sheet) {
  const sampleAt = (x, y, r) => {
    const p = apply(H, { x, y });
    const cx = Math.floor(p.x);
    const cy = Math.floor(p.y);
    let sum = 0;
    let cnt = 0;
    for (let dy = -r; dy <= r; dy += 1) for (let dx = -r; dx <= r; dx += 1) {
      const xx = cx + dx;
      const yy = cy + dy;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      sum += gray[yy * w + xx];
      cnt += 1;
    }
    return cnt ? sum / cnt : 255;
  };
  const m = MARK_LAYOUT.module;
  const centres = markCenters(sheet);
  // Probe radius in image pixels: a third of a module.
  const p0 = apply(H, centres[3]);
  const p1 = apply(H, { x: centres[3].x + m, y: centres[3].y });
  const r = Math.max(0, Math.floor(Math.hypot(p1.x - p0.x, p1.y - p0.y) / 3));
  const refs = [centres[3], centres[2]].map((c) => {
    const black = sampleAt(c.x, c.y, r);
    const white = (sampleAt(c.x - 2 * m, c.y, r) + sampleAt(c.x + 2 * m, c.y, r) + sampleAt(c.x, c.y - 2 * m, r) + sampleAt(c.x, c.y + 2 * m, r)) / 4;
    return { x: c.x, t: (black + white) / 2, contrast: white - black };
  });
  if (refs[0].contrast < 20 || refs[1].contrast < 20) return null;
  refs.r = r;
  return refs;
}

// Read the sheet code through H (sheet units to image pixels). Black and white references come from each bottom
// finder's core and ring, interpolated along the strip. Returns { id, ok, bits }.
export function readSheetCode(img, H, sheet, opts = {}) {
  const w = img.width;
  const h = img.height;
  const gray = opts.gray || toGray(img);
  const sampleAt = (x, y, r) => {
    const p = apply(H, { x, y });
    const cx = Math.floor(p.x);
    const cy = Math.floor(p.y);
    let sum = 0;
    let cnt = 0;
    for (let dy = -r; dy <= r; dy += 1) for (let dx = -r; dx <= r; dx += 1) {
      const xx = cx + dx;
      const yy = cy + dy;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      sum += gray[yy * w + xx];
      cnt += 1;
    }
    return cnt ? sum / cnt : 255;
  };
  const refs = finderRefs(gray, w, h, H, sheet);
  if (!refs) return { id: 0, ok: false, bits: null };
  const r = refs.r;
  const cells = codeCells(sheet);
  const bits = cells.map((cell) => {
    const cx = cell.x + cell.w / 2;
    const cy = cell.y + cell.h / 2;
    const f = (cx - refs[0].x) / (refs[1].x - refs[0].x);
    const t = refs[0].t + (refs[1].t - refs[0].t) * f;
    const pa = apply(H, { x: cx, y: cy });
    const pb = apply(H, { x: cx + cell.w / 2, y: cy });
    const rc = Math.max(0, Math.min(r, Math.floor(Math.hypot(pb.x - pa.x, pb.y - pa.y) / 2)));
    return sampleAt(cx, cy, rc) < t ? 1 : 0;
  });
  const { id, ok } = decodeSheetCode(bits);
  return { id, ok, bits };
}

// Read the sheet code with a search (L4-6), for when readSheetCode fails: a photo at low resolution under perspective,
// or one whose strip has drifted off the finders' middle line. The strip is resampled through H at opts.res (4)
// samples per sheet unit; each cell's mean is taken over its middle (60 % of its width and height); the cell grid is
// moved at each end by up to opts.reachX (2) across and opts.reachY (3) down, in opts.step (0.5) sheet units, the
// moves between the ends interpolated. A placement counts when every cell sits clearly either side of the threshold
// the bottom finders give (a fifth of their contrast) and its bits pass the CRC; the id most placements read wins
// when at least three read it and no other id has a third as many. With opts.knownIds and no such read, the known id
// nearest any clear placement holding four or more black cells, at most two bits away and alone at that distance, is
// returned as a guess. Returns { id, ok, bits, guess, votes, distance, place } (place: where the strip was found,
// { dxL, dyL, dxR, dyR } in sheet units, the median of the placements that read it; null on no read).
export function searchSheetCode(img, H, sheet, opts = {}) {
  const w = img.width;
  const h = img.height;
  const gray = opts.gray || toGray(img);
  const res = opts.res || 4;
  const reachX = opts.reachX ?? 2;
  const reachY = opts.reachY ?? 3;
  const step = opts.step || 0.5;
  const none = { id: 0, ok: false, bits: null, guess: false, votes: 0, distance: null, place: null };
  const refs = finderRefs(gray, w, h, H, sheet);
  if (!refs) return none;
  const cells = codeCells(sheet);
  const n = cells.length;
  const first = cells[0];
  const lastCell = cells[n - 1];
  const x0 = first.x - reachX - 1;
  const y0 = first.y - reachY - 1;
  const SW = Math.ceil((lastCell.x + lastCell.w + reachX + 1 - x0) * res);
  const SH = Math.ceil((first.h + 2 * reachY + 2) * res);
  const S1 = SW + 1;
  const I = new Float64Array(S1 * (SH + 1));
  for (let j = 0; j < SH; j += 1) {
    let row = 0;
    for (let i = 0; i < SW; i += 1) {
      const p = apply(H, { x: x0 + (i + 0.5) / res, y: y0 + (j + 0.5) / res });
      let v = 255;
      const fx = Math.floor(p.x - 0.5);
      const fy = Math.floor(p.y - 0.5);
      if (fx >= 0 && fy >= 0 && fx + 1 < w && fy + 1 < h) {
        const ax = p.x - 0.5 - fx;
        const ay = p.y - 0.5 - fy;
        const k = fy * w + fx;
        v = (gray[k] * (1 - ax) + gray[k + 1] * ax) * (1 - ay) + (gray[k + w] * (1 - ax) + gray[k + w + 1] * ax) * ay;
      }
      row += v;
      I[(j + 1) * S1 + i + 1] = I[j * S1 + i + 1] + row;
    }
  }
  const boxMean = (ax, ay, bx, by) => {
    const i0 = Math.max(0, Math.min(SW, Math.round((ax - x0) * res)));
    const i1 = Math.max(i0 + 1, Math.min(SW, Math.round((bx - x0) * res)));
    const j0 = Math.max(0, Math.min(SH, Math.round((ay - y0) * res)));
    const j1 = Math.max(j0 + 1, Math.min(SH, Math.round((by - y0) * res)));
    return (I[j1 * S1 + i1] - I[j0 * S1 + i1] - I[j1 * S1 + i0] + I[j0 * S1 + i0]) / ((i1 - i0) * (j1 - j0));
  };
  const known = (opts.knownIds || []).map((id) => ({ id, code: encodeSheetCode(id), best: Infinity, count: 0 })).filter((k) => k.code);
  const thr = cells.map((cell) => {
    const f = (cell.x + cell.w / 2 - refs[0].x) / (refs[1].x - refs[0].x);
    return { t: refs[0].t + (refs[1].t - refs[0].t) * f, c: refs[0].contrast + (refs[1].contrast - refs[0].contrast) * f };
  });
  const moves = [];
  for (let v = -reachX; v <= reachX + 1e-9; v += step) moves.push(v);
  const movesY = [];
  for (let v = -reachY; v <= reachY + 1e-9; v += step) movesY.push(v);
  const votes = new Map();
  const places = new Map();
  const bits = new Array(n);
  const hw = 0.3 * first.w;
  const hh = 0.3 * first.h;
  for (const dyL of movesY) for (const dyR of movesY) for (const dxL of moves) for (const dxR of moves) {
    let clear = true;
    let black = 0;
    for (let i = 0; i < n && clear; i += 1) {
      const f = i / (n - 1);
      const cx = cells[i].x + cells[i].w / 2 + dxL + (dxR - dxL) * f;
      const cy = cells[i].y + cells[i].h / 2 + dyL + (dyR - dyL) * f;
      const m = (thr[i].t - boxMean(cx - hw, cy - hh, cx + hw, cy + hh)) / thr[i].c;
      if (Math.abs(m) < 0.2) clear = false;
      bits[i] = m > 0 ? 1 : 0;
      black += bits[i];
    }
    if (!clear) continue;
    const dec = decodeSheetCode(bits);
    if (dec.ok) {
      votes.set(dec.id, (votes.get(dec.id) || 0) + 1);
      if (!places.has(dec.id)) places.set(dec.id, []);
      places.get(dec.id).push([dxL, dyL, dxR, dyR]);
    } else if (known.length && black >= 4) {
      for (const k of known) {
        let d = 0;
        for (let i = 0; i < n; i += 1) if (bits[i] !== k.code[i]) d += 1;
        if (d < k.best) { k.best = d; k.count = 1; k.places = [[dxL, dyL, dxR, dyR]]; } else if (d === k.best) { k.count += 1; k.places.push([dxL, dyL, dxR, dyR]); }
      }
    }
  }
  // Where the strip sits: the median of the placements that read it, per end.
  const median = (list) => {
    const at = (k) => {
      const v = list.map((p) => p[k]).sort((u, q) => u - q);
      return v[v.length >> 1];
    };
    return { dxL: at(0), dyL: at(1), dxR: at(2), dyR: at(3) };
  };
  const ranked = [...votes.entries()].sort((a, b) => b[1] - a[1]);
  if (ranked.length && ranked[0][1] >= 3 && (ranked.length < 2 || ranked[1][1] * 3 <= ranked[0][1])) {
    return { id: ranked[0][0], ok: true, bits: encodeSheetCode(ranked[0][0]), guess: false, votes: ranked[0][1], distance: 0, place: median(places.get(ranked[0][0])) };
  }
  if (!ranked.length && known.length) {
    known.sort((a, b) => a.best - b.best);
    const k = known[0];
    if (k.best <= 2 && (known.length < 2 || known[1].best > k.best)) return { id: k.id, ok: false, bits: k.code.slice(), guess: true, votes: 0, distance: k.best, place: median(k.places) };
  }
  return none;
}
