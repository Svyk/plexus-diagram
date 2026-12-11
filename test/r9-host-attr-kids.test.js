// R9 Unit C: host.attrKids / attrKidsMany read an entity's child blocks for the attribute model in at most two
// pull_many calls: level 1 for every miss, then three levels only under bare and pass-through attribute children.
import test from "node:test";
import assert from "node:assert/strict";
import { createHost } from "../src/host/roam.js";
import { assertionsOf, displayValue } from "../src/model/attr-model.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

function setup() {
  const fake = createFakeRoam({ pullMany: true });
  fake.seedPage({ title: "Apollo", uid: "pageApollo", children: [
    { uid: "st", string: "Status:: Active", children: [{ uid: "st1", string: "a note", children: [{ uid: "st2", string: "deep" }] }] },
    { uid: "tg", string: "Tags::", children: [{ uid: "tg1", string: "[[urgent]]" }, { uid: "tg2", string: "[[backend]]", children: [{ uid: "tg3", string: "why" }] }] },
    { uid: "mt", string: "roam/meta::", children: [{ uid: "mt1", string: "Due::", children: [{ uid: "mt2", string: "[[Friday]]" }] }] },
    { uid: "pl", string: "plain", children: [{ uid: "pl1", string: "Hidden:: x" }] },
  ] });
  fake.seedPage({ title: "Other", uid: "pageOther", children: [{ uid: "o1", string: "Owner:: [[Jane]]" }] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  return { fake, host };
}

const many = (fake) => fake.pullLog.filter((p) => p.many).length;

test("attrKids returns level 1 and children only under bare and pass-through blocks", () => {
  const { fake, host } = setup();
  fake.pullLog = [];
  const kids = host.attrKids({ title: "Apollo" });
  assert.equal(many(fake), 2);
  assert.deepEqual(kids.map((k) => k.uid), ["st", "tg", "mt", "pl"]);
  const by = new Map(kids.map((k) => [k.uid, k]));
  assert.equal(by.get("st").children, undefined, "a tail-form block keeps only its child count");
  assert.equal(by.get("st").kids, 1);
  assert.equal(by.get("pl").children, undefined);
  assert.equal(by.get("pl").kids, 1);
  assert.deepEqual(by.get("tg").children.map((c) => c.uid), ["tg1", "tg2"]);
  assert.deepEqual(by.get("tg").children[1].children.map((c) => c.uid), ["tg3"]);
  assert.deepEqual(by.get("mt").children[0].children.map((c) => c.uid), ["mt2"]);
  const as = assertionsOf(kids);
  assert.deepEqual(as.map((a) => [a.name, displayValue(a)]), [["Status", "Active"], ["Tags", "urgent backend"], ["Due", "Friday"]]);
  assert.equal(as[0].subKids, true);
});

test("attrKids memoizes, forgetAttrKids drops one entity, attrKidsMany batches misses", () => {
  const { fake, host } = setup();
  host.attrKids({ title: "Apollo" });
  fake.pullLog = [];
  host.attrKids({ title: "Apollo" });
  assert.equal(fake.pullLog.length, 0, "memo hit");
  const res = host.attrKidsMany([{ title: "Apollo" }, { title: "Other" }, { title: "Missing" }]);
  assert.ok(res instanceof Map);
  assert.deepEqual(res.get("t:Other").map((k) => k.uid), ["o1"]);
  assert.equal(res.get("t:Apollo").length, 4);
  assert.equal(res.get("t:Missing"), null, "a missing entity is null");
  assert.equal(many(fake), 1, "only the misses, one level-1 pull; no bare child under Other");
  host.forgetAttrKids({ title: "Apollo" });
  fake.pullLog = [];
  host.attrKids({ title: "Other" });
  assert.equal(fake.pullLog.length, 0, "Other still memoized");
  host.attrKids({ title: "Apollo" });
  assert.equal(many(fake), 2, "Apollo read again");
});

test("attrKids reads a block entity by uid", () => {
  const { host } = setup();
  const kids = host.attrKids({ uid: "pl" });
  assert.deepEqual(kids.map((k) => k.string), ["Hidden:: x"]);
});

test("passThroughNames: roam/meta plus :attr/proxy pages, memoized, never throws", () => {
  const { fake, host } = setup();
  let calls = 0;
  fake.setQ((q) => {
    if (String(q).includes(":attr/proxy")) { calls += 1; return [["Kind"]]; }
    return [];
  });
  const names = host.passThroughNames();
  assert.ok(names.has("roam/meta"));
  assert.ok(names.has("Kind"));
  host.passThroughNames();
  assert.equal(calls, 1);
  const { fake: f2, host: h2 } = setup();
  f2.setQ(() => { throw new Error("down"); });
  const fallback = h2.passThroughNames();
  assert.deepEqual([...fallback], ["roam/meta"]);
});
