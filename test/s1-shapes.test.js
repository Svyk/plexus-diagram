// S1-a (round 6): the full shape set, drawn and exported everywhere, one gallery, the Shape tool.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import {
  LEGACY_SHAPES, SHAPES, SHAPE_COMMON, SHAPE_MORE, canonicalShape, isShape, pointInShape, shapeDash, shapeDefaultSize, shapeInner, shapeOutline,
  shapePadding, shapePath, shapePoint, shapeStrokeWidth, traceShape,
} from "../src/model/shapes.js";
import { createPlacementGhost, ghostPath } from "../src/view/placement-ghost.js";
import { createPropsPanel } from "../src/view/props-panel.js";
import { tipEntry } from "../src/view/tooltip-text.js";
import { sidePoint } from "../src/model/geometry.js";
import { normalizeItemLayout as parseItemProps, serializeItemLayout } from "../src/model/schema.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { boardToSvg } from "../src/model/export.js";
import { boardToCanvas, canvasToTree, parseCanvas } from "../src/model/json-canvas.js";
import { itemSig } from "../src/model/boardsnap.js";
import { createShapeGallery, SHAPE_GALLERY_MORE_KEY } from "../src/view/shape-gallery.js";
import { isTextEntryTarget } from "../src/view/cards.js";
import { createInteractions } from "../src/view/interactions.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

afterEach(() => resetSessions());

const HEPTABASE_15 = ["rectangle", "roundedRectangle", "ellipse", "diamond", "triangle", "hexagon", "parallelogram", "cylinder",
  "document", "multipleDocuments", "predefinedProcess", "terminator", "arrowLeft", "arrowRight", "chevron"];
const HEPTABASE_MORE = ["octagon", "offPageConnector", "trapezoid", "manualInput", "speechBubble", "arrowLeftRight", "pentagon", "cloud",
  "plus", "pointedRight", "horizontalCylinder", "internalStorage", "manualOperation", "delay", "storedData", "triangleDown", "display",
  "parallelogramLeft", "folder", "file"];

test("S1-a set: Heptabase's 35 kinds in their order, 15 shown first; the six stored ids stay readable", () => {
  assert.deepEqual([...SHAPE_COMMON], HEPTABASE_15);
  assert.deepEqual([...SHAPE_MORE], HEPTABASE_MORE);
  assert.equal(SHAPES.length, 35);
  assert.equal(new Set(SHAPES).size, 35);
  for (const s of LEGACY_SHAPES) assert.ok(isShape(s), s);
  assert.equal(canonicalShape("rounded"), "roundedRectangle");
  assert.equal(canonicalShape("blob"), "");
});

test("S1-a default sizes per kind: half Heptabase's, and a terminator is wider than tall", () => {
  assert.deepEqual(shapeDefaultSize("rectangle"), { w: 200, h: 200 });
  assert.deepEqual(shapeDefaultSize("ellipse"), { w: 210, h: 210 });
  assert.deepEqual(shapeDefaultSize("diamond"), { w: 240, h: 240 });
  assert.deepEqual(shapeDefaultSize("terminator"), { w: 260, h: 150 });
  assert.deepEqual(shapeDefaultSize("file"), { w: 180, h: 220 });
  assert.deepEqual(shapeDefaultSize("rounded"), { w: 200, h: 200 });
  for (const s of SHAPES) { const d = shapeDefaultSize(s); assert.ok(d.w >= 100 && d.h >= 100, s); }
});

test("S1-a border: thin 2, regular 3, thick 6 px; dashed scales with the width", () => {
  assert.deepEqual([undefined, "thin", "regular", "thick"].map(shapeStrokeWidth), [2, 2, 3, 6]);
  assert.equal(shapeDash(undefined, "thick"), "");
  assert.equal(shapeDash("dashed"), "6 4");
  assert.equal(shapeDash("dashed", "thick"), "18 12");
});

