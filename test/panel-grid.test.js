import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createEncThumbCache } from "../src/host/enc-thumbs.js";
import { PARSE_MIME } from "../src/model/drop.js";
import {
  GRID_CLASS,
  GRID_STORAGE_KEY,
  SQUARE_CLASS,
  SMALL_CLASS,
  BROKEN_CLASS,
  columnWidth,
  gridColumns,
  tileRatio,
  tileSpan,
  tileTitle,
} from "../src/view/panel-grid.js";
import { CARD_MIME, createPanel } from "../src/view/panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const timers = { later: () => () => {}, frame: () => () => {} };

function makeFakeEncThumbs() {
  return createEncThumbCache({
    createBitmap: async () => ({ width: 320, height: 160, close() {} }),
    createCanvas: (w, h) => ({
      width: w,
      height: h,
      getContext: () => ({ drawImage() {} }),
      convertToBlob: async ({ type }) => new Blob([new Uint8Array(24)], { type: type || "image/webp" }),
    }),
  });
}

function makeFakeIO() {
  const instances = [];
  class FakeIntersectionObserver {
    constructor(cb, options = {}) {
      this.cb = cb;
      this.options = options;
      this.observed = new Set();
      this.disconnected = false;
      instances.push(this);
    }
    observe(target) {
      if (!this.disconnected) this.observed.add(target);
    }
    unobserve(target) {
      this.observed.delete(target);
    }
    disconnect() {
      this.disconnected = true;
      this.observed.clear();
    }
    trigger(entries) {
      if (!this.disconnected) this.cb(entries, this);
    }
  }
  return { FakeIntersectionObserver, instances };
}

function setup({
  types = ["image", "figure"],
  on = {},
  host = {},
  encThumbs = makeFakeEncThumbs(),
  storageInit = null,
  throwingStorage = false,
  io = null,
  resultsWidth = 324,
} = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  if (storageInit != null) {
    for (const [k, v] of Object.entries(storageInit)) stub.localStorage.setItem(k, v);
  }
  if (throwingStorage) {
    const boom = () => { throw new Error("SecurityError: storage blocked"); };
    stub.localStorage.getItem = boom;
    stub.localStorage.setItem = boom;
  }
  if (io) stub.window.IntersectionObserver = io;
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const panel = createPanel({
    doc: stub.document,
    root,
    host,
    timers,
    encThumbs,
    on: { loadTypes: () => types, ...on },
  });
  const results = root.querySelector(".pxd-panel__list");
  if (resultsWidth != null) {
    results._rect = { left: 0, top: 0, width: resultsWidth, height: 400, right: resultsWidth, bottom: 400, x: 0, y: 0 };
  }
  return { stub, restore, root, panel, results };
}

const q = (root, sel) => root.querySelector(sel);

const search = async (f, text) => {
  const input = q(f.root, ".pxd-panel__input");
  input.value = text;
  f.stub.dispatch(input, "keydown", { key: "Enter" });
  await tick(5);
};

const IMG_WIDE = {
  key: "img:wide",
  uid: "u1",
  url: "https://x.test/wide.png",
  string: "![Wide plot](https://x.test/wide.png)",
  name: "Wide plot",
  pageTitle: "Experiments",
  snippet: "Throughput rose after caching",
  w: 1248,
  h: 768,
  palette: ["#e02020", "#ffffff"],
};

const IMG_TALL = {
  key: "img:tall",
  uid: "u2",
  url: "https://x.test/tall.png",
  string: "![Tall](https://x.test/tall.png)",
  name: "Tall",
  pageTitle: "Notes",
  w: 100,
  h: 1000,
  palette: ["#2060e0"],
};

const IMG_UNSIZED = {
  key: "img:unsized",
  uid: "u3",
  url: "https://x.test/unsized.png",
  string: "![Unsized](https://x.test/unsized.png)",
  name: "Unsized",
  pageTitle: "Scratch",
  palette: ["#20a040"],
};

const PNG_DATA_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const FIG_WITH_THUMB = {
  key: "fig:1",
  kind: "figure",
  page: 4,
  text: "Figure 4 latency curve",
  docTitle: "Systems Paper",
  blockId: "f4",
  sha256: "abc123",
  engine: "builtin",
  thumb: PNG_DATA_URL,
  w: 800,
  h: 400,
  palette: ["#2060e0"],
};

const FIG_NO_THUMB = {
  key: "fig:2",
  kind: "figure",
  page: 5,
  text: "Figure 5 no thumb",
  docTitle: "Systems Paper",
  blockId: "f5",
  sha256: "abc123",
  engine: "builtin",
  palette: ["#2060e0"],
};

test("gridColumns returns 2 below 480, 3 from 480, and 4 from 680", () => {
  assert.equal(gridColumns(0), 2);
  assert.equal(gridColumns(324), 2);
  assert.equal(gridColumns(479), 2);
  assert.equal(gridColumns(479.9), 2);
  assert.equal(gridColumns(480), 3);
  assert.equal(gridColumns(560), 3);
  assert.equal(gridColumns(679), 3);
  assert.equal(gridColumns(679.9), 3);
  assert.equal(gridColumns(680), 4);
  assert.equal(gridColumns(960), 4);
});

