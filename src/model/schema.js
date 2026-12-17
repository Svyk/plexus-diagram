import { trim, trimEnd } from "../text-fast.js";
import { isShape } from "./shapes.js";
import { isContainerString, parseRegion } from "./regions.js";
import { attrName } from "./attr-model.js";
import { INK_STRING, isInkSnapshotString, readInk, writeInk } from "./ink.js";

export const PLEXUS_KEY = "plexus";
export const SCHEMA_VERSION = 2;
export const PALETTE = ["gray", "red", "orange", "yellow", "green", "teal", "blue", "indigo", "purple", "pink"];
export const ITEM_TYPES = ["card", "section", "text"];
export const DEFAULT_SIZES = { card: { w: 280, h: 160 }, section: { w: 480, h: 320 }, text: { w: 240, h: 48 }, pdf: { w: 240, h: 320 } };
export const PAGE_CARD = { w: 360, h: 480 };
export const MIN_SIZES = { card: { w: 200, h: 80 }, section: { w: 160, h: 100 }, text: { w: 60, h: 24 } };
export const DEFAULT_BOARD_CARD = { w: 320, h: 220 };
export const UNTITLED_BOARD = "Untitled board";
export const FONT_SIZES = [16, 24, 32, 48];
export const CARD_LOOKS = ["block", "card"];
export const TEXT_LOOKS = ["section-note", "sticky"];
export const STICKY_SIZE = { w: 200, h: 200 };
export const STICKY_COLOR = "yellow";
export const SECTION_LOOKS = ["lane", "calendar", "timer"];
const LANE_BANDS_MAX = 16;
export const LANE_AXES = ["horizontal", "vertical"];
export const LANE_SIZE = { horizontal: { w: 960, h: 180 }, vertical: { w: 240, h: 640 } };
export const CARD_FONT_MIN = 10;
export const CARD_FONT_MAX = 48;
export const CARD_FONT_DEFAULT = 14;
export const SECTION_TITLE_MIN = 10;
export const SECTION_TITLE_MAX = 48;
export const SECTION_TITLE_DEFAULT = 18;
export const ALIGNS = ["left", "center", "right", "justify"];
export const EDGE_DEFAULTS = { fromSide: "auto", toSide: "auto", dir: "one", route: "curve", dash: "solid", weight: 1 };
export const EDGE_WEIGHTS = [1, 2, 3, 4];
export const SIDES = ["auto", "top", "right", "bottom", "left"];
export const ARROWS = { one: "→", two: "↔", none: "—" };
export const DIRS = ["one", "two", "none"];
export const ROUTES = ["curve", "straight", "elbow", "around"];
export const DASHES = ["solid", "dashed", "animated"];
export const BOARD_PATTERNS = ["dots", "lines", "cross", "grid", "plain"];
export const DOCK_POSITIONS = ["bottom", "left", "top"];
export const BOARD_TONES = ["paper", ...PALETTE];
export const FIT_PAD = 24;
// Native diagram swatches, stored as lowercase hex. Named 1.2 colors stay names.
export const NATIVE_SWATCHES = [
  "#000000", "#a7b6c2", "#ffffff", "#f55656", "#ff66a1", "#c274c2",
  "#ad99ff", "#48aff0", "#2ee6d6", "#3dcc91", "#ffb366", "#f2b824", "#c99765",
];
// S1-b: a card whose plexus.mind is set is drawn as a mind map of its outline. { dir, spacing, colors }; only the
// keys that differ from the default are stored, so a plain map is `mind: {}`.
export const MIND_MAP_DIRS = Object.freeze(["right", "down"]);
export const MIND_MAP_SPACINGS = Object.freeze(["compact", "normal", "airy"]);
export const MIND_MAP_COLORS = Object.freeze(["branch", "mono"]);
export const DEFAULT_MIND = Object.freeze({ dir: "right", spacing: "normal", colors: "branch" });

// The stored mind as read: true or {} is the default map, null when the card is not a map.
export function readMind(raw) {
  if (raw === true) return { ...DEFAULT_MIND };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return {
    dir: MIND_MAP_DIRS.includes(raw.dir) ? raw.dir : DEFAULT_MIND.dir,
    spacing: MIND_MAP_SPACINGS.includes(raw.spacing) ? raw.spacing : DEFAULT_MIND.spacing,
    colors: MIND_MAP_COLORS.includes(raw.colors) ? raw.colors : DEFAULT_MIND.colors,
  };
}

