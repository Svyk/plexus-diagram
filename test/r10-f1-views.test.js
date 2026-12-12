// R10 F1 items 1-2: an open Kanban or Table repaints a page card when its page's attribute blocks change outside the
// view (Roam undo, an edit in Roam, an API write) and after the board's own undo; an idle view reads nothing. The
// refusal toast gets a string, the shape the board's toast takes. Made-up cards only.
import assert from "node:assert/strict";
import test from "node:test";
import { buildBoard } from "../src/model/board.js";
import { mountKanban } from "../src/view/kanban-view.js";
import { mountTable } from "../src/view/table-view.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = () => new Promise((r) => setTimeout(r, 0));
const ev = (type, extra = {}) => ({ type, bubbles: true, stopPropagation() {}, preventDefault() {}, ...extra });

function boardOf(cards, plexus = {}) {
  return buildBoard({
    ":block/uid": "brd000001",
    ":block/string": "{{[[diagram]]}}",
    ":block/props": { ":plexus": { ":v": 2, ...Object.fromEntries(Object.entries(plexus).map(([k, v]) => [`:${k}`, v])) } },
    ":block/children": cards.map((c, i) => ({
      ":block/uid": c.uid,
      ":block/string": c.string,
      ":block/order": i,
      ":block/props": { ":plexus": { ":x": i * 300, ":y": 0, ":w": 200, ":h": 100 } },
      ":block/children": (c.kids || []).map((k, j) => ({
        ":block/uid": k.uid,
        ":block/string": k.string,
        ":block/order": j,
        ":block/children": (k.kids || []).map((g, m) => ({ ":block/uid": g.uid, ":block/string": g.string, ":block/order": m })),
      })),
    })),
  });
}

// A graph of page entities (title -> kids) with pull watches by uid, the way host.watchBlock behaves.
function graphHost(pages) {
  const calls = { many: [], q: 0 };
  const watchers = new Map(); // uid -> Set(cb)
  const pageUids = new Map(Object.keys(pages).map((title, i) => [title, `pg${i}`]));
  const host = {
    q: () => { calls.q += 1; return []; },
    blockString: () => "",
    pageUid: (title) => pageUids.get(title) ?? null,
    attrKidsMany(refs) {
      calls.many.push(refs.map((r) => r.title || r.uid));
      return new Map(refs.map((r) => [r.title ? `t:${r.title}` : `u:${r.uid}`, pages[r.title] ? pages[r.title].map((k) => ({ ...k })) : null]));
    },
    forgetAttrKids() {},
    passThroughNames: () => new Set(),
    watchBlock(uid, cb) {
      if (!watchers.has(uid)) watchers.set(uid, new Set());
      watchers.get(uid).add(cb);
      return () => watchers.get(uid)?.delete(cb);
    },
    updateString() {},
    createBlock() {},
    group: async (fn) => fn(),
  };
  // An outside write: the page's block changes, every watch on the page (or on the changed block) fires.
  const edit = (title, kids, changedUid = null, { page = true } = {}) => {
    pages[title] = kids;
    for (const uid of [page ? pageUids.get(title) : null, changedUid]) for (const cb of [...(watchers.get(uid) || [])]) cb();
  };
  const watching = () => [...watchers.values()].reduce((n, s) => n + s.size, 0);
  return { host, calls, edit, watching };
}

function kanbanOn(board, host, extra = {}) {
  const stub = createDomStub({ width: 1400, height: 900 });
  const root = stub.document.createElement("div");
  stub.document.body.append(root);
  board.plexus = { ...(board.plexus || {}), kanban: "Status" };
  const view = mountKanban({ doc: stub.document, root, host, getBoard: () => board, ...extra });
  view.open();
  const col = (name) => [...root.querySelectorAll(".pxd-kanban__column")].find((c) => c.getAttribute("data-column") === name);
  const columnOf = (uid) => root.querySelector(`[data-uid="${uid}"]`)?.closest?.(".pxd-kanban__column")?.getAttribute("data-column") ?? null;
  const drag = (uid, name) => {
    root.querySelector(`[data-uid="${uid}"]`).dispatchEvent(ev("pointerdown"));
    col(name).dispatchEvent(ev("pointerup"));
  };
  return { root, view, col, columnOf, drag };
}

const twoPages = () => ({
  Apollo: [{ uid: "ap1", string: "Status:: Todo", kids: 0 }],
  Gemini: [{ uid: "ge1", string: "Status:: Doing", kids: 0 }],
});
const pageCards = () => boardOf([{ uid: "pcard0001", string: "[[Apollo]]" }, { uid: "pcard0002", string: "[[Gemini]]" }]);

