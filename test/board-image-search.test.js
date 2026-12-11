// Board-view integration tests for WO-9a (items 1, 4, 5, 6, 11, 12, 14):
// - missing api.file.get via real createHost skips .enc without writing decrypt failures
// - 20,000-row image list prepares once, reads searchText, delays enqueue by TYPING_PAUSE_MS, cancels on typing/close,
//   reuses prepared kind:"image" rows for meaning search, and does nothing on second keystroke
// - turning on image-proxy-read via setSettings retries blocked images without a new search
// - Quick Look Copy image falls back to fetchViaProxy when image-proxy-read is on and URL is proxyable
// - two mounted board views share one CLIP engine and one vector store; closing one keeps the other alive
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";

import { disposeSharedClipEngine, sharedClipEngine } from "../src/host/clip-web.js";
import { DIAGRAM_DB, DIAGRAM_DB_VERSION, IMAGE_DB, STORE_IMAGE_INDEX, STORE_PARSE, STORE_PARSE_IMAGES, STORE_PARSE_INDEX } from "../src/host/diagram-db.js";
import { sharedDeviceOcr } from "../src/host/device-ocr.js";
import { IMAGE_INDEX_V, TYPING_PAUSE_MS } from "../src/host/image-index.js";
import { disposeSharedImageVectorStore, sharedImageVectorStore } from "../src/host/image-vectors.js";
import { createParseStore, imageKey } from "../src/host/parse-store.js";
import { createHost } from "../src/host/roam.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { CLIP_MODEL_INFO } from "../src/model/clip/manifest.js";
import { CLIP_DIM, normalizeVector } from "../src/model/clip/rank.js";
import { colorPalette } from "../src/model/color.js";
import { FILTER_DEBOUNCE_MS } from "../src/model/filter-browse.js";
import { NEUTRAL_PROMPTS } from "../src/model/image-search.js";
import { PARSE_REV } from "../src/model/parse/index.js";
import { mountBoardView } from "../src/view/board-view.js";
import { QUIET_MAX_MS } from "../src/view/panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

function makeDb() {
  const db = {
    version: 0,
    stores: new Map(),
    objectStoreNames: { contains: (name) => db.stores.has(name) },
    createObjectStore(name) {
      if (!db.stores.has(name)) db.stores.set(name, new Map());
    },
    transaction(name) {
      const map = db.stores.get(name);
      const ask = (fn) => {
        const req = {};
        queueMicrotask(() => { req.result = fn(); req.onsuccess?.(); });
        return req;
      };
      return {
        objectStore: () => ({
          get: (k) => ask(() => map.get(k)),
          put: (v, k) => ask(() => { map.set(k, v); return k; }),
          delete: (k) => ask(() => { map.delete(k); }),
          getAllKeys: () => ask(() => [...map.keys()]),
          getAll: () => ask(() => [...map.values()]),
        }),
      };
    },
    closed: false,
    close() { db.closed = true; },
  };
  return db;
}

