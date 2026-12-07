// Atlas section 10: the Atlas is a lazy piece in the Pages build, its styles go with it, the token rules stay in the
// core stylesheet, start code never spells the Atlas class prefix, and the Depot bundle carries it with no eval.
// Reads the checked-in artifacts; `npm run verify:generated` keeps them in step with the sources.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { PIECES } from "../scripts/pieces.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the atlas piece names the index, actions, view, convert-all and the dialog; start code is not in it", () => {
  const atlas = PIECES.atlas;
  for (const path of ["src/model/atlas-index.js", "src/model/atlas-actions.js", "src/view/atlas-view.js", "src/model/convert-all.js", "src/model/convert-run.js", "src/view/convert-dialog.js"]) {
    assert.ok(atlas.includes(path), path);
  }
  for (const path of ["src/atlas-shell.js", "src/model/atlas-route.js", "src/view/atlas-tab.js"]) assert.ok(!atlas.includes(path), path);
});

test("Pages build: no Atlas rule in the core stylesheet, the token rules and the sidebar entry are there", () => {
  const css = read("deploy/extension.css");
  assert.equal(css.includes("pxd-atlas"), false, "atlas.css and atlas-convert.css load with the piece");
  assert.match(css, /\.pxd-root,\.pxd-tokens\{/, "the board tokens are shared with the Atlas root");
  assert.ok(css.includes(".pxd-nav-diagrams"), "the sidebar entry's rules are core");
  const js = read("deploy/extension.js");
  assert.equal(js.includes("pxd-atlas"), false, "start code never spells the Atlas class prefix (the piece is deflated)");
  assert.ok(js.includes("atlas:{"), "the piece table has the atlas piece");
});

test("Depot build: one bundle with the Atlas in it and no eval", () => {
  const js = read("extension.js");
  assert.ok(js.includes("pxd-atlas"), "the Atlas view is in the Depot bundle");
  assert.equal(/\beval\(|new Function\(/.test(js), false);
  assert.ok(read("extension.css").includes(".pxd-atlas"), "and its styles");
});
