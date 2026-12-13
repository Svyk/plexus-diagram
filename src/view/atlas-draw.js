// Atlas canvas drawing (spec-plexus-atlas.md section 5). Everything is drawn in screen space (CSS px, the
// context carries the device pixel ratio), so text stays a fixed, readable size while the camera zooms. A frame
// reads nothing from Roam and nothing from layout: it gets the layout, the camera and the index's entries.
import { drawBoardPreview } from "./board-preview-canvas.js";
import {
  CAPTION_H, HEADER_H, LOD_FEW_PX, LOD_FEW_RECTS, LOD_FULL_PX, LOD_PLAIN_PX, LOD_TINT_PX,
  NEST_CHIP_PAD, NEST_FOOT_H, NEST_HEAD_H, NEST_SHEET_PX, PAD, REGION_HEADER_H, STACK_W, THUMB_H, TILE_W,
  countsLine, dayLabel, displayName, visibleNodes,
} from "../model/atlas-layout.js";
import { tagKey } from "../model/atlas-tags.js";

export const MAX_TILE_TAGS = 3;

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
// R6 N1-b: the key a tile's `+ N more` chip goes by in hover and press state (it has no board uid).
export const MORE_CHIP = "\u0000more";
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
  let cy = cramped ? r.y + font / 2 + 2 : r.y + head / 2 + 1;
  let plate = { x: r.x + pad - 3, y: cy - font / 2 - 2, w: fit.width + 6, h: font + 4 };
  const free = (p) => !out.labels.some((t) => overlaps(p, t)) && !out.tileRects.some((t) => overlaps(p, t));
  // The header band holds the name: tiles start below it. A name taller than its band can reach into the tiles; then
  // (R6 L1) a region's name sits just above the region, in the gap regions keep between them, when that strip is free,
  // so far out the top-level names (Recent, Daily notes, Pages) stay readable instead of dropping one by one.
  let above = false;
  if (cramped && !free(plate)) {
    if (role !== "region" && role !== "recent") return omit();
    const up = { ...plate, y: r.y - plate.h - 1 };
    if (!free(up)) return omit();
    plate = up;
    cy = up.y + up.h / 2;
    above = true;
  }
  if (plate.y + plate.h > r.y + r.h && !above) return omit();
  for (const taken of out.labels) if (overlaps(plate, taken)) return omit();
  out.labels.push(plate);
  if (fit.clipped || full !== text) out.clipped.set(n.id, full);
  if (cramped && !above && role !== "region" && role !== "recent") {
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

// R10 X1: a roam-plexus drawing: its cover (or a plain thumbnail band until it arrives), its name, its page at the right.
function drawDrawingTile(ctx, n, s, rect, out) {
  const { colors, cam } = s;
  const r = screenRect(rect, cam);
  const sw = r.w;
  if (sw < 2) return;
  const zoom = sw / TILE_W;
  const focused = s.focusId === n.id;
  const dimmed = Boolean(s.drawMatches) && !s.drawMatches.has(n.uid);
  const hover = s.hoverId === n.id;
  ctx.save();
  if (dimmed) ctx.globalAlpha = 0.22;
  if (sw < LOD_TINT_PX) {
    ctx.fillStyle = colors.border;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.restore();
    if (focused) ring(ctx, r, colors.accent, 2);
    return;
  }
  const plain = sw < LOD_PLAIN_PX;
  if (plain) {
    ctx.fillStyle = colors.card;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.lineWidth = 1;
    ctx.strokeStyle = hover ? colors.accent : colors.border;
    ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
  } else {
    rr(ctx, r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, clamp(8 * zoom, 2, 8));
    ctx.fillStyle = colors.card;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = hover ? colors.accent : colors.border;
    ctx.stroke();
  }
  const inset = 6 * zoom;
  const bw = r.w - 2 * inset;
  const box = { x: r.x + inset, y: r.y + inset * 0.6, w: bw, h: bw * 0.6 };
  const cap = captionBand(r, zoom);
  if (cap.reserve) {
    const left = cap.top - 2 - box.y;
    if (left >= box.h * MIN_THUMB_SHARE) box.h = Math.min(box.h, left);
    else cap.show = false;
  }
  ctx.fillStyle = THUMB_FILL;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  out.thumbRects.push({ ...box });
  let img = null;
  try { img = s.drawingCover ? s.drawingCover(n) : null; } catch { img = null; }
  const iw = Number(img?.naturalWidth || img?.width) || 0;
  const ih = Number(img?.naturalHeight || img?.height) || 0;
  if (img && iw > 0 && ih > 0) {
    const k = Math.min(box.w / iw, box.h / ih);
    const w = iw * k;
    const h = ih * k;
    try {
      ctx.drawImage(img, box.x + (box.w - w) / 2, box.y + (box.h - h) / 2, w, h);
      out.thumbs += 1;
    } catch { /* image */ }
  }
  if (cap.show) {
    const { font, lineH, cy } = cap;
    const pad = clamp(8 * zoom, 4, 8);
    out.captions.push({ x: r.x, y: cy - font / 2 - 2, w: r.w, h: font + 4 });
    out.named.add(n.id);
    let maxW = r.w - 2 * pad;
    ctx.textBaseline = "middle";
    const label = r.w >= LOD_FEW_PX && lineH >= font + 4 ? String(n.label || "") : "";
    if (label) {
      ctx.font = `500 ${(font - 1.5).toFixed(1)}px ${colors.font}`;
      const room = Math.min(maxW * 0.45, maxW - 60);
      const lf = room > 20 ? fitLabel(ctx, label, room) : { text: "" };
      if (lf.text) {
        ctx.fillStyle = colors.muted;
        ctx.fillText(lf.text, r.x + r.w - pad - lf.width, cy);
        maxW -= lf.width + 8;
      }
    }
    ctx.font = `600 ${font.toFixed(1)}px ${colors.font}`;
    const fit = fitLabel(ctx, n.title || "", maxW);
    ctx.fillStyle = colors.text;
    if (fit.text) ctx.fillText(fit.text, r.x + pad, cy);
    if (fit.clipped || label) out.clipped.set(n.id, label ? `${n.title} · ${label}` : n.title);
  }
  ctx.restore();
  if (focused) ring(ctx, r, colors.accent, 2);
}

// HEP-16: compact tag/attribute pills along the bottom of a tile's body (up to 3 pills + `+N`).
function drawTagPills(ctx, tags, box, colors, zoom, activeTagKey = "") {
  if (!Array.isArray(tags) || !tags.length || box.w < 90 || box.h < 28) return;
  const font = clamp(10 * zoom, 8.5, 11);
  const pillH = clamp(16 * zoom, 13, 18);
  const padX = clamp(5 * zoom, 4, 6);
  const gap = clamp(4 * zoom, 3, 5);
  const y = box.y + box.h - pillH - Math.max(3, 4 * zoom);
  const maxX = box.x + box.w - Math.max(4, 5 * zoom);
  let x = box.x + Math.max(4, 5 * zoom);
  ctx.save();
  ctx.font = `500 ${font.toFixed(1)}px ${colors.font}`;
  ctx.textBaseline = "middle";
  const maxPillW = Math.max(44, Math.min(110 * zoom, (box.w - 16) * 0.62));
  let drawn = 0;
  const cap = Math.min(MAX_TILE_TAGS, tags.length);
  for (let i = 0; i < cap; i += 1) {
    const label = String(tags[i] || "");
    if (!label) continue;
    const remAfter = tags.length - (i + 1);
    const reserve = remAfter > 0 ? 28 : 0;
    const avail = maxX - x - reserve;
    if (avail < 28) break;
    const fit = fitLabel(ctx, label, Math.min(maxPillW, avail - 2 * padX));
    if (!fit.text) break;
    const w = fit.width + 2 * padX;
    const lit = Boolean(activeTagKey) && tagKey(label) === activeTagKey;
    rr(ctx, x, y, w, pillH, pillH / 2);
    ctx.fillStyle = lit ? colors.accentSoft : colors.chrome;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = lit ? colors.accent : colors.border;
    ctx.stroke();
    ctx.fillStyle = lit || label.startsWith("#") ? colors.accent : colors.text;
    ctx.fillText(fit.text, x + padX, y + pillH / 2);
    x += w + gap;
    drawn += 1;
  }
  const hidden = tags.length - drawn;
  if (hidden > 0 && maxX - x >= 22) {
    const more = `+${hidden}`;
    const mw = ctx.measureText(more).width + 2 * padX;
    if (x + mw <= maxX + 1) {
      rr(ctx, x, y, mw, pillH, pillH / 2);
      ctx.fillStyle = colors.chrome;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = colors.border;
      ctx.stroke();
      ctx.fillStyle = colors.muted;
      ctx.fillText(more, x + padX, y + pillH / 2);
    }
  }
  ctx.restore();
}

// Gap #4: quick-action button geometry on an active-page tile, shared by canvas draw and pointer hit testing.
export function activeTileActions(n, r, { compassAvailable = false } = {}) {
  if (!n || n.role !== "active" || !r || r.w < LOD_FEW_PX || r.h < 64) return [];
  const zoom = clamp(r.w / Math.max(1, n.rect?.w || TILE_W), 0.5, 1.4);
  const pad = clamp(10 * zoom, 6, 12);
  const btnH = clamp(20 * zoom, 16, 22);
  const gap = clamp(5 * zoom, 4, 6);
  const y = r.y + r.h - pad - btnH;
  const specs = [];
  if (compassAvailable) specs.push({ id: "compass", label: "Compass", w: Math.round(62 * zoom) });
  specs.push(n.hasBoard ? { id: "board", label: "Board", w: Math.round(48 * zoom) } : { id: "new-board", label: "+ Board", w: Math.round(58 * zoom) });
  let x = r.x + r.w - pad;
  const out = [];
  for (let i = specs.length - 1; i >= 0; i -= 1) {
    const sp = specs[i];
    x -= sp.w;
    if (x < r.x + pad) break;
    out.unshift({ id: sp.id, label: sp.label, rect: { x, y, w: sp.w, h: btnH } });
    x -= gap;
  }
  return out;
}

// Gap #4: a proportionally sized active-page tile (title, fragment count & recency, board badge, quick action buttons).
function drawActiveTile(ctx, n, s, rect, out) {
  const { colors, cam } = s;
  const r = screenRect(rect, cam);
  const sw = r.w;
  if (sw < 2) return;
  const zoom = sw / Math.max(1, n.rect?.w || TILE_W);
  const focused = s.focusId === n.id;
  const dimmed = Boolean(s.activeMatches) && !s.activeMatches.has(n.pageUid);
  const hover = s.hoverId === n.id;
  const weight = clamp(Number(n.weight) || 0.5, 0, 1);
  ctx.save();
  if (dimmed) ctx.globalAlpha = 0.22;
  if (sw < LOD_TINT_PX) {
    ctx.fillStyle = n.hasBoard ? colors.accentSoft : colors.border;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.restore();
    if (focused) ring(ctx, r, colors.accent, 2);
    return;
  }
  const plain = sw < LOD_PLAIN_PX;
  const radius = clamp(8 * zoom, 2, 10);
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
  // Subtle left heat rail proportional to activity weight.
  const railW = clamp((2.5 + weight * 2.5) * zoom, 2, 5);
  ctx.save();
  if (!plain) {
    rr(ctx, r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, radius);
    ctx.clip();
  }
  ctx.fillStyle = n.hasBoard ? colors.accent : colors.strong;
  ctx.globalAlpha = (ctx.globalAlpha ?? 1) * (0.35 + weight * 0.55);
  ctx.fillRect(r.x, r.y, railW, r.h);
  ctx.restore();

  const pad = clamp(10 * zoom, 5, 12);
  const left = r.x + pad + railW;
  let right = r.x + r.w - pad;
  if (sw >= 72) {
    const titleFont = clamp((13 + weight * 2.5) * zoom, 9.5, 16);
    const metaFont = clamp(11 * zoom, 8.5, 11.5);
    const titleY = r.y + pad + titleFont * 0.6;
    ctx.textBaseline = "middle";
    // Board count badge in top-right if the page already has Plexus boards.
    if (n.boardCount > 0 && sw >= LOD_FEW_PX) {
      const bText = `${n.boardCount} ${n.boardCount === 1 ? "board" : "boards"}`;
      ctx.font = `600 ${Math.max(9, metaFont - 0.5).toFixed(1)}px ${colors.font}`;
      const bw = ctx.measureText(bText).width + 10;
      const bh = Math.max(15, metaFont + 5);
      if (right - left > bw + 44) {
        const bx = right - bw;
        rr(ctx, bx, titleY - bh / 2, bw, bh, bh / 2);
        ctx.fillStyle = colors.accentSoft;
        ctx.fill();
        ctx.fillStyle = colors.accent;
        ctx.fillText(bText, bx + 5, titleY);
        right = bx - 6;
      }
    }
    ctx.font = `700 ${titleFont.toFixed(1)}px ${colors.font}`;
    const fit = fitLabel(ctx, n.pageTitle || n.title || "", Math.max(0, right - left));
    ctx.fillStyle = colors.text;
    if (fit.text) {
      ctx.fillText(fit.text, left, titleY);
      out.named.add(n.id);
    }
    out.captions.push({ x: r.x, y: titleY - titleFont / 2 - 2, w: r.w, h: titleFont + 4 });
    const tipTitle = n.meta ? `${n.pageTitle || n.title}\n${n.meta}` : (n.pageTitle || n.title || "");
    if (fit.clipped) out.clipped.set(n.id, tipTitle);

    const metaY = titleY + titleFont * 0.85 + Math.max(4, 5 * zoom);
    if (n.meta && metaY + metaFont / 2 < r.y + r.h - 4) {
      ctx.font = `500 ${metaFont.toFixed(1)}px ${colors.font}`;
      ctx.fillStyle = colors.muted;
      const mf = fitLabel(ctx, n.meta, r.x + r.w - pad - left);
      if (mf.text) ctx.fillText(mf.text, left, metaY);
    }

    // Quick-action buttons at bottom-right.
    const actions = activeTileActions(n, r, { compassAvailable: Boolean(s.compassAvailable) });
    if (actions.length) {
      const btnFont = clamp(10.5 * zoom, 8.5, 11);
      ctx.font = `600 ${btnFont.toFixed(1)}px ${colors.font}`;
      for (const act of actions) {
        const ar = act.rect;
        const lit = hover && s.hoverActiveAct === act.id;
        rr(ctx, ar.x + 0.5, ar.y + 0.5, ar.w - 1, ar.h - 1, clamp(5 * zoom, 3, 6));
        ctx.fillStyle = lit ? colors.accentSoft : colors.surface;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = lit ? colors.accent : colors.border;
        ctx.stroke();
        ctx.fillStyle = lit || act.id === "board" ? colors.accent : colors.text;
        const tw = ctx.measureText(act.label).width;
        ctx.fillText(act.label, ar.x + Math.max(4, (ar.w - tw) / 2), ar.y + ar.h / 2);
      }
    }
  }
  ctx.restore();
  if (focused) ring(ctx, r, colors.accent, 2);
}

function drawTile(ctx, n, s, rect, out, { ghost = false } = {}) {
  if (n.role === "drawing") {
    if (!ghost) drawDrawingTile(ctx, n, s, rect, out);
    return;
  }
  if (n.role === "active") {
    if (!ghost) drawActiveTile(ctx, n, s, rect, out);
    return;
  }
  if (n.nested) {
    drawNestedBoard(ctx, n, s, rect, out, { ghost });
    return;
  }
  const { colors, cam } = s;
  const entry = s.entryOf(n.uid);
  const r = ghost ? rect : screenRect(rect, cam);
  const sw = r.w;
  if (sw < 2) return;
  const zoom = sw / TILE_W;
  const focused = !ghost && s.focusId === n.id;
  const marked = !ghost && !focused && s.markId === n.id;
  const highlighted = !ghost && Boolean(s.highlightUid && s.highlightUid === n.uid);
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
    if (highlighted) ring(ctx, r, colors.accent, 2.5);
    else if (focused) ring(ctx, r, colors.accent, 2);
    else if (marked) cameFrom(ctx, r, colors);
    return;
  }
  const plain = sw < LOD_PLAIN_PX;
  const hover = !ghost && (s.hoverId === n.id || highlighted);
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
  } else if ((mini?.empty || entry?.gone) && sw >= LOD_FEW_PX) {
    // R6 N1-e: an honest body. A board with no items says so; a board whose block is gone says that.
    ctx.font = `500 11px ${colors.font}`;
    ctx.fillStyle = colors.muted;
    ctx.textBaseline = "middle";
    const fit = fitLabel(ctx, entry?.gone ? EMPTY_GONE_TEXT : EMPTY_BOARD_TEXT, box.w - 12);
    if (fit.text) ctx.fillText(fit.text, box.x + (box.w - fit.width) / 2, box.y + box.h / 2);
    out.bodyNotes = (out.bodyNotes || 0) + 1;
  }
  if (entry && sw >= LOD_FEW_PX) drawBadge(ctx, entry, box, colors);
  if (entry?.tags?.length && sw >= LOD_FEW_PX) drawTagPills(ctx, entry.tags, box, colors, zoom, s.activeTagKey);
  if (cap.show) drawCaption(ctx, n, s, r, cap, zoom, entry, out);
  ctx.restore();
  if (highlighted) ring(ctx, r, colors.accent, 2.5);
  else if (focused) ring(ctx, r, colors.accent, 2);
  else if (marked) cameFrom(ctx, r, colors);
}

