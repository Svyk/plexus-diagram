// Lane T (T1): vertical floating left tool bar, options flyout, vertical overflow,
// avoid/fit/snapshot lists, tooltip sides, light & dark themes, reduced-motion.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { avoidObstacles, dockOverflow, placeOptionsFlyout } from "../src/model/card-face.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { createSettingsPanel, normalizeSetting, settingsDefaults } from "../src/settings.js";
import { CHROME_SELECTOR, chromeObstacles } from "../src/view/avoid.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createChrome } from "../src/view/chrome.js";
import { preferredSide } from "../src/view/tooltip.js";
import { tipEntry } from "../src/view/tooltip-text.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

const timers = { later: () => () => {}, frame(fn) { fn(); return () => {}; } };
const read = (rel) => readFile(new URL(rel, import.meta.url), "utf8");
const has = (node, cls) => String(node?.className || "").split(/\s+/).includes(cls);
const R = (left, top, right, bottom) => ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top });

function setup(values = {}, on = {}, { height = 600, width = 900 } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  root._rect = R(0, 0, width, height);
  stub.document.body.append(root);
  const chrome = createChrome({
    doc: stub.document,
    root,
    version: "3.54.1",
    settings: { get: (k) => values[k] },
    timers,
    on,
  });
  const palette = root.querySelector(".pxd-palette");
  const bar = root.querySelector(".pxd-dock__bar");
  const buttons = root.querySelectorAll(".pxd-dock__btn");
  let y = 5;
  for (const b of buttons) {
    if (b.style.display === "none") continue;
    b._rect = R(13, 80 + y, 47, 80 + y + 34);
    Object.defineProperties(b, {
      offsetLeft: { configurable: true, value: 5 },
      offsetTop: { configurable: true, value: y },
      offsetWidth: { configurable: true, value: 34 },
      offsetHeight: { configurable: true, value: 34 },
    });
    y += 37;
  }
  bar._rect = R(8, 80, 52, 80 + y + 5);
  palette._rect = R(8, 80, 52, 80 + y + 5);
  const opts = root.querySelector(".pxd-dock__options");
  opts._rect = R(60, 120, 220, 210);
  Object.defineProperties(opts, {
    offsetWidth: { configurable: true, value: 160 },
    offsetHeight: { configurable: true, value: 90 },
  });
  return { stub, restore, root, chrome, palette, bar, opts };
}

test("T1 setting: Tool bar position defaults to left, switches cleanly to bottom, keeps top valid", () => {
  const defaults = settingsDefaults();
  assert.equal(defaults["dock-position"], "left");
  assert.equal(normalizeSetting("dock-position", "left"), "left");
  assert.equal(normalizeSetting("dock-position", "bottom"), "bottom");
  assert.equal(normalizeSetting("dock-position", "top"), "top");
  assert.equal(normalizeSetting("dock-position", "invalid"), "left");
  const panel = createSettingsPanel();
  const row = panel.settings.find((r) => r.id === "dock-position");
  assert.equal(row.name, "Tool dock position");
  assert.deepEqual(row.action.items, ["left", "bottom", "top"]);
});

test("T1 default layout: left vertical floating bar inside .pxd-root, bottom is one setting away", (t) => {
  const f = setup();
  t.after(() => { f.chrome.dispose(); f.restore(); });
  assert.ok(has(f.root, "pxd-root--docked"));
  assert.ok(has(f.root, "pxd-root--dock-left"));
  assert.ok(!has(f.root, "pxd-root--dock-bottom"));
  assert.equal(f.palette.parentElement, f.root, "bar lives inside .pxd-root, never in Roam's sidebar");

  const bot = setup({ "dock-position": "bottom" });
  t.after(() => { bot.chrome.dispose(); bot.restore(); });
  assert.ok(has(bot.root, "pxd-root--dock-bottom"));
  assert.ok(!has(bot.root, "pxd-root--dock-left"));
});

test("T1 overflow: short left bar overflows into More with icons and keycaps, flyout never inflates vertical budget", (t) => {
  // Standard 560px inline board fits all 12 tools even with Card options open as a flyout. R11 HEP-10: twelve with the
  // Pen, since the default dock hides Task (task-tool off).
  const tall = setup({ "task-tool": false }, {}, { height: 560 });
  t.after(() => { tall.chrome.dispose(); tall.restore(); });
  tall.chrome.toolbar.setTool("card", false);
  tall.chrome.toolbar.layoutDock();
  assert.equal(Boolean(tall.root.querySelector(".pxd-dock__more")), false, "560px board fits all tools even with card options flyout open");
  assert.equal(tall.root.querySelectorAll(".pxd-dock__btn--overflow").length, 0);

  // Short 280px board overflows trailing tools into More; nothing is clipped and active tool stays visible.
  const picked = [];
  const short = setup({}, { setTool: (id, lock) => picked.push([id, lock]) }, { height: 280 });
  t.after(() => { short.chrome.dispose(); short.restore(); });
  short.chrome.toolbar.setTool("select", false);
  short.chrome.toolbar.layoutDock();
  const more = short.root.querySelector(".pxd-dock__more");
  assert.ok(more, "short board shows More button");
  const hidden = short.root.querySelectorAll(".pxd-dock__btn--overflow");
  assert.ok(hidden.length > 0, "trailing tools move behind More");
  const visible = short.palette.querySelectorAll(".pxd-dock__btn").filter((b) => !has(b, "pxd-dock__btn--overflow") && !has(b, "pxd-dock__more"));
  assert.ok(visible.some((b) => b.dataset.tool === "select"), "active tool stays visible");
  assert.equal(hidden.length, dockOverflow(Array(13).fill(34), 280 - 104, { gap: 3, pad: 12, more: 34 }).length);

  more.click();
  const menu = short.root.querySelector(".pxd-dock__more-menu");
  assert.ok(menu, "More menu opens");
  const items = menu.querySelectorAll(".pxd-dock__more-item");
  assert.equal(items.length, hidden.length);
  assert.ok(items[0].querySelector(".bp3-icon"), "overflow item renders tool icon");
  assert.ok(items[0].querySelector(".pxd-dock__more-key"), "overflow item renders shortcut keycap");
  // Double-click in More menu locks that tool.
  const firstId = items[0].getAttribute("data-tool");
  short.stub.dispatch(items[0], "dblclick", {});
  assert.deepEqual(picked, [[firstId, true]]);
  assert.equal(Boolean(short.root.querySelector(".pxd-dock__more-menu")), false, "menu closes after lock pick");

  // Reopen and verify outside pointerdown closes it.
  more.click();
  assert.ok(short.root.querySelector(".pxd-dock__more-menu"));
  short.stub.dispatch(short.root, "pointerdown", {});
  assert.equal(Boolean(short.root.querySelector(".pxd-dock__more-menu")), false, "outside click closes More menu");
});

