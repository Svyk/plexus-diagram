// N2: the chooser shown when a block is on several boards ("Show on board" and the +N chip under a Roam block).
// Lives on document.body, outside .pxd-root (contain:layout would trap a fixed layer). One open at a time. No text
// field: Up/Down move, Enter opens, Escape closes, taken in the window capture phase while focus is inside, so no key
// reaches Roam. Reads nothing: rows, thumbnails and the theme come from the caller's memory.
import { placePopover } from "../relchips.js";
import { drawBoardPreview, previewTheme } from "./board-preview-canvas.js";
import { hostTone, markFloat } from "./float-surface.js";

const WIDTH = 300;
const ROW_H = 46;
const THUMB_W = 44;
const THUMB_H = 30;
const KEYS = new Set(["ArrowUp", "ArrowDown", "Enter", "Escape", "Tab", "Home", "End"]);

let open = null;

export const boardChooserOpen = () => Boolean(open);

export function closeBoardChooser() {
  open?.close();
}

// anchor: a DOMRect-like box (the trigger). rows: orderBoardChoices output. thumb(row): a board mini already in
// memory, or null. onPick(row) runs after the chooser closed.
export function openBoardChooser({
  doc = globalThis.document,
  anchor = null,
  rows = [],
  heading = "Show on board",
  onPick,
  thumb = null,
  onClose = null,
} = {}) {
  open?.close();
  const win = doc?.defaultView || globalThis;
  const offs = [];
  const on = (target, type, fn, capture) => {
    if (!target?.addEventListener) return;
    target.addEventListener(type, fn, capture);
    offs.push(() => target.removeEventListener(type, fn, capture));
  };
  const el = (tag, cls, parent, text) => {
    const node = doc.createElement(tag);
    node.className = cls;
    if (text !== undefined) node.textContent = text;
    parent?.append(node);
    return node;
  };

  const back = el("div", "pxd-boardpick-back", doc.body);
  // .pxd-tokens gives the thumbnails the board colours; the tone comes from the host, never the OS setting.
  const box = el("div", "pxd-boardpick pxd-tokens", doc.body);
  const tone = hostTone(doc, win);
  if (tone) box.classList.add(`pxd-tokens--${tone}`);
  box.setAttribute("tabindex", "-1");
  box.setAttribute("role", "listbox");
  // Modal (a backdrop closes it): the board and the Atlas behind it stand down while focus is in it.
  markFloat(box, { modal: true });
  box.setAttribute("aria-label", heading);
  el("div", "pxd-boardpick__title", box, heading);
  const list = el("div", "pxd-boardpick__list", box);

  let active = rows.length ? 0 : -1;
  let closed = false;
  const items = [];
  rows.forEach((row, i) => {
    const item = el("button", "pxd-boardpick__row", list);
    item.type = "button";
    item.setAttribute("role", "option");
    item.setAttribute("data-board", row.boardUid);
    item.setAttribute("data-index", String(i));
    if (row.current) item.classList.add("pxd-boardpick__row--here");
    const mini = typeof thumb === "function" ? safe(() => thumb(row)) : null;
    if (mini?.rects) paintThumb(doc, el("canvas", "pxd-boardpick__thumb", item), mini, box);
    const text = el("span", "pxd-boardpick__text", item);
    el("span", "pxd-boardpick__name", text, row.title || "Untitled board");
    if (row.pageTitle) el("span", "pxd-boardpick__page", text, row.pageTitle);
    if (row.current) el("span", "pxd-boardpick__here", item, "this board");
    else if (row.ago) el("span", "pxd-boardpick__ago", item, row.ago);
    items.push(item);
  });

  const mark = (i) => {
    if (!items.length) return;
    active = Math.max(0, Math.min(items.length - 1, i));
    items.forEach((item, n) => {
      item.classList.toggle("pxd-boardpick__row--active", n === active);
      item.setAttribute("aria-selected", n === active ? "true" : "false");
    });
    try { items[active].scrollIntoView?.({ block: "nearest" }); } catch { /* old engines */ }
  };

  const close = () => {
    if (closed) return;
    closed = true;
    if (open === api) open = null;
    for (const off of offs) off();
    back.remove();
    box.remove();
    try { onClose?.(); } catch { /* caller */ }
  };
  const pick = (i) => {
    const row = rows[i];
    if (!row) return;
    close();
    try { onPick?.(row); } catch (error) { console.warn("[plexus-diagram] board chooser pick failed", error); }
  };
  const api = { close, element: box, pick, active: () => active };
  open = api;

  on(back, "pointerdown", (event) => {
    event.preventDefault?.();
    event.stopPropagation?.();
    close();
  });
  on(list, "pointerover", (event) => {
    const item = event.target?.closest?.(".pxd-boardpick__row");
    const i = items.indexOf(item);
    if (i >= 0 && i !== active) mark(i);
  });
  on(list, "click", (event) => {
    const item = event.target?.closest?.(".pxd-boardpick__row");
    const i = items.indexOf(item);
    if (i < 0) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    pick(i);
  });
  // Focus-scoped: only while focus is in the chooser. Every key stops here, so Roam's document listeners see none.
  on(win, "keydown", (event) => {
    if (closed) return;
    const focus = doc.activeElement;
    if (focus !== box && !box.contains?.(focus)) return;
    event.stopPropagation?.();
    if (!KEYS.has(event.key)) return;
    event.preventDefault?.();
    if (event.key === "Escape") close();
    else if (event.key === "Enter") pick(active);
    else if (event.key === "ArrowDown" || (event.key === "Tab" && !event.shiftKey)) mark(active + 1 >= items.length ? 0 : active + 1);
    else if (event.key === "ArrowUp" || event.key === "Tab") mark(active - 1 < 0 ? items.length - 1 : active - 1);
    else if (event.key === "Home") mark(0);
    else if (event.key === "End") mark(items.length - 1);
  }, true);
  on(win, "keyup", (event) => {
    const focus = doc.activeElement;
    if (!closed && (focus === box || box.contains?.(focus))) event.stopPropagation?.();
  }, true);
  on(win, "resize", () => close());

  const rect = anchor && Number.isFinite(anchor.left) ? anchor : null;
  const vw = win.innerWidth || 800;
  const vh = win.innerHeight || 600;
  const height = Math.min(360, 36 + Math.max(1, rows.length) * ROW_H);
  if (rect) {
    const placed = placePopover({
      anchor: { left: rect.left, top: rect.top, right: rect.right ?? rect.left, bottom: rect.bottom ?? rect.top, width: rect.width ?? 0, height: rect.height ?? 0 },
      size: { w: WIDTH, h: height },
      viewport: { left: 0, top: 0, right: vw, bottom: vh },
    });
    box.style.left = `${placed.left}px`;
    box.style.top = `${placed.top}px`;
    if (placed.side === "above") box.classList.add("pxd-boardpick--above");
  } else {
    box.style.left = `${Math.max(8, Math.round((vw - WIDTH) / 2))}px`;
    box.style.top = "72px";
  }
  mark(active);
  try { box.focus({ preventScroll: true }); } catch { /* the host has no focus */ }
  return api;
}

function safe(fn) {
  try { return fn(); } catch { return null; }
}

function paintThumb(doc, canvas, mini, root) {
  const dpr = Math.min(2, Number(doc?.defaultView?.devicePixelRatio) || 1);
  canvas.width = Math.round(THUMB_W * dpr);
  canvas.height = Math.round(THUMB_H * dpr);
  canvas.style.width = `${THUMB_W}px`;
  canvas.style.height = `${THUMB_H}px`;
  let ctx = null;
  try { ctx = canvas.getContext?.("2d") || null; } catch { ctx = null; }
  if (!ctx || typeof ctx.scale !== "function") return;
  ctx.scale(dpr, dpr);
  try {
    drawBoardPreview(ctx, mini, { x: 2, y: 2, w: THUMB_W - 4, h: THUMB_H - 4 }, previewTheme(doc, root), { titles: false, plain: true, edges: false });
  } catch { /* a thumbnail is decoration */ }
}