export function writeMind(mind) {
  const m = readMind(mind && typeof mind === "object" ? mind : true);
  const out = {};
  if (m.dir !== DEFAULT_MIND.dir) out.dir = m.dir;
  if (m.spacing !== DEFAULT_MIND.spacing) out.spacing = m.spacing;
  if (m.colors !== DEFAULT_MIND.colors) out.colors = m.colors;
  return out;
}

export const ITEM_STYLE_KEYS = ["fontSize", "textColor", "align", "fill", "border", "shape", "borderWidth", "borderStyle"];
export const SECTION_STYLE_KEYS = ["titleSize", "titleColor", "titleFill", "areaFill", "border"];

const ARROW_TOKENS = Object.values(ARROWS);
const HEX_RE = /^#[0-9a-f]{6}$/;
const BLOCK_UID_RE = /^[\w-]{1,36}$/;
const blockUid = (v) => (typeof v === "string" && BLOCK_UID_RE.test(v) ? v : undefined);

const intIn = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : undefined);

// Lowercase #rrggbb only. Shorthand, alpha, and named CSS colors are rejected.
export function hexColor(v) {
  if (typeof v !== "string") return undefined;
  const s = trim(v).toLowerCase();
  return HEX_RE.test(s) ? s : undefined;
}

// A 1.2 palette name, or a lowercase hex. Anything else is dropped.
export function styleColor(v) {
  if (PALETTE.includes(v)) return v;
  return hexColor(v);
}

// Board tone: a 1.2 tone name, or a lowercase hex.
export function boardColor(v) {
  if (BOARD_TONES.includes(v)) return v;
  return hexColor(v);
}

// CSS color for a stored style value. Palette names use the existing tokens.
export function cssColor(value, role = "line") {
  if (PALETTE.includes(value)) {
    const part = role === "text" ? "text" : role === "fill" ? "fill" : "line";
    return `var(--pxd-${value}-${part})`;
  }
  return hexColor(value);
}

// amount < 0 darkens toward black, amount > 0 lightens toward white. Result is lowercase hex.
export function shadeHex(hex, amount) {
  const h = hexColor(hex);
  if (!h || typeof amount !== "number" || !Number.isFinite(amount)) return undefined;
  const mix = (c) => (amount >= 0 ? c + (255 - c) * amount : c * (1 + amount));
  const chan = (i) => Math.max(0, Math.min(255, Math.round(mix(parseInt(h.slice(i, i + 2), 16)))));
  return `#${[1, 3, 5].map((i) => chan(i).toString(16).padStart(2, "0")).join("")}`;
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

export function plainKeys(value) {
  if (Array.isArray(value)) return value.map(plainKeys);
  if (isObject(value)) {
    const out = {};
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      out[k.charCodeAt(0) === 58 ? k.slice(1) : k] = plainKeys(value[k]);
    }
    return out;
  }
  return value;
}

const COLON_PLEXUS_KEY = `:${PLEXUS_KEY}`;
// SW5-B: plainKeys(props)[PLEXUS_KEY] without copying the rest of the props (the last of `plexus` / `:plexus` wins,
// as it did in the copy).
export function readPlexus(props) {
  if (!isObject(props)) return null;
  let plexus;
  const keys = Object.keys(props);
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    if (k === PLEXUS_KEY || k === COLON_PLEXUS_KEY) plexus = props[k];
  }
  return isObject(plexus) ? plainKeys(plexus) : null;
}

export function mergePropsForWrite(props, plexus) {
  const out = isObject(props) ? plainKeys(props) : {};
  if (plexus == null) delete out[PLEXUS_KEY];
  else out[PLEXUS_KEY] = plainKeys(plexus);
  return out;
}

