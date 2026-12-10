// R7 F1: Roam links to a board open on the surface. The pure rules (which link, which event, board from memory, what a
// click does with what is on screen), the setting and the flag, and a link in a card. The feature wiring (window
// capture click, history, pulse, switches): feature.test.js under "R7 F1".
import assert from "node:assert/strict";
import test from "node:test";

import { BOARD_PULL, boardFromMemory, boardFromPull, boardUidFromUrl, LINK_HOVER_MS, linkOf, linkPlan, plainPrimary } from "../src/model/board-link.js";
import { createSettingsPanel, defaultSpeedFlags, parseSpeedFlags, SETTING_IDS, settingsDefaults } from "../src/settings.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { mountBoardView } from "../src/view/board-view.js";
import { resetSharedBgBudget } from "../src/bg-budget.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

const ORIGIN = "https://roamresearch.com";
test("boardUidFromUrl: a block or page route of this graph on this origin names the uid; another graph, a bad uid or no route is null", () => {
  assert.equal(boardUidFromUrl("https://roamresearch.com/#/app/Svy/page/boardBBB1", "Svy", ORIGIN), "boardBBB1");
  assert.equal(boardUidFromUrl("https://roamresearch.com/?server-port=3333#/app/Svy/page/boardBBB1", "Svy", ORIGIN), "boardBBB1");
  assert.equal(boardUidFromUrl("#/app/Svy/page/boardBBB1?x=1", "Svy", ORIGIN), "boardBBB1", "a bare hash is this origin");
  assert.equal(boardUidFromUrl("https://roamresearch.com/#/app/Svy%20Notes/page/boardBBB1", "Svy Notes", ORIGIN), "boardBBB1");
  assert.equal(boardUidFromUrl("https://roamresearch.com/#/app/Other/page/boardBBB1", "Svy", ORIGIN), null);
  assert.equal(boardUidFromUrl("https://roamresearch.com/#/app/Svy", "Svy", ORIGIN), null);
  assert.equal(boardUidFromUrl("https://example.com/page/boardBBB1", "Svy", ORIGIN), null);
  assert.equal(boardUidFromUrl("https://roamresearch.com/#/app/Svy/page/bad%20uid", "Svy", ORIGIN), null);
  assert.equal(boardUidFromUrl("https://roamresearch.com/#/app/Svy/page/boardBBB1", "", ORIGIN), null);
  assert.equal(boardUidFromUrl(null, "Svy", ORIGIN), null);
});

test("boardUidFromUrl (F3): the same route on another site, or with no known origin, is not a board link", () => {
  assert.equal(boardUidFromUrl("https://evil.example/#/app/Svy/page/boardBBB1", "Svy", ORIGIN), null, "another site, same hash");
  assert.equal(boardUidFromUrl("https://evil.example/x#/app/Svy/page/boardBBB1", "Svy", ORIGIN), null);
  assert.equal(boardUidFromUrl("http://roamresearch.com/#/app/Svy/page/boardBBB1", "Svy", ORIGIN), null, "another scheme");
  assert.equal(boardUidFromUrl("https://roamresearch.com.evil.example/#/app/Svy/page/boardBBB1", "Svy", ORIGIN), null);
  assert.equal(boardUidFromUrl("https://example.com/?u=#/app/Svy/page/boardBBB1", "Svy", ORIGIN), null, "the hash shape after a query");
  assert.equal(boardUidFromUrl("https://roamresearch.com/#/app/Copy/page/boardBBB1", "Svy", ORIGIN), null, "a copied graph, same uid");
  assert.equal(boardUidFromUrl("https://roamresearch.com/#/app/Svy/page/boardBBB1", "Svy", ""), null, "origin unknown");
});

test("plainPrimary: only the primary button with no modifier", () => {
  assert.equal(plainPrimary({ button: 0 }), true);
  assert.equal(plainPrimary({}), true);
  for (const extra of [{ shiftKey: true }, { metaKey: true }, { ctrlKey: true }, { altKey: true }, { button: 1 }, { button: 2 }]) {
    assert.equal(plainPrimary({ button: 0, ...extra }), false, JSON.stringify(extra));
  }
  assert.equal(plainPrimary(null), false);
});

// A DOM node's closest() over a chain of { sel -> node } answers.
const node = (answers = {}, attrs = {}) => {
  const el = { closest: (sel) => (sel in answers ? (answers[sel] === "self" ? el : answers[sel]) : null), getAttribute: (n) => attrs[n] ?? null };
  return el;
};
const EXCL = ".pxd-root, .pxd-tokens, textarea, input, [contenteditable=\"true\"]";
const ALIAS = "a.rm-alias--block[data-link-uid]";

