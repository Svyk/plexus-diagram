// R10 Y3 items 1-2: the map gives the keyboard back to where it was when it closes with Escape, keeps Tab and
// Shift+Tab inside its own controls while open, and a Tab out of a map menu leaves the keyboard on the menu's tile.
// Made-up boards only.
import test from "node:test";
import assert from "node:assert/strict";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createAtlasView } from "../src/view/atlas-view.js";

const MINI = { count: 1, aspect: 5 / 3, empty: false, bounds: { x: 0, y: 0, w: 100, h: 60 }, rects: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.2, type: "card", kind: "block", color: null, title: "A card" }], edges: [] };
const entry = (uid, extra = {}) => ({ uid, title: `Board ${uid}`, kind: "plexus", pageUid: "pg", pageTitle: "Garden", orderPath: [0], mini: MINI, miniState: "full", cards: 3, boards: 0, parent: null, ...extra });

function setup({ list = [entry("root", { boards: 3 }), entry("kid0", { parent: "root", orderPath: [0, 0] }), entry("kid1", { parent: "root", orderPath: [0, 1] }), entry("kid2", { parent: "root", orderPath: [0, 2] })] } = {}) {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  const doc = stub.document;
  // The board the map is opened from: its root, and the button that opens the map.
  const board = doc.createElement("div");
  board.className = "pxd-root";
  board.setAttribute("tabindex", "-1");
  const opener = doc.createElement("button");
  opener.className = "pxd-board-map-btn";
  board.append(opener);
  // A Roam block behind the map: never the place the keyboard lands while the map is open.
  const roamBlock = doc.createElement("textarea");
  roamBlock.className = "rm-block-input";
  doc.body.append(board, roamBlock);
  const mount = doc.createElement("div");
  doc.body.append(mount);
  const listeners = new Set();
  const index = { entries: () => list, get: (uid) => list.find((e) => e.uid === uid) || null, version: () => 1, subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); }, refresh: () => Promise.resolve(), ensureMinis() {} };
  const log = [];
  let view = null;
  view = createAtlasView({
    doc, win: stub.window, mount, index,
    insets: () => ({ top: 40, right: 0, bottom: 0, left: 0 }),
    watchInsets: () => () => {},
    budget: { run: () => () => {} },
    getRecent: () => [],
    flags: { atlasMotion: false },
    onOpen: (uid) => log.push(["open", uid]),
    // The shell closes the map the way route.close() does: it hides the view.
    onClose: () => { log.push(["close"]); view.hide(); },
    onRename: async () => true,
    onDelete: () => {},
  });
  const root = mount.querySelector(".pxd-atlas");
  const canvas = root.querySelector(".pxd-atlas__canvas");
  const key = (k, target = doc.activeElement || doc.body, init = {}) => stub.dispatch(target, "keydown", { key: k, ...init });
  // What a browser would Tab through in the map: buttons and fields shown, not taken out of the tab order.
  const tabbables = () => root.querySelectorAll("button, input, textarea, select, [tabindex]").filter((el) => {
    if (el === root || el.disabled || el.hidden) return false;
    if (el.tabIndex === -1 || el.getAttribute?.("tabindex") === "-1") return false;
    for (let n = el; n && n !== root.parentElement; n = n.parentElement) if (n.style?.display === "none" || n.hidden) return false;
    return true;
  });
  return { stub, restore, doc, root, canvas, view, log, key, opener, board, roamBlock, tabbables };
}

test("Y3-1: Escape closes the map and gives the keyboard back to the button that opened it", () => {
  const t = setup();
  try {
    t.opener.focus();
    t.view.show({ level: null });
    t.stub.flushFrames();
    // The keyboard moves into the map (a key on the map, as a user would).
    t.root.focus();
    t.key("Escape", t.root);
    assert.deepEqual(t.log.at(-1), ["close"]);
    assert.equal(t.view.isOpen(), false);
    assert.equal(t.doc.activeElement === t.opener, true, `focus on ${t.doc.activeElement?.className || t.doc.activeElement?.tagName}`);
  } finally { t.restore(); }
});

test("Y3-1: Escape from the search field also gives the keyboard back to the opener", () => {
  const t = setup();
  try {
    t.opener.focus();
    t.view.show({ level: null });
    t.stub.flushFrames();
    const search = t.root.querySelector(".pxd-atlas__search");
    search.focus();
    t.key("Escape", search);
    assert.equal(t.view.isOpen(), false);
    assert.equal(t.doc.activeElement === t.opener, true);
  } finally { t.restore(); }
});

test("Y3-1: the opener is gone by then: the board root it sat in takes the keyboard, never the page", () => {
  const t = setup();
  try {
    t.opener.focus();
    t.view.show({ level: null });
    t.stub.flushFrames();
    t.opener.remove();
    t.root.focus();
    t.key("Escape", t.root);
    assert.equal(t.doc.activeElement === t.board, true, `focus on ${t.doc.activeElement?.className || t.doc.activeElement?.tagName}`);
  } finally { t.restore(); }
});

test("Y3-1: focus moved somewhere outside the map meanwhile (a Roam block): closing leaves it there", () => {
  const t = setup();
  try {
    t.opener.focus();
    t.view.show({ level: null });
    t.stub.flushFrames();
    t.roamBlock.focus();
    t.view.hide();
    assert.equal(t.doc.activeElement === t.roamBlock, true);
  } finally { t.restore(); }
});

