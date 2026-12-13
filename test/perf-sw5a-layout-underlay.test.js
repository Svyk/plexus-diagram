// SW5-A: forced layouts and rebuilds measured on the stress board (1,579 items, 2,121 edges): the legend, the search
// index's nested boards, the rail and context bar, the underlay titles and palette, the topbar offset.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { resetSharedBgBudget } from "../src/bg-budget.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { noteSpeedFlags } from "../src/settings.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createChrome } from "../src/view/chrome.js";
import { disposeTopbarCache, topbarOffset, topbarStats } from "../src/view/fullscreen.js";
import { createGestureUnderlay } from "../src/view/gesture-underlay.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const blk = (uid, string, plexus, order, children = []) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": order,
  ":block/props": plexus ? { ":plexus": plexus } : {},
  ":block/children": children,
});
const card = (uid, string, order) => blk(uid, string, { ":x": order * 260, ":y": 0, ":w": 200, ":h": 80 }, order);
const rawBoard = (children) => ({
  ":block/uid": "board0001",
  ":block/string": "{{[[diagram]]:Test}}",
  ":block/props": { ":plexus": { ":v": 2 } },
  ":block/children": children,
});

function recordingSession(board, extra = {}) {
  const handlers = new Map();
  return {
    uid: board.uid,
    board,
    rects: worldRects(board),
    links: [],
    coveredEdges: new Set(),
    busy: false,
    on(name, fn) {
      if (!handlers.has(name)) handlers.set(name, new Set());
      handlers.get(name).add(fn);
      return () => handlers.get(name)?.delete(fn);
    },
    emit(name, payload) { for (const fn of [...(handlers.get(name) || [])]) fn(payload); },
    handlerCount: () => 0,
    release() {},
    setLinkMode() {},
    ...extra,
  };
}

const fireResize = (stub) => {
  for (const o of [...stub.observers]) if (o.active && !o.targets && typeof o.cb === "function") o.cb([]);
};

// ------------------------------------------------------------------ 1. legend
test("SW5-A 1: the legend is memoized and never measures the toolbar while painting", () => {
  resetSharedBgBudget();
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  const board = buildBoard(rawBoard([card("cardAAAA1", "Alpha", 0), card("cardBBBB2", "Beta", 1)]));
  const session = recordingSession(board);
  session.links = [{ key: "attr:cardAAAA1:causes:cardBBBB2", kind: "attr", labels: ["causes"], from: "cardAAAA1", to: "cardBBBB2", color: "red" }];
  const host = { graph: "Svy", renderString(el, s) { el.textContent = s; }, renderBlock() {}, unmount() {} };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "1.0.0" });
  try {
    for (let i = 0; i < 6; i += 1) { stub.flushFrames(); stub.flushTimers(); }
    const root = view.root;
    const legend = root.querySelector(".pxd-legend");
    assert.ok(legend, "legend element");
    const toolbar = root.querySelector(".pxd-toolbar");
    let tbReads = 0;
    const origRect = toolbar.getBoundingClientRect;
    toolbar.getBoundingClientRect = () => { tbReads += 1; return origRect.call(toolbar); };
    const before = view.sw5aStats().legend;
    const firstRow = legend.querySelector(".pxd-legend__row");
    assert.ok(firstRow, "the attribute legend shows a row");
    assert.ok(before.paints >= 1, "the legend painted");
    for (let i = 0; i < 5; i += 1) {
      session.emit("links");
      stub.flushFrames();
    }
    const after = view.sw5aStats().legend;
    assert.equal(after.paints, before.paints, "the same rows repaint nothing");
    assert.ok(after.skips > before.skips, "the memo answered the renders");
    assert.equal(tbReads, 0, "painting the legend reads no toolbar box");
    assert.equal(legend.querySelector(".pxd-legend__row"), firstRow, "the rows stay the same nodes");

    // Hiding a name is a real change: one paint.
    stub.dispatch(firstRow, "click", {});
    stub.flushFrames();
    assert.equal(view.sw5aStats().legend.paints, after.paints + 1, "a hidden attribute repaints the legend once");
    assert.ok(String(legend.querySelector(".pxd-legend__row").className).includes("is-off"));

    // The toolbar wraps to two rows: the board's ResizeObserver measures, and the legend top follows.
    toolbar._rect = { left: 0, top: 0, right: 1400, bottom: 84, width: 1400, height: 84, x: 0, y: 0 };
    fireResize(stub);
    assert.equal(root.style["--pxd-legend-top"], "100px", "legend sits below a wrapped toolbar");
    assert.equal(view.sw5aStats().legendTop, "100px");
  } finally {
    view.dispose();
    restore();
    resetSharedBgBudget();
  }
});

