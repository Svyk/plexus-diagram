// Regression tests for v3.65.0 follow-up polish:
// 1. IMG-1 real-picture calibration & KIND_REV in-memory rescore
// 2. Overlapping card children on Source-chip cards (((l4srkayTM)))
// 3. .pxd-panel__kind-menu viewport clamping on short viewports
// 4. Non-overlapping reader Add-to-board placement (clearBeside)
// 5. Multi-fire automatic derived-link refresh via shared board->page watch
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createImageIndex } from "../src/host/image-index.js";
import { createHost } from "../src/host/roam.js";
import { pageRefsChanged } from "../src/model/attr-model.js";
import { KIND_REV, classifyImageKind, extractPixelCues } from "../src/model/image-kinds.js";
import { decodeProtos } from "../src/model/image-kind-protos.js";
import { createPanel } from "../src/view/panel.js";
import { pageBodyWantsWheel } from "../src/view/cards.js";
import { createWebReader } from "../src/view/web-pane.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { BENCH_MAKERS, rng } from "./fixtures/image-kind-bench.js";

test("v3.65 IMG-1 real-picture calibration: tiny thumbnails, slivers, bordered tables, podcast covers, and fused charts", () => {
  const protos = decodeProtos();

  // 1. Tiny 129x200 book cover thumbnail with photo-like entropy must NOT classify as photo (cues or fused).
  const tinyBookCues = {
    ok: 1, aspect: 0.645, bgL: 0.398, bgShare: 0.257, flatRatio: 0.135, looseFlat: 0.253,
    colorEntropy: 0.49, uniqueBuckets: 0.4, edgeRatio: 0.12, inkSat: 0.02, hLines: 1, vLines: 0,
    axisLineScore: 0, gridScore: 0, textBands: 2, topBar: 0, panelEdges: 0, segments: 3, bgGrain: 2.09,
    inkCx: 0.5, inkCy: 0.5, inkRatio: 0.3, bgChroma: 0.1, thinInk: 0.1,
  };
  assert.equal(classifyImageKind({ cues: tinyBookCues, w: 129, h: 200 }).kind, "");
  assert.equal(classifyImageKind({ cues: tinyBookCues, vector: protos.photo, w: 129, h: 200 }).kind, "");

  // 2. Tiny 19x86 white stick sliver with fake axisLineScore=1 must NOT classify as chart.
  const sliverCues = {
    ok: 1, aspect: 0.221, bgL: 0.984, bgShare: 0.539, flatRatio: 0.703, looseFlat: 0.868,
    colorEntropy: 0.129, uniqueBuckets: 0.04, edgeRatio: 0.05, inkSat: 0, hLines: 1, vLines: 1,
    axisLineScore: 1, gridScore: 0.067, textBands: 1, topBar: 0, panelEdges: 0, segments: 63, bgGrain: 1.59,
    inkCx: 0.5, inkCy: 0.5, inkRatio: 0.1, bgChroma: 0, thinInk: 0.2,
  };
  assert.equal(classifyImageKind({ cues: sliverCues, w: 19, h: 86 }).kind, "");
  assert.equal(classifyImageKind({ cues: sliverCues, vector: protos.chart, w: 19, h: 86 }).kind, "");

  // 3. Bordered table with topBar=0 must NOT classify as screenshot; with CLIP table + ruling it IS table;
  //    borderless math equation (hl=0, vl=0, pe=0) with CLIP table must abstain.
  const tableCues = {
    ok: 1, aspect: 2.01, bgL: 0.997, bgShare: 0.88, flatRatio: 0.653, looseFlat: 0.731,
    colorEntropy: 0.085, uniqueBuckets: 0.03, edgeRatio: 0.08, inkSat: 0, hLines: 0, vLines: 1,
    axisLineScore: 0, gridScore: 0, textBands: 11, topBar: 0, panelEdges: 2, segments: 0, bgGrain: 0.65,
    inkCx: 0.5, inkCy: 0.5, inkRatio: 0.12, bgChroma: 0, thinInk: 0.4,
  };
  assert.notEqual(classifyImageKind({ cues: tableCues, w: 1200, h: 597 }).kind, "screenshot");
  assert.equal(classifyImageKind({ cues: tableCues, vector: protos.table, w: 1200, h: 597 }).kind, "table");

  const eqCues = { ...tableCues, vLines: 0, panelEdges: 0, hLines: 0, textBands: 9, aspect: 1.79 };
  assert.equal(classifyImageKind({ cues: eqCues, vector: protos.table, w: 700, h: 390 }).kind, "");

  // 4. Centered 512x512 podcast cover on light ground classifies as cover (not diagram).
  const podCues = {
    ok: 1, aspect: 1, bgL: 0.925, bgShare: 0.861, flatRatio: 0.674, looseFlat: 0.742,
    colorEntropy: 0.165, uniqueBuckets: 0.05, edgeRatio: 0.08, inkSat: 0.5, hLines: 0, vLines: 0,
    axisLineScore: 0, gridScore: 0, textBands: 4, topBar: 0, panelEdges: 0, segments: 7, bgGrain: 0.56,
    inkCx: 0.502, inkCy: 0.5, inkRatio: 0.125, bgChroma: 0.05, thinInk: 0.5,
  };
  assert.equal(classifyImageKind({ cues: podCues, w: 512, h: 512 }).kind, "cover");

  // 5. Real light-ground chart with CLIP chart vector classifies as chart in fused mode;
  //    dark book cover with CLIP chart vector does NOT become chart; dark cover with CLIP page does NOT become page.
  const realChartCues = {
    ok: 1, aspect: 1.523, bgL: 0.997, bgShare: 0.76, flatRatio: 0.499, looseFlat: 0.52,
    colorEntropy: 0.185, uniqueBuckets: 0.06, edgeRatio: 0.1, inkSat: 0.514, hLines: 2, vLines: 0,
    axisLineScore: 0, gridScore: 0, textBands: 3, topBar: 0, panelEdges: 2, segments: 0, bgGrain: 0.54,
    inkCx: 0.5, inkCy: 0.5, inkRatio: 0.2, bgChroma: 0, thinInk: 0.4,
  };
  assert.equal(classifyImageKind({ cues: realChartCues, vector: protos.chart, w: 396, h: 260 }).kind, "chart");

  const darkBookCues = { ...tinyBookCues, bgL: 0.108, bgShare: 0.243, flatRatio: 0.127, looseFlat: 0.337 };
  assert.notEqual(classifyImageKind({ cues: darkBookCues, vector: protos.chart, w: 500, h: 750 }).kind, "chart");
  assert.notEqual(classifyImageKind({ cues: darkBookCues, vector: protos.page, w: 500, h: 750 }).kind, "page");
});

