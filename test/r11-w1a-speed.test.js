// R11 W1-A 9: measureBudget doubles every speed budget on CI (process.env.CI) by itself; PLEXUS_BENCH_SCALE and the
// ciScale option override it, so no test multiplies its own budget.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { ciScale, measureBudget } from "./fixtures/speed.js";

test("W1-A 9: ciScale is 2 on CI, 1 elsewhere, and PLEXUS_BENCH_SCALE wins", () => {
  assert.equal(ciScale({}), 1);
  assert.equal(ciScale({ CI: "true" }), 2);
  assert.equal(ciScale({ CI: "true", PLEXUS_BENCH_SCALE: "3" }), 3);
  assert.equal(ciScale({ PLEXUS_BENCH_SCALE: "1.5" }), 1.5);
  assert.equal(ciScale({ CI: "1", PLEXUS_BENCH_SCALE: "0" }), 2, "a non-positive override is ignored");
  assert.equal(ciScale({ PLEXUS_BENCH_SCALE: "fast" }), 1);
});

test("W1-A 9: measureBudget scales the limit by the CI factor, and the ciScale option overrides it", () => {
  const one = measureBudget(() => {}, 10, { runs: 1, ciScale: 1 });
  const two = measureBudget(() => {}, 10, { runs: 1, ciScale: 2 });
  assert.ok(two.scale >= 2 && two.limit >= 20, `limit ${two.limit}`);
  assert.ok(one.scale >= 1 && one.limit >= 10);
  const auto = measureBudget(() => {}, 10, { runs: 1 });
  assert.ok(auto.scale >= ciScale(), "the default applies the environment's factor");
});

test("W1-A 9: color.test.js keeps no CI slack of its own", () => {
  const src = readFileSync(new URL("./color.test.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /CI_SLACK|process\.env\.CI/);
});
