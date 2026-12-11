import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import "../src/session-lanes.js";
import "../src/session-bucket.js";

afterEach(() => resetSessions());
const card = (uid, string, x, y, children = []) => ({ uid, string, props: { plexus: { x, y, w: 120, h: 60 } }, children });
const lane = (children) => ({ uid: "L", string: "Lane", props: { plexus: { type: "section", look: "lane", axis: "horizontal", x: 0, y: 0, w: 600, h: 300, attr: "Priority", bands: ["High", "Low"] } }, children });

test("F1: undo of a none drop, then a re-drop into Low, rewrites the restored value child", async () => {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.seedPage({ title: "Src", uid: "SRC", children: [{ uid: "T", string: "Target", children: [{ uid: "T1", string: "Priority::", children: [{ uid: "T1a", string: "High" }] }] }] });
  fake.seedBoard({ uid: "BRD", props: { plexus: { v: 2 } }, children: [lane([card("r", "((T))", 20, 40)])] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const session = acquireSession("BRD", { host, linkDelay: 0 });
  fake.trackUndo = true;
  await session.commitMove(["r"], 400, 0);
  await fake.flush();
  assert.equal(fake.has("T1a"), false, "none drop deletes the value child");
  await session.undo();
  await fake.flush();
  assert.equal(fake.block("T1a")?.string, "High", "undo restores it");
  await session.commitMove(["r"], 200, 0);
  await fake.flush();
  assert.equal(fake.block("T1").string, "Priority::");
  assert.equal(fake.block("T1a")?.string, "Low");
});

const LIB = { title: "Plexus/Libraries/Visual notes", uid: "LIB", children: [{ uid: "shp", string: "Check mark", children: [{ uid: "shpd", string: "```plain text\nplexus-shape/1 AAAA\n```" }, { uid: "shpk", string: "Keywords:: tick" }] }] };
const SKETCH = { title: "Sketches", uid: "SK", children: [{ uid: "drw", string: "{{[[excalidraw]]}} Garden plan", children: [{ uid: "drwd", string: "drawing data" }] }] };
// The fake's pull has no :block/page; walk parents to a seeded page instead.
function withPages(host, fake, pages) {
  const titles = new Map(pages.map((p) => [p.uid, p.title]));
  host.pageTitleOf = (uid) => {
    let at = uid;
    for (let n = 0; at && n < 32; n++) {
      if (titles.has(at)) return n ? titles.get(at) : "";
      at = fake.block(at)?.parent ?? null;
    }
    return "";
  };
  return host;
}
const tree = (fake, uid) => JSON.stringify(fake.api.data.pull("[:block/string {:block/children [:block/string]}]", [":block/uid", uid]));

for (const [label, bucket] of [["tag", { kind: "tag", tag: "reviewed" }], ["attr", { kind: "attr", name: "Status", value: "Done" }]]) {
  test(`F1: a shape card and a drawing card dropped into a ${label}-bound section write nothing to the shape or drawing block`, async () => {
    const fake = createFakeRoam({ echoDelay: 0 });
    fake.seedPage(LIB);
    fake.seedPage(SKETCH);
    fake.seedBoard({ uid: "BRD", props: { plexus: { v: 2 } }, children: [
      { uid: "S", string: "Done", props: { plexus: { type: "section", x: 300, y: 0, w: 400, h: 400, bucket } }, children: [] },
      card("c1", "((shp))", 20, 40),
      card("c2", "((drw))", 20, 140),
    ] });
    const host = withPages(createHost({ api: fake.api, storage: fake.storage, graph: "g" }), fake, [LIB, SKETCH]);
    const session = acquireSession("BRD", { host, linkDelay: 0 });
    const shapeBefore = tree(fake, "shp");
    const drawBefore = tree(fake, "drw");
    await session.commitMove(["c1"], 400, 0);
    await fake.flush();
    await session.commitMove(["c2"], 400, 0);
    await fake.flush();
    assert.equal(fake.block("c1").parent, "S");
    assert.equal(fake.block("c2").parent, "S");
    assert.equal(tree(fake, "shp"), shapeBefore);
    assert.equal(tree(fake, "drw"), drawBefore);
  });
}

test("F1: a shape card dropped into a bound lane writes its value under the card block, not the shape block", async () => {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.seedPage(LIB);
  const laneOn = (children, attrName) => ({ uid: "L", string: "Lane", props: { plexus: { type: "section", look: "lane", axis: "horizontal", x: 0, y: 0, w: 600, h: 300, attr: attrName, bands: ["High", "Low"] } }, children });
  fake.seedBoard({ uid: "BRD", props: { plexus: { v: 2 } }, children: [laneOn([card("c1", "((shp))", 20, 40)], "Keywords")] });
  const host = withPages(createHost({ api: fake.api, storage: fake.storage, graph: "g" }), fake, [LIB]);
  const session = acquireSession("BRD", { host, linkDelay: 0 });
  const before = tree(fake, "shp");
  await session.commitMove(["c1"], 200, 0);
  await fake.flush();
  assert.equal(tree(fake, "shp"), before);
  assert.ok(fake.children("c1").some((u) => fake.block(u).string === "Keywords:: Low"), "the card block holds the value");
});

test("F1: Write to graph from a shape card writes under the card block", async () => {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.seedPage(LIB);
  fake.seedBoard({ uid: "BRD", props: { plexus: { v: 2 } }, children: [card("c1", "((shp))", 20, 40), card("c2", "[[B]]", 400, 40)] });
  const host = withPages(createHost({ api: fake.api, storage: fake.storage, graph: "g" }), fake, [LIB]);
  const session = acquireSession("BRD", { host, linkDelay: 0 });
  const edge = await session.addEdge({ from: "c1", to: "c2", label: "Owner" });
  const before = tree(fake, "shp");
  const res = await session.writeToGraph(edge);
  await fake.flush();
  assert.equal(res.ok, true);
  assert.equal(tree(fake, "shp"), before);
  assert.ok(fake.children("c1").some((u) => fake.block(u).string === "Owner:: [[B]]"));
});

test("F1: a lane drop whose entity read fails writes nothing", async () => {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.seedPage({ title: "Src", uid: "SRC", children: [{ uid: "T", string: "Target", children: [{ uid: "T1", string: "Priority:: High" }] }] });
  fake.seedBoard({ uid: "BRD", props: { plexus: { v: 2 } }, children: [lane([card("r", "((T))", 20, 40)])] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  host.attrKids = () => null;
  host.attrKidsMany = (refs) => new Map(refs.map((r) => [r.uid ? `u:${r.uid}` : `t:${r.title}`, null]));
  const session = acquireSession("BRD", { host, linkDelay: 0 });
  fake.clearLog();
  await session.commitMove(["r"], 200, 0);
  await fake.flush();
  assert.equal(fake.block("T1").string, "Priority:: High");
  assert.deepEqual(fake.children("T"), ["T1"], "no second Priority:: block");
  assert.deepEqual(fake.children("r"), [], "nothing under the card");
});

test("F1: a bound-section drop whose entity read fails writes nothing", async () => {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.seedPage({ title: "Src", uid: "SRC", children: [{ uid: "T", string: "Target", children: [{ uid: "T1", string: "Status:: Open" }] }] });
  fake.seedBoard({ uid: "BRD", props: { plexus: { v: 2 } }, children: [
    { uid: "S", string: "Done", props: { plexus: { type: "section", x: 300, y: 0, w: 400, h: 400, bucket: { kind: "attr", name: "Status", value: "Done" } } }, children: [] },
    card("r", "((T))", 20, 40),
  ] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  host.attrKids = () => null;
  host.attrKidsMany = (refs) => new Map(refs.map((r) => [r.uid ? `u:${r.uid}` : `t:${r.title}`, null]));
  const session = acquireSession("BRD", { host, linkDelay: 0 });
  await session.commitMove(["r"], 400, 0);
  await fake.flush();
  assert.equal(fake.block("T1").string, "Status:: Open");
  assert.deepEqual(fake.children("T"), ["T1"]);
});
