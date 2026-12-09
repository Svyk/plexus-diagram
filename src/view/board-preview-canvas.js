// WS1: a nested board's thumbnail on one <canvas> instead of a .pxd-mini div per item plus an SVG line per edge
// (up to 733 nodes per board card on the stress board). Draws the same look as the .pxd-mini rules in extension.css:
// section frames with a title strip, connection hairlines, then cards with their palette tint and a clipped title.
// Returns null when the document has no real 2D canvas (Node DOM stubs): the caller builds the DOM thumbnail instead.
import { PALETTE } from "../model/schema.js";
import { CANVAS_GEN } from "../model/boardsnap.js";
import { isShape, traceShape } from "../model/shapes.js";

export const TINY_MINI_PX = 28;
const TITLE_FONT_PX = 9;
const TITLE_LINE_PX = 11;
const TITLE_PAD_X = 3;
const SECTION_FILL = "rgba(127, 140, 152, 0.1)";
const FALLBACK = {
  card: "#ffffff",
  line: "#c4c9cf",
  edge: "#8a939c",
  text: "#1c2127",
  muted: "#738091",
  font: "system-ui, -apple-system, sans-serif",
};

// Theme colours are read once per theme (dark flag plus the root's theme classes), never once per card.
const themeCache = new Map();
const THEME_CACHE_MAX = 8;

const DARK = ["bp3-dark", "rm-dark-theme", "bt-theme-dark"];
const hasDark = (node) => DARK.some((c) => node?.classList?.contains?.(c)) || Boolean(node?.classList?.contains?.("roam-body") && node.classList.contains("dark"));
// Same signals as board-view's isDarkHost: an ancestor, <body> or <html> dark class.
export const previewThemeKey = (doc, root) => themeKeyOf(doc, root);
const themeKeyOf = (doc, root) => {
  let dark = false;
  for (let node = root; node && !dark; node = node.parentElement) dark = hasDark(node);
  if (!dark) dark = hasDark(doc?.body) || hasDark(doc?.documentElement);
  const cls = String(root?.className?.baseVal ?? root?.className ?? "")
    .split(/\s+/)
    .filter((c) => /theme|dark|light|tone|flat/i.test(c))
    .sort()
    .join(" ");
  return `${dark ? "d" : "l"}|${cls}`;
};

const readVar = (style, name) => {
  try {
    const v = typeof style?.getPropertyValue === "function" ? style.getPropertyValue(name) : style?.[name];
    return String(v || "").trim();
  } catch {
    return "";
  }
};

export function previewTheme(doc, root) {
  const key = themeKeyOf(doc, root);
  const hit = themeCache.get(key);
  if (hit) return hit;
  let style = null;
  try {
    const view = doc?.defaultView || globalThis;
    if (root && typeof view?.getComputedStyle === "function") style = view.getComputedStyle(root);
  } catch {
    style = null;
  }
  const pick = (name, fallback) => readVar(style, name) || fallback;
  const line = pick("--pxd-border-strong", FALLBACK.line);
  const theme = {
    card: pick("--pxd-card", FALLBACK.card),
    line,
    edge: pick("--pxd-edge", FALLBACK.edge),
    text: pick("--pxd-text", FALLBACK.text),
    muted: pick("--pxd-muted", FALLBACK.muted),
    font: readVar(style, "font-family") || style?.fontFamily || FALLBACK.font,
    colors: {},
  };
  for (const name of PALETTE) {
    theme.colors[name] = {
      line: readVar(style, `--pxd-${name}-line`) || line,
      fill: readVar(style, `--pxd-${name}-fill`) || "",
      text: readVar(style, `--pxd-${name}-text`) || "",
    };
  }
  if (themeCache.size >= THEME_CACHE_MAX) themeCache.delete(themeCache.keys().next().value);
  themeCache.set(key, theme);
  return theme;
}

export function clearPreviewThemeCache() {
  themeCache.clear();
}

const roundRect = (ctx, x, y, w, h, r) => {
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
};

