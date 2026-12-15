// Shared with roam-plexus (src/vendor/lift/): keep byte for byte. Separate handwriting from print: flatten the
// lighting of a photo already warped onto the sheet, compare it with the rendered original, and sort what is new
// into pen, highlighter and other. Highlighter colours snap to the Plexus highlight palette.
//
// Inputs are images of the same size in sheet raster pixels. Nothing here knows about marks or Roam.

import { boxBlur, components, dilateMask, distanceSquared, erodeMask, expandPlane, maxFilter, minFilter, toGray } from "./raster.js";
import { HIGHLIGHT_COLORS } from "./shared.js";

// Marker ink as it reads on white paper (sRGB), one per HIGHLIGHT_COLORS name.
export const HIGHLIGHT_INK = Object.freeze({
  yellow: [255, 234, 70],
  green: [150, 230, 120],
  blue: [120, 195, 250],
  pink: [250, 140, 200],
  purple: [190, 150, 240],
  orange: [255, 170, 80],
  red: [250, 105, 105],
});

export const SEPARATE_DEFAULTS = Object.freeze({
  margin: 45, // a pixel this much darker than the print (0..255) may be ink
  strong: 90, // every ink stroke has some pixel at least this much darker
  dilate: 2, // the print's dark pixels grow this many pixels, so a small misregistration is not ink
  hlChroma: 0.15, // highlighter: saturation (max - min) / max at least this
  hlLight: 115, // and luma at least this
  hlMinMm2: 6, // a highlighter patch covers at least this many square sheet units
  penMaxMm: 3, // pen marks are at most this thick; thicker dark ink is "other"
  inHighlight: 50, // inside a highlighter patch, ink must be this much darker than the patch
  highlightAlpha: 96,
  fringeHue: 70, // a highlighter pixel this many degrees of hue from its patch, next to pen, is pen fringe
  restoreMm: 0.5, // neighbour restoration bridges gaps in pen strokes up to about twice this, in sheet units
});

const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

// Divide out uneven lighting and paper tint. The background is the brightest channel (highlighter ink keeps it
// high) under a wide max filter, blurred; the tint is the mean colour of near-white low-saturation pixels.
// Returns a new RGBA image whose paper reads about 255.
export function flattenLighting(img, opts = {}) {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const block = Math.max(2, Math.round(opts.block || Math.min(w, h) / 160));
  const bw = Math.ceil(w / block);
  const bh = Math.ceil(h / block);
  const coarse = new Float32Array(bw * bh);
  for (let y = 0; y < h; y += 1) {
    const row = ((y / block) | 0) * bw;
    for (let x = 0; x < w; x += 1) {
      const k = (y * w + x) * 4;
      const v = Math.max(data[k], data[k + 1], data[k + 2]);
      const o = row + ((x / block) | 0);
      if (v > coarse[o]) coarse[o] = v;
    }
  }
  const radius = Math.max(2, Math.round(opts.radius || Math.max(w, h) / 50 / block));
  const bg = boxBlur(boxBlur(maxFilter(coarse, bw, bh, radius), bw, bh, radius), bw, bh, radius);
  const full = expandPlane(bg, bw, bh, block, w, h);
  let sr = 0, sg = 0, sb = 0, cnt = 0;
  for (let i = 0, k = 0; i < n; i += 1, k += 4) {
    const r = data[k], g = data[k + 1], b = data[k + 2];
    const mx = Math.max(r, g, b);
    if (mx < full[i] * 0.88 || mx < 40) continue;
    if (mx - Math.min(r, g, b) > mx * 0.15) continue;
    sr += r / mx; sg += g / mx; sb += b / mx; cnt += 1;
  }
  const tr = cnt ? sr / cnt : 1;
  const tg = cnt ? sg / cnt : 1;
  const tb = cnt ? sb / cnt : 1;
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0, k = 0; i < n; i += 1, k += 4) {
    const s = 255 / Math.max(1, full[i]);
    out[k] = data[k] * s / tr;
    out[k + 1] = data[k + 1] * s / tg;
    out[k + 2] = data[k + 2] * s / tb;
    out[k + 3] = 255;
  }
  return { width: w, height: h, data: out };
}