test("v3.65 IMG-1 image-index: load() rescores stale kindRev records in memory while keeping userKind", async () => {
  const storeMap = new Map();
  // Pre-seed a v3.64 record (no kindRev): 129x200 book cover mistakenly tagged "photo", plus a hand-set userKind record.
  const staleBook = {
    palette: [], w: 129, h: 200, at: 1000, v: 2, kind: "photo", kindScore: 0.77,
    kindCues: {
      ok: 1, aspect: 0.645, bgL: 0.398, bgShare: 0.257, flatRatio: 0.135, looseFlat: 0.253,
      colorEntropy: 0.49, uniqueBuckets: 0.4, edgeRatio: 0.12, inkSat: 0.02, hLines: 1, vLines: 0,
      axisLineScore: 0, gridScore: 0, textBands: 2, topBar: 0, panelEdges: 0, segments: 3, bgGrain: 2.09,
      inkCx: 0.5, inkCy: 0.5, inkRatio: 0.3, bgChroma: 0.1, thinInk: 0.1,
    },
  };
  const handOverridden = { ...staleBook, userKind: "cover" };
  storeMap.set("https://x.test/book1.jpg", staleBook);
  storeMap.set("https://x.test/book2.jpg", handOverridden);

  const idb = {
    open() {
      const req = {};
      queueMicrotask(() => {
        const db = {
          objectStoreNames: { contains: () => true },
          transaction: () => ({
            objectStore: () => ({
              getAllKeys: () => { const r = {}; queueMicrotask(() => { r.result = [...storeMap.keys()]; r.onsuccess?.(); }); return r; },
              getAll: () => { const r = {}; queueMicrotask(() => { r.result = [...storeMap.values()].map((v) => structuredClone(v)); r.onsuccess?.(); }); return r; },
            }),
          }),
          close() {},
        };
        req.result = db;
        req.onsuccess?.();
      });
      return req;
    },
  };
  let fetches = 0;
  const idx = createImageIndex({
    indexedDB: idb,
    fetch: async () => { fetches += 1; throw new Error("should not fetch during load"); },
  });
  await idx.load();
  assert.equal(fetches, 0, "rescore uses cached cues with 0 network requests");
  assert.equal(idx.records.get("https://x.test/book1.jpg").kind, "", "stale tiny book cover no longer photo");
  assert.equal(idx.records.get("https://x.test/book1.jpg").kindRev, KIND_REV);
  assert.equal(idx.records.get("https://x.test/book2.jpg").userKind, "cover", "manual userKind preserved");
  idx.dispose();
});

