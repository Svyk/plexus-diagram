// Margin notes round, unit BFB item 3: measuring a row-arrow end on a card that is not a clipping runs no clipping
// mark query. The renderer decides from what the card already knows (a clipping spec and a mounted face).
import assert from "node:assert/strict";
import test from "node:test";
import { buildBoard, worldRects } from "../src/model/board.js";
import { createItemRenderer } from "../src/view/cards.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const plx = (o) => ({ plexus: o });
const raw = (uid, string, props, kids = [], order = 0) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": props, ":block/children": kids });

test("40 ordinary cards, every row end measured on 5 anchor passes: no .pxd-clip__mark query", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    // Every element's querySelectorAll counts the clipping mark queries (the stub's methods are per element).
    let clipQueries = 0;
    let counting = false;
    const create = doc.createElement.bind(doc);
    doc.createElement = (...args) => {
      const node = create(...args);
      const real = node.querySelectorAll;
      node.querySelectorAll = (sel) => { if (counting && String(sel).includes("pxd-clip__mark")) clipQueries += 1; return real.call(node, sel); };
      return node;
    };
    const queue = [];
    const host = {
      renderString(node, s) { node.textContent = String(s); },
      unmount() {}, renderBlock(node, uid) { node.textContent = `block ${uid}`; },
      blockString: (uid) => `a note on bridges ${uid}`,
      pullTree: () => [], pullBoard: () => null, pageUid: (t) => `uid-${t}`, openBlock() {}, openPage() {}, watchPage() { return () => {}; }, api: { ui: {} },
    };
    const itemsLayer = doc.createElement("div");
    const sectionsLayer = doc.createElement("div");
    doc.body.append(sectionsLayer, itemsLayer);
    const r = createItemRenderer({
      doc, host, session: {}, itemsLayer, sectionsLayer,
      timers: { idle(fn) { queue.push(fn); return () => {}; }, later(fn) { queue.push(fn); return () => {}; }, frame(fn) { queue.push(fn); return () => {}; } },
      bt: { available: () => false },
    });
    const kids = [];
    for (let i = 0; i < 40; i += 1) {
      const card = `card${String(i).padStart(5, "0")}`;
      const rows = [raw(`row${String(i).padStart(6, "0")}`, `bridge span ${i}`, undefined, [], 0)];
      kids.push(i % 2 ? raw(card, `((blk${String(i).padStart(6, "0")}))`, plx({ x: (i % 8) * 240, y: Math.floor(i / 8) * 140, w: 200, h: 100 }), [], i)
        : raw(card, `Bridges ${i}`, plx({ x: (i % 8) * 240, y: Math.floor(i / 8) * 140, w: 200, h: 100 }), rows, i));
    }
    const board = buildBoard(raw("board0001", "{{[[diagram]]:T}}", plx({ v: 2 }), kids));
    r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
    r.setLod("detail", 1);
    r.scheduleContent({ visibleRect: { x: -10000, y: -10000, w: 20000, h: 20000 }, zoom: 1, tier: "detail" });
    for (let i = 0; i < 4; i += 1) { stub.flushFrames(); for (let j = 0; j < 400 && queue.length; j += 1) queue.shift()({ timeRemaining: () => 10 }); }
    let measured = 0;
    counting = true;
    try {
      for (let pass = 0; pass < 5; pass += 1) {
        for (const k of kids) {
          const uid = k[":block/uid"];
          const row = k[":block/children"][0]?.[":block/uid"] || `blk${uid.slice(4).padStart(6, "0")}`;
          r.measureRow(uid, row);
          measured += 1;
        }
      }
    } finally {
      counting = false;
    }
    assert.equal(measured, 200);
    console.log(`clipping mark queries for ${measured} ordinary row ends: ${clipQueries}`);
    assert.equal(clipQueries, 0, "no clipping work on cards that are not clippings");
    r.dispose();
  } finally { restore(); }
});
