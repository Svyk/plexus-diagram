// HEP-7: Checklist popover for choosing which child blocks a page card or block card displays.
// Writes only to the card's `plexus.focus` via callbacks; never modifies the underlying page.

import { normalizeFocusUids, selectableFocusRows } from "../model/card-focus.js";
import { placeNearAnchor } from "./avoid.js";
import { markFloat } from "./float-surface.js";

const STOP_EVENTS = ["pointerdown", "pointerup", "click", "dblclick", "wheel", "contextmenu"];

export function openCardFocusPopover({
  doc = globalThis.document,
  root,
  anchor = null,
  title = "",
  blocks = [],
  selectedUids = null,
  onApply = null,
  onShowAll = null,
  onClose = null,
} = {}) {
  if (!doc || !root) return null;
  const rows = selectableFocusRows(blocks, selectedUids);
  const initial = normalizeFocusUids(selectedUids);
  const selected = new Set(initial ? initial.filter((u) => rows.some((r) => r.uid === u)) : rows.map((r) => r.uid));
  const offs = [];
  let closed = false;

  const listen = (target, type, fn, capture) => {
    target?.addEventListener?.(type, fn, capture);
    offs.push(() => target?.removeEventListener?.(type, fn, capture));
  };
  const el = (tag, cls, parent, text) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    parent?.append(node);
    return node;
  };

  const pop = el("div", "pxd-popover pxd-card-focus pxd-chrome", root);
  markFloat(pop);
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "Show only these blocks");
  for (const type of STOP_EVENTS) listen(pop, type, (ev) => ev.stopPropagation());

  const head = el("div", "pxd-card-focus__head", pop);
  const titleWrap = el("div", "pxd-card-focus__titles", head);
  el("div", "pxd-card-focus__title", titleWrap, "Show only these blocks");
  if (title) el("div", "pxd-card-focus__sub", titleWrap, title);
  const closeBtn = el("button", "pxd-card-focus__close", head, "×");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Close");

  const filterWrap = el("div", "pxd-card-focus__search", pop);
  const filterInput = el("input", "pxd-card-focus__filter", filterWrap);
  filterInput.type = "search";
  filterInput.placeholder = "Filter blocks…";
  filterInput.setAttribute("aria-label", "Filter blocks");

  const tools = el("div", "pxd-card-focus__tools", pop);
  const selectAllBtn = el("button", "pxd-card-focus__tool", tools, "Select all");
  selectAllBtn.type = "button";
  const clearBtn = el("button", "pxd-card-focus__tool", tools, "Clear");
  clearBtn.type = "button";
  const countEl = el("span", "pxd-card-focus__count", tools);

  const listEl = el("div", "pxd-card-focus__list", pop);
  listEl.setAttribute("role", "group");
  listEl.setAttribute("aria-label", "Blocks");

  const foot = el("div", "pxd-card-focus__foot", pop);
  const showAllBtn = el("button", "pxd-card-focus__btn pxd-card-focus__show-all", foot, "Show all");
  showAllBtn.type = "button";
  const applyBtn = el("button", "pxd-card-focus__btn pxd-card-focus__apply", foot, "Apply");
  applyBtn.type = "button";

  let query = "";
  const visibleRows = () => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => r.text.toLowerCase().includes(q));
  };

  const syncMeta = () => {
    countEl.textContent = `${selected.size} of ${rows.length} selected`;
    applyBtn.disabled = selected.size === 0;
  };

  const renderRows = () => {
    listEl.replaceChildren();
    const shown = visibleRows();
    if (!shown.length) {
      el("div", "pxd-card-focus__empty", listEl, rows.length ? "No matching blocks" : "No child blocks");
      syncMeta();
      return;
    }
    for (const r of shown) {
      const row = el("label", "pxd-card-focus__row", listEl);
      row.dataset.uid = r.uid;
      if (r.depth > 0) row.style.paddingLeft = `${8 + Math.min(r.depth, 3) * 14}px`;
      const cb = el("input", "pxd-card-focus__check", row);
      cb.type = "checkbox";
      cb.checked = selected.has(r.uid);
      cb.dataset.uid = r.uid;
      el("span", "pxd-card-focus__text", row, r.text);
      if (r.childCount > 0) {
        el("span", "pxd-card-focus__kids", row, `+${r.childCount}`);
      }
      listen(cb, "change", () => {
        if (cb.checked) selected.add(r.uid);
        else selected.delete(r.uid);
        syncMeta();
      });
    }
    syncMeta();
  };

  const close = () => {
    if (closed) return;
    closed = true;
    offs.splice(0).forEach((off) => off());
    pop.remove();
    onClose?.();
  };

  listen(closeBtn, "click", () => close());
  listen(filterInput, "input", () => {
    query = filterInput.value || "";
    renderRows();
  });
  listen(selectAllBtn, "click", () => {
    for (const r of visibleRows()) selected.add(r.uid);
    renderRows();
  });
  listen(clearBtn, "click", () => {
    for (const r of visibleRows()) selected.delete(r.uid);
    renderRows();
  });
  listen(showAllBtn, "click", () => {
    try { onShowAll?.(); } finally { close(); }
  });
  listen(applyBtn, "click", () => {
    if (selected.size === 0) return;
    const ordered = rows.filter((r) => selected.has(r.uid)).map((r) => r.uid);
    const allSelected = ordered.length === rows.length && rows.every((r) => r.depth === 0);
    try {
      if (allSelected) onShowAll?.();
      else onApply?.(ordered);
    } finally {
      close();
    }
  });

  const win = doc.defaultView || doc;
  listen(pop, "keydown", (ev) => {
    ev.stopPropagation();
    if (ev.key === "Escape") {
      ev.preventDefault?.();
      close();
    }
  });
  listen(doc, "pointerdown", (ev) => {
    if (!closed && !pop.contains(ev.target)) close();
  }, true);
  listen(win, "keydown", (ev) => {
    if (!closed && ev.key === "Escape") {
      ev.preventDefault?.();
      ev.stopPropagation?.();
      close();
    }
  }, true);

  renderRows();

  const rootRect = root.getBoundingClientRect?.();
  const box = anchor || (rootRect ? { left: rootRect.left + 80, top: rootRect.top + 80, right: rootRect.left + 81, bottom: rootRect.top + 81 } : null);
  if (box) placeNearAnchor(pop, box, root, { gap: 6 });

  try { filterInput.focus?.({ preventScroll: true }); } catch { filterInput.focus?.(); }

  return {
    el: pop,
    close,
    isOpen: () => !closed,
    selectedUids: () => rows.filter((r) => selected.has(r.uid)).map((r) => r.uid),
  };
}
