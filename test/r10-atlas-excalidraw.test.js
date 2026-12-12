// R10 X1: Excalidraw drawings (roam-plexus) in the Plexus Diagrams map: an Excalidraw chip and root region, search over
// drawing names, page titles and texts, open through roam-plexus, no board actions and no graph writes on a drawing.
import test from "node:test";
import assert from "node:assert/strict";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createAtlasView } from "../src/view/atlas-view.js";
import { layoutAtlas } from "../src/model/atlas-layout.js";
import { createPlexusLibrary } from "../src/host/roam-plexus.js";
import { drawingCoverKey, drawingRows } from "../src/model/plexus-library.js";

const MINI = {
  count: 1, aspect: 5 / 3, empty: false, bounds: { x: 0, y: 0, w: 100, h: 60 },
  rects: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.2, type: "card", kind: "block", color: null, title: "Card" }],
  edges: [],
};
const INSETS = { top: 40, right: 0, bottom: 0, left: 200 };

function entry(uid, extra = {}) {
  return { uid, title: `Name ${uid}`, kind: "plexus", pageUid: "pg", pageTitle: "Page", orderPath: [0], mini: MINI, miniState: "full", cards: 3, boards: 0, parent: null, ...extra };
}

function makeIndex(list) {
  const calls = [];
  return {
    calls,
    list,
    entries: () => list,
    get: (uid) => list.find((e) => e.uid === uid) || null,
    version: () => 1,
    subscribe() { return () => {}; },
    refresh() { calls.push(["refresh"]); return Promise.resolve(); },
    ensureMinis(uids) { calls.push(["ensureMinis", uids.slice()]); },
  };
}

const ROWS = [
  { uid: "d-old", name: "Old sketch", pageTitle: "Garden", edited: 1000, texts: ["compost bins"] },
  { uid: "d-new", name: "Swing plane", pageTitle: "Golf", edited: 3000, texts: ["club path"] },
  { uid: "d-mid", name: "Floor plan", pageTitle: "House", edited: 2000, texts: ["kitchen island"] },
];

function fakePlexus({ rows = ROWS, available = true, deferList = false, peek = null } = {}) {
  const calls = [];
  const listeners = new Set();
  let avail = available;
  let release = null;
  const rec = (name) => (...args) => { calls.push([name, ...args]); };
  const px = {
    calls,
    setAvailable(v) { avail = v; },
    emit() { for (const fn of [...listeners]) fn(); },
    release() { release?.(); },
    available: () => avail,
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    drawings() {
      calls.push(["drawings"]);
      if (!avail) return Promise.resolve([]);
      if (deferList) return new Promise((resolve) => { release = () => resolve(rows.slice()); });
      return Promise.resolve(rows.slice());
    },
    find() { calls.push(["find"]); return Promise.resolve([]); },
    cover: {
      peek: (key) => { calls.push(["peek", key]); return peek ? peek(key) : Promise.resolve(null); },
      make: (key) => { calls.push(["make", key]); return Promise.resolve({ src: `data:image/png;base64,${key}` }); },
      cancel: () => { calls.push(["cancel"]); },
    },
    open: (uid, opts) => { calls.push(["open", uid, opts]); return true; },
    dispose: () => { calls.push(["dispose"]); },
    create: rec("create"),
    execute: rec("execute"),
    drawingsOn: rec("drawingsOn"),
    readDrawing: rec("readDrawing"),
  };
  return px;
}

class FakeImage {
  constructor() { this.complete = false; this.naturalWidth = 0; this.naturalHeight = 0; }
  set src(v) {
    this._src = v;
    this.complete = true;
    this.naturalWidth = 160;
    this.naturalHeight = 100;
    Promise.resolve().then(() => this.onload?.());
  }
  get src() { return this._src; }
}