function hueOf(c) {
  const [r, g, b] = c;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  if (mx === mn) return 0;
  const d = mx - mn;
  let h;
  if (mx === r) h = ((g - b) / d) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

// Nearest palette name by hue: a photo washes marker ink out (less saturated) but keeps its hue.
export function snapHighlightColor(rgb) {
  const h = hueOf(rgb);
  let best = HIGHLIGHT_COLORS[0];
  let bestD = Infinity;
  for (const name of HIGHLIGHT_COLORS) {
    const d0 = Math.abs(h - hueOf(HIGHLIGHT_INK[name]));
    const d = Math.min(d0, 360 - d0);
    if (d < bestD) { bestD = d; best = name; }
  }
  return best;
}

function rectMask(rects, w, h) {
  const mask = new Uint8Array(w * h);
  for (const r of rects || []) {
    const x0 = Math.max(0, Math.floor(r.x));
    const y0 = Math.max(0, Math.floor(r.y));
    const x1 = Math.min(w, Math.ceil(r.x + r.w));
    const y1 = Math.min(h, Math.ceil(r.y + r.h));
    for (let y = y0; y < y1; y += 1) mask.fill(1, y * w + x0, y * w + Math.max(x0, x1));
  }
  return mask;
}

// Match the original to the photo before subtracting (Nakai, Iwata, Kise 2008, 3.1 and 3.2): blur it to the photo's
// measured sharpness, then map its grey levels to the photo's. Both planes are grey (0..255), one size, the photo
// already flattened and registered. The blur is picked from a short ladder (none, a light 3 x 3 mix, 3 x 3, twice
// 3 x 3, 5 x 5, twice 5 x 5) by the smallest tone-mapped difference at the original's edges. The tone map is, per
// original grey bin, the median of the photo's grey where the two differ by less than opts.pairMax (pairs further
// apart are ink or misalignment), filled across empty bins and made non-decreasing.
// Returns { plane, blur, map } where plane is the matched original and map the 32-bin tone curve.
export function matchOriginal(photoGray, origGray, w, h, opts = {}) {
  const n = w * h;
  const pairMax = opts.pairMax ?? 120;
  const bins = 32;
  const b1 = boxBlur(origGray, w, h, 1);
  const ladder = [
    () => origGray,
    () => { const m = new Float32Array(n); for (let i = 0; i < n; i += 1) m[i] = 0.5 * (origGray[i] + b1[i]); return m; },
    () => b1,
    () => boxBlur(b1, w, h, 1),
    () => boxBlur(origGray, w, h, 2),
    () => boxBlur(boxBlur(origGray, w, h, 2), w, h, 2),
  ];
  // Sample pixels near the original's edges, on a stride.
  const pick = [];
  {
    const stride = Math.max(1, Math.round(Math.sqrt(n / 400000)));
    for (let y = 1; y < h - 1; y += stride) for (let x = 1; x < w - 1; x += stride) {
      const i = y * w + x;
      if (Math.abs(origGray[i + 1] - origGray[i - 1]) + Math.abs(origGray[i + w] - origGray[i - w]) > 40) pick.push(i);
    }
  }
  const fit = (plane, idx) => {
    const hist = new Uint32Array(bins * 256);
    for (const i of idx) {
      const o = plane[i];
      const p = photoGray[i];
      if (Math.abs(p - o) > pairMax) continue;
      hist[Math.min(bins - 1, (o * bins / 256) | 0) * 256 + Math.max(0, Math.min(255, p | 0))] += 1;
    }
    const map = new Float32Array(bins).fill(NaN);
    for (let b = 0; b < bins; b += 1) {
      let total = 0;
      for (let v = 0; v < 256; v += 1) total += hist[b * 256 + v];
      if (total < 8) continue;
      let acc = 0;
      for (let v = 0; v < 256; v += 1) { acc += hist[b * 256 + v]; if (acc * 2 >= total) { map[b] = v + 0.5; break; } }
    }
    // Fill empty bins: paper end is 255, between filled bins linear, below the darkest at slope 1; then non-decreasing.
    if (Number.isNaN(map[bins - 1])) map[bins - 1] = 255;
    for (let b = bins - 2; b >= 0; b -= 1) if (Number.isNaN(map[b])) {
      let lo = b - 1;
      while (lo >= 0 && Number.isNaN(map[lo])) lo -= 1;
      const hi = b + 1;
      map[b] = lo < 0 ? Math.max(0, map[hi] - 256 / bins) : map[lo] + ((map[hi] - map[lo]) * (b - lo)) / (hi - lo);
    }
    for (let b = 1; b < bins; b += 1) if (map[b] < map[b - 1]) map[b] = map[b - 1];
    return map;
  };
  const apply = (plane, map) => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i += 1) {
      const f = Math.max(0, Math.min(bins - 1, (plane[i] * bins) / 256 - 0.5));
      const b = Math.min(bins - 2, f | 0);
      const t = f - b;
      out[i] = map[b] + (map[b + 1] - map[b]) * t;
    }
    return out;
  };
  const errOf = (plane, map) => {
    let e = 0;
    for (const i of pick) {
      const f = Math.max(0, Math.min(bins - 1, (plane[i] * bins) / 256 - 0.5));
      const b = Math.min(bins - 2, f | 0);
      const d = Math.abs(photoGray[i] - (map[b] + (map[b + 1] - map[b]) * (f - b)));
      e += d < pairMax ? d : pairMax;
    }
    return e;
  };
  let best = { err: Infinity, blur: 0, plane: origGray, map: null };
  const tries = opts.blur === undefined ? ladder.map((_, k) => k) : [opts.blur];
  for (const k of tries) {
    const plane = ladder[k]();
    const map = fit(plane, pick);
    const err = errOf(plane, map);
    if (err < best.err) best = { err, blur: k, plane, map };
  }
  // Refit on all pixels (paper included) for the chosen blur.
  const all = [];
  const stride = Math.max(1, Math.round(Math.sqrt(n / 300000)));
  for (let y = 0; y < h; y += stride) for (let x = 0; x < w; x += stride) all.push(y * w + x);
  const map = fit(best.plane, pick.concat(all));
  return { plane: apply(best.plane, map), blur: best.blur, map };
}

