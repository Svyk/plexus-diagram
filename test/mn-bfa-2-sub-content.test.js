// Margin notes round, unit BFA item 2 (review must-fix 2): unlinking the only reference of a tail whose block has a
// refs-only child would turn that child into a link nobody drew. The shared core refuses it ("sub-content"); so does the
// Diagram, says why in plain words, and writes nothing.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { resetSessions } from "../src/session.js";
import { HL1, HL2, kidStrings, openBoard } from "./fixtures/bfa-board.js";

afterEach(() => resetSessions());

const kids = () => [{ uid: "at0000001", string: `about:: ((${HL1}))`, children: [{ uid: "c00000001", string: `((${HL2}))` }] }];

test("Remove link from graph refuses when the child would become a link; nothing written, the user is told why", async () => {
  const { fake, session, toasts } = openBoard(kids());
  const res = await session.removeGraphLink({ from: "notecard1", to: "hlcard001", kind: "attr", labels: ["about"] });
  assert.equal(res.ok, false);
  assert.equal(res.reason, "sub-content");
  assert.deepEqual(kidStrings(fake, "note00001"), [`about:: ((${HL1}))`]);
  assert.equal(fake.block("c00000001").string, `((${HL2}))`);
  assert.ok(toasts.some((m) => /would turn the reference under it into a new link/.test(m)), JSON.stringify(toasts));
});

test("renaming such an arrow is refused the same way: graph and label stay", async () => {
  const { fake, session, toasts } = openBoard(kids());
  const id = await session.addEdge({ from: "notecard1", to: "hlcard001", graphLink: true });
  assert.ok(id);
  await session.updateEdge(id, { label: "supports" });
  assert.deepEqual(kidStrings(fake, "note00001"), [`about:: ((${HL1}))`]);
  assert.equal(session.board.edges.get(id).label, "", "the label stays");
  assert.ok(toasts.some((m) => /would turn the reference under it into a new link/.test(m)), JSON.stringify(toasts));
});
