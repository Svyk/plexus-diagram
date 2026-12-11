// R8 LA-b: with the Boards chip on, a deleted board leaves the results at the next mark refresh, a board brought back
// by Undo comes back, and board cells' counts and minimaps follow the board. Made-up boards only.
import assert from "node:assert/strict";
import test from "node:test";

import { createPanel } from "../src/view/panel.js";
import { createLibraryPreview, PREVIEW_MAX_AGE } from "../src/host/library-preview.js";
import { createBoardDeleter } from "../src/view/board-delete-flow.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const timers = { later: () => () => {}, frame: () => () => {} };
const boardRow = (uid, title) => ({ string: `((${uid}))`, text: title, kind: "board", label: "board" });

// A made-up graph of boards: uid -> card boxes. The preview reader pulls from it; nothing else does.
function graphOf() {
  const boards = new Map([
    ["brdLAb001", [[0, 0], [300, 0]]],
    ["brdLAb002", [[0, 0]]],
    ["brdLAb003", [[0, 0], [0, 200], [300, 200]]],
  ]);
  const pulls = [];
  const host = {
    pullEntity: (pattern, uid) => {
      pulls.push(uid);
      const cards = boards.get(uid);
      if (!cards) return null;
      return {
        ":block/uid": uid,
        ":edit/time": 1,
        ":block/children": cards.map(([x, y], i) => ({ ":block/uid": `${uid}c${i}`, ":block/string": `Card ${i}`, ":block/props": { ":plexus": { ":x": x, ":y": y, ":w": 200, ":h": 100 } } })),
      };
    },
  };
  return { boards, host, pulls };
}

function setup() {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const g = graphOf();
  // An owned clock and an owned queue: reads run only when the test flushes.
  let clock = 1000;
  const queue = [];
  const preview = createLibraryPreview({ host: g.host, later: (fn) => { queue.push(fn); return () => {}; }, now: () => clock });
  const flush = () => { for (let i = 0; i < 50 && queue.length; i += 1) queue.shift()(); };
  const rows = [boardRow("brdLAb001", "Board one"), boardRow("brdLAb002", "Board two"), boardRow("brdLAb003", "Board three")];
  // R8 LA-f1: the panel's clock is the same owned clock, so its once-per-preview-age follow gate sees the advances.
  const panel = createPanel({ doc: stub.document, root, host: { browse: () => ({ rows, queries: [] }) }, timers: { ...timers, now: () => clock }, on: { preview, isOnBoard: () => false } });
  panel.open("search");
  const cell = (uid) => [...root.querySelectorAll(".pxd-panel__row")].find((r) => r.dataset.string === `((${uid}))`) || null;
  const shown = (uid) => {
    const r = cell(uid);
    return Boolean(r) && r.style.display !== "none" && !r.classList.contains("pxd-panel__row--gone");
  };
  const age = (uid) => (cell(uid)?.querySelector(".pxd-panel__cell-age")?.textContent || "").split(" · ")[0];
  const rects = (uid) => cell(uid)?.querySelectorAll(".pxd-panel__cell-map rect").length || 0;
  return { stub, restore, root, panel, preview, g, flush, cell, shown, age, rects, advance: (ms) => { clock += ms; } };
}

const until = async (check, what) => {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return;
    await new Promise((r) => setImmediate(r));
  }
  assert.fail(`timed out waiting for ${what}`);
};

test("LA-b: a deleted board's row leaves at the next mark refresh, no new search; Undo brings it back", async () => {
  const f = setup();
  try {
    await until(() => f.cell("brdLAb003"), "the rows");
    f.flush();
    assert.equal(f.age("brdLAb002"), "1 card");
    const searches = f.root.querySelectorAll(".pxd-panel__row").length;
    // The board goes (the map's delete). A mark refresh after the cached read is old enough hides its row.
    f.g.boards.delete("brdLAb002");
    f.advance(PREVIEW_MAX_AGE + 1);
    f.panel.refreshMarks({ structural: true });
    f.flush();
    assert.equal(f.shown("brdLAb002"), false, "the deleted board is not listed");
    assert.equal(f.shown("brdLAb001"), true);
    assert.equal(f.root.querySelectorAll(".pxd-panel__row").length, searches, "no new search ran");
    // Undo: the board is back. The delete flow says so, and the row shows again at once.
    f.g.boards.set("brdLAb002", [[0, 0]]);
    f.panel.boardsChanged();
    f.flush();
    assert.equal(f.shown("brdLAb002"), true, "the restored board is listed again");
  } finally { f.restore(); }
});

test("LA-b: a delete tells the panel at once, inside the preview's cache time", async () => {
  const f = setup();
  try {
    await until(() => f.cell("brdLAb001"), "the rows");
    f.flush();
    f.g.boards.delete("brdLAb001");
    f.panel.boardsChanged();
    f.flush();
    assert.equal(f.shown("brdLAb001"), false);
    // Keys skip the hidden row: Down from the search field lands on the next live one.
    const input = f.root.querySelector(".pxd-panel__input");
    f.stub.dispatch(input, "keydown", { key: "ArrowDown" });
    const active = f.root.querySelector(".pxd-panel__row--active");
    assert.equal(active?.dataset.string || "", "((brdLAb002))");
  } finally { f.restore(); }
});

