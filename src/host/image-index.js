// Background index of images for search inside them: a colour palette and, when the user opts in, the text in the picture.
// Records live in the store "image-index" of their own database "plexus-diagram-images", keyed by source key (graph image: its URL; PDF figure: imageKey).
// Nothing runs while the user types in the panel, and nothing runs at all until enqueue() is called.
// Record: { palette: [{hex, lab, weight}], text?, w, h, at, v, kind?, kindScore?, kindCues?, userKind? } or { failed: true, stage, reason, at }.
// For encrypted (.enc) pictures, text stays in memory only and is left out of the stored record.
// IMG-1: kind/kindScore/kindCues are the automatic picture kind (model/image-kinds.js); userKind is a kind set by hand.
// Every job carries userKind over untouched, so a corrected kind stays corrected.

import { colorPalette } from "../model/color.js";
import { IMAGE_KIND_SET, KIND_REV, classifyImageKind, extractPixelCues, normalizeImageKind } from "../model/image-kinds.js";
import { isEncryptedUploadUrl, localImagePath } from "../model/library.js";
import { dataUrlToBlob } from "../view/parse-crop.js";
import { IMAGE_DB_VERSION, STORE_IMAGE_INDEX, openImageDb } from "./diagram-db.js";
import { sharedEncThumbs } from "./enc-thumbs.js";

export { isEncryptedUploadUrl, localImagePath };
export const IMAGE_INDEX_V = 2;
export const FAILED_STAGES = Object.freeze(["blocked", "dead", "http", "fetch", "decrypt", "decode", "palette"]);
export const RETRY_MS = 7 * 86400000;
export const DEAD_RETRY_MS = 30 * 86400000;
export const VECTOR_RETRY_MS = 5 * 60 * 1000;
export const IMAGE_PROBE_TIMEOUT_MS = 5000;
export const TYPING_PAUSE_MS = 600;
export const MAX_FETCHES = 2;
export const MAX_VECTOR_BLOBS = 4;
export const ENC_BLOB_MAX_BYTES = 4 * 1024 * 1024;
export const ENC_BLOBS_MAX_TOTAL_BYTES = 32 * 1024 * 1024;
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

function isPrivateIpv4(a, b, c, d) {
  if (a > 255 || b > 255 || c > 255 || d > 255) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a >= 224) return true; // 224.0.0.0/3
  return false;
}

function parseIpv6Groups(raw) {
  const clean = raw.split("%")[0].toLowerCase();
  if (!clean) return null;
  const halves = clean.split("::");
  if (halves.length > 2) return null;
  const parsePart = (part) => {
    if (!part) return [];
    const tokens = part.split(":");
    const out = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (tok.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(tok);
        if (!m) return null;
        const nums = m.slice(1).map(Number);
        if (nums.some((n) => n > 255)) return null;
        out.push((nums[0] << 8) | nums[1], (nums[2] << 8) | nums[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };
  const left = parsePart(halves[0]);
  if (!left) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const right = parsePart(halves[1]);
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array(missing).fill(0), ...right];
}

function isBlockedIpv6(raw) {
  const g = parseIpv6Groups(raw);
  if (!g) return true;
  const allZero = g.every((n) => n === 0);
  if (allZero) return true; // ::
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0 && g[6] === 0 && g[7] === 1) {
    return true; // ::1
  }
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) {
    return isPrivateIpv4(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff);
  }
  return false;
}

// Only public external http(s) URLs may be fetched through Roam's CORS proxy:
// never credentials, local/LAN/private hosts, Roam uploads, .enc files, local paths, or data/blob URLs.
export function isProxyableUrl(url) {
  const raw = String(url ?? "").trim();
  if (!raw) return false;
  let u;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  if (u.username || u.password) return false;
  if (isEncryptedUploadUrl(raw)) return false;
  const rawHost = u.hostname.toLowerCase();
  if (!rawHost) return false;
  if (rawHost.startsWith("[") && rawHost.endsWith("]")) {
    return !isBlockedIpv6(rawHost.slice(1, -1));
  }
  const host = rawHost.replace(/\.+$/, "");
  if (!host || !host.includes(".")) return false;
  if (host === "localhost"
    || host.endsWith(".localhost")
    || host.endsWith(".local")
    || host.endsWith(".internal")
    || host.endsWith(".lan")
    || host.endsWith(".home.arpa")
    || host.endsWith(".ts.net")) return false;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    return !isPrivateIpv4(Number(ipv4[1]), Number(ipv4[2]), Number(ipv4[3]), Number(ipv4[4]));
  }
  if (host === "firebasestorage.googleapis.com" || host.endsWith(".firebasestorage.googleapis.com")) return false;
  const roamBucket = "firescript-577a2.appspot.com";
  if (host.includes(roamBucket)) return false;
  let path = u.pathname || "";
  if (path.toLowerCase().includes(roamBucket)) return false;
  try { path = decodeURIComponent(path); } catch { /* keep raw */ }
  if (path.toLowerCase().includes(roamBucket)) return false;
  return true;
}

function normalizeProxyUrl(raw) {
  try {
    const clean = typeof raw === "string" ? raw.trim().replace(/\/+$/, "") : "";
    if (!clean) return "";
    const u = new URL(clean);
    return u.protocol === "http:" || u.protocol === "https:" ? clean : "";
  } catch {
    return "";
  }
}

function isAllowedImageMime(raw) {
  const clean = String(raw ?? "").split(";")[0].trim().toLowerCase();
  if (!clean) return true;
  return clean.startsWith("image/") || clean === "application/octet-stream" || clean === "binary/octet-stream";
}

// Single proxy reader shared by the background index and Quick Look Copy image.
export async function fetchViaProxy(url, { proxyUrl = "", fetch: fetchImpl = globalThis.fetch?.bind(globalThis) } = {}) {
  const proxy = normalizeProxyUrl(proxyUrl);
  if (!proxy) return { ok: false, err: new Error("no proxy") };
  if (!isProxyableUrl(url)) return { ok: false, err: new Error("url not proxyable") };
  if (typeof fetchImpl !== "function") return { ok: false, err: new Error("no fetch") };
  let res;
  try {
    res = await fetchImpl(`${proxy}/${url}`, { mode: "cors" });
  } catch (err) {
    return { ok: false, err };
  }
  // A refusal by the proxy says nothing about the picture: the probe decides between blocked and dead.
  if (!res?.ok) return { ok: false, err: new Error(`proxy HTTP ${res?.status || "error"}`) };
  const headerType = res.headers?.get?.("content-type") || "";
  if (!isAllowedImageMime(headerType)) {
    return { ok: false, err: new Error(`proxy returned ${headerType.split(";")[0].trim()}`) };
  }
  let blob;
  try {
    blob = await res.blob();
  } catch (err) {
    return { ok: false, err: stageError("fetch", err, "blob read failed") };
  }
  if (!isAllowedImageMime(blob?.type)) {
    return { ok: false, err: new Error(`proxy returned ${String(blob.type).split(";")[0].trim()}`) };
  }
  return { ok: true, blob };
}

