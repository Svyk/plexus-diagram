// WS3 (stress board): title fitting, dock fit, fullscreen placement, snapshot stamps/classes/pairs and displayRects
// keep their output while doing less work per call.
import assert from "node:assert/strict";
import test from "node:test";

import { createGestureUnderlay } from "../src/view/gesture-underlay.js";
import { createChrome } from "../src/view/chrome.js";
import { applyFullscreenChrome } from "../src/view/fullscreen.js";
import { CANVAS_GEN, boardStamp, captureFace, cleanClasses, edgePairOffset, fnv, itemSig } from "../src/model/boardsnap.js";
import { anchorUid, displayRects, worldRects, COLLAPSED_CARD_H, COLLAPSED_SECTION_H, STICKY_HEADER_H } from "../src/model/board.js";
import { noteSpeedFlags } from "../src/settings.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { stopwatch } from "./fixtures/cpu-clock.js";

// ---------------------------------------------------------------- paintTitles

// A canvas context whose text width is additive per character but uneven (like a real proportional font), and that
// records every fillText.
function recordingDoc() {
  const calls = { measures: 0, fills: [] };
  const ctx = {
    font: "600 13px sans-serif",
    setTransform() {}, clearRect() {}, beginPath() {}, fill() {}, stroke() {}, rect() {}, roundRect() {}, moveTo() {}, lineTo() {}, fillRect() {},
    measureText(text) {
      calls.measures += 1;
      const px = Number(/([\d.]+)px/.exec(this.font)?.[1]) || 10;
      let w = 0;
      for (const ch of String(text)) w += ((ch.charCodeAt(0) % 7) + 4) / 10;
      return { width: w * px };
    },
    fillText(text, x, y) { calls.fills.push(`${text}@${Math.round(x)},${Math.round(y)}`); },
  };
  const canvas = { width: 0, height: 0, style: {}, className: "", setAttribute() {}, getContext: () => ctx, remove() {} };
  const doc = { createElement: () => canvas, defaultView: { getComputedStyle: () => ({ getPropertyValue: () => "", fontFamily: "Inter" }) } };
  const world = { firstChild: null, insertBefore() {} };
  const root = { style: { getPropertyValue: () => "" } };
  return { doc, world, root, calls };
}

const WORDS = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "iota", "kappa", "lambda", "mu", "Wonderful", "MMMM", "ill"];
function titledItems(n) {
  const items = [];
  for (let i = 0; i < n; i += 1) {
    const words = [];
    for (let k = 0; k < 2 + (i % 9); k += 1) words.push(WORDS[(i * 7 + k * 3) % WORDS.length]);
    items.push({ uid: `c${i}`, title: words.join(" "), color: i % 3 ? "blue" : "", rect: { x: (i % 40) * 300, y: Math.floor(i / 40) * 200, w: 180 + (i % 5) * 40, h: 150 } });
  }
  return items;
}

function zoomBurst(stepSettle) {
  noteSpeedFlags({ stepSettle });
  const rig = recordingDoc();
  const underlay = createGestureUnderlay({ doc: rig.doc, world: rig.world, root: rig.root });
  const items = titledItems(400);
  const view = { x: -100, y: -100, w: 40 * 300 + 200, h: 10 * 200 + 200 };
  const perStep = [];
  for (let step = 0; step < 12; step += 1) {
    const zoom = 0.34 + step * 0.05;
    rig.calls.fills = [];
    underlay.drawOverview({ items, zoom, look: "map", view });
    perStep.push(rig.calls.fills.join("\n"));
  }
  const stats = underlay.stats();
  underlay.dispose();
  return { measures: rig.calls.measures, statsMeasures: stats.measures, perStep };
}

