import assert from "node:assert/strict";
import test from "node:test";

import { createHost } from "../src/host/roam.js";
import { PANEL_WIDTH_MIN } from "../src/model/info.js";
import { MIN_CANVAS_WIDTH, PANEL_GAP, RAIL_SPACE } from "../src/model/panel-nav.js";
import { readPaneKey } from "../src/model/pdf.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

const q = (root, sel) => root.querySelector(sel);

function mountBoard({
  width = 1440,
  height = 800,
  fullscreen = true,
  readStoredWidth = null,
  controlsPosition = "rail",
  tooltipDelay = "instant",
  children = null,
  hostExtra = null,
  wrapInRmBlock = false,
} = {}) {
  resetSessions();
  const stub = createDomStub({ width, height });
  const restoreDom = stub.install();
  const prevRO = globalThis.ResizeObserver;
  const roCbs = [];
  globalThis.ResizeObserver = class {
    constructor(cb) { this.cb = cb; }
    observe(target) { roCbs.push({ cb: this.cb, target }); }
    disconnect() {}
  };
  const fake = createFakeRoam();
  const graph = "g-l3b";
  if (readStoredWidth != null) {
    globalThis.localStorage.setItem(readPaneKey(graph), String(readStoredWidth));
  }
  const baseHost = { ...createHost({ api: fake.api, storage: globalThis.localStorage, graph }), graph };
  const host = hostExtra ? { ...baseHost, ...hostExtra } : baseHost;
  fake.seedBoard({
    uid: "boardL3B1",
    props: { plexus: { v: 2 } },
    children: children || [
      { uid: "cardL3B01", string: "Alpha #focus", props: { plexus: { x: 40, y: 40, w: 200, h: 100 } } },
      { uid: "pdfL3B001", string: "{{[[pdf]]: https://example.com/paper.pdf}}", props: { plexus: { x: 300, y: 40, w: 200, h: 140 } } },
    ],
  });
  const session = acquireSession("boardL3B1", { host, linkDelay: 0 });
  fake.clearLog();
  const mountEl = stub.document.createElement("div");
  if (wrapInRmBlock) {
    const rmWrap = stub.document.createElement("div");
    rmWrap.className = "rm-block__input rm-block-text";
    rmWrap.append(mountEl);
    stub.document.body.append(rmWrap);
  } else {
    stub.document.body.append(mountEl);
  }
  const settings = { "controls-position": controlsPosition, "tooltip-delay": tooltipDelay };
  let fs = fullscreen;
  const view = mountBoardView({
    doc: stub.document,
    mountEl,
    session,
    host,
    fullscreen,
    onToggleFullscreen: () => { fs = !fs; },
    settings: { get: (k) => settings[k] },
  });
  const triggerResize = (nextWidth, nextHeight = height) => {
    view.root._rect = { left: 0, top: 0, width: nextWidth, height: nextHeight, right: nextWidth, bottom: nextHeight, x: 0, y: 0 };
    for (const entry of [...roCbs]) {
      if (entry.target === view.root) entry.cb([]);
    }
    stub.flushFrames();
  };
  triggerResize(width, height);
  const openReader = () => {
    for (let i = 0; i < 20 && !q(view.root, '.pxd-item[data-uid="pdfL3B001"] .pxd-pdf-open'); i += 1) {
      stub.flushFrames();
      stub.flushIdle();
    }
    const btn = q(view.root, '.pxd-item[data-uid="pdfL3B001"] .pxd-pdf-open');
    assert.ok(btn, "PDF Open reader button mounted");
    btn.click();
    stub.flushFrames();
  };
  const cleanup = () => {
    view.dispose();
    resetSessions();
    globalThis.ResizeObserver = prevRO;
    restoreDom();
  };
  return { stub, fake, host, graph, session, view, root: view.root, triggerResize, openReader, isFullscreen: () => fs, cleanup };
}

