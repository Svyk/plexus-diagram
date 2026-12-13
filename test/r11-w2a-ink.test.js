// R11 W2-A HEP-10: Pen on the board. Ink model, schema, session writes (one undo step, lock), the live layer, the
// dock tool and its options, the shortcut and the menu row.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { afterEach } from "node:test";

import {
  INK_GROUP_MS,
  INK_MAX_PATHS,
  INK_STRING,
  decimate,
  inkItemHit,
  inkSvgPaths,
  inkToExcalidrawElements,
  inkWorldStrokes,
  isPenEraser,
  normalizeInkItem,
  readInk,
  samplePressure,
  simplifyStroke,
  strokePath,
  strokesBounds,
  strokesHitByEraser,
} from "../src/model/ink.js";
import { normalizeItemLayout, readPlexus, serializeItemLayout } from "../src/model/schema.js";
import { buildBoard } from "../src/model/board.js";
import { LOCKED_TOAST } from "../src/model/lock.js";
import { findShortcut } from "../src/view/shortcuts.js";
import { buildMenu } from "../src/view/menu-model.js";
import { TIP_TEXT, tipEntry } from "../src/view/tooltip-text.js";
import { TOOLS } from "../src/view/interactions.js";
import { tapEditItem } from "../src/view/tap-edit.js";
import { createInkLayer } from "../src/view/ink-layer.js";
import { createChrome } from "../src/view/chrome.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { inkDrawingApi } from "../src/session-ink.js";
import "../src/session-ink.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { budgetMessage, measureBudget } from "./fixtures/speed.js";

afterEach(() => resetSessions());
const settle = () => new Promise((r) => setTimeout(r, 20));

const line = (x0, y0, x1, y1, n = 20, p = 0.5) => Array.from({ length: n }, (_, i) => ({
  x: x0 + ((x1 - x0) * i) / (n - 1),
  y: y0 + ((y1 - y0) * i) / (n - 1),
  p,
}));

// ------------------------------------------------------------------ model
test("HEP-10 model: pressure, eraser button, decimation and simplification", () => {
  assert.equal(samplePressure({ pointerType: "mouse", pressure: 0 }), 0.5);
  assert.equal(samplePressure({ pointerType: "mouse", pressure: 1 }), 0.5);
  assert.equal(samplePressure({ pointerType: "touch", pressure: 1 }), 0.5);
  assert.equal(samplePressure({ pointerType: "pen", pressure: 0.8 }), 0.8);
  assert.equal(samplePressure({ pointerType: "pen", pressure: 0 }), 0.5);
  assert.equal(isPenEraser({ pointerType: "pen", buttons: 32 }), true);
  assert.equal(isPenEraser({ pointerType: "pen", buttons: 1 }), false);
  assert.equal(isPenEraser({ pointerType: "mouse", buttons: 32 }), false);

  const dense = line(0, 0, 10, 0, 101);
  const thin = decimate(dense, 1);
  assert.ok(thin.length <= 12, `decimated to ${thin.length}`);
  assert.deepEqual(thin[thin.length - 1], { x: 10, y: 0, p: 0.5 });
  const straight = simplifyStroke(dense, 0.35);
  assert.equal(straight.length, 2, "a straight line keeps its ends");
  const bent = simplifyStroke([...line(0, 0, 10, 0, 11), ...line(10, 1, 10, 10, 10)], 0.35);
  assert.ok(bent.some((pt) => pt.x === 10 && pt.y === 0), "the corner stays");
  const pressed = simplifyStroke(line(0, 0, 10, 0, 11).map((pt, i) => ({ ...pt, p: i === 5 ? 1 : 0.5 })), 0.35);
  assert.ok(pressed.some((pt) => pt.p === 1), "a pressure change on a straight line stays");
});

test("HEP-10 model: smooth Bézier outlines, a dot for a tap, bounds with width and pad", () => {
  const d = strokePath(line(0, 0, 100, 0, 10), 4);
  assert.match(d, /^M[-\d.]+ [-\d.]+Q/);
  assert.ok(d.endsWith("Z"));
  assert.ok(!/NaN|Infinity/.test(d));
  const dot = strokePath([{ x: 5, y: 5, p: 0.5 }], 4);
  assert.match(dot, /a2 2 0 1 0 4 0/);
  assert.equal(strokePath([], 4), "");
  // Pressure widens the outline.
  const yOf = (path) => Math.max(...path.match(/-?\d+(\.\d+)?/g).map(Number).filter((_, i) => i % 2 === 1));
  assert.ok(yOf(strokePath(line(0, 0, 100, 0, 10, 1), 4)) > yOf(strokePath(line(0, 0, 100, 0, 10, 0), 4)));

  const box = strokesBounds([{ points: line(10, 20, 110, 20, 5) }], 6, 4);
  assert.deepEqual(box, { x: 10 - 2 - 6, y: 20 - 2 - 6, w: 100 + 4 + 12, h: 4 + 12 });
  assert.equal(strokesBounds([], 6), null);
});