function fakeIDB() {
  const dbs = new Map();
  return {
    dbs,
    open(name, version) {
      const req = {};
      queueMicrotask(() => {
        let db = dbs.get(name);
        if (!db) { db = makeDb(); dbs.set(name, db); }
        req.result = db;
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

function fakeImageClass(behavior = "load") {
  return class FakeImage {
    set src(url) {
      this._src = url;
      if (!url) return;
      const mode = typeof behavior === "function" ? behavior(url) : behavior;
      if (mode === "load") queueMicrotask(() => this.onload?.());
      else if (mode === "error") queueMicrotask(() => this.onerror?.(new Error("broken")));
    }
    get src() { return this._src || ""; }
  };
}

function makeBoardFixture({
  boardUid = "board0001",
  cards = [],
  settings = {},
  hostOverrides = {},
  idb = fakeIDB(),
  fetchImpl = null,
  ImageImpl = fakeImageClass("load"),
  stub = null,
} = {}) {
  const ownStub = !stub;
  const dom = stub || createDomStub();
  const restoreDom = ownStub ? dom.install() : () => {};
  dom.window.indexedDB = idb;
  dom.window.Image = ImageImpl;
  if (fetchImpl) dom.window.fetch = fetchImpl;
  if (!dom.window.ClipboardItem) {
    dom.window.ClipboardItem = class FakeClipboardItem {
      constructor(data) { this.data = data; }
    };
  }
  const clipboardWrites = [];
  if (!dom.window.navigator) dom.window.navigator = {};
  dom.window.navigator.clipboard = {
    write: async (items) => { clipboardWrites.push(items); },
    writeText: async () => {},
  };

  const children = cards.map(([uid, string], order) => ({
    ":block/uid": uid,
    ":block/string": string,
    ":block/order": order,
    ":block/props": { ":plexus": { ":x": 40 + order * 300, ":y": 40, ":w": 240, ":h": 180 } },
    ":block/children": [],
  }));
  const board = buildBoard({
    ":block/uid": boardUid,
    ":block/string": "{{[[diagram]]:Test}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": children,
  }, { resolve: () => "", propsOf: () => null });

  const session = {
    uid: board.uid,
    board,
    rects: worldRects(board),
    links: [],
    coveredEdges: new Set(),
    busy: false,
    on() { return () => {}; },
    emit() {},
    release() {},
    setLinkMode() {},
  };
  for (const name of ["commitMove", "commitRects", "createCard", "addRefCards", "setString"]) {
    session[name] = () => Promise.resolve(`${name}-uid`);
  }

  const host = {
    graph: "TestGraph",
    renderString(el, string) { el.textContent = string; },
    renderBlock() {},
    renderPage() {},
    unmount() {},
    pagePreview: () => ({ uid: "pg", exists: true, blocks: [] }),
    pullTree: () => [],
    blockString: (uid) => cards.find((c) => c[0] === uid)?.[1] ?? null,
    pageUid: () => "pg01",
    openBlock() {},
    openInSidebar() {},
    searchPages: () => [],
    searchBlocks: () => [],
    librarySearch: () => ({ rows: [], queries: [] }),
    related: () => [],
    cardStringForUid: (uid) => `((${uid}))`,
    blockPageUid: () => "",
    pdfPageUrl: () => "",
    listImageBlocks: () => [],
    graphEncrypted: () => false,
    corsProxyUrl: () => "https://proxy.test/cors",
    ...hostOverrides,
  };

  const mountEl = dom.document.createElement("div");
  mountEl.className = "pxd-mount";
  mountEl._rect = { left: 0, top: 0, width: 1000, height: 700, right: 1000, bottom: 700, x: 0, y: 0 };
  dom.document.body.append(mountEl);

  const view = mountBoardView({
    host,
    session,
    mountEl,
    settings: { get: (k) => settings[k] },
    version: "3.41.0",
    autofocus: true,
  });
  dom.flushFrames();

  const click = (el) => dom.dispatch(el, "click", { button: 0 });

  const openSearch = () => {
    const addBtn = view.root.querySelector(".pxd-toolbar__add");
    assert.ok(addBtn, "toolbar Add button must exist");
    click(addBtn);
    const tab = view.root.querySelector('[data-tab="search"]');
    if (tab) click(tab);
    dom.flushFrames();
  };

  const selectImageTypeOnly = () => {
    const hideAll = view.root.querySelector(".pxd-panel__type-none");
    if (hideAll) click(hideAll);
    const imgBox = view.root.querySelectorAll(".pxd-panel__type-box").find((b) => b.dataset.type === "image");
    assert.ok(imgBox, "Image type checkbox must exist");
    imgBox.checked = true;
    dom.dispatch(imgBox, "change");
  };

  const typeQuery = (text) => {
    const input = view.root.querySelector(".pxd-panel__input");
    assert.ok(input, "panel search input must exist");
    input.value = text;
    dom.dispatch(input, "input");
  };

  const pumpIdle = async (rounds = 6, stepMs = 15) => {
    for (let i = 0; i < rounds; i += 1) {
      dom.flushIdle();
      dom.flushFrames();
      await tick(stepMs);
    }
  };

  return {
    dom,
    view,
    host,
    idb,
    clipboardWrites,
    click,
    openSearch,
    selectImageTypeOnly,
    typeQuery,
    pumpIdle,
    restore() {
      view.dispose();
      restoreDom();
    },
  };
}

test("WO-9a Items 4 & 14: 20,000-row list prepares once, uses searchText, delays enqueue by TYPING_PAUSE_MS, cancels on close, and second keystroke prepares/enqueues nothing", async (t) => {
  const realFetch = globalThis.fetch;
  const realSetTimeout = globalThis.setTimeout;
  const scheduledMs = [];
  globalThis.setTimeout = (fn, ms, ...rest) => {
    scheduledMs.push(ms);
    return realSetTimeout(fn, ms, ...rest);
  };
  const fetches = [];
  const fetchSpy = async (url) => {
    fetches.push(url);
    return { ok: true, blob: async () => new Blob([new Uint8Array([1, 2])]) };
  };
  globalThis.fetch = fetchSpy;
  t.after(() => {
    globalThis.fetch = realFetch;
    globalThis.setTimeout = realSetTimeout;
  });

  const rows20k = new Array(20_000);
  rows20k[0] = {
    uid: "u0",
    string: "![](https://x.test/pic-0.png)",
    url: "https://x.test/pic-0.png",
    name: "pic-0.png",
    pageTitle: "Daily",
    edited: 20_000,
    count: 2,
    searchText: "pic-0.png\nSystem latency diagram\nArchitecture",
  };
  rows20k[1] = {
    uid: "u1",
    string: "![FallbackCaption](https://x.test/pic-1.png)",
    url: "https://x.test/pic-1.png",
    name: "FallbackCaption",
    pageTitle: "Lab",
    edited: 19_999,
    count: 1,
  };
  for (let i = 2; i < 20_000; i += 1) {
    rows20k[i] = {
      uid: `u${i}`,
      string: `![](https://x.test/pic-${i}.png)`,
      url: `https://x.test/pic-${i}.png`,
      name: `pic-${i}.png`,
      pageTitle: "Archive",
      edited: 20_000 - i,
      count: 1,
    };
  }

  let listCalls = 0;
  let searchTextReads = 0;
  let urlGets = 0;
  const row0 = rows20k[0];
  const rawSearchText = row0.searchText;
  Object.defineProperty(row0, "searchText", {
    enumerable: true,
    get() { searchTextReads += 1; return rawSearchText; },
  });
  Object.defineProperty(row0, "url", {
    enumerable: true,
    get() { urlGets += 1; return "https://x.test/pic-0.png"; },
  });

  const f = makeBoardFixture({
    fetchImpl: fetchSpy,
    hostOverrides: {
      listImageBlocks: () => { listCalls += 1; return rows20k; },
    },
  });
  t.after(f.restore);

  f.openSearch();
  f.selectImageTypeOnly();

  // Keystroke 1: clear scheduledMs after input (which starts panel's pauseThumbs 600ms timer)
  // so we observe timers scheduled by searchImageCards itself.
  f.typeQuery("latency");
  scheduledMs.length = 0;
  await tick(FILTER_DEBOUNCE_MS + 60);
  f.dom.flushIdle();
  assert.equal(listCalls, 1);
  assert.equal(searchTextReads, 1, "row 0 prepared once");
  assert.ok(scheduledMs.includes(TYPING_PAUSE_MS), "enqueue scheduled after TYPING_PAUSE_MS");
  const hits1 = [...f.view.root.querySelectorAll(".pxd-panel__row--image")];
  assert.equal(hits1.length, 1, "searchText word matches row 0");
  assert.equal(fetches.length, 0, "enqueue has not fired yet before TYPING_PAUSE_MS");

  // Closing the panel while the enqueue timer is pending cancels it (no fetch fires even after TYPING_PAUSE_MS).
  f.click(f.view.root.querySelector(".pxd-panel__close"));
  await tick(TYPING_PAUSE_MS + 80);
  await f.pumpIdle(3, 15);
  assert.equal(fetches.length, 0, "closing before TYPING_PAUSE_MS cancels pending enqueue");

  // Reopen -> fresh cache -> type -> wait past TYPING_PAUSE_MS -> enqueue fires once for the cached list.
  f.openSearch();
  f.typeQuery("latency");
  scheduledMs.length = 0;
  await tick(FILTER_DEBOUNCE_MS + 60);
  f.dom.flushIdle();
  assert.equal(listCalls, 2);
  assert.equal(searchTextReads, 2, "reopened list prepared once");
  assert.ok(scheduledMs.includes(TYPING_PAUSE_MS), "enqueue scheduled after TYPING_PAUSE_MS");
  await tick(TYPING_PAUSE_MS + 80);
  await f.pumpIdle(5, 15);
  assert.ok(fetches.length > 0, "enqueue fires after TYPING_PAUSE_MS");

  // Keystroke 2 on the SAME cached 20,000-row list: prepares nothing, enqueues nothing, and does no per-item toLowerCase/join!
  const urlGetsBefore = urlGets;
  const origLower = String.prototype.toLowerCase;
  const origJoin = Array.prototype.join;
  let lowerCalls = 0;
  let joinCalls = 0;
  String.prototype.toLowerCase = function (...args) { lowerCalls += 1; return origLower.apply(this, args); };
  Array.prototype.join = function (...args) { joinCalls += 1; return origJoin.apply(this, args); };
  try {
    f.typeQuery("FallbackCaption");
    scheduledMs.length = 0;
    await tick(FILTER_DEBOUNCE_MS + 60);
  } finally {
    String.prototype.toLowerCase = origLower;
    Array.prototype.join = origJoin;
  }
  assert.equal(listCalls, 2, "cached 20k list reused");
  assert.equal(searchTextReads, 2, "second keystroke prepares nothing");
  assert.equal(urlGets, urlGetsBefore, "second keystroke does not rebuild feed items");
  assert.equal(scheduledMs.includes(TYPING_PAUSE_MS), false, "second keystroke enqueues nothing");
  assert.ok(lowerCalls < 200, `20k-row second keystroke must not lowercase per item (got ${lowerCalls})`);
  assert.ok(joinCalls < 200, `20k-row second keystroke must not join per item (got ${joinCalls})`);
  const hits2 = [...f.view.root.querySelectorAll(".pxd-panel__row--image")];
  assert.equal(hits2.length, 1, "fallback search without searchText still matches row 1");

  // Close panel -> calls imgIndex.stop() so queued items do not keep fetching.
  f.click(f.view.root.querySelector(".pxd-panel__close"));
  await f.pumpIdle(3, 15);
  const countAfterClose = fetches.length;
  await f.pumpIdle(4, 15);
  assert.equal(fetches.length, countAfterClose, "no more queued fetches start after panel close");
});

test("WO-9a Item 1 (MF 1): board-view with createHost lacking api.file.get skips .enc pictures without writing decrypt failures", async (t) => {
  const encUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fsecret.png.enc?alt=media";
  const realHost = createHost({
    api: {
      graph: { isEncrypted: true },
      data: {
        q: () => [["u1", `![Secret](${encUrl})`, "Notes"]],
      },
    },
  });
  assert.equal(realHost.canGetFile(), false);

  const f = makeBoardFixture({
    hostOverrides: {
      graphEncrypted: () => realHost.graphEncrypted(),
      canGetFile: () => realHost.canGetFile(),
      getFile: (u) => realHost.getFile(u),
      listImageBlocks: () => realHost.listImageBlocks(),
    },
  });
  t.after(f.restore);

  f.openSearch();
  f.selectImageTypeOnly();
  f.typeQuery("Secret");
  await tick(FILTER_DEBOUNCE_MS + TYPING_PAUSE_MS + 100);
  await f.pumpIdle(5, 15);

  const hits = [...f.view.root.querySelectorAll(".pxd-panel__row--image")];
  assert.equal(hits.length, 1, "Secret .enc image row must be listed by searchImageCards");
  const imgDb = f.idb.dbs.get(IMAGE_DB);
  const rec = imgDb?.stores?.get(STORE_IMAGE_INDEX)?.get(encUrl);
  assert.equal(rec, undefined, "missing api.file.get must not persist a 7-day decrypt failure");
});

test("WO-9a Item 6 (SF 1): enabling image-proxy-read via view.setSettings retries blocked pictures without a new search", async (t) => {
  const realFetch = globalThis.fetch;
  const realCreateBitmap = globalThis.createImageBitmap;
  const blockedUrl = "https://figures.example/blocked.png";
  const proxy = "https://proxy.test/cors";
  const fetches = [];
  const fetchSpy = async (url) => {
    fetches.push(url);
    if (url === `${proxy}/${blockedUrl}`) {
      return {
        ok: true,
        headers: { get: () => "image/png" },
        blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }),
      };
    }
    throw new TypeError("CORS");
  };
  globalThis.fetch = fetchSpy;
  globalThis.createImageBitmap = async () => ({ width: 300, height: 200, close() {} });
  t.after(() => {
    globalThis.fetch = realFetch;
    globalThis.createImageBitmap = realCreateBitmap;
  });

  const rows = [{
    uid: "u1",
    string: `![Chart](${blockedUrl})`,
    url: blockedUrl,
    name: "Chart",
    pageTitle: "Lab",
    edited: 1000,
    count: 1,
  }];
  const f = makeBoardFixture({
    settings: { "image-proxy-read": false },
    fetchImpl: fetchSpy,
    hostOverrides: {
      listImageBlocks: () => rows,
      corsProxyUrl: () => proxy,
    },
  });
  t.after(f.restore);

  const origCreate = f.dom.document.createElement.bind(f.dom.document);
  f.dom.document.createElement = (tag) => {
    const el = origCreate(tag);
    if (tag === "canvas") {
      el.getContext = () => ({
        drawImage() {},
        fillRect() {},
        getImageData: (_x, _y, w, h) => {
          const data = new Uint8ClampedArray(w * h * 4);
          for (let i = 0; i < data.length; i += 4) data.set([224, 32, 32, 255], i);
          return { data };
        },
      });
    }
    return el;
  };

  f.openSearch();
  f.selectImageTypeOnly();
  f.typeQuery("Chart");
  await tick(FILTER_DEBOUNCE_MS + TYPING_PAUSE_MS + 100);
  await f.pumpIdle(8, 20);

  assert.ok(fetches.includes(blockedUrl), "initial direct fetch ran");
  assert.ok(fetches.every((u) => !u.startsWith(proxy)), "proxy must not be used when setting is off");
  const store = f.idb.dbs.get(IMAGE_DB).stores.get(STORE_IMAGE_INDEX);
  assert.equal(store.get(blockedUrl)?.stage, "blocked");

  // Turn on image-proxy-read through view.setSettings WITHOUT running a new search!
  fetches.length = 0;
  f.view.setSettings({ get: (k) => (k === "image-proxy-read" ? true : undefined) });
  await f.pumpIdle(10, 20);

  assert.ok(fetches.includes(`${proxy}/${blockedUrl}`), "setSettings(image-proxy-read: true) must retry blocked via proxy");
  assert.equal(store.get(blockedUrl)?.failed, undefined);
});

test("WO-9a Item 11: board-view Quick Look Copy image uses fetchViaProxy when image-proxy-read is on, leaves off unchanged", async (t) => {
  const url = "https://other-site.example/photo.png";
  const localUrl = "http://localhost:8080/local.png";
  const proxy = "https://proxy.test/cors";
  const fetches = [];
  const pngBlob = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
  const fetchSpy = async (u) => {
    fetches.push(u);
    if (u === `${proxy}/${url}`) {
      return {
        ok: true,
        headers: { get: () => "image/png" },
        blob: async () => pngBlob,
      };
    }
    throw new TypeError("CORS blocked");
  };

  const f = makeBoardFixture({
    cards: [
      ["img1", `![Photo](${url})`],
      ["img2", `![Local](${localUrl})`],
    ],
    settings: { "image-proxy-read": false },
    fetchImpl: fetchSpy,
    hostOverrides: { corsProxyUrl: () => proxy },
  });
  t.after(f.restore);

  // Select img1 via pointerdown/up on its card, then press Q to open Quick Look.
  const cardEl = f.view.root.querySelector('[data-uid="img1"]');
  assert.ok(cardEl);
  cardEl._rect = { left: 40, top: 40, width: 240, height: 180, right: 280, bottom: 220, x: 40, y: 40 };
  f.dom.dispatch(cardEl, "pointerdown", { button: 0, pointerId: 1, clientX: 60, clientY: 60 });
  f.dom.dispatch(f.dom.document, "pointerup", { button: 0, pointerId: 1, clientX: 60, clientY: 60 });
  f.dom.flushFrames();
  f.dom.document.activeElement = f.view.root;
  f.dom.dispatch(f.view.root, "keydown", { key: "q", code: "KeyQ" });
  f.dom.flushFrames();
  await tick(20);

  const copyBtn = f.view.root.querySelector(".pxd-ql__copy-image");
  assert.ok(copyBtn, "Quick Look Copy image button must be visible");

  // 1. Setting OFF -> direct fetch fails, proxy NOT called, clipboard empty.
  f.click(copyBtn);
  await tick(25);
  assert.deepEqual(fetches, [url]);
  assert.equal(f.clipboardWrites.length, 0);

  // 2. Setting ON -> direct fetch fails, proxy called once, clipboard receives PNG!
  f.view.setSettings({ get: (k) => (k === "image-proxy-read" ? true : undefined) });
  fetches.length = 0;
  f.click(copyBtn);
  await tick(25);
  assert.deepEqual(fetches, [url, `${proxy}/${url}`]);
  assert.equal(f.clipboardWrites.length, 1);

  // 3. Step to localhost picture -> non-proxyable URL must NEVER hit the proxy even with setting ON.
  fetches.length = 0;
  f.dom.dispatch(f.dom.window, "keydown", { key: "ArrowRight" });
  await tick(20);
  f.click(f.view.root.querySelector(".pxd-ql__copy-image"));
  await tick(25);
  assert.deepEqual(fetches, [localUrl]);
  assert.equal(f.clipboardWrites.length, 1);
});

test("WO-9a Item 12: two mounted board views share one CLIP engine and one vector store; disposing one keeps both alive for the other", async (t) => {
  t.after(() => {
    disposeSharedClipEngine();
    disposeSharedImageVectorStore();
  });
  disposeSharedClipEngine();
  disposeSharedImageVectorStore();

  const dom = createDomStub();
  const restoreDom = dom.install();
  t.after(restoreDom);

  const sharedIdb = fakeIDB();
  const vec = new Float32Array(CLIP_MODEL_INFO.dim);
  vec[0] = 1;

  const rows = [{
    uid: "u1",
    string: "![Cat](https://x.test/cat.png)",
    url: "https://x.test/cat.png",
    name: "Cat",
    pageTitle: "Pets",
    edited: 1000,
    count: 1,
  }];
  const a = makeBoardFixture({
    boardUid: "boardA",
    stub: dom,
    idb: sharedIdb,
    settings: { "image-vectors": true },
    hostOverrides: { listImageBlocks: () => rows },
  });
  const b = makeBoardFixture({
    boardUid: "boardB",
    stub: dom,
    idb: sharedIdb,
    settings: { "image-vectors": true },
    hostOverrides: { listImageBlocks: () => rows },
  });

  // Trigger image search on both boards and wait past FILTER_DEBOUNCE_MS so both acquire the shared vector store.
  a.openSearch();
  a.selectImageTypeOnly();
  a.typeQuery("Cat");
  b.openSearch();
  b.selectImageTypeOnly();
  b.typeQuery("Cat");
  await tick(FILTER_DEBOUNCE_MS + 60);

  const storeDuringBoth = sharedImageVectorStore({ graph: "TestGraph", indexedDB: sharedIdb, modelKey: CLIP_MODEL_INFO.key, dim: CLIP_MODEL_INFO.dim });
  await storeDuringBoth.put("https://x.test/cat.png", vec);
  assert.equal(storeDuringBoth.count(), 1);

  // Disposing Board A keeps the shared store alive for Board B.
  a.view.dispose();
  const storeAfterA = sharedImageVectorStore({ graph: "TestGraph", indexedDB: sharedIdb, modelKey: CLIP_MODEL_INFO.key, dim: CLIP_MODEL_INFO.dim });
  assert.equal(storeAfterA, storeDuringBoth, "shared vector store stays alive while Board B is mounted");
  assert.equal(storeAfterA.has("https://x.test/cat.png"), true);

  // Disposing Board B (the last board) disposes the shared store; next call gets a fresh instance.
  b.view.dispose();
  const storeAfterAll = sharedImageVectorStore({ graph: "TestGraph", indexedDB: sharedIdb, modelKey: CLIP_MODEL_INFO.key, dim: CLIP_MODEL_INFO.dim });
  assert.notEqual(storeAfterAll, storeDuringBoth, "shared vector store disposed when last board view lets go");
  assert.equal(sharedClipEngine() !== null, true);
  disposeSharedClipEngine();
  disposeSharedImageVectorStore();
});

// Helper: build a real createClipWeb-backed shared engine with controllable fake worker/assets for board-level tests.
function makeBoardClipHarness({
  onEmbedText = null,
  onEmbedImage = null,
  holdTextFetch = false,
  failStart = () => false,
} = {}) {
  const BASE = "https://pages.test/plexus/";
  const ORT = "https://cdn.test/ort/";
  const HF = "https://hf.test/mobileclip/";
  const spec = (file, text, url = null) => {
    const buf = Buffer.from(text);
    const out = { file, sha256: createHash("sha256").update(buf).digest("hex"), bytes: buf.length, text };
    if (url) out.url = url;
    return out;
  };
  const assets = {
    ort: {
      mjs: spec("ort.mjs", "export const ort = 1;"),
      wasmMjs: spec("ort-wasm.mjs", "export const glue = 1;"),
      wasm: spec("ort.wasm", "\0asm-wasm"),
    },
    clip: {
      vision: spec("vision.onnx", "vision-bytes-payload", `${HF}vision.onnx`),
      text: spec("text.onnx", "text-bytes-payload-1234567890", `${HF}text.onnx`),
      tokenizer: spec("tokenizer.json", "{}", `${HF}tokenizer.json`),
    },
    worker: spec("clip-worker.js", "self.onmessage = () => {};"),
  };
  const map = new Map();
  for (const s of Object.values(assets.ort)) map.set(`${ORT}${s.file}`, s.text);
  for (const s of Object.values(assets.clip)) map.set(s.url, s.text);
  map.set(`${BASE}assets/clip/${assets.worker.file}`, assets.worker.text);

  const cacheStore = new Map();
  const caches = {
    async open() {
      return {
        async match(url) { return cacheStore.has(String(url)) ? new Response(cacheStore.get(String(url)).slice(0)) : null; },
        async put(url, res) { cacheStore.set(String(url), await res.arrayBuffer()); },
        async delete(url) { return cacheStore.delete(String(url)); },
      };
    },
  };
  let releaseTextFetch = null;
  let textFetchStartedResolve = null;
  const textFetchStarted = new Promise((r) => { textFetchStartedResolve = r; });
  const textHold = new Promise((r) => { releaseTextFetch = r; });
  let fetchCalls = 0;

  const fetchImpl = async (url, init = {}) => {
    fetchCalls += 1;
    if (failStart()) throw new Error("network down");
    const key = String(url);
    if (holdTextFetch && key === assets.clip.text.url) {
      textFetchStartedResolve();
      await new Promise((resolve, reject) => {
        if (init.signal?.aborted) { reject(Object.assign(new Error("aborted"), { name: "AbortError" })); return; }
        init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true });
        textHold.then(resolve);
      });
    }
    const raw = Buffer.from(map.get(key) || "");
    const stream = new ReadableStream({
      start(controller) {
        for (let i = 0; i < raw.length; i += 4) controller.enqueue(new Uint8Array(raw.subarray(i, i + 4)));
        controller.close();
      },
    });
    return new Response(stream, { status: 200 });
  };

  const embeddedTexts = [];
  const embeddedImages = [];
  const createWorker = () => ({
    onmessage: null,
    onerror: null,
    postMessage(msg) {
      queueMicrotask(async () => {
        if (msg.type === "abort") return;
        if (msg.type === "init-ort") { this.onmessage?.({ data: { id: msg.id, type: "ok" } }); return; }
        if (msg.type === "init-vision") { this.onmessage?.({ data: { id: msg.id, type: "ok", backend: "wasm" } }); return; }
        if (msg.type === "init-text") { this.onmessage?.({ data: { id: msg.id, type: "ok", backend: "wasm" } }); return; }
        if (msg.type === "embed-image") {
          embeddedImages.push(msg.blob);
          const v = onEmbedImage ? await onEmbedImage(msg.blob) : (() => { const u = new Float32Array(CLIP_DIM); u[0] = 1; return u; })();
          this.onmessage?.({ data: { id: msg.id, type: "vector", vector: v } });
          return;
        }
        if (msg.type === "embed-text") {
          embeddedTexts.push(msg.text);
          const v = onEmbedText ? await onEmbedText(msg.text) : (() => { const u = new Float32Array(CLIP_DIM); u[0] = 1; return u; })();
          this.onmessage?.({ data: { id: msg.id, type: "vector", vector: v } });
        }
      });
    },
    terminate() {},
  });

  const engine = sharedClipEngine({
    assetBase: BASE,
    ortBase: ORT,
    files: assets,
    caches,
    fetch: fetchImpl,
    createWorker,
    createObjectURL: () => "blob:board-clip",
    revokeObjectURL: () => {},
    idleMs: 0,
  });
  return { engine, embeddedTexts, embeddedImages, textFetchStarted, releaseTextFetch, fetchCalls: () => fetchCalls };
}

function makeBasisVec(qPart, nPart = 0) {
  const v = new Float32Array(CLIP_DIM);
  v[0] = qPart;
  v[1] = nPart;
  v[2] = Math.sqrt(Math.max(0, 1 - qPart * qPart - nPart * nPart));
  return normalizeVector(v, CLIP_DIM);
}

function solidRgba(r, g, b) {
  const rgba = new Uint8ClampedArray(64 * 64 * 4);
  for (let i = 0; i < rgba.length; i += 4) { rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255; }
  return rgba;
}

function installFakeBitmap(t, r = 20, g = 40, b = 220) {
  const prevBitmap = globalThis.createImageBitmap;
  const prevOffscreen = globalThis.OffscreenCanvas;
  globalThis.createImageBitmap = async () => ({ width: 320, height: 240, close() {} });
  globalThis.OffscreenCanvas = class FakeOffscreenCanvas {
    constructor(w, h) { this.width = w; this.height = h; }
    getContext() {
      return {
        fillRect() {},
        drawImage() {},
        getImageData: () => ({ data: solidRgba(r, g, b) }),
      };
    }
  };
  t.after(() => {
    globalThis.createImageBitmap = prevBitmap;
    globalThis.OffscreenCanvas = prevOffscreen;
  });
}

test("WO-10a R11a + R1: board-view indexes parsed PDF figure stored as data: URL into palette and vector store", async (t) => {
  t.after(() => { disposeSharedClipEngine(); disposeSharedImageVectorStore(); });
  disposeSharedClipEngine();
  disposeSharedImageVectorStore();
  installFakeBitmap(t, 220, 30, 30);

  const harness = makeBoardClipHarness();
  const idb = fakeIDB();
  const sha = "a".repeat(64);
  const figKey = imageKey(sha, "c1");
  const pngDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

  // Seed parse DB with a parsed PDF figure crop stored as data: URL string (just as parse-view.js does).
  const parseStore = createParseStore({ indexedDB: idb });
  await parseStore.putParse({
    sha256: sha,
    url: "https://pdf.test/paper.pdf",
    title: "Paper",
    engine: "builtin",
    parseRev: PARSE_REV,
    options: { ocr: "none", formula: false, tables: "builtin" },
    pageCount: 1,
    pages: [{ page: 1 }],
    order: ["c1"],
    blocks: { c1: { id: "c1", type: "figure", page: 1, text: "Figure 1: chart" } },
  });
  await parseStore.indexUrl("https://pdf.test/paper.pdf", { sha256: sha, pageCount: 1 });
  await parseStore.putImage(figKey, pngDataUrl);

  const f = makeBoardFixture({
    idb,
    settings: { "image-vectors": true },
    hostOverrides: {
      listPdfBlocks: () => [{ uid: "pdf1", url: "https://pdf.test/paper.pdf", string: "{{[[pdf]]: https://pdf.test/paper.pdf}}" }],
    },
  });
  t.after(() => f.restore());

  f.openSearch();
  const hideAll = f.view.root.querySelector(".pxd-panel__type-none");
  if (hideAll) f.click(hideAll);
  const figBox = f.view.root.querySelectorAll(".pxd-panel__type-box").find((b) => b.dataset.type === "figure");
  assert.ok(figBox);
  figBox.checked = true;
  f.dom.dispatch(figBox, "change");
  f.typeQuery("chart");
  await tick(FILTER_DEBOUNCE_MS + TYPING_PAUSE_MS + 120);
  await f.pumpIdle(12, 15);

  const rec = idb.dbs.get(IMAGE_DB)?.stores.get(STORE_IMAGE_INDEX)?.get(figKey);
  assert.ok(rec, "figure must be written to image index");
  assert.equal(rec.failed, undefined, `figure must not fail with invalid image bytes (got ${JSON.stringify(rec)})`);
  assert.ok(Array.isArray(rec.palette) && rec.palette.length >= 1);
  assert.equal(harness.embeddedImages.length, 1, "figure must be embedded by CLIP");
  const vStore = sharedImageVectorStore({ graph: "TestGraph", indexedDB: idb, modelKey: CLIP_MODEL_INFO.key, dim: CLIP_MODEL_INFO.dim });
  assert.equal(vStore.has(figKey), true, "figure vector must be stored");
  // SF 4: also verify the panel DOM actually renders the figure's data: URL crop inside the grid.
  const panelList = f.view.root.querySelector(".pxd-panel__list");
  assert.equal(panelList.classList.contains("pxd-panel__list--grid"), true, "figure search renders in grid mode");
  const figThumb = f.view.root.querySelector(".pxd-panel__row--part .pxd-panel__thumb");
  assert.equal(figThumb?.getAttribute("src"), pngDataUrl, "figure tile renders its data: URL crop");
});

test("WO-10a R11b + R6: cold start refreshes 'No matches' once background embedding finishes; keystroke abort keeps download progress", async (t) => {
  t.after(() => { disposeSharedClipEngine(); disposeSharedImageVectorStore(); });
  disposeSharedClipEngine();
  disposeSharedImageVectorStore();
  installFakeBitmap(t, 40, 180, 40);

  // 1. Cold start: 0 vectors -> search "cat" -> "No matches" -> background embedding embeds picture -> panel refreshes with ≈ row
  const harness = makeBoardClipHarness({
    onEmbedImage: () => makeBasisVec(0.32, 0.05),
    onEmbedText: (txt) => (NEUTRAL_PROMPTS.includes(txt) ? makeBasisVec(0, 0.5) : makeBasisVec(1, 0)),
  });
  const idb = fakeIDB();
  const rows = [{
    uid: "u1",
    string: "![](https://cold.test/mystery.png)",
    url: "https://cold.test/mystery.png",
    name: "mystery.png",
    pageTitle: "Gallery",
    edited: 1000,
    count: 1,
  }];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, blob: async () => new Blob(["png"]) });
  t.after(() => { globalThis.fetch = realFetch; });

  const f = makeBoardFixture({
    idb,
    settings: { "image-vectors": true },
    fetchImpl: globalThis.fetch,
    hostOverrides: { listImageBlocks: () => rows },
  });
  t.after(() => f.restore());

  f.openSearch();
  f.selectImageTypeOnly();
  f.typeQuery("cat");
  await tick(FILTER_DEBOUNCE_MS + 40);
  // Before background embedding finishes, no literal match -> "No matches"
  assert.match(f.view.root.querySelector(".pxd-panel__list").textContent, /No matches/);

  // Wait past TYPING_PAUSE_MS so background indexing embeds mystery.png, then past refreshSearch's 300 ms debounce.
  await tick(TYPING_PAUSE_MS + 100);
  await f.pumpIdle(12, 15);
  await tick(380);
  await f.pumpIdle(4, 15);

  assert.equal(harness.embeddedImages.length, 1);
  const semRows = f.view.root.querySelectorAll(".pxd-panel__row--sem");
  assert.equal(semRows.length, 1, "panel must auto-refresh after cold-start embedding and paint the meaning row");

  // 2. Keystroke abort while text model is downloading must NOT clear 'Getting picture model…', even if input is cleared
  f.restore();
  disposeSharedClipEngine();
  disposeSharedImageVectorStore();

  const idb2 = fakeIDB();
  const vStore2 = sharedImageVectorStore({ graph: "TestGraph", indexedDB: idb2, modelKey: CLIP_MODEL_INFO.key, dim: CLIP_MODEL_INFO.dim });
  await vStore2.put("https://cold.test/mystery.png", makeBasisVec(0.32, 0.05));
  const harness2 = makeBoardClipHarness({ holdTextFetch: true });

  const f2 = makeBoardFixture({
    idb: idb2,
    settings: { "image-vectors": true },
    fetchImpl: async () => ({ ok: true, blob: async () => new Blob(["png"]) }),
    hostOverrides: { listImageBlocks: () => rows },
  });
  t.after(() => f2.restore());

  f2.openSearch();
  f2.selectImageTypeOnly();
  f2.typeQuery("ca");
  await tick(FILTER_DEBOUNCE_MS + 40);
  await harness2.textFetchStarted;
  await tick(15);
  const note = f2.view.root.querySelector(".pxd-panel__index-note");
  assert.match(note.textContent, /Getting picture model/, "footer must show download progress during cold text download");

  // Clear the input (aborts the in-flight query while text_model download continues in the background)
  f2.typeQuery("");
  await tick(FILTER_DEBOUNCE_MS + 40);
  assert.match(note.textContent, /Getting picture model/, "keystroke abort/clear must NOT wipe progress while text download is in flight");

  // Once the background download completes, progress clears cleanly.
  harness2.releaseTextFetch();
  await tick(40);
  assert.doesNotMatch(note.textContent, /Getting picture model/, "progress clears once background text download finishes");
});

