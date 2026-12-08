// Round 5 live fix round L1-B: toolbar, crumbs, switcher, finder, panel, Atlas.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createAtlasShell, pushRecent } from "../src/atlas-shell.js";
import { createHost } from "../src/host/roam.js";
import { createAtlasIndex } from "../src/model/atlas-index.js";
import { buildBoard } from "../src/model/board.js";
import { boardPath } from "../src/model/board-path.js";
import { buildCrumbModel, unnamedBoardPlaceholder } from "../src/model/crumbs.js";
import { recentChips } from "../src/model/finder-tree.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { initializeSettings, readSettings } from "../src/settings.js";
import { createAtlasView } from "../src/view/atlas-view.js";
import { createBoardFinder } from "../src/view/board-finder.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createChrome } from "../src/view/chrome.js";
import { createTooltip } from "../src/view/tooltip.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

function fakeSettingsAPI(initial = {}) {
  const store = new Map(Object.entries(initial));
  const writes = [];
  const api = {
    settings: {
      get: (id) => (store.has(id) ? store.get(id) : null),
      set: async (id, value) => {
        store.set(id, value);
        writes.push([id, value]);
      },
    },
  };
  return { api, store, writes };
}

test("L1B-1: initializeSettings migrates 3.54.1 bottom dock to left once, keeps user choice afterwards, and defaults fresh installs to left", async () => {
  // Upgrade path: 3.54.1 persisted dock-position: "bottom" without migration marker.
  const up = fakeSettingsAPI({ "dock-position": "bottom" });
  await initializeSettings(up.api);
  assert.equal(up.store.get("dock-position"), "left", "upgraded install moves from legacy bottom default to left");
  assert.equal(readSettings(up.api)["dock-position"], "left");
  assert.equal(up.store.get("dock-left-migrated"), true, "migration marker is persisted");

  // User picks bottom afterwards: a second initializeSettings must NOT override it.
  await up.api.settings.set("dock-position", "bottom");
  await initializeSettings(up.api);
  assert.equal(up.store.get("dock-position"), "bottom", "marker stops second run from overriding user choice");
  assert.equal(readSettings(up.api)["dock-position"], "bottom");

  // Upgrade path where user had explicitly picked "top": kept intact, marker written.
  const topUp = fakeSettingsAPI({ "dock-position": "top" });
  await initializeSettings(topUp.api);
  assert.equal(topUp.store.get("dock-position"), "top");
  assert.equal(topUp.store.get("dock-left-migrated"), true);

  // Fresh install: gets "left" and writes marker so picking "bottom" later is preserved.
  const fresh = fakeSettingsAPI();
  await initializeSettings(fresh.api);
  assert.equal(fresh.store.get("dock-position"), "left");
  assert.equal(fresh.store.get("dock-left-migrated"), true);
  await fresh.api.settings.set("dock-position", "bottom");
  await initializeSettings(fresh.api);
  assert.equal(fresh.store.get("dock-position"), "bottom");
});

