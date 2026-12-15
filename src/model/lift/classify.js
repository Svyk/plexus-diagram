// Shared with roam-plexus (src/vendor/lift/): keep byte for byte. Marks as structure (spec P6): the lifted strokes
// and highlight rectangles become marks, each a highlight, underline, sidebar, note, arrow or drawing, with the
// printed lines it marks and its links to other marks.
//
// 1. Pen strokes cluster into marks by DBSCAN on (x, y, colour) with one radius for space and one for colour
//    (Mazzei 2010): one handwritten word or one looped note is one mark, however many strokes the tracing made.
// 2. Text lines come from the rendered original, so they are exact: row bands of print (textLines), each split into
//    segments at wide blank gaps.
//
// Units: strokes are in sheet units (mm for the PAPER_SIZES); highlights, boxes and lines are sheet fractions.

import { textLines } from "./vectorize.js";

export const MARK_KINDS = Object.freeze(["highlight", "underline", "sidebar", "note", "arrow", "drawing"]);

export const CLASSIFY_DEFAULTS = Object.freeze({
  step: 0.5, // resampling step along strokes, mm
  eps: 1.8, // DBSCAN space radius, mm
  epsColor: 90, // DBSCAN colour radius (RGB distance); colour counts as much as space at this distance
  minPts: 3,
  noiseMm: 1, // a stroke shorter than this whose points are all noise belongs to no mark
  segmentGapMm: 6, // a blank gap this wide splits a row band of print into line segments
  lineMm: 10, // a stroke this long and straight is a line (shaft, underline, bar), split from a cluster it touches
  bridgeMm: 4, // collinear line pieces this far apart are one line
  bridgeOverPrintMm: 16, // and this far apart when the gap runs over print (black pen over black print is lost)
  headMm: 3, // a small piece this close to a line's end is part of it (an arrow head)
});

const clamp01 = (v) => Math.max(0, Math.min(1, v));

function parseColor(c) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c || "");
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [40, 40, 40];
}

// Points every `step` along a stroke (the ends kept).
function resample(points, step) {
  if (!points.length) return [];
  const out = [{ x: points[0].x, y: points[0].y }];
  let carry = 0;
  for (let k = 1; k < points.length; k += 1) {
    const a = points[k - 1];
    const b = points[k];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    let t = step - carry;
    while (t <= len) {
      out.push({ x: a.x + ((b.x - a.x) * t) / len, y: a.y + ((b.y - a.y) * t) / len });
      t += step;
    }
    carry = len - (t - step);
  }
  const last = points[points.length - 1];
  const tail = out[out.length - 1];
  if (Math.hypot(last.x - tail.x, last.y - tail.y) > step * 0.25) out.push({ x: last.x, y: last.y });
  return out;
}

function lengthOf(pts) {
  let s = 0;
  for (let k = 1; k < pts.length; k += 1) s += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y);
  return s;
}

