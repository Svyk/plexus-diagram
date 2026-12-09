// "Add to board…" picker. Lives on document.body, outside .pxd-root, so a block context menu
// on any page can place a ref without a board already focused. One open picker at a time.

import { markFloat } from "./float-surface.js";

export function recentBoardRows(rows) {
  return [...(rows || [])]
    .filter((row) => row && row.uid)
    .sort((a, b) => (Number(b.edited) || 0) - (Number(a.edited) || 0) || String(a.title || "").localeCompare(String(b.title || "")));
}

let current = null;

export function openAddToBoard({ doc = globalThis.document, listBoards, onPick } = {}) {
  current?.close();
  const offs = [];
  const on = (target, type, fn, capture) => {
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

  const back = el("div", "pxd-addboard-back", doc.body);
  const box = el("div", "pxd-addboard", doc.body);
  // Fix R3: a modal floating surface (its backdrop blocks the board): boards and the Atlas leave its keys.
  markFloat(box, { modal: true });
  el("div", "pxd-addboard__title", box, "Add to board");
  const filter = el("input", "pxd-addboard__filter", box);
  filter.type = "text";
  filter.setAttribute("aria-label", "Filter boards");
  filter.placeholder = "Filter boards…";
  filter.setAttribute("placeholder", "Filter boards…");
  const list = el("div", "pxd-addboard__list", box);
  el("div", "pxd-addboard__empty", list, "Loading boards…");

  let rows = [];
  let closed = false;
  let busy = false;
  const close = () => {
    if (closed) return;
    closed = true;
    if (current === api) current = null;
    for (const off of offs) off();
    back.remove();
    box.remove();
  };
  const api = { close };
  current = api;

  const render = () => {
    list.replaceChildren();
    const q = String(filter.value || "").trim().toLowerCase();
    const shown = rows.filter((b) => !q || `${b.title || ""}\n${b.pageTitle || b.page || ""}`.toLowerCase().includes(q));
    if (!shown.length) {
      el("div", "pxd-addboard__empty", list, rows.length ? "No matching boards" : "No boards found");
      return;
    }
    for (const b of shown) {
      const row = el("div", "pxd-addboard__row", list);
      row.dataset.uid = b.uid;
      row.setAttribute("data-uid", b.uid);
      const text = el("span", "pxd-addboard__text", row);
      el("span", "pxd-addboard__name", text, b.title || "Untitled board");
      const page = b.pageTitle || b.page;
      if (page) el("span", "pxd-addboard__page", text, page);
    }
  };

  on(box, "pxd-close", () => close());
  on(back, "pointerdown", (event) => {
    event.preventDefault?.();
    event.stopPropagation?.();
    close();
  });
  on(filter, "input", () => render());
  // Fix R4: a press on the title, the list padding or a row keeps the caret in the filter (rows still click), and
  // Escape closes the picker from the window capture phase wherever focus is, before a board or the Atlas behind it.
  on(box, "mousedown", (event) => { if (event.target !== filter) event.preventDefault?.(); });
  on(doc.defaultView || doc, "keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault?.();
    event.stopPropagation?.();
    close();
  }, true);
  on(filter, "keydown", (event) => {
    event.stopPropagation?.();
    if (event.key !== "Escape") return;
    event.preventDefault?.();
    close();
  });
  on(list, "click", (event) => {
    const row = event.target?.closest?.(".pxd-addboard__row");
    const uid = row?.dataset?.uid || row?.getAttribute?.("data-uid");
    if (!uid || busy) return;
    const board = rows.find((b) => b.uid === uid);
    if (!board) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    busy = true;
    Promise.resolve(onPick?.(board)).then((ok) => {
      if (ok === false) { busy = false; return; }
      close();
    }, () => { busy = false; });
  });

  Promise.resolve(typeof listBoards === "function" ? listBoards() : []).then((got) => {
    if (closed) return;
    rows = recentBoardRows(got);
    render();
  }, () => {
    if (closed) return;
    rows = [];
    render();
  });
  try { filter.focus(); } catch { /* the host has no focus */ }
  return api;
}