// A crisp 4-pane whiteboard icon, stroked inside (x, y, size, size).
function boardGlyph(ctx, x, y, size, color) {
  const s = Math.max(4, size);
  const g = Math.max(1, s * 0.14);
  const cell = (s - g) / 2;
  ctx.save();
  ctx.fillStyle = color;
  ctx.fillRect(x, y, cell, cell);
  ctx.fillRect(x + cell + g, y, cell, cell);
  ctx.fillRect(x, y + cell + g, cell, cell);
  ctx.globalAlpha = (ctx.globalAlpha ?? 1) * 0.55;
  ctx.fillRect(x + cell + g, y + cell + g, cell, cell);
  ctx.restore();
}

// R6 N1-b: whether a nested board's chips are drawn at this zoom (the same test drawNestedBoard makes). Where they are
// not (the silhouette), a press over a chip's zone is a press on the tile: no zone that cannot be seen.
export function nestChipsDrawn(n, zoom) {
  const sw = (n?.rect?.w || 0) * zoom;
  if (sw < LOD_TINT_PX || sw < 72) return false;
  const headH = NEST_HEAD_H * zoom;
  const fullHeadH = Math.max(headH, clamp(13 * zoom, 9, 13) + 6);
  return fullHeadH + 1 < (NEST_HEAD_H + NEST_CHIP_PAD) * zoom;
}

