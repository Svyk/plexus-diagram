// E3-B2 item 2: highlighter styleMarker cache must only cache real stylesheet scans keyed by sheet count,
// re-run sliced background detection on sheet-count changes (never a sync full scan on an event), and clear on unload.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { resetSharedBgBudget } from "../src/bg-budget.js";
import { installPlexusDiagram } from "../src/feature.js";
import { createLifecycle } from "../src/lifecycle.js";
import { createSettingsPanel, noteSpeedFlags, refreshIntegrations } from "../src/settings.js";
import { installOwnClock, tick } from "./fixtures/own-clock.js";

afterEach(() => { noteSpeedFlags(null); resetSharedBgBudget(); });

// The test owns performance.now (frozen unless moved), so a slice never looks long on a busy machine and the shared
// background budget never owes a duty-cycle gap that would move the next detect slice onto a timer.
function makeEnv({ matchAt = -1, count = 8, globalHl = null } = {}) {
  const own = installOwnClock();
  resetSharedBgBudget();
  const saved = {};
  const globals = ["document", "window", "location", "MutationObserver", "IntersectionObserver", "requestIdleCallback", "cancelIdleCallback"];
  for (const key of globals) saved[key] = Object.getOwnPropertyDescriptor(globalThis, key);
  const define = (key, value) => Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });

  const makeEl = (tag = "div") => {
    const cls = new Set();
    const attrs = new Map();
    return {
      tag,
      nodeType: 1,
      children: [],
      parentElement: null,
      style: { display: "" },
      dataset: {},
      id: "",
      textContent: "",
      classList: {
        add: (...n) => n.forEach((x) => cls.add(x)),
        remove: (...n) => n.forEach((x) => cls.delete(x)),
        contains: (x) => cls.has(x),
        toggle: (x, f) => { const on = f ?? !cls.has(x); if (on) cls.add(x); else cls.delete(x); return on; },
      },
      get className() { return [...cls].join(" "); },
      set className(v) { cls.clear(); String(v).split(/\s+/).filter(Boolean).forEach((x) => cls.add(x)); },
      get isConnected() { let cur = this; while (cur.parentElement) cur = cur.parentElement; return cur === doc.root; },
      addEventListener() {},
      removeEventListener() {},
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === "class") this.className = v; },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : k === "class" ? this.className : null; },
      append(c) { c.remove(); c.parentElement = this; this.children.push(c); },
      appendChild(c) { this.append(c); return c; },
      remove() { const p = this.parentElement; if (!p) return; p.children.splice(p.children.indexOf(this), 1); this.parentElement = null; },
      closest() { return null; },
      matches(s) { return s.startsWith(".") && !s.includes(" ") ? cls.has(s.slice(1)) : false; },
      contains(n) { for (let c = n; c; c = c.parentElement) if (c === this) return true; return false; },
      querySelectorAll(s) {
        const out = [];
        for (const c of this.children) {
          if (c.nodeType !== 1) continue;
          if (c.matches?.(s)) out.push(c);
          out.push(...c.querySelectorAll(s));
        }
        return out;
      },
      querySelector(s) { return this.querySelectorAll(s)[0] ?? null; },
    };
  };

  let cssRuleReads = 0;
  const makeSheet = (cssText) => ({
    ownerNode: { tagName: "LINK" },
    get cssRules() {
      cssRuleReads += 1;
      return [{ cssText }];
    },
  });
  const sheets = Array.from({ length: count }, (_, i) =>
    makeSheet(i === matchAt ? 'span[data-tag^=".bg-"]{display:none}' : `.rule-${i}{color:black}`),
  );
  const styleNodes = [];

  const doc = {
    root: null,
    head: null,
    body: null,
    app: null,
    styleSheets: sheets,
    defaultView: null,
    addEventListener() {},
    removeEventListener() {},
    createElement: (t) => makeEl(t),
    createElementNS: (_ns, t) => makeEl(t),
    createTextNode: (t) => ({ nodeType: 3, textContent: String(t ?? ""), remove() {} }),
    getElementById: () => null,
    querySelector: (s) => (s === '[id*="roam-extension-color-highlighter"]' ? null : doc.root.querySelector(s)),
    querySelectorAll: (s) => (s === "style" ? styleNodes : doc.root.querySelectorAll(s)),
  };
  doc.root = makeEl("html");
  doc.head = makeEl("head");
  doc.body = makeEl("body");
  doc.app = makeEl("div");
  doc.app.classList.add("roam-app");
  doc.root.append(doc.head);
  doc.root.append(doc.body);
  doc.body.append(doc.app);

  const listeners = new Map();
  const win = {
    document: doc,
    ...(globalHl ? { RoamColorHighlighter: globalHl } : {}),
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
    dispatchEvent(ev) {
      const type = typeof ev === "string" ? ev : ev?.type;
      for (const fn of [...(listeners.get(type) || [])]) fn(typeof ev === "string" ? { type } : ev);
      return true;
    },
  };
  doc.defaultView = win;

  const idleQ = [];
  let idleId = 0;
  define("document", doc);
  define("window", win);
  define("location", { hash: "#/app/Svy" });
  define("MutationObserver", class { observe() {} disconnect() {} });
  define("IntersectionObserver", undefined);
  define("requestIdleCallback", (fn) => { idleId += 1; idleQ.push({ id: idleId, fn }); return idleId; });
  define("cancelIdleCallback", (id) => { const i = idleQ.findIndex((e) => e.id === id); if (i >= 0) idleQ.splice(i, 1); });

  const host = {
    api: { data: { pull: () => null } },
    stats: { writes: 0, watches: 0, renders: 0, reads: 0 },
    pageUid: () => null,
    blockString: () => null,
    q: () => [],
    generateUid: () => "newBoard01",
    createBlock: async (a) => a.uid,
    openBlock: async () => {},
    setOpen: async () => {},
    viewports: { get: () => null },
    pullBoard: () => null,
  };
  const registry = () => ({ addCommand: async () => {}, removeCommand: async () => {} });
  const extensionAPI = {
    settings: { get: (id) => (id === "fullscreen-on-zoom" || id === "auto-enhance" ? false : null) },
    ui: { commandPalette: registry(), slashCommand: registry(), blockContextMenu: registry() },
    platform: { isMobile: () => false },
  };
  const map = new Map();
  const storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)) };
  const lifecycle = createLifecycle();
  const panel = createSettingsPanel(extensionAPI);
  const rowText = (id) => panel.settings.find((r) => r.id === id)?.action?.component?.() || "";

  return {
    win,
    doc,
    sheets,
    styleNodes,
    makeSheet,
    panel,
    rowText,
    reads: () => cssRuleReads,
    runOneIdleSlice() {
      const next = idleQ.shift();
      if (!next) return false;
      next.fn({ timeRemaining: () => 0, didTimeout: false });
      return true;
    },
    drainIdle(max = 30) {
      let n = 0;
      while (n < max && idleQ.length > 0) {
        this.runOneIdleSlice();
        n += 1;
      }
      return n;
    },
    idleCount: () => idleQ.length,
    install: () => installPlexusDiagram({
      extensionAPI,
      lifecycle,
      version: "x",
      mountView: () => ({ dispose() {} }),
      host,
      acquireSession: () => ({ release() {} }),
      storage,
      cardSweep: { firstQuietMs: 60000 },
    }),
    // Runs idle slices until the detect job has gone quiet: the queue is empty and stays empty for a few turns, so
    // a slice that was moved onto a timer is waited for by turns, never by a fixed number of flushes.
    async settle(turns = 2000) {
      let quiet = 0;
      for (let i = 0; quiet < 3; i += 1) {
        if (i >= turns) throw new Error("detect did not settle");
        if (this.idleCount() > 0) { this.drainIdle(); quiet = 0; } else quiet += 1;
        own.advance(500);
        await tick(1);
      }
    },
    async dispose() {
      own.restore();
      await lifecycle.dispose().catch(() => {});
      for (const key of globals) {
        if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
        else delete globalThis[key];
      }
    },
  };
}

