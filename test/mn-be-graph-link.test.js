// Margin notes round, unit BE item 3 (D3): an arrow drawn from a card whose target is a block to a highlight writes the
// attribute under the source block in the same undo step; a relabel moves the value; deleting the arrow keeps it;
// "Remove link from graph" takes it off; `quote` never names a link; planRemoveValue follows the contract unlink rule.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createHost } from "../src/host/roam.js";
import { assertionsOf, checkLinkLabel, LINK_QUOTE_ATTR, planRemoveValue } from "../src/model/attr-model.js";
import { edgeQuote, normalizeEdge, serializeEdge } from "../src/model/schema.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

afterEach(() => resetSessions());

const node = (uid, string, children) => ({ ":block/uid": uid, ":block/string": string, ":block/order": 0, ...(children ? { ":block/children": children.map((c, i) => ({ ...c, ":block/order": i })) } : {}) });
const asserts = (kids) => assertionsOf(kids.map((k, i) => ({ ...k, ":block/order": i })), { parent: "src" });

test("checkLinkLabel: trimmed 1-60, no colon, no line break, not BT_attr, not quote, not pass-through (the core's rule)", () => {
  assert.equal(LINK_QUOTE_ATTR, "quote");
  assert.deepEqual(checkLinkLabel("  contradicts "), { ok: true, label: "contradicts" });
  assert.equal(checkLinkLabel("").reason, "empty");
  assert.equal(checkLinkLabel("a\nb").reason, "line-break");
  assert.equal(checkLinkLabel("x".repeat(61)).reason, "too-long");
  assert.equal(checkLinkLabel("a::b").reason, "has-colons");
  assert.equal(checkLinkLabel("BT_attrDue").reason, "reserved");
  assert.equal(checkLinkLabel("quote").reason, "reserved");
  assert.equal(checkLinkLabel("Quote").ok, true, "exact, as the core reads it");
  assert.equal(checkLinkLabel("see: also").reason, "has-colons");
  assert.equal(checkLinkLabel("[[page]]").reason, "invalid");
  assert.equal(checkLinkLabel("roam/meta").ok, false);
});

test("planRemoveValue with ref: the last value with no other children deletes the attribute block", () => {
  const a = asserts([node("at1", "contradicts:: ((hl0000001))")]);
  assert.equal(planRemoveValue({ name: "contradicts", assertions: a, ref: "((hl0000001))" })?.op, "delete");
  assert.equal(planRemoveValue({ name: "contradicts", assertions: a, ref: "((hl0000001))" }).uid, "at1");
  // a quote:: child does not keep the block
  const q = asserts([node("at2", "contradicts:: ((hl0000001))", [node("q1", "quote:: steeping time")])]);
  assert.deepEqual(planRemoveValue({ name: "contradicts", assertions: q, ref: "((hl0000001))" })?.uid, "at2");
});

test("planRemoveValue with ref: one of two values leaves the other; a block with another child keeps the block", () => {
  const two = asserts([node("at1", "supports:: ((hl0000001)) ((hl0000002))")]);
  const op = planRemoveValue({ name: "supports", assertions: two, ref: "((hl0000001))" });
  assert.equal(op.op, "string");
  assert.equal(op.string.replace(/\s+/g, " ").trim(), "supports:: ((hl0000002))");
  const kid = asserts([node("at3", "supports:: ((hl0000001))", [node("k1", "a remark about water")])]);
  const keep = planRemoveValue({ name: "supports", assertions: kid, ref: "((hl0000001))" });
  assert.equal(keep.op, "string", "the block stays for its child; only the ref leaves");
  assert.equal(keep.uid, "at3");
  assert.equal(planRemoveValue({ name: "supports", assertions: kid, ref: "((nothere01))" }), null);
});

function open() {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedPage({ title: "Essay on tea", uid: "teapage01", children: [
    { uid: "note00001", string: "Their second argument assumes what it sets out to prove" },
  ] });
  fake.seedPage({ title: "tea.pdf", uid: "pdfpage01", children: [
    { uid: "hl0000001", string: "steeping time #h/yellow" },
    { uid: "pin000001", string: "{{[[plexus-pin]]: d=pdfblock1 pg=2 f=0.05,0.1,0.4,0.1}}" },
  ] });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [
    { uid: "notecard1", string: "((note00001))", props: { plexus: { x: 0, y: 0, w: 200, h: 100 } } },
    { uid: "clipcard1", string: "((pin000001))", props: { plexus: { x: 400, y: 0, w: 360, h: 200 } } },
    { uid: "hlcard001", string: "((hl0000001))", props: { plexus: { x: 0, y: 300, w: 200, h: 100 } } },
  ] });
  fake.setQ(() => []);
  const session = acquireSession("b1", { host, raf: (fn) => fn(), linkDelay: 0 });
  return { fake, host, session };
}

const attrKids = (fake) => fake.children("note00001").map((u) => fake.block(u));

