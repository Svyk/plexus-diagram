// R6 N1-b: `+ N more` on a board tile opens a list of every nested board; chips open their own board, the tile body
// the tile's board; the zone under the pointer is the one that lights and presses; a zone that is not drawn at this
// zoom is the tile's.
import test from "node:test";
import assert from "node:assert/strict";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createAtlasView } from "../src/view/atlas-view.js";
import { MORE_CHIP } from "../src/view/atlas-draw.js";
import { nestedTree } from "../src/model/atlas-layout.js";

const MINI = { count: 1, aspect: 5 / 3, empty: false, bounds: { x: 0, y: 0, w: 100, h: 60 }, rects: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.2, type: "card", kind: "block", color: null, title: "A card" }], edges: [] };

function entry(uid, extra = {}) {
  return { uid, title: `Board ${uid}`, kind: "plexus", pageUid: "pg", pageTitle: "Garden", orderPath: [0], mini: MINI, miniState: "full", cards: 3, boards: 0, parent: null, ...extra };
}

// One root board with `n` direct children; the second child holds two grandchildren.
function family(n) {
  const list = [entry("root")];
  for (let i = 0; i < n; i += 1) list.push(entry(`kid${i}`, { parent: "root", orderPath: [0, i], cards: i + 1 }));
  list.push(entry("grand0", { parent: "kid1", orderPath: [0, 1, 0] }));
  list.push(entry("grand1", { parent: "kid1", orderPath: [0, 1, 1] }));
  return list;
}

function setup(list) {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  const doc = stub.document;
  const mount = doc.createElement("div");
  doc.body.append(mount);
  const index = { entries: () => list, get: (uid) => list.find((e) => e.uid === uid) || null, version: () => 1, subscribe: () => () => {}, refresh: () => Promise.resolve(), ensureMinis() {} };
  const log = [];
  const cb = (name) => (...args) => log.push([name, ...args]);
  const view = createAtlasView({
    doc, win: stub.window, mount,
    insets: () => ({ top: 40, right: 0, bottom: 0, left: 0 }),
    watchInsets: () => () => {},
    index,
    getRecent: () => [],
    flags: { atlasMotion: false },
    onOpen: cb("open"), onOpenSidebar: cb("sidebar"), onGoTo: cb("goto"), onOpenPage: cb("page"), onNew: cb("new"),
    onConvert: cb("convert"), onCopyRef: cb("copyref"), onClose: cb("close"),
  });
  const root = mount.querySelector(".pxd-atlas");
  const canvas = root.querySelector(".pxd-atlas__canvas");
  const fire = (target, type, init = {}) => stub.dispatch(target, type, { button: 0, ...init });
  const at = (r, fx = 0.5, fy = 0.5) => ({ clientX: r.left + r.x + r.w * fx, clientY: r.top + r.y + r.h * fy });
  const click = (r, fx, fy) => { fire(canvas, "pointerdown", at(r, fx, fy)); fire(canvas, "pointerup", at(r, fx, fy)); };
  const key = (k, target = doc.body, init = {}) => stub.dispatch(target, "keydown", { key: k, ...init });
  const zoomTo = (z) => {
    const cur = view.stats().camera.zoom;
    fire(canvas, "wheel", { ctrlKey: true, deltaY: -100 * Math.log(z / cur), clientX: 700, clientY: 450 });
    stub.flushFrames();
  };
  const opened = () => log.filter((l) => l[0] === "open").map((l) => l[1]);
  return { stub, restore, doc, root, canvas, view, log, fire, at, click, key, zoomTo, opened };
}

test("nestedTree lists every nested board in tree order with its depth", () => {
  assert.deepEqual(nestedTree(family(3), "root"), [
    { uid: "kid0", depth: 1 }, { uid: "kid1", depth: 1 }, { uid: "grand0", depth: 2 }, { uid: "grand1", depth: 2 }, { uid: "kid2", depth: 1 },
  ]);
  assert.deepEqual(nestedTree(family(3), "nope"), []);
});

