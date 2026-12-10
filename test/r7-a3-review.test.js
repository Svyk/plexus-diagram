// R7 A3: fixes from review round 1 of the board delete. Made-up boards only.
import test from "node:test";
import assert from "node:assert/strict";

import { createDomStub } from "./fixtures/dom-stub.js";
import { readDeletePlan, summarizeBoard } from "../src/model/board-delete.js";
import { createBoardDeleter } from "../src/view/board-delete-flow.js";
import { createAtlasView } from "../src/view/atlas-view.js";

const tick = () => new Promise((r) => setImmediate(r));
const ticks = async (n = 8) => { for (let i = 0; i < n; i += 1) await tick(); };
const block = (uid, string, extra = {}, kids = []) => ({ ":block/uid": uid, ":block/string": string, ...extra, ":block/children": kids.map((k, i) => ({ ":block/order": i, ...k })) });
const board = (kids) => block("brdRoot01", "{{[[diagram]]:Garden plan}}", { ":block/order": 3, ":block/props": { ":plexus": { ":v": 2 } }, ":block/_children": [{ ":block/uid": "pageUid01" }] }, kids);

// A fake Roam over a tree that the test can change, a view that records, an index that records, and a timer queue the
// test runs by hand (the undo window is a count of these).
function rig(tree0, opts = {}) {
  const uidOf = (t) => t[":block/uid"];
  const trees = new Map([tree0, ...(opts.others || [])].map((t) => [uidOf(t), t]));
  let present = new Set(["pageUid01"]);
  for (const t of trees.values()) for (const u of summarizeBoard(t).uids) present.add(u);
  const writes = [];
  const host = {
    api: { data: { pull: (p, eid) => (present.has(eid[1]) ? trees.get(eid[1]) ?? null : null) } },
    pullMany: () => [],
    blockExists: (uid) => present.has(uid),
    deleteBlock: async (uid) => { writes.push(["delete", uid]); for (const u of summarizeBoard(trees.get(uid)).uids) present.delete(u); },
    createBlock: async (op) => {
      if (opts.failAt != null && writes.filter((w) => w[0] === "create").length === opts.failAt) { opts.failAt = null; throw new Error("parent gone"); }
      writes.push(["create", op.uid]);
      present.add(op.uid);
      return op.uid;
    },
  };
  const toasts = [];
  const dropped = [];
  const view = opts.view || {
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
    doc: opts.doc, win: opts.win, host, index: () => index, view: () => view, later, sleep: opts.sleep || (async () => {}),
    busy: () => null,
    forget: (u) => { forgot.push(u); return []; },
    forgetStored: (u) => { stored.push(u); return u.map((x) => `plexus-diagram:vp:G:${x}`); },
    docToast: opts.docToast,
  });
  return {
    host, view, index, deleter, writes, toasts, dropped, removed, forgot, stored, timers, runTimers,
    setTree(next) { trees.set(uidOf(next), next); for (const u of summarizeBoard(next).uids) present.add(u); },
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
    // Live 18:59: the note sat in the hint line, which a press clears; the button jumped up from under the pointer
    // and the hold let go. The note has its own line and stays through the press.
    const note = dlg.root.querySelector(".pxd-atlas-del__note");
    assert.match(note?.textContent || "", /changed while this was open/);
    assert.equal(dlg.phase(), "holding");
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

test("A3-2: a rebuild that stops part-way says how far it got, keeps a Retry until it completes, and a Retry continues", async () => {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  try {
    const kids = Array.from({ length: 9 }, (_, i) => block(`card${String(i).padStart(5, "0")}`, `Row ${i}`));
    const r = rig(board(kids), { doc: stub.document, win: stub.window, failAt: 4 });
    const dlg = r.deleter.ask("brdRoot01");
    stub.dispatch(dlg.deleteButton, "click", { button: 0 });
    await ticks();
    const offer = r.toasts.find((t) => t.o.action?.label === "Undo");
    assert.ok(offer, "the Undo toast");
    offer.o.action.run();
    await ticks(20);
    const partial = r.toasts.at(-1);
    assert.equal(partial.o.message, 'Restored 4 of 10 blocks of "Garden plan"');
    assert.equal(partial.o.action?.label, "Retry");
    assert.equal(partial.o.ms, 0, "it stays");
    assert.equal(partial.o.dismiss, true, "until the user dismisses it");
    assert.equal(r.deleter.working(), false);
    r.runTimers(); // time passes: the Retry does not run out with the undo window
    partial.o.action.run();
    await ticks(20);
    const creates = r.writes.filter((w) => w[0] === "create").map((w) => w[1]);
    assert.equal(creates.length, 10, "every block once");
    assert.equal(new Set(creates).size, 10);
    assert.equal(r.toasts.at(-1).o.message, 'Restored "Garden plan"');
  } finally { restore(); }
});

const MINI = { count: 1, aspect: 5 / 3, empty: false, bounds: { x: 0, y: 0, w: 100, h: 60 }, rects: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.2, type: "card", kind: "block", color: null, title: "A card" }], edges: [] };
const entry = (uid, extra = {}) => ({ uid, title: `Board ${uid}`, kind: "plexus", pageUid: "pg", pageTitle: "Garden", orderPath: [0], mini: MINI, miniState: "full", cards: 3, boards: 0, parent: null, ...extra });

