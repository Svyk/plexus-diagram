// Round 9 A2: model consumers (table, Kanban, lanes, bound sections, chips, Info, timeline) read and write through
// attr-model.js.
import assert from "node:assert/strict";
import test from "node:test";

import { APOLLO, APOLLO_ROLE, WRITE_FORMS } from "./fixtures/attr-cases.js";
import { cellText, tableRow, tableRows, rowAssertions } from "../src/model/table.js";
import { kanbanColumns, planKanbanMove } from "../src/model/kanban.js";
import { laneValueOf, planLaneDrop, laneRow, valueKey as laneValueKey } from "../src/model/attr-lanes.js";
import { valueKey } from "../src/model/attr-model.js";
import { attrsOfKids, planBucketRemove, planChainChange } from "../src/model/bucket.js";
import { propChipsOf } from "../src/model/prop-chips.js";
import { attributeRows } from "../src/model/info.js";
import { dateSource } from "../src/model/timeline.js";
import { pageTitleToDate } from "../src/model/resurface.js";

const n = (uid, string, children, order) => ({ uid, string, ...(order != null ? { order } : {}), ...(children ? { children } : {}) });
const boardOf = (...items) => ({ items: new Map(items.map((it) => [it.uid, it])), order: items.map((it) => it.uid) });
const note = (uid, content) => ({ uid, kind: "note", type: "card", string: uid, title: uid, parentUid: "brd", content });

// Every plan op over every fixture: no string op may give a tail to a block whose children are values.
function assertNoTailOverValueChildren(op, kids) {
  if (!op || op.op !== "string") return;
  const walk = (list) => {
    for (const k of list || []) {
      const values = (k.children || []).filter((c) => !/^[^:\n]{1,60}::/.test(c.string) && c.string.trim());
      if (k.uid === op.uid && /::\s*$/.test(k.string) && values.length) {
        assert.ok(/::\s*$/.test(op.string), `tail set on ${k.uid}: ${op.string}`);
      }
      walk(k.children);
    }
  };
  walk(kids);
}

test("A2: a bare Priority:: with child High gives lane key High", () => {
  const item = note("c1", [n("p", "Priority::", [n("p-v", "High", null, 0)], 0)]);
  const row = tableRow(boardOf(item), item);
  assert.equal(laneValueOf(row, "Priority").key, "High");
});

test("A2: planLaneDrop on a bare-with-child card rewrites the child, not the attribute block", () => {
  const item = note("c1", [n("p", "Priority::", [n("p-v", "High", null, 0)], 0)]);
  const row = tableRow(boardOf(item), item);
  const plan = planLaneDrop({ name: "Priority", row, band: { key: "Low", raw: "Low" } });
  assert.deepEqual(plan, { op: "string", uid: "p-v", string: "Low" });
});

test("A2: planKanbanMove on several value children returns null", () => {
  const item = note("c1", WRITE_FORMS.childMany.kids);
  const row = tableRow(boardOf(item), item);
  assert.equal(planKanbanMove({ field: "Status", column: "Done", row }), null);
});

test("A2: a table cell shows `urgent backend` for the Tags example", () => {
  const item = note("c1", APOLLO.kids);
  const row = tableRow(boardOf(item), item);
  assert.equal(cellText(row, "Tags"), "urgent backend");
  assert.equal(cellText(row, "Owner"), "Jane Doe");
  assert.equal(cellText(row, "Status"), "Active");
});

test("A2: planBucketRemove on one of two values removes only that one", () => {
  const kids = WRITE_FORMS.childMany.kids;
  const row = { uid: "c1", string: "card", attrs: attrsOfKids(kids) };
  const plan = planBucketRemove({ kind: "attr", name: "Status", value: "[[Blocked]]" }, row);
  assert.deepEqual(plan, { op: "delete", uid: "w-cn-b", parent: "w-cn" });
  const tokens = { uid: "c1", string: "card", attrs: attrsOfKids(WRITE_FORMS.refMany.kids) };
  assert.deepEqual(planBucketRemove({ kind: "attr", name: "Status", value: "Active" }, tokens), { op: "string", uid: "w-refn", string: "Status:: [[Blocked]]" });
});