// DBSCAN over the resampled points of every stroke, neighbours within the ellipsoid (space eps, colour epsColor).
// Returns the cluster of each stroke (by the majority of its labelled points), -1 for a stroke that is all noise.
export function clusterStrokes(strokes, opts = {}) {
  const o = { ...CLASSIFY_DEFAULTS, ...opts };
  const pts = [];
  strokes.forEach((st, s) => {
    const rgb = parseColor(st.color);
    for (const p of resample(st.points || [], o.step)) pts.push({ x: p.x, y: p.y, rgb, s });
  });
  const n = pts.length;
  const cell = o.eps;
  const grid = new Map();
  const key = (gx, gy) => gx * 100003 + gy;
  pts.forEach((p, i) => {
    const k = key(Math.floor(p.x / cell), Math.floor(p.y / cell));
    let list = grid.get(k);
    if (!list) { list = []; grid.set(k, list); }
    list.push(i);
  });
  const e2 = o.eps * o.eps;
  const c2 = o.epsColor * o.epsColor;
  const neighbours = (i) => {
    const p = pts[i];
    const gx = Math.floor(p.x / cell);
    const gy = Math.floor(p.y / cell);
    const out = [];
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const list = grid.get(key(gx + dx, gy + dy));
      if (!list) continue;
      for (const j of list) {
        const q = pts[j];
        const ds = ((q.x - p.x) ** 2 + (q.y - p.y) ** 2) / e2;
        if (ds > 1) continue;
        const dc = ((q.rgb[0] - p.rgb[0]) ** 2 + (q.rgb[1] - p.rgb[1]) ** 2 + (q.rgb[2] - p.rgb[2]) ** 2) / c2;
        if (ds + dc <= 1) out.push(j);
      }
    }
    return out;
  };
  const label = new Int32Array(n).fill(-2); // -2 unvisited, -1 noise
  let next = 0;
  for (let i = 0; i < n; i += 1) {
    if (label[i] !== -2) continue;
    const nb = neighbours(i);
    if (nb.length < o.minPts) { label[i] = -1; continue; }
    const id = next;
    next += 1;
    label[i] = id;
    const queue = nb;
    for (let q = 0; q < queue.length; q += 1) {
      const j = queue[q];
      if (label[j] === -1) label[j] = id;
      if (label[j] !== -2) continue;
      label[j] = id;
      const nj = neighbours(j);
      if (nj.length >= o.minPts) for (const m of nj) if (label[m] === -2 || label[m] === -1) queue.push(m);
    }
  }
  // Each stroke takes the cluster most of its points fell in.
  const votes = strokes.map(() => new Map());
  pts.forEach((p, i) => {
    if (label[i] < 0) return;
    const v = votes[p.s];
    v.set(label[i], (v.get(label[i]) || 0) + 1);
  });
  const out = new Int32Array(strokes.length).fill(-1);
  votes.forEach((v, s) => {
    let best = -1;
    let bc = 0;
    for (const [id, c] of v) if (c > bc) { bc = c; best = id; }
    out[s] = best;
  });
  // A stroke that is all noise but not a speck is a mark of its own.
  strokes.forEach((st, s) => {
    if (out[s] < 0 && lengthOf(st.points || []) >= o.noiseMm) { out[s] = next; next += 1; }
  });
  return out;
}

// Text line segments of the original, as [{ x, y, w, h }] in sheet fractions, top to bottom then left to right: the
// row bands of print (textLines) split where blank paper runs wider than opts.segmentGapMm.
export function textLineBoxes(gray, w, h, opts = {}) {
  const o = { ...CLASSIFY_DEFAULTS, ...opts };
  const pxPerMm = opts.pxPerMm || w / 210;
  const gap = Math.max(2, Math.round(o.segmentGapMm * pxPerMm));
  const dark = opts.dark ?? 128;
  const out = [];
  for (const band of textLines(gray, w, h, opts)) {
    const cols = new Uint8Array(w);
    for (let y = band.y0; y < band.y1; y += 1) {
      const row = y * w;
      for (let x = 0; x < w; x += 1) if (gray[row + x] < dark) cols[x] = 1;
    }
    let start = -1;
    let lastOn = -1;
    for (let x = 0; x <= w; x += 1) {
      const on = x < w && cols[x];
      if (on) {
        if (start < 0) start = x;
        else if (x - lastOn > gap) {
          out.push({ x: start / w, y: band.y0 / h, w: (lastOn + 1 - start) / w, h: (band.y1 - band.y0) / h });
          start = x;
        }
        lastOn = x;
      }
    }
    if (start >= 0) out.push({ x: start / w, y: band.y0 / h, w: (lastOn + 1 - start) / w, h: (band.y1 - band.y0) / h });
  }
  return out;
}

// ---- shape measures (mm) ----

