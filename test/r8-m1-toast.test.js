// R8 M1-c: a toast at the bottom of the map or a board moves up clear of another extension's fixed bar
// (.plexus-portal.plexus-toolbar: z-index 1001, about 1133x39 at the bottom of the window). Made-up boards only.
import test from "node:test";
import assert from "node:assert/strict";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createAtlasView } from "../src/view/atlas-view.js";
import { createChrome } from "../src/view/chrome.js";
import { liftClearOfCovers } from "../src/view/toast-clear.js";

const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top });
const inside = (r, x, y) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;

// A bottom-anchored element `w`x`h` centred in a `vw`x`vh` window, `base` px above the bottom, plus its margin.
function placeBottom(node, { vw = 1400, vh = 900, w = 360, h = 40, base = 18 } = {}) {
  Object.defineProperty(node, "_rect", {
    configurable: true,
    get() {
      const lift = parseFloat(node.style.marginBottom) || 0;
      return rect(vw / 2 - w / 2, vh - base - lift - h, w, h);
    },
  });
}
// A foreign fixed bar over the bottom of the window, above everything at its pixels.
function foreignBar(stub, { vw = 1400, vh = 900, w = 1133, h = 39 } = {}) {
  const bar = stub.document.createElement("div");
  bar.className = "plexus-portal plexus-toolbar";
  bar._rect = rect(vw / 2 - w / 2, vh - h, w, h);
  stub.document.body.append(bar);
  return bar;
}
function hitTesting(stub, layers) {
  stub.document.elementsFromPoint = (x, y) => layers().filter((n) => n.isConnected !== false && inside(n.getBoundingClientRect(), x, y));
}
const lift = (node) => parseFloat(node.style.marginBottom) || 0;

test("M1-c: the toast lifts clear of a foreign bar, and stays put when nothing covers it", () => {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  try {
    const doc = stub.document;
    const toast = doc.createElement("div");
    doc.body.append(toast);
    placeBottom(toast);
    hitTesting(stub, () => [toast]);
    assert.equal(liftClearOfCovers(toast, doc), 0, "nothing over it: no lift");
    assert.equal(toast.style.marginBottom || "", "");
    const bar = foreignBar(stub);
    hitTesting(stub, () => [bar, toast]);
    liftClearOfCovers(toast, doc);
    assert.ok(toast.getBoundingClientRect().bottom <= bar.getBoundingClientRect().top - 4, "clear of the bar");
    assert.ok(lift(toast) < 60, "no further than needed");
    bar.remove();
    hitTesting(stub, () => [toast]);
    liftClearOfCovers(toast, doc);
    assert.equal(lift(toast), 0, "the bar gone: back down");
  } finally { restore(); }
});

test("M1-c: our own layers and a dialog-sized cover are not bars", () => {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  try {
    const doc = stub.document;
    const scope = doc.createElement("div");
    doc.body.append(scope);
    const toast = doc.createElement("div");
    scope.append(toast);
    placeBottom(toast);
    const menu = doc.createElement("div");
    scope.append(menu);
    menu._rect = rect(500, 700, 400, 200);
    hitTesting(stub, () => [menu, toast]);
    assert.equal(liftClearOfCovers(toast, doc, { scope }), 0, "a menu of ours");
    const dialog = doc.createElement("div");
    doc.body.append(dialog);
    dialog._rect = rect(100, 100, 1200, 800);
    hitTesting(stub, () => [dialog, toast]);
    assert.equal(liftClearOfCovers(toast, doc, { scope }), 0, "a dialog");
  } finally { restore(); }
});

test("M1-c: a board's toast lifts clear of the bar on show and when the window changes size", () => {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  try {
    const doc = stub.document;
    const root = doc.createElement("div");
    root.className = "pxd-root";
    doc.body.append(root);
    const chrome = createChrome({ doc, root, settings: {}, timers: { later: () => () => {}, frame: () => () => {} } });
    const toast = chrome.toast.el;
    placeBottom(toast, { base: 16 });
    hitTesting(stub, () => [toast]);
    chrome.toast.show({ message: "Deleted 3 cards", action: { label: "Undo", run() {} } });
    assert.equal(lift(toast), 0);
    const bar = foreignBar(stub);
    hitTesting(stub, () => [bar, toast]);
    stub.dispatch(stub.window, "resize", {});
    assert.ok(toast.getBoundingClientRect().bottom <= bar.getBoundingClientRect().top - 4, "resize lifts it");
    chrome.toast.hide();
    toast.style.marginBottom = "";
    chrome.toast.show({ message: "Deleted 1 card", action: { label: "Undo", run() {} } });
    assert.ok(toast.getBoundingClientRect().bottom <= bar.getBoundingClientRect().top - 4, "show lifts it");
    chrome.dispose();
  } finally { restore(); }
});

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



test("M1-c: the map's toast lifts clear of the bar on show and when the map changes size", () => {
  const t = setup(family(4, { grand: false }));
  try {
    t.view.show({ level: "Garden" });
    t.stub.flushFrames();
    const toastEl = t.root.querySelector(".pxd-atlas__toast");
    placeBottom(toastEl);
    const bar = foreignBar(t.stub);
    hitTesting(t.stub, () => [bar, toastEl]);
    t.view.toast({ message: 'Deleted "A" (3 blocks)', ms: 12000, keep: true, action: { label: "Undo", run() {} } });
    assert.ok(toastEl.getBoundingClientRect().bottom <= bar.getBoundingClientRect().top - 4, "show lifts it");
    bar.remove();
    hitTesting(t.stub, () => [toastEl]);
    t.setInsets({ top: 40, right: 300, bottom: 0, left: 0 });
    assert.equal(lift(toastEl), 0, "the bar gone: back down on resize");
  } finally { t.restore(); }
});
