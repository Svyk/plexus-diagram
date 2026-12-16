// Speed Wave 7 I1-1 (bench): work queued through a bundled core-js setImmediate counts under roam.
import assert from "node:assert/strict";
import test from "node:test";

import { attributeStalls, describeSource, isRelayed } from "../tools/live/stress/lib/names.mjs";
import { classifyStalls, markPeriodic } from "../tools/live/stress/lib/periodic.mjs";

const CORE = `var shared=(0,o.default)("__core-js_shared__",{});(shared.versions||(shared.versions=[])).push({version:"2.6.12",mode:"global"});`;
const IMM = `channel=new MessageChannel;port=channel.port2;channel.port1.onmessage=listener;$export($export.G+$export.B,{setImmediate:set,clearImmediate:clear});`;
const X = "blob:https://x/xxxxxx";
const Y = "blob:https://x/yyyyyy";
const names = { [X]: { name: "Zotero", corejs: "2.6.12", setImm: true }, [Y]: { name: "Tasks", corejs: "2.6.12" } };
const sc = (u, inv, d = 100, extra = {}) => ({ d, f: 0, u, fn: "q", inv, pos: 10, ...extra });
const row = (list) => ({ stalls: { n: list.length, total: 0, worst: 0, list } });

test("I1-1 bench: describeSource marks the core-js setImmediate replacement and nothing else", () => {
  assert.deepEqual(describeSource(`tabTitle: "Zotero" ${CORE} ${IMM}`), { name: "Zotero", corejs: "2.6.12", setImm: true });
  assert.deepEqual(describeSource(`tabTitle: "Tasks" ${CORE}`), { name: "Tasks", corejs: "2.6.12" });
  assert.deepEqual(describeSource(`tabTitle: "Plain" ${IMM}`), { name: "Plain", corejs: null }, "no core-js, no mark");
});

test("I1-1 bench: a MessagePort.onmessage script in the replacing blob is roam's; other invokers and other blobs stay", () => {
  const sum = { stalls: { list: [{ d: 300, sl: 0, scripts: [sc(X, "MessagePort.onmessage", 120), sc(X, "DIV.onclick", 60), sc(Y, "MessagePort.onmessage", 40)] }] } };
  const o = attributeStalls(sum, names);
  assert.equal(o.roam, 120);
  assert.equal(o.relayed, 120);
  assert.equal(o.byName.Zotero, 60);
  assert.equal(o.byName.Tasks, 40);
  assert.equal(o.other.Zotero, 60);
  assert.equal(o.other.roam, undefined);
});

test("I1-1 bench: without the rule (no setImm mark) the same stall is the extension's, and relayed is 0", () => {
  const plain = { [X]: { name: "Zotero", corejs: "2.6.12" } };
  const o = attributeStalls({ stalls: { list: [{ d: 150, sl: 0, scripts: [sc(X, "MessagePort.onmessage", 120)] }] } }, plain);
  assert.equal(o.roam, 0);
  assert.equal(o.relayed, 0);
  assert.equal(o.byName.Zotero, 120);
  assert.equal(isRelayed(sc(X, "MessagePort.onmessage"), plain), false);
  assert.equal(isRelayed(sc(X, "MessagePort.onmessage"), null), false);
});

test("I1-1 bench: the periodic classifier never calls relayed work a foreign timer", () => {
  const line = row([{ d: 200, scripts: [sc(X, "MessagePort.onmessage", 150)] }, { d: 200, scripts: [sc(X, "TimerHandler:setInterval", 150)] }]);
  const { flags } = classifyStalls(line, { names });
  assert.equal(flags[0], null);
  assert.equal(flags[1]?.kind, "interval");
  const sum = markPeriodic(line, { names });
  assert.equal(sum.n, 1);
});

test("I1-1 bench: old rows without the fields still parse", () => {
  const o = attributeStalls({ stalls: { list: [{ d: 100, sl: 0, scripts: [{ d: 50, u: X, inv: "MessagePort.onmessage" }] }] } }, { [X]: { name: "Zotero" } });
  assert.equal(o.byName.Zotero, 50);
  assert.equal(o.relayed, 0);
  assert.doesNotThrow(() => classifyStalls({ stalls: { list: [{ d: 10, scripts: [{ d: 5, u: X, inv: "MessagePort.onmessage" }] }] } }, { owners: { [X]: "Zotero" } }));
});