test("WO-10a R11c + R3 + R10: setting off mid-await stops meaning search, suspend/close cancel vectors, and setSettings never constructs imgIndex on unopened board", async (t) => {
  t.after(() => { disposeSharedClipEngine(); disposeSharedImageVectorStore(); });
  disposeSharedClipEngine();
  disposeSharedImageVectorStore();

  // 1. R10: setSettings on a board that never opened Search opens neither image DB nor vector DB
  const unopenedIdb = fakeIDB();
  const fUnopened = makeBoardFixture({ idb: unopenedIdb, settings: { "image-vectors": false, "image-proxy-read": false } });
  fUnopened.view.setSettings({ get: (k) => (k === "image-vectors" || k === "image-proxy-read" ? true : undefined) });
  await tick(25);
  assert.equal(unopenedIdb.dbs.size, 0, "setSettings must not construct imgIndex or open DBs when Search was never opened");
  fUnopened.restore();

  // 2. R11c + R3: turning image-vectors off mid-await (while embedText is pending) returns no meaning rows and cancels work
  const idb = fakeIDB();
  const vStore = sharedImageVectorStore({ graph: "TestGraph", indexedDB: idb, modelKey: CLIP_MODEL_INFO.key, dim: CLIP_MODEL_INFO.dim });
  await vStore.put("https://mid.test/a.png", makeBasisVec(0.32, 0));
  const harness = makeBoardClipHarness({ holdTextFetch: true });
  const rows = [{
    uid: "u1",
    string: "![](https://mid.test/a.png)",
    url: "https://mid.test/a.png",
    name: "a.png",
    pageTitle: "Page",
    edited: 1000,
    count: 1,
  }];
  const f = makeBoardFixture({
    idb,
    settings: { "image-vectors": true },
    hostOverrides: { listImageBlocks: () => rows },
  });
  t.after(() => f.restore());

  f.openSearch();
  f.selectImageTypeOnly();
  f.typeQuery("cat");
  await tick(FILTER_DEBOUNCE_MS + 40);
  await harness.textFetchStarted;

  // Turn image-vectors OFF mid-download via setSettings
  f.view.setSettings({ get: (k) => (k === "image-vectors" ? false : undefined) });
  harness.releaseTextFetch();
  await tick(50);
  assert.equal(f.view.root.querySelectorAll(".pxd-panel__row--sem").length, 0, "turning image-vectors off mid-await must paint no meaning rows");
  assert.doesNotMatch(f.view.root.querySelector(".pxd-panel__index-note").textContent, /Getting picture model/);

  // 3. R3: opened(false) (panel close) cancels this board's vector/text calls and clears footer download status
  f.view.setSettings({ get: (k) => (k === "image-vectors" ? true : undefined) });
  f.typeQuery("kitten");
  await tick(FILTER_DEBOUNCE_MS + 40);
  f.click(f.view.root.querySelector(".pxd-toolbar__add")); // closes panel -> opened(false)
  await tick(40);
  assert.doesNotMatch(f.view.root.querySelector(".pxd-panel__index-note").textContent, /Getting picture model/);

  // 4. R3: suspend() cancels vector work on parked board
  f.view.suspend();
  // Turning image-vectors ON while suspended must not start work
  f.view.setSettings({ get: (k) => (k === "image-vectors" ? false : undefined) });
  f.view.setSettings({ get: (k) => (k === "image-vectors" ? true : undefined) });
  await tick(30);
  assert.equal(harness.embeddedImages.length, 0);
});

test("WO-10a L4 + L5 + R12: board recovers from unavailable on online/toggle, embeds neutral prompts once across two searches, and keeps colour words in meaning prompt", async (t) => {
  t.after(() => { disposeSharedClipEngine(); disposeSharedImageVectorStore(); });
  disposeSharedClipEngine();
  disposeSharedImageVectorStore();
  installFakeBitmap(t, 15, 15, 15); // black palette

  // 1. L4: start fails -> Picture model unavailable -> window 'online' clears it and retries once
  let shouldFail = true;
  const harnessFail = makeBoardClipHarness({ failStart: () => shouldFail });
  const idbL4 = fakeIDB();
  const l4Rows = [{
    uid: "u1",
    string: "![](https://l4b.test/a.png)",
    url: "https://l4b.test/a.png",
    name: "a.png",
    pageTitle: "P",
    edited: 1000,
    count: 1,
  }];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, blob: async () => new Blob(["ok"]) });
  t.after(() => { globalThis.fetch = realFetch; });

  const fL4 = makeBoardFixture({
    idb: idbL4,
    settings: { "image-vectors": true },
    fetchImpl: globalThis.fetch,
    hostOverrides: { listImageBlocks: () => l4Rows },
  });
  fL4.openSearch();
  fL4.selectImageTypeOnly();
  fL4.typeQuery("a.png");
  await tick(FILTER_DEBOUNCE_MS + TYPING_PAUSE_MS + 100);
  await fL4.pumpIdle(10, 15);
  assert.match(fL4.view.root.querySelector(".pxd-panel__index-note").textContent, /Picture model unavailable/);

  // Window goes back online -> clears unavailable and retries once, succeeding now
  shouldFail = false;
  fL4.dom.dispatch(fL4.dom.window, "online");
  await tick(60);
  await fL4.pumpIdle(12, 15);
  assert.doesNotMatch(fL4.view.root.querySelector(".pxd-panel__index-note").textContent, /Picture model unavailable/);
  assert.equal(harnessFail.embeddedImages.length, 1);
  fL4.restore();
  disposeSharedClipEngine();
  disposeSharedImageVectorStore();

  // 2. L5 + R12: two word searches embed neutral prompts ONCE; colour words stay in prompt while operators are stripped
  const idb2 = fakeIDB();
  const blackPal = colorPalette(solidRgba(0, 0, 0));
  const redPal = colorPalette(solidRgba(220, 20, 20));
  const imgDb = makeDb();
  imgDb.version = 1;
  imgDb.createObjectStore(STORE_IMAGE_INDEX);
  imgDb.stores.get(STORE_IMAGE_INDEX).set("https://c.test/placeholder.png", { palette: blackPal, w: 300, h: 300, at: 1, v: IMAGE_INDEX_V });
  imgDb.stores.get(STORE_IMAGE_INDEX).set("https://c.test/black-cat.png", { palette: blackPal, w: 300, h: 300, at: 1, v: IMAGE_INDEX_V });
  imgDb.stores.get(STORE_IMAGE_INDEX).set("https://c.test/red-cat.png", { palette: redPal, w: 300, h: 300, at: 1, v: IMAGE_INDEX_V });
  idb2.dbs.set(IMAGE_DB, imgDb);

  const vStore2 = sharedImageVectorStore({ graph: "TestGraph", indexedDB: idb2, modelKey: CLIP_MODEL_INFO.key, dim: CLIP_MODEL_INFO.dim });
  await vStore2.put("https://c.test/placeholder.png", makeBasisVec(0.21, 0.85));
  await vStore2.put("https://c.test/black-cat.png", makeBasisVec(0.26, 0.10));
  await vStore2.put("https://c.test/red-cat.png", makeBasisVec(0.27, 0.10));
  for (let i = 0; i < 4; i += 1) await vStore2.put(`https://c.test/bg-${i}.png`, makeBasisVec(0.05, 0.10));

  const harness2 = makeBoardClipHarness({
    onEmbedText: (txt) => (NEUTRAL_PROMPTS.includes(txt) ? makeBasisVec(0, 1) : makeBasisVec(1, 0)),
  });
  const rows2 = [
    { uid: "u1", string: "![](https://c.test/placeholder.png)", url: "https://c.test/placeholder.png", name: "icon.png", pageTitle: "P", edited: 3000, count: 1 },
    { uid: "u2", string: "![](https://c.test/black-cat.png)", url: "https://c.test/black-cat.png", name: "photo1.png", pageTitle: "P", edited: 2000, count: 1 },
    { uid: "u3", string: "![](https://c.test/red-cat.png)", url: "https://c.test/red-cat.png", name: "photo2.png", pageTitle: "P", edited: 1000, count: 1 },
  ];
  const f2 = makeBoardFixture({
    idb: idb2,
    settings: { "image-vectors": true },
    hostOverrides: { listImageBlocks: () => rows2 },
  });
  t.after(() => f2.restore());

  f2.openSearch();
  f2.selectImageTypeOnly();
  // Search 1: colour word "black" + operators #lab -dog p. 2-4
  f2.typeQuery("#lab black cat -dog p. 2-4");
  await tick(FILTER_DEBOUNCE_MS + 80);

  // R12: embedded prompt keeps "black cat p. 2-4", strips #lab and -dog
  assert.equal(harness2.embeddedTexts[0], "black cat p. 2-4");
  // Palette filter ("black") excluded red-cat.png; L5 bias correction excluded placeholder.png (0.21 raw); kept black-cat.png (0.26)
  const sem1 = f2.view.root.querySelectorAll(".pxd-panel__row--sem");
  assert.equal(sem1.length, 1);
  assert.match(sem1[0].textContent, /photo1\.png/);

  // Search 2: another query embeds ONLY the new query text (neutral prompts are cached, NOT re-embedded)
  const beforeCount = harness2.embeddedTexts.length;
  assert.equal(beforeCount, 1 + NEUTRAL_PROMPTS.length, "first search embeds query + 6 neutral prompts");
  f2.typeQuery("kitten");
  await tick(FILTER_DEBOUNCE_MS + 80);
  assert.equal(harness2.embeddedTexts.length, beforeCount + 1, "second search must not re-embed neutral prompts");
  assert.equal(harness2.embeddedTexts.at(-1), "kitten");
});

