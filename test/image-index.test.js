import assert from "node:assert/strict";
import test from "node:test";

import { DIAGRAM_DB, DIAGRAM_DB_VERSION, IMAGE_DB, STORE_IMAGE_INDEX, openDiagramDb, openImageDb } from "../src/host/diagram-db.js";
import {
  ENC_THUMB_MAX_BYTES,
  ENC_THUMB_MAX_COUNT,
  ENC_THUMB_MAX_SIDE,
  ENC_THUMB_QUALITY,
  clearSharedEncThumbs,
  createEncThumbCache,
  makeEncThumb,
  sharedEncThumbs,
} from "../src/host/enc-thumbs.js";
import {
  DEAD_RETRY_MS,
  ENC_BLOBS_MAX_TOTAL_BYTES,
  ENC_BLOB_MAX_BYTES,
  IMAGE_INDEX_V,
  OCR_MIN_H,
  OCR_MIN_W,
  RETRY_MS,
  createImageIndex,
  fetchViaProxy,
  imageFeedItem,
  isEncryptedUploadUrl,
  isProxyableUrl,
  localImagePath,
} from "../src/host/image-index.js";
import { createHost } from "../src/host/roam.js";
import { createImageVectorStore } from "../src/host/image-vectors.js";
import { colorPalette, colorQuery, colorScore } from "../src/model/color.js";
import { searchImages } from "../src/model/image-search.js";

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

const solid = (r, g, b) => {
  const px = new Uint8ClampedArray(64 * 64 * 4);
  for (let i = 0; i < px.length; i += 4) px.set([r, g, b, 255], i);
  return px;
};
const colors = { "https://x.test/red.png": [224, 32, 32], "https://x.test/blue.png": [32, 96, 224] };
const settle = async (index) => {
  for (let i = 0; i < 200; i += 1) {
    await new Promise((r) => setTimeout(r, 2));
    if (!index.status().busy) return;
  }
  throw new Error("index never settled");
};

function fakeImageClass(behavior) {
  return class FakeImage {
    set src(url) {
      this._src = url;
      if (!url) return;
      const mode = typeof behavior === "function" ? behavior(url) : behavior;
      if (mode === "load") queueMicrotask(() => this.onload?.());
      else if (mode === "error") queueMicrotask(() => this.onerror?.(new Error("broken")));
      // "hang" leaves both unset so timeout fires.
    }
    get src() { return this._src || ""; }
  };
}

function rig({
  idb = fakeIDB(),
  sizes = {},
  ocr = null,
  readText = false,
  proxyRead = () => false,
  proxyUrl = null,
  Image: ImageImpl = fakeImageClass("load"),
  probeTimeoutMs = 25,
  thumbs = null,
  now = () => Date.now(),
  failUrls = [],
  httpErrors = {},
  ocrCap,
  helperText = null,
  online = () => true,
} = {}) {
  const log = { fetches: [], live: 0, peak: 0 };
  const index = createImageIndex({
    indexedDB: idb,
    now,
    online,
    Image: ImageImpl,
    probeTimeoutMs,
    proxyUrl,
    thumbs,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async (url, opts) => {
      log.fetches.push([url, opts?.mode]);
      log.live += 1;
      log.peak = Math.max(log.peak, log.live);
      await new Promise((r) => setTimeout(r, 3));
      log.live -= 1;
      if (httpErrors[url]) return { ok: false, status: httpErrors[url], blob: async () => new Blob([]) };
      if (failUrls.includes(url)) throw new TypeError("CORS");
      return { ok: true, blob: async () => ({ url }) };
    },
    decode: async (blob) => ({ rgba: solid(...(colors[blob.url] || [0, 200, 0])), ...(sizes[blob.url] || { w: 640, h: 480 }) }),
    decodeFull: async (blob) => ({ rgb: new Uint8Array(12), width: 2, height: 2, ...(sizes[blob.url] || { w: 640, h: 480 }) }),
    ocr,
    helperText,
    settings: {
      colors: () => true,
      readText: () => readText,
      proxyRead: typeof proxyRead === "function" ? proxyRead : () => proxyRead,
    },
    ocrCap,
  });
  return { index, log, idb };
}

test("the shared DB stays at version 2 and the image index has its own database", async () => {
  assert.equal(DIAGRAM_DB_VERSION, 2);
  const idb = fakeIDB();
  const old = idb.seed(DIAGRAM_DB, 2, { covers: [["c", { hash: "h" }]], parse: [["p", { sha256: "s" }]], "parse-images": [], "parse-index": [] });
  const db = await openDiagramDb(idb);
  assert.equal(db, old);
  assert.equal(db.version, 2);
  assert.ok(!db.stores.has(STORE_IMAGE_INDEX));
  const fresh = fakeIDB();
  const made = await openDiagramDb(fresh);
  assert.deepEqual([...made.stores.keys()].sort(), ["covers", "parse", "parse-images", "parse-index"]);
  const images = await openImageDb(fresh);
  assert.deepEqual([...images.stores.keys()], [STORE_IMAGE_INDEX]);
});

test("image-index uses its own database and never opens plexus-diagram above version 2", async () => {
  const idb = fakeIDB();
  const shared = idb.seed(DIAGRAM_DB, 2, { covers: [], parse: [], "parse-images": [], "parse-index": [] });
  const r = rig({ idb });
  await r.index.enqueue([{ key: "https://x.test/red.png", url: "https://x.test/red.png" }]);
  await settle(r.index);
  assert.ok(idb.dbs.get(IMAGE_DB).stores.get(STORE_IMAGE_INDEX).size >= 1);
  assert.equal(shared.version, 2);
  assert.ok(!shared.stores.has(STORE_IMAGE_INDEX));
  assert.ok(idb.opens.every(([name, version]) => name === IMAGE_DB && version === 1));
  r.index.dispose();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(idb.dbs.get(IMAGE_DB).closed, true);
});

test("a connection closes itself on versionchange", async () => {
  const idb = fakeIDB();
  const db = await openDiagramDb(idb);
  assert.equal(typeof db.onversionchange, "function");
  assert.equal(db.closed, false);
  db.onversionchange();
  assert.equal(db.closed, true);
  const images = await openImageDb(idb);
  images.onversionchange();
  assert.equal(images.closed, true);
});

test("a VersionError reopens the database without a version when it has the stores", async () => {
  const idb = fakeIDB();
  const ahead = idb.seed(DIAGRAM_DB, 3, { covers: [], parse: [], "parse-images": [], "parse-index": [], "image-index": [] });
  const db = await openDiagramDb(idb);
  assert.equal(db, ahead);
  assert.deepEqual(idb.opens, [[DIAGRAM_DB, 2], [DIAGRAM_DB, undefined]]);
  const bare = fakeIDB();
  bare.seed(DIAGRAM_DB, 3, { covers: [] });
  assert.equal(await openDiagramDb(bare), null);
});

test("indexes colours, persists, and does not fetch twice", async () => {
  const idb = fakeIDB();
  const a = rig({ idb });
  await a.index.enqueue([{ key: "https://x.test/red.png", url: "https://x.test/red.png" }, { key: "https://x.test/blue.png", url: "https://x.test/blue.png" }]);
  await settle(a.index);
  const red = a.index.records.get("https://x.test/red.png");
  assert.ok(colorScore(red.palette, colorQuery("red")) > 0.5);
  assert.equal(red.w, 640);
  assert.equal(red.text, undefined);
  assert.deepEqual(a.log.fetches.map((f) => f[1]), ["cors", "cors"]);
  const b = rig({ idb });
  await b.index.enqueue([{ key: "https://x.test/red.png", url: "https://x.test/red.png" }]);
  await settle(b.index);
  assert.equal(b.log.fetches.length, 0);
  assert.ok(colorScore(b.index.records.get("https://x.test/red.png").palette, colorQuery("red")) > 0.5);
  assert.equal(idb.dbs.get(IMAGE_DB).stores.get(STORE_IMAGE_INDEX).size, 2);
});

test("at most two fetches at once", async () => {
  const r = rig();
  const items = Array.from({ length: 9 }, (_, i) => ({ key: `u${i}`, url: `u${i}` }));
  await r.index.enqueue(items);
  await settle(r.index);
  assert.equal(r.index.records.size, 9);
  assert.ok(r.log.peak <= 2, `peak ${r.log.peak}`);
});

test("a failed fetch is recorded and skipped for 7 days", async () => {
  let t = 1000;
  const r = rig({ failUrls: ["bad"], now: () => t });
  const item = { key: "bad", url: "bad" };
  await r.index.enqueue([item]);
  await settle(r.index);
  assert.equal(r.index.records.get("bad").failed, true);
  assert.equal(r.log.fetches.length, 1);
  t += RETRY_MS - 10;
  await r.index.enqueue([item]);
  await settle(r.index);
  assert.equal(r.log.fetches.length, 1);
  t += 20;
  await r.index.enqueue([item]);
  await settle(r.index);
  assert.equal(r.log.fetches.length, 2);
});

test("figure bytes index without a fetch", async () => {
  const r = rig();
  await r.index.enqueue([{ key: "sha/f1", bytes: async () => new Uint8Array([1, 2, 3]) }]);
  await settle(r.index);
  assert.equal(r.log.fetches.length, 0);
  assert.ok(r.index.records.get("sha/f1").palette.length >= 1);
});

test("typing pauses indexing until 600 ms of quiet", async () => {
  let t = 0;
  const r = rig({ now: () => t });
  r.index.pause();
  await r.index.enqueue([{ key: "u1", url: "u1" }]);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(r.log.fetches.length, 0);
  assert.equal(r.index.status().pending, 1);
  t += 700;
  await settle(r.index);
  assert.equal(r.log.fetches.length, 1);
});

test("enqueue does no work synchronously", async () => {
  const r = rig();
  const p = r.index.enqueue([{ key: "u1", url: "u1" }]);
  assert.equal(r.log.fetches.length, 0);
  await p;
  assert.equal(r.log.fetches.length, 0);
  await settle(r.index);
});

test("text reading is off by default and never starts without cached models", async () => {
  const reads = [];
  const ready = { readImageText: async (img) => { reads.push(img); return "Revenue 2026"; } };
  const off = rig({ ocr: ready, readText: false });
  await off.index.enqueue([{ key: "a", url: "a" }]);
  await settle(off.index);
  assert.equal(reads.length, 0);
  assert.equal(off.index.records.get("a").text, undefined);

  const cold = rig({ ocr: { readImageText: async () => null }, readText: true });
  await cold.index.enqueue([{ key: "a", url: "a" }, { key: "b", url: "b" }]);
  await settle(cold.index);
  assert.equal(cold.index.records.get("a").text, undefined);
  assert.ok(cold.index.records.get("a").palette);
});

test("text reading: one at a time, large images only, capped per session, resumable", async () => {
  let live = 0;
  let peak = 0;
  const reads = [];
  const ocr = {
    readImageText: async () => {
      live += 1; peak = Math.max(peak, live);
      reads.push(1);
      await new Promise((r) => setTimeout(r, 3));
      live -= 1;
      return "Revenue 2026";
    },
  };
  const sizes = { small: { w: OCR_MIN_W - 1, h: 400 }, flat: { w: 900, h: OCR_MIN_H - 1 } };
  const idb = fakeIDB();
  const keys = ["small", "flat", ...Array.from({ length: 5 }, (_, i) => `big${i}`)];
  const r = rig({ idb, sizes, ocr, readText: true, ocrCap: 3 });
  await r.index.enqueue(keys.map((k) => ({ key: k, url: k })));
  await settle(r.index);
  assert.equal(peak, 1);
  assert.equal(reads.length, 3);
  assert.equal(r.index.records.get("small").text, "");
  const done = keys.filter((k) => r.index.records.get(k).text === "Revenue 2026");
  assert.equal(done.length, 3);
  const next = rig({ idb, sizes, ocr, readText: true, ocrCap: 3 });
  await next.index.enqueue(keys.map((k) => ({ key: k, url: k })));
  await settle(next.index);
  assert.equal(reads.length, 5);
  assert.equal(keys.filter((k) => next.index.records.get(k).text === "Revenue 2026").length, 5);
  assert.equal(next.log.fetches.filter((f) => f[0] === "big0").length, 0);
});

test("localImagePath keeps a file path and skips web urls", () => {
  assert.equal(localImagePath("file:///Users/me/lab%20note.png"), "/Users/me/lab note.png");
  assert.equal(localImagePath("/Users/me/scan.png"), "/Users/me/scan.png");
  assert.equal(localImagePath("https://x.test/a.png"), "");
  assert.equal(localImagePath("blob:https://roamresearch.com/abc"), "");
});

test("a local path is read by the helper even when in-browser text is off", async () => {
  const reads = [];
  const asked = [];
  const r = rig({
    readText: false,
    ocr: { readImageText: async () => { reads.push(1); return "browser"; } },
    helperText: async (path) => { asked.push(path); return "lab notebook"; },
  });
  await r.index.enqueue([{ key: "file:///Users/me/a.png", url: "file:///Users/me/a.png", path: "/Users/me/a.png" }]);
  await settle(r.index);
  const rec = r.index.records.get("file:///Users/me/a.png");
  assert.deepEqual(asked, ["/Users/me/a.png"]);
  assert.equal(reads.length, 0);
  assert.equal(rec.text, "lab notebook");
  assert.equal(rec.failed, undefined);
  assert.ok(rec.palette);
  await r.index.enqueue([{ key: "file:///Users/me/a.png", url: "file:///Users/me/a.png", path: "/Users/me/a.png" }]);
  await settle(r.index);
  assert.equal(asked.length, 1);
});