// A stroke split at sharp corners (a turn over 100 degrees within a millimetre each way), so a shaft and the head
// line traced into one polyline come apart.
function pieces(points, step) {
  const r = resample(points, step);
  if (r.length < 5) return [r];
  const out = [];
  let start = 0;
  const span = Math.max(2, Math.round(1 / step));
  for (let k = span; k + span < r.length; k += 1) {
    const ax = r[k].x - r[k - span].x, ay = r[k].y - r[k - span].y;
    const bx = r[k + span].x - r[k].x, by = r[k + span].y - r[k].y;
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (!la || !lb) continue;
    const cos = (ax * bx + ay * by) / (la * lb);
    if (cos < 0.1 && k - start >= span) {
      // Take the sharpest point of this corner.
      let best = k;
      let bc = cos;
      for (let j = k + 1; j + span < r.length && j <= k + span; j += 1) {
        const cx = r[j].x - r[j - span].x, cy = r[j].y - r[j - span].y;
        const dx = r[j + span].x - r[j].x, dy = r[j + span].y - r[j].y;
        const c = (cx * dx + cy * dy) / ((Math.hypot(cx, cy) * Math.hypot(dx, dy)) || 1);
        if (c < bc) { bc = c; best = j; }
      }
      out.push(r.slice(start, best + 1));
      start = best;
      k = best + span;
    }
  }
  out.push(r.slice(start));
  return out.filter((p) => p.length >= 2);
}

// Total absolute turning (radians) along a polyline resampled at 1 mm.
function turning(points) {
  const r = resample(points, 1);
  let t = 0;
  for (let k = 2; k < r.length; k += 1) {
    const a = Math.atan2(r[k - 1].y - r[k - 2].y, r[k - 1].x - r[k - 2].x);
    const b = Math.atan2(r[k].y - r[k - 1].y, r[k].x - r[k - 1].x);
    let d = Math.abs(b - a);
    if (d > Math.PI) d = 2 * Math.PI - d;
    t += d;
  }
  return t;
}

function measure(strokes, ids, step) {
  const all = [];
  const parts = [];
  let length = 0;
  let turn = 0;
  let halfWidth = 0;
  for (const s of ids) {
    const st = strokes[s];
    const pts = st.points || [];
    for (const p of resample(pts, step)) all.push(p);
    for (const p of pieces(pts, step)) parts.push({ pts: p, len: lengthOf(p), stroke: s, width: st.width || 0, turn: turning(p) });
    length += lengthOf(pts);
    turn += turning(pts);
    halfWidth = Math.max(halfWidth, (st.width || 0) / 2);
  }
  let cx = 0, cy = 0;
  for (const p of all) { cx += p.x; cy += p.y; }
  cx /= all.length || 1; cy /= all.length || 1;
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of all) { sxx += (p.x - cx) ** 2; syy += (p.y - cy) ** 2; sxy += (p.x - cx) * (p.y - cy); }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const ux = Math.cos(theta), uy = Math.sin(theta);
  let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const sectors = new Uint8Array(12);
  for (const p of all) {
    const a = (p.x - cx) * ux + (p.y - cy) * uy;
    const b = -(p.x - cx) * uy + (p.y - cy) * ux;
    a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b);
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    sectors[Math.min(11, Math.floor(((Math.atan2(p.y - cy, p.x - cx) + Math.PI) / (2 * Math.PI)) * 12))] = 1;
  }
  let coverage = 0;
  for (const v of sectors) coverage += v;
  // Angle of the major axis from horizontal, 0..90 degrees.
  let angle = Math.abs((theta * 180) / Math.PI);
  if (angle > 90) angle = 180 - angle;
  return {
    points: all, parts, length, turn, halfWidth, cx, cy, angle, theta,
    major: a1 - a0, minor: b1 - b0,
    box: { x0: x0 - halfWidth, y0: y0 - halfWidth, x1: x1 + halfWidth, y1: y1 + halfWidth },
    coverage: coverage / 12,
  };
}

