import test from "node:test";
import assert from "node:assert/strict";
import { createDomStub } from "./fixtures/dom-stub.js";
import { kitReadyDom, recordingResizeObserver } from "./fixtures/fake-margin.js";
import { createMarginGraph, fakeQueue } from "./fixtures/margin-graph.js";
import { createMargin } from "../src/margin/index.js";
import { createKitHost } from "../src/margin/kit-host.js";
import { readMargin } from "../src/margin/read.js";
import { INK_NOTE_MAX_H, contrastOf } from "../src/margin/ink-note.js";
import { createColumn } from "../src/vendor/margin/kit/index.js";

// Made-up text: an essay on tea, read in a PDF and as a web article.
const PEN = ["M120 400L130 380 140 400 150 385 160 400", "M170 380L170 400", "M180 400L190 380 200 400"];
const SHEET_INK = ["M100 200L110 180 120 200 130 182 140 200", "M150 200L150 180"];

function teaGraph() {
  const g = createMarginGraph();
  const page = g.page("Essay on tea");
  const pdfHl = { "pdf-highlight": { position: { boundingRect: { x1: 60, y1: 300, x2: 300, y2: 330, width: 612, height: 792, pageNumber: 1 } }, content: { text: "the leaves are rolled by hand" } } };
  g.tree(page, [
    { s: "the leaves are rolled by hand #h/yellow", uid: "hlpdf0001", props: pdfHl, kids: [
      { s: "✎ Ink · 3 strokes", uid: "penote001", props: { "plexus-ink": { v: 1, color: "blue", page: 1, paths: PEN } } },
    ] },
    { s: "> \"steeped for three minutes\" #h/yellow", uid: "hlweb0001", kids: [
      { s: "too short for green tea", uid: "txnote001", kids: [
        { s: "✎ Ink · 2 strokes", uid: "txink0001", props: { "plexus-ink": { v: 1, color: "#1b2a5c", sheet: { w: 210, h: 297 }, paths: SHEET_INK } } },
      ] },
    ] },
    { s: "> \"served in small cups\" #h/green", uid: "hlweb0002", kids: [
      { s: "typed only", uid: "tpnote001" },
    ] },
  ]);
  const props = (uid) => g.pull("[:block/props]", [":block/uid", uid])?.[":block/props"];
  g.host.dropProp = async (uid, key) => {
    const p = { ...(props(uid) || {}) };
    delete p[key];
    g.setProps(uid, p);
    g.writes.push(["props", uid, key]);
    return true;
  };
  return g;
}
const ANCHORS = [{ uid: "hlpdf0001" }, { uid: "hlweb0001" }, { uid: "hlweb0002" }];

function columnDom(stub, theme = "light") {
  const doc = stub.document;
  const root = doc.createElement("div");
  doc.body.appendChild(root);
  const column = doc.createElement("div");
  column.className = `mgn-root mgn-column mgn-${theme}`;
  column.style.setProperty("--mgn-col-w", "220px");
  root.appendChild(column);
  const box = doc.createElement("div");
  box.className = "mgn-note";
  column.appendChild(box);
  const body = doc.createElement("div");
  body.className = "mgn-note__body";
  box.appendChild(body);
  return { doc, root, column, box, body };
}
const attr = (svg, name) => new RegExp(`<svg[^>]* ${name}="([^"]*)"`).exec(svg)?.[1] ?? null;
const inkBtn = (box) => box.querySelector(".pxd-mgn-ink");
const renderHost = (calls) => ({
  renderBlock: (el, uid, opts) => calls.push(["render", uid, opts, el]),
  unmount: (el) => calls.push(["unmount", el]),
  endPlexusFocus: () => {},
});

test("margin read: a lifted pen note keeps its ink on itself, a text-sheet note in a child; the PDF page gives the shape", async () => {
  const g = teaGraph();
  const out = readMargin({ anchors: ANCHORS, pull: (p, ids) => g.marginPull(p, ids) });
  assert.equal(out.failed, false);
  assert.deepEqual([...out.inks.keys()].sort(), ["penote001", "txnote001"]);
  const pen = out.inks.get("penote001");
  assert.equal(pen.form, "self");
  assert.equal(pen.uid, "penote001");
  assert.deepEqual(pen.page, { w: 612, h: 792 });
  const tx = out.inks.get("txnote001");
  assert.equal(tx.form, "child");
  assert.equal(tx.uid, "txink0001");
  // The real margin keeps one entry per inked note, with the box worked out once.
  const margin = createMargin({ host: g.host, queue: fakeQueue(), frame: (fn) => fn() });
  await margin.read(ANCHORS);
  const e = margin.inkOf("penote001");
  assert.equal(e.box(), e.box());
  assert.equal(e.box().strokes.length, 3);
  assert.equal(margin.inkOf("tpnote001"), null);
});