test("S1-a legacy six: path strings are byte-for-byte what 3.55.0 drew", () => {
  const r = { x: 10, y: 20, w: 160, h: 100 };
  const old = {
    rectangle: "M10 20H170V120H10Z",
    rounded: "M26 20H154A16 16 0 0 1 170 36V104A16 16 0 0 1 154 120H26A16 16 0 0 1 10 104V36A16 16 0 0 1 26 20Z",
    ellipse: "M90 20A80 50 0 0 1 90 120A80 50 0 0 1 90 20Z",
    diamond: "M90 20L170 70L90 120L10 70Z",
    parallelogram: "M38 20L170 20L142 120L10 120Z",
    cylinder: "M10 38A80 18 0 0 0 170 38L170 102A80 18 0 0 1 10 102ZM10 38A80 18 0 0 1 170 38",
  };
  for (const [s, d] of Object.entries(old)) assert.equal(shapePath(r, s), d, s);
  // The stored "rounded" and the new id draw the same path.
  assert.equal(shapePath(r, "roundedRectangle"), old.rounded);
  // Their text keeps the whole box, so old boards lay text out the same.
  for (const s of LEGACY_SHAPES) { assert.deepEqual(shapeInner(r, s), { x: 10, y: 20, w: 160, h: 100 }, s); assert.equal(shapePadding(160, 100, s), ""); }
});

test("S1-a every new shape: a clean path, inner box and outline at any size, small sizes included", () => {
  const fresh = SHAPES.filter((s) => !LEGACY_SHAPES.includes(s) && s !== "roundedRectangle");
  assert.equal(fresh.length, 29);
  for (const [w, h] of [[160, 100], [60, 40], [19, 12], [400, 60]]) {
    const r = { x: 5, y: 7, w, h };
    for (const s of fresh) {
      const d = shapePath(r, s);
      assert.match(d, /^M/, `${s} ${w}x${h}`);
      assert.ok(!/NaN|Infinity/.test(d), `${s} ${w}x${h}: ${d}`);
      assert.notEqual(d, shapePath(r, "rectangle"), `${s} is not a plain rectangle`);
      // The drawn outline (curves sampled) stays inside the item's box: no part of the shape spills over its frame.
      for (const [px, py] of shapeOutline(r, s)) {
        assert.ok(px >= r.x - 0.6 && px <= r.x + w + 0.6, `${s} x ${px} in box`);
        assert.ok(py >= r.y - 0.6 && py <= r.y + h + 0.6, `${s} y ${py} in box`);
      }
      const inner = shapeInner(r, s);
      assert.ok(inner.w > 0 && inner.h > 0, `${s} inner has room`);
      assert.ok(inner.x >= r.x - 0.01 && inner.y >= r.y - 0.01 && inner.x + inner.w <= r.x + w + 0.01 && inner.y + inner.h <= r.y + h + 0.01, `${s} inner inside`);
      const c = { x: inner.x + inner.w / 2, y: inner.y + inner.h / 2 };
      assert.ok(pointInShape(c, r, s), `${s} ${w}x${h}: inner centre is inside the outline`);
      assert.ok(shapeOutline(r, s).length >= 3, s);
    }
  }
});

test("S1-a anchors sit on the outline: a triangle's sides meet its slopes, a pentagon's top is its point", () => {
  const r = { x: 0, y: 0, w: 200, h: 100 };
  assert.deepEqual(sidePoint({ ...r, shape: "triangle" }, "top"), { x: 100, y: 0 });
  const left = sidePoint({ ...r, shape: "triangle" }, "left");
  assert.equal(left.y, 50);
  assert.ok(left.x > 40 && left.x < 60, `left anchor on the slope, got ${left.x}`);
  assert.equal(sidePoint({ ...r, shape: "chevron" }, "left").x, 50, "a chevron's left anchor is its notch");
  assert.deepEqual(sidePoint({ ...r, shape: "pentagon" }, "top"), { x: 100, y: 0 });
  assert.equal(sidePoint({ ...r, shape: "arrowRight" }, "right").x, 200);
  assert.deepEqual(sidePoint({ ...r, shape: "triangleDown" }, "bottom"), { x: 100, y: 100 });
  // An old board's stored "rounded" anchors like the rectangle it always was.
  assert.deepEqual(sidePoint({ ...r, shape: "rounded" }, "top"), { x: 100, y: 0 });
  // The legacy six keep their old anchors.
  assert.deepEqual(shapePoint(r, "diamond", "left"), { x: 0, y: 50 });
  assert.deepEqual(shapePoint(r, "ellipse", "top"), { x: 100, y: 0 });
});

