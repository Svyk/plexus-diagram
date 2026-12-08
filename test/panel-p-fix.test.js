import assert from "node:assert/strict";
import test from "node:test";

import { readCss } from "../build.mjs";

// Minimal CSS cascade evaluator for .pxd-* class/attribute/not selectors:
// parses top-level rules from the concatenated stylesheet in source order,
// matches an ancestor chain of elements (each { classes: Set, attrs: Map }),
// and computes the winning value for a property by (specificity, order).
function parseCssRules(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [];
  let i = 0;
  let order = 0;
  const skipBlock = (start) => {
    let depth = 0;
    let j = start;
    while (j < clean.length) {
      if (clean[j] === "{") depth += 1;
      else if (clean[j] === "}") {
        depth -= 1;
        if (depth === 0) return j + 1;
      }
      j += 1;
    }
    return clean.length;
  };
  while (i < clean.length) {
    const brace = clean.indexOf("{", i);
    if (brace < 0) break;
    const prelude = clean.slice(i, brace).trim();
    const end = skipBlock(brace);
    const body = clean.slice(brace + 1, end - 1);
    i = end;
    if (!prelude || prelude.startsWith("@")) continue;
    const decls = new Map();
    for (const part of body.split(";")) {
      const colon = part.indexOf(":");
      if (colon < 0) continue;
      const prop = part.slice(0, colon).trim().toLowerCase();
      const val = part.slice(colon + 1).trim();
      if (prop && val) decls.set(prop, val);
    }
    for (const rawSel of prelude.split(",")) {
      const sel = rawSel.trim();
      if (sel) rules.push({ sel, decls, order: order += 1 });
    }
  }
  return rules;
}

function matchCompound(compound, el) {
  let rest = compound.trim();
  let spec = 0;
  // Strip :not(...)
  const notRe = /:not\(([^)]+)\)/g;
  let m;
  while ((m = notRe.exec(rest)) !== null) {
    const inner = matchCompound(m[1], el);
    if (inner.matched) return { matched: false, spec: 0 };
    spec += inner.spec;
  }
  rest = rest.replace(notRe, "");
  // Reject pseudo-classes we don't simulate (e.g. :hover, :focus-visible)
  if (/:/.test(rest)) return { matched: false, spec: 0 };
  // Attribute selectors [name] or [name="val"]
  const attrRe = /\[([^\]]+)\]/g;
  while ((m = attrRe.exec(rest)) !== null) {
    const expr = m[1].trim();
    const eq = expr.indexOf("=");
    if (eq < 0) {
      if (!el.attrs?.has(expr)) return { matched: false, spec: 0 };
    } else {
      const k = expr.slice(0, eq).trim();
      const v = expr.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
      if (el.attrs?.get(k) !== v) return { matched: false, spec: 0 };
    }
    spec += 1;
  }
  rest = rest.replace(attrRe, "");
  // Classes
  const classRe = /\.([a-zA-Z0-9_-]+)/g;
  while ((m = classRe.exec(rest)) !== null) {
    if (!el.classes?.has(m[1])) return { matched: false, spec: 0 };
    spec += 1;
  }
  rest = rest.replace(classRe, "").trim();
  // Tag name if any left
  if (rest && rest !== "*") {
    if (el.tag?.toLowerCase() !== rest.toLowerCase()) return { matched: false, spec: 0 };
    spec += 0.001;
  }
  return { matched: true, spec };
}

function matchSelector(sel, chain) {
  // Split into combinator tokens (" " or ">")
  const tokens = sel.replace(/\s*>\s*/g, " > ").trim().split(/\s+/);
  const parts = [];
  let combinator = null;
  for (const tok of tokens) {
    if (tok === ">") { combinator = ">"; continue; }
    parts.push({ compound: tok, combinator });
    combinator = " ";
  }
  if (!parts.length) return { matched: false, spec: 0 };
  const last = matchCompound(parts.at(-1).compound, chain.at(-1));
  if (!last.matched) return { matched: false, spec: 0 };
  let totalSpec = last.spec;
  let elIdx = chain.length - 2;
  for (let p = parts.length - 2; p >= 0; p -= 1) {
    const comb = parts[p + 1].combinator;
    if (comb === ">") {
      if (elIdx < 0) return { matched: false, spec: 0 };
      const res = matchCompound(parts[p].compound, chain[elIdx]);
      if (!res.matched) return { matched: false, spec: 0 };
      totalSpec += res.spec;
      elIdx -= 1;
    } else {
      let found = false;
      while (elIdx >= 0) {
        const res = matchCompound(parts[p].compound, chain[elIdx]);
        elIdx -= 1;
        if (res.matched) { totalSpec += res.spec; found = true; break; }
      }
      if (!found) return { matched: false, spec: 0 };
    }
  }
  return { matched: true, spec: totalSpec };
}

function winningProp(rules, chain, prop) {
  let winner = null;
  for (const r of rules) {
    if (!r.decls.has(prop)) continue;
    const m = matchSelector(r.sel, chain);
    if (!m.matched) continue;
    if (!winner || m.spec > winner.spec || (m.spec === winner.spec && r.order > winner.order)) {
      winner = { value: r.decls.get(prop), spec: m.spec, order: r.order, sel: r.sel };
    }
  }
  return winner;
}

const node = (classes, attrs = {}) => ({
  classes: new Set(classes.split(/\s+/).filter(Boolean)),
  attrs: new Map(Object.entries(attrs)),
});

test("P-fix #1: embedded Style panel wins over left-dock width and outline visibility rules", async () => {
  const css = await readCss();
  const rules = parseCssRules(css);

  // Left dock active: .pxd-root.pxd-root--docked.pxd-root--dock-left > .pxd-panel > .pxd-panel__pane--style > .pxd-props.pxd-props--embedded
  const dockedChain = [
    node("pxd-root pxd-root--docked pxd-root--dock-left"),
    node("pxd-panel pxd-chrome"),
    node("pxd-panel__pane pxd-panel__pane--style"),
    node("pxd-props pxd-props--embedded"),
  ];
  assert.equal(winningProp(rules, dockedChain, "width")?.value, "100%", "left dock must not crush embedded Style panel width");
  assert.equal(winningProp(rules, dockedChain, "left")?.value, "auto", "left dock must not offset embedded Style panel");
  assert.equal(winningProp(rules, dockedChain, "position")?.value, "static");
  assert.equal(winningProp(rules, dockedChain, "top")?.value, "auto");

  // Outline mode: panel stays visible, so embedded Style panel inside it must remain visible and interactive
  const outlineChain = [
    node("pxd-root pxd-root--outline"),
    node("pxd-panel pxd-chrome"),
    node("pxd-panel__pane pxd-panel__pane--style"),
    node("pxd-props pxd-props--embedded"),
  ];
  assert.equal(winningProp(rules, outlineChain, "visibility")?.value, "visible", "outline mode must not hide embedded Style panel");
  assert.equal(winningProp(rules, outlineChain, "pointer-events")?.value, "auto", "outline mode must keep embedded Style panel interactive");

  // Kanban mode hides the whole .pxd-panel, so embedded Style panel must stay hidden there
  const kanbanChain = [
    node("pxd-root pxd-root--kanban"),
    node("pxd-panel pxd-chrome"),
    node("pxd-panel__pane pxd-panel__pane--style"),
    node("pxd-props pxd-props--embedded"),
  ];
  assert.equal(winningProp(rules, kanbanChain, "visibility")?.value, "hidden", "kanban mode still hides embedded Style panel");
});
