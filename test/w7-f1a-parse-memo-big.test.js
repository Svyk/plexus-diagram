// Speed Wave 7, F1a-9: the parse memo computes a string longer than 2,000 characters each call and keeps no entry.
import assert from "node:assert/strict";
import test from "node:test";
import { MEMO_MAX_CHARS, memoOf, parseMemoEntries } from "../src/model/parse-memo.js";

test("a 10 kB string is computed on every call and adds no entry; a short one is kept", () => {
  let calls = 0;
  const classify = memoOf((s) => { calls += 1; return s.length > 5; });
  const big = "x".repeat(10 * 1024);
  const before = parseMemoEntries();
  assert.equal(classify(big), true);
  assert.equal(classify(big), true);
  assert.equal(classify(big), true);
  assert.equal(calls, 3);
  assert.equal(parseMemoEntries(), before);
  const edge = "y".repeat(MEMO_MAX_CHARS);
  classify(edge);
  classify(edge);
  assert.equal(calls, 4, "a string of exactly the limit is kept");
  assert.equal(parseMemoEntries(), before + 1);
});
