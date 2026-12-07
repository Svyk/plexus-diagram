// Atlas canvas drawing (spec-plexus-atlas.md section 5). Everything is drawn in screen space (CSS px, the
// context carries the device pixel ratio), so text stays a fixed, readable size while the camera zooms. A frame
// reads nothing from Roam and nothing from layout: it gets the layout, the camera and the index's entries.
import { drawBoardPreview } from "./board-preview-canvas.js";
import {
  CAPTION_H, HEADER_H, LOD_FEW_PX, LOD_FEW_RECTS, LOD_FULL_PX, LOD_PLAIN_PX, LOD_TINT_PX, PAD, REGION_HEADER_H, THUMB_H, TILE_W,
  countsLine, dayLabel, displayName, visibleNodes,
} from "../model/atlas-layout.js";

export const COLOR_FALLBACK = Object.freeze({
  surface: "#ffffff",
  card: "#ffffff",
  border: "#d0d7de",
  strong: "#8b98a5",
  text: "#1f2937",
  muted: "#5f6b7c",
  accent: "hsl(175 80% 30%)",
  accentSoft: "hsl(175 70% 42% / 0.18)",
  danger: "#dc2626",
  chrome: "rgba(255, 255, 255, 0.96)",
  font: "system-ui, -apple-system, sans-serif",
});

const GROUP_FILL = "rgba(127, 140, 152, 0.07)";
const THUMB_FILL = "rgba(127, 140, 152, 0.08)";

// ---------------------------------------------------------------- text

const fitCache = new Map();
const FIT_CACHE_MAX = 4000;

// The longest prefix of `text` (with an ellipsis) that fits `max` px in the context's current font. Cached by
// font, width and text, so a pan that keeps tile sizes measures nothing.
export function fitLabel(ctx, text, max) {
  const full = String(text ?? "");
  if (!full || max <= 4) return { text: "", clipped: Boolean(full), width: 0 };
  const key = `${ctx.font}|${Math.floor(max)}|${full}`;
  const hit = fitCache.get(key);
  if (hit) return hit;
  let out;
  const fullW = ctx.measureText(full).width;
  if (fullW <= max) out = { text: full, clipped: false, width: fullW };
  else {
    let lo = 0;
    let hi = full.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (ctx.measureText(`${full.slice(0, mid)}…`).width <= max) lo = mid;
      else hi = mid - 1;
    }
    const text = lo ? `${full.slice(0, lo).trimEnd()}…` : "";
    out = { text, clipped: true, width: text ? ctx.measureText(text).width : 0 };
  }
  if (fitCache.size >= FIT_CACHE_MAX) fitCache.clear();
  fitCache.set(key, out);
  return out;
}

// ---------------------------------------------------------------- thumbnails

const fewCache = new WeakMap();
// The twelve largest rects of a mini, sections and cards alike, kept in their draw order.
export function fewRects(mini) {
  if (!mini?.rects || mini.rects.length <= LOD_FEW_RECTS) return mini;
  const hit = fewCache.get(mini);
  if (hit) return hit;
  const keep = new Set(mini.rects.map((r, i) => ({ i, a: (Number(r.w) || 0) * (Number(r.h) || 0) })).sort((a, b) => b.a - a.a || a.i - b.i).slice(0, LOD_FEW_RECTS).map((x) => x.i));
  const out = { ...mini, rects: mini.rects.filter((_, i) => keep.has(i)), edges: [] };
  fewCache.set(mini, out);
  return out;
}

const rr = (ctx, x, y, w, h, r) => {
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
};

const screenRect = (rect, cam) => ({ x: rect.x * cam.zoom + cam.tx, y: rect.y * cam.zoom + cam.ty, w: rect.w * cam.zoom, h: rect.h * cam.zoom });

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ---------------------------------------------------------------- containers

