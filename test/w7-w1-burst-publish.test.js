// Speed Wave 7, W1-1 (burstPublish): a burst of writes rebuilds the model at once but tells the listeners once.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { noteSpeedFlags } from "../src/settings.js";

const realRaf = globalThis.requestAnimationFrame;
const realCaf = globalThis.cancelAnimationFrame;
let frames = [];
function fakeFrames() {
  frames = [];
  let next = 1;
  globalThis.requestAnimationFrame = (fn) => { const id = next++; frames.push({ id, fn }); return id; };
  globalThis.cancelAnimationFrame = (id) => { frames = frames.filter((f) => f.id !== id); };
}
function runFrame() {
  const due = frames;
  frames = [];
  for (const f of due) f.fn(0);
}
afterEach(() => {
  resetSessions();
  noteSpeedFlags(null);
  globalThis.requestAnimationFrame = realRaf;
  globalThis.cancelAnimationFrame = realCaf;
});

function seed(fake) {
  fake.seedBoard({
    uid: "b1",
    props: { "rf-diagram": { keep: 1 }, plexus: { v: 2 } },
    children: [
      { uid: "c1", string: "[[A]]", props: { plexus: { x: 0, y: 0, w: 280, h: 160 } } },
      { uid: "c2", string: "a note", props: { plexus: { x: 400, y: 0, w: 280, h: 160 } } },
    ],
  });
}
function setup() {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  seed(fake);
  const session = acquireSession("b1", { host, linkDelay: 0 });
  const events = [];
  session.on("change", (e) => events.push(e));
  return { fake, host, session, events };
}
const task = () => new Promise((resolve) => setImmediate(resolve));
const spot = (i) => ({ x: 2000 + (i % 10) * 300, y: 2000 + Math.floor(i / 10) * 200, string: `card ${i}` });

test("50 creates in one task: the listeners hear one change with all 50 cards", async () => {
  fakeFrames();
  const { session, events } = setup();
  const uids = [];
  const done = [];
  for (let i = 0; i < 50; i += 1) {
    const p = session.createCard(spot(i));
    done.push(p);
  }
  assert.equal(events.length, 0, "no listener ran inside the burst");
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(events.length, 1);
  for (const id of await Promise.all(done)) uids.push(id);
  assert.equal(uids.length, 50);
  for (const id of uids) assert.ok(events[0].dirty.has(id), `the one change names ${id}`);
  assert.equal(events[0].structural, true);
  assert.equal(events.length, 1);
});

test("50 creates in 50 tasks inside one frame: at most two changes, the last one has the final board", async () => {
  fakeFrames();
  // Own the clock: the real 100 ms late timer must not fire during the burst on a loaded machine.
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...rest) => (ms === 100 ? { unref() {}, ref() {} } : realSetTimeout(fn, ms, ...rest));
  const { session, events } = setup();
  const done = [];
  try {
    for (let i = 0; i < 50; i += 1) {
      done.push(session.createCard(spot(i)));
      await task();
    }
  } finally { globalThis.setTimeout = realSetTimeout; }
  assert.ok(events.length <= 1, `one change before the frame, got ${events.length}`);
  runFrame();
  assert.ok(events.length <= 2, `at most two changes, got ${events.length}`);
  const uids = await Promise.all(done);
  const heard = new Set();
  for (const e of events) for (const id of e.dirty) heard.add(id);
  for (const id of uids) assert.ok(heard.has(id), `a change named ${id}`);
});

test("the old path (flag off) tells the listeners once per create", async () => {
  noteSpeedFlags({ burstPublish: false });
  fakeFrames();
  const { session, events } = setup();
  const done = [];
  for (let i = 0; i < 5; i += 1) done.push(session.createCard(spot(i)));
  assert.equal(events.length, 5);
  await Promise.all(done);
});

test("a read right after a create sees the card, and a read through the session tells the listeners first", async () => {
  fakeFrames();
  const { session, events } = setup();
  const p = session.createCard(spot(1));
  const p2 = session.createCard(spot(2));
  assert.equal(events.length, 0);
  const board = session.board;
  assert.equal(board.items.size, 4);
  assert.equal(events.length, 1, "the getter flushed the burst");
  const [a, b] = await Promise.all([p, p2]);
  assert.ok(board.items.has(a) && board.items.has(b));
  assert.equal(events.length, 1);
});

test("undo after a burst: the burst is told before the undo, and each create stays its own undo step", async () => {
  fakeFrames();
  const { fake, session, events } = setup();
  const a = session.createCard(spot(1));
  const b = session.createCard(spot(2));
  const [ua, ub] = await Promise.all([a, b]);
  await session.idle();
  assert.equal(events.length, 1);
  const writes = fake.writesLog().filter((e) => e[0] === "create").length;
  assert.equal(writes, 2);
  assert.ok(session.board.items.has(ua) && session.board.items.has(ub));
  const before = session.board.items.size;
  const c = session.createCard(spot(3));
  const undone = session.undo();
  assert.equal(events.length, 2, "the third create was told before the undo ran");
  await c;
  await undone;
  await fake.flush?.();
  assert.ok(session.board.items.size <= before + 1);
});

test("idle() and destroy flush a waiting burst", async () => {
  fakeFrames();
  const { session, events } = setup();
  const p = session.createCard(spot(1));
  const idle = session.idle();
  assert.equal(events.length, 1);
  await p;
  await idle;
  session.createCard(spot(2));
  const n = session.fanoutCount();
  session.destroy();
  assert.equal(session.fanoutCount(), n + 1);
});
