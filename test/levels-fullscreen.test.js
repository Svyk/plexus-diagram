// Levels section 10: a diagram always opens full screen. The region rows (saved view chip, image region on a
// board), driven through the feature with the DOM stub. Fullscreen on zoom is off here, so full screen can only
// come from the one-shot openDiagram arms.
import assert from "node:assert/strict";
import test from "node:test";

import { createLifecycle } from "../src/lifecycle.js";
import { installPlexusDiagram } from "../src/feature.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const BOARD = "boardVVV1";
const VIEW_REGION = `{{[[plexus-region]]: k=view d=${BOARD} v=0,0,80,40 ids=card1}}`;
const IMG_REGION = "{{[[plexus-region]]: k=img d=imgBLK01 f=0.1,0.2,0.3,0.4}}";
const PIN = "{{[[plexus-pin]]: d=pdfBLK001 pg=6 f=0.12,0.41,0.76,0.09}} Osmotic water flow";

function regionButton(dom, parent, blockUid, kind = "region") {
  const container = dom.document.createElement("div");
  container.className = "roam-block-container";
  container.setAttribute("data-block-uid", blockUid);
  const button = dom.document.createElement("button");
  button.className = `rm-xparser-default-plexus-${kind}`;
  container.append(button);
  parent.append(container);
  return button;
}

// A Roam board block: its block input holds the native diagram.
function boardNative(dom, parent, uid) {
  const input = dom.document.createElement("div");
  input.id = `block-input-w-body-outline-${uid}`;
  const native = dom.document.createElement("div");
  native.className = "rm-diagram";
  input.append(native);
  parent.append(input);
  // The stub's closest() has no prefix attribute selector; Roam's id is what the feature reads.
  const closest = native.closest.bind(native);
  native.closest = (selector) => (selector === '[id^="block-input-"]' ? (input.isConnected ? input : null) : closest(selector));
  return { input, native };
}

async function setup({ hash = "#/app/Svy/page/pageOTHER1", strings = {}, mounted = false, enhanced = [BOARD], ancestors = {}, flags = null } = {}) {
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
  const text = new Map(Object.entries({ regVIEW01: VIEW_REGION, regIMG001: IMG_REGION, regPIN001: PIN, [BOARD]: "{{[[diagram]]:Lab}}", ...strings }));
  const board = { uid: BOARD, enhanced: true, items: new Map([["card1", { uid: "card1", type: "card", parentUid: BOARD, x: 0, y: 0, w: 40, h: 20, title: "Card" }]]) };
  const buttons = {
    view: regionButton(dom, app, "regVIEW01"),
    img: regionButton(dom, app, "regIMG001"),
    pin: regionButton(dom, app, "regPIN001", "pin"),
  };
  let placed = null;
  if (mounted) placed = boardNative(dom, app, BOARD);
  const lifecycle = createLifecycle();
  await installPlexusDiagram({
    extensionAPI: {
      settings: { get: (id) => (id === "fullscreen-on-zoom" ? false : id === "speed-flags" ? flags : null) },
      ui: {
        commandPalette: { addCommand: async () => {}, removeCommand: async () => {} },
        blockContextMenu: { addCommand: async () => {}, removeCommand: async () => {} },
      },
      platform: { isMobile: () => false },
    },
    lifecycle,
    host: {
      graph: "Svy",
      api: {
        data: {
          pull: (pattern, ref) => {
            if (pattern === "[:block/props]") return enhanced.includes(ref?.[1]) ? { ":block/props": { ":plexus": { ":v": 2 } } } : null;
            if (pattern.includes(":block/parents")) return ancestors[ref?.[1]] ?? null;
            return null;
          },
        },
      },
      blockString: (uid) => text.get(uid) ?? null,
      getFile: async () => null,
      generateUid: () => "regNEW01",
      pageUid: () => null,
      // The pin's boards: one board block refers to it.
      q: (query, arg) => (arg === "regPIN001" ? [[BOARD, "{{[[diagram]]:Lab}}"]] : []),
      blockPageUid: () => "pageLAB99",
      showOnBoard: (uid) => (uid === "imgBLK01" ? { boardUid: BOARD, pageUid: "pageLAB99", cardUid: "card1" } : null),
      openBlock: async (uid) => { calls.openBlock.push(uid); },
      openPage: async (uid) => { calls.openPage.push(uid); },
      openInSidebar: async (uid, kind) => { calls.sidebar.push([uid, kind]); },
    },
    acquireSession: (uid) => ({ uid, board, release() {}, on: () => () => {} }),
    storage: { getItem: () => null, setItem() {} },
    mountView: (args) => {
      const view = { args, full: [], shows: [], focused: [], dispose() {}, setFullscreen(on) { this.full.push(on); }, applyShow(spec) { this.shows.push(spec); }, focusUid(uid) { this.focused.push(uid); } };
      views.push(view);
      return view;
    },
  });
  const settle = async () => {
    for (let i = 0; i < 4; i += 1) {
      dom.flushMutations();
      await tick();
      dom.flushFrames();
      dom.flushIdle();
    }
  };
  await settle();
  return {
    dom, app, calls, views, buttons, placed, settle,
    atlas: () => globalThis.window.__plexusDiagram.atlas(),
    async click(button, init = {}) {
      const frame = button.parentElement.querySelector(".pxd-region-view") || button.parentElement.querySelector(".pxd-region-crop");
      assert.ok(frame, "the region is drawn next to its button");
      dom.dispatch(frame, "click", init);
      await settle();
    },
    async dispose() {
      await lifecycle.dispose().catch(() => {});
      delete globalThis.location;
      restoreDom();
    },
  };
}

