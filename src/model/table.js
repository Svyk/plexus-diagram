// Table view of one board. Rows are cards and nested boards. Columns are
// Title, Section, Type, Edited, then each Name:: attribute found on those
// blocks. No Roam calls. A new column writes nothing until a cell is filled.

import { itemLabel } from "./schema.js";
import { assertionsOf, displayValue, entityRefOf, planSetValue } from "./attr-model.js";
import { isDrawingString } from "./drawing-card.js";
import { PLEXUS_LIBRARIES_PREFIX } from "./plexus-library.js";

const FIXED = ["Title", "Section", "Type", "Edited"];

function cleanName(name) {
  if (name == null) return "";
  const attr = String(name).trim();
  if (!attr || attr.startsWith("BT_attr") || FIXED.includes(attr)) return "";
  return attr;
}

export function columnNameOk(name) {
  return Boolean(cleanName(name));
}

// A card on this board, including a nested board card. Sections and text are not rows.
// `kind: "card"` covers rows built without a layout type.
export function isTableRow(item) {
  if (!item) return false;
  if (item.type === "section" || item.type === "text") return false;
  if (item.type === "card") return true;
  return item.kind === "card" || item.kind === "board";
}

export function tableColumns(rows) {
  const names = [];
  for (const row of rows || []) {
    for (const attr of row.attrs || []) {
      if (attr?.name && !names.includes(attr.name)) names.push(attr.name);
    }
  }
  return FIXED.concat(names);
}

export function cellText(row, column) {
  if (!row) return "";
  if (column === "Title") return String(row.title ?? "");
  if (column === "Section") return String(row.section ?? "");
  if (column === "Type") return String(row.type ?? "");
  if (column === "Edited") return row.edited == null ? "" : String(row.edited);
  const hit = (row.attrs || []).find((attr) => attr.name === column);
  return hit ? String(hit.value ?? "") : "";
}

export function filterRows(rows, text) {
  const needle = String(text ?? "").trim().toLowerCase();
  if (!needle) return (rows || []).slice();
  const cols = tableColumns(rows);
  return (rows || []).filter((row) => cols.some((column) => cellText(row, column).toLowerCase().includes(needle)));
}

export function sortRows(rows, column, dir = "asc") {
  const sign = dir === "desc" ? -1 : 1;
  const list = (rows || []).slice();
  list.sort((a, b) => {
    if (column === "Edited") {
      const av = Number(a.edited) || 0;
      const bv = Number(b.edited) || 0;
      return (av - bv) * sign;
    }
    return cellText(a, column).localeCompare(cellText(b, column)) * sign;
  });
  return list;
}

// One attribute cell. Empty text on a missing block writes nothing, so adding
// a column does not create Name:: children until a cell is filled.
// BT_attr* belongs to Better Tasks.
export function planAttrCell({ name, value, blockUid = null, parentUid = null } = {}) {
  const attr = cleanName(name);
  if (!attr) return null;
  const text = String(value ?? "").trim();
  if (blockUid) return { op: "update", uid: blockUid, string: text ? `${attr}:: ${text}` : `${attr}::` };
  if (!text || !parentUid) return null;
  return planSetValue({ name: attr, assertions: [], raw: text, home: parentUid });
}

const ROW_ASSERTIONS = new WeakMap();

// A row's assertions. Rows built by hand (or older callers) without `assertions` are upgraded by parsing name:: value.
export function rowAssertions(row) {
  if (!row) return [];
  if (Array.isArray(row.assertions)) return row.assertions;
  if (Array.isArray(row.attrs?.assertions)) return row.attrs.assertions;
  if (ROW_ASSERTIONS.has(row)) return ROW_ASSERTIONS.get(row);
  const nodes = (row.attrs || []).filter((a) => a?.name).map((a) => ({ uid: a.uid ?? null, string: `${a.name}:: ${a.value ?? ""}` }));
  const out = assertionsOf(nodes, { parent: row.writeUid ?? row.uid ?? null });
  ROW_ASSERTIONS.set(row, out);
  return out;
}

// [{ name, value, uid }] from assertions: the display value, BT_attr* and the fixed column names left out.
export function attrsOf(assertions, resolve) {
  const out = [];
  for (const a of assertions || []) {
    const name = cleanName(a.name);
    if (!name) continue;
    out.push({ name, value: displayValue(a, resolve), uid: a.uid ?? null });
  }
  return out;
}

