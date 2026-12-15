// Shared with roam-plexus (src/vendor/lift/): keep byte for byte. Turn lifted ink into vectors: pen masks become
// strokes in the shape of src/model/ink.js ({ points: [{ x, y, p }] }, plus width and colour), highlighter masks
// become one rectangle per text line in sheet fractions.
//
// Pen: Zhang-Suen thinning, the skeleton traced into polylines between ends and junctions, short spurs pruned, and
// the stroke width at each point read from a distance transform and mapped to pressure the way ink.js draws it
// (radius = width / 2 * (0.4 + 1.2 p)). Pieces of one line are joined after (joinStrokes).

import { components, distanceSquared } from "./raster.js";
import { simplifyStroke } from "./shared.js";

const N8X = [0, 1, 1, 1, 0, -1, -1, -1];
const N8Y = [-1, -1, 0, 1, 1, 1, 0, -1];

// Zhang-Suen thinning of a 0/1 mask; returns a new mask one pixel wide (8-connected).
export function thin(mask, w, h) {
  const img = new Uint8Array(mask);
  let list = [];
  for (let i = 0; i < img.length; i += 1) if (img[i]) list.push(i);
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : img[y * w + x]);
  const del = [];
  for (let iter = 0; iter < 200; iter += 1) {
    let changed = false;
    for (let step = 0; step < 2; step += 1) {
      del.length = 0;
      for (const i of list) {
        if (!img[i]) continue;
        const x = i % w;
        const y = (i - x) / w;
        const p2 = at(x, y - 1), p3 = at(x + 1, y - 1), p4 = at(x + 1, y), p5 = at(x + 1, y + 1);
        const p6 = at(x, y + 1), p7 = at(x - 1, y + 1), p8 = at(x - 1, y), p9 = at(x - 1, y - 1);
        const b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
        if (b < 2 || b > 6) continue;
        const a = (!p2 && p3) + (!p3 && p4) + (!p4 && p5) + (!p5 && p6) + (!p6 && p7) + (!p7 && p8) + (!p8 && p9) + (!p9 && p2);
        if (a !== 1) continue;
        if (step === 0 ? (p2 && p4 && p6) || (p4 && p6 && p8) : (p2 && p4 && p8) || (p2 && p6 && p8)) continue;
        del.push(i);
      }
      for (const i of del) img[i] = 0;
      if (del.length) changed = true;
    }
    list = list.filter((i) => img[i]);
    if (!changed) break;
  }
  // Staircase corners: a pixel whose neighbours stay one 8-connected piece without it (and that is not an end) is
  // removed, so a diagonal run is one pixel per step and does not read as a chain of junctions.
  for (const i of list) {
    const x = i % w;
    const y = (i - x) / w;
    const ring = [at(x, y - 1), at(x + 1, y - 1), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1), at(x - 1, y + 1), at(x - 1, y), at(x - 1, y - 1)];
    let count = 0;
    for (const v of ring) count += v;
    if (count < 2) continue;
    if (ringPieces(ring) === 1) img[i] = 0;
  }
  return img;
}

// 8-connected pieces among the set cells of a neighbour ring (N, NE, E, SE, S, SW, W, NW).
function ringPieces(ring) {
  const parent = [0, 1, 2, 3, 4, 5, 6, 7];
  const find = (a) => (parent[a] === a ? a : (parent[a] = find(parent[a])));
  const join = (a, b) => { parent[find(a)] = find(b); };
  for (let k = 0; k < 8; k += 1) {
    if (!ring[k]) continue;
    if (ring[(k + 1) % 8]) join(k, (k + 1) % 8);
    if (k % 2 === 0 && ring[(k + 2) % 8]) join(k, (k + 2) % 8);
  }
  const roots = new Set();
  for (let k = 0; k < 8; k += 1) if (ring[k]) roots.add(find(k));
  return roots.size;
}

function degreeOf(sk, w, h, i) {
  const x = i % w;
  const y = (i - x) / w;
  let d = 0;
  for (let k = 0; k < 8; k += 1) {
    const xx = x + N8X[k];
    const yy = y + N8Y[k];
    if (xx >= 0 && yy >= 0 && xx < w && yy < h && sk[yy * w + xx]) d += 1;
  }
  return d;
}

