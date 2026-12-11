// R9 B4: a ((uid)) card of a roam-plexus library shape shows the shape's picture, drawn from graph data alone.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { resetSessions } from "../src/session.js";
import { createItemRenderer } from "../src/view/cards.js";
import { renderShapeCard } from "../src/view/shape-card.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const MACRO = "{{[[excalidraw]]}}";
const LIB = "Plexus/Libraries/Visual notes";
const PAYLOAD = "```plexus-shape\n" + JSON.stringify({ v: 1, elements: [{ type: "rectangle", x: 0, y: 0, width: 40, height: 20 }] }) + "\n```";

afterEach(() => {
  resetSessions();
  delete globalThis.RoamPlexus;
});

function raw(children) {
  return {
    ":block/uid": "boardA",
    ":block/string": "{{[[diagram]]:Lab}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": children,
  };
}

function child(uid, string, order, extra = {}) {
  return {
    ":block/uid": uid,
    ":block/string": string,
    ":block/order": order,
    ":block/props": extra.props || { ":plexus": { ":x": 10 + order * 300, ":y": 20, ":w": 200, ":h": 180 } },
    ":block/children": extra.children || [],
    ...(extra.refs ? { ":block/refs": extra.refs } : {}),
  };
}

function shapeNode(uid = "shp1", name = "Box") {
  return {
    ":block/uid": uid,
    ":block/string": name,
    ":block/page": { ":node/title": LIB },
    ":block/children": [
      { ":block/uid": `${uid}c`, ":block/string": "Category:: [[Shapes/Basic]]" },
      { ":block/uid": `${uid}d`, ":block/string": PAYLOAD },
    ],
  };
}

const plainNode = {
  ":block/uid": "pln1",
  ":block/string": "Just a note",
  ":block/page": { ":node/title": "Some page" },
  ":block/children": [],
};

test("buildBoard: shapeRef is a model for an embedded shape, null for an embedded block, undefined when not embedded", () => {
  let propsReads = 0;
  const board = buildBoard(raw([
    child("c1", "((shp1))", 0, { refs: [shapeNode()] }),
    child("c2", "((pln1))", 1, { refs: [plainNode] }),
    child("c3", "((far1))", 2),
  ]), {
    resolve: (uid) => (uid === "far1" ? "Far" : null),
    propsOf: () => { propsReads += 1; return null; },
  });
  const c1 = board.items.get("c1");
  assert.equal(c1.kind, "block");
  assert.equal(c1.shapeRef.name, "Box");
  assert.equal(c1.shapeRef.library, "Visual notes");
  assert.equal(c1.shapeRef.dataUid, "shp1d");
  assert.match(c1.shapeRef.key, /^rp:s:shp1d@/);
  assert.equal(board.items.get("c2").kind, "block");
  assert.equal(board.items.get("c2").shapeRef, null);
  assert.equal(board.items.get("c3").kind, "block");
  assert.equal(board.items.get("c3").shapeRef, undefined);
  assert.equal(propsReads, 0);
});

test("buildBoard: a drawing ref is still a drawing card and carries no shapeRef", () => {
  const board = buildBoard(raw([
    child("d1", "((draw1))", 0, { refs: [{ ":block/uid": "draw1", ":block/string": MACRO, ":block/page": { ":node/title": "P" }, ":block/children": [] }] }),
  ]), { resolve: () => MACRO });
  const card = board.items.get("d1");
  assert.equal(card.kind, "drawing-ref");
  assert.equal(card.title, "Drawing");
  assert.equal("shapeRef" in card, false);
});

function harness({ interop = true, hostExtra = {} } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  doc.body.append(itemsLayer, sectionsLayer);
  const idleQueue = [];
  const calls = { renderString: 0, renderBlock: 0, sidebar: [], pageTitleOf: 0, pullMany: 0 };
  const host = {
    renderString(node, string) { calls.renderString += 1; node.textContent = string; },
    renderBlock(_el, uid) { calls.renderBlock += 1; },
    unmount() {},
    blockString: (uid) => (uid === "far1" ? "Far box" : "Box"),
    pullTree: () => [],
    openInSidebar(uid, kind) { calls.sidebar.push([uid, kind]); },
    ...hostExtra(calls),
  };
  const r = createItemRenderer({
    doc,
    host,
    session: {},
    itemsLayer,
    sectionsLayer,
    interopOn: () => interop,
    timers: {
      idle(fn) { idleQueue.push(fn); return () => {}; },
      later() { return () => {}; },
    },
  });
  const show = async (board) => {
    r.sync({ board, rects: worldRects(board), structural: true });
    r.setLod("detail", 1);
    r.scheduleContent({ visibleRect: { x: -1000, y: -1000, w: 4000, h: 4000 }, zoom: 1, tier: "detail" });
    while (idleQueue.length) idleQueue.shift()({ timeRemaining: () => 10, didTimeout: false });
    for (let i = 0; i < 6; i += 1) await new Promise((done) => setImmediate(done));
  };
  return { r, doc, calls, show, restore };
}

