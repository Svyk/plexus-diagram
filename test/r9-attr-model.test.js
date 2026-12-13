import { test } from "node:test";
import assert from "node:assert/strict";
import {
  attrName, parseAttr, refTokens, singleRefOf, valueKey, entityRefOf, entityKey, assertionsOf, valuesFor,
  displayValue, assertedRef, planSetValue, planClearValue, planRemoveValue, planAddValue, applyAttrOp, harcAssertions,
} from "../src/model/attr-model.js";
import { attrNameOf } from "../src/model/schema.js";
import { budgetMessage, measureBudget } from "./fixtures/speed.js";
import * as C from "./fixtures/attr-cases.js";

const brief = (list) => list.map((a) => ({ name: a.name, uid: a.uid, values: a.values.map((v) => ({ kind: v.kind, key: v.key, uid: v.uid })) }));
const vals = (a) => a.values.map((v) => `${v.kind}:${v.key}@${v.uid}`);

test("Apollo: three assertions with the doc's value sources, equal to harcAssertions of the doc's pulls", () => {
  const list = assertionsOf(C.APOLLO.kids, { parent: "page-apollo" });
  assert.deepEqual(brief(list), [
    { name: "Status", uid: "blk-status", values: [{ kind: "text", key: "Active", uid: "blk-status" }] },
    { name: "Owner", uid: "blk-owner", values: [{ kind: "page", key: "Jane Doe", uid: "blk-owner" }] },
    { name: "Tags", uid: "blk-tags", values: [{ kind: "page", key: "urgent", uid: "blk-tag1" }, { kind: "page", key: "backend", uid: "blk-tag2" }] },
  ]);
  assert.deepEqual(brief(harcAssertions(C.APOLLO_HARCS)), brief(list));
  assert.deepEqual(brief(harcAssertions({ ":harc/_e": C.APOLLO_HARCS })), brief(list));
  assert.equal(list[0].form, "tail");
  assert.equal(list[0].tail, "text");
  assert.equal(list[1].tail, "refs");
  assert.equal(list[2].form, "children");
  assert.equal(list[2].tail, null);
  assert.equal(list[2].values[0].whole, true);
});

test("Role:: Lead under Owner:: lands in rel, not values and not on Apollo", () => {
  const list = assertionsOf(C.APOLLO_ROLE.kids);
  assert.equal(list.length, 1);
  assert.deepEqual(vals(list[0]), ["page:Jane Doe@blk-owner"]);
  assert.deepEqual(list[0].rel.map((r) => [r.name, r.uid, r.values[0].key]), [["Role", "blk-role", "Lead"]]);
  assert.deepEqual(valuesFor(list, "Role"), []);
  assert.equal(list[0].subKids, true);
});

test("exclusivity: a tail claims the value and children are sub-content", () => {
  const [a] = assertionsOf(C.EXCLUSIVE.kids);
  assert.deepEqual(vals(a), ["text:Active@ex-status"]);
  assert.equal(a.subKids, true);
  assert.equal(a.values[0].kids, true);
});

test("A5 / R8: empty bare keeps the attribute with no value", () => {
  const [a] = assertionsOf(C.EMPTY_BARE.kids);
  assert.equal(a.name, "Status");
  assert.equal(a.form, "empty");
  assert.deepEqual(a.values, []);
});

test("A1: two Status blocks are two assertions; values concatenate in block order", () => {
  const list = assertionsOf(C.TWO_BLOCKS.kids);
  assert.deepEqual(list.map((a) => a.uid), ["tb-1", "tb-2"]);
  assert.deepEqual(valuesFor(list, "Status").map((v) => v.key), ["Active", "Blocked"]);
  const plan = planSetValue({ name: "Status", assertions: list, raw: "Done" });
  assert.deepEqual(plan, { op: "string", uid: "tb-1", string: "Status:: Done" });
});

