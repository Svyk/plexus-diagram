// Speed Wave 7 I1-1: work queued through a replaced setImmediate belongs to Roam, not to the replacing extension.
import assert from "node:assert/strict";
import test from "node:test";
import { checkBuiltins } from "../src/builtin-check.js";
import { createExtNames } from "../src/ext-names.js";
import { createSlowLog, howStarted } from "../src/slow-log.js";

const BLOB = "blob:https://roamresearch.com/aaaa-1111";
const frame = (startTime, duration, scripts) => ({ entryType: "long-animation-frame", startTime, duration, blockingDuration: 0, scripts });
const port = (over = {}) => ({ sourceURL: BLOB, sourceFunctionName: "onmessage", invoker: "MessagePort.onmessage", invokerType: "event-listener", duration: 250, sourceCharPosition: 100, ...over });
const click = () => ({ sourceURL: BLOB, sourceFunctionName: "onClick", invoker: "DIV.onclick", invokerType: "event-listener", duration: 250, sourceCharPosition: 9000 });
const timer = () => ({ sourceURL: BLOB, sourceFunctionName: "tick", invoker: "TimerHandler:setInterval", invokerType: "user-callback", duration: 250, sourceCharPosition: 5000 });
const checked = (blob) => async () => ({ replaced: [{ name: "setImmediate", ms: null, baseMs: 1, slowdown: null, by: "Fake Ext", blob }], toStringReplaced: false, setImmediateBlob: blob });

test("I1-1: MessagePort.onmessage is a fixed start word", () => {
  assert.equal(howStarted("MessagePort.onmessage", "event-listener"), "message port");
  assert.equal(howStarted("DIV.onclick", "event-listener"), "event");
});

test("I1-1: a relayed entry is booked to Roam with the extension's name; the same blob's click and timer stay with it", async () => {
  const log = createSlowLog({ builtins: checked(BLOB), now: () => 1 });
  await log.reportFull({}); // the check runs first
  log.take(frame(1000, 300, [port()]), "frame");
  log.take(frame(5000, 300, [click()]), "frame");
  log.take(frame(9000, 300, [timer()]), "frame");
  const [relayed, other, timed] = log.moments();
  assert.equal(relayed.owner, "Roam");
  assert.equal(relayed.scripts[0].relayVia, "extension 1");
  assert.match(other.owner, /^ext:/);
  assert.match(timed.owner, /^ext:/);
  assert.equal(other.scripts[0].relayVia, undefined);
  const text = log.report({});
  assert.match(text, /Roam: 1 slow moment/);
  assert.match(text, /Roam \(queued through extension 1's setImmediate\)/);
});

test("I1-1: with setImmediate native nothing is re-labelled", async () => {
  const log = createSlowLog({ builtins: async () => ({ replaced: [], toStringReplaced: false, setImmediateBlob: "" }), now: () => 1 });
  await log.reportFull({});
  log.take(frame(1000, 300, [port()]), "frame");
  const [m] = log.moments();
  assert.match(m.owner, /^ext:/);
  assert.equal(m.scripts[0].relayVia, undefined);
  assert.doesNotMatch(log.report({}), /queued through/);
});

test("I1-1: a moment recorded before the check is re-labelled when the report is built", async () => {
  const log = createSlowLog({ builtins: checked(BLOB), now: () => 1 });
  log.take(frame(1000, 300, [port()]), "frame");
  assert.match(log.moments()[0].owner, /^ext:/, "unknown until the check has run");
  const text = await log.reportFull({});
  assert.equal(log.moments()[0].owner, "Roam");
  assert.match(text, /Roam: 1 slow moment/);
  assert.doesNotMatch(text, /Other extensions: 1/);
  assert.match(text, /Roam \(queued through extension 1's setImmediate\)/);
});

test("I1-1: a repeating relayed cause is listed under Roam", async () => {
  const log = createSlowLog({ builtins: checked(BLOB), now: () => 1 });
  for (let i = 0; i < 6; i += 1) log.take(frame(10000 * (i + 1), 260, [port()]), "frame");
  const text = await log.reportFull({});
  assert.equal(log.repeating().length, 1);
  assert.equal(log.repeating()[0].owner, "Roam");
  assert.match(text, /Roam \(queued through extension 1's setImmediate\): message port/);
});

test("I1-1: checkBuiltins reports the blob that replaced setImmediate, and null-safe when native or unfound", async () => {
  const patched = function setImmediate() { return "patched by Fake Ext ".repeat(10); };
  const base = { Function, String, Array, JSON, Promise, parseInt, parseFloat };
  const out = await checkBuiltins({ g: { ...base, setImmediate: patched }, now: (() => { let t = 0; return () => (t += 1); })(), findKey: async () => BLOB });
  assert.equal(out.setImmediateBlob, BLOB);
  const none = await checkBuiltins({ g: { ...base, setImmediate: patched }, now: () => 0, findKey: async () => "" });
  assert.equal(none.setImmediateBlob, "");
  const noFn = await checkBuiltins({ g: base, now: () => 0, findKey: async () => BLOB });
  assert.equal(noFn.setImmediateBlob, "");
});

test("I1-1: ext-names findKey returns the blob key and findSource still returns the name", async () => {
  const text = "x".repeat(40) + "needle needle needle needle" + "tabTitle: \"Fake Ext\"";
  const names = createExtNames({ fetchBlob: async () => ({ size: text.length, head: async () => text, text: async () => text }) });
  names.request(BLOB);
  await names.settled();
  assert.equal(await names.findKey("needle needle needle needle"), BLOB);
  assert.equal(await names.findSource("needle needle needle needle"), "Fake Ext");
  assert.equal(await names.findKey("absent absent absent absent"), "");
});
