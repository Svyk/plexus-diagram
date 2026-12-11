// R9 B3: the board view makes one roam-plexus adapter, hands it to the library as on.plexus and the picture hook to
// Quick Look, follows the interop setting and disposes it with the board. A real board view on the DOM stub.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const BOARD = "board0001";
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const viewSrc = readFileSync(new URL("../src/view/board-view.js", import.meta.url), "utf8");
const panelSrc = readFileSync(new URL("../src/view/panel.js", import.meta.url), "utf8");
const panelHasPlexus = /on\.plexus/.test(panelSrc);

function fakeSession(board) {
  const handlers = new Map();
  const session = {
    uid: board.uid,
    board,
    rects: worldRects(board),
    links: [],
    coveredEdges: new Set(),
    busy: false,
    on(name, fn) {
      if (!handlers.has(name)) handlers.set(name, new Set());
      handlers.get(name).add(fn);
      return () => handlers.get(name).delete(fn);
    },
    emit(name, payload) { for (const fn of [...(handlers.get(name) || [])]) fn(payload); },
    release() {},
    setLinkMode() {},
    setBoard(next) { session.board = next; session.rects = worldRects(next); },
  };
  for (const name of ["commitMove", "commitRects", "createCard", "addRefCards", "setString"]) {
    session[name] = () => Promise.resolve(`${name}-uid`);
  }
  return session;
}

function fakePlexus() {
  const calls = { thumbnail: [], open: [], execute: 0, create: 0, drawingsOn: 0 };
  return {
    calls,
    api: {
      apiVersion: 10,
      isAvailable: () => true,
      thumbnail: async (uid, opts) => { calls.thumbnail.push([uid, opts]); return null; },
      open: (uid, opts) => { calls.open.push([uid, opts]); },
      execute: () => { calls.execute += 1; },
      create: () => { calls.create += 1; },
      drawingsOn: () => { calls.drawingsOn += 1; },
    },
  };
}

function mount({ settings = { interop: true }, plexus = null } = {}) {
  const stub = createDomStub();
  const restoreDom = stub.install();
  if (plexus) stub.window.RoamPlexus = plexus;
  const restore = () => { delete stub.window.RoamPlexus; restoreDom(); };
  stub.localStorage.setItem(`plexus-diagram:vp:Svy:${BOARD}`, JSON.stringify({ x: 0, y: 0, zoom: 1 }));
  const board = buildBoard({
    ":block/uid": BOARD,
    ":block/string": "{{[[diagram]]:Test}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [],
  });
  const queries = [];
  const host = {
    graph: "Svy",
    renderString(el, string) { el.textContent = string; },
    renderBlock() {},
    renderPage() {},
    unmount() {},
    q: (query) => { queries.push(query); return []; },
    pullMany: () => [],
    pagePreview: () => ({ uid: "pg", exists: true, blocks: [] }),
    pullTree: () => [],
    blockString: () => null,
    pageUid: () => "pgBeta001",
    openBlock() {},
    openInSidebar() {},
    searchPages: () => [],
    searchBlocks: () => [],
    related: () => [],
    cardStringForUid: (uid) => `((${uid}))`,
    blockPageUid: () => "",
    pdfPageUrl: () => "",
    pdfCover: () => ({ title: "", pageUid: "" }),
  };
  const mountEl = stub.document.createElement("div");
  mountEl.className = "pxd-mount";
  stub.document.body.append(mountEl);
  const live = { ...settings };
  const view = mountBoardView({ host, session: fakeSession(board), mountEl, settings: { get: (key) => live[key] }, version: "3.1.0", autofocus: true });
  return { stub, view, restore, queries, live };
}