const safeResolve = (resolve) => (typeof resolve === "function"
  ? (uid) => { try { return resolve(uid); } catch { return null; } }
  : null);

// R9 F1: a roam-plexus drawing or library shape block is never written. `string` and `pageTitle` are the target
// block's, when the caller read them.
export function readOnlyTarget(item, { string = null, pageTitle = null } = {}) {
  if (!item) return false;
  if (item.kind === "drawing-ref" || item.shapeRef) return true;
  if (item.kind === "page" && String(item.target?.title ?? "").startsWith(PLEXUS_LIBRARIES_PREFIX)) return true;
  if (isDrawingString(string)) return true;
  return typeof pageTitle === "string" && pageTitle.startsWith(PLEXUS_LIBRARIES_PREFIX);
}

// One row for one card. The 4th argument is either { entityKids, passThrough } or (older callers) an array of child
// nodes that replaces item.content. `entityKids` are the entity's own children (a page's top-level blocks, a block-ref
// card's referenced block): they are read first and flagged `direct`; the card block's children follow. A note card is
// its own entity, so its children are direct. A block-ref card writes new attributes on the referenced block, unless
// that block is read-only (`readOnly`, readOnlyTarget): then the entity is not read and the card block takes them.
// `unknown`: the entity read failed or was capped, so the row plans no write.
export function tableRow(board, item, resolve, kids = null) {
  const items = board?.items;
  const parent = items?.get?.(item.parentUid);
  const section = parent?.type === "section" ? String(parent.title || "") : "";
  const ref = entityRefOf(item);
  const opts = Array.isArray(kids) || kids == null ? {} : kids;
  const passThrough = opts.passThrough;
  const readOnly = opts.readOnly === true || readOnlyTarget(item);
  let assertions;
  if (Array.isArray(kids)) {
    assertions = assertionsOf(kids, { passThrough, parent: ref ? ref.uid ?? null : item.uid });
    for (const a of assertions) a.direct = true;
  } else {
    const own = ref && !readOnly && Array.isArray(opts.entityKids) ? assertionsOf(opts.entityKids, { passThrough, parent: ref.uid ?? null }) : [];
    for (const a of own) a.direct = true;
    const card = assertionsOf(item.content || [], { passThrough, parent: item.uid });
    for (const a of card) a.direct = !ref;
    assertions = own.concat(card);
  }
  const row = {
    uid: item.uid,
    kind: item.kind,
    title: itemLabel(item, resolve),
    section,
    type: item.kind || "",
    edited: item.edited ?? null,
    attrs: attrsOf(assertions, safeResolve(resolve)),
    assertions,
    entity: ref ? { ...ref } : { uid: item.uid },
  };
  if (item.kind === "block" && item.target?.uid && !readOnly) row.writeUid = item.target.uid;
  if (opts.unknown === true && !readOnly) row.unknown = true;
  return row;
}

// One row per card and nested board, in board order. Attribute children keep
// their block uid so a cell can mount renderBlock. BT_attr* and the fixed
// column names are not columns.
// `extra` (optional): { of(item) -> the entity's own children or null, names() -> pass-through names }.
export function tableRows(board, resolve, extra = null) {
  const items = board?.items;
  if (!items || typeof items.get !== "function") return [];
  const order = Array.isArray(board.order) ? board.order : [...items.keys()];
  let passThrough;
  try { passThrough = extra?.names?.(); } catch { passThrough = undefined; }
  const rows = [];
  for (const uid of order) {
    const item = items.get(uid);
    if (!isTableRow(item)) continue;
    let entityKids = null;
    let unknown = false;
    try { entityKids = extra?.of?.(item) ?? null; } catch { entityKids = null; }
    try { unknown = extra?.unknown?.(item) === true; } catch { unknown = true; }
    let readOnly = false;
    try { readOnly = extra?.readOnlyOf?.(item) === true; } catch { readOnly = false; }
    rows.push(tableRow(board, item, resolve, { entityKids, passThrough, unknown, readOnly }));
  }
  return rows;
}

// F1: one card's row read fresh (extra.reread) just before a drop or fill plans a write. null when not a row.
export function freshRow(board, uid, resolve, extra) {
  const item = board?.items?.get?.(uid);
  if (!isTableRow(item)) return null;
  try { extra?.reread?.(item); } catch { /* the row below is unknown */ }
  return tableRows({ items: board.items, order: [uid] }, resolve, extra)[0] ?? null;
}