// Trace a skeleton into pixel paths (arrays of indices) between nodes (ends and junctions), plus closed loops.
// Returns { paths: [{ pix, a, b }] } where a / b are "end", "junction" or "loop".
function trace(sk, w, h) {
  const n = sk.length;
  const deg = new Uint8Array(n);
  const pix = [];
  for (let i = 0; i < n; i += 1) if (sk[i]) { deg[i] = degreeOf(sk, w, h, i); pix.push(i); }
  const isNode = (i) => deg[i] !== 2;
  const used = new Uint8Array(n);
  const paths = [];
  const neighbours = (i) => {
    const x = i % w;
    const y = (i - x) / w;
    const out = [];
    for (let k = 0; k < 8; k += 1) {
      const xx = x + N8X[k];
      const yy = y + N8Y[k];
      if (xx >= 0 && yy >= 0 && xx < w && yy < h && sk[yy * w + xx]) out.push(yy * w + xx);
    }
    // Orthogonal neighbours first, so a staircase is walked pixel by pixel.
    out.sort((p, q) => {
      const o = (j) => (Math.abs((j % w) - x) + Math.abs(((j - (j % w)) / w) - y));
      return o(p) - o(q);
    });
    return out;
  };
  const walk = (start, first) => {
    const path = [start, first];
    let prev = start;
    let cur = first;
    if (!isNode(cur)) used[cur] = 1;
    while (!isNode(cur)) {
      let next = -1;
      for (const q of neighbours(cur)) {
        if (q === prev || q === start && path.length < 3) continue;
        if (isNode(q) || !used[q]) { next = q; break; }
      }
      if (next < 0) break;
      path.push(next);
      prev = cur;
      cur = next;
      if (!isNode(cur)) used[cur] = 1;
      if (cur === start) break;
    }
    return path;
  };
  for (const i of pix) {
    if (!isNode(i)) continue;
    if (deg[i] === 0) { paths.push({ pix: [i], a: "end", b: "end" }); continue; }
    for (const q of neighbours(i)) {
      if (isNode(q)) continue;
      if (used[q]) continue;
      const path = walk(i, q);
      const last = path[path.length - 1];
      paths.push({ pix: path, a: deg[i] === 1 ? "end" : "junction", b: deg[last] === 1 ? "end" : isNode(last) ? "junction" : "end" });
    }
  }
  for (const i of pix) {
    if (used[i] || isNode(i)) continue;
    used[i] = 1;
    const nb = neighbours(i).filter((q) => !isNode(q));
    if (!nb.length) continue;
    const path = walk(i, nb[0]);
    paths.push({ pix: path, a: "loop", b: "loop" });
  }
  // Junction clusters: touching junction pixels are one crossing.
  const jmask = new Uint8Array(n);
  for (const i of pix) if (deg[i] >= 3) jmask[i] = 1;
  const jcc = components(jmask, w, h);
  for (const p of paths) {
    p.ja = p.a === "junction" ? jcc.labels[p.pix[0]] : 0;
    p.jb = p.b === "junction" ? jcc.labels[p.pix[p.pix.length - 1]] : 0;
  }
  return paths;
}

// Outward unit direction at one end of a pixel path, over up to `reach` pixels.
function endDirection(pix, w, atStart, reach) {
  const n = pix.length;
  const k = Math.min(reach, n - 1);
  const a = atStart ? pix[0] : pix[n - 1];
  const b = atStart ? pix[k] : pix[n - 1 - k];
  const dx = (a % w) - (b % w);
  const dy = Math.floor(a / w) - Math.floor(b / w);
  const len = Math.hypot(dx, dy) || 1;
  return [dx / len, dy / len];
}

// Junction folding limits (L6-3): a crossing holds at most FOLD_MAX junction clusters, its folded bridges span at
// most FOLD_SPAN bridge lengths, and at most PAIR_ENDS ends (those nearest its middle) are paired at it. Real ink
// (bench and calib) folds up to 15 junctions over 5.4 bridge lengths and pairs up to 10 ends at one crossing; noise
// thins to one web of junctions, and folding it all into one crossing paired every end against every other.
export const FOLD_MAX = 24;
export const FOLD_SPAN = 8;
export const PAIR_ENDS = 16;

