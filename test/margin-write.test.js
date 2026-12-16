import test from "node:test";
import assert from "node:assert/strict";
import { createMargin, labelsKey } from "../src/margin/index.js";
import { NOTE_PULL, toTree } from "../src/margin/read.js";
import { planRelabel } from "../src/vendor/margin/core/index.js";
import { createMarginGraph, fakeQueue } from "./fixtures/margin-graph.js";

const HL = { ":pdf-highlight": { ":content": { ":text": "words" } } };

function memoryStorage() {
  const map = new Map();
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)) };
}

function setup({ gone = false, emit = null } = {}) {
  const g = createMarginGraph();
  const src = g.page("Essay on bridges", "srcPage01");
  const notes = g.page("Notes on bridges", "notesPg01");
  g.add(src, "^^An arch carries load in compression^^", { uid: "hl1aaaaaa", props: HL });
  g.add(src, "^^Cables carry it in tension^^", { uid: "hl2aaaaaa", props: HL });
  g.add(notes, "Stone cannot take tension", { uid: "noteOne01" });
  g.add("noteOne01", "supports:: ((hl1aaaaaa))", { uid: "n1sup0001" });
  g.add("noteOne01", "a sub point the user wrote", { uid: "n1sub0001" });
  const queue = fakeQueue();
  const storage = memoryStorage();
  const frames = [];
  const margin = createMargin({
    host: g.host,
    queue,
    passNames: () => new Set(["roam/meta"]),
    isGone: () => gone,
    emit,
    storage,
    win: {},
    doc: null,
    frame: (fn) => frames.push(fn),
  });
  return { g, queue, storage, frames, margin };
}
const ANCHORS = [{ uid: "hl1aaaaaa" }, { uid: "hl2aaaaaa" }];
const linksOf = (m, uid) => m.notes.find((n) => n.uid === uid)?.links || [];

test("link: the core's plan runs inside one host.group on the write queue, and the next read sees it", async () => {
  const { g, queue, margin } = setup();
  const before = await margin.read(ANCHORS);
  assert.deepEqual(linksOf(before, "noteOne01").map((l) => l.target), ["hl1aaaaaa"]);
  const res = await margin.link({ note: "noteOne01", target: "hl2aaaaaa", label: "contrasts" });
  assert.deepEqual(res, { ok: true });
  assert.equal(queue.runs, 1);
  assert.equal(g.groups.length, 1);
  assert.equal(g.groups[0].end - g.groups[0].writes, 1);
  assert.deepEqual(g.childStrings("noteOne01"), ["supports:: ((hl1aaaaaa))", "a sub point the user wrote", "contrasts:: ((hl2aaaaaa))"]);
  const after = await margin.read(ANCHORS);
  assert.deepEqual(linksOf(after, "noteOne01").map((l) => [l.label, l.target]), [["supports", "hl1aaaaaa"], ["contrasts", "hl2aaaaaa"]]);
  assert.ok(after.rev > before.rev);
});

test("a span link writes the attribute block, then its quote child, in order, as one undo step", async () => {
  const { g, margin } = setup();
  const res = await margin.link({ note: "noteOne01", target: "hl2aaaaaa", label: "questions", quote: "in tension" });
  assert.equal(res.ok, true);
  assert.equal(g.groups.length, 1);
  const w = g.writes.slice(g.groups[0].writes, g.groups[0].end);
  assert.deepEqual(w.map((x) => [x[0], x[3]]), [["create", "questions:: ((hl2aaaaaa))"], ["create", "quote:: in tension"]]);
  assert.equal(w[1][1], w[0][2], "the quote sits under the new attribute block");
});

test("a link already present writes nothing and still succeeds", async () => {
  const { g, margin } = setup();
  const res = await margin.link({ note: "noteOne01", target: "hl1aaaaaa", label: "supports" });
  assert.deepEqual(res, { ok: true });
  assert.equal(g.writes.length, 0);
  assert.equal(g.groups.length, 0);
});

