import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../src/css/atlas-convert.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const core = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

const rules = (text) => [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
const decls = (body) => body.split(";").map((d) => d.trim()).filter(Boolean).map((d) => {
  const at = d.indexOf(":");
  return [d.slice(0, at).trim(), d.slice(at + 1).trim()];
});
const tokensIn = (selector) => {
  const rule = rules(core).find((r) => r.selector.split(",").map((s) => s.trim()).includes(selector));
  return new Set(decls(rule?.body || "").map(([k]) => k).filter((k) => k.startsWith("--pxd-")));
};

test("D5: the Convert dialog's buttons use token colours with two classes, in every state, readable in both themes", () => {
  const btnRules = rules(css).filter((r) => r.selector.includes("convert__btn"));
  assert.ok(btnRules.length >= 4);
  const states = new Set();
  const used = new Set();
  for (const r of btnRules) {
    for (const sel of r.selector.split(",").map((s) => s.trim())) {
      const classes = (sel.split(":")[0].match(/\.[a-z0-9_-]+/gi) || []).length;
      assert.ok(classes >= 2, `"${sel}" needs two classes to beat Roam's button colour`);
      for (const s of ["hover", "disabled", "focus-visible"]) if (sel.includes(`:${s}`)) states.add(s);
    }
    for (const [prop, value] of decls(r.body)) {
      if (!/^(color|background|background-color|border-color|outline)$/.test(prop)) continue;
      assert.notEqual(value, "inherit", `${r.selector} ${prop}: inherit loses to Roam's button rule`);
      const vars = value.match(/var\(--pxd-[a-z-]+\)/g) || [];
      assert.ok(vars.length > 0, `${r.selector} ${prop}: ${value} is not a token`);
      assert.ok(!/#[0-9a-f]{3,8}\b|rgb|hsl/i.test(value.replace(/var\([^)]*\)/g, "")), `${r.selector} ${prop}: ${value}`);
      for (const v of vars) used.add(v.slice(4, -1));
    }
  }
  assert.deepEqual([...states].sort(), ["disabled", "focus-visible", "hover"]);
  assert.ok(!/color:\s*inherit/.test(btnRules.map((r) => r.body).join("\n")));
  const light = tokensIn(".pxd-tokens");
  const dark = tokensIn(".pxd-tokens.pxd-tokens--dark");
  for (const token of used) {
    assert.ok(light.has(token), `${token} has a light value`);
    assert.ok(dark.has(token), `${token} has a dark value`);
  }
});
