// Poster P2 item 4: the reader outlines the board's clipped regions, filters to them, and a clipping click opens.
import assert from "node:assert/strict";
import test from "node:test";

import { createClippings } from "../src/view/clipping-view.js";
import { createReadPane } from "../src/view/read-pane.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const highlight = (uid, y) => ({
  uid,
  string: "words #h/yellow",
  order: y,
  props: { "pdf-highlight": { position: { boundingRect: { x1: 100, y1: y, x2: 200, y2: y + 20, width: 1000, height: 1000, pageNumber: 2 }, rects: [], pageNumber: 2 }, type: "text", content: { text: "words" } } },
  children: [],
});

test("the reader outlines clipped regions and 'This board' keeps only their highlights", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const root = doc.createElement("div");
    root.className = "pxd-root";
    doc.body.append(root);
    let leaf = null;
    const counts = [];
    const pane = createReadPane({
      doc,
      root,
      clips: (uid) => (uid === "pdf1" ? [{ page: 2, frac: [0.05, 0.1, 0.4, 0.1], cardUid: "c" }] : []),
      onHighlightsChange: ({ count }) => counts.push(count),
      host: {
        pdfHighlightTree: () => [highlight("inside", 120), highlight("outside", 800)],
        renderBlock(node) {
          const wrap = doc.createElement("div");
          wrap.className = "rm-pdf-container";
          leaf = doc.createElement("div");
          leaf.className = "page";
          leaf.setAttribute("data-page-number", "2");
          wrap.append(leaf);
          node.append(wrap);
        },
      },
    });
    pane.open({ blockUid: "pdf1", cardUid: "card", title: "Paper", pageUid: "page" });
    const rects = leaf.querySelectorAll(".pxd-read__cliprect");
    assert.equal(rects.length, 1);
    assert.equal(rects[0].style.left, "5%");
    assert.equal(rects[0].style.width, "40%");
    const count = () => root.querySelector(".pxd-read__count").textContent;
    assert.equal(count(), "2");
    const toggle = root.querySelector(".pxd-read__thisboard");
    assert.equal(toggle.hidden, false);
    toggle.click();
    assert.equal(count(), "1");
    assert.equal(toggle.getAttribute("aria-pressed"), "true");
    // the card badge keeps the whole count
    assert.deepEqual([...new Set(counts)], [2]);
    toggle.click();
    assert.equal(count(), "2");
    pane.dispose();
  } finally {
    restore();
  }
});

test("a click on a clipping asks to open it; a drag does not", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const opened = [];
    const clippings = createClippings({
      doc,
      host: { blockString: () => "{{[[pdf]]: http://x/y.pdf}}" },
      getLib: () => null,
      bg: { run: () => () => {} },
      onOpen: (pinUid) => opened.push(pinUid),
    });
    const parent = doc.createElement("div");
    doc.body.append(parent);
    clippings.mount(parent, { cardUid: "c", pinUid: "pin", spec: { pdfUid: "pdf1", page: 2, frac: [0, 0, 0.5, 0.5], caption: "" } });
    const face = parent.querySelector(".pxd-clip");
    stub.dispatch(face, "pointerdown", { button: 0, clientX: 10, clientY: 10 });
    stub.dispatch(face, "click", { clientX: 11, clientY: 10 });
    stub.dispatch(face, "pointerdown", { button: 0, clientX: 10, clientY: 10 });
    stub.dispatch(face, "click", { clientX: 60, clientY: 10 });
    assert.deepEqual(opened, ["pin"]);
  } finally {
    restore();
  }
});

test("thirty clippings of one PDF cost one page lookup and one highlight read", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    let covers = 0;
    let trees = 0;
    const jobs = [];
    const clippings = createClippings({
      doc,
      host: {
        blockString: () => "{{[[pdf]]: http://x/y.pdf}}",
        pdfCover: () => { covers += 1; return { pageUid: "pg", pageTitle: "Paper" }; },
        pdfHighlightTree: () => { trees += 1; return [highlight("h", 120)]; },
        watchPage: () => () => {},
      },
      getLib: () => null,
      bg: { run: (part) => { jobs.push(part); return () => {}; } },
    });
    const parent = doc.createElement("div");
    doc.body.append(parent);
    for (let i = 0; i < 30; i += 1) clippings.mount(parent, { cardUid: `c${i}`, pinUid: `p${i}`, spec: { pdfUid: "pdf1", page: 2, frac: [0, 0, 0.5, 0.5], caption: "" } });
    assert.equal(covers, 0);
    for (const job of jobs.splice(0)) job();
    assert.equal(covers, 1);
    assert.equal(trees, 1);
    assert.equal(parent.querySelectorAll(".pxd-clip__mark").length, 30);
    clippings.refresh("pdf1");
    assert.equal(trees, 2);
  } finally {
    restore();
  }
});

test("a clipping waits for pdf.js and draws once Roam has loaded it", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const make = doc.createElement.bind(doc);
    doc.createElement = (tag) => {
      const node = make(tag);
      if (tag === "canvas") node.getContext = () => ({ fillRect() {}, drawImage() {} });
      return node;
    };
    let lib = null;
    const page = { getViewport: () => ({ width: 600, height: 800 }), render: () => ({ promise: Promise.resolve() }) };
    const clippings = createClippings({
      doc,
      host: { blockString: () => "{{[[pdf]]: http://x/y.pdf}}" },
      getLib: () => lib,
      bg: { run: (part) => { part(); return () => {}; } },
    });
    assert.equal(clippings.supports({ pdfUid: "pdf1" }), true);
    const parent = doc.createElement("div");
    doc.body.append(parent);
    const face = clippings.mount(parent, { cardUid: "c", pinUid: "p", spec: { pdfUid: "pdf1", page: 2, frac: [0, 0, 0.5, 0.5], caption: "" } });
    for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setImmediate(resolve));
    assert.match(parent.querySelector(".pxd-clip__note").textContent, /click to load/);
    assert.equal(clippings.stats().renders, 0);
    lib = { getDocument: () => ({ promise: Promise.resolve({ getPage: async () => page }) }) };
    clippings.sharpen();
    for (let i = 0; i < 12; i += 1) await new Promise((resolve) => setImmediate(resolve));
    assert.equal(clippings.stats().renders, 1);
    face.destroy();
    clippings.dispose();
  } finally {
    restore();
  }
});
