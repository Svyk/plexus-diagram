import assert from "node:assert/strict";
import test from "node:test";

import { readCss } from "../build.mjs";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

const q = (root, sel) => root.querySelector(sel);
const qa = (root, sel) => [...root.querySelectorAll(sel)];

function mountRealBoard({ width = 1440, height = 800, fullscreen = true } = {}) {
  resetSessions();
  const stub = createDomStub({ width, height });
  const restoreDom = stub.install();
  const prevRO = globalThis.ResizeObserver;
  const roCbs = [];
  globalThis.ResizeObserver = class {
    constructor(cb) { this.cb = cb; }
    observe(target) { roCbs.push({ cb: this.cb, target }); }
    disconnect() {}
  };
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g-pfix" });
  fake.seedBoard({
    uid: "boardPFix1",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "cardPFix1", string: "Alpha", props: { plexus: { x: 40, y: 40, w: 200, h: 100 } } },
      { uid: "pdfPFix01", string: "{{[[pdf]]: https://example.com/paper.pdf}}", props: { plexus: { x: 300, y: 40, w: 200, h: 140 } } },
    ],
  });
  const session = acquireSession("boardPFix1", { host, linkDelay: 0 });
  fake.clearLog();
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ doc: stub.document, mountEl, session, host, fullscreen });
  const triggerResize = (nextWidth, nextHeight = height) => {
    view.root._rect = { left: 0, top: 0, width: nextWidth, height: nextHeight, right: nextWidth, bottom: nextHeight, x: 0, y: 0 };
    for (const entry of [...roCbs]) {
      if (entry.target === view.root) entry.cb([]);
    }
    stub.flushFrames();
  };
  triggerResize(width, height);
  const cleanup = () => {
    view.dispose();
    resetSessions();
    globalThis.ResizeObserver = prevRO;
    restoreDom();
  };
  return { stub, fake, host, session, view, root: view.root, triggerResize, cleanup };
}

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

test("P-fix #2: mounted board yields Escape and arrow keys to open panel tool picker without deselecting or nudging selected cards", (t) => {
  const f = mountRealBoard({ width: 1200, height: 800 });
  t.after(f.cleanup);

  // Select cardPFix1
  const cardEl = q(f.root, '.pxd-item[data-uid="cardPFix1"]');
  assert.ok(cardEl, "card mounted");
  f.stub.dispatch(cardEl, "pointerdown", { button: 0, clientX: 60, clientY: 60, pointerId: 1 });
  f.stub.dispatch(f.stub.document, "pointerup", { clientX: 60, clientY: 60, pointerId: 1 });
  f.stub.flushFrames();
  assert.equal(cardEl.classList.contains("pxd-item--selected"), true, "card starts selected");
  const startY = f.fake.props("cardPFix1").plexus.y;

  // Open right panel and open the grouped tool picker
  q(f.root, ".pxd-toolbar__add").click();
  const panelEl = q(f.root, ".pxd-panel");
  const pickerBtn = q(f.root, ".pxd-panel__picker-btn");
  const pickerPop = q(f.root, ".pxd-panel__picker-pop");
  const pickerItems = qa(f.root, ".pxd-panel__picker-item");
  assert.equal(panelEl.style.display, "", "panel is open");
  assert.ok(pickerItems.length >= 6, "picker items mounted");

  pickerBtn.focus();
  pickerBtn.click();
  assert.equal(pickerPop.style.display, "", "picker is open");

  // ArrowDown while picker is open moves focus into picker and does NOT nudge the selected card
  f.fake.clearLog();
  f.stub.dispatch(pickerBtn, "keydown", { key: "ArrowDown", code: "ArrowDown" });
  assert.ok(f.stub.document.activeElement === pickerItems[0], `ArrowDown focuses first picker item (got ${f.stub.document.activeElement?.className})`);
  f.stub.dispatch(pickerItems[0], "keydown", { key: "ArrowDown", code: "ArrowDown" });
  assert.ok(f.stub.document.activeElement === pickerItems[1], `second ArrowDown moves to second picker item (got ${f.stub.document.activeElement?.className})`);
  f.stub.flushFrames();
  assert.equal(f.fake.props("cardPFix1").plexus.y, startY, "selected card must not nudge on picker ArrowDown");
  assert.equal(f.fake.writesLog().length, 0, "picker arrow navigation writes nothing to Roam");

  // Escape closes ONLY the picker: panel stays open, card stays selected, focus returns to pickerBtn
  f.stub.dispatch(pickerItems[1], "keydown", { key: "Escape", code: "Escape" });
  assert.equal(pickerPop.style.display, "none", "Escape closes the picker");
  assert.equal(panelEl.style.display, "", "panel remains open after Escape on picker");
  assert.equal(cardEl.classList.contains("pxd-item--selected"), true, "Escape on picker must not clear board selection");
  assert.ok(f.stub.document.activeElement === pickerBtn, `Escape returns focus to picker trigger (got ${f.stub.document.activeElement?.className})`);
});

