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

test("L3B-2: first PDF highlight updates reader without reopen, updates PDF card badge to 3, and hides Add highlights tooltip when picker opens", async (t) => {
  const watches = new Map();
  let pageCreated = false;
  let highlights = [];
  let coverInvalidated = 0;
  const pdfPageUid = "pdfPgNew1";
  const pdfPageTitle = "Untitled PDF - new1";

  const makeHlBlock = (uid, text, page = 1, type = "text") => ({
    uid,
    string: text,
    props: { ":pdf-highlight": { ":type": type, ":position": { ":boundingRect": { ":pageNumber": page } } } },
    children: [],
  });

  const f = mountBoard({
    width: 1440,
    height: 800,
    fullscreen: true,
    hostExtra: {
      pdfCover(_source, opts = null) {
        if (!pageCreated) {
          const out = { title: "paper.pdf", url: "https://example.com/paper.pdf", count: 0, pageUid: null };
          Object.defineProperty(out, "pageTitle", { value: "", enumerable: false });
          return out;
        }
        // Simulate stale cached index unless fresh or invalidated
        const count = (opts?.fresh || coverInvalidated > 0) ? highlights.length : Math.min(1, highlights.length);
        const out = { title: pdfPageTitle, url: "https://example.com/paper.pdf", count, pageUid: pdfPageUid };
        Object.defineProperty(out, "pageTitle", { value: pdfPageTitle, enumerable: false });
        return out;
      },
      invalidateCoverIndex() { coverInvalidated += 1; },
      pdfHighlightTree(pageUid) {
        if (!pageCreated || pageUid !== pdfPageUid) return [];
        return [{ uid: "dateBlk01", string: "[[December 8th, 2026]]", children: highlights }];
      },
      watchPage(title, cb) {
        watches.set(title, cb);
        return () => { if (watches.get(title) === cb) watches.delete(title); };
      },
    },
  });
  t.after(f.cleanup);

  f.openReader();
  const pane = q(f.root, ".pxd-read");
  const live = q(pane, ".pxd-read__live");
  const hlCount = q(pane, ".pxd-read__count");
  const cardHlBtn = q(f.root, '.pxd-item[data-uid="pdfL3B001"] .pxd-pdf-highlights');
  assert.ok(pane && live && hlCount && cardHlBtn, "reader and PDF card highlight button mounted");
  assert.equal(hlCount.textContent, "", "starts at 0 highlights");
  assert.equal(cardHlBtn.getAttribute("data-count"), "0", "card badge starts at 0");

  // 1. Roam creates the PDF page and first (area) highlight asynchronously (e.g. after PNG upload)
  //    and inserts .AreaHighlight inside .pxd-read__live — no mouseup on live.
  pageCreated = true;
  highlights = [makeHlBlock("hlUid0001", "![](https://firebasestorage.googleapis.com/crop1.png)", 1, "area")];
  const mark = f.stub.document.createElement("div");
  mark.className = "AreaHighlight";
  live.append(mark);
  f.stub.flushMutations();
  f.stub.flushTimers();
  f.stub.flushFrames();

  assert.equal(hlCount.textContent, "1", "reader updates to 1 highlight without reopen");
  assert.ok(watches.has(pdfPageTitle), "reader attaches watchPage to newly created Roam PDF page");
  assert.equal(cardHlBtn.getAttribute("data-count"), "1", "PDF card highlight badge updates to 1");

  // 2. Two more highlights arrive on the watched Roam PDF page -> total 3.
  highlights = [
    ...highlights,
    makeHlBlock("hlUid0002", "Second highlight text", 2),
    makeHlBlock("hlUid0003", "Third highlight text", 3),
  ];
  watches.get(pdfPageTitle)?.();
  f.stub.flushFrames();
  assert.equal(hlCount.textContent, "3", "reader updates to 3 highlights");
  assert.equal(cardHlBtn.getAttribute("data-count"), "3", "PDF card highlight badge updates to 3 (not stuck at 1)");
  assert.equal(cardHlBtn.querySelector(".pxd-pdf-highlights__count").textContent, "3");

  // 3. Hovering "Add highlights" shows tooltip; clicking it opens picker, sets aria-expanded="true",
  //    and hides the tooltip so it never stays beside the open picker.
  cardHlBtn.matches = () => true;
  f.stub.dispatch(cardHlBtn, "pointerover", { buttons: 0 });
  const tip = q(f.root, ".pxd-tooltip");
  assert.equal(tip.style.display, "", "tooltip shows on hover before opening picker");

  cardHlBtn.click();
  f.stub.flushFrames();
  const dlg = q(f.root, ".pxd-highlight-dialog");
  assert.ok(dlg, "Add highlights picker opened");
  assert.equal(cardHlBtn.getAttribute("aria-expanded"), "true", "button marks picker expanded");
  assert.equal(tip.style.display, "none", "tooltip hides when picker opens");

  // Re-hovering button while picker is open keeps tooltip hidden
  f.stub.dispatch(cardHlBtn, "pointerover", { buttons: 0 });
  assert.equal(tip.style.display, "none", "tooltip stays hidden while picker is open");

  // Closing picker restores aria-expanded="false"
  dlg.close();
  assert.equal(cardHlBtn.getAttribute("aria-expanded"), "false", "closing picker clears aria-expanded");
});

