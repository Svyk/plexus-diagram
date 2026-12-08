// R5 E1: typing in a new card next to an image or table card must not blank the neighbour.
import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { noteSpeedFlags } from "../src/settings.js";
import { createItemRenderer } from "../src/view/cards.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const visible = { x: -2000, y: -2000, w: 4000, h: 4000 };

const rawBoard = (children) => ({
  ":block/uid": "boardE101",
  ":block/string": "{{[[diagram]]:E1}}",
  ":block/props": { ":plexus": { ":v": 2 } },
  ":block/children": children,
});

const noteNode = (uid, string, x, y = 0, order = 0, children = []) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": order,
  ":block/props": { ":plexus": { ":x": x, ":y": y, ":w": 240, ":h": 160 } },
  ":block/children": children,
});

const tableNode = (uid, caption, tableUid, x, y = 0, order = 0) => noteNode(uid, caption, x, y, order, [
  {
    ":block/uid": tableUid,
    ":block/string": "{{[[table]]}}",
    ":block/order": 0,
    ":block/children": [
      {
        ":block/uid": `${tableUid}r1`,
        ":block/string": "Col A",
        ":block/order": 0,
        ":block/children": [
          { ":block/uid": `${tableUid}c1`, ":block/string": "Val 1", ":block/order": 0, ":block/children": [] },
        ],
      },
    ],
  },
]);

function setup({ children, renderString, renderBlock } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const connected = new Set();
  const unmounted = [];
  const host = {
    connected,
    unmounted,
    renderString(node, string) {
      connected.add(node);
      if (renderString) return renderString(doc, node, string);
      const img = doc.createElement("img");
      img.className = "rm-inline-img";
      img.setAttribute("src", "https://example.com/pic.png");
      node.append(img);
    },
    renderBlock(node, uid, opts) {
      connected.add(node);
      if (renderBlock) return renderBlock(doc, node, uid, opts);
      const ta = doc.createElement("textarea");
      ta.className = "rm-block__input";
      ta.id = `block-input-WIN1-body-outline-page0001-${uid}`;
      ta.setSelectionRange = () => {};
      node.append(ta);
    },
    unmount(node) {
      if (node) {
        connected.delete(node);
        unmounted.push(node);
      }
    },
    blockString: () => null,
    pullTree: () => [],
    pullBoard: () => null,
    pageUid: (title) => `uid-${title}`,
    openBlock() {},
    openPage() {},
    watchPage() { return () => {}; },
    api: { ui: {} },
  };
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  doc.body.append(sectionsLayer, itemsLayer);
  const idleQueue = [];
  const frames = [];
  const laterQueue = [];
  const timers = {
    idle(fn) {
      idleQueue.push(fn);
      return () => { const i = idleQueue.indexOf(fn); if (i >= 0) idleQueue.splice(i, 1); };
    },
    frame(fn) {
      frames.push(fn);
      return () => { const i = frames.indexOf(fn); if (i >= 0) frames.splice(i, 1); };
    },
    later(fn) {
      laterQueue.push(fn);
      return () => { const i = laterQueue.indexOf(fn); if (i >= 0) laterQueue.splice(i, 1); };
    },
  };
  const r = createItemRenderer({ doc, host, session: {}, itemsLayer, sectionsLayer, timers });
  const board = buildBoard(rawBoard(children));
  r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
  const flushIdle = () => {
    let guard = 0;
    while (idleQueue.length && guard++ < 200) idleQueue.shift()({ timeRemaining: () => 50, didTimeout: false });
  };
  const flushFrames = () => {
    stub.flushFrames();
    const batch = frames.splice(0, frames.length);
    for (const fn of batch) fn();
  };
  const settle = async (promise) => {
    let done = false;
    let value;
    promise.then((v) => { done = true; value = v; });
    for (let i = 0; i < 750 && !done; i += 1) {
      flushFrames();
      await new Promise((res) => setTimeout(res, 4));
    }
    assert.equal(done, true);
    return value;
  };
  return {
    stub, doc, host, r, board, flushIdle, flushFrames, settle, laterQueue,
    done() { r.dispose(); restore(); noteSpeedFlags(null); },
  };
}