test("P-fix #3: minimap shifts left of panel when rail, reader, and panel are all open", async () => {
  const css = await readCss();
  const rules = parseCssRules(css);

  // Rail + reader + panel open: minimap must clear rail, reader, AND panel
  const withRailChain = [
    node("pxd-root pxd-root--rail pxd-root--read", { "data-pxd-panel-open": "" }),
    node("pxd-minimap"),
  ];
  const withRail = winningProp(rules, withRailChain, "right");
  assert.ok(withRail?.value?.includes("--pxd-panel-w"), `expected minimap right to include --pxd-panel-w with rail+reader+panel (got ${withRail?.value} from ${withRail?.sel})`);
  assert.ok(withRail?.value?.includes("--pxd-read-w"), `expected minimap right to include --pxd-read-w (got ${withRail?.value})`);

  // Reader + panel open without rail: minimap still clears both reader and panel
  const noRailChain = [
    node("pxd-root pxd-root--read", { "data-pxd-panel-open": "" }),
    node("pxd-minimap"),
  ];
  const noRail = winningProp(rules, noRailChain, "right");
  assert.ok(noRail?.value?.includes("--pxd-panel-w"), `expected minimap right to include --pxd-panel-w without rail (got ${noRail?.value})`);
  assert.ok(noRail?.value?.includes("--pxd-read-w"), `expected minimap right to include --pxd-read-w without rail (got ${noRail?.value})`);
});