test("unlink removes one reference; the attribute block goes with its last value", async () => {
  const { g, margin } = setup();
  const m = await margin.read(ANCHORS);
  const link = linksOf(m, "noteOne01")[0];
  const res = await margin.unlink({ note: "noteOne01", link });
  assert.deepEqual(res, { ok: true });
  assert.deepEqual(g.childStrings("noteOne01"), ["a sub point the user wrote"]);
  assert.ok(g.blocks.has("noteOne01"), "the note itself is never deleted");
  const implicit = await margin.unlink({ note: "noteOne01", link: { label: "", target: "hl1aaaaaa", form: "parent", implicit: true } });
  assert.deepEqual(implicit, { ok: false, reason: "not-found" });
});

test("relabel: the core's unlink plus link, one undo step, and the label is remembered", async () => {
  const { g, storage, margin } = setup();
  const m = await margin.read(ANCHORS);
  const res = await margin.relabel({ note: "noteOne01", link: linksOf(m, "noteOne01")[0], label: "  explains  " });
  assert.deepEqual(res, { ok: true });
  assert.deepEqual(g.childStrings("noteOne01"), ["a sub point the user wrote", "explains:: ((hl1aaaaaa))"]);
  assert.equal(g.groups.length, 1);
  assert.deepEqual(JSON.parse(storage.map.get(labelsKey("tea-graph"))), ["explains"]);
});

// MFB-3. The note's subtree as strings, for comparing final trees.
const shape = (g, uid) => g.childStrings(uid).map((str, i) => [str, shape(g, g.blocks.get(uid).kids[i])]);

test("MFB-3: relabel writes the new link first and removes the old one after, in one undo step", async () => {
  const { g, margin } = setup();
  const m = await margin.read(ANCHORS);
  const res = await margin.relabel({ note: "noteOne01", link: linksOf(m, "noteOne01")[0], label: "explains" });
  assert.deepEqual(res, { ok: true });
  assert.equal(g.groups.length, 1);
  assert.deepEqual(g.writes.slice(g.groups[0].writes, g.groups[0].end).map((w) => w[0]), ["create", "delete"]);
  assert.deepEqual(g.childStrings("noteOne01"), ["a sub point the user wrote", "explains:: ((hl1aaaaaa))"]);
});

test("MFB-3: the final tree is the same as the core's own order, for every relabel shape", async () => {
  const build = () => {
    const s = setup();
    const { g } = s;
    g.add("noteOne01", "contrasts:: ((hl2aaaaaa)) ((hl1aaaaaa))", { uid: "n1con0001" });
    g.add("noteOne01", "explains:: ((hl2aaaaaa))", { uid: "n1exp0001" });
    g.add("noteOne01", "questions:: ((hl2aaaaaa))", { uid: "n1que0001", order: "last" });
    g.add("n1que0001", "quote:: in tension", { uid: "n1quo0001" });
    return s;
  };
  const cases = [
    ["supports", "hl1aaaaaa", "about"],      // a lone reference: delete, then a new block
    ["contrasts", "hl1aaaaaa", "about"],     // one of two references: update, then a new block
    ["supports", "hl1aaaaaa", "explains"],   // joins a block that already holds the label: delete plus update
    ["questions", "hl2aaaaaa", "about"],     // a span link keeps its quote: delete, then two creates
  ];
  for (const [from, target, to] of cases) {
    const a = build();
    const b = build();
    const ma = await a.margin.read(ANCHORS);
    const link = linksOf(ma, "noteOne01").find((l) => l.label === from && l.target === target);
    assert.ok(link, `${from} -> ${target}`);
    assert.deepEqual(await a.margin.relabel({ note: "noteOne01", link, label: to }), { ok: true });
    assert.equal(a.g.groups.length, 1);
    // The old order, applied straight to the twin graph with the same new uids.
    const tree = toTree(b.g.pull(NOTE_PULL, [":block/uid", "noteOne01"]));
    let seq = 0;
    const made = a.g.writes.filter((w) => w[0] === "create").map((w) => w[2]);
    const plan = planRelabel(tree, link, to, { newUid: () => made[seq++], passThrough: ["roam/meta"] });
    for (const op of plan.ops) {
      if (op.op === "create") b.g.add(op.parent, op.string, { uid: op.uid, order: op.order });
      else if (op.op === "update") b.g.blocks.get(op.uid).string = op.string;
      else b.g.remove(op.uid);
    }
    assert.deepEqual(shape(a.g, "noteOne01"), shape(b.g, "noteOne01"), `${from} -> ${to}`);
  }
});

