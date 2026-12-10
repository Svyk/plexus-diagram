// R7 L2-e: the calendar's light look. Rules measured live (both looks) and fixed with the panel's tokens.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const css = readFileSync(new URL("../src/css/library-calendar.css", import.meta.url), "utf8");
const rule = (selector) => {
  const at = css.indexOf(`${selector} {`);
  if (at < 0) return "";
  return css.slice(at, css.indexOf("}", at));
};

test("L2-e look: a neighbour month's day is muted, not faded (its number read 1.6:1 light, 1.9:1 dark)", () => {
  const out = rule(".pxd-root .pxd-lcal__day.pxd-lcal__day--out");
  assert.equal(/opacity/.test(out), false, out);
  assert.equal(/color:\s*var\(--pxd-muted\)/.test(out), true, out);
});

test("L2-e look: the created count on a run's two ends takes the on-accent colour like a selected day", () => {
  // R7 L1-i: on-accent is its own token now (was --pxd-card).
  assert.equal(/\.pxd-lcal__day--band-end \.pxd-lcal__made\s*\{\s*color:\s*var\(--pxd-on-accent\)/.test(css), true);
});

test("L2-e look: the run's middle carries accent edges so the band is a 3:1 mark", () => {
  const mid = rule(".pxd-root .pxd-lcal__day.pxd-lcal__day--band-mid");
  assert.equal(/box-shadow:[^;]*var\(--pxd-accent\)/.test(mid), true, mid);
});

test("L2-e look: an empty day inside a run reads in full text colour on the band (muted was 2.9:1 dark)", () => {
  const mid = rule(".pxd-root .pxd-lcal__day.pxd-lcal__day--band-mid");
  assert.equal(/color:\s*var\(--pxd-text\)/.test(mid), true, mid);
  assert.equal(css.indexOf(".pxd-root .pxd-lcal__day.pxd-lcal__day--band-mid {") > css.indexOf(".pxd-root .pxd-lcal__day.pxd-lcal__day--empty {"), true, "comes after the empty rule");
});
