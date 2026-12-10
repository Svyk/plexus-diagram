import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  MIN_CANVAS_WIDTH,
  PANEL_GROUPS,
  PANEL_PRIMARY_TABS,
  isTogglePanelShortcut,
  mruSlotTab,
  panelShedPlan,
  panelTabMeta,
  recordPanelTab,
} from "../src/model/panel-nav.js";
import { createPanel } from "../src/view/panel.js";
import { findShortcut } from "../src/view/shortcuts.js";
import { mountBoardView } from "../src/view/board-view.js";
import { buildBoard } from "../src/model/board.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const timers = { later: () => () => {}, frame: () => () => {} };
const q = (root, sel) => root.querySelector(sel);
const qa = (root, sel) => [...root.querySelectorAll(sel)];
const cls = (node) => String(node?.className || "").split(/\s+/).filter(Boolean);

function setupPanel(on = {}, host = {}) {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const baseline = stub.listenerCount();
  const panel = createPanel({ doc: stub.document, root, host, timers, on });
  return { stub, restore, root, panel, baseline };
}

function makeBoardTree() {
  return {
    ":block/uid": "boardS401",
    ":block/string": "{{[[diagram]]: Panel S4}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      {
        ":block/uid": "cardS4001",
        ":block/string": "Alpha",
        ":block/order": 0,
        ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 200, ":h": 100 } },
      },
      {
        ":block/uid": "pdfCard01",
        ":block/string": "{{[[pdf]]: https://example.com/paper.pdf}}",
        ":block/order": 1,
        ":block/props": { ":plexus": { ":x": 280, ":y": 0, ":w": 200, ":h": 140 } },
      },
    ],
  };
}

function mountBoard({ width = 1000, height = 700, fullscreen = true } = {}) {
  const stub = createDomStub({ width, height });
  const restoreDom = stub.install();
  const prevRO = globalThis.ResizeObserver;
  const roCbs = [];
  globalThis.ResizeObserver = class {
    constructor(cb) { this.cb = cb; }
    observe(target) { roCbs.push({ cb: this.cb, target }); }
    disconnect() {}
  };
  const restore = () => { globalThis.ResizeObserver = prevRO; restoreDom(); };
  const hostBlock = stub.document.createElement("textarea");
  hostBlock.className = "rm-block-input";
  hostBlock.value = "Host block text stays untouched";
  stub.document.body.append(hostBlock);
  const mount = stub.document.createElement("div");
  stub.document.body.append(mount);
  const board = buildBoard(makeBoardTree());
  const session = {
    board,
    on: () => () => {},
    subscribe: () => () => {},
    touch: () => {},
    ensureMeta: () => Promise.resolve(),
  };
  const host = {
    graph: "test-graph",
    storage: stub.localStorage,
    blockString: () => "",
    blockStrings: () => new Map(),
    listBoards: () => Promise.resolve([]),
    renderBlock: () => () => {},
    unmountBlock: () => {},
    openBlock: () => {},
    openInSidebar: () => {},
    searchPages: () => [],
    searchBlocks: () => [],
    pdfCover: () => null,
    userNames: () => [],
  };
  const view = mountBoardView({
    doc: stub.document,
    mountEl: mount,
    session,
    host,
    fullscreen,
  });
  const triggerResize = (nextWidth) => {
    view.root._rect = { left: 0, top: 0, width: nextWidth, height, right: nextWidth, bottom: height, x: 0, y: 0 };
    for (const entry of roCbs) {
      if (entry.target === view.root) entry.cb([]);
    }
    stub.flushFrames();
  };
  triggerResize(width);
  return { stub, restore, mount, view, root: view.root, hostBlock, triggerResize };
}

test("S4 model: primary slots, grouped secondary tabs, and MRU history", () => {
  assert.deepEqual(PANEL_PRIMARY_TABS.map((t) => t.id), ["search", "info"]);
  assert.deepEqual(PANEL_GROUPS.map((g) => g.label), ["Sources", "Tools"]);
  assert.deepEqual(PANEL_GROUPS[0].tabs.map((t) => t.id), ["related", "journal"]);
  const toolIds = PANEL_GROUPS[1].tabs.map((t) => t.id);
  for (const id of ["outline", "trails", "changed", "boards"]) assert.ok(toolIds.includes(id), id);
  assert.equal(panelTabMeta("outline").label, "Contents");

  assert.equal(mruSlotTab([], "search"), "outline");
  let hist = recordPanelTab([], "journal");
  assert.deepEqual(hist, ["journal"]);
  assert.equal(mruSlotTab(hist, "search"), "journal");
  hist = recordPanelTab(hist, "info");
  assert.deepEqual(hist, ["info", "journal"]);
  assert.equal(mruSlotTab(hist, "info"), "journal", "slot 3 keeps last secondary tool when switching to primary");
  hist = recordPanelTab(hist, "boards");
  hist = recordPanelTab(hist, "journal");
  assert.deepEqual(hist, ["journal", "boards", "info"], "deduplicated MRU order");
  assert.equal(mruSlotTab(hist, "search"), "journal");
  assert.equal(mruSlotTab(hist, "trails"), "trails", "active secondary tab shows in slot 3");
});

