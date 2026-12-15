import assert from "node:assert/strict";
import test from "node:test";

import { loadProbe } from "./fixtures/stress-probe-vm.js";

// run a gesture whose frame timestamps are the given gaps (ms) after a start frame; returns frames from take()
function gesture(p, gaps) {
  p.api.arm({ content: false });
  let ts = p.clock.t;
  p.frame(ts); // first frame starts the interval list
  for (const g of gaps) { ts += g; p.frame(ts); }
  return p.api.take().frames;
}

test("B1-2: the probe is version 3 and calibrates the display frame time from 30 animation frame gaps", async () => {
  const p = loadProbe();
  assert.equal(p.installed.v, 3);
  const pending = p.api.calibrate();
  let ts = 5000;
  p.frame(ts);
  for (let i = 0; i < 31; i++) { ts += i === 7 ? 9 : 4.2; p.frame(ts); }
  assert.equal(await pending, 4.2);
  assert.equal(p.api.frameMs, 4.2);
});

test("B1-2: frames gain display-relative counts: over1, over2, over4 and hitch ms per second", async () => {
  const p = loadProbe();
  p.api.frameMs = 4;
  // 4 ms frames, one 7 ms (over 1.5 frames = 6), one 12 ms (over 2.5 = 10), one 20 ms (over 4.5 = 18)
  const fr = gesture(p, [4, 4, 7, 4, 12, 4, 20, 4]);
  assert.equal(fr.frameMs, 4);
  assert.equal(fr.frameSrc, "calibrated");
  assert.equal(fr.over1, 3);
  assert.equal(fr.over2, 2);
  assert.equal(fr.over4, 1);
  // hitch = (7-6) + (12-6) + (20-6) = 21 ms
  assert.equal(fr.hitch, 21);
  assert.ok(fr.hitchPerS > 0 && Number.isFinite(fr.hitchPerS));
  // the old fields stay
  for (const k of ["n", "p50", "p95", "p99", "max", "over34", "over50", "over100"]) assert.ok(k in fr, k);
  assert.equal(fr.max, 20);
  assert.equal(fr.over34, 0, "a 20 ms frame is invisible to the old counts");
});

test("B1-2: a run of 12 ms frames shows up as hitch although it never crosses 34 ms", () => {
  const p = loadProbe();
  p.api.frameMs = 4.17;
  const fr = gesture(p, Array(31).fill(12)); // take() drops the first interval
  assert.equal(fr.over34, 0);
  assert.equal(fr.over2, 30);
  assert.ok(fr.hitch > 30 * (12 - 1.5 * 4.17) - 1);
});

test("B1-2: without a calibration the probe estimates the frame time from its own intervals", () => {
  const p = loadProbe();
  const fr = gesture(p, [4.2, 4.2, 4.2, 4.2, 4.2, 4.2, 4.2, 4.2, 4.2, 30]);
  assert.equal(fr.frameSrc, "estimate");
  assert.equal(fr.frameMs, 4.2);
  assert.equal(fr.over4, 1);
});

test("B1-2: ab.mjs compares hitch per second and frames over 2.5 display frames, report.mjs prints hitch per scenario", async () => {
  const { METRICS } = await import("../tools/live/stress/ab.mjs");
  assert.ok(METRICS.includes("frames.hitchPerS") && METRICS.includes("frames.over2"));
  const { buildReport } = await import("../tools/live/stress/report.mjs");
  const line = { run: "r1", at: "2026-12-15T10:00:00Z", label: "base", group: "move", scenario: "wheel-pan", i: 1, n: 1, traced: false, window: { inner: [1200, 877], dpr: 1, hz: 240 },
    stalls: { n: 0, total: 0, worst: 0, list: [] }, frames: { p95: 5, max: 20, hitchPerS: 37.5, over2: 9 }, owner: { plexus: 0, roam: 0, other: {}, render: 0, unattributed: 0 } };
  const md = buildReport({ outDir: "/nonexistent", label: "base", lines: [line], noise: [], budgets: { targets: {}, scenarios: {} } });
  assert.ok(md.includes("hitch ms per s"));
  assert.ok(md.includes("37.5 / 9"));
});