test("tileSpan computes spans for 1248x768, 100x1000 (clamped 2.5), 2000x200 (clamped 0.5), and unknown (square)", () => {
  const colW = columnWidth(406, 2); // (406 - 6) / 2 = 200
  assert.equal(colW, 200);

  // 1248 x 768 -> ratio 0.61538..., height = 123.08, (123.08 + 6) / 10 = 12.91 -> 13
  assert.equal(tileSpan(colW, { w: 1248, h: 768 }), 13);

  // 100 x 1000 -> ratio 10 clamped to 2.5 -> height = 500, (500 + 6) / 10 = 50.6 -> 51
  assert.equal(tileRatio({ w: 100, h: 1000 }), 2.5);
  assert.equal(tileSpan(colW, { w: 100, h: 1000 }), 51);
  assert.equal(tileSpan(colW, { w: 100, h: 1000 }), tileSpan(colW, { w: 100, h: 250 }));

  // 2000 x 200 -> ratio 0.1 clamped to 0.5 -> height = 100, (100 + 6) / 10 = 10.6 -> 11
  assert.equal(tileRatio({ w: 2000, h: 200 }), 0.5);
  assert.equal(tileSpan(colW, { w: 2000, h: 200 }), 11);
  assert.equal(tileSpan(colW, { w: 2000, h: 200 }), tileSpan(colW, { w: 200, h: 100 }));

  // Unknown size -> square (ratio 1) -> height = 200, (200 + 6) / 10 = 20.6 -> 21
  assert.equal(tileRatio(null), 1);
  assert.equal(tileSpan(colW, null), 21);
  assert.equal(tileSpan(colW, { w: 0, h: 500 }), 21);
  assert.equal(tileSpan(colW, null), tileSpan(colW, { w: 400, h: 400 }));
});

test("tileTitle formats name, optional page line, and optional second-line snippet", () => {
  assert.equal(tileTitle({ name: "Plot" }), "Plot");
  assert.equal(tileTitle({ name: "Plot", page: "in Notes" }), "Plot · in Notes");
  assert.equal(tileTitle({ name: "Plot", page: "Notes" }), "Plot · in Notes");
  assert.equal(
    tileTitle({ name: "Plot", page: "in Notes", snippet: "line one\n  line two" }),
    "Plot · in Notes\nline one line two",
  );
});

test("grid class applies for picture-only results (default or stored '1'), stays off for mixed lists, stored '0', figures without thumb, and clearResults", async (t) => {
  // 1. Absent storage -> default grid on picture-only results (graph images + PDF figure with thumb)
  const f = setup({
    types: ["image", "figure"],
    on: {
      searchImages: async () => ({ images: [IMG_WIDE, IMG_TALL, IMG_UNSIZED], figures: [FIG_WITH_THUMB] }),
      searchParts: async () => [],
    },
  });
  t.after(f.restore);
  await search(f, "plot");

  assert.equal(f.results.classList.contains(GRID_CLASS), true);
  assert.equal(f.results.style["--pxd-grid-cols"], "2");
  const rows = f.results.querySelectorAll(".pxd-panel__row");
  assert.equal(rows.length, 4);
  for (const r of rows) {
    assert.equal(r.parentElement, f.results, "rows stay direct children of results");
    assert.equal(r.classList.contains("pxd-panel__row--image"), true);
    assert.match(String(r.style.gridRowEnd), /^span \d+$/);
    const img = r.querySelector(".pxd-panel__thumb");
    assert.equal(img.getAttribute("width"), null, "width=40 removed in grid mode");
    assert.equal(img.getAttribute("height"), null, "height=40 removed in grid mode");
    assert.equal(img.getAttribute("loading"), "lazy");
    assert.equal(img.getAttribute("decoding"), "async");
  }
  assert.equal(rows[0].classList.contains(SQUARE_CLASS), false);
  assert.equal(rows[2].classList.contains(SQUARE_CLASS), true, "unsized tile is square");
  assert.equal(rows[0].getAttribute("title"), "Wide plot · in Experiments\nThroughput rose after caching");
  assert.equal(rows[3].getAttribute("title"), "Figure p. 4 · in Systems Paper\nFigure 4 latency curve");

  // Clearing results (empty search) turns off grid class and hides toggle
  await search(f, "");
  assert.equal(f.results.classList.contains(GRID_CLASS), false);
  assert.equal(q(f.root, ".pxd-panel__grid-btn").style.display, "none");

  // 2. Stored "1" keeps grid on
  const g1 = setup({
    types: ["image"],
    storageInit: { [GRID_STORAGE_KEY]: "1" },
    on: { searchImages: async () => ({ images: [IMG_WIDE], figures: [] }) },
  });
  t.after(g1.restore);
  await search(g1, "wide");
  assert.equal(g1.results.classList.contains(GRID_CLASS), true);

  // 3. Stored "0" keeps grid off, keeps 40x40 attributes, and shows toggle as grid-view
  const g0 = setup({
    types: ["image"],
    storageInit: { [GRID_STORAGE_KEY]: "0" },
    on: { searchImages: async () => ({ images: [IMG_WIDE], figures: [] }) },
  });
  t.after(g0.restore);
  await search(g0, "wide");
  assert.equal(g0.results.classList.contains(GRID_CLASS), false);
  assert.equal(q(g0.root, ".pxd-panel__thumb").getAttribute("width"), "40");
  assert.equal(q(g0.root, ".pxd-panel__thumb").getAttribute("height"), "40");
  const btn0 = q(g0.root, ".pxd-panel__grid-btn");
  assert.notEqual(btn0.style.display, "none");
  assert.equal(btn0.getAttribute("aria-label"), "Show as grid");
  assert.match(btn0.querySelector(".bp3-icon").className, /bp3-icon-grid-view/);

  // 4. Mixed list (page row + image row) stays list and hides toggle
  const mixed = setup({
    types: ["page", "image"],
    on: { searchImages: async () => ({ images: [IMG_WIDE], figures: [] }) },
    host: {
      librarySearch: () => ({
        rows: [{ string: "[[Notes]]", text: "Notes", kind: "page", label: "page" }],
        queries: [],
      }),
    },
  });
  t.after(mixed.restore);
  await search(mixed, "notes");
  assert.equal(mixed.results.classList.contains(GRID_CLASS), false);
  assert.equal(q(mixed.root, ".pxd-panel__grid-btn").style.display, "none");

  // 5. Figure without a thumbnail stays in grid mode as a name tile, and keeps the list fallback in list mode
  const noThumb = setup({
    types: ["image", "figure"],
    on: { searchImages: async () => ({ images: [IMG_WIDE], figures: [FIG_NO_THUMB] }) },
  });
  t.after(noThumb.restore);
  await search(noThumb, "fig");
  assert.equal(noThumb.results.classList.contains(GRID_CLASS), true);
  assert.notEqual(q(noThumb.root, ".pxd-panel__grid-btn").style.display, "none");
  const figRow = [...noThumb.results.querySelectorAll(".pxd-panel__row--part")][0];
  assert.ok(figRow, "figure row renders");
  assert.equal(figRow.classList.contains("pxd-panel__row--image"), true);
  assert.equal(figRow.classList.contains(BROKEN_CLASS), true, "missing-crop figure shows as name tile in grid");
  assert.equal(figRow.getAttribute("data-grid-name"), "Figure p. 5");
  assert.equal(figRow.querySelector(".pxd-panel__thumb"), null, "missing-crop figure has no <img>");
  // Flip to list mode: broken tile marker clears and list fallback remains
  noThumb.stub.dispatch(q(noThumb.root, ".pxd-panel__grid-btn"), "click");
  assert.equal(noThumb.results.classList.contains(GRID_CLASS), false);
  assert.equal(figRow.classList.contains(BROKEN_CLASS), false);
  assert.equal(figRow.getAttribute("data-grid-name"), null);
  assert.match(figRow.textContent, /Figure 5 no thumb/);
});

