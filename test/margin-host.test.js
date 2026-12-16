import test from "node:test";
import assert from "node:assert/strict";
import { createHost } from "../src/host/roam.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createMargin } from "../src/margin/index.js";
import { ANCHOR_PULL } from "../src/margin/read.js";

function setup() {
  const fake = createFakeRoam({ pullMany: true, echoDelay: 1 });
  const page = fake.seedPage({ title: "Essay on tea", uid: "srcPage01", children: [
    { uid: "hl1aaaaaa", string: "^^The leaves are rolled^^" },
    { uid: "webHls001", string: "Highlights", children: [{ uid: "webHl0001", string: "> \"A web quote\"" }] },
  ] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  return { fake, host, page };
}

test("marginPull: one pull_many, aligned with the ids, null for a block that does not exist", () => {
  const { fake, host } = setup();
  fake.pullLog = [];
  const res = host.marginPull("[:db/id :block/uid :block/string]", ["hl1aaaaaa", "noSuchBlk", "webHl0001"]);
  assert.equal(res.length, 3);
  assert.equal(res[0][":block/uid"], "hl1aaaaaa");
  assert.equal(res[1], null);
  assert.equal(res[2][":block/uid"], "webHl0001");
  assert.deepEqual(fake.pullLog.map((e) => e.many), [3]);
  // Entity ids work as well as uids.
  const eid = res[0][":db/id"];
  assert.equal(host.marginPull("[:block/uid]", [eid])[0][":block/uid"], "hl1aaaaaa");
});

test("marginPull: a throwing pull_many falls back to one read each; a read that fails is unknown (undefined)", () => {
  const { fake, host } = setup();
  const pull = fake.api.data.pull;
  fake.api.data.pull_many = () => { throw new Error("bad entity"); };
  fake.api.data.pull = (pattern, entity) => {
    if (Array.isArray(entity) && entity[1] === "boomBlk01") throw new Error("boom");
    return pull(pattern, entity);
  };
  const res = host.marginPull("[:block/uid]", ["hl1aaaaaa", "boomBlk01", "noSuchBlk"]);
  assert.equal(res[0][":block/uid"], "hl1aaaaaa");
  assert.equal(res[1], undefined);
  assert.equal(res[2], null);
  fake.api.data.pull = () => { throw new Error("down"); };
  assert.equal(host.marginPull("[:block/uid]", ["hl1aaaaaa"]), null, "every read failed: the read failed");
});

test("watchMarginSource: one shared pull watch per source, uids only, gone with the last listener", () => {
  const { fake, host } = setup();
  const before = fake.watchCount();
  const offA = host.watchMarginSource({ uid: "webHls001" }, () => {});
  const offB = host.watchMarginSource({ uid: "webHls001" }, () => {});
  assert.equal(fake.watchCount(), before + 1);
  const pattern = fake.watchList().at(-1).pattern;
  assert.doesNotMatch(pattern, /:block\/string|:block\/props/, "no note text in the margin watch");
  assert.match(pattern, /\(limit :block\/children nil\)/);
  offA();
  assert.equal(fake.watchCount(), before + 1);
  offB();
  offB();
  assert.equal(fake.watchCount(), before);
});

test("watchMarginSource: a new child under the source tells every listener", async () => {
  const { fake, host } = setup();
  let a = 0;
  let b = 0;
  const offA = host.watchMarginSource({ uid: "webHls001" }, () => { a += 1; });
  const offB = host.watchMarginSource({ uid: "webHls001" }, () => { b += 1; });
  await host.createBlock({ parentUid: "webHl0001", string: "A margin note" });
  await fake.flush();
  assert.ok(a >= 1 && b >= 1);
  offA();
  offB();
});

test("watchMarginSource: a page the reader already watches is heard through that watch, no new pull watch", () => {
  const { fake, host } = setup();
  const offPage = host.watchPage("Essay on tea", () => {});
  const before = fake.watchCount();
  let told = 0;
  const off = host.watchMarginSource({ uid: "srcPage01", title: "Essay on tea" }, () => { told += 1; });
  assert.equal(fake.watchCount(), before);
  off();
  offPage();
  assert.equal(told, 0);
});

// MFB-4. A clock the test owns: timers run only when the test moves it.
function testTimers() {
  let now = 0;
  let seq = 0;
  const q = new Map();
  return {
    set: (fn, ms) => { seq += 1; q.set(seq, { fn, at: now + ms }); return seq; },
    clear: (id) => { q.delete(id); },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        let next = null;
        for (const [id, t] of q) if (t.at <= end && (!next || t.at < next[1].at)) next = [id, t];
        if (!next) break;
        q.delete(next[0]);
        now = next[1].at;
        next[1].fn();
      }
      now = end;
    },
    pending: () => q.size,
  };
}

