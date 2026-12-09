// The placement ghost: while a create tool is armed, an outline of the object at its real size follows the pointer,
// so the click shows exactly what lands where. It lives in a world-space SVG layer (the edges overlay), so the board's
// zoom scales it and the size passed here is in board units. Nothing is written until the click or the drag end.
// One helper for every create tool: `kind` is a shape id (drawn as that outline), "mindmap", or anything else (a
// rounded box). The Shape and Mind map tools use it today; the card, text, section and board tools can after the merge.
import { isShape, shapePath } from "../model/shapes.js";

const SVG_NS = "http://www.w3.org/2000/svg";

const rounded = (x, y, w, h, r) => {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  return `M${x + rr} ${y}H${x + w - rr}A${rr} ${rr} 0 0 1 ${x + w} ${y + rr}V${y + h - rr}A${rr} ${rr} 0 0 1 ${x + w - rr} ${y + h}H${x + rr}A${rr} ${rr} 0 0 1 ${x} ${y + h - rr}V${y + rr}A${rr} ${rr} 0 0 1 ${x + rr} ${y}Z`;
};

// The outline drawn for `kind` in `rect` (world units).
export function ghostPath(kind, rect) {
  if (isShape(kind)) return shapePath(rect, kind);
  if (kind === "mindmap") {
    // The root pill and two stub branches: reads as "a map starts here".
    const { x, y, w, h } = rect;
    const rh = Math.min(h, 40);
    const rw = Math.min(w, 140);
    const ry = y + (h - rh) / 2;
    const root = rounded(x, ry, rw, rh, rh / 2);
    const sx = x + rw, cy = y + h / 2, ex = x + w;
    return `${root}M${sx} ${cy}C${sx + 20} ${cy} ${ex - 30} ${y + 6} ${ex} ${y + 6}M${sx} ${cy}C${sx + 20} ${cy} ${ex - 30} ${y + h - 6} ${ex} ${y + h - 6}`;
  }
  return rounded(rect.x, rect.y, rect.w, rect.h, 8);
}

export function createPlacementGhost({ doc = globalThis.document, parent } = {}) {
  let node = null;
  let key = "";
  const hide = () => {
    node?.remove?.();
    node = null;
    key = "";
  };
  // at: the world point the object will be centred on. size: its size in world units.
  const show = (kind, size, at) => {
    if (!parent || !size || !at || !(size.w > 0) || !(size.h > 0)) { hide(); return; }
    const rect = { x: at.x - size.w / 2, y: at.y - size.h / 2, w: size.w, h: size.h };
    if (!node) {
      node = doc.createElementNS(SVG_NS, "path");
      node.setAttribute("class", "pxd-ghost");
      node.setAttribute("aria-hidden", "true");
      parent.append(node);
    }
    const next = `${kind}|${rect.x}|${rect.y}|${rect.w}|${rect.h}`;
    if (next === key) return;
    key = next;
    node.setAttribute("data-kind", String(kind || ""));
    node.setAttribute("d", ghostPath(kind, rect));
  };
  return { show, hide, shown: () => Boolean(node), dispose: hide };
}
