// R6 N1-a: the board header's Back button and the page crumb that goes up to its level in the map.
import assert from "node:assert/strict";
import test from "node:test";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createChrome } from "../src/view/chrome.js";
import { createAtlasShell } from "../src/atlas-shell.js";
import { createLifecycle } from "../src/lifecycle.js";
import { installPlexusDiagram } from "../src/feature.js";
import { TIP_TEXT } from "../src/view/tooltip-text.js";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function chromeWith({ backInfo = () => null, hostPage = { uid: "pg1", title: "Garden", daily: false, shortDate: "" } } = {}) {
  const stub = createDomStub({});
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const backs = [];
  const hosts = [];
  const chrome = createChrome({
    doc: stub.document,
    root,
    settings: { "toolbar-layout": "dock-only" },
    timers: { later: () => () => {}, frame: () => () => {} },
    crumbs: [{ uid: "b1", title: "Seed plan" }],
    hostPage,
    on: {
      back: () => backs.push(1),
      backInfo,
      hostPage: (p, how) => hosts.push([p.uid, how?.how ?? null]),
      crumb: () => {},
    },
  });
  return { stub, restore, root, chrome, backs, hosts };
}

test("N1-a chrome: Back is the first header control, hidden with nowhere to go, named for its destination, and a click goes back", () => {
  let info = null;
  const t = chromeWith({ backInfo: () => info });
  try {
    const bar = t.root.querySelector(".pxd-toolbar");
    const back = bar.querySelector(".pxd-toolbar__back");
    assert.ok(back, "the header has a Back button");
    assert.equal(bar.children[0], back, "first control of the header");
    assert.ok(back.querySelector(".bp3-icon-arrow-left"), "arrow-left icon");
    assert.equal(back.getAttribute("data-tip"), "toolbar.back");
    t.chrome.toolbar.setCrumbs([{ uid: "b1", title: "Seed plan" }]);
    assert.equal(back.style.display, "none", "inline on its page with no Back stack: hidden");
    info = { kind: "atlas", label: "Back to Garden's diagrams" };
    t.chrome.toolbar.setFullscreen(true);
    assert.equal(back.style.display, "", "shown once there is a place to go");
    assert.equal(back.getAttribute("aria-label"), "Back to Garden's diagrams", "the tooltip name is the destination");
    t.stub.dispatch(back.querySelector(".bp3-icon-arrow-left"), "click", {});
    assert.equal(t.backs.length, 1, "a click goes back");
    assert.ok(TIP_TEXT["toolbar.back"], "the tooltip has text");
  } finally { t.restore(); }
});

test("N1-a chrome: the page crumb goes up on a plain click; Cmd/Ctrl-click and its open icon open the page, Shift-click the sidebar", () => {
  const t = chromeWith();
  try {
    const host = t.root.querySelector(".pxd-crumb--host");
    assert.ok(host);
    const open = t.root.querySelector(".pxd-crumb-host .pxd-crumb__open");
    assert.ok(open, "an open-in-Roam icon sits at the chip's right end");
    assert.equal(open.getAttribute("aria-label"), "Open the page in Roam");
    assert.equal(open.getAttribute("data-tip"), "crumb.openPage");
    t.stub.dispatch(host, "click", {});
    t.stub.dispatch(host, "click", { metaKey: true });
    t.stub.dispatch(host, "click", { ctrlKey: true });
    t.stub.dispatch(host, "click", { shiftKey: true });
    t.stub.dispatch(open, "click", {});
    assert.deepEqual(t.hosts, [["pg1", "up"], ["pg1", "main"], ["pg1", "main"], ["pg1", "sidebar"], ["pg1", "main"]]);
    assert.match(TIP_TEXT["crumb.page"].body || TIP_TEXT["crumb.page"].text || JSON.stringify(TIP_TEXT["crumb.page"]), /map/i, "the page tooltip says it goes up to the map");
    assert.match(JSON.stringify(TIP_TEXT["crumb.daily"]), /map|diagrams/i);
    assert.match(JSON.stringify(TIP_TEXT["crumb.openPage"]), /Open the page in Roam/);
  } finally { t.restore(); }
});

