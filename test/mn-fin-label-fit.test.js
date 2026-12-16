// FIN-1: the board's and the lift's link-label checks give the shared core's answers (ok, trimmed label, reason) for
// every string, so a label the Diagram writes is one the core reads back.
import test from "node:test";
import assert from "node:assert/strict";

import { checkLabel } from "../src/vendor/margin/core/labels.js";
import { checkLinkLabel as boardCheck } from "../src/model/attr-model.js";
import { checkLinkLabel as liftCheck } from "../src/model/lift-links.js";
import { checkLinkLabel as liftApplyCheck } from "../src/model/lift-apply.js";
import { LINK_BAD_TEXT } from "../src/view/lift-dialog.js";

const PASS = ["Status", "roam/meta"];

const TABLE = [
  "see", "  see also  ", "", "   ", "a\nb", "a\r\nb", "tail\n", "\nlead", "x".repeat(60), "x".repeat(61), ` ${"x".repeat(60)} `,
  "see: also", "see:: also", "a:b:c", ":", "::", "quote", "Quote", " quote ", "BT_attrDue", "bt_attrdue", "BT_attr",
  "Status", "status", "roam/meta", "Roam/Meta", "[[page]]", "[[open", "closed]]", "a [[page]] b", "#tag", "#.class",
  "#[[.class]]", "#.a #.b", "see ((abcdefghi))", "((abcdefghi))", "tea 🍵", "🍵", "مرحبا", "שלום עולם", "a\tb", "about",
];

const ALPHABET = ["a", "B", ":", "[", "]", "#", ".", "(", ")", " "];

function* strings() {
  yield* TABLE;
  const grow = (prefix, n) => {
    const out = [];
    for (const c of ALPHABET) out.push(prefix + c);
    return n > 1 ? out.flatMap((s) => [s, ...grow(s, n - 1)]) : out;
  };
  yield* grow("", 3);
}

const shape = (r) => (r.ok ? `ok ${JSON.stringify(r.label)}` : `no ${r.reason}`);

test("board, lift and lift-apply label checks equal the core's checkLabel for every string", () => {
  const diffs = [];
  let n = 0;
  for (const s of strings()) {
    n++;
    const want = shape(checkLabel(s, { passThrough: PASS }));
    const got = {
      board: shape(boardCheck(s, { passThrough: PASS })),
      lift: shape(liftCheck(s, PASS)),
      liftApply: shape(liftApplyCheck(s, PASS)),
    };
    for (const [who, r] of Object.entries(got)) if (r !== want) diffs.push(`${who} ${JSON.stringify(s)}: ${r} (core: ${want})`);
  }
  assert.ok(n > 1000, `${n} strings`);
  assert.equal(diffs.length, 0, `differs from the core:\n${diffs.slice(0, 40).join("\n")}${diffs.length > 40 ? `\n… ${diffs.length} in all` : ""}`);
});

test("default pass-through: roam/meta alone, from the board's and the lift's defaults", () => {
  for (const s of ["roam/meta", "Status", "x"]) {
    const want = shape(checkLabel(s));
    assert.equal(shape(boardCheck(s)), want, s);
    assert.equal(shape(liftCheck(s)), want, s);
  }
});

test("every reason the core gives has words in the lift dialog, and the colon words fit a single colon", () => {
  const reasons = new Set();
  for (const s of strings()) {
    const r = checkLabel(s, { passThrough: PASS });
    if (!r.ok) reasons.add(r.reason);
  }
  for (const want of ["empty", "line-break", "has-colons", "too-long", "reserved", "pass-through", "invalid"]) assert.ok(reasons.has(want), want);
  for (const r of reasons) assert.ok(LINK_BAD_TEXT[r], `words for ${r}`);
  assert.equal(LINK_BAD_TEXT["has-colons"].includes("::"), false, LINK_BAD_TEXT["has-colons"]);
});
