import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createAtlasIndex } from "../src/model/atlas-index.js";
import { createAtlasView } from "../src/view/atlas-view.js";
import { createAtlasShell, FORCED_FULLSCREEN_MS, pushRecent, readRecent, RECENT_MAX, recentKey, willPaintEntry } from "../src/atlas-shell.js";
import { COVER_MS } from "../src/model/atlas-route.js";
import { NAV_CLASS } from "../src/view/atlas-tab.js";
import { TOPBAR_CLASS } from "../src/view/topbar-button.js";

function fakeHistory() {
  const h = {
    state: null,
    pushes: 0,
    backs: 0,
    pushState(s) { h.state = s; h.pushes += 1; },
    replaceState(s) { h.state = s; },
    back() { h.backs += 1; h.state = null; },
  };
  return h;
}

function setup({ flags = {}, entries = {}, settings = {}, onScreen = null, active = () => true, openInPlace = undefined } = {}) {
  const stub = createDomStub({});
  const restore = stub.install();
  const doc = stub.document;
  const content = doc.createElement("div");
  content.className = "roam-sidebar-content";
  const allPages = doc.createElement("div");
  allPages.className = "log-button rm-left-sidebar__all-pages";
  content.append(allPages);
  doc.body.append(content);
  const bar = doc.createElement("div");
  bar.className = "rm-topbar";
  const leftSpacer = doc.createElement("div");
  leftSpacer.className = "rm-topbar__left-spacer";
  bar.append(leftSpacer);
  doc.body.append(bar);

  const made = { index: 0, actions: 0, view: 0 };
  const log = [];
  let viewArgs = null;
  let open = false;
  const index = {
    prewarms: 0,
    touched: [],
    stale: 0,
    disposed: false,
    get: (uid) => entries[uid] || null,
    prewarm() { index.prewarms += 1; },
    touch(uid) { index.touched.push(uid); },
    touchAll() { index.stale += 1; },
    titled: [],
    applyTitle(uid, title) { index.titled.push([uid, title]); },
    refresh: async () => {},
    entries: () => Object.values(entries),
    dispose() { index.disposed = true; },
  };
  let moveCalls = 0;
  const factories = {
    index: (opts) => { made.index += 1; index.known = opts.known; return index; },
    actions: () => {
      made.actions += 1;
      return {
        canDrop: () => ({ ok: true, label: "" }),
        move: async () => { moveCalls += 1; return { ok: true, label: "Moved", undo: async () => { log.push("undo"); } }; },
      };
    },
    view: (args) => {
      made.view += 1;
      viewArgs = args;
      return {
        show(opts) { open = true; log.push(["show", opts.focusUid ?? null]); },
        hide(opts) { open = false; log.push(["hide", Boolean(opts?.fade)]); },
        isOpen: () => open,
        zoomIntoTile: async (uid) => { log.push(["zoom", uid]); },
        toast: () => ({ update() {}, close() {} }),
        destroy() { log.push("destroy"); },
      };
    },
  };
  const history = fakeHistory();
  const opened = [];
  let moved = 0;
  let idleRun = null;
  const shell = createAtlasShell({
    active,
    doc,
    win: stub.window,
    host: { openBlock: (uid) => { opened.push(uid); }, openPage: () => {}, openInSidebar: () => {} },
    history,
    storage: stub.window.localStorage,
    graph: () => "G",
    settings: () => settings,
    flags: () => flags,
    known: () => ["guard1"],
    idle: (fn) => { idleRun = fn; return () => { idleRun = null; }; },
    onScreenUid: () => onScreen,
    ...(openInPlace ? { openInPlace } : {}),
    onMoved: () => { moved += 1; },
    factories,
  });
  return {
    stub, restore, doc, shell, made, log, index, history, opened, allPages,
    view: () => viewArgs,
    moved: () => moved,
    moveCalls: () => moveCalls,
    runIdle: () => { const fn = idleRun; idleRun = null; fn?.(); },
    idlePending: () => Boolean(idleRun),
  };
}

test("nothing of the Atlas is made at load: no index, no view, no read", () => {
  const t = setup();
  try {
    t.shell.load();
    t.shell.reconcile();
    assert.deepEqual(t.made, { index: 0, actions: 0, view: 0 });
    assert.ok(t.doc.querySelector(`.${NAV_CLASS}`), "the sidebar entry is the one thing load adds");
  } finally { t.restore(); }
});

test("prewarm waits for the first board to mount, runs in an idle slot, once, and not while the document is hidden", () => {
  const t = setup();
  try {
    t.shell.reconcile();
    assert.equal(t.idlePending(), false);
    t.doc.hidden = true;
    t.shell.boardMounted("b1");
    assert.equal(t.idlePending(), false, "hidden: nothing scheduled");
    t.doc.hidden = false;
    t.shell.reconcile();
    assert.equal(t.idlePending(), true, "the reconcile tick schedules it once visible");
    assert.equal(t.made.view, 0, "still nothing built until the idle slot");
    t.runIdle();
    assert.deepEqual(t.made, { index: 1, actions: 1, view: 1 });
    assert.equal(t.index.prewarms, 1);
    t.shell.boardMounted("b2");
    t.shell.reconcile();
    assert.equal(t.idlePending(), false, "prewarm runs once a session");
    assert.deepEqual(t.index.known().sort(), ["b1", "b2", "guard1"], "known(): what start code knows plus every uid seen mounting");
  } finally { t.restore(); }
});

test("the atlasPrewarm kill switch stops the idle prewarm and the hover prewarm; open still builds", () => {
  const t = setup({ flags: { atlasPrewarm: false } });
  try {
    t.shell.boardMounted("b1");
    t.shell.reconcile();
    assert.equal(t.idlePending(), false);
    t.shell.prewarm();
    assert.equal(t.made.view, 0);
    t.shell.open();
    assert.equal(t.made.view, 1);
    assert.deepEqual(t.log, [["show", null]]);
    assert.equal(t.history.pushes, 1);
  } finally { t.restore(); }
});

test("hovering the entry for 80 ms prewarms; the click toggles open and closed through history", () => {
  const t = setup({ onScreen: "zoomed1" });
  try {
    t.shell.reconcile();
    const node = t.doc.querySelector(`.${NAV_CLASS}`);
    t.stub.dispatch(node, "pointerenter", {});
    t.stub.flushTimers();
    assert.equal(t.made.view, 1);
    assert.equal(t.index.prewarms, 1);
    t.stub.dispatch(node, "click", { button: 0 });
    assert.deepEqual(t.log.at(-1), ["show", "zoomed1"], "centred on the board on screen");
    assert.equal(t.shell.isOpen(), true);
    t.stub.dispatch(node, "click", { button: 0 });
    assert.deepEqual(t.log.at(-1), ["hide", false]);
    assert.equal(t.history.backs, 1, "close goes back over the Atlas entry");
  } finally { t.restore(); }
});

test("touch hooks reach the index once it exists, and are free before", () => {
  const t = setup();
  try {
    t.shell.touch("a");
    t.shell.touchAll();
    t.shell.open();
    t.shell.touch("a");
    t.shell.touchAll();
    assert.deepEqual(t.index.touched, ["a"]);
    assert.equal(t.index.stale, 1);
  } finally { t.restore(); }
});