test("SW5-A 1: paintLegend has no layout read; the legend top comes from measure()", async () => {
  const src = await readFile(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  const start = src.indexOf("const paintLegend = () => {");
  const end = src.indexOf("legendForMode = () =>", start);
  assert.ok(start > 0 && end > start);
  const body = src.slice(start, end);
  assert.doesNotMatch(body, /getBoundingClientRect|offsetHeight|syncLegendTop\(\)/, "no synchronous toolbar read in paintLegend");
  assert.match(src, /if \(bar\) writeLegendTop\(bar\.height\);/, "measure() writes the legend top from its toolbar read");
  assert.doesNotMatch(src, /measure\(\); markViewport\(\); syncLegendTop\(\);/, "the observer does not read the toolbar twice");
});

// ------------------------------------------------------------------ 2. search hay nests
function mountHay() {
  resetSharedBgBudget();
  noteSpeedFlags(null);
  const stub = createDomStub();
  const restore = stub.install();
  const nested = rawBoard([blk("deepCARD1", "nested pebble", { ":x": 0, ":y": 0, ":w": 200, ":h": 80 }, 0)]);
  nested[":block/uid"] = "nestCARD9";
  const kids = [
    card("cardAAAA1", "Alpha card", 0),
    blk("nestCARD9", "{{[[diagram]]:Inner}}", { ":x": 800, ":y": 0, ":w": 220, ":h": 120 }, 1),
  ];
  const board = buildBoard(rawBoard(kids));
  const calls = { pull: 0 };
  const host = {
    graph: "Svy",
    renderString(el, s) { el.textContent = s; },
    renderBlock() {},
    renderPage() {},
    unmount() {},
    pagePreview: () => ({ exists: false, blocks: [] }),
    pullTree: () => [],
    blockString(uid) {
      if (uid === "nestCARD9" || uid === "nestCARD8") return "{{[[diagram]]:Inner}}";
      return null;
    },
    pullBoard(uid) {
      calls.pull += 1;
      if (uid === "nestCARD9") return nested;
      if (uid === "nestCARD8") return { ...nested, ":block/uid": "nestCARD8" };
      return null;
    },
    q: () => [],
    openBlock() {},
    openInSidebar() {},
    searchPages: () => [],
    searchBlocks: () => [],
  };
  const session = recordingSession(board);
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "1.0.0", autofocus: true });
  const pump = () => {
    for (let i = 0; i < 40; i += 1) { stub.flushFrames(); stub.flushIdle(); stub.flushTimers(); }
  };
  const change = (extra, dirty) => {
    kids.push(...extra);
    const next = buildBoard(rawBoard(kids));
    session.board = next;
    session.rects = worldRects(next);
    session.emit("change", { dirty: new Set(dirty), structural: true });
  };
  return { stub, view, calls, pump, change, done() { view.dispose(); restore(); resetSharedBgBudget(); noteSpeedFlags(null); } };
}

test("SW5-A 2: a structural change with no nested-board card keeps the nests (no re-pull, no re-note)", () => {
  const realNow = globalThis.performance.now;
  globalThis.performance.now = () => 1_000_000;
  const f = mountHay();
  try {
    f.pump();
    const base = f.view.sw5aStats();
    const pulls = f.calls.pull;
    assert.ok(pulls >= 1, "the nested board was pulled once for the index");
    f.change([card("cardNEW01", "fresh garnet", 2)], ["cardNEW01"]);
    f.pump();
    assert.equal(f.view.sw5aStats().hayNestResets, base.hayNestResets, "adding a plain card keeps the nests");
    assert.equal(f.calls.pull, pulls, "no nested board pulled again");
    const input = f.view.root.querySelector(".pxd-search__input");
    input.value = "garnet";
    f.stub.dispatch(input, "input", {});
    assert.equal(f.view.root.querySelector(".pxd-search__count").textContent, "1", "the new card is in the index");
    input.value = "pebble";
    f.stub.dispatch(input, "input", {});
    assert.equal(f.view.root.querySelector(".pxd-search__count").textContent, "1", "the nested board is still searched");

    // A new nested-board card changes the nests: one reset, one more pull.
    f.change([blk("nestCARD8", "{{[[diagram]]:Inner}}", { ":x": 1200, ":y": 0, ":w": 220, ":h": 120 }, 3)], ["nestCARD8"]);
    f.pump();
    assert.equal(f.view.sw5aStats().hayNestResets, base.hayNestResets + 1, "a nested board added resets the nests");
    assert.ok(f.calls.pull > pulls, "the nests were pulled again");
  } finally {
    f.done();
    globalThis.performance.now = realNow;
  }
});

