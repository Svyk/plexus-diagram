// Margin notes round, unit BE-4: an arrow end on ^^highlighted words^^ inside a card. The pure model (which rendered
// span is which string span, keys, measure) and the derived span links (quote read with the refs, one arrow per span).
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createHost } from "../src/host/roam.js";
import { coveredBy, reduceLinks } from "../src/model/links.js";
import { matchRendered, quoteKey, spanAtPoint, spanIndexOf, spanKeyOf, spanMeasure, spanQuote, spanWantsGraphLink } from "../src/model/span-ends.js";
import { resetSessions } from "../src/session.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

afterEach(() => resetSessions());

const TEA = "Green tea wants ^^water below boiling^^ and a ^^short   steep^^ of two minutes.";

test("matchRendered ties rendered spans to the string's spans by order and words; a count mismatch offers none", () => {
  assert.deepEqual(matchRendered(TEA, ["water below boiling", "short steep"]), ["water below boiling", "short steep"]);
  assert.equal(matchRendered(TEA, ["water below boiling"]), null, "one rendered span for two in the string");
  assert.equal(matchRendered(TEA, []), null);
  assert.equal(matchRendered("no spans here", []), null);
  assert.deepEqual(matchRendered(TEA, ["water below boiling", "something else"]), ["water below boiling", ""], "words that differ: no end on that span");
  // a span whose inside holds a block ref is never an end (BFB-1): its quote would write a second reference
  assert.deepEqual(matchRendered("see ^^((abcdefghi)) here^^", ["the referenced words here"]), [""]);
  // markup inside the span: Roam shows the page title, the core's visible text agrees
  assert.deepEqual(matchRendered("a ^^[[Oolong]] leaves^^ b", ["Oolong leaves"]), ["Oolong leaves"]);
});

test("spanIndexOf finds the span a quote names with the core's matchSpan; spanQuote is one line, at most 500", () => {
  const shown = ["water below boiling", "short steep"];
  assert.equal(spanIndexOf(TEA, shown, "short steep"), 1);
  assert.equal(spanIndexOf(TEA, shown, " short\n steep "), 1, "whitespace runs are one space");
  assert.equal(spanIndexOf(TEA, shown, "long steep"), -1);
  assert.equal(spanIndexOf(TEA, ["water below boiling"], "short steep"), -1, "rendered and string disagree: none");
  assert.equal(spanQuote("  short\n  steep "), "short steep");
  assert.equal(spanQuote("x".repeat(501)), "");
  assert.equal(quoteKey("“short”  steep"), "\"short\" steep");
});

test("spanAtPoint takes the span under the point (the smaller of two), any line of it", () => {
  const r = (left, top, width, height) => ({ left, top, width, height });
  const boxes = [[r(10, 10, 100, 20), r(10, 30, 60, 20)], [r(200, 10, 50, 20)], []];
  assert.equal(spanAtPoint(boxes, 20, 40), 0, "the second line of a wrapped span");
  assert.equal(spanAtPoint(boxes, 210, 15), 1);
  assert.equal(spanAtPoint(boxes, 150, 40), -1);
  assert.equal(spanAtPoint([[r(0, 0, 100, 100)], [r(10, 10, 10, 10)]], 15, 15), 1);
});

test("spanMeasure: a region on the card body, clipped to it; scrolled out of the body gives null", () => {
  const card = { left: 100, top: 100, width: 300, height: 200 };
  const body = { left: 100, top: 130, width: 300, height: 150 };
  const m = spanMeasure({ card, body, rects: [{ left: 130, top: 160, width: 60, height: 15 }], zoom: 1 });
  assert.equal(m.region, true);
  assert.equal(m.span, true);
  assert.equal(m.mark, undefined);
  assert.deepEqual(m.image, { x: 0, y: 30, w: 300, h: 150 });
  assert.deepEqual(m.frac, { rx: 0.1, ry: 0.2, rw: 0.2, rh: 0.1 });
  assert.equal(spanMeasure({ card, body, rects: [{ left: 130, top: 400, width: 60, height: 15 }] }), null);
  const z2 = spanMeasure({ card, body, rects: [{ left: 130, top: 160, width: 60, height: 15 }], zoom: 2 });
  assert.deepEqual(z2.image, { x: 0, y: 15, w: 150, h: 75 }, "world units at zoom 2");
});

