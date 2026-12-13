// HEP-11 (R11 W2-C): pen notes and typed notes on PDF pages. Model, overlay layer, pane wiring, CSS scope, pieces.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { highlightModel } from "../src/model/highlight.js";
import {
  ANNOT_COLORS, INK_KEY, NOTE_KEY, cleanStrokes, highlightPositionFor, inkElements, notesAnchorPlan, pageFraction,
  pdfAnnotationsByPage, pdfAnnotationsOnPage, planPdfPenNote, planPdfTextNote, safeInkPath, scaledRect, strokesBox,
  validHighlightProps,
} from "../src/model/pdf-annotate.js";
import { createPdfAnnotateLayer, GROUP_IDLE_MS } from "../src/view/pdf-annotate-layer.js";
import { createReadPane } from "../src/view/read-pane.js";
import { tipEntry } from "../src/view/tooltip-text.js";
import { PIECES } from "../scripts/pieces.mjs";
import { createDomStub } from "./fixtures/dom-stub.js";

const PAGE = { pageNumber: 2, width: 600, height: 800 };

function uids() {
  let n = 0;
  return () => `uid${String(++n).padStart(6, "0")}`;
}

// The keys a Roam pull gives back: colon keywords all the way down.
function colonize(value) {
  if (Array.isArray(value)) return value.map(colonize);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[`:${k}`] = colonize(v);
    return out;
  }
  return value;
}

// Apply create ops to a page tree the way Roam would store them, for round trips.
function applyOps(tree, ops) {
  const byUid = new Map();
  const index = (nodes) => { for (const n of nodes) { byUid.set(n.uid, n); index(n.children || []); } };
  index(tree);
  const root = { uid: "PAGE", children: tree };
  byUid.set("PAGE", root);
  for (const op of ops) {
    const node = { uid: op.uid, string: op.string, props: op.props ? colonize(op.props) : {}, children: [] };
    byUid.get(op.parentUid).children.push(node);
    byUid.set(op.uid, node);
  }
  return root.children;
}

const roamHighlight = (uid, page, extra = {}) => ({
  uid,
  string: `Some passage #h/green`,
  props: {
    ":pdf-highlight": {
      ":type": "text",
      ":content": { ":text": "Some passage" },
      ":position": {
        ":boundingRect": { ":x1": 10, ":y1": 20, ":x2": 110, ":y2": 40, ":width": 600, ":height": 800, ":pageNumber": page },
        ":rects": [{ ":x1": 10, ":y1": 20, ":x2": 110, ":y2": 40, ":width": 600, ":height": 800, ":pageNumber": page }],
      },
      ":id": uid,
    },
    ":pdf-content-hash": "abc123hash",
    ...extra,
  },
  children: [],
});

const base = (tree = []) => ({
  pageUid: "PAGE",
  tree,
  authorTitle: "Svy",
  dateTitle: "December 12th, 2026",
  pageAttrs: { contentHash: "pagehash" },
  generateUid: uids(),
});

test("pageFraction and scaledRect: page fractions to Roam's scaled rect", () => {
  const rect = { left: 100, top: 50, width: 600, height: 800 };
  assert.deepEqual(pageFraction(400, 450, rect), { fx: 0.5, fy: 0.5 });
  assert.equal(pageFraction(50, 450, rect), null);
  assert.deepEqual(pageFraction(50, 450, rect, { clamp: true }), { fx: 0, fy: 0.5 });
  assert.equal(pageFraction(1, 1, { left: 0, top: 0, width: 0, height: 10 }), null);
  const r = scaledRect({ x1: 0.5, y1: 0.25, x2: 0.1, y2: 0.75 }, PAGE);
  assert.deepEqual(r, { x1: 60, y1: 200, x2: 300, y2: 600, width: 600, height: 800, pageNumber: 2 });
  assert.equal(scaledRect({ x1: 0.2, y1: 0.2, x2: 0.2, y2: 0.4 }, PAGE), null, "zero width");
  assert.equal(scaledRect({ x1: 0, y1: 0, x2: 1, y2: 1 }, { pageNumber: 0, width: 1, height: 1 }), null);
  const pos = highlightPositionFor({ x1: 0, y1: 0, x2: 1, y2: 1 }, PAGE);
  assert.equal(pos.pageNumber, 2);
  assert.deepEqual(pos.rects, [pos.boundingRect]);
  assert.notEqual(pos.rects[0], pos.boundingRect, "rects hold a copy");
});

