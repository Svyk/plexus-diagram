import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { createEdgeLayer, LABEL_EDIT_MAX_PX, LABEL_EDIT_MIN_PX, LABEL_HIDE_ZOOM, labelEditChoice, labelEditScale } from "../src/view/edges.js";
import { isTextEntryTarget } from "../src/view/cards.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const plx = (o) => ({ plexus: o });
const raw = (uid, string, props, kids = [], order = 0) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": props, ":block/children": kids });

function boardWith(edgeString, edgeProps = {}) {
  return buildBoard(raw("b1", "{{[[diagram]]:Outer}}", plx({ v: 2 }), [
    raw("c1", "[[A]]", plx({ x: 0, y: 0, w: 200, h: 100 }), [], 0),
    raw("c2", "[[B]]", plx({ x: 500, y: 0, w: 200, h: 100 }), [], 1),
    raw("ec", "Connections", plx({ type: "edges" }), [raw("e12", edgeString, plx({ type: "edge", from: "c1", to: "c2", ...edgeProps }))], 2),
  ]));
}

function mount(edgeString, { zoom = 1, edgeProps } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  const labels = doc.createElement("div");
  doc.body.append(svg, labels);
  const commits = [];
  const layer = createEdgeLayer({ doc, svg, labelsLayer: labels, overlaySvg: svg, onLabelCommit: (uid, next) => commits.push(["default", uid, next]) });
  const board = boardWith(edgeString, edgeProps);
  layer.render({ board, rects: worldRects(board), zoom });
  const label = layer.labelEl("e12");
  return { stub, restore, doc, layer, board, label, commits };
}

const key = (stub, target, k, extra = {}) => stub.dispatch(target, "keydown", { key: k, ...extra });

test("E4: the dispatch choice: inline at readable zoom, the popover for why-prompt, hidden labels or no edge", () => {
  assert.equal(labelEditChoice({ zoom: 1 }), "inline");
  assert.equal(labelEditChoice({ zoom: 3 }), "inline");
  assert.equal(labelEditChoice({ zoom: LABEL_HIDE_ZOOM }), "inline");
  assert.equal(labelEditChoice({ zoom: LABEL_HIDE_ZOOM - 0.01 }), "popover");
  assert.equal(labelEditChoice({ zoom: 1, whyPrompt: true }), "popover");
  assert.equal(labelEditChoice({ zoom: 1, hasEdge: false }), "popover");
});

test("E4: the editor's screen text stays between 12 and 20 px at any zoom", () => {
  for (const zoom of [0.3, 0.5, 1, 1.5, 3, 4]) {
    const { k } = labelEditScale(zoom);
    const screen = 11 * k * zoom;
    assert.ok(screen >= LABEL_EDIT_MIN_PX - 1e-9 && screen <= LABEL_EDIT_MAX_PX + 1e-9, `${zoom}: ${screen}`);
  }
  assert.equal(labelEditScale(4).inv, 0.25);
});

test("E4: Enter commits through the given save, keys never reach Roam, and the stored label is what is edited", (t) => {
  const f = mount("((c1)) → [[Rel]] here → ((c2))");
  t.after(f.restore);
  let roamKeys = 0;
  // Roam listens on the document in the capture phase too: only a window capture handler runs before it.
  f.doc.addEventListener("keydown", () => { roamKeys += 1; }, true);
  f.doc.addEventListener("keyup", () => { roamKeys += 1; }, true);
  const saved = [];
  const edge = f.board.edges.get("e12");
  assert.ok(f.layer.editLabel("e12", { text: edge.label, onCommit: (next) => saved.push(next) }));
  assert.equal(f.label.textContent, edge.label, "the raw label, markup and all");
  assert.ok(f.label.classList.contains("pxd-label--editing"));
  assert.equal(isTextEntryTarget(f.label), true, "board keys stay off while typing");
  assert.equal(f.doc.activeElement, f.label);
  for (const k of ["F2", "Tab", "ArrowLeft", "a", "Backspace"]) {
    const ev = key(f.stub, f.label, k);
    assert.equal(ev.propagationStopped, true, k);
  }
  assert.equal(f.stub.dispatch(f.label, "keyup", { key: "a" }).propagationStopped, true);
  assert.equal(roamKeys, 0);
  f.label.textContent = "  causes   more ";
  const enter = key(f.stub, f.label, "Enter");
  assert.equal(enter.defaultPrevented, true);
  assert.deepEqual(saved, ["causes more"]);
  assert.deepEqual(f.commits, [], "the default commit is not used");
  assert.equal(f.label.classList.contains("pxd-label--editing"), false);
  assert.equal(f.label.getAttribute("contenteditable"), null);
  assert.equal(roamKeys, 0);
  // After the edit, keys go back to the page.
  key(f.stub, f.label, "a");
  assert.equal(roamKeys, 1);
});