export function normalizeItemLayout(plexus) {
  const p = isObject(plexus) ? plexus : {};
  const num = (v) => (isNum(v) ? v : undefined);
  const type = ITEM_TYPES.includes(p.type) ? p.type : "card";
  const section = type === "section";
  return {
    type,
    x: num(p.x),
    y: num(p.y),
    w: num(p.w),
    h: num(p.h),
    color: styleColor(p.color),
    collapsed: p.collapsed === true ? true : p.collapsed === false ? false : undefined,
    // Sections use titleSize. Cards and text take an integer 10–48 (text used to be the four steps only).
    fontSize: section ? undefined : intIn(p.fontSize, CARD_FONT_MIN, CARD_FONT_MAX),
    pinned: p.pinned === true,
    locked: p.locked === true ? true : undefined,
    focus: type === "card" && Array.isArray(p.focus)
      ? (() => {
          const out = [...new Set(p.focus.filter((u) => typeof u === "string" && u.trim()).map((u) => u.trim()))].slice(0, 500);
          return out.length ? out : undefined;
        })()
      : undefined,
    min: type === "text" && p.look === "sticky" && p.min === true ? true : undefined,
    kids: type === "card" && p.kids === true ? true : undefined,
    // R6: a whiteboard shortcut card ({{[[embed]]: ((board))}}); kept so a deleted target still reads as a shortcut.
    shortcut: type === "card" && p.shortcut === true ? true : undefined,
    // E3: true = the height was set by hand and stays; false = automatic (follows the text on edit exit, both ways);
    // missing (every card from before E3) = grows with its text but never shrinks.
    fixedH: !section && typeof p.fixedH === "boolean" ? p.fixedH : undefined,
    fit: p.fit === false ? false : undefined,
    keepOrder: section && p.keepOrder === true ? true : undefined,
    look: type === "text"
      ? (TEXT_LOOKS.includes(p.look) ? p.look : undefined)
      : type === "section"
        ? (SECTION_LOOKS.includes(p.look) ? p.look : undefined)
        : (CARD_LOOKS.includes(p.look) ? p.look : undefined),
    axis: type === "section" && p.look === "lane"
      ? (p.axis === "vertical" ? "vertical" : "horizontal")
      : undefined,
    attr: type === "section" && p.look === "lane" && typeof p.attr === "string" && p.attr.trim() ? p.attr.trim() : undefined,
    bands: type === "section" && p.look === "lane" && typeof p.attr === "string" && p.attr.trim() && Array.isArray(p.bands)
      ? p.bands.filter((v) => typeof v === "string" && v.trim()).slice(0, LANE_BANDS_MAX)
      : undefined,
    textColor: section ? undefined : styleColor(p.textColor),
    align: section || !ALIGNS.includes(p.align) ? undefined : p.align,
    fill: section ? undefined : styleColor(p.fill),
    border: styleColor(p.border),
    titleSize: section ? intIn(p.titleSize, SECTION_TITLE_MIN, SECTION_TITLE_MAX) : undefined,
    titleColor: section ? styleColor(p.titleColor) : undefined,
    titleFill: section ? styleColor(p.titleFill) : undefined,
    areaFill: section ? styleColor(p.areaFill) : undefined,
    shape: type === "text" && isShape(p.shape) ? p.shape : undefined,
    // S1-a: a shape's border width (thin is the default and is not stored) and dashed style.
    borderWidth: type === "text" && isShape(p.shape) && (p.borderWidth === "regular" || p.borderWidth === "thick") ? p.borderWidth : undefined,
    borderStyle: type === "text" && isShape(p.shape) && p.borderStyle === "dashed" ? "dashed" : undefined,
    landmark: p.landmark === true ? true : undefined,
    glyph: p.landmark === true ? (clampGlyph(p.glyph) || undefined) : undefined,
    // M is the detail default and is omitted. S and L are the only stored sizes. landmark:false is never stored.
    size: p.landmark === true && (p.size === "S" || p.size === "L") ? p.size : undefined,
    mind: type === "card" ? (readMind(p.mind) || undefined) : undefined,
    // R11 HEP-10: a pen drawing (model/ink.js). Text items only: they are frameless.
    ink: type === "text" ? (readInk(p.ink) || undefined) : undefined,
  };
}

// Board-level section defaults. titleSize 18 is the default and is omitted. Unknown keys are dropped.
export function normalizeSectionDefaults(raw) {
  const p = isObject(raw) ? raw : {};
  const out = {};
  const ts = intIn(p.titleSize, SECTION_TITLE_MIN, SECTION_TITLE_MAX);
  if (ts !== undefined && ts !== SECTION_TITLE_DEFAULT) out.titleSize = ts;
  for (const k of ["titleColor", "titleFill", "areaFill", "border"]) {
    const c = styleColor(p[k]);
    if (c) out[k] = c;
  }
  return out;
}

// Notes with no stored look are plain blocks. Page, ref, image and board cards stay cards.
export function cardLook(kind, stored) {
  if (CARD_LOOKS.includes(stored)) return stored;
  return kind === "note" ? "block" : "card";
}