const HEADER_STYLE = {
  region: { weight: 700, size: 20, min: 12 },
  recent: { weight: 700, size: 20, min: 12 },
  year: { weight: 700, size: 15, min: 11 },
  month: { weight: 600, size: 13, min: 11 },
  namespace: { weight: 600, size: 13, min: 11 },
  page: { weight: 600, size: 13, min: 11 },
  board: { weight: 600, size: 12, min: 11 },
};

function drawContainer(ctx, n, s, rect, out) {
  const { colors } = s;
  const r = screenRect(rect, s.cam);
  if (r.w < 3 || r.h < 3) return;
  const role = n.role === "region" && n.id === "region:recent" ? "recent" : n.role;
  const radius = clamp(10 * s.cam.zoom, 2, 10);
  if (role === "year") {
    rr(ctx, r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, radius);
    ctx.lineWidth = 1;
    ctx.strokeStyle = colors.border;
    ctx.stroke();
  } else if (role === "month" || role === "namespace") {
    rr(ctx, r.x, r.y, r.w, r.h, radius);
    ctx.fillStyle = GROUP_FILL;
    ctx.fill();
  } else if (role === "page") {
    rr(ctx, r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, radius);
    ctx.fillStyle = colors.card;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = s.hoverId === n.id && s.hoverPart === "header" ? colors.accent : colors.border;
    ctx.stroke();
  } else if (role === "board") {
    rr(ctx, r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, radius);
    ctx.fillStyle = colors.accentSoft;
    ctx.save();
    ctx.globalAlpha = 0.55;
    ctx.fill();
    ctx.restore();
    ctx.lineWidth = 1;
    ctx.strokeStyle = colors.accent;
    ctx.save();
    ctx.globalAlpha = 0.45;
    ctx.stroke();
    ctx.restore();
  }
  drawHeader(ctx, n, s, r, role, out);
}

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// A container's name is drawn only where it covers no other name and no tile. Containers are drawn outer first, so the
// outer name wins (region, then year, then month, namespace or page, then board). A name left out names the container
// in the hover tip instead.
function drawHeader(ctx, n, s, r, role, out) {
  const style = HEADER_STYLE[role] || HEADER_STYLE.page;
  const head = (role === "region" || role === "recent" ? REGION_HEADER_H : HEADER_H) * s.cam.zoom;
  const font = Math.max(style.min, style.size * s.cam.zoom);
  let text = n.title || "";
  if (role === "board") text = s.nameOf(n.uid).text;
  if (!text) return;
  const full = n.fullTitle || text;
  const omit = () => { out.clipped.set(n.id, full); out.omitted.add(n.id); };
  if (r.w < 28 || r.h < 12) return omit();
  const pad = clamp(PAD * s.cam.zoom, 4, PAD);
  ctx.font = `${style.weight} ${font.toFixed(1)}px ${s.colors.font}`;
  const fit = fitLabel(ctx, text, r.w - 2 * pad);
  if (!fit.text) return omit();
  const cramped = head < font + 2;
  const cy = cramped ? r.y + font / 2 + 2 : r.y + head / 2 + 1;
  const plate = { x: r.x + pad - 3, y: cy - font / 2 - 2, w: fit.width + 6, h: font + 4 };
  if (plate.y + plate.h > r.y + r.h) return omit();
  for (const taken of out.labels) if (overlaps(plate, taken)) return omit();
  // The header band holds the name: tiles start below it. A name taller than its band can reach into the tiles.
  if (cramped) for (const t of out.tileRects) if (overlaps(plate, t)) return omit();
  out.labels.push(plate);
  if (fit.clipped || n.fullTitle) out.clipped.set(n.id, full);
  if (cramped && role !== "region" && role !== "recent") {
    // Far out the band is thinner than the name: a plate keeps it readable over the container's own fill.
    ctx.fillStyle = s.colors.chrome;
    ctx.fillRect(plate.x, plate.y, plate.w, plate.h);
  }
  ctx.fillStyle = role === "board" ? s.colors.muted : s.colors.text;
  ctx.textBaseline = "middle";
  ctx.fillText(fit.text, r.x + pad, cy);
  if (role === "page" && s.hoverId === n.id && s.hoverPart === "header") ctx.fillRect(r.x + pad, cy + font / 2, fit.width, 1);
}

