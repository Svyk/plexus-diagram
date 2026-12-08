import assert from "node:assert/strict";
import test from "node:test";

import { createDomStub } from "./fixtures/dom-stub.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { createItemRenderer, pageEditWindowId } from "../src/view/cards.js";

function makePageHarness({ pageBlocks = [], api = {} } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const root = doc.createElement("div");
  root.className = "pxd-root";
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  root.append(sectionsLayer, itemsLayer);
  doc.body.append(root);

  const pageUid = "pxR6pg3";
  const cardUid = "pxR6crd";
  const host = {
    pageUid: () => pageUid,
    pageOutline: () => ({ uid: pageUid, exists: true, blocks: pageBlocks }),
    linkedRefs: () => [],
    watchPage: () => () => {},
    blockString: () => null,
    pullTree: () => [],
    pullBoard: () => null,
    openPage() {},
    renderString(el, str) {
      const span = doc.createElement("span");
      const inner = doc.createElement("span");
      inner.append(doc.createTextNode(String(str || "")));
      span.append(inner);
      el.append(span);
    },
    renderPage() {},
    renderBlock() {},
    unmount() {},
    api: { ui: { setBlockFocusAndSelection() {}, getFocusedBlock: () => null, ...api } },
  };

  const idleQueue = [];
  const timers = {
    idle(fn) { idleQueue.push(fn); return () => {}; },
    later(fn, ms) {
      const id = setTimeout(fn, ms);
      return () => clearTimeout(id);
    },
  };
  const r = createItemRenderer({ doc, host, session: {}, itemsLayer, sectionsLayer, timers });
  const board = buildBoard({
    ":block/uid": "boardL2A",
    ":block/string": "{{[[diagram]]:L2A}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [{
      ":block/uid": cardUid,
      ":block/string": "[[Page Three]]",
      ":block/order": 0,
      ":block/props": { ":plexus": { ":x": 40, ":y": 40, ":w": 320, ":h": 240 } },
      ":block/children": [],
    }],
  });
  r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
  r.setLod("detail", 1);
  r.scheduleContent({ visibleRect: { x: -10000, y: -10000, w: 20000, h: 20000 }, zoom: 1, tier: "detail" });
  let guard = 0;
  while (idleQueue.length && guard++ < 100) idleQueue.shift()({ timeRemaining: () => 1000, didTimeout: false });
  return {
    stub,
    doc,
    host,
    r,
    uid: cardUid,
    pageUid,
    shell: () => r.shellOf(cardUid),
    done() {
      r.dispose();
      restore();
    },
  };
}

async function settlePromise(stub, promise, maxRounds = 40) {
  let done = false;
  let value;
  let err;
  let failed = false;
  promise.then((v) => { done = true; value = v; }, (e) => { done = true; failed = true; err = e; });
  for (let i = 0; i < maxRounds && !done; i += 1) {
    stub.flushFrames();
    await new Promise((res) => setTimeout(res, 2));
  }
  if (failed) throw err;
  assert.equal(done, true, "promise should settle");
  return value;
}

test("L2A-1: pageEditWindowId returns the full Roam window-id before -<rowUid>, even when the id contains -body-outline-", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const editor = stub.document.createElement("div");
    const viewDiv = stub.document.createElement("div");
    viewDiv.className = "rm-block__input rm-block__input--view";
    viewDiv.id = "block-input-6sW6Rit-body-outline-pxR6pg3-pxR6p3";
    editor.append(viewDiv);
    assert.equal(pageEditWindowId(editor, "pxR6p3"), "6sW6Rit-body-outline-pxR6pg3");
    assert.equal(pageEditWindowId(editor), "6sW6Rit", "without rowUid, legacy -body- fallback still works");

    const rpEditor = stub.document.createElement("div");
    const rpView = stub.document.createElement("div");
    rpView.className = "rm-block__input rm-block__input--view";
    rpView.id = "block-input-render-page-path-pxR6pg3-uuid42-pxR6p3";
    rpEditor.append(rpView);
    assert.equal(pageEditWindowId(rpEditor, "pxR6p3"), "render-page-path-pxR6pg3-uuid42");
  } finally {
    restore();
  }
});