test("E3B2-2: quick-path highlighter detection at startup is NOT pinned after highlighter is removed", async () => {
  const env = makeEnv({ matchAt: -1, globalHl: { version: "1.2" } });
  try {
    await env.install();
    await env.settle();
    assert.equal(env.reads(), 0, "quick path scanned 0 sheets");
    assert.equal(env.rowText("status-highlighter"), "Colour highlighter: detected 1.2");

    // Remove the highlighter global -> must NOT stay pinned as detected, and event must do 0 sync sheet scans
    delete env.win.RoamColorHighlighter;
    env.win.dispatchEvent("roam-task-status-tags:ready");
    assert.equal(env.reads(), 0, "event handler never runs a synchronous full stylesheet scan");
    assert.equal(env.rowText("status-highlighter"), "Colour highlighter: not installed");

    // Sliced background check runs to verify stylesheets (1 sheet per slice) and keeps not installed
    env.drainIdle();
    assert.equal(env.rowText("status-highlighter"), "Colour highlighter: not installed");
  } finally {
    await env.dispose();
  }
});

test("E3B2-2: stylesheet-only highlighter removal drops cache and re-runs sliced background check", async () => {
  const env = makeEnv({ matchAt: 5, count: 8 });
  try {
    await env.install();
    await env.settle();
    assert.equal(env.reads(), 6);
    assert.equal(env.rowText("status-highlighter"), "Colour highlighter: detected");

    // Remove the highlighter stylesheet (count 8 -> 7)
    env.sheets.splice(5, 1);
    const readsBefore = env.reads();
    env.win.dispatchEvent("roam-compass:ready");
    assert.equal(env.reads(), readsBefore, "zero synchronous stylesheet reads on integration event");

    // Sliced check walks the remaining 7 sheets (at most 1 sheet per slice)
    let maxStepReads = 0;
    let prev = env.reads();
    while (env.idleCount() > 0) {
      env.runOneIdleSlice();
      const cur = env.reads();
      maxStepReads = Math.max(maxStepReads, cur - prev);
      prev = cur;
    }
    assert.ok(maxStepReads <= 1, `background rescan reads at most 1 sheet per slice, got ${maxStepReads}`);
    assert.equal(env.reads(), readsBefore + 7, "scanned all 7 remaining sheets");
    assert.equal(env.rowText("status-highlighter"), "Colour highlighter: not installed");
  } finally {
    await env.dispose();
  }
});