test("LA-b: a restore drops the cached read of a board the list no longer shows, so its next row paints it whole", async () => {
  const f = setup();
  try {
    await until(() => f.cell("brdLAb002"), "the rows");
    f.flush();
    f.g.boards.delete("brdLAb002");
    f.panel.boardsChanged(["brdLAb002"]);
    f.flush();
    // A search that ran while the board was gone listed it no more.
    f.cell("brdLAb002").remove();
    f.g.boards.set("brdLAb002", [[0, 0], [300, 0]]);
    f.panel.boardsChanged(["brdLAb002"]);
    let got = null;
    f.preview.request("board:brdLAb002", (v) => { got = v; });
    f.flush();
    assert.equal(got?.missing === true, false, "the read after the restore is not the cached 'missing'");
    assert.equal(got?.count, 2);
  } finally { f.restore(); }
});

test("LA-b: a board cell's count and minimap follow the board", async () => {
  const f = setup();
  try {
    await until(() => f.cell("brdLAb001"), "the rows");
    f.flush();
    assert.equal(f.age("brdLAb001"), "2 cards");
    const before = f.rects("brdLAb001");
    assert.ok(before >= 2, "a minimap with the cards");
    f.g.boards.set("brdLAb001", [[0, 0], [300, 0], [0, 200], [300, 200], [600, 0]]);
    // Within the cache time a plain refresh reads nothing new.
    const pulls = f.g.pulls.length;
    f.panel.refreshMarks({ structural: true });
    f.flush();
    assert.equal(f.g.pulls.length, pulls, "a fresh cached read costs no pull");
    f.advance(PREVIEW_MAX_AGE + 1);
    f.panel.refreshMarks({ structural: true });
    f.flush();
    assert.equal(f.age("brdLAb001"), "5 cards");
    assert.ok(f.rects("brdLAb001") > before, "the minimap shows the new cards");
    assert.equal(f.cell("brdLAb001").querySelectorAll(".pxd-panel__cell-map").length, 1, "one minimap, not two");
  } finally { f.restore(); }
});

test("LA-b: a closed panel reads nothing on a mark refresh; it follows when it opens again", async () => {
  const f = setup();
  try {
    await until(() => f.cell("brdLAb002"), "the rows");
    f.flush();
    f.panel.close();
    f.g.boards.delete("brdLAb002");
    f.panel.boardsChanged();
    const pulls = f.g.pulls.length;
    f.panel.refreshMarks({ structural: true });
    f.flush();
    assert.equal(f.g.pulls.length, pulls, "no read for a hidden panel");
    f.panel.open("search");
    f.flush();
    assert.equal(f.shown("brdLAb002"), false);
  } finally { f.restore(); }
});

test("LA-b: the delete flow tells its listeners after a delete and after its Undo", async () => {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  try {
    const kid = (uid, string) => ({ ":block/uid": uid, ":block/string": string, ":block/order": 0 });
    const tree = { ":block/uid": "brdLAb009", ":block/string": "{{[[diagram]]:Shed}}", ":block/order": 1, ":block/props": { ":plexus": { ":v": 2 } }, ":block/_children": [{ ":block/uid": "pageLAb01" }], ":block/children": [kid("cardLAb91", "Saw")] };
    let present = new Set(["brdLAb009", "cardLAb91", "pageLAb01"]);
    const host = {
      api: { data: { pull: (p, eid) => (present.has(eid[1]) ? tree : null) } },
      pullMany: () => [],
      blockExists: (uid) => present.has(uid),
      deleteBlock: async () => { present = new Set(["pageLAb01"]); },
      createBlock: async (op) => { present.add(op.uid); return op.uid; },
    };
    const told = [];
    const toasts = [];
    const view = { isOpen: () => true, toast: (o) => { toasts.push(o); return { update() {}, close() {} }; }, dropTiles: async () => {}, claimFocus: () => true, focusOnArrival() {} };
    const index = { entries: () => [], removeBoards() {}, touchAll() {}, refresh: async () => {} };
    const deleter = createBoardDeleter({
      doc: stub.document, win: stub.window, host, index: () => index, view: () => view,
      later: () => () => {}, sleep: async () => {}, busy: () => null, forget: () => [],
      changed: (uids) => told.push(uids.join(",")),
    });
    const dlg = deleter.ask("brdLAb009");
    stub.dispatch(dlg.deleteButton, "click", { button: 0 });
    await until(() => told.length === 1, "the delete told");
    assert.deepEqual(told, ["brdLAb009"]);
    await until(() => toasts.some((t) => t.action?.label === "Undo"), "the Undo offer");
    toasts.find((t) => t.action?.label === "Undo").action.run();
    await until(() => told.length === 2, "the Undo told");
    assert.deepEqual(told, ["brdLAb009", "brdLAb009"]);
  } finally { restore(); }
});

test("LA-f5: the foot recounts when a board row goes and when it comes back, with Not on this board off", async () => {
  const f = setup();
  try {
    await until(() => f.cell("brdLAb003"), "the rows");
    f.flush();
    const foot = () => f.root.querySelector(".pxd-panel__libfoot-count").textContent;
    await until(() => /^3 results/.test(foot()), "the first count");
    f.g.boards.delete("brdLAb002");
    f.panel.boardsChanged(["brdLAb002"]);
    f.flush();
    await until(() => /^2 results/.test(foot()), "the count without the deleted board");
    f.g.boards.set("brdLAb002", [[0, 0]]);
    f.panel.boardsChanged(["brdLAb002"]);
    f.flush();
    await until(() => /^3 results/.test(foot()), "the count with the board back");
  } finally { f.restore(); }
});
