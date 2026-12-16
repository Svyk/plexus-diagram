// MN-3: the reader pane with the margin: the Margin pill, Note on the selection bar, and the drawer's margin line.
import assert from "node:assert/strict";
import test from "node:test";

import { MARGIN_KEY } from "../src/view/read-margin.js";
import { createReadDrawer } from "../src/view/read-drawer.js";
import { createReadPane, placeManyPlan } from "../src/view/read-pane.js";
import { makeHighlight } from "../src/view/make-highlight.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top });
const tick = async () => { for (let i = 0; i < 12; i += 1) await null; };

function stubDom() {
  const stub = createDomStub({ width: 1200, height: 800 });
  const RO = stub.window.ResizeObserver;
  if (!RO.prototype.unobserve) RO.prototype.unobserve = function unobserve() {};
  const d = stub.document;
  const make = d.createElement.bind(d);
  d.createElement = (tag) => {
    const el = make(tag);
    Object.defineProperty(el, "ownerDocument", { value: d, enumerable: false, configurable: true });
    return el;
  };
  return stub;
}

const memStore = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

// A highlight on page 4 over x 0.1..0.3, y 0.2..0.22 (a 1000 x 1000 page).
const highlight = (uid, y1 = 200) => ({
  uid,
  string: "Tea leaves unfold #h/yellow",
  order: y1,
  props: { "pdf-highlight": { position: { boundingRect: { x1: 100, y1, x2: 300, y2: y1 + 20, width: 1000, height: 1000, pageNumber: 4 }, rects: [], pageNumber: 4 }, type: "text", content: { text: "Tea leaves unfold" } } },
  children: [],
});

function fakeMargin(notes = []) {
  let list = notes;
  const calls = { read: 0, addNote: [] };
  return {
    calls,
    async read() {
      calls.read += 1;
      const byAnchor = new Map();
      const out = [];
      for (const n of list) {
        out.push({ uid: n.uid, node: { uid: n.uid, string: n.string }, links: n.links, anchors: [], first: null });
        for (const link of n.links) {
          if (!byAnchor.has(link.anchorId)) byAnchor.set(link.anchorId, []);
          byAnchor.get(link.anchorId).push({ note: n.uid, link });
        }
      }
      return { notes: out, byAnchor, anchors: new Map(), missing: [], rev: calls.read };
    },
    async addNote({ anchor }) {
      calls.addNote.push(anchor);
      const uid = `new-${calls.addNote.length}`;
      list = [...list, { uid, string: "", links: [{ anchorId: anchor, target: anchor, label: "" }] }];
      return { ok: true, uid };
    },
    watch: () => () => {},
    labels: () => ({ recent: [], suggested: [] }),
    kitHost: () => ({ mountNote: () => () => {} }),
  };
}

function openPane(stub, { margin = null, storage = memStore(), tree = [highlight("hl1")], notes = [], onPlaceMany = null, hostExtra = {} } = {}) {
  const doc = stub.document;
  const root = doc.createElement("div");
  root.className = "pxd-root";
  doc.body.append(root);
  let page = null;
  let span = null;
  const placed = [];
  const out = { notes: [], placed };
  const pane = createReadPane({
    doc,
    root,
    storage,
    margin,
    onNote: (row) => out.notes.push(row.uid),
    onPlace: (row) => placed.push(row.uid),
    onPlaceMany,
    host: {
      pdfHighlightTree: () => tree,
      renderBlock(node) {
        const wrap = doc.createElement("div");
        wrap.className = "rm-pdf-container";
        const scroller = doc.createElement("div");
        scroller.className = "PdfHighlighter";
        scroller._rect = box(0, 0, 900, 700);
        const viewer = doc.createElement("div");
        viewer.className = "pdfViewer";
        page = doc.createElement("div");
        page.className = "page";
        page.setAttribute("data-page-number", "4");
        page._rect = box(100, 100, 600, 800);
        const layer = doc.createElement("div");
        layer.className = "textLayer";
        layer.getBoundingClientRect = () => box(100, 100, 600, 800);
        span = doc.createElement("span");
        span.textContent = "Tea leaves unfold";
        span.getBoundingClientRect = () => box(160, 260, 120, 16);
        layer.append(span);
        page.append(layer);
        viewer.append(page);
        scroller.append(viewer);
        wrap.append(scroller);
        node.append(wrap);
      },
      ...hostExtra,
    },
  });
  pane.open({ blockUid: "pdf1", cardUid: "card", title: "Tea paper", pageUid: "page" });
  void notes;
  return { ...out, pane, root, page: () => page, span: () => span };
}

