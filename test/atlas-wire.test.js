import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createDomStub } from "./fixtures/dom-stub.js";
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

function setup({ flags = {}, entries = {}, settings = {}, onScreen = null } = {}) {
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
  assert.match(src, /function onPopstate\(event\) \{\n\s*if \(atlasShell\?\.popstate\(event\)\) return;\n\s*onNavigate\(\);/);
  assert.match(src, /lifecycle\.event\(win, "popstate", onPopstate\)/);
  assert.match(src, /function onHash\(event\) \{\n\s*atlasShell\?\.hashchange\(\);/);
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
  assert.match(shellSrc, /function deactivate\(\) \{\n\s*close\(\);\n\s*removeEntries\(\);\n\s*\}/, "deactivate and the inactive reconcile share one removal");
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
