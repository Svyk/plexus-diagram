// Round 5 Lane S5A: header board switcher chevron after the breadcrumb.
// Opens the lazy board finder anchored below the header, reuses its tree/search with zero extra index work,
// never fights crumb rename or ancestor clicks, restores focus to the board on Escape, and works in both themes.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createChrome } from "../src/view/chrome.js";
import { createAtlasShell } from "../src/atlas-shell.js";
import { createBoardFinder, FINDER_CLOSE_MS } from "../src/view/board-finder.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createLifecycle } from "../src/lifecycle.js";
import { TIP_TEXT } from "../src/view/tooltip-text.js";
import { PIECES } from "../scripts/pieces.mjs";

afterEach(() => resetSessions());

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

const entry = (uid, extra = {}) => ({
  uid,
  string: `{{[[diagram]]:${extra.title ?? uid}}}`,
  title: extra.title ?? uid,
  kind: "plexus",
  restored: false,
  follow: false,
  pageUid: extra.pageUid ?? `p-${extra.pageTitle ?? "Home"}`,
  pageTitle: extra.pageTitle ?? "Home",
  day: null,
  parentUid: "",
  order: 0,
  ancestors: [],
  orderPath: [0],
  parent: null,
  root: null,
  created: 0,
  edited: 0,
  mini: null,
  miniState: "none",
  stamp: null,
  cards: null,
  boards: 0,
  ...extra,
});

const SAMPLE_MINI = (title) => ({
  rects: [{ type: "card", x: 0.1, y: 0.1, w: 0.4, h: 0.3, title }],
  edges: [],
});

const ENTRIES = [
  entry("b1", { title: "Roadmap", pageTitle: "Work", orderPath: [0], mini: SAMPLE_MINI("Roadmap") }),
  entry("b2", { title: "Q4 Sprint", pageTitle: "Work", parent: "b1", root: "b1", orderPath: [0, 0], mini: SAMPLE_MINI("Q4 Sprint") }),
  entry("b3", { title: "Sanitation Plan", pageTitle: "Ops/Quality", orderPath: [0], cards: 8, mini: SAMPLE_MINI("Sanitation") }),
];

function fakeIndex(entries = ENTRIES, { version = 1 } = {}) {
  let refreshes = 0;
  return {
    version: () => version,
    entries: () => entries,
    get: (uid) => entries.find((e) => e.uid === uid) || null,
    subscribe: () => () => {},
    prewarm() {},
    refresh() { refreshes += 1; return Promise.resolve(); },
    refreshes: () => refreshes,
    dispose() {},
  };
}

test("S5A chrome: renders chevron after crumb in light & dark, never fights rename or ancestor clicks, keeps node identity & listener budget", () => {
  for (const dark of [false, true]) {
    const stub = createDomStub({});
    const restore = stub.install();
    try {
      if (dark) stub.document.body.classList.add("bp3-dark");
      const root = stub.document.createElement("div");
      root.className = dark ? "pxd-root pxd-root--dark" : "pxd-root";
      stub.document.body.append(root);

      const hostClicks = [];
      const crumbClicks = [];
      const renames = [];
      const switches = [];
      const hostPage = { uid: "pg1", title: "My Life", daily: false, shortDate: "" };
      const crumbs = [
        { uid: "b1", title: "Roadmap" },
        { uid: "b2", title: "Q4 Sprint" },
      ];
      const chrome = createChrome({
        doc: stub.document,
        root,
        settings: { "toolbar-layout": "dock-only" },
        timers: { later: () => () => {}, frame: () => () => {} },
        crumbs,
        hostPage,
        on: {
          crumb: (i) => crumbClicks.push(i),
          hostPage: (p) => hostClicks.push(p),
          renameCurrent: (title) => { renames.push(title); return Promise.resolve(true); },
          switchBoard: (btn) => switches.push(btn),
        },
      });

      const bar = root.querySelector(".pxd-crumbs");
      const sw = bar.querySelector(".pxd-crumb__switch");
      assert.ok(sw, `dark=${dark}: switcher chevron rendered inside .pxd-crumbs`);
      assert.equal(sw.tagName, "BUTTON");
      assert.equal(sw.type, "button");
      assert.equal(sw.getAttribute("aria-label"), "Switch board");
      assert.equal(sw.getAttribute("aria-haspopup"), "dialog");
      assert.equal(sw.getAttribute("aria-expanded"), "false");
      assert.equal(sw.getAttribute("data-tip"), "crumb.switch");
      assert.equal(sw.title || "", "", "PL-3: no native title");
      assert.ok(sw.querySelector(".bp3-icon-chevron-down"), "Blueprint chevron-down icon");
      assert.equal(bar.children[bar.children.length - 1], sw, "sits after the current crumb and edit pencil");

      // Click chevron -> calls on.switchBoard, does not open rename field or jump crumbs.
      stub.dispatch(sw, "click", {});
      assert.equal(switches.length, 1);
      assert.equal(switches[0], sw);
      assert.equal(bar.querySelector(".pxd-crumb__field"), null, "chevron click does not open rename");
      assert.deepEqual(crumbClicks, []);
      assert.deepEqual(hostClicks, []);

      // Double-click chevron -> still never triggers rename.
      stub.dispatch(sw, "dblclick", {});
      assert.equal(bar.querySelector(".pxd-crumb__field"), null, "chevron dblclick does not open rename");

      // Ancestor crumb and host page clicks still work without touching switchBoard.
      stub.dispatch(bar.querySelector(".pxd-crumb--host"), "click", {});
      assert.equal(hostClicks.length, 1);
      const ancCrumb = bar.querySelector('[data-index="0"]');
      assert.ok(ancCrumb, "ancestor board crumb present");
      stub.dispatch(ancCrumb, "click", {});
      assert.deepEqual(crumbClicks, [0]);
      assert.equal(switches.length, 1);

      // Current crumb click still opens rename, does not trigger switchBoard.
      stub.dispatch(bar.querySelector(".pxd-crumb--current"), "click", {});
      const field = bar.querySelector(".pxd-crumb__field");
      assert.ok(field, "current crumb click still opens inline rename");
      assert.equal(switches.length, 1);
      stub.dispatch(field, "keydown", { key: "Escape" });
      assert.equal(bar.querySelector(".pxd-crumb__field"), null);

      // Re-rendering crumbs keeps the exact same switch button element and adds zero listeners.
      const beforeListeners = stub.listenerCount();
      chrome.toolbar.setCrumbs([{ uid: "b1", title: "Roadmap" }, { uid: "b2", title: "Q4 Sprint v2" }]);
      assert.equal(bar.querySelector(".pxd-crumb__switch"), sw, "switch button identity preserved across re-render");
      assert.equal(stub.listenerCount(), beforeListeners, "zero listeners added on crumb re-render");

      // Open state toggles aria-expanded, --open class, and holds dock-only toolbar visible.
      const toolbar = root.querySelector(".pxd-toolbar");
      assert.equal(toolbar.classList.contains("pxd-toolbar--hidden"), true, "dock-only starts hidden");
      chrome.toolbar.setSwitcherOpen(true);
      assert.equal(sw.getAttribute("aria-expanded"), "true");
      assert.equal(sw.classList.contains("pxd-crumb__switch--open"), true);
      assert.equal(toolbar.classList.contains("pxd-toolbar--hidden"), false, "dock-only toolbar stays shown while switcher open");
      chrome.toolbar.setSwitcherOpen(false);
      assert.equal(sw.getAttribute("aria-expanded"), "false");
      assert.equal(sw.classList.contains("pxd-crumb__switch--open"), false);
      assert.equal(toolbar.classList.contains("pxd-toolbar--hidden"), true, "dock-only toolbar hides again when switcher closes");

      chrome.dispose();
    } finally {
      restore();
    }
  }
});