const selectOn = (stub, span, rect) => {
  const range = { getClientRects: () => [rect], getBoundingClientRect: () => rect };
  stub.document.getSelection = () => ({ isCollapsed: false, rangeCount: 1, toString: () => "Tea leaves", anchorNode: span, focusNode: span, getRangeAt: () => range, removeAllRanges() {} });
};

test("without a margin the reader shows no Margin pill and no Note on the selection bar", () => {
  const stub = stubDom();
  const restore = stub.install();
  try {
    const t = openPane(stub);
    const pill = t.root.querySelector(".pxd-read__margin");
    assert.ok(pill, "the pill exists");
    assert.equal(pill.hidden, true);
    selectOn(stub, t.span(), box(160, 260, 120, 16));
    stub.dispatch(t.page(), "mouseup", {});
    stub.flushTimers();
    const note = t.root.querySelector('[data-act="note"]');
    assert.ok(note);
    assert.equal(note.hidden, true);
    t.pane.dispose();
  } finally { restore(); }
});

test("with a margin: the pill shows, the column sits in Roam's scroller, and the toggle is stored", async () => {
  const stub = stubDom();
  const restore = stub.install();
  try {
    const storage = memStore();
    const margin = fakeMargin();
    const t = openPane(stub, { margin, storage });
    await tick();
    const pill = t.root.querySelector(".pxd-read__margin");
    assert.equal(pill.hidden, false);
    assert.equal(pill.getAttribute("aria-pressed"), "true");
    const col = t.root.querySelector(".pxd-mgn");
    assert.ok(col && col.parentElement.classList.contains("PdfHighlighter"));
    assert.ok(margin.calls.read >= 1);
    pill.click();
    assert.equal(storage.getItem(MARGIN_KEY), "off");
    assert.equal(pill.getAttribute("aria-pressed"), "false");
    assert.equal(t.root.querySelector(".pxd-mgn"), null);
    t.pane.dispose();
  } finally { restore(); }
});

test("Note on a selection over an existing highlight makes that highlight's margin note", async () => {
  const stub = stubDom();
  const restore = stub.install();
  try {
    const margin = fakeMargin();
    const t = openPane(stub, { margin });
    await tick();
    selectOn(stub, t.span(), box(160, 260, 120, 16));
    stub.dispatch(t.page(), "mouseup", {});
    stub.flushTimers();
    const note = t.root.querySelector('[data-act="note"]');
    assert.equal(note.hidden, false);
    note.click();
    await tick();
    assert.deepEqual(margin.calls.addNote, ["hl1"]);
    assert.deepEqual(t.notes, [], "the old block-note path is not used");
    t.pane.dispose();
  } finally { restore(); }
});

// MFB-1. A fake margin that reads only the anchors it is given, as session.margin does: a note on a highlight the
// reader does not list yet is not in the result.
function strictMargin() {
  const m = fakeMargin();
  const all = m.read;
  m.read = async (anchors = []) => {
    const got = await all();
    const ids = new Set(anchors.map((a) => a.uid));
    for (const id of [...got.byAnchor.keys()]) if (!ids.has(id)) got.byAnchor.delete(id);
    return got;
  };
  return m;
}

// A Note press on fresh words (page 4, x 0.1..0.3, y 0.625..0.645): the bar, then Note.
async function pressNoteOnFreshWords(stub, t) {
  selectOn(stub, t.span(), box(160, 600, 120, 16));
  stub.dispatch(t.page(), "mouseup", {});
  stub.flushTimers();
  const note = t.root.querySelector('[data-act="note"]');
  assert.equal(note.hidden, false);
  note.click();
  await tick();
}