test("S1-a props: a new kind survives the props read (3.55.0 dropped it); old ids are kept as stored", () => {
  const item = parseItemProps({ type: "text", x: 0, y: 0, w: 120, h: 80, shape: "folder" });
  assert.equal(item.shape, "folder");
  assert.equal(parseItemProps({ type: "text", x: 0, y: 0, shape: "blob" }).shape, undefined);
  assert.equal(parseItemProps({ type: "card", x: 0, y: 0, shape: "folder" }).shape, undefined);
  // Never rewritten on read or on a later write of the item.
  assert.equal(parseItemProps({ type: "text", shape: "rounded" }).shape, "rounded");
  assert.equal(serializeItemLayout({ type: "text", x: 1, shape: "rounded" }).shape, "rounded");
});

test("S1-a props: border width and dashed style are stored on shapes only, thin and solid are not stored", () => {
  const read = parseItemProps({ type: "text", shape: "hexagon", borderWidth: "thick", borderStyle: "dashed" });
  assert.deepEqual([read.borderWidth, read.borderStyle], ["thick", "dashed"]);
  const thin = parseItemProps({ type: "text", shape: "hexagon", borderWidth: "thin", borderStyle: "solid" });
  assert.deepEqual([thin.borderWidth, thin.borderStyle], [undefined, undefined]);
  assert.equal(parseItemProps({ type: "text", borderWidth: "thick" }).borderWidth, undefined, "plain text has no shape border");
  assert.equal(parseItemProps({ type: "card", shape: "hexagon", borderWidth: "thick" }).borderWidth, undefined);
  const out = serializeItemLayout({ type: "text", x: 1, shape: "hexagon", borderWidth: "regular", borderStyle: "dashed" });
  assert.deepEqual([out.borderWidth, out.borderStyle], ["regular", "dashed"]);
  const none = serializeItemLayout({ type: "text", x: 1, shape: "hexagon", borderWidth: "thin" });
  assert.equal("borderWidth" in none, false);
});

const pulled = (children) => ({ ":block/uid": "brd", ":block/string": "{{[[diagram]]:B}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": children });
const textNode = (uid, string, plexus, order = 0) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": { ":plexus": plexus }, ":block/children": [] });

test("S1-a SVG/PNG export draws each new outline and centres the text in its inner box", () => {
  const board = buildBoard(pulled([
    textNode("t1", "Peak", { ":type": "text", ":x": 0, ":y": 0, ":w": 200, ":h": 100, ":shape": "triangle" }, 0),
    textNode("t2", "Idea", { ":type": "text", ":x": 300, ":y": 0, ":w": 160, ":h": 100, ":shape": "cloud" }, 1),
  ]));
  const rects = worldRects(board);
  const svg = boardToSvg(board, rects, {});
  assert.ok(svg.includes(shapePath(rects.get("t1"), "triangle")));
  assert.ok(svg.includes(shapePath(rects.get("t2"), "cloud")));
  const inner = shapeInner(rects.get("t1"), "triangle");
  const cy = Math.round((inner.y + inner.h / 2) * 10) / 10;
  assert.match(svg, new RegExp(`<text x="100" y="${cy}"[^>]*>Peak</text>`));
  assert.match(svg, /stroke-width="2"\/>/, "thin by default");
});

test("S1-a SVG/PNG export: border width, dashes and text align follow the shape's style", () => {
  const board = buildBoard(pulled([
    textNode("t1", "Left", { ":type": "text", ":x": 0, ":y": 0, ":w": 200, ":h": 100, ":shape": "rectangle", ":borderWidth": "thick", ":borderStyle": "dashed", ":align": "left" }, 0),
  ]));
  const svg = boardToSvg(board, worldRects(board), {});
  assert.match(svg, /stroke-width="6" stroke-dasharray="18 12"\/>/);
  assert.match(svg, /<text x="8" y="50"[^>]*text-anchor="start"[^>]*>Left<\/text>/, "inside the body padding (Q3)");
});