test("WS3 paintTitles: a zoom burst lays out the same lines with a fraction of the measureText calls", () => {
  try {
    const old = zoomBurst(false);
    const now = zoomBurst(true);
    assert.equal(now.perStep.length, old.perStep.length);
    for (let i = 0; i < old.perStep.length; i += 1) assert.equal(now.perStep[i], old.perStep[i], `step ${i}: same lines`);
    assert.ok(old.perStep[0].includes("…"), "the fixture truncates some titles");
    assert.ok(old.measures > 0);
    assert.ok(now.measures * 10 < old.measures, `measures ${now.measures} vs ${old.measures}`);
    assert.equal(now.statsMeasures, now.measures, "stats() counts the measures");
  } finally {
    noteSpeedFlags({});
  }
});

test("WS3 paintTitles: a later burst at fonts already seen measures nothing", () => {
  try {
    noteSpeedFlags({ stepSettle: true });
    const rig = recordingDoc();
    const underlay = createGestureUnderlay({ doc: rig.doc, world: rig.world, root: rig.root });
    const items = titledItems(200);
    const view = { x: -100, y: -100, w: 13000, h: 2000 };
    for (const zoom of [0.4, 0.5, 0.6]) underlay.drawOverview({ items, zoom, look: "map", view });
    const before = rig.calls.measures;
    for (const zoom of [0.4, 0.5, 0.6]) underlay.drawOverview({ items, zoom, look: "map", view });
    assert.equal(rig.calls.measures, before);
    underlay.dispose();
  } finally {
    noteSpeedFlags({});
  }
});

test("WS3 paintTitles: text with combining marks or emoji is measured, not estimated", () => {
  const run = (stepSettle) => {
    noteSpeedFlags({ stepSettle });
    const rig = recordingDoc();
    const underlay = createGestureUnderlay({ doc: rig.doc, world: rig.world, root: rig.root });
    const items = [
      { uid: "a", title: "Café notes with a long tail of words to wrap", rect: { x: 0, y: 0, w: 160, h: 120 } },
      { uid: "b", title: "Plan \u{1F680} launch day checklist and more", rect: { x: 200, y: 0, w: 160, h: 120 } },
    ];
    underlay.drawOverview({ items, zoom: 0.5, look: "map", view: { x: 0, y: 0, w: 600, h: 400 } });
    underlay.dispose();
    return rig.calls.fills.join("\n");
  };
  try {
    assert.equal(run(true), run(false));
  } finally {
    noteSpeedFlags({});
  }
});

// ---------------------------------------------------------------- fitDock

function dockRig(width) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root pxd-root--docked pxd-root--dock-bottom";
  stub.document.body.append(root);
  const frames = [];
  const chrome = createChrome({
    doc: stub.document,
    root,
    version: "1",
    settings: { "dock-position": "bottom" },
    timers: { later: () => () => {}, frame: (fn) => { frames.push(fn); return () => {}; } },
    on: {},
  });
  const palette = root.querySelector(".pxd-palette");
  palette._rect = { left: 0, top: 0, width, height: 50, right: width, bottom: 50 };
  const buttons = root.querySelectorAll(".pxd-dock__btn");
  for (const b of buttons) b._rect = { left: 0, top: 0, width: 36, height: 36, right: 36, bottom: 36 };
  const reads = { palette: 0, buttons: 0 };
  const countReads = (node, key, names) => {
    for (const name of names) {
      const desc = Object.getOwnPropertyDescriptor(node, name);
      if (!desc?.get) continue;
      Object.defineProperty(node, name, { configurable: true, get() { reads[key] += 1; return desc.get.call(this); } });
    }
  };
  countReads(palette, "palette", ["clientWidth", "offsetWidth", "clientHeight", "offsetHeight"]);
  for (const b of buttons) countReads(b, "buttons", ["offsetWidth", "offsetHeight", "offsetLeft", "offsetTop"]);
  const runFrames = () => { while (frames.length) frames.shift()(); };
  const fireResize = () => {
    for (const o of stub.observers) if (o.constructor?.name === "StubObserver" && o.active) o.cb([]);
  };
  return { stub, restore, root, chrome, palette, reads, runFrames, fireResize };
}