// Join paths through crossings: at each junction cluster, pair the ends that continue each other most straight
// (outward directions within 60 degrees of opposite), then chain the pairs into longer paths.
function joinPaths(paths, w, dist, bridgeMax = 0) {
  // A crossing of two thick strokes thins to two junctions and a short bridge: fold the bridge into one crossing.
  const root = new Map();
  const find = (j) => {
    let r = j;
    while (root.has(r) && root.get(r) !== r) r = root.get(r);
    while (j !== r) { const next = root.get(j); root.set(j, r); j = next; }
    return r;
  };
  // Per crossing: how many junction clusters it holds and the box of its folded bridges' pixels.
  const fold = new Map();
  const kept = [];
  for (const p of paths) {
    if (p.ja && p.jb && p.ja !== p.jb) {
      let r = 0;
      for (const i of p.pix) if (dist[i] > r) r = dist[i];
      const len = 2 * Math.sqrt(r) + 3;
      if (p.pix.length <= len) {
        const a = find(p.ja);
        const b = find(p.jb);
        if (a === b) continue;
        const fa = fold.get(a) || { n: 1, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
        const fb = fold.get(b) || { n: 1, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
        const f = { n: fa.n + fb.n, x0: Math.min(fa.x0, fb.x0), y0: Math.min(fa.y0, fb.y0), x1: Math.max(fa.x1, fb.x1), y1: Math.max(fa.y1, fb.y1) };
        for (const i of p.pix) {
          const x = i % w;
          const y = (i - x) / w;
          if (x < f.x0) f.x0 = x;
          if (x > f.x1) f.x1 = x;
          if (y < f.y0) f.y0 = y;
          if (y > f.y1) f.y1 = y;
        }
        if (f.n <= FOLD_MAX && Math.max(f.x1 - f.x0, f.y1 - f.y0) <= FOLD_SPAN * len) {
          root.set(a, b);
          fold.set(b, f);
          continue;
        }
      }
    }
    kept.push(p);
  }
  paths = kept;
  for (const p of paths) {
    if (p.ja) p.ja = find(p.ja);
    if (p.jb) p.jb = find(p.jb);
  }
  const ends = new Map();
  paths.forEach((p, idx) => {
    if (p.pix.length < 2) return;
    for (const atStart of [true, false]) {
      const j = atStart ? p.ja : p.jb;
      if (!j) continue;
      if (!ends.has(j)) ends.set(j, []);
      ends.get(j).push({ idx, atStart, dir: endDirection(p.pix, w, atStart, 8), at: atStart ? p.pix[0] : p.pix[p.pix.length - 1] });
    }
  });
  for (const [j, list] of ends) {
    if (list.length <= PAIR_ENDS) continue;
    let mx = 0;
    let my = 0;
    for (const e of list) { mx += e.at % w; my += Math.floor(e.at / w); }
    mx /= list.length;
    my /= list.length;
    const d = (e) => ((e.at % w) - mx) ** 2 + (Math.floor(e.at / w) - my) ** 2;
    ends.set(j, list.map((e) => ({ e, d: d(e) })).sort((a, b) => a.d - b.d).slice(0, PAIR_ENDS).map((x) => x.e));
  }
  const link = new Map();
  const key = (idx, atStart) => idx * 2 + (atStart ? 0 : 1);
  for (const list of ends.values()) {
    const pairs = [];
    for (let a = 0; a < list.length; a += 1) for (let b = a + 1; b < list.length; b += 1) {
      if (list[a].idx === list[b].idx) continue;
      const dot = list[a].dir[0] * list[b].dir[0] + list[a].dir[1] * list[b].dir[1];
      if (dot < -0.5) pairs.push({ a: list[a], b: list[b], dot });
    }
    pairs.sort((p, q) => p.dot - q.dot);
    const taken = new Set();
    for (const { a, b } of pairs) {
      const ka = key(a.idx, a.atStart);
      const kb = key(b.idx, b.atStart);
      if (taken.has(ka) || taken.has(kb)) continue;
      taken.add(ka);
      taken.add(kb);
      link.set(ka, kb);
      link.set(kb, ka);
    }
    // Two strokes touching (L5-3): four ends where no straight pair, or one, was found. The touch of a wave's crest
    // against the line beside it leaves one pair straight and the other stroke turning; two waves touching at their
    // troughs leave two V turns. The ends left join in the pairing where no pair leaves side by side (dot 0.9 or more:
    // the two arms of one side), the least turning first.
    if (list.length === 4 && taken.size < 4) {
      const left = list.filter((e) => !taken.has(key(e.idx, e.atStart)));
      const dot = (a, b) => a.dir[0] * b.dir[0] + a.dir[1] * b.dir[1];
      const ok = (a, b) => a.idx !== b.idx && dot(a, b) < 0.9;
      let best = null;
      const options = left.length === 2 ? [[[left[0], left[1]]]] : [[[left[0], left[1]], [left[2], left[3]]], [[left[0], left[2]], [left[1], left[3]]], [[left[0], left[3]], [left[1], left[2]]]];
      for (const pairsOf of options) {
        if (!pairsOf.every(([a, b]) => ok(a, b))) continue;
        if (pairsOf.length === 2 && pairsOf[0][0].idx === pairsOf[1][0].idx && pairsOf[0][1].idx === pairsOf[1][1].idx) continue;
        const cost = pairsOf.reduce((t, [a, b]) => t + dot(a, b), 0);
        if (!best || cost < best.cost) best = { pairsOf, cost };
      }
      if (best) for (const [a, b] of best.pairsOf) {
        const ka = key(a.idx, a.atStart);
        const kb = key(b.idx, b.atStart);
        link.set(ka, kb);
        link.set(kb, ka);
      }
    }
  }
  // Two strokes running together for a stretch (L5-3: a line traced twice, a crest touching the slope beside it) thin
  // to two three-way junctions and a bridge between them, thicker than the strokes coming in. The stroke that runs on
  // through the bridge took it above; the two ends left, one at each junction, are the other stroke on either side of
  // the touch and continue each other across it.
  if (bridgeMax > 0) {
    const rMed = (p) => {
      const r = p.pix.map((i) => Math.sqrt(dist[i])).sort((x, y) => x - y);
      return r[r.length >> 1] || 0;
    };
    paths.forEach((p, idx) => {
      if (!p.ja || !p.jb || p.ja === p.jb || p.pix.length > bridgeMax) return;
      const la = ends.get(p.ja);
      const lb = ends.get(p.jb);
      if (!la || !lb || la.length !== 3 || lb.length !== 3) return;
      const others = [...la, ...lb].filter((e) => e.idx !== idx);
      if (others.length !== 4) return;
      const rb = rMed(p);
      if (!others.every((e) => rb >= 1.25 * rMed(paths[e.idx]))) return;
      const fa = la.filter((e) => e.idx !== idx && !link.has(key(e.idx, e.atStart)));
      const fb = lb.filter((e) => e.idx !== idx && !link.has(key(e.idx, e.atStart)));
      if (fa.length !== 1 || fb.length !== 1 || fa[0].idx === fb[0].idx) return;
      const ka = key(fa[0].idx, fa[0].atStart);
      const kb = key(fb[0].idx, fb[0].atStart);
      link.set(ka, kb);
      link.set(kb, ka);
    });
  }
  const done = new Uint8Array(paths.length);
  const out = [];
  const chainFrom = (idx, enterAtStart) => {
    const pix = [];
    let cur = idx;
    let fromStart = enterAtStart;
    for (;;) {
      done[cur] = 1;
      const seg = paths[cur].pix;
      const ordered = fromStart ? seg : [...seg].reverse();
      for (const q of ordered) if (pix[pix.length - 1] !== q) pix.push(q);
      const exitKey = key(cur, !fromStart);
      const next = link.get(exitKey);
      if (next === undefined) break;
      const nIdx = next >> 1;
      if (done[nIdx]) break;
      cur = nIdx;
      fromStart = (next & 1) === 0;
    }
    return pix;
  };
  // Open chains first (start at an end with no partner), then what is left (closed chains).
  paths.forEach((p, idx) => {
    if (done[idx]) return;
    if (!link.has(key(idx, true))) out.push({ pix: chainFrom(idx, true) });
    else if (!link.has(key(idx, false))) out.push({ pix: chainFrom(idx, false) });
  });
  paths.forEach((p, idx) => {
    if (!done[idx]) out.push({ pix: chainFrom(idx, true) });
  });
  return out;
}

const hex2 = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");

// Pen mask to strokes in sheet units. opts.scale = raster pixels per sheet unit; opts.colors = an RGBA image of the
// same size (the ink layer) to colour each stroke; opts.tolerance for simplifyStroke (sheet units); opts.join, the
// options of joinStrokes, or false to keep the pieces as traced.
export function vectorizePen(mask, w, h, opts = {}) {
  const scale = opts.scale || 8;
  const tolerance = opts.tolerance ?? 0.75 / scale;
  const dist = distanceSquared(mask, w, h);
  let sk = thin(mask, w, h);
  let paths = trace(sk, w, h);
  // Prune spurs: an end-to-junction branch shorter than the stroke is wide (plus two pixels).
  let pruned = false;
  for (const p of paths) {
    if (p.a === "loop" || !((p.a === "end") !== (p.b === "end"))) continue;
    const j = p.a === "junction" ? p.pix[0] : p.pix[p.pix.length - 1];
    const limit = 2 * Math.sqrt(dist[j]) + 2;
    if (p.pix.length > limit) continue;
    for (const i of p.pix) if (i !== j) sk[i] = 0;
    pruned = true;
  }
  if (pruned) {
    sk = thin(sk, w, h);
    paths = trace(sk, w, h);
  }
  paths = joinPaths(paths, w, dist, 2.5 * scale);
  const colors = opts.colors;
  const strokes = [];
  for (const p of paths) {
    const pts = p.pix.map((i) => {
      const x = i % w;
      const y = (i - x) / w;
      // The skeleton can sit a pixel off the ridge of the distance map; take the 3 x 3 maximum.
      let d = dist[i];
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < w && yy < h && dist[yy * w + xx] > d) d = dist[yy * w + xx];
      }
      return { x: x + 0.5, y: y + 0.5, r: Math.max(0.5, Math.sqrt(d) - 0.25) };
    });
    if (pts.length === 1 && pts[0].r < 1) continue;
    // A 5-point moving average takes the pixel staircase out; the ends stay put.
    const sm = pts.map((pt, k) => {
      if (k === 0 || k === pts.length - 1) return pt;
      let sx = 0, sy = 0, sr = 0, c = 0;
      for (let d = -2; d <= 2; d += 1) {
        const q = pts[Math.max(0, Math.min(pts.length - 1, k + d))];
        sx += q.x; sy += q.y; sr += q.r; c += 1;
      }
      return { x: sx / c, y: sy / c, r: sr / c };
    });
    const radii = sm.map((pt) => pt.r).sort((a, b) => a - b);
    const rMed = radii[radii.length >> 1];
    const width = (2 * rMed) / scale;
    const points = sm.map((pt) => ({
      x: pt.x / scale,
      y: pt.y / scale,
      p: Math.max(0, Math.min(1, (pt.r / rMed - 0.4) / 1.2)),
    }));
    let color = "";
    if (colors) {
      let r = 0, g = 0, b = 0, c = 0;
      for (const i of p.pix) {
        const k = i * 4;
        if (!colors.data[k + 3]) continue;
        r += colors.data[k]; g += colors.data[k + 1]; b += colors.data[k + 2]; c += 1;
      }
      if (c) color = `#${hex2(r / c)}${hex2(g / c)}${hex2(b / c)}`;
    }
    strokes.push({ points: points.length > 2 ? simplifyStroke(points, tolerance) : points, width, color });
  }
  if (opts.join === false) return strokes;
  return joinStrokes(strokes, { ...(opts.join || {}), unit: 1 / scale });
}

