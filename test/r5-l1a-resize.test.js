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

test("L1A-6: resizeImageRect corner drag fits picture aspect inside pointer box (no jump when card ratio differs from image ratio)", () => {
  // Exact live fixture: 320x240 card holding a 960x594 (ratio 1.616) image, dragged (+80, +80).
  const ratio = 960 / 594;
  const r0 = { x: 0, y: 0, w: 320, h: 240 };
  const sized = resizeImageRect(r0, "corner", 80, 80, { ratio, chromeX: 2, chromeY: 2 }, { minW: 120, minH: 80 });
  assert.ok(sized.w <= r0.w + 80, `width must not overshoot pointer (<= 400), got ${sized.w}`);
  assert.ok(sized.h <= r0.h + 80, `height must not overshoot pointer (<= 320), got ${sized.h}`);
  assert.equal(sized.w, 400, "width tracks pointer edge (320 + 80 = 400)");
  assert.equal(sized.h, Math.round((400 - 2) / ratio + 2), "height fits image ratio cleanly inside pointer box");
  assert.ok(Math.abs(((sized.w - 2) / (sized.h - 2)) - ratio) < 0.02, "inner ratio matches picture aspect");

  // Portrait image (1:2) inside a 240x320 card dragged (+80, +80): height tracks pointer (400), width fits inside (201).
  const tall = resizeImageRect({ x: 0, y: 0, w: 240, h: 320 }, "corner", 80, 80, { ratio: 0.5, chromeX: 2, chromeY: 2 }, { minW: 120, minH: 80 });
  assert.equal(tall.h, 400);
  assert.equal(tall.w, 201);
  assert.ok(tall.w <= 320 && tall.h <= 400, "portrait fit stays inside pointer box");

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

    const liveW = parseFloat(shell.style.width);
    const liveH = parseFloat(shell.style.height);
    assert.equal(liveW, 400, `live width must track pointer (400, not ~516), got ${liveW}`);
    assert.equal(liveH, 248, `live height fits 960x594 ratio inside pointer box (248), got ${liveH}`);

    f.view.controller.handle({ type: "pointerup", button: 0, pointerId: 1, screen: end, world: end, target: { kind: "canvas" } });
    await tick(10);
    await f.flush();

    const item = f.session.board.items.get("imgL1A01");
    assert.equal(item.w, 400);
    assert.equal(item.h, 248);
  } finally {
    f.view.dispose();
    f.restore();
  }
});