test("L3B-1: reader splitter drag moves pane live (+100 then -100) and persists width with panel closed and open", (t) => {
  const f = mountBoard({ width: 1440, height: 800, fullscreen: true, readStoredWidth: 700 });
  t.after(f.cleanup);
  f.openReader();
  const pane = q(f.root, ".pxd-read");
  const split = q(f.root, ".pxd-read__split");
  assert.ok(pane && split, "reader pane and splitter mounted");
  assert.equal(parseFloat(pane.style.width), 700, "starts at stored width 700");

  // Drag +100 (left: clientX 740 -> 640) with panel closed
  f.stub.dispatch(split, "pointerdown", { button: 0, clientX: 740 });
  f.stub.dispatch(f.root, "pointermove", { clientX: 690 });
  assert.equal(parseFloat(pane.style.width), 750, "mid-drag +50 moves pane live");
  f.stub.dispatch(f.root, "pointermove", { clientX: 640 });
  assert.equal(parseFloat(pane.style.width), 800, "mid-drag +100 moves pane live");
  f.stub.dispatch(f.root, "pointerup", { button: 0, clientX: 640 });
  assert.equal(parseFloat(pane.style.width), 800, "release keeps dragged width 800");
  assert.equal(Number(globalThis.localStorage.getItem(readPaneKey(f.graph))), 800, "stored width matches +100 release");

  // Drag -100 (right: clientX 640 -> 740) with panel closed
  f.stub.dispatch(split, "pointerdown", { button: 0, clientX: 640 });
  f.stub.dispatch(f.root, "pointermove", { clientX: 690 });
  assert.equal(parseFloat(pane.style.width), 750, "mid-drag -50 moves pane live");
  f.stub.dispatch(f.root, "pointermove", { clientX: 740 });
  assert.equal(parseFloat(pane.style.width), 700, "mid-drag -100 moves pane live");
  f.stub.dispatch(f.root, "pointerup", { button: 0, clientX: 740 });
  assert.equal(parseFloat(pane.style.width), 700, "release keeps dragged width 700");
  assert.equal(Number(globalThis.localStorage.getItem(readPaneKey(f.graph))), 700, "stored width matches -100 release");

  // With panel open: L2-B shrink-before-close still works, and splitter drag still moves live & persists
  q(f.root, ".pxd-toolbar__add").click();
  f.stub.flushFrames();
  const panelEl = q(f.root, ".pxd-panel");
  assert.equal(panelEl.style.display, "", "panel opens beside reader");
  const startWithPanel = parseFloat(pane.style.width);
  assert.ok(1440 - RAIL_SPACE - PANEL_GAP - parseFloat(panelEl.style.width) - startWithPanel >= MIN_CANVAS_WIDTH);

  f.stub.dispatch(split, "pointerdown", { button: 0, clientX: 740 });
  f.stub.dispatch(f.root, "pointermove", { clientX: 840 });
  assert.equal(parseFloat(pane.style.width), startWithPanel - 100, "drag -100 with panel open moves pane live");
  f.stub.dispatch(f.root, "pointerup", { button: 0, clientX: 840 });
  assert.equal(parseFloat(pane.style.width), startWithPanel - 100, "release with panel open keeps dragged width");
  assert.equal(Number(globalThis.localStorage.getItem(readPaneKey(f.graph))), startWithPanel - 100, "stored width matches release with panel open");

  // L2-B shrink-before-close still shrinks panel then reader when panel opens beside wide 960px reader
  const fWide = mountBoard({ width: 1440, height: 800, fullscreen: true, readStoredWidth: 960 });
  t.after(fWide.cleanup);
  fWide.openReader();
  q(fWide.root, ".pxd-toolbar__add").click();
  fWide.stub.flushFrames();
  const widePanel = q(fWide.root, ".pxd-panel");
  const widePane = q(fWide.root, ".pxd-read");
  assert.equal(widePanel.style.display, "", "wide reader + panel coexist");
  assert.equal(parseFloat(widePanel.style.width), PANEL_WIDTH_MIN, "panel shrinks to minimum");
  assert.ok(parseFloat(widePane.style.width) < 960, "reader shrinks to coexist");
  q(fWide.root, ".pxd-toolbar__add").click();
  fWide.stub.flushFrames();
  assert.equal(parseFloat(widePane.style.width), 960, "closing panel restores stored 960px width");
});
