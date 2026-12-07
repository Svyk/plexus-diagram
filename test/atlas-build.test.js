// Atlas section 10: the Atlas is a lazy piece in the Pages build, its styles go with it, the token rules stay in the
// core stylesheet, start code never spells the Atlas class prefix, and the Depot bundle carries it with no eval.
// Reads the checked-in artifacts; `npm run verify:generated` keeps them in step with the sources.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { build as esbuild } from "esbuild";

import { bundleBuildOptions } from "../build.mjs";
import { PIECES, assignModules } from "../scripts/pieces.mjs";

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

// Levels (docs/spec-plexus-levels.md section 13): the name tree and the layout load with the Atlas piece, never with the
// core bundle, and the route (start code) imports neither.
test("levels: atlas-names.js and atlas-layout.js are in the atlas piece, not the core bundle", async () => {
  const scan = await esbuild({ ...bundleBuildOptions({ metafile: true }), minify: false });
  const plan = assignModules(scan.metafile, PIECES, "src/extension.js");
  for (const path of ["src/model/atlas-names.js", "src/model/atlas-layout.js"]) {
    assert.ok(scan.metafile.inputs[path], `${path} is in the build`);
    assert.equal(plan.core.has(path), false, `${path} is not core`);
    assert.equal(plan.owner.get(path), "atlas", `${path} goes with the atlas piece`);
  }
  const route = read("src/model/atlas-route.js");
  assert.equal(/from\s+"\.\/atlas-(names|layout)\.js"/.test(route), false, "the route imports neither");
  assert.equal(route.includes("pxd-atlas"), false);
});