// ---------------------------------------------------------------- tiles

function drawBadge(ctx, entry, box, colors) {
  const native = entry.kind === "roam" || entry.kind === "native" || entry.kind === "empty";
  const follow = Boolean(entry.follow);
  if (!native && !follow) return;
  let x = box.x + box.w - 6;
  const y = box.y + 5;
  const plate = (w) => {
    x -= w;
    ctx.fillStyle = colors.chrome;
    ctx.fillRect(x, y, w, 14);
    ctx.lineWidth = 1;
    ctx.strokeStyle = colors.border;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, 13);
  };
  if (follow) {
    plate(20);
    ctx.strokeStyle = colors.accent;
    ctx.strokeRect(x + 4.5, y + 4.5, 7, 5);
    ctx.strokeRect(x + 8.5, y + 4.5, 7, 5);
    x -= 3;
  }
  if (native) {
    plate(20);
    ctx.strokeStyle = colors.muted;
    ctx.save();
    ctx.setLineDash?.([2, 1.5]);
    ctx.strokeRect(x + 4.5, y + 3.5, 11, 7);
    ctx.restore();
  }
}

function drawTile(ctx, n, s, rect, out, { ghost = false } = {}) {
  const { colors, cam } = s;
  const entry = s.entryOf(n.uid);
  const r = ghost ? rect : screenRect(rect, cam);
  const sw = r.w;
  if (sw < 2) return;
  const zoom = sw / TILE_W;
  const focused = !ghost && (s.focusId === n.id || s.markId === n.id);
  const dimmed = !ghost && s.matches && !s.matches.has(n.uid);
  const dragged = !ghost && s.drag?.nodeId === n.id;
  ctx.save();
  if (dimmed) ctx.globalAlpha = 0.22;
  if (dragged) ctx.globalAlpha = 0.3;
  if (ghost) ctx.globalAlpha = 0.92;
  if (sw < LOD_TINT_PX) {
    ctx.fillStyle = entry?.mini && !entry.mini.empty ? colors.accentSoft : colors.border;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.restore();
    if (focused) ring(ctx, r, colors.accent, 2);
    return;
  }
  const plain = sw < LOD_PLAIN_PX;
  const hover = !ghost && s.hoverId === n.id;
  const radius = clamp(8 * zoom, 2, 8);
  if (plain) {
    ctx.fillStyle = colors.card;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.lineWidth = 1;
    ctx.strokeStyle = hover ? colors.accent : colors.border;
    ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
  } else {
    rr(ctx, r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, radius);
    ctx.fillStyle = colors.card;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = hover ? colors.accent : colors.border;
    ctx.stroke();
  }
  const inset = 6 * zoom;
  const bw = r.w - 2 * inset;
  const box = { x: r.x + inset, y: r.y + inset * 0.6, w: bw, h: bw * 0.6 };
  // When the caption band is thinner than the caption, the caption's height is kept at the foot of the tile first and
  // the thumbnail gets what is left; when too little is left, the caption goes, not the thumbnail.
  const cap = captionBand(r, zoom);
  if (cap.reserve) {
    const left = cap.top - 2 - box.y;
    if (left >= box.h * MIN_THUMB_SHARE) box.h = Math.min(box.h, left);
    else cap.show = false;
  }
  ctx.fillStyle = THUMB_FILL;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  const mini = entry?.mini;
  if (!ghost) out.thumbRects.push({ ...box });
  if (mini && !mini.empty && mini.rects?.length) {
    s.stats.thumbs += 1;
    drawBoardPreview(ctx, sw < LOD_FEW_PX ? fewRects(mini) : mini, box, s.theme, {
      plain,
      titles: sw >= LOD_FULL_PX,
      edges: sw >= LOD_FULL_PX,
      titleOf: (rect2) => rect2.title || (rect2.kind === "image" ? "Image" : ""),
    });
  } else if (mini?.empty && sw >= LOD_FEW_PX) {
    ctx.font = `500 11px ${colors.font}`;
    ctx.fillStyle = colors.muted;
    ctx.textBaseline = "middle";
    ctx.fillText("Empty", box.x + box.w / 2 - 16, box.y + box.h / 2);
  }
  if (entry && sw >= LOD_FEW_PX) drawBadge(ctx, entry, box, colors);
  if (cap.show) drawCaption(ctx, n, s, r, cap, zoom, entry, out);
  ctx.restore();
  if (focused) ring(ctx, r, colors.accent, 2);
}

