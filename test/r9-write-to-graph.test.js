// R9 B1: Write to graph reads the source entity through the attribute model and plans with planAddValue: it appends
// to a refs-only tail, adds a child under a bare Name::, creates a new block next to a text tail, writes nothing when
// the ref is already a value, and refuses pass-through names.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";

afterEach(() => resetSessions());

function setup({ pageKids = null, noteKids = [], hostPatch = null } = {}) {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  if (hostPatch) hostPatch(host, fake);
  fake.seedBoard({
    uid: "b1",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "c1", string: "[[A]]", props: { plexus: { x: 0, y: 0, w: 280, h: 160 } } },
      { uid: "c2", string: "[[B]]", props: { plexus: { x: 400, y: 0, w: 280, h: 160 } } },
      { uid: "c4", string: "a note", props: { plexus: { x: 800, y: 0 } }, children: noteKids },
    ],
  });
  if (pageKids) fake.seedPage({ title: "A", uid: "pageA", children: pageKids });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  fake.clearLog();
  return { fake, host, session };
}

const writes = (fake) => fake.writesLog().filter((e) => e[0] === "create" || e[0] === "update" || e[0] === "delete");

test("R9 write to graph: a page with Owner:: [[X]] gets [[B]] appended to that block, not a second block", async () => {
  const { fake, session } = setup({ pageKids: [{ uid: "own", string: "Owner:: [[X]]" }] });
  const edge = await session.addEdge({ from: "c1", to: "c2", label: "Owner" });
  fake.clearLog();
  const res = await session.writeToGraph(edge);
  assert.deepEqual(res, { ok: true, reason: "appended" });
  assert.equal(fake.block("own").string, "Owner:: [[X]] [[B]]");
  assert.deepEqual(fake.children("pageA"), ["own"], "no new block on the page");
});

test("R9 write to graph: a block source with a bare Owner:: gets a child", async () => {
  const { fake, session } = setup({ noteKids: [{ uid: "ow", string: "Owner::", children: [{ uid: "ow1", string: "[[X]]" }] }] });
  const edge = await session.addEdge({ from: "c4", to: "c2", label: "Owner" });
  fake.clearLog();
  const res = await session.writeToGraph(edge);
  assert.deepEqual(res, { ok: true, reason: "appended" });
  assert.equal(fake.block("ow").string, "Owner::", "the attribute block keeps no tail");
  const kids = fake.children("ow");
  assert.equal(kids.length, 2);
  assert.equal(fake.block(kids[1]).string, "[[B]]");
  assert.deepEqual(fake.children("c4"), ["ow"]);
});

test("R9 write to graph: a text tail is never appended to; a new Name:: block is created", async () => {
  const { fake, session } = setup({ pageKids: [{ uid: "own", string: "Owner:: Jane from sales" }] });
  const edge = await session.addEdge({ from: "c1", to: "c2", label: "Owner" });
  fake.clearLog();
  const res = await session.writeToGraph(edge);
  assert.deepEqual(res, { ok: true, reason: "created" });
  assert.equal(fake.block("own").string, "Owner:: Jane from sales");
  const kids = fake.children("pageA");
  assert.equal(kids.length, 2);
  assert.equal(fake.block(kids[1]).string, "Owner:: [[B]]");
});

test("R9 write to graph: a ref that is already a value writes nothing", async () => {
  const tail = setup({ pageKids: [{ uid: "own", string: "Owner:: [[X]] [[B]]" }] });
  const e1 = await tail.session.addEdge({ from: "c1", to: "c2", label: "Owner" });
  tail.fake.clearLog();
  assert.deepEqual(await tail.session.writeToGraph(e1), { ok: true, reason: "exists" });
  assert.deepEqual(writes(tail.fake), []);
  resetSessions();
  const kid = setup({ pageKids: [{ uid: "own", string: "[[Owner]]::", children: [{ uid: "o1", string: "[[B]]" }] }] });
  const e2 = await kid.session.addEdge({ from: "c1", to: "c2", label: "Owner" });
  kid.fake.clearLog();
  assert.deepEqual(await kid.session.writeToGraph(e2), { ok: true, reason: "exists" });
  assert.deepEqual(writes(kid.fake), []);
});

test("R9 write to graph: roam/meta and a page marked pass-through are refused as reserved-label", async () => {
  const { fake, session } = setup({
    pageKids: [{ uid: "own", string: "notes" }],
    hostPatch: (host) => { host.passThroughNames = () => new Set(["roam/meta", "Kind"]); },
  });
  const meta = await session.addEdge({ from: "c1", to: "c2", label: "roam/meta" });
  const kind = await session.addEdge({ from: "c2", to: "c1", label: "Kind" });
  fake.clearLog();
  assert.deepEqual(await session.writeToGraph(meta), { ok: false, reason: "reserved-label" });
  assert.deepEqual(await session.writeToGraph(kind), { ok: false, reason: "reserved-label" });
  assert.deepEqual(writes(fake), []);
});

test("R9 write to graph: reads through host.attrKids when the host has it and forgets the entity after the write", async () => {
  const seen = [];
  const forgot = [];
  const { fake, session } = setup({
    pageKids: [{ uid: "own", string: "Owner:: [[X]]" }],
    hostPatch: (host) => {
      host.attrKids = (ref) => { seen.push(ref); return [{ uid: "own", string: "Owner:: [[X]]", order: 0, kids: 0 }]; };
      host.forgetAttrKids = (ref) => { forgot.push(ref); };
    },
  });
  const edge = await session.addEdge({ from: "c1", to: "c2", label: "Owner" });
  fake.clearLog();
  assert.deepEqual(await session.writeToGraph(edge), { ok: true, reason: "appended" });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].title, "A");
  assert.equal(forgot.length, 1);
  assert.equal(forgot[0].title, "A");
  assert.equal(fake.block("own").string, "Owner:: [[X]] [[B]]");
});
