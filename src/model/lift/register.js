// Shared with roam-plexus (src/vendor/lift/): keep byte for byte. Fine registration of a warped photo against the
// rendered original, both planes of one size in sheet raster pixels.
//
// Coarse to fine over three levels of gradient-magnitude images: an exhaustive translation search on the coarsest
// level, then Gauss-Newton (Lucas-Kanade, Huber-weighted so handwriting does not pull) for translation on the
// coarsest and a small affine on the two finer levels. The affine is A = [a, b, c, d, e, f] with
// x' = a x + b y + c, y' = d x + e y + f, taking original raster coordinates to warped-photo raster coordinates.
// Scale stays within 3 % of 1 and rotation / shear within about 2 degrees.

import { boxBlur, samplePlane, shrinkPlane } from "./raster.js";

export const REGISTER_LIMIT = 0.45;
const LIN_MAX = 0.035;

const IDENTITY = Object.freeze([1, 0, 0, 0, 1, 0]);

// Gradient magnitude of a lightly blurred plane, scaled so its mean is 1.
export function gradientMagnitude(src, w, h) {
  const b = boxBlur(src, w, h, 1);
  const out = new Float32Array(w * h);
  let sum = 0;
  for (let y = 0; y < h; y += 1) {
    const ym = y > 0 ? y - 1 : y;
    const yp = y < h - 1 ? y + 1 : y;
    for (let x = 0; x < w; x += 1) {
      const xm = x > 0 ? x - 1 : x;
      const xp = x < w - 1 ? x + 1 : x;
      const gx = b[y * w + xp] - b[y * w + xm];
      const gy = b[yp * w + x] - b[ym * w + x];
      const g = Math.sqrt(gx * gx + gy * gy);
      out[y * w + x] = g;
      sum += g;
    }
  }
  const mean = sum / (w * h) || 1;
  for (let i = 0; i < out.length; i += 1) out[i] /= mean;
  return out;
}

// The original's gradient image at a scale the fixed costs below (clip 3, Huber 1) were set on: a full page of text
// has edge pixels (above the mean) averaging about 7; a sparse sheet (a thin table on a blank page) averages 50 or
// more, because the blank paper sets the mean. Such an image is scaled down, in place, so its edges average 7.
export const EDGE_MEAN = 7;
export function scaleOriginalEdges(O) {
  let count = 0;
  let sum = 0;
  for (let i = 0; i < O.length; i += 1) if (O[i] > 1) { count += 1; sum += O[i]; }
  const m = count ? sum / count : 0;
  if (!(m > EDGE_MEAN)) return 1;
  const k = EDGE_MEAN / m;
  for (let i = 0; i < O.length; i += 1) O[i] *= k;
  return k;
}

// Bring the photo's gradient image to the original's scale, in place, and return the gain. Both images are scaled to
// mean 1, but the photo's mean is set by noise and paper grain where the print is sparse (a thin table on a blank
// page) and by the print where it is dense, so a print edge reads 2 in one and 40 in the other. The original's edge
// pixels (above its mean) are counted, and the photo's as many strongest pixels are matched to them by their medians:
// ink the original lacks (pen over highlighter) is among the photo's strongest pixels, and would pull a mean.
export function matchEdgeScale(P, O) {
  const n = O.length;
  let count = 0;
  let maxO = 0;
  let maxP = 0;
  for (let i = 0; i < n; i += 1) {
    if (O[i] > 1) { count += 1; if (O[i] > maxO) maxO = O[i]; }
    if (P[i] > maxP) maxP = P[i];
  }
  if (!count || !(maxP > 0)) return 1;
  const mo = topMedian(O, maxO, count, 1);
  const mp = topMedian(P, maxP, count, -Infinity);
  if (!(mo > 0) || !(mp > 0)) return 1;
  const gain = Math.max(0.2, Math.min(20, mo / mp));
  for (let i = 0; i < n; i += 1) P[i] *= gain;
  return gain;
}

