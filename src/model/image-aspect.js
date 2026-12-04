// Aspect-ratio sizing and non-overlapping stacking for lone-image cards.
// Pure: no DOM, no host index imports.

import { DEFAULT_SIZES, classifyString } from "./schema.js";

// Detail-view chrome for an image card (.pxd-item 1px border on all sides;
// .pxd-item__header hidden; .pxd-item__body padding 10px top/bottom, 12px left/right).
export const IMAGE_CARD_CHROME_X = 26;
export const IMAGE_CARD_CHROME_Y = 22;
export const IMAGE_CARD_MIN_H = 96;
export const IMAGE_CARD_MAX_H = 520;
export const IMAGE_STACK_GAP = 24;

function positiveNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// Extract positive picture dimensions { w, h } from a row, card, bitmap, <img>, or parsed figure bbox.
export function pictureSizeOf(source) {
  if (!source || typeof source !== "object") return null;
  const pairs = [
    [source.w, source.h],
    [source.width, source.height],
    [source.naturalWidth, source.naturalHeight],
    [source.picture?.w, source.picture?.h],
    [source.picture?.width, source.picture?.height],
    [source.image?.w, source.image?.h],
    [source.image?.width, source.image?.height],
    [source.size?.w, source.size?.h],
  ];
  for (const [rw, rh] of pairs) {
    const w = positiveNumber(rw);
    const h = positiveNumber(rh);
    if (w !== null && h !== null) return { w, h };
  }
  const box = source.bbox;
  if (Array.isArray(box) && box.length >= 4) {
    const bw = positiveNumber(Number(box[2]) - Number(box[0]));
    const bh = positiveNumber(Number(box[3]) - Number(box[1]));
    if (bw !== null && bh !== null) return { w: bw, h: bh };
  }
  return null;
}

// Target height for a lone-image card of width `cardW` showing a picture of `picW` × `picH`.
// Clamped to [96, 520]; outside the clamp, CSS `object-fit: contain` keeps the picture inside the box.
export function imageCardHeight(picW, picH, cardW = DEFAULT_SIZES.card.w, {
  chromeX = IMAGE_CARD_CHROME_X,
  chromeY = IMAGE_CARD_CHROME_Y,
  minH = IMAGE_CARD_MIN_H,
  maxH = IMAGE_CARD_MAX_H,
} = {}) {
  const pw = positiveNumber(picW);
  const ph = positiveNumber(picH);
  const cw = positiveNumber(cardW);
  if (pw === null || ph === null || cw === null) return null;
  const innerW = Math.max(1, cw - chromeX);
  const raw = Math.round(innerW * (ph / pw) + chromeY);
  return Math.min(maxH, Math.max(minH, raw));
}

// True when `string` is a lone image block (`![](url)`), or a bare `((uid))` ref whose target block is a lone image.
// Mixed text-and-image blocks and refs to non-image blocks return false.
export function isLoneImageString(string, readBlock = null) {
  const cls = classifyString(string);
  if (cls.kind === "image") return true;
  if (cls.kind === "block" && cls.refUid && typeof readBlock === "function") {
    let target = null;
    try { target = readBlock(cls.refUid); } catch { target = null; }
    return typeof target === "string" && classifyString(target).kind === "image";
  }
  return false;
}

// Accept either a plain string, a card/row object ({ string, w, h, ... }), or `(string, meta)`.
export function normalizeStackEntry(entry, meta = null) {
  if (typeof entry === "string") {
    return meta && typeof meta === "object" ? { ...meta, string: entry } : { string: entry };
  }
  if (entry && typeof entry === "object") {
    const base = meta && typeof meta === "object" ? { ...meta, ...entry } : { ...entry };
    return { ...base, string: String(base.string ?? "") };
  }
  return { string: "" };
}

// Stack cards vertically starting at (x, y), sizing lone-image cards with known picture dimensions
// and advancing each card's y by its own height plus `gap` so cards of different shapes never overlap.
export function stackCards(entries, {
  x = 0,
  y = 0,
  defaultW = DEFAULT_SIZES.card.w,
  defaultH = DEFAULT_SIZES.card.h,
  gap = IMAGE_STACK_GAP,
  readBlock = null,
} = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const cardW = positiveNumber(defaultW) ?? DEFAULT_SIZES.card.w;
  const cardH = positiveNumber(defaultH) ?? DEFAULT_SIZES.card.h;
  const stepGap = Number.isFinite(Number(gap)) ? Number(gap) : IMAGE_STACK_GAP;
  let curY = Number.isFinite(Number(y)) ? Number(y) : 0;
  const baseX = Number.isFinite(Number(x)) ? Number(x) : 0;
  const out = [];
  for (const raw of list) {
    const entry = normalizeStackEntry(raw);
    const string = entry.string;
    const pic = pictureSizeOf(entry);
    const imgH = pic && isLoneImageString(string, readBlock) ? imageCardHeight(pic.w, pic.h, cardW) : null;
    if (imgH !== null) {
      out.push({ string, x: baseX, y: curY, w: cardW, h: imgH });
      curY += imgH + stepGap;
    } else {
      out.push({ string, x: baseX, y: curY });
      curY += cardH + stepGap;
    }
  }
  return out;
}

// Read a Blob/File's pixel dimensions via createImageBitmap (injectable for tests). Never throws.
export async function readBitmapSize(file, createBitmap = null) {
  const fn = typeof createBitmap === "function"
    ? createBitmap
    : (typeof globalThis.createImageBitmap === "function" ? globalThis.createImageBitmap : null);
  if (typeof fn !== "function" || !file) return null;
  let bitmap = null;
  try {
    bitmap = await fn(file);
    const w = positiveNumber(bitmap?.width);
    const h = positiveNumber(bitmap?.height);
    return w !== null && h !== null ? { w, h } : null;
  } catch {
    return null;
  } finally {
    try { bitmap?.close?.(); } catch { /* already closed */ }
  }
}
