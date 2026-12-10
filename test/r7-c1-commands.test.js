import assert from "node:assert/strict";
import test from "node:test";

import extension from "../src/extension.js";
import {
  COMMAND_GROUPS,
  COMMAND_PREFIX,
  commandLabel,
  commandName,
  filterCommandGroups,
  groupCommands,
  noteRecentCommand,
  readRecentCommands,
} from "../src/model/command-names.js";
import { buildMenu, flattenMenu } from "../src/view/menu-model.js";

// What roam-plexus registers today (its src/extension.js and src/view/context-menus.js). Roam keeps one palette
// entry per label, so a label of ours equal to one of these is replaced and removed under us.
const ROAM_PLEXUS_LABELS = [
  "Plexus: Commands…",
  "Plexus: Mind map",
  "Sketch here",
  "Plexus: Region on image",
  "Plexus: Export scene",
  "Plexus: Show as gallery",
  "Plexus: Mind map from outline",
  "Plexus: Present from here",
];

function recordingApi() {
  const calls = [];
  const add = (kind) => async ({ label }) => { calls.push([kind, label]); return null; };
  const remove = (kind) => async ({ label }) => { calls.push([`${kind}:remove`, label]); return null; };
  return {
    calls,
    settings: { canSet: true, get: () => null, set: async () => null, panel: { create: async () => null } },
    ui: {
      commandPalette: { addCommand: add("palette"), removeCommand: remove("palette") },
      slashCommand: { addCommand: add("slash"), removeCommand: remove("slash") },
      blockContextMenu: { addCommand: add("context"), removeCommand: remove("context") },
    },
  };
}

async function registeredLabels() {
  const api = recordingApi();
  const deps = {
    host: { api: { data: { pull: () => null } }, stats: { writes: 0, watches: 0, renders: 0 }, pageUid: () => null },
    acquireSession: () => { throw new Error("no board should mount in this test"); },
    mountView: () => { throw new Error("no board should mount in this test"); },
    storage: null,
  };
  const cleanup = await extension.onload({ extensionAPI: api, extension: { version: "0.1.0" }, deps });
  await cleanup();
  const by = (kind) => api.calls.filter(([k]) => k === kind).map(([, label]) => label);
  return { palette: by("palette"), slash: by("slash"), context: by("context") };
}

test("R7 C1 guard: every label registered with Roam starts with the Plexus Diagram prefix and none can collide with roam-plexus", async () => {
  const { palette, slash, context } = await registeredLabels();
  assert.equal(palette.length, 3, "the palette holds exactly three entries");
  assert.deepEqual(palette, ["Plexus Diagram: Commands…", "Plexus Diagram: New whiteboard here", "Plexus Diagram: All diagrams"]);
  assert.ok(slash.length > 0 && context.length > 0, "slash and block menu labels were registered");
  const all = [...palette, ...slash, ...context];
  for (const label of all) assert.ok(label.startsWith(COMMAND_PREFIX), `"${label}" starts with "${COMMAND_PREFIX}"`);
  const theirs = new Set(ROAM_PLEXUS_LABELS);
  for (const label of all) assert.equal(theirs.has(label), false, `"${label}" is a roam-plexus label`);
  assert.equal(new Set(all.map((l) => l.toLowerCase())).size, new Set(all).size, "no two labels differ only by case");
});

test("R7 C1: command names read with either prefix, and stored lists written before the rename still read", () => {
  assert.equal(commandName("Plexus Diagram: Enhance"), "Enhance");
  assert.equal(commandName("Plexus: Enhance"), "Enhance");
  assert.equal(commandName("Enhance"), "Enhance");
  assert.equal(commandLabel("Plexus: Enhance"), "Plexus Diagram: Enhance");
  const store = new Map([["plexus-diagram:recent-commands", JSON.stringify(["Plexus: Copy speed report", "Plexus Diagram: Copy speed report", "Export board as SVG", "Fake", 7, ""])]]);
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  assert.deepEqual(readRecentCommands(storage, ["Copy speed report", "Export board as SVG"]), ["Copy speed report", "Export board as SVG"]);
  noteRecentCommand(storage, "Plexus Diagram: Fullscreen this diagram");
  noteRecentCommand(storage, "Plexus: Export board as SVG");
  assert.deepEqual(JSON.parse(store.get("plexus-diagram:recent-commands")), ["Export board as SVG", "Fullscreen this diagram", "Copy speed report"]);
  assert.deepEqual(readRecentCommands({ getItem: () => "not json" }), []);
  assert.deepEqual(readRecentCommands(null), []);
});

test("R7 C1: grouping keeps every command once, an unlisted one lands in the last group, and filtering matches name or group", () => {
  const names = COMMAND_GROUPS.flatMap(([, list]) => list);
  assert.equal(new Set(names).size, names.length, "a command is in one group only");
  const entries = [...names, "Brand new command"].map((n) => [commandLabel(n), () => {}]);
  const groups = groupCommands(entries);
  assert.equal(groups.flatMap((g) => g.rows).length, entries.length);
  assert.equal(groups[groups.length - 1].rows.at(-1).name, "Brand new command");
  assert.deepEqual(filterCommandGroups(groups, "pdf").map((g) => g.title), ["PDF"]);
  assert.deepEqual(filterCommandGroups(groups, "fold unfold").flatMap((g) => g.rows.map((r) => r.name)), ["Unfold sections"]);
  assert.equal(filterCommandGroups(groups, "").length, groups.length);
});

test("R7 C1: the board's More menu leads with Commands… only when a sheet can open", () => {
  const on = buildMenu("board-menu", { commands: true });
  assert.equal(flattenMenu(on)[0].id, "plexus-commands");
  assert.equal(on[0].note, "Roam palette: Plexus Diagram: Commands…");
  assert.equal(on[1].separator, true);
  assert.equal(flattenMenu(buildMenu("board-menu", {})).some((item) => item.id === "plexus-commands"), false);
});