test("A2: every ref of one refs-only child is a value from that child; rewrite replaces one token", () => {
  const list = assertionsOf(C.MULTI_REF_CHILD.kids);
  assert.deepEqual(vals(list[0]), ["page:a@mr-c", "page:b@mr-c", "page:c@mr-c"]);
  assert.equal(list[0].values[0].whole, false);
  const plan = planRemoveValue({ name: "Tags", assertions: list, key: "b" });
  assert.deepEqual(plan, { op: "string", uid: "mr-c", string: "[[a]] #c" });
});

test("A3: a ref plus text child is one node value", () => {
  const [a] = assertionsOf(C.REF_PLUS_TEXT.kids);
  assert.deepEqual(vals(a), ["node:see [[Jane]] today@rt-c"]);
  assert.equal(a.values[0].raw, "see [[Jane]] today");
  assert.equal(a.values[0].whole, true);
});

test("A4: children of a value child are ignored and the value is marked kids", () => {
  const [a] = assertionsOf(C.VALUE_CHILD_KIDS.kids);
  assert.deepEqual(vals(a), ["page:a@vk-a"]);
  assert.equal(a.values[0].kids, true);
  assert.deepEqual(a.rel, []);
  assert.equal(planClearValue({ name: "Tags", assertions: [a] }), null);
});

test("A6: blank and class-tag-only children are not values", () => {
  const [a] = assertionsOf(C.BLANK_CHILDREN.kids);
  assert.deepEqual(vals(a), ["page:a@bc-4"]);
});

test("A7 / A8: attributes under a single-ref block belong to the referenced node", () => {
  assert.deepEqual(singleRefOf(C.PROXY_DAILY.block.string), { title: "Project Apollo" });
  assert.deepEqual(singleRefOf(C.PROXY_BLOCK.block.string), { uid: "abc123" });
  const list = assertionsOf(C.PROXY_DAILY.block.children);
  assert.deepEqual(list.map((a) => a.name), ["Status", "Owner"]);
  const chain = [C.PROXY_DAILY.block.children[1], C.PROXY_DAILY.block, C.PROXY_DAILY.page];
  assert.deepEqual(assertedRef(chain, { title: "B" }).entity, { title: "Project Apollo" });
  assert.equal(assertedRef(chain, { title: "B" }).proxy, true);
  const chainB = [C.PROXY_BLOCK.block.children[0], C.PROXY_BLOCK.block];
  assert.deepEqual(assertedRef(chainB, { title: "B" }).entity, { uid: "abc123" });
});

test("A9: exactly one reference", () => {
  for (const [s, want] of C.SINGLE_REFS) assert.deepEqual(singleRefOf(s), want, s);
});

test("A10: attribute children of a refs-only value child are not the relationship's", () => {
  const [a] = assertionsOf(C.VALUE_CHILD_ATTRS.kids);
  assert.deepEqual(vals(a), ["page:Jane@vc-jane"]);
  assert.deepEqual(a.rel, []);
  assert.equal(a.values[0].kids, true);
  const kid = C.VALUE_CHILD_ATTRS.kids[0];
  const chain = [kid.children[0].children[0], kid.children[0], kid, { title: "P" }];
  // Role:: Lead is about Jane; with a [[Lead]] tail its entity would be Jane via the proxy rule.
  const roleRef = [{ uid: "r", string: "Role:: [[Lead]]" }, kid.children[0], kid, { title: "P" }];
  assert.deepEqual(assertedRef(roleRef, { title: "Lead" }).entity, { title: "Jane" });
  assert.equal(assertedRef(chain, { title: "Lead" }), null);
});

