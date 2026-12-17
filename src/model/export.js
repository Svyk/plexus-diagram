// Pure exporters: a standalone SVG picture of a board and a Markdown outline. No DOM, no external refs.
import { arrowHeadPath, arrowSize, dotGrid, edgePath, gridBackground } from "./geometry.js";
import { boundsOf } from "./board.js";
import { PALETTE, UNTITLED_BOARD, classifyString, firstLine, itemLabel, parseBoardTitle, plainText } from "./schema.js";
import { isShape, shapeDash, shapeInner, shapePath, shapeStrokeWidth } from "./shapes.js";
import { mindBranchColor, mindLinkPath, nodeLines, resolveBlockRefs } from "./mind-tree.js";
import { embedRefUid } from "./shortcut.js";
import { INK_STRING, inkFit, inkSvgPaths, isInkSnapshotString } from "./ink.js";
import { formatRefOutline, planOutlineDrop } from "./outline-drop.js";

export { resolveBlockRefs };

// The card body's padding (.pxd-item__body), which holds a shape's text in from its border on screen.
const SHAPE_TEXT_PAD = 8;
// Where a card face starts under the title (the clipping card header, model/clipping.js).
const FACE_TOP = 40;

// Where a clipping card's page picture sits when the board is drawn for print: under the title, aspect kept, centred.
export function faceBox(r, aspect) {
  const area = { x: r.x + 4, y: r.y + FACE_TOP, w: Math.max(1, r.w - 8), h: Math.max(1, r.h - FACE_TOP - 4) };
  const scale = Math.min(area.w / aspect, area.h);
  const w = scale * aspect;
  return { x: area.x + (area.w - w) / 2, y: area.y, w, h: scale };
}

const HEX = {
  light: {
    gray: ["#6b7280", "#f3f4f6", "#374151"], red: ["#dc2626", "#fef2f2", "#991b1b"],
    orange: ["#ea580c", "#fff7ed", "#9a3412"], yellow: ["#ca8a04", "#fefce8", "#854d0e"],
    green: ["#16a34a", "#f0fdf4", "#166534"], teal: ["#0d9488", "#f0fdfa", "#115e59"],
    blue: ["#2563eb", "#eff6ff", "#1e40af"], indigo: ["#4f46e5", "#eef2ff", "#3730a3"],
    purple: ["#9333ea", "#faf5ff", "#6b21a8"], pink: ["#db2777", "#fdf2f8", "#9d174d"],
  },
  dark: {
    gray: ["#9ca3af", "#2b3540", "#d1d5db"], red: ["#f87171", "#3a2a30", "#fca5a5"],
    orange: ["#fb923c", "#3a3028", "#fdba74"], yellow: ["#facc15", "#38351f", "#fde047"],
    green: ["#4ade80", "#22392e", "#86efac"], teal: ["#2dd4bf", "#1f3a3a", "#5eead4"],
    blue: ["#60a5fa", "#232f45", "#93c5fd"], indigo: ["#818cf8", "#2a2f4a", "#a5b4fc"],
    purple: ["#c084fc", "#35284a", "#d8b4fe"], pink: ["#f472b6", "#3f2838", "#f9a8d4"],
  },
};
const THEME = {
  light: { bg: "#ffffff", card: "#ffffff", border: "#d0d7de", strong: "#8b98a5", text: "#1f2937", muted: "#5f6b7c", edge: "#6b7a8a" },
  dark: { bg: "#1e2a35", card: "#26333f", border: "#3b4b58", strong: "#6b7f91", text: "#e6edf3", muted: "#a7b6c2", edge: "#a7b6c2" },
};

// XML 1.0 refuses C0 controls other than tab, newline and return (and U+FFFE/U+FFFF); one in a card's text (PDF
// highlights carry them) makes the whole SVG unreadable, and the PNG export with it.
const esc = (s) => String(s ?? "")
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const n1 = (n) => Math.round(n * 10) / 10;
export const titleOf = (item) => {
  if (item?.ink) return INK_STRING;
  if (item.title) return item.title;
  if (item.kind === "image") return "Image";
  return item.string || "Untitled";
};

// First markdown image in a block string. Empty when the block is not an image.
export function imageSrc(string) {
  const m = /!\[[^\]]*\]\(([^)]*)\)/.exec(String(string ?? "").trim());
  return m ? m[1].trim() : "";
}

// Download name. A real board title wins. An empty or "Untitled board" title uses the page title.
export function pngFileName({ boardTitle = "", pageTitle = "", date = "" } = {}) {
  const board = String(boardTitle ?? "").trim();
  const page = String(pageTitle ?? "").trim();
  const named = board && board.toLowerCase() !== UNTITLED_BOARD.toLowerCase();
  const raw = (named ? board : page) || board || "board";
  const name = raw.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim() || "board";
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(date)) ? String(date) : "1970-01-01";
  return `${name} ${day}.png`;
}

// Items in `uids`, plus edges whose both ends are in that set. Rects stay the caller's map.
export function sliceBoard(board, uids) {
  const want = new Set(uids || []);
  const items = new Map();
  const order = [];
  for (const uid of board?.order || []) {
    if (!want.has(uid)) continue;
    const item = board.items.get(uid);
    if (!item) continue;
    items.set(uid, item);
    order.push(uid);
  }
  const edges = new Map();
  for (const [uid, edge] of board?.edges || []) {
    if (edge?.valid && want.has(edge.from) && want.has(edge.to)) edges.set(uid, edge);
  }
  return { ...board, items, order, edges };
}

