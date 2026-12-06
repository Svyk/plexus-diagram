// Rail hover and edit exit (2026-12-05, live recording on the 1,570-card stress board): a sweep kept the hit shield
// over the right-hand rail, a press on a rail button while the shield was up lost its click, gliding down the rail
// waited the full tooltip delay at every button, and a click that ended an edit on a [[link]] left the board.
import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createTooltip } from "../src/view/tooltip.js";
import { resetSharedBgBudget } from "../src/bg-budget.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { mountBig } from "./fixtures/big-mount.js";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const RAIL = { left: 1352, top: 8, width: 40, height: 400, right: 1392, bottom: 408, x: 1352, y: 8 };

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

function bigWithRail() {
  const m = mountBig({ x: 0, y: 0, zoom: 1 }, { flags: { gestureJobs: true } });
  m.mountEl.className = "pxd-mount";
  for (let i = 0; i < 40; i += 1) m.stub.flushFrames();
  const rail = m.view.root.querySelector(".pxd-rail");
  assert.ok(rail, "the board has a rail");
  rail._rect = RAIL;
  let railReads = 0;
  const orig = rail.getBoundingClientRect;
  rail.getBoundingClientRect = () => { railReads += 1; return orig(); };
  const shield = () => m.stub.document.querySelector(".pxd-hit-shield");
  const move = (x, y, target = m.view.root) => m.stub.dispatch(target, "pointermove", { clientX: x, clientY: y, buttons: 0 });
  return { m, rail, shield, move, railReads: () => railReads };
}

test("a sweep onto the rail's approach halo drops the shield at once; the canvas still raises it", () => {
  const f = bigWithRail();
  try {
    const cards = cardsUnderCamera(f.m);
    assert.ok(cards.length >= 2, `cards in the stub: ${cards.length}`);
    f.move(cards[0].cx, cards[0].cy);
    assert.equal(Boolean(f.shield()), true, "a sweep over cards raises the shield");
    assert.equal(f.m.view.root.querySelectorAll("[data-pxd-hover]").length, 1);
    const readsAfterFirst = f.railReads();
    assert.equal(readsAfterFirst, 1, "the rail is read once for the sweep");
    // 10 px left of the rail: inside its 14 px halo.
    f.move(RAIL.left - 10, 120);
    assert.equal(Boolean(f.shield()), false, "the halo drops the shield");
    assert.equal(f.m.view.root.querySelectorAll("[data-pxd-hover]").length, 0, "no card keeps the hover");
    // Right of the rail, up to the board's edge, also counts.
    f.move(1398, 300);
    assert.equal(Boolean(f.shield()), false);
    f.move(RAIL.left + 10, 50);
    f.move(RAIL.left + 20, 300);
    assert.equal(f.railReads(), readsAfterFirst, "repeated moves force no layout");
    f.move(cards[1].cx, cards[1].cy);
    assert.equal(Boolean(f.shield()), true, "back over the canvas the shield goes up again");
    const hovered = [...f.m.view.root.querySelectorAll("[data-pxd-hover]")];
    assert.equal(hovered.length, 1);
    assert.equal(hovered[0].getAttribute("data-uid"), cards[1].uid);
  } finally {
    f.m.done();
  }
});

test("a move that lands on the raised shield over the rail drops it (the shield's own sweep returns false)", () => {
  const f = bigWithRail();
  try {
    const cards = cardsUnderCamera(f.m);
    f.move(cards[0].cx, cards[0].cy);
    const el = f.shield();
    assert.ok(el);
    f.move(cards[1].cx, cards[1].cy, el);
    assert.equal(Boolean(f.shield()), true, "a move over cards on the shield keeps it");
    f.move(RAIL.left + 8, 40, el);
    assert.equal(Boolean(f.shield()), false, "a move over the rail on the shield drops it");
    // A move whose target is chrome itself never leaves a shield up either.
    f.move(cards[0].cx, cards[0].cy);
    assert.equal(Boolean(f.shield()), true);
    f.move(RAIL.left + 8, 40, f.rail);
    assert.equal(Boolean(f.shield()), false);
  } finally {
    f.m.done();
  }
});

test("a rail button pressed through the shield gets its click exactly once", async () => {
  const f = bigWithRail();
  try {
    const cards = cardsUnderCamera(f.m);
    f.move(cards[0].cx, cards[0].cy);
    const el = f.shield();
    assert.ok(el);
    const btn = f.rail.querySelector("button");
    assert.ok(btn, "the rail has a button");
    let clicks = 0;
    btn.addEventListener("click", () => { clicks += 1; });
    f.m.stub.document.elementFromPoint = () => btn;
    f.m.stub.dispatch(el, "pointerdown", { button: 0, buttons: 1, clientX: RAIL.left + 20, clientY: 30, pointerId: 7 });
    assert.equal(Boolean(f.shield()), false, "the press drops the shield");
    assert.equal(clicks, 0, "nothing clicks before the release");
    f.m.stub.dispatch(f.m.stub.document, "pointerup", { button: 0, clientX: RAIL.left + 20, clientY: 31, pointerId: 7 });
    await tick(5);
    f.m.stub.flushTimers();
    assert.equal(clicks, 1, "the release clicks the button");
    f.m.stub.dispatch(f.m.stub.document, "pointerup", { button: 0, clientX: RAIL.left + 20, clientY: 31, pointerId: 7 });
    await tick(5);
    f.m.stub.flushTimers();
    assert.equal(clicks, 1, "a later release does not click again");
  } finally {
    f.m.done();
  }
});

