// Fix R4 (live L2, D-E4-2): an arrow's label pill shows only the label, and saving it rewrites only the label: both
// ends stay byte for byte, for page ends, block ends and an end whose card moved into a nested board.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { parseEdgeLabel, splitEdgeString } from "../src/model/schema.js";
import "../src/session-clip.js";
import "../src/views.js";

afterEach(() => resetSessions());

const card = (uid, string, x, y) => ({ uid, string, props: { plexus: { x, y, w: 200, h: 100 } }, children: [] });
const edgeBlock = (uid, from, to, string, extra = {}) => ({ uid, string, props: { plexus: { type: "edge", from, to, ...extra } }, children: [] });
const edgesBox = (children) => ({ uid: "box00001", string: "Connections", props: { plexus: { type: "edges" } }, open: false, children });

function setup(edges) {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({
    uid: "b1",
    props: { plexus: { v: 2 } },
    children: [
      card("pgA00001", "[[Alpha]]", 0, 0),
      card("pgB00001", "[[Beta]]", 400, 0),
      card("blkA0001", "((srcBlk01))", 0, 300),
      card("blkB0001", "((dstBlk01))", 400, 300),
      edgesBox(edges),
    ],
  });
  const session = acquireSession("b1", { host, linkDelay: 0, raf: (fn) => fn(), settings: { "graph-links": "off" } });
  fake.clearLog();
  return { fake, session };
}
const written = (fake, uid) => fake.writesLog().filter((e) => e[0] === "update" && e[1] === uid && e[2]?.string !== undefined).map((e) => e[2].string);
const ends = (s) => { const p = splitEdgeString(s); return p && [p.src, p.a1, p.a2, p.dst]; };

const CASES = [
  ["page ends", edgeBlock("edgePG001", "pgA00001", "pgB00001", "[[Alpha]] → leads to → [[Beta]]"), "leads to"],
  ["block ends", edgeBlock("edgeBK001", "blkA0001", "blkB0001", "((srcBlk01)) → leads to → ((dstBlk01))"), "leads to"],
  // The end's card moved into a nested board: the stored end no longer names the card in the arrow's props.
  ["a nested-board end", edgeBlock("edgeNB001", "blkA0001", "gone00001", "((srcBlk01)) → nested end → ((pxL2blX01))"), "nested end"],
];

for (const [name, edge, label] of CASES) {
  test(`Fix R4: the label of an arrow with ${name} reads without its ends`, () => {
    const { session } = setup([edge]);
    assert.equal(session.board.edges.get(edge.uid).label, label);
  });

  for (const how of ["commitWhy", "updateEdge"]) {
    test(`Fix R4: ${how} on an arrow with ${name} keeps both ends byte for byte`, async () => {
      const { fake, session } = setup([edge]);
      if (how === "commitWhy") await session.commitWhy(edge.uid, { label: "!", why: "" });
      else await session.updateEdge(edge.uid, { label: "!" });
      const out = written(fake, edge.uid);
      assert.equal(out.length, 1, "one write");
      assert.deepEqual(ends(out[0]), ends(edge.string), "ends and arrows unchanged");
      assert.equal(splitEdgeString(out[0]).label, "!");
      if (how === "commitWhy") {
        await session.commitWhy(edge.uid, { label: "", why: "" });
        const cleared = written(fake, edge.uid).at(-1);
        const p = splitEdgeString(edge.string);
        assert.equal(cleared, `${p.src} ${p.a1} ${p.dst}`, "a cleared label keeps the ends too");
      }
    });
  }
}

test("Fix R4: parseEdgeLabel drops an end ref it was not told about", () => {
  assert.equal(parseEdgeLabel("((pxL2E1b)) → nested end → ((pxL2blX))", "((pxL2E1b))", ""), "nested end");
  assert.equal(parseEdgeLabel("[[A]] → [[B]]", "[[A]]", "[[B]]"), "");
  assert.equal(parseEdgeLabel("[[A]] → a → b → [[B]]", "[[A]]", "[[B]]"), "a → b", "a label with an arrow in it");
});