// A board that holds child boards: solid card with a bottom-right stacked-sheet depth cue (1 outline for children,
// 2 for grandchildren+), a left accent rail, title row (board icon, bold name, child count) and direct child chips.
function drawNestedBoard(ctx, n, s, rect, out, { ghost = false } = {}) {
  const { colors, cam } = s;
  const entry = s.entryOf(n.uid);
  const r = ghost ? rect : screenRect(rect, cam);
  const sw = r.w;
  if (sw < 2) return;
  const zoom = sw / Math.max(1, n.rect.w);
  const focused = !ghost && s.focusId === n.id;
  const marked = !ghost && !focused && s.markId === n.id;
  const highlighted = !ghost && Boolean(s.highlightUid && s.highlightUid === n.uid);
  const selfMatch = Boolean(s.matches && s.matches.has(n.uid));
  const subMatch = Boolean(s.matches && (s.hits?.get(n.id) || 0) > 0);
  const dimmed = !ghost && Boolean(s.matches) && !selfMatch && !subMatch;
  const dragged = !ghost && s.drag?.nodeId === n.id && !s.drag?.chipUid;
  const sheets = Math.max(1, Math.min(2, Number(n.depthCue) || 1));
  const sheet = Math.max(1.5, NEST_SHEET_PX * Math.min(1, zoom));
  const f = { x: r.x, y: r.y, w: Math.max(2, r.w - sheets * sheet), h: Math.max(2, r.h - sheets * sheet) };

  ctx.save();
  if (dimmed) ctx.globalAlpha = 0.22;
  if (dragged) ctx.globalAlpha = 0.3;
  if (ghost) ctx.globalAlpha = 0.92;

  if (sw < LOD_TINT_PX) {
    // Stacked silhouette that still reads as a nested board at distant map zoom.
    for (let k = sheets; k >= 1; k -= 1) {
      ctx.fillStyle = colors.border;
      ctx.fillRect(f.x + k * sheet, f.y + k * sheet, f.w, f.h);
    }
    ctx.fillStyle = colors.card;
    ctx.fillRect(f.x, f.y, f.w, f.h);
    ctx.fillStyle = colors.accentSoft;
    ctx.fillRect(f.x, f.y, f.w, f.h);
    ctx.fillStyle = colors.accent;
    ctx.fillRect(f.x, f.y, Math.max(2, f.w * 0.14), f.h);
    ctx.restore();
    if (highlighted) ring(ctx, r, colors.accent, 2.5);
    else if (focused) ring(ctx, r, colors.accent, 2);
    else if (marked) cameFrom(ctx, r, colors);
    return;
  }

  const plain = sw < LOD_PLAIN_PX;
  const hoverCard = !ghost && ((s.hoverId === n.id && s.hoverPart !== "chip") || highlighted || (s.press?.id === n.id && !s.press.chip));
  const radius = clamp(8 * zoom, 2, 8);
  const drawSheet = (x, y, edge, isFront) => {
    if (plain) {
      ctx.fillStyle = colors.card;
      ctx.fillRect(x, y, f.w, f.h);
      ctx.lineWidth = 1;
      ctx.strokeStyle = edge;
      ctx.strokeRect(x + 0.5, y + 0.5, f.w - 1, f.h - 1);
    } else {
      rr(ctx, x + 0.5, y + 0.5, f.w - 1, f.h - 1, radius);
      ctx.fillStyle = colors.card;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = edge;
      ctx.stroke();
    }
    if (isFront) {
      // Quiet 3px left accent rail distinguishing nested board cards from page stacks and leaf tiles.
      const railW = clamp(3 * zoom, 2, 3);
      ctx.save();
      if (!plain) {
        rr(ctx, x + 0.5, y + 0.5, f.w - 1, f.h - 1, radius);
        ctx.clip();
      }
      ctx.fillStyle = colors.accent;
      ctx.globalAlpha = (ctx.globalAlpha ?? 1) * (hoverCard ? 1 : 0.72);
      ctx.fillRect(x, y, railW, f.h);
      ctx.restore();
    }
  };
  for (let k = sheets; k >= 1; k -= 1) drawSheet(f.x + k * sheet, f.y + k * sheet, colors.border, false);
  drawSheet(f.x, f.y, hoverCard ? colors.accent : colors.border, true);

  const headH = NEST_HEAD_H * zoom;
  const footH = NEST_FOOT_H * zoom;
  const font = clamp(13 * zoom, 9, 13);
  const fullHeadH = Math.max(headH, font + 6);
  const chipTop = (NEST_HEAD_H + NEST_CHIP_PAD) * zoom;
  const silhouette = sw < 72 || fullHeadH + 1 >= chipTop;
  const effHeadH = silhouette ? headH : fullHeadH;
  const bodyBox = { x: f.x + 6 * zoom, y: f.y + effHeadH, w: Math.max(0, f.w - 12 * zoom), h: Math.max(0, f.h - effHeadH - footH) };
  if (!ghost) out.thumbRects.push({ ...bodyBox });

  if (silhouette) {
    // At map zoom where the header cannot fit cleanly above the first chip row: draw subtle chip bars.
    const count = Math.min(3, (n.chips || []).length);
    const padX = Math.max(4, 7 * zoom);
    const titleY = f.y + Math.max(3, headH * 0.35);
    const titleH = Math.max(2, headH * 0.3);
    const barsTop = Math.max(bodyBox.y, titleY + titleH + 2);
    const availH = Math.max(0, f.y + f.h - 3 - barsTop);
    const barH = Math.max(2, Math.min(5, availH / Math.max(1, count * 1.7)));
    const gap = Math.max(2, barH * 0.65);
    ctx.fillStyle = THUMB_FILL;
    ctx.fillRect(f.x + padX, titleY, (f.w - 2 * padX) * 0.65, titleH);
    ctx.fillStyle = colors.border;
    for (let i = 0; i < count; i += 1) {
      const by = barsTop + i * (barH + gap);
      if (by + barH <= f.y + f.h - 3) ctx.fillRect(f.x + padX, by, f.w - 2 * padX, barH);
    }
    ctx.restore();
    if (highlighted) ring(ctx, r, colors.accent, 2.5);
    else if (focused) ring(ctx, r, colors.accent, 2);
    else if (marked) cameFrom(ctx, r, colors);
    return;
  }

  // Title row: board glyph + bold board name + child board count pill (or search match badge).
  const pad = clamp(9 * zoom, 5, 10);
  const cy = f.y + effHeadH / 2;
  const glyphSz = clamp(12 * zoom, 8, 12);
  const gx = f.x + pad + 2;
  boardGlyph(ctx, gx, cy - glyphSz / 2, glyphSz, colors.accent);

  const matchCount = s.hits?.get(n.id);
  let rightEdge = f.x + f.w - pad;
  if (matchCount) {
    badge(ctx, s, String(matchCount), rightEdge, cy);
    ctx.font = `700 11px ${colors.font}`;
    rightEdge -= ctx.measureText(String(matchCount)).width + 16;
  } else if (sw >= LOD_FEW_PX) {
    const countLabel = String(n.subBoardCount || 0);
    const cf = Math.max(9, font - 2);
    ctx.font = `600 ${cf.toFixed(1)}px ${colors.font}`;
    const cw = Math.max(18, ctx.measureText(countLabel).width + 10);
    const ch = Math.max(14, cf + 5);
    const cx = rightEdge - cw;
    rr(ctx, cx, cy - ch / 2, cw, ch, ch / 2);
    ctx.fillStyle = colors.accentSoft;
    ctx.fill();
    ctx.fillStyle = colors.accent;
    ctx.textBaseline = "middle";
    ctx.fillText(countLabel, cx + (cw - ctx.measureText(countLabel).width) / 2, cy);
    rightEdge = cx - 6;
  }

  const name = s.nameOf(n.uid);
  const tx = gx + glyphSz + 6;
  ctx.font = `${name.dim ? 400 : 700} ${font.toFixed(1)}px ${colors.font}`;
  ctx.textBaseline = "middle";
  const fit = fitLabel(ctx, name.text, Math.max(0, rightEdge - tx));
  ctx.fillStyle = name.dim ? colors.muted : colors.text;
  if (fit.text) ctx.fillText(fit.text, tx, cy);
  if (!ghost) {
    out.captions.push({ x: f.x, y: cy - font / 2 - 2, w: f.w, h: font + 4 });
    if (fit.text) out.named.add(n.id);
    if (fit.clipped) out.clipped.set(n.id, name.text);
  }

  // Subtle divider below header.
  ctx.beginPath();
  ctx.moveTo(f.x + pad, f.y + effHeadH + 0.5);
  ctx.lineTo(f.x + f.w - pad, f.y + effHeadH + 0.5);
  ctx.lineWidth = 1;
  ctx.strokeStyle = colors.border;
  ctx.save();
  ctx.globalAlpha = (ctx.globalAlpha ?? 1) * 0.55;
  ctx.stroke();
  ctx.restore();

  // Direct child board chips.
  const dx = rect.x - n.rect.x;
  const dy = rect.y - n.rect.y;
  const chipFont = clamp(11.5 * zoom, 8.5, 11.5);
  const chipR = clamp(5 * zoom, 2, 5);
  // R6 N1-b: when chips overflow, the row that holds `+ N more` fades softly so the cut reads as intended.
  const moreChip = (n.chips || []).find((c) => c.more);
  const fadeRow = moreChip ? moreChip.rect.y : null;
  for (const c of n.chips || []) {
    const cr = ghost
      ? { x: r.x + (c.rect.x - n.rect.x) * zoom, y: r.y + (c.rect.y - n.rect.y) * zoom, w: c.rect.w * zoom, h: c.rect.h * zoom }
      : screenRect({ x: c.rect.x + dx, y: c.rect.y + dy, w: c.rect.w, h: c.rect.h }, cam);
    if (cr.w < 4 || cr.h < 4) continue;
    const isMore = Boolean(c.more);
    const chipKey = isMore ? MORE_CHIP : c.uid;
    const chipPressed = !ghost && s.press?.id === n.id && s.press.chip === chipKey;
    const chipHover = !ghost && s.hoverId === n.id && s.hoverPart === "chip" && (isMore ? s.hoverChipUid === MORE_CHIP : s.hoverChipUid === c.uid);
    const chipMatched = !ghost && !isMore && (Boolean(s.matches?.has(c.uid)) || Boolean(s.chipHits?.has(c.uid)));
    const chipDragged = !ghost && !isMore && s.drag?.chipUid === c.uid;

    ctx.save();
    if (chipDragged) ctx.globalAlpha = (ctx.globalAlpha ?? 1) * 0.35;
    else if (!isMore && fadeRow != null && c.rect.y === fadeRow && !chipHover && !chipPressed && !chipMatched) ctx.globalAlpha = (ctx.globalAlpha ?? 1) * 0.55;
    const lit = chipHover || chipMatched || chipPressed;
    if (plain) {
      ctx.fillStyle = lit ? colors.accentSoft : THUMB_FILL;
      ctx.fillRect(cr.x, cr.y, cr.w, cr.h);
      ctx.lineWidth = chipPressed ? 2 : 1;
      ctx.strokeStyle = lit ? colors.accent : colors.border;
      ctx.strokeRect(cr.x + 0.5, cr.y + 0.5, cr.w - 1, cr.h - 1);
    } else {
      rr(ctx, cr.x + 0.5, cr.y + 0.5, cr.w - 1, cr.h - 1, chipR);
      ctx.fillStyle = lit ? colors.accentSoft : THUMB_FILL;
      ctx.fill();
      if (chipPressed) ctx.fill();
      ctx.lineWidth = chipPressed ? 2 : 1;
      ctx.strokeStyle = lit ? colors.accent : colors.border;
      ctx.stroke();
    }

    const cPad = clamp(6 * zoom, 3, 6);
    const cCy = cr.y + cr.h / 2;
    ctx.textBaseline = "middle";

    if (isMore) {
      ctx.font = `600 ${chipFont.toFixed(1)}px ${colors.font}`;
      ctx.fillStyle = chipHover || chipPressed ? colors.accent : colors.muted;
      const mf = fitLabel(ctx, `+ ${c.moreCount} more`, cr.w - 2 * cPad);
      if (mf.text) ctx.fillText(mf.text, cr.x + cPad, cCy);
      ctx.restore();
      continue;
    }

    let cLeft = cr.x + cPad;
    if (cr.h >= 13) {
      const cg = clamp(9 * zoom, 6, 9);
      boardGlyph(ctx, cLeft, cCy - cg / 2, cg, chipHover || chipMatched ? colors.accent : colors.muted);
      cLeft += cg + 5;
    }
    let cRight = cr.x + cr.w - cPad;
    if (c.subCount > 0 && cr.w >= 54) {
      const subText = `▸ ${c.subCount}`;
      ctx.font = `600 ${Math.max(8.5, chipFont - 1).toFixed(1)}px ${colors.font}`;
      const subW = ctx.measureText(subText).width;
      if (cRight - cLeft > subW + 24) {
        ctx.fillStyle = chipHover || chipMatched ? colors.accent : colors.muted;
        ctx.fillText(subText, cRight - subW, cCy);
        cRight -= subW + 5;
      }
    }
    const cName = s.nameOf(c.uid);
    ctx.font = `${cName.dim ? 400 : 500} ${chipFont.toFixed(1)}px ${colors.font}`;
    const cf = fitLabel(ctx, cName.text, Math.max(0, cRight - cLeft));
    ctx.fillStyle = cName.dim ? colors.muted : colors.text;
    if (cf.text) ctx.fillText(cf.text, cLeft, cCy);
    if (!ghost && cf.clipped) out.clipped.set(`chip:${c.uid}`, c.subCount > 0 ? `${cName.text} (▸ ${c.subCount})` : cName.text);
    ctx.restore();
  }

  // Footer counts line (cards + nested boards) and optional compact tag pills when there is room.
  if (sw >= LOD_FEW_PX && footH >= 12) {
    const parts = [];
    if (Number.isFinite(entry?.cards) && entry.cards > 0) parts.push(`${entry.cards} ${entry.cards === 1 ? "card" : "cards"}`);
    const direct = n.subBoardCount || 0;
    const total = n.totalSubBoards || direct;
    parts.push(total > direct ? `${direct} ${direct === 1 ? "board" : "boards"} (${total} total)` : `${direct} ${direct === 1 ? "board" : "boards"}`);
    const footText = parts.join(" · ");
    ctx.font = `500 ${Math.max(9, font - 2).toFixed(1)}px ${colors.font}`;
    ctx.fillStyle = colors.muted;
    ctx.textBaseline = "middle";
    const ff = fitLabel(ctx, footText, f.w - 2 * pad);
    if (ff.text) ctx.fillText(ff.text, f.x + pad, f.y + f.h - footH / 2);
  }
  if (entry?.tags?.length && sw >= LOD_FEW_PX && bodyBox.h >= 34) {
    drawTagPills(ctx, entry.tags, { x: f.x + 4, y: f.y + effHeadH, w: f.w - 8, h: Math.max(28, f.h - effHeadH - footH) }, colors, zoom, s.activeTagKey);
  }

  ctx.restore();
  if (highlighted) ring(ctx, r, colors.accent, 2.5);
  else if (focused) ring(ctx, r, colors.accent, 2);
  else if (marked) cameFrom(ctx, r, colors);
}

