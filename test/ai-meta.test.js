import test from "node:test";
import assert from "node:assert/strict";
import { AI_META, AI_META_KEY, installAiMeta } from "../src/model/ai-tools.js";

const ai = { ai: { addTool() {}, removeTool() {} } };

test("Tool Hub meta entry registers on load with bounded guide fields", () => {
  const win = {};
  const dispose = installAiMeta(ai, win);
  const entry = win.RoamExtensionTools[AI_META_KEY];
  assert.equal(AI_META_KEY, "plexus-diagram-meta");
  assert.equal(entry.nativeExtension, "https://svyk.github.io/plexus-diagram/");
  assert.equal(entry.name, "Plexus Diagram");
  assert.deepEqual(entry.tools, []);
  assert.ok(entry.description.length > 0 && entry.description.length <= 220);
  assert.ok(entry.guide.length > 0 && entry.guide.length <= 900);
  assert.ok(entry.keywords.length > 0 && entry.keywords.length <= 24);
  assert.ok(entry.examples.length > 0 && entry.examples.length <= 12);
  for (const k of entry.keywords) assert.equal(k, k.toLowerCase());
  for (const name of ["list_boards", "read_board", "add_cards", "add_section", "connect_cards", "arrange_board"]) {
    assert.ok(entry.guide.includes(name), name);
  }
  assert.deepEqual(entry.keywords, [...AI_META.keywords]);
  dispose();
  assert.equal(AI_META_KEY in win.RoamExtensionTools, false);
});

test("Tool Hub meta keeps other entries and a replaced entry on unload", () => {
  const other = { tools: [] };
  const win = { RoamExtensionTools: { "better-tasks": other } };
  const dispose = installAiMeta(ai, win);
  const replacement = { tools: [] };
  win.RoamExtensionTools[AI_META_KEY] = replacement;
  dispose();
  assert.equal(win.RoamExtensionTools[AI_META_KEY], replacement);
  assert.equal(win.RoamExtensionTools["better-tasks"], other);
});

test("Tool Hub meta is skipped without Roam's AI tool API", () => {
  const win = {};
  installAiMeta({}, win)();
  assert.equal(win.RoamExtensionTools, undefined);
});