test("toggle sits right of More, hides on mixed list, flips mode and persists; works when localStorage throws", async (t) => {
  const f = setup({
    types: ["image"],
    on: { searchImages: async () => ({ images: [IMG_WIDE, IMG_UNSIZED], figures: [] }) },
  });
  t.after(f.restore);

  const moreBtn = q(f.root, ".pxd-panel__more-btn");
  const gridBtn = q(f.root, ".pxd-panel__grid-btn");
  // R7 L1-b: the picture grid toggle sits in the library tools, right of the Cards | List switch.
  assert.equal(gridBtn.parentElement === q(f.root, ".pxd-panel__libtools"), true, "toggle sits in the library tools");
  assert.equal(gridBtn.previousElementSibling === q(f.root, ".pxd-panel__viewswitch"), true, "toggle is directly right of Cards | List");
  assert.ok(moreBtn);
  assert.equal(gridBtn.textContent, "", "toggle has no text");
  assert.equal(gridBtn.style.display, "none", "hidden before picture results arrive");

  await search(f, "plot");
  assert.notEqual(gridBtn.style.display, "none");
  assert.equal(f.results.classList.contains(GRID_CLASS), true);
  assert.equal(gridBtn.getAttribute("title"), "Show as list");
  assert.equal(gridBtn.getAttribute("aria-label"), "Show as list");
  assert.match(gridBtn.querySelector(".bp3-icon").className, /bp3-icon-list/);

  // Flip to list
  f.stub.dispatch(gridBtn, "click");
  assert.equal(f.results.classList.contains(GRID_CLASS), false);
  assert.equal(f.stub.localStorage.getItem(GRID_STORAGE_KEY), "0");
  assert.equal(gridBtn.getAttribute("title"), "Show as grid");
  assert.equal(gridBtn.getAttribute("aria-label"), "Show as grid");
  assert.match(gridBtn.querySelector(".bp3-icon").className, /bp3-icon-grid-view/);
  assert.equal(q(f.root, ".pxd-panel__thumb").getAttribute("width"), "40");
  assert.equal(q(f.root, ".pxd-panel__thumb").getAttribute("height"), "40");
  assert.equal(q(f.root, ".pxd-panel__row--image").style.gridRowEnd, "");

  // Flip back to grid
  f.stub.dispatch(gridBtn, "click");
  assert.equal(f.results.classList.contains(GRID_CLASS), true);
  assert.equal(f.stub.localStorage.getItem(GRID_STORAGE_KEY), "1");
  assert.equal(q(f.root, ".pxd-panel__thumb").getAttribute("width"), null);

  // Blocked localStorage: panel still paints in grid mode and toggle flips for the session
  const blocked = setup({
    types: ["image"],
    throwingStorage: true,
    on: { searchImages: async () => ({ images: [IMG_WIDE], figures: [] }) },
  });
  t.after(blocked.restore);
  await search(blocked, "plot");
  assert.equal(blocked.results.classList.contains(GRID_CLASS), true);
  const bBtn = q(blocked.root, ".pxd-panel__grid-btn");
  f.stub.dispatch(bBtn, "click");
  assert.equal(blocked.results.classList.contains(GRID_CLASS), false);
  f.stub.dispatch(bBtn, "click");
  assert.equal(blocked.results.classList.contains(GRID_CLASS), true);
});

