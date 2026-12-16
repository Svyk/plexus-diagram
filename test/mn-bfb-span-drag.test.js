// Margin notes round, unit BFB item 2: a connect drag over ^^highlighted words^^ reads a card block's string and
// matches its spans once per drag. A move that stays on the same highlight recomputes nothing and rebuilds no outline;
// a second highlight of the same block reads nothing new; pointer up, Escape and cancel drop what the drag kept.
import assert from "node:assert/strict";
import test from "node:test";
import { buildBoard, worldRects } from "../src/model/board.js";
import { createItemRenderer } from "../src/view/cards.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { mount, show } from "./fixtures/ux4-b.js";

const TEA = "Green tea wants ^^water below boiling^^ and a ^^short steep^^ of two minutes.";
const plx = (o) => ({ plexus: o });
const raw = (uid, string, props, kids = [], order = 0) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": props, ":block/children": kids });

// Roam's renderString as far as spans go: each ^^…^^ is a .rm-highlight, given a box at (left0 + i * 110, 40).
const spanRender = (spans, left0) => (node, s) => {
  const doc = node.ownerDocument || globalThis.document;
  String(s).split("^^").forEach((part, i) => {
    const span = doc.createElement("span");
    span.textContent = part;
    if (i % 2 === 1) {
      span.className = "rm-highlight";
      const k = spans.length;
      span._rect = { left: left0 + k * 110, top: 40, width: 100, height: 18, right: left0 + k * 110 + 100, bottom: 58 };
      spans.push(span);
    }
    node.append(span);
  });
};

test("renderer: inside a drag, 50 asks on one highlight cost one string read and one match; a second highlight none; the end drops it", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const queue = [];
    const spans = [];
    let reads = 0;
    let hits = 0;
    const host = {
      renderString: spanRender(spans, 140),
      unmount() {}, renderBlock(node, uid) { node.textContent = `block ${uid}`; },
      blockString: (uid) => { if (uid === "teablock1") reads += 1; return uid === "teablock1" ? TEA : null; },
      pullTree: () => [], pullBoard: () => null, pageUid: (t) => `uid-${t}`, openBlock() {}, openPage() {}, watchPage() { return () => {}; }, api: { ui: {} },
    };
    const itemsLayer = doc.createElement("div");
    const sectionsLayer = doc.createElement("div");
    doc.body.append(sectionsLayer, itemsLayer);
    const r = createItemRenderer({
      doc, host, session: {}, itemsLayer, sectionsLayer,
      timers: { idle(fn) { queue.push(fn); return () => {}; }, later(fn) { queue.push(fn); return () => {}; }, frame(fn) { queue.push(fn); return () => {}; } },
      bt: { available: () => false },
    });
    const board = buildBoard(raw("board0001", "{{[[diagram]]:T}}", plx({ v: 2 }), [raw("teacard01", "((teablock1))", plx({ x: 0, y: 0, w: 400, h: 200 }))]));
    r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
    r.setLod("detail", 1);
    r.scheduleContent({ visibleRect: { x: -10000, y: -10000, w: 20000, h: 20000 }, zoom: 1, tier: "detail" });
    for (let i = 0; i < 4; i += 1) { stub.flushFrames(); for (let j = 0; j < 50 && queue.length; j += 1) queue.shift()({ timeRemaining: () => 10 }); }
    const shell = r.shellOf("teacard01");
    shell._rect = { left: 100, top: 0, width: 400, height: 200, right: 500, bottom: 200 };
    doc.elementsFromPoint = () => { hits += 1; return []; };
    assert.equal(spans.length, 2);
    r.beginSpanDrag();
    const before = r.spanStats();
    const r0 = reads;
    for (let i = 0; i < 50; i += 1) assert.equal(r.spanAt("teacard01", { x: 150 + (i % 5), y: 45 }, spans[0])?.quote, "water below boiling");
    assert.equal(r.setSpanState("teacard01", "teablock1", "water below boiling", "target", true), true);
    let st = r.spanStats();
    assert.equal(reads - r0, 1, "one string read");
    assert.equal(st.reads - before.reads, 1);
    assert.equal(st.matches - before.matches, 1, "one match");
    assert.equal(hits, 0, "the caller's highlight node is used: no second hit test");
    assert.equal(r.spanAt("teacard01", { x: 260, y: 45 }, spans[1])?.quote, "short steep");
    assert.equal(reads - r0, 1, "a second highlight of the same block reads no string");
    assert.equal(r.spanStats().matches - before.matches, 1);
    r.setSpanState("teacard01", "teablock1", "water below boiling", "target", false);
    r.endSpanDrag();
    assert.equal(r.spanStats().kept, null, "the drag's facts are gone");
    r.spanAt("teacard01", { x: 150, y: 45 }, spans[0]);
    assert.equal(reads - r0, 2, "outside a drag every ask reads afresh");
    r.dispose();
  } finally { restore(); }
});