test("S4 model: panelShedPlan preserves >= 420 px canvas floor", () => {
  assert.equal(MIN_CANVAS_WIDTH, 420);

  // Wide root: 1440 - 56 (rail) - 420 (read) - 8 (gap) - 340 (panel) = 616 >= 420 -> both coexist
  const wide = panelShedPlan({ mountWidth: 1440, panelOpen: true, readOpen: true, panelWidth: 340, readWidth: 420, readStacked: false, hasRail: true, opening: "resize" });
  assert.equal(wide.fitsBoth, true);
  assert.equal(wide.closePanel, false);
  assert.equal(wide.closeRead, false);

  // Tight root (1100px): 1100 - 56 - 420 - 8 - 340 = 276 < 420 -> shed!
  const openRead = panelShedPlan({ mountWidth: 1100, panelOpen: true, readOpen: false, panelWidth: 340, readWidth: 420, readStacked: false, hasRail: true, opening: "read" });
  assert.equal(openRead.fitsBoth, false);
  assert.equal(openRead.closePanel, true);
  assert.equal(openRead.closeRead, false);

  const openPanel = panelShedPlan({ mountWidth: 1100, panelOpen: false, readOpen: true, panelWidth: 340, readWidth: 420, readStacked: false, hasRail: true, opening: "panel" });
  assert.equal(openPanel.fitsBoth, false);
  assert.equal(openPanel.closePanel, false);
  assert.equal(openPanel.closeRead, true);

  const onResize = panelShedPlan({ mountWidth: 1100, panelOpen: true, readOpen: true, panelWidth: 340, readWidth: 420, readStacked: false, hasRail: true, opening: "resize" });
  assert.equal(onResize.fitsBoth, false);
  assert.equal(onResize.closePanel, true, "resize sheds panel first, keeping read-pane");
  assert.equal(onResize.closeRead, false);

  // Stacked reader (< 720px) never coexists with floating panel
  const stacked = panelShedPlan({ mountWidth: 680, panelOpen: true, readOpen: true, panelWidth: 340, readWidth: 680, readStacked: true, hasRail: true, opening: "resize" });
  assert.equal(stacked.fitsBoth, false);
  assert.equal(stacked.closePanel, true);

  // Unmeasured root (0) does not spuriously shed
  const unmeasured = panelShedPlan({ mountWidth: 0, panelOpen: true, readOpen: true, panelWidth: 340, readWidth: 360, readStacked: false, hasRail: true, opening: "resize" });
  assert.equal(unmeasured.closePanel, false);
  assert.equal(unmeasured.closeRead, false);
});