test("planPdfTextNote on a page with no notes yet: Notes by, date, highlight, note child, in that order", () => {
  const plan = planPdfTextNote({ ...base(), point: { fx: 0.5, fy: 0.5 }, text: "  check this  ", color: "blue", page: PAGE });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.ops.map((op) => op.string), ["Notes by [[Svy]]", "[[December 12th, 2026]]", "Note #h/blue", "check this"]);
  const [notes, date, hl, child] = plan.ops;
  assert.equal(notes.parentUid, "PAGE");
  assert.equal(date.parentUid, notes.uid);
  assert.equal(hl.parentUid, date.uid);
  assert.equal(child.parentUid, hl.uid);
  assert.equal(plan.highlightUid, hl.uid);
  assert.deepEqual(Object.keys(hl.props).sort(), ["pdf-content-hash", "pdf-highlight"]);
  assert.equal(hl.props["pdf-content-hash"], "pagehash");
  const rec = hl.props["pdf-highlight"];
  assert.equal(rec.type, "text");
  assert.equal(rec.id, hl.uid, ":id is the block uid");
  assert.deepEqual(rec.content, { text: "Note" });
  const b = rec.position.boundingRect;
  assert.equal(b.pageNumber, 2);
  assert.equal(b.width, 600);
  assert.ok(b.x1 < 300 && b.x2 > 300 && b.y1 < 400 && b.y2 > 400, "the rect sits around the click");
  assert.ok(validHighlightProps(hl.props, hl.uid));
  assert.deepEqual(Object.keys(child.props), [NOTE_KEY]);
  assert.equal(child.props[NOTE_KEY].x, 0.5);
  assert.equal(notes.props, undefined, "the levels above carry no props");
});

test("an existing Notes by and today's date are reused; a sibling highlight's hash keys are copied", () => {
  const tree = [{ uid: "NB1", string: "Notes by [[Svy]]", props: {}, children: [{ uid: "D1", string: "[[December 12th, 2026]]", props: {}, children: [roamHighlight("H0", 1, { ":pdf-fingerprints": ["fp1", null] })] }] }];
  const plan = planPdfTextNote({ ...base(tree), point: { fx: 0.99, fy: 0.001 }, text: "edge", page: PAGE });
  assert.equal(plan.ok, true);
  assert.equal(plan.ops.length, 2);
  assert.equal(plan.ops[0].parentUid, "D1");
  assert.equal(plan.ops[0].props["pdf-content-hash"], "abc123hash");
  assert.deepEqual(plan.ops[0].props["pdf-fingerprints"], ["fp1", null]);
  const b = plan.ops[0].props["pdf-highlight"].position.boundingRect;
  assert.ok(b.x2 <= 600 && b.y1 >= 0, "a click at the edge stays on the page");
});

test("a new day under an existing Notes by; no author: one Notes by is used, none refuses", () => {
  const tree = [{ uid: "NB1", string: "Notes by [[Ann]]", props: {}, children: [{ uid: "D0", string: "[[December 1st, 2026]]", children: [] }] }];
  const anchor = notesAnchorPlan(tree, { pageUid: "PAGE", authorTitle: "", dateTitle: "December 12th, 2026", generateUid: uids() });
  assert.equal(anchor.author, "Ann");
  assert.equal(anchor.notesUid, "NB1");
  assert.deepEqual(anchor.ops.map((op) => [op.parentUid, op.string]), [["NB1", "[[December 12th, 2026]]"]]);
  const none = planPdfTextNote({ ...base([]), authorTitle: "", point: { fx: 0.5, fy: 0.5 }, text: "x", page: PAGE });
  assert.deepEqual(none, { ok: false, reason: "no-author" });
  assert.equal(planPdfTextNote({ ...base(), point: { fx: 0.5, fy: 0.5 }, text: "   ", page: PAGE }).reason, "no-text");
  assert.equal(planPdfTextNote({ ...base(), point: { fx: 0.5, fy: 0.5 }, text: "x", page: { pageNumber: 1 } }).reason, "no-page-size");
  assert.equal(planPdfTextNote({ ...base(), pageUid: "", point: { fx: 0.5, fy: 0.5 }, text: "x", page: PAGE }).reason, "no-page");
});

