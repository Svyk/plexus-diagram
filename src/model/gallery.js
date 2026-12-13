// HEP-8: Gallery view model for boards, followed sections, and query cards. Pure: zero DOM, zero graph writes.

import { descendantsOf, readingOrder } from "./board.js";
import { stripNoteMarkup } from "./board-pictures.js";
import { isDrawingString } from "./drawing-card.js";
import { extractBlockImages, isEncryptedUploadUrl } from "./library.js";
import { pdfFileTitle, pdfMacroUrl } from "./pdf.js";
import { isQueryString } from "./query.js";
import { firstLine, plainText } from "./schema.js";

export const GALLERY_SORTS = Object.freeze(["title", "created", "edited"]);
const EXCERPT_MAX = 220;
const IMAGE_DEPTH_CAP = 3;

function readBlock(resolve, uid) {
  if (!uid || !resolve) return "";
  if (typeof resolve === "function") {
    try {
      const got = resolve(uid);
      if (typeof got === "string") return got;
      if (got && typeof got === "object" && typeof got.string === "string") return got.string;
    } catch { /* unreadable */ }
    return "";
  }
  if (typeof resolve === "object") {
    try {
      const fn = resolve.blockString || resolve.string;
      if (typeof fn === "function") {
        const got = fn.call(resolve, uid);
        return typeof got === "string" ? got : "";
      }
    } catch { /* unreadable */ }
  }
  return "";
}

function readMetaEntry(meta, uid) {
  if (!uid || !meta) return null;
  if (typeof meta === "function") {
    try { return meta(uid) || null; } catch { return null; }
  }
  if (typeof meta.get === "function") return meta.get(uid) || null;
  if (typeof meta === "object" && Object.prototype.hasOwnProperty.call(meta, uid)) return meta[uid] || null;
  return null;
}

function nodeString(node) {
  if (!node || typeof node !== "object") return "";
  const s = node[":block/string"] ?? node.string ?? "";
  return typeof s === "string" ? s : "";
}

function nodeChildren(node) {
  if (!node || typeof node !== "object") return [];
  const kids = node[":block/children"] ?? node.children ?? node.content;
  return Array.isArray(kids) ? kids : [];
}

function firstImageInNodes(nodes, depth = 0) {
  if (!Array.isArray(nodes) || !nodes.length || depth > IMAGE_DEPTH_CAP) return null;
  for (const node of nodes) {
    const str = nodeString(node);
    if (str) {
      const found = extractBlockImages(str);
      if (found.length > 0) return found[0];
    }
    const nested = firstImageInNodes(nodeChildren(node), depth + 1);
    if (nested) return nested;
  }
  return null;
}

function firstPdfInNodes(nodes, depth = 0) {
  if (!Array.isArray(nodes) || !nodes.length || depth > 2) return "";
  for (const node of nodes) {
    const url = pdfMacroUrl(nodeString(node));
    if (url) return url;
    const nested = firstPdfInNodes(nodeChildren(node), depth + 1);
    if (nested) return nested;
  }
  return "";
}

function excerptFromItem(item, rawText, extraChildren) {
  const lines = [];
  const text = String(rawText ?? "");
  const nl = text.search(/\r?\n/);
  const tail = nl >= 0 ? text.slice(nl + 1).trim() : "";
  if (tail) {
    const cleaned = stripNoteMarkup(tail);
    if (cleaned) lines.push(cleaned);
  }
  const kids = Array.isArray(item?.content) && item.content.length ? item.content : (Array.isArray(extraChildren) ? extraChildren : []);
  const collect = (nodes, depth = 0) => {
    if (!Array.isArray(nodes) || depth > 2 || lines.join(" ").length >= EXCERPT_MAX) return;
    for (const node of nodes) {
      const str = nodeString(node).trim();
      if (str && !/^[^:\r\n]+::/.test(str)) {
        const cleaned = stripNoteMarkup(str);
        if (cleaned) lines.push(cleaned);
      }
      if (lines.join(" ").length >= EXCERPT_MAX) return;
      collect(nodeChildren(node), depth + 1);
    }
  };
  collect(kids, 0);
  if (!lines.length && text.trim()) {
    const whole = stripNoteMarkup(text);
    if (whole) lines.push(whole);
  }
  const joined = lines.join(" · ").replace(/\s+/g, " ").trim();
  return joined.length > EXCERPT_MAX ? `${joined.slice(0, EXCERPT_MAX - 1).trim()}…` : joined;
}