test("L1B-2: Escape unlocks a locked tool via mountBoardView (tool button focus, root focus, pointer on board, More menu, selection)", (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  const fake = createFakeRoam();
  fake.seedBoard({
    uid: "boardEsc1",
    title: "Esc Board",
    children: [{ uid: "cardEsc1", string: "Card one", props: { plexus: { x: 40, y: 40, w: 220, h: 120 } } }],
  });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const session = acquireSession("boardEsc1", { host, settings: null, linkDelay: 0 });
  const mountEl = stub.document.createElement("div");
  mountEl._rect = { left: 0, top: 0, right: 900, bottom: 280, width: 900, height: 280 };
  stub.document.body.append(mountEl);
  const popped = [];
  const view = mountBoardView({
    host,
    session,
    mountEl,
    version: "3.54.1",
    crumbs: [{ uid: "rootEsc0", title: "Root" }, { uid: "boardEsc1", title: "Esc Board" }],
    onCrumb: (i) => popped.push(i),
    autofocus: true,
  });
  t.after(() => {
    view.dispose();
    session.release();
    resetSessions();
    restore();
  });
  view.root._rect = { left: 0, top: 0, right: 900, bottom: 280, width: 900, height: 280 };
  stub.flushFrames();

  const dockBtns = view.root.querySelectorAll(".pxd-dock__btn");
  const stickyBtn = dockBtns.find((b) => b.dataset.tool === "sticky");
  const selectBtn = dockBtns.find((b) => b.dataset.tool === "select");
  assert.ok(stickyBtn && selectBtn, "dock has sticky and select buttons");

  const lockSticky = () => {
    stub.dispatch(stickyBtn, "dblclick", {});
    assert.ok(stickyBtn.classList.contains("pxd-dock__btn--locked"), "sticky is locked after dblclick");
    assert.equal(stickyBtn.getAttribute("data-tip-state"), "locked");
  };
  const assertUnlocked = (label) => {
    assert.equal(stickyBtn.classList.contains("pxd-dock__btn--locked"), false, `${label}: sticky unlocked`);
    assert.ok(selectBtn.classList.contains("pxd-dock__btn--on"), `${label}: back to Select`);
    assert.deepEqual(popped, [], `${label}: Escape did not pop crumb`);
  };

  // 1) Focus on the tool button inside .pxd-dock.
  lockSticky();
  stickyBtn.focus();
  stub.dispatch(stickyBtn, "keydown", { key: "Escape" });
  assertUnlocked("focus on tool button");

  // 2) Focus on the board root.
  lockSticky();
  view.root.focus();
  stub.dispatch(view.root, "keydown", { key: "Escape" });
  assertUnlocked("focus on board root");

  // 3) Focus on body, pointer on board.
  lockSticky();
  stub.document.body.focus();
  stub.dispatch(view.root, "pointerenter", { clientX: 200, clientY: 150 });
  stub.dispatch(stub.window, "keydown", { key: "Escape" });
  assertUnlocked("pointer on board");

  // 4) Selection owns Escape first; second Escape unlocks the locked tool.
  lockSticky();
  const cardEl = view.root.querySelectorAll(".pxd-item").find((el) => el.getAttribute("data-uid") === "cardEsc1");
  assert.ok(cardEl, "card rendered");
  view.root.focus();
  // Select the card via Ctrl/Cmd+A (Select all) so selection is non-empty while sticky stays locked.
  stub.dispatch(view.root, "keydown", { key: "a", metaKey: true });
  stub.flushFrames();
  assert.ok(cardEl.classList.contains("pxd-item--selected"), "card selected");
  stub.dispatch(view.root, "keydown", { key: "Escape" });
  stub.flushFrames();
  assert.equal(cardEl.classList.contains("pxd-item--selected"), false, "first Escape clears selection");
  assert.ok(stickyBtn.classList.contains("pxd-dock__btn--locked"), "tool stays locked while selection owned Escape");
  stub.dispatch(view.root, "keydown", { key: "Escape" });
  assertUnlocked("second Escape after clearing selection");

  // 5) More menu owns Escape first; second Escape (even immediately within 600ms) unlocks the locked tool.
  const bar = view.root.querySelector(".pxd-dock__bar");
  const btns = view.root.querySelectorAll(".pxd-dock__btn");
  let y = 5;
  for (const b of btns) {
    Object.defineProperties(b, {
      offsetLeft: { configurable: true, value: 5 },
      offsetTop: { configurable: true, value: y },
      offsetWidth: { configurable: true, value: 34 },
      offsetHeight: { configurable: true, value: 34 },
    });
    b._rect = { left: 13, top: 60 + y, right: 47, bottom: 60 + y + 34, width: 34, height: 34 };
    y += 37;
  }
  bar._rect = { left: 8, top: 60, right: 52, bottom: 260, width: 44, height: 200 };
  // Force layoutDock via pointerenter on palette so More appears on 280px board.
  stub.dispatch(view.root.querySelector(".pxd-palette"), "pointerenter", {});
  const moreBtn = view.root.querySelector(".pxd-dock__more");
  assert.ok(moreBtn, "More button rendered on short board");
  lockSticky();
  moreBtn.click();
  const menu = view.root.querySelector(".pxd-dock__more-menu");
  assert.ok(menu, "More menu opened");
  stub.dispatch(menu, "keydown", { key: "Escape" });
  assert.equal(view.root.querySelector(".pxd-dock__more-menu"), null, "first Escape closes More menu");
  assert.ok(stickyBtn.classList.contains("pxd-dock__btn--locked"), "More menu owned first Escape; sticky stays locked");
  stub.dispatch(moreBtn, "keydown", { key: "Escape" });
  assertUnlocked("second Escape after closing More menu");
});

