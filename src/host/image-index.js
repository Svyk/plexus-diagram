// Background index of images for search inside them: a colour palette and, when the user opts in, the text in the picture.
// Records live in the store "image-index" of their own database "plexus-diagram-images", keyed by source key (graph image: its URL; PDF figure: imageKey).
// Nothing runs while the user types in the panel, and nothing runs at all until enqueue() is called.
// Record: { palette: [{hex, lab, weight}], text?, w, h, at, v } or { failed: true, stage, reason, at }.
// For encrypted (.enc) pictures, text stays in memory only and is left out of the stored record.

import { colorPalette } from "../model/color.js";
import { isEncryptedUploadUrl, localImagePath } from "../model/library.js";
import { IMAGE_DB_VERSION, STORE_IMAGE_INDEX, openImageDb } from "./diagram-db.js";
import { sharedEncThumbs } from "./enc-thumbs.js";

export { isEncryptedUploadUrl, localImagePath };
export const IMAGE_INDEX_V = 2;
export const FAILED_STAGES = Object.freeze(["blocked", "dead", "http", "fetch", "decrypt", "decode", "palette"]);
export const RETRY_MS = 7 * 86400000;
export const DEAD_RETRY_MS = 30 * 86400000;
export const IMAGE_PROBE_TIMEOUT_MS = 5000;
export const TYPING_PAUSE_MS = 600;
export const MAX_FETCHES = 2;
export const MAX_VECTOR_BLOBS = 4;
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

function stageError(stage, error, fallback, extra) {
  return Object.assign(new Error(shortReason(error, fallback)), { stage }, extra);
}

// Only external http(s) URLs may be fetched through Roam's CORS proxy: never Roam uploads, .enc files, local paths, or data/blob URLs.
export function isProxyableUrl(url) {
  const raw = String(url ?? "").trim();
  if (!raw) return false;
  let u;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  if (host === "firebasestorage.googleapis.com" || host.endsWith(".firebasestorage.googleapis.com")) return false;
  if (isEncryptedUploadUrl(raw)) return false;
  return true;
}

