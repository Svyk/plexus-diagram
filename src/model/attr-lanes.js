// PXD-11 attribute lanes. A lane section bound to one Name:: attribute splits along its long axis into one band
// per value plus a "none" band. A card's band is its block's value; a drop into another band plans one write on the
// first Name:: child (or a new one). Positions are never derived from values: a value changed in Roam moves the
// card's mark, not the card. Pure helpers, no Roam calls. BT_attr* names are refused here (Kanban owns them).

import { HIGHLIGHT_FIELD, TODO_FIELD, kanbanFields } from "./kanban.js";
import { columnNameOk, isTableRow, rowAssertions, tableRow } from "./table.js";
import { entityRefOf, planClearValue, planSetValue, refTokens, valueKey, valuesFor } from "./attr-model.js";

export { valueKey };

// Lane plexus keys: the bound attribute name and the band order seen at bind (raw values, none excluded).
export const LANE_ATTR_KEY = "attr";
export const LANE_BANDS_KEY = "bands";
export const LANE_NONE_LABEL = "none";
export const LANE_BAND_CAP = 16;
export const LANE_PAD = 16;
export const LANE_GAP = 12;

export const laneAttrOk = (name) => columnNameOk(name);

// Attribute names a lane can bind to: the Kanban field list without the marker and highlight fields.
export function laneFields(rows) {
  return kanbanFields(rows).filter((name) => name !== TODO_FIELD && name !== HIGHLIGHT_FIELD && laneAttrOk(name));
}

// Value tokens with their offsets. A value made only of refs and tags (whitespace between) is one token per ref;
// anything else, commas between refs included, is the whole trimmed value.
export function valueTokens(value) {
  const text = String(value ?? "");
  const trimmed = text.trim();
  if (!trimmed) return [];
  const refs = refTokens(text);
  if (refs) return refs.map((t) => ({ raw: t.raw, at: t.at }));
  return [{ raw: trimmed, at: text.indexOf(trimmed) }];
}

// { key, raw, attr, tokens, two, values }. key "" is none. Values run across every Name:: assertion of the card (inline
// tail, refs, or the children of a bare Name::). `two` when the card has more than one value or a second Name:: block.
export function laneValueOf(row, name) {
  const assertions = rowAssertions(row);
  const values = valuesFor(assertions, name);
  const count = assertions.reduce((n, a) => n + (a.name === name ? 1 : 0), 0);
  const attr = (row?.attrs || []).find((a) => a?.name === name) || null;
  const first = values[0];
  const raw = first ? (first.kind === "page" || first.kind === "block" ? first.raw : String(first.raw).trim()) : "";
  return { key: first ? valueKey(raw) : "", raw, attr, tokens: values, values, two: values.length > 1 || count > 1 };
}

export function readLaneBind(plexus) {
  const name = typeof plexus?.[LANE_ATTR_KEY] === "string" ? plexus[LANE_ATTR_KEY].trim() : "";
  if (!name || !laneAttrOk(name)) return null;
  const bands = Array.isArray(plexus?.[LANE_BANDS_KEY])
    ? plexus[LANE_BANDS_KEY].filter((v) => typeof v === "string" && valueKey(v)).slice(0, LANE_BAND_CAP)
    : [];
  return { name, bands };
}

// Stored band order first, then values in card order, then none. Past the cap, more values sit in none.
export function laneBands(rows, name, stored = []) {
  const bands = [];
  const seen = new Set();
  const add = (raw) => {
    const key = valueKey(raw);
    if (!key || seen.has(key) || bands.length >= LANE_BAND_CAP) return;
    seen.add(key);
    bands.push({ key, raw: String(raw).trim(), label: key });
  };
  for (const raw of stored || []) add(raw);
  for (const row of rows || []) {
    const v = laneValueOf(row, name);
    if (v.key) add(v.raw);
  }
  bands.push({ key: "", raw: "", label: LANE_NONE_LABEL, none: true });
  return bands;
}

// The bands a bound lane shows and drops into: its stored values, then none. Only bind, Pull and "Add sub-lanes" change
// the stored list, so a value typed in Roam never moves a band edge under a card that stays where it is.
export const shownBands = (stored) => laneBands([], "", stored);