test("MFB-1: a Note press whose colour picker is dismissed writes no note when the same words are highlighted later", async () => {
  const stub = stubDom();
  const restore = stub.install();
  try {
    const margin = strictMargin();
    const tree = [highlight("hl1")];
    let watch = null;
    const t = openPane(stub, { margin, tree, hostExtra: { watchPage: (name, cb) => { watch = cb; return () => {}; } } });
    await tick();
    assert.equal(typeof watch, "function");
    await pressNoteOnFreshWords(stub, t);
    // The picker is dismissed: a press elsewhere in the reader (it starts a new selection).
    stub.document.getSelection = () => ({ isCollapsed: true, rangeCount: 0, toString: () => "", removeAllRanges() {} });
    stub.dispatch(t.page(), "pointerdown", { button: 0, clientX: 650, clientY: 850 });
    // Within 30 s the user highlights the same words through Roam's own tip, meaning only to highlight them.
    tree.push(highlight("hl2", 625));
    watch();
    await tick();
    assert.deepEqual(margin.calls.addNote, [], "no note nobody asked for");
    t.pane.dispose();
  } finally { restore(); }
});

test("MFB-1: a colour pick in Roam's tip still gives the pressed words their note", async () => {
  const stub = stubDom();
  const restore = stub.install();
  try {
    const margin = strictMargin();
    const tree = [highlight("hl1")];
    let watch = null;
    const t = openPane(stub, { margin, tree, hostExtra: { watchPage: (name, cb) => { watch = cb; return () => {}; } } });
    await tick();
    await pressNoteOnFreshWords(stub, t);
    // The pick: a press inside Roam's colour tip, then the selection goes and the bar hides before the list updates.
    const tip = stub.document.createElement("div");
    tip.className = "PdfHighlighter__tip-container";
    const swatch = stub.document.createElement("button");
    tip.append(swatch);
    t.root.querySelector(".PdfHighlighter").append(tip);
    stub.document.getSelection = () => ({ isCollapsed: true, rangeCount: 0, toString: () => "", removeAllRanges() {} });
    stub.dispatch(swatch, "pointerdown", { button: 0, clientX: 200, clientY: 640 });
    stub.dispatch(swatch, "mouseup", {});
    stub.flushTimers();
    tree.push(highlight("hl2", 625));
    watch();
    await tick();
    // LIVE-M: the press first waits for Roam's own child under the highlight; none comes here, so it makes the note.
    stub.flushTimers();
    await tick();
    assert.deepEqual(margin.calls.addNote, ["hl2"]);
    t.pane.dispose();
  } finally { restore(); }
});

test("MFB-1: when Roam writes the highlight itself and the list updates late, the press makes one note, not two", async () => {
  const stub = stubDom();
  const restore = stub.install();
  try {
    const margin = strictMargin();
    const tree = [highlight("hl1")];
    let watch = null;
    const t = openPane(stub, { margin, tree, hostExtra: { watchPage: (name, cb) => { watch = cb; return () => {}; } } });
    await tick();
    // Roam's reader context with its own highlight callback: makeHighlight takes the "roam" path.
    const made = [];
    t.root.querySelector(".PdfHighlighter")["__reactFiber$mfb"] = {
      memoizedProps: { value: { scrollToHighlight() {}, onSelectionFinished: async (position) => { made.push(position); return "hl2"; } } },
    };
    await pressNoteOnFreshWords(stub, t);
    assert.equal(made.length, 1, "Roam wrote the highlight");
    assert.deepEqual(margin.calls.addNote, ["hl2"]);
    // The highlight list catches up only now.
    tree.push(highlight("hl2", 625));
    watch();
    await tick();
    assert.deepEqual(margin.calls.addNote, ["hl2"], "one note");
    t.pane.dispose();
  } finally { restore(); }
});

test("LIVE-M: Note on fresh words presses Roam's own tip highlight button: no span re-select, no picker toast", async () => {
  const stub = stubDom();
  const restore = stub.install();
  try {
    const margin = strictMargin();
    const tree = [highlight("hl1")];
    let watch = null;
    const toasts = [];
    const t = openPane(stub, { margin, tree, hostExtra: { watchPage: (name, cb) => { watch = cb; return () => {}; }, toast: (m) => toasts.push(m) } });
    await tick();
    // Roam's selection tip over the live selection, as Roam's reader shows it (no write callback on the context).
    const d = stub.document;
    const tip = d.createElement("div");
    tip.className = "PdfHighlighter__tip-container";
    const ghost = d.createElement("div");
    ghost.className = "rm-pdf-ghost-highlight-tip";
    const save = d.createElement("button");
    const icon = d.createElement("span");
    icon.className = "bp3-icon bp3-icon-highlight";
    save.append(icon);
    ghost.append(save);
    tip.append(ghost);
    t.root.querySelector(".PdfHighlighter").append(tip);
    let saved = 0;
    let mouseups = 0;
    save.addEventListener("click", () => { saved += 1; });
    await pressNoteOnFreshWords(stub, t);
    t.page().querySelector(".textLayer").addEventListener("mouseup", () => { mouseups += 1; });
    await tick();
    assert.equal(saved, 1, "Roam's own highlight button was pressed");
    assert.equal(mouseups, 0, "no synthetic mouseup");
    assert.deepEqual(toasts.filter((m) => /colour/.test(m)), [], "no toast about a picker that is not there");
    assert.deepEqual(margin.calls.addNote, [], "nothing written by us yet");
    // Roam's highlight lands; its note follows (no child from Roam in this fake, so after the wait).
    tree.push(highlight("hl2", 625));
    watch();
    await tick();
    stub.flushTimers();
    await tick();
    assert.deepEqual(margin.calls.addNote, ["hl2"]);
    t.pane.dispose();
  } finally { restore(); }
});