test("E1: entering edit on a new card does not freeze-blank an async-hydrating table or unloaded image card", async () => {
  const pendingTables = [];
  const h = setup({
    children: [
      noteNode("imgCard01", "![](https://example.com/photo.png)", 0, 0, 0),
      tableNode("tblCard01", "Metrics", "tblBlk001", 280, 0, 1),
      noteNode("newCard01", "", 560, 0, 2),
    ],
    renderString(doc, node) {
      // Simulate an <img> still loading (complete === false) as Roam renders an inline image.
      const img = doc.createElement("img");
      img.className = "rm-inline-img";
      img.setAttribute("src", "https://example.com/photo.png");
      img.complete = false;
      img.naturalWidth = 0;
      node.append(img);
    },
    renderBlock(doc, node, uid, opts) {
      if (opts && opts.open === false) {
        // Async Reagent/React table render: node is empty synchronously and populates on next tick.
        pendingTables.push(() => {
          if (!h.host.connected.has(node)) return;
          const wrap = doc.createElement("div");
          wrap.className = "rm-table";
          const tbl = doc.createElement("table");
          wrap.append(tbl);
          node.append(wrap);
        });
        return;
      }
      const ta = doc.createElement("textarea");
      ta.className = "rm-block__input";
      ta.id = `block-input-WIN1-body-outline-page0001-${uid}`;
      ta.setSelectionRange = () => {};
      node.append(ta);
    },
  });
  try {
    h.r.setLod("detail", 1);
    h.r.scheduleContent({ visibleRect: visible, zoom: 1, tier: "detail" });
    h.flushIdle();

    const imgLive = h.r.shellOf("imgCard01").querySelector(".pxd-rs__live");
    const tblLive = h.r.shellOf("tblCard01").querySelector(".pxd-rs__live");
    assert.ok(imgLive && tblLive);

    // User enters edit on the new card next to them while the table is hydrating and the image is still loading.
    const entered = await h.settle(h.r.enterEdit("newCard01"));
    assert.equal(entered, true);

    // Neither the unloaded image nor the still-hydrating table should have been unmounted into a blank clone.
    assert.equal(h.host.connected.has(imgLive), true, "unloaded image live root must stay mounted");
    assert.equal(h.host.connected.has(tblLive), true, "hydrating table live root must stay mounted");

    // Once the table finishes hydrating, its <table> actually appears inside the neighbour card.
    while (pendingTables.length) pendingTables.shift()();
    assert.ok(h.r.shellOf("tblCard01").querySelector("table"), "table must appear instead of staying blank");
  } finally {
    h.done();
  }
});

test("E1: entering edit on a new card does not clone-blank a neighbour containing a canvas", async () => {
  const h = setup({
    children: [
      tableNode("gridCard1", "Grid", "gridBlk01", 0, 0, 0),
      noteNode("newCard02", "", 280, 0, 1),
    ],
    renderBlock(doc, node, uid, opts) {
      if (opts && opts.open === false) {
        const c = doc.createElement("canvas");
        node.append(c);
        return;
      }
      const ta = doc.createElement("textarea");
      ta.className = "rm-block__input";
      ta.id = `block-input-WIN1-body-outline-page0001-${uid}`;
      ta.setSelectionRange = () => {};
      node.append(ta);
    },
  });
  try {
    h.r.setLod("detail", 1);
    h.r.scheduleContent({ visibleRect: visible, zoom: 1, tier: "detail" });
    h.flushIdle();

    const live = h.r.shellOf("gridCard1").querySelector(".pxd-rs__live");
    assert.ok(live.querySelector("canvas"));

    await h.settle(h.r.enterEdit("newCard02"));
    assert.equal(h.host.connected.has(live), true, "canvas-backed table root must not be replaced by a blank cloneNode");
    assert.equal(h.r.shellOf("gridCard1").querySelector(".pxd-quiet"), null);
  } finally {
    h.done();
  }
});

test("E1: exiting edit restores a neighbour table card even when lastContent had a stale map tier", async () => {
  const h = setup({
    children: [
      tableNode("tblCard02", "Budget", "tblBlk002", 0, 0, 0),
      noteNode("newCard03", "", 280, 0, 1),
    ],
    renderBlock(doc, node, uid, opts) {
      if (opts && opts.open === false) {
        const tbl = doc.createElement("table");
        tbl.textContent = "Budget rows";
        node.append(tbl);
        return;
      }
      const ta = doc.createElement("textarea");
      ta.className = "rm-block__input";
      ta.id = `block-input-WIN1-body-outline-page0001-${uid}`;
      ta.setSelectionRange = () => {};
      node.append(ta);
    },
  });
  try {
    h.r.setLod("detail", 1);
    h.r.scheduleContent({ visibleRect: visible, zoom: 1, tier: "detail" });
    h.flushIdle();
    assert.ok(h.r.shellOf("tblCard02").querySelector("table"));

    // Simulate a prior map-tier content pass followed by zoom-in to detail right before enterEdit.
    h.r.scheduleContent({ visibleRect: visible, zoom: 0.4, tier: "map", dirty: new Set(["newCard03"]) });
    h.r.setLod("detail", 1);

    await h.settle(h.r.enterEdit("newCard03"));
    await h.settle(h.r.exitEdit());
    h.flushIdle();

    assert.equal(h.r.mountedUids().includes("tblCard02"), true, "table card must be remounted after exitEdit");
    assert.ok(h.r.shellOf("tblCard02").querySelector("table"), "table DOM must be present after exitEdit");
    assert.equal(h.r.shellOf("tblCard02").querySelector(".pxd-quiet"), null, "frozen clone must be replaced by live table");
  } finally {
    h.done();
  }
});

