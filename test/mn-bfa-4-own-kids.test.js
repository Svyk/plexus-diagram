// Margin notes round, unit BFA item 4 (review must-fix 5): the at-once graph link reads the note's own children only
// and joins references with one space, whatever the two Advanced settings say. "Write to graph" keeps its behaviour.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { setAttrOptions } from "../src/model/attr-model.js";
import { resetSessions } from "../src/session.js";
import { readLinks } from "../src/vendor/margin/core/index.js";
import { HL1, HL2, kidStrings, openBoard, treeOf } from "./fixtures/bfa-board.js";

afterEach(() => {
  resetSessions();
  setAttrOptions({ commaRefs: false, remoteProxies: false });
});

test("commaRefs on: the link is not joined to a comma tail with ', '; the core reads it", async () => {
  setAttrOptions({ commaRefs: true });
  const { fake, session } = openBoard([{ uid: "at0000001", string: `about:: ((${HL2})), ((hl0000003))` }]);
  await session.addEdge({ from: "notecard1", to: "hlcard001", graphLink: true });
  assert.equal(fake.block("at0000001").string, `about:: ((${HL2})), ((hl0000003))`, "the comma tail is untouched");
  assert.deepEqual(kidStrings(fake, "note00001"), [`about:: ((${HL2})), ((hl0000003))`, `about:: ((${HL1}))`]);
  assert.deepEqual(readLinks(treeOf(fake, "note00001")).map((l) => l.target), [HL1]);
});

test("remoteProxies on: the link lands under the note, never under a proxy block elsewhere", async () => {
  setAttrOptions({ remoteProxies: true });
  const { fake, session } = openBoard();
  // A block elsewhere that is exactly the note's ref, with an attribute of the same name under it.
  fake.seedPage({ title: "Bridge log", uid: "logpage01", children: [
    { uid: "proxy0001", string: "((note00001))", children: [{ uid: "pxattr001", string: `about:: ((${HL2}))` }] },
  ] });
  fake.setQ((q, ...args) => (/:block\/refs \?e/.test(q) && args[0] === "note00001" ? [["proxy0001", "((note00001))"]] : []));
  await session.addEdge({ from: "notecard1", to: "hlcard001", graphLink: true });
  assert.equal(fake.block("pxattr001").string, `about:: ((${HL2}))`, "the proxy's attribute is untouched");
  assert.deepEqual(kidStrings(fake, "note00001"), [`about:: ((${HL1}))`]);
});

test("remoteProxies on: Remove link from graph does not take a value from a proxy block", async () => {
  setAttrOptions({ remoteProxies: true });
  const { fake, session } = openBoard();
  fake.seedPage({ title: "Bridge log", uid: "logpage01", children: [
    { uid: "proxy0001", string: "((note00001))", children: [{ uid: "pxattr001", string: `about:: ((${HL1}))` }] },
  ] });
  fake.setQ((q, ...args) => (/:block\/refs \?e/.test(q) && args[0] === "note00001" ? [["proxy0001", "((note00001))"]] : []));
  const res = await session.removeGraphLink({ from: "notecard1", to: "hlcard001", kind: "attr", labels: ["about"] });
  assert.equal(res.ok, false);
  assert.equal(fake.block("pxattr001")?.string, `about:: ((${HL1}))`);
});