const straightness = (p) => (p.len > 0 ? Math.hypot(p.pts[p.pts.length - 1].x - p.pts[0].x, p.pts[p.pts.length - 1].y - p.pts[0].y) / p.len : 0);

// ---- groups ----

function strokeInfo(st, step) {
  const pts = resample(st.points || [], step);
  const len = lengthOf(pts);
  const a = pts[0] || { x: 0, y: 0 };
  const b = pts[pts.length - 1] || a;
  const chord = Math.hypot(b.x - a.x, b.y - a.y);
  // End directions, pointing out of the stroke, from the last 3 mm.
  const back = Math.min(pts.length - 1, Math.round(3 / step));
  const dir = (e, q) => {
    const l = Math.hypot(e.x - q.x, e.y - q.y) || 1;
    return { x: (e.x - q.x) / l, y: (e.y - q.y) / l };
  };
  return { pts, len, turn: turning(st.points || []), straight: len > 0 ? chord / len : 0, ends: [a, b], dirs: [dir(a, pts[back] || a), dir(b, pts[pts.length - 1 - back] || b)], rgb: parseColor(st.color), halfWidth: (st.width || 0) / 2 };
}

const colorNear = (a, b, eps) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2 <= eps * eps;

// After DBSCAN: (a) a long straight stroke in a cluster with other ink (an arrow shaft touching its note, a line
// crossing a word) is split out, and the rest clustered again; (b) straight pieces in one line with a gap under
// bridgeMm (print ate the ink between) join; (c) small pieces near a line's end (an arrow head broken over print)
// join that line.
function refineGroups(strokes, groups, o, segs = []) {
  // Share of a gap's length that runs over print (a text line segment).
  const overPrint = (p, q) => {
    let on = 0;
    const n = 12;
    for (let k = 0; k <= n; k += 1) {
      const x = p.x + ((q.x - p.x) * k) / n;
      const y = p.y + ((q.y - p.y) * k) / n;
      if (segs.some((sg) => x >= sg.x0 - 0.5 && x <= sg.x1 + 0.5 && y >= sg.y0 - 1 && y <= sg.y1 + 1)) on += 1;
    }
    return on / (n + 1);
  };
  const info = strokes.map((st) => strokeInfo(st, o.step));
  // A long straight stroke, or a short one that is very straight (a shaft piece between printed words, a head).
  const isLine = (s) => (info[s].len >= o.lineMm && info[s].straight >= 0.9)
    || (info[s].len >= 2.5 && info[s].straight >= 0.95 && info[s].turn <= 0.15 * info[s].len + 0.2);
  let out = [];
  for (const g of groups) {
    const lines = g.filter(isLine);
    const rest = g.filter((s) => !isLine(s));
    const restLen = rest.reduce((t, s) => t + info[s].len, 0);
    const lineLen = lines.reduce((t, s) => t + info[s].len, 0);
    if (!lines.length || lineLen < 6 || restLen < 4 || g.length < 2) { out.push(g); continue; }
    for (const s of lines) out.push([s]);
    const sub = clusterStrokes(rest.map((s) => strokes[s]), o);
    const by = new Map();
    sub.forEach((c, k) => {
      const key = c < 0 ? `n${k}` : c;
      if (!by.has(key)) by.set(key, []);
      by.get(key).push(rest[k]);
    });
    for (const v of by.values()) out.push(v);
  }
  // (b) and (c): a group is line-like when all its strokes run one way; join by ends.
  // A group with a head drawn on: its line is that of its longer strokes.
  const lineOf = (g) => {
    const l = lineOf1(g);
    if (l || g.length < 2) return l;
    const long = g.filter((s) => info[s].len >= 4);
    return long.length && long.length < g.length ? lineOf1(long) : null;
  };
  const lineOf1 = (g) => {
    let len = 0;
    let turn = 0;
    for (const s of g) { len += info[s].len; turn += info[s].turn; }
    if (len < 3 || turn > 0.25 * len + 0.5) return null;
    // The end pair furthest apart over the group's strokes, and their directions.
    let best = null;
    for (const s of g) for (const t of g) for (let i = 0; i < 2; i += 1) for (let j = 0; j < 2; j += 1) {
      const a = info[s].ends[i], b = info[t].ends[j];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (!best || d > best.d) best = { d, a, b, da: info[s].dirs[i], db: info[t].dirs[j] };
    }
    if (!best || best.d < 0.85 * len) return null;
    return { len, ends: [best.a, best.b], dirs: [best.da, best.db], rgb: info[g[0]].rgb };
  };
  for (let changed = true; changed;) {
    changed = false;
    const ls = out.map(lineOf);
    outer: for (let i = 0; i < out.length; i += 1) {
      if (!ls[i]) continue;
      for (let j = 0; j < out.length; j += 1) {
        if (i === j || !ls[j] || !colorNear(ls[i].rgb, ls[j].rgb, o.epsColor)) continue;
        for (let a = 0; a < 2; a += 1) for (let b = 0; b < 2; b += 1) {
          const p = ls[i].ends[a], q = ls[j].ends[b];
          const gap = Math.hypot(q.x - p.x, q.y - p.y);
          if (gap > o.bridgeOverPrintMm || (gap > o.bridgeMm && overPrint(p, q) < 0.6)) continue;
          const da = ls[i].dirs[a], db = ls[j].dirs[b];
          // The two ends face each other, and the gap runs along both.
          if (da.x * db.x + da.y * db.y > -0.96) continue;
          if (gap > 0.5 && ((q.x - p.x) * da.x + (q.y - p.y) * da.y) / gap < 0.94) continue;
          out[i] = [...out[i], ...out[j]];
          out.splice(j, 1);
          changed = true;
          break outer;
        }
      }
    }
  }
  // (b2) Pieces of one line broken by print into bits too short to carry a direction: three or more straight
  // bits of one colour on one line, each gap at most bridgeOverPrintMm / 2 and over print when past bridgeMm.
  {
    const bitOf = (g) => {
      let len = 0;
      const pts = [];
      for (const s of g) { len += info[s].len; pts.push(...info[s].pts); }
      if (len < 0.6 || !pts.length) return null;
      let best = null;
      for (const a of [pts[0], pts[pts.length - 1]]) for (const b of pts) {
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (!best || d > best.d) best = { d, a, b };
      }
      if (len > 8 && !lineOf(g)) return null;
      if (best.d < 0.8 * len) return null;
      const cx = pts.reduce((t, p) => t + p.x, 0) / pts.length;
      const cy = pts.reduce((t, p) => t + p.y, 0) / pts.length;
      return { len, cx, cy, a: best.a, b: best.b, pts, rgb: info[g[0]].rgb };
    };
    for (let changed = true; changed;) {
      changed = false;
      const bits = out.map(bitOf);
      search: for (let i = 0; i < out.length; i += 1) {
        if (!bits[i]) continue;
        for (let j = 0; j < out.length; j += 1) {
          if (i === j || !bits[j] || !colorNear(bits[i].rgb, bits[j].rgb, o.epsColor)) continue;
          const dx = bits[j].cx - bits[i].cx, dy = bits[j].cy - bits[i].cy;
          const dl = Math.hypot(dx, dy);
          if (dl < 1 || dl > o.bridgeOverPrintMm) continue;
          const u = { x: dx / dl, y: dy / dl };
          const on = [];
          for (let k = 0; k < out.length; k += 1) {
            const b = bits[k];
            if (!b || !colorNear(bits[i].rgb, b.rgb, o.epsColor)) continue;
            let ok = true;
            let t0 = Infinity, t1 = -Infinity;
            for (const p of b.pts) {
              const t = (p.x - bits[i].cx) * u.x + (p.y - bits[i].cy) * u.y;
              const d = Math.abs(-(p.x - bits[i].cx) * u.y + (p.y - bits[i].cy) * u.x);
              if (d > 1) { ok = false; break; }
              t0 = Math.min(t0, t);
              t1 = Math.max(t1, t);
            }
            if (ok) on.push({ k, t0, t1 });
          }
          if (on.length < 3) continue;
          on.sort((p, q) => p.t0 - q.t0);
          // The run holding i and j with no gap too wide.
          let run = [on[0]];
          let best = null;
          const close = () => { if (run.some((r) => r.k === i) && run.some((r) => r.k === j) && (!best || run.length > best.length)) best = run; };
          for (let n = 1; n < on.length; n += 1) {
            const prev = run[run.length - 1];
            const gap = on[n].t0 - prev.t1;
            const pa = { x: bits[i].cx + u.x * prev.t1, y: bits[i].cy + u.y * prev.t1 };
            const pb = { x: bits[i].cx + u.x * on[n].t0, y: bits[i].cy + u.y * on[n].t0 };
            if (gap > o.bridgeOverPrintMm / 2 || (gap > o.bridgeMm && overPrint(pa, pb) < 0.6)) { close(); run = [on[n]]; } else run.push(on[n]);
          }
          close();
          if (!best || best.length < 3 || best[best.length - 1].t1 - best[0].t0 < 8) continue;
          const ks = best.map((r) => r.k).sort((p, q) => q - p);
          const merged = ks.flatMap((k) => out[k]);
          for (const k of ks) out.splice(k, 1);
          out.push(merged);
          changed = true;
          break search;
        }
      }
    }
  }
  const sizeOf = (g) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, len = 0;
    for (const s of g) {
      len += info[s].len;
      for (const p of info[s].pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    }
    return { len, span: Math.max(x1 - x0, y1 - y0) };
  };
  // A head or a shaft bit is a few straight pieces; a written word is not (its pieces loop).
  const headLike = (g) => {
    let n = 0, tot = 0, str = 0;
    for (const s of g) for (const pc of pieces(info[s].pts, o.step)) {
      const l = lengthOf(pc);
      if (l < 0.8) continue;
      const st = straightness({ pts: pc, len: l });
      n += 1;
      tot += l;
      str += st * l;
      if (l >= 2 && st < 0.6) return false;
    }
    return n <= 4 && (!tot || str / tot >= 0.8);
  };
  for (let changed = true; changed;) {
    changed = false;
    const ls = out.map(lineOf);
    for (let i = 0; i < out.length && !changed; i += 1) {
      const sz = sizeOf(out[i]);
      // A blob of at most 3 mm is a head drawn round; anything bigger needs straight pieces.
      if (sz.len > 10 || sz.span > 8 || (sz.span > 3 && !headLike(out[i]))) continue;
      for (let j = 0; j < out.length && !changed; j += 1) {
        if (i === j || !ls[j] || ls[j].len < 8 || !colorNear(info[out[i][0]].rgb, ls[j].rgb, o.epsColor)) continue;
        let near = Infinity;
        for (const s of out[i]) for (const p of info[s].pts) for (const e of ls[j].ends) near = Math.min(near, Math.hypot(p.x - e.x, p.y - e.y));
        // Or lying on the line between its ends (a bit of shaft print cut off on both sides).
        const [ea, eb] = ls[j].ends;
        const L = Math.hypot(eb.x - ea.x, eb.y - ea.y) || 1;
        let onAxis = true;
        for (const s of out[i]) for (const p of info[s].pts) {
          const t = ((p.x - ea.x) * (eb.x - ea.x) + (p.y - ea.y) * (eb.y - ea.y)) / L;
          const d = Math.abs(-(p.x - ea.x) * (eb.y - ea.y) + (p.y - ea.y) * (eb.x - ea.x)) / L;
          if (t < 0 || t > L || d > 1.2) onAxis = false;
        }
        // Or just beyond an end, straight on (the shaft's last bit lost in print before the head).
        let ahead = false;
        if (near > o.headMm && !onAxis) {
          for (let e = 0; e < 2 && !ahead; e += 1) {
            const p0 = ls[j].ends[e], u = ls[j].dirs[e];
            let ok = true;
            let close = Infinity;
            for (const s of out[i]) for (const p of info[s].pts) {
              const t = (p.x - p0.x) * u.x + (p.y - p0.y) * u.y;
              const d = Math.abs(-(p.x - p0.x) * u.y + (p.y - p0.y) * u.x);
              close = Math.min(close, Math.hypot(p.x - p0.x, p.y - p0.y));
              if (t < -1 || t > 9 || d > 3) ok = false;
            }
            ahead = ok && close <= 8;
          }
        }
        if (near > o.headMm && !onAxis && !ahead) continue;
        out[j] = [...out[j], ...out[i]];
        out.splice(i, 1);
        changed = true;
      }
    }
  }
  return out;
}