test("WO-10a L6: failed image hides More like this and shows 'This picture can't be read', while waiting image keeps 'Try again in a moment'", async (t) => {
  const idb = fakeIDB();
  const imgDb = makeDb();
  imgDb.version = 1;
  imgDb.createObjectStore(STORE_IMAGE_INDEX);
  imgDb.stores.get(STORE_IMAGE_INDEX).set("https://l6.test/dead.png", { failed: true, stage: "dead", reason: "link no longer works", at: Date.now() });
  idb.dbs.set(IMAGE_DB, imgDb);

  const rows = [
    { uid: "u1", string: "![](https://l6.test/dead.png)", url: "https://l6.test/dead.png", name: "dead.png", pageTitle: "P", edited: 2000, count: 1 },
    { uid: "u2", string: "![](https://l6.test/waiting.png)", url: "https://l6.test/waiting.png", name: "waiting.png", pageTitle: "P", edited: 1000, count: 1 },
  ];
  const f = makeBoardFixture({
    idb,
    settings: { "image-vectors": false },
    hostOverrides: { listImageBlocks: () => rows },
  });
  t.after(() => f.restore());

  f.openSearch();
  f.selectImageTypeOnly();
  f.typeQuery(".png");
  await tick(FILTER_DEBOUNCE_MS + 60);

  const imgRows = f.view.root.querySelectorAll(".pxd-panel__row--image");
  assert.equal(imgRows.length, 2);
  const deadRow = imgRows.find((r) => r.textContent.includes("dead.png"));
  const waitRow = imgRows.find((r) => r.textContent.includes("waiting.png"));
  assert.equal(deadRow.querySelector(".pxd-panel__row-like"), null, "failed record must hide More like this button");
  assert.ok(waitRow.querySelector(".pxd-panel__row-like"), "waiting record still shows More like this button");

  // Clicking More like this on waiting record shows 'This image has no colours yet. Try again in a moment'
  f.click(waitRow.querySelector(".pxd-panel__row-like"));
  await tick(60);
  assert.match(f.view.root.querySelector(".pxd-panel__list").textContent, /This image has no colours yet\. Try again in a moment/);

  // Reaching More like this on a failed record (e.g. picture failed after row rendered) shows "This picture can't be read"
  imgDb.stores.get(STORE_IMAGE_INDEX).set("https://l6.test/waiting.png", { failed: true, stage: "blocked", reason: "blocked", at: Date.now() });
  // Re-open on a fresh fixture where we trigger like on a failed key via waiting->failed transition
  f.restore();
  const idb2 = fakeIDB();
  const imgDb2 = makeDb();
  imgDb2.version = 1;
  imgDb2.createObjectStore(STORE_IMAGE_INDEX);
  idb2.dbs.set(IMAGE_DB, imgDb2);
  let failNow = false;
  const f2 = makeBoardFixture({
    idb: idb2,
    settings: { "image-vectors": false },
    ImageImpl: fakeImageClass("error"),
    fetchImpl: async () => {
      if (failNow) throw new Error("cors");
      return { ok: false, status: 404 };
    },
    hostOverrides: { listImageBlocks: () => [rows[0]] },
  });
  t.after(() => f2.restore());
  f2.openSearch();
  f2.selectImageTypeOnly();
  f2.typeQuery("dead.png");
  await tick(FILTER_DEBOUNCE_MS + 40);
  const likeBtn = f2.view.root.querySelector(".pxd-panel__row-like");
  assert.ok(likeBtn, "before indexing finishes, button exists");
  // Wait for indexing to mark dead.png as failed (HTTP 404)
  await tick(TYPING_PAUSE_MS + 80);
  await f2.pumpIdle(8, 15);
  const failedBy = Date.now() + 3000;
  while (!imgDb2.stores.get(STORE_IMAGE_INDEX).get("https://l6.test/dead.png")?.failed && Date.now() < failedBy) {
    await f2.pumpIdle(2, 15);
  }
  // Now click the already-rendered button -> panel shows "This picture can't be read"
  f2.click(likeBtn);
  await tick(60);
  assert.match(f2.view.root.querySelector(".pxd-panel__list").textContent, /This picture can't be read/);
});

test("WO-11 Board: multi-block Under page, Not on any board, On this board, detail read caching per panel open, and Find on board picture text", async (t) => {
  const NOW = Date.now();
  const sharedUrl = "https://wo11.test/shared.png";
  const soloUrl = "https://wo11.test/solo.png";
  const boardOnlyUrl = "https://wo11.test/onboard.png";

  const rows = [
    {
      uid: "u-new",
      string: `![shared chart](${sharedUrl})`,
      url: sharedUrl,
      name: "shared chart",
      pageTitle: "Daily",
      edited: NOW - 1000,
      count: 2,
      searchText: `shared chart\nDaily\nLab\n${sharedUrl}`,
      blocks: [
        { uid: "u-new", string: `![shared chart](${sharedUrl})`, pageTitle: "Daily", edited: NOW - 1000, name: "shared chart", fileName: "shared.png", named: true },
        { uid: "u-lab", string: `![shared lab chart](${sharedUrl})`, pageTitle: "Lab", edited: NOW - 5000, name: "shared lab chart", fileName: "shared.png", named: true },
      ],
    },
    {
      uid: "u-solo",
      string: `![solo chart](${soloUrl})`,
      url: soloUrl,
      name: "solo chart",
      pageTitle: "Lab",
      edited: NOW - 2000,
      count: 1,
      searchText: `solo chart\nLab\n${soloUrl}`,
      blocks: [
        { uid: "u-solo", string: `![solo chart](${soloUrl})`, pageTitle: "Lab", edited: NOW - 2000, name: "solo chart", fileName: "solo.png", named: true },
      ],
    },
    {
      uid: "u-board",
      string: `![board chart](${boardOnlyUrl})`,
      url: boardOnlyUrl,
      name: "board chart",
      pageTitle: "Archive",
      edited: NOW - 3000,
      count: 1,
      searchText: `board chart\nArchive\n${boardOnlyUrl}`,
      blocks: [
        { uid: "u-board", string: `![board chart](${boardOnlyUrl})`, pageTitle: "Archive", edited: NOW - 3000, name: "board chart", fileName: "onboard.png", named: true },
      ],
    },
  ];

  const metaByUid = new Map([
    ["u-new", { created: NOW - 90000, edited: NOW - 1000, createdBy: "Bo", editedBy: "Bo", refs: 0, children: 0 }],
    ["u-lab", { created: NOW - 5000, edited: NOW - 5000, createdBy: "Ann", editedBy: "Ann", refs: 2, children: 1 }],
    ["u-solo", { created: NOW - 2000, edited: NOW - 2000, createdBy: "Ann", editedBy: "Bo", refs: 0, children: 0 }],
    ["u-board", { created: NOW - 3000, edited: NOW - 3000, createdBy: "Bo", editedBy: "Bo", refs: 1, children: 0 }],
  ]);
  const onBoardUids = new Set(["u-lab", "u-board"]);

  const detailCalls = [];
  const idb = fakeIDB();
  const imgDb = makeDb();
  imgDb.version = 1;
  imgDb.createObjectStore(STORE_IMAGE_INDEX);
  imgDb.stores.get(STORE_IMAGE_INDEX).set(boardOnlyUrl, {
    palette: colorPalette(new Uint8ClampedArray(64 * 4).fill(180)),
    text: "CUSUM control limit 4.2",
    w: 400,
    h: 300,
    at: NOW,
    v: IMAGE_INDEX_V,
  });
  idb.dbs.set(IMAGE_DB, imgDb);

  const f = makeBoardFixture({
    idb,
    cards: [
      ["cardPic1", `![board chart](${boardOnlyUrl})`],
      ["cardNoRec", "![missing](https://wo11.test/norec.png)"],
    ],
    settings: { "image-vectors": false },
    hostOverrides: {
      userNames: () => ["Ann", "Bo"],
      listImageBlocks: () => rows,
      imageBlockDetails: (uids, opts) => {
        detailCalls.push({ uids: uids.slice(), opts: { ...opts } });
        const meta = new Map();
        const onBoard = new Set();
        for (const u of uids) {
          if (opts?.meta && metaByUid.has(u)) meta.set(u, metaByUid.get(u));
          if (opts?.onBoard && onBoardUids.has(u)) onBoard.add(u);
        }
        return { meta, onBoard };
      },
    },
  });
  t.after(() => f.restore());

  const byAria = (label) => [...f.view.root.querySelectorAll("input, select")].find((n) => n.getAttribute("aria-label") === label);
  const runTyped = async (text) => {
    const input = f.view.root.querySelector(".pxd-panel__input");
    input.value = text;
    f.dom.dispatch(input, "keydown", { key: "Enter" });
    await tick(30);
  };

  f.openSearch();
  f.selectImageTypeOnly();

  // 1. No block filter: ZERO calls to imageBlockDetails.
  await runTyped("chart");
  assert.equal(detailCalls.length, 0, "no detail read when no block filter is on");
  assert.equal(f.view.root.querySelectorAll(".pxd-panel__row--image").length, 3);

  // 2. Under page = Lab: shared picture is held by u-new (Daily) and u-lab (Lab) -> listed and stands for u-lab!
  const underInput = f.view.root.querySelector(".pxd-panel__more-under");
  underInput.value = "Lab";
  await runTyped("chart");
  const labRows = f.view.root.querySelectorAll(".pxd-panel__row--image");
  assert.equal(labRows.length, 2);
  const sharedRow = labRows.find((r) => r.dataset.string === "((u-lab))");
  assert.ok(sharedRow, "shared picture must stand for the passing block u-lab");
  assert.match(sharedRow.textContent, /in Lab/);
  assert.equal(detailCalls.length, 0, "Under page alone uses pageTitle from listImageBlocks without extra detail reads");
  underInput.value = "";

  // 3. Not on any board: u-lab is on a board -> shared picture (u-new + u-lab) is NOT listed! Only u-solo survives.
  const orphanBox = f.view.root.querySelector(".pxd-panel__orphan-box");
  orphanBox.checked = true;
  await runTyped("chart");
  const orphanRows = f.view.root.querySelectorAll(".pxd-panel__row--image");
  assert.deepEqual(orphanRows.map((r) => r.dataset.string), ["((u-solo))"]);
  assert.equal(detailCalls.length, 1);
  assert.deepEqual(detailCalls[0].opts, { meta: false, onBoard: true });
  orphanBox.checked = false;

  // 4. On this board: cardPic1 shows boardOnlyUrl -> board chart is listed!
  const thisBoardBox = byAria("On this board");
  thisBoardBox.checked = true;
  await runTyped("chart");
  const thisBoardRows = f.view.root.querySelectorAll(".pxd-panel__row--image");
  assert.deepEqual(thisBoardRows.map((r) => r.dataset.string), ["((u-board))"]);
  thisBoardBox.checked = false;

  // 5. Created by = Ann: each picture block is asked once per panel open (two searches), and again after close and reopen.
  f.click(f.view.root.querySelector(".pxd-panel__more-btn"));
  const createdBySel = byAria("Created by");
  createdBySel.value = "Ann";
  const askedMeta = () => detailCalls.filter((c) => c.opts.meta).flatMap((c) => c.uids);
  const beforeMeta = askedMeta().length;
  await runTyped("chart");
  assert.equal(askedMeta().length, beforeMeta + 4, "first meta-filtered search asks each picture block once");
  assert.deepEqual(detailCalls.at(-1).opts, { meta: true, onBoard: false });
  assert.equal(f.view.root.querySelectorAll(".pxd-panel__row--image").length, 2);

  await runTyped("solo");
  assert.equal(askedMeta().length, beforeMeta + 4, "second search in same panel open reuses cached block details");
  assert.deepEqual(f.view.root.querySelectorAll(".pxd-panel__row--image").map((r) => r.dataset.string), ["((u-solo))"]);

  // Close and reopen panel -> detail cache dropped, next search asks each block once more.
  const closeBtn = f.view.root.querySelector(".pxd-panel__close");
  f.click(closeBtn);
  f.openSearch();
  await runTyped("chart");
  assert.equal(askedMeta().length, beforeMeta + 8, "reopening panel asks each block once more");
  await runTyped("solo");
  assert.equal(askedMeta().length, beforeMeta + 8, "cached again within reopened panel");

  // 6. Find on board: finds cardPic1 by picture OCR text "cusum", cardNoRec is unaffected.
  await f.pumpIdle(4, 5);
  const searchInput = f.view.root.querySelector(".pxd-search__input");
  assert.ok(searchInput);
  searchInput.value = "cusum";
  f.dom.dispatch(searchInput, "input");
  const countEl = f.view.root.querySelector(".pxd-search__count");
  assert.equal(countEl.textContent, "1", "Find on board matches picture card by in-memory record text");
  const hitCard = f.view.root.querySelector('[data-uid="cardPic1"]');
  assert.ok(hitCard?.classList?.contains?.("pxd-item--hit"), "cardPic1 highlighted as Find match");

  searchInput.value = "missing";
  f.dom.dispatch(searchInput, "input");
  assert.equal(countEl.textContent, "1", "card without record still matches its own alt text");
});

test("WO-11 Board meaning: filtered-out and excluded pictures never appear as ≈ rows, and file-name queries skip meaning search", async (t) => {
  disposeSharedClipEngine();
  disposeSharedImageVectorStore();
  const idb = fakeIDB();
  const imgDb = makeDb();
  imgDb.version = 1;
  imgDb.createObjectStore(STORE_IMAGE_INDEX);
  idb.dbs.set(IMAGE_DB, imgDb);

  const vStore = sharedImageVectorStore({ graph: "TestGraph", indexedDB: idb, modelKey: CLIP_MODEL_INFO.key, dim: CLIP_MODEL_INFO.dim });
  await vStore.load();
  const labUrl = "https://wo11-sem.test/lab.png";
  const otherUrl = "https://wo11-sem.test/other.png";
  const draftUrl = "https://wo11-sem.test/draft.png";
  const qVec = makeBasisVec(1, 0);
  await vStore.put(labUrl, qVec);
  await vStore.put(otherUrl, qVec);
  await vStore.put(draftUrl, qVec);

  const harness = makeBoardClipHarness({
    onEmbedText: (txt) => (NEUTRAL_PROMPTS.includes(txt) ? makeBasisVec(0, 1) : qVec),
  });

  const NOW = Date.now();
  const rows = [
    { uid: "m1", string: `![photo alpha](${labUrl})`, url: labUrl, name: "photo alpha", pageTitle: "Lab", edited: NOW - 1000, count: 1, searchText: "photo alpha\nLab" },
    { uid: "m2", string: `![photo beta](${otherUrl})`, url: otherUrl, name: "photo beta", pageTitle: "Daily", edited: NOW - 2000, count: 1, searchText: "photo beta\nDaily" },
    { uid: "m3", string: `![draft sketch](${draftUrl})`, url: draftUrl, name: "draft sketch", pageTitle: "Lab", edited: NOW - 3000, count: 1, searchText: "draft sketch\nLab" },
  ];

  const f = makeBoardFixture({
    idb,
    settings: { "image-vectors": true },
    hostOverrides: { listImageBlocks: () => rows },
  });
  t.after(() => {
    f.restore();
    disposeSharedClipEngine();
    disposeSharedImageVectorStore();
  });

  const runTyped = async (text) => {
    const input = f.view.root.querySelector(".pxd-panel__input");
    input.value = text;
    f.dom.dispatch(input, "keydown", { key: "Enter" });
    await tick(80);
  };

  f.openSearch();
  f.selectImageTypeOnly();

  // Filter Under page = Lab + exclusion -draft with word "sunset" (no literal hit):
  // Only m1 (Lab, not draft) should appear as ≈; m2 (Daily, filtered out) and m3 (draft, excluded) must NOT appear!
  f.view.root.querySelector(".pxd-panel__more-under").value = "Lab";
  await runTyped("sunset -draft");
  const semRows = f.view.root.querySelectorAll('[data-img-sem="1"]');
  assert.deepEqual(semRows.map((r) => r.dataset.string), ["((m1))"]);
  assert.ok(harness.embeddedTexts.includes("sunset"), "positive prompt only sent to text embed");
  assert.equal(harness.embeddedTexts.some((p) => p.includes("draft")), false, "exclusion never sent to text embed");

  // File-name query skips meaning search completely (no embedText call).
  f.view.root.querySelector(".pxd-panel__more-under").value = "";
  const embedsBefore = harness.embeddedTexts.length;
  await runTyped("foods-12-01084-g002");
  assert.equal(harness.embeddedTexts.length, embedsBefore, "file-name token must not call embedText");
  assert.equal(f.view.root.querySelectorAll('[data-img-sem="1"]').length, 0);
});

// WO-11c: detail reads run in slices, serialized, with an epoch guard.
function sliceFixture(t, { count, onDetails }) {
  const NOW = Date.now();
  const rows = [];
  for (let i = 0; i < count; i += 1) {
    const url = `https://wo11c.test/p${i}.png`;
    rows.push({ uid: `s${i}`, string: `![pic ${i}](${url})`, url, name: `pic ${i}`, pageTitle: "Lab", edited: NOW - i, count: 1, searchText: `pic ${i}\nLab\n${url}`, blocks: [{ uid: `s${i}`, string: `![pic ${i}](${url})`, pageTitle: "Lab", edited: NOW - i, name: `pic ${i}`, fileName: `p${i}.png`, named: true }] });
  }
  const calls = [];
  const f = makeBoardFixture({
    settings: { "image-vectors": false },
    hostOverrides: {
      userNames: () => [],
      listImageBlocks: () => rows,
      imageBlockDetails: (uids, opts) => {
        calls.push({ uids: uids.slice(), opts: { meta: Boolean(opts?.meta), onBoard: Boolean(opts?.onBoard) } });
        onDetails?.(calls.length);
        const meta = new Map();
        const onBoard = new Set();
        for (const u of uids) {
          const n = Number(u.slice(1));
          if (opts?.meta) meta.set(u, { created: NOW, createdBy: "", editedBy: "", refs: n % 10 === 0 ? 1 : 0, children: 0 });
          if (opts?.onBoard && n % 2 === 0) onBoard.add(u);
        }
        return { meta, onBoard };
      },
    },
  });
  t.after(() => f.restore());
  const runTyped = async (text, ms = 120) => {
    const input = f.view.root.querySelector(".pxd-panel__input");
    input.value = text;
    f.dom.dispatch(input, "keydown", { key: "Enter" });
    await tick(ms);
  };
  const byAria = (label) => [...f.view.root.querySelectorAll("input, select")].find((n) => n.getAttribute("aria-label") === label);
  f.openSearch();
  f.selectImageTypeOnly();
  return { f, calls, runTyped, byAria };
}

test("WO-11c: meta reads run in slices of 400 and the search result is right", async (t) => {
  const { f, calls, runTyped, byAria } = sliceFixture(t, { count: 1000 });
  byAria("Has linked references").checked = true;
  await runTyped("pic", 200);
  assert.deepEqual(calls.map((c) => c.uids.length), [400, 400, 200]);
  assert.ok(calls.every((c) => c.opts.meta === true && c.opts.onBoard === false));
  assert.equal(f.view.root.querySelectorAll(".pxd-panel__row--image").length, 40);
});

test("WO-11c: on-board reads run in slices of 400", async (t) => {
  const { calls, runTyped, byAria } = sliceFixture(t, { count: 1000 });
  byAria("Not on any board").checked = true;
  await runTyped("pic", 200);
  assert.deepEqual(calls.map((c) => c.uids.length), [400, 400, 200]);
  assert.ok(calls.every((c) => c.opts.onBoard === true && c.opts.meta === false));
});

test("WO-11c: two searches back to back never ask the same uid twice", async (t) => {
  const { f, calls, byAria } = sliceFixture(t, { count: 1000 });
  byAria("Has linked references").checked = true;
  const input = f.view.root.querySelector(".pxd-panel__input");
  input.value = "pic";
  f.dom.dispatch(input, "keydown", { key: "Enter" });
  input.value = "pic 1";
  f.dom.dispatch(input, "keydown", { key: "Enter" });
  await tick(250);
  const asked = calls.flatMap((c) => c.uids);
  assert.equal(asked.length, new Set(asked).size, "no uid asked twice");
  assert.equal(asked.length, 1000);
  assert.deepEqual(calls.map((c) => c.uids.length), [400, 400, 200]);
  assert.ok(f.view.root.querySelectorAll(".pxd-panel__row--image").length > 0);
});

test("WO-11c: closing the panel mid-read stops the old run; the next search reads from the start", async (t) => {
  let f2 = null;
  const ref = {};
  const { f, calls, runTyped, byAria } = sliceFixture(t, {
    count: 1000,
    onDetails: (n) => { if (n === 1) queueMicrotask(() => ref.close?.()); },
  });
  f2 = f;
  byAria("Has linked references").checked = true;
  ref.close = () => {
    f2.click(f2.view.root.querySelector(".pxd-panel__close"));
    f2.openSearch();
  };
  await runTyped("pic", 200);
  const afterClose = calls.length;
  assert.equal(afterClose, 1, "the old run wrote and read nothing more after the reset");
  assert.equal(calls[0].uids.length, 400);
  const asked1 = calls[0].uids.slice();
  byAria("Has linked references").checked = true;
  await runTyped("pic", 250);
  assert.deepEqual(calls[1].uids.slice(0, 5), asked1.slice(0, 5), "next search reads from the start");
  // SF 4: also verify queued runFilterBrowse stops when panel closes mid-slice.
  const beforeBrowse = calls.length;
  let closedBrowse = false;
  const f3 = sliceFixture(t, {
    count: 900,
    onDetails: (n) => {
      if (n === 1 && !closedBrowse) {
        closedBrowse = true;
        f3.f.click(f3.f.view.root.querySelector(".pxd-panel__close"));
      }
    },
  });
  const orphan3 = f3.f.view.root.querySelector(".pxd-panel__orphan-box");
  orphan3.checked = true;
  f3.f.dom.dispatch(orphan3, "change");
  f3.f.dom.dispatch(orphan3, "change");
  await tick(FILTER_DEBOUNCE_MS + 120);
  assert.equal(f3.calls.length, 1, "queued runFilterBrowse aborts after first slice on panel close");
  assert.equal(calls.length, beforeBrowse);
});

test("WO-12 Board: unread source enqueued first and compared on arrival; Like respects Not on any board", async (t) => {
  const realFetch = globalThis.fetch;
  const realCreateBitmap = globalThis.createImageBitmap;
  const freshUrl = "https://wo12.test/fresh-red.png";
  const nearUrl = "https://wo12.test/near-red.png";
  const farUrl = "https://wo12.test/far-blue.png";
  const otherUnindexed = "https://wo12.test/unindexed-other.png";

  const solid = (r, g, b) => {
    const px = new Uint8ClampedArray(16 * 16 * 4);
    for (let i = 0; i < px.length; i += 4) { px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = 255; }
    return colorPalette(px);
  };

  // Pre-seed near-red and far-blue in the index DB; fresh-red and unindexed-other are unread.
  const idb = fakeIDB();
  const imgDb = makeDb();
  imgDb.version = 1;
  imgDb.createObjectStore(STORE_IMAGE_INDEX);
  imgDb.stores.get(STORE_IMAGE_INDEX).set(nearUrl, { palette: solid(220, 40, 40), w: 200, h: 150, at: Date.now(), v: IMAGE_INDEX_V });
  imgDb.stores.get(STORE_IMAGE_INDEX).set(farUrl, { palette: solid(30, 80, 220), w: 200, h: 150, at: Date.now(), v: IMAGE_INDEX_V });
  idb.dbs.set(IMAGE_DB, imgDb);

  const fetches = [];
  let releaseFresh = null;
  const fetchSpy = async (url) => {
    fetches.push(url);
    if (url === freshUrl) {
      await new Promise((resolve) => { releaseFresh = resolve; });
    }
    return {
      ok: true,
      headers: { get: () => "image/png" },
      blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }),
    };
  };
  globalThis.fetch = fetchSpy;
  globalThis.createImageBitmap = async () => ({ width: 200, height: 150, close() {} });
  t.after(() => {
    globalThis.fetch = realFetch;
    globalThis.createImageBitmap = realCreateBitmap;
  });

  const rows = [
    { uid: "u-other", string: `![Other](${otherUnindexed})`, url: otherUnindexed, name: "Other", pageTitle: "Lab", edited: 4000, count: 1 },
    { uid: "u-near", string: `![Near red](${nearUrl})`, url: nearUrl, name: "Near red", pageTitle: "Lab", edited: 3000, count: 1 },
    { uid: "u-far", string: `![Far blue](${farUrl})`, url: farUrl, name: "Far blue", pageTitle: "Lab", edited: 2000, count: 1 },
  ];
  const detailCalls = [];
  const f = makeBoardFixture({
    cards: [["c-fresh", `![Fresh red](${freshUrl})`]],
    idb,
    settings: { "image-vectors": false },
    fetchImpl: fetchSpy,
    hostOverrides: {
      listImageBlocks: () => rows,
      imageBlockDetails: (uids, opts) => {
        detailCalls.push({ uids: [...uids], opts });
        // Mark u-near as already on a board; u-far is not on any board.
        return { meta: new Map(), onBoard: new Set(uids.filter((u) => u === "u-near")) };
      },
    },
  });
  t.after(f.restore);

  const origCreate = f.dom.document.createElement.bind(f.dom.document);
  f.dom.document.createElement = (tag) => {
    const el = origCreate(tag);
    if (tag === "canvas") {
      el.getContext = () => ({
        drawImage() {},
        fillRect() {},
        getImageData: (_x, _y, w, h) => {
          const data = new Uint8ClampedArray(w * h * 4);
          for (let i = 0; i < data.length; i += 4) { data[i] = 225; data[i + 1] = 35; data[i + 2] = 35; data[i + 3] = 255; }
          return { data, width: w, height: h };
        },
      });
    }
    return el;
  };

  // Right-click the unread card -> More like this.
  const cardEl = f.view.root.querySelector('[data-uid="c-fresh"]');
  assert.ok(cardEl);
  cardEl._rect = { left: 40, top: 40, width: 240, height: 180, right: 280, bottom: 220, x: 40, y: 40 };
  f.dom.dispatch(cardEl, "contextmenu", { button: 2, clientX: 80, clientY: 80 });
  const likeItem = [...f.view.root.querySelectorAll(".pxd-menu__item")].find((r) => r.dataset.id === "more-like-this");
  assert.ok(likeItem, "card menu offers More like this for lone picture card");
  f.click(likeItem);

  // Wait until fetchSpy sees freshUrl BEFORE otherUnindexed.
  for (let i = 0; i < 20 && !releaseFresh; i += 1) {
    f.dom.flushIdle();
    await tick(10);
  }
  assert.equal(fetches[0], freshUrl, "unread source must be enqueued and fetched first");
  assert.equal(f.view.root.querySelector(".pxd-panel__like-text").textContent, "Like: Fresh red");

  // Release freshUrl fetch -> record arrives -> compared immediately, Near red ranks before Far blue.
  releaseFresh();
  await f.pumpIdle(8, 15);
  const resRows = [...f.view.root.querySelectorAll(".pxd-panel__row--image")];
  assert.equal(resRows.length >= 2, true);
  assert.equal(resRows[0].dataset.string, "((u-near))", "Near red ranks first after unread source arrives");
  assert.equal(resRows.some((r) => r.dataset.string === "((u-far))"), true);

  // Now check "Not on any board" filter in Like: mode -> u-near (on a board) drops out, u-far stays.
  const orphanBox = f.view.root.querySelector(".pxd-panel__orphan-box");
  orphanBox.checked = true;
  f.dom.dispatch(orphanBox, "change");
  await tick(FILTER_DEBOUNCE_MS + 60);
  const orphanRows = [...f.view.root.querySelectorAll(".pxd-panel__row--image")];
  assert.deepEqual(orphanRows.map((r) => r.dataset.string), ["((u-far))"]);
  assert.ok(detailCalls.some((c) => c.opts.onBoard === true), "Like mode uses ensureImageBlockDetails for Not on any board");
});

