// R6 N1-c: New diagram and New sub-page create in place. The new tile eases in selected with its name in edit
// (Enter keeps a non-empty name, Esc keeps "Untitled", an empty name is refused); the view does not jump into it.
// F2 and the tile menu's Rename rename an existing tile. Keys in the name field never reach Roam.
import test from "node:test";
import assert from "node:assert/strict";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createAtlasView, tileMenuItems } from "../src/view/atlas-view.js";
import { createNameTree } from "../src/model/atlas-names.js";

const MINI = { count: 1, aspect: 5 / 3, empty: false, bounds: { x: 0, y: 0, w: 100, h: 60 }, rects: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.2, type: "card", kind: "block", color: null, title: "A card" }], edges: [] };
const entry = (uid, extra = {}) => ({ uid, title: `Board ${uid}`, kind: "plexus", pageUid: "pgG", pageTitle: "Garden", orderPath: [0], mini: MINI, miniState: "full", cards: 2, boards: 0, parent: null, ...extra });

function namesOf(titles) {
  const tree = createNameTree();
  tree.load(titles.filter((t) => t.includes("/")));
  tree.setKnown(titles.filter((t) => !t.includes("/")), []);
  return tree;
}

function setup({ list = [entry("g1"), entry("g2", { orderPath: [1] })], withRename = true } = {}) {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  const doc = stub.document;
  const mount = doc.createElement("div");
  doc.body.append(mount);
  const names = namesOf(["Garden", "Garden/Roses"]);
  const subs = new Set();
  const index = {
    entries: () => list, get: (uid) => list.find((e) => e.uid === uid) || null, version: () => 1, subscribe: () => () => {},
    refresh: () => Promise.resolve(), ensureMinis() {}, names: () => names,
  };
  const log = [];
  const cb = (name) => (...args) => log.push([name, ...args]);
  let made = 0;
  const view = createAtlasView({
    doc, win: stub.window, mount,
    insets: () => ({ top: 40, right: 0, bottom: 0, left: 0 }),
    watchInsets: () => () => {},
    index,
    getRecent: () => [],
    flags: { atlasMotion: false },
    onOpen: cb("open"), onOpenSidebar: cb("sidebar"), onGoTo: cb("goto"), onOpenPage: cb("page"),
    onConvert: cb("convert"), onCopyRef: cb("copyref"), onClose: cb("close"),
    onLevel: cb("level"), onOpenPageTitle: cb("pageTitle"),
    onNew: async (opts) => {
      log.push(["new", opts]);
      made += 1;
      const uid = `new${made}`;
      list.push(entry(uid, { title: "", pageTitle: opts.pageTitle || "Garden", orderPath: [list.length] }));
      return { uid };
    },
    onNewPage: async (title) => { names.add(title); subs.add(title); return { ok: true, title }; },
    ...(withRename ? { onRename: async (uid, title) => { log.push(["rename", uid, title]); return true; } } : {}),
  });
  const root = mount.querySelector(".pxd-atlas");
  const canvas = root.querySelector(".pxd-atlas__canvas");
  const fire = (target, type, init = {}) => stub.dispatch(target, type, { button: 0, ...init });
  const at = (r, fx = 0.5, fy = 0.5) => ({ clientX: r.left + r.x + r.w * fx, clientY: r.top + r.y + r.h * fy });
  const key = (k, target = doc.body, init = {}) => stub.dispatch(target, "keydown", { key: k, ...init });
  const field = () => root.querySelector(".pxd-atlas__rename");
  const logOf = (name) => log.filter((l) => l[0] === name);
  const settle = async () => { for (let i = 0; i < 4; i += 1) { stub.flushTimers(); stub.flushFrames(); await Promise.resolve(); } };
  return { stub, restore, doc, root, canvas, view, log, logOf, fire, at, key, field, settle, list };
}

test("New diagram in a level: no jump; the new tile is selected with its name in edit; Enter keeps the typed name", async () => {
  const t = setup();
  try {
    t.view.show({ level: "Garden" });
    t.fire(t.root.querySelector(".pxd-atlas__new"), "click");
    await t.settle();
    assert.deepEqual(t.logOf("new"), [["new", { pageTitle: "Garden" }]]);
    assert.deepEqual(t.logOf("open"), [], "the board is not opened");
    assert.deepEqual(t.logOf("level"), [], "the view stays in the level");
    assert.equal(t.view.level(), "Garden");
    assert.equal(t.view.stats().focusId, "tile:new1", "the new tile is selected");
    const input = t.field();
    assert.ok(input, "its name is in edit");
    assert.equal(t.doc.activeElement, input);
    assert.equal(input.value, "", "an untitled board starts empty, with Untitled as the hint");
    input.value = "Seed plan";
    t.key("Enter", input);
    await t.settle();
    assert.deepEqual(t.logOf("rename"), [["rename", "new1", "Seed plan"]], "one rename");
    assert.equal(t.field(), null);
    t.key("Enter");
    assert.deepEqual(t.logOf("open"), [["open", "new1"]], "Enter on the selected tile opens it: a second act");
  } finally { t.restore(); }
});

