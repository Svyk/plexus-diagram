// Shared with roam-plexus (src/vendor/lift/): keep byte for byte. Marks as structure (spec P6): the lifted strokes
// and highlight rectangles become marks, each a highlight, underline, sidebar, note, arrow or drawing, with the
// printed lines it marks and its links to other marks.
//
// 1. Pen strokes cluster into marks by DBSCAN on (x, y, colour) with one radius for space and one for colour
//    (Mazzei 2010): one handwritten word or one looped note is one mark, however many strokes the tracing made.
// 2. Text lines come from the rendered original, so they are exact: row bands of print (textLines), each split into
//    segments at wide blank gaps.
// 3. Each mark is classed by rule on its shape and its place against those lines.
// 4. Arrow ends join the marks they touch; a note joins the highlight, underline or sidebar an arrow ties it to, or
//    else the nearest one beside it.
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
  noteJoinMm: 4, // notes this close (rows of one note, words of one row) join into one
  lineMm: 10, // a stroke this long and straight is a line (shaft, underline, bar), split from a cluster it touches
  bridgeMm: 4, // collinear line pieces this far apart are one line
  bridgeOverPrintMm: 16, // and this far apart when the gap runs over print (black pen over black print is lost)
  headMm: 3, // a small piece this close to a line's end is part of it (an arrow head)
  linkMm: 3, // an arrow end this close to a mark's ink or text joins it
  anchorYMm: 6, // a note anchors to marked text at most this far above or below it
  anchorXMm: 70, // and at most this far across
  ringGapMm: 4, // pieces of one loop this close join (print cuts a pen loop drawn round printed words)
  ringMinHeightMm: 3, // a loop at least this tall (well above a pen line's own height) and
  ringMinWidthMm: 4, // this wide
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
    // A point is labelled when it is queued (L6-3), so it is queued once: labelled on taking it off the queue, every
    // core neighbour queued it again, and a dense noisy photo grew the queue past memory.
    const queue = [];
    const take = (list) => {
      for (const m of list) {
        if (label[m] === -1) label[m] = id;
        else if (label[m] === -2) { label[m] = id; queue.push(m); }
      }
    };
    take(nb);
    for (let q = 0; q < queue.length; q += 1) {
      const nj = neighbours(queue[q]);
      if (nj.length >= o.minPts) take(nj);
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
// row bands of print (textLines, or opts.bands when already found) split where blank paper runs wider than
// opts.segmentGapMm.
export function textLineBoxes(gray, w, h, opts = {}) {
  const o = { ...CLASSIFY_DEFAULTS, ...opts };
  const pxPerMm = opts.pxPerMm || w / 210;
  const gap = Math.max(2, Math.round(o.segmentGapMm * pxPerMm));
  const dark = opts.dark ?? 128;
  const out = [];
  for (const band of opts.bands || textLines(gray, w, h, opts)) {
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

// An arrow: a straight or gently curved shaft with a head at one end (short pieces from that end pointing back along
// the shaft: two strokes, or the corner a single stroke turns). The shaft may come in pieces (print crossed it): the
// straight pieces in one line make it. Returns { tail, head, score } or null.
function arrowOf(m) {
  const parts = m.parts;
  // Pen lines only: a stroke 1.4 mm wide or more is handwriting whose loops filled in.
  const chain = parts.filter((p) => p.len >= 2 && straightness(p) >= 0.85 && p.width < 1.4 && p.turn <= 0.2 * p.len + 0.3);
  let chainLen = 0;
  for (const p of chain) chainLen += p.len;
  if (chainLen < 6) return null;
  // Shaft ends: the chain's two piece ends furthest apart.
  let e0 = null, e1 = null, p0 = null, p1 = null, D = 0;
  for (const p of chain) for (const q of chain) for (const a of [p.pts[0], p.pts[p.pts.length - 1]]) for (const b of [q.pts[0], q.pts[q.pts.length - 1]]) {
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (d > D) { D = d; e0 = a; e1 = b; p0 = p; p1 = q; }
  }
  if (D < 6 || chainLen < 0.6 * D) return null;
  // Gently curved: every chain point within 12 % of the shaft's length of the line between its ends.
  const ux = (e1.x - e0.x) / D, uy = (e1.y - e0.y) / D;
  for (const p of chain) for (const q of p.pts) if (Math.abs(-(q.x - e0.x) * uy + (q.y - e0.y) * ux) > Math.max(2, 0.12 * D)) return null;
  // Direction into the shaft at an end, from the piece that ends there (3 mm in).
  const inward = (e, piece) => {
    const pts = piece.pts;
    const atStart = Math.hypot(pts[0].x - e.x, pts[0].y - e.y) <= Math.hypot(pts[pts.length - 1].x - e.x, pts[pts.length - 1].y - e.y);
    const n = Math.min(pts.length - 1, 6);
    const q = atStart ? pts[n] : pts[pts.length - 1 - n];
    const l = Math.hypot(q.x - e.x, q.y - e.y) || 1;
    return { x: (q.x - e.x) / l, y: (q.y - e.y) / l };
  };
  const ends = [{ e: e0, piece: p0 }, { e: e1, piece: p1 }];
  // The head: ink off the shaft's axis near one end, behind it or just past it (two lines, a corner, a V traced as
  // one piece, or the bits print left of them). Its tip is the head ink furthest out.
  let best = null;
  for (let k = 0; k < 2; k += 1) {
    const { e, piece } = ends[k];
    const u = inward(e, piece);
    let off = 0;
    let near = 0;
    let tip = e;
    let tipT = 0;
    for (const p of parts) for (const q of p.pts) {
      const dx = q.x - e.x, dy = q.y - e.y;
      const along = dx * u.x + dy * u.y;
      if (along < -7 || along > 5 || Math.hypot(dx, dy) > 8) continue;
      near += 1;
      if (Math.abs(-dx * u.y + dy * u.x) >= 0.8) off += 1;
      if (-along > tipT) { tipT = -along; tip = q; }
    }
    if (off >= 3 && (!best || off > best.off)) best = { k, off, near, tip };
  }
  if (!best) return null;
  const headLen = best.near * 0.5;
  const rest = m.length - chainLen - headLen;
  if (rest > 0.35 * D) return null;
  const head = best.tip;
  const tail = ends[1 - best.k].e;
  return { tail: { x: tail.x, y: tail.y }, head: { x: head.x, y: head.y }, score: clamp01(0.55 + Math.min(0.3, best.off * 0.03) + 0.1 * Math.min(1, chainLen / D)) };
}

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

// The work budget (L6-3): classifyMarks counts the pair tests of its merge loops in opts.work ({ used, max }); past max
// it throws an error with code "too-much-ink". The loops restart after each merge, so on dense noise (thousands of
// specks) they run for minutes; real markup uses a small fraction of the budget liftPhoto gives (MAX_CLASSIFY_WORK).
export function spendWork(work, n) {
  if (!work) return;
  work.used += n;
  if (work.used > work.max) {
    const err = new Error("too-much-ink");
    err.code = "too-much-ink";
    throw err;
  }
}

// Whether two of these straight strokes (strokeInfo) run more than 20 degrees apart.
function crossing(list) {
  const dir = (q) => Math.atan2(q.ends[1].y - q.ends[0].y, q.ends[1].x - q.ends[0].x);
  for (let i = 0; i < list.length; i += 1) for (let j = i + 1; j < list.length; j += 1) {
    let d = Math.abs(dir(list[i]) - dir(list[j])) % Math.PI;
    if (d > Math.PI / 2) d = Math.PI - d;
    if (d > Math.PI / 9) return true;
  }
  return false;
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
    // L7: long lines that cross (two links from two notes, drawn over each other) with nothing else are lines each.
    const long = lines.filter((s) => info[s].len >= o.lineMm);
    if (restLen < 4 && long.length >= 2 && crossing(long.map((s) => info[s]))) {
      for (const s of long) out.push([s]);
      const left = g.filter((s) => !long.includes(s));
      if (left.length) out.push(left);
      continue;
    }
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
    spendWork(o.work, out.reduce((t, g) => t + g.length * g.length, 0));
    const ls = out.map(lineOf);
    outer: for (let i = 0; i < out.length; i += 1) {
      if (!ls[i]) continue;
      spendWork(o.work, out.length);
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
      spendWork(o.work, out.reduce((t, g) => t + g.length * g.length, 0));
      const bits = out.map(bitOf);
      search: for (let i = 0; i < out.length; i += 1) {
        if (!bits[i]) continue;
        spendWork(o.work, out.length);
        for (let j = 0; j < out.length; j += 1) {
          if (i === j || !bits[j] || !colorNear(bits[i].rgb, bits[j].rgb, o.epsColor)) continue;
          const dx = bits[j].cx - bits[i].cx, dy = bits[j].cy - bits[i].cy;
          const dl = Math.hypot(dx, dy);
          if (dl < 1 || dl > o.bridgeOverPrintMm) continue;
          const u = { x: dx / dl, y: dy / dl };
          const on = [];
          spendWork(o.work, out.length);
          for (let k = 0; k < out.length; k += 1) {
            const b = bits[k];
            if (!b || !colorNear(bits[i].rgb, b.rgb, o.epsColor)) continue;
            spendWork(o.work, b.pts.length);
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
    spendWork(o.work, out.reduce((t, g) => t + g.length * g.length, 0));
    const ls = out.map(lineOf);
    for (let i = 0; i < out.length && !changed; i += 1) {
      const sz = sizeOf(out[i]);
      // A blob of at most 3 mm is a head drawn round; anything bigger needs straight pieces.
      if (sz.len > 10 || sz.span > 8 || (sz.span > 3 && !headLike(out[i]))) continue;
      spendWork(o.work, out.length);
      for (let j = 0; j < out.length && !changed; j += 1) {
        if (i === j || !ls[j] || ls[j].len < 8 || !colorNear(info[out[i][0]].rgb, ls[j].rgb, o.epsColor)) continue;
        // Five passes over the points, each with a square root: weighted 8.
        spendWork(o.work, 8 * out[i].reduce((t, s) => t + info[s].pts.length, 0));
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

// L5-2: loops. A pen loop drawn round printed words comes back in pieces (print cuts it; it may be traced twice), and
// the pieces alone read as an underline, a sidebar or drawings. ringOf tests a set of strokes as one loop: its points
// lie in a band round the ellipse of their box (normalised radius 0.45..1.15 for at least 85 %, under 0.35 for at most
// 5 %: a loop traced twice a little apart still fits, handwriting filling the box does not), go round it (at least
// three quarters of 24 sectors, no empty run over 60 degrees: closed or nearly) and run at least half its
// circumference; the box at least ringMinWidthMm x ringMinHeightMm. Returns { box, coverage } or null.
function ringOf(strokes, ids, o) {
  const pts = [];
  let len = 0;
  for (const s of ids) {
    const r = resample(strokes[s].points || [], o.step);
    for (const p of r) pts.push(p);
    len += lengthOf(r);
  }
  if (pts.length < 12) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  const rx = (x1 - x0) / 2;
  const ry = (y1 - y0) / 2;
  if (2 * rx < o.ringMinWidthMm || 2 * ry < o.ringMinHeightMm) return null;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const sectors = new Uint8Array(24);
  let band = 0;
  let hole = 0;
  for (const p of pts) {
    const u = (p.x - cx) / rx;
    const v = (p.y - cy) / ry;
    const r = Math.hypot(u, v);
    if (r >= 0.45 && r <= 1.15) band += 1;
    if (r < 0.35) hole += 1;
    sectors[Math.min(23, Math.floor(((Math.atan2(v, u) + Math.PI) / (2 * Math.PI)) * 24))] = 1;
  }
  if (band < 0.85 * pts.length || hole > 0.05 * pts.length) return null;
  let on = 0;
  let run = 0;
  let worst = 0;
  for (let k = 0; k < 48; k += 1) {
    if (sectors[k % 24]) { run = 0; if (k < 24) on += 1; } else { run += 1; worst = Math.max(worst, run); }
  }
  if (on < 18 || worst > 4) return null;
  const perimeter = Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)));
  if (len < 0.5 * perimeter) return null;
  return { box: { x0, y0, x1, y1 }, coverage: on / 24 };
}

// Join the groups that are pieces of one loop (ringOf): groups of near colour (epsColor) within ringGapMm of each other
// form a candidate; the candidate, or it less one group (an arrow or a word touching the loop), less its line-like
// groups, is tested, and kept only when it is two groups or more (one group is classifyPen's to judge) and holds
// printed text (heldLines), so two lines one above the other are no loop; a
// ring found then takes in the pieces inside its box. Returns { groups, rings } with rings the set
// of joined groups.
function ringGroups(strokes, groups, o, segs = []) {
  const pts = groups.map((g) => g.flatMap((s) => resample(strokes[s].points || [], 1)));
  const rgb = groups.map((g) => parseColor(strokes[g[0]].color));
  const boxes = pts.map((ps) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of ps) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    return { x0, y0, x1, y1 };
  });
  const near = (a, b) => {
    if (!pts[a].length || !pts[b].length || !colorNear(rgb[a], rgb[b], o.epsColor) || boxGap(boxes[a], boxes[b]) > o.ringGapMm) return false;
    for (const p of pts[a]) for (const q of pts[b]) if (Math.hypot(p.x - q.x, p.y - q.y) <= o.ringGapMm) return true;
    return false;
  };
  const parent = groups.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let a = 0; a < groups.length; a += 1) {
    spendWork(o.work, groups.length - a);
    for (let b = a + 1; b < groups.length; b += 1) if (find(a) !== find(b) && near(a, b)) parent[find(a)] = find(b);
  }
  const comps = new Map();
  groups.forEach((_, i) => {
    const r = find(i);
    if (!comps.has(r)) comps.set(r, []);
    comps.get(r).push(i);
  });
  const used = new Set();
  const rings = [];
  const ids = (list) => list.flatMap((i) => groups[i]);
  for (const comp of comps.values()) {
    if (comp.length < 2 || comp.length > 16) continue;
    const tries = [comp];
    if (comp.length > 1) for (const k of comp) tries.push(comp.filter((i) => i !== k));
    const straight = comp.filter((i) => {
      const st = groups[i].map((s) => strokeInfo(strokes[s], o.step));
      const len = st.reduce((t, q) => t + q.len, 0);
      return len >= 6 && st.every((q) => q.straight >= 0.9);
    });
    if (straight.length && straight.length < comp.length) tries.push(comp.filter((i) => !straight.includes(i)));
    let best = null;
    for (const t of tries) {
      const ring = ringOf(strokes, ids(t), o);
      if (ring && t.length >= 2 && heldLines(ring.box, segs).length && (!best || t.length > best.length)) best = t;
    }
    if (!best) continue;
    for (const i of best) used.add(i);
    rings.push(best);
  }
  // A ring takes in the other pieces of its loop: groups of near colour inside its box grown by ringGapMm, while the
  // whole still tests as one loop (the far side of a loop traced twice).
  for (const ring of rings) {
    for (let grew = true; grew;) {
      grew = false;
      const rb = ringOf(strokes, ids(ring), o).box;
      const g = o.ringGapMm;
      for (let i = 0; i < groups.length; i += 1) {
        if (used.has(i) || !colorNear(rgb[i], rgb[ring[0]], o.epsColor)) continue;
        const b = boxes[i];
        if (b.x0 < rb.x0 - g || b.x1 > rb.x1 + g || b.y0 < rb.y0 - g || b.y1 > rb.y1 + g) continue;
        if (!ringOf(strokes, ids([...ring, i]), o)) continue;
        ring.push(i);
        used.add(i);
        grew = true;
      }
    }
  }
  const out = groups.filter((_, i) => !used.has(i));
  const joined = rings.map((r) => ids(r).sort((a, b) => a - b));
  for (const r of joined) out.push(r);
  return { groups: out, rings: new Set(joined) };
}

// The printed lines a loop holds: segments whose middle lies in its box, over at least 0.8 mm across, clipped to it.
function heldLines(box, segs) {
  const inside = [];
  for (const s of segs) {
    const x0 = Math.max(s.x0, box.x0), x1 = Math.min(s.x1, box.x1);
    if (x1 - x0 < 0.8) continue;
    const cy = (s.y0 + s.y1) / 2;
    if (cy < box.y0 || cy > box.y1) continue;
    inside.push({ x0, x1, y0: Math.max(s.y0, box.y0), y1: Math.min(s.y1, box.y1) });
  }
  return inside;
}

// ---- classes ----

function boxGap(a, b) {
  const dx = Math.max(b.x0 - a.x1, 0, a.x0 - b.x1);
  const dy = Math.max(b.y0 - a.y1, 0, a.y0 - b.y1);
  return Math.hypot(dx, dy);
}
function pointBoxDist(p, b) {
  return Math.hypot(Math.max(b.x0 - p.x, 0, p.x - b.x1), Math.max(b.y0 - p.y, 0, p.y - b.y1));
}

// Class one pen cluster against the text segments (mm boxes). Returns { kind, score, lines, tail, head }.
function classifyPen(m, segs, ring = false) {
  // A loop (ringGroups): a drawing that keeps the lines it holds, never an underline or a sidebar.
  if (ring) return { kind: "drawing", score: 0.75, lines: heldLines(m.box, segs), closed: true };
  const arrow = arrowOf(m);
  if (arrow) return { kind: "arrow", score: arrow.score, lines: [], tail: arrow.tail, head: arrow.head };
  const turnDensity = m.length > 0 ? m.turn / m.length : 0;
  // Thin: a line, its spread across small (a long one may bow a little).
  const straightParts = m.parts.length && m.parts.reduce((t, q) => t + straightness(q) * q.len, 0) / (m.parts.reduce((t, q) => t + q.len, 0) || 1) >= 0.9;
  const thin = m.minor <= Math.max(1.8, 2.4 * m.halfWidth + 0.6, 0.05 * m.major) || (straightParts && m.minor <= 0.09 * m.major);
  // A ring around print: a closed shape that turns about once and holds a piece of a text line.
  if (m.coverage >= 0.9 && m.turn >= 1.6 * Math.PI && m.turn <= 3.2 * Math.PI && !thin) {
    const inside = [];
    for (const s of segs) {
      const x0 = Math.max(s.x0, m.box.x0), x1 = Math.min(s.x1, m.box.x1);
      if (x1 - x0 < 0.8) continue;
      const cy = (s.y0 + s.y1) / 2;
      if (cy < m.box.y0 || cy > m.box.y1) continue;
      inside.push({ x0, x1, y0: s.y0, y1: s.y1 });
    }
    if (inside.length) return { kind: "drawing", score: 0.7, lines: inside, closed: true };
  }
  if (thin && m.major >= 3) {
    const rise = m.box.y1 - m.box.y0 - 2 * m.halfWidth;
    if (m.angle <= 15 && rise <= 2.5) {
      // Under a text line: the mark's middle a little below the line's print, along at least half its length.
      let best = null;
      for (const s of segs) {
        const over = Math.min(s.x1, m.box.x1) - Math.max(s.x0, m.box.x0);
        if (over < 0.5 * (m.box.x1 - m.box.x0)) continue;
        const below = m.cy - s.y1;
        if (below < -0.8 || below > 3) continue;
        // Not one running on more than 4 mm past the line's end (a line from the margin to the text is an arrow).
        if (s.x0 - m.box.x0 > 4 || m.box.x1 - s.x1 > 4) continue;
        if (!best || Math.abs(below - 1) < Math.abs(best.below - 1)) best = { s, below };
      }
      if (best) {
        const s = best.s;
        return { kind: "underline", score: clamp01(0.9 - m.angle / 60 - Math.abs(best.below - 1) / 10), lines: [{ x0: Math.max(s.x0, m.box.x0), x1: Math.min(s.x1, m.box.x1), y0: s.y0, y1: s.y1 }] };
      }
    } else if (m.angle >= 70 && m.major >= 6) {
      // In a margin beside two or more lines: no line it overlaps across, at least two it runs beside.
      const ya = m.box.y0, yb = m.box.y1;
      const beside = segs.filter((s) => (s.y0 + s.y1) / 2 >= ya - 0.5 && (s.y0 + s.y1) / 2 <= yb + 0.5);
      const crossing = beside.some((s) => m.cx > s.x0 - 0.3 && m.cx < s.x1 + 0.3);
      if (!crossing && beside.length >= 2) {
        let near = Infinity;
        for (const s of beside) near = Math.min(near, Math.max(s.x0 - m.cx, m.cx - s.x1));
        const column = beside.filter((s) => Math.max(s.x0 - m.cx, m.cx - s.x1) <= near + 25);
        if (column.length >= 2) return { kind: "sidebar", score: clamp01(0.95 - (90 - m.angle) / 60), lines: column.map((s) => ({ ...s })) };
      }
    }
    // A line from blank paper to print with no head left (a head drawn over print is lost with it): an arrow
    // pointing at the print.
    if (m.major >= 10) {
      const ends = lineEnds(m);
      const dist = ends.map((e) => segs.reduce((d, s) => Math.min(d, pointBoxDist(e, s)), Infinity));
      const near = dist[0] <= dist[1] ? 0 : 1;
      if (dist[near] <= 2 && dist[1 - near] >= 1.5) {
        const head = ends[near];
        const tail = ends[1 - near];
        return { kind: "arrow", score: 0.45, lines: [], tail, head, headless: true };
      }
    }
  }
  if (!thin || turnDensity >= 0.35) {
    // Handwriting: turns often, or written small and dense enough that the loops fill in; letter-height rows.
    const dense = 2 * m.halfWidth >= 1.4;
    if (m.minor >= (turnDensity >= 0.35 ? 0.8 : 1.2) && m.minor <= 14 && (turnDensity >= 0.3 || dense || (m.parts.length >= 3 && !straightParts))) {
      return { kind: "note", score: clamp01(0.45 + Math.min(0.4, turnDensity) + (dense ? 0.1 : 0)), lines: [] };
    }
  }
  return { kind: "drawing", score: 0.5, lines: [] };
}

// The two stroke ends of a mark furthest apart (an open line's own ends), or null.
function strokeEnds(strokes, ids) {
  const ends = [];
  for (const s of ids) {
    const pts = strokes[s]?.points || [];
    if (pts.length) ends.push(pts[0], pts[pts.length - 1]);
  }
  let best = null;
  for (let i = 0; i < ends.length; i += 1) for (let j = i + 1; j < ends.length; j += 1) {
    const d = Math.hypot(ends[i].x - ends[j].x, ends[i].y - ends[j].y);
    if (!best || d > best.d) best = { d, a: ends[i], b: ends[j] };
  }
  return best ? [{ x: best.a.x, y: best.a.y }, { x: best.b.x, y: best.b.y }] : null;
}

// The two ends of a line-like cluster: its points furthest along the major axis.
function lineEnds(m) {
  const ux = Math.cos(m.theta), uy = Math.sin(m.theta);
  let a = null, b = null, ta = Infinity, tb = -Infinity;
  for (const p of m.points) {
    const t = (p.x - m.cx) * ux + (p.y - m.cy) * uy;
    if (t < ta) { ta = t; a = p; }
    if (t > tb) { tb = t; b = p; }
  }
  return [{ x: a.x, y: a.y }, { x: b.x, y: b.y }];
}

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

// Distance from a point to a mark: its ink (pen marks: stroke points less half the width; highlights: rectangles)
// or the text it marks.
function markDist(p, mark, geo, withLines = true) {
  let d = Infinity;
  if (mark.kind === "highlight") d = pointBoxDist(p, mark.box);
  else {
    const g = geo.get(mark);
    for (const q of g.points) d = Math.min(d, Math.hypot(q.x - p.x, q.y - p.y));
    d = Math.max(0, d - g.halfWidth);
  }
  if (withLines) for (const l of mark.lines) d = Math.min(d, pointBoxDist(p, l));
  return d;
}

const ANCHORED = new Set(["highlight", "underline", "sidebar"]);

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
  const refined = ringGroups(strokes, refineGroups(strokes, [...groups.values()], o, segs), o, segs);
  const groupList = refined.groups;
  const marks = [];
  const geo = new Map();
  const loopMarks = new Set();
  const addPen = (ids) => {
    const m = measure(strokes, ids, o.step);
    const c = classifyPen(m, segs, refined.rings.has(ids));
    let longest = ids[0];
    for (const s of ids) if (lengthOf(strokes[s].points || []) > lengthOf(strokes[longest].points || [])) longest = s;
    const mark = { kind: c.kind, color: strokes[longest].color || "#282828", strokes: ids.slice().sort((a, b) => a - b), highlights: [], lines: c.lines, box: m.box, score: c.score, tail: c.tail || null, head: c.head || null, closed: !!c.closed, headless: !!c.headless };
    geo.set(mark, m);
    if (refined.rings.has(ids)) loopMarks.add(mark);
    return mark;
  };
  for (const ids of groupList) marks.push(addPen(ids));
  // Rows and words of one note are one note.
  for (let changed = true; changed;) {
    changed = false;
    for (let a = 0; a < marks.length && !changed; a += 1) {
      if (marks[a].kind !== "note") continue;
      for (let b = a + 1; b < marks.length; b += 1) {
        if (marks[b].kind !== "note" || boxGap(marks[a].box, marks[b].box) > o.noteJoinMm) continue;
        const joined = addPen([...marks[a].strokes, ...marks[b].strokes]);
        joined.kind = "note";
        joined.lines = [];
        joined.tail = null;
        joined.head = null;
        joined.score = Math.min(marks[a].score, marks[b].score);
        marks.splice(b, 1);
        marks.splice(a, 1, joined);
        changed = true;
        break;
      }
    }
  }
  // A short piece straight on past an arrow's head (the head or the shaft's end, cut off by print) is the arrow's.
  for (let changed = true; changed;) {
    changed = false;
    for (let a = 0; a < marks.length && !changed; a += 1) {
      const ar = marks[a];
      if (ar.kind !== "arrow") continue;
      const dx = ar.head.x - ar.tail.x, dy = ar.head.y - ar.tail.y;
      const dl = Math.hypot(dx, dy) || 1;
      const u = { x: dx / dl, y: dy / dl };
      for (let b = 0; b < marks.length; b += 1) {
        const pc = marks[b];
        if (b === a || (pc.kind !== "drawing" && pc.kind !== "note") || loopMarks.has(pc) || geo.get(pc).major > 20) continue;
        let far = -Infinity;
        let ok = true;
        let farP = null;
        for (const q of geo.get(pc).points) {
          const t = (q.x - ar.head.x) * u.x + (q.y - ar.head.y) * u.y;
          const d = Math.abs(-(q.x - ar.head.x) * u.y + (q.y - ar.head.y) * u.x);
          if (t < -2 || t > 22 || d > 2.5 + 0.15 * Math.max(0, t)) { ok = false; break; }
          if (t > far) { far = t; farP = q; }
        }
        if (!ok || !farP) continue;
        const joined = addPen([...ar.strokes, ...pc.strokes]);
        if (joined.kind !== "arrow") {
          joined.kind = "arrow";
          joined.lines = [];
          joined.tail = ar.tail;
          joined.head = { x: farP.x, y: farP.y };
          joined.score = ar.score;
          joined.headless = ar.headless;
        }
        marks.splice(Math.max(a, b), 1);
        marks.splice(Math.min(a, b), 1, joined);
        changed = true;
        break;
      }
    }
  }
  // A straight line with no head that starts at a note and ends away from it leads from the note: an arrow.
  for (const m of marks) {
    if (m.kind !== "drawing") continue;
    const g = geo.get(m);
    if (g.major < 10 || g.minor > Math.max(2.2, 0.08 * g.major)) continue;
    if (g.parts.some((q) => q.len >= 2 && straightness(q) < 0.9)) continue;
    const ends = lineEnds(g);
    const at = ends.map((e) => marks.some((n) => n.kind === "note" && markDist(e, n, geo) <= o.linkMm));
    if (at[0] === at[1]) continue;
    m.kind = "arrow";
    m.tail = at[0] ? ends[0] : ends[1];
    m.head = at[0] ? ends[1] : ends[0];
    m.score = 0.4;
    m.headless = true;
  }
  // 2. Highlights.
  for (const hm of highlightMarks(rects, segs, sw, sh)) marks.push(hm);
  // L7: an open, gently bent line from a note to a highlight, underline or sidebar ties the two (a plain connecting
  // line, drawn in a curve, or a steep one read as a side bar): a headless arrow from the note.
  for (const m of marks) {
    if ((m.kind !== "drawing" && m.kind !== "sidebar") || m.closed || loopMarks.has(m)) continue;
    const ends = strokeEnds(strokes, m.strokes);
    const g = geo.get(m);
    if (!ends || g.length < 5) continue;
    const chord = Math.hypot(ends[1].x - ends[0].x, ends[1].y - ends[0].y);
    if (chord < 4.5 || g.length > 1.6 * chord || g.turn > 1.5 * Math.PI) continue;
    // The note end may stop short of the note (ink lost near its words): twice linkMm from its box.
    const noteAt = (p) => marks.find((n) => n.kind === "note" && pointBoxDist(p, n.box) <= 2 * o.linkMm);
    const markAt = (p) => {
      let best = null;
      let bd = o.linkMm;
      for (const t of marks) {
        if (t === m || !ANCHORED.has(t.kind)) continue;
        const d = markDist(p, t, geo);
        if (d <= bd) { bd = d; best = t; }
      }
      return best;
    };
    for (const k of [0, 1]) {
      if (!noteAt(ends[k]) || noteAt(ends[1 - k]) || !markAt(ends[1 - k])) continue;
      m.kind = "arrow";
      m.lines = [];
      m.tail = ends[k];
      m.head = ends[1 - k];
      m.score = 0.4;
      m.headless = true;
      break;
    }
  }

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

  // 4. Arrow ends join the nearest mark within linkMm (not another arrow).
  // An end reaches linkMm around it, and three times that straight on (beyond the head, behind the tail).
  const nearest = (p, u, self) => {
    let best = null;
    let bd = o.linkMm;
    const ahead = [1, 2, 3, 4, 5, 6].map((k) => ({ x: p.x + u.x * o.linkMm * k * 0.5, y: p.y + u.y * o.linkMm * k * 0.5 }));
    for (const m of ordered) {
      if (m === self || m.kind === "arrow") continue;
      // Past 3 mm straight on, only the mark's own ink counts (not the text it marks).
      const d = Math.min(markDist(p, m, geo), ...ahead.map((q, k) => markDist(q, m, geo, k < 2) + 0.25 * (k + 1)));
      if (d <= bd) { bd = d; best = m; }
    }
    return best;
  };
  for (const m of ordered) {
    m.from = null;
    m.to = null;
    m.anchor = null;
    if (m.kind !== "arrow") continue;
    const dx = m.head.x - m.tail.x;
    const dy = m.head.y - m.tail.y;
    const dl = Math.hypot(dx, dy) || 1;
    let f = nearest(m.tail, { x: -dx / dl, y: -dy / dl }, m);
    let t = nearest(m.head, { x: dx / dl, y: dy / dl }, m);
    // A "head" inside a note is the note's own writing beside the tail: the arrow runs the other way.
    if (t && t.kind === "note" && pointBoxDist(m.head, t.box) <= 0 && (!f || ANCHORED.has(f.kind))) {
      [m.tail, m.head] = [m.head, m.tail];
      [f, t] = [t, f];
    }
    m.from = f ? f.id : null;
    m.to = t ? t.id : null;
  }
  // A note anchors to every marked passage an arrow or a plain line ties it to (L7: one note, several links), or else
  // to the nearest beside it. Its anchors run in reading order; `anchor` is the first. An arrow or line that ties a
  // note carries linksNote, so a planner does not write it as ink as well.
  const byId = new Map(ordered.map((m) => [m.id, m]));
  const rank = new Map(ordered.map((m, k) => [m.id, k]));
  for (const m of ordered) { m.anchors = []; m.linksNote = null; }
  for (const n of ordered) {
    if (n.kind !== "note") continue;
    for (const a of ordered) {
      if (a.kind !== "arrow") continue;
      // An end at the note: joined to it, or one that joined nothing but lies within twice linkMm of the note's box
      // (the ink nearest the note's words is often lost).
      const at = (id, p) => id === n.id || (!id && pointBoxDist(p, n.box) <= 2 * o.linkMm);
      const other = at(a.from, a.tail) ? a.to : at(a.to, a.head) ? a.from : null;
      if (!other || !ANCHORED.has(byId.get(other).kind)) continue;
      a.linksNote = n.id;
      if (!n.anchors.some((x) => x.mark === other)) n.anchors.push({ mark: other, via: a.headless ? "line" : "arrow", by: a.id });
    }
    if (n.anchors.length) {
      n.anchors.sort((p, q) => rank.get(p.mark) - rank.get(q.mark));
      n.anchor = n.anchors[0].mark;
      continue;
    }
    let best = null;
    let score = Infinity;
    for (const t of ordered) {
      if (!ANCHORED.has(t.kind)) continue;
      const boxes = t.lines.length ? t.lines : [t.box];
      for (const l of boxes) {
        const gy = Math.max(l.y0 - n.box.y1, 0, n.box.y0 - l.y1);
        const gx = Math.max(l.x0 - n.box.x1, 0, n.box.x0 - l.x1);
        if (gy > o.anchorYMm || gx > o.anchorXMm) continue;
        const sc = gy + 0.1 * gx;
        if (sc < score) { score = sc; best = t; }
      }
    }
    n.anchor = best ? best.id : null;
    if (best) n.anchors.push({ mark: best.id, via: "near", by: null });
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
    anchors: m.kind === "note" ? m.anchors.map((x) => ({ ...x })) : [],
    linksNote: m.kind === "arrow" ? m.linksNote : null,
    score: Math.round(clamp01(m.score) * 1000) / 1000,
    width: m.kind === "highlight" ? null : penWidth(strokes, m.strokes),
    rows: m.kind === "note" ? noteRows(strokes, m.strokes, o).map(fr) : [],
    closed: m.kind === "drawing" && !!m.closed,
  }));
}

// The pen width of a mark in sheet units: the length-weighted median over its strokes' points of the width each point
// draws at (stroke width x (0.4 + 1.2 p), as ink.js draws pressure), to 0.01.
export function penWidth(strokes, ids) {
  const ws = [];
  let total = 0;
  for (const s of ids) {
    const st = strokes[s];
    const pts = (st && st.points) || [];
    const base = st && st.width > 0 ? st.width : 0;
    if (!base) continue;
    for (let k = 0; k < pts.length; k += 1) {
      const a = k > 0 ? Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y) : 0;
      const b = k < pts.length - 1 ? Math.hypot(pts[k + 1].x - pts[k].x, pts[k + 1].y - pts[k].y) : 0;
      const wt = pts.length === 1 ? 1 : (a + b) / 2;
      if (!(wt > 0)) continue;
      const p = Number.isFinite(pts[k].p) ? pts[k].p : 0.5;
      ws.push([base * (0.4 + 1.2 * p), wt]);
      total += wt;
    }
  }
  if (!ws.length) return null;
  ws.sort((u, v) => u[0] - v[0]);
  let acc = 0;
  for (const [v, wt] of ws) {
    acc += wt;
    if (acc >= total / 2) return Math.round(v * 100) / 100;
  }
  return Math.round(ws[ws.length - 1][0] * 100) / 100;
}

