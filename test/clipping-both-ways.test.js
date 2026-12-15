// Poster P2 item 3: highlights repaint clippings; a selection on a clipping is written by the reader's writer.
import assert from "node:assert/strict";
import test from "node:test";

import { createClippings } from "../src/view/clipping-view.js";
import { createReadPane } from "../src/view/read-pane.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
const settle = async () => { for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
const spec = { pdfUid: "pdf1", page: 2, frac: [0.1, 0.1, 0.5, 0.2], caption: "c" };

const highlight = (uid, color, y) => ({
  uid,
  string: `text #h/${color}`,
  props: { "pdf-highlight": { position: { boundingRect: { x1: 100, y1: y, x2: 200, y2: y + 20, width: 1000, height: 1000, pageNumber: 2 }, rects: [], pageNumber: 2 } } },
  children: [],
});

function viewSetup() {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  let tree = [highlight("h1", "yellow", 120)];
  let changed = null;
  let unwatched = 0;
  const host = {
    blockString: () => "{{[[pdf]]: http://x/y.pdf}}",
    pdfCover: () => ({ pageUid: "pg", pageTitle: "Paper" }),
    pdfHighlightTree: () => tree,
    watchPage: (title, cb) => { changed = cb; return () => { unwatched += 1; }; },
  };
  const page = {
    getViewport: () => ({ width: 600, height: 800, convertToViewportPoint: (x, y) => [x, y] }),
    getTextContent: async () => ({ items: [{ str: "Osmotic water", transform: [1, 0, 0, 1, 90, 140], width: 120, height: 12 }] }),
    render: () => ({ promise: Promise.resolve() }),
  };
  const picked = [];
  const clippings = createClippings({
    doc,
    host,
    getLib: () => ({ getDocument: () => ({ promise: Promise.resolve({ getPage: async () => page }) }) }),
    bg: { run: (part) => { part(); return () => {}; } },
    onHighlight: (info) => picked.push(info),
  });
  const parent = doc.createElement("div");
  doc.body.append(parent);
  return { stub, restore, doc, parent, clippings, picked, unwatched: () => unwatched, set: (next) => { tree = next; changed?.(); } };
}

test("a highlight added, recoloured or deleted repaints the clipping without a remount", async () => {
  const f = viewSetup();
  try {
    const face = f.clippings.mount(f.parent, { cardUid: "card", pinUid: "pin", spec });
    await settle();
    const marks = () => [...f.parent.querySelectorAll(".pxd-clip__mark")].map((n) => `${n.getAttribute("data-uid")}:${n.getAttribute("data-color")}`);
    assert.deepEqual(marks(), ["h1:yellow"]);
    f.set([highlight("h1", "green", 120), highlight("h2", "blue", 160)]);
    assert.deepEqual(marks(), ["h1:green", "h2:blue"]);
    f.set([highlight("h2", "blue", 160)]);
    assert.deepEqual(marks(), ["h2:blue"]);
    face.destroy();
    assert.equal(f.unwatched(), 1);
  } finally {
    f.restore();
  }
});

test("Highlight on a clipping selection hands over page points and text", async () => {
  const f = viewSetup();
  try {
    f.clippings.mount(f.parent, { cardUid: "card", pinUid: "pin", spec });
    await settle();
    const face = f.parent.querySelector(".pxd-clip");
    face.getBoundingClientRect = () => box(0, 0, 300, 120);
    const textButton = [...face.querySelectorAll(".pxd-clip__btn")].find((n) => n.textContent === "Select text");
    textButton.click();
    await settle();
    const span = face.querySelector(".pxd-clip__span");
    assert.equal(span.textContent, "Osmotic water");
    const text = face.querySelector(".pxd-clip__text");
    const range = { commonAncestorContainer: span, getClientRects: () => [box(30, 30, 60, 12)] };
    f.doc.getSelection = () => ({ isCollapsed: false, rangeCount: 1, toString: () => "Osmotic", getRangeAt: () => range, removeAllRanges() {} });
    f.stub.dispatch(text, "mouseup", {});
    const mark = [...face.querySelectorAll(".pxd-clip__btn")].find((n) => n.textContent === "Highlight");
    assert.equal(mark.hidden, false);
    mark.click();
    assert.equal(f.picked.length, 1);
    assert.equal(f.picked[0].text, "Osmotic");
    assert.deepEqual(f.picked[0].pageSize, { w: 600, h: 800 });
    assert.equal(f.picked[0].bbox.length, 4);
  } finally {
    f.restore();
  }
});

test("the reader writes a clipping's selection through Roam's own highlighter", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const root = doc.createElement("div");
    root.className = "pxd-root";
    doc.body.append(root);
    let layer = null;
    const toasts = [];
    const pane = createReadPane({
      doc,
      root,
      host: {
        toast: (message) => toasts.push(message),
        renderBlock(node) {
          const wrap = doc.createElement("div");
          wrap.className = "rm-pdf-container";
          const leaf = doc.createElement("div");
          leaf.className = "page";
          leaf.setAttribute("data-page-number", "2");
          leaf.getBoundingClientRect = () => box(0, 0, 600, 800);
          layer = doc.createElement("div");
          layer.className = "textLayer";
          const span = doc.createElement("span");
          span.textContent = "Osmotic water";
          span.getBoundingClientRect = () => box(90, 130, 120, 14);
          layer.append(span);
          leaf.append(layer);
          wrap.append(leaf);
          node.append(wrap);
        },
      },
    });
    pane.open({ blockUid: "pdf1", cardUid: "", title: "Paper", pageUid: "page" });
    const result = await pane.highlightText({ page: 2, bbox: [90, 130, 210, 144], pageSize: { w: 600, h: 800 }, text: "Osmotic" });
    assert.equal(result.path, "picker");
    assert.ok(toasts.includes("Pick a colour to save the highlight"));
    pane.dispose();
  } finally {
    restore();
  }
});