test("L1B-3: warm chevron switcher open issues zero Roam queries across q, async.q, backend.q, pull, pull_many", async (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  const fake = createFakeRoam();
  fake.seedPage({ title: "Work", uid: "pgWork" });
  fake.seedBoard({
    uid: "swB1",
    string: "{{[[diagram]]:Alpha Board}}",
    parent: "pgWork",
    props: { plexus: { v: 2 } },
    children: [{ uid: "swC1", string: "Card A", props: { plexus: { x: 20, y: 20, w: 200, h: 100 } } }],
  });
  fake.seedBoard({
    uid: "swB2",
    string: "{{[[diagram]]:Beta Board}}",
    parent: "pgWork",
    props: { plexus: { v: 2 } },
    children: [{ uid: "swC2", string: "Card B", props: { plexus: { x: 20, y: 20, w: 200, h: 100 } } }],
  });
  const counts = { q: 0, aq: 0, bq: 0, pull: 0, pm: 0, topQ: 0, topPull: 0 };
  const wrap = (obj, key, name) => {
    if (!obj || typeof obj[key] !== "function") return;
    const orig = obj[key].bind(obj);
    obj[key] = (...args) => { counts[name] += 1; return orig(...args); };
  };
  fake.api.data.async = fake.api.data.async || { q: async (...a) => fake.api.data.q(...a) };
  fake.api.data.backend = fake.api.data.backend || { q: async (...a) => fake.api.data.q(...a) };
  fake.api.q = fake.api.q || ((...a) => fake.api.data.q(...a));
  fake.api.pull = fake.api.pull || ((...a) => fake.api.data.pull(...a));
  wrap(fake.api.data, "q", "q");
  wrap(fake.api.data.async, "q", "aq");
  wrap(fake.api.data.backend, "q", "bq");
  wrap(fake.api.data, "pull", "pull");
  wrap(fake.api.data, "pull_many", "pm");
  wrap(fake.api, "q", "topQ");
  wrap(fake.api, "pull", "topPull");
  const resetCounts = () => { for (const k of Object.keys(counts)) counts[k] = 0; };

  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  pushRecent(fake.storage, "g", "swB1");
  pushRecent(fake.storage, "g", "swB2");
  pushRecent(fake.storage, "g", "deletedGhostUid");

  const shell = createAtlasShell({
    doc: stub.document,
    win: stub.window,
    host,
    storage: fake.storage,
    graph: () => "g",
    known: () => ["swB1", "swB2"],
    onScreenUid: () => "swB1",
    factories: {
      index: (opts) => createAtlasIndex({ ...opts, timers: { task: (fn) => { fn(); return () => {}; }, idle: (fn) => { fn(); return () => {}; }, later: (fn) => { fn(); return () => {}; } } }),
    },
  });
  const session = acquireSession("swB1", { host, settings: null, linkDelay: 0 });
  const mountEl = stub.document.createElement("div");
  mountEl._rect = { left: 0, top: 0, right: 900, bottom: 560, width: 900, height: 560 };
  stub.document.body.append(mountEl);

  const view = mountBoardView({
    host,
    session,
    mountEl,
    version: "3.54.1",
    crumbs: [{ uid: "swB1", title: "Alpha Board" }],
    onSwitchBoard: (anchor, { returnFocus, setOpen } = {}) => {
      const opened = shell.toggleFinder(anchor, "below", {
        currentUid: "swB1",
        returnFocus,
        onClose: () => setOpen?.(false),
      }) === true;
      setOpen?.(opened);
    },
    onCloseSwitchBoard: (anchor) => shell.hideFinder(anchor || null),
  });
  t.after(() => {
    shell.dispose();
    view.dispose();
    session.release();
    resetSessions();
    restore();
  });

  // Warm the index (first open or prewarm).
  shell.ensure();
  const warmed = shell.index().refresh();
  stub.flushTimers();
  await warmed;
  assert.ok(shell.index().version() > 0, "index is warm");

  const swBtn = view.root.querySelector(".pxd-crumb__switch");
  assert.ok(swBtn, "chevron rendered");

  // First warm open through chevron click (mousedown + pointerdown + click).
  const docMouseDown = [];
  stub.document.addEventListener("mousedown", (e) => docMouseDown.push(e.target));
  resetCounts();
  stub.dispatch(swBtn, "pointerdown", {});
  stub.dispatch(swBtn, "mousedown", {});
  stub.dispatch(swBtn, "click", {});
  assert.ok(shell.finder()?.isOpen(), "switcher opened on first warm click");
  assert.deepEqual(counts, { q: 0, aq: 0, bq: 0, pull: 0, pm: 0, topQ: 0, topPull: 0 }, "first warm open = 0 queries");
  assert.equal(docMouseDown.length, 0, "mousedown on switcher chevron does not leak to Roam document");

  // Close with Escape, then second warm open = 0 queries.
  stub.dispatch(stub.window, "keydown", { key: "Escape" });
  assert.equal(shell.finder()?.isOpen(), false);
  resetCounts();
  stub.dispatch(swBtn, "pointerdown", {});
  stub.dispatch(swBtn, "mousedown", {});
  stub.dispatch(swBtn, "click", {});
  assert.ok(shell.finder()?.isOpen(), "switcher opened on second warm click");
  assert.deepEqual(counts, { q: 0, aq: 0, bq: 0, pull: 0, pm: 0, topQ: 0, topPull: 0 }, "second warm open = 0 queries");
});

test("L1B-4: crumb rename shakes and keeps focus on empty Enter (named and unnamed), and traps Tab without leaving the field", (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  t.after(() => restore());
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const renames = [];
  const leaked = [];
  stub.document.addEventListener("keydown", (e) => leaked.push(e.key));

  const dailyHost = { uid: "12-07-2026", title: "December 7th, 2026", daily: true, shortDate: "Dec 7" };
  const unnamedBoard = buildBoard({
    ":block/uid": "dlyB1",
    ":block/string": "{{[[diagram]]}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      { ":block/uid": "dlyC1", ":block/string": "Daily scratch card", ":block/order": 0, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 220, ":h": 100 } }, ":block/children": [] },
    ],
  });
  const chrome = createChrome({
    doc: stub.document,
    root,
    settings: {},
    timers: { later: () => () => {}, frame: () => () => {} },
    crumbs: [{ uid: "dlyB1", title: "Untitled board" }],
    hostPage: dailyHost,
    board: unnamedBoard,
    on: {
      crumb: () => {},
      renameCurrent: (title) => { renames.push(title); return Promise.resolve(true); },
      switchBoard: () => {},
    },
  });
  t.after(() => chrome.dispose());

  // Open rename on unnamed placeholder board.
  stub.dispatch(root.querySelector(".pxd-crumb--current"), "click", {});
  const field = root.querySelector(".pxd-crumb__field");
  assert.ok(field, "rename field opened");
  assert.equal(field.value, "");
  let shakes = 0;
  field.animate = () => { shakes += 1; };

  // Enter on empty field must refuse, shake, mark invalid, and keep focus (never close!).
  const enterEv = stub.dispatch(field, "keydown", { key: "Enter" });
  assert.equal(enterEv.defaultPrevented, true, "Enter defaultPrevented");
  assert.equal(root.querySelector(".pxd-crumb__field"), field, "field stays open on empty Enter");
  assert.equal(shakes, 1, "field shakes once");
  assert.equal(field.getAttribute("aria-invalid"), "true", "field marked aria-invalid");
  assert.equal(stub.document.activeElement, field, "field keeps focus");
  assert.deepEqual(renames, [], "no rename committed");

  // Tab and Shift+Tab must be trapped (preventDefault no-op, focus stays in field, field stays open).
  const tabEv = stub.dispatch(field, "keydown", { key: "Tab" });
  assert.equal(tabEv.defaultPrevented, true, "Tab is trapped with preventDefault");
  assert.equal(root.querySelector(".pxd-crumb__field"), field, "Tab does not close field");
  assert.equal(stub.document.activeElement, field, "focus stays on rename field after Tab");
  const shiftTabEv = stub.dispatch(field, "keydown", { key: "Tab", shiftKey: true });
  assert.equal(shiftTabEv.defaultPrevented, true, "Shift+Tab is trapped with preventDefault");
  assert.equal(stub.document.activeElement, field, "focus stays on rename field after Shift+Tab");

  assert.deepEqual(leaked, [], "no key leaked to Roam");
});

