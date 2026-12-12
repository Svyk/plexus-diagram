// Add-panel library filters. Queries stay in the host. This module only narrows rows the host already fetched.
import { dailyPageTitle } from "./schema.js";
import { PIN_COMPONENT, parseRegion } from "./regions.js";
import { pdfFileTitle } from "./pdf.js";

// Card types. An empty selection means every type. Parts are the pieces of a parsed PDF; region and pin are graph blocks.
export const LIBRARY_DOC_TYPES = ["page", "block", "board", "daily", "pdf", "image", "web"];
export const LIBRARY_PART_TYPES = ["paragraph", "table", "figure", "caption", "heading", "formula", "region", "pin"];
export const LIBRARY_TYPES = ["all", ...LIBRARY_DOC_TYPES, ...LIBRARY_PART_TYPES];
// R9 B1: roam-plexus kinds. The panel keeps them apart from the types sent to the host.
export const LIBRARY_PLEXUS_TYPES = ["drawing", "shape"];
// Part types that come from the parse index. Region and pin are found in the graph.
export const PARSE_PART_TYPES = ["paragraph", "table", "figure", "caption", "heading", "formula"];
// Types whose host query is bounded by a title list, a diagram marker, or a string pattern.
const BOUNDED_TYPES = ["board", "daily", "pdf", "image", "web", "region", "pin"];
const TYPE_SET = new Set(LIBRARY_TYPES.filter((t) => t !== "all"));
const LIBRARY_CAP = 80;
const IMAGE_BLOCKS_MAX = 100;
const IMAGE_SEARCH_TEXT_MAX = 16384;
const DAY_MS = 86400000;
const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December";
const DAILY_RE = new RegExp(`^(${MONTHS}) (\\d{1,2})(st|nd|rd|th), (\\d{4})$`);

export function isDailyTitle(title) {
  const m = DAILY_RE.exec(String(title ?? ""));
  if (!m) return false;
  const day = Number(m[2]);
  if (day < 1 || day > 31) return false;
  const suffix = day >= 11 && day <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[day % 10] ?? "th");
  return m[3] === suffix;
}

function cleanTag(raw) {
  let tag = String(raw ?? "").trim();
  if (tag.startsWith("#")) tag = tag.slice(1).trim();
  const wiki = /^\[\[([\s\S]+)\]\]$/.exec(tag);
  if (wiki) tag = wiki[1].trim();
  return tag;
}

export function normalizeTypes(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const t of list) if (TYPE_SET.has(t) && !out.includes(t)) out.push(t);
  return out.length === TYPE_SET.size ? [] : out;
}

// "3-8", "p. 3-8", "5", "4-" and "-6" become {from, to}; anything else is no range.
export function parsePageRange(raw) {
  const m = /^\s*(?:p(?:ages?)?\.?\s*)?(\d+)?\s*(?:[-\u2013]\s*(\d+)?)?\s*$/i.exec(String(raw ?? ""));
  if (!m || (m[1] == null && m[2] == null)) return null;
  const dash = /[-\u2013]/.test(String(raw));
  const from = m[1] != null ? Number(m[1]) : 1;
  const to = m[2] != null ? Number(m[2]) : (dash ? Infinity : from);
  if (!(from >= 1) || !(to >= from)) return null;
  return { from, to };
}

export function normalizeLibraryFilter(raw = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  // Legacy callers pass one `type` string.
  const types = Array.isArray(src.types) ? normalizeTypes(src.types) : (TYPE_SET.has(src.type) ? [src.type] : []);
  const daysN = Number(src.days);
  const days = Number.isFinite(daysN) ? Math.max(0, Math.floor(daysN)) : 0;
  return {
    types,
    tag: cleanTag(src.tag),
    days,
    orphan: src.orphan === true,
    text: String(src.text ?? "").trim(),
    pages: String(src.pages ?? "").trim(),
  };
}

// True when `type` is selected (an empty selection selects all).
export function wantsType(filter, type) {
  const f = normalizeLibraryFilter(filter);
  return f.types.length === 0 || f.types.includes(type);
}

export function wantsParts(filter) {
  const f = normalizeLibraryFilter(filter);
  return f.types.length === 0 || f.types.some((t) => PARSE_PART_TYPES.includes(t));
}