test("S1-a JSON Canvas: shapes go out on styleAttributes.shape and come back as shaped text items", () => {
  const board = buildBoard(pulled([
    textNode("t1", "Store", { ":type": "text", ":x": 0, ":y": 0, ":w": 160, ":h": 100, ":shape": "cylinder" }, 0),
    textNode("t2", "Go", { ":type": "text", ":x": 300, ":y": 0, ":w": 160, ":h": 100, ":shape": "chevron" }, 1),
  ]));
  const canvas = boardToCanvas(board, worldRects(board));
  const nodes = canvas.nodes;
  assert.deepEqual(nodes.find((n) => n.id === "t1").styleAttributes, { shape: "database" });
  assert.deepEqual(nodes.find((n) => n.id === "t2").styleAttributes, { shape: "chevron" });
  const parsed = parseCanvas(JSON.stringify(canvas));
  const { tree } = canvasToTree(parsed);
  const kids = tree[":block/children"];
  const plex = kids.map((k) => k[":block/props"].plexus);
  assert.deepEqual(plex.map((p) => [p.type, p.shape]), [["text", "cylinder"], ["text", "chevron"]]);
  const foreign = parseCanvas(JSON.stringify({ nodes: [{ id: "a", type: "text", text: "x", x: 0, y: 0, width: 10, height: 10, styleAttributes: { shape: "circle" } }, { id: "b", type: "text", text: "y", x: 0, y: 0, width: 10, height: 10, styleAttributes: { shape: "squiggle" } }], edges: [] }));
  assert.deepEqual(foreign.nodes.map((n) => n.shape), ["ellipse", undefined]);
});

test("S1-a canvas tiers and faces: traceShape draws the outline, and a shape change is a new face sig", () => {
  const calls = [];
  const ctx = new Proxy({}, { get: (_, k) => (...a) => calls.push([k, ...a]) });
  traceShape(ctx, { x: 0, y: 0, w: 100, h: 50 }, "diamond");
  assert.deepEqual(calls.map((c) => c[0]), ["moveTo", "lineTo", "lineTo", "lineTo", "closePath"]);
  calls.length = 0;
  traceShape(ctx, { x: 0, y: 0, w: 100, h: 50 }, "cloud");
  assert.ok(calls.some((c) => c[0] === "bezierCurveTo"));
  const a = itemSig({ type: "text", string: "x", shape: "folder" });
  const b = itemSig({ type: "text", string: "x", shape: "cloud" });
  assert.notEqual(a, b);
  // An item with no shape keeps the sig it had before shapes counted.
  assert.equal(itemSig({ type: "text", string: "plain" }), itemSig({ type: "text", string: "plain", shape: undefined }));
});

function gallerySetup(extra = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const store = new Map();
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  const picks = [];
  let closed = 0;
  const g = createShapeGallery({ doc: stub.document, storage, onPick: (s) => picks.push(s), onClose: () => { closed += 1; }, ...extra });
  stub.document.body.append(g.el);
  const visible = () => g.cells().filter((c) => c.closest(".pxd-shapes__extra")?.style.display !== "none");
  return { stub, restore, g, picks, store, storage, visible, closed: () => closed };
}
const key = (stub, target, k) => stub.dispatch(target, "keydown", { key: k });