const strokeLength = (pts) => {
  let t = 0;
  for (let k = 1; k < pts.length; k += 1) t += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y);
  return t;
};
function segmentDistance(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
const parseHex = (c) => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c || "");
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : null;
};

// Join vectorised pieces of one pen line (L5-3): hosts dedupe a re-lift by stroke boxes, so a line must not come back
// in pieces that split differently each time. Strokes in sheet units. Two piece ends join when they are within
// opts.gapMm (1.5) and run on into each other: their outward directions (over the last opts.reachMm, 1, of each)
// within opts.angleDeg (35) of opposite and, past opts.unit (a raster pixel), each within angleDeg of the gap between
// them; the closest and straightest first, each end once, no ring closed. A crossing's or a T's pieces meet at an angle
// and stay apart. Then a speck no longer than it is wide, lying on another stroke (within half that one's width),
// is dropped: a spur of that stroke's ink. Colours of near colour only (RGB distance under 90). Returns new strokes in
// the order of each chain's first piece; widths length-weighted, colour of the longest piece.
export function joinStrokes(strokes, opts = {}) {
  const gap = opts.gapMm ?? 1.5;
  const cosMax = Math.cos(((opts.angleDeg ?? 35) * Math.PI) / 180);
  const reach = opts.reachMm ?? 1;
  const unit = opts.unit ?? 0.1;
  const n = strokes.length;
  const lens = strokes.map((s) => strokeLength(s.points || []));
  const rgbs = strokes.map((s) => parseHex(s.color));
  const outward = (pts, atStart) => {
    const seq = atStart ? pts : [...pts].reverse();
    const a = seq[0];
    let b = a;
    for (const q of seq) { b = q; if (Math.hypot(q.x - a.x, q.y - a.y) >= reach) break; }
    const dx = a.x - b.x, dy = a.y - b.y;
    const l = Math.hypot(dx, dy);
    return l ? { x: dx / l, y: dy / l } : null;
  };
  const ends = [];
  strokes.forEach((s, i) => {
    const pts = s.points || [];
    if (pts.length < 2 || lens[i] < 0.5) return;
    for (const atStart of [true, false]) {
      const dir = outward(pts, atStart);
      if (dir) ends.push({ i, atStart, p: atStart ? pts[0] : pts[pts.length - 1], dir });
    }
  });
  // Ends on a grid of gap-sized cells (L6-3): only ends in a cell and the eight around it can be within gap. A noisy
  // photo traces thousands of pieces, and testing every pair of ends took seconds.
  const cell = gap > 0 ? gap : 1;
  const grid = new Map();
  const cellKey = (gx, gy) => `${gx},${gy}`;
  ends.forEach((e, a) => {
    const k = cellKey(Math.floor(e.p.x / cell), Math.floor(e.p.y / cell));
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(a);
  });
  const cands = [];
  for (let a = 0; a < ends.length; a += 1) {
    const gx = Math.floor(ends[a].p.x / cell);
    const gy = Math.floor(ends[a].p.y / cell);
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) for (const b of grid.get(cellKey(gx + dx, gy + dy)) || []) {
      if (b > a) pair(a, b);
    }
  }
  function pair(a, b) {
    const A = ends[a], B = ends[b];
    if (A.i === B.i) return;
    const ca = rgbs[A.i], cb = rgbs[B.i];
    if (ca && cb && (ca[0] - cb[0]) ** 2 + (ca[1] - cb[1]) ** 2 + (ca[2] - cb[2]) ** 2 > 90 * 90) return;
    const dx = B.p.x - A.p.x, dy = B.p.y - A.p.y;
    const g = Math.hypot(dx, dy);
    if (g > gap) return;
    const opp = -(A.dir.x * B.dir.x + A.dir.y * B.dir.y);
    if (opp < cosMax) return;
    if (g > unit && ((dx * A.dir.x + dy * A.dir.y) / g < cosMax || -(dx * B.dir.x + dy * B.dir.y) / g < cosMax)) return;
    cands.push({ A, B, a, b, cost: g / gap + (1 - opp) });
  }
  // Ties keep the order of the pair of ends (a, b), as a test of every pair in order gave them.
  cands.sort((p, q) => p.cost - q.cost || p.A.i - q.A.i || p.B.i - q.B.i || p.a - q.a || p.b - q.b);
  const parent = strokes.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const link = new Map();
  const key = (i, atStart) => i * 2 + (atStart ? 0 : 1);
  for (const { A, B } of cands) {
    const ka = key(A.i, A.atStart), kb = key(B.i, B.atStart);
    if (link.has(ka) || link.has(kb) || find(A.i) === find(B.i)) continue;
    link.set(ka, kb);
    link.set(kb, ka);
    parent[find(A.i)] = find(B.i);
  }
  const done = new Uint8Array(n);
  const out = [];
  const chain = (start) => {
    // Walk from the end of `start` that has no link: chains are open (no ring is closed), each starts at a head.
    let cur = start;
    let fromStart = !link.has(key(start, true));
    const parts = [];
    for (;;) {
      done[cur] = 1;
      parts.push({ i: cur, fwd: fromStart });
      const next = link.get(key(cur, !fromStart));
      if (next === undefined) break;
      cur = next >> 1;
      fromStart = (next & 1) === 0;
      if (done[cur]) break;
    }
    return parts;
  };
  for (let i = 0; i < n; i += 1) {
    if (done[i] || (link.has(key(i, true)) && link.has(key(i, false)))) continue;
    const parts = chain(i);
    if (parts.length === 1) { out.push(strokes[i]); continue; }
    const points = [];
    let wsum = 0, lsum = 0, longest = parts[0].i;
    for (const { i: k, fwd } of parts) {
      const pts = fwd ? strokes[k].points : [...strokes[k].points].reverse();
      for (const q of pts) points.push(q);
      wsum += (strokes[k].width || 0) * lens[k];
      lsum += lens[k];
      if (lens[k] > lens[longest]) longest = k;
    }
    out.push({ points, width: lsum ? wsum / lsum : strokes[longest].width, color: strokes[longest].color });
  }
  // Specks on another stroke's ink.
  const olens = out.map((s) => strokeLength(s.points || []));
  const boxes = out.map((s) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of s.points || []) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    return { x0, y0, x1, y1 };
  });
  return out.filter((s, i) => {
    if (olens[i] > Math.max(s.width || 0, unit)) return true;
    for (let j = 0; j < out.length; j += 1) {
      if (j === i || olens[j] <= olens[i]) continue;
      const o = out[j].points || [];
      const lim = (out[j].width || 0) / 2;
      // Every point of the speck lies within lim of out[j]'s polyline, so inside its box grown by lim.
      const bi = boxes[i], bj = boxes[j];
      if ((s.points || []).length && (bi.x0 < bj.x0 - lim || bi.x1 > bj.x1 + lim || bi.y0 < bj.y0 - lim || bi.y1 > bj.y1 + lim)) continue;
      const on = (s.points || []).every((p) => {
        for (let k = 0; k + 1 < o.length; k += 1) if (segmentDistance(p, o[k], o[k + 1]) <= lim) return true;
        return o.length === 1 && Math.hypot(p.x - o[0].x, p.y - o[0].y) <= lim;
      });
      if (on) return false;
    }
    return true;
  });
}