test("A2: propChipsOf shows child values", () => {
  const item = note("c1", APOLLO.kids);
  const row = tableRow(boardOf(item), item);
  assert.deepEqual(propChipsOf(row, ["Tags", "Owner"]), [{ name: "Tags", text: "urgent, backend" }, { name: "Owner", text: "Jane Doe" }]);
});

test("A2: attributeRows on nodes shows child values and Owner › Role", () => {
  assert.deepEqual(attributeRows(APOLLO.kids), [
    { name: "Status", value: "Active" },
    { name: "Owner", value: "Jane Doe" },
    { name: "Tags", value: "urgent backend" },
  ]);
  assert.deepEqual(attributeRows(APOLLO_ROLE.kids, { from: "Daily" }), [
    { name: "Owner", value: "Jane Doe", from: "Daily" },
    { name: "Owner › Role", value: "Lead", from: "Daily" },
  ]);
});

test("A2: Due:: with a child date gives the timeline date", () => {
  const day = pageTitleToDate("October 5th, 2026");
  const card = { uid: "c1", string: "Task", content: [n("d", "Due::", [n("d-v", "[[October 5th, 2026]]", null, 0)])] };
  assert.equal(dateSource(card, [], "attribute"), day);
  const self = { uid: "c2", string: "Due::", content: [n("d2-v", "2026-10-05", null, 0)] };
  assert.equal(dateSource(self, [], "attribute"), new Date(2026, 9, 5).getTime());
});

test("A2: rows keep attrs and add assertions, entity, writeUid; entity children come first", () => {
  const item = { uid: "card", kind: "block", type: "card", string: "((tgt))", target: { kind: "block", uid: "tgt" }, parentUid: "brd", content: [n("own", "Status:: Card")] };
  const row = tableRow(boardOf(item), item, null, { entityKids: [n("t-s", "Status:: Target")] });
  assert.deepEqual(row.attrs, [{ name: "Status", value: "Target", uid: "t-s" }, { name: "Status", value: "Card", uid: "own" }]);
  assert.deepEqual(row.entity, { uid: "tgt" });
  assert.equal(row.writeUid, "tgt");
  assert.deepEqual(row.assertions.map((a) => [a.uid, a.direct]), [["t-s", true], ["own", false]]);
  assert.equal(laneValueOf(row, "Status").two, true);
  const nb = note("n1", [n("x", "Status:: A")]);
  const r2 = tableRow(boardOf(nb), nb);
  assert.deepEqual(r2.entity, { uid: "n1" });
  assert.equal(r2.assertions[0].direct, true);
  assert.equal("writeUid" in r2, false);
});

test("A2: laneRow reads the referenced block and the page through readKids", () => {
  const blk = { uid: "card", kind: "block", type: "card", string: "((tgt))", target: { kind: "block", uid: "tgt" }, parentUid: "brd", content: [] };
  const page = { uid: "pc", kind: "page", type: "card", string: "[[P]]", target: { kind: "page", title: "P", uid: "puid" }, parentUid: "brd", content: [] };
  const asked = [];
  const read = (ref) => { asked.push(ref); return ref === "tgt" ? [n("t", "Status::", [n("t-v", "[[Active]]", null, 0)])] : [n("pg", "Status:: Open")]; };
  const b = boardOf(blk, page);
  assert.equal(laneValueOf(laneRow(b, blk, read), "Status").key, "Active");
  assert.equal(laneValueOf(laneRow(b, page, read), "Status").key, "Open");
  assert.deepEqual(asked, ["tgt", { title: "P", uid: "puid" }]);
  assert.equal(laneRow(b, blk, read).writeUid, "tgt");
});