test("a helper that has no image route stores empty text and leaves colour searchable", async () => {
  const r = rig({
    readText: true,
    ocr: { readImageText: async () => "browser" },
    helperText: async () => null,
  });
  await r.index.enqueue([{ key: "p", url: "https://x.test/red.png", path: "/tmp/red.png" }]);
  await settle(r.index);
  const rec = r.index.records.get("p");
  assert.equal(rec.text, "");
  assert.equal(rec.failed, undefined);
  assert.ok(rec.palette);
  const thrown = rig({ helperText: async () => { throw new Error("down"); } });
  await thrown.index.enqueue([{ key: "q", url: "https://x.test/blue.png", path: "/tmp/blue.png" }]);
  await settle(thrown.index);
  assert.equal(thrown.index.records.get("q").text, "");
  assert.equal(thrown.index.records.get("q").failed, undefined);
  const web = rig({ helperText: async () => { throw new Error("should not run"); } });
  await web.index.enqueue([{ key: "https://x.test/red.png", url: "https://x.test/red.png" }]);
  await settle(web.index);
  assert.equal(web.index.records.get("https://x.test/red.png").text, undefined);
});

test("encrypted graphs decrypt only .enc uploads via getFile; plain firebasestorage uploads and unencrypted graphs stay on fetch", async () => {
  const fbEncUrl = "https://firebasestorage.googleapis.com/v0/b/firescript/o/imgs%2Fapp%2Fg%2Fred.png.enc?alt=media";
  const fbPlainUrl = "https://firebasestorage.googleapis.com/v0/b/firescript/o/imgs%2Fapp%2Fg%2Fplain.png?alt=media";
  const encUrl = "https://cdn.example/uploads/blue.png.enc?token=1";
  const extUrl = "https://x.test/red.png";
  assert.equal(isEncryptedUploadUrl(fbEncUrl), true);
  assert.equal(isEncryptedUploadUrl(fbPlainUrl), false);
  assert.equal(isEncryptedUploadUrl(encUrl), true);
  assert.equal(isEncryptedUploadUrl(extUrl), false);

  const gotFiles = [];
  const fetched = [];
  const decodedBlobs = [];
  const fileMap = new Map([
    [fbEncUrl, new File([new Uint8Array([1, 2, 3])], "red.png", { type: "image/png" })],
    [encUrl, new Blob([new Uint8Array([4, 5, 6])], { type: "image/png" })],
  ]);
  const getFile = async (url) => { gotFiles.push(url); return fileMap.get(url) || null; };

  const idx = createImageIndex({
    indexedDB: fakeIDB(),
    thumbs: null,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async (url) => { fetched.push(url); return { ok: true, blob: async () => new Blob([new Uint8Array([9])], { type: "image/png" }) }; },
    decode: async (blob) => {
      decodedBlobs.push(blob);
      assert.ok(blob instanceof Blob);
      return { rgba: solid(224, 32, 32), w: 400, h: 300 };
    },
    settings: { colors: () => true, readText: () => false },
  });

  const encFeed = [fbEncUrl, fbPlainUrl, encUrl, extUrl].map((url) => imageFeedItem({ key: url, url }, { encrypted: true, getFile }));
  await idx.enqueue(encFeed);
  await settle(idx);
  assert.deepEqual(gotFiles.sort(), [encUrl, fbEncUrl].sort());
  assert.deepEqual(fetched.sort(), [extUrl, fbPlainUrl].sort());
  assert.ok(decodedBlobs[0] instanceof Blob);
  for (const url of [fbEncUrl, fbPlainUrl, encUrl, extUrl]) {
    const rec = idx.records.get(url);
    assert.equal(rec.failed, undefined);
    assert.equal(rec.v, IMAGE_INDEX_V);
    assert.ok(colorScore(rec.palette, colorQuery("red")) > 0.5);
  }

  // Unencrypted graph: skips .enc URLs (returns null) and fetches only plain URLs.
  const plainGot = [];
  const plainFetched = [];
  const plainIdx = createImageIndex({
    indexedDB: fakeIDB(),
    thumbs: null,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async (url) => { plainFetched.push(url); return { ok: true, blob: async () => new Blob([new Uint8Array([1])]) }; },
    decode: async () => ({ rgba: solid(32, 96, 224), w: 300, h: 200 }),
    settings: { colors: () => true, readText: () => false },
  });
  const plainFeed = [fbEncUrl, fbPlainUrl]
    .map((url) => imageFeedItem({ key: url, url }, { encrypted: false, getFile: async (u) => { plainGot.push(u); return null; } }))
    .filter(Boolean);
  assert.equal(imageFeedItem({ key: fbEncUrl, url: fbEncUrl }, { encrypted: false }), null);
  await plainIdx.enqueue(plainFeed);
  await settle(plainIdx);
  assert.equal(plainGot.length, 0);
  assert.deepEqual(plainFetched, [fbPlainUrl]);
});

test("failures record stage and capped reason, status reports counts by stage, and v1 failures retry once", async () => {
  assert.equal(IMAGE_INDEX_V, 2);
  let t = 10_000;
  const idb = fakeIDB();
  const longMsg = "X".repeat(320);
  // Seed two version-1 failed records (no stage) well within the 7-day retry window.
  idb.seed(IMAGE_DB, 1, {
    [STORE_IMAGE_INDEX]: [
      ["https://x.test/recover.png", { failed: true, at: t - 100 }],
      ["https://x.test/stillbad.png", { failed: true, at: t - 100 }],
    ],
  });
  const calls = [];
  const index = createImageIndex({
    indexedDB: idb,
    thumbs: null,
    now: () => t,
    Image: fakeImageClass((url) => (url.includes("stillbad") ? "load" : "error")),
    probeTimeoutMs: 25,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async (url) => {
      calls.push(url);
      if (url.includes("stillbad") || url.includes("deadlink")) throw new Error(longMsg);
      if (url.includes("http404")) return { ok: false, status: 404, blob: async () => ({ url }) };
      return { ok: true, blob: async () => ({ url }) };
    },
    decode: async (blob) => {
      if (blob.url?.includes("decodefail")) throw new Error("corrupt header");
      if (blob.url?.includes("palettefail")) return { rgba: "bad-rgba", w: 100, h: 100 };
      return { rgba: solid(224, 32, 32), w: 300, h: 200 };
    },
    palette: (rgba) => {
      if (rgba === "bad-rgba") throw new Error("palette crash");
      return colorPalette(rgba);
    },
    settings: { colors: () => true, readText: () => false },
  });

  await index.enqueue([
    { key: "https://x.test/recover.png", url: "https://x.test/recover.png" },
    { key: "https://x.test/stillbad.png", url: "https://x.test/stillbad.png" },
    { key: "https://x.test/deadlink.png", url: "https://x.test/deadlink.png" },
    { key: "https://x.test/http404.png", url: "https://x.test/http404.png" },
    { key: "https://x.test/encfail.png.enc", url: "https://x.test/encfail.png.enc", encrypted: true, bytes: async () => null },
    { key: "https://x.test/decodefail.png", url: "https://x.test/decodefail.png" },
    { key: "https://x.test/palettefail.png", url: "https://x.test/palettefail.png" },
  ]);
  await settle(index);

  // Recovered v1 failure is now indexed at v2.
  const recovered = index.records.get("https://x.test/recover.png");
  assert.equal(recovered.failed, undefined);
  assert.equal(recovered.v, 2);

  // Each failure carries stage + reason <= 200 chars.
  const stillBad = index.records.get("https://x.test/stillbad.png");
  assert.equal(stillBad.failed, true);
  assert.equal(stillBad.stage, "blocked");
  assert.equal(stillBad.reason.length, 200);
  assert.equal(index.records.get("https://x.test/deadlink.png").stage, "dead");
  assert.equal(index.records.get("https://x.test/http404.png").stage, "http");
  assert.match(index.records.get("https://x.test/http404.png").reason, /404/);
  assert.equal(index.records.get("https://x.test/encfail.png.enc").stage, "decrypt");
  assert.equal(index.records.get("https://x.test/decodefail.png").stage, "decode");
  assert.equal(index.records.get("https://x.test/palettefail.png").stage, "palette");

  const st = index.status();
  assert.equal(st.failed, 6);
  assert.deepEqual(st.failedByStage, { blocked: 1, dead: 1, http: 1, decrypt: 1, decode: 1, palette: 1 });

  // Second enqueue straight away does NOT retry stillbad (it now has a stage).
  const before = calls.filter((u) => u.includes("stillbad")).length;
  assert.equal(before, 1);
  await index.enqueue([{ key: "https://x.test/stillbad.png", url: "https://x.test/stillbad.png" }]);
  await settle(index);
  assert.equal(calls.filter((u) => u.includes("stillbad")).length, 1);
});

test("load reads 2,000 records in at most two transactions (getAll and cursor fallback)", async () => {
  const entries = Array.from({ length: 2000 }, (_, i) => [
    `https://x.test/img-${i}.png`,
    { palette: [{ hex: "#e02020", lab: [0.5, 0.2, 0.1], weight: 1 }], w: 100, h: 100, at: 1000 + i, v: IMAGE_INDEX_V },
  ]);

  // Fast path: getAll + getAllKeys
  const idbFast = fakeIDB();
  const dbFast = idbFast.seed(IMAGE_DB, 1, { [STORE_IMAGE_INDEX]: entries });
  const a = createImageIndex({ indexedDB: idbFast, idle: (fn) => setImmediate(fn), later: (fn, ms) => setTimeout(fn, ms) });
  await a.load();
  assert.equal(a.records.size, 2000);
  assert.ok(dbFast.txCount <= 2, `expected <= 2 transactions, got ${dbFast.txCount}`);

  // Cursor fallback: getAll missing
  const idbCursor = fakeIDB({ noGetAll: true });
  const dbCursor = idbCursor.seed(IMAGE_DB, 1, { [STORE_IMAGE_INDEX]: entries });
  const b = createImageIndex({ indexedDB: idbCursor, idle: (fn) => setImmediate(fn), later: (fn, ms) => setTimeout(fn, ms) });
  await b.load();
  assert.equal(b.records.size, 2000);
  assert.equal(b.records.get("https://x.test/img-1999.png").at, 2999);
  assert.ok(dbCursor.txCount <= 2, `expected <= 2 transactions with cursor fallback, got ${dbCursor.txCount}`);
});

test("WO-1b Part 0D: loadBlob accepts Blob, File, ArrayBuffer, typed arrays, and arrayBuffer() objects; rejects string, url-only, and slice-only", async () => {
  const index = createImageIndex({
    indexedDB: fakeIDB(),
    thumbs: null,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    decode: async () => ({ rgba: solid(224, 32, 32), w: 200, h: 150 }),
    settings: { colors: () => true, readText: () => false },
  });

  await index.enqueue([
    { key: "ok-blob", encrypted: true, bytes: async () => new Blob([new Uint8Array([1, 2])]) },
    { key: "ok-file", encrypted: true, bytes: async () => new File([new Uint8Array([3, 4])], "a.png") },
    { key: "ok-ab", encrypted: true, bytes: async () => new ArrayBuffer(4) },
    { key: "ok-view", encrypted: true, bytes: async () => new Uint8Array([5, 6]) },
    { key: "ok-bloblike", encrypted: true, bytes: async () => ({ arrayBuffer: async () => new ArrayBuffer(2) }) },
    { key: "bad-enc-str", encrypted: true, bytes: async () => "not bytes" },
    { key: "bad-enc-url", encrypted: true, bytes: async () => ({ url: "https://x.test/a.png" }) },
    { key: "bad-enc-slice", encrypted: true, bytes: async () => ({ slice: () => null }) },
    { key: "bad-plain-str", bytes: async () => "not bytes" },
    { key: "bad-plain-url", bytes: async () => ({ url: "https://x.test/a.png" }) },
    { key: "bad-plain-slice", bytes: async () => ({ slice: () => null }) },
  ]);
  await settle(index);

  for (const k of ["ok-blob", "ok-file", "ok-ab", "ok-view", "ok-bloblike"]) {
    assert.equal(index.records.get(k).failed, undefined, `${k} should succeed`);
  }
  for (const k of ["bad-enc-str", "bad-enc-url", "bad-enc-slice"]) {
    assert.equal(index.records.get(k).failed, true, `${k} should fail`);
    assert.equal(index.records.get(k).stage, "decrypt", `${k} should record decrypt stage`);
  }
  for (const k of ["bad-plain-str", "bad-plain-url", "bad-plain-slice"]) {
    assert.equal(index.records.get(k).failed, true, `${k} should fail`);
    assert.equal(index.records.get(k).stage, "fetch", `${k} should record fetch stage`);
  }
});