test("WS3 fitDock: a scheduled pass with nothing changed reads no layout; a tool switch or resize measures again", () => {
  const f = dockRig(1000);
  try {
    f.chrome.toolbar.layoutDock();
    f.fireResize();
    f.runFrames();
    assert.ok(f.reads.palette > 0, "the first passes measure");
    f.reads.palette = 0;
    f.reads.buttons = 0;
    f.chrome.toolbar.setTool("select", false);
    f.runFrames();
    f.chrome.toolbar.scheduleDock();
    f.runFrames();
    assert.deepEqual(f.reads, { palette: 0, buttons: 0 }, "unchanged dock: no reads");
    const switched = [...f.root.querySelectorAll(".pxd-dock__btn")].map((b) => b.getAttribute("data-tool")).find((id) => id && id !== "select");
    f.chrome.toolbar.setTool(switched, false);
    f.runFrames();
    assert.ok(f.reads.palette > 0 && f.reads.buttons > 0, "a new active tool is measured");
    f.reads.palette = 0;
    f.fireResize();
    f.runFrames();
    assert.ok(f.reads.palette > 0, "a resize measures again");
  } finally { f.chrome.dispose(); f.restore(); }
});

test("WS3 fitDock: a refit after a resize uses the cached tool sizes (only the active tool's box is read)", () => {
  const f = dockRig(1000);
  try {
    f.chrome.toolbar.layoutDock();
    f.fireResize();
    f.runFrames();
    f.palette._rect = { left: 0, top: 0, width: 330, height: 50, right: 330, bottom: 50 };
    f.reads.buttons = 0;
    f.fireResize();
    f.runFrames();
    assert.ok(f.root.querySelector(".pxd-dock__more"), "the narrow dock overflows");
    assert.ok(f.palette.classList.contains("pxd-palette--tight"));
    const tools = f.root.querySelectorAll(".pxd-dock__btn").length;
    assert.ok(tools > 8);
    assert.ok(f.reads.buttons > 0 && f.reads.buttons <= 4, `the active tool's box only, not ${tools} tool sizes (${f.reads.buttons} reads)`);
    f.palette._rect = { left: 0, top: 0, width: 1000, height: 50, right: 1000, bottom: 50 };
    f.fireResize();
    f.runFrames();
    assert.equal(f.root.querySelector(".pxd-dock__more"), null, "wide again: no … button");
    assert.equal(f.root.querySelectorAll(".pxd-dock__btn--overflow").length, 0);
    assert.ok(!f.palette.classList.contains("pxd-palette--tight"));
  } finally { f.chrome.dispose(); f.restore(); }
});

test("WS3 minimap: each draw bumps the canvas draw generation", () => {
  const f = dockRig(1000);
  try {
    const canvas = f.root.querySelector(".pxd-minimap__canvas");
    const board = { order: ["a"], items: new Map([["a", { uid: "a", type: "card" }]]) };
    const rects = new Map([["a", { x: 0, y: 0, w: 100, h: 60 }]]);
    f.chrome.minimap.update({ board, rects, vp: { x: 0, y: 0, zoom: 1 }, size: { width: 800, height: 600 } });
    const first = canvas[CANVAS_GEN];
    assert.equal(typeof first, "number");
    f.chrome.minimap.update({ board, rects, vp: { x: 10, y: 0, zoom: 1 }, size: { width: 800, height: 600 } });
    assert.equal(canvas[CANVAS_GEN], first + 1);
  } finally { f.chrome.dispose(); f.restore(); }
});

// ---------------------------------------------------------------- fullscreen