test("planPdfPenNote: the box holds every stroke, the ink child keeps page-space paths, Excalidraw elements on request", () => {
  const strokes = [[[0.2, 0.3], [0.25, 0.35], [0.3, 0.3]], [[0.6, 0.62]]];
  const plan = planPdfPenNote({ ...base(), strokes, color: "red", page: PAGE });
  assert.equal(plan.ok, true);
  const hl = plan.ops[2];
  assert.equal(hl.string, "Pen note #h/red");
  const b = hl.props["pdf-highlight"].position.boundingRect;
  assert.ok(b.x1 <= 0.2 * 600 && b.x2 >= 0.6 * 600 && b.y1 <= 0.3 * 800 && b.y2 >= 0.62 * 800);
  const ink = plan.ops[3].props[INK_KEY];
  assert.equal(ink.color, "red");
  assert.equal(ink.page, 2);
  assert.equal(ink.paths.length, 2);
  assert.equal(ink.paths[1], "M600 620L600 620", "a tap is a dot");
  assert.equal(ink.elements, undefined);
  assert.match(plan.ops[3].string, /2 strokes/);
  const withEx = planPdfPenNote({ ...base(), strokes, page: PAGE, excalidraw: true });
  const els = withEx.ops[3].props[INK_KEY].elements;
  assert.equal(els.length, 2);
  assert.equal(els[0].type, "freedraw");
  assert.deepEqual(els[0].points[0], [0, 0]);
  assert.equal(els[0].x, 120);
  assert.deepEqual(inkElements([[[0, 0], [1, 1]]], { width: 10, height: 20 })[0].points[1], [10, 20]);
  assert.equal(planPdfPenNote({ ...base(), strokes: [], page: PAGE }).reason, "no-ink");
  assert.equal(planPdfPenNote({ ...base(), strokes: [[[NaN, 1]]], page: PAGE }).reason, "no-ink");
});

test("strokes are simplified and capped; strokesBox has a floor", () => {
  const line = Array.from({ length: 50 }, (_, i) => [i / 100, 0.5]);
  assert.deepEqual(cleanStrokes([line])[0], [[0, 0.5], [0.49, 0.5]]);
  const box = strokesBox([[[0.5, 0.5]]]);
  assert.ok(box.x2 - box.x1 >= 0.004 - 1e-9 && box.y2 - box.y1 >= 0.004 - 1e-9);
  const corner = strokesBox([[[0, 0]]]);
  assert.equal(corner.x1, 0);
  assert.ok(corner.x2 > 0);
});

test("validHighlightProps: Roam's keys only, finite rects on the page, :id matching", () => {
  const plan = planPdfTextNote({ ...base(), point: { fx: 0.3, fy: 0.3 }, text: "x", page: PAGE });
  const props = plan.ops[2].props;
  const uid = plan.highlightUid;
  assert.equal(validHighlightProps(props, uid), true);
  assert.equal(validHighlightProps({ ...props, plexus: {} }, uid), false, "no Plexus key on the highlight");
  assert.equal(validHighlightProps(props, "other"), false);
  const bad = structuredClone(props);
  bad["pdf-highlight"].position.boundingRect.x2 = 9999;
  assert.equal(validHighlightProps(bad, uid), false);
  const nan = structuredClone(props);
  nan["pdf-highlight"].position.rects[0].y1 = NaN;
  assert.equal(validHighlightProps(nan, uid), false);
});

