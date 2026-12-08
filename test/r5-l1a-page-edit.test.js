// L1A-2..5: E2 page-card edit parity (alignment/bullet size, scrollbars, one-click caret, preserved refs open state).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildBoard, worldRects } from "../src/model/board.js";
import { createItemRenderer, pageEditWindowId } from "../src/view/cards.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const OUTLINE_CSS = readFileSync(new URL("../src/css/ux3-outline.css", import.meta.url), "utf8");
const PAGE_EDIT_CSS = readFileSync(new URL("../src/css/page-edit.css", import.meta.url), "utf8");

test("L1A-2: page-card edit zeros horizontal inset on all renderPage wrappers/containers and matches display bullet opacity & size", () => {
  // Wrapper resets in page-edit.css must cover Roam's renderPage root and article wrappers.
  assert.match(
    PAGE_EDIT_CSS,
    /\.pxd-page-edit\s+:is\([^)]*\.rm-api-render--page[^)]*\.roam-article[^)]*\)\s*\{[^}]*margin:\s*0\s*!important[^}]*padding:\s*0\s*!important/,
    "page-edit.css must reset margin and padding on .rm-api-render--page and .roam-article",
  );
  // High-specificity outline rules must zero horizontal margins/padding on renderPage ancestors and .rm-block-main.
  assert.match(
    OUTLINE_CSS,
    /\.pxd-page-edit\s+:is\([^)]*\.rm-api-render--page[^)]*\.roam-article[^)]*\.rm-block__self[^)]*\)[^{]*\{[^}]*margin-left:\s*0\s*!important[^}]*padding-left:\s*0\s*!important/,
    "ux3-outline.css must zero left margin/padding on renderPage ancestors and .rm-block__self",
  );
  assert.match(
    OUTLINE_CSS,
    /\.pxd-page-edit\s+\.rm-block-main\s*\{[^}]*margin:\s*0\s*!important[^}]*padding:\s*0\s*!important/,
    "ux3-outline.css .rm-block-main must explicitly lock margin: 0 !important and padding: 0 !important",
  );
  // Top-level .rm-block-children must zero left margin even if .rm-level-0 is absent.
  assert.match(
    OUTLINE_CSS,
    /\.pxd-page-edit\s+\.rm-block-children\.rm-level-0[^{]*\{[^}]*margin-left:\s*0\s*!important[^}]*padding-left:\s*0\s*!important/,
    "ux3-outline.css top-level .rm-block-children must zero both margin-left and padding-left",
  );
  // Edit bullet dot must match display .pxd-outline__bullet::before (5px var(--pxd-ol-dot), full opacity: 1, var(--pxd-muted) !important).
  assert.match(
    OUTLINE_CSS,
    /\.pxd-page-edit\s+\.rm-block-main\s*>\s*:is\(\.controls,\s*\.rm-block__controls\)\s+\.rm-bullet__inner\s*\{[^}]*width:\s*var\(--pxd-ol-dot\)\s*!important[^}]*background-color:\s*var\(--pxd-muted\)\s*!important[^}]*opacity:\s*1\s*!important/,
    "edit bullet dot must match display bullet size, color, and full opacity (1, not 0.72)",
  );
});

test("L1A-3: page-card edit never shows horizontal scrollbars or nested scrollbars in page/refs areas", () => {
  // Body with refs is the single vertical scroller, never horizontal.
  assert.match(
    PAGE_EDIT_CSS,
    /\.pxd-item__body\.pxd-item__body--has-refs\s*\{[^}]*overflow-x:\s*hidden[^}]*overflow-y:\s*auto/,
    "body--has-refs must use overflow-x: hidden and overflow-y: auto",
  );
  // Page editor without refs uses overflow-x: hidden; overflow-y: auto (never shorthand overflow: auto).
  assert.match(
    PAGE_EDIT_CSS,
    /\.pxd-item--page\.pxd-item--editing\s*>\s*\.pxd-item__body\s*>\s*\.pxd-item__editor\.pxd-page-edit\s*\{[^}]*overflow-x:\s*hidden[^}]*overflow-y:\s*auto/,
    "pxd-page-edit must hide horizontal overflow and only scroll vertically when overflowing",
  );
  // Inside body--has-refs, neither the editor nor expanded refs shrink into separate inner scrollers.
  assert.match(
    PAGE_EDIT_CSS,
    /\.pxd-item__body\.pxd-item__body--has-refs\s*>\s*\.pxd-item__editor\.pxd-page-edit\s*\{[^}]*flex:\s*0 0 auto[^}]*overflow:\s*visible/,
    "editor inside body--has-refs must not shrink or spawn a second inner scrollbar",
  );
  assert.match(
    PAGE_EDIT_CSS,
    /\.pxd-refs\.pxd-refs--open\s*\{[^}]*flex:\s*0 0 auto[^}]*overflow:\s*visible/,
    "expanded refs while editing must not shrink or spawn a second inner scrollbar",
  );
});

