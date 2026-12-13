// HEP-7: Focus chosen blocks of a page card (or block card with children). Pure model.
// Storage: `plexus.focus` (array of block uids) on the CARD block's props. Never modifies the underlying page.

import { mergePropsForWrite, readPlexus } from "./schema.js";

export const CARD_FOCUS_MAX = 500;

export function normalizeFocusUids(raw) {
  if (!Array.isArray(raw)) return null;
  const out = [];
  const seen = new Set();
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const uid = entry.trim();
    if (!uid || seen.has(uid)) continue;
    seen.add(uid);
    out.push(uid);
    if (out.length >= CARD_FOCUS_MAX) break;
  }
  return out.length ? out : null;
}

export function readFocusUids(props) {
  if (!props || typeof props !== "object") return null;
  const plexus = readPlexus(props) || readPlexus(props.props) || readPlexus(props[":block/props"]);
  if (plexus && Object.prototype.hasOwnProperty.call(plexus, "focus")) {
    return normalizeFocusUids(plexus.focus);
  }
  if (Array.isArray(props.focus)) return normalizeFocusUids(props.focus);
  return null;
}

export function writeFocusUids(props, uids) {
  const normalized = normalizeFocusUids(uids);
  const base = readPlexus(props);
  const next = base ? { ...base } : {};
  if (normalized) next.focus = normalized;
  else delete next.focus;
  return mergePropsForWrite(props, Object.keys(next).length ? next : null);
}

const uidOf = (node) => {
  const u = node?.[":block/uid"] ?? node?.uid;
  return typeof u === "string" ? u.trim() : "";
};

const childrenOf = (node) => {
  const kids = node?.[":block/children"] ?? node?.children;
  return Array.isArray(kids) ? kids : [];
};

const stringOf = (node) => {
  const s = node?.[":block/string"] ?? node?.string;
  return typeof s === "string" ? s : "";
};

// Returns only matching blocks (preserving their full child subtrees). Deleted uids drop out quietly.
// If focusUids is empty/null, returns the full input array unchanged.
// If focusUids is non-empty and every chosen uid was deleted, returns [] so callers can show a clear restore state.
export function filterFocusedBlocks(blocks, focusUids) {
  const list = Array.isArray(blocks) ? blocks : [];
  const wantedList = normalizeFocusUids(focusUids);
  if (!wantedList) return list;
  const wanted = new Set(wantedList);
  const matched = [];
  const walk = (nodes) => {
    for (const node of nodes) {
      if (!node || typeof node !== "object") continue;
      const uid = uidOf(node);
      if (uid && wanted.has(uid)) {
        matched.push(node);
        continue;
      }
      const kids = childrenOf(node);
      if (kids.length) walk(kids);
    }
  };
  walk(list);
  return matched;
}

export function focusCountLabel(shown, total) {
  const s = Math.max(0, Math.floor(Number(shown) || 0));
  const t = Math.max(0, Math.floor(Number(total) || 0));
  return `${s} of ${t} ${t === 1 ? "block" : "blocks"}`;
}

export function summarizeCardFocus(blocks, focusUids) {
  const list = Array.isArray(blocks) ? blocks : [];
  const normalized = normalizeFocusUids(focusUids);
  const total = list.length;
  if (!normalized) {
    return { active: false, blocks: list, shown: total, total, allDeleted: false, label: "" };
  }
  const matched = filterFocusedBlocks(list, normalized);
  const shown = matched.length;
  const effectiveTotal = Math.max(total, shown);
  return {
    active: true,
    blocks: matched,
    shown,
    total: effectiveTotal,
    allDeleted: shown === 0,
    label: focusCountLabel(shown, effectiveTotal),
  };
}

// Plain readable rows for the focus checklist popover (top-level child blocks + any already-focused nested blocks).
export function selectableFocusRows(blocks, currentFocus = null) {
  const list = Array.isArray(blocks) ? blocks : [];
  const rows = [];
  const seen = new Set();
  for (const node of list) {
    const uid = uidOf(node);
    if (!uid || seen.has(uid)) continue;
    seen.add(uid);
    const kids = childrenOf(node);
    rows.push({
      uid,
      text: stringOf(node).trim() || "(empty block)",
      childCount: kids.length,
      depth: 0,
    });
  }
  const active = normalizeFocusUids(currentFocus);
  if (active) {
    const wanted = new Set(active.filter((u) => !seen.has(u)));
    if (wanted.size) {
      const walkNested = (nodes, depth) => {
        for (const node of nodes) {
          const uid = uidOf(node);
          const kids = childrenOf(node);
          if (uid && wanted.has(uid) && !seen.has(uid)) {
            seen.add(uid);
            rows.push({
              uid,
              text: stringOf(node).trim() || "(empty block)",
              childCount: kids.length,
              depth,
            });
          }
          if (kids.length) walkNested(kids, depth + 1);
        }
      };
      for (const node of list) walkNested(childrenOf(node), 1);
    }
  }
  return rows;
}
