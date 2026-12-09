// R3-10: `shortcut` is a known item key, so a layout write can clear it like any other key.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, extendSession, resetSessions } from "../src/session.js";

test("R3-10: itemPlexus can clear the shortcut mark and keeps it on other writes", async () => {
  resetSessions();
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({
    uid: "b1",
    props: { plexus: { v: 2 } },
    children: [{ uid: "short001", string: "{{[[embed]]: ((gonebrd1))}}", props: { plexus: { x: 10, y: 20, w: 240, h: 160, shortcut: true } } }],
  });
  let api = null;
  const off = extendSession((_s, a) => { api = a; });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  off();
  try {
    assert.equal(api.itemPlexus("short001", { x: 30 }).shortcut, true, "a move keeps the mark");
    const cleared = api.itemPlexus("short001", { shortcut: undefined });
    assert.equal("shortcut" in cleared, false, "the mark can be cleared");
    await api.txn((t) => t.props("short001", cleared));
    await fake.flush();
    assert.equal(fake.props("short001").plexus.shortcut, undefined);
    assert.equal(fake.props("short001").plexus.x, 10);
  } finally {
    session.release?.();
    resetSessions();
  }
});