function setupView(list, extra = {}) {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  const doc = stub.document;
  const mount = doc.createElement("div");
  doc.body.append(mount);
  let entries = list;
  const subs = new Set();
  let ver = 1;
  const index = {
    entries: () => entries, get: (uid) => entries.find((e) => e.uid === uid) || null, version: () => ver,
    subscribe: (fn) => { subs.add(fn); return () => subs.delete(fn); }, refresh: () => Promise.resolve(), ensureMinis() {},
  };
  const setEntries = (next, change = { membership: true, minis: [] }) => { entries = next; ver += 1; for (const fn of subs) fn(change); stub.flushFrames(); };
  const view = createAtlasView({
    doc, win: stub.window, mount, insets: () => ({ top: 40, right: 0, bottom: 0, left: 0 }), watchInsets: () => () => {},
    index, getRecent: () => [], flags: { atlasMotion: false },
    onOpen() {}, onOpenSidebar() {}, onGoTo() {}, onOpenPage() {}, onNew() {}, onConvert() {}, onCopyRef() {}, onClose() {}, onDelete() {},
    ...extra,
  });
  const root = mount.querySelector(".pxd-atlas");
  const canvas = root.querySelector(".pxd-atlas__canvas");
  view.show({ level: "Garden" });
  stub.flushFrames();
  return { stub, restore, doc, root, canvas, view, setEntries };
}

test("A3-2 view: a toast with dismiss stays and goes on Dismiss", () => {
  const t = setupView([entry("aaa")]);
  try {
    let ran = 0;
    t.view.toast({ message: "Restored 4 of 10 blocks", ms: 0, dismiss: true, action: { label: "Retry", run: () => { ran += 1; } } });
    const toastEl = t.root.querySelector(".pxd-atlas__toast");
    const d = toastEl.querySelector(".pxd-atlas__toast-dismiss");
    assert.ok(d, "a Dismiss button");
    assert.equal(d.textContent, "Dismiss");
    t.stub.dispatch(d, "click");
    assert.equal(toastEl.style.display, "none");
    assert.equal(ran, 0, "Dismiss is not Retry");
  } finally { t.restore(); }
});