test("WO-1b Part 0E: encrypted graph with missing getFile skips .enc pictures without writing a failed record", async () => {
  const encUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fa.png.enc?alt=media";
  const plainUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fb.png?alt=media";
  const fetched = [];
  const index = createImageIndex({
    indexedDB: fakeIDB(),
    thumbs: null,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async (url) => { fetched.push(url); return { ok: true, blob: async () => ({ url }) }; },
    decode: async () => ({ rgba: solid(224, 32, 32), w: 200, h: 150 }),
    settings: { colors: () => true, readText: () => false },
  });

  const encItem = imageFeedItem({ key: encUrl, url: encUrl }, { encrypted: true, getFile: null });
  const plainItem = imageFeedItem({ key: plainUrl, url: plainUrl }, { encrypted: true, getFile: null });
  assert.equal(encItem, null);
  assert.ok(plainItem && !plainItem.encrypted);

  await index.enqueue([encItem, plainItem, { key: "direct-enc.enc", url: "https://x.test/direct-enc.enc", encrypted: true }]);
  await settle(index);

  assert.equal(index.records.has(encUrl), false);
  assert.equal(index.records.has("direct-enc.enc"), false);
  assert.equal(index.status().failed, 0);
  assert.deepEqual(fetched, [plainUrl]);
  assert.equal(index.records.get(plainUrl).failed, undefined);
});

test("WO-1b Part 0G: status running totals stay accurate across load, failed->good, good->failed, and delete", async () => {
  let t = 1000;
  let shouldFailA = false;
  let shouldFailB = true;
  const idb = fakeIDB();
  idb.seed(IMAGE_DB, 1, {
    [STORE_IMAGE_INDEX]: [
      ["https://x.test/a.png", { failed: true, stage: "blocked", reason: "CORS", at: t - RETRY_MS - 10 }],
      ["https://x.test/b.png", { palette: [{ hex: "#e02020", lab: [0.5, 0.2, 0.1], weight: 1 }], w: 200, h: 200, at: t - 50, v: 1 }],
      ["https://x.test/c.png", { failed: true, stage: "dead", reason: "gone", at: t - 10 }],
    ],
  });
  const index = createImageIndex({
    indexedDB: idb,
    thumbs: null,
    now: () => t,
    Image: fakeImageClass("error"),
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async (url) => {
      if (url.endsWith("/a.png") && shouldFailA) throw new TypeError("CORS");
      if (url.endsWith("/b.png") && shouldFailB) return { ok: false, status: 500, blob: async () => ({ url }) };
      return { ok: true, blob: async () => ({ url }) };
    },
    decode: async () => ({ rgba: solid(224, 32, 32), w: 200, h: 200 }),
    settings: { colors: () => true, readText: () => false },
  });

  // After load(), before this session feeds any keys: failed counts cover only fed keys (0).
  await index.load();
  assert.equal(index.status().failed, 0);
  assert.deepEqual(index.status().failedByStage, {});

  // Feed a.png (blocked -> good), b.png (v1 -> http), and c.png (existing dead).
  await index.enqueue([
    { key: "https://x.test/a.png", url: "https://x.test/a.png" },
    { key: "https://x.test/b.png", url: "https://x.test/b.png" },
    { key: "https://x.test/c.png", url: "https://x.test/c.png" },
  ]);
  await settle(index);
  assert.equal(index.records.get("https://x.test/a.png").failed, undefined);
  assert.equal(index.records.get("https://x.test/b.png").stage, "http");
  assert.equal(index.status().failed, 2);
  assert.deepEqual(index.status().failedByStage, { dead: 1, http: 1 });

  // Delete a failed record (c.png) and a good record (a.png).
  await index.remove("https://x.test/c.png");
  assert.equal(index.status().failed, 1);
  assert.deepEqual(index.status().failedByStage, { http: 1 });
  await index.remove("https://x.test/a.png");
  assert.equal(index.status().failed, 1);
  assert.deepEqual(index.status().failedByStage, { http: 1 });
  assert.equal(index.status().indexed, 1);

  // Now re-index a.png as a failure -> count goes back up to 2.
  shouldFailA = true;
  await index.enqueue([{ key: "https://x.test/a.png", url: "https://x.test/a.png" }]);
  await settle(index);
  assert.equal(index.status().failed, 2);
  assert.deepEqual(index.status().failedByStage, { http: 1, dead: 1 });
});

test("WO-1b Item 1: tells blocked (7d retry) from dead/timeout (30d retry) and http error (30d retry)", async () => {
  let t = 5000;
  const blockedUrl = "https://pmc.example/fig1.png";
  const deadUrl = "https://gone.example/missing.png";
  const slowUrl = "https://slow.example/hang.png";
  const httpUrl = "https://api.example/404.png";
  const r = rig({
    now: () => t,
    failUrls: [blockedUrl, deadUrl, slowUrl],
    httpErrors: { [httpUrl]: 404 },
    probeTimeoutMs: 20,
    Image: fakeImageClass((url) => {
      if (url === blockedUrl) return "load";
      if (url === deadUrl) return "error";
      return "hang";
    }),
  });

  const items = [blockedUrl, deadUrl, slowUrl, httpUrl].map((url) => ({ key: url, url }));
  await r.index.enqueue(items);
  await settle(r.index);

  assert.equal(r.index.records.get(blockedUrl).stage, "blocked");
  assert.equal(r.index.records.get(deadUrl).stage, "dead");
  assert.equal(r.index.records.get(slowUrl).stage, "dead");
  assert.equal(r.index.records.get(httpUrl).stage, "http");
  assert.match(r.index.records.get(httpUrl).reason, /404/);
  assert.deepEqual(r.index.status().failedByStage, { blocked: 1, dead: 2, http: 1 });

  // After 7 days + 1 s: only blocked retries; dead and http stay skipped.
  t += RETRY_MS + 1000;
  r.log.fetches.length = 0;
  await r.index.enqueue(items);
  await settle(r.index);
  assert.deepEqual(r.log.fetches.map((f) => f[0]), [blockedUrl]);

  // After 30 days + 1 s from initial failure: dead and http retry too.
  t = 5000 + DEAD_RETRY_MS + 1000;
  r.log.fetches.length = 0;
  await r.index.enqueue(items);
  await settle(r.index);
  assert.deepEqual(r.log.fetches.map((f) => f[0]).sort(), [blockedUrl, deadUrl, httpUrl, slowUrl].sort());
});

test("WO-1b Item 2: proxy setting reads blocked http(s) images through Roam proxy, retries at once, skips forbidden URLs and missing proxy", async () => {
  const blockedUrl = "https://pmc-oa-opendata.s3.amazonaws.com/fig1.jpg";
  const deadUrl = "https://gone.example/dead.png";
  const roamUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fa.png?alt=media";
  const encUrl = "https://cdn.example/secret.png.enc";
  const fileUrl = "file:///Users/me/pic.png";
  const dataUrl = "data:image/png;base64,AAAA";
  const blobUrl = "blob:https://roamresearch.com/abc";
  const proxy = "https://cors-anywhere.roamresearch.com";

  // Guard checks
  assert.equal(isProxyableUrl(blockedUrl), true);
  assert.equal(isProxyableUrl("http://example.com/a.png"), true);
  assert.equal(isProxyableUrl(roamUrl), false);
  assert.equal(isProxyableUrl(encUrl), false);
  assert.equal(isProxyableUrl(fileUrl), false);
  assert.equal(isProxyableUrl("/Users/me/pic.png"), false);
  assert.equal(isProxyableUrl(dataUrl), false);
  assert.equal(isProxyableUrl(blobUrl), false);

  let t = 10_000;
  let proxyOn = false;
  let currentProxy = proxy;
  const fetches = [];
  const index = createImageIndex({
    indexedDB: fakeIDB(),
    thumbs: null,
    now: () => t,
    proxyUrl: () => currentProxy,
    Image: fakeImageClass((url) => (url === deadUrl ? "error" : "load")),
    probeTimeoutMs: 20,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async (url) => {
      fetches.push(url);
      if (url.startsWith(`${proxy}/`)) return { ok: true, blob: async () => ({ url: url.slice(proxy.length + 1) }) };
      throw new TypeError("CORS");
    },
    decode: async () => ({ rgba: solid(224, 32, 32), w: 640, h: 480 }),
    settings: { colors: () => true, readText: () => false, proxyRead: () => proxyOn },
  });

  // Setting OFF: blocked stays blocked, dead stays dead, proxy never called.
  await index.enqueue([
    { key: blockedUrl, url: blockedUrl },
    { key: deadUrl, url: deadUrl },
    { key: roamUrl, url: roamUrl },
    { key: fileUrl, url: fileUrl },
  ]);
  await settle(index);
  assert.equal(index.records.get(blockedUrl).stage, "blocked");
  assert.equal(index.records.get(deadUrl).stage, "dead");
  assert.ok(fetches.every((u) => !u.startsWith(proxy)));

  // Setting ON, but proxy constant missing: does nothing and record stays blocked.
  proxyOn = true;
  currentProxy = "";
  fetches.length = 0;
  t += 100;
  await index.enqueue([{ key: blockedUrl, url: blockedUrl }]);
  await settle(index);
  assert.equal(fetches.length, 0);
  assert.equal(index.records.get(blockedUrl).stage, "blocked");

  // Proxy constant present + setting ON: blocked retries at once via proxy; dead stays skipped; forbidden URLs never use proxy.
  currentProxy = proxy;
  fetches.length = 0;
  await index.enqueue([
    { key: blockedUrl, url: blockedUrl },
    { key: deadUrl, url: deadUrl },
    { key: roamUrl, url: roamUrl },
    { key: fileUrl, url: fileUrl },
    { key: dataUrl, url: dataUrl },
    { key: blobUrl, url: blobUrl },
  ]);
  await settle(index);
  assert.deepEqual(fetches.filter((u) => u.startsWith(proxy)), [`${proxy}/${blockedUrl}`]);
  assert.equal(index.records.get(blockedUrl).failed, undefined);
  assert.ok(index.records.get(blockedUrl).palette.length >= 1);
  assert.equal(index.records.get(deadUrl).stage, "dead");

  // retryBlocked() also retries blocked records immediately once the setting turns on.
  const blocked2 = "https://pmc-oa-opendata.s3.amazonaws.com/fig2.jpg";
  proxyOn = false;
  await index.enqueue([{ key: blocked2, url: blocked2 }]);
  await settle(index);
  assert.equal(index.records.get(blocked2).stage, "blocked");
  proxyOn = true;
  fetches.length = 0;
  await index.retryBlocked();
  await settle(index);
  assert.deepEqual(fetches, [`${proxy}/${blocked2}`]);
  assert.equal(index.records.get(blocked2).failed, undefined);
});

test("WO-1b Item 3: in-memory enc thumb cache sizes to 160px, picks WebP or JPEG fallback, evicts LRU by count and bytes, and clears on unload", async () => {
  assert.equal(ENC_THUMB_MAX_SIDE, 160);
  assert.equal(ENC_THUMB_QUALITY, 0.8);
  assert.equal(ENC_THUMB_MAX_COUNT, 600);
  assert.equal(ENC_THUMB_MAX_BYTES, 16 * 1024 * 1024);

  const dims = [];
  const typesTried = [];
  const fakeCanvas = (supportWebp) => (w, h) => {
    dims.push([w, h]);
    return {
      width: w,
      height: h,
      getContext: () => ({ drawImage() {} }),
      convertToBlob: async ({ type, quality }) => {
        typesTried.push([type, quality]);
        if (type === "image/webp") {
          return supportWebp ? new Blob([new Uint8Array(50)], { type: "image/webp" }) : new Blob([new Uint8Array(50)], { type: "image/png" });
        }
        return new Blob([new Uint8Array(40)], { type: "image/jpeg" });
      },
    };
  };
  let closed = 0;
  const fakeBitmap = (w, h) => async () => ({ width: w, height: h, close() { closed += 1; } });

  // WebP supported: 800x400 -> 160x80 WebP at quality 0.8.
  const webp = await makeEncThumb(new Blob([new Uint8Array(10)]), {
    createBitmap: fakeBitmap(800, 400),
    createCanvas: fakeCanvas(true),
  });
  assert.equal(webp.type, "image/webp");
  assert.deepEqual(dims.at(-1), [160, 80]);
  assert.deepEqual(typesTried.at(-1), ["image/webp", 0.8]);
  assert.equal(closed, 1);

  // WebP unsupported (canvas falls back to PNG): encodes JPEG at quality 0.8, and does not upscale 100x50.
  const jpeg = await makeEncThumb(new Blob([new Uint8Array(10)]), {
    createBitmap: fakeBitmap(100, 50),
    createCanvas: fakeCanvas(false),
  });
  assert.equal(jpeg.type, "image/jpeg");
  assert.deepEqual(dims.at(-1), [100, 50]);

  // LRU eviction by count and by total bytes.
  let clock = 100;
  const cache = createEncThumbCache({ maxCount: 2, maxBytes: 100, now: () => (clock += 10) });
  const b1 = new Blob([new Uint8Array(40)], { type: "image/webp" });
  const b2 = new Blob([new Uint8Array(40)], { type: "image/webp" });
  const b3 = new Blob([new Uint8Array(40)], { type: "image/webp" });
  cache.set("k1", b1);
  cache.set("k2", b2);
  assert.equal(cache.get("k1"), b1); // k1 becomes most recently used; k2 is now oldest.
  cache.set("k3", b3); // evicts k2 (count=2, bytes=80).
  assert.equal(cache.has("k2"), false);
  assert.equal(cache.has("k1"), true);
  assert.equal(cache.has("k3"), true);

  // Byte cap eviction: adding 70 bytes when 80 bytes stored evicts k1 and k3 as needed to stay <= 100 bytes.
  const big = new Blob([new Uint8Array(70)], { type: "image/webp" });
  cache.set("k4", big);
  assert.ok(cache.stats().bytes <= 100);
  assert.equal(cache.has("k4"), true);

  // Shared session singleton clears on unload.
  sharedEncThumbs().set("session-key", b1);
  assert.equal(sharedEncThumbs().has("session-key"), true);
  clearSharedEncThumbs();
  assert.equal(sharedEncThumbs().has("session-key"), false);
});