test("click and dragstart on grid tiles deliver identical addBeside and drag payloads as list rows", async (t) => {
  const added = [];
  const addedParts = [];
  const f = setup({
    types: ["image", "figure"],
    on: {
      addBeside: (...args) => added.push(args),
      addPart: (payload) => addedParts.push(payload),
      searchImages: async () => ({ images: [IMG_WIDE, IMG_UNSIZED], figures: [FIG_WITH_THUMB] }),
    },
  });
  t.after(f.restore);
  await search(f, "plot");
  assert.equal(f.results.classList.contains(GRID_CLASS), true);

  const dragOf = (row) => {
    const data = {};
    f.stub.dispatch(row, "dragstart", {
      dataTransfer: { setData: (k, v) => { data[k] = v; }, effectAllowed: "" },
    });
    return data;
  };

  const rows = f.results.querySelectorAll(".pxd-panel__row");
  // Grid mode clicks & drags
  f.stub.dispatch(rows[0], "click");
  f.stub.dispatch(rows[1], "click");
  f.stub.dispatch(rows[2], "click");
  const gridDrags = rows.map(dragOf);

  // Switch to list mode and compare
  f.stub.dispatch(q(f.root, ".pxd-panel__grid-btn"), "click");
  assert.equal(f.results.classList.contains(GRID_CLASS), false);
  f.stub.dispatch(rows[0], "click");
  f.stub.dispatch(rows[1], "click");
  f.stub.dispatch(rows[2], "click");
  const listDrags = rows.map(dragOf);

  assert.deepEqual(added.slice(0, 2), added.slice(2, 4));
  assert.deepEqual(added[0], ["((u1))", { w: 1248, h: 768 }]);
  assert.deepEqual(added[1], ["((u3))"]);
  assert.deepEqual(addedParts[0], addedParts[1]);
  assert.deepEqual(gridDrags, listDrags);
  assert.equal(JSON.parse(gridDrags[0][CARD_MIME]).w, 1248);
  assert.equal(JSON.parse(gridDrags[2][PARSE_MIME]).kind, "figure");
});

test("meaning tiles keep ≈ mark, on-board tiles keep pxd-panel__row--on, and Like mode uses grid", async (t) => {
  let resolveMeaning = null;
  const meaningPromise = new Promise((resolve) => { resolveMeaning = resolve; });
  const f = setup({
    types: ["image"],
    on: {
      isOnBoard: (s) => s === "((u1))",
      searchImages: async (query) => {
        if (query.like) return { images: [IMG_TALL], figures: [FIG_WITH_THUMB] };
        return { images: [IMG_WIDE], figures: [], meaning: meaningPromise };
      },
    },
  });
  t.after(f.restore);
  f.panel.open("search");
  await search(f, "plot");

  assert.equal(f.results.classList.contains(GRID_CLASS), true);
  const first = q(f.results, ".pxd-panel__row");
  assert.equal(first.classList.contains("pxd-panel__row--on"), true);

  // Meaning row arrives asynchronously: stays in grid mode and keeps ≈
  resolveMeaning([{ ...IMG_TALL, semantic: true }]);
  await tick(5);
  assert.equal(f.results.classList.contains(GRID_CLASS), true);
  const rows = f.results.querySelectorAll(".pxd-panel__row");
  assert.equal(rows.length, 2);
  assert.equal(rows[1].querySelector(".pxd-panel__sem")?.textContent, "≈");
  assert.match(String(rows[1].style.gridRowEnd), /^span \d+$/);

  // Clicking More like this enters Like mode in grid
  f.stub.dispatch(first.querySelector(".pxd-panel__row-like"), "click");
  await tick(5);
  assert.equal(f.results.classList.contains(GRID_CLASS), true);
  assert.equal(f.results.querySelectorAll(".pxd-panel__row--image").length, 2);
});

