// R10 F2: a lane drop plans its write from a fresh read of the card's entity. The watches see only the entity's
// direct Name:: blocks, so a first value added under an empty bare Priority:: fires nothing; the drop must not trust
// the memo there (that added a second value). An idle board still reads nothing.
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

test("R10 F2: a value added under an empty bare Priority:: with no watch firing is read again before a drop", async () => {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.seedPage({ title: "Apollo", uid: "pgApollo", children: [{ uid: "ap1", string: "Priority::" }] });
  fake.seedPage({ title: "Scratch", uid: "pgScratch", children: [{ uid: "ap1a", string: "High" }] });
  fake.seedBoard({ uid: "BRD", props: { plexus: { v: 2 } }, children: [lane([card("p", "[[Apollo]]", 20, 40)]), card("o", "Outside", 900, 0)] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const reads = { n: 0 };
  const many = host.attrKidsMany.bind(host);
  host.attrKidsMany = (refs) => { reads.n += (refs || []).length; return many(refs); };
  const session = acquireSession("BRD", { host, linkDelay: 0 });
  await fake.flush();
  assert.ok(session.board.items.get("p").laneMark?.none, "no value yet");
  // A first child under the bare attribute, synced in from elsewhere: no watch fires.
  fake.quiet("ap1", { children: ["ap1a"] });
  fake.quiet("ap1a", { parent: "ap1", order: 0 });
  fake.clearLog();
  await session.commitMove(["p"], 200, 0);
  await fake.flush();
  assert.deepEqual(fake.writesLog().filter((w) => w[0] === "create"), [], "no second value");
  assert.deepEqual(fake.block("ap1").children, ["ap1a"]);
  assert.equal(fake.block("ap1a").string, "Low", "the new value replaced");
  await new Promise((r) => setTimeout(r, 20));
  await fake.flush();
  const real = Date.now;
  let clock = real();
  Date.now = () => clock;
  try {
    reads.n = 0;
    for (let i = 0; i < 8; i += 1) {
      clock += 500;
      if (i % 2 === 0) await session.commitMove(["o"], 5, 0);
      await fake.flush();
    }
    assert.equal(reads.n, 0, "an idle repaint reads no lane values");
  } finally {
    Date.now = real;
  }
});
