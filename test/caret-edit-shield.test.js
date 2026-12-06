// Caret vs shield (2026-12-06, live on an inline 400+ card board): while a card was edited, every pointer move raised
// the hit shield over the board, right on top of the textarea. Roam Caret probes elementFromPoint, met the shield,
// hid its caret and fell back to the native one until the pointer rested. Block aliases opened as pages.
import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { mountBoardView } from "../src/view/board-view.js";
import { resetSharedBgBudget } from "../src/bg-budget.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { mountBig } from "./fixtures/big-mount.js";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function cardsUnderCamera(m) {
  const v = m.view.viewport();
  const out = [];
  for (const el of m.view.root.querySelectorAll(".pxd-item--card")) {
    const uid = el.getAttribute("data-uid");
    const r = m.session.rects.get(uid);
    if (!r) continue;
    const cx = v.x + (r.x + r.w / 2) * v.zoom;
    const cy = v.y + (r.y + r.h / 2) * v.zoom;
    if (cx >= 0 && cy >= 0 && cx <= 1200 && cy <= 900) out.push({ el, uid, cx, cy });
  }
  return out;
}

function big() {
  const m = mountBig({ x: 0, y: 0, zoom: 1 }, { flags: { gestureJobs: true } });
  m.mountEl.className = "pxd-mount";
  for (let i = 0; i < 40; i += 1) m.stub.flushFrames();
  assert.ok(m.board.items.size >= 400, `a big board: ${m.board.items.size} items`);
  const shield = () => m.stub.document.querySelector(".pxd-hit-shield");
  const move = (x, y, target = m.view.root) => m.stub.dispatch(target, "pointermove", { clientX: x, clientY: y, buttons: 0 });
  const settle = async (ms = 0) => {
    for (let i = 0; i < 4; i += 1) { m.stub.flushFrames(); await tick(); m.stub.flushIdle(); }
    if (ms) await tick(ms);
    m.stub.flushTimers();
    m.stub.flushFrames();
  };
  const edit = async (card) => {
    m.stub.dispatch(card.el, "dblclick", { clientX: card.cx, clientY: card.cy });
    await settle(300);
    const el = m.view.root.querySelector(`[data-uid="${card.uid}"]`);
    assert.ok(el?.classList.contains("pxd-item--editing"), "the card is being edited");
    return el;
  };
  return { m, shield, move, settle, edit };
}

test("pointer moves across a big board while a card is edited never raise the shield", async () => {
  const f = big();
  try {
    const cards = cardsUnderCamera(f.m);
    assert.ok(cards.length >= 3, `cards in the stub: ${cards.length}`);
    f.move(cards[1].cx, cards[1].cy);
    assert.equal(Boolean(f.shield()), true, "before the edit a sweep raises the shield");
    await f.settle(120);
    assert.equal(Boolean(f.shield()), false, "the rest drops it");
    await f.edit(cards[0]);
    for (const c of cards.slice(1, 4)) {
      f.move(c.cx, c.cy);
      assert.equal(Boolean(f.shield()), false, "no shield while editing");
    }
    f.move(cards[0].cx, cards[0].cy);
    assert.equal(Boolean(f.shield()), false, "not over the edited card either");
    assert.equal(f.m.view.root.querySelectorAll("[data-pxd-hover]").length, 0, "no hover on other cards while editing");
  } finally {
    f.m.done();
  }
});

test("entering an edit drops a shield a sweep left up", async () => {
  const f = big();
  try {
    const cards = cardsUnderCamera(f.m);
    f.move(cards[0].cx, cards[0].cy);
    const el = f.shield();
    assert.ok(el, "the sweep raised the shield");
    // The double click reaches the card under the shield (its pointerdowns are forwarded); the edit starts at once.
    f.m.stub.dispatch(cards[0].el, "dblclick", { clientX: cards[0].cx, clientY: cards[0].cy });
    assert.equal(Boolean(f.shield()), false, "the edit took the shield down");
    await f.settle(300);
    assert.ok(f.m.view.root.querySelector(`[data-uid="${cards[0].uid}"]`)?.classList.contains("pxd-item--editing"));
    // A move landing on the old shield element (a stale target) cannot put it back.
    f.move(cards[1].cx, cards[1].cy, el);
    assert.equal(Boolean(f.shield()), false);
  } finally {
    f.m.done();
  }
});