// Items whose rect intersects `box` (plus any `topUids`), ordered with non-ink first, other ink next, and `topUids`
// last so the target ink strokes draw on top of every card or picture under them. Edges attached to `topUids` stay out.
export function sliceRegion(board, rects, box, { topUids = [], rawInk = false } = {}) {
  const top = new Set(topUids || []);
  const want = new Set();
  const baseOrder = [];
  const inkOrder = [];
  const topOrder = [];
  const validBox = box && Number.isFinite(box.x) && Number.isFinite(box.y) && Number.isFinite(box.w) && Number.isFinite(box.h) && box.w > 0 && box.h > 0;
  for (const uid of board?.order || []) {
    const item = board.items.get(uid);
    const r = rects?.get?.(uid);
    if (!item || !r) continue;
    if (!rawInk && item.lift?.layer === "raw" && !top.has(uid)) continue;
    const hit = top.has(uid) || (validBox && r.x < box.x + box.w && r.x + r.w > box.x && r.y < box.y + box.h && r.y + r.h > box.y);
    if (!hit) continue;
    want.add(uid);
    if (top.has(uid)) topOrder.push(uid);
    else if (item.ink) inkOrder.push(uid);
    else baseOrder.push(uid);
  }
  const order = [...baseOrder, ...inkOrder, ...topOrder];
  const items = new Map();
  for (const uid of order) items.set(uid, board.items.get(uid));
  const edges = new Map();
  for (const [uid, edge] of board?.edges || []) {
    if (edge?.valid && want.has(edge.from) && want.has(edge.to) && !top.has(edge.from) && !top.has(edge.to)) {
      edges.set(uid, edge);
    }
  }
  return { ...board, items, order, edges };
}

// A canvas taints on any non-data image. Drop those tags; data URLs stay.
export function dropExternalImages(svg) {
  return String(svg ?? "").replace(/<image\b[^>]*\/>/g, (tag) => {
    const href = /\shref="([^"]*)"/.exec(tag);
    if (!href) return tag;
    const value = href[1].replace(/&amp;/g, "&");
    return value.startsWith("data:") ? tag : "";
  });
}

const imageHrefOf = (item, imageHrefs) => {
  if (!imageHrefs || (item.kind !== "image" && item.kind !== "block")) return "";
  const href = typeof imageHrefs.get === "function" ? imageHrefs.get(item.uid) : imageHrefs[item.uid];
  return typeof href === "string" && href.startsWith("data:") ? href : "";
};

