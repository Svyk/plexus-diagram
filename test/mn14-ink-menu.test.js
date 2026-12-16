// MN-14 item 5: "Remove ink" in the PDF reader's note menu (MN-3), over the real session.margin and its test graph.
import test from "node:test";
import assert from "node:assert/strict";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createMarginGraph, fakeQueue } from "./fixtures/margin-graph.js";
import { createMargin } from "../src/margin/index.js";
import { createReadMargin } from "../src/view/read-margin.js";

const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top });
const settle = async () => { for (let i = 0; i < 8; i += 1) await new Promise((r) => setImmediate(r)); };
const memStore = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

// As test/read-margin-mn3.test.js: the stub DOM with ownerDocument and unobserve, and Roam's PDF reader layout.
function stubDom() {
  const stub = createDomStub({ width: 1200, height: 800 });
  const d = stub.document;
  const RO = stub.window.ResizeObserver;
  if (!RO.prototype.unobserve) RO.prototype.unobserve = function unobserve() {};
  const make = d.createElement.bind(d);
  d.createElement = (tag) => {
    const el = make(tag);
    Object.defineProperty(el, "ownerDocument", { value: d, enumerable: false, configurable: true });
    return el;
  };
  return stub;
}
function reader(stub) {
  const d = stub.document;
  const mk = (cls) => {
    const el = d.createElement("div");
    el.className = cls;
    return el;
  };
  const pane = mk("pxd-read");
  const stage = mk("pxd-read__stage");
  const live = mk("pxd-read__live");
  const wrap = mk("rm-pdf-container");
  const scroller = mk("PdfHighlighter");
  scroller._rect = box(0, 0, 900, 600);
  const viewer = mk("pdfViewer");
  const page = mk("page");
  page.setAttribute("data-page-number", "1");
  page._rect = box(20, 10, 600, 800);
  viewer.append(page);
  scroller.append(viewer);
  wrap.append(scroller);
  live.append(wrap);
  stage.append(live);
  pane.append(stage);
  d.body.append(pane);
  return { pane, stage, live };
}
const shape = (uid, y) => ({ uid, page: 1, rects: [{ x: 0.1, y, w: 0.3, h: 0.02 }], color: "yellow", area: false });

function teaGraph() {
  const g = createMarginGraph();
  const page = g.page("Essay on tea");
  const hl = { "pdf-highlight": { position: { boundingRect: { width: 612, height: 792, pageNumber: 1 } }, content: { text: "the leaves are rolled" } } };
  g.tree(page, [
    { s: "the leaves are rolled #h/yellow", uid: "hlpdf0001", props: hl, kids: [
      { s: "✎ Ink · 2 strokes", uid: "penote001", props: { "plexus-ink": { v: 1, color: "blue", page: 1, paths: ["M120 400L160 380", "M170 380L170 400"] } } },
    ] },
    { s: "steeped for three minutes #h/yellow", uid: "hlpdf0002", props: hl, kids: [{ s: "typed only", uid: "tpnote001" }] },
  ]);
  g.host.dropProp = async (uid, key) => {
    const p = { ...(g.pull("[:block/props]", [":block/uid", uid])?.[":block/props"] || {}) };
    delete p[key];
    g.setProps(uid, p);
    g.writes.push(["props", uid, key]);
    return true;
  };
  return g;
}

