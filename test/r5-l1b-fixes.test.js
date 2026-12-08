// Round 5 live fix round L1-B: toolbar, crumbs, switcher, finder, panel, Atlas.
import assert from "node:assert/strict";
import test from "node:test";

import { createAtlasShell, pushRecent } from "../src/atlas-shell.js";
import { createHost } from "../src/host/roam.js";
import { createAtlasIndex } from "../src/model/atlas-index.js";
import { buildBoard } from "../src/model/board.js";
import { boardPath } from "../src/model/board-path.js";
import { buildCrumbModel, unnamedBoardPlaceholder } from "../src/model/crumbs.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { initializeSettings, readSettings } from "../src/settings.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createChrome } from "../src/view/chrome.js";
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
