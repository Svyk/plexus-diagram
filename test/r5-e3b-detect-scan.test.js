// E3-B item 2: integration ready/unload events must reuse the background highlighterJob result (or wait for it),
// never triggering a synchronous full stylesheet scan.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { resetSharedBgBudget } from "../src/bg-budget.js";
import { installPlexusDiagram } from "../src/feature.js";
import { createLifecycle } from "../src/lifecycle.js";
import { createSettingsPanel, noteSpeedFlags, refreshIntegrations } from "../src/settings.js";

afterEach(() => { noteSpeedFlags(null); resetSharedBgBudget(); });

// The background jobs run on the shared budget, whose duty-cycle gap follows the real clock: after a slice that looks
// slow (every slice does on a loaded machine) it waits on a real timer before asking for the next idle callback, and a
// test that steps the idle queue by hand finds it empty. A frozen clock never opens that gap, so the steps below are
// the same on any machine.
function makeEnv({ matchAt = 5 } = {}) {
  const realNow = globalThis.performance.now;
  globalThis.performance.now = () => 1_000_000;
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
  const sheets = Array.from({ length: 8 }, (_, i) => ({
    ownerNode: { tagName: "LINK" },
    get cssRules() {
      cssRuleReads += 1;
      return [{ cssText: i === matchAt ? 'span[data-tag^=".bg-"]{display:none}' : `.rule-${i}{color:black}` }];
    },
  }));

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
    querySelectorAll: (s) => (s === "style" ? [] : doc.root.querySelectorAll(s)),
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
    panel,
    rowText,
    reads: () => cssRuleReads,
    runOneIdleSlice() {
      const next = idleQ.shift();
      if (!next) return false;
      next.fn({ timeRemaining: () => 0, didTimeout: false });
      return true;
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
    async dispose() {
      globalThis.performance.now = realNow;
      await lifecycle.dispose().catch(() => {});
      for (const key of globals) {
        if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
        else delete globalThis[key];
      }
    },
  };
}

test("E3-B: integration announce during and after background detect causes zero extra stylesheet scans (found)", async () => {
  const env = makeEnv({ matchAt: 5 });
  try {
    await env.install();
    // Other install-time idle jobs (the speed ledger arm) take the first slices; run slices until the detect job
    // has read a sheet (still mid-scan, before sheet 5).
    for (let i = 0; i < 12 && env.reads() === 0; i += 1) env.runOneIdleSlice();
    const beforeDuring = env.reads();
    assert.ok(beforeDuring > 0 && beforeDuring < 5, `background detect is still mid-scan (${beforeDuring} sheets read)`);

    // Task Status Tags announces while detectJob is still running -> ZERO extra sheet reads!
    env.win.RoamTaskStatusTags = { apiVersion: 1 };
    env.win.dispatchEvent("roam-task-status-tags:ready");
    assert.equal(env.reads(), beforeDuring, "announce DURING background detect must read zero sheets");
    assert.equal(env.rowText("status-task-status-tags"), "Task Status Tags: detected apiVersion 1");

    // Finish the sliced background detect job.
    for (let i = 0; i < 20 && env.idleCount() > 0; i += 1) env.runOneIdleSlice();
    const afterDone = env.reads();
    assert.equal(afterDone, 6, "background detect stopped at sheet 5 (6 reads total)");
    assert.equal(env.rowText("status-highlighter"), "Colour highlighter: detected");

    // Compass announces and Task Status Tags unloads AFTER background detect -> ZERO extra sheet reads!
    env.win.RoamCompass = { apiVersion: 1 };
    env.win.dispatchEvent("roam-compass:ready");
    delete env.win.RoamTaskStatusTags;
    env.win.dispatchEvent("roam-task-status-tags:unload");
    assert.equal(env.reads(), afterDone, "announce AFTER background detect must read zero extra sheets");
    assert.equal(env.rowText("status-highlighter"), "Colour highlighter: detected", "cached highlighter result preserved");
    assert.equal(env.rowText("status-compass"), "Compass: detected apiVersion 1 · on");
    assert.equal(env.rowText("status-task-status-tags"), "Task Status Tags: not installed");
  } finally {
    await env.dispose();
  }
});

test("E3-B: integration announce after background detect causes zero extra stylesheet scans (not installed)", async () => {
  const env = makeEnv({ matchAt: -1 });
  try {
    await env.install();
    for (let i = 0; i < 20 && env.idleCount() > 0; i += 1) env.runOneIdleSlice();
    const afterDone = env.reads();
    assert.equal(afterDone, 8, "background detect walked all 8 sheets once");
    assert.equal(env.rowText("status-highlighter"), "Colour highlighter: not installed");

    env.win.RoamTaskStatusTags = { apiVersion: 1 };
    env.win.dispatchEvent("roam-task-status-tags:ready");
    assert.equal(env.reads(), afterDone, "zero extra sheet reads when highlighter is absent");
    assert.equal(env.rowText("status-highlighter"), "Colour highlighter: not installed");

    // A bare refreshIntegrations(win) (e.g. from toggling a settings switch) also reuses the cached marker.
    refreshIntegrations(env.win);
    assert.equal(env.reads(), afterDone, "bare refreshIntegrations reuses cached styleMarker");
  } finally {
    await env.dispose();
  }
});