// New note cards record the setting. Other kinds omit look and stay cards.
export function lookForNewString(string, preferred) {
  if (classifyString(string).kind !== "note") return undefined;
  return preferred === "card" ? "card" : "block";
}

const round1 = (n) => Math.round(n * 10) / 10;

// One emoji is one element. Two is the cap. Stored only while the item is a landmark.
function clampGlyph(v) {
  const chars = Array.from(trim(String(v ?? "")));
  if (!chars.length) return "";
  return chars.slice(0, 2).join("");
}

export function serializeItemLayout(layout) {
  const l = isObject(layout) ? layout : {};
  const out = {};
  if (l.type && l.type !== "card") out.type = l.type;
  for (const k of ["x", "y", "w", "h"]) if (isNum(l[k])) out[k] = round1(l[k]);
  const color = styleColor(l.color);
  if (color) out.color = color;
  if (l.collapsed === true) out.collapsed = true;
  const type = ITEM_TYPES.includes(l.type) ? l.type : "card";
  if (type === "section") {
    const ts = intIn(l.titleSize, SECTION_TITLE_MIN, SECTION_TITLE_MAX);
    if (ts !== undefined && ts !== SECTION_TITLE_DEFAULT) out.titleSize = ts;
    for (const k of ["titleColor", "titleFill", "areaFill", "border"]) {
      const c = styleColor(l[k]);
      if (c) out[k] = c;
    }
  } else {
    const fs = intIn(l.fontSize, CARD_FONT_MIN, CARD_FONT_MAX);
    // 14 is the card default, so a card with no custom size stores nothing. Text keeps every size, including 24.
    if (fs !== undefined && !(type === "card" && fs === CARD_FONT_DEFAULT)) out.fontSize = fs;
    const textColor = styleColor(l.textColor);
    if (textColor) out.textColor = textColor;
    if (ALIGNS.includes(l.align)) out.align = l.align;
    const fill = styleColor(l.fill);
    if (fill) out.fill = fill;
    const border = styleColor(l.border);
    if (border) out.border = border;
  }
  if (l.v === SCHEMA_VERSION) out.v = SCHEMA_VERSION;
  if (l.pinned === true) out.pinned = true;
  if (l.locked === true) out.locked = true;
  if (type === "card" && Array.isArray(l.focus)) {
    const focus = [...new Set(l.focus.filter((u) => typeof u === "string" && u.trim()).map((u) => u.trim()))].slice(0, 500);
    if (focus.length) out.focus = focus;
  }
  if (type === "text" && l.look === "sticky" && l.min === true) out.min = true;
  if (type === "card" && l.kids === true) out.kids = true;
  if (type === "card" && l.shortcut === true) out.shortcut = true;
  if (type !== "section" && typeof l.fixedH === "boolean") out.fixedH = l.fixedH;
  if (l.type === "section" && l.fit === false) out.fit = false;
  if (l.type === "section" && l.keepOrder === true) out.keepOrder = true;
  if (type === "text") {
    if (TEXT_LOOKS.includes(l.look)) out.look = l.look;
    if (isShape(l.shape)) {
      // 3.55.0 knows the rounded rectangle as "rounded" and erases ids it does not know on its next layout write, so
      // this one new kind is stored under its old name (the reader maps "rounded" back to roundedRectangle).
      out.shape = l.shape === "roundedRectangle" ? "rounded" : l.shape;
      if (l.borderWidth === "regular" || l.borderWidth === "thick") out.borderWidth = l.borderWidth;
      if (l.borderStyle === "dashed") out.borderStyle = "dashed";
    }
  } else if (type === "section" && SECTION_LOOKS.includes(l.look)) {
    out.look = l.look;
    if (l.look === "lane") {
      out.axis = l.axis === "vertical" ? "vertical" : "horizontal";
      // PXD-11: the bound attribute and the band order seen at bind.
      if (typeof l.attr === "string" && l.attr.trim()) {
        out.attr = l.attr.trim();
        const bands = Array.isArray(l.bands) ? l.bands.filter((v) => typeof v === "string" && v.trim()).slice(0, LANE_BANDS_MAX) : [];
        if (bands.length) out.bands = bands;
      }
    }
  } else if (CARD_LOOKS.includes(l.look)) out.look = l.look;
  if (BOARD_PATTERNS.includes(l.bg)) out.bg = l.bg;
  const tone = boardColor(l.bgColor);
  if (tone) out.bgColor = tone;
  if (type === "card" && readMind(l.mind)) out.mind = writeMind(l.mind);
  if (type === "text") {
    const ink = writeInk(l.ink);
    if (ink) out.ink = ink;
  }
  if (l.landmark === true) {
    out.landmark = true;
    const glyph = clampGlyph(l.glyph);
    if (glyph) out.glyph = glyph;
    if (l.size === "S" || l.size === "L") out.size = l.size;
  }
  return out;
}

