// R6 F1b S4: a rest on a map tile or a finder row warms that board's open: its snapshot records read, their pictures
// decoded, the board block read into the host cache. One board at a time, cancelled on leave, no watch, no write.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createBoardWarm } from "../src/board-warm.js";
import { createAtlasShell, HOVER_WARM_MS } from "../src/atlas-shell.js";
import { createAtlasView } from "../src/view/atlas-view.js";
import { createBoardFinder } from "../src/view/board-finder.js";

const tick = () => new Promise((resolve) => setImmediate(resolve));

// A snapshot store that only reads: any other property touched is a failure.
function readOnlySnaps(records, thumbs) {
  const calls = [];
  const target = {
    load: async (key) => { calls.push(["load", key]); return records[key] ?? null; },
    thumb: (key) => { calls.push(["thumb", key]); return thumbs[key] ?? null; },
  };
  const snaps = new Proxy(target, {
    get(obj, prop) {
      if (prop === "then") return undefined;
      assert.ok(prop in obj, `the warm only reads (touched ${String(prop)})`);
      return obj[prop];
    },
  });
  return { snaps, calls };
}

function fakeImage() {
  const made = [];
  class Img {
    constructor() { this.decoded = 0; made.push(this); }
    decode() { this.decoded += 1; return Promise.resolve(); }
  }
  return { Img, made };
}

test("S4 warm: reads both snapshot records, decodes their pictures and reads the board top, with no watch and no write", async () => {
  const { snaps, calls } = readOnlySnaps({ b1: { v: 1, items: [{ uid: "c0", x: 0, y: 0, w: 1, h: 1, thumb: "t1" }] }, "b1@fullscreen": null }, { t1: "data:image/png;base64,AA" });
  const { Img, made } = fakeImage();
  const pulls = [];
  const warm = createBoardWarm({ snaps, prefetch: (uid) => pulls.push(uid), Image: Img });
  await warm.warm("b1");
  assert.deepEqual(calls.filter((c) => c[0] === "load").map((c) => c[1]), ["b1", "b1@fullscreen"]);
  assert.deepEqual(pulls, ["b1"], "one unwatched top read");
  assert.equal(warm.current(), "b1");
  assert.equal(made.length, 1);
});

test("S4 warm: the pictures of the snapshot are decoded once each", async () => {
  const { Img, made } = fakeImage();
  // A table thumb on one card, an image face on another and a cover on a third: three pictures.
  const snap = {
    v: 1,
    items: [
      { uid: "c0", x: 0, y: 0, w: 10, h: 10, thumb: "k-table" },
      { uid: "c1", x: 0, y: 0, w: 10, h: 10, face: { s: "@k-image" } },
      { uid: "c2", x: 0, y: 0, w: 10, h: 10, face: { y: { "--pxd-cover": "@k-cover" } } },
    ],
  };
  const thumbed = [];
  const snaps = {
    load: async (key) => (key === "b1" ? snap : null),
    thumb: (key) => { thumbed.push(key); return `data:image/png;base64,${key}`; },
  };
  const warm = createBoardWarm({ snaps, Image: Img });
  await warm.warm("b1");
  assert.deepEqual(thumbed.sort(), ["k-cover", "k-image", "k-table"]);
  assert.equal(made.length, 3);
  for (const img of made) assert.equal(img.decoded, 1);
  assert.equal(warm.pictures(), 3, "the decoded pictures stay held while the pointer rests");
  warm.cancel();
  assert.equal(warm.pictures(), 0, "leaving drops them");
});

test("S4 warm: another board cancels the one before; null cancels; a cancelled warm decodes nothing more", async () => {
  let release = null;
  const gate = new Promise((resolve) => { release = resolve; });
  const loads = [];
  const snaps = {
    load: async (key) => { loads.push(key); await gate; return { items: [] }; },
    thumb: () => "data:image/png;base64,AA",
  };
  const { Img } = fakeImage();
  const warm = createBoardWarm({ snaps, Image: Img });
  const first = warm.warm("b1");
  warm.warm("b2");
  assert.equal(warm.current(), "b2");
  warm.cancel();
  assert.equal(warm.current(), null);
  release();
  await first;
  await tick();
  assert.deepEqual(loads, ["b1", "b2"], "the fullscreen records of cancelled warms are never read");
  assert.equal(warm.pictures(), 0);
});

test("S4 warm: a warm while the extension is off does nothing", async () => {
  const loads = [];
  const warm = createBoardWarm({ snaps: { load: async (k) => { loads.push(k); return null; }, thumb: () => null }, active: () => false });
  await warm.warm("b1");
  assert.deepEqual(loads, []);
  assert.equal(warm.current(), null);
});

