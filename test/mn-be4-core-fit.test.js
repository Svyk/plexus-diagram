// Margin notes round, unit BE-4 item 5: the Diagram's own link planners (planGraphLink and planAddValue through
// session.addEdge, planRemoveValue({ref}) through session.removeGraphLink) and the copied shared core (planLink,
// planUnlink, planSetQuote) turn the same made-up note trees into trees that the core's readLinks reads identically.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { applyOps, planLink, planSetQuote, planUnlink, readLinks } from "../src/vendor/margin/core/index.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

afterEach(() => resetSessions());

const BRIDGE = "The ^^deck hangs from the cables^^ and the ^^towers carry the load^^.";

// A note's tree in the core's shape, from the fake graph.
function treeOf(fake, uid) {
  const b = fake.block(uid);
  return { uid, string: b.string, order: b.order ?? 0, children: fake.children(uid).map((k, i) => ({ ...treeOf(fake, k), order: i })) };
}
// What readLinks says, without uids: [label, target, quote, meta, form], sorted.
const linksOf = (tree) => readLinks(tree).map((l) => [l.label, l.target, l.quote ?? null, Boolean(l.meta), l.form]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

function seed(children) {
  const fake = createFakeRoam({ echoDelay: 0 });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedPage({ title: "Notes on bridges", uid: "bridgepg1", children: [
    { uid: "note00001", string: "Which part fails first?", children },
    { uid: "hlblock01", string: BRIDGE },
    { uid: "hlblock02", string: "cable stays" },
  ] });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [
    { uid: "notecard1", string: "((note00001))", props: { plexus: { x: 0, y: 0, w: 200, h: 100 } } },
    { uid: "hlcard001", string: "((hlblock01))", props: { plexus: { x: 400, y: 0, w: 300, h: 200 } } },
    { uid: "hlcard002", string: "((hlblock02))", props: { plexus: { x: 400, y: 300, w: 300, h: 200 } } },
  ] });
  fake.setQ(() => []);
  const session = acquireSession("b1", { host, raf: (fn) => fn(), linkDelay: 0 });
  return { fake, session };
}

let n = 0;
const newUid = () => `core${String((n += 1)).padStart(5, "0")}`;
const CARD = { hlblock01: "hlcard001", hlblock02: "hlcard002" };

// One step on both sides. step: { add: { target, label, quote } } | { remove: { target, label, quote } }.
async function both(children, steps) {
  const { fake, session } = seed(children);
  let core = treeOf(fake, "note00001");
  for (const s of steps) {
    if (s.add) {
      const { target, label = "", quote = "" } = s.add;
      await session.addEdge({ from: "notecard1", to: CARD[target], label, graphLink: true, ...(quote ? { toBlock: target, toQuote: quote } : {}) });
      const plan = planLink(core, { target, label: label || "about", quote: quote || null, newUid });
      assert.ok(plan.ok, `core planLink ${plan.reason}`);
      core = applyOps(core, plan.ops);
    } else {
      const { target, label, quote = "" } = s.remove;
      const res = await session.removeGraphLink({ from: "notecard1", to: CARD[target], kind: "attr", labels: [label], ...(quote ? { toBlock: target, toQuote: quote } : {}) });
      assert.equal(res.ok, true, `diagram unlink ${res.reason}`);
      const link = readLinks(core).find((l) => l.label === label && l.target === target && (l.quote ?? "") === quote);
      const plan = planUnlink(core, link);
      assert.ok(plan.ok, `core planUnlink ${plan.reason}`);
      core = applyOps(core, plan.ops);
    }
  }
  return { diagram: linksOf(treeOf(fake, "note00001")), core: linksOf(core), fake };
}

test("plain link, then a second link with the same label", async () => {
  const r = await both([], [{ add: { target: "hlblock01", label: "supports" } }, { add: { target: "hlblock02", label: "supports" } }]);
  assert.deepEqual(r.diagram, r.core);
  assert.deepEqual(r.core, [["supports", "hlblock01", null, false, "tail"], ["supports", "hlblock02", null, false, "tail"]]);
});

