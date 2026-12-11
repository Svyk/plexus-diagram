// R9 F2 (full-check failure 1): the shape lookup reads a page title only for a target whose block string could be a
// library shape (a plain name). Macros, attributes and code fences are never looked up.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { resetSessions } from "../src/session.js";
import { createItemRenderer } from "../src/view/cards.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => {
  resetSessions();
});

const child = (uid, string, order) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": order,
  ":block/props": { ":plexus": { ":x": 10 + order * 300, ":y": 20, ":w": 200, ":h": 180 } },
  ":block/children": [],
});

test("R9 F2: shape lookup skips targets that are macros, attributes or code, and still reads a plain name", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const itemsLayer = doc.createElement("div");
    const sectionsLayer = doc.createElement("div");
    doc.body.append(itemsLayer, sectionsLayer);
    const idleQueue = [];
    const text = {
      brd1: "{{[[diagram]]:Inner}}",
      qry1: "{{[[query]]: {and: [[x]]}}}",
      att1: "Status:: Done",
      fen1: "```js\nx\n```",
      nam1: "Check mark",
    };
    const looked = [];
    const host = {
      renderString(node, string) { node.textContent = string; },
      renderBlock() {},
      unmount() {},
      blockString: (uid) => text[uid] ?? "",
      pullTree: () => [],
      pageTitleOf(uid) {
        if (/shapeRefOf/.test(new Error().stack || "")) looked.push(uid);
        return "";
      },
    };
    const r = createItemRenderer({
      doc,
      host,
      session: {},
      itemsLayer,
      sectionsLayer,
      interopOn: () => true,
      timers: {
        idle(fn) { idleQueue.push(fn); return () => {}; },
        later() { return () => {}; },
      },
    });
    const board = buildBoard({
      ":block/uid": "boardA",
      ":block/string": "{{[[diagram]]:Lab}}",
      ":block/props": { ":plexus": { ":v": 2 } },
      ":block/children": Object.keys(text).map((uid, i) => child(`c${i}`, `((${uid}))`, i)),
    }, { resolve: (uid) => text[uid] ?? "" });
    r.sync({ board, rects: worldRects(board), structural: true });
    r.setLod("detail", 1);
    r.scheduleContent({ visibleRect: { x: -1000, y: -1000, w: 4000, h: 4000 }, zoom: 1, tier: "detail" });
    while (idleQueue.length) idleQueue.shift()({ timeRemaining: () => 10, didTimeout: false });
    for (let i = 0; i < 6; i += 1) await new Promise((done) => setImmediate(done));
    assert.deepEqual([...new Set(looked)], ["nam1"]);
    r.dispose();
  } finally {
    restore();
  }
});