test("WO-12 Board: unread source still missing after 3 seconds shows 'This image has no colours yet. Try again in a moment'", async (t) => {
  const realFetch = globalThis.fetch;
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const stallUrl = "https://wo12.test/stalled.png";
  const fetches = [];
  const held3s = [];
  globalThis.fetch = async (url) => {
    fetches.push(url);
    return new Promise(() => {}); // never resolves
  };
  globalThis.setTimeout = (fn, ms, ...rest) => {
    if (ms === 3000) {
      const entry = { fn, ms, cleared: false };
      held3s.push(entry);
      return entry;
    }
    return realSetTimeout(fn, ms, ...rest);
  };
  globalThis.clearTimeout = (id) => {
    if (id && typeof id === "object" && "cleared" in id) { id.cleared = true; return; }
    return realClearTimeout(id);
  };
  t.after(() => {
    globalThis.fetch = realFetch;
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
  });

  const f = makeBoardFixture({
    cards: [["c-stall", `![Stalled](${stallUrl})`]],
    settings: { "image-vectors": false },
    fetchImpl: globalThis.fetch,
    hostOverrides: { listImageBlocks: () => [] },
  });
  t.after(f.restore);

  const cardEl = f.view.root.querySelector('[data-uid="c-stall"]');
  cardEl._rect = { left: 40, top: 40, width: 240, height: 180, right: 280, bottom: 220, x: 40, y: 40 };
  f.dom.dispatch(cardEl, "contextmenu", { button: 2, clientX: 80, clientY: 80 });
  const likeItem = [...f.view.root.querySelectorAll(".pxd-menu__item")].find((r) => r.dataset.id === "more-like-this");
  assert.ok(likeItem);
  f.click(likeItem);

  for (let i = 0; i < 20 && (!fetches.length || !held3s.length); i += 1) {
    f.dom.flushIdle();
    await tick(10);
  }
  assert.equal(fetches[0], stallUrl, "stalled source enqueued first");
  assert.equal(held3s.length, 1, "waits with a 3000 ms timeout");
  assert.equal(
    f.view.root.querySelector(".pxd-panel__list .pxd-panel__empty")?.textContent ?? null,
    null,
    "still waiting before 3 seconds",
  );

  // Fire the 3-second timeout -> panel reports "This image has no colours yet. Try again in a moment".
  held3s[0].fn();
  await tick(20);
  assert.match(
    f.view.root.querySelector(".pxd-panel__list").textContent,
    /This image has no colours yet\. Try again in a moment/,
  );
});

test("WO-12 Board: Quick Look More like this and note card More like this (reusing embedQueryText) work end-to-end", async (t) => {
  t.after(() => { disposeSharedClipEngine(); disposeSharedImageVectorStore(); });
  disposeSharedClipEngine();
  disposeSharedImageVectorStore();

  const idb = fakeIDB();
  const vStore = sharedImageVectorStore({ graph: "TestGraph", indexedDB: idb, modelKey: CLIP_MODEL_INFO.key, dim: CLIP_MODEL_INFO.dim });
  const pic1Url = "https://wo12n.test/lake.png";
  const pic2Url = "https://wo12n.test/forest.png";
  const pic3Url = "https://wo12n.test/both.png";
  const v1 = normalizeVector(new Float32Array(CLIP_DIM).map((_, i) => (i === 0 ? 1 : 0)));
  const v2 = normalizeVector(new Float32Array(CLIP_DIM).map((_, i) => (i === 1 ? 1 : 0)));
  const v3 = normalizeVector(new Float32Array(CLIP_DIM).map((_, i) => (i === 0 || i === 1 ? 1 : 0)));
  await vStore.put(pic1Url, v1);
  await vStore.put(pic2Url, v2);
  await vStore.put(pic3Url, v3);

  const harness = makeBoardClipHarness({
    onEmbedText: (text) => (text.toLowerCase().includes("forest") ? v2 : v1),
  });
  const rows = [
    { uid: "u-lake", string: `![Lake](${pic1Url})`, url: pic1Url, name: "Lake", pageTitle: "P", edited: 3000, count: 1 },
    { uid: "u-forest", string: `![Forest](${pic2Url})`, url: pic2Url, name: "Forest", pageTitle: "P", edited: 2000, count: 1 },
    { uid: "u-both", string: `![Lake forest](${pic3Url})`, url: pic3Url, name: "Lake forest", pageTitle: "P", edited: 1000, count: 1 },
  ];
  const f = makeBoardFixture({
    cards: [
      ["c-pic", `![Lake](${pic1Url})`],
      ["c-pic2", `![Forest](${pic2Url})`],
      ["c-note", "{{[[TODO]]}} **Pine** [[Forest]] #nature"],
    ],
    idb,
    settings: { "image-vectors": true },
    hostOverrides: { listImageBlocks: () => rows },
  });
  t.after(f.restore);

  // 1. Picture viewer (Q) -> More like this closes viewer and compares against Lake (returning Lake forest first, excluding Lake).
  const picEl = f.view.root.querySelector('[data-uid="c-pic"]');
  picEl._rect = { left: 40, top: 40, width: 240, height: 180, right: 280, bottom: 220, x: 40, y: 40 };
  f.dom.dispatch(picEl, "pointerdown", { button: 0, pointerId: 1, clientX: 60, clientY: 60 });
  f.dom.dispatch(f.dom.document, "pointerup", { button: 0, pointerId: 1, clientX: 60, clientY: 60 });
  f.dom.flushFrames();
  f.dom.document.activeElement = f.view.root;
  f.dom.dispatch(f.view.root, "keydown", { key: "q", code: "KeyQ" });
  f.dom.flushFrames();
  await tick(20);
  const qlLike = f.view.root.querySelector(".pxd-ql__more-like");
  assert.ok(qlLike, "Quick Look shows More like this");
  f.click(qlLike);
  await tick(40);
  assert.equal(f.view.root.querySelector(".pxd-quicklook"), null, "Quick Look closed");
  assert.equal(f.view.root.querySelector(".pxd-panel__like-text").textContent, "Like: Lake");
  assert.deepEqual([...f.view.root.querySelectorAll(".pxd-panel__row--image")].map((r) => r.dataset.string), ["((u-both))", "((u-forest))"]);

  // 2. Multi-select two picture cards -> right-click -> More like these paints Like: 2 pictures and excludes both sources.
  const pic2El = f.view.root.querySelector('[data-uid="c-pic2"]');
  pic2El._rect = { left: 340, top: 40, width: 240, height: 180, right: 580, bottom: 220, x: 340, y: 40 };
  f.dom.dispatch(pic2El, "pointerdown", { button: 0, pointerId: 2, shiftKey: true, clientX: 360, clientY: 60 });
  f.dom.dispatch(f.dom.document, "pointerup", { button: 0, pointerId: 2, shiftKey: true, clientX: 360, clientY: 60 });
  f.dom.flushFrames();
  f.dom.dispatch(pic2El, "contextmenu", { button: 2, clientX: 380, clientY: 80 });
  const multiLike = [...f.view.root.querySelectorAll(".pxd-menu__item")].find((r) => r.dataset.id === "more-like-these");
  assert.ok(multiLike, "Multi-select menu offers More like these for 2 picture cards");
  f.click(multiLike);
  await tick(40);
  assert.equal(f.view.root.querySelector(".pxd-panel__like-text").textContent, "Like: 2 pictures");
  assert.deepEqual([...f.view.root.querySelectorAll(".pxd-panel__row--image")].map((r) => r.dataset.string), ["((u-both))"]);

  // 3. Note card right-click -> More like this embeds stripped text and ranks Forest first.
  const noteEl = f.view.root.querySelector('[data-uid="c-note"]');
  noteEl._rect = { left: 640, top: 40, width: 240, height: 180, right: 880, bottom: 220, x: 640, y: 40 };
  f.dom.dispatch(noteEl, "contextmenu", { button: 2, clientX: 680, clientY: 80 });
  const noteLike = [...f.view.root.querySelectorAll(".pxd-menu__item")].find((r) => r.dataset.id === "more-like-this");
  assert.ok(noteLike, "Note card menu offers More like this when image-vectors is on");
  f.click(noteLike);
  await tick(80);
  assert.equal(f.view.root.querySelector(".pxd-panel__like-text").textContent, "Like: Pine Forest nature");
  assert.ok(harness.embeddedTexts.includes("Pine Forest nature"), "note card strips Roam/Markdown markup before embedQueryText");
  const noteRows = [...f.view.root.querySelectorAll(".pxd-panel__row--image")];
  assert.equal(noteRows[0].dataset.string, "((u-forest))");
});

test("WO-14 S1 (MF1): parsed PDF figure crops render data: URL thumbnails in grid mode, missing crops render as name tiles, and only returned rows read crops", async (t) => {
  t.after(() => { disposeSharedClipEngine(); disposeSharedImageVectorStore(); });
  disposeSharedClipEngine();
  disposeSharedImageVectorStore();
  installFakeBitmap(t, 40, 120, 220);

  const idb = fakeIDB();
  const sha = "b".repeat(64);
  const pngDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

  // Build 45 figures: c1 has crop + matches "alpha"; c2 has NO crop + matches "alpha"; c3 has crop + matches via CLIP meaning only; c4..c45 do not match "alpha".
  const order = [];
  const blocks = {};
  for (let i = 1; i <= 45; i += 1) {
    const id = `c${i}`;
    order.push(id);
    let text = `Figure ${i}: filler`;
    if (i === 1) text = "Figure 1: alpha cropped chart";
    else if (i === 2) text = "Figure 2: alpha missing crop";
    else if (i === 3) text = "Figure 3: semantic diagram";
    blocks[id] = { id, type: "figure", page: i, text };
  }
  const parseStore = createParseStore({ indexedDB: idb });
  await parseStore.putParse({
    sha256: sha,
    url: "https://pdf.test/s1.pdf",
    title: "S1 Paper",
    engine: "builtin",
    parseRev: PARSE_REV,
    options: { ocr: "none", formula: false, tables: "builtin" },
    pageCount: 45,
    pages: order.map((_, idx) => ({ page: idx + 1 })),
    order,
    blocks,
  });
  await parseStore.indexUrl("https://pdf.test/s1.pdf", { sha256: sha, pageCount: 45 });
  await parseStore.putImage(imageKey(sha, "c1"), pngDataUrl);
  await parseStore.putImage(imageKey(sha, "c3"), pngDataUrl);
  for (let i = 4; i <= 45; i += 1) {
    await parseStore.putImage(imageKey(sha, `c${i}`), pngDataUrl);
  }

  // Seed vector store for c3 (semantic match for "mountain") and a source picture for More like this.
  const srcUrl = "https://img.test/src-s1.png";
  const v1 = normalizeVector(new Float32Array(CLIP_DIM).map((_, i) => (i === 0 ? 1 : 0)));
  const v2 = normalizeVector(new Float32Array(CLIP_DIM).map((_, i) => (i === 1 ? 1 : 0)));
  const v3 = normalizeVector(new Float32Array(CLIP_DIM).map((_, i) => (i === 2 ? 1 : 0)));
  const vStore = sharedImageVectorStore({ graph: "TestGraph", indexedDB: idb, modelKey: CLIP_MODEL_INFO.key, dim: CLIP_MODEL_INFO.dim });
  await vStore.put(imageKey(sha, "c1"), v1);
  await vStore.put(imageKey(sha, "c3"), v2);
  await vStore.put(srcUrl, v2);

  const imgDb = makeDb();
  imgDb.version = 1;
  imgDb.createObjectStore(STORE_IMAGE_INDEX);
  const idxStore = imgDb.stores.get(STORE_IMAGE_INDEX);
  idxStore.set(imageKey(sha, "c1"), { palette: [{ hex: "#2078dc", share: 1 }], w: 400, h: 200, at: 1, v: IMAGE_INDEX_V });
  idxStore.set(imageKey(sha, "c3"), { palette: [{ hex: "#2078dc", share: 1 }], w: 300, h: 300, at: 1, v: IMAGE_INDEX_V });
  idxStore.set(srcUrl, { palette: [{ hex: "#2078dc", share: 1 }], w: 300, h: 300, at: 1, v: IMAGE_INDEX_V });
  idb.dbs.set(IMAGE_DB, imgDb);

  makeBoardClipHarness({
    onEmbedText: (text) => (text.toLowerCase().includes("mountain") ? v2 : v3),
  });

  // Spy on reads to STORE_PARSE_IMAGES inside fakeIDB.
  const origDb = idb.dbs.get(DIAGRAM_DB);
  const imgStoreMap = origDb?.stores?.get(STORE_PARSE_IMAGES);
  let cropReads = 0;
  if (imgStoreMap) {
    const origGet = imgStoreMap.get.bind(imgStoreMap);
    imgStoreMap.get = (k) => { cropReads += 1; return origGet(k); };
  }

  const f = makeBoardFixture({
    idb,
    settings: { "image-vectors": true },
    hostOverrides: {
      listImageBlocks: () => [{ uid: "u-src", url: srcUrl, string: `![Source](${srcUrl})`, pageTitle: "P" }],
      listPdfBlocks: () => [{ uid: "pdf-s1", url: "https://pdf.test/s1.pdf", string: "{{[[pdf]]: https://pdf.test/s1.pdf}}" }],
    },
  });
  t.after(() => f.restore());

  f.openSearch();
  const hideAll = f.view.root.querySelector(".pxd-panel__type-none");
  if (hideAll) f.click(hideAll);
  for (const b of [...f.view.root.querySelectorAll(".pxd-panel__type-box")]) {
    if (b.dataset.type === "image" || b.dataset.type === "figure") {
      b.checked = true;
      f.dom.dispatch(b, "change");
    }
  }

  // Let the checkbox-change browse settle before measuring reads for "alpha".
  await tick(FILTER_DEBOUNCE_MS + 60);

  // 1. Literal search "alpha" returns c1 (cropped) and c2 (missing crop) in grid mode, reading only 2 crops (not 45).
  cropReads = 0;
  f.typeQuery("alpha");
  await tick(FILTER_DEBOUNCE_MS + 60);
  const results = f.view.root.querySelector(".pxd-panel__list");
  assert.equal(results.classList.contains("pxd-panel__list--grid"), true, "figures stay in grid mode");
  const figRows = [...results.querySelectorAll(".pxd-panel__row--part")];
  assert.equal(figRows.length, 2, "both alpha figures render");
  const c1Row = figRows.find((r) => r.dataset.part === "c1");
  const c2Row = figRows.find((r) => r.dataset.part === "c2");
  assert.ok(c1Row && c2Row);
  assert.equal(c1Row.querySelector(".pxd-panel__thumb")?.getAttribute("src"), pngDataUrl, "c1 renders data: URL thumbnail");
  assert.equal(c1Row.classList.contains("pxd-panel__row--broken"), false);
  assert.equal(c2Row.querySelector(".pxd-panel__thumb"), null, "c2 has no <img> when crop missing");
  assert.equal(c2Row.classList.contains("pxd-panel__row--broken"), true, "c2 renders as name tile in grid");
  assert.equal(c2Row.getAttribute("data-grid-name"), "Figure p. 2");
  assert.ok(cropReads <= 4, `expected crops read only for returned rows (<= 4), got ${cropReads}`);

  // 2. Meaning search "mountain" returns c3 as a ≈ figure with data: URL thumbnail in grid mode.
  f.typeQuery("mountain");
  await tick(FILTER_DEBOUNCE_MS + 80);
  assert.equal(results.classList.contains("pxd-panel__list--grid"), true, "meaning figure stays in grid mode");
  const c3Row = [...results.querySelectorAll(".pxd-panel__row--part")].find((r) => r.dataset.part === "c3");
  assert.ok(c3Row, "c3 rendered as meaning figure");
  assert.equal(c3Row.dataset.imgSem, "1");
  assert.equal(c3Row.querySelector(".pxd-panel__thumb")?.getAttribute("src"), pngDataUrl);

  // 3. More like this from source picture returns c3 with data: URL thumbnail in grid mode.
  f.typeQuery("Source");
  await tick(FILTER_DEBOUNCE_MS + 60);
  const likeBtn = results.querySelector(".pxd-panel__row-like");
  assert.ok(likeBtn, "source image has More like this button");
  f.click(likeBtn);
  await tick(80);
  assert.equal(results.classList.contains("pxd-panel__list--grid"), true, "More like this with figure stays in grid mode");
  const likeFig = [...results.querySelectorAll(".pxd-panel__row--part")].find((r) => r.dataset.part === "c3");
  assert.ok(likeFig, "c3 returned in More like this");
  assert.equal(likeFig.querySelector(".pxd-panel__thumb")?.getAttribute("src"), pngDataUrl);
});

