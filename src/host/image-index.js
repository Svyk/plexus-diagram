// Background index of images for search inside them: a colour palette and, when the user opts in, the text in the picture.
// Records live in the store "image-index" of their own database "plexus-diagram-images", keyed by source key (graph image: its URL; PDF figure: imageKey).
// Nothing runs while the user types in the panel, and nothing runs at all until enqueue() is called.
// Record: { palette: [{hex, lab, weight}], text?, w, h, at, v } or { failed: true, stage, reason, at }.

import { colorPalette } from "../model/color.js";
import { isRoamUploadUrl } from "../model/library.js";
import { IMAGE_DB_VERSION, STORE_IMAGE_INDEX, openImageDb } from "./diagram-db.js";

export { isRoamUploadUrl };
export const IMAGE_INDEX_V = 2;
export const FAILED_STAGES = Object.freeze(["fetch", "decrypt", "decode", "palette"]);
export const RETRY_MS = 7 * 86400000;
export const TYPING_PAUSE_MS = 600;
export const MAX_FETCHES = 2;
export const OCR_MIN_W = 200;
export const OCR_MIN_H = 120;
export const OCR_SESSION_CAP = 40;
export const OCR_MAX_SIDE = 1280;
const SAMPLE = 64;
const REASON_MAX = 200;

function shortReason(error, fallback = "unknown error") {
  const raw = typeof error === "string" ? error : (error?.message || error?.name || String(error || ""));
  const clean = String(raw || fallback).replace(/\s+/g, " ").trim() || fallback;
  return clean.length > REASON_MAX ? clean.slice(0, REASON_MAX) : clean;
}

function stageError(stage, error, fallback) {
  return Object.assign(new Error(shortReason(error, fallback)), { stage });
}

// Build an index feed entry for a graph image. On encrypted graphs, Roam uploads decrypt through host.getFile.
export function imageFeedItem(item, { encrypted = false, getFile = null } = {}) {
  const url = String(item?.url || "");
  const key = item?.key || url;
  const path = localImagePath(url);
  if (encrypted && isRoamUploadUrl(url)) {
    const bytes = typeof getFile === "function" ? () => getFile(url) : () => null;
    return path ? { key, url, path, encrypted: true, bytes } : { key, url, encrypted: true, bytes };
  }
  return path ? { key, url, path } : { key, url };
}

// A picture this machine can hand to the helper. Web and blob urls are not local files.
export function localImagePath(url) {
  const raw = String(url || "").trim();
  if (raw.startsWith("file://")) {
    try { return decodeURIComponent(new URL(raw).pathname); } catch { return ""; }
  }
  if (raw.startsWith("/") && !raw.startsWith("//")) return raw;
  return "";
}

function makeCanvas(w, h) {
  if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(w, h);
  const canvas = globalThis.document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

// A 64x64 downscale of the picture: { rgba, w, h } with the original size.
export async function decodeSample(blob) {
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = makeCanvas(SAMPLE, SAMPLE);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0, SAMPLE, SAMPLE);
    return { rgba: ctx.getImageData(0, 0, SAMPLE, SAMPLE).data, w: bitmap.width, h: bitmap.height };
  } finally {
    try { bitmap.close?.(); } catch { /* gone */ }
  }
}

// The picture as RGB, longest side at most maxSide: { rgb, width, height, w, h } (w, h = original size).
export async function decodeRgb(blob, maxSide = OCR_MAX_SIDE) {
  const bitmap = await createImageBitmap(blob);
  try {
    const k = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * k));
    const height = Math.max(1, Math.round(bitmap.height * k));
    const canvas = makeCanvas(width, height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    const px = ctx.getImageData(0, 0, width, height).data;
    const rgb = new Uint8Array(width * height * 3);
    for (let i = 0, j = 0; i < px.length; i += 4, j += 3) { rgb[j] = px[i]; rgb[j + 1] = px[i + 1]; rgb[j + 2] = px[i + 2]; }
    return { rgb, width, height, w: bitmap.width, h: bitmap.height };
  } finally {
    try { bitmap.close?.(); } catch { /* gone */ }
  }
}

