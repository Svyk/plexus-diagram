// On-device picture vector store in its own IndexedDB database ("plexus-diagram-vectors").
// One store keyed by the image key (graph image URL or PDF figure imageKey).
// Stored value: { m: <modelKey>, v: Float32Array(512) }.
// Keeps a dense growable Float32Array matrix (doubling capacity) for zero-copy handoff to clip/rank.js.
// Vectors are stored on encrypted graphs as well (unlike thumbnails and OCR text).

import { openDb } from "./diagram-db.js";

export const VECTOR_DB = "plexus-diagram-vectors";
export const VECTOR_DB_VERSION = 1;
export const STORE_IMAGE_VECTORS = "image-vectors";
export const DEFAULT_VECTOR_DIM = 512;

export function vectorDbName(graph = "") {
  const g = String(graph ?? "").trim();
  return g ? `${VECTOR_DB}:${g}` : VECTOR_DB;
}

export function openVectorDb(factory, { capMs = 2000, graph = "" } = {}) {
  return openDb(factory, { name: vectorDbName(graph), version: VECTOR_DB_VERSION, stores: [STORE_IMAGE_VECTORS], capMs });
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

function vectorNorm(raw, dim) {
  if (!raw || typeof raw.length !== "number" || raw.length !== dim) return 0;
  let sumSq = 0;
  for (let i = 0; i < dim; i += 1) {
    const v = raw[i];
    if (!Number.isFinite(v)) return 0;
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  return norm > 0 && Number.isFinite(norm) ? norm : 0;
}

function asVector(raw, dim) {
  const norm = vectorNorm(raw, dim);
  if (!(norm > 0)) return null;
  const inv = 1 / norm;
  const out = new Float32Array(dim);
  for (let i = 0; i < dim; i += 1) out[i] = raw[i] * inv;
  return out;
}

function writeNormalized(raw, dim, dest, offset) {
  const norm = vectorNorm(raw, dim);
  if (!(norm > 0)) return false;
  const inv = 1 / norm;
  for (let i = 0; i < dim; i += 1) dest[offset + i] = raw[i] * inv;
  return true;
}

export function createImageVectorStore({
  indexedDB: factory = null,
  modelKey = "",
  dim = DEFAULT_VECTOR_DIM,
  graph = "",
  now = () => Date.now(),
} = {}) {
  if (!Number.isInteger(dim) || dim <= 0) {
    throw new RangeError(`dim must be a positive integer (got ${dim})`);
  }
  const activeModel = String(modelKey || "");
  const activeGraph = String(graph ?? "").trim();
  const dbName = vectorDbName(activeGraph);
  let backing = new Float32Array(0);
  let cap = 0;
  let size = 0;
  let grows = 0;
  let changes = 0;
  const keyList = [];
  const indexByKey = new Map();
  const deletedKeys = new Set();
  let loadDone = false;
  let loaded = null;
  let dbPromise = null;
  let dead = !factory;
  let disposed = false;

  function ensureCapacity(needed) {
    if (needed <= cap) return;
    let nextCap = cap > 0 ? cap : 16;
    while (nextCap < needed) nextCap *= 2;
    const next = new Float32Array(nextCap * dim);
    if (size > 0) next.set(backing.subarray(0, size * dim), 0);
    backing = next;
    cap = nextCap;
    grows += 1;
  }

  function ensureExactCapacity(needed) {
    if (needed <= cap) return;
    const next = new Float32Array(needed * dim);
    if (size > 0) next.set(backing.subarray(0, size * dim), 0);
    backing = next;
    cap = needed;
    grows += 1;
  }

  function putInMemory(key, vec) {
    const existing = indexByKey.get(key);
    if (existing !== undefined) {
      backing.set(vec, existing * dim);
      changes += 1;
      return existing;
    }
    ensureCapacity(size + 1);
    const row = size;
    backing.set(vec, row * dim);
    keyList.push(key);
    indexByKey.set(key, row);
    size += 1;
    changes += 1;
    return row;
  }

  function deleteInMemory(key) {
    const row = indexByKey.get(key);
    if (row === undefined) return false;
    const last = size - 1;
    if (row !== last) {
      const movedKey = keyList[last];
      backing.copyWithin(row * dim, last * dim, (last + 1) * dim);
      keyList[row] = movedKey;
      indexByKey.set(movedKey, row);
    }
    keyList.pop();
    indexByKey.delete(key);
    size -= 1;
    changes += 1;
    return true;
  }

  const open = () => {
    if (dead || disposed) return Promise.resolve(null);
    if (!dbPromise) {
      const pending = openVectorDb(factory, { graph: activeGraph }).then((db) => {
        if (!db) {
          if (dbPromise === pending) dbPromise = null;
          dead = true;
          return null;
        }
        const evict = () => { if (dbPromise === pending) dbPromise = null; };
        const prevVersion = db.onversionchange;
        try {
          db.onversionchange = (event) => {
            evict();
            if (typeof prevVersion === "function") prevVersion(event);
          };
          db.onclose = evict;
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
        const db = await open();
        if (!db || typeof db.transaction !== "function") { dead = true; return { ok: false }; }
        const store = db.transaction(STORE_IMAGE_VECTORS, mode).objectStore(STORE_IMAGE_VECTORS);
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

  function loadBatch(keys, vals) {
    if (disposed) return;
    const n = Math.min(keys.length, vals.length);
    let validCount = 0;
    const seen = new Set();
    for (let i = 0; i < n; i += 1) {
      const key = keys[i];
      const val = vals[i];
      if (!key || !val || typeof val !== "object" || val.m !== activeModel) continue;
      if (indexByKey.has(key) || deletedKeys.has(key) || seen.has(key)) continue;
      if (vectorNorm(val.v, dim) > 0) {
        seen.add(key);
        validCount += 1;
      }
    }
    if (!validCount) return;
    ensureExactCapacity(size + validCount);
    for (let i = 0; i < n; i += 1) {
      const key = keys[i];
      const val = vals[i];
      if (!key || !val || typeof val !== "object" || val.m !== activeModel) continue;
      if (indexByKey.has(key) || deletedKeys.has(key)) continue;
      if (writeNormalized(val.v, dim, backing, size * dim)) {
        keyList.push(key);
        indexByKey.set(key, size);
        size += 1;
        changes += 1;
      }
    }
  }

  // Reads all stored rows in one readonly transaction; rows from other models are ignored.
  function load() {
    if (!loaded) {
      loaded = (async () => {
        await withStore("readonly", async (store) => {
          if (typeof store.getAll === "function" && typeof store.getAllKeys === "function") {
            const [keysRes, valsRes] = await Promise.all([
              requestResult(store.getAllKeys()),
              requestResult(store.getAll()),
            ]);
            if (keysRes?.ok && valsRes?.ok && Array.isArray(keysRes.result) && Array.isArray(valsRes.result)) {
              loadBatch(keysRes.result, valsRes.result);
              return { ok: true };
            }
          }
          if (typeof store.openCursor === "function") {
            return new Promise((resolve) => {
              try {
                const req = store.openCursor();
                req.onsuccess = () => {
                  const cursor = req.result;
                  if (!cursor || disposed) { resolve({ ok: true }); return; }
                  const key = cursor.key;
                  const val = cursor.value;
                  if (key && val && typeof val === "object" && val.m === activeModel
                    && !indexByKey.has(key) && !deletedKeys.has(key)) {
                    const vec = asVector(val.v, dim);
                    if (vec) putInMemory(key, vec);
                  }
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
            const keysRes = await requestResult(store.getAllKeys());
            if (keysRes?.ok && Array.isArray(keysRes.result)) {
              const gets = await Promise.all(keysRes.result.map((k) => requestResult(store.get(k))));
              loadBatch(keysRes.result, gets.map((g) => (g?.ok ? g.result : null)));
            }
            return { ok: true };
          }
          return { ok: false };
        });
        loadDone = true;
        deletedKeys.clear();
        return size;
      })();
    }
    return loaded;
  }

  async function put(key, vec) {
    if (disposed) return false;
    if (!key) throw new TypeError("vector key is required");
    const storedVec = asVector(vec, dim);
    if (!storedVec) throw new RangeError(`vector must be a finite non-zero Float32Array(${dim})`);
    deletedKeys.delete(key);
    putInMemory(key, storedVec);
    void now();
    await withStore("readwrite", (store) => requestResult(store.put({ m: activeModel, v: storedVec }, key)));
    return true;
  }

  async function remove(key) {
    if (!key) return false;
    if (!loadDone) deletedKeys.add(key);
    const had = deleteInMemory(key);
    await withStore("readwrite", (store) => requestResult(store.delete(key)));
    return had;
  }

  function has(key) {
    return indexByKey.has(key);
  }

  function count() {
    return size;
  }

  function rowIndex(key) {
    const idx = indexByKey.get(key);
    return idx === undefined ? -1 : idx;
  }

  function keyAt(idx) {
    return idx >= 0 && idx < size ? keyList[idx] : null;
  }

  function keys() {
    return keyList.slice();
  }

  function get(key) {
    const idx = indexByKey.get(key);
    if (idx === undefined) return null;
    return backing.subarray(idx * dim, (idx + 1) * dim);
  }

  function matrix() {
    return backing.subarray(0, size * dim);
  }

  function dispose() {
    disposed = true;
    const opened = dbPromise;
    dbPromise = null;
    dead = true;
    if (opened) opened.then((db) => { try { db?.close?.(); } catch { /* gone */ } }, () => {});
  }

  return {
    load,
    put,
    delete: remove,
    has,
    count,
    get,
    matrix,
    keys,
    keyAt,
    rowIndex,
    capacity: () => cap,
    grows: () => grows,
    version: () => changes,
    modelKey: activeModel,
    graph: activeGraph,
    dbName,
    dim,
    dispose,
  };
}

let sharedStore = null;
let sharedStoreKey = "";
let sharedStoreRefs = 0;

// One per window: board views share the vector matrix and IndexedDB handle, counted by active users.
export function sharedImageVectorStore(options = {}) {
  const activeGraph = String(options.graph ?? "").trim();
  const key = `${activeGraph}\0${String(options.modelKey || "")}:${Number(options.dim) || DEFAULT_VECTOR_DIM}`;
  if (sharedStore && sharedStoreKey !== key) {
    const old = sharedStore;
    sharedStore = null;
    sharedStoreRefs = 0;
    try { old.dispose(); } catch { /* gone */ }
  }
  if (!sharedStore) {
    sharedStore = createImageVectorStore(options);
    sharedStoreKey = key;
  }
  return sharedStore;
}

export function acquireSharedImageVectorStore(options = {}) {
  const store = sharedImageVectorStore(options);
  sharedStoreRefs += 1;
  let released = false;
  return {
    store,
    release() {
      if (released) return;
      released = true;
      if (sharedStore !== store) return;
      sharedStoreRefs = Math.max(0, sharedStoreRefs - 1);
      if (sharedStoreRefs === 0 && sharedStore) {
        const old = sharedStore;
        sharedStore = null;
        sharedStoreKey = "";
        try { old.dispose(); } catch { /* gone */ }
      }
    },
  };
}

export function disposeSharedImageVectorStore() {
  sharedStoreRefs = 0;
  sharedStoreKey = "";
  if (!sharedStore) return;
  const old = sharedStore;
  sharedStore = null;
  try { old.dispose(); } catch { /* gone */ }
}
