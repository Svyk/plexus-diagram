import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { createEdgeLayer } from "../src/view/edges.js";
import { createGestureUnderlay } from "../src/view/gesture-underlay.js";
import { createDomStub } from "./fixtures/dom-stub.js";

// ---------------------------------------------------------------- gesture underlay

// A canvas whose context records strokes (with the alpha they were drawn at), transforms, clears, and text.
function rig() {
  const log = { strokes: [], fills: [], clears: 0, clearRects: [], transforms: [], segs: 0 };
  let pending = 0;
  const ctx = {
    globalAlpha: 1, strokeStyle: "", fillStyle: "", lineWidth: 1, font: "", textBaseline: "",
    setTransform(a, b, c, d, e, f) { log.transforms.push([a, b, c, d, e, f]); },
    clearRect(x, y, w, h) { log.clears += 1; log.clearRects.push([x, y, w, h]); },
    beginPath() { pending = 0; }, fill() {}, rect() {}, roundRect() {}, fillRect() {},
    moveTo() { pending += 1; }, lineTo() {},
    stroke() { log.strokes.push({ alpha: this.globalAlpha, segs: pending, width: this.lineWidth }); },
    measureText(text) { return { width: String(text).length * 7 }; },
    fillText(text, x, y) { log.fills.push({ text, x, y }); },
  };
  let created = 0;
  const canvas = { width: 0, height: 0, style: { cssText: "", display: "" }, className: "", setAttribute() {}, getContext: () => ctx, remove() {} };
  const doc = {
    createElement: () => { created += 1; return canvas; },
    defaultView: { getComputedStyle: () => ({ getPropertyValue: () => "", fontFamily: "Inter" }) },
  };
  const world = { firstChild: null, insertBefore() {} };
  const root = { style: { getPropertyValue: () => "" } };
  return { doc, world, root, log, canvas, created: () => created };
}

// A grid board of cols x rows cards, 300 x 200 apart (PhD-size: 40 x 38 = 1,520 cards).
function grid(cols, rows) {
  const items = [];
  for (let i = 0; i < cols * rows; i += 1) {
    items.push({ uid: `c${i}`, title: `Card ${i}`, color: "", rect: { x: (i % cols) * 300, y: Math.floor(i / cols) * 200, w: 240, h: 150 } });
  }
  return items;
}
// The world rect a 1,567 x 972 screen shows at `zoom`, its top-left at (x, y).
const viewAt = (x, y, zoom) => ({ x, y, w: 1567 / zoom, h: 972 / zoom });
const DPR = 1.25;

test("W4-A: at overview zoom 0.18 the PhD-size board is one whole bitmap; full-viewport pans never redraw", () => {
  const r = rig();
  const u = createGestureUnderlay({ doc: r.doc, world: r.world, root: r.root });
  const items = grid(40, 38);
  const zoom = 0.18;
  let view = viewAt(1000, 800, zoom);
  assert.equal(u.drawOverview({ items, zoom, dpr: DPR, view }), items.length, "every card drawn");
  assert.ok(r.canvas.width <= 4096 && r.canvas.height <= 4096, `bitmap ${r.canvas.width}x${r.canvas.height}`);
  // 2,048 would have windowed this board (12,000 world px x 0.225 = 2,700 px); 4,096 holds it whole.
  assert.ok(r.canvas.width > 2048, `bitmap ${r.canvas.width} is past the old cap`);
  for (let step = 0; step < 12; step += 1) {
    view = viewAt(view.x + (step % 2 ? -1 : 1) * view.w, view.y + (step % 3 === 0 ? view.h : -view.h / 2), zoom);
    assert.equal(u.covers(view, zoom, DPR), true, `pan step ${step}`);
  }
  assert.equal(u.stats().draws, 1, "no redraw while panning");
  u.dispose();
});

