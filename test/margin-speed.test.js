import test from "node:test";
import assert from "node:assert/strict";
import { createMargin } from "../src/margin/index.js";
import { createMarginGraph, fakeQueue } from "./fixtures/margin-graph.js";
import { stopwatch } from "./fixtures/cpu-clock.js";

const BUDGET_MS = process.env.CI ? 20 : 10;

// 300 highlights on one source page; 60 notes elsewhere, each linking three highlights in the three storage forms,
// and 20 child notes under highlights.
function bigGraph() {
  const g = createMarginGraph();
  const src = g.page("A long essay on bridges", "srcPage01");
  const anchors = [];
  for (let i = 0; i < 300; i += 1) {
    const uid = `hl${String(i).padStart(7, "0")}`;
    g.add(src, `^^Span ${i} of the essay on arches and cables^^`, { uid, props: { ":pdf-highlight": { ":content": { ":text": `Span ${i} of the essay` } } } });
    anchors.push({ uid });
  }
  const notes = g.page("Notes on the essay", "notesPg01");
  for (let n = 0; n < 60; n += 1) {
    const a = anchors[(n * 5) % 300].uid;
    const b = anchors[(n * 5 + 1) % 300].uid;
    const c = anchors[(n * 5 + 2) % 300].uid;
    g.tree(notes, [{ s: `Note ${n} on load paths`, uid: `note${String(n).padStart(5, "0")}`, kids: [
      { s: `supports:: ((${a})) ((${b}))` },
      { s: "see also::", kids: [{ s: `((${c}))` }] },
      { s: "roam/meta::", kids: [{ s: `about:: ((${a}))` }] },
      { s: "a sub point" },
    ] }]);
  }
  for (let k = 0; k < 20; k += 1) g.add(anchors[k * 15].uid, `A child note ${k}`);
  return { g, anchors };
}

test("read: 300 anchors with 60 linked notes take under 10 ms of our own code after the first read, in three pulls", async () => {
  const { g, anchors } = bigGraph();
  // The graph's own pull evaluator is test code: answers are taken once and replayed, so the clock times our code.
  const memo = new Map();
  const live = g.host.marginPull;
  g.host.marginPull = (pattern, ids) => {
    const key = `${pattern}\n${ids.join(",")}`;
    if (!memo.has(key)) memo.set(key, live(pattern, ids));
    return memo.get(key);
  };
  const margin = createMargin({ host: g.host, queue: fakeQueue(), passNames: () => new Set(["roam/meta"]), storage: null, win: {}, doc: null, frame: (fn) => fn() });
  const first = await margin.read(anchors);
  assert.equal(first.notes.length, 80);
  // The second read asks by entity id (learned from the first); from the third on the replay answers.
  await margin.read(anchors);
  g.pulls.length = 0;
  await margin.read(anchors);
  assert.deepEqual(g.pulls, [], "the replay answered the third read");
  let best = Infinity;
  for (let i = 0; i < 5; i += 1) {
    const stop = stopwatch();
    const m = await margin.read(anchors);
    best = Math.min(best, stop());
    assert.equal(m.notes.length, 80);
  }
  assert.ok(best < BUDGET_MS, `read took ${best.toFixed(2)} ms (budget ${BUDGET_MS})`);
  // Pull count: anchors, notes found through references, existence of outside targets (none here).
  memo.clear();
  g.host.marginPull = (...args) => live(...args);
  g.pulls.length = 0;
  await margin.read(anchors);
  assert.equal(g.pulls.length, 2);
  assert.equal(g.pulls[0].n, 300);
  assert.equal(g.pulls[1].n, 60);
});