test("A3-3: the map closing during the tile fade still finishes the delete: clean-up, index, and a second delete can start", async () => {
  const t = setupView([entry("brdRoot01", { orderPath: [0] }), entry("brdOther1", { orderPath: [1] })], { flags: {} });
  try {
    // The undo window's timers never run here, and the deleter's own sleep never ends: only the view settles the fade.
    const r = rig(board([block("cardTom01", "Tomatoes")]), { doc: t.doc, win: t.stub.window, view: t.view, sleep: () => new Promise(() => {}) });
    const dlg = r.deleter.ask("brdRoot01");
    t.stub.dispatch(dlg.deleteButton, "click", { button: 0 });
    await ticks();
    assert.deepEqual(r.writes, [["delete", "brdRoot01"]]);
    assert.equal(r.deleter.working(), true, "the fade is running");
    t.view.hide();
    await ticks();
    assert.equal(r.deleter.working(), false, "the delete finished");
    assert.deepEqual(r.removed, [["brdRoot01"]], "the index let go");
    assert.deepEqual(r.forgot, [["brdRoot01"]], "the stores let go");
    r.setTree(block("brdOther1", "{{[[diagram]]:Shed}}", { ":block/_children": [{ ":block/uid": "pageUid01" }] }, [block("cardSaw01", "Saw")]));
    const again = r.deleter.ask("brdOther1");
    assert.ok(again?.isOpen(), "a second delete can start");
    again.close();
  } finally { t.restore(); }
});

test("A3-3 view: dropTiles resolves when the map hides or is destroyed during the fade", async () => {
  const t = setupView([entry("aaa", { orderPath: [0] }), entry("bbb", { orderPath: [1] })], { flags: {} });
  try {
    let done = 0;
    void t.view.dropTiles(["aaa"]).then(() => { done += 1; });
    await ticks();
    assert.equal(done, 0, "fading");
    t.view.hide();
    await ticks();
    assert.equal(done, 1, "settled on hide");
    t.view.show({ level: "Garden" });
    t.stub.flushFrames();
    void t.view.dropTiles(["bbb"]).then(() => { done += 1; });
    t.view.destroy();
    await ticks();
    assert.equal(done, 2, "settled on destroy");
  } finally { t.restore(); }
});

test("A3-4: a keyboard hold lets go when the window loses focus, the tab is hidden, or the button loses focus", async () => {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  try {
    const kids = Array.from({ length: 30 }, (_, i) => block(`card${String(i).padStart(5, "0")}`, `Row ${i}`));
    const r = rig(board(kids), { doc: stub.document, win: stub.window });
    const dlg = r.deleter.ask("brdRoot01");
    const go = dlg.deleteButton;
    const holdThenLose = (lose) => {
      go.focus();
      stub.dispatch(go, "keydown", { key: " " });
      assert.equal(dlg.phase(), "holding");
      lose();
      assert.equal(dlg.phase(), "ready", "the hold is let go");
      r.runTimers(); // the hold's timer, if it were still armed
    };
    holdThenLose(() => stub.dispatch(stub.window, "blur"));
    holdThenLose(() => {
      Object.defineProperty(stub.document, "visibilityState", { value: "hidden", configurable: true });
      stub.dispatch(stub.document, "visibilitychange");
      Object.defineProperty(stub.document, "visibilityState", { value: "visible", configurable: true });
    });
    holdThenLose(() => stub.dispatch(go, "blur"));
    await ticks();
    assert.deepEqual(r.writes, [], "nothing deleted");
    dlg.close();
  } finally { restore(); }
});

test("A3-5: the delete dialog closes when the map hides, by any route", async () => {
  let hidden = 0;
  const t = setupView([entry("brdRoot01")], { onHide: () => { hidden += 1; } });
  try {
    t.view.hide({ fade: true });
    t.view.hide();
    assert.equal(hidden, 1, "the view says once that it hides");
    t.view.show({ level: "Garden" });
    t.view.destroy();
    assert.equal(hidden, 2, "a destroy hides too");
  } finally { t.restore(); }
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  try {
    const r = rig(board([block("cardTom01", "Tomatoes")]), { doc: stub.document, win: stub.window });
    const dlg = r.deleter.ask("brdRoot01");
    r.deleter.mapClosed();
    assert.ok(!dlg.isOpen(), "the dialog went with the map");
    assert.equal(stub.document.querySelector(".pxd-atlas-del"), null);
    await ticks();
    assert.deepEqual(r.writes, []);
  } finally { restore(); }
});