// The median of the `count` strongest values above `floor`, read from a histogram: the mean of the bin it falls in.
function topMedian(A, max, count, floor) {
  const BINS = 2048;
  const hist = new Float64Array(BINS);
  const sums = new Float64Array(BINS);
  const k = (BINS - 1) / max;
  for (let i = 0; i < A.length; i += 1) {
    if (!(A[i] > floor)) continue;
    const b = (A[i] * k) | 0;
    hist[b] += 1;
    sums[b] += A[i];
  }
  const half = Math.ceil(count / 2);
  let taken = 0;
  for (let b = BINS - 1; b >= 0; b -= 1) {
    taken += hist[b];
    if (taken >= half && hist[b] > 0) return sums[b] / hist[b];
  }
  return 0;
}

function derivatives(src, w, h) {
  const gx = new Float32Array(w * h);
  const gy = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const ym = y > 0 ? y - 1 : y;
    const yp = y < h - 1 ? y + 1 : y;
    for (let x = 0; x < w; x += 1) {
      const xm = x > 0 ? x - 1 : x;
      const xp = x < w - 1 ? x + 1 : x;
      gx[y * w + x] = (src[y * w + xp] - src[y * w + xm]) / (xp - xm || 1);
      gy[y * w + x] = (src[yp * w + x] - src[ym * w + x]) / (yp - ym || 1);
    }
  }
  return { gx, gy };
}

function pyramid(plane, w, h, levels) {
  const out = [{ plane, w, h }];
  for (let l = 1; l < levels; l += 1) {
    const prev = out[l - 1];
    const s = shrinkPlane(prev.plane, prev.w, prev.h, 2);
    out.push({ plane: s.plane, w: s.width, h: s.height });
  }
  return out;
}

// Sample points: pixels where the original has an edge, on a stride, at most `cap` of them.
function samples(O, w, h, cap) {
  const margin = 2;
  let count = 0;
  for (let y = margin; y < h - margin; y += 1) for (let x = margin; x < w - margin; x += 1) if (O[y * w + x] > 1) count += 1;
  const stride = Math.max(1, Math.ceil(Math.sqrt(count / cap)));
  const xs = [];
  const ys = [];
  for (let y = margin; y < h - margin; y += stride) for (let x = margin; x < w - margin; x += stride) {
    if (O[y * w + x] > 1) { xs.push(x + 0.5); ys.push(y + 0.5); }
  }
  return { xs: Float32Array.from(xs), ys: Float32Array.from(ys) };
}

function residualOf(P, O, w, h, pts, A) {
  let sum = 0;
  let ref = 0;
  for (let k = 0; k < pts.xs.length; k += 1) {
    const x = pts.xs[k];
    const y = pts.ys[k];
    const o = samplePlane(O, w, h, x, y);
    const p = samplePlane(P, w, h, A[0] * x + A[1] * y + A[2], A[3] * x + A[4] * y + A[5]);
    sum += Math.abs(p - o);
    ref += o;
  }
  return ref ? sum / ref : 1;
}

function clampLinear(A, cx, cy) {
  // Keep the linear part near identity, holding the image centre where it maps.
  const mx = A[0] * cx + A[1] * cy + A[2];
  const my = A[3] * cx + A[4] * cy + A[5];
  const c = (v, base) => Math.max(base - LIN_MAX, Math.min(base + LIN_MAX, v));
  A[0] = c(A[0], 1); A[1] = c(A[1], 0); A[3] = c(A[3], 0); A[4] = c(A[4], 1);
  A[2] = mx - A[0] * cx - A[1] * cy;
  A[5] = my - A[3] * cx - A[4] * cy;
}

