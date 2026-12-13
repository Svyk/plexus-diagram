// S1-b: a mind map is one ordinary Roam outline drawn as a tree. The card's block is the root and its descendants
// are the nodes; only the root has stored geometry (its top-left, in the card's plexus x/y). Every node position comes
// from this tidy-tree layout, so the outline is the single source of truth: an edit anywhere in Roam changes the map.
// Pure: no DOM, no Roam calls. Node sizes are estimated from the text, so the model, the canvas tier and the exports
// all agree without measuring.
import { plainText, readMind, readPlexus, styleColor, DEFAULT_MIND } from "./schema.js";
import { branchColor } from "./mindmap.js";

export { MIND_MAP_DIRS, MIND_MAP_SPACINGS, MIND_MAP_COLORS, DEFAULT_MIND, readMind, writeMind } from "./schema.js";
// h: from a parent's edge to its children; v: between sibling subtrees. Normal is Heptabase's 100 and 24.
export const MIND_MAP_GAPS = Object.freeze({
  compact: Object.freeze({ h: 64, v: 14 }),
  normal: Object.freeze({ h: 100, v: 24 }),
  airy: Object.freeze({ h: 140, v: 40 }),
});
// Past this many nodes the rest of the outline is drawn as a "+ N" bubble on the last laid-out parent.
export const MIND_NODE_CAP = 2000;
// The card's frame around the tree, in board units.
export const MIND_PAD = 16;

// Depth sets the type: the root is the largest, first branches medium, the rest body size.
export const mindFont = (depth) => (depth === 0 ? 17 : depth === 1 ? 14 : 13);
const MAX_W = (depth) => (depth === 0 ? 280 : 240);
const PAD_X = (depth) => (depth === 0 ? 16 : 11);
const PAD_Y = (depth) => (depth === 0 ? 9 : 5);
// Average advance in em for the UI font at each depth's weight (root 700, first branches 600, the rest 400; Inter
// measured in Roam). Q3: one figure for all three made bold titles a few px too wide for their box, so "Alpha" broke
// into "Alph / a".
const CHAR_AT = (depth) => (depth === 0 ? 0.58 : depth === 1 ? 0.57 : 0.56);
// The node's border, inside its box (box-sizing: border-box in mind.css): root 2px, first branches 1.5px a side.
const BORDER = (depth) => (depth === 0 ? 4 : depth === 1 ? 3 : 0);
const LINE = 1.35;
const MAX_LINES = 6;