test("MFB-4: typing 30 characters into a PDF margin note, a save every 100 ms, costs one full read", async () => {
  const fake = createFakeRoam({ pullMany: true, echoDelay: 1 });
  fake.seedPage({ title: "Essay on tea", uid: "srcPage01", children: [
    { uid: "hl1aaaaaa", string: "^^The leaves are rolled^^", children: [{ uid: "noteA0001", string: "" }] },
    { uid: "hl2aaaaaa", string: "^^Water just off the boil^^" },
  ] });
  // As Roam: every watch pulls again after a transaction and calls back when its result changed.
  fake.roamWatch = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  let heard = 0;
  let full = 0;
  const pull = host.marginPull.bind(host);
  host.marginPull = (pattern, ids) => { if (pattern === ANCHOR_PULL) full += 1; return pull(pattern, ids); };
  const timers = testTimers();
  const frames = [];
  const margin = createMargin({ host, doc: null, win: {}, storage: null, frame: (fn) => frames.push(fn), setTimer: timers.set, clearTimer: timers.clear });
  const runFrames = () => { while (frames.length) frames.shift()(); };
  const anchors = [{ uid: "hl1aaaaaa" }, { uid: "hl2aaaaaa" }];
  // The reader's own page watch: the margin hears the page through it.
  const offPage = host.watchPage("Essay on tea", () => { heard += 1; });
  await margin.read(anchors);
  let last = null;
  const stop = margin.watch(anchors, () => { last = margin.read(anchors); });
  full = 0;
  let text = "";
  for (let i = 0; i < 30; i += 1) {
    text += "t";
    await host.updateString("noteA0001", text);
    await fake.flush();
    runFrames();
    timers.advance(100);
    runFrames();
  }
  const whileTyping = full;
  timers.advance(500);
  runFrames();
  assert.equal(heard, 30, "the reader's page watch heard every save");
  assert.equal(whileTyping, 0, `full reads while typing: ${whileTyping}`);
  assert.equal(full, 1, "one read after the saves stop");
  assert.equal(timers.pending(), 0, "no timer left when nothing is waiting");
  // The picture after the wait is the one a read with no wait gives.
  const kept = await last;
  const fresh = await margin.read(anchors);
  assert.deepEqual(kept.notes, fresh.notes);
  assert.deepEqual([...kept.byAnchor], [...fresh.byAnchor]);
  assert.ok(JSON.stringify(kept.notes).includes("t".repeat(30)), "the typed text is in the picture");
  stop();
  offPage();
});

// LIVE-T2: a link sits under its note, three levels below the highlights block. Live, Cmd+Z took a link back and the
// note kept its chip, so a relink to the same highlight, a rename and the chip's × all did nothing.
test("watchMarginSource: a link removed under a note (third level) tells the listener", async () => {
  const { fake, host } = setup();
  await host.createBlock({ parentUid: "webHl0001", string: "", uid: "webNote01" });
  await host.createBlock({ parentUid: "webNote01", string: "about:: ((hl1aaaaaa))", uid: "webLink01" });
  await fake.flush();
  fake.roamWatch = true; // Roam's own watch: the pull keeps only the levels the pattern names
  let told = 0;
  const off = host.watchMarginSource({ uid: "webHls001" }, () => { told += 1; });
  await fake.api.data.block.delete({ block: { uid: "webLink01" } });
  await fake.flush();
  assert.ok(told >= 1, "the link's removal reaches the margin");
  off();
});