test("v3.65 IMG-1 image-index: vectors enabled waits for vecStore.load() so CLIP-carried kinds survive KIND_REV rescore and persist", async () => {
  const protos = decodeProtos();
  const storeMap = new Map();
  // Real photo cues that abstain on cues alone (moderate entropy/grain, no strong photo cue win)
  // but classify as "photo" when fused with its stored CLIP photo vector.
  const clipCarriedPhoto = {
    palette: [], w: 800, h: 600, at: 1000, v: 2, kind: "photo", kindScore: 0.72,
    kindCues: {
      ok: 1, aspect: 1.33, bgL: 0.62, bgShare: 0.48, flatRatio: 0.35, looseFlat: 0.45,
      colorEntropy: 0.42, uniqueBuckets: 0.22, edgeRatio: 0.08, inkSat: 0.25, hLines: 0, vLines: 0,
      axisLineScore: 0, gridScore: 0, textBands: 0, topBar: 0, panelEdges: 0, segments: 0, bgGrain: 2.1,
      inkCx: 0.5, inkCy: 0.5, inkRatio: 0.3, bgChroma: 0.1, thinInk: 0.1,
    },
  };
  const staleBook = {
    palette: [], w: 129, h: 200, at: 1000, v: 2, kind: "photo", kindScore: 0.77,
    kindCues: {
      ok: 1, aspect: 0.645, bgL: 0.398, bgShare: 0.257, flatRatio: 0.135, looseFlat: 0.253,
      colorEntropy: 0.49, uniqueBuckets: 0.4, edgeRatio: 0.12, inkSat: 0.02, hLines: 1, vLines: 0,
      axisLineScore: 0, gridScore: 0, textBands: 2, topBar: 0, panelEdges: 0, segments: 3, bgGrain: 2.09,
      inkCx: 0.5, inkCy: 0.5, inkRatio: 0.3, bgChroma: 0.1, thinInk: 0.1,
    },
  };
  // Sanity: cues-only would drop the photo, fused keeps it.
  assert.equal(classifyImageKind({ cues: clipCarriedPhoto.kindCues, w: 800, h: 600 }).kind, "");
  assert.equal(classifyImageKind({ cues: clipCarriedPhoto.kindCues, vector: protos.photo, w: 800, h: 600 }).kind, "photo");

  storeMap.set("https://x.test/clip-photo.jpg", structuredClone(clipCarriedPhoto));
  storeMap.set("https://x.test/tiny-book.jpg", structuredClone(staleBook));

  let putCount = 0;
  const idb = {
    open() {
      const req = {};
      queueMicrotask(() => {
        const db = {
          objectStoreNames: { contains: () => true },
          transaction: () => ({
            objectStore: () => ({
              getAllKeys: () => { const r = {}; queueMicrotask(() => { r.result = [...storeMap.keys()]; r.onsuccess?.(); }); return r; },
              getAll: () => { const r = {}; queueMicrotask(() => { r.result = [...storeMap.values()].map((v) => structuredClone(v)); r.onsuccess?.(); }); return r; },
              put: (val, key) => { putCount += 1; storeMap.set(key, structuredClone(val)); const r = {}; queueMicrotask(() => { r.result = key; r.onsuccess?.(); }); return r; },
            }),
          }),
          close() {},
        };
        req.result = db;
        req.onsuccess?.();
      });
      return req;
    },
  };

  let vecLoaded = false;
  const vecMap = new Map([
    ["https://x.test/clip-photo.jpg", protos.photo],
    ["https://x.test/tiny-book.jpg", protos.photo],
  ]);
  const vecStore = {
    async load() { await Promise.resolve(); vecLoaded = true; },
    count: () => (vecLoaded ? vecMap.size : 0),
    has: (k) => vecLoaded && vecMap.has(k),
    get: (k) => (vecLoaded ? (vecMap.get(k) || null) : null),
  };

  const idx = createImageIndex({
    indexedDB: idb,
    vectors: () => vecStore,
    settings: { vectors: () => true },
    fetch: async () => { throw new Error("should not fetch"); },
  });
  await idx.load();
  // Before vecStore.load(): CLIP-carried photo must NOT be downgraded to "" or stamped with KIND_REV.
  assert.equal(idx.records.get("https://x.test/clip-photo.jpg").kind, "photo");
  assert.equal(idx.records.get("https://x.test/clip-photo.jpg").kindRev, undefined);
  // Once enqueue loads vecStore: rescoreStaleKinds fuses stored vectors, preserves photo, clears tiny book, and persists KIND_REV.
  await idx.enqueue([]);
  assert.equal(idx.records.get("https://x.test/clip-photo.jpg").kind, "photo", "CLIP-carried photo preserved after KIND_REV rescore");
  assert.equal(idx.records.get("https://x.test/clip-photo.jpg").kindRev, KIND_REV);
  assert.equal(idx.records.get("https://x.test/tiny-book.jpg").kind, "", "tiny book cover cleared even with CLIP photo vector");
  assert.equal(idx.records.get("https://x.test/tiny-book.jpg").kindRev, KIND_REV);
  assert.equal(storeMap.get("https://x.test/clip-photo.jpg").kind, "photo", "persisted to IDB");
  assert.equal(storeMap.get("https://x.test/clip-photo.jpg").kindRev, KIND_REV, "kindRev persisted to IDB");
  assert.equal(storeMap.get("https://x.test/tiny-book.jpg").kind, "", "cleared kind persisted to IDB");
  assert.equal(putCount, 2, "both stale records persisted once");
  idx.dispose();
});