test("S4 view: header renders 2 primary slots + MRU split slot + grouped picker popover", (t) => {
  const f = setupPanel({ listBoards: () => Promise.resolve([]), getOutline: () => [] });
  t.after(() => { f.panel.dispose(); f.restore(); });

  f.panel.open("search");
  const primary = qa(f.root, ".pxd-panel__tab--primary");
  assert.deepEqual(primary.map((b) => b.dataset.tab), ["search", "info"]);
  assert.deepEqual(primary.map((b) => b.querySelector(".pxd-panel__tab-label")?.textContent), ["Library", "Info"]);

  const mruBtn = q(f.root, ".pxd-panel__mru-btn");
  const pickerBtn = q(f.root, ".pxd-panel__picker-btn");
  const pickerPop = q(f.root, ".pxd-panel__picker-pop");
  assert.ok(mruBtn, "MRU slot 3 button exists");
  assert.ok(pickerBtn, "picker trigger button exists");
  assert.ok(pickerPop, "grouped picker popover exists");
  assert.equal(pickerPop.style.display, "none", "picker starts closed");
  assert.equal(mruBtn.dataset.mruTab, "outline", "default MRU slot is Contents");
  assert.equal(mruBtn.querySelector(".pxd-panel__tab-label")?.textContent, "Contents");

  // Open grouped picker in 1 click
  pickerBtn.click();
  assert.equal(pickerPop.style.display, "", "picker opens on click");
  assert.equal(pickerBtn.getAttribute("aria-expanded"), "true");
  assert.deepEqual(qa(pickerPop, ".pxd-panel__picker-group").map((g) => g.textContent), ["Sources", "Tools"]);
  const items = qa(pickerPop, ".pxd-panel__picker-item");
  assert.ok(items.every((it) => it.getAttribute("aria-label") && it.querySelector(".pxd-panel__picker-desc")?.textContent), "every tool has aria-label and micro-description");

  // Pick Journal from picker: activates Journal, closes picker, updates MRU slot 3
  const journalItem = items.find((b) => b.dataset.tab === "journal");
  assert.ok(journalItem);
  journalItem.click();
  assert.equal(f.panel.currentTab(), "journal");
  assert.equal(pickerPop.style.display, "none", "picker closes after pick");
  assert.equal(mruBtn.dataset.mruTab, "journal", "MRU slot updates to Journal");
  assert.equal(mruBtn.querySelector(".pxd-panel__tab-label")?.textContent, "Calendar");
  assert.ok(cls(mruBtn).includes("pxd-panel__mru-btn--on"), "MRU slot shows active state");

  // Switch to Info, then click MRU slot 3 -> returns straight to Journal
  primary[1].click();
  assert.equal(f.panel.currentTab(), "info");
  assert.ok(!cls(mruBtn).includes("pxd-panel__mru-btn--on"));
  assert.equal(mruBtn.dataset.mruTab, "journal", "MRU slot remembers Journal");
  mruBtn.click();
  assert.equal(f.panel.currentTab(), "journal");
  assert.equal(pickerPop.style.display, "none");

  // Clicking MRU slot while already on that secondary tab opens the picker for quick switching
  mruBtn.click();
  assert.equal(pickerPop.style.display, "", "clicking active MRU slot toggles picker");

  // Escape closes ONLY the picker, keeping the panel open
  f.stub.dispatch(pickerPop, "keydown", { key: "Escape" });
  assert.equal(pickerPop.style.display, "none");
  assert.equal(f.panel.isOpen(), true, "Escape in picker does not close the panel");

  // Every header/picker button has aria-label
  for (const btn of qa(f.root, ".pxd-panel__head button, .pxd-panel__picker-pop button")) {
    assert.ok(btn.getAttribute("aria-label"), btn.className);
  }

  f.panel.dispose();
  assert.equal(f.stub.listenerCount(), f.baseline, "no leaked listeners after dispose");
});

test("S4 shortcuts: Mod+Alt+\\ toggles panel only on verified board focus; Mod+1/2/3 stay boardTab", (t) => {
  // Mod+1/2/3 stay boardTab (not hijacked)
  assert.equal(findShortcut({ key: "1", code: "Digit1", meta: true })?.action, "boardTab");
  assert.equal(findShortcut({ key: "2", code: "Digit2", meta: true })?.action, "boardTab");
  assert.equal(findShortcut({ key: "3", code: "Digit3", meta: true })?.action, "boardTab");
  // Mod+Alt+\ (both literal backslash and macOS Option+\ guillemet with code Backslash)
  assert.equal(isTogglePanelShortcut({ key: "\\", code: "Backslash", metaKey: true, altKey: true }), true);
  assert.equal(isTogglePanelShortcut({ key: "«", code: "Backslash", metaKey: true, altKey: true }), true);
  assert.equal(isTogglePanelShortcut({ key: "\\", code: "Backslash", ctrlKey: true, altKey: true }), true);
  assert.equal(isTogglePanelShortcut({ key: "\\", code: "Backslash", metaKey: true, altKey: false }), false, "Cmd+\\ stays Roam left sidebar");
  assert.equal(isTogglePanelShortcut({ key: "\\", code: "Backslash", metaKey: true, altKey: true, shiftKey: true }), false);

  const f = mountBoard({ width: 1200, height: 700 });
  t.after(() => { f.view.dispose(); f.restore(); });

  const panelEl = () => q(f.root, ".pxd-panel");
  assert.equal(panelEl()?.style?.display === "", false, "panel starts closed");

  // Focus inside Roam text block outside board -> Mod+Alt+\ must NOT toggle panel and must leave host block untouched
  f.hostBlock.focus();
  const inRoam = f.stub.dispatch(f.stub.window, "keydown", { key: "\\", code: "Backslash", metaKey: true, altKey: true });
  assert.equal(inRoam.defaultPrevented, false);
  assert.equal(f.hostBlock.value, "Host block text stays untouched");
  assert.equal(panelEl()?.style?.display === "", false, "panel stays closed when focus is in Roam block");

  // Focus on board root -> Mod+Alt+\ opens, then closes panel
  f.root.focus();
  const openEv = f.stub.dispatch(f.stub.window, "keydown", { key: "«", code: "Backslash", metaKey: true, altKey: true });
  assert.equal(openEv.defaultPrevented, true);
  assert.equal(panelEl()?.style?.display, "", "Mod+Alt+\\ opens panel");
  const closeEv = f.stub.dispatch(f.stub.window, "keydown", { key: "\\", code: "Backslash", metaKey: true, altKey: true });
  assert.equal(closeEv.defaultPrevented, true);
  assert.equal(panelEl()?.style?.display, "none", "Mod+Alt+\\ closes panel");
  assert.equal(f.hostBlock.value, "Host block text stays untouched");
});