test("A11 / pass-through: roam/meta, a custom name, nested, with via", () => {
  const list = assertionsOf(C.PASS_NESTED.kids, { passThrough: C.PASS_NESTED.passThrough, parent: "P" });
  assert.deepEqual(list.map((a) => [a.name, a.uid, a.via]), [["Status", "pn-status", ["pn-meta", "pn-custom"]], ["Owner", "pn-owner", ["pn-meta"]]]);
  assert.equal(list[0].parent, "pn-custom");
  assert.deepEqual(assertionsOf(C.PASS_NESTED.kids).map((a) => a.name), ["Custom", "Owner"]);
  assert.deepEqual(assertionsOf(C.PASS_NESTED.kids, { passThrough: new Set(["Custom"]) }).map((a) => a.name), ["Status", "Owner"]);
  assert.deepEqual(assertionsOf(C.PASS_NESTED.kids, { passThrough: (n) => n === "Custom" }).map((a) => a.name), ["Status", "Owner"]);
  assert.deepEqual(assertionsOf(C.PASS_NESTED.kids, { passThrough: ["Custom"], depth: 1 }).map((a) => a.name), ["Owner"]);
});

test("A12: tail and plain children of a pass-through block are inert", () => {
  const list = assertionsOf(C.PASS_INERT.kids);
  assert.deepEqual(list.map((a) => [a.name, vals(a)]), [["Status", ["text:Done@pi-status"]]]);
  assert.equal(planSetValue({ name: "roam/meta", assertions: list, raw: "x", home: "h" }), null);
  assert.equal(planAddValue({ name: "roam/meta", assertions: list, ref: "[[x]]", home: "h" }), null);
});

test("A13: name spellings and limits (attrName and schema attrNameOf agree)", () => {
  for (const [s, want] of C.NAMES) {
    assert.equal(attrName(s), want, s);
    assert.equal(attrNameOf(s), want, s);
  }
  const p = parseAttr("[[Status]]:: x");
  assert.equal(p.name, "Status");
  assert.equal(p.nameRaw, "[[Status]]");
});

test("A14: commas between refs read as one text value", () => {
  const [a] = assertionsOf(C.COMMA_REFS.kids);
  assert.equal(a.tail, "text");
  assert.deepEqual(vals(a), ["text:[[a]], [[b]]@cr-tags"]);
  assert.equal(refTokens("[[a]], [[b]]"), null);
});

test("A15: a later Name:: line is not an attribute", () => {
  assert.deepEqual(assertionsOf(C.LATER_LINE.kids), []);
});

test("A16: nested refs inside a value ref give only the outer page", () => {
  const [a] = assertionsOf(C.NESTED_VALUE.kids);
  assert.deepEqual(vals(a), ["page:Jane [[Doe]]@nv-owner"]);
});

test("A17: child order, then token order, from the order fields", () => {
  const list = assertionsOf(C.ORDERED.kids);
  assert.deepEqual(list.map((a) => a.name), ["First", "Tags"]);
  assert.deepEqual(list[1].values.map((v) => v.key), ["a", "b", "c", "d"]);
  const kidsForm = assertionsOf([{ ":block/uid": "k", ":block/string": "Tags::", ":block/order": 0, ":block/children": [
    { ":block/uid": "k2", ":block/string": "[[y]]", ":block/order": 1 },
    { ":block/uid": "k1", ":block/string": "[[x]]", ":block/order": 0 },
  ] }]);
  assert.deepEqual(kidsForm[0].values.map((v) => `${v.key}@${v.uid}`), ["x@k1", "y@k2"]);
});

test("class tags: blank tail, stripped text, never a value, name ignored", () => {
  const list = assertionsOf(C.CLASS_TAGS.kids);
  const by = Object.fromEntries(list.map((a) => [a.name, a]));
  assert.equal(by.Status.form, "children");
  assert.deepEqual(vals(by.Status), ["page:Active@ct-v"]);
  assert.deepEqual(by.Status.classTags, ["#.red"]);
  assert.deepEqual(vals(by.Note), ["text:Active done@ct-text"]);
  assert.deepEqual(vals(by.Owner), ["page:Jane@ct-refs"]);
  assert.deepEqual(vals(by.Kind), ["text:thing@ct-name"]);
  assert.equal(parseAttr("Status:: #.red").kind, "blank");
  assert.deepEqual(refTokens("[[A]] #.x #[[.y]]").map((t) => t.key), ["A"]);
  assert.equal(refTokens("#.x"), null);
});

