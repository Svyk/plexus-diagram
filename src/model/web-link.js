// HEP-14: a web page card. The card block holds the link (a bare https URL or [Title](https://...)); the readable
// text, fetched only when asked, sits in a collapsed "Readable text" child and highlights in a "Highlights" child.
// This file stays in the core: the card face calls it on paint, and src/model/web-card.js (read piece) re-exports it,
// so a board with link cards never loads the read piece until Read or Fetch is pressed. Pure, no DOM, no pulls.

export const READABLE_HEADER = "Readable text";
export const HIGHLIGHTS_HEADER = "Highlights";

const BARE = /^(https?:\/\/[^\s<>"'`]+)$/i;
const MARKDOWN = /^\[([^\]\n]*)\]\((https?:\/\/[^\s()<>]+(?:\([^\s()<>]*\)[^\s()<>]*)*)\)$/i;
const SKIP_EXT = /\.(pdf|epub|png|jpe?g|gif|webp|svg|bmp|avif|heic|heif|tiff?|ico|mp4|webm|mov|m4v|mkv|avi|ogg|ogv|mp3|wav|m4a|flac|zip|enc)$/i;
const MEDIA_HOSTS = ["youtube.com", "youtu.be", "youtube-nocookie.com", "vimeo.com", "loom.com", "firebasestorage.googleapis.com"];
const ROAM_BUCKET = "firescript-577a2.appspot.com";

const hostIs = (host, name) => host === name || host.endsWith(`.${name}`);

// Cheap gate for callers on a hot path: false means parseWebCardSource is null.
export function mayBeWebLink(string) {
  const s = typeof string === "string" ? string.trimStart() : "";
  return s.startsWith("http") || s.startsWith("[");
}

// { url, domain, title } for a block that is only a web page link, else null. PDFs, EPUBs, pictures, videos (YouTube,
// Vimeo, Loom, video files) and Roam uploads are left to their own cards.
export function parseWebCardSource(string) {
  const text = typeof string === "string" ? string.trim() : "";
  if (!text || text.length > 2048 || !mayBeWebLink(text)) return null;
  let url = "";
  let title = "";
  const md = MARKDOWN.exec(text);
  if (md) {
    url = md[2];
    title = md[1].trim();
  } else {
    const bare = BARE.exec(text);
    if (!bare) return null;
    url = bare[1];
  }
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const host = u.hostname.toLowerCase().replace(/\.+$/, "");
  if (!host) return null;
  if (MEDIA_HOSTS.some((name) => hostIs(host, name))) return null;
  if (host.includes(ROAM_BUCKET) || u.pathname.toLowerCase().includes(ROAM_BUCKET)) return null;
  let path = u.pathname || "";
  try { path = decodeURIComponent(path); } catch { /* keep raw */ }
  if (SKIP_EXT.test(path)) return null;
  return { url, domain: host.replace(/^www\./, ""), title };
}

const childString = (c) => String(c?.[":block/string"] ?? c?.string ?? "");
const childUid = (c) => String(c?.[":block/uid"] ?? c?.uid ?? "");
const childKids = (c) => {
  const kids = c?.[":block/children"] ?? c?.children ?? [];
  return Array.isArray(kids) ? kids : [];
};
const childOpen = (c) => (c?.[":block/open"] ?? c?.open) !== false;
const ordered = (list) => (Array.isArray(list) ? list : [])
  .map((c, i) => ({ c, i }))
  .sort((a, b) => (a.c?.[":block/order"] ?? a.i) - (b.c?.[":block/order"] ?? b.i) || a.i - b.i)
  .map(({ c }) => c);

const IMAGE_ROW = /^!\[[^\]]*\]\((https?:\/\/[^\s)]+)\)$/i;
const QUOTE_ROW = /^>\s*(?:\^\^)?"([\s\S]*)"(?:\^\^)?\s*$/;
const ZW = /​/g;

// The words of a stored quote: `> "text"` or `> ^^"text"^^`, with the guards put in by roamSafe taken back out.
export function highlightQuote(string) {
  const s = String(string ?? "").trim();
  const m = QUOTE_ROW.exec(s);
  if (m) return m[1].replace(ZW, "").trim();
  if (s.startsWith(">")) return s.replace(/^>\s*/, "").replace(ZW, "").trim();
  return "";
}

// Splits a web card's children into the stored readable text and the highlights, from what the board already pulled.
export function readWebCardChildren(children) {
  const out = { readableUid: "", readableOpen: false, imageUrl: "", paragraphs: [], highlightsUid: "", highlights: [] };
  const addHighlight = (c) => {
    const quote = highlightQuote(childString(c));
    if (!quote) return;
    const kid = ordered(childKids(c))[0];
    out.highlights.push({ uid: childUid(c), quote, note: kid ? childString(kid).replace(ZW, "").trim() : "", string: childString(c) });
  };
  for (const c of ordered(children)) {
    const s = childString(c).trim();
    if (s === READABLE_HEADER && !out.readableUid) {
      out.readableUid = childUid(c);
      out.readableOpen = childOpen(c);
      for (const row of ordered(childKids(c))) {
        const text = childString(row).trim();
        if (!text) continue;
        const img = IMAGE_ROW.exec(text);
        if (img && !out.imageUrl && !out.paragraphs.length) { out.imageUrl = img[1]; continue; }
        out.paragraphs.push({ uid: childUid(row), text: text.replace(ZW, "") });
      }
    } else if (s === HIGHLIGHTS_HEADER && !out.highlightsUid) {
      out.highlightsUid = childUid(c);
      for (const h of ordered(childKids(c))) addHighlight(h);
    } else if (s.startsWith(">")) {
      addHighlight(c);
    }
  }
  return out;
}