function ring(ctx, r, color, width) {
  ctx.save();
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  rr(ctx, r.x - 3, r.y - 3, r.w + 6, r.h + 6, 6);
  ctx.stroke();
  ctx.restore();
}

// Where a tile's caption goes. `reserve`: the band under the thumbnail is thinner than the caption, so the caption takes
// the foot of the tile and the thumbnail shrinks to make room. No caption on a tile narrower than 72 px.
const MIN_CAPTION_TILE_PX = 72;
const MIN_THUMB_SHARE = 0.45;
function captionBand(r, zoom) {
  const font = clamp(13 * zoom, 9, 13);
  const lineH = CAPTION_H * zoom;
  if (lineH >= font + 4) return { show: true, reserve: false, font, lineH, top: r.y + THUMB_H * zoom, cy: r.y + THUMB_H * zoom + lineH / 2 };
  if (r.w < MIN_CAPTION_TILE_PX) return { show: false, reserve: false, font, lineH, top: r.y + r.h, cy: 0 };
  const h = font + 4;
  const top = r.y + r.h - h;
  return { show: true, reserve: true, font, lineH, top, cy: top + h / 2 };
}

function drawCaption(ctx, n, s, r, cap, zoom, entry, out) {
  const { colors } = s;
  const name = s.nameOf(n.uid);
  const prefix = entry?.day ? dayLabel(entry.day, { long: Boolean(n.recent) }) : "";
  const { font, lineH, cy } = cap;
  const capTop = r.y + THUMB_H * zoom;
  const pad = clamp(8 * zoom, 4, 8);
  out.captions.push({ x: r.x, y: cy - font / 2 - 2, w: r.w, h: font + 4 });
  let maxW = r.w - 2 * pad;
  ctx.textBaseline = "middle";
  // Counts sit at the right when there is room for them and a useful part of the name.
  const counts = r.w >= LOD_FEW_PX && lineH >= font + 4 && entry ? countsLine(entry) : "";
  if (counts) {
    ctx.font = `500 ${(font - 1.5).toFixed(1)}px ${colors.font}`;
    const cw = ctx.measureText(counts).width;
    if (cw + 60 <= maxW) {
      ctx.fillStyle = colors.muted;
      ctx.fillText(counts, r.x + r.w - pad - cw, cy);
      maxW -= cw + 8;
    }
  }
  let x = r.x + pad;
  let full = name.text;
  if (prefix) {
    ctx.font = `700 ${font.toFixed(1)}px ${colors.font}`;
    const p = fitLabel(ctx, prefix, maxW);
    ctx.fillStyle = colors.text;
    ctx.fillText(p.text, x, cy);
    const pw = ctx.measureText(`${p.text}  `).width;
    x += pw;
    maxW -= pw;
    full = `${prefix} · ${name.text}`;
  }
  ctx.font = `${name.dim ? 400 : 600} ${font.toFixed(1)}px ${colors.font}`;
  const fit = fitLabel(ctx, name.text, maxW);
  ctx.fillStyle = name.dim ? colors.muted : colors.text;
  if (fit.text) ctx.fillText(fit.text, x, cy);
  if (fit.clipped) out.clipped.set(n.id, full);
  if (n.via && lineH >= font + 4) {
    const pf = Math.max(9, font - 1.5);
    ctx.font = `500 ${pf.toFixed(1)}px ${colors.font}`;
    ctx.fillStyle = colors.muted;
    const via = `↳ ${s.nameOf(n.via).text}`;
    const vf = fitLabel(ctx, via, r.w - 2 * pad);
    if (vf.text) ctx.fillText(vf.text, r.x + pad, capTop + lineH + (14 * zoom) / 2 - 1);
    if (vf.clipped && !out.clipped.has(n.id)) out.clipped.set(n.id, `${full}\n${via}`);
  }
}

