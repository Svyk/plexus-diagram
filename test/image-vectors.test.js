import assert from "node:assert/strict";
import test from "node:test";

import { DIAGRAM_DB_VERSION, IMAGE_DB_VERSION } from "../src/host/diagram-db.js";
import { IMAGE_INDEX_V, MAX_VECTOR_BLOBS, VECTOR_RETRY_MS, createImageIndex } from "../src/host/image-index.js";
import {
  DEFAULT_VECTOR_DIM,
  STORE_IMAGE_VECTORS,
  VECTOR_DB,
  VECTOR_DB_VERSION,
  acquireSharedImageVectorStore,
  createImageVectorStore,
  disposeSharedImageVectorStore,
  sharedImageVectorStore,
} from "../src/host/image-vectors.js";
import { CLIP_MODEL_INFO } from "../src/model/clip/manifest.js";
import { CLIP_DIM, nearestRows, normalizeVector, topRows } from "../src/model/clip/rank.js";
import { colorPalette } from "../src/model/color.js";
import {
  IMAGE_MEANING_FLOOR,
  IMAGE_MEANING_WINDOW,
  NEUTRAL_PROMPTS,
  meanVector,
  meaningPrompt,
  searchImages,
  searchImagesByMeaning,
  similarImages,
} from "../src/model/image-search.js";

function makeDb({ noGetAll = false } = {}) {
  const db = {
    version: 0,
    txCount: 0,
    stores: new Map(),
    objectStoreNames: { contains: (name) => db.stores.has(name) },
    createObjectStore(name) {
      if (db.stores.has(name)) throw new Error(`exists ${name}`);
      db.stores.set(name, new Map());
    },
    transaction(name) {
      db.txCount += 1;
      const map = db.stores.get(name);
      if (!map) throw new Error(`missing ${name}`);
      const ask = (fn) => {
        const request = {};
        queueMicrotask(() => { request.result = fn(); request.onsuccess?.(); });
        return request;
      };
      const store = {
        get: (key) => ask(() => (map.has(key) ? map.get(key) : undefined)),
        put: (value, key) => ask(() => { map.set(key, value); return key; }),
        delete: (key) => ask(() => { map.delete(key); }),
        getAllKeys: () => ask(() => [...map.keys()]),
        openCursor: () => {
          const entries = [...map.entries()];
          let i = 0;
          const request = {};
          const step = () => queueMicrotask(() => {
            if (i >= entries.length) {
              request.result = null;
              request.onsuccess?.();
              return;
            }
            const [key, value] = entries[i++];
            request.result = { key, value, continue: step };
            request.onsuccess?.();
          });
          step();
          return request;
        },
      };
      if (!noGetAll) store.getAll = () => ask(() => [...map.values()]);
      return { objectStore: () => store };
    },
    closed: false,
    close() { db.closed = true; },
  };
  return db;
}

function fakeIDB({ noGetAll = false } = {}) {
  const dbs = new Map();
  return {
    dbs,
    seed(name, version, stores) {
      const db = makeDb({ noGetAll });
      db.version = version;
      for (const [store, entries] of Object.entries(stores)) {
        db.createObjectStore(store);
        for (const [key, value] of entries) db.stores.get(store).set(key, value);
      }
      dbs.set(name, db);
      return db;
    },
    opens: [],
    open(name, version) {
      const req = {};
      this.opens.push([name, version]);
      queueMicrotask(() => {
        let db = dbs.get(name);
        if (!db) { db = makeDb({ noGetAll }); dbs.set(name, db); }
        req.result = db;
        if (version < db.version) {
          req.error = { name: "VersionError" };
          req.onerror?.({ preventDefault() {} });
          return;
        }
        if (version > db.version) {
          db.version = version;
          req.onupgradeneeded?.();
        }
        req.onsuccess?.();
      });
      return req;
    },
  };
}

function vecAt(angle, dim = CLIP_DIM) {
  const v = new Float32Array(dim);
  v[0] = Math.cos(angle);
  v[1] = Math.sin(angle);
  return normalizeVector(v, dim);
}

function vecWithCosine(cos, dim = CLIP_DIM) {
  const v = new Float32Array(dim);
  v[0] = cos;
  v[1] = Math.sqrt(Math.max(0, 1 - cos * cos));
  return normalizeVector(v, dim);
}

const solidSample = (r, g, b, w = 400, h = 300) => {
  const rgba = new Uint8ClampedArray(64 * 64 * 4);
  for (let i = 0; i < rgba.length; i += 4) { rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255; }
  return { rgba, w, h };
};

const flush = async (n = 15) => {
  for (let i = 0; i < n; i += 1) await new Promise((r) => setTimeout(r, 2));
};

test("Section 2: vector store loads 2,000 rows in one transaction, ignores other model keys, grows by doubling, and works with rank.js", async () => {
  assert.equal(DIAGRAM_DB_VERSION, 2);
  assert.equal(IMAGE_DB_VERSION, 1);
  assert.equal(VECTOR_DB, "plexus-diagram-vectors");
  assert.equal(VECTOR_DB_VERSION, 1);
  assert.equal(DEFAULT_VECTOR_DIM, CLIP_DIM);

  const modelKey = CLIP_MODEL_INFO.key;
  const entries = [];
  for (let i = 0; i < 2000; i += 1) {
    const k = `https://img.test/${i}.png`;
    const m = i % 10 === 0 ? "old-model@rev0" : modelKey;
    entries.push([k, { m, v: vecAt((i / 2000) * Math.PI) }]);
  }

  for (const noGetAll of [false, true]) {
    const idb = fakeIDB({ noGetAll });
    const db = idb.seed(VECTOR_DB, VECTOR_DB_VERSION, { [STORE_IMAGE_VECTORS]: entries });
    const store = createImageVectorStore({ indexedDB: idb, modelKey });
    await store.load();
    assert.equal(db.txCount, 1, `expected 1 readonly transaction (noGetAll=${noGetAll}), got ${db.txCount}`);
    assert.equal(store.count(), 1800, "200 rows from another model key must be ignored");
    assert.equal(store.has("https://img.test/0.png"), false);
    assert.equal(store.has("https://img.test/1.png"), true);

    // Overwriting a key from another model replaces it in IndexedDB and adds it to memory
    await store.put("https://img.test/0.png", vecWithCosine(1));
    assert.equal(store.has("https://img.test/0.png"), true);
    assert.equal(store.count(), 1801);
    assert.equal(db.stores.get(STORE_IMAGE_VECTORS).get("https://img.test/0.png").m, modelKey);
    store.dispose();
  }

  // Appending grows by doubling and does not rebuild on every append
  const idb2 = fakeIDB();
  const store2 = createImageVectorStore({ indexedDB: idb2, modelKey });
  await store2.load();
  for (let i = 0; i < 150; i += 1) {
    await store2.put(`k-${i}`, vecAt(i * 0.01));
  }
  assert.equal(store2.count(), 150);
  assert.equal(store2.capacity(), 256);
  assert.ok(store2.grows() <= 5, `expected doubling growth (<= 5 grows for 150 items), got ${store2.grows()}`);

  // Delete keeps matrix dense and valid for rank.js
  assert.equal(await store2.delete("k-5"), true);
  assert.equal(store2.has("k-5"), false);
  assert.equal(store2.count(), 149);
  const ranked = topRows(store2.matrix(), vecAt(0), { k: 3 });
  assert.equal(ranked.length, 3);
  assert.equal(store2.keyAt(ranked[0].index), "k-0");
  const near = nearestRows(store2.matrix(), store2.rowIndex("k-10"), { k: 2 });
  assert.equal(near.length, 2);
  store2.dispose();
});

