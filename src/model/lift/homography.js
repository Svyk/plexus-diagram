// Shared with roam-plexus (src/vendor/lift/): keep byte for byte. Plane projective geometry for the lift: a 3 x 3
// homography from four point pairs, its inverse, applying it, a bilinear warp, and a page-corner guess for a photo
// without marks.
//
// H is a row-major array of 9 numbers with H[8] = 1. apply(H, p) maps p = { x, y } through it. Image coordinates are
// continuous: pixel (i, j) covers [i, i + 1) x [j, j + 1).

import { components, otsu, resizeArea, toGray } from "./raster.js";

const finite = (n) => typeof n === "number" && Number.isFinite(n);

// Solve the n x n system A x = b in place (Gaussian elimination, partial pivoting). Null when singular.
function solve(A, b, n) {
  for (let c = 0; c < n; c += 1) {
    let piv = c;
    for (let r = c + 1; r < n; r += 1) if (Math.abs(A[r * n + c]) > Math.abs(A[piv * n + c])) piv = r;
    if (Math.abs(A[piv * n + c]) < 1e-12) return null;
    if (piv !== c) {
      for (let k = 0; k < n; k += 1) {
        const t = A[c * n + k];
        A[c * n + k] = A[piv * n + k];
        A[piv * n + k] = t;
      }
      const t = b[c];
      b[c] = b[piv];
      b[piv] = t;
    }
    for (let r = c + 1; r < n; r += 1) {
      const f = A[r * n + c] / A[c * n + c];
      if (!f) continue;
      for (let k = c; k < n; k += 1) A[r * n + k] -= f * A[c * n + k];
      b[r] -= f * b[c];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r -= 1) {
    let s = b[r];
    for (let k = r + 1; k < n; k += 1) s -= A[r * n + k] * x[k];
    x[r] = s / A[r * n + r];
  }
  return x;
}

export function multiply(A, B) {
  const out = new Array(9).fill(0);
  for (let r = 0; r < 3; r += 1) for (let c = 0; c < 3; c += 1) {
    out[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
  }
  return out;
}

function normalise(H) {
  const s = H[8];
  return Math.abs(s) > 1e-15 ? H.map((v) => v / s) : H.slice();
}

// Hartley normalisation: centroid to the origin, mean distance sqrt(2).
function conditioner(pts) {
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const d = pts.reduce((s, p) => s + Math.hypot(p.x - cx, p.y - cy), 0) / pts.length || 1;
  const k = Math.SQRT2 / d;
  return [k, 0, -k * cx, 0, k, -k * cy, 0, 0, 1];
}

export function invert(H) {
  const [a, b, c, d, e, f, g, h, i] = H;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!finite(det) || Math.abs(det) < 1e-15) return null;
  const inv = [
    A, -(b * i - c * h), b * f - c * e,
    B, a * i - c * g, -(a * f - c * d),
    C, -(a * h - b * g), a * e - b * d,
  ].map((v) => v / det);
  return normalise(inv);
}

export function apply(H, p) {
  const d = H[6] * p.x + H[7] * p.y + H[8];
  return { x: (H[0] * p.x + H[1] * p.y + H[2]) / d, y: (H[3] * p.x + H[4] * p.y + H[5]) / d };
}

// The homography taking src[k] to dst[k] for four point pairs (normalised DLT). Null for a degenerate set.
export function homographyFrom4(src, dst) {
  if (!Array.isArray(src) || !Array.isArray(dst) || src.length !== 4 || dst.length !== 4) return null;
  if (![...src, ...dst].every((p) => p && finite(p.x) && finite(p.y))) return null;
  const Ts = conditioner(src);
  const Td = conditioner(dst);
  const s = src.map((p) => apply(Ts, p));
  const d = dst.map((p) => apply(Td, p));
  const A = new Float64Array(64);
  const b = new Float64Array(8);
  for (let k = 0; k < 4; k += 1) {
    const { x, y } = s[k];
    const { x: u, y: v } = d[k];
    const r0 = 2 * k * 8;
    const r1 = (2 * k + 1) * 8;
    A[r0] = x; A[r0 + 1] = y; A[r0 + 2] = 1; A[r0 + 6] = -u * x; A[r0 + 7] = -u * y;
    A[r1 + 3] = x; A[r1 + 4] = y; A[r1 + 5] = 1; A[r1 + 6] = -v * x; A[r1 + 7] = -v * y;
    b[2 * k] = u;
    b[2 * k + 1] = v;
  }
  const h = solve(A, b, 8);
  if (!h) return null;
  const Hn = [...h, 1];
  const TdInv = invert(Td);
  return normalise(multiply(multiply(TdInv, Hn), Ts));
}

// Scale both sides: the homography that takes (x / sIn) through H and multiplies the result by sOut.
export function rescale(H, sIn, sOut) {
  return normalise(multiply(multiply([sOut, 0, 0, 0, sOut, 0, 0, 0, 1], H), [1 / sIn, 0, 0, 0, 1 / sIn, 0, 0, 0, 1]));
}

// Bilinear warp. H maps output coordinates to input coordinates. Outside the input reads transparent white.
// rowShift (optional) is a local displacement before H: rowShift(y, dx, dy) fills the shifts of output row y (pixels),
// so output pixel (x, y) reads the input at H(x + 0.5 + dx[x], y + 0.5 + dy[x]).
export function warp(img, H, outW, outH, rowShift = null) {
  const { width: w, height: h, data } = img;
  const out = new Uint8ClampedArray(outW * outH * 4);
  const [a, b, c, d, e, f, g, hh, i] = H;
  const sdx = rowShift ? new Float32Array(outW) : null;
  const sdy = rowShift ? new Float32Array(outW) : null;
  for (let y = 0; y < outH; y += 1) {
    const yc = y + 0.5;
    let X = a * 0.5 + b * yc + c;
    let Y = d * 0.5 + e * yc + f;
    let W = g * 0.5 + hh * yc + i;
    let o = y * outW * 4;
    if (rowShift) rowShift(y, sdx, sdy);
    for (let x = 0; x < outW; x += 1, X += a, Y += d, W += g, o += 4) {
      let u;
      let v;
      if (rowShift) {
        const qx = x + 0.5 + sdx[x];
        const qy = yc + sdy[x];
        const Wq = g * qx + hh * qy + i;
        u = (a * qx + b * qy + c) / Wq - 0.5;
        v = (d * qx + e * qy + f) / Wq - 0.5;
      } else {
        u = X / W - 0.5;
        v = Y / W - 0.5;
      }
      if (!(u > -1 && v > -1 && u < w && v < h)) {
        out[o] = 255; out[o + 1] = 255; out[o + 2] = 255; out[o + 3] = 0;
        continue;
      }
      let x0 = Math.floor(u);
      let y0 = Math.floor(v);
      let fx = u - x0;
      let fy = v - y0;
      if (x0 < 0) { x0 = 0; fx = 0; }
      if (y0 < 0) { y0 = 0; fy = 0; }
      const x1 = x0 + 1 < w ? x0 + 1 : x0;
      const y1 = y0 + 1 < h ? y0 + 1 : y0;
      const k00 = (y0 * w + x0) * 4;
      const k10 = (y0 * w + x1) * 4;
      const k01 = (y1 * w + x0) * 4;
      const k11 = (y1 * w + x1) * 4;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      out[o] = data[k00] * w00 + data[k10] * w10 + data[k01] * w01 + data[k11] * w11;
      out[o + 1] = data[k00 + 1] * w00 + data[k10 + 1] * w10 + data[k01 + 1] * w01 + data[k11 + 1] * w11;
      out[o + 2] = data[k00 + 2] * w00 + data[k10 + 2] * w10 + data[k01 + 2] * w01 + data[k11 + 2] * w11;
      out[o + 3] = data[k00 + 3] * w00 + data[k10 + 3] * w10 + data[k01 + 3] * w01 + data[k11 + 3] * w11;
    }
  }
  return { width: outW, height: outH, data: out };
}

// The same warp on a plane (Float32Array). Outside the input reads `outside`.
export function warpPlane(src, w, h, H, outW, outH, outside = 255) {
  const out = new Float32Array(outW * outH);
  const [a, b, c, d, e, f, g, hh, i] = H;
  for (let y = 0; y < outH; y += 1) {
    const yc = y + 0.5;
    let X = a * 0.5 + b * yc + c;
    let Y = d * 0.5 + e * yc + f;
    let W = g * 0.5 + hh * yc + i;
    let o = y * outW;
    for (let x = 0; x < outW; x += 1, X += a, Y += d, W += g, o += 1) {
      const u = X / W - 0.5;
      const v = Y / W - 0.5;
      if (!(u > -1 && v > -1 && u < w && v < h)) { out[o] = outside; continue; }
      let x0 = Math.floor(u);
      let y0 = Math.floor(v);
      let fx = u - x0;
      let fy = v - y0;
      if (x0 < 0) { x0 = 0; fx = 0; }
      if (y0 < 0) { y0 = 0; fy = 0; }
      const x1 = x0 + 1 < w ? x0 + 1 : x0;
      const y1 = y0 + 1 < h ? y0 + 1 : y0;
      const r0 = y0 * w;
      const r1 = y1 * w;
      const top = src[r0 + x0] + (src[r0 + x1] - src[r0 + x0]) * fx;
      const bot = src[r1 + x0] + (src[r1 + x1] - src[r1 + x0]) * fx;
      out[o] = top + (bot - top) * fy;
    }
  }
  return out;
}

// Total least squares line through points: { nx, ny, c } with nx * x + ny * y = c.
function fitLine(pts) {
  const n = pts.length;
  if (n < 2) return null;
  let mx = 0, my = 0;
  for (const p of pts) { mx += p.x; my += p.y; }
  mx /= n; my /= n;
  let sxx = 0, sxy = 0, syy = 0;
  for (const p of pts) {
    const dx = p.x - mx;
    const dy = p.y - my;
    sxx += dx * dx; sxy += dx * dy; syy += dy * dy;
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const nx = -Math.sin(theta);
  const ny = Math.cos(theta);
  return { nx, ny, c: nx * mx + ny * my };
}

function meet(l1, l2) {
  const det = l1.nx * l2.ny - l1.ny * l2.nx;
  if (Math.abs(det) < 1e-9) return null;
  return { x: (l1.c * l2.ny - l1.ny * l2.c) / det, y: (l1.nx * l2.c - l1.c * l2.nx) / det };
}

function segDist(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len));
  return { d: Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y), t };
}