test("Y3-1: Tab and Shift+Tab cycle inside the map's controls: past the last comes the first, before the first the last", () => {
  const t = setup();
  try {
    t.opener.focus();
    t.view.show({ level: null });
    t.stub.flushFrames();
    const list = t.tabbables();
    assert.ok(list.length >= 3, `the map has controls (${list.length})`);
    const first = list[0];
    const last = list[list.length - 1];
    last.focus();
    const fwd = t.key("Tab", last);
    assert.equal(fwd.defaultPrevented, true, "Tab on the last control is the map's");
    assert.equal(t.doc.activeElement === first, true, "wraps to the first control");
    const back = t.key("Tab", first, { shiftKey: true });
    assert.equal(back.defaultPrevented, true, "Shift+Tab on the first control is the map's");
    assert.equal(t.doc.activeElement === last, true, "wraps to the last control");
    // In the middle the browser moves the keyboard as usual.
    if (list.length > 2) {
      list[1].focus();
      assert.equal(t.key("Tab", list[1]).defaultPrevented, false);
    }
  } finally { t.restore(); }
});

test("Y3-1: Shift+Tab from the map itself (the tiles) goes to its last control, never to a Roam block behind it", () => {
  const t = setup();
  try {
    t.view.show({ level: null });
    t.stub.flushFrames();
    t.root.focus();
    const list = t.tabbables();
    const ev = t.key("Tab", t.root, { shiftKey: true });
    assert.equal(ev.defaultPrevented, true);
    assert.equal(t.doc.activeElement === list[list.length - 1], true);
    t.root.focus();
    const fwd = t.key("Tab", t.root);
    assert.equal(fwd.defaultPrevented, true);
    assert.equal(t.doc.activeElement === list[0], true);
    // The keyboard on the page body while the map is open: Tab lands in the map too.
    t.doc.activeElement = t.doc.body;
    t.key("Tab", t.doc.body, { shiftKey: true });
    assert.equal(t.root.contains(t.doc.activeElement), true);
  } finally { t.restore(); }
});

test("Y3-1: Tab is left alone once the map is closed", () => {
  const t = setup();
  try {
    t.opener.focus();
    t.view.show({ level: null });
    t.stub.flushFrames();
    t.view.hide();
    t.opener.focus();
    assert.equal(t.key("Tab", t.opener).defaultPrevented, false);
  } finally { t.restore(); }
});

test("Y3-2: Tab from a tile's menu closes the menu and leaves the keyboard on the map's tile, not the search field", () => {
  for (const shiftKey of [false, true]) {
    const t = setup();
    try {
      t.view.show({ level: null });
      t.stub.flushFrames();
      t.root.focus();
      t.key("ArrowRight", t.root);
      t.key("ContextMenu", t.root);
      assert.ok(t.root.querySelector(".pxd-atlas__menu"), "menu open");
      assert.match(String(t.doc.activeElement?.className || ""), /pxd-atlas__menu-item/);
      const ev = t.key("Tab", t.doc.activeElement, { shiftKey });
      assert.equal(Boolean(t.root.querySelector(".pxd-atlas__menu")), false, "menu closed");
      assert.equal(ev.defaultPrevented, true, "the Tab does not move on");
      assert.equal(t.doc.activeElement === t.root, true, "the map (its focused tile) has the keyboard");
      assert.notEqual(t.doc.activeElement, t.root.querySelector(".pxd-atlas__search"));
    } finally { t.restore(); }
  }
});

// R10 F1-5: opened with the mouse, the map used to leave the keyboard on the board's button behind it, so Tab walked
// the board's hidden controls (live: Tab went to the board's crumb).
test("F1-5: opening the map moves the keyboard into it; Tab stays inside; Esc gives it back to the opener", () => {
  const t = setup();
  try {
    const crumb = t.doc.createElement("button");
    crumb.className = "pxd-crumb";
    t.board.append(crumb);
    t.opener.focus();
    t.view.show({ level: null });
    t.stub.flushFrames();
    const a = t.doc.activeElement;
    assert.equal(Boolean(a && t.root.contains(a)), true, `focus on ${a?.className || a?.tagName}`);
    const ev = t.key("Tab", a);
    assert.equal(ev.defaultPrevented, true, "the map takes the Tab");
    assert.equal(t.root.contains(t.doc.activeElement), true, "the keyboard is still in the map");
    assert.notEqual(t.doc.activeElement, crumb);
    t.key("Escape", t.doc.activeElement);
    assert.equal(t.view.isOpen(), false);
    assert.equal(t.doc.activeElement === t.opener, true, "Esc gives the keyboard back to the opener");
  } finally { t.restore(); }
});

test("F1-5: a Tab from a control of the board behind the open map comes into the map", () => {
  const t = setup();
  try {
    t.opener.focus();
    t.view.show({ level: null });
    t.stub.flushFrames();
    // Something put the keyboard back on the board under the map.
    t.opener.focus();
    const ev = t.key("Tab", t.opener);
    assert.equal(ev.defaultPrevented, true);
    assert.equal(t.root.contains(t.doc.activeElement), true);
    // A Roam block outside that board keeps its own Tab (indent).
    t.roamBlock.focus();
    assert.equal(t.key("Tab", t.roamBlock).defaultPrevented, false);
  } finally { t.restore(); }
});