test("MFB-3: when Roam refuses the new link, the old one stays and nothing changed", async () => {
  const toasts = [];
  const { g, margin, storage } = setup({ emit: (kind, data) => toasts.push([kind, data.message]) });
  const m = await margin.read(ANCHORS);
  const before = shape(g, "noteOne01");
  const create = g.host.createBlock;
  g.host.createBlock = async () => { throw new Error("write refused"); };
  const res = await margin.relabel({ note: "noteOne01", link: linksOf(m, "noteOne01")[0], label: "explains" });
  g.host.createBlock = create;
  assert.deepEqual(res, { ok: false, reason: "offline" });
  assert.deepEqual(shape(g, "noteOne01"), before);
  assert.deepEqual(toasts, [["toast", "Couldn't change the label in Roam. The link is as it was."]]);
  assert.equal(storage.map.size, 0);
  // A span link: the attribute block goes in, its quote child is refused; the half-made block is taken back.
  g.add("noteOne01", "questions:: ((hl2aaaaaa))", { uid: "n1que0001" });
  g.add("n1que0001", "quote:: in tension", { uid: "n1quo0001" });
  const span = linksOf(await margin.read(ANCHORS), "noteOne01").find((l) => l.label === "questions");
  const kept = shape(g, "noteOne01");
  let creates = 0;
  g.host.createBlock = async (args) => { creates += 1; if (creates === 2) throw new Error("write refused"); return create(args); };
  const half = await margin.relabel({ note: "noteOne01", link: span, label: "about" });
  g.host.createBlock = create;
  assert.deepEqual(half, { ok: false, reason: "offline" });
  assert.deepEqual(shape(g, "noteOne01"), kept);
});

test("MFB-3: when Roam refuses the removal, the note keeps both labels and the message says so", async () => {
  const toasts = [];
  const { g, margin } = setup({ emit: (kind, data) => toasts.push(data.message) });
  const m = await margin.read(ANCHORS);
  const del = g.host.deleteBlock;
  g.host.deleteBlock = async () => { throw new Error("write refused"); };
  const res = await margin.relabel({ note: "noteOne01", link: linksOf(m, "noteOne01")[0], label: "explains" });
  g.host.deleteBlock = del;
  assert.deepEqual(res, { ok: false, reason: "partial" });
  assert.deepEqual(g.childStrings("noteOne01"), ["supports:: ((hl1aaaaaa))", "a sub point the user wrote", "explains:: ((hl1aaaaaa))"]);
  assert.equal(toasts.length, 1);
  assert.match(toasts[0], /both/);
  const after = await margin.read(ANCHORS);
  assert.deepEqual(linksOf(after, "noteOne01").map((l) => l.label), ["supports", "explains"], "the next read shows both");
});

