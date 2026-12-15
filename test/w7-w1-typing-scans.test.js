// Speed Wave 7, W1-5: typing does no per-key or per-frame DOM scan it does not need.
import test from "node:test";
import assert from "node:assert/strict";

import { createDomStub } from "./fixtures/dom-stub.js";
import { noteSpeedFlags } from "../src/settings.js";
import { watchEditorMenus, editorMenuWalks } from "../src/view/editor-menus.js";

const box = (x, y, width, height) => ({ x, y, left: x, top: y, width, height, right: x + width, bottom: y + height });

const menuScene = () => {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const root = doc.createElement("div");
  root.className = "pxd-root";
  const textarea = doc.createElement("textarea");
  textarea.className = "rm-block__input";
  textarea._rect = box(100, 200, 180, 24);
  root.append(textarea);
  doc.body.append(root);
  return { stub, restore, doc, root, textarea };
};

// A keystroke changes the DOM somewhere (a char count, a re-rendered row), never adding a menu.
const typeFrames = (scene, frames) => {
  for (let i = 0; i < frames; i += 1) {
    const span = scene.doc.createElement("span");
    span.className = "pxd-typed";
    scene.root.append(span);
    scene.stub.flushMutations();
    scene.stub.flushFrames();
  }
};

test("menuWatch: ten typing frames with no menu walk the menu lists once, not ten times", () => {
  noteSpeedFlags(null);
  const scene = menuScene();
  try {
    const stop = watchEditorMenus(scene.doc, () => scene.textarea);
    try {
      const before = editorMenuWalks();
      typeFrames(scene, 10);
      assert.ok(editorMenuWalks() - before <= 1, `walks ${editorMenuWalks() - before}`);
    } finally {
      stop();
    }
  } finally {
    scene.restore();
  }
});

test("menuWatch off: the old path walks every frame", () => {
  noteSpeedFlags({ menuWatch: false });
  const scene = menuScene();
  try {
    const stop = watchEditorMenus(scene.doc, () => scene.textarea);
    try {
      const before = editorMenuWalks();
      typeFrames(scene, 10);
      assert.equal(editorMenuWalks() - before, 10);
    } finally {
      stop();
    }
  } finally {
    scene.restore();
    noteSpeedFlags(null);
  }
});

test("menuWatch: a menu added while typing is still pinned on the next frame, and follows the anchor", () => {
  noteSpeedFlags(null);
  const scene = menuScene();
  try {
    const stop = watchEditorMenus(scene.doc, () => scene.textarea);
    try {
      typeFrames(scene, 3);
      const wrap = scene.doc.createElement("div");
      const menu = scene.doc.createElement("div");
      menu.className = "rm-autocomplete__results";
      menu._rect = box(10, 10, 280, 80);
      wrap.append(menu);
      scene.doc.body.append(wrap);
      scene.stub.flushMutations();
      scene.stub.flushFrames();
      assert.equal(menu.style.position, "fixed");
      assert.equal(menu.style.left, "100px");
      assert.equal(menu.style.top, "226px");

      scene.textarea._rect = box(160, 240, 180, 24);
      scene.stub.flushFrames();
      assert.equal(menu.style.left, "160px");
      assert.equal(menu.style.top, "266px");

      // Closing the menu: walks stop again once a frame has seen it gone.
      wrap.remove();
      scene.stub.flushMutations();
      scene.stub.flushFrames();
      const before = editorMenuWalks();
      typeFrames(scene, 5);
      assert.equal(editorMenuWalks() - before, 0);
    } finally {
      stop();
    }
  } finally {
    scene.restore();
  }
});

test("menuWatch: the body observer is dropped when the edit loop stops", () => {
  noteSpeedFlags(null);
  const scene = menuScene();
  const seen = [];
  const Real = globalThis.MutationObserver;
  globalThis.MutationObserver = class extends Real {
    constructor(cb) { super(cb); seen.push(this); }
  };
  scene.stub.window.MutationObserver = globalThis.MutationObserver;
  try {
    const stop = watchEditorMenus(scene.doc, () => scene.textarea);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].active, true);
    stop();
    assert.equal(seen[0].active, false);
  } finally {
    globalThis.MutationObserver = Real;
    scene.restore();
  }
});

import { sidebarPdfDirty, sidebarPdfScans, syncSidebarPdf } from "../src/view/sidebar-pdf.js";