function railTips() {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const root = doc.createElement("div");
  root.className = "pxd-root";
  doc.body.append(root);
  const rail = doc.createElement("div");
  rail.className = "pxd-rail pxd-chrome";
  root.append(rail);
  const mk = (tip, label) => {
    const b = doc.createElement("button");
    b.className = "pxd-rail__btn";
    b.setAttribute("data-tip", tip);
    b.setAttribute("aria-label", label);
    b.matches = () => true;
    rail.append(b);
    return b;
  };
  const plus = mk("toolbar.fit", "Fit");
  const minus = mk("tool.card", "Card");
  const queue = [];
  const timers = { later(fn, ms) { const t = { fn, ms }; queue.push(t); return () => { const i = queue.indexOf(t); if (i >= 0) queue.splice(i, 1); }; } };
  const tooltip = createTooltip({ doc, root, timers, setting: () => undefined });
  const fire = (target, type, init = {}) => target.dispatchEvent({ type, ...init, target });
  return { stub, restore, doc, root, rail, plus, minus, queue, tooltip, fire };
}

test("gliding down the rail across the gap between buttons shows the next tooltip at once", (t) => {
  const f = railTips();
  t.after(f.restore);
  const realNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  t.after(() => { Date.now = realNow; });
  f.fire(f.plus, "pointerover");
  assert.equal(f.queue.length, 1);
  assert.equal(f.queue[0].ms, 350, "a fresh hover waits the full delay");
  f.queue.shift().fn();
  assert.equal(f.tooltip.target() === f.plus, true);
  // Out of + into the 2 px gap (the rail), then onto -.
  f.fire(f.plus, "pointerout", { relatedTarget: f.rail });
  assert.equal(f.tooltip.isVisible(), false);
  now += 40;
  f.fire(f.minus, "pointerover");
  assert.equal(f.queue.length, 0, "no wait inside the warm window");
  assert.equal(f.tooltip.target() === f.minus, true);
  // Out of the rail and back after the window: the full delay again.
  f.fire(f.minus, "pointerout", { relatedTarget: f.root });
  now += 400;
  f.fire(f.plus, "pointerover");
  assert.equal(f.queue.length, 1);
  assert.equal(f.queue[0].ms, 350);
  f.queue.shift().fn();
  assert.equal(f.tooltip.target() === f.plus, true);
});

test("a press or Escape on a showing tooltip ends the warm window: the next hover waits the full delay", (t) => {
  const f = railTips();
  t.after(f.restore);
  const realNow = Date.now;
  let now = 2_000_000;
  Date.now = () => now;
  t.after(() => { Date.now = realNow; });
  const showPlus = () => {
    f.fire(f.plus, "pointerover");
    while (f.queue.length) f.queue.shift().fn();
    assert.equal(f.tooltip.target() === f.plus, true);
  };
  const nextWaits = (why) => {
    f.fire(f.plus, "pointerout", { relatedTarget: f.rail });
    now += 20;
    f.fire(f.minus, "pointerover");
    assert.equal(f.queue.length, 1, why);
    assert.equal(f.queue[0].ms, 350, why);
    f.queue.length = 0;
    f.fire(f.minus, "pointerout", { relatedTarget: f.root });
    now += 1000;
  };
  showPlus();
  f.fire(f.plus, "pointerdown");
  nextWaits("after a press");
  showPlus();
  f.fire(f.doc, "keydown", { key: "Escape" });
  nextWaits("after Escape");
  showPlus();
  f.fire(f.root, "wheel");
  nextWaits("after a wheel");
  // Control: without any of those the glide is instant.
  showPlus();
  f.fire(f.plus, "pointerout", { relatedTarget: f.rail });
  now += 20;
  f.fire(f.minus, "pointerover");
  assert.equal(f.queue.length, 0);
  assert.equal(f.tooltip.target() === f.minus, true);
});

