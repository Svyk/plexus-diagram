// Copies the shared margin-note code from the roam-margin-notes repository into src/vendor/margin/.
// Usage: node tools/vendor-margin.mjs <source repository> <commit>
// Files are read from the commit (git show), never from the source working tree, and copied byte for byte.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEST = join(root, "src/vendor/margin");

const git = (repo, args, options = {}) => execFileSync("git", ["-C", repo, ...args], { maxBuffer: 64 * 1024 * 1024, ...options });

function main() {
  const [repoArg, commitArg] = process.argv.slice(2);
  if (!repoArg || !commitArg) {
    console.error("usage: node tools/vendor-margin.mjs <source repository> <commit>");
    process.exit(2);
  }
  const repo = resolve(repoArg);
  const commit = git(repo, ["rev-parse", "--verify", `${commitArg}^{commit}`]).toString("utf8").trim();
  const listed = git(repo, ["ls-tree", "-r", "--name-only", commit, "src/core", "src/kit"]).toString("utf8").split("\n").filter(Boolean);
  const wanted = listed.filter((path) => /^src\/core\/[^/]+\.js$/.test(path) || /^src\/kit\/[^/]+\.js$/.test(path) || path === "src/kit/kit.css");
  if (!wanted.length) throw new Error(`no src/core or src/kit files in ${commit}`);

  const files = {};
  const keep = new Set();
  for (const path of wanted) {
    const target = path.replace(/^src\//, "");
    const bytes = git(repo, ["show", `${commit}:${path}`]);
    const out = join(DEST, target);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, bytes);
    files[target] = createHash("sha256").update(bytes).digest("hex");
    keep.add(target);
  }
  for (const dir of ["core", "kit"]) {
    for (const name of readdirSync(join(DEST, dir), { withFileTypes: true })) {
      if (name.isFile() && !keep.has(`${dir}/${name.name}`)) rmSync(join(DEST, dir, name.name));
    }
  }

  const manifest = {
    source: "roam-margin-notes",
    commit,
    date: new Date().toISOString().slice(0, 10),
    files: Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1))),
  };
  writeFileSync(join(DEST, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(join(DEST, "SOURCE.md"), [
    "# Margin notes code, copied",
    "",
    "`core/` (pure logic) and `kit/` (DOM pieces and `kit.css`) are copied byte for byte from the roam-margin-notes repository.",
    "",
    `Commit: ${commit}`,
    "",
    "Never edit here; fix in roam-margin-notes and run the tool again:",
    "",
    "    node tools/vendor-margin.mjs <path to roam-margin-notes> <commit>",
    "",
    "`manifest.json` records the sha256 of every file; `test/vendor-margin.test.js` checks it.",
    "",
  ].join("\n"));
  console.log(`vendored ${Object.keys(files).length} files from ${commit}`);
}

main();