test("P-fix #4: Mod+Alt+\\ does not toggle panel when editing a card with focus dropped to body", async (t) => {
  const f = mountRealBoard({ width: 1200, height: 800 });
  t.after(f.cleanup);

  const cardEl = q(f.root, '.pxd-item[data-uid="cardPFix1"]');
  assert.ok(cardEl, "card mounted");
  f.stub.dispatch(cardEl, "dblclick", { clientX: 60, clientY: 60 });
  for (let i = 0; i < 4; i += 1) {
    f.stub.flushFrames();
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.equal(cardEl.classList.contains("pxd-item--editing"), true, "card entered edit mode");

  // Simulate Roam dropping focus to <body> mid-edit
  f.stub.document.body.focus();
  const ev = f.stub.dispatch(f.stub.window, "keydown", { key: "\\", code: "Backslash", metaKey: true, altKey: true });
  const panelEl = q(f.root, ".pxd-panel");
  assert.equal(panelEl?.style?.display === "", false, "Mod+Alt+\\ must not open panel while editing with focus on body");
  assert.equal(ev.defaultPrevented, false, "Mod+Alt+\\ yields to edit focus recovery instead of preventing default");
});

test("P-fix #5: widening the panel beside an open reader clamps width to available space instead of auto-closing on release", (t) => {
  const f = mountRealBoard({ width: 1440, height: 800 });
  t.after(f.cleanup);

  // Open panel and PDF reader side-by-side on a 1440px root
  q(f.root, ".pxd-toolbar__add").click();
  for (let i = 0; i < 20 && !q(f.root, '.pxd-item[data-uid="pdfPFix01"] .pxd-pdf-open'); i += 1) {
    f.stub.flushFrames();
    f.stub.flushIdle();
  }
  const openBtn = q(f.root, '.pxd-item[data-uid="pdfPFix01"] .pxd-pdf-open');
  assert.ok(openBtn, "pdf Open reader button mounted");
  openBtn.click();
  assert.equal(f.root.classList.contains("pxd-root--read"), true, "reader is open");
  const panelEl = q(f.root, ".pxd-panel");
  const resizeEl = q(f.root, ".pxd-panel__resize");
  assert.equal(panelEl.style.display, "", "panel coexists with reader on 1440px root");

  // Compute available panel width before canvas hits 420px floor
  const readW = parseFloat(f.root.style["--pxd-read-w"]) || 360;
  const railW = f.root.classList.contains("pxd-root--rail") ? 56 : 8;
  const maxAvailable = Math.floor(1440 - railW - readW - 8 - 420);

  // Drag panel resize handle 300px left (trying to reach 640px, which would push canvas < 420px)
  f.stub.dispatch(resizeEl, "pointerdown", { button: 0, clientX: 700, pointerId: 1 });
  f.stub.dispatch(resizeEl, "pointermove", { button: 0, clientX: 400, pointerId: 1 });
  const duringWidth = parseFloat(panelEl.style.width);
  assert.ok(duringWidth <= maxAvailable, `live panel resize clamps to ${maxAvailable}px while reader is open (got ${duringWidth})`);
  f.stub.dispatch(resizeEl, "pointerup", { button: 0, clientX: 400, pointerId: 1 });

  assert.equal(panelEl.style.display, "", "panel must NEVER auto-close on resize release");
  assert.equal(f.root.classList.contains("pxd-root--read"), true, "reader remains open");
  const finalWidth = parseFloat(panelEl.style.width);
  assert.equal(finalWidth, maxAvailable, "panel width clamps cleanly to available space leaving >= 420px canvas");
  assert.ok(1440 - railW - readW - 8 - finalWidth >= 420, "canvas stays >= 420px");
});

test("P-fix #6: tool picker popover is a direct child of panel with height bounded to panel and internal scroll", async (t) => {
  const css = await readCss();
  const rules = parseCssRules(css);

  // Picker popover CSS must bound max-height relative to its panel containing block (100%) and scroll internally
  const popChain = [
    node("pxd-root"),
    node("pxd-panel pxd-chrome"),
    node("pxd-panel__picker-pop pxd-panel__picker-pop--open"),
  ];
  const maxH = winningProp(rules, popChain, "max-height")?.value || "";
  assert.match(maxH, /100%/, `picker max-height must bound against panel height (100%), got: ${maxH}`);
  const overflowY = winningProp(rules, popChain, "overflow-y")?.value || winningProp(rules, popChain, "overflow")?.value || "";
  assert.match(overflowY, /auto|scroll/, `picker must scroll internally, got: ${overflowY}`);

  // In the live DOM, pickerPop must be mounted directly under .pxd-panel (so 100% resolves to panel height, not header height)
  const f = mountRealBoard({ width: 900, height: 280, fullscreen: false });
  t.after(f.cleanup);

  q(f.root, ".pxd-toolbar__add").click();
  const panelEl = q(f.root, ".pxd-panel");
  const headEl = q(f.root, ".pxd-panel__head");
  const pickerBtn = q(f.root, ".pxd-panel__picker-btn");
  const pickerPop = q(f.root, ".pxd-panel__picker-pop");
  assert.ok(pickerPop.parentElement === panelEl, "pickerPop must be a direct child of .pxd-panel so 100% height tracks the panel");

  // Measuring header height on open publishes --pxd-panel-head-h for exact positioning
  headEl._rect = { left: 0, top: 0, width: 340, height: 42, right: 340, bottom: 42, x: 0, y: 0 };
  pickerBtn.click();
  assert.equal(pickerPop.style.display, "", "picker opens");
  assert.equal(panelEl.style["--pxd-panel-head-h"], "42px", "panel publishes measured header height for picker bounds");

  // Clicking a picker item still switches the active tab and closes the picker
  const styleItem = qa(pickerPop, ".pxd-panel__picker-item").find((b) => b.dataset.tab === "style");
  assert.ok(styleItem, "Style item exists in picker");
  styleItem.click();
  assert.equal(pickerPop.style.display, "none", "picking a tool closes picker");
  assert.equal(q(f.root, ".pxd-panel__pane--style").style.display, "", "clicking picker item activates Style tab");
});

test("P-fix #7: clicking the canvas outside the panel closes the tool picker without leaking listeners", (t) => {
  const f = mountRealBoard({ width: 1200, height: 800 });
  t.after(f.cleanup);

  q(f.root, ".pxd-toolbar__add").click();
  const panelEl = q(f.root, ".pxd-panel");
  const pickerBtn = q(f.root, ".pxd-panel__picker-btn");
  const pickerPop = q(f.root, ".pxd-panel__picker-pop");
  const viewportEl = q(f.root, ".pxd-viewport");
  assert.ok(viewportEl, "board viewport exists");

  // Open picker, then pointerdown on canvas outside panel -> picker closes, panel stays open
  pickerBtn.click();
  assert.equal(pickerPop.style.display, "", "picker opens");
  f.stub.dispatch(viewportEl, "pointerdown", { button: 0, clientX: 120, clientY: 120, pointerId: 1 });
  assert.equal(pickerPop.style.display, "none", "pointerdown on canvas closes picker");
  f.stub.dispatch(f.stub.document, "pointerup", { button: 0, clientX: 120, clientY: 120, pointerId: 1 });
  assert.equal(panelEl.style.display, "", "panel remains open after canvas click");

  // Reopen picker, then click on canvas outside panel -> picker closes cleanly too
  pickerBtn.click();
  assert.equal(pickerPop.style.display, "", "picker reopens");
  f.stub.dispatch(viewportEl, "click", { button: 0, clientX: 120, clientY: 120 });
  assert.equal(pickerPop.style.display, "none", "click on canvas closes picker");
  assert.equal(panelEl.style.display, "", "panel remains open");

  // Clicking pickerBtn while open still toggles closed (no capture-phase reopen race)
  pickerBtn.click();
  assert.equal(pickerPop.style.display, "", "picker opens again");
  f.stub.dispatch(pickerBtn, "pointerdown", { button: 0, clientX: 900, clientY: 20, pointerId: 2 });
  pickerBtn.click();
  assert.equal(pickerPop.style.display, "none", "clicking pickerBtn while open cleanly toggles closed");
});

test("P-fix #8: keyboard focus on picker items (including active item) renders a visible theme-token focus ring", async () => {
  const css = await readCss();
  const rules = parseCssRules(css);

  const focusRules = rules.filter((r) => /\.pxd-panel__picker-item(?:\.pxd-panel__tab--on)?:focus-visible\b/.test(r.sel));
  assert.ok(focusRules.length > 0, "focus-visible rule exists for .pxd-panel__picker-item");

  // Must not suppress the focus ring with `outline: none`, and must paint a visible theme-token ring
  const outlineVals = focusRules.map((r) => r.decls.get("outline")).filter(Boolean);
  const shadowVals = focusRules.map((r) => r.decls.get("box-shadow")).filter(Boolean);
  assert.ok(outlineVals.every((v) => !/^none\b/i.test(v)), `focus-visible must not suppress outline (got: ${outlineVals.join(", ")})`);
  const hasTokenRing = [...outlineVals, ...shadowVals].some((v) => /var\(--pxd-(?:focus|accent)\b/.test(v));
  assert.ok(hasTokenRing, `focus-visible must use theme tokens (--pxd-focus / --pxd-accent), got outline=[${outlineVals}] box-shadow=[${shadowVals}]`);
});