export function libraryFilterActive(filter) {
  const f = normalizeLibraryFilter(filter);
  return Boolean(f.text || f.tag || f.days || f.orphan || f.types.length);
}

// A full-graph scan for "edited in N days" or "not on any board" alone is too wide.
// Daily titles and diagram boards are bounded. Text and tag hit an index.
export function librarySelective(filter) {
  const f = normalizeLibraryFilter(filter);
  if (f.text || f.tag) return true;
  return f.types.some((t) => BOUNDED_TYPES.includes(t));
}

export function editedSince(edited, days, now = Date.now()) {
  const n = Math.max(0, Math.floor(Number(days) || 0));
  if (!n) return true;
  const t = now instanceof Date ? now.getTime() : Number(now);
  return Number.isFinite(edited) && edited > t - n * DAY_MS;
}

const PDF_BLOCK_RE = /\{\{(?:\[\[)?pdf(?:\]\])?:/i;
const DIAGRAM_BLOCK_RE = /^\s*\{\{\s*(?:\[\[)?diagram(?:\]\])?(?:[\s:}]|$)/i;
const CODE_SPAN_RE = /```[\s\S]*?(?:```|$)|``[\s\S]*?``|`[^`]*`/g;
const IMAGE_RE = /!\[(?:\[(?:[^\[\]]|\[[^\[\]]*\])*\]|[^\[\]])*\]\(\s*(?:[^()\s`]|\([^()\s`]*\))+(?:\s+(?:"[^"\r\n]*"|'[^'\r\n]*'))?\s*\)/;
const WEB_RE = /^(?:\[[^\]]*\]\(\s*https?:\/\/[^\s)]+\s*\)|https?:\/\/\S+)$/i;

// What a block string is: region, pin, pdf, image, web link, or a plain block.
export function blockKind(string) {
  const s = typeof string === "string" ? string : "";
  if (!s) return "block";
  if (s.includes("plexus-region") || s.includes(PIN_COMPONENT)) {
    const r = parseRegion(s);
    if (r) return r.macro === PIN_COMPONENT ? "pin" : "region";
  }
  if (PDF_BLOCK_RE.test(s)) return "pdf";
  if (IMAGE_RE.test(s)) return "image";
  if (WEB_RE.test(s.trim())) return "web";
  return "block";
}

export function libraryKind(row) {
  if (row?.kind === "board") return "board";
  if (row?.kind === "part") return LIBRARY_PART_TYPES.includes(row.part) ? row.part : "paragraph";
  // A cached PDF row already knows its kind. blockKind() would rescan the string.
  if (row?.kind === "block") return row.blockKind || blockKind(row.string ?? row.text);
  const title = row?.title ?? "";
  if (row?.kind === "daily" || isDailyTitle(title)) return "daily";
  return "page";
}

// Search terms: whitespace-separated, lowercased; a "quoted phrase" stays one term.
export function queryTerms(text) {
  const terms = [];
  for (const m of String(text ?? "").toLowerCase().matchAll(/"([^"]*)"|(\S+)/g)) {
    const t = (m[1] ?? m[2] ?? "").replace(/\s+/g, " ").trim();
    if (t) terms.push(t);
  }
  return terms;
}

export function narrowLibrary(rows, filter, now = Date.now()) {
  const f = normalizeLibraryFilter(filter);
  const terms = queryTerms(f.text);
  return (Array.isArray(rows) ? rows : []).filter((row) => {
    const kind = libraryKind(row);
    if (f.types.length && !f.types.includes(kind)) return false;
    if (f.tag) {
      const tags = Array.isArray(row?.tags) ? row.tags : [];
      if (!tags.includes(f.tag)) return false;
    }
    if (terms.length) {
      const hay = typeof row?.lower === "string"
        ? row.lower
        : [row?.title, row?.string, row?.text].filter((v) => v != null).join("\n").toLowerCase();
      if (!terms.every((t) => hay.includes(t))) return false;
    }
    if (f.days && !editedSince(row?.edited, f.days, now)) return false;
    if (f.orphan && (kind === "board" || row?.onBoard)) return false;
    return true;
  });
}

const PDF_URL_RE = /\{\{(?:\[\[)?pdf(?:\]\])?:\s*(https?:\/\/[^\s}]+)/i;
const IMAGE_PARTS_RE = /!\[((?:\[(?:[^\[\]]|\[[^\[\]]*\])*\]|[^\[\]])*)\]\(\s*((?:[^()\s`]|\([^()\s`]*\))+)(?:\s+(?:"[^"\r\n]*"|'[^'\r\n]*'))?\s*\)/;
const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|avif|bmp|svg)(?:\.enc)?$/i;
const BLOCK_IMAGE_RE = /!\[((?:\[(?:[^\[\]]|\[[^\[\]]*\])*\]|[^\[\]])*)\]\(\s*((?:[^()\s`]|\([^()\s`]*\))+)(?:\s+(?:"[^"\r\n]*"|'[^'\r\n]*'))?\s*\)|\[((?:\[(?:[^\[\]]|\[[^\[\]]*\])*\]|[^\[\]])*)\]\(\s*((?:[^()\s`]|\([^()\s`]*\))+)(?:\s+(?:"[^"\r\n]*"|'[^'\r\n]*'))?\s*\)|((?:https?|file):\/\/(?:[^\s()\]"<>}`]|\([^\s()\]"<>}`]*\))+)/gi;

// Single datalog regex for listImageBlocks: markdown images, bare/linked http(s)/file image URLs, and slash-path image links.
export const IMAGE_LIST_PATTERN =
  "(?i)!\\[(?:\\[(?:[^\\[\\]]|\\[[^\\[\\]]*\\])*\\]|[^\\[\\]])*\\]\\(|(?:https?|file)://(?:[^\\s()\\]\"<>}?#`]|\\([^\\s()\\]\"<>}?#`]*\\))+\\.(?:png|jpe?g|gif|webp|avif|bmp|svg)(?:\\.enc)?(?:[?#\\s)\\]\"'<>},;:!`]|\\.(?:[.,;:!?\\s)\\]\"'<>}`]|$)|$)|\\]\\(\\s*/(?:[^\\s()?#`]|\\([^\\s()?#`]*\\))+\\.(?:png|jpe?g|gif|webp|avif|bmp|svg)(?:\\.enc)?(?:[?#\\s)]|$)";

export function localImagePath(url) {
  const raw = String(url ?? "").trim();
  if (raw.startsWith("file://")) {
    try { return decodeURIComponent(new URL(raw).pathname); } catch { return ""; }
  }
  if (raw.startsWith("/") && !raw.startsWith("//")) return raw;
  return "";
}

// Keep only http(s) URLs and local paths the helper can read; drop data:, blob:, relative, and unparseable URLs.
export function isListableImageUrl(url) {
  const raw = String(url ?? "").trim();
  if (!raw) return false;
  if (localImagePath(raw)) return true;
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

export function isEncryptedUploadUrl(url) {
  const raw = String(url ?? "").trim();
  if (!raw) return false;
  let path = "";
  try { path = new URL(raw).pathname || ""; }
  catch { path = raw.split("#")[0].split("?")[0]; }
  try { path = decodeURIComponent(path); } catch { /* keep raw */ }
  return /\.enc$/i.test(path);
}

function hasImageExtension(url) {
  let path = String(url ?? "").trim();
  if (!path) return false;
  try { path = new URL(path).pathname; } catch { path = path.split("#")[0].split("?")[0]; }
  try { path = decodeURIComponent(path); } catch { /* keep raw */ }
  return IMAGE_EXT_RE.test(path);
}

function urlFileName(url) {
  let path = String(url ?? "");
  try { path = new URL(path).pathname; } catch { path = path.split("#")[0].split("?")[0]; }
  if (!path || path.endsWith("/")) return "";
  let seg = path.split("/").filter(Boolean).pop() || "";
  try { seg = decodeURIComponent(seg); } catch { /* keep the raw segment */ }
  if (!seg || seg.endsWith("/")) return "";
  return (seg.split("/").filter(Boolean).pop() || "").trim().replace(/\.enc$/i, "");
}

const GENERIC_IMAGE_STEM_RE = /^(?:image|unnamed|untitled|pasted[-_ ]?image|clipboard|blob|download|attachment)(?:[-_ ]*\d+|[-_ ]*\(\d+\))?$/i;
const UUID_STEM_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIGITS_STEM_RE = /^\d[\d_-]{5,}$/;

function charClass(ch) {
  if (ch >= "A" && ch <= "Z") return 1;
  if (ch >= "a" && ch <= "z") return 2;
  if (ch >= "0" && ch <= "9") return 3;
  return 0;
}

function isRandomIdToken(token) {
  if (token.length < 6 || !/^[A-Za-z0-9]+$/.test(token)) return false;
  if (token.length >= 16 && /^[0-9a-f]+$/i.test(token) && (token.length >= 24 || (/[a-f]/i.test(token) && /\d/.test(token)))) return true;
  let hasUpper = false;
  let hasLower = false;
  let hasDigit = false;
  let transitions = 0;
  let prev = 0;
  for (let i = 0; i < token.length; i += 1) {
    const cls = charClass(token[i]);
    if (cls === 1) hasUpper = true;
    else if (cls === 2) hasLower = true;
    else if (cls === 3) hasDigit = true;
    if (prev && cls !== prev) transitions += 1;
    prev = cls;
  }
  if (token.length >= 8 && hasUpper && hasLower && hasDigit && transitions >= 4) return true;
  if (token.length >= 8 && hasUpper && hasLower && !hasDigit) {
    if (transitions >= 5) return true;
    if (transitions >= 4 && transitions / token.length >= 0.4 && (/[a-z][A-Z][a-z]/.test(token) || /[A-Z]{2,}[a-z][A-Z]/.test(token))) return true;
  }
  if (hasUpper && hasDigit && !hasLower && /[A-Z]\d+[A-Z]/.test(token)) return true;
  return false;
}

// True when a picture's file name looks machine-made (upload IDs, hashes, UUIDs, generic placeholders).
const WORD_LIKE_STEM_RE = /^(?:[A-Z]?[a-z]+|[A-Z]+|\d+)(?:[-_](?:[A-Z]?[a-z]+|[A-Z]+|\d+))*$/;

function isMediumHost(url) {
  try {
    const host = new URL(String(url ?? "")).hostname.toLowerCase();
    return host === "miro.medium.com" || host === "cdn-images-1.medium.com";
  } catch { return false; }
}

function hostIdLength(url) {
  let u;
  try { u = new URL(String(url ?? "")); } catch { return 0; }
  const host = u.hostname.toLowerCase();
  if (host === "firebasestorage.googleapis.com" || host.endsWith(".firebasestorage.googleapis.com")) return 10;
  if (host === "pbs.twimg.com" && u.pathname.startsWith("/media/")) return 15;
  return 0;
}

export function isMachineFileName(fileName, url) {
  const raw = String(fileName ?? "").trim().replace(/\.enc$/i, "");
  if (!raw) return true;
  const stem = raw.replace(IMAGE_EXT_RE, "").trim();
  if (!stem) return true;
  if (GENERIC_IMAGE_STEM_RE.test(stem)) return true;
  if (/\s/.test(stem)) return false;
  if (stem.includes("*")) return true;
  if (url && isMediumHost(url) && !IMAGE_EXT_RE.test(raw)) return true;
  const idLen = url ? hostIdLength(url) : 0;
  if (idLen && stem.length === idLen && /^[A-Za-z0-9_-]+$/.test(stem) && !WORD_LIKE_STEM_RE.test(stem)) return true;
  if (DIGITS_STEM_RE.test(stem) || UUID_STEM_RE.test(stem)) return true;
  const tokens = stem.split(/[-_./]+/).filter(Boolean);
  return tokens.some(isRandomIdToken);
}

// Display name for a picture derived from its URL file name: swap machine-made names for the page title when one exists.
export function pictureDisplayName(fileName, pageTitle = "", url = "") {
  const file = String(fileName ?? "").trim().replace(/\.enc$/i, "");
  const page = String(pageTitle ?? "").trim();
  if (!file) return page || "Image";
  if (page && isMachineFileName(file, url)) return page;
  return file;
}

function extractBlockImagesDetailed(string, { pageTitle = "" } = {}) {
  const s = String(string ?? "");
  if (!s || PDF_BLOCK_RE.test(s) || DIAGRAM_BLOCK_RE.test(s)) return [];
  const cleaned = s.replace(CODE_SPAN_RE, " ");
  const out = [];
  for (const m of cleaned.matchAll(BLOCK_IMAGE_RE)) {
    if (m[2] !== undefined) {
      const url = m[2].trim();
      if (!url || !isListableImageUrl(url)) continue;
      const alt = (m[1] || "").trim();
      const fileName = urlFileName(url);
      out.push({ url, name: alt || pictureDisplayName(fileName, pageTitle, url), fileName, named: Boolean(alt) });
    } else if (m[4] !== undefined) {
      const labelText = m[3] || "";
      const wrapsPicture = labelText.includes("![");
      if (wrapsPicture) out.push(...extractBlockImagesDetailed(labelText, { pageTitle }));
      const url = m[4].trim();
      if (!url || !isListableImageUrl(url) || !hasImageExtension(url)) continue;
      const label = wrapsPicture ? "" : labelText.trim();
      const fileName = urlFileName(url);
      out.push({ url, name: label || pictureDisplayName(fileName, pageTitle, url), fileName, named: Boolean(label) });
    } else if (m[5] !== undefined) {
      const url = m[5].replace(/[.,;:!?']+$/, "").trim();
      if (!url || !isListableImageUrl(url) || !hasImageExtension(url)) continue;
      const fileName = urlFileName(url);
      out.push({ url, name: pictureDisplayName(fileName, pageTitle, url), fileName, named: false });
    }
  }
  return out;
}

// Every picture in a block string: ![alt](url), [label](image-url), or bare image URL. One entry per match.
export function extractBlockImages(string, opts) {
  return extractBlockImagesDetailed(string, opts).map(({ url, name }) => ({ url, name }));
}

function buildImageSearchText(entry, allBlocks) {
  const seen = new Set();
  const parts = [];
  let total = 0;
  const add = (raw) => {
    if (!raw || seen.has(raw) || total >= IMAGE_SEARCH_TEXT_MAX) return;
    const sep = parts.length ? 1 : 0;
    const room = IMAGE_SEARCH_TEXT_MAX - total - sep;
    if (room <= 0) {
      total = IMAGE_SEARCH_TEXT_MAX;
      return;
    }
    const piece = raw.length <= room ? raw : raw.slice(0, room);
    if (seen.has(piece)) {
      total = IMAGE_SEARCH_TEXT_MAX;
      return;
    }
    seen.add(piece);
    parts.push(piece);
    total += sep + piece.length;
  };
  for (const b of allBlocks) {
    if (b.named) add(b.name);
    if (total >= IMAGE_SEARCH_TEXT_MAX) break;
  }
  for (const cap of entry.namedParts) {
    add(cap);
    if (total >= IMAGE_SEARCH_TEXT_MAX) break;
  }
  for (const b of allBlocks) {
    add(b.name);
    add(b.fileName);
    add(b.string);
    add(b.pageTitle);
    if (total >= IMAGE_SEARCH_TEXT_MAX) break;
  }
  return parts.join("\n");
}

// Datalog rows [uid, string, pageTitle, edited] -> deduplicated newest-first image list, capped after sorting.
export function collectImageBlocks(rows, { limit = 20000, days = 0, now = Date.now() } = {}) {
  const lim = Math.max(1, Math.floor(Number(limit) || 20000));
  const byUrl = new Map();
  let seq = 0;
  let blockSeq = 0;
  for (const rec of Array.isArray(rows) ? rows : []) {
    const uid = rec?.[0];
    const string = rec?.[1];
    const pageTitle = rec?.[2];
    const rawEdited = rec?.[3];
    if (typeof string !== "string" || !uid) continue;
    if (typeof pageTitle === "string" && pageTitle.startsWith("roam/")) continue;
    const edited = typeof rawEdited === "number" && Number.isFinite(rawEdited) ? rawEdited : null;
    if (days > 0 && !editedSince(edited, days, now)) continue;
    const uidStr = String(uid);
    const titleStr = typeof pageTitle === "string" ? pageTitle : "";
    for (const img of extractBlockImagesDetailed(string, { pageTitle: titleStr })) {
      const prev = byUrl.get(img.url);
      const nextTime = edited ?? -Infinity;
      blockSeq += 1;
      const blockInfo = {
        uid: uidStr,
        string,
        pageTitle: titleStr,
        edited,
        name: img.name,
        fileName: img.fileName,
        named: img.named,
        _seq: blockSeq,
      };
      if (!prev) {
        seq += 1;
        const namedParts = new Set();
        if (img.named && img.name) namedParts.add(img.name);
        byUrl.set(img.url, {
          uid: uidStr,
          string,
          url: img.url,
          name: img.name,
          named: img.named,
          nameTime: nextTime,
          pageTitle: titleStr,
          edited,
          uids: new Set([uidStr]),
          blocks: new Map([[uidStr, blockInfo]]),
          namedParts,
          seq,
        });
      } else {
        prev.uids.add(uidStr);
        const prevBlock = prev.blocks.get(uidStr);
        if (!prevBlock) {
          prev.blocks.set(uidStr, blockInfo);
        } else if (img.named && !prevBlock.named) {
          prevBlock.name = img.name;
          prevBlock.named = true;
        }
        if (img.named && img.name) prev.namedParts.add(img.name);
        const prevTime = prev.edited ?? -Infinity;
        if (nextTime > prevTime) {
          prev.uid = uidStr;
          prev.string = string;
          prev.pageTitle = titleStr;
          prev.edited = edited;
        }
        if ((img.named && !prev.named) || (img.named === prev.named && nextTime > prev.nameTime)) {
          prev.name = img.name;
          prev.named = img.named;
          prev.nameTime = nextTime;
        }
      }
    }
  }
  const list = [];
  for (const entry of byUrl.values()) {
    const allBlocks = [...entry.blocks.values()].sort((a, b) => {
      const at = a.edited ?? -Infinity;
      const bt = b.edited ?? -Infinity;
      if (bt !== at) return bt - at;
      return a._seq - b._seq;
    });
    const blocks = allBlocks.slice(0, IMAGE_BLOCKS_MAX).map(({ _seq, ...b }) => b);
    list.push({
      uid: entry.uid,
      string: entry.string,
      url: entry.url,
      name: entry.name,
      pageTitle: entry.pageTitle,
      edited: entry.edited,
      count: entry.uids.size,
      blocks,
      searchText: buildImageSearchText(entry, allBlocks),
      _seq: entry.seq,
    });
  }
  list.sort((a, b) => {
    const at = a.edited ?? -Infinity;
    const bt = b.edited ?? -Infinity;
    if (bt !== at) return bt - at;
    return a._seq - b._seq;
  });
  return list.slice(0, lim).map(({ _seq, ...row }) => row);
}

// A readable line for a pdf, image or web-link block string. { text, url, thumb }. `pdfTitle(url)` may name a parsed PDF.
export function blockDisplay(string, kind = blockKind(string), { pdfTitle = null, pageTitle = "" } = {}) {
  const s = String(string ?? "");
  if (kind === "pdf") {
    const url = PDF_URL_RE.exec(s)?.[1] || "";
    let parsed = "";
    try { parsed = (typeof pdfTitle === "function" ? pdfTitle(url) : "") || ""; } catch { parsed = ""; }
    return { text: parsed || (url && pdfFileTitle(url)) || "PDF", url, thumb: "" };
  }
  if (kind === "image") {
    const m = IMAGE_PARTS_RE.exec(s);
    const url = m?.[2] || "";
    const alt = (m?.[1] || "").trim();
    return { text: alt || pictureDisplayName(urlFileName(url), pageTitle, url), url, thumb: url };
  }
  if (kind === "web") {
    const t = s.trim();
    const md = /^\[([^\]]*)\]\(\s*(https?:\/\/[^\s)]+)\s*\)$/i.exec(t);
    const url = md ? md[2] : t;
    const label = md ? md[1].trim() : "";
    let text = url;
    try {
      const u = new URL(url);
      const path = u.pathname === "/" ? "" : u.pathname;
      text = `${u.hostname.replace(/^www\./, "")}${path}`;
    } catch { /* keep the raw url */ }
    return { text: label || text, url, thumb: "" };
  }
  return { text: s.slice(0, 120), url: "", thumb: "" };
}

export function libraryCard(row) {
  const card = libraryCardBase(row);
  return row?.meta ? { ...card, meta: row.meta } : card;
}

function libraryCardBase(row) {
  const kind = libraryKind(row);
  if (kind === "page" || kind === "daily") {
    const title = String(row?.title ?? row?.text ?? "");
    return { string: `[[${title}]]`, text: title, kind, label: kind === "daily" ? "daily" : "page" };
  }
  const uid = String(row?.uid ?? "");
  if (kind === "board") {
    const title = String(row?.title || "Untitled board");
    const label = row?.pageTitle ? `board · ${row.pageTitle}` : "board";
    return { string: `((${uid}))`, text: title, kind, label };
  }
  const label = row?.pageTitle ? `in ${row.pageTitle}` : "block";
  if (kind === "pdf" || kind === "image" || kind === "web") {
    const shown = blockDisplay(row?.string ?? row?.text, kind, { pageTitle: row?.pageTitle });
    const pdf = kind === "pdf" ? { uid, pageTitle: String(row?.pageTitle ?? "") } : {};
    return { string: `((${uid}))`, text: shown.text, kind, label, ...pdf, ...(shown.url ? { url: shown.url } : {}), ...(shown.thumb ? { thumb: shown.thumb } : {}) };
  }
  return { string: `((${uid}))`, text: String(row?.string ?? row?.text ?? "").slice(0, 120), kind, label };
}

// Local noon, so a DST shift does not skip a daily note. `days` is how many titles, newest first.
export function recentDailyTitles(days = 14, now = new Date()) {
  const n = Math.max(1, Math.min(366, Math.floor(Number(days) || 14)));
  const base = now instanceof Date ? now : new Date(now);
  const titles = [];
  for (let i = 0; i < n; i += 1) {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() - i, 12, 0, 0, 0);
    titles.push(dailyPageTitle(d));
  }
  return titles;
}

export function libraryCap() {
  return LIBRARY_CAP;
}

// R8 LB-c: the item the board's Quick Look shows for a library result, built without touching the graph or the board.
// entry = { string, kind, text, url?, count? } from a library cell; blockString(uid) reads a block's text.
export const LIBRARY_QL_UID = "pxd-library-quicklook";
export function libraryQuickItem(entry, { blockString = null } = {}) {
  const string = String(entry?.string ?? "").trim();
  const kind = String(entry?.kind || "");
  const text = String(entry?.text ?? "").trim();
  const page = /^\[\[([\s\S]+)\]\]$/.exec(string);
  if (page) {
    const title = page[1];
    return { uid: LIBRARY_QL_UID, type: "card", kind: "page", title, string, target: { kind: "page", title, page: title } };
  }
  const ref = /^\(\(([^()\s]+)\)\)$/.exec(string);
  if (!ref) return null;
  const uid = ref[1];
  // R9 B1: a roam-plexus drawing or shape shows its picture; the block is never rendered in the preview.
  if (kind === "drawing") return { uid: LIBRARY_QL_UID, type: "card", kind: "drawing-ref", title: text || "Drawing", string, target: { kind: "block", uid }, libPicture: { kind: "drawing", uid } };
  if (kind === "shape") return { uid: LIBRARY_QL_UID, type: "card", kind: "block", title: text || "Shape", string, target: { kind: "block", uid }, libPicture: { kind: "shape", uid } };
  if (kind !== "board" && kind !== "pdf") return { uid: LIBRARY_QL_UID, type: "card", kind: "block", title: text, string, target: { kind: "block", uid } };
  let own = "";
  try { own = typeof blockString === "function" ? String(blockString(uid) ?? "") : ""; } catch { own = ""; }
  if (kind === "board") {
    const item = { uid, type: "card", kind: "board", title: text || "Board", string: own, content: [] };
    if (Number.isFinite(entry?.count)) item.qlCount = entry.count;
    if (Array.isArray(entry?.map) && entry.map.length) item.qlMap = entry.map;
    return item;
  }
  return { uid, type: "card", kind: "pdf", title: text || "PDF", string: own, libPdf: { url: String(entry?.url || "") } };
}