test("S5A finder: click-opened below header is sticky, highlights override currentUid, flips peek near right edge, and returns focus on Escape", () => {
  for (const dark of [false, true]) {
    const stub = createDomStub({ width: 1200, height: 760 });
    const restore = stub.install();
    try {
      const doc = stub.document;
      if (dark) {
        doc.body.classList.add("bp3-dark");
      } else {
        doc.body.style.backgroundColor = "rgb(255, 255, 255)";
        stub.window.getComputedStyle = (node) => ({ backgroundColor: node?.style?.backgroundColor || "", getPropertyValue: () => "" });
      }
      const boardRoot = doc.createElement("div");
      boardRoot.className = "pxd-root";
      boardRoot.tabIndex = 0;
      const toolbar = doc.createElement("div");
      toolbar.className = "pxd-toolbar";
      toolbar._rect = { left: 20, top: 40, right: 1180, bottom: 78, width: 1160, height: 38 };
      const sw = doc.createElement("button");
      sw.className = "pxd-crumb__switch";
      sw._rect = { left: 950, top: 48, right: 970, bottom: 68, width: 20, height: 20 };
      toolbar.append(sw);
      boardRoot.append(toolbar);
      doc.body.append(boardRoot);

      const opened = [];
      let closeCalls = 0;
      const idx = fakeIndex();
      const finder = createBoardFinder({
        doc,
        win: stub.window,
        index: idx,
        storage: stub.window.localStorage,
        graph: () => "G",
        currentUid: () => null, // inline board: shell onScreenUid is null
        onOpen: (uid) => opened.push(uid),
      });

      finder.show({
        node: sw,
        placement: "below",
        sticky: true,
        currentUid: "b2",
        returnFocus: boardRoot,
        onClose: () => { closeCalls += 1; },
      });

      const fRoot = finder.root();
      assert.equal(finder.isOpen(), true);
      assert.equal(finder.anchorNode(), sw);
      assert.equal(fRoot.classList.contains("pxd-finder--below"), true);
      assert.equal(fRoot.classList.contains(dark ? "pxd-tokens--dark" : "pxd-tokens--light"), true, `dark=${dark}: host theme token set`);
      // Top clears the toolbar bottom (78 + 4 = 82), left clamped within viewport (1200 - 320 - 12 = 868).
      assert.equal(fRoot.style.top, "82px", "anchored below the header bar");
      assert.equal(fRoot.style.left, "868px", "clamped inside viewport width");
      assert.equal(idx.refreshes(), 0, "zero extra index reads when warm");

      // Active-path reveal and --here highlight use override currentUid ("b2") even when shell currentUid() is null.
      const rowB2 = fRoot.querySelector('[data-id="b:b2"]');
      assert.ok(rowB2, "nested current board revealed via override currentUid");
      assert.equal(rowB2.classList.contains("pxd-finder__row--here"), true);

      // Click-opened (sticky): pointerleave does NOT auto-close after FINDER_CLOSE_MS.
      stub.dispatch(fRoot, "pointerleave", {});
      stub.flushTimers();
      assert.equal(finder.isOpen(), true, "click-opened switcher stays open on pointerleave");

      // Near right edge (left=868, width=320 -> right=1188 on vw=1200): peek flips to the left.
      fRoot._rect = { left: 868, top: 82, right: 1188, bottom: 482, width: 320, height: 400 };
      rowB2._rect = { left: 872, top: 180, right: 1180, bottom: 208, width: 308, height: 28 };
      stub.dispatch(rowB2, "pointerover", {});
      const peek = fRoot.querySelector(".pxd-finder__peek");
      assert.equal(peek.hidden, false);
      assert.equal(peek.classList.contains("pxd-finder__peek--left"), true, "peek flips left when near right viewport edge");

      // Keys in search input never reach Roam's document listener; Escape closes and returns focus to boardRoot.
      const roamKeys = [];
      doc.addEventListener("keydown", (e) => roamKeys.push(e.key));
      const input = fRoot.querySelector(".pxd-finder__search");
      assert.equal(doc.activeElement, input);
      for (const k of ["F2", "Tab", "ArrowDown", "ArrowRight", "a"]) {
        stub.dispatch(input, "keydown", { key: k });
      }
      assert.deepEqual(roamKeys, [], "no key leaks to document");
      const esc = stub.dispatch(input, "keydown", { key: "Escape" });
      assert.equal(esc.propagationStopped, true);
      assert.equal(finder.isOpen(), false);
      assert.equal(closeCalls, 1, "onClose fired");
      assert.equal(doc.activeElement, boardRoot, "Escape returns focus to the board");
      assert.deepEqual(roamKeys, [], "Escape never reaches Roam");

      finder.destroy();
    } finally {
      restore();
    }
  }
});