test("WO-1b Item 3: index caches thumbs only for .enc reads, never writes .enc text or thumbs to disk, and same-session search finds .enc text", async () => {
  const idb = fakeIDB();
  const encUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fg%2Fsecret.png.enc?alt=media";
  const plainUrl = "https://x.test/public.png";
  const thumbCalls = [];
  const thumbs = createEncThumbCache({
    createBitmap: async () => ({ width: 320, height: 160, close() {} }),
    createCanvas: (w, h) => ({
      width: w,
      height: h,
      getContext: () => ({ drawImage() {} }),
      convertToBlob: async ({ type }) => {
        thumbCalls.push([w, h, type]);
        return new Blob([new Uint8Array(32)], { type: "image/webp" });
      },
    }),
  });

  const index = createImageIndex({
    indexedDB: idb,
    thumbs,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async (url) => ({ ok: true, blob: async () => new Blob([new Uint8Array([1, 2])], { type: "image/png" }) }),
    decode: async () => ({ rgba: solid(224, 32, 32), w: 320, h: 160 }),
    decodeFull: async () => ({ rgb: new Uint8Array(12), width: 2, height: 2, w: 320, h: 160 }),
    ocr: { readImageText: async () => "Quarterly Invoice Alpha" },
    settings: { colors: () => true, readText: () => true },
  });

  const encFile = new File([new Uint8Array([9, 8, 7])], "secret.png", { type: "image/png" });
  const encFeed = imageFeedItem({ key: encUrl, url: encUrl }, { encrypted: true, getFile: async () => encFile });
  const plainFeed = imageFeedItem({ key: plainUrl, url: plainUrl }, { encrypted: true, getFile: async () => encFile });
  const figFeed = { key: "sha/fig1", bytes: async () => new Uint8Array([1, 2, 3]) };

  await index.enqueue([encFeed, plainFeed, figFeed]);
  await settle(index);

  // Only the .enc picture got an in-memory thumbnail; plain URL and figure did not.
  assert.equal(thumbs.has(encUrl), true);
  assert.equal(thumbs.has(plainUrl), false);
  assert.equal(thumbs.has("sha/fig1"), false);
  assert.equal(thumbCalls.length, 1);

  // No thumbnail database was created on disk.
  assert.deepEqual([...idb.dbs.keys()], [IMAGE_DB]);

  // Stored IndexedDB record for .enc has palette/w/h, and NO text; plain picture keeps text on disk.
  const storeMap = idb.dbs.get(IMAGE_DB).stores.get(STORE_IMAGE_INDEX);
  const storedEnc = storeMap.get(encUrl);
  assert.ok(storedEnc.palette.length >= 1);
  assert.equal(storedEnc.w, 320);
  assert.equal(storedEnc.h, 160);
  assert.equal("text" in storedEnc, false);
  assert.equal(storeMap.get(plainUrl).text, "Quarterly Invoice Alpha");

  // Same-session search STILL finds the .enc picture by its OCR words!
  assert.equal(index.records.get(encUrl).text, "Quarterly Invoice Alpha");
  const hits = searchImages(
    [{ key: encUrl, url: encUrl, name: "secret.png", hay: "secret.png" }],
    index.records,
    { text: "invoice alpha" },
  );
  assert.equal(hits.length, 1);
  assert.equal(hits[0].key, encUrl);

  // Deleting the index record removes its cached thumbnail too.
  await index.remove(encUrl);
  assert.equal(thumbs.has(encUrl), false);
});

test("a refusal from the proxy leaves a live picture blocked (7 days), not dead for 30", async () => {
  let t = 9000;
  const proxy = "https://proxy.test/cors";
  const liveUrl = "https://figures.example/a.png";
  const goneUrl = "https://figures.example/gone.png";
  const r = rig({
    now: () => t,
    proxyRead: () => true,
    proxyUrl: () => proxy,
    failUrls: [liveUrl, goneUrl],
    httpErrors: { [`${proxy}/${liveUrl}`]: 429, [`${proxy}/${goneUrl}`]: 404 },
    Image: fakeImageClass((url) => (url === liveUrl ? "load" : "error")),
  });
  const items = [liveUrl, goneUrl].map((url) => ({ key: url, url }));
  await r.index.enqueue(items);
  await settle(r.index);

  const live = r.index.records.get(liveUrl);
  assert.equal(live.stage, "blocked");
  assert.equal(live.proxied, true);
  assert.match(live.reason, /429/);
  assert.equal(r.index.records.get(goneUrl).stage, "dead");

  // The proxy was already tried: no retry on the next listing, one after 7 days.
  r.log.fetches.length = 0;
  await r.index.enqueue(items);
  await settle(r.index);
  assert.deepEqual(r.log.fetches, []);
  t += RETRY_MS + 1000;
  await r.index.enqueue(items);
  await settle(r.index);
  assert.deepEqual(r.log.fetches.map((f) => f[0]), [`${proxy}/${liveUrl}`]);
});

test("offline: a failed read writes no record and the next pass tries again", async () => {
  let up = false;
  const url = "https://x.test/red.png";
  const r = rig({
    online: () => up,
    failUrls: [url],
    Image: fakeImageClass("error"),
  });
  await r.index.enqueue([{ key: url, url }]);
  await settle(r.index);
  assert.equal(r.index.records.has(url), false);
  assert.equal(r.index.status().failed, 0);

  up = true;
  r.log.fetches.length = 0;
  await r.index.enqueue([{ key: url, url }]);
  await settle(r.index);
  assert.equal(r.log.fetches.length, 1);
  assert.equal(r.index.records.get(url).stage, "dead");
});

test("WO-9a Item 1 (MF 1): createHost.canGetFile gates missing api.file.get, and offline .enc reads skip without writing decrypt failures", async () => {
  const encUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fsecret.png.enc?alt=media";
  const hostNoFile = createHost({ api: { graph: { isEncrypted: true }, data: {} } });
  const hostWithFile = createHost({
    api: { graph: { isEncrypted: true }, file: { get: async () => null }, data: {} },
  });
  assert.equal(hostNoFile.canGetFile(), false);
  assert.equal(hostWithFile.canGetFile(), true);

  // Gating getFile via canGetFile skips .enc cleanly through createHost without api.file.get.
  const gatedGetFile = hostNoFile.canGetFile() !== false && typeof hostNoFile.getFile === "function"
    ? (u) => hostNoFile.getFile(u)
    : null;
  assert.equal(imageFeedItem({ key: encUrl, url: encUrl }, { encrypted: true, getFile: gatedGetFile }), null);

  // Offline before read: does not call file.get and writes no record.
  let online = false;
  let calls = 0;
  const idx = createImageIndex({
    indexedDB: fakeIDB(),
    thumbs: null,
    online: () => online,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    decode: async () => ({ rgba: solid(224, 32, 32), w: 200, h: 200 }),
    settings: { colors: () => true, readText: () => false },
  });
  const feedOffline = imageFeedItem({ key: encUrl, url: encUrl }, {
    encrypted: true,
    getFile: async () => { calls += 1; return null; },
  });
  await idx.enqueue([feedOffline]);
  await settle(idx);
  assert.equal(calls, 0);
  assert.equal(idx.records.has(encUrl), false);
  assert.equal(idx.status().failed, 0);

  // Drops offline during a failing or null-returning file.get: still skips without writing a decrypt failure.
  const encUrl2 = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fdrop.png.enc?alt=media";
  const encUrl3 = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fthrow.png.enc?alt=media";
  online = true;
  await idx.enqueue([
    imageFeedItem({ key: encUrl2, url: encUrl2 }, { encrypted: true, getFile: async () => { online = false; return null; } }),
  ]);
  await settle(idx);
  assert.equal(idx.records.has(encUrl2), false);

  online = true;
  await idx.enqueue([
    imageFeedItem({ key: encUrl3, url: encUrl3 }, { encrypted: true, getFile: async () => { online = false; throw new Error("net"); } }),
  ]);
  await settle(idx);
  assert.equal(idx.records.has(encUrl3), false);

  // Online with file.get present returning null: records decrypt failure.
  online = true;
  const hostNull = createHost({ api: { graph: { isEncrypted: true }, file: { get: async () => null }, data: {} } });
  await idx.enqueue([
    imageFeedItem({ key: encUrl, url: encUrl }, { encrypted: true, getFile: (u) => hostNull.getFile(u) }),
  ]);
  await settle(idx);
  assert.equal(idx.records.get(encUrl).failed, true);
  assert.equal(idx.records.get(encUrl).stage, "decrypt");
  assert.equal(idx.status().failed, 1);
  idx.dispose();
});

test("WO-9a Item 2 (MF 4): isProxyableUrl table-driven guard and fetchViaProxy MIME/decode handling", async () => {
  const cases = [
    // Credentials
    ["https://user:pass@example.com/a.png", false],
    ["https://user@example.com/a.png", false],
    ["http://:secret@example.com/a.png", false],
    // Single-label hosts
    ["http://intranet/a.png", false],
    ["https://printer:8080/a.png", false],
    // localhost / *.localhost / *.local
    ["http://localhost:8787/plot.png", false],
    ["http://localhost./plot.png", false],
    ["https://app.localhost/a.png", false],
    ["http://mac.local/a.png", false],
    ["http://nas.home.local./cam.jpg", false],
    // Private & reserved IPv4
    ["http://0.0.0.0/a.png", false],
    ["http://0.1.2.3/a.png", false],
    ["http://10.0.0.1/a.png", false],
    ["http://10.255.255.255/a.png", false],
    ["http://127.0.0.1:48765/fig.png?token=abc", false],
    ["http://127.255.0.1/a.png", false],
    ["http://169.254.169.254/latest/a.png", false],
    ["http://172.16.0.1/a.png", false],
    ["http://172.31.255.254/a.png", false],
    ["http://192.168.1.20/cam.jpg", false],
    // Private & reserved IPv6 (plus IPv4-mapped private IPv6)
    ["http://[::]/a.png", false],
    ["http://[::1]:3000/a.png", false],
    ["http://[fc00::1]/a.png", false],
    ["http://[fd12:3456::1]/a.png", false],
    ["http://[fe80::1]/a.png", false],
    ["http://[febf::1]/a.png", false],
    ["http://[::ffff:127.0.0.1]/a.png", false],
    ["http://[::ffff:192.168.1.1]/a.png", false],
    // Roam uploads and .enc
    ["https://firebasestorage.googleapis.com/v0/b/x/o/a.png", false],
    ["https://storage.googleapis.com/firescript-577a2.appspot.com/a.png", false],
    ["https://firescript-577a2.appspot.com.storage.googleapis.com/a.png", false],
    ["https://firescript-577a2.appspot.com/a.png", false],
    ["https://cdn.example/secret.png.enc", false],
    // Non-http(s)
    ["file:///Users/me/pic.png", false],
    ["/Users/me/pic.png", false],
    ["data:image/png;base64,AAAA", false],
    ["blob:https://roamresearch.com/1", false],
    // Allowed public URLs
    ["https://example.com/a.png", true],
    ["http://cdn.example.org/fig.webp", true],
    ["https://pmc-oa-opendata.s3.amazonaws.com/fig1.jpg", true],
    ["https://172.15.0.1/a.png", true],
    ["https://172.32.0.1/a.png", true],
    ["https://8.8.8.8/a.png", true],
    ["https://[2606:4700:4700::1111]/a.png", true],
  ];
  for (const [url, expected] of cases) {
    assert.equal(isProxyableUrl(url), expected, `isProxyableUrl(${url})`);
  }

  // fetchViaProxy rejects non-image Content-Type and blob.type; accepts image/*, octet-stream, empty.
  const proxy = "https://proxy.test/cors";
  const target = "https://figures.example/fig.png";
  const resp = (ct, blobType) => async () => ({
    ok: true,
    headers: { get: (k) => (k.toLowerCase() === "content-type" ? ct : null) },
    blob: async () => new Blob([new Uint8Array([1, 2])], { type: blobType }),
  });

  for (const [ct, bt] of [
    ["text/html; charset=utf-8", ""],
    ["text/plain", ""],
    ["application/json", ""],
    ["", "text/html"],
    ["", "application/json"],
  ]) {
    const res = await fetchViaProxy(target, { proxyUrl: proxy, fetch: resp(ct, bt) });
    assert.equal(res.ok, false, `expected reject for header=${ct} blob=${bt}`);
  }
  for (const [ct, bt] of [
    ["image/png", "image/png"],
    ["image/webp; charset=utf-8", ""],
    ["application/octet-stream", "application/octet-stream"],
    ["binary/octet-stream", ""],
    ["", ""],
  ]) {
    const res = await fetchViaProxy(target, { proxyUrl: proxy, fetch: resp(ct, bt) });
    assert.equal(res.ok, true, `expected accept for header=${ct} blob=${bt}`);
  }

  // Live picture whose proxied response is HTML (200 OK) or fails decode stays "blocked" with proxied:true, NOT "decode".
  const htmlUrl = "https://site.example/html-wall.png";
  const corruptProxiedUrl = "https://site.example/corrupt-proxy.png";
  const deadProxiedUrl = "https://dead.example/corrupt-proxy.png";
  const idx = createImageIndex({
    indexedDB: fakeIDB(),
    thumbs: null,
    proxyUrl: () => proxy,
    Image: fakeImageClass((u) => (u === deadProxiedUrl ? "error" : "load")),
    probeTimeoutMs: 20,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async (u) => {
      if (u === `${proxy}/${htmlUrl}`) {
        return {
          ok: true,
          headers: { get: () => "text/html" },
          blob: async () => new Blob(["<html>blocked</html>"], { type: "text/html" }),
        };
      }
      if (u === `${proxy}/${corruptProxiedUrl}` || u === `${proxy}/${deadProxiedUrl}`) {
        return {
          ok: true,
          headers: { get: () => "application/octet-stream" },
          blob: async () => new Blob([new Uint8Array([0, 1])], { type: "application/octet-stream" }),
        };
      }
      throw new TypeError("CORS");
    },
    decode: async () => { throw new Error("decode failed"); },
    settings: { colors: () => true, readText: () => false, proxyRead: () => true },
  });
  await idx.enqueue([
    { key: htmlUrl, url: htmlUrl },
    { key: corruptProxiedUrl, url: corruptProxiedUrl },
    { key: deadProxiedUrl, url: deadProxiedUrl },
  ]);
  await settle(idx);
  assert.equal(idx.records.get(htmlUrl).stage, "blocked");
  assert.equal(idx.records.get(htmlUrl).proxied, true);
  assert.equal(idx.records.get(corruptProxiedUrl).stage, "blocked");
  assert.equal(idx.records.get(corruptProxiedUrl).proxied, true);
  assert.equal(idx.records.get(deadProxiedUrl).stage, "dead");
  idx.dispose();
});