const ZOOMED = `#/app/Svy/page/${BOARD}`;

test("saved view chip: with the board nowhere on screen it opens on its zoomed route with the one-shot full screen", async () => {
  const t = await setup();
  try {
    await t.click(t.buttons.view);
    assert.deepEqual(t.calls.openBlock, [BOARD], "Roam opens the board block");
    assert.deepEqual(t.calls.openPage, [], "not the page it sits on");
    assert.equal(t.atlas().takeForcedFullscreen(BOARD), true, "the one-shot is armed for that board");
  } finally { await t.dispose(); }
});

test("saved view chip: the stashed view still applies when the board mounts on its zoomed route, full screen", async () => {
  const t = await setup();
  try {
    await t.click(t.buttons.view);
    globalThis.location.hash = ZOOMED;
    boardNative(t.dom, t.app, BOARD);
    await t.settle();
    assert.equal(t.views.length, 1);
    assert.equal(t.views[0].args.fullscreen, true, "mount() takes the one-shot with Fullscreen on zoom off");
    assert.deepEqual(t.views[0].shows.map((s) => s.kind), ["view"], "the saved view is shown on the new mount");
  } finally { await t.dispose(); }
});

test("saved view chip: a board already open on its zoomed route goes full screen where it is and shows the view", async () => {
  const t = await setup({ hash: ZOOMED, mounted: true });
  try {
    assert.equal(t.views[0].args.fullscreen, false, "Fullscreen on zoom off: inline on its own route");
    await t.click(t.buttons.view);
    assert.deepEqual(t.calls.openBlock, [], "no navigation");
    assert.deepEqual(t.views[0].full, [true]);
    assert.deepEqual(t.views[0].shows.map((s) => s.kind), ["view"]);
  } finally { await t.dispose(); }
});

test("saved view chip: Shift opens the board in the right sidebar, unchanged", async () => {
  const t = await setup();
  try {
    await t.click(t.buttons.view, { shiftKey: true });
    assert.deepEqual(t.calls.sidebar, [[BOARD, "block"]]);
    assert.deepEqual(t.calls.openBlock, []);
    assert.deepEqual(t.calls.openPage, []);
    assert.equal(t.atlas().takeForcedFullscreen(BOARD), false);
  } finally { await t.dispose(); }
});

