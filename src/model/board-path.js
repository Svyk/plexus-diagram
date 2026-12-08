import { isDiagramString } from "../discovery.js";
import { boardLabel, readPlexus, UNTITLED_BOARD } from "./schema.js";

function blockString(node) {
  return String(node?.[":block/string"] ?? node?.string ?? "");
}

function blockUid(node) {
  return node?.[":block/uid"] ?? node?.uid ?? "";
}

function parentCount(node) {
  const parents = node?.[":block/parents"] ?? node?.parents;
  return Array.isArray(parents) ? parents.length : 0;
}

// Root-first board ancestors from one pull of :block/parents, then the board itself.
// A native diagram (no plexus v:2) and a plain bullet are not part of the path.
export function boardPath(parents, self, resolve) {
  const selfUid = self?.uid || "";
  const chain = [];
  for (const node of parents || []) {
    const uid = blockUid(node);
    if (!uid || uid === selfUid) continue;
    const string = blockString(node);
    if (!isDiagramString(string)) continue;
    const plexus = readPlexus(node?.[":block/props"] ?? node?.props);
    if (plexus?.v !== 2) continue;
    const color = typeof plexus?.bgColor === "string" && plexus.bgColor && plexus.bgColor !== "paper"
      ? plexus.bgColor
      : (typeof plexus?.color === "string" && plexus.color ? plexus.color : "");
    chain.push({ uid, title: boardLabel(string, resolve), ...(color ? { color } : {}), depth: parentCount(node) });
  }
  chain.sort((a, b) => a.depth - b.depth);
  const out = chain.map(({ uid, title, color }) => (color ? { uid, title, color } : { uid, title }));
  if (selfUid) {
    const selfColor = self?.color ? { color: self.color } : {};
    out.push({ uid: selfUid, title: self?.title || UNTITLED_BOARD, ...selfColor });
  }
  return out;
}
