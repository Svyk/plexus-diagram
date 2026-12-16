// Margin notes round, unit BE item 1: a highlight inside a live clipping is an arrow end (a "mark").
import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { pointInside, regionBox, regionInnerEnd } from "../src/model/endpoints.js";
import { clipMarkMeasure, linkIntoMark, linkKeyOf, markAt, markBoxes, markIndexKey, markIndexOf } from "../src/model/mark-ends.js";
import { createItemRenderer } from "../src/view/cards.js";
import { createClippings } from "../src/view/clipping-view.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const settle = async () => { for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
const hl = (uid, y, x1 = 100, x2 = 300) => ({
  uid,
  string: "tea leaves #h/yellow",
  order: y,
  props: { "pdf-highlight": { type: "text", content: { text: "tea" }, position: { boundingRect: { x1, y1: y, x2, y2: y + 20, width: 1000, height: 1000, pageNumber: 2 }, rects: [], pageNumber: 2 } } },
  children: [],
});

test("markBoxes joins the lines of one highlight; markAt takes the smaller of two under the point", () => {
  const list = [
    { uid: "big", x: 0, y: 0, w: 1, h: 0.5 },
    { uid: "big", x: 0, y: 0.5, w: 0.5, h: 0.2 },
    { uid: "small", x: 0.1, y: 0.1, w: 0.2, h: 0.1 },
  ];
  const boxes = markBoxes(list);
  assert.deepEqual({ ...boxes.get("big"), rects: undefined }, { x: 0, y: 0, w: 1, h: 0.7, rects: undefined });
  assert.equal(markAt(list, 0.15, 0.15), "small");
  assert.equal(markAt(list, 0.8, 0.3), "big");
  // inside the union of "big" but on none of its painted lines
  assert.equal(markAt(list, 0.8, 0.6), "");
  assert.equal(markAt(list, NaN, 0.1), "");
  assert.equal(markAt(null, 0.1, 0.1), "");
});

test("clipMarkMeasure gives a region end on the face, clipped to what shows; none of it showing gives null", () => {
  const card = { left: 100, top: 100, width: 400, height: 300 };
  const face = { left: 100, top: 140, width: 400, height: 200 };
  const m = clipMarkMeasure({ card, face, marks: [{ left: 200, top: 180, width: 100, height: 20 }, { left: 140, top: 200, width: 60, height: 20 }], zoom: 2 });
  assert.equal(m.region, true);
  assert.equal(m.mark, true);
  assert.deepEqual(m.image, { x: 0, y: 20, w: 200, h: 100 });
  assert.deepEqual(m.frac, { rx: 0.1, ry: 0.2, rw: 0.4, rh: 0.2 });
  const cut = clipMarkMeasure({ card, face, clipTo: { left: 100, top: 100, width: 400, height: 90 }, marks: [{ left: 200, top: 180, width: 100, height: 20 }] });
  assert.deepEqual(cut.frac, { rx: 0.25, ry: 0.2, rw: 0.25, rh: 0.05 });
  assert.equal(clipMarkMeasure({ card, face, clipTo: { left: 100, top: 100, width: 400, height: 30 }, marks: [{ left: 200, top: 180, width: 100, height: 20 }] }), null);
  assert.equal(clipMarkMeasure({ card, face, marks: [] }), null);
  // the arrow stops on the mark, inside the card
  const rect = { x: 0, y: 0, w: 200, h: 150 };
  const end = regionInnerEnd({ card: rect, image: { x: m.image.x, y: m.image.y, w: m.image.w, h: m.image.h }, frac: m.frac, other: { x: -300, y: 50 } });
  assert.equal(end.region, true);
  assert.ok(pointInside(end.inner.tip, regionBox({ x: m.image.x, y: m.image.y, w: m.image.w, h: m.image.h }, m.frac)));
});