const noExtra = () => ({});

test("a shape card mounts its picture face with no Roam render call", async () => {
  const h = harness({ hostExtra: noExtra });
  try {
    const board = buildBoard(raw([child("c1", "((shp1))", 0, { refs: [shapeNode()] })]), { resolve: () => "Box" });
    await h.show(board);
    const shell = h.r.shellOf("c1");
    assert.equal(shell.classList.contains("pxd-item--libshape"), true);
    const img = shell.querySelector("img.pxd-shape-card__img");
    assert.ok(img, "picture face");
    assert.match(img.src, /^data:image\/svg\+xml/);
    assert.equal(shell.querySelector(".pxd-shape-card__title").textContent, "Box");
    shell.querySelector(".pxd-shape-card__sidebar").dispatchEvent({ type: "click" });
    assert.deepEqual(h.calls.sidebar, [["shp1", "block"]]);
    assert.equal(h.calls.renderString, 0);
    assert.equal(h.calls.renderBlock, 0);
    assert.equal(await h.r.enterEdit("c1"), false);
    h.r.dispose();
  } finally {
    h.restore();
  }
});

test("with interop off a shape ref is today's plain block-ref card", async () => {
  const h = harness({ interop: false, hostExtra: noExtra });
  try {
    const board = buildBoard(raw([child("c1", "((shp1))", 0, { refs: [shapeNode()] })]), { resolve: () => "Box" });
    await h.show(board);
    const shell = h.r.shellOf("c1");
    assert.equal(shell.classList.contains("pxd-item--libshape"), false);
    assert.equal(shell.querySelector("img.pxd-shape-card__img"), null);
    assert.equal(shell.querySelector(".pxd-shape-card__sidebar"), null);
    h.r.dispose();
  } finally {
    h.restore();
  }
});

test("an un-embedded target is resolved once per session and memoised across remounts", async () => {
  const h = harness({
    hostExtra: (calls) => ({
      // The source chip reads page titles on its own; count only the shape resolver's reads.
      pageTitleOf(uid) {
        if (/shapeRefOf/.test(new Error().stack || "")) calls.pageTitleOf += 1;
        return uid === "far1" ? LIB : "";
      },
      pullMany(pattern, uids) {
        calls.pullMany += 1;
        assert.match(pattern, /\(limit :block\/children nil\)/);
        return uids.map(() => {
          const node = shapeNode("far1", "Far box");
          delete node[":block/page"];
          return node;
        });
      },
    }),
  });
  try {
    const make = () => buildBoard(raw([
      child("c1", "((far1))", 0),
      child("c2", "((far1))", 1),
    ]), { resolve: () => "Far box" });
    await h.show(make());
    const first = h.r.shellOf("c1");
    assert.equal(first.classList.contains("pxd-item--libshape"), true);
    assert.match(first.querySelector("img.pxd-shape-card__img").src, /^data:image\/svg\+xml/);
    assert.ok(h.r.shellOf("c2").querySelector("img.pxd-shape-card__img"));
    await h.show(make());
    assert.equal(h.calls.pageTitleOf, 1);
    assert.equal(h.calls.pullMany, 1);
    assert.equal(h.calls.renderString, 0);
    assert.equal(h.calls.renderBlock, 0);
    h.r.dispose();
  } finally {
    h.restore();
  }
});

test("renderShapeCard paints only an image data URL and keeps one of each part", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const node = doc.createElement("div");
    renderShapeCard(doc, node, { name: "Box" }, { tier: "detail", visible: true, src: "javascript:alert(1)" });
    assert.equal(node.querySelector("img.pxd-shape-card__img"), null);
    renderShapeCard(doc, node, { name: "Box" }, { tier: "detail", visible: true, src: "data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E" });
    renderShapeCard(doc, node, { name: "Box 2" }, { tier: "detail", visible: true, src: "data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E" });
    assert.equal(node.querySelectorAll("img.pxd-shape-card__img").length, 1);
    assert.equal(node.querySelectorAll(".pxd-shape-card__sidebar").length, 1);
    assert.equal(node.querySelector(".pxd-shape-card__title").textContent, "Box 2");
    renderShapeCard(doc, node, { name: "Box 2" }, { tier: "overview", visible: true, src: "data:image/svg+xml,x" });
    assert.equal(node.querySelector("img.pxd-shape-card__img"), null);
  } finally {
    restore();
  }
});
