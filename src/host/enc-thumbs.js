// In-memory LRU cache of thumbnails for encrypted (.enc) uploads, shared across board views and panels
// for the life of the page session and cleared when the extension unloads. Nothing readable is written to disk.

export const ENC_THUMB_MAX_SIDE = 160;
export const ENC_THUMB_QUALITY = 0.8;
export const ENC_THUMB_MAX_COUNT = 600;
export const ENC_THUMB_MAX_BYTES = 16 * 1024 * 1024;

function defaultCreateCanvas(w, h) {
  if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(w, h);
  const canvas = globalThis.document?.createElement?.("canvas");
  if (!canvas) return null;
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

function defaultCreateBitmap(source) {
  if (typeof globalThis.createImageBitmap !== "function") return Promise.resolve(null);
  return globalThis.createImageBitmap(source);
}

async function encodeCanvas(canvas, type, quality) {
  if (typeof canvas.convertToBlob === "function") {
    try {
      const blob = await canvas.convertToBlob({ type, quality });
      return blob || null;
    } catch {
      return null;
    }
  }
  if (typeof canvas.toBlob === "function") {
    return new Promise((resolve) => {
      try {
        canvas.toBlob((blob) => resolve(blob || null), type, quality);
      } catch {
        resolve(null);
      }
    });
  }
  return null;
}

export async function makeEncThumb(source, {
  maxSide = ENC_THUMB_MAX_SIDE,
  quality = ENC_THUMB_QUALITY,
  createBitmap = defaultCreateBitmap,
  createCanvas = defaultCreateCanvas,
} = {}) {
  if (!source || typeof createBitmap !== "function" || typeof createCanvas !== "function") return null;
  let bitmap = null;
  try {
    bitmap = await createBitmap(source);
  } catch {
    return null;
  }
  if (!bitmap || !(bitmap.width > 0) || !(bitmap.height > 0)) {
    try { bitmap?.close?.(); } catch { /* gone */ }
    return null;
  }
  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    const scale = Math.min(1, maxSide / longest);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = createCanvas(width, height);
    if (!canvas) return null;
    const ctx = canvas.getContext?.("2d");
    if (!ctx || typeof ctx.drawImage !== "function") return null;
    if (typeof ctx.fillRect === "function") {
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    const webp = await encodeCanvas(canvas, "image/webp", quality);
    if (webp && webp.type === "image/webp") return webp;
    const jpeg = await encodeCanvas(canvas, "image/jpeg", quality);
    if (jpeg) return jpeg;
    return webp || null;
  } catch {
    return null;
  } finally {
    try { bitmap.close?.(); } catch { /* gone */ }
  }
}

function blobBytes(blob) {
  const n = Number(blob?.size);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export function createEncThumbCache({
  maxCount = ENC_THUMB_MAX_COUNT,
  maxBytes = ENC_THUMB_MAX_BYTES,
  maxSide = ENC_THUMB_MAX_SIDE,
  quality = ENC_THUMB_QUALITY,
  createBitmap = defaultCreateBitmap,
  createCanvas = defaultCreateCanvas,
  now = () => Date.now(),
} = {}) {
  const entries = new Map();
  let totalBytes = 0;
  let gen = 0;
  let closed = false;

  const evict = () => {
    while (entries.size > maxCount || totalBytes > maxBytes) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) break;
      const old = entries.get(oldestKey);
      entries.delete(oldestKey);
      totalBytes -= old.bytes;
    }
  };

  function get(key) {
    if (!key) return null;
    const entry = entries.get(key);
    if (!entry) return null;
    entries.delete(key);
    entry.at = now();
    entries.set(key, entry);
    return entry.blob;
  }

  function has(key) {
    return Boolean(key) && entries.has(key);
  }

  function set(key, blob) {
    if (closed || !key || !blob) return null;
    const bytes = blobBytes(blob);
    const prev = entries.get(key);
    if (prev) {
      entries.delete(key);
      totalBytes -= prev.bytes;
    }
    if (bytes > maxBytes || maxCount < 1) return null;
    entries.set(key, { blob, bytes, at: now() });
    totalBytes += bytes;
    evict();
    return entries.has(key) ? blob : null;
  }

  function make(source) {
    return makeEncThumb(source, { maxSide, quality, createBitmap, createCanvas });
  }

  async function putFromSource(key, source) {
    if (closed || !key || !source) return null;
    const existing = get(key);
    if (existing) return existing;
    const myGen = gen;
    const blob = await make(source);
    if (!blob || closed || gen !== myGen) return null;
    return set(key, blob);
  }

  function del(key) {
    const prev = entries.get(key);
    if (!prev) return false;
    entries.delete(key);
    totalBytes -= prev.bytes;
    return true;
  }

  function clear() {
    gen += 1;
    entries.clear();
    totalBytes = 0;
  }

  function close() {
    closed = true;
    clear();
  }

  function stats() {
    return { count: entries.size, bytes: totalBytes, maxCount, maxBytes };
  }

  return { get, has, set, make, putFromSource, delete: del, clear, close, stats };
}

let shared = null;

export function sharedEncThumbs() {
  if (!shared) shared = createEncThumbCache();
  return shared;
}

export function clearSharedEncThumbs() {
  if (!shared) return;
  const old = shared;
  shared = null;
  old.close();
}
