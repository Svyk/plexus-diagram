// The placement ghost: while a create tool is armed, an outline of the object at its real size follows the pointer,
// so the click shows exactly what lands where. It lives in a world-space SVG layer (the edges overlay), so the board's
// zoom scales it and the size passed here is in board units. Nothing is written until the click or the drag end.
// One helper for every create tool: `kind` is a shape id (drawn as that outline) or a tool name, each with its own
// look; anything else is a rounded box. The outline is built around the origin once per kind and size, and a pointer
// move only changes the node's transform.
import { isShape, shapePath } from "../model/shapes.js";

const SVG_NS = "http://www.w3.org/2000/svg";

const rounded = (x, y, w, h, r) => {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  return `M${x + rr} ${y}H${x + w - rr}A${rr} ${rr} 0 0 1 ${x + w} ${y + rr}V${y + h - rr}A${rr} ${rr} 0 0 1 ${x + w - rr} ${y + h}H${x + rr}A${rr} ${rr} 0 0 1 ${x} ${y + h - rr}V${y + rr}A${rr} ${rr} 0 0 1 ${x + rr} ${y}Z`;
};
// An open line: it adds no area to the fill.
const line = (x1, y1, x2, y2) => `M${x1} ${y1}L${x2} ${y2}`;

// What each create tool draws inside its box, so the ghost reads as the object and not as a plain rectangle.
const LOOKS = {
  // A card: a title line and a shorter body line.
  card: ({ x, y, w, h }) => rounded(x, y, w, h, 8)
    + line(x + 16, y + 28, x + w * 0.6, y + 28) + line(x + 16, y + 52, x + w * 0.8, y + 52),
  // A task card: a checkbox and its line.
  task: ({ x, y, w, h }) => rounded(x, y, w, h, 8) + rounded(x + 16, y + 20, 16, 16, 3) + line(x + 42, y + 28, x + w * 0.7, y + 28),
  // Plain text: a text caret.
  text: ({ x, y, w, h }) => rounded(x, y, w, h, 4)
    + line(x + 12, y + h * 0.25, x + 12, y + h * 0.75) + line(x + 8, y + h * 0.25, x + 16, y + h * 0.25) + line(x + 8, y + h * 0.75, x + 16, y + h * 0.75),
  // A sticky note: a square with a folded corner.
  sticky: ({ x, y, w, h }) => `M${x} ${y}H${x + w}V${y + h - 24}L${x + w - 24} ${y + h}H${x}Z` + `M${x + w - 24} ${y + h}V${y + h - 24}H${x + w}`,
  // A section: a frame with its title above the cards' space.
  section: ({ x, y, w, h }) => rounded(x, y, w, h, 12) + line(x + 16, y + 24, x + Math.min(w - 16, 112), y + 24),
  // A board tile: its name and four small cards.
  board: ({ x, y, w, h }) => {
    const cw = (w - 56) / 2;
    const ch = Math.max(8, (h - 72) / 2);
    let d = rounded(x, y, w, h, 10) + line(x + 20, y + 24, x + w * 0.55, y + 24);
    for (const row of [0, 1]) for (const col of [0, 1]) d += rounded(x + 20 + col * (cw + 16), y + 44 + row * (ch + 12), cw, ch, 4);
    return d;
  },
  // A table: a header rule and a three by three grid.
  table: ({ x, y, w, h }) => rounded(x, y, w, h, 4)
    + line(x, y + h / 3, x + w, y + h / 3) + line(x, y + (h * 2) / 3, x + w, y + (h * 2) / 3)
    + line(x + w / 3, y, x + w / 3, y + h) + line(x + (w * 2) / 3, y, x + (w * 2) / 3, y + h),
};

// The outline drawn for `kind` in `rect` (world units).
export function ghostPath(kind, rect) {
  if (isShape(kind)) return shapePath(rect, kind);
  if (Object.hasOwn(LOOKS, kind)) return LOOKS[kind](rect);
  if (kind === "mindmap") {
    // The root pill at the size that lands, and two stub branches past its right edge: reads as "a map starts here".
    // The rect is the root alone, so the stubs sit outside it rather than inside the pill.
    const { x, y, w, h } = rect;
    const root = rounded(x, y, w, h, h / 2);
    const sx = x + w, cy = y + h / 2, ex = sx + 32, dy = Math.max(14, h * 0.7);
    const stub = (ty) => `M${sx} ${cy}C${sx + 16} ${cy} ${ex - 16} ${ty} ${ex} ${ty}H${ex + 28}`;
    return root + stub(cy - dy) + stub(cy + dy);
  }
  return rounded(rect.x, rect.y, rect.w, rect.h, 8);
}

export function createPlacementGhost({ doc = globalThis.document, parent } = {}) {
  let node = null;
  let shape = "";
  let spot = "";
  let tone = "";
  const hide = () => {
    node?.remove?.();
    node = null;
    shape = "";
    spot = "";
    tone = "";
  };
  // at: the world point the object will be centred on. size: its size in world units. color: a palette name.
  const show = (kind, size, at, color = "") => {
    if (!parent || !size || !at || !(size.w > 0) || !(size.h > 0)) { hide(); return; }
    if (!node) {
      node = doc.createElementNS(SVG_NS, "path");
      node.setAttribute("class", "pxd-place-ghost");
      node.setAttribute("aria-hidden", "true");
      parent.append(node);
    }
    const nextShape = `${kind}|${size.w}|${size.h}`;
    if (nextShape !== shape) {
      shape = nextShape;
      node.setAttribute("data-kind", String(kind || ""));
      node.setAttribute("d", ghostPath(kind, { x: -size.w / 2, y: -size.h / 2, w: size.w, h: size.h }));
    }
    const nextTone = String(color || "");
    if (nextTone !== tone) {
      tone = nextTone;
      if (tone) node.setAttribute("data-color", tone);
      else node.removeAttribute("data-color");
    }
    const nextSpot = `translate(${at.x} ${at.y})`;
    if (nextSpot !== spot) {
      spot = nextSpot;
      node.setAttribute("transform", spot);
    }
  };
  return { show, hide, shown: () => Boolean(node), dispose: hide };
}