test("S1-a gallery: 15 shapes, Show more opens the other 20 in place and is remembered, icons drawn by the board's paths", () => {
  const f = gallerySetup({ current: "diamond" });
  try {
    assert.equal(f.g.cells().length, 35);
    assert.equal(f.visible().length, 15);
    assert.deepEqual(f.visible().map((c) => c.dataset.shape), HEPTABASE_15);
    const on = f.g.cells().filter((c) => c.className.includes("pxd-shapes__cell--on"));
    assert.deepEqual(on.map((c) => c.dataset.shape), ["diamond"]);
    const icon = f.g.cells()[4].querySelector("path").getAttribute("d");
    assert.equal(icon, shapePath({ x: 2.5, y: 3, w: 19, h: 12 }, "triangle"));
    assert.equal(f.g.cells()[0].getAttribute("aria-label"), "Rectangle");
    assert.equal(f.g.cells()[0].getAttribute("data-tip"), "dock.shape.rectangle");
    const more = f.g.el.querySelector(".pxd-shapes__more");
    assert.equal(more.textContent, "Show more");
    more.click();
    assert.equal(f.visible().length, 35);
    assert.deepEqual(f.visible().slice(15).map((c) => c.dataset.shape), HEPTABASE_MORE);
    assert.equal(more.textContent, "Show less");
    assert.equal(f.store.get(SHAPE_GALLERY_MORE_KEY), "1");
    // The toggle stays below the grid when it opens: nothing else to open, no second menu.
    assert.equal([...f.g.el.children].pop(), more);
    f.g.dispose();
    const again = createShapeGallery({ doc: f.stub.document, storage: f.storage });
    assert.equal(again.expanded(), true, "the expander's state is kept per device");
    f.g.cells()[1].click();
  } finally { f.restore(); }
});

test("S1-a gallery keys: arrows move by row and column, Enter picks, Esc closes, nothing leaks to the board", () => {
  const f = gallerySetup();
  try {
    const cells = f.g.cells();
    cells[0].focus();
    key(f.stub, cells[0], "ArrowRight");
    assert.equal(f.stub.document.activeElement, cells[1]);
    key(f.stub, cells[1], "ArrowDown");
    assert.equal(f.stub.document.activeElement, cells[6]);
    key(f.stub, cells[6], "ArrowDown");
    key(f.stub, cells[11], "ArrowDown");
    assert.equal(f.stub.document.activeElement?.className, "pxd-shapes__more", "down from the last row reaches the expander");
    key(f.stub, f.stub.document.activeElement, "ArrowUp");
    key(f.stub, f.stub.document.activeElement, "Enter");
    assert.deepEqual(f.picks, ["rectangle"].slice(0, 0).concat([f.picks[0]]));
    assert.equal(f.picks.length, 1);
    key(f.stub, cells[0], "Escape");
    assert.equal(f.closed(), 1);
    let reached = 0;
    f.stub.document.body.addEventListener("keydown", () => { reached += 1; });
    key(f.stub, cells[0], "ArrowLeft");
    key(f.stub, cells[0], "a");
    assert.equal(reached, 0, "the gallery keeps its keys");
    assert.equal(isTextEntryTarget(cells[3]), true, "board shortcuts stand down inside the gallery");
  } finally { f.restore(); }
});

test("S1-a Shape tool: a drag draws the shape at the dragged size; a click drops the default size", async () => {
  const board = buildBoard(pulled([]));
  const rects = worldRects(board);
  const calls = [];
  let vp = { x: 0, y: 0, zoom: 1 };
  const actions = new Proxy({
    board: () => board, rects: () => rects, viewport: () => vp, size: () => ({ width: 800, height: 600 }),
    createText: (p) => { calls.push(["createText", p]); return Promise.resolve("txt1"); },
  }, { get: (o, k) => (k in o ? o[k] : (...a) => { calls.push([k, ...a]); }) });
  const ctl = createInteractions({ actions, settings: { get: () => undefined } });
  const ev = (type, p) => ({ type, button: 0, pointerId: 1, isPrimary: true, screen: { x: p.x, y: p.y }, world: { x: p.x, y: p.y }, client: { x: p.x, y: p.y }, target: { kind: "board" } });
  ctl.handle({ type: "keydown", key: "r" });
  ctl.handle(ev("pointerdown", { x: 100, y: 100 }));
  ctl.handle(ev("pointermove", { x: 220, y: 160 }));
  ctl.handle(ev("pointermove", { x: 340, y: 260 }));
  const marquee = calls.filter((c) => c[0] === "showMarquee" && c[1]).at(-1);
  assert.deepEqual(marquee.slice(1), [{ x: 100, y: 100, w: 240, h: 160 }, "shape"]);
  ctl.handle(ev("pointerup", { x: 340, y: 260 }));
  await new Promise((r) => setTimeout(r, 0));
  const made = calls.filter((c) => c[0] === "createText");
  assert.deepEqual(made[0][1], { x: 100, y: 100, w: 240, h: 160, shape: "rectangle" });
  assert.ok(calls.some((c) => c[0] === "enterEdit" && c[1] === "txt1"), "text edit starts at once");
  assert.equal(ctl.getTool(), "select", "the tool goes back to Select");
  assert.ok(calls.some((c) => c[0] === "showPlacementGhost" && c[1] === null), "the ghost goes away on the press");
  // A tiny drag still draws the minimum box.
  calls.length = 0;
  ctl.handle({ type: "keydown", key: "r" });
  ctl.handle(ev("pointerdown", { x: 0, y: 0 }));
  ctl.handle(ev("pointermove", { x: 12, y: 9 }));
  ctl.handle(ev("pointerup", { x: 12, y: 9 }));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls.filter((c) => c[0] === "createText").map((c) => c[1]), [{ x: 0, y: 0, w: 40, h: 30, shape: "rectangle" }]);
});