// The shell: a rest of HOVER_WARM_MS on one board starts its warm; moving on or away cancels.
function clock() {
  let t = 0;
  const q = [];
  return {
    later(fn, ms) { const e = { at: t + ms, fn, live: true }; q.push(e); return () => { e.live = false; }; },
    run(ms) { t += ms; for (const e of q.filter((x) => x.live && x.at <= t).sort((a, b) => a.at - b.at)) { e.live = false; e.fn(); } },
  };
}
function shellWith() {
  const stub = createDomStub({ width: 1000, height: 700 });
  const restore = stub.install();
  const c = clock();
  const win = Object.create(stub.window);
  const handles = new Map();
  let hid = 0;
  win.setTimeout = (fn, ms) => { hid += 1; handles.set(hid, c.later(fn, ms)); return hid; };
  win.clearTimeout = (id) => { handles.get(id)?.(); };
  let viewOpts = null;
  let open = false;
  const warms = [];
  const history = { state: null, pushState(s) { history.state = s; }, replaceState(s) { history.state = s; }, back() {}, go() {} };
  const shell = createAtlasShell({
    doc: stub.document,
    win,
    host: { openBlock: () => {}, openPage: () => {}, openInSidebar: () => {} },
    history,
    storage: stub.window.localStorage,
    graph: () => "G",
    settings: () => ({}),
    flags: () => ({}),
    idle: () => () => {},
    warmBoard: (uid) => warms.push(uid),
    factories: {
      index: () => ({ get: (uid) => ({ uid, kind: "plexus" }), prewarm() {}, dispose() {} }),
      actions: () => ({}),
      view: (opts) => { viewOpts = opts; return { show() { open = true; }, hide() { open = false; }, isOpen: () => open, toast: () => ({ update() {}, close() {} }), destroy() {} }; },
    },
  });
  return { restore, shell, c, warms, view: () => viewOpts };
}

test("S4 shell: a 150 ms rest on a tile warms it; a quicker move on, or off the tiles, cancels", () => {
  const t = shellWith();
  try {
    t.shell.open({});
    const hover = t.view().onHoverBoard;
    assert.equal(typeof hover, "function", "the map view reports the tile under the pointer");
    hover("b1");
    t.c.run(HOVER_WARM_MS - 1);
    assert.deepEqual(t.warms.filter(Boolean), [], "not before the rest");
    t.c.run(1);
    assert.deepEqual(t.warms.filter(Boolean), ["b1"]);
    hover("b2");
    assert.equal(t.warms.at(-1), null, "moving on cancels the warm in flight");
    t.c.run(100);
    hover(null);
    t.c.run(500);
    assert.deepEqual(t.warms.filter(Boolean), ["b1"], "b2 never rested long enough");
    hover("b3");
    hover("b3");
    t.c.run(HOVER_WARM_MS);
    assert.deepEqual(t.warms.filter(Boolean), ["b1", "b3"], "one warm per rest");
  } finally { t.shell.dispose(); t.restore(); }
});

test("S4 map view: the tile under the pointer is reported; off the canvas it is null", () => {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  try {
    const doc = stub.document;
    const mount = doc.createElement("div");
    doc.body.append(mount);
    const MINI = { count: 1, aspect: 5 / 3, empty: false, bounds: { x: 0, y: 0, w: 100, h: 60 }, rects: [], edges: [] };
    const list = [{ uid: "root", title: "Board root", kind: "plexus", pageUid: "pg", pageTitle: "Garden", orderPath: [0], mini: MINI, miniState: "full", cards: 3, boards: 0, parent: null }];
    const index = { entries: () => list, get: (uid) => list.find((e) => e.uid === uid) || null, version: () => 1, subscribe: () => () => {}, refresh: () => Promise.resolve(), ensureMinis() {} };
    const hovered = [];
    const view = createAtlasView({
      doc, win: stub.window, mount,
      insets: () => ({ top: 40, right: 0, bottom: 0, left: 0 }),
      watchInsets: () => () => {},
      index,
      getRecent: () => [],
      flags: { atlasMotion: false },
      onHoverBoard: (uid) => hovered.push(uid),
    });
    view.show({ level: "Garden" });
    stub.flushFrames();
    const canvas = mount.querySelector(".pxd-atlas__canvas");
    const r = view.tileScreenRect("root");
    assert.ok(r, "the tile is drawn");
    stub.dispatch(canvas, "pointermove", { clientX: r.left + r.x + r.w / 2, clientY: r.top + r.y + r.h / 2 });
    assert.deepEqual(hovered, ["root"]);
    stub.dispatch(canvas, "pointermove", { clientX: r.left + r.x + r.w / 2 + 2, clientY: r.top + r.y + r.h / 2 });
    assert.deepEqual(hovered, ["root"], "reported once per tile");
    stub.dispatch(mount.querySelector(".pxd-atlas"), "pointermove", { clientX: 5, clientY: 5 });
    assert.deepEqual(hovered, ["root", null]);
    view.destroy?.();
  } finally { restore(); }
});