test("a tile click covers until the board's first paint, then fades; forced full screen is one-shot", async () => {
  const t = setup({ entries: { b1: { uid: "b1", kind: "plexus" } } });
  try {
    t.shell.open();
    t.view().onOpen("b1");
    await Promise.resolve();
    assert.deepEqual(t.opened, ["b1"]);
    assert.ok(t.log.some((e) => Array.isArray(e) && e[0] === "zoom" && e[1] === "b1"));
    assert.equal(t.shell.isOpen(), true, "the Atlas stays as the cover");
    assert.equal(t.shell.takeForcedFullscreen("other"), false, "another board does not take it");
    assert.equal(t.shell.takeForcedFullscreen("b1"), true, "mount() takes it");
    assert.equal(t.shell.takeForcedFullscreen("b1"), false, "once");
    t.shell.boardPainted("b1");
    assert.deepEqual(t.log.at(-1), ["hide", true]);
  } finally { t.restore(); }
});

test("the cover hides at 1,500 ms when the board never paints, and a non-Plexus tile hides when the zoom ends", async () => {
  const t = setup({ entries: { b1: { uid: "b1", kind: "plexus" }, n1: { uid: "n1", kind: "native" } } });
  try {
    t.shell.open();
    t.view().onOpen("b1");
    const timer = [...t.stub.timers].find((x) => x.ms === COVER_MS);
    assert.ok(timer, "one cover timer at COVER_MS");
    t.stub.flushTimers();
    assert.deepEqual(t.log.at(-1), ["hide", false]);
    t.shell.open();
    t.view().onOpen("n1");
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(t.log.at(-1), ["hide", false], "nothing to wait for");
  } finally { t.restore(); }
});

test("an expired forced full screen is dropped", () => {
  let now = 1000;
  const stub = createDomStub({});
  const restore = stub.install();
  try {
    const shell = createAtlasShell({
      doc: stub.document, win: stub.window, host: { openBlock: () => {} }, history: fakeHistory(), now: () => now,
      factories: { index: () => ({ get: () => null, dispose() {} }), actions: () => ({}), view: () => ({ show() {}, hide() {}, isOpen: () => true, zoomIntoTile: async () => {}, destroy() {} }) },
    });
    shell.open();
    shell.route.openTile("b1", {});
    now += FORCED_FULLSCREEN_MS + 1;
    assert.equal(shell.takeForcedFullscreen("b1"), false);
    shell.dispose();
  } finally { restore(); }
});

test("a move and its Undo both clear the path cache and refresh crumbs", async () => {
  const t = setup();
  try {
    t.shell.open();
    const result = await t.view().actions.move("b1", { type: "page", uid: "p" });
    assert.equal(t.moveCalls(), 1);
    assert.equal(t.moved(), 1);
    await result.undo();
    assert.equal(t.moved(), 2);
    assert.deepEqual(t.log.filter((e) => e === "undo"), ["undo"]);
  } finally { t.restore(); }
});

test("recent: newest first, deduped, 12 kept, per graph", () => {
  const stub = createDomStub({});
  const storage = stub.window.localStorage;
  for (let i = 0; i < 15; i += 1) pushRecent(storage, "G", `u${i}`);
  pushRecent(storage, "G", "u10");
  const list = readRecent(storage, "G");
  assert.equal(list.length, RECENT_MAX);
  assert.deepEqual(list.slice(0, 3), ["u10", "u14", "u13"]);
  assert.deepEqual(readRecent(storage, "H"), []);
  assert.equal(recentKey("G"), "plexus-diagram:atlas-recent:G");
});

test("willPaint: v2 boards paint; restored and Roam-shape diagrams do not; others follow auto-enhance", () => {
  assert.equal(willPaintEntry({ kind: "plexus" }), true);
  assert.equal(willPaintEntry({ kind: "plexus", restored: true }), false);
  assert.equal(willPaintEntry({ kind: "native" }), false);
  assert.equal(willPaintEntry({ kind: "roam" }, { autoEnhance: true }), true);
  assert.equal(willPaintEntry({ kind: "roam" }, { autoEnhance: false }), false);
});

test("unload leaves no sidebar node, no listener, no timer, and puts history back", () => {
  const t = setup();
  try {
    const before = t.stub.listenerCount();
    t.shell.reconcile();
    t.stub.dispatch(t.doc.querySelector(`.${NAV_CLASS}`), "pointerenter", {});
    t.stub.dispatch(t.doc.querySelector(`.${TOPBAR_CLASS}`), "pointerenter", {});
    t.shell.boardMounted("b1");
    t.shell.open();
    t.shell.dispose();
    assert.equal(t.doc.querySelector(`.${NAV_CLASS}`), null);
    assert.equal(t.doc.querySelector(`.${TOPBAR_CLASS}`), null, "nor the top bar button");
    assert.equal(t.stub.listenerCount(), before);
    assert.equal(t.stub.timers.size, 0);
    assert.equal(t.idlePending(), false);
    assert.ok(t.log.includes("destroy"));
    assert.equal(t.index.disposed, true);
    assert.equal(t.history.state, null, "the Atlas entry does not outlive the extension");
  } finally { t.restore(); }
});

test("a build that throws leaves nothing half made and does not break the caller", () => {
  const stub = createDomStub({});
  const restore = stub.install();
  const warn = console.warn;
  console.warn = () => {};
  try {
    let disposed = false;
    const shell = createAtlasShell({
      doc: stub.document, win: stub.window, host: {}, history: fakeHistory(),
      factories: { index: () => ({ dispose() { disposed = true; } }), actions: () => ({}), view: () => { throw new Error("no DOM"); } },
    });
    let warned = 0;
    console.warn = () => { warned += 1; };
    const debug = console.debug;
    console.debug = () => {};
    shell.prewarm();
    console.debug = debug;
    assert.equal(warned, 0, "a failed background prewarm does not warn");
    assert.equal(shell.built(), false);
    assert.equal(shell.index(), null);
    assert.equal(disposed, true);
    shell.dispose();
  } finally { console.warn = warn; restore(); }
});

test("levels section 10: forceFullscreen arms the same one-shot without opening anything; it expires like the tile's", () => {
  let now = 1000;
  const stub = createDomStub({});
  const restore = stub.install();
  const opened = [];
  try {
    const shell = createAtlasShell({
      doc: stub.document, win: stub.window, host: { openBlock: (uid) => opened.push(uid) }, history: fakeHistory(), now: () => now,
      factories: { index: () => ({ get: () => null, dispose() {} }), actions: () => ({}), view: () => ({ show() {}, hide() {}, isOpen: () => true, zoomIntoTile: async () => {}, destroy() {} }) },
    });
    shell.forceFullscreen("b1");
    assert.deepEqual(opened, [], "the caller opens the block");
    assert.equal(shell.takeForcedFullscreen("b2"), false);
    assert.equal(shell.takeForcedFullscreen("b1"), true);
    assert.equal(shell.takeForcedFullscreen("b1"), false, "once");
    shell.forceFullscreen("b1");
    shell.forceFullscreen("b3");
    assert.equal(shell.takeForcedFullscreen("b1"), false, "a later arm replaces it");
    shell.forceFullscreen("b3");
    now += FORCED_FULLSCREEN_MS + 1;
    assert.equal(shell.takeForcedFullscreen("b3"), false);
    shell.dispose();
  } finally { restore(); }
});