test("Section 3: setting off never creates engine or requests anything; setting on reads each picture once for palette + vector", async () => {
  // 1. Setting off: clip getter and vector store getter are never called
  let clipFactoryCalls = 0;
  let vecFactoryCalls = 0;
  const idbOff = fakeIDB();
  const idxOff = createImageIndex({
    indexedDB: idbOff,
    fetch: async () => ({ ok: true, blob: async () => new Blob(["ok"]) }),
    decode: async () => solidSample(220, 40, 40),
    vectors: () => { vecFactoryCalls += 1; return createImageVectorStore({ indexedDB: idbOff, modelKey: CLIP_MODEL_INFO.key }); },
    clip: () => { clipFactoryCalls += 1; throw new Error("must not create engine when off"); },
    settings: { colors: () => true, vectors: () => false },
    idle: (fn) => queueMicrotask(fn),
    later: (fn) => { queueMicrotask(fn); },
  });
  await idxOff.enqueue([{ key: "https://a.test/1.png", url: "https://a.test/1.png" }]);
  await flush();
  assert.equal(clipFactoryCalls, 0);
  assert.equal(vecFactoryCalls, 0);
  assert.ok(idxOff.records.get("https://a.test/1.png")?.palette);
  idxOff.dispose();

  // 2. Setting on: one read of the bytes per pass produces both palette and vector; encrypted vectors persist in IDB
  const idbOn = fakeIDB();
  const vecStore = createImageVectorStore({ indexedDB: idbOn, modelKey: CLIP_MODEL_INFO.key });
  const readCounts = new Map();
  let embedCalls = 0;
  const fakeClip = {
    async embedImage() {
      embedCalls += 1;
      return vecAt(embedCalls * 0.1);
    },
    cancel() {},
    backends: () => ({ vision: "wasm", text: null }),
  };
  const idxOn = createImageIndex({
    indexedDB: idbOn,
    fetch: async (url) => {
      readCounts.set(url, (readCounts.get(url) || 0) + 1);
      return { ok: true, blob: async () => new Blob([url]) };
    },
    decode: async () => solidSample(30, 80, 220, 640, 480),
    vectors: vecStore,
    clip: fakeClip,
    settings: { colors: () => true, vectors: () => true },
    idle: (fn) => queueMicrotask(fn),
    later: (fn) => { queueMicrotask(fn); },
  });

  const encKey = "https://firebasestorage.googleapis.com/v0/b/x/o/secret.png.enc";
  let encReads = 0;
  await idxOn.enqueue([
    { key: "https://a.test/p1.png", url: "https://a.test/p1.png" },
    { key: "https://a.test/p2.png", url: "https://a.test/p2.png" },
    { key: "https://a.test/p3.png", url: "https://a.test/p3.png" },
    { key: encKey, url: encKey, encrypted: true, bytes: async () => { encReads += 1; return new Blob(["dec"]); } },
  ]);
  await flush(30);

  assert.equal(readCounts.get("https://a.test/p1.png"), 1);
  assert.equal(readCounts.get("https://a.test/p2.png"), 1);
  assert.equal(readCounts.get("https://a.test/p3.png"), 1);
  assert.equal(encReads, 1);
  assert.equal(embedCalls, 4);
  assert.equal(vecStore.count(), 4);
  assert.equal(vecStore.has(encKey), true);
  // Encrypted vector IS persisted in IndexedDB
  const storedEnc = idbOn.dbs.get(VECTOR_DB).stores.get(STORE_IMAGE_VECTORS).get(encKey);
  assert.equal(storedEnc?.m, CLIP_MODEL_INFO.key);
  assert.equal(storedEnc?.v?.length, CLIP_DIM);
  idxOn.dispose();
  vecStore.dispose();
});

test("Section 3: back-pressure reads at most 4 pictures ahead with a slow engine, runs 1 embedding at a time, and turning off cancels & empties queue", async () => {
  const idb = fakeIDB();
  const vecStore = createImageVectorStore({ indexedDB: idb, modelKey: CLIP_MODEL_INFO.key });
  const prePal = colorPalette(solidSample(200, 30, 30).rgba);
  // Pre-seed 10 pictures that already have palettes so they go directly through the vector reader
  const items = [];
  for (let i = 0; i < 10; i += 1) {
    const url = `https://slow.test/${i}.png`;
    items.push({ key: url, url });
  }
  idb.seed("plexus-diagram-images", IMAGE_DB_VERSION, {
    "image-index": items.map((it) => [it.key, { palette: prePal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V }]),
  });

  let reads = 0;
  let activeEmbeds = 0;
  let maxConcurrentEmbeds = 0;
  let cancelCalls = 0;
  let vectorsEnabled = true;
  const gates = [];
  const fakeClip = {
    embedImage() {
      activeEmbeds += 1;
      if (activeEmbeds > maxConcurrentEmbeds) maxConcurrentEmbeds = activeEmbeds;
      return new Promise((resolve, reject) => {
        gates.push({ resolve, reject });
      }).finally(() => { activeEmbeds -= 1; });
    },
    cancel() {
      cancelCalls += 1;
      while (gates.length) {
        const err = new Error("clip aborted");
        err.name = "AbortError";
        gates.shift().reject(err);
      }
    },
    backends: () => ({ vision: "wasm", text: null }),
  };

  const idx = createImageIndex({
    indexedDB: idb,
    fetch: async () => {
      reads += 1;
      return { ok: true, blob: async () => new Blob(["x"]) };
    },
    vectors: vecStore,
    clip: fakeClip,
    settings: { colors: () => true, vectors: () => vectorsEnabled },
    idle: (fn) => queueMicrotask(fn),
    later: (fn) => { queueMicrotask(fn); },
  });

  await idx.enqueue(items);
  await flush(25);

  assert.equal(maxConcurrentEmbeds, 1, "must run at most one embedding at a time");
  assert.ok(reads <= MAX_VECTOR_BLOBS, `expected at most ${MAX_VECTOR_BLOBS} pictures read while engine is stalled, got ${reads}`);
  assert.equal(gates.length, 1);

  // Resolve 1st embedding -> stored vector stays even after turning setting off
  gates.shift().resolve(vecAt(0.2));
  await flush(15);
  assert.equal(vecStore.count(), 1);
  assert.ok(reads <= MAX_VECTOR_BLOBS + 1);

  // Turning setting off cancels the engine and empties the queue; stored vector stays
  vectorsEnabled = false;
  const stAfterOff = idx.cancelVectors();
  await flush(10);
  assert.equal(cancelCalls, 1);
  assert.equal(stAfterOff.vectorPending, 0);
  assert.equal(vecStore.count(), 1);
  idx.dispose();
  vecStore.dispose();
});

test("Section 3: per-picture failure skips for session without failing index record; engine start failure stops session and reports reason", async () => {
  const idb = fakeIDB();
  const vecStore = createImageVectorStore({ indexedDB: idb, modelKey: CLIP_MODEL_INFO.key });
  const prePal = colorPalette(solidSample(20, 200, 40).rgba);
  idb.seed("plexus-diagram-images", IMAGE_DB_VERSION, {
    "image-index": [
      ["https://e.test/good.png", { palette: prePal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V }],
      ["https://e.test/bad.png", { palette: prePal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V }],
      ["https://e.test/ok2.png", { palette: prePal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V }],
    ],
  });

  const clip1 = {
    async embedImage(blob) {
      const txt = await blob.text();
      if (txt === "bad") throw new Error("corrupt bitmap");
      return vecAt(0.5);
    },
    cancel() {},
    backends: () => ({ vision: "wasm", text: null }),
  };

  const idx1 = createImageIndex({
    indexedDB: idb,
    fetch: async (url) => ({ ok: true, blob: async () => new Blob([url.includes("bad") ? "bad" : "ok"]) }),
    vectors: vecStore,
    clip: clip1,
    settings: { colors: () => true, vectors: () => true },
    idle: (fn) => queueMicrotask(fn),
    later: (fn) => { queueMicrotask(fn); },
  });
  await idx1.enqueue([
    { key: "https://e.test/good.png", url: "https://e.test/good.png" },
    { key: "https://e.test/bad.png", url: "https://e.test/bad.png" },
    { key: "https://e.test/ok2.png", url: "https://e.test/ok2.png" },
  ]);
  await flush(30);
  assert.equal(vecStore.count(), 2);
  assert.equal(idx1.status().vectorFailed, 1);
  assert.equal(idx1.status().vectorUnavailable, "");
  assert.equal(Boolean(idx1.records.get("https://e.test/bad.png")?.failed), false, "per-picture vector failure must not mark index record failed");
  idx1.dispose();
  vecStore.dispose();

  // Engine start failure stops embedding for the session and surfaces reason in status()
  const idb2 = fakeIDB();
  const vecStore2 = createImageVectorStore({ indexedDB: idb2, modelKey: CLIP_MODEL_INFO.key });
  idb2.seed("plexus-diagram-images", IMAGE_DB_VERSION, {
    "image-index": [
      ["https://f.test/1.png", { palette: prePal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V }],
      ["https://f.test/2.png", { palette: prePal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V }],
    ],
  });
  let startAttempts = 0;
  const statuses = [];
  const brokenClip = {
    async embedImage() {
      startAttempts += 1;
      const err = new Error("sha256 mismatch for vision_model.onnx");
      err.clipStage = "start";
      throw err;
    },
    cancel() {},
    backends: () => ({ vision: null, text: null }),
  };
  const idx2 = createImageIndex({
    indexedDB: idb2,
    fetch: async () => ({ ok: true, blob: async () => new Blob(["ok"]) }),
    vectors: vecStore2,
    clip: brokenClip,
    settings: { colors: () => true, vectors: () => true },
    onProgress: (st) => statuses.push(st),
    idle: (fn) => queueMicrotask(fn),
    later: (fn) => { queueMicrotask(fn); },
  });
  await idx2.enqueue([
    { key: "https://f.test/1.png", url: "https://f.test/1.png" },
    { key: "https://f.test/2.png", url: "https://f.test/2.png" },
  ]);
  await flush(30);
  assert.equal(startAttempts, 1, "session embedding must stop after engine start failure");
  assert.match(idx2.status().vectorUnavailable, /sha256 mismatch/);
  assert.equal(idx2.status().vectorPending, 0);
  assert.ok(statuses.some((s) => /sha256 mismatch/.test(s.vectorUnavailable)));
  idx2.dispose();
  vecStore2.dispose();
});

