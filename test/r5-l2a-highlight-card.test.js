// L2A-6: Highlight cards have an opaque card background (light & dark) and fit height to content on resize release
// (like table cards) unless height is hand-pinned; bottom drag pins fixedH and Fit height unpins.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { afterEach } from "node:test";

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

function mountHighlightBoard() {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  const fake = createFakeRoam();
  fake.seedPage({
    uid: "pdfPgL2A6",
    title: "Paper.pdf",
    children: [
      {
        uid: "pdfBlkL2A",
        string: "{{pdf: https://example.test/paper.pdf}}",
        children: [
          {
            uid: "hlSrcL2A1",
            string: "![](https://example.test/area.png) #h/yellow",
            props: {
              "pdf-highlight": { page: 2, type: "area" },
              "image-size": { "https://example.test/area.png": { width: 274, height: 46 } },
            },
            children: [],
          },
        ],
      },
    ],
  });
  fake.seedBoard({
    uid: "bL2Ahl001",
    props: { "rf-diagram": { keep: 1 }, plexus: { v: 2 } },
    children: [
      {
        uid: "hlCrdL2A1",
        string: "((hlSrcL2A1))",
        props: { plexus: { x: 40, y: 40, w: 300, h: 140 } },
        children: [],
      },
    ],
  });
  fake.trackUndo = true;
  const baseHost = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const host = {
    ...baseHost,
    renderString(node, string) { node.textContent = string; },
    renderBlock(node, uid) { node.dataset.rendered = uid; },
    unmount() {},
  };
  const session = acquireSession("bL2Ahl001", { host, linkDelay: 0 });
  stub.localStorage.setItem("plexus-diagram:vp:g:bL2Ahl001", JSON.stringify({ x: 0, y: 0, zoom: 1 }));
  const mountEl = stub.document.createElement("div");
  mountEl.className = "pxd-mount";
  stub.document.body.append(mountEl);
  const view = mountBoardView({
    host,
    session,
    mountEl,
    settings: { get: () => undefined },
    version: "3.55.0",
  });
  const flush = async () => {
    stub.flushFrames();
    await tick();
    stub.flushIdle();
    stub.flushFrames();
  };
  return { stub, fake, host, session, view, flush, restore };
}

function attachDynamicBodyHeight(shell) {
  const body = shell.querySelector(".pxd-item__body");
  assert.ok(body, "highlight shell has .pxd-item__body");
  Object.defineProperty(body, "scrollHeight", {
    configurable: true,
    get() {
      const w = parseFloat(shell.style.width) || 300;
      const h = parseFloat(shell.style.height) || 140;
      if (body.style.height === "auto" && body.style.flex === "0 0 auto") {
        // Real layout: 10px padTop + area image at 274:46 + 6px gap + 20px footer chip + 10px padBottom.
        const imgH = Math.round(((w - 26) * 46) / 274);
        return 10 + imgH + 6 + 20 + 10;
      }
      return h;
    },
  });
  return body;
}

test("L2A-6: highlight-card.css gives highlight cards an opaque var(--pxd-card) fill in light and dark themes", () => {
  const css = readFileSync(new URL("../src/css/highlight-card.css", import.meta.url), "utf8");
  const start = css.indexOf("PDF-2 highlight card.");
  assert.ok(start > 0);
  const slice = css.slice(start, css.indexOf("PDF-U2", start));
  assert.match(slice, /\.pxd-root \.pxd-item\.pxd-item--highlight[\s\S]*background:\s*var\(--pxd-card\)/);
  assert.equal(/\.pxd-item--highlight[\s\S]*?background(?:-color)?:\s*transparent/.test(slice), false, "light highlight card must not be transparent");

  const darkIdx = css.indexOf(".bp3-dark .pxd-root .pxd-item.pxd-item--highlight");
  assert.ok(darkIdx > 0, "dark highlight card rule exists");
  const darkBlock = css.slice(darkIdx, css.indexOf("}", darkIdx) + 1);
  assert.match(darkBlock, /background:\s*var\(--pxd-card\)/);
  assert.equal(/transparent/.test(darkBlock), false, "dark highlight card must not be transparent");
  assert.equal(css.includes("prefers-color-scheme"), false);
});

