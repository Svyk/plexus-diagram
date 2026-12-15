// Speed Wave 7, F1a-8: the replaced built-ins' sources are searched in one pass over the known blobs (each read once).
import assert from "node:assert/strict";
import test from "node:test";
import { checkBuiltins } from "../src/builtin-check.js";
import { createExtNames } from "../src/ext-names.js";

const fakes = {
  trim: function trim() { /* fake extension one: trims the string with two regular expressions, slowly and twice over */ return String(this).replace(/^\s+/, "").replace(/\s+$/, ""); },
  trimStart: function trimStart() { /* fake extension two: trims the start with a loop over every character of the text */ return String(this).replace(/^\s+/, ""); },
  parseInt: function parseInt(s) { /* fake extension three: parses an integer by hand, one digit after another, base ten */ return Number(s) | 0; },
  parseFloat: function parseFloat(s) { /* fake extension four: parses a number through Number() after a logging call here */ return Number(s); },
  parse: function parse(s) { /* fake extension five: this source is in no blob at all, so its search finds no extension */ return { a: 1, s }; },
  setImmediate: function setImmediate(fn) { /* fake extension six: queues the callback through a message port relay call */ return setTimeout(fn, 0); },
};
const g = {
  Function,
  String: { prototype: { trim: fakes.trim, trimStart: fakes.trimStart, trimEnd: String.prototype.trimEnd } },
  Array: { prototype: { sort: Array.prototype.sort } },
  JSON: { parse: fakes.parse },
  Promise,
  parseInt: fakes.parseInt,
  parseFloat: fakes.parseFloat,
  setImmediate: fakes.setImmediate,
};
// 20 blobs: blob 3 holds trim, blob 9 trimStart and parseInt, blob 15 parseFloat, blob 19 setImmediate.
const holds = { 3: [fakes.trim], 9: [fakes.trimStart, fakes.parseInt], 15: [fakes.parseFloat], 19: [fakes.setImmediate] };
function names() {
  let reads = 0;
  const texts = new Map();
  for (let i = 0; i < 20; i += 1) texts.set(`blob:https://roamresearch.com/b${i}`, `/* bundle ${i} */\n${(holds[i] || []).map((f) => Function.prototype.toString.call(f)).join("\n")}\n${"x".repeat(2000)}`);
  const ext = createExtNames({
    fetchBlob: async (key) => {
      reads += 1;
      const text = texts.get(key) || "";
      return { size: text.length, head: async () => text.slice(0, 200), text: async () => text };
    },
  });
  for (const key of texts.keys()) ext.request(key);
  return { ext, reads: () => reads, reset: () => { reads = 0; } };
}

test("6 replaced built-ins and 20 known blobs: at most 20 blob reads, the same answers as the per-snippet search", async () => {
  const a = names();
  await a.ext.settled();
  a.reset();
  const now = (() => { let t = 0; return () => (t += 1); })();
  const one = await checkBuiltins({ g, now, findSources: (s) => a.ext.findSources(s, { yieldNow: async () => {} }) });
  assert.ok(a.reads() <= 20, `blob reads ${a.reads()}`);
  const b = names();
  await b.ext.settled();
  b.reset();
  const old = await checkBuiltins({ g, now, findSource: (s) => b.ext.findSource(s), findKey: (s) => b.ext.findKey(s) });
  assert.ok(b.reads() > 20, `the per-snippet search reads ${b.reads()}`);
  assert.equal(one.replaced.length, 6);
  assert.deepEqual(one.replaced.map((r) => [r.name, r.by]), old.replaced.map((r) => [r.name, r.by]));
  assert.equal(one.setImmediateBlob, old.setImmediateBlob);
  assert.equal(one.setImmediateBlob, "blob:https://roamresearch.com/b19");
  assert.ok(one.replaced.find((r) => r.name === "String.prototype.trim").by);
  assert.equal(one.replaced.find((r) => r.name === "JSON.parse").by, "");
});

test("findSources yields between blobs", async () => {
  const a = names();
  await a.ext.settled();
  let yields = 0;
  await a.ext.findSources([Function.prototype.toString.call(fakes.setImmediate)], { yieldNow: async () => { yields += 1; } });
  assert.equal(yields, 19);
});