test("Section 4 & 5b: searchImages + searchImagesByMeaning keep literal first, cut by floor & window, obey colour filter, no duplicates, and carry w/h", async () => {
  assert.equal(IMAGE_MEANING_FLOOR, 0.20);
  assert.equal(IMAGE_MEANING_WINDOW, 0.05);

  const redPal = colorPalette(solidSample(230, 20, 20).rgba);
  const bluePal = colorPalette(solidSample(20, 40, 230).rgba);
  const records = new Map([
    ["lit", { palette: redPal, w: 800, h: 600, at: 1, v: IMAGE_INDEX_V }],
    ["m1", { palette: redPal, w: 500, h: 750, at: 1, v: IMAGE_INDEX_V }],
    ["m2", { palette: redPal, w: 400, h: 400, at: 1, v: IMAGE_INDEX_V }],
    ["m_window_cut", { palette: redPal, w: 400, h: 400, at: 1, v: IMAGE_INDEX_V }],
    ["m_floor_cut", { palette: redPal, w: 400, h: 400, at: 1, v: IMAGE_INDEX_V }],
    ["m_blue", { palette: bluePal, w: 400, h: 400, at: 1, v: IMAGE_INDEX_V }],
  ]);
  const items = [
    { key: "lit", hay: "feline cat portrait", uid: "u0", string: "![](https://x/lit.png)" },
    { key: "m1", hay: "img_001", uid: "u1", string: "![](https://x/m1.png)" },
    { key: "m2", hay: "img_002", uid: "u2", string: "![](https://x/m2.png)" },
    { key: "m_window_cut", hay: "img_003", uid: "u3", string: "![](https://x/m3.png)" },
    { key: "m_floor_cut", hay: "img_004", uid: "u4", string: "![](https://x/m4.png)" },
    { key: "m_blue", hay: "img_005", uid: "u5", string: "![](https://x/m5.png)" },
  ];

  const store = createImageVectorStore({ modelKey: CLIP_MODEL_INFO.key });
  const qVec = vecWithCosine(1);
  await store.put("lit", vecWithCosine(0.30));
  await store.put("m1", vecWithCosine(0.30));
  await store.put("m2", vecWithCosine(0.26)); // within 0.05 of 0.30 -> kept
  await store.put("m_window_cut", vecWithCosine(0.24)); // > 0.20 floor, but 0.06 below 0.30 -> cut by window
  await store.put("m_floor_cut", vecWithCosine(0.15)); // below 0.20 floor -> cut
  await store.put("m_blue", vecWithCosine(0.31)); // highest cosine, but blue!

  const literal = searchImages(items, records, { text: "cat" });
  assert.deepEqual(literal.map((r) => r.key), ["lit"]);
  assert.equal(literal[0].w, 800);
  assert.equal(literal[0].h, 600);

  // Without colour filter: m_blue (0.31), m1 (0.30), m2 (0.26 >= 0.26); lit excluded (no duplicates), m_window_cut (0.24) & m_floor_cut (0.15) cut
  const meaningAll = searchImagesByMeaning(items, records, {
    text: "cat",
    queryVector: qVec,
    vectors: store,
    rank: { topRows, nearestRows },
    excludeKeys: new Set(literal.map((r) => r.key)),
  });
  assert.deepEqual(meaningAll.map((r) => r.key), ["m_blue", "m1", "m2"]);
  assert.ok(meaningAll.every((r) => r.semantic === true));
  assert.equal(meaningAll[1].w, 500);
  assert.equal(meaningAll[1].h, 750);

  // With colour word "red": m_blue is filtered out by palette; m1 (0.30) and m2 (0.26) remain
  const meaningRed = searchImagesByMeaning(items, records, {
    text: "red cat",
    queryVector: qVec,
    vectors: store,
    rank: { topRows, nearestRows },
    excludeKeys: new Set(literal.map((r) => r.key)),
  });
  assert.deepEqual(meaningRed.map((r) => r.key), ["m1", "m2"]);

  // Colour-only query produces no meaning rows
  assert.deepEqual(
    searchImagesByMeaning(items, records, { text: "red", queryVector: qVec, vectors: store }),
    [],
  );
  store.dispose();
});

test("Section 5: More like this ranks by cosine when vectors exist, palette otherwise, and mixed vectors-then-palette", async () => {
  const redPal = colorPalette(solidSample(230, 20, 20).rgba);
  const orangePal = colorPalette(solidSample(230, 120, 20).rgba);
  const bluePal = colorPalette(solidSample(20, 40, 230).rgba);

  const records = new Map([
    ["src", { palette: redPal, w: 300, h: 300, at: 1, v: IMAGE_INDEX_V }],
    ["vec_close_blue", { palette: bluePal, w: 400, h: 200, at: 1, v: IMAGE_INDEX_V }],
    ["vec_far_red", { palette: redPal, w: 500, h: 500, at: 1, v: IMAGE_INDEX_V }],
    ["pal_near_orange", { palette: orangePal, w: 200, h: 400, at: 1, v: IMAGE_INDEX_V }],
    ["pal_far_blue", { palette: bluePal, w: 600, h: 300, at: 1, v: IMAGE_INDEX_V }],
  ]);
  const items = [...records.keys()].map((key) => ({ key, hay: key }));

  // 1. No vectors -> palette order unchanged (vec_far_red nearest to red, then orange, then blues)
  const palOnly = similarImages(items, records, "src");
  assert.equal(palOnly.ok, true);
  assert.equal(palOnly.rows[0].key, "vec_far_red");
  assert.equal(palOnly.rows[1].key, "pal_near_orange");
  assert.equal(palOnly.rows[0].w, 500);
  assert.equal(palOnly.rows[0].h, 500);

  // 2. Source + two candidates have vectors, two candidates only have palettes (mixed case)
  const store = createImageVectorStore({ modelKey: CLIP_MODEL_INFO.key });
  await store.put("src", vecWithCosine(1));
  await store.put("vec_close_blue", vecWithCosine(0.95));
  await store.put("vec_far_red", vecWithCosine(0.20));

  const mixed = similarImages(items, records, "src", 40, { vectors: store, rank: { topRows, nearestRows } });
  assert.equal(mixed.ok, true);
  assert.deepEqual(
    mixed.rows.map((r) => r.key),
    ["vec_close_blue", "vec_far_red", "pal_near_orange", "pal_far_blue"],
  );
  assert.equal(mixed.rows[0].w, 400);
  assert.equal(mixed.rows[0].h, 200);

  // 3. Source with neither vector nor palette -> ok: false
  const neither = similarImages(items, records, "unknown", 40, { vectors: store, rank: { topRows, nearestRows } });
  assert.equal(neither.ok, false);
  assert.deepEqual(neither.rows, []);
  store.dispose();
});