function shellWith({ hash = null } = {}) {
  const stub = createDomStub({});
  const restore = stub.install();
  let open = false;
  let level = null;
  const index = {
    get: () => null, prewarm() {}, touch() {}, touchAll() {}, refresh: async () => {}, entries: () => [], dispose() {},
    names: () => ({ has: () => true }), noteKnown() {}, noteCreated() {}, created: () => new Set(),
  };
  const shows = [];
  const factories = {
    index: () => index,
    actions: () => ({ canDrop: () => ({ ok: false }), move: async () => ({ ok: false }) }),
    view: () => ({
      show(opts) { open = true; shows.push(opts); if (opts.level !== undefined) level = opts.level; },
      hide() { open = false; },
      isOpen: () => open,
      level: () => level,
      levelOf: () => "Should not be asked",
      zoomIntoTile: async () => {},
      toast: () => ({ update() {}, close() {} }),
      destroy() {},
    }),
  };
  const history = { state: null, pushState(s) { this.state = s; }, replaceState(s) { this.state = s; }, back() {} };
  let onScreen = null;
  const shell = createAtlasShell({
    doc: stub.document,
    win: stub.window,
    host: { openBlock: () => {}, openPage: () => {}, openInSidebar: () => {}, pageUid: () => null, pullEntity: () => null },
    history,
    graph: () => "G",
    hashUid: () => hash,
    onScreenUid: () => onScreen,
    factories,
  });
  return { stub, restore, shell, shows, setHash: (h) => { hash = h; }, setOnScreen: (u) => { onScreen = u; } };
}

test("N1-a shell: open({ level }) shows that level, the root for null, without asking the board's own level", () => {
  const t = shellWith();
  try {
    t.shell.open({ focusUid: "b1", level: "Garden" });
    assert.equal(t.shows.at(-1).level, "Garden");
    assert.equal(t.shows.at(-1).focusUid, "b1");
    t.shell.hide?.();
    t.shell.open({ focusUid: "b1", level: null });
    assert.equal(t.shows.at(-1).level, null, "a daily note's crumb shows the root");
  } finally { t.shell.dispose?.(); t.restore(); }
});

test("N1-a shell: a board opened from the map or from another board remembers where from while its route is on screen", () => {
  const t = shellWith();
  try {
    t.shell.open({ level: "Garden" });
    t.shell.openTile("b2");
    t.setHash("b2");
    assert.deepEqual(t.shell.backOrigin("b2"), { kind: "atlas", level: "Garden" });
    assert.equal(t.shell.backOrigin("b9"), null, "another board has no origin");
    t.setHash("pageX");
    assert.equal(t.shell.backOrigin("b2"), null, "the route moved on: stale");
  } finally { t.shell.dispose?.(); t.restore(); }
  const u = shellWith();
  try {
    u.setOnScreen("b2");
    u.setHash("b2");
    u.shell.openTile("b3");
    u.setHash("b3");
    u.setOnScreen("b3");
    assert.deepEqual(u.shell.backOrigin("b3"), { kind: "board", uid: "b2" }, "a switcher or finder jump remembers the board before");
  } finally { u.shell.dispose?.(); u.restore(); }
});

// The feature: a board's header Back and its page crumb, with the view faked.
const BOARD = "boardNNA01";
function boardNative(dom, parent, uid) {
  const input = dom.document.createElement("div");
  input.id = `block-input-w-body-outline-${uid}`;
  const native = dom.document.createElement("div");
  native.className = "rm-diagram";
  input.append(native);
  parent.append(input);
  const closest = native.closest.bind(native);
  native.closest = (selector) => (selector === '[id^="block-input-"]' ? (input.isConnected ? input : null) : closest(selector));
  return { input, native };
}

async function featureWith({ hash = "#/app/Svy/page/pageGRD01" } = {}) {
  const dom = createDomStub();
  const restoreDom = dom.install();
  dom.document.head = dom.document.createElement("head");
  dom.window.location.hash = hash;
  globalThis.location = dom.window.location;
  const app = dom.document.createElement("div");
  app.className = "roam-app";
  dom.document.body.append(app);
  const calls = { openBlock: [], openPage: [], sidebar: [] };
  const views = [];
  const board = { uid: BOARD, enhanced: true, items: new Map() };
  const lifecycle = createLifecycle();
  await installPlexusDiagram({
    extensionAPI: {
      settings: { get: (id) => (id === "fullscreen-on-zoom" ? false : null) },
      ui: {
        commandPalette: { addCommand: async () => {}, removeCommand: async () => {} },
        blockContextMenu: { addCommand: async () => {}, removeCommand: async () => {} },
      },
      platform: { isMobile: () => false },
    },
    lifecycle,
    host: {
      graph: "Svy",
      api: { data: { pull: (pattern, ref) => (pattern === "[:block/props]" && ref?.[1] === BOARD ? { ":block/props": { ":plexus": { ":v": 2 } } } : null) } },
      blockString: (uid) => (uid === BOARD ? "{{[[diagram]]:Seed plan}}" : null),
      getFile: async () => null,
      generateUid: () => "newUID001",
      pageUid: () => null,
      q: () => [],
      blockPageUid: () => "pageGRD01",
      openBlock: async (uid) => { calls.openBlock.push(uid); },
      openPage: async (uid) => { calls.openPage.push(uid); },
      openInSidebar: async (uid, kind) => { calls.sidebar.push([uid, kind]); },
    },
    acquireSession: (uid) => ({ uid, board, release() {}, on: () => () => {} }),
    storage: { getItem: () => null, setItem() {} },
    mountView: (args) => {
      const view = { args, full: [], dispose() {}, setFullscreen(on) { this.full.push(on); }, applyShow() {}, focusUid() {} };
      views.push(view);
      return view;
    },
  });
  const settle = async () => {
    for (let i = 0; i < 4; i += 1) { dom.flushMutations(); await tick(); dom.flushFrames(); dom.flushIdle(); }
  };
  await settle();
  return {
    dom, app, calls, views, settle,
    atlas: () => globalThis.window.__plexusDiagram.atlas(),
    async dispose() { await lifecycle.dispose().catch(() => {}); delete globalThis.location; restoreDom(); },
  };
}

