// Outlines for text items. geometry.js, the views and the exports call these; this file imports nothing.
// The six shapes from before round 6 (LEGACY_SHAPES) keep their exact path strings and anchors, so old boards draw
// the same. Every newer shape is a list of path commands (M, L, C, Z) built for any width and height: the SVG path,
// the canvas trace, the outline used for arrow anchors and the icon in the gallery all come from the same list.
// Kind names follow Heptabase's (35 kinds, 15 shown first). Stored ids from before round 6 stay readable forever:
// "rounded" draws as roundedRectangle, and nothing rewrites it on open.

// The ids boards stored before round 6.
export const LEGACY_SHAPES = Object.freeze(["rectangle", "rounded", "ellipse", "diamond", "parallelogram", "cylinder"]);
export const SHAPE_ALIASES = Object.freeze({ rounded: "roundedRectangle" });

// The gallery's first three rows (five to a row), then the kinds behind "Show more".
export const SHAPE_COMMON = Object.freeze([
  "rectangle", "roundedRectangle", "ellipse", "diamond", "triangle",
  "hexagon", "parallelogram", "cylinder", "document", "multipleDocuments",
  "predefinedProcess", "terminator", "arrowLeft", "arrowRight", "chevron",
]);
export const SHAPE_MORE = Object.freeze([
  "octagon", "offPageConnector", "trapezoid", "manualInput", "speechBubble",
  "arrowLeftRight", "pentagon", "cloud", "plus", "pointedRight",
  "horizontalCylinder", "internalStorage", "manualOperation", "delay", "storedData",
  "triangleDown", "display", "parallelogramLeft", "folder", "file",
]);
export const SHAPES = Object.freeze([...SHAPE_COMMON, ...SHAPE_MORE]);

export const SHAPE_LABELS = Object.freeze({
  rectangle: "Rectangle", roundedRectangle: "Rounded rectangle", ellipse: "Ellipse", diamond: "Diamond", triangle: "Triangle",
  hexagon: "Hexagon", parallelogram: "Parallelogram", cylinder: "Cylinder", document: "Document", multipleDocuments: "Multiple documents",
  predefinedProcess: "Predefined process", terminator: "Terminator", arrowLeft: "Arrow left", arrowRight: "Arrow right", chevron: "Chevron",
  octagon: "Octagon", offPageConnector: "Off-page connector", trapezoid: "Trapezoid", manualInput: "Manual input", speechBubble: "Speech bubble",
  arrowLeftRight: "Arrow left-right", pentagon: "Pentagon", cloud: "Cloud", plus: "Plus", pointedRight: "Pointed right",
  horizontalCylinder: "Horizontal cylinder", internalStorage: "Internal storage", manualOperation: "Manual operation", delay: "Delay", storedData: "Stored data",
  triangleDown: "Triangle down", display: "Display", parallelogramLeft: "Parallelogram left", folder: "Folder", file: "File",
});

// The kind a stored id draws as ("rounded" → "roundedRectangle"); "" for an unknown id.
export const canonicalShape = (name) => {
  if (typeof name !== "string") return "";
  const c = SHAPE_ALIASES[name] || name;
  return SHAPES.includes(c) ? c : "";
};
// Stored ids count: an old board's "rounded" is a shape.
export const isShape = (name) => canonicalShape(name) !== "";
export const shapeLabel = (name) => SHAPE_LABELS[canonicalShape(name)] || String(name || "");

// Default size per kind on a board, half of Heptabase's (their board units are about twice Plexus's: a Plexus card
// is 280 wide). Seen in Heptabase: rectangle 400×400, ellipse 420×420, diamond 480×480, terminator 520×300,
// file 360×440; the rest follow the same proportions.
export const SHAPE_SIZE_SCALE = 0.5;
const HEPTA_SIZES = {
  rectangle: [400, 400], roundedRectangle: [400, 400], ellipse: [420, 420], diamond: [480, 480], triangle: [440, 400],
  hexagon: [460, 400], parallelogram: [480, 320], cylinder: [360, 440], document: [440, 340], multipleDocuments: [460, 360],
  predefinedProcess: [480, 320], terminator: [520, 300], arrowLeft: [480, 280], arrowRight: [480, 280], chevron: [480, 300],
  octagon: [420, 420], offPageConnector: [360, 400], trapezoid: [480, 320], manualInput: [480, 320], speechBubble: [480, 340],
  arrowLeftRight: [520, 280], pentagon: [420, 400], cloud: [520, 360], plus: [400, 400], pointedRight: [480, 300],
  horizontalCylinder: [520, 300], internalStorage: [400, 400], manualOperation: [480, 320], delay: [440, 320], storedData: [480, 320],
  triangleDown: [440, 400], display: [500, 320], parallelogramLeft: [480, 320], folder: [440, 360], file: [360, 440],
};
export function shapeDefaultSize(name) {
  const [w, h] = HEPTA_SIZES[canonicalShape(name)] || HEPTA_SIZES.rectangle;
  return { w: Math.round(w * SHAPE_SIZE_SCALE), h: Math.round(h * SHAPE_SIZE_SCALE) };
}