// Values on the lane's cards that have no band yet (up to the cap): offered by "Add sub-lanes for new values".
export function newLaneValues(rows, name, stored) {
  const room = LANE_BAND_CAP - (stored || []).length;
  if (room <= 0) return [];
  const all = laneBands(rows, name, stored);
  return all.filter((b) => !b.none).slice((stored || []).filter((v) => valueKey(v)).length).slice(0, room).map((b) => b.raw);
}

// Adding bands keeps every old band edge: the lane grows along its band axis by one old band size per new value, and
// the none band (last) moves by that much, so a card in none is shifted with it and stays in none.
export function growLane({ w, h, axis, count, added }) {
  const n0 = Math.max(1, count);
  const vertical = axisOf(axis) === "vertical";
  const band = (vertical ? h : w) / n0;
  const shift = band * added;
  return { band, shift, noneIndex: n0 - 1, count: n0 + added, ...(vertical ? { w, h: h + shift } : { w: w + shift, h }) };
}

export const serializeBands = (bands) => (bands || []).filter((b) => !b.none && b.key).map((b) => b.raw);

// The band a card sits in by value: its key's band, none when the key has no band (or past the cap).
export function bandOfRow(bands, row, name) {
  const { key } = laneValueOf(row, name);
  const i = key ? bands.findIndex((b) => b.key === key) : -1;
  return i >= 0 ? i : bands.length - 1;
}

const axisOf = (axis) => (axis === "vertical" ? "vertical" : "horizontal");

// Horizontal lanes band along x, vertical lanes along y.
export function bandRect(rect, axis, count, i) {
  const n = Math.max(1, count);
  if (axisOf(axis) === "vertical") {
    const h = rect.h / n;
    return { x: rect.x, y: rect.y + h * i, w: rect.w, h };
  }
  const w = rect.w / n;
  return { x: rect.x + w * i, y: rect.y, w, h: rect.h };
}

export function bandIndexAt(rect, axis, count, point) {
  const n = Math.max(1, count);
  const vertical = axisOf(axis) === "vertical";
  const span = vertical ? rect.h : rect.w;
  if (!(span > 0)) return 0;
  const off = vertical ? point.y - rect.y : point.x - rect.x;
  return Math.min(n - 1, Math.max(0, Math.floor((off / span) * n)));
}

// The along-axis shift that keeps a dropped card inside its band (centered when wider than the band), so a lane's
// auto-fit never grows along the band axis and moves the band edges under other cards. Cross-axis is left alone.
// `lane` and `pad` keep the outer bands clear of the lane edge by the fit padding.
export function snapIntoBand(band, axis, r, lane = null, pad = 0) {
  const vertical = axisOf(axis) === "vertical";
  let start = vertical ? band.y : band.x;
  let end = start + (vertical ? band.h : band.w);
  if (lane) {
    const ls = vertical ? lane.y : lane.x;
    start = Math.max(start, ls + pad);
    end = Math.min(end, ls + (vertical ? lane.h : lane.w) - pad);
  }
  const span = Math.max(0, end - start);
  const pos = vertical ? r.y : r.x;
  const size = vertical ? r.h : r.w;
  const want = size >= span ? start + (span - size) / 2 : Math.min(Math.max(pos, start), start + span - size);
  const d = want - pos;
  return vertical ? { dx: 0, dy: d } : { dx: d, dy: 0 };
}

// One drop into `band`, planned by attr-model: the first value's block is rewritten (inline tail or the value child;
// a later value is swapped to the front), or Name:: is created under `row.writeUid ?? row.uid` when the card has
// none. The none band clears a single value (a leaf value child is deleted); a card with two values cannot become none
// without losing one, so it plans nothing. Ops: string, create, or delete with a restore.
export function planLaneDrop({ name, row, band, passThrough } = {}) {
  if (!row?.uid || row.unknown || !band || !laneAttrOk(name)) return null;
  const attr = name.trim();
  const v = laneValueOf(row, attr);
  const assertions = rowAssertions(row);
  if (band.none) {
    if (!v.key || v.two) return null;
    return planClearValue({ name: attr, assertions });
  }
  if (v.key === band.key) return null;
  return planSetValue({ name: attr, assertions, raw: band.raw, home: row.writeUid ?? row.uid, passThrough });
}