test("far tiles drop src and near tiles restore src (plain and .enc); observer disconnects on clearResults, list switch, and dispose", async (t) => {
  const { FakeIntersectionObserver, instances } = makeFakeIO();
  const encUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fg%2Fsecret.png.enc?alt=media";
  const created = [];
  const revoked = [];
  let seq = 0;
  const fakeFile = new File([new Uint8Array(64)], "secret.png", { type: "image/png" });
  const getFileCalls = [];

  const f = setup({
    types: ["image"],
    io: FakeIntersectionObserver,
    on: {
      searchImages: async (query) => {
        if (!query.text) return { images: [], figures: [] };
        return {
          images: [
            IMG_WIDE,
            { key: encUrl, url: encUrl, uid: "u-enc", string: `![enc](${encUrl})`, name: "Secret", pageTitle: "Vault", w: 640, h: 480 },
          ],
          figures: [],
        };
      },
    },
    host: {
      graphEncrypted: () => true,
      getFile: async (url) => { getFileCalls.push(url); return fakeFile; },
    },
  });
  t.after(f.restore);
  f.stub.window.URL = {
    createObjectURL: () => { const u = `blob:test-${seq += 1}`; created.push(u); return u; },
    revokeObjectURL: (u) => { revoked.push(u); },
  };

  await search(f, "vault");
  await tick(15);

  assert.equal(f.results.classList.contains(GRID_CLASS), true);
  assert.equal(instances.length, 1);
  const obs = instances[0];
  assert.equal(obs.options.root, f.results);
  assert.equal(obs.options.rootMargin, "200% 0px 200% 0px");

  const [plainRow, encRow] = f.results.querySelectorAll(".pxd-panel__row--image");
  const plainImg = plainRow.querySelector(".pxd-panel__thumb");
  const encImg = encRow.querySelector(".pxd-panel__thumb");
  const plainSpan = plainRow.style.gridRowEnd;
  const encSpan = encRow.style.gridRowEnd;

  assert.equal(plainImg.getAttribute("src"), IMG_WIDE.url);
  assert.equal(encImg.getAttribute("src"), "blob:test-1");
  assert.equal(getFileCalls.length, 1);

  // Report both tiles FAR
  obs.trigger([
    { target: plainRow, isIntersecting: false },
    { target: encRow, isIntersecting: false },
  ]);
  assert.equal(plainImg.getAttribute("src"), null, "far plain tile drops src");
  assert.equal(encImg.getAttribute("src"), null, "far .enc tile drops src");
  assert.deepEqual(revoked, ["blob:test-1"], "far .enc tile revokes its blob URL");
  assert.equal(plainRow.style.gridRowEnd, plainSpan, "tile keeps its size while empty");
  assert.equal(encRow.style.gridRowEnd, encSpan, "enc tile keeps its size while empty");

  // Report both tiles NEAR again
  obs.trigger([
    { target: plainRow, isIntersecting: true },
    { target: encRow, isIntersecting: true },
  ]);
  assert.equal(plainImg.getAttribute("src"), IMG_WIDE.url, "near plain tile restores src");
  assert.equal(encImg.getAttribute("src"), "blob:test-2", "near .enc tile restores via loadEncryptedThumb");
  assert.equal(getFileCalls.length, 1, "restored from in-memory encThumbs cache without re-decrypting");

  // Switching to list disconnects observer and restores any far tiles
  obs.trigger([{ target: plainRow, isIntersecting: false }]);
  assert.equal(plainImg.getAttribute("src"), null);
  f.stub.dispatch(q(f.root, ".pxd-panel__grid-btn"), "click");
  assert.equal(obs.disconnected, true, "observer disconnects when returning to list");
  assert.equal(plainImg.getAttribute("src"), IMG_WIDE.url, "dropped tile restored on switch to list");

  // Switch back to grid -> new observer -> clearResults disconnects it
  f.stub.dispatch(q(f.root, ".pxd-panel__grid-btn"), "click");
  assert.equal(instances.length, 2);
  const obs2 = instances[1];
  assert.equal(obs2.disconnected, false);
  await search(f, "");
  assert.equal(obs2.disconnected, true, "observer disconnects on clearResults");

  // Search again and dispose panel -> observer disconnects and blob URL is revoked
  await search(f, "vault");
  await tick(10);
  const obs3 = instances[2];
  assert.equal(obs3.disconnected, false);
  f.panel.dispose();
  assert.equal(obs3.disconnected, true, "observer disconnects on dispose");
  assert.equal(revoked.length, created.length, "no blob URL outlives its row");
});

test("panel resize recomputes column count and spans; painting 40 tiles reads results width once", async (t) => {
  const forty = Array.from({ length: 40 }, (_, i) => ({
    key: `img:${i}`,
    uid: `u${i}`,
    url: `https://x.test/${i}.png`,
    string: `![pic ${i}](https://x.test/${i}.png)`,
    name: `pic ${i}`,
    pageTitle: "Gallery",
    w: 800,
    h: 1200 - (i % 5) * 150,
  }));
  const f = setup({
    types: ["image"],
    resultsWidth: 324,
    on: { searchImages: async () => ({ images: forty, figures: [] }) },
  });
  t.after(f.restore);

  let widthReads = 0;
  let currentWidth = 324;
  f.results.getBoundingClientRect = () => {
    widthReads += 1;
    return { left: 0, top: 0, width: currentWidth, height: 500, right: currentWidth, bottom: 500, x: 0, y: 0 };
  };

  await search(f, "pic");
  assert.equal(f.results.classList.contains(GRID_CLASS), true);
  assert.equal(f.results.style["--pxd-grid-cols"], "2");
  assert.equal(widthReads, 1, "one width read for 40 tiles, not one per row");

  const firstRow = q(f.results, ".pxd-panel__row--image");
  const spanAt2Cols = firstRow.style.gridRowEnd;

  // Simulate panel resize to >= 480 px (3 columns)
  currentWidth = 600;
  const resizeHandle = q(f.root, ".pxd-panel__resize");
  f.stub.dispatch(resizeHandle, "pointerdown", { button: 0, clientX: 600, pointerId: 1 });
  f.stub.dispatch(resizeHandle, "pointermove", { clientX: 400 });
  f.stub.dispatch(resizeHandle, "pointerup", { clientX: 400 });
  assert.equal(f.results.style["--pxd-grid-cols"], "3");
  assert.notEqual(firstRow.style.gridRowEnd, spanAt2Cols, "tile spans recompute on resize");
  assert.equal(firstRow.style.gridRowEnd, `span ${tileSpan(columnWidth(600, 3), { w: 800, h: 1200 })}`);

  // Simulate wide panel >= 680 px (4 columns)
  currentWidth = 700;
  f.panel.open("search");
  assert.equal(f.results.style["--pxd-grid-cols"], "4");
  assert.equal(firstRow.style.gridRowEnd, `span ${tileSpan(columnWidth(700, 4), { w: 800, h: 1200 })}`);

  // Toggling 40 rows list <-> grid does zero reads leaving grid and one read entering grid
  const readsBefore = widthReads;
  const gridBtn = q(f.root, ".pxd-panel__grid-btn");
  f.stub.dispatch(gridBtn, "click");
  assert.equal(f.results.classList.contains(GRID_CLASS), false);
  assert.equal(widthReads, readsBefore, "leaving grid reads no layout");
  assert.equal(f.results.querySelectorAll(".pxd-panel__row--image").every((r) => r.style.gridRowEnd === ""), true);
  f.stub.dispatch(gridBtn, "click");
  assert.equal(f.results.classList.contains(GRID_CLASS), true);
  assert.equal(widthReads, readsBefore + 1, "re-entering grid with 40 rows reads width once");
  assert.equal(f.results.querySelectorAll(".pxd-panel__row--image").every((r) => /^span \d+$/.test(String(r.style.gridRowEnd))), true);
});