// Border width steps and the dashed style (Heptabase's thin, regular, thick). Thin and solid are the defaults.
export const SHAPE_BORDER_WIDTHS = Object.freeze({ thin: 2, regular: 3, thick: 6 });
export const SHAPE_BORDER_STYLES = Object.freeze(["solid", "dashed"]);
export const shapeStrokeWidth = (borderWidth) => SHAPE_BORDER_WIDTHS[borderWidth] || SHAPE_BORDER_WIDTHS.thin;
// A dash pattern that scales with the stroke ("" for solid).
export const shapeDash = (borderStyle, borderWidth) => {
  if (borderStyle !== "dashed") return "";
  const sw = shapeStrokeWidth(borderWidth);
  return `${sw * 3} ${sw * 2}`;
};

const n = (v) => {
  const r = Math.round(v * 10) / 10;
  return Object.is(r, -0) ? 0 : r;
};

const box = (rect) => {
  const x = rect?.x || 0;
  const y = rect?.y || 0;
  const w = rect?.w || 0;
  const h = rect?.h || 0;
  return { x, y, w, h, cx: x + w / 2, cy: y + h / 2, right: x + w, bottom: y + h };
};

const skewOf = (w) => Math.min(Math.max(0, w) * 0.18, 28);

const cylinderRy = (h) => Math.min(h * 0.22, 18, Math.max(1, h / 2 - 0.5));

const K = 0.5523; // cubic approximation of a quarter ellipse
const hcylRx = (w) => Math.min(w * 0.12, 18, Math.max(1, w / 2 - 0.5));
const storageInset = (b) => Math.max(1, Math.min(14, b.w * 0.12, b.h * 0.2));
const folderTab = (b) => Math.max(1, Math.min(b.h * 0.15, 14));

// Path commands. Each command is [op, ...xy]; op is "M", "L", "C" or "Z".
const poly = (pts) => [["M", pts[0][0], pts[0][1]], ...pts.slice(1).map(([px, py]) => ["L", px, py]), ["Z"]];

const roundRectCmds = (x, y, w, h, r) => {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  const right = x + w, bottom = y + h, k = rr * K;
  if (rr <= 0) return poly([[x, y], [right, y], [right, bottom], [x, bottom]]);
  return [
    ["M", x + rr, y], ["L", right - rr, y], ["C", right - rr + k, y, right, y + rr - k, right, y + rr],
    ["L", right, bottom - rr], ["C", right, bottom - rr + k, right - rr + k, bottom, right - rr, bottom],
    ["L", x + rr, bottom], ["C", x + rr - k, bottom, x, bottom - rr + k, x, bottom - rr],
    ["L", x, y + rr], ["C", x, y + rr - k, x + rr - k, y, x + rr, y], ["Z"],
  ];
};

const ellipseCmds = (cx, cy, rx, ry) => [
  ["M", cx, cy - ry],
  ["C", cx + rx * K, cy - ry, cx + rx, cy - ry * K, cx + rx, cy],
  ["C", cx + rx, cy + ry * K, cx + rx * K, cy + ry, cx, cy + ry],
  ["C", cx - rx * K, cy + ry, cx - rx, cy + ry * K, cx - rx, cy],
  ["C", cx - rx, cy - ry * K, cx - rx * K, cy - ry, cx, cy - ry],
  ["Z"],
];

// Unit-box commands scaled into the rect (cloud): every coordinate is a fraction of w and h.
const scaled = (b, cmds) => cmds.map(([op, ...v]) => [op, ...v.map((t, i) => (i % 2 ? b.y + t * b.h : b.x + t * b.w))]);

const CLOUD = [
  ["M", 0.24, 0.92],
  ["C", 0.08, 0.94, 0.0, 0.76, 0.1, 0.62],
  ["C", 0.0, 0.44, 0.12, 0.22, 0.3, 0.27],
  ["C", 0.36, 0.06, 0.62, 0.0, 0.7, 0.2],
  ["C", 0.86, 0.12, 1.0, 0.3, 0.92, 0.48],
  ["C", 1.0, 0.62, 0.96, 0.88, 0.78, 0.88],
  ["C", 0.7, 1.0, 0.44, 1.0, 0.38, 0.9],
  ["C", 0.33, 0.95, 0.28, 0.94, 0.24, 0.92],
  ["Z"],
];

