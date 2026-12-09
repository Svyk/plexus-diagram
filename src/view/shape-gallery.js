// One shape picker for the tool bar's flyout, the style panel and the Add menu (M1 mounts it).
// A grid of outline icons drawn from the same path generators the board uses (shapes.js), five to a row: the fifteen
// common shapes, then the other twenty behind "Show more", which opens in place and is kept per device. Arrow keys move, Enter or Space
// picks, Esc closes. Every key pressed inside the gallery is the gallery's (isTextEntryTarget matches .pxd-shapes).
import { SHAPE_COMMON, SHAPE_MORE, canonicalShape, shapeLabel, shapePath } from "../model/shapes.js";

const SVG_NS = "http://www.w3.org/2000/svg";
export const SHAPE_GALLERY_MORE_KEY = "plexus-diagram:shape-gallery-more";
export const SHAPE_GALLERY_COLS = 5;
const ICON = { x: 2.5, y: 3, w: 19, h: 12 };

// The icon for one shape: the board's own outline at icon size.
export function shapeIcon(doc, name, { width = 24, height = 18 } = {}) {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "pxd-shapes__icon");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  svg.setAttribute("aria-hidden", "true");
  const path = doc.createElementNS(SVG_NS, "path");
  const k = Math.min(width / 24, height / 18);
  path.setAttribute("d", shapePath({ x: ICON.x * k, y: ICON.y * k, w: ICON.w * k, h: ICON.h * k }, name));
  svg.append(path);
  return svg;
}

const readMore = (storage) => {
  try { return storage?.getItem?.(SHAPE_GALLERY_MORE_KEY) === "1"; } catch { return false; }
};
const writeMore = (storage, on) => {
  try { storage?.setItem?.(SHAPE_GALLERY_MORE_KEY, on ? "1" : "0"); } catch { /* private mode */ }
};