// A note's handwriting lines, top to bottom, as boxes { x0, y0, x1, y1 } in sheet units. The ink's vertical profile
// (stroke length per 0.2 unit band, lightly smoothed) splits into rows at runs under a fifth of its peak; each stroke
// joins the row holding its length-weighted median height (or the nearest row), and a row whose ink is under
// `rowMinShare` (0.15) of the largest row's (an i dot, a stray tick) gives its strokes to the nearest row. A row's box
// is the union of its strokes' boxes, and boxes overlapping by half the smaller one's height merge. A one-line note has
// one row.
export function noteRows(strokes, ids, opts = {}) {
  const bin = opts.rowBin || 0.2;
  const minShare = opts.rowMinShare ?? 0.15;
  const info = [];
  let y0 = Infinity, y1 = -Infinity;
  for (const s of ids) {
    const pts = (strokes[s] && strokes[s].points) || [];
    if (!pts.length) continue;
    const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const q of pts) {
      if (q.x < b.x0) b.x0 = q.x;
      if (q.x > b.x1) b.x1 = q.x;
      if (q.y < b.y0) b.y0 = q.y;
      if (q.y > b.y1) b.y1 = q.y;
    }
    const segs = [];
    for (let k = 1; k < pts.length; k += 1) segs.push([(pts[k].y + pts[k - 1].y) / 2, Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y)]);
    if (!segs.length) segs.push([pts[0].y, 0.1]);
    const sorted = segs.slice().sort((u, v) => u[0] - v[0]);
    const len = sorted.reduce((t, v) => t + v[1], 0) || 1;
    let acc = 0;
    let mid = sorted[0][0];
    for (const [y, l] of sorted) { acc += l; if (acc >= len / 2) { mid = y; break; } }
    info.push({ s, box: b, segs, len, mid });
    y0 = Math.min(y0, b.y0);
    y1 = Math.max(y1, b.y1);
  }
  if (!info.length) return [];
  const n = Math.max(1, Math.ceil((y1 - y0) / bin) + 1);
  const prof = new Float64Array(n);
  for (const it of info) for (const [y, l] of it.segs) prof[Math.min(n - 1, Math.max(0, Math.floor((y - y0) / bin)))] += l || 0.1;
  const sm = new Float64Array(n);
  let peak = 0;
  for (let i = 0; i < n; i += 1) {
    sm[i] = (prof[Math.max(0, i - 1)] + 2 * prof[i] + prof[Math.min(n - 1, i + 1)]) / 4;
    peak = Math.max(peak, sm[i]);
  }
  const runs = [];
  for (let i = 0; i < n;) {
    if (sm[i] < peak / 5) { i += 1; continue; }
    let j = i;
    while (j + 1 < n && sm[j + 1] >= peak / 5) j += 1;
    runs.push({ a: y0 + i * bin, b: y0 + (j + 1) * bin, ids: [], len: 0 });
    i = j + 1;
  }
  if (!runs.length) runs.push({ a: y0, b: y1, ids: [], len: 0 });
  const nearest = (y, list) => {
    let best = list[0];
    let bd = Infinity;
    for (const r of list) {
      const d = y < r.a ? r.a - y : y > r.b ? y - r.b : 0;
      if (d < bd) { bd = d; best = r; }
    }
    return best;
  };
  for (const it of info) { const r = nearest(it.mid, runs); r.ids.push(it); r.len += it.len; }
  let rows = runs.filter((r) => r.ids.length);
  const top = Math.max(...rows.map((r) => r.len));
  const keep = rows.filter((r) => r.len >= minShare * top);
  for (const r of rows) {
    if (keep.includes(r)) continue;
    for (const it of r.ids) {
      const k = nearest(it.mid, keep);
      k.ids.push(it);
      k.len += it.len;
    }
  }
  const boxes = keep.map((r) => {
    const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const it of r.ids) {
      b.x0 = Math.min(b.x0, it.box.x0); b.y0 = Math.min(b.y0, it.box.y0);
      b.x1 = Math.max(b.x1, it.box.x1); b.y1 = Math.max(b.y1, it.box.y1);
    }
    return b;
  }).sort((u, v) => u.y0 - v.y0);
  // One line whose profile dips between its x-height band and its ascenders splits into runs whose boxes then overlap:
  // boxes sharing at least half the smaller one's height are one line.
  const out = [];
  for (const b of boxes) {
    const last = out[out.length - 1];
    const ov = last ? Math.min(last.y1, b.y1) - Math.max(last.y0, b.y0) : -1;
    if (last && ov >= 0.5 * Math.min(last.y1 - last.y0, b.y1 - b.y0)) {
      last.x0 = Math.min(last.x0, b.x0); last.y0 = Math.min(last.y0, b.y0);
      last.x1 = Math.max(last.x1, b.x1); last.y1 = Math.max(last.y1, b.y1);
    } else out.push({ ...b });
  }
  return out;
}
