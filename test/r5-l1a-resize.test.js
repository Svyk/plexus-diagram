// L1A-6 & L1A-7: E4 image corner-drag aspect lock (pointer-box fit) and table release height-fit (1 undo step, pinned height respected).
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { resizeImageRect } from "../src/model/image-aspect.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { resetSharedBgBudget } from "../src/bg-budget.js";

afterEach(() => {
  resetSessions();
  resetSharedBgBudget();
});

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function mountBoard(children, hostOverrides = {}) {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  const fake = createFakeRoam();
  fake.seedBoard({
    uid: "bL1Ar001",
    props: { "rf-diagram": { keep: 1 }, plexus: { v: 2 } },
    children,
  });
  fake.trackUndo = true;
  const baseHost = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const host = {
    ...baseHost,
    renderString(node, string) { node.textContent = string; },
    renderBlock(node, uid) { node.dataset.rendered = uid; },
    unmount() {},
    ...hostOverrides,
  };
  const session = acquireSession("bL1Ar001", { host, linkDelay: 0 });
  stub.localStorage.setItem("plexus-diagram:vp:g:bL1Ar001", JSON.stringify({ x: 0, y: 0, zoom: 1 }));
  const mountEl = stub.document.createElement("div");
  mountEl.className = "pxd-mount";
  stub.document.body.append(mountEl);
  const view = mountBoardView({
    host,
    session,
    mountEl,
    settings: { get: () => undefined },
    version: "3.54.1",
  });
  const flush = async () => {
    stub.flushFrames();
    await tick();
    stub.flushIdle();
    stub.flushFrames();
  };
  return { stub, fake, host, session, view, flush, restore };
}

test("L1A-6: resizeImageRect corner drag projects onto aspect line through start corner (no jump when card ratio differs from image ratio)", () => {
  // Exact live fixture: 320x240 card holding a 960x594 (ratio 1.616) image, dragged (+80, +80).
  const ratio = 960 / 594;
  const r0 = { x: 0, y: 0, w: 320, h: 240 };
  const sized = resizeImageRect(r0, "corner", 80, 80, { ratio, chromeX: 2, chromeY: 2 }, { minW: 120, minH: 80 });
  const t = (80 * ratio + 80) / (ratio * ratio + 1);
  assert.equal(sized.w, Math.round(r0.w + t * ratio));
  assert.equal(sized.h, Math.round(r0.h + t));
  const dist = Math.hypot(sized.w - (r0.w + 80), sized.h - (r0.h + 80));
  assert.ok(dist <= 27, `grip stays at closest point on aspect line (${dist.toFixed(1)} px)`);

  // Portrait image (1:2) inside a 240x320 card dragged (+80, +80): projection onto (0.5, 1) from (240, 320).
  const tall = resizeImageRect({ x: 0, y: 0, w: 240, h: 320 }, "corner", 80, 80, { ratio: 0.5, chromeX: 2, chromeY: 2 }, { minW: 120, minH: 80 });
  const tTall = (80 * 0.5 + 80) / (0.25 + 1);
  assert.equal(tall.w, Math.round(240 + tTall * 0.5));
  assert.equal(tall.h, Math.round(320 + tTall));

  // Diagonal drag matching 2:1 ratio lands right on the pointer.
  const exact = resizeImageRect({ x: 0, y: 0, w: 302, h: 152 }, "corner", 200, 100, { ratio: 2, chromeX: 2, chromeY: 2 }, { minW: 120, minH: 80 });
  assert.equal(exact.w, 502);
  assert.equal(exact.h, 252);

  // Right and bottom single-axis grips remain driven by their own axis.
  const byRight = resizeImageRect(r0, "right", 80, 0, { ratio, chromeX: 2, chromeY: 2 }, { minW: 120, minH: 80 });
  assert.equal(byRight.w, 400);
  assert.equal(byRight.h, Math.round((400 - 2) / ratio + 2));
  const byBottom = resizeImageRect(r0, "bottom", 0, 80, { ratio, chromeX: 2, chromeY: 2 }, { minW: 120, minH: 80 });
  assert.equal(byBottom.h, 320);
  assert.equal(byBottom.w, Math.round((320 - 2) * ratio + 2));
});