function setup({ list = null, plexus = undefined, actions = null, width = 1400, height = 900, onLeaveFor = undefined } = {}) {
  const stub = createDomStub({ width, height });
  const restore = stub.install();
  const doc = stub.document;
  const win = stub.window;
  win.Image = FakeImage;
  const mount = doc.createElement("div");
  doc.body.append(mount);
  const index = makeIndex(list || [entry("a"), entry("b", { orderPath: [1] }), entry("c", { orderPath: [2], pageUid: "pg2", pageTitle: "Second" })]);
  const log = [];
  const cb = (name) => (...args) => log.push([name, ...args]);
  let made = 0;
  const factory = plexus === undefined ? undefined : plexus === null ? null : () => { made += 1; return plexus; };
  const view = createAtlasView({
    doc, win, mount,
    insets: () => INSETS,
    index,
    actions,
    getRecent: () => [],
    flags: { atlasMotion: false },
    onOpen: cb("open"), onOpenSidebar: cb("sidebar"), onGoTo: cb("goto"), onOpenPage: cb("page"), onNew: cb("new"),
    onConvert: cb("convert"), onCopyRef: cb("copyref"), onClose: cb("close"), onRename: cb("rename"), onDelete: cb("delete"),
    ...(factory !== undefined ? { plexus: factory } : {}),
    ...(onLeaveFor !== undefined ? { onLeaveFor } : {}),
  });
  const root = mount.querySelector(".pxd-atlas");
  const canvas = root.querySelector(".pxd-atlas__canvas");
  const ops = () => canvas.__ctx?.ops || [];
  const texts = () => ops().filter((o) => o[0] === "fillText").map((o) => o[2]);
  const at = (rect, fx = 0.5, fy = 0.4) => ({ clientX: rect.left + rect.x + rect.w * fx, clientY: rect.top + rect.y + rect.h * fy });
  const fire = (target, type, init = {}) => stub.dispatch(target, type, { button: 0, ...init });
  const key = (k, init = {}, target = doc.body) => stub.dispatch(target, "keydown", { key: k, ...init });
  const chipEl = () => Array.from(root.querySelectorAll(".pxd-atlas__chip")).find((b) => b.dataset?.region === "region:excalidraw") || null;
  const count = () => root.querySelector(".pxd-atlas__count").textContent;
  return { stub, doc, win, index, log, view, root, canvas, ops, texts, at, fire, key, chipEl, count, restore, made: () => made };
}

const flush = async (t, n = 6) => {
  for (let i = 0; i < n; i += 1) {
    t.stub.flushTimers();
    t.stub.flushFrames();
    await Promise.resolve();
    await Promise.resolve();
  }
};
const click = (t, rect, init = {}) => {
  t.fire(t.canvas, "pointerdown", { ...t.at(rect, 0.5, 0.5), ...init });
  t.fire(t.canvas, "pointerup", { ...t.at(rect, 0.5, 0.5), ...init });
};
const shown = (node) => Boolean(node) && node.style.display !== "none";
const WRITES = ["create", "execute", "drawingsOn", "readDrawing"];
const noWrites = (px) => assert.deepEqual(px.calls.filter((c) => WRITES.includes(c[0])), []);

test("layout: the Excalidraw region comes after Pages, its tiles are drawings newest first and not board tiles", () => {
  const rows = [...ROWS].sort((a, b) => b.edited - a.edited);
  const out = layoutAtlas([entry("a"), entry("c", { pageUid: "pg2", pageTitle: "Second" })], { drawings: rows });
  const region = out.byId.get("region:excalidraw");
  assert.ok(region, "the region is laid out");
  assert.equal(region.title, "Excalidraw");
  const pages = out.byId.get("region:pages");
  assert.ok(pages);
  assert.ok(out.nodes.indexOf(region) > out.nodes.indexOf(pages), "after Pages in the node order");
  const tiles = out.nodes.filter((n) => n.role === "drawing");
  assert.deepEqual(tiles.map((n) => n.uid), ["d-new", "d-mid", "d-old"]);
  for (const n of tiles) {
    assert.equal(n.type, "tile");
    assert.equal(n.id, `drawing:${n.uid}`);
    assert.equal(out.tileOf.has(n.uid), false, "never a board tile");
  }
  assert.equal(tiles[0].title, "Swing plane");
  assert.equal(tiles[0].label, "Golf");
  assert.ok(out.bounds.h >= region.rect.y + region.rect.h - 0.01);
  assert.equal(layoutAtlas([entry("a")], { drawings: [] }).byId.has("region:excalidraw"), false);
  const only = layoutAtlas([], { drawings: rows });
  assert.ok(only.byId.has("region:excalidraw"), "drawings alone still lay out");
});

test("region and chip show with three drawings, newest first; the chip jumps to the region", async () => {
  const px = fakePlexus();
  const t = setup({ plexus: px });
  try {
    t.view.show({});
    await flush(t);
    assert.ok(t.view.nodeScreenRect("region:excalidraw"), "the region is on the map");
    const chip = t.chipEl();
    assert.ok(chip, "an Excalidraw chip");
    assert.equal(chip.textContent, "Excalidraw");
    assert.ok(shown(chip));
    const chips = Array.from(t.root.querySelectorAll(".pxd-atlas__chip")).map((b) => b.textContent);
    assert.ok(chips.indexOf("Excalidraw") > chips.indexOf("Pages"), "after Pages");
    const r = (uid) => t.view.nodeScreenRect(`drawing:${uid}`);
    const order = ["d-new", "d-mid", "d-old"].map(r);
    assert.ok(order.every(Boolean));
    assert.ok(order[0].x < order[1].x && order[1].x < order[2].x, "newest first in the row");
    assert.ok(t.texts().includes("Swing plane") || t.texts().some((s) => s.includes("Swing")), "drawing names drawn");
    const before = t.view.stats().camera;
    t.fire(chip, "click");
    await flush(t);
    const after = t.view.stats().camera;
    assert.notDeepEqual(before, after, "the chip moves the camera to the region");
    noWrites(px);
    assert.equal(t.made(), 1, "one adapter");
  } finally { t.restore(); }
});

