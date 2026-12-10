// R7 A6: Roam's delete puts the target's text in place of every link into the deleted board; the map's Undo puts the
// links back. Made-up boards only.
import test from "node:test";
import assert from "node:assert/strict";

import { createDomStub } from "./fixtures/dom-stub.js";
import { DELETE_PULL, REFS_PULL, deleteLines, readDeletePlan } from "../src/model/board-delete.js";
import { createBoardDeleter } from "../src/view/board-delete-flow.js";

const tick = () => new Promise((r) => setImmediate(r));
const until = async (cond, max = 400) => { for (let i = 0; i < max && !cond(); i += 1) await tick(); return cond(); };

// A board "Garden plan" with a card and a row under the card, and three blocks on other pages that link in.
function world() {
  const blocks = new Map();
  const add = (uid, string, parent, page = null) => blocks.set(uid, { uid, string, parent, page, kids: [] });
  add("pageUid01", "", null, "Garden");
  add("brdRoot01", "{{[[diagram]]:Garden plan}}", "pageUid01");
  add("cardTom01", "Tomatoes", "brdRoot01");
  add("rowTom001", "water daily", "cardTom01");
  add("farPage01", "", null, "Notes");
  add("refBoard1", "{{[[embed]]: ((brdRoot01))}}", "farPage01");
  add("refAlias1", "Go [the plan](((brdRoot01)))", "farPage01");
  add("refCard01", "see ((cardTom01)) and ((rowTom001))", "farPage01");
  for (const b of blocks.values()) if (b.parent) blocks.get(b.parent).kids.push(b.uid);
  const props = { ":plexus": { ":v": 2 } };
  const tree = (uid) => {
    const b = blocks.get(uid);
    const node = { ":block/uid": uid, ":block/string": b.string, ":block/order": blocks.get(b.parent)?.kids.indexOf(uid) ?? 0, ":block/children": b.kids.map(tree) };
    if (uid === "brdRoot01") node[":block/props"] = props;
    if (b.parent) node[":block/_children"] = [{ ":block/uid": b.parent }];
    return node;
  };
  const pageOf = (uid) => { let b = blocks.get(uid); while (b && !b.page) b = blocks.get(b.parent); return b?.page || ""; };
  const refsTo = (uid) => [...blocks.values()].filter((b) => b.string.includes(`((${uid}))`)).map((b) => ({ ":block/uid": b.uid, ":block/string": b.string, ":block/page": { ":node/title": pageOf(b.uid) } }));
  const under = (uid) => [uid, ...blocks.get(uid).kids.flatMap(under)];
  const writes = [];
  let failUpdateAt = null;
  let updates = 0;
  const host = {
    api: {
      data: {
        pull: (pattern, eid) => {
          const b = blocks.get(eid[1]);
          if (!b) return null;
          if (pattern === DELETE_PULL) return tree(eid[1]);
          return { ":block/uid": b.uid, ":block/string": b.string };
        },
      },
    },
    pullMany: (pattern, uids) => uids.filter((u) => blocks.has(u)).map((u) => (pattern === REFS_PULL
      ? { ":block/uid": u, ":block/string": blocks.get(u).string, ":block/_refs": refsTo(u) }
      : { ":block/uid": u, ":block/string": blocks.get(u).string })),
    blockExists: (uid) => blocks.has(uid),
    // Roam's delete: the subtree goes, and every ((uid)) of it elsewhere becomes that block's text, in the same write.
    deleteBlock: async (uid) => {
      writes.push(["delete", uid]);
      const gone = under(uid).map((u) => blocks.get(u));
      for (const g of gone) blocks.delete(g.uid);
      const p = blocks.get(gone[0].parent);
      if (p) p.kids = p.kids.filter((k) => k !== uid);
      for (const b of blocks.values()) for (const g of gone) b.string = b.string.split(`((${g.uid}))`).join(g.string);
    },
    createBlock: async (op) => {
      writes.push(["create", op.uid]);
      blocks.set(op.uid, { uid: op.uid, string: op.string, parent: op.parentUid, page: null, kids: [] });
      const p = blocks.get(op.parentUid);
      if (p) p.kids.splice(typeof op.order === "number" ? op.order : p.kids.length, 0, op.uid);
      return op.uid;
    },
    updateString: async (uid, string) => {
      if (failUpdateAt != null && updates === failUpdateAt) { failUpdateAt = null; throw new Error("write refused"); }
      updates += 1;
      writes.push(["update", uid, string]);
      blocks.get(uid).string = string;
    },
  };
  return {
    host, blocks, writes,
    str: (uid) => blocks.get(uid)?.string ?? null,
    failUpdateOnce(at) { failUpdateAt = at; },
    // Roam's own undo of the delete: the subtree and the strings come back as they were.
    roamUndo(saved) { for (const [uid, b] of saved) blocks.set(uid, { ...b, kids: [...b.kids] }); },
  };
}