test("W4-A: at map zoom 0.28 the window keeps its pad (x 0.55, y 0.75 of the view) and pans inside it never redraw", () => {
  const r = rig();
  const u = createGestureUnderlay({ doc: r.doc, world: r.world, root: r.root });
  const items = grid(80, 60); // 24,000 x 12,000 world px: windowed at this zoom
  const zoom = 0.28;
  const start = viewAt(9000, 4000, zoom);
  assert.ok(u.drawOverview({ items, zoom, dpr: DPR, view: start, look: "map" }) > 0);
  assert.ok(r.canvas.width <= 4096 && r.canvas.height <= 4096, `bitmap ${r.canvas.width}x${r.canvas.height}`);
  // With 2,048 the pad fell to VIEW_PAD_MIN 0.15 here: a pan of 0.2 of the view left the window.
  const pans = [];
  for (let k = -5; k <= 5; k += 1) pans.push([k * 0.1 * start.w, 0]);
  for (let k = -7; k <= 7; k += 1) pans.push([0, k * 0.1 * start.h]);
  pans.push([0.5 * start.w, 0.7 * start.h], [-0.5 * start.w, -0.7 * start.h]);
  for (const [dx, dy] of pans) {
    assert.equal(u.covers({ ...start, x: start.x + dx, y: start.y + dy }, zoom, DPR), true, `pan ${Math.round(dx)},${Math.round(dy)}`);
  }
  assert.equal(u.stats().draws, 1, "no redraw while panning inside the window");
  // Past the pad the view asks for a redraw.
  assert.equal(u.covers({ ...start, x: start.x + start.w }, zoom, DPR), false);
  // Zooming in past what the bitmap shows sharply asks for one too.
  assert.equal(u.covers(viewAt(start.x, start.y, 0.28 * 1.5), 0.28 * 1.5, DPR), false);
  u.dispose();
});

test("W4-A: a zoom-in redraw at each 1.35x step reallocates the bitmap at most a few times", () => {
  const r = rig();
  const u = createGestureUnderlay({ doc: r.doc, world: r.world, root: r.root });
  const items = grid(40, 38);
  const centre = { x: 6000, y: 3800 };
  u.drawOverview({ items, zoom: 0.08, dpr: 1, view: { x: centre.x - 700 / 0.08, y: centre.y - 450 / 0.08, w: 1400 / 0.08, h: 900 / 0.08 } });
  const r0 = u.stats().resizes;
  let redraws = 0;
  const cssNum = (css, prop) => {
    const m = new RegExp(`${prop}:([-0-9.eE]+)px`).exec(css);
    return m ? Number(m[1]) : NaN;
  };
  for (let zoom = 0.08; zoom < 4; zoom *= 1.22) {
    const view = { x: centre.x - 700 / zoom, y: centre.y - 450 / zoom, w: 1400 / zoom, h: 900 / zoom };
    if (u.covers(view, zoom, 1)) continue;
    u.drawOverview({ items, zoom, dpr: 1, view });
    redraws += 1;
    assert.ok(r.canvas.width <= 4096 && r.canvas.height <= 4096, `bitmap ${r.canvas.width}x${r.canvas.height} at ${zoom}`);
    const [cx, cy, cw, ch] = r.log.clearRects[r.log.clearRects.length - 1];
    assert.equal(cx, 0);
    assert.equal(cy, 0);
    assert.equal(cw, r.canvas.width, "full backing width cleared");
    assert.equal(ch, r.canvas.height, "full backing height cleared");
    const [a, , , d, e, f] = r.log.transforms[r.log.transforms.length - 1];
    const left = cssNum(r.canvas.style.cssText, "left");
    const top = cssNum(r.canvas.style.cssText, "top");
    const width = cssNum(r.canvas.style.cssText, "width");
    const height = cssNum(r.canvas.style.cssText, "height");
    assert.ok(Math.abs((width * a) / r.canvas.width - 1) <= 1 / r.canvas.width + 1e-9, `x scale aligned at ${zoom}`);
    assert.ok(Math.abs((height * d) / r.canvas.height - 1) <= 1 / r.canvas.height + 1e-9, `y scale aligned at ${zoom}`);
    assert.ok(Math.abs(left + (e / r.canvas.width) * width) <= 1 / a + 1e-6, `x origin aligned at ${zoom}`);
    assert.ok(Math.abs(top + (f / r.canvas.height) * height) <= 1 / d + 1e-6, `y origin aligned at ${zoom}`);
  }
  assert.ok(redraws >= 8, `redraws ${redraws}`);
  assert.ok(u.stats().resizes - r0 <= 3, `bitmap reallocations: ${u.stats().resizes - r0} in ${redraws} redraws`);
  u.dispose();
});