// R7 X1-a. A CSS colour as the browser computes it (hex, rgb()/rgba(), color(srgb ...), transparent) to a hex and an
// alpha, so the SVG carries fill + fill-opacity (rgba() is not SVG 1.1). Null for anything else.
export function parseCssColor(value) {
  const s = String(value ?? "").trim().toLowerCase();
  if (!s) return null;
  if (s === "transparent") return { hex: "#000000", a: 0 };
  const hex2 = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  const out = (r, g, b, a) => ([r, g, b, a].every(Number.isFinite) ? { hex: `#${hex2(r)}${hex2(g)}${hex2(b)}`, a: Math.max(0, Math.min(1, a)) } : null);
  const alpha = (t) => (t == null ? 1 : t.endsWith("%") ? Number(t.slice(0, -1)) / 100 : Number(t));
  let m = /^#([0-9a-f]{3,8})$/.exec(s);
  if (m) {
    const h = m[1];
    if (h.length === 3 || h.length === 4) return out(...[...h].map((c) => parseInt(c + c, 16)).slice(0, 3), h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1);
    if (h.length === 6 || h.length === 8) return out(parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1);
    return null;
  }
  m = /^rgba?\(\s*([\d.]+%?)[,\s]+([\d.]+%?)[,\s]+([\d.]+%?)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(s);
  if (m) {
    const ch = (t) => (t.endsWith("%") ? Number(t.slice(0, -1)) * 2.55 : Number(t));
    return out(ch(m[1]), ch(m[2]), ch(m[3]), alpha(m[4]));
  }
  m = /^color\(\s*srgb\s+([-\d.e]+%?)\s+([-\d.e]+%?)\s+([-\d.e]+%?)(?:\s*\/\s*([\d.]+%?))?\s*\)$/.exec(s);
  if (m) {
    const ch = (t) => (t.endsWith("%") ? Number(t.slice(0, -1)) * 2.55 : Number(t) * 255);
    return out(ch(m[1]), ch(m[2]), ch(m[3]), alpha(m[4]));
  }
  return null;
}

// The cross pattern's mark (src/css/props.css .pxd-grid--cross, a 24-unit tile); a test keeps the two equal.
export const CROSS_MARK = { d: "M11.15 8.2h1.7v7.6h-1.7zM8.2 11.15h7.6v1.7H8.2z", fill: "#5f6b7c", opacity: 0.55 };
// The two-level grid's major lines sit at this opacity on screen (src/css/background.css ::before).
const MAJOR_OPACITY = 0.55;
// The dot's solid radius and fade edge on screen (radial-gradient 1.2px to 1.4px): one circle at the middle.
const DOT_R = 1.3;

const fillOf = (c, k = 1) => `fill="${c.hex}"${c.a * k < 1 ? ` fill-opacity="${Math.round(c.a * k * 1000) / 1000}"` : ""}`;

// R7 X1-a. The board's canvas as it shows at 100 % zoom: the tone it paints, then the pattern on it, both in board
// units so a card sits on the same dots as on screen. bg: { surface, pattern, dot, major } where the colours are what
// the view computed. Returns { defs, body } (one <pattern> per grid level, one rect per layer), or null when there is
// no surface colour to draw.
export function backdropSvg(bg, box) {
  const surface = parseCssColor(bg?.surface);
  if (!surface || surface.a === 0) return null;
  const defs = [];
  const body = [`<rect x="${n1(box.x)}" y="${n1(box.y)}" width="${n1(box.w)}" height="${n1(box.h)}" ${fillOf(surface)}/>`];
  const pattern = bg.pattern;
  const dot = parseCssColor(bg.dot);
  const layer = (id) => body.push(`<rect x="${n1(box.x)}" y="${n1(box.y)}" width="${n1(box.w)}" height="${n1(box.h)}" fill="url(#${id})"/>`);
  const at100 = { x: 0, y: 0, zoom: 1 };
  if (pattern === "dots" && dot && dot.a > 0) {
    // dotGrid: the coarse dot sits at its tile's centre, the three fine dots one fine pitch right, down and both, at
    // the fine strength. The tile starts half a fine pitch before the coarse dot so no dot meets the tile edge.
    const g = dotGrid(at100);
    const fine = g.size / 2;
    const cx = g.x + g.size / 2;
    const cy = g.y + g.size / 2;
    const half = fine / 2;
    const dots = [`<circle cx="${n1(half)}" cy="${n1(half)}" r="${DOT_R}" ${fillOf(dot)}/>`];
    if (g.alpha > 0.005) {
      for (const [dx, dy] of [[fine, 0], [0, fine], [fine, fine]]) dots.push(`<circle cx="${n1(half + dx)}" cy="${n1(half + dy)}" r="${DOT_R}" ${fillOf(dot, g.alpha)}/>`);
    }
    defs.push(`<pattern id="pxd-bg-dots" patternUnits="userSpaceOnUse" x="${n1(cx - half)}" y="${n1(cy - half)}" width="${n1(g.size)}" height="${n1(g.size)}">${dots.join("")}</pattern>`);
    layer("pxd-bg-dots");
  } else if ((pattern === "lines" || pattern === "grid") && dot && dot.a > 0) {
    // gridBackground: a 1 px line along the top and the left of each tile.
    const g = gridBackground(at100, pattern);
    defs.push(`<pattern id="pxd-bg-lines" patternUnits="userSpaceOnUse" x="${n1(g.x)}" y="${n1(g.y)}" width="${n1(g.size)}" height="${n1(g.size)}"><rect width="${n1(g.size)}" height="1" ${fillOf(dot)}/><rect width="1" height="${n1(g.size)}" ${fillOf(dot)}/></pattern>`);
    layer("pxd-bg-lines");
    const major = parseCssColor(bg.major);
    if (pattern === "grid" && major && major.a > 0) {
      defs.push(`<pattern id="pxd-bg-major" patternUnits="userSpaceOnUse" x="${n1(g.x)}" y="${n1(g.y)}" width="${n1(g.major)}" height="${n1(g.major)}"><rect width="${n1(g.major)}" height="1" ${fillOf(major, MAJOR_OPACITY)}/><rect width="1" height="${n1(g.major)}" ${fillOf(major, MAJOR_OPACITY)}/></pattern>`);
      layer("pxd-bg-major");
    }
  } else if (pattern === "cross") {
    const g = gridBackground(at100, pattern);
    const k = g.size / 24;
    defs.push(`<pattern id="pxd-bg-cross" patternUnits="userSpaceOnUse" x="${n1(g.x)}" y="${n1(g.y)}" width="${n1(g.size)}" height="${n1(g.size)}"><path d="${CROSS_MARK.d}"${k === 1 ? "" : ` transform="scale(${n1(k)})"`} fill="${CROSS_MARK.fill}" fill-opacity="${CROSS_MARK.opacity}"/></pattern>`);
    layer("pxd-bg-cross");
  }
  return { defs, body, surface };
}

// R7 X1-b. A block ref shows its block's text on screen (Roam renders it); plainText drops it. Each ((uid)) outside an
// alias becomes the referenced string, two levels deep, before the plain-text pass.
// background: null draws the plain theme colour (the static picture); "transparent" draws no canvas at all; an object
// ({ surface, pattern, dot, major }, from the view) draws the board's tone and grid (backdropSvg). blockText(uid) gives
// a referenced block's string, for text that shows a block ref.
export function boardToSvg(board, rects, { dark = false, padding = 48, maxItems = 500, imageHrefs = null, background = null, blockText = null, faces = null, bodies = null, rawInk = false, crop = null, imageInset = 8 } = {}) {
  const mode = dark ? "dark" : "light";
  const theme = THEME[mode];
  const hex = (color) => (typeof color === "string" && /^#[0-9a-f]{6}$/.test(color) ? [color, color, color] : HEX[mode][PALETTE.includes(color) ? color : "gray"]);
  // X2-2: a card that is only a block ref shows the referenced block's first line on screen (refTitle in cards.js), not
  // "((uid))". itemLabel is the same rule the lists use; without blockText the old title stays.
  const shownTitle = (item) => (blockText && item.kind === "block" && item.target?.uid && !item.title ? itemLabel(item, blockText) : titleOf(item));
  // X2-3: a section as the screen paints it (.pxd-section, .pxd-c-<palette>, applyStyle in cards.js): fill only from a
  // palette colour (transparent in dark) or the area fill, border from the border key, the colour or --pxd-border-strong,
  // title from the title colour, the palette text or --pxd-muted. No colour means no fill.
  const sectionPaint = (item) => {
    const d = item.sectionDefaults || {};
    const role = (value, k) => {
      if (typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)) return value;
      if (!PALETTE.includes(value)) return "";
      return k === 1 && dark ? "" : HEX[mode][value][k];
    };
    const palette = PALETTE.includes(item.color) ? item.color : "";
    const area = item.areaFill ?? d.areaFill;
    const border = item.border ?? d.border;
    const titleColor = item.titleColor ?? d.titleColor;
    return {
      fill: area ? role(area, 1) : role(palette, 1),
      line: role(border, 0) || role(item.color, 0) || theme.strong,
      text: role(titleColor, 2) || role(palette, 2) || theme.muted,
    };
  };
  const included = [];
  for (const uid of board.order) {
    if (included.length >= maxItems) break;
    if (rects.get(uid)) included.push(board.items.get(uid));
  }
  const inSet = new Set(included.map((i) => i.uid));
  const drawnEdges = [];
  for (const edge of board.edges.values()) {
    if (!edge.valid || !inSet.has(edge.from) || !inSet.has(edge.to)) continue;
    const a = rects.get(edge.from);
    const b = rects.get(edge.to);
    if (!a || !b) continue;
    // Q3: an end on a mind map node meets that node, not the map's frame.
    const na = mindNodeRect(board.items.get(edge.from), a, edge.fromBlock);
    const nb = mindNodeRect(board.items.get(edge.to), b, edge.toBlock);
    drawnEdges.push({ edge, path: edgePath({ a: na || a, b: nb || b, fromSide: na ? "auto" : edge.fromSide, toSide: nb ? "auto" : edge.toSide, route: edge.route }) });
  }
  let vx, vy, vw, vh;
  if (crop && Number.isFinite(crop.x) && Number.isFinite(crop.y) && Number.isFinite(crop.w) && Number.isFinite(crop.h) && crop.w > 0 && crop.h > 0) {
    vx = crop.x - padding;
    vy = crop.y - padding;
    vw = Math.max(1, crop.w + padding * 2);
    vh = Math.max(1, crop.h + padding * 2);
  } else {
    const rawBounds = boundsOf(included.map((i) => rects.get(i.uid))) ?? { x: 0, y: 0, w: 0, h: 0 };
    const bounds = { x: rawBounds.x, y: rawBounds.y, w: rawBounds.w, h: rawBounds.h };
    let minX = bounds.x;
    let minY = bounds.y;
    let maxX = bounds.x + bounds.w;
    let maxY = bounds.y + bounds.h;
    for (const { path } of drawnEdges) {
      for (const p of path.points || [path.start, path.end, path.mid]) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
    }
    bounds.x = minX;
    bounds.y = minY;
    bounds.w = Math.max(0, maxX - minX);
    bounds.h = Math.max(0, maxY - minY);
    vx = bounds.x - padding;
    vy = bounds.y - padding;
    vw = Math.max(1, bounds.w + padding * 2);
    vh = Math.max(1, bounds.h + padding * 2);
  }
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n1(vx)} ${n1(vy)} ${n1(vw)} ${n1(vh)}" width="${n1(vw)}" height="${n1(vh)}" font-family="system-ui, -apple-system, Segoe UI, sans-serif">`);
  out.push(`<title>${esc(board.title || "Board")}</title>`);
  // X1-a: under everything, the board's canvas (tone, then grid) over the whole picture, padding included.
  const backdrop = background && typeof background === "object" ? backdropSvg(background, { x: vx, y: vy, w: vw, h: vh }) : null;
  const labelBg = backdrop ? fillOf(backdrop.surface) : `fill="${theme.bg}"`;
  const canvas = [];
  if (backdrop) canvas.push(...backdrop.body);
  else if (background !== "transparent") canvas.push(`<rect x="${n1(vx)}" y="${n1(vy)}" width="${n1(vw)}" height="${n1(vh)}" fill="${theme.bg}"/>`);

  const defs = backdrop ? [...backdrop.defs] : [];
  // X1-b: the screen's layers, bottom to top: sections, arrows, arrow labels, cards (board-view: pxd-sections,
  // pxd-edges, pxd-labels, pxd-items). Each layer keeps the board order.
  const under = [];
  const body = [];
  included.forEach((item, index) => {
    drawItem(item, index, item.type === "section" ? under : body);
  });
  function drawItem(item, index, body) {
    const r = rects.get(item.uid);
    const [line, fill, text] = hex(item.color);
    if (item.type === "section") {
      const lane = item.look === "lane";
      const rx = lane ? 0 : 12;
      const paint = sectionPaint(item);
      body.push(`<rect x="${n1(r.x)}" y="${n1(r.y)}" width="${n1(r.w)}" height="${n1(r.h)}" rx="${rx}" fill="${paint.fill || "none"}" stroke="${paint.line}" stroke-width="2"/>`);
      if (lane && item.axis !== "vertical") {
        body.push(`<text x="${n1(r.x + 12)}" y="${n1(r.y + r.h / 2)}" font-size="16" font-weight="700" dominant-baseline="central" fill="${paint.text}">${esc(shownTitle(item))}</text>`);
      } else {
        body.push(`<text x="${n1(r.x + 4)}" y="${n1(r.y - 10)}" font-size="16" font-weight="700" fill="${paint.text}">${esc(shownTitle(item))}</text>`);
      }
    } else if (item.type === "text") {
      const size = item.fontSize || 16;
      if (isShape(item.shape)) {
        const paint = item.fill ? hex(item.fill)[1] : theme.card;
        const stroke = item.border ? hex(item.border)[0] : (item.color ? line : theme.border);
        const ink = item.textColor ? hex(item.textColor)[2] : theme.text;
        const dash = shapeDash(item.borderStyle, item.borderWidth);
        body.push(`<path d="${shapePath(r, item.shape)}" fill="${paint}" stroke="${stroke}" stroke-width="${shapeStrokeWidth(item.borderWidth)}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`);
        const inner = shapeInner(r, item.shape);
        // S1-a: text align left or right sits on that edge of the inner box, inside the card body's padding
        // (Q3: on the edge itself it ran under a thick border).
        const anchor = item.align === "left" ? "start" : item.align === "right" ? "end" : "middle";
        const pad = Math.min(SHAPE_TEXT_PAD, inner.w / 2);
        const tx = anchor === "start" ? inner.x + pad : anchor === "end" ? inner.x + inner.w - pad : inner.x + inner.w / 2;
        const own = bodies?.get?.(item.uid);
        if (own) body.push(own.render({ x: inner.x + pad, y: inner.y, w: Math.max(1, inner.w - 2 * pad), h: inner.h }, { size, color: ink, align: anchor, valign: "middle" }));
        else body.push(`<text x="${n1(tx)}" y="${n1(inner.y + inner.h / 2)}" font-size="${size}" text-anchor="${anchor}" dominant-baseline="central" fill="${ink}">${esc(shownTitle(item))}</text>`);
      } else if (item.look === "sticky") {
        const paper = item.fill ? hex(item.fill)[1] : (item.color ? fill : hex("yellow")[1]);
        const ink = item.textColor ? hex(item.textColor)[2] : (item.color ? text : hex("yellow")[2]);
        if (!defs.some((d) => d.includes("pxd-sticky-shadow"))) {
          defs.push(`<filter id="pxd-sticky-shadow" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="2" stdDeviation="1.5" flood-color="#1c1917" flood-opacity="0.22"/></filter>`);
        }
        body.push(`<rect x="${n1(r.x)}" y="${n1(r.y)}" width="${n1(r.w)}" height="${n1(r.h)}" rx="2" fill="${paper}" filter="url(#pxd-sticky-shadow)"/>`);
        const own = bodies?.get?.(item.uid);
        if (own) body.push(own.render({ x: r.x + 12, y: r.y + 8, w: Math.max(1, r.w - 24), h: Math.max(1, r.h - 16) }, { size, color: ink }));
        else body.push(`<text x="${n1(r.x + 12)}" y="${n1(r.y + size + 8)}" font-size="${size}" fill="${ink}">${esc(shownTitle(item))}</text>`);
      } else if (item.ink) {
        // Poster P4: an ink item draws its strokes (a lift's original has to show the ink earlier lifts placed). A
        // lifted highlighter band is translucent; the raw layer of a lift is drawn only when asked for.
        if (item.lift?.layer !== "raw" || rawInk) {
          const fit = inkFit(item.ink, r);
          const inkTint = item.color || item.ink.color;
          const colour = inkTint ? hex(inkTint)[0] : theme.text;
          const paths = inkSvgPaths(item.ink).map((d) => `<path d="${d}"/>`).join("");
          body.push(`<g transform="translate(${n1(fit.ox)} ${n1(fit.oy)}) scale(${Math.round(fit.s * 10000) / 10000})" fill="${colour}"${item.lift?.layer === "band" ? ' fill-opacity="0.4"' : ""}>${paths}</g>`);
        }
      } else {
        const own = bodies?.get?.(item.uid);
        if (own) body.push(own.render({ x: r.x, y: r.y, w: r.w, h: r.h }, { size, color: theme.text }));
        else body.push(`<text x="${n1(r.x)}" y="${n1(r.y + size)}" font-size="${size}" fill="${theme.text}">${esc(shownTitle(item))}</text>`);
      }
    } else if (item.mind && item.mindLayout) {
      body.push(mindSvg(item, r, { hex, theme, dark, blockText }));
    } else {
      const clip = `pxd-clip-${index}`;
      defs.push(`<clipPath id="${clip}"><rect x="${n1(r.x + 10)}" y="${n1(r.y)}" width="${n1(Math.max(1, r.w - 20))}" height="${n1(r.h)}"/></clipPath>`);
      body.push(`<rect x="${n1(r.x)}" y="${n1(r.y)}" width="${n1(r.w)}" height="${n1(r.h)}" rx="8" fill="${theme.card}" stroke="${item.color ? line : theme.border}" stroke-width="${item.color ? 2 : 1}"/>`);
      const picture = imageHrefOf(item, imageHrefs);
      // Poster P3: a card with a face of its own (a clipping drawn as its page image): the title, then the face.
      const face = faces?.get?.(item.uid) || null;
      if (face) {
        body.push(`<text x="${n1(r.x + 12)}" y="${n1(r.y + 26)}" font-size="14" font-weight="600" fill="${theme.text}" clip-path="url(#${clip})">${esc(face.title || shownTitle(item))}</text>`);
        const b = faceBox(r, face.aspect);
        body.push(face.render({ x: n1(b.x), y: n1(b.y), w: n1(b.w), h: n1(b.h) }));
      } else if (picture) {
        const inset = Number.isFinite(imageInset) ? Math.max(0, imageInset) : 8;
        const ix = r.x + inset;
        const iy = r.y + inset;
        body.push(`<image href="${esc(picture)}" x="${n1(ix)}" y="${n1(iy)}" width="${n1(Math.max(1, r.w - inset * 2))}" height="${n1(Math.max(1, r.h - inset * 2))}" preserveAspectRatio="xMidYMid meet"/>`);
      } else if (bodies?.get?.(item.uid)) {
        const color = item.textColor ? hex(item.textColor)[2] : theme.text;
        body.push(bodies.get(item.uid).render({ x: r.x + 12, y: r.y + 10, w: Math.max(1, r.w - 24), h: Math.max(1, r.h - 14) }, { size: item.fontSize || 14, color, clip: `url(#${clip})` }));
      } else {
        body.push(`<text x="${n1(r.x + 12)}" y="${n1(r.y + 26)}" font-size="14" font-weight="600" fill="${theme.text}" clip-path="url(#${clip})">${esc(shownTitle(item))}</text>`);
      }
    }
  }
  if (defs.length) out.push(`<defs>${defs.join("")}</defs>`);
  out.push(...canvas);
  out.push(...under);

  const labels = [];
  for (const { edge, path } of drawnEdges) {
    const stroke = edge.color ? hex(edge.color)[0] : theme.edge;
    const dash = edge.dash === "dashed" || edge.dash === "animated" ? ' stroke-dasharray="6 4"' : "";
    out.push(`<path d="${path.d}" fill="none" stroke="${stroke}" stroke-width="${edge.weight}"${dash}/>`);
    const size = arrowSize(1, edge.weight);
    if (edge.dir === "one" || edge.dir === "two") {
      out.push(`<path d="${arrowHeadPath(path.end, path.endAngle, size)}" fill="${stroke}" stroke="${stroke}" stroke-linejoin="round"/>`);
    }
    if (edge.dir === "two") {
      out.push(`<path d="${arrowHeadPath(path.start, path.startAngle + Math.PI, size)}" fill="${stroke}" stroke="${stroke}" stroke-linejoin="round"/>`);
    }
    if (edge.label) {
      const width = edge.label.length * 6.6 + 12;
      labels.push(`<rect x="${n1(path.mid.x - width / 2)}" y="${n1(path.mid.y - 10)}" width="${n1(width)}" height="20" rx="4" ${labelBg} stroke="${stroke}" stroke-width="1"/>`);
      labels.push(`<text x="${n1(path.mid.x)}" y="${n1(path.mid.y + 4)}" font-size="12" text-anchor="middle" fill="${theme.muted}">${esc(edge.label)}</text>`);
    }
  }
  out.push(...labels);
  out.push(...body);
  out.push("</svg>");
  return out.join("\n");
}

