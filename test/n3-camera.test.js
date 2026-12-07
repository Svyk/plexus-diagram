import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { fitDensest, fitViewport, selectionZoomAnchor, worldToScreen } from "../src/model/geometry.js";
import { createChrome } from "../src/view/chrome.js";
import { createInteractions } from "../src/view/interactions.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const SIZE = { width: 800, height: 600 };

test("N3: the zoom anchor is the selection's centre when it is in view, else none", () => {
  const vp = { x: 0, y: 0, zoom: 1 };
  assert.deepEqual(selectionZoomAnchor(vp, SIZE, { x: 100, y: 100, w: 200, h: 100 }), { x: 200, y: 150 });
  assert.equal(selectionZoomAnchor(vp, SIZE, { x: 2000, y: 100, w: 200, h: 100 }), null, "off screen");
  assert.equal(selectionZoomAnchor(vp, SIZE, null), null);
  assert.equal(selectionZoomAnchor({ x: 0, y: 0, zoom: 0 }, SIZE, { x: 0, y: 0, w: 1, h: 1 }), null);
  assert.deepEqual(selectionZoomAnchor({ x: -100, y: 50, zoom: 2 }, SIZE, { x: 100, y: 0, w: 100, h: 100 }), { x: 200, y: 150 });
});

function pulled() {
  const item = (uid, x, y) => ({ ":block/uid": uid, ":block/string": uid, ":block/order": 0, ":block/props": { ":plexus": { ":x": x, ":y": y, ":w": 200, ":h": 100 } }, ":block/children": [] });
  return {
    ":block/uid": "board0001",
    ":block/string": "{{[[diagram]]:Test}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [item("cardAAAA1", 0, 0), item("cardBBBB2", 400, 300)],
  };
}

function harness(vp0) {
  const board = buildBoard(pulled());
  const rects = worldRects(board);
  let vp = vp0;
  const actions = {
    board: () => board,
    rects: () => rects,
    viewport: () => vp,
    size: () => SIZE,
    setViewport: (v) => { vp = v; },
    animateViewport: (v) => { vp = v; },
  };
  const ctl = createInteractions({ actions, settings: { get: () => undefined } });
  return { ctl, rects, get vp() { return vp; } };
}

test("N3: Cmd+/- with a selected card keeps it under the same screen point; without one the view centre", () => {
  const h = harness({ x: 0, y: 0, zoom: 1 });
  h.ctl.select(["cardBBBB2"]);
  const r = h.rects.get("cardBBBB2");
  const mid = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  const before = worldToScreen(h.vp, mid);
  h.ctl.handle({ type: "keydown", key: "=", meta: true });
  assert.ok(h.vp.zoom > 1);
  const after = worldToScreen(h.vp, mid);
  assert.ok(Math.abs(after.x - before.x) < 1e-6 && Math.abs(after.y - before.y) < 1e-6, "selection stays put");
  h.ctl.handle({ type: "keydown", key: "-", meta: true });
  h.ctl.handle({ type: "keydown", key: "0", shift: true });
  const back = worldToScreen(h.vp, mid);
  assert.ok(Math.abs(back.x - before.x) < 1e-6);

  // Off screen selection: zoom about the view centre, as before.
  const far = harness({ x: -5000, y: 0, zoom: 1 });
  far.ctl.select(["cardAAAA1"]);
  const centreWorld = { x: (400 + 5000) / 1, y: 300 };
  far.ctl.handle({ type: "keydown", key: "=", meta: true });
  const c = worldToScreen(far.vp, centreWorld);
  assert.ok(Math.abs(c.x - 400) < 1e-6 && Math.abs(c.y - 300) < 1e-6);

  const none = harness({ x: 0, y: 0, zoom: 1 });
  none.ctl.handle({ type: "keydown", key: "=", meta: true });
  const nc = worldToScreen(none.vp, { x: 400, y: 300 });
  assert.ok(Math.abs(nc.x - 400) < 1e-6 && Math.abs(nc.y - 300) < 1e-6);
});

test("N3: fitDensest is the plain fit when everything fits", () => {
  const rects = [{ x: 0, y: 0, w: 200, h: 100 }, { x: 1000, y: 800, w: 200, h: 100 }];
  const out = fitDensest(rects, SIZE);
  assert.equal(out.partial, false);
  assert.deepEqual(out.viewport, fitViewport({ x: 0, y: 0, w: 1200, h: 900 }, SIZE));
  assert.equal(fitDensest([], SIZE).partial, false);
});

test("N3: on a board wider than 10x the view at minimum zoom, fit lands on the densest group", () => {
  const rects = [];
  // A dense cluster far right, a sparse scatter far left, and nothing in the middle.
  for (let i = 0; i < 30; i += 1) rects.push({ x: 90000 + (i % 6) * 260, y: 1000 + Math.floor(i / 6) * 160, w: 200, h: 100 });
  for (let i = 0; i < 4; i += 1) rects.push({ x: i * 9000, y: i * 3000, w: 200, h: 100 });
  const plain = fitViewport({ x: 0, y: 0, w: 91600, h: 10000 }, SIZE);
  assert.equal(plain.zoom, 0.1, "the plain fit clamps");
  const out = fitDensest(rects, SIZE);
  assert.equal(out.partial, true);
  assert.ok(out.bounds.x >= 89000 && out.bounds.w < 4000, JSON.stringify(out.bounds));
  // The fitted view's centre is on the cluster, not on the empty middle.
  const cx = (SIZE.width / 2 - out.viewport.x) / out.viewport.zoom;
  assert.ok(cx > 89000 && cx < 92000, String(cx));
  assert.ok(out.viewport.zoom >= 0.1);
  // A tie goes to the window nearest the preferred point.
  const two = [{ x: 0, y: 0, w: 100, h: 100 }, { x: 100000, y: 0, w: 100, h: 100 }];
  assert.ok(fitDensest(two, SIZE, { prefer: { x: 100000, y: 0 } }).bounds.x > 90000);
  assert.ok(fitDensest(two, SIZE, { prefer: { x: 0, y: 0 } }).bounds.x < 1000);
});