function cardTitle(item, rawText, cover, metaEntry) {
  if (metaEntry && typeof metaEntry.title === "string" && metaEntry.title.trim()) {
    return metaEntry.title.trim();
  }
  if (item?.kind === "page") {
    const t = String(item.target?.title || item.title || "").trim();
    if (t) return t;
  }
  if (cover?.kind === "pdf") {
    const explicit = String(item?.title || "").trim();
    if (explicit && explicit !== "PDF" && !explicit.startsWith("{{")) return explicit;
    const file = pdfFileTitle(cover.url);
    if (file) return file;
    return "PDF";
  }
  if (item?.kind === "highlight") {
    const hl = stripNoteMarkup(item.highlight?.text || rawText || "");
    if (hl) return hl.slice(0, 80);
  }
  const rawFirst = String(rawText || item?.string || "").split(/\r?\n/, 1)[0].trim();
  if (rawFirst && !isQueryString(rawFirst)) {
    const clean = firstLine(rawFirst) || plainText(rawFirst, 120) || stripNoteMarkup(rawFirst);
    if (clean) return clean;
  }
  if (typeof item?.title === "string" && item.title.trim()) return item.title.trim();
  if (cover?.kind === "image" && cover.alt) return cover.alt;
  if (cover?.kind === "drawing") return "Drawing";
  if (cover?.kind === "shape") return item?.shape?.name || "Shape";
  return item?.uid || "Untitled";
}

function sectionOfItem(board, item) {
  if (!board?.items || !item?.parentUid) return { sectionUid: null, sectionTitle: "" };
  let walk = item.parentUid;
  let guard = 0;
  while (walk && walk !== board.uid && guard < 32) {
    guard += 1;
    const parent = board.items.get(walk);
    if (!parent) break;
    if (parent.type === "section") {
      return { sectionUid: parent.uid, sectionTitle: String(parent.title || firstLine(parent.string || "") || "Section").trim() };
    }
    walk = parent.parentUid;
  }
  return { sectionUid: null, sectionTitle: "" };
}