function fsRig() {
  const reads = [];
  const rect = { article: { top: 50, left: 240, right: 1000, bottom: 700 } };
  const node = (name, r) => ({ getBoundingClientRect() { reads.push(name); return r(); } });
  const topbar = node("topbar", () => ({ bottom: 48 }));
  const article = node("article", () => rect.article);
  const root = {
    body: { classList: { toggle() {}, contains: () => false } },
    defaultView: { innerWidth: 1000, innerHeight: 700 },
    querySelector: (sel) => (sel === ".rm-topbar" ? topbar : sel === ".rm-article-wrapper" ? article : null),
  };
  const writes = [];
  const values = {};
  const style = new Proxy(values, { set(t, k, v) { writes.push(k); t[k] = v; return true; } });
  const mount = { classList: { toggle() {} }, style };
  const ros = [];
  const mos = [];
  const frames = [];
  const prev = { RO: globalThis.ResizeObserver, MO: globalThis.MutationObserver, raf: globalThis.requestAnimationFrame, caf: globalThis.cancelAnimationFrame };
  globalThis.ResizeObserver = class { constructor(cb) { this.cb = cb; ros.push(this); } observe() {} disconnect() {} };
  globalThis.MutationObserver = class { constructor(cb) { this.cb = cb; mos.push(this); } observe() {} disconnect() {} };
  let nextId = 1;
  globalThis.requestAnimationFrame = (fn) => { const id = nextId++; frames.push({ id, fn }); return id; };
  globalThis.cancelAnimationFrame = (id) => { const i = frames.findIndex((f) => f.id === id); if (i >= 0) frames.splice(i, 1); };
  const frame = () => { const batch = frames.splice(0); for (const f of batch) f.fn(); };
  const restore = () => {
    globalThis.ResizeObserver = prev.RO;
    globalThis.MutationObserver = prev.MO;
    globalThis.requestAnimationFrame = prev.raf;
    globalThis.cancelAnimationFrame = prev.caf;
  };
  return { root, mount, values, reads, writes, ros, mos, frames, frame, rect, restore };
}

test("WS3 fullscreen: an observer callback with nothing moved writes no style", () => {
  const f = fsRig();
  try {
    const stop = applyFullscreenChrome(f.mount, true, f.root);
    assert.deepEqual(f.reads, [], "nothing read at mount (POL-5)");
    f.ros[0].cb([]);
    assert.equal(f.values.top, "50px");
    assert.equal(f.values.left, "240px");
    assert.equal(f.values.minHeight, "0px");
    assert.equal(f.writes.length, 7);
    f.writes.length = 0;
    f.ros[0].cb([]);
    f.ros[0].cb([]);
    assert.deepEqual(f.writes, [], "same box: no writes");
    f.rect.article = { top: 50, left: 300, right: 1000, bottom: 700 };
    f.ros[0].cb([]);
    assert.deepEqual(f.writes, ["left"], "only the moved edge is written");
    stop();
  } finally { f.restore(); }
});

test("WS3 fullscreen: class-change bursts share one frame callback, and the mount fallback skips when the observer placed", () => {
  const f = fsRig();
  try {
    const stop = applyFullscreenChrome(f.mount, true, f.root);
    f.ros[0].cb([]);
    f.reads.length = 0;
    // Mount fallback: two frames, and the observer already placed: no read.
    f.frame();
    f.frame();
    assert.deepEqual(f.reads, [], "the observer placed: the fallback reads nothing");
    for (let i = 0; i < 5; i += 1) f.mos[0].cb([]);
    assert.deepEqual(f.reads, [], "with an observer the class change does not read at once");
    assert.equal(f.frames.length, 1, "five class changes, one pending frame");
    f.frame();
    assert.equal(f.frames.length, 1, "one more pass on the next frame");
    f.frame();
    assert.equal(f.frames.length, 0);
    assert.equal(f.reads.filter((r) => r === "article").length, 2, "two passes, one read each");
    stop();
    assert.equal(f.frames.length, 0);
  } finally { f.restore(); }
});

test("WS3 fullscreen: the mount fallback places when the observer never fires", () => {
  const f = fsRig();
  try {
    const stop = applyFullscreenChrome(f.mount, true, f.root);
    f.frame();
    assert.equal(f.values.top, undefined, "the first frame waits for the observer");
    f.frame();
    assert.equal(f.values.top, "50px");
    stop();
  } finally { f.restore(); }
});

test("WS3 fullscreen: without a ResizeObserver it still places at once", () => {
  const f = fsRig();
  try {
    globalThis.ResizeObserver = undefined;
    const stop = applyFullscreenChrome(f.mount, true, f.root);
    assert.equal(f.values.top, "50px");
    f.mos[0].cb([]);
    assert.ok(f.reads.length > 0);
    stop();
  } finally { f.restore(); }
});