test("v3.65 source-chip overlap fix: .pxd-item__body--source prevents flex-shrink and allows wheel scrolling on overflowing cards", () => {
  const css = readFileSync(new URL("../src/css/source-chip.css", import.meta.url), "utf8");
  assert.match(css, /\.pxd-item__body\.pxd-item__body--source\s*>\s*:not\(\.pxd-item__editor\)\s*\{[^}]*flex:\s*0\s+0\s+auto/s);
  assert.match(css, /\.pxd-item__body\.pxd-item__body--source\s*\{[^}]*overflow-y:\s*auto/s);
  const kidsCss = readFileSync(new URL("../src/css/card-kids.css", import.meta.url), "utf8");
  assert.match(kidsCss, /\.pxd-item--kids:not\(\.pxd-item--editing\):not\(\.pxd-item--thumb\)\s*>\s*\.pxd-item__body\s*\{[^}]*overflow-y:\s*auto/s);

  // Overflowing card with expanded children (.pxd-item--kids) claims plain wheel until top/bottom.
  let editing = false;
  const kidsCard = { classList: { contains: (c) => c === "pxd-item--kids" || (editing && c === "pxd-item--editing") } };
  const kidsBody = {
    scrollHeight: 1050, clientHeight: 518, scrollTop: 0,
    classList: { contains: () => false },
    closest: (sel) => (sel === ".pxd-item__body" ? kidsBody : sel === ".pxd-item--kids" ? kidsCard : null),
  };
  const target = { closest: (sel) => (sel === ".pxd-item__body" ? kidsBody : null) };
  assert.equal(pageBodyWantsWheel(target, { deltaY: 80 }), kidsBody, "overflowing kids card scrolls down");
  assert.equal(pageBodyWantsWheel(target, { deltaY: -80 }), null, "at top, scroll up hands back to board");
  kidsBody.scrollTop = 532;
  assert.equal(pageBodyWantsWheel(target, { deltaY: 80 }), null, "at bottom, scroll down hands back to board");
  assert.equal(pageBodyWantsWheel(target, { deltaY: -80 }), kidsBody, "from bottom, scroll up stays in card");
  kidsBody.scrollTop = 100;
  assert.equal(pageBodyWantsWheel(target, { deltaY: 80, ctrlKey: true }), null, "ctrl+wheel still zooms");
  editing = true;
  assert.equal(pageBodyWantsWheel(target, { deltaY: 80 }), null, "editing card lets editor handle wheel");
  editing = false;

  // Source-chip card without expanded children also scrolls when overflowing, and hands off when short.
  const srcCard = { classList: { contains: () => false } };
  const srcBody = {
    scrollHeight: 700, clientHeight: 400, scrollTop: 0,
    classList: { contains: (c) => c === "pxd-item__body--source" },
    closest: (sel) => (sel === ".pxd-item__body" ? srcBody : sel === ".pxd-item" ? srcCard : null),
  };
  const srcTarget = { closest: (sel) => (sel === ".pxd-item__body" ? srcBody : null) };
  assert.equal(pageBodyWantsWheel(srcTarget, { deltaY: 60 }), srcBody);
  srcBody.scrollHeight = 400;
  assert.equal(pageBodyWantsWheel(srcTarget, { deltaY: 60 }), null, "short source card hands wheel to board");
  // Thumbnail table cards never trap wheel scrolling, and Ctrl/Cmd+wheel over Roam tables still reaches board zoom.
  const thumbCard = { classList: { contains: (c) => c === "pxd-item--kids" || c === "pxd-item--thumb" } };
  const thumbBody = { scrollHeight: 700, clientHeight: 200, scrollTop: 0, classList: { contains: () => false }, closest: (sel) => (sel === ".pxd-item__body" ? thumbBody : sel === ".pxd-item--kids" ? thumbCard : null) };
  assert.equal(pageBodyWantsWheel({ closest: (sel) => (sel === ".pxd-item__body" ? thumbBody : null) }, { deltaY: 60 }), null);
  const bv = readFileSync(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  assert.match(bv, /if \(!event\.ctrlKey && !event\.metaKey && inRoamTable\(event\.target\)\)/);
});

test("v3.65 kind-menu viewport clamp: flips above button when bottom would overflow a 701px viewport", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  stub.window.innerHeight = 701;
  stub.window.innerWidth = 1095;
  const doc = stub.document;
  const root = doc.createElement("div");
  root.className = "pxd-root";
  doc.body.append(root);
  const IMG = { uid: "u1", key: "https://x.test/a.png", url: "https://x.test/a.png", string: "![a](https://x.test/a.png)", pageTitle: "Notes", palette: ["#ffffff"], pictureKind: "photo" };
  const timers = { later: () => () => {}, frame: () => () => {} };
  const p = createPanel({
    doc,
    root,
    host: {},
    timers,
    on: {
      loadTypes: () => ["image", "figure"],
      searchImages: async () => ({ images: [IMG], figures: [] }),
      searchParts: async () => [],
      imageKindCounts: () => ({ photo: 1 }),
      setImageKind: async () => true,
      addCards: () => {},
    },
  });
  try {
    p.open("search");
    for (let i = 0; i < 6; i += 1) await new Promise((r) => setTimeout(r, 5));
    const kindChip = [...root.querySelectorAll(".pxd-panel__kind-chip")].find((c) => c.getAttribute("data-kind") === "photo");
    assert.ok(kindChip, "photo kind chip rendered");
    stub.dispatch(kindChip, "click", {});
    for (let i = 0; i < 6; i += 1) await new Promise((r) => setTimeout(r, 5));
    const panelEl = root.querySelector(".pxd-panel");
    const kindMenu = root.querySelector(".pxd-panel__kind-menu");
    // Simulate a 701px viewport where the inline panel sits at y 160..712 and the tile's Change kind button is at y 442..460.
    panelEl.getBoundingClientRect = () => ({ left: 500, right: 840, top: 160, bottom: 712, width: 340, height: 552 });
    kindMenu.getBoundingClientRect = () => ({ left: 0, right: 148, top: 0, bottom: 275, width: 148, height: 275 });
    const renderedBtn = root.querySelector(".pxd-panel__row-kind");
    assert.ok(renderedBtn, "Change kind button rendered in panel");
    renderedBtn.getBoundingClientRect = () => ({ left: 640, right: 663, top: 442, bottom: 460, width: 23, height: 18 });
    stub.dispatch(renderedBtn, "click", {});
    const top = parseFloat(kindMenu.style.top);
    assert.ok(Number.isFinite(top), "menu top set");
    const menuBottomInViewport = 160 + top + 275;
    assert.ok(menuBottomInViewport <= 701 - 8, `menu bottom ${menuBottomInViewport} stays inside 701px viewport`);
    assert.ok(160 + top >= 8, `menu top ${160 + top} stays inside viewport`);
    // Also verify short embedded panels (< 300 px) cap inline maxHeight so items scroll instead of clipping.
    panelEl.getBoundingClientRect = () => ({ left: 500, right: 840, top: 200, bottom: 420, width: 340, height: 220 });
    renderedBtn.getBoundingClientRect = () => ({ left: 640, right: 663, top: 380, bottom: 398, width: 23, height: 18 });
    stub.dispatch(renderedBtn, "click", {});
    stub.dispatch(renderedBtn, "click", {});
    const maxH = parseFloat(kindMenu.style.maxHeight);
    assert.ok(Number.isFinite(maxH) && maxH <= 212, `short panel caps menu maxHeight (${maxH} <= 212)`);
    const css = readFileSync(new URL("../src/css/image-kinds.css", import.meta.url), "utf8");
    assert.match(css, /\.pxd-panel__kind-menu\s*\{[^}]*max-height:\s*calc\(100vh - 16px\)/s);
  } finally {
    p.dispose();
    restore();
  }
});