function requestResult(req) {
  return new Promise((resolve) => {
    try {
      req.onsuccess = () => resolve({ ok: true, result: req.result });
      req.onerror = (event) => {
        try { event?.preventDefault?.(); } catch { /* ignore */ }
        resolve({ ok: false, result: null });
      };
    } catch {
      resolve({ ok: false, result: null });
    }
  });
}

export function createImageIndex({
  indexedDB: factory = null,
  fetch: fetchImpl = globalThis.fetch?.bind(globalThis),
  decode = decodeSample,
  decodeFull = decodeRgb,
  palette: paletteImpl = colorPalette,
  ocr = null,
  helperText = null,
  settings = {},
  now = () => Date.now(),
  idle = (fn) => {
    if (typeof requestIdleCallback === "function") requestIdleCallback(() => fn(), { timeout: 500 });
    else setTimeout(fn, 16);
  },
  later = (fn, ms) => setTimeout(fn, ms),
  onProgress = null,
  ocrCap = OCR_SESSION_CAP,
} = {}) {
  const wantColors = () => (typeof settings.colors === "function" ? settings.colors() !== false : true);
  const wantText = () => (typeof settings.readText === "function" ? settings.readText() === true : false);
  const records = new Map();
  const colorQ = [];
  const ocrQ = [];
  const queued = new Set();
  let loaded = null;
  let dbPromise = null;
  let dead = !factory;
  let pausedUntil = 0;
  let pumpTimer = false;
  let activeColor = 0;
  let activeOcr = 0;
  let ocrDone = 0;
  let ocrBlocked = false;
  let disposed = false;

  const openDb = () => {
    if (dead) return Promise.resolve(null);
    if (!dbPromise) {
      dbPromise = openImageDb(factory).then((db) => {
        if (!db) dead = true;
        return db;
      });
    }
    return dbPromise;
  };

  async function withStore(mode, fn) {
    if (dead) return { ok: false };
    try {
      const db = await openDb();
      if (!db || typeof db.transaction !== "function") { dead = true; return { ok: false }; }
      const store = db.transaction(STORE_IMAGE_INDEX, mode).objectStore(STORE_IMAGE_INDEX);
      return await fn(store);
    } catch {
      dead = true;
      return { ok: false };
    }
  }

  // Reads the whole store once in one readonly transaction; later calls share the result.
  function load() {
    if (!loaded) {
      loaded = (async () => {
        await withStore("readonly", async (store) => {
          if (typeof store.getAll === "function" && typeof store.getAllKeys === "function") {
            const [keys, vals] = await Promise.all([
              requestResult(store.getAllKeys()),
              requestResult(store.getAll()),
            ]);
            if (keys?.ok && vals?.ok && Array.isArray(keys.result) && Array.isArray(vals.result)) {
              const n = Math.min(keys.result.length, vals.result.length);
              for (let i = 0; i < n; i += 1) {
                const key = keys.result[i];
                const val = vals.result[i];
                if (val && typeof val === "object" && !records.has(key)) records.set(key, val);
              }
              return { ok: true };
            }
          }
          if (typeof store.openCursor === "function") {
            return new Promise((resolve) => {
              try {
                const req = store.openCursor();
                req.onsuccess = () => {
                  const cursor = req.result;
                  if (!cursor) { resolve({ ok: true }); return; }
                  const val = cursor.value;
                  if (val && typeof val === "object" && !records.has(cursor.key)) records.set(cursor.key, val);
                  cursor.continue();
                };
                req.onerror = (event) => {
                  try { event?.preventDefault?.(); } catch { /* ignore */ }
                  resolve({ ok: false });
                };
              } catch {
                resolve({ ok: false });
              }
            });
          }
          if (typeof store.getAllKeys === "function" && typeof store.get === "function") {
            const keys = await requestResult(store.getAllKeys());
            if (keys?.ok && Array.isArray(keys.result)) {
              const gets = await Promise.all(keys.result.map((key) => requestResult(store.get(key))));
              for (let i = 0; i < keys.result.length; i += 1) {
                const val = gets[i]?.ok ? gets[i].result : null;
                if (val && typeof val === "object" && !records.has(keys.result[i])) records.set(keys.result[i], val);
              }
            }
            return { ok: true };
          }
          return { ok: false };
        });
        return records;
      })();
    }
    return loaded;
  }

  async function save(key, record) {
    records.set(key, record);
    await withStore("readwrite", (store) => requestResult(store.put(record, key)));
  }

  const paused = () => pausedUntil > now();
  const progress = () => { try { onProgress?.(status()); } catch { /* listener */ } };

  function status() {
    const helperQueued = ocrQ.some((item) => helperPath(item));
    const textRuns = helperQueued || (ocrQ.length > 0 && wantText() && !ocrBlocked && ocrDone < ocrCap);
    const colorRuns = colorQ.length > 0 && wantColors();
    let failed = 0;
    const failedByStage = {};
    for (const rec of records.values()) {
      if (!rec?.failed) continue;
      failed += 1;
      const stage = typeof rec.stage === "string" && rec.stage ? rec.stage : "unknown";
      failedByStage[stage] = (failedByStage[stage] || 0) + 1;
    }
    return {
      pending: colorQ.length + activeColor,
      textPending: ocrQ.length + activeOcr,
      indexed: records.size,
      failed,
      failedByStage,
      busy: activeColor + activeOcr > 0 || colorRuns || textRuns,
    };
  }

  function whenIdle() {
    return new Promise((resolve) => {
      const go = () => {
        if (disposed) { resolve(); return; }
        if (paused()) { later(go, pausedUntil - now() + 10); return; }
        idle(resolve);
      };
      go();
    });
  }

  async function loadBlob(item) {
    if (typeof item.bytes === "function") {
      let got;
      try {
        got = await item.bytes();
      } catch (err) {
        throw stageError(item.encrypted ? "decrypt" : "fetch", err, item.encrypted ? "decrypt failed" : "read failed");
      }
      if (got == null) {
        if (item.encrypted) throw stageError("decrypt", "file.get returned nothing", "decrypt failed");
        throw Object.assign(new Error("no bytes"), { skip: true });
      }
      if (typeof Blob === "function" && got instanceof Blob) return got;
      if (got instanceof ArrayBuffer || ArrayBuffer.isView(got) || typeof got === "string") return new Blob([got]);
      if (got && typeof got === "object" && (typeof got.arrayBuffer === "function" || typeof got.slice === "function" || typeof got.url === "string")) {
        return got;
      }
      return new Blob([got]);
    }
    if (typeof fetchImpl !== "function" || !item.url) throw stageError("fetch", "no source", "no source");
    let res;
    try {
      res = await fetchImpl(item.url, { mode: "cors" });
    } catch (err) {
      throw stageError("fetch", err, "fetch failed");
    }
    if (!res?.ok) throw stageError("fetch", `HTTP ${res?.status || "error"}`, "fetch failed");
    try {
      return await res.blob();
    } catch (err) {
      throw stageError("fetch", err, "blob read failed");
    }
  }

  async function colorJob(item) {
    activeColor += 1;
    try {
      await whenIdle();
      const blob = await loadBlob(item);
      await whenIdle();
      let sampled;
      try {
        sampled = await decode(blob);
      } catch (err) {
        throw stageError("decode", err, "decode failed");
      }
      await whenIdle();
      let palette;
      try {
        palette = paletteImpl(sampled.rgba);
        if (!Array.isArray(palette) || !palette.length) throw new Error("empty palette");
      } catch (err) {
        throw stageError("palette", err, "palette failed");
      }
      const old = records.get(item.key);
      const keep = old && !old.failed && old.text !== undefined ? { text: old.text } : {};
      await save(item.key, { ...keep, palette, w: sampled.w, h: sampled.h, at: now(), v: IMAGE_INDEX_V });
    } catch (error) {
      // Bytes not stored yet (a figure not extracted): try again next time instead of waiting a week.
      if (!error?.skip) {
        const stage = FAILED_STAGES.includes(error?.stage) ? error.stage : "decode";
        await save(item.key, { failed: true, stage, reason: shortReason(error), at: now() });
      }
    } finally {
      activeColor -= 1;
      queued.delete(item.key);
      progress();
      schedulePump(0);
    }
  }

  function helperPath(item) {
    return Boolean(item?.path) && typeof helperText === "function";
  }

  async function helperTextJob(item) {
    activeOcr += 1;
    try {
      await whenIdle();
      let text = "";
      try {
        const got = await helperText(item.path);
        text = typeof got === "string" ? got : "";
      } catch {
        text = "";
      }
      const old = records.get(item.key) || {};
      const next = { ...old, text, w: old.w, h: old.h, at: now(), v: IMAGE_INDEX_V };
      delete next.failed;
      await save(item.key, next);
    } finally {
      activeOcr -= 1;
      queued.delete(`t:${item.key}`);
      progress();
      schedulePump(0);
    }
  }

  async function ocrJob(item) {
    if (helperPath(item)) return helperTextJob(item);
    activeOcr += 1;
    let counted = false;
    try {
      await whenIdle();
      const blob = await loadBlob(item);
      await whenIdle();
      const full = await decodeFull(blob, OCR_MAX_SIDE);
      const old = records.get(item.key) || {};
      let text = "";
      if (full.w >= OCR_MIN_W && full.h >= OCR_MIN_H) {
        const got = await ocr.readImageText({ rgb: full.rgb, width: full.width, height: full.height });
        if (got === null) { ocrBlocked = true; return; }
        text = got;
        counted = true;
      }
      await save(item.key, { ...old, text, w: old.w || full.w, h: old.h || full.h, at: now(), v: IMAGE_INDEX_V });
    } catch (error) {
      const old = records.get(item.key) || {};
      if (!old.failed && !error?.skip) await save(item.key, { ...old, text: "", at: now(), v: IMAGE_INDEX_V });
    } finally {
      if (counted) ocrDone += 1;
      activeOcr -= 1;
      queued.delete(`t:${item.key}`);
      progress();
      schedulePump(0);
    }
  }

  function pump() {
    pumpTimer = false;
    if (disposed) return;
    if (paused()) { schedulePump(pausedUntil - now() + 10); return; }
    while (activeColor < MAX_FETCHES && colorQ.length && wantColors()) void colorJob(colorQ.shift());
    // Text comes after colour and one at a time, only with models already on this device.
    const nextText = ocrQ[0];
    const helperNext = helperPath(nextText);
    if (!activeColor && !colorQ.length && !activeOcr && nextText && (helperNext || (wantText() && !ocrBlocked && ocrDone < ocrCap))) {
      void ocrJob(ocrQ.shift());
    }
  }

  function schedulePump(ms = 0) {
    if (pumpTimer || disposed) return;
    pumpTimer = true;
    later(pump, Math.max(0, ms));
  }

  // Panel typing. Indexing waits until the user has been idle for TYPING_PAUSE_MS.
  function pause(ms = TYPING_PAUSE_MS) {
    pausedUntil = now() + ms;
  }

  // items: [{ key, url? , bytes?: () => Promise<Uint8Array> }]. Skips what is already indexed.
  async function enqueue(items) {
    await load();
    ocrBlocked = false;
    const t = now();
    for (const item of Array.isArray(items) ? items : []) {
      if (!item?.key || (!item.url && typeof item.bytes !== "function")) continue;
      const rec = records.get(item.key);
      const fresh = rec && !rec.failed && rec.v === IMAGE_INDEX_V && rec.palette;
      // Version-1 failed records had no stage: retry them once straight away.
      if (rec?.failed && rec.stage && t - (rec.at || 0) < RETRY_MS) continue;
      if (!fresh) {
        if (wantColors() && !queued.has(item.key)) { queued.add(item.key); colorQ.push(item); }
      }
      const needText = (!rec || rec.text === undefined) && !(rec?.failed);
      const viaHelper = helperPath(item);
      if (needText && (viaHelper || (ocr && wantText())) && !queued.has(`t:${item.key}`)) {
        const small = !viaHelper && rec && rec.w && rec.h && (rec.w < OCR_MIN_W || rec.h < OCR_MIN_H);
        if (!small) { queued.add(`t:${item.key}`); ocrQ.push(item); }
      }
    }
    progress();
    schedulePump(0);
    return status();
  }

  function dispose() {
    disposed = true;
    colorQ.length = 0;
    ocrQ.length = 0;
    const opened = dbPromise;
    dbPromise = null;
    dead = true;
    if (opened) opened.then((db) => { try { db?.close?.(); } catch { /* gone */ } }, () => {});
  }

  return { load, enqueue, pause, status, records, dispose, version: IMAGE_DB_VERSION };
}