test("SW5-A 2: the hay job runs on a real slice budget and pulls one nest per part", async () => {
  const src = await readFile(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /partMs: 1e6, label: "search-hay"/);
  assert.match(src, /partMs: 6, label: "search-hay"/);
  assert.match(src, /const HAY_NEST_MS = 4;/);
  assert.match(src, /if \(structural && nestsChanged\(b, d\)\)/);
});

// ------------------------------------------------------------------ 3. rail + context bar
const chromeTimers = { later: () => () => {}, frame: () => () => {} };

test("SW5-A 3: a scheduled rail fit with nothing resized reads no layout", () => {
  const stub = createDomStub({ width: 1280, height: 860 });
  const restore = stub.install();
  try {
    const doc = stub.document;
    const root = doc.createElement("div");
    root.className = "pxd-root";
    root._rect = { left: 0, top: 0, right: 1240, bottom: 810, width: 1240, height: 810, x: 0, y: 0 };
    doc.body.append(root);
    const chrome = createChrome({ doc, root, on: {}, timers: chromeTimers });
    let rootReads = 0;
    const orig = root.getBoundingClientRect;
    root.getBoundingClientRect = () => { rootReads += 1; return orig.call(root); };
    fireResize(stub); // the dock observer is live and marks the rail dirty
    chrome.toolbar.layoutDock({ reuse: true });
    const measured = rootReads;
    assert.ok(measured > 0, "a dirty rail measures");
    rootReads = 0;
    chrome.toolbar.layoutDock({ reuse: true });
    chrome.toolbar.layoutDock({ reuse: true });
    assert.equal(chrome.toolbar.layoutStats().railSkips, 2, "the rail fit skipped twice");
    fireResize(stub);
    rootReads = 0;
    chrome.toolbar.layoutDock({ reuse: true });
    assert.ok(rootReads > 0, "a resize measures the rail again");
    rootReads = 0;
    const skips = chrome.toolbar.layoutStats().railSkips;
    chrome.toolbar.layoutDock();
    assert.equal(chrome.toolbar.layoutStats().railSkips, skips, "an explicit layout always fits the rail");
    chrome.dispose();
  } finally {
    restore();
  }
});