test("L1B-5: unnamed board shows the same contextual name as its own crumb and as an ancestor crumb inside its nested board", () => {
  const dailyHost = { uid: "12-07-2026", title: "December 7th, 2026", daily: true, shortDate: "Dec 7" };
  const parentRaw = {
    ":block/uid": "dlyParent1",
    ":block/string": "{{[[diagram]]}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/parents": [{ ":db/id": 1 }],
    ":block/children": [
      { ":block/uid": "c1", ":block/string": "Daily scratch card", ":block/order": 0, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 220, ":h": 100 } }, ":block/children": [] },
      { ":block/uid": "dlyChild1", ":block/string": "{{[[diagram]]:Nested child}}", ":block/order": 1, ":block/props": { ":plexus": { ":v": 2, ":x": 260, ":y": 0, ":w": 220, ":h": 120 } }, ":block/children": [] },
    ],
  };
  const parentBoard = buildBoard(parentRaw);
  const childBoard = buildBoard({
    ":block/uid": "dlyChild1",
    ":block/string": "{{[[diagram]]:Nested child}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [],
  });

  // Own crumb when viewing the unnamed parent board.
  const ownModel = buildCrumbModel({
    hostPage: dailyHost,
    crumbs: [{ uid: "dlyParent1", title: "Untitled board" }],
    board: parentBoard,
  });
  const ownName = ownModel.current.title;
  assert.equal(ownName, "Daily scratch card", "own crumb derives first card name");

  // Ancestor crumb via boardPath + buildCrumbModel when viewing its nested child board.
  const path = boardPath([parentRaw], { uid: "dlyChild1", title: "Nested child" });
  const nestedModel = buildCrumbModel({
    hostPage: dailyHost,
    crumbs: path,
    board: childBoard,
  });
  const ancestorSeg = nestedModel.segments.find((s) => s.uid === "dlyParent1");
  assert.ok(ancestorSeg, "ancestor segment exists");
  assert.equal(ancestorSeg.title, ownName, "ancestor crumb uses the same naming function and shows 'Daily scratch card', not 'Untitled board'");

  // Also works when an unnamed ancestor has no children (daily fallback matches own crumb).
  const emptyParentRaw = {
    ":block/uid": "dlyEmpty1",
    ":block/string": "{{[[diagram]]}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/parents": [{ ":db/id": 1 }],
    ":block/children": [],
  };
  const emptyOwn = buildCrumbModel({
    hostPage: dailyHost,
    crumbs: [{ uid: "dlyEmpty1", title: "Untitled board" }],
    board: buildBoard(emptyParentRaw),
  });
  const emptyAnc = buildCrumbModel({
    hostPage: dailyHost,
    crumbs: boardPath([emptyParentRaw], { uid: "dlyChild1", title: "Nested child" }),
    board: childBoard,
  });
  assert.equal(
    emptyAnc.segments.find((s) => s.uid === "dlyEmpty1").title,
    emptyOwn.current.title,
    "empty daily unnamed ancestor matches own crumb ('Board · Dec 7')",
  );

  // Also works when unnamedBoardPlaceholder is fed an Atlas mini preview.
  assert.equal(
    unnamedBoardPlaceholder({
      mini: { rects: [{ type: "card", title: "Daily scratch card" }] },
      hostPage: dailyHost,
    }),
    "Daily scratch card",
  );
});