test("WO-14 S2 (MF2.1 + SF3c): cold-start colour search and empty-box filter browse refresh after indexing with image-vectors off", async (t) => {
  installFakeBitmap(t, 220, 20, 20);
  const redUrl = "https://cold.test/pic.png";
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (url === redUrl) return { ok: true, status: 200, blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }) };
    return { ok: false, status: 404 };
  };
  t.after(() => { globalThis.fetch = prevFetch; });

  const idb = fakeIDB();
  const f = makeBoardFixture({
    idb,
    settings: { "image-vectors": false, "image-index-colors": true },
    hostOverrides: {
      listImageBlocks: () => [{ uid: "u-red", url: redUrl, string: `![Pic](${redUrl})`, name: "Pic", pageTitle: "P", edited: Date.now() }],
      imageBlockDetails: () => ({ meta: new Map(), onBoard: new Set() }),
    },
  });
  t.after(() => f.restore());

  f.openSearch();
  const hideAll = f.view.root.querySelector(".pxd-panel__type-none");
  if (hideAll) f.click(hideAll);
  const imgBox = [...f.view.root.querySelectorAll(".pxd-panel__type-box")].find((b) => b.dataset.type === "image");
  imgBox.checked = true;
  f.dom.dispatch(imgBox, "change");

  // 1. Cold-start "red" with image-vectors off starts with "No matches", then refreshes to show redUrl after colour indexing.
  f.typeQuery("red");
  await tick(FILTER_DEBOUNCE_MS + 40);
  assert.equal(f.view.root.querySelectorAll(".pxd-panel__row--image").length, 0, "no matches before indexing");

  await tick(TYPING_PAUSE_MS + 60);
  await f.pumpIdle(12, 20);
  await tick(360);
  const rows = [...f.view.root.querySelectorAll(".pxd-panel__row--image")];
  assert.equal(rows.length, 1, "colour search refreshes after indexing finishes with vectors off");
  assert.equal(rows[0].dataset.string, "((u-red))");

  // 2. Empty-box filter browse (Not on any board) also receives refreshSearch("pictures") when indexing finishes.
  const redUrl2 = "https://cold.test/pic2.png";
  globalThis.fetch = async (url) => {
    if (url === redUrl2) return { ok: true, status: 200, blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }) };
    return { ok: false, status: 404 };
  };
  const f2 = makeBoardFixture({
    idb: fakeIDB(),
    settings: { "image-vectors": false, "image-index-colors": true },
    hostOverrides: {
      listImageBlocks: () => [{ uid: "u-red2", url: redUrl2, string: `![Pic2](${redUrl2})`, name: "Pic2", pageTitle: "P", edited: Date.now() }],
      filterBrowse: () => ({ rows: [], queries: [] }),
      imageBlockDetails: () => ({ meta: new Map(), onBoard: new Set() }),
    },
  });
  t.after(() => f2.restore());
  f2.openSearch();
  const hideAll2 = f2.view.root.querySelector(".pxd-panel__type-none");
  if (hideAll2) f2.click(hideAll2);
  const imgBox2 = [...f2.view.root.querySelectorAll(".pxd-panel__type-box")].find((b) => b.dataset.type === "image");
  imgBox2.checked = true;
  f2.dom.dispatch(imgBox2, "change");
  const orphanBox = f2.view.root.querySelector(".pxd-panel__orphan input");
  orphanBox.checked = true;
  f2.dom.dispatch(orphanBox, "change");
  await tick(FILTER_DEBOUNCE_MS + 40);
  // Initially rendered with 0 colour dots (unindexed).
  const initialRow = f2.view.root.querySelector(".pxd-panel__row--image");
  assert.ok(initialRow, "empty-box filter browse shows picture");
  assert.equal(initialRow.querySelectorAll(".pxd-panel__dot").length, 0, "no colour dots before indexing");
  await tick(TYPING_PAUSE_MS + 60);
  await f2.pumpIdle(12, 20);
  await tick(360);
  const refreshedRow = f2.view.root.querySelector(".pxd-panel__row--image");
  assert.ok(refreshedRow.querySelectorAll(".pxd-panel__dot").length >= 1, "empty-box filter browse refreshes with colour dots after indexing");
});

test("WO-14 S3 (MF4 + MF5): failed detail slice retries without returning orphans, queued browse aborts on close, Not on any board + tag/days checks all holding blocks, and filters hide figures", async (t) => {
  const now = Date.now();
  const oldTime = now - 30 * 24 * 60 * 60 * 1000;
  const sharedUrl = "https://s3.test/shared.png";
  const soloUrl = "https://s3.test/solo.png";

  // 1. MF 4.1: throwing once from host.imageBlockDetails under Not on any board returns 0 rows and retries next search.
  let throwOnce = true;
  const detailCalls = [];
  const f1 = makeBoardFixture({
    idb: fakeIDB(),
    settings: { "image-vectors": false },
    hostOverrides: {
      listImageBlocks: (_q, opts) => {
        if (opts?.tag === "inbox" || (opts?.days && opts.days <= 7)) {
          return [
            { uid: "u-note", url: sharedUrl, string: `![Shared](${sharedUrl}) #inbox`, name: "Shared", pageTitle: "Notes", edited: now, count: 1, blocks: [{ uid: "u-note", string: `![Shared](${sharedUrl}) #inbox`, pageTitle: "Notes", edited: now, name: "Shared", named: true }] },
            { uid: "u-solo", url: soloUrl, string: `![Solo](${soloUrl}) #inbox`, name: "Solo", pageTitle: "Notes", edited: now, count: 1, blocks: [{ uid: "u-solo", string: `![Solo](${soloUrl}) #inbox`, pageTitle: "Notes", edited: now, name: "Solo", named: true }] },
          ];
        }
        return [
          {
            uid: "u-note", url: sharedUrl, string: `![Shared](${sharedUrl}) #inbox`, name: "Shared", pageTitle: "Notes", edited: now, count: 2,
            blocks: [
              { uid: "u-note", string: `![Shared](${sharedUrl}) #inbox`, pageTitle: "Notes", edited: now, name: "Shared", named: true },
              { uid: "u-board", string: `![Shared](${sharedUrl})`, pageTitle: "BoardPage", edited: oldTime, name: "Shared", named: true },
            ],
          },
          { uid: "u-solo", url: soloUrl, string: `![Solo](${soloUrl}) #inbox`, name: "Solo", pageTitle: "Notes", edited: now, count: 1, blocks: [{ uid: "u-solo", string: `![Solo](${soloUrl}) #inbox`, pageTitle: "Notes", edited: now, name: "Solo", named: true }] },
        ];
      },
      imageBlockDetails: (uids, opts) => {
        detailCalls.push({ uids: [...uids], opts });
        if (throwOnce) {
          throwOnce = false;
          throw new Error("transient Roam pull error");
        }
        const onBoard = new Set();
        if (uids.includes("u-board")) onBoard.add("u-board");
        return { meta: new Map(), onBoard };
      },
    },
  });
  t.after(() => f1.restore());
  f1.openSearch();
  const hideAll1 = f1.view.root.querySelector(".pxd-panel__type-none");
  if (hideAll1) f1.click(hideAll1);
  const imgBox1 = [...f1.view.root.querySelectorAll(".pxd-panel__type-box")].find((b) => b.dataset.type === "image");
  imgBox1.checked = true;
  f1.dom.dispatch(imgBox1, "change");
  const orphan1 = f1.view.root.querySelector(".pxd-panel__orphan-box");
  orphan1.checked = true;
  f1.dom.dispatch(orphan1, "change");
  f1.typeQuery("Shared");
  await tick(FILTER_DEBOUNCE_MS + 60);
  // First search failed slice -> must return 0 rows, NOT list u-board as orphan!
  assert.equal(f1.view.root.querySelectorAll(".pxd-panel__row--image").length, 0, "failed detail slice produces no list");
  assert.equal(detailCalls.length, 1);

  // Next search retries the failed uids -> finds u-board is on a board, returns only u-solo!
  f1.typeQuery("S");
  await tick(FILTER_DEBOUNCE_MS + 60);
  assert.equal(detailCalls.length, 2, "next search retries failed slice uids");
  assert.deepEqual([...f1.view.root.querySelectorAll(".pxd-panel__row--image")].map((r) => r.dataset.string), ["((u-solo))"]);

  // 2. MF 5.1: Not on any board + #tag (and Edited days) checks u-board from full list and excludes sharedUrl.
  const tagInput = f1.view.root.querySelector(".pxd-panel__tag");
  tagInput.value = "inbox";
  f1.dom.dispatch(tagInput, "input");
  await tick(FILTER_DEBOUNCE_MS + 60);
  assert.deepEqual([...f1.view.root.querySelectorAll(".pxd-panel__row--image")].map((r) => r.dataset.string), ["((u-solo))"], "Not on any board + #tag excludes picture whose other block is on a board");

  tagInput.value = "";
  f1.dom.dispatch(tagInput, "input");
  const daysInput = f1.view.root.querySelector(".pxd-panel__days");
  daysInput.value = "7";
  f1.dom.dispatch(daysInput, "input");
  await tick(FILTER_DEBOUNCE_MS + 60);
  assert.deepEqual([...f1.view.root.querySelectorAll(".pxd-panel__row--image")].map((r) => r.dataset.string), ["((u-solo))"], "Not on any board + Edited days excludes picture whose older block is on a board");

  // 3. MF 4.3: two queued empty-box Not on any board filter browses on >400 pictures stop on panel.close() during slice 1.
  const many = Array.from({ length: 850 }, (_, i) => ({
    uid: `u-${i}`, url: `https://many.test/${i}.png`, string: `![P${i}](https://many.test/${i}.png)`, name: `P${i}`, pageTitle: "P", edited: now - i, count: 1,
  }));
  let sliceCount = 0;
  let closeOnSlice = false;
  const f2 = makeBoardFixture({
    idb: fakeIDB(),
    settings: { "image-vectors": false },
    hostOverrides: {
      listImageBlocks: () => many,
      filterBrowse: () => ({ rows: [], queries: [] }),
      imageBlockDetails: (uids) => {
        sliceCount += 1;
        if (closeOnSlice && sliceCount === 1) {
          f2.view.root.querySelector(".pxd-panel__close")?.click?.();
        }
        return { meta: new Map(), onBoard: new Set() };
      },
    },
  });
  t.after(() => f2.restore());
  f2.openSearch();
  const hideAll2 = f2.view.root.querySelector(".pxd-panel__type-none");
  if (hideAll2) f2.click(hideAll2);
  const imgBox2 = [...f2.view.root.querySelectorAll(".pxd-panel__type-box")].find((b) => b.dataset.type === "image");
  imgBox2.checked = true;
  f2.dom.dispatch(imgBox2, "change");
  await tick(FILTER_DEBOUNCE_MS + 20);
  closeOnSlice = true;
  sliceCount = 0;
  const orphan2 = f2.view.root.querySelector(".pxd-panel__orphan-box");
  orphan2.checked = true;
  f2.dom.dispatch(orphan2, "change");
  // Queue a second empty-box filter browse before slice 1 yields.
  f2.dom.dispatch(orphan2, "change");
  await tick(FILTER_DEBOUNCE_MS + 120);
  assert.equal(sliceCount, 1, "closing panel mid-slice-1 stops both the active and queued runFilterBrowse runs");

  // 4. MF 5.2: Parsed PDFs only keeps figures in panel; direct searchImageCards with figures: true hides figures on any non-parsed filter.
  const idb3 = fakeIDB();
  const sha = "c".repeat(64);
  const parseStore = createParseStore({ indexedDB: idb3 });
  await parseStore.putParse({
    sha256: sha,
    url: "https://pdf.test/s3.pdf",
    title: "S3 Paper",
    engine: "builtin",
    parseRev: PARSE_REV,
    options: { ocr: "none", formula: false, tables: "builtin" },
    pageCount: 2,
    pages: [{ page: 1 }, { page: 2 }],
    order: ["c1"],
    blocks: { c1: { id: "c1", type: "figure", page: 2, text: "Figure 2: chart" } },
  });
  await parseStore.indexUrl("https://pdf.test/s3.pdf", { sha256: sha, pageCount: 2 });
  const f3 = makeBoardFixture({
    idb: idb3,
    settings: { "image-vectors": false },
    hostOverrides: {
      listPdfBlocks: () => [{ uid: "pdf-s3", url: "https://pdf.test/s3.pdf", string: "{{[[pdf]]: https://pdf.test/s3.pdf}}" }],
      listImageBlocks: () => [{ uid: "u-img", url: "https://s3.test/chart.png", string: "![chart](https://s3.test/chart.png)", name: "chart", pageTitle: "Other" }],
      filterBrowse: () => ({ rows: [], queries: [] }),
    },
  });
  t.after(() => f3.restore());
  f3.openSearch();
  const hideAll3 = f3.view.root.querySelector(".pxd-panel__type-none");
  if (hideAll3) f3.click(hideAll3);
  for (const b of [...f3.view.root.querySelectorAll(".pxd-panel__type-box")]) {
    if (b.dataset.type === "image" || b.dataset.type === "figure") {
      b.checked = true;
      f3.dom.dispatch(b, "change");
    }
  }
  f3.click(f3.view.root.querySelector(".pxd-panel__more-btn"));
  const parsed3 = [...f3.view.root.querySelectorAll("input")].find((n) => n.getAttribute("aria-label") === "Parsed PDFs only");
  parsed3.checked = true;
  f3.dom.dispatch(parsed3, "change");
  f3.typeQuery("chart");
  await tick(FILTER_DEBOUNCE_MS + 60);
  const figRows3 = [...f3.view.root.querySelectorAll(".pxd-panel__row--part")];
  assert.equal(figRows3.length, 1, "Parsed PDFs only returns parsed PDF figures");
  assert.equal(
    [...f3.view.root.querySelectorAll(".pxd-panel__row--image")].filter((r) => !r.classList.contains("pxd-panel__row--part")).length,
    0,
    "Parsed PDFs only drops graph images",
  );
  // Adding Under page hides figures.
  const under3 = f3.view.root.querySelector(".pxd-panel__more-under");
  under3.value = "Other";
  f3.dom.dispatch(under3, "change");
  await tick(FILTER_DEBOUNCE_MS + 60);
  assert.equal(f3.view.root.querySelectorAll(".pxd-panel__row--part").length, 0, "Under page hides figures");
});

test("WO-14 S4 (MF6.2 + MF6.3): On this board caches membership with 0 Roam reads per keystroke, and open Find refreshes when OCR finishes", async (t) => {
  // 1. MF 6.2: On this board with block-ref cards does 0 blockString reads on subsequent keystrokes.
  let blockReads = 0;
  const picUrl = "https://s4.test/onboard.png";
  const blockMap = new Map([["ref-0", `![OnBoard](${picUrl})`]]);
  const cards = [["c-0", "((ref-0))"]];
  for (let i = 1; i <= 40; i += 1) {
    blockMap.set(`ref-${i}`, `Note card ${i}`);
    cards.push([`c-${i}`, `((ref-${i}))`]);
  }
  const f1 = makeBoardFixture({
    idb: fakeIDB(),
    cards,
    settings: { "image-vectors": false },
    hostOverrides: {
      blockString: (uid) => { blockReads += 1; return blockMap.get(uid) || null; },
      listImageBlocks: () => [
        { uid: "ref-0", url: picUrl, string: `![OnBoard](${picUrl})`, name: "OnBoard", pageTitle: "P", edited: 2000, count: 1 },
        { uid: "off-1", url: "https://s4.test/off.png", string: "![Off](https://s4.test/off.png)", name: "Off", pageTitle: "P", edited: 1000, count: 1 },
      ],
    },
  });
  t.after(() => f1.restore());
  f1.openSearch();
  const hideAll1 = f1.view.root.querySelector(".pxd-panel__type-none");
  if (hideAll1) f1.click(hideAll1);
  const imgBox1 = [...f1.view.root.querySelectorAll(".pxd-panel__type-box")].find((b) => b.dataset.type === "image");
  imgBox1.checked = true;
  f1.dom.dispatch(imgBox1, "change");
  f1.click(f1.view.root.querySelector(".pxd-panel__more-btn"));
  const thisBoardBox = [...f1.view.root.querySelectorAll("input")].find((n) => n.getAttribute("aria-label") === "On this board");
  thisBoardBox.checked = true;
  f1.dom.dispatch(thisBoardBox, "change");
  f1.typeQuery("O");
  await tick(FILTER_DEBOUNCE_MS + 60);
  assert.deepEqual([...f1.view.root.querySelectorAll(".pxd-panel__row--image")].map((r) => r.dataset.string), ["((ref-0))"]);

  // Second and third keystrokes must perform ZERO Roam blockString reads.
  const readsBeforeKeys = blockReads;
  f1.typeQuery("On");
  await tick(FILTER_DEBOUNCE_MS + 40);
  f1.typeQuery("OnB");
  await tick(FILTER_DEBOUNCE_MS + 40);
  assert.equal(blockReads, readsBeforeKeys, "no Roam blockString reads on keystrokes under On this board");

  // 2. MF 6.3: open Find bar with active query updates automatically when OCR finishes indexing.
  installFakeBitmap(t, 120, 120, 120);
  const ocrUrl = "https://s4.test/ocr-find.png";
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (url === ocrUrl) return { ok: true, status: 200, blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }) };
    return { ok: false, status: 404 };
  };
  const ocr = sharedDeviceOcr();
  const prevOcrStatus = ocr.status;
  const prevOcrRead = ocr.readImageText;
  ocr.status = async () => ({ ready: true });
  ocr.readImageText = async () => "cusum control chart";
  t.after(() => {
    globalThis.fetch = prevFetch;
    ocr.status = prevOcrStatus;
    ocr.readImageText = prevOcrRead;
  });

  const f2 = makeBoardFixture({
    idb: fakeIDB(),
    cards: [["c-ocr", `![Diagram](${ocrUrl})`]],
    settings: { "image-vectors": false, "image-read-text": true },
    hostOverrides: {
      listImageBlocks: () => [{ uid: "c-ocr", url: ocrUrl, string: `![Diagram](${ocrUrl})`, name: "Diagram", pageTitle: "P", edited: 2000, count: 1 }],
    },
  });
  t.after(() => f2.restore());
  // Let hay finish initial build, trigger Add panel search so imgIndex enqueues after pause, and open Find with "cusum".
  await f2.pumpIdle(6, 5);
  f2.openSearch();
  f2.typeQuery("Diagram");
  await tick(FILTER_DEBOUNCE_MS + 40);
  const findInput = f2.view.root.querySelector(".pxd-search__input");
  assert.ok(findInput, "Find input present");
  findInput.value = "cusum";
  f2.dom.dispatch(findInput, "input");
  await tick(40);
  assert.equal(f2.view.root.querySelector(".pxd-search__count")?.textContent || "0", "0", "0 Find hits before OCR finishes");

  // Wait for typing pause + background OCR -> open Find updates live without re-opening or clearing query.
  await tick(TYPING_PAUSE_MS + 60);
  await f2.pumpIdle(12, 20);
  await tick(60);
  assert.equal(f2.view.root.querySelector(".pxd-search__count")?.textContent, "1", "open Find refreshes live when OCR finishes");
  assert.ok(f2.view.root.querySelector('[data-uid="c-ocr"]')?.classList?.contains?.("pxd-item--hit"));
});