test("WO-9a Item 12: sharedImageVectorStore is ref-counted and imageIndex.dispose() aborts only its own embedImage signal", async (t) => {
  t.after(() => disposeSharedImageVectorStore());
  disposeSharedImageVectorStore();

  const idb = fakeIDB();
  const leaseA = acquireSharedImageVectorStore({ indexedDB: idb, modelKey: CLIP_MODEL_INFO.key });
  const leaseB = acquireSharedImageVectorStore({ indexedDB: idb, modelKey: CLIP_MODEL_INFO.key });
  assert.equal(leaseA.store, leaseB.store);
  assert.equal(leaseA.store, sharedImageVectorStore({ indexedDB: idb, modelKey: CLIP_MODEL_INFO.key }));

  await leaseA.store.put("k1", vecWithCosine(0.9));
  assert.equal(leaseB.store.has("k1"), true);

  // Releasing lease A leaves the shared store alive for lease B.
  leaseA.release();
  await leaseB.store.put("k2", vecWithCosine(0.8));
  assert.equal(leaseB.store.count(), 2);

  // Releasing last lease disposes the store and clears the singleton.
  leaseB.release();
  const leaseC = acquireSharedImageVectorStore({ indexedDB: idb, modelKey: CLIP_MODEL_INFO.key });
  assert.notEqual(leaseC.store, leaseB.store);
  disposeSharedImageVectorStore();

  // imageIndex.dispose() aborts only its own embedImage signal and never calls clip.cancel().
  const idbIdx = fakeIDB();
  const prePal = colorPalette(solidSample(200, 40, 40).rgba);
  idbIdx.seed("plexus-diagram-images", IMAGE_DB_VERSION, {
    "image-index": [["https://s.test/1.png", { palette: prePal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V }]],
  });
  let cancelCalls = 0;
  let seenSignal = null;
  let startedResolve;
  const started = new Promise((r) => { startedResolve = r; });
  const sharedClip = {
    embedImage(_blob, { signal } = {}) {
      seenSignal = signal;
      startedResolve();
      return new Promise((_resolve, reject) => {
        signal?.addEventListener?.("abort", () => {
          const e = new Error("aborted");
          e.name = "AbortError";
          reject(e);
        }, { once: true });
      });
    },
    cancel() { cancelCalls += 1; },
    backends: () => ({ vision: "wasm", text: null }),
  };
  const vStore = createImageVectorStore({ indexedDB: idbIdx, modelKey: CLIP_MODEL_INFO.key });
  const idx = createImageIndex({
    indexedDB: idbIdx,
    fetch: async () => ({ ok: true, blob: async () => new Blob(["ok"]) }),
    vectors: vStore,
    clip: sharedClip,
    settings: { colors: () => true, vectors: () => true },
    idle: (fn) => queueMicrotask(fn),
    later: (fn) => { queueMicrotask(fn); },
  });
  await idx.enqueue([{ key: "https://s.test/1.png", url: "https://s.test/1.png" }]);
  await started;
  assert.ok(seenSignal);
  assert.equal(seenSignal.aborted, false);
  idx.dispose();
  assert.equal(seenSignal.aborted, true, "dispose aborts its own embedImage signal");
  assert.equal(cancelCalls, 0, "dispose must not call shared clip.cancel()");
  vStore.dispose();
});

test("WO-9a Item 13: isEngineStartError uses markers/backends, not words like 'unsupported', 'abort', or 'import'", async () => {
  const prePal = colorPalette(solidSample(200, 40, 40).rgba);
  const idb = fakeIDB();
  const vecStore = createImageVectorStore({ indexedDB: idb, modelKey: CLIP_MODEL_INFO.key });
  idb.seed("plexus-diagram-images", IMAGE_DB_VERSION, {
    "image-index": [
      ["https://m.test/unsupported.png", { palette: prePal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V }],
      ["https://m.test/import.png", { palette: prePal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V }],
      ["https://m.test/good.png", { palette: prePal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V }],
    ],
  });

  // First picture throws "unsupported image format" (contains "ort"!) and second throws "import decode error"
  // while backends().vision is live ("wasm"): neither is an engine start failure, so good.png still embeds!
  const clip = {
    async embedImage(blob) {
      const tag = await blob.text();
      if (tag === "unsupported") throw new Error("unsupported image format");
      if (tag === "import") throw new Error("import decode session init failure");
      return vecAt(0.4);
    },
    cancel() {},
    backends: () => ({ vision: "wasm", text: null }),
  };

  const idx = createImageIndex({
    indexedDB: idb,
    fetch: async (url) => ({
      ok: true,
      blob: async () => new Blob([url.includes("unsupported") ? "unsupported" : url.includes("import") ? "import" : "good"]),
    }),
    vectors: vecStore,
    clip,
    settings: { colors: () => true, vectors: () => true },
    idle: (fn) => queueMicrotask(fn),
    later: (fn) => { queueMicrotask(fn); },
  });
  await idx.enqueue([
    { key: "https://m.test/unsupported.png", url: "https://m.test/unsupported.png" },
    { key: "https://m.test/import.png", url: "https://m.test/import.png" },
    { key: "https://m.test/good.png", url: "https://m.test/good.png" },
  ]);
  await flush(30);
  assert.equal(idx.status().vectorUnavailable, "");
  assert.equal(idx.status().vectorFailed, 2);
  assert.equal(vecStore.has("https://m.test/good.png"), true);
  idx.dispose();
  vecStore.dispose();

  // fatal: true stops the session immediately.
  const idb2 = fakeIDB();
  const vecStore2 = createImageVectorStore({ indexedDB: idb2, modelKey: CLIP_MODEL_INFO.key });
  idb2.seed("plexus-diagram-images", IMAGE_DB_VERSION, {
    "image-index": [
      ["https://m.test/a.png", { palette: prePal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V }],
      ["https://m.test/b.png", { palette: prePal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V }],
    ],
  });
  let attempts = 0;
  const fatalClip = {
    async embedImage() {
      attempts += 1;
      throw Object.assign(new Error("worker OOM"), { fatal: true });
    },
    cancel() {},
    backends: () => ({ vision: "wasm", text: null }),
  };
  const idx2 = createImageIndex({
    indexedDB: idb2,
    fetch: async () => ({ ok: true, blob: async () => new Blob(["ok"]) }),
    vectors: vecStore2,
    clip: fatalClip,
    settings: { colors: () => true, vectors: () => true },
    idle: (fn) => queueMicrotask(fn),
    later: (fn) => { queueMicrotask(fn); },
  });
  await idx2.enqueue([
    { key: "https://m.test/a.png", url: "https://m.test/a.png" },
    { key: "https://m.test/b.png", url: "https://m.test/b.png" },
  ]);
  await flush(30);
  assert.equal(attempts, 1);
  assert.match(idx2.status().vectorUnavailable, /worker OOM/);
  idx2.dispose();
  vecStore2.dispose();
});

test("WO-10a L4: vectorUnavailable recovers on setting off+on, force resume, or after 5-minute cooldown", async () => {
  const prePal = colorPalette(solidSample(200, 40, 40).rgba);
  const idb = fakeIDB();
  const vecStore = createImageVectorStore({ indexedDB: idb, modelKey: CLIP_MODEL_INFO.key });
  idb.seed("plexus-diagram-images", IMAGE_DB_VERSION, {
    "image-index": [["https://l4.test/1.png", { palette: prePal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V }]],
  });

  let clock = 1_000_000;
  let vectorsOn = true;
  let shouldFail = true;
  let attempts = 0;
  const clip = {
    async embedImage() {
      attempts += 1;
      if (shouldFail) throw Object.assign(new Error("offline start"), { clipStage: "start" });
      return vecAt(0.3);
    },
    cancel() {},
    backends: () => ({ vision: shouldFail ? null : "wasm", text: null }),
  };

  const idx = createImageIndex({
    indexedDB: idb,
    fetch: async () => ({ ok: true, blob: async () => new Blob(["ok"]) }),
    vectors: vecStore,
    clip,
    settings: { colors: () => true, vectors: () => vectorsOn },
    now: () => clock,
    idle: (fn) => queueMicrotask(fn),
    later: (fn) => { queueMicrotask(fn); },
  });

  await idx.enqueue([{ key: "https://l4.test/1.png", url: "https://l4.test/1.png" }]);
  await flush(20);
  assert.equal(attempts, 1);
  assert.match(idx.status().vectorUnavailable, /offline start/);

  // Within 5 minutes: enqueue and resumeVectors do NOT retry.
  clock += VECTOR_RETRY_MS - 1000;
  await idx.resumeVectors();
  await idx.enqueue([{ key: "https://l4.test/1.png", url: "https://l4.test/1.png" }]);
  await flush(20);
  assert.equal(attempts, 1, "must not retry before 5-minute cooldown");

  // After 5 minutes: retries automatically (still failing here so we can test toggle & force).
  clock += 2000;
  await idx.resumeVectors();
  await flush(20);
  assert.equal(attempts, 2, "must retry once 5-minute cooldown elapses");
  assert.match(idx.status().vectorUnavailable, /offline start/);

  // Turning image-vectors off clears vectorUnavailable; turning back on retries right away.
  vectorsOn = false;
  const stOff = idx.cancelVectors();
  assert.equal(stOff.vectorUnavailable, "");
  vectorsOn = true;
  await idx.resumeVectors();
  await flush(20);
  assert.equal(attempts, 3, "setting off -> on must retry immediately");
  assert.match(idx.status().vectorUnavailable, /offline start/);

  // Force resume (used by window online event) clears and retries once, succeeding now.
  shouldFail = false;
  await idx.resumeVectors({ force: true });
  await flush(20);
  assert.equal(attempts, 4);
  assert.equal(idx.status().vectorUnavailable, "");
  assert.equal(vecStore.has("https://l4.test/1.png"), true);
  idx.dispose();
  vecStore.dispose();
});

