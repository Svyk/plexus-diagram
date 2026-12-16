// Margin notes round, unit BFA item 3 (review must-fix 3): moving either end of an arrow that carries a graph link moves
// the link, in one undo step. Afterwards the arrow and the graph say the same thing: both on the new ends, or a plain
// board arrow and no link from it. Never a link left on the old end.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { resetSessions } from "../src/session.js";
import { HL1, HL2, kidStrings, openBoard } from "./fixtures/bfa-board.js";

afterEach(() => resetSessions());

test("moving the end to another highlight card moves the whole-block link; one undo puts both back", async () => {
  const { fake, session } = openBoard();
  const id = await session.addEdge({ from: "notecard1", to: "hlcard001", graphLink: true });
  assert.deepEqual(kidStrings(fake, "note00001"), [`about:: ((${HL1}))`]);
  await session.updateEdge(id, { to: "hlcard002", toSide: "top" });
  assert.deepEqual(kidStrings(fake, "note00001"), [`about:: ((${HL2}))`]);
  const e = session.board.edges.get(id);
  assert.equal(e.to, "hlcard002");
  assert.equal(e.graphFrom, "note00001");
  assert.equal(e.graphTo, HL2);
  await session.undo();
  assert.deepEqual(kidStrings(fake, "note00001"), [`about:: ((${HL1}))`], "one step: the link is back on the first highlight");
  assert.equal(session.board.edges.get(id).to, "hlcard001");
});

test("moving the start to another note card moves the link to that note", async () => {
  const { fake, session } = openBoard();
  const id = await session.addEdge({ from: "notecard1", to: "hlcard001", label: "supports", graphLink: true });
  await session.updateEdge(id, { from: "notecard2" });
  assert.deepEqual(kidStrings(fake, "note00001"), [], "no link left on the old source");
  assert.deepEqual(kidStrings(fake, "note00002"), [`supports:: ((${HL1}))`]);
  const e = session.board.edges.get(id);
  assert.equal(e.from, "notecard2");
  assert.equal(e.graphFrom, "note00002");
  assert.equal(e.graphTo, HL1);
});

test("moving the end onto a card that cannot hold the link: the arrow is a plain board arrow, the old link is gone", async () => {
  const { fake, session } = openBoard();
  const id = await session.addEdge({ from: "notecard1", to: "hlcard001", graphLink: true });
  await session.updateEdge(id, { to: "pagecard1" });
  assert.deepEqual(kidStrings(fake, "note00001"), []);
  const e = session.board.edges.get(id);
  assert.equal(e.to, "pagecard1");
  assert.equal(e.graphFrom, undefined);
  assert.equal(e.graphTo, undefined);
});

test("an end move whose unlink the graph refuses changes nothing: the arrow stays with its link", async () => {
  const kids = [{ uid: "at0000001", string: `about:: ((${HL1}))`, children: [{ uid: "c00000001", string: `((${HL2}))` }] }];
  const { fake, session, toasts } = openBoard(kids);
  const id = await session.addEdge({ from: "notecard1", to: "hlcard001", graphLink: true });
  await session.updateEdge(id, { to: "hlcard002" });
  assert.deepEqual(kidStrings(fake, "note00001"), [`about:: ((${HL1}))`]);
  const e = session.board.edges.get(id);
  assert.equal(e.to, "hlcard001", "the arrow did not move");
  assert.equal(e.graphTo, HL1);
  assert.ok(toasts.length >= 1);
});