// "Add page…" picker (PG-4). Same chrome as the board picker; rows come from a page search as you type.
// `search(text)` returns [{ uid, title }] (sync or async). Nothing is searched until the filter has text.
// PXD-9 reuses it for blocks and queries: a row may carry `value` (what onPick gets instead of the title) and `meta`
// (a second, muted line); `initial` runs the search once at open with empty text (a picker that needs no typing);
// `heading`, `placeholder`, `hint` and `none` change the words.
export function openPagePicker({
  doc = globalThis.document,
  search,
  onPick,
  debounceMs = 150,
  heading = "Add page",
  placeholder = "Search pages…",
  hint = "Type to search pages",
  none = "No matching pages",
  initial = false,
  at = null,
} = {}) {
  current?.close();
  const offs = [];
  const on = (target, type, fn, capture) => {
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

  const back = el("div", "pxd-addboard-back", doc.body);
  const box = el("div", "pxd-addboard pxd-addpage", doc.body);
  markFloat(box, { modal: true });
  // R6: `at` ({ x, y } in client pixels) opens the picker by the point that asked for it, kept inside the window.
  if (at && Number.isFinite(at.x) && Number.isFinite(at.y)) {
    const win = doc.defaultView || globalThis;
    const vw = Number(win.innerWidth) || 1024;
    const vh = Number(win.innerHeight) || 768;
    // The box's CSS width and max-height (board-picker.css), so a full list still fits above the window's bottom.
    const W = 280;
    const H = 420;
    box.classList.add("pxd-addboard--at");
    box.style.left = `${Math.round(Math.max(8, Math.min(at.x, vw - W - 8)))}px`;
    box.style.top = `${Math.round(Math.max(8, Math.min(at.y, vh - H - 8)))}px`;
  }
  el("div", "pxd-addboard__title", box, heading);
  const filter = el("input", "pxd-addboard__filter", box);
  filter.type = "text";
  filter.setAttribute("aria-label", placeholder.replace(/…$/, ""));
  filter.placeholder = placeholder;
  filter.setAttribute("placeholder", placeholder);
  const list = el("div", "pxd-addboard__list", box);
  el("div", "pxd-addboard__empty", list, hint);

  let closed = false;
  let busy = false;
  let timer = null;
  let ticket = 0;
  const close = () => {
    if (closed) return;
    closed = true;
    if (current === api) current = null;
    if (timer) clearTimeout(timer);
    for (const off of offs) off();
    back.remove();
    box.remove();
  };
  const api = { close };
  current = api;

  const show = (rows, text) => {
    list.replaceChildren();
    if (!rows.length) {
      el("div", "pxd-addboard__empty", list, text ? none : hint);
      return;
    }
    for (const page of rows) {
      const row = el("div", "pxd-addboard__row", list);
      const value = typeof page.value === "string" && page.value ? page.value : page.title;
      row.dataset.title = page.title;
      row.setAttribute("data-title", page.title);
      row.dataset.value = value;
      row.setAttribute("data-value", value);
      const label = el("span", "pxd-addboard__text", row);
      el("span", "pxd-addboard__name", label, page.title);
      if (page.meta) el("span", "pxd-addboard__page", label, page.meta);
    }
  };
  const run = () => {
    timer = null;
    const text = String(filter.value || "").trim();
    const mine = ++ticket;
    if (!text && !initial) { show([], ""); return; }
    Promise.resolve(typeof search === "function" ? search(text) : []).then((got) => {
      if (closed || mine !== ticket) return;
      show((Array.isArray(got) ? got : []).filter((row) => row && typeof row.title === "string" && row.title), text || initial);
    }, () => {
      if (closed || mine !== ticket) return;
      show([], text);
    });
  };

  on(box, "pxd-close", () => close());
  on(back, "pointerdown", (event) => {
    event.preventDefault?.();
    event.stopPropagation?.();
    close();
  });
  on(filter, "input", () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(run, debounceMs);
  });
  // Fix R4: a press on the title, the list padding or a row keeps the caret in the filter (rows still click), and
  // Escape closes the picker from the window capture phase wherever focus is, before a board or the Atlas behind it.
  on(box, "mousedown", (event) => { if (event.target !== filter) event.preventDefault?.(); });
  on(doc.defaultView || doc, "keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault?.();
    event.stopPropagation?.();
    close();
  }, true);
  on(filter, "keydown", (event) => {
    event.stopPropagation?.();
    if (event.key === "Escape") { event.preventDefault?.(); close(); return; }
    if (event.key === "Enter") {
      const first = list.querySelector?.(".pxd-addboard__row");
      if (first) { event.preventDefault?.(); first.click?.(); }
    }
  });
  on(list, "click", (event) => {
    const row = event.target?.closest?.(".pxd-addboard__row");
    const title = row?.dataset?.value || row?.getAttribute?.("data-value") || row?.dataset?.title || row?.getAttribute?.("data-title");
    if (!title || busy) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    busy = true;
    Promise.resolve(onPick?.(title)).then((ok) => {
      if (ok === false) { busy = false; return; }
      close();
    }, () => { busy = false; });
  });
  if (initial) run();
  try { filter.focus(); } catch { /* the host has no focus */ }
  return api;
}
