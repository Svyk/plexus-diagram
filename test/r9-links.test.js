// R9 Unit C: reduceLinks labels an arrow only where Roam's new attribute model derives the assertion.
import test from "node:test";
import assert from "node:assert/strict";
import { reduceLinks } from "../src/model/links.js";

const eidToItems = new Map([[1, ["A"]], [2, ["B"]]]);
const one = (rows, opts = {}) => reduceLinks(rows, { eidToItems, ...opts })[0];

test("a text tail that holds a ref is a mention", () => {
  const l = one([[1, 2, "s", "Status:: see [[B]]"]]);
  assert.deepEqual(l.labels, ["mentions"]);
  assert.equal(l.kind, "ref");
});

test("a plain child that holds a ref under a bare attribute is a mention", () => {
  const l = one([[1, 2, "s", "see [[B]]", "Owner::"]], { parentStrings: new Map([["s", "Owner::"]]) });
  assert.deepEqual(l.labels, ["mentions"]);
});

test("a refs-only child under a bare attribute still labels a 5-element row", () => {
  const l = one([[1, 2, "s", "[[B]]", "Owner::"]], { parentStrings: new Map([["s", "Owner::"]]) });
  assert.deepEqual(l.labels, ["Owner"]);
  assert.equal(l.kind, "attr");
});

test("roam/meta is pass-through: its own tail and children under it are mentions in the string rule", () => {
  assert.deepEqual(one([[1, 2, "s", "roam/meta:: [[B]]"]]).labels, ["mentions"]);
  assert.deepEqual(one([[1, 2, "s", "[[B]]", "roam/meta::"]], { parentStrings: new Map([["s", "roam/meta::"]]) }).labels, ["mentions"]);
  assert.deepEqual(one([[1, 2, "s", "Kind:: [[B]]"]], { passThrough: ["Kind"] }).labels, ["mentions"]);
});

test("[[Status]]:: names the attribute Status", () => {
  assert.deepEqual(one([[1, 2, "s", "[[Status]]:: [[B]]"]]).labels, ["Status"]);
});

test("a six-element row carries its label; null is a mention whatever the string says", () => {
  assert.deepEqual(one([[1, 2, "s", "Owner:: [[B]]", null, "Owner"]]).labels, ["Owner"]);
  const m = one([[1, 2, "s", "Owner:: [[B]]", null, null]]);
  assert.deepEqual(m.labels, ["mentions"]);
  assert.equal(m.kind, "ref");
  const both = one([[1, 2, "s1", "x [[B]]", null, null], [1, 2, "s2", "[[B]]", "Tags::", "Tags"]]);
  assert.deepEqual(both.labels, ["Tags", "mentions"]);
  assert.equal(both.kind, "attr");
});