test("E1: a model sync during edit (quieted) does not clear an adjacent image or table card to bare/blank", async () => {
  const h = setup({
    children: [
      noteNode("imgCard03", "![](https://example.com/a.png)", 0, 0, 0),
      noteNode("newCard04", "", 280, 0, 1),
    ],
    renderString(doc, node) {
      const img = doc.createElement("img");
      img.className = "rm-inline-img";
      img.setAttribute("src", "https://example.com/a.png");
      img.complete = false;
      node.append(img);
    },
  });
  try {
    h.r.setLod("detail", 1);
    h.r.scheduleContent({ visibleRect: visible, zoom: 1, tier: "detail" });
    h.flushIdle();
    assert.ok(h.r.shellOf("imgCard03").querySelector("img"));

    await h.settle(h.r.enterEdit("newCard04"));

    // While typing in newCard04 (quieted), a sync arrives where imgCard03's contentKey-tracked string changes
    // (e.g. alt/caption update), followed by expireContent during the same edit.
    const nextBoard = buildBoard(rawBoard([
      noteNode("imgCard03", "![updated caption](https://example.com/a.png)", 0, 0, 0),
      noteNode("newCard04", "hello", 280, 0, 1),
    ]));
    h.r.sync({ board: nextBoard, rects: worldRects(nextBoard), dirty: new Set(["imgCard03", "newCard04"]), structural: false });
    assert.ok(h.r.shellOf("imgCard03").querySelector("img"), "image must not vanish on sync while typing in the new card");
    assert.equal(h.r.shellOf("imgCard03").classList.contains("pxd-item--bare"), false, "image card must not flip to bare on sync while quieted");

    h.r.expireContent(["imgCard03"]);
    assert.ok(h.r.shellOf("imgCard03").querySelector("img"), "image must not vanish on expireContent while quieted");
    assert.equal(h.r.shellOf("imgCard03").classList.contains("pxd-item--bare"), false, "image card must not flip to bare on expireContent while quieted");
  } finally {
    h.done();
  }
});

test("E1: async table restore on edit exit keeps frozen frame until live root populates", async () => {
  let mountCount = 0;
  let flushSecond = null;
  const h = setup({
    children: [
      tableNode("tblCard05", "Data", "tblBlk005", 0, 0, 0),
      noteNode("newCard05", "", 280, 0, 1),
    ],
    renderBlock(doc, node, uid, opts) {
      if (opts && opts.open === false) {
        mountCount += 1;
        if (mountCount === 1) {
          const tbl = doc.createElement("table");
          tbl.textContent = "Row 1";
          node.append(tbl);
          return;
        }
        // Second mount (restoring after exitEdit) hydrates asynchronously.
        flushSecond = () => {
          const tbl = doc.createElement("table");
          tbl.textContent = "Row 1 live";
          node.append(tbl);
        };
        return;
      }
      const ta = doc.createElement("textarea");
      ta.className = "rm-block__input";
      ta.id = `block-input-WIN1-body-outline-page0001-${uid}`;
      ta.setSelectionRange = () => {};
      node.append(ta);
    },
  });
  try {
    h.r.setLod("detail", 1);
    h.r.scheduleContent({ visibleRect: visible, zoom: 1, tier: "detail" });
    h.flushIdle();
    assert.ok(h.r.shellOf("tblCard05").querySelector("table"));

    await h.settle(h.r.enterEdit("newCard05"));
    assert.ok(h.r.shellOf("tblCard05").querySelector(".pxd-quiet table"), "table stays visible while typing");

    await h.settle(h.r.exitEdit());
    // Right after exitEdit, before Reagent/React finishes hydrating the new live table,
    // the frozen table must still be visible (never a blank frame).
    assert.ok(h.r.shellOf("tblCard05").querySelector("table"), "table must not blank while async restore hydrates");
    assert.ok(flushSecond, "second table mount must have started");
    flushSecond();
    // Notify MutationObserver or timer fallback, then verify only the live table remains.
    for (const ob of [...h.stub.observers]) {
      if (ob.cb && ob.active && ob.targets) ob.cb([]);
    }
    const tables = h.r.shellOf("tblCard05").querySelectorAll("table");
    assert.equal(tables.length, 1);
    assert.equal(tables[0].textContent, "Row 1 live");
  } finally {
    h.done();
  }
});
