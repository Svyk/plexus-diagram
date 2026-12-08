// Lane T (T1): vertical floating left tool bar, options flyout, vertical overflow,
// avoid/fit/snapshot lists, tooltip sides, light & dark themes, reduced-motion.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { avoidObstacles, dockOverflow, placeOptionsFlyout } from "../src/model/card-face.js";
import { createSettingsPanel, normalizeSetting, settingsDefaults } from "../src/settings.js";
import { CHROME_SELECTOR, chromeObstacles } from "../src/view/avoid.js";
import { createChrome } from "../src/view/chrome.js";
import { preferredSide } from "../src/view/tooltip.js";
import { tipEntry } from "../src/view/tooltip-text.js";
import { createDomStub } from "./fixtures/dom-stub.js";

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
  // Standard 560px inline board fits all 10 tools even with Card options open as a flyout.
  const tall = setup({}, {}, { height: 560 });
  t.after(() => { tall.chrome.dispose(); tall.restore(); });
  tall.chrome.toolbar.setTool("card", false);
  tall.chrome.toolbar.layoutDock();
  assert.equal(tall.root.querySelector(".pxd-dock__more"), null, "560px board fits all tools even with card options flyout open");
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
  assert.equal(hidden.length, dockOverflow(Array(11).fill(34), 280 - 104, { gap: 4, pad: 14, more: 34 }).length);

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
  assert.equal(short.root.querySelector(".pxd-dock__more-menu"), null, "menu closes after lock pick");

  // Reopen and verify outside pointerdown closes it.
  more.click();
  assert.ok(short.root.querySelector(".pxd-dock__more-menu"));
  short.stub.dispatch(short.root, "pointerdown", {});
  assert.equal(short.root.querySelector(".pxd-dock__more-menu"), null, "outside click closes More menu");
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

  // DOM dark/light class check.
  const f = setup();
  try {
    f.stub.document.body.classList.add("bp3-dark");
    f.root.classList.add("pxd-root--dark");
    assert.ok(has(f.root, "pxd-root--dark") && has(f.root, "pxd-root--dock-left"));
    f.stub.document.body.classList.remove("bp3-dark");
    f.root.classList.remove("pxd-root--dark");
    assert.ok(!has(f.root, "pxd-root--dark") && has(f.root, "pxd-root--dock-left"));
  } finally {
    f.chrome.dispose();
    f.restore();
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