test("S4 finder: the board row under the pointer is reported; leaving the flyout reports null", () => {
  const stub = createDomStub({});
  const restore = stub.install();
  try {
    const doc = stub.document;
    const anchor = doc.createElement("div");
    anchor._rect = { left: 0, top: 80, right: 230, bottom: 114, width: 230, height: 34 };
    doc.body.append(anchor);
    const entries = [{ uid: "a1", string: "{{[[diagram]]:Swing}}", title: "Swing", kind: "plexus", restored: false, follow: false, pageUid: "p-Home", pageTitle: "Home", day: null, parentUid: "", order: 0, ancestors: [], orderPath: [0], parent: null, root: null, created: 0, edited: 0, mini: null, miniState: "none", stamp: null, cards: null, boards: 0 }];
    const hovered = [];
    const finder = createBoardFinder({
      doc, win: stub.window,
      index: { version: () => 1, entries: () => entries, get: (uid) => entries.find((e) => e.uid === uid) || null, subscribe: () => () => {} },
      storage: stub.window.localStorage,
      graph: () => "G",
      onHoverBoard: (uid) => hovered.push(uid),
    });
    finder.show({ node: anchor });
    const root = finder.root();
    const row = [...root.querySelectorAll(".pxd-finder__row")].find((r) => {
      const id = r.getAttribute("data-id");
      return finder.rows().find((x) => x.id === id)?.kind === "board";
    });
    if (!row) {
      // The flat root: expand the page that holds the board first.
      for (const r of root.querySelectorAll(".pxd-finder__row")) stub.dispatch(r, "click", {});
    }
    const boardRow = [...root.querySelectorAll(".pxd-finder__row")].find((r) => finder.rows().find((x) => x.id === r.getAttribute("data-id"))?.kind === "board");
    assert.ok(boardRow, "a board row is listed");
    stub.dispatch(boardRow, "pointerover", {});
    assert.deepEqual(hovered, ["a1"]);
    stub.dispatch(root, "pointerleave", {});
    assert.deepEqual(hovered, ["a1", null]);
    finder.hide?.();
  } finally { restore(); }
});

test("S4 wiring: the feature warms through board-warm with both snapshot records and no watch", () => {
  const src = readFileSync(new URL("../src/feature.js", import.meta.url), "utf8");
  assert.match(src, /const boardWarm = createBoardWarm\(\{\n\s*snaps: snapStore,\n\s*keys: \(uid\) => \[uid, snapKey\(uid, "fullscreen"\)\],\n\s*prefetch: warmPrefetch\(\{\n\s*enabled: \(\) => speedFlags\(\)\.prefetch !== false,\n\s*idle: \(fn, opts\) => sharedBgBudget\(\)\.idle\(fn, opts\),\n\s*read: \(uid\) => \{ if \(!stopped && active\(\)\) host\.prefetchBoard\?\.\(uid\); \},/);
  assert.match(src, /warmBoard: \(uid\) => warmOpen\(uid\),/);
});

test("Q1-R 3: the warm's board read waits for idle time, is dropped on leave, and is off with the prefetch flag", async () => {
  const { warmPrefetch } = await import("../src/board-warm.js");
  const queued = [];
  const reads = [];
  const idle = (fn, opts) => { const job = { fn, opts, cancelled: false }; queued.push(job); return () => { job.cancelled = true; }; };
  let on = true;
  const prefetch = warmPrefetch({ enabled: () => on, idle, read: (uid) => reads.push(uid) });
  const { snaps } = readOnlySnaps({}, {});
  const w = createBoardWarm({ snaps, prefetch, Image: class {} });
  void w.warm("boardAAA1");
  assert.deepEqual(reads, [], "no read in the hover's own task");
  assert.equal(queued.length, 1, "queued for idle time");
  assert.equal(queued[0].opts.direct, true, "asked for by the user: the gate does not hold it");
  w.cancel();
  assert.equal(queued[0].cancelled, true, "leaving the tile drops the queued read");
  void w.warm("boardBBB1");
  queued[1].fn();
  assert.deepEqual(reads, ["boardBBB1"], "an idle slot reads it");
  w.cancel();
  on = false;
  void w.warm("boardCCC1");
  assert.equal(queued.length, 2, "prefetch off: nothing queued");
  w.cancel();
});
