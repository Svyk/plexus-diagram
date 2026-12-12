// R8 M1-b: the four focus and unfold items left from round 7. Made-up boards only.
import test from "node:test";
import assert from "node:assert/strict";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createAtlasView } from "../src/view/atlas-view.js";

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
  const listeners = new Set();
  const index = { entries: () => list, get: (uid) => list.find((e) => e.uid === uid) || null, version: () => 1, subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); }, refresh: () => Promise.resolve(), ensureMinis() {} };
  const emit = (change) => { for (const fn of [...listeners]) fn(change); };
  let insets = { top: 40, right: 0, bottom: 0, left: 0 };
  let onInsets = null;
  const log = [];
  const cb = (name) => (...args) => log.push([name, ...args]);
  const view = createAtlasView({
    doc, win: stub.window, mount,
    insets: () => insets,
    watchInsets: (fn) => { onInsets = fn; return () => { onInsets = null; }; },
    budget: { run: () => () => {} },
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
  const setInsets = (next) => { insets = next; onInsets?.(); };
  return { stub, restore, doc, root, canvas, view, log, fire, at, click, key, zoomTo, unfolded, chipEls, unfoldNow, opened, emit, list, setInsets };
}


const activeUid = (t) => t.doc.activeElement?.dataset?.uid || "";
const activeClass = (t) => String(t.doc.activeElement?.className || "");

test("M1-b 1: a chip's board deleted while the tile stays unfolded: the next chip takes the keyboard", () => {
  const t = setup(family(10));
  try {
    t.unfoldNow();
    void t.view.dropTiles(["kid3"]);
    // The delete dialog closed (its button gone): the deleter hands the keyboard back to the map.
    t.doc.activeElement = t.doc.body;
    assert.equal(t.view.claimFocus(), true);
    assert.equal(activeUid(t), "kid4", "the next chip has the keyboard");
    // The index drops the board; the unfold rebuilds its chips and the keyboard stays on that chip.
    t.list.splice(t.list.findIndex((e) => e.uid === "kid3"), 1);
    t.list[0].boards = 9;
    t.emit({ membership: true, minis: [] });
    t.stub.flushFrames();
    assert.ok(t.unfolded(), "still unfolded");
    assert.equal(activeUid(t), "kid4");
    assert.match(activeClass(t), /pxd-atlas__unfold-chip--active/);
  } finally { t.restore(); }
});

test("M1-b 1: the last chip deleted: the one before it takes the keyboard", () => {
  const t = setup(family(10, { grand: false }));
  try {
    t.unfoldNow();
    void t.view.dropTiles(["kid9"]);
    t.doc.activeElement = t.doc.body;
    t.view.claimFocus();
    assert.equal(activeUid(t), "kid8");
  } finally { t.restore(); }
});

test("M1-b 3: the canvas changes size while unfolded: the box moves back over its tile", () => {
  const t = setup(family(10));
  try {
    // Left at the fitted view (no zoom of the user's): a resize refits the camera and the tile moves.
    t.view.show({ level: "Garden" });
    t.stub.flushFrames();
    t.click(t.view.nestChipScreenRect("root", "more"));
    const box = t.unfolded();
    assert.ok(box, "unfolded at the fitted view");
    const parse = () => (box.style.transform.match(/translate\(([-\d.]+)px, ([-\d.]+)px\)/) || []).slice(1).map(Number);
    const tileAt = () => t.view.tileScreenRect("root");
    const before = tileAt();
    assert.ok(Math.abs(parse()[0] - before.x) < 1, "opened over the tile");
    t.setInsets({ top: 40, right: 420, bottom: 0, left: 0 });
    t.stub.flushFrames();
    assert.ok(t.unfolded(), "a resize does not fold it");
    const [x, y] = parse();
    const r = tileAt();
    assert.ok(Math.abs(r.x - before.x) + Math.abs(r.w - before.w) > 4, "the refit moved the tile");
    assert.equal(Math.round(x), Math.round(r.x), "box x follows the tile");
    assert.equal(Math.round(y), Math.round(r.y), "box y follows the tile");
  } finally { t.restore(); }
});

test("M1-b 4: a chip's menu takes the keyboard on open and gives it back to the chip on close", () => {
  const t = setup(family(10));
  try {
    t.unfoldNow();
    const chip = t.chipEls().find((c) => c.dataset.uid === "kid3");
    chip.focus();
    t.fire(chip, "contextmenu", { button: 2, clientX: 400, clientY: 300 });
    assert.match(activeClass(t), /pxd-atlas__menu-item/, "the first item has the keyboard");
    t.key("ArrowDown", t.doc.activeElement);
    const items = [...t.root.querySelectorAll(".pxd-atlas__menu-item")];
    assert.equal(items.indexOf(t.doc.activeElement), 1, "arrows move in the menu");
    t.key("Escape", t.doc.activeElement);
    assert.ok(!t.root.querySelector(".pxd-atlas__menu"));
    assert.equal(activeUid(t), "kid3", "back on the chip");
    assert.ok(t.unfolded());
  } finally { t.restore(); }
});

test("M1-b 4: the menu key opens the active chip's menu with the keyboard in it", () => {
  const t = setup(family(10));
  try {
    t.unfoldNow();
    t.key("ArrowRight");
    const from = activeUid(t);
    assert.ok(from);
    t.key("ContextMenu", t.doc.activeElement);
    assert.ok(t.root.querySelector(".pxd-atlas__menu"), "menu open");
    assert.match(activeClass(t), /pxd-atlas__menu-item/);
    t.key("Escape", t.doc.activeElement);
    assert.equal(activeUid(t), from);
  } finally { t.restore(); }
});

test("M1-b 4: the focused menu item shows a ring an outline-killing rule cannot hide", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../src/css/atlas.css", import.meta.url), "utf8");
  assert.match(css, /button\.pxd-atlas__menu-item:focus-visible\s*\{[^}]*box-shadow:\s*inset 0 0 0 2px var\(--pxd-accent\)/);
});

test("M1-e1 / Y3-2: Tab and Shift+Tab leave an open map menu: it closes and the chip keeps the keyboard", () => {
  for (const shiftKey of [false, true]) {
    const t = setup(family(10));
    try {
      t.unfoldNow();
      const chip = t.chipEls().find((c) => c.dataset.uid === "kid3");
      chip.focus();
      t.fire(chip, "contextmenu", { button: 2, clientX: 400, clientY: 300 });
      assert.match(activeClass(t), /pxd-atlas__menu-item/, "menu has the keyboard");
      const arrow = t.key("ArrowDown", t.doc.activeElement);
      assert.equal(arrow.defaultPrevented, true, "arrows stay the menu's");
      const ev = t.key("Tab", t.doc.activeElement, { shiftKey });
      assert.equal(Boolean(t.root.querySelector(".pxd-atlas__menu")), false, `menu closed (shift ${shiftKey})`);
      assert.equal(activeUid(t), "kid3", "back on the chip, as on Escape");
      // R10 Y3-2: the Tab ends on the chip the menu belonged to; it does not move on.
      assert.equal(ev.defaultPrevented, true, "Tab stays on the chip");
      assert.ok(t.unfolded());
    } finally { t.restore(); }
  }
});
