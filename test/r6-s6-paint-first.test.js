// R6 F1b S6: on a cold start the settings panel is built before any board paints. With paintFirst it reads no computed
// style (the highlighter's body-variable read forced a style pass over the whole page: 65 ms on the zoom route).
import assert from "node:assert/strict";
import test from "node:test";
import { createSettingsPanel, initializeSettings, SETTING_IDS } from "../src/settings.js";

function withWindow(fn) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "window");
  let reads = 0;
  const body = { nodeType: 1, children: [], querySelector: () => null, querySelectorAll: () => [] };
  const document = { body, documentElement: body, styleSheets: [], querySelector: () => null, querySelectorAll: () => [] };
  const win = { document, getComputedStyle() { reads += 1; return { getPropertyValue: () => "" }; } };
  document.defaultView = win;
  Object.defineProperty(globalThis, "window", { value: win, configurable: true, writable: true });
  try {
    return fn(() => reads);
  } finally {
    if (saved) Object.defineProperty(globalThis, "window", saved);
    else delete globalThis.window;
  }
}

const statusRows = (panel) => panel.settings.filter((row) => row.action?.type === "reactComponent" && row.action.component?.name === "IntegrationStatus");

test("R6 S6: with paintFirst the settings panel reads no computed style until a status row renders", async () => {
  await initializeSettings({ settings: { canSet: false, get: () => undefined } });
  withWindow((reads) => {
    const panel = createSettingsPanel();
    assert.equal(reads(), 0, "building the panel forces no style pass");
    const rows = statusRows(panel);
    assert.ok(rows.length >= 4, `status rows: ${rows.length}`);
    const text = String(rows[0].action.component());
    assert.match(text, /:/, "the row still shows its status line");
    assert.ok(reads() >= 1, "the first render runs the detection");
  });
});

test("R6 S6: paintFirst off builds the panel with the detection, as 3.55.0", async () => {
  await initializeSettings({ settings: { canSet: false, get: (id) => (id === SETTING_IDS.speedFlags ? JSON.stringify({ paintFirst: false }) : undefined) } });
  try {
    withWindow((reads) => {
      createSettingsPanel();
      assert.ok(reads() >= 1);
    });
  } finally {
    await initializeSettings({ settings: { canSet: false, get: () => undefined } });
  }
});