test("T1 tool switch and lock: single click selects, double-click locks and sets locked tooltip state", (t) => {
  const calls = [];
  const f = setup({}, { setTool: (id, lock) => calls.push([id, lock]) });
  t.after(() => { f.chrome.dispose(); f.restore(); });
  const cardBtn = f.root.querySelectorAll(".pxd-dock__btn").find((b) => b.dataset.tool === "card");
  cardBtn.click();
  f.stub.dispatch(cardBtn, "dblclick", {});
  assert.deepEqual(calls, [["card", false], ["card", true]]);

  f.chrome.toolbar.setTool("card", true);
  assert.ok(has(cardBtn, "pxd-dock__btn--on"));
  assert.ok(has(cardBtn, "pxd-dock__btn--locked"));
  assert.equal(cardBtn.getAttribute("data-tip-state"), "locked");
  assert.ok(has(f.root.querySelector(".pxd-dock__indicator"), "pxd-dock__indicator--locked"));
  const lockedTip = tipEntry("tool.card", "locked");
  assert.equal(lockedTip.key, "N");
  assert.match(lockedTip.hint || "", /locked/i);

  f.chrome.toolbar.setTool("select", false);
  assert.ok(!cardBtn.getAttribute("data-tip-state"));
});

test("T1 options flyout math and DOM placement: opens to the right aligned with active tool and clamps to bounds", (t) => {
  const bounds = { left: 0, top: 48, right: 900, bottom: 560 };
  const bar = { left: 8, top: 100, right: 52, bottom: 480, width: 44, height: 380 };
  // Middle button: centered on button to the right of bar.
  const mid = placeOptionsFlyout({
    bar,
    button: { left: 13, top: 220, right: 47, bottom: 254, width: 34, height: 34 },
    flyout: { w: 180, h: 100 },
    bounds,
    gap: 8,
    margin: 8,
  });
  assert.equal(mid.left, 60);
  assert.equal(mid.top, 187);
  assert.equal(mid.relTop, 87);

  // Near bottom: clamps above bounds.bottom - margin.
  const low = placeOptionsFlyout({
    bar,
    button: { left: 13, top: 470, right: 47, bottom: 504, width: 34, height: 34 },
    flyout: { w: 180, h: 160 },
    bounds,
    gap: 8,
    margin: 8,
  });
  assert.equal(low.top + 160, 552);
  assert.equal(low.relTop, 552 - 160 - 100);

  // Near top: clamps below bounds.top + margin.
  const high = placeOptionsFlyout({
    bar: { left: 8, top: 56, right: 52, bottom: 436, width: 44, height: 380 },
    button: { left: 13, top: 60, right: 47, bottom: 94, width: 34, height: 34 },
    flyout: { w: 180, h: 160 },
    bounds,
    gap: 8,
    margin: 8,
  });
  assert.equal(high.top, 56);

  // Live DOM: left bar gets flyout class and sets --pxd-opt-y; bottom bar stays inline.
  const f = setup();
  t.after(() => { f.chrome.dispose(); f.restore(); });
  f.chrome.toolbar.setTool("card", false);
  f.chrome.toolbar.layoutDock();
  assert.ok(has(f.opts, "pxd-dock__options--flyout"), "left mode uses flyout class");
  assert.equal(f.opts.style.display, "");
  assert.ok(f.opts.style["--pxd-opt-y"] !== undefined, "flyout sets vertical alignment offset");

  const bot = setup({ "dock-position": "bottom" });
  t.after(() => { bot.chrome.dispose(); bot.restore(); });
  bot.chrome.toolbar.setTool("card", false);
  assert.ok(!has(bot.opts, "pxd-dock__options--flyout"), "bottom mode keeps inline options");
});

test("T1 avoid zones, fit insets, snapshots and tooltips respect left bar and flyout", async (t) => {
  // 1. avoid.js CHROME_SELECTOR includes dock, options flyout, and more menu.
  assert.match(CHROME_SELECTOR, /\.pxd-dock\b/);
  assert.match(CHROME_SELECTOR, /\.pxd-dock__options\b/);
  assert.match(CHROME_SELECTOR, /\.pxd-dock__more-menu\b/);

  const f = setup();
  t.after(() => { f.chrome.dispose(); f.restore(); });
  f.chrome.toolbar.setTool("select", false);
  const closedObs = chromeObstacles(f.root, { win: f.stub.window });
  f.chrome.toolbar.setTool("card", false);
  const openObs = chromeObstacles(f.root, { win: f.stub.window });
  assert.equal(openObs.length, closedObs.length + 1, "visible options flyout adds itself as an obstacle");

  // 2. avoidObstacles steps RIGHT of a left-edge toolbar instead of jumping above it.
  const leftBar = { left: 8, top: 80, right: 54, bottom: 480 };
  const stepped = avoidObstacles(
    { left: 20, top: 200, w: 220, h: 36 },
    [leftBar],
    { topLimit: 56, margin: 8, bounds: { right: 900, bottom: 600 } },
  );
  assert.equal(stepped.left, leftBar.right + 8, "context bar steps cleanly right of left toolbar");
  assert.equal(stepped.top, 200, "stays at the card's vertical level");

  // 3. Tooltip sides: tool buttons prefer right; flyout options prefer above.
  const cardBtn = f.root.querySelectorAll(".pxd-dock__btn").find((b) => b.dataset.tool === "card");
  assert.equal(preferredSide(cardBtn, f.root), "right");
  const swatch = f.opts.querySelector(".pxd-swatch");
  assert.equal(preferredSide(swatch, f.root), "above");

  // 4. board-view CHROME_ZONES and fitInsets + boardsnap CHROME_KEEP cover the bar and flyout.
  const bv = await read("../src/view/board-view.js");
  const zonesLine = bv.match(/const CHROME_ZONES = [^\n]+/)?.[0] || "";
  assert.match(zonesLine, /\.pxd-palette\b/);
  assert.match(zonesLine, /\.pxd-dock__options\b/);
  assert.match(zonesLine, /\.pxd-dock__more-menu\b/);
  const fitBlock = bv.slice(bv.indexOf("const fitInsets ="), bv.indexOf("const fitTo ="));
  assert.match(fitBlock, /pxd-root--dock-left/, "fitInsets accounts for left tool bar");

  const snap = await read("../src/view/boardsnap-paint.js");
  assert.match(snap, /CHROME_KEEP = .*pxd-palette.*pxd-dock/);
});