test("L1B-6: tool tooltip hides while that tool's flyout is open and never overlaps an open flyout", (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  t.after(() => restore());

  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  root._rect = { left: 0, top: 0, right: 900, bottom: 560, width: 900, height: 560 };
  stub.document.body.append(root);

  const timers = { later: (fn) => { fn(); return () => {}; }, frame: (fn) => { fn(); return () => {}; } };
  const chrome = createChrome({
    doc: stub.document,
    root,
    version: "3.54.1",
    settings: { get: (k) => (k === "tooltip-delay" ? "instant" : undefined) },
    timers,
    on: {},
  });
  const tooltip = createTooltip({
    doc: stub.document,
    root,
    timers,
    setting: (k) => (k === "tooltip-delay" ? "instant" : undefined),
  });
  t.after(() => { tooltip.dispose(); chrome.dispose(); });

  const dockBtns = root.querySelectorAll(".pxd-dock__btn");
  let y = 100;
  for (const b of dockBtns) {
    b._rect = { left: 12, top: y, right: 46, bottom: y + 34, width: 34, height: 34 };
    Object.defineProperties(b, {
      offsetLeft: { configurable: true, value: 4 },
      offsetTop: { configurable: true, value: y - 96 },
      offsetWidth: { configurable: true, value: 34 },
      offsetHeight: { configurable: true, value: 34 },
    });
    y += 37;
  }
  const stickyBtn = dockBtns.find((b) => b.dataset.tool === "sticky");
  const textBtn = dockBtns.find((b) => b.dataset.tool === "text");
  const flyout = root.querySelector(".pxd-dock__options");
  // Place flyout right next to Sticky button.
  flyout._rect = {
    left: 60,
    top: stickyBtn._rect.top - 6,
    right: 220,
    bottom: stickyBtn._rect.bottom + 36,
    width: 160,
    height: 76,
  };
  Object.defineProperties(flyout, {
    offsetWidth: { configurable: true, value: 160 },
    offsetHeight: { configurable: true, value: 76 },
  });
  Object.defineProperties(tooltip.el, {
    offsetWidth: { configurable: true, value: 180 },
    offsetHeight: { configurable: true, value: 72 },
  });

  // Activate & lock Sticky so its colour flyout is open.
  chrome.toolbar.setTool("sticky", true);
  assert.equal(flyout.style.display, "", "sticky options flyout is visible");

  // Hovering the active Sticky button while its flyout is open must NOT show the tooltip over the flyout.
  stub.dispatch(stickyBtn, "pointerover", { buttons: 0 });
  assert.equal(tooltip.isVisible(), false, "tooltip stays hidden for the tool whose flyout is open");

  // Hovering an adjacent tool (Text, right above Sticky) while Sticky's flyout is open must NOT overlap the flyout.
  stub.dispatch(textBtn, "pointerover", { buttons: 0 });
  if (tooltip.isVisible()) {
    const tl = parseFloat(tooltip.el.style.left);
    const tt = parseFloat(tooltip.el.style.top);
    const tr = tl + 180;
    const tb = tt + 72;
    const overlaps = tl < flyout._rect.right && tr > flyout._rect.left && tt < flyout._rect.bottom && tb > flyout._rect.top;
    assert.equal(overlaps, false, `adjacent tooltip (${tl},${tt}..${tr},${tb}) must not overlap open flyout (${flyout._rect.left},${flyout._rect.top}..${flyout._rect.right},${flyout._rect.bottom})`);
  }
});

test("L1B-7: outside click closing the More menu is consumed and does not place a sticky or change selection", async (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  const fake = createFakeRoam();
  fake.seedBoard({
    uid: "boardMore1",
    title: "More Test",
    children: [{ uid: "cardMore1", string: "Existing card", props: { plexus: { x: 200, y: 80, w: 200, h: 100 } } }],
  });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const session = acquireSession("boardMore1", { host, settings: null, linkDelay: 0 });
  const mountEl = stub.document.createElement("div");
  mountEl._rect = { left: 0, top: 0, right: 900, bottom: 280, width: 900, height: 280 };
  stub.document.body.append(mountEl);

  const view = mountBoardView({
    host,
    session,
    mountEl,
    version: "3.54.1",
    autofocus: true,
  });
  t.after(() => {
    view.dispose();
    session.release();
    resetSessions();
    restore();
  });
  view.root._rect = { left: 0, top: 0, right: 900, bottom: 280, width: 900, height: 280 };
  stub.flushFrames();

  // Size dock buttons so More appears on the 280px board.
  const dockBtns = view.root.querySelectorAll(".pxd-dock__btn");
  let y = 5;
  for (const b of dockBtns) {
    Object.defineProperties(b, {
      offsetLeft: { configurable: true, value: 5 },
      offsetTop: { configurable: true, value: y },
      offsetWidth: { configurable: true, value: 34 },
      offsetHeight: { configurable: true, value: 34 },
    });
    b._rect = { left: 13, top: 60 + y, right: 47, bottom: 60 + y + 34, width: 34, height: 34 };
    y += 37;
  }
  const bar = view.root.querySelector(".pxd-dock__bar");
  bar._rect = { left: 8, top: 60, right: 52, bottom: 260, width: 44, height: 200 };
  stub.dispatch(view.root.querySelector(".pxd-palette"), "pointerenter", {});

  // Select existing card, activate Sticky tool, then open More menu.
  view.root.focus();
  stub.dispatch(view.root, "keydown", { key: "a", metaKey: true });
  stub.flushFrames();
  const cardEl = view.root.querySelectorAll(".pxd-item").find((el) => el.getAttribute("data-uid") === "cardMore1");
  assert.ok(cardEl.classList.contains("pxd-item--selected"), "card initially selected");

  const stickyBtn = dockBtns.find((b) => b.dataset.tool === "sticky");
  stickyBtn.click();
  const moreBtn = view.root.querySelector(".pxd-dock__more");
  assert.ok(moreBtn, "More button exists");
  moreBtn.click();
  assert.ok(view.root.querySelector(".pxd-dock__more-menu"), "More menu opened");

  const countBefore = session.board.items.size;
  const writesBefore = fake.writesLog().length;

  // Outside click on the board viewport to close the More menu.
  const viewport = view.root.querySelector(".pxd-viewport") || view.root;
  const pdEv = stub.dispatch(viewport, "pointerdown", { button: 0, clientX: 500, clientY: 160, pointerId: 1 });
  stub.dispatch(viewport, "pointerup", { button: 0, clientX: 500, clientY: 160, pointerId: 1 });
  stub.dispatch(viewport, "click", { button: 0, clientX: 500, clientY: 160 });
  await session.idle();
  stub.flushFrames();

  assert.equal(view.root.querySelector(".pxd-dock__more-menu"), null, "More menu closed");
  assert.equal(pdEv.defaultPrevented, true, "closing pointerdown was consumed");
  assert.equal(session.board.items.size, countBefore, "no sticky placed by the closing click");
  assert.equal(fake.writesLog().length, writesBefore, "zero writes from closing click");
  assert.ok(cardEl.classList.contains("pxd-item--selected"), "existing selection unchanged by closing click");
});