test("B3: the board view hands one adapter to the library and the picture hook to Quick Look", () => {
  assert.match(viewSrc, /createPlexusLibrary\(\{/);
  assert.match(viewSrc, /\n\s+plexus: libraryPlexus,/, "the library gets on.plexus");
  assert.match(viewSrc, /libraryPicture: \(pic\) =>/, "Quick Look gets on.libraryPicture");
});

test("B3: a fake window.RoamPlexus reaches the library as on.plexus; ready and unload fire its listeners", async () => {
  const px = fakePlexus();
  const f = mount({ plexus: px.api });
  try {
    const lib = f.view.libraryPlexus();
    assert.ok(lib, "the view keeps one adapter");
    assert.equal(lib.available(), true);
    assert.equal(typeof lib.cover.peek, "function");
    assert.equal(typeof lib.cover.busy, "function");
    assert.equal(lib.cover.busy(), false, "an idle board is free");
    let changes = 0;
    lib.onChange(() => { changes += 1; });
    f.stub.dispatch(f.stub.window, "roam-plexus:unload", {});
    assert.equal(changes, 1);
    f.stub.dispatch(f.stub.window, "roam-plexus:ready", {});
    assert.equal(changes, 2);
    assert.equal(px.calls.execute + px.calls.create + px.calls.drawingsOn, 0, "never execute, create or drawingsOn");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("B3: no roam-plexus means an unavailable adapter and no graph query", async () => {
  const f = mount();
  try {
    const lib = f.view.libraryPlexus();
    assert.equal(lib.available(), false);
    assert.deepEqual(await lib.find({ text: "arrow" }), []);
    f.stub.flushTimers();
    await tick();
    assert.equal(f.queries.filter((q) => /excalidraw|Plexus\/Libraries/.test(String(q))).length, 0);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("B3: interop turned off in settings makes the adapter unavailable and tells the library", () => {
  const px = fakePlexus();
  const f = mount({ plexus: px.api });
  try {
    const lib = f.view.libraryPlexus();
    let changes = 0;
    lib.onChange(() => { changes += 1; });
    assert.equal(lib.available(), true);
    const off = { ...f.live, interop: false };
    f.view.setSettings({ get: (key) => off[key] });
    assert.equal(lib.available(), false);
    assert.equal(changes, 1, "the library re-checks its chips");
    const on = { ...f.live, interop: true };
    f.view.setSettings({ get: (key) => on[key] });
    assert.equal(lib.available(), true);
    assert.equal(changes, 2);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("B3: dispose drops the adapter's window listeners", () => {
  const px = fakePlexus();
  const f = mount({ plexus: px.api });
  try {
    const lib = f.view.libraryPlexus();
    let changes = 0;
    lib.onChange(() => { changes += 1; });
    f.view.dispose();
    assert.equal(lib.available(), false);
    f.stub.dispatch(f.stub.window, "roam-plexus:ready", {});
    assert.equal(changes, 0);
  } finally {
    f.restore();
  }
});

test("B3: Space on a library drawing opens Quick Look with roam-plexus's thumbnail, never a Roam render", async () => {
  const px = fakePlexus();
  px.api.thumbnail = async (uid, opts) => { px.calls.thumbnail.push([uid, opts]); return null; };
  const f = mount({ plexus: px.api });
  try {
    const lib = f.view.libraryPlexus();
    const got = await lib.picture({ kind: "drawing", uid: "drw000001" });
    assert.equal(got, null);
    assert.deepEqual(px.calls.thumbnail.map(([uid, o]) => [uid, o.maxWidth, Boolean(o.render)]), [["drw000001", 960, false], ["drw000001", 960, true]]);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("B3: roam-plexus:ready after mount adds the Drawings and Shapes chips", { skip: !panelHasPlexus && "panel without on.plexus (unit B2)" }, async () => {
  const f = mount();
  try {
    f.view.openLibrary();
    await tick();
    assert.equal(f.view.root.querySelector('[data-chip="drawings"]'), null);
    f.stub.window.RoamPlexus = fakePlexus().api;
    f.stub.dispatch(f.stub.window, "roam-plexus:ready", {});
    await tick();
    assert.ok(f.view.root.querySelector('[data-chip="drawings"]'));
    assert.ok(f.view.root.querySelector('[data-chip="shapes"]'));
  } finally {
    f.view.dispose();
    f.restore();
  }
});