test("round trip: what a plan writes reads back as overlay items and as an ordinary highlight card", () => {
  let tree = [roamHighlight("H0", 2)];
  const pen = planPdfPenNote({ ...base(tree), strokes: [[[0.1, 0.1], [0.2, 0.2]]], page: PAGE, color: "purple" });
  tree = applyOps(tree, pen.ops);
  const note = planPdfTextNote({ ...base(tree), point: { fx: 0.4, fy: 0.6 }, text: "why?", page: PAGE, color: "green" });
  assert.equal(note.ops.length, 2, "the second note reuses the first note's Notes by and date");
  tree = applyOps(tree, note.ops);
  const items = pdfAnnotationsOnPage(tree, 2);
  assert.deepEqual(items.map((it) => it.kind), ["ink", "note"]);
  assert.equal(items[0].color, "purple");
  assert.deepEqual(items[0].paths, ["M100 100L200 200"]);
  assert.equal(items[1].text, "why?");
  assert.equal(items[1].x, 0.4);
  assert.equal(items[1].uid, note.highlightUid);
  assert.deepEqual(pdfAnnotationsOnPage(tree, 1), []);
  assert.deepEqual([...pdfAnnotationsByPage(tree).keys()], [2]);
  const hlNode = tree.find((n) => n.string.startsWith("Notes by")).children[0].children.find((n) => n.uid === note.highlightUid);
  const card = highlightModel({ string: hlNode.string, props: hlNode.props, children: hlNode.children });
  assert.equal(card.type, "text");
  assert.equal(card.page, 2);
  assert.equal(card.color, "green");
  assert.equal(card.text, "Note");
  assert.equal(card.note, "why?");
});

test("stored ink paths are filtered before they reach the DOM", () => {
  assert.equal(safeInkPath("M1 2L3 4 5 6"), "M1 2L3 4 5 6");
  assert.equal(safeInkPath("M1 2 Z"), "");
  assert.equal(safeInkPath("<script>"), "");
  assert.equal(safeInkPath(42), "");
});

function readerFixture(stub, pages = [1, 2]) {
  const doc = stub.document;
  const pane = doc.createElement("div");
  pane.className = "pxd-read";
  doc.body.append(pane);
  const head = doc.createElement("div");
  pane.append(head);
  const closeBtn = doc.createElement("button");
  head.append(closeBtn);
  const live = doc.createElement("div");
  pane.append(live);
  const pageEls = pages.map((n) => {
    const p = doc.createElement("div");
    p.className = "page";
    p.setAttribute("data-page-number", String(n));
    p._rect = { left: 0, top: (n - 1) * 800, width: 600, height: 800, right: 600, bottom: n * 800 };
    live.append(p);
    return p;
  });
  return { doc, pane, head, closeBtn, live, pageEls };
}

function writeHost(tree) {
  const log = { groups: 0, creates: [] };
  let n = 0;
  const host = {
    pdfHighlightTree: () => tree.value,
    q: (query) => (query.includes(":user/uid") ? [["Svy"]] : [["pagehash"]]),
    generateUid: () => `gen${String(++n).padStart(6, "0")}`,
    async group(fn) { log.groups += 1; return fn(); },
    async createBlock(op) { log.creates.push(op); tree.value = applyOps(tree.value, [op]); return op.uid; },
  };
  return { host, log };
}

const ov = (pageEl) => [...pageEl.children].find((c) => c.hasAttribute("data-pxd-ann")) || null;

