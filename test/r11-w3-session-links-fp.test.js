// Regression for SW5-Live finding: recomputeLinks must emit "links" when a derived link's
// attribute label, kind, or colour changes even though its endpoint key stays identical.
import assert from "node:assert/strict";
import test from "node:test";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

test("recomputeLinks emits links when an attribute label changes between the same two page cards", async () => {
  const fake = createFakeRoam({ pullMany: true });
  fake.seedPage({ title: "PageA", uid: "pageA0001", children: [{ uid: "attrBlk01", string: "Owner:: [[PageB]]" }] });
  fake.seedPage({ title: "PageB", uid: "pageB0002" });
  fake.seedBoard({
    uid: "brdLinks1",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "cardA0001", string: "[[PageA]]", props: { plexus: { x: 0, y: 0, w: 200, h: 100 } } },
      { uid: "cardB0002", string: "[[PageB]]", props: { plexus: { x: 320, y: 0, w: 200, h: 100 } } },
    ],
  });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const aEid = host.resolveEid({ title: "PageA" });
  const bEid = host.resolveEid({ title: "PageB" });
  let curLabel = "Owner";
  host.linkRows = () => [[aEid, bEid, "attrBlk01", `${curLabel}:: [[PageB]]`, null, curLabel]];

  const events = [];
  const session = acquireSession("brdLinks1", { host, raf: (fn) => fn(), linkDelay: 0 });
  const off = session.on("links", (payload) => events.push(payload.links.map((l) => ({ key: l.key, labels: l.labels, color: l.color }))));
  try {
    await session.refreshLinks();
    assert.ok(events.length >= 1, "initial links event emitted");
    assert.deepEqual(events[events.length - 1][0].labels, ["Owner"]);

    const countBefore = events.length;
    // Unchanged label emits nothing extra.
    await session.refreshLinks();
    assert.equal(events.length, countBefore, "unchanged label does not re-emit");

    // Changing Owner -> Causes keeps the same from->to key, but MUST emit so arrow & legend repaint.
    curLabel = "Causes";
    await session.refreshLinks();
    assert.equal(events.length, countBefore + 1, "label change emits links event");
    assert.deepEqual(events[events.length - 1][0].labels, ["Causes"]);
  } finally {
    off();
    session.release();
    resetSessions();
  }
});
