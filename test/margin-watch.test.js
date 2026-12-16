import test from "node:test";
import assert from "node:assert/strict";
import { createMargin } from "../src/margin/index.js";
import { createMarginGraph, fakeQueue } from "./fixtures/margin-graph.js";

function fakeDoc() {
  const listeners = new Map();
  return {
    visibilityState: "visible",
    addEventListener: (type, fn) => listeners.set(type, [...(listeners.get(type) || []), fn]),
    removeEventListener: (type, fn) => listeners.set(type, (listeners.get(type) || []).filter((f) => f !== fn)),
    fire: (type) => { for (const fn of listeners.get(type) || []) fn(); },
    count: (type) => (listeners.get(type) || []).length,
  };
}

function setup() {
  const g = createMarginGraph();
  const src = g.page("Essay on bridges", "srcPage01");
  g.add(src, "^^An arch carries load^^", { uid: "hl1aaaaaa" });
  g.add(src, "^^Cables carry tension^^", { uid: "hl2aaaaaa" });
  g.add(g.page("Notes", "notesPg01"), "Stone cannot take tension", { uid: "noteOne01" });
  const sources = [];
  g.host.watchMarginSource = (src2, cb) => {
    const entry = { src: src2, cb, off: 0 };
    sources.push(entry);
    return () => { entry.off += 1; };
  };
  const frames = [];
  const doc = fakeDoc();
  const timers = testTimers();
  const margin = createMargin({ host: g.host, queue: fakeQueue(), passNames: () => [], storage: null, win: {}, doc, frame: (fn) => frames.push(fn), setTimer: timers.set, clearTimer: timers.clear });
  const runFrames = () => { while (frames.length) frames.shift()(); };
  return { g, margin, sources, frames, runFrames, doc, timers };
}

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
const ANCHORS = [{ uid: "hl1aaaaaa" }, { uid: "hl2aaaaaa" }];

test("watch: one source watch on the anchors' parent, read from the last read", async () => {
  const { margin, sources } = setup();
  await margin.read(ANCHORS);
  const stop = margin.watch(ANCHORS, () => {});
  assert.equal(sources.length, 1);
  assert.deepEqual(sources[0].src, { uid: "srcPage01", title: "Essay on bridges" });
  stop();
  stop();
  assert.equal(sources[0].off, 1);
});

test("watch before any read finds the source with one small pull", () => {
  const { g, margin, sources } = setup();
  margin.watch(ANCHORS, () => {});
  assert.equal(g.pulls.length, 1);
  assert.deepEqual(sources[0].src, { uid: "srcPage01", title: "Essay on bridges" });
});

test("our own write, a source change, refresh() and the document becoming visible fire the watch, one call per frame", async () => {
  const { margin, sources, frames, runFrames, doc } = setup();
  await margin.read(ANCHORS);
  const seen = [];
  const stop = margin.watch(ANCHORS, (rev) => seen.push(rev));
  await margin.link({ note: "noteOne01", target: "hl1aaaaaa", label: "supports" });
  sources[0].cb();
  margin.refresh();
  assert.equal(frames.length, 1, "coalesced into one frame");
  runFrames();
  assert.equal(seen.length, 1);
  assert.equal(seen[0], margin.rev);
  doc.visibilityState = "hidden";
  doc.fire("visibilitychange");
  runFrames();
  assert.equal(seen.length, 1, "hidden: nothing");
  doc.visibilityState = "visible";
  doc.fire("visibilitychange");
  runFrames();
  assert.equal(seen.length, 2);
  stop();
  assert.equal(doc.count("visibilitychange"), 0, "the last stop removes the listener");
  margin.refresh();
  runFrames();
  assert.equal(seen.length, 2, "a stopped watch is silent");
});

test("a refused write does not fire the watch; destroy stops every watch", async () => {
  const { margin, sources, frames, runFrames, doc } = setup();
  const seen = [];
  margin.watch(ANCHORS, () => seen.push(1));
  margin.watch(ANCHORS, () => seen.push(2));
  await margin.link({ note: "noteOne01", target: "hl1aaaaaa", label: "a:b" });
  assert.equal(frames.length, 0);
  margin.destroy();
  assert.deepEqual(sources.map((s) => s.off), [1, 1]);
  assert.equal(doc.count("visibilitychange"), 0);
  margin.refresh();
  runFrames();
  assert.deepEqual(seen, []);
});

test("MFB-4: source notices wait for a quiet 500 ms; our own write reads at once and ends the wait", async () => {
  const { margin, sources, frames, runFrames, timers } = setup();
  await margin.read(ANCHORS);
  const seen = [];
  margin.watch(ANCHORS, (rev) => seen.push(rev));
  sources[0].cb();
  timers.advance(300);
  sources[0].cb();
  timers.advance(300);
  assert.equal(frames.length, 0, "saves still arriving: no read yet");
  timers.advance(200);
  runFrames();
  assert.equal(seen.length, 1, "one read after they stop");
  assert.equal(timers.pending(), 0);
  sources[0].cb();
  assert.equal(timers.pending(), 1);
  await margin.link({ note: "noteOne01", target: "hl1aaaaaa", label: "supports" });
  assert.equal(frames.length, 1, "our own write reads at once");
  assert.equal(timers.pending(), 0, "and the waiting notice is covered by it");
  runFrames();
  assert.equal(seen.length, 2);
  timers.advance(1000);
  runFrames();
  assert.equal(seen.length, 2);
});

test("MFB-4: closing with a wait pending runs nothing later and leaves no timer", async () => {
  const { margin, sources, frames, runFrames, timers } = setup();
  await margin.read(ANCHORS);
  const seen = [];
  const stop = margin.watch(ANCHORS, () => seen.push(1));
  margin.watch(ANCHORS, () => seen.push(2));
  sources[0].cb();
  sources[1].cb();
  assert.equal(timers.pending(), 2);
  stop();
  assert.equal(timers.pending(), 1, "the closed watch's wait is gone");
  margin.destroy();
  assert.equal(timers.pending(), 0, "destroy ends the other");
  timers.advance(1000);
  runFrames();
  assert.equal(frames.length, 0);
  assert.deepEqual(seen, []);
});
