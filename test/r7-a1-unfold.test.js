// R7 A1-b: `+ N more` unfolds the tile in place. Pure parts (sections, filter, placement) and the view's behaviour:
// chips act like tiles (open, menu with Rename and Delete, F2), Esc, Show less, a pan and a zoom fold it, 300 chips
// at most with the filter reaching the rest, the growth only with motion on.
import test from "node:test";
import assert from "node:assert/strict";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createAtlasView } from "../src/view/atlas-view.js";
import {
  UNFOLD_MAX, UNFOLD_MAX_SHARE, UNFOLD_MIN_W, createUnfold, placeUnfold, unfoldCols, unfoldHeight, unfoldSections, unfoldVisible,
} from "../src/view/atlas-unfold.js";

const MINI = { count: 1, aspect: 5 / 3, empty: false, bounds: { x: 0, y: 0, w: 100, h: 60 }, rects: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.2, type: "card", kind: "block", color: null, title: "A card" }], edges: [] };

function entry(uid, extra = {}) {
  return { uid, title: `Board ${uid}`, kind: "plexus", pageUid: "pg", pageTitle: "Garden", orderPath: [0], mini: MINI, miniState: "full", cards: 3, boards: 0, parent: null, ...extra };
}

function family(n, { grand = true } = {}) {
  const list = [entry("root", { boards: n })];
  for (let i = 0; i < n; i += 1) list.push(entry(`kid${i}`, { parent: "root", orderPath: [0, i], cards: i + 1, boards: grand && i === 1 ? 2 : 0 }));
  if (grand) {
    list.push(entry("grand0", { parent: "kid1", orderPath: [0, 1, 0] }));
    list.push(entry("grand1", { parent: "kid1", orderPath: [0, 1, 1] }));
  }
  return list;
}

function setup(list, { motion = false, rename = true, del = true } = {}) {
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
    flags: { atlasMotion: motion },
    onOpen: cb("open"), onOpenSidebar: cb("sidebar"), onGoTo: cb("goto"), onOpenPage: cb("page"), onNew: cb("new"),
    onConvert: cb("convert"), onCopyRef: cb("copyref"), onClose: cb("close"),
    onRename: rename ? async (uid, title) => { log.push(["rename", uid, title]); return true; } : null,
    onDelete: del ? cb("delete") : null,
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
  const unfolded = () => root.querySelector(".pxd-atlas__unfold");
  const chipEls = () => [...root.querySelectorAll(".pxd-atlas__unfold-chip")];
  const unfoldNow = () => {
    view.show({ level: "Garden" });
    zoomTo(1);
    click(view.nestChipScreenRect("root", "more"));
    return unfolded();
  };
  const opened = () => log.filter((l) => l[0] === "open").map((l) => l[1]);
  return { stub, restore, doc, root, canvas, view, log, fire, at, click, key, zoomTo, unfolded, chipEls, unfoldNow, opened };
}

const items = (list) => list.map(([uid, depth, parent]) => ({ uid, depth, parent, name: `Board ${uid}` }));

test("A1-b sections: the direct boards first, then one group per board that holds boards, in tree order", () => {
  const s = unfoldSections(items([["a", 1, "r"], ["b", 1, "r"], ["b1", 2, "b"], ["b1x", 3, "b1"], ["b2", 2, "b"], ["c", 1, "r"]]));
  assert.deepEqual(s.top, ["a", "b", "c"]);
  assert.deepEqual(s.groups, [{ owner: "b", depth: 1, kids: ["b1", "b2"] }, { owner: "b1", depth: 2, kids: ["b1x"] }]);
  assert.deepEqual(unfoldSections([]), { top: [], groups: [] });
});

test("A1-b filter: matches and every board above a match stay visible; an empty query filters nothing", () => {
  const list = items([["a", 1, "r"], ["b", 1, "r"], ["b1", 2, "b"], ["b1x", 3, "b1"], ["c", 1, "r"]]);
  assert.equal(unfoldVisible(list, "  "), null);
  const v = unfoldVisible(list, "board B1X");
  assert.deepEqual([...v.matches], ["b1x"]);
  assert.deepEqual([...v.visible].sort(), ["b", "b1", "b1x"], "the parents of a match stay");
  assert.deepEqual([...unfoldVisible(list, "nothing").visible], []);
});

