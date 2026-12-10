// R7 A3: fixes from review round 1 of the board delete. Made-up boards only.
import test from "node:test";
import assert from "node:assert/strict";

import { createDomStub } from "./fixtures/dom-stub.js";
import { summarizeBoard } from "../src/model/board-delete.js";
import { createBoardDeleter } from "../src/view/board-delete-flow.js";
import { createAtlasView } from "../src/view/atlas-view.js";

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