test("WO-14 S5 (MF7): quoted colour word '\"blue\"' runs CLIP meaning search in board-view instead of re-parsing as colour-only", async (t) => {
  t.after(() => { disposeSharedClipEngine(); disposeSharedImageVectorStore(); });
  disposeSharedClipEngine();
  disposeSharedImageVectorStore();

  const idb = fakeIDB();
  const v1 = normalizeVector(new Float32Array(CLIP_DIM).map((_, i) => (i === 0 ? 1 : 0)));
  const picUrl = "https://s5.test/sky.png";
  const vStore = sharedImageVectorStore({ graph: "TestGraph", indexedDB: idb, modelKey: CLIP_MODEL_INFO.key, dim: CLIP_MODEL_INFO.dim });
  await vStore.put(picUrl, v1);
  const imgDb = makeDb();
  imgDb.version = 1;
  imgDb.createObjectStore(STORE_IMAGE_INDEX);
  imgDb.stores.get(STORE_IMAGE_INDEX).set(picUrl, { palette: [{ hex: "#dc2020", share: 1 }], w: 300, h: 300, at: 1, v: IMAGE_INDEX_V });
  idb.dbs.set(IMAGE_DB, imgDb);

  const harness = makeBoardClipHarness({ onEmbedText: () => v1 });
  const f = makeBoardFixture({
    idb,
    settings: { "image-vectors": true },
    hostOverrides: {
      listImageBlocks: () => [{ uid: "u-sky", url: picUrl, string: `![Sky](${picUrl})`, name: "Sky", pageTitle: "P", edited: 2000, count: 1 }],
    },
  });
  t.after(() => f.restore());
  f.openSearch();
  const hideAll = f.view.root.querySelector(".pxd-panel__type-none");
  if (hideAll) f.click(hideAll);
  const imgBox = [...f.view.root.querySelectorAll(".pxd-panel__type-box")].find((b) => b.dataset.type === "image");
  imgBox.checked = true;
  f.dom.dispatch(imgBox, "change");

  f.typeQuery('"blue"');
  await tick(FILTER_DEBOUNCE_MS + 80);
  assert.ok(harness.embeddedTexts.includes("blue"), 'quoted "blue" runs CLIP text embedding');
  const semRow = f.view.root.querySelector('[data-img-sem="1"]');
  assert.ok(semRow, 'quoted "blue" renders ≈ meaning hit');
  assert.equal(semRow.dataset.string, "((u-sky))");
});

test("WO-14 S7 (#3 + #4): More like this waits for source vector inside 3s when vectors are on, treats stored vector as ready, and vectorStore passes graph", async (t) => {
  t.after(() => { disposeSharedClipEngine(); disposeSharedImageVectorStore(); });
  disposeSharedClipEngine();
  disposeSharedImageVectorStore();
  installFakeBitmap(t, 220, 20, 20); // source is RED in colour

  const idb = fakeIDB();
  const srcUrl = "https://s7.test/unread-red.png";
  const vecMatchUrl = "https://s7.test/blue-semmatch.png"; // BLUE in colour, but identical CLIP vector!
  const colorMatchUrl = "https://s7.test/red-diffvec.png";  // RED in colour, orthogonal CLIP vector!
  const vA = normalizeVector(new Float32Array(CLIP_DIM).map((_, i) => (i === 0 ? 1 : 0)));
  const vB = normalizeVector(new Float32Array(CLIP_DIM).map((_, i) => (i === 1 ? 1 : 0)));

  const vStore = sharedImageVectorStore({ graph: "TestGraph", indexedDB: idb, modelKey: CLIP_MODEL_INFO.key, dim: CLIP_MODEL_INFO.dim });
  await vStore.put(vecMatchUrl, vA);
  await vStore.put(colorMatchUrl, vB);

  const redPal = colorPalette(solidRgba(220, 20, 20));
  const bluePal = colorPalette(solidRgba(20, 40, 220));
  const imgDb = makeDb();
  imgDb.version = 1;
  imgDb.createObjectStore(STORE_IMAGE_INDEX);
  imgDb.stores.get(STORE_IMAGE_INDEX).set(vecMatchUrl, { palette: bluePal, w: 300, h: 300, at: 1, v: IMAGE_INDEX_V });
  imgDb.stores.get(STORE_IMAGE_INDEX).set(colorMatchUrl, { palette: redPal, w: 300, h: 300, at: 1, v: IMAGE_INDEX_V });
  idb.dbs.set(IMAGE_DB, imgDb);

  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (url === srcUrl) return { ok: true, status: 200, blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }) };
    return { ok: false, status: 404 };
  };
  t.after(() => { globalThis.fetch = prevFetch; });

  // Delay embedImage slightly so colour finishes well before vector — waitForImageRecords must wait for the vector!
  makeBoardClipHarness({
    onEmbedImage: async () => {
      await tick(35);
      return vA;
    },
  });

  const f = makeBoardFixture({
    idb,
    cards: [["c-src", `![Src](${srcUrl})`]],
    settings: { "image-vectors": true },
    hostOverrides: {
      listImageBlocks: () => [
        { uid: "u-src", url: srcUrl, string: `![Src](${srcUrl})`, name: "Src", pageTitle: "P", edited: 3000, count: 1 },
        { uid: "u-vec", url: vecMatchUrl, string: `![BlueVec](${vecMatchUrl})`, name: "BlueVec", pageTitle: "P", edited: 2000, count: 1 },
        { uid: "u-col", url: colorMatchUrl, string: `![RedCol](${colorMatchUrl})`, name: "RedCol", pageTitle: "P", edited: 1000, count: 1 },
      ],
    },
  });
  t.after(() => f.restore());

  // Right-click unread source card -> More like this. First painted list must rank u-vec first (by CLIP vector), NOT u-col (by colour).
  const srcEl = f.view.root.querySelector('[data-uid="c-src"]');
  srcEl._rect = { left: 40, top: 40, width: 240, height: 180, right: 280, bottom: 220, x: 40, y: 40 };
  f.dom.dispatch(srcEl, "contextmenu", { button: 2, clientX: 60, clientY: 60 });
  const likeItem = [...f.view.root.querySelectorAll(".pxd-menu__item")].find((r) => r.dataset.id === "more-like-this");
  assert.ok(likeItem);
  f.click(likeItem);
  await f.pumpIdle(12, 15);
  await tick(100);
  const rows = [...f.view.root.querySelectorAll(".pxd-panel__row--image")];
  assert.equal(rows.length, 2);
  assert.equal(rows[0].dataset.string, "((u-vec))", "first list ranked by CLIP vector, not colour");

  // #4: vectorStore() in board-view.js passes graph to acquireSharedImageVectorStore.
  const bvSrc = (await import("node:fs")).readFileSync(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  const start = bvSrc.indexOf("acquireSharedImageVectorStore({");
  assert.ok(start > 0);
  assert.match(bvSrc.slice(start, start + 220), /\bgraph\b/);
});

test("WO-14 S8: end-to-end picture pagination beyond 40 works for colour search and Like: in board-view", async (t) => {
  const idb = fakeIDB();
  const redPal = colorPalette(solidRgba(220, 20, 20));
  const imgDb = makeDb();
  imgDb.version = 1;
  imgDb.createObjectStore(STORE_IMAGE_INDEX);
  const idx = imgDb.stores.get(STORE_IMAGE_INDEX);
  const list = [];
  for (let i = 0; i < 55; i += 1) {
    const url = `https://s8.test/r-${i}.png`;
    list.push({ uid: `u-${i}`, url, string: `![Red ${i}](${url})`, name: `Red ${i}`, pageTitle: "P", edited: 5000 - i, count: 1 });
    idx.set(url, { palette: redPal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V });
  }
  idb.dbs.set(IMAGE_DB, imgDb);

  const f = makeBoardFixture({
    idb,
    settings: { "image-vectors": false },
    hostOverrides: { listImageBlocks: () => list },
  });
  t.after(() => f.restore());
  f.openSearch();
  const hideAll = f.view.root.querySelector(".pxd-panel__type-none");
  if (hideAll) f.click(hideAll);
  const imgBox = [...f.view.root.querySelectorAll(".pxd-panel__type-box")].find((b) => b.dataset.type === "image");
  imgBox.checked = true;
  f.dom.dispatch(imgBox, "change");

  // Colour search "red": 40 + Show more -> 55 + no Show more.
  f.typeQuery("red");
  await tick(FILTER_DEBOUNCE_MS + 60);
  const results = f.view.root.querySelector(".pxd-panel__list");
  assert.equal(results.querySelectorAll(".pxd-panel__row--image").length, 40);
  const moreBtn = results.querySelector(".pxd-panel__show-more");
  assert.ok(moreBtn, "colour search shows Show more past 40");
  f.click(moreBtn);
  await tick(40);
  assert.equal(results.querySelectorAll(".pxd-panel__row--image").length, 55);
  assert.equal(results.querySelector(".pxd-panel__show-more"), null);

  // Like: from first picture -> 40 + Show more -> 54 (excluding source) + no Show more.
  const likeBtn = results.querySelector(".pxd-panel__row-like");
  f.click(likeBtn);
  await tick(60);
  assert.equal(results.querySelectorAll(".pxd-panel__row--image").length, 40);
  const moreLikeBtn = results.querySelector(".pxd-panel__show-more");
  assert.ok(moreLikeBtn, "Like: shows Show more past 40");
  f.click(moreLikeBtn);
  await tick(40);
  assert.equal(results.querySelectorAll(".pxd-panel__row--image").length, 54);
  assert.equal(results.querySelector(".pxd-panel__show-more"), null);
});

test("WO-16b S1 (MF3): More like this from Quick Look opened inside Gallery closes Gallery before opening Add panel", async (t) => {
  const idb = fakeIDB();
  const redPal = colorPalette(solidRgba(220, 20, 20));
  const imgDb = makeDb();
  imgDb.version = 1;
  imgDb.createObjectStore(STORE_IMAGE_INDEX);
  const idx = imgDb.stores.get(STORE_IMAGE_INDEX);
  const url1 = "https://wo16b-s1.test/one.png";
  const url2 = "https://wo16b-s1.test/two.png";
  idx.set(url1, { palette: redPal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V });
  idx.set(url2, { palette: redPal, w: 300, h: 200, at: 1, v: IMAGE_INDEX_V });
  idb.dbs.set(IMAGE_DB, imgDb);

  const f = makeBoardFixture({
    idb,
    cards: [
      ["c-1", `![One](${url1})`],
      ["c-2", `![Two](${url2})`],
    ],
    settings: { "image-vectors": false },
    hostOverrides: {
      listImageBlocks: () => [
        { uid: "u-1", url: url1, string: `![One](${url1})`, name: "One", pageTitle: "P", edited: 2000, count: 1 },
        { uid: "u-2", url: url2, string: `![Two](${url2})`, name: "Two", pageTitle: "P", edited: 1000, count: 1 },
      ],
    },
  });
  t.after(() => f.restore());

  // Open Gallery via canvas context menu -> Views -> Gallery.
  const stage = f.view.root.querySelector(".pxd-stage") || f.view.root;
  f.dom.dispatch(stage, "contextmenu", { button: 2, clientX: 500, clientY: 400 });
  const viewsItem = [...f.view.root.querySelectorAll(".pxd-menu__item")].find((r) => r.dataset.id === "views");
  assert.ok(viewsItem, "canvas context menu has Views");
  f.dom.dispatch(viewsItem, "pointerover");
  const galleryItem = [...f.view.root.querySelectorAll(".pxd-menu__item")].find((r) => r.dataset.id === "gallery");
  assert.ok(galleryItem, "Views submenu has Gallery");
  f.click(galleryItem);

  const laterBox = f.view.root.querySelector(".pxd-later");
  assert.ok(laterBox && !laterBox.hidden, "Gallery is open");

  // Click a tile in Gallery to open Quick Look.
  const tile = laterBox.querySelector(".pxd-later__tile");
  assert.ok(tile, "Gallery rendered a picture tile");
  f.dom.dispatch(tile, "click");
  await tick(20);
  const qlLike = f.view.root.querySelector(".pxd-ql__more-like");
  assert.ok(qlLike, "Quick Look opened with More like this button");

  // Click More like this: closes viewer, closes Gallery, opens Add panel in Like: mode.
  f.click(qlLike);
  await tick(40);
  assert.equal(f.view.root.querySelector(".pxd-quicklook"), null, "Quick Look closed");
  assert.equal(laterBox.hidden, true, "Gallery closed before Add panel opened");
  const panelEl = f.view.root.querySelector(".pxd-panel");
  assert.ok(panelEl && !panelEl.hidden, "Add panel is open");
  assert.equal(f.view.root.querySelector(".pxd-panel__like-text").textContent, "Like: One");
});

test("WO-16b S1 (MF8): suspend() closes open Gallery and Quick Look, releasing observers, blob URLs, and key handlers", async (t) => {
  const createdUrls = [];
  const revokedUrls = [];
  const roInstances = [];
  const ioInstances = [];
  let blobSeq = 0;

  const stub = createDomStub();
  const restoreStub = stub.install();
  t.after(restoreStub);

  stub.window.URL = {
    createObjectURL: () => {
      const u = `blob:wo16b-${++blobSeq}`;
      createdUrls.push(u);
      return u;
    },
    revokeObjectURL: (u) => { revokedUrls.push(u); },
  };
  stub.window.ResizeObserver = class FakeRO {
    constructor(cb) { this.cb = cb; this.disconnected = false; this.targets = new Set(); roInstances.push(this); }
    observe(el) { this.targets.add(el); }
    disconnect() { this.disconnected = true; this.targets.clear(); }
  };
  stub.window.IntersectionObserver = class FakeIO {
    constructor(cb) { this.cb = cb; this.disconnected = false; this.targets = new Set(); ioInstances.push(this); }
    observe(el) { this.targets.add(el); this.cb([{ target: el, isIntersecting: true }]); }
    unobserve(el) { this.targets.delete(el); }
    disconnect() { this.disconnected = true; this.targets.clear(); }
  };

  const encUrl = "https://firebasestorage.googleapis.com/v0/b/roam/o/pic.png.enc?alt=media";
  const f = makeBoardFixture({
    stub,
    cards: [["c-enc", `![Secret](${encUrl})`], ["c-enc2", `![Secret2](${encUrl.replace("pic.png", "pic2.png")})`]],
    settings: { "image-vectors": false },
    hostOverrides: {
      getFile: async () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }),
    },
  });
  t.after(() => f.restore());

  // 1. Open Gallery with .enc tiles -> creates observers + blob: URLs; suspend() closes Gallery and cleans all up.
  const roBefore = roInstances.length;
  const ioBefore = ioInstances.length;
  const stage = f.view.root.querySelector(".pxd-stage") || f.view.root;
  f.dom.dispatch(stage, "contextmenu", { button: 2, clientX: 500, clientY: 400 });
  const viewsItem = [...f.view.root.querySelectorAll(".pxd-menu__item")].find((r) => r.dataset.id === "views");
  f.dom.dispatch(viewsItem, "pointerover");
  const galleryItem = [...f.view.root.querySelectorAll(".pxd-menu__item")].find((r) => r.dataset.id === "gallery");
  f.click(galleryItem);
  await tick(30);

  const laterBox = f.view.root.querySelector(".pxd-later");
  assert.equal(laterBox.hidden, false, "Gallery open");
  assert.ok(createdUrls.length >= 1, "Gallery created .enc blob: URL");
  const galleryRos = roInstances.slice(roBefore);
  const galleryIos = ioInstances.slice(ioBefore);
  assert.ok(galleryRos.length >= 1, "Gallery created ResizeObserver");
  assert.ok(galleryIos.length >= 1, "Gallery created IntersectionObserver");

  f.view.suspend();
  await tick(10);

  assert.equal(laterBox.hidden, true, "suspend() closed Gallery");
  for (const u of createdUrls) assert.ok(revokedUrls.includes(u), `Gallery blob: URL ${u} revoked on suspend()`);
  for (const io of galleryIos) assert.equal(io.disconnected, true, "Gallery IntersectionObserver disconnected on suspend()");
  for (const ro of galleryRos) assert.equal(ro.disconnected, true, "Gallery ResizeObserver disconnected on suspend()");
  const docEsc = stub.dispatch(stub.document, "keydown", { key: "Escape" });
  assert.equal(docEsc.defaultPrevented, false, "Escape not swallowed after Gallery closed by suspend()");

  // 2. Resume, open Quick Look on .enc picture -> creates blob: URL & captures window keys; suspend() closes Quick Look and releases all.
  f.view.resume();
  const cardEl = f.view.root.querySelector('[data-uid="c-enc"]');
  cardEl._rect = { left: 40, top: 40, width: 240, height: 180, right: 280, bottom: 220, x: 40, y: 40 };
  f.dom.dispatch(cardEl, "pointerdown", { button: 0, pointerId: 1, clientX: 60, clientY: 60 });
  f.dom.dispatch(f.dom.document, "pointerup", { button: 0, pointerId: 1, clientX: 60, clientY: 60 });
  f.dom.flushFrames();
  f.dom.document.activeElement = f.view.root;
  f.dom.dispatch(f.view.root, "keydown", { key: "q", code: "KeyQ" });
  await tick(30);

  assert.ok(f.view.root.querySelector(".pxd-quicklook"), "Quick Look open");
  const qlCreatedCount = createdUrls.length;
  assert.ok(qlCreatedCount >= 2, "Quick Look created .enc blob: URL");
  const keyWhileOpen = stub.dispatch(stub.window, "keydown", { key: "ArrowRight" });
  assert.equal(keyWhileOpen.defaultPrevented, true, "Quick Look captures ArrowRight while open");

  f.view.suspend();
  await tick(10);

  assert.equal(f.view.root.querySelector(".pxd-quicklook"), null, "suspend() closed Quick Look");
  for (const u of createdUrls) assert.ok(revokedUrls.includes(u), `Quick Look blob: URL ${u} revoked on suspend()`);
  for (const key of ["ArrowLeft", "ArrowRight", "+", "=", "-", "_", "0", "Escape"]) {
    const evWin = stub.dispatch(stub.window, "keydown", { key });
    const evDoc = stub.dispatch(stub.document, "keydown", { key });
    assert.equal(evWin.defaultPrevented, false, `window ${key} not swallowed after suspend()`);
    assert.equal(evDoc.defaultPrevented, false, `document ${key} not swallowed after suspend()`);
  }
});