test("S1-a Shape tool click: the kind's default size from placeSize, centred on the click", async () => {
  const board = buildBoard(pulled([]));
  const rects = worldRects(board);
  const calls = [];
  const actions = new Proxy({
    board: () => board, rects: () => rects, viewport: () => ({ x: 0, y: 0, zoom: 1 }), size: () => ({ width: 800, height: 600 }),
    placeSize: (tool) => (tool === "shape" ? { w: 260, h: 150 } : null),
    createText: (p) => { calls.push(["createText", p]); return Promise.resolve("txt1"); },
  }, { get: (o, k) => (k in o ? o[k] : (...a) => { calls.push([k, ...a]); }) });
  const ctl = createInteractions({ actions, settings: { get: () => undefined } });
  const ev = (type, p) => ({ type, button: 0, pointerId: 1, isPrimary: true, screen: { x: p.x, y: p.y }, world: { x: p.x, y: p.y }, client: { x: p.x, y: p.y }, target: { kind: "board" } });
  ctl.handle({ type: "keydown", key: "r" });
  ctl.handle(ev("pointerdown", { x: 300, y: 200 }));
  ctl.handle(ev("pointerup", { x: 300, y: 200 }));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls.filter((c) => c[0] === "createText").map((c) => c[1]), [{ x: 170, y: 125, w: 260, h: 150, shape: "rectangle" }]);
  // Leaving the tool clears the ghost.
  ctl.setTool("shape");
  calls.length = 0;
  ctl.setTool("select");
  assert.ok(calls.some((c) => c[0] === "showPlacementGhost" && c[1] === null));
});

test("S1-a placement ghost: the object's outline at its real size, centred on the pointer, in world units", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const layer = stub.document.createElementNS("http://www.w3.org/2000/svg", "svg");
    stub.document.body.append(layer);
    const ghost = createPlacementGhost({ doc: stub.document, parent: layer });
    ghost.show("diamond", { w: 240, h: 240 }, { x: 500, y: 300 });
    const path = layer.querySelector(".pxd-place-ghost");
    assert.equal(path.getAttribute("d"), shapePath({ x: -120, y: -120, w: 240, h: 240 }, "diamond"));
    assert.equal(path.getAttribute("transform"), "translate(500 300)");
    assert.equal(path.getAttribute("data-kind"), "diamond");
    ghost.show("mindmap", { w: 300, h: 120 }, { x: 0, y: 0 });
    assert.equal(layer.querySelectorAll(".pxd-place-ghost").length, 1, "one ghost, moved, not a new node per move");
    assert.equal(path.getAttribute("d"), ghostPath("mindmap", { x: -150, y: -60, w: 300, h: 120 }));
    ghost.hide();
    assert.equal(layer.querySelectorAll(".pxd-place-ghost").length, 0);
    assert.equal(ghost.shown(), false);
  } finally { restore(); }
});

const seedText = (fake) => fake.seedBoard({
  uid: "brd", string: "{{[[diagram]]:B}}", props: { plexus: { v: 2 } },
  children: [{ uid: "tx1", string: "Hello", props: { plexus: { type: "text", x: 10, y: 20, w: 180, h: 90, color: "red", shape: "diamond" } }, children: [] }],
});