// R6 L1: the board you came from (markId). Not a ring, which is the selection: a short accent bar centred just inside
// the top edge, like a tab marker. It answers "where was I" without looking selected, and paints nothing outside.
export const CAME_FROM = Object.freeze({ maxW: 44, minW: 8, share: 0.24, h: 3 });
function cameFrom(ctx, r, colors) {
  if (r.w < 6 || r.h < 4) return;
  const w = clamp(r.w * CAME_FROM.share, CAME_FROM.minW, Math.min(CAME_FROM.maxW, r.w - 2));
  const h = Math.min(CAME_FROM.h, Math.max(2, r.h / 4));
  ctx.save();
  ctx.fillStyle = colors.accent;
  rr(ctx, r.x + (r.w - w) / 2, r.y + 1, w, h, h / 2);
  ctx.fill();
  ctx.restore();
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
export const EMPTY_BOARD_TEXT = "Empty board";
export const EMPTY_GONE_TEXT = "Its block is gone";
const FAR_NAME_FONT = 11;
const FAR_NAME_MAX_W = 160;

// R6 N1-e: far out a tile is too small for its caption (R6 L1: at the top level too, not only in a page level). Its name is drawn in a small plate centred
// on the tile at a fixed, readable size; a plate that would cover another name is left out (the tip still names it).
// Any tile whose name this frame did not draw gets one: a wide board with boards inside drops its title row as a
// silhouette while it is still wider than a caption needs.
function drawFarNames(ctx, s, out) {
  ctx.save();
  ctx.font = `600 ${FAR_NAME_FONT}px ${s.colors.font}`;
  ctx.textBaseline = "middle";
  for (const n of out.visible) {
    if (n.type !== "tile" && n.type !== "stack") continue;
    const r = screenRect(s.rectOf ? s.rectOf(n) : n.rect, s.cam);
    if (out.named.has(n.id) || r.w < 6) continue;
    // R6 L1: a sub-page's stack is named the same way as a tile.
    const text = n.type === "stack" || n.role === "drawing" || n.role === "active" ? (n.pageTitle || n.title || "") : s.nameOf(n.uid)?.text || "";
    if (!text) continue;
    const fit = fitLabel(ctx, text, FAR_NAME_MAX_W);
    if (!fit.text) continue;
    const plate = { x: r.x + r.w / 2 - fit.width / 2 - 4, y: r.y + r.h / 2 - FAR_NAME_FONT / 2 - 3, w: fit.width + 8, h: FAR_NAME_FONT + 6 };
    let taken = false;
    for (const t of out.labels) if (overlaps(plate, t)) { taken = true; break; }
    if (taken) continue;
    out.labels.push(plate);
    if (fit.clipped) out.clipped.set(n.id, text);
    ctx.fillStyle = s.colors.chrome;
    rr(ctx, plate.x, plate.y, plate.w, plate.h, 4);
    ctx.fill();
    ctx.fillStyle = s.focusId === n.id || s.hoverId === n.id ? s.colors.accent : s.colors.text;
    ctx.fillText(fit.text, plate.x + 4, plate.y + plate.h / 2);
    out.farNames = (out.farNames || 0) + 1;
  }
  ctx.restore();
}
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
  // In Recent, a board that has a name or a derived card/section placeholder shows that name directly
  // instead of a long date prefix crowding it off the tile; only an empty unnamed daily board falls back to the date.
  const hasShownName = !name.dim || (name.text && name.text !== "Untitled");
  const prefix = entry?.day && (!n.recent || !hasShownName)
    ? dayLabel(entry.day, { long: Boolean(n.recent) })
    : "";
  const { font, lineH, cy } = cap;
  const capTop = r.y + THUMB_H * zoom;
  const pad = clamp(8 * zoom, 4, 8);
  out.captions.push({ x: r.x, y: cy - font / 2 - 2, w: r.w, h: font + 4 });
  out.named.add(n.id);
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
    full = n.recent && !hasShownName ? prefix : `${prefix} · ${name.text}`;
  }
  if (!(n.recent && prefix && !hasShownName)) {
    ctx.font = `${name.dim ? 400 : 600} ${font.toFixed(1)}px ${colors.font}`;
    const fit = fitLabel(ctx, name.text, maxW);
    ctx.fillStyle = name.dim ? colors.muted : colors.text;
    if (fit.text) ctx.fillText(fit.text, x, cy);
    if (fit.clipped) out.clipped.set(n.id, full);
  }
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

