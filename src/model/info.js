// Pure slices of a card for the Info panel. Roam stays the store; this file only shapes strings.

import { assertionsOf, displayValue } from "./attr-model.js";

export const PANEL_WIDTH_MIN = 260;
export const PANEL_WIDTH_MAX = 640;
export const PANEL_WIDTH_DEFAULT = 420;

// Dragging the panel's left edge. A negative screen delta widens it. The result stays in range.
export function nextPanelWidth(current, delta, { min = PANEL_WIDTH_MIN, max = PANEL_WIDTH_MAX } = {}) {
  const base = Number(current);
  const d = Number(delta);
  const start = Number.isFinite(base) ? base : PANEL_WIDTH_DEFAULT;
  const next = start + (Number.isFinite(d) ? d : 0);
  return Math.min(max, Math.max(min, Math.round(next)));
}

// Session list of open info cards. `add` appends a new uid; an existing uid only becomes current.
export function infoTabList(tabs, uid, { add = false } = {}) {
  const id = String(uid || "");
  const list = (tabs || []).filter((t) => t && t.uid).map((t) => ({ uid: String(t.uid) }));
  if (!id) return { tabs: list, current: list[0]?.uid || null };
  if (list.some((t) => t.uid === id)) return { tabs: list, current: id };
  if (!add) return { tabs: list, current: list[0]?.uid || null };
  const next = list.concat([{ uid: id }]);
  return { tabs: next, current: id };
}

// Drop one tab. Closing the current tab selects the neighbor that slides into its place.
export function closeInfoTab(tabs, current, uid) {
  const list = (tabs || []).filter((t) => t && t.uid && t.uid !== uid);
  let cur = current === uid ? null : current;
  if (!cur || !list.some((t) => t.uid === cur)) {
    const idx = (tabs || []).findIndex((t) => t && t.uid === uid);
    cur = list[idx]?.uid || list[idx - 1]?.uid || null;
  }
  return { tabs: list, current: cur };
}

// The entity's attributes from its child nodes (or plain strings): `Name:: value` tails, the values under a bare
// `Name::`, and relationship attributes as `Owner › Role`. The page card's own `[[title]]` is not an attribute.
// opts: { from (the page a proxy block sits on), passThrough, resolve (block uid -> text) }.
export function attributeRows(nodes, opts = {}) {
  const kids = [];
  for (const raw of nodes || []) {
    if (raw && typeof raw === "object") kids.push(raw);
    else if (raw != null) kids.push({ string: String(raw) });
  }
  const from = opts.from ? { from: String(opts.from) } : {};
  const out = [];
  const add = (list, prefix) => {
    for (const a of list) {
      const name = prefix ? `${prefix} › ${a.name}` : a.name;
      out.push({ name, value: displayValue(a, opts.resolve), ...from });
      if (a.rel?.length) add(a.rel, name);
    }
  };
  add(assertionsOf(kids, { passThrough: opts.passThrough }), "");
  return out;
}

// `#tag` and `#[[Page]]`. The same name is listed once, in first-seen order.
export function tagNames(text) {
  const out = [];
  const re = /#\[\[([^\]\n]+)\]\]|#([^\s#[\]()]+)/g;
  let match;
  const source = String(text ?? "");
  while ((match = re.exec(source))) {
    const name = String(match[1] || match[2] || "").trim();
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

// Boards already filtered toward plexus v2. A missing `v` is kept; any other `v` is dropped.
// N2: the Info tab's "On boards" list includes the board it is shown on. That one is marked `current` and goes last:
// the user is already there. The others keep their order.
export function markCurrentBoard(boards, currentUid) {
  const list = Array.isArray(boards) ? boards.filter((b) => b && b.uid) : [];
  const id = typeof currentUid === "string" ? currentUid : "";
  const rest = list.filter((b) => b.uid !== id).map((b) => ({ ...b, current: false }));
  const here = id ? list.filter((b) => b.uid === id).slice(0, 1).map((b) => ({ ...b, current: true })) : [];
  return [...rest, ...here];
}

export function boardsFromRows(rows, { limit = 20 } = {}) {
  const seen = new Set();
  const out = [];
  const cap = Number.isFinite(limit) && limit > 0 ? limit : 20;
  for (const row of rows || []) {
    if (!row?.uid || seen.has(row.uid)) continue;
    if (row.v != null && row.v !== 2) continue;
    seen.add(row.uid);
    out.push({
      uid: row.uid,
      title: row.title || "Untitled board",
      pageTitle: row.pageTitle || "",
    });
    if (out.length >= cap) break;
  }
  return out;
}
