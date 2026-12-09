import { semanticRef } from "./schema.js";

const UID_RE = /^[\w-]{1,32}$/;

export function isShowableCard(plexus) {
  if (!plexus || typeof plexus !== "object") return false;
  if (plexus.type === "section" || plexus.type === "edges" || plexus.type === "edge") return false;
  return Number.isFinite(Number(plexus.x)) && Number.isFinite(Number(plexus.y));
}

function decodePart(value) {
  try { return decodeURIComponent(value); } catch { return value; }
}

export function pageUidFromHash(hash) {
  const match = /#\/app\/[^/]+\/page\/([^/?#]+)/.exec(String(hash ?? ""));
  return match ? decodePart(match[1]) : "";
}

export function graphFromDeepLink(hash) {
  const match = /#\/app\/([^/?#]+)/.exec(String(hash ?? ""));
  return match ? decodePart(match[1]) : "";
}

export function cardDeepLink({ graph, pageUid, cardUid } = {}) {
  const g = String(graph ?? "").trim();
  const page = String(pageUid ?? "").trim();
  const card = String(cardUid ?? "").trim();
  if (!g || !UID_RE.test(page) || !UID_RE.test(card)) return "";
  return `#/app/${encodeURIComponent(g)}/page/${encodeURIComponent(page)}?pxd=${encodeURIComponent(card)}`;
}

// Roam rewrites location.hash and drops ?pxd= before listeners run. The
// hashchange event's newURL still has the link we assigned.
export function hashFromUrl(url) {
  const text = String(url ?? "");
  const mark = text.indexOf("#");
  return mark >= 0 ? text.slice(mark) : "";
}

export function pxdTarget(hash) {
  const text = String(hash ?? "");
  const q = text.indexOf("?");
  if (q < 0) return null;
  let card = "";
  try {
    card = new URLSearchParams(text.slice(q + 1).split("#")[0]).get("pxd") || "";
  } catch {
    return null;
  }
  if (!UID_RE.test(card)) return null;
  return { cardUid: card, pageUid: pageUidFromHash(text), graph: graphFromDeepLink(text) };
}

export function copyLinkText(item, { graph, pageUid, cardUid } = {}) {
  const ref = semanticRef(item);
  const url = cardDeepLink({ graph, pageUid, cardUid: cardUid || item?.uid });
  return url ? `${ref}\n${url}` : ref;
}

// Every board that shows the block: the block is the card, or a card on a board references it. A card beats a ref
// (when the block is placed itself anywhere, refs are not listed). One card on a nested board also sits under every
// outer board: `ancestorsOf(boardUid)` (optional) lists a board's ancestor uids, and an outer board is dropped for a
// card an inner board already holds. Sorted by board uid, then card uid. Extra fields on a row (title, pageTitle)
// are kept.
export function showPlacements(uid, placements, { ancestorsOf = null } = {}) {
  const id = String(uid ?? "").trim();
  if (!id) return [];
  const hits = [];
  const seen = new Set();
  for (const row of placements || []) {
    const boardUid = String(row?.boardUid ?? "").trim();
    const cardUid = String(row?.cardUid ?? "").trim();
    const pageUid = String(row?.pageUid ?? "").trim();
    if (!boardUid || !cardUid) continue;
    const refs = Array.isArray(row.refUids) ? row.refUids.map((r) => String(r)) : [];
    if (cardUid !== id && !refs.includes(id)) continue;
    const key = `${boardUid}\n${cardUid}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const hit = { boardUid, pageUid, cardUid };
    if (typeof row.title === "string") hit.title = row.title;
    if (typeof row.pageTitle === "string") hit.pageTitle = row.pageTitle;
    hits.push(hit);
  }
  if (!hits.length) return [];
  const self = hits.filter((hit) => hit.cardUid === id);
  let pool = self.length ? self : hits;
  if (typeof ancestorsOf === "function") {
    const byCard = new Map();
    for (const hit of pool) byCard.set(hit.cardUid, [...(byCard.get(hit.cardUid) || []), hit.boardUid]);
    const outer = new Set();
    for (const [cardUid, boards] of byCard) {
      if (boards.length < 2) continue;
      for (const inner of boards) {
        let up = [];
        try { up = ancestorsOf(inner) || []; } catch { up = []; }
        for (const other of boards) if (other !== inner && up.includes(other)) outer.add(`${other}\n${cardUid}`);
      }
    }
    if (outer.size) pool = pool.filter((hit) => !outer.has(`${hit.boardUid}\n${hit.cardUid}`));
  }
  pool.sort((a, b) => a.boardUid.localeCompare(b.boardUid) || a.cardUid.localeCompare(b.cardUid));
  return pool;
}

export function locateShowTarget(uid, placements, opts) {
  const hit = showPlacements(uid, placements, opts)[0];
  return hit ? { boardUid: hit.boardUid, pageUid: hit.pageUid, cardUid: hit.cardUid } : null;
}

export function assignDeepLink(loc, { graph, pageUid, cardUid } = {}, onSame) {
  const link = cardDeepLink({ graph, pageUid, cardUid });
  if (!link || !loc) return "";
  if (loc.hash === link) {
    if (typeof onSame === "function") onSame();
    return link;
  }
  loc.hash = link;
  return link;
}

// R6 F1b D3: the URL of a board's own route (its block zoomed), on the origin the app runs at. A desktop or file origin
// gets the web app's, so the link opens anywhere.
export function boardLink({ graph, boardUid, origin = "" } = {}) {
  const g = String(graph ?? "").trim();
  const uid = String(boardUid ?? "").trim();
  if (!g || !UID_RE.test(uid)) return "";
  const m = /^(https?:\/\/[^/?#]+)(\/[^?#]*)?/.exec(String(origin ?? ""));
  const base = m ? `${m[1]}${(m[2] || "/").replace(/[^/]*$/, "")}` : "https://roamresearch.com/";
  return `${base}#/app/${encodeURIComponent(g)}/page/${encodeURIComponent(uid)}`;
}