// ---------------------------------------------------------------- stacks and chips (spec-plexus-levels.md section 4)

const SHEET_PX = 4;
const STACK_HEAD = 28;
const STACK_FOOT = 26;

const dashed = (ctx, on) => ctx.setLineDash?.(on ? [4, 3] : []);

// A page glyph: a sheet with a folded corner, stroked.
function pageGlyph(ctx, x, y, h, color, dash) {
  const w = h * 0.78;
  const f = h * 0.28;
  ctx.save();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = color;
  dashed(ctx, dash);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w - f, y);
  ctx.lineTo(x + w, y + f);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y);
  ctx.moveTo(x + w - f, y);
  ctx.lineTo(x + w - f, y + f);
  ctx.lineTo(x + w, y + f);
  ctx.stroke();
  ctx.restore();
}

// The cells of a stack's mosaic: one sample fills the box, two sit side by side, three or four make 2 by 2.
function mosaicCells(box, count, gap) {
  if (count <= 1) return [box];
  const hw = (box.w - gap) / 2;
  if (count === 2) return [{ x: box.x, y: box.y, w: hw, h: box.h }, { x: box.x + hw + gap, y: box.y, w: hw, h: box.h }];
  const hh = (box.h - gap) / 2;
  const out = [];
  for (let i = 0; i < 4; i += 1) out.push({ x: box.x + (i % 2) * (hw + gap), y: box.y + Math.floor(i / 2) * (hh + gap), w: hw, h: hh });
  return out;
}

