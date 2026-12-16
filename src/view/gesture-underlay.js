import { lodFonts } from "../model/geometry.js";
import { notedSpeedFlags } from "../settings.js";
import { isShape, traceShape } from "../model/shapes.js";
import { mindBranchColor, mindLinkPath } from "../model/mind-tree.js";

// While the camera moves on a big board, no shell or edge joins the DOM: each attach dirtied the board for a style
// recalc of 1,000-3,500 elements and a page hit test (PhD main board at map zoom: pan p95 184-215 ms; with no
// attach in the gesture frames, 33 ms). Items that are not in the DOM yet show as plain boxes and their edges as
// hairlines on one canvas inside the world, drawn once when the gesture starts; the world transform carries it.
// The settle attaches the real shells over the boxes.
// W4-A: 4,096 (was 2,048). On a 1,567 px Retina view at map zoom 0.28 the view alone was ~1,960 bitmap px, so the
// pad collapsed to VIEW_PAD_MIN and a pan left the window every ~200 px (7-8 full redraws a second). The pixel ratio
// stays capped at 1.25, so a bitmap is at most 4,096 x 4,096 and on a 16:10 view usually far less.
const MAX_SIDE = 4096;
// E2-1 (perf2): with `view`, only a window around the view is drawn (the view plus VIEW_PAD of it on each side), so the
// bitmap keeps the zoom's resolution: a whole PhD board at zoom 0.3 is ~5,000 screen px across, and capped at
// MAX_SIDE it was upscaled 2.5x (blurry blocks while zooming toward the map tier). covers() tells the view when the
// camera has left that window or zoomed past what the bitmap can show sharply, and it draws again (fills only).
const VIEW_PAD = 0.75;
const VIEW_PAD_MIN = 0.15;
const REUSE_MIN = 0.3;
const SHARP_UPSCALE = 1.35;
// Card titles on the map and detail looks: only at a readable size, at most this many cards (the ones in view).
const TITLE_MIN_PX = 8;
const TITLE_MAX_CARDS = 400;
const PALETTE = ["gray", "red", "orange", "yellow", "green", "teal", "blue", "indigo", "purple", "pink"];

const centreOf = (r) => [r.x + r.w / 2, r.y + r.h / 2];
// Link descriptors to [x1, y1, x2, y2] segments; one that is neither shape, or not finite, is dropped.
function linkSegments(links) {
  if (!Array.isArray(links) || !links.length) return [];
  const out = [];
  for (const link of links) {
    let seg = null;
    if (Array.isArray(link)) {
      const [a, b] = link;
      if (a && b) seg = [...centreOf(a), ...centreOf(b)];
    } else if (link && typeof link === "object" && "x1" in link) {
      seg = [link.x1, link.y1, link.x2, link.y2];
    }
    if (seg && seg.every(Number.isFinite)) out.push(seg);
  }
  return out;
}