// Text line bands of the original (rows holding print), as [{ y0, y1 }] in raster pixels, top to bottom.
export function textLines(gray, w, h, opts = {}) {
  const dark = opts.dark ?? 128;
  const minCount = Math.max(2, Math.round(w * (opts.minFraction ?? 0.004)));
  const rows = new Uint8Array(h);
  for (let y = 0; y < h; y += 1) {
    let c = 0;
    const row = y * w;
    for (let x = 0; x < w; x += 1) if (gray[row + x] < dark) c += 1;
    rows[y] = c >= minCount ? 1 : 0;
  }
  const out = [];
  let start = -1;
  for (let y = 0; y <= h; y += 1) {
    const on = y < h && rows[y];
    if (on && start < 0) start = y;
    if (!on && start >= 0) { out.push({ y0: start, y1: y }); start = -1; }
  }
  return out;
}

function occupancyRect(mask, w, labels, id, x0, y0, x1, y1) {
  const cols = new Float32Array(x1 - x0 + 1);
  const rows = new Float32Array(y1 - y0 + 1);
  let total = 0;
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) {
    const i = y * w + x;
    if (!mask[i] || (labels && labels[i] !== id)) continue;
    cols[x - x0] += 1; rows[y - y0] += 1; total += 1;
  }
  if (!total) return null;
  const span = (arr, base) => {
    let mx = 0;
    for (const v of arr) if (v > mx) mx = v;
    let a = 0;
    while (a < arr.length && arr[a] < mx * 0.5) a += 1;
    let b = arr.length - 1;
    while (b > a && arr[b] < mx * 0.5) b -= 1;
    return [base + a, base + b + 1];
  };
  const [rx0, rx1] = span(cols, x0);
  const [ry0, ry1] = span(rows, y0);
  return { x0: rx0, y0: ry0, x1: rx1, y1: ry1, total };
}

