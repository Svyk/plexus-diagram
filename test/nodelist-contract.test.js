import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const srcDir = join(root, "src");
const SKIP = join(srcDir, "changelog-text.js");
const METHODS = /^(?:find|filter|map|some|every|reduce|flatMap|slice|includes|indexOf)\s*\(/;
const DOM_PROP_ALL = /\.(childNodes|classList)\s*(?:\?\.|\.)\s*(find|filter|map|some|every|reduce|flatMap|slice|includes|indexOf)\s*\(/g;
const DOM_PROP_CHILDREN = /\.children\s*(?:\?\.|\.)\s*(find|filter|map|some|every|reduce|flatMap|slice|includes|indexOf)\s*\(/g;

function stripComments(src) {
  let out = "";
  let i = 0;
  let quote = "";
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];
    if (quote) {
      out += ch;
      if (ch === "\\" && i + 1 < src.length) { out += next; i += 2; continue; }
      if (ch === quote) quote = "";
      i += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < src.length && src[i] !== "\n") { out += " "; i += 1; }
      continue;
    }
    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) {
        out += src[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      if (i < src.length) { out += "  "; i += 2; }
      continue;
    }
    if (ch === "\"" || ch === "'" || ch === "`") quote = ch;
    out += ch;
    i += 1;
  }
  return out;
}

function findViolations(src, relPath) {
  const clean = stripComments(src);
  const lines = src.split("\n");
  const hits = [];
  const lineOf = (idx) => clean.slice(0, idx).split("\n").length;

  const qsaRe = /querySelectorAll\s*\(/g;
  let m;
  while ((m = qsaRe.exec(clean))) {
    let i = m.index + m[0].length;
    let depth = 1;
    let quote = "";
    while (i < clean.length && depth > 0) {
      const ch = clean[i];
      if (quote) {
        if (ch === "\\") i += 1;
        else if (ch === quote) quote = "";
      } else if (ch === "\"" || ch === "'" || ch === "`") {
        quote = ch;
      } else if (ch === "(") {
        depth += 1;
      } else if (ch === ")") {
        depth -= 1;
      }
      i += 1;
    }
    if (depth !== 0) continue;
    const tail = clean.slice(i);
    const dot = /^\s*(?:\?\.|\.)\s*/.exec(tail);
    if (dot && METHODS.test(tail.slice(dot[0].length))) {
      const ln = lineOf(m.index);
      hits.push(`${relPath}:${ln}: ${(lines[ln - 1] || "").trim()}`);
    }
  }

  DOM_PROP_ALL.lastIndex = 0;
  while ((m = DOM_PROP_ALL.exec(clean))) {
    const ln = lineOf(m.index);
    hits.push(`${relPath}:${ln}: ${(lines[ln - 1] || "").trim()}`);
  }
  // src/model/ and the vendored margin core are pure logic: `children` there is a tree-node array.
  if (!relPath.startsWith("src/model/") && !relPath.startsWith("src/vendor/margin/core/")) {
    DOM_PROP_CHILDREN.lastIndex = 0;
    while ((m = DOM_PROP_CHILDREN.exec(clean))) {
      const ln = lineOf(m.index);
      hits.push(`${relPath}:${ln}: ${(lines[ln - 1] || "").trim()}`);
    }
  }
  return hits;
}

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (p.endsWith(".js") && p !== SKIP) out.push(p);
  }
  return out;
}

test("nodelist contract scanner catches :not(...), multiline chains, children, childNodes and classList", () => {
  assert.equal(findViolations('root.querySelectorAll(".row:not(.hidden)").filter(fn)', "src/view/x.js").length, 1);
  assert.equal(findViolations('root.querySelectorAll(".row")\n  .map(fn)', "src/view/x.js").length, 1);
  assert.equal(findViolations("list.children.find(fn)", "src/view/x.js").length, 1);
  assert.equal(findViolations("list.childNodes\n  .map(fn)", "src/view/x.js").length, 1);
  assert.equal(findViolations('el.classList.includes("a")', "src/view/x.js").length, 1);
  assert.equal(findViolations('[...root.querySelectorAll(".row:not(.hidden)")].filter(fn)', "src/view/x.js").length, 0);
  assert.equal(findViolations("[...list.children].find(fn)", "src/view/x.js").length, 0);
  assert.equal(findViolations("const c = n.children.map(clone)", "src/vendor/margin/core/plan.js").length, 0);
  assert.equal(findViolations("list.children.find(fn)", "src/vendor/margin/kit/column.js").length, 1);
});

test("querySelectorAll, children, childNodes and classList are never used with array-only methods", () => {
  const bad = [];
  for (const file of walk(srcDir)) {
    const rel = relative(root, file).replace(/\\/g, "/");
    bad.push(...findViolations(readFileSync(file, "utf8"), rel));
  }
  assert.deepEqual(bad, [], `NodeList/HTMLCollection/DOMTokenList has no array methods; spread it first:\n${bad.join("\n")}`);
});