test("the note menu offers Remove ink only on a note with ink; it asks first, then drops the ink in one undo step", async () => {
  const g = teaGraph();
  const margin = createMargin({ host: g.host, queue: fakeQueue(), storage: memStore(), win: {}, doc: null, frame: (fn) => fn() });
  const stub = stubDom();
  const restore = stub.install();
  try {
    const r = reader(stub);
    const mg = createReadMargin({ doc: stub.document, live: r.live, pane: r.pane, dockParent: r.stage, margin, storage: memStore() });
    mg.setShapes([shape("hlpdf0001", 0.1), shape("hlpdf0002", 0.5)]);
    mg.attach();
    await settle();
    stub.flushFrames();
    const noteBox = (id) => mg.element().querySelectorAll(".mgn-note").find((n) => n.getAttribute("data-note-id") === id);
    assert.ok(noteBox("penote001"), "the pen note shows");
    assert.ok(noteBox("penote001").querySelector(".pxd-mgn-ink"), "with its ink");
    assert.equal(g.writes.length, 0, "opening writes nothing");

    // A typed note: the menu as before.
    noteBox("tpnote001").querySelector(".pxd-mgn-more").click();
    assert.deepEqual(mg.element().querySelectorAll(".pxd-mgn-menu__item").map((b) => b.getAttribute("data-mgn-act")), ["board", "open"]);
    noteBox("tpnote001").querySelector(".pxd-mgn-more").click();

    // The inked note: Remove ink… asks; Cancel writes nothing.
    const more = noteBox("penote001").querySelector(".pxd-mgn-more");
    more.click();
    const ask = () => mg.element().querySelectorAll(".pxd-mgn-menu__item").find((b) => b.getAttribute("data-mgn-act") === "ink");
    assert.equal(ask().textContent, "Remove ink…");
    ask().click();
    const items = mg.element().querySelectorAll(".pxd-mgn-menu__item").map((b) => b.getAttribute("data-mgn-act"));
    assert.deepEqual(items, ["ink-yes", "ink-no"]);
    assert.ok(mg.element().querySelector(".pxd-mgn-menu__ask"));
    assert.equal(stub.document.activeElement.getAttribute("data-mgn-act"), "ink-no", "Cancel has the focus");
    stub.document.activeElement.click();
    await settle();
    assert.equal(g.writes.length, 0);
    assert.equal(mg.element().querySelector(".pxd-mgn-menu"), null);

    more.click();
    ask().click();
    mg.element().querySelectorAll(".pxd-mgn-menu__item").find((b) => b.getAttribute("data-mgn-act") === "ink-yes").click();
    await settle();
    const grp = g.groups.find((x) => x.label === "Remove ink");
    assert.ok(grp, "one group");
    assert.deepEqual(g.writes.slice(grp.writes, grp.end), [["props", "penote001", "plexus-ink"]]);
    assert.equal(g.writes.length, 1);
    assert.equal(noteBox("penote001").querySelector(".pxd-mgn-ink"), null, "the ink is gone from the box");
    assert.equal(g.string("penote001"), "✎ Ink · 2 strokes", "the note's words stay");
    mg.destroy();
  } finally { restore(); }
});

// MN14-F: the question tells the truth. A pen note's own ink under a PDF highlight is also drawn on the PDF page, so
// the question says the strokes leave the page; a note lifted from a text sheet keeps its ink in a child, and the
// question stays as it was. askFor(id) opens the question on that note and answers Cancel.
async function askFor(id) {
  const g = createMarginGraph();
  const page = g.page("Essay on tea");
  const hl = { "pdf-highlight": { position: { boundingRect: { width: 612, height: 792, pageNumber: 1 } }, content: { text: "the leaves are rolled" } } };
  g.tree(page, [
    { s: "the leaves are rolled #h/yellow", uid: "hlpdf0001", props: hl, kids: [
      { s: "✎ Ink · 1 stroke", uid: "penote001", props: { "plexus-ink": { v: 1, color: "blue", page: 1, paths: ["M120 400L160 380"] } } },
    ] },
    { s: "steeped for three minutes #h/yellow", uid: "hlpdf0002", props: hl, kids: [
      { s: "too short for green tea", uid: "txnote001", kids: [
        { s: "✎ Ink · 1 stroke", uid: "txink0001", props: { "plexus-ink": { v: 1, color: "#202020", sheet: { w: 210, h: 297 }, paths: ["M100 100L300 200"] } } },
      ] },
    ] },
  ]);
  const margin = createMargin({ host: g.host, queue: fakeQueue(), storage: memStore(), win: {}, doc: null, frame: (fn) => fn() });
  const stub = stubDom();
  const restore = stub.install();
  try {
    const r = reader(stub);
    const mg = createReadMargin({ doc: stub.document, live: r.live, pane: r.pane, dockParent: r.stage, margin, storage: memStore() });
    mg.setShapes([shape("hlpdf0001", 0.1), shape("hlpdf0002", 0.5)]);
    mg.attach();
    await settle();
    stub.flushFrames();
    const note = mg.element().querySelectorAll(".mgn-note").find((n) => n.getAttribute("data-note-id") === id);
    note.querySelector(".pxd-mgn-more").click();
    mg.element().querySelectorAll(".pxd-mgn-menu__item").find((b) => b.getAttribute("data-mgn-act") === "ink").click();
    const text = mg.element().querySelector(".pxd-mgn-menu__ask").textContent;
    stub.document.activeElement.click(); // Cancel
    await settle();
    const form = margin.inkOf(id)?.form;
    mg.destroy();
    return { text, form, writes: g.writes.length };
  } finally { restore(); }
}

