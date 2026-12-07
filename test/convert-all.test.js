import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { convertWrites, createPacer, planConvertAll, planConvertOne } from "../src/model/convert-all.js";

afterEach(() => resetSessions());

// ---- fixtures: each is converted for real and must write exactly the planned count ----

const node = (id, blockUid, x, y, extra = {}) => ({ id, blockUid, data: { position: { x, y }, width: 120, height: 60, ...extra.data }, ...(extra.parentId ? { parentId: extra.parentId } : {}) });
const group = (id, blockUid, x, y, parentId) => ({ id, blockUid, data: { position: { x, y }, width: 500, height: 400, type: "group" }, ...(parentId ? { parentId } : {}) });

const FIXTURES = {
  nativeNested(fake) {
    fake.seedBoard({
      uid: "b1",
      children: [
        { uid: "a", string: "[[A]]" }, { uid: "b", string: "[[B]]" }, { uid: "g", string: "Group" },
        { uid: "g2", string: "Inner group" }, { uid: "in", string: "[[Inner]]" }, { uid: "deep", string: "deep card" },
      ],
      diagram: {
        nodes: [
          node(1, "a", 0, 0), node(2, "b", 300, 100), group(3, "g", 0, 300), group(5, "g2", 20, 40, 3),
          node(4, "in", 20, 40, { parentId: 3 }), node(6, "deep", 10, 10, { parentId: 5 }),
        ],
        edges: [{ source: 1, target: 2, data: { label: "leads to" } }, { source: 1, target: 4, data: {} }],
      },
    });
  },
  nativeWithContainer(fake) {
    fake.seedBoard({
      uid: "b1",
      children: [
        { uid: "a", string: "[[A]]" }, { uid: "b", string: "[[B]]" },
        { uid: "conn", string: "Connections", props: { plexus: { type: "edges" } } },
      ],
      diagram: { nodes: [node(1, "a", 0, 0), node(2, "b", 300, 0)], edges: [{ source: 1, target: 2, data: {} }] },
    });
  },
  nativeNoEdges(fake) {
    fake.seedBoard({
      uid: "b1",
      children: [{ uid: "a", string: "[[A]]" }, { uid: "b", string: "[[B]]" }],
      diagram: { nodes: [node(1, "a", 0, 0), node(2, "b", 300, 0)], edges: [] },
    });
  },
  v06(fake) {
    fake.seedPage({
      title: "plexus-diagram/metadata",
      children: [{ string: "enhanced::", children: [{ uid: "entry1", string: "b1", children: [
        { string: "node c1", children: [{ string: "pos:: 10,10" }, { string: "size:: 280,160" }] },
        { string: "node c2", children: [{ string: "pos:: 700,20" }] },
        { string: "edge c1->c2", children: [{ string: "label:: causes" }] },
        { string: "section s-old", children: [{ string: "pos:: 0,0" }, { string: "size:: 400,300" }, { string: "title:: Group" }] },
      ] }] }],
    });
    fake.seedBoard({ uid: "b1", props: { "rf-diagram": { keep: 1 } }, children: [{ uid: "c1", string: "[[A]]" }, { uid: "c2", string: "[[B]]" }] });
  },
  empty(fake) {
    fake.seedBoard({ uid: "b1", children: [{ uid: "c1", string: "a card" }, { uid: "c2", string: "another" }] });
  },
  kept(fake) {
    fake.seedBoard({
      uid: "b1",
      props: { plexus: { native: false } },
      children: [{ uid: "c1", string: "a card", props: { plexus: { x: 10, y: 20 } } }],
    });
  },
};

async function convertCase(name, { settings = null, closed = false, virtual = false } = {}) {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  FIXTURES[name](fake);
  if (closed) await host.setOpen("b1", false);
  const collapseOutline = settings?.["collapse-outline"] !== false;
  const planned = planConvertOne(host, "b1", { collapseOutline, virtual });
  const session = acquireSession("b1", { host, settings, linkDelay: 0, ...(virtual ? { virtual: true } : {}) });
  fake.clearLog();
  const res = await session.enhance();
  const performed = fake.writesLog().length;
  session.release?.();
  return { planned, res, performed, fake };
}