test("E4: Escape restores the shown label and saves nothing; blur commits; an unchanged label saves nothing", (t) => {
  const f = mount("((c1)) → links → ((c2))");
  t.after(f.restore);
  const shown = f.label.textContent;
  const saved = [];
  f.layer.editLabel("e12", { text: "links", onCommit: (next) => saved.push(next) });
  f.label.textContent = "changed";
  key(f.stub, f.label, "Escape");
  assert.equal(f.label.textContent, shown);
  assert.deepEqual(saved, []);
  f.layer.editLabel("e12", { text: "links", onCommit: (next) => saved.push(next) });
  f.stub.dispatch(f.label, "blur");
  assert.deepEqual(saved, [], "unchanged");
  f.layer.editLabel("e12", { text: "links", onCommit: (next) => saved.push(next) });
  f.label.textContent = "leads to";
  f.stub.dispatch(f.label, "blur");
  assert.deepEqual(saved, ["leads to"]);
  assert.ok(f.label.classList.contains("pxd-label--settle"), "the pill settles back with a short ease");
});

test("E4: an arrow with no label shows an empty pill with a placeholder; Shift+Enter and IME Enter do not commit", (t) => {
  const f = mount("((c1)) → ((c2))");
  t.after(f.restore);
  assert.ok(f.label.classList.contains("pxd-label--empty"));
  const saved = [];
  f.layer.editLabel("e12", { text: "", onCommit: (next) => saved.push(next) });
  assert.equal(f.label.classList.contains("pxd-label--empty"), false);
  assert.equal(f.label.getAttribute("data-placeholder"), "Label");
  assert.equal(f.label.textContent, "");
  key(f.stub, f.label, "Enter", { isComposing: true });
  key(f.stub, f.label, "Enter", { shiftKey: true });
  assert.ok(f.label.classList.contains("pxd-label--editing"));
  assert.deepEqual(saved, []);
  key(f.stub, f.label, "Escape");
  assert.ok(f.label.classList.contains("pxd-label--empty"), "an empty label hides again");
});

test("E4: the pill is counter-scaled at the zoom, a re-render keeps it editing, and dispose ends the edit", (t) => {
  const f = mount("((c1)) → x → ((c2))", { zoom: 3 });
  t.after(f.restore);
  f.layer.editLabel("e12", { text: "x" });
  const k = Number(f.label.style["--pxd-edit-k"]);
  assert.ok(Math.abs(11 * k * 3 - LABEL_EDIT_MAX_PX) < 0.05, String(k));
  assert.ok(f.label.style["--pxd-edit-line"], "the border takes the arrow's colour");
  f.layer.render({ board: f.board, rects: worldRects(f.board), zoom: 3 });
  assert.ok(f.label.classList.contains("pxd-label--editing"), "a render mid-edit keeps the editor");
  f.label.textContent = "typed";
  f.layer.render({ board: f.board, rects: worldRects(f.board), zoom: 3 });
  assert.equal(f.label.textContent, "typed", "and does not overwrite the typing");
  const before = f.stub.listenerCount();
  f.layer.dispose?.();
  assert.ok(f.stub.listenerCount() < before);
});