test("WO-10a L5 + R2: neutral-vector bias correction drops neutral-like 0.21 vectors, keeps 0.26 match, includes literal matches in window cutoff, and leaves similarImages uncorrected", async () => {
  assert.deepEqual(NEUTRAL_PROMPTS, ["", "a picture", "an image", "text", "a page", "something"]);
  const store = createImageVectorStore({ modelKey: CLIP_MODEL_INFO.key });
  const records = new Map();
  // Basis: axis 0 = query direction, axis 1 = neutral direction, axis 2 = residual.
  const makeVec = (qPart, nPart) => {
    const v = new Float32Array(CLIP_DIM);
    v[0] = qPart;
    v[1] = nPart;
    v[2] = Math.sqrt(Math.max(0, 1 - qPart * qPart - nPart * nPart));
    return v;
  };
  const qVec = makeVec(1, 0);
  const neutralVec = meanVector([makeVec(0, 1), makeVec(0, 1)], CLIP_DIM);

  // One placeholder close to neutral (bias=0.80) scoring 0.21 raw against query; five ordinary pictures (bias=0.10).
  await store.put("placeholder", makeVec(0.21, 0.80));
  await store.put("good", makeVec(0.26, 0.10));
  for (let i = 0; i < 4; i += 1) {
    await store.put(`bg-${i}`, makeVec(0.05, 0.10));
  }
  const items = ["placeholder", "good", "bg-0", "bg-1", "bg-2", "bg-3"].map((key) => ({ key, hay: key }));

  // Without bias correction, placeholder (0.21) is above floor when good isn't present.
  const withoutGoodRaw = searchImagesByMeaning(
    items.filter((it) => it.key !== "good"),
    records,
    { text: "bar chart", queryVector: qVec, vectors: store },
  );
  assert.deepEqual(withoutGoodRaw.map((r) => r.key), ["placeholder"]);

  // With neutralVector bias correction: placeholder's corrected score drops below 0.20 and is NOT listed.
  const withoutGoodCorrected = searchImagesByMeaning(
    items.filter((it) => it.key !== "good"),
    records,
    { text: "bar chart", queryVector: qVec, neutralVector: neutralVec, vectors: store },
  );
  assert.deepEqual(withoutGoodCorrected, [], "neutral-like vector scoring 0.21 raw must not be listed");

  // Query whose best match is 0.26 keeps it under bias correction.
  const withGood = searchImagesByMeaning(items, records, {
    text: "bar chart",
    queryVector: qVec,
    neutralVector: neutralVec,
    vectors: store,
  });
  assert.deepEqual(withGood.map((r) => r.key), ["good"]);

  // R2: literal match in excludeKeys still sets `best`, cutting unrelated 0.202 picture by the 0.05 window.
  const store2 = createImageVectorStore({ modelKey: CLIP_MODEL_INFO.key });
  await store2.put("cat.png", vecWithCosine(0.31));
  await store2.put("unrelated.png", vecWithCosine(0.202));
  const r2Items = [
    { key: "cat.png", hay: "cat" },
    { key: "unrelated.png", hay: "img_9" },
  ];
  const r2Out = searchImagesByMeaning(r2Items, records, {
    text: "cat",
    queryVector: vecWithCosine(1),
    vectors: store2,
    excludeKeys: new Set(["cat.png"]),
  });
  assert.deepEqual(r2Out, [], "window cutoff must use literal match's 0.31 best score");

  // similarImages (picture to picture) is NOT bias-corrected: placeholder still ranks by raw cosine.
  const sim = similarImages(items, records, "good", 40, { vectors: store });
  assert.equal(sim.ok, true);
  assert.ok(sim.rows.some((r) => r.key === "placeholder"));
  store.dispose();
  store2.dispose();
});

test("WO-10a R1: loadBlob decodes data: URL strings for PDF figures and immediately retries invalid-image-bytes and stageless failed records", async () => {
  const PNG_DATA_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const idb = fakeIDB();
  const nowMs = 5_000_000;
  // Seed two failed records from 1 second ago (well within 7-day retry window): one "invalid image bytes", one stageless v1.
  idb.seed("plexus-diagram-images", IMAGE_DB_VERSION, {
    "image-index": [
      ["fig-1", { failed: true, stage: "fetch", reason: "invalid image bytes", at: nowMs - 1000 }],
      ["fig-old", { failed: true, reason: "old v1 failure", at: nowMs - 1000 }],
    ],
  });
  const vecStore = createImageVectorStore({ indexedDB: idb, modelKey: CLIP_MODEL_INFO.key });
  let embeddedBlobs = 0;
  const clip = {
    async embedImage(blob) {
      assert.ok(blob instanceof Blob, "embedImage must receive a Blob decoded from data: URL");
      assert.equal(blob.type, "image/png");
      embeddedBlobs += 1;
      return vecAt(0.2 * embeddedBlobs);
    },
    cancel() {},
    backends: () => ({ vision: "wasm", text: null }),
  };
  const idx = createImageIndex({
    indexedDB: idb,
    decode: async (blob) => {
      assert.ok(blob instanceof Blob);
      return solidSample(20, 120, 220, 320, 240);
    },
    vectors: vecStore,
    clip,
    settings: { colors: () => true, vectors: () => true },
    now: () => nowMs,
    idle: (fn) => queueMicrotask(fn),
    later: (fn) => { queueMicrotask(fn); },
  });

  await idx.enqueue([
    { key: "fig-1", bytes: async () => PNG_DATA_URL },
    { key: "fig-old", bytes: async () => PNG_DATA_URL },
  ]);
  await flush(30);

  assert.equal(idx.records.get("fig-1")?.failed, undefined);
  assert.ok(idx.records.get("fig-1")?.palette?.length >= 1);
  assert.equal(idx.records.get("fig-old")?.failed, undefined);
  assert.equal(vecStore.has("fig-1"), true);
  assert.equal(vecStore.has("fig-old"), true);
  assert.equal(embeddedBlobs, 2);
  idx.dispose();
  vecStore.dispose();
});

