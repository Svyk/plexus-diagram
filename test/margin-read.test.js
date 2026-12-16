import test from "node:test";
import assert from "node:assert/strict";
import { ANCHOR_PULL, EXIST_PULL, NOTE_PULL, SOURCE_PULL, anchorUidOf, noteOfRef, previewOf, readMargin } from "../src/margin/read.js";
import { anchorId } from "../src/vendor/margin/core/index.js";
import { createMarginGraph } from "./fixtures/margin-graph.js";

const HL = (text) => ({ ":pdf-highlight": { ":content": { ":text": text } } });

// An essay on tea (the source page) and a page of notes about it.
function essay() {
  const g = createMarginGraph();
  const src = g.page("Essay on tea", "srcPage01");
  const notes = g.page("Notes on tea", "notesPg01");
  g.add(src, "^^The leaves are rolled^^ #h/yellow", { uid: "hl1aaaaaa", props: HL("The leaves are rolled by hand before they dry") });
  g.add(src, "^^Steeping takes three minutes^^", { uid: "hl2aaaaaa", props: HL("Steeping takes three minutes") });
  g.add(src, "^^Water just off the boil^^", { uid: "hl3aaaaaa", props: HL("Water just off the boil") });
  g.add(src, "^^A cup for every guest^^", { uid: "hl4aaaaaa", props: HL("A cup for every guest") });
  g.add(notes, "The bridge essay says the exact highlighted words matter", { uid: "blk5aaaaa" });
  g.add("hl1aaaaaa", "A first thought on rolling", { uid: "childN01a" });
  g.add("hl1aaaaaa", "colour:: green", { uid: "hlAttr01a" });
  g.add("hl1aaaaaa", "^^nested highlight^^", { uid: "hlNest01a", props: HL("nested") });
  g.tree(notes, [
    { s: "Their second argument assumes what it sets out to prove", uid: "noteOne01", kids: [
      { s: "contradicts:: ((hl1aaaaaa))", uid: "n1contra1" },
      { s: "supports:: ((hl2aaaaaa)) ((hl3aaaaaa))", uid: "n1suppo01" },
      { s: "see also::", uid: "n1seeal01", kids: [{ s: "((hl4aaaaaa))", uid: "n1seeval1" }] },
      { s: "questions:: ((blk5aaaaa))", uid: "n1quest01", kids: [{ s: "quote:: the exact highlighted words", uid: "n1quote01" }] },
    ] },
    { s: "A note with metadata", uid: "noteTwo01", kids: [
      { s: "roam/meta::", uid: "n2meta001", kids: [{ s: "about:: ((hl2aaaaaa))", uid: "n2about01" }] },
    ] },
    { s: "A note with a user pass-through", uid: "noteThr01", kids: [
      { s: "my-meta::", uid: "n3meta001", kids: [{ s: "about:: ((hl3aaaaaa))", uid: "n3about01" }] },
    ] },
    { s: "A note with a text tail", uid: "noteFou01", kids: [{ s: "contradicts:: see ((hl1aaaaaa)), and more", uid: "n4text001" }] },
    { s: "A note with page refs", uid: "noteFiv01", kids: [{ s: "supports:: [[Tea]] ((hl2aaaaaa)) #green", uid: "n5supp001" }] },
    { s: "A note that points at a deleted block", uid: "noteSev01", kids: [{ s: "about:: ((goneBlk01))", uid: "n7gone001" }, { s: "about:: ((hl4aaaaaa))", uid: "n7hl40001" }] },
    { s: "Just mentions ((hl2aaaaaa)) in passing", uid: "mention01" },
  ]);
  // Counted once: a child note of hl3 that also links to hl3 by attribute.
  g.tree("hl3aaaaaa", [{ s: "Boil it gently", uid: "childN03a", kids: [{ s: "about:: ((hl3aaaaaa))", uid: "c3about01" }] }]);
  return g;
}

const ANCHORS = [{ uid: "hl1aaaaaa" }, { uid: "hl2aaaaaa" }, { uid: "hl3aaaaaa" }, { uid: "hl4aaaaaa" }];
const noteIds = (m, anchor) => (m.byAnchor.get(anchor) || []).map((e) => e.note);
const linksOf = (m, uid) => m.notes.find((n) => n.uid === uid)?.links || [];