function makePageHarness({ pageBlocks = [], linkedRefs = [], api = {} } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const root = doc.createElement("div");
  root.className = "pxd-root";
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  root.append(sectionsLayer, itemsLayer);
  doc.body.append(root);
  const host = {
    renderString(node, string) { node.textContent = string; },
    unmount() {},
    renderPage() {},
    renderBlock() {},
    blockString: () => null,
    pullTree: () => [],
    pullBoard: () => null,
    pageOutline: () => ({ uid: "uid-Pg", exists: true, blocks: pageBlocks }),
    pageUid: (t) => `uid-${t}`,
    linkedRefs: () => linkedRefs,
    openPage() {},
    watchPage() { return () => {}; },
    api: { ui: { setBlockFocusAndSelection() {}, ...api } },
  };
  const idleQueue = [];
  const timers = {
    idle(fn) { idleQueue.push(fn); return () => {}; },
    later() { return () => {}; },
  };
  const r = createItemRenderer({ doc, host, session: {}, itemsLayer, sectionsLayer, timers });
  const board = buildBoard({
    ":block/uid": "boardL1A",
    ":block/string": "{{[[diagram]]:L1A}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [{
      ":block/uid": "pgL1A0001",
      ":block/string": "[[Test Page]]",
      ":block/order": 0,
      ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 320, ":h": 260 } },
      ":block/children": [],
    }],
  });
  r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
  const flush = () => {
    let guard = 0;
    while (idleQueue.length && guard++ < 100) idleQueue.shift()({ timeRemaining: () => 1000, didTimeout: false });
  };
  r.setLod("detail", 1);
  r.scheduleContent({ visibleRect: { x: -10000, y: -10000, w: 20000, h: 20000 }, zoom: 1, tier: "detail" });
  flush();
  return {
    stub, doc, root, host, r, uid: "pgL1A0001",
    shell: () => r.shellOf("pgL1A0001"),
    done() { r.dispose(); restore(); },
  };
}

async function settlePromise(stub, promise) {
  let done = false;
  let value;
  promise.then((v) => { done = true; value = v; });
  for (let i = 0; i < 80 && !done; i += 1) {
    stub.flushFrames();
    await new Promise((res) => setTimeout(res, 2));
  }
  assert.equal(done, true);
  return value;
}

test("L1A-4: pageEditWindowId extracts render-page-path window ids that lack a -body- segment", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const editor = stub.document.createElement("div");
    const viewDiv = stub.document.createElement("div");
    viewDiv.className = "rm-block__input rm-block__input--view";
    viewDiv.id = "block-input-render-page-path-uid-Pg-uuid9999-pxR5p3";
    editor.append(viewDiv);
    assert.equal(pageEditWindowId(editor, "pxR5p3"), "render-page-path-uid-Pg-uuid9999");
  } finally {
    restore();
  }
});