test("E4: the pill CSS uses theme tokens, the arrow colour, and respects reduced motion", () => {
  const css = readFileSync(new URL("../src/css/label-edit.css", import.meta.url), "utf8");
  assert.match(css, /var\(--pxd-edit-line/);
  assert.match(css, /background: var\(--pxd-surface\)/);
  assert.match(css, /prefers-reduced-motion: reduce[\s\S]*animation: none/);
  assert.doesNotMatch(css, /#[0-9a-f]{3,6}\b/i);
});

test("Fix BC must-fix 5: an arrow removed while its label is edited ends the edit and frees its window listeners", (t) => {
  const f = mount("((c1)) → x → ((c2))");
  t.after(f.restore);
  const before = f.stub.listenerCount();
  assert.equal(f.layer.editLabel("e12", { text: "x" }), true);
  assert.ok(f.stub.listenerCount() > before);
  f.label.textContent = "half typed";
  const gone = buildBoard(raw("b1", "{{[[diagram]]:Outer}}", plx({ v: 2 }), [
    raw("c1", "[[A]]", plx({ x: 0, y: 0, w: 200, h: 100 }), [], 0),
    raw("c2", "[[B]]", plx({ x: 500, y: 0, w: 200, h: 100 }), [], 1),
  ]));
  f.layer.render({ board: gone, rects: worldRects(gone), zoom: 1 });
  assert.equal(f.layer.isEditingLabel(), false, "the edit ended with the arrow");
  assert.equal(f.stub.listenerCount(), before, "no window listener left behind");
  assert.deepEqual(f.commits, [], "a vanished arrow saves nothing");
  // The arrow comes back (Redo): its label can be edited again.
  f.layer.render({ board: f.board, rects: worldRects(f.board), zoom: 1 });
  assert.equal(f.layer.editLabel("e12", { text: "x" }), true);
});

test("Fix BC E4 note: zooming below the label zoom commits an open edit; dispose cancels a pending settle", (t) => {
  const f = mount("((c1)) → x → ((c2))");
  t.after(f.restore);
  const saved = [];
  f.layer.editLabel("e12", { text: "x", onCommit: (next) => saved.push(next) });
  f.label.textContent = "kept";
  f.layer.render({ board: f.board, rects: worldRects(f.board), zoom: LABEL_HIDE_ZOOM / 2 });
  assert.equal(f.layer.isEditingLabel(), false, "no edit left open in the hidden layer");
  assert.deepEqual(saved, ["kept"], "what was typed is saved, as a blur would");
  assert.ok(f.label.classList.contains("pxd-label--settle"), "the settle ease is pending");
  const timersBefore = f.stub.timers.size;
  assert.ok(timersBefore > 0);
  f.layer.dispose();
  assert.equal(f.stub.timers.size, timersBefore - 1, "dispose cancels the settle timer");
});

// Fix R3 (live L1): the pill's screen text = 11 px x --pxd-edit-k x the camera zoom, between 12 and 20 at any zoom, even
// when the last edge pass ran at another zoom (the layer's own zoom can lag the camera).
const screenPx = (label, zoom) => 11 * Number(label.style["--pxd-edit-k"]) * zoom;
for (const zoom of [0.35, 1, 3]) {
  test(`Fix R3 live: the pill opened at zoom ${zoom} after an edge pass at another zoom keeps 12-20 px on screen`, (t) => {
    const f = mount("((c1)) → x → ((c2))", { zoom: 0.694 });
    t.after(f.restore);
    assert.equal(f.layer.editLabel("e12", { text: "x", zoom }), true);
    const px = screenPx(f.label, zoom);
    assert.ok(px >= LABEL_EDIT_MIN_PX - 0.05 && px <= LABEL_EDIT_MAX_PX + 0.05, `${px} px on screen at ${zoom}`);
  });
}

test("Fix R3 live: a camera zoom while the pill is open re-scales it, and one below the label zoom commits it", (t) => {
  const f = mount("((c1)) → x → ((c2))", { zoom: 1 });
  t.after(f.restore);
  const saved = [];
  f.layer.editLabel("e12", { text: "x", zoom: 1, onCommit: (next) => saved.push(next) });
  for (const zoom of [3, 0.35, 2.99]) {
    f.layer.labelZoom(zoom);
    const px = screenPx(f.label, zoom);
    assert.ok(px >= LABEL_EDIT_MIN_PX - 0.05 && px <= LABEL_EDIT_MAX_PX + 0.05, `${px} px on screen at ${zoom}`);
  }
  f.label.textContent = "often";
  f.layer.labelZoom(0.24);
  assert.equal(f.layer.isEditingLabel(), false, "the wheel zoom to 24% ends the edit");
  assert.deepEqual(saved, ["often"], "and saves what was typed");
});

test("Fix R3 live: the board view passes its camera zoom to the pill on open and on every viewport change", () => {
  const src = readFileSync(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  const setViewport = src.slice(src.indexOf("const setViewport = (next) => {"), src.indexOf("const animateViewport"));
  assert.match(setViewport, /edgesR\.isEditingLabel\?\.\(\)\) edgesR\.labelZoom\?\.\(vp\.zoom\)/);
  assert.match(src, /edgesR\.editLabel\(uid, \{\s*zoom: vp\.zoom,/);
});