test("span keys keep two spans of one block apart; only a block-target card takes the graph link", () => {
  assert.notEqual(spanKeyOf("n", "c", "blk", "water below boiling"), spanKeyOf("n", "c", "blk", "short steep"));
  assert.equal(spanKeyOf("n", "c", "blk", "short  steep"), spanKeyOf("n", "c", "blk", "short steep"));
  assert.equal(spanWantsGraphLink({ toBlock: "blk", toQuote: "w" }, { type: "card", target: { kind: "block", uid: "blk" } }), true);
  assert.equal(spanWantsGraphLink({ toBlock: "blk", toQuote: "w" }, { type: "card", target: { kind: "self", uid: "c" } }), false);
  assert.equal(spanWantsGraphLink({ toBlock: "blk" }, { type: "card", target: { kind: "block", uid: "blk" } }), false);
});

test("reduceLinks: span rows into a block card are one arrow per span; a plain row and a mention stay plain", () => {
  const eidToItems = new Map([[1, ["note"]], [2, ["teacard"]]]);
  const eidToBlock = new Map([[2, "teablock1"]]);
  const links = reduceLinks([
    [1, 2, "s1", "questions:: ((teablock1))", null, "questions", "water below boiling"],
    [1, 2, "s2", "supports:: ((teablock1))", null, "supports", "short steep"],
    [1, 2, "s3", "about:: ((teablock1))", null, "about"],
    [1, 2, "s4", "see ((teablock1))", null, null, "short steep"],
  ], { eidToItems, eidToBlock });
  const byKey = new Map(links.map((l) => [l.key, l]));
  const k1 = spanKeyOf("note", "teacard", "teablock1", "water below boiling");
  const k2 = spanKeyOf("note", "teacard", "teablock1", "short steep");
  assert.deepEqual([...byKey.keys()].sort(), [k1, k2, "note->teacard"].sort());
  assert.equal(byKey.get(k1).toBlock, "teablock1");
  assert.equal(byKey.get(k1).toQuote, "water below boiling");
  assert.deepEqual(byKey.get(k1).labels, ["questions"]);
  assert.equal(byKey.get(k2).kind, "attr");
  assert.deepEqual(byKey.get("note->teacard").labels, ["about", "mentions"]);
  assert.equal(byKey.get("note->teacard").toQuote, undefined);
  // with no block map (an older caller) a quote row is a plain link
  assert.deepEqual(reduceLinks([[1, 2, "s1", "q:: ((teablock1))", null, "q", "w"]], { eidToItems }).map((l) => l.key), ["note->teacard"]);
});

test("coveredBy: an edge on the same words hides the span link; an edge on other words or the card does not", () => {
  const k1 = spanKeyOf("note", "teacard", "teablock1", "water below boiling");
  const links = [{ key: k1, from: "note", to: "teacard", toBlock: "teablock1", toQuote: "water below boiling" }];
  const on = coveredBy(links, { edges: new Map([["e1", { from: "note", to: "teacard", toBlock: "teablock1", toQuote: "water  below boiling" }]]) });
  assert.deepEqual(on.visible, []);
  assert.deepEqual([...on.coveredEdges], ["e1"]);
  const other = coveredBy(links, { edges: new Map([["e2", { from: "note", to: "teacard", toBlock: "teablock1", toQuote: "short steep" }]]) });
  assert.equal(other.visible.length, 1);
  const card = coveredBy(links, { edges: new Map([["e3", { from: "note", to: "teacard" }]]) });
  assert.equal(card.visible.length, 1);
});