test("T1 themes and motion: light and dark (bp3-dark) tokens, 120-180ms motion, reduced-motion, read-pane safe", async () => {
  const chromeCss = await read("../src/css/chrome.css");
  const extCss = await read("../src/extension.css");
  const readCss = await read("../src/css/read-pane.css");

  // Flyout & left bar rules use theme tokens, motion 120-180ms, and reduced-motion guard.
  assert.match(chromeCss, /\.pxd-dock__options\.pxd-dock__options--flyout/);
  assert.match(chromeCss, /pxd-root--dock-left \.pxd-dock__more-menu/);
  assert.match(chromeCss, /prefers-reduced-motion:\s*reduce/);
  assert.match(chromeCss, /pxd-root--motion-off/);
  // Dark mode uses bp3-dark marker in extension.css.
  assert.match(extCss, /\.bp3-dark \.pxd-root/);
  // Read pane never stretches or clips the left toolbar flyout.
  assert.match(readCss, /pxd-root--dock-left\.pxd-root--read/);

  // Real dark/light assertions:
  // 1. Every var(--pxd-...) used by left-bar/flyout/more-menu rules in chrome.css is defined in light tokens,
  //    dark (.bp3-dark .pxd-root) overrides the dock surface/border/pill/dot/text tokens, and no hard-coded colors appear.
  const chromeRules = parseCssRules(chromeCss).filter((r) => r.selector.includes("pxd-root--dock-left") || r.selector.includes("pxd-dock__more-menu") || r.selector.includes("pxd-dock__options--flyout"));
  assert.ok(chromeRules.length >= 6, "left-bar/flyout/more-menu rules present");
  const usedTokens = new Set();
  for (const r of chromeRules) {
    for (const val of Object.values(r.decls)) {
      assert.ok(!/#[0-9a-f]{3,8}\b|rgba?\(/i.test(val), `hard-coded color in ${r.selector}: ${val}`);
      for (const m of val.matchAll(/var\((--pxd-[\w-]+)/g)) usedTokens.add(m[1]);
    }
  }
  const extRules = parseCssRules(extCss);
  const lightTokens = extRules.find((r) => r.selector === ".pxd-root" && "--pxd-dock-pill-bg" in r.decls)?.decls || {};
  const darkTokens = extRules.find((r) => r.selector === ".bp3-dark .pxd-root" && "--pxd-dock-pill-border" in r.decls)?.decls || {};
  const darkSurface = extRules.find((r) => r.selector === ".bp3-dark .pxd-root" && "--pxd-chrome-bg" in r.decls)?.decls || {};
  for (const tok of usedTokens) {
    if (tok === "--pxd-opt-x" || tok === "--pxd-opt-y" || tok === "--pxd-dock-btn") continue;
    assert.ok(tok in lightTokens, `token ${tok} must be defined in light .pxd-root`);
  }
  for (const tok of ["--pxd-dock-pill-bg", "--pxd-dock-pill-border", "--pxd-dock-dot", "--pxd-dock-border"]) {
    assert.ok(tok in darkTokens, `dark token ${tok} must be defined under .bp3-dark .pxd-root`);
    assert.notEqual(darkTokens[tok], lightTokens[tok], `dark token ${tok} must differ from light value`);
  }
  assert.ok("--pxd-chrome-bg" in darkSurface, "dark surface token defined under .bp3-dark .pxd-root");

  // 2. Live board-view auto-detects .bp3-dark on document.body (no manual pxd-root--dark toggling).
  for (const darkOn of [false, true]) {
    const stub = createDomStub({ width: 900, height: 600 });
    const restore = stub.install();
    if (darkOn) stub.document.body.classList.add("bp3-dark");
    const fake = createFakeRoam();
    const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
    fake.seedBoard({ uid: `theme${darkOn ? "D" : "L"}1`, string: "{{[[diagram]]}} Theme", children: [] });
    const session = acquireSession(`theme${darkOn ? "D" : "L"}1`, { host, linkDelay: 0 });
    const mountEl = stub.document.createElement("div");
    mountEl.className = "pxd-mount";
    stub.document.body.append(mountEl);
    const view = mountBoardView({ host, session, mountEl, version: "3.54.1" });
    try {
      stub.flushFrames();
      assert.equal(has(view.root, "pxd-root--dark"), darkOn, `bp3-dark=${darkOn} drives pxd-root--dark automatically`);
      assert.ok(has(view.root, "pxd-root--dock-left"), "left dock class stays set in both themes");
    } finally {
      view.dispose();
      session.release();
      resetSessions();
      restore();
    }
  }
});

// Minimal CSS parser + cascade evaluator for specificity/order assertions on chrome.css.
function parseCssRules(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [];
  let order = 0;
  const walk = (text, media = null) => {
    let i = 0;
    while (i < text.length) {
      while (i < text.length && /\s/.test(text[i])) i += 1;
      if (i >= text.length) break;
      const brace = text.indexOf("{", i);
      if (brace < 0) break;
      const header = text.slice(i, brace).trim();
      let depth = 1;
      let j = brace + 1;
      while (j < text.length && depth > 0) {
        if (text[j] === "{") depth += 1;
        else if (text[j] === "}") depth -= 1;
        j += 1;
      }
      const body = text.slice(brace + 1, j - 1);
      if (header.startsWith("@media")) {
        walk(body, header.slice(6).trim());
      } else if (!header.startsWith("@")) {
        const decls = {};
        for (const line of body.split(";")) {
          const colon = line.indexOf(":");
          if (colon < 0) continue;
          const prop = line.slice(0, colon).trim().toLowerCase();
          const val = line.slice(colon + 1).trim();
          if (prop) decls[prop] = val;
        }
        for (const sel of header.split(",").map((s) => s.trim()).filter(Boolean)) {
          rules.push({ selector: sel, decls, media, order: order += 1 });
        }
      }
      i = j;
    }
  };
  walk(clean);
  return rules;
}

function selectorSpecificity(sel) {
  let b = 0;
  let c = 0;
  const count = (part) => {
    let s = part;
    s = s.replace(/:not\(([^)]*)\)/g, (_, inner) => { count(inner); return ""; });
    s = s.replace(/::[\w-]+/g, () => { c += 1; return ""; });
    s = s.replace(/\[[^\]]+\]/g, () => { b += 1; return ""; });
    s = s.replace(/\.[a-zA-Z_][\w-]*/g, () => { b += 1; return ""; });
    s = s.replace(/:[a-zA-Z_][\w-]*/g, () => { b += 1; return ""; });
    s = s.replace(/(?:^|[\s>+~])([a-zA-Z][\w-]*)/g, () => { c += 1; return ""; });
  };
  count(sel);
  return b * 1000 + c;
}

