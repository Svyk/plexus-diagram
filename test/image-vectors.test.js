import assert from "node:assert/strict";
import test from "node:test";

import { DIAGRAM_DB_VERSION, IMAGE_DB_VERSION } from "../src/host/diagram-db.js";
import { IMAGE_INDEX_V, MAX_VECTOR_BLOBS, createImageIndex } from "../src/host/image-index.js";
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
  await store.put("lit", vecWithCosine(0.95));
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
