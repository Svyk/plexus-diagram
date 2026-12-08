import assert from "node:assert/strict";
import test from "node:test";

import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

function mountFixture({ dark = false, stepSettle = true } = {}) {
  resetSessions();
  const stub = createDomStub({ width: 1440, height: 800 });
  if (dark) stub.document.documentElement.classList.add("bp3-dark");
  const restoreDom = stub.install();
  const fake = createFakeRoam();
  const graph = "g-l5-b";
  const host = { ...createHost({ api: fake.api, storage: globalThis.localStorage, graph }), graph };
  fake.seedBoard({
    uid: "boardL5B1",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "cardL5B01", string: "Alpha card", props: { plexus: { x: 400, y: 260, w: 220, h: 100 } } },
      { uid: "imgL5B002", string: "![pic](https://example.com/a.png)", props: { plexus: { x: 760, y: 260, w: 240, h: 160 } } },
    ],
  });
  const session = acquireSession("boardL5B1", { host, linkDelay: 0 });
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const settings = {
    "controls-position": "rail",
    "wheel": "pan",
    "speed-flags": { stepSettle },
  };
  const view = mountBoardView({
    doc: stub.document,
    mountEl,
    session,
    host,
    fullscreen: true,
    version: "3.55.0",
    settings: { get: (k) => settings[k] },
  });
  view.root._rect = { left: 0, top: 0, width: 1440, height: 800, right: 1440, bottom: 800, x: 0, y: 0 };

  const settleAll = (tickClock) => {
    for (let i = 0; i < 6; i += 1) {
      stub.flushFrames();
      if (typeof tickClock === "function") tickClock(200);
      stub.flushTimers();
      stub.flushIdle();
      stub.flushFrames();
    }
  };
  settleAll();

  const cleanup = () => {
    view.dispose();
    resetSessions();
    restoreDom();
  };
  return { stub, view, root: view.root, settleAll, cleanup };
}

test("L5-B1: hover -> select card -> wheel-pan keeps/restores context toolbar at new camera (light & dark, fake clock)", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const tickClock = (ms) => t.mock.timers.tick(ms);
  for (const dark of [false, true]) {
    for (const stepSettle of [true, false]) {
      const f = mountFixture({ dark, stepSettle });
      try {
        const card = f.root.querySelector('[data-uid="cardL5B01"]');
        const ctx = f.root.querySelector(".pxd-ctx");
        assert.ok(card && ctx, "card and context toolbar mounted");
        assert.equal(f.root.classList.contains("pxd-root--dark"), dark, `theme dark=${dark}`);

        // 1. Hover over the card (sets hoverUid and opens hover toolbar)
        f.stub.dispatch(card, "pointermove", { clientX: 460, clientY: 300, pointerId: 1 });
        f.stub.flushFrames();
        assert.equal(ctx.style.display, "", "hover shows context toolbar");

        // 2. Click the card to select it (without moving pointer off)
        f.stub.dispatch(card, "pointerdown", { button: 0, clientX: 460, clientY: 300, pointerId: 1 });
        f.stub.flushFrames();
        f.stub.dispatch(card, "pointerup", { button: 0, clientX: 460, clientY: 300, pointerId: 1 });
        f.settleAll(tickClock);
        assert.deepEqual(f.view.controller.getSelection().items, ["cardL5B01"], "card selected");
        assert.equal(ctx.style.display, "", "toolbar shown for selected card");
        const leftBefore = parseFloat(ctx.style.left);
        const topBefore = parseFloat(ctx.style.top);

        // 3. Wheel-pan the canvas and advance fake clock past RESUME_MS (120 ms)
        f.stub.dispatch(f.root, "wheel", { deltaX: 140, deltaY: 90, clientX: 460, clientY: 300 });
        f.stub.flushFrames();
        tickClock(200);
        f.stub.flushTimers();
        f.stub.flushFrames();
        f.stub.flushIdle();
        f.stub.flushFrames();

        assert.equal(ctx.style.display, "", `context toolbar visible after wheel-pan settle (dark=${dark}, stepSettle=${stepSettle})`);
        const leftAfter = parseFloat(ctx.style.left);
        const topAfter = parseFloat(ctx.style.top);
        assert.notEqual(leftAfter, leftBefore, "toolbar horizontal position updated for panned camera");
        assert.notEqual(topAfter, topBefore, "toolbar vertical position updated for panned camera");
      } finally {
        f.cleanup();
      }
    }
  }
});

