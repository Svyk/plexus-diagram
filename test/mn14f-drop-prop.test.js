// MN14-F: the real host.dropProp over the fake Roam (the margin tests swap in a fake one).
import test from "node:test";
import assert from "node:assert/strict";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";

function teaHost() {
  const fake = createFakeRoam({ pullMany: true });
  fake.seedPage({ title: "Essay on tea", uid: "teapage01", children: [
    { uid: "penote001", string: "✎ Ink · 2 strokes", props: { "plexus-ink": { v: 1, color: "blue", paths: ["M1 2L3 4"] }, plexus: { x: 1, y: 2 }, other: { nested: { a: 1 } } } },
  ] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  return { fake, host };
}

test("host.dropProp removes plexus-ink and keeps every other prop exactly", async () => {
  const { fake, host } = teaHost();
  const before = host.pullProps("penote001");
  assert.ok("plexus-ink" in before);
  assert.equal(await host.dropProp("penote001", "plexus-ink"), true);
  const after = host.pullProps("penote001");
  assert.equal("plexus-ink" in after, false);
  assert.deepEqual(after.plexus, { x: 1, y: 2 });
  assert.deepEqual(after.other, { nested: { a: 1 } });
  assert.deepEqual(Object.keys(after).sort(), ["other", "plexus"]);
  assert.equal(fake.block("penote001").string, "✎ Ink · 2 strokes", "the block and its text stay");
});

test("host.dropProp of a key that is not there returns false and writes nothing", async () => {
  const { fake, host } = teaHost();
  fake.clearLog();
  const props = JSON.stringify(fake.props("penote001"));
  assert.equal(await host.dropProp("penote001", "plexus-note"), false);
  assert.deepEqual(fake.writesLog(), []);
  assert.equal(JSON.stringify(fake.props("penote001")), props);
});
