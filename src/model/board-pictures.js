// Picture cards on a board: which cards qualify as a single picture and their reading order. Pure.

import { worldRects } from "./board.js";
import { extractBlockImages, isMachineFileName } from "./library.js";
import { parseRegion } from "./regions.js";

export const ROW_TOLERANCE = 24;
export const LIKE_MULTI_MIN = 2;
export const LIKE_MULTI_MAX = 8;
export const NOTE_LIKE_MAX_CHARS = 200;

const SKIP_KINDS = new Set(["section", "region", "region-ref", "drawing-ref", "pdf", "board", "page"]);
const LONE_MD_IMG_RE = /^!\[((?:\[(?:[^\[\]]|\[[^\[\]]*\])*\]|[^\[\]])*)\]\(\s*((?:[^()\s`]|\([^()\s`]*\))+)(?:\s+(?:"[^"\r\n]*"|'[^'\r\n]*'))?\s*\)$/;
const LONE_MD_LINK_RE = /^\[((?:\[(?:[^\[\]]|\[[^\[\]]*\])*\]|[^\[\]])*)\]\(\s*((?:[^()\s`]|\([^()\s`]*\))+)(?:\s+(?:"[^"\r\n]*"|'[^'\r\n]*'))?\s*\)$/;
const HIGHLIGHT_TAG_RE = /#h\/[A-Za-z]+/g;
const STRUCTURAL_MACRO_RE = /^\s*\{\{\s*(?:\[\[(?:query|diagram|pdf|table|roam\/render)\]\]|(?:query|diagram|pdf|table|plexus-region|plexus-pin))\b/i;
const MACRO_RE = /\{\{[^{}]*\}\}/g;
const MD_IMG_RE = /!\[([^\]]*)\]\([^)]*\)/g;
const MD_LINK_RE = /\[([^\]]+)\]\([^)]*\)/g;
const URL_RE = /\bhttps?:\/\/\S+/gi;
const BLOCK_REF_RE = /\(\([\w-]{1,64}\)\)/g;
const HASH_PAGE_RE = /#\[\[([^\]]+)\]\]/g;
const WIKI_PAGE_RE = /\[\[([^\]]+)\]\]/g;
const HASH_TAG_RE = /(^|\s)#([^\s#[\]()]+)/g;
const ATTR_COLON_RE = /::/g;
const FORMAT_PAIR_RE = /\*\*|__|\^\^|~~|`/g;
const FORMAT_EDGE_RE = /(^|\s)[*_]+(?=\S)|(?<=\S)[*_]+(?=\s|$)/g;
const LINE_PREFIX_RE = /(^|\n)\s*(?:#{1,6}\s+|>\s+|[-*+]\s+)/g;

function contentHasImages(content) {
  if (!Array.isArray(content) || !content.length) return false;
  for (const child of content) {
    if (!child || typeof child !== "object") continue;
    const str = child[":block/string"] ?? child.string ?? "";
    if (typeof str === "string" && str && extractBlockImages(str).length > 0) return true;
    const kids = child[":block/children"] ?? child.children;
    if (contentHasImages(kids)) return true;
  }
  return false;
}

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
  if ((item.type && item.type !== "card") || SKIP_KINDS.has(item.kind)) return null;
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

export function stripNoteMarkup(raw) {
  let s = String(raw ?? "");
  for (let i = 0; i < 3; i += 1) {
    const next = s.replace(MACRO_RE, " ");
    if (next === s) break;
    s = next;
  }
  s = s
    .replace(MD_IMG_RE, " ")
    .replace(MD_LINK_RE, "$1")
    .replace(URL_RE, " ")
    .replace(BLOCK_REF_RE, " ")
    .replace(HASH_PAGE_RE, "$1")
    .replace(WIKI_PAGE_RE, "$1")
    .replace(HASH_TAG_RE, "$1$2")
    .replace(ATTR_COLON_RE, " ")
    .replace(LINE_PREFIX_RE, "$1")
    .replace(FORMAT_PAIR_RE, "")
    .replace(FORMAT_EDGE_RE, (_, lead) => lead || "")
    .replace(/\s+/g, " ")
    .trim();
  return s.slice(0, NOTE_LIKE_MAX_CHARS).trim();
}

function firstWords(text, max = 40) {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return (space >= 16 ? cut.slice(0, space) : cut).trim();
}

export function noteLikeText(item, resolve) {
  if (!item || typeof item !== "object") return null;
  if ((item.type && item.type !== "card") || item.tableUid) return null;
  if (item.kind && item.kind !== "note" && item.kind !== "block") return null;
  if (contentHasImages(item.content)) return null;
  let raw = null;
  if (item.kind === "block") {
    const ref = item.target?.uid;
    if (!ref || !resolve) return null;
    raw = readResolved(resolve, ref).string;
  } else {
    raw = item.string;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (extractBlockImages(trimmed).length > 0) return null;
  if (parseRegion(trimmed) || STRUCTURAL_MACRO_RE.test(trimmed)) return null;
  const text = stripNoteMarkup(trimmed);
  if (!text) return null;
  return { text, label: firstWords(text) };
}

function recordIsFailed(url, records, isFailed) {
  if (!url) return false;
  if (typeof isFailed === "function") {
    try { if (isFailed(url) === true) return true; } catch { /* ignore */ }
  }
  return Boolean(records?.get?.(url)?.failed);
}

export function cardLikeTarget(item, { resolve = null, records = null, isFailed = null, vectorsOn = false } = {}) {
  const pic = pictureOf(item, resolve);
  if (pic) {
    if (recordIsFailed(pic.url, records, isFailed)) return null;
    return { kind: "picture", key: pic.url, url: pic.url, name: pic.name, uid: pic.uid };
  }
  if (!vectorsOn) return null;
  const note = noteLikeText(item, resolve);
  if (!note) return null;
  return { kind: "note", text: note.text, label: note.label, uid: item?.uid };
}

export function selectionLikeTargets(items, { resolve = null, records = null, isFailed = null } = {}) {
  const out = [];
  const seen = new Set();
  for (const item of Array.isArray(items) ? items : []) {
    const pic = pictureOf(item, resolve);
    if (!pic || !pic.url || seen.has(pic.url)) continue;
    if (recordIsFailed(pic.url, records, isFailed)) continue;
    seen.add(pic.url);
    out.push(pic);
    if (out.length > LIKE_MULTI_MAX) break;
  }
  return out;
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