test("E3B2-2: late-added stylesheet-only highlighter invalidates cached false and is detected via sliced check", async () => {
  const env = makeEnv({ matchAt: -1, count: 8 });
  try {
    await env.install();
    await env.settle();
    assert.equal(env.reads(), 8);
    assert.equal(env.rowText("status-highlighter"), "Colour highlighter: not installed");

    // Add a stylesheet-only highlighter later (count 8 -> 9)
    env.sheets.push(env.makeSheet('span[data-tag^=".bg-"]{color:red}'));
    const readsBefore = env.reads();
    env.win.dispatchEvent("roam-task-status-tags:ready");
    assert.equal(env.reads(), readsBefore, "zero synchronous stylesheet reads on event");

    // Sliced background check finds the new sheet and updates the row
    let maxStepReads = 0;
    let prev = env.reads();
    while (env.idleCount() > 0) {
      env.runOneIdleSlice();
      const cur = env.reads();
      maxStepReads = Math.max(maxStepReads, cur - prev);
      prev = cur;
    }
    assert.ok(maxStepReads <= 1, `rescan stays sliced (<=1 sheet/step), got ${maxStepReads}`);
    assert.equal(env.rowText("status-highlighter"), "Colour highlighter: detected");
  } finally {
    await env.dispose();
  }
});

test("E3B2-2: unload clears the styleMarker cache entry for the window", async () => {
  const env = makeEnv({ matchAt: 5, count: 8 });
  try {
    await env.install();
    await env.settle();
    assert.equal(env.rowText("status-highlighter"), "Colour highlighter: detected");

    // Unload Plexus: must clear knownStyleMarker for env.win
    await env.dispose();

    // Replace sheet 5 in place (same count 8, no highlighter) and call refreshIntegrations(env.win)
    env.sheets[5] = env.makeSheet(".plain{color:gray}");
    refreshIntegrations(env.win);
    assert.equal(env.rowText("status-highlighter"), "Colour highlighter: not installed", "no stale cached true after unload");
  } finally {
    await env.dispose();
  }
});