test("parseAttr reports offsets and tokens; refTokens types", () => {
  const p = parseAttr("Tags:: [[a]] #b ((c1))");
  assert.equal(p.kind, "refs");
  assert.equal(p.tailAt, 6);
  assert.deepEqual(p.tokens.map((t) => [t.type, t.key, t.at]), [["page", "a", 7], ["tag", "b", 13], ["block", "c1", 16]]);
  assert.equal(parseAttr("no attr"), null);
  assert.equal(parseAttr(null), null);
  assert.equal(parseAttr("Status:: Active").text, "Active");
});

test("valueKey, entityRefOf, entityKey, displayValue", () => {
  assert.equal(valueKey(" [[High]] "), "High");
  assert.equal(valueKey("#High"), "High");
  assert.equal(valueKey("#[[A B]]"), "A B");
  assert.equal(valueKey("plain"), "plain");
  assert.deepEqual(entityRefOf({ kind: "page", target: { kind: "page", title: "P", uid: "pu" } }), { title: "P", uid: "pu" });
  assert.deepEqual(entityRefOf({ kind: "page", target: { kind: "page", title: "P" } }), { title: "P" });
  assert.deepEqual(entityRefOf({ kind: "block", target: { kind: "block", uid: "b1" } }), { uid: "b1" });
  assert.equal(entityRefOf({ kind: "note", target: { kind: "self", uid: "n" } }), null);
  assert.equal(entityKey({ title: "P", uid: "pu" }), "t:P");
  assert.equal(entityKey({ uid: "b1" }), "u:b1");
  assert.equal(entityKey(null), null);
  const list = assertionsOf(C.APOLLO.kids);
  assert.equal(displayValue(list[2]), "urgent backend");
  assert.equal(displayValue(list[0]), "Active");
  assert.equal(displayValue(list[1]), "Jane Doe");
  const [blk] = assertionsOf([{ uid: "x", string: "See:: ((abc))" }]);
  assert.equal(displayValue(blk, (uid) => (uid === "abc" ? "Resolved" : null)), "Resolved");
  assert.equal(displayValue(blk), "((abc))");
});