test("L1A-4: one-click edit into a page card places the caret at the clicked offset (both via setBlockFocusAndSelection and async view->textarea click fallback)", async () => {
  // Case A: renderPage uses render-page-path window id without -body-; setBlockFocusAndSelection receives the clicked offset.
  const calls = [];
  const h = makePageHarness({
    pageBlocks: [
      { uid: "pxR5p1", string: "First child line", children: [] },
      { uid: "pxR5p3", string: "Third child line", children: [] },
    ],
    api: {
      setBlockFocusAndSelection(arg) {
        calls.push(arg);
      },
    },
  });
  try {
    const card = h.shell();
    const row3 = card.querySelector('[data-pxd-row="pxR5p3"]');
    assert.ok(row3);
    const textNode = h.doc.createTextNode("Third child line");
    row3.append(textNode);
    h.doc.caretPositionFromPoint = () => ({ offsetNode: textNode, offset: 9 });

    // Simulate pointerdown on unselected card (one-click edit path), then enterEdit({ row: "pxR5p3" }) from pointerup.
    h.stub.dispatch(row3, "pointerdown", { button: 0, clientX: 80, clientY: 90 });

    let mountedTa = null;
    let selRange = null;
    h.host.renderPage = (el) => {
      const viewDiv = h.doc.createElement("div");
      viewDiv.className = "rm-block__input rm-block__input--view";
      viewDiv.id = "block-input-render-page-path-uid-Pg-abc123-pxR5p3";
      // Clicking the view div asynchronously swaps in a textarea on the next frame (like real Roam).
      viewDiv.addEventListener("click", () => {
        h.stub.window.requestAnimationFrame(() => {
          const ta = h.doc.createElement("textarea");
          ta.className = "rm-block__input";
          ta.id = viewDiv.id;
          ta.value = "Third child line";
          ta.setSelectionRange = (s, e) => { selRange = [s, e]; ta.selectionStart = s; ta.selectionEnd = e; };
          ta.selectionStart = 0;
          ta.selectionEnd = 0;
          viewDiv.parentElement.insertBefore(ta, viewDiv);
          viewDiv.remove();
          h.doc.activeElement = ta;
          mountedTa = ta;
        });
      });
      el.append(viewDiv);
    };

    const ok = await settlePromise(h.stub, h.r.enterEdit(h.uid, { row: "pxR5p3" }));
    assert.equal(ok, true);
    // Flush a couple frames so fallback async textarea mount and frameLater caret placement run.
    for (let i = 0; i < 4; i += 1) {
      h.stub.flushFrames();
      await new Promise((res) => setTimeout(res, 2));
    }
    assert.equal(calls.length, 1, "setBlockFocusAndSelection called with extracted render-page-path window id");
    assert.deepEqual(calls[0], {
      location: { "block-uid": "pxR5p3", "window-id": "render-page-path-uid-Pg-abc123" },
      selection: { start: 9, end: 9 },
    });
    assert.ok(mountedTa, "fallback click mounted textarea when setBlockFocusAndSelection did not focus");
    assert.deepEqual(selRange, [9, 9], "caret placed at clicked offset 9, not line start 0");

    await settlePromise(h.stub, h.r.exitEdit({ silent: true }));
  } finally {
    h.done();
  }
});

test("L1A-5: linked references expanded before edit stay expanded after exiting edit, and stay collapsed when collapsed", async () => {
  const h = makePageHarness({
    pageBlocks: [
      { uid: "pxR5p1", string: "First child line", children: [] },
    ],
    linkedRefs: [
      { uid: "refA10001", string: "Backlink one" },
      { uid: "refA20002", string: "Backlink two" },
    ],
  });
  try {
    const card = h.shell();
    const toggleBefore = card.querySelector(".pxd-refs__toggle");
    assert.ok(toggleBefore, "linked refs toggle exists");
    assert.equal(toggleBefore.getAttribute("aria-expanded"), "false");

    // Expand linked references before entering edit.
    h.host.renderPage = (el) => {
      const inp = h.doc.createElement("div");
      inp.className = "rm-block__input rm-block__input--view";
      inp.id = "block-input-render-page-path-uid-Pg-pxR5p1";
      el.append(inp);
    };
    h.stub.dispatch(toggleBefore, "click", {});
    assert.equal(toggleBefore.getAttribute("aria-expanded"), "true");
    assert.equal(card.querySelectorAll(".pxd-refs__row").length, 2);

    // Enter edit, then exit edit.
    const entered = await settlePromise(h.stub, h.r.enterEdit(h.uid, { row: "pxR5p1" }));
    assert.equal(entered, true);
    assert.equal(card.querySelector(".pxd-refs__toggle")?.getAttribute("aria-expanded"), "true", "stays open during edit");

    await settlePromise(h.stub, h.r.exitEdit({ silent: true }));
    const toggleAfter = card.querySelector(".pxd-refs__toggle");
    const refsAfter = card.querySelector(".pxd-refs");
    const listAfter = card.querySelector(".pxd-refs__list");
    assert.equal(toggleAfter?.getAttribute("aria-expanded"), "true", "stays expanded after exitEdit");
    assert.equal(refsAfter?.classList.contains("pxd-refs--open"), true, "pxd-refs--open preserved after exitEdit");
    assert.equal(Boolean(listAfter?.hidden), false, "refs list visible after exitEdit");
    assert.equal(card.querySelectorAll(".pxd-refs__row").length, 2, "linked ref rows remounted after exitEdit");

    // Collapse linked references, enter and exit edit again -> stays collapsed.
    h.stub.dispatch(toggleAfter, "click", {});
    assert.equal(toggleAfter.getAttribute("aria-expanded"), "false");
    await settlePromise(h.stub, h.r.enterEdit(h.uid, { row: "pxR5p1" }));
    await settlePromise(h.stub, h.r.exitEdit({ silent: true }));
    assert.equal(card.querySelector(".pxd-refs__toggle")?.getAttribute("aria-expanded"), "false", "stays collapsed after exitEdit");
    assert.equal(Boolean(card.querySelector(".pxd-refs__list")?.hidden), true, "refs list stays hidden when collapsed");
    assert.equal(card.querySelectorAll(".pxd-refs__row").length, 0, "no ref rows mounted when collapsed");
  } finally {
    h.done();
  }
});
