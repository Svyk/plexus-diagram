import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createDomStub } from "./fixtures/dom-stub.js";
import { HOVER_PREWARM_MS, NAV_LABEL } from "../src/view/atlas-tab.js";
import { createTopbarButton, findTopbarPlace, TOPBAR_CLASS } from "../src/view/topbar-button.js";
import { readSettings, settingsDefaults } from "../src/settings.js";

// Roam's top bar as measured: spacer-sm, back and forward arrows (desktop app), the yesterday-tomorrow group, the
// flexible left spacer, then the right-hand group.
function topbar(stub, { opener = false, spacerSm = true, arrows = true, todayTomorrow = true, leftSpacer = true, right = true } = {}) {
  const doc = stub.document;
  const bar = doc.createElement("div");
  bar.className = "rm-topbar";
  const add = (cls, id) => {
    const n = doc.createElement(cls.startsWith("span") ? "span" : "div");
    n.className = cls.replace(/^span /, "");
    if (id) n.id = id;
    bar.append(n);
    return n;
  };
  const nodes = {};
  if (opener) nodes.opener = add("span bp3-button bp3-minimal bp3-small rm-open-left-sidebar-btn");
  if (spacerSm) nodes.spacerSm = add("rm-topbar__spacer-sm");
  if (arrows) {
    nodes.back = add("span bp3-button bp3-minimal bp3-small rm-topbar__arrow-button rm-electron-nav-back-btn");
    nodes.forward = add("span bp3-button bp3-minimal bp3-small rm-topbar__arrow-button rm-electron-nav-forward-btn");
  }
  if (todayTomorrow) nodes.todayTomorrow = add("today-tomorrow", "todayTomorrow");
  if (leftSpacer) nodes.leftSpacer = add("rm-topbar__left-spacer");
  if (right) nodes.sync = add("rm-sync");
  doc.body.append(bar);
  return { bar, ...nodes };
}

function setup(opts = {}) {
  const stub = createDomStub({});
  const restore = stub.install();
  const calls = [];
  let enabled = true;
  const btn = createTopbarButton({
    doc: stub.document,
    win: stub.window,
    enabled: () => enabled,
    onToggle: () => calls.push("toggle"),
    onIntent: () => calls.push("intent"),
    ...opts,
  });
  return { stub, restore, btn, calls, setEnabled: (v) => { enabled = v; } };
}

const names = (bar) => Array.from(bar.children).map((c) => (c.id === "todayTomorrow" ? `#${c.id}` : String(c.className).split(/\s+/).find((x) => x.startsWith("rm-") || x.startsWith("pxd-")) || String(c.className)));

// Counts childList writes under `target` while `fn` runs.
function writesDuring(stub, target, fn) {
  const MO = stub.window.MutationObserver || globalThis.MutationObserver;
  const obs = new MO(() => {});
  obs.observe(target, { childList: true, subtree: true });
  fn();
  const n = obs.queue.length;
  obs.disconnect();
  return n;
}

test("placed before the left spacer: after the arrows and after yesterday-tomorrow's buttons", () => {
  const t = setup();
  try {
    const s = topbar(t.stub);
    assert.equal(t.btn.ensure(), true);
    assert.deepEqual(names(s.bar), [
      "rm-topbar__spacer-sm", "rm-topbar__arrow-button", "rm-topbar__arrow-button", "#todayTomorrow", TOPBAR_CLASS, "rm-topbar__left-spacer", "rm-sync",
    ]);
  } finally { t.restore(); }
});

