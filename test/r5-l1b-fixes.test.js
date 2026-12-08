// Round 5 live fix round L1-B: toolbar, crumbs, switcher, finder, panel, Atlas.
import assert from "node:assert/strict";
import test from "node:test";

import { initializeSettings, readSettings } from "../src/settings.js";

function fakeSettingsAPI(initial = {}) {
  const store = new Map(Object.entries(initial));
  const writes = [];
  const api = {
    settings: {
      get: (id) => (store.has(id) ? store.get(id) : null),
      set: async (id, value) => {
        store.set(id, value);
        writes.push([id, value]);
      },
    },
  };
  return { api, store, writes };
}

test("L1B-1: initializeSettings migrates 3.54.1 bottom dock to left once, keeps user choice afterwards, and defaults fresh installs to left", async () => {
  // Upgrade path: 3.54.1 persisted dock-position: "bottom" without migration marker.
  const up = fakeSettingsAPI({ "dock-position": "bottom" });
  await initializeSettings(up.api);
  assert.equal(up.store.get("dock-position"), "left", "upgraded install moves from legacy bottom default to left");
  assert.equal(readSettings(up.api)["dock-position"], "left");
  assert.equal(up.store.get("dock-left-migrated"), true, "migration marker is persisted");

  // User picks bottom afterwards: a second initializeSettings must NOT override it.
  await up.api.settings.set("dock-position", "bottom");
  await initializeSettings(up.api);
  assert.equal(up.store.get("dock-position"), "bottom", "marker stops second run from overriding user choice");
  assert.equal(readSettings(up.api)["dock-position"], "bottom");

  // Upgrade path where user had explicitly picked "top": kept intact, marker written.
  const topUp = fakeSettingsAPI({ "dock-position": "top" });
  await initializeSettings(topUp.api);
  assert.equal(topUp.store.get("dock-position"), "top");
  assert.equal(topUp.store.get("dock-left-migrated"), true);

  // Fresh install: gets "left" and writes marker so picking "bottom" later is preserved.
  const fresh = fakeSettingsAPI();
  await initializeSettings(fresh.api);
  assert.equal(fresh.store.get("dock-position"), "left");
  assert.equal(fresh.store.get("dock-left-migrated"), true);
  await fresh.api.settings.set("dock-position", "bottom");
  await initializeSettings(fresh.api);
  assert.equal(fresh.store.get("dock-position"), "bottom");
});
