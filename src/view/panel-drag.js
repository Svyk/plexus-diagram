// E6: what an Add panel row being dragged will become, kept from dragstart. An HTML5 drag's payload cannot be read
// during dragover, so the board reads this instead to draw a card-shaped ghost at landing size, and the drop lands
// the card under the same grab point. Cleared on dragend and on drop. One drag at a time; board views subscribe to
// hear the end (Escape mid-drag ends with dragend, so nothing is left behind).

let current = null;
const listeners = new Set();

// A 1×1 transparent image for setDragImage: the native drag image is hidden while the board draws the card.
// Made once, before the first drag, so it is decoded by the time a drag starts.
let blank = null;
export function blankDragImage(doc = globalThis.document) {
  if (blank && blank.ownerDocument === doc) return blank;
  try {
    const img = doc.createElement("img");
    img.src = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
    img.alt = "";
    blank = img;
  } catch { blank = null; }
  return blank;
}

const fraction = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : fallback;
};

// The grab point as a fraction of the card: across, where the row was grabbed (kept off the very edges); down, near
// the card's title line, so the card hangs from the pointer the way a picked-up card would.
export function panelGrab({ pointerX, rowLeft, rowWidth } = {}) {
  const w = Number(rowWidth);
  const across = w > 0 ? (Number(pointerX) - Number(rowLeft)) / w : 0.5;
  return { fx: Math.max(0.12, Math.min(0.88, fraction(across, 0.5))), fy: 0.18 };
}

// string (what the drop adds, for the landing size), title, kind (block, page, image, pdf), size ({ w, h } or null:
// the board's default card size), grab ({ fx, fy }), from (the row's client rect, so the ghost morphs out of the row).
// R7 L1-d: count (cells in a picked stack), strings (every string in it, for the outcome line's already-here count),
// what (the outcome line's lead: "Block: …" or "Page: …").
export function beginPanelDrag({ string = "", title = "", kind = "block", size = null, grab = null, from = null, count = 1, strings = null, what = "" } = {}) {
  const w = Number(size?.w);
  const h = Number(size?.h);
  current = {
    string: String(string || ""),
    title: String(title || "").replace(/\s+/g, " ").trim().slice(0, 160),
    kind: typeof kind === "string" && kind ? kind : "block",
    size: w > 0 && h > 0 ? { w, h } : null,
    grab: { fx: fraction(grab?.fx, 0.5), fy: fraction(grab?.fy, 0.18) },
    from: from && Number(from.width) > 0 ? { left: Number(from.left), top: Number(from.top), width: Number(from.width), height: Number(from.height) } : null,
    count: Math.max(1, Math.round(Number(count)) || 1),
    strings: Array.isArray(strings) && strings.length ? strings.map(String) : [String(string || "")],
    what: String(what || ""),
  };
  return current;
}

export const panelDrag = () => current;

export function endPanelDrag(reason = "end") {
  if (!current) return;
  current = null;
  for (const fn of [...listeners]) {
    try { fn(reason); } catch { /* a board view */ }
  }
}

export function onPanelDragEnd(fn) {
  if (typeof fn !== "function") return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}