export function stackLine(n) {
  if (!n.diagrams) return n.role === "namespace" ? "Namespace · no page yet" : "No diagrams yet";
  const parts = [`${n.diagrams} ${n.diagrams === 1 ? "diagram" : "diagrams"}`];
  if (n.subPages > 0) parts.push(`${n.subPages} ${n.subPages === 1 ? "sub-page" : "sub-pages"}`);
  return parts.join(" · ");
}

function drawStack(ctx, n, s, rect, out) {
  const { colors, cam } = s;
  const r = screenRect(rect, cam);
  const sw = r.w;
  if (sw < 2) return;
  const zoom = sw / STACK_W;
  const focused = s.focusId === n.id;
  const marked = !focused && s.markId === n.id;
  const dimmed = Boolean(s.matches) && !s.hits?.has(n.id);
  const hover = s.hoverId === n.id;
  const space = n.role === "namespace";
  ctx.save();
  if (dimmed) ctx.globalAlpha = 0.22;
  if (sw < LOD_TINT_PX) {
    ctx.fillStyle = n.diagrams ? colors.accentSoft : colors.border;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.restore();
    if (focused) ring(ctx, r, colors.accent, 2);
    else if (marked) cameFrom(ctx, r, colors);
    return;
  }
  const plain = sw < LOD_PLAIN_PX;
  const radius = clamp(8 * zoom, 2, 8);
  const sheet = Math.max(1.5, SHEET_PX * Math.min(1, zoom));
  // The front card is the rect less two sheets, at its bottom left; the two sheet edges sit behind it, up and to the
  // right, inside the rect, so nothing of a stack is painted above or left of it (a section header sits just above).
  const f = { x: r.x, y: r.y + 2 * sheet, w: r.w - 2 * sheet, h: r.h - 2 * sheet };
  const card = (x, y, edge) => {
    if (plain) {
      ctx.fillStyle = colors.card;
      ctx.fillRect(x, y, f.w, f.h);
      ctx.lineWidth = 1;
      ctx.strokeStyle = edge;
      dashed(ctx, space);
      ctx.strokeRect(x + 0.5, y + 0.5, f.w - 1, f.h - 1);
      dashed(ctx, false);
      return;
    }
    rr(ctx, x + 0.5, y + 0.5, f.w - 1, f.h - 1, radius);
    ctx.fillStyle = colors.card;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = edge;
    dashed(ctx, space);
    ctx.stroke();
    dashed(ctx, false);
  };
  card(r.x + 2 * sheet, r.y, colors.border);
  card(r.x + sheet, r.y + sheet, colors.border);
  card(f.x, f.y, hover ? colors.accent : space ? colors.strong : colors.border);
  const head = STACK_HEAD * zoom;
  const foot = STACK_FOOT * zoom;
  const inset = 6 * zoom;
  const box = { x: f.x + inset, y: f.y + head, w: f.w - 2 * inset, h: Math.max(0, f.h - head - foot) };
  out.thumbRects.push({ ...box });
  ctx.fillStyle = THUMB_FILL;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  const samples = Array.isArray(n.samples) ? n.samples.slice(0, 4) : [];
  if (samples.length && box.h > 4) {
    const cells = mosaicCells(box, samples.length, Math.max(1, 3 * zoom));
    samples.forEach((uid, i) => {
      const mini = s.entryOf(uid)?.mini;
      const cell = cells[i];
      if (!mini || mini.empty || !mini.rects?.length || !cell) return;
      s.stats.thumbs += 1;
      drawBoardPreview(ctx, cell.w < LOD_FEW_PX ? fewRects(mini) : mini, cell, s.theme, { plain: true, titles: false, edges: false });
    });
  } else if (box.h > 12) {
    const gh = Math.min(box.h * 0.5, 40 * zoom);
    pageGlyph(ctx, box.x + box.w / 2 - gh * 0.39, box.y + box.h / 2 - gh / 2, gh, colors.muted, space);
  }
  if (sw >= 72) {
    const font = clamp(13 * zoom, 9, 13);
    const pad = clamp(8 * zoom, 4, 8);
    const gh = Math.min(head * 0.62, 15);
    const cy = f.y + head / 2 + 1;
    pageGlyph(ctx, f.x + pad, cy - gh / 2, gh, space ? colors.muted : colors.accent, space);
    const tx = f.x + pad + gh + 6;
    ctx.font = `600 ${font.toFixed(1)}px ${colors.font}`;
    ctx.textBaseline = "middle";
    const fit = fitLabel(ctx, n.title || "", f.x + f.w - pad - tx - (s.hits?.get(n.id) ? 28 : 0));
    ctx.fillStyle = colors.text;
    if (fit.text) {
      ctx.fillText(fit.text, tx, cy);
      out.named.add(n.id);
    }
    const full = n.fullTitle || n.title || "";
    if (fit.clipped || full !== n.title || space) out.clipped.set(n.id, space ? `${full}\nNamespace · no page yet` : full);
    out.captions.push({ x: f.x, y: cy - font / 2 - 2, w: f.w, h: font + 4 });
    if (sw >= LOD_FEW_PX) {
      ctx.font = `500 ${(font - 1.5).toFixed(1)}px ${colors.font}`;
      ctx.fillStyle = colors.muted;
      const line = fitLabel(ctx, stackLine(n), f.w - 2 * pad);
      if (line.text) ctx.fillText(line.text, f.x + pad, f.y + f.h - foot / 2);
    }
    const count = s.hits?.get(n.id);
    if (count) badge(ctx, s, String(count), f.x + f.w - pad, cy);
  }
  ctx.restore();
  if (focused) ring(ctx, r, colors.accent, 2);
  else if (marked) cameFrom(ctx, r, colors);
}