test("HEP-10 model: a group normalizes into one bounded ink value that round-trips through the schema", () => {
  const made = normalizeInkItem([
    { points: line(100, 100, 200, 150, 30) },
    { points: line(120, 160, 180, 160, 10, 0.9) },
  ], { color: "blue", width: 4 });
  assert.ok(made);
  assert.ok(made.rect.x < 100 && made.rect.y < 100);
  assert.equal(made.ink.paths.length, 2);
  assert.equal(made.ink.color, "blue");
  assert.equal(made.ink.vw, made.rect.w);
  for (const p of made.ink.paths) assert.match(p, /^[-0-9. ]+$/);

  const plexus = serializeItemLayout({ type: "text", ...made.rect, fixedH: true, ink: made.ink });
  assert.equal(plexus.type, "text");
  assert.deepEqual(readInk(plexus.ink), made.ink);
  assert.deepEqual(normalizeItemLayout(plexus).ink, made.ink);
  // A card never carries ink; junk is dropped.
  assert.equal(normalizeItemLayout({ type: "card", ink: made.ink }).ink, undefined);
  assert.equal(normalizeItemLayout({ type: "text", ink: { v: 9, paths: [] } }).ink, undefined);
  assert.equal(readInk({ v: 1, vw: 10, vh: 10, width: 4, paths: ["1 2 50", "<script>"] }).paths.length, 1);

  // Bounded: at most INK_MAX_PATHS strokes.
  const many = Array.from({ length: INK_MAX_PATHS + 40 }, (_, i) => ({ points: line(0, i * 3, 40, i * 3, 4) }));
  assert.equal(normalizeInkItem(many).ink.paths.length, INK_MAX_PATHS);
  assert.equal(normalizeInkItem([]), null);
});

test("HEP-10 model: eraser hits live strokes and stored ink in a resized card", () => {
  const strokes = [{ points: line(0, 0, 100, 0, 10) }, { points: line(0, 50, 100, 50, 10) }];
  assert.deepEqual(strokesHitByEraser(strokes, [{ x: 50, y: 3 }], 4), [0]);
  // A fast sweep across both lines hits both, even with two points far apart.
  assert.deepEqual(strokesHitByEraser(strokes, [{ x: 30, y: -20 }, { x: 30, y: 80 }], 4), [0, 1]);
  assert.deepEqual(strokesHitByEraser(strokes, [{ x: 50, y: 25 }], 4), []);

  const { rect, ink } = normalizeInkItem([{ points: line(0, 0, 100, 0, 10) }], { width: 4 });
  assert.equal(inkItemHit(ink, rect, [{ x: 50, y: 0 }], 4), true);
  assert.equal(inkItemHit(ink, rect, [{ x: 50, y: 40 }], 4), false);
  // The card drawn twice as large: the stroke is scaled with it.
  const big = { x: rect.x, y: rect.y, w: rect.w * 2, h: rect.h * 2 };
  const world = inkWorldStrokes(ink, big);
  const midY = world[0].points[0].y;
  assert.equal(inkItemHit(ink, big, [{ x: big.x + big.w / 2, y: midY }], 4), true);
});

test("HEP-10 model: Excalidraw freedraw elements keep points, pressures and colour", () => {
  let n = 0;
  const els = inkToExcalidrawElements([{ points: line(10, 20, 30, 40, 5, 0.8) }, { points: [{ x: 1, y: 1, p: 0.5 }] }], {
    color: "red", width: 4, now: 1, random: () => 0.5, id: () => `id${n++}`,
  });
  assert.equal(els.length, 2);
  const [a, b] = els;
  assert.equal(a.type, "freedraw");
  assert.equal(a.id, "id0");
  assert.equal(a.x, 10);
  assert.equal(a.y, 20);
  assert.deepEqual(a.points[0], [0, 0]);
  assert.deepEqual(a.points[a.points.length - 1], [20, 20]);
  assert.equal(a.width, 20);
  assert.equal(a.pressures.length, 5);
  assert.equal(a.pressures[0], 0.8);
  assert.equal(a.strokeColor, "#dc2626");
  assert.equal(a.simulatePressure, false);
  assert.equal(a.isDeleted, false);
  assert.equal(b.points.length, 2, "a dot gets a second point so Excalidraw draws it");
  assert.equal(b.pressures.length, 2, "a dot keeps pressures aligned with points");
});