test("markIndexOf maps a highlight to every clipping it shows in; keys and link paths", () => {
  const index = markIndexOf([{ cardUid: "c1", uids: ["h1", "h2", "h1"] }, { cardUid: "c2", uids: ["h1"] }, { uids: ["h9"] }]);
  assert.deepEqual([...index], [["h1", ["c1", "c2"]], ["h2", ["c1"]]]);
  assert.equal(markIndexKey(index), "h1=c1,c2;h2=c1");
  assert.equal(markIndexKey(new Map()), "");
  assert.equal(linkKeyOf("a", "b"), "a->b");
  assert.equal(linkKeyOf("a", "b", "h1"), "a->b#h1");
  const geo = { d: "M0 0L10 0", end: { x: 10, y: 0 }, endAngle: 0 };
  const into = linkIntoMark(geo, { from: { x: 14, y: 0 }, tip: { x: 20, y: 10 } });
  assert.equal(into.d, "M0 0L10 0L20 10");
  assert.deepEqual(into.end, { x: 20, y: 10 });
  assert.ok(Math.abs(into.endAngle - Math.PI / 4) < 1e-9);
  assert.equal(linkIntoMark(geo, null), geo);
});

function clippingSetup(stub, { shapes = [hl("hlone0001", 120), hl("hltwo0001", 160)] } = {}) {
  const doc = stub.document;
  const marks = [];
  const tree = shapes.slice();
  const page = { getViewport: () => ({ width: 1000, height: 1000 }), render: () => ({ promise: Promise.resolve() }) };
  const clippings = createClippings({
    doc,
    host: {
      blockString: () => "{{[[pdf]]: https://example.test/tea.pdf}}",
      pdfCover: () => ({ pageUid: "teapage01", pageTitle: "tea.pdf" }),
      pdfHighlightTree: () => tree,
      watchPage: () => () => {},
    },
    getLib: () => ({ getDocument: () => ({ promise: Promise.resolve({ getPage: async () => page }) }) }),
    bg: { run: (part) => { part(); return () => {}; } },
    onMarks: (cardUid) => marks.push(cardUid),
  });
  return { clippings, marks, tree, doc };
}

test("the clipping view finds the highlight under a point by geometry and indexes its highlights", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const { clippings, marks, doc } = clippingSetup(stub);
    const parent = doc.createElement("div");
    doc.body.append(parent);
    const mounted = clippings.mount(parent, { cardUid: "clipcard1", pinUid: "pin000001", spec: { pdfUid: "pdf000001", page: 2, frac: [0.05, 0.1, 0.4, 0.1], caption: "" } });
    await settle();
    const face = mounted.el;
    assert.deepEqual([...face.querySelectorAll(".pxd-clip__mark")].map((n) => n.getAttribute("data-uid")), ["hlone0001", "hltwo0001"]);
    assert.deepEqual(marks, ["clipcard1"], "a repaint of the highlights tells the board once");
    // The marks take no pointer events: the hit test is on the face rectangle.
    face._rect = { left: 0, top: 0, width: 400, height: 100, right: 400, bottom: 100 };
    // hlone0001 covers page y 0.12..0.14 -> face 0.2..0.4; x 0.1..0.3 -> face 0.125..0.625
    assert.equal(clippings.markAt(face, 100, 30), "hlone0001");
    assert.equal(clippings.markAt(face, 100, 70), "hltwo0001");
    assert.equal(clippings.markAt(face, 390, 30), "");
    assert.equal(clippings.markAt(doc.createElement("div"), 100, 30), "");
    assert.deepEqual([...clippings.markIndex()], [["hlone0001", ["clipcard1"]], ["hltwo0001", ["clipcard1"]]]);
    mounted.destroy();
    assert.equal(clippings.markIndex().size, 2, "a face that unmounts keeps its highlights in the index");
    clippings.dispose();
    assert.equal(clippings.markIndex().size, 0);
  } finally { restore(); }
});