function routeRefs(fake, host, sources) {
  return fake.onQuery(/:find \?b \?src :in \$ \[\?b \.\.\.\] :where \[\?src :block\/refs \?b\]/, (_q, targets) => {
    const out = [];
    for (const u of sources) {
      const s = fake.pull(u)?.[":block/string"] ?? "";
      const src = host.resolveEid({ uid: u });
      for (const m of s.matchAll(/\(\(([\w-]+)\)\)/g)) {
        const b = host.resolveEid({ uid: m[1] });
        if (b != null && targets.includes(b)) out.push([b, src]);
      }
    }
    return out;
  });
}

test("host.linkRows reads a span link's quote:: with the refs; an ordinary attribute row has none", () => {
  const fake = createFakeRoam({ pullMany: true });
  fake.seedPage({ title: "Notes on tea", uid: "teanotes1", children: [
    { uid: "note00001", string: "Is that really the temperature?", children: [
      { uid: "attrspan1", string: "questions:: ((teablock1))", children: [{ uid: "quote0001", string: "quote:: water  below boiling" }] },
      { uid: "attrplain", string: "about:: ((teablock1))" },
    ] },
    { uid: "teablock1", string: TEA },
  ] });
  fake.seedBoard({ uid: "brd1", props: { plexus: { v: 2 } }, children: [
    { uid: "notecard1", string: "((note00001))", props: { plexus: { x: 0, y: 0, w: 200, h: 100 } } },
    { uid: "teacard01", string: "((teablock1))", props: { plexus: { x: 400, y: 0, w: 300, h: 200 } } },
  ] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  routeRefs(fake, host, ["attrspan1", "attrplain"]);
  const e = (uid) => host.resolveEid({ uid });
  const eids = [e("note00001"), e("teablock1")];
  fake.pullLog = [];
  const rows = host.linkRows(e("brd1"), new Set(eids), eids);
  const span = rows.find((r) => r[2] === "attrspan1" && r[0] === e("note00001"));
  const plain = rows.find((r) => r[2] === "attrplain" && r[0] === e("note00001"));
  assert.equal(span[5], "questions");
  assert.equal(span[6], "water  below boiling");
  assert.equal(plain[5], "about");
  assert.equal(plain.length, 6);
  const quotePulls = fake.pullLog.filter((p) => /limit :block\/children nil\) \[:block\/string :block\/order\]/.test(p.pattern));
  assert.equal(quotePulls.length, 1, "one children pull for both candidate sources");
  assert.equal(quotePulls[0].many, 2);
  const links = reduceLinks(rows, { eidToItems: new Map([[e("note00001"), ["notecard1"]], [e("teablock1"), ["teacard01"]]]), eidToBlock: new Map([[e("teablock1"), "teablock1"]]) });
  assert.deepEqual(links.map((l) => l.toQuote || "").sort(), ["", "water below boiling"]);
});

test("host.linkRows: sources that cannot be span links cost no children pull", () => {
  const fake = createFakeRoam({ pullMany: true });
  fake.seedPage({ title: "Bridges", uid: "bridges01", children: [
    { uid: "note00002", string: "Suspension spans", children: [
      { uid: "attrtwo01", string: "supports:: ((deck00001)) ((deck00002))" },
      { uid: "mention01", string: "compare ((deck00001))" },
    ] },
    { uid: "deck00001", string: "a ^^stiffening truss^^" },
    { uid: "deck00002", string: "cables" },
  ] });
  fake.seedBoard({ uid: "brd2", props: { plexus: { v: 2 } }, children: [
    { uid: "notecard2", string: "((note00002))", props: { plexus: { x: 0, y: 0, w: 200, h: 100 } } },
    { uid: "deckcard1", string: "((deck00001))", props: { plexus: { x: 400, y: 0, w: 200, h: 100 } } },
  ] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  routeRefs(fake, host, ["attrtwo01", "mention01"]);
  const e = (uid) => host.resolveEid({ uid });
  const eids = [e("note00002"), e("deck00001")];
  fake.pullLog = [];
  const rows = host.linkRows(e("brd2"), new Set(eids), eids);
  assert.ok(rows.length >= 2);
  assert.ok(rows.every((r) => r.length <= 6));
  assert.equal(fake.pullLog.filter((p) => /:block\/string :block\/order\]/.test(p.pattern)).length, 0);
});
