import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createHost } from "../src/host/roam.js";
import { snapImageRect } from "../src/model/image-aspect.js";
import { PANEL_WIDTH_MIN } from "../src/model/info.js";
import { MIN_CANVAS_WIDTH, PANEL_GAP, RAIL_SPACE } from "../src/model/panel-nav.js";
import { readPaneKey } from "../src/model/pdf.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createChrome } from "../src/view/chrome.js";
import { createTooltip } from "../src/view/tooltip.js";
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
    version: "3.55.0",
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

test("L3B-3: context toolbar hover strip clears top and bottom ports on regular, table, and page cards (above and below)", (t) => {
  const extCss = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8");
  const pageCss = readFileSync(new URL("../src/css/page-card.css", import.meta.url), "utf8");
  const ctxCss = readFileSync(new URL("../src/css/ctx-toolbar.css", import.meta.url), "utf8");

  const PORT_R = 6; // 12px port centred at top offset (margin-top: -6px)
  const stdBottomOffset = Number(/\.pxd-port--bottom\s*\{[^}]*top:\s*calc\(100%\s*\+\s*(\d+(?:\.\d+)?)px/.exec(extCss)?.[1]);
  const pageBottomOffset = Number(/\.pxd-item--page\s+\.pxd-port\.pxd-port--bottom\s*\{[^}]*top:\s*calc\(100%\s*\+\s*(\d+(?:\.\d+)?)px/.exec(pageCss)?.[1]);
  assert.ok(Number.isFinite(stdBottomOffset) && stdBottomOffset >= 10, `std bottom port offset ${stdBottomOffset}`);
  assert.ok(Number.isFinite(pageBottomOffset) && pageBottomOffset >= 12, `page bottom port offset ${pageBottomOffset}`);

  const baseBridgeH = Number(/\.pxd-root \.pxd-ctx::before,\s*\.pxd-root \.pxd-ctx::after\s*\{[^}]*height:\s*(\d+(?:\.\d+)?)px/.exec(ctxCss)?.[1]);
  const belowOverrideMatch = /\.pxd-root \.pxd-ctx\.pxd-ctx--below::before\s*\{[^}]*height:\s*(\d+(?:\.\d+)?)px/.exec(ctxCss);
  const belowBridgeH = belowOverrideMatch ? Number(belowOverrideMatch[1]) : baseBridgeH;
  assert.ok(belowBridgeH > 0, "hover bridge above below-toolbar remains reachable (> 0px)");

  const stub = createDomStub({ width: 1200, height: 900 });
  const restore = stub.install();
  t.after(restore);
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  root._rect = { left: 0, top: 0, right: 1200, bottom: 900, width: 1200, height: 900, x: 0, y: 0 };
  stub.document.body.append(root);
  const chrome = createChrome({ doc: stub.document, root, version: "3.55.0", settings: {}, timers: { later: () => () => {}, frame: () => () => {} }, on: {} });
  const ctx = q(root, ".pxd-ctx");
  ctx._rect = { left: 0, top: 0, right: 320, bottom: 36, width: 320, height: 36, x: 0, y: 0 };

  const cards = [
    { label: "regular", kind: "note", bottomPortBottom: stdBottomOffset + PORT_R },
    { label: "table", kind: "table", bottomPortBottom: stdBottomOffset + PORT_R },
    { label: "page", kind: "page", bottomPortBottom: pageBottomOffset + PORT_R },
  ];

  for (const spec of cards) {
    // Above card: ::after bridge must stop above top port (card.y - 6)
    const mid = { x: 400, y: 300, w: 240, h: 160 };
    chrome.ctx.show("card", { kind: spec.kind }, () => ({ kind: "items", rect: mid }));
    const aboveTop = Number.parseFloat(ctx.style.top);
    assert.equal(ctx.classList.contains("pxd-ctx--below"), false, `${spec.label} bar placed above`);
    assert.ok(aboveTop + 36 + baseBridgeH <= mid.y - PORT_R, `${spec.label} above bridge clears top port`);

    // Below card (near top edge): ::before bridge must stop strictly below the bottom port
    const high = { x: 400, y: 20, w: 240, h: 120 };
    chrome.ctx.show("card", { kind: spec.kind }, () => ({ kind: "items", rect: high }));
    const belowTop = Number.parseFloat(ctx.style.top);
    assert.equal(ctx.classList.contains("pxd-ctx--below"), true, `${spec.label} bar placed below`);
    const bridgeTop = belowTop - belowBridgeH;
    const portBottom = high.y + high.h + spec.bottomPortBottom;
    assert.ok(
      bridgeTop > portBottom,
      `${spec.label} below-bar ::before top (${bridgeTop}) must clear bottom port bottom (${portBottom})`,
    );
  }
});

test("L3B-4: Escape closes the Tag lens first and keeps fullscreen; a second Escape continues the normal Escape chain", (t) => {
  const f = mountBoard({ width: 1440, height: 800, fullscreen: true });
  t.after(f.cleanup);

  const lensBtn = q(f.root, ".pxd-toolbar__lens");
  const lensPop = q(f.root, ".pxd-lens");
  assert.ok(lensBtn && lensPop, "Tag lens button and popover exist");

  // Select a card so we can also verify the second Escape continues the normal Escape chain (clear selection -> leave fullscreen)
  f.view.controller.select(["cardL3B01"]);
  f.stub.flushFrames();

  lensBtn.click();
  assert.equal(lensPop.style.display, "", "Tag lens opens");
  assert.equal(lensBtn.getAttribute("aria-expanded"), "true");

  // 1st Escape: closes Tag lens, keeps fullscreen and keeps card selection
  const cardShell = q(f.root, '.pxd-item[data-uid="cardL3B01"]');
  const ev1 = f.stub.dispatch(f.stub.window, "keydown", { key: "Escape" });
  assert.equal(ev1.defaultPrevented, true, "1st Escape consumed by Tag lens");
  assert.equal(lensPop.style.display, "none", "Tag lens closes on 1st Escape");
  assert.equal(lensBtn.getAttribute("aria-expanded"), "false");
  assert.equal(f.isFullscreen(), true, "fullscreen is kept when Escape closes Tag lens");
  assert.equal(cardShell.classList.contains("pxd-item--selected"), true, "card selection stays intact after closing lens");

  // 2nd Escape: continues normal Escape chain (clears card selection, still keeps fullscreen)
  f.stub.dispatch(f.stub.window, "keydown", { key: "Escape" });
  f.stub.flushFrames();
  assert.equal(cardShell.classList.contains("pxd-item--selected"), false, "2nd Escape clears card selection");
  assert.equal(f.isFullscreen(), true, "still in fullscreen after clearing selection");

  // Reopen Tag lens with no selection: 1st Escape closes lens and keeps fullscreen
  lensBtn.click();
  assert.equal(lensPop.style.display, "", "Tag lens reopens");
  f.stub.dispatch(f.stub.window, "keydown", { key: "Escape" });
  assert.equal(lensPop.style.display, "none", "Tag lens closes on Escape with no selection");
  assert.equal(f.isFullscreen(), true, "fullscreen is kept when Escape closes Tag lens with no selection");
});

test("L3B-5: rail version badge fits full version inside 40px rail and exposes version in tooltip / native title fallback (light & dark)", (t) => {
  const railCss = readFileSync(new URL("../src/css/rail.css", import.meta.url), "utf8");
  const badgeRules = [...railCss.matchAll(/\.pxd-root \.pxd-rail \.pxd-rail__badge\s*\{([^}]*)\}/g)];
  const badgeRule = badgeRules.at(-1);
  assert.ok(badgeRule, "dedicated .pxd-rail__badge sizing rule exists in rail.css");
  const fontSize = Number(/font-size:\s*(\d+(?:\.\d+)?)px/.exec(badgeRule[1])?.[1]);
  assert.ok(Number.isFinite(fontSize) && fontSize <= 8, `rail badge font-size (${fontSize}px) must be <= 8px to fit v3.55.0`);

  for (const dark of [false, true]) {
    const f = mountBoard({ width: 1200, height: 600, fullscreen: false, controlsPosition: "rail", tooltipDelay: "instant" });
    t.after(f.cleanup);
    if (dark) {
      f.stub.document.body.classList.add("bp3-dark");
      f.root.classList.add("pxd-root--dark");
    }
    const badge = q(f.root, ".pxd-rail__badge");
    assert.ok(badge, "rail version badge exists");
    assert.equal(badge.getAttribute("data-tip-extra"), badge.textContent, "tooltip extra carries full version");
    badge.matches = () => true;
    f.stub.dispatch(badge, "pointerover", { buttons: 0 });
    const tip = q(f.root, ".pxd-tooltip");
    assert.equal(tip.style.display, "", `tooltip shows on hover (${dark ? "dark" : "light"})`);
    assert.equal(tip.querySelector(".pxd-tooltip__extra")?.textContent, badge.textContent, "tooltip displays full version");
  }

  // With tooltips off, hovering falls back to native title including the full version
  const stub = createDomStub({ width: 1200, height: 600 });
  const restore = stub.install();
  t.after(restore);
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  createChrome({ doc: stub.document, root, version: "3.55.0", settings: { get: () => undefined }, timers: { later: () => () => {}, frame: () => () => {} }, on: {} });
  const tipMod = createTooltip({ doc: stub.document, root, setting: (k) => (k === "tooltips" ? false : undefined) });
  t.after(() => tipMod.dispose());
  const badgeOff = q(root, ".pxd-rail__badge");
  assert.equal(badgeOff.textContent, "v3.55.0");
  assert.equal(badgeOff.getAttribute("data-tip-extra"), "v3.55.0");
  stub.dispatch(badgeOff, "pointerover", { buttons: 0 });
  assert.ok(badgeOff.title.includes("v3.55.0"), `native title fallback includes full version (got: ${badgeOff.title})`);
});

test("L3B-6: Cmd+Option+\\ toggles panel closed on second press even while panel search input has focus inside a Roam .rm-block__input host", (t) => {
  const f = mountBoard({ width: 1440, height: 800, fullscreen: true, wrapInRmBlock: true });
  t.after(f.cleanup);

  const panelEl = q(f.root, ".pxd-panel");
  const searchInput = q(f.root, ".pxd-panel__input");
  assert.ok(panelEl && searchInput, "panel and search input exist");
  assert.equal(panelEl.style.display, "none", "panel starts closed");

  // 1st press with focus on board root -> opens panel and focuses search input
  f.root.focus();
  const ev1 = f.stub.dispatch(f.stub.window, "keydown", { key: "\\", code: "Backslash", metaKey: true, altKey: true });
  assert.equal(ev1.defaultPrevented, true, "1st Cmd+Option+\\ consumed");
  assert.equal(panelEl.style.display, "", "panel opens on 1st press");
  assert.equal(f.stub.document.activeElement, searchInput, "panel search input is focused");

  // 2nd press directly targeting the focused search input (macOS sends key: "«", code: "Backslash") -> must close panel
  const ev2 = f.stub.dispatch(searchInput, "keydown", { key: "«", code: "Backslash", metaKey: true, altKey: true });
  assert.equal(ev2.defaultPrevented, true, "2nd Cmd+Option+\\ consumed from search input");
  assert.equal(panelEl.style.display, "none", "panel closes on 2nd press from inside its own search field");

  // Reopen and verify a nested Roam editor inside .pxd-panel__info-mount is NOT hijacked
  f.root.focus();
  f.stub.dispatch(f.stub.window, "keydown", { key: "\\", code: "Backslash", metaKey: true, altKey: true });
  assert.equal(panelEl.style.display, "", "panel reopens");
  const infoMount = f.stub.document.createElement("div");
  infoMount.className = "pxd-panel__info-mount";
  const roamTa = f.stub.document.createElement("textarea");
  roamTa.className = "rm-block-input";
  infoMount.append(roamTa);
  panelEl.append(infoMount);
  roamTa.focus();
  const evEdit = f.stub.dispatch(roamTa, "keydown", { key: "\\", code: "Backslash", metaKey: true, altKey: true });
  assert.equal(evEdit.defaultPrevented, false, "Cmd+Option+\\ inside embedded Roam editor is not hijacked");
  assert.equal(panelEl.style.display, "", "panel stays open when editing a Roam block inside Info");
});

test("L3B-7: image corner resize follows projection live and snaps to picture ratio on release with zero letterbox", async (t) => {
  const ratio = 960 / 594; // 1.61616... (live fixture)
  const f = mountBoard({
    width: 1440,
    height: 800,
    fullscreen: true,
    children: [
      { uid: "imgL3B001", string: "![](https://files.test/photo.png)", props: { plexus: { x: 40, y: 40, w: 320, h: 240 } } },
    ],
    hostExtra: {
      renderString(node, text) {
        if (text.includes("photo.png")) {
          const wrap = f.stub.document.createElement("span");
          wrap.className = "rm-inline-img__resize react-resizable";
          const img = f.stub.document.createElement("img");
          img.className = "rm-inline-img";
          img.naturalWidth = 960;
          img.naturalHeight = 594;
          img.complete = true;
          wrap.append(img);
          node.append(wrap);
          return;
        }
        node.textContent = text;
      },
    },
  });
  t.after(f.cleanup);
  for (let i = 0; i < 4; i += 1) {
    f.stub.flushFrames();
    f.stub.flushIdle();
  }
  const shell = q(f.root, '.pxd-item[data-uid="imgL3B001"]');
  assert.ok(shell, "image card shell mounted");

  const start = { x: 360, y: 280 };
  const end = { x: 440, y: 360 }; // (+80, +80)
  f.view.controller.handle({ type: "pointerdown", button: 0, pointerId: 1, screen: start, world: start, target: { kind: "grip", uid: "imgL3B001", part: "corner" } });
  f.view.controller.handle({ type: "pointermove", pointerId: 1, screen: end, world: end, target: { kind: "canvas" } });

  // Mid-drag: still follows L2-A projection smoothly (no jump)
  const projT = (80 * ratio + 80) / (ratio * ratio + 1);
  const wantW = Math.round(320 + projT * ratio);
  const wantDragH = Math.round(240 + projT);
  assert.equal(parseFloat(shell.style.width), wantW, "mid-drag width follows projection");
  assert.equal(parseFloat(shell.style.height), wantDragH, "mid-drag height follows projection");

  // On release: snaps height to picture ratio + 2px chrome so no ~41px letterbox remains
  f.view.controller.handle({ type: "pointerup", button: 0, pointerId: 1, screen: end, world: end, target: { kind: "canvas" } });
  await new Promise((r) => setTimeout(r, 10));
  f.stub.flushFrames();

  const item = f.session.board.items.get("imgL3B001");
  const expectedH = Math.round((wantW - 2) / ratio + 2);
  assert.equal(item.w, wantW, `release keeps width ${wantW}`);
  assert.equal(item.h, expectedH, `release snaps height to ${expectedH} (zero letterbox, not ${wantDragH})`);
  assert.ok(Math.abs((item.w - 2) / (item.h - 2) - ratio) < 0.01, "inner aspect matches natural picture ratio");

  // Pure snapImageRect checks: portrait pillarbox trims width without exploding height; exact ratio stays put
  assert.deepEqual(snapImageRect({ w: 400, h: 300 }, { ratio: 0.5, chromeX: 2, chromeY: 2 }, { minW: 120, minH: 80 }), { w: 151, h: 300 });
  assert.deepEqual(snapImageRect({ w: 470, h: 236 }, { ratio: 2, chromeX: 2, chromeY: 2 }, { minW: 120, minH: 80 }), { w: 470, h: 236 });
});

test("L3B-8: card context toolbar appears on first selection even when an animation frame fires between pointerdown and pointerup", (t) => {
  const f = mountBoard({ width: 1440, height: 800, fullscreen: true });
  t.after(f.cleanup);

  const ctx = q(f.root, ".pxd-ctx");
  assert.ok(ctx, "context toolbar element exists");
  assert.equal(ctx.style.display, "none", "starts hidden with nothing selected");

  // 1. Click unselected card where rAF fires mid-press (straddling a 16ms vsync boundary)
  const pt = { x: 100, y: 80 };
  f.view.controller.handle({ type: "pointerdown", button: 0, pointerId: 1, screen: pt, world: pt, target: { kind: "item", uid: "cardL3B01", part: "body" } });
  // Animation frame runs while button is held down (gesturing === true): hides ctx and clears dirty.selection
  f.stub.flushFrames();
  assert.equal(ctx.style.display, "none", "ctx stays hidden while gesturing");

  // Release at same point (no drag movement)
  f.view.controller.handle({ type: "pointerup", button: 0, pointerId: 1, screen: pt, world: pt, target: { kind: "item", uid: "cardL3B01", part: "body" } });
  f.stub.flushFrames();
  f.stub.flushTimers();
  f.stub.flushFrames();

  assert.equal(ctx.style.display, "", "context toolbar appears after first-selection click spanning a frame");

  // 2. Clicking the already-selected card (with one-click edit off) across a frame restores the context toolbar too
  f.view.controller.handle({ type: "pointerdown", button: 0, pointerId: 2, screen: pt, world: pt, target: { kind: "item", uid: "cardL3B01", part: "header" } });
  f.stub.flushFrames();
  f.view.controller.handle({ type: "pointerup", button: 0, pointerId: 2, screen: pt, world: pt, target: { kind: "item", uid: "cardL3B01", part: "header" } });
  f.stub.flushFrames();
  f.stub.flushTimers();
  f.stub.flushFrames();

  assert.equal(ctx.style.display, "", "context toolbar stays visible after re-clicking selected card across a frame");
});