test("linkOf picks the form per event target: an alias, a Roam URL; nothing in a board, the map, a field, or elsewhere", () => {
  const alias = node({ [ALIAS]: "self" }, { "data-link-uid": "boardBBB1" });
  assert.deepEqual(linkOf(alias, { graph: "Svy" }), { form: "alias", uid: "boardBBB1", el: alias });
  // A child of the alias (its text span) resolves through closest.
  const inner = node({ [ALIAS]: alias });
  assert.equal(linkOf(inner, { graph: "Svy" }).uid, "boardBBB1");
  // A text node: its parent element.
  assert.equal(linkOf({ parentElement: alias }, { graph: "Svy" }).uid, "boardBBB1");
  const url = node({ "a[href]": "self" }, { href: "https://roamresearch.com/#/app/Svy/page/boardBBB1" });
  assert.deepEqual(linkOf(url, { graph: "Svy", origin: ORIGIN }), { form: "url", uid: "boardBBB1", el: url });
  const elsewhere = node({ "a[href]": "self" }, { href: "https://evil.example/#/app/Svy/page/boardBBB1" });
  assert.equal(linkOf(elsewhere, { graph: "Svy", origin: ORIGIN }), null, "F3: the same route on another site");
  assert.equal(linkOf(node({ "a[href]": "self" }, { href: "https://example.com" }), { graph: "Svy" }), null, "an outside link");
  assert.equal(linkOf(node({ [EXCL]: {}, [ALIAS]: "self" }, { "data-link-uid": "boardBBB1" }), { graph: "Svy" }), null, "inside a board or a field");
  assert.equal(linkOf(node({ [ALIAS]: "self" }, { "data-link-uid": "x y" }), { graph: "Svy" }), null, "a bad uid");
  assert.equal(linkOf(node(), { graph: "Svy" }), null, "a page ref, a bullet, a search row: no alias or URL");
  assert.equal(linkOf(null), null);
});

test("boardFromMemory: the index decides; a cold index or an unknown uid is unknown, a Roam diagram or a restored board is not", () => {
  const index = { get: (uid) => ({ a: { kind: "plexus" }, r: { kind: "roam" }, n: { kind: "plexus", restored: true } })[uid] ?? null };
  assert.equal(boardFromMemory("a", { index }), "board");
  assert.equal(boardFromMemory("r", { index }), "not");
  assert.equal(boardFromMemory("n", { index }), "not");
  assert.equal(boardFromMemory("zz", { index }), "unknown");
  assert.equal(boardFromMemory("a", { index: null }), "unknown");
  assert.equal(boardFromMemory("a", { index: { get() { throw new Error("x"); } } }), "unknown");
  assert.equal(boardFromMemory("", { index }), "unknown");
});

test("boardFromPull (F2): a diagram macro with Plexus props at v2 is a board; a Roam diagram, a plain block, a restored board, nothing is not", () => {
  assert.equal(BOARD_PULL, "[:block/string :block/props]");
  const v2 = { ":plexus": { ":v": 2 }, ":rf-diagram": { ":x": 1 } };
  assert.equal(boardFromPull({ ":block/string": "{{[[diagram]]:Board}}", ":block/props": v2 }), "board");
  assert.equal(boardFromPull({ ":block/string": "{{[[diagram]]}}", ":block/props": null }), "not", "a Roam diagram");
  assert.equal(boardFromPull({ ":block/string": "a plain block", ":block/props": v2 }), "not", "props without the macro");
  assert.equal(boardFromPull({ ":block/string": "{{[[diagram]]}}", ":block/props": { ":plexus": { ":native": true } } }), "not", "restored");
  assert.equal(boardFromPull({ ":block/string": "{{[[diagram]]}}", ":block/props": { ":plexus": { ":v": 1 } } }), "not", "an old schema");
  assert.equal(boardFromPull(null), "not", "missing");
  assert.equal(boardFromPull("x"), "not");
});

test("linkPlan: a board already shown pulses; another board opens; anything not known as a board is Roam's", () => {
  assert.equal(linkPlan({ uid: "a", known: "board" }), "open");
  assert.equal(linkPlan({ uid: "a", known: "unknown" }), null);
  assert.equal(linkPlan({ uid: "a", known: "not" }), null);
  assert.equal(linkPlan({ uid: "a", known: "board", surfaceUid: "a" }), "pulse");
  assert.equal(linkPlan({ uid: "a", known: "board", surfaceUid: "b" }), "open");
  assert.equal(linkPlan({ uid: "a", known: "board", fullscreenUids: ["a"] }), "pulse", "full screen on its route");
  assert.equal(linkPlan({ uid: "a", known: "board", surfaceUid: "b", fullscreenUids: ["a"] }), "open", "under the surface");
  assert.equal(LINK_HOVER_MS, 150);
});