test("HEP-10 speed: 200 strokes process and render inside one 60 fps frame", () => {
  const strokes = Array.from({ length: 200 }, (_, i) => ({
    points: Array.from({ length: 40 }, (_, k) => ({ x: (i % 20) * 30 + k * 0.7, y: Math.floor(i / 20) * 30 + Math.sin(k / 4) * 8, p: 0.3 + (k % 7) / 10 })),
  }));
  const verdict = measureBudget(() => {
    const made = normalizeInkItem(strokes, { width: 4 });
    const paths = inkSvgPaths(made.ink);
    if (paths.length !== 200) throw new Error(`paths ${paths.length}`);
  }, 16.7);
  assert.ok(verdict.ok, budgetMessage("200 strokes", verdict));
});

// ------------------------------------------------------------------ board model and tap edit
test("HEP-10 board: an ink text item carries its ink; a tap does not edit it", () => {
  const { rect, ink } = normalizeInkItem([{ points: line(0, 0, 50, 50, 10) }]);
  const b = buildBoard({
    ":block/uid": "B",
    ":block/string": "{{[[diagram]]}}",
    ":block/props": { plexus: { v: 2 } },
    ":block/children": [
      { ":block/uid": "i1", ":block/string": INK_STRING, ":block/order": 0, ":block/props": { plexus: serializeItemLayout({ type: "text", ...rect, ink }) } },
      { ":block/uid": "t1", ":block/string": "Label", ":block/order": 1, ":block/props": { plexus: { type: "text", x: 0, y: 0 } } },
    ],
  });
  const item = b.items.get("i1");
  assert.equal(item.type, "text");
  assert.deepEqual(item.ink, ink);
  assert.equal(b.items.get("t1").ink, undefined);
  assert.equal(tapEditItem(item), false);
  assert.equal(tapEditItem(b.items.get("t1")), true);
});

// ------------------------------------------------------------------ session
function seed({ locked = false, inkLocked = false } = {}) {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.trackUndo = true;
  const { rect, ink } = normalizeInkItem([{ points: line(400, 400, 500, 400, 10) }]);
  fake.seedBoard({
    uid: "bInk",
    string: "{{[[diagram]]}} Ink board",
    props: { plexus: { v: 2, ...(locked ? { locked: true } : {}) } },
    children: [
      { uid: "card1", string: "Card", props: { plexus: { x: 0, y: 0, w: 200, h: 120 } } },
      { uid: "ink1", string: INK_STRING, props: { plexus: serializeItemLayout({ type: "text", ...rect, fixedH: true, ink, ...(inkLocked ? { locked: true } : {}) }) } },
    ],
  });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const session = acquireSession("bInk", { host, raf: (fn) => fn(), linkDelay: 0, settings: { "graph-links": "off" } });
  const toasts = [];
  session.on("toast", (t) => toasts.push(t?.message || t));
  const readBlock = (uid) => fake.api.data.pull("[:block/uid :block/string :block/props {:block/parent [:block/uid]}]", [":block/uid", uid]);
  return { fake, session, toasts, readBlock };
}

test("HEP-10 session: a stroke group is one ink item in one write and one undo step", async () => {
  const { fake, session, readBlock } = seed();
  fake.clearLog();
  const uid = await session.commitInkGroup({
    strokes: [{ points: line(10, 300, 90, 320, 20) }, { points: line(20, 340, 80, 340, 10, 0.9) }],
    color: "red",
    width: 4,
  });
  await settle();
  assert.ok(uid);
  const writes = fake.writesLog();
  assert.equal(writes.filter((w) => w[0] === "create").length, 1, JSON.stringify(writes));
  const block = readBlock(uid);
  assert.equal(block[":block/string"], INK_STRING);
  const plexus = readPlexus(block[":block/props"]);
  assert.equal(plexus.type, "text");
  assert.equal(plexus.fixedH, true);
  assert.equal(plexus.ink.paths.length, 2);
  assert.equal(plexus.ink.color, "red");
  assert.ok(!Object.keys(block[":block/props"]).some((k) => /diagram|pdf|harc|entity|attr\/proxy|BT_attr/.test(k)));
  assert.ok(session.board.items.get(uid)?.ink);

  fake.clearLog();
  await session.undo();
  await settle();
  assert.equal(fake.calls.filter((c) => c[0] === "undo").length, 1);
  assert.equal(session.board.items.has(uid), false);
});

