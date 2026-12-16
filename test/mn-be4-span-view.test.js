// Margin notes round, unit BE-4 items 1 to 3, the view's side: the span under the pointer in a card (matched to the
// block string's spans), its measure as an arrow end, our own outline, and the connect gesture's payload.
import assert from "node:assert/strict";
import test from "node:test";
import { buildBoard, worldRects } from "../src/model/board.js";
import { createItemRenderer } from "../src/view/cards.js";
import { createInteractions } from "../src/view/interactions.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const TEA = "Green tea wants ^^water below boiling^^ and a ^^short steep^^ of two minutes.";
const plx = (o) => ({ plexus: o });
const raw = (uid, string, props, kids = [], order = 0) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": props, ":block/children": kids });

function cardHarness({ string = TEA, drop = 0 } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const queue = [];
  const spans = [];
  const host = {
    // Roam's renderString as far as spans go: each ^^…^^ is a .rm-highlight; `drop` leaves the last N out.
    renderString(node, s) {
      const parts = String(s).split("^^");
      const total = Math.floor((parts.length - 1) / 2);
      parts.forEach((part, i) => {
        const span = doc.createElement("span");
        span.textContent = part;
        if (i % 2 === 1) {
          if (Math.ceil(i / 2) > total - drop) return;
          span.className = "rm-highlight";
          spans.push(span);
        }
        node.append(span);
      });
    },
    unmount() {}, renderBlock(node, uid) { node.textContent = `block ${uid}`; },
    blockString: (uid) => (uid === "teablock1" ? string : null),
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
  const board = buildBoard(raw("board0001", "{{[[diagram]]:T}}", plx({ v: 2 }), [
    raw("teacard01", "((teablock1))", plx({ x: 0, y: 0, w: 400, h: 200 })),
  ]));
  r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
  r.setLod("detail", 1);
  r.scheduleContent({ visibleRect: { x: -10000, y: -10000, w: 20000, h: 20000 }, zoom: 1, tier: "detail" });
  for (let i = 0; i < 4; i += 1) { stub.flushFrames(); for (let j = 0; j < 50 && queue.length; j += 1) queue.shift()({ timeRemaining: () => 10 }); }
  const shell = r.shellOf("teacard01");
  shell._rect = { left: 100, top: 100, width: 400, height: 200, right: 500, bottom: 300 };
  const body = shell.querySelector(".pxd-item__body");
  if (body) body._rect = { left: 100, top: 130, width: 400, height: 170, right: 500, bottom: 300 };
  spans.forEach((s, i) => { s._rect = { left: 140 + i * 150, top: 160, width: 120, height: 18, right: 260 + i * 150, bottom: 178 }; });
  doc.elementsFromPoint = (x, y) => spans.filter((s) => x >= s._rect.left && x <= s._rect.right && y >= s._rect.top && y <= s._rect.bottom);
  return { r, doc, spans, shell, restore };
}

test("a card finds the span under the pointer and names it by the string's words", () => {
  const h = cardHarness();
  try {
    assert.equal(h.spans.length, 2);
    assert.deepEqual(h.r.spanAt("teacard01", { x: 300, y: 170 }), { block: "teablock1", quote: "short steep", index: 1, row: "" });
    assert.deepEqual(h.r.spanAt("teacard01", { x: 150, y: 170 })?.quote, "water below boiling");
    assert.equal(h.r.spanAt("teacard01", { x: 600, y: 170 }), null, "not on a span");
  } finally { h.r.dispose(); h.restore(); }
});

test("rendered spans that do not match the string in number offer no span end", () => {
  const h = cardHarness({ drop: 1 });
  try {
    assert.equal(h.spans.length, 1);
    assert.equal(h.r.spanAt("teacard01", { x: 150, y: 170 }), null);
    assert.equal(h.r.measureRow("teacard01", "teablock1", "water below boiling"), null, "the end falls back to the card");
  } finally { h.r.dispose(); h.restore(); }
});

test("a span end measures as a region on the body; an unknown quote falls back; our outline marks it", () => {
  const h = cardHarness();
  try {
    const m = h.r.measureRow("teacard01", "teablock1", "short steep");
    assert.equal(m.region, true);
    assert.equal(m.span, true);
    assert.deepEqual(m.image, { x: 0, y: 30, w: 400, h: 170 });
    assert.equal(m.frac.rx, 0.475, "the second span: (290 - 100) / 400");
    assert.equal(h.r.measureRow("teacard01", "teablock1", "long steep"), null);
    assert.equal(h.r.foldedChild("teacard01", "teablock1"), false, "the card's own block is never a folded child");
    assert.equal(h.r.setSpanState("teacard01", "teablock1", "short steep", "target", true), true);
    const ol = h.shell.querySelector(".pxd-span-ol");
    assert.ok(ol, "an outline of our own");
    assert.ok(ol.classList.contains("pxd-span-ol--target"));
    assert.equal(ol.querySelectorAll(".pxd-span-ol__box").length, 1);
    assert.ok(!h.spans[1].className.includes("pxd"), "Roam's span is not touched");
    h.r.setSpanState("teacard01", "teablock1", "short steep", "hot", true);
    h.r.setSpanState("teacard01", "teablock1", "short steep", "target", false);
    assert.ok(h.shell.querySelector(".pxd-span-ol--hot"));
    h.r.setSpanState("teacard01", "teablock1", "short steep", "hot", false);
    assert.equal(h.shell.querySelector(".pxd-span-ol"), null, "gone with its last state");
  } finally { h.r.dispose(); h.restore(); }
});

function gestureHarness(target) {
  const board = buildBoard(raw("b1", "{{[[diagram]]:B}}", plx({ v: 2 }), [
    raw("noteA0001", "((note00001))", plx({ x: 0, y: 0, w: 200, h: 100 }), [], 0),
    raw("teacard01", "((teablock1))", plx({ x: 400, y: 0, w: 360, h: 300 }), [], 1),
    raw("ec", "Connections", plx({ type: "edges" }), [
      raw("eSpan", "((note00001)) → ((teablock1))", plx({ type: "edge", from: "noteA0001", to: "teacard01", toBlock: "teablock1", toQuote: "short steep" })),
    ], 2),
  ]));
  const rects = worldRects(board);
  const calls = [];
  const rec = (name) => (...args) => { calls.push([name, ...args]); };
  const ctl = createInteractions({
    actions: {
      board: () => board, rects: () => rects, viewport: () => ({ x: 0, y: 0, zoom: 1 }), size: () => ({ width: 1000, height: 800 }),
      onSelection: rec("onSelection"), onTool: rec("onTool"), onHover: rec("onHover"), setGesturing: rec("setGesturing"),
      showTempWire: rec("showTempWire"), cancelPreview: rec("cancelPreview"),
      blockTarget: () => target,
      clearBlockTarget: rec("clearBlockTarget"), revealBlockEnd: rec("revealBlockEnd"),
      addEdge: (p) => { calls.push(["addEdge", p]); return Promise.resolve("new1"); },
      updateEdge: rec("updateEdge"),
    },
    settings: { get: () => undefined },
  });
  const ev = (type, world, extra = {}) => ({ type, screen: world, world, client: world, target: { kind: "empty" }, button: 0, buttons: 1, shift: false, alt: false, meta: false, ctrl: false, ...extra });
  return { ctl, ev, named: (n) => calls.filter((c) => c[0] === n) };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const spanHit = (quote) => ({ uid: "teacard01", row: "teablock1", header: false, span: true, quote, spanRow: "" });

test("a drop on words makes one addEdge with toBlock and toQuote; a drop on the same words selects that arrow", async () => {
  const h = gestureHarness(spanHit("water below boiling"));
  h.ctl.handle(h.ev("pointerdown", { x: 200, y: 50 }, { target: { kind: "port", uid: "noteA0001", side: "right" } }));
  h.ctl.handle(h.ev("pointermove", { x: 500, y: 100 }));
  h.ctl.handle(h.ev("pointerup", { x: 500, y: 100 }));
  await tick();
  assert.deepEqual(h.named("addEdge")[0][1], { from: "noteA0001", to: "teacard01", fromSide: "right", toSide: "left", toBlock: "teablock1", toQuote: "water below boiling" });
  const same = gestureHarness(spanHit("short steep"));
  same.ctl.handle(same.ev("pointerdown", { x: 200, y: 50 }, { target: { kind: "port", uid: "noteA0001", side: "right" } }));
  same.ctl.handle(same.ev("pointermove", { x: 500, y: 100 }));
  same.ctl.handle(same.ev("pointerup", { x: 500, y: 100 }));
  await tick();
  assert.equal(same.named("addEdge").length, 0);
  assert.equal(same.ctl.getSelection().edge, "eSpan");
});

test("moving an arrow's end onto other words writes toQuote; moving its start onto words snaps to the card", () => {
  const h = gestureHarness(spanHit("water below boiling"));
  h.ctl.handle(h.ev("pointerdown", { x: 400, y: 100 }, { target: { kind: "edge-end", uid: "eSpan", end: "to" } }));
  h.ctl.handle(h.ev("pointermove", { x: 500, y: 120 }));
  h.ctl.handle(h.ev("pointerup", { x: 500, y: 120 }));
  assert.deepEqual(h.named("updateEdge")[0].slice(1), ["eSpan", { toBlock: "teablock1", toQuote: "water below boiling" }]);
  const off = gestureHarness({ uid: "teacard01", row: null, header: true });
  off.ctl.handle(off.ev("pointerdown", { x: 400, y: 100 }, { target: { kind: "edge-end", uid: "eSpan", end: "to" } }));
  off.ctl.handle(off.ev("pointermove", { x: 500, y: 10 }));
  off.ctl.handle(off.ev("pointerup", { x: 500, y: 10 }));
  assert.deepEqual(off.named("updateEdge")[0].slice(1), ["eSpan", { toBlock: undefined, toQuote: "" }]);
});
