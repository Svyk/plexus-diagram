import test from "node:test";
import assert from "node:assert/strict";
import { RECENT_MAX, createMargin, labelsKey } from "../src/margin/index.js";
import { createMarginGraph, fakeQueue } from "./fixtures/margin-graph.js";

function memoryStorage() {
  const map = new Map();
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)) };
}

function setup({ compass = null } = {}) {
  const g = createMarginGraph();
  const src = g.page("Essay on tea", "srcPage01");
  g.add(src, "^^Leaves^^", { uid: "hl1aaaaaa" });
  g.add(src, "^^Water^^", { uid: "hl2aaaaaa" });
  const notes = g.page("Notes", "notesPg01");
  g.add(notes, "A note", { uid: "noteOne01" });
  g.add("noteOne01", "contrasts:: ((hl1aaaaaa))");
  const storage = memoryStorage();
  const win = compass
    ? { RoamCompass: { isAvailable: () => true, ontology: () => compass } }
    : {};
  const margin = createMargin({ host: g.host, queue: fakeQueue(), passNames: () => new Set(["roam/meta", "my-meta"]), storage, win, doc: null, frame: (fn) => fn() });
  return { g, margin, storage };
}

test("labels: recent per graph (newest first, 12 at most), written only after a successful link or relabel", async () => {
  const { margin, storage } = setup();
  assert.deepEqual(margin.labels().recent, []);
  await margin.link({ note: "noteOne01", target: "hl2aaaaaa", label: "supports" });
  await margin.link({ note: "noteOne01", target: "hl2aaaaaa", label: "bad:label" });
  assert.deepEqual(margin.labels().recent, ["supports"]);
  assert.ok(storage.map.has(labelsKey("tea-graph")));
  for (let i = 0; i < 14; i += 1) await margin.link({ note: "noteOne01", target: "hl1aaaaaa", label: `label ${i}` });
  const recent = margin.labels().recent;
  assert.equal(recent.length, RECENT_MAX);
  assert.equal(recent[0], "label 13");
  // A label used again moves to the front, once.
  await margin.link({ note: "noteOne01", target: "hl2aaaaaa", label: "label 5" });
  assert.equal(margin.labels().recent[0], "label 5");
  assert.equal(margin.labels().recent.filter((l) => l === "label 5").length, 1);
});

test("labels: suggested holds about, the labels the notes last read use, then Compass relations; none repeated", async () => {
  const { margin } = setup({ compass: { roles: { parent: ["part of"], friend: ["supports", "has::colons", "BT_attrDue"] } } });
  await margin.read([{ uid: "hl1aaaaaa" }]);
  await margin.link({ note: "noteOne01", target: "hl2aaaaaa", label: "supports" });
  const { recent, suggested } = margin.labels();
  assert.deepEqual(recent, ["supports"]);
  assert.deepEqual(suggested, ["about", "contrasts", "part of"]);
});

test("checkLabel is the core's, with the session's pass-through names", () => {
  const { margin } = setup();
  assert.deepEqual(margin.checkLabel("  supports "), { ok: true, label: "supports" });
  assert.deepEqual(margin.checkLabel("my-meta"), { ok: false, reason: "pass-through" });
  assert.deepEqual(margin.checkLabel("quote"), { ok: false, reason: "reserved" });
  assert.deepEqual(margin.checkLabel("x".repeat(61)), { ok: false, reason: "too-long" });
});