// Build an index feed entry for a graph image. On encrypted graphs, only .enc uploads decrypt through host.getFile.
// When the graph is encrypted and the host has no getFile, .enc pictures are skipped (returns null) without writing a failed record.
export function imageFeedItem(item, { encrypted = false, getFile = null } = {}) {
  const url = String(item?.url || "");
  const key = item?.key || url;
  const path = localImagePath(url);
  if (encrypted && isEncryptedUploadUrl(url)) {
    if (typeof getFile !== "function") return null;
    const bytes = () => getFile(url);
    return path ? { key, url, path, encrypted: true, bytes } : { key, url, encrypted: true, bytes };
  }
  return path ? { key, url, path } : { key, url };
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

function stripEncryptedText(key, record, encrypted) {
  if (!record || record.text === undefined) return record;
  if (!encrypted && !isEncryptedUploadUrl(key)) return record;
  const { text: _drop, ...stored } = record;
  return stored;
}

function retryWaitMs(rec) {
  if (rec?.stage === "dead" || rec?.stage === "http") return DEAD_RETRY_MS;
  return RETRY_MS;
}

function isEngineStartError(error, clip, readyBefore) {
  if (!error || error.name === "AbortError") return false;
  if (error.clipStage === "start" || error.fatal === true) return true;
  if (typeof clip?.backends === "function") {
    try {
      const b = clip.backends();
      if (b && b.vision == null) return true;
    } catch { /* ignore */ }
  }
  if (!readyBefore && /fetch|download|sha256|hash|mismatch|webassembly|wasm|worker|network|offline|unavailable|init|ort|model|session/i.test(String(error.message || ""))) {
    return true;
  }
  return false;
}

export function createImageIndex({
  indexedDB: factory = null,
  fetch: fetchImpl = globalThis.fetch?.bind(globalThis),
  Image: ImageImpl = globalThis.Image,
  probeTimeoutMs = IMAGE_PROBE_TIMEOUT_MS,
  proxyUrl = null,
  thumbs = sharedEncThumbs(),
  decode = decodeSample,
  decodeFull = decodeRgb,
  palette: paletteImpl = colorPalette,
  ocr = null,
  helperText = null,
  vectors = null,
  clip = null,
  settings = {},
  now = () => Date.now(),
  idle = (fn) => {
    if (typeof requestIdleCallback === "function") requestIdleCallback(() => fn(), { timeout: 500 });
    else setTimeout(fn, 16);
  },
  later = (fn, ms) => setTimeout(fn, ms),
  online = () => globalThis.navigator?.onLine !== false,
  onProgress = null,
  ocrCap = OCR_SESSION_CAP,
} = {}) {
  const wantColors = () => (typeof settings.colors === "function" ? settings.colors() !== false : true);
  const wantText = () => (typeof settings.readText === "function" ? settings.readText() === true : false);
  const wantProxy = () => (typeof settings.proxyRead === "function" ? settings.proxyRead() === true : false);
  const wantVectors = () => (typeof settings.vectors === "function" ? settings.vectors() === true : false);
  let usedVectors = typeof vectors === "function" ? null : vectors;
  let usedClip = typeof clip === "function" ? null : clip;
  const getVectors = () => {
    if (!usedVectors && typeof vectors === "function") usedVectors = vectors();
    return usedVectors;
  };
  const getClip = () => {
    if (!usedClip && typeof clip === "function") usedClip = clip();
    return usedClip;
  };
  const records = new Map();
  const seenBlocked = new Map();
  const seenItems = new Map();
  const colorQ = [];
  const ocrQ = [];
  const vecQ = [];
  const vecReadyQ = [];
  const queued = new Set();
  const vectorSkipped = new Set();
  let failedCount = 0;
  const failedStages = Object.create(null);
  let loaded = null;
  let dbPromise = null;
  let dead = !factory;
  let pausedUntil = 0;
  let pumpTimer = false;
  let activeColor = 0;
  let activeOcr = 0;
  let activeVecRead = 0;
  let activeVector = 0;
  let vectorFailedCount = 0;
  let vectorUnavailable = "";
  let vectorDownload = null;
  let vectorEngineReady = false;
  let vectorGen = 0;
  let ocrDone = 0;
  let ocrBlocked = false;
  let disposed = false;

  const stageKey = (rec) => (typeof rec?.stage === "string" && rec.stage ? rec.stage : "unknown");

  function noteRecord(key, next) {
    const prev = records.get(key);
    if (prev?.failed) {
      failedCount = Math.max(0, failedCount - 1);
      const s = stageKey(prev);
      const left = (failedStages[s] || 0) - 1;
      if (left > 0) failedStages[s] = left;
      else delete failedStages[s];
    }
    if (next == null) {
      records.delete(key);
      seenBlocked.delete(key);
      return;
    }
    records.set(key, next);
    if (next.failed) {
      failedCount += 1;
      const s = stageKey(next);
      failedStages[s] = (failedStages[s] || 0) + 1;
    } else {
      seenBlocked.delete(key);
    }
  }

  function readProxyUrl() {
    try {
      const raw = typeof proxyUrl === "function" ? proxyUrl() : proxyUrl;
      const clean = typeof raw === "string" ? raw.trim().replace(/\/+$/, "") : "";
      if (!clean) return "";
      const u = new URL(clean);
      return u.protocol === "http:" || u.protocol === "https:" ? clean : "";
    } catch {
      return "";
    }
  }

  function canProxyUrl(url) {
    return wantProxy() && Boolean(readProxyUrl()) && isProxyableUrl(url);
  }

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
                if (val && typeof val === "object" && !records.has(key)) noteRecord(key, val);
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
                  if (val && typeof val === "object" && !records.has(cursor.key)) noteRecord(cursor.key, val);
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
                if (val && typeof val === "object" && !records.has(keys.result[i])) noteRecord(keys.result[i], val);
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

  async function save(key, record, { encrypted = false } = {}) {
    noteRecord(key, record);
    const stored = stripEncryptedText(key, record, encrypted);
    await withStore("readwrite", (store) => requestResult(store.put(stored, key)));
  }

  async function remove(key) {
    if (!key) return false;
    const had = records.has(key);
    noteRecord(key, null);
    seenItems.delete(key);
    vectorSkipped.delete(key);
    try { thumbs?.delete?.(key); } catch { /* ignore */ }
    if (usedVectors) {
      try { await usedVectors.delete?.(key); } catch { /* ignore */ }
    }
    await withStore("readwrite", (store) => requestResult(store.delete(key)));
    progress();
    return had;
  }

  const paused = () => pausedUntil > now();
  const progress = () => { try { onProgress?.(status()); } catch { /* listener */ } };
  const vectorBlobsHeld = () => vecReadyQ.length + activeVecRead + activeVector;

  function clearVectorQueues() {
    for (const item of vecQ) queued.delete(`v:${item.key}`);
    for (const entry of vecReadyQ) queued.delete(`v:${entry.item.key}`);
    vecQ.length = 0;
    vecReadyQ.length = 0;
  }

  function status() {
    const helperQueued = ocrQ.some((item) => helperPath(item));
    const textRuns = helperQueued || (ocrQ.length > 0 && wantText() && !ocrBlocked && ocrDone < ocrCap);
    const colorRuns = colorQ.length > 0 && wantColors();
    const vectorPending = wantVectors() && !vectorUnavailable
      ? (vecQ.length + vecReadyQ.length + activeVecRead + activeVector)
      : 0;
    const vectorRuns = wantVectors() && !vectorUnavailable && (vecQ.length > 0 || vecReadyQ.length > 0);
    return {
      pending: colorQ.length + activeColor,
      vectorPending,
      vectorIndexed: usedVectors ? usedVectors.count() : 0,
      vectorFailed: vectorFailedCount,
      vectorUnavailable,
      vectorDownload: vectorDownload ? { ...vectorDownload } : null,
      textPending: ocrQ.length + activeOcr,
      indexed: records.size,
      failed: failedCount,
      failedByStage: { ...failedStages },
      busy: activeColor + activeOcr + activeVecRead + activeVector > 0 || colorRuns || textRuns || vectorRuns,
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

  function probeImageAlive(url) {
    if (typeof ImageImpl !== "function" || !url) return Promise.resolve(false);
    return new Promise((resolve) => {
      let settled = false;
      let img = null;
      let timer = null;
      const finish = (alive) => {
        if (settled) return;
        settled = true;
        if (timer != null) { try { clearTimeout(timer); } catch { /* ignore */ } timer = null; }
        if (img) {
          try { img.onload = null; img.onerror = null; img.src = ""; } catch { /* ignore */ }
        }
        resolve(alive);
      };
      try {
        img = new ImageImpl();
        img.onload = () => finish(true);
        img.onerror = () => finish(false);
        if (probeTimeoutMs > 0) {
          timer = setTimeout(() => finish(false), probeTimeoutMs);
          try { timer?.unref?.(); } catch { /* browser timer id */ }
        }
        img.src = url;
      } catch {
        finish(false);
      }
    });
  }

  async function fetchViaProxy(url) {
    const proxy = readProxyUrl();
    if (!proxy) return { ok: false, err: new Error("no proxy") };
    let res;
    try {
      res = await fetchImpl(`${proxy}/${url}`, { mode: "cors" });
    } catch (err) {
      return { ok: false, err };
    }
    // A refusal by the proxy says nothing about the picture: the probe decides between blocked and dead.
    if (!res?.ok) return { ok: false, err: new Error(`proxy HTTP ${res?.status || "error"}`) };
    try {
      return { ok: true, blob: await res.blob() };
    } catch (err) {
      throw stageError("fetch", err, "blob read failed");
    }
  }

  // Why a read that never reached the picture failed. Offline is no verdict: skip, so the next pass tries again.
  async function unreachable(url, err, extra) {
    const offline = () => Object.assign(new Error("offline"), { skip: true });
    if (!online()) return offline();
    const alive = await probeImageAlive(url);
    if (alive) return stageError("blocked", err, "blocked by host", extra);
    if (!online()) return offline();
    return stageError("dead", err, "link no longer works");
  }

  async function loadBlob(item) {
    if (item.encrypted && typeof item.bytes !== "function") {
      throw Object.assign(new Error("no getFile"), { skip: true });
    }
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
      if ((typeof Blob === "function" && got instanceof Blob) || (typeof File === "function" && got instanceof File)) return got;
      if (got instanceof ArrayBuffer || ArrayBuffer.isView(got)) return new Blob([got]);
      if (got && typeof got === "object" && typeof got.arrayBuffer === "function") return got;
      throw stageError(item.encrypted ? "decrypt" : "fetch", "invalid image bytes", item.encrypted ? "decrypt failed" : "read failed");
    }
    if (typeof fetchImpl !== "function" || !item.url) throw stageError("fetch", "no source", "no source");

    const prev = records.get(item.key);
    if (prev?.failed && prev.stage === "blocked" && canProxyUrl(item.url)) {
      const proxied = await fetchViaProxy(item.url);
      if (proxied.ok) return proxied.blob;
      throw await unreachable(item.url, proxied.err, { proxied: true });
    }

    let res;
    let directErr = null;
    try {
      res = await fetchImpl(item.url, { mode: "cors" });
    } catch (err) {
      directErr = err;
    }
    if (directErr !== null) {
      if (canProxyUrl(item.url)) {
        const proxied = await fetchViaProxy(item.url);
        if (proxied.ok) return proxied.blob;
        throw await unreachable(item.url, proxied.err, { proxied: true });
      }
      throw await unreachable(item.url, directErr);
    }
    if (!res?.ok) throw stageError("http", `HTTP ${res?.status || "error"}`, "http error");
    try {
      return await res.blob();
    } catch (err) {
      throw stageError("fetch", err, "blob read failed");
    }
  }

  async function cacheEncryptedThumb(item, blob) {
    if (!item?.encrypted || typeof item.bytes !== "function" || !thumbs || !blob) return;
    if (thumbs.has?.(item.key)) return;
    try {
      await thumbs.putFromSource(item.key, blob);
    } catch { /* thumbnail failure must not fail indexing */ }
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
      await cacheEncryptedThumb(item, blob);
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
      await save(item.key, { ...keep, palette, w: sampled.w, h: sampled.h, at: now(), v: IMAGE_INDEX_V }, { encrypted: item.encrypted });
      if (!disposed && wantVectors() && !vectorUnavailable && !vectorSkipped.has(item.key)) {
        const store = getVectors();
        if (store && !store.has(item.key) && !queued.has(`v:${item.key}`)) {
          queued.add(`v:${item.key}`);
          vecReadyQ.push({ item, blob });
        }
      }
    } catch (error) {
      // Bytes not stored yet (a figure not extracted) or missing getFile: try again next time instead of waiting a week.
      if (!error?.skip) {
        const stage = FAILED_STAGES.includes(error?.stage) ? error.stage : "decode";
        if (stage === "blocked") seenBlocked.set(item.key, item);
        const failed = { failed: true, stage, reason: shortReason(error), at: now() };
        if (error?.proxied) failed.proxied = true;
        await save(item.key, failed, { encrypted: item.encrypted });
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
      delete next.stage;
      delete next.reason;
      delete next.proxied;
      await save(item.key, next, { encrypted: item.encrypted });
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
      await cacheEncryptedThumb(item, blob);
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
      await save(item.key, { ...old, text, w: old.w || full.w, h: old.h || full.h, at: now(), v: IMAGE_INDEX_V }, { encrypted: item.encrypted });
    } catch (error) {
      const old = records.get(item.key) || {};
      if (!old.failed && !error?.skip) await save(item.key, { ...old, text: "", at: now(), v: IMAGE_INDEX_V }, { encrypted: item.encrypted });
    } finally {
      if (counted) ocrDone += 1;
      activeOcr -= 1;
      queued.delete(`t:${item.key}`);
      progress();
      schedulePump(0);
    }
  }

  async function vecReadJob(item) {
    activeVecRead += 1;
    let handed = false;
    const gen = vectorGen;
    try {
      await whenIdle();
      if (disposed || gen !== vectorGen || !wantVectors() || vectorUnavailable) return;
      const blob = await loadBlob(item);
      await cacheEncryptedThumb(item, blob);
      if (disposed || gen !== vectorGen || !wantVectors() || vectorUnavailable) return;
      vecReadyQ.push({ item, blob });
      handed = true;
    } catch (error) {
      if (disposed || gen !== vectorGen || !wantVectors()) return;
      if (!error?.skip) {
        vectorSkipped.add(item.key);
        vectorFailedCount += 1;
      }
    } finally {
      activeVecRead -= 1;
      if (!handed) queued.delete(`v:${item.key}`);
      progress();
      schedulePump(0);
    }
  }

  async function vectorJob(entry) {
    const { item, blob } = entry;
    activeVector += 1;
    const gen = vectorGen;
    try {
      await whenIdle();
      if (disposed || gen !== vectorGen || !wantVectors() || vectorUnavailable) return;
      const engine = getClip();
      const store = getVectors();
      if (!engine || !store) return;
      const vec = await engine.embedImage(blob, {
        onProgress: (ev) => {
          if (disposed || gen !== vectorGen || !wantVectors()) return;
          if (ev && ev.total > 0) {
            vectorDownload = { phase: ev.phase || "vision", loaded: ev.loaded, total: ev.total };
            progress();
          }
        },
      });
      vectorDownload = null;
      vectorEngineReady = true;
      if (disposed || gen !== vectorGen || !wantVectors()) return;
      await store.put(item.key, vec);
    } catch (error) {
      vectorDownload = null;
      if (disposed || gen !== vectorGen || !wantVectors() || error?.name === "AbortError") {
        // Cancelled or setting turned off: keep record untouched.
      } else if (isEngineStartError(error, usedClip, vectorEngineReady)) {
        vectorUnavailable = shortReason(error, "could not start picture model");
        clearVectorQueues();
      } else {
        vectorSkipped.add(item.key);
        vectorFailedCount += 1;
      }
    } finally {
      activeVector -= 1;
      queued.delete(`v:${item.key}`);
      progress();
      schedulePump(0);
    }
  }

  function needsVectorFor(item) {
    if (!item || !wantVectors() || vectorUnavailable || vectorSkipped.has(item.key)) return false;
    const store = getVectors();
    return Boolean(store && !store.has(item.key) && !queued.has(`v:${item.key}`));
  }

  function pump() {
    pumpTimer = false;
    if (disposed) return;
    if (paused()) { schedulePump(pausedUntil - now() + 10); return; }
    while (activeColor < MAX_FETCHES && colorQ.length && wantColors()) {
      if (needsVectorFor(colorQ[0]) && activeColor + vectorBlobsHeld() >= MAX_VECTOR_BLOBS) break;
      void colorJob(colorQ.shift());
    }
    // Text comes after colour and one at a time, only with models already on this device.
    const nextText = ocrQ[0];
    const helperNext = helperPath(nextText);
    if (!activeColor && !colorQ.length && !activeOcr && nextText && (helperNext || (wantText() && !ocrBlocked && ocrDone < ocrCap))) {
      void ocrJob(ocrQ.shift());
    }
    // Vector embeddings run one at a time after the palette queue empties (or when the 4-blob buffer is full).
    if (wantVectors() && !vectorUnavailable && !activeVector && vecReadyQ.length > 0
      && ((!activeColor && !colorQ.length) || vectorBlobsHeld() >= MAX_VECTOR_BLOBS)) {
      void vectorJob(vecReadyQ.shift());
    }
    // Already-paletted pictures waiting for vectors read ahead at most MAX_VECTOR_BLOBS total blobs.
    if (!activeColor && !colorQ.length && wantVectors() && !vectorUnavailable) {
      while (activeVecRead < MAX_FETCHES && vecQ.length > 0 && vectorBlobsHeld() < MAX_VECTOR_BLOBS) {
        void vecReadJob(vecQ.shift());
      }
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

  // items: [{ key, url? , bytes?: () => Promise<Blob|ArrayBuffer|ArrayBufferView> }]. Skips what is already indexed.
  async function enqueue(items) {
    await load();
    ocrBlocked = false;
    const vectorsOn = wantVectors() && !vectorUnavailable;
    let vecStore = null;
    if (vectorsOn) {
      vecStore = getVectors();
      if (vecStore) await vecStore.load();
    }
    const t = now();
    for (const item of Array.isArray(items) ? items : []) {
      if (!item?.key || (!item.url && typeof item.bytes !== "function")) continue;
      if (item.encrypted && typeof item.bytes !== "function") continue;
      seenItems.set(item.key, item);
      const rec = records.get(item.key);
      const fresh = rec && !rec.failed && rec.v === IMAGE_INDEX_V && rec.palette;
      // Version-1 failed records had no stage: retry them once straight away.
      // Blocked records retry at once when Roam's proxy setting turns on (and a proxy URL is available).
      if (rec?.failed && rec.stage) {
        const retryForProxy = rec.stage === "blocked" && !rec.proxied && canProxyUrl(item.url);
        if (!retryForProxy && t - (rec.at || 0) < retryWaitMs(rec)) continue;
      }
      let queuedColor = false;
      if (!fresh) {
        if (wantColors() && !queued.has(item.key)) {
          queued.add(item.key);
          colorQ.push(item);
          queuedColor = true;
        }
      }
      if (vectorsOn && vecStore && !queuedColor && !queued.has(item.key) && !(rec?.failed)
        && !vectorSkipped.has(item.key) && !vecStore.has(item.key) && !queued.has(`v:${item.key}`)) {
        queued.add(`v:${item.key}`);
        vecQ.push(item);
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

  function cancelVectors() {
    vectorGen += 1;
    clearVectorQueues();
    vectorDownload = null;
    try { usedClip?.cancel?.(); } catch { /* ignore */ }
    progress();
    schedulePump(0);
    return status();
  }

  async function resumeVectors() {
    if (!wantVectors() || vectorUnavailable) return status();
    const items = [...seenItems.values()];
    if (!items.length) return status();
    return enqueue(items);
  }

  async function retryBlocked() {
    await load();
    if (!wantProxy() || !readProxyUrl()) return status();
    const items = [];
    for (const [key, rec] of records.entries()) {
      if (!rec?.failed || rec.stage !== "blocked" || rec.proxied) continue;
      const item = seenBlocked.get(key) || { key, url: key };
      if (isProxyableUrl(item.url)) items.push(item);
    }
    return items.length ? enqueue(items) : status();
  }

  function dispose() {
    disposed = true;
    vectorGen += 1;
    colorQ.length = 0;
    ocrQ.length = 0;
    clearVectorQueues();
    seenBlocked.clear();
    seenItems.clear();
    vectorSkipped.clear();
    vectorDownload = null;
    const opened = dbPromise;
    dbPromise = null;
    dead = true;
    if (opened) opened.then((db) => { try { db?.close?.(); } catch { /* gone */ } }, () => {});
  }

  return {
    load,
    enqueue,
    retryBlocked,
    cancelVectors,
    resumeVectors,
    remove,
    pause,
    status,
    records,
    dispose,
    version: IMAGE_DB_VERSION,
  };
}