test("S5A shell: lazy piece stays unloaded until chevron click, toggleFinder toggles cleanly, and switching anchors notifies previous", () => {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  try {
    const doc = stub.document;
    const swA = doc.createElement("button");
    swA._rect = { left: 120, top: 40, right: 140, bottom: 60, width: 20, height: 20 };
    const swB = doc.createElement("button");
    swB._rect = { left: 520, top: 40, right: 540, bottom: 60, width: 20, height: 20 };
    const boardA = doc.createElement("div");
    boardA.tabIndex = 0;
    doc.body.append(boardA, swA, swB);

    let finderBuilt = 0;
    let indexBuilt = 0;
    const idx = fakeIndex();
    const shell = createAtlasShell({
      doc,
      win: stub.window,
      host: {},
      history: { state: null, pushState() {}, replaceState() {}, back() {} },
      storage: stub.window.localStorage,
      graph: () => "G",
      idle: () => () => {},
      factories: {
        index: () => { indexBuilt += 1; return idx; },
        actions: () => ({ canDrop: () => ({}), move: async () => ({}) }),
        view: () => ({ show() {}, hide() {}, isOpen: () => false, destroy() {} }),
        finder: (args) => { finderBuilt += 1; return createBoardFinder(args); },
      },
    });

    assert.equal(shell.built(), false, "lazy Atlas piece not built at startup");
    assert.equal(shell.finder(), null, "finder not created until first click");

    let openA = false;
    const opened1 = shell.toggleFinder(swA, "below", {
      currentUid: "b1",
      returnFocus: boardA,
      onClose: () => { openA = false; },
    });
    openA = opened1;
    assert.equal(opened1, true);
    assert.equal(finderBuilt, 1, "finder built lazily on first chevron click");
    assert.equal(indexBuilt, 1);
    assert.equal(shell.finder().isOpen(), true);
    assert.equal(openA, true);

    // Clicking another board's chevron resets board A's open state without building a second finder.
    let openB = false;
    const openedB = shell.toggleFinder(swB, "below", {
      currentUid: "b3",
      onClose: () => { openB = false; },
    });
    openB = openedB;
    assert.equal(openedB, true);
    assert.equal(finderBuilt, 1, "reuses the single finder instance");
    assert.equal(openA, false, "previous board chevron closed");
    assert.equal(openB, true);

    // Clicking board B's chevron again toggles it closed.
    const toggled = shell.toggleFinder(swB, "below", { onClose: () => { openB = false; } });
    assert.equal(toggled, false);
    assert.equal(shell.finder().isOpen(), false);
    assert.equal(openB, false);

    shell.dispose();
  } finally {
    restore();
  }
});