for (const [name, kind] of [
  ["nativeNested", "native"], ["nativeWithContainer", "native"], ["nativeNoEdges", "native"],
  ["v06", "v06"], ["empty", "empty"], ["kept", "kept"],
]) {
  test(`convert count equals the writes enhance performs: ${name}`, async () => {
    for (const opts of [{}, { settings: { "collapse-outline": false } }, { closed: true }]) {
      resetSessions();
      const { planned, res, performed } = await convertCase(name, opts);
      assert.equal(res.enhanced, true, `${name} ${JSON.stringify(opts)}`);
      assert.equal(planned.kind, kind);
      assert.equal(planned.writes, performed, `${name} ${JSON.stringify(opts)}: planned ${planned.writes}, performed ${performed}`);
    }
  });
}

test("convert count for a board already open as a virtual Plexus board: marker plus fold", async () => {
  for (const opts of [{ virtual: true }, { virtual: true, settings: { "collapse-outline": false } }]) {
    resetSessions();
    const { planned, res, performed } = await convertCase("empty", opts);
    assert.equal(res.kind, "virtual");
    assert.equal(planned.kind, "virtual");
    assert.equal(planned.writes, performed);
  }
});

test("the nested fixture exercises every term: nested section move, member layouts, a new Connections container", async () => {
  const { planned } = await convertCase("nativeNested", { settings: { "collapse-outline": false } });
  const p = planned.plan;
  assert.ok(p.sections.some((s) => s.parent), "a nested section");
  assert.ok(p.memberLayouts.length > 0);
  assert.equal(p.edges.length, 2);
  const { planned: withConn } = await convertCase("nativeWithContainer");
  assert.equal(withConn.writes, convertWrites({ kind: "native", plan: withConn.plan, containerUid: "conn", collapse: true }));
  assert.equal(withConn.writes, 2 + 1 + 1 + 1, "two item layouts, one arrow, the marker, the fold; no container create");
});

test("planConvertOne returns null for v2, restored and missing boards", () => {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "v2brd", props: { plexus: { v: 2 } }, children: [] });
  fake.seedBoard({ uid: "rest1", props: { plexus: { v: 2, native: true } }, children: [] });
  assert.equal(planConvertOne(host, "v2brd"), null);
  assert.equal(planConvertOne(host, "rest1"), null);
  assert.equal(planConvertOne(host, "missing01"), null);
});

test("convertWrites counts each term of executeImport", () => {
  const plan = {
    sections: [{ uid: "s1", members: ["m1", "m2"], parent: null }, { uid: "s2", members: ["m3"], parent: "s1" }],
    memberLayouts: [{ uid: "m1" }, { uid: "m3" }],
    itemLayouts: [{ uid: "i1" }, { uid: "i2" }],
    edges: [{}, {}, {}],
    markMigratedUid: "entry1",
  };
  // s1 1 + s2 1 + nested 1; members 2 + 1 + 2; items 2; edges 3 + container 1; migrated 1; marker 1; fold 1
  assert.equal(convertWrites({ kind: "native", plan, collapse: true }), 17);
  assert.equal(convertWrites({ kind: "native", plan, containerUid: "conn", collapse: false }), 15);
  assert.equal(convertWrites({ kind: "empty", plan: { sections: [], memberLayouts: [], itemLayouts: [], edges: [] }, collapse: true }), 2);
  assert.equal(convertWrites({ kind: "kept", collapse: true }), 1);
  assert.equal(convertWrites({ kind: "virtual", collapse: true }), 2);
  assert.equal(convertWrites({ kind: "virtual", collapse: false }), 1);
});

// ---- planner ----

