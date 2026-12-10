// R7 A2: after a delete the keyboard stays on the map: the tile that takes the deleted one's place has the focus (next,
// previous, the tile that held it, else the map itself), and after Undo the restored board's tile has it.
import test from "node:test";
import assert from "node:assert/strict";

import { createDomStub } from "./fixtures/dom-stub.js";
import { focusAfterDelete } from "../src/model/atlas-layout.js";
import { createAtlasView } from "../src/view/atlas-view.js";
import { createBoardDeleter } from "../src/view/board-delete-flow.js";

const tick = () => new Promise((r) => setImmediate(r));

// A hand-made layout: group G1 holds tiles a, b, c; group G2 holds the nested tile n, which shows chip k; tile r is recent.
function madeUpLayout() {
  const tile = (uid, parentId, extra = {}) => ({ id: `tile:${uid}`, type: "tile", uid, parentId, rect: { x: 0, y: 0, w: 10, h: 10 }, ...extra });
  const nodes = [
    { id: "g1", type: "container" }, tile("a", "g1"), tile("b", "g1"), tile("c", "g1"),
    { id: "g2", type: "container" }, tile("n", "g2", { nested: true, chips: [{ uid: "k" }] }),
    tile("r", "g1", { recent: true }),
  ];
  const tileOf = new Map(nodes.filter((x) => x.type === "tile" && !x.recent).map((x) => [x.uid, x]));
  const chipOf = new Map([["k", { node: tileOf.get("n"), chip: { uid: "k" } }]]);
  return { nodes, tileOf, chipOf, nestOf: new Map([["k", tileOf.get("n")], ["deep", tileOf.get("n")]]) };
}

test("A2 focusAfterDelete: next sibling, else previous, else the tile that held it, else the map", () => {
  const L = madeUpLayout();
  const parents = { a: null, b: null, c: null, n: null, k: "n", lone: "n", far: "gone1", gone1: "c" };
  const up = (u) => parents[u] ?? null;
  assert.equal(focusAfterDelete(L, ["a"], up), "b", "the next tile in its group");
  assert.equal(focusAfterDelete(L, ["b", "c"], up), "a", "the next is deleted too: the previous");
  assert.equal(focusAfterDelete(L, ["c"], up), "b", "the last tile: the previous");
  assert.equal(focusAfterDelete(L, ["n"], up), null, "alone in its group with no board above: the map");
  assert.equal(focusAfterDelete(L, ["k"], up), "n", "a chip: the tile it shows in");
  assert.equal(focusAfterDelete(L, ["far", "gone1"], up), "c", "not on the map: the nearest board above that has a tile");
  assert.equal(focusAfterDelete(L, ["x"], up), null, "nothing known: the map");
  assert.equal(focusAfterDelete(null, ["a"], up), null);
});

const MINI = { count: 1, aspect: 5 / 3, empty: false, bounds: { x: 0, y: 0, w: 100, h: 60 }, rects: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.2, type: "card", kind: "block", color: null, title: "A card" }], edges: [] };
const entry = (uid, extra = {}) => ({ uid, title: `Board ${uid}`, kind: "plexus", pageUid: "pg", pageTitle: "Garden", orderPath: [0], mini: MINI, miniState: "full", cards: 3, boards: 0, parent: null, ...extra });

function setupView(list) {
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
  const setEntries = (next) => { entries = next; ver += 1; for (const fn of subs) fn({ membership: true, minis: [] }); stub.flushFrames(); };
  const view = createAtlasView({
    doc, win: stub.window, mount, insets: () => ({ top: 40, right: 0, bottom: 0, left: 0 }), watchInsets: () => () => {},
    index, getRecent: () => [], flags: { atlasMotion: false },
    onOpen() {}, onOpenSidebar() {}, onGoTo() {}, onOpenPage() {}, onNew() {}, onConvert() {}, onCopyRef() {}, onClose() {}, onDelete() {},
  });
  const root = mount.querySelector(".pxd-atlas");
  const canvas = root.querySelector(".pxd-atlas__canvas");
  view.show({ level: "Garden" });
  stub.flushFrames();
  return { stub, restore, doc, root, canvas, view, setEntries };
}