test("image region on a board: opens the board on its zoomed route with the one-shot, not its page", async () => {
  const t = await setup();
  try {
    await t.click(t.buttons.img);
    assert.deepEqual(t.calls.openBlock, [BOARD]);
    assert.deepEqual(t.calls.openPage, []);
    assert.equal(t.atlas().takeForcedFullscreen(BOARD), true);
  } finally { await t.dispose(); }
});

test("image region on a board that is inline on the page: the inline board is left as it is; the zoomed mount is full screen and shows the region", async () => {
  const t = await setup({ mounted: true });
  try {
    const inline = t.views[0];
    assert.equal(inline.args.fullscreen, false);
    await t.click(t.buttons.img);
    assert.deepEqual(t.calls.openBlock, [BOARD]);
    assert.deepEqual(inline.full, [], "an inline mount is never put in full screen where it stands");
    globalThis.location.hash = ZOOMED;
    t.placed.input.remove();
    boardNative(t.dom, t.app, BOARD);
    await t.settle();
    const zoomed = t.views.at(-1);
    assert.notEqual(zoomed, inline);
    assert.equal(zoomed.args.fullscreen, true);
    assert.deepEqual(zoomed.shows.map((s) => s.kind), ["img"]);
  } finally { await t.dispose(); }
});

test("PDF pin, Boards, a board: opens that board on its zoomed route with the one-shot, not its page", async () => {
  const t = await setup();
  try {
    const chip = t.buttons.pin.parentElement.querySelector(".pxd-pdf-pin");
    assert.ok(chip, "the pin chip is drawn");
    t.dom.dispatch(chip, "click", {});
    await t.settle();
    const boards = [...t.dom.document.querySelectorAll(".pxd-pin-pop__act")].find((b) => b.textContent === "Boards");
    t.dom.dispatch(boards, "click", {});
    t.dom.dispatch(t.dom.document.querySelector(".pxd-pin-pop__board"), "click", {});
    await t.settle();
    assert.deepEqual(t.calls.openBlock, [BOARD]);
    assert.deepEqual(t.calls.openPage, []);
    assert.equal(t.atlas().takeForcedFullscreen(BOARD), true);
  } finally { await t.dispose(); }
});

test("R6: a card on an inline board that opens a board nested in another root board lands on that root's zoomed route (openOnSurface off)", async () => {
  const ROOT = "rootRRR01";
  const NEST = "nestCCC01";
  const ancestors = {
    [NEST]: {
      ":block/uid": NEST,
      ":block/string": "{{[[diagram]]:Nest}}",
      ":block/parents": [
        { ":block/uid": "pageOTHER2", ":block/string": "" },
        { ":block/uid": ROOT, ":block/string": "{{[[diagram]]:Root}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/parents": [{ ":db/id": 1 }] },
      ],
    },
  };
  const strings = { [ROOT]: "{{[[diagram]]:Root}}", [NEST]: "{{[[diagram]]:Nest}}" };
  const t = await setup({ mounted: true, hash: "#/app/Svy/page/pageLAB99", strings, enhanced: [BOARD, ROOT, NEST], ancestors, flags: { openOnSurface: false } });
  try {
    const inline = t.views[0];
    assert.equal(inline.args.fullscreen, false, "the board is inline on its page");
    inline.args.onOpenBoard(NEST);
    await t.settle();
    assert.deepEqual(t.calls.openBlock, [ROOT], "the nested board's own root is zoomed, not the inline board");
    assert.equal(t.atlas().takeForcedFullscreen(ROOT), true);
    assert.deepEqual(inline.full, [], "the inline board is left as it is");
  } finally { await t.dispose(); }
});