test("`+ N more` opens a list of every nested board anchored to the tile, not the tile's board; a row opens its board", () => {
  const t = setup(family(10));
  try {
    t.view.show({ level: "Garden" });
    t.zoomTo(1);
    const more = t.view.nestChipScreenRect("root", "more");
    assert.ok(more, "the tile shows a `+ N more` chip");
    t.click(more);
    assert.deepEqual(t.opened(), [], "the press does not open the parent board");
    const pop = t.root.querySelector(".pxd-atlas__nest");
    assert.ok(pop, "a list opens");
    const rows = [...pop.querySelectorAll(".pxd-atlas__nest-row")];
    assert.deepEqual(rows.map((r) => r.dataset.uid), ["kid0", "kid1", "grand0", "grand1", ...Array.from({ length: 8 }, (_, i) => `kid${i + 2}`)]);
    assert.equal(rows[2].dataset.depth, "2", "grandchildren are indented under their board");
    assert.ok(rows[0].querySelector(".pxd-atlas__nest-dot"), "a colour dot");
    assert.match(rows[0].textContent, /Board kid0/);
    assert.match(rows[0].querySelector(".pxd-atlas__nest-count").textContent, /1/, "its card count");
    assert.equal(pop.querySelector(".pxd-atlas__nest-filter"), null, "12 or fewer: no filter");
    t.key("ArrowDown");
    t.key("Enter");
    assert.deepEqual(t.opened(), ["kid1"], "arrow keys move, Enter opens through the open call");
    assert.equal(t.root.querySelector(".pxd-atlas__nest"), null, "the list closes");
    t.click(more);
    t.stub.dispatch([...t.root.querySelectorAll(".pxd-atlas__nest-row")].find((r) => r.dataset.uid === "grand1"), "click", {});
    assert.deepEqual(t.opened(), ["kid1", "grand1"], "a row click opens that board");
    t.click(more);
    t.key("Escape");
    assert.equal(t.root.querySelector(".pxd-atlas__nest"), null, "Esc closes");
    assert.equal(t.view.isOpen(), true, "and only the list");
    t.click(more);
    t.fire(t.canvas, "pointerdown", { clientX: 5, clientY: 880 });
    t.fire(t.canvas, "pointerup", { clientX: 5, clientY: 880 });
    assert.equal(t.root.querySelector(".pxd-atlas__nest"), null, "a click outside closes");
  } finally { t.restore(); }
});

test("more than 12 nested boards: a filter field narrows the list and keys still move and open", () => {
  const t = setup(family(14));
  try {
    t.view.show({ level: "Garden" });
    t.zoomTo(1);
    t.click(t.view.nestChipScreenRect("root", "more"));
    const pop = t.root.querySelector(".pxd-atlas__nest");
    const filter = pop.querySelector(".pxd-atlas__nest-filter");
    assert.ok(filter, "a filter field");
    filter.value = "kid13";
    t.stub.dispatch(filter, "input", {});
    const shown = [...pop.querySelectorAll(".pxd-atlas__nest-row")].filter((r) => r.style.display !== "none");
    assert.deepEqual(shown.map((r) => r.dataset.uid), ["kid13"]);
    t.key("Enter", filter);
    assert.deepEqual(t.opened(), ["kid13"]);
  } finally { t.restore(); }
});

test("a chip opens its own board, the tile body the tile's board, at three zooms; a chip zone that is not drawn is the tile's", () => {
  for (const [zoom, chipsDrawn] of [[1, true], [0.55, true], [0.3, false]]) {
    const t = setup(family(10));
    try {
      t.view.show({ level: "Garden" });
      t.zoomTo(zoom);
      const chip = t.view.nestChipScreenRect("root", "kid0");
      t.click(chip);
      assert.deepEqual(t.opened(), [chipsDrawn ? "kid0" : "root"], `zoom ${zoom}: the chip zone`);
      if (!chipsDrawn) {
        assert.equal(t.view.stats().hoverChipUid, null, `zoom ${zoom}: no chip lights where none is drawn`);
        continue;
      }
      t.click(t.view.nodeScreenRect("tile:root"), 0.5, 0.08);
      assert.deepEqual(t.opened(), ["kid0", "root"], `zoom ${zoom}: the tile body`);
      if (chipsDrawn) {
        t.click(t.view.nestChipScreenRect("root", "more"));
        assert.ok(t.root.querySelector(".pxd-atlas__nest"), `zoom ${zoom}: the more chip opens the list`);
        assert.equal(t.opened().length, 2);
      }
    } finally { t.restore(); }
  }
});