test("WO-10a R3: enqueue re-reads vectors after await; pump caps total blobs at MAX_VECTOR_BLOBS, starts vectorJob while colorQ stalls, and releases blob after embedImage", async () => {
  // 1. vectors turning off while enqueue awaits vecStore.load() queues zero vectors
  const idb1 = fakeIDB();
  const prePal = colorPalette(solidSample(200, 40, 40).rgba);
  idb1.seed("plexus-diagram-images", IMAGE_DB_VERSION, {
    "image-index": [["https://r3.test/1.png", { palette: prePal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V }]],
  });
  let vectorsOn = true;
  let releaseLoad;
  const slowStore = {
    load: () => new Promise((r) => { releaseLoad = () => r(0); }),
    has: () => false,
    count: () => 0,
    put: async () => true,
  };
  let embedCalls = 0;
  const idx1 = createImageIndex({
    indexedDB: idb1,
    fetch: async () => ({ ok: true, blob: async () => new Blob(["ok"]) }),
    vectors: slowStore,
    clip: { embedImage: async () => { embedCalls += 1; return vecAt(0.1); }, backends: () => ({ vision: "wasm" }) },
    settings: { colors: () => true, vectors: () => vectorsOn },
    idle: (fn) => queueMicrotask(fn),
    later: (fn) => { queueMicrotask(fn); },
  });
  const enqP = idx1.enqueue([{ key: "https://r3.test/1.png", url: "https://r3.test/1.png" }]);
  await flush(5);
  vectorsOn = false;
  releaseLoad();
  const st = await enqP;
  await flush(15);
  assert.equal(st.vectorPending, 0);
  assert.equal(embedCalls, 0);
  idx1.dispose();

  // 2. vectorJob starts immediately when a blob is ready while colorQ is stalled, total blobs <= MAX_VECTOR_BLOBS
  const idb2 = fakeIDB();
  const vecStore2 = createImageVectorStore({ indexedDB: idb2, modelKey: CLIP_MODEL_INFO.key });
  let stallResolve;
  const stallPromise = new Promise((r) => { stallResolve = r; });
  let embeddedWhileColorStalled = false;
  let colorStalled = false;
  let releasePut;
  const putGate = new Promise((r) => { releasePut = r; });
  const origPut = vecStore2.put.bind(vecStore2);
  let putStartedResolve;
  const putStarted = new Promise((r) => { putStartedResolve = r; });
  vecStore2.put = async (k, v) => {
    putStartedResolve();
    await putGate;
    return origPut(k, v);
  };
  const clip2 = {
    async embedImage() {
      if (colorStalled) embeddedWhileColorStalled = true;
      return vecAt(0.5);
    },
    cancel() {},
    backends: () => ({ vision: "wasm", text: null }),
  };
  const idx2 = createImageIndex({
    indexedDB: idb2,
    decode: async () => solidSample(40, 200, 40),
    vectors: vecStore2,
    clip: clip2,
    settings: { colors: () => true, vectors: () => true },
    idle: (fn) => queueMicrotask(fn),
    later: (fn) => { queueMicrotask(fn); },
  });

  await idx2.enqueue([
    { key: "fast-1", bytes: async () => new Blob(["fast"]) },
    { key: "stall-1", bytes: async () => { colorStalled = true; await stallPromise; return new Blob(["s1"]); } },
    { key: "stall-2", bytes: async () => { await stallPromise; return new Blob(["s2"]); } },
  ]);
  await putStarted;
  assert.equal(embeddedWhileColorStalled, true, "vectorJob must start as soon as a blob is ready without waiting for colorQ to drain");
  releasePut();
  stallResolve();
  await flush(25);
  assert.equal(vecStore2.has("fast-1"), true);
  idx2.dispose();
  vecStore2.dispose();

  // 3. color + vector jobs never hold more than MAX_VECTOR_BLOBS (4) blobs at once even when colorQ items already have vectors
  const idb3 = fakeIDB();
  const vecStore3 = createImageVectorStore({ indexedDB: idb3, modelKey: CLIP_MODEL_INFO.key });
  await vecStore3.put("has-vec-1", vecAt(0.1));
  await vecStore3.put("has-vec-2", vecAt(0.2));
  let heldBlobs = 0;
  let peakBlobs = 0;
  const colorGates = [];
  const embedGates = [];
  const idx3 = createImageIndex({
    indexedDB: idb3,
    decode: async () => {
      await new Promise((r) => colorGates.push(r));
      return solidSample(50, 100, 200);
    },
    vectors: vecStore3,
    clip: {
      embedImage() {
        return new Promise((r) => embedGates.push(() => { heldBlobs -= 1; r(vecAt(0.4)); }));
      },
      cancel() {},
      backends: () => ({ vision: "wasm" }),
    },
    settings: { colors: () => true, vectors: () => true },
    idle: (fn) => queueMicrotask(fn),
    later: (fn) => { queueMicrotask(fn); },
  });
  const trackedBytes = (label) => async () => {
    heldBlobs += 1;
    if (heldBlobs > peakBlobs) peakBlobs = heldBlobs;
    return new Blob([label]);
  };
  await idx3.enqueue([
    { key: "need-v-1", bytes: trackedBytes("v1") },
    { key: "need-v-2", bytes: trackedBytes("v2") },
    { key: "need-v-3", bytes: trackedBytes("v3") },
    { key: "need-v-4", bytes: trackedBytes("v4") },
    { key: "has-vec-1", bytes: trackedBytes("hv1") },
    { key: "has-vec-2", bytes: trackedBytes("hv2") },
  ]);
  // Drain first 4 color jobs into vecReadyQ/vectorJob while vectorJob stays stalled on embedGates[0].
  for (let step = 0; step < 6; step += 1) {
    await flush(5);
    while (colorGates.length) {
      colorGates.shift()();
    }
  }
  await flush(15);
  assert.ok(peakBlobs <= MAX_VECTOR_BLOBS, `expected peak held blobs <= ${MAX_VECTOR_BLOBS}, got ${peakBlobs}`);
  while (embedGates.length || colorGates.length) {
    while (embedGates.length) embedGates.shift()();
    while (colorGates.length) colorGates.shift()();
    await flush(10);
  }
  idx3.dispose();
  vecStore3.dispose();
});

test("WO-10a R4: delete() during load() does not resurrect; index.remove() purges queues, deletes before first enqueue, and blocks in-flight writes", async () => {
  // 1. image-vectors.js: delete() racing load() must not resurrect
  const idb = fakeIDB();
  idb.seed(VECTOR_DB, VECTOR_DB_VERSION, {
    [STORE_IMAGE_VECTORS]: [["k1", { m: CLIP_MODEL_INFO.key, v: vecAt(0.2) }]],
  });
  const store = createImageVectorStore({ indexedDB: idb, modelKey: CLIP_MODEL_INFO.key });
  const loadP = store.load();
  await store.delete("k1");
  await loadP;
  assert.equal(store.has("k1"), false, "deleted key must not be resurrected when load() resolves");
  store.dispose();

  // 2. image-index.js: cold remove() before store2.load() and before first enqueue() deletes vector from IDB and prevents resurrection on later load()
  const idb2 = fakeIDB();
  idb2.seed(VECTOR_DB, VECTOR_DB_VERSION, {
    [STORE_IMAGE_VECTORS]: [["pre-k", { m: CLIP_MODEL_INFO.key, v: vecAt(0.4) }]],
  });
  idb2.seed("plexus-diagram-images", IMAGE_DB_VERSION, {
    "image-index": [["pre-k", { palette: colorPalette(solidSample(200, 40, 40).rgba), w: 200, h: 200, at: 1, v: IMAGE_INDEX_V }]],
  });
  const store2 = createImageVectorStore({ indexedDB: idb2, modelKey: CLIP_MODEL_INFO.key });
  const idxBefore = createImageIndex({
    indexedDB: idb2,
    vectors: () => store2,
    settings: { colors: () => true, vectors: () => true },
  });
  await idxBefore.remove("pre-k");
  await store2.load();
  await idxBefore.load();
  assert.equal(store2.has("pre-k"), false, "cold remove() before first enqueue() must delete vector and prevent load() resurrection");
  assert.equal(idxBefore.records.has("pre-k"), false, "cold remove() before first enqueue() must delete index record");
  assert.equal(idb2.dbs.get(VECTOR_DB).stores.get(STORE_IMAGE_VECTORS).has("pre-k"), false);
  idxBefore.dispose();
  store2.dispose();

  // 3. image-index.js: remove() purges queued items and blocks in-flight vectorJob from writing back
  const idb3 = fakeIDB();
  const prePal = colorPalette(solidSample(200, 40, 40).rgba);
  idb3.seed("plexus-diagram-images", IMAGE_DB_VERSION, {
    "image-index": [
      ["k-inflight", { palette: prePal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V }],
      ["k-queued", { palette: prePal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V }],
    ],
  });
  const store3 = createImageVectorStore({ indexedDB: idb3, modelKey: CLIP_MODEL_INFO.key });
  let resolveEmbed;
  let embedStartedResolve;
  const embedStarted = new Promise((r) => { embedStartedResolve = r; });
  const embeddedKeys = [];
  const idx3 = createImageIndex({
    indexedDB: idb3,
    vectors: store3,
    clip: {
      embedImage(blob) {
        embeddedKeys.push(blob);
        embedStartedResolve();
        return new Promise((r) => { resolveEmbed = () => r(vecAt(0.7)); });
      },
      cancel() {},
      backends: () => ({ vision: "wasm" }),
    },
    settings: { colors: () => true, vectors: () => true },
    idle: (fn) => queueMicrotask(fn),
    later: (fn) => { queueMicrotask(fn); },
  });
  await idx3.enqueue([
    { key: "k-inflight", bytes: async () => new Blob(["a"]) },
    { key: "k-queued", bytes: async () => new Blob(["b"]) },
  ]);
  await embedStarted;
  await idx3.remove("k-inflight");
  await idx3.remove("k-queued");
  resolveEmbed();
  await flush(25);
  assert.equal(store3.has("k-inflight"), false, "in-flight vectorJob must not write back removed key");
  assert.equal(store3.has("k-queued"), false, "queued key removed before embedding must not be embedded");
  assert.equal(embeddedKeys.length, 1);
  idx3.dispose();
  store3.dispose();
});