test("feature wiring: forced full screen in both mount branches, cover on paint and on adopt, route branches, move hook", () => {
  const src = readFileSync(new URL("../src/feature.js", import.meta.url), "utf8");
  assert.match(src, /const forcedFull = !isSecondaryMount\(rec\) && !routeLeftZoomedDiagram\(uid\) && atlasShell\?\.takeForcedFullscreen\(uid\) === true;/);
  assert.equal(src.split("settings[SETTING_IDS.fullscreenOnZoom] !== false || forcedFull").length - 1, 2, "fresh mount and claimAlive adopt");
  assert.match(src, /function notePaint\(rec, snap\) \{\n[^\n]*\n\s*atlasShell\?\.boardPainted\(currentUid\(rec\)\);/);
  assert.match(src, /An adopted board is already painted[^\n]*\n\s*atlasShell\?\.boardPainted\(uid\);/);
  // Fix BC: an in-place entry from before a reload on the same hash is not a navigation either (feature.test.js).
  // Fix R3: the board history sees every popstate, the Atlas's too (an owed board step is written once the Atlas closes).
  assert.match(src, /function onPopstate\(event\) \{\n\s*const surfaceTook = surfacePopstate\(event\);\n\s*const atlasTook = atlasShell\?\.popstate\(event\) === true;\n\s*const boardTook = boardPopstate\(event\);\n(?:\s*nav\w+\(\w*\);\n)*\s*if \(surfaceTook \|\| atlasTook \|\| boardTook\) return;\n(?:\s*\/\/[^\n]*\n)*\s*if \(boardHistory\.stale\(event\)\) return;\n\s*onNavigate\(\);/);
  assert.match(src, /lifecycle\.event\(win, "popstate", onPopstate\)/);
  assert.match(src, /function onHash\(event\) \{\n(?:\s*closeChooser\(\);\n)?\s*atlasShell\?\.hashchange\(\);/);
  assert.match(src, /function refreshCrumbsAfterMove\(\) \{\n\s*pathCache\.clear\(\);/);
  assert.match(src, /onMoved: refreshCrumbsAfterMove/);
  assert.match(src, /atlasShell\?\.dispose\(\);/);
  assert.ok(!src.includes("pxd-atlas"), "start code never spells the Atlas class prefix");
  const shellSrc = readFileSync(new URL("../src/atlas-shell.js", import.meta.url), "utf8");
  assert.ok(!shellSrc.includes("pxd-atlas"));
});

test("D1: the user's Back off the Atlas on the same hash does not run onNavigate (no forced full screen)", () => {
  const t = setup();
  try {
    let navigations = 0;
    const onNavigate = () => { navigations += 1; };
    const onPopstate = (event) => { if (t.shell.popstate(event)) return; onNavigate(); };
    t.shell.open();
    assert.equal(t.shell.isOpen(), true);
    t.history.state = null; // the browser's Back landed on the entry below, same hash
    onPopstate({ state: null });
    assert.equal(navigations, 0);
    assert.equal(t.shell.isOpen(), false);
    onPopstate({ state: null }); // Atlas not showing and not ours: a real navigation
    assert.equal(navigations, 1);
  } finally { t.restore(); }
});

test("E3c: Enabled off removes the entry and closes an open Atlas through the route; Enabled on brings the entry back", () => {
  const t = setup();
  try {
    t.shell.reconcile();
    t.shell.open();
    assert.equal(t.shell.isOpen(), true);
    assert.ok(t.doc.querySelector(`.${NAV_CLASS}`));
    t.shell.deactivate();
    assert.equal(t.doc.querySelector(`.${NAV_CLASS}`), null, "the entry goes at once");
    assert.equal(t.shell.isOpen(), false);
    assert.equal(t.history.backs, 1, "closed through the route");
    assert.equal(t.history.state, null, "history.state is not ours");
    t.shell.deactivate();
    assert.equal(t.history.backs, 1, "a closed Atlas is not closed twice");
    t.shell.reconcile();
    assert.ok(t.doc.querySelector(`.${NAV_CLASS}`), "the entry is back");
    const src = readFileSync(new URL("../src/feature.js", import.meta.url), "utf8");
    const handler = src.slice(src.indexOf("lifecycle.add(onSettingsChange("));
    assert.match(handler, /if \(!active\(\)\) \{\n\s*atlasShell\?\.deactivate\(\);\n[^\n]*unmount\(rec\);\n\s*return;/);
    assert.match(handler.slice(0, handler.indexOf("}));")), /\n\s*reconcile\(\);\n/, "turning back on reaches reconcile()");
  } finally { t.restore(); }
});

test("R3-C5: with Enabled off, Back onto an Atlas entry leaves the Atlas closed and is an ordinary navigation", () => {
  let on = true;
  const t = setup({ active: () => on });
  try {
    t.shell.reconcile();
    t.shell.open();
    const atlasEntry = t.history.state;
    assert.ok(atlasEntry, "the Atlas entry");
    t.history.state = { roam: "page2" };
    t.shell.popstate({ state: null });
    assert.equal(t.shell.isOpen(), false, "navigated away");
    on = false;
    t.shell.deactivate();
    t.history.state = atlasEntry;
    const skip = t.shell.popstate({ state: atlasEntry });
    assert.equal(t.shell.isOpen(), false, "the Atlas stays closed while turned off");
    assert.equal(skip, false, "the feature handles it as a navigation");
    assert.equal(t.history.state, null, "the entry is not ours any more");
    const src = readFileSync(new URL("../src/feature.js", import.meta.url), "utf8");
    assert.match(src, /atlasShell = createAtlasShell\(\{\n\s*active: \(\) => active\(\),/, "the feature passes Enabled to the shell");
  } finally { t.restore(); }
});

test("R3-C5: turning off cancels a queued prewarm; prewarm, the idle schedule and open do nothing while off", () => {
  let on = true;
  const t = setup({ active: () => on });
  try {
    t.shell.reconcile();
    t.shell.boardMounted("b1");
    assert.equal(t.idlePending(), true, "the idle prewarm is queued");
    on = false;
    t.shell.deactivate();
    assert.equal(t.idlePending(), false, "deactivate cancels it");
    t.shell.reconcile();
    t.shell.boardMounted("b2");
    assert.equal(t.idlePending(), false, "nothing is scheduled while off");
    t.shell.prewarm();
    t.shell.open();
    assert.deepEqual(t.made, { index: 0, actions: 0, view: 0 }, "nothing is built and nothing is read");
    assert.equal(t.history.pushes, 0);
    on = true;
    t.shell.boardMounted("b3");
    assert.equal(t.idlePending(), true, "on again, the next board arms it");
  } finally { t.restore(); }
});

const pressed = (t) => {
  const top = t.doc.querySelector(`.${TOPBAR_CLASS}`);
  const nav = t.doc.querySelector(`.${NAV_CLASS}`);
  return { top: top?.classList.contains("bp3-active") && top.getAttribute("aria-pressed") === "true", nav: nav?.getAttribute("aria-pressed") === "true" };
};

test("top bar button: placed by reconcile next to the sidebar entry; hovering prewarms; click toggles", () => {
  const t = setup({ onScreen: "zoomed1" });
  try {
    t.shell.reconcile();
    const node = t.doc.querySelector(`.${TOPBAR_CLASS}`);
    assert.ok(node, "reconcile places the top bar button");
    assert.equal(node.nextElementSibling.className, "rm-topbar__left-spacer");
    t.stub.dispatch(node, "pointerenter", {});
    t.stub.flushTimers();
    assert.equal(t.index.prewarms, 1);
    t.stub.dispatch(node, "click", { button: 0 });
    assert.deepEqual(t.log.at(-1), ["show", "zoomed1"]);
    t.stub.dispatch(node, "keydown", { key: "Enter" });
    assert.deepEqual(t.log.at(-1), ["hide", false]);
    assert.equal(t.history.backs, 1);
  } finally { t.restore(); }
});

test("both entries show pressed while the Atlas is open: close, the other entry, Back and a tile open all release it", async () => {
  const t = setup({ entries: { b1: { uid: "b1", kind: "plexus" } } });
  try {
    t.shell.reconcile();
    const top = t.doc.querySelector(`.${TOPBAR_CLASS}`);
    const nav = t.doc.querySelector(`.${NAV_CLASS}`);
    assert.deepEqual(pressed(t), { top: false, nav: false });
    t.stub.dispatch(top, "click", { button: 0 });
    assert.deepEqual(pressed(t), { top: true, nav: true });
    t.stub.dispatch(nav, "click", { button: 0 }); // the other entry closes it
    assert.deepEqual(pressed(t), { top: false, nav: false });
    t.history.state = null;
    t.shell.popstate({ state: null }); // our back lands
    t.shell.open();
    assert.deepEqual(pressed(t), { top: true, nav: true });
    t.shell.close(); // Esc and the close button
    assert.deepEqual(pressed(t), { top: false, nav: false });
    t.history.state = null;
    t.shell.popstate({ state: null });
    t.shell.open();
    const mine = t.history.state;
    t.history.state = null;
    t.shell.popstate({ state: null }); // the user's Back
    assert.deepEqual(pressed(t), { top: false, nav: false });
    t.history.state = mine;
    t.shell.popstate({ state: mine }); // Forward onto the Atlas entry
    assert.deepEqual(pressed(t), { top: true, nav: true });
    t.view().onOpen("b1");
    await Promise.resolve();
    assert.deepEqual(pressed(t), { top: true, nav: true }, "pressed while the map covers the opening board");
    t.shell.boardPainted("b1");
    assert.deepEqual(pressed(t), { top: false, nav: false });
  } finally { t.restore(); }
});

test("top bar setting: off removes the button on the next reconcile, on puts it back; the sidebar entry is separate", () => {
  const settings = {};
  const t = setup({ settings });
  try {
    t.shell.reconcile();
    assert.ok(t.doc.querySelector(`.${TOPBAR_CLASS}`), "on by default");
    settings["atlas-topbar"] = false;
    t.shell.reconcile();
    assert.equal(t.doc.querySelector(`.${TOPBAR_CLASS}`), null);
    assert.ok(t.doc.querySelector(`.${NAV_CLASS}`), "the sidebar entry stays");
    settings["atlas-tab"] = false;
    t.shell.reconcile();
    assert.equal(t.doc.querySelector(`.${NAV_CLASS}`), null, "neither");
    settings["atlas-topbar"] = true;
    t.shell.reconcile();
    assert.ok(t.doc.querySelector(`.${TOPBAR_CLASS}`), "the top bar alone");
    assert.equal(t.doc.querySelector(`.${NAV_CLASS}`), null);
  } finally { t.restore(); }
});

test("feature wiring: an inactive overlay removes both entries", () => {
  const src = readFileSync(new URL("../src/feature.js", import.meta.url), "utf8");
  assert.match(src, /if \(active\(\)\) atlasShell\?\.reconcile\(\);\n\s*else atlasShell\?\.removeEntries\(\);/);
  const shellSrc = readFileSync(new URL("../src/atlas-shell.js", import.meta.url), "utf8");
  assert.match(shellSrc, /function deactivate\(\) \{\n\s*close\(\);\n\s*removeEntries\(\);\n/, "deactivate and the inactive reconcile share one removal");
});

test("F2a: Enabled off removes the sidebar entry and the top bar button and closes an open Atlas; Enabled on brings back each entry whose own setting is on", () => {
  const settings = {};
  const t = setup({ settings });
  try {
    t.shell.reconcile();
    t.shell.open();
    assert.equal(t.shell.isOpen(), true);
    assert.ok(t.doc.querySelector(`.${NAV_CLASS}`));
    assert.ok(t.doc.querySelector(`.${TOPBAR_CLASS}`));
    t.shell.deactivate();
    assert.equal(t.doc.querySelector(`.${NAV_CLASS}`), null, "the sidebar entry goes at once");
    assert.equal(t.doc.querySelector(`.${TOPBAR_CLASS}`), null, "the top bar button goes at once");
    assert.equal(t.shell.isOpen(), false);
    assert.equal(t.history.backs, 1, "closed through the route");
    assert.equal(t.history.state, null, "history.state is not ours");
    t.shell.removeEntries(); // the inactive reconcile() in the feature
    assert.equal(t.doc.querySelector(`.${NAV_CLASS}`), null);
    assert.equal(t.doc.querySelector(`.${TOPBAR_CLASS}`), null);
    t.shell.reconcile();
    assert.ok(t.doc.querySelector(`.${NAV_CLASS}`), "the sidebar entry is back");
    assert.ok(t.doc.querySelector(`.${TOPBAR_CLASS}`), "the top bar button is back");
    settings["atlas-topbar"] = false;
    t.shell.deactivate();
    assert.equal(t.history.backs, 1, "a closed Atlas is not closed twice");
    t.shell.reconcile();
    assert.ok(t.doc.querySelector(`.${NAV_CLASS}`), "only the sidebar entry comes back");
    assert.equal(t.doc.querySelector(`.${TOPBAR_CLASS}`), null);
  } finally { t.restore(); }
});

// ---------------------------------------------------------------- levels, unit C (docs/spec-plexus-levels.md 5, 6, 7, 13)

// A history with real entries: go(n) lands and delivers popstate to the shell, as the browser does; a Roam navigation
// pushes an entry and delivers popstate(null).
function stackHistory() {
  const entries = [{ state: null }];
  let at = 0;
  let onPop = null;
  const h = {
    get state() { return entries[at].state; },
    pushState(s) { entries.splice(at + 1); entries.push({ state: s }); at += 1; },
    replaceState(s) { entries[at] = { state: s }; },
    go(d) {
      const n = at + d;
      if (n < 0 || n >= entries.length) return;
      at = n;
      onPop?.({ state: entries[at].state });
    },
    back() { h.go(-1); },
    forward() { h.go(1); },
    listen(fn) { onPop = fn; },
    roamNavigate() { entries.splice(at + 1); entries.push({ state: { roam: true } }); at += 1; onPop?.({ state: null }); },
    states: () => entries.map((e) => e.state),
    at: () => at,
  };
  return h;
}

function levelWire({ names = {}, pages = {}, pulls = {}, hash = null, onScreen = null, levelOf = {}, createPageFails = false } = {}) {
  const stub = createDomStub({});
  const restore = stub.install();
  const doc = stub.document;
  const calls = [];
  const shows = [];
  let open = false;
  let level = null;
  const created = new Set();
  const index = {
    get: () => null,
    prewarm() {},
    touch() {},
    touchAll() { calls.push(["touchAll"]); },
    refresh: async () => {},
    entries: () => [],
    dispose() {},
    names: () => ({ has: (t) => (t in names ? names[t] : null) }),
    noteKnown(t, exists) { calls.push(["noteKnown", t, exists]); names[t] = exists; },
    noteCreated(t) { calls.push(["noteCreated", t]); names[t] = true; created.add(t); },
    created: () => created,
  };
  let viewArgs = null;
  const factories = {
    index: () => index,
    actions: () => ({ canDrop: () => ({ ok: false }), move: async () => ({ ok: false }) }),
    view: (args) => {
      viewArgs = args;
      return {
        show(opts) { open = true; shows.push(opts); if (opts.level !== undefined) level = opts.level; },
        hide() { open = false; },
        isOpen: () => open,
        level: () => level,
        levelOf: (uid) => (uid in levelOf ? levelOf[uid] : null),
        zoomIntoTile: async () => {},
        toast: (t) => { calls.push(["toast", t.message]); return { update() {}, close() {} }; },
        destroy() {},
      };
    },
  };
  const history = stackHistory();
  const host = {
    pageUid: (t) => { calls.push(["pageUid", t]); return pages[t] || null; },
    createPage: async ({ title }) => {
      calls.push(["createPage", title]);
      if (createPageFails) throw new Error("no");
      pages[title] = `uid:${title}`;
      return pages[title];
    },
    ensurePage: async (t) => { calls.push(["ensurePage", t]); pages[t] = pages[t] || `uid:${t}`; return pages[t]; },
    pullEntity: (pattern, uid) => { calls.push(["pull", uid]); return pulls[uid] || null; },
    openPage: (uid) => { calls.push(["openPage", uid]); },
    openInSidebar: (uid, type) => { calls.push(["sidebar", uid, type]); },
    openBlock: (uid) => { calls.push(["openBlock", uid]); history.roamNavigate(); },
  };
  const boards = [];
  const shell = createAtlasShell({
    doc,
    win: stub.window,
    host,
    history,
    graph: () => "G",
    hashUid: () => hash,
    onScreenUid: () => onScreen,
    createBoard: async (opts) => { boards.push(opts); return "newBoard1"; },
    factories,
  });
  history.listen((ev) => shell.popstate(ev));
  return { stub, restore, shell, calls, shows, history, index, boards, view: () => viewArgs, setHash: (h) => { hash = h; } };
}
const kinds = (calls, kind) => calls.filter((c) => c[0] === kind);

test("unit C: the show effect always passes focusUid, level (a string or null), fromId and back", () => {
  const t = levelWire();
  try {
    t.shell.open();
    assert.deepEqual(t.shows.at(-1), { focusUid: null, level: null, fromId: null, back: false }, "level is null, never left out");
    t.view().onLevel("Projects", { fromId: "stack:Projects" });
    assert.deepEqual(t.shows.at(-1), { focusUid: null, level: "Projects", fromId: "stack:Projects", back: false });
    t.history.back();
    assert.deepEqual(t.shows.at(-1), { focusUid: null, level: null, fromId: null, back: true });
  } finally { t.restore(); }
});

test("unit C: open() from a board opens where its tile shows; the entries and the command open the root", () => {
  const t = levelWire({ levelOf: { board9: "Projects/Alpha", board1: null }, onScreen: "board9" });
  try {
    t.shell.open({ focusUid: "board9" });
    assert.deepEqual(t.shows.at(-1), { focusUid: "board9", level: "Projects/Alpha", fromId: null, back: false });
    assert.equal(t.shell.route.level(), "Projects/Alpha");
    assert.equal(t.shell.route.depth(), 1);
    t.shell.close();
    t.shell.toggle();
    assert.deepEqual(t.shows.at(-1), { focusUid: "board9", level: null, fromId: null, back: false }, "the root, the board on screen focused");
    t.shell.close();
    t.shell.open({ focusUid: "board1" });
    assert.equal(t.shows.at(-1).level, null, "a tile shown at the root opens the root");
  } finally { t.restore(); }
});

test("unit C: onLevel pushes the visit at once; an unknown title is checked with one pull in the next task", () => {
  const t = levelWire({ names: { Projects: true }, pages: { "Projects/Alpha": "alphaPg1" } });
  try {
    t.shell.open();
    t.view().onLevel("Projects", { fromId: "stack:Projects" });
    assert.equal(t.history.state.level, "Projects");
    assert.equal(t.history.state.depth, 2);
    t.view().onLevel("Projects/Alpha", {});
    assert.equal(t.history.state.depth, 3);
    assert.deepEqual(kinds(t.calls, "pageUid"), [], "nothing is read in the click");
    t.stub.flushTimers();
    assert.deepEqual(kinds(t.calls, "pageUid"), [["pageUid", "Projects/Alpha"]], "one pull, for the title not known; none for Projects");
    assert.deepEqual(kinds(t.calls, "noteKnown"), [["noteKnown", "Projects/Alpha", true]]);
    t.view().onLevel("Ideas/Later", {});
    t.stub.flushTimers();
    assert.deepEqual(kinds(t.calls, "noteKnown").at(-1), ["noteKnown", "Ideas/Later", false], "a namespace with no page");
    t.view().onLevel(null, {});
    assert.equal(t.history.state.level, null);
    assert.equal(t.shows.at(-1).level, null);
  } finally { t.restore(); }
});

test("unit C: onLevel's check is dropped when the names arrive first, and by dispose", () => {
  const t = levelWire();
  try {
    t.shell.open();
    t.view().onLevel("Projects", {});
    t.index.names = () => ({ has: () => true });
    t.stub.flushTimers();
    assert.deepEqual(kinds(t.calls, "pageUid"), [], "the names answered: no pull");
    t.index.names = () => ({ has: () => null });
    t.view().onLevel("Areas", {});
    t.shell.dispose();
    assert.equal(t.stub.timers.size, 0, "dispose cancels the check");
  } finally { t.restore(); }
});

test("unit C: onNewPage answers { ok, title, existed, reason }: one write for a new page, none for one that exists", async () => {
  const t = levelWire({ names: { "Projects/Alpha/Known": true }, pages: { "Projects/Alpha/Elsewhere": "else1" } });
  try {
    t.shell.open();
    const onNewPage = t.view().onNewPage;
    assert.deepEqual(await onNewPage("Projects/Alpha/Known"), { ok: true, title: "Projects/Alpha/Known", existed: true, reason: null });
    assert.deepEqual(kinds(t.calls, "pageUid"), [], "the name tree knew it: no read");
    assert.deepEqual(await onNewPage("Projects/Alpha/Elsewhere"), { ok: true, title: "Projects/Alpha/Elsewhere", existed: true, reason: null });
    assert.deepEqual(kinds(t.calls, "noteKnown").at(-1), ["noteKnown", "Projects/Alpha/Elsewhere", true]);
    assert.deepEqual(await onNewPage("Projects/Alpha/New"), { ok: true, title: "Projects/Alpha/New", existed: false, reason: null });
    assert.deepEqual(kinds(t.calls, "createPage"), [["createPage", "Projects/Alpha/New"]], "one page.create, only for the new title");
    assert.deepEqual(kinds(t.calls, "noteCreated"), [["noteCreated", "Projects/Alpha/New"]]);
  } finally { t.restore(); }
  const f = levelWire({ createPageFails: true });
  try {
    f.shell.open();
    const res = await f.view().onNewPage("Projects/Bad");
    assert.equal(res.ok, false);
    assert.equal(res.existed, false);
    assert.equal(typeof res.reason, "string");
    assert.deepEqual(kinds(f.calls, "noteCreated"), []);
  } finally { f.restore(); }
});

test("unit C: onOpenPageTitle opens the page as openPage does, or the right sidebar; a missing page is made first", async () => {
  const t = levelWire({ pages: { "Projects/Alpha": "alphaPg1" }, names: { "Ideas/Later": false } });
  try {
    t.shell.open();
    t.view().onLevel("Projects", {});
    await t.view().onOpenPageTitle("Projects/Alpha", { sidebar: true });
    assert.deepEqual(kinds(t.calls, "sidebar"), [["sidebar", "alphaPg1", "outline"]]);
    assert.equal(t.shell.isOpen(), true, "the sidebar leaves the Atlas open");
    await t.view().onOpenPageTitle("Ideas/Later", { sidebar: false });
    assert.deepEqual(kinds(t.calls, "ensurePage"), [["ensurePage", "Ideas/Later"]]);
    assert.deepEqual(kinds(t.calls, "noteCreated"), [["noteCreated", "Ideas/Later"]]);
    assert.deepEqual(kinds(t.calls, "openPage"), [["openPage", "uid:Ideas/Later"]]);
    assert.equal(t.shell.isOpen(), false, "Open page leaves for Roam's page view");
  } finally { t.restore(); }
  const s = levelWire({ pages: { Home: "homePg1" }, hash: "homePg1" });
  try {
    s.shell.open();
    await s.view().onOpenPageTitle("Home", {});
    assert.deepEqual(kinds(s.calls, "openPage"), [], "the page already underneath: the Atlas closes, no navigation");
    assert.equal(s.shell.isOpen(), false);
    assert.equal(s.shell.route.mine(), false);
  } finally { s.restore(); }
});

test("R3-S1: Open page on a page the name tree has, but that is gone, writes nothing and says so; the next click makes it", async () => {
  const t = levelWire({ names: { "Projects/Alpha": true } });
  try {
    t.shell.open();
    await t.view().onOpenPageTitle("Projects/Alpha", {});
    assert.deepEqual(kinds(t.calls, "ensurePage"), [], "a deleted page is not made again behind the user's back");
    assert.deepEqual(kinds(t.calls, "noteKnown"), [["noteKnown", "Projects/Alpha", false]], "the label turns to Create & open page");
    assert.deepEqual(kinds(t.calls, "toast"), [["toast", "This page was deleted or renamed"]]);
    assert.equal(t.shell.isOpen(), true);
    await t.view().onOpenPageTitle("Projects/Alpha", {});
    assert.deepEqual(kinds(t.calls, "ensurePage"), [["ensurePage", "Projects/Alpha"]], "the Create click makes it");
  } finally { t.restore(); }
  const u = levelWire({});
  try {
    u.shell.open();
    await u.view().onOpenPageTitle("Ideas/Unknown", {});
    assert.deepEqual(kinds(u.calls, "ensurePage"), [], "the tree does not know: nothing is written");
    assert.deepEqual(kinds(u.calls, "noteKnown"), [["noteKnown", "Ideas/Unknown", false]]);
  } finally { u.restore(); }
});

test("R9: Open page in the sidebar on a page the name tree still marks missing tells the tree it exists", async () => {
  const t = levelWire({ names: { Projects: false }, pages: { Projects: "projPg01" } });
  try {
    t.shell.open();
    t.view().onLevel("Projects", {});
    await t.view().onOpenPageTitle("Projects", { sidebar: true });
    assert.deepEqual(kinds(t.calls, "sidebar"), [["sidebar", "projPg01", "outline"]]);
    assert.deepEqual(kinds(t.calls, "noteKnown"), [["noteKnown", "Projects", true]], "the label turns to Open page");
    assert.deepEqual(kinds(t.calls, "ensurePage"), [], "nothing is made");
    assert.equal(t.shell.isOpen(), true);
  } finally { t.restore(); }
});

test("unit C: currentPage is the page of the uid in the route; a block's own page; null on a daily page or nothing", () => {
  const pulls = {
    page1: { ":block/uid": "page1", ":node/title": "Projects/Alpha" },
    blk1: { ":block/uid": "blk1", ":block/page": { ":block/uid": "page2", ":node/title": "Garden" } },
    blk2: { ":block/uid": "blk2", ":block/page": [{ ":block/uid": "12-06-2026", ":node/title": "December 6th, 2026" }] },
    day1: { ":block/uid": "day1", ":node/title": "December 7th, 2026", ":log/id": 1796601600000 },
    "12-05-2026": { ":block/uid": "12-05-2026", ":node/title": "December 5th, 2026" },
  };
  const t = levelWire({ pulls });
  try {
    t.shell.open();
    const currentPage = t.view().currentPage;
    t.setHash("page1");
    assert.deepEqual(currentPage(), { title: "Projects/Alpha" });
    t.setHash("blk1");
    assert.deepEqual(currentPage(), { title: "Garden" });
    for (const h of ["blk2", "day1", "12-05-2026", "gone1", null]) {
      t.setHash(h);
      assert.equal(currentPage(), null, String(h));
    }
    assert.equal(kinds(t.calls, "pull").length, 6, "one pull a call; none without a uid");
  } finally { t.restore(); }
});

test("unit C: New diagram passes the level's page to createBoard and notes a page it had to make", async () => {
  const t = levelWire({ pages: { "Projects/Alpha": "alphaPg1" } });
  try {
    t.shell.open();
    await t.view().onNew({ pageTitle: null });
    await t.view().onNew({ pageTitle: "Projects/Alpha" });
    await t.view().onNew({ pageTitle: "Ideas/Later" });
    assert.deepEqual(t.boards, [{ pageTitle: null }, { pageTitle: "Projects/Alpha" }, { pageTitle: "Ideas/Later" }]);
    assert.deepEqual(kinds(t.calls, "noteCreated"), [["noteCreated", "Ideas/Later"]], "only the namespace that had no page");
  } finally { t.restore(); }
});

test("R3-S2: a second New diagram while the first is still making its board is ignored", async () => {
  const t = levelWire({});
  try {
    t.shell.open();
    const first = t.view().onNew({ pageTitle: null });
    const second = t.view().onNew({ pageTitle: null });
    await Promise.all([first, second]);
    assert.deepEqual(t.boards, [{ pageTitle: null }], "one board for a double-click");
    await t.view().onNew({ pageTitle: null });
    assert.equal(t.boards.length, 2, "a later click makes the next one");
  } finally { t.restore(); }
});

test("unit C: Back from a board lands on the level with its tile focused once; close from depth 3 leaves no Atlas state", () => {
  const t = levelWire();
  try {
    t.shell.open();
    t.view().onLevel("Projects", {});
    t.view().onLevel("Projects/Alpha", {});
    t.view().onOpen("board7");
    t.shell.boardPainted("board7");
    assert.equal(t.shell.isOpen(), false, "the board is on screen");
    t.history.back();
    assert.deepEqual(t.shows.at(-1), { focusUid: "board7", level: "Projects/Alpha", fromId: null, back: true });
    t.history.forward();
    t.history.back();
    assert.deepEqual(t.shows.at(-1), { focusUid: null, level: "Projects/Alpha", fromId: null, back: true }, "once");
    assert.equal(t.shell.route.depth(), 3);
    t.shell.close();
    assert.equal(t.history.at(), 0);
    assert.equal(t.history.state?.pxdAtlas ?? null, null, "history.state is not ours");
    assert.equal(t.shell.route.mine(), false);
  } finally { t.restore(); }
});

test("unit C: start code holds no Atlas class prefix and imports neither the name tree nor the layout", () => {
  for (const path of ["src/atlas-shell.js", "src/model/atlas-route.js", "src/feature.js"]) {
    const text = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
    assert.equal(text.includes("pxd-atlas"), false, path);
    assert.equal(/from\s+"[./]*(model\/)?atlas-(names|layout)\.js"/.test(text), false, path);
  }
});

// ---- the real index, name tree and view behind the shell (host finding 2)

function manualTimers() {
  const queue = [];
  return {
    idle(fn) { const job = { fn, live: true }; queue.push(job); return () => { job.live = false; }; },
    task(fn) { return this.idle(fn); },
    runOne() { const job = queue.shift(); if (job?.live) job.fn(); return Boolean(job); },
    runAll(max = 1000) { let n = 0; while (queue.length && n < max) { this.runOne(); n += 1; } return n; },
  };
}
const boardRow = (uid, pageUid, pageTitle) => ({
  ":block/uid": uid,
  ":block/string": "{{[[diagram]]:Map}}",
  ":block/order": 0,
  ":create/time": 10,
  ":edit/time": 20,
  ":block/props": { ":plexus": { ":v": 2 } },
  ":block/_children": [{ ":block/uid": pageUid, ":node/title": pageTitle }],
});
function realWire({ titles, pages, hash = null, pulls = {}, flags = { atlasMotion: false }, boards = null }) {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  const doc = stub.document;
  const app = doc.createElement("div");
  app.id = "app";
  doc.body.append(app);
  const timers = manualTimers();
  const calls = [];
  const host = {
    listDiagramBlocks: () => boards || [boardRow("alphaBrd1", "alphaPg01", "Projects/Alpha")],
    pullDiagramRows: () => [],
    scanDiagramUids: async () => [],
    pullBoardTop: (uid) => ({ ":block/uid": uid, ":block/string": "{{[[diagram]]}}", ":block/children": [] }),
    pullBoardMembers: (uids) => uids.map((u) => ({ ":block/uid": u, ":block/children": [] })),
    pullNative: () => null,
    listNamespaceTitles: () => { calls.push(["names"]); return titles; },
    pagesExist: (list) => list.filter((t) => pages.includes(t)),
    pageUid: (t) => { calls.push(["pageUid", t]); return pages.includes(t) || titles.includes(t) ? `uid:${t}` : null; },
    pullEntity: (_p, uid) => pulls[uid] || null,
    openPage: () => {},
    openInSidebar: () => {},
    openBlock: () => { history.roamNavigate(); },
  };
  const history = stackHistory();
  const shell = createAtlasShell({
    doc,
    win: stub.window,
    host,
    history,
    graph: () => "G",
    flags: () => flags,
    hashUid: () => hash,
    factories: { index: (opts) => createAtlasIndex({ ...opts, timers }), view: (args) => { viewArgs = args; return createAtlasView(args); } },
  });
  let viewArgs = null;
  history.listen((ev) => shell.popstate(ev));
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) {
      stub.flushTimers();
      stub.flushFrames();
      timers.runAll();
      await Promise.resolve();
    }
  };
  return { stub, restore, doc, shell, timers, calls, settle, history, viewArgs: () => viewArgs };
}

test("unit C (host finding 2): a level is showing, the names load, and its empty sub-pages appear with no membership change", async () => {
  const t = realWire({ titles: ["Projects/Alpha", "Projects/Beta", "Projects/Gamma/Deep"], pages: ["Projects"] });
  try {
    t.shell.ensure();
    const index = t.shell.index();
    const changes = [];
    index.subscribe((c) => changes.push(c));
    const read1 = index.refresh();
    t.timers.runOne();
    await read1;
    assert.equal(index.names().loaded(), false, "Read 1 only: the names come in later slices");
    t.shell.open();
    t.shell.route.setLevel("Projects");
    const view = t.shell.view();
    assert.equal(view.level(), "Projects");
    assert.ok(view.nodeScreenRect("stack:Projects/Alpha"), "the sub-page with a diagram is a stack");
    assert.equal(view.nodeScreenRect("chip:Projects/Beta"), null, "no names yet: no empty sub-pages");
    const before = changes.length;
    t.timers.runAll();
    await Promise.resolve();
    const after = changes.slice(before);
    assert.ok(after.some((c) => c.names), "{ names: true }");
    assert.equal(after.some((c) => c.membership), false, "no membership change");
    assert.ok(view.nodeScreenRect("chip:Projects/Beta"), "Beta's chip appears");
    assert.ok(view.nodeScreenRect("chip:Projects/Gamma"), "a namespace chip too");
  } finally { t.shell.dispose(); t.restore(); }
});

test("unit C: Go to <page> on a page with no diagram enters a level that shows Open page, not Create", async () => {
  const pulls = { betaPg01: { ":block/uid": "betaPg01", ":node/title": "Projects/Beta" } };
  const t = realWire({ titles: ["Projects/Alpha"], pages: ["Projects"], hash: "betaPg01", pulls });
  try {
    t.shell.ensure();
    const loaded = t.shell.index().refresh();
    t.timers.runAll();
    await loaded;
    await t.settle();
    assert.equal(t.shell.index().names().has("Projects/Beta"), false, "the names were read before the page was made");
    t.shell.open();
    await t.settle();
    const chip = t.doc.querySelector(".pxd-atlas__goto");
    assert.equal(chip.style.display, "");
    assert.equal(chip.textContent, "Go to Projects/Beta");
    t.stub.dispatch(chip, "click", { button: 0 });
    assert.equal(t.shell.view().level(), "Projects/Beta");
    assert.equal(t.shell.route.level(), "Projects/Beta");
    await t.settle();
    const openBtn = t.doc.querySelector(".pxd-atlas__open-page");
    assert.equal(openBtn.style.display, "");
    assert.equal(openBtn.textContent, "Open page");
  } finally { t.shell.dispose(); t.restore(); }
});

test("R3-C4: All diagrams from a board the cold index does not know yet opens that board's page level after the first read", async () => {
  const boards = [boardRow("alphaBrd1", "alphaPg01", "Projects/Alpha"), boardRow("betaBrd01", "betaPg001", "Projects/Beta")];
  const t = realWire({ titles: ["Projects/Alpha", "Projects/Beta"], pages: ["Projects", "Projects/Alpha", "Projects/Beta"], boards });
  try {
    t.shell.open({ focusUid: "alphaBrd1" });
    const view = t.shell.view();
    assert.equal(view.level(), null, "the click opens at once, at the root");
    await t.settle();
    await t.settle();
    const want = view.levelOf("alphaBrd1");
    assert.ok(want, "after the read the board's tile is inside its page's stack");
    assert.equal(view.level(), want, "the Atlas moved to that level");
    assert.equal(t.shell.route.level(), want);
    assert.equal(t.shell.route.depth(), 1, "the entry was replaced in place");
    assert.equal(t.history.states().filter((s) => s?.pxdAtlas).length, 1);
    assert.match(String(view.stats().focusId), /alphaBrd1/, "the tile is focused");
  } finally { t.shell.dispose(); t.restore(); }
});

test("R3-C4: a level asked for before the first read wins; the remembered board does not move the Atlas", async () => {
  const boards = [boardRow("alphaBrd1", "alphaPg01", "Projects/Alpha"), boardRow("betaBrd01", "betaPg001", "Projects/Beta")];
  const t = realWire({ titles: ["Projects/Alpha", "Projects/Beta"], pages: ["Projects", "Projects/Alpha", "Projects/Beta"], boards });
  try {
    t.shell.open({ focusUid: "alphaBrd1" });
    t.viewArgs().onLevel("Projects/Beta");
    await t.settle();
    await t.settle();
    assert.equal(t.shell.view().level(), "Projects/Beta");
    assert.equal(t.shell.route.level(), "Projects/Beta");
    assert.equal(t.shell.route.depth(), 2);
    t.shell.close();
    await t.settle();
    assert.equal(t.shell.isOpen(), false);
  } finally { t.shell.dispose(); t.restore(); }
});

// ---- fix round E: the eases and the cover with the real route, shell and view (motion on, a stub clock)

async function motionWire({ boards = null } = {}) {
  const t = realWire({ titles: ["Projects/Alpha", "Projects/Beta"], pages: ["Projects", "Projects/Alpha"], flags: { atlasMotion: true }, boards });
  let at = 1000;
  t.stub.window.performance = { now: () => at };
  t.frame = (ms = 16) => { at += ms; t.stub.flushFrames(); };
  t.ease = () => { for (let i = 0; i < 60 && t.stub.frames.length; i += 1) t.frame(16); };
  t.shell.ensure();
  const read1 = t.shell.index().refresh();
  t.timers.runAll();
  await read1;
  await t.settle();
  return t;
}
const tick = async (n = 4) => { for (let i = 0; i < n; i += 1) await Promise.resolve(); };
const tapAt = (t, r) => {
  const p = { clientX: r.left + r.x + r.w / 2, clientY: r.top + r.y + r.h * 0.4, button: 0 };
  const canvas = t.doc.querySelector(".pxd-atlas__canvas");
  t.stub.dispatch(canvas, "pointerdown", p);
  t.stub.dispatch(canvas, "pointerup", p);
};

test("R3 on the real route and shell: Back during the cover and 50 ms into the fade put back the camera, focus the tile, refresh", async () => {
  for (const when of ["cover", "fade"]) {
    const t = await motionWire();
    try {
      t.shell.open({ focusUid: "alphaBrd1" });
      t.ease();
      t.stub.flushTimers();
      t.timers.runAll();
      await tick();
      const view = t.shell.view();
      const before = view.stats().camera;
      const reads = view.stats().refreshCalls;
      const depth = t.shell.route.depth();
      tapAt(t, view.tileScreenRect("alphaBrd1"));
      await tick();
      t.frame(60);
      assert.notDeepEqual(view.stats().camera, before, `${when}: the cover zooms into the thumbnail`);
      if (when === "fade") {
        t.ease();
        await tick();
        t.shell.boardPainted("alphaBrd1");
        assert.equal(t.shell.isOpen(), false, "fade: the board has the keys once the fade begins");
        t.frame(50);
      }
      t.history.back();
      assert.equal(t.shell.isOpen(), true, when);
      assert.equal(t.shell.route.depth(), depth, when);
      assert.deepEqual(view.stats().camera, before, `${when}: the camera from before the tile was opened`);
      assert.equal(view.stats().focusId, "tile:alphaBrd1", `${when}: the tile is focused`);
      t.ease();
      assert.deepEqual(view.stats().camera, before, `${when}: nothing eases back into the thumbnail`);
      t.stub.flushTimers();
      assert.equal(view.stats().refreshCalls, reads + 1, `${when}: the refresh is scheduled`);
    } finally { t.shell.dispose(); t.restore(); }
  }
});

test("E1 on the real route and shell: click a stack, Esc inside the enter ease: the Atlas stays open at the root, depth 3", async () => {
  const boards = [boardRow("alphaBrd1", "alphaPg01", "Projects/Alpha"), { ...boardRow("projBrd1", "projPg01", "Projects"), ":block/order": 1 }];
  const t = await motionWire({ boards });
  try {
    t.shell.open();
    t.ease();
    const view = t.shell.view();
    const stack = view.nodeScreenRect("stack:Projects");
    assert.ok(stack, "the root shows Projects as a stack");
    tapAt(t, stack);
    assert.equal(t.history.state.level, "Projects");
    assert.equal(view.stats().entering, true);
    t.frame(60);
    t.stub.dispatch(t.doc.body, "keydown", { key: "Escape" });
    assert.equal(t.shell.isOpen(), true, "the Atlas stays open");
    assert.equal(t.history.state.level, null);
    assert.equal(t.history.state.depth, 3, "going up is a new visit");
    t.ease();
    await tick();
    assert.equal(view.level(), null);
    assert.equal(view.stats().entering, false);
  } finally { t.shell.dispose(); t.restore(); }
});

test("Fix BC must-fix 7: a board on the trail of the nested board on screen steps back in place; the board on screen just closes", async () => {
  const stepped = [];
  const t = setup({
    entries: { root1: { uid: "root1", kind: "plexus" }, nest1: { uid: "nest1", kind: "plexus" }, other: { uid: "other", kind: "plexus" } },
    onScreen: "nest1",
    openInPlace: (uid) => { if (uid !== "root1") return false; stepped.push(uid); return true; },
  });
  try {
    t.shell.open();
    t.view().onOpen("root1");
    await Promise.resolve();
    assert.deepEqual(stepped, ["root1"], "the root steps back in place");
    assert.deepEqual(t.opened, [], "no route to the page already on screen");
    assert.equal(t.shell.isOpen(), false, "the Atlas closes onto it");
    t.shell.open();
    t.view().onOpen("nest1");
    await Promise.resolve();
    assert.deepEqual(stepped, ["root1"], "the board on screen is not stepped to");
    assert.equal(t.shell.isOpen(), false, "it just closes the Atlas");
    t.shell.open();
    t.view().onOpen("other");
    await Promise.resolve();
    assert.deepEqual(t.opened, ["other"], "a board off the trail opens through its route");
  } finally { t.restore(); }
});

test("Fix R3 live L1 (N5): applyTitle reaches the index once it exists, and is free before", () => {
  const t = setup();
  try {
    t.shell.applyTitle("a", "Old name");
    t.shell.open();
    t.shell.applyTitle("a", "Old name");
    assert.deepEqual(t.index.titled, [["a", "Old name"]]);
  } finally { t.restore(); }
});

test("Fix R3 live L1 (N5): the feature's rename path (the crumb and its Undo) patches the board's Atlas title", () => {
  const src = readFileSync(new URL("../src/feature.js", import.meta.url), "utf8");
  const fn = src.slice(src.indexOf("function renamedBoard(uid, title) {"), src.indexOf("function refreshCrumbsAfterMove()"));
  assert.match(fn, /atlasShell\?\.applyTitle\?\.\(uid, title\)/);
});

test("Fix R4 note 2: an untitled board's rename reaches the Atlas as \"\" while its crumbs read Untitled board", () => {
  const src = readFileSync(new URL("../src/feature.js", import.meta.url), "utf8");
  const fn = src.slice(src.indexOf("function renamedBoard(uid, title) {"), src.indexOf("function refreshCrumbsAfterMove()"));
  assert.doesNotMatch(fn, /if \(!uid \|\| !title\) return;/, "an empty title is not dropped");
  assert.match(fn, /const crumbTitle = title \|\| UNTITLED_BOARD;/);
  assert.match(fn, /c\.title = crumbTitle/);
  assert.match(fn, /atlasShell\?\.applyTitle\?\.\(uid, title\)/);
});

