// API-D: what a board's first thumbnail reads. Lazy (piece "thumb"): the core keeps only forwarders.
import { buildBoard } from "./board.js";
import { readPlexus } from "./schema.js";

// Each item with one child uid: enough to tell a heading section from a card.
const LAYOUT_ITEM = "[:block/uid :block/string :block/order :block/heading :block/open :block/props {(limit :block/children 1) [:block/uid]}]";
export const BOARD_LAYOUT_PULL = `[:block/uid :block/string :block/props {(limit :block/children nil) ${LAYOUT_ITEM}}]`;
export const LAYOUT_KIDS_PULL = `[:block/uid {(limit :block/children nil) ${LAYOUT_ITEM}}]`;
const LAYOUT_DEPTH_MAX = 64;

// An item buildBoard may read as a section: plexus type "section", or no plexus props with a heading and children.
// Reading the members of one more block than needed changes no rectangle; missing one would.
function maybeSection(node) {
  if (!(node?.[":block/children"] || []).length) return false;
  const plexus = readPlexus(node[":block/props"]);
  return plexus ? plexus.type === "section" : (node[":block/heading"] || 0) > 0;
}

// The board's tree as far as its card rectangles need: the items, then each section's members, one pullMany per level.
// buildBoard on it gives the rectangles a whole-board read gives; it runs once at the end, and a section it finds
// unread is read and the check runs again. null when the board is gone, a read failed, or a mind map card is on it
// (its rectangle is its whole outline): the caller reads the whole board then.
// pull(pattern, uid) gives one tree; pullMany(pattern, uids) gives an array of rows or null.
export function readBoardLayout(uid, { pull, pullMany } = {}) {
  if (typeof pull !== "function" || typeof pullMany !== "function") return null;
  let root = null;
  try { root = pull(BOARD_LAYOUT_PULL, uid); } catch { root = null; }
  if (!root?.[":block/uid"]) return null;
  const nodes = new Map();
  const done = new Set();
  const opened = (node) => {
    const out = [];
    for (const kid of node?.[":block/children"] || []) {
      const id = kid?.[":block/uid"];
      if (typeof id !== "string") continue;
      nodes.set(id, kid);
      if (!done.has(id) && maybeSection(kid)) out.push(id);
    }
    return out;
  };
  let open = opened(root);
  for (let round = 0; round < LAYOUT_DEPTH_MAX; round += 1) {
    if (!open.length) {
      for (const item of buildBoard(root).items.values()) {
        if (item.mind) return null;
        if (item.type === "section" && !done.has(item.uid)) open.push(item.uid);
      }
      if (!open.length) return root;
    }
    for (const id of open) done.add(id);
    let rows = null;
    try { rows = pullMany(LAYOUT_KIDS_PULL, open); } catch { rows = null; }
    if (!rows) return null;
    const next = [];
    for (const row of rows) {
      const node = nodes.get(row?.[":block/uid"]);
      if (!node) continue;
      node[":block/children"] = row[":block/children"] || [];
      next.push(...opened(node));
    }
    open = next;
  }
  return null;
}

// API-D: the picture's PNG at once. A canvas element's toDataURL encodes on the spot (2-3 ms for a thumbnail);
// convertToBlob and toBlob wait for an idle period first, about 1 s in a busy Roam window. Same encoder, same bytes.
// null when the canvas cannot say (no toDataURL, a tainted canvas, an empty answer): the caller uses the waiting path.
export function pngNow(canvas, decode = globalThis.atob) {
  let url = "";
  try { url = canvas.toDataURL("image/png"); } catch { return null; }
  const head = "data:image/png;base64,";
  if (typeof url !== "string" || !url.startsWith(head) || typeof decode !== "function") return null;
  let bin = "";
  try { bin = decode(url.slice(head.length)); } catch { return null; }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: "image/png" });
}
