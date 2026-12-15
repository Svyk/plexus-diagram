// Poster P7 item 7: speed. Nothing runs at board open; the rule check a new highlight pays stays under 1 ms; the
// actions, their prompts and the editor travel in the lazy piece hlact. Start code never spells pxd-atlas.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { PIECES } from "../scripts/pieces.mjs";
import { HL_DEFAULT_RULES, hlRuledRows, hlRuleFor, normalizeHlRules } from "../src/model/hl-rules.js";
import { stopwatch } from "./fixtures/cpu-clock.js";

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("the rule check for a new highlight takes under 1 ms, even for a page of 200 highlights", () => {
  const rules = normalizeHlRules([...HL_DEFAULT_RULES]);
  const colors = ["yellow", "red", "green", "blue", "purple"];
  const rows = Array.from({ length: 200 }, (_, i) => ({ uid: `h${i}`, color: colors[i % 5] }));
  hlRuledRows(rules, rows);
  const elapsed = stopwatch();
  let hits = 0;
  for (let i = 0; i < 20; i += 1) hits += hlRuledRows(rules, rows).length;
  hits += hlRuleFor(rules, "green") ? 1 : 0;
  assert.ok(elapsed() / 20 < 1, `rule check ${(elapsed() / 20).toFixed(3)} ms`);
  assert.equal(hits, 20 * 120 + 1);
});

test("the actions, prompts and editor are the lazy piece hlact; the rules module stays in core", () => {
  for (const path of ["src/model/hl-actions.js", "src/view/hl-actions.js", "src/view/hl-actions-editor.js"]) assert.ok(PIECES.hlact.includes(path), path);
  for (const list of Object.values(PIECES)) assert.ok(!list.includes("src/model/hl-rules.js"), "hl-rules.js is read by the session");
  const built = readFileSync(new URL("../deploy/extension.js", import.meta.url), "utf8");
  assert.ok(built.includes("hlact:{"), "the piece table has the hlact piece");
  assert.ok(!built.includes("What evidence would change it") && !built.includes("Use suggested"), "the prompt and the editor's words are inside the piece");
  for (const path of ["src/model/hl-rules.js", "src/model/hl-actions.js", "src/view/hl-actions.js", "src/view/hl-actions-editor.js", "src/css/hl-actions.css"]) {
    assert.ok(!src(path).includes("pxd-atlas"), path);
  }
});

test("board open reads the rules only when a menu or a new highlight asks; the runner is made on first use", () => {
  const view = src("src/view/board-view.js");
  assert.match(view, /const ensureHlRunner = \(\) => \{/);
  assert.match(view, /if \(hlRunner \|\| disposed\) return hlRunner;/);
  const css = src("src/css/hl-actions.css");
  assert.doesNotMatch(css, /:has\(/);
  assert.doesNotMatch(css, /overflow\s*:/);
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, "colours come from --pxd-* tokens");
});