// ---------------------------------------------------------------- boardsnap

const naivePairOffset = (board, edge) => {
  for (const other of board.edges.values()) {
    if (other.uid !== edge.uid && other.from === edge.to && other.to === edge.from) return edge.uid < other.uid ? 18 : -18;
  }
  return 0;
};

function edgeBoard(n) {
  const edges = new Map();
  let prev = null;
  for (let i = 0; i < n; i += 1) {
    const uid = `e${String(i).padStart(5, "0")}`;
    // Every fifth edge runs back along the one before it: a reciprocal pair.
    const edge = i % 5 === 0 && prev ? { uid, from: prev.to, to: prev.from } : { uid, from: `n${i % 300}`, to: `n${(i * 13 + 7) % 300}` };
    edges.set(uid, edge);
    prev = edge;
  }
  return { edges };
}

test("WS3 edgePairOffset: same offsets as the per-edge scan, O(edges) on 2,500 edges", () => {
  const board = edgeBoard(2500);
  let pairs = 0;
  for (const e of board.edges.values()) {
    const want = naivePairOffset(board, e);
    if (want) pairs += 1;
    assert.equal(edgePairOffset(board, e), want, e.uid);
  }
  assert.ok(pairs > 10, "the fixture has reciprocal pairs");
  const fresh = edgeBoard(2500);
  const spent = stopwatch();
  for (const e of fresh.edges.values()) edgePairOffset(fresh, e);
  const ms = spent();
  assert.ok(ms < 45, `2,500 edges took ${ms.toFixed(1)} ms`);
  const grown = { edges: new Map(fresh.edges) };
  grown.edges.set("zz", { uid: "zz", from: "n1", to: "n0" });
  grown.edges.set("zy", { uid: "zy", from: "n0", to: "n1" });
  assert.equal(edgePairOffset(grown, grown.edges.get("zz")), naivePairOffset(grown, grown.edges.get("zz")));
});

const oldStamp = (board, rects = null) => {
  const parts = [];
  for (const uid of board.order || board.items.keys()) {
    const item = board.items.get(uid);
    if (!item) continue;
    const r = rects?.get?.(uid) || item;
    parts.push(`${uid}|${r.x},${r.y},${r.w},${r.h}|${item.parentUid ?? ""}|${itemSig(item)}`);
  }
  for (const edge of board.edges?.values?.() || []) parts.push(`e:${edge.uid}|${edge.from}|${edge.to}|${edge.label ?? ""}`);
  return fnv(parts.join("\n"));
};

function stampBoard(n) {
  const items = new Map();
  const order = [];
  for (let i = 0; i < n; i += 1) {
    const uid = `i${i}`;
    order.push(uid);
    items.set(uid, {
      uid, type: i % 30 ? "card" : "section", parentUid: "B", x: i, y: i * 2, w: 200, h: 100, string: `card ${i}`, title: `Card ${i}`,
      color: i % 4 ? "" : "red", content: [{ ":block/string": `kid ${i}`, ":block/children": [{ ":block/string": "grand" }] }],
    });
  }
  return { uid: "B", order, items, edges: edgeBoard(300).edges };
}

test("WS3 boardStamp: same stamp as hashing the joined parts, and it follows in-place edits", () => {
  const board = stampBoard(400);
  const rects = worldRects(board);
  const sigBefore = itemSig(board.items.get("i3"));
  assert.equal(boardStamp(board, rects), oldStamp(board, rects));
  assert.equal(boardStamp(board), oldStamp(board));
  const s1 = boardStamp(board, rects);
  // The typing path patches an item in place.
  board.items.get("i3").string = "card 3 edited";
  assert.notEqual(itemSig(board.items.get("i3")), sigBefore);
  assert.notEqual(boardStamp(board, rects), s1);
  board.items.get("i3").content = [{ ":block/string": "new kid" }];
  const s2 = boardStamp(board, rects);
  board.items.get("i3").content[0][":block/string"] = "newer kid";
  assert.notEqual(boardStamp(board, rects), s2, "a top-level child's string edited in place");
  assert.equal(boardStamp(board, rects), oldStamp(board, rects));
  rects.get("i5").x = 999;
  assert.equal(boardStamp(board, rects), oldStamp(board, rects));
});