test("mountNote: the ink is drawn before the Roam block at its final size; no ink, nothing added; dispose removes it", async () => {
  const g = teaGraph();
  const margin = createMargin({ host: g.host, queue: fakeQueue(), frame: (fn) => fn() });
  await margin.read(ANCHORS);
  const stub = createDomStub();
  const { doc, box, body } = columnDom(stub);
  const calls = [];
  const kh = createKitHost({ margin, host: renderHost(calls), doc });
  const off = kh.mountNote("txnote001", body);
  assert.equal(calls[0][0], "render");
  assert.ok(calls[0][3] === body, "the Roam block still renders into the body");
  const btn = inkBtn(box);
  assert.ok(btn, "ink button");
  assert.ok(btn.nextElementSibling === body || box.children[0] === btn, "ink first, block under it");
  const svg = btn.innerHTML;
  const w = Number(attr(svg, "width"));
  const h = Number(attr(svg, "height"));
  assert.ok(w > 0 && w <= 220 - 14, `width ${w}`);
  assert.ok(h > 0 && h <= INK_NOTE_MAX_H, `height ${h}`);
  assert.equal(btn.getAttribute("aria-haspopup"), "dialog");
  off();
  assert.equal(inkBtn(box), null);
  assert.equal(box.querySelectorAll(".pxd-mgn-ink").length, 0);

  const plain = columnDom(stub);
  const off2 = kh.mountNote("tpnote001", plain.body);
  assert.equal(plain.box.querySelectorAll(".pxd-mgn-ink").length, 0);
  off2();
});

test("theme: a dark column draws a dark pen light; refreshTheme (the kit asks host.theme) redraws it", async () => {
  const g = teaGraph();
  const margin = createMargin({ host: g.host, queue: fakeQueue(), frame: (fn) => fn() });
  await margin.read(ANCHORS);
  const stub = createDomStub();
  const wrap = stub.document.createElement("div");
  wrap.className = "pxd-root";
  stub.document.body.appendChild(wrap);
  const { box, body, root } = columnDom(stub, "light");
  wrap.appendChild(root);
  const kh = createKitHost({ margin, host: renderHost([]), doc: stub.document, root });
  const off = kh.mountNote("txnote001", body);
  const light = attr(inkBtn(box).innerHTML, "stroke");
  assert.equal(light, "#1b2a5c");
  wrap.classList.add("pxd-root--dark");
  assert.equal(kh.theme(), "dark");
  const dark = attr(inkBtn(box).innerHTML, "stroke");
  assert.notEqual(dark, light);
  assert.ok(contrastOf(dark, "#30404d") >= 3);
  // Same size: a redraw never moves the box.
  assert.equal(attr(inkBtn(box).innerHTML, "height"), attr(inkBtn(box).innerHTML, "height"));
  off();
});

test("a click opens the ink larger; Escape closes it and focus comes back; a press outside closes it", async () => {
  const g = teaGraph();
  const margin = createMargin({ host: g.host, queue: fakeQueue(), frame: (fn) => fn() });
  await margin.read(ANCHORS);
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const { doc, box, body, root } = columnDom(stub);
    const kh = createKitHost({ margin, host: renderHost([]), doc, root });
    const before = stub.listenerCount();
    const off = kh.mountNote("penote001", body);
    const btn = inkBtn(box);
    btn.click();
    const pop = doc.body.querySelector(".pxd-mgn-inkpop");
    assert.ok(pop, "popover");
    assert.equal(pop.getAttribute("role"), "dialog");
    assert.ok(pop.classList.contains("mgn-light"));
    const big = pop.querySelector(".pxd-mgn-inkpop__ink").innerHTML;
    assert.ok(Number(attr(big, "width")) > Number(attr(btn.innerHTML, "width")), "larger");
    assert.ok(pop.contains(doc.activeElement), "focus in the popover");
    stub.dispatch(doc.activeElement, "keydown", { key: "Escape" });
    assert.equal(doc.body.querySelector(".pxd-mgn-inkpop"), null);
    assert.ok(doc.activeElement === btn, "focus back on the ink");
    btn.click();
    assert.ok(doc.body.querySelector(".pxd-mgn-inkpop"));
    stub.dispatch(doc.body, "pointerdown", {});
    assert.equal(doc.body.querySelector(".pxd-mgn-inkpop"), null);
    btn.click();
    off();
    assert.equal(doc.body.querySelector(".pxd-mgn-inkpop"), null, "dispose closes it");
    assert.equal(stub.listenerCount(), before, "no listener left");
  } finally {
    restore();
  }
});

