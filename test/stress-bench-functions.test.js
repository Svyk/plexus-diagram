import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";

import { analyseFunctions, analyseFunctionsFromEvents, formatFunctions, rowSlice } from "../tools/live/stress/lib/trace-functions.mjs";
import { traceCategories } from "../tools/live/stress/lib/trace.mjs";
import { parseArgs as parseFnArgs } from "../tools/live/stress/functions.mjs";
import { parseArgs as parseRunArgs } from "../tools/live/stress/run.mjs";
import { buildReport } from "../tools/live/stress/report.mjs";

// A small synthetic trace: one main thread, one 100 ms task, a script event with a Layout nested in it, and a CPU profile
//   root > renderBadges (plexus) > paintTitles (plexus) > elementFromPoint (native)
//   root > onTick (another extension) > trim (that extension's core-js polyfill)
//   root > (idle)
const cf = (functionName, url, scriptId, lineNumber) => ({ functionName, url, scriptId, lineNumber, columnNumber: 0 });
function syntheticTrace() {
  const nodes = [
    { id: 1, callFrame: cf("(root)", "", 0, 0) },
    { id: 2, parent: 1, callFrame: cf("renderBadges", "blob:https://x/plx000", 10, 100) },
    { id: 3, parent: 2, callFrame: cf("paintTitles", "blob:https://x/plx000", 10, 200) },
    { id: 4, parent: 3, callFrame: cf("elementFromPoint", "", 0, 0) },
    { id: 6, parent: 1, callFrame: cf("onTick", "blob:https://x/ext111", 11, 30) },
    { id: 7, parent: 6, callFrame: cf("trim", "blob:https://x/poly22", 12, 5) },
    { id: 8, parent: 1, callFrame: cf("(idle)", "", 0, 0) },
  ];
  const samples = [...Array(10).fill(3), ...Array(20).fill(4), ...Array(8).fill(7), ...Array(2).fill(2), ...Array(5).fill(8)];
  const main = { pid: 1, tid: 1 };
  return [
    { ph: "M", name: "thread_name", pid: 1, tid: 1, args: { name: "CrRendererMain" } },
    { ph: "R", name: "pxd-stress-trace", ts: 0, ...main },
    { ph: "X", name: "RunTask", ts: 1000, dur: 100000, ...main },
    { ph: "X", name: "FunctionCall", ts: 1000, dur: 90000, ...main },
    { ph: "X", name: "Layout", ts: 20000, dur: 10000, ...main },
    { ph: "X", name: "UpdateLayoutTree", ts: 95000, dur: 3000, ...main },
    { ph: "P", name: "Profile", id: "0x1", ts: 1000, ...main, args: { data: { startTime: 1000 } } },
    { ph: "P", name: "ProfileChunk", id: "0x1", ts: 2000, pid: 1, tid: 2, args: { data: { cpuProfile: { nodes, samples }, timeDeltas: samples.map(() => 1000) } } },
  ];
}
const names = { "blob:https://x/ext111": { name: "Better Tasks" }, "blob:https://x/poly22": { name: "Better Tasks" } };

test("B1-5: self time charges a native leaf to its first script caller and finds the Plexus script", () => {
  const r = analyseFunctionsFromEvents(syntheticTrace(), { names });
  assert.equal(r.plexusUrl, "blob:https://x/plx000");
  assert.equal(r.busyMs, 40, "idle samples are not busy time");
  const by = Object.fromEntries(r.self.map((x) => [x.key, x]));
  assert.equal(by["[elementFromPoint] < paintTitles:200"].ms, 20);
  assert.equal(by["[elementFromPoint] < paintTitles:200"].native, true);
  assert.equal(by["[elementFromPoint] < paintTitles:200"].owner, "plexus");
  assert.equal(by["paintTitles:200"].ms, 10);
  assert.equal(r.self[0].key, "[elementFromPoint] < paintTitles:200", "sorted by time");
  assert.deepEqual(r.owner, { plexus: 32, roam: 0, other: 8, native: 0 });
});

test("B1-5: inclusive time of Plexus functions counts a function once per sample, with its own share", () => {
  const r = analyseFunctionsFromEvents(syntheticTrace(), { names });
  const by = Object.fromEntries(r.plexus.map((x) => [x.fn, x]));
  assert.equal(by.renderBadges.ms, 32);
  assert.equal(by.renderBadges.selfMs, 2);
  assert.equal(by.paintTitles.ms, 30);
  assert.equal(by.paintTitles.selfMs, 10);
  assert.equal(r.plexus.some((x) => x.fn === "onTick"), false, "other scripts are not Plexus functions");
});

test("B1-5: forced style and layout are counted under script only, grouped by the sampled stack", () => {
  const r = analyseFunctionsFromEvents(syntheticTrace(), { names });
  assert.equal(r.forced.totalMs, 10, "the UpdateLayoutTree outside a script event is not forced");
  assert.equal(r.forced.rows.length, 1);
  assert.equal(r.forced.rows[0].key, "paintTitles:200 < renderBadges:100");
  assert.equal(r.forced.rows[0].native, "elementFromPoint");
  assert.equal(r.forced.rows[0].n, 1);
});