test("L5-B2: if toolbar was hidden before/during wheel pan, wheel settle, rail zoom, and clicking already-selected card each restore it (fake clock)", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const tickClock = (ms) => t.mock.timers.tick(ms);
  const f = mountFixture({ stepSettle: true });
  t.after(f.cleanup);

  const card = f.root.querySelector('[data-uid="cardL5B01"]');
  const imgCard = f.root.querySelector('[data-uid="imgL5B002"]');
  const ctx = f.root.querySelector(".pxd-ctx");
  assert.ok(card && imgCard && ctx);

  // Select card -> toolbar opens
  f.view.controller.select(["cardL5B01"]);
  f.settleAll(tickClock);
  assert.equal(ctx.style.display, "", "toolbar starts visible");
  const startLeft = parseFloat(ctx.style.left);

  // Case 1: Toolbar hidden (simulating gesture/pan hide), then wheel-pan settles -> toolbar returns at new camera
  ctx.style.display = "none";
  f.stub.dispatch(f.root, "wheel", { deltaX: 120, deltaY: 0, clientX: 500, clientY: 300 });
  f.stub.flushFrames();
  // Fire settle timer via fake clock (RESUME_MS = 120 ms)
  tickClock(200);
  f.stub.flushTimers();
  f.stub.flushFrames();
  f.stub.flushIdle();
  f.stub.flushFrames();
  assert.equal(ctx.style.display, "", "wheel-pan settle restores hidden context toolbar");
  assert.ok(parseFloat(ctx.style.left) < startLeft, "restored toolbar moved left with positive deltaX pan");

  // Case 2: Toolbar hidden, then rail zoom button clicked -> toolbar returns placed for new zoom
  const leftBeforeZoom = parseFloat(ctx.style.left);
  ctx.style.display = "none";
  const zoomInBtn = f.root.querySelector(".pxd-rail__zoom-in");
  assert.ok(zoomInBtn, "rail zoom-in button exists");
  f.stub.dispatch(zoomInBtn, "click");
  f.settleAll(tickClock);
  assert.equal(ctx.style.display, "", "rail zoom restores hidden context toolbar");
  assert.notEqual(parseFloat(ctx.style.left), leftBeforeZoom, "toolbar placed for zoomed camera");

  // Case 3: Toolbar hidden, then clicking already-selected lone image card restores it
  const img = f.stub.document.createElement("img");
  img.src = "https://example.com/a.png";
  const body = imgCard.querySelector(".pxd-item__body") || imgCard;
  body.append(img);
  f.view.controller.select(["imgL5B002"]);
  f.settleAll(tickClock);
  assert.equal(ctx.style.display, "", "toolbar shown on image card");
  ctx.style.display = "none";
  f.stub.dispatch(img, "click", { button: 0, clientX: 800, clientY: 300 });
  f.settleAll(tickClock);
  assert.equal(ctx.style.display, "", "clicking already-selected lone image card restores hidden context toolbar");

  // Case 4: Toolbar hidden, then clicking already-selected normal card restores it
  f.view.controller.select(["cardL5B01"]);
  f.settleAll(tickClock);
  ctx.style.display = "none";
  f.stub.dispatch(card, "pointerdown", { button: 0, clientX: 460, clientY: 300, pointerId: 2 });
  f.stub.flushFrames();
  f.stub.dispatch(card, "pointerup", { button: 0, clientX: 460, clientY: 300, pointerId: 2 });
  f.settleAll(tickClock);
  assert.equal(ctx.style.display, "", "clicking already-selected normal card restores hidden context toolbar");
});