test("layer: tools in the head, Pen draws, a pause saves one undo group, the saved ink paints and pins click", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const before = stub.listenerCount();
    const f = readerFixture(stub);
    const tree = { value: [] };
    const { host, log } = writeHost(tree);
    const pins = [];
    const layer = createPdfAnnotateLayer({
      doc: f.doc, readerEl: f.live, floatHost: f.pane, toolsParent: f.head, toolsBefore: f.closeBtn, host,
      pdf: () => ({ pageUid: "PAGE" }), now: () => new Date(2026, 11, 12).getTime(), authorTitle: () => "Svy", onPinClick: (uid) => pins.push(uid),
    });
    const tools = f.head.querySelector(".pxd-read__ann");
    assert.equal([...f.head.children].indexOf(tools), 0, "before the close button");
    for (const b of tools.querySelectorAll("button")) {
      assert.ok(tipEntry(b.getAttribute("data-tip")), b.className);
      assert.equal(b.getAttribute("title"), null);
    }
    assert.equal(ov(f.pageEls[0]), null, "nothing on the pages while off and empty");
    stub.dispatch(f.head.querySelector(".pxd-read__annpen"), "click");
    assert.equal(layer.mode(), "pen");
    assert.equal(f.head.querySelector(".pxd-read__annswatches").hasAttribute("hidden"), false);
    stub.dispatch([...f.head.querySelectorAll(".pxd-read__annswatch")].find((b) => b.getAttribute("data-color") === "red"), "click");
    assert.equal(layer.color(), "red");
    const o2 = ov(f.pageEls[1]);
    assert.ok(o2.classList.contains("pxd-pdfann--draw"));
    o2._rect = f.pageEls[1]._rect;
    const down = stub.dispatch(o2, "pointerdown", { button: 0, pointerId: 1, clientX: 60, clientY: 880 });
    assert.equal(down.defaultPrevented, true);
    assert.equal(down.propagationStopped, true, "Roam's reader never sees the pen press");
    stub.dispatch(o2, "pointermove", { pointerId: 1, clientX: 120, clientY: 960 });
    stub.dispatch(o2, "pointerup", { pointerId: 1, clientX: 120, clientY: 960 });
    assert.equal(layer.pendingStrokes(), 1);
    assert.equal(log.creates.length, 0, "nothing written before the pause");
    stub.flushTimers();
    await layer.idle();
    assert.equal(log.groups, 1);
    assert.deepEqual(log.creates.map((c) => c.string), ["Notes by [[Svy]]", "[[December 12th, 2026]]", "Pen note #h/red", "✎ Ink · 1 stroke"]);
    const rec = log.creates[2].props["pdf-highlight"];
    assert.equal(rec.position.boundingRect.pageNumber, 2);
    assert.ok(validHighlightProps(log.creates[2].props, log.creates[2].uid));
    assert.equal(o2.querySelectorAll(".pxd-pdfann__saved path").length, 1, "the saved ink is drawn");

    stub.dispatch(f.head.querySelector(".pxd-read__annnote"), "click");
    assert.equal(layer.mode(), "note");
    const o1 = ov(f.pageEls[0]);
    o1._rect = f.pageEls[0]._rect;
    stub.dispatch(o1, "pointerdown", { button: 0, pointerId: 2, clientX: 300, clientY: 400 });
    const pop = f.pane.querySelector(".pxd-pdfann-pop");
    assert.ok(pop);
    assert.equal(pop.getAttribute("role"), "dialog");
    assert.equal(pop.getAttribute("aria-modal"), "true");
    const input = pop.querySelector(".pxd-pdfann-pop__text");
    input.value = "look here";
    const enter = stub.dispatch(input, "keydown", { key: "Enter" });
    assert.equal(enter.defaultPrevented, true);
    assert.equal(f.pane.querySelector(".pxd-pdfann-pop"), null);
    await layer.idle();
    assert.equal(log.groups, 2);
    assert.deepEqual(log.creates.slice(4).map((c) => c.string), ["Note #h/red", "look here"]);
    const pin = o1.querySelector(".pxd-pdfann__pin");
    assert.ok(pin, "a pin for the typed note");
    assert.equal(pin.getAttribute("data-note"), "look here");
    stub.dispatch(pin, "click");
    assert.deepEqual(pins, [log.creates[4].uid]);

    stub.dispatch(o1, "pointerdown", { button: 0, pointerId: 3, clientX: 100, clientY: 100 });
    assert.ok(f.pane.querySelector(".pxd-pdfann-pop"));
    assert.equal(layer.escape(), true, "Escape closes the box first");
    assert.equal(f.pane.querySelector(".pxd-pdfann-pop"), null);
    assert.equal(layer.escape(), true, "then puts the tool down");
    assert.equal(layer.mode(), "off");
    assert.equal(layer.escape(), false);
    assert.equal(o1.classList.contains("pxd-pdfann--note"), false);
    assert.equal(log.groups, 2, "Escape wrote nothing");
    assert.ok(layer.owns(pin));
    assert.equal(layer.owns(f.head), false);

    layer.dispose();
    assert.equal(f.head.querySelector(".pxd-read__ann"), null);
    assert.equal(f.live.querySelectorAll("[data-pxd-ann]").length, 0);
    assert.equal(stub.listenerCount(), before, "no listener left behind");
  } finally {
    restore();
  }
});

