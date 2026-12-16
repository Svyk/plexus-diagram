// Connector lines: one SVG layer per host root, shared by every kit instance
// on that root. Each instance draws into its own group. The layer never
// takes pointer events.

import { checkMount, make } from "./dom.js";
import { applyTheme, resolveTheme } from "./theme.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const layers = new WeakMap();

// Curve from the edge of `from` facing the target to the nearest side of `to`.
// Rects are { x, y, w, h } in root coordinates.
export function curvePath(from, to, { lead = 14 } = {}) {
  const fromCenter = from.x + from.w / 2;
  const toCenter = to.x + to.w / 2;
  const leftward = toCenter < fromCenter;
  const sx = leftward ? from.x : from.x + from.w;
  const sy = from.y + Math.min(lead, from.h / 2);
  let ex;
  if (leftward) ex = Math.min(to.x + to.w, sx);
  else ex = Math.max(to.x, sx);
  const ey = to.y + to.h / 2;
  const bend = Math.max(24, Math.abs(ex - sx) * 0.45);
  const dir = leftward ? -1 : 1;
  const r = (n) => Math.round(n * 10) / 10;
  const d = `M${r(sx)} ${r(sy)} C${r(sx + dir * bend)} ${r(sy)} ${r(ex - dir * bend)} ${r(ey)} ${r(ex)} ${r(ey)}`;
  return { d, start: { x: sx, y: sy }, end: { x: ex, y: ey } };
}

function svgEl(doc, tag, attrs) {
  const el = doc.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function acquireLayer(root, theme) {
  let layer = layers.get(root);
  if (layer) {
    layer.refs += 1;
    return layer;
  }
  const doc = root.ownerDocument;
  const wrap = make(doc, "div", { className: "mgn-root mgn-layer", attrs: { "aria-hidden": "true" } });
  const svg = svgEl(doc, "svg", { class: "mgn-connectors", width: 1, height: 1, focusable: "false", "pointer-events": "none" });
  wrap.append(svg);
  applyTheme(wrap, resolveTheme(root, theme));
  root.append(wrap);
  layer = { wrap, svg, refs: 1 };
  layers.set(root, layer);
  return layer;
}

function releaseLayer(root, layer) {
  layer.refs -= 1;
  if (layer.refs > 0) return;
  layer.wrap.remove();
  if (layers.get(root) === layer) layers.delete(root);
}

export function createConnectors(root, { owner, theme } = {}) {
  const allowed = checkMount(root, owner);
  if (!allowed.ok) return allowed;
  const doc = root.ownerDocument;
  const layer = acquireLayer(root, theme);
  const lines = svgEl(doc, "g", { class: "mgn-lines" });
  const marks = svgEl(doc, "g", { class: "mgn-marks" });
  layer.svg.append(marks, lines);
  let currentKey = null;
  let destroyed = false;

  const clearGroup = (group) => {
    for (const child of [...group.childNodes]) child.remove();
  };

  const api = {
    ok: true,
    get element() { return layer.svg; },
    get key() { return currentKey; },
    show(from, toRects, options = {}) {
      return api.showPairs((toRects || []).map((to) => ({ from, to })), options);
    },
    showPairs(pairs, { key = null, kind = "hover" } = {}) {
      if (destroyed) return 0;
      clearGroup(lines);
      currentKey = key;
      let drawn = 0;
      for (const { from, to } of pairs || []) {
        if (!to || !from) continue;
        const { d, end } = curvePath(from, to);
        lines.append(svgEl(doc, "path", { class: `mgn-line mgn-line--${kind}`, d }));
        lines.append(svgEl(doc, "circle", { class: `mgn-line-end mgn-line--${kind}`, cx: end.x, cy: end.y, r: 2.25 }));
        drawn += 1;
      }
      return drawn;
    },
    clear(key) {
      if (destroyed) return;
      if (key != null && currentKey != null && key !== currentKey) return;
      clearGroup(lines);
      currentKey = null;
    },
    mark(list) {
      if (destroyed) return;
      clearGroup(marks);
      for (const { rect, kind = "linked" } of list || []) {
        if (!rect) continue;
        marks.append(svgEl(doc, "rect", {
          class: `mgn-mark mgn-mark--${kind}`,
          x: rect.x - 2, y: rect.y - 1, width: rect.w + 4, height: rect.h + 2, rx: 3,
        }));
      }
    },
    unmark() {
      if (!destroyed) clearGroup(marks);
    },
    refreshTheme(explicit) {
      applyTheme(layer.wrap, resolveTheme(root, explicit ?? theme));
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      lines.remove();
      marks.remove();
      releaseLayer(root, layer);
    },
  };
  return api;
}