test("L1B-8: right rail fits ~300px and ~200px short boards without clipping, and overflows lower-priority controls into More", (t) => {
  const runAt = (height) => {
    const stub = createDomStub();
    const restore = stub.install();
    const root = stub.document.createElement("div");
    root.className = "pxd-root";
    root._rect = { left: 0, top: 0, right: 900, bottom: height, width: 900, height };
    stub.document.body.append(root);
    const actions = [];
    const chrome = createChrome({
      doc: stub.document,
      root,
      version: "3.54.1",
      settings: { get: () => undefined },
      timers: { later: () => () => {}, frame: (fn) => { fn(); return () => {}; } },
      on: {
        savePng: () => actions.push("png"),
        openOutline: () => actions.push("outline"),
        editBlock: () => actions.push("edit"),
        toggleMinimap: () => actions.push("minimap"),
      },
    });
    const rail = root.querySelector(".pxd-rail");
    for (const b of rail.querySelectorAll(".pxd-rail__btn")) {
      Object.defineProperties(b, { offsetHeight: { configurable: true, value: 28 }, offsetWidth: { configurable: true, value: 28 } });
    }
    const extra = rail.querySelector(".pxd-rail__extra");
    Object.defineProperties(extra, { offsetHeight: { configurable: true, value: 40 }, offsetWidth: { configurable: true, value: 30 } });
    chrome.toolbar.layoutDock();
    return { stub, restore, root, chrome, rail, extra, actions };
  };

  // Tall board (560px): all 8 buttons + extra visible, no More button.
  const tall = runAt(560);
  t.after(() => { tall.chrome.dispose(); tall.restore(); });
  assert.equal(tall.extra.classList.contains("pxd-rail__extra--overflow"), false, "560px keeps zoom/badge extra");
  assert.equal(tall.rail.querySelector(".pxd-rail__more"), null, "560px needs no rail More");

  // 300px inline board (height budget = 284px): extra hides so all 8 buttons (248px) fit with zero clip.
  const mid = runAt(300);
  t.after(() => { mid.chrome.dispose(); mid.restore(); });
  assert.equal(mid.extra.classList.contains("pxd-rail__extra--overflow"), true, "300px hides extra so version badge is never clipped");
  const visibleBtns300 = mid.rail.querySelectorAll(".pxd-rail__btn").filter((b) => !b.classList.contains("pxd-rail__btn--overflow"));
  const h300 = visibleBtns300.length * 28 + Math.max(0, visibleBtns300.length - 1) * 2 + 10;
  assert.ok(h300 <= 300 - 16, `300px rail content (${h300}px) fits within 284px budget without clipping`);

  // Very short board (200px, budget = 184px): overflows lower-priority buttons into More while keeping zoom/fit/fullscreen.
  const short = runAt(200);
  t.after(() => { short.chrome.dispose(); short.restore(); });
  assert.equal(short.extra.classList.contains("pxd-rail__extra--overflow"), true);
  const railMore = short.rail.querySelector(".pxd-rail__more");
  assert.ok(railMore, "200px board shows rail More button");
  const visible200 = short.rail.querySelectorAll(".pxd-rail__btn").filter((b) => !b.classList.contains("pxd-rail__btn--overflow"));
  const h200 = visible200.length * 28 + Math.max(0, visible200.length - 1) * 2 + 10;
  assert.ok(h200 <= 200 - 16, `200px rail content (${h200}px) fits within 184px budget without clipping`);
  assert.ok(!short.rail.querySelector(".pxd-rail__fullscreen").classList.contains("pxd-rail__btn--overflow"), "Maximize stays visible");
  assert.ok(!short.rail.querySelector(".pxd-rail__zoom-in").classList.contains("pxd-rail__btn--overflow"), "Zoom in stays visible");

  // Clicking rail More opens menu with overflowed items; clicking an item fires its action and closes the menu.
  railMore.click();
  const menu = short.rail.querySelector(".pxd-rail__more-menu");
  assert.ok(menu, "rail More menu opens");
  const editItem = menu.querySelectorAll(".pxd-rail__more-item").find((el) => /edit block/i.test(el.textContent));
  assert.ok(editItem, "overflowed Edit Block appears in rail More menu");
  editItem.click();
  assert.deepEqual(short.actions, ["edit"]);
  assert.equal(short.rail.querySelector(".pxd-rail__more-menu"), null, "rail More menu closes after pick");
});

