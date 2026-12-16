// Margin notes round, unit BFA item 7 (review note 3): a batch pin takes over the graph link of a span link as a single
// pin does, so a later rename renames in the graph too.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { resetSessions } from "../src/session.js";
import { BLK, kidStrings, openBoard } from "./fixtures/bfa-board.js";

afterEach(() => resetSessions());

test("pinLinks: a derived span link pinned in a batch carries graphFrom/graphTo; renaming it renames in the graph", async () => {
  const kids = [{ uid: "at0000001", string: `questions:: ((${BLK}))`, children: [{ uid: "q00000001", string: "quote:: short steep" }] }];
  const { fake, session } = openBoard(kids);
  // (no key: the fake has no derived rows, so pinLinks takes the link as given)
  const link = { from: "notecard1", to: "blkcard01", toBlock: BLK, toQuote: "short steep", kind: "attr", labels: ["questions"] };
  const made = await session.pinLinks([link]);
  assert.equal(made.length, 1);
  const e = session.board.edges.get(made[0]);
  assert.equal(e.toQuote, "short steep");
  assert.equal(e.graphFrom, "note00001");
  assert.equal(e.graphTo, BLK);
  assert.deepEqual(kidStrings(fake, "note00001"), [`questions:: ((${BLK}))`], "nothing written by the pin");
  await session.updateEdge(made[0], { label: "supports" });
  assert.deepEqual(kidStrings(fake, "note00001"), [`supports:: ((${BLK}))`]);
  assert.equal(fake.children(fake.children("note00001")[0]).map((u) => fake.block(u).string)[0], "quote:: short steep");
});
