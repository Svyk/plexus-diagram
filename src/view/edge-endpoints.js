// v3.50 endpoint picker: the arrow bar's `From ▾ → To ▾` pills and the outline popover that anchors an end on a
// child block of its card, or back on the whole card.
import { plainText } from "../model/schema.js";
import { taskAttrId } from "../model/tasks.js";
import { isStructuralString } from "../model/regions.js";
import { isSourceAttrString } from "../model/pdf-pin.js";

const PICKABLE = new Set(["note", "block", "page"]);

const childString = (c) => c?.[":block/string"] ?? c?.string ?? "";
const childKids = (c) => c?.[":block/children"] ?? c?.children ?? [];
const childUid = (c) => c?.[":block/uid"] ?? c?.uid ?? "";
const childOrder = (c) => c?.[":block/order"] ?? c?.order;
// Same rows the card draws: Better Tasks attributes, region containers and source pins are not blocks to aim at.
const skipChildString = (s) => taskAttrId(s) !== null || isStructuralString(s) || isSourceAttrString(s);

const safeRead = (readBlock, uid) => {
  if (!uid || typeof readBlock !== "function") return null;
  try {
    const text = readBlock(uid);
    return typeof text === "string" ? text : null;
  } catch {
    return null;
  }
};

const sorted = (list) => {
  const arr = Array.isArray(list) ? list.slice() : [];
  if (arr.some((c) => typeof childOrder(c) === "number")) arr.sort((a, b) => (childOrder(a) ?? 0) - (childOrder(b) ?? 0));
  return arr;
};

export function endpointLabel(raw, fallback = "Untitled", maxLen = 28) {
  const line = String(raw ?? "").split("\n").find((l) => l.trim() !== "") ?? "";
  const text = plainText(line, maxLen);
  return text || String(fallback ?? "");
}

function findTextInContent(content, uid) {
  const stack = Array.isArray(content) ? content.slice() : [];
  while (stack.length) {
    const c = stack.pop();
    if (childUid(c) === uid) return childString(c);
    const kids = childKids(c);
    if (Array.isArray(kids)) stack.push(...kids);
  }
  return null;
}

export function buildEdgeEndpoints({ edge, board, readBlock } = {}) {
  const out = { from: null, to: null };
  if (!edge) return out;
  for (const end of ["from", "to"]) {
    const cardUid = edge[end];
    const item = cardUid ? board?.items?.get?.(cardUid) : null;
    if (!item || item.type === "section" || item.kind === "board") continue;
    const blockUid = String(edge[end === "from" ? "fromBlock" : "toBlock"] || "");
    const canPick = item.type === "card" && PICKABLE.has(item.kind);
    let cardTitle;
    if (item.kind === "page") cardTitle = item.title || item.string || item.target?.title;
    else if (item.kind === "block") cardTitle = safeRead(readBlock, item.target?.uid) || item.title || item.string;
    else cardTitle = item.string || item.title;
    const cardLabel = endpointLabel(cardTitle, item.kind === "page" ? "Page" : "Card", 24);
    const blockRaw = blockUid ? (safeRead(readBlock, blockUid) ?? findTextInContent(item.content, blockUid) ?? "") : "";
    const blockLabel = blockUid ? endpointLabel(blockRaw, "Block", 24) : cardLabel;
    const fullTitle = blockUid ? endpointLabel(blockRaw, blockUid, 120) : endpointLabel(cardTitle, cardLabel, 120);
    out[end] = { end, cardUid, cardLabel, blockUid, blockLabel, fullTitle, isBlock: Boolean(blockUid), canPick };
  }
  return out;
}

// Whole card first, then the outline depth first. The array carries `truncated` when rows were cut at maxRows.
export function flattenEndpointTree({ cardLabel, blocks, maxDepth = 5, maxRows = 60 } = {}) {
  const rows = [{ uid: "", depth: 0, label: endpointLabel(cardLabel, "Card", 48), isRoot: true }];
  let count = 0;
  let truncated = false;
  const walk = (list, depth) => {
    for (const c of sorted(list)) {
      if (truncated) return;
      const str = childString(c);
      if (skipChildString(str)) continue;
      const uid = childUid(c);
      if (!uid) continue;
      if (count >= maxRows) { truncated = true; return; }
      rows.push({ uid, depth, label: endpointLabel(str, "(empty block)", 48), isRoot: false });
      count += 1;
      if (depth < maxDepth) walk(childKids(c), depth + 1);
    }
  };
  walk(blocks, 1);
  rows.truncated = truncated;
  return rows;
}

export function renderEndpointPicker(pop, { doc = globalThis.document, desc, loadTree, onPick, listen, onLayout } = {}) {
  const on = typeof listen === "function" ? listen : (node, type, fn) => node.addEventListener(type, fn);
  const make = (tag, cls, parent, text) => {
    const node = doc.createElement(tag);
    node.className = cls;
    if (text !== undefined) node.textContent = text;
    parent?.append(node);
    return node;
  };
  make("div", "pxd-ep__head", pop, desc?.end === "to" ? "Anchor end on…" : "Anchor start on…");
  const list = make("div", "pxd-ep__list", pop);
  list.setAttribute("role", "menu");
  const active = String(desc?.blockUid || "");
  const paint = (blocks, loading = false) => {
    list.replaceChildren();
    const rows = flattenEndpointTree({ cardLabel: desc?.cardLabel, blocks });
    for (const row of rows) {
      const on1 = row.uid === active;
      const b = make("button", `pxd-ep__row${row.isRoot ? " pxd-ep__row--root" : ""}${on1 ? " pxd-ep__row--active" : ""}`, list);
      b.type = "button";
      b.setAttribute("role", "menuitemradio");
      b.setAttribute("aria-checked", on1 ? "true" : "false");
      b.dataset.uid = row.uid;
      if (!row.isRoot) {
        b.style.setProperty("--pxd-ep-depth", String(row.depth));
        make("span", "pxd-ep__dot", b).setAttribute("aria-hidden", "true");
      }
      make("span", "pxd-ep__label", b, row.label);
      if (row.isRoot) make("span", "pxd-ep__badge", b, "Whole card");
      if (on1) make("span", "pxd-ep__check", b, "✓").setAttribute("aria-hidden", "true");
      on(b, "click", (event) => {
        event?.preventDefault?.();
        event?.stopPropagation?.();
        onPick?.(row.uid || undefined);
      });
    }
    if (loading) make("div", "pxd-ep__empty", list, "Loading blocks…");
    else if (rows.length === 1) make("div", "pxd-ep__empty", list, "No child blocks");
    if (rows.truncated) make("div", "pxd-ep__empty", list, `Showing first ${rows.length - 1} blocks`);
  };
  let res;
  try { res = loadTree?.(); } catch { res = []; }
  if (typeof res?.then === "function") {
    paint([], true);
    res.then(
      (resolved) => {
        if (pop.isConnected === false) return;
        paint(Array.isArray(resolved) ? resolved : [], false);
        onLayout?.();
      },
      () => {
        if (pop.isConnected === false) return;
        paint([], false);
        onLayout?.();
      },
    );
  } else {
    paint(Array.isArray(res) ? res : [], false);
  }
  return { paint };
}
