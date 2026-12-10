// R7 A1-a: Delete board from its tile. Counts for a made-up board, the hold with an owned clock, store cleanup, the
// Undo rebuild's order and props, and the tile menu's item set.
import test from "node:test";
import assert from "node:assert/strict";

import { createDomStub } from "./fixtures/dom-stub.js";
import {
  HOLD_MIN_BLOCKS, HOLD_MS, UNDO_MAX_BLOCKS, deleteLines, outsideRefs, readDeletePlan, rebuildSnapshot, snapshotOf,
  staleBoardKeys, summarizeBoard,
} from "../src/model/board-delete.js";
import { createDeleteDialog } from "../src/view/board-delete-dialog.js";
import { createBoardDeleter } from "../src/view/board-delete-flow.js";
import { tileMenuItems } from "../src/view/atlas-view.js";

// A made-up board: a section with two cards, a page-ref card, a block-ref card pointing outside, an arrow, and a nested
// board that holds one card and a nested board of its own with two cards.
const block = (uid, string, extra = {}, kids = []) => ({ ":block/uid": uid, ":block/string": string, ...extra, ":block/children": kids.map((k, i) => ({ ":block/order": i, ...k })) });
function madeUpBoard() {
  return block("brdRoot01", "{{[[diagram]]:Garden plan}}", { ":block/order": 3, ":block/open": false, ":block/props": { ":plexus": { ":v": 2 } }, ":block/_children": [{ ":block/uid": "pageUid01" }] }, [
    block("secBeds01", "Raised beds", { ":block/props": { ":plexus": { ":type": "section", ":x": 10, ":y": 20 } } }, [
      block("cardTom01", "Tomatoes", { ":block/props": { ":plexus": { ":type": "card", ":x": 1, ":y": 2, ":color": "red" } } }),
      block("cardBas01", "Basil", { ":block/heading": 2, ":block/text-align": "center" }),
    ]),
    block("cardPag01", "[[Seed catalogue]]"),
    block("cardRef01", "((outside1))"),
    block("edgesBox1", "Connections", { ":block/props": { ":plexus": { ":type": "edges" } } }, [block("edgeOne01", "[[Tomatoes]] → [[Basil]]")]),
    block("brdKid001", "{{[[diagram]]:Shed}}", { ":children/view-type": ":numbered" }, [
      block("cardSaw01", "Saw"),
      block("brdKid002", "{{[[diagram]]:Toolbox}}", {}, [block("cardHam01", "Hammer"), block("cardNai01", "Nails")]),
    ]),
  ]);
}

test("A1-a counts: cards, sections, arrows, pointer cards, nested boards with card totals, blocks", () => {
  const s = summarizeBoard(madeUpBoard());
  assert.equal(s.title, "Garden plan");
  assert.deepEqual({ cards: s.own.cards, sections: s.own.sections, arrows: s.own.arrows, pointer: s.own.pointerCards }, { cards: 4, sections: 1, arrows: 1, pointer: 2 });
  assert.deepEqual(s.boards.map((b) => [b.uid, b.depth, b.cards, b.totalCards]), [["brdKid001", 1, 1, 3], ["brdKid002", 2, 2, 2]]);
  assert.equal(s.blocks, 13);
  assert.equal(s.all.cards, 7);
  assert.equal(s.shapes, false);
  const lines = deleteLines({ summary: s, refs: { sources: [], breaks: [], brokenBlocks: 0 }, followers: [], undoable: true });
  const byKey = Object.fromEntries(lines.map((l) => [l.key, l.text]));
  assert.match(byKey.own, /4 cards, 1 section and 1 arrow/);
  // R7 A2: the boards straight inside first (the tile's footer number), then the total with the deeper ones.
  assert.match(byKey.boards, /^And 1 board inside it \(2 counting the boards inside those\) with 3 cards: Shed \(3 cards\)\.$/);
  assert.match(byKey.blocks, /^13 blocks in all/);
  assert.match(byKey.stays, /^2 cards point/);
  assert.match(byKey.undo, /12 seconds/);
});