// Estimated box for a node's text: one line up to the max width, then wrapping (up to six lines).
// Q3: the lines a node's text breaks into, by the same estimate nodeSize uses, for pictures drawn without a DOM (the SVG
// export drew every node as one line, so a long title ran out of its box). Past six lines the last one ends in "…".
export function nodeLines(text, depth) {
  const font = mindFont(depth);
  const pad = PAD_X(depth) + BORDER(depth) / 2;
  const inner = MAX_W(depth) - pad * 2;
  const step = font * CHAR_AT(depth);
  const fit = Math.max(1, Math.floor(inner / step));
  const out = [];
  let cur = "";
  for (const word of String(text || "").split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${word}` : word;
    if (next.length * step <= inner || !cur) cur = next;
    else { out.push(cur); cur = word; }
    while (cur.length > fit) { out.push(cur.slice(0, fit)); cur = cur.slice(fit); }
  }
  if (cur || !out.length) out.push(cur);
  if (out.length > MAX_LINES) {
    out.length = MAX_LINES;
    out[MAX_LINES - 1] = `${out[MAX_LINES - 1].slice(0, Math.max(0, fit - 1))}…`;
  }
  return out;
}

export function nodeSize(text, depth) {
  const font = mindFont(depth);
  const s = String(text || "");
  const pad = PAD_X(depth) + BORDER(depth) / 2;
  const inner = MAX_W(depth) - pad * 2;
  const CHAR = CHAR_AT(depth);
  const words = s.split(/\s+/).filter(Boolean);
  const adv = (t) => t.length * font * CHAR;
  let lines = 1;
  let widest = 0;
  let cur = 0;
  for (const word of words) {
    const ww = adv(word);
    const next = cur ? cur + font * CHAR + ww : ww;
    if (next <= inner || !cur) {
      cur = Math.min(next, inner);
      if (ww > inner) lines += Math.ceil(ww / inner) - 1;
    } else {
      widest = Math.max(widest, cur);
      lines += 1;
      cur = Math.min(ww, inner);
    }
  }
  widest = Math.max(widest, cur);
  lines = Math.min(MAX_LINES, lines);
  const minW = depth === 0 ? 96 : 44;
  const w = Math.ceil(Math.max(minW, Math.min(MAX_W(depth), widest + pad * 2 + 1)));
  const h = Math.round(lines * font * LINE + PAD_Y(depth) * 2);
  return { w, h, font, lines };
}

const kidsOf = (n) => {
  const k = n?.[":block/children"] ?? n?.children ?? [];
  if (!Array.isArray(k) || !k.length) return [];
  return k.slice().sort((a, b) => (a?.[":block/order"] ?? a?.order ?? 0) - (b?.[":block/order"] ?? b?.order ?? 0));
};
const uidOf = (n) => n?.[":block/uid"] ?? n?.uid ?? "";
const strOf = (n) => String(n?.[":block/string"] ?? n?.string ?? "");
const openOf = (n) => (n?.[":block/open"] ?? n?.open) !== false;
// R11 HEP-17: a branch node's own colour (its block's plexus.color); its descendants take it too.
const ownColorOf = (n) => styleColor(readPlexus(n?.[":block/props"] ?? n?.props)?.color) || null;
const refsOf = (n) => {
  const r = n?.[":block/refs"] ?? n?.refs;
  return Array.isArray(r) ? r : r ? [r] : [];
};

// Block refs ((uid)) in a string replaced by the referenced blocks' strings, `depth` levels deep (a ref inside the
// referenced text resolves once more). An alias [label](((uid))) keeps its label. blockText(uid) gives a string, or
// null when it is not known: that ref stays as it is.
const REF_RE = /(?<!\]\()\(\(([\w-]+)\)\)/g;
export function resolveBlockRefs(string, blockText, depth = 2) {
  const s = String(string ?? "");
  if (typeof blockText !== "function" || depth <= 0 || !s.includes("((")) return s;
  return s.replace(REF_RE, (all, uid) => {
    let text = null;
    try { text = blockText(uid); } catch { text = null; }
    return typeof text === "string" ? resolveBlockRefs(text, blockText, depth - 1) : all;
  });
}

// Descendants of a node that are not drawn (closed, or past the cap): a count, so order does not matter and no sort.
const countAll = (n) => {
  const k = n?.[":block/children"] ?? n?.children;
  if (!Array.isArray(k)) return 0;
  let c = k.length;
  for (const x of k) c += countAll(x);
  return c;
};

// Lays the outline out. root: a pull node ({:block/uid, :block/string, :block/children, :block/open}) or the plain
// {uid, string, children, open} form. Returns positions relative to the root node's top-left at (0, 0):
// { rootUid, nodes: Map uid -> node, order: [uid], links: [[parentUid, childUid]], bounds: {x, y, w, h} }.
// A node: { uid, parentUid, depth, x, y, w, h, font, text, string, branch, side, kids: [uid], hidden, open, index }.
// hidden: descendants not drawn (a closed node, or past the node cap).
// sig: a signature of what the layout read (uids, text, open state and order of the drawn nodes, and each hidden
// count), built in the same walk, so it stops at the cap like the layout.
// X2-1: refText(uid) gives a referenced block's string from what is already read (null when it is not): a node whose
// text holds a block ref is sized for the text the screen renders, with the same two-level rule as the export. The
// ref bodies the board pull carried on the node come first. A ref that is not known yet keeps today's size and its uid
// lands in `missing`, so the caller can read it once off the hot path and lay out again.
// sizeOf(text, depth) and gaps override the node boxes and spacing (Turn into cards lays the tree out with card sizes).
export function mindLayout(root, mindIn = null, { refText = null, sizeOf = null, gaps = null } = {}) {
  const mind = readMind(mindIn) || { ...DEFAULT_MIND };
  const gap = gaps || MIND_MAP_GAPS[mind.spacing] || MIND_MAP_GAPS.normal;
  const nodes = new Map();
  const order = [];
  let count = 0;
  const sig = [mind.dir, mind.spacing, mind.colors];
  const missing = new Set();
  const build = (n, depth, parentUid, branch, side, index, inherited = null) => {
    const uid = uidOf(n);
    const string = strOf(n);
    let text = plainText(string, 400) || "";
    let shownSig = "";
    if (string.includes("((")) {
      const refs = refsOf(n);
      const lookup = (id) => {
        const carried = refs.find((r) => r?.[":block/uid"] === id)?.[":block/string"];
        if (typeof carried === "string") return carried;
        let got = null;
        if (typeof refText === "function") { try { got = refText(id); } catch { got = null; } }
        if (typeof got === "string") return got;
        missing.add(id);
        return null;
      };
      const resolved = resolveBlockRefs(string, lookup);
      if (resolved !== string) {
        text = plainText(resolved, 400) || "";
        shownSig = `=${text}`;
      }
    }
    const size = (typeof sizeOf === "function" && sizeOf(text || " ", depth)) || nodeSize(text || " ", depth);
    const kids = kidsOf(n);
    const open = openOf(n) || depth === 0;
    const color = depth > 0 ? ownColorOf(n) || inherited : null;
    const node = {
      uid, parentUid, depth, x: 0, y: 0, w: size.w, h: size.h, font: size.font ?? mindFont(depth), text, string,
      branch, side, kids: [], hidden: 0, open, index, sub: 0, ...(color ? { color } : {}),
    };
    nodes.set(uid, node);
    order.push(uid);
    count += 1;
    sig.push(`${depth}|${uid}|${openOf(n) ? 1 : 0}|${string}${shownSig}${color ? `|c=${color}` : ""}`);
    if (!kids.length) return node;
    if (!open) { node.hidden = countAll(n); sig.push(`-${node.hidden}`); return node; }
    kids.forEach((k, i) => {
      if (count >= MIND_NODE_CAP) { node.hidden += 1 + countAll(k); return; }
      const child = build(k, depth + 1, uid, depth === 0 ? i : branch, side, i, color);
      node.kids.push(child.uid);
    });
    if (node.hidden) sig.push(`+${node.hidden}`);
    return node;
  };
  const rootNode = build(root, 0, null, -1, 0, 0);
  const vertical = mind.dir === "down";
  // Breadth (the stacking axis) of a node box and of its whole subtree.
  const breadth = (n) => (vertical ? n.w : n.h);
  const length = (n) => (vertical ? n.h : n.w);
  const subOf = (n) => {
    if (!n.kids.length) { n.sub = breadth(n); return n.sub; }
    let sum = 0;
    n.kids.forEach((k, i) => { sum += subOf(nodes.get(k)) + (i ? gap.v : 0); });
    n.sub = Math.max(breadth(n), sum);
    return n.sub;
  };
  // Places n's children: along = where the child row starts on the main axis, `sign` +1 or -1.
  const place = (n, sign) => {
    if (!n.kids.length) return;
    const kids = n.kids.map((k) => nodes.get(k));
    let total = 0;
    kids.forEach((k, i) => { total += k.sub + (i ? gap.v : 0); });
    const centre = vertical ? n.x + n.w / 2 : n.y + n.h / 2;
    let cursor = centre - total / 2;
    for (const k of kids) {
      const mid = cursor + k.sub / 2;
      if (vertical) {
        k.x = mid - k.w / 2;
        k.y = n.y + n.h + gap.h;
      } else {
        k.y = mid - k.h / 2;
        k.x = sign > 0 ? n.x + n.w + gap.h : n.x - gap.h - k.w;
      }
      k.side = sign;
      place(k, sign);
      cursor += k.sub + gap.v;
    }
  };
  for (const k of rootNode.kids) subOf(nodes.get(k));
  rootNode.sub = breadth(rootNode);
  place(rootNode, 1);
  rootNode.side = 0;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const links = [];
  for (const uid of order) {
    const n = nodes.get(uid);
    x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y);
    x1 = Math.max(x1, n.x + n.w); y1 = Math.max(y1, n.y + n.h);
    if (n.parentUid) links.push([n.parentUid, uid]);
  }
  // A closed node's count bubble hangs past its outer edge.
  const BUBBLE = 24;
  for (const uid of order) {
    const n = nodes.get(uid);
    if (!n.hidden) continue;
    if (vertical) y1 = Math.max(y1, n.y + n.h + BUBBLE);
    else if (n.side < 0) x0 = Math.min(x0, n.x - BUBBLE);
    else x1 = Math.max(x1, n.x + n.w + BUBBLE);
  }
  return {
    rootUid: rootNode.uid, mind, nodes, order, links, sig: sig.join("\u0001"),
    bounds: { x: Math.floor(x0), y: Math.floor(y0), w: Math.ceil(x1 - Math.floor(x0)), h: Math.ceil(y1 - Math.floor(y0)) },
    ...(missing.size ? { missing: [...missing] } : {}),
  };
}

// The palette colour of a node's branch (null for the root, or in mono mode).
export function mindBranchColor(layout, uid) {
  const n = layout?.nodes?.get(uid);
  if (!n || n.depth === 0) return null;
  if (n.color) return n.color;
  if (layout.mind?.colors === "mono") return null;
  // branchColor(0) is gray, kept for the neutral root; branches take the nine colours after it.
  return branchColor(1 + (n.branch % 9));
}

// The connector from a parent to a child as one cubic curve (local coordinates).
export function mindLinkPath(layout, parentUid, childUid) {
  const p = layout.nodes.get(parentUid);
  const c = layout.nodes.get(childUid);
  if (!p || !c) return "";
  const r = (v) => Math.round(v * 10) / 10;
  if (layout.mind?.dir === "down") {
    const sx = p.x + p.w / 2, sy = p.y + p.h, ex = c.x + c.w / 2, ey = c.y;
    const my = (sy + ey) / 2;
    return `M${r(sx)} ${r(sy)}C${r(sx)} ${r(my)} ${r(ex)} ${r(my)} ${r(ex)} ${r(ey)}`;
  }
  const right = c.side >= 0;
  const sx = right ? p.x + p.w : p.x;
  const sy = p.y + p.h / 2;
  const ex = right ? c.x : c.x + c.w;
  const ey = c.y + c.h / 2;
  const mx = (sx + ex) / 2;
  return `M${r(sx)} ${r(sy)}C${r(mx)} ${r(sy)} ${r(mx)} ${r(ey)} ${r(ex)} ${r(ey)}`;
}

// Keyboard travel along the tree. key: ArrowLeft/Right/Up/Down. Right goes to a child and left to the parent;
// up and down move between siblings. In a vertical map the axes swap: down to a child, up to the parent.
export function mindNeighbor(layout, uid, key) {
  const n = layout?.nodes?.get(uid);
  if (!n) return null;
  const vertical = layout.mind?.dir === "down";
  const parent = n.parentUid ? layout.nodes.get(n.parentUid) : null;
  const firstKid = () => {
    if (!n.kids.length) return null;
    // The child nearest the node's centre line.
    const c = vertical ? n.x + n.w / 2 : n.y + n.h / 2;
    const mid = (k) => (vertical ? k.x + k.w / 2 : k.y + k.h / 2);
    const kids = n.kids.map((k) => layout.nodes.get(k)).sort((a, b) => Math.abs(mid(a) - c) - Math.abs(mid(b) - c));
    return kids[0].uid;
  };
  const sibling = (step) => {
    if (!parent) return null;
    return parent.kids[parent.kids.indexOf(uid) + step] ?? null;
  };
  const [inKey, outKey, prevKey, nextKey] = vertical
    ? ["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"]
    : ["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown"];
  if (key === inKey) return firstKid();
  if (key === outKey) return parent?.uid ?? null;
  if (key === prevKey) return sibling(-1);
  if (key === nextKey) return sibling(1);
  return null;
}

// Where a dragged node lands when dropped at local point p: onto a node (as its last child) or between two siblings.
// Returns { parent, order, target, mode: "child" | "before" | "after" } or null. A node never lands in its own subtree.
// How far from a node (board units, along the sibling axis) a drop in the gap between siblings still counts.
const MIND_GAP_DROP = 40;
export function mindDropAt(layout, dragUid, p) {
  const blocked = new Set();
  const mark = (u) => { blocked.add(u); for (const k of layout.nodes.get(u)?.kids || []) mark(k); };
  if (dragUid) mark(dragUid);
  let best = null;
  for (const uid of layout.order) {
    if (blocked.has(uid)) continue;
    const n = layout.nodes.get(uid);
    const pad = 6;
    if (p.x < n.x - pad || p.x > n.x + n.w + pad || p.y < n.y - pad || p.y > n.y + n.h + pad) continue;
    const vertical = layout.mind?.dir === "down";
    const t = vertical ? (p.x - n.x) / Math.max(1, n.w) : (p.y - n.y) / Math.max(1, n.h);
    if (n.depth > 0 && t < 0.25) best = { mode: "before", target: uid };
    else if (n.depth > 0 && t > 0.75) best = { mode: "after", target: uid };
    else best = { mode: "child", target: uid };
    break;
  }
  // Q3: in the gap between two siblings (wider than the pads above), the nearest node in that column takes the drop
  // before or after it, so "between two" works anywhere between them, not only within a few units of a node.
  if (!best) {
    const vertical = layout.mind?.dir === "down";
    let near = Infinity;
    for (const uid of layout.order) {
      if (blocked.has(uid)) continue;
      const n = layout.nodes.get(uid);
      if (!(n.depth > 0)) continue;
      const across = vertical ? p.y >= n.y - 6 && p.y <= n.y + n.h + 6 : p.x >= n.x - 6 && p.x <= n.x + n.w + 6;
      if (!across) continue;
      const lo = vertical ? n.x : n.y;
      const hi = vertical ? n.x + n.w : n.y + n.h;
      const at = vertical ? p.x : p.y;
      const d = at < lo ? lo - at : at > hi ? at - hi : 0;
      if (d > MIND_GAP_DROP || d >= near) continue;
      near = d;
      best = { mode: at < lo ? "before" : "after", target: uid };
    }
  }
  if (!best) return null;
  const n = layout.nodes.get(best.target);
  if (best.mode === "child") return { ...best, parent: n.uid, order: "last" };
  const parent = layout.nodes.get(n.parentUid);
  const idx = parent.kids.indexOf(n.uid);
  return { ...best, parent: parent.uid, order: best.mode === "before" ? idx : idx + 1 };
}

// "Copy branch as outline": the node and its whole subtree (closed parts too) as indented Roam markdown.
export function mindOutline(root, uid) {
  const find = (n) => {
    if (uidOf(n) === uid) return n;
    for (const k of kidsOf(n)) { const hit = find(k); if (hit) return hit; }
    return null;
  };
  const start = find(root);
  if (!start) return "";
  const lines = [];
  const walk = (n, depth) => {
    lines.push(`${"    ".repeat(depth)}- ${strOf(n)}`);
    for (const k of kidsOf(n)) walk(k, depth + 1);
  };
  walk(start, 0);
  return lines.join("\n");
}

// Where a node sits in its card, in the shape the block-arrow code reads (card-relative world px): an arrow to or from
// a node ends on the frame's edge at the node's height and its inner segment runs to the node's text. Read from the
// layout, so it holds at every zoom tier with no DOM.
export function mindRowMeasure(item, nodeUid) {
  const layout = item?.mindLayout;
  const n = layout?.nodes?.get(nodeUid);
  if (!n) return null;
  const x = n.x - (item.mindDx || 0);
  const y = n.y - (item.mindDy || 0);
  return { bodyTop: 0, bodyBottom: item.h, rowTop: y, rowHeight: n.h, rowLeft: x, rowRight: x + n.w, rendered: true };
}

// ---- R11 HEP-18: mind map edits that are planned here and written by the session in one transaction ----

const findWithParent = (n, uid, parent = null) => {
  if (uidOf(n) === uid) return { node: n, parent };
  for (const k of kidsOf(n)) { const hit = findWithParent(k, uid, n); if (hit) return hit; }
  return null;
};

// Option+Delete: the node goes and its children take its place under its parent, in their order. `root` is the map's
// root (pull or plain form). Each child moves to the node's index while the node is still there (a move across
// parents, where Roam and the model read a numeric order the same way), so they land in order before it; then the node
// is deleted. Returns { parentUid, nodeUid, moves: [{ uid, parent, order }], writes } or { error } (root, not found,
// over the cap); null with no root.
export function planDeleteNodeKeepChildren(root, nodeUid, { cap = 45 } = {}) {
  if (!root || !nodeUid) return null;
  const hit = findWithParent(root, nodeUid);
  if (!hit) return { error: "That node is not in this mind map." };
  if (!hit.parent) return { error: "The central topic cannot be deleted this way." };
  const parentUid = uidOf(hit.parent);
  const at = kidsOf(hit.parent).findIndex((k) => uidOf(k) === nodeUid);
  const kids = kidsOf(hit.node).map(uidOf).filter(Boolean);
  const writes = kids.length + 1;
  if (writes > cap) {
    return { error: `This node has ${kids.length} children: moving them up and deleting it needs ${writes} writes, but one undo step holds ${cap}.` };
  }
  const moves = kids.map((uid, i) => ({ uid, parent: parentUid, order: Math.max(0, at) + i }));
  return { parentUid, nodeUid, moves, writes };
}

// The size a node gets as an ordinary card in "Turn into cards".
export function mindCardSize(text, depth) {
  const n = nodeSize(text, depth);
  const w = Math.round(Math.min(320, Math.max(depth === 0 ? 220 : 180, n.w * 1.1 + 40)));
  const h = Math.round(Math.max(depth === 0 ? 72 : 56, n.lines * 22 + 36));
  return { w, h, font: n.font };
}
const CARD_GAPS = Object.freeze({ h: 120, v: 32 });

// "Turn into cards": every drawn node of a mind map card becomes an ordinary card on the board (the root keeps its
// block and becomes a plain card; every other node block moves out to the map's container), with one arrow from each
// parent to each child. Positions come from the same tidy tree with card sizes, anchored where the root node is now.
// Hidden nodes (under a closed node) stay children of that node's card. `worldRect` is the map card's world rect.
// writes: 1 (root props) + 2 per other node (move, props) + 1 per arrow, plus 1 when the board has no Connections
// block yet. Over `cap` it returns { error } and plans nothing.
export function planMindMapToCards(item, { worldRect, cap = 45, containerExists = true, refText = null } = {}) {
  if (!item?.mind || !item.uid) return { error: "Not a mind map." };
  const rect = worldRect || { x: item.x || 0, y: item.y || 0 };
  const tree = { uid: item.uid, string: item.string || "", children: item.content || [], open: true };
  const layout = mindLayout(tree, item.mind, { refText, sizeOf: mindCardSize, gaps: CARD_GAPS });
  const n = layout.order.length;
  const writes = 1 + (n - 1) * 3 + (containerExists || n < 2 ? 0 : 1);
  if (writes > cap) {
    return { error: `This mind map has ${n} nodes: turning it into cards needs ${writes} writes, but one undo step holds ${cap}. Fold or split some branches first.`, nodes: n, writes };
  }
  // The root node sits at the root's stored top-left: the frame's world x/y minus the frame offset.
  const ox = rect.x - (item.mindDx || 0);
  const oy = rect.y - (item.mindDy || 0);
  const r1 = (v) => Math.round(v * 10) / 10;
  const cards = layout.order.map((uid) => {
    const node = layout.nodes.get(uid);
    return {
      uid,
      root: node.depth === 0,
      parentUid: node.parentUid,
      x: r1(ox + node.x),
      y: r1(oy + node.y),
      w: node.w,
      h: node.h,
      color: node.depth === 0 ? (item.color || null) : mindBranchColor(layout, uid),
    };
  });
  const edges = layout.links.map(([from, to]) => ({ from, to, color: mindBranchColor(layout, to) }));
  return { nodes: n, writes, cards, edges };
}