test("addEdge graphLink to a mark: writes about:: ((hl)) under the source block; one undo takes edge and value", async () => {
  const { fake, session } = open();
  const edge = await session.addEdge({ from: "notecard1", to: "clipcard1", toBlock: "hl0000001", graphLink: true });
  assert.ok(edge);
  assert.deepEqual(attrKids(fake).map((b) => b.string), ["about:: ((hl0000001))"]);
  const e = session.board.edges.get(edge);
  assert.equal(e.graphFrom, "note00001");
  assert.equal(e.graphTo, "hl0000001");
  await session.undo();
  assert.deepEqual(attrKids(fake), [], "the attribute went with the same undo step");
  assert.equal(fake.has(edge), false);
});

test("addEdge graphLink to a highlight card writes the label; no graphLink writes nothing", async () => {
  const { fake, session } = open();
  await session.addEdge({ from: "notecard1", to: "hlcard001", label: "contradicts", graphLink: true });
  assert.deepEqual(attrKids(fake).map((b) => b.string), ["contradicts:: ((hl0000001))"]);
  resetSessions();
  const plain = open();
  await plain.session.addEdge({ from: "notecard1", to: "hlcard001", label: "contradicts" });
  assert.deepEqual(attrKids(plain.fake), [], "an ordinary arrow stays manual (Write to graph)");
});

test("addEdge graphLink with label quote: the edge is made, the graph is not written", async () => {
  const { fake, session } = open();
  const toasts = [];
  session.on?.("toast", (t) => toasts.push(t));
  const edge = await session.addEdge({ from: "notecard1", to: "hlcard001", label: "quote", graphLink: true });
  assert.ok(edge);
  assert.deepEqual(attrKids(fake), []);
  assert.equal(session.board.edges.get(edge).graphFrom, undefined);
});

test("updateEdge label on a graph arrow moves the value; quote is refused and the label stays", async () => {
  const { fake, session } = open();
  const edge = await session.addEdge({ from: "notecard1", to: "clipcard1", toBlock: "hl0000001", graphLink: true });
  await session.updateEdge(edge, { label: "contradicts" });
  assert.deepEqual(attrKids(fake).map((b) => b.string), ["contradicts:: ((hl0000001))"]);
  assert.equal(session.board.edges.get(edge).label, "contradicts");
  await session.updateEdge(edge, { label: "quote" });
  assert.deepEqual(attrKids(fake).map((b) => b.string), ["contradicts:: ((hl0000001))"]);
  assert.equal(session.board.edges.get(edge).label, "contradicts");
});

test("deleting the arrow leaves the attribute; writeToGraph refuses quote", async () => {
  const { fake, session } = open();
  const edge = await session.addEdge({ from: "notecard1", to: "hlcard001", label: "supports", graphLink: true });
  await session.deleteEdges([edge]);
  assert.equal(fake.has(edge), false);
  assert.deepEqual(attrKids(fake).map((b) => b.string), ["supports:: ((hl0000001))"]);
  const other = await session.addEdge({ from: "clipcard1", to: "hlcard001", label: "quote" });
  assert.deepEqual(await session.writeToGraph(other), { ok: false, reason: "reserved-label" });
});

test("removeGraphLink takes the link's labels off the source block in one step", async () => {
  const { fake, session } = open();
  await session.addEdge({ from: "notecard1", to: "hlcard001", label: "supports", graphLink: true });
  const edge2 = await session.addEdge({ from: "notecard1", to: "clipcard1", toBlock: "hl0000001", label: "contradicts", graphLink: true });
  assert.equal(attrKids(fake).length, 2);
  const res = await session.removeGraphLink({ key: "notecard1->hlcard001", from: "notecard1", to: "hlcard001", kind: "attr", labels: ["supports", "contradicts"] });
  assert.deepEqual(res, { ok: true, removed: 2 });
  assert.deepEqual(attrKids(fake), []);
  assert.ok(session.board.edges.get(edge2), "the board arrow stays");
  assert.deepEqual(await session.removeGraphLink({ from: "notecard1", to: "hlcard001", labels: ["supports"] }), { ok: false, reason: "not-found" });
});

test("schema: graphFrom/graphTo travel together; toQuote is one line of words", () => {
  const out = serializeEdge({ from: "a", to: "b", toBlock: "hl0000001", graphFrom: "note00001", graphTo: "hl0000001", toQuote: "  steeping\n time " });
  assert.equal(out.graphFrom, "note00001");
  assert.equal(out.toQuote, "steeping time");
  const back = normalizeEdge(out);
  assert.equal(back.graphTo, "hl0000001");
  assert.equal(back.toQuote, "steeping time");
  assert.equal(serializeEdge({ from: "a", to: "b", graphFrom: "note00001" }).graphFrom, undefined, "half a pair is dropped");
  assert.equal(edgeQuote(""), "");
  assert.equal(edgeQuote("x".repeat(501)), "");
});
