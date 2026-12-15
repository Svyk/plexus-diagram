// Poster C2-3: Roam writes PDF highlights on the PDF's home page (:pdf/url), not on the page a reader was opened from.
// One file embedded on two pages: clippings and the reader on either embed read that one page, under one watch.
import assert from "node:assert/strict";
import test from "node:test";

import { createHost } from "../src/host/roam.js";
import { createClippings } from "../src/view/clipping-view.js";
import { createReadPane } from "../src/view/read-pane.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

const URL = "https://example.test/papers/Paper.pdf";
const MACRO = `{{[[pdf]]: ${URL}}}`;
const settle = async () => { for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
const highlightProps = (y) => ({
  "pdf-highlight": { type: "text", content: { text: "words" }, position: { boundingRect: { x1: 100, y1: y, x2: 200, y2: y + 20, width: 1000, height: 1000, pageNumber: 2 }, rects: [], pageNumber: 2 } },
});

function setup() {
  const fake = createFakeRoam();
  fake.roamWatch = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  // Two embeds of one file on two pages, and the file's own page where Roam writes its highlights.
  fake.seedPage({ uid: "labpage01", title: "Lab", children: [{ uid: "pdfaaaaa1", string: MACRO }] });
  fake.seedPage({ uid: "notepage1", title: "Reading notes", children: [{ uid: "pdfbbbbb2", string: MACRO }] });
  fake.seedPage({ uid: "homepage1", title: "Paper.pdf", children: [{ uid: "hlfirst01", string: "words #h/yellow", props: highlightProps(120) }] });
  fake.setQ((query) => {
    if (String(query).includes(":pdf/url")) return [["homepage1", "Paper.pdf"]];
    return [];
  });
  return { fake, host };
}

const addHighlight = async (fake, uid, y) => {
  await fake.api.data.block.create({ location: { "parent-uid": "homepage1", order: "last" }, block: { uid, string: "words #h/green", props: highlightProps(y) } });
  await fake.flush();
  await settle();
};

test("clippings made from either embed share one watch on the home page and repaint together", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const { fake, host } = setup();
    const doc = stub.document;
    const page = { getViewport: () => ({ width: 1000, height: 1000 }), render: () => ({ promise: Promise.resolve() }) };
    const clippings = createClippings({
      doc,
      host,
      getLib: () => ({ getDocument: () => ({ promise: Promise.resolve({ getPage: async () => page }) }) }),
      bg: { run: (part) => { part(); return () => {}; } },
    });
    const parents = ["pdfaaaaa1", "pdfbbbbb2"].map((pdfUid, i) => {
      const parent = doc.createElement("div");
      doc.body.append(parent);
      clippings.mount(parent, { cardUid: `card${i}`, pinUid: `pin${i}`, spec: { pdfUid, page: 2, frac: [0.05, 0.1, 0.4, 0.2], caption: "" } });
      return parent;
    });
    await settle();
    const marks = (parent) => [...parent.querySelectorAll(".pxd-clip__mark")].map((n) => n.getAttribute("data-uid"));
    for (const parent of parents) assert.deepEqual(marks(parent), ["hlfirst01"]);
    assert.equal(clippings.stats().pages, 1);
    assert.equal(host.stats.pageWatches, 1);
    await addHighlight(fake, "hlsecond2", 160);
    for (const parent of parents) assert.deepEqual(marks(parent), ["hlfirst01", "hlsecond2"]);
    clippings.dispose();
    assert.equal(host.stats.pageWatches, 0);
  } finally {
    restore();
  }
});

test("the reader opened on either embed lists the home page's highlights and filters them to the board's clippings", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const { host } = setup();
    const doc = stub.document;
    for (const blockUid of ["pdfaaaaa1", "pdfbbbbb2"]) {
      const root = doc.createElement("div");
      root.className = "pxd-root";
      doc.body.append(root);
      const pane = createReadPane({
        doc,
        root,
        clips: () => [{ page: 2, frac: [0.05, 0.1, 0.4, 0.2], cardUid: "c" }],
        host: {
          pdfCover: (s, o) => host.pdfCover(s, o),
          pdfHighlightTree: (uid) => host.pdfHighlightTree(uid),
          watchPage: (title, cb) => host.watchPage(title, cb),
          renderBlock() {},
        },
      });
      pane.open({ blockUid, cardUid: "card", title: "Paper", source: MACRO });
      assert.equal(root.querySelector(".pxd-read__count").textContent, "1");
      root.querySelector(".pxd-read__thisboard").click();
      assert.equal(root.querySelector(".pxd-read__count").textContent, "1");
      pane.dispose();
    }
    assert.equal(host.stats.pageWatches, 0);
  } finally {
    restore();
  }
});
