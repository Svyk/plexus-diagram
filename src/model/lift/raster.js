// Shared with roam-plexus (src/vendor/lift/): keep byte for byte. Typed-array raster helpers for the lift core.
//
// An image is { width, height, data: Uint8ClampedArray RGBA } (ImageData shape). A plane is a Float32Array of
// width * height values (grey 0..255, a gradient, a difference). A mask is a Uint8Array of 0/1. Pixel (i, j)
// covers [i, i + 1) x [j, j + 1); its centre is (i + 0.5, j + 0.5). Every filter is one pass per axis.

export function makeImage(width, height, fill = 0) {
  const data = new Uint8ClampedArray(width * height * 4);
  if (fill) data.fill(fill);
  return { width, height, data };
}

// Rec. 601 luma, 0..255.
export function toGray(img) {
  const { width, height, data } = img;
  const n = width * height;
  const out = new Float32Array(n);
  for (let i = 0, k = 0; i < n; i += 1, k += 4) out[i] = 0.299 * data[k] + 0.587 * data[k + 1] + 0.114 * data[k + 2];
  return out;
}

function areaTaps(inN, outN) {
  const scale = inN / outN;
  const taps = Math.ceil(scale) + 2;
  const first = new Int32Array(outN);
  const weights = new Float32Array(outN * taps);
  for (let o = 0; o < outN; o += 1) {
    const a = o * scale;
    const b = Math.min(inN, a + scale);
    const i0 = Math.floor(a);
    first[o] = i0;
    for (let t = 0; t < taps; t += 1) {
      const i = i0 + t;
      if (i >= inN) break;
      const w = Math.min(b, i + 1) - Math.max(a, i);
      if (w > 0) weights[o * taps + t] = w / scale;
    }
  }
  return { first, weights, taps };
}

// Area-average resample of an RGBA image to outW x outH (meant for shrinking). Separable, two passes.
export function resizeArea(img, outW, outH) {
  const { width: w, height: h, data } = img;
  if (outW === w && outH === h) return { width: w, height: h, data: new Uint8ClampedArray(data) };
  const hx = areaTaps(w, outW);
  const vy = areaTaps(h, outH);
  const stride = outW * 4;
  const mid = new Float32Array(stride * h);
  for (let y = 0; y < h; y += 1) {
    const row = y * w * 4;
    const dst = y * stride;
    for (let o = 0; o < outW; o += 1) {
      let r = 0, g = 0, b = 0, a = 0;
      const i0 = hx.first[o];
      const base = o * hx.taps;
      for (let t = 0; t < hx.taps; t += 1) {
        const wt = hx.weights[base + t];
        if (wt === 0) continue;
        const k = row + (i0 + t) * 4;
        r += data[k] * wt; g += data[k + 1] * wt; b += data[k + 2] * wt; a += data[k + 3] * wt;
      }
      const m = dst + o * 4;
      mid[m] = r; mid[m + 1] = g; mid[m + 2] = b; mid[m + 3] = a;
    }
  }
  const out = makeImage(outW, outH);
  const od = out.data;
  const acc = new Float32Array(stride);
  for (let o = 0; o < outH; o += 1) {
    const j0 = vy.first[o];
    const base = o * vy.taps;
    for (let t = 0; t < vy.taps; t += 1) {
      const wt = vy.weights[base + t];
      if (wt === 0) continue;
      const src = (j0 + t) * stride;
      for (let x = 0; x < stride; x += 1) acc[x] += mid[src + x] * wt;
    }
    const dst = o * stride;
    for (let x = 0; x < stride; x += 1) { od[dst + x] = acc[x]; acc[x] = 0; }
  }
  return out;
}

// Area-average shrink of a plane by an integer factor (edge blocks average what they hold).
export function shrinkPlane(src, w, h, factor) {
  const ow = Math.ceil(w / factor);
  const oh = Math.ceil(h / factor);
  const out = new Float32Array(ow * oh);
  const cnt = new Float32Array(ow * oh);
  for (let y = 0; y < h; y += 1) {
    const oy = (y / factor) | 0;
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const o = oy * ow + ((x / factor) | 0);
      out[o] += src[row + x];
      cnt[o] += 1;
    }
  }
  for (let i = 0; i < out.length; i += 1) out[i] /= cnt[i];
  return { plane: out, width: ow, height: oh };
}

// Bilinear sample of a plane at continuous (x, y), edges clamped.
export function samplePlane(src, w, h, x, y) {
  let u = x - 0.5;
  let v = y - 0.5;
  if (u < 0) u = 0; else if (u > w - 1) u = w - 1;
  if (v < 0) v = 0; else if (v > h - 1) v = h - 1;
  const x0 = u | 0;
  const y0 = v | 0;
  const x1 = x0 + 1 < w ? x0 + 1 : x0;
  const y1 = y0 + 1 < h ? y0 + 1 : y0;
  const fx = u - x0;
  const fy = v - y0;
  const a = src[y0 * w + x0];
  const b = src[y0 * w + x1];
  const c = src[y1 * w + x0];
  const d = src[y1 * w + x1];
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
}

// Enlarge a coarse plane back to w x h, bilinear, cell centres aligned (cell size = factor pixels).
export function expandPlane(src, sw, sh, factor, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const sy = (y + 0.5) / factor;
    for (let x = 0; x < w; x += 1) out[y * w + x] = samplePlane(src, sw, sh, (x + 0.5) / factor, sy);
  }
  return out;
}