test("A2 view: dropTiles focuses the next tile and the map takes the keyboard; Undo focuses the restored tile", async () => {
  const list = [entry("aaa", { orderPath: [0] }), entry("bbb", { orderPath: [1] }), entry("ccc", { orderPath: [2] })];
  const t = setupView(list);
  try {
    t.view.focusTile("aaa");
    t.stub.flushFrames();
    assert.equal(t.view.stats().focusId, "tile:aaa");
    const busy = t.doc.createElement("button");
    t.doc.body.append(busy);
    busy.focus();
    busy.remove(); // the dialog's button, gone: the page body would have the keyboard
    await t.view.dropTiles(["aaa"]);
    t.stub.flushFrames();
    assert.equal(t.view.stats().focusId, "tile:bbb", "the next tile");
    assert.ok(t.view.claimFocus());
    assert.equal(t.doc.activeElement, t.root, "arrows and Enter reach the map");
    t.setEntries(list.filter((e) => e.uid !== "aaa"));
    assert.equal(t.view.stats().focusId, "tile:bbb", "still there after the relayout");
    await t.view.dropTiles(["ccc"]);
    t.stub.flushFrames();
    assert.equal(t.view.stats().focusId, "tile:bbb", "the last tile: the previous one");
    t.setEntries(list.filter((e) => e.uid === "bbb"));
    await t.view.dropTiles(["bbb"]);
    t.stub.flushFrames();
    assert.equal(t.view.stats().focusId, null, "nothing left beside it: the map itself");
    t.setEntries([]);
    // Undo: the board comes back through the index; its tile takes the focus when it shows.
    t.view.focusOnArrival("aaa");
    assert.equal(t.view.stats().focusId, null, "not in the index yet");
    t.setEntries([list[0]]);
    assert.equal(t.view.stats().focusId, "tile:aaa", "the restored tile");
    assert.equal(t.doc.activeElement, t.root);
  } finally { t.restore(); }
});

test("A2 view: a board deleted from a chip gives the focus to the tile it showed in", async () => {
  const list = [entry("top1", { boards: 2 }), entry("kid1", { parent: "top1", orderPath: [0, 0] }), entry("kid2", { parent: "top1", orderPath: [0, 1] })];
  const t = setupView(list);
  try {
    const top = t.view.stats().layoutNodes;
    assert.ok(top > 0);
    await t.view.dropTiles(["kid1"]);
    t.stub.flushFrames();
    assert.equal(t.view.stats().focusId, "tile:top1");
  } finally { t.restore(); }
});

test("A2 flow: after the delete the dialog hands the keyboard to the map; a cancel gives it back; Undo asks for the restored tile", async () => {
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  try {
    const kid = (uid, string) => ({ ":block/uid": uid, ":block/string": string, ":block/order": 0 });
    const tree = { ":block/uid": "brdSolo01", ":block/string": "{{[[diagram]]:Shed}}", ":block/order": 1, ":block/props": { ":plexus": { ":v": 2 } }, ":block/_children": [{ ":block/uid": "pageUid01" }], ":block/children": [kid("cardSaw01", "Saw")] };
    let present = new Set(["brdSolo01", "cardSaw01", "pageUid01"]);
    const host = {
      api: { data: { pull: (p, eid) => (present.has(eid[1]) ? tree : null) } },
      pullMany: () => [],
      blockExists: (uid) => present.has(uid),
      deleteBlock: async () => { present = new Set(["pageUid01"]); },
      createBlock: async (op) => { present.add(op.uid); return op.uid; },
    };
    const calls = [];
    const toasts = [];
    const view = {
      isOpen: () => true,
      toast: (o) => { toasts.push(o); return { update() {}, close() {} }; },
      dropTiles: async () => {},
      claimFocus: () => { calls.push("claim"); return true; },
      focusOnArrival: (uid) => calls.push(["arrive", uid]),
    };
    const index = { entries: () => [], removeBoards() {}, touchAll() {}, refresh: async () => {} };
    // R7 A3: timers wait (with timers that ran at once, the whole undo window would end inside the delete).
    const deleter = createBoardDeleter({
      doc: stub.document, win: stub.window, host, index: () => index, view: () => view,
      later: () => () => {}, sleep: async () => {}, busy: () => null, forget: () => [],
    });
    const opener = stub.document.createElement("button");
    stub.document.body.append(opener);
    opener.focus();
    let dlg = deleter.ask("brdSolo01");
    dlg.close();
    assert.equal(stub.document.activeElement, opener, "a cancel gives the keyboard back");
    assert.deepEqual(calls, []);
    dlg = deleter.ask("brdSolo01");
    opener.remove(); // opened from a tile menu: the item is gone when the dialog closes
    dlg.close();
    assert.deepEqual(calls, ["claim"], "the opener is gone: the map takes the keyboard back");
    calls.length = 0;
    dlg = deleter.ask("brdSolo01");
    dlg.deleteButton.focus();
    stub.dispatch(dlg.deleteButton, "click", { button: 0 });
    for (let i = 0; i < 6; i += 1) await tick();
    assert.ok(!dlg.isOpen());
    assert.deepEqual(calls, ["claim"], "the map takes the keyboard");
    toasts.at(-1).action.run();
    for (let i = 0; i < 20; i += 1) await tick();
    assert.deepEqual(calls.at(-1), ["arrive", "brdSolo01"]);
  } finally { restore(); }
});