test("layer: Escape drops strokes not saved yet; a PDF switch saves them; no page uid refuses with a toast", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const f = readerFixture(stub, [1]);
    const tree = { value: [] };
    const { host, log } = writeHost(tree);
    const toasts = [];
    let pageUid = "PAGE";
    const layer = createPdfAnnotateLayer({ doc: f.doc, readerEl: f.live, floatHost: f.pane, toolsParent: f.head, host, pdf: () => ({ pageUid }), authorTitle: () => "Svy", toast: (m) => toasts.push(m) });
    layer.setMode("pen");
    const o = ov(f.pageEls[0]);
    o._rect = f.pageEls[0]._rect;
    const stroke = () => {
      stub.dispatch(o, "pointerdown", { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
      stub.dispatch(o, "pointermove", { pointerId: 1, clientX: 50, clientY: 60 });
      stub.dispatch(o, "pointerup", { pointerId: 1 });
    };
    stroke();
    assert.equal(layer.escape(), true);
    assert.equal(layer.pendingStrokes(), 0);
    stub.flushTimers();
    await layer.idle();
    assert.equal(log.creates.length, 0);
    stroke();
    layer.reset();
    pageUid = "OTHER";
    await layer.idle();
    assert.equal(log.groups, 1, "the strokes drawn before the switch were saved");
    assert.equal(log.creates[0].parentUid, "PAGE", "on the PDF they were drawn on");
    assert.equal(layer.mode(), "off");
    assert.equal(f.live.querySelectorAll("[data-pxd-ann]").length, 0);
    pageUid = "";
    layer.setMode("pen");
    const o2 = ov(f.pageEls[0]);
    o2._rect = f.pageEls[0]._rect;
    stub.dispatch(o2, "pointerdown", { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    stub.dispatch(o2, "pointerup", { pointerId: 1 });
    stub.flushTimers();
    await layer.idle();
    assert.equal(log.groups, 1);
    assert.match(toasts.join(" "), /no notes page/);
    layer.dispose();
  } finally {
    restore();
  }
});

test("layer: off, saved notes still draw, and the overlay takes no pointer except its pins", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const f = readerFixture(stub, [1, 2]);
    let tree = [roamHighlight("H0", 2)];
    tree = applyOps(tree, planPdfTextNote({ ...base(tree), point: { fx: 0.5, fy: 0.5 }, text: "pinned", page: PAGE }).ops);
    const layer = createPdfAnnotateLayer({ doc: f.doc, readerEl: f.live, host: { pdfHighlightTree: () => tree }, pdf: () => ({ pageUid: "PAGE" }) });
    layer.refresh();
    assert.equal(ov(f.pageEls[0]), null);
    const o = ov(f.pageEls[1]);
    assert.ok(o);
    assert.equal(o.classList.contains("pxd-pdfann--draw") || o.classList.contains("pxd-pdfann--note"), false);
    const down = stub.dispatch(o, "pointerdown", { button: 0, clientX: 5, clientY: 5 });
    assert.equal(down.defaultPrevented, false, "off: the reader keeps its own press");
    assert.equal(o.querySelectorAll(".pxd-pdfann__pin").length, 1);
    assert.equal(layer.stats().observing, true, "a page re-render puts the pins back");
    o.remove();
    stub.flushMutations?.();
    stub.flushFrames();
    assert.ok(ov(f.pageEls[1]), "re-mounted after pdf.js dropped it");
    layer.dispose();
    assert.equal(layer.stats().observing, false);
  } finally {
    restore();
  }
});