test("L1A-6: live board corner drag on mismatched-ratio image card keeps grip on pointer without +148px jump", async () => {
  const f = mountBoard(
    [
      { uid: "imgL1A01", string: "![](https://files.test/mismatched.png)", props: { plexus: { x: 40, y: 40, w: 320, h: 240 } } },
    ],
    {
      renderString(node, text) {
        if (text.includes("mismatched.png")) {
          const wrap = f.stub.document.createElement("span");
          wrap.className = "rm-inline-img__resize react-resizable";
          const img = f.stub.document.createElement("img");
          img.className = "rm-inline-img";
          img.naturalWidth = 960;
          img.naturalHeight = 594;
          img.complete = true;
          wrap.append(img);
          node.append(wrap);
          return;
        }
        node.textContent = text;
      },
    },
  );
  try {
    for (let i = 0; i < 4; i += 1) await f.flush();
    const shell = f.view.root.querySelector('.pxd-item[data-uid="imgL1A01"]');
    assert.ok(shell);

    const start = { x: 360, y: 280 };
    const end = { x: 440, y: 360 }; // (+80, +80)
    f.view.controller.handle({ type: "pointerdown", button: 0, pointerId: 1, screen: start, world: start, target: { kind: "grip", uid: "imgL1A01", part: "corner" } });
    f.view.controller.handle({ type: "pointermove", pointerId: 1, screen: end, world: end, target: { kind: "canvas" } });

    const ratio = 960 / 594;
    const t = (80 * ratio + 80) / (ratio * ratio + 1);
    const wantW = Math.round(320 + t * ratio);
    const wantH = Math.round(240 + t);
    const liveW = parseFloat(shell.style.width);
    const liveH = parseFloat(shell.style.height);
    assert.equal(liveW, wantW, `live width follows aspect projection (${wantW}), got ${liveW}`);
    assert.equal(liveH, wantH, `live height follows aspect projection (${wantH}), got ${liveH}`);

    f.view.controller.handle({ type: "pointerup", button: 0, pointerId: 1, screen: end, world: end, target: { kind: "canvas" } });
    await tick(10);
    await f.flush();

    const item = f.session.board.items.get("imgL1A01");
    assert.equal(item.w, wantW);
    assert.equal(item.h, Math.round((wantW - 2) / ratio + 2));
  } finally {
    f.view.dispose();
    f.restore();
  }
});

function makeTableRender(stub, natW = 440, natH = 180) {
  return (el, uid) => {
    const wrap = stub.document.createElement("div");
    wrap.className = "roam-table";
    const table = stub.document.createElement("table");
    table._rect = { left: 0, top: 0, width: natW, height: natH, right: natW, bottom: natH };
    table.scrollWidth = natW;
    table.scrollHeight = natH;
    wrap.append(table);
    el.append(wrap);
    el.dataset.rendered = uid;
  };
}

