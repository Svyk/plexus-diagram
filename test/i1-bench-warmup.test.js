// Speed Wave 7 I1-4: the unrecorded warm-up after a build swap.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { parseArgs as ab } from "../tools/live/stress/ab.mjs";
import { parseArgs as run } from "../tools/live/stress/run.mjs";
import { warmUp } from "../tools/live/stress/lib/warmup.mjs";

const fake = (over = {}) => {
  const calls = [];
  let t = 0;
  const ctx = {
    ensure: async (n) => { calls.push(`ensure ${n}`); },
    findBtns: async (re) => { calls.push(`find ${re.source}`); return [{ x: 5, y: 6, title: "zoom" }]; },
    input: { move: async () => { calls.push("move"); }, down: async () => { calls.push("down"); }, up: async () => { calls.push("up"); } },
    cam: { save: async () => { calls.push("cam save"); }, restore: async () => { calls.push("cam restore"); } },
    quiet: async () => { calls.push("quiet"); },
    sleep: async () => {},
    now: () => (t += 50),
    log: (m) => calls.push(`log ${m}`),
    ...over,
  };
  return { ctx, calls };
};

test("I1-4: --no-warmup is a flag of run.mjs and ab.mjs, off by default", () => {
  assert.equal(run([]).noWarmup, false);
  assert.equal(run(["--no-warmup"]).noWarmup, true);
  assert.equal(ab([]).noWarmup, false);
  assert.equal(ab(["--no-warmup"]).noWarmup, true);
});

test("I1-4: the warm-up opens the board, settles, zooms in and out once, restores the camera, waits for idle and logs its time", async () => {
  const { ctx, calls } = fake();
  const ms = await warmUp(ctx);
  assert.ok(ms > 0);
  assert.equal(calls[0], "ensure board");
  assert.equal(calls.filter((c) => c === "down").length, 2, "one zoom in and one zoom out");
  assert.ok(calls.indexOf("quiet") < calls.indexOf("cam save"));
  assert.ok(calls.lastIndexOf("quiet") > calls.indexOf("cam restore"));
  assert.match(calls[calls.length - 1], /^log warm-up done in \d+ ms$/);
});

test("I1-4: a failing warm-up never throws and still logs", async () => {
  const { ctx, calls } = fake({ ensure: async () => { throw new Error("board gone"); } });
  await warmUp(ctx);
  assert.ok(calls.some((c) => /warm-up stopped: board gone/.test(c)));
  assert.ok(calls.some((c) => /warm-up done in/.test(c)));
});

test("I1-4: the warm-up writes no row: it has no way to (no result or file dependency), and run.mjs calls it before the scenario loop only", () => {
  const warm = readFileSync(new URL("../tools/live/stress/lib/warmup.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(warm, /appendFile|writeFile|resultsFile|lines\.push/);
  const src = readFileSync(new URL("../tools/live/stress/run.mjs", import.meta.url), "utf8");
  const at = src.indexOf("await warmUp(");
  assert.ok(at > 0 && at === src.lastIndexOf("await warmUp("), "one call");
  assert.ok(at < src.indexOf("async function runOne"), "before runOne exists, so before the first measured scenario");
  assert.match(src.slice(at - 120, at), /!a\.noWarmup/);
  const abSrc = readFileSync(new URL("../tools/live/stress/ab.mjs", import.meta.url), "utf8");
  assert.match(abSrc, /a\.noWarmup\) flags\.push\("--no-warmup"\)/);
});