test("a bare attribute with reference children takes the new reference as a child", async () => {
  const r = await both([{ uid: "bare00001", string: "see also::", children: [{ uid: "val000001", string: "((hlblock01))" }] }], [{ add: { target: "hlblock02", label: "see also" } }]);
  assert.deepEqual(r.diagram, r.core);
  assert.deepEqual(r.core.map((l) => l[4]), ["child", "child"]);
});

test("a roam/meta:: wrapper: the label inside it takes the new reference", async () => {
  const r = await both([{ uid: "meta00001", string: "roam/meta::", children: [{ uid: "attr00001", string: "contradicts:: ((hlblock01))" }] }], [{ add: { target: "hlblock02", label: "contradicts" } }]);
  assert.deepEqual(r.diagram, r.core);
  assert.ok(r.core.every((l) => l[3] === true), "both links sit under roam/meta");
});

test("a span link is its own attribute block with one quote::; a plain link of the same label does not join it", async () => {
  const r = await both([], [
    { add: { target: "hlblock01", label: "questions", quote: "deck hangs from the cables" } },
    { add: { target: "hlblock02", label: "questions" } },
    { add: { target: "hlblock01", label: "questions", quote: "towers carry the load" } },
  ]);
  assert.deepEqual(r.diagram, r.core);
  assert.equal(r.core.filter((l) => l[2]).length, 2);
});

test("unlink one of two, then the last", async () => {
  const two = await both([{ uid: "attr00001", string: "supports:: ((hlblock01)) ((hlblock02))" }], [{ remove: { target: "hlblock01", label: "supports" } }]);
  assert.deepEqual(two.diagram, two.core);
  assert.deepEqual(two.core, [["supports", "hlblock02", null, false, "tail"]]);
  const last = await both([{ uid: "attr00001", string: "supports:: ((hlblock02))" }], [{ remove: { target: "hlblock02", label: "supports" } }]);
  assert.deepEqual(last.diagram, last.core);
  assert.deepEqual(last.core, []);
  assert.equal(last.fake.children("note00001").length, 0, "the emptied attribute block went");
});

test("unlink a span link removes that span only; core planSetQuote reads the same span as the Diagram wrote", async () => {
  const r = await both([], [
    { add: { target: "hlblock01", label: "questions", quote: "deck hangs from the cables" } },
    { add: { target: "hlblock01", label: "questions", quote: "towers carry the load" } },
    { remove: { target: "hlblock01", label: "questions", quote: "deck hangs from the cables" } },
  ]);
  assert.deepEqual(r.diagram, r.core);
  assert.deepEqual(r.core, [["questions", "hlblock01", "towers carry the load", false, "tail"]]);
  // A plain link given a quote by the core moves to a span block the Diagram reads as the same span link.
  const { fake, session } = seed([{ uid: "attr00001", string: "about:: ((hlblock01))" }]);
  const tree = treeOf(fake, "note00001");
  const plan = planSetQuote(tree, readLinks(tree)[0], "towers carry the load", { newUid });
  assert.ok(plan.ok);
  const after = applyOps(tree, plan.ops);
  assert.deepEqual(linksOf(after), [["about", "hlblock01", "towers carry the load", false, "tail"]]);
  // The Diagram's own write of that span is already present: nothing is written twice.
  for (const op of plan.ops) {
    if (op.op === "create") fake.api.data.block.create({ location: { "parent-uid": op.parent, order: "last" }, block: { uid: op.uid, string: op.string } });
  }
  const before = JSON.stringify(treeOf(fake, "note00001"));
  await session.addEdge({ from: "notecard1", to: "hlcard001", toBlock: "hlblock01", toQuote: "towers carry the load", graphLink: true });
  assert.equal(JSON.stringify(treeOf(fake, "note00001")), before);
});