// ---------------------------------------------------------------- frame

// One frame. `s` carries: size {w,h}, dpr, cam {tx,ty,zoom}, layout, rectOf(node), entryOf(uid), nameOf(uid),
// theme (board preview theme), colors, focusId, markId, hoverId, hoverPart, matches (Set|null),
// drag ({ nodeId, ghost: {x,y,w,h}, target, ok, label, px, py } | null).
export function drawAtlas(ctx, s) {
  const t0 = s.now?.() ?? 0;
  const out = { clipped: new Map(), omitted: new Set(), visible: [], thumbs: 0, labels: [], tileRects: [], captions: [], thumbRects: [] };
  s.stats = out;
  const dpr = s.dpr || 1;
  ctx.setTransform?.(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, s.size.w, s.size.h);
  ctx.fillStyle = s.colors.surface;
  ctx.fillRect(0, 0, s.size.w, s.size.h);
  const { cam } = s;
  const view = { x: -cam.tx / cam.zoom, y: -cam.ty / cam.zoom, w: s.size.w / cam.zoom, h: s.size.h / cam.zoom };
  // During a slide the drawn rects differ from the layout's; widen the cull box so nothing pops.
  const margin = s.sliding ? Math.max(view.w, view.h) : 0;
  const nodes = s.layout ? visibleNodes(s.layout, { x: view.x - margin, y: view.y - margin, w: view.w + 2 * margin, h: view.h + 2 * margin }) : [];
  // Tile rects first: a container name is drawn only where it covers no tile.
  for (const n of nodes) if (n.type === "tile") out.tileRects.push(screenRect(s.rectOf ? s.rectOf(n) : n.rect, cam));
  for (const n of nodes) {
    const rect = s.rectOf ? s.rectOf(n) : n.rect;
    if (n.type === "container") drawContainer(ctx, n, s, rect, out);
    else {
      out.visible.push(n);
      drawTile(ctx, n, s, rect, out);
    }
  }
  const d = s.drag;
  if (d) {
    if (d.targetRect) {
      const r = screenRect(d.targetRect, cam);
      ring(ctx, r, d.ok ? s.colors.accent : s.colors.danger, 2.5);
    }
    const node = s.layout?.byId?.get(d.nodeId);
    if (node && d.ghost) drawTile(ctx, node, s, d.ghost, out, { ghost: true });
    if (d.label) drawPill(ctx, s, d.label, d.px + 14, d.py + 18, d.ok);
  }
  out.ms = (s.now?.() ?? 0) - t0;
  return out;
}

function drawPill(ctx, s, text, x, y, ok) {
  const { colors } = s;
  ctx.font = `600 12px ${colors.font}`;
  const fit = fitLabel(ctx, text, 360);
  const w = ctx.measureText(fit.text).width + 16;
  const px = Math.min(x, s.size.w - w - 6);
  const py = Math.min(y, s.size.h - 30);
  rr(ctx, px, py, w, 24, 12);
  ctx.fillStyle = colors.chrome;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = ok ? colors.accent : colors.danger;
  ctx.stroke();
  ctx.fillStyle = ok ? colors.text : colors.danger;
  ctx.textBaseline = "middle";
  ctx.fillText(fit.text, px + 8, py + 12);
}