// One Gauss-Newton run at one level. full = false solves translation only.
function gaussNewton(P, O, w, h, pts, A, full, iters) {
  const { gx, gy } = derivatives(P, w, h);
  const cx = w / 2;
  const cy = h / 2;
  const n = full ? 6 : 2;
  let scaleR = 0;
  for (let it = 0; it < iters; it += 1) {
    const JtJ = new Float64Array(n * n);
    const Jtr = new Float64Array(n);
    const res = new Float32Array(pts.xs.length);
    for (let k = 0; k < pts.xs.length; k += 1) {
      const x = pts.xs[k];
      const y = pts.ys[k];
      const u = A[0] * x + A[1] * y + A[2];
      const v = A[3] * x + A[4] * y + A[5];
      res[k] = samplePlane(P, w, h, u, v) - samplePlane(O, w, h, x, y);
    }
    if (!scaleR) {
      const abs = Array.from(res, Math.abs).sort((a, b) => a - b);
      scaleR = Math.max(0.05, 1.5 * abs[abs.length >> 1]);
    }
    const J = new Float64Array(6);
    for (let k = 0; k < pts.xs.length; k += 1) {
      const x = pts.xs[k];
      const y = pts.ys[k];
      const u = A[0] * x + A[1] * y + A[2];
      const v = A[3] * x + A[4] * y + A[5];
      const dx = samplePlane(gx, w, h, u, v);
      const dy = samplePlane(gy, w, h, u, v);
      const r = res[k];
      const wt = Math.abs(r) <= scaleR ? 1 : scaleR / Math.abs(r);
      if (full) {
        J[0] = dx * (u - cx); J[1] = dx * (v - cy); J[2] = dx;
        J[3] = dy * (u - cx); J[4] = dy * (v - cy); J[5] = dy;
      } else {
        J[0] = dx; J[1] = dy;
      }
      for (let i = 0; i < n; i += 1) {
        Jtr[i] += wt * J[i] * r;
        for (let j = i; j < n; j += 1) JtJ[i * n + j] += wt * J[i] * J[j];
      }
    }
    for (let i = 0; i < n; i += 1) for (let j = 0; j < i; j += 1) JtJ[i * n + j] = JtJ[j * n + i];
    for (let i = 0; i < n; i += 1) JtJ[i * n + i] *= 1.0001;
    const delta = solveSym(JtJ, Jtr, n);
    if (!delta) break;
    let step;
    if (full) {
      // Parameters are about the centre: x' = x + p0 (x - cx) + p1 (y - cy) + p2, likewise y.
      const [p0, p1, p2, p3, p4, p5] = delta.map((v) => -v);
      const B = [1 + p0, p1, p2 - p0 * cx - p1 * cy, p3, 1 + p4, p5 - p3 * cx - p4 * cy];
      // Compose the increment in photo space: A <- B o A.
      const a0 = B[0] * A[0] + B[1] * A[3];
      const a1 = B[0] * A[1] + B[1] * A[4];
      const a2 = B[0] * A[2] + B[1] * A[5] + B[2];
      const a3 = B[3] * A[0] + B[4] * A[3];
      const a4 = B[3] * A[1] + B[4] * A[4];
      const a5 = B[3] * A[2] + B[4] * A[5] + B[5];
      A[0] = a0; A[1] = a1; A[2] = a2; A[3] = a3; A[4] = a4; A[5] = a5;
      clampLinear(A, cx, cy);
      step = Math.hypot(p2, p5) + Math.hypot(p0, p1, p3, p4) * Math.max(w, h);
    } else {
      A[2] -= delta[0];
      A[5] -= delta[1];
      step = Math.hypot(delta[0], delta[1]);
    }
    if (step < 0.01) break;
  }
}

function solveSym(M, b, n) {
  const A = Float64Array.from(M);
  const x = Float64Array.from(b);
  for (let c = 0; c < n; c += 1) {
    let piv = c;
    for (let r = c + 1; r < n; r += 1) if (Math.abs(A[r * n + c]) > Math.abs(A[piv * n + c])) piv = r;
    if (Math.abs(A[piv * n + c]) < 1e-12) return null;
    if (piv !== c) {
      for (let k = 0; k < n; k += 1) { const t = A[c * n + k]; A[c * n + k] = A[piv * n + k]; A[piv * n + k] = t; }
      const t = x[c]; x[c] = x[piv]; x[piv] = t;
    }
    for (let r = c + 1; r < n; r += 1) {
      const f = A[r * n + c] / A[c * n + c];
      for (let k = c; k < n; k += 1) A[r * n + k] -= f * A[c * n + k];
      x[r] -= f * x[c];
    }
  }
  const out = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r -= 1) {
    let s = x[r];
    for (let k = r + 1; k < n; k += 1) s -= A[r * n + k] * out[k];
    out[r] = s / A[r * n + r];
  }
  return out;
}

// Exhaustive integer translation search (sum of absolute differences) within +-radius at one level.
function translationSearch(P, O, w, h, pts, radius) {
  let best = [0, 0];
  let bestCost = Infinity;
  for (let ty = -radius; ty <= radius; ty += 1) for (let tx = -radius; tx <= radius; tx += 1) {
    let cost = 0;
    for (let k = 0; k < pts.xs.length; k += 1) {
      const x = pts.xs[k];
      const y = pts.ys[k];
      const xi = Math.floor(x + tx);
      const yi = Math.floor(y + ty);
      const o = O[Math.floor(y) * w + Math.floor(x)];
      const p = xi < 0 || yi < 0 || xi >= w || yi >= h ? 0 : P[yi * w + xi];
      cost += Math.abs(p - o);
    }
    if (cost < bestCost) { bestCost = cost; best = [tx, ty]; }
  }
  return best;
}

