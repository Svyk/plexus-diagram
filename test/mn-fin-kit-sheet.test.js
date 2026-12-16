// FIN-2: the vendored margin kit's styles load with the reader piece, never at start, and a web or EPUB pane that opens
// first (no PDF reader before it) still gets them. Reads the checked-in Pages bundle; `npm run verify:generated` keeps
// it in step with the sources.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { build as esbuild } from "esbuild";
import { deflateSync, inflateSync, strFromU8, strToU8 } from "fflate";

import { bundleBuildOptions } from "../build.mjs";
import { PIECES, assignModules } from "../scripts/pieces.mjs";
import { pieceLoad, pieceTable, removePieceStyles } from "../src/piece-loader.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const KIT = "src/vendor/margin/kit/";
const mgnTokens = (css) => new Set(css.match(/\.mgn-[\w-]+/g) || []);

// The piece table as the Pages build wrote it: name -> { roots, code, css } (base64 deflate).
function builtTable() {
  const js = read("deploy/extension.js");
  const out = {};
  const re = /([a-z]+):\{roots:(\{[^}]*\}),code:"([A-Za-z0-9+/=]*)",css:"([A-Za-z0-9+/=]*)"\}/g;
  for (let m; (m = re.exec(js));) out[m[1]] = { roots: JSON.parse(m[2].replace(/([{,])([\w$]+):/g, '$1"$2":')), code: m[3], css: m[4] };
  return out;
}
const inflate = (b64) => (b64 ? strFromU8(inflateSync(Buffer.from(b64, "base64"))) : "");

test("every module that imports the kit, and the kit itself, belongs to the reader piece", async () => {
  const scan = await esbuild({ ...bundleBuildOptions({ metafile: true }), minify: false });
  const plan = assignModules(scan.metafile, PIECES, "src/extension.js");
  const kit = Object.keys(scan.metafile.inputs).filter((p) => p.startsWith(KIT));
  assert.ok(kit.length > 3, "the kit is in the build");
  const importers = Object.entries(scan.metafile.inputs)
    .filter(([path, input]) => !path.startsWith(KIT) && input.imports.some((i) => i.path.startsWith(KIT)))
    .map(([path]) => path);
  for (const path of ["src/view/text-margin.js", "src/view/read-margin.js"]) assert.ok(importers.includes(path), `${path} imports the kit`);
  for (const path of [...kit, ...importers, "src/margin/kit-host.js", "src/view/web-pane.js", "src/view/epub-pane.js"]) {
    assert.equal(plan.core.has(path), false, `${path} is not start code`);
    assert.equal(plan.owner.get(path), "read", `${path} goes with the reader piece`);
  }
});

test("Pages build: no kit rule in the start sheet; the reader piece's sheet has all of them, @container included", () => {
  const start = read("deploy/extension.css");
  assert.equal(mgnTokens(start).size, 0, "no .mgn- selector at start");
  const kitCss = read("src/vendor/margin/kit/kit.css");
  const piece = inflate(builtTable().read?.css);
  const have = mgnTokens(piece);
  for (const token of mgnTokens(kitCss)) assert.ok(have.has(token), `${token} is in the reader piece's sheet`);
  const containers = kitCss.match(/@container\s+[\w-]+/g) || [];
  assert.ok(containers.length > 0, "the kit uses a container query");
  for (const c of containers) assert.ok(piece.replace(/\s+/g, " ").includes(c.replace(/\s+/g, " ")), `${c} wrapper kept`);
});

test("Depot build: one sheet that carries the kit rules", () => {
  const depot = read("extension.css");
  for (const token of mgnTokens(read("src/vendor/margin/kit/kit.css"))) assert.ok(depot.includes(token), token);
});

test("a web or EPUB pane opened first adds the kit's rules (no PDF reader before it)", () => {
  const built = builtTable().read;
  for (const root of ["src/view/web-pane.js", "src/view/epub-pane.js"]) {
    assert.ok(built.roots[root], `${root} is a root of the reader piece`);
    const appended = [];
    const prevDoc = globalThis.document;
    globalThis.document = { head: { appendChild: (el) => appended.push(el) }, createElement: () => ({ setAttribute() {}, textContent: "", remove() {} }) };
    try {
      const names = Object.values(built.roots);
      const code = Buffer.from(deflateSync(strToU8(`return { ${names.map((n) => `${n}: { n: ${JSON.stringify(n)} }`).join(", ")} };`))).toString("base64");
      pieceTable({ read: { roots: built.roots, code, css: built.css } }, {});
      assert.ok(pieceLoad("read", root), "the root loads");
      assert.equal(appended.length, 1, "one sheet added");
      const sheet = mgnTokens(appended[0].textContent);
      for (const token of mgnTokens(read("src/vendor/margin/kit/kit.css"))) assert.ok(sheet.has(token), `the added sheet holds ${token}`);
    } finally {
      removePieceStyles();
      globalThis.document = prevDoc;
    }
  }
});

test("start code names no kit class (a kit class spelled there keeps the kit's rules in the start sheet)", () => {
  // Piece code is deflated and base64 in the bundle, and base64 has no "-", so any "mgn-" text here is start code.
  const start = read("deploy/extension.js");
  const named = [...mgnTokens(read("src/vendor/margin/kit/kit.css"))].map((t) => t.slice(1)).filter((t) => start.includes(t));
  assert.deepEqual(named, [], "start code spells these kit classes; ask the reader piece instead (epubPane.inMargin)");
});