// Windowed minimum difference (Nakai, Iwata, Kise 2008, 3.4) on grey values: a photo pixel is ink by how much darker
// it is than every original pixel in a window around it. For pixels darker than the window that is the window's
// minimum minus the pixel, so this is the original's running minimum with a window per patch: win.r holds one
// radius per patch of a gw x gh grid over w x h (from the registration's patch residual). Returns the plane.
export function windowedMin(plane, w, h, win) {
  const { gw, gh, r } = win;
  const radii = [...new Set(Array.from(r))].sort((a, b) => a - b);
  if (radii.length === 1) return minFilter(plane, w, h, radii[0]);
  const byR = new Map(radii.map((rad) => [rad, minFilter(plane, w, h, rad)]));
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const gy = Math.min(gh - 1, ((y * gh) / h) | 0);
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      out[i] = byR.get(r[gy * gw + Math.min(gw - 1, ((x * gw) / w) | 0)])[i];
    }
  }
  return out;
}

// Window radii per patch from a localField result: min + k * the patch's residual shift (pixels), clamped to
// [min, max] (defaults 1, 2, k 4). Unmeasured and outlier patches take max.
export function windowRadii(field, opts = {}) {
  const lo = opts.min ?? 1;
  const hi = opts.max ?? 2;
  const k = opts.k ?? 4;
  const r = new Uint8Array(field.gw * field.gh);
  for (let i = 0; i < r.length; i += 1) {
    r[i] = field.measured[i] && !field.outliers[i] ? Math.max(lo, Math.min(hi, Math.round(lo + k * field.resid[i]))) : hi;
  }
  return { gw: field.gw, gh: field.gh, r };
}

