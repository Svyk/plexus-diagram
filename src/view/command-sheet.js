// The Plexus Diagram command sheet: a titled, searchable list of every action, in groups, with the commands used last
// on top. It mounts on document.body (outside .pxd-root, which traps a fixed layer) and is modal. The search field
// stops its own keydown at the window capture phase (Roam owns document shortcuts); `.pxd-input` makes
// isTextEntryTarget match it.

import { markFloat } from "./float-surface.js";
import {
  COMMAND_SEARCH_PLACEHOLDER,
  COMMAND_SHEET_TITLE,
  commandLabel,
  commandName,
  filterCommandGroups,
  groupCommands,
  noteRecentCommand,
  readRecentCommands,
} from "../model/command-names.js";

const boardCommandSources = [];

// Register per-board commands (e.g. "Study this board") so the command sheet offers them while a board is live.
export function registerBoardCommands(owner, commands) {
  if (!owner || !Array.isArray(commands) || !commands.length) return () => {};
  const entry = { owner, commands: commands.map(([name, fn]) => [commandLabel(name), fn]) };
  const prev = boardCommandSources.findIndex((item) => item.owner === owner);
  if (prev >= 0) boardCommandSources.splice(prev, 1);
  boardCommandSources.push(entry);
  return () => {
    const idx = boardCommandSources.indexOf(entry);
    if (idx >= 0) boardCommandSources.splice(idx, 1);
  };
}

function activeBoardCommands(prior, fallbackFocus) {
  if (!boardCommandSources.length) return [];
  const rootOf = (node) => (node && typeof node.closest === "function" ? node.closest(".pxd-root") : null);
  const direct = rootOf(prior);
  if (direct) {
    const hit = boardCommandSources.find((item) => item.owner === direct);
    if (hit) return hit.commands;
  }
  if (typeof fallbackFocus === "function") {
    try {
      const fb = rootOf(fallbackFocus());
      if (fb) {
        const hit = boardCommandSources.find((item) => item.owner === fb);
        if (hit) return hit.commands;
      }
    } catch { /* ignore */ }
  }
  for (let i = boardCommandSources.length - 1; i >= 0; i -= 1) {
    const item = boardCommandSources[i];
    if (item.owner?.isConnected !== false) return item.commands;
  }
  return [];
}

const clear = (node) => {
  if (typeof node.replaceChildren === "function") { node.replaceChildren(); return; }
  for (const child of [...(node.children || [])]) child.remove();
};

// entries: [[label, fn]]. onRun(label, fn) runs the command after the sheet has closed.
// Closing puts focus back where it was at open; when that element is gone (Roam's palette input), `fallbackFocus()`
// names the element to return to (the Roam block that was in edit).
// R7 Q1: Roam's palette takes focus before its command runs and is gone when the sheet opens, so the element to give
// focus back to is remembered here: the last one focused outside the palette and the sheet. Focus that leaves for
// nowhere (a click on the page) forgets it, so a later sheet does not jump to a field the user had left.
const FOCUS_SKIP = ".rm-command-palette, .pxd-commands";
// R8 Q1: Roam's palette closed with Escape leaves focus on <body>; a Plexus element it came from gets it back. The map
// root carries `.pxd-tokens` (start code never spells the Atlas class prefix). Q1-b: the Escape listener exists only
// while the palette has the focus, on the window in the capture phase.
const FOCUS_GIVE_BACK = ".pxd-root, .pxd-panel, .pxd-tokens";
const PALETTE = ".rm-command-palette";
export function createFocusMemory(doc) {
  let last = null;
  let timer = null;
  let armed = null;
  const win = doc.defaultView;
  const outside = (node) => Boolean(node && node !== doc.body && !node.closest?.(FOCUS_SKIP));
  const disarm = () => {
    armed?.removeEventListener?.("keydown", onKey, true);
    armed = null;
  };
  const onKey = (event) => {
    if (event.key !== "Escape") return;
    disarm();
    const back = last;
    if (!event.target?.closest?.(PALETTE) || !back?.closest?.(FOCUS_GIVE_BACK) || typeof win?.setTimeout !== "function") return;
    win.clearTimeout?.(timer);
    timer = win.setTimeout(() => {
      timer = null;
      const now = doc.activeElement;
      if ((now && now !== doc.body) || back.isConnected === false) return;
      try { back.focus({ preventScroll: true }); } catch { /* gone */ }
    }, 0);
  };
  const onIn = (event) => {
    const node = event.target;
    if (node?.closest?.(PALETTE)) {
      if (!armed && last?.closest?.(FOCUS_GIVE_BACK) && typeof win?.addEventListener === "function") {
        armed = win;
        win.addEventListener("keydown", onKey, true);
      }
      return;
    }
    disarm();
    if (outside(node)) last = node;
  };
  const onOut = (event) => {
    if (event.target === last && !event.relatedTarget) last = null;
    if (armed && !event.relatedTarget && event.target?.closest?.(PALETTE)) disarm();
  };
  doc.addEventListener("focusin", onIn, true);
  doc.addEventListener("focusout", onOut, true);
  return {
    last: () => (last && last.isConnected !== false ? last : null),
    dispose() {
      doc.removeEventListener("focusin", onIn, true);
      doc.removeEventListener("focusout", onOut, true);
      disarm();
      if (timer != null) win?.clearTimeout?.(timer);
      timer = null;
      last = null;
    },
  };
}