test("WO-9a Item 3 (MF 5): shared DB isolates graphs for .enc records, status() failed counts, and retryBlocked()", async () => {
  const idb = fakeIDB();
  const encUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2FgraphA.png.enc?alt=media";
  const graphABlocked = "https://graph-a.example/blocked.png";
  const graphBBlocked = "https://graph-b.example/blocked.png";
  const graphBGood = "https://graph-b.example/good.png";
  const proxy = "https://proxy.test/cors";

  // Graph A (encrypted) indexes encUrl cleanly and records graphABlocked as blocked.
  const idxA = createImageIndex({
    indexedDB: idb,
    thumbs: null,
    Image: fakeImageClass("load"),
    probeTimeoutMs: 20,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async () => { throw new TypeError("CORS"); },
    decode: async () => ({ rgba: solid(224, 32, 32), w: 300, h: 200 }),
    settings: { colors: () => true, readText: () => false, proxyRead: () => false },
  });
  await idxA.enqueue([
    imageFeedItem({ key: encUrl, url: encUrl }, { encrypted: true, getFile: async () => new Blob([new Uint8Array([1])]) }),
    { key: graphABlocked, url: graphABlocked },
  ]);
  await settle(idxA);
  assert.equal(idxA.records.get(encUrl).failed, undefined);
  assert.equal(idxA.records.get(graphABlocked).stage, "blocked");
  assert.equal(idxA.status().failed, 1);
  idxA.dispose();

  // Graph C (another encrypted graph with a different key): decrypt failure does NOT replace Graph A's good .enc record.
  const idxC = createImageIndex({
    indexedDB: idb,
    thumbs: null,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    decode: async () => { throw new Error("bad decrypt"); },
    settings: { colors: () => true, readText: () => false },
  });
  // Force a decrypt failure attempt via a v1/stale record or direct decode error on encUrl:
  await idxC.load();
  // Seed a v1 record? No, simulate save protection directly: overwrite attempt on v1 good record re-indexed by Graph C.
  const storeMap = idb.dbs.get(IMAGE_DB).stores.get(STORE_IMAGE_INDEX);
  const savedGood = storeMap.get(encUrl);
  // Temporarily mark version 1 so Graph C attempts re-index and fails decrypt:
  storeMap.set(encUrl, { ...savedGood, v: 1 });
  const idxC2 = createImageIndex({
    indexedDB: idb,
    thumbs: null,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    decode: async () => ({ rgba: solid(224, 32, 32), w: 300, h: 200 }),
    settings: { colors: () => true, readText: () => false },
  });
  await idxC2.enqueue([
    imageFeedItem({ key: encUrl, url: encUrl }, { encrypted: true, getFile: async () => null }),
  ]);
  await settle(idxC2);
  assert.equal(idxC2.records.get(encUrl).failed, undefined, "decrypt failure must not overwrite good .enc record");
  assert.equal(storeMap.get(encUrl).failed, undefined);
  idxC.dispose();
  idxC2.dispose();

  // Graph B (unencrypted, proxy on): status().failed does NOT include Graph A's blocked image,
  // imageFeedItem skips encUrl, and retryBlocked() only retries Graph B's own seenBlocked.
  let proxyOn = false;
  const fetchesB = [];
  const idxB = createImageIndex({
    indexedDB: idb,
    thumbs: null,
    proxyUrl: () => proxy,
    Image: fakeImageClass("load"),
    probeTimeoutMs: 20,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async (url) => {
      fetchesB.push(url);
      if (url === graphBGood || url.startsWith(`${proxy}/`)) {
        return { ok: true, blob: async () => new Blob([new Uint8Array([1])]) };
      }
      throw new TypeError("CORS");
    },
    decode: async () => ({ rgba: solid(32, 96, 224), w: 300, h: 200 }),
    settings: { colors: () => true, readText: () => false, proxyRead: () => proxyOn },
  });
  await idxB.load();
  assert.equal(idxB.status().failed, 0);
  assert.deepEqual(idxB.status().failedByStage, {});

  const encSkipped = imageFeedItem({ key: encUrl, url: encUrl }, { encrypted: false });
  assert.equal(encSkipped, null);
  await idxB.enqueue([{ key: graphBGood, url: graphBGood }]);
  await settle(idxB);
  assert.equal(idxB.status().failed, 0);

  // Feed Graph B's own blocked image, then turn proxy on and call retryBlocked(): only graphBBlocked is fetched via proxy.
  await idxB.enqueue([{ key: graphBBlocked, url: graphBBlocked }]);
  await settle(idxB);
  assert.equal(idxB.status().failed, 1);
  assert.deepEqual(idxB.status().failedByStage, { blocked: 1 });

  proxyOn = true;
  fetchesB.length = 0;
  await idxB.retryBlocked();
  await settle(idxB);
  assert.deepEqual(fetchesB, [`${proxy}/${graphBBlocked}`]);
  assert.equal(idxB.status().failed, 0);
  idxB.dispose();
});