test("HEP-10 session: the eraser deletes ink only, in one step; locked ink and locked boards write nothing", async () => {
  const { fake, session } = seed();
  assert.deepEqual(session.erasableInk(["ink1", "card1", "nope"]), ["ink1"]);
  fake.clearLog();
  assert.equal(await session.eraseInk(["ink1", "card1"]), 1);
  await settle();
  assert.equal(session.board.items.has("ink1"), false);
  assert.equal(session.board.items.has("card1"), true);
  fake.clearLog();
  await session.undo();
  await settle();
  assert.equal(fake.calls.filter((c) => c[0] === "undo").length, 1);
  resetSessions();

  const own = seed({ inkLocked: true });
  own.fake.clearLog();
  assert.equal(await own.session.eraseInk(["ink1"]), 0);
  await settle();
  assert.equal(own.fake.writesLog().length, 0);
  resetSessions();

  const board = seed({ locked: true });
  board.fake.clearLog();
  assert.equal(await board.session.eraseInk(["ink1"]), 0);
  assert.equal(await board.session.commitInkGroup({ strokes: [{ points: line(0, 0, 10, 10, 5) }] }), null);
  await settle();
  assert.equal(board.fake.writesLog().length, 0);
  assert.ok(board.toasts.includes(LOCKED_TOAST));
});

test("HEP-10 session: Open in Excalidraw needs roam-plexus 10 and turns the ink card into a drawing ref in place", async () => {
  const prior = globalThis.RoamPlexus;
  try {
    globalThis.RoamPlexus = { apiVersion: 9, create() {}, open() {}, whenOpen() {} };
    assert.equal(inkDrawingApi(globalThis), null);
    const added = [];
    const created = [];
    globalThis.RoamPlexus = {
      apiVersion: 10,
      isAvailable: () => true,
      async create(args) { created.push(args); return { uid: "drw1", pageUid: "p" }; },
      open() {},
      async whenOpen() { return { add(elements, opts) { added.push({ elements, opts }); } }; },
    };
    const { session, readBlock, fake } = seed();
    fake.api.data.block.create({ location: { "parent-uid": "bInk", order: "last" }, block: { uid: "drw1", string: "{{[[excalidraw]]}}" } });
    assert.equal(session.canInkToDrawing("ink1"), true);
    assert.equal(session.canInkToDrawing("card1"), false);
    const uid = await session.inkToDrawing("ink1");
    await settle();
    assert.equal(uid, "drw1");
    assert.equal(created.length, 1);
    assert.equal(created[0].elements, undefined, "created without elements, so it does not open on create");
    assert.equal(readBlock("ink1")[":block/string"], "((drw1))");
    assert.equal(readPlexus(readBlock("ink1")[":block/props"]).ink, undefined);
    assert.equal(added.length, 1);
    assert.equal(added[0].elements[0].type, "freedraw");
  } finally {
    if (prior === undefined) delete globalThis.RoamPlexus;
    else globalThis.RoamPlexus = prior;
  }
});

// ------------------------------------------------------------------ live layer
function layerFixture({ locked = false, space = false } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const root = doc.createElement("div");
  root.className = "pxd-root";
  doc.body.append(root);
  const timers = [];
  const commits = [];
  const erased = [];
  const marked = [];
  let lockedHits = 0;
  const layer = createInkLayer({
    doc,
    root,
    toWorld: (x, y) => ({ x, y }),
    toClient: (w) => ({ x: w.x, y: w.y }),
    onCommit: (g) => { commits.push(g); return Promise.resolve("new"); },
    eraseCandidates: (trail) => (trail.some((p) => p.x > 500) ? ["inkA"] : []),
    onErase: (uids) => erased.push(uids),
    markErasing: (uids) => marked.push(uids),
    isLocked: () => locked,
    onLocked: () => { lockedHits += 1; },
    spaceHeld: () => space,
    later: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return () => { t.live = false; }; },
    frame: (fn) => fn(),
  });
  const fire = (target, type, init) => target.dispatchEvent({ type, pointerId: 1, pointerType: "mouse", ...init });
  const stroke = (pts, init = {}) => {
    const down = fire(layer.el, "pointerdown", { button: 0, buttons: 1, clientX: pts[0][0], clientY: pts[0][1], ...init });
    for (const [x, y] of pts.slice(1)) fire(doc, "pointermove", { buttons: 1, clientX: x, clientY: y, ...init });
    fire(doc, "pointerup", { clientX: pts[pts.length - 1][0], clientY: pts[pts.length - 1][1], ...init });
    return down;
  };
  const runTimers = () => { for (const t of timers.splice(0)) if (t.live) t.fn(); };
  return { stub, restore, doc, root, layer, commits, erased, marked, stroke, runTimers, timers, lockedHits: () => lockedHits };
}