test("read pane: Pen and Note sit in the header, tips and no native title, Escape puts the tool down first", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const root = doc.createElement("div");
    root.className = "pxd-root";
    doc.body.append(root);
    const before = stub.listenerCount();
    const pane = createReadPane({ doc, root, graph: "notes", host: { renderBlock() {} } });
    pane.open({ blockUid: "blk", cardUid: "card", title: "A", pageUid: "page", source: "{{[[pdf]]: https://example.test/a.pdf}}" });
    const head = root.querySelector(".pxd-read__head");
    const pen = head.querySelector(".pxd-read__annpen");
    const note = head.querySelector(".pxd-read__annnote");
    assert.ok(pen && note);
    assert.ok([...head.children].indexOf(head.querySelector(".pxd-read__ann")) < [...head.children].indexOf(head.querySelector(".pxd-read__close")));
    for (const b of [pen, note]) {
      assert.ok(tipEntry(b.getAttribute("data-tip")));
      assert.equal(b.getAttribute("title"), null);
    }
    stub.dispatch(pen, "click");
    assert.equal(pane.annotate().mode(), "pen");
    stub.dispatch(pen, "keydown", { key: "Escape" });
    assert.equal(pane.annotate().mode(), "off");
    assert.equal(pane.isOpen(), true, "the first Escape only put the pen down");
    // Escape while focus is inside .rm-pdf-container still puts Pen down before bubbling/ignoring.
    const pdfBox = doc.createElement("div");
    pdfBox.className = "rm-pdf-container";
    root.querySelector(".pxd-read__live").append(pdfBox);
    stub.dispatch(pen, "click");
    assert.equal(pane.annotate().mode(), "pen");
    stub.dispatch(pdfBox, "keydown", { key: "Escape" });
    assert.equal(pane.annotate().mode(), "off", "Escape inside .rm-pdf-container puts Pen down");
    stub.dispatch(note, "click");
    pane.close({ notify: false });
    assert.equal(pane.annotate().mode(), "off", "closing the pane puts the tool down");
    pane.dispose();
    assert.equal(stub.listenerCount(), before);
  } finally {
    restore();
  }
});

test("pdf-annotate regression: disposing within the 1.1 s grouping window still saves pending pen strokes", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const f = readerFixture(stub);
    const tree = { value: [] };
    const { host, log } = writeHost(tree);
    const layer = createPdfAnnotateLayer({
      doc: f.doc,
      readerEl: f.live,
      floatHost: f.pane,
      toolsParent: f.head,
      toolsBefore: f.closeBtn,
      host,
      pdf: () => ({ pageUid: "PAGE" }),
      now: () => new Date(2026, 11, 12).getTime(),
      authorTitle: () => "Svy",
    });
    layer.setMode("pen");
    stub.flushFrames();
    const o1 = ov(f.pageEls[0]);
    o1._rect = f.pageEls[0]._rect;
    stub.dispatch(o1, "pointerdown", { button: 0, clientX: 40, clientY: 50, pointerId: 1 });
    stub.dispatch(o1, "pointermove", { clientX: 90, clientY: 70, pointerId: 1 });
    stub.dispatch(o1, "pointerup", { clientX: 90, clientY: 70, pointerId: 1 });
    assert.equal(layer.pendingStrokes(), 1);
    // Dispose immediately before the 1.1 s timer fires -> flush() must still commit the write!
    layer.dispose();
    await layer.idle();
    assert.equal(layer.stats().saves, 1, "pending stroke flushed on dispose completed its write");
    assert.equal(log.creates.filter((w) => w.props?.["pdf-highlight"]).length, 1);
  } finally {
    restore();
  }
});

test("tooltip entries, CSS scope and balance, and the modules ride in the read piece", () => {
  for (const id of ["read.ann.pen", "read.ann.note", "read.ann.color", "read.ann.save", "read.ann.cancel", "read.ann.pin"]) assert.ok(tipEntry(id), id);
  const css = readFileSync(new URL("../src/css/pdf-annotate.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.equal((css.match(/\{/g) || []).length, (css.match(/\}/g) || []).length);
  const selectors = css.split("}").map((chunk) => chunk.split("{")[0].trim()).filter(Boolean);
  for (const group of selectors) for (const sel of group.split(",")) assert.match(sel.trim(), /^\.pxd-read\b/, sel);
  assert.doesNotMatch(css, /overflow:\s*visible\s*!important/);
  for (const file of ["src/view/pdf-annotate-layer.js", "src/model/pdf-annotate.js"]) assert.ok(PIECES.read.includes(file), file);
  const src = readFileSync(new URL("../src/view/pdf-annotate-layer.js", import.meta.url), "utf8")
    + readFileSync(new URL("../src/model/pdf-annotate.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /setPointerCapture|:diagram\/|new Function|\beval\(/);
  assert.doesNotMatch(src, /document\.addEventListener|window\.addEventListener/);
  assert.equal(ANNOT_COLORS.length, 5);
});