test("the setting 'Board links open in place' is on by default and sits last in the Board group; the flag is on by default", () => {
  assert.equal(settingsDefaults()[SETTING_IDS.boardLinksInPlace], true);
  const panel = createSettingsPanel();
  const row = panel.settings.find((r) => r.id === "board-links-in-place");
  assert.ok(row, "a visible row");
  assert.equal(row.name, "Board links open in place");
  assert.equal(defaultSpeedFlags().linkOnSurface, true);
  assert.equal(parseSpeedFlags('{"linkOnSurface":false}').linkOnSurface, false);
});

// A small board whose card renders a block alias to another board.
function linkBoard(onBoardLink) {
  const stub = createDomStub();
  const restoreDom = stub.install();
  const board = buildBoard({
    ":block/uid": "board0001",
    ":block/string": "{{[[diagram]]:Test}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [{
      ":block/uid": "cardAAAA1", ":block/string": "See [*](((boardBBB1)))", ":block/order": 0,
      ":block/props": { ":plexus": { ":type": "card", ":x": 0, ":y": 0, ":w": 300, ":h": 100 } }, ":block/children": [],
    }],
  });
  const opened = [];
  const handlers = new Map();
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(),
    on(name, fn) { if (!handlers.has(name)) handlers.set(name, new Set()); handlers.get(name).add(fn); return () => handlers.get(name).delete(fn); },
    release() {}, setLinkMode() {},
  };
  const host = {
    graph: "Svy", stats: {},
    renderString(el, string) {
      const doc = el.ownerDocument || globalThis.document;
      if (!String(string).includes("[*]")) { el.textContent = string; return; }
      const alias = doc.createElement("a");
      alias.className = "rm-alias rm-alias--block";
      alias.setAttribute("data-link-uid", "boardBBB1");
      alias.textContent = "*";
      el.append(alias);
    },
    renderBlock() {}, renderPage() {}, unmount() {},
    pagePreview: () => ({ uid: "pg", exists: true, blocks: [] }), pullTree: () => [], blockString: () => "",
    openBlock() {}, openInSidebar() {}, searchPages: () => [], searchBlocks: () => [], related: () => [],
    api: {
      ui: {
        mainWindow: { openPage: (arg) => opened.push(["page", arg]), openBlock: (arg) => opened.push(["block", arg]) },
        rightSidebar: { addWindow: (arg) => opened.push(["side", arg]) },
      },
    },
  };
  stub.localStorage.setItem("plexus-diagram:vp:Svy:board0001", JSON.stringify({ x: 0, y: 0, zoom: 1 }));
  const mountEl = stub.document.createElement("div");
  mountEl.className = "pxd-mount";
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "1.0.0", onBoardLink });
  const settle = async () => { for (let i = 0; i < 4; i += 1) { stub.flushFrames(); await tick(); stub.flushIdle(); } stub.flushTimers?.(); stub.flushFrames(); };
  const done = () => { try { view.dispose(); } catch { /* gone */ } resetSharedBgBudget(); restoreDom(); };
  return { stub, view, opened, settle, done };
}

test("a plain click on a board alias in a card goes to onBoardLink; Shift, Cmd, Ctrl, Alt and a refusal keep Roam's route", async () => {
  const calls = [];
  let answer = true;
  const f = linkBoard((uid, el) => { calls.push([uid, Boolean(el)]); return answer; });
  try {
    await f.settle();
    const alias = f.view.root.querySelector("[data-uid=cardAAAA1] .rm-alias--block");
    assert.ok(alias, "the card renders the alias");
    const click = async (extra = {}) => {
      await tick(600); // past the 500 ms repeat guard
      f.stub.dispatch(alias, "click", { button: 0, clientX: 20, clientY: 20, ...extra });
    };
    await click();
    assert.deepEqual(calls, [["boardBBB1", true]]);
    assert.deepEqual(f.opened, [], "taken: no Roam route");
    await click({ shiftKey: true });
    assert.deepEqual(f.opened.pop(), ["side", { window: { type: "block", "block-uid": "boardBBB1" } }]);
    for (const extra of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }]) {
      await click(extra);
      assert.deepEqual(f.opened.pop(), ["block", { block: { uid: "boardBBB1" } }], JSON.stringify(extra));
    }
    assert.equal(calls.length, 1, "modifier clicks never ask");
    answer = false;
    await click();
    assert.equal(calls.length, 2);
    assert.deepEqual(f.opened.pop(), ["block", { block: { uid: "boardBBB1" } }], "refused: Roam's route as before");
  } finally {
    f.done();
  }
});
