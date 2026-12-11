// R9 B1: "Pull blocks with Name::" matches attribute blocks by their parsed name, skips relationship attributes, bands
// a card by a child value of a bare Name::, pulls the referenced block for a ((uid)) parent and looks through a
// pass-through parent to its parent block.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import "../src/session-lanes.js";

afterEach(() => resetSessions());

const card = (uid, string, x, y, children = []) => ({ uid, string, props: { plexus: { x, y, w: 120, h: 60 } }, children });
const lane = (children) => ({
  uid: "L",
  string: "Lane",
  props: { plexus: { type: "section", look: "lane", axis: "horizontal", x: 0, y: 0, w: 600, h: 300, attr: "Priority", bands: ["High", "Low"] } },
  children,
});

function setup(srcKids, rows, grand = []) {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.seedPage({ title: "Src", uid: "SRC", children: srcKids });
  fake.seedBoard({ uid: "BRD", props: { plexus: { v: 2 } }, children: [lane([card("a", "Task A", 20, 40, [{ uid: "a1", string: "Priority:: High" }])])] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const session = acquireSession("BRD", { host, linkDelay: 0 });
  const gq = fake.onQuery(/\?gu/, () => grand);
  fake.onQuery(/node\/title/, () => rows);
  fake.clearLog();
  return { fake, host, session, gq };
}

const pulled = (fake) => fake.children("L").filter((u) => fake.block(u).string.startsWith("((")).map((u) => fake.block(u).string).sort();
const bandOf = (fake, string) => {
  const u = fake.children("L").find((id) => fake.block(id).string === string);
  const p = fake.props("L").plexus;
  const n = p.bands.length + 1;
  return Math.floor((fake.props(u).plexus.x + 60) / (p.w / n));
};

test("R9 pull: [[Priority]]:: matches by its parsed name", async () => {
  const { fake, session } = setup(
    [{ uid: "P1", string: "One", children: [{ uid: "P1a", string: "[[Priority]]:: Low" }] }],
    [["P1", "One", "P1a", "[[Priority]]:: Low", 0]],
  );
  assert.deepEqual(await session.pullLaneSource("L"), { placed: 1, total: 1 });
  await fake.flush();
  assert.deepEqual(pulled(fake), ["((P1))"]);
  assert.equal(bandOf(fake, "((P1))"), 1, "in the Low band");
});

test("R9 pull: a relationship attribute (parent is an attribute block) is skipped", async () => {
  const { fake, session } = setup(
    [{ uid: "O", string: "Owner:: [[Jane]]", children: [{ uid: "O1", string: "Priority:: High" }] }],
    [["O", "Owner:: [[Jane]]", "O1", "Priority:: High", 0]],
  );
  assert.deepEqual(await session.pullLaneSource("L"), { placed: 0, total: 0 });
  assert.deepEqual(pulled(fake), []);
});

test("R9 pull: a bare Priority:: is banded by its child value", async () => {
  const { fake, session } = setup(
    [{ uid: "P2", string: "Two", children: [{ uid: "P2a", string: "Priority::", children: [{ uid: "P2b", string: "Low" }] }] }],
    [["P2", "Two", "P2a", "Priority::", 0]],
  );
  assert.deepEqual(await session.pullLaneSource("L"), { placed: 1, total: 1 });
  await fake.flush();
  assert.equal(bandOf(fake, "((P2))"), 1, "Low, from the child");
  assert.deepEqual(fake.props("L").plexus.bands, ["High", "Low"], "no new band");
});

test("R9 pull: a ((uid)) parent pulls the referenced block; a [[page]] parent is skipped", async () => {
  const { fake, session } = setup(
    [
      { uid: "T9", string: "Target nine" },
      { uid: "R", string: "((T9))", children: [{ uid: "R1", string: "Priority:: Low" }] },
      { uid: "Q", string: "[[Some page]]", children: [{ uid: "Q1", string: "Priority:: Low" }] },
    ],
    [["R", "((T9))", "R1", "Priority:: Low", 0], ["Q", "[[Some page]]", "Q1", "Priority:: Low", 0]],
  );
  assert.deepEqual(await session.pullLaneSource("L"), { placed: 1, total: 1 });
  await fake.flush();
  assert.deepEqual(pulled(fake), ["((T9))"]);
});

test("R9 pull: under roam/meta:: the card is the pass-through block's parent", async () => {
  const { fake, session, gq } = setup(
    [{ uid: "G", string: "Grand", children: [{ uid: "M", string: "roam/meta::", children: [{ uid: "M1", string: "Priority:: High" }] }] }],
    [["M", "roam/meta::", "M1", "Priority:: High", 0]],
    [["M", "G"]],
  );
  assert.deepEqual(await session.pullLaneSource("L"), { placed: 1, total: 1 });
  await fake.flush();
  assert.deepEqual(pulled(fake), ["((G))"]);
  assert.equal(gq.calls.length, 1, "one grandparent query");
  assert.equal(bandOf(fake, "((G))"), 0);
});
