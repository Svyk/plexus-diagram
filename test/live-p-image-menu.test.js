// LIVE-P: an image card's picture fills the card, so a right-click on it must open the card menu (Lift onto board…,
// Print, …). Links and pictures inside other cards keep the browser's menu.
import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const BOARD = "Brd2wXe5a";
const IMAGE = "Img4nQr8s";
const NOTE = "noteCard1";
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const item = (uid, string, plexus, order) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": { ":plexus": plexus }, ":block/children": [] });

function mount() {
  const stub = createDomStub();
  const restore = stub.install();
  stub.localStorage.setItem(`plexus-diagram:vp:Svy:${BOARD}`, JSON.stringify({ x: 0, y: 0, zoom: 1 }));
  const board = buildBoard({
    ":block/uid": BOARD,
    ":block/string": "{{[[diagram]]:Tea}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      item(IMAGE, "![Sheet](https://example.com/sheet.png)", { ":x": 40, ":y": 40, ":w": 280, ":h": 360 }, 0),
      item(NOTE, "Steep for two minutes", { ":x": 400, ":y": 40, ":w": 200, ":h": 100 }, 1),
    ],
  });
  const handlers = new Map();
  const session = {
    uid: BOARD, board, rects: worldRects(board), links: [], coveredEdges: new Set(), busy: false, mutations: [],
    on(name, fn) { if (!handlers.has(name)) handlers.set(name, new Set()); handlers.get(name).add(fn); return () => handlers.get(name).delete(fn); },
    emit(name, payload) { for (const fn of [...(handlers.get(name) || [])]) fn(payload); },
    release() {}, setLinkMode() {},
  };
  const host = {
    graph: "Svy", renderString(el, string) { el.textContent = string; }, renderBlock() {}, renderPage() {}, unmount() {},
    pagePreview: () => ({ uid: "pg", exists: true, blocks: [] }), pullTree: () => [], blockString: () => null, pageUid: () => null,
    openBlock() {}, openInSidebar() {}, searchPages: () => [], searchBlocks: () => [], related: () => [], cardStringForUid: (uid) => `((${uid}))`,
    async group(fn) { return fn(); },
  };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "live" });
  const flush = async () => { stub.flushFrames(); await tick(); stub.flushIdle(); stub.flushFrames(); };
  return { stub, restore, view, flush, root: view.root };
}

const pictureIn = (f, uid) => {
  const shell = f.root.querySelector(`[data-uid="${uid}"]`);
  assert.ok(shell, uid);
  let body = shell.querySelector(".pxd-item__body");
  if (!body) { body = f.stub.document.createElement("div"); body.className = "pxd-item__body"; shell.append(body); }
  let img = body.querySelector("img");
  if (!img) { img = f.stub.document.createElement("img"); img.className = "rm-inline-img"; body.append(img); }
  return img;
};
const menuIds = (f) => [...f.root.querySelectorAll(".pxd-menu__item")].map((row) => row.dataset.id);

test("a right-click on an image card's picture opens the card menu", async () => {
  const f = mount();
  try {
    await f.flush();
    const ev = f.stub.dispatch(pictureIn(f, IMAGE), "contextmenu", { button: 2, clientX: 120, clientY: 120 });
    assert.equal(ev.defaultPrevented, true, "the card menu replaces the browser's");
    assert.equal(f.view.state().menuOpen, true);
    assert.ok(menuIds(f).includes("duplicate-ref"), menuIds(f).join(", "));
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("a picture inside a text card still keeps the browser's menu", async () => {
  const f = mount();
  try {
    await f.flush();
    const ev = f.stub.dispatch(pictureIn(f, NOTE), "contextmenu", { button: 2, clientX: 480, clientY: 80 });
    assert.equal(ev.defaultPrevented, false);
    assert.equal(f.view.state().menuOpen, false);
  } finally {
    f.view.dispose();
    f.restore();
  }
});