test("N1-a feature: an inline board has no Back; full screen with no origin goes back to the page; Cmd+[ does the same", async () => {
  const t = await featureWith();
  try {
    boardNative(t.dom, t.app, BOARD);
    await t.settle();
    const inline = t.views.at(-1);
    assert.equal(typeof inline.args.backInfo, "function", "the view is told where Back goes");
    assert.equal(inline.args.backInfo(), null, "inline on its page, not full screen: nowhere to go");
    inline.args.onBack();
    assert.deepEqual(inline.full, [], "nothing happens");
    inline.args.onHostPage({ uid: "pageGRD01", title: "Garden", daily: false }, { how: "sidebar" });
    assert.deepEqual(t.calls.sidebar, [["pageGRD01", "outline"]], "Shift-click opens the page in the sidebar");
    inline.args.onHostPage({ uid: "pageELSE1", title: "Elsewhere", daily: false }, { how: "main" });
    assert.deepEqual(t.calls.openPage, ["pageELSE1"], "Cmd-click opens the page in Roam");

    // Full screen on its zoomed route, opened from nowhere we know: Back leaves full screen for the page.
    const a = t.atlas();
    a.forceFullscreen(BOARD);
    globalThis.location.hash = `#/app/Svy/page/${BOARD}`;
    t.app.innerHTML = "";
    boardNative(t.dom, t.app, BOARD);
    await t.settle();
    const zoomed = t.views.at(-1);
    assert.equal(zoomed.args.fullscreen, true);
    assert.deepEqual(zoomed.args.backInfo(), { kind: "page", label: "Back to the page" });
    zoomed.args.onHistoryBack();
    assert.ok(zoomed.full.includes(false) || t.calls.openPage.length > 1, "Cmd+[ goes where the header's Back goes");
  } finally { await t.dispose(); }
});

test("N1-a feature: opened from a map level, Back is named for that level and goes back through history", async () => {
  const t = await featureWith({ hash: `#/app/Svy/page/${BOARD}` });
  try {
    const a = t.atlas();
    a.forceFullscreen(BOARD);
    a.backOrigin = (uid) => (uid === BOARD ? { kind: "atlas", level: "Projects/Garden" } : null);
    let backs = 0;
    globalThis.window.history = { ...(globalThis.window.history || {}), back: () => { backs += 1; } };
    boardNative(t.dom, t.app, BOARD);
    await t.settle();
    const v = t.views.at(-1);
    assert.deepEqual(v.args.backInfo(), { kind: "atlas", label: "Back to Garden's diagrams" });
    v.args.onBack();
    assert.equal(backs, 1, "the map level is the history entry beneath");
    a.backOrigin = () => ({ kind: "atlas", level: null });
    assert.equal(v.args.backInfo().label, "Back to All diagrams");
  } finally { await t.dispose(); }
});

test("N1-a feature: a plain click on the page crumb shows the page's level in the map; a daily note shows the root", async () => {
  const t = await featureWith({ hash: `#/app/Svy/page/${BOARD}` });
  try {
    const a = t.atlas();
    const opened = [];
    let isOpen = false;
    a.open = (o) => { opened.push(o); isOpen = true; };
    a.isOpen = () => isOpen;
    boardNative(t.dom, t.app, BOARD);
    await t.settle();
    const v = t.views.at(-1);
    v.args.onHostPage({ uid: "pageGRD01", title: "Garden", daily: false }, { how: "up" });
    assert.deepEqual(opened.at(-1), { focusUid: BOARD, level: "Garden" });
    assert.deepEqual(t.calls.openPage, [], "the page is not opened");
    v.args.onHostPage({ uid: "12-08-2026", title: "December 8th, 2026", daily: true }, { how: "up" });
    assert.deepEqual(opened.at(-1), { focusUid: BOARD, level: null }, "a daily note: the root with this board's tile in view");
    // The map cannot open: today's behaviour.
    a.open = () => {};
    isOpen = false;
    v.args.onHostPage({ uid: "pageELSE1", title: "Elsewhere", daily: false }, { how: "up" });
    assert.deepEqual(t.calls.openPage, ["pageELSE1"]);
  } finally { await t.dispose(); }
});