test("A3-5 shell: the view's hide closes the delete dialog", async () => {
  const { createAtlasShell } = await import("../src/atlas-shell.js");
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  try {
    const tree = block("brdSmall1", "{{[[diagram]]:Three}}", { ":block/_children": [{ ":block/uid": "pg" }] }, [block("c1xxxxxxx", "a")]);
    const host = { api: { data: { pull: () => tree } }, pullMany: () => [], blockExists: () => true, deleteBlock: async () => {} };
    let viewArgs = null;
    const shell = createAtlasShell({
      doc: stub.document, win: stub.window, host, history: { state: null, pushState() {}, replaceState() {}, back() {} },
      storage: stub.window.localStorage, graph: () => "G", idle: () => () => {},
      arrangedStore: { read: () => ({}), write() {} },
      forgetBoards: () => [],
      factories: {
        index: () => ({ prewarm() {}, get: () => null, entries: () => [], removeBoards() {}, dispose() {} }),
        actions: () => ({ canDrop: () => ({}), move: async () => ({}) }),
        view: (args) => { viewArgs = args; return { show() {}, hide() {}, isOpen: () => true, toast: () => ({ update() {}, close() {} }), dropTiles: async () => {}, destroy() {} }; },
      },
    });
    assert.ok(shell.ensure());
    viewArgs.onDelete("brdSmall1");
    assert.ok(shell.deleter()?.isOpen());
    viewArgs.onHide();
    assert.equal(shell.deleter().isOpen(), false);
    shell.dispose();
  } finally { restore(); }
});

const shed = () => block("brdOther1", "{{[[diagram]]:Shed}}", { ":block/order": 4, ":block/_children": [{ ":block/uid": "pageUid01" }] }, [block("cardSaw01", "Saw")]);
const undoOffers = (r) => r.toasts.filter((t) => t.o.action?.label === "Undo");
async function deleteNow(r, stub, uid) {
  const dlg = r.deleter.ask(uid);
  stub.dispatch(dlg.deleteButton, "click", { button: 0 });
  await ticks();
}

test("A3-6: pending Undos stack with one deadline 12 s after the newest delete; Undo takes the newest, then the next is offered for the time left", async () => {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  try {
    const r = rig(board([block("cardTom01", "Tomatoes")]), { doc: stub.document, win: stub.window, others: [shed()] });
    await deleteNow(r, stub, "brdRoot01");
    assert.equal(undoOffers(r).at(-1).o.ms, 12000);
    assert.equal(undoOffers(r).at(-1).o.keep, true, "an Undo toast is kept over other toasts");
    r.runTimers(); r.runTimers(); r.runTimers(); // 3 s
    await deleteNow(r, stub, "brdOther1");
    const second = undoOffers(r).at(-1);
    assert.match(second.o.message, /Shed/);
    assert.equal(second.o.ms, 12000, "the deadline moves to 12 s after the newest delete");
    assert.equal(r.deleter.pending(), 2);
    r.runTimers(); // 1 s
    second.o.action.run();
    await ticks(20);
    const next = undoOffers(r).at(-1);
    assert.match(next.o.message, /Garden plan/, "the next one is offered");
    assert.equal(next.o.ms, 11000, "for the time left");
    assert.equal(r.toasts.at(-1).o.message, 'Restored "Shed"');
    assert.equal(r.deleter.pending(), 1);
    next.o.action.run();
    await ticks(20);
    assert.equal(r.toasts.at(-1).o.message, 'Restored "Garden plan"');
    assert.equal(r.deleter.pending(), 0);
    assert.equal(r.writes.filter((w) => w[0] === "create").length, 4);
  } finally { restore(); }
});

test("A3-6: the shared deadline ends every pending Undo at once", async () => {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  try {
    const r = rig(board([block("cardTom01", "Tomatoes")]), { doc: stub.document, win: stub.window, others: [shed()] });
    await deleteNow(r, stub, "brdRoot01");
    for (let i = 0; i < 5; i += 1) r.runTimers();
    await deleteNow(r, stub, "brdOther1");
    let n = 0;
    for (let i = 0; i < 40 && r.timers.length; i += 1) n += r.runTimers();
    assert.equal(n, 12, "12 looks after the newest delete, then the window ends");
    assert.equal(r.deleter.pending(), 0);
  } finally { restore(); }
});