test("Remove ink on a pen note's own ink under a PDF highlight says the pen strokes also leave the PDF page", async () => {
  const got = await askFor("penote001");
  assert.equal(got.form, "self");
  assert.equal(got.text, "Remove this note's ink? Its words stay. The pen strokes also leave the PDF page.");
  assert.equal(got.writes, 0, "asking writes nothing");
});

test("Remove ink on a note whose ink is a child keeps the present question", async () => {
  const got = await askFor("txnote001");
  assert.equal(got.form, "child");
  assert.equal(got.text, "Remove this note's ink? Its words stay.");
  assert.equal(got.writes, 0, "asking writes nothing");
});

// LIVE-I: an undone Remove ink puts the prop back without any write of ours and without a change in the note list;
// the reader's page watch hears it (setShapes with the same highlights) and the margin draws the ink again.
test("after Remove ink, an undo heard through the page watch brings the ink back into the margin", async () => {
  const g = teaGraph();
  const margin = createMargin({ host: g.host, queue: fakeQueue(), storage: memStore(), win: {}, doc: null, frame: (fn) => fn() });
  const stub = stubDom();
  const restore = stub.install();
  try {
    const r = reader(stub);
    const mg = createReadMargin({ doc: stub.document, live: r.live, pane: r.pane, dockParent: r.stage, margin, storage: memStore(), noticeMs: 5 });
    const shapes = [shape("hlpdf0001", 0.1), shape("hlpdf0002", 0.5)];
    mg.setShapes(shapes);
    mg.attach();
    await settle();
    stub.flushFrames();
    const inkIn = () => Boolean(mg.element().querySelectorAll(".mgn-note").find((n) => n.getAttribute("data-note-id") === "penote001")?.querySelector(".pxd-mgn-ink"));
    const stored = g.pull("[:block/props]", [":block/uid", "penote001"])[":block/props"];
    assert.equal(inkIn(), true);
    assert.equal((await margin.removeInk({ note: "penote001" })).ok, true);
    await settle();
    stub.flushFrames();
    assert.equal(inkIn(), false, "removed");
    const reads = mg.stats().reads;

    g.setProps("penote001", stored); // Roam's undo
    mg.setShapes(shapes); // the reader's page watch: same highlights
    mg.setShapes(shapes); // a run of notices reads once
    stub.flushTimers();
    await settle();
    stub.flushFrames();
    assert.equal(mg.stats().reads, reads + 1, "one read for the run");
    assert.equal(inkIn(), true, "the ink is back in the margin");
    assert.equal(g.writes.length, 1, "nothing written by the re-read");
    mg.destroy();
  } finally { restore(); }
});
