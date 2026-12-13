// Kanban columns for one board. Grouping is the TODO/DONE marker, Highlight
// colour, or one Name:: attribute. A drop plans a single write. No Roam calls.
// BT_attr* stays with Better Tasks: a Done drop asks Better Tasks to complete the task when it is loaded.

import { HIGHLIGHT_COLORS, rewriteHighlightTag } from "./highlight.js";
import { paletteEntries, taskStatusOf } from "./status-tags.js";
import { columnNameOk, rowAssertions, tableRows } from "./table.js";
import { planSetValue } from "./attr-model.js";

export const TODO_FIELD = "To do";
export const DONE_COLUMN = "Done";
export const HIGHLIGHT_FIELD = "Highlight colour";
export const STATUS_FIELD = "Lanes: Status";
export const NO_STATUS = "No status";
const MARK = /\{\{\[\[(TODO|DONE)\]\]\}\}/;

export function todoState(string) {
  const hit = MARK.exec(String(string || ""));
  if (!hit) return "";
  return hit[1] === "DONE" ? DONE_COLUMN : TODO_FIELD;
}

export function kanbanRows(board, resolve, extra = null) {
  const items = board?.items;
  return tableRows(board, resolve, extra).map((row) => {
    const item = items?.get?.(row.uid);
    const next = { ...row, string: item?.string ?? row.title ?? "" };
    if (item?.kind !== "highlight") return next;
    const targetUid = item.target?.uid;
    let targetString;
    if (typeof resolve === "function") {
      try { targetString = resolve(targetUid); } catch { targetString = undefined; }
    }
    next.highlightColor = item.highlight?.color;
    next.targetUid = targetUid;
    next.targetString = targetString;
    return next;
  });
}

export function kanbanFields(rows) {
  const names = [];
  let highlight = false;
  for (const row of rows || []) {
    if (typeof row?.highlightColor === "string" && row.highlightColor !== "") highlight = true;
    for (const attr of row.attrs || []) {
      if (attr?.name && columnNameOk(attr.name) && !names.includes(attr.name)) names.push(attr.name);
    }
  }
  return highlight ? [TODO_FIELD, HIGHLIGHT_FIELD, ...names] : [TODO_FIELD, ...names];
}

function columnOf(row, field) {
  if (field === TODO_FIELD) return todoState(row?.string);
  if (field === HIGHLIGHT_FIELD) {
    const color = row?.highlightColor;
    return typeof color === "string" && color !== "" ? color : "";
  }
  const hit = (row?.attrs || []).find((attr) => attr.name === field);
  if (!hit) return "";
  // R10: several values in one assertion (a bare Name:: with value children, or refs after ::): the first value is
  // the column; the others show as a "+N" mark (kanbanExtraValues). A drop cannot move such a card.
  const a = rowAssertions(row).find((x) => x.name === field);
  if (a && a.values.length > 1) return firstValueText(a.values[0]);
  return String(hit.value ?? "");
}

function firstValueText(v) {
  if (v?.kind === "page") return String(v.key ?? "");
  return String(v?.raw ?? "");
}

// R10: how many more values than the one the column shows (0 for one value or none).
export function kanbanExtraValues(row, field) {
  if (field === TODO_FIELD || field === HIGHLIGHT_FIELD || field === STATUS_FIELD) return 0;
  const a = rowAssertions(row).find((x) => x.name === field);
  return a && a.values.length > 1 ? a.values.length - 1 : 0;
}

// R10: a drop the card refuses because it holds several values of the field (planSetValue `all`).
export function kanbanRefusal(row, field) {
  if (kanbanExtraValues(row, field) === 0) return "";
  return `This card has several ${field} values; edit it to move it.`;
}

// The raw text a column's value is written as (a ref stays a ref): the first card's first value of that name.
function rawOf(row, field) {
  const a = rowAssertions(row).find((x) => x.name === field);
  if (!a?.values.length) return "";
  return a.values[0].raw;
}

