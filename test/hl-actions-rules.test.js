// Poster P7 item 1: highlight rules. A board setting in its props (off by default, one per board): colour -> action.
// The board menu's "Highlight actions…" opens an editor; suggested rules are offered and never on until Save; Save is
// one props write and one undo step.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import {
  HL_ACTIONS, HL_DEFAULT_RULES, HL_RULE_COLORS, HL_RULES_KEY, hlRuleFor, normalizeHlRules, readHlRules, withHlRules,
} from "../src/model/hl-rules.js";
import { openHlRulesEditor } from "../src/view/hl-actions-editor.js";
import { buildMenu, flattenMenu } from "../src/view/menu-model.js";
import { ANNOT_COLORS } from "../src/model/pdf-annot-read.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => resetSessions());

const ids = (kind, ctx) => flattenMenu(buildMenu(kind, ctx)).map((row) => row.id);
const row = (kind, ctx, id) => flattenMenu(buildMenu(kind, ctx)).find((r) => r.id === id);

async function setup(props = { plexus: { v: 2 } }) {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props, children: [{ uid: "card1", string: "alpha", props: { plexus: { x: 0, y: 0, w: 60, h: 40 } } }] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  await session.ready;
  return { fake, host, session };
}

test("the rule colours are Roam's highlighter colours; the suggestions map green, orange (red) and purple", () => {
  assert.deepEqual([...HL_RULE_COLORS].sort(), [...ANNOT_COLORS].sort());
  assert.deepEqual(HL_DEFAULT_RULES.map((r) => [r.color, r.action]), [["green", "find-cited"], ["red", "skeptical"], ["purple", "ask"]]);
  assert.deepEqual(HL_ACTIONS, ["find-cited", "skeptical", "ask"]);
});

test("rules normalize to one known action per known colour; an empty list takes the key off (off)", () => {
  const list = normalizeHlRules([{ color: "purple", action: "ask" }, { color: "green", action: "find-cited" }, { color: "green", action: "ask" }, { color: "pink", action: "ask" }, { color: "red", action: "summarize" }]);
  assert.deepEqual(list, [{ color: "green", action: "find-cited" }, { color: "purple", action: "ask" }]);
  assert.equal(hlRuleFor(list, "green"), "find-cited");
  assert.equal(hlRuleFor(list, "yellow"), "");
  assert.deepEqual(readHlRules({ v: 2 }), [], "no key: off");
  const on = withHlRules({ v: 2, locked: true }, list);
  assert.equal(on.v, 2);
  assert.equal(on.locked, true, "merge-write keeps the other board props");
  assert.deepEqual(on[HL_RULES_KEY], list);
  assert.ok(!(HL_RULES_KEY in withHlRules(on, [])));
});

test("a board starts with no rules; setHlRules is one props write, one undo step, and keeps the board's other props", async () => {
  const { host, session } = await setup({ plexus: { v: 2, bg: "dots" } });
  assert.deepEqual(session.hlRules(), []);
  const before = host.stats.writes;
  await session.setHlRules(HL_DEFAULT_RULES);
  assert.equal(host.stats.writes - before, 1);
  assert.equal(host.stats.lastAction.writes, 1);
  assert.deepEqual(session.hlRules(), normalizeHlRules([...HL_DEFAULT_RULES]));
  const stored = host.pullProps?.("b1");
  assert.equal(stored?.plexus?.bg ?? stored?.bg, "dots");
  await session.setHlRules([]);
  assert.deepEqual(session.hlRules(), []);
});

test("Highlight actions… is in the board menu and the canvas Board submenu, ticked when rules are on", () => {
  assert.ok(ids("board-menu", {}).includes("hl-actions"));
  assert.ok(ids("canvas", {}).includes("hl-actions"));
  assert.equal(row("board-menu", { hlRulesOn: true }, "hl-actions").checked, true);
  assert.equal(row("canvas", {}, "hl-actions").checked, undefined);
});

test("the editor shows the board's rules, offers the suggestions without saving them, and saves on Save", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const saved = [];
    let closed = 0;
    const ed = openHlRulesEditor({ doc: stub.document, win: stub.window, rules: [{ color: "blue", action: "ask" }], onSave: async (list) => { saved.push(list); }, onClose: () => { closed += 1; } });
    stub.document.body.append(ed.el);
    const picks = [...ed.el.querySelectorAll(".pxd-hlrules__pick")];
    assert.equal(picks.length, 5);
    assert.deepEqual(ed.value(), [{ color: "blue", action: "ask" }]);
    ed.el.querySelector(".pxd-hlrules__suggest").dispatchEvent({ type: "click", preventDefault() {}, stopPropagation() {} });
    assert.deepEqual(saved, [], "suggested rules are not saved by being offered");
    assert.deepEqual(ed.value(), normalizeHlRules([...HL_DEFAULT_RULES]));
    ed.el.querySelector(".pxd-hlrules__save").dispatchEvent({ type: "click", preventDefault() {}, stopPropagation() {} });
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(saved, [normalizeHlRules([...HL_DEFAULT_RULES])]);
    assert.equal(closed, 1);
  } finally { restore(); }
});

test("keys typed in the editor are its own (Roam never sees them); Escape closes without saving", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    let saved = 0;
    let closed = 0;
    const ed = openHlRulesEditor({ doc: stub.document, win: stub.window, rules: [], onSave: () => { saved += 1; }, onClose: () => { closed += 1; } });
    stub.document.body.append(ed.el);
    const pick = ed.el.querySelector(".pxd-hlrules__pick");
    let roam = 0;
    stub.document.addEventListener("keydown", () => { roam += 1; });
    let stopped = 0;
    stub.window.dispatchEvent({ type: "keydown", key: "ArrowDown", target: pick, stopPropagation() { stopped += 1; }, preventDefault() {} });
    assert.ok(stopped >= 1, "a key inside the dialog stops in the window capture phase");
    stub.window.dispatchEvent({ type: "keydown", key: "Escape", target: pick, stopPropagation() {}, preventDefault() {} });
    assert.equal(closed, 1);
    assert.equal(saved, 0);
    assert.equal(ed.isOpen(), false);
  } finally { restore(); }
});

test("the board wires the editor: Save writes the rules and the reader takes what it shows as seen", async () => {
  const { readFileSync } = await import("node:fs");
  const view = readFileSync(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  assert.match(view, /case "hl-actions": openHlEditor\(\); break;/);
  assert.match(view, /await session\.setHlRules\?\.\(list\);/);
  assert.match(view, /readPane\?\.armHighlights\?\.\(\)/);
  assert.match(view, /closeHlEditor\(\);/);
});
