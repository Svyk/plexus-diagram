// MN-3: the margin column in the PDF reader (src/view/read-margin.js), with the stub DOM and a fake `margin`.
import test from "node:test";
import assert from "node:assert/strict";
import { createDomStub } from "./fixtures/dom-stub.js";
import { stopwatch } from "./fixtures/cpu-clock.js";
import {
  MARGIN_KEY,
  createReadMargin,
  fitReserve,
  marginAnchors,
  marginFitScale,
  marginLayout,
  marginLine,
  pendingMatch,
  readMarginOn,
  selectionFractions,
  selectionPosition,
  writeMarginOn,
} from "../src/view/read-margin.js";

const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top });
const tick = async () => { for (let i = 0; i < 12; i += 1) await null; };
const memStore = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
};

// The stub's elements have no ownerDocument; the kit reads it (non-enumerable, like the stub's other node links).
function stubDom() {
  const stub = createDomStub({ width: 1200, height: 800 });
  const d = stub.document;
  // Real ResizeObservers have unobserve; the kit calls it when a note box unmounts.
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

// Roam's reader as pdf.js lays it out: .rm-pdf-container > .PdfHighlighter (the scroller) > .pdfViewer > .page.
function reader(stub, { width = 900, pages = 3, pageW = 600, pageH = 800 } = {}) {
  const d = stub.document;
  const pane = d.createElement("div");
  pane.className = "pxd-read";
  const stage = d.createElement("div");
  stage.className = "pxd-read__stage";
  const live = d.createElement("div");
  live.className = "pxd-read__live";
  const wrap = d.createElement("div");
  wrap.className = "rm-pdf-container";
  const scroller = d.createElement("div");
  scroller.className = "PdfHighlighter";
  scroller._rect = box(0, 0, width, 600);
  const viewer = d.createElement("div");
  viewer.className = "pdfViewer";
  const pageEls = [];
  for (let i = 1; i <= pages; i += 1) {
    const page = d.createElement("div");
    page.className = "page";
    page.setAttribute("data-page-number", String(i));
    page._rect = box(20, 10 + (i - 1) * (pageH + 10), pageW, pageH);
    viewer.append(page);
    pageEls.push(page);
  }
  scroller.append(viewer);
  wrap.append(scroller);
  live.append(wrap);
  stage.append(live);
  pane.append(stage);
  d.body.append(pane);
  return { pane, stage, live, scroller, viewer, pages: pageEls };
}

// A highlight on `page` at fractions (x, y, w, h).
const shape = (uid, page, x, y, w = 0.3, h = 0.02) => ({ uid, page, rects: [{ x, y, w, h }], color: "yellow", area: false });

// The session.margin contract (MN-2), with notes kept in memory. Each note: { uid, string, links: [{ anchorId, target, label, elsewhere?, missing? }] }.
function fakeMargin(notes = []) {
  let list = notes.map((n) => ({ ...n, links: [...(n.links || [])] }));
  let made = 0;
  const calls = { read: [], addNote: [], link: [], unlink: [], relabel: [], open: [], watch: 0, stops: 0, mounted: 0, disposed: 0 };
  const m = {
    calls,
    notes: () => list,
    cb: null,
    async read(anchors) {
      calls.read.push(anchors.map((a) => a.uid));
      const byAnchor = new Map();
      const out = [];
      for (const n of list) {
        const links = n.links.map((l) => ({ ...l }));
        out.push({ uid: n.uid, node: { uid: n.uid, string: n.string }, links, anchors: [], first: null });
        for (const link of links) {
          if (link.anchorId == null) continue;
          if (!byAnchor.has(link.anchorId)) byAnchor.set(link.anchorId, []);
          byAnchor.get(link.anchorId).push({ note: n.uid, link });
        }
      }
      return { notes: out, byAnchor, anchors: new Map(), missing: [], rev: calls.read.length };
    },
    async addNote({ anchor, text }) {
      calls.addNote.push(anchor);
      made += 1;
      const uid = `new-${made}`;
      list = [...list, { uid, string: text, links: [{ anchorId: anchor, target: anchor, label: "" }] }];
      return { ok: true, uid };
    },
    link(noteId, anchorId, label) { calls.link.push([noteId, anchorId, label]); return { ok: true }; },
    unlink(noteId, link) { calls.unlink.push([noteId, link?.target]); return { ok: true }; },
    relabel(noteId, link, label) { calls.relabel.push([noteId, link?.target, label]); return { ok: true }; },
    labels: () => ({ recent: ["about", "supports"], suggested: [] }),
    checkLabel: (label) => ({ ok: true, label }),
    watch(anchors, cb) { calls.watch += 1; m.cb = cb; return () => { calls.stops += 1; }; },
    put(note) { list = [...list, { ...note, links: [...(note.links || [])] }]; },
    open(uid, opts) { calls.open.push([uid, opts?.where]); },
    kitHost({ doc }) {
      return {
        mountNote(id, el) {
          calls.mounted += 1;
          const t = doc.createElement("div");
          t.className = "fake-note";
          t.textContent = list.find((n) => n.uid === id)?.string || "";
          el.append(t);
          return () => { calls.disposed += 1; t.remove(); };
        },
        link: (noteId, anchorId, label) => m.link(noteId, anchorId, label),
        unlink: (noteId, link) => m.unlink(noteId, link),
        relabel: (noteId, link, label) => m.relabel(noteId, link, label),
      };
    },
  };
  return m;
}

async function setup({ notes = [], shapes = null, width = 900, storage = memStore(), extra = {} } = {}) {
  const stub = stubDom();
  const restore = stub.install();
  const r = reader(stub, { width });
  const margin = fakeMargin(notes);
  const placed = [];
  const jumps = [];
  const mg = createReadMargin({
    doc: stub.document,
    live: r.live,
    pane: r.pane,
    dockParent: r.stage,
    margin,
    storage,
    onPlaceNote: (rows) => placed.push(rows.map((x) => x.uid)),
    onJump: (id) => jumps.push(id),
    ...extra,
  });
  mg.setShapes(shapes || [shape("h1", 1, 0.1, 0.1), shape("h2", 1, 0.1, 0.5), shape("h3", 2, 0.2, 0.3)]);
  mg.attach();
  await tick();
  stub.flushFrames();
  return { stub, restore, r, margin, mg, placed, jumps, storage };
}

// Pure parts --------------------------------------------------------------------------------------------------

test("the margin is on by default and the toggle is stored per device", () => {
  const s = memStore();
  assert.equal(readMarginOn(s), true);
  assert.equal(readMarginOn(null), true);
  writeMarginOn(s, false);
  assert.equal(s.getItem(MARGIN_KEY), "off");
  assert.equal(readMarginOn(s), false);
  writeMarginOn(s, true);
  assert.equal(readMarginOn(s), true);
});

test("layout: a column when a readable page fits beside it, the strip when narrow, nothing when off", () => {
  assert.deepEqual(marginLayout({ viewW: 900, pageW: 600 }), { mode: "column", reserve: 256 });
  assert.deepEqual(marginLayout({ viewW: 500, pageW: 300 }), { mode: "strip", reserve: 20 });
  assert.deepEqual(marginLayout({ viewW: 900, pageW: 800 }), { mode: "strip", reserve: 20 });
  assert.deepEqual(marginLayout({ on: false, viewW: 900 }), { mode: "off", reserve: 0 });
  assert.equal(fitReserve({ viewW: 900 }), 256);
  assert.equal(fitReserve({ viewW: 500 }), 20);
  assert.equal(fitReserve({ on: false, viewW: 900 }), 0);
  // Fit width leaves the column free: a 600 px page at scale 1 in a 900 px view fits 900 - 256 - 40 = 604 px.
  assert.equal(marginFitScale({ scale: 1, pageW: 600, viewW: 900, reserve: 256 }), 1.0067);
  assert.equal(marginFitScale({ scale: 1, pageW: 0, viewW: 900, reserve: 256 }), 0);
});

test("anchors come in reading order, one per highlight", () => {
  const list = [shape("c", 2, 0.1, 0.1), shape("b", 1, 0.5, 0.5), shape("a", 1, 0.1, 0.2), shape("a", 1, 0.9, 0.9), { uid: "" }];
  assert.deepEqual(marginAnchors(list).map((a) => a.uid), ["a", "b", "c"]);
  assert.equal(marginAnchors(list)[0].quote, null);
});

test("a selection becomes Roam's highlight position and page fractions", () => {
  const page = box(100, 50, 600, 800);
  const pos = selectionPosition([box(160, 250, 120, 16), box(100, 270, 60, 16)], page, 3);
  assert.equal(pos.pageNumber, 3);
  assert.deepEqual(pos.rects[0], { x1: 60, y1: 200, x2: 180, y2: 216, width: 600, height: 800, pageNumber: 3 });
  assert.deepEqual(pos.boundingRect, { x1: 0, y1: 200, x2: 180, y2: 236, width: 600, height: 800, pageNumber: 3 });
  assert.equal(selectionPosition([box(0, 0, 0, 0)], page, 3), null);
  assert.equal(selectionPosition([box(160, 250, 10, 10)], page, 0), null);
  const fr = selectionFractions([box(160, 250, 120, 16)], page);
  assert.deepEqual(fr, [{ x: 0.1, y: 0.25, w: 0.2, h: 0.02 }]);
});

test("a pending Note press matches the new highlight under the selection only", () => {
  const pending = { page: 1, fracs: [{ x: 0.1, y: 0.5, w: 0.3, h: 0.02 }] };
  const shapes = [shape("old", 1, 0.1, 0.5), shape("new", 1, 0.1, 0.5), shape("far", 1, 0.6, 0.9), shape("other", 2, 0.1, 0.5)];
  assert.equal(pendingMatch(shapes, pending, new Set(["old"])), "new");
  assert.equal(pendingMatch([shape("far", 1, 0.6, 0.9)], pending, new Set()), "");
  assert.equal(pendingMatch(shapes, null, new Set()), "");
});

test("the drawer line shows the note's first line and its link count", () => {
  const data = {
    notes: [{ uid: "n1", node: { string: "Green tea steeps cooler\nsecond line" } }],
    byAnchor: new Map([["h1", [{ note: "n1", link: {} }, { note: "n2", link: {} }]]]),
  };
  assert.deepEqual(marginLine(data, "h1"), { note: "n1", line: "Green tea steeps cooler", links: 2 });
  assert.equal(marginLine(data, "h9"), null);
  const long = { notes: [{ uid: "n1", node: { string: "x".repeat(200) } }], byAnchor: new Map([["h1", [{ note: "n1" }]]]) };
  assert.equal(marginLine(long, "h1").line.length, 80);
});

// The column in the reader ------------------------------------------------------------------------------------

test("the column sits inside the reader's scroller, makes room on the pages, and reads in reading order", async () => {
  const t = await setup({ notes: [{ uid: "n1", string: "Steep at 80 degrees", links: [{ anchorId: "h2", target: "h2", label: "about" }] }] });
  try {
    const { r, mg, margin, stub } = t;
    assert.ok(mg.element().parentElement === r.scroller, "root is a child of .PdfHighlighter");
    assert.ok(r.pane.classList.contains("pxd-read--mgn"));
    assert.equal(r.pane.style["--pxd-mgn-reserve"], "256px");
    assert.equal(mg.layout().mode, "column");
    assert.deepEqual(margin.calls.read.at(-1), ["h1", "h2", "h3"]);
    assert.equal(margin.calls.watch, 1);
    const boxes = mg.element().querySelectorAll(".mgn-note");
    assert.equal(boxes.length, 1);
    assert.equal(boxes[0].getAttribute("data-note-id"), "n1");
    assert.ok(boxes[0].querySelector(".fake-note"), "the host's note body is mounted");
    assert.ok(boxes[0].querySelector(".pxd-mgn-more"), "our note menu button is there");
    // The note sits at its highlight's y: page 1 top 10 + 0.5 * 800.
    assert.equal(boxes[0].style.transform, "translateY(410px)");
    // The pick dock moved into our dock in the pane's stage.
    assert.ok(r.stage.querySelector(".pxd-mgn-dock .mgn-pick-dock"));
    assert.ok(stub.document.body.querySelector("[data-mgn-owner]") || r.pane.getAttribute("data-mgn-owner"));
  } finally { t.mg.destroy(); t.restore(); }
});

test("geometry: rects from stored fractions and page boxes; the anchor under a point", async () => {
  const t = await setup();
  try {
    const g = t.mg.geometry();
    assert.deepEqual(g.rectsOf("h1"), [{ x: 80, y: 90, w: 180, h: 16 }]);
    assert.deepEqual(g.rectsOf("h3"), [{ x: 140, y: 1060, w: 180, h: 16 }]);
    assert.equal(g.yOf("h2"), 410);
    assert.deepEqual(g.rectsOf("nope"), []);
    assert.equal(g.anchorAt(100, 95), "h1");
    assert.equal(g.anchorAt(100, 415), "h2");
    assert.equal(g.anchorAt(500, 415), null);
    assert.equal(g.anchorAt(5, 5), null);
  } finally { t.mg.destroy(); t.restore(); }
});

test("one change notice: a size change re-reads the page boxes and tells the column once", async () => {
  const t = await setup();
  try {
    const { r, mg, stub } = t;
    let told = 0;
    const off = mg.geometry().onChange(() => { told += 1; });
    assert.equal(mg.geometry().yOf("h2"), 410);
    // Zoom: pdf.js lays the pages out larger.
    r.pages[0]._rect = box(20, 10, 600, 1000);
    assert.equal(mg.geometry().yOf("h2"), 410, "cached until the notice");
    const ro = [...stub.observers].find((o) => o.constructor.name === "StubObserver" && o.active);
    ro.cb([]);
    assert.equal(told, 1);
    assert.equal(mg.geometry().yOf("h2"), 510);
    off();
  } finally { t.mg.destroy(); t.restore(); }
});

test("a narrow pane uses the strip, and the pages give up only the strip's width", async () => {
  const t = await setup({ width: 500, notes: [{ uid: "n1", string: "Bridges", links: [{ anchorId: "h1", target: "h1", label: "about" }] }] });
  try {
    const { r, mg, stub } = t;
    assert.equal(mg.layout().mode, "strip");
    assert.ok(r.pane.classList.contains("pxd-read--mgn-strip"));
    assert.equal(r.pane.style["--pxd-mgn-reserve"], "20px");
    stub.flushFrames();
    assert.ok(mg.element().querySelector(".mgn-marker"), "the strip shows a marker per note");
    // Wider again: back to the column on the next notice.
    r.scroller._rect = box(0, 0, 900, 600);
    mg.notice();
    assert.equal(mg.layout().mode, "column");
    assert.ok(!r.pane.classList.contains("pxd-read--mgn-strip"));
  } finally { t.mg.destroy(); t.restore(); }
});

test("pick mode: a press on a highlight offers it, Done links it with the default label", async () => {
  const t = await setup({ notes: [{ uid: "n1", string: "Tea", links: [{ anchorId: "h1", target: "h1", label: "about" }] }] });
  try {
    const { r, mg, margin, stub } = t;
    const col = mg.column();
    assert.equal(col.startPick("n1").ok, true);
    const down = stub.dispatch(r.pages[0], "pointerdown", { clientX: 100, clientY: 415 });
    assert.equal(down.defaultPrevented, true, "the press does not reach Roam's reader");
    const click = stub.dispatch(r.pages[0], "click", { clientX: 100, clientY: 415 });
    assert.equal(click.propagationStopped, true);
    assert.deepEqual(col.pick.picks, ["h2"]);
    col.pick.finish();
    assert.deepEqual(margin.calls.link, [["n1", "h2", "about"]]);
    // Out of pick mode, presses pass through untouched.
    const later = stub.dispatch(r.pages[0], "pointerdown", { clientX: 100, clientY: 415 });
    assert.equal(later.defaultPrevented, false);
  } finally { t.mg.destroy(); t.restore(); }
});

test("dragging from the note's dot onto a highlight links it", async () => {
  const t = await setup({ notes: [{ uid: "n1", string: "Tea", links: [{ anchorId: "h1", target: "h1", label: "about" }] }] });
  try {
    const { mg, margin, stub } = t;
    const dot = mg.element().querySelector(".mgn-dot");
    stub.dispatch(dot, "pointerdown", { clientX: 700, clientY: 100, button: 0 });
    stub.dispatch(stub.window, "pointermove", { clientX: 400, clientY: 300 });
    stub.dispatch(stub.window, "pointerup", { clientX: 200, clientY: 1065 });
    assert.deepEqual(margin.calls.link, [["n1", "h3", "about"]]);
  } finally { t.mg.destroy(); t.restore(); }
});

test("existing notes show with no write: typed notes, child notes and notes linked from elsewhere", async () => {
  const notes = [
    { uid: "typed", string: "HEP-11 typed note", links: [{ anchorId: "h1", target: "h1", label: "" }] },
    { uid: "pen", string: "![](pen.png)", links: [{ anchorId: "h2", target: "h2", label: "about" }] },
    { uid: "far", string: "From the bridges page", links: [{ anchorId: "h3", target: "h3", label: "supports" }, { target: "zz", label: "about", elsewhere: true }] },
  ];
  const t = await setup({ notes });
  try {
    const { mg, margin } = t;
    assert.equal(mg.element().querySelectorAll(".mgn-note").length, 3);
    assert.equal(margin.calls.addNote.length, 0);
    assert.equal(margin.calls.link.length + margin.calls.unlink.length + margin.calls.relabel.length, 0);
    assert.equal(mg.state().notes, 3);
  } finally { t.mg.destroy(); t.restore(); }
});

// The kit column passes its owner to its chips (fixed in the vendored kit), so chips show inside a pane that marked
// itself with markOwner.
test("link chips show inside the owner-marked pane", async () => {
  const t = await setup({ notes: [{ uid: "n1", string: "Tea", links: [{ anchorId: "h1", target: "h1", label: "about" }] }] });
  try {
    assert.equal(t.mg.element().querySelectorAll(".mgn-chip").length, 1);
  } finally { t.mg.destroy(); t.restore(); }
});

// Our open path for chips, with the owner marker on.
test("a chip for an elsewhere target opens it in the sidebar; one in this PDF jumps there and Back returns", async () => {
  const notes = [{ uid: "n1", string: "Tea", links: [{ anchorId: "h1", target: "h1", label: "about" }, { anchorId: null, target: "zz", label: "about", elsewhere: true }] }];
  const t = await setup({ notes, storage: memStore({ [MARGIN_KEY]: "off" }) });
  try {
    const { mg, margin, jumps, r } = t;
    mg.setOn(true);
    await tick();
    assert.ok(r.pane.getAttribute("data-mgn-owner"), "the pane is owner-marked");
    const targets = mg.element().querySelectorAll(".mgn-chip__target");
    assert.equal(targets.length, 2);
    r.scroller.scrollTop = 120;
    targets[0].click();
    assert.deepEqual(jumps, ["h1"]);
    const back = r.stage.querySelector(".pxd-mgn-back");
    assert.equal(back.hidden, false);
    r.scroller.scrollTop = 900;
    back.click();
    assert.equal(r.scroller.scrollTop, 120);
    assert.equal(back.hidden, true);
    targets[1].click();
    assert.deepEqual(margin.calls.open, [["zz", "sidebar"]]);
    assert.deepEqual(jumps, ["h1"]);
    // Relabel: the label editor offers the margin's recent labels and keeps its keys from Roam.
    const label = mg.element().querySelectorAll("button").find((b) => b.classList.contains("mgn-chip__label"));
    label.click();
    const input = mg.element().querySelector(".mgn-editor__input");
    assert.ok(input, "the label editor opened");
    assert.ok(mg.element().querySelectorAll(".mgn-editor__list li").some((li) => li.textContent.includes("supports")));
    input.value = "supports";
    const enter = t.stub.dispatch(input, "keydown", { key: "Enter" });
    assert.equal(enter.propagationStopped, true);
    assert.deepEqual(margin.calls.relabel, [["n1", "h1", "supports"]]);
    // Unlink from the chip's ×.
    mg.element().querySelectorAll(".mgn-chip__x")[1].click();
    assert.deepEqual(margin.calls.unlink, [["n1", "zz"]]);
  } finally { t.mg.destroy(); t.restore(); }
});

test("the note menu's Add to board passes the note and its targets", async () => {
  const notes = [{ uid: "n1", string: "Tea", links: [{ anchorId: "h1", target: "h1", label: "about" }, { anchorId: "h2", target: "h2", label: "supports" }, { target: "gone", label: "about", missing: true }] }];
  const t = await setup({ notes });
  try {
    const { mg, placed, stub } = t;
    const more = mg.element().querySelector(".pxd-mgn-more");
    more.click();
    const items = mg.element().querySelectorAll(".pxd-mgn-menu__item");
    assert.equal(items.length, 2);
    const board = items.find((b) => b.getAttribute("data-mgn-act") === "board");
    assert.equal(board.textContent, "Add to board");
    // Keys typed in the menu stay with it (Roam owns keyboard shortcuts).
    const key = stub.dispatch(board, "keydown", { key: "a" });
    assert.equal(key.propagationStopped, true);
    board.click();
    assert.deepEqual(placed, [["n1", "h1", "h2"]]);
    assert.equal(mg.element().querySelector(".pxd-mgn-menu"), null, "the menu closes");
  } finally { t.mg.destroy(); t.restore(); }
});

test("Note on a highlight focuses its note; without one it makes exactly one, even pressed twice", async () => {
  const t = await setup({ notes: [{ uid: "n1", string: "Tea", links: [{ anchorId: "h1", target: "h1", label: "about" }] }] });
  try {
    const { mg, margin, stub } = t;
    const have = await mg.noteFor("h1");
    assert.deepEqual(have, { ok: true, uid: "n1", made: false });
    assert.equal(margin.calls.addNote.length, 0);
    const [a, b] = await Promise.all([mg.noteFor("h2"), mg.noteFor("h2")]);
    assert.equal(margin.calls.addNote.length, 1);
    assert.equal(a.uid, "new-1");
    assert.equal(b.uid, "new-1");
    stub.flushFrames();
    const made = mg.element().querySelectorAll(".mgn-note").find((n) => n.getAttribute("data-note-id") === "new-1");
    assert.ok(made, "the new note is in the column");
    assert.ok(stub.document.activeElement === made, "and has focus");
    assert.equal(mg.focusFor("h1"), true);
    assert.equal(mg.focusFor("h3"), false);
  } finally { t.mg.destroy(); t.restore(); }
});

test("a Note press on a fresh selection waits for Roam's highlight, then makes its note", async () => {
  const t = await setup();
  try {
    const { mg, margin } = t;
    mg.notePending({ page: 2, fracs: [{ x: 0.5, y: 0.6, w: 0.2, h: 0.02 }] });
    mg.setShapes([shape("h1", 1, 0.1, 0.1), shape("h2", 1, 0.1, 0.5), shape("h3", 2, 0.2, 0.3)]);
    await tick();
    assert.equal(margin.calls.addNote.length, 0, "no new highlight yet");
    mg.setShapes([shape("h1", 1, 0.1, 0.1), shape("h2", 1, 0.1, 0.5), shape("h3", 2, 0.2, 0.3), shape("h4", 2, 0.5, 0.6, 0.2)]);
    await tick();
    // LIVE-M: it waits for Roam's own child under the highlight; none comes here, so it makes the note.
    t.stub.flushTimers();
    await tick();
    assert.deepEqual(margin.calls.addNote, ["h4"]);
    assert.deepEqual(margin.calls.read.at(-1), ["h1", "h2", "h3", "h4"]);
  } finally { t.mg.destroy(); t.restore(); }
});

test("LIVE-M: a Note press takes Roam's own empty child under the new highlight as its note, never a second one", async () => {
  const t = await setup();
  try {
    const { mg, margin, stub } = t;
    mg.notePending({ page: 2, fracs: [{ x: 0.5, y: 0.6, w: 0.2, h: 0.02 }] });
    mg.setShapes([shape("h1", 1, 0.1, 0.1), shape("h2", 1, 0.1, 0.5), shape("h3", 2, 0.2, 0.3), shape("h4", 2, 0.5, 0.6, 0.2)]);
    await tick();
    assert.deepEqual(margin.calls.addNote, [], "Roam's child is not in yet: no note of our own");
    margin.put({ uid: "roamKid01", string: "", links: [{ anchorId: "h4", target: "h4", label: "" }] });
    margin.cb();
    await tick();
    stub.flushFrames();
    const kid = mg.element().querySelectorAll(".mgn-note").find((n) => n.getAttribute("data-note-id") === "roamKid01");
    assert.ok(kid && stub.document.activeElement === kid, "Roam's child is the note, focused");
    stub.flushTimers();
    await tick();
    assert.deepEqual(margin.calls.addNote, [], "and the wait's fallback never writes a second note");
  } finally { t.mg.destroy(); t.restore(); }
});

test("LIVE-M: Note puts Roam's caret in the note it focuses, made or already there", async () => {
  const edits = [];
  const m = fakeMargin([{ uid: "n1", string: "Tea", links: [{ anchorId: "h1", target: "h1", label: "about" }] }]);
  const base = m.kitHost;
  m.kitHost = (opts) => ({ ...base(opts), editNote: (id, box) => { edits.push([id, box?.getAttribute?.("data-note-id")]); return true; } });
  const t = await setup({ extra: { margin: m } });
  try {
    const { mg, stub } = t;
    await mg.noteFor("h1");
    stub.flushFrames();
    assert.deepEqual(edits, [["n1", "n1"]]);
    const made = await mg.noteFor("h2");
    stub.flushFrames();
    assert.deepEqual(edits.at(-1), [made.uid, made.uid]);
    assert.equal(edits.length, 2);
  } finally { t.mg.destroy(); t.restore(); }
});

test("MFB-1: a cleared or detached Note press makes no note for a later highlight over its words", async () => {
  const t = await setup();
  try {
    const { mg, margin } = t;
    const base = [shape("h1", 1, 0.1, 0.1), shape("h2", 1, 0.1, 0.5), shape("h3", 2, 0.2, 0.3)];
    mg.notePending({ page: 2, fracs: [{ x: 0.5, y: 0.6, w: 0.2, h: 0.02 }] });
    mg.clearPending();
    mg.setShapes([...base, shape("h4", 2, 0.5, 0.6, 0.2)]);
    await tick();
    assert.deepEqual(margin.calls.addNote, []);
    mg.notePending({ page: 2, fracs: [{ x: 0.5, y: 0.7, w: 0.2, h: 0.02 }] });
    mg.detach();
    mg.attach();
    mg.setShapes([...base, shape("h4", 2, 0.5, 0.6, 0.2), shape("h5", 2, 0.5, 0.7, 0.2)]);
    await tick();
    assert.deepEqual(margin.calls.addNote, []);
  } finally { t.mg.destroy(); t.restore(); }
});

test("the drawer rows get the margin line; turning the margin off clears it and stores off", async () => {
  const storage = memStore();
  const t = await setup({ storage, notes: [{ uid: "n1", string: "Bridges hold\nmore", links: [{ anchorId: "h2", target: "h2", label: "about" }] }] });
  try {
    const { mg, r } = t;
    const rows = mg.decorate([{ uid: "h1" }, { uid: "h2" }]);
    assert.equal(rows[0].margin, undefined);
    assert.deepEqual(rows[1].margin, { note: "n1", line: "Bridges hold", links: 1 });
    mg.setOn(false);
    assert.equal(storage.getItem(MARGIN_KEY), "off");
    assert.equal(mg.active(), false);
    assert.equal(mg.element().parentElement, null);
    assert.ok(!r.pane.classList.contains("pxd-read--mgn"));
    assert.equal(r.pane.style["--pxd-mgn-reserve"], undefined);
    assert.equal(mg.decorate([{ uid: "h2" }])[0].margin, undefined, "no stale line after off");
  } finally { t.mg.destroy(); t.restore(); }
});

test("off on this device: nothing mounts until turned on", async () => {
  const storage = memStore({ [MARGIN_KEY]: "off" });
  const t = await setup({ storage });
  try {
    assert.equal(t.mg.active(), false);
    assert.equal(t.margin.calls.read.length, 0);
    t.mg.setOn(true);
    await tick();
    assert.equal(t.mg.active(), true);
    assert.equal(t.margin.calls.read.length, 1);
  } finally { t.mg.destroy(); t.restore(); }
});

test("nothing runs on scroll, no document key listener, and destroy leaves nothing behind", async () => {
  const stub = stubDom();
  const restore = stub.install();
  try {
    const r = reader(stub);
    const before = stub.listenerCount();
    const margin = fakeMargin([{ uid: "n1", string: "Tea", links: [{ anchorId: "h1", target: "h1", label: "about" }] }]);
    const mg = createReadMargin({ doc: stub.document, live: r.live, pane: r.pane, dockParent: r.stage, margin, storage: memStore() });
    mg.setShapes([shape("h1", 1, 0.1, 0.1)]);
    mg.attach();
    await tick();
    stub.flushFrames();
    const types = [...stub.listeners].map((e) => e.type);
    assert.ok(!types.includes("scroll"), "no scroll listener");
    const keyOnTop = [...stub.listeners].filter((e) => (e.target === stub.window || e.target === stub.document || e.target === stub.document.body) && /^key/.test(e.type));
    assert.equal(keyOnTop.length, 0, "no window or document key listener while the reader is open");
    // A scroll schedules nothing and writes no style.
    stub.dispatch(r.scroller, "scroll", {});
    assert.equal(stub.frames.length, 0);
    assert.equal(stub.timers.size, 0);
    mg.destroy();
    stub.flushTimers();
    stub.flushFrames();
    assert.equal(stub.listenerCount(), before);
    assert.equal([...stub.observers].filter((o) => o.active).length, 0);
    assert.equal(stub.document.body.querySelectorAll(".pxd-mgn, .pxd-mgn-dock, .mgn-note").length, 0);
    assert.equal(r.pane.getAttribute("data-mgn-owner"), null);
    assert.equal(margin.calls.stops, 1);
    assert.equal(margin.calls.mounted, margin.calls.disposed);
  } finally { restore(); }
});

test("a rebuilt reader: the margin follows the new scroller", async () => {
  const t = await setup();
  try {
    const { r, mg, stub } = t;
    r.live.querySelector(".rm-pdf-container").remove();
    mg.notice();
    assert.equal(mg.active(), false);
    const wrap = stub.document.createElement("div");
    wrap.className = "rm-pdf-container";
    const scroller = stub.document.createElement("div");
    scroller.className = "PdfHighlighter";
    scroller._rect = box(0, 0, 900, 600);
    const page = stub.document.createElement("div");
    page.className = "page";
    page.setAttribute("data-page-number", "1");
    page._rect = box(20, 10, 600, 800);
    scroller.append(page);
    wrap.append(scroller);
    r.live.append(wrap);
    stub.flushMutations();
    assert.equal(mg.active(), true);
    assert.ok(mg.element().parentElement === scroller);
    assert.equal([...stub.observers].filter((o) => o.constructor.name === "StubMutationObserver").length, 0, "the rebuild watch stopped");
  } finally { t.mg.destroy(); t.restore(); }
});

test("a second PDF never shows the first PDF's notes before its own highlight list arrives", async () => {
  const t = await setup({ notes: [{ uid: "n1", string: "Tea", links: [{ anchorId: "h1", target: "h1", label: "about" }] }] });
  try {
    const { mg, margin, stub } = t;
    assert.equal(mg.state().notes, 1, "PDF A shows its note");
    // The reader closes A and opens B: detach, then attach before pdf.js hands over B's highlight list.
    mg.detach();
    const readsBefore = margin.calls.read.length;
    mg.attach();
    await tick();
    stub.flushFrames();
    assert.equal(mg.state().notes, 0, "no note of A on B's pages");
    assert.equal(mg.element().querySelectorAll(".mgn-note").length, 0);
    assert.ok(margin.calls.read.slice(readsBefore).every((uids) => !uids.includes("h1")), "A's anchors are not read for B");
    // B's own (late) list: only B's anchors.
    mg.setShapes([shape("b1", 1, 0.2, 0.2)]);
    await tick();
    assert.deepEqual(margin.calls.read.at(-1), ["b1"]);
  } finally { t.mg.destroy(); t.restore(); }
});

test("turning the margin off and on again on the same PDF keeps its highlight list", async () => {
  const t = await setup({ notes: [{ uid: "n1", string: "Tea", links: [{ anchorId: "h1", target: "h1", label: "about" }] }] });
  try {
    const { mg, margin, stub } = t;
    mg.setOn(false);
    assert.equal(mg.active(), false);
    mg.setOn(true);
    await tick();
    stub.flushFrames();
    assert.deepEqual(margin.calls.read.at(-1), ["h1", "h2", "h3"]);
    assert.equal(mg.state().notes, 1);
  } finally { t.mg.destroy(); t.restore(); }
});

test("speed: 300 highlights and 60 notes lay out under 12 ms of our work", async () => {
  const shapes = [];
  for (let i = 0; i < 300; i += 1) shapes.push(shape(`h${i}`, 1 + (i % 30), 0.1, (i % 10) / 10 + 0.02));
  const notes = [];
  for (let i = 0; i < 60; i += 1) notes.push({ uid: `n${i}`, string: `Note about tea ${i}`, links: [{ anchorId: `h${i * 5}`, target: `h${i * 5}`, label: "about" }] });
  const stub = stubDom();
  const restore = stub.install();
  try {
    const r = reader(stub, { pages: 30 });
    const margin = fakeMargin(notes);
    const mg = createReadMargin({ doc: stub.document, live: r.live, pane: r.pane, dockParent: r.stage, margin, storage: memStore() });
    mg.setShapes(shapes);
    mg.attach();
    await tick();
    stub.flushFrames();
    assert.equal(mg.state().notes, 60);
    const budget = process.env.CI ? 24 : 12;
    let best = Infinity;
    for (let run = 0; run < 5; run += 1) {
      const spent = stopwatch();
      mg.notice();
      stub.flushFrames();
      for (let i = 0; i < 300; i += 1) mg.geometry().rectsOf(`h${i}`);
      best = Math.min(best, spent());
    }
    assert.ok(best < budget, `a change notice with 300 highlights and 60 notes took ${best.toFixed(2)} ms`);
    mg.destroy();
  } finally { restore(); }
});

test("a failed read keeps the notes on screen", async () => {
  const t = await setup({ notes: [{ uid: "n1", string: "Tea", links: [{ anchorId: "h1", target: "h1", label: "about" }] }] });
  try {
    const { mg, margin } = t;
    assert.equal(mg.state().notes, 1);
    const real = margin.read;
    margin.read = async () => ({ notes: [], byAnchor: new Map(), anchors: new Map(), missing: [], failed: true, rev: 99 });
    margin.cb();
    await tick();
    assert.equal(mg.state().notes, 1);
    assert.equal(mg.data().failed, undefined);
    margin.read = real;
  } finally { t.mg.destroy(); t.restore(); }
});

test("the pane gives the kit host its root, so the theme class lands on the margin's own element", async () => {
  const seen = [];
  const stub = stubDom();
  const restore = stub.install();
  try {
    const r = reader(stub);
    const margin = fakeMargin();
    const kit = margin.kitHost;
    margin.kitHost = (opts) => { seen.push(opts.root); return kit.call(margin, opts); };
    const mg = createReadMargin({ doc: stub.document, live: r.live, pane: r.pane, dockParent: r.stage, margin, storage: memStore() });
    mg.setShapes([shape("h1", 1, 0.1, 0.1)]);
    mg.attach();
    assert.equal(seen.length, 1);
    assert.ok(seen[0] === mg.element());
    mg.destroy();
  } finally { restore(); }
});

// Against the real margin (MN-2's createMargin over its test graph), not a fake.
test("MFB-2: with the real session.margin, a read that failed in part keeps the notes; a later good read replaces them", async () => {
  const { createMargin } = await import("../src/margin/index.js");
  const { NOTE_PULL, ANCHOR_PULL } = await import("../src/margin/read.js");
  const { createMarginGraph, fakeQueue } = await import("./fixtures/margin-graph.js");
  const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r)); };
  const HL = { ":pdf-highlight": { ":content": { ":text": "words" } } };
  const g = createMarginGraph();
  const src = g.page("Tea paper", "srcPage01");
  const notesPg = g.page("Notes on tea", "notesPg01");
  g.add(src, "Leaves unfold in hot water", { uid: "hl1aaaaaa", props: HL });
  g.add(src, "Cooler water keeps it sweet", { uid: "hl2aaaaaa", props: HL });
  g.add(src, "Green tea steeps for two minutes", { uid: "hl3aaaaaa", props: HL });
  g.add(notesPg, "Steep green tea cooler", { uid: "noteOne01" });
  g.add("noteOne01", "about:: ((hl1aaaaaa))", { uid: "n1about01" });
  g.add("hl2aaaaaa", "A child note under the highlight", { uid: "childNt01" });
  let breakWith = null;
  const host = { ...g.host, marginPull: (pattern, ids) => (breakWith ? breakWith(pattern, ids) : g.marginPull(pattern, ids)) };
  const margin = createMargin({ host, queue: fakeQueue(), passNames: () => new Set(["roam/meta"]), isGone: () => false, storage: memStore(), win: {}, doc: null, frame: (fn) => Promise.resolve().then(fn) });
  const stub = stubDom();
  const restore = stub.install();
  try {
    const r = reader(stub);
    const mg = createReadMargin({ doc: stub.document, live: r.live, pane: r.pane, dockParent: r.stage, margin, storage: memStore() });
    mg.setShapes([shape("hl1aaaaaa", 1, 0.1, 0.1), shape("hl2aaaaaa", 1, 0.1, 0.5), shape("hl3aaaaaa", 2, 0.2, 0.3)]);
    mg.attach();
    await settle();
    stub.flushFrames();
    const shown = () => mg.element().querySelectorAll(".mgn-note").map((n) => n.getAttribute("data-note-id")).sort();
    assert.deepEqual(shown(), ["childNt01", "noteOne01"]);
    // The note pull is lost: the attribute-linked note would vanish.
    breakWith = (pattern, ids) => (pattern === NOTE_PULL ? null : g.marginPull(pattern, ids));
    margin.refresh();
    await settle();
    stub.flushFrames();
    assert.deepEqual(shown(), ["childNt01", "noteOne01"], "the note pull failed: the notes stay");
    // One anchor comes back unknown: its child note would vanish.
    breakWith = (pattern, ids) => {
      const res = g.marginPull(pattern, ids);
      const at = Array.isArray(res) && pattern === ANCHOR_PULL ? res.findIndex((n) => n?.[":block/uid"] === "hl2aaaaaa") : -1;
      if (at >= 0) res[at] = undefined;
      return res;
    };
    margin.refresh();
    await settle();
    stub.flushFrames();
    assert.deepEqual(shown(), ["childNt01", "noteOne01"], "one anchor unknown: the notes stay");
    assert.notEqual(mg.data().failed, true, "the pane keeps the last whole read");
    // A good read replaces what was kept.
    breakWith = null;
    g.add("hl3aaaaaa", "Two minutes is enough", { uid: "childNt03" });
    margin.refresh();
    await settle();
    stub.flushFrames();
    assert.deepEqual(shown(), ["childNt01", "childNt03", "noteOne01"]);
    mg.destroy();
  } finally { restore(); }
});

