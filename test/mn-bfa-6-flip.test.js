// Margin notes round, unit BFA item 6 (review note 1): an arrow whose graph link ends on a whole highlight cannot be
// reversed either; the board and the graph would point opposite ways. Refused, and the toast says it is a link in the graph.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { resetSessions } from "../src/session.js";
import { HL1, kidStrings, openBoard } from "./fixtures/bfa-board.js";

afterEach(() => resetSessions());

test("reversing a whole-block graph-link arrow is refused with the graph-link toast; arrow and link stay", async () => {
  const { fake, session, toasts } = openBoard();
  const id = await session.addEdge({ from: "notecard1", to: "hlcard001", graphLink: true });
  await session.flipEdge(id);
  const e = session.board.edges.get(id);
  assert.equal(e.from, "notecard1");
  assert.equal(e.to, "hlcard001");
  assert.deepEqual(toasts, ["An arrow that is a link in the graph cannot be reversed."]);
  assert.deepEqual(kidStrings(fake, "note00001"), [`about:: ((${HL1}))`]);
});

test("a plain arrow still reverses", async () => {
  const { session, toasts } = openBoard();
  const id = await session.addEdge({ from: "notecard1", to: "hlcard001" });
  await session.flipEdge(id);
  assert.equal(session.board.edges.get(id).from, "hlcard001");
  assert.deepEqual(toasts, []);
});
