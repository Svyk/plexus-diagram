// R7 A3: fixes from review round 1 of the board delete. Made-up boards only.
import test from "node:test";
import assert from "node:assert/strict";

import { createDomStub } from "./fixtures/dom-stub.js";
import { summarizeBoard } from "../src/model/board-delete.js";
import { createBoardDeleter } from "../src/view/board-delete-flow.js";

const tick = () => new Promise((r) => setImmediate(r));
const ticks = async (n = 8) => { for (let i = 0; i < n; i += 1) await tick(); };
const block = (uid, string, extra = {}, kids = []) => ({ ":block/uid": uid, ":block/string": string, ...extra, ":block/children": kids.map((k, i) => ({ ":block/order": i, ...k })) });
const board = (kids) => block("brdRoot01", "{{[[diagram]]:Garden plan}}", { ":block/order": 3, ":block/props": { ":plexus": { ":v": 2 } }, ":block/_children": [{ ":block/uid": "pageUid01" }] }, kids);

// A fake Roam over a tree that the test can change, a view that records, an index that records, and a timer queue the
// test runs by hand (the undo window is a count of these).
function rig(tree0, opts = {}) {
  let tree = tree0;
  let present = new Set([...summarizeBoard(tree).uids, "pageUid01"]);
  const writes = [];
  const host = {
    api: { data: { pull: (p, eid) => (present.has(eid[1]) ? tree : null) } },
    pullMany: () => [],
    blockExists: (uid) => present.has(uid),
    deleteBlock: async (uid) => { writes.push(["delete", uid]); present = new Set(["pageUid01"]); },
    createBlock: async (op) => {
      if (opts.failAt != null && writes.filter((w) => w[0] === "create").length === opts.failAt) { opts.failAt = null; throw new Error("parent gone"); }
      writes.push(["create", op.uid]);
      present.add(op.uid);
      return op.uid;
    },
  };
  const toasts = [];
  const dropped = [];
  const view = {
    isOpen: () => true,
    toast: (o) => { const h = { o, closed: false, text: o.message, update(t) { h.text = t; }, close() { h.closed = true; } }; toasts.push(h); return h; },
    dropTiles: async (u) => { dropped.push(u); },
    claimFocus: () => true,
  };
  const removed = [];
  const index = { entries: () => [], removeBoards: (u) => removed.push(u), touchAll() {}, refresh: async () => {} };
  const timers = [];
  const later = (fn) => { const t = { fn, live: true }; timers.push(t); return () => { t.live = false; }; };
  const runTimers = () => { let n = 0; for (const t of timers.splice(0)) if (t.live) { n += 1; t.fn(); } return n; };
  const forgot = [];
  const stored = [];
  const deleter = createBoardDeleter({
    doc: opts.doc, win: opts.win, host, index: () => index, view: () => view, later, sleep: async () => {},
    busy: () => null,
    forget: (u) => { forgot.push(u); return []; },
    forgetStored: (u) => { stored.push(u); return u.map((x) => `plexus-diagram:vp:G:${x}`); },
    docToast: opts.docToast,
  });
  return {
    host, view, index, deleter, writes, toasts, dropped, removed, forgot, stored, timers, runTimers,
    setTree(next) { tree = next; for (const u of summarizeBoard(next).uids) present.add(u); },
    present: () => present,
  };
}

test("A3-1: the plan is read again at confirm; a changed board updates the dialog and needs the confirm again", async () => {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  try {
    const small = board([block("cardTom01", "Tomatoes"), block("cardBas01", "Basil")]);
    const r = rig(small, { doc: stub.document, win: stub.window });
    const dlg = r.deleter.ask("brdRoot01");
    assert.match(dlg.root.textContent, /3 blocks in all/);
    // While the dialog is open a nested board lands in it: more blocks, one more board, and now the hold.
    r.setTree(board([block("cardTom01", "Tomatoes"), block("cardBas01", "Basil"), block("brdKid001", "{{[[diagram]]:Shed}}", {}, [block("cardSaw01", "Saw")])]));
    stub.dispatch(dlg.deleteButton, "click", { button: 0 });
    await ticks();
    assert.deepEqual(r.writes, [], "nothing deleted on the old plan");
    assert.ok(dlg.isOpen(), "the dialog stays");
    assert.match(dlg.root.textContent, /5 blocks in all/, "the new numbers, in place");
    assert.match(dlg.root.textContent, /And 1 board inside it/);
    assert.match(dlg.root.textContent, /changed while this was open/);
    assert.equal(dlg.phase(), "ready");
    assert.match(dlg.deleteButton.textContent, /Hold to delete 5 blocks/, "the hold starts over");
    stub.dispatch(dlg.deleteButton, "click", { button: 0 });
    await ticks();
    assert.deepEqual(r.writes, [], "a click is not enough now");
    stub.dispatch(dlg.deleteButton, "pointerdown", { button: 0 });
    r.runTimers(); // the hold's timer
    await ticks();
    assert.deepEqual(r.writes, [["delete", "brdRoot01"]]);
    assert.deepEqual(r.dropped, [["brdRoot01", "brdKid001"]], "the fresh plan's boards");
    assert.deepEqual(r.removed, [["brdRoot01", "brdKid001"]]);
    assert.match(r.toasts.at(-1).o.message, /\(5 blocks\)/, "the fresh count in the toast");
  } finally { restore(); }
});

test("A3-1: an unchanged board deletes at once with the fresh plan", async () => {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  try {
    const small = board([block("cardTom01", "Tomatoes")]);
    const r = rig(small, { doc: stub.document, win: stub.window });
    const dlg = r.deleter.ask("brdRoot01");
    // Same counts, a different string: not a change the dialog showed.
    r.setTree(board([block("cardTom01", "Tomatoes, two rows")]));
    stub.dispatch(dlg.deleteButton, "click", { button: 0 });
    await ticks();
    assert.deepEqual(r.writes, [["delete", "brdRoot01"]]);
    assert.ok(!dlg.isOpen());
  } finally { restore(); }
});