function matchCompound(el, compound) {
  let rest = compound;
  const notRe = /:not\(([^)]*)\)/g;
  let m;
  while ((m = notRe.exec(compound))) {
    if (matchCompound(el, m[1].trim())) return false;
  }
  rest = rest.replace(/:not\([^)]*\)/g, "");
  if (/:hover|:focus|::/.test(rest)) return false;
  const attrs = [...rest.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)];
  for (const [, name, val] of attrs) {
    if (!(name in (el.attrs || {}))) return false;
    if (val !== undefined && el.attrs[name] !== val) return false;
  }
  rest = rest.replace(/\[[^\]]+\]/g, "");
  const classes = [...rest.matchAll(/\.([a-zA-Z_][\w-]*)/g)].map((x) => x[1]);
  for (const cls of classes) {
    if (!el.classes.includes(cls)) return false;
  }
  rest = rest.replace(/\.[a-zA-Z_][\w-]*/g, "").trim();
  if (rest && rest !== "*" && el.tag !== rest.toLowerCase()) return false;
  return true;
}

function matchChain(chain, selector) {
  const tokens = selector.trim().split(/\s+/);
  let idx = chain.length - 1;
  if (!matchCompound(chain[idx], tokens[tokens.length - 1])) return false;
  idx -= 1;
  for (let t = tokens.length - 2; t >= 0; t -= 1) {
    const tok = tokens[t];
    if (tok === ">") {
      t -= 1;
      if (idx < 0 || !matchCompound(chain[idx], tokens[t])) return false;
      idx -= 1;
      continue;
    }
    while (idx >= 0 && !matchCompound(chain[idx], tok)) idx -= 1;
    if (idx < 0) return false;
    idx -= 1;
  }
  return true;
}

function resolveProp(rules, chain, prop, { reducedMotion = false } = {}) {
  let best = null;
  for (const r of rules) {
    if (r.media) {
      if (r.media.includes("prefers-reduced-motion: reduce")) {
        if (!reducedMotion) continue;
      } else {
        continue;
      }
    }
    if (!(prop in r.decls)) continue;
    if (!matchChain(chain, r.selector)) continue;
    const spec = selectorSpecificity(r.selector);
    if (!best || spec > best.spec || (spec === best.spec && r.order > best.order)) {
      best = { value: r.decls[prop], spec, order: r.order, selector: r.selector };
    }
  }
  return best?.value ?? null;
}

test("T-fix 1: options flyout stays display:flex on narrow and tight left boards, and hides in overview LOD", async () => {
  const rules = parseCssRules(await read("../src/css/chrome.css"));
  const flyoutChain = (rootClasses, { rootAttrs = {}, tight = false } = {}) => [
    { tag: "div", classes: ["pxd-root", "pxd-root--docked", ...rootClasses], attrs: rootAttrs },
    { tag: "div", classes: tight ? ["pxd-palette", "pxd-palette--tight"] : ["pxd-palette"], attrs: {} },
    { tag: "div", classes: ["pxd-dock__bar"], attrs: {} },
    { tag: "div", classes: ["pxd-dock__options", "pxd-dock__options--flyout"], attrs: {} },
  ];
  assert.equal(
    resolveProp(rules, flyoutChain(["pxd-root--dock-left", "pxd-root--narrow"]), "display"),
    "flex",
    "flyout must stay visible on narrow left boards (width < 560, height >= 560)",
  );
  assert.equal(
    resolveProp(rules, flyoutChain(["pxd-root--dock-left"], { tight: true }), "display"),
    "flex",
    "flyout must stay visible on tight left boards",
  );
  assert.equal(
    resolveProp(rules, flyoutChain(["pxd-root--dock-left"], { rootAttrs: { "data-pxd-lod": "overview" } }), "display"),
    "none",
    "overview LOD must hide the flyout",
  );
  assert.equal(
    resolveProp(rules, flyoutChain(["pxd-root--dock-left"], { rootAttrs: { "data-pxd-lod": "overview" }, tight: true }), "display"),
    "none",
    "overview LOD must still hide the flyout even when pxd-palette--tight is set",
  );
  const narrowBottom = [
    { tag: "div", classes: ["pxd-root", "pxd-root--docked", "pxd-root--dock-bottom", "pxd-root--narrow"], attrs: {} },
    { tag: "div", classes: ["pxd-palette"], attrs: {} },
    { tag: "div", classes: ["pxd-dock__bar"], attrs: {} },
    { tag: "div", classes: ["pxd-dock__options"], attrs: {} },
  ];
  assert.equal(resolveProp(rules, narrowBottom, "display"), "none", "narrow bottom dock still hides inline options");
});

test("T-fix 4: prefers-reduced-motion rules win over later dock/flyout/more-menu motion rules", async () => {
  const rules = parseCssRules(await read("../src/css/chrome.css"));
  const base = [
    { tag: "div", classes: ["pxd-root", "pxd-root--docked", "pxd-root--dock-left"], attrs: {} },
    { tag: "div", classes: ["pxd-palette"], attrs: {} },
    { tag: "div", classes: ["pxd-dock__bar"], attrs: {} },
  ];
  const indicator = [...base, { tag: "div", classes: ["pxd-dock__indicator"], attrs: {} }];
  const btn = [...base, { tag: "button", classes: ["pxd-dock__btn"], attrs: {} }];
  const flyout = [...base, { tag: "div", classes: ["pxd-dock__options", "pxd-dock__options--flyout"], attrs: {} }];
  const moreMenu = [...base, { tag: "div", classes: ["pxd-dock__more-menu"], attrs: {} }];

  assert.equal(resolveProp(rules, indicator, "transition", { reducedMotion: true }), "none");
  assert.equal(resolveProp(rules, btn, "transition", { reducedMotion: true }), "none");
  assert.equal(resolveProp(rules, flyout, "animation", { reducedMotion: true }), "none");
  assert.equal(resolveProp(rules, flyout, "transition", { reducedMotion: true }), "none");
  assert.equal(resolveProp(rules, moreMenu, "animation", { reducedMotion: true }), "none");
});