test("grid CSS rules define auto-rows, gaps, hover patches, on-board opacity, and no global overflow", () => {
  const css = readFileSync(new URL("../src/css/panel-search.css", import.meta.url), "utf8");
  assert.match(css, /\.pxd-panel__list\.pxd-panel__list--grid\s*\{[^}]*display:\s*grid/);
  assert.match(css, /grid-auto-rows:\s*minmax\(4px,\s*auto\)/);
  assert.match(css, /gap:\s*6px/);
  assert.match(css, /border-radius:\s*4px/);
  assert.match(css, /object-fit:\s*cover/);
  assert.match(css, /object-fit:\s*contain/);
  assert.match(css, /\.pxd-panel__row--on\s*\{[^}]*opacity:\s*0\.5/);
  assert.match(css, /var\(--pxd-bar-bg,\s*var\(--pxd-card\)\)/);
  assert.doesNotMatch(css, /(?:^|\n)\s*(?:html|body|\*)\s*\{[^}]*overflow/i);
});

const SMALL_PIC = { ...IMG_WIDE, key: "img:small", uid: "us", url: "https://x.test/small.png", string: "![Small](https://x.test/small.png)", name: "Small", w: 100, h: 100 };
const BIG_PIC = { ...IMG_WIDE, key: "img:big", uid: "ub", url: "https://x.test/big.png", string: "![Big](https://x.test/big.png)", name: "Big", w: 512, h: 512 };

test("tileTitle gives the name alone when it equals the page", () => {
  assert.equal(tileTitle({ name: "A", page: "in A" }), "A");
  assert.equal(tileTitle({ name: "a", page: "in  A " }), "a");
  assert.equal(tileTitle({ name: "A", page: "in B" }), "A · in B");
});

test("a picture that fails to load shows its name as a broken tile in grid mode only", async (t) => {
  const f = setup({ types: ["image"], on: { searchImages: async () => ({ images: [SMALL_PIC, BIG_PIC], figures: [] }) } });
  t.after(f.restore);
  await search(f, "pic");
  assert.equal(f.results.classList.contains(GRID_CLASS), true);
  const [r0, r1] = f.results.querySelectorAll(".pxd-panel__row--image");
  const img0 = r0.querySelector(".pxd-panel__thumb");
  f.stub.dispatch(img0, "error");
  assert.equal(r0.classList.contains(BROKEN_CLASS), true);
  assert.equal(r0.getAttribute("data-grid-name"), "Small");
  assert.equal(r1.classList.contains(BROKEN_CLASS), false);
  const img1 = r1.querySelector(".pxd-panel__thumb");
  img1.removeAttribute("src");
  f.stub.dispatch(img1, "error");
  assert.equal(r1.classList.contains(BROKEN_CLASS), false, "an image without src is ignored");
  f.stub.dispatch(q(f.root, ".pxd-panel__grid-btn"), "click");
  assert.equal(f.results.classList.contains(GRID_CLASS), false);
  assert.equal(r0.classList.contains(BROKEN_CLASS), false);
  assert.equal(r0.getAttribute("data-grid-name"), null);
  f.stub.dispatch(img0, "error");
  assert.equal(r0.classList.contains(BROKEN_CLASS), false, "list mode is unchanged");
});

test("a broken tile clears when its picture src is put back", async (t) => {
  const { FakeIntersectionObserver, instances } = makeFakeIO();
  const f = setup({ types: ["image"], io: FakeIntersectionObserver, on: { searchImages: async () => ({ images: [BIG_PIC], figures: [] }) } });
  t.after(f.restore);
  await search(f, "pic");
  const r = q(f.results, ".pxd-panel__row--image");
  f.stub.dispatch(r.querySelector(".pxd-panel__thumb"), "error");
  assert.equal(r.classList.contains(BROKEN_CLASS), true);
  const io = instances[instances.length - 1];
  io.trigger([{ target: r, isIntersecting: false }]);
  io.trigger([{ target: r, isIntersecting: true }]);
  assert.equal(r.classList.contains(BROKEN_CLASS), false);
  assert.equal(r.getAttribute("data-grid-name"), null);
});

