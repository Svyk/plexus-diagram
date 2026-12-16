import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { classifyStalls, markPeriodic, ownersOfLine, steadyGaps, stallsWithoutPeriodic } from "../tools/live/stress/lib/periodic.mjs";
import { collect } from "../tools/live/stress/ab.mjs";
import { buildReport } from "../tools/live/stress/report.mjs";

const rows = JSON.parse(readFileSync(new URL("./fixtures/stress-wheel-pan-rows.json", import.meta.url), "utf8"));
// the recorded base367 wheel-pan runs: run 1 holds a 264 ms stall from another extension's 120 s setInterval, run 2 does not
const [withTimer, without] = rows;

test("B1-4: the recorded wheel-pan stall from a foreign setInterval is marked periodic and the rest is not", () => {
  const owners = ownersOfLine(withTimer);
  assert.ok(Object.values(owners).includes("Plexus"), "the row's owner totals name the url");
  const { flags, summary } = classifyStalls(withTimer, { owners });
  assert.equal(flags.filter(Boolean).length, 1);
  assert.equal(flags[0].kind, "interval");
  assert.equal(flags[0].owner, "Plexus", "another extension that happens to be called Plexus");
  assert.equal(summary.n, 1);
  assert.equal(summary.total, 264);
  assert.equal(summary.worst, 264);
  assert.equal(classifyStalls(without, { owners: ownersOfLine(without) }).summary.n, 0);
});

test("B1-4: the verdict numbers leave the periodic stall out and keep the rest", () => {
  const sw = stallsWithoutPeriodic(withTimer);
  assert.equal(sw.n, 3);
  assert.equal(sw.total, 429 - 264);
  assert.equal(sw.worst, 62.9);
  const clean = stallsWithoutPeriodic(without);
  assert.equal(clean.n, 1);
  assert.equal(clean.total, 50);
  // ab.mjs collects the adjusted numbers: the two runs now look alike instead of 429 against 50
  const m = collect([withTimer]);
  assert.deepEqual(m["stalls.total"], [165]);
  assert.deepEqual(m["stalls.worst"], [62.9]);
  assert.deepEqual(m["stalls.n"], [3]);
});

test("B1-4: markPeriodic writes the marks into the row and keeps the stall in the list", () => {
  const row = JSON.parse(JSON.stringify(withTimer));
  const sum = markPeriodic(row, { owners: ownersOfLine(row) });
  assert.equal(sum.n, 1);
  assert.equal(row.stalls.list.length, 4, "the stall stays in the row");
  assert.equal(row.stalls.list[0].periodic.kind, "interval");
  assert.equal(row.stalls.total, 429, "the raw total is not touched");
  assert.equal(row.stalls.periodic.total, 264);
});

test("B1-4: a plexus timer and a plain setTimeout that never repeats are not periodic", () => {
  const row = { stalls: { n: 2, total: 200, worst: 120, list: [
    { st: 1, d: 120, ts: 1000, scripts: [{ d: 100, f: 0, u: "blob:a", inv: "TimerHandler:setInterval", pos: 5 }] },
    { st: 2, d: 80, ts: 2000, scripts: [{ d: 70, f: 0, u: "blob:b", inv: "TimerHandler:setTimeout", pos: 9 }] },
  ] } };
  const { flags } = classifyStalls(row, { owners: { "blob:a": "plexus", "blob:b": "Zotero" } });
  assert.deepEqual(flags, [null, null]);
});

test("B1-4: a foreign setTimeout chain that fires at a steady period is periodic, an irregular one is not", () => {
  const at = (ts, d = 60) => ({ st: 0, d, ts, scripts: [{ d: d - 5, f: 0, u: "blob:z", inv: "TimerHandler:setTimeout", pos: 77 }] });
  const steady = { stalls: { n: 3, total: 180, worst: 60, list: [at(10000), at(15000), at(20010)] } };
  const owners = { "blob:z": "Zotero" };
  const c = classifyStalls(steady, { owners });
  assert.deepEqual(c.flags.map(Boolean), [true, true, true]);
  assert.equal(c.flags[0].periodMs, 5005);
  const ragged = { stalls: { n: 3, total: 180, worst: 60, list: [at(10000), at(11000), at(20010)] } };
  assert.deepEqual(classifyStalls(ragged, { owners }).flags, [null, null, null]);
  // the chain is seen across rows too
  const one = (ts) => ({ stalls: { n: 1, total: 60, worst: 60, list: [at(ts)] } });
  const cross = classifyStalls(one(20000), { owners, history: [one(10000), one(15000)] });
  assert.equal(cross.summary.n, 1);
  assert.equal(steadyGaps([1, 2, 3]), null, "gaps under 100 ms are not a period");
  assert.equal(steadyGaps([0, 1000]), null, "two points are not enough");
});

test("B1-4: the report lists periodic foreign work", () => {
  const row = { ...withTimer, run: "r1", label: "base", traced: false, window: { inner: [1200, 877], dpr: 1, hz: 240 } };
  const md = buildReport({ outDir: "/nonexistent", label: "base", lines: [row], noise: [], budgets: { targets: {}, scenarios: {} } });
  assert.ok(md.includes("## Periodic foreign work"));
  assert.match(md, /Plexus \| interval \| @1649k \| - \| 1 \| 264/);
});