// ---- classes ----

// Highlight marks: one per rectangle, a highlight wrapped onto the next line (same colour, the first running to its
// line's end and the next starting at its line's start) joined into one.
function highlightMarks(rects, segs, sw, sh) {
  const marks = [];
  const segOf = (r) => {
    let best = null;
    let bo = 0;
    for (const s of segs) {
      const oy = Math.min(s.y1, r.y1) - Math.max(s.y0, r.y0);
      const ox = Math.min(s.x1, r.x1) - Math.max(s.x0, r.x0);
      if (oy > 0 && ox > 0 && oy * ox > bo) { bo = oy * ox; best = s; }
    }
    return best;
  };
  const items = rects.map((r, i) => {
    const b = { x0: r.x * sw, y0: r.y * sh, x1: (r.x + r.w) * sw, y1: (r.y + r.h) * sh };
    return { i, color: r.color, b, seg: segOf(b) };
  });
  items.sort((a, b) => a.b.y0 - b.b.y0 || a.b.x0 - b.b.x0);
  const used = new Set();
  for (const it of items) {
    if (used.has(it.i)) continue;
    const group = [it];
    used.add(it.i);
    let last = it;
    for (;;) {
      const nextOne = items.find((o) => !used.has(o.i) && o.color === last.color && last.seg && o.seg && o.seg !== last.seg
        && o.b.y0 > last.b.y0 && o.b.y0 - last.b.y1 < 4 && last.seg.x1 - last.b.x1 < 3 && o.b.x0 - o.seg.x0 < 3);
      if (!nextOne) break;
      group.push(nextOne);
      used.add(nextOne.i);
      last = nextOne;
    }
    const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    const lines = [];
    for (const g of group) {
      box.x0 = Math.min(box.x0, g.b.x0); box.y0 = Math.min(box.y0, g.b.y0);
      box.x1 = Math.max(box.x1, g.b.x1); box.y1 = Math.max(box.y1, g.b.y1);
      if (g.seg) lines.push({ x0: Math.max(g.seg.x0, g.b.x0), x1: Math.min(g.seg.x1, g.b.x1), y0: g.seg.y0, y1: g.seg.y1 });
    }
    marks.push({ kind: "highlight", color: it.color, strokes: [], highlights: group.map((g) => g.i).sort((a, b) => a - b), lines, box, score: lines.length ? 0.95 : 0.7 });
  }
  return marks;
}

