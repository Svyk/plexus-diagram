// Aspect-ratio sizing and non-overlapping stacking for lone-image cards.
// Pure: no DOM, no host index imports.

import { DEFAULT_SIZES, classifyString } from "./schema.js";

// Detail-view chrome for a lone-image card (.pxd-item 1px border on all sides;
// .pxd-item__header hidden; .pxd-item__body has no padding).
export const IMAGE_CARD_CHROME_X = 2;
export const IMAGE_CARD_CHROME_Y = 2;
export const IMAGE_CARD_MIN_W = 120;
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

// Target { w, h } for a lone-image card of starting width `cardW` showing a picture of `picW` × `picH`.
// A picture narrower than `cardW` uses its own width (down to `minW`), unless `keepWidth` is true.
// When height would exceed `maxH`, narrow the card to keep the picture's aspect ratio down to `minW`
// (unless `keepWidth` is true); below `minW` the clamp and CSS `object-fit: contain` take over.
// Short pictures clamp to `minH`.
export function imageCardSize(picW, picH, cardW = DEFAULT_SIZES.card.w, {
  chromeX = IMAGE_CARD_CHROME_X,
  chromeY = IMAGE_CARD_CHROME_Y,
  minW = IMAGE_CARD_MIN_W,
  minH = IMAGE_CARD_MIN_H,
  maxH = IMAGE_CARD_MAX_H,
  keepWidth = false,
} = {}) {
  const pw = positiveNumber(picW);
  const ph = positiveNumber(picH);
  const cw = positiveNumber(cardW);
  if (pw === null || ph === null || cw === null) return null;
  const effW = keepWidth ? cw : Math.min(cw, Math.max(minW, Math.round(pw + chromeX)));
  const innerW = Math.max(1, effW - chromeX);
  const rawH = Math.round(innerW * (ph / pw) + chromeY);
  if (rawH > maxH) {
    if (keepWidth) return { w: effW, h: maxH };
    const innerH = Math.max(1, maxH - chromeY);
    const narrowW = Math.round(innerH * (pw / ph) + chromeX);
    return { w: Math.min(effW, Math.max(minW, narrowW)), h: maxH };
  }
  return { w: effW, h: Math.max(minH, rawH) };
}

// Target height for a lone-image card of width `cardW` showing a picture of `picW` × `picH`.
export function imageCardHeight(picW, picH, cardW = DEFAULT_SIZES.card.w, opts = {}) {
  return imageCardSize(picW, picH, cardW, opts)?.h ?? null;
}

// Compute an aspect-preserving { w, h } during a grip resize of an image card.
// `aspect` supplies the picture's inner width/height ratio and card chrome insets.
export function resizeImageRect(r0, part, wdx, wdy, aspect, {
  minW = IMAGE_CARD_MIN_W,
  minH = IMAGE_CARD_MIN_H,
} = {}) {
  const ratio = positiveNumber(aspect?.ratio);
  const chromeX = Number.isFinite(Number(aspect?.chromeX)) ? Number(aspect.chromeX) : IMAGE_CARD_CHROME_X;
  const chromeY = Number.isFinite(Number(aspect?.chromeY)) ? Number(aspect.chromeY) : IMAGE_CARD_CHROME_Y;
  if (!r0 || ratio === null) {
    return {
      w: part === "corner" || part === "right" ? Math.max(minW, r0.w + wdx) : r0.w,
      h: part === "corner" || part === "bottom" ? Math.max(minH, r0.h + wdy) : r0.h,
    };
  }
  const minInnerW = Math.max(1, minW - chromeX);
  const minInnerH = Math.max(1, minH - chromeY);
  // Keep both edges above their minimums without jumping larger than r0 on extreme banners/strips.
  const floorW = Math.min(Math.max(minW, Math.round(minInnerH * ratio + chromeX)), Math.max(minW, r0.w));
  const floorH = Math.min(Math.max(minH, Math.round(minInnerW / ratio + chromeY)), Math.max(minH, r0.h));
  if (part === "corner") {
    // Project pointer displacement onto the line through the start corner (r0.w, r0.h) with the picture's slope (ratio, 1),
    // so the corner grip stays as close to the pointer as the locked slope allows without jumping at drag start.
    const t = (wdx * ratio + wdy) / (ratio * ratio + 1);
    const clampW = Math.min(minW, r0.w);
    const clampH = Math.min(minH, r0.h);
    const minT = Math.max((clampW - r0.w) / ratio, clampH - r0.h);
    const clampedT = Math.max(minT, t);
    const w = Math.max(clampW, Math.round(r0.w + clampedT * ratio));
    const h = Math.max(clampH, Math.round(r0.h + clampedT));
    return { w, h };
  }
  const driveByWidth = part === "right";
  if (driveByWidth) {
    const w = Math.max(floorW, Math.round(r0.w + wdx));
    const h = Math.max(minH, Math.round((w - chromeX) / ratio + chromeY));
    return { w, h };
  }
  const h = Math.max(floorH, Math.round(r0.h + wdy));
  const w = Math.max(minW, Math.round((h - chromeY) * ratio + chromeX));
  return { w, h };
}

// Snap an image card's { w, h } to the picture's exact aspect ratio (plus fixed chrome) on corner-resize release,
// trimming any leftover letterbox or pillarbox without expanding into empty space.
export function snapImageRect(rect, aspect, {
  minW = IMAGE_CARD_MIN_W,
  minH = IMAGE_CARD_MIN_H,
} = {}) {
  if (!rect) return null;
  const ratio = positiveNumber(aspect?.ratio);
  const chromeX = Number.isFinite(Number(aspect?.chromeX)) ? Number(aspect.chromeX) : IMAGE_CARD_CHROME_X;
  const chromeY = Number.isFinite(Number(aspect?.chromeY)) ? Number(aspect.chromeY) : IMAGE_CARD_CHROME_Y;
  if (ratio === null) return { w: rect.w, h: rect.h };
  const curW = Math.max(minW, Math.round(rect.w));
  const curH = Math.max(minH, Math.round(rect.h));
  const innerW = Math.max(1, curW - chromeX);
  const innerH = Math.max(1, curH - chromeY);
  if (innerW / innerH <= ratio) {
    return { w: curW, h: Math.max(minH, Math.round(innerW / ratio + chromeY)) };
  }
  return { w: Math.max(minW, Math.round(innerH * ratio + chromeX)), h: curH };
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
    const sized = pic && isLoneImageString(string, readBlock) ? imageCardSize(pic.w, pic.h, cardW) : null;
    if (sized !== null) {
      out.push({ string, x: baseX, y: curY, w: sized.w, h: sized.h });
      curY += sized.h + stepGap;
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
