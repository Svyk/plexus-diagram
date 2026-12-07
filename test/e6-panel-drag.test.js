import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { DEFAULT_SIZES } from "../src/model/schema.js";
import { mountBoardView, planDroppedCards } from "../src/view/board-view.js";
import { CARD_MIME } from "../src/view/panel.js";
import { beginPanelDrag, endPanelDrag, onPanelDragEnd, panelDrag, panelGrab } from "../src/view/panel-drag.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const dt = (data) => ({ getData: (t) => data[t] ?? "", types: Object.keys(data), effectAllowed: "copy", dropEffect: "none" });

test("E6: the drop lands the first card under the grab point; the rest keep their stack below it", () => {
  const card = { w: 300, h: 120 };
  const plain = planDroppedCards([{ string: "((aaaaaaaaa))" }, { string: "((bbbbbbbbb))" }], { card, at: { x: 1000, y: 500 } });
  assert.deepEqual(plain.map(({ x, y }) => [x, y]), [[850, 440], [850, 584]], "no grab: centred, as before");
  const grabbed = planDroppedCards([{ string: "((aaaaaaaaa))" }, { string: "((bbbbbbbbb))" }], { card, at: { x: 1000, y: 500 }, grab: { fx: 0.25, fy: 0.18 } });
  assert.equal(grabbed[0].x, 1000 - 300 * 0.25);
  assert.equal(grabbed[0].y, 500 - 120 * 0.18);
  assert.equal(grabbed[1].y - grabbed[0].y, 120 + 24);
  assert.equal(grabbed[1].x, grabbed[0].x);
});

test("E6: the drag state keeps the row's string, title, kind, size and grab; the end tells listeners once", () => {
  const ends = [];
  const off = onPanelDragEnd((why) => ends.push(why));
  try {
    assert.deepEqual(panelGrab({ pointerX: 10, rowLeft: 0, rowWidth: 200 }), { fx: 0.12, fy: 0.18 }, "kept off the edge");
    assert.deepEqual(panelGrab({ pointerX: 100, rowLeft: 0, rowWidth: 200 }), { fx: 0.5, fy: 0.18 });
    beginPanelDrag({ string: "[[Alpha]]", title: "  Alpha\n page ", kind: "page", size: { w: 0, h: 5 }, grab: { fx: 0.3, fy: 0.2 }, from: { left: 1, top: 2, width: 200, height: 30 } });
    const d = panelDrag();
    assert.equal(d.string, "[[Alpha]]");
    assert.equal(d.title, "Alpha page");
    assert.equal(d.size, null, "a size with no width is the board default");
    assert.deepEqual(d.grab, { fx: 0.3, fy: 0.2 });
    endPanelDrag("drop");
    endPanelDrag("dragend");
    assert.equal(panelDrag(), null);
    assert.deepEqual(ends, ["drop"]);
  } finally {
    off();
    endPanelDrag();
  }
});

function mount({ children = [] } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  stub.localStorage.setItem("plexus-diagram:vp:Svy:board0001", JSON.stringify({ x: 0, y: 0, zoom: 0.5 }));
  const board = buildBoard({
    ":block/uid": "board0001",
    ":block/string": "{{[[diagram]]:Test}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": children,
  });
  const mutations = [];
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), busy: false, mutations,
    on: () => () => {},
    release() {},
    setLinkMode() {},
    addRefCards(list) { mutations.push(["addRefCards", list]); return Promise.resolve(["n1"]); },
  };
  const host = {
    graph: "Svy",
    renderString() {}, renderBlock() {}, renderPage() {}, unmount() {},
    pagePreview: () => null, pullTree: () => [], blockString: () => null, pageUid: () => null,
    openBlock() {}, openInSidebar() {}, searchPages: () => [], searchBlocks: () => [], related: () => [],
    cardStringForUid: (u) => `((${u}))`,
  };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "1.1.0" });
  stub.flushFrames();
  return { stub, restore, view, mutations };
}

const section = {
  ":block/uid": "sectA0001",
  ":block/string": "Section A",
  ":block/order": 0,
  ":block/props": { ":plexus": { ":type": "section", ":x": 0, ":y": 0, ":w": 1200, ":h": 800 } },
  ":block/children": [],
};