// Pixels outside a mask with mask pixels on both sides within r along one axis (left and right, or above and below).
// label (optional Int32Array) gives each such pixel the label of the mask pixel before it.
// Only inside boxes ([x0, y0, x1, y1], inclusive) when given: a box is a component's box grown by 2 r + 1, so it
// holds every pair of mask pixels that bridges a pixel within r of that component.
function between(mask, w, h, r, label = null, labels = null, boxes = null) {
  const out = new Uint8Array(w * h);
  const before = new Int32Array(Math.max(w, h));
  const scan = (start, step, len) => {
    let last = -1;
    let lastLab = 0;
    for (let t = 0; t < len; t += 1) {
      const i = start + t * step;
      if (mask[i]) { last = t; lastLab = labels ? labels[i] : 1; before[t] = 0; continue; }
      before[t] = last >= 0 && t - last <= r ? lastLab || 1 : 0;
    }
    let next = -1;
    for (let t = len - 1; t >= 0; t -= 1) {
      const i = start + t * step;
      if (mask[i]) { next = t; continue; }
      if (before[t] && next >= 0 && next - t <= r) { out[i] = 1; if (label) label[i] = before[t]; }
    }
  };
  for (const [x0, y0, x1, y1] of boxes || [[0, 0, w - 1, h - 1]]) {
    for (let y = y0; y <= y1; y += 1) scan(y * w + x0, 1, x1 - x0 + 1);
    for (let x = x0; x <= x1; x += 1) scan(y0 * w + x, w, y1 - y0 + 1);
  }
  return out;
}

// Component boxes of cc (labels where keep(id) is true), grown by pad and clamped to the image.
function boxesOf(cc, w, h, pad, keep = () => true) {
  const out = [];
  for (let id = 1; id <= cc.count; id += 1) {
    if (!keep(id)) continue;
    out.push([Math.max(0, cc.x0[id] - pad), Math.max(0, cc.y0[id] - pad), Math.min(w - 1, cc.x1[id] + pad), Math.min(h - 1, cc.y1[id] + pad)]);
  }
  return out;
}

// A binary closing (dilate then erode, square radius r) and a 1-px dilation of mask, computed only inside boxes and
// written into closed / ring (full size). Boxes are pen components grown by 2 r + 2, so every pixel within r + 1 of
// the pen is inside the part that is written.
function closeInBoxes(mask, w, h, r, boxes, closed, ring) {
  for (const [x0, y0, x1, y1] of boxes) {
    const cw = x1 - x0 + 1;
    const ch = y1 - y0 + 1;
    const crop = new Uint8Array(cw * ch);
    for (let y = 0; y < ch; y += 1) crop.set(mask.subarray((y + y0) * w + x0, (y + y0) * w + x0 + cw), y * cw);
    const c = erodeMask(dilateMask(crop, cw, ch, r), cw, ch, r);
    const g = dilateMask(crop, cw, ch, 1);
    // A crop cuts other strokes at its edge, where the closing differs from the whole image's: keep r + 1 px off the
    // edge unless the edge is the image's own.
    const m = r + 1;
    const xa = x0 > 0 ? m : 0;
    const ya = y0 > 0 ? m : 0;
    const xb = x1 < w - 1 ? cw - m : cw;
    const yb = y1 < h - 1 ? ch - m : ch;
    for (let y = ya; y < yb; y += 1) for (let x = xa; x < xb; x += 1) {
      const i = (y + y0) * w + x + x0;
      if (c[y * cw + x]) closed[i] = 1;
      if (g[y * cw + x]) ring[i] = 1;
    }
  }
}

