// The board's table of contents: sections and landmarks in outline order (the presenter's order), then
// trails, then saved views. Pure and read-only: one outlineOrder pass, no per-item walks.
import { outlineOrder, worldRects } from "./board.js";
import { itemLabel, plainText } from "./schema.js";

export function boardContents(board) {
  const rows = [];
  if (!board?.items) return { rows, sig: "" };
  for (const uid of outlineOrder(board)) {
    const it = board.items.get(uid);
    if (!it) continue;
    const depth = Number.isFinite(it.depth) ? it.depth : 0;
    if (it.type === "section") {
      const row = { kind: "section", uid, title: plainText(it.title || it.string, 80) || "Section", depth, count: it.members.length, color: it.color || null };
      if (it.landmark === true) row.glyph = it.glyph || "";
      rows.push(row);
    } else if (it.landmark === true) {
      rows.push({ kind: "landmark", uid, title: plainText(it.title || it.string, 80) || "Card", depth, glyph: it.glyph || "" });
    }
  }
  for (const trail of board.trails || []) {
    let count = 0;
    for (const stop of trail?.stops || []) if (stop?.ref && board.items.has(stop.ref)) count += 1;
    rows.push({ kind: "trail", uid: trail.uid, title: trail.name || "Trail", count });
  }
  for (const view of board.views || []) rows.push({ kind: "view", uid: view.uid, title: view.caption || "View" });
  return { rows, sig: rowsSig(rows) };
}

export function rowsSig(rows) {
  let out = "";
  for (const r of rows) out += `${r.kind || "section"}\u0001${r.uid}\u0001${r.title ?? ""}\u0001${r.depth ?? 0}\u0001${r.count ?? ""}\u0001${r.color ?? ""}\u0001${r.glyph ?? ""}\u0002`;
  return out;
}

// HEP-6. The Contents tab as a folding outline: sections with their sub-sections and cards, nested boards and loose
// cards, from the in-memory board only (no graph reads or writes). `order` is "outline" (the Roam outline order, the
// presenter's order) or "reading" (siblings top to bottom, then left to right; they share a parent, so their own x/y
// compare). `filter` keeps a matching row with everything under it, and the rows above a match. `resolve(uid)` gives
// a block ref card its text. Trails and saved views come back as a flat footer, as in boardContents.
const NODE_TITLE_MAX = 80;

function nodeOf(board, uid, depth, parentUid, resolve) {
  const it = board.items.get(uid);
  if (!it) return null;
  const node = { kind: "card", uid, title: "", depth, parentUid: parentUid || null, children: [] };
  if (it.type === "section") {
    node.kind = "section";
    node.title = plainText(it.title || it.string, NODE_TITLE_MAX) || "Section";
    node.count = Array.isArray(it.members) ? it.members.length : 0;
    if (it.landmark === true) node.glyph = it.glyph || "";
  } else {
    if (it.kind === "board") node.kind = "board";
    else if (it.landmark === true) { node.kind = "landmark"; node.glyph = it.glyph || ""; }
    node.type = it.kind || it.type || "card";
    node.title = itemLabel(it, resolve) || plainText(it.title || it.string, NODE_TITLE_MAX) || (it.kind === "board" ? "Untitled board" : "Card");
    if (node.title.length > NODE_TITLE_MAX) node.title = node.title.slice(0, NODE_TITLE_MAX);
  }
  node.color = it.color || null;
  return node;
}

function siblingOrder(board, uids, order) {
  const list = (uids || []).filter((u) => board.items.has(u));
  if (order === "reading") {
    return list
      .map((u, i) => ({ u, i, it: board.items.get(u) }))
      .sort((a, b) => (a.it.y - b.it.y) || (a.it.x - b.it.x) || (a.i - b.i))
      .map(({ u }) => u);
  }
  return list
    .map((u, i) => ({ u, i, o: board.items.get(u)?.order ?? i }))
    .sort((a, b) => a.o - b.o || a.i - b.i)
    .map(({ u }) => u);
}