test("addNote: a new child of the highlight block, one undo step; the next read shows it beside its highlight", async () => {
  const { g, margin } = setup();
  const res = await margin.addNote({ anchor: "hl2aaaaaa", text: "Steel takes it" });
  assert.equal(res.ok, true);
  assert.equal(g.blocks.get(res.uid).parent, "hl2aaaaaa");
  assert.equal(g.groups.length, 1);
  const m = await margin.read(ANCHORS);
  assert.deepEqual(m.byAnchor.get("hl2aaaaaa").map((e) => e.note), [res.uid]);
  // A span anchor id stands for its block.
  const span = await margin.addNote({ anchor: "hl1aaaaaa~1x2y3" });
  assert.equal(g.blocks.get(span.uid).parent, "hl1aaaaaa");
});

test("refusals come back as reasons, never throws", async () => {
  const { g, storage, margin } = setup();
  assert.deepEqual(await margin.link({ note: "noteOne01", target: "hl2aaaaaa", label: "a:b" }), { ok: false, reason: "has-colons" });
  assert.deepEqual(await margin.link({ note: "noteOne01", target: "hl2aaaaaa", label: "  " }), { ok: false, reason: "empty" });
  assert.deepEqual(await margin.link({ note: "noteOne01", target: "hl2aaaaaa", label: "BT_attrDue" }), { ok: false, reason: "reserved" });
  assert.deepEqual(await margin.link({ note: "noteOne01", target: "hl2aaaaaa", label: "roam/meta" }), { ok: false, reason: "pass-through" });
  assert.deepEqual(await margin.link({ note: "noteOne01", target: "noteOne01", label: "about" }), { ok: false, reason: "self" });
  assert.deepEqual(await margin.link({ note: "goneNote1", target: "hl2aaaaaa" }), { ok: false, reason: "missing" });
  assert.deepEqual(await margin.link({ note: "noteOne01", target: "goneBlk01" }), { ok: false, reason: "missing" });
  assert.deepEqual(await margin.addNote({ anchor: "goneBlk01" }), { ok: false, reason: "missing" });
  assert.deepEqual(await margin.relabel({ note: "noteOne01", link: { label: "supports", target: "hl1aaaaaa", attrUid: "n1sup0001", valueUid: "n1sup0001", form: "tail", index: 0 }, label: "x::y" }), { ok: false, reason: "has-colons" });
  g.failNext = 1;
  assert.deepEqual(await margin.link({ note: "noteOne01", target: "hl2aaaaaa" }), { ok: false, reason: "offline" });
  g.failWrite = true;
  assert.deepEqual(await margin.link({ note: "noteOne01", target: "hl2aaaaaa", label: "never" }), { ok: false, reason: "offline" });
  assert.deepEqual(await margin.addNote({ anchor: "hl2aaaaaa" }), { ok: false, reason: "offline" });
  assert.equal(storage.map.size, 0, "no label is remembered for a refused or failed write");
});

test("a session that has ended refuses every write as locked", async () => {
  const { g, margin } = setup({ gone: true });
  assert.deepEqual(await margin.link({ note: "noteOne01", target: "hl2aaaaaa" }), { ok: false, reason: "locked" });
  assert.deepEqual(await margin.addNote({ anchor: "hl2aaaaaa" }), { ok: false, reason: "locked" });
  assert.deepEqual(await margin.unlink({ note: "noteOne01", link: { label: "supports", target: "hl1aaaaaa", form: "tail" } }), { ok: false, reason: "locked" });
  assert.equal(g.writes.length, 0);
});

test("reads after the first use entity ids from the first", async () => {
  const { g, margin } = setup();
  await margin.read(ANCHORS);
  g.pulls.length = 0;
  await margin.read(ANCHORS);
  assert.ok(g.pulls[0].ids.every((id) => typeof id === "number"), "the anchor pull asks by entity id");
  // A deleted anchor read by its old id comes back as missing, and the id is forgotten.
  g.remove("hl2aaaaaa");
  const m = await margin.read(ANCHORS);
  assert.equal(m.anchors.get("hl2aaaaaa").missing, true);
  assert.equal(g.pulls.filter((p) => p.pattern === NOTE_PULL).length >= 1, true);
});