// The board view, driven by its controller: a note card and a block card whose text holds two highlights.
function board() {
  const spans = [];
  let reads = 0;
  let hits = 0;
  const f = mount({
    cards: [{ uid: "noteA0001", string: "A note on bridges" }, { uid: "teacard01", string: "((teablock1))" }],
    host: {
      renderString: spanRender(spans, 420),
      blockString: (uid) => { if (uid === "teablock1") { reads += 1; return TEA; } return null; },
    },
  });
  const doc = f.stub.document;
  doc.elementsFromPoint = (x, y) => {
    hits += 1;
    const on = spans.filter((s) => s.isConnected !== false && x >= s._rect.left && x <= s._rect.right && y >= s._rect.top && y <= s._rect.bottom);
    const cardEl = f.view.root.querySelector('.pxd-item[data-uid="teacard01"]');
    return x >= 400 && x <= 660 && y >= 0 && y <= 120 && cardEl ? [...on, cardEl] : on;
  };
  const ctl = f.view.controller;
  const ev = (type, p, extra = {}) => ({ type, screen: p, world: p, client: p, target: { kind: "empty" }, button: 0, buttons: 1, shift: false, alt: false, meta: false, ctrl: false, ...extra });
  const start = () => ctl.handle(ev("pointerdown", { x: 260, y: 60 }, { target: { kind: "port", uid: "noteA0001", side: "right" } }));
  const outline = () => f.view.root.querySelector('.pxd-item[data-uid="teacard01"] .pxd-span-ol');
  return { f, spans, ctl, ev, start, outline, reads: () => reads, hits: () => hits };
}

test("board: 50 moves over one highlight read the block once and keep one outline; a second highlight reads nothing new", async () => {
  const b = board();
  try {
    await show(b.f);
    assert.equal(b.spans.length, 2, "the card shows both highlights");
    b.start();
    const r0 = b.reads();
    const h0 = b.hits();
    b.ctl.handle(b.ev("pointermove", { x: 450, y: 48 }));
    const ol = b.outline();
    assert.ok(ol, "the span under the pointer is outlined");
    assert.ok(ol.classList.contains("pxd-span-ol--target"));
    const box = ol.querySelector(".pxd-span-ol__box");
    for (let i = 0; i < 49; i += 1) b.ctl.handle(b.ev("pointermove", { x: 451 + (i % 7), y: 46 + (i % 3) }));
    assert.equal(b.reads() - r0, 1, "one string read for 50 moves");
    assert.equal(b.hits() - h0, 50, "one hit test per move (the board's own), none inside the card");
    assert.ok(b.outline() === ol && ol.querySelector(".pxd-span-ol__box") === box, "the outline is not rebuilt");
    b.ctl.handle(b.ev("pointermove", { x: 560, y: 48 }));
    assert.equal(b.reads() - r0, 1, "the second highlight of the same block reads no string");
    assert.ok(b.outline(), "the second span is outlined");
    b.ctl.handle(b.ev("pointerup", { x: 560, y: 48 }, { buttons: 0 }));
    await show(b.f);
    b.start();
    const r1 = b.reads();
    b.ctl.handle(b.ev("pointermove", { x: 450, y: 48 }));
    assert.equal(b.reads() - r1, 1, "pointer up dropped what the drag kept: the next drag reads afresh");
  } finally { b.f.view.dispose(); b.f.restore(); }
});

test("board: Escape and pointer cancel end the drag and drop what it kept", async () => {
  const b = board();
  try {
    await show(b.f);
    b.start();
    b.ctl.handle(b.ev("pointermove", { x: 450, y: 48 }));
    const r0 = b.reads();
    b.f.stub.dispatch(b.f.stub.window, "keydown", { key: "Escape" });
    assert.equal(b.outline(), null, "Escape takes the outline off");
    b.start();
    b.ctl.handle(b.ev("pointermove", { x: 450, y: 48 }));
    assert.equal(b.reads() - r0, 1, "after Escape the next drag reads afresh");
    b.ctl.handle(b.ev("pointercancel", { x: 450, y: 48 }));
    assert.equal(b.outline(), null, "cancel takes the outline off");
    const r1 = b.reads();
    b.start();
    b.ctl.handle(b.ev("pointermove", { x: 450, y: 48 }));
    assert.equal(b.reads() - r1, 1, "after cancel the next drag reads afresh");
  } finally { b.f.view.dispose(); b.f.restore(); }
});
