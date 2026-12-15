import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_WINDOW, medianGap, notMeasured, notMeasuredLines, parseWindowSpec, windowVerdict } from "../tools/live/stress/lib/summary.mjs";
import { fitWindow } from "../tools/live/stress/lib/bench-window.mjs";
import { parseArgs } from "../tools/live/stress/run.mjs";
import { buildReport } from "../tools/live/stress/report.mjs";

test("B1-1: the window target defaults to Svy's 1200x877 and parses WxH", () => {
  assert.deepEqual(DEFAULT_WINDOW, [1200, 877]);
  assert.deepEqual(parseArgs([]).window, [1200, 877]);
  assert.deepEqual(parseArgs(["--window", "1000x700"]).window, [1000, 700]);
  assert.equal(parseArgs(["--any-window"]).anyWindow, true);
  assert.throws(() => parseArgs(["--window", "big"]), /WIDTHxHEIGHT/);
  assert.deepEqual(parseWindowSpec(" 1200 x 877 "), [1200, 877]);
});

test("B1-1: a window more than 5% off the target stops the run with a clear message", () => {
  assert.equal(windowVerdict([1200, 877], [1200, 877]).ok, true);
  assert.equal(windowVerdict([1200, 877], [1150, 850]).ok, true);
  const small = windowVerdict([1200, 877], [1095, 701]);
  assert.equal(small.ok, false);
  assert.match(small.msg, /1095x701/);
  assert.match(small.msg, /--any-window/);
  assert.equal(windowVerdict([1200, 877], [1200, 700]).ok, false, "one side is enough");
});

function fakeWindow(start, { stuck = false } = {}) {
  const inner = start.slice();
  const calls = [];
  return {
    inner,
    calls,
    async ev(expr) {
      calls.push(expr);
      const w = /\((\d+) - innerWidth\)/.exec(expr), h = /\((\d+) - innerHeight\)/.exec(expr);
      if (w && h && !stuck) { inner[0] = Number(w[1]); inner[1] = Number(h[1]); }
      return 1;
    },
    async evJson() { return inner.slice(); },
  };
}

test("B1-1: fitWindow resizes through window.resizeTo until the inner size matches", async () => {
  const c = fakeWindow([1095, 701]);
  const r = await fitWindow(c, [1200, 877], { settleMs: 0 });
  assert.deepEqual(r.before, [1095, 701]);
  assert.deepEqual(r.after, [1200, 877]);
  assert.equal(r.tries, 1);
  assert.match(c.calls[0], /window\.resizeTo\(outerWidth \+ \(1200 - innerWidth\), outerHeight \+ \(877 - innerHeight\)\)/);
  const again = await fitWindow(c, [1200, 877], { settleMs: 0 });
  assert.equal(again.tries, 0, "already the right size: no resize call");
});

test("B1-1: a window that refuses to resize ends after the tries and reports the size it kept", async () => {
  const c = fakeWindow([1095, 701], { stuck: true });
  const r = await fitWindow(c, [1200, 877], { settleMs: 0, tries: 2 });
  assert.equal(r.tries, 2);
  assert.deepEqual(r.after, [1095, 701]);
});

test("B1-1: skipped and failed scenarios are listed as NOT MEASURED, in the list and at the top of the report", () => {
  const mk = (scenario, extra = {}) => ({ run: "r1", at: "2026-12-15T10:00:00Z", label: "base", group: "build", scenario, i: 1, n: 1, traced: false, window: { inner: [1095, 701], dpr: 1, hz: 240 }, win: { w: 1095, h: 701, dpr: 1, board: [657, 600], frameMs: 4.2 }, ...extra });
  const lines = [
    mk("add-card", { skip: "the point for card A is not clear scratch background" }),
    mk("move-card", { skip: "board window too small for the grid (zoom 0.26)" }),
    mk("sidebar-open", { err: "timed out" }),
    mk("paste-20", { stalls: { n: 0, total: 0, worst: 0, list: [] } }),
    mk("select-all", { stalls: { n: 0, total: 0, worst: 0, list: [] }, extra: { ok: false, reason: "no selection" } }),
    mk("add-card", { traced: true, skip: "traced copy is not counted" }),
  ];
  const nm = notMeasured(lines);
  assert.deepEqual(nm.map((e) => e.scenario).sort(), ["build/add-card", "build/move-card", "build/select-all", "build/sidebar-open"]);
  const add = nm.find((e) => e.scenario === "build/add-card");
  assert.equal(add.runs, 1);
  assert.equal(add.none, true);
  assert.equal(add.kind, "skipped");
  assert.match(notMeasuredLines(nm).join("\n"), /build\/add-card: no numbers \(skipped: the point for card A/);
  const md = buildReport({ outDir: "/nonexistent", label: "base", lines, noise: [], budgets: { targets: {}, scenarios: {} } });
  assert.ok(md.includes("## NOT MEASURED"));
  assert.ok(md.indexOf("## NOT MEASURED") < md.indexOf("## Quick check"), "the list sits above the tables");
  assert.ok(md.includes("board window too small for the grid"));
  assert.ok(md.includes("(board 657x600)") && md.includes("4.2 ms frame"), "the title line carries the board box and frame time");
});

test("B1-1: medianGap gives the display frame from timestamps", () => {
  assert.equal(medianGap([0, 4, 8, 12.5, 16.5]), 4);
  assert.equal(medianGap([5]), null);
});
