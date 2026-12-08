// L3-A Unit 4: Settings -> Integrations renders each status line once (not duplicated across description and reactComponent).
import assert from "node:assert/strict";
import test from "node:test";

import { createSettingsPanel, refreshIntegrations } from "../src/settings.js";

const STATUS_IDS = [
  "status-better-tasks",
  "status-task-status-tags",
  "status-roam-plexus",
  "status-compass",
  "status-highlighter",
];

test("L3A-4: Integrations status rows show each status line once (not in both description and action.component)", () => {
  const win = {
    RoamExtensionTools: { "better-tasks": { name: "Better Tasks", version: "1.3" } },
    RoamTaskStatusTags: { apiVersion: 1 },
    RoamPlexus: { apiVersion: 7 },
    RoamCompass: { apiVersion: 1 },
    __ROAM_COMPASS_VERSION: "0.8.0",
  };
  const panel = createSettingsPanel();
  refreshIntegrations(win, { styleMarker: false, styleScanned: true });
  refreshIntegrations(win, { styleMarker: false, styleScanned: true });

  for (const id of STATUS_IDS) {
    const entry = panel.settings.find((r) => r.id === id);
    assert.ok(entry, `row ${id} exists`);
    const rendered = entry.action.component();
    assert.equal(typeof rendered, "string");
    assert.ok(rendered.length > 0, `row ${id} component renders status text`);
    assert.notEqual(entry.description, rendered, `row ${id} must not duplicate status line in description`);
    assert.doesNotMatch(entry.description, /\b(detected|not installed)\b/i, `row ${id} description describes the integration without repeating status`);
    assert.match(entry.description, /[a-z]/, `row ${id} keeps a plain-language description`);
  }
  const bt = panel.settings.find((r) => r.id === "status-better-tasks");
  assert.equal(bt.action.component(), "Better Tasks: detected 1.3 · off");
});

test("L3A-4: mounted IntegrationStatus updates live on refreshIntegrations via React hooks without duplicating description", () => {
  const prevReact = globalThis.React;
  const cleanups = [];
  let stateVal = null;
  let stateSetter = null;
  const effects = [];
  globalThis.React = {
    createElement: (type, props, child) => ({ type, props, child }),
    useState(init) {
      if (stateSetter === null) {
        stateVal = typeof init === "function" ? init() : init;
        stateSetter = (next) => {
          stateVal = typeof next === "function" ? next(stateVal) : next;
        };
      }
      return [stateVal, stateSetter];
    },
    useEffect(fn) {
      effects.push(fn);
    },
  };
  try {
    const panel = createSettingsPanel();
    const row = panel.settings.find((r) => r.id === "status-compass");
    const Comp = row.action.component;

    const first = Comp();
    assert.equal(first.type, "span");
    assert.equal(first.props.className, "pxd-integration-status");
    assert.equal(first.child, "Compass: not installed · on");
    assert.notEqual(row.description, first.child);

    // Run effect to subscribe
    for (const fx of effects.splice(0)) {
      const off = fx();
      if (typeof off === "function") cleanups.push(off);
    }

    // Sibling loads -> refreshIntegrations triggers state update
    refreshIntegrations({ RoamCompass: { apiVersion: 1 }, __ROAM_COMPASS_VERSION: "0.8.0" }, { styles: false });
    assert.equal(stateVal, "Compass: detected 0.8.0 · on", "live subscriber receives updated status text");
    assert.notEqual(row.description, stateVal, "description never duplicates status line after refresh");
  } finally {
    for (const off of cleanups) off();
    if (prevReact === undefined) delete globalThis.React;
    else globalThis.React = prevReact;
  }
});