test("HEP-10 layer: strokes within a second are one group; idle commits it; the next stroke starts another", async (t) => {
  const f = layerFixture();
  t.after(f.restore);
  f.layer.arm(true);
  assert.equal(f.layer.el.hidden, false);
  assert.ok(f.root.classList.contains("pxd-root--inking"));
  const ev = f.stroke([[10, 10], [20, 12], [30, 14], [40, 20]], { pointerType: "pen", pressure: 0.9 });
  assert.equal(ev?.propagationStopped ?? true, true);
  f.stroke([[10, 40], [60, 40]]);
  assert.equal(f.commits.length, 0, "no write while the group is open");
  assert.equal(f.layer.pendingStrokes(), 2);
  assert.equal(f.timers.filter((x) => x.live).length, 1);
  assert.equal(f.timers.find((x) => x.live).ms, INK_GROUP_MS);
  f.runTimers();
  await settle();
  assert.equal(f.commits.length, 1);
  assert.equal(f.commits[0].strokes.length, 2);
  assert.equal(f.commits[0].strokes[0].points[1].p, 0.9, "pen pressure is kept");
  assert.equal(f.commits[0].strokes[1].points[0].p, 0.5, "a mouse draws at 0.5");
  f.stroke([[100, 100], [140, 120]]);
  f.layer.arm(false);
  await settle();
  assert.equal(f.commits.length, 2, "disarming (tool switch, Done, Escape) commits at once");
  assert.equal(f.layer.el.hidden, true);
});

test("HEP-10 layer: a colour or width change closes the group; the eraser takes live strokes and marks ink cards", async (t) => {
  const f = layerFixture();
  t.after(f.restore);
  f.layer.arm(true);
  f.stroke([[0, 0], [50, 0]]);
  f.layer.setPen({ color: "red" });
  await settle();
  assert.equal(f.commits.length, 1);
  f.stroke([[0, 100], [50, 100]]);
  f.layer.setEraser(true);
  await settle();
  assert.equal(f.commits.length, 2, "switching to the eraser writes the open group first");
  assert.equal(f.commits[1].color, "red");

  f.layer.setEraser(false);
  f.stroke([[0, 200], [80, 200]]);
  f.layer.setEraser(true);
  await settle();
  f.layer.setEraser(false);
  f.stroke([[0, 300], [80, 300]]);
  // The stylus eraser end erases without the toggle: the live stroke goes, nothing is written for it.
  f.stroke([[40, 280], [40, 320]], { pointerType: "pen", buttons: 32, button: 5 });
  assert.equal(f.layer.pendingStrokes(), 0);
  f.runTimers();
  await settle();
  assert.equal(f.commits.length, 3);
  // Over a stored ink card: marked while dragging, erased on release.
  f.layer.setEraser(true);
  f.stroke([[400, 0], [600, 0]]);
  assert.deepEqual(f.erased, [["inkA"]]);
  assert.deepEqual(f.marked[f.marked.length - 1], []);
  assert.ok(f.marked.some((m) => m.includes("inkA")));
});

test("HEP-10 layer: a locked board draws nothing; Space and the middle button pass through to pan", async (t) => {
  const locked = layerFixture({ locked: true });
  t.after(locked.restore);
  locked.layer.arm(true);
  locked.stroke([[0, 0], [50, 50]]);
  locked.runTimers();
  await settle();
  assert.equal(locked.commits.length, 0);
  assert.equal(locked.lockedHits(), 1);
  locked.restore();

  const space = layerFixture({ space: true });
  t.after(space.restore);
  space.layer.arm(true);
  const seen = [];
  space.root.addEventListener("pointerdown", (e) => seen.push(e.type));
  space.stroke([[0, 0], [50, 50]]);
  assert.deepEqual(seen, ["pointerdown"], "the board gets the press");
  assert.equal(space.layer.pendingStrokes(), 0);
  space.restore();

  const mid = layerFixture();
  t.after(mid.restore);
  mid.layer.arm(true);
  const midSeen = [];
  mid.root.addEventListener("pointerdown", (e) => midSeen.push(e.button));
  mid.layer.el.dispatchEvent({ type: "pointerdown", button: 1, pointerId: 2, clientX: 0, clientY: 0 });
  assert.deepEqual(midSeen, [1]);
  mid.layer.dispose();
  assert.equal(mid.root.querySelector(".pxd-ink-layer"), null);
});

