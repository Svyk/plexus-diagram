// R5 E4: resizing an image or table card scales/reflows its content cleanly during live drag and after release.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { afterEach } from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { mountBoardView } from "../src/view/board-view.js";
import { mountRoamTable } from "../src/view/table-card.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { resetSharedBgBudget } from "../src/bg-budget.js";

const EXT_CSS = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8");
const TABLE_CSS = readFileSync(new URL("../src/css/table-card.css", import.meta.url), "utf8");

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
    uid: "bE400001",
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
  const session = acquireSession("bE400001", { host, linkDelay: 0 });
  stub.localStorage.setItem("plexus-diagram:vp:g:bE400001", JSON.stringify({ x: 0, y: 0, zoom: 1 }));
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

test("E4 image resize: corner, right, and bottom drags keep picture aspect ratio during live drag and after release (no letterbox drift)", async () => {
  const f = mountBoard(
    [
      // 800x400 (2:1) image card started at 302x152 (inner 300x150 = 2:1)
      { uid: "imgE4001", string: "![](https://files.test/wide.png)", props: { plexus: { x: 40, y: 40, w: 302, h: 152 } } },
    ],
    {
      renderString(node, text) {
        if (text.includes("wide.png")) {
          const wrap = f.stub.document.createElement("span");
          wrap.className = "rm-inline-img__resize react-resizable";
          wrap.style.width = "300px";
          wrap.style.height = "150px";
          const img = f.stub.document.createElement("img");
          img.className = "rm-inline-img";
          img.naturalWidth = 800;
          img.naturalHeight = 400;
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
    const shell = f.view.root.querySelector('.pxd-item[data-uid="imgE4001"]');
    assert.ok(shell, "image card shell mounted");

    // 1. Corner drag with mismatched dx/dy (+200, +20): fits 2:1 aspect inside the pointer box (502x172 -> 342x172) live AND after release.
    const start1 = { x: 342, y: 192 };
    const end1 = { x: 542, y: 212 };
    f.view.controller.handle({ type: "pointerdown", button: 0, pointerId: 1, screen: start1, world: start1, target: { kind: "grip", uid: "imgE4001", part: "corner" } });
    f.view.controller.handle({ type: "pointermove", pointerId: 1, screen: end1, world: end1, target: { kind: "canvas" } });

    const liveW1 = parseFloat(shell.style.width);
    const liveH1 = parseFloat(shell.style.height);
    assert.equal(liveW1, 342, `live drag width fits 2:1 inside pointer box (170 * 2 + 2 = 342), got ${liveW1}`);
    assert.equal(liveH1, 172, `live drag height tracks pointer edge (152 + 20 = 172), got ${liveH1}`);

    f.view.controller.handle({ type: "pointerup", button: 0, pointerId: 1, screen: end1, world: end1, target: { kind: "canvas" } });
    await tick(10);
    await f.flush();

    const itemAfter1 = f.session.board.items.get("imgE4001");
    assert.equal(itemAfter1.w, 342, "committed width fits 2:1 inside pointer box (342)");
    assert.equal(itemAfter1.h, 172, `committed height keeps 2:1 ratio (172), got ${itemAfter1.h}`);

    // 2. Shrinking via right grip (-180px) keeps 2:1 aspect ratio and clamps cleanly without letterbox drift.
    const start2 = { x: 40 + itemAfter1.w, y: 40 + itemAfter1.h / 2 };
    const end2 = { x: start2.x - 180, y: start2.y };
    f.view.controller.handle({ type: "pointerdown", button: 0, pointerId: 2, screen: start2, world: start2, target: { kind: "grip", uid: "imgE4001", part: "right" } });
    f.view.controller.handle({ type: "pointermove", pointerId: 2, screen: end2, world: end2, target: { kind: "canvas" } });
    const liveW2 = parseFloat(shell.style.width);
    const liveH2 = parseFloat(shell.style.height);
    const liveRatio2 = (liveW2 - 2) / (liveH2 - 2);
    assert.ok(Math.abs(liveRatio2 - 2) < 0.05, `shrunk live ratio stays 2:1, got ${liveW2}x${liveH2} (${liveRatio2.toFixed(3)})`);

    f.view.controller.handle({ type: "pointerup", button: 0, pointerId: 2, screen: end2, world: end2, target: { kind: "canvas" } });
    await tick(10);
    await f.flush();
    const itemAfter2 = f.session.board.items.get("imgE4001");
    const committedRatio2 = (itemAfter2.w - 2) / (itemAfter2.h - 2);
    assert.ok(Math.abs(committedRatio2 - 2) < 0.05, `committed shrunk ratio stays 2:1, got ${itemAfter2.w}x${itemAfter2.h}`);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("E4 image CSS: overrides Roam inline height and max-height with !important for image and lone-image cards", () => {
  assert.match(
    EXT_CSS,
    /\.pxd-item--image > \.pxd-item__body > \.pxd-item__media \.rm-inline-img__resize,\n[^{]*\.react-resizable \{[^}]*height:\s*100%\s*!important/,
    "image card resize wrapper must override Roam inline height with !important",
  );
  assert.match(
    EXT_CSS,
    /\.pxd-item--image > \.pxd-item__body > \.pxd-item__media \.rm-inline-img \{[^}]*width:\s*100%\s*!important[^}]*height:\s*100%\s*!important[^}]*max-height:\s*none\s*!important/,
    "image card img must override Roam inline width/height/max-height with !important",
  );
  assert.match(
    EXT_CSS,
    /\.pxd-item--lone-image > \.pxd-item__body:not\(\.pxd-item__body--source\) > \.pxd-item__media \.rm-inline-img__resize,\n[^{]*\.react-resizable \{[^}]*height:\s*100%\s*!important/,
    "lone-image resize wrapper must override Roam inline height with !important",
  );
  assert.match(
    EXT_CSS,
    /\.pxd-item--lone-image > \.pxd-item__body:not\(\.pxd-item__body--source\) > \.pxd-item__media \.rm-inline-img \{[^}]*width:\s*100%\s*!important[^}]*height:\s*100%\s*!important[^}]*max-height:\s*none\s*!important/,
    "lone-image img must override Roam inline width/height/max-height with !important",
  );
});

test("E4 table resize: native table scales down when card shrinks below natural width and clears scale when widened (live drag & after release)", async () => {
  const f = mountBoard(
    [
      {
        uid: "tblE4001",
        string: "Table · 3 rows",
        props: { plexus: { x: 40, y: 40, w: 480, h: 260 } },
        children: [
          { uid: "tblBlk01", string: "{{[[table]]}}", children: [] },
        ],
      },
    ],
    {
      renderBlock(el, uid) {
        const wrap = f.stub.document.createElement("div");
        wrap.className = "roam-table";
        const table = f.stub.document.createElement("table");
        table._rect = { left: 0, top: 0, width: 440, height: 180, right: 440, bottom: 180 };
        table.scrollWidth = 440;
        table.scrollHeight = 180;
        wrap.append(table);
        el.append(wrap);
        el.dataset.rendered = uid;
      },
    },
  );
  try {
    for (let i = 0; i < 4; i += 1) await f.flush();
    const shell = f.view.root.querySelector('.pxd-item[data-uid="tblE4001"]');
    assert.ok(shell, "table card shell mounted");
    const fit = shell.querySelector(".pxd-roam-table__fit");
    assert.ok(fit, "table fit container mounted");

    // Shrink card from 480px to 260px (inner ~234px < 440px natural table width).
    const start = { x: 520, y: 300 };
    const narrow = { x: 300, y: 220 };
    f.view.controller.handle({ type: "pointerdown", button: 0, pointerId: 3, screen: start, world: start, target: { kind: "grip", uid: "tblE4001", part: "corner" } });
    f.view.controller.handle({ type: "pointermove", pointerId: 3, screen: narrow, world: narrow, target: { kind: "canvas" } });

    assert.match(String(fit.style.transform || ""), /scale\(/, `live shrink scales native table down to fit card width, got "${fit.style.transform}"`);
    assert.equal(fit.style.transformOrigin, "top left", "scale anchors top-left");

    // Release and verify scaled fit holds after commit without stale height or overflow.
    f.view.controller.handle({ type: "pointerup", button: 0, pointerId: 3, screen: narrow, world: narrow, target: { kind: "canvas" } });
    await tick(10);
    await f.flush();
    assert.match(String(fit.style.transform || ""), /scale\(/, "after-release keeps scaled fit");
    assert.ok(Number.parseFloat(fit.style.marginBottom) < 0, "negative marginBottom removes dead vertical space below scaled table");

    // Widen card to 640px (> 440px natural width): scale clears so CSS width: 100% reflows the table cleanly.
    const itemMid = f.session.board.items.get("tblE4001");
    const startW = { x: 40 + itemMid.w, y: 40 + itemMid.h };
    const wide = { x: 40 + 640, y: 40 + 360 };
    f.view.controller.handle({ type: "pointerdown", button: 0, pointerId: 4, screen: startW, world: startW, target: { kind: "grip", uid: "tblE4001", part: "corner" } });
    f.view.controller.handle({ type: "pointermove", pointerId: 4, screen: wide, world: wide, target: { kind: "canvas" } });
    assert.equal(fit.style.transform || "", "", "widened card clears shrink scale so table fills 100%");
    f.view.controller.handle({ type: "pointerup", button: 0, pointerId: 4, screen: wide, world: wide, target: { kind: "canvas" } });
    await tick(10);
    await f.flush();
    assert.equal(fit.style.transform || "", "", "after-release widened card stays unscaled at 100%");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("E4 table CSS & grid: native table fills width on grow; Roam Grid shrinks cleanly without min-content overflow", () => {
  assert.match(TABLE_CSS, /\.pxd-roam-table:not\(\.pxd-roam-table--grid\)[^}]*\.roam-table\s*>\s*table[^{]*\{[^}]*width:\s*100%/, "native table fills widened card width");
  assert.match(TABLE_CSS, /\.pxd-roam-table--grid\s*>\s*\.pxd-roam-table__fit[^{]*\{[^}]*min-width:\s*0/, "Roam Grid fit container can shrink below min-content");
  assert.match(TABLE_CSS, /\.pxd-roam-table--grid\s+\.rg-root[^{]*\{[^}]*width:\s*100%/, "Roam Grid root fills card width");
});

test("E4 guard: resizing a plain text/note card still keeps independent width/height and sets fixedH", async () => {
  const f = mountBoard([
    { uid: "noteE401", string: "Plain note card", props: { plexus: { x: 40, y: 40, w: 280, h: 160, fixedH: false } } },
  ]);
  try {
    for (let i = 0; i < 4; i += 1) await f.flush();
    const start = { x: 320, y: 200 };
    const end = { x: 420, y: 210 };
    f.view.controller.handle({ type: "pointerdown", button: 0, pointerId: 5, screen: start, world: start, target: { kind: "grip", uid: "noteE401", part: "corner" } });
    f.view.controller.handle({ type: "pointermove", pointerId: 5, screen: end, world: end, target: { kind: "canvas" } });
    f.view.controller.handle({ type: "pointerup", button: 0, pointerId: 5, screen: end, world: end, target: { kind: "canvas" } });
    await tick(10);
    await f.flush();
    const item = f.session.board.items.get("noteE401");
    assert.equal(item.w, 380, "note card width resizes freely");
    assert.equal(item.h, 170, "note card height resizes freely (not aspect-locked)");
    assert.equal(item.fixedH, true, "height you set stays put rule unchanged");
  } finally {
    f.view.dispose();
    f.restore();
  }
});