test("without roam-plexus: no region, no chip, no list call, nothing thrown; it comes and goes with onChange", async () => {
  const px = fakePlexus({ available: false });
  const t = setup({ plexus: px });
  try {
    t.view.show({});
    await flush(t);
    assert.equal(t.view.nodeScreenRect("region:excalidraw"), null);
    assert.ok(!shown(t.chipEl()));
    assert.deepEqual(px.calls.filter((c) => c[0] !== "cancel"), [], "no list, cover or open call");
    assert.equal(t.count(), "3 diagrams");
    px.setAvailable(true);
    px.emit();
    await flush(t);
    assert.ok(t.view.nodeScreenRect("region:excalidraw"), "roam-plexus loaded: the region appears");
    assert.ok(shown(t.chipEl()));
    px.setAvailable(false);
    px.emit();
    await flush(t);
    assert.equal(t.view.nodeScreenRect("region:excalidraw"), null, "unloaded: gone");
    assert.ok(!shown(t.chipEl()));
  } finally { t.restore(); }
});

test("the real adapter gated off (interop off) makes zero RoamPlexus and graph calls", async () => {
  const touched = [];
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  try {
    const win = stub.window;
    win.RoamPlexus = new Proxy({}, { get(_, k) { touched.push(String(k)); return () => null; } });
    const host = { q: () => { touched.push("q"); return []; }, pullMany: () => { touched.push("pull"); return []; } };
    const mount = stub.document.createElement("div");
    stub.document.body.append(mount);
    const view = createAtlasView({
      doc: stub.document, win, mount, insets: () => INSETS, index: makeIndex([entry("a")]), flags: { atlasMotion: false },
      plexus: () => createPlexusLibrary({ win, host, setting: () => false, idle: (fn) => { fn(); return () => {}; } }),
    });
    view.show({});
    for (let i = 0; i < 6; i += 1) { stub.flushTimers(); stub.flushFrames(); await Promise.resolve(); }
    assert.deepEqual(touched, []);
    assert.equal(mount.querySelector(".pxd-atlas__count").textContent, "1 diagram");
    view.destroy();
  } finally { restore(); }
});

test("no plexus option: the map is as before", async () => {
  const t = setup();
  try {
    t.view.show({});
    await flush(t);
    assert.equal(t.view.nodeScreenRect("region:excalidraw"), null);
    assert.ok(!shown(t.chipEl()));
    assert.equal(t.count(), "3 diagrams");
  } finally { t.restore(); }
});

test("search matches drawing names, page titles and drawing texts; the count adds drawings", async () => {
  const px = fakePlexus();
  const t = setup({ plexus: px, list: [entry("a", { title: "Golf swing" }), entry("b", { title: "Reading", orderPath: [1] })] });
  try {
    t.view.show({});
    await flush(t);
    assert.equal(t.count(), "2 diagrams · 3 drawings");
    const search = t.root.querySelector(".pxd-atlas__search");
    const type = (q) => { search.value = q; t.fire(search, "input"); };
    type("swing");
    assert.equal(t.count(), "1 of 2 · 1 of 3 drawings", "board title and drawing name");
    assert.deepEqual([...t.view.stats().drawMatches].sort(), ["d-new"]);
    type("house");
    assert.deepEqual([...t.view.stats().drawMatches], ["d-mid"], "by page title");
    assert.equal(t.count(), "0 of 2 · 1 of 3 drawings");
    type("compost");
    assert.deepEqual([...t.view.stats().drawMatches], ["d-old"], "by drawing text");
    type("KITCHEN isl");
    assert.deepEqual([...t.view.stats().drawMatches], ["d-mid"], "same word rules as boards: case-free, every word");
    type("zzz");
    assert.equal(t.view.stats().drawMatches.size, 0);
    t.fire(search, "keydown", { key: "Escape" });
    assert.equal(t.view.stats().drawMatches, null);
    assert.equal(t.count(), "2 diagrams · 3 drawings");
    type("compost");
    t.fire(search, "keydown", { key: "Enter" });
    assert.deepEqual(px.calls.filter((c) => c[0] === "open"), [["open", "d-old", { sidebar: false }]], "Enter opens the matching drawing");
    assert.equal(t.log.filter((l) => l[0] === "open").length, 0, "not as a board");
  } finally { t.restore(); }
});

