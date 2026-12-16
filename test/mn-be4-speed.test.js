// Margin notes round, unit BE-4 item 6: a 400-item board with no span link does no span work per settle or per
// frame, and the span hit test runs only inside a connect gesture.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildBoard, worldRects } from "../src/model/board.js";
import { reduceLinks } from "../src/model/links.js";
import { createItemRenderer } from "../src/view/cards.js";
import { createInteractions } from "../src/view/interactions.js";
import { stopwatch } from "./fixtures/cpu-clock.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const CI = process.env.CI ? 2 : 1;
const plx = (o) => ({ plexus: o });
const raw = (uid, string, props, kids = [], order = 0) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": props, ":block/children": kids });

test("400 link rows into block cards, no quotes: no span link, the same keys, under 20 ms", () => {
  const eidToItems = new Map();
  const eidToBlock = new Map();
  const rows = [];
  for (let i = 0; i < 400; i += 1) {
    eidToItems.set(i + 1, [`card${i}`]);
    eidToBlock.set(i + 1, `blk${i}`);
    rows.push([i + 1, ((i + 1) % 400) + 1, `s${i}`, `next:: ((blk${(i + 1) % 400}))`, null, "next"]);
  }
  const plain = reduceLinks(rows, { eidToItems });
  const best = [];
  for (let run = 0; run < 5; run += 1) {
    const sw = stopwatch();
    const withBlocks = reduceLinks(rows, { eidToItems, eidToBlock });
    best.push(sw());
    assert.deepEqual(withBlocks.map((l) => l.key), plain.map((l) => l.key));
    assert.ok(withBlocks.every((l) => l.toQuote === undefined && l.toBlock === undefined));
  }
  const ms = Math.min(...best);
  assert.ok(ms < 20 * CI, `${ms.toFixed(2)} ms`);
});

test("400 cards with no span end: measuring every end never hit-tests and draws no outline", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    let hits = 0;
    doc.elementsFromPoint = () => { hits += 1; return []; };
    const queue = [];
    const host = {
      renderString(node, s) { node.textContent = String(s); },
      unmount() {}, renderBlock(node, uid) { node.textContent = `block ${uid}`; },
      blockString: (uid) => `a note on bridges ${uid}`,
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
    const kids = [];
    for (let i = 0; i < 400; i += 1) kids.push(raw(`card${String(i).padStart(5, "0")}`, `((blk${String(i).padStart(6, "0")}))`, plx({ x: (i % 20) * 240, y: Math.floor(i / 20) * 140, w: 200, h: 100 }), [], i));
    const board = buildBoard(raw("board0001", "{{[[diagram]]:T}}", plx({ v: 2 }), kids));
    r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
    r.setLod("detail", 1);
    r.scheduleContent({ visibleRect: { x: -10000, y: -10000, w: 20000, h: 20000 }, zoom: 1, tier: "detail" });
    for (let i = 0; i < 4; i += 1) { stub.flushFrames(); for (let j = 0; j < 2000 && queue.length; j += 1) queue.shift()({ timeRemaining: () => 10 }); }
    const best = [];
    for (let run = 0; run < 5; run += 1) {
      const sw = stopwatch();
      for (const k of kids) r.measureRow(k[":block/uid"], k[":block/string"].slice(2, -2), "");
      best.push(sw());
    }
    assert.equal(hits, 0, "no hit test outside a gesture");
    assert.equal(itemsLayer.querySelectorAll(".pxd-span-ol").length, 0, "no outline element");
    const ms = Math.min(...best);
    console.log(`400 ends with no span, per settle: ${ms.toFixed(2)} ms`);
    assert.ok(ms < 40 * CI, `${ms.toFixed(2)} ms`);
    r.dispose();
  } finally { restore(); }
});

test("hovering and dragging cards never ask for a span; only a connect gesture does", () => {
  const board = buildBoard(raw("b1", "{{[[diagram]]:B}}", plx({ v: 2 }), [
    raw("noteA0001", "((note00001))", plx({ x: 0, y: 0, w: 200, h: 100 }), [], 0),
    raw("teacard01", "((teablock1))", plx({ x: 400, y: 0, w: 360, h: 300 }), [], 1),
  ]));
  const rects = worldRects(board);
  const asks = [];
  const noop = () => {};
  const ctl = createInteractions({
    actions: {
      board: () => board, rects: () => rects, viewport: () => ({ x: 0, y: 0, zoom: 1 }), size: () => ({ width: 1000, height: 800 }),
      onSelection: noop, onTool: noop, onHover: noop, setGesturing: noop, showTempWire: noop, cancelPreview: noop,
      blockTarget: (_pt, opts) => { asks.push(opts?.rowsOnly === true ? "rows" : "any"); return null; },
      clearBlockTarget: noop, revealBlockEnd: noop, addEdge: () => Promise.resolve(null), updateEdge: noop, moveItems: noop,
    },
    settings: { get: () => undefined },
  });
  const ev = (type, world, extra = {}) => ({ type, screen: world, world, client: world, target: { kind: "empty" }, button: 0, buttons: 1, shift: false, alt: false, meta: false, ctrl: false, ...extra });
  for (let x = 400; x < 760; x += 20) ctl.handle(ev("pointermove", { x, y: 100 }, { buttons: 0, target: { kind: "item", uid: "teacard01" } }));
  assert.deepEqual(asks, [], "hover asks nothing");
  ctl.handle(ev("pointerdown", { x: 100, y: 50 }, { target: { kind: "item", uid: "noteA0001" } }));
  for (let x = 120; x < 600; x += 40) ctl.handle(ev("pointermove", { x, y: 60 }));
  ctl.handle(ev("pointerup", { x: 600, y: 60 }));
  assert.ok(asks.every((a) => a === "rows"), "a card drag asks for rows only, which skip spans");
  asks.length = 0;
  ctl.handle(ev("pointerdown", { x: 200, y: 50 }, { target: { kind: "port", uid: "noteA0001", side: "right" } }));
  ctl.handle(ev("pointermove", { x: 500, y: 100 }));
  ctl.handle(ev("pointerup", { x: 500, y: 100 }));
  assert.ok(asks.includes("any"), "a connect gesture asks");
  const src = readFileSync(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  const at = [...src.matchAll(/itemsR\.spanAt\?\.\(/g)];
  assert.equal(at.length, 1, "one span hit test in the view");
  assert.match(src.slice(at[0].index - 300, at[0].index), /!rowsOnly && node\.closest\?\.\("\.rm-highlight"\)/);
});