test("assertedRef: direct, value child, text tail, relationship, pass-through, proxy, name page, deep", () => {
  const page = { title: "A" };
  // direct
  assert.deepEqual(assertedRef([{ uid: "s", string: "Status:: [[B]]" }, page], { title: "B" }), { name: "Status", source: "s", attr: "s", entity: { title: "A" }, proxy: false });
  // value child under bare
  const bare = { uid: "o", string: "Owner::" };
  assert.deepEqual(assertedRef([{ uid: "c", string: "[[B]]" }, bare, page], { title: "B" }), { name: "Owner", source: "c", attr: "o", entity: { title: "A" }, proxy: false });
  // plain child containing a ref: mention
  assert.equal(assertedRef([{ uid: "c", string: "see [[B]]" }, bare, page], { title: "B" }), null);
  // text tail: mention
  assert.equal(assertedRef([{ uid: "s", string: "Status:: see [[B]]" }, page], { title: "B" }), null);
  // child under a tail-form attribute: mention
  assert.equal(assertedRef([{ uid: "c", string: "[[B]]" }, { uid: "o", string: "Owner:: [[X]]" }, page], { title: "B" }), null);
  // relationship attribute
  assert.equal(assertedRef([{ uid: "r", string: "Role:: [[Lead]]" }, { uid: "o", string: "Owner:: [[Jane]]" }, page], { title: "Lead" }), null);
  // pass-through
  assert.equal(assertedRef([{ uid: "m", string: "roam/meta:: [[B]]" }, page], { title: "B" }), null);
  assert.deepEqual(assertedRef([{ uid: "s", string: "Status:: [[B]]" }, { uid: "m", string: "roam/meta::" }, page], { title: "B" }).entity, { title: "A" });
  assert.equal(assertedRef([{ uid: "s", string: "Status:: [[B]]" }, { uid: "m", string: "Custom::" }, page], { title: "B" }, { passThrough: ["Custom"] }).name, "Status");
  // proxy
  assert.deepEqual(assertedRef([{ uid: "s", string: "Owner:: [[B]]" }, { uid: "d", string: "[[A]]" }, { title: "Daily" }], { title: "B" }), { name: "Owner", source: "s", attr: "s", entity: { title: "A" }, proxy: true });
  // name page as target
  assert.equal(assertedRef([{ uid: "s", string: "Status:: [[B]]" }, page], { title: "Status" }), null);
  assert.equal(assertedRef([{ uid: "s", string: "[[Status]]:: [[B]]" }, page], { title: "Status" }), null);
  // deep nesting: the entity is the direct parent block
  const deep = [{ uid: "s", string: "Status:: [[B]]" }, { uid: "p1", string: "a plain block" }, { uid: "p0", string: "parent" }, page];
  assert.deepEqual(assertedRef(deep, { title: "B" }).entity, { uid: "p1" });
  // block target
  assert.equal(assertedRef([{ uid: "s", string: "See:: ((abc))" }, page], { uid: "abc" }).name, "See");
  // chain too short to know the entity
  assert.equal(assertedRef([{ uid: "s", string: "Status:: [[B]]" }], { title: "B" }), null);
  assert.equal(assertedRef([{ uid: "s", string: "plain [[B]]" }, page], { title: "B" }), null);
});

// ---- write rules: one test per cell ----

const W = (key, opts) => assertionsOf(C.WRITE_FORMS[key].kids, { parent: C.WRITE_FORMS[key].home, ...opts });
const set = (key, raw, all = false) => planSetValue({ name: "Status", assertions: W(key), raw, home: "home", all });
const clear = (key) => planClearValue({ name: "Status", assertions: W(key) });
const remove = (key, k) => planRemoveValue({ name: "Status", assertions: W(key), key: k });
const add = (key, ref) => planAddValue({ name: "Status", assertions: W(key), ref, home: "home" });

test("write none: set creates, clear and remove do nothing, add creates", () => {
  assert.deepEqual(set("none", "Done"), { op: "create", parent: "home", string: "Status:: Done" });
  assert.equal(planSetValue({ name: "Status", assertions: W("none"), raw: "Done" }), null);
  assert.equal(clear("none"), null);
  assert.equal(remove("none", "Done"), null);
  assert.deepEqual(add("none", "[[B]]"), { op: "create", parent: "home", string: "Status:: [[B]]" });
});

test("write inline text: set replaces the tail, clear only without children, remove deletes, add creates a new block", () => {
  assert.deepEqual(set("text", "Done"), { op: "string", uid: "w-text", string: "Status:: Done" });
  assert.equal(set("text", "Active"), null);
  assert.deepEqual(set("textRef", "Done"), { op: "string", uid: "w-textref", string: "Status:: Done" });
  assert.deepEqual(set("textKids", "Done"), { op: "string", uid: "w-textk", string: "Status:: Done" });
  assert.deepEqual(clear("text"), { op: "string", uid: "w-text", string: "Status::" });
  assert.equal(clear("textKids"), null);
  assert.deepEqual(remove("text", "Active"), { op: "delete", uid: "w-text", restore: { parent: "home", order: 0, string: "Status:: Active" } });
  assert.equal(remove("text", "Other"), null);
  assert.deepEqual(add("text", "[[B]]"), { op: "create", parent: "home", string: "Status:: [[B]]" });
  assert.deepEqual(add("textRef", "[[C]]"), { op: "create", parent: "home", string: "Status:: [[C]]" });
});