const arrowH = (b, left, right) => {
  const { x, y, w, h, cy } = b;
  const head = Math.min(w * (left && right ? 0.3 : 0.42), h * 0.9);
  const half = h * 0.25;
  const pts = [];
  pts.push([left ? x + head : x, cy - half]);
  pts.push([right ? x + w - head : x + w, cy - half]);
  if (right) pts.push([x + w - head, y], [x + w, cy], [x + w - head, y + h]);
  pts.push([right ? x + w - head : x + w, cy + half]);
  pts.push([left ? x + head : x, cy + half]);
  if (left) pts.push([x + head, y + h], [x, cy], [x + head, y]);
  return poly(pts);
};

// The newer shapes: commands for the outline (and inner marks), and the box the text fits in.
// `outline` (optional) names the commands that bound the shape when the drawn path has inner marks or layers.
const DEFS = {
  triangle: {
    cmds: (b) => poly([[b.cx, b.y], [b.right, b.bottom], [b.x, b.bottom]]),
    inner: (b) => ({ x: b.x + b.w * 0.25, y: b.y + b.h * 0.42, w: b.w * 0.5, h: b.h * 0.52 }),
  },
  hexagon: {
    cmds: (b) => { const k = Math.min(b.w * 0.25, b.h * 0.5); return poly([[b.x + k, b.y], [b.right - k, b.y], [b.right, b.cy], [b.right - k, b.bottom], [b.x + k, b.bottom], [b.x, b.cy]]); },
    inner: (b) => { const k = Math.min(b.w * 0.25, b.h * 0.5); return { x: b.x + k * 0.6, y: b.y + b.h * 0.08, w: b.w - k * 1.2, h: b.h * 0.84 }; },
  },
  speechBubble: {
    cmds: (b) => {
      const t = Math.min(b.h * 0.22, 16);
      const bh = b.h - t;
      const r = Math.min(12, b.w / 4, bh / 3);
      const k = r * K;
      const bot = b.y + bh;
      const t0 = b.x + Math.max(r, b.w * 0.18);
      const t1 = t0 + Math.max(4, b.w * 0.16);
      return [
        ["M", b.x + r, b.y], ["L", b.right - r, b.y], ["C", b.right - r + k, b.y, b.right, b.y + r - k, b.right, b.y + r],
        ["L", b.right, bot - r], ["C", b.right, bot - r + k, b.right - r + k, bot, b.right - r, bot],
        ["L", t1, bot], ["L", t0 - Math.max(2, b.w * 0.04), b.bottom], ["L", t0, bot],
        ["L", b.x + r, bot], ["C", b.x + r - k, bot, b.x, bot - r + k, b.x, bot - r],
        ["L", b.x, b.y + r], ["C", b.x, b.y + r - k, b.x + r - k, b.y, b.x + r, b.y], ["Z"],
      ];
    },
    inner: (b) => { const t = Math.min(b.h * 0.22, 16); return { x: b.x + 4, y: b.y + 2, w: b.w - 8, h: b.h - t - 4 }; },
  },
  multipleDocuments: {
    cmds: (b) => {
      const d = Math.max(1, Math.min(7, b.w * 0.06, b.h * 0.08));
      const { x, y, right, bottom } = b;
      return [
        ...poly([[x + 2 * d, y + d], [x + 2 * d, y], [right, y], [right, bottom - 2 * d], [right - d, bottom - 2 * d], [right - d, y + d]]),
        ...poly([[x + d, y + 2 * d], [x + d, y + d], [right - d, y + d], [right - d, bottom - d], [right - 2 * d, bottom - d], [right - 2 * d, y + 2 * d]]),
        ...poly([[x, y + 2 * d], [right - 2 * d, y + 2 * d], [right - 2 * d, bottom], [x, bottom]]),
      ];
    },
    outline: (b) => { const d = Math.max(1, Math.min(7, b.w * 0.06, b.h * 0.08)); return poly([[b.x + 2 * d, b.y], [b.right, b.y], [b.right, b.bottom - 2 * d], [b.right - 2 * d, b.bottom], [b.x, b.bottom], [b.x, b.y + 2 * d]]); },
    inner: (b) => { const d = Math.max(1, Math.min(7, b.w * 0.06, b.h * 0.08)); return { x: b.x, y: b.y + 2 * d, w: b.w - 2 * d, h: b.h - 2 * d }; },
  },
  predefinedProcess: {
    cmds: (b) => {
      const s = Math.min(12, b.w * 0.1);
      return [...poly([[b.x, b.y], [b.right, b.y], [b.right, b.bottom], [b.x, b.bottom]]), ["M", b.x + s, b.y], ["L", b.x + s, b.bottom], ["M", b.right - s, b.y], ["L", b.right - s, b.bottom]];
    },
    outline: (b) => poly([[b.x, b.y], [b.right, b.y], [b.right, b.bottom], [b.x, b.bottom]]),
    inner: (b) => { const s = Math.min(12, b.w * 0.1); return { x: b.x + s, y: b.y, w: b.w - 2 * s, h: b.h }; },
  },
  terminator: {
    cmds: (b) => roundRectCmds(b.x, b.y, b.w, b.h, Math.min(b.w, b.h) / 2),
    inner: (b) => { const r = Math.min(b.w, b.h) / 2; return { x: b.x + r * 0.45, y: b.y, w: b.w - r * 0.9, h: b.h }; },
  },
  arrowLeft: {
    cmds: (b) => arrowH(b, true, false),
    inner: (b) => { const head = Math.min(b.w * 0.42, b.h * 0.9); return { x: b.x + head * 0.55, y: b.cy - b.h * 0.25, w: b.w - head * 0.55, h: b.h * 0.5 }; },
  },
  arrowRight: {
    cmds: (b) => arrowH(b, false, true),
    inner: (b) => { const head = Math.min(b.w * 0.42, b.h * 0.9); return { x: b.x, y: b.cy - b.h * 0.25, w: b.w - head * 0.55, h: b.h * 0.5 }; },
  },
  chevron: {
    cmds: (b) => { const k = Math.min(b.w * 0.3, b.h * 0.5); return poly([[b.x, b.y], [b.right - k, b.y], [b.right, b.cy], [b.right - k, b.bottom], [b.x, b.bottom], [b.x + k, b.cy]]); },
    inner: (b) => { const k = Math.min(b.w * 0.3, b.h * 0.5); return { x: b.x + k, y: b.y, w: b.w - 2 * k, h: b.h }; },
  },
  octagon: {
    cmds: (b) => { const c = Math.min(b.w, b.h) * 0.29; return poly([[b.x + c, b.y], [b.right - c, b.y], [b.right, b.y + c], [b.right, b.bottom - c], [b.right - c, b.bottom], [b.x + c, b.bottom], [b.x, b.bottom - c], [b.x, b.y + c]]); },
    inner: (b) => { const c = Math.min(b.w, b.h) * 0.29; return { x: b.x + c * 0.4, y: b.y + c * 0.4, w: b.w - c * 0.8, h: b.h - c * 0.8 }; },
  },

  cloud: {
    cmds: (b) => scaled(b, CLOUD),
    inner: (b) => ({ x: b.x + b.w * 0.16, y: b.y + b.h * 0.26, w: b.w * 0.68, h: b.h * 0.58 }),
  },
  trapezoid: {
    cmds: (b) => { const k = Math.min(b.w * 0.2, b.h * 0.6); return poly([[b.x + k, b.y], [b.right - k, b.y], [b.right, b.bottom], [b.x, b.bottom]]); },
    inner: (b) => { const k = Math.min(b.w * 0.2, b.h * 0.6); return { x: b.x + k * 0.7, y: b.y, w: b.w - k * 1.4, h: b.h }; },
  },
  plus: {
    cmds: (b) => {
      const ax = b.w / 3, ay = b.h / 3;
      const { x, y, right, bottom } = b;
      return poly([[x + ax, y], [right - ax, y], [right - ax, y + ay], [right, y + ay], [right, bottom - ay], [right - ax, bottom - ay], [right - ax, bottom], [x + ax, bottom], [x + ax, bottom - ay], [x, bottom - ay], [x, y + ay], [x + ax, y + ay]]);
    },
    inner: (b) => ({ x: b.x, y: b.y + b.h / 3, w: b.w, h: b.h / 3 }),
  },
  document: {
    cmds: (b) => {
      const a = Math.min(b.h * 0.1, 10);
      const base = b.bottom - a;
      return [["M", b.x, b.y], ["L", b.right, b.y], ["L", b.right, base], ["C", b.x + b.w * 0.62, base - 2.6 * a, b.x + b.w * 0.4, base + 2.6 * a, b.x, base], ["Z"]];
    },
    inner: (b) => { const a = Math.min(b.h * 0.1, 10); return { x: b.x, y: b.y, w: b.w, h: b.h - 2 * a }; },
  },
  manualInput: {
    cmds: (b) => { const k = Math.min(b.h * 0.3, 18); return poly([[b.x, b.y + k], [b.right, b.y], [b.right, b.bottom], [b.x, b.bottom]]); },
    inner: (b) => { const k = Math.min(b.h * 0.3, 18); return { x: b.x, y: b.y + k, w: b.w, h: b.h - k }; },
  },
  file: {
    cmds: (b) => {
      const f = Math.min(b.w * 0.22, b.h * 0.3, 16);
      return [...poly([[b.x, b.y], [b.right - f, b.y], [b.right, b.y + f], [b.right, b.bottom], [b.x, b.bottom]]), ["M", b.right - f, b.y], ["L", b.right - f, b.y + f], ["L", b.right, b.y + f]];
    },
    outline: (b) => { const f = Math.min(b.w * 0.22, b.h * 0.3, 16); return poly([[b.x, b.y], [b.right - f, b.y], [b.right, b.y + f], [b.right, b.bottom], [b.x, b.bottom]]); },
    inner: (b) => { const f = Math.min(b.w * 0.22, b.h * 0.3, 16); return { x: b.x, y: b.y + f * 0.5, w: b.w - f * 0.5, h: b.h - f * 0.5 }; },
  },
  offPageConnector: {
    cmds: (b) => { const k = Math.min(b.h * 0.32, b.w * 0.5); return poly([[b.x, b.y], [b.right, b.y], [b.right, b.bottom - k], [b.cx, b.bottom], [b.x, b.bottom - k]]); },
    inner: (b) => { const k = Math.min(b.h * 0.32, b.w * 0.5); return { x: b.x, y: b.y, w: b.w, h: b.h - k }; },
  },


  arrowLeftRight: {
    cmds: (b) => arrowH(b, true, true),
    inner: (b) => { const head = Math.min(b.w * 0.3, b.h * 0.9); return { x: b.x + head * 0.55, y: b.cy - b.h * 0.25, w: b.w - head * 1.1, h: b.h * 0.5 }; },
  },
  pentagon: {
    cmds: (b) => poly([[b.cx, b.y], [b.right, b.y + b.h * 0.38], [b.x + b.w * 0.81, b.bottom], [b.x + b.w * 0.19, b.bottom], [b.x, b.y + b.h * 0.38]]),
    inner: (b) => ({ x: b.x + b.w * 0.2, y: b.y + b.h * 0.34, w: b.w * 0.6, h: b.h * 0.6 }),
  },
  pointedRight: {
    cmds: (b) => { const k = Math.min(b.w * 0.25, b.h * 0.5); return poly([[b.x, b.y], [b.right - k, b.y], [b.right, b.cy], [b.right - k, b.bottom], [b.x, b.bottom]]); },
    inner: (b) => { const k = Math.min(b.w * 0.25, b.h * 0.5); return { x: b.x, y: b.y, w: b.w - k * 0.8, h: b.h }; },
  },
  horizontalCylinder: {
    cmds: (b) => {
      const rx = hcylRx(b.w), ry = b.h / 2, l = b.x + rx, r = b.right - rx;
      return [
        ["M", l, b.y], ["L", r, b.y], ["C", r + rx * K, b.y, b.right, b.cy - ry * K, b.right, b.cy], ["C", b.right, b.cy + ry * K, r + rx * K, b.bottom, r, b.bottom],
        ["L", l, b.bottom], ["C", l - rx * K, b.bottom, b.x, b.cy + ry * K, b.x, b.cy], ["C", b.x, b.cy - ry * K, l - rx * K, b.y, l, b.y], ["Z"],
        ["M", r, b.y], ["C", r - rx * K, b.y, r - rx, b.cy - ry * K, r - rx, b.cy], ["C", r - rx, b.cy + ry * K, r - rx * K, b.bottom, r, b.bottom],
      ];
    },
    outline: (b) => {
      const rx = hcylRx(b.w), ry = b.h / 2, l = b.x + rx, r = b.right - rx;
      return [
        ["M", l, b.y], ["L", r, b.y], ["C", r + rx * K, b.y, b.right, b.cy - ry * K, b.right, b.cy], ["C", b.right, b.cy + ry * K, r + rx * K, b.bottom, r, b.bottom],
        ["L", l, b.bottom], ["C", l - rx * K, b.bottom, b.x, b.cy + ry * K, b.x, b.cy], ["C", b.x, b.cy - ry * K, l - rx * K, b.y, l, b.y], ["Z"],
      ];
    },
    inner: (b) => { const rx = hcylRx(b.w); return { x: b.x + rx * 0.6, y: b.y + b.h * 0.08, w: b.w - rx * 2.6, h: b.h * 0.84 }; },
  },
  internalStorage: {
    cmds: (b) => { const s = storageInset(b); return [...poly([[b.x, b.y], [b.right, b.y], [b.right, b.bottom], [b.x, b.bottom]]), ["M", b.x + s, b.y], ["L", b.x + s, b.bottom], ["M", b.x, b.y + s], ["L", b.right, b.y + s]]; },
    outline: (b) => poly([[b.x, b.y], [b.right, b.y], [b.right, b.bottom], [b.x, b.bottom]]),
    inner: (b) => { const s = storageInset(b); return { x: b.x + s, y: b.y + s, w: b.w - s, h: b.h - s }; },
  },
  manualOperation: {
    cmds: (b) => { const k = Math.min(b.w * 0.2, b.h * 0.6); return poly([[b.x, b.y], [b.right, b.y], [b.right - k, b.bottom], [b.x + k, b.bottom]]); },
    inner: (b) => { const k = Math.min(b.w * 0.2, b.h * 0.6); return { x: b.x + k * 0.7, y: b.y, w: b.w - k * 1.4, h: b.h }; },
  },
  delay: {
    cmds: (b) => {
      const rx = Math.min(b.w * 0.5, b.h / 2), ry = b.h / 2, r = b.right - rx;
      return [["M", b.x, b.y], ["L", r, b.y], ["C", r + rx * K, b.y, b.right, b.cy - ry * K, b.right, b.cy], ["C", b.right, b.cy + ry * K, r + rx * K, b.bottom, r, b.bottom], ["L", b.x, b.bottom], ["Z"]];
    },
    inner: (b) => { const rx = Math.min(b.w * 0.5, b.h / 2); return { x: b.x, y: b.y + b.h * 0.1, w: b.w - rx * 0.4, h: b.h * 0.8 }; },
  },
  storedData: {
    cmds: (b) => {
      const rx = Math.min(b.w * 0.15, b.h * 0.4), ry = b.h / 2, l = b.x + rx;
      return [
        ["M", l, b.y], ["L", b.right, b.y], ["C", b.right - rx * K, b.y, b.right - rx, b.cy - ry * K, b.right - rx, b.cy], ["C", b.right - rx, b.cy + ry * K, b.right - rx * K, b.bottom, b.right, b.bottom],
        ["L", l, b.bottom], ["C", l - rx * K, b.bottom, b.x, b.cy + ry * K, b.x, b.cy], ["C", b.x, b.cy - ry * K, l - rx * K, b.y, l, b.y], ["Z"],
      ];
    },
    inner: (b) => { const rx = Math.min(b.w * 0.15, b.h * 0.4); return { x: b.x + rx * 0.5, y: b.y + b.h * 0.08, w: b.w - rx * 1.6, h: b.h * 0.84 }; },
  },
  triangleDown: {
    cmds: (b) => poly([[b.x, b.y], [b.right, b.y], [b.cx, b.bottom]]),
    inner: (b) => ({ x: b.x + b.w * 0.25, y: b.y + b.h * 0.06, w: b.w * 0.5, h: b.h * 0.52 }),
  },
  display: {
    cmds: (b) => {
      const k = Math.min(b.w * 0.18, b.h * 0.5), rx = Math.min(b.w * 0.15, b.h * 0.5), ry = b.h / 2, r = b.right - rx;
      return [["M", b.x, b.cy], ["L", b.x + k, b.y], ["L", r, b.y], ["C", r + rx * K, b.y, b.right, b.cy - ry * K, b.right, b.cy], ["C", b.right, b.cy + ry * K, r + rx * K, b.bottom, r, b.bottom], ["L", b.x + k, b.bottom], ["Z"]];
    },
    inner: (b) => { const k = Math.min(b.w * 0.18, b.h * 0.5), rx = Math.min(b.w * 0.15, b.h * 0.5); return { x: b.x + k * 0.7, y: b.y + b.h * 0.08, w: b.w - k * 0.7 - rx * 0.6, h: b.h * 0.84 }; },
  },
  parallelogramLeft: {
    cmds: (b) => { const s = skewOf(b.w); return poly([[b.x, b.y], [b.right - s, b.y], [b.right, b.bottom], [b.x + s, b.bottom]]); },
    inner: (b) => { const s = skewOf(b.w); return { x: b.x + s * 0.5, y: b.y, w: b.w - s, h: b.h }; },
  },
  folder: {
    cmds: (b) => { const t = folderTab(b); return poly([[b.x, b.y], [b.x + b.w * 0.36, b.y], [b.x + b.w * 0.36 + t, b.y + t], [b.right, b.y + t], [b.right, b.bottom], [b.x, b.bottom]]); },
    inner: (b) => { const t = folderTab(b); return { x: b.x, y: b.y + t, w: b.w, h: b.h - t }; },
  },
};