test("T-fix 12: dock-labels: true hides labels and keeps compact button height in left mode so labels never overflow 34px column", async () => {
  const rules = parseCssRules(await read("../src/css/chrome.css"));
  const leftBtn = [
    { tag: "div", classes: ["pxd-root", "pxd-root--docked", "pxd-root--dock-left", "pxd-root--dock-labels"], attrs: {} },
    { tag: "div", classes: ["pxd-palette"], attrs: {} },
    { tag: "div", classes: ["pxd-dock__bar"], attrs: {} },
    { tag: "button", classes: ["pxd-dock__btn"], attrs: {} },
  ];
  const leftLabel = [...leftBtn, { tag: "span", classes: ["pxd-dock__label"], attrs: {} }];
  assert.equal(resolveProp(rules, leftLabel, "display"), "none", "left mode hides button labels");
  assert.equal(resolveProp(rules, leftBtn, "height"), "var(--pxd-dock-btn)", "left mode keeps square button height");

  const bottomBtn = [
    { tag: "div", classes: ["pxd-root", "pxd-root--docked", "pxd-root--dock-bottom", "pxd-root--dock-labels"], attrs: {} },
    { tag: "div", classes: ["pxd-palette"], attrs: {} },
    { tag: "div", classes: ["pxd-dock__bar"], attrs: {} },
    { tag: "button", classes: ["pxd-dock__btn"], attrs: {} },
  ];
  const bottomLabel = [...bottomBtn, { tag: "span", classes: ["pxd-dock__label"], attrs: {} }];
  assert.equal(resolveProp(rules, bottomLabel, "display"), "block", "bottom mode still shows button labels");
  assert.equal(resolveProp(rules, bottomBtn, "height"), "48px", "bottom mode still uses 48px button height");
});

test("T-fix 2a: More menu closes on outside-root pointerdown and chrome-button pointerdown (capture phase)", (t) => {
  const f = setup({}, {}, { height: 280 });
  t.after(() => { f.chrome.dispose(); f.restore(); });
  f.chrome.toolbar.setTool("select", false);
  f.chrome.toolbar.layoutDock();
  const more = f.root.querySelector(".pxd-dock__more");
  assert.ok(more);

  // Outside-root click (e.g. Roam body outside .pxd-root) closes the menu.
  more.click();
  assert.ok(f.root.querySelector(".pxd-dock__more-menu"), "menu opens");
  f.stub.dispatch(f.stub.document.body, "pointerdown", {});
  assert.equal(Boolean(f.root.querySelector(".pxd-dock__more-menu")), false, "outside-root pointerdown closes menu");

  // Chrome-button click (whose pointerdown calls stopPropagation) also closes the menu.
  more.click();
  assert.ok(f.root.querySelector(".pxd-dock__more-menu"));
  const bgBtn = f.root.querySelector(".pxd-toolbar__bg");
  f.stub.dispatch(bgBtn, "pointerdown", {});
  assert.equal(Boolean(f.root.querySelector(".pxd-dock__more-menu")), false, "chrome-button pointerdown closes menu");

  // Inside-menu pointerdown keeps it open.
  more.click();
  const item = f.root.querySelector(".pxd-dock__more-item");
  f.stub.dispatch(item, "pointerdown", {});
  assert.ok(f.root.querySelector(".pxd-dock__more-menu"), "pointerdown inside menu keeps it open");
});

test("T-fix 2b: Escape closes More menu (focus-scoped), never reaches Roam, and never pops the crumb", async (t) => {
  // Standalone chrome: focus-scoped Escape closes menu and never reaches document (Roam).
  const f = setup({}, {}, { height: 280 });
  t.after(() => { f.chrome.dispose(); f.restore(); });
  f.chrome.toolbar.setTool("select", false);
  f.chrome.toolbar.layoutDock();
  const more = f.root.querySelector(".pxd-dock__more");
  let roamSaw = 0;
  const onRoamKey = (ev) => { if (ev.key === "Escape") roamSaw += 1; };
  f.stub.document.addEventListener("keydown", onRoamKey);
  t.after(() => f.stub.document.removeEventListener("keydown", onRoamKey));

  more.click();
  assert.ok(f.root.querySelector(".pxd-dock__more-menu"));
  const ev = f.stub.dispatch(f.stub.document.activeElement || more, "keydown", { key: "Escape" });
  assert.equal(Boolean(f.root.querySelector(".pxd-dock__more-menu")), false, "Escape closes More menu");
  assert.equal(ev.defaultPrevented, true, "Escape is prevented");
  assert.equal(roamSaw, 0, "Escape must not reach Roam");

  // When focus is in an external Roam input outside .pxd-root, Escape belongs to Roam.
  more.click();
  const roamInput = f.stub.document.createElement("textarea");
  f.stub.document.body.append(roamInput);
  roamInput.focus();
  f.stub.dispatch(roamInput, "keydown", { key: "Escape" });
  assert.ok(f.root.querySelector(".pxd-dock__more-menu"), "focus outside root leaves More menu alone");
  assert.equal(roamSaw, 1, "Roam still receives Escape when focus is outside root");

  // Full board-view: Escape closes More menu without popping the breadcrumb or reaching Roam.
  const stub = createDomStub({ width: 900, height: 280 });
  const restore = stub.install();
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "board0001", string: "{{[[diagram]]}} Child", children: [] });
  const session = acquireSession("board0001", { host, linkDelay: 0 });
  const mountEl = stub.document.createElement("div");
  mountEl.className = "pxd-mount";
  stub.document.body.append(mountEl);
  const popped = [];
  let roamBoardSaw = 0;
  const onDocEsc = (e) => { if (e.key === "Escape") roamBoardSaw += 1; };
  stub.document.addEventListener("keydown", onDocEsc);
  const view = mountBoardView({
    host,
    session,
    mountEl,
    version: "3.54.1",
    crumbs: [{ uid: "rootAAAA1", title: "Root" }, { uid: "board0001", title: "Child" }],
    onCrumb: (i) => popped.push(i),
    autofocus: true,
  });
  t.after(() => {
    stub.document.removeEventListener("keydown", onDocEsc);
    view.dispose();
    session.release();
    resetSessions();
    restore();
  });
  stub.flushFrames();
  view.root._rect = R(0, 0, 900, 280);
  for (const b of view.root.querySelectorAll(".pxd-dock__btn")) {
    Object.defineProperties(b, { offsetHeight: { configurable: true, value: 34 }, offsetWidth: { configurable: true, value: 34 } });
  }
  stub.dispatch(view.root.querySelector(".pxd-palette"), "pointerenter", {});
  const bvMore = view.root.querySelector(".pxd-dock__more");
  assert.ok(bvMore, "board view shows More button on 280px board");
  bvMore.click();
  assert.ok(view.root.querySelector(".pxd-dock__more-menu"), "board view opens More menu");
  stub.dispatch(stub.window, "keydown", { key: "Escape" });
  assert.equal(Boolean(view.root.querySelector(".pxd-dock__more-menu")), false, "Escape closes More menu in board view");
  assert.deepEqual(popped, [], "Escape closing More menu must NOT pop the crumb");
  assert.equal(roamBoardSaw, 0, "Escape closing More menu must NOT reach Roam");

  // Second Escape (menu already closed) pops the crumb as usual.
  stub.dispatch(stub.window, "keydown", { key: "Escape" });
  assert.deepEqual(popped, [0], "next Escape pops the crumb once More menu is closed");
});