test("S5A integration: full board view + chrome + atlas shell switcher keeps host Roam block byte-for-byte unchanged on typing & Escape", async () => {
  for (const dark of [false, true]) {
    const stub = createDomStub({ width: 1280, height: 800 });
    const restore = stub.install();
    const fake = createFakeRoam();
    const lc = createLifecycle();
    try {
      const doc = stub.document;
      if (dark) {
        doc.body.classList.add("bp3-dark");
      } else {
        doc.body.style.backgroundColor = "rgb(255, 255, 255)";
        stub.window.getComputedStyle = (node) => ({ backgroundColor: node?.style?.backgroundColor || "", getPropertyValue: () => "" });
      }
      fake.seedBoard({
        uid: "b2",
        string: "{{[[diagram]]:Q4 Sprint}} host-tail",
        props: { plexus: { v: 2 } },
        children: [{ uid: "c1", string: "Card One", props: { plexus: { x: 0, y: 0, w: 220, h: 120 } } }],
      });
      const host = createHost({ api: fake.api, storage: fake.storage, graph: "G" });
      const session = acquireSession("b2", { host, settings: null, linkDelay: 0 });
      const mountEl = doc.createElement("div");
      const nativeEl = doc.createElement("div");
      doc.body.append(mountEl, nativeEl);

      const openedBoards = [];
      const idx = fakeIndex();
      const shell = createAtlasShell({
        doc,
        win: stub.window,
        host,
        history: { state: null, pushState() {}, replaceState() {}, back() {} },
        storage: stub.window.localStorage,
        graph: () => "G",
        idle: () => () => {},
        factories: {
          index: () => idx,
          actions: () => ({ canDrop: () => ({}), move: async () => ({}) }),
          view: () => ({ show() {}, hide() {}, isOpen: () => false, destroy() {} }),
          finder: (args) => createBoardFinder({ ...args, onOpen: (uid) => openedBoards.push(uid) }),
        },
      });

      const crumbBack = [];
      const view = mountBoardView({
        doc,
        win: stub.window,
        host,
        session,
        mountEl,
        nativeEl,
        settings: {},
        fullscreen: true,
        crumbs: [{ uid: "b1", title: "Roadmap" }, { uid: "b2", title: "Q4 Sprint" }],
        hostPage: { uid: "pgWork", title: "Work", daily: false, shortDate: "" },
        onCrumb: (i) => crumbBack.push(i),
        onSwitchBoard: (anchor, { returnFocus, setOpen } = {}) => {
          const ok = shell.toggleFinder(anchor, "below", {
            currentUid: "b2",
            returnFocus,
            onClose: () => setOpen?.(false),
          }) === true;
          setOpen?.(ok);
        },
        onCloseSwitchBoard: (anchor) => shell.hideFinder(anchor),
        lifecycle: lc,
      });

      const hostBefore = fake.block("b2").string;
      fake.clearLog();

      const sw = view.root.querySelector(".pxd-crumb__switch");
      assert.ok(sw, `dark=${dark}: chevron present on mounted board`);
      const roamKeys = [];
      doc.addEventListener("keydown", (e) => roamKeys.push(e.key));

      // Click chevron -> opens finder, focuses search input.
      stub.dispatch(sw, "click", {});
      assert.equal(shell.finder().isOpen(), true);
      assert.equal(sw.getAttribute("aria-expanded"), "true");
      const fRoot = shell.finder().root();
      const search = fRoot.querySelector(".pxd-finder__search");
      assert.equal(doc.activeElement, search);

      // Type a query + F2 + Tab + arrows + Escape: none reach Roam, none step back a crumb, none write to Roam!
      search.value = "Sanitation";
      stub.dispatch(search, "input", {});
      assert.deepEqual(shell.finder().rows().map((r) => r.label), ["Sanitation Plan"]);
      for (const k of ["F2", "Tab", "ArrowDown", "ArrowUp", "Escape"]) {
        stub.dispatch(search, "keydown", { key: k });
      }
      assert.equal(shell.finder().isOpen(), false, "Escape closes switcher");
      assert.equal(sw.getAttribute("aria-expanded"), "false", "chevron resets");
      assert.equal(doc.activeElement, view.root, "Escape returns focus to board root");
      assert.deepEqual(crumbBack, [], "Escape in switcher does not step back a crumb");
      assert.deepEqual(roamKeys, [], "no key reached Roam document listener");
      assert.equal(fake.block("b2").string, hostBefore, "host Roam block byte-for-byte unchanged");
      assert.deepEqual(fake.writesLog(), [], "zero graph writes");

      // Reopen and pick Sanitation Plan via Enter.
      stub.dispatch(sw, "click", {});
      search.value = "Sanitation";
      stub.dispatch(search, "input", {});
      stub.dispatch(search, "keydown", { key: "Enter" });
      assert.deepEqual(openedBoards, ["b3"], "Enter opens the matched board");
      assert.equal(shell.finder().isOpen(), false);
      assert.equal(sw.getAttribute("aria-expanded"), "false");

      // Reopen and dispose board -> closes switcher cleanly.
      stub.dispatch(sw, "click", {});
      assert.equal(shell.finder().isOpen(), true);
      view.dispose();
      assert.equal(shell.finder().isOpen(), false, "board dispose closes anchored switcher");
      shell.dispose();
      lc.dispose();
    } finally {
      restore();
    }
  }
});