test("WO-16b S3 (MF5a): priority More like this on unread source reads source first without dropping previously queued imgList", async (t) => {
  const idb = fakeIDB();
  const urlA = "https://wo16b-s3.test/a.png";
  const urlB = "https://wo16b-s3.test/b.png";
  const urlC = "https://wo16b-s3.test/c.png";
  const urlSrc = "https://wo16b-s3.test/src.png";
  const readOrder = [];
  let gateOpen = false;
  let releaseGate = null;
  const gate = new Promise((r) => { releaseGate = () => { gateOpen = true; r(); }; });

  const fetchSpy = async (url) => {
    readOrder.push(url);
    if (!gateOpen && url !== urlSrc) {
      await gate;
    }
    return {
      ok: true,
      status: 200,
      headers: { get: () => "image/png" },
      blob: async () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }),
    };
  };
  const prevFetch = globalThis.fetch;
  const prevBitmap = globalThis.createImageBitmap;
  globalThis.fetch = fetchSpy;
  globalThis.createImageBitmap = async () => ({ width: 200, height: 150, close() {} });
  t.after(() => { globalThis.fetch = prevFetch; globalThis.createImageBitmap = prevBitmap; });

  const allBlocks = [
    { uid: "u-a", url: urlA, string: `![Alpha](${urlA})`, name: "Alpha", pageTitle: "P", edited: 4000, count: 1 },
    { uid: "u-b", url: urlB, string: `![Beta](${urlB})`, name: "Beta", pageTitle: "P", edited: 3000, count: 1 },
    { uid: "u-c", url: urlC, string: `![Gamma](${urlC})`, name: "Gamma", pageTitle: "P", edited: 2000, count: 1 },
    { uid: "u-src", url: urlSrc, string: `![Source](${urlSrc})`, name: "Source", pageTitle: "P", edited: 1000, count: 1 },
  ];

  const f = makeBoardFixture({
    idb,
    fetchImpl: fetchSpy,
    cards: [["c-src", `![Source](${urlSrc})`]],
    settings: { "image-vectors": false },
    hostOverrides: {
      listImageBlocks: (_limit, opts) => (opts?.tag ? [allBlocks[3]] : allBlocks),
    },
  });
  t.after(() => f.restore());
  const origCreate = f.dom.document.createElement.bind(f.dom.document);
  f.dom.document.createElement = (tag) => {
    const el = origCreate(tag);
    if (tag === "canvas") {
      el.getContext = () => ({
        drawImage() {},
        fillRect() {},
        getImageData: (_x, _y, w, h) => {
          const data = new Uint8ClampedArray(w * h * 4);
          for (let i = 0; i < data.length; i += 4) data.set([200, 40, 40, 255], i);
          return { data, width: w, height: h };
        },
      });
    }
    return el;
  };

  // 1. Open Search with no tag filter so full imgList (a, b, c, src) is enqueued.
  f.openSearch();
  f.selectImageTypeOnly();
  f.typeQuery("alpha");
  await tick(FILTER_DEBOUNCE_MS + TYPING_PAUSE_MS + 100);
  await f.pumpIdle(4, 15);
  // First image is paused at gate; b, c, src are still waiting in queue.
  assert.ok(readOrder.length >= 1, "background queue started");

  // 2. Apply #focus tag filter (so preparedImg only has u-src) and trigger More like this on unread c-src.
  const tagInput = f.view.root.querySelector(".pxd-panel__tag");
  assert.ok(tagInput, "tag filter input exists");
  tagInput.value = "focus";
  f.dom.dispatch(tagInput, "input");

  const srcEl = f.view.root.querySelector('[data-uid="c-src"]');
  srcEl._rect = { left: 40, top: 40, width: 240, height: 180, right: 280, bottom: 220, x: 40, y: 40 };
  f.dom.dispatch(srcEl, "contextmenu", { button: 2, clientX: 60, clientY: 60 });
  const likeItem = [...f.view.root.querySelectorAll(".pxd-menu__item")].find((r) => r.dataset.id === "more-like-this");
  assert.ok(likeItem, "card menu offers More like this");
  f.click(likeItem);
  await tick(30);

  // Release gate so queued images can complete.
  releaseGate();
  await f.pumpIdle(30, 15);
  await tick(120);

  // Source was read ahead of the remaining backlog, AND every earlier picture (a, b, c) was still read!
  const imgDb = idb.dbs.get(IMAGE_DB);
  const recs = imgDb?.stores?.get(STORE_IMAGE_INDEX);
  assert.ok(recs?.get(urlSrc)?.palette?.length > 0, "priority source was indexed");
  assert.ok(recs?.get(urlA)?.palette?.length > 0, "previously queued urlA was still indexed");
  assert.ok(recs?.get(urlB)?.palette?.length > 0, "previously queued urlB was still indexed");
  assert.ok(recs?.get(urlC)?.palette?.length > 0, "previously queued urlC was still indexed");
});

test("WO-16b S3 (MF5b): aborted searchImageCards after async load awaits returns empty and touches neither queue", async (t) => {
  const idb = fakeIDB();
  let releaseOpen = null;
  let delayedOnce = false;
  const delayedIdb = {
    dbs: idb.dbs,
    open(name, version) {
      if (!delayedOnce && name === IMAGE_DB) {
        delayedOnce = true;
        const req = {};
        new Promise((r) => { releaseOpen = r; }).then(() => {
          let db = idb.dbs.get(name);
          if (!db) { db = makeDb(); idb.dbs.set(name, db); }
          req.result = db;
          if (version > db.version) { db.version = version; req.onupgradeneeded?.(); }
          req.onsuccess?.();
        });
        return req;
      }
      return idb.open(name, version);
    },
  };

  const fetchedUrls = [];
  const fetchSpy = async (url) => {
    fetchedUrls.push(url);
    return {
      ok: true,
      status: 200,
      headers: { get: () => "image/png" },
      blob: async () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }),
    };
  };
  const prevFetch = globalThis.fetch;
  const prevBitmap = globalThis.createImageBitmap;
  globalThis.fetch = fetchSpy;
  globalThis.createImageBitmap = async () => ({ width: 200, height: 150, close() {} });
  t.after(() => { globalThis.fetch = prevFetch; globalThis.createImageBitmap = prevBitmap; });

  const url1 = "https://wo16b-s3-abort.test/one.png";
  const f = makeBoardFixture({
    idb: delayedIdb,
    fetchImpl: fetchSpy,
    settings: { "image-vectors": false },
    hostOverrides: {
      listImageBlocks: () => [{ uid: "u-1", url: url1, string: `![One](${url1})`, name: "One", pageTitle: "P", edited: 2000, count: 1 }],
    },
  });
  t.after(() => f.restore());

  // Open Search and start a query -> pauses at index.load() (delayed IDB open).
  f.openSearch();
  f.selectImageTypeOnly();
  f.typeQuery("one");
  await tick(FILTER_DEBOUNCE_MS + 60);
  assert.ok(releaseOpen, "searchImageCards paused inside index.load()");

  // Close panel (aborts the in-flight search's AbortSignal), then release index.load().
  const closeBtn = f.view.root.querySelector(".pxd-panel__close");
  assert.ok(closeBtn, "panel close button exists");
  f.click(closeBtn);
  releaseOpen();
  await tick(TYPING_PAUSE_MS + 100);
  await f.pumpIdle(6, 15);

  // Because the request was aborted while awaiting index.load(), it must NOT have scheduled/started background enqueue.
  assert.equal(fetchedUrls.length, 0, "aborted search after index.load() did not enqueue background fetches");
});

test("WO-16b S3 (SF6): waitForImageRecords finishes as soon as source vector lands even with image-index-colors off and vecQ backlog", async (t) => {
  t.after(() => { disposeSharedClipEngine(); disposeSharedImageVectorStore(); });
  disposeSharedClipEngine();
  disposeSharedImageVectorStore();

  const idb = fakeIDB();
  const vStore = sharedImageVectorStore({ graph: "TestGraph", indexedDB: idb, modelKey: CLIP_MODEL_INFO.key, dim: CLIP_MODEL_INFO.dim });
  const srcUrl = "https://wo16b-s3-nocolor.test/src.png";
  const matchUrl = "https://wo16b-s3-nocolor.test/match.png";
  const backlog1 = "https://wo16b-s3-nocolor.test/b1.png";
  const backlog2 = "https://wo16b-s3-nocolor.test/b2.png";
  const vecA = normalizeVector(new Float32Array(CLIP_DIM).map((_, i) => (i === 0 ? 1 : 0)));
  const vecB = normalizeVector(new Float32Array(CLIP_DIM).map((_, i) => (i === 1 ? 1 : 0)));
  await vStore.put(matchUrl, vecA);

  let releaseBacklog = null;
  const backlogGate = new Promise((r) => { releaseBacklog = r; });
  let gatedOnce = false;
  const embedOrder = [];
  makeBoardClipHarness({
    onEmbedImage: async (blob) => {
      if (blob?._tag) embedOrder.push(blob._tag);
      if (blob?._tag === "b1" && !gatedOnce) {
        gatedOnce = true;
        await backlogGate;
      }
      if (blob?._tag === "b2") await tick(400);
      return blob?._tag === "src" ? vecA : vecB;
    },
  });

  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url) => ({
    ok: true,
    status: 200,
    headers: { get: () => "image/png" },
    blob: async () => {
      const b = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
      b._tag = url.includes("src") ? "src" : url.includes("b1") ? "b1" : "b2";
      return b;
    },
  });
  t.after(() => { globalThis.fetch = prevFetch; });

  const stub = createDomStub();
  const restoreStub = stub.install();
  t.after(restoreStub);

  const list = [
    { uid: "u-b1", url: backlog1, string: `![B1](${backlog1})`, name: "B1", pageTitle: "P", edited: 4000, count: 1 },
    { uid: "u-b2", url: backlog2, string: `![B2](${backlog2})`, name: "B2", pageTitle: "P", edited: 3000, count: 1 },
    { uid: "u-match", url: matchUrl, string: `![Match](${matchUrl})`, name: "Match", pageTitle: "P", edited: 2000, count: 1 },
    { uid: "u-src", url: srcUrl, string: `![Src](${srcUrl})`, name: "Src", pageTitle: "P", edited: 1000, count: 1 },
  ];

  const f = makeBoardFixture({
    stub,
    idb,
    cards: [["c-src", `![Src](${srcUrl})`]],
    settings: { "image-vectors": true, "image-index-colors": false },
    hostOverrides: { listImageBlocks: () => list },
  });
  t.after(() => f.restore());

  // Enqueue backlog into vecQ with colors OFF (so status().pending === 0, status().vectorPending > 0).
  f.openSearch();
  f.selectImageTypeOnly();
  f.typeQuery("b1");
  await tick(FILTER_DEBOUNCE_MS + TYPING_PAUSE_MS + 100);
  await f.pumpIdle(6, 15);
  assert.equal(gatedOnce, true, "vecQ backlog started before More like this");

  // Trigger More like this on unread c-src while b1 is held.
  const started = Date.now();
  const srcEl = f.view.root.querySelector('[data-uid="c-src"]');
  srcEl._rect = { left: 40, top: 40, width: 240, height: 180, right: 280, bottom: 220, x: 40, y: 40 };
  f.dom.dispatch(srcEl, "contextmenu", { button: 2, clientX: 60, clientY: 60 });
  const likeItem = [...f.view.root.querySelectorAll(".pxd-menu__item")].find((r) => r.dataset.id === "more-like-this");
  assert.ok(likeItem);
  f.click(likeItem);

  // Release backlog gate quickly; src must be prioritised ahead of b2 and finish quickly.
  await tick(20);
  releaseBacklog();
  for (let i = 0; i < 40; i += 1) {
    await f.pumpIdle(1, 15);
    if (f.view.root.querySelectorAll(".pxd-panel__row--image").length > 0) break;
  }
  const elapsed = Date.now() - started;
  const rows = [...f.view.root.querySelectorAll(".pxd-panel__row--image")];
  assert.ok(rows.length >= 1, "Like: painted matching rows with colors off");
  assert.equal(rows[0].dataset.string, "((u-match))", "ranked matchUrl first by vector");
  assert.ok(elapsed < 1500, `waitForImageRecords finished quickly (${elapsed} ms), not stalling 3s`);

  // Backlog images still get vectors in the same session, and src was embedded ahead of b2.
  await f.pumpIdle(30, 20);
  await tick(100);
  assert.ok(embedOrder.indexOf("src") >= 0 && embedOrder.indexOf("b2") >= 0, "both src and b2 embedded");
  assert.ok(embedOrder.indexOf("src") < embedOrder.indexOf("b2"), `src embedded ahead of b2 (${embedOrder.join(",")})`);
  assert.ok(vStore.rowIndex(backlog1) >= 0, "backlog1 still received vector");
  assert.ok(vStore.rowIndex(backlog2) >= 0, "backlog2 still received vector");
});

test("WO-16b S5: attachFigureThumbs uses peekImage with no usage writes, caches up to 80 crops (including misses), and empties on panel close", async (t) => {
  const idb = fakeIDB();
  const sha = "sha-wo16b-s5";
  const pdfUrl = "https://wo16b-s5.test/atlas.pdf";
  const order = [];
  const blocks = {};
  const imageReads = new Map();
  let metaWrites = 0;
  const searchedTexts = [];

  // Build 95 figures: 0..39 ("batcha"), 40..79 ("batchb"), 80..94 ("batchc", with 80..82 also "chart"; fig-81 has no crop).
  const parseStore = createParseStore({ indexedDB: idb, now: () => 100 });
  for (let i = 0; i < 95; i += 1) {
    const id = `fig-${i}`;
    const tag = i < 40 ? "batcha" : i < 80 ? "batchb" : (i <= 82 ? "batchc chart" : "batchc");
    order.push(id);
    blocks[id] = { id, type: "figure", page: 1, caption: `${tag} item ${i}`, text: `${tag} item ${i}` };
    if (i !== 81) {
      await parseStore.putImage(imageKey(sha, id), `data:image/png;base64,AAA${i}`);
    }
  }
  await parseStore.putParse({
    schema: "pxd-parse/1",
    rev: PARSE_REV,
    sha256: sha,
    engine: "builtin",
    options: { ocr: "auto", formula: false },
    order,
    blocks,
    pageCount: 1,
  });
  await parseStore.indexUrl(pdfUrl, { sha256: sha, pageCount: 1 });

  // Instrument DIAGRAM_DB transactions to count STORE_PARSE_IMAGES reads and STORE_PARSE_INDEX writes.
  const diagramDb = idb.dbs.get(DIAGRAM_DB);
  const origTx = diagramDb.transaction.bind(diagramDb);
  diagramDb.transaction = (name, mode) => {
    const tx = origTx(name, mode);
    const origOs = tx.objectStore.bind(tx);
    tx.objectStore = () => {
      const os = origOs();
      if (name === STORE_PARSE_IMAGES) {
        const origGet = os.get.bind(os);
        os.get = (k) => {
          imageReads.set(k, (imageReads.get(k) || 0) + 1);
          return origGet(k);
        };
      }
      if (name === STORE_PARSE_INDEX) {
        const origPut = os.put.bind(os);
        os.put = (v, k) => {
          if (k === "__meta__") metaWrites += 1;
          return origPut(v, k);
        };
      }
      return os;
    };
    return tx;
  };

  const f = makeBoardFixture({
    idb,
    settings: { "image-vectors": false, "image-index-colors": false },
    hostOverrides: {
      listPdfBlocks: () => [{ uid: "pdf-u1", url: pdfUrl, string: `{{[[pdf]]:${pdfUrl}}}`, title: "Atlas", pageTitle: "P", edited: 1000 }],
      librarySearch: (filter) => { searchedTexts.push(String(filter?.text || "")); return { rows: [], queries: [] }; },
    },
  });
  t.after(() => f.restore());

  f.openSearch();
  const hideAll = f.view.root.querySelector(".pxd-panel__type-none");
  if (hideAll) f.click(hideAll);
  const figBox = [...f.view.root.querySelectorAll(".pxd-panel__type-box")].find((b) => b.dataset.type === "figure");
  assert.ok(figBox, "Figure checkbox exists");
  figBox.checked = true;
  f.dom.dispatch(figBox, "change");
  await tick(40);
  imageReads.clear();
  metaWrites = 0;

  // 1. Type three letters matching the same 3 figures (fig-80, fig-81 [missing crop], fig-82).
  // Each figure must be read from the store ONCE across all three searches, with ZERO __meta__ writes.
  // R8 LA-f9: each key comes after a pause (QUIET_MAX_MS + 60), so no typing rhythm is learned and every key is searched.
  searchedTexts.length = 0;
  for (const q of ["ch", "cha", "char"]) {
    f.typeQuery(q);
    await tick(QUIET_MAX_MS + 60);
  }
  assert.deepEqual([...new Set(searchedTexts)], ["ch", "cha", "char"], "three searches, one per key");
  const k80 = imageKey(sha, "fig-80");
  const k81 = imageKey(sha, "fig-81");
  const k82 = imageKey(sha, "fig-82");
  assert.equal(imageReads.get(k80), 1, "fig-80 read once across three keystrokes");
  assert.equal(imageReads.get(k81), 1, "missing crop fig-81 remembered and read only once");
  assert.equal(imageReads.get(k82), 1, "fig-82 read once across three keystrokes");
  assert.equal(metaWrites, 0, "no usage record (__meta__) writes from figure search path");

  // 2. Closing the panel empties the figure thumb cache.
  const closeBtn = f.view.root.querySelector(".pxd-panel__close");
  f.click(closeBtn);
  f.openSearch();
  imageReads.clear();
  f.typeQuery("char");
  await tick(FILTER_DEBOUNCE_MS + 60);
  assert.equal(imageReads.get(k80), 1, "fig-80 re-read after panel close emptied cache");
  assert.equal(metaWrites, 0, "zero usage record writes after reopen");

  // 3. Cap at 80 entries, oldest dropped first: start fresh, load 0..39 (40), 40..79 (80), then 80..94 (evicts 0..14).
  f.click(closeBtn);
  f.openSearch();
  imageReads.clear();
  f.typeQuery("batcha");
  await tick(FILTER_DEBOUNCE_MS + 60);
  assert.equal(imageReads.get(imageKey(sha, "fig-0")), 1, "fig-0 read once");
  assert.equal(imageReads.get(imageKey(sha, "fig-39")), 1, "fig-39 read once");

  f.typeQuery("batchb");
  await tick(FILTER_DEBOUNCE_MS + 60);
  f.typeQuery("batchc");
  await tick(FILTER_DEBOUNCE_MS + 60);

  imageReads.clear();
  f.typeQuery("batcha");
  await tick(FILTER_DEBOUNCE_MS + 60);
  assert.equal(imageReads.get(imageKey(sha, "fig-0")), 1, "oldest entry fig-0 was evicted past 80 cap");
  assert.equal(imageReads.get(imageKey(sha, "fig-14")), 1, "15th oldest entry fig-14 was evicted past 80 cap");
  assert.equal(imageReads.get(imageKey(sha, "fig-15")) || 0, 0, "fig-15 remained cached within 80 cap");
  assert.equal(imageReads.get(imageKey(sha, "fig-39")) || 0, 0, "fig-39 remained cached within 80 cap");
  assert.equal(metaWrites, 0, "still zero usage record writes after cap churn");
});
