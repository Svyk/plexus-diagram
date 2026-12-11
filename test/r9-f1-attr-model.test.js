import { test } from "node:test";
import assert from "node:assert/strict";
import { assertionsOf, planSetValue, planRemoveValue, applyAttrOp } from "../src/model/attr-model.js";

test("F1: all on several inline refs writes nothing, even when the drop names one of them", () => {
  const as = assertionsOf([{ uid: "t", string: "Tags:: [[a]] [[b]]" }], { parent: "E" });
  assert.equal(planSetValue({ name: "Tags", assertions: as, raw: "[[c]]", home: "E", all: true }), null);
  assert.equal(planSetValue({ name: "Tags", assertions: as, raw: "[[a]]", home: "E", all: true }), null);
});

test("F1: all on one inline ref still replaces it", () => {
  const as = assertionsOf([{ uid: "t", string: "Tags:: [[a]]" }], { parent: "E" });
  assert.deepEqual(planSetValue({ name: "Tags", assertions: as, raw: "[[c]]", home: "E", all: true }), { op: "string", uid: "t", string: "Tags:: [[c]]" });
});

test("F1: removing the only value child keeps a bare Name:: whose value has content under it", () => {
  const kids = [{ uid: "a", string: "Status::", children: [{ uid: "v", string: "Active", children: [{ uid: "g", string: "note under the value" }] }] }];
  const as = assertionsOf(kids, { parent: "E" });
  assert.equal(planRemoveValue({ name: "Status", assertions: as, key: "Active" }), null);
});

test("F1: removing the only value child keeps a bare Name:: that holds a relationship attribute", () => {
  const kids = [{ uid: "a", string: "Status::", children: [{ uid: "v", string: "Active" }, { uid: "r", string: "Since:: 2026" }] }];
  const as = assertionsOf(kids, { parent: "E" });
  assert.ok(as[0].rel.length || as[0].values[0].kids, "fixture has content beside or under the value");
  assert.equal(planRemoveValue({ name: "Status", assertions: as, key: "Active" }), null);
});

test("F1: removing a plain only value child still deletes the attribute block", () => {
  const as = assertionsOf([{ uid: "a", string: "Status::", children: [{ uid: "v", string: "Active" }] }], { parent: "E" });
  assert.equal(planRemoveValue({ name: "Status", assertions: as, key: "Active" })?.op, "delete");
});

test("F1: a set value whose text parses as an attribute writes nothing", () => {
  const as = assertionsOf([{ uid: "a", string: "Lang::", children: [{ uid: "v", string: "Python" }] }], { parent: "E" });
  assert.equal(planSetValue({ name: "Lang", assertions: as, raw: "std::vector", home: "E" }), null);
  assert.equal(planSetValue({ name: "Lang", assertions: [], raw: "std::vector", home: "E" }), null);
  const op = planSetValue({ name: "Lang", assertions: as, raw: "Rust", home: "E" });
  assert.deepEqual(applyAttrOp(as, op)[0].values.map((v) => v.raw), ["Rust"]);
});

test("F1: nested bound sections with one attribute and two values plan one create, no op on a null uid", async () => {
  const { planChainChange, attrsOfKids } = await import("../src/model/bucket.js");
  const row = { uid: "C", string: "card", attrs: attrsOfKids([], { parent: "C" }) };
  const plans = planChainChange([], [{ kind: "attr", name: "Status", value: "B" }, { kind: "attr", name: "Status", value: "A" }], row);
  assert.deepEqual(plans, [{ op: "create", parent: "C", string: "Status:: A" }]);
});
