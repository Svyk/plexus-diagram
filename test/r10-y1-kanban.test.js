// R10 Y1: Kanban with several values for the lane attribute. A card shows in the lane of its first value with a "+N"
// mark (a drop cannot move a card with several values: planSetValue `all`), and a refused drop says why in a toast.
import assert from "node:assert/strict";
import test from "node:test";
import { buildBoard } from "../src/model/board.js";
import { kanbanColumns, kanbanExtraValues } from "../src/model/kanban.js";
import { tableRow } from "../src/model/table.js";
import { mountKanban } from "../src/view/kanban-view.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = () => new Promise((r) => setTimeout(r, 0));
const ev = (type, extra = {}) => ({ type, bubbles: true, stopPropagation() {}, preventDefault() {}, ...extra });
const n = (uid, string, children, order) => ({ uid, string, ...(order != null ? { order } : {}), ...(children ? { children } : {}) });
const note = (uid, content) => ({ uid, kind: "note", type: "card", string: uid, title: uid, parentUid: "brd", content });
const boardOf = (...items) => ({ items: new Map(items.map((it) => [it.uid, it])), order: items.map((it) => it.uid) });

test("R10 Y1: a bare Status:: with two value children shows in its first value's lane with a +1 mark", () => {
  const a = note("a", [n("s", "Status::", [n("v1", "[[Active]]", null, 0), n("v2", "[[Done]]", null, 1)])]);
  const b = note("b", [n("bs", "Status:: [[Done]]")]);
  const c = note("c", [n("cs", "Status:: [[Active]] [[Done]]")]);
  const board = boardOf(a, b, c);
  const rows = [a, b, c].map((it) => tableRow(board, it, null));
  const cols = kanbanColumns(rows, "Status");
  assert.deepEqual(cols.map((col) => [col.name, col.cards.map((r) => r.uid)]), [["Active", ["a", "c"]], ["Done", ["b"]]]);
  assert.equal(cols[0].raw, "[[Active]]", "a column's raw value is one value, not the joined list");
  assert.equal(kanbanExtraValues(rows[0], "Status"), 1);
  assert.equal(kanbanExtraValues(rows[1], "Status"), 0);
  assert.equal(kanbanExtraValues(rows[2], "Status"), 1);
});

function boardWith(cards) {
  return buildBoard({
    ":block/uid": "brd000001",
    ":block/string": "{{[[diagram]]}}",
    ":block/props": { ":plexus": { ":v": 2, ":kanban": "Status" } },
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

function mountOn(board) {
  const stub = createDomStub({ width: 1400, height: 900 });
  const root = stub.document.createElement("div");
  stub.document.body.append(root);
  const toasts = [];
  const writes = [];
  const host = {
    q: () => [],
    blockString: () => "",
    updateString(uid, string) { writes.push({ uid, string }); },
    createBlock(arg) { writes.push(arg); },
    group: async (fn) => fn(),
  };
  const view = mountKanban({ doc: stub.document, root, host, getBoard: () => board, toast: (t) => toasts.push(t) });
  view.open();
  const col = (name) => [...root.querySelectorAll(".pxd-kanban__column")].find((c) => c.getAttribute("data-column") === name);
  const drag = (uid, name) => {
    root.querySelector(`[data-uid="${uid}"]`).dispatchEvent(ev("pointerdown"));
    col(name).dispatchEvent(ev("pointerup"));
  };
  return { root, view, col, drag, toasts, writes };
}

test("R10 Y1: the Kanban card with two Status values carries a +1 mark in its first lane", () => {
  const board = boardWith([
    { uid: "ncard0001", string: "Two", kids: [{ uid: "s1", string: "Status::", kids: [{ uid: "s1a", string: "[[Active]]" }, { uid: "s1b", string: "[[Done]]" }] }] },
    { uid: "ncard0002", string: "One", kids: [{ uid: "s2", string: "Status:: [[Done]]" }] },
  ]);
  const k = mountOn(board);
  const card = k.col("Active")?.querySelector('[data-uid="ncard0001"]');
  assert.ok(card, "in the Active lane");
  assert.equal(card.querySelector(".pxd-kanban__more")?.textContent, "+1");
  assert.equal(k.col("Done")?.querySelector('[data-uid="ncard0001"]'), null, "shown once, not in each lane");
  assert.equal(k.col("Done")?.querySelector('[data-uid="ncard0002"] .pxd-kanban__more'), null, "one value: no mark");
  k.view.dispose();
});

test("R10 Y1: a refused Kanban drop (several Status values) shows a toast with the reason", async () => {
  const board = boardWith([
    { uid: "ncard0001", string: "Two", kids: [{ uid: "s1", string: "Status:: [[Active]] [[Blocked]]" }] },
    { uid: "ncard0002", string: "One", kids: [{ uid: "s2", string: "Status:: [[Done]]" }] },
  ]);
  const k = mountOn(board);
  k.drag("ncard0001", "Done");
  await tick();
  assert.deepEqual(k.writes, [], "nothing written");
  assert.equal(k.toasts.length, 1);
  const message = typeof k.toasts[0] === "string" ? k.toasts[0] : k.toasts[0]?.message;
  assert.equal(message, "This card has several Status values; edit it to move it.");
  k.drag("ncard0001", "Active");
  await tick();
  assert.equal(k.toasts.length, 1, "a drop into the lane it is already in says nothing");
  k.view.dispose();
});

test("R10 Y1: the [ ] keys on a card with several values give the same toast", async () => {
  const board = boardWith([
    { uid: "ncard0001", string: "Two", kids: [{ uid: "s1", string: "Status:: [[Active]] [[Blocked]]" }] },
    { uid: "ncard0002", string: "One", kids: [{ uid: "s2", string: "Status:: [[Done]]" }] },
  ]);
  const k = mountOn(board);
  const res = await k.view.moveToLane({ uid: "ncard0001" }, "Done");
  assert.equal(res.ok, false);
  assert.equal(k.toasts.length, 1);
  k.view.dispose();
});