export function createShapeGallery({
  doc = globalThis.document,
  onPick,
  onClose,
  current = "",
  storage = (() => { try { return globalThis.localStorage; } catch { return null; } })(),
  cellClass = "",
  tipPrefix = "dock.shape.",
  // false: the gallery adds no listeners; the owner forwards pointerdown, mousedown, click and keydown to handleEvent
  // (the dock's options do, so a gallery built on first use leaves the listener count where it was).
  listen: own = true,
} = {}) {
  const offs = [];
  const listen = (node, type, fn, opts) => {
    node.addEventListener(type, fn, opts);
    offs.push(() => node.removeEventListener(type, fn, opts));
  };
  const el = (tag, cls, parent) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    parent?.append(node);
    return node;
  };
  const root = el("div", "pxd-shapes");
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", "Shapes");
  const cells = [];
  let row = 0;
  let chosen = canonicalShape(current);
  let more = readMore(storage);

  const cell = (grid, name, r, c) => {
    const b = el("button", `pxd-shapes__cell${cellClass ? ` ${cellClass}` : ""}`, grid);
    b.type = "button";
    b.dataset.shape = name;
    b.setAttribute("data-shape", name);
    b.setAttribute("aria-label", shapeLabel(name));
    if (tipPrefix) b.setAttribute("data-tip", `${tipPrefix}${name}`);
    b.dataset.row = String(r);
    b.dataset.col = String(c);
    b.tabIndex = -1;
    b.append(shapeIcon(doc, name));
    cells.push(b);
    return b;
  };
  const grid = (parent, names) => {
    const g = el("div", "pxd-shapes__grid", parent);
    names.forEach((name, i) => {
      if (i && i % SHAPE_GALLERY_COLS === 0) row += 1;
      cell(g, name, row, i % SHAPE_GALLERY_COLS);
    });
    row += 1;
    return g;
  };
  grid(root, SHAPE_COMMON);
  // The other twenty open in place above the toggle, so "Show more" stays at the bottom of the grid.
  const extra = el("div", "pxd-shapes__extra", root);
  extra.setAttribute("role", "group");
  extra.setAttribute("aria-label", "More shapes");
  grid(extra, SHAPE_MORE);
  const toggle = el("button", "pxd-shapes__more", root);
  toggle.type = "button";
  toggle.dataset.row = String(row);
  toggle.dataset.col = "0";
  toggle.tabIndex = -1;
  if (tipPrefix) toggle.setAttribute("data-tip", `${tipPrefix}more`);
  const toggleText = el("span", "pxd-shapes__more-text", toggle);
  const chevron = doc.createElementNS(SVG_NS, "svg");
  chevron.setAttribute("class", "pxd-shapes__chevron");
  chevron.setAttribute("viewBox", "0 0 12 12");
  chevron.setAttribute("aria-hidden", "true");
  const cp = doc.createElementNS(SVG_NS, "path");
  cp.setAttribute("d", "M3 4.5L6 7.5L9 4.5");
  chevron.append(cp);
  toggle.append(chevron);

  const visible = () => [...cells.filter((b) => more || !extra.contains(b)), toggle]
    .sort((a, b) => Number(a.dataset.row) - Number(b.dataset.row) || Number(a.dataset.col) - Number(b.dataset.col));
  let focusAt = null;
  const rove = (target) => {
    for (const b of [...cells, toggle]) b.tabIndex = b === target ? 0 : -1;
    focusAt = target;
  };
  const paint = () => {
    for (const b of cells) {
      const on = b.dataset.shape === chosen;
      b.classList.toggle("pxd-shapes__cell--on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    }
    extra.hidden = !more;
    extra.style.display = more ? "" : "none";
    toggle.setAttribute("aria-expanded", more ? "true" : "false");
    toggle.setAttribute("aria-label", more ? "Show fewer shapes" : "Show more shapes");
    toggleText.textContent = more ? "Show less" : "Show more";
    toggle.classList.toggle("pxd-shapes__more--open", more);
    const target = cells.find((b) => b.dataset.shape === chosen && (more || !extra.contains(b))) || cells[0];
    if (!focusAt || (!more && extra.contains(focusAt))) rove(target);
  };
  const setMore = (on, keepFocus = false) => {
    more = Boolean(on);
    writeMore(storage, more);
    paint();
    if (keepFocus) { rove(toggle); toggle.focus?.(); }
  };
  const pick = (name) => {
    chosen = name;
    paint();
    onPick?.(name);
  };
  const move = (from, key) => {
    const list = visible();
    const i = Math.max(0, list.indexOf(from));
    if (key === "ArrowLeft") return list[Math.max(0, i - 1)];
    if (key === "ArrowRight") return list[Math.min(list.length - 1, i + 1)];
    if (key === "Home") return list[0];
    if (key === "End") return list[list.length - 1];
    const r = Number(from.dataset.row);
    const c = Number(from.dataset.col);
    const rows = [...new Set(list.map((b) => Number(b.dataset.row)))];
    const at = rows.indexOf(r);
    const nextRow = rows[key === "ArrowUp" ? at - 1 : at + 1];
    if (nextRow === undefined) return from;
    const inRow = list.filter((b) => Number(b.dataset.row) === nextRow);
    return inRow.find((b) => Number(b.dataset.col) === c) || inRow[inRow.length - 1];
  };
  const targetOf = (ev) => {
    const t = ev?.target?.closest?.(".pxd-shapes__cell, .pxd-shapes__more");
    return t && root.contains?.(t) ? t : null;
  };
  // A press on a cell must not start a board gesture or steal the selection.
  const onPress = (ev) => {
    if (!targetOf(ev) && !(ev?.target && root.contains?.(ev.target))) return;
    if (ev.type === "mousedown") ev.preventDefault?.();
    ev.stopPropagation?.();
  };
  const onClick = (ev) => {
    const t = targetOf(ev);
    if (!t) return;
    ev.preventDefault?.();
    ev.stopPropagation?.();
    if (t === toggle) setMore(!more, true);
    else pick(t.dataset.shape);
  };
  const onKey = (ev) => {
    if (!(ev?.target && (ev.target === root || root.contains?.(ev.target)))) return;
    const key = ev.key;
    const from = ev.target?.closest?.(".pxd-shapes__cell, .pxd-shapes__more") || focusAt || cells[0];
    let handled = true;
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(key)) {
      const next = move(from, key);
      if (next) { rove(next); next.focus?.(); }
    } else if (key === "Enter" || key === " ") {
      if (from === toggle) setMore(!more, true);
      else if (from?.dataset?.shape) pick(from.dataset.shape);
    } else if (key === "Escape") {
      onClose?.();
    } else handled = key !== "Tab";
    // Every other key stays inside the gallery: the board's keys and Roam's never see it.
    if (handled) ev.preventDefault?.();
    ev.stopPropagation?.();
  };
  const handleEvent = (ev) => {
    if (ev?.type === "keydown") onKey(ev);
    else if (ev?.type === "click") onClick(ev);
    else if (ev?.type === "pointerdown" || ev?.type === "mousedown") onPress(ev);
  };
  if (own) for (const type of ["pointerdown", "mousedown", "click", "keydown"]) listen(root, type, handleEvent);
  paint();

  return {
    el: root,
    setCurrent: (name) => { chosen = canonicalShape(name); focusAt = null; paint(); },
    current: () => chosen,
    expanded: () => more,
    setExpanded: (on) => setMore(on),
    focus: () => { const t = focusAt || cells[0]; t.focus?.(); },
    cells: () => cells.slice(),
    handleEvent,
    dispose: () => { for (const off of offs.splice(0)) off(); root.remove?.(); },
  };
}