test("B1-5: the heaviest stacks through a named function, in long tasks or in every sample", () => {
  const r = analyseFunctionsFromEvents(syntheticTrace(), { names, fn: "paintTitles" });
  assert.equal(r.stacks.totalMs, 30);
  assert.equal(r.stacks.rows[0].stack, "elementFromPoint < paintTitles:200 < renderBadges:100");
  assert.equal(r.stacks.rows[0].ms, 20);
  const none = analyseFunctionsFromEvents(syntheticTrace(), { names, fn: "paintTitles", longMs: 500 });
  assert.equal(none.stacks.totalMs, 0, "no task is that long");
  const all = analyseFunctionsFromEvents(syntheticTrace(), { names, fn: "paintTitles", longMs: 500, scope: "all" });
  assert.equal(all.stacks.totalMs, 30);
});

test("B1-5: time in a replaced built-in of another extension is charged to its caller", () => {
  const r = analyseFunctionsFromEvents(syntheticTrace(), { names });
  assert.equal(r.builtins.totalMs, 8);
  assert.deepEqual(r.builtins.byFn, [{ fn: "trim", ms: 8 }]);
  assert.equal(r.builtins.byCaller.length, 1);
  assert.equal(r.builtins.byCaller[0].owner, "Better Tasks");
  assert.match(r.builtins.byCaller[0].caller, /^onTick@/);
  // a trim inside the Plexus script is Plexus's own call, not a replaced built-in
  const ev = syntheticTrace();
  const chunk = ev.find((e) => e.name === "ProfileChunk");
  chunk.args.data.cpuProfile.nodes.find((n) => n.id === 7).callFrame.url = "blob:https://x/plx000";
  assert.equal(analyseFunctionsFromEvents(ev, { names }).builtins.totalMs, 0);
});

test("B1-5: analyseFunctions reads a gzip trace file and rowSlice keeps the row small", async () => {
  const dir = mkdtempSync(join(tmpdir(), "trfn-"));
  try {
    const file = join(dir, "t.json.gz");
    writeFileSync(file, gzipSync(JSON.stringify({ traceEvents: syntheticTrace() })));
    const r = await analyseFunctions(file, { names, top: 1 });
    assert.equal(r.self.length, 1);
    assert.equal(r.plexus.length, 1);
    const row = rowSlice(await analyseFunctions(file, { names }), 25);
    assert.deepEqual(Object.keys(row).sort(), ["builtins", "busyMs", "forced", "owner", "plexus", "plexusUrl6", "self"]);
    assert.ok(JSON.stringify(row).length < 3000);
    assert.match(formatFunctions(r), /-- \(e\) replaced built-ins/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("B1-5: a trace without a CPU profile gives empty tables, not an error", () => {
  const ev = syntheticTrace().filter((e) => e.name !== "ProfileChunk" && e.name !== "Profile");
  const r = analyseFunctionsFromEvents(ev, {});
  assert.deepEqual([r.self, r.plexus, r.forced.rows], [[], [], []]);
});

test("B1-5: STRESS_TRACE_CATS and --cats add trace categories", () => {
  const base = traceCategories({ env: "" });
  assert.ok(base.includes("disabled-by-default-v8.cpu_profiler"));
  assert.ok(!base.includes("disabled-by-default-v8.compile"));
  const withEnv = traceCategories({ env: "disabled-by-default-v8.compile, extra.cat" });
  assert.ok(withEnv.includes("disabled-by-default-v8.compile") && withEnv.includes("extra.cat"));
  const withArg = traceCategories({ cats: ["disabled-by-default-v8.compile", "v8"], env: "" });
  assert.equal(withArg.filter((x) => x === "v8").length, 1, "no duplicates");
  assert.ok(withArg.includes("disabled-by-default-v8.compile"));
  assert.deepEqual(parseRunArgs(["--cats", "a.b,c.d"]).cats, ["a.b", "c.d"]);
  assert.deepEqual(parseRunArgs([]).cats, []);
});

test("B1-5: the functions CLI parses its flags", () => {
  const a = parseFnArgs(["t.json.gz", "--fn", "setViewport", "--top", "10", "--all", "--plexus-url", "blob:x"]);
  assert.deepEqual([a.file, a.fn, a.top, a.all, a.plexusUrl], ["t.json.gz", "setViewport", 10, true, "blob:x"]);
  assert.throws(() => parseFnArgs([]), /usage/);
  assert.throws(() => parseFnArgs(["t", "--nope"]), /unknown flag/);
});

test("B1-5: the report prints the function tables of a dev-label trace", () => {
  const fn = rowSlice(analyseFunctionsFromEvents(syntheticTrace(), { names }), 25);
  const line = { run: "r1", at: "2026-12-15T10:00:00Z", label: "dev", group: "move", scenario: "wheel-pan", i: 1, n: 1, traced: true, window: {}, trace: { file: "/x/t.json.gz", script: { plexus: 1 }, fn } };
  const md = buildReport({ outDir: "/nonexistent", label: "base", devLabel: "dev", lines: [line], noise: [], budgets: { targets: {}, scenarios: {} } });
  assert.ok(md.includes("Forced style and layout under script: 10 ms"));
  assert.ok(md.includes("paintTitles:200 < renderBadges:100"));
  assert.ok(md.includes("Replaced built-ins (trim, parseInt) in other extensions' scripts: 8 ms"));
  assert.ok(md.includes("Better Tasks"));
});