export function createGestureUnderlay({ doc, world, root, before = null } = {}) {
  let canvas = null;
  let shown = false;
  let colorCache = null;
  let lastItems = [];
  let lastUids = null;
  let drawn = null;
  // Probe (E3): bitmap redraws and reallocations (each one is a raster and an upload in the browser).
  const counts = { draws: 0, resizes: 0, measures: 0, layouts: 0, colorReads: 0, fits: 0 };

  // SW5-A: dropColors (every html/body class change) marks the cache stale; the next read compares a cheap theme
  // signature (theme classes and inline theme tokens, no computed style) and reads the CSS variables again only when it
  // moved. A zoom or pan burst that also flips an unrelated body class no longer re-reads 40 variables per draw.
  let colorStale = false;
  let colorSig = "";
  const THEME_TOKEN = /dark|light|theme|mode|colou?r|palette/i;
  const themeTokens = (node) => {
    const cls = typeof node?.className === "string" ? node.className : (node?.getAttribute?.("class") || "");
    if (!cls) return "";
    let out = "";
    for (const name of cls.split(/\s+/)) if (name && THEME_TOKEN.test(name)) out += `${name},`;
    return out;
  };
  const themeSig = () => {
    let sig = "";
    try {
      sig += themeTokens(root);
      sig += `|${themeTokens(doc?.documentElement)}|${themeTokens(doc?.body)}|`;
      const st = root?.style;
      if (st?.getPropertyValue) for (const name of ["--pxd-card", "--pxd-text", "--pxd-bg", "--pxd-muted", "--pxd-border"]) sig += `${st.getPropertyValue(name) || ""};`;
    } catch { sig = `x${Math.random()}`; }
    return sig;
  };
  const colors = () => {
    if (colorCache && colorStale) {
      const sig = themeSig();
      colorStale = false;
      if (sig !== colorSig) { colorCache = null; colorSig = sig; }
    }
    if (colorCache) return colorCache;
    if (!colorSig) colorSig = themeSig();
    counts.colorReads += 1;
    const read = (name, fallback) => {
      let v = "";
      try { v = root?.style?.getPropertyValue?.(name) || ""; } catch { v = ""; }
      if (!v) {
        try { v = doc.defaultView?.getComputedStyle?.(root)?.getPropertyValue?.(name) || ""; } catch { v = ""; }
      }
      return String(v).trim() || fallback;
    };
    colorCache = { card: read("--pxd-card", "rgba(128,128,128,0.35)"), line: read("--pxd-muted", "rgba(128,128,128,0.6)") };
    return colorCache;
  };
  // The overview tier reads a coloured card by its line colour (extension.css, overview tier); the rest are the card
  // colour with a hairline border. Read once per theme (dropColors).
  const paletteColors = () => {
    const c = colors();
    if (c.palette) return c;
    const read = (name, fallback) => {
      let v = "";
      try { v = root?.style?.getPropertyValue?.(name) || ""; } catch { v = ""; }
      if (!v) {
        try { v = doc.defaultView?.getComputedStyle?.(root)?.getPropertyValue?.(name) || ""; } catch { v = ""; }
      }
      return String(v).trim() || fallback;
    };
    c.palette = {};
    c.fills = {};
    for (const name of PALETTE) {
      c.palette[name] = read(`--pxd-${name}-line`, c.line);
      const fill = read(`--pxd-${name}-fill`, "");
      c.fills[name] = !fill || fill === "transparent" || /^rgba\([^)]*,\s*0\)$/.test(fill) ? "" : fill;
    }
    c.accent = read("--pxd-accent", "hsl(175 80% 30%)");
    c.border = read("--pxd-border", c.line);
    c.borderStrong = read("--pxd-border-strong", c.border);
    c.text = read("--pxd-text", "#1f2937");
    c.texts = {};
    for (const name of PALETTE) c.texts[name] = read(`--pxd-${name}-text`, c.text);
    let family = "";
    try { family = doc.defaultView?.getComputedStyle?.(root)?.fontFamily || ""; } catch { family = ""; }
    c.family = family || "sans-serif";
    return c;
  };

  const hide = () => {
    shown = false;
    drawn = null;
    lastItems = [];
    lastUids = null;
    if (canvas && canvas.style.display !== "none") canvas.style.display = "none";
  };

  // items: [{ uid, rect }] that have no shell in the DOM; edges: [[rectA, rectB]] for edges not in the DOM.
  // styled + tier (E, styledUnderlay): the boxes are drawn the way the cards look on that tier, so a shell that
  // attaches over its box does not change colour (the plain grey boxes read as cards vanishing on a coloured board).
  // links (W4-A): derived links that are not in the DOM, as [rectA, rectB] (centre to centre, like edges) or
  // { x1, y1, x2, y2 } in world px. Painted as faint hairlines under the edges.
  const draw = ({ items = [], edges = [], links = [], zoom = 1, dpr = 1, styled = false, tier = "overview", view = null } = {}) => {
    let segs = linkSegments(links);
    if (!items.length && !edges.length && !segs.length) { hide(); return 0; }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    // W7 Z1-5: indexed loops; the destructuring and the [a, b] pair made an iterator and an array per edge per draw.
    for (let i = 0; i < items.length; i += 1) { const r = items[i].rect; x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h); }
    for (let i = 0; i < edges.length; i += 1) {
      const e = edges[i];
      for (let k = 0; k < 2; k += 1) { const r = e[k]; x0 = Math.min(x0, r.x + r.w / 2); y0 = Math.min(y0, r.y + r.h / 2); x1 = Math.max(x1, r.x + r.w / 2); y1 = Math.max(y1, r.y + r.h / 2); }
    }
    for (let i = 0; i < segs.length; i += 1) { const g = segs[i]; const ax = g[0], ay = g[1], bx = g[2], by = g[3]; x0 = Math.min(x0, ax, bx); y0 = Math.min(y0, ay, by); x1 = Math.max(x1, ax, bx); y1 = Math.max(y1, ay, by); }
    const cx0 = x0, cy0 = y0, cx1 = x1, cy1 = y1;
    const want = zoom * Math.min(dpr, 1.25);
    // E2-1: a board bigger than the bitmap at this zoom draws the window around the view only.
    const windowed = Boolean(view) && ((x1 - x0) * want > MAX_SIDE || (y1 - y0) * want > MAX_SIDE);
    if (windowed) {
      // E3-1: the pad shrinks (to VIEW_PAD_MIN) so the window fits MAX_SIDE at the zoom's resolution. With the full pad a
      // 1,400 px view was 3,066 bitmap px wide, capped to 2,048: upscaled 1.5x at once, so covers() said "not sharp"
      // on every frame and a zoom burst redrew the whole bitmap each frame (QA4 B zoom-in: a 2,048 px raster per tick).
      const padOf = (side) => Math.max(VIEW_PAD_MIN, Math.min(VIEW_PAD, (MAX_SIDE / want / side - 1) / 2));
      const px = view.w * padOf(view.w), py = view.h * padOf(view.h);
      x0 = Math.max(x0, view.x - px); y0 = Math.max(y0, view.y - py);
      x1 = Math.min(x1, view.x + view.w + px); y1 = Math.min(y1, view.y + view.h + py);
      if (!(x1 > x0 && y1 > y0)) { x0 = view.x; y0 = view.y; x1 = view.x + view.w; y1 = view.y + view.h; }
    }
    let w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
    const scale = Math.max(0.01, Math.min(want, MAX_SIDE / w, MAX_SIDE / h));
    // E3-1: a bitmap that already holds this window at this scale is reused (the window grows to fill it, which only
    // covers more). Reallocating a 2,048 px bitmap at each zoom step was a fresh texture each time.
    // W4-A: within a pixel counts (a windowed bitmap is ~MAX_SIDE / want world px at every zoom, and ceil made it
    // 3,500 one step and 3,501 the next: a reallocation per zoom step).
    let reuse = false;
    if (canvas && canvas.width + 1 >= w * scale && canvas.height + 1 >= h * scale && w * scale * h * scale >= REUSE_MIN * canvas.width * canvas.height) {
      reuse = true;
      const gw = canvas.width / scale - w, gh = canvas.height / scale - h;
      x0 -= gw / 2; y0 -= gh / 2; w += gw; h += gh;
    }
    // W4-A: a whole-board bitmap that has to grow (a zoom-in) grows by two sharp steps at once, so the next redraw
    // reuses it. With MAX_SIDE 4,096 a board stays whole through more zoom steps, each one a reallocation.
    if (!reuse && canvas && !windowed && (w * scale > canvas.width || h * scale > canvas.height)) {
      const g = Math.min(SHARP_UPSCALE * SHARP_UPSCALE, MAX_SIDE / (w * scale), MAX_SIDE / (h * scale));
      if (g > 1) {
        const gw = w * (g - 1), gh = h * (g - 1);
        x0 -= gw / 2; y0 -= gh / 2; w += gw; h += gh;
      }
    }
    if (windowed) {
      const box = { x: x0, y: y0, w, h };
      items = items.filter((item) => { const r = item.rect; return r.x < box.x + box.w && r.x + r.w > box.x && r.y < box.y + box.h && r.y + r.h > box.y; });
      edges = edges.filter((e) => {
        const a = e[0], b = e[1];
        const ax = a.x + a.w / 2, ay = a.y + a.h / 2, bx = b.x + b.w / 2, by = b.y + b.h / 2;
        return Math.max(ax, bx) >= box.x && Math.min(ax, bx) <= box.x + box.w && Math.max(ay, by) >= box.y && Math.min(ay, by) <= box.y + box.h;
      });
      segs = segs.filter((g) => { const ax = g[0], ay = g[1], bx = g[2], by = g[3]; return Math.max(ax, bx) >= box.x && Math.min(ax, bx) <= box.x + box.w && Math.max(ay, by) >= box.y && Math.min(ay, by) <= box.y + box.h; });
      // W4-A: nothing in the window. A blank bitmap would be a raster and an upload for nothing.
      if (!items.length && !edges.length && !segs.length) { hide(); return 0; }
    }
    // Colours before the canvas exists. getComputedStyle after create/insert/size forced layout in the shell frame.
    const c = styled ? paletteColors() : colors();
    if (!canvas) {
      canvas = doc.createElement("canvas");
      canvas.className = "pxd-underlay";
      canvas.setAttribute("aria-hidden", "true");
      world.insertBefore(canvas, (typeof before === "function" ? before() : before) || world.firstChild);
    }
    const bw = reuse ? canvas.width : Math.min(MAX_SIDE, Math.max(1, Math.ceil(w * scale - 1e-9)));
    const bh = reuse ? canvas.height : Math.min(MAX_SIDE, Math.max(1, Math.ceil(h * scale - 1e-9)));
    if (!reuse) {
      const gw = bw / scale - w, gh = bh / scale - h;
      x0 -= gw / 2; y0 -= gh / 2; w += gw; h += gh;
    }
    if (canvas.width !== bw || canvas.height !== bh) counts.resizes += 1;
    if (canvas.width !== bw) canvas.width = bw;
    if (canvas.height !== bh) canvas.height = bh;
    canvas.style.cssText = `position:absolute;left:${x0}px;top:${y0}px;width:${w}px;height:${h}px;pointer-events:none;`;
    let ctx = null;
    try { ctx = canvas.getContext?.("2d") || null; } catch { ctx = null; }
    if (!ctx) { hide(); return 0; }
    try {
      paint(ctx, { items, edges, links: segs, c, scale, x0, y0, bw, bh, w, h, styled, tier, zoom, view });
    } catch {
      // A context that cannot draw shows nothing, the way the board looked before the underlay.
      hide();
      return 0;
    }
    counts.draws += 1;
    canvas.style.display = "";
    shown = true;
    lastItems = items;
    lastUids = null;
    drawn = { x: x0, y: y0, w, h, scale, want, whole: !windowed, cx0, cy0, cx1, cy1 };
    return items.length;
  };
  // E2-1: whether the bitmap still shows `view` at `zoom` sharply (inside the drawn window, not upscaled past
  // SHARP_UPSCALE). A whole-board bitmap drawn at the zoom's own resolution covers any pan.
  const covers = (view, zoom, dpr = 1) => {
    if (!shown || !drawn || !view) return shown;
    // Measured against the resolution it was drawn for: a view wider than MAX_SIDE device px is capped whatever we do,
    // and redrawing it each frame gains nothing.
    if (zoom * Math.min(dpr, 1.25) > drawn.want * SHARP_UPSCALE) return false;
    if (drawn.whole) return true;
    const eps = 0.5 / drawn.scale;
    // W7 Z1-5 (wheelNoAlloc): the part of the view past the drawn content (a view over the board's edge) is blank on
    // any redraw, so only the view's overlap with the content has to lie in the window. Off, a view over the edge
    // never fit the window (it stops at the content) and every wheel event redrew the whole bitmap.
    if (wheelNoAllocOn() && Number.isFinite(drawn.cx0)) {
      const vx0 = Math.max(view.x, drawn.cx0), vy0 = Math.max(view.y, drawn.cy0);
      const vx1 = Math.min(view.x + view.w, drawn.cx1), vy1 = Math.min(view.y + view.h, drawn.cy1);
      if (!(vx1 > vx0 && vy1 > vy0)) return true;
      return vx0 >= drawn.x - eps && vy0 >= drawn.y - eps && vx1 <= drawn.x + drawn.w + eps && vy1 <= drawn.y + drawn.h + eps;
    }
    return view.x >= drawn.x - eps && view.y >= drawn.y - eps && view.x + view.w <= drawn.x + drawn.w + eps && view.y + view.h <= drawn.y + drawn.h + eps;
  };
  // The uids of the boxes on the canvas now (the paint audit).
  const drawnUids = () => {
    if (!shown) return new Set();
    if (!lastUids) lastUids = new Set(lastItems.map((item) => item.uid));
    return lastUids;
  };

  // C2, the overview tier: items [{ uid, rect, color, dim, hit, selected }] (cards with no shell in the DOM), edges
  // [[rectA, rectB]] (edges not in the DOM). One fill per colour group, one stroke per outline kind, hairline edges.
  // look (E3-4): the tier the zoom shows; map or detail draws the card look (fill, border, radius, titles).
  const drawOverview = ({ items = [], edges = [], links = [], zoom = 1, dpr = 1, view = null, look = "overview" } = {}) => {
    if (!items.length && !edges.length && !links?.length) { hide(); return 0; }
    return draw({ items, edges, links, zoom, dpr, styled: true, tier: look === "map" || look === "detail" ? look : "overview", view });
  };

  // Map and detail tiers: a card is --pxd-card under its palette fill, with a 1px border in its line colour
  // (--pxd-border-strong for an uncoloured card) and an 8px radius (extension.css .pxd-item).
  // S1-b: a mind map on the canvas tiers is its tree (connectors in branch colours, node boxes), not a card box.
  // The connectors of one layout, one Path2D per branch colour. A layout object is rebuilt when its tree changes, so
  // the paths are kept with it and a pan or zoom repaint builds none.
  const mindPaths = new WeakMap();
  const mindLinkGroups = (L, Path) => {
    let groups = mindPaths.get(L);
    if (groups) return groups;
    const byName = new Map();
    for (const [p, k] of L.links) {
      const name = mindBranchColor(L, k) || "";
      byName.set(name, (byName.get(name) || "") + mindLinkPath(L, p, k));
    }
    groups = [...byName].map(([name, d]) => ({ name, path: new Path(d) }));
    mindPaths.set(L, groups);
    return groups;
  };
  const paintMinds = (ctx, minds, c) => {
    const round = typeof ctx.roundRect === "function";
    const Path = globalThis.Path2D;
    for (const { rect, mind } of minds) {
      const L = mind.layout;
      const ox = rect.x - (mind.dx || 0);
      const oy = rect.y - (mind.dy || 0);
      ctx.lineWidth = 1.5;
      if (typeof Path === "function" && typeof ctx.translate === "function") {
        ctx.save?.();
        ctx.translate(ox, oy);
        for (const { name, path } of mindLinkGroups(L, Path)) {
          ctx.strokeStyle = name && c.palette?.[name] ? c.palette[name] : c.borderStrong;
          ctx.stroke(path);
        }
        ctx.restore?.();
      } else {
        for (const [p, k] of L.links) {
          const name = mindBranchColor(L, k);
          ctx.strokeStyle = name && c.palette?.[name] ? c.palette[name] : c.borderStrong;
          const a = L.nodes.get(p);
          const b = L.nodes.get(k);
          ctx.beginPath();
          ctx.moveTo(ox + a.x + a.w / 2, oy + a.y + a.h / 2);
          ctx.lineTo(ox + b.x + b.w / 2, oy + b.y + b.h / 2);
          ctx.stroke();
        }
      }
      ctx.fillStyle = c.card;
      ctx.strokeStyle = c.borderStrong;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const uid of L.order) {
        const n = L.nodes.get(uid);
        if (n.depth > 1) continue;
        const r = n.depth === 0 ? n.h / 2 : 8;
        if (round) ctx.roundRect(ox + n.x, oy + n.y, n.w, n.h, r); else ctx.rect(ox + n.x, oy + n.y, n.w, n.h);
      }
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = c.borderStrong;
      for (const uid of L.order) {
        const n = L.nodes.get(uid);
        if (n.depth > 1) ctx.fillRect?.(ox + n.x, oy + n.y + n.h - 2, n.w, 2);
      }
    }
  };
  const paintCards = (ctx, { items: all, c, scale, tier = "detail", zoom = 1, view = null, win = null }) => {
    let items = all;
    if (all.some((item) => item.mind)) {
      paintMinds(ctx, all.filter((item) => item.mind), c);
      items = all.filter((item) => !item.mind);
    }
    const round = typeof ctx.roundRect === "function";
    // A shaped text item draws its outline (shapes.js), so the far tiers show a diamond as a diamond.
    const shapeOf = new Map();
    for (const item of items) if (isShape(item.shape)) shapeOf.set(item.rect, item.shape);
    const shape = (r) => {
      const named = shapeOf.size ? shapeOf.get(r) : undefined;
      if (named) { if (typeof ctx.moveTo === "function") { ctx.moveTo(r.x, r.y); traceShape(ctx, r, named); } else ctx.rect(r.x, r.y, r.w, r.h); return; }
      if (round) ctx.roundRect(r.x, r.y, r.w, r.h, 8); else ctx.rect(r.x, r.y, r.w, r.h);
    };
    ctx.globalAlpha = 1;
    ctx.fillStyle = c.card;
    ctx.beginPath();
    for (let i = 0; i < items.length; i += 1) shape(items[i].rect);
    ctx.fill();
    const fills = new Map();
    const lines = new Map();
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const name = item.color && c.palette?.[item.color] ? item.color : "";
      const fill = name ? c.fills[name] : "";
      if (fill) { if (!fills.has(fill)) fills.set(fill, []); fills.get(fill).push(item.rect); }
      const line = name ? c.palette[name] : c.borderStrong;
      if (!lines.has(line)) lines.set(line, []);
      lines.get(line).push(item.rect);
    }
    // The map tile fades its palette fill in from the top (extension.css map tier gradient); half reads the same.
    for (const [fill, rects] of fills) {
      ctx.fillStyle = fill;
      ctx.globalAlpha = tier === "map" ? 0.5 : 1;
      ctx.beginPath();
      for (let i = 0; i < rects.length; i += 1) shape(rects[i]);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;
    for (const [line, rects] of lines) {
      ctx.strokeStyle = line;
      ctx.beginPath();
      for (let i = 0; i < rects.length; i += 1) shape(rects[i]);
      ctx.stroke();
    }
    paintTitles(ctx, { items, c, tier, zoom, view, win });
    ctx.lineWidth = 1 / scale;
  };
  // The card header a shell shows on this tier (extension.css): 600 weight, 12 px side and 6 px top padding, the
  // palette's text colour; the map tile wraps up to three lines at --pxd-map-font, detail is one 13 px line.
  // Below a readable size the title and a detail card's body are drawn as text-coloured bars ("greeked"): a zoom-out
  // burst at detail drew dark boxes with a faint border on a dark board, which read as a blank frame (QA3 C #9-#26).
  // Fitted title lines for one font and width. stepSettle keeps them: a zoom step at the same font was measuring
  // every title again (plainText and the binary search showed up in the zoom profile).
  const titleLines = new Map();
  const TITLE_LINE_MAX = 2000;
  const cacheTitles = () => { try { return notedSpeedFlags().stepSettle !== false; } catch { return false; } };
  // WS3: each zoom step is a new map font, so the line cache missed on every step and the fitting ran measureText in a
  // word loop and a binary search for up to 400 titles (paintTitles: 452 ms self time in a zoom-button burst). With
  // stepSettle on, a text's width is estimated from per-character advances measured once per font family (normalised
  // to 1 px of font size); only a width within EST_SLACK of the limit is measured for real, so a line breaks where the
  // measured fit would have broken it. Text with combining marks, joiners or astral characters is always measured.
  const EST_SLACK = 0.04;
  const ADVANCE_MAX = 4096;
  const advancesByFamily = new Map();
  const WORD_MAX = 8192;
  const wordsByFamily = new Map();
  const ESTIMATE_OFF = /[\u0300-\u036f\u200b-\u200f\u20d0-\u20ff\ufe00-\ufe0f\ud800-\udfff]/;
  // W7 Z1-2: per font family, texts measured once (in ems), word estimates in ems, and each title's fits by ratio range.
  const wheelNoAllocOn = () => { try { return notedSpeedFlags().wheelNoAlloc !== false; } catch { return false; } };
  const fitCacheOn = () => { try { return notedSpeedFlags().titleFitCache !== false; } catch { return false; } };
  const emTextsByFamily = new Map();
  const emWordsByFamily = new Map();
  const fittedByFamily = new Map();
  const EM_TEXT_MAX = 16384;
  const FIT_TITLES_MAX = 8192;
  const FIT_ENTRIES_MAX = 12;
  // win (W4-A): the drawn window. Cards in the view get their titles first, then the ones in the pad around it (up to
  // TITLE_MAX_CARDS), so a card that slides in from the pad during a pan is not a blank box until the settle.
  const paintTitles = (ctx, { items, c, tier, zoom, view, win = null }) => {
    const font = tier === "map" ? lodFonts(zoom).map : 13;
    const lines = tier === "map" ? 3 : 1;
    const lineH = font * 1.2;
    if (font * zoom < TITLE_MIN_PX || typeof ctx.fillText !== "function") { paintGreek(ctx, { items, c, tier, font, lines, lineH }); return; }
    if (tier === "detail") paintGreek(ctx, { items, c, tier, font, lines, lineH, bodyOnly: true });
    ctx.font = `600 ${font}px ${c.family}`;
    ctx.textBaseline = "top";
    const cached = cacheTitles();
    const canMeasure = typeof ctx.measureText === "function";
    const measure = (text) => { counts.measures += 1; return ctx.measureText(text).width; };
    let advances = null;
    if (cached && canMeasure) {
      advances = advancesByFamily.get(c.family);
      if (!advances) { advances = new Map(); advancesByFamily.set(c.family, advances); }
    }
    // Width of `text` at this font from the advances (a new character is measured once).
    const estimate = (text) => {
      let w = 0;
      for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        let a = advances.get(ch);
        if (a === undefined) {
          a = measure(ch) / font;
          if (!Number.isFinite(a) || a < 0) a = 0.55;
          if (advances.size >= ADVANCE_MAX) advances.clear();
          advances.set(ch, a);
        }
        w += a;
      }
      return w * font;
    };
    // Whether `text` fits `width`: measured when there is no estimate or the estimate is near the limit.
    const fits = (text, width) => {
      if (!canMeasure) return true;
      if (!advances || ESTIMATE_OFF.test(text)) return measure(text) <= width;
      const e = estimate(text);
      if (e <= width * (1 - EST_SLACK)) return true;
      if (e > width * (1 + EST_SLACK)) return false;
      return measure(text) <= width;
    };
    const fit = (text, width) => {
      if (fits(text, width)) return text;
      let lo = 0, hi = text.length;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (fits(`${text.slice(0, mid)}…`, width)) lo = mid; else hi = mid - 1; }
      return `${text.slice(0, lo)}…`;
    };
    // SW5-A: with the advances, a line's estimate is the sum of its words' (cached per family, in em) and a space's,
    // so adding a word costs one addition instead of walking the whole line again. Same decision as fits(): only an
    // estimate within EST_SLACK of the limit is measured.
    let wordEms = null;
    if (advances) {
      wordEms = wordsByFamily.get(c.family);
      if (!wordEms) { wordEms = new Map(); wordsByFamily.set(c.family, wordEms); }
    }
    const wordEm = (word) => {
      let e = wordEms.get(word);
      if (e === undefined) {
        e = estimate(word) / font;
        if (wordEms.size >= WORD_MAX) wordEms.clear();
        wordEms.set(word, e);
      }
      return e;
    };
    const layout = (title, width, room) => {
      counts.layouts += 1;
      const words = title.split(/\s+/);
      const out = [];
      let row = 0;
      let line = "";
      const additive = Boolean(wordEms) && canMeasure && !ESTIMATE_OFF.test(title);
      const space = additive ? wordEm(" ") : 0;
      let lineEm = 0;
      const fitsNext = (next, nextEm) => {
        if (!additive) return fits(next, width);
        const e = nextEm * font;
        if (e <= width * (1 - EST_SLACK)) return true;
        if (e > width * (1 + EST_SLACK)) return false;
        return measure(next) <= width;
      };
      for (let i = 0; i < words.length && row < room; i += 1) {
        const next = line ? `${line} ${words[i]}` : words[i];
        const nextEm = additive ? (line ? lineEm + space + wordEm(words[i]) : wordEm(words[i])) : 0;
        if (!line || fitsNext(next, nextEm)) { line = next; lineEm = nextEm; continue; }
        const last = row === room - 1;
        out.push(last ? fit(`${line} ${words.slice(i).join(" ")}`, width) : line);
        row += 1;
        line = last ? "" : words[i];
        lineEm = last || !additive ? 0 : wordEm(words[i]);
        if (last) break;
      }
      if (line && row < room) out.push(fit(line, width));
      return out;
    };
    // SW5-A: the advances are in em, so a wrap depends on width / font (in ems) and the row count, not on the font
    // size. Keyed by the em width (1/8 em buckets), a zoom step that changes the map font reuses every wrapped title
    // (keyed by font, each zoom click missed on all 1,579 cards of the stress board: 290 ms self time).
    // W7 Z1-2 (speed flag titleFitCache, with stepSettle): fitted in ems. Every decision compares a width in ems (an
    // estimate from the advances, or a text measured once and divided by its font) with width / font, so a title's
    // lines depend only on that ratio. Each fit records the range of ratios over which every one of its decisions comes
    // out the same; a later paint whose ratio falls in that range draws the same lines without fitting. The 1/8 em
    // bucket above missed on every rail step (a new map font each step) and was cleared every few steps on the stress
    // board (2,000 entries for 1,539 titles): paintTitles was 491 ms self time in a rail-zoom run.
    if (advances && fitCacheOn()) {
      const fam = c.family;
      let emTexts = emTextsByFamily.get(fam);
      if (!emTexts) { emTexts = new Map(); emTextsByFamily.set(fam, emTexts); }
      let fitted = fittedByFamily.get(fam);
      if (!fitted) { fitted = new Map(); fittedByFamily.set(fam, fitted); }
      let emWords = emWordsByFamily.get(fam);
      if (!emWords) { emWords = new Map(); emWordsByFamily.set(fam, emWords); }
      // The advances summed, in ems (font-free: no multiplication by the font).
      const estimateEm = (text) => {
        let w = 0;
        for (let i = 0; i < text.length; i += 1) {
          const ch = text[i];
          let a = advances.get(ch);
          if (a === undefined) {
            a = measure(ch) / font;
            if (!Number.isFinite(a) || a < 0) a = 0.55;
            // A cleared table measures again at another font: the kept fits rest on the old values.
            if (advances.size >= ADVANCE_MAX) { advances.clear(); fitted.clear(); emWords.clear(); }
            advances.set(ch, a);
          }
          w += a;
        }
        return w;
      };
      const wordEmOf = (word) => {
        let e = emWords.get(word);
        if (e === undefined) {
          e = estimateEm(word);
          if (emWords.size >= WORD_MAX) emWords.clear();
          emWords.set(word, e);
        }
        return e;
      };
      const measuredEm = (text) => {
        let e = emTexts.get(text);
        if (e === undefined) {
          e = measure(text) / font;
          if (emTexts.size >= EM_TEXT_MAX) { emTexts.clear(); fitted.clear(); }
          emTexts.set(text, e);
        }
        return e;
      };
      // One fit at `ratio` (width / font). lo and hi bound the ratios at which every decision it made comes out the
      // same: each decision is "ratio >= t" for a threshold t, tested in that form so the bounds are exact.
      const layoutEm = (title, ratio, room) => {
        let lo = -Infinity;
        let hi = Infinity;
        // e: the estimate in ems, or null (no estimate: always measured). Same three regions as fits() above.
        const check = (e, text) => {
          if (e !== null) {
            const sure = e / (1 - EST_SLACK);
            if (ratio >= sure) { if (sure > lo) lo = sure; return true; }
            const never = e / (1 + EST_SLACK);
            if (!(ratio >= never)) { if (never < hi) hi = never; return false; }
            const m = measuredEm(text);
            if (ratio >= m) { const t = m > never ? m : never; if (t > lo) lo = t; return true; }
            const t = m < sure ? m : sure;
            if (t < hi) hi = t;
            return false;
          }
          const m = measuredEm(text);
          if (ratio >= m) { if (m > lo) lo = m; return true; }
          if (m < hi) hi = m;
          return false;
        };
        const fitsEm = (text) => check(ESTIMATE_OFF.test(text) ? null : estimateEm(text), text);
        const fitEm = (text) => {
          if (fitsEm(text)) return text;
          let a = 0, b = text.length;
          while (a < b) { const mid = (a + b + 1) >> 1; if (fitsEm(`${text.slice(0, mid)}…`)) a = mid; else b = mid - 1; }
          return `${text.slice(0, a)}…`;
        };
        const words = title.split(/\s+/);
        const out = [];
        let row = 0;
        let line = "";
        const additive = !ESTIMATE_OFF.test(title);
        const space = additive ? wordEmOf(" ") : 0;
        let lineEm = 0;
        for (let i = 0; i < words.length && row < room; i += 1) {
          const next = line ? `${line} ${words[i]}` : words[i];
          const nextEm = additive ? (line ? lineEm + space + wordEmOf(words[i]) : wordEmOf(words[i])) : 0;
          if (!line || (additive ? check(nextEm, next) : fitsEm(next))) { line = next; lineEm = nextEm; continue; }
          const last = row === room - 1;
          out.push(last ? fitEm(`${line} ${words.slice(i).join(" ")}`) : line);
          row += 1;
          line = last ? "" : words[i];
          lineEm = last || !additive ? 0 : wordEmOf(words[i]);
          if (last) break;
        }
        if (line && row < room) out.push(fitEm(line));
        return { room, lo, hi, lines: out };
      };
      const fitTitle = (title, width, room) => {
        const ratio = width / font;
        let entries = fitted.get(title);
        if (entries) {
          for (let i = 0; i < entries.length; i += 1) {
            const hit = entries[i];
            if (hit.room === room && ratio >= hit.lo && ratio < hit.hi) return hit.lines;
          }
        }
        counts.layouts += 1;
        counts.fits += 1;
        const out = layoutEm(title, ratio, room);
        if (!entries) {
          if (fitted.size >= FIT_TITLES_MAX) fitted.clear();
          entries = [];
          fitted.set(title, entries);
        }
        // Two ranges that give the same lines and touch are one range with those lines (each held for every ratio in it).
        for (let i = 0; i < entries.length; i += 1) {
          const e = entries[i];
          if (e.room !== room || e.lo > out.hi || out.lo > e.hi || e.lines.length !== out.lines.length) continue;
          let same = true;
          for (let k = 0; k < out.lines.length && same; k += 1) same = e.lines[k] === out.lines[k];
          if (!same) continue;
          if (out.lo < e.lo) e.lo = out.lo;
          if (out.hi > e.hi) e.hi = out.hi;
          return e.lines;
        }
        if (entries.length >= FIT_ENTRIES_MAX) entries.shift();
        entries.push(out);
        return out.lines;
      };
      return paintTitleLines(ctx, { items, c, view, win, font, lines, lineH, laidOut: fitTitle });
    }
    const laidOut = (title, width, room) => {
      if (!cached) return layout(title, width, room);
      const key = `${Math.round((width / font) * 8)}|${room}|${title}`;
      const hit = titleLines.get(key);
      if (hit) return hit;
      const out = layout(title, width, room);
      if (titleLines.size >= TITLE_LINE_MAX) titleLines.clear();
      titleLines.set(key, out);
      return out;
    };
    return paintTitleLines(ctx, { items, c, view, win, font, lines, lineH, laidOut });
  };
  const meets = (r, box) => r.x < box.x + box.w && r.x + r.w > box.x && r.y < box.y + box.h && r.y + r.h > box.y;
  const paintTitleLines = (ctx, { items, c, view, win, font, lines, lineH, laidOut }) => {
    let n = 0;
    // One pass: false when TITLE_MAX_CARDS is reached.
    // SW5-A: the view test and the width test run before any string work, and fillStyle is set only when the colour
    // changes (a canvas fillStyle write parses the colour every time).
    let lastFill = null;
    const pass = (inPass) => {
      lastFill = null;
      for (const item of items) {
        if (item.cover) continue;
        const r = item.rect;
        if (!inPass(r)) continue;
        const width = r.w - 24;
        if (width <= font) continue;
        const raw = item.title;
        if (!raw) continue;
        const title = typeof raw === "string" ? raw.trim() : String(raw).trim();
        if (!title) continue;
        if (++n > TITLE_MAX_CARDS) return false;
        const name = item.color && c.texts?.[item.color] ? item.color : "";
        const fill = name ? c.texts[name] : c.text;
        if (fill !== lastFill) { ctx.fillStyle = fill; lastFill = fill; }
        const room = Math.max(1, Math.min(lines, Math.floor((r.h - 12) / lineH)));
        const drawn = laidOut(title, width, room);
        for (let row = 0; row < drawn.length; row += 1) ctx.fillText(drawn[row], r.x + 12, r.y + 6 + row * lineH);
      }
      return true;
    };
    if (!view) { pass(() => true); return; }
    if (!pass((r) => meets(r, view))) return;
    if (win) pass((r) => !meets(r, view) && meets(r, win));
  };

  const paintGreek = (ctx, { items, c, tier, font, lines, lineH, bodyOnly = false }) => {
    const charW = font * 0.55;
    for (const item of items) {
      if (item.cover) continue;
      const r = item.rect;
      const width = r.w - 24;
      if (width <= 0) continue;
      const name = item.color && c.texts?.[item.color] ? item.color : "";
      ctx.fillStyle = name ? c.texts[name] : c.text;
      if (!bodyOnly) {
        const title = String(item.title || "").trim();
        if (title) {
          ctx.globalAlpha = 0.55;
          const room = Math.max(1, Math.min(lines, Math.floor((r.h - 12) / lineH)));
          let left = title.length * charW;
          for (let row = 0; row < room && left > 0; row += 1) {
            const bar = Math.min(width, left);
            ctx.fillRect(r.x + 12, r.y + 6 + row * lineH + font * 0.25, bar, font * 0.6);
            left -= width;
          }
        }
      }
      // A detail card shows its body under a ~32 px header: a few faint lines.
      if (tier === "detail" && r.h > 56) {
        ctx.globalAlpha = 0.22;
        ctx.fillStyle = c.text;
        const rows = Math.min(4, Math.floor((r.h - 44) / 19));
        for (let row = 0; row < rows; row += 1) ctx.fillRect(r.x + 12, r.y + 40 + row * 19, width * (row === rows - 1 ? 0.6 : 0.9 - (row % 2) * 0.08), 6.5);
      }
    }
    ctx.globalAlpha = 1;
  };

  const paintStyled = (ctx, { items, c, scale }) => {
    const groups = new Map();
    const outline = [];
    const marked = [];
    for (const item of items) {
      const fill = item.color && c.palette?.[item.color] ? c.palette[item.color] : c.card;
      const key = `${fill}\0${item.dim ? 1 : 0}`;
      let list = groups.get(key);
      if (!list) { list = { fill, dim: Boolean(item.dim), rects: [] }; groups.set(key, list); }
      list.rects.push(item.rect);
      if (!item.color || !c.palette?.[item.color]) outline.push(item.rect);
      if (item.hit || item.selected) marked.push(item.rect);
    }
    const shapeOf = new Map();
    for (const item of items) if (isShape(item.shape)) shapeOf.set(item.rect, item.shape);
    const canTrace = typeof ctx.moveTo === "function" && typeof ctx.fill === "function";
    const box = (r) => {
      const named = shapeOf.size && canTrace ? shapeOf.get(r) : undefined;
      if (named) { ctx.moveTo(r.x, r.y); traceShape(ctx, r, named); } else ctx.rect(r.x, r.y, r.w, r.h);
    };
    for (const { fill, dim, rects } of groups.values()) {
      ctx.globalAlpha = dim ? 0.25 : 1;
      ctx.fillStyle = fill;
      const shaped = [];
      for (const r of rects) { if (shapeOf.size && canTrace && shapeOf.has(r)) shaped.push(r); else ctx.fillRect(r.x, r.y, r.w, r.h); }
      if (shaped.length) { ctx.beginPath(); for (const r of shaped) box(r); ctx.fill(); }
    }
    if (outline.length) {
      ctx.globalAlpha = 0.8;
      ctx.strokeStyle = c.border;
      ctx.lineWidth = 1 / scale;
      ctx.beginPath();
      for (const r of outline) box(r);
      ctx.stroke();
    }
    if (marked.length) {
      ctx.globalAlpha = 1;
      ctx.strokeStyle = c.accent;
      ctx.lineWidth = 2 / scale;
      ctx.beginPath();
      for (const r of marked) ctx.rect(r.x, r.y, r.w, r.h);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  };

  // R4: a PDF card with a cached cover shows the cover across the card at map and overview (pdf-cover.css P32-1:
  // background-size cover, top centre, paper colour under it). The box draws it too, so the shell that lands on it at
  // the hand-back from the canvas does not pop the cover in. item.cover is a decoded image (the view decodes it).
  const paintCovers = (ctx, items) => {
    if (typeof ctx.drawImage !== "function") return;
    for (const item of items) {
      const img = item.cover;
      const iw = Number(img?.naturalWidth || img?.width) || 0;
      const ih = Number(img?.naturalHeight || img?.height) || 0;
      if (!(iw > 0 && ih > 0)) continue;
      const r = item.rect;
      ctx.save?.();
      if (typeof ctx.roundRect === "function" && typeof ctx.clip === "function") { ctx.beginPath(); ctx.roundRect(r.x, r.y, r.w, r.h, 8); ctx.clip(); }
      if (item.coverFit === "contain") {
        ctx.fillStyle = item.paper || c.card;
        ctx.fillRect(r.x, r.y, r.w, r.h);
        const k = Math.min(r.w / iw, r.h / ih);
        const dw = iw * k, dh = ih * k;
        const dx = r.x + (r.w - dw) / 2, dy = r.y + (r.h - dh) / 2;
        try { ctx.drawImage(img, 0, 0, iw, ih, dx, dy, dw, dh); } catch { /* not decoded */ }
      } else {
        const k = Math.max(r.w / iw, r.h / ih);
        const sw = r.w / k, sh = r.h / k;
        const sx = (iw - sw) / 2;
        ctx.fillStyle = item.paper || "#ffffff";
        ctx.fillRect(r.x, r.y, r.w, r.h);
        try { ctx.drawImage(img, sx, 0, sw, sh, r.x, r.y, r.w, r.h); } catch { /* not decoded */ }
      }
      ctx.restore?.();
    }
  };
  const paint = (ctx, { items, edges, links = [], c, scale, x0, y0, bw, bh, w = bw / scale, h = bh / scale, styled = false, tier = "overview", zoom = 1, view = null }) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, bw, bh);
    ctx.setTransform(scale, 0, 0, scale, -x0 * scale, -y0 * scale);
    // W4-A: derived links under the edges, fainter (.pxd-link__line is a 1.25 px dashed --pxd-line at 0.8).
    if (links.length) {
      ctx.strokeStyle = c.line;
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = Math.max(1 / scale, 0.75);
      ctx.beginPath();
      for (let i = 0; i < links.length; i += 1) {
        const g = links[i];
        ctx.moveTo(g[0], g[1]);
        ctx.lineTo(g[2], g[3]);
      }
      ctx.stroke();
    }
    if (edges.length) {
      ctx.strokeStyle = c.line;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1 / scale;
      ctx.beginPath();
      // W7 Z1-5: indexed (destructuring made an iterator per edge per draw).
      for (let i = 0; i < edges.length; i += 1) {
        const a = edges[i][0], b = edges[i][1];
        ctx.moveTo(a.x + a.w / 2, a.y + a.h / 2);
        ctx.lineTo(b.x + b.w / 2, b.y + b.h / 2);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    if (styled && tier === "overview") { paintStyled(ctx, { items, c, scale }); paintCovers(ctx, items); return; }
    if (styled) { paintCards(ctx, { items, c, scale, tier, zoom, view, win: { x: x0, y: y0, w, h } }); paintCovers(ctx, items); return; }
    ctx.fillStyle = c.card;
    for (const { rect: r } of items) ctx.fillRect(r.x, r.y, r.w, r.h);
  };

  const dispose = () => {
    try { canvas?.remove?.(); } catch { /* gone */ }
    canvas = null;
    shown = false;
    drawn = null;
    lastItems = [];
    lastUids = null;
  };
  const dropColors = () => { if (colorCache) colorStale = true; };

  return { draw, drawOverview, hide, dispose, dropColors, drawnUids, covers, stats: () => ({ ...counts }), isShown: () => shown, element: () => canvas };
}