test("L2A-6: highlight card corner resize fits height to content at release in one undo step (wider & narrower)", async () => {
  const f = mountHighlightBoard();
  try {
    for (let i = 0; i < 4; i += 1) await f.flush();
    const item0 = f.session.board.items.get("hlCrdL2A1");
    assert.equal(item0.kind, "highlight", "card resolved as highlight");
    const shell = [...f.view.root.querySelectorAll(".pxd-item")].find((el) => el.getAttribute("data-uid") === "hlCrdL2A1");
    assert.ok(shell, "highlight shell mounted");
    const body = attachDynamicBodyHeight(shell);

    // 1. Corner drag (+80, +40): 300x140 -> dragged 380x180, released -> fits content (~105px, no 83px empty space).
    const undoDepth0 = f.fake.nativeDepth().undo;
    const start1 = { x: 340, y: 180 };
    const wide1 = { x: 420, y: 220 };
    f.view.controller.handle({ type: "pointerdown", button: 0, pointerId: 30, screen: start1, world: start1, target: { kind: "grip", uid: "hlCrdL2A1", part: "corner" } });
    f.view.controller.handle({ type: "pointermove", pointerId: 30, screen: wide1, world: wide1, target: { kind: "canvas" } });
    f.view.controller.handle({ type: "pointerup", button: 0, pointerId: 30, screen: wide1, world: wide1, target: { kind: "canvas" } });
    await tick(10);
    await f.flush();

    const afterWide = f.session.board.items.get("hlCrdL2A1");
    assert.equal(afterWide.w, 380, "width committed at 380");
    assert.ok(afterWide.h >= 95 && afterWide.h <= 115, `height fits highlight content (~105), not 180, got ${afterWide.h}`);
    assert.notEqual(afterWide.fixedH, true, "corner auto-fit does not pin fixedH");
    assert.equal(body.style.height || "", "", "inline body height restored after measure");
    assert.equal(body.style.flex || "", "", "inline body flex restored after measure");
    assert.equal(f.fake.nativeDepth().undo - undoDepth0, 1, "resize + fit writes exactly one undo step");

    // One undo restores 300x140.
    await f.session.undo();
    await tick(10);
    await f.flush();
    const afterUndo1 = f.session.board.items.get("hlCrdL2A1");
    assert.equal(afterUndo1.w, 300);
    assert.equal(afterUndo1.h, 140);

    // 2. Corner drag narrower and taller (-60, +40 -> 240x180): fits smaller image height (~82px).
    const narrow2 = { x: 280, y: 220 };
    f.view.controller.handle({ type: "pointerdown", button: 0, pointerId: 31, screen: start1, world: start1, target: { kind: "grip", uid: "hlCrdL2A1", part: "corner" } });
    f.view.controller.handle({ type: "pointermove", pointerId: 31, screen: narrow2, world: narrow2, target: { kind: "canvas" } });
    f.view.controller.handle({ type: "pointerup", button: 0, pointerId: 31, screen: narrow2, world: narrow2, target: { kind: "canvas" } });
    await tick(10);
    await f.flush();

    const afterNarrow = f.session.board.items.get("hlCrdL2A1");
    assert.equal(afterNarrow.w, 240);
    assert.ok(afterNarrow.h >= 80 && afterNarrow.h <= 95, `height fits narrower highlight (~82), not 180, got ${afterNarrow.h}`);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("L2A-6: highlight card bottom-grip drag pins height, subsequent corner drag keeps it, and Fit height unpins", async () => {
  const f = mountHighlightBoard();
  try {
    for (let i = 0; i < 4; i += 1) await f.flush();
    const shell = [...f.view.root.querySelectorAll(".pxd-item")].find((el) => el.getAttribute("data-uid") === "hlCrdL2A1");
    assert.ok(shell);
    attachDynamicBodyHeight(shell);

    // 1. Bottom-grip drag +60 -> 300x200, pins fixedH: true.
    const bStart = { x: 190, y: 180 };
    const bEnd = { x: 190, y: 240 };
    f.view.controller.handle({ type: "pointerdown", button: 0, pointerId: 40, screen: bStart, world: bStart, target: { kind: "grip", uid: "hlCrdL2A1", part: "bottom" } });
    f.view.controller.handle({ type: "pointermove", pointerId: 40, screen: bEnd, world: bEnd, target: { kind: "canvas" } });
    f.view.controller.handle({ type: "pointerup", button: 0, pointerId: 40, screen: bEnd, world: bEnd, target: { kind: "canvas" } });
    await tick(10);
    await f.flush();

    const afterBottom = f.session.board.items.get("hlCrdL2A1");
    assert.equal(afterBottom.h, 200, "bottom grip drag keeps user-chosen height 200");
    assert.equal(afterBottom.fixedH, true, "bottom grip drag pins fixedH: true");

    // 2. Subsequent corner drag (+80, +20 -> 380x220) preserves dragged height instead of collapsing.
    const cStart = { x: 40 + afterBottom.w, y: 40 + afterBottom.h };
    const cEnd = { x: 40 + 380, y: 40 + 220 };
    f.view.controller.handle({ type: "pointerdown", button: 0, pointerId: 41, screen: cStart, world: cStart, target: { kind: "grip", uid: "hlCrdL2A1", part: "corner" } });
    f.view.controller.handle({ type: "pointermove", pointerId: 41, screen: cEnd, world: cEnd, target: { kind: "canvas" } });
    f.view.controller.handle({ type: "pointerup", button: 0, pointerId: 41, screen: cEnd, world: cEnd, target: { kind: "canvas" } });
    await tick(10);
    await f.flush();

    const afterPinnedCorner = f.session.board.items.get("hlCrdL2A1");
    assert.equal(afterPinnedCorner.w, 380);
    assert.equal(afterPinnedCorner.h, 220, "pinned highlight card keeps dragged height");
    assert.equal(afterPinnedCorner.fixedH, true);

    // 3. Double-click bottom grip (Fit height) fits to content and unpins fixedH.
    f.view.controller.handle({ type: "dblclick", button: 0, screen: { x: 200, y: 260 }, world: { x: 200, y: 260 }, target: { kind: "grip", uid: "hlCrdL2A1", part: "bottom" } });
    await tick(10);
    await f.flush();

    const afterFit = f.session.board.items.get("hlCrdL2A1");
    assert.ok(afterFit.h >= 95 && afterFit.h <= 115, `Fit height shrinks pinned highlight card to ~105, got ${afterFit.h}`);
    assert.equal(afterFit.fixedH, false, "Fit height clears fixedH pin");
  } finally {
    f.view.dispose();
    f.restore();
  }
});
