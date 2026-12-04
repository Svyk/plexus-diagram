// Picture cards on a board: which cards qualify as a single picture and their reading order. Pure.

import { worldRects } from "./board.js";
import { extractBlockImages } from "./library.js";

export const ROW_TOLERANCE = 24;

const SKIP_KINDS = new Set(["section", "region", "region-ref", "drawing-ref", "pdf", "board", "page"]);
const LONE_MD_IMG_RE = /^!\[([^\]]*)\]\(\s*([^)\s]+)[^)]*\)$/;
const LONE_MD_LINK_RE = /^\[([^\[\]]*)\]\(\s*([^)\s]+)[^)]*\)$/;
const HIGHLIGHT_TAG_RE = /#h\/[A-Za-z]+/g;

function lonePicture(string) {
  const s = typeof string === "string" ? string.trim() : "";
  if (!s) return null;
  const found = extractBlockImages(s);
  if (found.length !== 1) return null;
  const img = found[0];
  let m = LONE_MD_IMG_RE.exec(s);
  if (m) {
    const alt = (m[1] || "").trim();
    return { url: img.url, name: alt || img.name || "Image" };
  }
  m = LONE_MD_LINK_RE.exec(s);
  if (m) {
    const label = (m[1] || "").trim();
    return { url: img.url, name: label || img.name || "Image" };
  }
  if (s === img.url) {
    return { url: img.url, name: img.name || "Image" };
  }
  return null;
}

export function pictureOf(item, resolve) {
  if (!item || typeof item !== "object") return null;
  if (item.type === "section" || SKIP_KINDS.has(item.kind)) return null;
  let raw = null;
  if (item.kind === "highlight") {
    if (item.highlight?.image !== true) return null;
    const text = typeof item.highlight.text === "string" ? item.highlight.text.trim() : "";
    if (text) {
      raw = text.replace(HIGHLIGHT_TAG_RE, " ").trim();
    } else if (item.target?.uid && typeof resolve === "function") {
      try { raw = resolve(item.target.uid); } catch { raw = null; }
      if (typeof raw === "string") raw = raw.replace(HIGHLIGHT_TAG_RE, " ").trim();
    }
  } else if (item.kind === "block") {
    const ref = item.target?.uid;
    if (!ref || typeof resolve !== "function") return null;
    try { raw = resolve(ref); } catch { raw = null; }
  } else {
    raw = item.string;
  }
  const pic = lonePicture(raw);
  if (!pic) return null;
  return { uid: item.uid, url: pic.url, name: pic.name };
}

const cmpUid = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// Every picture card on the board in reading order: top to bottom, then left to right,
// using each card's absolute rectangle. Tops within ROW_TOLERANCE (24) board units form one row.
export function boardPictures(board, resolve, rectOf) {
  if (!board?.items) return [];
  let fallbackRects = null;
  const readRect = typeof rectOf === "function"
    ? (uid) => rectOf(uid)
    : rectOf && typeof rectOf.get === "function"
      ? (uid) => rectOf.get(uid)
      : (uid) => {
          if (!fallbackRects) fallbackRects = worldRects(board);
          return fallbackRects?.get?.(uid) || null;
        };
  const entries = [];
  for (const item of board.items.values()) {
    const pic = pictureOf(item, resolve);
    if (!pic) continue;
    const r = readRect(item.uid);
    const x = Number.isFinite(r?.x) ? r.x : (Number.isFinite(item.x) ? item.x : 0);
    const y = Number.isFinite(r?.y) ? r.y : (Number.isFinite(item.y) ? item.y : 0);
    entries.push({ pic, x, y });
  }
  if (entries.length < 2) return entries.map((e) => e.pic);
  entries.sort((a, b) => a.y - b.y || a.x - b.x || cmpUid(a.pic.uid, b.pic.uid));
  const rows = [];
  let row = [entries[0]];
  let rowTop = entries[0].y;
  for (let i = 1; i < entries.length; i += 1) {
    const cur = entries[i];
    if (cur.y - rowTop <= ROW_TOLERANCE) {
      row.push(cur);
    } else {
      rows.push(row);
      row = [cur];
      rowTop = cur.y;
    }
  }
  rows.push(row);
  const out = [];
  for (const group of rows) {
    group.sort((a, b) => a.x - b.x || a.y - b.y || cmpUid(a.pic.uid, b.pic.uid));
    for (const e of group) out.push(e.pic);
  }
  return out;
}
