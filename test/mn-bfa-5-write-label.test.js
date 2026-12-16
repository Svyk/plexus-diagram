// Margin notes round, unit BFA item 5 (rest of review must-fix 4): "Write to graph" refuses a label that checkLinkLabel
// refuses, writes nothing, and names the reason the way its other label refusals do.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { checkLinkLabel } from "../src/model/attr-model.js";
import { resetSessions } from "../src/session.js";
import { kidStrings, openBoard } from "./fixtures/bfa-board.js";

afterEach(() => resetSessions());

test("a label with a line break is refused by checkLinkLabel and by Write to graph; nothing is written", async () => {
  const label = "tea\nleaves";
  assert.equal(checkLinkLabel(label).ok, false);
  const { fake, session } = openBoard();
  const id = await session.addEdge({ from: "notecard1", to: "hlcard001", label });
  assert.ok(id);
  assert.equal(session.board.edges.get(id).label, label);
  const res = await session.writeToGraph(id);
  assert.equal(res.ok, false);
  assert.equal(res.reason, "invalid-label");
  assert.deepEqual(kidStrings(fake, "note00001"), []);
});