// Split ink from print. photoFlat and original are images of one size; opts.scale is raster pixels per sheet unit
// (default 8); opts.ignore lists { x, y, w, h } rectangles in raster pixels (the marks). Returns
// { penMask, otherMask, highlights: [{ color, mask, area }], inkLayer, darker, restored, fringe, marker }; marker is
// every pixel that reads as highlighter over plain paper, before the opening drops thin slivers (between glyphs).
export function inkMask(photoFlat, original, opts = {}) {
  const o = { ...SEPARATE_DEFAULTS, ...opts };
  const scale = o.scale || 8;
  const { width: w, height: h } = photoFlat;
  const n = w * h;
  const fd = photoFlat.data;
  const Lf = toGray(photoFlat);
  const Lo = toGray(original);
  const Le = o.window ? windowedMin(o.matched || Lo, w, h, o.window) : minFilter(o.matched || Lo, w, h, o.dilate);
  const ignore = rectMask(o.ignore, w, h);
  // The sheet's own edge: a bilinear read there mixes in the table, and paper edges shade in photos. opts.border is
  // pixels, one number or { top, right, bottom, left } (L5-1: liftPhoto widens a side the registration moved the
  // paper's edge into).
  const base = Math.max(2, Math.round(scale * 1.5));
  const bo = o.border;
  const side = (k) => Math.max(0, Math.round(bo === undefined || bo === null ? base : typeof bo === "number" ? bo : bo[k] ?? base));
  const bt = side("top"), br = side("right"), bb = side("bottom"), bl = side("left");
  for (let y = 0; y < h; y += 1) {
    if (y < bt || y >= h - bb) { ignore.fill(1, y * w, y * w + w); continue; }
    ignore.fill(1, y * w, y * w + Math.min(w, bl));
    ignore.fill(1, y * w + Math.max(0, w - br), y * w + w);
  }

  // Highlighter: light and saturated where the original is plain paper, opened so pen-edge fringes drop out.
  const od = original.data;
  const hl = new Uint8Array(n);
  for (let i = 0, k = 0; i < n; i += 1, k += 4) {
    if (ignore[i] || Lf[i] < o.hlLight || Lo[i] < 200) continue;
    if (Math.max(od[k], od[k + 1], od[k + 2]) - Math.min(od[k], od[k + 1], od[k + 2]) > 30) continue;
    const mx = Math.max(fd[k], fd[k + 1], fd[k + 2]);
    const mn = Math.min(fd[k], fd[k + 1], fd[k + 2]);
    if (mx - mn >= 28 && mx - mn >= mx * o.hlChroma) hl[i] = 1;
  }
  const rOpen = Math.max(1, Math.round(scale * 0.3));
  const opened = dilateMask(erodeMask(hl, w, h, rOpen), w, h, rOpen);
  // Pen written across a band cuts its marker into pieces (above and below a struck line, between zigzags). Dark
  // pixels on plain paper with highlighter on both sides within 1.5 sheet units bridge the pieces into one patch (split by hue: only
  // the marker pixels give the patch its colour); the pen itself still wins those pixels below.
  let bridged = opened;
  if (o.penOverHighlight !== false) {
    const rb = Math.max(2, Math.round(scale * 1.5));
    const inside = between(opened, w, h, rb, null, null, boxesOf(components(opened, w, h), w, h, 2 * rb + 1));
    bridged = Uint8Array.from(opened);
    for (let i = 0; i < n; i += 1) if (inside[i] && !ignore[i] && Lo[i] >= 200 && Lf[i] < o.hlLight) bridged[i] = 1;
  }
  const hcc = components(bridged, w, h);
  const minArea = o.hlMinMm2 * scale * scale;
  const patchColor = new Array(hcc.count + 1).fill(null);
  const patchL = new Float32Array(hcc.count + 1);
  const patchHue = new Float32Array(hcc.count + 1);
  {
    const sum = new Float64Array((hcc.count + 1) * 4);
    for (let i = 0, k = 0; i < n; i += 1, k += 4) {
      const id = hcc.labels[i];
      if (!id || !hl[i]) continue;
      sum[id * 4] += fd[k]; sum[id * 4 + 1] += fd[k + 1]; sum[id * 4 + 2] += fd[k + 2]; sum[id * 4 + 3] += 1;
    }
    for (let id = 1; id <= hcc.count; id += 1) {
      const c = sum[id * 4 + 3];
      if (hcc.area[id] < minArea || !c) continue;
      const rgb = [sum[id * 4] / c, sum[id * 4 + 1] / c, sum[id * 4 + 2] / c];
      patchColor[id] = snapHighlightColor(rgb);
      patchHue[id] = hueOf(rgb);
      if (o.debug) o.debug.push({ id, rgb: rgb.map(Math.round), color: patchColor[id], area: hcc.area[id] });
      patchL[id] = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
    }
  }
  // Each kept patch, closed over the print it covers, is the highlighter region; its luma is the expected paper.
  const kept = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (patchColor[hcc.labels[i]]) kept[i] = 1;
  const rClose = Math.max(1, Math.round(scale * 0.6));
  const region = erodeMask(dilateMask(kept, w, h, rClose), w, h, rClose);
  const near = dilateMask(region, w, h, 2);
  // Region pixels that the closing added take the label of a kept neighbour patch.
  const regionLabel = new Int32Array(n);
  for (let i = 0; i < n; i += 1) if (kept[i]) regionLabel[i] = hcc.labels[i];
  for (let pass = 0; pass < rClose + 3; pass += 1) {
    let changed = false;
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      if (!near[i] || regionLabel[i]) continue;
      const lab = (x > 0 && regionLabel[i - 1]) || (x < w - 1 && regionLabel[i + 1]) || (y > 0 && regionLabel[i - w]) || (y < h - 1 && regionLabel[i + w]) || 0;
      if (lab) { regionLabel[i] = lab; changed = true; }
    }
    if (!changed) break;
  }

  // Darker-than-expected plane; inside a highlighter region the expected value is the patch's luma.
  const darker = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    if (ignore[i]) continue;
    let e = Le[i];
    const lab = regionLabel[i];
    if (lab && patchL[lab]) e = Math.min(e, patchL[lab] + o.margin - o.inHighlight);
    darker[i] = e - Lf[i];
  }
  const peak = maxFilter(darker, w, h, Math.max(2, Math.round(scale * 0.4)));
  const cand = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (darker[i] > o.margin && darker[i] >= 0.5 * peak[i]) cand[i] = 1;
  const pcc = components(cand, w, h);
  const strong = new Uint8Array(pcc.count + 1);
  for (let i = 0; i < n; i += 1) if (pcc.labels[i] && darker[i] > o.strong) strong[pcc.labels[i]] = 1;
  const minInk = Math.max(6, 0.4 * scale * scale);
  const keepInk = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const id = pcc.labels[i];
    if (id && strong[id] && pcc.area[id] >= minInk) keepInk[i] = 1;
  }
  const dist = distanceSquared(keepInk, w, h);
  const thick = new Float32Array(pcc.count + 1);
  for (let i = 0; i < n; i += 1) if (keepInk[i] && dist[i] > thick[pcc.labels[i]]) thick[pcc.labels[i]] = dist[i];
  const penMask = new Uint8Array(n);
  const otherMask = new Uint8Array(n);
  const maxR = (o.penMaxMm * scale) / 2;
  for (let i = 0; i < n; i += 1) {
    if (!keepInk[i]) continue;
    if (Math.sqrt(thick[pcc.labels[i]]) > maxR) otherMask[i] = 1;
    else penMask[i] = 1;
  }

  // Ink layer: pen pixels in the ink's own colour with coverage as alpha; highlighter in its palette colour.
  const coreSum = new Float64Array((pcc.count + 1) * 5);
  for (let i = 0, k = 0; i < n; i += 1, k += 4) {
    const id = pcc.labels[i];
    if (!keepInk[i] || darker[i] < 0.8 * peak[i]) continue;
    coreSum[id * 5] += fd[k]; coreSum[id * 5 + 1] += fd[k + 1]; coreSum[id * 5 + 2] += fd[k + 2];
    coreSum[id * 5 + 3] += darker[i]; coreSum[id * 5 + 4] += 1;
  }

  // Neighbour restoration (Nakai 2008, step 6): where pen crosses or touches print, the subtraction removed the ink
  // over the print and the stroke breaks. Pixels the subtraction removed (dark in the photo, print in the window) come
  // back when they sit in the pen mask's closing (gaps up to about twice opts.restoreMm across), or touch the pen
  // and, for a coloured pen, share its hue (pen over black print reads black, so a gap is not hue-tested). They take
  // the label of the pen they join; pixels that join no pen stay out.
  const restored = o.restore === false ? null : new Uint8Array(n);
  if (restored) {
    const rr = Math.max(1, Math.round(scale * o.restoreMm));
    const closed = new Uint8Array(n);
    const ring = new Uint8Array(n);
    const penBoxes = boxesOf(pcc, w, h, 2 * rr + 2, (id) => strong[id] && pcc.area[id] >= minInk && Math.sqrt(thick[id]) <= maxR);
    closeInBoxes(penMask, w, h, rr, penBoxes, closed, ring);
    const list = [];
    const seen = new Uint8Array(n);
    for (const [x0, y0, x1, y1] of penBoxes) for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) {
      const i = y * w + x;
      if (seen[i]) continue;
      seen[i] = 1;
      if (penMask[i] || otherMask[i] || ignore[i] || !(closed[i] || ring[i])) continue;
      if (255 - Lf[i] <= o.margin || Le[i] >= 255 - o.margin) continue;
      list.push(i);
    }
    list.sort((p, q) => p - q);
    const lab = pcc.labels;
    let pending = list;
    for (let pass = 0; pass < rr + 2 && pending.length; pass += 1) {
      const next = [];
      const took = [];
      for (const i of pending) {
        const x = i % w;
        const j = (x > 0 && penMask[i - 1] && i - 1) || (x < w - 1 && penMask[i + 1] && i + 1) || (i >= w && penMask[i - w] && i - w) || (i + w < n && penMask[i + w] && i + w) || -1;
        if (j < 0) { next.push(i); continue; }
        const id = lab[j];
        const c = coreSum[id * 5 + 4];
        if (c && !closed[i]) {
          const cr = coreSum[id * 5] / c, cg = coreSum[id * 5 + 1] / c, cb = coreSum[id * 5 + 2] / c;
          if (Math.max(cr, cg, cb) - Math.min(cr, cg, cb) > 40) {
            const k = i * 4;
            const pr = fd[k], pg = fd[k + 1], pb = fd[k + 2];
            const d0 = Math.abs(hueOf([pr, pg, pb]) - hueOf([cr, cg, cb]));
            if (Math.max(pr, pg, pb) - Math.min(pr, pg, pb) < 20 || Math.min(d0, 360 - d0) > 40) continue;
          }
        }
        took.push([i, id]);
      }
      for (const [i, id] of took) { penMask[i] = 1; keepInk[i] = 1; lab[i] = id; restored[i] = 1; }
      pending = next;
    }
  }

  // Pen over highlighter (Mazzei 2010, Fig. 4d), split by hue. A highlighter pixel whose hue is far from its patch's,
  // next to pen, is the pen's fringe: it becomes pen. Then pen wins every overlap pixel in the ink layer, while the
  // highlighter's extent runs on under it: a pen pixel with highlighter within opts.penMaxMm on both sides (left
  // and right, or above and below) counts for the highlight mask, so a stroke written across a band does not cut it.
  const fringe = o.penOverHighlight === false ? null : new Uint8Array(n);
  const under = o.penOverHighlight === false ? null : new Uint8Array(n);
  const underLabel = under ? new Int32Array(n) : null;
  if (fringe) {
    const pen0 = Uint8Array.from(penMask);
    const nearPen = (i) => {
      const x = i % w;
      const y = (i - x) / w;
      for (let yy = Math.max(0, y - 2); yy <= Math.min(h - 1, y + 2); yy += 1) {
        for (let xx = Math.max(0, x - 2); xx <= Math.min(w - 1, x + 2); xx += 1) if (pen0[yy * w + xx]) return true;
      }
      return false;
    };
    for (let i = 0; i < n; i += 1) {
      const lab = regionLabel[i];
      if (penMask[i] || !hl[i] || !lab || !patchColor[lab] || !nearPen(i)) continue;
      const k = i * 4;
      const d0 = Math.abs(hueOf([fd[k], fd[k + 1], fd[k + 2]]) - patchHue[lab]);
      if (Math.min(d0, 360 - d0) > o.fringeHue) { fringe[i] = 1; penMask[i] = 1; }
    }
    const hlMask = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) if (region[i] && regionLabel[i] && patchColor[regionLabel[i]]) hlMask[i] = 1;
    const ru = Math.max(2, Math.round(o.penMaxMm * scale));
    under.set(between(hlMask, w, h, ru, underLabel, regionLabel, boxesOf(hcc, w, h, rClose + 2 * ru + 2, (id) => !!patchColor[id])));
  }

  const inkLayer = new Uint8ClampedArray(n * 4);
  const highlightMasks = new Map();
  const markHighlight = (i, lab) => {
    const name = patchColor[lab];
    let m = highlightMasks.get(name);
    if (!m) { m = new Uint8Array(n); highlightMasks.set(name, m); }
    m[i] = 1;
    return name;
  };
  for (let i = 0, k = 0; i < n; i += 1, k += 4) {
    if (fringe && fringe[i]) {
      inkLayer[k] = fd[k]; inkLayer[k + 1] = fd[k + 1]; inkLayer[k + 2] = fd[k + 2]; inkLayer[k + 3] = 200;
      if (regionLabel[i]) markHighlight(i, regionLabel[i]);
      continue;
    }
    if (keepInk[i]) {
      if (under && under[i]) markHighlight(i, underLabel[i]);
      else if (under && region[i] && regionLabel[i] && patchColor[regionLabel[i]]) markHighlight(i, regionLabel[i]);
      const id = pcc.labels[i];
      const c = coreSum[id * 5 + 4] || 1;
      if (restored && restored[i]) {
        inkLayer[k] = coreSum[id * 5] / c; inkLayer[k + 1] = coreSum[id * 5 + 1] / c; inkLayer[k + 2] = coreSum[id * 5 + 2] / c;
        inkLayer[k + 3] = clamp255(255 - Lf[i]);
      } else if (otherMask[i]) {
        inkLayer[k] = fd[k]; inkLayer[k + 1] = fd[k + 1]; inkLayer[k + 2] = fd[k + 2]; inkLayer[k + 3] = 255;
      } else {
        inkLayer[k] = coreSum[id * 5] / c;
        inkLayer[k + 1] = coreSum[id * 5 + 1] / c;
        inkLayer[k + 2] = coreSum[id * 5 + 2] / c;
        inkLayer[k + 3] = clamp255((255 * darker[i]) / Math.max(1, coreSum[id * 5 + 3] / c));
      }
      continue;
    }
    const lab = regionLabel[i];
    if (!lab || !region[i] || !patchColor[lab]) continue;
    const name = markHighlight(i, lab);
    const ink = HIGHLIGHT_INK[name];
    inkLayer[k] = ink[0]; inkLayer[k + 1] = ink[1]; inkLayer[k + 2] = ink[2]; inkLayer[k + 3] = o.highlightAlpha;
  }
  const highlights = [];
  for (const name of HIGHLIGHT_COLORS) {
    const mask = highlightMasks.get(name);
    if (!mask) continue;
    let area = 0;
    for (let i = 0; i < n; i += 1) area += mask[i];
    highlights.push({ color: name, mask, area });
  }
  return { penMask, otherMask, highlights, inkLayer: { width: w, height: h, data: inkLayer }, darker, restored, fringe, marker: hl };
}

