// R7 A5: the tile's section count read uses the limit form; a bare :block/children pull stops at 1,000 in Roam.
import test from "node:test";
import assert from "node:assert/strict";
import { createAtlasIndex } from "../src/model/atlas-index.js";
import { createHost } from "../src/host/roam.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

function manualTimers() {
  const queue = [];
  return {
    idle(fn) { const job = { fn, live: true }; queue.push(job); return () => { job.live = false; }; },
    task(fn) { return this.idle(fn); },
    runAll(max = 5000) { let n = 0; while (queue.length && n < max) { const j = queue.shift(); if (j.live) j.fn(); n += 1; } return n; },
  };
}

test("A5: a section of 1,001 cards counts 1,001 on the tile", async () => {
  const fake = createFakeRoam({ pullMany: true });
  fake.seedPage({ title: "diagram", uid: "diagramPg" });
  const many = Array.from({ length: 1001 }, (_, i) => ({ uid: `big${String(i).padStart(6, "0")}`, string: `Made up ${i}` }));
  fake.seedPage({
    title: "Made Up Big Section",
    uid: "bigSecPg1",
    children: [{
      uid: "bigSecBd1",
      string: "{{[[diagram]]:Big section}}",
      props: { plexus: { v: 2 } },
      children: [{ uid: "bigSect01", string: "Everything", props: { plexus: { type: "section", x: 0, y: 0, w: 900, h: 600 } }, children: many }],
    }],
  });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  assert.equal(host.pullBoardSections(["bigSect01"])[0][":block/children"].length, 1001, "the section read is not capped");
  const timers = manualTimers();
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  const settle = async () => { for (let i = 0; i < 8; i += 1) { timers.runAll(); await flush(); } };
  index.refresh();
  await settle();
  index.ensureMinis(["bigSecBd1"]);
  await settle();
  assert.equal(index.get("bigSecBd1").cards, 1001);
  index.dispose();
});