test("planConvertAll plans every not-v2, not-restored diagram one at a time and yields between them", async () => {
  const entries = [
    { uid: "a1", kind: "roam" }, { uid: "p1", kind: "plexus" }, { uid: "r1", kind: "roam", restored: true },
    { uid: "a2", kind: "native" }, { uid: "a3", kind: "empty" }, { uid: "gone1", kind: "roam" }, { uid: "bad1", kind: "roam" },
  ];
  const order = [];
  const planFor = async (e) => {
    order.push(`plan:${e.uid}`);
    if (e.uid === "gone1") return null;
    if (e.uid === "bad1") throw new Error("read failed");
    return { kind: e.uid === "a3" ? "empty" : "native", writes: e.uid === "a3" ? 2 : 10 };
  };
  const yieldNow = async () => { order.push("yield"); };
  const res = await planConvertAll({ entries, planFor, yieldNow });
  assert.deepEqual(res.items, [{ uid: "a1", writes: 10, kind: "native" }, { uid: "a2", writes: 10, kind: "native" }, { uid: "a3", writes: 2, kind: "empty" }]);
  assert.equal(res.writes, 22);
  assert.deepEqual(res.skipped, [{ uid: "r1", reason: "restored" }, { uid: "bad1", reason: "unreadable" }]);
  assert.deepEqual(order, ["plan:a1", "yield", "plan:a2", "yield", "plan:a3", "yield", "plan:gone1", "yield", "plan:bad1"]);
});

test("planConvertAll with a clock yields only once a slice has run 8 ms", async () => {
  let t = 0;
  const entries = Array.from({ length: 6 }, (_, i) => ({ uid: `d${i}`, kind: "roam" }));
  let yields = 0;
  const res = await planConvertAll({
    entries,
    planFor: (e) => { t += 3; return { kind: "native", writes: 1 }; },
    yieldNow: async () => { yields += 1; },
    now: () => t,
  });
  assert.equal(res.items.length, 6);
  assert.equal(yields, 1, "3 + 3 + 3 >= 8 ms: one yield after the third plan; the last three fit in the next slice");
});

// ---- pacer ----

function fakeClock() {
  let t = 0;
  const sleeps = [];
  return { now: () => t, sleep: async (ms) => { sleeps.push(ms); t += ms; }, sleeps, advance: (ms) => { t += ms; } };
}

test("the pacer lets a full bucket through at once, then waits for the refill", async () => {
  const c = fakeClock();
  const pacer = createPacer({ perMinute: 600, now: c.now, sleep: c.sleep });
  await pacer.take(400);
  await pacer.take(200);
  assert.deepEqual(c.sleeps, [], "600 writes fit the first minute");
  await pacer.take(100);
  assert.equal(c.now(), 10000, "100 writes at 600 a minute is 10 s");
  c.advance(60000);
  await pacer.take(600);
  assert.equal(c.sleeps.length, 1, "the bucket refilled while idle, capped at 600");
});

test("a diagram larger than the bucket waits for a full bucket, runs, and leaves a debt", async () => {
  const c = fakeClock();
  const pacer = createPacer({ perMinute: 600, now: c.now, sleep: c.sleep });
  await pacer.take(300);
  await pacer.take(900);
  assert.equal(c.now(), 30000, "waited until the bucket was full again (300 back in 30 s)");
  await pacer.take(60);
  assert.equal(c.now(), 30000 + 36000, "the debt of 300 plus these 60 is 360 writes: 36 s at 10 a second");
});

test("pacer takes run in call order", async () => {
  const c = fakeClock();
  const pacer = createPacer({ perMinute: 60, now: c.now, sleep: c.sleep });
  const done = [];
  await Promise.all([pacer.take(60).then(() => done.push(1)), pacer.take(30).then(() => done.push(2)), pacer.take(1).then(() => done.push(3))]);
  assert.deepEqual(done, [1, 2, 3]);
  assert.equal(c.now(), 31000);
});

// ---- A1: a failed write is never reported as converted ----

test("A1: enhance reports write-failed on every path when its write fails, and enhanced when it does not", async () => {
  for (const [name, virtual, kind] of [["nativeNested", false, "native"], ["kept", false, "kept"], ["empty", true, "virtual"]]) {
    for (const fail of [true, false]) {
      resetSessions();
      const fake = createFakeRoam();
      const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
      FIXTURES[name](fake);
      const session = acquireSession("b1", { host, settings: null, linkDelay: 0, ...(virtual ? { virtual: true } : {}) });
      if (fail) fake.failNext = 1000;
      const res = await session.enhance();
      fake.failNext = 0;
      session.release();
      if (fail) assert.deepEqual(res, { enhanced: false, reason: "write-failed" }, `${name}: failed write`);
      else {
        assert.equal(res.enhanced, true, `${name}: clean`);
        assert.equal(res.kind, kind);
      }
    }
  }
});