test("a card measures an arrow end on a clipping mark as a region on the face; hover outlines every line of it", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const queue = [];
    const faces = [];
    const host = {
      renderString(node, s) { node.textContent = s; }, unmount() {}, renderBlock(node, uid) { node.textContent = `block ${uid}`; },
      blockString: (uid) => (uid === "pin000001" ? "{{[[plexus-pin]]: d=pdfblock1 pg=2 f=0.05,0.1,0.4,0.1}} Tea" : "((pin000001))"),
      pullTree: () => [], pullBoard: () => null, pageUid: (t) => `uid-${t}`, openBlock() {}, openPage() {}, watchPage() { return () => {}; }, api: { ui: {} },
    };
    const itemsLayer = doc.createElement("div");
    const sectionsLayer = doc.createElement("div");
    doc.body.append(sectionsLayer, itemsLayer);
    const r = createItemRenderer({
      doc, host, session: {}, itemsLayer, sectionsLayer,
      timers: { idle(fn) { queue.push(fn); return () => {}; }, later(fn) { queue.push(fn); return () => {}; }, frame(fn) { queue.push(fn); return () => {}; } },
      bt: { available: () => false },
      clippings: {
        supports: () => true,
        mount: (parent) => {
          const face = doc.createElement("div");
          face.className = "pxd-clip";
          const layer = doc.createElement("div");
          layer.className = "pxd-clip__marks";
          for (const [uid, top] of [["hlone0001", 20], ["hlone0001", 40], ["hltwo0001", 70]]) {
            const m = doc.createElement("div");
            m.className = "pxd-clip__mark";
            m.setAttribute("data-uid", uid);
            m._rect = { left: 140, top: 140 + top, width: 100, height: 20, right: 240, bottom: 160 + top };
            layer.append(m);
          }
          face.append(layer);
          face._rect = { left: 100, top: 140, width: 400, height: 100, right: 500, bottom: 240 };
          parent.append(face);
          faces.push(face);
          return { el: face, destroy() {} };
        },
      },
    });
    const board = buildBoard({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:T}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [{ ":block/uid": "clipcard1", ":block/string": "((pin000001))", ":block/order": 0, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 400, ":h": 160 } }, ":block/children": [] }] });
    r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
    r.setLod("detail", 1);
    r.scheduleContent({ visibleRect: { x: -10000, y: -10000, w: 20000, h: 20000 }, zoom: 1, tier: "detail" });
    for (let i = 0; i < 4; i += 1) { stub.flushFrames(); for (let j = 0; j < 50 && queue.length; j += 1) queue.shift()({ timeRemaining: () => 10 }); }
    assert.equal(faces.length, 1);
    const shell = r.shellOf("clipcard1");
    shell._rect = { left: 100, top: 100, width: 400, height: 160, right: 500, bottom: 260 };
    const m = r.measureRow("clipcard1", "hlone0001");
    assert.ok(m, "a mark is a measured end");
    assert.equal(m.region, true);
    assert.deepEqual(m.image, { x: 0, y: 40, w: 400, h: 100 });
    assert.deepEqual(m.frac, { rx: 0.1, ry: 0.2, rw: 0.25, rh: 0.4 });
    assert.equal(r.measureRow("clipcard1", "nothere01"), null, "a highlight outside the clipping falls back to the card edge");
    r.setRowHot("clipcard1", "hlone0001", true);
    const lines = r.clipMarksOf("clipcard1", "hlone0001");
    assert.equal(lines.length, 2);
    assert.ok(lines.every((n) => n.classList.contains("pxd-clip__mark--hot")));
    r.setRowHot("clipcard1", "hlone0001", false);
    assert.ok(lines.every((n) => !n.classList.contains("pxd-clip__mark--hot")));
    r.setRegionOn("clipcard1", "hltwo0001", true);
    assert.ok(r.clipMarksOf("clipcard1", "hltwo0001")[0].classList.contains("pxd-clip__mark--on"));
    r.dispose();
  } finally { restore(); }
});
