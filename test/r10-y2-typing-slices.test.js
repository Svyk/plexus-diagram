// R10 Y2 item 10: a typed library search never runs all its graph queries in one task. A counted fake: every Roam query
// costs 300 ms on the panel's clock, and the test counts the queries that run between two event-loop turns. The live
// 3.58/3.59 check saw 2.2-2.5 s long tasks typing "arrow" with every type on: all the queries in one task.
import assert from "node:assert/strict";
import test from "node:test";

import { createHost } from "../src/host/roam.js";
import { createPanel } from "../src/view/panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

const QUERY_MS = 300;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function mount() {
  const fake = createFakeRoam();
  let clock = 1000;
  let task = 0;
  let ticker = null;
  const turn = () => { task += 1; ticker = setImmediate(turn); };
  turn();
  const perTask = new Map();
  fake.onQuery(/:find/, () => {
    clock += QUERY_MS;
    perTask.set(task, (perTask.get(task) || 0) + 1);
    return [];
  });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "Readwisenotes" });
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const timers = {
    now: () => clock,
    later: (fn, ms) => { const id = setTimeout(fn, Math.min(ms, 5)); return () => clearTimeout(id); },
    frame: () => () => {},
  };
  const panel = createPanel({ doc: stub.document, root, host, timers, on: {} });
  return {
    stub,
    root,
    panel,
    perTask,
    cleanup: () => { clearImmediate(ticker); restore(); },
  };
}

test("Y2-10: typing runs one graph query per task, never the whole search at once", async (t) => {
  const f = mount();
  t.after(f.cleanup);
  f.panel.open("search");
  await wait(20);
  f.perTask.clear();
  const input = f.root.querySelector(".pxd-panel__input");
  for (const text of ["a", "ar", "arr", "arro", "arrow"]) {
    input.value = text;
    f.stub.dispatch(input, "input");
    await wait(1);
  }
  await wait(400);
  const counts = [...f.perTask.values()];
  const total = counts.reduce((a, b) => a + b, 0);
  const worst = Math.max(0, ...counts);
  console.log(`# Y2-10 queries ${total}, longest task ${worst} queries = ${worst * QUERY_MS} ms of query work`);
  assert.ok(total >= 3, "the search asked the graph several times");
  assert.equal(worst, 1, `at most one query per task (was ${worst})`);
});