test("WO-10a R5: 20,000 x 512 load allocates exact capacity, normalizes once, and scoring 5 eligible rows does not scan the matrix", async () => {
  const N = 20_000;
  const entries = new Array(N);
  const baseVec = new Float32Array(CLIP_DIM);
  baseVec[0] = 3;
  baseVec[1] = 4; // non-unit norm = 5
  for (let i = 0; i < N; i += 1) {
    entries[i] = [`k-${i}`, { m: CLIP_MODEL_INFO.key, v: baseVec }];
  }
  const idb = fakeIDB();
  idb.seed(VECTOR_DB, VECTOR_DB_VERSION, { [STORE_IMAGE_VECTORS]: entries });
  const store = createImageVectorStore({ indexedDB: idb, modelKey: CLIP_MODEL_INFO.key });
  await store.load();

  assert.equal(store.count(), N);
  assert.equal(store.capacity(), N, "load() must allocate exact capacity (20,000, not 32,768)");
  // Stored vector is unit-normalized once on load (3/5 = 0.6, 4/5 = 0.8)
  const v0 = store.get("k-0");
  assert.ok(Math.abs(v0[0] - 0.6) < 1e-5);
  assert.ok(Math.abs(v0[1] - 0.8) < 1e-5);

  // Verify scoring 5 eligible rows does NOT touch ineligible rows (5..19999) in store.matrix().
  const mat = store.matrix();
  const eligibleBound = 5 * CLIP_DIM;
  const guardedMatrix = new Proxy(mat, {
    get(target, prop, receiver) {
      if (typeof prop === "string") {
        const idx = Number(prop);
        if (Number.isInteger(idx) && idx >= eligibleBound) {
          throw new Error(`must not read ineligible matrix index ${idx}`);
        }
      }
      const val = Reflect.get(target, prop, target);
      return typeof val === "function" ? val.bind(target) : val;
    },
  });
  const guardedStore = { ...store, matrix: () => guardedMatrix };
  const five = [0, 1, 2, 3, 4].map((i) => ({ key: `k-${i}`, hay: `img ${i}` }));
  const qVec = new Float32Array(CLIP_DIM);
  qVec[0] = 0.6;
  qVec[1] = 0.8;

  const meaningNoBias = searchImagesByMeaning(five, new Map(), {
    text: "chart",
    queryVector: qVec,
    vectors: guardedStore,
  });
  assert.equal(meaningNoBias.length, 5);
  assert.ok(meaningNoBias[0].meaningScore > 0.99);

  const sim = similarImages(five, new Map(), "k-0", 40, { vectors: guardedStore });
  assert.equal(sim.ok, true);
  assert.equal(sim.rows.length, 4);

  // Production path with neutralVector: first call builds bias cache over the clean matrix;
  // a second query reuses the cached biases without rescanning ineligible rows.
  const neutralVec = new Float32Array(CLIP_DIM);
  neutralVec[2] = 1;
  const meaningWithBias1 = searchImagesByMeaning(five, new Map(), {
    text: "chart",
    queryVector: qVec,
    neutralVector: neutralVec,
    vectors: store,
  });
  assert.equal(meaningWithBias1.length, 5);
  assert.ok(Number.isFinite(meaningWithBias1[0].meaningScore) && meaningWithBias1[0].meaningScore > 0.99);

  // Poison ineligible row AFTER bias cache is warm: cached query must still read only rows 0..4.
  mat[(N - 1) * CLIP_DIM] = NaN;
  const meaningWithBias2 = searchImagesByMeaning(five, new Map(), {
    text: "diagram",
    queryVector: qVec,
    neutralVector: neutralVec,
    vectors: store,
  });
  assert.equal(meaningWithBias2.length, 5);
  assert.ok(Number.isFinite(meaningWithBias2[0].meaningScore) && meaningWithBias2[0].meaningScore > 0.99);
  store.dispose();
});

test("WO-10a R9 + L6 + R12: pages applies only to figures, failed records stay out of meaning and similar, similarImages flags failed source, meaningPrompt keeps colours and strips operators", async () => {
  const store = createImageVectorStore({ modelKey: CLIP_MODEL_INFO.key });
  await store.put("img-good", vecWithCosine(0.30));
  await store.put("img-dead", vecWithCosine(0.32));
  await store.put("fig-p2", vecWithCosine(0.29));
  await store.put("fig-p9", vecWithCosine(0.29));
  const pal = colorPalette(solidSample(20, 40, 220).rgba);
  const records = new Map([
    ["img-good", { palette: pal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V }],
    ["img-dead", { failed: true, stage: "dead", reason: "link no longer works", at: 1 }],
    ["fig-p2", { palette: pal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V }],
    ["fig-p9", { palette: pal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V }],
  ]);
  const items = [
    { key: "img-good", kind: "image", hay: "diagram" },
    { key: "img-dead", kind: "image", hay: "broken" },
    { key: "fig-p2", kind: "figure", page: 2, hay: "fig 2" },
    { key: "fig-p9", kind: "figure", page: 9, hay: "fig 9" },
  ];

  // R9: pages="1-3" keeps graph image img-good and fig-p2, drops fig-p9, and excludes failed img-dead.
  const hits = searchImagesByMeaning(items, records, {
    text: "diagram",
    pages: "1-3",
    queryVector: vecWithCosine(1),
    vectors: store,
  });
  assert.deepEqual(hits.map((r) => r.key), ["img-good", "fig-p2"]);

  // R9: similarImages leaves out failed candidates even when they have a stored vector.
  const simGood = similarImages(items, records, "img-good", 40, { vectors: store });
  assert.equal(simGood.ok, true);
  assert.equal(simGood.rows.some((r) => r.key === "img-dead"), false);

  // L6: failed source returns { ok: false, failed: true, rows: [] }; literal search marks failed row.
  const simDead = similarImages(items, records, "img-dead", 40, { vectors: store });
  assert.deepEqual(simDead, { ok: false, failed: true, rows: [] });
  const lit = searchImages(items, records, { text: "broken" });
  assert.equal(lit.length, 1);
  assert.equal(lit[0].failed, true);

  // R12: meaningPrompt keeps colour words and strips #tag, #[[tag]], -word, -"phrase", page ranges.
  assert.equal(meaningPrompt("black cat"), "black cat");
  assert.equal(meaningPrompt("#lab red car -toy p. 2-4"), "red car p. 2-4");
  assert.equal(meaningPrompt('#[[My Tag]] blue bird -"bad wolf" pages 3-8'), "blue bird pages 3-8");
  assert.equal(meaningPrompt("orange tree 4-6"), "orange tree 4-6");
  assert.equal(meaningPrompt("chart 2024"), "chart 2024");
  for (const t of ["p53 protein", "page 3 header", "growth 2019-2020", "step 3-4 diagram"]) {
    assert.equal(meaningPrompt(t), t);
  }
  assert.equal(meaningPrompt("chart -draft"), "chart");
  assert.equal(meaningPrompt('"bar chart" blue'), "bar chart blue");
  store.dispose();
});

