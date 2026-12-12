// R10 Y2 item 6: a board brought back by Roam's own undo (Cmd+Z after the 12 s Undo window, which tells the library
// nothing) shows its library row again when the board block comes back, with no new search.
import assert from "node:assert/strict";
import test from "node:test";

import { createPanel } from "../src/view/panel.js";
import { createLibraryPreview, PREVIEW_MAX_AGE } from "../src/host/library-preview.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const timers = { later: () => () => {}, frame: () => () => {} };
const boardRow = (uid, title) => ({ string: `((${uid}))`, text: title, kind: "board", label: "board" });

function setup() {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const boards = new Map([["brdY2b001", [[0, 0]]], ["brdY2b002", [[0, 0], [300, 0]]]]);
  const watches = new Map();
  let browses = 0;
  const host = {
    browse: () => { browses += 1; return { rows: [boardRow("brdY2b001", "One"), boardRow("brdY2b002", "Two")], queries: [] }; },
    pullEntity: (_pattern, uid) => {
      const cards = boards.get(uid);
      if (!cards) return null;
      return {
        ":block/uid": uid,
        ":edit/time": 1,
        ":block/children": cards.map(([x, y], i) => ({ ":block/uid": `${uid}c${i}`, ":block/string": `Card ${i}`, ":block/props": { ":plexus": { ":x": x, ":y": y, ":w": 200, ":h": 100 } } })),
      };
    },
    watchBlock: (uid, cb) => {
      const list = watches.get(uid) || [];
      list.push(cb);
      watches.set(uid, list);
      return () => { const l = watches.get(uid) || []; const i = l.indexOf(cb); if (i >= 0) l.splice(i, 1); if (!l.length) watches.delete(uid); };
    },
  };
  let clock = 1000;
  const queue = [];
  const preview = createLibraryPreview({ host, later: (fn) => { queue.push(fn); return () => {}; }, now: () => clock });
  const flush = () => { for (let i = 0; i < 50 && queue.length; i += 1) queue.shift()(); };
  const panel = createPanel({ doc: stub.document, root, host, timers: { ...timers, now: () => clock }, on: { preview, isOnBoard: () => false } });
  panel.open("search");
  const cell = (uid) => [...root.querySelectorAll(".pxd-panel__row")].find((r) => r.dataset.string === `((${uid}))`) || null;
  const shown = (uid) => { const r = cell(uid); return Boolean(r) && r.style.display !== "none" && !r.classList.contains("pxd-panel__row--gone"); };
  return { restore, panel, boards, watches, flush, cell, shown, browses: () => browses, advance: (ms) => { clock += ms; } };
}

const until = async (check, what) => {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return;
    await new Promise((r) => setImmediate(r));
  }
  assert.fail(`timed out waiting for ${what}`);
};

test("Y2-6: a board brought back by Roam's undo shows its row again, with no new search", async () => {
  const f = setup();
  try {
    await until(() => f.cell("brdY2b002"), "the rows");
    f.flush();
    f.boards.delete("brdY2b002");
    f.advance(PREVIEW_MAX_AGE + 1);
    f.panel.refreshMarks({ structural: true });
    f.flush();
    assert.equal(f.shown("brdY2b002"), false, "the deleted board's row hides");
    assert.ok(f.watches.has("brdY2b002"), "the hidden row watches its board block");
    assert.ok(!f.watches.has("brdY2b001"), "a live board row is not watched");
    const browses = f.browses();
    // Roam's undo, long after the 12 s window: only the block comes back.
    f.boards.set("brdY2b002", [[0, 0], [300, 0]]);
    for (const cb of [...(f.watches.get("brdY2b002") || [])]) cb({ ":block/string": "{{[[diagram]]}}", ":block/uid": "brdY2b002" });
    f.flush();
    await until(() => f.shown("brdY2b002"), "the row back");
    assert.equal(f.browses(), browses, "no new search ran");
    assert.ok(!f.watches.has("brdY2b002"), "the watch ends once the board is back");
  } finally {
    f.restore();
  }
});

test("Y2-6: a new search drops the hidden rows' watches", async () => {
  const f = setup();
  try {
    await until(() => f.cell("brdY2b002"), "the rows");
    f.flush();
    f.boards.delete("brdY2b002");
    f.advance(PREVIEW_MAX_AGE + 1);
    f.panel.refreshMarks({ structural: true });
    f.flush();
    assert.ok(f.watches.has("brdY2b002"));
    f.panel.close();
    assert.ok(!f.watches.has("brdY2b002"), "closing the panel ends the watch");
  } finally {
    f.restore();
  }
});