test("A1-b placement: grows down and right over the tile, shifts left at the right edge, flips up at the bottom, scrolls above 70%", () => {
  const view = { w: 1000, h: 800 };
  const base = placeUnfold({ tile: { x: 100, y: 100, w: 400, h: 200 }, view, height: 300, top: 56 });
  assert.deepEqual([base.x, base.y, base.w, base.h], [100, 100, 400, 300]);
  assert.deepEqual(base.clip, { top: 0, left: 0, right: 0, bottom: 100 }, "the growth starts from the tile's own rectangle");
  assert.equal(base.scroll, false);
  const right = placeUnfold({ tile: { x: 800, y: 100, w: 400, h: 200 }, view, height: 300, top: 56 });
  assert.equal(right.x, 1000 - 8 - 400, "shifted left to stay in the view");
  const low = placeUnfold({ tile: { x: 100, y: 600, w: 400, h: 150 }, view, height: 400, top: 56 });
  assert.equal(low.y + low.h, 750, "flipped: its bottom stays at the tile's bottom");
  const tall = placeUnfold({ tile: { x: 100, y: 100, w: 400, h: 150 }, view, height: 2000, top: 56 });
  assert.equal(tall.h, Math.round(800 * UNFOLD_MAX_SHARE));
  assert.equal(tall.scroll, true);
  assert.ok(tall.y >= 56 + 8 && tall.y + tall.h <= 800 - 8, "inside the view under the toolbar");
  const tiny = placeUnfold({ tile: { x: 300, y: 300, w: 40, h: 25 }, view, height: 200, top: 56 });
  assert.equal(tiny.w, UNFOLD_MIN_W, "a tiny tile at a far zoom unfolds at a readable width");
  assert.equal(tiny.cols, unfoldCols(UNFOLD_MIN_W));
  assert.ok(unfoldHeight({ top: ["a", "b", "c"], groups: [] }, 2) < unfoldHeight({ top: ["a", "b", "c"], groups: [{ kids: ["x"] }] }, 2));
});

test("A1-b the header keeps the tile's name and count; the footer stays at the bottom; Show less folds", () => {
  const t = setup(family(10));
  try {
    const box = t.unfoldNow();
    assert.match(box.querySelector(".pxd-atlas__unfold-name").textContent, /Board root/);
    assert.equal(box.querySelector(".pxd-atlas__unfold-count").textContent, "10", "direct boards");
    assert.equal(box.lastChild.className, "pxd-atlas__unfold-foot");
    assert.match(box.lastChild.textContent, /10 boards \(12 total\)/);
    const kid1 = t.chipEls().find((c) => c.dataset.uid === "kid1");
    assert.match(kid1.querySelector(".pxd-atlas__unfold-sub").textContent, /2/, "a chip shows its sub-board count");
    assert.ok(t.root.querySelector(".pxd-atlas__unfold-dim"), "the map dims behind it");
    t.stub.dispatch(box.querySelector(".pxd-atlas__unfold-less"), "click", {});
    assert.ok(!t.unfolded());
    assert.ok(!t.root.querySelector(".pxd-atlas__unfold-dim"));
    assert.deepEqual(t.opened(), []);
  } finally { t.restore(); }
});

test("A1-b a pan or a zoom folds the unfolded tile; a wheel inside it does not", () => {
  const t = setup(family(10));
  try {
    const box = t.unfoldNow();
    t.fire(box, "wheel", { deltaY: 40, clientX: 700, clientY: 450 });
    t.stub.flushFrames();
    assert.ok(t.unfolded(), "scrolling the unfolded tile keeps it");
    t.fire(t.canvas, "wheel", { deltaY: 120, clientX: 700, clientY: 450 });
    t.stub.flushFrames();
    assert.ok(!t.unfolded(), "a pan folds it");
    t.click(t.view.nestChipScreenRect("root", "more"));
    assert.ok(t.unfolded());
    t.zoomTo(0.8);
    assert.ok(!t.unfolded(), "a zoom folds it");
  } finally { t.restore(); }
});