test("every link shape of the contract reaches its anchor", () => {
  const g = essay();
  const m = readMargin({ anchors: ANCHORS, pull: g.marginPull, passThrough: new Set(["roam/meta"]) });
  assert.equal(m.failed, false);
  assert.deepEqual(noteIds(m, "hl1aaaaaa").sort(), ["childN01a", "noteOne01"]);
  assert.deepEqual(noteIds(m, "hl2aaaaaa").sort(), ["noteFiv01", "noteOne01", "noteTwo01"]);
  assert.deepEqual(noteIds(m, "hl3aaaaaa").sort(), ["childN03a", "noteOne01"]);
  assert.deepEqual(noteIds(m, "hl4aaaaaa").sort(), ["noteOne01", "noteSev01"]);
  const one = linksOf(m, "noteOne01").map((l) => [l.label, l.target, l.form, l.quote]);
  assert.deepEqual(one, [
    ["contradicts", "hl1aaaaaa", "tail", null],
    ["supports", "hl2aaaaaa", "tail", null],
    ["supports", "hl3aaaaaa", "tail", null],
    ["see also", "hl4aaaaaa", "child", null],
    ["questions", "blk5aaaaa", "tail", "the exact highlighted words"],
  ]);
  const meta = linksOf(m, "noteTwo01");
  assert.equal(meta.length, 1);
  assert.equal(meta[0].meta, true);
  assert.equal(meta[0].label, "about");
  // Page refs and tags beside the block ref are ignored; the block ref is the one link.
  assert.deepEqual(linksOf(m, "noteFiv01").map((l) => l.target), ["hl2aaaaaa"]);
  // The child note carries one implicit link; a child attribute and a child highlight are not notes.
  const child = linksOf(m, "childN01a");
  assert.equal(child.length, 1);
  assert.equal(child[0].implicit, true);
  assert.equal(child[0].form, "parent");
  assert.ok(!m.notes.some((n) => n.uid === "hlAttr01a" || n.uid === "hlNest01a"));
  // A text tail and a mention in passing are no links.
  assert.ok(!m.notes.some((n) => n.uid === "noteFou01" || n.uid === "mention01"));
  // The questions link targets a block outside the anchors: elsewhere, not missing.
  const q = linksOf(m, "noteOne01").find((l) => l.label === "questions");
  assert.equal(q.elsewhere, true);
  assert.equal(q.missing, undefined);
});

test("a user pass-through name counts only when the session lists it", () => {
  const g = essay();
  const without = readMargin({ anchors: ANCHORS, pull: g.marginPull, passThrough: new Set(["roam/meta"]) });
  assert.ok(!without.notes.some((n) => n.uid === "noteThr01"), "my-meta:: is a bare attribute: its child describes it");
  assert.ok(!without.notes.some((n) => n.uid === "n3meta001"), "an attribute block is never a note");
  const withIt = readMargin({ anchors: ANCHORS, pull: g.marginPull, passThrough: new Set(["roam/meta", "my-meta"]) });
  const links = linksOf(withIt, "noteThr01");
  assert.deepEqual(links.map((l) => [l.label, l.target, l.meta]), [["about", "hl3aaaaaa", true]]);
  assert.ok(noteIds(withIt, "hl3aaaaaa").includes("noteThr01"));
});

test("a child note that also links to its own highlight counts once, with no implicit link", () => {
  const g = essay();
  const m = readMargin({ anchors: ANCHORS, pull: g.marginPull, passThrough: [] });
  const notes = m.notes.filter((n) => n.uid === "childN03a");
  assert.equal(notes.length, 1);
  assert.deepEqual(notes[0].links.map((l) => [l.label, l.implicit]), [["about", false]]);
  assert.equal(noteIds(m, "hl3aaaaaa").filter((id) => id === "childN03a").length, 1);
});

test("links to deleted blocks are reported missing; a deleted anchor is marked", () => {
  const g = essay();
  const m = readMargin({ anchors: [...ANCHORS, { uid: "ghostBlk1" }], pull: g.marginPull, passThrough: [] });
  assert.deepEqual(m.missing.map((e) => [e.note, e.link.target]), [["noteSev01", "goneBlk01"]]);
  assert.equal(m.missing[0].link.missing, true);
  assert.equal(linksOf(m, "noteSev01").find((l) => l.target === "hl4aaaaaa").missing, undefined);
  assert.equal(m.anchors.get("ghostBlk1").missing, true);
  assert.equal(m.anchors.get("hl1aaaaaa").missing, undefined);
  // One existence read for the targets outside the anchors (blk5 and the deleted one), not one per target.
  assert.equal(g.pulls.filter((p) => p.pattern === EXIST_PULL).length, 1);
});

test("a quoted link lands on its span anchor", () => {
  const g = essay();
  const span = { uid: "blk5aaaaa", quote: "the exact highlighted words" };
  const m = readMargin({ anchors: [...ANCHORS, span], pull: g.marginPull, passThrough: [] });
  const id = anchorId(span.uid, span.quote);
  assert.deepEqual(noteIds(m, id), ["noteOne01"]);
  assert.equal(m.anchors.get(id).preview, "the exact highlighted words");
  assert.equal(anchorUidOf(id), "blk5aaaaa");
});