test("SW5-A 3: positionCtx reads every box before its first style write and skips an unchanged max-width", () => {
  const stub = createDomStub({ width: 1280, height: 860 });
  const restore = stub.install();
  try {
    const doc = stub.document;
    const root = doc.createElement("div");
    root.className = "pxd-root";
    root._rect = { left: 0, top: 0, right: 1240, bottom: 810, width: 1240, height: 810, x: 0, y: 0 };
    doc.body.append(root);
    const chrome = createChrome({ doc, root, on: {}, timers: chromeTimers });
    const toolbar = root.querySelector(".pxd-toolbar");
    toolbar._rect = { left: 0, top: 0, right: 1240, bottom: 48, width: 1240, height: 48, x: 0, y: 0 };
    const ctx = root.querySelector(".pxd-ctx");
    ctx._rect = { left: 0, top: 0, right: 320, bottom: 36, width: 320, height: 36, x: 0, y: 0 };
    const events = [];
    const spy = (node, name) => {
      if (!node) return;
      const o = node.getBoundingClientRect;
      node.getBoundingClientRect = () => { events.push(`read:${name}`); return o.call(node); };
    };
    spy(root.querySelector(".pxd-minimap"), "minimap");
    spy(root.querySelector(".pxd-rail"), "rail");
    spy(root.querySelector(".pxd-dock__bar"), "dock");
    let maxW = "";
    Object.defineProperty(ctx.style, "maxWidth", {
      configurable: true,
      get: () => maxW,
      set: (v) => { events.push("write:maxWidth"); maxW = v; },
    });
    chrome.ctx.show("card", { kind: "page", refs: 0 }, () => ({ kind: "items", rect: { x: 400, y: 400, w: 200, h: 100 }, cards: [] }));
    const firstWrite = events.indexOf("write:maxWidth");
    const lastRead = events.map((e, i) => (e.startsWith("read:") ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
    if (firstWrite >= 0) assert.ok(lastRead < firstWrite, `obstacle reads come before the first write: ${events.join(", ")}`);
    const writes = chrome.toolbar.layoutStats().ctxMaxWidthWrites;
    chrome.ctx.reposition();
    chrome.ctx.reposition();
    assert.equal(chrome.toolbar.layoutStats().ctxMaxWidthWrites, writes, "an unchanged max-width is not written again");
    assert.ok(chrome.toolbar.layoutStats().ctxPlacements >= 3);
    chrome.dispose();
  } finally {
    restore();
  }
});

// ------------------------------------------------------------------ 4. underlay titles + palette
function underlayRig() {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  const world = stub.document.createElement("div");
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root, world);
  const underlay = createGestureUnderlay({ doc: stub.document, world, root });
  return { stub, restore, world, root, underlay };
}

test("SW5-A 4: wrapped titles are keyed by em width, so another zoom with the same em width lays out nothing", () => {
  noteSpeedFlags({ stepSettle: true });
  const r = underlayRig();
  try {
    const title = "Quarterly sampling plan for the powder transfer line review";
    // zoom 0.5: map font 26 px, 260 px of text width = 10 em. zoom 0.65: font 20 px, 200 px = 10 em.
    const a = [{ uid: "cardA", title, rect: { x: 0, y: 0, w: 284, h: 200 } }];
    const b = [{ uid: "cardB", title, rect: { x: 0, y: 0, w: 224, h: 160 } }];
    r.underlay.drawOverview({ items: a, zoom: 0.5, look: "map", view: { x: -50, y: -50, w: 1400, h: 900 } });
    const first = r.underlay.stats().layouts;
    assert.ok(first >= 1, "the first paint lays the title out");
    const ctx = r.world.querySelector("canvas").__ctx;
    const linesA = ctx.ops.filter((op) => op[0] === "fillText").map((op) => op[2]);
    r.underlay.drawOverview({ items: b, zoom: 0.65, look: "map", view: { x: -50, y: -50, w: 1400, h: 900 } });
    assert.equal(r.underlay.stats().layouts, first, "the second zoom reuses the wrapped lines");
    const linesB = ctx.ops.filter((op) => op[0] === "fillText").map((op) => op[2]);
    assert.deepEqual(linesB.slice(-linesA.length), linesA, "same lines at the same em width");
  } finally {
    r.underlay.dispose();
    r.restore();
    noteSpeedFlags(null);
  }
});

test("SW5-A 4: tiny cards skip title work and fillStyle is set only when the colour changes", () => {
  noteSpeedFlags({ stepSettle: true });
  const r = underlayRig();
  try {
    let titleReads = 0;
    const tiny = { uid: "tiny", rect: { x: 900, y: 0, w: 30, h: 30 } };
    Object.defineProperty(tiny, "title", { get: () => { titleReads += 1; return "tiny card"; } });
    const items = [tiny];
    for (let i = 0; i < 6; i += 1) items.push({ uid: `c${i}`, title: `Card ${i}`, rect: { x: i * 150, y: 100, w: 140, h: 90 } });
    r.underlay.drawOverview({ items, zoom: 1, look: "map", view: { x: -50, y: -50, w: 1400, h: 900 } });
    const ctx = r.world.querySelector("canvas").__ctx;
    let textSets = 0;
    let fill = ctx.fillStyle;
    Object.defineProperty(ctx, "fillStyle", {
      configurable: true,
      get: () => fill,
      set: (v) => { if (v === "#1f2937" || /text/.test(String(v))) textSets += 1; fill = v; },
    });
    titleReads = 0;
    r.underlay.drawOverview({ items, zoom: 1, look: "map", view: { x: -50, y: -50, w: 1400, h: 900 } });
    assert.equal(titleReads, 0, "a card narrower than the font never reads its title");
    const titles = ctx.ops.filter((op) => op[0] === "fillText");
    assert.equal(titles.length, 6, "six titles drawn");
    assert.ok(textSets <= 1, `one text colour for six same-colour titles (set ${textSets} times)`);
  } finally {
    r.underlay.dispose();
    r.restore();
    noteSpeedFlags(null);
  }
});

test("SW5-A 4: dropColors re-reads the palette only when the theme signature moved", () => {
  const r = underlayRig();
  try {
    const items = [{ uid: "c1", title: "One", color: "red", rect: { x: 0, y: 0, w: 200, h: 100 } }];
    const view = { x: -50, y: -50, w: 1400, h: 900 };
    r.underlay.drawOverview({ items, zoom: 1, look: "map", view });
    const reads = r.underlay.stats().colorReads;
    assert.equal(reads, 1);
    r.underlay.dropColors();
    r.stub.document.body.classList.add("rm-editing-block");
    r.underlay.drawOverview({ items, zoom: 1, look: "map", view });
    assert.equal(r.underlay.stats().colorReads, reads, "an unrelated class change keeps the palette");
    r.root.classList.add("pxd-root--dark");
    r.underlay.dropColors();
    r.underlay.drawOverview({ items, zoom: 1, look: "map", view });
    assert.equal(r.underlay.stats().colorReads, reads + 1, "a dark flip reads the palette again");
    r.stub.document.body.classList.add("bp3-dark");
    r.underlay.dropColors();
    r.underlay.drawOverview({ items, zoom: 1, look: "map", view });
    assert.equal(r.underlay.stats().colorReads, reads + 2, "a host theme class reads it again");
  } finally {
    r.underlay.dispose();
    r.restore();
  }
});

// ------------------------------------------------------------------ 5. topbar offset
test("SW5-A 5: topbarOffset is cached while the topbar's ResizeObserver sees no resize", () => {
  const observers = [];
  class RO {
    constructor(cb) { this.cb = cb; observers.push(this); }
    observe() {}
    disconnect() {}
  }
  let rectReads = 0;
  const topbar = { isConnected: true, getBoundingClientRect: () => { rectReads += 1; return { bottom: 45.4 }; } };
  const doc = { querySelector: (sel) => (sel === ".rm-topbar" ? topbar : null), defaultView: { ResizeObserver: RO } };
  const hits = topbarStats.hits;
  assert.equal(topbarOffset(doc), 45);
  assert.equal(topbarOffset(doc), 45);
  assert.equal(topbarOffset(doc), 45);
  assert.equal(rectReads, 1, "one read for three mounts");
  assert.equal(topbarStats.hits - hits, 2);
  topbar.getBoundingClientRect = () => { rectReads += 1; return { bottom: 90 }; };
  observers[0].cb([]);
  assert.equal(topbarOffset(doc), 90, "a resize reads again");
  assert.equal(rectReads, 2);

  // No observer: every call reads, as before.
  let plainReads = 0;
  const bar2 = { getBoundingClientRect: () => { plainReads += 1; return { bottom: 50 }; } };
  const realRO = globalThis.ResizeObserver;
  globalThis.ResizeObserver = undefined;
  try {
    const doc2 = { querySelector: () => bar2, defaultView: {} };
    topbarOffset(doc2);
    topbarOffset(doc2);
    assert.equal(plainReads, 2);
  } finally {
    globalThis.ResizeObserver = realRO;
  }
});

test("SW5-A 5: disposeTopbarCache disconnects every tracked ResizeObserver and drops the cached offset", () => {
  const disconnected = [];
  class RO {
    constructor(cb) { this.cb = cb; }
    observe() {}
    disconnect() { disconnected.push(this); }
  }
  let reads = 0;
  const bar = { isConnected: true, getBoundingClientRect: () => { reads += 1; return { bottom: 48 }; } };
  const doc = { querySelector: (sel) => (sel === ".rm-topbar" ? bar : null), defaultView: { ResizeObserver: RO } };
  assert.equal(topbarOffset(doc), 48);
  assert.equal(topbarOffset(doc), 48);
  assert.equal(reads, 1);
  disposeTopbarCache();
  assert.equal(disconnected.length, 1, "observer disconnected on dispose");
  assert.equal(topbarOffset(doc), 48, "reads again after dispose");
  assert.equal(reads, 2);
  disposeTopbarCache();
  assert.equal(disconnected.length, 2);
});