test("small pictures get the small class from the column width and recompute on relayout", async (t) => {
  const f = setup({ types: ["image"], resultsWidth: 324, on: { searchImages: async () => ({ images: [SMALL_PIC, BIG_PIC, IMG_UNSIZED], figures: [] }) } });
  t.after(f.restore);
  let currentWidth = 324;
  f.results.getBoundingClientRect = () => ({ left: 0, top: 0, width: currentWidth, height: 500, right: currentWidth, bottom: 500, x: 0, y: 0 });
  f.results._rect = null;
  await search(f, "pic");
  const [small, big, unsized] = f.results.querySelectorAll(".pxd-panel__row--image");
  assert.equal(columnWidth(324, 2), 159);
  assert.equal(small.classList.contains(SMALL_CLASS), true);
  assert.equal(big.classList.contains(SMALL_CLASS), false);
  assert.equal(unsized.classList.contains(SMALL_CLASS), false, "unknown size is unchanged");
  currentWidth = 300;
  f.panel.open("search");
  assert.equal(small.classList.contains(SMALL_CLASS), true);
  currentWidth = 160;
  f.panel.open("search");
  assert.equal(small.classList.contains(SMALL_CLASS), false, "a narrower column recomputes the class");
  f.stub.dispatch(q(f.root, ".pxd-panel__grid-btn"), "click");
  assert.equal(small.classList.contains(SMALL_CLASS), false);
  currentWidth = 324;
  f.stub.dispatch(q(f.root, ".pxd-panel__grid-btn"), "click");
  assert.equal(small.classList.contains(SMALL_CLASS), true);
  f.stub.dispatch(q(f.root, ".pxd-panel__grid-btn"), "click");
  assert.equal(small.classList.contains(SMALL_CLASS), false);
});

test("pdfTextRow tells the grid about itself", () => {
  const src = readFileSync(new URL("../src/view/panel.js", import.meta.url), "utf8");
  const start = src.indexOf("const pdfTextRow = ");
  const end = src.indexOf("const partRow = ");
  assert.ok(start > 0 && end > start);
  assert.match(src.slice(start, end), /if \(parent === results\) grid\.noteOther\(/);
});

test("grid CSS sizes text items by themselves, hides the broken image, and keeps small pictures at their size", () => {
  const css = readFileSync(new URL("../src/css/panel-search.css", import.meta.url), "utf8");
  assert.match(css, /grid-auto-rows:\s*minmax\(4px,\s*auto\)/);
  assert.match(css, /\.pxd-panel__list--grid > \.pxd-panel__row--image\s*\{[^}]*contain:\s*size/);
  for (const cls of ["empty", "show-more", "sem-head"]) {
    assert.match(css, new RegExp(`\\.pxd-panel__list--grid > \\.pxd-panel__${cls}\\s*\\{[^}]*grid-column:\\s*1 / -1;[^}]*grid-row-end:\\s*auto`));
  }
  assert.doesNotMatch(css, /grid-row-end:\s*span/);
  assert.match(css, /\.pxd-panel__row--broken \.pxd-panel__thumb\s*\{[^}]*visibility:\s*hidden/);
  assert.match(css, /\.pxd-panel__row--broken::after\s*\{[^}]*content:\s*attr\(data-grid-name\)[^}]*font-size:\s*11px[^}]*var\(--pxd-muted\)/);
  const brokenRule = css.match(/\.pxd-panel__row--broken::after\s*\{([^}]*)\}/)[1];
  assert.match(brokenRule, /top:\s*50%/);
  assert.match(brokenRule, /transform:\s*translateY\(-50%\)/);
  assert.match(brokenRule, /max-height:\s*5\.2em/);
  assert.match(brokenRule, /line-height:\s*1\.3/);
  assert.doesNotMatch(brokenRule, /-webkit-line-clamp/);
  assert.doesNotMatch(brokenRule, /inset:\s*0/);
  assert.match(css, /\.pxd-panel__row--small \.pxd-panel__thumb\s*\{[^}]*object-fit:\s*scale-down/);
});

test("the error listener exists only while the grid is active", async (t) => {
  let empty = false;
  const f = setup({ types: ["image"], on: { searchImages: async () => ({ images: empty ? [] : [BIG_PIC], figures: [] }) } });
  t.after(f.restore);
  const n = () => f.results.listeners.get("error")?.size || 0;
  assert.equal(n(), 0, "none before any picture row");
  await search(f, "pic");
  assert.equal(f.results.classList.contains(GRID_CLASS), true);
  assert.equal(n(), 1);
  const btn = q(f.root, ".pxd-panel__grid-btn");
  f.stub.dispatch(btn, "click");
  assert.equal(n(), 0, "none in list mode");
  f.stub.dispatch(btn, "click");
  assert.equal(n(), 1, "toggle off and on leaves exactly one");
  empty = true;
  await search(f, "nothing");
  assert.equal(n(), 0, "none after clearResults");
  empty = false;
  await search(f, "pic");
  assert.equal(n(), 1);
  f.panel.dispose();
  assert.equal(n(), 0, "none after dispose");
});

