// R9 Unit C: on-board arrows follow the same rule as the graph pass. A link is an attribute link only when the card is
// the assertion's entity (directly or through a proxy) or the attribute block itself.
import test from "node:test";
import assert from "node:assert/strict";
import { cardRefLinks } from "../src/model/card-refs.js";

const row = (uid, string, kids = []) => ({ ":block/uid": uid, ":block/string": string, ":block/children": kids });
const page = (uid, title, content = []) => ({ uid, type: "card", kind: "page", string: `[[${title}]]`, target: { kind: "page", title }, content });
const block = (uid, ref, content = []) => ({ uid, type: "card", kind: "block", string: `((${ref}))`, target: { kind: "block", uid: ref }, content });
const note = (uid, string, content = []) => ({ uid, type: "card", kind: "note", string, target: { kind: "self", uid }, content });
const boardOf = (...items) => ({ items: new Map(items.map((i) => [i.uid, i])), plexus: { v: 2 } });
const labelsOf = (links, from, to) => links.find((l) => l.from === from && l.to === to)?.labels;

test("Status:: see [[B]] is a mention", () => {
  const links = cardRefLinks(boardOf(page("pA", "A", [row("r1", "Status:: see [[B]]")]), page("pB", "B")));
  assert.deepEqual(labelsOf(links, "pA", "pB"), ["mentions"]);
});

test("a plain child with a ref under Owner:: is a mention", () => {
  const links = cardRefLinks(boardOf(page("pA", "A", [row("r1", "Owner::", [row("r2", "see [[B]]")])]), page("pB", "B")));
  assert.deepEqual(labelsOf(links, "pA", "pB"), ["mentions"]);
});

test("Role:: [[B]] under Owner:: [[Jane]] is about the relationship: a mention from the page card", () => {
  const links = cardRefLinks(boardOf(page("pA", "A", [row("r1", "Owner:: [[Jane]]", [row("r2", "Role:: [[B]]")])]), page("pB", "B")));
  assert.deepEqual(labelsOf(links, "pA", "pB"), ["mentions"]);
});

test("roam/meta:: [[B]] is a mention; Status:: [[B]] under roam/meta:: is about the page", () => {
  const a = cardRefLinks(boardOf(page("pA", "A", [row("r1", "roam/meta:: [[B]]")]), page("pB", "B")));
  assert.deepEqual(labelsOf(a, "pA", "pB"), ["mentions"]);
  const b = cardRefLinks(boardOf(page("pA", "A", [row("r1", "roam/meta::", [row("r2", "Status:: [[B]]")])]), page("pB", "B")));
  assert.deepEqual(labelsOf(b, "pA", "pB"), ["Status"]);
});

test("an attribute two levels down is a mention from the page card and labelled from a card of its parent block", () => {
  const nested = [row("outer", "outer", [row("r2", "Status:: [[B]]")])];
  const links = cardRefLinks(boardOf(
    page("pA", "A", nested),
    block("bO", "outer", [row("r2", "Status:: [[B]]")]),
    page("pB", "B"),
  ));
  assert.deepEqual(labelsOf(links, "pA", "pB"), ["mentions"]);
  assert.deepEqual(labelsOf(links, "bO", "pB"), ["Status"]);
});

test("the attribute's name page as target is a mention", () => {
  const links = cardRefLinks(boardOf(page("pA", "A", [row("r1", "[[Status]]:: [[B]]")]), page("pS", "Status"), page("pB", "B")));
  assert.deepEqual(labelsOf(links, "pA", "pS"), ["mentions"]);
  assert.deepEqual(labelsOf(links, "pA", "pB"), ["Status"]);
});

test("a note card that is the attribute block labels its own arrow, and its value children too", () => {
  const own = cardRefLinks(boardOf(note("n1", "Status:: [[B]]"), page("pB", "B")));
  assert.deepEqual(labelsOf(own, "n1", "pB"), ["Status"]);
  const kids = cardRefLinks(boardOf(note("n1", "Owner::", [row("r1", "[[B]]")]), page("pB", "B")));
  assert.deepEqual(labelsOf(kids, "n1", "pB"), ["Owner"]);
});
