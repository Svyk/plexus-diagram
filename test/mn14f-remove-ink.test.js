// MN14-F: Remove ink removes only the ink. The ink child of a note lifted from a text sheet is deleted only when a read
// made at the moment of the action shows it is still just the lift's marker with nothing under it; in every other case
// only its `plexus-ink` prop goes.
import test from "node:test";
import assert from "node:assert/strict";
import { createMarginGraph, fakeQueue } from "./fixtures/margin-graph.js";
import { INK_CHILD_PULL, bareInkChild, createMargin } from "../src/margin/index.js";
import { inkMarkerString, isInkMarker } from "../src/model/pdf-annot-read.js";
import { textInkString } from "../src/model/lift-apply.js";
import { planPdfPenNote } from "../src/model/pdf-annotate.js";

const SHEET_INK = { v: 1, color: "#202020", sheet: { w: 600, h: 800 }, paths: ["M120 400L160 380", "M130 420L170 410"] };
const PEN_INK = { v: 1, color: "blue", page: 3, paths: ["M100 100L200 150"] };
const ANCHORS = [{ uid: "anchor001" }];

function teaGraph(inkRow) {
  const g = createMarginGraph();
  const page = g.page("Essay on tea");
  g.tree(page, [
    { s: "the leaves are rolled", uid: "anchor001", kids: [
      { s: "bitter after five minutes", uid: "tnote0001", kids: [inkRow] },
    ] },
    { s: "see ((inkchild1)) for the shape of the pot", uid: "elsewhere" },
  ]);
  const props = (uid) => g.pull("[:block/props]", [":block/uid", uid])?.[":block/props"];
  g.props = props;
  g.host.dropProp = async (uid, key) => {
    if (g.failWrite) throw new Error("write refused");
    const p = { ...(props(uid) || {}) };
    if (!(key in p)) return false;
    delete p[key];
    g.setProps(uid, p);
    g.writes.push(["props", uid, key]);
    return true;
  };
  return g;
}

async function readAndRemove(g) {
  const margin = createMargin({ host: g.host, queue: fakeQueue(), storage: null, win: {}, doc: null, frame: (fn) => fn() });
  await margin.read(ANCHORS);
  assert.ok(margin.inkOf("tnote0001"), "the note has ink before Remove");
  const before = g.writes.length;
  const res = await margin.removeInk({ note: "tnote0001" });
  return { margin, res, before };
}

// One "Remove ink" group holds every write the action made.
function oneGroup(g, before, writes) {
  const grps = g.groups.filter((x) => x.label === "Remove ink");
  assert.equal(grps.length, 1, "one undo step");
  assert.deepEqual(g.writes.slice(before), writes, "no write outside the group");
  assert.deepEqual(g.writes.slice(grps[0].writes, grps[0].end), writes);
}

test("reviewer's proof: a transcription under the ink child survives; the ink prop goes, the child block stays", async () => {
  const g = teaGraph({ s: inkMarkerString(2), uid: "inkchild1", props: { "plexus-ink": SHEET_INK }, kids: [
    { s: "my reading of the ink: too long in the pot", uid: "transcr01" },
  ] });
  const { margin, res, before } = await readAndRemove(g);
  assert.deepEqual(res, { ok: true });
  assert.equal(g.string("transcr01"), "my reading of the ink: too long in the pot");
  assert.equal(g.string("inkchild1"), inkMarkerString(2));
  assert.equal("plexus-ink" in (g.props("inkchild1") || {}), false);
  oneGroup(g, before, [["props", "inkchild1", "plexus-ink"]]);
  assert.equal(margin.inkOf("tnote0001"), null);
});

test("an ink child whose text the user changed keeps its text; only the ink prop goes", async () => {
  const g = teaGraph({ s: "the pot was too small for the leaves", uid: "inkchild1", props: { "plexus-ink": SHEET_INK } });
  const { res, before } = await readAndRemove(g);
  assert.deepEqual(res, { ok: true });
  assert.equal(g.string("inkchild1"), "the pot was too small for the leaves");
  oneGroup(g, before, [["props", "inkchild1", "plexus-ink"]]);
});

test("an untouched ink child with nothing under it is deleted as before, in one group", async () => {
  const g = teaGraph({ s: inkMarkerString(2), uid: "inkchild1", props: { "plexus-ink": SHEET_INK } });
  g.remove("elsewhere");
  const { res, before } = await readAndRemove(g);
  assert.deepEqual(res, { ok: true });
  assert.equal(g.string("inkchild1"), null);
  assert.equal(g.string("tnote0001"), "bitter after five minutes");
  oneGroup(g, before, [["delete", "inkchild1"]]);
});