// Bind layout: each card centered in its band, stacked across the lane. The lane grows so every band fits its
// widest card (horizontal) or tallest card (vertical) and the longest stack. Positions are relative to the lane.
export function arrangeLane({ w, h, axis, bands, cards, pad = LANE_PAD, gap = LANE_GAP } = {}) {
  const n = Math.max(1, bands?.length || 1);
  const vertical = axisOf(axis) === "vertical";
  const along = (c) => (vertical ? c.h : c.w);
  const across = (c) => (vertical ? c.w : c.h);
  const list = cards || [];
  const bandSize = Math.max((vertical ? h : w) / n, ...list.map((c) => along(c) + pad * 2));
  const stacks = Array.from({ length: n }, () => pad);
  const out = [];
  for (const c of list) {
    const i = Math.min(n - 1, Math.max(0, c.band ?? n - 1));
    const a = bandSize * i + (bandSize - along(c)) / 2;
    const b = stacks[i];
    stacks[i] += across(c) + gap;
    out.push(vertical ? { uid: c.uid, x: b, y: a } : { uid: c.uid, x: a, y: b });
  }
  const cross = Math.max(vertical ? w : h, ...stacks.map((s) => s - gap + pad));
  const size = vertical ? { w: cross, h: bandSize * n } : { w: bandSize * n, h: cross };
  return { ...size, cards: out };
}

// Rows for a lane's member cards (tableRows shape). A block-ref card reads the referenced block's children
// (`readKids(targetUid)`) and writes to that block (`writeUid`); a page card reads the page's top-level blocks
// (`readKids({ title, uid })`). The card block's own children follow. Sections and text are not rows.
// `readOnly(item)` (optional): true when the card's target block must not be written (a roam-plexus drawing or
// shape); the entity is then not read and new attributes go on the card block. A null read is unknown: no write.
export function laneRow(board, item, readKids, resolve, passThrough, readOnly = null) {
  const ref = entityRefOf(item);
  let ro = false;
  if (ref && typeof readOnly === "function") {
    try { ro = readOnly(item) === true; } catch { ro = true; }
  }
  let entityKids = null;
  let unknown = false;
  if (ref && !ro && typeof readKids === "function") {
    try { entityKids = readKids(item.kind === "block" ? ref.uid : ref); } catch { entityKids = null; }
    if (entityKids === undefined) entityKids = [];
    unknown = entityKids === null;
  }
  return tableRow(board, item, resolve, { entityKids, passThrough, unknown, readOnly: ro });
}

export function laneRows(board, laneUid, readKids, resolve, passThrough) {
  const lane = board?.items?.get(laneUid);
  const rows = [];
  for (const id of lane?.members || []) {
    const item = board.items.get(id);
    if (isTableRow(item)) rows.push(laneRow(board, item, readKids, resolve, passThrough));
  }
  return rows;
}

// What the view draws: the bands with their card counts, and the mark of each member card.
export function laneView(bands, rows, name) {
  const counts = bands.map(() => 0);
  const marks = new Map();
  for (const row of rows) {
    const i = bandOfRow(bands, row, name);
    counts[i] += 1;
    const v = laneValueOf(row, name);
    // A value with no band (typed in Roam, or past the cap) is shown on the mark and counted nowhere.
    const loose = Boolean(v.key) && !bands.some((b) => b.key === v.key);
    if (loose) counts[i] -= 1;
    marks.set(row.uid, { label: v.key || LANE_NONE_LABEL, ...(v.key ? {} : { none: true }), ...(v.two ? { two: true } : {}), ...(loose ? { loose: true } : {}), name });
  }
  return { bands: bands.map((b, i) => ({ key: b.key, label: b.label, n: counts[i], ...(b.none ? { none: true } : {}) })), marks };
}

// R10: rects a new card from the library stays out of: every bound lane, except one that holds the selected item (or
// is the selected item), so "beside the selection" can still land in the selection's own lane.
export function laneAvoidRects(board, rects, selUid = null) {
  const items = board?.items;
  if (!items || typeof items.values !== "function") return [];
  const own = new Set();
  for (let cur = selUid, hop = 0; cur && hop < 64; hop += 1) {
    own.add(cur);
    cur = items.get(cur)?.parentUid ?? null;
  }
  const out = [];
  for (const item of items.values()) {
    if (item?.type !== "section" || item.look !== "lane" || !item.laneAttr || own.has(item.uid)) continue;
    const r = rects?.get?.(item.uid);
    if (r) out.push({ x: r.x, y: r.y, w: r.w, h: r.h });
  }
  return out;
}
