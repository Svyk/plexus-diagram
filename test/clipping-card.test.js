// A card that refers to a PDF source pin draws the clipping face; other ref cards keep their Roam render.
import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { createItemRenderer } from "../src/view/cards.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const PIN = "{{[[plexus-pin]]: d=pdfblock1 pg=4 f=0.1,0.2,0.5,0.1}} A sentence from the paper";
const card = (uid, string) => ({ ":block/uid": uid, ":block/string": string, ":block/order": 0, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 360, ":h": 200 } }, ":block/children": [], ":block/refs": [] });

function setup(strings) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const mounted = [];
  const queue = [];
  let destroyed = 0;
  const host = {
    renderString(node, s) { node.textContent = s; },
    unmount() {},
    renderBlock(node, uid) { node.textContent = `block ${uid}`; },
    blockString: (uid) => strings[uid] ?? null,
    pullTree: () => [],
    pullBoard: () => null,
    pageUid: (t) => `uid-${t}`,
    openBlock() {}, openPage() {}, watchPage() { return () => {}; },
    api: { ui: {} },
  };
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  doc.body.append(sectionsLayer, itemsLayer);
  const renderer = createItemRenderer({
    doc, host, session: {}, itemsLayer, sectionsLayer,
    timers: { idle(fn) { queue.push(fn); return () => {}; }, later(fn) { queue.push(fn); return () => {}; }, frame(fn) { queue.push(fn); return () => {}; } },
    bt: { available: () => false },
    clippings: { supports: () => true, mount: (parent, info) => { mounted.push(info); return { destroy: () => { destroyed += 1; } }; } },
  });
  const drain = () => { for (let i = 0; i < 50 && queue.length; i += 1) queue.shift()({ timeRemaining: () => 10 }); };
  const show = () => {
    const board = buildBoard({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:T}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [card("card00001", "((pin000001))")] });
    renderer.sync({ board, rects: worldRects(board), dirty: null, structural: true });
    renderer.setLod("detail", 1);
    renderer.scheduleContent({ visibleRect: { x: -10000, y: -10000, w: 20000, h: 20000 }, zoom: 1, tier: "detail" });
    for (let i = 0; i < 4; i += 1) { stub.flushFrames(); drain(); }
  };
  return { stub, restore, renderer, itemsLayer, mounted, show, destroyed: () => destroyed };
}

test("a pin card mounts the clipping face with the pin's rectangle and names the page", () => {
  const f = setup({ pin000001: PIN, card00001: "((pin000001))" });
  try {
    f.show();
    assert.equal(f.mounted.length, 1);
    assert.equal(f.mounted[0].pinUid, "pin000001");
    assert.equal(f.mounted[0].spec.page, 4);
    assert.deepEqual(f.mounted[0].spec.frac, [0.1, 0.2, 0.5, 0.1]);
    const shell = f.itemsLayer.querySelector(".pxd-item");
    assert.ok(shell.classList.contains("pxd-item--clipping"));
    assert.match(shell.querySelector(".pxd-item__header").textContent, /^p\. 4 · A sentence/);
    f.renderer.dispose();
    assert.equal(f.destroyed(), 1);
  } finally { f.restore(); }
});

test("a plain block ref card keeps its Roam render", () => {
  const f = setup({ pin000001: "just a block", card00001: "((pin000001))" });
  try {
    f.show();
    assert.equal(f.mounted.length, 0);
    f.renderer.dispose();
  } finally { f.restore(); }
});