// The legacy six as commands, for the canvas tiers and the outline (their SVG strings stay the hand-written ones).
const LEGACY_CMDS = {
  rectangle: (b) => poly([[b.x, b.y], [b.right, b.y], [b.right, b.bottom], [b.x, b.bottom]]),
  roundedRectangle: (b) => roundRectCmds(b.x, b.y, b.w, b.h, Math.min(16, b.w / 4, b.h / 4)),
  ellipse: (b) => ellipseCmds(b.cx, b.cy, b.w / 2, b.h / 2),
  diamond: (b) => poly([[b.cx, b.y], [b.right, b.cy], [b.cx, b.bottom], [b.x, b.cy]]),
  parallelogram: (b) => { const s = skewOf(b.w); return poly([[b.x + s, b.y], [b.right, b.y], [b.right - s, b.bottom], [b.x, b.bottom]]); },
  cylinder: (b) => {
    const rx = b.w / 2, ry = cylinderRy(b.h), top = b.y + ry, bot = b.bottom - ry;
    return [
      ["M", b.x, top], ["C", b.x, top - ry * K, b.cx - rx * K, b.y, b.cx, b.y], ["C", b.cx + rx * K, b.y, b.right, top - ry * K, b.right, top],
      ["L", b.right, bot], ["C", b.right, bot + ry * K, b.cx + rx * K, b.bottom, b.cx, b.bottom], ["C", b.cx - rx * K, b.bottom, b.x, bot + ry * K, b.x, bot], ["Z"],
      ["M", b.x, top], ["C", b.x, top + ry * K, b.cx - rx * K, top + ry, b.cx, top + ry], ["C", b.cx + rx * K, top + ry, b.right, top + ry * K, b.right, top],
    ];
  },
};