test("L1A-7: table card corner resize fits height to scaled table at release in one undo step (wider & narrower)", async () => {
  const f = mountBoard(
    [
      // Direct {{[[table]]}} card (like live fixture pxR5tbl): table 440x180 inside 480x260 card.
      { uid: "tblL1A01", string: "{{[[table]]}}", props: { plexus: { x: 40, y: 40, w: 480, h: 260, fixedH: false } }, children: [] },
    ],
    {
      renderBlock(el, uid) { makeTableRender(f.stub, 440, 180)(el, uid); },
    },
  );
  try {
    for (let i = 0; i < 4; i += 1) await f.flush();
    const shell = f.view.root.querySelector('.pxd-item[data-uid="tblL1A01"]');
    assert.ok(shell);

    // 1. Corner drag wider and much taller (480x260 -> 640x420): at release, height fits unscaled table (~202), no empty area.
    const undoDepth0 = f.fake.nativeDepth().undo;
    const start1 = { x: 520, y: 300 };
    const wide1 = { x: 680, y: 460 };
    f.view.controller.handle({ type: "pointerdown", button: 0, pointerId: 10, screen: start1, world: start1, target: { kind: "grip", uid: "tblL1A01", part: "corner" } });
    f.view.controller.handle({ type: "pointermove", pointerId: 10, screen: wide1, world: wide1, target: { kind: "canvas" } });
    f.view.controller.handle({ type: "pointerup", button: 0, pointerId: 10, screen: wide1, world: wide1, target: { kind: "canvas" } });
    await tick(10);
    await f.flush();

    const afterWide = f.session.board.items.get("tblL1A01");
    assert.equal(afterWide.w, 640, "width committed at 640");
    assert.ok(afterWide.h >= 190 && afterWide.h <= 220, `height fits unscaled 180px table + chrome (~202), not 420, got ${afterWide.h}`);
    assert.notEqual(afterWide.fixedH, true, "corner resize auto-fit does not pin fixedH");
    assert.equal(f.fake.nativeDepth().undo - undoDepth0, 1, "resize + height fit writes exactly one undo step");

    // One undo step restores the exact pre-resize geometry (480x260).
    await f.session.undo();
    await tick(10);
    await f.flush();
    const afterUndo1 = f.session.board.items.get("tblL1A01");
    assert.equal(afterUndo1.w, 480, "one undo restores width 480");
    assert.equal(afterUndo1.h, 260, "one undo restores height 260");

    // 2. Corner drag narrower and taller (480x260 -> 260x340): table scales to ~0.5318 (scaledH = 96), card fits tightly (~118).
    const narrow2 = { x: 300, y: 380 };
    f.view.controller.handle({ type: "pointerdown", button: 0, pointerId: 11, screen: start1, world: start1, target: { kind: "grip", uid: "tblL1A01", part: "corner" } });
    f.view.controller.handle({ type: "pointermove", pointerId: 11, screen: narrow2, world: narrow2, target: { kind: "canvas" } });
    f.view.controller.handle({ type: "pointerup", button: 0, pointerId: 11, screen: narrow2, world: narrow2, target: { kind: "canvas" } });
    await tick(10);
    await f.flush();

    const afterNarrow = f.session.board.items.get("tblL1A01");
    assert.equal(afterNarrow.w, 260, "width committed at 260");
    assert.ok(afterNarrow.h >= 105 && afterNarrow.h <= 140, `height fits scaled ~96px table + chrome (~118), not 340, got ${afterNarrow.h}`);

    // One undo step restores 480x260.
    await f.session.undo();
    await tick(10);
    await f.flush();
    const afterUndo2 = f.session.board.items.get("tblL1A01");
    assert.equal(afterUndo2.w, 480, "one undo restores width 480 after narrow resize");
    assert.equal(afterUndo2.h, 260, "one undo restores height 260 after narrow resize");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("L1A-7: table card with hand-pinned height (bottom drag or fixedH: true) keeps its height on resize, and Fit height unpins it", async () => {
  const f = mountBoard(
    [
      // Caption + child table card (item.tableUid set).
      {
        uid: "tblL1A02",
        string: "Metrics",
        props: { plexus: { x: 40, y: 40, w: 480, h: 260 } },
        children: [{ uid: "tblKid02", string: "{{[[table]]}}", children: [] }],
      },
    ],
    {
      renderBlock(el, uid) { makeTableRender(f.stub, 440, 180)(el, uid); },
    },
  );
  try {
    for (let i = 0; i < 4; i += 1) await f.flush();

    // 1. Bottom-grip drag sets fixedH: true and keeps the user-chosen height (340).
    const bStart = { x: 280, y: 300 };
    const bEnd = { x: 280, y: 380 };
    f.view.controller.handle({ type: "pointerdown", button: 0, pointerId: 20, screen: bStart, world: bStart, target: { kind: "grip", uid: "tblL1A02", part: "bottom" } });
    f.view.controller.handle({ type: "pointermove", pointerId: 20, screen: bEnd, world: bEnd, target: { kind: "canvas" } });
    f.view.controller.handle({ type: "pointerup", button: 0, pointerId: 20, screen: bEnd, world: bEnd, target: { kind: "canvas" } });
    await tick(10);
    await f.flush();

    const afterBottom = f.session.board.items.get("tblL1A02");
    assert.equal(afterBottom.h, 340, "bottom grip drag keeps user-set height 340");
    assert.equal(afterBottom.fixedH, true, "bottom grip drag pins fixedH: true on table card");

    // 2. Subsequent corner drag on the pinned table card preserves dragged height (360) instead of collapsing to table height.
    const cStart = { x: 40 + afterBottom.w, y: 40 + afterBottom.h };
    const cEnd = { x: 40 + 360, y: 40 + 360 };
    f.view.controller.handle({ type: "pointerdown", button: 0, pointerId: 21, screen: cStart, world: cStart, target: { kind: "grip", uid: "tblL1A02", part: "corner" } });
    f.view.controller.handle({ type: "pointermove", pointerId: 21, screen: cEnd, world: cEnd, target: { kind: "canvas" } });
    f.view.controller.handle({ type: "pointerup", button: 0, pointerId: 21, screen: cEnd, world: cEnd, target: { kind: "canvas" } });
    await tick(10);
    await f.flush();

    const afterPinnedCorner = f.session.board.items.get("tblL1A02");
    assert.equal(afterPinnedCorner.w, 360);
    assert.equal(afterPinnedCorner.h, 360, "pinned table card keeps height instead of auto-fitting");
    assert.equal(afterPinnedCorner.fixedH, true);

    // 3. Double-click bottom grip (Fit height) fits to scaled table height and unpins fixedH.
    f.view.controller.handle({ type: "dblclick", button: 0, screen: { x: 200, y: 400 }, world: { x: 200, y: 400 }, target: { kind: "grip", uid: "tblL1A02", part: "bottom" } });
    await tick(10);
    await f.flush();
    const afterFit = f.session.board.items.get("tblL1A02");
    assert.ok(afterFit.h < 220, `Fit height shrinks pinned table card to scaled table height, got ${afterFit.h}`);
    assert.equal(afterFit.fixedH, false, "Fit height clears fixedH pin on table card");
  } finally {
    f.view.dispose();
    f.restore();
  }
});