// Register `warped` (the photo already warped by the four-point homography) against `original`. Both are grey
// planes of w x h. opts.maxShift (pixels, default 1.5 % of the long side), opts.levels (3).
// Returns { A, residual, before, ok, moved } where moved is the largest corner displacement in pixels.
export function refineRegistration(warped, original, w, h, opts = {}) {
  const levels = opts.levels || 3;
  const maxShift = opts.maxShift ?? Math.max(6, Math.round(Math.max(w, h) * 0.015));
  const O0 = gradientMagnitude(original, w, h);
  scaleOriginalEdges(O0);
  const P0 = gradientMagnitude(warped, w, h);
  matchEdgeScale(P0, O0);
  const P = pyramid(P0, w, h, levels);
  const O = pyramid(O0, w, h, levels);
  const fine = samples(O[0].plane, w, h, opts.samples || 60000);
  const before = residualOf(P[0].plane, O[0].plane, w, h, fine, IDENTITY);
  const A = [1, 0, 0, 0, 1, 0];
  const top = levels - 1;
  const f = 2 ** top;
  {
    const L = P[top];
    const pts = samples(O[top].plane, L.w, L.h, 20000);
    if (pts.xs.length) {
      const [tx, ty] = translationSearch(L.plane, O[top].plane, L.w, L.h, pts, Math.ceil(maxShift / f));
      A[2] = tx; A[5] = ty;
      gaussNewton(L.plane, O[top].plane, L.w, L.h, pts, A, false, 8);
    }
  }
  for (let l = top - 1; l >= 0; l -= 1) {
    A[2] *= 2; A[5] *= 2;
    const L = P[l];
    const pts = l === 0 ? fine : samples(O[l].plane, L.w, L.h, 30000);
    if (pts.xs.length) gaussNewton(L.plane, O[l].plane, L.w, L.h, pts, A, true, l === 0 ? 6 : 8);
  }
  const residual = residualOf(P[0].plane, O[0].plane, w, h, fine, A);
  if (!(residual < before)) {
    return { A: [...IDENTITY], residual: before, before, ok: before <= REGISTER_LIMIT, moved: 0 };
  }
  let moved = 0;
  for (const [x, y] of [[0, 0], [w, 0], [w, h], [0, h]]) {
    moved = Math.max(moved, Math.hypot(A[0] * x + A[1] * y + A[2] - x, A[3] * x + A[4] * y + A[5] - y));
  }
  return { A, residual, before, ok: residual <= REGISTER_LIMIT, moved };
}

// The registration residual of a grey plane against the original's gradient image (from gradientMagnitude), with no
// further motion: mean absolute gradient difference over mean original gradient at edge pixels.
export function alignmentResidual(warped, originalGrad, w, h, cap = 60000) {
  const P = gradientMagnitude(warped, w, h);
  matchEdgeScale(P, originalGrad);
  return residualOf(P, originalGrad, w, h, samples(originalGrad, w, h, cap), IDENTITY);
}

// Share of the original's pixels that are edges (above the mean of its gradient image): about 0.15 for a page of text,
// under 0.04 for a sparse sheet (a thin table or a few lines on a blank page).
export const SPARSE_EDGES = 0.04;
export function edgeFraction(originalGrad) {
  let count = 0;
  for (let i = 0; i < originalGrad.length; i += 1) if (originalGrad[i] > 0.999) count += 1;
  return originalGrad.length ? count / originalGrad.length : 0;
}