test("write inline text keeps the name spelling and class tags", () => {
  const list = assertionsOf([{ uid: "k", string: "#.x [[Status]]:: Active #.red", children: [{ uid: "kc", string: "sub" }] }]);
  assert.deepEqual(planSetValue({ name: "Status", assertions: list, raw: "Done" }), { op: "string", uid: "k", string: "#.x [[Status]]:: Done #.red" });
  const leaf = assertionsOf([{ uid: "k", string: "[[Status]]:: Active #.red" }]);
  assert.deepEqual(planClearValue({ name: "Status", assertions: leaf }), { op: "string", uid: "k", string: "[[Status]]:: #.red" });
});

test("write inline refs, one: set replaces the ref, clear and remove as text, add appends", () => {
  assert.deepEqual(set("refOne", "[[Done]]"), { op: "string", uid: "w-ref1", string: "Status:: [[Done]]" });
  assert.equal(set("refOne", "Active"), null);
  assert.deepEqual(clear("refOne"), { op: "string", uid: "w-ref1", string: "Status::" });
  assert.deepEqual(remove("refOne", "[[Active]]"), { op: "delete", uid: "w-ref1", restore: { parent: "home", order: 0, string: "Status:: [[Active]]" } });
  assert.deepEqual(add("refOne", "[[B]]"), { op: "string", uid: "w-ref1", string: "Status:: [[Active]] [[B]]" });
  assert.equal(add("refOne", "[[Active]]"), null);
});

test("write inline refs, several: lanes replace or swap, all writes nothing, clear nothing, remove one token, add appends", () => {
  assert.deepEqual(set("refMany", "[[Done]]"), { op: "string", uid: "w-refn", string: "Status:: [[Done]] [[Blocked]]" });
  assert.deepEqual(set("refMany", "[[Blocked]]"), { op: "string", uid: "w-refn", string: "Status:: [[Blocked]] [[Active]]" });
  assert.equal(set("refMany", "Active"), null);
  assert.equal(set("refMany", "[[Done]]", true), null);
  assert.equal(set("refMany", "[[Active]]", true), null);
  assert.equal(clear("refMany"), null);
  assert.deepEqual(remove("refMany", "Blocked"), { op: "string", uid: "w-refn", string: "Status:: [[Active]]" });
  assert.deepEqual(remove("refMany", "Active"), { op: "string", uid: "w-refn", string: "Status:: [[Blocked]]" });
  assert.deepEqual(add("refMany", "#C"), { op: "string", uid: "w-refn", string: "Status:: [[Active]] [[Blocked]] #C" });
});

test("write bare with value children: never the tail; rewrite the child, delete leaves, add a child", () => {
  // set, one value
  assert.deepEqual(set("childOne", "[[Done]]"), { op: "string", uid: "w-c1-v", string: "[[Done]]" });
  assert.deepEqual(set("childOneText", "Done"), { op: "string", uid: "w-c1t-v", string: "Done" });
  assert.equal(set("childOne", "Active"), null);
  // set, several
  assert.deepEqual(set("childMany", "[[Done]]"), { op: "string", uid: "w-cn-a", string: "[[Done]]" });
  assert.equal(set("childMany", "Blocked"), null);
  assert.equal(set("childMany", "[[Done]]", true), null);
  assert.deepEqual(set("childTokens", "[[Done]]"), { op: "string", uid: "w-ct-v", string: "[[Done]] [[Blocked]]" });
  // clear
  assert.deepEqual(clear("childOne"), { op: "delete", uid: "w-c1-v", restore: { parent: "w-c1", order: 0, string: "[[Active]]" } });
  assert.equal(clear("childOneKids"), null);
  assert.equal(clear("childMany"), null);
  assert.equal(clear("childTokens"), null);
  // remove
  assert.deepEqual(remove("childOne", "Active"), { op: "delete", uid: "w-c1", restore: { parent: "home", order: 0, string: "Status::" } });
  assert.deepEqual(remove("childMany", "Blocked"), { op: "delete", uid: "w-cn-b", restore: { parent: "w-cn", order: 1, string: "[[Blocked]]" } });
  assert.deepEqual(remove("childTokens", "Active"), { op: "string", uid: "w-ct-v", string: "[[Blocked]]" });
  assert.equal(remove("childMany", "Nope"), null);
  // add
  assert.deepEqual(add("childOne", "[[B]]"), { op: "create", parent: "w-c1", string: "[[B]]" });
  assert.equal(add("childMany", "[[Blocked]]"), null);
});

