// R5 E2: entering a page card to type keeps linked references and existing children visible (no blank flash),
// and keeps the edited bullet dot and textarea identical in size to unedited lines in both light and dark themes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { createItemRenderer } from "../src/view/cards.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const OUTLINE_CSS = readFileSync(new URL("../src/css/ux3-outline.css", import.meta.url), "utf8");
const PAGE_EDIT_CSS = readFileSync(new URL("../src/css/page-edit.css", import.meta.url), "utf8");

const blk = (uid, string, plexus, order) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": order,
  ":block/props": { ":plexus": plexus },
  ":block/children": [],
});
const rawBoard = (children) => ({
  ":block/uid": "boardE201",
  ":block/string": "{{[[diagram]]:E2}}",
  ":block/props": { ":plexus": { ":v": 2 } },
  ":block/children": children,
});
const visible = { x: -10000, y: -10000, w: 20000, h: 20000 };

function harness({ pageBlocks = [], linkedRefs = [], dark = false } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  if (dark) doc.body.classList.add("bp3-dark");
  const root = doc.createElement("div");
  root.className = dark ? "pxd-root pxd-root--dark" : "pxd-root";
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
    pageOutline: () => ({ uid: "uid-Wet", exists: true, blocks: pageBlocks }),
    pageUid: (t) => `uid-${t}`,
    linkedRefs: () => linkedRefs,
    openPage() {},
    watchPage() { return () => {}; },
    api: { ui: { setBlockFocusAndSelection() {} } },
  };
  const idleQueue = [];
  const timers = {
    idle(fn) { idleQueue.push(fn); return () => {}; },
    later() { return () => {}; },
  };
  const r = createItemRenderer({ doc, host, session: {}, itemsLayer, sectionsLayer, timers });
  const board = buildBoard(rawBoard([blk("pgWet0001", "[[wet sanitation]]", { ":x": 0, ":y": 0, ":w": 320, ":h": 240 }, 0)]));
  r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
  const flush = () => {
    let guard = 0;
    while (idleQueue.length && guard++ < 100) idleQueue.shift()({ timeRemaining: () => 1000, didTimeout: false });
  };
  r.setLod("detail", 1);
  r.scheduleContent({ visibleRect: visible, zoom: 1, tier: "detail" });
  flush();
  return {
    stub, doc, root, host, r, uid: "pgWet0001",
    shell: () => r.shellOf("pgWet0001"),
    done() { r.dispose(); restore(); },
  };
}

async function settle(h, promise) {
  let done = false;
  let value;
  promise.then((v) => { done = true; value = v; });
  for (let i = 0; i < 80 && !done; i += 1) {
    h.stub.flushFrames();
    await new Promise((res) => setTimeout(res, 2));
  }
  assert.equal(done, true);
  return value;
}

for (const dark of [false, true]) {
  test(`E2 (${dark ? "dark" : "light"}): entering edit on a page card keeps linked references visible in place`, async () => {
    const h = harness({
      dark,
      pageBlocks: [],
      linkedRefs: [
        { uid: "ref000001", string: "Ref one", page: "Page A" },
        { uid: "ref000002", string: "Ref two", page: "Page B" },
        { uid: "ref000003", string: "Ref three", page: "Page C" },
        { uid: "ref000004", string: "Ref four", page: "Page D" },
      ],
    });
    try {
      const card = h.shell();
      assert.equal(h.root.classList.contains("pxd-root--dark"), dark);
      const refsBefore = card.querySelector(".pxd-refs");
      assert.ok(refsBefore, "linked refs present before edit");
      assert.match(refsBefore.querySelector(".pxd-refs__toggle").textContent, /4 linked references/);

      h.host.renderPage = (el) => {
        const input = h.doc.createElement("textarea");
        input.className = "rm-block__input";
        input.id = "block-input-card-body-outline-uid-Wet-new00001";
        el.append(input);
      };

      const ok = await settle(h, h.r.enterEdit(h.uid));
      assert.equal(ok, true);
      assert.equal(card.classList.contains("pxd-item--editing"), true);
      const refsDuring = card.querySelector(".pxd-refs");
      assert.ok(refsDuring, "linked references must stay visible while editing a page card");
      assert.match(refsDuring.querySelector(".pxd-refs__toggle").textContent, /4 linked references/);
      // Clicking the linked refs toggle still expands its list while editing.
      refsDuring.querySelector(".pxd-refs__toggle").dispatchEvent({ type: "click", stopPropagation() {}, preventDefault() {} });
      assert.equal(refsDuring.querySelector(".pxd-refs__toggle").getAttribute("aria-expanded"), "true");

      await settle(h, h.r.exitEdit());
      assert.ok(card.querySelector(".pxd-refs"), "linked references remain after exiting edit");
    } finally {
      h.done();
    }
  });
}