test("W4-A: a windowed draw with nothing in the window hides and allocates no bitmap", () => {
  const r = rig();
  const u = createGestureUnderlay({ doc: r.doc, world: r.world, root: r.root });
  const items = [
    { uid: "a", title: "A", rect: { x: 0, y: 0, w: 240, h: 150 } },
    { uid: "b", title: "B", rect: { x: 200000, y: 0, w: 240, h: 150 } },
  ];
  const edges = [[items[0].rect, items[1].rect]].map(([a, b]) => [{ ...a, y: a.y }, { ...b, y: b.y }]);
  const view = viewAt(100000, 50000, 0.5);
  assert.equal(u.drawOverview({ items, edges, links: [[items[0].rect, items[1].rect]], zoom: 0.5, dpr: 1, view }), 0);
  assert.equal(u.isShown(), false);
  assert.equal(u.stats().draws, 0);
  assert.equal(r.created(), 0, "no canvas created");
  assert.equal(r.log.clears, 0, "nothing cleared");
  // A window that does hold something draws as before.
  assert.equal(u.drawOverview({ items, zoom: 0.5, dpr: 1, view: viewAt(0, 0, 0.5) }), 1);
  assert.equal(u.isShown(), true);
  // And an empty one after it hides the shown bitmap without drawing again, resetting covers().
  assert.equal(u.drawOverview({ items, zoom: 0.5, dpr: 1, view }), 0);
  assert.equal(u.isShown(), false);
  assert.equal(u.stats().draws, 1);
  assert.equal(u.covers(viewAt(0, 0, 0.5), 0.5, 1), false, "hidden bitmap no longer covers prior window");
  assert.equal(u.drawOverview({ items, zoom: 0.5, dpr: 1, view: viewAt(0, 0, 0.5) }), 1);
  assert.equal(u.isShown(), true);
  assert.equal(u.stats().draws, 2, "panning back onto content redraws");
  u.dispose();
});

test("W4-A paintTitles: cards in the view are titled first, then the ones in the drawn pad", () => {
  const r = rig();
  const u = createGestureUnderlay({ doc: r.doc, world: r.world, root: r.root });
  const zoom = 0.5;
  const view = { x: 10000, y: 0, w: 1000, h: 600 };
  const card = (uid, x, y) => ({ uid, title: uid, color: "", rect: { x, y, w: 300, h: 150 } });
  // Item order puts the pad cards first: the view card must still be titled.
  const pad = [];
  for (let i = 0; i < 405; i += 1) pad.push(card(`pad${i}`, 11100 + (i % 3) * 100, -400 + Math.floor(i / 3) * 0.5));
  const items = [
    ...pad,
    card("inView", 10200, 100),
    card("padLeft", 9400, 100),
    card("outside", 14000, 100),
    card("far", 300000, 0), // makes the board too big for one bitmap
  ];
  assert.ok(u.drawOverview({ items, zoom, dpr: 1, view, look: "map" }) > 0);
  const titled = r.log.fills.map((f) => f.text);
  assert.equal(titled[0], "inView", "the view card is titled first");
  assert.ok(titled.includes("padLeft") || titled.filter((t) => t.startsWith("pad")).length >= 399, "pad cards get titles too");
  assert.ok(!titled.includes("outside"), "a card outside the drawn window is not titled");
  assert.ok(!titled.includes("far"));
  assert.equal(new Set(titled).size, 400, "TITLE_MAX_CARDS titles in all");
  u.dispose();

  // With few cards every pad card in the window is titled.
  const r2 = rig();
  const u2 = createGestureUnderlay({ doc: r2.doc, world: r2.world, root: r2.root });
  const few = [card("padLeft", 9400, 100), card("inView", 10200, 100), card("padRight", 11300, 400), card("outside", 14000, 100), card("far", 300000, 0)];
  u2.drawOverview({ items: few, zoom, dpr: 1, view, look: "map" });
  assert.deepEqual(r2.log.fills.map((f) => f.text), ["inView", "padLeft", "padRight"]);
  u2.dispose();
});

