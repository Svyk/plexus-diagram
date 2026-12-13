// R9 B1: a roam-plexus library shape (compact Excalidraw elements) drawn as an SVG string. Pure. The output is shown
// only through <img src>: it carries no href, <image>, <foreignObject> or url(); text is escaped and colours checked.

export const SHAPE_SVG_MAX = 400;
const PAD = 4;
const DEFAULT_STROKE = "#1e1e1e";
const DEFAULT_FILL = "transparent";
const KINDS = new Set(["rectangle", "ellipse", "diamond", "line", "arrow", "freedraw", "text"]);

const COLOUR_RE = /^(#[0-9a-f]{3,8}|transparent|[a-z]{3,20}|rgba?\(\s*\d{1,3}%?\s*,\s*\d{1,3}%?\s*,\s*\d{1,3}%?\s*(,\s*(0|1|0?\.\d+)\s*)?\))$/i;
const colour = (value, fallback) => (typeof value === "string" && COLOUR_RE.test(value.trim()) ? value.trim() : fallback);
const fin = (v, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const n = (v) => {
  const r = Math.round(v * 10) / 10;
  return Object.is(r, -0) ? "0" : String(r);
};
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function pointsOf(el) {
  const out = [];
  for (const p of Array.isArray(el.points) ? el.points : []) {
    if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) out.push([el.x + p[0], el.y + p[1]]);
  }
  return out;
}

function textLines(el) {
  return String(el.text ?? "").split(/\r?\n/);
}

function boxOf(el) {
  if (el.type === "line" || el.type === "arrow" || el.type === "freedraw") {
    const pts = pointsOf(el);
    if (!pts.length) return null;
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  let { width: w, height: h } = el;
  if (el.type === "text" && (!w || !h)) {
    const lines = textLines(el);
    w = w || Math.max(...lines.map((l) => l.length)) * el.fontSize * 0.6;
    h = h || lines.length * el.fontSize * el.lineHeight;
  }
  return [el.x, el.y, el.x + Math.abs(w), el.y + Math.abs(h)];
}

// Excalidraw defaults the compact format leaves out, restored; every number made finite.
function restore(raw) {
  if (!raw || typeof raw !== "object" || raw.isDeleted === true || !KINDS.has(raw.type)) return null;
  const el = {
    type: raw.type,
    x: fin(raw.x),
    y: fin(raw.y),
    width: fin(raw.width),
    height: fin(raw.height),
    angle: fin(raw.angle),
    strokeColor: colour(raw.strokeColor, DEFAULT_STROKE),
    backgroundColor: colour(raw.backgroundColor, DEFAULT_FILL),
    strokeWidth: Math.max(0, Math.min(40, fin(raw.strokeWidth, 2))),
    strokeStyle: raw.strokeStyle === "dashed" || raw.strokeStyle === "dotted" ? raw.strokeStyle : "solid",
    opacity: Math.max(0, Math.min(100, fin(raw.opacity, 100))),
    roundness: raw.roundness && typeof raw.roundness === "object" ? raw.roundness : null,
    points: raw.points,
    startArrowhead: typeof raw.startArrowhead === "string" ? raw.startArrowhead : null,
    endArrowhead: raw.endArrowhead === undefined ? (raw.type === "arrow" ? "arrow" : null) : (typeof raw.endArrowhead === "string" ? raw.endArrowhead : null),
  };
  if (el.type === "text") {
    el.text = typeof raw.text === "string" ? raw.text : "";
    el.fontSize = Math.max(1, Math.min(400, fin(raw.fontSize, 20)));
    el.lineHeight = Math.max(0.5, Math.min(4, fin(raw.lineHeight, 1.25)));
    el.textAlign = raw.textAlign === "center" || raw.textAlign === "right" ? raw.textAlign : "left";
    el.fontFamily = fin(raw.fontFamily, 5);
    if (!el.text.trim()) return null;
  }
  return el;
}

function paintAttrs(el, { fill = true } = {}) {
  const parts = [
    `stroke="${esc(el.strokeColor)}"`,
    `stroke-width="${n(el.strokeWidth)}"`,
    `fill="${fill ? esc(el.backgroundColor === DEFAULT_FILL ? "none" : el.backgroundColor) : "none"}"`,
    'stroke-linecap="round"',
    'stroke-linejoin="round"',
  ];
  if (el.strokeStyle === "dashed") parts.push(`stroke-dasharray="${n(el.strokeWidth * 4)} ${n(el.strokeWidth * 3)}"`);
  if (el.strokeStyle === "dotted") parts.push(`stroke-dasharray="${n(el.strokeWidth)} ${n(el.strokeWidth * 2.5)}"`);
  return parts.join(" ");
}

function head(from, to, el) {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const len = Math.hypot(dx, dy);
  if (!len) return "";
  const size = Math.max(8, el.strokeWidth * 5);
  const a = Math.atan2(dy, dx);
  const spread = Math.PI / 7;
  const p1 = [to[0] - size * Math.cos(a - spread), to[1] - size * Math.sin(a - spread)];
  const p2 = [to[0] - size * Math.cos(a + spread), to[1] - size * Math.sin(a + spread)];
  return `<polyline points="${n(p1[0])},${n(p1[1])} ${n(to[0])},${n(to[1])} ${n(p2[0])},${n(p2[1])}" ${paintAttrs(el, { fill: false })}/>`;
}

function mark(el) {
  const { x, y } = el;
  const w = Math.abs(el.width);
  const h = Math.abs(el.height);
  if (el.type === "rectangle") {
    const r = el.roundness ? Math.min(w, h) * 0.25 : 0;
    return `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}"${r ? ` rx="${n(r)}"` : ""} ${paintAttrs(el)}/>`;
  }
  if (el.type === "ellipse") {
    return `<ellipse cx="${n(x + w / 2)}" cy="${n(y + h / 2)}" rx="${n(w / 2)}" ry="${n(h / 2)}" ${paintAttrs(el)}/>`;
  }
  if (el.type === "diamond") {
    const pts = [[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]];
    return `<polygon points="${pts.map((p) => `${n(p[0])},${n(p[1])}`).join(" ")}" ${paintAttrs(el)}/>`;
  }
  if (el.type === "line" || el.type === "freedraw") {
    const pts = pointsOf(el);
    if (!pts.length) return "";
    const closed = el.type === "line" && pts.length > 2 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1];
    return `<polyline points="${pts.map((p) => `${n(p[0])},${n(p[1])}`).join(" ")}" ${paintAttrs(el, { fill: closed })}/>`;
  }
  if (el.type === "arrow") {
    const pts = pointsOf(el);
    if (pts.length < 2) return "";
    const d = pts.map((p, i) => `${i ? "L" : "M"}${n(p[0])} ${n(p[1])}`).join(" ");
    let out = `<path d="${d}" ${paintAttrs(el, { fill: false })}/>`;
    if (el.endArrowhead) out += head(pts[pts.length - 2], pts[pts.length - 1], el);
    if (el.startArrowhead) out += head(pts[1], pts[0], el);
    return out;
  }
  if (el.type === "text") {
    const lines = textLines(el);
    const lh = el.fontSize * el.lineHeight;
    const anchor = el.textAlign === "center" ? "middle" : el.textAlign === "right" ? "end" : "start";
    const tx = el.textAlign === "center" ? x + w / 2 : el.textAlign === "right" ? x + w : x;
    const family = el.fontFamily === 3 ? "monospace" : "sans-serif";
    const spans = lines.map((line, i) => `<tspan x="${n(tx)}" y="${n(y + lh * i + el.fontSize)}">${esc(line)}</tspan>`).join("");
    return `<text font-size="${n(el.fontSize)}" font-family="${family}" text-anchor="${anchor}" fill="${esc(el.strokeColor)}">${spans}</text>`;
  }
  return "";
}

export function shapeSvg(elements, { background = null } = {}) {
  if (!Array.isArray(elements)) return null;
  const els = [];
  for (const raw of elements) {
    if (els.length >= SHAPE_SVG_MAX) break;
    const el = restore(raw);
    if (el) els.push(el);
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const body = [];
  for (const el of els) {
    const box = boxOf(el);
    const svg = box ? mark(el) : "";
    if (!svg) continue;
    minX = Math.min(minX, box[0]);
    minY = Math.min(minY, box[1]);
    maxX = Math.max(maxX, box[2]);
    maxY = Math.max(maxY, box[3]);
    const attrs = [];
    if (el.angle) attrs.push(`transform="rotate(${n((el.angle * 180) / Math.PI)} ${n((box[0] + box[2]) / 2)} ${n((box[1] + box[3]) / 2)})"`);
    if (el.opacity < 100) attrs.push(`opacity="${n(el.opacity / 100)}"`);
    body.push(attrs.length ? `<g ${attrs.join(" ")}>${svg}</g>` : svg);
  }
  if (!body.length) return null;
  const pad = PAD;
  const vx = minX - pad;
  const vy = minY - pad;
  const vw = Math.max(1, maxX - minX + pad * 2);
  const vh = Math.max(1, maxY - minY + pad * 2);
  const bg = background && background !== "transparent" && background !== "none" ? colour(background, "") : "";
  const bgRect = bg ? `<rect x="${n(vx)}" y="${n(vy)}" width="${n(vw)}" height="${n(vh)}" fill="${esc(bg)}"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n(vx)} ${n(vy)} ${n(vw)} ${n(vh)}" width="${n(vw)}" height="${n(vh)}">${bgRect}${body.join("")}</svg>`;
}
