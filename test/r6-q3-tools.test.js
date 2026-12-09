// Round 6 Q3: defects found in the second live check of mind maps, the tool bar and the Add menu.
import assert from "node:assert/strict";
import test from "node:test";

import { resetSharedBgBudget } from "../src/bg-budget.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { mindDropAt, mindLayout, nodeSize } from "../src/model/mind-tree.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createDomStub } from "./fixtures/dom-stub.js";

// A host whose renderBlock acts like Roam: a click on the view div swaps in a focused textarea.
function editingHost() {
  const view = (holder, doc) => {
    const div = doc.createElement("div");
    div.className = "rm-block__input";
    div.addEventListener("mousedown", () => {
      const ta = doc.createElement("textarea");
      ta.className = "rm-block-input";
      ta.value = "Topic";
      ta.setSelectionRange = () => {};
      div.remove();
      holder.append(ta);
      ta.focus();
    });
    holder.append(div);
  };
  return {
    graph: "g", renderString(el, s) { el.textContent = s; }, renderPage() {}, unmount() {},
    renderBlock(holder) { view(holder, holder.ownerDocument || globalThis.document); return null; },
    pagePreview: () => ({ uid: "pg", exists: true, blocks: [] }), pullTree: () => [], blockString: () => null, pageUid: () => null, invalidateUndo() {},
  };
}

async function mindBoard() {
  const stub = createDomStub();
  const restoreDom = stub.install();
  const realNow = globalThis.performance.now;
  resetSharedBgBudget();
  const board = buildBoard({
    ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Test}}", ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [{ ":block/uid": "mindQ3a01", ":block/string": "Topic", ":block/order": 0, ":block/open": true, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":mind": {} } }, ":block/children": [] }],
  });
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), busy: false,
    on() { return () => {}; }, release() {}, setLinkMode() {},
  };
  for (const name of ["commitMove", "commitRects", "deleteItems", "setString", "undo", "redo"]) session[name] = () => Promise.resolve(null);
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host: editingHost(), session, mountEl, settings: { get: () => undefined }, version: "1.0.0", autofocus: false, fullscreen: true });
  const pump = setInterval(() => { stub.flushFrames(); stub.flushIdle(); }, 2);
  const until = async (ok, ms = 3000) => { const end = Date.now() + ms; while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 5)); };
  const holder = () => view.root.querySelector('[data-mind-node="mindQ3a01"]');
  const editingNode = () => view.root.querySelector(".pxd-mind__node--editing");
  const ta = () => { const ae = stub.document.activeElement; return ae && ae.tagName?.toLowerCase() === "textarea" && holder()?.contains(ae) ? ae : null; };
  const startEdit = async () => {
    await new Promise((r) => setTimeout(r, 20));
    view.controller.select(["mindQ3a01"]);
    stub.dispatch(stub.window, "keydown", { key: "Enter" });
    stub.dispatch(stub.window, "keyup", { key: "Enter" });
    await until(() => ta() && editingNode());
    // Past the editor's hydrate wait (900 ms cap), so its guard is on.
    const end = Date.now() + 1200; while (Date.now() < end) { stub.flushTimers(); await new Promise((r) => setTimeout(r, 10)); }
  };
  const close = () => { clearInterval(pump); view.dispose(); globalThis.performance.now = realNow; resetSharedBgBudget(); restoreDom(); };
  return { stub, view, holder, editingNode, ta, startEdit, until, close };
}

// Q2's outside defect 2: a crumb click opened the map over the board; Roam's focus went, the node kept its edit look.
test("Q3: a mind node edit ends when focus leaves the node for something outside it", async () => {
  const f = await mindBoard();
  try {
    await f.startEdit();
    assert.ok(f.ta(), "the node is in edit");
    const input = f.ta();
    const outside = f.stub.document.createElement("button");
    f.stub.document.body.append(outside);
    f.stub.dispatch(outside, "pointerdown", { button: 0 });
    outside.focus();
    f.stub.dispatch(input, "focusout", { relatedTarget: outside });
    for (let i = 0; i < 10; i += 1) { f.stub.flushTimers(); await new Promise((r) => setTimeout(r, 5)); }
    await f.until(() => !f.editingNode(), 500);
    assert.ok(!f.editingNode(), "the node no longer shows as edited");
  } finally { f.close(); }
});

test("Q3: a mind node edit ends after a press outside it even when focus only drops to the page", async () => {
  const f = await mindBoard();
  try {
    await f.startEdit();
    const input = f.ta();
    const outside = f.stub.document.createElement("div");
    f.stub.document.body.append(outside);
    f.stub.dispatch(outside, "pointerdown", { button: 0 });
    input.blur();
    f.stub.dispatch(input, "focusout", { relatedTarget: null });
    for (let i = 0; i < 10; i += 1) { f.stub.flushTimers(); await new Promise((r) => setTimeout(r, 5)); }
    await f.until(() => !f.editingNode(), 500);
    assert.ok(!f.editingNode(), "the node no longer shows as edited");
  } finally { f.close(); }
});

test("Q3: focus dropped to the page with no press outside (Roam re-rendering the block) keeps the mind node edit", async () => {
  const f = await mindBoard();
  try {
    await f.startEdit();
    const input = f.ta();
    input.blur();
    f.stub.dispatch(input, "focusout", { relatedTarget: null });
    for (let i = 0; i < 10; i += 1) { f.stub.flushTimers(); await new Promise((r) => setTimeout(r, 5)); }
    assert.ok(f.editingNode(), "the node is still in edit");
  } finally { f.close(); }
});

// Live: after Tab and Enter added nodes, the map's shell lost pxd-item--mind (the shell's class re-sync rebuilt its
// class list, and only the body render set it). A click on a node then picked nothing.
test("Q3: a mind map's shell keeps its mind class through a class re-sync, and never shows as fixed height", async () => {
  const f = await mindBoard();
  try {
    await new Promise((r) => setTimeout(r, 20));
    const shell = () => f.view.root.querySelector('.pxd-item[data-uid="mindQ3a01"]');
    assert.ok(shell()?.classList.contains("pxd-item--mind"), "mounted as a map");
    f.view.controller.select(["mindQ3a01"]);
    f.stub.flushFrames();
    await new Promise((r) => setTimeout(r, 20));
    f.stub.flushFrames();
    assert.ok(shell()?.classList.contains("pxd-item--selected"), "the shell re-synced its classes");
    assert.ok(shell()?.classList.contains("pxd-item--mind"), "still a map after the re-sync");
    assert.ok(!shell()?.classList.contains("pxd-item--fixedh"), "a map never shows the fixed-height pin");
  } finally { f.close(); }
});

// Live: "Alpha", "Beta" and "Zero" broke into "Alph / a" in first-branch boxes: the width estimate left out the box's
// border and used the regular weight's advance for bold type.
test("Q3: a node's box is wide enough for its title at its weight, inside its border", () => {
  // Advances measured for Inter in Roam (em per character): 600 at 14 px, 700 at 17 px.
  const measured = { 1: { Alpha: 0.559, Beta: 0.551, Zero: 0.557 }, 0: { Root: 0.566 } };
  const padX = { 0: 16, 1: 11 };
  const border = { 0: 4, 1: 3 };
  for (const depth of [0, 1]) {
    for (const [word, em] of Object.entries(measured[depth])) {
      const s = nodeSize(word, depth);
      const text = word.length * s.font * em;
      assert.ok(s.w - padX[depth] * 2 - border[depth] >= text, `${word} at depth ${depth}: ${s.w} px box fits ${text.toFixed(1)} px of text`);
      assert.equal(s.lines, 1);
    }
  }
});