test("F1-1: an outside edit of Status:: on a card's page moves the Kanban card after the watch fires", async () => {
  const g = graphHost(twoPages());
  const k = kanbanOn(pageCards(), g.host);
  try {
    assert.equal(k.columnOf("pcard0001"), "Todo");
    assert.equal(g.calls.many.length, 1, "one batched read on open");
    g.edit("Apollo", [{ uid: "ap1", string: "Status:: Done", kids: 0 }], "ap1");
    await tick();
    assert.equal(k.columnOf("pcard0001"), "Done", "the card follows the page's new value");
    assert.equal(g.calls.many.length, 2, "one read for the change");
    assert.deepEqual(g.calls.many[1], ["Apollo"], "only the page that changed is read again");
  } finally { k.view.dispose(); }
});

test("F1-1: an idle open Kanban does no reads; closing it releases its watches", async () => {
  const g = graphHost(twoPages());
  const board = pageCards();
  const k = kanbanOn(board, g.host);
  const reads = g.calls.many.length;
  assert.ok(g.watching() >= 2, "the cards' pages are watched while open");
  for (let i = 0; i < 5; i += 1) { k.view.refresh(); await tick(); }
  assert.equal(g.calls.many.length, reads, "repaints with nothing changed read nothing");
  k.view.close();
  assert.equal(g.watching(), 0, "a closed view watches nothing");
  g.edit("Apollo", [{ uid: "ap1", string: "Status:: Done", kids: 0 }], "ap1");
  await tick();
  assert.equal(g.calls.many.length, reads, "and reads nothing");
  k.view.dispose();
});

test("F1-1: a value held in the children of a bare Status:: is watched too", async () => {
  const g = graphHost({ Apollo: [{ uid: "ap1", string: "Status::", kids: 1, children: [{ uid: "ap1v", string: "Todo", kids: 0 }] }] });
  const k = kanbanOn(boardOf([{ uid: "pcard0001", string: "[[Apollo]]" }]), g.host);
  try {
    assert.equal(k.columnOf("pcard0001"), "Todo");
    // Only the bare attribute block's watch fires: its child changed, the page's own children did not.
    g.edit("Apollo", [{ uid: "ap1", string: "Status::", kids: 1, children: [{ uid: "ap1v", string: "Done", kids: 0 }] }], "ap1", { page: false });
    await tick();
    assert.equal(k.columnOf("pcard0001"), "Done");
  } finally { k.view.dispose(); }
});

test("F1-1: the board's undo while Kanban is open re-reads the page cards (refresh with reread)", async () => {
  const pages = twoPages();
  const g = graphHost(pages);
  // A host with no watches: only the undo path can bring the value back.
  delete g.host.watchBlock;
  const k = kanbanOn(pageCards(), g.host);
  try {
    assert.equal(k.columnOf("pcard0001"), "Todo");
    pages.Apollo = [{ uid: "ap1", string: "Status:: Doing", kids: 0 }];
    k.view.refresh({ reread: true });
    assert.equal(k.columnOf("pcard0001"), "Doing");
  } finally { k.view.dispose(); }
});

test("F1-1: an open Table repaints a page card's cell when its page's attribute changes outside", async () => {
  const g = graphHost(twoPages());
  const stub = createDomStub({ width: 1400, height: 900 });
  const root = stub.document.createElement("div");
  stub.document.body.append(root);
  const view = mountTable({ doc: stub.document, root, host: g.host, getBoard: () => pageCards() });
  try {
    view.open();
    const text = () => root.textContent;
    assert.match(text(), /Todo/);
    const reads = g.calls.many.length;
    g.edit("Apollo", [{ uid: "ap1", string: "Status:: Done", kids: 0 }], "ap1");
    await tick();
    assert.match(text(), /Done/);
    assert.doesNotMatch(text(), /Todo/);
    assert.equal(g.calls.many.length, reads + 1, "one read for the change");
  } finally { view.dispose(); }
});

test("F1-2: a refused Kanban drop hands the toast a string (the board's toast takes a string)", async () => {
  const board = boardOf([
    { uid: "ncard0001", string: "Two", kids: [{ uid: "s1", string: "Status:: [[Active]] [[Blocked]]" }] },
    { uid: "ncard0002", string: "One", kids: [{ uid: "s2", string: "Status:: [[Done]]" }] },
  ]);
  const shown = [];
  // The board view's toast: (message) => chrome.toast.show({ message }).
  const toast = (message) => shown.push(typeof message === "string" ? message : String(message));
  const host = { q: () => [], blockString: () => "", updateString() {}, createBlock() {}, group: async (fn) => fn() };
  const k = kanbanOn(board, host, { toast });
  try {
    k.drag("ncard0001", "Done");
    await tick();
    assert.deepEqual(shown, ["This card has several Status values; edit it to move it."]);
  } finally { k.view.dispose(); }
});