test("a one-stroke marker counts too: '1 stroke' is the marker, a hand-made '1 strokes' is not", async () => {
  const one = { ...SHEET_INK, paths: ["M120 400L160 380"] };
  const g = teaGraph({ s: inkMarkerString(1), uid: "inkchild1", props: { "plexus-ink": one } });
  g.remove("elsewhere");
  const { before } = await readAndRemove(g);
  oneGroup(g, before, [["delete", "inkchild1"]]);
  const h = teaGraph({ s: "✎ Ink · 1 strokes", uid: "inkchild1", props: { "plexus-ink": one } });
  h.remove("elsewhere");
  const r2 = await readAndRemove(h);
  oneGroup(h, r2.before, [["props", "inkchild1", "plexus-ink"]]);
  assert.equal(h.string("inkchild1"), "✎ Ink · 1 strokes");
});

test("an ink child that carries other props keeps them and its block", async () => {
  const g = teaGraph({ s: inkMarkerString(2), uid: "inkchild1", props: { "plexus-ink": SHEET_INK, plexus: { x: 4, y: 5 }, other: { nested: { a: 1 } } } });
  g.remove("elsewhere");
  const { res, before } = await readAndRemove(g);
  assert.deepEqual(res, { ok: true });
  assert.equal(g.string("inkchild1"), inkMarkerString(2));
  assert.deepEqual(g.props("inkchild1"), { plexus: { x: 4, y: 5 }, other: { nested: { a: 1 } } });
  oneGroup(g, before, [["props", "inkchild1", "plexus-ink"]]);
});

test("an ink child another block refers to keeps its block", async () => {
  const g = teaGraph({ s: inkMarkerString(2), uid: "inkchild1", props: { "plexus-ink": SHEET_INK } });
  const { res, before } = await readAndRemove(g);
  assert.deepEqual(res, { ok: true });
  assert.equal(g.string("inkchild1"), inkMarkerString(2));
  oneGroup(g, before, [["props", "inkchild1", "plexus-ink"]]);
});

test("a read that fails at the moment of the action takes the prop path, never the delete", async () => {
  const g = teaGraph({ s: inkMarkerString(2), uid: "inkchild1", props: { "plexus-ink": SHEET_INK } });
  g.remove("elsewhere");
  const pull = g.marginPull;
  let checks = 0;
  g.marginPull = (pattern, ids) => {
    if (pattern !== INK_CHILD_PULL) return pull(pattern, ids);
    checks += 1;
    return null;
  };
  const { res, before } = await readAndRemove(g);
  assert.deepEqual(res, { ok: true });
  assert.equal(g.string("inkchild1"), inkMarkerString(2));
  oneGroup(g, before, [["props", "inkchild1", "plexus-ink"]]);
  assert.equal(checks, 1, "the check read ran");
});

test("item 4: a PDF pen note the user nested under a typed note keeps its block; only its ink prop goes", async () => {
  const g = teaGraph({ s: inkMarkerString(1), uid: "inkchild1", props: { "plexus-ink": PEN_INK } });
  g.remove("elsewhere");
  const { margin, res, before } = await readAndRemove(g);
  assert.equal(margin.inkOf("tnote0001") === null, true, "inkOf cleared after Remove");
  assert.deepEqual(res, { ok: true });
  assert.equal(g.string("inkchild1"), inkMarkerString(1));
  assert.equal(g.string("tnote0001"), "bitter after five minutes");
  assert.deepEqual(g.props("inkchild1"), {});
  oneGroup(g, before, [["props", "inkchild1", "plexus-ink"]]);
});