test("MFB-4: a new highlight is read at once even while a typing wait is pending, and close leaves nothing behind", async () => {
  const { createMargin } = await import("../src/margin/index.js");
  const { ANCHOR_PULL } = await import("../src/margin/read.js");
  const { createMarginGraph, fakeQueue } = await import("./fixtures/margin-graph.js");
  const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r)); };
  const HL = { ":pdf-highlight": { ":content": { ":text": "words" } } };
  const g = createMarginGraph();
  const src = g.page("Tea paper", "srcPage01");
  g.add(src, "Leaves unfold in hot water", { uid: "hl1aaaaaa", props: HL });
  g.add(src, "Cooler water keeps it sweet", { uid: "hl2aaaaaa", props: HL });
  g.add("hl1aaaaaa", "A child note", { uid: "childNt01" });
  let tap = null;
  const timers = new Map();
  let seq = 0;
  const host = { ...g.host, watchMarginSource: (s2, cb) => { tap = cb; return () => { tap = null; }; } };
  const margin = createMargin({
    host, queue: fakeQueue(), passNames: () => [], isGone: () => false, storage: memStore(), win: {}, doc: null,
    frame: (fn) => Promise.resolve().then(fn),
    setTimer: (fn) => { seq += 1; timers.set(seq, fn); return seq; },
    clearTimer: (id) => { timers.delete(id); },
  });
  const stub = stubDom();
  const restore = stub.install();
  try {
    const r = reader(stub);
    const mg = createReadMargin({ doc: stub.document, live: r.live, pane: r.pane, dockParent: r.stage, margin, storage: memStore() });
    mg.setShapes([shape("hl1aaaaaa", 1, 0.1, 0.1), shape("hl2aaaaaa", 1, 0.1, 0.5)]);
    mg.attach();
    await settle();
    const fulls = () => g.pulls.filter((p) => p.pattern === ANCHOR_PULL).length;
    const before = fulls();
    tap();
    assert.equal(timers.size, 1, "a save waits");
    g.add(src, "Green tea steeps for two minutes", { uid: "hl3aaaaaa", props: HL });
    mg.setShapes([shape("hl1aaaaaa", 1, 0.1, 0.1), shape("hl2aaaaaa", 1, 0.1, 0.5), shape("hl3aaaaaa", 2, 0.2, 0.3)]);
    await settle();
    assert.equal(fulls(), before + 1, "the new highlight list is read at once");
    assert.equal(timers.size, 0, "and it covers the waiting save");
    tap();
    assert.equal(timers.size, 1);
    mg.detach();
    assert.equal(timers.size, 0, "closing the reader ends the wait");
    mg.destroy();
  } finally { restore(); }
});

