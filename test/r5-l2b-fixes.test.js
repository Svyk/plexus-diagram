import assert from "node:assert/strict";
import test from "node:test";

import { readCss } from "../build.mjs";
import { createAtlasShell } from "../src/atlas-shell.js";
import { createHost } from "../src/host/roam.js";
import { createAtlasIndex, displayName as indexDisplayName } from "../src/model/atlas-index.js";
import { displayName as layoutDisplayName, layoutAtlas } from "../src/model/atlas-layout.js";
import { crumbBoardName } from "../src/model/crumbs.js";
import { PANEL_WIDTH_MIN } from "../src/model/info.js";
import { MIN_CANVAS_WIDTH, PANEL_GAP, panelShedPlan, RAIL_SPACE } from "../src/model/panel-nav.js";
import { readPaneKey } from "../src/model/pdf.js";
import { contrast, deriveTheme } from "../src/model/theme-colors.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { drawAtlas } from "../src/view/atlas-draw.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createChrome } from "../src/view/chrome.js";
import { createTooltip } from "../src/view/tooltip.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

const q = (root, sel) => root.querySelector(sel);

function mountBoard({ width = 1440, height = 800, fullscreen = true, readStoredWidth = null, controlsPosition = "rail", tooltipDelay = "instant" } = {}) {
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
  const graph = "g-l2b";
  if (readStoredWidth != null) {
    globalThis.localStorage.setItem(readPaneKey(graph), String(readStoredWidth));
  }
  const host = { ...createHost({ api: fake.api, storage: globalThis.localStorage, graph }), graph };
  fake.seedBoard({
    uid: "boardL2B1",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "cardL2B01", string: "Alpha", props: { plexus: { x: 40, y: 40, w: 200, h: 100 } } },
      { uid: "pdfL2B001", string: "{{[[pdf]]: https://example.com/paper.pdf}}", props: { plexus: { x: 300, y: 40, w: 200, h: 140 } } },
    ],
  });
  const session = acquireSession("boardL2B1", { host, linkDelay: 0 });
  fake.clearLog();
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const settings = { "controls-position": controlsPosition, "tooltip-delay": tooltipDelay };
  const view = mountBoardView({
    doc: stub.document,
    mountEl,
    session,
    host,
    fullscreen,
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
    for (let i = 0; i < 20 && !q(view.root, '.pxd-item[data-uid="pdfL2B001"] .pxd-pdf-open'); i += 1) {
      stub.flushFrames();
      stub.flushIdle();
    }
    const btn = q(view.root, '.pxd-item[data-uid="pdfL2B001"] .pxd-pdf-open');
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
  return { stub, fake, host, session, view, root: view.root, triggerResize, openReader, cleanup };
}

test("L2B-1: PDF reader and right panel share space on 1440px board even with wide stored reader (960px), in every open order", (t) => {
  // Model: shrinks panel down to PANEL_WIDTH_MIN (260), then reader down to fit >= 420 canvas floor.
  const plan = panelShedPlan({
    mountWidth: 1440,
    panelOpen: true,
    readOpen: true,
    panelWidth: 340,
    readWidth: 960,
    readStacked: false,
    hasRail: true,
    opening: "panel",
  });
  assert.equal(plan.fitsBoth, true, "1440px with 960px reader shrinks panes instead of closing");
  assert.equal(plan.closePanel, false);
  assert.equal(plan.closeRead, false);
  assert.equal(plan.panelWidth, PANEL_WIDTH_MIN);
  assert.equal(plan.readWidth, 1440 - RAIL_SPACE - PANEL_GAP - MIN_CANVAS_WIDTH - PANEL_WIDTH_MIN);
  assert.ok(plan.canvasWidth >= MIN_CANVAS_WIDTH);

  // Order 1 (mounted): open reader first (960px stored), then open panel via Add button -> both stay open
  const f1 = mountBoard({ width: 1440, height: 800, fullscreen: true, readStoredWidth: 960 });
  t.after(f1.cleanup);
  f1.openReader();
  assert.equal(f1.root.classList.contains("pxd-root--read"), true, "reader opens");
  q(f1.root, ".pxd-toolbar__add").click();
  f1.stub.flushFrames();
  const panelEl1 = q(f1.root, ".pxd-panel");
  assert.equal(panelEl1.style.display, "", "panel opens beside 960px reader on 1440px board");
  assert.equal(f1.root.classList.contains("pxd-root--read"), true, "reader stays open when Add button opens panel");
  const pW1 = parseFloat(panelEl1.style.width);
  const rW1 = parseFloat(f1.root.style["--pxd-read-w"]);
  assert.equal(pW1, PANEL_WIDTH_MIN, "panel shrunk to minimum before shrinking reader");
  assert.ok(rW1 >= 360 && rW1 < 960, `reader shrunk to coexist (got ${rW1})`);
  assert.ok(1440 - RAIL_SPACE - PANEL_GAP - pW1 - rW1 >= MIN_CANVAS_WIDTH, "canvas floor preserved");
  // Stored reader width is preserved when panel closes
  q(f1.root, ".pxd-toolbar__add").click();
  f1.stub.flushFrames();
  assert.equal(panelEl1.style.display, "none", "panel closed");
  assert.equal(parseFloat(f1.root.style["--pxd-read-w"]), 960, "reader restores stored 960px width when panel closes");

  // Order 2 (mounted): open panel first, then open reader (960px stored) -> both stay open
  const f2 = mountBoard({ width: 1440, height: 800, fullscreen: true, readStoredWidth: 960 });
  t.after(f2.cleanup);
  q(f2.root, ".pxd-toolbar__add").click();
  f2.openReader();
  const panelEl2 = q(f2.root, ".pxd-panel");
  assert.equal(f2.root.classList.contains("pxd-root--read"), true, "reader opens");
  assert.equal(panelEl2.style.display, "", "panel stays open when reader opens on 1440px board");
  assert.ok(1440 - RAIL_SPACE - PANEL_GAP - parseFloat(panelEl2.style.width) - parseFloat(f2.root.style["--pxd-read-w"]) >= MIN_CANVAS_WIDTH);

  // Order 3 (mounted): open reader, then Cmd+Option+\ opens panel -> both stay open
  const f3 = mountBoard({ width: 1440, height: 800, fullscreen: true, readStoredWidth: 960 });
  t.after(f3.cleanup);
  f3.openReader();
  f3.root.focus();
  f3.stub.dispatch(f3.stub.window, "keydown", { key: "\\", code: "Backslash", metaKey: true, altKey: true });
  f3.stub.flushFrames();
  assert.equal(q(f3.root, ".pxd-panel").style.display, "", "Cmd+Option+\\ opens panel beside reader");
  assert.equal(f3.root.classList.contains("pxd-root--read"), true, "reader stays open after Cmd+Option+\\");
});

test("L2B-1: 1100px and 800px boards shrink when possible, else close the pane that was open first", (t) => {
  // 1100px without rail (budget = 1100 - 8 - 8 - 420 = 664 >= 260 + 360 = 620): both shrink and stay open
  const fNoRail = mountBoard({ width: 1100, height: 700, fullscreen: false, readStoredWidth: 500, controlsPosition: "bar" });
  t.after(fNoRail.cleanup);
  fNoRail.openReader();
  q(fNoRail.root, ".pxd-toolbar__add").click();
  fNoRail.stub.flushFrames();
  assert.equal(q(fNoRail.root, ".pxd-panel").style.display, "", "1100px (bar controls) keeps panel open beside reader");
  assert.equal(fNoRail.root.classList.contains("pxd-root--read"), true, "1100px (bar controls) keeps reader open beside panel");
  assert.ok(1100 - 8 - PANEL_GAP - parseFloat(q(fNoRail.root, ".pxd-panel").style.width) - parseFloat(fNoRail.root.style["--pxd-read-w"]) >= MIN_CANVAS_WIDTH);

  // 1100px with rail (budget = 616 < 620): opening reader closes already-open panel; opening panel closes already-open reader
  const f1100 = mountBoard({ width: 1100, height: 700, fullscreen: false, readStoredWidth: 420, controlsPosition: "rail" });
  t.after(f1100.cleanup);
  q(f1100.root, ".pxd-toolbar__add").click();
  assert.equal(q(f1100.root, ".pxd-panel").style.display, "");
  f1100.openReader();
  assert.equal(f1100.root.classList.contains("pxd-root--read"), true, "1100px+rail: newly asked reader stays open");
  assert.equal(q(f1100.root, ".pxd-panel").style.display, "none", "1100px+rail: earlier panel closes");
  q(f1100.root, ".pxd-toolbar__add").click();
  f1100.stub.flushFrames();
  assert.equal(q(f1100.root, ".pxd-panel").style.display, "", "1100px+rail: newly asked panel stays open");
  assert.equal(f1100.root.classList.contains("pxd-root--read"), false, "1100px+rail: earlier reader closes");

  // 800px inline board: even minimums (260 + 360) leave < 420, so the one open first closes, not the one just asked for
  const f800 = mountBoard({ width: 800, height: 600, fullscreen: false, readStoredWidth: 360 });
  t.after(f800.cleanup);
  q(f800.root, ".pxd-toolbar__add").click();
  f800.openReader();
  assert.equal(f800.root.classList.contains("pxd-root--read"), true, "800px: opening reader keeps reader");
  assert.equal(q(f800.root, ".pxd-panel").style.display, "none", "800px: opening reader closes earlier panel");
  f800.root.focus();
  f800.stub.dispatch(f800.stub.window, "keydown", { key: "\\", code: "Backslash", metaKey: true, altKey: true });
  f800.stub.flushFrames();
  assert.equal(q(f800.root, ".pxd-panel").style.display, "", "800px: Cmd+Option+\\ keeps newly asked panel");
  assert.equal(f800.root.classList.contains("pxd-root--read"), false, "800px: Cmd+Option+\\ closes earlier reader");
});

test("L2B-2: right rail is never overflow:auto and fits cleanly at 240, 270, 300, 340, and 600px including transitions and cramped state", async (t) => {
  const css = await readCss();
  const railRule = css.match(/\.pxd-root\s+\.pxd-rail\s*\{([^}]*)\}/);
  assert.ok(railRule, ".pxd-root .pxd-rail rule exists");
  assert.doesNotMatch(railRule[1], /overflow\s*:\s*auto\b/i, "rail must never use overflow: auto");
  const extraRule = css.match(/\.pxd-root\s+\.pxd-rail__extra\s*\{([^}]*)\}/);
  assert.ok(extraRule, ".pxd-root .pxd-rail__extra rule exists");
  assert.match(extraRule[1], /flex\s*:\s*0\s+0\s+auto|flex-shrink\s*:\s*0/i, "railExtra must not flex-shrink under max-height");
  const btnRule = css.match(/\.pxd-root\s+\.pxd-rail__btn\s*\{([^}]*)\}/);
  assert.ok(btnRule, ".pxd-root .pxd-rail__btn rule exists");
  assert.match(btnRule[1], /flex\s*:\s*0\s+0\s+auto|flex-shrink\s*:\s*0/i, "rail buttons must not flex-shrink");

  // Simulate realistic DOM sizes: 28px buttons, 54px railExtra (two 26px .pxd-btn controls + 2px gap),
  // AND simulate a board that starts at 240px (where extra is hidden -> offsetHeight=0) then resizes to 300px,
  // plus cramped mode and 1px board border (clientHeight = H - 2).
  const stub = createDomStub({ width: 520, height: 240 });
  const restore = stub.install();
  t.after(restore);
  const root = stub.document.createElement("div");
  root.className = "pxd-root pxd-root--docked pxd-root--dock-left pxd-root--rail pxd-root--cramped";
  stub.document.body.append(root);
  let boardH = 240;
  Object.defineProperty(root, "clientHeight", { configurable: true, get: () => boardH - 2 });
  const timers = { frame: (fn) => { fn(); return () => {}; }, later: () => () => {} };
  const chrome = createChrome({
    doc: stub.document,
    root,
    timers,
    version: "3.55.0",
    setting: (k) => (k === "controls-position" ? "rail" : k === "show-version-badge" ? true : undefined),
    on: {},
  });
  t.after(() => chrome.dispose());
  const rail = root.querySelector(".pxd-rail");
  const extra = rail.querySelector(".pxd-rail__extra");
  const zoomBtn = rail.querySelector(".pxd-rail__zoom");
  const badgeBtn = rail.querySelector(".pxd-rail__badge");
  for (const b of rail.querySelectorAll(".pxd-rail__btn")) {
    // Simulate a flex-compressed first measurement (26px) before our CSS fix, or real 28px height
    Object.defineProperties(b, {
      offsetHeight: { configurable: true, get: () => (b.classList.contains("pxd-rail__btn--overflow") ? 0 : 28) },
      offsetWidth: { configurable: true, value: 28 },
    });
  }
  Object.defineProperties(zoomBtn, { offsetHeight: { configurable: true, get: () => (extra.classList.contains("pxd-rail__extra--overflow") ? 0 : 26) } });
  Object.defineProperties(badgeBtn, { offsetHeight: { configurable: true, get: () => (extra.classList.contains("pxd-rail__extra--overflow") ? 0 : 26) } });
  Object.defineProperties(extra, {
    offsetHeight: { configurable: true, get: () => (extra.classList.contains("pxd-rail__extra--overflow") ? 0 : 54) },
    scrollHeight: { configurable: true, get: () => (extra.classList.contains("pxd-rail__extra--overflow") ? 0 : 54) },
  });

  const measureRailHeight = () => {
    const visibleBtns = rail.querySelectorAll(".pxd-rail__btn").filter((b) => b.style.display !== "none" && !b.classList.contains("pxd-rail__btn--overflow"));
    const showExtra = !extra.classList.contains("pxd-rail__extra--overflow");
    const count = visibleBtns.length;
    const btnsH = count > 0 ? count * 28 + (count - 1) * 2 + 10 : 10;
    return showExtra ? btnsH + 2 + 54 : btnsH;
  };

  for (const h of [240, 270, 300, 340, 600]) {
    boardH = h;
    chrome.toolbar.layoutDock();
    const budget = (h - 2) - 16;
    const contentH = measureRailHeight();
    assert.ok(contentH <= budget, `at ${h}px (budget ${budget}px), rail content (${contentH}px) must fit without overflow`);
    if (h === 240) {
      assert.ok(rail.querySelector(".pxd-rail__more"), "240px collapses overflow items into rail More");
      assert.equal(extra.classList.contains("pxd-rail__extra--overflow"), true, "240px hides extra");
    }
    if (h === 300) {
      assert.equal(extra.classList.contains("pxd-rail__extra--overflow"), true, "300px hides extra so version badge never overflows/clips");
    }
    if (h === 340 || h === 600) {
      assert.equal(extra.classList.contains("pxd-rail__extra--overflow"), false, `${h}px keeps zoom + version badge visible`);
      assert.equal(rail.querySelector(".pxd-rail__more"), null, `${h}px needs no rail More`);
    }
  }
});