test("v3.65 reader card staggering: web reader uses placeBeside so added cards avoid overlapping neighbors", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const root = doc.createElement("div");
  doc.body.append(root);
  const placedCards = [];
  const reader = createWebReader({
    doc,
    view: stub.window,
    root,
    host: { pullTree: () => [], blockString: () => "https://example.com" },
    session: {
      addRefCards: async (list) => { placedCards.push(...list); return ["new1"]; },
      addEdge: async () => {},
    },
    rectOf: () => ({ x: 0, y: 0, w: 300, h: 160 }),
    placeBeside: () => ({ x: 720, y: 40 }),
  });
  try {
    await reader.addHighlightCard("web1", "hl1");
    assert.equal(placedCards.length, 1);
    assert.equal(placedCards[0].x, 720);
    assert.equal(placedCards[0].y, 40);
  } finally {
    reader.dispose();
    restore();
  }
  const bv = readFileSync(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  assert.match(bv, /const clearBeside = /);
  assert.match(bv, /placeBeside:\s*\(uid,\s*sz\)/);
  assert.match(bv, /const at = clearBeside\(live,\s*\{\s*w:\s*300,\s*h:\s*140\s*\}\)/);
  assert.match(bv, /const at = clearBeside\(live,\s*\{\s*w:\s*280,\s*h:\s*80\s*\}\)/);
});