// Whether the gap between two pieces on one line, columns gx0..gx1 over rows ya..yb, is made only of print and
// marker: the paper pixels there (the original lighter than 128) read as highlighter in at least half the cases. A
// band drawn across a ruled table loses its mask beside each rule, where small type leaves only slivers of marker; an
// unmarked word between two highlights has paper without marker.
function markerGap(gray, marker, w, gx0, gx1, ya, yb) {
  let paper = 0;
  let on = 0;
  for (let y = ya; y <= yb; y += 1) for (let x = gx0; x <= gx1; x += 1) {
    const i = y * w + x;
    if (gray[i] < 128) continue;
    paper += 1;
    if (marker[i]) on += 1;
  }
  return paper > 0 && on >= paper * 0.5;
}

// Highlighter masks to rectangles: each patch is cut at the midlines between text lines and each piece becomes
// one rectangle (columns and rows at least half as full as the fullest). Output { color, x, y, w, h } in sheet
// fractions 0..1. opts.lines from textLines; opts.minArea and opts.maxGap in pixels. With opts.gray (the original's
// grey plane) and opts.marker (inkMask's marker), pieces of one colour on one line further apart than maxGap are still
// one stroke when the gap is print and marker only (markerGap).
export function highlightRects(highlights, w, h, opts = {}) {
  const lines = opts.lines || [];
  const minArea = opts.minArea ?? 20;
  const cuts = [];
  for (let k = 0; k + 1 < lines.length; k += 1) cuts.push((lines[k].y1 + lines[k + 1].y0) / 2);
  const slotOf = (y) => {
    let s = 0;
    while (s < cuts.length && y >= cuts[s]) s += 1;
    return s;
  };
  const pieces = [];
  for (const hl of highlights || []) {
    const cc = components(hl.mask, w, h);
    for (let id = 1; id <= cc.count; id += 1) {
      if (cc.area[id] < minArea / 4) continue;
      const sa = slotOf(cc.y0[id]);
      const sb = slotOf(cc.y1[id]);
      for (let s = sa; s <= sb; s += 1) {
        const ya = Math.max(cc.y0[id], s > 0 ? Math.ceil(cuts[s - 1]) : 0);
        const yb = Math.min(cc.y1[id], s < cuts.length ? Math.ceil(cuts[s]) - 1 : h - 1);
        if (yb < ya) continue;
        const r = occupancyRect(hl.mask, w, cc.labels, id, cc.x0[id], ya, cc.x1[id], yb);
        if (r) pieces.push({ color: hl.color, slot: s, ...r });
      }
    }
  }
  // Pieces of one colour on one line with a gap under maxGap pixels are one stroke of the marker.
  const maxGap = opts.maxGap ?? 16;
  pieces.sort((a, b) => (a.color < b.color ? -1 : a.color > b.color ? 1 : a.slot - b.slot || a.x0 - b.x0));
  const merged = [];
  for (const p of pieces) {
    const last = merged[merged.length - 1];
    const same = last && last.color === p.color && last.slot === p.slot && p.y0 < last.y1 && p.y1 > last.y0;
    const bridged = same && p.x0 - last.x1 > maxGap && opts.gray && opts.marker
      && markerGap(opts.gray, opts.marker, w, last.x1, p.x0 - 1, Math.max(last.y0, p.y0), Math.min(last.y1, p.y1) - 1);
    if (same && (p.x0 - last.x1 <= maxGap || bridged)) {
      const tw = last.total + p.total;
      last.y0 = Math.round((last.y0 * last.total + p.y0 * p.total) / tw);
      last.y1 = Math.round((last.y1 * last.total + p.y1 * p.total) / tw);
      last.x1 = Math.max(last.x1, p.x1);
      last.total = tw;
    } else {
      merged.push({ ...p });
    }
  }
  return merged
    .filter((r) => r.total >= minArea)
    .map((r) => ({ color: r.color, x: r.x0 / w, y: r.y0 / h, w: (r.x1 - r.x0) / w, h: (r.y1 - r.y0) / h }));
}