test("S5A build & style guards: tooltip entry, token-only CSS, reduced-motion, and lazy piece boundary", () => {
  assert.ok(TIP_TEXT["crumb.switch"], "tooltip entry for crumb.switch exists");
  assert.ok(TIP_TEXT["crumb.switch"].desc.length > 12);

  const extCss = read("../src/extension.css");
  assert.match(extCss, /\.pxd-root button\.pxd-crumb__switch\b/);
  assert.match(extCss, /\.pxd-crumb__switch--open/);
  assert.match(extCss, /prefers-reduced-motion: reduce[\s\S]*\.pxd-crumb__switch/);

  const finderCss = read("../src/css/board-finder.css");
  assert.match(finderCss, /\.pxd-finder__peek--left/);
  assert.equal(/#[0-9a-f]{3,6}\b/i.test(finderCss), false, "finder CSS stays token-only");

  assert.ok(PIECES.atlas.includes("src/view/board-finder.js"), "finder remains in the lazy atlas piece");
  for (const path of ["../src/view/chrome.js", "../src/view/board-view.js", "../src/feature.js", "../src/atlas-shell.js"]) {
    const src = read(path);
    assert.equal(src.includes("pxd-finder"), false, `${path} must never spell pxd-finder`);
  }
});

test("S5A-fix #1: suspend without park closes open switcher, drops finder window listeners, and re-adopt starts closed", () => {
  const stub = createDomStub({ width: 1280, height: 800 });
  const restore = stub.install();
  const fake = createFakeRoam();
  const lc = createLifecycle();
  try {
    const doc = stub.document;
    fake.seedBoard({
      uid: "b2",
      string: "{{[[diagram]]:Q4 Sprint}}",
      props: { plexus: { v: 2 } },
      children: [{ uid: "c1", string: "Card One", props: { plexus: { x: 0, y: 0, w: 220, h: 120 } } }],
    });
    const host = createHost({ api: fake.api, storage: fake.storage, graph: "G" });
    const session = acquireSession("b2", { host, settings: null, linkDelay: 0 });
    const mountEl = doc.createElement("div");
    const nativeEl = doc.createElement("div");
    doc.body.append(mountEl, nativeEl);

    const idx = fakeIndex();
    const shell = createAtlasShell({
      doc,
      win: stub.window,
      host,
      history: { state: null, pushState() {}, replaceState() {}, back() {} },
      storage: stub.window.localStorage,
      graph: () => "G",
      idle: () => () => {},
      factories: {
        index: () => idx,
        actions: () => ({ canDrop: () => ({}), move: async () => ({}) }),
        view: () => ({ show() {}, hide() {}, isOpen: () => false, destroy() {} }),
        finder: (args) => createBoardFinder(args),
      },
    });

    const view = mountBoardView({
      doc,
      win: stub.window,
      host,
      session,
      mountEl,
      nativeEl,
      settings: {},
      fullscreen: false,
      crumbs: [{ uid: "b1", title: "Roadmap" }, { uid: "b2", title: "Q4 Sprint" }],
      hostPage: { uid: "pgWork", title: "Work", daily: false, shortDate: "" },
      onSwitchBoard: (anchor, { returnFocus, setOpen } = {}) => {
        const ok = shell.toggleFinder(anchor, "below", {
          currentUid: "b2",
          returnFocus,
          onClose: () => setOpen?.(false),
        }) === true;
        setOpen?.(ok);
      },
      onCloseSwitchBoard: (anchor) => shell.hideFinder(anchor),
      lifecycle: lc,
    });

    const sw = view.root.querySelector(".pxd-crumb__switch");
    assert.ok(sw);
    const winKeyBase = stub.window.listeners.get("keydown")?.size || 0;
    const winPtrBase = stub.window.listeners.get("pointerdown")?.size || 0;
    stub.dispatch(sw, "click", {});
    assert.equal(shell.finder().isOpen(), true);
    assert.equal(sw.getAttribute("aria-expanded"), "true");
    assert.equal(stub.window.listeners.get("keydown")?.size || 0, winKeyBase + 1, "finder attached window keydown capture listener");
    assert.equal(stub.window.listeners.get("pointerdown")?.size || 0, winPtrBase + 1, "finder attached window pointerdown capture listener");

    // Simulate suspendView(view, false): view.suspend() + root.remove(), without park() or dispose().
    view.suspend();
    view.root.remove();

    assert.equal(shell.finder().isOpen(), false, "finder closed on suspend without park");
    assert.equal(shell.finder().root().hidden, true, "finder hidden on document.body");
    assert.equal(shell.finder().root().style.display, "none", "finder display none");
    assert.equal(stub.window.listeners.get("keydown")?.size || 0, winKeyBase, "no finder window keydown capture listener left");
    assert.equal(stub.window.listeners.get("pointerdown")?.size || 0, winPtrBase, "no finder window pointerdown capture listener left");
    assert.equal(sw.getAttribute("aria-expanded"), "false", "chevron aria-expanded reset");
    assert.equal(sw.classList.contains("pxd-crumb__switch--open"), false, "chevron open class cleared");

    // Re-adopt into a new mount: starts closed and clicking the chevron opens cleanly again.
    const mountEl2 = doc.createElement("div");
    doc.body.append(mountEl2);
    view.rebind(mountEl2);
    view.resume();
    assert.equal(shell.finder().isOpen(), false, "re-adopted board starts with switcher closed");
    assert.equal(sw.getAttribute("aria-expanded"), "false", "re-adopted chevron starts collapsed");
    stub.dispatch(sw, "click", {});
    assert.equal(shell.finder().isOpen(), true, "switcher reopens after re-adopt");
    assert.equal(sw.getAttribute("aria-expanded"), "true");

    view.dispose();
    shell.dispose();
    lc.dispose();
  } finally {
    restore();
  }
});

test("S5A-fix #2: Tab and Shift+Tab wrap inside visible finder controls and Escape after Tab closes only the finder", () => {
  const stub = createDomStub({ width: 1280, height: 800 });
  const restore = stub.install();
  const fake = createFakeRoam();
  const lc = createLifecycle();
  try {
    const doc = stub.document;
    fake.seedBoard({
      uid: "b2",
      string: "{{[[diagram]]:Q4 Sprint}}",
      props: { plexus: { v: 2 } },
      children: [{ uid: "c1", string: "Card One", props: { plexus: { x: 0, y: 0, w: 220, h: 120 } } }],
    });
    const host = createHost({ api: fake.api, storage: fake.storage, graph: "G" });
    const session = acquireSession("b2", { host, settings: null, linkDelay: 0 });
    const mountEl = doc.createElement("div");
    const nativeEl = doc.createElement("div");
    doc.body.append(mountEl, nativeEl);

    const idx = fakeIndex();
    const shell = createAtlasShell({
      doc,
      win: stub.window,
      host,
      history: { state: null, pushState() {}, replaceState() {}, back() {} },
      storage: stub.window.localStorage,
      graph: () => "G",
      idle: () => () => {},
      factories: {
        index: () => idx,
        actions: () => ({ canDrop: () => ({}), move: async () => ({}) }),
        view: () => ({ show() {}, hide() {}, isOpen: () => false, destroy() {} }),
        finder: (args) => createBoardFinder(args),
      },
    });
    // Seed two recent boards so recent chips render alongside search input and map button.
    shell.noteOpened("b3");
    shell.noteOpened("b1");

    const crumbBack = [];
    const fsRequests = [];
    const view = mountBoardView({
      doc,
      win: stub.window,
      host,
      session,
      mountEl,
      nativeEl,
      settings: {},
      fullscreen: true,
      crumbs: [{ uid: "b1", title: "Roadmap" }, { uid: "b2", title: "Q4 Sprint" }],
      hostPage: { uid: "pgWork", title: "Work", daily: false, shortDate: "" },
      onCrumb: (i) => crumbBack.push(i),
      onRequestFullscreen: (want) => fsRequests.push(want),
      onSwitchBoard: (anchor, { returnFocus, setOpen } = {}) => {
        const ok = shell.toggleFinder(anchor, "below", {
          currentUid: "b2",
          returnFocus,
          onClose: () => setOpen?.(false),
        }) === true;
        setOpen?.(ok);
      },
      onCloseSwitchBoard: (anchor) => shell.hideFinder(anchor),
      lifecycle: lc,
    });

    const sw = view.root.querySelector(".pxd-crumb__switch");
    stub.dispatch(sw, "click", {});
    const fRoot = shell.finder().root();
    const input = fRoot.querySelector(".pxd-finder__search");
    const chips = [...fRoot.querySelectorAll(".pxd-finder__chip")];
    const mapBtn = fRoot.querySelector(".pxd-finder__map");
    assert.equal(chips.length, 2, "two visible recent chips");
    assert.equal(doc.activeElement, input, "starts focused on search input");

    // Forward Tab cycles input -> chip0 -> chip1 -> mapBtn -> wraps to input.
    const t1 = stub.dispatch(doc.activeElement, "keydown", { key: "Tab" });
    assert.equal(t1.defaultPrevented, true, "Tab preventDefault inside finder");
    assert.equal(doc.activeElement, chips[0], "Tab moves to first chip");

    const t2 = stub.dispatch(doc.activeElement, "keydown", { key: "Tab" });
    assert.equal(t2.defaultPrevented, true);
    assert.equal(doc.activeElement, chips[1], "Tab moves to second chip");

    const t3 = stub.dispatch(doc.activeElement, "keydown", { key: "Tab" });
    assert.equal(t3.defaultPrevented, true);
    assert.equal(doc.activeElement, mapBtn, "Tab moves to map button");

    const t4 = stub.dispatch(doc.activeElement, "keydown", { key: "Tab" });
    assert.equal(t4.defaultPrevented, true);
    assert.equal(doc.activeElement, input, "Tab from last control wraps to first");

    // Shift+Tab from first control wraps to last (mapBtn), then steps back to chip1.
    const st1 = stub.dispatch(doc.activeElement, "keydown", { key: "Tab", shiftKey: true });
    assert.equal(st1.defaultPrevented, true, "Shift+Tab preventDefault inside finder");
    assert.equal(doc.activeElement, mapBtn, "Shift+Tab from first control wraps to last");

    const st2 = stub.dispatch(doc.activeElement, "keydown", { key: "Tab", shiftKey: true });
    assert.equal(st2.defaultPrevented, true);
    assert.equal(doc.activeElement, chips[1], "Shift+Tab moves backwards to previous visible control");

    // When recent chips are hidden (active search), Tab skips them: input <-> mapBtn.
    input.focus();
    input.value = "Sanitation";
    stub.dispatch(input, "input", {});
    assert.equal(fRoot.querySelector(".pxd-finder__recent").hidden, true);
    stub.dispatch(doc.activeElement, "keydown", { key: "Tab" });
    assert.equal(doc.activeElement, mapBtn, "Tab skips hidden chips and lands on map button");

    // Escape after Tab (with focus on mapBtn) closes only the finder, not crumb/fullscreen.
    const esc = stub.dispatch(doc.activeElement, "keydown", { key: "Escape" });
    assert.equal(esc.defaultPrevented, true);
    assert.equal(shell.finder().isOpen(), false, "Escape after Tab closes finder");
    assert.equal(doc.activeElement, view.root, "Escape returns focus to board root");
    assert.deepEqual(crumbBack, [], "Escape did not step back a crumb");
    assert.deepEqual(fsRequests, [], "Escape did not exit fullscreen");

    view.dispose();
    shell.dispose();
    lc.dispose();
  } finally {
    restore();
  }
});

test("S5A-fix #3: ancestor crumb hover preview closes when switcher opens and stays suppressed while open", () => {
  const stub = createDomStub({});
  const restore = stub.install();
  try {
    const doc = stub.document;
    const root = doc.createElement("div");
    root.className = "pxd-root";
    doc.body.append(root);

    let previewCalls = 0;
    const chrome = createChrome({
      doc,
      root,
      settings: {},
      timers: {
        later: (fn, ms) => {
          const id = stub.window.setTimeout(fn, ms);
          return () => stub.window.clearTimeout(id);
        },
        frame: () => () => {},
      },
      crumbs: [{ uid: "b1", title: "Roadmap" }, { uid: "b2", title: "Q4 Sprint" }],
      hostPage: { uid: "pg1", title: "Work", daily: false, shortDate: "" },
      on: {
        previewBoard: (uid) => {
          previewCalls += 1;
          return { title: `Board ${uid}`, cards: 3, boards: 1, mini: SAMPLE_MINI("Roadmap") };
        },
        switchBoard: () => {},
      },
    });

    const anc = root.querySelector('[data-board="b1"]');
    assert.ok(anc, "ancestor crumb rendered");

    // Hover ancestor with switcher closed -> preview opens after delay.
    stub.dispatch(anc, "pointerover", {});
    stub.flushTimers();
    assert.ok(root.querySelector(".pxd-crumb-preview"), "preview opens while switcher is closed");
    assert.equal(previewCalls, 1);

    // Opening switcher closes any open preview immediately.
    chrome.toolbar.setSwitcherOpen(true);
    assert.equal(Boolean(root.querySelector(".pxd-crumb-preview")), false, "opening switcher closes open crumb preview");

    // Hovering ancestor while switcher is open does not open a preview.
    stub.dispatch(anc, "pointerover", {});
    stub.flushTimers();
    assert.equal(Boolean(root.querySelector(".pxd-crumb-preview")), false, "hover preview suppressed while switcher open");
    assert.equal(previewCalls, 1, "previewBoard not queried while switcher open");

    // Closing switcher allows preview again; an armed timer before open is also cancelled on open.
    chrome.toolbar.setSwitcherOpen(false);
    stub.dispatch(anc, "pointerover", {});
    chrome.toolbar.setSwitcherOpen(true);
    stub.flushTimers();
    assert.equal(Boolean(root.querySelector(".pxd-crumb-preview")), false, "pending hover timer cancelled when switcher opens");
    assert.equal(previewCalls, 1);

    chrome.toolbar.setSwitcherOpen(false);
    stub.dispatch(anc, "pointerover", {});
    stub.flushTimers();
    assert.ok(root.querySelector(".pxd-crumb-preview"), "preview works again after switcher closes");
    assert.equal(previewCalls, 2);

    chrome.dispose();
  } finally {
    restore();
  }
});

test("S5A-fix #4: clicking chevron during crumb rename prevents blur, cancels rename with zero writes, and opens switcher", () => {
  const stub = createDomStub({ width: 1280, height: 800 });
  const restore = stub.install();
  const fake = createFakeRoam();
  const lc = createLifecycle();
  try {
    const doc = stub.document;
    fake.seedBoard({
      uid: "b2",
      string: "{{[[diagram]]:Q4 Sprint}}",
      props: { plexus: { v: 2 } },
      children: [{ uid: "c1", string: "Card One", props: { plexus: { x: 0, y: 0, w: 220, h: 120 } } }],
    });
    const host = createHost({ api: fake.api, storage: fake.storage, graph: "G" });
    const session = acquireSession("b2", { host, settings: null, linkDelay: 0 });
    const mountEl = doc.createElement("div");
    const nativeEl = doc.createElement("div");
    doc.body.append(mountEl, nativeEl);

    const idx = fakeIndex();
    const shell = createAtlasShell({
      doc,
      win: stub.window,
      host,
      history: { state: null, pushState() {}, replaceState() {}, back() {} },
      storage: stub.window.localStorage,
      graph: () => "G",
      idle: () => () => {},
      factories: {
        index: () => idx,
        actions: () => ({ canDrop: () => ({}), move: async () => ({}) }),
        view: () => ({ show() {}, hide() {}, isOpen: () => false, destroy() {} }),
        finder: (args) => createBoardFinder(args),
      },
    });

    const view = mountBoardView({
      doc,
      win: stub.window,
      host,
      session,
      mountEl,
      nativeEl,
      settings: {},
      fullscreen: true,
      crumbs: [{ uid: "b1", title: "Roadmap" }, { uid: "b2", title: "Q4 Sprint" }],
      hostPage: { uid: "pgWork", title: "Work", daily: false, shortDate: "" },
      onSwitchBoard: (anchor, { returnFocus, setOpen } = {}) => {
        const ok = shell.toggleFinder(anchor, "below", {
          currentUid: "b2",
          returnFocus,
          onClose: () => setOpen?.(false),
        }) === true;
        setOpen?.(ok);
      },
      onCloseSwitchBoard: (anchor) => shell.hideFinder(anchor),
      lifecycle: lc,
    });

    const hostBefore = fake.block("b2").string;
    fake.clearLog();

    const cur = view.root.querySelector(".pxd-crumb--current");
    const sw = view.root.querySelector(".pxd-crumb__switch");
    const icon = sw.querySelector(".bp3-icon");
    assert.ok(cur && sw && icon);

    // Begin rename and type a modified draft title.
    stub.dispatch(cur, "click", {});
    const field = view.root.querySelector(".pxd-crumb__field");
    assert.ok(field, "rename field opened");
    assert.equal(doc.activeElement, field);
    field.value = "Draft Unsaved Rename";
    stub.dispatch(field, "input", {});

    // Press pointerdown + mousedown on the chevron (including its inner icon); browser only blurs if not defaultPrevented.
    const pd = stub.dispatch(icon, "pointerdown", {});
    const md = stub.dispatch(icon, "mousedown", {});
    assert.equal(pd.defaultPrevented, true, "pointerdown on chevron prevents blur while renaming");
    assert.equal(md.defaultPrevented, true, "mousedown on chevron prevents blur while renaming");
    if (!pd.defaultPrevented && !md.defaultPrevented) {
      stub.dispatch(field, "blur", {});
    }
    stub.dispatch(icon, "click", {});

    assert.equal(view.root.querySelector(".pxd-crumb__field"), null, "rename cancelled");
    assert.equal(view.root.querySelector(".pxd-crumb--current .pxd-crumb__label")?.textContent, "Q4 Sprint", "crumb keeps original name");
    assert.equal(fake.block("b2").string, hostBefore, "board block unchanged");
    assert.deepEqual(fake.writesLog(), [], "zero graph writes");
    assert.equal(shell.finder().isOpen(), true, "switcher opened");
    assert.equal(sw.getAttribute("aria-expanded"), "true");

    view.dispose();
    shell.dispose();
    lc.dispose();
  } finally {
    restore();
  }
});

test("S5A-fix #5: renderCrumbs with no segments and no host page closes an open switcher before detaching chevron", () => {
  const stub = createDomStub({ width: 1200, height: 760 });
  const restore = stub.install();
  try {
    const doc = stub.document;
    const root = doc.createElement("div");
    root.className = "pxd-root";
    doc.body.append(root);

    const closedAnchors = [];
    const idx = fakeIndex();
    const finder = createBoardFinder({
      doc,
      win: stub.window,
      index: idx,
      storage: stub.window.localStorage,
      graph: () => "G",
    });

    const chrome = createChrome({
      doc,
      root,
      settings: {},
      timers: { later: () => () => {}, frame: () => () => {} },
      crumbs: [{ uid: "b1", title: "Roadmap" }],
      hostPage: { uid: "pg1", title: "Work", daily: false, shortDate: "" },
      on: {
        switchBoard: (anchor) => {
          finder.show({
            node: anchor,
            placement: "below",
            sticky: true,
            currentUid: "b1",
            onClose: () => chrome.toolbar.setSwitcherOpen(false),
          });
          chrome.toolbar.setSwitcherOpen(true);
        },
        closeSwitchBoard: (anchor) => {
          closedAnchors.push(anchor);
          if (finder.isOpen() && (!anchor || finder.anchorNode() === anchor)) finder.hide({ refocus: false });
        },
      },
    });

    const sw = root.querySelector(".pxd-crumb__switch");
    assert.ok(sw);
    stub.dispatch(sw, "click", {});
    assert.equal(finder.isOpen(), true);
    assert.equal(sw.getAttribute("aria-expanded"), "true");

    // Empty crumb list + no hostPage + no board -> segments.length === 0, chevron detached.
    chrome.toolbar.setCrumbs([], { hostPage: null, board: null });

    assert.equal(root.querySelector(".pxd-crumbs").style.display, "none");
    assert.equal(sw.isConnected, false, "chevron detached");
    assert.equal(closedAnchors.length, 1, "closeSwitchBoard called once");
    assert.equal(closedAnchors[0], sw, "closeSwitchBoard called with switch button");
    assert.equal(finder.isOpen(), false, "finder closed when crumbs become empty");
    assert.equal(sw.getAttribute("aria-expanded"), "false", "aria-expanded reset");
    assert.equal(sw.classList.contains("pxd-crumb__switch--open"), false, "open class removed");

    finder.destroy();
    chrome.dispose();
  } finally {
    restore();
  }
});

test("S5A-fix #6 & #7: chevron focus-visible outline uses !important and motion-off disables chevron transitions", () => {
  const extCss = read("../src/extension.css");
  assert.match(
    extCss,
    /\.pxd-root\s+button\.pxd-crumb__switch:focus-visible\s*\{[^}]*outline:[^;]*!important;/,
    "focus-visible outline uses !important like focus.css",
  );
  assert.match(
    extCss,
    /\.pxd-root\.pxd-root--motion-off\s+button\.pxd-crumb__switch\s*,[\s\S]*?\.pxd-root\.pxd-root--motion-off\s+button\.pxd-crumb__switch\s+\.bp3-icon\s*\{[^}]*transition:\s*none;/,
    "motion-off disables both chevron button and icon transitions",
  );
});

test("S5A-fix #8: scrolling .roam-article closes an inline board's open switcher and removes the passive scroll listener on close", () => {
  const stub = createDomStub({ width: 1200, height: 760 });
  const restore = stub.install();
  try {
    const doc = stub.document;
    const topbarBtn = doc.createElement("button");
    topbarBtn.className = "rm-topbar__btn";
    topbarBtn._rect = { left: 900, top: 8, right: 924, bottom: 32, width: 24, height: 24 };
    const article = doc.createElement("div");
    article.className = "roam-article";
    const boardRoot = doc.createElement("div");
    boardRoot.className = "pxd-root";
    const toolbar = doc.createElement("div");
    toolbar.className = "pxd-toolbar";
    toolbar._rect = { left: 40, top: 120, right: 840, bottom: 158, width: 800, height: 38 };
    const sw = doc.createElement("button");
    sw.className = "pxd-crumb__switch";
    sw._rect = { left: 220, top: 128, right: 240, bottom: 148, width: 20, height: 20 };
    const cardBody = doc.createElement("div");
    cardBody.className = "pxd-item__body";
    toolbar.append(sw);
    boardRoot.append(toolbar, cardBody);
    article.append(boardRoot);
    doc.body.append(topbarBtn, article);

    const idx = fakeIndex();
    const finder = createBoardFinder({
      doc,
      win: stub.window,
      index: idx,
      storage: stub.window.localStorage,
      graph: () => "G",
    });

    const scrollBase = stub.window.listeners.get("scroll")?.size || 0;
    let closes = 0;
    finder.show({
      node: sw,
      placement: "below",
      sticky: true,
      currentUid: "b2",
      returnFocus: boardRoot,
      onClose: () => { closes += 1; },
    });
    assert.equal(finder.isOpen(), true);
    assert.equal(stub.window.listeners.get("scroll")?.size || 0, scrollBase + 1, "one scroll listener attached while open");

    // Scrolling inside the finder list or inside a card body does not close the switcher.
    const listEl = finder.root().querySelector(".pxd-finder__list");
    stub.dispatch(listEl, "scroll", {});
    assert.equal(finder.isOpen(), true, "scrolling finder list keeps switcher open");
    stub.dispatch(cardBody, "scroll", {});
    assert.equal(finder.isOpen(), true, "scrolling unrelated card body keeps switcher open");

    // Scrolling .roam-article closes the inline switcher and removes the scroll listener.
    stub.dispatch(article, "scroll", {});
    assert.equal(finder.isOpen(), false, "scrolling .roam-article closes inline board switcher");
    assert.equal(closes, 1, "onClose fired on article scroll");
    assert.equal(stub.window.listeners.get("scroll")?.size || 0, scrollBase, "scroll listener removed on close");

    // Topbar-anchored finder (outside .roam-article) stays open when .roam-article scrolls.
    finder.show({ node: topbarBtn, placement: "below", sticky: true });
    assert.equal(finder.isOpen(), true);
    stub.dispatch(article, "scroll", {});
    assert.equal(finder.isOpen(), true, "topbar finder unaffected by .roam-article scroll");
    finder.hide();
    assert.equal(stub.window.listeners.get("scroll")?.size || 0, scrollBase, "scroll listener removed after hide");

    finder.destroy();
  } finally {
    restore();
  }
});