test("L2B-3: reader splitter (.pxd-read__split) stacks above PDF textLayer and OCR layers along its full height", async () => {
  const css = await readCss();
  const splitRule = css.match(/\.pxd-read\s+\.pxd-read__split\s*\{([^}]*)\}/);
  assert.ok(splitRule, ".pxd-read .pxd-read__split rule exists");
  const zMatch = splitRule[1].match(/z-index\s*:\s*(\d+)/);
  assert.ok(zMatch, ".pxd-read__split has explicit z-index");
  const splitZ = Number(zMatch[1]);
  // Must beat pdf.js .textLayer (2), .pxd-read__hold (2), .pxd-read__pill (3), .pxd-selbar (7), parse-motion (30), OCR textLayer (60)
  assert.ok(splitZ > 60, `splitter z-index (${splitZ}) must be above PDF textLayer and OCR layer (> 60)`);
});

test("L2B-4: top-bar menu tooltips stay hidden while their menu is open and menu backgrounds are opaque", async (t) => {
  // 1) CSS: menus and popovers must use opaque backgrounds (not --pxd-chrome-bg rgba 0.96)
  const css = await readCss();
  for (const [label, re] of [
    [".pxd-menu", /\.pxd-root\s+\.pxd-menu\s*\{([^}]*)\}/],
    [".pxd-menu__sub", /\.pxd-root\s+\.pxd-menu__sub\s*\{([^}]*)\}/],
    [".pxd-popover", /\.pxd-root\s+\.pxd-popover\s*\{([^}]*)\}/],
    [".pxd-rail__more-menu", /\.pxd-root\s+\.pxd-rail__more-menu\s*\{([^}]*)\}/],
    [".pxd-dock__more-menu", /\.pxd-root\.pxd-root--docked\s+\.pxd-dock__more-menu\s*\{([^}]*)\}/],
    [".pxd-ctx__pop", /\.pxd-root\s+\.pxd-ctx\s+\.pxd-ctx__pop\s*\{([^}]*)\}/],
  ]) {
    const m = css.match(re);
    assert.ok(m, `${label} rule exists`);
    assert.doesNotMatch(m[1], /--pxd-chrome-bg|rgba\([^)]*0\.9\d*\)/, `${label} must use an opaque background token, not translucent --pxd-chrome-bg`);
    assert.match(m[1], /background\s*:\s*var\(--pxd-(?:bar-bg|card|surface)/, `${label} uses solid theme surface token`);
  }

  // 2) Live behavior on mounted board: opening More, Background, Tags, and Links hides tooltip and blocks hover re-show while open
  const f = mountBoard({ width: 1200, height: 700, fullscreen: true });
  t.after(f.cleanup);

  const tipEl = q(f.root, ".pxd-tooltip");
  assert.ok(tipEl, "tooltip element mounted");

  const checkMenuSuppressesTip = (btn, openFn, closeFn, name) => {
    // Show tooltip by hovering button before opening menu
    f.stub.dispatch(btn, "pointerover", { buttons: 0 });
    f.stub.flushTimers();
    assert.equal(tipEl.style.display, "", `${name}: tooltip shows when menu is closed`);

    // Open menu -> tooltip hides immediately and aria-expanded is true
    openFn();
    assert.equal(btn.getAttribute("aria-expanded"), "true", `${name}: sets aria-expanded="true" while open`);
    assert.equal(tipEl.style.display, "none", `${name}: tooltip hides when menu opens`);

    // Hovering button again while menu is open must NOT re-show tooltip
    f.stub.dispatch(btn, "pointerout", { relatedTarget: f.root });
    f.stub.dispatch(btn, "pointerover", { buttons: 0 });
    f.stub.flushTimers();
    assert.equal(tipEl.style.display, "none", `${name}: tooltip stays hidden while menu is open`);

    // Close menu -> aria-expanded resets and tooltip works again
    closeFn();
    assert.equal(btn.getAttribute("aria-expanded"), "false", `${name}: resets aria-expanded="false" on close`);
    f.stub.dispatch(btn, "pointerout", { relatedTarget: f.root });
    f.stub.dispatch(btn, "pointerover", { buttons: 0 });
    f.stub.flushTimers();
    assert.equal(tipEl.style.display, "", `${name}: tooltip works again after menu closes`);
    f.stub.dispatch(btn, "pointerout", { relatedTarget: f.root });
  };

  const moreBtn = q(f.root, ".pxd-toolbar__more");
  checkMenuSuppressesTip(
    moreBtn,
    () => moreBtn.click(),
    () => f.stub.dispatch(f.stub.window, "keydown", { key: "Escape", code: "Escape" }),
    "More menu",
  );

  const bgBtn = q(f.root, ".pxd-toolbar__bg");
  checkMenuSuppressesTip(
    bgBtn,
    () => bgBtn.click(),
    () => bgBtn.click(),
    "Background popover",
  );

  const lensBtn = q(f.root, ".pxd-toolbar__lens");
  checkMenuSuppressesTip(
    lensBtn,
    () => lensBtn.click(),
    () => lensBtn.click(),
    "Tag lens popover",
  );

  const linksBtn = q(f.root, ".pxd-toolbar__links");
  checkMenuSuppressesTip(
    linksBtn,
    () => linksBtn.click(),
    () => linksBtn.click(),
    "Links menu",
  );
});