// The commands that draw `shape` in `rect` (null for an unknown name).
export function shapeCommands(rect, shape) {
  shape = canonicalShape(shape) || shape;
  const b = box(rect);
  if (LEGACY_CMDS[shape]) return LEGACY_CMDS[shape](b);
  const def = DEFS[shape];
  return def ? def.cmds(b) : null;
}

const cmdsToPath = (cmds) => cmds.map(([op, ...v]) => `${op}${v.map(n).join(" ")}`).join("");

// The box a shape's text fits in. The legacy six keep their whole box, so old boards lay their text out as before.
export function shapeInner(rect, shape) {
  shape = canonicalShape(shape) || shape;
  const b = box(rect);
  const def = DEFS[shape];
  if (!def) return { x: b.x, y: b.y, w: b.w, h: b.h };
  const r = def.inner(b);
  return { x: r.x, y: r.y, w: Math.max(0, r.w), h: Math.max(0, r.h) };
}

// The inner box as CSS padding (top right bottom left), in px, for a shape drawn in a w×h box. "" for a full box.
export function shapePadding(w, h, shape) {
  shape = canonicalShape(shape) || shape;
  if (!DEFS[shape]) return "";
  const r = shapeInner({ x: 0, y: 0, w, h }, shape);
  const p = (v) => `${Math.max(0, Math.round(v))}px`;
  return `${p(r.y)} ${p(w - r.x - r.w)} ${p(h - r.y - r.h)} ${p(r.x)}`;
}