test("a picture that already failed is marked broken when the grid is entered", async (t) => {
  const f = setup({
    types: ["image"],
    storageInit: { [GRID_STORAGE_KEY]: "0" },
    on: { searchImages: async () => ({ images: [SMALL_PIC, BIG_PIC, IMG_WIDE], figures: [] }) },
  });
  t.after(f.restore);
  await search(f, "pic");
  const [a, b, c] = f.results.querySelectorAll(".pxd-panel__row--image");
  Object.assign(a.querySelector(".pxd-panel__thumb"), { complete: true, naturalWidth: 0 });
  Object.assign(b.querySelector(".pxd-panel__thumb"), { complete: true, naturalWidth: 100 });
  Object.assign(c.querySelector(".pxd-panel__thumb"), { complete: false, naturalWidth: 0 });
  f.stub.dispatch(q(f.root, ".pxd-panel__grid-btn"), "click");
  assert.equal(f.results.classList.contains(GRID_CLASS), true);
  assert.equal(a.classList.contains(BROKEN_CLASS), true);
  assert.equal(a.getAttribute("data-grid-name"), "Small");
  assert.equal(b.classList.contains(BROKEN_CLASS), false);
  assert.equal(c.classList.contains(BROKEN_CLASS), false);
});

test("WO-14 S6 (SF1): failed .enc decrypt shows broken name tile, restore skips dropped tiles, and grid toggle scrolls activeRow into view", async (t) => {
  const encImg = { ...IMG_WIDE, key: "enc-1", uid: "u-enc1", url: "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fa.png.enc?alt=media", name: "SecretPlot" };
  // 1. .enc thumbnail when canGetFile() is false marks broken tile in grid mode (not blank tile).
  const f1 = setup({
    types: ["image"],
    host: { graphEncrypted: () => true, canGetFile: () => false },
    on: { searchImages: async () => ({ images: [encImg], figures: [] }) },
  });
  t.after(f1.restore);
  await search(f1, "SecretPlot");
  const row1 = q(f1.results, ".pxd-panel__row--image");
  assert.equal(row1.classList.contains(BROKEN_CLASS), true, "unavailable .enc shows fallback name tile");
  assert.equal(row1.getAttribute("data-grid-name"), "SecretPlot");

  // 2. .enc thumbnail when getFile resolves null marks broken tile asynchronously.
  const f2 = setup({
    types: ["image"],
    host: { graphEncrypted: () => true, canGetFile: () => true, getFile: async () => null },
    on: { searchImages: async () => ({ images: [encImg], figures: [] }) },
  });
  t.after(f2.restore);
  await search(f2, "SecretPlot");
  await new Promise((r) => setTimeout(r, 25));
  const row2 = q(f2.results, ".pxd-panel__row--image");
  assert.equal(row2.classList.contains(BROKEN_CLASS), true, "failed .enc decrypt shows fallback name tile");
  assert.equal(row2.getAttribute("data-grid-name"), "SecretPlot");

  // 3. restoreEncryptedThumbs skips tiles dropped by IntersectionObserver.
  const { FakeIntersectionObserver, instances } = makeFakeIO();
  const encImgA = { ...encImg, key: "enc-a", uid: "u-enca", url: "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fnear.png.enc?alt=media", name: "Near" };
  const encImgB = { ...encImg, key: "enc-b", uid: "u-encb", url: "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Ffar.png.enc?alt=media", name: "Far" };
  const f3 = setup({
    types: ["image"],
    io: FakeIntersectionObserver,
    host: {
      graphEncrypted: () => true,
      canGetFile: () => true,
      getFile: async () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }),
    },
    on: { searchImages: async () => ({ images: [encImgA, encImgB], figures: [] }) },
  });
  t.after(f3.restore);
  let seq3 = 0;
  f3.stub.window.URL = {
    createObjectURL: () => `blob:sf1-${seq3 += 1}`,
    revokeObjectURL: () => {},
  };
  f3.panel.open("search");
  await search(f3, "enc");
  await new Promise((r) => setTimeout(r, 30));
  const [rowA, rowB] = [...f3.results.querySelectorAll(".pxd-panel__row--image")];
  instances.at(-1).trigger([{ target: rowB, isIntersecting: false }]);
  const outlineBtn = [...f3.root.querySelectorAll(".pxd-panel__tab")].find((b) => b.dataset.tab === "outline");
  const searchBtn = [...f3.root.querySelectorAll(".pxd-panel__tab")].find((b) => b.dataset.tab === "search");
  f3.stub.dispatch(outlineBtn, "click");
  assert.equal(rowA.querySelector(".pxd-panel__thumb").getAttribute("src"), null);
  f3.stub.dispatch(searchBtn, "click");
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(rowA.querySelector(".pxd-panel__thumb").getAttribute("src"), "near tile restored on tab return");
  assert.equal(rowB.querySelector(".pxd-panel__thumb").getAttribute("src"), null, "dropped far tile stays unloaded on tab return");

  // 4. Toggling grid/list calls scrollIntoView({ block: 'nearest' }) on activeRow.
  let scrolledArgs = null;
  rowA.scrollIntoView = (arg) => { scrolledArgs = arg; };
  f3.stub.dispatch(q(f3.root, ".pxd-panel__input"), "keydown", { key: "ArrowDown" });
  f3.stub.dispatch(q(f3.root, ".pxd-panel__grid-btn"), "click");
  assert.deepEqual(scrolledArgs, { block: "nearest" });
});