test("A3-6 view: a toast during an Undo toast shows as a second line; the Undo stays", () => {
  const t = setupView([entry("aaa")]);
  try {
    let undone = 0;
    t.view.toast({ message: 'Deleted "A" (3 blocks)', ms: 12000, keep: true, action: { label: "Undo", run: () => { undone += 1; } } });
    const note = t.view.toast({ message: "Arranged by hand", ms: 4000 });
    const lines = t.root.querySelectorAll(".pxd-atlas__toast-line");
    assert.equal(lines.length, 2, "two lines");
    assert.match(lines[0].textContent, /Deleted "A"/);
    assert.match(lines[1].textContent, /Arranged by hand/);
    note.close();
    const left = t.root.querySelectorAll(".pxd-atlas__toast-line");
    assert.equal(left.length, 1);
    t.stub.dispatch(left[0].querySelector(".pxd-atlas__toast-action"), "click");
    assert.equal(undone, 1, "the Undo still works");
    // Without an Undo up, a toast replaces the one before as it did.
    t.view.toast({ message: "One", ms: 4000 });
    t.view.toast({ message: "Two", ms: 4000 });
    const now = t.root.querySelectorAll(".pxd-atlas__toast-line");
    assert.equal(now.length, 1);
    assert.equal(now[0].textContent, "Two");
  } finally { t.restore(); }
});

test("A3-6: the map closing inside the window keeps the Undo on the page's own toast for the time left", async () => {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  try {
    const docToasts = [];
    const docToast = (o) => { const h = { o, closed: false, update() {}, close() { h.closed = true; } }; docToasts.push(h); return h; };
    let open = true;
    const r = rig(board([block("cardTom01", "Tomatoes")]), { doc: stub.document, win: stub.window, docToast });
    const isOpen = r.view.isOpen;
    r.view.isOpen = () => open && isOpen();
    await deleteNow(r, stub, "brdRoot01");
    r.runTimers(); r.runTimers();
    open = false;
    r.deleter.mapClosed();
    assert.equal(docToasts.length, 1, "the Undo moves to the page");
    assert.equal(docToasts[0].o.action.label, "Undo");
    assert.equal(docToasts[0].o.ms, 10000, "for the time left");
    docToasts[0].o.action.run();
    await ticks(20);
    assert.equal(r.writes.filter((w) => w[0] === "create").length, 2, "Undo from the page toast rebuilds");
    assert.equal(docToasts.at(-1).o.message, 'Restored "Garden plan"', "the result shows on the page too");
  } finally { restore(); }
});

test("A3-7: a board under a card's child rows is a nested board: counted, held, and in the boards that go", () => {
  const tree = board([
    block("cardTom01", "Tomatoes", {}, [
      block("rowOne001", "Notes on tomatoes", {}, [
        block("brdDeep01", "{{[[diagram]]:Seed trays}}", {}, [block("cardTray1", "Tray 1"), block("cardTray2", "Tray 2")]),
      ]),
    ]),
    block("cardBas01", "Basil"),
  ]);
  const s = summarizeBoard(tree);
  assert.deepEqual(s.boards.map((b) => [b.uid, b.depth, b.parentUid, b.cards]), [["brdDeep01", 1, "brdRoot01", 2]]);
  assert.equal(s.own.cards, 2, "A2's rule for the board's own cards: the card with rows is one card");
  const plan = readDeletePlan({ pull: () => tree, pullMany: () => [] }, "brdRoot01");
  assert.equal(plan.hold, true);
  assert.deepEqual(plan.boardUids, ["brdRoot01", "brdDeep01"]);
});