test("write bare without value children: set writes the tail, clear and remove nothing, add a child", () => {
  assert.deepEqual(set("bare", "Done"), { op: "string", uid: "w-bare", string: "Status:: Done" });
  assert.deepEqual(set("bareRel", "Done"), { op: "string", uid: "w-barer", string: "Status:: Done" });
  assert.equal(clear("bare"), null);
  assert.equal(remove("bare", "Done"), null);
  assert.deepEqual(add("bare", "[[B]]"), { op: "create", parent: "w-bare", string: "[[B]]" });
});

test("a value child that has its own children is never deleted", () => {
  const list = assertionsOf([{ uid: "a", string: "Status::", children: [
    { uid: "v1", string: "[[Active]]", children: [{ uid: "d", string: "detail" }] },
    { uid: "v2", string: "[[Blocked]]" },
  ] }]);
  assert.equal(planRemoveValue({ name: "Status", assertions: list, key: "Active" }), null);
});

test("partial children (count only) plan nothing", () => {
  const list = assertionsOf([{ uid: "a", string: "Status::", kids: 2 }]);
  assert.equal(list[0].form, "children");
  for (const plan of [
    planSetValue({ name: "Status", assertions: list, raw: "X", home: "h" }),
    planClearValue({ name: "Status", assertions: list }),
    planRemoveValue({ name: "Status", assertions: list, key: "X" }),
    planAddValue({ name: "Status", assertions: list, ref: "[[X]]", home: "h" }),
  ]) assert.equal(plan, null);
  const tail = assertionsOf([{ uid: "b", string: "Status:: Active", kids: 3 }]);
  assert.equal(tail[0].subKids, true);
  assert.equal(planClearValue({ name: "Status", assertions: tail }), null);
});

test("no plan ever sets a tail on a block whose children are values", () => {
  const raws = ["Done", "[[Done]]", "[[Active]]", "Active", "[[Blocked]]", "#C", "((abc))"];
  const fixtures = [...Object.values(C.WRITE_FORMS).map((f) => f.kids), C.APOLLO.kids, C.MULTI_REF_CHILD.kids, C.REF_PLUS_TEXT.kids,
    C.VALUE_CHILD_KIDS.kids, C.BLANK_CHILDREN.kids, C.VALUE_CHILD_ATTRS.kids, C.ORDERED.kids, C.CLASS_TAGS.kids];
  let checked = 0;
  for (const kids of fixtures) {
    const list = assertionsOf(kids, { parent: "home" });
    const childForm = new Set(list.filter((a) => a.form === "children").map((a) => a.uid));
    for (const name of new Set(list.map((a) => a.name))) {
      const plans = [planClearValue({ name, assertions: list })];
      for (const raw of raws) {
        for (const all of [false, true]) plans.push(planSetValue({ name, assertions: list, raw, home: "home", all }));
        plans.push(planRemoveValue({ name, assertions: list, key: raw }));
        plans.push(planAddValue({ name, assertions: list, ref: raw, home: "home" }));
      }
      for (const plan of plans) {
        if (plan?.op !== "string" || !childForm.has(plan.uid)) continue;
        const p = parseAttr(plan.string);
        assert.ok(p && p.kind === "blank", `tail set on ${plan.uid}: ${plan.string}`);
      }
      for (const plan of plans) {
        if (plan?.op !== "string") continue;
        const a = list.find((x) => x.uid === plan.uid);
        if (a?.form === "tail" && a.subKids) assert.notEqual(parseAttr(plan.string)?.kind, "blank", `tail blanked over children on ${plan.uid}`);
      }
      checked += plans.length;
    }
  }
  assert.ok(checked > 200);
});