// Build an index feed entry for a graph image. On encrypted graphs, only .enc uploads decrypt through host.getFile.
// An .enc picture on an unencrypted graph, or when the host has no getFile, is skipped (returns null) without writing a failed record.
export function imageFeedItem(item, { encrypted = false, getFile = null } = {}) {
  const url = String(item?.url || "");
  const key = item?.key || url;
  const path = localImagePath(url);
  if (isEncryptedUploadUrl(url)) {
    if (!encrypted || typeof getFile !== "function") return null;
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

// IMG-1: the automatic kind fields for a record. Text read from an encrypted picture never feeds its stored kind.
function autoKindFields(cues, { vector = null, text = "", fileName = "", w = 0, h = 0, encrypted = false } = {}) {
  if (!cues) return {};
  // No usable sample: remember that it was tried (so the backfill does not loop) and leave the kind to a vector.
  if (!cues.ok) return { kind: "", kindScore: 0, kindRev: KIND_REV, kindCues: cues };
  try {
    const got = classifyImageKind({ cues, vector, text: encrypted ? "" : text, fileName, w, h });
    return { kind: got.kind, kindScore: got.confidence, kindRev: KIND_REV, kindCues: cues };
  } catch {
    return {};
  }
}

function isSessionOnlyEncFailure(key, record, encrypted = false) {
  if (!record?.failed) return false;
  if (!encrypted && !isEncryptedUploadUrl(key)) return false;
  return record.stage === "decrypt" || record.stage === "decode";
}

function retryWaitMs(rec) {
  if (rec?.stage === "dead" || rec?.stage === "http") return DEAD_RETRY_MS;
  return RETRY_MS;
}

function isEngineStartError(error, clip) {
  if (!error || error.name === "AbortError") return false;
  if (error.clipStage === "start" || error.fatal === true) return true;
  if (typeof clip?.backends === "function") {
    try {
      const b = clip.backends();
      if (b && b.vision == null) return true;
    } catch { /* ignore */ }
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
  helperOcr = null,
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
  // IMG-1: re-read pictures indexed before kinds existed (no kindCues) once, to sort them.
  kindBackfill = false,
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
  const encBlobs = new Map();
  let encBlobsBytes = 0;
  const removeGen = new Map();
  const colorQ = [];
  const ocrQ = [];
  const vecQ = [];
  const vecReadyQ = [];
  const queued = new Map();
  const idleSlots = new Map();
  const deletedKeys = new Set();
  const pendingVectorDeletes = new Set();
  const vectorSkipped = new Set();
  const vectorFailed = new Set();
  let failedCount = 0;
  const failedStages = Object.create(null);
  let loaded = null;
  let loadDone = false;
  let vectorsLoaded = false;
  let dbPromise = null;
  let dead = !factory;
  let pausedUntil = 0;
  let pumpTimer = false;
  let activeColor = 0;
  let activeOcr = 0;
  let activeVecRead = 0;
  let activeVector = 0;
  let activeVectorBlob = 0;
  let vectorUnavailable = "";
  let vectorUnavailableAt = 0;
  let vectorDownload = null;
  let vectorGen = 0;
  let stopGen = 0;
  let vecController = new AbortController();
  let ocrDone = 0;
  // Each reader goes off for the rest of this pass when it answers null (in-browser models not
  // downloaded, helper not running). The next enqueue tries both again.
  let browserOff = false;
  let helperOff = false;
  const textReader = () => (Boolean(ocr) && !browserOff) || (Boolean(helperOcr) && !helperOff);
  const canReadText = () => wantText() && ocrDone < ocrCap && textReader();
  let disposed = false;

  const blobByteSize = (blob) => {
    if (!blob) return 0;
    const n = Number(blob.size ?? blob.byteLength ?? 0);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };

  function deleteEncBlob(key) {
    const prev = encBlobs.get(key);
    if (!prev) return;
    encBlobs.delete(key);
    encBlobsBytes = Math.max(0, encBlobsBytes - prev.size);
  }

  function clearEncBlobs() {
    encBlobs.clear();
    encBlobsBytes = 0;
  }

  function takeEncBlob(key) {
    const prev = encBlobs.get(key);
    if (!prev) return null;
    encBlobs.delete(key);
    encBlobsBytes = Math.max(0, encBlobsBytes - prev.size);
    return prev.blob;
  }

  function setEncBlob(key, blob) {
    const size = blobByteSize(blob);
    if (size > ENC_BLOB_MAX_BYTES) return false;
    deleteEncBlob(key);
    if (encBlobsBytes + size > ENC_BLOBS_MAX_TOTAL_BYTES) return false;
    encBlobs.set(key, { blob, size });
    encBlobsBytes += size;
    return true;
  }

  function claimSlot(slotKey) {
    const token = Symbol(slotKey);
    queued.set(slotKey, token);
    return token;
  }

  function releaseSlot(slotKey, token) {
    if (token !== undefined && queued.get(slotKey) === token) queued.delete(slotKey);
    if (token !== undefined && idleSlots.get(slotKey) === token) idleSlots.delete(slotKey);
  }

  async function waitIdleForSlot(slotKey, token) {
    idleSlots.set(slotKey, token);
    try {
      await whenIdle();
    } finally {
      if (idleSlots.get(slotKey) === token) idleSlots.delete(slotKey);
    }
  }

  function purgeQueue(q, key, getKey = (entry) => entry.key, onDrop = null) {
    let write = 0;
    for (let i = 0; i < q.length; i += 1) {
      if (getKey(q[i]) === key) {
        onDrop?.(q[i]);
      } else {
        q[write] = q[i];
        write += 1;
      }
    }
    q.length = write;
  }

  function maybeExpireUnavailable() {
    if (vectorUnavailable && vectorUnavailableAt > 0 && now() - vectorUnavailableAt >= VECTOR_RETRY_MS) {
      vectorUnavailable = "";
      vectorUnavailableAt = 0;
      return true;
    }
    return false;
  }

  function clearVectorUnavailable() {
    if (!vectorUnavailable && !vectorUnavailableAt) return;
    vectorUnavailable = "";
    vectorUnavailableAt = 0;
    if (!disposed) progress();
  }

  const stageKey = (rec) => (typeof rec?.stage === "string" && rec.stage ? rec.stage : "unknown");

  function addFailedStat(rec) {
    if (!rec?.failed) return;
    failedCount += 1;
    const s = stageKey(rec);
    failedStages[s] = (failedStages[s] || 0) + 1;
  }

  function subFailedStat(rec) {
    if (!rec?.failed) return;
    failedCount = Math.max(0, failedCount - 1);
    const s = stageKey(rec);
    const left = (failedStages[s] || 0) - 1;
    if (left > 0) failedStages[s] = left;
    else delete failedStages[s];
  }

  function recomputeFailedStats() {
    failedCount = 0;
    for (const k of Object.keys(failedStages)) delete failedStages[k];
    for (const key of seenItems.keys()) {
      const rec = records.get(key);
      if (rec?.failed) addFailedStat(rec);
    }
  }

  function pruneSeen(activeKeys) {
    let changed = false;
    for (const key of [...seenItems.keys()]) {
      if (!activeKeys.has(key)) {
        seenItems.delete(key);
        seenBlocked.delete(key);
        vectorFailed.delete(key);
        vectorSkipped.delete(key);
        changed = true;
      }
    }
    for (const key of [...seenBlocked.keys()]) {
      if (!activeKeys.has(key)) {
        seenBlocked.delete(key);
        changed = true;
      }
    }
    if (changed) recomputeFailedStats();
  }

  function markFed(item) {
    const alreadyFed = seenItems.has(item.key);
    seenItems.set(item.key, item);
    const rec = records.get(item.key);
    if (!alreadyFed && rec?.failed) addFailedStat(rec);
    if (rec?.failed && rec.stage === "blocked" && !rec.proxied) {
      seenBlocked.set(item.key, item);
    } else {
      seenBlocked.delete(item.key);
    }
  }

  function noteRecord(key, next) {
    const prev = records.get(key);
    const tracked = seenItems.has(key);
    if (tracked && prev?.failed) subFailedStat(prev);
    if (next == null) {
      records.delete(key);
      seenBlocked.delete(key);
      return;
    }
    records.set(key, next);
    if (tracked && next.failed) addFailedStat(next);
    if (!next.failed || next.stage !== "blocked" || next.proxied) seenBlocked.delete(key);
  }

  function readProxyUrl() {
    try {
      return normalizeProxyUrl(typeof proxyUrl === "function" ? proxyUrl() : proxyUrl);
    } catch {
      return "";
    }
  }

  function canProxyUrl(url) {
    return wantProxy() && Boolean(readProxyUrl()) && isProxyableUrl(url);
  }

  const openDb = () => {
    if (dead || disposed) return Promise.resolve(null);
    if (!dbPromise) {
      const pending = openImageDb(factory).then((db) => {
        if (!db) {
          if (dbPromise === pending) dbPromise = null;
          dead = true;
          return null;
        }
        const evict = () => { if (dbPromise === pending) dbPromise = null; };
        const prevVersion = db.onversionchange;
        const prevClose = db.onclose;
        try {
          db.onversionchange = (event) => {
            evict();
            if (typeof prevVersion === "function") prevVersion(event);
          };
          db.onclose = (event) => {
            evict();
            if (typeof prevClose === "function") prevClose(event);
          };
        } catch { /* frozen */ }
        return db;
      });
      dbPromise = pending;
    }
    return dbPromise;
  };

  async function withStore(mode, fn) {
    if (dead || disposed) return { ok: false };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (dead || disposed) return { ok: false };
      try {
        const db = await openDb();
        if (!db || typeof db.transaction !== "function") { dead = true; return { ok: false }; }
        const store = db.transaction(STORE_IMAGE_INDEX, mode).objectStore(STORE_IMAGE_INDEX);
        return await fn(store);
      } catch {
        if (attempt === 0 && !disposed) {
          const old = dbPromise;
          dbPromise = null;
          if (old) old.then((db) => { try { db?.close?.(); } catch { /* gone */ } }, () => {});
          continue;
        }
        dead = true;
        return { ok: false };
      }
    }
    return { ok: false };
  }

  function applyLoadedRecord(key, val) {
    if (disposed || !val || typeof val !== "object") return;
    if (records.has(key) || deletedKeys.has(key)) return;
    if (isSessionOnlyEncFailure(key, val)) return;
    // IMG-1: when classifier calibration bumps KIND_REV, rescore cached cues without refetch or decode
    // (manual userKind overrides stay untouched). When picture vectors are enabled and not loaded yet,
    // wait for vecStore.load() in enqueue() so CLIP-fused kinds are never downgraded to cue-only.
    if (!val.failed && val.kindCues?.ok && val.kindRev !== KIND_REV) {
      const vec = storedVector(key);
      if (vec || !wantVectors() || !vectors || vectorsLoaded) {
        const refined = refineKind(key, val, { vector: vec, allowCueOnly: true });
        if (refined.kind !== undefined) {
          noteRecord(key, { ...val, ...refined });
          return;
        }
      }
    }
    noteRecord(key, val);
  }

  // Reads the whole store once in one readonly transaction; later calls share the result.
  function load() {
    if (!loaded) {
      loaded = (async () => {
        try {
          await withStore("readonly", async (store) => {
            if (typeof store.getAll === "function" && typeof store.getAllKeys === "function") {
              const [keys, vals] = await Promise.all([
                requestResult(store.getAllKeys()),
                requestResult(store.getAll()),
              ]);
              if (keys?.ok && vals?.ok && Array.isArray(keys.result) && Array.isArray(vals.result)) {
                const n = Math.min(keys.result.length, vals.result.length);
                for (let i = 0; i < n; i += 1) applyLoadedRecord(keys.result[i], vals.result[i]);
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
                    applyLoadedRecord(cursor.key, cursor.value);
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
                  applyLoadedRecord(keys.result[i], gets[i]?.ok ? gets[i].result : null);
                }
              }
              return { ok: true };
            }
            return { ok: false };
          });
        } finally {
          loadDone = true;
          deletedKeys.clear();
        }
        return records;
      })();
    }
    return loaded;
  }

  async function save(key, record, { encrypted = false } = {}) {
    if (disposed) return;
    const prev = records.get(key);
    const sessionOnly = isSessionOnlyEncFailure(key, record, encrypted);
    if (sessionOnly && prev && !prev.failed && Array.isArray(prev.palette)) {
      return;
    }
    deletedKeys.delete(key);
    noteRecord(key, record);
    if (sessionOnly) return;
    const stored = stripEncryptedText(key, record, encrypted);
    await withStore("readwrite", (store) => requestResult(store.put(stored, key)));
  }

  async function drainPendingVectorDeletes(vecStore) {
    if (!vecStore || !pendingVectorDeletes.size) return;
    const keys = [...pendingVectorDeletes];
    pendingVectorDeletes.clear();
    for (const k of keys) {
      try { await vecStore.delete?.(k); } catch { /* ignore */ }
    }
  }

  async function remove(key) {
    if (!key) return false;
    removeGen.set(key, (removeGen.get(key) || 0) + 1);
    if (!loadDone) deletedKeys.add(key);
    const had = records.has(key);
    noteRecord(key, null);
    seenItems.delete(key);
    deleteEncBlob(key);
    vectorSkipped.delete(key);
    vectorFailed.delete(key);
    purgeQueue(colorQ, key, (entry) => entry.item.key, (entry) => releaseSlot(entry.item.key, entry.token));
    purgeQueue(ocrQ, key, (entry) => entry.item.key, (entry) => releaseSlot(`t:${entry.item.key}`, entry.token));
    purgeQueue(vecQ, key, (entry) => entry.item.key, (entry) => releaseSlot(`v:${entry.item.key}`, entry.token));
    purgeQueue(vecReadyQ, key, (entry) => entry.item.key, (entry) => {
      releaseSlot(`v:${entry.item.key}`, entry.token);
      entry.blob = null;
    });
    queued.delete(key);
    queued.delete(`t:${key}`);
    queued.delete(`v:${key}`);
    idleSlots.delete(key);
    idleSlots.delete(`t:${key}`);
    idleSlots.delete(`v:${key}`);
    try { thumbs?.delete?.(key); } catch { /* ignore */ }
    const vecStore = usedVectors || (wantVectors() ? getVectors() : null);
    if (vecStore) {
      pendingVectorDeletes.delete(key);
      try { await vecStore.delete?.(key); } catch { /* ignore */ }
    } else {
      pendingVectorDeletes.add(key);
    }
    await withStore("readwrite", (store) => requestResult(store.delete(key)));
    progress();
    return had;
  }

  const paused = () => pausedUntil > now();
  const progress = () => { try { onProgress?.(status()); } catch { /* listener */ } };
  const vectorBlobsHeld = () => vecReadyQ.length + activeVecRead + activeVectorBlob;
  const totalBlobsHeld = () => activeColor + activeOcr + vectorBlobsHeld();

  function clearVectorQueues() {
    for (const entry of vecQ) releaseSlot(`v:${entry.item.key}`, entry.token);
    for (const entry of vecReadyQ) {
      releaseSlot(`v:${entry.item.key}`, entry.token);
      entry.blob = null;
    }
    vecQ.length = 0;
    vecReadyQ.length = 0;
  }

  function status() {
    const helperQueued = ocrQ.some((entry) => helperPath(entry.item));
    const textRuns = helperQueued || (ocrQ.length > 0 && canReadText());
    const colorRuns = colorQ.length > 0 && wantColors();
    const vectorPending = wantVectors() && !vectorUnavailable
      ? (vecQ.length + vecReadyQ.length + activeVecRead + activeVector)
      : 0;
    const vectorRuns = wantVectors() && !vectorUnavailable && (vecQ.length > 0 || vecReadyQ.length > 0);
    return {
      pending: colorQ.length + activeColor,
      vectorPending,
      vectorIndexed: usedVectors ? usedVectors.count() : 0,
      vectorFailed: vectorFailed.size,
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

  async function fetchItemViaProxy(url) {
    return fetchViaProxy(url, { proxyUrl: readProxyUrl(), fetch: fetchImpl });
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

  async function loadBlobWithMeta(item) {
    if (item.encrypted && typeof item.bytes !== "function") {
      throw Object.assign(new Error("no getFile"), { skip: true });
    }
    if (typeof item.bytes === "function") {
      if (item.encrypted && !online()) {
        throw Object.assign(new Error("offline"), { skip: true });
      }
      let got;
      try {
        got = await item.bytes();
      } catch (err) {
        if (item.encrypted && !online()) throw Object.assign(new Error("offline"), { skip: true });
        throw stageError(item.encrypted ? "decrypt" : "fetch", err, item.encrypted ? "decrypt failed" : "read failed");
      }
      if (got == null) {
        if (item.encrypted) {
          if (!online()) throw Object.assign(new Error("offline"), { skip: true });
          throw stageError("decrypt", "file.get returned nothing", "decrypt failed");
        }
        throw Object.assign(new Error("no bytes"), { skip: true });
      }
      if ((typeof Blob === "function" && got instanceof Blob) || (typeof File === "function" && got instanceof File)) {
        return { blob: got, proxied: false };
      }
      if (got instanceof ArrayBuffer || ArrayBuffer.isView(got)) return { blob: new Blob([got]), proxied: false };
      if (typeof got === "string" && got.startsWith("data:")) {
        try {
          const blob = dataUrlToBlob(got);
          if (blob) return { blob, proxied: false };
        } catch { /* fall through to invalid image bytes */ }
      }
      if (got && typeof got === "object" && typeof got.arrayBuffer === "function") return { blob: got, proxied: false };
      throw stageError(item.encrypted ? "decrypt" : "fetch", "invalid image bytes", item.encrypted ? "decrypt failed" : "read failed");
    }
    if (typeof fetchImpl !== "function" || !item.url) throw stageError("fetch", "no source", "no source");

    const prev = records.get(item.key);
    if (prev?.failed && prev.stage === "blocked" && canProxyUrl(item.url)) {
      const proxied = await fetchItemViaProxy(item.url);
      if (proxied.ok) return { blob: proxied.blob, proxied: true };
      if (proxied.err?.stage === "fetch") throw proxied.err;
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
        const proxied = await fetchItemViaProxy(item.url);
        if (proxied.ok) return { blob: proxied.blob, proxied: true };
        if (proxied.err?.stage === "fetch") throw proxied.err;
        throw await unreachable(item.url, proxied.err, { proxied: true });
      }
      throw await unreachable(item.url, directErr);
    }
    if (!res?.ok) throw stageError("http", `HTTP ${res?.status || "error"}`, "http error");
    try {
      return { blob: await res.blob(), proxied: false };
    } catch (err) {
      throw stageError("fetch", err, "blob read failed");
    }
  }

  async function loadBlob(item) {
    return (await loadBlobWithMeta(item)).blob;
  }

  async function cacheEncryptedThumb(item, blob) {
    if (disposed || !item?.encrypted || typeof item.bytes !== "function" || !thumbs || !blob) return;
    if (thumbs.has?.(item.key)) return;
    try {
      await thumbs.putFromSource(item.key, blob);
    } catch { /* thumbnail failure must not fail indexing */ }
  }

  async function colorJob(entry) {
    const { item, token } = entry;
    activeColor += 1;
    const myStop = stopGen;
    const myRemove = removeGen.get(item.key) || 0;
    const removed = () => (removeGen.get(item.key) || 0) !== myRemove;
    try {
      await waitIdleForSlot(item.key, token);
      if (disposed || removed() || myStop !== stopGen) return;
      const { blob, proxied } = await loadBlobWithMeta(item);
      if (disposed || removed()) return;
      await whenIdle();
      if (disposed || removed()) return;
      let sampled;
      try {
        sampled = await decode(blob);
      } catch (err) {
        if (disposed || removed()) return;
        if (proxied) throw await unreachable(item.url, err, { proxied: true });
        throw stageError("decode", err, "decode failed");
      }
      if (disposed || removed()) return;
      await cacheEncryptedThumb(item, blob);
      if (disposed || removed()) return;
      await whenIdle();
      if (disposed || removed()) return;
      let palette;
      try {
        palette = paletteImpl(sampled.rgba);
        if (!Array.isArray(palette)) throw new Error("invalid palette");
      } catch (err) {
        throw stageError("palette", err, "palette failed");
      }
      if (disposed || removed()) return;
      const old = records.get(item.key);
      const keep = old && !old.failed && old.text !== undefined ? { text: old.text } : {};
      // IMG-1: sort the picture from the sample already decoded for the palette; a hand-set kind rides along.
      const encKey = Boolean(item.encrypted) || isEncryptedUploadUrl(item.key);
      const kindFields = kindsFor(item.key, {
        rgba: sampled.rgba, w: sampled.w, h: sampled.h, text: encKey ? "" : keep.text, fileName: item.url || item.key, encrypted: encKey,
      });
      const userKind = normalizeImageKind(old?.userKind);
      await save(item.key, {
        ...keep, palette, w: sampled.w, h: sampled.h, at: now(), v: IMAGE_INDEX_V, ...kindFields, ...(userKind ? { userKind } : {}),
      }, { encrypted: item.encrypted });
      if (disposed || removed()) return;
      if (item.encrypted && myStop === stopGen && queued.has(`t:${item.key}`)
        && canReadText()
        && sampled.w >= OCR_MIN_W && sampled.h >= OCR_MIN_H
        && encBlobs.size < Math.max(0, ocrCap - ocrDone)) {
        setEncBlob(item.key, blob);
      }
      if (myStop === stopGen && wantVectors() && !vectorUnavailable && !vectorSkipped.has(item.key)) {
        const store = getVectors();
        if (store && !store.has(item.key) && !queued.has(`v:${item.key}`)) {
          const vToken = claimSlot(`v:${item.key}`);
          vecReadyQ.push({ item, blob, token: vToken });
        }
      }
    } catch (error) {
      if (disposed || removed()) return;
      // Bytes not stored yet (a figure not extracted), offline, or missing getFile: try again next time instead of waiting a week.
      if (!error?.skip) {
        const stage = FAILED_STAGES.includes(error?.stage) ? error.stage : "decode";
        if (stage === "blocked" && !error?.proxied) seenBlocked.set(item.key, item);
        else seenBlocked.delete(item.key);
        const failed = { failed: true, stage, reason: shortReason(error), at: now(), v: IMAGE_INDEX_V };
        if (error?.proxied) failed.proxied = true;
        // IMG-1: a hand-set kind outlives a failed read and shows again once the picture reads.
        const userKind = normalizeImageKind(records.get(item.key)?.userKind);
        if (userKind) failed.userKind = userKind;
        await save(item.key, failed, { encrypted: item.encrypted });
      }
    } finally {
      activeColor -= 1;
      releaseSlot(item.key, token);
      if (!disposed) {
        progress();
        schedulePump(0);
      }
    }
  }

  function helperPath(item) {
    return Boolean(item?.path) && typeof helperText === "function";
  }

  async function helperTextJob(entry) {
    const { item, token } = entry;
    activeOcr += 1;
    const myStop = stopGen;
    const myRemove = removeGen.get(item.key) || 0;
    const removed = () => (removeGen.get(item.key) || 0) !== myRemove;
    try {
      await waitIdleForSlot(`t:${item.key}`, token);
      if (disposed || removed() || myStop !== stopGen) return;
      let got = null;
      try {
        got = await helperText(item.path);
      } catch {
        got = null;
      }
      if (disposed || removed()) return;
      const old = records.get(item.key) || {};
      if (typeof got === "string") {
        const next = { ...old, text: got, w: old.w, h: old.h, at: now(), v: IMAGE_INDEX_V, ...refineKind(item.key, old, { text: got }) };
        delete next.failed;
        delete next.stage;
        delete next.reason;
        delete next.proxied;
        await save(item.key, next, { encrypted: item.encrypted });
      } else if (!old.failed) {
        await save(item.key, { ...old, text: "", w: old.w, h: old.h, at: now(), v: IMAGE_INDEX_V }, { encrypted: item.encrypted });
      }
    } finally {
      activeOcr -= 1;
      releaseSlot(`t:${item.key}`, token);
      if (!disposed) {
        progress();
        schedulePump(0);
      }
    }
  }

  async function helperReady() {
    if (!helperOcr || helperOff || typeof helperOcr.readImageBlob !== "function") return false;
    let ok = false;
    try { ok = typeof helperOcr.ready === "function" ? (await helperOcr.ready()) === true : true; } catch { ok = false; }
    if (!ok) helperOff = true;
    return ok;
  }

  async function ocrJob(entry) {
    const { item, token } = entry;
    if (disposed) {
      releaseSlot(`t:${item.key}`, token);
      deleteEncBlob(item.key);
      return;
    }
    if (helperPath(item)) return helperTextJob(entry);
    activeOcr += 1;
    let counted = false;
    const myStop = stopGen;
    const myRemove = removeGen.get(item.key) || 0;
    const removed = () => (removeGen.get(item.key) || 0) !== myRemove;
    const sharedBlob = takeEncBlob(item.key);
    try {
      await waitIdleForSlot(`t:${item.key}`, token);
      if (disposed || removed() || myStop !== stopGen) return;
      const existing = records.get(item.key) || {};
      if (existing.w && existing.h && (existing.w < OCR_MIN_W || existing.h < OCR_MIN_H)) {
        if (!existing.failed) {
          await save(item.key, { ...existing, text: "", at: now(), v: IMAGE_INDEX_V }, { encrypted: item.encrypted });
        }
        return;
      }
      // Nothing can read text right now: skip before reading the picture's bytes.
      if (!(ocr && !browserOff) && !(await helperReady())) { clearEncBlobs(); return; }
      if (disposed || removed()) return;
      const blob = sharedBlob || await loadBlob(item);
      if (disposed || removed()) return;
      await cacheEncryptedThumb(item, blob);
      if (disposed || removed()) return;
      await whenIdle();
      if (disposed || removed()) return;
      let size = existing.w && existing.h ? { w: existing.w, h: existing.h } : null;
      let read;
      let small = false;
      if (ocr && !browserOff) {
        const full = await decodeFull(blob, OCR_MAX_SIDE);
        if (disposed || removed()) return;
        size = { w: full.w, h: full.h };
        if (full.w >= OCR_MIN_W && full.h >= OCR_MIN_H) {
          const got = await ocr.readImageText({ rgb: full.rgb, width: full.width, height: full.height });
          if (disposed || removed()) return;
          if (got === null) browserOff = true;
          else read = got;
        } else {
          small = true;
        }
      }
      // The local parse helper: the Depot build's reader, and the Pages build's when the
      // in-browser models are not on this device. Bytes go to 127.0.0.1 only.
      if (read === undefined && !small && await helperReady()) {
        if (disposed || removed()) return;
        if (!size) {
          const sampled = await decode(blob);
          if (disposed || removed()) return;
          size = { w: sampled.w, h: sampled.h };
        }
        if (size.w >= OCR_MIN_W && size.h >= OCR_MIN_H) {
          let got = null;
          try { got = await helperOcr.readImageBlob({ blob }); } catch { got = null; }
          if (disposed || removed()) return;
          if (got === null) helperOff = true;
          else read = got;
        } else {
          small = true;
        }
      }
      if (read === undefined && !small) { clearEncBlobs(); return; }
      if (read !== undefined) counted = true;
      const old = records.get(item.key) || {};
      const text = read ?? "";
      await save(item.key, {
        ...old, text, w: old.w || size?.w, h: old.h || size?.h, at: now(), v: IMAGE_INDEX_V,
        ...(text && !item.encrypted ? refineKind(item.key, old, { text }) : {}),
      }, { encrypted: item.encrypted });
    } catch (error) {
      if (disposed || removed()) return;
      const old = records.get(item.key) || {};
      if (!old.failed && !error?.skip) await save(item.key, { ...old, text: "", at: now(), v: IMAGE_INDEX_V }, { encrypted: item.encrypted });
    } finally {
      if (counted) {
        ocrDone += 1;
        if (ocrDone >= ocrCap) clearEncBlobs();
      }
      activeOcr -= 1;
      releaseSlot(`t:${item.key}`, token);
      if (!disposed) {
        progress();
        schedulePump(0);
      }
    }
  }

  async function vecReadJob(entry) {
    const { item, token } = entry;
    activeVecRead += 1;
    let handed = false;
    const gen = vectorGen;
    const myStop = stopGen;
    const myRemove = removeGen.get(item.key) || 0;
    const removed = () => (removeGen.get(item.key) || 0) !== myRemove;
    try {
      await waitIdleForSlot(`v:${item.key}`, token);
      if (disposed || removed() || gen !== vectorGen || myStop !== stopGen || !wantVectors() || vectorUnavailable) return;
      const blob = await loadBlob(item);
      if (disposed || removed() || gen !== vectorGen || myStop !== stopGen || !wantVectors() || vectorUnavailable) return;
      await cacheEncryptedThumb(item, blob);
      if (disposed || removed() || gen !== vectorGen || myStop !== stopGen || !wantVectors() || vectorUnavailable) return;
      vecReadyQ.push({ item, blob, token });
      handed = true;
    } catch (error) {
      if (disposed || removed() || gen !== vectorGen || !wantVectors()) return;
      if (!error?.skip) {
        vectorSkipped.add(item.key);
        vectorFailed.add(item.key);
      }
    } finally {
      activeVecRead -= 1;
      if (!handed) releaseSlot(`v:${item.key}`, token);
      if (!disposed) {
        progress();
        schedulePump(0);
      }
    }
  }

  async function vectorJob(entry) {
    const { item, token } = entry;
    let blob = entry.blob;
    entry.blob = null;
    activeVector += 1;
    let holdingBlob = Boolean(blob);
    if (holdingBlob) activeVectorBlob += 1;
    const releaseBlob = () => {
      blob = null;
      if (holdingBlob) {
        holdingBlob = false;
        activeVectorBlob = Math.max(0, activeVectorBlob - 1);
      }
    };
    const gen = vectorGen;
    const myRemove = removeGen.get(item.key) || 0;
    const removed = () => (removeGen.get(item.key) || 0) !== myRemove;
    const callSignal = vecController.signal;
    try {
      await waitIdleForSlot(`v:${item.key}`, token);
      if (disposed || removed() || gen !== vectorGen || !wantVectors() || vectorUnavailable) return;
      const engine = getClip();
      const store = getVectors();
      if (!engine || !store) {
        vectorSkipped.add(item.key);
        return;
      }
      const vec = await engine.embedImage(blob, {
        signal: callSignal,
        onProgress: (ev) => {
          if (disposed || gen !== vectorGen || !wantVectors()) return;
          if (ev && ev.total > 0) {
            vectorDownload = { phase: ev.phase || "vision", loaded: ev.loaded, total: ev.total };
            progress();
          }
        },
      });
      releaseBlob();
      vectorDownload = null;
      if (disposed || removed() || gen !== vectorGen || !wantVectors()) return;
      pendingVectorDeletes.delete(item.key);
      await store.put(item.key, vec);
      // IMG-1: a picture vector sharpens the kind (photo, page, handwriting, cover); the hand-set kind is left alone.
      const rec = records.get(item.key);
      if (!disposed && !removed() && rec && !rec.failed && rec.kindCues) {
        const refined = refineKind(item.key, rec, { vector: vec });
        if (refined.kind !== undefined && (refined.kind !== rec.kind || refined.kindScore !== rec.kindScore)) {
          await save(item.key, { ...rec, ...refined }, { encrypted: item.encrypted });
        }
      }
    } catch (error) {
      releaseBlob();
      vectorDownload = null;
      if (disposed || removed() || gen !== vectorGen || !wantVectors() || error?.name === "AbortError") {
        // Cancelled, removed, or setting turned off: keep record untouched.
      } else if (isEngineStartError(error, usedClip)) {
        vectorUnavailable = shortReason(error, "could not start picture model");
        vectorUnavailableAt = now();
        clearVectorQueues();
      } else {
        vectorSkipped.add(item.key);
        vectorFailed.add(item.key);
      }
    } finally {
      releaseBlob();
      activeVector -= 1;
      releaseSlot(`v:${item.key}`, token);
      if (!disposed) {
        progress();
        schedulePump(0);
      }
    }
  }

  function pump() {
    pumpTimer = false;
    if (disposed) return;
    if (paused()) { schedulePump(pausedUntil - now() + 10); return; }
    let pruned = false;
    if (!wantColors() && colorQ.length > 0) {
      for (const entry of colorQ) releaseSlot(entry.item.key, entry.token);
      colorQ.length = 0;
      pruned = true;
    }
    if ((!wantVectors() || vectorUnavailable) && (vecQ.length > 0 || vecReadyQ.length > 0)) {
      clearVectorQueues();
      pruned = true;
    }
    if (!canReadText() && ocrQ.length > 0) {
      let write = 0;
      for (let i = 0; i < ocrQ.length; i += 1) {
        const entry = ocrQ[i];
        if (helperPath(entry.item)) {
          ocrQ[write] = entry;
          write += 1;
        } else {
          releaseSlot(`t:${entry.item.key}`, entry.token);
          deleteEncBlob(entry.item.key);
          pruned = true;
        }
      }
      ocrQ.length = write;
    }
    if (pruned) progress();
    // Vector embeddings start as soon as a blob is ready and the worker is idle (not waiting for colorQ to drain).
    if (wantVectors() && !vectorUnavailable && !activeVector && vecReadyQ.length > 0) {
      void vectorJob(vecReadyQ.shift());
    }
    while (activeColor < MAX_FETCHES && colorQ.length && wantColors() && totalBlobsHeld() < MAX_VECTOR_BLOBS) {
      void colorJob(colorQ.shift());
    }
    // Text comes after colour and one at a time, only with models already on this device.
    const nextText = ocrQ[0];
    const helperNext = nextText ? helperPath(nextText.item) : false;
    if (!activeColor && !colorQ.length && !activeOcr && nextText
      && (helperNext || (canReadText() && totalBlobsHeld() < MAX_VECTOR_BLOBS))) {
      void ocrJob(ocrQ.shift());
    }
    // Already-paletted pictures waiting for vectors read ahead at most MAX_VECTOR_BLOBS total blobs.
    if (!activeColor && !colorQ.length && wantVectors() && !vectorUnavailable) {
      while (activeVecRead < MAX_FETCHES && vecQ.length > 0 && totalBlobsHeld() < MAX_VECTOR_BLOBS) {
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

  // IMG-1: once the vector store finishes loading (or when vectors are off/unavailable), rescore any cached
  // records whose kindRev lags KIND_REV using their stored CLIP vectors, update memory + UI immediately, and
  // persist non-encrypted updates in a single IndexedDB transaction so future loads don't repeat the pass.
  async function rescoreStaleKinds(vecStore, { persist = true } = {}) {
    if (disposed) return;
    const toSave = [];
    let changed = false;
    for (const [key, rec] of records.entries()) {
      if (!rec || rec.failed || !rec.kindCues?.ok || rec.kindRev === KIND_REV) continue;
      let vec = null;
      try { vec = vecStore?.get?.(key) || null; } catch { vec = null; }
      const refined = refineKind(key, rec, { vector: vec, allowCueOnly: true });
      if (refined.kind === undefined) continue;
      const next = { ...rec, ...refined };
      const kindChanged = next.kind !== rec.kind || next.kindScore !== rec.kindScore;
      if (kindChanged || next.kindRev !== rec.kindRev) {
        noteRecord(key, next);
        if (kindChanged) changed = true;
        if (persist && !isEncryptedUploadUrl(key) && !seenItems.get(key)?.encrypted) {
          toSave.push([key, next]);
        }
      }
    }
    if (changed && !disposed) progress();
    if (persist && toSave.length && !disposed) {
      await withStore("readwrite", async (store) => {
        for (const [key, next] of toSave) {
          if (disposed || deletedKeys.has(key)) continue;
          const live = records.get(key);
          if (!live || live.failed) continue;
          const merged = live === next
            ? next
            : (live.kindRev === KIND_REV ? live : { ...live, kind: next.kind, kindScore: next.kindScore, kindRev: next.kindRev });
          await requestResult(store.put(merged, key));
        }
        return { ok: true };
      });
    }
  }

  // items: [{ key, url? , bytes?: () => Promise<Blob|ArrayBuffer|ArrayBufferView|string> }]. Skips what is already indexed.
  // When `replace: true`, the incoming list is the full active picture set and keys missing from it are pruned from seenItems/seenBlocked/failed stats.
  async function enqueue(items, { replace = false } = {}) {
    if (disposed) return status();
    await load();
    if (disposed) return status();
    browserOff = false;
    helperOff = false;
    maybeExpireUnavailable();
    let vecStore = null;
    if (wantVectors() && !vectorUnavailable) {
      vecStore = getVectors();
      if (vecStore) {
        await vecStore.load();
        if (disposed) return status();
        vectorsLoaded = true;
        await drainPendingVectorDeletes(vecStore);
        if (disposed) return status();
        await rescoreStaleKinds(vecStore);
        if (disposed) return status();
      } else {
        vectorsLoaded = true;
        await rescoreStaleKinds(null, { persist: false });
        if (disposed) return status();
      }
    } else {
      await rescoreStaleKinds(null, { persist: false });
      if (disposed) return status();
    }
    maybeExpireUnavailable();
    const vectorsOn = wantVectors() && !vectorUnavailable;
    if (!vectorsOn) vecStore = null;
    const list = Array.isArray(items) ? items : [];
    if (replace) {
      const activeKeys = new Set();
      for (const item of list) {
        if (!item?.key || (!item.url && typeof item.bytes !== "function")) continue;
        if (item.encrypted && typeof item.bytes !== "function") continue;
        activeKeys.add(item.key);
      }
      pruneSeen(activeKeys);
    }
    const t = now();
    for (const item of list) {
      if (!item?.key || (!item.url && typeof item.bytes !== "function")) continue;
      if (item.encrypted && typeof item.bytes !== "function") continue;
      markFed(item);
      const rec = records.get(item.key);
      const fresh = rec && !rec.failed && rec.v === IMAGE_INDEX_V && Array.isArray(rec.palette);
      // Version-1 failed records had no stage, and earlier data:-URL figure records failed with "invalid image bytes":
      // retry both straight away. Blocked records retry at once when Roam's proxy setting turns on.
      if (rec?.failed && rec.stage) {
        const retryForProxy = rec.stage === "blocked" && !rec.proxied && canProxyUrl(item.url);
        const retryForInvalidBytes = !rec.v && rec.stage === "fetch" && rec.reason === "invalid image bytes";
        if (!retryForProxy && !retryForInvalidBytes && t - (rec.at || 0) < retryWaitMs(rec)) continue;
      }
      let queuedColor = false;
      // IMG-1: pictures indexed before kinds existed get one more read to sort them (opt-in, background).
      const needKind = kindBackfill && fresh && !rec.kindCues;
      if (!fresh || needKind) {
        if (wantColors() && !queued.has(item.key)) {
          colorQ.push({ item, token: claimSlot(item.key) });
          queuedColor = true;
        }
      }
      if (vectorsOn && vecStore && !queuedColor && !queued.has(item.key) && !(rec?.failed)
        && !vectorSkipped.has(item.key) && !vecStore.has(item.key) && !queued.has(`v:${item.key}`)) {
        vecQ.push({ item, token: claimSlot(`v:${item.key}`) });
      }
      const needText = (!rec || rec.text === undefined) && !(rec?.failed);
      const viaHelper = helperPath(item);
      if (needText && (viaHelper || ((ocr || helperOcr) && wantText())) && !queued.has(`t:${item.key}`)) {
        const small = !viaHelper && rec && rec.w && rec.h && (rec.w < OCR_MIN_W || rec.h < OCR_MIN_H);
        if (!small) ocrQ.push({ item, token: claimSlot(`t:${item.key}`) });
      }
    }
    progress();
    schedulePump(0);
    return status();
  }

  // IMG-1: the stored picture vector, when the vector store is already in use (never starts it).
  function storedVector(key) {
    try { return usedVectors?.get?.(key) || null; } catch { return null; }
  }

  function kindsFor(key, { rgba, w, h, text = "", fileName = "", encrypted = false }) {
    let cues = null;
    try { cues = extractPixelCues({ rgba, w, h, text, fileName: fileName || key }); } catch { cues = null; }
    return autoKindFields(cues, { vector: storedVector(key), fileName: fileName || key, w, h, encrypted });
  }

  // { kind, kindScore, kindRev } from a record's stored cues plus new evidence; {} when the record has no cues
  // or when picture vectors are enabled but not yet loaded (avoiding downgrading a CLIP-fused kind to cue-only).
  function refineKind(key, rec, { vector = null, text = "", allowCueOnly = false } = {}) {
    if (!rec?.kindCues) return {};
    const vec = vector || storedVector(key);
    if (!vec && !allowCueOnly && wantVectors() && Boolean(vectors) && !vectorsLoaded && !vectorUnavailable) return {};
    const encrypted = isEncryptedUploadUrl(key);
    const got = autoKindFields(rec.kindCues, {
      vector: vec,
      text: encrypted ? "" : (text || (typeof rec.text === "string" ? rec.text : "")),
      fileName: key,
      w: rec.w || 0,
      h: rec.h || 0,
      encrypted,
    });
    return got.kind === undefined ? {} : { kind: got.kind, kindScore: got.kindScore, kindRev: got.kindRev };
  }

  // IMG-1: set a picture's kind by hand ("" puts it back to automatic). Works for pictures not read yet: a small
  // record holds the hand-set kind until the index reads the picture. Returns false for an unknown kind.
  async function setKind(key, kind) {
    if (disposed || !key) return false;
    const raw = String(kind ?? "").trim();
    const want = normalizeImageKind(raw);
    if (raw && !IMAGE_KIND_SET.has(want)) return false;
    await load();
    if (disposed) return false;
    const encrypted = Boolean(seenItems.get(key)?.encrypted) || isEncryptedUploadUrl(key);
    const prev = records.get(key) || null;
    if (!want) {
      if (!prev || !prev.userKind) return true;
      const { userKind: _drop, ...rest } = prev;
      const empty = !rest.failed && !Array.isArray(rest.palette) && rest.text === undefined && !rest.kindCues;
      if (empty) {
        noteRecord(key, null);
        await withStore("readwrite", (store) => requestResult(store.delete(key)));
      } else {
        await save(key, rest, { encrypted });
      }
      progress();
      return true;
    }
    const next = prev ? { ...prev, userKind: want } : { userKind: want, at: now(), v: IMAGE_INDEX_V };
    await save(key, next, { encrypted });
    progress();
    return true;
  }

  function stop() {
    stopGen += 1;
    for (const entry of colorQ) releaseSlot(entry.item.key, entry.token);
    colorQ.length = 0;
    for (const entry of ocrQ) releaseSlot(`t:${entry.item.key}`, entry.token);
    ocrQ.length = 0;
    clearVectorQueues();
    for (const [slotKey, token] of [...idleSlots.entries()]) releaseSlot(slotKey, token);
    idleSlots.clear();
    clearEncBlobs();
    if (!disposed) progress();
    return status();
  }

  function cancelVectors({ cancelEngine = true, resetUnavailable = false } = {}) {
    vectorGen += 1;
    clearVectorQueues();
    for (const k of [...queued.keys()]) if (k.startsWith("v:")) queued.delete(k);
    for (const k of [...idleSlots.keys()]) if (k.startsWith("v:")) idleSlots.delete(k);
    vectorDownload = null;
    if (resetUnavailable || !wantVectors()) {
      vectorUnavailable = "";
      vectorUnavailableAt = 0;
    }
    try { vecController.abort(); } catch { /* ignore */ }
    vecController = new AbortController();
    if (cancelEngine) {
      try { usedClip?.cancel?.(); } catch { /* ignore */ }
    }
    if (!disposed) {
      progress();
      schedulePump(0);
    }
    return status();
  }

  async function resumeVectors({ force = false } = {}) {
    if (disposed) return status();
    if (force) {
      vectorUnavailable = "";
      vectorUnavailableAt = 0;
    } else {
      maybeExpireUnavailable();
    }
    if (!wantVectors() || vectorUnavailable) return status();
    const items = [...seenItems.values()];
    if (!items.length) {
      if (pendingVectorDeletes.size > 0) return enqueue([]);
      progress();
      return status();
    }
    return enqueue(items);
  }

  async function retryBlocked() {
    if (disposed) return status();
    await load();
    if (disposed || !wantProxy() || !readProxyUrl()) return status();
    const items = [];
    for (const [key, item] of seenBlocked.entries()) {
      const rec = records.get(key);
      if (!rec?.failed || rec.stage !== "blocked" || rec.proxied) continue;
      if (isProxyableUrl(item.url)) items.push(item);
    }
    return items.length ? enqueue(items) : status();
  }

  function dispose() {
    disposed = true;
    stopGen += 1;
    vectorGen += 1;
    try { vecController.abort(); } catch { /* ignore */ }
    colorQ.length = 0;
    ocrQ.length = 0;
    clearVectorQueues();
    queued.clear();
    idleSlots.clear();
    deletedKeys.clear();
    pendingVectorDeletes.clear();
    clearEncBlobs();
    seenBlocked.clear();
    seenItems.clear();
    removeGen.clear();
    failedCount = 0;
    for (const k of Object.keys(failedStages)) delete failedStages[k];
    vectorSkipped.clear();
    vectorFailed.clear();
    vectorDownload = null;
    const opened = dbPromise;
    dbPromise = null;
    dead = true;
    if (opened) opened.then((db) => { try { db?.close?.(); } catch { /* gone */ } }, () => {});
  }

  return {
    load,
    enqueue,
    stop,
    retryBlocked,
    cancelVectors,
    resumeVectors,
    clearVectorUnavailable,
    remove,
    setKind,
    pause,
    status,
    records,
    dispose,
    version: IMAGE_DB_VERSION,
  };
}