function rig(w) {
  const toasts = [];
  const view = {
    isOpen: () => true,
    toast: (o) => { const h = { o, closed: false, close() { h.closed = true; }, update() {} }; toasts.push(h); return h; },
    dropTiles: async () => {},
    claimFocus: () => true,
  };
  const timers = [];
  const later = (fn) => { const t = { fn, live: true }; timers.push(t); return () => { t.live = false; }; };
  const runTimers = () => { for (const t of timers.splice(0)) if (t.live) t.fn(); };
  const index = { entries: () => [], removeBoards() {}, touchAll() {}, refresh: async () => {} };
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  const deleter = createBoardDeleter({
    doc: stub.document, win: stub.window, host: w.host, index: () => index, view: () => view, later, sleep: async () => {},
    busy: () => null, forget: () => [], forgetStored: () => [],
  });
  const del = async () => {
    const dlg = deleter.ask("brdRoot01");
    stub.dispatch(dlg.deleteButton, "click", { button: 0 });
    await until(() => toasts.some((t) => t.o.action?.label === "Undo"));
  };
  const undo = async () => {
    toasts.find((t) => t.o.action?.label === "Undo").o.action.run();
    await until(() => !deleter.working() && toasts.at(-1).o.action?.label !== "Undo");
  };
  return { deleter, toasts, runTimers, del, undo, restore, stub };
}

test("A6: the plan holds every outside block that links into the board, to the board block or to a card or row in it", () => {
  const w = world();
  const plan = readDeletePlan({ pull: w.host.api.data.pull, pullMany: w.host.pullMany }, "brdRoot01");
  assert.deepEqual(plan.refs.referrers.map((r) => r.uid).sort(), ["refAlias1", "refBoard1", "refCard01"]);
  assert.equal(plan.refs.referrers.find((r) => r.uid === "refCard01").string, "see ((cardTom01)) and ((rowTom001))", "whole string, once per block");
  assert.deepEqual(plan.snapshot.refs.map((r) => [r.uid, r.after]).sort(), [["refAlias1", null], ["refBoard1", null], ["refCard01", null]]);
  const text = deleteLines(plan).find((l) => l.key === "refs")?.text;
  assert.equal(text, "3 blocks elsewhere link to it or to something in it. Each will show the text in place of the link. Undo puts them back.");
  assert.ok(!deleteLines(plan).some((l) => /show it missing|stop resolving/.test(l.text)), "no line says the links break");
});

test("A6: Undo puts back each link Roam's delete turned into text", async () => {
  const w = world();
  const r = rig(w);
  try {
    await r.del();
    assert.equal(w.str("refBoard1"), "{{[[embed]]: {{[[diagram]]:Garden plan}}}}", "what Roam's delete does");
    assert.equal(w.str("refCard01"), "see Tomatoes and water daily");
    await r.undo();
    assert.equal(w.str("refBoard1"), "{{[[embed]]: ((brdRoot01))}}");
    assert.equal(w.str("refAlias1"), "Go [the plan](((brdRoot01)))");
    assert.equal(w.str("refCard01"), "see ((cardTom01)) and ((rowTom001))");
    const order = w.writes.map((x) => x[0]);
    assert.ok(order.lastIndexOf("create") < order.indexOf("update"), "links go back once every block is there");
    assert.equal(r.toasts.at(-1).o.message, 'Restored "Garden plan"');
  } finally { r.restore(); }
});

test("A6: a link edited while the board was gone is left as it is, and the toast says so", async () => {
  const w = world();
  const r = rig(w);
  try {
    await r.del();
    w.blocks.get("refAlias1").string = "Go somewhere else";
    await r.undo();
    assert.equal(w.str("refAlias1"), "Go somewhere else");
    assert.equal(w.str("refBoard1"), "{{[[embed]]: ((brdRoot01))}}");
    assert.equal(r.toasts.at(-1).o.message, 'Restored "Garden plan". 1 link elsewhere was edited meanwhile and was left as it is.');
  } finally { r.restore(); }
});

test("A6: after Roam's own undo the links are not written a second time", async () => {
  const w = world();
  const saved = new Map([...w.blocks].map(([u, b]) => [u, { ...b, kids: [...b.kids] }]));
  const r = rig(w);
  try {
    await r.del();
    w.roamUndo(saved);
    r.runTimers(); // the restore watch finds the board back
    await until(() => r.toasts.some((t) => t.o.message === 'Restored "Garden plan"'));
    assert.equal(r.deleter.pending(), 0);
    assert.equal(w.writes.filter((x) => x[0] === "update").length, 0);
    assert.equal(w.str("refBoard1"), "{{[[embed]]: ((brdRoot01))}}");
  } finally { r.restore(); }
});

test("A6: our Undo after Roam already put a link back leaves it and counts it as back", async () => {
  const w = world();
  const r = rig(w);
  try {
    await r.del();
    w.blocks.get("refBoard1").string = "{{[[embed]]: ((brdRoot01))}}";
    await r.undo();
    assert.deepEqual(w.writes.filter((x) => x[0] === "update").map((x) => x[1]).sort(), ["refAlias1", "refCard01"]);
    assert.equal(r.toasts.at(-1).o.message, 'Restored "Garden plan"');
  } finally { r.restore(); }
});

test("A6: a link write that fails stops part-way with a count; Retry puts the rest back", async () => {
  const w = world();
  const r = rig(w);
  try {
    await r.del();
    w.failUpdateOnce(1);
    await r.undo();
    const partial = r.toasts.at(-1);
    assert.equal(partial.o.message, 'Restored 3 of 3 blocks and 1 of 3 links elsewhere of "Garden plan"');
    assert.equal(partial.o.action?.label, "Retry");
    partial.o.action.run();
    await until(() => !r.deleter.working() && r.toasts.at(-1) !== partial);
    assert.equal(r.toasts.at(-1).o.message, 'Restored "Garden plan"');
    assert.equal(w.str("refAlias1"), "Go [the plan](((brdRoot01)))");
    assert.equal(w.str("refCard01"), "see ((cardTom01)) and ((rowTom001))");
    assert.equal(w.writes.filter((x) => x[0] === "update").length, 3, "each link once");
  } finally { r.restore(); }
});
