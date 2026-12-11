// R9 B2: Table and Kanban read a page card's or block-ref card's own attributes through attr-extra (one attrKidsMany
// read per open and per commit), a Kanban drop on a page card rewrites the page's block, a ref column stays a ref, and
// a table fill for a block-ref card creates under the referenced block.
import assert from "node:assert/strict";
import test from "node:test";
import { buildBoard } from "../src/model/board.js";
import { mountKanban } from "../src/view/kanban-view.js";
import { mountTable } from "../src/view/table-view.js";
import { createAttrExtra } from "../src/view/attr-extra.js";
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
      ":block/children": (c.kids || []).map((k, j) => ({ ":block/uid": k.uid, ":block/string": k.string, ":block/order": j })),
    })),
  });
}

function hostWith(entities, extra = {}) {
  const calls = { many: [], update: [], create: [], forgot: [] };
  const host = {
    q: () => [],
    blockString: () => "",
    attrKidsMany(refs) {
      calls.many.push(refs);
      return new Map(refs.map((r) => {
        const key = r.title ? `t:${r.title}` : `u:${r.uid}`;
        return [key, entities[key] ?? null];
      }));
    },
    forgetAttrKids(ref) { calls.forgot.push(ref); },
    passThroughNames: () => new Set(["roam/meta"]),
    updateString(uid, string) { calls.update.push({ uid, string }); },
    createBlock(arg) { calls.create.push(arg); },
    group: async (fn) => fn(),
    ...extra,
  };
  return { host, calls };
}

function kanbanOf(board, host, field) {
  const stub = createDomStub({ width: 1400, height: 900 });
  const root = stub.document.createElement("div");
  stub.document.body.append(root);
  board.plexus = { ...(board.plexus || {}), kanban: field };
  const view = mountKanban({ doc: stub.document, root, host, getBoard: () => board });
  view.open();
  const col = (name) => [...root.querySelectorAll(".pxd-kanban__column")].find((c) => c.getAttribute("data-column") === name);
  const drag = (uid, name) => {
    root.querySelector(`[data-uid="${uid}"]`).dispatchEvent(ev("pointerdown"));
    col(name).dispatchEvent(ev("pointerup"));
  };
  return { view, root, col, drag };
}

test("R9 Kanban: a page card's Priority:: on the page is its column, and a drop rewrites the page's block", async () => {
  const board = boardOf([
    { uid: "pcard0001", string: "[[Apollo]]" },
    { uid: "ncard0001", string: "Note", kids: [{ uid: "nk1", string: "Priority:: Low" }] },
  ]);
  const { host, calls } = hostWith({ "t:Apollo": [{ uid: "ap1", string: "Priority:: High", order: 0 }] });
  const k = kanbanOf(board, host, "Priority");
  assert.equal(k.col("High")?.querySelector("[data-uid=\"pcard0001\"]")?.getAttribute("data-uid"), "pcard0001");
  k.drag("pcard0001", "Low");
  await tick();
  assert.deepEqual(calls.update, [{ uid: "ap1", string: "Priority:: Low" }]);
  assert.deepEqual(calls.create, [], "no new block under the card");
  k.view.dispose();
});

test("R9 Kanban: a drop into a [[Done]] column writes the ref, not plain text", async () => {
  const board = boardOf([
    { uid: "ncard0001", string: "One", kids: [{ uid: "s1", string: "Stage:: Doing" }] },
    { uid: "ncard0002", string: "Two", kids: [{ uid: "s2", string: "Stage:: [[Done]]" }] },
  ]);
  const { host, calls } = hostWith({});
  const k = kanbanOf(board, host, "Stage");
  k.drag("ncard0001", "Done");
  await tick();
  assert.deepEqual(calls.update, [{ uid: "s1", string: "Stage:: [[Done]]" }]);
  k.view.dispose();
});

test("R9 table: a fill on a block-ref card creates Name:: under the referenced block", async () => {
  const board = boardOf([{ uid: "rcard0001", string: "((T1abcdef))" }]);
  const { host, calls } = hostWith({ "u:T1abcdef": [] });
  const stub = createDomStub({ width: 1400, height: 900 });
  const root = stub.document.createElement("div");
  stub.document.body.append(root);
  const table = mountTable({ doc: stub.document, root, host, getBoard: () => board });
  table.open();
  const colName = root.querySelector(".pxd-table__colname");
  colName.value = "Owner";
  root.querySelector(".pxd-table__add").dispatchEvent(ev("click"));
  const input = [...root.querySelectorAll(".pxd-table__fill")].find((el) => el.closest?.("td")?.getAttribute("data-col") === "Owner"
    || el.parentElement?.getAttribute?.("data-col") === "Owner");
  assert.ok(input, "an Owner fill input");
  input.value = "Sam";
  input.dispatchEvent(ev("keydown", { key: "Enter" }));
  await tick();
  assert.equal(calls.create.length, 1);
  assert.equal(calls.create[0].parentUid, "T1abcdef");
  assert.equal(calls.create[0].string, "Owner:: Sam");
  table.dispose();
});

test("R9 views: attrKidsMany once per open and once per commit", async () => {
  const board = boardOf([
    { uid: "pcard0001", string: "[[Apollo]]" },
    { uid: "ncard0001", string: "Note", kids: [{ uid: "nk1", string: "Priority:: Low" }] },
  ]);
  const { host, calls } = hostWith({ "t:Apollo": [{ uid: "ap1", string: "Priority:: High", order: 0 }] });
  const k = kanbanOf(board, host, "Priority");
  assert.equal(calls.many.length, 1, "one read on open");
  assert.deepEqual(calls.many[0], [{ title: "Apollo" }], "only entity cards are read");
  k.view.refresh();
  k.view.refresh();
  assert.equal(calls.many.length, 1, "a repaint reads nothing new");
  k.drag("pcard0001", "Low");
  await tick();
  assert.equal(calls.many.length, 2, "the committed entity is read again");
  assert.deepEqual(calls.many[1], [{ title: "Apollo" }]);
  assert.equal(calls.forgot.length, 1);
  k.view.close();
  k.view.open();
  assert.equal(calls.many.length, 3, "reopening reads again");
  k.view.dispose();
});

test("R9 attr-extra: load reads misses in one batch, of answers per card, forget drops one, names reads pass-through", () => {
  const board = boardOf([
    { uid: "pcard0001", string: "[[Apollo]]" },
    { uid: "rcard0001", string: "((T1abcdef))" },
    { uid: "ncard0001", string: "Note" },
  ]);
  const { host, calls } = hostWith({ "t:Apollo": [{ uid: "ap1", string: "Priority:: High" }], "u:T1abcdef": null });
  const extra = createAttrExtra(host);
  assert.equal(extra.load(board), 0);
  assert.equal(calls.many.length, 1);
  assert.deepEqual(extra.of(board.items.get("pcard0001")).map((k) => k.uid), ["ap1"]);
  assert.equal(extra.of(board.items.get("rcard0001")), null, "a missing entity reads as nothing");
  assert.equal(extra.of(board.items.get("ncard0001")), null, "a note card is its own entity");
  extra.load(board);
  assert.equal(calls.many.length, 1, "no misses, no read");
  extra.forget(board.items.get("pcard0001"));
  extra.load(board);
  assert.equal(calls.many.length, 2);
  assert.deepEqual(calls.many[1], [{ title: "Apollo" }]);
  assert.ok(extra.names().has("roam/meta"));
  const bare = createAttrExtra({});
  assert.equal(bare.load(board), 0);
  assert.equal(bare.of(board.items.get("pcard0001")), null, "a host without attrKidsMany gives nothing");
});