test("A1-b chips act like tiles: right-click gives the tile menu with Rename and Delete; F2 renames in place", async () => {
  const t = setup(family(10));
  try {
    t.unfoldNow();
    const chip = t.chipEls().find((c) => c.dataset.uid === "kid3");
    t.fire(chip, "contextmenu", { button: 2, clientX: 400, clientY: 300 });
    const labels = [...t.root.querySelectorAll(".pxd-atlas__menu-item")].map((b) => b.textContent);
    assert.ok(labels.includes("Rename"), labels.join("|"));
    assert.ok(labels.includes("Delete board…"));
    assert.ok(t.unfolded(), "the menu opens over the unfolded tile");
    t.fire([...t.root.querySelectorAll(".pxd-atlas__menu-item")].find((b) => b.textContent === "Delete board…"), "click");
    assert.deepEqual(t.log.find((l) => l[0] === "delete"), ["delete", "kid3"]);
    t.fire(t.chipEls().find((c) => c.dataset.uid === "kid4"), "contextmenu", { button: 2, clientX: 400, clientY: 300 });
    t.fire([...t.root.querySelectorAll(".pxd-atlas__menu-item")].find((b) => b.textContent === "Rename"), "click");
    const field = t.root.querySelector(".pxd-atlas__unfold-rename");
    assert.ok(field, "Rename edits the chip's name in place");
    assert.equal(field.parentElement.dataset.uid, "kid4");
    field.value = "Fresh name";
    t.key("Enter", field);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(t.log.find((l) => l[0] === "rename"), ["rename", "kid4", "Fresh name"]);
    assert.ok(t.unfolded(), "still unfolded after the rename");
    assert.equal(t.chipEls().find((c) => c.dataset.uid === "kid4").querySelector(".pxd-atlas__unfold-chip-name").textContent, "Fresh name");
    t.key("ArrowRight");
    t.key("F2");
    const f2 = t.root.querySelector(".pxd-atlas__unfold-rename");
    assert.equal(f2.parentElement.dataset.uid, "kid5", "F2 renames the active chip");
    t.key("Escape", f2);
    assert.ok(!t.root.querySelector(".pxd-atlas__unfold-rename"), "Esc leaves the name");
    assert.ok(t.unfolded(), "and only the name field");
    t.key("Escape");
    assert.ok(!t.unfolded());
    assert.deepEqual(t.opened(), []);
  } finally { t.restore(); }
});

test("A1-b Esc with a chip's menu open closes the menu and keeps the tile unfolded; the next Esc folds it", () => {
  const t = setup(family(10));
  try {
    t.unfoldNow();
    const chip = t.chipEls().find((c) => c.dataset.uid === "kid3");
    t.fire(chip, "contextmenu", { button: 2, clientX: 400, clientY: 300 });
    assert.ok(t.root.querySelector(".pxd-atlas__menu"), "the menu is open");
    t.key("Escape", chip);
    assert.ok(!t.root.querySelector(".pxd-atlas__menu"), "Esc closes the menu");
    assert.ok(t.unfolded(), "and leaves the tile unfolded");
    t.key("Escape", chip);
    assert.ok(!t.unfolded(), "the next Esc folds it");
    assert.ok(!t.root.querySelector(".pxd-atlas__menu"));
  } finally { t.restore(); }
});

test("A1-b arrows move in two dimensions over the chips; Enter opens the active chip", () => {
  const t = setup(family(10));
  try {
    t.unfoldNow();
    const cols = t.view.unfolded().place().cols;
    assert.ok(cols >= 2);
    t.key("ArrowDown");
    assert.equal(t.view.unfolded().active(), `kid${cols}`, "down is one row");
    t.key("ArrowRight");
    assert.equal(t.view.unfolded().active(), `kid${cols + 1}`);
    t.key("ArrowUp");
    assert.equal(t.view.unfolded().active(), "kid1", "up is one row back");
    t.key("Enter");
    assert.equal(t.opened().length, 1);
    assert.ok(!t.unfolded());
  } finally { t.restore(); }
});

test("A1-b at most 300 chips render; the filter reaches the rest", () => {
  const t = setup(family(UNFOLD_MAX + 40, { grand: false }));
  try {
    const box = t.unfoldNow();
    assert.equal(t.chipEls().length, UNFOLD_MAX);
    assert.match(box.querySelector(".pxd-atlas__unfold-cut").textContent, /40 more/);
    t.view.unfolded().filter(`kid${UNFOLD_MAX + 30}`);
    assert.deepEqual(t.chipEls().map((c) => c.dataset.uid), [`kid${UNFOLD_MAX + 30}`]);
    assert.ok(t.chipEls()[0].classList.contains("pxd-atlas__unfold-chip--match"));
  } finally { t.restore(); }
});