// To do and Done are always present for the marker field, so a card can move
// into an empty Done column. Attribute columns are the values on the cards.
export function kanbanColumns(rows, field) {
  const list = rows || [];
  if (field === TODO_FIELD) {
    const columns = [
      { name: TODO_FIELD, cards: [] },
      { name: DONE_COLUMN, cards: [] },
    ];
    const extra = [];
    for (const row of list) {
      const name = columnOf(row, field);
      if (name === TODO_FIELD) columns[0].cards.push(row);
      else if (name === DONE_COLUMN) columns[1].cards.push(row);
      else extra.push(row);
    }
    if (extra.length) columns.push({ name: "", cards: extra });
    return columns;
  }
  if (!columnNameOk(field)) return [];
  const columns = [];
  const byName = new Map();
  for (const row of list) {
    const name = columnOf(row, field);
    if (!byName.has(name)) {
      const column = { name, raw: rawOf(row, field) || name, cards: [] };
      byName.set(name, column);
      columns.push(column);
    }
    byName.get(name).cards.push(row);
  }
  // R11: None (cards without the field) is always the last column, so a value added later sorts before it.
  const none = byName.get("");
  if (none && columns[columns.length - 1] !== none) {
    columns.splice(columns.indexOf(none), 1);
    columns.push(none);
  }
  return columns;
}

function withMarker(string, column) {
  const mark = column === DONE_COLUMN ? "{{[[DONE]]}}" : "{{[[TODO]]}}";
  const current = String(string || "");
  if (MARK.test(current)) return current.replace(MARK, mark);
  return current.trim() ? `${mark} ${current}` : mark;
}

// One drop. The marker field rewrites the card string. An attribute field writes through attr-model planSetValue
// (`all`: several values write nothing, or replace an inline tail), or creates Name:: under `row.writeUid ?? row.uid`.
// `raw` is the column's raw value (kanbanColumns), so a ref column stays a ref.
export function planKanbanMove({ field, column, row, raw = null } = {}) {
  if (!row?.uid || column == null || column === "") return null;
  if (field === TODO_FIELD) {
    if (column !== TODO_FIELD && column !== DONE_COLUMN) return null;
    if (todoState(row.string) === column) return null;
    const string = withMarker(row.string, column);
    if (string === String(row.string || "")) return null;
    // `status` lets a host with Better Tasks complete the task through it (Completed date, next occurrence).
    return { op: "string", uid: row.uid, string, status: column === DONE_COLUMN ? "DONE" : "TODO" };
  }
  if (field === HIGHLIGHT_FIELD) {
    if (row.kind === "note") return null;
    const targetUid = row.targetUid;
    const targetString = row.targetString;
    if (!targetUid || typeof targetString !== "string" || targetString === "") return null;
    if (row.highlightColor === column) return null;
    // Lanes outside the seven colours would rewrite nothing: an empty undo step.
    if (!HIGHLIGHT_COLORS.includes(column)) return null;
    return { op: "string", uid: targetUid, string: rewriteHighlightTag(targetString, column) };
  }
  if (field === STATUS_FIELD) return null;
  if (!columnNameOk(field) || row.unknown) return null;
  const attr = (row.attrs || []).find((item) => item.name === field);
  if (attr && String(attr.value ?? "") === column) return null;
  return planSetValue({ name: field, assertions: rowAssertions(row), raw: raw ?? column, home: row.writeUid ?? row.uid, all: true });
}

function isDoneItem(item) {
  if (item?.done === true) return true;
  return todoState(item?.string ?? "") === DONE_COLUMN;
}

// One column per palette status, then No status, then Done. A finished card stays in Done
// even when its status tag is still on the string. A tag the palette does not know is No status.
export function groupByStatus(items, palette) {
  const columns = paletteEntries(palette).map((entry) => ({
    name: entry.name,
    key: entry.key,
    glyph: entry.glyph,
    cards: [],
    count: 0,
  }));
  const none = { name: NO_STATUS, key: "", glyph: "diamond", cards: [], count: 0 };
  const done = { name: DONE_COLUMN, key: "done", glyph: "", cards: [], count: 0 };
  const byName = new Map(columns.map((column) => [column.name.toLowerCase(), column]));
  for (const item of items || []) {
    if (isDoneItem(item)) {
      done.cards.push(item);
      continue;
    }
    const name = taskStatusOf(item?.string ?? "", palette);
    const column = name ? byName.get(name.toLowerCase()) : null;
    (column || none).cards.push(item);
  }
  for (const column of columns) column.count = column.cards.length;
  none.count = none.cards.length;
  done.count = done.cards.length;
  return [...columns, none, done];
}