export function boardContentsTree(board, { filter = "", resolve = null, order = "outline" } = {}) {
  const tree = [];
  const footer = [];
  if (!board?.items) return { tree, footer, total: 0, shown: 0, sig: "" };
  const needle = String(filter ?? "").trim().toLowerCase();
  let total = 0;
  let shown = 0;
  // Depth-first. Sections nest a few levels at most; a matching row keeps everything under it.
  const build = (uids, depth, parentUid, ancestorHit) => {
    const out = [];
    for (const uid of siblingOrder(board, uids, order)) {
      const node = nodeOf(board, uid, depth, parentUid, resolve);
      if (!node) continue;
      total += 1;
      const hit = !needle || ancestorHit || node.title.toLowerCase().includes(needle);
      const it = board.items.get(uid);
      if (it.type === "section" && it.members?.length) node.children = build(it.members, depth + 1, uid, hit);
      if (!hit && !node.children.length) continue;
      if (needle && !hit) node.via = true;
      shown += 1;
      out.push(node);
    }
    return out;
  };
  tree.push(...build(board.roots || [], 0, null, false));
  for (const trail of board.trails || []) {
    let count = 0;
    for (const stop of trail?.stops || []) if (stop?.ref && board.items.has(stop.ref)) count += 1;
    const title = trail.name || "Trail";
    if (needle && !title.toLowerCase().includes(needle)) continue;
    footer.push({ kind: "trail", uid: trail.uid, title, count });
  }
  for (const view of board.views || []) {
    const title = view.caption || "View";
    if (needle && !title.toLowerCase().includes(needle)) continue;
    footer.push({ kind: "view", uid: view.uid, title });
  }
  return { tree, footer, total, shown, sig: treeSig(tree, footer) };
}

export function treeSig(tree, footer = []) {
  let out = "";
  const stack = [...(tree || [])].reverse();
  while (stack.length) {
    const n = stack.pop();
    out += `${n.kind}\u0001${n.uid}\u0001${n.title}\u0001${n.depth}\u0001${n.count ?? ""}\u0001${n.color ?? ""}\u0001${n.glyph ?? ""}\u0001${n.via ? 1 : 0}\u0002`;
    for (let i = (n.children?.length || 0) - 1; i >= 0; i -= 1) stack.push(n.children[i]);
  }
  return out + rowsSig(footer);
}

// Rows on screen in order: a folded section's children are left out (unless a filter is on: then every match shows).
export function flattenContents(tree, { folded = new Set(), filtering = false } = {}) {
  const rows = [];
  const stack = [...(tree || [])].reverse();
  while (stack.length) {
    const n = stack.pop();
    rows.push(n);
    if (!n.children?.length) continue;
    if (!filtering && folded.has(n.uid)) continue;
    for (let i = n.children.length - 1; i >= 0; i -= 1) stack.push(n.children[i]);
  }
  return rows;
}

// The row that stays lit while the camera moves: of the cards that overlap the view, the one whose center is nearest
// the view's center; with none, the innermost section holding the view's center, else the section nearest it. `rects`
// are world rects (worldRects(board)). Also returns the chain of section uids above it, so a folded section can carry
// the light instead.
export function activeInViewport(board, viewport, { rects = null } = {}) {
  const none = { uid: null, chain: [] };
  if (!board?.items || !viewport || !(viewport.w > 0) || !(viewport.h > 0)) return none;
  const r = rects || worldRects(board);
  const cx = viewport.x + viewport.w / 2;
  const cy = viewport.y + viewport.h / 2;
  let bestCard = null;
  let cardD = Infinity;
  let bestSection = null;
  let sectionD = Infinity;
  let inner = null;
  let innerDepth = -1;
  for (const it of board.items.values()) {
    const rect = r.get(it.uid);
    if (!rect) continue;
    if (rect.x > viewport.x + viewport.w || rect.y > viewport.y + viewport.h || rect.x + rect.w < viewport.x || rect.y + rect.h < viewport.y) continue;
    const dx = rect.x + rect.w / 2 - cx;
    const dy = rect.y + rect.h / 2 - cy;
    const d = dx * dx + dy * dy;
    if (it.type === "section") {
      if (d < sectionD) { sectionD = d; bestSection = it.uid; }
      const depth = Number(it.depth) || 0;
      if (cx >= rect.x && cx <= rect.x + rect.w && cy >= rect.y && cy <= rect.y + rect.h && depth > innerDepth) { inner = it.uid; innerDepth = depth; }
    } else if (d < cardD) { cardD = d; bestCard = it.uid; }
  }
  const uid = bestCard || inner || bestSection;
  if (!uid) return none;
  const chain = [];
  let p = board.items.get(uid)?.parentUid;
  for (let n = 0; p && p !== board.uid && n < 64; n += 1) {
    chain.push(p);
    p = board.items.get(p)?.parentUid;
  }
  return { uid, chain };
}
