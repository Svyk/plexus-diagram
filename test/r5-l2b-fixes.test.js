import assert from "node:assert/strict";
import test from "node:test";

import { readCss } from "../build.mjs";
import { createHost } from "../src/host/roam.js";
import { PANEL_WIDTH_MIN } from "../src/model/info.js";
import { MIN_CANVAS_WIDTH, PANEL_GAP, panelShedPlan, RAIL_SPACE } from "../src/model/panel-nav.js";
import { readPaneKey } from "../src/model/pdf.js";
import { acquireSession, resetSessions } from "../src/session.js";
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