// Corners of the brightest large region (the page against a darker table), TL TR BR BL in image pixels, from a
// copy shrunk to about 600 px. Each side is a line fitted to the region's border, so a corner hidden by a thumb
// still lands where the edges meet. Returns { corners, score } (score = region area / quad area) or null.
export function pageQuadGuess(img, opts = {}) {
  const long = Math.max(img.width, img.height);
  const target = opts.size || 600;
  const k = long > target ? target / long : 1;
  const sw = Math.max(8, Math.round(img.width * k));
  const sh = Math.max(8, Math.round(img.height * k));
  const small = k < 1 ? resizeArea(img, sw, sh) : img;
  const gray = toGray(small);
  const t = otsu(gray);
  const mask = new Uint8Array(sw * sh);
  for (let i = 0; i < mask.length; i += 1) mask[i] = gray[i] > t ? 1 : 0;
  const cc = components(mask, sw, sh);
  let best = 0;
  for (let id = 1; id <= cc.count; id += 1) if (!best || cc.area[id] > cc.area[best]) best = id;
  if (!best || cc.area[best] < sw * sh * 0.12) return null;
  // Outer border only: the page's pixels next to background that reaches the image edge (print inside the page
  // makes holes, and their rims are not page edges).
  const lab = cc.labels;
  const bgMask = new Uint8Array(sw * sh);
  for (let i = 0; i < bgMask.length; i += 1) bgMask[i] = lab[i] === best ? 0 : 1;
  const bcc = components(bgMask, sw, sh);
  const outside = new Uint8Array(bcc.count + 1);
  for (let id = 1; id <= bcc.count; id += 1) {
    if (bcc.x0[id] === 0 || bcc.y0[id] === 0 || bcc.x1[id] === sw - 1 || bcc.y1[id] === sh - 1) outside[id] = 1;
  }
  const out = (p) => bgMask[p] && outside[bcc.labels[p]];
  const border = [];
  for (let y = 0; y < sh; y += 1) for (let x = 0; x < sw; x += 1) {
    const p = y * sw + x;
    if (lab[p] !== best) continue;
    if (x === 0 || y === 0 || x === sw - 1 || y === sh - 1 || out(p - 1) || out(p + 1) || out(p - sw) || out(p + sw)) {
      border.push({ x: x + 0.5, y: y + 0.5 });
    }
  }
  let tl = border[0], tr = border[0], br = border[0], bl = border[0];
  for (const p of border) {
    if (p.x + p.y < tl.x + tl.y) tl = p;
    if (p.x + p.y > br.x + br.y) br = p;
    if (p.x - p.y > tr.x - tr.y) tr = p;
    if (p.x - p.y < bl.x - bl.y) bl = p;
  }
  let quad = [tl, tr, br, bl];
  const sides = [[], [], [], []];
  for (const p of border) {
    let bestSide = -1;
    let bestD = Infinity;
    let bestT = 0;
    for (let s = 0; s < 4; s += 1) {
      const { d, t: tt } = segDist(p, quad[s], quad[(s + 1) % 4]);
      if (d < bestD) { bestD = d; bestSide = s; bestT = tt; }
    }
    if (bestD < Math.max(sw, sh) * 0.03 && bestT > 0.12 && bestT < 0.88) sides[bestSide].push(p);
  }
  const lines = sides.map(fitLine);
  if (lines.every(Boolean)) {
    const fitted = [meet(lines[3], lines[0]), meet(lines[0], lines[1]), meet(lines[1], lines[2]), meet(lines[2], lines[3])];
    if (fitted.every((p) => p && p.x > -sw * 0.1 && p.y > -sh * 0.1 && p.x < sw * 1.1 && p.y < sh * 1.1)) quad = fitted;
  }
  let area = 0;
  for (let i = 0; i < 4; i += 1) area += quad[i].x * quad[(i + 1) % 4].y - quad[(i + 1) % 4].x * quad[i].y;
  area = Math.abs(area / 2);
  const sx = img.width / sw;
  const sy = img.height / sh;
  return {
    corners: quad.map((p) => ({ x: p.x * sx, y: p.y * sy })),
    score: area ? Math.min(1, cc.area[best] / area) : 0,
  };
}