test("v3.65 derived-link multi-fire: shared board->page watch passes (nextPage, prevPage) so every flip fires", async () => {
  const roam = createFakeRoam({ echoDelay: 0 });
  roam.roamWatch = true;
  roam.seedPage({
    title: "Link A",
    uid: "pageA",
    children: [
      { uid: "blkA1", string: "Owner:: [[Link B]]" },
      { uid: "blkA2", string: "Plain note" },
    ],
  });
  roam.seedPage({ title: "Link B", uid: "pageB", children: [{ uid: "blkB1", string: "Target" }] });
  roam.seedPage({
    title: "Board Page",
    uid: "bp1",
    children: [{
      uid: "brd1",
      string: "{{[[diagram]]:Links}}",
      props: { ":plexus": { ":v": 2 } },
      children: [
        { uid: "cA", string: "[[Link A]]", props: { ":plexus": { ":x": 0, ":y": 0, ":w": 260, ":h": 160 } } },
        { uid: "cB", string: "[[Link B]]", props: { ":plexus": { ":x": 360, ":y": 0, ":w": 260, ":h": 160 } } },
      ],
    }],
  });
  const host = createHost({ api: roam.api });
  host.pullBoard("brd1");
  const offBoard = host.watchBoard("brd1", () => {});
  const memo = new Map();
  const changed = [];
  const offPage = host.watchPage("Link A", (after, before) => {
    if (pageRefsChanged(memo, "Link A", after, before)) changed.push(after?.[":block/children"]?.[0]?.[":block/string"] || "");
  });
  try {
    // 1st flip: Owner:: -> Causes::
    await roam.api.data.block.update({ block: { uid: "blkA1", string: "Causes:: [[Link B]]" } });
    await roam.flush();
    // Plain non-ref edit: must NOT trigger link refresh
    await roam.api.data.block.update({ block: { uid: "blkA2", string: "Plain note edited" } });
    await roam.flush();
    // 2nd flip: Causes:: -> Supports::
    await roam.api.data.block.update({ block: { uid: "blkA1", string: "Supports:: [[Link B]]" } });
    await roam.flush();
    // 3rd flip: Supports:: -> Owner::
    await roam.api.data.block.update({ block: { uid: "blkA1", string: "Owner:: [[Link B]]" } });
    await roam.flush();
    assert.deepEqual(changed, [
      "Causes:: [[Link B]]",
      "Supports:: [[Link B]]",
      "Owner:: [[Link B]]",
    ], "all 3 consecutive attribute flips trigger pageRefsChanged, while plain text edit does not");
    // Verify notifyPages gates linkRowsCache.clear() on refSignature so unrelated board edits keep the cache warm.
    const roamSrc = readFileSync(new URL("../src/host/roam.js", import.meta.url), "utf8");
    assert.match(roamSrc, /const nextPage = cache\.pageOf\(title\) \|\| null;/);
    assert.match(roamSrc, /refSignature\(prevPage\) !== refSignature\(nextPage\)/);
  } finally {
    offPage();
    offBoard();
  }
});
