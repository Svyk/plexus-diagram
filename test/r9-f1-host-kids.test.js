import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { assertionsOf, planClearValue, planSetValue } from "../src/model/attr-model.js";

function setup() {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.roamWatch = true;
  fake.seedPage({ title: "Pg", uid: "PG", children: [
    { uid: "m1", string: "roam/meta::", children: [{ uid: "m2", string: "roam/meta::", children: [
      { uid: "s", string: "Status::", children: [{ uid: "v", string: "Active", children: [{ uid: "g", string: "a note under the value" }] }] },
    ] }] },
  ] });
  fake.seedPage({ title: "Pg3", uid: "PG3", children: [
    { uid: "n1", string: "roam/meta::", children: [{ uid: "n2", string: "roam/meta::", children: [{ uid: "n3", string: "roam/meta::", children: [
      { uid: "s3", string: "Status::", children: [{ uid: "v3", string: "Active" }] },
      { uid: "t3", string: "Owner:: Ann", children: [{ uid: "w3", string: "a note" }] },
    ] }] }] },
  ] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const read = (title) => assertionsOf(host.attrKids({ title }), { passThrough: host.passThroughNames(), parent: { title } });
  return { read };
}

test("F1: two pass-through levels: a value child with a note is not a leaf, so clear writes nothing", () => {
  const { read } = setup();
  const as = read("Pg");
  const a = as.find((x) => x.name === "Status");
  assert.ok(a);
  assert.ok(a.values[0].kids, "the value child's note is counted");
  assert.equal(planClearValue({ name: "Status", assertions: as }), null);
});

test("F1: three pass-through levels: a bare Name:: with a value child and a tail with a child are not written over", () => {
  const { read } = setup();
  const as = read("Pg3");
  assert.equal(planSetValue({ name: "Status", assertions: as, raw: "Done" }), null);
  assert.equal(planClearValue({ name: "Owner", assertions: as }), null);
});