test("T-fix 2c: opening More menu hides the options flyout and closing restores it", async (t) => {
  const f = setup({}, {}, { height: 280 });
  t.after(() => { f.chrome.dispose(); f.restore(); });
  f.chrome.toolbar.setTool("card", false);
  f.chrome.toolbar.layoutDock();
  assert.equal(f.opts.style.display, "");
  assert.ok(!f.opts.hidden);
  const more = f.root.querySelector(".pxd-dock__more");
  assert.ok(more);

  more.click();
  assert.ok(f.root.querySelector(".pxd-dock__more-menu"));
  assert.equal(f.opts.hidden, true, "flyout is hidden while More menu is open");
  assert.ok(has(f.bar, "pxd-dock__bar--more-open"), "bar marks More menu open");

  // CSS cascade also guarantees display:none beats tight flyout specificity.
  const rules = parseCssRules(await read("../src/css/chrome.css"));
  const chain = [
    { tag: "div", classes: ["pxd-root", "pxd-root--docked", "pxd-root--dock-left"], attrs: {} },
    { tag: "div", classes: ["pxd-palette", "pxd-palette--tight"], attrs: {} },
    { tag: "div", classes: ["pxd-dock__bar", "pxd-dock__bar--more-open"], attrs: {} },
    { tag: "div", classes: ["pxd-dock__options", "pxd-dock__options--flyout"], attrs: {} },
  ];
  assert.equal(resolveProp(rules, chain, "display"), "none", "CSS hides flyout while bar has more-open");

  // Closing the menu restores the flyout.
  f.stub.dispatch(f.stub.document.body, "pointerdown", {});
  assert.equal(f.opts.hidden, false, "flyout restores when More menu closes");
  assert.ok(!has(f.bar, "pxd-dock__bar--more-open"));
});

test("T-fix 2d: More menu clamps inside short board with max-height and overflow-y: auto", async (t) => {
  const f = setup({}, {}, { height: 220 });
  t.after(() => { f.chrome.dispose(); f.restore(); });
  const tb = f.root.querySelector(".pxd-toolbar");
  tb._rect = R(8, 8, 892, 42);
  f.bar._rect = R(8, 60, 52, 204);
  f.chrome.toolbar.setTool("select", false);
  f.chrome.toolbar.layoutDock();
  const more = f.root.querySelector(".pxd-dock__more");
  assert.ok(more);
  more.click();
  const menu = f.root.querySelector(".pxd-dock__more-menu");
  assert.ok(menu);
  const maxH = Number.parseFloat(menu.style.maxHeight);
  assert.ok(Number.isFinite(maxH) && maxH > 0 && maxH <= 220 - 42 - 16, `maxHeight (${maxH}) must fit between toolbar and root bottom`);
  assert.equal(menu.style.overflowY, "auto", "menu enables vertical scrolling when clamped");
  const topInRoot = f.bar._rect.top + Number.parseFloat(menu.style.top);
  assert.ok(topInRoot >= 42 + 8, `menu top (${topInRoot}) must not clip above root or under toolbar`);
  assert.ok(topInRoot + Math.min(maxH, 240) <= 220 - 8, "menu bottom stays inside root");

  const rules = parseCssRules(await read("../src/css/chrome.css"));
  const menuChain = [
    { tag: "div", classes: ["pxd-root", "pxd-root--docked", "pxd-root--dock-left"], attrs: {} },
    { tag: "div", classes: ["pxd-palette"], attrs: {} },
    { tag: "div", classes: ["pxd-dock__bar"], attrs: {} },
    { tag: "div", classes: ["pxd-dock__more-menu"], attrs: {} },
  ];
  assert.equal(resolveProp(rules, menuChain, "overflow-y"), "auto");
});

test("T-fix 6: listener count stays flat over 20 tool switches and More menu opens on a short board", (t) => {
  const f = setup({}, {}, { height: 280 });
  t.after(() => { f.chrome.dispose(); f.restore(); });
  f.chrome.toolbar.setTool("select", false);
  f.chrome.toolbar.layoutDock();
  const baseline = f.stub.listenerCount();
  const cycle = ["card", "text", "sticky", "shape", "section", "board", "connect", "select"];
  for (let i = 0; i < 20; i += 1) {
    f.chrome.toolbar.setTool(cycle[i % cycle.length], false);
    f.chrome.toolbar.layoutDock();
  }
  assert.equal(f.stub.listenerCount(), baseline, "listener count stays flat across 20 tool switches on a short board");
  for (let i = 0; i < 10; i += 1) {
    const more = f.root.querySelector(".pxd-dock__more");
    assert.ok(more);
    more.click();
    assert.ok(f.root.querySelector(".pxd-dock__more-menu"));
    f.stub.dispatch(f.stub.document.body, "pointerdown", {});
    assert.equal(Boolean(f.root.querySelector(".pxd-dock__more-menu")), false);
  }
  assert.equal(f.stub.listenerCount(), baseline, "listener count stays flat across More menu open/close cycles");
});