test("placement fallbacks: no yesterday-tomorrow, no left spacer, only the open-sidebar button, none, no top bar", () => {
  const cases = [
    [{ todayTomorrow: false }, ["rm-topbar__spacer-sm", "rm-topbar__arrow-button", "rm-topbar__arrow-button", TOPBAR_CLASS, "rm-topbar__left-spacer", "rm-sync"]],
    [{ leftSpacer: false }, ["rm-topbar__spacer-sm", "rm-topbar__arrow-button", "rm-topbar__arrow-button", TOPBAR_CLASS, "#todayTomorrow", "rm-sync"]],
    [{ opener: true, spacerSm: false, arrows: false, todayTomorrow: false, leftSpacer: false }, ["rm-open-left-sidebar-btn", TOPBAR_CLASS, "rm-sync"]],
    [{ spacerSm: false, arrows: false, todayTomorrow: false, leftSpacer: false }, [TOPBAR_CLASS, "rm-sync"]],
  ];
  for (const [opts, expected] of cases) {
    const t = setup();
    try {
      const s = topbar(t.stub, opts);
      assert.equal(t.btn.ensure(), true, JSON.stringify(opts));
      assert.deepEqual(names(s.bar), expected, JSON.stringify(opts));
    } finally { t.restore(); }
  }
  const t = setup();
  try {
    assert.equal(findTopbarPlace(null), null);
    assert.equal(t.btn.ensure(), false);
    assert.equal(t.btn.node(), null, "nothing is built while the top bar has not mounted");
    const s = topbar(t.stub);
    assert.equal(t.btn.ensure(), true, "the next ensure() puts it in");
    assert.equal(s.leftSpacer.previousElementSibling, t.btn.node());
  } finally { t.restore(); }
});

test("Roam's button look, a role, a tab stop, a name, and the shared glyph with no text", () => {
  const t = setup();
  try {
    topbar(t.stub);
    t.btn.ensure();
    const node = t.btn.node();
    assert.equal(node.tagName, "SPAN");
    for (const cls of ["bp3-button", "bp3-minimal", "bp3-small", TOPBAR_CLASS]) assert.ok(node.classList.contains(cls), cls);
    assert.equal(node.getAttribute("role"), "button");
    assert.equal(node.getAttribute("tabindex"), "0");
    assert.equal(node.getAttribute("title"), NAV_LABEL);
    assert.equal(node.getAttribute("aria-label"), NAV_LABEL);
    assert.equal(node.getAttribute("aria-pressed"), "false");
    assert.equal(node.children.length, 1);
    const svg = node.children[0];
    assert.equal(svg.tagName, "SVG");
    assert.match(svg.getAttribute("class"), /\bbp3-icon\b/);
    assert.equal(svg.children[0].getAttribute("d").startsWith("M2.5 3.5h4v3h-4z"), true);
    assert.equal(node.textContent, "");
    assert.ok(!String(node.className).includes("atlas"), "the class never carries the Atlas prefix");
    const src = readFileSync(new URL("../src/view/topbar-button.js", import.meta.url), "utf8");
    assert.ok(!src.includes("M2.5 3.5"), "the glyph path is shared, not pasted");
  } finally { t.restore(); }
});

test("ensure() in place writes nothing; it re-inserts after removal and after a foreign node lands before the spacer", () => {
  const t = setup();
  try {
    const s = topbar(t.stub);
    t.btn.ensure();
    const node = t.btn.node();
    assert.equal(writesDuring(t.stub, s.bar, () => { for (let i = 0; i < 5; i += 1) assert.equal(t.btn.ensure(), true); }), 0);
    node.remove();
    assert.equal(t.btn.ensure(), true);
    assert.equal(t.btn.node(), node, "the same node goes back");
    assert.equal(s.leftSpacer.previousElementSibling, node);
    const foreign = t.stub.document.createElement("div");
    foreign.className = "other-plugin";
    s.leftSpacer.before(foreign);
    assert.equal(node.nextElementSibling, foreign);
    t.btn.ensure();
    assert.equal(s.leftSpacer.previousElementSibling, node);
    assert.equal(node.previousElementSibling, foreign);
    assert.equal(Array.from(s.bar.children).filter((c) => c === node).length, 1);
  } finally { t.restore(); }
});