test("WO-10a R10: vectorJob skips when engine/store missing, versionchange transaction error reopens DB once, and put() after dispose() returns false", async () => {
  // 1. vectorJob with no engine marks item skipped so a second enqueue does not re-read it
  const idb = fakeIDB();
  const prePal = colorPalette(solidSample(200, 40, 40).rgba);
  idb.seed("plexus-diagram-images", IMAGE_DB_VERSION, {
    "image-index": [["k-no-eng", { palette: prePal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V }]],
  });
  const vecStore = createImageVectorStore({ indexedDB: idb, modelKey: CLIP_MODEL_INFO.key });
  let reads = 0;
  const idx = createImageIndex({
    indexedDB: idb,
    vectors: vecStore,
    clip: () => null,
    settings: { colors: () => true, vectors: () => true },
    idle: (fn) => queueMicrotask(fn),
    later: (fn) => { queueMicrotask(fn); },
  });
  const item = { key: "k-no-eng", bytes: async () => { reads += 1; return new Blob(["x"]); } };
  await idx.enqueue([item]);
  await flush(20);
  assert.equal(reads, 1);
  await idx.enqueue([item]);
  await flush(20);
  assert.equal(reads, 1, "item skipped when engine is null must not be re-read on next enqueue");
  idx.dispose();
  vecStore.dispose();

  // 2. Transaction error after versionchange reopens DB once and succeeds
  const idb2 = fakeIDB();
  const db1 = idb2.seed(VECTOR_DB, VECTOR_DB_VERSION, { [STORE_IMAGE_VECTORS]: [] });
  const origTx = db1.transaction.bind(db1);
  let failNextTx = false;
  db1.transaction = (...args) => {
    if (failNextTx) {
      failNextTx = false;
      throw new Error("InvalidStateError: database closing");
    }
    return origTx(...args);
  };
  const store2 = createImageVectorStore({ indexedDB: idb2, modelKey: CLIP_MODEL_INFO.key });
  await store2.load();
  const opensBefore = idb2.opens.length;
  // Simulate versionchange closing connection, then a transaction throwing on the stale handle.
  failNextTx = true;
  assert.equal(await store2.put("k-reopen", vecAt(0.3)), true);
  assert.equal(idb2.opens.length, opensBefore + 1, "store must reopen DB once after transaction error");
  assert.ok(db1.stores.get(STORE_IMAGE_VECTORS).has("k-reopen"));

  // 3. put() after dispose() does nothing and returns false
  store2.dispose();
  assert.equal(await store2.put("k-after", vecAt(0.5)), false);
  assert.equal(store2.has("k-after"), false);
});

test("WO-10d: store version() rises on every matrix change except a delete of an absent key", async () => {
  const store = createImageVectorStore({ modelKey: CLIP_MODEL_INFO.key });
  const v0 = store.version();
  await store.put("a", vecWithCosine(0.3));
  const v1 = store.version();
  assert.ok(v1 > v0, "put of a new key");
  await store.put("a", vecWithCosine(0.4));
  const v2 = store.version();
  assert.ok(v2 > v1, "put over an existing key");
  await store.delete("a");
  const v3 = store.version();
  assert.ok(v3 > v2, "delete of a present key");
  await store.delete("a");
  assert.equal(store.version(), v3, "delete of an absent key");
  store.dispose();
});

test("WO-10d: bias table rebuilds after delete plus put leaves the row count unchanged", async () => {
  const store = createImageVectorStore({ modelKey: CLIP_MODEL_INFO.key });
  const makeVec = (qPart, nPart) => {
    const v = new Float32Array(CLIP_DIM);
    v[0] = qPart;
    v[1] = nPart;
    v[2] = Math.sqrt(Math.max(0, 1 - qPart * qPart - nPart * nPart));
    return v;
  };
  const qVec = makeVec(1, 0);
  const neutralVec = meanVector([makeVec(0, 1), makeVec(0, 1)], CLIP_DIM);
  await store.put("B", makeVec(0.05, 0.10));
  await store.put("A", makeVec(0.21, 0.80));
  const search = (keys) => searchImagesByMeaning(
    keys.map((key) => ({ key, hay: key })),
    new Map(),
    { text: "bar chart", queryVector: qVec, neutralVector: neutralVec, vectors: store },
  );
  search(["A", "B"]);
  await store.delete("A");
  await store.put("C", makeVec(0.30, 0.10));
  assert.equal(store.count(), 2);
  assert.deepEqual(search(["B", "C"]).map((r) => r.key), ["C"]);
  store.dispose();
});

test("WO-15 S4 (MF 5): vectors are isolated per graph in plexus-diagram-vectors:<graph> and shared store keys by graph", async () => {
  const idb = fakeIDB();
  const makeVec = (qPart, nPart) => {
    const v = new Float32Array(CLIP_DIM);
    v[0] = qPart;
    v[1] = nPart;
    v[2] = Math.sqrt(Math.max(0, 1 - qPart * qPart - nPart * nPart));
    return v;
  };
  const qVec = makeVec(1, 0);
  const neutralVec = meanVector([makeVec(0, 1), makeVec(0, 1)], CLIP_DIM);

  // Without graph option: keeps default database name "plexus-diagram-vectors".
  const defaultStore = createImageVectorStore({ indexedDB: idb, modelKey: CLIP_MODEL_INFO.key });
  await defaultStore.load();
  await defaultStore.put("default-k", makeVec(0.5, 0));
  assert.equal(idb.dbs.has(VECTOR_DB), true);
  defaultStore.dispose();

  // Graph A: opens "plexus-diagram-vectors:graphA" and seeds low-bias vectors.
  const storeA = createImageVectorStore({ indexedDB: idb, modelKey: CLIP_MODEL_INFO.key, graph: "graphA" });
  await storeA.load();
  for (let i = 0; i < 50; i += 1) {
    await storeA.put(`a-${i}`, makeVec(0.1, -0.30));
  }
  assert.equal(idb.dbs.has(`${VECTOR_DB}:graphA`), true);
  assert.equal(storeA.count(), 50);
  storeA.dispose();

  // Graph B on the same origin/IDB: starts empty (0 vectors, does not see Graph A's vectors or bias).
  const storeB = createImageVectorStore({ indexedDB: idb, modelKey: CLIP_MODEL_INFO.key, graph: "graphB" });
  await storeB.load();
  assert.equal(idb.dbs.has(`${VECTOR_DB}:graphB`), true);
  assert.equal(storeB.count(), 0, "Graph B must not see Graph A's vectors");

  // One image in Graph B with dot=0.22, bias=0.15 must stay above 0.20 (not dragged below 0.20 by Graph A's meanBias=-0.30).
  await storeB.put("b-1", makeVec(0.22, 0.15));
  const foundB = searchImagesByMeaning(
    [{ key: "b-1", hay: "diagram" }],
    new Map(),
    { text: "sunset", queryVector: qVec, neutralVector: neutralVec, vectors: storeB },
  );
  assert.deepEqual(foundB.map((r) => r.key), ["b-1"]);
  storeB.dispose();

  // acquireSharedImageVectorStore includes graph in its shared key and switches DB cleanly.
  disposeSharedImageVectorStore();
  const leaseA = acquireSharedImageVectorStore({ indexedDB: idb, modelKey: CLIP_MODEL_INFO.key, graph: "graphA" });
  await leaseA.store.load();
  assert.equal(leaseA.store.count(), 50);
  const leaseB = acquireSharedImageVectorStore({ indexedDB: idb, modelKey: CLIP_MODEL_INFO.key, graph: "graphB" });
  assert.notEqual(leaseB.store, leaseA.store, "different graphs must not share the same vector store");
  await leaseB.store.load();
  assert.equal(leaseB.store.count(), 1);
  assert.equal(leaseB.store.has("b-1"), true);
  leaseB.release();
  disposeSharedImageVectorStore();
});

test("WO-15 S6 (SF 3): releasing a stale shared vector store lease does not decrement or dispose the current shared store", async () => {
  const idb = fakeIDB();
  disposeSharedImageVectorStore();

  // Case 1: swap by modelKey (or graph), then release the old lease -> new store must stay alive.
  const oldLease = acquireSharedImageVectorStore({ indexedDB: idb, modelKey: "model-1", graph: "g1" });
  const newLease = acquireSharedImageVectorStore({ indexedDB: idb, modelKey: "model-2", graph: "g1" });
  assert.notEqual(oldLease.store, newLease.store);
  oldLease.release();
  assert.equal(await newLease.store.put("still-alive", vecAt(0.2)), true, "releasing old lease must not dispose swapped store");
  newLease.release();

  // Case 2: disposeSharedImageVectorStore(), acquire a fresh store, then release the stale lease -> fresh store must stay alive.
  const staleLease = acquireSharedImageVectorStore({ indexedDB: idb, modelKey: "model-2", graph: "g1" });
  disposeSharedImageVectorStore();
  const freshLease = acquireSharedImageVectorStore({ indexedDB: idb, modelKey: "model-2", graph: "g1" });
  assert.notEqual(staleLease.store, freshLease.store);
  staleLease.release();
  assert.equal(await freshLease.store.put("fresh-alive", vecAt(0.3)), true, "releasing pre-dispose lease must not dispose fresh store");
  freshLease.release();
  disposeSharedImageVectorStore();
});
