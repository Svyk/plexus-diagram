// Margin notes round, unit BE-4 item 3: an arrow from a block card to highlighted words writes the contract's span link
// (its own attribute block with one quote:: child) in the same undo step; relabel moves it, Remove link from graph takes
// that link only, moving the end keeps graph and board in step, and reversing such an arrow is refused.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

afterEach(() => resetSessions());

const TEA = "Green tea wants ^^water below boiling^^ and a ^^short steep^^ of two minutes.";

function open() {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedPage({ title: "Notes on tea", uid: "teanotes1", children: [
    { uid: "note00001", string: "Is that really the temperature?" },
    { uid: "teablock1", string: TEA },
  ] });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [
    { uid: "notecard1", string: "((note00001))", props: { plexus: { x: 0, y: 0, w: 200, h: 100 } } },
    { uid: "teacard01", string: "((teablock1))", props: { plexus: { x: 400, y: 0, w: 300, h: 200 } } },
    { uid: "selfnote1", string: "A note on the board about ^^a bridge^^", props: { plexus: { x: 0, y: 300, w: 200, h: 100 } } },
  ] });
  fake.setQ(() => []);
  const session = acquireSession("b1", { host, raf: (fn) => fn(), linkDelay: 0 });
  return { fake, host, session };
}

// The note's attribute children as [string, [child strings]].
const tree = (fake) => fake.children("note00001").map((u) => [fake.block(u).string, fake.children(u).map((k) => fake.block(k).string)]);

test("addEdge to words writes the span link shape; one undo takes arrow and link", async () => {
  const { fake, session } = open();
  const edge = await session.addEdge({ from: "notecard1", to: "teacard01", toBlock: "teablock1", toQuote: "water below boiling", graphLink: true });
  assert.ok(edge);
  assert.deepEqual(tree(fake), [["about:: ((teablock1))", ["quote:: water below boiling"]]]);
  const e = session.board.edges.get(edge);
  assert.equal(e.toQuote, "water below boiling");
  assert.equal(e.graphFrom, "note00001");
  assert.equal(e.graphTo, "teablock1");
  await session.undo();
  assert.deepEqual(tree(fake), [], "the span link went with the same undo step");
  assert.equal(fake.has(edge), false);
});

test("a second span of the same block is its own attribute block; the same words twice write once", async () => {
  const { fake, session } = open();
  await session.addEdge({ from: "notecard1", to: "teacard01", toBlock: "teablock1", toQuote: "water below boiling", graphLink: true });
  await session.addEdge({ from: "notecard1", to: "teacard01", toBlock: "teablock1", toQuote: "short steep", graphLink: true });
  assert.deepEqual(tree(fake), [
    ["about:: ((teablock1))", ["quote:: water below boiling"]],
    ["about:: ((teablock1))", ["quote:: short steep"]],
  ]);
  assert.equal(session.board.edges.size, 2);
});

test("relabel moves only that span link; Remove link from graph takes that one only", async () => {
  const { fake, session } = open();
  const a = await session.addEdge({ from: "notecard1", to: "teacard01", toBlock: "teablock1", toQuote: "water below boiling", graphLink: true });
  await session.addEdge({ from: "notecard1", to: "teacard01", toBlock: "teablock1", toQuote: "short steep", graphLink: true });
  await session.updateEdge(a, { label: "questions" });
  assert.deepEqual(tree(fake), [
    ["about:: ((teablock1))", ["quote:: short steep"]],
    ["questions:: ((teablock1))", ["quote:: water below boiling"]],
  ]);
  const res = await session.removeGraphLink({ from: "notecard1", to: "teacard01", toBlock: "teablock1", toQuote: "short steep", kind: "attr", labels: ["about"] });
  assert.deepEqual(res, { ok: true, removed: 1 });
  assert.deepEqual(tree(fake), [["questions:: ((teablock1))", ["quote:: water below boiling"]]]);
});

test("moving the end to other words moves the link; off the words removes it; all one step each", async () => {
  const { fake, session } = open();
  const edge = await session.addEdge({ from: "notecard1", to: "teacard01", toBlock: "teablock1", toQuote: "water below boiling", label: "questions", graphLink: true });
  await session.updateEdge(edge, { toBlock: "teablock1", toQuote: "short steep" });
  assert.deepEqual(tree(fake), [["questions:: ((teablock1))", ["quote:: short steep"]]]);
  assert.equal(session.board.edges.get(edge).toQuote, "short steep");
  await session.updateEdge(edge, { toBlock: undefined });
  const e = session.board.edges.get(edge);
  assert.equal(e.toQuote, undefined, "no words without a block");
  assert.equal(e.graphFrom, undefined);
  assert.deepEqual(tree(fake), [], "the arrow now ends on the card; the graph holds no span link");
  await session.undo();
  assert.deepEqual(tree(fake), [["questions:: ((teablock1))", ["quote:: short steep"]]]);
  assert.equal(session.board.edges.get(edge).toQuote, "short steep");
});

test("reversing an arrow that ends on words is refused with a toast; its graph link stays", async () => {
  const { fake, session } = open();
  const toasts = [];
  session.on("toast", (t) => toasts.push(t.message));
  const edge = await session.addEdge({ from: "notecard1", to: "teacard01", toBlock: "teablock1", toQuote: "short steep", graphLink: true });
  await session.flipEdge(edge);
  const e = session.board.edges.get(edge);
  assert.equal(e.from, "notecard1");
  assert.equal(e.toQuote, "short steep");
  assert.equal(toasts.length, 1);
  assert.deepEqual(tree(fake), [["about:: ((teablock1))", ["quote:: short steep"]]]);
});

test("pinning a derived span link lands on the words and takes over the graph link", async () => {
  const { fake, session } = open();
  await session.addEdge({ from: "notecard1", to: "teacard01", toBlock: "teablock1", toQuote: "short steep", label: "questions", graphLink: true });
  const first = [...session.board.edges.keys()][0];
  await session.deleteEdges([first]);
  assert.deepEqual(tree(fake), [["questions:: ((teablock1))", ["quote:: short steep"]]], "deleting the arrow keeps the link");
  // (no key: the fake has no derived rows, so pinLink takes the link as given)
  const link = { from: "notecard1", to: "teacard01", toBlock: "teablock1", toQuote: "short steep", kind: "attr", labels: ["questions"] };
  const pinned = await session.pinLink(link);
  const e = session.board.edges.get(pinned);
  assert.equal(e.toQuote, "short steep");
  assert.equal(e.graphTo, "teablock1");
  assert.deepEqual(tree(fake), [["questions:: ((teablock1))", ["quote:: short steep"]]], "nothing written twice");
});
