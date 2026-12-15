// Shared with roam-plexus (src/vendor/lift/): keep byte for byte. The two pieces of the board model the lift needs,
// held here so the lift folder stands alone: stroke simplification (re-exported by src/model/ink.js) and the
// highlighter palette names (re-exported by src/model/highlight.js).

export const HIGHLIGHT_COLORS = ["yellow", "green", "blue", "pink", "purple", "orange", "red"];

const DEFAULT_PRESSURE = 0.5;
const finite = (n) => typeof n === "number" && Number.isFinite(n);
const clamp01 = (n) => (finite(n) ? Math.max(0, Math.min(1, n)) : DEFAULT_PRESSURE);

// Drops samples closer than minDist to the last kept one; the last sample always stays.
export function decimate(points, minDist = 0.75) {
  const list = Array.isArray(points) ? points.filter((pt) => pt && finite(pt.x) && finite(pt.y)) : [];
  if (list.length < 3) return list.map((pt) => ({ x: pt.x, y: pt.y, p: clamp01(pt.p) }));
  const d2 = minDist * minDist;
  const out = [{ x: list[0].x, y: list[0].y, p: clamp01(list[0].p) }];
  for (let i = 1; i < list.length - 1; i += 1) {
    const a = out[out.length - 1];
    const b = list[i];
    if ((b.x - a.x) ** 2 + (b.y - a.y) ** 2 >= d2) out.push({ x: b.x, y: b.y, p: clamp01(b.p) });
  }
  const last = list[list.length - 1];
  out.push({ x: last.x, y: last.y, p: clamp01(last.p) });
  return out;
}

function segDist2(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  let t = len ? ((px - ax) * dx + (py - ay) * dy) / len : 0;
  t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx - px;
  const y = ay + t * dy - py;
  return x * x + y * y;
}

// Ramer-Douglas-Peucker on x/y; a point whose pressure differs from the chord's by more than 0.15 is kept too, so a
// press change survives a straight line. Iterative, so a long stroke cannot overflow the stack.
export function simplifyStroke(points, tolerance = 0.35) {
  const list = decimate(points, 0);
  if (list.length <= 2) return list;
  const keep = new Uint8Array(list.length);
  keep[0] = 1;
  keep[list.length - 1] = 1;
  const tol2 = tolerance * tolerance;
  const stack = [[0, list.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    const a = list[s];
    const b = list[e];
    let at = -1;
    let worst = tol2;
    for (let i = s + 1; i < e; i += 1) {
      const pt = list[i];
      const d = segDist2(pt.x, pt.y, a.x, a.y, b.x, b.y);
      const t = (i - s) / (e - s);
      const dp = Math.abs(pt.p - (a.p + (b.p - a.p) * t));
      const score = dp > 0.15 ? Math.max(d, tol2 + dp) : d;
      if (score > worst) { worst = score; at = i; }
    }
    if (at > 0) {
      keep[at] = 1;
      stack.push([s, at], [at, e]);
    }
  }
  const out = [];
  for (let i = 0; i < list.length; i += 1) if (keep[i]) out.push(list[i]);
  return out;
}