test("with the real session.margin: notes show with no write, Note makes one child block, a pick links in one undo", async () => {
  const { createMargin } = await import("../src/margin/index.js");
  const { createMarginGraph, fakeQueue } = await import("./fixtures/margin-graph.js");
  const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r)); };
  const HL = { ":pdf-highlight": { ":content": { ":text": "words" } } };
  const g = createMarginGraph();
  const src = g.page("Tea paper", "srcPage01");
  const notesPg = g.page("Notes on tea", "notesPg01");
  g.add(src, "Leaves unfold in hot water", { uid: "hl1aaaaaa", props: HL });
  g.add(src, "Cooler water keeps it sweet", { uid: "hl2aaaaaa", props: HL });
  g.add(src, "Green tea steeps for two minutes", { uid: "hl3aaaaaa", props: HL });
  g.add(notesPg, "Steep green tea cooler", { uid: "noteOne01" });
  g.add("noteOne01", "about:: ((hl1aaaaaa))", { uid: "n1about01" });
  g.add("hl2aaaaaa", "A child note under the highlight", { uid: "childNt01" });
  const margin = createMargin({ host: g.host, queue: fakeQueue(), passNames: () => new Set(["roam/meta"]), isGone: () => false, storage: memStore(), win: {}, doc: null, frame: () => {} });
  const stub = stubDom();
  const restore = stub.install();
  try {
    const r = reader(stub);
    const mg = createReadMargin({ doc: stub.document, live: r.live, pane: r.pane, dockParent: r.stage, margin, storage: memStore() });
    mg.setShapes([shape("hl1aaaaaa", 1, 0.1, 0.1), shape("hl2aaaaaa", 1, 0.1, 0.5), shape("hl3aaaaaa", 2, 0.2, 0.3)]);
    mg.attach();
    await settle();
    stub.flushFrames();
    const ids = mg.element().querySelectorAll(".mgn-note").map((n) => n.getAttribute("data-note-id")).sort();
    assert.deepEqual(ids, ["childNt01", "noteOne01"]);
    assert.equal(g.writes.length, 0, "opening writes nothing");
    assert.equal(mg.element().classList.contains("pxd-mgn-root"), true, "the theme class is on our root");
    assert.equal(mg.decorate([{ uid: "hl1aaaaaa" }])[0].margin.line, "Steep green tea cooler");
    // Pick: a press on the third highlight, then Done.
    const col = mg.column();
    col.startPick("noteOne01");
    stub.dispatch(r.pages[1], "pointerdown", { clientX: 200, clientY: 1065 });
    col.pick.finish();
    await settle();
    assert.equal(g.groups.length, 1);
    assert.deepEqual(g.childStrings("noteOne01"), ["about:: ((hl1aaaaaa)) ((hl3aaaaaa))"]);
    // Note on a highlight with none: one child block under it, one undo step.
    const made = await mg.noteFor("hl3aaaaaa");
    assert.equal(made.ok, true);
    assert.equal(made.made, true);
    assert.equal(g.groups.length, 2);
    assert.ok(g.childStrings("hl3aaaaaa").length === 1);
    // Note on one that has a note: focus, no write.
    const before = g.writes.length;
    const again = await mg.noteFor("hl1aaaaaa");
    assert.equal(again.made, false);
    assert.equal(g.writes.length, before);
    mg.destroy();
  } finally { restore(); }
});
