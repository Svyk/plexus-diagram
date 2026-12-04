// Picture cards on a board: which cards qualify as a single picture and their reading order. Pure.

import { worldRects } from "./board.js";
import { extractBlockImages, isMachineFileName } from "./library.js";

export const ROW_TOLERANCE = 24;

const SKIP_KINDS = new Set(["section", "region", "region-ref", "drawing-ref", "pdf", "board", "page"]);
const LONE_MD_IMG_RE = /^!\[([^\]]*)\]\(\s*([^)\s]+)[^)]*\)$/;
const LONE_MD_LINK_RE = /^\[([^\[\]]*)\]\(\s*([^)\s]+)[^)]*\)$/;
const HIGHLIGHT_TAG_RE = /#h\/[A-Za-z]+/g;

function readResolved(resolve, uid) {
  if (!uid || !resolve) return { string: null, pageTitle: "" };
  if (typeof resolve === "function") {
    try {
      const res = resolve(uid);
      if (typeof res === "string") return { string: res, pageTitle: "" };
      if (res && typeof res === "object") {
        return {
          string: typeof res.string === "string" ? res.string : null,
          pageTitle: typeof res.pageTitle === "string" ? res.pageTitle : "",
        };
      }
    } catch { /* unreadable */ }
    return { string: null, pageTitle: "" };
  }
  if (typeof resolve === "object") {
    let str = null;
    try {
      const fn = resolve.blockString || resolve.string;
      if (typeof fn === "function") str = fn.call(resolve, uid);
    } catch { str = null; }
    return { string: typeof str === "string" ? str : null, pageTitle: "" };
  }
  return { string: null, pageTitle: "" };
}

function readPageTitle(resolve, uid) {
  if (!uid || !resolve) return "";
  const fn = typeof resolve.pageTitle === "function"
    ? resolve.pageTitle
    : typeof resolve.pageTitleOf === "function"
      ? resolve.pageTitleOf
      : null;
  if (fn) {
    try {
      const title = fn.call(resolve, uid);
      return typeof title === "string" ? title.trim() : "";
    } catch {
      return "";
    }
  }
  if (typeof resolve === "function") {
    try {
      const res = resolve(uid);
      if (res && typeof res === "object" && typeof res.pageTitle === "string") return res.pageTitle.trim();
    } catch { /* unreadable */ }
  }
  return "";
}

export function pictureResolver(host) {
  const resolve = (uid) => host?.blockString?.(uid);
  if (typeof host?.pageTitleOf === "function") {
    resolve.pageTitle = (uid) => host.pageTitleOf(uid);
  }
  return resolve;
}

function lonePicture(string, getPageTitle) {
  const s = typeof string === "string" ? string.trim() : "";
  if (!s) return null;
  const found = extractBlockImages(s);
  if (found.length !== 1) return null;
  const img = found[0];
  let explicit = "";
  let m = LONE_MD_IMG_RE.exec(s);
  if (m) {
    explicit = (m[1] || "").trim();
  } else {
    m = LONE_MD_LINK_RE.exec(s);
    if (m) {
      explicit = (m[1] || "").trim();
    } else if (s !== img.url) {
      return null;
    }
  }
  let name = explicit || img.name || "";
  if (!explicit && (!name || name === "Image" || isMachineFileName(name, img.url))) {
    const pageTitle = typeof getPageTitle === "function"
      ? String(getPageTitle() || "").trim()
      : String(getPageTitle || "").trim();
    if (pageTitle) {
      const withPage = extractBlockImages(s, { pageTitle });
      if (withPage.length === 1 && withPage[0].name) name = withPage[0].name;
    }
  }
  return { url: img.url, name: name || "Image" };
}

export function pictureOf(item, resolve) {
  if (!item || typeof item !== "object") return null;
  if (item.type === "section" || SKIP_KINDS.has(item.kind)) return null;
  let raw = null;
  let knownPage = "";
  let sourceUid = item.uid;
  if (item.kind === "highlight") {
    if (item.highlight?.image !== true) return null;
    sourceUid = item.target?.uid || item.uid;
    if (typeof item.highlight?.pageTitle === "string") knownPage = item.highlight.pageTitle;
    const text = typeof item.highlight.text === "string" ? item.highlight.text.trim() : "";
    if (text) {
      raw = text.replace(HIGHLIGHT_TAG_RE, " ").trim();
    } else if (item.target?.uid && resolve) {
      const got = readResolved(resolve, item.target.uid);
      raw = got.string;
      if (!knownPage && got.pageTitle) knownPage = got.pageTitle;
      if (typeof raw === "string") raw = raw.replace(HIGHLIGHT_TAG_RE, " ").trim();
    }
  } else if (item.kind === "block") {
    const ref = item.target?.uid;
    if (!ref || !resolve) return null;
    sourceUid = ref;
    const got = readResolved(resolve, ref);
    raw = got.string;
    knownPage = got.pageTitle;
  } else {
    raw = item.string;
  }
  const pic = lonePicture(raw, () => knownPage || readPageTitle(resolve, sourceUid));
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