// Other ink (L4-3): one entry per 8-connected component of inkMask's otherMask (dark ink thicker than penMaxMm: a
// filled shape, a heavy marker, a stamp), in reading order (top, then left): { box: { x, y, w, h } sheet fractions,
// color "#rrggbb" (the mean of opts.colors, the ink layer, which holds other ink as photographed), area (sheet units
// squared) }. opts.sx, opts.sy: px per sheet unit across and down; components under opts.minAreaMm (4) are dropped.
export function otherRegions(mask, w, h, opts = {}) {
  const sx = opts.sx || opts.scale || 1;
  const sy = opts.sy || opts.scale || 1;
  const minPx = (opts.minAreaMm ?? 4) * sx * sy;
  const cc = components(mask, w, h);
  if (!cc.count) return [];
  const sum = new Float64Array((cc.count + 1) * 3);
  const col = opts.colors && opts.colors.data;
  if (col) {
    for (let i = 0; i < cc.labels.length; i += 1) {
      const id = cc.labels[i];
      if (!id || cc.area[id] < minPx) continue;
      sum[id * 3] += col[i * 4]; sum[id * 3 + 1] += col[i * 4 + 1]; sum[id * 3 + 2] += col[i * 4 + 2];
    }
  }
  const hex = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  const out = [];
  for (let id = 1; id <= cc.count; id += 1) {
    const a = cc.area[id];
    if (a < minPx) continue;
    const color = col ? `#${hex(sum[id * 3] / a)}${hex(sum[id * 3 + 1] / a)}${hex(sum[id * 3 + 2] / a)}` : "#000000";
    out.push({
      box: { x: cc.x0[id] / w, y: cc.y0[id] / h, w: (cc.x1[id] + 1 - cc.x0[id]) / w, h: (cc.y1[id] + 1 - cc.y0[id]) / h },
      color,
      area: Math.round((a / (sx * sy)) * 100) / 100,
    });
  }
  return out.sort((p, q) => p.box.y - q.box.y || p.box.x - q.box.x);
}