test("sidebarPdfDirty: with no right sidebar open, ten typing changes look up no sidebar list", () => {
  let classLookups = 0;
  let bar = null;
  const html = { classList: { contains: () => false, toggle() {}, remove() {} } };
  const doc = {
    documentElement: html,
    getElementById: (id) => (id === "right-sidebar" ? bar : null),
    getElementsByClassName: () => { classLookups += 1; return []; },
  };
  assert.equal(syncSidebarPdf(doc), false);
  const scans = sidebarPdfScans();
  const lookups = classLookups;
  const row = { nodeType: 1 };
  for (let i = 0; i < 10; i += 1) {
    const typed = { nodeType: 1, classList: { contains: () => false }, querySelector: () => null };
    assert.equal(sidebarPdfDirty([{ target: row, addedNodes: [typed], removedNodes: [] }], false, doc), false);
  }
  assert.equal(sidebarPdfScans() - scans, 0);
  assert.equal(classLookups - lookups, 0);

  // Opening the sidebar is still seen, and the next look reads the list again.
  bar = { id: "right-sidebar", nodeType: 1, classList: { contains: () => false }, contains: (n) => n === bar, matches: () => false, querySelector: () => null };
  assert.equal(sidebarPdfDirty([{ target: row, addedNodes: [bar], removedNodes: [] }], false, doc), true);
  assert.equal(sidebarPdfDirty([{ target: bar, addedNodes: [], removedNodes: [] }], false, doc), true);
  assert.ok(sidebarPdfScans() - scans >= 1);
});

test("sidebarPdfDirty: a wrapper that holds a new sidebar is seen", () => {
  const html = { classList: { contains: () => false, toggle() {}, remove() {} } };
  const doc = { documentElement: html, getElementById: () => null, getElementsByClassName: () => [] };
  syncSidebarPdf(doc);
  const wrap = { nodeType: 1, classList: { contains: () => false }, querySelector: (s) => (s.includes(".rm-right-sidebar") ? {} : null) };
  assert.equal(sidebarPdfDirty([{ target: { nodeType: 1 }, addedNodes: [wrap], removedNodes: [] }], false, doc), true);
});

import { floatOwnsKeys, markFloat } from "../src/view/float-surface.js";

test("floatOwnsKeys: a key does no querySelectorAll, and an open modal outside the root still owns it", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    let scans = 0;
    const real = doc.querySelectorAll.bind(doc);
    doc.querySelectorAll = (sel) => { scans += 1; return real(sel); };
    const root = doc.createElement("div");
    const input = doc.createElement("textarea");
    root.append(input);
    doc.body.append(root);
    for (let i = 0; i < 10; i += 1) assert.equal(floatOwnsKeys(root, input, input), false);
    assert.equal(scans, 0);

    const modal = markFloat(doc.createElement("div"), { modal: true });
    doc.body.append(modal);
    assert.equal(floatOwnsKeys(root, doc.body, doc.body), true);
    modal.remove();
    assert.equal(floatOwnsKeys(root, input, input), false);
    // A modal inside the root is the root's own overlay.
    const inner = markFloat(doc.createElement("div"), { modal: true });
    root.append(inner);
    assert.equal(floatOwnsKeys(root, input, input), false);
    inner.remove();
    assert.equal(scans, 0);
  } finally {
    restore();
  }
});

import { caretReadScheduler } from "../src/view/cards.js";

const caretRig = (afterPaint) => {
  const frames = [];
  const tasks = [];
  let inFrame = false;
  let reads = 0;
  let readsInFrame = 0;
  let pending = false;
  const read = () => { pending = false; reads += 1; if (inFrame) readsInFrame += 1; };
  const schedule = caretReadScheduler(read, {
    frame: (fn) => { frames.push(fn); },
    later: (fn) => { tasks.push(fn); },
    afterPaint: () => afterPaint,
  });
  // keepCaret's own guard: one scheduled read until it has run.
  const onKey = () => { if (pending) return; pending = true; schedule(); };
  const flushFrame = () => { inFrame = true; for (const fn of frames.splice(0)) fn(); inFrame = false; };
  const flushTasks = () => { for (const fn of tasks.splice(0)) fn(); };
  return { onKey, flushFrame, flushTasks, stats: () => ({ reads, readsInFrame }) };
};

test("caretFrameRead: ten key events in a frame are one caret read, made after paint, not inside the frame", () => {
  const rig = caretRig(true);
  for (let i = 0; i < 10; i += 1) rig.onKey();
  rig.flushFrame();
  assert.deepEqual(rig.stats(), { reads: 0, readsInFrame: 0 });
  rig.flushTasks();
  assert.deepEqual(rig.stats(), { reads: 1, readsInFrame: 0 });
  rig.onKey();
  rig.flushFrame();
  rig.flushTasks();
  assert.deepEqual(rig.stats(), { reads: 2, readsInFrame: 0 });
});

test("caretFrameRead off: the read runs inside the frame, as before", () => {
  const rig = caretRig(false);
  for (let i = 0; i < 10; i += 1) rig.onKey();
  rig.flushFrame();
  assert.deepEqual(rig.stats(), { reads: 1, readsInFrame: 1 });
});
