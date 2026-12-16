// Margin notes round, unit BFB item 4: a long web fetch replaces the old readable block, and its one undo step puts
// that block back as it was: strings, order, open state, headings, props and every child at every depth, same uids.
// A tree past the snapshot bound gets no custom undo: Roam's own undo steps stay in place.
import assert from "node:assert/strict";
import test from "node:test";
import { createHost } from "../src/host/roam.js";
import { READABLE_HEADER, SNAP_DEPTH, applyWebOps, planReadableWrite, snapshotBlock } from "../src/model/web-card.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

const tree = (fake, uid) => fake.children(uid).map((id) => {
  const b = fake.block(id);
  return { uid: id, string: b.string, open: b.open, heading: b.heading || 0, props: b.props, kids: tree(fake, id) };
});

function setup(rows) {
  const fake = createFakeRoam();
  fake.trackUndo = true;
  fake.seedPage({
    title: "Tea essays",
    uid: "teapage01",
    children: [{
      uid: "webcard01",
      string: "[Tea](https://example.com/tea)",
      children: [
        { uid: "oldread01", string: READABLE_HEADER, open: false, children: rows },
        { uid: "mynote001", string: "my own note on bridges" },
      ],
    }],
  });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const customs = [];
  const real = host.setCustomUndo.bind(host);
  host.setCustomUndo = (c) => { if (c) customs.push(c); return real(c); };
  return { fake, host, customs };
}

const fetchPlan = (fake) => planReadableWrite({
  cardUid: "webcard01", cardString: "[Tea](https://example.com/tea)", existingUid: "oldread01",
  paragraphs: Array.from({ length: 60 }, (_, i) => `Fresh paragraph ${i} on steeping tea.`), generateUid: () => fake.generateUid(),
});

const ROWS = [
  { uid: "row000001", string: "Green tea is steamed.", children: [
    { uid: "kid000001", string: "a remark the user wrote about this row", children: [{ uid: "kid000002", string: "and a thought under it" }] },
  ] },
  { uid: "row000002", string: "How to brew", heading: 2 },
  { uid: "row000003", string: "A closed row", open: false, children: [{ uid: "kid000003", string: "hidden detail on bridges" }] },
  { uid: "row000004", string: "A row with props", props: { "plexus-web": { web: "webcard01", color: "blue" } } },
];

test("fetch then undo: a user child under a readable row, a closed row and a heading row come back as they were", async () => {
  const { fake, host, customs } = setup(ROWS);
  const before = tree(fake, "webcard01");
  const plan = fetchPlan(fake);
  assert.ok(plan.ops.length > 45, "a long write");
  await applyWebOps(host, plan.ops, "web-read", { cardUid: "webcard01" });
  await fake.flush();
  assert.equal(fake.has("oldread01"), false, "the old readable block is replaced");
  assert.equal(fake.has("kid000002"), false);
  assert.equal(customs.length, 1, "one undo entry of its own");
  await host.undo();
  await fake.flush();
  const after = tree(fake, "webcard01");
  const read = after.find((n) => n.uid === "oldread01");
  const rows = read.kids;
  assert.equal(read.open, false);
  assert.deepEqual(rows[0].kids.map((n) => n.string), ["a remark the user wrote about this row"], "a user child under a readable row survives");
  assert.deepEqual(rows[0].kids[0].kids.map((n) => n.string), ["and a thought under it"], "and its own child");
  assert.equal(rows[1].heading, 2, "a heading row is a heading again");
  assert.equal(rows[2].open, false, "a closed row is closed again");
  assert.deepEqual(rows[3].props, { "plexus-web": { web: "webcard01", color: "blue" } });
  assert.deepEqual(after.map((n) => n.uid), ["oldread01", "mynote001"], "the readable block is back in its place");
  assert.deepEqual(after, before, "the whole tree, same uids, strings, order, open state, headings and props");
});

test("snapshotBlock pulls with the limit form at every children level", () => {
  const { fake, host } = setup(ROWS);
  fake.pullLog = [];
  const snap = snapshotBlock(host, "oldread01");
  assert.equal(snap.children.length, 4);
  const pattern = fake.pullLog.at(-1).pattern;
  assert.ok(!/\{:block\/children/.test(pattern), "no bare :block/children");
  assert.equal([...pattern.matchAll(/\(limit :block\/children \d+\)/g)].length, SNAP_DEPTH + 1);
});

test("a readable tree past the bound gets no custom undo: Roam's own undo steps stay", async () => {
  let deep = [{ uid: "deep00000", string: "bottom" }];
  for (let i = 1; i <= SNAP_DEPTH + 1; i += 1) deep = [{ uid: `deep${String(i).padStart(5, "0")}`, string: `level ${i}`, children: deep }];
  const { fake, host, customs } = setup(deep);
  assert.equal(snapshotBlock(host, "oldread01"), null, "too deep to keep");
  await applyWebOps(host, fetchPlan(fake).ops, "web-read", { cardUid: "webcard01" });
  await fake.flush();
  assert.equal(fake.has("oldread01"), false, "the fetch still writes");
  assert.equal(customs.length, 0, "no custom undo entry");
});