test("ensure() in place without a left spacer writes nothing either", () => {
  for (const opts of [{ leftSpacer: false }, { spacerSm: false, arrows: false, todayTomorrow: false, leftSpacer: false, opener: true }, { spacerSm: false, arrows: false, todayTomorrow: false, leftSpacer: false }]) {
    const t = setup();
    try {
      const s = topbar(t.stub, opts);
      t.btn.ensure();
      assert.equal(writesDuring(t.stub, s.bar, () => t.btn.ensure()), 0, JSON.stringify(opts));
    } finally { t.restore(); }
  }
});

test("a re-rendered left side: the button follows the new spacer", () => {
  const t = setup();
  try {
    const s = topbar(t.stub);
    t.btn.ensure();
    const node = t.btn.node();
    // Roam replaces the left-hand nodes when the left sidebar collapses: the button is dropped with them.
    for (const n of [s.spacerSm, s.back, s.forward, s.todayTomorrow, s.leftSpacer, node]) n.remove();
    const doc = t.stub.document;
    const opener = doc.createElement("span");
    opener.className = "rm-open-left-sidebar-btn";
    const spacer = doc.createElement("div");
    spacer.className = "rm-topbar__left-spacer";
    s.bar.prepend(spacer);
    s.bar.prepend(opener);
    t.btn.ensure();
    assert.deepEqual(names(s.bar), ["rm-open-left-sidebar-btn", TOPBAR_CLASS, "rm-topbar__left-spacer", "rm-sync"]);
  } finally { t.restore(); }
});

test("setting off: no button and ensure() adds none; on again adds it at once", () => {
  const t = setup();
  try {
    const s = topbar(t.stub);
    t.setEnabled(false);
    assert.equal(t.btn.ensure(), false);
    assert.equal(s.bar.querySelector(`.${TOPBAR_CLASS}`), null);
    assert.equal(t.btn.node(), null);
    t.setEnabled(true);
    assert.equal(t.btn.ensure(), true);
    assert.ok(s.bar.querySelector(`.${TOPBAR_CLASS}`));
    t.setEnabled(false);
    assert.equal(t.btn.ensure(), false);
    assert.equal(s.bar.querySelector(`.${TOPBAR_CLASS}`), null, "removed on the next ensure");
  } finally { t.restore(); }
});

test("the setting is on by default, also for stored settings that have never seen the key", () => {
  assert.equal(settingsDefaults()["atlas-topbar"], true);
  const stored = { "atlas-tab": false };
  const read = readSettings({ settings: { get: (id) => stored[id] } });
  assert.equal(read["atlas-topbar"], true);
  assert.equal(read["atlas-tab"], false, "the two settings are separate");
});

test("click, Enter and Space toggle; other keys do nothing", () => {
  const t = setup();
  try {
    topbar(t.stub);
    t.btn.ensure();
    const node = t.btn.node();
    t.stub.dispatch(node, "click", { button: 0 });
    t.stub.dispatch(node, "keydown", { key: "Enter" });
    t.stub.dispatch(node, "keydown", { key: " " });
    t.stub.dispatch(node, "keydown", { key: "a" });
    assert.deepEqual(t.calls, ["toggle", "toggle", "toggle"]);
  } finally { t.restore(); }
});

test("resting on it 80 ms prewarms, not before; leaving earlier cancels", () => {
  const t = setup();
  try {
    topbar(t.stub);
    t.btn.ensure();
    const node = t.btn.node();
    t.stub.dispatch(node, "pointerenter", {});
    assert.equal(t.stub.timers.size, 1);
    assert.equal([...t.stub.timers][0].ms, HOVER_PREWARM_MS);
    assert.deepEqual(t.calls, [], "not before the timer");
    t.stub.dispatch(node, "pointerleave", {});
    assert.equal(t.stub.timers.size, 0);
    t.stub.flushTimers();
    assert.deepEqual(t.calls, []);
    t.stub.dispatch(node, "pointerenter", {});
    t.stub.flushTimers();
    assert.deepEqual(t.calls, ["intent"]);
  } finally { t.restore(); }
});