test("WO-9a Item 5 (MF 8): dispose stops paused jobs, stop() clears queues while in-flight finishes, and clearSharedEncThumbs blocks late writes", async () => {
  // 1. enqueue after dispose returns at once; jobs paused in whenIdle stop on dispose without reading/decoding/saving.
  const idleWaiters = [];
  let fetchCount = 0;
  let decodeCount = 0;
  let helperCount = 0;
  const idx = createImageIndex({
    indexedDB: fakeIDB(),
    thumbs: sharedEncThumbs(),
    idle: (fn) => idleWaiters.push(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async () => { fetchCount += 1; return { ok: true, blob: async () => new Blob([new Uint8Array([1])]) }; },
    decode: async () => { decodeCount += 1; return { rgba: solid(224, 32, 32), w: 300, h: 200 }; },
    helperText: async () => { helperCount += 1; return "text"; },
    settings: { colors: () => true, readText: () => false },
  });
  await idx.enqueue([
    { key: "https://x.test/a.png", url: "https://x.test/a.png" },
    { key: "https://x.test/b.png", url: "https://x.test/b.png" },
  ]);
  await new Promise((r) => setTimeout(r, 15));
  assert.ok(idleWaiters.length >= 1, "colorJob must actually be parked in whenIdle() before dispose");
  idx.dispose();
  for (const fn of idleWaiters.splice(0)) fn();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(fetchCount, 0);
  assert.equal(decodeCount, 0);
  assert.equal(idx.records.size, 0);
  await idx.enqueue([{ key: "https://x.test/after.png", url: "https://x.test/after.png" }]);
  assert.equal(fetchCount, 0);

  // Separate check with colors off so helperTextJob actually starts and parks in whenIdle() before dispose().
  const helperIdleWaiters = [];
  const idxHelper = createImageIndex({
    indexedDB: fakeIDB(),
    thumbs: null,
    idle: (fn) => helperIdleWaiters.push(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    helperText: async () => { helperCount += 1; return "text"; },
    settings: { colors: () => false, readText: () => false },
  });
  await idxHelper.enqueue([{ key: "file:///tmp/b.png", url: "file:///tmp/b.png", path: "/tmp/b.png" }]);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(helperIdleWaiters.length, 1, "helperTextJob must actually be parked in whenIdle() before dispose");
  idxHelper.dispose();
  for (const fn of helperIdleWaiters.splice(0)) fn();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(helperCount, 0, "helperTextJob post-whenIdle disposed check stops helper call");
  assert.equal(idxHelper.records.size, 0);

  // 2. stop() clears queued jobs while letting in-flight job finish; enqueue works again afterward.
  let releaseFirst;
  const firstInFlight = new Promise((r) => { releaseFirst = r; });
  const fetchedUrls = [];
  const idxStop = createImageIndex({
    indexedDB: fakeIDB(),
    thumbs: null,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async (u) => {
      fetchedUrls.push(u);
      if (u.endsWith("/1.png")) await firstInFlight;
      return { ok: true, blob: async () => new Blob([new Uint8Array([1])]) };
    },
    decode: async () => ({ rgba: solid(224, 32, 32), w: 200, h: 200 }),
    settings: { colors: () => true, readText: () => false },
  });
  await idxStop.enqueue([
    { key: "https://x.test/1.png", url: "https://x.test/1.png" },
    { key: "https://x.test/2.png", url: "https://x.test/2.png" },
    { key: "https://x.test/3.png", url: "https://x.test/3.png" },
    { key: "https://x.test/4.png", url: "https://x.test/4.png" },
  ]);
  for (let i = 0; i < 40 && fetchedUrls.length < 1; i += 1) await new Promise((r) => setTimeout(r, 2));
  idxStop.stop();
  releaseFirst();
  await settle(idxStop);
  assert.equal(idxStop.records.has("https://x.test/1.png"), true, "in-flight job finishes");
  assert.equal(idxStop.records.has("https://x.test/4.png"), false, "queued job cleared by stop()");
  // Re-enqueuing after stop() still indexes normally.
  await idxStop.enqueue([{ key: "https://x.test/4.png", url: "https://x.test/4.png" }]);
  await settle(idxStop);
  assert.equal(idxStop.records.has("https://x.test/4.png"), true);
  idxStop.dispose();

  // 3. clearSharedEncThumbs() blocks in-flight putFromSource and stale-reference writes.
  clearSharedEncThumbs();
  const stale = sharedEncThumbs();
  let finishBitmap;
  const pendingThumb = createEncThumbCache({
    createBitmap: () => new Promise((r) => { finishBitmap = r; }),
    createCanvas: (w, h) => ({
      width: w,
      height: h,
      getContext: () => ({ fillRect() {}, drawImage() {} }),
      convertToBlob: async () => new Blob([new Uint8Array(10)], { type: "image/webp" }),
    }),
  });
  const pendingPut = pendingThumb.putFromSource("k-pending", new Blob([new Uint8Array([1])]));
  pendingThumb.close();
  finishBitmap({ width: 100, height: 100, close() {} });
  assert.equal(await pendingPut, null);
  assert.equal(pendingThumb.has("k-pending"), false);

  // Stale handle to sharedEncThumbs() cannot insert after clearSharedEncThumbs().
  clearSharedEncThumbs();
  assert.equal(stale.set("after-unload", new Blob([new Uint8Array(10)], { type: "image/webp" })), null);
  assert.equal(stale.has("after-unload"), false);
  assert.equal(sharedEncThumbs().has("after-unload"), false);
  clearSharedEncThumbs();
});

test("WO-9a Item 7 (SF 2): helperTextJob leaves failed local image record intact when helper returns null or throws", async () => {
  let helperCalls = 0;
  const rNull = rig({
    failUrls: ["file:///Users/me/scan.png"],
    Image: fakeImageClass("error"),
    helperText: async () => { helperCalls += 1; return null; },
  });
  const localItem = { key: "file:///Users/me/scan.png", url: "file:///Users/me/scan.png", path: "/Users/me/scan.png" };
  await rNull.index.enqueue([localItem]);
  await settle(rNull.index);
  assert.equal(helperCalls, 1);
  assert.equal(rNull.index.records.get(localItem.key).failed, true);
  assert.equal(rNull.index.records.get(localItem.key).stage, "dead");

  // Second enqueue does NOT re-run colorJob or helperText.
  const fetchesBefore = rNull.log.fetches.length;
  await rNull.index.enqueue([localItem]);
  await settle(rNull.index);
  assert.equal(rNull.log.fetches.length, fetchesBefore);
  assert.equal(helperCalls, 1);
  rNull.index.dispose();

  // Same when helper throws.
  let throwCalls = 0;
  const rThrow = rig({
    failUrls: ["file:///Users/me/scan2.png"],
    Image: fakeImageClass("error"),
    helperText: async () => { throwCalls += 1; throw new Error("helper offline"); },
  });
  const local2 = { key: "file:///Users/me/scan2.png", url: "file:///Users/me/scan2.png", path: "/Users/me/scan2.png" };
  await rThrow.index.enqueue([local2]);
  await settle(rThrow.index);
  assert.equal(rThrow.index.records.get(local2.key).failed, true);
  await rThrow.index.enqueue([local2]);
  await settle(rThrow.index);
  assert.equal(throwCalls, 1);
  rThrow.index.dispose();
});

test("WO-9a Item 8 (SF 3): encrypted image with colors+text calls getFile once, and makeEncThumb fills white before drawing", async () => {
  const encUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fonce.png.enc?alt=media";
  let decryptCount = 0;
  const idx = createImageIndex({
    indexedDB: fakeIDB(),
    thumbs: null,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    decode: async () => ({ rgba: solid(224, 32, 32), w: 400, h: 300 }),
    decodeFull: async () => ({ rgb: new Uint8Array(12), width: 2, height: 2, w: 400, h: 300 }),
    ocr: { readImageText: async () => "One decrypt only" },
    settings: { colors: () => true, readText: () => true },
  });
  const item = imageFeedItem({ key: encUrl, url: encUrl }, {
    encrypted: true,
    getFile: async () => {
      decryptCount += 1;
      return new File([new Uint8Array([1, 2, 3])], "once.png", { type: "image/png" });
    },
  });
  await idx.enqueue([item]);
  await settle(idx);
  assert.equal(decryptCount, 1, "colors + text must share one decrypted blob");
  assert.ok(idx.records.get(encUrl).palette.length >= 1);
  assert.equal(idx.records.get(encUrl).text, "One decrypt only");
  idx.dispose();

  // makeEncThumb fills white (#fff) before drawing so JPEG fallback is not black.
  const ops = [];
  const jpeg = await makeEncThumb(new Blob([new Uint8Array([1])]), {
    createBitmap: async () => ({ width: 200, height: 100, close() {} }),
    createCanvas: (w, h) => ({
      width: w,
      height: h,
      getContext: () => ({
        set fillStyle(v) { ops.push(["fillStyle", v]); },
        fillRect(x, y, rw, rh) { ops.push(["fillRect", x, y, rw, rh]); },
        drawImage(_bmp, x, y, rw, rh) { ops.push(["drawImage", x, y, rw, rh]); },
      }),
      convertToBlob: async ({ type }) => (type === "image/webp" ? null : new Blob([new Uint8Array(20)], { type: "image/jpeg" })),
    }),
  });
  assert.equal(jpeg.type, "image/jpeg");
  assert.deepEqual(ops, [
    ["fillStyle", "#fff"],
    ["fillRect", 0, 0, 160, 80],
    ["drawImage", 0, 0, 160, 80],
  ]);
});

test("WO-9a Item 9 + WO-10a R17: listImageBlocks uses get-else last in :where when days=0 (newest-first, no-edit-time listed) and joins :edit/time when days>0", () => {
  const blocks = [
    { uid: "noTime", str: "![orphan](https://x.test/no-time.png)", title: "Imported", edited: undefined },
    { uid: "older", str: "![old](https://x.test/old.png)", title: "Yesterday", edited: 1000 },
    { uid: "recent", str: "![new](https://x.test/new.png)", title: "Today", edited: 5000 },
  ];
  const queries = [];
  const host = createHost({
    api: {
      data: {
        q(query, ...args) {
          queries.push(query);
          const usesGetElse = query.includes("[(get-else $ ?b :edit/time 0) ?e]");
          const joinsEdit = query.includes("[?b :edit/time ?e]");
          if (joinsEdit) {
            const since = args.at(-1);
            return blocks.filter((b) => typeof b.edited === "number" && b.edited > since).map((b) => [b.uid, b.str, b.title, b.edited]);
          }
          if (usesGetElse) {
            return blocks.map((b) => [b.uid, b.str, b.title, b.edited ?? 0]);
          }
          return blocks.map((b) => [b.uid, b.str, b.title]);
        },
      },
    },
  });

  const all = host.listImageBlocks();
  assert.match(queries[0], /\[\(get-else \$ \?b :edit\/time 0\) \?e\]\]$/, "get-else must be placed last in :where");
  assert.equal(queries[0].includes("[?b :edit/time ?e]"), false);
  assert.deepEqual(all.map((r) => r.uid), ["recent", "older", "noTime"], "rows with edit times must sort newest-first and no-edit-time block stays listed last");
  assert.equal(all.find((r) => r.uid === "noTime").edited, 0);

  const onlyRecent = host.listImageBlocks(undefined, { days: 1, now: 5000 + 1000 });
  assert.equal(queries[1].includes("[?b :edit/time ?e]"), true);
  assert.equal(queries[1].includes("get-else"), false);
  assert.deepEqual(onlyRecent.map((r) => r.uid), ["recent", "older"]);
});

test("WO-9a Item 10: faint pictures get a blended palette and invisible pictures save a good record with empty palette", async () => {
  const faintUrl = "https://x.test/faint.png";
  const clearUrl = "https://x.test/clear.png";
  const faintPx = new Uint8ClampedArray(64 * 64 * 4);
  for (let i = 0; i < faintPx.length; i += 4) faintPx.set([0, 0, 0, 96], i);
  const clearPx = new Uint8ClampedArray(64 * 64 * 4);
  let fetches = 0;

  const idx = createImageIndex({
    indexedDB: fakeIDB(),
    thumbs: null,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async (url) => { fetches += 1; return { ok: true, blob: async () => ({ url }) }; },
    decode: async (blob) => ({ rgba: blob.url === faintUrl ? faintPx : clearPx, w: 256, h: 128 }),
    settings: { colors: () => true, readText: () => false },
  });

  await idx.enqueue([
    { key: faintUrl, url: faintUrl },
    { key: clearUrl, url: clearUrl },
  ]);
  await settle(idx);

  const faintRec = idx.records.get(faintUrl);
  assert.equal(faintRec.failed, undefined);
  assert.ok(faintRec.palette.length >= 1);
  assert.equal(faintRec.w, 256);

  const clearRec = idx.records.get(clearUrl);
  assert.equal(clearRec.failed, undefined);
  assert.deepEqual(clearRec.palette, []);
  assert.equal(clearRec.w, 256);
  assert.equal(clearRec.h, 128);
  assert.equal(idx.status().failed, 0);

  // Treated as fresh on a second enqueue (no refetch).
  const before = fetches;
  await idx.enqueue([{ key: clearUrl, url: clearUrl }]);
  await settle(idx);
  assert.equal(fetches, before);
  idx.dispose();
});

test("WO-10a R18: isProxyableUrl refuses CGNAT, IETF, benchmark, multicast/reserved IPv4 ranges and private suffixes", () => {
  const refused = [
    "http://100.64.0.1/a.png",
    "http://100.127.255.254/a.png",
    "http://192.0.0.1/a.png",
    "http://198.18.0.1/a.png",
    "http://198.19.255.254/a.png",
    "http://224.0.0.1/a.png",
    "http://239.255.255.250/a.png",
    "http://240.0.0.1/a.png",
    "http://255.255.255.255/a.png",
    "http://[::ffff:100.64.0.1]/a.png",
    "http://[::ffff:198.18.0.1]/a.png",
    "https://app.internal/a.png",
    "https://printer.lan/a.png",
    "https://nas.home.arpa/a.png",
    "https://mac.tail123.ts.net/a.png",
    "https://mac.tail123.ts.net./a.png",
  ];
  for (const url of refused) {
    assert.equal(isProxyableUrl(url), false, `expected refused: ${url}`);
  }
  const allowed = [
    "http://100.63.255.255/a.png",
    "http://100.128.0.1/a.png",
    "http://192.0.1.1/a.png",
    "http://198.17.0.1/a.png",
    "http://198.20.0.1/a.png",
    "http://223.255.255.255/a.png",
    "https://cdn.example.com/a.png",
  ];
  for (const url of allowed) {
    assert.equal(isProxyableUrl(url), true, `expected allowed: ${url}`);
  }
});

test("WO-10a R19: encBlobs drops decrypted blobs over 4 MB and caps total held bytes at 32 MB, re-decrypting unheld blobs in ocrJob", async () => {
  assert.equal(ENC_BLOB_MAX_BYTES, 4 * 1024 * 1024);
  assert.equal(ENC_BLOBS_MAX_TOTAL_BYTES, 32 * 1024 * 1024);

  const calls = new Map();
  const makeSizedBlob = (size) => ({ size, arrayBuffer: async () => new ArrayBuffer(0) });

  // 1. One blob > 4 MB is NOT held across color -> ocr (decrypted twice)
  const bigKey = "https://firebasestorage.googleapis.com/v0/b/x/o/big.png.enc";
  const smallKey = "https://firebasestorage.googleapis.com/v0/b/x/o/small.png.enc";
  const idx = createImageIndex({
    indexedDB: fakeIDB(),
    thumbs: null,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    decode: async () => ({ rgba: solid(20, 120, 220), w: 600, h: 400 }),
    decodeFull: async () => ({ rgb: new Uint8Array(3), width: 1, height: 1, w: 600, h: 400 }),
    ocr: { readImageText: async () => "ok" },
    settings: { colors: () => true, readText: () => true },
  });

  // 8 x 4 MB = 32 MB held; 9th x 4 MB exceeds 32 MB cap and must be decrypted again in ocrJob; > 4 MB big blob must also decrypt twice.
  const items = [
    {
      key: bigKey,
      url: bigKey,
      encrypted: true,
      bytes: async () => {
        calls.set(bigKey, (calls.get(bigKey) || 0) + 1);
        return makeSizedBlob(ENC_BLOB_MAX_BYTES + 1);
      },
    },
    {
      key: smallKey,
      url: smallKey,
      encrypted: true,
      bytes: async () => {
        calls.set(smallKey, (calls.get(smallKey) || 0) + 1);
        return makeSizedBlob(1024);
      },
    },
  ];
  // Add 9 items of 4 MB each (smallKey already holds 1024 bytes, so 7 x 4 MB fit under 32 MB and 8th/9th exceed 32 MB).
  for (let i = 0; i < 9; i += 1) {
    const key = `https://firebasestorage.googleapis.com/v0/b/x/o/four-${i}.png.enc`;
    items.push({
      key,
      url: key,
      encrypted: true,
      bytes: async () => {
        calls.set(key, (calls.get(key) || 0) + 1);
        return makeSizedBlob(ENC_BLOB_MAX_BYTES);
      },
    });
  }

  await idx.enqueue(items);
  await settle(idx);

  assert.equal(calls.get(bigKey), 2, "blob over 4 MB must not be held and must re-decrypt for OCR");
  assert.equal(calls.get(smallKey), 1, "small blob within caps is held and decrypted once");
  let heldOnce = 0;
  let redecrypted = 0;
  for (let i = 0; i < 9; i += 1) {
    const c = calls.get(`https://firebasestorage.googleapis.com/v0/b/x/o/four-${i}.png.enc`);
    if (c === 1) heldOnce += 1;
    else if (c === 2) redecrypted += 1;
  }
  assert.equal(heldOnce, 7, "at most 7 x 4 MB fit alongside 1 KB under 32 MB total");
  assert.equal(redecrypted, 2, "blobs beyond 32 MB total must re-decrypt in ocrJob");
  idx.dispose();
});

test("WO-15 S2 (MF 2): pump() clears disabled colorQ, blocked non-helper ocrQ, and disabled vecReadyQ without stalling", async () => {
  // Stall 1: turning colors off while colorQ is non-empty must drain vecQ and end not busy.
  const idb1 = fakeIDB();
  const palettedKey = "https://x.test/paletted.png";
  const pal = [{ hex: "#cc2222", lab: [50, 50, 30], weight: 1 }];
  {
    const seed = createImageIndex({ indexedDB: idb1, thumbs: null });
    await seed.load();
    await new Promise((r) => {
      const req = idb1.open(IMAGE_DB, 1);
      req.onsuccess = () => {
        const put = req.result.transaction(STORE_IMAGE_INDEX, "readwrite").objectStore(STORE_IMAGE_INDEX)
          .put({ palette: pal, w: 100, h: 100, at: 1000, v: IMAGE_INDEX_V }, palettedKey);
        put.onsuccess = r;
      };
    });
    seed.dispose();
  }
  let colorsOn = true;
  let startedColor = 0;
  let releaseColor;
  const holdColor = new Promise((r) => { releaseColor = r; });
  const embedded1 = [];
  const vecStore1 = createImageVectorStore({ indexedDB: fakeIDB(), dim: 4, modelKey: "m" });
  const idx1 = createImageIndex({
    indexedDB: idb1,
    thumbs: null,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async (u) => {
      if (u !== palettedKey) {
        startedColor += 1;
        if (startedColor === 1) colorsOn = false;
        await holdColor;
      }
      return { ok: true, blob: async () => new Blob([new Uint8Array([1])]) };
    },
    decode: async () => ({ rgba: solid(224, 32, 32), w: 200, h: 200 }),
    vectors: () => vecStore1,
    clip: () => ({ embedImage: async () => { embedded1.push(1); return new Float32Array([1, 0, 0, 0]); } }),
    settings: { colors: () => colorsOn, vectors: () => true },
  });
  await idx1.enqueue([
    { key: "https://x.test/c1.png", url: "https://x.test/c1.png" },
    { key: "https://x.test/c2.png", url: "https://x.test/c2.png" },
    { key: "https://x.test/c3.png", url: "https://x.test/c3.png" },
    { key: palettedKey, url: palettedKey },
  ]);
  for (let i = 0; i < 40 && startedColor < 1; i += 1) await new Promise((r) => setTimeout(r, 2));
  releaseColor();
  await settle(idx1);
  assert.equal(idx1.status().busy, false);
  assert.equal(idx1.status().pending, 0);
  assert.equal(idx1.status().vectorPending, 0);
  assert.equal(vecStore1.has(palettedKey), true, "paletted item embedded after colorQ cleared");
  assert.equal(idx1.records.has("https://x.test/c3.png"), false, "unstarted color item pruned");
  idx1.dispose();
  vecStore1.dispose();

  // Stall 2: ocrBlocked on https1 must not block local helperPath item behind https2.
  const idb2 = fakeIDB();
  const helperCalls = [];
  const idx2 = createImageIndex({
    indexedDB: idb2,
    thumbs: null,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async () => ({ ok: true, blob: async () => new Blob([new Uint8Array([1])]) }),
    decode: async () => ({ rgba: solid(20, 120, 220), w: 400, h: 300 }),
    decodeFull: async () => ({ rgb: new Uint8Array(3), width: 1, height: 1, w: 400, h: 300 }),
    ocr: { readImageText: async () => null },
    helperText: async (p) => { helperCalls.push(p); return "ok"; },
    settings: { colors: () => true, readText: () => true },
  });
  await idx2.enqueue([
    { key: "https://x.test/o1.png", url: "https://x.test/o1.png" },
    { key: "https://x.test/o2.png", url: "https://x.test/o2.png" },
    { key: "file:///tmp/local.png", url: "file:///tmp/local.png", path: "/tmp/local.png" },
  ]);
  await settle(idx2);
  assert.equal(idx2.status().busy, false);
  assert.equal(idx2.status().textPending, 0);
  assert.deepEqual(helperCalls, ["/tmp/local.png"]);
  assert.equal(idx2.records.get("file:///tmp/local.png")?.text, "ok");
  idx2.dispose();

  // Stall 3: turning vectors off while vecReadyQ holds MAX_VECTOR_BLOBS (4) must release blobs and unblock colorQ.
  let vecOn = true;
  let releaseFirstEmbed;
  let embedCalls = 0;
  const firstEmbed = new Promise((r) => { releaseFirstEmbed = r; });
  const vecStore3 = createImageVectorStore({ indexedDB: fakeIDB(), dim: 4, modelKey: "m" });
  const idx3 = createImageIndex({
    indexedDB: fakeIDB(),
    thumbs: null,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async () => ({ ok: true, blob: async () => new Blob([new Uint8Array([1])]) }),
    decode: async () => ({ rgba: solid(30, 200, 30), w: 200, h: 200 }),
    vectors: () => vecStore3,
    clip: () => ({
      embedImage: async () => {
        embedCalls += 1;
        if (embedCalls === 1) await firstEmbed;
        return new Float32Array([1, 0, 0, 0]);
      },
    }),
    settings: { colors: () => true, vectors: () => vecOn },
  });
  await idx3.enqueue([
    { key: "https://x.test/v1.png", url: "https://x.test/v1.png" },
    { key: "https://x.test/v2.png", url: "https://x.test/v2.png" },
    { key: "https://x.test/v3.png", url: "https://x.test/v3.png" },
    { key: "https://x.test/v4.png", url: "https://x.test/v4.png" },
    { key: "https://x.test/v5.png", url: "https://x.test/v5.png" },
    { key: "https://x.test/v6.png", url: "https://x.test/v6.png" },
  ]);
  for (let i = 0; i < 60 && (embedCalls < 1 || idx3.records.size < 4); i += 1) await new Promise((r) => setTimeout(r, 5));
  // Turn vectors off WITHOUT calling cancelVectors(); release blocked embed.
  vecOn = false;
  releaseFirstEmbed();
  await settle(idx3);
  assert.equal(idx3.status().busy, false);
  assert.equal(idx3.status().pending, 0);
  assert.equal(idx3.status().vectorPending, 0);
  assert.equal(idx3.records.size, 6, "all 6 items paletted after vecReadyQ cleared");
  idx3.dispose();
  vecStore3.dispose();
});

test("WO-15 S2 (MF 2): queued claim tokens prevent duplicate jobs across remove/stop+re-enqueue, and stop() halts idle-parked jobs", async () => {
  // 1. remove() + re-enqueue while vectorJob #1 awaits embedImage must not allow a third duplicate embed.
  let releaseEmbed1;
  const embed1Hold = new Promise((r) => { releaseEmbed1 = r; });
  let embedCalls = 0;
  const vecStore = createImageVectorStore({ indexedDB: fakeIDB(), dim: 4, modelKey: "m" });
  const itemK1 = { key: "https://x.test/k1.png", url: "https://x.test/k1.png" };
  const idx = createImageIndex({
    indexedDB: fakeIDB(),
    thumbs: null,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async () => ({ ok: true, blob: async () => new Blob([new Uint8Array([1])]) }),
    decode: async () => ({ rgba: solid(200, 40, 40), w: 200, h: 200 }),
    vectors: () => vecStore,
    clip: () => ({
      embedImage: async () => {
        embedCalls += 1;
        if (embedCalls === 1) await embed1Hold;
        return new Float32Array([1, 0, 0, 0]);
      },
    }),
    settings: { colors: () => true, vectors: () => true },
  });
  await idx.enqueue([itemK1]);
  for (let i = 0; i < 60 && embedCalls < 1; i += 1) await new Promise((r) => setTimeout(r, 2));
  assert.equal(embedCalls, 1);
  await idx.remove(itemK1.key);
  await idx.enqueue([itemK1]);
  // Let colorJob #2 finish and queue vectorJob #2 into vecReadyQ while #1 still holds activeVector.
  for (let i = 0; i < 60 && !idx.records.has(itemK1.key); i += 1) await new Promise((r) => setTimeout(r, 2));
  releaseEmbed1();
  await new Promise((r) => setTimeout(r, 2));
  await idx.enqueue([itemK1]);
  await settle(idx);
  assert.equal(embedCalls, 2, "removed #1 + one replacement #2 only (no duplicate #3)");
  assert.equal(vecStore.has(itemK1.key), true);
  idx.dispose();
  vecStore.dispose();

  // 2. stop() + re-enqueue while colorJob #1 is in flight must not start a duplicate fetch.
  let releaseFetch;
  const fetchHold = new Promise((r) => { releaseFetch = r; });
  let fetches = 0;
  const idx2 = createImageIndex({
    indexedDB: fakeIDB(),
    thumbs: null,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async () => {
      fetches += 1;
      await fetchHold;
      return { ok: true, blob: async () => new Blob([new Uint8Array([1])]) };
    },
    decode: async () => ({ rgba: solid(40, 200, 40), w: 200, h: 200 }),
    settings: { colors: () => true },
  });
  await idx2.enqueue([itemK1]);
  for (let i = 0; i < 40 && fetches < 1; i += 1) await new Promise((r) => setTimeout(r, 2));
  idx2.stop();
  await idx2.enqueue([itemK1]);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(fetches, 1, "no duplicate fetch while pre-stop colorJob is in flight");
  releaseFetch();
  await settle(idx2);
  assert.equal(fetches, 1);
  assert.equal(idx2.status().busy, false);
  idx2.dispose();

  // 3. Jobs parked in whenIdle() must not start after stop().
  const idleWaiters = [];
  let idleFetches = 0;
  let idleHelper = 0;
  let idleOcr = 0;
  const idx3 = createImageIndex({
    indexedDB: fakeIDB(),
    thumbs: null,
    idle: (fn) => idleWaiters.push(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async () => { idleFetches += 1; return { ok: true, blob: async () => new Blob([new Uint8Array([1])]) }; },
    decode: async () => ({ rgba: solid(20, 20, 220), w: 300, h: 300 }),
    decodeFull: async () => ({ rgb: new Uint8Array(3), width: 1, height: 1, w: 300, h: 300 }),
    ocr: { readImageText: async () => { idleOcr += 1; return "txt"; } },
    helperText: async () => { idleHelper += 1; return "hlp"; },
    settings: { colors: () => true, readText: () => true },
  });
  // Case 3a: colorJob parked in whenIdle
  await idx3.enqueue([{ key: "https://x.test/p1.png", url: "https://x.test/p1.png" }]);
  await new Promise((r) => setTimeout(r, 15));
  idx3.stop();
  for (const fn of idleWaiters.splice(0)) fn();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(idleFetches, 0, "colorJob parked in whenIdle stopped");
  assert.equal(idx3.status().busy, false);

  // Case 3b: helperTextJob parked in whenIdle (colors off so ocrQ runs directly)
  const idleWaitersH = [];
  const idxH = createImageIndex({
    indexedDB: fakeIDB(),
    thumbs: null,
    idle: (fn) => idleWaitersH.push(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    helperText: async () => { idleHelper += 1; return "hlp"; },
    settings: { colors: () => false, readText: () => false },
  });
  await idxH.enqueue([{ key: "file:///tmp/p2.png", url: "file:///tmp/p2.png", path: "/tmp/p2.png" }]);
  await new Promise((r) => setTimeout(r, 15));
  idxH.stop();
  for (const fn of idleWaitersH.splice(0)) fn();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(idleHelper, 0, "helperTextJob parked in whenIdle stopped");
  assert.equal(idxH.status().busy, false);

  // Case 3c: ocrJob parked in whenIdle
  const idleWaitersO = [];
  const idxO = createImageIndex({
    indexedDB: fakeIDB(),
    thumbs: null,
    idle: (fn) => idleWaitersO.push(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async () => { idleFetches += 1; return { ok: true, blob: async () => new Blob([new Uint8Array([1])]) }; },
    decodeFull: async () => ({ rgb: new Uint8Array(3), width: 1, height: 1, w: 300, h: 300 }),
    ocr: { readImageText: async () => { idleOcr += 1; return "txt"; } },
    settings: { colors: () => false, readText: () => true },
  });
  await idxO.enqueue([{ key: "https://x.test/p3.png", url: "https://x.test/p3.png" }]);
  await new Promise((r) => setTimeout(r, 15));
  idxO.stop();
  for (const fn of idleWaitersO.splice(0)) fn();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(idleFetches, 0, "ocrJob parked in whenIdle stopped before fetch");
  assert.equal(idleOcr, 0, "ocrJob parked in whenIdle stopped before OCR");
  assert.equal(idxO.status().busy, false);

  idx3.dispose();
  idxH.dispose();
  idxO.dispose();
});

test("WO-15 S2 (MF 3): load() racing remove() does not resurrect, off-mode remove deletes vector on resume, invalid bytes obeys cooldown", async () => {
  // 1. load() racing remove("k1") must not resurrect "k1".
  const backing = new Map([["k1", { palette: [{ hex: "#112233", lab: [20, 0, -10], weight: 1 }], w: 10, h: 10, at: 1, v: IMAGE_INDEX_V }]]);
  let releaseLoad;
  const slowFactory = {
    open() {
      const req = {};
      queueMicrotask(() => {
        req.result = {
          version: 1,
          objectStoreNames: { contains: () => true },
          transaction(_name, mode) {
            return {
              objectStore() {
                return {
                  getAllKeys() {
                    const r = {};
                    const snap = [...backing.keys()];
                    if (mode === "readonly") {
                      releaseLoad = () => { r.result = snap; r.onsuccess?.(); };
                    } else {
                      queueMicrotask(() => { r.result = snap; r.onsuccess?.(); });
                    }
                    return r;
                  },
                  getAll() {
                    const r = {};
                    const snap = [...backing.values()];
                    queueMicrotask(() => { r.result = snap; r.onsuccess?.(); });
                    return r;
                  },
                  delete(k) {
                    const r = {};
                    queueMicrotask(() => { backing.delete(k); r.onsuccess?.(); });
                    return r;
                  },
                };
              },
            };
          },
          close() {},
        };
        req.onsuccess?.();
      });
      return req;
    },
  };
  const idxRace = createImageIndex({ indexedDB: slowFactory, thumbs: null });
  const loadP = idxRace.load();
  for (let i = 0; i < 20 && !releaseLoad; i += 1) await new Promise((r) => setTimeout(r, 1));
  await idxRace.remove("k1");
  releaseLoad();
  await loadP;
  assert.equal(idxRace.records.has("k1"), false, "deleted record must not resurrect when load() resolves");
  idxRace.dispose();

  // 2. remove("k1") while image-vectors is off deletes the vector once vectors turn on and resumeVectors() runs, without opening DB while off.
  const sharedVecIdb = fakeIDB();
  const vecSeed = createImageVectorStore({ indexedDB: sharedVecIdb, dim: 4, modelKey: "m" });
  await vecSeed.load();
  await vecSeed.put("k1", new Float32Array([1, 0, 0, 0]));
  vecSeed.dispose();

  let vecOn = false;
  let createdVecStore = null;
  const idxOff = createImageIndex({
    indexedDB: fakeIDB(),
    thumbs: null,
    vectors: () => {
      createdVecStore = createImageVectorStore({ indexedDB: sharedVecIdb, dim: 4, modelKey: "m" });
      return createdVecStore;
    },
    settings: { colors: () => true, vectors: () => vecOn },
  });
  await idxOff.remove("k1");
  assert.equal(createdVecStore, null, "VECTOR_DB must not be opened while image-vectors is off");
  vecOn = true;
  await idxOff.resumeVectors();
  assert.ok(createdVecStore, "vector store created when vectors turned on");
  assert.equal(idxOff.records.has("k1"), false);
  assert.equal(createdVecStore.has("k1"), false, "pending vector delete drained on resumeVectors()");
  idxOff.dispose();
  createdVecStore.dispose();

  // 3. New "invalid image bytes" failure carries v: IMAGE_INDEX_V and obeys RETRY_MS cooldown.
  let t = 1_000_000;
  let bytesCalls = 0;
  const idxBad = createImageIndex({
    indexedDB: fakeIDB(),
    thumbs: null,
    now: () => t,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    settings: { colors: () => true },
  });
  const badItem = { key: "fig-bad", bytes: async () => { bytesCalls += 1; return "data:image/png;base64,%%%"; } };
  await idxBad.enqueue([badItem]);
  await settle(idxBad);
  assert.equal(bytesCalls, 1);
  assert.equal(idxBad.records.get("fig-bad")?.failed, true);
  assert.equal(idxBad.records.get("fig-bad")?.reason, "invalid image bytes");
  assert.equal(idxBad.records.get("fig-bad")?.v, IMAGE_INDEX_V);

  t += 100;
  await idxBad.enqueue([badItem]);
  await settle(idxBad);
  assert.equal(bytesCalls, 1, "must not immediately retry versioned invalid-image-bytes failure within RETRY_MS");
  idxBad.dispose();
});

test("WO-15 S3 (MF 4): isProxyableUrl allows public storage.googleapis.com and *.appspot.com while refusing Roam bucket, firebasestorage, and .enc", () => {
  // Public GCS and App Engine images are allowed through the CORS proxy.
  assert.equal(isProxyableUrl("https://storage.googleapis.com/public-lab-bucket/fig1.png"), true);
  assert.equal(isProxyableUrl("https://public-lab-bucket.storage.googleapis.com/fig1.png"), true);
  assert.equal(isProxyableUrl("https://my-blog.appspot.com/chart.png"), true);

  // Roam's own uploads and .enc addresses are always refused.
  assert.equal(isProxyableUrl("https://firebasestorage.googleapis.com/v0/b/x/o/a.png"), false);
  assert.equal(isProxyableUrl("https://sub.firebasestorage.googleapis.com/v0/b/x/o/a.png"), false);
  assert.equal(isProxyableUrl("https://firescript-577a2.appspot.com/imgs/a.png"), false);
  assert.equal(isProxyableUrl("https://firescript-577a2.appspot.com.storage.googleapis.com/imgs/a.png"), false);
  assert.equal(isProxyableUrl("https://storage.googleapis.com/firescript-577a2.appspot.com/imgs/a.png"), false);
  assert.equal(isProxyableUrl("https://storage.googleapis.com/download/storage/v1/b/FIRESCRIPT-577A2.APPSPOT.COM/o/a.png"), false);
  assert.equal(isProxyableUrl("https://storage.googleapis.com/public-lab-bucket/secret.png.enc"), false);
  assert.equal(isProxyableUrl("https://my-blog.appspot.com/secret.png.enc"), false);
});

test("WO-15 S4 (MF 5): .enc decrypt/decode failures stay in session memory and legacy stored ones are ignored on load", async () => {
  const idb = fakeIDB();
  const encUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2FgraphA%2Fpic.png.enc?alt=media";
  const encDecodeUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2FgraphA%2Fbad.png.enc?alt=media";

  // 1. Graph C (wrong password) hits decrypt + decode failures on an empty shared DB: kept in memory, NOT written to IDB.
  const idxC = createImageIndex({
    indexedDB: idb,
    thumbs: null,
    online: () => true,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    decode: async () => { throw new Error("corrupt decrypt"); },
    settings: { colors: () => true },
  });
  await idxC.enqueue([
    imageFeedItem({ key: encUrl, url: encUrl }, { encrypted: true, getFile: async () => null }),
    imageFeedItem({ key: encDecodeUrl, url: encDecodeUrl }, { encrypted: true, getFile: async () => new Blob([new Uint8Array([1])]) }),
  ]);
  await settle(idxC);
  assert.equal(idxC.records.get(encUrl)?.failed, true);
  assert.equal(idxC.records.get(encUrl)?.stage, "decrypt");
  assert.equal(idxC.records.get(encDecodeUrl)?.failed, true);
  assert.equal(idxC.records.get(encDecodeUrl)?.stage, "decode");
  assert.equal(idxC.status().failed, 2);
  const storeMap = idb.dbs.get(IMAGE_DB).stores.get(STORE_IMAGE_INDEX);
  assert.equal(storeMap.has(encUrl), false, ".enc decrypt failure must not be persisted to IDB");
  assert.equal(storeMap.has(encDecodeUrl), false, ".enc decode failure must not be persisted to IDB");
  idxC.dispose();

  // 2. Graph A (right password) opens the same shared DB and indexes encUrl immediately without 7-day lockout.
  const idxA = createImageIndex({
    indexedDB: idb,
    thumbs: null,
    online: () => true,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    decode: async () => ({ rgba: solid(224, 32, 32), w: 200, h: 200 }),
    settings: { colors: () => true },
  });
  await idxA.enqueue([
    imageFeedItem({ key: encUrl, url: encUrl }, { encrypted: true, getFile: async () => new Blob([new Uint8Array([1])]) }),
  ]);
  await settle(idxA);
  assert.equal(idxA.status().failed, 0);
  assert.equal(idxA.records.get(encUrl)?.failed, undefined);
  assert.ok(Array.isArray(idxA.records.get(encUrl)?.palette));
  idxA.dispose();

  // 3. Legacy stored .enc decrypt/decode failures from an earlier build are ignored on load; non-.enc decode failures still load.
  const oldDec = "https://firebasestorage.googleapis.com/v0/b/x/o/old-decrypt.png.enc?alt=media";
  const oldBad = "https://firebasestorage.googleapis.com/v0/b/x/o/old-decode.png.enc?alt=media";
  const plainBad = "https://example.com/corrupt.png";
  storeMap.set(oldDec, { failed: true, stage: "decrypt", reason: "old", at: Date.now() });
  storeMap.set(oldBad, { failed: true, stage: "decode", reason: "old", at: Date.now() });
  storeMap.set(plainBad, { failed: true, stage: "decode", reason: "bad png", at: Date.now() });
  const idxReload = createImageIndex({ indexedDB: idb, thumbs: null });
  await idxReload.load();
  assert.equal(idxReload.records.has(oldDec), false, "stored .enc decrypt failure ignored on load");
  assert.equal(idxReload.records.has(oldBad), false, "stored .enc decode failure ignored on load");
  assert.equal(idxReload.records.has(plainBad), true, "non-.enc decode failure still loads");
  idxReload.dispose();
});

test("WO-15 S6 (SF 1 & 2): replace-feed prunes failed/blocked/vectorFailed, remove decrements vectorFailed, and versionchange reopens DB once", async () => {
  // 1. SF 1: remove() decrements vectorFailed; replace:true prunes removed failures & seenBlocked; proxied/dead items drop from seenBlocked.
  const vecStore = createImageVectorStore({ indexedDB: fakeIDB(), dim: 4, modelKey: "m" });
  let proxyOn = false;
  let proxyFetches = 0;
  const idx = createImageIndex({
    indexedDB: fakeIDB(),
    thumbs: null,
    proxyUrl: () => "https://proxy.test",
    Image: fakeImageClass((u) => (u.includes("dead") ? "error" : "load")),
    probeTimeoutMs: 20,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async (u) => {
      if (u.startsWith("https://proxy.test/")) {
        proxyFetches += 1;
        throw new TypeError("proxy blocked");
      }
      if (u.includes("vecfail") || u.includes("good")) {
        return { ok: true, blob: async () => new Blob([new Uint8Array([1])]) };
      }
      throw new TypeError("CORS");
    },
    decode: async () => ({ rgba: solid(224, 32, 32), w: 200, h: 200 }),
    vectors: () => vecStore,
    clip: () => ({
      embedImage: async () => { throw new Error("bad image tensor"); },
      backends: () => ({ vision: "wasm" }),
    }),
    settings: { colors: () => true, vectors: () => true, proxyRead: () => proxyOn },
  });

  const blockedItem = { key: "https://example.com/blocked.png", url: "https://example.com/blocked.png" };
  const deadItem = { key: "https://example.com/dead.png", url: "https://example.com/dead.png" };
  const vecFailItem = { key: "https://example.com/vecfail.png", url: "https://example.com/vecfail.png" };
  const goodItem = { key: "https://example.com/good.png", url: "https://example.com/good.png" };
  await idx.enqueue([blockedItem, deadItem, vecFailItem]);
  await settle(idx);
  assert.equal(idx.status().failed, 2);
  assert.deepEqual(idx.status().failedByStage, { blocked: 1, dead: 1 });
  assert.equal(idx.status().vectorFailed, 1);

  // remove(vecFailItem) decrements vectorFailed back to 0.
  await idx.remove(vecFailItem.key);
  assert.equal(idx.status().vectorFailed, 0, "remove() must decrement vectorFailed");

  // Retry blocked through proxy -> fails with proxied:true -> dropped from seenBlocked, so a second retryBlocked() fetches 0 times.
  proxyOn = true;
  await idx.retryBlocked();
  await settle(idx);
  assert.equal(proxyFetches, 1);
  assert.equal(idx.records.get(blockedItem.key)?.proxied, true);
  await idx.retryBlocked();
  await settle(idx);
  assert.equal(proxyFetches, 1, "proxied blocked failure removed from seenBlocked");

  // Full feed with replace:true containing only goodItem prunes deadItem & blockedItem from status().failed.
  await idx.enqueue([goodItem], { replace: true });
  await settle(idx);
  assert.equal(idx.status().failed, 0, "replace:true prunes removed failed pictures from status().failed");
  assert.deepEqual(idx.status().failedByStage, {});
  idx.dispose();
  vecStore.dispose();

  // 2. SF 2: image-index.js evicts dbPromise on versionchange/close and retries once in withStore.
  const idb2 = fakeIDB();
  let opens = 0;
  let failNextTx = false;
  const origOpen = idb2.open.bind(idb2);
  idb2.open = (...args) => {
    opens += 1;
    const req = origOpen(...args);
    const prevSuccess = () => {
      const db = req.result;
      if (db && !db._wrapped) {
        db._wrapped = true;
        const origTx = db.transaction.bind(db);
        db.transaction = (...txArgs) => {
          if (failNextTx) {
            failNextTx = false;
            throw new Error("InvalidStateError: database closing");
          }
          return origTx(...txArgs);
        };
      }
    };
    const origDesc = Object.getOwnPropertyDescriptor(req, "onsuccess");
    let userSuccess = origDesc?.value;
    Object.defineProperty(req, "onsuccess", {
      configurable: true,
      get: () => userSuccess,
      set: (fn) => {
        userSuccess = (ev) => { prevSuccess(); fn?.(ev); };
      },
    });
    return req;
  };
  const idxReopen = createImageIndex({
    indexedDB: idb2,
    thumbs: null,
    idle: (fn) => setImmediate(fn),
    later: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    fetch: async () => ({ ok: true, blob: async () => new Blob([new Uint8Array([1])]) }),
    decode: async () => ({ rgba: solid(20, 120, 220), w: 200, h: 200 }),
    settings: { colors: () => true },
  });
  await idxReopen.load();
  const opensAfterLoad = opens;
  // Trigger transaction throw on stale handle -> withStore must reopen once and succeed.
  failNextTx = true;
  await idxReopen.enqueue([{ key: "https://example.com/reopen.png", url: "https://example.com/reopen.png" }]);
  await settle(idxReopen);
  assert.equal(opens, opensAfterLoad + 1, "image-index must reopen DB once after transaction error");
  assert.equal(idb2.dbs.get(IMAGE_DB).stores.get(STORE_IMAGE_INDEX).has("https://example.com/reopen.png"), true);
  // Trigger onversionchange -> dbPromise evicted -> next write reopens cleanly without throwing.
  const openBeforeVC = opens;
  idb2.dbs.get(IMAGE_DB).onversionchange?.({ newVersion: 2 });
  await idxReopen.enqueue([{ key: "https://example.com/after-vc.png", url: "https://example.com/after-vc.png" }]);
  await settle(idxReopen);
  assert.equal(opens, openBeforeVC + 1, "onversionchange evicts dbPromise so next write reopens cleanly");
  assert.equal(idb2.dbs.get(IMAGE_DB).stores.get(STORE_IMAGE_INDEX).has("https://example.com/after-vc.png"), true);
  idxReopen.dispose();
});