export function createCommandSheet({ doc, entries, storage = null, onRun, onClose = () => {}, mountOn = doc.body, fallbackFocus = null }) {
  const prior = doc.activeElement;
  const merged = Array.isArray(entries) ? entries.slice() : [];
  const seenNames = new Set(merged.map(([label]) => commandName(label)));
  for (const [label, fn] of activeBoardCommands(prior, fallbackFocus)) {
    const name = commandName(label);
    if (!seenNames.has(name)) {
      seenNames.add(name);
      merged.push([label, fn]);
    }
  }
  const groups = groupCommands(merged);
  const byName = new Map();
  for (const g of groups) for (const row of g.rows) byName.set(row.name, row);

  const sheet = doc.createElement("div");
  sheet.className = "pxd-commands";
  markFloat(sheet, { modal: true });
  const back = doc.createElement("button");
  back.type = "button";
  back.className = "pxd-commands-back";
  back.setAttribute("aria-label", "Close commands");
  const box = doc.createElement("div");
  box.className = "pxd-commands__box";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", COMMAND_SHEET_TITLE);
  const title = doc.createElement("div");
  title.className = "pxd-commands__title";
  title.textContent = COMMAND_SHEET_TITLE;
  const field = doc.createElement("input");
  field.type = "text";
  field.className = "pxd-commands__filter pxd-input";
  field.placeholder = COMMAND_SEARCH_PLACEHOLDER;
  field.setAttribute("placeholder", COMMAND_SEARCH_PLACEHOLDER);
  field.setAttribute("aria-label", COMMAND_SEARCH_PLACEHOLDER);
  field.setAttribute("spellcheck", "false");
  const list = doc.createElement("div");
  list.className = "pxd-commands__list";
  list.setAttribute("role", "menu");
  box.append(title);
  box.append(field);
  box.append(list);
  sheet.append(back);
  sheet.append(box);

  let rowEls = [];
  let rowData = [];
  let active = -1;
  let closed = false;

  const setActive = (n) => {
    rowEls.forEach((row, i) => {
      row.classList.toggle("is-active", i === n);
      row.setAttribute("aria-current", i === n ? "true" : "false");
    });
    active = n;
    try { rowEls[n]?.scrollIntoView?.({ block: "nearest" }); } catch { /* no layout */ }
  };

  const run = (row) => {
    if (closed || !row) return;
    noteRecentCommand(storage, row.label);
    close();
    onRun?.(row.label, row.fn);
  };

  const addRow = (parent, row, extra = "") => {
    const el = doc.createElement("button");
    el.type = "button";
    el.className = `pxd-commands__row${extra}`;
    el.textContent = row.name;
    el.setAttribute("role", "menuitem");
    el.setAttribute("aria-label", row.name);
    el.setAttribute("title", commandLabel(row.name));
    el.onclick = () => run(row);
    parent.append(el);
    rowEls.push(el);
    rowData.push(row);
  };

  const render = () => {
    clear(list);
    rowEls = [];
    rowData = [];
    const query = String(field.value || "").trim();
    let shown = filterCommandGroups(groups, query);
    if (!query) {
      const recent = readRecentCommands(storage, byName.keys()).map((name) => byName.get(name)).filter(Boolean);
      if (recent.length) shown = [{ title: "Recent", rows: recent, recent: true }, ...shown];
    }
    if (!shown.length) {
      const empty = doc.createElement("div");
      empty.className = "pxd-commands__empty";
      empty.textContent = "No matching commands";
      list.append(empty);
    }
    for (const group of shown) {
      const head = doc.createElement("div");
      head.className = "pxd-commands__group";
      head.textContent = group.title;
      head.setAttribute("role", "presentation");
      list.append(head);
      for (const row of group.rows) addRow(list, row, group.recent ? " pxd-commands__row--recent" : "");
    }
    // A typed query picks its first match, so Enter runs it; an empty field waits for an arrow key.
    setActive(query && rowEls.length ? 0 : -1);
  };

  const close = () => {
    if (closed) return;
    closed = true;
    const keyTarget = doc.defaultView || doc;
    if (typeof keyTarget.removeEventListener === "function") keyTarget.removeEventListener("keydown", onKey, true);
    field.removeEventListener?.("input", render);
    sheet.remove();
    returnFocus();
    onClose();
  };

  const usable = (node) => Boolean(node && node !== doc.body && node.isConnected !== false && typeof node.focus === "function");
  const returnFocus = () => {
    let target = usable(prior) ? prior : null;
    if (!target && typeof fallbackFocus === "function") {
      try { target = fallbackFocus(); } catch { target = null; }
      if (!usable(target)) target = null;
    }
    if (!target) return;
    try { target.focus({ preventScroll: true }); } catch { try { target.focus(); } catch { /* gone */ } }
  };

  const inside = (node) => Boolean(node && typeof sheet.contains === "function" && sheet.contains(node));
  const onKey = (event) => {
    if (event.key === "Escape") {
      event.preventDefault?.();
      event.stopPropagation?.();
      close();
      return;
    }
    if (!inside(event.target) && !inside(doc.activeElement)) return;
    // Every key typed in the sheet is the sheet's: Roam's own handlers and the board behind it never hear it.
    event.stopPropagation?.();
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Tab") {
      // Modal: Tab and Shift+Tab cycle between the field and the rows and never walk out into the page.
      event.preventDefault?.();
      const stops = [field, ...rowEls];
      const at = stops.indexOf(doc.activeElement);
      const next = at < 0 ? 0 : (at + (event.shiftKey ? -1 : 1) + stops.length) % stops.length;
      try { stops[next].focus({ preventScroll: true }); } catch { stops[next].focus?.(); }
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault?.();
      if (!rowEls.length) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive(active < 0 ? (step > 0 ? 0 : rowEls.length - 1) : (active + step + rowEls.length) % rowEls.length);
    } else if (event.key === "Enter") {
      // A focused row button clicks itself; Enter in the field runs the active row.
      if (event.target !== field) return;
      event.preventDefault?.();
      if (active >= 0) run(rowData[active]);
    }
  };
  field.addEventListener("input", render);
  const keyTarget = doc.defaultView || doc;
  if (typeof keyTarget.addEventListener === "function") keyTarget.addEventListener("keydown", onKey, true);
  back.onclick = (event) => {
    event?.preventDefault?.();
    event?.stopPropagation?.();
    close();
  };
  // A press on the title or the list padding keeps the caret in the field (rows still click).
  box.addEventListener("mousedown", (event) => { if (event.target !== field) event.preventDefault?.(); });

  render();
  mountOn.append(sheet);
  try { field.focus({ preventScroll: true }); } catch { try { field.focus?.(); } catch { /* the host has no focus */ } }
  return { root: sheet, field, close };
}