test("setOpen shows the pressed state, also on a button built while the Atlas is open, and writes only on a change", () => {
  const t = setup();
  try {
    t.btn.setOpen(true);
    const s = topbar(t.stub);
    t.btn.ensure();
    const node = t.btn.node();
    assert.equal(node.classList.contains("bp3-active"), true);
    assert.equal(node.getAttribute("aria-pressed"), "true");
    t.btn.setOpen(false);
    assert.equal(node.classList.contains("bp3-active"), false);
    assert.equal(node.getAttribute("aria-pressed"), "false");
    let sets = 0;
    const real = node.setAttribute;
    node.setAttribute = (...a) => { sets += 1; return real.apply(node, a); };
    t.btn.setOpen(false);
    assert.equal(sets, 0);
    assert.ok(s.bar.contains(node));
  } finally { t.restore(); }
});

test("unload leaves no button, no listener and no timer", () => {
  const t = setup();
  try {
    const s = topbar(t.stub);
    const before = t.stub.listenerCount();
    t.btn.ensure();
    assert.equal(t.stub.listenerCount() - before, 3, "idle: click, keydown, pointerenter");
    t.stub.dispatch(t.btn.node(), "pointerenter", {});
    assert.equal(t.stub.listenerCount() - before, 4, "pointerleave only while the hover timer runs");
    t.btn.dispose();
    assert.equal(s.bar.querySelector(`.${TOPBAR_CLASS}`), null);
    assert.equal(t.stub.listenerCount(), before);
    assert.equal(t.stub.timers.size, 0);
  } finally { t.restore(); }
});

test("the button's rules live in core CSS: gap, glyph in the icon colour, focus ring; no Atlas prefix", () => {
  const css = readFileSync(new URL("../src/css/nav-diagrams.css", import.meta.url), "utf8");
  assert.match(css, /\.pxd-topbar-diagrams\s*\{[^}]*margin-left:\s*4px/);
  assert.match(css, /\.pxd-topbar-diagrams__icon\s*\{[^}]*stroke:\s*currentColor/);
  assert.match(css, /\.pxd-topbar-diagrams:focus-visible\s*\{[^}]*outline/);
  assert.ok(!css.includes("pxd-atlas"));
});

test("F2b: the pressed look is the button's own: a fill and the glyph from its text colour, stronger on hover, no fixed colour", () => {
  const css = readFileSync(new URL("../src/css/nav-diagrams.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
  const pressedRules = rules.filter((r) => r.selector.includes(".pxd-topbar-diagrams.bp3-active"));
  const base = pressedRules.find((r) => !r.selector.includes(":hover") && !r.selector.includes("__icon"));
  const hover = pressedRules.find((r) => r.selector.includes(":hover"));
  const icon = pressedRules.find((r) => r.selector.includes("__icon"));
  assert.ok(base && hover && icon, "pressed, pressed and hovered, pressed glyph");
  for (const r of [base, hover, icon]) {
    assert.ok(r.selector.startsWith(".rm-topbar .bp3-button.bp3-minimal"), `${r.selector} is specific enough for a theme's minimal button rules`);
    assert.ok(r.selector.includes('[aria-pressed="true"]'));
    assert.ok(!/!important/.test(r.body));
    assert.ok(!/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|var\(/i.test(r.body), `${r.selector} uses no fixed colour or token`);
  }
  const mix = (body) => Number(body.match(/background:\s*color-mix\(in srgb, currentColor (\d+)%, transparent\)/)?.[1]);
  assert.ok(mix(base.body) > 0, "a quiet fill from the text colour");
  assert.ok(mix(hover.body) > mix(base.body), "a little stronger on hover");
  assert.match(icon.body, /stroke:\s*currentColor/);
  assert.match(icon.body, /color:\s*inherit/, "the glyph takes the button's text colour, not Blueprint's icon grey");
  const unpressed = rules.filter((r) => r.selector.includes("pxd-topbar-diagrams") && !r.selector.includes("bp3-active"));
  assert.ok(unpressed.every((r) => !/background/.test(r.body)), "not pressed keeps the neighbours' look");
});