// The shape's boundary as a closed polygon (curves sampled), for anchors and hit tests.
export function shapeOutline(rect, shape) {
  shape = canonicalShape(shape) || shape;
  const b = box(rect);
  const def = DEFS[shape];
  const cmds = def?.outline ? def.outline(b) : shapeCommands(rect, shape);
  if (!cmds) return [[b.x, b.y], [b.right, b.y], [b.right, b.bottom], [b.x, b.bottom]];
  const pts = [];
  let cur = null;
  let closed = false;
  for (const [op, ...v] of cmds) {
    if (op === "M") { if (pts.length && closed) break; cur = [v[0], v[1]]; if (!pts.length) pts.push(cur); }
    else if (op === "L") { cur = [v[0], v[1]]; pts.push(cur); }
    else if (op === "C" && cur) {
      const [x0, y0] = cur;
      for (let i = 1; i <= 8; i += 1) {
        const t = i / 8, u = 1 - t;
        pts.push([u * u * u * x0 + 3 * u * u * t * v[0] + 3 * u * t * t * v[2] + t * t * t * v[4], u * u * u * y0 + 3 * u * u * t * v[1] + 3 * u * t * t * v[3] + t * t * t * v[5]]);
      }
      cur = [v[4], v[5]];
    } else if (op === "Z") closed = true;
  }
  return pts;
}