test("L1B-10: finder tree guide lines render for depth >= 1 with visible theme tokens in light and dark modes", () => {
  const css = readFileSync(new URL("../src/css/board-finder.css", import.meta.url), "utf8");
  const afterMatch = css.match(/\.pxd-finder\.pxd-tokens\s+\.pxd-finder__row::after\s*\{([^}]*)\}/);
  assert.ok(afterMatch, "row::after guide rule exists");
  const body = afterMatch[1];
  // Must render for depth >= 1 (not depth - 1 which hides all depth-1 guides under Pages / Daily notes).
  assert.doesNotMatch(body, /--pxd-finder-depth,\s*0\)\s*-\s*1/, "guide width covers depth >= 1 (no - 1 hiding depth 1)");
  assert.match(body, /width:\s*calc\(14px\s*\*\s*var\(--pxd-finder-depth,\s*0\)\)/, "guide width scales directly with depth");
  // Must use --pxd-border-strong (not low-contrast --pxd-border at 0.65 opacity which was 1.18:1 on dark).
  assert.match(body, /repeating-linear-gradient[\s\S]*--pxd-border-strong/, "guide lines use visible --pxd-border-strong token");
  // Dark mode uses explicit theme-token contrast rule without prefers-color-scheme or hex literals.
  assert.equal(css.includes("prefers-color-scheme"), false);
  assert.equal(/#[0-9a-f]{3,6}\b/i.test(css), false);
});

test("L1B-11: finder Recent chips wrap cleanly without shrinking to empty/1-letter labels and name page, unnamed, and nested boards", (t) => {
  const css = readFileSync(new URL("../src/css/board-finder.css", import.meta.url), "utf8");
  const recentMatch = css.match(/\.pxd-finder\.pxd-tokens\s+\.pxd-finder__recent\s*\{([^}]*)\}/);
  assert.ok(recentMatch, "recent container rule exists");
  assert.match(recentMatch[1], /flex-wrap:\s*wrap/, "recent chips wrap instead of crushing 5 chips onto one 304px line");
  const chipMatch = css.match(/\.pxd-finder\.pxd-tokens\s+button\.pxd-finder__chip\s*\{([^}]*)\}/);
  assert.ok(chipMatch, "recent chip rule exists");
  assert.match(chipMatch[1], /flex:\s*0\s+0\s+auto|flex-shrink:\s*0/, "recent chips never shrink past their label width");

  // Data + view test with a named page board, an unnamed page board, an unnamed daily board, and a nested board.
  const entries = [
    { uid: "pgB1", title: "Sanitation Plan", pageTitle: "Ops/Quality", kind: "plexus", mini: null },
    { uid: "unPg1", title: "", pageTitle: "Projects/Roadmap", kind: "plexus", mini: null },
    { uid: "unDay1", title: "", day: "2026-12-07", pageUid: "12-07-2026", pageTitle: "December 7th, 2026", kind: "plexus", mini: { rects: [{ type: "card", title: "Daily scratch card" }] } },
    { uid: "unDayEmpty", title: "", day: "2026-12-07", pageUid: "12-07-2026", pageTitle: "December 7th, 2026", kind: "plexus", mini: null },
    { uid: "nestB1", title: "R5 C", parent: "pgB1", root: "pgB1", pageTitle: "Ops/Quality", kind: "plexus", mini: null },
  ];
  const byUid = new Map(entries.map((e) => [e.uid, e]));
  const chips = recentChips(["pgB1", "unPg1", "unDay1", "unDayEmpty", "nestB1"], { get: (u) => byUid.get(u) });
  assert.deepEqual(
    chips.map((c) => c.name),
    ["Sanitation Plan", "Roadmap", "Daily scratch card", "Mon, Dec 7, 2026", "R5 C"],
    "recentChips produces readable names for page, unnamed page, unnamed daily, and nested boards",
  );

  // Rendered DOM chips inside createBoardFinder show full names in both light and dark themes.
  for (const dark of [false, true]) {
    const stub = createDomStub();
    const restore = stub.install();
    try {
      if (dark) {
        stub.document.body.classList.add("bp3-dark");
      } else {
        stub.document.body.style.backgroundColor = "rgb(255, 255, 255)";
        stub.window.getComputedStyle = (node) => ({ backgroundColor: node?.style?.backgroundColor || "", getPropertyValue: () => "" });
      }
      const anchor = stub.document.createElement("div");
      anchor._rect = { left: 0, top: 80, right: 200, bottom: 110, width: 200, height: 30 };
      stub.document.body.append(anchor);
      const finder = createBoardFinder({
        doc: stub.document,
        win: stub.window,
        index: { version: () => 1, entries: () => entries, get: (u) => byUid.get(u) || null, subscribe: () => () => {} },
        getRecent: () => ["pgB1", "unPg1", "unDay1", "unDayEmpty", "nestB1"],
      });
      finder.show({ node: anchor });
      const labels = finder.root().querySelectorAll(".pxd-finder__chip-name").map((el) => el.textContent);
      assert.deepEqual(labels, ["Sanitation Plan", "Roadmap", "Daily scratch card", "Mon, Dec 7, 2026", "R5 C"]);
      assert.equal(finder.root().classList.contains(dark ? "pxd-tokens--dark" : "pxd-tokens--light"), true);
      finder.destroy();
    } finally {
      restore();
    }
  }
});

