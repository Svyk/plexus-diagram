// R5 Lane E review fixes: regression tests for items 1-11.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const OUTLINE_CSS = readFileSync(new URL("../src/css/ux3-outline.css", import.meta.url), "utf8");
const PAGE_EDIT_CSS = readFileSync(new URL("../src/css/page-edit.css", import.meta.url), "utf8");

function splitTopLevel(text) {
  const out = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "(") depth += 1;
    else if (ch === ")" && depth > 0) depth -= 1;
    else if (ch === "," && depth === 0) {
      const part = text.slice(start, i).trim();
      if (part) out.push(part);
      start = i + 1;
    }
  }
  const tail = text.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

function parseCssRules(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(clean))) {
    const selectors = splitTopLevel(m[1]);
    rules.push({ selectorText: m[1].trim(), selectors, body: m[2].trim() });
  }
  return rules;
}

// Compute (id, class/attr/pseudo-class, element) specificity of a single selector (taking max inside :is/:not).
function specificityOf(sel) {
  const s = sel.trim();
  let a = 0; let b = 0; let c = 0;
  // Handle :is(...) and :not(...) recursively by picking highest-specificity branch.
  const stripped = s.replace(/:(?:is|not)\(([^()]*)\)/g, (_, inner) => {
    let best = [0, 0, 0];
    for (const part of inner.split(",")) {
      const sp = specificityOf(part);
      if (sp[0] > best[0] || (sp[0] === best[0] && (sp[1] > best[1] || (sp[1] === best[1] && sp[2] > best[2])))) {
        best = sp;
      }
    }
    a += best[0]; b += best[1]; c += best[2];
    return " ";
  });
  a += (stripped.match(/#[A-Za-z0-9_-]+/g) || []).length;
  b += (stripped.match(/\.[A-Za-z0-9_-]+/g) || []).length;
  b += (stripped.match(/\[[^\]]+\]/g) || []).length;
  b += (stripped.match(/:(?!:)[A-Za-z0-9_-]+/g) || []).length;
  const noPseudoEl = stripped.replace(/::[A-Za-z0-9_-]+/g, () => { c += 1; return " "; });
  const cleaned = noPseudoEl.replace(/#[A-Za-z0-9_-]+|\.[A-Za-z0-9_-]+|\[[^\]]+\]|:[A-Za-z0-9_-]+/g, " ");
  c += (cleaned.match(/\b[A-Za-z][A-Za-z0-9_-]*\b/g) || []).length;
  return [a, b, c];
}

function cmpSpec(x, y) {
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

test("E-fix #1: collapsed bullets keep their ring in page-card editors (unfocused and focused)", () => {
  const rules = parseCssRules(OUTLINE_CSS);
  const ringRules = rules.filter((r) =>
    r.selectorText.includes(".pxd-page-edit")
    && r.selectorText.includes(".rm-bullet--closed")
    && r.selectorText.includes(".rm-bullet__inner")
    && /box-shadow:\s*0\s+0\s+0\s+3px/.test(r.body),
  );
  assert.ok(ringRules.length > 0, "closed-bullet ring rule exists");

  // Compute max ring specificity for unfocused and focused states.
  let maxUnfocusedRing = [0, 0, 0];
  let maxFocusedRing = [0, 0, 0];
  for (const r of ringRules) {
    for (const sel of r.selectors) {
      const sp = specificityOf(sel);
      if (sel.includes(":focus-within") || sel.includes(".rm-block--focused")) {
        if (cmpSpec(sp, maxFocusedRing) > 0) maxFocusedRing = sp;
      } else {
        if (cmpSpec(sp, maxUnfocusedRing) > 0) maxUnfocusedRing = sp;
        if (cmpSpec(sp, maxFocusedRing) > 0) maxFocusedRing = sp;
      }
    }
  }

  // Every box-shadow: none rule targeting .rm-bullet__inner in .pxd-page-edit must either
  // exclude .rm-bullet--closed via :not(.rm-bullet--closed) or lose in specificity to the ring rule.
  const noneRules = rules.filter((r) =>
    r.selectorText.includes(".pxd-page-edit")
    && r.selectorText.includes(".rm-bullet__inner")
    && /box-shadow:\s*none/.test(r.body),
  );
  assert.ok(noneRules.length > 0, "open-bullet box-shadow lock still exists");
  for (const r of noneRules) {
    for (const sel of r.selectors) {
      if (sel.includes(":not(.rm-bullet--closed)")) continue;
      const sp = specificityOf(sel);
      const isFocused = sel.includes(":focus-within") || sel.includes(".rm-block--focused");
      const ringSpec = isFocused ? maxFocusedRing : maxUnfocusedRing;
      assert.ok(
        cmpSpec(ringSpec, sp) > 0,
        `box-shadow: none rule (${sp.join(",")}) beats closed-bullet ring (${ringSpec.join(",")}) for selector: ${sel}`,
      );
    }
  }
});

test("E-fix #9: page-edit.css scopes textarea rule to .rm-block-main and leaves CodeMirror textarea untouched", () => {
  const rules = parseCssRules(PAGE_EDIT_CSS);
  const taRules = rules.filter((r) => /\btextarea\b/.test(r.selectorText));
  assert.ok(taRules.length > 0, "page-edit.css styles block textareas");
  for (const r of taRules) {
    for (const sel of r.selectors) {
      if (!/\btextarea\b/.test(sel)) continue;
      // No bare `textarea` inside :is(...) (which would catch CodeMirror's hidden textarea).
      assert.doesNotMatch(sel, /:is\((?:[^)]*,\s*)?textarea(?:\s*,|\s*\))/, `bare textarea in :is() matches CodeMirror: ${sel}`);
      if (!/textarea\.(?:rm-block-input|rm-block__input)/.test(sel)) {
        assert.match(sel, /\.rm-block-main\b[^,]*\btextarea\b/, `unclassed textarea must be scoped under .rm-block-main: ${sel}`);
        assert.match(sel, /:not\(\.CodeMirror\s+textarea\)/, `textarea rule must exclude CodeMirror hidden textarea: ${sel}`);
      }
    }
  }
});
