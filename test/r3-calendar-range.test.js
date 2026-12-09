// R3-4: the calendar's day count is arithmetic (a typed year never walks hundreds of thousands of days), and a year
// under 1000 is refused instead of being moved into the 1900s.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CAL_MAX_DAYS, parseDay, rangeDays } from "../src/model/calendar-plan.js";

// Counts every Date the code under test builds while fn runs.
function countDates(fn) {
  const Real = globalThis.Date;
  let n = 0;
  globalThis.Date = class extends Real { constructor(...a) { super(...a); n += 1; } };
  try { return { out: fn(globalThis.Date), n }; } finally { globalThis.Date = Real; }
}

test("R3-4: a range of centuries builds at most the capped days, and its total is exact", () => {
  const { out, n } = countDates((D) => rangeDays(new D(1202, 11, 8), new D(2026, 11, 8)));
  assert.equal(out.days.length, CAL_MAX_DAYS);
  assert.equal(out.capped, true);
  const exact = Math.round((Date.UTC(2026, 11, 8) - Date.UTC(1202, 11, 8)) / 86400000) + 1;
  assert.equal(out.total, exact);
  assert.ok(n < CAL_MAX_DAYS + 20, `built ${n} dates`);
});

test("R3-4: totals stay exact across a daylight-saving change and in either order", () => {
  const r = rangeDays(new Date(2026, 2, 1), new Date(2026, 3, 30));
  assert.equal(r.total, 61);
  assert.equal(r.days.length, 61);
  assert.equal(r.days[60].getDate(), 30);
  const back = rangeDays(new Date(2026, 10, 3), new Date(2026, 9, 25));
  assert.equal(back.total, 10);
  assert.equal(back.days[0].getDate(), 25);
  assert.deepEqual(rangeDays(new Date(2026, 0, 5), new Date(2026, 0, 5)).total, 1);
});

test("R3-4: a year under 1000 is not a date (a half-typed year is not moved to 19xx)", () => {
  assert.equal(parseDay("0026-12-08"), null);
  assert.equal(parseDay("0202-12-08"), null);
  assert.equal(parseDay("0999-12-31"), null);
  assert.equal(parseDay("1000-01-01").getFullYear(), 1000);
  assert.equal(parseDay("2026-12-08").getDate(), 8);
});