test("the self form is unchanged: the note's own ink prop goes, in one group", async () => {
  const g = createMarginGraph();
  const page = g.page("Essay on tea");
  const hl = { ":pdf-highlight": { ":position": { ":boundingRect": { ":width": 600, ":height": 800 } } } };
  g.tree(page, [{ s: "the leaves are rolled #h/blue", uid: "anchor001", props: hl, kids: [
    { s: inkMarkerString(1), uid: "penote001", props: { "plexus-ink": PEN_INK } },
  ] }]);
  g.host.dropProp = async (uid, key) => {
    const p = { ...(g.pull("[:block/props]", [":block/uid", uid])?.[":block/props"] || {}) };
    delete p[key];
    g.setProps(uid, p);
    g.writes.push(["props", uid, key]);
    return true;
  };
  const margin = createMargin({ host: g.host, queue: fakeQueue(), storage: null, win: {}, doc: null, frame: (fn) => fn() });
  await margin.read(ANCHORS);
  assert.equal(margin.inkOf("penote001")?.form, "self");
  const before = g.writes.length;
  assert.deepEqual(await margin.removeInk({ note: "penote001" }), { ok: true });
  assert.equal(g.string("penote001"), inkMarkerString(1));
  const grps = g.groups.filter((x) => x.label === "Remove ink");
  assert.equal(grps.length, 1);
  assert.deepEqual(g.writes.slice(before), [["props", "penote001", "plexus-ink"]]);
  assert.equal(g.pulls.some((p) => p.pattern === INK_CHILD_PULL), false, "the self form needs no check read");
});

test("a refused write leaves everything as it was and returns offline, on both paths", async () => {
  for (const row of [
    { s: inkMarkerString(2), uid: "inkchild1", props: { "plexus-ink": SHEET_INK } },
    { s: inkMarkerString(2), uid: "inkchild1", props: { "plexus-ink": SHEET_INK }, kids: [{ s: "a note on bridges", uid: "transcr01" }] },
  ]) {
    const g = teaGraph(row);
    g.remove("elsewhere");
    const margin = createMargin({ host: g.host, queue: fakeQueue(), storage: null, win: {}, doc: null, frame: (fn) => fn() });
    await margin.read(ANCHORS);
    const props = JSON.stringify(g.props("inkchild1"));
    const before = g.writes.length;
    g.failWrite = true;
    assert.deepEqual(await margin.removeInk({ note: "tnote0001" }), { ok: false, reason: "offline" });
    assert.equal(g.writes.length, before);
    assert.equal(g.string("inkchild1"), inkMarkerString(2));
    assert.equal(JSON.stringify(g.props("inkchild1")), props);
    if (row.kids) assert.equal(g.string("transcr01"), "a note on bridges");
    assert.ok(margin.inkOf("tnote0001"), "the ink is still shown");
  }
});

test("a host with no dropProp refuses a child it may not delete and writes nothing", async () => {
  const g = teaGraph({ s: inkMarkerString(2), uid: "inkchild1", props: { "plexus-ink": SHEET_INK }, kids: [{ s: "a note on bridges", uid: "transcr01" }] });
  delete g.host.dropProp;
  const { res, before } = await readAndRemove(g);
  assert.deepEqual(res, { ok: false, reason: "offline" });
  assert.equal(g.writes.length, before);
  assert.equal(g.string("transcr01"), "a note on bridges");
});

test("one marker rule: the writers and the check agree", () => {
  assert.equal(inkMarkerString(1), "✎ Ink · 1 stroke");
  assert.equal(inkMarkerString(3), "✎ Ink · 3 strokes");
  assert.equal(textInkString, inkMarkerString);
  for (const n of [1, 2, 17]) assert.equal(isInkMarker(inkMarkerString(n)), true);
  for (const s of ["✎ Ink · 2 stroke", "✎ Ink · 1 strokes", "✎ Ink · 01 stroke", "✎ Ink · 2 strokes and tea", " ✎ Ink · 2 strokes", "", null]) {
    assert.equal(isInkMarker(s), false, String(s));
  }
  let n = 0;
  const plan = planPdfPenNote({
    strokes: [[[0.1, 0.1], [0.2, 0.2]], [[0.3, 0.3], [0.4, 0.35]]],
    page: { pageNumber: 1, width: 600, height: 800 },
    tree: [], pageUid: "teapage01", authorTitle: "A reader", dateTitle: "December 15th, 2026", generateUid: () => `uid${String(++n).padStart(6, "0")}`,
  });
  assert.equal(plan.ok, true, plan.reason);
  assert.equal(plan.ops.find((o) => o.uid === plan.childUid).string, inkMarkerString(2));
  assert.equal(bareInkChild(null), false);
  assert.equal(bareInkChild({ ":block/uid": "x", ":block/string": inkMarkerString(2), ":block/props": { ":plexus-ink": { ":sheet": { ":w": 1, ":h": 1 } } } }), true);
  assert.equal(bareInkChild({ ":block/uid": "x", ":block/string": inkMarkerString(2), ":block/props": { ":plexus-ink": { ":sheet": { ":w": 1, ":h": 1 } } }, ":block/children": [{ ":block/uid": "y" }] }), false);
});