test("L2B-5: session-created and newly mounted boards enter the finder index and Recent without opening Atlas or issuing a query", async (t) => {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  t.after(restore);

  let readCalls = 0;
  const host = {
    listDiagramBlocks: () => {
      readCalls += 1;
      return [
        {
          ":block/uid": "oldBd0001",
          ":block/string": "{{[[diagram]]:Existing Board}}",
          ":block/props": { plexus: { v: 2 } },
          ":block/order": 0,
          ":block/_children": [{ ":block/uid": "pageWork1", ":node/title": "Work" }],
        },
      ];
    },
    pullDiagramRows: () => { readCalls += 1; return []; },
    pullBlock: () => null,
    pullEntity: () => { readCalls += 1; return null; },
    listNamespaceTitles: () => [],
  };
  const shell = createAtlasShell({
    doc: stub.document,
    win: stub.window,
    host,
    storage: stub.window.localStorage,
    graph: () => "g-l2b5",
    idle: (fn) => { fn(); return () => {}; },
    factories: {
      index: (opts) => createAtlasIndex({
        ...opts,
        timers: {
          task: (fn) => { queueMicrotask(fn); return () => {}; },
          idle: (fn) => { queueMicrotask(() => fn({ timeRemaining: () => 50 })); return () => {}; },
        },
      }),
    },
  });
  t.after(() => shell.dispose());

  // Prewarm once at session start (simulating initial graph read)
  shell.prewarm();
  await shell.index().refresh();
  assert.ok(shell.index().version() > 0, "index is warm");
  assert.ok(shell.index().get("oldBd0001"), "existing board is indexed");
  const readsAfterWarm = readCalls;

  // Now create/mount two brand-new boards in the same session without opening Atlas
  shell.boardMounted("newSess01", {
    uid: "newSess01",
    string: "{{[[diagram]]:Session Board}}",
    title: "Session Board",
    pageUid: "pageWork1",
    pageTitle: "Work",
    kind: "plexus",
    cards: 2,
  });
  shell.noteOpened("newSess01");

  shell.boardMounted("newDly001", {
    uid: "newDly001",
    string: "{{[[diagram]]:Untitled board}}",
    title: "Untitled board",
    pageUid: "12-07-2026",
    pageTitle: "December 7th, 2026",
    day: "2026-12-07",
    kind: "plexus",
    cards: 1,
    mini: { count: 1, aspect: 1.6, rects: [{ type: "card", title: "Daily scratch card", x: 0, y: 0, w: 0.5, h: 0.3 }], edges: [], empty: false },
  });
  shell.noteOpened("newDly001");

  assert.equal(readCalls, readsAfterWarm, "adding mounted session boards must issue zero Roam queries");
  assert.ok(shell.index().get("newSess01"), "new named board is in index immediately");
  assert.ok(shell.index().get("newDly001"), "new unnamed daily board is in index immediately");

  // Open the board finder directly (Atlas was never opened)
  const anchor = stub.document.createElement("button");
  stub.document.body.append(anchor);
  shell.toggleFinder(anchor, "below");
  assert.equal(readCalls, readsAfterWarm, "opening finder after session mount issues zero queries");

  const finderRoot = stub.document.querySelector(".pxd-finder");
  assert.ok(finderRoot, "finder mounted");
  const recentLabels = [...finderRoot.querySelectorAll(".pxd-finder__chip-name")].map((n) => n.textContent);
  assert.ok(recentLabels.includes("Session Board"), `Recent must include Session Board (got ${JSON.stringify(recentLabels)})`);
  assert.ok(recentLabels.includes("Daily scratch card"), `Recent must include Daily scratch card (got ${JSON.stringify(recentLabels)})`);

  // Search finds both newly mounted boards
  const search = finderRoot.querySelector(".pxd-finder__search");
  search.value = "Session Board";
  stub.dispatch(search, "input");
  const sessionHits = [...finderRoot.querySelectorAll(".pxd-finder__label")].map((n) => n.textContent);
  assert.ok(sessionHits.some((t) => t.includes("Session Board")), `search must find Session Board (got ${JSON.stringify(sessionHits)})`);

  search.value = "Daily scratch";
  stub.dispatch(search, "input");
  const dailyHits = [...finderRoot.querySelectorAll(".pxd-finder__label")].map((n) => n.textContent);
  assert.ok(dailyHits.some((t) => t.includes("Daily scratch card")), `search must find Daily scratch card (got ${JSON.stringify(dailyHits)})`);
});

