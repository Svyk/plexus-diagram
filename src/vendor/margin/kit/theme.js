// Light or dark for a kit element. Order: explicit host option, Roam's dark
// markers, measured luminance of the rendered background (walking up the
// ancestors, because Roam paints only <body>), and the OS hint only when the
// element is not mounted.

export const DARK_MARKERS = [
  ["html", "bp3-dark"],
  ["body", "rm-dark-theme"],
  ["body", "roam-body", "dark"],
  ["body", "bt-theme-dark"],
];

export function parseColor(value) {
  const s = String(value || "").trim().toLowerCase();
  if (!s || s === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  let m = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/);
  if (m) {
    let a = m[4] == null ? 1 : parseFloat(m[4]);
    if (m[4]?.endsWith("%")) a /= 100;
    return { r: +m[1], g: +m[2], b: +m[3], a };
  }
  m = s.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let hex = m[1];
    if (hex.length <= 4) hex = [...hex].map((c) => c + c).join("");
    const n = (i) => parseInt(hex.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: hex.length === 8 ? n(6) / 255 : 1 };
  }
  return null;
}

export function luminance({ r, g, b }) {
  const lin = (c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function hasDarkMarker(doc, el) {
  for (const [where, ...classes] of DARK_MARKERS) {
    const node = where === "html" ? doc.documentElement : doc.body;
    if (node && classes.every((c) => node.classList.contains(c))) return true;
  }
  return !!el.closest?.(".bp3-dark");
}

export function measuredTheme(el) {
  const win = el.ownerDocument?.defaultView;
  if (!win?.getComputedStyle) return null;
  for (let node = el; node && node.nodeType === 1; node = node.parentNode) {
    const color = parseColor(win.getComputedStyle(node).backgroundColor);
    if (color && color.a >= 0.5) return luminance(color) < 0.179 ? "dark" : "light";
  }
  return null;
}

export function resolveTheme(el, explicit) {
  if (explicit === "light" || explicit === "dark") return explicit;
  const doc = el?.ownerDocument || globalThis.document;
  if (!el || !doc) return "light";
  if (!el.isConnected) {
    const win = doc.defaultView;
    return win?.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light";
  }
  if (hasDarkMarker(doc, el)) return "dark";
  return measuredTheme(el) || "light";
}

export function applyTheme(node, theme) {
  node.classList.toggle("mgn-dark", theme === "dark");
  node.classList.toggle("mgn-light", theme !== "dark");
  return theme;
}