// Running-sum box blur of radius r (window 2r + 1), edges replicated. Two passes.
export function boxBlur(src, w, h, r) {
  if (r <= 0) return new Float32Array(src);
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const win = 2 * r + 1;
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    let sum = src[row] * (r + 1);
    for (let i = 1; i <= r; i += 1) sum += src[row + Math.min(w - 1, i)];
    for (let x = 0; x < w; x += 1) {
      tmp[row + x] = sum / win;
      sum += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x += 1) {
    let sum = tmp[x] * (r + 1);
    for (let i = 1; i <= r; i += 1) sum += tmp[Math.min(h - 1, i) * w + x];
    for (let y = 0; y < h; y += 1) {
      out[y * w + x] = sum / win;
      sum += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

// One line of a running max (sign = 1) or min (sign = -1) over a window of radius r, with a monotonic deque.
function extremeLine(src, dst, start, step, n, r, sign, dq) {
  let head = 0;
  let tail = 0;
  let next = 0;
  for (let i = 0; i < n; i += 1) {
    const hi = Math.min(n - 1, i + r);
    while (next <= hi) {
      const v = src[start + next * step] * sign;
      while (tail > head && src[start + dq[tail - 1] * step] * sign <= v) tail -= 1;
      dq[tail] = next;
      tail += 1;
      next += 1;
    }
    while (dq[head] < i - r) head += 1;
    dst[start + i * step] = src[start + dq[head] * step];
  }
}

function extremeFilter(src, w, h, r, sign, Type) {
  if (r <= 0) return new Type(src);
  const tmp = new Type(w * h);
  const out = new Type(w * h);
  const dq = new Int32Array(Math.max(w, h) + 1);
  for (let y = 0; y < h; y += 1) extremeLine(src, tmp, y * w, 1, w, r, sign, dq);
  for (let x = 0; x < w; x += 1) extremeLine(tmp, out, x, w, h, r, sign, dq);
  return out;
}

// Square-window max / min of radius r on a plane.
export const maxFilter = (src, w, h, r) => extremeFilter(src, w, h, r, 1, Float32Array);
export const minFilter = (src, w, h, r) => extremeFilter(src, w, h, r, -1, Float32Array);
// Square dilation / erosion of a 0/1 mask.
export const dilateMask = (mask, w, h, r) => extremeFilter(mask, w, h, r, 1, Uint8Array);
export const erodeMask = (mask, w, h, r) => extremeFilter(mask, w, h, r, -1, Uint8Array);

// 8-connected components of a mask. Returns labels (0 = background) and per-label stats arrays (index = label).
export function components(mask, w, h) {
  const labels = new Int32Array(w * h);
  const stack = new Int32Array(w * h);
  const area = [0];
  const x0 = [0];
  const y0 = [0];
  const x1 = [0];
  const y1 = [0];
  let next = 1;
  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || labels[start]) continue;
    const id = next;
    next += 1;
    let sp = 0;
    stack[sp] = start;
    sp += 1;
    labels[start] = id;
    let n = 0, ax = w, ay = h, bx = -1, by = -1;
    while (sp) {
      sp -= 1;
      const p = stack[sp];
      const px = p % w;
      const py = (p - px) / w;
      n += 1;
      if (px < ax) ax = px;
      if (px > bx) bx = px;
      if (py < ay) ay = py;
      if (py > by) by = py;
      for (let dy = -1; dy <= 1; dy += 1) {
        const yy = py + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const xx = px + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (mask[q] && !labels[q]) {
            labels[q] = id;
            stack[sp] = q;
            sp += 1;
          }
        }
      }
    }
    area.push(n); x0.push(ax); y0.push(ay); x1.push(bx); y1.push(by);
  }
  return { labels, count: next - 1, area, x0, y0, x1, y1 };
}

// Exact squared Euclidean distance from each mask pixel to the nearest background pixel (0 on background).
// Felzenszwalb-Huttenlocher, one 1-D pass per axis.
const BIG = 1e20;
function edt1d(f, d, v, z, n) {
  let k = 0;
  v[0] = 0;
  z[0] = -BIG;
  z[1] = BIG;
  for (let q = 1; q < n; q += 1) {
    let p = v[k];
    let s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p);
    while (s <= z[k]) {
      k -= 1;
      p = v[k];
      s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p);
    }
    k += 1;
    v[k] = q;
    z[k] = s;
    z[k + 1] = BIG;
  }
  k = 0;
  for (let q = 0; q < n; q += 1) {
    while (z[k + 1] < q) k += 1;
    const p = v[k];
    d[q] = (q - p) * (q - p) + f[p];
  }
}

export function distanceSquared(mask, w, h) {
  const out = new Float32Array(w * h);
  const n = Math.max(w, h);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  for (let x = 0; x < w; x += 1) {
    for (let y = 0; y < h; y += 1) f[y] = mask[y * w + x] ? BIG : 0;
    edt1d(f, d, v, z, h);
    for (let y = 0; y < h; y += 1) out[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) f[x] = out[row + x];
    edt1d(f, d, v, z, w);
    for (let x = 0; x < w; x += 1) out[row + x] = d[x];
  }
  return out;
}

// Otsu threshold of a plane of 0..255 values.
export function otsu(src) {
  const hist = new Float64Array(256);
  for (let i = 0; i < src.length; i += 1) {
    const v = src[i];
    hist[v < 0 ? 0 : v > 255 ? 255 : v | 0] += 1;
  }
  let total = 0;
  let sum = 0;
  for (let i = 0; i < 256; i += 1) { total += hist[i]; sum += i * hist[i]; }
  let wB = 0, sumB = 0, best = 0, at = 128;
  for (let t = 0; t < 256; t += 1) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; at = t; }
  }
  return at + 0.5;
}