test("previews: the highlight's stored words, else the block text without highlight markup, 60 characters at most", () => {
  const g = essay();
  const m = readMargin({ anchors: ANCHORS, pull: g.marginPull, passThrough: [] });
  assert.equal(m.anchors.get("hl1aaaaaa").preview, "The leaves are rolled by hand before they dry");
  assert.equal(previewOf({ ":block/string": "> ^^\"A web quote on brewing\"^^" }), "A web quote on brewing");
  assert.equal(previewOf({ ":block/string": "^^Leaves^^ #h/blue" }), "Leaves");
  assert.equal(previewOf({ ":block/string": "x".repeat(90) }).length, 60);
});

test("sources: the anchors' parent, for the watch", () => {
  const g = essay();
  const m = readMargin({ anchors: ANCHORS, pull: g.marginPull, passThrough: [] });
  assert.deepEqual(m.sources, [{ uid: "srcPage01", title: "Essay on tea", count: 4 }]);
});

test("read cost: one anchor pull, one note pull, one existence pull, all with pull_many", () => {
  const g = essay();
  readMargin({ anchors: ANCHORS, pull: g.marginPull, passThrough: [] });
  assert.deepEqual(g.pulls.map((p) => p.pattern), [ANCHOR_PULL, NOTE_PULL, EXIST_PULL]);
  assert.equal(g.pulls[0].n, 4);
});

test("a failed anchor read is unknown, not empty of notes", () => {
  const g = essay();
  g.failNext = 1;
  const m = readMargin({ anchors: ANCHORS, pull: g.marginPull, passThrough: [] });
  assert.equal(m.failed, true);
  assert.equal(m.notes.length, 0);
  assert.equal(m.missing.length, 0);
  assert.ok(m.byAnchor.has("hl1aaaaaa"));
});

test("MFB-2: an anchor that comes back unknown makes the read failed and partial, not a smaller truth", () => {
  const g = essay();
  const whole = readMargin({ anchors: ANCHORS, pull: g.marginPull, passThrough: [] });
  assert.equal(whole.failed, false);
  assert.equal(whole.partial, undefined);
  const pull = (pattern, ids) => {
    const res = g.marginPull(pattern, ids);
    if (pattern === ANCHOR_PULL && Array.isArray(res)) res[1] = undefined;
    return res;
  };
  const m = readMargin({ anchors: ANCHORS, pull, passThrough: [] });
  assert.equal(m.failed, true);
  assert.equal(m.partial, true);
  assert.equal(m.anchors.get("hl2aaaaaa").missing, undefined, "unknown is not deleted");
});

test("MFB-2: a lost note pull makes the read failed and partial", () => {
  const g = essay();
  const pull = (pattern, ids) => (pattern === NOTE_PULL ? null : g.marginPull(pattern, ids));
  const m = readMargin({ anchors: ANCHORS, pull, passThrough: [] });
  assert.equal(m.failed, true);
  assert.equal(m.partial, true);
  const one = (pattern, ids) => {
    const res = g.marginPull(pattern, ids);
    if (pattern === NOTE_PULL && Array.isArray(res)) res[0] = undefined;
    return res;
  };
  const n = readMargin({ anchors: ANCHORS, pull: one, passThrough: [] });
  assert.equal(n.failed, true);
  assert.equal(n.partial, true);
});

test("pull patterns are pinned: limit form on every children and _refs, nothing bare", () => {
  for (const p of [ANCHOR_PULL, NOTE_PULL, EXIST_PULL, SOURCE_PULL]) {
    assert.doesNotMatch(p, /\{:block\/(children|_refs|_parents)\b/);
    assert.doesNotMatch(p, /\.\.\./, "no unbounded recursion");
  }
  assert.match(ANCHOR_PULL, /\(limit :block\/_refs nil\)/);
  assert.match(ANCHOR_PULL, /\(limit :block\/children nil\)/);
  assert.match(NOTE_PULL, /\(limit :block\/children nil\)/);
  // Six child levels under a note (four pass-through levels, the attribute, its value), six parents above a reference.
  assert.equal(NOTE_PULL.split("(limit :block/children nil)").length - 1, 6);
  assert.equal(ANCHOR_PULL.split(":block/_children").length - 1, 7);
});

test("noteOfRef: a refs-only value child under a text-tail attribute is no link", () => {
  const ref = { ":block/uid": "v", ":block/string": "((hl1aaaaaa))", ":block/_children": [{ ":block/uid": "a", ":block/string": "about:: some words", ":block/_children": [{ ":block/uid": "n", ":block/string": "a note" }] }] };
  assert.equal(noteOfRef(ref, () => false), null);
  const bare = { ...ref, ":block/_children": [{ ...ref[":block/_children"][0], ":block/string": "about::" }] };
  assert.equal(noteOfRef(bare, () => false)[":block/uid"], "n");
  const onPage = { ":block/uid": "a", ":block/string": "about:: ((x))", ":block/_children": [{ ":block/uid": "p", ":node/title": "A page" }] };
  assert.equal(noteOfRef(onPage, () => false), null);
});