test("A1-a references: a ref to a board is a source, a ref to any other block breaks, refs from inside are ignored", () => {
  const s = summarizeBoard(madeUpBoard());
  const rows = [
    { ":block/uid": "cardTom01", ":block/string": "Tomatoes", ":block/_refs": [{ ":block/uid": "far000001", ":block/string": "see ((cardTom01))", ":block/page": { ":node/title": "Planting notes" } }, { ":block/uid": "edgeOne01", ":block/string": "x" }] },
    { ":block/uid": "cardBas01", ":block/string": "Basil", ":block/_refs": [{ ":block/uid": "far000002", ":block/string": "((cardBas01))", ":block/page": { ":node/title": "Kitchen" } }] },
    { ":block/uid": "brdKid001", ":block/string": "{{[[diagram]]:Shed}}", ":block/_refs": [{ ":block/uid": "far000003", ":block/string": "{{diagram ((brdKid001))}}" }] },
  ];
  const r = outsideRefs(rows, s);
  assert.deepEqual(r.breaks.map((b) => [b.target, b.page]), [["cardTom01", "Planting notes"], ["cardBas01", "Kitchen"]]);
  assert.equal(r.brokenBlocks, 2);
  assert.deepEqual(r.sources.map((b) => b.target), ["brdKid001"]);
});

