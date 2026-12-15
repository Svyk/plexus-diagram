// R7 A2: how many cards a board holds, one rule for every place that prints it. Pure; no reads.
import { isDrawingString } from "./drawing-card.js";
import { isContainerString } from "./regions.js";
import { classifyString, readPlexus } from "./schema.js";

const SKIP_TYPES = new Set(["snapshots", "regions", "trails", "picture", "sheets"]);
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const str = (v) => (typeof v === "string" ? v : "");
const listOf = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
const kidsOf = (node) => listOf(node?.[":block/children"]).filter(isObject);

// What a board holds, wherever its size is printed (the Delete dialog, the Atlas tile, its unfold, the
// crumb preview, the board list and the AI tools): a card is an item that is not a board, a section, the arrows'
// container or another container; the cards inside a section count, a nested board's do not. `kids` are the item's
// children, or null when they are not read yet: a heading block with unknown children is taken as a section.
export function itemKind(child, kids = kidsOf(child)) {
  const s = str(child?.[":block/string"]);
  const plexus = readPlexus(child?.[":block/props"]);
  const type = plexus?.type;
  if (type === "edges") return "arrows";
  if (SKIP_TYPES.has(type) || isContainerString(s) || isDrawingString(s)) return "skip";
  const cls = classifyString(s);
  if (cls.kind === "regions" || cls.kind === "region") return "skip";
  if (cls.kind === "board") return "board";
  if (type === "section") return "section";
  if (!plexus && (Number(child?.[":block/heading"]) || 0) > 0 && (kids == null || kids.length)) return "section";
  return "card";
}

// Cards among `children` by itemKind, sections included. `kidsOfItem(child)` gives a child's children, or null when they
// are not read yet (that section counts 0 until they are).
export function countCards(children, kidsOfItem = kidsOf) {
  let n = 0;
  for (const child of listOf(children)) {
    if (!isObject(child)) continue;
    const kids = kidsOfItem(child);
    const kind = itemKind(child, kids);
    if (kind === "card") n += 1;
    else if (kind === "section" && Array.isArray(kids)) n += countCards(kids, kidsOfItem);
  }
  return n;
}