// How sure the alignment is, judged against the content itself: the residual where the photo sits, over the median
// residual with the photo moved `radius` pixels in eight directions. Lined up, the residual is a clear minimum (0.2 to
// 0.5 on a sparse sheet even when its own residual is high, because thin rules and small type blur in a photo); off by
// more than the radius it is about 1. Returns { residual, around, sharp }.
export const SHARP_LIMIT = 0.6;
// opts.skip (a 0/1 mask of w x h): leave out those pixels (the lifted ink, whose edges the original lacks).
export function alignmentCheck(warped, originalGrad, w, h, radius = 4, opts = {}) {
  const P = gradientMagnitude(warped, w, h);
  matchEdgeScale(P, originalGrad);
  let pts = samples(originalGrad, w, h, opts.cap || 60000);
  if (opts.skip) {
    const xs = [];
    const ys = [];
    for (let k = 0; k < pts.xs.length; k += 1) {
      if (opts.skip[(pts.ys[k] | 0) * w + (pts.xs[k] | 0)]) continue;
      xs.push(pts.xs[k]); ys.push(pts.ys[k]);
    }
    if (xs.length >= 200) pts = { xs: Float32Array.from(xs), ys: Float32Array.from(ys) };
  }
  const residual = residualOf(P, originalGrad, w, h, pts, IDENTITY);
  const ring = [];
  for (let k = 0; k < 8; k += 1) {
    const a = (k * Math.PI) / 4;
    ring.push(residualOf(P, originalGrad, w, h, pts, [1, 0, radius * Math.cos(a), 0, 1, radius * Math.sin(a)]));
  }
  const around = median(ring);
  return { residual, around, sharp: around > 0 ? residual / around : 1 };
}

// The affine as a homography matrix (row-major 3 x 3).
export function affineToH(A) {
  return [A[0], A[1], A[2], A[3], A[4], A[5], 0, 0, 1];
}

// ---- Local correction (Nakai, Iwata, Kise 2008, 3.3) ----
// After the global affine, the paper can still bend (curl, a fold): a smooth non-affine shift of a few pixels. The
// sheet is cut into square patches; each patch's shift is found by matching the photo's gradient image against the
// original's at the original's edge pixels only (blank and solid areas match ambiguously), an exhaustive integer
// search with a parabola for the sub-pixel part. Patches with too few edges take their neighbours' shift. A patch far
// from the median of its four neighbours is an outlier and takes that median. The result is a coarse grid of shifts,
// read bilinearly between patch centres.

export const FIELD_DEFAULTS = Object.freeze({
  patch: 0, // patch side in pixels; 0 = the long side / 14
  search: 0, // +- search in pixels; 0 = patch / 12, at least 4
  points: 220, // edge sample points per patch
  minPoints: 40, // a patch with fewer edge points takes its neighbours' shift
  outlier: 1.5, // pixels from the neighbour median that make a patch an outlier
  disagree: 0.34, // reject when more than this share of measured patches are outliers
  coverage: 0.15, // a field measured on fewer than this share of the grid's patches is not used
  aperture: 0.15, // smallest eigenvalue ratio of the original's structure tensor for a patch to be measured
});