// A nested board is a card block whose own props carry `v: 2` next to its layout.
export function withBoardMarker(plexus, on) {
  const base = isObject(plexus) ? plainKeys(plexus) : {};
  if (on) {
    delete base.native;
    return { ...base, v: SCHEMA_VERSION };
  }
  delete base.v;
  delete base.bg;
  delete base.bgColor;
  delete base.bgImage;
  delete base.lodZoom;
  delete base.dock;
  return { ...base, native: true };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// Roam daily-note page title for a local date, e.g. "September 29th, 2026".
export function dailyPageTitle(date) {
  const d = date instanceof Date ? date : new Date(date);
  const day = d.getDate();
  const suffix = day >= 11 && day <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[day % 10] ?? "th");
  return `${MONTHS[d.getMonth()]} ${day}${suffix}, ${d.getFullYear()}`;
}

export function cleanVia(points) {
  if (!Array.isArray(points)) return [];
  const out = [];
  for (const p of points) {
    const x = Number(p?.x);
    const y = Number(p?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    out.push({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
    if (out.length >= 8) break;
  }
  return out;
}

export function normalizeEdge(plexus) {
  const p = isObject(plexus) ? plexus : {};
  const pick = (v, list, def) => (list.includes(v) ? v : def);
  const via = cleanVia(p.via);
  return {
    from: typeof p.from === "string" ? p.from : "",
    to: typeof p.to === "string" ? p.to : "",
    fromSide: pick(p.fromSide, SIDES, EDGE_DEFAULTS.fromSide),
    toSide: pick(p.toSide, SIDES, EDGE_DEFAULTS.toSide),
    dir: pick(p.dir, DIRS, EDGE_DEFAULTS.dir),
    route: pick(p.route, ROUTES, EDGE_DEFAULTS.route),
    dash: pick(p.dash, DASHES, EDGE_DEFAULTS.dash),
    weight: EDGE_WEIGHTS.includes(p.weight) ? p.weight : EDGE_DEFAULTS.weight,
    color: styleColor(p.color),
    ...(blockUid(p.fromBlock) ? { fromBlock: p.fromBlock } : {}),
    ...(blockUid(p.toBlock) ? { toBlock: p.toBlock } : {}),
    ...(via.length ? { via } : {}),
    // Margin notes BE: the graph link this edge wrote at once (source block, target block), and a span end's words.
    ...(blockUid(p.graphFrom) && blockUid(p.graphTo) ? { graphFrom: p.graphFrom, graphTo: p.graphTo } : {}),
    ...(blockUid(p.toBlock) && edgeQuote(p.toQuote) ? { toQuote: edgeQuote(p.toQuote) } : {}),
  };
}

// A span end's words: one line, whitespace runs as one space, at most 500 characters. "" when none.
export function edgeQuote(v) {
  if (typeof v !== "string") return "";
  const t = v.replace(/\s+/g, " ").trim();
  return t.length > 0 && t.length <= 500 ? t : "";
}

export function serializeEdge(edge) {
  const e = isObject(edge) ? edge : {};
  const out = { type: "edge", from: e.from, to: e.to };
  for (const k of ["fromSide", "toSide", "dir", "route", "dash", "weight"]) {
    if (e[k] !== undefined && e[k] !== EDGE_DEFAULTS[k]) out[k] = e[k];
  }
  const color = styleColor(e.color);
  if (color) out.color = color;
  if (blockUid(e.fromBlock)) out.fromBlock = e.fromBlock;
  if (blockUid(e.toBlock)) out.toBlock = e.toBlock;
  const via = cleanVia(e.via);
  if (via.length) out.via = via;
  if (blockUid(e.graphFrom) && blockUid(e.graphTo)) {
    out.graphFrom = e.graphFrom;
    out.graphTo = e.graphTo;
  }
  if (blockUid(e.toBlock) && edgeQuote(e.toQuote)) out.toQuote = edgeQuote(e.toQuote);
  return out;
}

// True when `s` is exactly one `[[...]]` group with balanced nesting.
function isSingleWikiRef(s) {
  if (!s.startsWith("[[") || !s.endsWith("]]") || s.length < 5) return false;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s.startsWith("[[", i)) { depth++; i++; }
    else if (s.startsWith("]]", i)) {
      depth--; i++;
      if (depth === 0 && i !== s.length - 1) return false;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

const LONE_MD_IMG_RE = /^!\[((?:\[(?:[^\[\]]|\[[^\[\]]*\])*\]|[^\[\]])*)\]\(\s*((?:[^()\s`]|\([^()\s`]*\))+)(?:\s+(?:"[^"\r\n]*"|'[^'\r\n]*'))?\s*\)$/;

export function parseLoneImage(s) {
  const m = LONE_MD_IMG_RE.exec(trim(String(s ?? "")));
  return m ? { alt: m[1] || "", url: m[2] || "" } : null;
}

export function classifyString(s) {
  const t = trim(String(s ?? ""));
  if (isSingleWikiRef(t)) return { kind: "page", title: t.slice(2, -2) };
  if (t.startsWith("#[[") && isSingleWikiRef(t.slice(1))) return { kind: "page", title: t.slice(3, -2) };
  const tag = /^#([^\s[\]#]+)$/.exec(t);
  if (tag) return { kind: "page", title: tag[1] };
  const block = /^\(\(([\w-]+)\)\)$/.exec(t);
  if (block) return { kind: "block", refUid: block[1] };
  if (/^\{\{(\[\[)?diagram/i.test(t)) return { kind: "board" };
  if (/^\{\{\s*(?:\[\[pdf\]\]|pdf)\s*:/.test(t)) return { kind: "pdf" };
  if (LONE_MD_IMG_RE.test(t)) return { kind: "image" };
  if (isContainerString(t)) return { kind: "regions" };
  if (parseRegion(t)) return { kind: "region" };
  return { kind: "note" };
}

const BOARD_REF_RE = /^\s*\{\{\s*(?:\[\[diagram\]\]|diagram)\s*(:)?\s*\(\(([\w-]{1,64})\)\)((?:[^{}]|\{\{[^{}]*\}\})*)\}\}/i;

// The leading `{{diagram ((uid))}}` token: `diagram` or `[[diagram]]`, an optional colon, one block ref and optional
// title text. Anything after the closing `}}` is ignored. null for every other board string.
export function parseBoardRef(s) {
  const m = BOARD_REF_RE.exec(String(s ?? ""));
  return m ? { uid: m[2], title: trim(m[3]), colon: m[1] === ":" } : null;
}

export function parseBoardTitle(s) {
  const m = /^\s*\{\{\s*(?:\[\[)?diagram(?:\]\])?\s*:([\s\S]*?)\}\}\s*$/i.exec(String(s ?? ""));
  if (m) return trim(m[1]);
  const ref = parseBoardRef(s);
  return ref && !ref.colon ? ref.title : "";
}

const cleanBoardTitle = (title) => trim(String(title ?? "").replace(/\s*[\r\n]+\s*/g, " ").split("}}").join(""));

export function boardString(title) {
  return `{{[[diagram]]:${cleanBoardTitle(title) || UNTITLED_BOARD}}}`;
}

// Rewrites only the leading `{{[[diagram]]:...}}` token; the `[[diagram]]` or `diagram` form and any trailing text stay.
export function setBoardTitle(s, title) {
  const cur = String(s ?? "");
  const ref = parseBoardRef(cur);
  if (ref && !ref.colon) {
    const r = /^(\s*\{\{\s*(?:\[\[diagram\]\]|diagram))\s*(\(\([\w-]{1,64}\)\))(?:[^{}]|\{\{[^{}]*\}\})*\}\}/i.exec(cur);
    const clean = cleanBoardTitle(title);
    return `${r[1]} ${r[2]}${clean ? ` ${clean}` : ""}}}${cur.slice(r[0].length)}`;
  }
  const m = /^(\s*\{\{\s*(?:\[\[)?diagram(?:\]\])?)\s*(?::[^}]*)?\}\}/i.exec(cur);
  if (!m) return boardString(title);
  return `${m[1]}:${cleanBoardTitle(title) || UNTITLED_BOARD}}}${cur.slice(m[0].length)}`;
}

// The title to show for a board string: never a raw `((uid))`. An empty title or a bare ref shows the first line of the
// block it points at; a ref inside a longer title is replaced the same way.
export function boardLabel(s, resolve) {
  const line = (uid) => {
    let text = null;
    try { text = typeof resolve === "function" ? resolve(uid) : null; } catch { text = null; }
    return typeof text === "string" ? firstLine(text) : "";
  };
  const title = parseBoardTitle(s);
  const bare = /^\(\(([\w-]+)\)\)$/.exec(title);
  if (bare) return line(bare[1]) || UNTITLED_BOARD;
  if (title === "") {
    const ref = parseBoardRef(s);
    return (ref && line(ref.uid)) || UNTITLED_BOARD;
  }
  const out = trim(title.replace(/\(\(([\w-]+)\)\)/g, (_, uid) => line(uid)).replace(/\s+/g, " "));
  return out || UNTITLED_BOARD;
}

export function isUntitledBoard(title) {
  const t = trim(String(title ?? "")).toLowerCase();
  return t === "" || t === UNTITLED_BOARD.toLowerCase();
}

// PXD-29: the canvas paints the same titles on every zoom step. The cache stays off unless a view turns it
// on (speed flag stepSettle). This file does not import settings.
let plainCacheOn = () => false;
const plainCache = new Map();
const PLAIN_CACHE_MAX = 4000;
export function setPlainTextCache(fn) {
  plainCacheOn = typeof fn === "function" ? fn : () => false;
  if (!plainCacheOn()) plainCache.clear();
}

export function plainText(s, max = 200) {
  const raw = String(s ?? "");
  let use = false;
  try { use = plainCacheOn() === true; } catch { use = false; }
  const key = use ? `${max}\u0000${raw}` : "";
  if (use) {
    const hit = plainCache.get(key);
    if (hit !== undefined) return hit;
  }
  let t = raw;
  t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, "");
  t = t.replace(/\[([^[\]]*)\]\(\(\([\w-]+\)\)\)/g, "$1");
  t = t.replace(/\[([^[\]]*)\]\([^)]*\)/g, "$1");
  t = t.replace(/\(\([\w-]+\)\)/g, "");
  t = t.replace(/\{\{[^}]*\}\}/g, "");
  let prev;
  do {
    prev = t;
    t = t.replace(/#?\[\[([^[\]]*)\]\]/g, "$1");
  } while (t !== prev);
  t = t.replace(/(^|\s)#([^\s#]+)/g, "$1$2");
  t = t.replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/\^\^(.+?)\^\^/g, "$1")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/`([^`]*)`/g, "$1");
  t = trim(t.replace(/\s+/g, " "));
  if (t.length > max) t = `${trimEnd(t.slice(0, Math.max(0, max - 1)))}…`;
  if (use) {
    if (plainCache.size >= PLAIN_CACHE_MAX) plainCache.clear();
    plainCache.set(key, t);
  }
  return t;
}

export function firstLine(s) {
  const line = String(s ?? "").split("\n").find((l) => trim(l) !== "");
  return line === undefined ? "" : plainText(line);
}

// Text to show for a card outside the canvas. Ref cards use the first line of the block they point at,
// image cards their alt text, so lists and graphs never show "((uid))" or markdown.
export function itemLabel(item, resolve) {
  if (item?.ink) return INK_STRING;
  const own = trim(String(item?.title ?? ""));
  if (own) return own;
  if (item?.kind === "block" && item.target?.uid) {
    let text = null;
    try { text = typeof resolve === "function" ? resolve(item.target.uid) : null; } catch { text = null; }
    if (typeof text === "string") {
      if (isInkSnapshotString(text)) return INK_STRING;
      if (classifyString(text).kind === "board") return parseBoardTitle(text) || "Untitled board";
      const line = firstLine(text);
      if (line) return line;
    }
    return "Block reference";
  }
  if (item?.kind === "image") {
    const alt = /^\s*!\[([^\]]*)\]/.exec(String(item.string ?? ""));
    return trim(alt?.[1]) || "Image";
  }
  return "";
}

export function semanticRef(item) {
  const t = item?.target;
  if (t?.kind === "page") return `[[${t.title}]]`;
  // A PDF card that links the PDF's page names the page: a ((pdf)) ref would mount a reader in the outline.
  if (t?.kind === "block" && t.page) return `[[${t.page}]]`;
  if (t?.kind === "block") return `((${t.refUid ?? t.uid}))`;
  return `((${item?.uid}))`;
}

export function edgeString({ srcRef, dstRef, dir = "one", label = "", srcBlock, dstBlock }) {
  if (blockUid(srcBlock)) srcRef = `((${srcBlock}))`;
  if (blockUid(dstBlock)) dstRef = `((${dstBlock}))`;
  const a = ARROWS[dir] ?? ARROWS.one;
  return label ? `${srcRef} ${a} ${label} ${a} ${dstRef}` : `${srcRef} ${a} ${dstRef}`;
}

// Fix R4 (live L2): an arrow string read by its own refs, `<ref> <arrow> [<label> <arrow>] <ref>`, or null when it is
// not that shape. The label is shown and rewritten without touching either end, even when an end no longer names the
// card the arrow's props point at (that card moved into a nested board).
const EDGE_REF = String.raw`(?:\(\([\w-]{1,36}\)\)|\[\[(?:(?!\]\])[^\n])+\]\])`;
const EDGE_ARROW = `(${ARROW_TOKENS.join("|")})`;
const EDGE_HEAD_RE = new RegExp(`^(${EDGE_REF}) ${EDGE_ARROW} `);
const EDGE_REF_RE = new RegExp(`^${EDGE_REF}$`);
const EDGE_TAIL_RE = new RegExp(`^([\\s\\S]*) ${EDGE_ARROW} (${EDGE_REF})$`);

export function splitEdgeString(s) {
  const str = trim(String(s ?? ""));
  const head = EDGE_HEAD_RE.exec(str);
  if (!head) return null;
  const rest = str.slice(head[0].length);
  if (EDGE_REF_RE.test(rest)) return { src: head[1], a1: head[2], label: "", a2: head[2], dst: rest };
  const tail = EDGE_TAIL_RE.exec(rest);
  if (!tail || !trim(tail[1])) return null;
  return { src: head[1], a1: head[2], label: trim(tail[1]), a2: tail[2], dst: tail[3] };
}

// The same arrow string with a new label: both ends and both arrows stay byte for byte. Null when the string is not
// an arrow string (the caller builds a fresh one).
export function relabelEdgeString(s, label) {
  const p = splitEdgeString(s);
  if (!p) return null;
  const text = trim(String(label ?? ""));
  return text ? `${p.src} ${p.a1} ${text} ${p.a2} ${p.dst}` : `${p.src} ${p.a1} ${p.dst}`;
}

export function parseEdgeLabel(s, srcRef, dstRef) {
  const str = trim(String(s ?? ""));
  if (srcRef && dstRef) {
    // SW5-B: `${srcRef} ${a} ` and ` ${b} ${dstRef}` matched in place (no prefix, suffix or rest strings).
    const sl = srcRef.length;
    let at = -1;
    if (str.startsWith(srcRef) && str.charCodeAt(sl) === 32) {
      for (let i = 0; i < ARROW_TOKENS.length; i += 1) {
        const a = ARROW_TOKENS[i];
        if (str.startsWith(a, sl + 1) && str.charCodeAt(sl + 1 + a.length) === 32) { at = sl + 2 + a.length; break; }
      }
    }
    if (at >= 0) {
      const dl = dstRef.length;
      const len = str.length;
      if (len - at === dl && str.startsWith(dstRef, at)) return "";
      if (str.endsWith(dstRef) && str.charCodeAt(len - dl - 1) === 32) {
        for (let i = 0; i < ARROW_TOKENS.length; i += 1) {
          const b = ARROW_TOKENS[i];
          const cut = len - dl - 2 - b.length;
          if (cut >= at && str.startsWith(b, cut + 1) && str.charCodeAt(cut) === 32) return trim(str.slice(at, cut));
        }
      }
    }
  }
  const split = splitEdgeString(str);
  if (split) return split.label;
  let out = str;
  for (const token of [srcRef, dstRef, ...ARROW_TOKENS]) {
    if (token) out = out.split(token).join(" ");
  }
  return trim(out.replace(/\s+/g, " "));
}

export function colorForLabel(label) {
  if (label == null || label === "" || label === "mentions") return "gray";
  let h = 0x811c9dc5;
  const str = String(label);
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return PALETTE[1 + (h % 9)];
}

export function attrNameOf(s) {
  if (typeof s !== "string") return null;
  if (s.indexOf("::") === -1) return null;
  return attrName(s);
}