function numTime(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function timestampsFor(item, meta) {
  const own = readMetaEntry(meta, item?.uid);
  const target = item?.target?.uid ? readMetaEntry(meta, item.target.uid) : null;
  const created = numTime(item?.created) ?? numTime(own?.created) ?? numTime(target?.created) ?? null;
  const edited = numTime(item?.edited) ?? numTime(own?.edited) ?? numTime(target?.edited) ?? null;
  return { created, edited };
}

// Cover priority: 1) first image URL, 2) PDF cover, 3) Excalidraw/shape drawing cover, 4) text excerpt fallback.
export function extractCardCover(item, { resolve = null, meta = null } = {}) {
  if (!item || typeof item !== "object") return { kind: "text", excerpt: "" };
  const targetUid = item.target?.kind === "block" ? item.target.uid : null;
  const ownMeta = readMetaEntry(meta, item.uid);
  const targetMeta = targetUid ? readMetaEntry(meta, targetUid) : null;
  const resolvedText = targetUid ? readBlock(resolve, targetUid) : "";
  const rawText = item.kind === "highlight"
    ? (item.highlight?.text || resolvedText || item.string || "")
    : (item.kind === "block" && resolvedText ? resolvedText : (item.string || resolvedText || ""));
  const extraChildren = ownMeta?.children || targetMeta?.children || null;

  // 1. First image URL in the card text, highlight text, resolved target block, or child blocks.
  const ownImgs = rawText ? extractBlockImages(rawText) : [];
  const img = ownImgs[0]
    || (item.string && item.string !== rawText ? extractBlockImages(item.string)[0] : null)
    || firstImageInNodes(item.content)
    || firstImageInNodes(extraChildren);
  if (img?.url) {
    return {
      kind: "image",
      url: img.url,
      encrypted: isEncryptedUploadUrl(img.url),
      alt: img.name || "",
    };
  }

  // 2. PDF cover from PDF card, resolved block macro, page PDF url, or child block PDF macro.
  const pdfUrl = pdfMacroUrl(rawText)
    || pdfMacroUrl(item.string || "")
    || (typeof item.pdfUrl === "string" && item.pdfUrl ? item.pdfUrl : "")
    || (typeof ownMeta?.pdfUrl === "string" && ownMeta.pdfUrl ? ownMeta.pdfUrl : "")
    || (typeof targetMeta?.pdfUrl === "string" && targetMeta.pdfUrl ? targetMeta.pdfUrl : "")
    || firstPdfInNodes(item.content)
    || firstPdfInNodes(extraChildren);
  if (pdfUrl) {
    return {
      kind: "pdf",
      url: pdfUrl,
      blockUid: targetUid || item.uid,
      string: item.string || "",
    };
  }

  // 3. Excalidraw drawing or Roam Plexus shape cover.
  if (item.kind === "drawing-ref" || isDrawingString(rawText) || isDrawingString(item.string || "")) {
    const drawingUid = targetUid || item.uid;
    return {
      kind: "drawing",
      uid: drawingUid,
      coverKey: `rp:d:${drawingUid}`,
    };
  }
  if (item.kind === "shape-ref" || (item.shape && typeof item.shape === "object")) {
    const shapeUid = targetUid || item.uid;
    const dataUid = typeof item.shape?.dataUid === "string" ? item.shape.dataUid : "";
    return {
      kind: "shape",
      uid: shapeUid,
      dataUid,
      coverKey: dataUid ? `rp:s:${dataUid}` : "",
    };
  }

  // 4. Clean text excerpt fallback.
  return {
    kind: "text",
    excerpt: excerptFromItem(item, rawText, extraChildren),
  };
}

function queryCardUidsFromMeta(meta, queryCardUid) {
  if (!meta) return [];
  if (Array.isArray(meta.queryUids)) return meta.queryUids;
  if (queryCardUid && meta.queryResults) {
    if (typeof meta.queryResults.get === "function") return meta.queryResults.get(queryCardUid) || [];
    if (typeof meta.queryResults === "function") {
      try { return meta.queryResults(queryCardUid) || []; } catch { return []; }
    }
    if (typeof meta.queryResults === "object" && Array.isArray(meta.queryResults[queryCardUid])) {
      return meta.queryResults[queryCardUid];
    }
  }
  return [];
}

function readingOrderedCards(board) {
  const out = [];
  const seen = new Set();
  for (const group of readingOrder(board)) {
    for (const uid of group.uids) {
      if (seen.has(uid)) continue;
      const item = board.items.get(uid);
      if (item?.type === "card") {
        seen.add(uid);
        out.push(item);
      }
    }
  }
  for (const item of board.items.values()) {
    if (item?.type === "card" && !seen.has(item.uid)) {
      seen.add(item.uid);
      out.push(item);
    }
  }
  return out;
}

function findCardForTarget(board, uid) {
  if (!board?.items || !uid) return null;
  const direct = board.items.get(uid);
  if (direct?.type === "card") return direct;
  for (const item of board.items.values()) {
    if (item?.type === "card" && item.target?.uid === uid) return item;
  }
  return null;
}

function compareCards(a, b, sort, dir) {
  const mult = dir === "desc" ? -1 : 1;
  const cmpTitle = () => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" });
  const cmpUid = () => (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0);
  if (sort === "created" || sort === "edited") {
    const av = a[sort];
    const bv = b[sort];
    if (av == null && bv != null) return 1;
    if (av != null && bv == null) return -1;
    if (av != null && bv != null && av !== bv) return (av - bv) * mult;
    return cmpTitle() || cmpUid();
  }
  return cmpTitle() * mult || cmpUid();
}

export function gallerySources(board, { resolve = null } = {}) {
  if (!board?.items) return [{ id: "all", scope: "all", label: "All cards", count: 0 }];
  const allCards = readingOrderedCards(board);
  const sources = [{ id: "all", scope: "all", label: "All cards", count: allCards.length }];
  const sections = [];
  const queries = [];
  for (const item of board.items.values()) {
    if (item?.type === "section") {
      const desc = [...descendantsOf(board, item.uid)].filter((u) => board.items.get(u)?.type === "card");
      const followed = Boolean(item.follow);
      if (followed || desc.length > 0) {
        const title = String(item.title || firstLine(item.string || "") || "Section").trim();
        sections.push({
          id: `section:${item.uid}`,
          scope: "section",
          sectionUid: item.uid,
          followed,
          label: followed ? `Following · ${title}` : title,
          count: desc.length,
        });
      }
    } else if (item?.type === "card") {
      let qText = item.string || "";
      if (!isQueryString(qText) && item.target?.kind === "block") qText = readBlock(resolve, item.target.uid);
      if (isQueryString(qText)) {
        const title = String(item.title || "Query").trim();
        queries.push({
          id: `query:${item.uid}`,
          scope: "query",
          queryCardUid: item.uid,
          label: `Query · ${title}`,
        });
      }
    }
  }
  sections.sort((a, b) => Number(b.followed) - Number(a.followed) || a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" }));
  queries.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" }));
  return [...sources, ...sections, ...queries];
}

export function galleryCards(board, {
  scope = "all",
  sectionUid = null,
  queryCardUid = null,
  queryUids = null,
  sort = "title",
  dir = "asc",
  resolve = null,
  meta = null,
} = {}) {
  if (!board?.items) return [];
  const sortKey = GALLERY_SORTS.includes(sort) ? sort : "title";
  const sortDir = dir === "desc" ? "desc" : "asc";

  let items = [];
  if (scope === "query") {
    const qCard = queryCardUid || sectionUid || null;
    const rawUids = Array.isArray(queryUids) ? queryUids : queryCardUidsFromMeta(meta, qCard);
    const seen = new Set();
    for (const uid of rawUids) {
      if (typeof uid !== "string" || !uid || seen.has(uid)) continue;
      seen.add(uid);
      const existing = findCardForTarget(board, uid);
      if (existing) {
        items.push({ item: existing, onBoard: true });
      } else {
        const str = readBlock(resolve, uid);
        const m = readMetaEntry(meta, uid);
        items.push({
          item: {
            uid,
            type: "card",
            kind: "block",
            string: str,
            title: firstLine(str) || uid,
            target: { kind: "block", uid },
            content: Array.isArray(m?.children) ? m.children : [],
            color: null,
          },
          onBoard: false,
        });
      }
    }
  } else if (scope === "section" || sectionUid) {
    const secUid = sectionUid || null;
    const section = secUid ? board.items.get(secUid) : null;
    if (!section || section.type !== "section") return [];
    const memberSet = new Set(descendantsOf(board, secUid));
    for (const card of readingOrderedCards(board)) {
      if (memberSet.has(card.uid)) items.push({ item: card, onBoard: true });
    }
  } else {
    for (const card of readingOrderedCards(board)) {
      items.push({ item: card, onBoard: true });
    }
  }

  const cards = items.map(({ item, onBoard }) => {
    const targetUid = item.target?.kind === "block" ? item.target.uid : null;
    const resolvedText = targetUid ? readBlock(resolve, targetUid) : "";
    const rawText = item.kind === "highlight"
      ? (item.highlight?.text || resolvedText || item.string || "")
      : (item.kind === "block" && resolvedText ? resolvedText : (item.string || resolvedText || ""));
    const cover = extractCardCover(item, { resolve, meta });
    const ownMeta = readMetaEntry(meta, item.uid) || (targetUid ? readMetaEntry(meta, targetUid) : null);
    const title = cardTitle(item, rawText, cover, ownMeta);
    const { created, edited } = timestampsFor(item, meta);
    const sec = onBoard ? sectionOfItem(board, item) : { sectionUid: null, sectionTitle: "" };
    return {
      uid: item.uid,
      cardUid: onBoard ? item.uid : null,
      sourceUid: targetUid || item.uid,
      onBoard,
      kind: item.kind || "note",
      color: item.color || null,
      title,
      cover,
      created,
      edited,
      sectionUid: sec.sectionUid,
      sectionTitle: sec.sectionTitle,
    };
  });

  cards.sort((a, b) => compareCards(a, b, sortKey, sortDir));
  return cards;
}
