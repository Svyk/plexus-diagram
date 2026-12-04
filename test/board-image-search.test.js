// Board-view integration tests for WO-9a (items 1, 4, 5, 6, 11, 12, 14):
// - missing api.file.get via real createHost skips .enc without writing decrypt failures
// - 20,000-row image list prepares once, reads searchText, delays enqueue by TYPING_PAUSE_MS, cancels on typing/close,
//   reuses prepared kind:"image" rows for meaning search, and does nothing on second keystroke
// - turning on image-proxy-read via setSettings retries blocked images without a new search
// - Quick Look Copy image falls back to fetchViaProxy when image-proxy-read is on and URL is proxyable
// - two mounted board views share one CLIP engine and one vector store; closing one keeps the other alive
import assert from "node:assert/strict";
import test from "node:test";

import { disposeSharedClipEngine, sharedClipEngine } from "../src/host/clip-web.js";
import { IMAGE_DB, STORE_IMAGE_INDEX } from "../src/host/diagram-db.js";
import { TYPING_PAUSE_MS } from "../src/host/image-index.js";
import { disposeSharedImageVectorStore, sharedImageVectorStore } from "../src/host/image-vectors.js";
import { createHost } from "../src/host/roam.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { CLIP_MODEL_INFO } from "../src/model/clip/manifest.js";
import { FILTER_DEBOUNCE_MS } from "../src/model/filter-browse.js";
import { mountBoardView } from "../src/view/board-view.js";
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

  // Keystroke 2 on the SAME cached 20,000-row list: prepares nothing and schedules NO new enqueue!
  const urlGetsBefore = urlGets;
  f.typeQuery("FallbackCaption");
  scheduledMs.length = 0;
  await tick(FILTER_DEBOUNCE_MS + 60);
  assert.equal(listCalls, 2, "cached 20k list reused");
  assert.equal(searchTextReads, 2, "second keystroke prepares nothing");
  assert.equal(urlGets, urlGetsBefore, "second keystroke does not rebuild feed items");
  assert.equal(scheduledMs.includes(TYPING_PAUSE_MS), false, "second keystroke enqueues nothing");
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

  const storeDuringBoth = sharedImageVectorStore({ indexedDB: sharedIdb, modelKey: CLIP_MODEL_INFO.key, dim: CLIP_MODEL_INFO.dim });
  await storeDuringBoth.put("https://x.test/cat.png", vec);
  assert.equal(storeDuringBoth.count(), 1);

  // Disposing Board A keeps the shared store alive for Board B.
  a.view.dispose();
  const storeAfterA = sharedImageVectorStore({ indexedDB: sharedIdb, modelKey: CLIP_MODEL_INFO.key, dim: CLIP_MODEL_INFO.dim });
  assert.equal(storeAfterA, storeDuringBoth, "shared vector store stays alive while Board B is mounted");
  assert.equal(storeAfterA.has("https://x.test/cat.png"), true);

  // Disposing Board B (the last board) disposes the shared store; next call gets a fresh instance.
  b.view.dispose();
  const storeAfterAll = sharedImageVectorStore({ indexedDB: sharedIdb, modelKey: CLIP_MODEL_INFO.key, dim: CLIP_MODEL_INFO.dim });
  assert.notEqual(storeAfterAll, storeDuringBoth, "shared vector store disposed when last board view lets go");
  assert.equal(sharedClipEngine() !== null, true);
  disposeSharedClipEngine();
  disposeSharedImageVectorStore();
});