const fitText = (ctx, text, max) => {
  if (max <= 0) return "";
  const full = String(text);
  if (ctx.measureText(full).width <= max) return full;
  let lo = 0;
  let hi = full.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(`${full.slice(0, mid)}…`).width <= max) lo = mid;
    else hi = mid - 1;
  }
  return lo ? `${full.slice(0, lo)}…` : "";
};

// `size` is the holder's CSS size; callers pass the size the card's own dimensions give (no layout read).
export function renderBoardPreviewCanvas({ doc, holder, preview, item, host = null, root = null, dpr = 1, size = null, titleOf = null } = {}) {
  if (!doc || !holder || !preview || preview.empty) return null;
  let canvas = null;
  let ctx = null;
  try {
    canvas = doc.createElement("canvas");
    if (typeof canvas?.getContext !== "function") return null;
    ctx = canvas.getContext("2d");
  } catch {
    return null;
  }
  // A real 2D context points back at its canvas. Test DOM stubs hand out a recording object that does not.
  if (!ctx || ctx.canvas !== canvas) return null;
  const innerW = Math.max(1, Number(size?.w) || (Number(item?.w) || 0) - 24);
  const innerH = Math.max(1, Number(size?.h) || 60);
  const scale = Math.min(Math.max(Number(dpr) || 1, 1), 2);
  canvas.width = Math.max(1, Math.round(innerW * scale));
  canvas.height = Math.max(1, Math.round(innerH * scale));
  canvas.className = "pxd-board-preview__canvas-el";
  canvas.setAttribute?.("class", "pxd-board-preview__canvas-el");
  canvas.setAttribute?.("aria-hidden", "true");
  if (canvas.style) {
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.display = "block";
    canvas.style.position = "absolute";
    canvas.style.left = "0";
    canvas.style.top = "0";
  }
  const theme = previewTheme(doc, root);
  canvas.__pxdThemeKey = themeKeyOf(doc, root);
  if (typeof ctx.setTransform === "function") ctx.setTransform(scale, 0, 0, scale, 0, 0);
  else if (typeof ctx.scale === "function") ctx.scale(scale, scale);
  ctx.clearRect?.(0, 0, innerW, innerH);
  drawBoardPreview(ctx, preview, { x: 0, y: 0, w: innerW, h: innerH }, theme, { host, titleOf });
  // WS8: mark the draw so a snapshot capture encodes this canvas once per draw, not once per capture.
  canvas[CANVAS_GEN] = (Number(canvas[CANVAS_GEN]) || 0) + 1;
  holder.append(canvas);
  return canvas;
}