// Where a ray from the centre along (dx, dy) leaves the polygon: the farthest crossing.
const rayExit = (pts, cx, cy, dx, dy) => {
  let best = null;
  for (let i = 0; i < pts.length; i += 1) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[(i + 1) % pts.length];
    const ex = bx - ax, ey = by - ay;
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((ax - cx) * ey - (ay - cy) * ex) / den;
    const s = ((ax - cx) * dy - (ay - cy) * dx) / den;
    if (t >= 0 && s >= -1e-9 && s <= 1 + 1e-9 && (best === null || t > best)) best = t;
  }
  return best;
};

const DIRS = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };

// Cardinal anchors. The legacy six use bbox midpoints (a parallelogram moves in by half its skew); a newer shape's
// anchor is where its outline crosses the centre line on that side, so an arrow meets a triangle's slope, not air.
export function shapePoint(rect, shape, side) {
  shape = canonicalShape(shape) || shape;
  const b = box(rect);
  if (shape === "parallelogram") {
    const skew = skewOf(b.w);
    if (side === "top") return { x: b.cx + skew / 2, y: b.y };
    if (side === "bottom") return { x: b.cx - skew / 2, y: b.bottom };
    if (side === "left") return { x: b.x + skew / 2, y: b.cy };
    return { x: b.right - skew / 2, y: b.cy };
  }
  if (DEFS[shape] && b.w > 0 && b.h > 0) {
    const [dx, dy] = DIRS[side] || DIRS.right;
    const t = rayExit(shapeOutline(rect, shape), b.cx, b.cy, dx, dy);
    if (t !== null) return { x: n(b.cx + dx * t), y: n(b.cy + dy * t) };
  }
  if (side === "top") return { x: b.cx, y: b.y };
  if (side === "bottom") return { x: b.cx, y: b.bottom };
  if (side === "left") return { x: b.x, y: b.cy };
  return { x: b.right, y: b.cy };
}