test("a wheel pan while a card is edited does not raise the shield", async () => {
  const f = big();
  try {
    const cards = cardsUnderCamera(f.m);
    await f.edit(cards[0]);
    const before = f.m.view.viewport();
    for (let i = 0; i < 3; i += 1) {
      f.m.stub.dispatch(f.m.view.root, "wheel", { deltaX: 0, deltaY: 40, deltaMode: 0, clientX: cards[1].cx, clientY: cards[1].cy });
      f.m.stub.flushFrames();
      assert.equal(Boolean(f.shield()), false, "no shield during the wheel burst");
    }
    const after = f.m.view.viewport();
    assert.notDeepEqual([after.x, after.y], [before.x, before.y], "the wheel still pans");
  } finally {
    f.m.done();
  }
});

test("a focused text field inside the board keeps the shield down on pointer moves", async () => {
  const f = big();
  try {
    const cards = cardsUnderCamera(f.m);
    const doc = f.m.stub.document;
    for (const make of [
      () => { const t = doc.createElement("textarea"); return t; },
      () => { const i = doc.createElement("input"); i.className = "pxd-section__title--editing"; return i; },
    ]) {
      const field = make();
      f.m.view.root.append(field);
      field.focus();
      assert.equal(doc.activeElement, field);
      f.move(cards[0].cx, cards[0].cy);
      assert.equal(Boolean(f.shield()), false, `no shield while a ${field.tagName} has focus`);
      field.blur();
      field.remove();
      f.move(cards[1].cx, cards[1].cy);
      assert.equal(Boolean(f.shield()), true, "with focus gone the sweep raises it again");
      await f.settle(120);
    }
    // A focused field outside the board (Roam's own block editor) does not stop the shield.
    const outside = doc.createElement("textarea");
    doc.body.append(outside);
    outside.focus();
    f.move(cards[2].cx, cards[2].cy);
    assert.equal(Boolean(f.shield()), true);
  } finally {
    f.m.done();
  }
});

// A small board whose card B renders a block alias and a ((block)) ref.
function aliasBoard() {
  const stub = createDomStub();
  const restoreDom = stub.install();
  const item = (uid, string, plexus, order) => ({
    ":block/uid": uid, ":block/string": string, ":block/order": order,
    ":block/props": { ":plexus": { ":type": "card", ...plexus } }, ":block/children": [],
  });
  const board = buildBoard({
    ":block/uid": "board0001",
    ":block/string": "{{[[diagram]]:Test}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      item("cardAAAA1", "See [*](((blockXY01))) and [[Beta]] and ((blockRF02))", { ":x": 0, ":y": 0, ":w": 300, ":h": 100 }, 0),
    ],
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
      alias.setAttribute("data-link-uid", "blockXY01");
      alias.textContent = "*";
      const page = doc.createElement("span");
      page.className = "rm-page-ref";
      page.setAttribute("data-link-uid", "pageBeta1");
      page.textContent = "Beta";
      const ref = doc.createElement("span");
      ref.className = "rm-block-ref";
      ref.setAttribute("data-uid", "blockRF02");
      ref.textContent = "ref";
      el.append(alias, page, ref);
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
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "1.0.0" });
  const settle = async () => { for (let i = 0; i < 4; i += 1) { stub.flushFrames(); await tick(); stub.flushIdle(); } stub.flushTimers?.(); stub.flushFrames(); };
  const done = () => { try { view.dispose(); } catch { /* gone */ } resetSharedBgBudget(); restoreDom(); };
  return { stub, view, opened, settle, done };
}

test("a block alias on a resting card opens the block (Shift: a block window in the sidebar), not a page", async () => {
  const f = aliasBoard();
  try {
    await f.settle();
    const q = (sel) => f.view.root.querySelector(`[data-uid=cardAAAA1] ${sel}`);
    const alias = q(".rm-alias--block");
    assert.ok(alias, "the card renders the alias");
    const click = async (el, extra = {}) => {
      await tick(600); // past the 500 ms repeat guard
      f.stub.dispatch(el, "click", { button: 0, clientX: 20, clientY: 20, ...extra });
    };
    await click(alias);
    assert.deepEqual(f.opened.pop(), ["block", { block: { uid: "blockXY01" } }]);
    await click(alias, { shiftKey: true });
    assert.deepEqual(f.opened.pop(), ["side", { window: { type: "block", "block-uid": "blockXY01" } }]);
    // Page refs and ((block)) refs are unchanged.
    await click(q(".rm-page-ref"));
    assert.deepEqual(f.opened.pop(), ["page", { page: { uid: "pageBeta1" } }]);
    await click(q(".rm-page-ref"), { shiftKey: true });
    assert.deepEqual(f.opened.pop(), ["side", { window: { type: "outline", "block-uid": "pageBeta1" } }]);
    await click(q(".rm-block-ref"));
    assert.deepEqual(f.opened.pop(), ["block", { block: { uid: "blockRF02" } }]);
    assert.deepEqual(f.opened, []);
  } finally {
    f.done();
  }
});
