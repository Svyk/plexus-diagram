// R10 Y2 item 8: a search for three words lists the blocks that hold all three literally, even when the first word
// alone matches more blocks than the library's cap. Each word is its own pattern in the query, so the cap is spent on
// blocks that match every word.
import assert from "node:assert/strict";
import test from "node:test";

import { createHost } from "../src/host/roam.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

function graph() {
  const fake = createFakeRoam();
  const blocks = [];
  for (let i = 0; i < 300; i += 1) blocks.push([`soil note ${i}`, `s${i}`, "Field log"]);
  blocks.push(["soil moisture sensor drift", "hit1", "Sensors"]);
  blocks.push(["the sensor drift in soil moisture", "hit2", "Sensors"]);
  blocks.push(["moisture sensor only", "miss1", "Sensors"]);
  const asked = [];
  fake.onQuery(/:find \?s \?u \?t/, (query, ...inputs) => {
    asked.push({ query: String(query), inputs });
    const pats = inputs.filter((v) => typeof v === "string" && v.startsWith("(?i)")).map((v) => new RegExp(v.slice(4), "i"));
    if (/\?kind/.test(String(query))) return [];
    return blocks.filter(([s]) => pats.every((re) => re.test(s)));
  });
  fake.onQuery(/:find \?t \?u/, () => []);
  fake.onQuery(/:find \?u \?s \?pt/, () => []);
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "Readwisenotes" });
  return { host, asked };
}

test("Y2-8: three words find the blocks that hold all three, past a first word that fills the cap", () => {
  const g = graph();
  const pack = g.host.librarySearch({ text: "soil moisture drift", types: ["block"] }, 40, {});
  const uids = pack.rows.map((r) => r.string);
  assert.deepEqual(uids.sort(), ["((hit1))", "((hit2))"]);
  const q = g.asked.find((a) => /re-find/.test(a.query));
  assert.equal(q.inputs.filter((v) => typeof v === "string" && v.startsWith("(?i)")).length, 3, "one pattern per word");
});

test("Y2-8: one word still searches with one pattern", () => {
  const g = graph();
  const pack = g.host.librarySearch({ text: "drift", types: ["block"] }, 40, {});
  assert.deepEqual(pack.rows.map((r) => r.string).sort(), ["((hit1))", "((hit2))"]);
});
