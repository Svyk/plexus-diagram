import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createAtlasTab, HOVER_PREWARM_MS, NAV_CLASS } from "../src/view/atlas-tab.js";

function sidebar(stub, { allPages = true, overview = true, daily = true, starred = true } = {}) {
  const doc = stub.document;
  const content = doc.createElement("div");
  content.className = "roam-sidebar-content";
  const add = (cls) => { const n = doc.createElement("div"); n.className = cls; content.append(n); return n; };
  const nodes = {};
  if (daily) nodes.daily = add("log-button rm-left-sidebar__daily-notes");
  if (overview) nodes.overview = add("log-button rm-left-sidebar__graph-overview");
  if (allPages) nodes.allPages = add("log-button rm-left-sidebar__all-pages");
  if (starred) nodes.starred = add("starred-pages-wrapper");
  doc.body.append(content);
  return { content, ...nodes };
}

function setup(opts = {}) {
  const stub = createDomStub({});
  const restore = stub.install();
  const calls = [];
  let enabled = true;
  const tab = createAtlasTab({
    doc: stub.document,
    win: stub.window,
    enabled: () => enabled,
    onToggle: () => calls.push("toggle"),
    onIntent: () => calls.push("intent"),
    ...opts,
  });
  return { stub, restore, tab, calls, setEnabled: (v) => { enabled = v; } };
}

const kidsOf = (node) => Array.from(node.children).map((c) => String(c.className));

test("inserted right after All Pages with the built-in look, a role and a tab stop", () => {
  const t = setup();
  try {
    const s = sidebar(t.stub);
    assert.equal(t.tab.ensure(), true);
    const node = t.tab.node();
    assert.deepEqual(kidsOf(s.content), [
      "log-button rm-left-sidebar__daily-notes", "log-button rm-left-sidebar__graph-overview",
      "log-button rm-left-sidebar__all-pages", `log-button ${NAV_CLASS}`, "starred-pages-wrapper",
    ]);
    assert.equal(node.getAttribute("role"), "button");
    assert.equal(node.getAttribute("tabindex"), "0");
    assert.equal(node.textContent.includes("Plexus Diagrams"), true);
    assert.ok(!String(node.className).includes("atlas"), "the class never carries the Atlas prefix");
  } finally { t.restore(); }
});

test("fallbacks in order: Graph Overview, Daily Notes, before the starred pages; no sidebar yet means not inserted", () => {
  for (const [opts, expected] of [
    [{ allPages: false }, 2],
    [{ allPages: false, overview: false }, 1],
    [{ allPages: false, overview: false, daily: false }, 0],
  ]) {
    const t = setup();
    try {
      const s = sidebar(t.stub, opts);
      t.tab.ensure();
      assert.equal(kidsOf(s.content).indexOf(`log-button ${NAV_CLASS}`), expected, JSON.stringify(opts));
    } finally { t.restore(); }
  }
  const t = setup();
  try {
    assert.equal(t.tab.ensure(), false);
    assert.equal(t.tab.node(), null, "nothing is built while the sidebar has not mounted");
    sidebar(t.stub);
    assert.equal(t.tab.ensure(), true);
  } finally { t.restore(); }
});

test("ensure() is a no-op while connected and re-inserts after Roam drops the node", () => {
  const t = setup();
  try {
    const s = sidebar(t.stub);
    t.tab.ensure();
    const node = t.tab.node();
    assert.equal(t.tab.ensure(), true);
    assert.equal(Array.from(s.content.children).filter((c) => c === node).length, 1);
    node.remove();
    assert.equal(t.tab.ensure(), true);
    assert.equal(t.tab.node(), node, "the same node goes back");
    assert.equal(node.isConnected, true);
  } finally { t.restore(); }
});

test("click, Enter and Space toggle; other keys do nothing", () => {
  const t = setup();
  try {
    sidebar(t.stub);
    t.tab.ensure();
    const node = t.tab.node();
    t.stub.dispatch(node, "click", { button: 0 });
    t.stub.dispatch(node, "keydown", { key: "Enter" });
    t.stub.dispatch(node, "keydown", { key: " " });
    t.stub.dispatch(node, "keydown", { key: "a" });
    assert.deepEqual(t.calls, ["toggle", "toggle", "toggle"]);
  } finally { t.restore(); }
});

test("hovering 80 ms prewarms; leaving earlier cancels", () => {
  const t = setup();
  try {
    sidebar(t.stub);
    t.tab.ensure();
    const node = t.tab.node();
    t.stub.dispatch(node, "pointerenter", {});
    assert.equal(t.stub.timers.size, 1);
    assert.equal([...t.stub.timers][0].ms, HOVER_PREWARM_MS);
    t.stub.dispatch(node, "pointerleave", {});
    assert.equal(t.stub.timers.size, 0);
    t.stub.flushTimers();
    assert.deepEqual(t.calls, []);
    t.stub.dispatch(node, "pointerenter", {});
    t.stub.flushTimers();
    assert.deepEqual(t.calls, ["intent"]);
  } finally { t.restore(); }
});

test("the setting off removes the entry; dispose leaves no node and no listener", () => {
  const t = setup();
  try {
    const s = sidebar(t.stub);
    const before = t.stub.listenerCount();
    t.tab.ensure();
    assert.equal(t.stub.listenerCount() - before, 3, "closed and idle: click, keydown, pointerenter (spec 2)");
    t.stub.dispatch(t.tab.node(), "pointerenter", {});
    assert.equal(t.stub.listenerCount() - before, 4, "pointerleave only while the hover timer runs");
    t.stub.dispatch(t.tab.node(), "pointerleave", {});
    assert.equal(t.stub.listenerCount() - before, 3);
    t.stub.dispatch(t.tab.node(), "pointerenter", {});
    t.stub.flushTimers();
    assert.equal(t.stub.listenerCount() - before, 3, "and it goes when the timer fires");
    t.setEnabled(false);
    assert.equal(t.tab.ensure(), false);
    assert.equal(s.content.querySelector(`.${NAV_CLASS}`), null);
    t.setEnabled(true);
    t.tab.ensure();
    t.stub.dispatch(t.tab.node(), "pointerenter", {});
    t.tab.dispose();
    assert.equal(s.content.querySelector(`.${NAV_CLASS}`), null);
    assert.equal(t.stub.listenerCount(), before);
    assert.equal(t.stub.timers.size, 0);
  } finally { t.restore(); }
});

test("the entry's rules live in core CSS with a focus ring", () => {
  const css = readFileSync(new URL("../src/css/nav-diagrams.css", import.meta.url), "utf8");
  assert.match(css, /\.pxd-nav-diagrams:focus-visible\s*\{[^}]*outline/);
  assert.ok(!css.includes("pxd-atlas"));
});