// R10 F1-3: the rows roam-plexus's adapter hands the map come from drawingRows; they must keep the drawing's texts.
test("F1-3: search finds a drawing whose only match is a word inside it, on rows built by drawingRows", async () => {
  const rows = drawingRows([[{
    ":block/uid": "dtext0001",
    ":block/string": "{{[[excalidraw]]}} {{-: Text elements in drawing: Bloom filter; hash ring}}",
    ":edit/time": 5000,
    ":block/page": { ":node/title": "Sketches", ":block/uid": "p-sketches" },
    ":block/children": [{ ":block/uid": "dname001", ":block/string": "Name:: Data structures" }],
  }]]);
  assert.deepEqual(rows[0].texts, ["Bloom filter", "hash ring"], "the texts stay on the row");
  const px = fakePlexus({ rows });
  const t = setup({ plexus: px, list: [entry("a", { title: "Golf swing" })] });
  try {
    t.view.show({});
    await flush(t);
    const search = t.root.querySelector(".pxd-atlas__search");
    search.value = "bloom";
    t.fire(search, "input");
    assert.deepEqual([...t.view.stats().drawMatches], ["dtext0001"], "found by a word inside the drawing");
    search.value = "hash ring";
    t.fire(search, "input");
    assert.deepEqual([...t.view.stats().drawMatches], ["dtext0001"]);
  } finally { t.restore(); }
});

test("click opens a drawing through roam-plexus and leaves the map; Shift opens it in the sidebar and stays", async () => {
  const px = fakePlexus();
  const leaves = [];
  const t = setup({ plexus: px, onLeaveFor: (go) => { leaves.push("leave"); go(); } });
  try {
    t.view.show({});
    await flush(t);
    click(t, t.view.nodeScreenRect("drawing:d-mid"), { shiftKey: true });
    assert.deepEqual(px.calls.filter((c) => c[0] === "open"), [["open", "d-mid", { sidebar: true }]]);
    assert.deepEqual(leaves, [], "the sidebar open keeps the map");
    await flush(t);
    click(t, t.view.nodeScreenRect("drawing:d-new"));
    assert.deepEqual(px.calls.filter((c) => c[0] === "open").at(-1), ["open", "d-new", { sidebar: false }]);
    assert.deepEqual(leaves, ["leave"], "a main open leaves the map the way a board open does");
    assert.equal(t.log.filter((l) => ["open", "sidebar", "goto"].includes(l[0])).length, 0, "no board callbacks");
    noWrites(px);
  } finally { t.restore(); }
});

test("without onLeaveFor a main open closes the map", async () => {
  const px = fakePlexus();
  const t = setup({ plexus: px });
  try {
    t.view.show({});
    await flush(t);
    click(t, t.view.nodeScreenRect("drawing:d-new"));
    assert.deepEqual(px.calls.filter((c) => c[0] === "open"), [["open", "d-new", { sidebar: false }]]);
    assert.deepEqual(t.log.filter((l) => l[0] === "close"), [["close"]]);
  } finally { t.restore(); }
});

test("a drawing tile's menu has Open and Open in sidebar only; F2, drag and Delete do nothing to it", async () => {
  const seen = [];
  const actions = { canDrop: (...a) => { seen.push(["canDrop", ...a]); return { ok: true, label: "ok" }; }, move: async (...a) => { seen.push(["move", ...a]); return { ok: true }; } };
  const px = fakePlexus();
  const t = setup({ plexus: px, actions });
  try {
    t.view.show({});
    await flush(t);
    const r = t.view.nodeScreenRect("drawing:d-new");
    t.fire(t.canvas, "contextmenu", t.at(r));
    const labels = Array.from(t.root.querySelectorAll(".pxd-atlas__menu-item")).map((b) => b.textContent);
    assert.deepEqual(labels, ["Open", "Open in sidebar"]);
    const side = Array.from(t.root.querySelectorAll(".pxd-atlas__menu-item")).find((b) => b.textContent === "Open in sidebar");
    t.fire(side, "click");
    assert.deepEqual(px.calls.filter((c) => c[0] === "open"), [["open", "d-new", { sidebar: true }]]);
    t.key("F2");
    t.key("Delete");
    assert.equal(t.log.filter((l) => l[0] === "rename" || l[0] === "delete").length, 0);
    // A drag from the drawing onto a page container pans; no move is asked for.
    const to = t.view.nodeScreenRect("page:pg") || t.view.nodeScreenRect("region:pages");
    t.fire(t.canvas, "pointerdown", t.at(r, 0.5, 0.5));
    t.fire(t.win, "pointermove", t.at(to, 0.5, 0.5));
    t.fire(t.win, "pointerup", t.at(to, 0.5, 0.5));
    await flush(t);
    assert.deepEqual(seen, []);
    assert.equal(t.log.filter((l) => l[0] !== "close").length, 0, "no board callback at all");
    noWrites(px);
  } finally { t.restore(); }
});