test("T-fix 8: closeEdgePops() indentation matches closeDockMenu() in openEdgePop", async () => {
  const src = await read("../src/view/chrome.js");
  const pairs = [...src.matchAll(/([ \t]+)closeDockMenu\(\);\r?\n([ \t]+)closeEdgePops\(\);/g)];
  assert.ok(pairs.length >= 3, "expected at least 3 closeDockMenu/closeEdgePops pairs");
  for (const [, a, b] of pairs) {
    assert.equal(b, a, "closeEdgePops() must have the same indentation as closeDockMenu()");
  }
});

test("T-fix 3: flyout positions after layoutDock (never sync in applyDockOptions), anchors to More when overflowed, bails on zero rects", (t) => {
  // 1. Deferred frame: setTool must NOT synchronously position the flyout or read rects before layoutDock runs.
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  root._rect = R(0, 0, 900, 600);
  stub.document.body.append(root);
  let queued = null;
  const deferredTimers = { later: () => () => {}, frame(fn) { queued = fn; return () => { queued = null; }; } };
  const chrome = createChrome({ doc: stub.document, root, version: "3.54.1", settings: { get: () => undefined }, timers: deferredTimers, on: {} });
  t.after(() => { chrome.dispose(); restore(); });
  const bar = root.querySelector(".pxd-dock__bar");
  const opts = root.querySelector(".pxd-dock__options");
  bar._rect = R(8, 80, 52, 480);
  opts._rect = R(60, 120, 220, 210);
  Object.defineProperties(opts, { offsetWidth: { configurable: true, value: 160 }, offsetHeight: { configurable: true, value: 90 } });
  let y = 5;
  for (const b of root.querySelectorAll(".pxd-dock__btn")) {
    b._rect = R(13, 80 + y, 47, 80 + y + 34);
    Object.defineProperties(b, {
      offsetLeft: { configurable: true, value: 5 },
      offsetTop: { configurable: true, value: y },
      offsetWidth: { configurable: true, value: 34 },
      offsetHeight: { configurable: true, value: 34 },
    });
    y += 37;
  }
  chrome.toolbar.setTool("card", false);
  assert.equal(opts.style["--pxd-opt-y"], undefined, "applyDockOptions must not synchronously set --pxd-opt-y before layoutDock");
  assert.ok(typeof queued === "function", "layout is scheduled on the next frame");
  queued();
  assert.ok(opts.style["--pxd-opt-y"] !== undefined, "layoutDock positions the flyout after fitDock");

  // 2. When active tool is in overflow (0x0 rect), anchor to the More button instead of jumping to 0.
  const short = setup({}, {}, { height: 220 });
  t.after(() => { short.chrome.dispose(); short.restore(); });
  short.bar._rect = R(8, 56, 52, 200);
  short.chrome.toolbar.setTool("card", false);
  short.chrome.toolbar.layoutDock();
  const cardBtn = short.root.querySelectorAll(".pxd-dock__btn").find((b) => b.dataset.tool === "card");
  const moreBtn = short.root.querySelector(".pxd-dock__more");
  assert.ok(moreBtn, "short board has More button");
  // Simulate active tool sitting in overflow with a 0x0 rect while More is at y=160..194.
  cardBtn.classList.add("pxd-dock__btn--overflow");
  cardBtn._rect = R(0, 0, 0, 0);
  moreBtn._rect = R(13, 160, 47, 194);
  short.opts.style.removeProperty("--pxd-opt-y");
  // Trigger position via layoutDock (keeping cardBtn overflowed by overriding rect with 0x0).
  short.chrome.toolbar.setTool("card", false);
  short.chrome.toolbar.layoutDock();
  const expectedMore = placeOptionsFlyout({
    bar: short.bar._rect,
    button: moreBtn._rect,
    flyout: { w: 160, h: 90 },
    bounds: { left: 0, top: 0, right: 900, bottom: 220 },
    gap: 8,
    margin: 8,
  });
  assert.equal(short.opts.style["--pxd-opt-y"], `${expectedMore.relTop}px`, "zero-rect active tool anchors flyout to More button");

  // 3. Bail on zero rects: when root/bar/button rects are 0x0 (no non-zero More), do not write --pxd-opt-y.
  const zero = setup({}, {}, { height: 600 });
  t.after(() => { zero.chrome.dispose(); zero.restore(); });
  zero.bar._rect = R(0, 0, 0, 0);
  zero.opts.style.removeProperty("--pxd-opt-y");
  zero.chrome.toolbar.setTool("card", false);
  zero.chrome.toolbar.layoutDock();
  assert.equal(zero.opts.style["--pxd-opt-y"], undefined, "zero bar rect bails without writing --pxd-opt-y");
});