// S1-b: a mind map as drawn on the board: curved connectors in the branch colours, the root as a neutral pill, first
// branches as tinted boxes, deeper nodes as text over a coloured underline. Node text is the plain string.
function mindSvg(item, r, { hex, theme, dark, blockText = null }) {
  const L = item.mindLayout;
  const parts = [`<g transform="translate(${n1(r.x - (item.mindDx || 0))} ${n1(r.y - (item.mindDy || 0))})">`];
  const colorOf = (uid) => {
    const c = mindBranchColor(L, uid);
    return c ? hex(c)[0] : theme.border;
  };
  for (const [p, c] of L.links) {
    const depth = L.nodes.get(c)?.depth || 1;
    parts.push(`<path d="${mindLinkPath(L, p, c)}" fill="none" stroke="${colorOf(c)}" stroke-width="${depth === 1 ? 2.5 : 1.5}" stroke-linecap="round"/>`);
  }
  for (const uid of L.order) {
    const n = L.nodes.get(uid);
    const color = colorOf(uid);
    if (n.depth === 0) {
      parts.push(`<rect x="${n1(n.x)}" y="${n1(n.y)}" width="${n1(n.w)}" height="${n1(n.h)}" rx="${n1(n.h / 2)}" fill="${theme.card}" stroke="${theme.border}" stroke-width="2"/>`);
    } else if (n.depth === 1) {
      parts.push(`<rect x="${n1(n.x)}" y="${n1(n.y)}" width="${n1(n.w)}" height="${n1(n.h)}" rx="8" fill="${theme.card}" stroke="${color}" stroke-width="1.5"/>`);
      parts.push(`<rect x="${n1(n.x)}" y="${n1(n.y)}" width="${n1(n.w)}" height="${n1(n.h)}" rx="8" fill="${color}" fill-opacity="${dark ? 0.18 : 0.1}"/>`);
    } else {
      parts.push(`<line x1="${n1(n.x)}" y1="${n1(n.y + n.h - 1)}" x2="${n1(n.x + n.w)}" y2="${n1(n.y + n.h - 1)}" stroke="${color}" stroke-width="2"/>`);
    }
    const anchor = n.depth === 0 ? "middle" : "start";
    const tx = n.depth === 0 ? n.x + n.w / 2 : n.x + 11;
    // Q3: wrapped the way the node is sized, centred on the box.
    // X1-b: a node that holds a block ref shows the referenced text, as Roam renders it on screen.
    const shown = blockText && String(n.string ?? "").includes("((") ? plainText(resolveBlockRefs(n.string, blockText), 400) : n.text;
    const lines = nodeLines(oneLine(shown), n.depth);
    const lh = n.font * 1.35;
    const y0 = n.y + n.h / 2 - ((lines.length - 1) * lh) / 2;
    const spans = lines.length === 1 ? esc(lines[0]) : lines.map((t, i) => `<tspan x="${n1(tx)}" y="${n1(y0 + i * lh)}">${esc(t)}</tspan>`).join("");
    parts.push(`<text x="${n1(tx)}" y="${n1(y0)}" font-size="${n.font}"${n.depth < 2 ? ` font-weight="${n.depth === 0 ? 700 : 600}"` : ""} text-anchor="${anchor}" dominant-baseline="central" fill="${theme.text}">${spans}</text>`);
    if (n.hidden) {
      const vertical = L.mind?.dir === "down";
      const bx = vertical ? n.x + n.w / 2 - 11 : n.x + n.w + 4;
      const by = vertical ? n.y + n.h + 4 : n.y + n.h / 2 - 10;
      parts.push(`<rect x="${n1(bx)}" y="${n1(by)}" width="22" height="20" rx="10" fill="${theme.card}" stroke="${color}" stroke-width="1.5"/>`);
      parts.push(`<text x="${n1(bx + 11)}" y="${n1(by + 10)}" font-size="11" font-weight="600" text-anchor="middle" dominant-baseline="central" fill="${theme.text}">${n.hidden}</text>`);
    }
  }
  parts.push("</g>");
  return parts.join("");
}