test("L2B-6: Atlas tiles, Recent tiles, crumbs, and finder agree on names via crumbBoardName", () => {
  const unnamedDaily = {
    uid: "dlyUnnamed1",
    title: "Untitled board",
    string: "{{[[diagram]]:Untitled board}}",
    kind: "plexus",
    pageUid: "12-07-2026",
    pageTitle: "December 7th, 2026",
    day: "2026-12-07",
    parent: null,
    orderPath: [0],
    cards: 1,
    boards: 1,
    mini: { count: 1, aspect: 1.6, rects: [{ type: "card", title: "Daily scratch card", x: 0.1, y: 0.1, w: 0.5, h: 0.3 }], edges: [], empty: false },
  };
  const namedNestedDaily = {
    uid: "dlyChild001",
    title: "R6 Daily child",
    string: "{{[[diagram]]:R6 Daily child}}",
    kind: "plexus",
    pageUid: "12-07-2026",
    pageTitle: "December 7th, 2026",
    day: "2026-12-07",
    parent: "dlyUnnamed1",
    orderPath: [0, 0],
    cards: 2,
    boards: 0,
    mini: { count: 2, aspect: 1.6, rects: [{ type: "card", title: "Note A", x: 0.1, y: 0.1, w: 0.4, h: 0.3 }], edges: [], empty: false },
  };

  // Both Atlas displayName helpers match crumbBoardName
  const crumbUnnamed = crumbBoardName({ title: unnamedDaily.title, rawTitle: unnamedDaily.title, mini: unnamedDaily.mini });
  assert.equal(crumbUnnamed.title, "Daily scratch card");
  assert.deepEqual(layoutDisplayName(unnamedDaily), { text: "Daily scratch card", dim: true }, "atlas-layout displayName derives card placeholder for 'Untitled board'");
  assert.equal(indexDisplayName(unnamedDaily), "Daily scratch card", "atlas-index displayName derives card placeholder for 'Untitled board'");
  assert.deepEqual(layoutDisplayName(namedNestedDaily), { text: "R6 Daily child", dim: false });
  assert.equal(indexDisplayName(namedNestedDaily), "R6 Daily child");

  // Drawing Recent tiles in Atlas: named nested daily board shows "R6 Daily child" (not "Mon, Dec 7, 2026"),
  // and unnamed daily board shows "Daily scratch card" (not "Untitled…").
  const entries = [unnamedDaily, namedNestedDaily];
  const byUid = new Map(entries.map((e) => [e.uid, e]));
  const layout = layoutAtlas(entries, { recent: ["dlyChild001", "dlyUnnamed1"], aspect: 1.6 });
  const drawn = [];
  const ctx = {
    save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {},
    rect() {}, fillRect() {}, strokeRect() {}, clearRect() {}, fill() {}, stroke() {}, clip() {},
    setTransform() {}, setLineDash() {}, translate() {}, scale() {},
    measureText: (txt) => ({ width: String(txt || "").length * 5 }),
    fillText: (txt, x, y) => { drawn.push({ text: String(txt), x, y }); },
  };
  drawAtlas(ctx, {
    size: { w: 1200, h: 800 },
    dpr: 1,
    cam: { tx: 0, ty: 0, zoom: 1 },
    layout,
    entryOf: (uid) => byUid.get(uid) || null,
    nameOf: (uid) => layoutDisplayName(byUid.get(uid) || {}),
    theme: { dark: false, bg: "#fff", card: "#fff", border: "#ccc", text: "#111", muted: "#555", accent: "#088", line: "#888" },
    colors: {
      font: "sans-serif", bg: "#fff", surface: "#fff", card: "#fff", chrome: "#fff",
      border: "#ccc", borderStrong: "#888", text: "#111", muted: "#555", accent: "#088",
      accentSoft: "rgba(0,136,136,0.18)", danger: "#c00",
    },
  });

  const recentChild = layout.byId.get("recent:dlyChild001");
  const recentUnnamed = layout.byId.get("recent:dlyUnnamed1");
  assert.ok(recentChild && recentUnnamed, "both recent tiles are in layout");
  const inRect = (r) => drawn.filter((d) => d.x >= r.x && d.x <= r.x + r.w && d.y >= r.y && d.y <= r.y + r.h).map((d) => d.text);
  const childTexts = inRect(recentChild.rect);
  const unnamedTexts = inRect(recentUnnamed.rect);
  assert.ok(childTexts.some((txt) => txt.includes("R6 Daily child")), `Recent tile for named nested daily board must draw 'R6 Daily child' (got ${JSON.stringify(childTexts)})`);
  assert.ok(!childTexts.some((txt) => txt.includes("Mon, Dec 7, 2026")), `Recent tile for named nested daily board must not crowd caption with long date (got ${JSON.stringify(childTexts)})`);
  assert.ok(unnamedTexts.some((txt) => txt.includes("Daily scratch card")), `Recent tile for unnamed daily board must draw 'Daily scratch card' (got ${JSON.stringify(unnamedTexts)})`);
  assert.ok(!unnamedTexts.some((txt) => /Untitled/i.test(txt)), `Recent tile for unnamed daily board must not show Untitled (got ${JSON.stringify(unnamedTexts)})`);
});