test("A1-a plan: no Plexus undo over the size cap or with Roam diagram shapes; hold from 25 blocks or any nested board", () => {
  const pull = (tree) => ({ pull: () => tree, pullMany: () => [] });
  const small = block("brdSmall1", "{{[[diagram]]:Three}}", { ":block/_children": [{ ":block/uid": "pg" }] }, [block("c1xxxxxxx", "a"), block("c2xxxxxxx", "b"), block("c3xxxxxxx", "c")]);
  const p1 = readDeletePlan(pull(small), "brdSmall1");
  assert.equal(p1.hold, false);
  assert.equal(p1.undoable, true);
  assert.deepEqual(p1.boardUids, ["brdSmall1"]);
  assert.equal(readDeletePlan(pull(madeUpBoard()), "brdRoot01").hold, true, "a nested board needs the hold");
  const many = block("brdMany01", "{{[[diagram]]:Many}}", { ":block/_children": [{ ":block/uid": "pg" }] }, Array.from({ length: HOLD_MIN_BLOCKS - 1 }, (_, i) => block(`m${String(i).padStart(8, "0")}`, "x")));
  assert.equal(readDeletePlan(pull(many), "brdMany01").hold, true);
  const shapes = block("brdShape1", "{{[[diagram]]}}", { ":block/_children": [{ ":block/uid": "pg" }] }, [block("shape0001", "x", { ":diagram.node/data": { position: {} } })]);
  const p3 = readDeletePlan(pull(shapes), "brdShape1");
  assert.equal(p3.undoable, false);
  assert.match(deleteLines(p3).find((l) => l.key === "undo").text, /Roam's own diagram shapes/);
  const huge = block("brdHuge01", "{{[[diagram]]}}", { ":block/_children": [{ ":block/uid": "pg" }] }, Array.from({ length: UNDO_MAX_BLOCKS }, (_, i) => block(`h${String(i).padStart(8, "0")}`, "x")));
  assert.equal(readDeletePlan(pull(huge), "brdHuge01").undoable, false);
  assert.equal(readDeletePlan({ pull: () => null }, "gone00001"), null, "a missing block has no plan");
});

test("A1-a undo snapshot: pre-order with the same uids, orders, open, heading, alignment, view type and props", async () => {
  const snap = snapshotOf(madeUpBoard());
  assert.equal(snap.parentUid, "pageUid01");
  assert.deepEqual(snap.ops.map((o) => o.uid), ["brdRoot01", "secBeds01", "cardTom01", "cardBas01", "cardPag01", "cardRef01", "edgesBox1", "edgeOne01", "brdKid001", "cardSaw01", "brdKid002", "cardHam01", "cardNai01"]);
  const root = snap.ops[0];
  assert.deepEqual([root.parentUid, root.order, root.open], ["pageUid01", 3, false]);
  const bas = snap.ops.find((o) => o.uid === "cardBas01");
  assert.deepEqual([bas.parentUid, bas.order, bas.heading, bas.textAlign], ["secBeds01", 1, 2, "center"]);
  assert.equal(snap.ops.find((o) => o.uid === "brdKid001").viewType, "numbered");
  assert.deepEqual(snap.ops.find((o) => o.uid === "cardTom01").props, { plexus: { type: "card", x: 1, y: 2, color: "red" } });
  // Paced rebuild: parents before children, batches of 15 per second, an existing uid skipped.
  let t = 0;
  const waits = [];
  const made = [];
  const res = await rebuildSnapshot(snap, {
    create: async (op) => { made.push(op.uid); },
    exists: (uid) => uid === "cardPag01",
    sleep: async (ms) => { waits.push(ms); t += ms; },
    now: () => t,
    batch: 4,
    batchMs: 1000,
  });
  assert.equal(res.ok, true);
  assert.equal(res.skipped, 1);
  assert.equal(made.length, 12);
  assert.ok(!made.includes("cardPag01"));
  for (const op of snap.ops) {
    if (!made.includes(op.uid) || !made.includes(op.parentUid)) continue;
    assert.ok(made.indexOf(op.parentUid) < made.indexOf(op.uid), `${op.parentUid} before ${op.uid}`);
  }
  assert.deepEqual(waits, [1000, 1000], "12 creates in batches of 4 wait twice");
});

test("A1-a store cleanup: only the deleted boards' per-board keys go", () => {
  const keys = [
    "plexus-diagram:vp:garden:brdRoot01",
    "plexus-diagram:vp:garden:brdRoot01@side",
    "plexus-diagram:visit:garden:brdKid001",
    "plexus-diagram:collapsed:garden:brdKid002",
    "plexus-diagram:sketch:garden:brdKid001",
    "plexus-diagram:h:garden:brdRoot01",
    "plexus-diagram:follow-left:garden:brdRoot01",
    "plexus-diagram:sidebar-mode:garden:brdRoot01",
    "plexus-diagram:vp:garden:brdRoot012",
    "plexus-diagram:vp:garden:otherBrd1",
    "plexus-diagram:atlas-recent:garden",
    "unrelated:brdRoot01",
  ];
  const gone = staleBoardKeys(keys, ["brdRoot01", "brdKid001", "brdKid002"]);
  assert.deepEqual(gone, keys.slice(0, 8));
});

test("A1-a tile menu: Delete is last, after a divider, danger, only for Plexus boards and only with a delete path", () => {
  const plexus = { uid: "a", kind: "plexus", parent: null };
  const items = tileMenuItems(plexus, { canRename: true, canDelete: true });
  assert.deepEqual(items.map((i) => i[1]), ["open", "sidebar", "goto", "rename", "copyref", "delete"]);
  assert.deepEqual(items.at(-1)[2], { danger: true, divider: true });
  assert.equal(items.at(-1)[0], "Delete board…");
  assert.ok(!tileMenuItems(plexus, { canRename: true }).some((i) => i[1] === "delete"), "no Delete without a delete path");
  assert.ok(!tileMenuItems({ uid: "n", kind: "roam" }, { canDelete: true }).some((i) => i[1] === "delete"), "a native diagram is not deleted");
});

function dialogSetup(plan) {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  const doc = stub.document;
  // An owned clock: timers fire only when the test advances it.
  let clock = 0;
  const due = [];
  const later = (fn, ms) => {
    const t = { at: clock + ms, fn, off: false };
    due.push(t);
    return () => { t.off = true; };
  };
  const advance = (ms) => {
    clock += ms;
    for (const t of due.filter((x) => !x.off && x.at <= clock)) { t.off = true; t.fn(); }
  };
  const confirmed = [];
  const dialog = createDeleteDialog({ doc, win: stub.window, plan, later, onConfirm: async () => { confirmed.push(clock); } });
  return { stub, restore, doc, dialog, advance, confirmed };
}
const smallPlan = { uid: "brdSmall1", title: "Three", summary: { blocks: 4, own: { cards: 3, sections: 0, arrows: 0, pointerCards: 0 }, boards: [], all: { pointerCards: 0 } }, refs: { sources: [], breaks: [], brokenBlocks: 0 }, followers: [], undoable: true, hold: false };
const bigPlan = { ...smallPlan, uid: "brdBig001", title: "Big", summary: { ...smallPlan.summary, blocks: 91 }, hold: true };
const tick = () => new Promise((r) => setImmediate(r));

test("A1-a dialog: Cancel focused, Enter never deletes, Esc cancels, one click deletes a small board", async () => {
  const s = dialogSetup(smallPlan);
  try {
    assert.equal(s.doc.activeElement, s.dialog.cancelButton);
    assert.match(s.dialog.root.textContent, /Delete "Three"\?/);
    s.dialog.deleteButton.focus();
    s.stub.dispatch(s.dialog.deleteButton, "keydown", { key: "Enter" });
    assert.equal(s.confirmed.length, 0, "Enter does not delete");
    s.stub.dispatch(s.dialog.deleteButton, "click");
    await tick();
    assert.equal(s.confirmed.length, 1);
    assert.equal(s.dialog.isOpen(), false);
    const s2 = dialogSetup(smallPlan);
    s2.stub.dispatch(s2.doc.body, "keydown", { key: "Escape" });
    assert.equal(s2.dialog.isOpen(), false);
    assert.equal(s2.confirmed.length, 0);
  } finally { s.restore(); }
});

test("A1-a dialog hold: a larger board deletes only after a full 1 s hold; releasing early cancels; held Space works", async () => {
  const s = dialogSetup(bigPlan);
  try {
    const go = s.dialog.deleteButton;
    assert.match(go.textContent, /Hold to delete 91 blocks/);
    s.stub.dispatch(go, "click");
    assert.equal(s.confirmed.length, 0, "a click does not delete a held board");
    s.stub.dispatch(go, "pointerdown", { button: 0 });
    assert.ok(go.classList.contains("pxd-atlas-del__btn--holding"));
    s.advance(HOLD_MS - 1);
    s.stub.dispatch(go, "pointerup", { button: 0 });
    s.advance(10);
    await tick();
    assert.equal(s.confirmed.length, 0, "released at 999 ms: nothing deleted");
    assert.match(s.dialog.root.textContent, /Released early/);
    go.focus();
    s.stub.dispatch(go, "keydown", { key: " " });
    s.advance(HOLD_MS / 2);
    s.stub.dispatch(go, "keydown", { key: " ", repeat: true });
    s.advance(HOLD_MS / 2);
    await tick();
    assert.equal(s.confirmed.length, 1, "a held Space deletes at 1 s");
    assert.equal(s.confirmed[0], HOLD_MS * 2 + 9, "1 s after the Space went down");
  } finally { s.restore(); }
});

test("A1-a flow: one write, tiles dropped, stores cleared, Undo toast; Undo rebuilds; busy and missing refuse", async () => {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  try {
    const tree = madeUpBoard();
    let present = new Set([...summarizeBoard(tree).uids, "pageUid01"]);
    const writes = [];
    const host = {
      api: { data: { pull: (p, eid) => (present.has(eid[1]) ? tree : null) } },
      pullMany: () => [],
      blockExists: (uid) => present.has(uid),
      deleteBlock: async (uid) => { writes.push(["delete", uid]); present = new Set(["pageUid01"]); },
      createBlock: async (op) => { writes.push(["create", op.uid, op.parentUid, op.order]); present.add(op.uid); return op.uid; },
    };
    const toasts = [];
    const dropped = [];
    const view = { isOpen: () => true, toast: (o) => { toasts.push(o); return { update() {}, close() {} }; }, dropTiles: async (u) => { dropped.push(u); } };
    const removed = [];
    const index = { entries: () => [], removeBoards: (u) => removed.push(u), touchAll() {}, refresh: async () => {} };
    const forgot = [];
    let busyWhy = null;
    // R7 A3: timers run when the test says (with timers that ran at once, the whole undo window would end inside the delete).
    const timers = [];
    const later = (fn) => { const t = { fn, live: true }; timers.push(t); return () => { t.live = false; }; };
    const runTimers = () => { for (const t of timers.splice(0)) if (t.live) t.fn(); };
    const deleter = createBoardDeleter({
      doc: stub.document, win: stub.window, host, index: () => index, view: () => view,
      later, sleep: async () => {},
      busy: () => busyWhy, forget: (u) => { forgot.push(u); return ["plexus-diagram:vp:g:brdRoot01"]; },
    });
    busyWhy = "This board is still saving. Try again in a moment.";
    assert.equal(deleter.ask("brdRoot01"), null);
    assert.equal(toasts.at(-1).message, busyWhy);
    busyWhy = null;
    const dlg = deleter.ask("brdRoot01");
    assert.ok(dlg?.isOpen());
    dlg.deleteButton.focus();
    stub.dispatch(dlg.deleteButton, "pointerdown", { button: 0 });
    runTimers(); // the hold
    await tick(); await tick(); await tick();
    assert.deepEqual(writes, [["delete", "brdRoot01"]], "one write");
    assert.deepEqual(dropped, [["brdRoot01", "brdKid001", "brdKid002"]]);
    assert.deepEqual(removed, [["brdRoot01", "brdKid001", "brdKid002"]]);
    assert.deepEqual(forgot, [["brdRoot01", "brdKid001", "brdKid002"]]);
    const t = toasts.at(-1);
    assert.equal(t.message, 'Deleted "Garden plan" (13 blocks)');
    assert.equal(t.ms, 12000);
    assert.equal(t.action.label, "Undo");
    t.action.run();
    for (let i = 0; i < 20; i += 1) await tick();
    const creates = writes.filter((w) => w[0] === "create");
    assert.equal(creates.length, 13);
    assert.deepEqual(creates[0], ["create", "brdRoot01", "pageUid01", 3]);
    assert.equal(toasts.at(-1).message, 'Restored "Garden plan"');
    present = new Set();
    assert.equal(deleter.ask("brdRoot01"), null);
    assert.equal(toasts.at(-1).message, "This board no longer exists");
  } finally { restore(); }
});

test("A1-a shell cleanup: recents, visits and hand-arranged spots of the deleted boards go; others stay", async () => {
  const { createAtlasShell, recentKey, visitedKey } = await import("../src/atlas-shell.js");
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  try {
    const storage = stub.window.localStorage;
    storage.setItem(recentKey("G"), JSON.stringify(["brdSmall1", "keepMe001"]));
    storage.setItem(visitedKey("G"), JSON.stringify({ brdSmall1: 5, keepMe001: 6 }));
    let arranged = { G: { Garden: { "b:brdSmall1": { x: 1, y: 2 }, "b:keepMe001": { x: 3, y: 4 } } } };
    const writes = [];
    const tree = block("brdSmall1", "{{[[diagram]]:Three}}", { ":block/_children": [{ ":block/uid": "pg" }] }, [block("c1xxxxxxx", "a")]);
    let present = true;
    const host = {
      api: { data: { pull: () => (present ? tree : null) } },
      pullMany: () => [],
      blockExists: () => present,
      deleteBlock: async (uid) => { writes.push(uid); present = false; },
    };
    let viewArgs = null;
    const forgot = [];
    const toasts = [];
    const shell = createAtlasShell({
      doc: stub.document, win: stub.window, host, history: { state: null, pushState() {}, replaceState() {}, back() {} },
      storage, graph: () => "G", idle: () => () => {},
      arrangedStore: { read: () => arranged, write: (v) => { arranged = JSON.parse(JSON.stringify(v)); } },
      forgetBoards: (uids) => { forgot.push(uids); return []; },
      factories: {
        index: () => ({ prewarm() {}, get: () => null, entries: () => [], removeBoards() {}, dispose() {} }),
        actions: () => ({ canDrop: () => ({}), move: async () => ({}) }),
        view: (args) => { viewArgs = args; return { show() {}, hide() {}, isOpen: () => true, toast: (o) => { toasts.push(o); return { update() {}, close() {} }; }, dropTiles: async () => {}, destroy() {} }; },
      },
    });
    assert.ok(shell.ensure());
    assert.equal(typeof viewArgs.onDelete, "function", "the view gets a delete path");
    viewArgs.onDelete("brdSmall1");
    const dlg = shell.deleter()?.isOpen() ? stub.document.querySelector(".pxd-atlas-del") : null;
    assert.ok(dlg, "the dialog is open");
    stub.dispatch(dlg.querySelector(".pxd-atlas-del__btn--danger"), "click");
    for (let i = 0; i < 6; i += 1) await tick();
    assert.deepEqual(writes, ["brdSmall1"]);
    assert.deepEqual(forgot, [["brdSmall1"]]);
    // R7 A3: the lists keep the board through the undo window (an Undo finds them as they were); then they let go.
    assert.deepEqual(JSON.parse(storage.getItem(recentKey("G"))), ["brdSmall1", "keepMe001"]);
    for (let i = 0; i < 20 && stub.flushTimers(); i += 1) { /* the window's looks, one a second */ }
    assert.deepEqual(JSON.parse(storage.getItem(recentKey("G"))), ["keepMe001"]);
    assert.deepEqual(JSON.parse(storage.getItem(visitedKey("G"))), { keepMe001: 6 });
    stub.flushTimers?.();
    assert.deepEqual(arranged.G.Garden, { "b:keepMe001": { x: 3, y: 4 } });
    assert.match(toasts.at(-1).message, /Deleted "Three" \(2 blocks\)/);
    shell.dispose();
  } finally { restore(); }
});

test("A1-a snapshot store: remove drops a board's snapshots (main and per-kind) from memory and the database", async () => {
  const { createBoardSnapStore } = await import("../src/host/boardsnap-store.js");
  const { createFakeIDB } = await import("./fixtures/fake-idb.js");
  const { SNAP_VERSION } = await import("../src/model/boardsnap.js");
  const idb = createFakeIDB({ later: queueMicrotask });
  const snap = (uid) => ({ v: SNAP_VERSION, uid, stamp: "s", items: [], rects: [] });
  const store = createBoardSnapStore({ indexedDB: idb, graph: "G", debounceMs: 0, idle: (fn) => fn() });
  await store.ready;
  store.set("brdGone01", snap("brdGone01"));
  store.set("brdGone01@side", snap("brdGone01"));
  store.set("brdKeep01", snap("brdKeep01"));
  for (let i = 0; i < 10; i += 1) await tick();
  await store.flush();
  await store.remove("brdGone01");
  assert.equal(store.has("brdGone01"), false);
  assert.equal(store.has("brdGone01@side"), false);
  assert.equal(store.has("brdKeep01"), true);
  await store.dispose();
  const again = createBoardSnapStore({ indexedDB: idb, graph: "G", debounceMs: 0, idle: (fn) => fn() });
  await again.ready;
  assert.equal(again.has("brdGone01"), false, "gone after a reload too");
  assert.equal(again.has("brdKeep01"), true);
  await again.dispose();
});

test("A1-a Roam's own undo during the undo window: the index reads again and the toast says Restored; else the watch stops", async () => {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  try {
    const tree = madeUpBoard();
    const all = [...summarizeBoard(tree).uids, "pageUid01"];
    let present = new Set(all);
    const host = {
      api: { data: { pull: (p, eid) => (present.has(eid[1]) ? tree : null) } },
      pullMany: () => [],
      blockExists: (uid) => present.has(uid),
      deleteBlock: async () => { present = new Set(["pageUid01"]); },
      createBlock: async (op) => { present.add(op.uid); return op.uid; },
    };
    const timers = [];
    const later = (fn) => { const t = { fn, live: true }; timers.push(t); return () => { t.live = false; }; };
    const runTimers = () => { let n = 0; while (timers.length) { const t = timers.shift(); if (t.live) { n += 1; t.fn(); } } return n; };
    const toasts = [];
    let closed = 0;
    const view = { isOpen: () => true, toast: (o) => { toasts.push(o); return { update() {}, close() { closed += 1; } }; }, dropTiles: async () => {} };
    let refreshes = 0;
    const index = { entries: () => [], removeBoards() {}, touchAll() {}, refresh: async () => { refreshes += 1; } };
    const make = () => createBoardDeleter({ doc: stub.document, win: stub.window, host, index: () => index, view: () => view, later, sleep: async () => {} });

    let deleter = make();
    let dlg = deleter.ask("brdRoot01");
    dlg.deleteButton.focus();
    stub.dispatch(dlg.deleteButton, "pointerdown", { button: 0 });
    for (let i = 0; i < 6; i += 1) await tick();
    runTimers();
    for (let i = 0; i < 6; i += 1) await tick();
    assert.equal(toasts.at(-1).action?.label, "Undo");
    assert.equal(refreshes, 0, "no read while the board stays deleted");
    present = new Set(all); // Roam's Cmd+Z put the subtree back
    assert.equal(runTimers(), 1, "one look finds it");
    assert.equal(refreshes, 1, "the index reads again");
    assert.equal(closed, 1, "the Undo toast goes");
    assert.equal(toasts.at(-1).message, 'Restored "Garden plan"');
    assert.equal(deleter.last().undone, true);
    assert.equal(timers.length, 0);

    present = new Set(all);
    deleter = make();
    dlg = deleter.ask("brdRoot01");
    dlg.deleteButton.focus();
    stub.dispatch(dlg.deleteButton, "pointerdown", { button: 0 });
    for (let i = 0; i < 6; i += 1) await tick();
    runTimers();
    for (let i = 0; i < 6; i += 1) await tick();
    let looks = 0;
    for (let i = 0; i < 40 && timers.length; i += 1) looks += runTimers();
    assert.equal(looks, 12, "one look a second for the 12 s undo window, then it stops");
    assert.equal(refreshes, 1);
  } finally { restore(); }
});