test("N3: the busiest area note is built on first use, shows, hides, and its Fit all calls fitEverything", (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  t.after(restore);
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const calls = [];
  const chrome = createChrome({ doc: stub.document, root, version: "1.2.0", settings: {}, timers: { later: () => () => {}, frame: () => () => {} }, on: { fitEverything: () => calls.push("all") } });
  assert.equal(root.querySelector(".pxd-busyarea"), null, "nothing at mount");
  chrome.busyArea.setVisible(false);
  assert.equal(root.querySelector(".pxd-busyarea"), null);
  chrome.busyArea.setVisible(true);
  const note = root.querySelector(".pxd-busyarea");
  assert.ok(note.classList.contains("pxd-busyarea--on"));
  assert.equal(chrome.busyArea.isVisible(), true);
  assert.equal(note.querySelector(".pxd-busyarea__text").textContent, "Showing the busiest area");
  const down = stub.dispatch(note, "pointerdown");
  assert.equal(down.propagationStopped, true, "a press on the note does not pan the board");
  note.querySelector(".pxd-busyarea__all").click();
  assert.deepEqual(calls, ["all"]);
  chrome.busyArea.setVisible(false);
  assert.equal(chrome.busyArea.isVisible(), false);
  chrome.dispose?.();
});

test("N3: the note's CSS fades, respects reduced motion, and uses theme tokens only", () => {
  const css = readFileSync(new URL("../src/css/busy-area.css", import.meta.url), "utf8");
  assert.match(css, /transition: opacity 160ms/);
  assert.match(css, /prefers-reduced-motion: reduce[\s\S]*transition: none/);
  assert.doesNotMatch(css, /#[0-9a-f]{3,6}\b/i, "no literal colours");
  assert.doesNotMatch(css, /pxd-atlas/);
});

test("Fix BC should-fix 6: a board whose every item sits in the busiest window is a plain fit, not a partial one", () => {
  // One section far wider than the view at minimum zoom, with its cards near its middle: all centres in one window.
  const rects = [{ x: 0, y: 0, w: 60000, h: 400 }, { x: 29000, y: 100, w: 200, h: 100 }, { x: 30500, y: 150, w: 200, h: 100 }];
  const out = fitDensest(rects, SIZE);
  assert.equal(out.partial, false, "no Fit all chip for the same bounds");
  assert.deepEqual(out.bounds, { x: 0, y: 0, w: 60000, h: 400 });
  assert.deepEqual(out.viewport, fitViewport(out.bounds, SIZE));
});

test("Fix BC should-fix 5: chrome.dispose removes the busiest-area chip", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const root = stub.document.createElement("div");
    stub.document.body.append(root);
    const chrome = createChrome({ doc: stub.document, root, version: "1.2.0", settings: {}, timers: { later: () => () => {}, frame: () => () => {} }, on: {} });
    chrome.busyArea.setVisible(true);
    assert.ok(root.querySelector(".pxd-busyarea"));
    chrome.dispose();
    assert.equal(root.querySelector(".pxd-busyarea"), null);
  } finally { restore(); }
});

test("Fix BC should-fix 9: Fit all on a too-big board shows the busiest-area note; the next camera move takes it down", async () => {
  const { mount, show } = await import("./fixtures/ux4-b.js");
  const cards = [];
  for (let i = 0; i < 12; i += 1) cards.push({ uid: `dense${String(i).padStart(4, "0")}`, string: `Dense ${i}`, plexus: { ":x": 90000 + (i % 4) * 300, ":y": Math.floor(i / 4) * 200 } });
  for (let i = 0; i < 3; i += 1) cards.push({ uid: `lone${String(i).padStart(5, "0")}`, string: `Lone ${i}`, plexus: { ":x": i * 9000, ":y": i * 3000 } });
  const f = mount({ cards });
  try {
    f.view.root._rect = { left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0 };
    await show(f);
    const note = () => f.view.root.querySelector(".pxd-busyarea");
    f.view.root.querySelector(".pxd-toolbar__fit").click();
    assert.ok(note()?.classList.contains("pxd-busyarea--on"), "the partial fit says so");
    f.view.root.querySelector(".pxd-toolbar__zoom-in").click();
    assert.equal(note().classList.contains("pxd-busyarea--on"), false, "the next move takes it down");
    f.view.root.querySelector(".pxd-toolbar__fit").click();
    assert.ok(note().classList.contains("pxd-busyarea--on"), "a second Fit all shows it again");
    note().querySelector(".pxd-busyarea__all").click();
    assert.equal(note().classList.contains("pxd-busyarea--on"), false, "Fit all in the note fits everything and hides it");
  } finally {
    f.view.dispose();
    f.restore();
  }
});