test("WS3 itemSig: cached per item, equal to a fresh copy's sig", () => {
  const item = stampBoard(2).items.get("i1");
  const a = itemSig(item);
  assert.equal(itemSig(item), a);
  assert.equal(itemSig({ ...item }), a);
  item.collapsed = true;
  assert.notEqual(itemSig(item), a);
  assert.equal(itemSig(item), itemSig({ ...item }));
});

test("WS3 cleanClasses: cached results match and callers get their own copy", () => {
  const raw = "pxd-item pxd-item--selected pxd-c-blue  bad!name pxd-item--card";
  const a = cleanClasses(raw);
  assert.deepEqual(a, ["pxd-item", "pxd-c-blue", "pxd-item--card"]);
  a.push("mutated");
  const b = cleanClasses(raw);
  assert.deepEqual(b, ["pxd-item", "pxd-c-blue", "pxd-item--card"], "a caller's edit does not reach the cache");
  assert.notEqual(a, b);
  const drop = new Set(["pxd-c-blue"]);
  assert.deepEqual(cleanClasses(raw, drop), ["pxd-item", "pxd-item--selected", "pxd-item--card"], "per drop set");
  drop.add("pxd-item");
  assert.deepEqual(cleanClasses(raw, drop), ["pxd-item--selected", "pxd-item--card"], "a drop set that grew is read again");
  assert.deepEqual(cleanClasses(""), []);
  assert.deepEqual(cleanClasses(null), []);
  const spent = stopwatch();
  for (let i = 0; i < 20000; i += 1) cleanClasses(raw);
  assert.ok(spent() < 200);
});

test("WS3 canvasFace: a canvas with a draw generation is encoded once per draw", () => {
  let encodes = 0;
  const canvas = {
    nodeType: 1, localName: "canvas", width: 120, height: 80,
    getAttribute: (n) => (n === "class" ? "pxd-minimap__canvas" : null),
    toDataURL: () => { encodes += 1; return `data:image/png;base64,QUJD${encodes}`; },
  };
  const face = () => captureFace(canvas, { thumbs: new Map(), canvases: true });
  face();
  face();
  assert.equal(encodes, 2, "no generation: encoded every time");
  canvas[CANVAS_GEN] = 1;
  const a = face();
  const b = face();
  assert.equal(encodes, 3);
  assert.deepEqual(a, b);
  canvas[CANVAS_GEN] = 2;
  face();
  assert.equal(encodes, 4, "a new draw is encoded again");
  canvas.width = 140;
  face();
  assert.equal(encodes, 5, "a resized canvas is encoded again");
});

// ---------------------------------------------------------------- displayRects

// The implementation before WS3, for parity.
function oldDisplayRects(board, stored) {
  const base = stored ?? worldRects(board);
  const out = new Map();
  for (const [uid, r] of base) {
    if (!r || anchorUid(board, uid) !== uid) continue;
    const item = board.items.get(uid);
    const next = item?.type === "section" && item.collapsed
      ? { x: r.x, y: r.y, w: r.w, h: COLLAPSED_SECTION_H }
      : item?.type === "card" && item.collapsed
        ? { x: r.x, y: r.y, w: r.w, h: Math.min(r.h, COLLAPSED_CARD_H) }
        : item?.type === "text" && item.look === "sticky" && item.min
          ? { x: r.x, y: r.y, w: r.w, h: STICKY_HEADER_H }
          : { x: r.x, y: r.y, w: r.w, h: r.h };
    if (item?.type === "text" && item.shape) next.shape = item.shape;
    out.set(uid, next);
  }
  return out;
}