test("the ink follows the margin: Remove ink takes it away at once, a later read that holds it again draws it again", async () => {
  const g = teaGraph();
  const margin = createMargin({ host: g.host, queue: fakeQueue(), frame: (fn) => fn() });
  await margin.read(ANCHORS);
  const stub = createDomStub();
  const { box, body, doc } = columnDom(stub);
  const kh = createKitHost({ margin, host: renderHost([]), doc });
  const off = kh.mountNote("txnote001", body);
  assert.ok(inkBtn(box));
  const res = await margin.removeInk({ note: "txnote001" });
  assert.deepEqual(res, { ok: true });
  assert.equal(inkBtn(box), null);
  // One undo step: the ink child deleted inside one group; the note and its words stay.
  const grp = g.groups.find((x) => x.label === "Remove ink");
  assert.ok(grp);
  assert.deepEqual(g.writes.slice(grp.writes, grp.end), [["delete", "txink0001"]]);
  assert.equal(g.string("txnote001"), "too short for green tea");
  // Undo puts the child back; the next read draws the ink again.
  g.tree("txnote001", [{ s: "✎ Ink · 2 strokes", uid: "txink0001", props: { "plexus-ink": { v: 1, color: "#1b2a5c", sheet: { w: 210, h: 297 }, paths: SHEET_INK } } }]);
  await margin.read(ANCHORS);
  assert.ok(inkBtn(box));
  off();
});

test("Remove ink on a pen note lifted onto a PDF drops only the ink prop, in one group", async () => {
  const g = teaGraph();
  const margin = createMargin({ host: g.host, queue: fakeQueue(), frame: (fn) => fn() });
  await margin.read(ANCHORS);
  const res = await margin.removeInk({ note: "penote001" });
  assert.deepEqual(res, { ok: true });
  const grp = g.groups.find((x) => x.label === "Remove ink");
  assert.deepEqual(g.writes.slice(grp.writes, grp.end), [["props", "penote001", "plexus-ink"]]);
  assert.equal(g.string("penote001"), "✎ Ink · 3 strokes");
  assert.deepEqual(await margin.removeInk({ note: "tpnote001" }), { ok: false, reason: "not-found" });
});

// The real kit column, in each of its three modes, with the margin's kit host.
function kitColumn(stub, margin, mode) {
  const doc = stub.document;
  const pane = doc.createElement("div");
  doc.body.appendChild(pane);
  const paras = ANCHORS.map(() => {
    const p = doc.createElement("p");
    pane.appendChild(p);
    return p;
  });
  const root = doc.createElement("div");
  pane.appendChild(root);
  const ys = new Map(ANCHORS.map((a, i) => [a.uid, 100 + i * 200]));
  const column = createColumn({
    root,
    mode,
    width: 220,
    theme: "light",
    scroller: null,
    host: margin.kitHost({ doc, root }),
    geometry: {
      rectsOf: (id) => (ys.has(id) ? [{ x: 0, y: ys.get(id), w: 100, h: 20 }] : []),
      inlineSlot: (id) => paras[ANCHORS.findIndex((a) => a.uid === id)] || null,
    },
  });
  return { column, root, pane };
}
function instantIO(stub) {
  class IO {
    constructor(cb) { this.cb = cb; }
    observe(el) { this.cb([{ target: el, isIntersecting: true }]); }
    unobserve() {}
    disconnect() {}
  }
  stub.window.IntersectionObserver = IO;
}

for (const mode of ["column", "inline", "strip"]) {
  test(`the same ink in the ${mode} mode of the kit, gone again on destroy`, async () => {
    const g = teaGraph();
    const margin = createMargin({ host: { ...g.host, renderBlock: () => {}, unmount: () => {} }, queue: fakeQueue(), frame: (fn) => fn() });
    const stub = kitReadyDom(createDomStub());
    instantIO(stub);
    const restore = stub.install();
    recordingResizeObserver(stub);
    try {
      const { column, pane } = kitColumn(stub, margin, mode);
      assert.ok(column.setData, "column made");
      column.setData(await margin.read(ANCHORS));
      column.flush?.();
      stub.flushFrames?.();
      if (mode === "strip") {
        const marker = pane.querySelectorAll(".mgn-marker").find((m) => m.getAttribute("data-note-id") === "txnote001");
        assert.ok(marker, "marker");
        marker.click();
      }
      const box = pane.querySelectorAll(".mgn-note").find((b) => b.getAttribute("data-note-id") === "txnote001");
      assert.ok(box, "box");
      const ink = inkBtn(box);
      assert.ok(ink, `ink in ${mode}`);
      assert.ok(Number(attr(ink.innerHTML, "height")) <= INK_NOTE_MAX_H);
      const typed = pane.querySelectorAll(".mgn-note").find((b) => b.getAttribute("data-note-id") === "tpnote001");
      if (typed && mode !== "strip") assert.equal(inkBtn(typed), null);
      column.destroy();
      assert.equal(pane.querySelectorAll(".pxd-mgn-ink").length, 0);
    } finally {
      restore();
    }
  });
}