test("A3-8: a rename or a background refresh keeps the unfolded tile open with its filter and scroll; it folds only when its tile leaves", () => {
  const kids = (titles) => titles.map((title, i) => entry(`kid${i}`, { title, parent: "root", orderPath: [0, i] }));
  const names = Array.from({ length: 14 }, (_, i) => `Bed ${i}`);
  const base = [entry("root", { boards: 14 }), ...kids(names)];
  const t = setupView(base, { flags: { atlasMotion: false } });
  try {
    const canvas = t.canvas;
    const cur = t.view.stats().camera.zoom;
    t.stub.dispatch(canvas, "wheel", { ctrlKey: true, deltaY: -100 * Math.log(1 / cur), clientX: 700, clientY: 450 });
    t.stub.flushFrames();
    const r = t.view.nestChipScreenRect("root", "more");
    const at = { clientX: r.left + r.x + r.w / 2, clientY: r.top + r.y + r.h / 2, button: 0 };
    t.stub.dispatch(canvas, "pointerdown", at);
    t.stub.dispatch(canvas, "pointerup", at);
    const box = () => t.root.querySelector(".pxd-atlas__unfold");
    assert.ok(box(), "unfolded");
    const filter = box().querySelector(".pxd-atlas__unfold-filter");
    filter.value = "Bed 1";
    t.stub.dispatch(filter, "input");
    box().scrollTop = 40;
    // A chip renamed (the index reports names), then a background refresh (membership, nothing moved).
    const renamed = [entry("root", { boards: 14 }), ...kids(names.map((n, i) => (i === 12 ? "Bed 12 north" : n)))];
    t.setEntries(renamed, { names: true });
    assert.ok(box(), "a rename keeps it open");
    t.setEntries(renamed, { membership: true, minis: [] });
    assert.ok(box(), "a refresh keeps it open");
    assert.equal(box().querySelector(".pxd-atlas__unfold-filter"), filter, "the same filter field");
    assert.equal(filter.value, "Bed 1");
    assert.equal(box().scrollTop, 40, "the scroll stays");
    const shown = [...box().querySelectorAll(".pxd-atlas__unfold-chip-name")].map((x) => x.textContent);
    assert.ok(shown.includes("Bed 12 north"), shown.join("|"));
    assert.ok(!shown.includes("Bed 2"), "still filtered");
    // The tile it belongs to goes: it folds.
    t.setEntries([entry("other")]);
    assert.equal(box(), null);
  } finally { t.restore(); }
});

test("A3-9: with a chip's menu open, Enter and Space are the menu's: the chip under it is not pressed", () => {
  const list = [entry("root", { boards: 14 }), ...Array.from({ length: 14 }, (_, i) => entry(`kid${i}`, { title: `Bed ${i}`, parent: "root", orderPath: [0, i] }))];
  const t = setupView(list, { flags: { atlasMotion: false }, onOpen: (uid) => { opened.push(uid); } });
  const opened = [];
  try {
    const cur = t.view.stats().camera.zoom;
    t.stub.dispatch(t.canvas, "wheel", { ctrlKey: true, deltaY: -100 * Math.log(1 / cur), clientX: 700, clientY: 450 });
    t.stub.flushFrames();
    const r = t.view.nestChipScreenRect("root", "more");
    const at = { clientX: r.left + r.x + r.w / 2, clientY: r.top + r.y + r.h / 2, button: 0 };
    t.stub.dispatch(t.canvas, "pointerdown", at);
    t.stub.dispatch(t.canvas, "pointerup", at);
    const chip = [...t.root.querySelectorAll(".pxd-atlas__unfold-chip")].find((c) => c.dataset.uid === "kid3");
    chip.focus();
    t.stub.dispatch(chip, "contextmenu", { button: 2, clientX: 400, clientY: 300 });
    assert.ok(t.root.querySelector(".pxd-atlas__menu"), "the menu is up");
    for (const key of ["Enter", " "]) {
      const ev = t.stub.dispatch(chip, "keydown", { key });
      assert.equal(ev.defaultPrevented, true, `${JSON.stringify(key)} does not press the chip`);
    }
    assert.ok(t.root.querySelector(".pxd-atlas__unfold"), "still unfolded");
    assert.deepEqual(opened, []);
    // A key on a menu item itself is that item's.
    const item = t.root.querySelector(".pxd-atlas__menu-item");
    const ev = t.stub.dispatch(item, "keydown", { key: "Enter" });
    assert.equal(ev.defaultPrevented, false);
  } finally { t.restore(); }
});