test("A1-b with motion the tile grows from its own rectangle over 160 ms; without motion it appears at once", () => {
  const off = setup(family(10));
  try {
    const box = off.unfoldNow();
    assert.equal(box.classList.contains("pxd-atlas__unfold--grow"), false);
    assert.equal(box.style.clipPath || "", "");
    off.key("Escape");
    assert.equal(off.unfolded(), null, "folds at once");
  } finally { off.restore(); }
  const stub = createDomStub({ width: 1000, height: 800 });
  const restore = stub.install();
  try {
    const doc = stub.document;
    const root = doc.createElement("div");
    doc.body.append(root);
    const timers = [];
    const later = (fn, ms) => { const t = { fn, ms }; timers.push(t); return () => { t.fn = null; }; };
    let folded = 0;
    const u = createUnfold({
      doc, root, tile: { x: 100, y: 100, w: 400, h: 200 }, view: { w: 1000, h: 800 }, top: 56,
      owner: { uid: "r", name: "Root", count: 3, foot: "" },
      items: [{ uid: "a", depth: 1, parent: "r", name: "A" }, { uid: "b", depth: 1, parent: "r", name: "B" }, { uid: "c", depth: 1, parent: "r", name: "C" }],
      motion: true, later, onFolded: () => { folded += 1; },
    });
    assert.ok(u.el.classList.contains("pxd-atlas__unfold--grow"));
    const clip = u.place().clip;
    assert.equal(u.el.style.clipPath, `inset(${clip.top}px ${clip.right}px ${clip.bottom}px ${clip.left}px round 8px)`, "starts at the tile");
    timers.shift().fn();
    assert.equal(u.el.style.clipPath, "inset(0px 0px 0px 0px round 8px)", "then grows to the full box");
    u.fold();
    assert.equal(folded, 0, "folding runs the reverse ease first");
    assert.equal(timers[0].ms, 160);
    timers.shift().fn();
    assert.equal(folded, 1);
    assert.ok(!root.querySelector(".pxd-atlas__unfold"));
  } finally { restore(); }
});

test("A1-b the old `+ N more` popover list is gone", () => {
  const t = setup(family(10));
  try {
    t.unfoldNow();
    assert.ok(!t.root.querySelector(".pxd-atlas__nest"));
  } finally { t.restore(); }
});

test("A1-b sizes of 0 or NaN (a hidden map) give a finite placement and no more chips than boards", () => {
  for (const tile of [{ x: NaN, y: NaN, w: NaN, h: NaN }, { x: 0, y: 0, w: 0, h: 0 }, { x: 10, y: 10, w: Infinity, h: -5 }]) {
    for (const view of [{ w: 0, h: 0 }, { w: NaN, h: NaN }, { w: 900, h: 700 }]) {
      const p = placeUnfold({ tile, view, height: NaN, top: NaN });
      for (const k of ["x", "y", "w", "h", "cols"]) assert.ok(Number.isFinite(p[k]), `${k} finite for ${JSON.stringify(tile)} in ${JSON.stringify(view)}`);
      assert.ok(p.w >= 1 && p.cols >= 2 && p.cols <= 12);
      for (const k of ["top", "left", "right", "bottom"]) assert.ok(Number.isFinite(p.clip[k]));
    }
  }
  assert.equal(unfoldCols(NaN), unfoldCols(UNFOLD_MIN_W));
  assert.equal(unfoldCols(0), 2);
  const stub = createDomStub({ width: 0, height: 0 });
  const restore = stub.install();
  try {
    const root = stub.document.createElement("div");
    stub.document.body.append(root);
    const list = Array.from({ length: 5 }, (_, i) => ({ uid: `b${i}`, depth: 1, parent: "r", name: `B${i}` }));
    const u = createUnfold({ doc: stub.document, root, tile: { x: NaN, y: NaN, w: 0, h: NaN }, view: { w: 0, h: 0 }, owner: { uid: "r", name: "R", count: 5, foot: "" }, items: list, motion: false });
    assert.equal(u.chips().length, 5);
    for (let i = 0; i < 20; i += 1) u.onKey({ key: i % 2 ? "ArrowDown" : "ArrowRight", target: stub.document.body });
    assert.ok(u.chips().includes(u.active()));
    assert.ok(!/NaN/.test(u.el.style.transform + u.el.style.width + u.el.style.height), "no NaN in the box's style");
    u.dispose();
  } finally { restore(); }
});

test("R7 A2: the focused tile's ring moves onto the unfolded box (none on the canvas past its corner) and comes back on fold", () => {
  const t = setup(family(10));
  try {
    t.view.show({ level: "Garden" });
    t.zoomTo(1);
    const ctx = t.canvas.getContext("2d");
    const accent = () => ctx.ops.filter((o) => o[0] === "stroke" && /^hsl\(/.test(String(o[1]))).length;
    t.key("ArrowRight", t.canvas);
    t.stub.flushFrames();
    assert.equal(t.view.stats().focusId, "tile:root");
    assert.equal(accent(), 1, "the focus ring on the canvas");
    t.click(t.view.nestChipScreenRect("root", "more"));
    t.stub.flushFrames();
    const box = t.unfolded();
    assert.equal(t.view.stats().focusId, "tile:root", "the tile keeps the focus");
    assert.equal(accent(), 0, "no ring around the tile under the box");
    assert.ok(box.classList.contains("pxd-atlas__unfold--focus"), "the ring is the box's own edge");
    t.key("Escape", t.doc.activeElement || t.doc.body);
    t.stub.flushFrames();
    assert.ok(!t.unfolded());
    assert.equal(accent(), 1, "folded: the ring is back on the tile");
  } finally { t.restore(); }
});