// A small pill with a number, right-aligned at (x, cy): how many diagrams below a stack match the search.
function badge(ctx, s, text, x, cy) {
  const { colors } = s;
  ctx.font = `700 11px ${colors.font}`;
  const w = ctx.measureText(text).width + 10;
  rr(ctx, x - w, cy - 8, w, 16, 8);
  ctx.fillStyle = colors.accent;
  ctx.fill();
  ctx.fillStyle = colors.card;
  ctx.textBaseline = "middle";
  ctx.fillText(text, x - w + 5, cy);
}

function drawChip(ctx, n, s, rect, out) {
  const { colors, cam } = s;
  const r = screenRect(rect, cam);
  if (r.w < 2) return;
  const focused = s.focusId === n.id;
  const marked = !focused && s.markId === n.id;
  const more = n.role === "more";
  const dimmed = Boolean(s.matches) && !more && !s.hits?.has(n.id);
  const space = n.role === "namespace";
  ctx.save();
  if (dimmed) ctx.globalAlpha = 0.22;
  if (r.w < LOD_TINT_PX || r.h < 6) {
    ctx.fillStyle = colors.border;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.restore();
    if (focused) ring(ctx, r, colors.accent, 2);
    else if (marked) cameFrom(ctx, r, colors);
    return;
  }
  rr(ctx, r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, r.h / 2);
  ctx.fillStyle = more ? THUMB_FILL : colors.card;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = s.hoverId === n.id ? colors.accent : space ? colors.strong : colors.border;
  dashed(ctx, space);
  ctx.stroke();
  dashed(ctx, false);
  const font = clamp(12 * (r.h / 28), 9, 12);
  if (r.h >= 12 && r.w >= 40) {
    const pad = clamp(12 * (r.h / 28), 4, 12);
    ctx.font = `${more ? 600 : 500} ${font.toFixed(1)}px ${colors.font}`;
    ctx.textBaseline = "middle";
    const fit = fitLabel(ctx, n.title || "", r.w - 2 * pad);
    ctx.fillStyle = more ? colors.accent : colors.text;
    if (fit.text) ctx.fillText(fit.text, r.x + pad, r.y + r.h / 2);
    const full = n.fullTitle || n.title || "";
    if (!more && (fit.clipped || full !== n.title || space)) out.clipped.set(n.id, space ? `${full}\nNamespace · no page yet` : full);
    out.captions.push({ x: r.x, y: r.y, w: r.w, h: r.h });
  } else if (!more) out.clipped.set(n.id, n.fullTitle || n.title || "");
  ctx.restore();
  if (focused) ring(ctx, r, colors.accent, 2);
  else if (marked) cameFrom(ctx, r, colors);
}