test("T-fix 5: stacked reader reserves top toolbar height at H=560 and dockSig reacts to read/read-stack classes", async (t) => {
  // 1. read-pane.css reserves top toolbar height in stacked reader (not bare 27% which clips under top bar at H=560).
  const readCss = await read("../src/css/read-pane.css");
  const rules = parseCssRules(readCss);
  const stackPalette = [
    { tag: "div", classes: ["pxd-root", "pxd-root--docked", "pxd-root--dock-left", "pxd-root--read", "pxd-root--read-stack"], attrs: {} },
    { tag: "div", classes: ["pxd-palette"], attrs: {} },
  ];
  const topVal = resolveProp(rules, stackPalette, "top");
  assert.ok(topVal && topVal !== "27%", `stacked reader left palette top (${topVal}) must reserve top toolbar height`);
  const calcMatch = /calc\(\s*27%\s*\+\s*(\d+)px\s*\)/.exec(topVal);
  assert.ok(calcMatch, `expected calc(27% + Npx), got ${topVal}`);
  const shift = Number(calcMatch[1]);
  // Verify at H=560 that the fitted bar clears both the 44px top toolbar and the 54% stacked reader edge.
  const H = 560;
  const f = setup({}, {}, { height: H });
  t.after(() => { f.chrome.dispose(); f.restore(); });
  f.root.classList.add("pxd-root--read", "pxd-root--read-stack");
  f.chrome.toolbar.setTool("select", false);
  f.chrome.toolbar.layoutDock();
  const visibleBtns = f.palette.querySelectorAll(".pxd-dock__btn").filter((b) => !has(b, "pxd-dock__btn--overflow"));
  const barH = 14 + visibleBtns.length * 34 + 4 * Math.max(0, visibleBtns.length - 1);
  const center = H * 0.27 + shift;
  assert.ok(center - barH / 2 >= 48, `bar top (${center - barH / 2}) must stay below the 44px top toolbar`);
  assert.ok(center + barH / 2 <= H * 0.54, `bar bottom (${center + barH / 2}) must stay above the stacked reader`);

  // 2. dockSig() includes pxd-root--read and pxd-root--read-stack so reuse passes refit when reader toggles.
  const g = setup({ "task-tool": false }, {}, { height: 560 });
  t.after(() => { g.chrome.dispose(); g.restore(); });
  g.chrome.toolbar.setTool("select", false);
  // Trigger ResizeObserver once so dockRoLive becomes true, then clear dirty via layoutDock.
  for (const obs of g.stub.observers) obs.cb?.();
  g.chrome.toolbar.layoutDock({ reuse: true });
  assert.equal(Boolean(g.root.querySelector(".pxd-dock__more")), false, "560px board without reader fits all tools");

  // Toggle stacked reader WITHOUT resizing root: reuse pass must detect dockSig change and overflow!
  g.root.classList.add("pxd-root--read", "pxd-root--read-stack");
  g.chrome.toolbar.layoutDock({ reuse: true });
  assert.ok(g.root.querySelector(".pxd-dock__more"), "dockSig must notice pxd-root--read-stack and refit into More");
});

test("T-fix 9: fitDock separator count ignores the hidden separator inside options flyout", (t) => {
  // 12 tools * 34px + 11 * 3px gap + 12px pad = 453px; 2 visible group seps = +12px -> 465px.
  // Counting the hidden 3rd sep inside dockOptions made full=471px, overflowing at avail=466 (height=570).
  // R11 HEP-10: the 12 visible tools of the default dock (Pen in, Task off).
  const f = setup({ "task-tool": false }, {}, { height: 570 });
  t.after(() => { f.chrome.dispose(); f.restore(); });
  f.chrome.toolbar.setTool("card", false);
  f.chrome.toolbar.layoutDock();
  assert.ok(!has(f.palette, "pxd-palette--tight"), "465px bar fits 466px avail without counting hidden flyout separator");
  assert.equal(Boolean(f.root.querySelector(".pxd-dock__more")), false);
});

test("T-fix 10: placeOptionsFlyout returns relLeft and chrome writes --pxd-opt-x so flyout clamps on narrow boards", async (t) => {
  const at = placeOptionsFlyout({
    bar: { left: 8, top: 80, right: 52, bottom: 480, width: 44, height: 400 },
    button: { left: 13, top: 180, right: 47, bottom: 214, width: 34, height: 34 },
    flyout: { w: 160, h: 90 },
    bounds: { left: 0, top: 44, right: 200, bottom: 560 },
    gap: 8,
    margin: 8,
  });
  // Clamped left = 200 - 8 - 160 = 32; relLeft = 32 - 8 = 24.
  assert.equal(at.left, 32);
  assert.equal(at.relLeft, 24);

  const f = setup({}, {}, { width: 200, height: 560 });
  t.after(() => { f.chrome.dispose(); f.restore(); });
  f.chrome.toolbar.setTool("card", false);
  f.chrome.toolbar.layoutDock();
  assert.equal(f.opts.style["--pxd-opt-x"], "24px", "chrome writes clamped --pxd-opt-x");

  const rules = parseCssRules(await read("../src/css/chrome.css"));
  const flyoutChain = [
    { tag: "div", classes: ["pxd-root", "pxd-root--docked", "pxd-root--dock-left"], attrs: {} },
    { tag: "div", classes: ["pxd-palette"], attrs: {} },
    { tag: "div", classes: ["pxd-dock__bar"], attrs: {} },
    { tag: "div", classes: ["pxd-dock__options", "pxd-dock__options--flyout"], attrs: {} },
  ];
  assert.match(resolveProp(rules, flyoutChain, "left") || "", /--pxd-opt-x/, "flyout CSS reads --pxd-opt-x");
});

test("T-fix 7: addBeside / panToShow respects insets.left so new cards never land under the left toolbar", (t) => {
  const stub = createDomStub({ width: 900, height: 600 });
  const restore = stub.install();
  const fake = createFakeRoam();
  fake.storage.setItem("plexus-diagram:vp:g:panL00001", JSON.stringify({ x: 0, y: 0, zoom: 1 }));
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({
    uid: "panL00001",
    string: "{{[[diagram]]}} PanLeft",
    children: [
      { uid: "cardL0001", string: "Seed", props: { plexus: { v: 2, x: -210, y: 120, w: 200, h: 120 } } },
    ],
  });
  const session = acquireSession("panL00001", { host, linkDelay: 0 });
  const mountEl = stub.document.createElement("div");
  mountEl.className = "pxd-mount";
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, version: "3.54.1" });
  t.after(() => {
    view.dispose();
    session.release();
    resetSessions();
    restore();
  });
  stub.flushFrames();
  view.root._rect = R(0, 0, 900, 600);
  const dockBar = view.root.querySelector(".pxd-dock__bar");
  dockBar._rect = R(8, 80, 52, 480);
  const tb = view.root.querySelector(".pxd-toolbar");
  tb._rect = R(8, 8, 892, 42);
  assert.ok(Math.abs(view.cameraRect().x) < 0.01, "camera starts at x=0");

  // Select cardL0001 (-210..-10). addBeside places the new card at x = -10 + 40 = 30, which is UNDER the 52px left bar.
  view.controller.select(["cardL0001"]);
  view.addBeside("((newcard01))");
  stub.flushFrames();
  const cam = view.cameraRect();
  const screenLeftOfNewCard = (30 - cam.x) * view.state().zoom;
  assert.ok(
    screenLeftOfNewCard >= 52 + 24 - 1,
    `new card screen left (${screenLeftOfNewCard}) must clear the 52px left toolbar plus 24px pad`,
  );
});