// A mind node's box in board units, for an arrow that ends on it; null when the end is the whole item.
function mindNodeRect(item, r, block) {
  const n = block && item?.mind ? item.mindLayout?.nodes?.get(block) : null;
  if (!n) return null;
  return { x: r.x - (item.mindDx || 0) + n.x, y: r.y - (item.mindDy || 0) + n.y, w: n.w, h: n.h };
}

const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

// X1-a (r8): block refs in the Markdown outline. Outside Roam "((uid))" is noise, so the outline prints the referenced
// block's text, two levels deep (resolveBlockRefs, the picture export's rule). An alias keeps only its label; a ref
// that cannot be read, or one deeper than that, prints REF_MARK, never the uid.
export const REF_MARK = "(block reference)";
const MD_REF_RE = /\(\(([\w-]+)\)\)/g;
const MD_ALIAS_RE = /\[([^[\]]*)\]\(\(\(([\w-]+)\)\)\)/g;
// Uids read per level in one export: two bounded reads, never one per line.
export const MD_REF_CAP = 1000;
// R11: how much of a referenced block's tree Copy as outline and the AI read_board print: three levels, 200 blocks.
// The host pull is bounded to the same depth (host.pullTree builds a pattern that deep).
export const MD_KIDS_DEPTH = 3;
export const MD_KIDS_LIMIT = 200;
const MD_OWN_TITLE = new Set(["region-ref", "drawing-ref", "pdf", "highlight"]);
// R10 Y3-5: an embed prints the embedded block's content, never "{{embed: text}}".
const MD_EMBED_RE = /\{\{\s*(?:\[\[)?embed(?:-path|-children)?(?:\]\])?\s*:\s*\(\(([\w-]+)\)\)\s*\}\}/gi;
// A child row of a referenced block: Roam's pull ({":block/string", ":block/children", ":block/order"}) or the host's
// trimmed tree ({ string, children }, already in order).
const kidString = (n) => n?.[":block/string"] ?? n?.string ?? "";
const kidList = (n) => n?.[":block/children"] ?? n?.children ?? [];
const kidsInOrder = (list) => (Array.isArray(list) ? list : [])
  .map((n, i) => ({ n, o: Number.isFinite(n?.[":block/order"]) ? n[":block/order"] : Number.isFinite(n?.order) ? n.order : i }))
  .sort((a, b) => a.o - b.o)
  .map((e) => e.n);