// Classify the lifted ink of a liftPhoto result. opts.originalGray: the original's grey plane at result.size (or an
// image { width, height, data } of grey values); opts.lines: text line segments already found (sheet fractions, as
// textLineBoxes gives), in place of originalGray; opts.sheet: { w, h } in sheet units (default result.sheet).
// Returns the marks (see liftPhoto) in reading order.
export function classifyMarks(result, opts = {}) {
  const o = { ...CLASSIFY_DEFAULTS, ...opts };
  const sheet = opts.sheet || result.sheet || { w: 1, h: 1 };
  const sw = sheet.w;
  const sh = sheet.h;
  const strokes = result.strokes || [];
  const rects = result.highlights || [];
  let segFr = opts.lines;
  if (!segFr && opts.originalGray) {
    const g = opts.originalGray;
    const plane = g.data && g.width ? g.data : g;
    const w = g.width || (result.size && result.size.w);
    const h = g.height || (result.size && result.size.h);
    segFr = w && h ? textLineBoxes(plane, w, h, { segmentGapMm: o.segmentGapMm, pxPerMm: w / sw }) : [];
  }
  const segs = (segFr || []).map((s) => ({ x0: s.x * sw, y0: s.y * sh, x1: (s.x + s.w) * sw, y1: (s.y + s.h) * sh }));

  // 1. Pen clusters.
  const cl = clusterStrokes(strokes, o);
  const groups = new Map();
  cl.forEach((c, s) => {
    if (c < 0) return;
    if (!groups.has(c)) groups.set(c, []);
    groups.get(c).push(s);
  });
  const groupList = refineGroups(strokes, [...groups.values()], o, segs);
  const marks = [];
  const geo = new Map();
  const addPen = (ids) => {
    const m = measure(strokes, ids, o.step);
    const c = { kind: "drawing", score: 0.5, lines: [] };
    let longest = ids[0];
    for (const s of ids) if (lengthOf(strokes[s].points || []) > lengthOf(strokes[longest].points || [])) longest = s;
    const mark = { kind: c.kind, color: strokes[longest].color || "#282828", strokes: ids.slice().sort((a, b) => a - b), highlights: [], lines: c.lines, box: m.box, score: c.score, tail: c.tail || null, head: c.head || null };
    geo.set(mark, m);
    return mark;
  };
  for (const ids of groupList) marks.push(addPen(ids));
  // 2. Highlights.
  for (const hm of highlightMarks(rects, segs, sw, sh)) marks.push(hm);

  // Reading order: top to bottom by box centre, marks whose centres sit within 2 mm in height left to right.
  const cyOf = (m) => (m.box.y0 + m.box.y1) / 2;
  const cxOf = (m) => (m.box.x0 + m.box.x1) / 2;
  marks.sort((a, b) => cyOf(a) - cyOf(b));
  const ordered = [];
  for (let i = 0; i < marks.length;) {
    let j = i + 1;
    while (j < marks.length && cyOf(marks[j]) - cyOf(marks[i]) < 2) j += 1;
    ordered.push(...marks.slice(i, j).sort((a, b) => cxOf(a) - cxOf(b)));
    i = j;
  }
  ordered.forEach((m, k) => { m.id = `m${k + 1}`; });
  for (const m of ordered) {
    m.from = null;
    m.to = null;
    m.anchor = null;
  }

  const fr = (b) => ({ x: b.x0 / sw, y: b.y0 / sh, w: (b.x1 - b.x0) / sw, h: (b.y1 - b.y0) / sh });
  const pt = (p) => (p ? { x: p.x / sw, y: p.y / sh } : null);
  return ordered.map((m) => ({
    id: m.id,
    kind: m.kind,
    color: m.color,
    box: fr(m.box),
    strokes: m.strokes,
    highlights: m.highlights,
    lines: m.kind === "highlight" || m.kind === "underline" || m.kind === "sidebar" || m.kind === "drawing" ? m.lines.map(fr) : [],
    tail: m.kind === "arrow" ? pt(m.tail) : null,
    head: m.kind === "arrow" ? pt(m.head) : null,
    from: m.kind === "arrow" ? m.from : null,
    to: m.kind === "arrow" ? m.to : null,
    anchor: m.kind === "note" ? m.anchor : null,
    score: Math.round(clamp01(m.score) * 1000) / 1000,
  }));
}