test("L2B-7: light-theme secondary text (--pxd-muted) reaches >= 4.5:1 on bar and menu backgrounds while dark theme stays unchanged", async () => {
  // Exact Roam light sample from live-r5-2: bg rgb(245,248,250), ink rgb(24,32,38) -> card rgb(236,239,242).
  // Old deriveTheme produced rgb(112,118,123) = 3.98:1 (< 4.5:1).
  const roamLight = deriveTheme({ background: "rgb(245, 248, 250)", text: "rgb(24, 32, 38)", link: "#106ba3" });
  assert.ok(roamLight && roamLight.dark === false);
  const ratioDefault = contrast(roamLight.vars["--pxd-muted"], roamLight.vars["--pxd-card"]);
  assert.ok(ratioDefault >= 4.5, `light --pxd-muted (${roamLight.vars["--pxd-muted"]}) on --pxd-card (${roamLight.vars["--pxd-card"]}) must be >= 4.5:1 (got ${ratioDefault.toFixed(2)}:1)`);

  // Also when host provides a low-contrast muted color like rgb(112, 118, 123) on rgb(236, 239, 242)
  const roamLightMuted = deriveTheme({ background: "rgb(245, 248, 250)", text: "rgb(24, 32, 38)", muted: "rgb(112, 118, 123)", link: "#106ba3" });
  const ratioMuted = contrast(roamLightMuted.vars["--pxd-muted"], roamLightMuted.vars["--pxd-card"]);
  assert.ok(ratioMuted >= 4.5, `host-supplied light muted must be darkened to >= 4.5:1 on card/bar/menu bg (got ${ratioMuted.toFixed(2)}:1)`);

  // White background light theme too
  const whiteLight = deriveTheme({ background: "#ffffff", text: "#1f2937", link: "#0d9488" });
  const ratioWhite = contrast(whiteLight.vars["--pxd-muted"], whiteLight.vars["--pxd-card"]);
  assert.ok(ratioWhite >= 4.5, `white light theme --pxd-muted on card must be >= 4.5:1 (got ${ratioWhite.toFixed(2)}:1)`);

  // Static CSS light token --pxd-muted also clears 4.5:1 on both #ffffff and rgb(236,239,242)
  const css = await readCss();
  const lightBlock = css.match(/\.pxd-root,\s*\.pxd-tokens\s*\{([^}]*)\}/);
  assert.ok(lightBlock, "light token block exists");
  const lightMuted = lightBlock[1].match(/--pxd-muted\s*:\s*([^;]+);/)?.[1]?.trim();
  assert.ok(lightMuted, "light --pxd-muted token exists");
  assert.ok(contrast(lightMuted, "#ffffff") >= 4.5, `static light --pxd-muted (${lightMuted}) on #fff >= 4.5:1`);
  assert.ok(contrast(lightMuted, "rgb(236, 239, 242)") >= 4.5, `static light --pxd-muted (${lightMuted}) on rgb(236,239,242) >= 4.5:1`);

  // Dark theme unchanged: keeps existing dark --pxd-muted behavior and CSS token #a7b6c2
  const darkTheme = deriveTheme({ background: "rgb(32, 43, 51)", text: "rgb(225, 232, 237)", dark: true, link: "rgb(129, 140, 248)" });
  assert.equal(darkTheme.dark, true);
  assert.equal(darkTheme.vars["--pxd-muted"], "rgb(148, 156, 163)", "dark deriveTheme --pxd-muted unchanged");
  assert.match(css, /\.bp3-dark\s+\.pxd-root[\s\S]*?--pxd-muted\s*:\s*#a7b6c2\s*;/, "dark CSS --pxd-muted stays #a7b6c2");
});

test("L2B-8: current crumb has no '(' shaped left border artifact", async () => {
  const css = await readCss();
  const dockedCur = css.match(/\.pxd-root\.pxd-root--docked\s+\.pxd-toolbar\s+\.pxd-crumb\.pxd-crumb--current\s*\{([^}]*)\}/);
  assert.ok(dockedCur, "docked current crumb rule exists");
  assert.doesNotMatch(dockedCur[1], /border-left\s*:/i, "docked current crumb must not set border-left (which curves with border-radius into a '(' edge)");
});