test("L2A-1: page-card one-click edit computes offset before swap, applies after focus, survives post-focusin reset to 0, and syncs Roam selection", async () => {
  const events = [];
  let focusedBlock = null;
  const h = makePageHarness({
    pageBlocks: [
      { uid: "pxR6p1", string: "Child one of the page", children: [] },
      { uid: "pxR6p3", string: "Child three of the page", children: [] },
    ],
    api: {
      getFocusedBlock: () => focusedBlock,
      setBlockFocusAndSelection(arg) {
        events.push({ type: "setBlockFocusAndSelection", arg });
      },
    },
  });
  try {
    const card = h.shell();
    const row3 = card.querySelector('[data-pxd-row="pxR6p3"]');
    assert.ok(row3);
    const textNode = row3.querySelector(".pxd-block__text span span").firstChild;
    assert.equal(textNode.textContent, "Child three of the page");

    let caretQueries = 0;
    h.doc.caretPositionFromPoint = (x, y) => {
      caretQueries += 1;
      events.push({ type: "caretPositionFromPoint", x, y, stillConnected: row3.isConnected });
      return { offsetNode: textNode, offset: 9 };
    };

    // No window.event, no pointerdown pagePointer: enterEdit receives opts.client from pointerup.
    let mountedTa = null;
    let clickedX = null;
    h.host.renderPage = (el) => {
      events.push({ type: "renderPage" });
      const viewDiv = h.doc.createElement("div");
      viewDiv.className = "rm-block__input rm-block__input--view";
      viewDiv.id = "block-input-6sW6Rit-body-outline-pxR6pg3-pxR6p3";
      viewDiv.getBoundingClientRect = () => ({ left: 20, top: 80, width: 200, height: 20, right: 220, bottom: 100 });
      viewDiv.addEventListener("mousedown", (ev) => {
        clickedX = ev.clientX;
        events.push({ type: "viewMouseDown", clientX: ev.clientX });
        const ta = h.doc.createElement("textarea");
        ta.className = "rm-block__input";
        ta.id = "block-input-render-page-live-pxR6p3";
        ta.value = "Child three of the page";
        ta.selectionStart = 0;
        ta.selectionEnd = 0;
        ta.setSelectionRange = (s, e) => {
          events.push({ type: "setSelectionRange", start: s, end: e });
          ta.selectionStart = s;
          ta.selectionEnd = e;
        };
        viewDiv.parentElement.insertBefore(ta, viewDiv);
        viewDiv.remove();
        h.doc.activeElement = ta;
        focusedBlock = { "block-uid": "pxR6p3", "window-id": "render-page-live" };
        mountedTa = ta;
        // Fire focusin (as browser does on ta.focus()), then simulate Roam resetting selection to 0 afterwards!
        h.stub.dispatch(ta, "focusin", {});
        h.stub.window.requestAnimationFrame(() => {
          ta.selectionStart = 0;
          ta.selectionEnd = 0;
          events.push({ type: "roamResetToZero" });
        });
      });
      el.append(viewDiv);
    };

    const ok = await settlePromise(h.stub, h.r.enterEdit(h.uid, { row: "pxR6p3", client: { x: 96, y: 88 } }));
    assert.equal(ok, true);
    for (let i = 0; i < 6; i += 1) {
      h.stub.flushFrames();
      await new Promise((res) => setTimeout(res, 15));
    }

    assert.equal(caretQueries, 1, "offset read from static row via opts.client");
    const caretIdx = events.findIndex((e) => e.type === "caretPositionFromPoint");
    const renderIdx = events.findIndex((e) => e.type === "renderPage");
    assert.ok(caretIdx >= 0 && caretIdx < renderIdx, "offset computed BEFORE renderPage swap");
    assert.equal(events[caretIdx].stillConnected, true, "static row was still connected when offset was computed");
    assert.equal(clickedX, 96, "fallback click preserves click X inside the row instead of forcing rect.left + 2");

    const focusCalls = events.filter((e) => e.type === "setBlockFocusAndSelection");
    assert.ok(focusCalls.length >= 2, "setBlockFocusAndSelection called before focus and synced after Roam focused");
    assert.equal(focusCalls[0].arg.location["window-id"], "6sW6Rit-body-outline-pxR6pg3");
    assert.deepEqual(focusCalls[0].arg.selection, { start: 9, end: 9 });
    assert.equal(focusCalls.at(-1).arg.location["window-id"], "render-page-live");
    assert.deepEqual(focusCalls.at(-1).arg.selection, { start: 9, end: 9 });

    assert.ok(mountedTa, "textarea mounted");
    assert.equal(mountedTa.selectionStart, 9, "caret survives Roam post-focusin reset to 0");
    assert.equal(mountedTa.selectionEnd, 9);

    await settlePromise(h.stub, h.r.exitEdit({ silent: true }));
  } finally {
    h.done();
  }
});

