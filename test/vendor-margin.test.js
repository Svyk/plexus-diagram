import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import test from "node:test";

const DIR = new URL("../src/vendor/margin/", import.meta.url);
const ROOT = DIR.pathname;
const manifest = JSON.parse(readFileSync(new URL("manifest.json", DIR), "utf8"));

function listed(dir = "") {
  const out = [];
  for (const entry of readdirSync(new URL(dir, DIR), { withFileTypes: true })) {
    const path = `${dir}${entry.name}`;
    if (entry.isDirectory()) out.push(...listed(`${path}/`));
    else out.push(path);
  }
  return out;
}

const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "");

const copied = Object.keys(manifest.files);

test("every manifest file exists with the recorded sha256", () => {
  assert.ok(copied.length > 0);
  for (const file of copied) {
    const sum = createHash("sha256").update(readFileSync(new URL(file, DIR))).digest("hex");
    assert.equal(sum, manifest.files[file], `${file} was edited; fix roam-margin-notes and run tools/vendor-margin.mjs again`);
  }
});

test("no file in the folder is missing from the manifest", () => {
  const extra = listed().filter((file) => file !== "manifest.json" && file !== "SOURCE.md" && !(file in manifest.files));
  assert.deepEqual(extra, []);
});

test("SOURCE.md names the manifest commit", () => {
  assert.match(manifest.commit, /^[0-9a-f]{40}$/);
  assert.ok(readFileSync(new URL("SOURCE.md", DIR), "utf8").includes(manifest.commit));
});

test("no import in the folder leaves it", () => {
  for (const file of copied.filter((f) => f.endsWith(".js"))) {
    const text = readFileSync(new URL(file, DIR), "utf8");
    const specs = [...text.matchAll(/^\s*(?:import|export)\s[^"'\n]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1]);
    specs.push(...[...text.matchAll(/^\s*import\s*["']([^"']+)["']/gm)].map((m) => m[1]));
    specs.push(...[...text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]));
    for (const spec of specs) {
      assert.ok(spec.startsWith("./") || spec.startsWith("../"), `${file} imports ${spec}`);
      const target = resolve(ROOT, file, "..", spec);
      assert.ok(!relative(ROOT, target).startsWith(".."), `${file} imports ${spec}, outside the folder`);
      assert.ok(relative(ROOT, target) in manifest.files, `${file} imports ${spec}, not in the manifest`);
    }
  }
});

test("core never mentions document, window or roamAlphaAPI", () => {
  for (const file of copied.filter((f) => f.startsWith("core/"))) {
    const text = code(readFileSync(new URL(file, DIR), "utf8"));
    for (const word of ["document", "window", "roamAlphaAPI"]) assert.ok(!new RegExp(`\\b${word}\\b`).test(text), `${file} mentions ${word}`);
  }
});

test("kit never mentions roamAlphaAPI", () => {
  for (const file of copied.filter((f) => f.startsWith("kit/"))) {
    assert.ok(!/roamAlphaAPI/.test(code(readFileSync(new URL(file, DIR), "utf8"))), `${file} mentions roamAlphaAPI`);
  }
});
