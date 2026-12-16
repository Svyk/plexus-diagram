// Speed Wave 7, W1-3: the background link read restarts only when a write changed the cards' refs, and an added card
// lets a running read finish (then reads the new card alone) instead of starting it over.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { noteSpeedFlags } from "../src/settings.js";
import { installOwnClock, tick, untilTurns } from "./fixtures/own-clock.js";

afterEach(() => {
  resetSessions();
  noteSpeedFlags(null);
});

function seedCards(fake, n) {
  const children = [];
  for (let i = 0; i < n; i += 1) {
    fake.seedPage({ title: `P${i}`, uid: `page${i}` });
    children.push({ uid: `c${i}`, string: `[[P${i}]]`, props: { plexus: { x: (i % 20) * 300, y: Math.floor(i / 20) * 200, w: 280, h: 160 } } });
  }
  children.push({ uid: "note1", string: "a note", props: { plexus: { x: 0, y: 5000, w: 280, h: 160 } } });
  fake.seedBoard({ uid: "b1", props: { "rf-diagram": { keep: 1 }, plexus: { v: 2 } }, children });
}

test("slow typing: saves of plain text read no ref key and start no link refresh; a save that changes a target does", async () => {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  seedCards(fake, 5);
  fake.seedPage({ title: "Z", uid: "pageZ" });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  await session.idle();
  const s0 = session.linkStats();
  for (const text of ["a note.", "a note. more", "a note. more text", "a note. more text here"]) {
    await session.setString("note1", text);
    await new Promise((r) => setTimeout(r, 30));
  }
  const s1 = session.linkStats();
  assert.equal(s1.keyReads - s0.keyReads, 0, "no ref key read for plain text");
  assert.equal(s1.refreshes - s0.refreshes, 0);
  await session.setString("c2", "[[Z]]");
  await session.idle();
  const s2 = session.linkStats();
  assert.ok(s2.keyReads > s1.keyReads);
  assert.equal(s2.refreshes - s1.refreshes, 1, "the new target restarts the link read once");
});

test("a note card added while the sliced link read runs: the read finishes, then the new card is read alone", async () => {
  const own = installOwnClock();
  const ric = globalThis.requestIdleCallback;
  globalThis.requestIdleCallback = (fn) => setTimeout(() => fn({ timeRemaining: () => 50, didTimeout: false }), 0);
  try {
    const fake = createFakeRoam();
    const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
    seedCards(fake, 200);
    fake.seedPage({ title: "Pnew", uid: "pageNew" });
    const reads = [];
    // Each read costs 10 ms of the virtual clock, so the budget runs the read in parts.
    host.linkRows = (boardEid, eids, targets) => { reads.push(targets.length); own.advance(10); return []; };
    const session = acquireSession("b1", { host, linkDelay: 0 });
    await untilTurns(own, () => reads.length >= 1);
    const sum = () => reads.reduce((a, b) => a + b, 0);
    assert.ok(sum() < 201, `the read is still running (${sum()} of 201)`);
    await session.createCard({ x: 30000, y: 30000, string: "a new note" });
    await tick(5);
    const kept = session.linkStats().jobKept;
    await untilTurns(own, () => sum() >= 202);
    for (let i = 0; i < 10; i += 1) { own.advance(500); await tick(5); }
    assert.equal(kept, 1, "the running read was kept");
    assert.equal(sum(), 202, `rows read for ${sum()} targets: the 201 once, then the new card`);
  } finally {
    globalThis.requestIdleCallback = ric;
    own.restore();
  }
});

test("a page card added while the sliced link read runs still starts the read over (its rows are not a delta)", async () => {
  const own = installOwnClock();
  const ric = globalThis.requestIdleCallback;
  globalThis.requestIdleCallback = (fn) => setTimeout(() => fn({ timeRemaining: () => 50, didTimeout: false }), 0);
  try {
    const fake = createFakeRoam();
    const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
    seedCards(fake, 200);
    fake.seedPage({ title: "Pnew", uid: "pageNew" });
    const reads = [];
    host.linkRows = (boardEid, eids, targets) => { reads.push(targets.length); own.advance(10); return []; };
    const session = acquireSession("b1", { host, linkDelay: 0 });
    await untilTurns(own, () => reads.length >= 1);
    await session.createCard({ x: 30000, y: 30000, string: "[[Pnew]]" });
    await tick(5);
    assert.equal(session.linkStats().jobKept, 0);
  } finally {
    globalThis.requestIdleCallback = ric;
    own.restore();
  }
});
