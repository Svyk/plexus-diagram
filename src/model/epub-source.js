// HEP-13: the cheap half of the EPUB code, kept in the start-up core: what an EPUB card string and an EPUB highlight
// block look like. Card painting and menus call these; the reader, the ZIP code and the parser stay in the read piece.

export const EPUB_PROP = "plexus-epub";
export const EPUB_COLORS = ["yellow", "green", "blue", "pink", "purple"];
// How a reader highlight is drawn besides a fill: a line under the words, or a bar in the margin beside them.
export const HL_MARKS = ["underline", "bar"];

const EPUB_URL_RE = /\.epub(?:\.enc)?(?:$|[?#])/i;

// ------------------------------------------------------------------ sources

const cleanUrl = (raw) => String(raw ?? "").trim().replace(/^<|>$/g, "");

function epubUrlLike(url) {
  const u = cleanUrl(url);
  if (!/^(https?:|blob:|data:application\/epub)/i.test(u)) return false;
  if (/^data:application\/epub/i.test(u)) return true;
  if (EPUB_URL_RE.test(u)) return true;
  let decoded = u;
  try { decoded = decodeURIComponent(u); } catch { /* keep raw */ }
  return EPUB_URL_RE.test(decoded);
}

export function isEncryptedEpubUrl(url) {
  const u = cleanUrl(url);
  let decoded = u;
  try { decoded = decodeURIComponent(u); } catch { /* keep raw */ }
  return /\.epub\.enc(?:$|[?#])/i.test(u) || /\.epub\.enc(?:$|[?#])/i.test(decoded);
}

// The file name in a URL (Firebase keeps the path in one %2F-encoded segment), without .epub / .enc.
export function epubFileTitle(url) {
  const u = cleanUrl(url);
  let path = u.split(/[?#]/)[0];
  try { path = decodeURIComponent(path); } catch { /* keep raw */ }
  const name = path.split("/").pop() || "";
  return name.replace(/\.enc$/i, "").replace(/\.epub$/i, "").replace(/[_+]+/g, " ").replace(/\s{2,}/g, " ").trim();
}

// {{[[epub]]: url}}, {{epub: url}}, [Title](url.epub), or a bare .epub URL. null for every other string.
export function parseEpubSource(str) {
  const t = String(str ?? "").trim();
  if (!t) return null;
  const macro = /^\{\{\s*(?:\[\[epub\]\]|epub)\s*:\s*([^{}]+?)\s*\}\}/i.exec(t);
  if (macro) {
    const url = cleanUrl(macro[1]);
    if (!/^(https?:|blob:|data:)/i.test(url)) return null;
    return { url, title: epubFileTitle(url), encrypted: isEncryptedEpubUrl(url), form: "macro" };
  }
  const md = /^\[([^\]]*)\]\(\s*(<?[^()\s]+>?)\s*\)/.exec(t);
  if (md && epubUrlLike(md[2])) {
    const url = cleanUrl(md[2]);
    return { url, title: md[1].trim() || epubFileTitle(url), encrypted: isEncryptedEpubUrl(url), form: "link" };
  }
  const bare = /^(https?:\/\/[^\s)\]}]+)/i.exec(t);
  if (bare && epubUrlLike(bare[1]) && t.split(/\s+/).length === 1) {
    const url = bare[1];
    return { url, title: epubFileTitle(url), encrypted: isEncryptedEpubUrl(url), form: "bare" };
  }
  return null;
}

// An EPUB card: its own string, or (for a ((ref)) card) the referenced block's string.
export function isEpubCard(item, refString = null) {
  if (!item || typeof item !== "object" || item.type === "section") return false;
  if (parseEpubSource(item.string)) return true;
  return typeof refString === "string" && Boolean(parseEpubSource(refString));
}

export function epubSourceOf(item, refString = null) {
  if (!item || typeof item !== "object") return null;
  return parseEpubSource(item.string) || (typeof refString === "string" ? parseEpubSource(refString) : null);
}

// ------------------------------------------------------------------ highlight blocks

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const plain = (obj) => {
  if (!isObj(obj)) return {};
  const out = {};
  for (const [k, v] of Object.entries(obj)) out[k.startsWith(":") ? k.slice(1) : k] = v;
  return out;
};
const num = (v, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);

// Cheap test before a props read: an EPUB highlight block's string opens with a quote mark.
export function looksLikeEpubHighlightString(s) {
  return /^\s*(?:>\s*)?[“"]/.test(String(s ?? ""));
}

export function quoteFromString(s) {
  let t = String(s ?? "").trim().replace(/^>\s*/, "");
  const m = /^[“"]([\s\S]*)[”"]$/.exec(t);
  if (m) t = m[1];
  return t.trim();
}

const ZW = "\u200b";
const safeEpubQuote = (text) => String(text ?? "")
  .replace(/\[\[/g, `[${ZW}[`)
  .replace(/\(\(/g, `(${ZW}(`)
  .replace(/\{\{/g, `{${ZW}{`)
  .replace(/::/g, `:${ZW}:`)
  .replace(/(^|\s)#([^\s#])/g, `$1#${ZW}$2`);

export function epubHighlightString(quote) {
  const q = safeEpubQuote(String(quote ?? "").replace(/\s+/g, " ").trim().replace(/"/g, "”"));
  return `> "${q}"`;
}

// The locator on a highlight block's props, under EPUB_PROP (never :diagram/* and never the board's plexus key).
export function epubHighlightRecord(props) {
  const p = plain(props);
  const raw = p[EPUB_PROP];
  if (!isObj(raw)) return null;
  const r = plain(raw);
  if (typeof r.epub !== "string" || !r.epub) return null;
  return {
    epubUid: r.epub,
    chapter: Math.max(0, Math.floor(num(r.chapter))),
    href: typeof r.href === "string" ? r.href : "",
    offset: Math.max(0, Math.floor(num(r.offset))),
    length: Math.max(0, Math.floor(num(r.length))),
    color: EPUB_COLORS.includes(r.color) ? r.color : "yellow",
    ...(HL_MARKS.includes(r.mark) ? { mark: r.mark } : {}),
    chapterTitle: typeof r.chapterTitle === "string" ? r.chapterTitle : "",
  };
}

// { uid, string, props } of a block (or blockProps' bag) -> the highlight, or null.
export function parseEpubHighlight(block) {
  if (!isObj(block)) return null;
  const rec = epubHighlightRecord(block.props);
  if (!rec) return null;
  return { uid: typeof block.uid === "string" ? block.uid : "", quote: quoteFromString(block.string), ...rec };
}

// What a board card is to the EPUB reader: a book ({ kind: "book", epubUid, source }), a highlight of one
// ({ kind: "highlight", highlightUid, highlight }), or null. refString is a ((ref)) card's target string; the props
// read happens only for a target whose string opens with a quote mark.
export function epubCardState(item, refString = null, host = null) {
  if (!item || typeof item !== "object" || item.type === "section") return null;
  const own = parseEpubSource(item.string);
  if (own) return { kind: "book", epubUid: item.target?.kind === "block" && item.target.uid ? item.target.uid : item.uid, source: own };
  const ref = item.kind === "block" && item.target?.uid ? item.target.uid : "";
  if (!ref || typeof refString !== "string") return null;
  const book = parseEpubSource(refString);
  if (book) return { kind: "book", epubUid: ref, source: book };
  if (!looksLikeEpubHighlightString(refString)) return null;
  let bag = null;
  try { bag = host?.blockProps?.(ref) || null; } catch { bag = null; }
  const highlight = bag ? parseEpubHighlight({ uid: ref, string: refString, props: bag.props }) : null;
  return highlight ? { kind: "highlight", highlightUid: ref, highlight } : null;
}