test("A3-10: per-board stored values stay through the Undo window and go only when it ends without an Undo", async () => {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  try {
    const runOut = (r) => { for (let i = 0; i < 40 && r.timers.length; i += 1) r.runTimers(); };
    // No Undo: the surfaces and caches go at once, the stored values when the window ends.
    let r = rig(board([block("cardTom01", "Tomatoes")]), { doc: stub.document, win: stub.window });
    await deleteNow(r, stub, "brdRoot01");
    assert.deepEqual(r.forgot, [["brdRoot01"]], "surfaces, tabs and caches at once");
    assert.deepEqual(r.stored, [], "stored values kept for now");
    runOut(r);
    assert.deepEqual(r.stored, [["brdRoot01"]], "the window ended: they go");
    assert.deepEqual(r.deleter.last().keys, ["plexus-diagram:vp:G:brdRoot01"]);
    // Undo inside the window: they stay as they were.
    r = rig(board([block("cardTom01", "Tomatoes")]), { doc: stub.document, win: stub.window });
    await deleteNow(r, stub, "brdRoot01");
    undoOffers(r).at(-1).o.action.run();
    await ticks(20);
    runOut(r);
    assert.deepEqual(r.stored, []);
    // Roam's own undo seen by the watch: they stay too.
    r = rig(board([block("cardTom01", "Tomatoes")]), { doc: stub.document, win: stub.window });
    await deleteNow(r, stub, "brdRoot01");
    r.present().add("brdRoot01");
    r.present().add("cardTom01");
    runOut(r);
    assert.deepEqual(r.stored, []);
    assert.equal(r.deleter.last().undone, true);
  } finally { restore(); }
});

test("A3-11: one plural with thousands separators, in the dialog's lines and the toast", async () => {
  const { deleteLines, plural } = await import("../src/model/board-delete.js");
  assert.equal(plural(1, "block"), "1 block");
  assert.equal(plural(1500, "block"), "1,500 blocks");
  const kids = Array.from({ length: 1499 }, (_, i) => block(`c${String(i).padStart(8, "0")}`, `Row ${i}`));
  const tree = board(kids);
  const plan = readDeletePlan({ pull: () => tree, pullMany: () => [] }, "brdRoot01");
  const byKey = Object.fromEntries(deleteLines(plan).map((l) => [l.key, l.text]));
  assert.match(byKey.own, /^This deletes its 1,499 cards\.$/);
  assert.match(byKey.blocks, /^1,500 blocks in all\.$/);
});

test("A3-12: staleBoardKeys only takes keys of this graph", async () => {
  const { staleBoardKeys } = await import("../src/model/board-delete.js");
  const keys = [
    "plexus-diagram:vp:Garden:brdRoot01",
    "plexus-diagram:vp:Kitchen:brdRoot01",
    "plexus-diagram:sketch:Garden:brdRoot01@side",
    "plexus-diagram:collapsed:Garden:brdKeep01",
  ];
  assert.deepEqual(staleBoardKeys(keys, ["brdRoot01"], "Garden"), ["plexus-diagram:vp:Garden:brdRoot01", "plexus-diagram:sketch:Garden:brdRoot01@side"]);
  assert.deepEqual(staleBoardKeys(keys, ["brdRoot01"], "Kitchen"), ["plexus-diagram:vp:Kitchen:brdRoot01"]);
});

test("A3-13: the Delete board… item on hover uses the red text token on its wash", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../src/css/r7-tiles.css", import.meta.url), "utf8");
  const rule = /button\.pxd-atlas__menu-item--danger:hover\s*\{([^}]*)\}/.exec(css)?.[1] || "";
  assert.match(rule, /background:\s*color-mix\(in srgb, var\(--pxd-red-line\) 12%, transparent\)/, "the wash stays");
  assert.match(rule, /(^|[^-])color:\s*var\(--pxd-red-text\)/);
});