function smallBoard() {
  const stub = createDomStub();
  const restoreDom = stub.install();
  const realNow = globalThis.performance.now;
  const clock = { t: 1_000_000 };
  globalThis.performance.now = () => clock.t;
  resetSharedBgBudget();
  const item = (uid, string, plexus, order, children = []) => ({
    ":block/uid": uid, ":block/string": string, ":block/order": order,
    ":block/props": { ":plexus": plexus }, ":block/children": children,
  });
  const board = buildBoard({
    ":block/uid": "board0001",
    ":block/string": "{{[[diagram]]:Test}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      item("cardAAAA1", "Alpha\nbody line", { ":x": 0, ":y": 0, ":w": 200, ":h": 100 }, 0, [
        { ":block/uid": "kidAAAA01", ":block/string": "child one", ":block/order": 0 },
      ]),
      item("cardBBBB2", "Beta card\nSee [[Beta]]", { ":x": 300, ":y": 0, ":w": 200, ":h": 100 }, 1),
    ],
  });
  const opened = [];
  const renders = [];
  const mutations = [];
  const rec = (name) => (...args) => { mutations.push([name, ...args]); return Promise.resolve(`${name}-uid`); };
  const handlers = new Map();
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), mutations,
    on(name, fn) { if (!handlers.has(name)) handlers.set(name, new Set()); handlers.get(name).add(fn); return () => handlers.get(name).delete(fn); },
    release() {}, setLinkMode() {},
    commitMove: rec("commitMove"), commitRects: rec("commitRects"), setString: rec("setString"), growToFit: rec("growToFit"),
    undo: rec("undo"), redo: rec("redo"),
  };
  const host = {
    graph: "Svy", stats: {},
    renderString(el, string) {
      const doc = el.ownerDocument || globalThis.document;
      renders.push(string);
      if (!String(string).includes("[[Beta]]")) { el.textContent = string; return; }
      const link = doc.createElement("span");
      link.className = "rm-page-ref";
      link.setAttribute("data-link-uid", "pageBeta1");
      link.textContent = "Beta";
      el.append(link);
    },
    renderBlock(el) { const input = (el.ownerDocument || globalThis.document).createElement("textarea"); input.className = "rm-block__input"; el.append(input); },
    renderPage() {}, unmount() {},
    pagePreview: () => ({ uid: "pg", exists: true, blocks: [] }), pullTree: () => [], blockString: () => null,
    pageUid: () => "pgBeta001", openBlock() {}, openInSidebar() {}, searchPages: () => [], searchBlocks: () => [], related: () => [],
    cardStringForUid: (uid) => `((${uid}))`,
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
  const settle = async (ms = 0) => {
    for (let i = 0; i < 4; i += 1) { stub.flushFrames(); await tick(); stub.flushIdle(); }
    if (ms) await tick(ms);
    stub.flushTimers?.();
    stub.flushFrames();
  };
  const done = () => {
    try { view.dispose(); } catch { /* gone */ }
    globalThis.performance.now = realNow;
    resetSharedBgBudget();
    restoreDom();
  };
  return { stub, view, opened, renders, settle, done };
}

test("a click on card B's [[link]] while editing card A ends the edit and stays on the board", async () => {
  const f = smallBoard();
  try {
    await f.settle();
    const alpha = f.view.root.querySelector("[data-uid=cardAAAA1]");
    f.stub.dispatch(alpha, "dblclick", { clientX: 50, clientY: 50 });
    await f.settle(300);
    assert.ok(alpha.classList.contains("pxd-item--editing"), "card A is being edited");
    const linkOf = () => f.view.root.querySelector("[data-uid=cardBBBB2] [data-link-uid]");
    const link = linkOf();
    assert.ok(link, `card B renders its [[link]]: ${JSON.stringify(f.renders)}`);
    assert.ok(f.view.root.contains(link) && Boolean(link.closest(".pxd-item")), "the link is live in card B");
    const at = { button: 0, clientX: 340, clientY: 40, pointerId: 3 };
    f.stub.dispatch(link, "pointerdown", { ...at, buttons: 1 });
    f.stub.dispatch(link, "mousedown", at);
    // The press may re-render card B: the release and its click land on the link now under the pointer, and the
    // board reads the release from its document-level pointerup listener.
    const under = linkOf();
    assert.ok(under && f.view.root.contains(under));
    f.stub.dispatch(under, "pointerup", at);
    f.stub.dispatch(under, "mouseup", at);
    f.stub.dispatch(under, "click", at);
    await f.settle(30);
    assert.deepEqual(f.opened, [], "the edit-exit click opens nothing");
    assert.equal(alpha.classList.contains("pxd-item--editing"), false, "the edit ended");
    // Not editing now: the same link opens its page as before.
    await tick(20);
    const again = { button: 0, clientX: 340, clientY: 40, pointerId: 4 };
    const link2 = linkOf();
    assert.ok(link2 && f.view.root.contains(link2), "card B still shows the link");
    f.stub.dispatch(link2, "pointerdown", { ...again, buttons: 1 });
    const under2 = linkOf();
    f.stub.dispatch(under2, "pointerup", again);
    f.stub.dispatch(under2, "click", again);
    assert.deepEqual(f.opened, [["page", { page: { uid: "pageBeta1" } }]]);
  } finally {
    f.done();
  }
});