test("L1B-12: Atlas watches bp3-dark while open, repaints on theme switch, and disconnects its observer on close", (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  const observers = [];
  const origMO = stub.window.MutationObserver;
  const origGlobalMO = globalThis.MutationObserver;
  class FakeMO {
    constructor(cb) {
      this.cb = cb;
      this.targets = [];
      this.disconnected = false;
      observers.push(this);
    }
    observe(target, opts) { this.targets.push({ target, opts }); }
    disconnect() { this.disconnected = true; }
    fire() { this.cb([{ type: "attributes", attributeName: "class" }]); }
  }
  stub.window.MutationObserver = FakeMO;
  globalThis.MutationObserver = FakeMO;
  t.after(() => {
    stub.window.MutationObserver = origMO;
    globalThis.MutationObserver = origGlobalMO;
    restore();
  });

  const mount = stub.document.createElement("div");
  mount.className = "roam-body-main";
  stub.document.body.append(mount);
  let themeIsDark = false;
  stub.window.getComputedStyle = () => ({
    backgroundColor: themeIsDark ? "rgb(30, 42, 53)" : "rgb(255, 255, 255)",
    getPropertyValue: (name) => {
      if (name === "--pxd-surface") return themeIsDark ? "#1e2a35" : "#ffffff";
      if (name === "--pxd-card") return themeIsDark ? "#26333f" : "#ffffff";
      if (name === "--pxd-text") return themeIsDark ? "#e6edf3" : "#1f2937";
      return "";
    },
  });

  const index = {
    version: () => 1,
    entries: () => [{ uid: "atB1", title: "Atlas Board", pageUid: "pg1", pageTitle: "Home", kind: "plexus", ancestors: [], orderPath: [0], boards: 0, cards: 2, mini: null }],
    get: (u) => (u === "atB1" ? { uid: "atB1", title: "Atlas Board", pageUid: "pg1", pageTitle: "Home", kind: "plexus", ancestors: [], orderPath: [0], boards: 0, cards: 2, mini: null } : null),
    subscribe: () => () => {},
    ensureMinis: () => {},
    names: () => ({ has: () => null, list: () => [] }),
    created: () => new Set(),
    refresh: () => Promise.resolve(),
  };

  let draws = 0;
  const origCreateElement = stub.document.createElement.bind(stub.document);
  stub.document.createElement = (tag) => {
    const node = origCreateElement(tag);
    if (tag === "canvas") {
      node.getContext = () => ({
        save() {}, restore() {}, setTransform() {}, clearRect() { draws += 1; },
        fillRect() {}, strokeRect() {}, rect() {}, beginPath() {}, moveTo() {}, lineTo() {},
        quadraticCurveTo() {}, arcTo() {}, closePath() {}, fill() {}, stroke() {}, clip() {},
        arc() {}, fillText() {}, measureText: (s) => ({ width: String(s || "").length * 7 }),
        setLineDash() {},
      });
    }
    return node;
  };

  const view = createAtlasView({
    doc: stub.document,
    win: stub.window,
    mount: () => mount,
    index,
    actions: { canDrop: () => ({ ok: false }), move: async () => ({ ok: false }) },
    insets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  });
  t.after(() => view.destroy());

  // Closed: zero MutationObservers exist.
  assert.equal(observers.length, 0, "no theme observer before Atlas opens");

  // Open in light theme: exactly ONE theme observer attached.
  view.show();
  stub.flushFrames();
  const root = stub.document.querySelector(".pxd-atlas");
  assert.ok(root, "atlas root mounted");
  assert.equal(root.classList.contains("pxd-tokens--dark"), false, "starts in light mode");
  assert.equal(observers.length, 1, "one MutationObserver added on open");
  assert.equal(observers[0].disconnected, false);

  // Switch Roam to dark theme while Atlas stays open: class updates and canvas repaints.
  const drawsBeforeDark = draws;
  themeIsDark = true;
  stub.document.body.classList.add("bp3-dark");
  observers[0].fire();
  stub.flushFrames();
  assert.equal(root.classList.contains("pxd-tokens--dark"), true, "Atlas root switches to dark token class live");
  assert.ok(draws > drawsBeforeDark, "Atlas canvas repaints when bp3-dark is added");

  // Switch back to light theme while still open.
  const drawsBeforeLight = draws;
  themeIsDark = false;
  stub.document.body.classList.remove("bp3-dark");
  observers[0].fire();
  stub.flushFrames();
  assert.equal(root.classList.contains("pxd-tokens--dark"), false, "Atlas root switches back to light live");
  assert.ok(draws > drawsBeforeLight, "Atlas canvas repaints when bp3-dark is removed");

  // Close Atlas: observer is disconnected.
  view.hide({ fade: false });
  assert.equal(observers[0].disconnected, true, "theme observer disconnected on close");
});