test("R3-C2: opening the root board from a nested board shown in place goes back to the root, then aims at it", async () => {
  const ROOT = "rootRRR01";
  const NEST = "nestCCC01";
  const ancestors = {
    [NEST]: {
      ":block/uid": NEST,
      ":block/string": "{{[[diagram]]:Nest}}",
      ":block/parents": [
        { ":block/uid": "pageOTHER2", ":block/string": "" },
        { ":block/uid": ROOT, ":block/string": "{{[[diagram]]:Root}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/parents": [{ ":db/id": 1 }] },
      ],
    },
  };
  const strings = { [ROOT]: "{{[[diagram]]:Root}}", [NEST]: "{{[[diagram]]:Nest}}" };
  const t = await setup({ hash: `#/app/Svy/page/${ROOT}`, strings, enhanced: [BOARD, ROOT, NEST], ancestors });
  try {
    boardNative(t.dom, t.app, ROOT);
    await t.settle();
    const first = t.views.at(-1);
    assert.equal(first.args.session.uid, ROOT);
    first.args.onOpenBoard(NEST);
    await t.settle();
    assert.equal(t.views.at(-1).args.session.uid, NEST, "the nested board is shown in place");
    assert.deepEqual(t.calls.openBlock, []);
    const opened = globalThis.window.PlexusDiagram.open(ROOT, { card: "card1" });
    await t.settle();
    assert.equal(await opened, true);
    const shown = t.views.at(-1);
    assert.equal(shown.args.session.uid, ROOT, "the mount went back to the root board");
    assert.deepEqual(shown.focused, ["card1"], "the card is focused on the root board");
    assert.deepEqual(t.views.filter((v) => v.args.session.uid === NEST).flatMap((v) => v.focused), [], "never on the nested board");
    assert.deepEqual(t.calls.openBlock, [], "no navigation: the zoomed mount is reused");
  } finally { await t.dispose(); }
});

test("R3-C2: a saved view chip for the root board, clicked while a nested board is shown in place, shows the view on the root", async () => {
  const ROOT = "rootRRR01";
  const NEST = "nestCCC01";
  const ancestors = {
    [NEST]: {
      ":block/uid": NEST,
      ":block/string": "{{[[diagram]]:Nest}}",
      ":block/parents": [
        { ":block/uid": "pageOTHER2", ":block/string": "" },
        { ":block/uid": ROOT, ":block/string": "{{[[diagram]]:Root}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/parents": [{ ":db/id": 1 }] },
      ],
    },
  };
  const strings = {
    [ROOT]: "{{[[diagram]]:Root}}",
    [NEST]: "{{[[diagram]]:Nest}}",
    regVIEW01: `{{[[plexus-region]]: k=view d=${ROOT} v=0,0,80,40 ids=card1}}`,
  };
  const t = await setup({ hash: `#/app/Svy/page/${ROOT}`, strings, enhanced: [BOARD, ROOT, NEST], ancestors });
  try {
    boardNative(t.dom, t.app, ROOT);
    await t.settle();
    t.views.at(-1).args.onOpenBoard(NEST);
    await t.settle();
    assert.equal(t.views.at(-1).args.session.uid, NEST);
    await t.click(t.buttons.view);
    await new Promise((resolve) => setTimeout(resolve, 60));
    await t.settle();
    const shown = t.views.at(-1);
    assert.equal(shown.args.session.uid, ROOT, "the mount went back to the root board");
    assert.deepEqual(shown.shows.map((s) => s.kind), ["view"], "the saved view is shown on the root board");
    assert.deepEqual(t.calls.openBlock, []);
  } finally { await t.dispose(); }
});

test("R3-S3: Show on board on a board already zoomed but not full screen puts it in full screen", async () => {
  const t = await setup({ hash: ZOOMED, mounted: true });
  try {
    assert.equal(t.views[0].args.fullscreen, false, "Fullscreen on zoom off: inline on its own route");
    assert.equal(globalThis.window.__plexusDiagram.openConnection(BOARD, "card1"), true);
    await t.settle();
    assert.deepEqual(t.views[0].full, [true], "the zoomed mount is reused, full screen");
    assert.deepEqual(t.calls.openBlock, [], "no navigation");
  } finally { await t.dispose(); }
});