test("W4-A drawOverview: derived links are faint hairlines under the edges; omitting links draws as before", () => {
  const items = grid(4, 3);
  const edges = [[items[0].rect, items[5].rect], [items[1].rect, items[6].rect]];
  const view = viewAt(0, 0, 0.5);

  const r0 = rig();
  const u0 = createGestureUnderlay({ doc: r0.doc, world: r0.world, root: r0.root });
  u0.drawOverview({ items, edges, zoom: 0.5, dpr: 1, view });
  assert.equal(r0.log.strokes.filter((s) => s.alpha === 0.28).length, 0, "no link stroke without links");
  assert.equal(r0.log.strokes[0].alpha, 0.55, "edges first, as before");
  assert.equal(r0.log.strokes[0].segs, 2);
  u0.dispose();

  const r = rig();
  const u = createGestureUnderlay({ doc: r.doc, world: r.world, root: r.root });
  const links = [[items[2].rect, items[9].rect], { key: "k", x1: 10, y1: 10, x2: 900, y2: 500 }, { x1: NaN, y1: 0, x2: 1, y2: 1 }, null, "bad", 42];
  u.drawOverview({ items, edges, links, zoom: 0.5, dpr: 1, view });
  assert.equal(r.log.strokes[0].alpha, 0.28, "links before edges");
  assert.equal(r.log.strokes[0].segs, 2, "the two valid links");
  assert.ok(r.log.strokes[0].width >= 0.75);
  assert.equal(r.log.strokes[1].alpha, 0.55);
  u.dispose();

  // Links alone are enough to draw.
  const r2 = rig();
  const u2 = createGestureUnderlay({ doc: r2.doc, world: r2.world, root: r2.root });
  assert.equal(u2.drawOverview({ links: [{ x1: 0, y1: 0, x2: 500, y2: 500 }], zoom: 0.5, dpr: 1, view }), 0);
  assert.equal(u2.isShown(), true);
  assert.equal(r2.log.strokes[0].alpha, 0.28);
  u2.dispose();
});

// ---------------------------------------------------------------- derived links at the canvas tier

const plexus = (o) => ({ plexus: o });
const blk = (uid, string, props, kids = []) => ({ ":block/uid": uid, ":block/string": string, ":block/order": 0, ":block/props": props, ":block/children": kids });
const linkBoard = () => buildBoard(blk("b1", "{{[[diagram]]:B}}", null, [
  blk("c1", "a", plexus({ x: 0, y: 0, w: 100, h: 60 })),
  blk("c2", "b", plexus({ x: 300, y: 0, w: 100, h: 60 })),
  blk("c3", "c", plexus({ x: 600, y: 0, w: 100, h: 60 })),
]));
const LINKS = [{ key: "l1", from: "c1", to: "c3", labels: ["mentions"] }, { key: "l2", from: "c2", to: "c3", kind: "tree" }];

function linkLayer() {
  const stub = createDomStub();
  const doc = stub.document;
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  const over = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  const labels = doc.createElement("div");
  doc.body.append(svg, over, labels);
  const layer = createEdgeLayer({ doc, svg, labelsLayer: labels, overlaySvg: over });
  let on = false;
  layer.setCanvasTier(() => on);
  const keysIn = () => [...svg.querySelectorAll(".pxd-link")].map((g) => g.getAttribute("data-key"));
  const labelsIn = () => labels.querySelectorAll(".pxd-label--link").length;
  return { stub, layer, svg, labels, keysIn, labelsIn, tier: (v) => { on = v; } };
}

test("W4-A edges: derived links park at the canvas tier and come back when it ends", () => {
  const t = linkLayer();
  const board = linkBoard();
  const rects = worldRects(board);
  t.layer.render({ board, rects, links: LINKS });
  assert.deepEqual(t.keysIn(), ["l1", "l2"]);
  assert.equal(t.layer.linkShown("l1"), true);
  assert.equal(t.layer.linkShown("l2"), true);
  assert.equal(t.layer.linkShown("nope"), false);

  // A render at the canvas tier parks them: no .pxd-link group or label in the DOM.
  t.tier(true);
  t.layer.render({ board, rects, links: LINKS, zoom: 0.18 });
  assert.deepEqual(t.keysIn(), []);
  assert.equal(t.labelsIn(), 0);
  assert.equal(t.layer.linkShown("l1"), false);
  assert.equal(t.layer.linkShown("l2"), false);
  assert.equal(t.layer.linkGeometryOf("l1") !== null, true, "the record keeps its geometry");

  // Leaving the tier puts them back without a render (the settle's cull), in their order, placed.
  t.tier(false);
  t.layer.cull({ x: -1000, y: -1000, w: 3000, h: 3000 });
  assert.deepEqual(t.keysIn(), ["l1", "l2"]);
  assert.equal(t.labelsIn(), 2);
  assert.equal(t.layer.linkShown("l1"), true);
  assert.ok(t.svg.querySelector('[data-key="l1"] .pxd-link__line').getAttribute("d"));

  // A zoom-step settle (resizeHeads) parks them too.
  t.tier(true);
  t.layer.resizeHeads(0.18);
  assert.deepEqual(t.keysIn(), []);
  t.tier(false);
  t.layer.reveal({ x: -1000, y: -1000, w: 3000, h: 3000 });
  assert.deepEqual(t.keysIn(), ["l1", "l2"]);

  t.layer.dispose();
  assert.equal(t.stub.listenerCount(), 0);
});

