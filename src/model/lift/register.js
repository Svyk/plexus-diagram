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
  const P = pyramid(gradientMagnitude(warped, w, h), w, h, levels);
  const O = pyramid(gradientMagnitude(original, w, h), w, h, levels);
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

// The affine as a homography matrix (row-major 3 x 3).
export function affineToH(A) {
  return [A[0], A[1], A[2], A[3], A[4], A[5], 0, 0, 1];
}