function median(xs) {
  if (!xs.length) return 0;
  const s = Float64Array.from(xs).sort();
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// SAD of P shifted by (tx, ty) against O at the given points, integer shifts.
function patchCost(P, O, w, h, xs, ys, tx, ty) {
  let cost = 0;
  for (let k = 0; k < xs.length; k += 1) {
    const x = xs[k];
    const y = ys[k];
    const xi = x + tx;
    const yi = y + ty;
    const p = xi < 0 || yi < 0 || xi >= w || yi >= h ? 0 : P[yi * w + xi];
    // Clipped so handwriting (a large difference) cannot pull the match.
    const d = Math.abs(p - O[y * w + x]);
    cost += d < 3 ? d : 3;
  }
  return cost;
}

const parabola = (a, b, c) => {
  const den = a - 2 * b + c;
  return den > 1e-9 ? Math.max(-0.5, Math.min(0.5, (a - c) / (2 * den))) : 0;
};

// Shift field between `warped` and `original` (grey planes, w x h, already globally registered).
// Returns { gw, gh, patch, dx, dy, measured, outliers, share, ok, spread, resid } where dx/dy (Float32Array gw*gh) are
// patch-centre shifts in pixels (original pixel (x, y) matches warped (x + dx, y + dy)), measured says which patches
// had enough edges, outliers which were repaired, share the outlier share of measured patches, ok share <= disagree,
// spread the largest shift and resid (per patch) how far the raw shift sat from the repaired, smoothed field.
export function localField(warped, original, w, h, opts = {}) {
  const o = { ...FIELD_DEFAULTS, ...opts };
  const patch = o.patch || Math.max(48, Math.round(Math.max(w, h) / 14));
  const search = o.search || Math.max(4, Math.round(patch / 24));
  const gw = Math.max(1, Math.round(w / patch));
  const gh = Math.max(1, Math.round(h / patch));
  const P = gradientMagnitude(warped, w, h);
  let O = o.originalGrad;
  if (!O) { O = gradientMagnitude(original, w, h); scaleOriginalEdges(O); }
  matchEdgeScale(P, O);
  const D = o.lk !== 0 ? derivatives(P, w, h) : null;
  const n = gw * gh;
  const dx = new Float32Array(n);
  const dy = new Float32Array(n);
  const measured = new Uint8Array(n);
  const xsBuf = new Int32Array(o.points);
  const ysBuf = new Int32Array(o.points);
  for (let gy = 0; gy < gh; gy += 1) for (let gx = 0; gx < gw; gx += 1) {
    const x0 = Math.max(search, Math.floor((gx * w) / gw));
    const x1 = Math.min(w - search, Math.floor(((gx + 1) * w) / gw));
    const y0 = Math.max(search, Math.floor((gy * h) / gh));
    const y1 = Math.min(h - search, Math.floor(((gy + 1) * h) / gh));
    let count = 0;
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) if (O[y * w + x] > 2) count += 1;
    if (count < o.minPoints) continue;
    const stride = Math.max(1, Math.ceil(Math.sqrt(count / o.points)));
    let m = 0;
    for (let y = y0; y < y1 && m < o.points; y += stride) for (let x = x0; x < x1 && m < o.points; x += stride) {
      if (O[y * w + x] > 2) { xsBuf[m] = x; ysBuf[m] = y; m += 1; }
    }
    if (m < o.minPoints) continue;
    const xs = xsBuf.subarray(0, m);
    const ys = ysBuf.subarray(0, m);
    // The aperture problem: a patch whose edges run one way (a long table rule) fixes only the shift across them.
    // The original's structure tensor over the points; a patch whose smaller eigenvalue is under opts.aperture of
    // the larger is left unmeasured and takes its neighbours' shift.
    {
      let t11 = 0, t12 = 0, t22 = 0;
      for (let k = 0; k < m; k += 1) {
        const i = ys[k] * w + xs[k];
        const ex = (O[i + 1] - O[i - 1]) / 2;
        const ey = (O[i + w] - O[i - w]) / 2;
        t11 += ex * ex; t12 += ex * ey; t22 += ey * ey;
      }
      const tr = t11 + t22;
      const disc = Math.sqrt(Math.max(0, ((t11 - t22) / 2) ** 2 + t12 * t12));
      const lmax = tr / 2 + disc;
      const lmin = tr / 2 - disc;
      if (o.debug) o.debug.push({ gx, gy, ratio: lmax > 0 ? lmin / lmax : 0 });
      if (!(lmax > 0) || lmin / lmax < o.aperture) continue;
    }
    const side = 2 * search + 1;
    const costs = new Float64Array(side * side);
    let best = 0;
    for (let ty = -search; ty <= search; ty += 1) for (let tx = -search; tx <= search; tx += 1) {
      const k = (ty + search) * side + tx + search;
      costs[k] = patchCost(P, O, w, h, xs, ys, tx, ty);
      if (costs[k] < costs[best]) best = k;
    }
    const bx = (best % side) - search;
    const by = Math.floor(best / side) - search;
    // A best shift on the search border is not a minimum: leave the patch unmeasured.
    if (Math.abs(bx) === search || Math.abs(by) === search) continue;
    const c = costs[best];
    let ux = bx + parabola(costs[best - 1], c, costs[best + 1]);
    let uy = by + parabola(costs[best - side], c, costs[best + side]);
    // Sub-pixel: a few Huber-weighted Lucas-Kanade steps for the patch translation.
    if (o.lk !== 0) {
      for (let it = 0; it < (o.lk || 3); it += 1) {
        let a11 = 0, a12 = 0, a22 = 0, b1 = 0, b2 = 0;
        for (let k = 0; k < m; k += 1) {
          const x = xs[k] + 0.5;
          const y = ys[k] + 0.5;
          const r = samplePlane(P, w, h, x + ux, y + uy) - O[ys[k] * w + xs[k]];
          const wt = Math.abs(r) <= 1 ? 1 : 1 / Math.abs(r);
          const jx = samplePlane(D.gx, w, h, x + ux, y + uy);
          const jy = samplePlane(D.gy, w, h, x + ux, y + uy);
          a11 += wt * jx * jx; a12 += wt * jx * jy; a22 += wt * jy * jy;
          b1 += wt * jx * r; b2 += wt * jy * r;
        }
        const det = a11 * a22 - a12 * a12;
        if (!(det > 1e-9)) break;
        const sx = -(a22 * b1 - a12 * b2) / det;
        const sy = -(a11 * b2 - a12 * b1) / det;
        if (!(Math.abs(sx) < 1.5 && Math.abs(sy) < 1.5)) break;
        ux += sx;
        uy += sy;
        if (Math.hypot(sx, sy) < 0.02) break;
      }
    }
    const i = gy * gw + gx;
    dx[i] = ux;
    dy[i] = uy;
    measured[i] = 1;
  }
  const neighbours = (arr, ok, i) => {
    const gx = i % gw;
    const gy = (i / gw) | 0;
    const out = [];
    if (gx > 0 && ok[i - 1]) out.push(arr[i - 1]);
    if (gx < gw - 1 && ok[i + 1]) out.push(arr[i + 1]);
    if (gy > 0 && ok[i - gw]) out.push(arr[i - gw]);
    if (gy < gh - 1 && ok[i + gw]) out.push(arr[i + gw]);
    return out;
  };
  // Outliers: far from the median of their measured neighbours.
  const outliers = new Uint8Array(n);
  let measuredCount = 0;
  let outlierCount = 0;
  for (let i = 0; i < n; i += 1) {
    if (!measured[i]) continue;
    measuredCount += 1;
    const nx = neighbours(dx, measured, i);
    if (nx.length < 2) continue;
    const mx = median(nx);
    const my = median(neighbours(dy, measured, i));
    if (Math.hypot(dx[i] - mx, dy[i] - my) > o.outlier) { outliers[i] = 1; outlierCount += 1; }
  }
  const good = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) good[i] = measured[i] && !outliers[i] ? 1 : 0;
  const rawX = Float32Array.from(dx);
  const rawY = Float32Array.from(dy);
  // Repair outliers with the median of good neighbours; then fill unmeasured patches outward, ring by ring.
  for (let i = 0; i < n; i += 1) {
    if (!outliers[i]) continue;
    const nx = neighbours(dx, good, i);
    if (nx.length) { dx[i] = median(nx); dy[i] = median(neighbours(dy, good, i)); }
  }
  const known = Uint8Array.from(measured);
  let goodCount = 0;
  for (let i = 0; i < n; i += 1) goodCount += good[i];
  if (!goodCount) known.fill(0);
  let mxAll = 0;
  let myAll = 0;
  {
    const gxs = [];
    const gys = [];
    for (let i = 0; i < n; i += 1) if (good[i]) { gxs.push(dx[i]); gys.push(dy[i]); }
    mxAll = median(gxs);
    myAll = median(gys);
  }
  for (let pass = 0; pass < gw + gh; pass += 1) {
    const add = [];
    for (let i = 0; i < n; i += 1) {
      if (known[i]) continue;
      const nx = neighbours(dx, known, i);
      if (nx.length) add.push([i, nx.reduce((s, v) => s + v, 0) / nx.length, neighbours(dy, known, i).reduce((s, v) => s + v, 0) / nx.length]);
    }
    if (!add.length) break;
    for (const [i, x, y] of add) { dx[i] = x; dy[i] = y; known[i] = 1; }
  }
  for (let i = 0; i < n; i += 1) if (!known[i]) { dx[i] = mxAll; dy[i] = myAll; }
  // Light smoothing (3 x 3 mean, measured patches weigh double) so the field is smooth between patches.
  const smooth = (arr) => {
    const out = new Float32Array(n);
    for (let gy = 0; gy < gh; gy += 1) for (let gx = 0; gx < gw; gx += 1) {
      let s = 0;
      let wsum = 0;
      for (let yy = Math.max(0, gy - 1); yy <= Math.min(gh - 1, gy + 1); yy += 1) {
        for (let xx = Math.max(0, gx - 1); xx <= Math.min(gw - 1, gx + 1); xx += 1) {
          const j = yy * gw + xx;
          const wt = (good[j] ? 2 : 1) * (xx === gx && yy === gy ? 2 : 1);
          s += wt * arr[j];
          wsum += wt;
        }
      }
      out[gy * gw + gx] = s / wsum;
    }
    return out;
  };
  const sx = o.smooth === false ? Float32Array.from(dx) : smooth(dx);
  const sy = o.smooth === false ? Float32Array.from(dy) : smooth(dy);
  const resid = new Float32Array(n);
  let spread = 0;
  for (let i = 0; i < n; i += 1) {
    resid[i] = measured[i] && !outliers[i] ? Math.hypot(rawX[i] - sx[i], rawY[i] - sy[i]) : 0;
    spread = Math.max(spread, Math.hypot(sx[i], sy[i]));
  }
  const share = measuredCount ? outlierCount / measuredCount : 0;
  const usable = fieldUsable(measured, gw, gh, o.coverage);
  return { gw, gh, patch, w, h, dx: sx, dy: sy, measured, outliers, share, ok: !usable || share <= o.disagree, usable, measuredCount, spread, resid };
}