// Whether a point is inside the shape's outline (even-odd over the sampled polygon).
export function pointInShape(p, rect, shape) {
  const pts = shapeOutline(rect, shape);
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if ((yi > p.y) !== (yj > p.y) && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Traces the shape on a canvas 2D context (beginPath is the caller's).
export function traceShape(ctx, rect, shape) {
  const cmds = shapeCommands(rect, shape);
  if (!cmds) { ctx.rect(rect.x, rect.y, rect.w, rect.h); return; }
  for (const [op, ...v] of cmds) {
    if (op === "M") ctx.moveTo(v[0], v[1]);
    else if (op === "L") ctx.lineTo(v[0], v[1]);
    else if (op === "C") ctx.bezierCurveTo(v[0], v[1], v[2], v[3], v[4], v[5]);
    else if (op === "Z") ctx.closePath();
  }
}

export function shapePath(rect, shape) {
  shape = canonicalShape(shape) || shape;
  const b = box(rect);
  const { x, y, w, h, cx, cy, right, bottom } = b;
  if (shape === "ellipse") {
    const rx = w / 2;
    const ry = h / 2;
    return `M${n(cx)} ${n(y)}A${n(rx)} ${n(ry)} 0 0 1 ${n(cx)} ${n(bottom)}A${n(rx)} ${n(ry)} 0 0 1 ${n(cx)} ${n(y)}Z`;
  }
  if (shape === "diamond") {
    return `M${n(cx)} ${n(y)}L${n(right)} ${n(cy)}L${n(cx)} ${n(bottom)}L${n(x)} ${n(cy)}Z`;
  }
  if (shape === "parallelogram") {
    const s = skewOf(w);
    return `M${n(x + s)} ${n(y)}L${n(right)} ${n(y)}L${n(right - s)} ${n(bottom)}L${n(x)} ${n(bottom)}Z`;
  }
  if (shape === "cylinder") {
    const rx = w / 2;
    const ry = cylinderRy(h);
    const top = y + ry;
    const bot = bottom - ry;
    return `M${n(x)} ${n(top)}A${n(rx)} ${n(ry)} 0 0 0 ${n(right)} ${n(top)}L${n(right)} ${n(bot)}A${n(rx)} ${n(ry)} 0 0 1 ${n(x)} ${n(bot)}Z` +
      `M${n(x)} ${n(top)}A${n(rx)} ${n(ry)} 0 0 1 ${n(right)} ${n(top)}`;
  }
  if (shape === "roundedRectangle") {
    const rx = Math.min(16, w / 4, h / 4);
    return `M${n(x + rx)} ${n(y)}H${n(right - rx)}A${n(rx)} ${n(rx)} 0 0 1 ${n(right)} ${n(y + rx)}V${n(bottom - rx)}A${n(rx)} ${n(rx)} 0 0 1 ${n(right - rx)} ${n(bottom)}H${n(x + rx)}A${n(rx)} ${n(rx)} 0 0 1 ${n(x)} ${n(bottom - rx)}V${n(y + rx)}A${n(rx)} ${n(rx)} 0 0 1 ${n(x + rx)} ${n(y)}Z`;
  }
  const def = DEFS[shape];
  if (def) return cmdsToPath(def.cmds(b));
  return `M${n(x)} ${n(y)}H${n(right)}V${n(bottom)}H${n(x)}Z`;
}