// ------------------------------------------------------------------ dock, tips, shortcut, menu
test("HEP-10 dock: Pen sits after Connect with its tip and options; no native titles", (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  t.after(restore);
  const doc = stub.document;
  const root = doc.createElement("div");
  root.className = "pxd-root";
  doc.body.append(root);
  const calls = [];
  const on = new Proxy({}, { get: (_, k) => (...args) => calls.push([k, ...args]) });
  const timers = { later: () => () => {}, frame: (fn) => { fn(); return 0; }, cancelFrame: () => {} };
  const chrome = createChrome({ doc, root, version: "3.61.0", settings: { get: () => undefined }, timers, on });
  const pen = [...root.querySelectorAll(".pxd-dock__btn")].find((b) => b.getAttribute("data-tool") === "pen");
  assert.ok(pen);
  assert.equal(pen.getAttribute("data-tip"), "tool.pen");
  assert.equal(pen.title || "", "");
  chrome.toolbar.setTool("pen", false);
  const opts = root.querySelector(".pxd-dock__pen");
  assert.notEqual(opts.style.display, "none");
  for (const b of opts.querySelectorAll("button")) {
    assert.ok(tipEntry(b.getAttribute("data-tip")), b.className);
    assert.equal(b.title || "", "");
  }
  opts.querySelector(".pxd-dock__pen-eraser").dispatchEvent({ type: "click" });
  const thick = () => [...opts.querySelectorAll(".pxd-dock__pen-width")].find((b) => b.getAttribute("data-width") === "8");
  thick().dispatchEvent({ type: "click" });
  opts.querySelector(".pxd-dock__pen-done").dispatchEvent({ type: "click" });
  assert.deepEqual(calls.filter((c) => /^(togglePenEraser|setPenWidth|penDone)$/.test(c[0])), [["togglePenEraser"], ["setPenWidth", 8], ["penDone"]]);
  chrome.toolbar.setPenState({ eraser: true, width: 8 });
  assert.ok(opts.querySelector(".pxd-dock__pen-eraser").classList.contains("pxd-dock__chosen"));
  assert.ok(thick().classList.contains("pxd-dock__chosen"));
  chrome.toolbar.setTool("select", false);
  assert.equal(opts.style.display, "none");
  chrome.dispose?.();
});

test("HEP-10 shortcut, tips, tool list and menu row", () => {
  assert.ok(TOOLS.includes("pen"));
  const row = findShortcut({ key: "d" });
  assert.equal(row?.tool, "pen");
  assert.equal(findShortcut({ key: "d", meta: true })?.action, "duplicate");
  assert.equal(TIP_TEXT["tool.pen"].key, "D");
  assert.ok(TIP_TEXT["tool.pen:locked"]);
  for (const id of ["dock.pen.thin", "dock.pen.medium", "dock.pen.thick", "dock.pen.eraser", "dock.pen.done"]) assert.ok(TIP_TEXT[id]?.desc?.length > 12, id);
  const ids = (menu) => menu.map((r) => r.id);
  assert.ok(!ids(buildMenu("card", {})).includes("ink-to-drawing"));
  assert.ok(ids(buildMenu("card", { canInkDrawing: true })).includes("ink-to-drawing"));
  assert.ok(!ids(buildMenu("text", {})).includes("ink-to-drawing"));
  assert.ok(ids(buildMenu("text", { canInkDrawing: true })).includes("ink-to-drawing"));

  // CSS fallback hides ink layer under Table/Kanban/Gallery/Outline views.
  const inkCss = readFileSync(new URL("../src/css/ink.css", import.meta.url), "utf8");
  for (const mode of ["table", "kanban", "gallery", "outline"]) {
    assert.match(inkCss, new RegExp(`\\.pxd-root\\.pxd-root--${mode} \\.pxd-ink-layer`), `ink hidden in ${mode}`);
  }
});