test("A2: hand-built rows without assertions are upgraded from name:: value", () => {
  const row = { uid: "c", attrs: [{ name: "Priority", value: "[[Low]] [[High]]", uid: "k" }] };
  const as = rowAssertions(row);
  assert.equal(as.length, 1);
  assert.deepEqual(as[0].values.map((v) => v.key), ["Low", "High"]);
  assert.equal(laneValueKey, valueKey);
});

test("A2: Kanban columns carry the raw value; a move keeps it a ref", () => {
  const a = note("a", [n("a-s", "Status:: [[Doing]]")]);
  const b = note("b", [n("b-s", "Status:: [[Done]]")]);
  const rows = tableRows(boardOf(a, b));
  const cols = kanbanColumns(rows, "Status");
  assert.deepEqual(cols.map((c) => [c.name, c.raw]), [["Doing", "[[Doing]]"], ["Done", "[[Done]]"]]);
  assert.deepEqual(planKanbanMove({ field: "Status", column: "Done", raw: "[[Done]]", row: rows[0] }), { op: "string", uid: "a-s", string: "Status:: [[Done]]" });
  assert.equal(planKanbanMove({ field: "Status", column: "Done", raw: "[[Done]]", row: rows[1] }), null);
  const blk = { uid: "card", kind: "block", type: "card", string: "((tgt))", target: { kind: "block", uid: "tgt" }, parentUid: "brd", content: [] };
  const r = tableRow(boardOf(blk), blk, null, { entityKids: [] });
  assert.deepEqual(planKanbanMove({ field: "Status", column: "Done", row: r }), { op: "create", parent: "tgt", string: "Status:: Done" });
});

test("A2: lane none drop deletes a leaf value child; on a tail with children it writes nothing", () => {
  const leaf = note("c1", WRITE_FORMS.childOne.kids);
  const r1 = tableRow(boardOf(leaf), leaf);
  const plan = planLaneDrop({ name: "Status", row: r1, band: { key: "", none: true } });
  assert.equal(plan.op, "delete");
  assert.equal(plan.uid, "w-c1-v");
  assert.deepEqual(plan.restore, { parent: "w-c1", order: 0, string: "[[Active]]" });
  const tk = note("c2", WRITE_FORMS.textKids.kids);
  assert.equal(planLaneDrop({ name: "Status", row: tableRow(boardOf(tk), tk), band: { key: "", none: true } }), null);
});

test("A2: a bound-section chain change keeps child values in the working copy", () => {
  const row = { uid: "c1", string: "card", attrs: attrsOfKids(WRITE_FORMS.childOneText.kids) };
  const plans = planChainChange([{ kind: "attr", name: "Status", value: "Active" }], [{ kind: "attr", name: "Status", value: "Done" }], row);
  assert.deepEqual(plans, [{ op: "string", uid: "w-c1t-v", string: "Done" }]);
});

test("A2: no lane, Kanban or section plan sets a tail on a block whose children are values", () => {
  const bands = [{ key: "Active", raw: "[[Active]]" }, { key: "Blocked", raw: "Blocked" }, { key: "New", raw: "New" }, { key: "", none: true }];
  for (const [label, form] of Object.entries(WRITE_FORMS)) {
    const item = note(`c-${label}`, form.kids);
    const row = tableRow(boardOf(item), item);
    for (const band of bands) assertNoTailOverValueChildren(planLaneDrop({ name: "Status", row, band }), form.kids);
    for (const column of ["Active", "New"]) assertNoTailOverValueChildren(planKanbanMove({ field: "Status", column, row }), form.kids);
    const brow = { uid: row.uid, string: "x", attrs: attrsOfKids(form.kids) };
    for (const value of ["Active", "[[Blocked]]", "New"]) {
      for (const p of planChainChange([], [{ kind: "attr", name: "Status", value }], brow)) assertNoTailOverValueChildren(p, form.kids);
      assertNoTailOverValueChildren(planBucketRemove({ kind: "attr", name: "Status", value }, brow), form.kids);
    }
  }
});