const refUidsIn = (s, into) => {
  const t = String(s ?? "");
  if (!t.includes("((")) return;
  for (const m of t.matchAll(MD_REF_RE)) into.add(m[1]);
};

// The lookup table for one export. blockTexts(uids) gives a Map uid -> string (null when unknown), read in one go;
// level 1 is every ref in the exported strings, level 2 the refs inside those texts. Deeper refs are never read.
function refTable(strings, blockTexts) {
  const table = new Map();
  const read = (uids) => {
    const want = [...uids].filter((u) => !table.has(u)).slice(0, MD_REF_CAP);
    if (!want.length) return [];
    let got = null;
    try { got = blockTexts(want); } catch { got = null; }
    const out = [];
    for (const u of want) {
      const v = got && typeof got.get === "function" ? got.get(u) : null;
      table.set(u, typeof v === "string" ? v : null);
      if (typeof v === "string") out.push(v);
    }
    return out;
  };
  const level1 = new Set();
  for (const s of strings) refUidsIn(s, level1);
  const texts = read(level1);
  const level2 = new Set();
  for (const t of texts) refUidsIn(t, level2);
  read(level2);
  return table;
}

// R10 Y3-5: blockKids(uids) gives a Map uid -> the block's children (pull nodes, nested), read in one go; with it a
// block-reference or embed card prints the whole referenced block, its children under its line like a page card's rows.
// `labels` (a Map, optional) is filled with uid -> the line each card and section prints (the AI read_board titles).
export function boardToMarkdown(board, rects, { blockTexts = null, blockKids = null, labels = null } = {}) {
  const lines = [];
  // Without blockTexts the outline is what it always was.
  let refs = null;
  let wholeKids = null;
  // The uid a card stands for when it is only a block reference or only an embed (a board shortcut is left out later).
  const wholeUid = (item) => {
    if (!item || item.type === "section") return null;
    if (item.kind === "block" && item.target?.uid && !item.title) return item.target.uid;
    return embedRefUid(item.string);
  };
  if (typeof blockTexts === "function") {
    const strings = [];
    const gather = (children) => {
      for (const c of children ?? []) { strings.push(kidString(c)); gather(kidList(c)); }
    };
    for (const item of board.items.values()) { strings.push(item.string); gather(item.content); }
    for (const e of board.edges.values()) if (e.valid) strings.push(e.label);
    if (typeof blockKids === "function") {
      const want = [...new Set([...board.items.values()].map(wholeUid).filter(Boolean))].slice(0, MD_REF_CAP);
      if (want.length) {
        let got = null;
        try { got = blockKids(want); } catch { got = null; }
        wholeKids = new Map();
        for (const u of want) {
          const v = got && typeof got.get === "function" ? got.get(u) : null;
          if (Array.isArray(v) && v.length) { wholeKids.set(u, v); gather(v); }
        }
      }
    }
    refs = refTable(strings, blockTexts);
  }
  const lookup = (uid) => {
    if (board?.items?.get?.(uid)?.ink) return INK_STRING;
    const v = refs?.has(uid) ? refs.get(uid) : null;
    return typeof v === "string" && isInkSnapshotString(v) ? INK_STRING : v;
  };
  const md = (s) => {
    const t = String(s ?? "");
    if (!refs || !t.includes("((")) return t;
    const embeds = t.replace(MD_EMBED_RE, (all, uid) => {
      const v = lookup(uid);
      return typeof v === "string" ? v : REF_MARK;
    });
    return resolveBlockRefs(embeds, lookup).replace(MD_ALIAS_RE, "$1").replace(MD_REF_RE, REF_MARK);
  };
  // { uid, raw } for a card printed as the whole referenced block; null for every other card and a board shortcut.
  const wholeOf = (item) => {
    if (!refs) return null;
    const uid = wholeUid(item);
    if (!uid) return null;
    const raw = lookup(uid);
    if (typeof raw !== "string" || classifyString(raw).kind === "board") return null;
    return { uid, raw };
  };
  // A card's or section's line: a card that is only a block ref (or an embed) shows the referenced block's first line,
  // as every card prints its first line, and the rest of that block goes under it (walk); a title read from a string
  // with refs in it is read again with the refs filled in.
  const shown = (item) => {
    if (item?.ink) return INK_STRING;
    if (!item || !refs) return titleOf(item);
    const string = String(item.string ?? "");
    const whole = wholeOf(item);
    if (whole) return firstLine(md(whole.raw)) || REF_MARK;
    if (item.kind === "block" && item.target?.uid && !item.title) {
      const raw = lookup(item.target.uid);
      if (typeof raw === "string" && classifyString(raw).kind === "board") return parseBoardTitle(raw) || UNTITLED_BOARD;
      return firstLine(md(string)) || REF_MARK;
    }
    // A region, drawing, PDF or highlight card names itself; its target's text is not what the card shows.
    if (!MD_OWN_TITLE.has(item.kind) && string.includes("((") && String(item.title ?? "") === firstLine(string)) {
      return firstLine(md(string)) || item.title || REF_MARK;
    }
    return String(titleOf(item)).replace(MD_ALIAS_RE, "$1").replace(MD_REF_RE, REF_MARK);
  };
  const readingOrder = (uids) => uids
    .map((uid, i) => ({ uid, i, r: rects.get(uid) }))
    .sort((a, b) => (a.r?.y ?? 0) - (b.r?.y ?? 0) || (a.r?.x ?? 0) - (b.r?.x ?? 0) || a.i - b.i)
    .map((e) => e.uid);
  const content = (children, depth) => {
    for (const c of children ?? []) {
      const s = oneLine(md(kidString(c)));
      if (s) lines.push(`${"  ".repeat(depth)}- ${s}`);
      content(kidsInOrder(kidList(c)), depth + 1);
    }
  };
  // R10 Y3-5: the referenced block after its first line: the rest of its text, then its children.
  const wholeRest = (item) => {
    const whole = wholeOf(item);
    if (!whole) return;
    const text = md(whole.raw).split("\n");
    const at = text.findIndex((l) => l.trim() !== "");
    const rest = at < 0 ? "" : oneLine(text.slice(at + 1).join(" "));
    if (rest) lines.push(`  - ${rest}`);
    content(kidsInOrder(wholeKids?.get(whole.uid)), 1);
  };
  // Cards at a level come before that level's sections: Markdown cannot close a heading, so a card read after a
  // section would land under it.
  const walk = (uids) => {
    const ordered = readingOrder(uids);
    const isSection = (uid) => board.items.get(uid)?.type === "section";
    for (const uid of [...ordered.filter((u) => !isSection(u)), ...ordered.filter(isSection)]) {
      const item = board.items.get(uid);
      if (!item) continue;
      if (item.type === "section") {
        if (lines.length) lines.push("");
        lines.push(`${"#".repeat(Math.min(6, item.depth + 1))} ${oneLine(shown(item))}`);
        walk(item.members);
      } else {
        lines.push(`- ${oneLine(shown(item))}`);
        wholeRest(item);
        const kids = [...(item.content ?? [])].sort((a, b) => (a[":block/order"] ?? 0) - (b[":block/order"] ?? 0));
        // A caption card's content is its table's rows: they go back under the {{[[table]]}} line.
        if (item.tableUid) lines.push("  - {{[[table]]}}");
        content(kids, item.tableUid ? 2 : 1);
      }
    }
  };
  walk(board.roots);
  if (labels instanceof Map) for (const item of board.items.values()) labels.set(item.uid, oneLine(shown(item)));
  const edges = [...board.edges.values()].filter((e) => e.valid);
  if (edges.length) {
    if (lines.length) lines.push("");
    lines.push("## Connections");
    for (const e of edges) {
      const a = oneLine(shown(board.items.get(e.from)));
      const b = oneLine(shown(board.items.get(e.to)));
      // R8 M1-e3: one line, like every other resolved string: a label that refers to a block of several lines would
      // otherwise add a heading or list items to the Connections section.
      const label = e.label ? oneLine(md(e.label)) : e.label;
      lines.push(label ? `${a} -> ${label} -> ${b}` : `${a} -> ${b}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

// Nested Roam-pasteable bullet outline of ((uid)) / [[Page]] references (or aliases) in board reading order.
export function boardToRefOutline(board, rects, { alias = false, resolve = null } = {}) {
  if (!board?.items) return "";
  const plan = planOutlineDrop(board, rects, board.roots || [], { alias, resolve });
  return formatRefOutline(plan.nodes);
}