// ---------------------------------------------------------------- frame

// One frame. `s` carries: size {w,h}, dpr, cam {tx,ty,zoom}, layout, rectOf(node), entryOf(uid), nameOf(uid),
// theme (board preview theme), colors, focusId, markId, hoverId, hoverPart, matches (Set|null), hits (Map of
// matching stack and chip ids to the number of diagrams below that match, 0 for a match by name),
// drag ({ nodeId, ghost: {x,y,w,h}, target, ok, label, px, py } | null).
function drawGuides(ctx, s, guides) {
  if (!guides.length) return;
  const { cam } = s;
  ctx.save();
  ctx.strokeStyle = s.colors.accent;
  ctx.lineWidth = 1;
  ctx.setLineDash?.([4, 4]);
  for (const g of guides) {
    ctx.beginPath();
    if (g.axis === "x") {
      const x = Math.round(g.at * cam.zoom + cam.tx) + 0.5;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, s.size.h);
    } else {
      const y = Math.round(g.at * cam.zoom + cam.ty) + 0.5;
      ctx.moveTo(0, y);
      ctx.lineTo(s.size.w, y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function drawPressed(ctx, s, r) {
  if (r.w < 2 || r.h < 2) return;
  ctx.save();
  ctx.fillStyle = s.colors.accentSoft;
  rr(ctx, r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, clamp(8 * s.cam.zoom, 2, 8));
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = s.colors.accent;
  ctx.stroke();
  ctx.restore();
}

export function drawAtlas(ctx, s) {
  const t0 = s.now?.() ?? 0;
  const out = { clipped: new Map(), omitted: new Set(), visible: [], thumbs: 0, labels: [], tileRects: [], captions: [], thumbRects: [], named: new Set() };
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
  // Tile, stack and chip rects first: a container name is drawn only where it covers none of them.
  for (const n of nodes) if (n.type !== "container") out.tileRects.push(screenRect(s.rectOf ? s.rectOf(n) : n.rect, cam));
  // R6 N1-d: a tile being arranged is drawn last, lifted with a soft shadow, over the snap guides.
  const liftId = s.lift?.id ?? null;
  let lifted = null;
  for (const n of nodes) {
    const rect = s.rectOf ? s.rectOf(n) : n.rect;
    if (liftId && n.id === liftId) { lifted = { n, rect }; continue; }
    if (n.type === "container") drawContainer(ctx, n, s, rect, out);
    else {
      // R7 A1-a: a deleted board's tile fades out before the level relays out.
      const alpha = s.fade ? s.fade(n) : null;
      if (alpha != null) {
        if (alpha <= 0) continue;
        ctx.save();
        ctx.globalAlpha = alpha;
      }
      out.visible.push(n);
      if (n.type === "stack") drawStack(ctx, n, s, rect, out);
      else if (n.type === "chip") drawChip(ctx, n, s, rect, out);
      else drawTile(ctx, n, s, rect, out);
      // R6 N1-b: the pressed tile, stack or chip shows it in the next frame (a chip inside a tile draws its own).
      if (s.press?.id === n.id && !s.press.chip) drawPressed(ctx, s, screenRect(rect, cam));
      if (alpha != null) ctx.restore();
    }
  }
  if (s.farNames) drawFarNames(ctx, s, out);
  if (s.lift) {
    if (!lifted && liftId) {
      const n = s.layout?.byId?.get(liftId);
      if (n) lifted = { n, rect: s.rectOf ? s.rectOf(n) : n.rect };
    }
    drawGuides(ctx, s, s.lift.guides || []);
    if (lifted) {
      const { n, rect } = lifted;
      const r = screenRect(rect, cam);
      ctx.save();
      ctx.shadowColor = "rgba(15, 23, 42, 0.22)";
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 6;
      ctx.fillStyle = s.colors.card;
      rr(ctx, r.x, r.y, r.w, r.h, clamp(8 * cam.zoom, 2, 8));
      ctx.fill();
      ctx.restore();
      out.visible.push(n);
      if (n.type === "stack") drawStack(ctx, n, s, rect, out);
      else if (n.type === "chip") drawChip(ctx, n, s, rect, out);
      else drawTile(ctx, n, s, rect, out);
    }
  }
  const d = s.drag;
  if (d) {
    if (d.targetRect) {
      const r = screenRect(d.targetRect, cam);
      ring(ctx, r, d.ok ? s.colors.accent : s.colors.danger, 2.5);
    }
    const node = s.layout?.byId?.get(d.nodeId);
    if (d.chipUid && d.ghost) {
      drawTile(ctx, { id: `chip:${d.chipUid}`, type: "tile", role: "board", uid: d.chipUid, rect: d.ghost }, s, d.ghost, out, { ghost: true });
    } else if (node && d.ghost) {
      drawTile(ctx, node, s, d.ghost, out, { ghost: true });
    }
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