// The thumbnail itself, drawn into any 2D context inside `box` (context units). Nested board cards and the
// Atlas share it. `opts.host` resolves a ref card's title (nested board cards only; the Atlas passes none, so
// a frame makes no Roam read). `opts.plain` draws plain rects (fillRect/strokeRect), `opts.titles: false` skips
// every title, `opts.edges: false` skips the connection hairlines.
export function drawBoardPreview(ctx, preview, box, theme, opts = {}) {
  if (!ctx || !preview?.rects || !box) return;
  const { host = null, titleOf = null, plain = false, titles = true, edges = true } = opts || {};
  const ox = Number(box.x) || 0;
  const oy = Number(box.y) || 0;
  const innerW = Math.max(1, Number(box.w) || 1);
  const innerH = Math.max(1, Number(box.h) || 1);
  const font = `600 ${TITLE_FONT_PX}px ${theme.font}`;
  const boldFont = `700 ${TITLE_FONT_PX}px ${theme.font}`;
  const titleFor = (r) => {
    if (typeof titleOf === "function") {
      try { return titleOf(r) || ""; } catch { return ""; }
    }
    if (r.title) return r.title;
    if (r.ref) {
      const text = host?.blockString?.(r.ref);
      if (typeof text === "string") return text.split("\n")[0];
    }
    return r.kind === "image" ? "Image" : "";
  };
  const paletteOf = (r) => (PALETTE.includes(r.color) ? theme.colors?.[r.color] : null);
  // Half-pixel offsets keep the 1 px border crisp at 1x and 2x.
  const boxOf = (r) => {
    const x = Math.round(ox + r.x * innerW) + 0.5;
    const y = Math.round(oy + r.y * innerH) + 0.5;
    const w = Math.max(1, Math.round(r.w * innerW) - 1);
    const h = Math.max(1, Math.round(r.h * innerH) - 1);
    return { x, y, w, h };
  };
  const drawTitle = (r, b, pal, section) => {
    if (!titles || r.w * innerW < TINY_MINI_PX) return;
    const title = titleFor(r);
    if (!title) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(b.x, b.y, b.w, b.h);
    ctx.clip();
    ctx.font = section ? boldFont : font;
    ctx.fillStyle = pal?.text || (section ? theme.muted : theme.text);
    ctx.textBaseline = "middle";
    const text = fitText(ctx, title, b.w - 2 * TITLE_PAD_X);
    if (text) ctx.fillText(text, b.x + TITLE_PAD_X, b.y + 1 + TITLE_LINE_PX / 2);
    ctx.restore();
  };
  const drawPlain = (r, b, pal, section) => {
    if (section) {
      ctx.fillStyle = pal?.fill || SECTION_FILL;
      ctx.fillRect(b.x, b.y, b.w, b.h);
    } else {
      ctx.fillStyle = theme.card;
      ctx.fillRect(b.x, b.y, b.w, b.h);
      if (pal?.fill) {
        ctx.fillStyle = pal.fill;
        ctx.fillRect(b.x, b.y, b.w, b.h);
      }
    }
    ctx.lineWidth = 1;
    ctx.strokeStyle = pal?.line || theme.line;
    ctx.strokeRect(b.x, b.y, b.w, b.h);
  };
  const drawMini = (r) => {
    const b = boxOf(r);
    const pal = paletteOf(r);
    const section = r.type === "section";
    if (r.type === "text") {
      // A shaped text item shows its outline in the thumbnail (shapes.js), then its title.
      if (r.shape && isShape(r.shape) && typeof ctx.moveTo === "function") {
        ctx.beginPath();
        traceShape(ctx, b, r.shape);
        ctx.fillStyle = pal?.fill || theme.card;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = pal?.line || theme.line;
        ctx.stroke();
      }
      drawTitle(r, b, pal, false);
      return;
    }
    if (plain) {
      drawPlain(r, b, pal, section);
      drawTitle(r, b, pal, section);
      return;
    }
    roundRect(ctx, b.x, b.y, b.w, b.h, 2);
    if (section) {
      ctx.fillStyle = pal?.fill || SECTION_FILL;
      ctx.fill();
    } else {
      ctx.fillStyle = theme.card;
      ctx.fill();
      if (pal?.fill) {
        ctx.fillStyle = pal.fill;
        ctx.fill();
      }
    }
    ctx.lineWidth = 1;
    ctx.strokeStyle = pal?.line || theme.line;
    ctx.stroke();
    if (titles && section && r.w * innerW >= TINY_MINI_PX && b.h > TITLE_LINE_PX + 2) {
      ctx.beginPath();
      const y = b.y + TITLE_LINE_PX + 2;
      ctx.moveTo(b.x, y);
      ctx.lineTo(b.x + b.w, y);
      ctx.stroke();
    }
    drawTitle(r, b, pal, section);
  };
  // Sections first, then the hairlines, then the cards on top (rects arrive sections-first).
  for (const r of preview.rects) if (r.type === "section") drawMini(r);
  if (edges && preview.edges?.length) {
    ctx.save();
    ctx.globalAlpha = 0.75;
    ctx.lineWidth = 1;
    ctx.strokeStyle = theme.edge;
    ctx.beginPath();
    for (const e of preview.edges) {
      ctx.moveTo(ox + e.x1 * innerW, oy + e.y1 * innerH);
      ctx.lineTo(ox + e.x2 * innerW, oy + e.y2 * innerH);
    }
    ctx.stroke();
    ctx.restore();
  }
  for (const r of preview.rects) if (r.type !== "section") drawMini(r);
}