test("L2A-1: when setBlockFocusAndSelection lands focus and Roam resets selection to 0 on next frame, caret is restored unless user typed", async () => {
  const h = makePageHarness({
    pageBlocks: [
      { uid: "pxR6p3", string: "Child three of the page", children: [] },
    ],
  });
  try {
    const card = h.shell();
    const row3 = card.querySelector('[data-pxd-row="pxR6p3"]');
    const textNode = row3.querySelector(".pxd-block__text span span").firstChild;
    h.doc.caretPositionFromPoint = () => ({ offsetNode: textNode, offset: 11 });

    let ta = null;
    h.host.api.ui.setBlockFocusAndSelection = ({ location, selection }) => {
      const editor = card.querySelector(".pxd-page-edit");
      const view = editor.querySelector(".rm-block__input");
      if (!ta && view) {
        ta = h.doc.createElement("textarea");
        ta.className = "rm-block__input";
        ta.id = `block-input-${location["window-id"]}-${location["block-uid"]}`;
        ta.value = "Child three of the page";
        ta.selectionStart = selection.start;
        ta.selectionEnd = selection.end;
        ta.setSelectionRange = (s, e) => { ta.selectionStart = s; ta.selectionEnd = e; };
        view.parentElement.insertBefore(ta, view);
        view.remove();
        h.doc.activeElement = ta;
        // Simulate Roam resetting selection to 0 on the next animation frame after focus lands.
        h.stub.window.requestAnimationFrame(() => {
          ta.selectionStart = 0;
          ta.selectionEnd = 0;
        });
      }
    };
    h.host.renderPage = (el) => {
      const view = h.doc.createElement("div");
      view.className = "rm-block__input rm-block__input--view";
      view.id = "block-input-winA-body-outline-pxR6pg3-pxR6p3";
      el.append(view);
    };

    h.stub.dispatch(row3, "pointerdown", { button: 0, clientX: 110, clientY: 88 });
    const ok = await settlePromise(h.stub, h.r.enterEdit(h.uid, { row: "pxR6p3" }));
    assert.equal(ok, true);
    for (let i = 0; i < 6; i += 1) {
      h.stub.flushFrames();
      await new Promise((res) => setTimeout(res, 15));
    }
    assert.ok(ta);
    assert.equal(ta.selectionStart, 11, "caret restored to 11 after post-focus reset to 0");
    assert.equal(ta.selectionEnd, 11);

    // User arrow key moves caret: subsequent settle timer must not override user movement.
    ta.selectionStart = 5;
    ta.selectionEnd = 5;
    h.stub.dispatch(ta, "keydown", { key: "ArrowLeft" });
    await new Promise((res) => setTimeout(res, 70));
    h.stub.flushFrames();
    assert.equal(ta.selectionStart, 5);

    await settlePromise(h.stub, h.r.exitEdit({ silent: true }));
  } finally {
    h.done();
  }
});
