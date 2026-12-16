// Margin notes round, unit BFA item 1 (review must-fix 1): renaming, moving the end of, or removing a span link never
// deletes a child the user added under its attribute block, and nothing is deleted when the children were not read.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { resetSessions } from "../src/session.js";
import { BLK, kidStrings, openBoard } from "./fixtures/bfa-board.js";

afterEach(() => resetSessions());

const spanKids = () => [
  { uid: "at0000001", string: `about:: ((${BLK}))`, children: [
    { uid: "q00000001", string: "quote:: short steep" },
    { uid: "rmk000001", string: "a remark the user wrote about this link" },
  ] },
];

test("rename of a span arrow keeps the user's child under the old block, and the new label holds the span", async () => {
  const { fake, session } = openBoard(spanKids());
  const id = await session.addEdge({ from: "notecard1", to: "blkcard01", toBlock: BLK, toQuote: "short steep", graphLink: true });
  assert.ok(id);
  await session.updateEdge(id, { label: "questions" });
  assert.ok(fake.block("rmk000001"), "the remark still exists");
  const strings = kidStrings(fake, "note00001");
  assert.ok(strings.includes(`questions:: ((${BLK}))`), JSON.stringify(strings));
  assert.equal(session.board.edges.get(id).label, "questions");
});

test("Remove link from graph on a span link with a user's child keeps the child", async () => {
  const { fake, session } = openBoard(spanKids());
  const res = await session.removeGraphLink({ from: "notecard1", to: "blkcard01", toBlock: BLK, toQuote: "short steep", kind: "attr", labels: ["about"] });
  assert.equal(res.ok, true);
  assert.ok(fake.block("rmk000001"), "the remark still exists");
  assert.ok(fake.block("at0000001"), "the block that holds the remark stays");
  assert.equal(fake.block("at0000001").string, "about::");
});

test("moving a span end between words of the same block changes the quote:: child in place and keeps the rest", async () => {
  const { fake, session } = openBoard(spanKids());
  const id = await session.addEdge({ from: "notecard1", to: "blkcard01", toBlock: BLK, toQuote: "short steep", graphLink: true });
  await session.updateEdge(id, { to: "blkcard01", toBlock: BLK, toQuote: "water below boiling" });
  assert.ok(fake.block("rmk000001"), "the remark still exists");
  assert.equal(fake.block("at0000001")?.string, `about:: ((${BLK}))`, "the same attribute block holds the link");
  assert.equal(fake.block("q00000001")?.string, "quote:: water below boiling");
  assert.deepEqual(kidStrings(fake, "note00001"), [`about:: ((${BLK}))`]);
  const e = session.board.edges.get(id);
  assert.equal(e.toQuote, "water below boiling");
  assert.equal(e.graphFrom, "note00001");
  assert.equal(e.graphTo, BLK);
});

test("children that could not be read: removing a span link deletes nothing and says why", async () => {
  // The host reads the note's children but not the children of the span block (a failed deep pull).
  const strip = (kids) => (Array.isArray(kids) ? kids.map((k) => (Array.isArray(k.children) ? { ...k, kids: k.children.length, children: undefined } : k)) : kids);
  const hostWrap = (host) => {
    const own = host.ownAttrKidsMany.bind(host);
    host.ownAttrKidsMany = (refs) => new Map([...own(refs)].map(([k, v]) => [k, strip(v)]));
    const all = host.attrKids.bind(host);
    host.attrKids = (ref) => strip(all(ref));
  };
  const { fake, session, toasts } = openBoard(spanKids(), { hostWrap });
  const res = await session.removeGraphLink({ from: "notecard1", to: "blkcard01", toBlock: BLK, toQuote: "short steep", kind: "attr", labels: ["about"] });
  assert.equal(res.ok, false);
  assert.ok(fake.block("at0000001") && fake.block("rmk000001") && fake.block("q00000001"), "nothing deleted");
  assert.equal(fake.block("at0000001").string, `about:: ((${BLK}))`);
  assert.ok(toasts.some((m) => /could not be read/.test(m)), JSON.stringify(toasts));
});