test("LIVE-M: makeHighlight presses Roam's tip button before it awaits Roam's context callback (the tip is gone by then)", async () => {
  const stub = stubDom();
  const restore = stub.install();
  try {
    const d = stub.document;
    const tip = d.createElement("button");
    d.body.append(tip);
    let pressed = 0;
    let called = 0;
    tip.addEventListener("click", () => { pressed += 1; });
    // Roam's reader as live: its context has a callback, and the tip is removed while that callback is awaited.
    let gone = false;
    const context = { addHighlight: async () => { called += 1; gone = true; return null; } };
    const got = await makeHighlight({
      block: { type: "para", page: 4, text: "Tea leaves" },
      position: { boundingRect: {}, rects: [], pageNumber: 4 },
      live: d.body,
      pageEl: null,
      page: { n: 4, w: 600, h: 800 },
      getContext: () => context,
      tipButton: () => (gone ? null : tip),
    });
    assert.deepEqual(got, { path: "tip" });
    assert.equal(pressed, 1, "Roam's own button was pressed while it was there");
    assert.equal(called, 0, "no second write path");
  } finally { restore(); }
});

test("LIVE-M: Note on fresh words runs on the button's mouseup, while Roam's tip is still there; the click after it adds nothing", async () => {
  const stub = stubDom();
  const restore = stub.install();
  try {
    const margin = strictMargin();
    const tree = [highlight("hl1")];
    const t = openPane(stub, { margin, tree, hostExtra: { watchPage: () => () => {} } });
    await tick();
    const d = stub.document;
    const tip = d.createElement("div");
    tip.className = "PdfHighlighter__tip-container";
    const ghost = d.createElement("div");
    ghost.className = "rm-pdf-ghost-highlight-tip";
    const save = d.createElement("button");
    const icon = d.createElement("span");
    icon.className = "bp3-icon bp3-icon-highlight";
    save.append(icon);
    ghost.append(save);
    tip.append(ghost);
    t.root.querySelector(".PdfHighlighter").append(tip);
    let saved = 0;
    save.addEventListener("click", () => { saved += 1; });
    selectOn(stub, t.span(), box(160, 600, 120, 16));
    stub.dispatch(t.page(), "mouseup", {});
    stub.flushTimers();
    const note = t.root.querySelector('[data-act="note"]');
    assert.equal(note.hidden, false);
    stub.dispatch(note, "mouseup", { button: 0 });
    await tick();
    assert.equal(saved, 1, "Roam's tip button was pressed on mouseup");
    // Roam takes its tip away when the click is dispatched; the click itself must not press or write again.
    tip.remove();
    note.click();
    await tick();
    assert.equal(saved, 1);
    assert.deepEqual(margin.calls.addNote, []);
    t.pane.dispose();
  } finally { restore(); }
});

test("the drawer's Note goes to the margin when it is on", async () => {
  const stub = stubDom();
  const restore = stub.install();
  try {
    const margin = fakeMargin();
    const t = openPane(stub, { margin });
    await tick();
    const pane = t.pane;
    const rowOf = () => t.root.querySelectorAll(".pxd-read-drawer__row").find((n) => n.getAttribute("data-uid") === "hl1");
    assert.ok(rowOf(), "the drawer lists the highlight");
    stub.dispatch(rowOf(), "pointerover", {});
    rowOf().querySelector(".pxd-read-drawer__note").click();
    await tick();
    assert.deepEqual(margin.calls.addNote, ["hl1"]);
    assert.deepEqual(t.notes, []);
    // Off on this device: the drawer's Note is the old block note again.
    pane.margin().setOn(false);
    stub.dispatch(rowOf(), "pointerover", {});
    rowOf().querySelector(".pxd-read-drawer__note").click();
    assert.deepEqual(t.notes, ["hl1"]);
    assert.deepEqual(margin.calls.addNote, ["hl1"]);
    pane.dispose();
  } finally { restore(); }
});