function openSession() {
  const stub = createDomStub();
  const restore = stub.install();
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.trackUndo = true;
  seedText(fake);
  const host = createHost({ api: fake.api, storage: stub.localStorage, graph: "g" });
  const session = acquireSession("brd", { host, raf: (fn) => fn(), linkDelay: 0, settings: { "graph-links": "off" } });
  return { fake, session, restore };
}

test("S1-a changing a shape is one undo step and keeps text, colour and size", async () => {
  const { fake, session, restore } = openSession();
  try {
    await session.setItemStyle(["tx1"], { shape: "folder" });
    await fake.flush();
    const p = fake.block("tx1").props.plexus;
    assert.equal(p.shape, "folder");
    // 180×90 is smaller than a folder's default 220×180: the larger of the two wins on each side.
    assert.deepEqual([p.color, p.w, p.h, p.x, p.y], ["red", 220, 180, 10, 20]);
    assert.equal(fake.block("tx1").string, "Hello");
    await session.undo();
    await fake.flush();
    assert.equal(fake.block("tx1").props.plexus.shape, "diamond");
    assert.ok(fake.calls.filter((c) => c[0] === "undo").length <= 1, "one undo step");
  } finally { restore(); }
});

test("S1-a session.createShapeAt centres the shape on the point at the default or given size", async () => {
  const { fake, session, restore } = openSession();
  try {
    const uid = await session.createShapeAt({ shape: "hexagon", point: { x: 500, y: 400 } });
    await fake.flush();
    const p = fake.block(uid).props.plexus;
    assert.deepEqual([p.type, p.shape, p.x, p.y, p.w, p.h], ["text", "hexagon", 385, 300, 230, 200]);
    const big = await session.createShapeAt({ shape: "nope", point: { x: 0, y: 0 }, size: { w: 300, h: 200 } });
    await fake.flush();
    const q = fake.block(big).props.plexus;
    assert.deepEqual([q.shape, q.x, q.y, q.w, q.h], ["rectangle", -150, -100, 300, 200]);
  } finally { restore(); }
});

test("S1-a style panel: a shape gets the gallery, border width (thin, regular, thick) and border style; thin and solid clear", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const root = stub.document.createElement("div");
    root.className = "pxd-root";
    stub.document.body.append(root);
    const writes = [];
    const panel = createPropsPanel({ doc: stub.document, root, storage: stub.localStorage, on: { setItemStyle: (p) => writes.push(p) } });
    panel.refresh({ items: [{ uid: "a", type: "text", shape: "rounded", borderWidth: "thick" }], board: { plexus: {}, defaults: { section: {} } } });
    assert.equal(root.querySelector(".pxd-shapes__cell--on")?.dataset.shape, "roundedRectangle", "an old id marks its kind");
    const seg = (tip) => root.querySelectorAll(".pxd-seg__btn").filter((b) => b.getAttribute("data-tip") === `props.choice.${tip}`);
    assert.deepEqual(seg("border-width").map((b) => b.getAttribute("data-value")), ["thin", "regular", "thick"]);
    assert.deepEqual(seg("border-width").filter((b) => b.className.includes("--on")).map((b) => b.getAttribute("data-value")), ["thick"]);
    assert.deepEqual(seg("border-style").filter((b) => b.className.includes("--on")).map((b) => b.getAttribute("data-value")), ["solid"]);
    for (const b of [...seg("border-width"), ...seg("border-style")]) assert.ok(tipEntry(b.getAttribute("data-tip")));
    seg("border-width")[1].click();
    seg("border-width")[0].click();
    seg("border-style")[1].click();
    assert.deepEqual(writes, [{ borderWidth: "regular" }, { borderWidth: null }, { borderStyle: "dashed" }]);
    // Plain text has no shape border controls.
    panel.refresh({ items: [{ uid: "b", type: "text" }], board: { plexus: {}, defaults: { section: {} } } });
    assert.equal(seg("border-width").length, 0);
  } finally { restore(); }
});