test("E2: entering edit on a page card with existing children keeps them on screen while renderPage hydrates", async () => {
  const h = harness({
    pageBlocks: [
      { uid: "kid00001", string: "First bullet", children: [] },
      { uid: "kid00002", string: "Second bullet", children: [] },
    ],
  });
  try {
    const card = h.shell();
    assert.ok(card.querySelector('[data-pxd-row="kid00001"]'));
    let mountEditor = null;
    h.host.renderPage = (el) => {
      // Async renderPage: mounts live outline on a later tick.
      mountEditor = () => {
        const ta = h.doc.createElement("textarea");
        ta.className = "rm-block__input";
        ta.id = "block-input-card-body-outline-uid-Wet-kid00001";
        el.append(ta);
      };
    };

    const entering = h.r.enterEdit(h.uid);
    // Right after renderPage is invoked (before async hydration finishes), existing children must still be visible.
    assert.ok(card.querySelector('[data-pxd-row="kid00001"]'), "existing children must not vanish before renderPage hydrates");
    assert.ok(mountEditor, "renderPage was invoked");
    mountEditor();
    const ok = await settle(h, entering);
    assert.equal(ok, true);
    assert.equal(card.querySelector(".pxd-item__ghost"), null, "ghost drops once renderPage has mounted");
    await settle(h, h.r.exitEdit({ silent: true }));
  } finally {
    h.done();
  }
});

test("E2 CSS: edited bullet dot and textarea match unedited lines (no focus transform/border/font blow-up)", () => {
  // Focused/active bullets must not grow via host theme transform, scale, border, padding or box-shadow.
  assert.match(OUTLINE_CSS, /\.pxd-page-edit[^}]*\.rm-bullet__inner[^{]*\{[^}]*transform:\s*none\s*!important/);
  assert.match(OUTLINE_CSS, /\.pxd-page-edit[^}]*\.rm-bullet__inner[^{]*\{[^}]*border:\s*0\s*!important/);
  assert.match(OUTLINE_CSS, /\.pxd-page-edit[^}]*\.rm-bullet__inner[^{]*\{[^}]*max-width:\s*var\(--pxd-ol-dot\)\s*!important/);
  assert.match(OUTLINE_CSS, /\.pxd-page-edit[^}]*:focus-within[^}]*\.rm-bullet__inner/);
  // Textarea in page editor must inherit the card's font size and lock transform so edited text matches display lines.
  assert.match(OUTLINE_CSS, /\.pxd-page-edit[^}]*textarea[^{]*\{[^}]*font-size:\s*inherit\s*!important/);
  assert.match(PAGE_EDIT_CSS, /\.pxd-item--page\.pxd-item--editing\s*>\s*\.pxd-item__body\s*>\s*\.pxd-item__editor\.pxd-page-edit[^{]*\{[^}]*flex:\s*0 1 auto/);
  assert.match(PAGE_EDIT_CSS, /\.pxd-item--page\.pxd-item--editing\s*>\s*\.pxd-item__body\s*>\s*\.pxd-refs/);
});