test("the zone under the pointer lights (chip, more chip, whole tile) with a pointer, and the pressed part shows at once", () => {
  const t = setup(family(10));
  try {
    t.view.show({ level: "Garden" });
    t.zoomTo(1);
    const more = t.view.nestChipScreenRect("root", "more");
    t.fire(t.canvas, "pointermove", t.at(more));
    assert.equal(t.view.stats().hoverChipUid, MORE_CHIP, "the more chip is a hover zone of its own");
    assert.equal(t.canvas.style.cursor, "pointer");
    const chip = t.view.nestChipScreenRect("root", "kid0");
    t.fire(t.canvas, "pointermove", t.at(chip));
    assert.equal(t.view.stats().hoverChipUid, "kid0");
    t.fire(t.canvas, "pointerdown", t.at(chip));
    assert.deepEqual(t.view.stats().pressed, { id: "tile:root", chip: "kid0" }, "the pressed chip");
    assert.ok(t.stub.frames.length > 0, "a frame is asked for at once");
    t.fire(t.canvas, "pointerup", t.at(chip));
    assert.equal(t.view.stats().pressed, null, "released");
    t.fire(t.canvas, "pointerdown", t.at(t.view.nodeScreenRect("tile:root"), 0.5, 0.08));
    assert.deepEqual(t.view.stats().pressed, { id: "tile:root", chip: null }, "the whole tile");
    t.fire(t.canvas, "pointermove", { clientX: 900, clientY: 700 });
    assert.equal(t.view.stats().pressed, null, "a drag or pan drops the press");
  } finally { t.restore(); }
});

test("Q1-R 12: in the `+ N more` filter an Enter or arrow that confirms an IME composition stays with the IME", () => {
  const t = setup(family(14));
  try {
    t.view.show({ level: "Garden" });
    t.zoomTo(1);
    t.click(t.view.nestChipScreenRect("root", "more"));
    const filter = t.root.querySelector(".pxd-atlas__nest-filter");
    filter.value = "kid13";
    t.stub.dispatch(filter, "input", {});
    for (const k of ["ArrowDown", "Enter", "Escape"]) t.key(k, filter, { isComposing: true });
    t.key("Enter", filter, { keyCode: 229 });
    assert.deepEqual(t.opened(), [], "a composing key opens nothing");
    assert.ok(t.root.querySelector(".pxd-atlas__nest"), "and does not close the list");
    t.key("Enter", filter);
    assert.deepEqual(t.opened(), ["kid13"], "the next plain Enter opens");
  } finally { t.restore(); }
});

test("Q1 (live): a real press on `+ N more` (pointerdown, pointerup, then the browser's click) leaves the list open", () => {
  const t = setup(family(14));
  try {
    t.view.show({ level: "Garden" });
    t.zoomTo(1);
    const more = t.view.nestChipScreenRect("root", "more");
    const p = t.at(more);
    t.fire(t.canvas, "pointerdown", p);
    t.fire(t.canvas, "pointerup", p);
    t.fire(t.canvas, "click", p);
    assert.ok(t.root.querySelector(".pxd-atlas__nest"), "the click that ends the press does not close the list it opened");
    assert.deepEqual(t.opened(), []);
    const out = { clientX: 5, clientY: 880 };
    t.fire(t.canvas, "pointerdown", out);
    t.fire(t.canvas, "pointerup", out);
    t.fire(t.canvas, "click", out);
    assert.equal(t.root.querySelector(".pxd-atlas__nest"), null, "a press elsewhere still closes it");
  } finally { t.restore(); }
});
