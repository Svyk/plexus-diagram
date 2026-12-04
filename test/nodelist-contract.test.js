import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const srcDir = join(root, "src");
const SKIP = join(srcDir, "changelog-text.js");
const BAD = /querySelectorAll\([^)]*\)\.(find|filter|map|some|every|reduce|flatMap|slice|includes|indexOf)\(/;

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (p.endsWith(".js") && p !== SKIP) out.push(p);
  }
  return out;
}

test("querySelectorAll results are never used with array-only methods", () => {
  const bad = [];
  for (const file of walk(srcDir)) {
    readFileSync(file, "utf8").split("\n").forEach((line, i) => {
      if (BAD.test(line)) bad.push(`${relative(root, file)}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(bad, [], `NodeList has no array methods; spread it first:\n${bad.join("\n")}`);
});