test("W4-A edges: the selected link stays in the DOM at the canvas tier", () => {
  const t = linkLayer();
  const board = linkBoard();
  const rects = worldRects(board);
  t.tier(true);
  t.layer.render({ board, rects, links: LINKS, selection: { link: "l2" } });
  assert.deepEqual(t.keysIn(), ["l2"]);
  assert.equal(t.layer.linkShown("l2"), true);
  assert.equal(t.layer.linkShown("l1"), false, "never built at the tier");

  // Deselecting via setSelection({}) alone immediately parks l2 (no extra render needed),
  // and selecting never-built l1 builds and shows it right away.
  t.layer.setSelection({});
  assert.deepEqual(t.keysIn(), []);
  assert.equal(t.layer.linkShown("l2"), false);
  t.layer.setSelection({ link: "l1" });
  assert.deepEqual(t.keysIn(), ["l1"]);
  assert.equal(t.layer.linkShown("l1"), true);
  assert.ok(t.svg.querySelector('[data-key="l1"]').getAttribute("class").includes("pxd-link--selected"));
  t.layer.setSelection({ link: "l2" });
  assert.deepEqual(t.keysIn(), ["l2"]);
  assert.ok(t.svg.querySelector('[data-key="l2"]').getAttribute("class").includes("pxd-link--selected"));
  t.layer.setSelection({});
  assert.deepEqual(t.keysIn(), []);

  // Removing a link while parked does not restore it on leaving the tier.
  t.layer.render({ board, rects, links: [LINKS[1]], selection: {} });
  t.tier(false);
  t.layer.cull({ x: -1000, y: -1000, w: 3000, h: 3000 });
  assert.deepEqual(t.keysIn(), ["l2"]);
  assert.equal(t.layer.linkShown("l1"), false);
  assert.equal(t.layer.linkShown("l2"), true);
  assert.equal(t.svg.querySelector('[data-key="l2"]').getAttribute("class").includes("pxd-link--selected"), false, "deselected link stays unmarked");
  t.layer.dispose();
});

test("W4-A edges: moving a card while links are parked updates their restored geometry", () => {
  const t = linkLayer();
  const board = linkBoard();
  const rects = worldRects(board);
  t.layer.render({ board, rects, links: LINKS });
  const beforeD = t.svg.querySelector('[data-key="l1"] .pxd-link__line').getAttribute("d");
  t.tier(true);
  t.layer.render({ board, rects, links: LINKS });
  const moved = new Map(rects);
  moved.set("c3", { x: 950, y: 420, w: 100, h: 60 });
  t.layer.beginDrag(board, new Set(["c3"]));
  t.layer.update({ board, edgeUids: [], rects: moved, linkKeys: new Set(["l1", "l2"]), links: LINKS });
  t.layer.endDrag({ board, rects: moved });
  assert.deepEqual(t.keysIn(), []);
  assert.equal(t.layer.linkShown("l1"), false);
  // Leaving the tier via cull (not render) restores links at the moved coordinates.
  t.tier(false);
  t.layer.cull({ x: -1000, y: -1000, w: 3000, h: 3000 });
  assert.deepEqual(t.keysIn(), ["l1", "l2"]);
  const afterD = t.svg.querySelector('[data-key="l1"] .pxd-link__line').getAttribute("d");
  assert.notEqual(afterD, beforeD, "restored link reflects moved card rect");
  // A render that skips links (a sliced continuation) still follows a tier flip.
  t.tier(true);
  t.layer.render({ board, rects: moved, links: [], skipLinks: true });
  assert.deepEqual(t.keysIn(), []);
  t.tier(false);
  t.layer.render({ board, rects: moved, links: [], skipLinks: true });
  assert.deepEqual(t.keysIn(), ["l1", "l2"]);
  t.layer.dispose();
});