test("E6: a panel row over the board shows a card-shaped ghost at landing size and board zoom; the section it lands in lights", () => {
  const f = mount({ children: [section] });
  try {
    const { w, h } = DEFAULT_SIZES.card;
    beginPanelDrag({ string: "((aaaaaaaaa))", title: "Alpha block", kind: "block", grab: { fx: 0.5, fy: 0.18 } });
    // Board zoom 0.5: client (100, 80) is world (200, 160), inside the section.
    f.stub.dispatch(f.view.root, "dragover", { clientX: 100, clientY: 80, dataTransfer: dt({ [CARD_MIME]: "" }) });
    const ghost = f.view.root.querySelector(".pxd-ghost");
    assert.ok(ghost, "the ghost is drawn from dragover");
    assert.ok(ghost.classList.contains("pxd-ghost--panel"));
    assert.equal(ghost.style.width, `${w}px`, "landing width");
    assert.equal(ghost.style.height, `${h}px`, "landing height");
    assert.equal(ghost.querySelector(".pxd-ghost__text").textContent, "Alpha block");
    assert.ok(ghost.querySelector(".pxd-ghost__icon.bp3-icon-paragraph"), "the kind icon");
    const shell = f.view.root.querySelector('[data-uid="sectA0001"]');
    assert.ok(shell.hasAttribute("data-pxd-hover") || shell.classList.contains("pxd-item--drop"), "the section takes the drop highlight");

    // A second dragover moves the same ghost (no new node).
    f.stub.dispatch(f.view.root, "dragover", { clientX: 120, clientY: 90, dataTransfer: dt({ [CARD_MIME]: "" }) });
    assert.equal(f.view.root.querySelectorAll(".pxd-ghost").length, 1);

    // Leaving the board hides the ghost at once and the section lets go.
    f.stub.dispatch(f.view.root, "dragleave", { relatedTarget: null });
    assert.ok(ghost.classList.contains("pxd-ghost--away"));
    assert.equal(shell.hasAttribute("data-pxd-hover") || shell.classList.contains("pxd-item--drop"), false);

    // Back over the board, then the drop: one card under the grab point; the ghost lands and goes.
    f.stub.dispatch(f.view.root, "dragover", { clientX: 100, clientY: 80, dataTransfer: dt({ [CARD_MIME]: "" }) });
    assert.equal(ghost.classList.contains("pxd-ghost--away"), false);
    f.stub.dispatch(f.view.root, "drop", { clientX: 100, clientY: 80, dataTransfer: dt({ [CARD_MIME]: "((aaaaaaaaa))", "text/plain": "((aaaaaaaaa))" }) });
    const [, list] = f.mutations.find((row) => row[0] === "addRefCards");
    assert.equal(list.length, 1);
    assert.equal(list[0].x, 200 - w * 0.5);
    assert.equal(list[0].y, 160 - h * 0.18);
    assert.equal(panelDrag(), null, "state cleared on drop");
    assert.ok(ghost.classList.contains("pxd-ghost--land"));
    f.stub.flushTimers();
    assert.equal(Boolean(f.view.root.querySelector(".pxd-ghost")), false, "nothing left behind");
  } finally {
    endPanelDrag();
    f.view.dispose();
    f.restore();
  }
});

test("E6: Escape (dragend with no drop) removes the ghost; other drags and dispose leave nothing", () => {
  const f = mount();
  try {
    beginPanelDrag({ string: "[[Beta]]", title: "Beta", kind: "page" });
    f.stub.dispatch(f.view.root, "dragover", { clientX: 100, clientY: 80, dataTransfer: dt({ [CARD_MIME]: "" }) });
    const ghost = f.view.root.querySelector(".pxd-ghost");
    assert.ok(ghost);
    endPanelDrag("dragend");
    assert.ok(ghost.classList.contains("pxd-ghost--cancel"));
    f.stub.flushTimers();
    assert.equal(Boolean(f.view.root.querySelector(".pxd-ghost")), false);

    // A drag that is not a panel row (files, Roam blocks) draws no ghost, even with stale state.
    beginPanelDrag({ string: "x", title: "x" });
    f.stub.dispatch(f.view.root, "dragover", { clientX: 100, clientY: 80, dataTransfer: dt({ "roam/block-uid-list": "aaaaaaaaa" }) });
    assert.equal(Boolean(f.view.root.querySelector(".pxd-ghost")), false);
    f.stub.dispatch(f.view.root, "dragover", { clientX: 100, clientY: 80, dataTransfer: dt({ [CARD_MIME]: "" }) });
    assert.ok(f.view.root.querySelector(".pxd-ghost"));
    f.view.dispose();
    const left = f.stub.document.querySelector(".pxd-ghost--panel");
    assert.ok(!left || left.classList.contains("pxd-ghost--cancel"), "dispose cancels the ghost");
  } finally {
    endPanelDrag();
    try { f.view.dispose(); } catch { /* done */ }
    f.restore();
  }
});

test("E6: every panel card row records the drag, hides the native drag image, and clears on dragend", () => {
  const src = readFileSync(new URL("../src/view/panel.js", import.meta.url), "utf8");
  assert.equal((src.match(/startCardDrag\(event, r, \{ string/g) || []).length, 3, "every card row passes its string");
  assert.equal((src.match(/listenRow\(r, "dragend", endCardDrag\)/g) || []).length, 3, "and clears on dragend");
  assert.match(src, /setDragImage\?\.\(img, 0, 0\)/);
});

test("E6: the ghost CSS hides off the board at once and uses theme tokens only", () => {
  const css = readFileSync(new URL("../src/css/panel-drag.css", import.meta.url), "utf8");
  assert.match(css, /\.pxd-ghost--away \{\s*opacity: 0;\s*transition: none;/);
  assert.doesNotMatch(css, /#[0-9a-f]{3,6}\b/i);
  assert.doesNotMatch(css, /pxd-atlas/);
});
