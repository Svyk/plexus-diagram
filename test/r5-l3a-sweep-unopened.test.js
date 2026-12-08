// L3-A Unit 1: card sweep indexes enhanced (plexus.v === 2) boards present only in the graph (not in localStorage cache, never mounted).
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { resetSharedBgBudget } from "../src/bg-budget.js";
import { installPlexusDiagram } from "../src/feature.js";
import { createHost } from "../src/host/roam.js";
import { createLifecycle } from "../src/lifecycle.js";
import { createCardSweep } from "../src/model/card-sweep.js";
import { noteSpeedFlags } from "../src/settings.js";

afterEach(() => { noteSpeedFlags(null); resetSharedBgBudget(); });

class MiniEl {
  constructor(doc, tag = "div") {
    this.doc = doc;
    this.tag = tag;
    this.children = [];
    this.parentElement = null;
    this.nodeType = 1;
    this.style = { display: "" };
    this.dataset = {};
    this.id = "";
    this.textContent = "";
    this.cls = new Set();
    this.closestMap = {};
    this.attrs = new Map();
    this.handlers = {};
    const cls = this.cls;
    this.classList = {
      add: (...names) => names.forEach((n) => cls.add(n)),
      remove: (...names) => names.forEach((n) => cls.delete(n)),
      contains: (n) => cls.has(n),
      toggle: (n, force) => {
        const on = force ?? !cls.has(n);
        if (on) cls.add(n); else cls.delete(n);
        return on;
      },
    };
  }
  set className(v) { this.cls.clear(); String(v).split(/\s+/).filter(Boolean).forEach((n) => this.cls.add(n)); }
  get className() { return [...this.cls].join(" "); }
  get isConnected() {
    let cur = this;
    while (cur.parentElement) cur = cur.parentElement;
    return cur === this.doc.root;
  }
  addEventListener(type, fn) { this.handlers[type] = [...(this.handlers[type] || []), fn]; }
  removeEventListener(type, fn) { this.handlers[type] = (this.handlers[type] || []).filter((f) => f !== fn); }
  dispatchEvent(ev) {
    for (const fn of [...(this.handlers[ev?.type] || [])]) fn(ev);
    return true;
  }
  setAttribute(k, v) { this.attrs.set(k, String(v)); if (k === "class") this.className = String(v); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : (k === "class" ? this.className : null); }
  append(child) { child.remove(); child.parentElement = this; this.children.push(child); }
  appendChild(child) { this.append(child); return child; }
  after(node) {
    node.remove();
    const p = this.parentElement;
    p.children.splice(p.children.indexOf(this) + 1, 0, node);
    node.parentElement = p;
  }
  remove() {
    const p = this.parentElement;
    if (!p) return;
    p.children.splice(p.children.indexOf(this), 1);
    this.parentElement = null;
  }
  closest(sel) { return this.closestMap[sel] ?? null; }
  matches(sel) {
    if (sel.startsWith(".") && !sel.includes(" ")) return this.cls.has(sel.slice(1));
    if (sel === '[id^="block-input-"]') return this.id.startsWith("block-input-");
    return false;
  }
  contains(node) {
    for (let cur = node; cur; cur = cur.parentElement) if (cur === this) return true;
    return false;
  }
  querySelectorAll(sel) {
    const out = [];
    for (const c of this.children) {
      if (c.matches(sel)) out.push(c);
      out.push(...c.querySelectorAll(sel));
    }
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
}

function makeDoc() {
  const doc = {};
  doc.root = new MiniEl(doc, "html");
  doc.head = new MiniEl(doc, "head");
  doc.body = new MiniEl(doc, "body");
  doc.app = new MiniEl(doc, "div");
  doc.app.cls.add("roam-app");
  doc.root.append(doc.head);
  doc.root.append(doc.body);
  doc.body.append(doc.app);
  doc.documentElement = doc.root;
  doc.addEventListener = () => {};
  doc.removeEventListener = () => {};
  doc.createElement = (tag) => new MiniEl(doc, tag);
  doc.createElementNS = (_ns, tag) => new MiniEl(doc, tag);
  doc.getElementById = (id) => {
    const walk = (n) => {
      if (n.id === id) return n;
      for (const c of n.children) { const hit = walk(c); if (hit) return hit; }
      return null;
    };
    return walk(doc.root);
  };
  doc.querySelectorAll = (sel) => doc.root.querySelectorAll(sel);
  doc.querySelector = (sel) => doc.root.querySelector(sel);
  return doc;
}

test("L3A-1: host.listEnhancedBoardUids reads plexus.v === 2 boards in one pull and skips native/non-diagram refs", () => {
  const pulls = [];
  const api = {
    data: {
      pull: (pattern, entity) => {
        pulls.push({ pattern, entity });
        if (Array.isArray(entity) && entity[0] === ":node/title" && entity[1] === "diagram") {
          return {
            ":block/_refs": [
              { ":block/uid": "bdEnh0001", ":block/string": "{{[[diagram]]: Paper one}}", ":block/props": { ":plexus": { ":v": 2 } } },
              { ":block/uid": "bdEnh0002", ":block/string": "{{[[diagram]]: Paper two}}", ":block/props": { plexus: { v: 2 } } },
              { ":block/uid": "bdNat0003", ":block/string": "{{[[diagram]]: Native}}", ":block/props": {} },
              { ":block/uid": "ntRef0004", ":block/string": "See [[diagram]] later", ":block/props": { ":plexus": { ":v": 2 } } },
              { ":block/uid": "bdEnh0001", ":block/string": "{{[[diagram]]: Paper one}}", ":block/props": { ":plexus": { ":v": 2 } } },
            ],
          };
        }
        return null;
      },
      q: () => [],
    },
  };
  const host = createHost({ api });
  assert.equal(typeof host.listEnhancedBoardUids, "function", "host exposes listEnhancedBoardUids");
  const uids = host.listEnhancedBoardUids();
  assert.deepEqual(uids, ["bdEnh0001", "bdEnh0002"]);
  assert.equal(pulls.length, 1, "one pull only");
});

test("L3A-1: createCardSweep calls discoverBoards once per sweep (not per slice) and indexes discovered boards", () => {
  const uids = new Set();
  let discovers = 0;
  let idleFn = null;
  const budget = {
    held: () => false,
    onFirstInput: () => () => {},
    run: (part) => {
      idleFn = part;
      return () => { idleFn = null; };
    },
  };
  const indexed = new Map();
  const sweep = createCardSweep({
    budget,
    boardUids: () => uids,
    discoverBoards: () => {
      discovers += 1;
      uids.add("unopenBd1");
      uids.add("unopenBd2");
    },
    readStamps: (ids) => new Map(ids.map((id) => [id, 100])),
    cardListJob: (uid) => {
      let step = 0;
      return {
        step: () => { step += 1; return { done: step >= 2, read: 50 }; },
        result: () => ({ uid, title: `Board ${uid}`, cards: [{ uid: `c_${uid}`, target: `tgt_${uid}`, string: `((tgt_${uid}))` }] }),
      };
    },
    onBoardCards: (uid, res) => indexed.set(uid, res),
    maxSliceBlocks: 60,
  });

  sweep.start();
  assert.equal(discovers, 0, "discoverBoards waits for the idle slice");
  // Drive slices to completion
  for (let i = 0; i < 20 && idleFn; i += 1) {
    const done = idleFn({ timeRemaining: () => 10, didTimeout: false });
    if (done === true) idleFn = null;
  }
  assert.equal(discovers, 1, "discoverBoards ran once for the whole multi-slice sweep");
  assert.deepEqual([...indexed.keys()].sort(), ["unopenBd1", "unopenBd2"]);
  sweep.dispose();
});

test("L3A-1: installPlexusDiagram sweeps never-opened graph boards (empty cache) and indexes their cards", async () => {
  const doc = makeDoc();
  const globals = ["document", "window", "location", "requestIdleCallback", "cancelIdleCallback"];
  const saved = {};
  for (const key of globals) saved[key] = Object.getOwnPropertyDescriptor(globalThis, key);
  const define = (key, value) => Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });

  const idleQ = [];
  let idleId = 0;
  const win = {
    location: { hash: "#/app/Readwisenotes", href: "https://roamresearch.com/#/app/Readwisenotes" },
    addEventListener: () => {},
    removeEventListener: () => {},
    innerWidth: 1280,
    innerHeight: 800,
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
  };
  define("document", doc);
  define("window", win);
  define("location", win.location);
  define("requestIdleCallback", (fn) => { idleId += 1; idleQ.push({ id: idleId, fn }); return idleId; });
  define("cancelIdleCallback", (id) => { const i = idleQ.findIndex((e) => e.id === id); if (i >= 0) idleQ.splice(i, 1); });

  const blocks = new Map([
    ["paperPg01", { ":block/uid": "paperPg01", ":node/title": "R7 Paper", ":block/children": [{ ":block/uid": "paperPdf1", ":block/string": "{{[[pdf]]: https://arxiv.org/pdf/1810.04805}}", ":block/order": 0 }] }],
    ["paperPdf1", { ":block/uid": "paperPdf1", ":block/string": "{{[[pdf]]: https://arxiv.org/pdf/1810.04805}}" }],
    ["plainBlk1", { ":block/uid": "plainBlk1", ":block/string": "Plain target block" }],
    ["bdPaper01", { ":block/uid": "bdPaper01", ":block/string": "{{[[diagram]]: R7 Paper board one}}", ":edit/time": 1001, ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [{ ":block/uid": "cPaper001", ":block/order": 0 }] }],
    ["cPaper001", { ":block/uid": "cPaper001", ":block/string": "[[R7 Paper]]", ":block/order": 0, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 260, ":h": 140 } } }],
    ["bdPaper02", { ":block/uid": "bdPaper02", ":block/string": "{{[[diagram]]: R7 Paper board two}}", ":edit/time": 1002, ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [{ ":block/uid": "cPaper002", ":block/order": 0 }] }],
    ["cPaper002", { ":block/uid": "cPaper002", ":block/string": "[Alias]([[R7 Paper]])", ":block/order": 0, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 260, ":h": 140 } } }],
    ["bdProbe03", { ":block/uid": "bdProbe03", ":block/string": "{{[[diagram]]: R7 Sweep probe}}", ":edit/time": 1003, ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [{ ":block/uid": "cProbe003", ":block/order": 0 }] }],
    ["cProbe003", { ":block/uid": "cProbe003", ":block/string": "((plainBlk1))", ":block/order": 0, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 260, ":h": 140 } } }],
  ]);
  let diagramPulls = 0;
  const api = {
    data: {
      pull: (pattern, entity) => {
        if (Array.isArray(entity) && entity[0] === ":node/title" && entity[1] === "diagram") {
          diagramPulls += 1;
          return { ":block/_refs": [blocks.get("bdPaper01"), blocks.get("bdPaper02"), blocks.get("bdProbe03")] };
        }
        if (Array.isArray(entity) && entity[0] === ":node/title" && entity[1] === "R7 Paper") {
          return blocks.get("paperPg01");
        }
        if (Array.isArray(entity) && entity[0] === ":block/uid") {
          return blocks.get(entity[1]) ?? null;
        }
        return null;
      },
      pull_many: (_pattern, entities) => entities.map((e) => {
        if (Array.isArray(e) && e[0] === ":node/title" && e[1] === "R7 Paper") return blocks.get("paperPg01");
        if (Array.isArray(e) && e[0] === ":block/uid") return blocks.get(e[1]) ?? null;
        return null;
      }),
      q: () => [],
    },
  };
  const host = createHost({ api });
  const registry = () => ({ addCommand: async () => {}, removeCommand: async () => {} });
  const extensionAPI = {
    settings: { get: (id) => (id === "fullscreen-on-zoom" || id === "auto-enhance" || id === "atlas-tab" || id === "atlas-topbar" ? false : null) },
    ui: { commandPalette: registry(), slashCommand: registry(), blockContextMenu: registry() },
    platform: { isMobile: () => false },
  };
  // Completely empty enhanced-uid cache: none of the three boards were ever opened or cached.
  const storeMap = new Map([["plexus-diagram:collapsed:Readwisenotes:neutral01", "1"]]);
  const storage = { getItem: (k) => storeMap.get(k) ?? null, setItem: (k, v) => storeMap.set(k, String(v)) };
  const lifecycle = createLifecycle();
  const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
  const drainIdle = async (rounds = 25) => {
    for (let i = 0; i < rounds; i += 1) {
      const next = idleQ.shift();
      if (next) next.fn({ timeRemaining: () => 15, didTimeout: false });
      else await tick(10);
    }
  };

  // Mount one unrelated neutral board only so we can inspect cardCache through mountView's boardsOf().
  const neutralEl = doc.createElement("div");
  neutralEl.classList.add("rm-diagram");
  neutralEl.closestMap['[id^="block-input-"]'] = { id: "block-input-w-body-outline-neutral01" };
  doc.app.append(neutralEl);
  blocks.set("neutral01", { ":block/uid": "neutral01", ":block/string": "{{[[diagram]]: Neutral}}", ":edit/time": 1000, ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [] });

  const views = [];
  const mountView = (args) => {
    views.push(args);
    const root = doc.createElement("div");
    root.className = "pxd-root";
    args.mountEl.append(root);
    return { root, viewport: () => ({ x: 0, y: 0, zoom: 1 }), snapshotSource: () => null, dispose() { root.remove(); } };
  };

  try {
    await installPlexusDiagram({
      extensionAPI,
      lifecycle,
      version: "x",
      mountView,
      host,
      acquireSession: (uid) => ({ uid, board: { uid, enhanced: true, items: new Map(), order: [], edges: new Map() }, on: () => () => {}, release() {} }),
      storage,
      cardSweep: { firstQuietMs: 50, inputQuietMs: 25, deferMs: 20 },
    });

    // Must not run the graph board query synchronously on cold install before quiet window.
    assert.equal(diagramPulls, 0, "board discovery must wait for the sweep quiet window");

    await tick(70);
    await drainIdle(30);

    assert.equal(diagramPulls, 1, "board discovery ran once for the sweep, not per slice");
    assert.equal(views.length, 1, "only the neutral board was mounted");
    assert.deepEqual([...views[0].boardsOf("paperPdf1")].sort(), ["bdPaper01", "bdPaper02"], "both unopened Paper boards ([[Paper]] and [Alias]([[Paper]])) indexed");
    assert.deepEqual([...views[0].boardsOf("plainBlk1")].sort(), ["bdProbe03"], "unopened plain ((uid)) board indexed");
  } finally {
    await lifecycle.dispose().catch(() => {});
    for (const key of globals) {
      if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
      else delete globalThis[key];
    }
  }
});