test("the map paints its boards before the drawing list arrives, and the list is read after the paint", async () => {
  const px = fakePlexus({ deferList: true });
  const t = setup({ plexus: px });
  try {
    t.view.show({});
    assert.ok(t.texts().some((s) => s.includes("Name a")), "boards painted inside show");
    assert.deepEqual(px.calls, [], "nothing asked of roam-plexus before the paint");
    assert.equal(t.view.nodeScreenRect("region:excalidraw"), null);
    await flush(t);
    assert.deepEqual(px.calls.filter((c) => c[0] === "drawings").length, 1, "one list call");
    assert.equal(t.view.nodeScreenRect("region:excalidraw"), null, "still waiting");
    assert.ok(t.view.tileScreenRect("a"), "the boards are there");
    px.release();
    await flush(t);
    assert.ok(t.view.nodeScreenRect("region:excalidraw"), "the region appears when the list arrives");
  } finally { t.restore(); }
});

test("covers are asked for only for drawing tiles on screen, and a hide cancels the rest", async () => {
  const rows = Array.from({ length: 40 }, (_, i) => ({ uid: `d${i}`, name: `Drawing ${i}`, pageTitle: "P", edited: 10000 - i, texts: [] }));
  let hold = null;
  const px = fakePlexus({ rows, peek: () => new Promise((resolve) => { hold = () => resolve(null); }) });
  const t = setup({ plexus: px, list: [entry("a")] });
  try {
    t.view.show({});
    await flush(t);
    // Jump to the region (the chip) so some drawing tiles are on screen and many are not.
    t.fire(t.chipEl(), "click");
    await flush(t, 10);
    const onScreen = (uid) => {
      const r = t.view.nodeScreenRect(`drawing:${uid}`);
      return r && r.x + r.w > 0 && r.y + r.h > 0 && r.x < 1200 && r.y < 860;
    };
    const asked = px.calls.filter((c) => c[0] === "peek" || c[0] === "make").map((c) => c[1]);
    assert.ok(asked.length >= 1, "a cover was asked for");
    for (const key of asked) {
      const uid = /^rp:d:([^@]+)@/.exec(key)[1];
      assert.ok(onScreen(uid), `${uid} is on screen`);
      const row = rows.find((x) => x.uid === uid);
      assert.equal(key, drawingCoverKey(uid, row.edited), "keyed like the library");
    }
    const offscreen = rows.filter((r) => !onScreen(r.uid));
    assert.ok(offscreen.length > 0, "the test has tiles off screen");
    const before = px.calls.length;
    t.view.hide();
    assert.ok(px.calls.slice(before).some((c) => c[0] === "cancel"), "the adapter's queue is cancelled");
    hold?.();
    await flush(t, 10);
    assert.equal(px.calls.slice(before).filter((c) => c[0] === "peek" || c[0] === "make").length, 0, "nothing more after the hide");
  } finally { t.restore(); }
});

test("a cover that arrives is drawn on its tile", async () => {
  const px = fakePlexus({ rows: [ROWS[1]] });
  const t = setup({ plexus: px, list: [entry("a")] });
  try {
    t.view.show({});
    await flush(t, 12);
    assert.ok(px.calls.some((c) => c[0] === "make"), "made after an empty peek");
    t.view.hide();
    t.view.show({});
    await flush(t, 4);
    assert.ok(t.ops().some((o) => o[0] === "drawImage" && o[1].startsWith("data:image/png")), "the picture is painted");
  } finally { t.restore(); }
});

test("destroy disposes the one adapter; the adapter is made on first show, not at construction", async () => {
  const px = fakePlexus();
  const t = setup({ plexus: px });
  try {
    assert.equal(t.made(), 0);
    t.view.show({});
    t.view.hide();
    t.view.show({});
    await flush(t);
    assert.equal(t.made(), 1);
    t.view.destroy();
    assert.ok(px.calls.some((c) => c[0] === "dispose"));
  } finally { t.restore(); }
});