test("the name field: Esc keeps Untitled, an empty name is refused, and its keys never reach Roam", async () => {
  const t = setup();
  let roamKeys = 0;
  t.doc.addEventListener("keydown", () => { roamKeys += 1; });
  try {
    t.view.show({ level: "Garden" });
    t.fire(t.root.querySelector(".pxd-atlas__new"), "click");
    await t.settle();
    const input = t.field();
    t.key("Enter", input);
    assert.ok(t.field(), "an empty name is refused: the field stays");
    assert.ok(input.classList.contains("pxd-atlas__rename--refused"));
    for (const k of ["a", "Tab", "ArrowLeft", "F2", "Backspace"]) t.key(k, input);
    t.key("Escape", input);
    await t.settle();
    assert.equal(t.field(), null, "Esc closes the field");
    assert.deepEqual(t.logOf("rename"), [], "nothing written: the board stays Untitled");
    assert.equal(t.view.isOpen(), true, "Esc in the field does not leave the map");
    assert.equal(roamKeys, 0, "no key in the field reached the document");
  } finally { t.restore(); }
});

test("F2 and the tile menu's Rename rename an existing tile from its current name", async () => {
  const t = setup();
  try {
    t.view.show({ level: "Garden" });
    const r = t.view.nodeScreenRect("tile:g1");
    t.fire(t.canvas, "contextmenu", t.at(r));
    const items = [...t.root.querySelectorAll(".pxd-atlas__menu-item")].map((b) => b.textContent);
    assert.ok(items.includes("Rename"), "the tile menu has Rename");
    t.key("Escape");
    t.fire(t.canvas, "pointerdown", t.at(r, 0.5, 0.95));
    t.stub.flushFrames();
    t.key("F2");
    const input = t.field();
    assert.ok(input, "F2 opens the name field on the selected tile");
    assert.equal(input.value, "Board g1");
    input.value = "Roses";
    t.key("Enter", input);
    await t.settle();
    assert.deepEqual(t.logOf("rename"), [["rename", "g1", "Roses"]]);
    t.fire(t.canvas, "contextmenu", t.at(r));
    const rename = [...t.root.querySelectorAll(".pxd-atlas__menu-item")].find((b) => b.textContent === "Rename");
    t.fire(rename, "click");
    assert.ok(t.field(), "the menu item opens the same field");
    assert.deepEqual(tileMenuItems({ uid: "x", kind: "plexus" }).map((i) => i[0]).includes("Rename"), false, "no Rename without a rename path");
  } finally { t.restore(); }
});

test("New sub-page stays in the level with the new place selected; the context menu on empty space offers New diagram here", async () => {
  const t = setup();
  try {
    t.view.show({ level: "Garden" });
    t.fire(t.root.querySelector(".pxd-atlas__sub"), "click");
    const input = t.root.querySelector(".pxd-atlas__pop-input");
    input.value = "Tulips";
    t.fire(input, "input");
    t.key("Enter", input);
    await t.settle();
    assert.deepEqual(t.logOf("level"), [], "the view does not enter the new sub-page");
    assert.equal(t.view.level(), "Garden");
    assert.match(String(t.view.stats().focusId), /:Garden\/Tulips$/, "the new sub-page is selected");
    // A sub-page that is already there: the button says Open and enters it, as before.
    t.fire(t.root.querySelector(".pxd-atlas__sub"), "click");
    const again = t.root.querySelector(".pxd-atlas__pop-input");
    again.value = "Roses";
    t.fire(again, "input");
    assert.equal(t.root.querySelector(".pxd-atlas__pop-ok").textContent, "Open");
    t.key("Enter", again);
    await t.settle();
    assert.deepEqual(t.logOf("level").map((l) => l[1]), ["Garden/Roses"], "Open enters the page that exists");
    t.view.show({ level: "Garden" });
    t.fire(t.canvas, "contextmenu", { clientX: 1300, clientY: 860 });
    const items = [...t.root.querySelectorAll(".pxd-atlas__menu-item")];
    assert.deepEqual(items.map((b) => b.textContent), ["New diagram here", "New sub-page"]);
    t.fire(items[0], "click");
    await t.settle();
    const made = t.logOf("new").at(-1)[1];
    assert.equal(made.pageTitle, "Garden");
    assert.ok(made.at && Number.isFinite(made.at.x) && Number.isFinite(made.at.y), "the point goes with it");
    assert.deepEqual(t.logOf("open"), []);
  } finally { t.restore(); }
});

test("Q1-R 12: an Enter that confirms an IME composition does not commit the tile name or the New sub-page field", async () => {
  const t = setup();
  try {
    t.view.show({ level: "Garden" });
    t.fire(t.root.querySelector(".pxd-atlas__new"), "click");
    await t.settle();
    const input = t.field();
    input.value = "種まき";
    t.key("Enter", input, { isComposing: true });
    t.key("Escape", input, { keyCode: 229 });
    await t.settle();
    assert.ok(t.field(), "the name stays in edit while composing");
    assert.deepEqual(t.logOf("rename"), [], "nothing committed");
    t.key("Enter", input);
    await t.settle();
    assert.deepEqual(t.logOf("rename"), [["rename", "new1", "種まき"]], "the plain Enter commits");

    t.fire(t.root.querySelector(".pxd-atlas__sub"), "click");
    const pop = t.root.querySelector(".pxd-atlas__pop-input");
    pop.value = "チューリップ";
    t.fire(pop, "input");
    t.key("Enter", pop, { isComposing: true });
    await t.settle();
    assert.ok(t.root.querySelector(".pxd-atlas__pop-input"), "the popover stays open while composing");
    assert.equal(t.view.stats().focusId?.endsWith?.("/チューリップ") ?? false, false, "no sub-page made");
    t.key("Enter", pop);
    await t.settle();
    assert.match(String(t.view.stats().focusId), /\/チューリップ$/, "the plain Enter makes it");
  } finally { t.restore(); }
});