test("a drawer row with a margin note shows its first line and link count; a click focuses the note", () => {
  const stub = stubDom();
  const doc = stub.document;
  const mount = doc.createElement("div");
  mount.className = "pxd-read__drawer";
  doc.body.append(mount);
  const marg = [];
  const notes = [];
  const drawer = createReadDrawer({
    doc,
    mount,
    rows: () => [
      { uid: "a", color: "yellow", page: 1, snippet: "Bridges", placed: false, note: "", margin: { note: "n1", line: "Arches carry load", links: 2 } },
      { uid: "b", color: "yellow", page: 1, snippet: "Tea", placed: false, note: "" },
    ],
    onNote: (row) => notes.push(row.uid),
    onMarginNote: (row) => marg.push(row.uid),
  });
  drawer.refresh();
  const lines = drawer.element().querySelectorAll(".pxd-read-drawer__mgn");
  assert.equal(lines.length, 1);
  assert.equal(lines[0].querySelector(".pxd-read-drawer__mgntext").textContent, "Arches carry load");
  assert.equal(lines[0].querySelector(".pxd-read-drawer__mgncount").textContent, "2");
  assert.equal(lines[0].getAttribute("aria-label"), "Margin note, 2 links");
  lines[0].click();
  assert.deepEqual(marg, ["a"]);
  assert.deepEqual(notes, []);
  drawer.dispose();
});

test("Add to board from a margin note's menu places the note and its highlights in one call", async () => {
  const stub = stubDom();
  const restore = stub.install();
  try {
    const many = [];
    const margin = fakeMargin([{ uid: "n1", string: "Steep cooler", links: [{ anchorId: "hl1", target: "hl1", label: "about" }] }]);
    const t = openPane(stub, { margin, onPlaceMany: (rows) => many.push(rows.map((r) => r.uid)) });
    await tick();
    stub.flushFrames();
    t.root.querySelector(".pxd-mgn-more").click();
    t.root.querySelectorAll(".pxd-mgn-menu__item").find((b) => b.getAttribute("data-mgn-act") === "board").click();
    assert.deepEqual(many, [["n1", "hl1"]]);
    assert.deepEqual(t.placed, [], "not one onPlace per row");
    t.pane.dispose();
  } finally { restore(); }
});

test("placing a note and its highlights stacks new cards and pulses the ones already on the board", () => {
  const items = [{ uid: "c1", kind: "highlight", target: { uid: "hl2" } }];
  const plan = placeManyPlan([{ uid: "n1" }, { uid: "hl1" }, { uid: "hl2" }], items, { x: 500, y: 40 });
  assert.deepEqual(plan.pulse, ["c1"]);
  assert.deepEqual(plan.create.map((c) => [c.string, c.x, c.y]), [["((n1))", 500, 40], ["((hl1))", 500, 200]]);
  assert.deepEqual(placeManyPlan(null, items, null), { create: [], pulse: [] });
});

test("LIVE-M: start code can ask the PDF reader whether a node is margin content, so typing a note drops the board's grouped undo", async () => {
  const stub = stubDom();
  const restore = stub.install();
  try {
    const margin = fakeMargin();
    const t = openPane(stub, { margin });
    await tick();
    assert.equal(typeof t.pane.inMargin, "function");
    const col = t.root.querySelector(".pxd-mgn");
    assert.ok(col, "the margin column is mounted");
    const ta = stub.document.createElement("textarea");
    ta.id = "block-input-mgnW1-body-n1";
    col.append(ta);
    assert.equal(t.pane.inMargin(ta), true, "Roam's block editor inside the margin column is margin content");
    assert.equal(t.pane.inMargin(t.span()), false, "the PDF's own text is not");
    assert.equal(t.pane.inMargin(null), false);
    t.root.querySelector(".pxd-read__margin").click();
    assert.equal(t.pane.inMargin(ta), false, "with the margin off nothing is margin content");
    t.pane.dispose();
  } finally { restore(); }
});