// Whether a field's measured patches can carry a local correction: enough of the grid (at least `coverage` of its
// patches, and 4) and spread over two rows and two columns at least, so the shifts are pinned both ways. A field that
// is not usable is neither applied nor a reason to reject (a drawing with a single band of content measures one row of
// patches, whose few neighbours make most of them look like outliers).
export function fieldUsable(measured, gw, gh, coverage = FIELD_DEFAULTS.coverage) {
  const rows = new Set();
  const cols = new Set();
  let count = 0;
  for (let i = 0; i < measured.length; i += 1) {
    if (!measured[i]) continue;
    count += 1;
    rows.add((i / gw) | 0);
    cols.add(i % gw);
  }
  return count >= Math.max(4, coverage * gw * gh) && rows.size >= 2 && cols.size >= 2;
}

// The field's shift at pixel centre (x, y), bilinear between patch centres, clamped at the border.
export function fieldAt(field, x, y) {
  const { gw, gh, w, h, dx, dy } = field;
  const fx = Math.max(0, Math.min(gw - 1, (x * gw) / w - 0.5));
  const fy = Math.max(0, Math.min(gh - 1, (y * gh) / h - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(gw - 1, x0 + 1);
  const y1 = Math.min(gh - 1, y0 + 1);
  const ax = fx - x0;
  const ay = fy - y0;
  const i00 = y0 * gw + x0, i10 = y0 * gw + x1, i01 = y1 * gw + x0, i11 = y1 * gw + x1;
  return {
    x: (dx[i00] * (1 - ax) + dx[i10] * ax) * (1 - ay) + (dx[i01] * (1 - ax) + dx[i11] * ax) * ay,
    y: (dy[i00] * (1 - ax) + dy[i10] * ax) * (1 - ay) + (dy[i01] * (1 - ax) + dy[i11] * ax) * ay,
  };
}

// Fills dxRow / dyRow with the field's shifts along pixel row y (the row form of fieldAt, for warp's rowShift).
export function fieldRow(field, y, dxRow, dyRow) {
  const { gw, gh, w, h, dx, dy } = field;
  const fy = Math.max(0, Math.min(gh - 1, ((y + 0.5) * gh) / h - 0.5));
  const y0 = Math.floor(fy);
  const y1 = Math.min(gh - 1, y0 + 1);
  const ay = fy - y0;
  for (let x = 0; x < dxRow.length; x += 1) {
    const fx = Math.max(0, Math.min(gw - 1, ((x + 0.5) * gw) / w - 0.5));
    const x0 = Math.floor(fx);
    const x1 = Math.min(gw - 1, x0 + 1);
    const ax = fx - x0;
    const i00 = y0 * gw + x0, i10 = y0 * gw + x1, i01 = y1 * gw + x0, i11 = y1 * gw + x1;
    dxRow[x] = (dx[i00] * (1 - ax) + dx[i10] * ax) * (1 - ay) + (dx[i01] * (1 - ax) + dx[i11] * ax) * ay;
    dyRow[x] = (dy[i00] * (1 - ax) + dy[i10] * ax) * (1 - ay) + (dy[i01] * (1 - ax) + dy[i11] * ax) * ay;
  }
}
