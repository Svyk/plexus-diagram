// W7 Z1-3 (speed flag coverOncePerSettle): a rail zoom step paints the hand-off cover once, at the next frame, not in
// the settle task that attached the shells, and not again for each queue change inside the settle.
import assert from "node:assert/strict";
import { test } from "node:test";

import { mountBig, tick } from "./fixtures/big-mount.js";

// From the overview canvas into the map tier with the shells still to build (no prebuild, 12 ms a card body): the
// hand-back from the canvas queues the in-view cards, and the cover stands in for them while the pump builds.
async function railSteps(flags) {
  const m = mountBig({ x: 300, y: 20, zoom: 0.15 }, { flags: { canvasPrebuild: false, ...flags }, renderMs: 12 });
  const steps = [];
  try {
    await m.pump(300); await m.settle(); await tick(200); await m.pump(100);
    const draws = () => m.view.underlayStats().draws;
    for (const dir of ["in", "in", "in", "in", "in", "in", "out", "out"]) {
      const btn = m.view.root.querySelector(dir === "in" ? ".pxd-rail__zoom-in" : ".pxd-rail__zoom-out");
      const d0 = draws();
      m.stub.dispatch(btn, "click", {});
      for (let i = 0; i < 4; i += 1) m.stub.flushFrames();
      const burst = draws() - d0;
      const d1 = draws();
      await tick(130);
      // The settle task alone (its timer and the frame parts it runs in that turn): what the next frame shows.
      m.stub.flushTimers();
      const inTask = draws() - d1;
      const afterTask = m.view.paintAudit();
      for (let i = 0; i < 8; i += 1) { m.stub.flushFrames(); m.stub.flushTimers(); m.stub.flushIdle(); await tick(16); }
      steps.push({ dir, lod: m.view.state().lod, burst, inTask, settle: draws() - d1, missingAfterTask: afterTask.missing, missing: m.view.paintAudit().missing });
    }
  } finally { m.done(); }
  return steps;
}

test("Z1-3 coverOncePerSettle: one cover paint per rail step's settle, none in the settle task", async () => {
  const on = await railSteps({});
  const off = await railSteps({ coverOncePerSettle: false });
  const show = (s) => s.map((x) => `${x.dir}:${x.lod} b${x.burst} t${x.inTask} s${x.settle}`).join(" ");
  assert.ok(on.some((x) => x.lod === "map"), `the steps reach the map tier: ${show(on)}`);
  for (const x of on) {
    assert.ok(x.settle <= 1, `at most one cover paint per settle: ${show(on)}`);
    assert.ok(x.burst + x.settle <= 2, `at most two paints per rail step: ${show(on)}`);
    if (x.lod !== "overview") assert.equal(x.inTask, 0, `no cover paint inside the settle task: ${show(on)}`);
    assert.equal(x.missing, 0, `no card shows nothing after the step: ${show(on)}`);
    assert.equal(x.missingAfterTask, 0, `no card shows nothing in the frame after the settle task: ${show(on)}`);
  }
  // The old path paints the cover inside the settle task, and twice on the step that hands back from the canvas.
  assert.ok(off.some((x) => x.lod === "map" && x.inTask > 0), `old: a cover paint in the settle task: ${show(off)}`);
  assert.ok(off.some((x) => x.settle >= 2), `old: two cover paints in one settle: ${show(off)}`);
});