test("S4 layout: opening read-pane and panel coordinate space shedding on narrow vs wide roots", async (t) => {
  // Narrow root (900px): opening read-pane auto-closes panel, and opening panel auto-closes read-pane
  const narrow = mountBoard({ width: 900, height: 700 });
  t.after(() => { narrow.view.dispose(); narrow.restore(); });

  const openPdfCard = (f) => {
    for (let i = 0; i < 20 && !q(f.root, ".pxd-pdf-open"); i += 1) {
      f.stub.flushFrames();
      f.stub.flushIdle();
    }
    const btn = q(f.root, '.pxd-item[data-uid="pdfCard01"] .pxd-pdf-open');
    assert.ok(btn, "pdf card Open reader button mounted");
    btn.click();
  };

  q(narrow.root, ".pxd-toolbar__add").click();
  assert.equal(q(narrow.root, ".pxd-panel").style.display, "", "panel opens on 900px root");
  openPdfCard(narrow);
  assert.equal(narrow.root.classList.contains("pxd-root--read"), true, "read-pane opens");
  assert.equal(q(narrow.root, ".pxd-panel").style.display, "none", "opening read-pane sheds panel on 900px root");

  // Now reopen panel on 900px root -> sheds read-pane
  q(narrow.root, ".pxd-toolbar__add").click();
  assert.equal(q(narrow.root, ".pxd-panel").style.display, "", "panel reopens");
  assert.equal(narrow.root.classList.contains("pxd-root--read"), false, "opening panel sheds read-pane on 900px root");

  // Wide root (1440px): both coexist; shrinking to 900px sheds panel first, keeping read-pane
  const wide = mountBoard({ width: 1440, height: 700 });
  t.after(() => { wide.view.dispose(); wide.restore(); });

  q(wide.root, ".pxd-toolbar__add").click();
  openPdfCard(wide);
  assert.equal(wide.root.classList.contains("pxd-root--read"), true, "read-pane opens on 1440px root");
  assert.equal(q(wide.root, ".pxd-panel").style.display, "", "panel stays open beside read-pane on 1440px root");

  wide.triggerResize(900);
  assert.equal(q(wide.root, ".pxd-panel").style.display, "none", "resize down to 900px sheds panel first");
  assert.equal(wide.root.classList.contains("pxd-root--read"), true, "read-pane stays open after panel sheds");
});

test("S4 CSS: light/dark tokens via bp3-dark/pxd-root--dark and reduced-motion support", () => {
  const navCss = readFileSync(new URL("../src/css/panel-nav.css", import.meta.url), "utf8");
  const railCss = readFileSync(new URL("../src/css/rail.css", import.meta.url), "utf8");
  assert.match(navCss, /\.pxd-panel__mru/);
  assert.match(navCss, /\.pxd-panel__picker-pop/);
  assert.match(navCss, /prefers-reduced-motion:\s*reduce/);
  assert.match(navCss, /\.pxd-root--motion-off/);
  assert.match(navCss, /\.bp3-dark \.pxd-root \.pxd-panel__picker-pop/);
  assert.match(navCss, /\.pxd-root--dark \.pxd-panel__picker-pop/);
  assert.doesNotMatch(navCss, /@media[^}]*prefers-color-scheme/, "dark theme comes from Roam markers, never prefers-color-scheme");
  assert.match(railCss, /\.pxd-root\.pxd-root--read:not\(\.pxd-root--read-stack\) \.pxd-panel/);
});