test("applyAttrOp gives the working copy after each op kind", () => {
  let list = W("childMany");
  const del = planRemoveValue({ name: "Status", assertions: list, key: "Blocked" });
  list = applyAttrOp(list, del);
  assert.deepEqual(vals(list[0]), ["page:Active@w-cn-a"]);
  list = applyAttrOp(list, { op: "string", uid: "w-cn-a", string: "[[Done]]" });
  assert.deepEqual(vals(list[0]), ["page:Done@w-cn-a"]);
  list = applyAttrOp(list, { op: "create", parent: "w-cn", string: "[[More]]" });
  assert.deepEqual(list[0].values.map((v) => v.key), ["Done", "More"]);
  list = applyAttrOp(list, { op: "create", parent: "home", string: "Owner:: [[X]]" });
  assert.deepEqual(list.map((a) => a.name), ["Status", "Owner"]);
  list = applyAttrOp(list, { op: "string", uid: "w-cn", string: "Status:: inline" });
  assert.deepEqual(vals(list[0]), ["text:inline@w-cn"]);
  list = applyAttrOp(list, { op: "string", uid: "w-cn", string: "not an attribute" });
  assert.deepEqual(list.map((a) => a.name), ["Owner"]);
  list = applyAttrOp(list, { op: "delete", uid: list[0].uid });
  assert.deepEqual(list, []);
  assert.deepEqual(applyAttrOp(W("text"), null).map((a) => a.uid), ["w-text"]);
  const fresh = applyAttrOp([], { op: "create", parent: "home", string: "Status:: Done" });
  assert.deepEqual(vals(fresh[0]), ["text:Done@null"]);
});

test("applyAttrOp chains planned ops: two set plans on one entity leave consistent text", () => {
  let list = W("text");
  const p1 = planSetValue({ name: "Status", assertions: list, raw: "Doing" });
  list = applyAttrOp(list, p1);
  const p2 = planSetValue({ name: "Status", assertions: list, raw: "Done" });
  assert.deepEqual(p2, { op: "string", uid: "w-text", string: "Status:: Done" });
  assert.equal(planSetValue({ name: "Status", assertions: applyAttrOp(list, p2), raw: "Done" }), null);
});

test("speed: 5,000 children parse in under 50 ms", () => {
  const kids = [];
  for (let i = 0; i < 2500; i++) {
    const m = i % 5;
    kids.push({ uid: `k${i}`, string: m === 0 ? `Status:: Active ${i}` : m === 1 ? `Owner:: [[P${i}]] [[Q${i}]]` : m === 2 ? `Tags::` : m === 3 ? `plain line ${i} with [[ref]]` : `#.x Kind:: [[K]] #.y`, order: i });
  }
  const values = [];
  for (let i = 0; i < 2500; i++) values.push({ uid: `v${i}`, string: i % 2 ? `[[V${i}]]` : `value ${i}`, order: 2500 - i });
  kids.push({ uid: "big", string: "Many::", children: values, order: 9999 });
  assertionsOf(kids);
  let list = [];
  const verdict = measureBudget(() => { list = assertionsOf(kids); }, 50, { runs: 1 });
  assert.equal(list.at(-1).values.length, 2500);
  assert.ok(verdict.ok, budgetMessage("assertionsOf 5,000 children", verdict));
});