function sectionBoard({ sections = 46, perSection = 34, collapsed = [] } = {}) {
  const items = new Map();
  const add = (item) => items.set(item.uid, item);
  for (let s = 0; s < sections; s += 1) {
    const su = `s${s}`;
    add({ uid: su, type: "section", parentUid: s % 7 === 3 ? "s0" : "B", x: s * 900, y: 0, w: 800, h: 1200, collapsed: collapsed.includes(su) });
    add({ uid: `${su}note`, type: "text", look: "section-note", parentUid: su, x: 10, y: 10, w: 200, h: 30 });
    for (let k = 0; k < perSection; k += 1) {
      const type = k % 11 === 0 ? "text" : "card";
      add({ uid: `${su}c${k}`, type, parentUid: su, x: 20 + (k % 4) * 190, y: 60 + Math.floor(k / 4) * 120, w: 180, h: 100, shape: type === "text" && k % 2 ? "diamond" : undefined });
    }
  }
  add({ uid: "loose", type: "text", look: "sticky", min: true, parentUid: "B", x: -500, y: 0, w: 200, h: 200 });
  return { uid: "B", items, edges: new Map(), order: [...items.keys()] };
}

const asObject = (m) => Object.fromEntries([...m].map(([k, v]) => [k, { ...v }]));

test("WS3 displayRects: same rects as before with no collapsed section and with collapsed ones", () => {
  for (const collapsed of [[], ["s0"], ["s3", "s10", "s0"], ["s5"]]) {
    const board = sectionBoard({ collapsed });
    const stored = worldRects(board);
    assert.deepEqual(asObject(displayRects(board, stored)), asObject(oldDisplayRects(board, stored)), `collapsed ${collapsed}`);
    assert.deepEqual(asObject(displayRects(board)), asObject(oldDisplayRects(board)));
  }
  const board = sectionBoard({ collapsed: ["s0"] });
  const shown = displayRects(board, worldRects(board));
  assert.equal(shown.has("s3"), false, "a section inside a collapsed section is hidden");
  assert.equal(shown.has("s0note"), false, "section notes are never painted");
  assert.equal(shown.get("s0").h, COLLAPSED_SECTION_H);
});

test("WS3 displayRects: the same board and stored rects return the same Map; an in-place change recomputes", () => {
  const board = sectionBoard({ collapsed: ["s2"] });
  const stored = worldRects(board);
  const a = displayRects(board, stored);
  assert.equal(displayRects(board, stored), a, "kept");
  stored.set("s1c1", { ...stored.get("s1c1"), y: 5000 });
  const b = displayRects(board, stored);
  assert.notEqual(b, a);
  assert.equal(b.get("s1c1").y, 5000, "a replaced rect is read");
  stored.get("s1c2").x = -77;
  assert.equal(displayRects(board, stored).get("s1c2").x, -77, "a rect edited in place is read");
  board.items.get("s2").collapsed = false;
  assert.ok(displayRects(board, stored).has("s2c1"), "a section unfolded in place shows its cards");
  board.items.get("s4").collapsed = true;
  assert.equal(displayRects(board, stored).has("s4c1"), false, "a section folded in place hides its cards");
  board.items.get("s6c1").parentUid = "s4";
  assert.equal(displayRects(board, stored).has("s6c1"), false, "a card moved in place into a folded section hides");
  assert.deepEqual(asObject(displayRects(board, stored)), asObject(oldDisplayRects(board, stored)));
  const other = { ...board };
  assert.notEqual(displayRects(other, stored), displayRects(board, stored), "another board object is computed for itself");
});

test("WS3 displayRects: a repeat call on a 1,570-item board is much cheaper than the old walk", () => {
  const board = sectionBoard({ collapsed: ["s9", "s20"] });
  const stored = worldRects(board);
  assert.ok(board.items.size > 1500);
  displayRects(board, stored);
  oldDisplayRects(board, stored);
  const t0 = performance.now();
  for (let i = 0; i < 50; i += 1) oldDisplayRects(board, stored);
  const old = performance.now() - t0;
  const t1 = performance.now();
  for (let i = 0; i < 50; i += 1) displayRects(board, stored);
  const now = performance.now() - t1;
  assert.ok(now * 2 < old, `repeat ${now.toFixed(2)} ms vs old ${old.toFixed(2)} ms`);
});
