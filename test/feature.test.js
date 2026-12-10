import { hasBodyState } from "../src/body-state.js";
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { createLifecycle } from "../src/lifecycle.js";
import { installPlexusDiagram, PACKAGE_VERSION } from "../src/feature.js";
import { isTextEntryTarget } from "../src/view/cards.js";
import { mergePropsForWrite } from "../src/model/schema.js";
import { PREPAINT_STYLE_ID } from "../src/discovery.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createSettingsPanel } from "../src/settings.js";
import { checkBigCeilings } from "../tools/live/big-board-budgets.mjs";

// ---- minimal DOM ------------------------------------------------------------------------------

class El {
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
    const cls = this.cls;
    this.classList = {
      add: (...names) => names.forEach((n) => cls.add(n)),
      remove: (...names) => names.forEach((n) => cls.delete(n)),
      contains: (n) => cls.has(n),
      toggle: (n, force) => { const on = force ?? !cls.has(n); if (on) cls.add(n); else cls.delete(n); return on; },
    };
  }
  get tagName() { return this.tag.toUpperCase(); }
  get previousElementSibling() {
    const siblings = this.parentElement?.children;
    return siblings ? siblings[siblings.indexOf(this) - 1] ?? null : null;
  }
  addEventListener(type, fn) { (this.handlers ??= {})[type] = [...(this.handlers[type] || []), fn]; }
  removeEventListener(type, fn) { if (this.handlers?.[type]) this.handlers[type] = this.handlers[type].filter((f) => f !== fn); }
  fire(type) { for (const fn of this.handlers?.[type] || []) fn({ preventDefault() {}, stopPropagation() {} }); }
  setAttribute(name, value) { this.attrs.set(name, String(value)); this.attrWrites = (this.attrWrites || 0) + 1; }
  removeAttribute(name) { this.attrs.delete(name); this.attrWrites = (this.attrWrites || 0) + 1; }
  hasAttribute(name) { return this.attrs.has(name); }
  set className(value) { this.cls.clear(); String(value).split(/\s+/).filter(Boolean).forEach((n) => this.cls.add(n)); }
  get className() { return [...this.cls].join(" "); }
  get isConnected() {
    let node = this;
    while (node.parentElement) node = node.parentElement;
    return node === this.doc.root;
  }
  append(child) { child.remove(); child.parentElement = this; this.children.push(child); }
  appendChild(child) { this.append(child); return child; }
  after(node) {
    node.remove();
    const parent = this.parentElement;
    parent.children.splice(parent.children.indexOf(this) + 1, 0, node);
    node.parentElement = parent;
  }
  remove() {
    const parent = this.parentElement;
    if (!parent) return;
    parent.children.splice(parent.children.indexOf(this), 1);
    this.parentElement = null;
  }
  closest(selector) { return this.closestMap[selector] ?? null; }
  matches(selector) {
    if (selector === '[id^="block-input-"]') return this.id.startsWith("block-input-");
    return selector.startsWith(".") && this.cls.has(selector.slice(1));
  }
  contains(node) {
    for (let cur = node; cur; cur = cur.parentElement) if (cur === this) return true;
    return false;
  }
  querySelectorAll(selector) {
    const out = [];
    for (const child of this.children) {
      if (child.matches(selector)) out.push(child);
      out.push(...child.querySelectorAll(selector));
    }
    return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
}

function makeDoc() {
  const doc = {};
  doc.root = new El(doc, "html");
  doc.head = new El(doc, "head");
  doc.body = new El(doc, "body");
  doc.app = new El(doc, "div");
  doc.app.cls.add("roam-app");
  doc.root.append(doc.head);
  doc.root.append(doc.body);
  doc.body.append(doc.app);
  doc.listeners = new Map();
  doc.addEventListener = (type, fn) => { if (!doc.listeners.has(type)) doc.listeners.set(type, new Set()); doc.listeners.get(type).add(fn); };
  doc.removeEventListener = (type, fn) => doc.listeners.get(type)?.delete(fn);
  doc.createElement = (tag) => new El(doc, tag);
  doc.getElementById = (id) => doc.root.querySelectorAll("*").find((n) => n.id === id) ?? null;
  doc.querySelector = (selector) => doc.root.querySelector(selector);
  doc.querySelectorAll = (selector) => doc.root.querySelectorAll(selector);
  const originalMatches = El.prototype.matches;
  El.prototype.matches = function matches(selector) {
    return selector === "*" ? true : originalMatches.call(this, selector);
  };
  return doc;
}

function addNative(doc, uid, { parent = doc.app } = {}) {
  const native = doc.createElement("div");
  native.cls.add("rm-diagram");
  native.closestMap['[id^="block-input-"]'] = { id: `block-input-w-body-outline-${uid}` };
  const panel = doc.createElement("div");
  panel.cls.add("rm-diagram-title-panel");
  parent.append(native);
  native.after(panel);
  return { native, panel };
}

// Roam's block DOM: .roam-block-container > .rm-block-main (block input + the diagram) + .rm-block-children.
function addBlock(doc, uid, { parent = doc.app, children = true, input = true } = {}) {
  const container = doc.createElement("div");
  container.cls.add("roam-block-container");
  const main = doc.createElement("div");
  main.cls.add("rm-block-main");
  container.append(main);
  if (input) {
    const inputEl = doc.createElement("div");
    inputEl.id = `block-input-w-body-outline-${uid}`;
    main.append(inputEl);
  }
  let kids = null;
  if (children) {
    kids = doc.createElement("div");
    kids.cls.add("rm-block-children");
    container.append(kids);
  }
  parent.append(container);
  parent.closestMap[".roam-block-container"] = parent.cls.has("roam-block-container") ? parent : parent.closestMap[".roam-block-container"] ?? null;
  return { container, main, kids };
}

function addBoardBlock(doc, uid, opts) {
  const block = addBlock(doc, uid, opts);
  const { native, panel } = addNative(doc, uid, { parent: block.main });
  native.closestMap[".roam-block-container"] = block.container;
  return { ...block, native, panel };
}

// A board block rendered inside another block's .rm-block-children (Roam's outline copy of a card).
function addOutlineBoard(doc, uid, parentBlock, opts) {
  const block = addBoardBlock(doc, uid, { ...opts, parent: parentBlock.kids });
  parentBlock.kids.closestMap[".roam-block-container"] = parentBlock.container;
  return block;
}

// ---- environment fixture ------------------------------------------------------------------------

function setup({ enhanced = [], legacy = null, settings = {}, hash = "" } = {}) {
  const saved = {};
  const globals = ["document", "window", "location", "MutationObserver", "setInterval", "clearInterval"];
  for (const key of globals) saved[key] = Object.getOwnPropertyDescriptor(globalThis, key);
  const define = (key, value) => Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });

  const doc = makeDoc();
  const listeners = new Map();
  const win = {
    addEventListener: (type, fn) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); },
    removeEventListener: (type, fn) => listeners.get(type)?.delete(fn),
  };
  const env = { doc, win, hash, observers: new Set(), intervals: new Map(), nextInterval: 1 };
  define("document", doc);
  define("window", win);
  define("location", { hash });
  define("MutationObserver", class {
    constructor(callback) { this.callback = callback; }
    observe(target) { this.target = target; env.observers.add(this); }
    disconnect() { env.observers.delete(this); }
  });
  define("setInterval", (callback) => { const id = env.nextInterval++; env.intervals.set(id, callback); return id; });
  define("clearInterval", (id) => env.intervals.delete(id));

  const props = new Map(enhanced.map((uid) => [uid, { ":plexus": { ":v": 2 }, ":rf-diagram": { ":x": 1 } }]));
  const strings = new Map();
  const writes = { createBlock: [], openBlock: [], openPage: [], setOpen: [], other: 0 };
  const legacyTree = legacy && {
    ":block/uid": "meta",
    ":block/children": [
      { ":block/string": "schema-version:: 1", ":block/children": [] },
      {
        ":block/string": "enhanced::",
        ":block/children": legacy.map(({ uid, migrated }) => ({
          ":block/string": uid,
          ":block/children": migrated
            ? [{ ":block/string": "node abc", ":block/children": [{ ":block/string": "migrated:: 2" }] }]
            : [{ ":block/string": "node abc", ":block/children": [{ ":block/string": "pos:: 1,2" }] }],
        })),
      },
    ],
  };
  const host = {
    api: {
      data: {
        pull(pattern, ref) {
          if (pattern.startsWith("[:block/open")) return env.openState?.[ref[1]] ?? null;
          if (pattern === "[:block/props]") return { ":block/props": props.get(ref[1]) ?? null };
          if (pattern.startsWith("[:block/props {(limit :block/children nil)")) return { ":block/props": props.get(ref[1]) ?? null, ":block/children": env.autoKids?.[ref[1]] ?? [] };
          if (pattern.includes(":block/parents")) return env.ancestors?.[ref[1]] ?? null;
          if (pattern.includes("...")) return legacyTree;
          return null;
        },
      },
      ui: { getFocusedBlock: () => env.focused ?? null },
    },
    stats: { writes: 0, watches: 0, renders: 0 },
    pullNative: (uid) => env.native?.[uid] ?? null,
    pageUid: (title) => (title === "plexus-diagram/metadata" && legacyTree ? "meta" : null),
    blockString: (uid) => strings.get(uid) ?? null,
    q: () => env.parents ?? [],
    generateUid: () => "newBoard01",
    createBlock: async (args) => { writes.createBlock.push(args); return args.uid; },
    openBlock: async (uid) => { writes.openBlock.push(uid); },
    openPage: async (uid) => { writes.openPage.push(uid); },
    setOpen: async (uid, open) => { writes.setOpen.push([uid, open]); },
  };

  const sessions = { acquired: 0, released: 0, enhance: 0, restore: 0, live: new Map(), made: [], options: [] };
  const acquireSession = (uid, options) => {
    sessions.acquired += 1;
    sessions.options.push(options);
    sessions.live.set(uid, (sessions.live.get(uid) || 0) + 1);
    const handlers = new Set();
    const goneHandlers = new Set();
    const session = {
      uid,
      board: env.ghost?.has(uid) ? null : { enhanced: props.has(uid) || options?.virtual === true, virtual: options?.virtual === true && !props.has(uid) },
      on: (name, fn) => {
        const set = name === "change" ? handlers : name === "gone" ? goneHandlers : null;
        set?.add(fn);
        return () => set?.delete(fn);
      },
      emitGone: () => goneHandlers.forEach((fn) => fn()),
      emitChange: (diff) => handlers.forEach((fn) => fn(diff)),
      handlerCount: () => handlers.size,
      enhance: async () => {
        sessions.enhance += 1;
        if (env.enhanceFails) return { enhanced: false, reason: "write-failed" };
        props.set(uid, { ":plexus": { ":v": 2 } });
        return { enhanced: true, kind: "native", counts: null };
      },
      restoreNative: async () => {
        sessions.restore += 1;
        const next = mergePropsForWrite(props.get(uid), null);
        if (Object.keys(next).length) props.set(uid, Object.fromEntries(Object.entries(next).map(([k, v]) => [k.startsWith(":") ? k : `:${k}`, v])));
        else props.delete(uid);
      },
      release: () => { sessions.released += 1; sessions.live.set(uid, sessions.live.get(uid) - 1); },
    };
    sessions.made.push(session);
    return session;
  };

  const views = [];
  const mountView = (args) => {
    if (env.failMount) {
      env.mountAttempts = (env.mountAttempts || 0) + 1;
      throw new Error("mount failed");
    }
    const view = { args, disposed: 0, fullscreen: [], focused: [], dispose() { this.disposed += 1; }, setFullscreen(v) { this.fullscreen.push(v); }, focusUid(uid) { this.focused.push(uid); } };
    if (env.standIn) view.sketchStandIn = true; // a mount whose live view is not ready yet; the test clears it
    views.push(view);
    return view;
  };

  const commands = { palette: new Map(), slash: new Map(), context: new Map(), removed: [] };
  const registry = (map, kind) => ({
    addCommand: async (config) => { map.set(config.label, config); },
    removeCommand: async ({ label }) => { map.delete(label); commands.removed.push([kind, label]); },
  });
  const values = { "auto-enhance": false, ...settings };
  const extensionAPI = {
    settings: { get: (id) => values[id] ?? null },
    ui: {
      commandPalette: registry(commands.palette, "palette"),
      slashCommand: registry(commands.slash, "slash"),
      blockContextMenu: registry(commands.context, "context"),
    },
    platform: { isMobile: () => false },
  };

  const storageMap = new Map();
  const storage = {
    getItem: (k) => storageMap.get(k) ?? null,
    setItem: (k, v) => { storageMap.set(k, String(v)); },
  };

  const lifecycle = createLifecycle();
  const tick = () => { for (const callback of [...env.intervals.values()]) callback(); };
  const restore = () => {
    for (const key of globals) {
      if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
      else delete globalThis[key];
    }
  };
  return {
    env, doc, host, extensionAPI, props, strings, writes, sessions, views, commands, storage, storageMap, lifecycle, tick, restore,
    install: () => installPlexusDiagram({ extensionAPI, lifecycle, version: "x", mountView, host, acquireSession, storage }),
    setHash(next) { globalThis.location = { hash: next }; for (const fn of [...(listeners.get("hashchange") || [])]) fn(); },
    listeners,
  };
}

async function withEnv(options, fn) {
  const ctx = setup(options);
  try {
    await fn(ctx);
  } finally {
    await ctx.lifecycle.dispose().catch(() => {});
    ctx.restore();
  }
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

async function runPaletteAction(t, name) {
  await t.commands.palette.get("Plexus Diagram: Commands…").callback({});
  const row = t.doc.querySelectorAll(".pxd-commands__row").find((node) => node.textContent === name);
  assert.ok(row, name);
  row.onclick();
  await settle();
}

// ---- tests ------------------------------------------------------------------------------------

test("session() acquires a board session and the caller releases it", async () => {
  await withEnv({ enhanced: ["boardAAA1"] }, async (t) => {
    await t.install();
    const before = t.sessions.acquired;
    const session = t.env.win.__plexusDiagram.session("boardAAA1");
    assert.equal(session.uid, "boardAAA1");
    assert.equal(t.sessions.acquired, before + 1);
    assert.equal(t.env.win.__plexusDiagram.session(""), null);
    session.release();
    assert.equal(t.sessions.released, 1);
  });
});

test("a diagram in the right sidebar stays a gap until it is on screen", async () => {
  const prev = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  try {
    await withEnv({ enhanced: ["boardAAA1"] }, async (t) => {
      const side = t.doc.createElement("div");
      side.id = "right-sidebar";
      t.doc.body.append(side);
      const { native } = addNative(t.doc, "boardAAA1", { parent: side });
      await t.install();
      t.tick();
      assert.equal(t.views.length, 0, "the sidebar copy does not build a canvas");
      assert.equal(t.sessions.acquired, 0);
      assert.ok(native.classList.contains("pxd-native-hidden"));
      const mountEl = native.parentElement.children[native.parentElement.children.indexOf(native) + 1];
      assert.ok(mountEl.cls.has("pxd-mount"));
      assert.equal(mountEl.style.minHeight, "160px");
    });
  } finally {
    if (prev) globalThis.IntersectionObserver = prev;
    else delete globalThis.IntersectionObserver;
  }
});

test("opening the right sidebar parks the boards on the page", async () => {
  await withEnv({ enhanced: ["boardAAA1"] }, async (t) => {
    const article = t.doc.createElement("div");
    article.cls.add("rm-article-wrapper");
    t.doc.app.append(article);
    addNative(t.doc, "boardAAA1", { parent: article });
    await t.install();
    t.tick();
    assert.equal(t.views.length, 1);
    const watch = [...t.env.observers].find((observer) => observer.target === article);
    assert.ok(watch, "the article is watched for the sidebar class");
    article.cls.add("rm-spacing--right-sidebar-open");
    watch.callback();
    assert.equal(t.views[0].disposed, 1);
    assert.equal(t.sessions.released, 1);
  });
});

test("pdfText sums indexed docs, pages, and the queue across mounted boards", async () => {
  await withEnv({ enhanced: ["boardAAA1"] }, async (t) => {
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    assert.deepEqual(t.env.win.__plexusDiagram.pdfText(), { docs: 0, pages: 0, queue: 0 });
    t.views[0].pdfTextStats = () => ({ docs: 2, pages: 9, queue: 1 });
    assert.deepEqual(t.env.win.__plexusDiagram.pdfText(), { docs: 2, pages: 9, queue: 1 });
  });
});

test("PACKAGE_VERSION comes from package.json", async () => {
  const { readFile } = await import("node:fs/promises");
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(PACKAGE_VERSION, pkg.version);
});

test("an enhanced diagram mounts exactly once and hides the native surfaces", async () => {
  await withEnv({ enhanced: ["boardAAA1"] }, async (t) => {
    const { native, panel } = addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    t.tick();
    assert.equal(t.views.length, 1);
    assert.equal(t.sessions.acquired, 1);
    assert.ok(native.classList.contains("pxd-native-hidden"));
    assert.equal(panel.style.display, "none");
    const mountEl = t.views[0].args.mountEl;
    assert.equal(mountEl.parentElement, native.parentElement);
    assert.equal(native.parentElement.children.indexOf(mountEl), native.parentElement.children.indexOf(native) + 1);
    assert.equal(t.views[0].args.nativeEl, native);
    assert.equal(t.views[0].args.version, PACKAGE_VERSION);
    assert.equal(t.views[0].args.settings["graph-links"], "all");
    assert.deepEqual(t.env.win.__plexusDiagram.mounts(), [{ uid: "boardAAA1", current: "boardAAA1", crumbs: ["boardAAA1"], fullscreen: false, connected: true, state: null }]);
    assert.equal(t.env.win.__plexusDiagram.version, PACKAGE_VERSION);
    assert.equal(t.env.win.__plexusDiagram.stats, t.host.stats);
    assert.match(t.doc.getElementById(PREPAINT_STYLE_ID).textContent, /boardAAA1/);
  });
});

test("a native diagram that is not enhanced is never touched", async () => {
  await withEnv({ enhanced: [] }, async (t) => {
    const { native, panel } = addNative(t.doc, "plainBBB1");
    const siblings = native.parentElement.children.length;
    await t.install();
    t.tick();
    t.tick();
    assert.equal(t.views.length, 0);
    assert.equal(t.sessions.acquired, 0);
    assert.equal(native.cls.size, 1);
    assert.equal(panel.style.display, "");
    assert.equal(native.parentElement.children.length, siblings);
    assert.equal(t.writes.createBlock.length, 0);
    assert.equal(t.sessions.enhance + t.sessions.restore, 0);
  });
});

test("restore unmounts, releases the session and removes only the plexus key", async () => {
  await withEnv({ enhanced: ["boardAAA1"] }, async (t) => {
    const { native, panel } = addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    const mountEl = t.views[0].args.mountEl;
    t.env.focused = { "block-uid": "boardAAA1" };
    t.strings.set("boardAAA1", "{{[[diagram]]:Board}}");
    await runPaletteAction(t, "Restore native diagram");
    assert.equal(t.sessions.restore, 1);
    assert.equal(t.views[0].disposed, 1);
    assert.equal(t.sessions.released, t.sessions.acquired);
    assert.equal(mountEl.isConnected, false);
    assert.ok(!native.classList.contains("pxd-native-hidden"));
    assert.equal(panel.style.display, "");
    assert.deepEqual(t.props.get("boardAAA1"), { ":rf-diagram": { x: 1 } });
    t.tick();
    assert.equal(t.views.length, 1, "a restored board is not remounted");
    assert.doesNotMatch(t.doc.getElementById(PREPAINT_STYLE_ID).textContent, /boardAAA1/);
  });
});

test("an unmounted native element (route change) unmounts the view", async () => {
  await withEnv({ enhanced: ["boardAAA1"] }, async (t) => {
    const { native } = addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    native.remove();
    t.tick();
    assert.equal(t.views[0].disposed, 1);
    assert.equal(t.sessions.released, 1);
    assert.deepEqual(t.env.win.__plexusDiagram.mounts(), []);
  });
});

test("dispose leaves zero mounts, observers, intervals, listeners, tags and globals", async () => {
  const t = setup({ enhanced: ["boardAAA1"] });
  try {
    const { native, panel } = addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    assert.ok(t.env.observers.size >= 1);
    assert.equal(t.env.intervals.size, 2);
    assert.ok([...t.listeners.values()].some((set) => set.size > 0));
    await t.lifecycle.dispose();
    assert.equal(t.env.observers.size, 0);
    assert.equal(t.env.intervals.size, 0);
    assert.ok([...t.listeners.values()].every((set) => set.size === 0));
    assert.equal(t.views[0].disposed, 1);
    assert.equal(t.sessions.released, t.sessions.acquired);
    assert.equal(t.doc.getElementById(PREPAINT_STYLE_ID), null);
    assert.equal(t.env.win.__plexusDiagram, undefined);
    assert.ok(!native.classList.contains("pxd-native-hidden"));
    assert.equal(panel.style.display, "");
    assert.equal(native.parentElement.children.filter((n) => n.cls.has("pxd-mount")).length, 0);
    assert.equal(t.commands.palette.size + t.commands.slash.size + t.commands.context.size, 0);
  } finally {
    t.restore();
  }
});

test("commands register in palette and slash, the context menu gets Enhance, and all are removed", async () => {
  const t = setup();
  try {
    await t.install();
    const labels = ["Plexus Diagram: Enhance this diagram", "Plexus Diagram: New whiteboard here", "Plexus Diagram: Restore native diagram", "Plexus Diagram: Fullscreen this diagram", "Plexus Diagram: Export board as SVG", "Plexus Diagram: Export board as JSON Canvas", "Plexus Diagram: Refresh static picture", "Plexus Diagram: Copy board as text", "Plexus Diagram: Parse PDF"];
    assert.deepEqual([...t.commands.palette.keys()], ["Plexus Diagram: Commands…", "Plexus Diagram: New whiteboard here", "Plexus Diagram: All diagrams"]);
    assert.deepEqual([...t.commands.slash.keys()], labels);
    assert.deepEqual([...t.commands.context.keys()], ["Plexus Diagram: Enhance", "Plexus Diagram: Show on board", "Plexus Diagram: Add to board…", "Plexus Diagram: Mark image region", "Plexus Diagram: Parse PDF"]);
    const context = t.commands.context.get("Plexus Diagram: Enhance");
    assert.equal(context["display-conditional"]({ "block-string": "{{[[diagram]]}}" }), true);
    assert.equal(context["display-conditional"]({ "block-string": "plain" }), false);
    assert.equal(t.commands.context.get("Plexus Diagram: Show on board")["display-conditional"]({ "block-uid": "plain" }), false);
    const add = t.commands.context.get("Plexus Diagram: Add to board…");
    assert.equal(add["display-conditional"]({ "block-uid": "srcBLOCK1" }), true);
    assert.equal(add["display-conditional"]({}), false);
    assert.equal(t.commands.palette.has("Plexus Diagram: Add to board…"), false);
    assert.equal(t.commands.slash.has("Plexus Diagram: Add to board…"), false);
    const parse = t.commands.context.get("Plexus Diagram: Parse PDF");
    assert.equal(parse["display-conditional"]({ "block-string": "{{[[pdf]]: https://x.org/a.pdf}}" }), true);
    assert.equal(parse["display-conditional"]({ "block-string": "plain" }), false);
    // Roam removes the typed "/Plexus Diagram: Parse" only when the slash callback returns a string.
    assert.equal(t.commands.slash.get("Plexus Diagram: Parse PDF").callback({ "block-uid": "plain" }), "");
    await t.lifecycle.dispose();
    assert.equal(t.commands.palette.size + t.commands.slash.size + t.commands.context.size, 0);
    assert.equal(t.commands.removed.length, 17);
  } finally {
    t.restore();
  }
});

test("a Roam Depot extensionAPI without blockContextMenu registers the block menu on roamAlphaAPI and removes it", async () => {
  const t = setup();
  try {
    delete t.extensionAPI.ui.blockContextMenu;
    const menu = new Map();
    const removed = [];
    t.env.win.roamAlphaAPI = { ui: { blockContextMenu: {
      addCommand: async (config) => { menu.set(config.label, config); },
      removeCommand: async ({ label }) => { menu.delete(label); removed.push(label); },
    } } };
    await t.install();
    assert.deepEqual([...menu.keys()], ["Plexus Diagram: Enhance", "Plexus Diagram: Show on board", "Plexus Diagram: Add to board…", "Plexus Diagram: Mark image region", "Plexus Diagram: Parse PDF"]);
    assert.equal(menu.get("Plexus Diagram: Parse PDF")["display-conditional"]({ "block-string": "{{[[pdf]]: https://x.org/a.pdf}}" }), true);
    await t.lifecycle.dispose();
    assert.equal(menu.size, 0);
    assert.equal(removed.length, 5);
  } finally {
    t.restore();
  }
});

test("RG-7: Add to board acquires the picked board with the live host and places the ref", async () => {
  const dom = createDomStub();
  dom.document.head = dom.document.createElement("head");
  const restoreDom = dom.install();
  const lifecycle = createLifecycle();
  const calls = [];
  const host = {
    listBoards: () => [{ uid: "boardAAA1", title: "Fixture", edited: 4, pageTitle: "Lab" }],
  };
  const acquireSession = (uid, options) => {
    calls.push({ uid, host: options?.host, hasSettings: typeof options?.settings?.get === "function" });
    return {
      addBlockRef: async (blockUid) => {
        calls.push({ blockUid });
        return "cardNEW01";
      },
      release: () => { calls.push("release"); },
    };
  };
  const commands = { context: new Map() };
  const extensionAPI = {
    settings: { get: () => null },
    ui: {
      commandPalette: { addCommand: async () => {}, removeCommand: async () => {} },
      slashCommand: { addCommand: async () => {}, removeCommand: async () => {} },
      blockContextMenu: {
        addCommand: async (config) => { commands.context.set(config.label, config); },
        removeCommand: async ({ label }) => { commands.context.delete(label); },
      },
    },
    platform: { isMobile: () => false },
  };
  try {
    await installPlexusDiagram({ extensionAPI, lifecycle, host, acquireSession, mountView: () => ({ dispose() {} }) });
    const add = commands.context.get("Plexus Diagram: Add to board…");
    add.callback({ "block-uid": "srcBLOCK1" });
    await new Promise((resolve) => setImmediate(resolve));
    dom.document.querySelector('[data-uid="boardAAA1"]').click();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(calls, [
      { uid: "boardAAA1", host, hasSettings: true },
      { blockUid: "srcBLOCK1" },
      "release",
    ]);
    assert.equal(dom.document.querySelector(".pxd-addboard"), null);
  } finally {
    await lifecycle.dispose().catch(() => {});
    restoreDom();
  }
});

test("Show on board is hidden for an ordinary block and opens the card's board full screen through Roam", async () => {
  const t = setup({ hash: "#/app/Readwisenotes/page/otherPAGE" });
  const hits = {
    cardAAAA1: { boardUid: "board0001", pageUid: "pageLAB99", cardUid: "cardAAAA1" },
    srcBLOCK1: { boardUid: "boardZZZ9", pageUid: "pageLAB99", cardUid: "cardREF01" },
  };
  t.host.graph = "Readwisenotes";
  t.host.showOnBoard = (uid) => hits[uid] || null;
  let same = 0;
  t.env.win.dispatchEvent = (event) => {
    if (event?.type === "hashchange") same += 1;
  };
  try {
    await t.install();
    const cmd = t.commands.context.get("Plexus Diagram: Show on board");
    t.host.showOnBoard = () => { throw new Error("query failed"); };
    assert.equal(cmd["display-conditional"]({ "block-uid": "cardAAAA1" }), false);
    t.host.showOnBoard = (uid) => hits[uid] || null;
    assert.equal(cmd["display-conditional"]({ "block-uid": "cardAAAA1" }), true);
    assert.equal(cmd["display-conditional"]({ "block-uid": "srcBLOCK1" }), true);
    assert.equal(cmd["display-conditional"]({ "block-uid": "plainBLOCK" }), false);
    assert.equal(cmd["display-conditional"]({}), false);
    cmd.callback({ "block-uid": "srcBLOCK1" });
    assert.deepEqual(t.writes.openBlock, ["boardZZZ9"], "the board opens through Roam on its zoomed route, not a hash change");
    assert.equal(t.env.win.__plexusDiagram.atlas().takeForcedFullscreen("boardZZZ9"), true, "full screen");
    assert.equal(same, 0);
    cmd.callback({ "block-uid": "cardAAAA1" });
    assert.deepEqual(t.writes.openBlock, ["boardZZZ9", "board0001"]);
    cmd.callback({ "block-uid": "plainBLOCK" });
    assert.equal(t.writes.openBlock.length, 2, "an ordinary block opens nothing");
    assert.deepEqual(t.writes.openPage, [], "never the page");
  } finally {
    await t.lifecycle.dispose().catch(() => {});
    t.restore();
  }
});

test("Enhance runs session.enhance once, then mounts the diagram", async () => {
  await withEnv({ enhanced: [] }, async (t) => {
    const { native } = addNative(t.doc, "plainBBB1");
    await t.install();
    t.tick();
    assert.equal(t.views.length, 0);
    t.env.focused = { "block-uid": "plainBBB1" };
    t.strings.set("plainBBB1", "{{[[diagram]]:Plain}}");
    await runPaletteAction(t, "Enhance this diagram");
    assert.equal(t.sessions.enhance, 1);
    assert.equal(t.views.length, 1);
    assert.ok(native.classList.contains("pxd-native-hidden"));
    assert.match(t.doc.getElementById(PREPAINT_STYLE_ID).textContent, /plainBBB1/);
  });
});

test("A1: Enhance whose write failed marks nothing enhanced and mounts nothing", async () => {
  await withEnv({ enhanced: [] }, async (t) => {
    const { native } = addNative(t.doc, "plainBBB1");
    await t.install();
    t.tick();
    t.env.focused = { "block-uid": "plainBBB1" };
    t.strings.set("plainBBB1", "{{[[diagram]]:Plain}}");
    t.env.enhanceFails = true;
    await runPaletteAction(t, "Enhance this diagram");
    t.tick();
    assert.equal(t.sessions.enhance, 1);
    assert.equal(t.views.length, 0);
    assert.equal(native.classList.contains("pxd-native-hidden"), false);
    assert.doesNotMatch(t.doc.getElementById(PREPAINT_STYLE_ID)?.textContent || "", /plainBBB1/);
    assert.ok(![...t.storageMap.values()].some((v) => v.includes("plainBBB1")), "not in the enhanced cache");
  });
});

test("A1: Convert all and the Atlas's single Convert reject a result that is not enhanced", () => {
  const src = readFileSync(new URL("../src/feature.js", import.meta.url), "utf8");
  const run = src.slice(src.indexOf("async function convertAllCommand"), src.indexOf("onConverted:", src.indexOf("async function convertAllCommand")));
  assert.match(run, /res = await session\.enhance\(\)[\s\S]*enhanceOrThrow\(res\)/, "convert throws on a failed enhance, so runConvertAll lists it as failed");
  assert.match(src, /convertOne: async \(uid\) => enhanceOrThrow\(await enhanceCommand\(\{\}, uid\)\)/, "the shell's convert sees the failure");
  assert.match(src, /const enhanceDone = \(res\) => res\?\.enhanced === true \|\| res\?\.reason === "already";/);
});

test("Enhance finds the diagram ancestor of a focused child block", async () => {
  await withEnv({ enhanced: [] }, async (t) => {
    addNative(t.doc, "plainBBB1");
    await t.install();
    t.env.focused = { "block-uid": "childCCC1" };
    t.env.parents = [["otherPar1", "just text"], ["plainBBB1", "{{[[diagram]]}}"]];
    await t.commands.slash.get("Plexus Diagram: Enhance this diagram").callback({});
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(t.sessions.enhance, 1);
    assert.equal(t.views[0].args.session.uid, "plainBBB1");
  });
});

test("New whiteboard creates one block with props in the create call, then opens it", async () => {
  await withEnv({}, async (t) => {
    await t.install();
    t.env.focused = { "block-uid": "parentPP1" };
    await t.commands.palette.get("Plexus Diagram: New whiteboard here").callback({});
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(t.writes.createBlock.length, 1);
    assert.deepEqual(t.writes.createBlock[0], {
      parentUid: "parentPP1",
      order: "last",
      uid: "newBoard01",
      string: "{{[[diagram]]:Untitled board}}",
      props: { plexus: { v: 2 } },
      open: false,
    });
    assert.deepEqual(t.writes.openBlock, ["newBoard01"]);
    assert.equal(t.env.win.__plexusDiagram.atlas().takeForcedFullscreen("newBoard01"), true, "the new board opens full screen");
    assert.equal(t.sessions.enhance, 0);
  });
});

test("New whiteboard with collapse-outline off creates the block without open", async () => {
  await withEnv({ settings: { "collapse-outline": false } }, async (t) => {
    await t.install();
    t.env.focused = { "block-uid": "parentPP1" };
    await t.commands.palette.get("Plexus Diagram: New whiteboard here").callback({});
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(t.writes.createBlock[0].open, undefined);
  });
});

test("New whiteboard without a focused block writes nothing", async () => {
  await withEnv({}, async (t) => {
    await t.install();
    await t.commands.palette.get("Plexus Diagram: New whiteboard here").callback({});
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(t.writes.createBlock.length, 0);
  });
});

test("a 0.6-enhanced board mounts and triggers exactly one enhance; a later mount does not", async () => {
  await withEnv({
    enhanced: [],
    legacy: [{ uid: "legacyLL01", migrated: false }, { uid: "doneDDD01", migrated: true }],
    hash: "#/app/Svy",
  }, async (t) => {
    const first = addNative(t.doc, "legacyLL01");
    const done = addNative(t.doc, "doneDDD01");
    await t.install();
    assert.match(t.doc.getElementById(PREPAINT_STYLE_ID).textContent, /legacyLL01/);
    assert.doesNotMatch(t.doc.getElementById(PREPAINT_STYLE_ID).textContent, /doneDDD01/);
    t.tick();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(t.views.length, 1);
    assert.equal(t.sessions.enhance, 1);
    assert.ok(t.storageMap.has("plexus-diagram:migrated:Svy:legacyLL01"));
    assert.ok(!done.native.classList.contains("pxd-native-hidden"), "already-migrated 0.6 entries are not treated as enhanced");

    first.native.remove();
    t.tick();
    assert.equal(t.views[0].disposed, 1);
    addNative(t.doc, "legacyLL01");
    t.tick();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(t.views.length, 2);
    assert.equal(t.sessions.enhance, 1, "second mount must not enhance again");
  });
});

test("a failing 0.6 import is not retried on the next mount", async () => {
  await withEnv({ legacy: [{ uid: "legacyLL01", migrated: false }], hash: "#/app/Svy" }, async (t) => {
    const first = addNative(t.doc, "legacyLL01");
    const originalError = console.warn;
    console.warn = () => {};
    try {
      let calls = 0;
      const failing = () => ({ uid: "legacyLL01", board: null, on: () => () => {}, enhance: async () => { calls += 1; throw new Error("import failed"); }, release() {} });
      await installPlexusDiagram({
        extensionAPI: { settings: { get: () => null }, ui: { commandPalette: { addCommand() {}, removeCommand() {} } } },
        lifecycle: t.lifecycle,
        host: t.host,
        acquireSession: failing,
        mountView: () => ({ dispose() {}, setFullscreen() {} }),
        storage: t.storage,
      });
      t.tick();
      await new Promise((resolve) => setImmediate(resolve));
      first.native.remove();
      t.tick();
      addNative(t.doc, "legacyLL01");
      t.tick();
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(calls, 1);
    } finally {
      console.warn = originalError;
    }
  });
});

test("fullscreen-on-zoom opens the zoomed board fullscreen and leaving the route exits", async () => {
  await withEnv({ enhanced: ["boardAAA1"], hash: "#/app/Svy/page/boardAAA1" }, async (t) => {
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    assert.equal(t.views[0].args.fullscreen, true);
    t.setHash("#/app/Svy/page/08-27-2026");
    assert.deepEqual(t.views[0].fullscreen, [false]);
    assert.equal(t.env.win.__plexusDiagram.mounts()[0].fullscreen, false);
    t.setHash("#/app/Svy/page/boardAAA1");
    assert.deepEqual(t.views[0].fullscreen, [false, true]);
  });
});

test("fullscreen-on-zoom off keeps the zoomed board inline", async () => {
  await withEnv({ enhanced: ["boardAAA1"], hash: "#/app/Svy/page/boardAAA1", settings: { "fullscreen-on-zoom": false } }, async (t) => {
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    assert.equal(t.views[0].args.fullscreen, false);
  });
});

test("onRequestFullscreen and the Fullscreen command drive view.setFullscreen", async () => {
  await withEnv({ enhanced: ["boardAAA1"] }, async (t) => {
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    t.views[0].args.onRequestFullscreen(true);
    assert.deepEqual(t.views[0].fullscreen, [true]);
    t.strings.set("boardAAA1", "{{[[diagram]]}}");
    t.env.focused = { "block-uid": "boardAAA1" };
    await runPaletteAction(t, "Fullscreen this diagram");
    assert.deepEqual(t.views[0].fullscreen, [true, false]);
  });
});

test("disable-on-mobile and enabled=false keep every board native", async () => {
  await withEnv({ enhanced: ["boardAAA1"], settings: { enabled: false } }, async (t) => {
    const { native } = addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    assert.equal(t.views.length, 0);
    assert.ok(!native.classList.contains("pxd-native-hidden"));
  });
});

test("settings changes reach mounted views through setSettings, else remount", async () => {
  const { createSettingsPanel } = await import("../src/settings.js");
  await withEnv({ enhanced: ["boardAAA1"] }, async (t) => {
    const { native } = addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    const rows = Object.fromEntries(createSettingsPanel().settings.map((row) => [row.id, row]));
    rows.wheel.action.onChange("zoom");
    assert.equal(t.views.length, 2, "no setSettings on the stub view: remount");
    assert.equal(t.views[1].args.settings.wheel, "zoom");
    assert.ok(native.classList.contains("pxd-native-hidden"));

    t.views[1].setSettings = (value) => { t.views[1].received = value; };
    rows["graph-links"].action.onChange("off");
    assert.equal(t.views.length, 2);
    assert.equal(t.views[1].received["graph-links"], "off");

    rows.enabled.action.onChange({ target: { checked: false } });
    assert.ok(!native.classList.contains("pxd-native-hidden"));
    assert.deepEqual(t.env.win.__plexusDiagram.mounts(), []);
  });
});

test("UI-10: every setting and reset reach setSettings without remounting", async () => {
  const { createSettingsPanel, settingsDefaults } = await import("../src/settings.js");
  await withEnv({ enhanced: ["boardAAA1"] }, async (t) => {
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    const view = t.views[0];
    let applied = 0;
    view.setSettings = () => { applied += 1; };
    const defaults = settingsDefaults();
    const rows = Object.fromEntries(createSettingsPanel().settings.map((row) => [row.id, row]));
    for (const [id, value] of Object.entries(defaults)) {
      const action = rows[id].action;
      if (action.type === "switch") action.onChange({ target: { checked: value } });
      else if (action.type === "input") action.onChange({ target: { value: String(value) } });
      else action.onChange(value);
    }
    assert.equal(t.views.length, 1);
    assert.equal(t.views[0], view);
    assert.equal(applied, Object.keys(defaults).length);
    await rows["reset-plexus-settings"].action.onClick();
    assert.equal(t.views.length, 1);
    assert.equal(t.views[0], view);
    assert.equal(applied, Object.keys(defaults).length * 2);
  });
});

test("sessions read settings live: a change reaches an already-acquired session without a remount", async () => {
  const { createSettingsPanel } = await import("../src/settings.js");
  await withEnv({ enhanced: ["boardAAA1"] }, async (t) => {
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    const acquired = t.sessions.options[0].settings;
    assert.equal(typeof acquired.get, "function", "sessions get an accessor, not a snapshot");
    assert.notEqual(acquired.get("auto-fit-sections"), false);
    t.views[0].setSettings = () => {};
    const rows = Object.fromEntries(createSettingsPanel().settings.map((row) => [row.id, row]));
    rows["auto-fit-sections"].action.onChange({ target: { checked: false } });
    assert.equal(acquired.get("auto-fit-sections"), false, "the same accessor now answers with the new value");
    assert.equal(t.sessions.acquired, 1, "no second session was needed");
  });
});

test("onSetDefaults writes settings and reaches setSettings on every mount that has it", async () => {
  await withEnv({ enhanced: ["boardAAA1", "boardCCC1"] }, async (t) => {
    addNative(t.doc, "boardAAA1");
    addNative(t.doc, "boardCCC1");
    const saved = [];
    t.extensionAPI.settings.set = async (id, value) => { saved.push([id, value]); };
    await t.install();
    t.tick();
    assert.equal(t.views.length, 2);
    t.views[0].setSettings = (value) => { t.views[0].received = value; };
    await t.views[1].args.onSetDefaults({ grid: "grid", "board-tone": "teal" });
    assert.deepEqual(saved, [["grid", "grid"], ["board-tone", "teal"]]);
    assert.equal(t.views[0].received.grid, "grid");
    assert.equal(t.views[0].received["board-tone"], "teal");
    assert.equal(t.views.length, 2, "a view without setSettings is not remounted");
    assert.equal(t.views[1].received, undefined);
  });
});

test("onSetDefaults ignores a failing settings.set and still updates the mounts", async () => {
  await withEnv({ enhanced: ["boardAAA1"] }, async (t) => {
    addNative(t.doc, "boardAAA1");
    t.extensionAPI.settings.set = async () => { throw new Error("nope"); };
    await t.install();
    t.tick();
    t.views[0].setSettings = (value) => { t.views[0].received = value; };
    const warn = console.warn;
    console.warn = () => {};
    try {
      await t.views[0].args.onSetDefaults({ "map-zoom": "0.6" });
    } finally {
      console.warn = warn;
    }
    assert.equal(t.views[0].received["map-zoom"], "0.6");
  });
});

test("Export as SVG and Copy as text commands call the current view and skip when disabled", async () => {
  await withEnv({ enhanced: ["boardAAA1"] }, async (t) => {
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    const calls = [];
    t.views[0].exportSvg = (opts) => { calls.push(["svg", opts]); };
    t.views[0].copyOutline = () => { calls.push(["text"]); };
    t.strings.set("boardAAA1", "{{[[diagram]]}}");
    t.env.focused = { "block-uid": "boardAAA1" };
    await t.commands.slash.get("Plexus Diagram: Export board as SVG").callback({});
    await t.commands.slash.get("Plexus Diagram: Copy board as text").callback({});
    await runPaletteAction(t, "Export board as SVG");
    await runPaletteAction(t, "Copy board as text");
    assert.deepEqual(calls, [["svg", { download: true }], ["text"], ["svg", { download: true }], ["text"]]);
    const { createSettingsPanel } = await import("../src/settings.js");
    createSettingsPanel().settings.find((row) => row.id === "enabled").action.onChange(false);
    await t.commands.palette.get("Plexus Diagram: Commands…").callback({});
    assert.equal(t.doc.querySelector(".pxd-commands"), null);
    assert.equal(calls.length, 4);
  });
});

test("mounts() reports the live view state", async () => {
  await withEnv({ enhanced: ["boardAAA1"] }, async (t) => {
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    assert.equal(t.env.win.__plexusDiagram.mounts()[0].state, null);
    t.views[0].state = () => ({ lod: "map", pattern: "grid", tone: "teal", focus: false });
    assert.deepEqual(t.env.win.__plexusDiagram.mounts()[0].state, { lod: "map", pattern: "grid", tone: "teal", focus: false });
  });
});

test("PF-1: Commands… lists every action and keeps the focused block after the palette clears it", async () => {
  await withEnv({ enhanced: [] }, async (t) => {
    addNative(t.doc, "plainBBB1");
    await t.install();
    t.strings.set("plainBBB1", "{{[[diagram]]:Plain}}");
    t.env.focused = { "block-uid": "plainBBB1" };
    await t.commands.palette.get("Plexus Diagram: Commands…").callback({});
    assert.deepEqual(t.doc.querySelectorAll(".pxd-commands__row").map((node) => node.textContent), [
      "Enhance this diagram",
      "Restore native diagram",
      "New whiteboard here",
      "New drawing here",
      "Add page…",
      "Resurface here",
      "Fullscreen this diagram",
      "All diagrams",
      "Open the library",
      "Find related to the selected card",
      "Toggle ref arrows",
      "Export board as SVG",
      "Export board as JSON Canvas",
      "Copy board as text",
      "Refresh static picture",
      "Convert all Roam diagrams to Plexus boards",
      "Fold tables under captions",
      "Fold queries on this page",
      "Fold sections in the outline",
      "Unfold sections",
      "Move PDFs to their own pages",
      "Copy speed report",
    ]);
    t.env.focused = null;
    const row = t.doc.querySelectorAll(".pxd-commands__row").find((node) => node.textContent === "Enhance this diagram");
    row.onclick();
    await settle();
    assert.equal(t.sessions.enhance, 1);
    assert.equal(t.views[0].args.session.uid, "plainBBB1");
    assert.equal(t.doc.querySelector(".pxd-commands"), null);
  });
});

test("Fix R4: the command sheet is a modal floating surface and hears Escape in the window capture phase", async () => {
  const t = setup();
  try {
    await t.install();
    t.doc.defaultView = t.env.win;
    await t.commands.palette.get("Plexus Diagram: Commands…").callback({});
    const sheet = t.doc.querySelector(".pxd-commands");
    assert.equal(sheet.attrs.get("aria-modal"), "true", "boards and the Atlas behind it leave its keys");
    assert.equal(sheet.hasAttribute("data-pxd-float"), true, "a Plexus floating surface");
    assert.equal(t.doc.listeners.get("keydown")?.size || 0, 0, "not on the document's bubble phase");
    const keys = t.listeners.get("keydown");
    assert.equal(keys.size, 1, "on the window");
    let stopped = false;
    [...keys][0]({ key: "Escape", preventDefault() {}, stopPropagation() { stopped = true; } });
    assert.equal(stopped, true, "nothing behind it hears that Escape");
    assert.equal(t.doc.querySelector(".pxd-commands"), null);
    assert.equal(keys.size, 0);
  } finally {
    t.restore();
  }
});

test("PF-1: Escape and the backdrop close the sheet, and unload drops it", async () => {
  const t = setup();
  try {
    await t.install();
    await t.commands.palette.get("Plexus Diagram: Commands…").callback({});
    const keys = t.doc.listeners.get("keydown");
    assert.equal(keys.size, 1);
    [...keys][0]({ key: "Escape", preventDefault() {} });
    assert.equal(t.doc.querySelector(".pxd-commands"), null);
    assert.equal(keys.size, 0);
    await t.commands.palette.get("Plexus Diagram: Commands…").callback({});
    assert.equal(t.doc.querySelectorAll(".pxd-commands").length, 1);
    t.doc.querySelector(".pxd-commands-back").onclick();
    assert.equal(t.doc.querySelector(".pxd-commands"), null);
    await t.commands.palette.get("Plexus Diagram: Commands…").callback({});
    await t.lifecycle.dispose();
    assert.equal(t.doc.querySelector(".pxd-commands"), null);
    assert.equal(t.doc.listeners.get("keydown")?.size || 0, 0);
  } finally {
    t.restore();
  }
});

// ---- R7 C1: the Plexus Diagram command sheet ------------------------------------------------

function openSheet(t, stored = null) {
  t.doc.defaultView = t.env.win;
  const store = new Map(stored ? [["plexus-diagram:recent-commands", JSON.stringify(stored)]] : []);
  t.env.win.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, v); } };
  return { store, open: () => t.commands.palette.get("Plexus Diagram: Commands…").callback({}) };
}
const keyOn = (t, key, target) => {
  const seen = { stopped: false, prevented: false };
  [...t.listeners.get("keydown")][0]({ key, target, preventDefault() { seen.prevented = true; }, stopPropagation() { seen.stopped = true; } });
  return seen;
};
const rowTexts = (t) => t.doc.querySelectorAll(".pxd-commands__row").map((n) => n.textContent);

test("R7 C1: the sheet is titled Plexus Diagram, has its own search field and groups its commands", async () => {
  const t = setup();
  try {
    await t.install();
    await openSheet(t).open();
    assert.equal(t.doc.querySelector(".pxd-commands__title").textContent, "Plexus Diagram");
    const field = t.doc.querySelector(".pxd-commands__filter");
    assert.equal(field.attrs.get("placeholder"), "Search Plexus Diagram commands…");
    assert.deepEqual(t.doc.querySelectorAll(".pxd-commands__group").map((n) => n.textContent), ["Board", "View", "Export", "Convert and repair", "PDF", "Settings and help"]);
    assert.equal(isTextEntryTarget(field), true, "the board and Roam leave its keys alone");
  } finally {
    t.restore();
  }
});

test("R7 C1: typing filters across the groups, the first match is active and Enter runs it", async () => {
  const t = setup();
  try {
    await t.install();
    const s = openSheet(t);
    await s.open();
    const field = t.doc.querySelector(".pxd-commands__filter");
    field.value = "json";
    field.fire("input");
    assert.deepEqual(rowTexts(t), ["Export board as JSON Canvas"]);
    assert.equal(t.doc.querySelector(".pxd-commands__row").cls.has("is-active"), true);
    field.value = "zzz";
    field.fire("input");
    assert.equal(t.doc.querySelector(".pxd-commands__empty").textContent, "No matching commands");
    field.value = "toggle ref";
    field.fire("input");
    assert.deepEqual(rowTexts(t), ["Toggle ref arrows"]);
    const seen = keyOn(t, "Enter", field);
    assert.equal(seen.stopped, true, "Roam does not hear the key");
    assert.equal(t.doc.querySelector(".pxd-commands"), null, "Enter ran it and closed the sheet");
    assert.deepEqual(JSON.parse(s.store.get("plexus-diagram:recent-commands")), ["Toggle ref arrows"]);
  } finally {
    t.restore();
  }
});

test("R7 C1: arrows move the active row and wrap; every key typed in the field is the sheet's", async () => {
  const t = setup();
  try {
    await t.install();
    await openSheet(t).open();
    const field = t.doc.querySelector(".pxd-commands__filter");
    const active = () => rowTexts(t).filter((_, i) => t.doc.querySelectorAll(".pxd-commands__row")[i].cls.has("is-active"));
    assert.deepEqual(active(), [], "nothing is active until an arrow key");
    keyOn(t, "ArrowDown", field);
    assert.deepEqual(active(), ["Enhance this diagram"]);
    keyOn(t, "ArrowDown", field);
    assert.deepEqual(active(), ["Restore native diagram"]);
    keyOn(t, "ArrowUp", field);
    keyOn(t, "ArrowUp", field);
    assert.deepEqual(active(), ["Copy speed report"], "up from the first row wraps to the last");
    assert.equal(keyOn(t, "a", field).stopped, true);
    assert.equal(keyOn(t, "a", t.doc.body).stopped, false, "a key outside the sheet is not stopped");
  } finally {
    t.restore();
  }
});

test("R7 C1: commands run last come first, and stored names from before 3.57 still read", async () => {
  const t = setup();
  try {
    await t.install();
    await openSheet(t, ["Plexus: Copy speed report", "Export board as SVG", "Gone command"]).open();
    assert.deepEqual(t.doc.querySelectorAll(".pxd-commands__row--recent").map((n) => n.textContent), ["Copy speed report", "Export board as SVG"]);
    assert.equal(t.doc.querySelectorAll(".pxd-commands__group")[0].textContent, "Recent");
    const field = t.doc.querySelector(".pxd-commands__filter");
    field.value = "speed";
    field.fire("input");
    assert.deepEqual(t.doc.querySelectorAll(".pxd-commands__group").map((n) => n.textContent), ["Settings and help"], "a search leaves the Recent group out");
  } finally {
    t.restore();
  }
});

// ---- nested boards ----------------------------------------------------------------------------


// The route is zoomed on the root board, which stays inline: nested opens stay in place there (levels section 10).
const ZOOMED_A = { hash: "#/app/Svy/page/boardAAA1", settings: { "fullscreen-on-zoom": false } };

test("F5 onOpenBoard swaps the view and session in place: same mount, old view disposed once, old session released once", async () => {
  await withEnv({ ...ZOOMED_A, enhanced: ["boardAAA1", "childBBB1"] }, async (t) => {
    const { native } = addNative(t.doc, "boardAAA1");
    t.strings.set("boardAAA1", "{{[[diagram]]:Root}}");
    t.strings.set("childBBB1", "{{[[diagram]]:Child}}");
    await t.install();
    t.tick();
    const first = t.views[0];
    assert.deepEqual(first.args.crumbs, [{ uid: "boardAAA1", title: "Root" }]);
    assert.equal(first.args.routeUid, "boardAAA1");
    const mountEl = first.args.mountEl;
    first.args.onOpenBoard("childBBB1");
    assert.equal(t.views.length, 1, "navigation is deferred out of the caller's handler stack");
    await settle();
    assert.equal(t.views.length, 2);
    assert.equal(first.disposed, 1);
    assert.equal(t.sessions.acquired, 2);
    assert.equal(t.sessions.released, 1);
    assert.equal(t.sessions.live.get("boardAAA1"), 0);
    assert.equal(t.sessions.live.get("childBBB1"), 1);
    const second = t.views[1];
    assert.equal(second.args.mountEl, mountEl, "same mount element");
    assert.equal(second.args.nativeEl, native);
    assert.equal(second.args.session.uid, "childBBB1");
    assert.equal(second.args.routeUid, "boardAAA1", "the route board stays the zoomed block");
    assert.equal(second.args.autofocus, true);
    assert.deepEqual(second.args.crumbs, [{ uid: "boardAAA1", title: "Root" }, { uid: "childBBB1", title: "Child" }]);
    assert.ok(native.classList.contains("pxd-native-hidden"));
    assert.equal(t.doc.root.querySelectorAll(".pxd-mount").length, 1);
    assert.deepEqual(t.env.win.__plexusDiagram.mounts(), [{ uid: "boardAAA1", current: "childBBB1", crumbs: ["boardAAA1", "childBBB1"], fullscreen: false, connected: true, state: null }]);
    assert.equal(t.writes.createBlock.length + t.sessions.enhance, 0, "navigation writes nothing");
  });
});

const nestedAncestors = (t) => {
  t.props.set("boardAAA1", { ":plexus": { ":v": 2 } });
  t.strings.set("boardAAA1", "{{[[diagram]]:Root}}");
  t.strings.set("childBBB1", "{{[[diagram]]:Child}}");
  t.env.ancestors = {
    childBBB1: {
      ":block/uid": "childBBB1",
      ":block/parents": [
        { ":block/uid": "boardAAA1", ":block/string": "{{[[diagram]]:Root}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/parents": [{ ":db/id": 1 }] },
      ],
    },
  };
};

test("F2 Open on board on a root open on its zoomed route enters the nested board there, then focuses the edge", async () => {
  await withEnv({ ...ZOOMED_A, enhanced: ["boardAAA1", "childBBB1"] }, async (t) => {
    nestedAncestors(t);
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    assert.equal(t.env.win.__plexusDiagram.openConnection("childBBB1", "edgeEEE01"), true);
    await settle();
    assert.equal(t.views.length, 2, "the nested board opened in place");
    assert.equal(t.views[1].args.session.uid, "childBBB1");
    assert.deepEqual(t.views[1].args.crumbs.map((c) => c.uid), ["boardAAA1", "childBBB1"]);
    assert.deepEqual(t.views[1].focused, ["edgeEEE01"], "the edge is focused on the nested board's view");
    assert.deepEqual(t.views[0].focused, []);
    assert.deepEqual(t.writes.openBlock, []);
    assert.equal(t.writes.createBlock.length, 0);
  });
});

// Roam's zoom onto `uid`: the hash changes (onNavigate runs), the page's copy goes, the zoomed block's copy comes.
function zoomOnto(t, uid, old) {
  t.setHash(`#/app/Svy/page/${uid}`);
  old?.native.remove();
  old?.panel.remove();
  t.tick();
  const placed = addNative(t.doc, uid);
  t.tick();
  return placed;
}
// Waits on the state itself (bounded), not a fixed time: a loaded runner can take longer than any fixed wait.
const until = async (ok, ms = 3000) => { for (let waited = 0; waited < ms && !ok(); waited += 5) await new Promise((resolve) => setTimeout(resolve, 5)); };
const connectedMounts = (t) => t.env.win.__plexusDiagram.mounts().filter((m) => m.connected);

test("F2 Open on board on a root inline on a page opens the root full screen on its zoomed route, then enters the nested board there", async () => {
  await withEnv({ enhanced: ["boardAAA1", "childBBB1"], hash: "#/app/Svy/page/pageLAB99", settings: { "fullscreen-on-zoom": false } }, async (t) => {
    nestedAncestors(t);
    const inline = addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    assert.equal(t.env.win.__plexusDiagram.openConnection("childBBB1", "edgeEEE01"), true);
    await settle();
    assert.deepEqual(t.writes.openBlock, ["boardAAA1"], "Roam opens the root block");
    assert.deepEqual(t.writes.openPage, []);
    assert.equal(t.views.length, 1, "nothing opens in place on the inline board");
    assert.deepEqual(t.views[0].focused, []);
    t.setHash("#/app/Svy/page/boardAAA1");
    assert.deepEqual(t.views[0].fullscreen, [], "the inline board going away is never put in full screen where it stands");
    inline.native.remove();
    inline.panel.remove();
    t.tick();
    addNative(t.doc, "boardAAA1");
    t.tick();
    await until(() => connectedMounts(t)[0]?.current === "childBBB1" && t.views.at(-1)?.focused?.length > 0);
    await settle();
    const [zoomed] = connectedMounts(t);
    assert.equal(zoomed.fullscreen, true, "the zoomed mount takes the one-shot");
    assert.equal(zoomed.current, "childBBB1");
    assert.deepEqual(zoomed.crumbs, ["boardAAA1", "childBBB1"]);
    assert.deepEqual(t.views.at(-1).focused, ["edgeEEE01"]);
  });
});

test("F2 Open on board for a top-level board on another page: the board mounts on its zoomed route, then the connection is focused", async () => {
  await withEnv({ enhanced: ["boardAAA1"], hash: "#/app/Readwisenotes/page/elsewhere" }, async (t) => {
    t.strings.set("boardAAA1", "{{[[diagram]]:Root}}");
    t.host.graph = "Readwisenotes";
    t.host.blockPageUid = () => "pageLAB99";
    await t.install();
    assert.equal(t.env.win.__plexusDiagram.openConnection("boardAAA1", "edgeEEE01"), true);
    assert.deepEqual(t.writes.openBlock, ["boardAAA1"]);
    assert.deepEqual(t.writes.openPage, []);
    t.setHash("#/app/Readwisenotes/page/boardAAA1");
    addNative(t.doc, "boardAAA1");
    t.tick();
    await until(() => t.views[0]?.focused?.length > 0);
    await settle();
    assert.equal(t.views.length, 1);
    assert.equal(t.views[0].args.fullscreen, true);
    assert.equal(t.views[0].focused[0], "edgeEEE01");
  });
});

test("F2 when the root never mounts on its zoomed route the nested board block itself is opened", async (tc) => {
  await withEnv({ enhanced: ["boardAAA1", "childBBB1"] }, async (t) => {
    nestedAncestors(t);
    t.host.graph = "Readwisenotes";
    await t.install();
    tc.mock.timers.enable({ apis: ["setTimeout"] });
    try {
      assert.equal(t.env.win.__plexusDiagram.openConnection("childBBB1", "edgeEEE01"), true);
      assert.deepEqual(t.writes.openBlock, ["boardAAA1"], "the root opens first");
      for (let i = 0; i < 170; i += 1) tc.mock.timers.tick(50);
      assert.deepEqual(t.writes.openBlock, ["boardAAA1", "childBBB1"]);
    } finally {
      tc.mock.timers.reset();
    }
  });
});

test("openPublic (Trails, Show on board, PlexusDiagram.open) on an inline board opens it full screen on its zoomed route and aims there", async () => {
  await withEnv({ enhanced: ["boardAAA1"], hash: "#/app/Svy/page/pageLAB99", settings: { "fullscreen-on-zoom": false } }, async (t) => {
    const inline = addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    const done = t.env.win.PlexusDiagram.open("boardAAA1", { card: "cardCCC01" });
    assert.deepEqual(t.writes.openBlock, ["boardAAA1"]);
    assert.deepEqual(t.writes.openPage, []);
    await settle();
    assert.deepEqual(t.views[0].focused, [], "the inline copy is not aimed");
    // Roam's copy lands before the hash names the block: it stays inline until onNavigate takes the one-shot.
    inline.native.remove();
    inline.panel.remove();
    t.tick();
    addNative(t.doc, "boardAAA1");
    t.tick();
    assert.equal(connectedMounts(t)[0].fullscreen, false);
    t.setHash("#/app/Svy/page/boardAAA1");
    assert.equal(connectedMounts(t)[0].fullscreen, true, "onNavigate takes the one-shot for the zoomed mount");
    assert.equal(await done, true);
    assert.deepEqual(t.views.at(-1).focused, ["cardCCC01"]);
  });
});

test("openPublic on a board already open on its zoomed route puts it full screen where it is and aims it", async () => {
  await withEnv({ ...ZOOMED_A, enhanced: ["boardAAA1"] }, async (t) => {
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    assert.equal(t.views[0].args.fullscreen, false);
    assert.equal(await t.env.win.PlexusDiagram.open("boardAAA1", { card: "cardCCC01" }), true);
    assert.deepEqual(t.writes.openBlock, []);
    assert.deepEqual(t.views[0].fullscreen, [true]);
    assert.deepEqual(t.views[0].focused, ["cardCCC01"]);
  });
});

test("onOpenBoard on a primary inline board opens its root full screen on the zoomed route, then enters the child there", async () => {
  await withEnv({ enhanced: ["boardAAA1", "childBBB1"], hash: "#/app/Svy/page/12-06-2026", settings: { "fullscreen-on-zoom": false } }, async (t) => {
    const inline = addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    t.views[0].args.onOpenBoard("childBBB1");
    await settle();
    assert.equal(t.views.length, 1, "no in-place swap on the inline board");
    assert.deepEqual(t.writes.openBlock, ["boardAAA1"]);
    zoomOnto(t, "boardAAA1", inline);
    await until(() => connectedMounts(t)[0]?.current === "childBBB1" && connectedMounts(t)[0]?.crumbs?.length === 2);
    await settle();
    const [zoomed] = connectedMounts(t);
    assert.equal(zoomed.fullscreen, true);
    assert.equal(zoomed.current, "childBBB1");
    assert.deepEqual(zoomed.crumbs, ["boardAAA1", "childBBB1"]);
  });
});

test("onOpenBoard on a primary inline board with a focus target focuses it on the zoomed mount", async () => {
  await withEnv({ enhanced: ["boardAAA1", "childBBB1"], hash: "#/app/Svy/page/pageLAB99" }, async (t) => {
    const inline = addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    t.views[0].args.onOpenBoard("childBBB1", { focus: "otherOOO1" });
    await settle();
    assert.deepEqual(t.views[0].focused, []);
    zoomOnto(t, "boardAAA1", inline);
    await until(() => connectedMounts(t)[0]?.current === "childBBB1" && t.views.at(-1)?.focused?.length > 0);
    assert.equal(connectedMounts(t)[0].current, "childBBB1");
    assert.deepEqual(t.views.at(-1).focused, ["otherOOO1"]);
  });
});

test("onOpenBoard to a native child from an inline board opens the child itself, full screen, not the root", async () => {
  await withEnv({ enhanced: ["boardAAA1"], hash: "#/app/Svy/page/pageLAB99" }, async (t) => {
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    t.views[0].args.onOpenBoard("plainNNN1");
    await settle();
    assert.deepEqual(t.writes.openBlock, ["plainNNN1"]);
    assert.equal(t.env.win.__plexusDiagram.atlas().takeForcedFullscreen("plainNNN1"), true);
  });
});

test("unchanged: onOpenBoard on an inline board the toolbar put in full screen opens in place", async () => {
  await withEnv({ enhanced: ["boardAAA1", "childBBB1"], hash: "#/app/Svy/page/pageLAB99" }, async (t) => {
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    t.views[0].args.onRequestFullscreen(true);
    assert.deepEqual(t.views[0].fullscreen, [true], "the toolbar button toggles where the board stands");
    t.views[0].args.onOpenBoard("childBBB1");
    await settle();
    assert.equal(t.views.length, 2);
    assert.equal(t.views[1].args.session.uid, "childBBB1");
    assert.deepEqual(t.writes.openBlock, []);
  });
});

test("unchanged: a board in linked references stays inline on its own route, and opens nested boards in place", async () => {
  await withEnv({ enhanced: ["boardAAA1", "childBBB1"], hash: "#/app/Svy/page/boardAAA1" }, async (t) => {
    const { native } = addNative(t.doc, "boardAAA1");
    native.closestMap[".rm-reference-item, .rm-reference-main, .rm-mentions"] = t.doc.app;
    await t.install();
    t.tick();
    assert.equal(t.views[0].args.fullscreen, false);
    t.setHash("#/app/Svy/page/12-06-2026");
    t.setHash("#/app/Svy/page/boardAAA1");
    assert.deepEqual(t.views[0].fullscreen, []);
    t.views[0].args.onOpenBoard("childBBB1");
    await settle();
    assert.equal(t.views.length, 2);
    assert.deepEqual(t.writes.openBlock, []);
  });
});

test("unchanged: a right-sidebar board opens nested boards in place", async () => {
  const prev = globalThis.IntersectionObserver;
  delete globalThis.IntersectionObserver;
  try {
    await withEnv({ enhanced: ["boardAAA1", "childBBB1"], hash: "#/app/Svy/page/pageLAB99" }, async (t) => {
      const side = t.doc.createElement("div");
      side.id = "right-sidebar";
      t.doc.body.append(side);
      addNative(t.doc, "boardAAA1", { parent: side });
      await t.install();
      t.tick();
      assert.equal(t.views.length, 1);
      t.views[0].args.onOpenBoard("childBBB1");
      await settle();
      assert.equal(t.views.length, 2);
      assert.deepEqual(t.writes.openBlock, []);
    });
  } finally {
    if (prev) globalThis.IntersectionObserver = prev;
  }
});

test("navigate to a nested diagram that is not enhanced opens it with the one-shot full screen", async () => {
  await withEnv({ ...ZOOMED_A, enhanced: ["boardAAA1"] }, async (t) => {
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    t.views[0].args.onOpenBoard("plainNNN1");
    await settle();
    assert.deepEqual(t.writes.openBlock, ["plainNNN1"]);
    assert.equal(t.env.win.__plexusDiagram.atlas().takeForcedFullscreen("plainNNN1"), true);
  });
});

test("unchanged: Roam's own zoom with Fullscreen on zoom off and no one-shot stays inline", async () => {
  await withEnv({ enhanced: ["boardAAA1"], hash: "#/app/Svy/page/pageLAB99", settings: { "fullscreen-on-zoom": false } }, async (t) => {
    const inline = addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    zoomOnto(t, "boardAAA1", inline);
    assert.equal(connectedMounts(t)[0].fullscreen, false);
  });
});

test("F5 onCrumb goes back in place, and a click on the current crumb is a no-op", async () => {
  await withEnv({ ...ZOOMED_A, enhanced: ["boardAAA1", "childBBB1"] }, async (t) => {
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    t.views[0].args.onOpenBoard("childBBB1");
    await settle();
    const nested = t.views[1];
    nested.args.onCrumb(1);
    await settle();
    assert.equal(t.views.length, 2, "the current board is not re-mounted");
    nested.args.onCrumb(0);
    await settle();
    assert.equal(t.views.length, 3);
    assert.equal(nested.disposed, 1);
    assert.equal(t.views[2].args.session.uid, "boardAAA1");
    assert.deepEqual(t.views[2].args.crumbs.map((c) => c.uid), ["boardAAA1"]);
    assert.equal(t.sessions.live.get("childBBB1"), 0);
    assert.equal(t.sessions.live.get("boardAAA1"), 1);
    assert.equal(t.env.win.__plexusDiagram.mounts()[0].current, "boardAAA1");
  });
});

test("HB-11: three nested boards, back and forward restore each camera", async () => {
  await withEnv({ ...ZOOMED_A, enhanced: ["boardAAA1", "childBBB1", "leafCCC01"] }, async (t) => {
    addNative(t.doc, "boardAAA1");
    t.strings.set("boardAAA1", "{{[[diagram]]:Root}}");
    t.strings.set("childBBB1", "{{[[diagram]]:Middle}}");
    t.strings.set("leafCCC01", "{{[[diagram]]:Leaf}}");
    await t.install();
    t.tick();
    const cam = (x, y, zoom) => () => ({ x, y, zoom });
    t.views[0].viewport = cam(10, 11, 1);
    t.views[0].args.onOpenBoard("childBBB1");
    await settle();
    t.views[1].viewport = cam(20, 21, 1.2);
    t.views[1].args.onOpenBoard("leafCCC01");
    await settle();
    assert.deepEqual(t.views[2].args.crumbs.map((c) => c.uid), ["boardAAA1", "childBBB1", "leafCCC01"]);
    t.views[2].viewport = cam(30, 31, 1.5);
    t.views[2].args.onHistoryBack();
    await settle();
    assert.equal(t.views[3].args.session.uid, "childBBB1");
    assert.deepEqual(t.views[3].args.crumbs.map((c) => c.uid), ["boardAAA1", "childBBB1"]);
    assert.deepEqual(t.views[3].args.initialViewport, { x: 20, y: 21, zoom: 1.2 });
    t.views[3].viewport = cam(20, 21, 1.2);
    t.views[3].args.onHistoryBack();
    await settle();
    assert.equal(t.views[4].args.session.uid, "boardAAA1");
    assert.deepEqual(t.views[4].args.crumbs.map((c) => c.uid), ["boardAAA1"]);
    assert.deepEqual(t.views[4].args.initialViewport, { x: 10, y: 11, zoom: 1 });
    t.views[4].viewport = cam(10, 11, 1);
    t.views[4].args.onHistoryForward();
    await settle();
    assert.equal(t.views[5].args.session.uid, "childBBB1");
    assert.deepEqual(t.views[5].args.initialViewport, { x: 20, y: 21, zoom: 1.2 });
    t.views[5].viewport = cam(20, 21, 1.2);
    t.views[5].args.onHistoryForward();
    await settle();
    assert.equal(t.views[6].args.session.uid, "leafCCC01");
    assert.deepEqual(t.views[6].args.crumbs.map((c) => c.title), ["Root", "Middle", "Leaf"]);
    assert.deepEqual(t.views[6].args.initialViewport, { x: 30, y: 31, zoom: 1.5 });
    t.views[6].viewport = cam(30, 31, 1.5);
    t.views[6].args.onCrumb(1);
    await settle();
    assert.equal(t.views[7].args.session.uid, "childBBB1");
    assert.deepEqual(t.views[7].args.initialViewport, { x: 20, y: 21, zoom: 1.2 });
    t.views[7].viewport = cam(20, 21, 1.2);
    t.views[7].args.onHistoryForward();
    await settle();
    assert.equal(t.views[8].args.session.uid, "leafCCC01");
    assert.deepEqual(t.views[8].args.initialViewport, { x: 30, y: 31, zoom: 1.5 });
    assert.equal(t.writes.createBlock.length + t.writes.openBlock.length, 0);
  });
});

test("HB-11: a board that does not open leaves history empty", async () => {
  await withEnv({ enhanced: ["boardAAA1"] }, async (t) => {
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    t.views[0].args.onOpenBoard("nativeCCC1");
    await settle();
    t.views[0].args.onHistoryBack();
    await settle();
    assert.equal(t.views.length, 1);
    assert.equal(t.views[0].disposed, 0);
    assert.deepEqual(t.writes.openBlock, ["nativeCCC1"]);
  });
});

// N4: the browser's Back and Forward (and a mouse's back button, which is the same event) through in-place boards.
// The fake history delivers popstate a task after back()/forward()/go(), as the browser does.
function n4History(t) {
  const href = `https://roamresearch.com/${t.env.hash}`;
  globalThis.location = { hash: t.env.hash, href };
  const h = {
    entries: [{ state: null }],
    index: 0,
    pushes: 0,
    get state() { return h.entries[h.index].state; },
    pushState(state, _title, url) {
      assert.equal(url, href, "the URL never changes");
      h.pushes += 1;
      h.entries.splice(h.index + 1);
      h.entries.push({ state: structuredClone(state) });
      h.index += 1;
    },
    replaceState(state, _title, url) {
      assert.equal(url, href);
      h.entries[h.index] = { state: structuredClone(state) };
    },
    go(n) {
      const to = h.index + n;
      if (to < 0 || to >= h.entries.length) return;
      h.index = to;
      const state = h.state;
      setImmediate(() => { for (const fn of [...(t.listeners.get("popstate") || [])]) fn({ state }); });
    },
    back() { h.go(-1); },
    forward() { h.go(1); },
  };
  t.env.win.history = h;
  return h;
}
const n4Pos = (h) => h.state?.pxdBoard?.pos ?? null;
// Fix R4: inPlaceHistory is off by default; these tests turn it on.
const N4_ON = { ...ZOOMED_A.settings, "speed-flags": '{"inPlaceHistory":true}' };
const N4_THREE = { ...ZOOMED_A, settings: N4_ON, enhanced: ["boardAAA1", "childBBB1", "leafCCC01"] };
const n4Install = async (t) => {
  addNative(t.doc, "boardAAA1");
  t.strings.set("boardAAA1", "{{[[diagram]]:Root}}");
  t.strings.set("childBBB1", "{{[[diagram]]:Middle}}");
  t.strings.set("leafCCC01", "{{[[diagram]]:Leaf}}");
  await t.install();
  t.tick();
};

test("N4: each in-place open adds a browser entry, and the browser's Back and Forward step through the boards", async () => {
  await withEnv(N4_THREE, async (t) => {
    const h = n4History(t);
    await n4Install(t);
    const cam = (x, y, zoom) => () => ({ x, y, zoom });
    t.views[0].viewport = cam(10, 11, 1);
    t.views[0].args.onOpenBoard("childBBB1");
    await settle();
    assert.equal(h.entries.length, 2);
    assert.deepEqual(h.entries.map((e) => e.state.pxdBoard.pos), [0, 1]);
    t.views[1].viewport = cam(20, 21, 1.2);
    t.views[1].args.onOpenBoard("leafCCC01");
    await settle();
    assert.deepEqual(h.entries.map((e) => e.state.pxdBoard.pos), [0, 1, 2]);
    t.views[2].viewport = cam(30, 31, 1.5);

    h.back();
    await settle(); await settle();
    assert.equal(t.views.length, 4);
    assert.equal(t.views[3].args.session.uid, "childBBB1");
    assert.deepEqual(t.views[3].args.initialViewport, { x: 20, y: 21, zoom: 1.2 });
    assert.equal(h.entries.length, 3, "the browser's Back adds nothing");
    t.views[3].viewport = cam(20, 21, 1.2);

    h.back();
    await settle(); await settle();
    assert.equal(t.views[4].args.session.uid, "boardAAA1");
    assert.deepEqual(t.views[4].args.crumbs.map((c) => c.uid), ["boardAAA1"]);
    assert.deepEqual(t.views[4].args.initialViewport, { x: 10, y: 11, zoom: 1 });
    t.views[4].viewport = cam(10, 11, 1);

    h.forward();
    await settle(); await settle();
    assert.equal(t.views[5].args.session.uid, "childBBB1");
    t.views[5].viewport = cam(20, 21, 1.2);
    // The toolbar's Forward then goes on from there: the stacks match the browser.
    t.views[5].args.onHistoryForward();
    await settle(); await settle();
    assert.equal(t.views[6].args.session.uid, "leafCCC01");
    assert.deepEqual(t.views[6].args.initialViewport, { x: 30, y: 31, zoom: 1.5 });
    assert.equal(n4Pos(h), 2);
    assert.equal(t.writes.createBlock.length + t.writes.openBlock.length, 0, "no Roam navigation, no write");
  });
});

test("N4: a jump of two entries (Back held down, or history.go(-2)) opens the target once and keeps both stacks", async () => {
  await withEnv(N4_THREE, async (t) => {
    const h = n4History(t);
    await n4Install(t);
    t.views[0].args.onOpenBoard("childBBB1");
    await settle();
    t.views[1].args.onOpenBoard("leafCCC01");
    await settle();
    h.go(-2);
    await settle(); await settle();
    assert.equal(t.views.length, 4, "one mount, straight to the root");
    assert.equal(t.views[3].args.session.uid, "boardAAA1");
    t.views[3].args.onHistoryForward();
    await settle(); await settle();
    assert.equal(t.views[4].args.session.uid, "childBBB1", "the next Forward is the middle board");
    t.views[4].args.onHistoryForward();
    await settle(); await settle();
    assert.equal(t.views[5].args.session.uid, "leafCCC01");
  });
});

test("N4: the toolbar's Back moves the browser back too, and that popstate mounts nothing more", async () => {
  await withEnv(N4_THREE, async (t) => {
    const h = n4History(t);
    await n4Install(t);
    t.views[0].args.onOpenBoard("childBBB1");
    await settle();
    t.views[1].args.onHistoryBack();
    await settle();
    assert.equal(t.views[2].args.session.uid, "boardAAA1");
    assert.equal(h.index, 0, "the browser stepped back with it");
    await settle(); await settle();
    assert.equal(t.views.length, 3, "the landing popstate is ours: no second navigation");
    // The browser's Forward now goes to the child again.
    h.forward();
    await settle(); await settle();
    assert.equal(t.views[3].args.session.uid, "childBBB1");
    // A crumb click to the root from the leaf is a push (as before): Back from it returns to the leaf.
    t.views[3].args.onOpenBoard("leafCCC01");
    await settle();
    t.views[4].args.onCrumb(0);
    await settle();
    assert.equal(t.views[5].args.session.uid, "boardAAA1");
    assert.equal(n4Pos(h), 3);
    h.back();
    await settle(); await settle();
    assert.equal(t.views.at(-1).args.session.uid, "leafCCC01");
  });
});

test("N4: a popstate that is not ours is still an ordinary navigation, and inPlaceHistory off leaves history alone", async () => {
  await withEnv({ ...N4_THREE, settings: { ...ZOOMED_A.settings, "speed-flags": '{"inPlaceHistory":false}' } }, async (t) => {
    const h = n4History(t);
    await n4Install(t);
    t.views[0].args.onOpenBoard("childBBB1");
    await settle();
    assert.equal(t.views[1].args.session.uid, "childBBB1");
    assert.equal(h.entries.length, 1);
    assert.equal(h.state, null);
    // An entry from before a reload (another token) does not move the board.
    for (const fn of [...t.listeners.get("popstate")]) fn({ state: { pxdBoard: { t: "old", id: "h1", pos: 0, hash: t.env.hash } } });
    await settle(); await settle();
    assert.equal(t.views.length, 2);
  });
});

// Fix BC must-fix 3 and 4: the browser's own timing. history.back() only queues a traversal: history.state stays on the
// entry being left until the traversal runs, a task later, and then the popstate fires. Traversals queued in one task
// run together in the next one, with no microtask checkpoint between their popstates (the worst case for a jump that
// would plan before it runs).
function n4LazyHistory(t) {
  const h = n4History(t);
  const queued = [];
  let flushing = false;
  h.go = (n) => {
    queued.push(n);
    if (flushing) return;
    flushing = true;
    setImmediate(() => {
      flushing = false;
      for (const step of queued.splice(0)) {
        const to = h.index + step;
        if (to < 0 || to >= h.entries.length) continue;
        h.index = to;
        const state = h.state;
        for (const fn of [...(t.listeners.get("popstate") || [])]) fn({ state });
      }
    });
  };
  h.back = () => h.go(-1);
  h.forward = () => h.go(1);
  return h;
}
const microtasks = async (n = 6) => { for (let i = 0; i < n; i += 1) await new Promise((r) => queueMicrotask(r)); };
const n4Open3 = async (t) => {
  t.views[0].args.onOpenBoard("childBBB1");
  await settle();
  t.views.at(-1).args.onOpenBoard("leafCCC01");
  await settle();
};
const n4Settle = async () => { for (let i = 0; i < 4; i += 1) await settle(); };
const n4Uid = (t) => t.views.at(-1).args.session.uid;

test("Fix BC N4: two quick browser Backs whose popstates arrive together land on the root and keep both stacks", async () => {
  await withEnv(N4_THREE, async (t) => {
    const h = n4LazyHistory(t);
    await n4Install(t);
    await n4Open3(t);
    assert.deepEqual(h.entries.map((e) => e.state.pxdBoard.pos), [0, 1, 2]);
    const before = t.views.length;
    h.back();
    h.back();
    await n4Settle();
    assert.equal(n4Uid(t), "boardAAA1");
    assert.equal(t.views.length, before + 1, "the older jump was dropped: one mount, straight to the root");
    assert.equal(h.index, 0);
    t.views.at(-1).args.onHistoryForward();
    await n4Settle();
    assert.equal(n4Uid(t), "childBBB1", "Forward goes to the middle board, not past it");
    t.views.at(-1).args.onHistoryForward();
    await n4Settle();
    assert.equal(n4Uid(t), "leafCCC01");
    assert.equal(n4Pos(h), 2, "the browser follows");
  });
});

test("Fix BC N4: two quick toolbar Backs before the first popstate land on the root without bouncing forward", async () => {
  await withEnv(N4_THREE, async (t) => {
    const h = n4LazyHistory(t);
    await n4Install(t);
    await n4Open3(t);
    t.views.at(-1).args.onHistoryBack();
    await microtasks();
    assert.equal(n4Uid(t), "childBBB1");
    assert.equal(h.index, 2, "the browser has not moved yet");
    t.views.at(-1).args.onHistoryBack();
    await microtasks();
    assert.equal(n4Uid(t), "boardAAA1");
    const views = t.views.length;
    await n4Settle();
    assert.equal(t.views.length, views, "both landings are the toolbar's: no bounce back to the middle board");
    assert.equal(n4Uid(t), "boardAAA1");
    assert.equal(h.index, 0, "the browser took both steps");
    assert.deepEqual(h.entries.map((e) => e.state.pxdBoard.pos), [0, 1, 2], "no entry was re-stamped with a wrong position");
    h.forward();
    await n4Settle();
    assert.equal(n4Uid(t), "childBBB1", "the browser's Forward goes to the middle board");
    h.forward();
    await n4Settle();
    assert.equal(n4Uid(t), "leafCCC01");
  });
});

test("Fix BC N4: a browser Back and a toolbar Back in either order before the popstates take two steps in all", async () => {
  for (const order of ["browser-first", "toolbar-first"]) {
    await withEnv(N4_THREE, async (t) => {
      const h = n4LazyHistory(t);
      await n4Install(t);
      await n4Open3(t);
      if (order === "browser-first") {
        h.back();
        t.views.at(-1).args.onHistoryBack();
      } else {
        t.views.at(-1).args.onHistoryBack();
        await microtasks();
        h.back();
      }
      await n4Settle();
      assert.equal(n4Uid(t), "boardAAA1", order);
      assert.equal(h.index, 0, order);
      t.views.at(-1).args.onHistoryForward();
      await n4Settle();
      assert.equal(n4Uid(t), "childBBB1", `${order}: Forward goes to the middle board`);
      t.views.at(-1).args.onHistoryForward();
      await n4Settle();
      assert.equal(n4Uid(t), "leafCCC01", order);
      assert.equal(n4Pos(h), 2, order);
    });
  }
});

test("Fix BC N4: an in-place entry from before a reload on the same hash is not a navigation", async () => {
  await withEnv({ enhanced: ["boardAAA1"], hash: "#/app/Svy/page/boardAAA1" }, async (t) => {
    n4History(t);
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    assert.equal(t.views[0].args.fullscreen, true, "a zoomed board opens full screen");
    t.views[0].args.onRequestFullscreen(false);
    assert.deepEqual(t.views[0].fullscreen, [false], "the user took it out of full screen");
    for (const fn of [...t.listeners.get("popstate")]) fn({ state: { pxdBoard: { t: "old", id: "m1", pos: 0, hash: t.env.hash } } });
    await n4Settle();
    assert.deepEqual(t.views[0].fullscreen, [false], "Back onto an entry from before a reload does not force full screen again");
    assert.equal(t.views.length, 1);
  });
});

test("Fix BC N4: a nested board deleted under the view steps up as a Back, and the browser's entries follow", async () => {
  await withEnv(N4_THREE, async (t) => {
    const h = n4History(t);
    await n4Install(t);
    await n4Open3(t);
    assert.equal(n4Pos(h), 2);
    t.views.at(-1).args.session.emitGone();
    await n4Settle();
    assert.equal(n4Uid(t), "childBBB1", "up to the middle board");
    assert.equal(n4Pos(h), 1, "the browser is on the middle board's entry");
    t.views.at(-1).args.onHistoryBack();
    await n4Settle();
    assert.equal(n4Uid(t), "boardAAA1", "one Back reaches the root: the middle board is not on the back stack twice");
    assert.equal(n4Pos(h), 0);
    t.views.at(-1).args.onHistoryForward();
    await n4Settle();
    assert.equal(n4Uid(t), "childBBB1");
    const views = t.views.length;
    t.views.at(-1).args.onHistoryForward();
    await n4Settle();
    assert.equal(t.views.length, views, "the deleted board is no forward entry");
  });
});

test("Fix BC must-fix 7: inside a zoomed root, the finder marks the nested board and opening the root steps back to it", async () => {
  await withEnv(N4_THREE, async (t) => {
    await n4Install(t);
    const shell = t.env.win.__plexusDiagram.atlas();
    assert.equal(shell.onScreen(), "boardAAA1");
    t.views[0].args.onOpenBoard("childBBB1");
    await settle();
    assert.equal(n4Uid(t), "childBBB1");
    assert.equal(shell.onScreen(), "childBBB1", "the board on screen is the nested one, not the root in the URL");
    const views = t.views.length;
    shell.openTile("childBBB1");
    await n4Settle();
    assert.equal(t.views.length, views, "the board on screen opens nothing");
    shell.openTile("boardAAA1");
    await n4Settle();
    assert.equal(n4Uid(t), "boardAAA1", "back to the root, in place");
    assert.deepEqual(t.writes.openBlock, [], "no route to the page already on screen");
    t.views.at(-1).args.onHistoryForward();
    await n4Settle();
    assert.equal(n4Uid(t), "childBBB1", "it was a step like a crumb click (here a Back): Forward returns to the nested board");
  });
});

test("Fix BC should-fix 8: a renamed board's new name reaches the trail of a board nested under it, and its history", async () => {
  await withEnv(N4_THREE, async (t) => {
    await n4Install(t);
    t.views[0].args.onOpenBoard("childBBB1");
    await settle();
    const view = t.views.at(-1);
    const painted = [];
    view.setCrumbs = (list) => painted.push(list.map((c) => c.title));
    view.args.onRenamedBoard("boardAAA1", "Renamed root");
    assert.deepEqual(painted.at(-1)?.[0], "Renamed root", "the nested board's crumb shows the new name");
    const n = painted.length;
    view.args.onRenamedBoard("boardAAA1", "Renamed root");
    assert.equal(painted.length, n, "the same name repaints nothing");
    view.args.onHistoryBack();
    await settle();
    assert.equal(t.views.at(-1).args.crumbs.at(-1).title, "Renamed root", "Back carries the new name");
  });
});

// Fix R3 must-fix 1: Roam navigation away and back. The browser model: Roam's link push (no board state) and the Back
// that returns (popstate onto our entry, then hashchange), then the page renders the diagram again.
function n4Leave(t, h) {
  h.entries.splice(h.index + 1);
  h.entries.push({ state: null });
  h.index += 1;
  t.setHash("#/app/Svy/page/elsewhere");
  for (const node of t.doc.querySelectorAll(".rm-diagram")) node.remove();
  t.tick();
}
function n4Return(t, h, steps = 1) {
  const board = "#/app/Svy/page/boardAAA1";
  for (let i = 0; i < steps; i += 1) {
    h.index -= 1;
    globalThis.location = { hash: board, href: `https://roamresearch.com/${board}` };
    const state = h.state;
    for (const fn of [...(t.listeners.get("popstate") || [])]) fn({ state });
  }
  t.setHash(board);
  globalThis.location = { hash: board, href: `https://roamresearch.com/${board}` };
  addNative(t.doc, "boardAAA1");
  t.tick();
}

test("Fix R3 must-fix 1: a kept board coming back keeps its in-place history: toolbar and browser Back step through it", async () => {
  for (const how of ["toolbar", "browser"]) {
    await withEnv(N4_THREE, async (t) => {
      const h = n4History(t);
      await n4Install(t);
      t.views[0].args.onOpenBoard("childBBB1");
      await settle();
      assert.deepEqual(h.entries.map((e) => e.state.pxdBoard.pos), [0, 1]);
      const shown = t.views.at(-1);
      poolView(shown, t.doc);
      n4Leave(t, h);
      n4Return(t, h);
      await n4Settle();
      assert.equal(t.env.win.__plexusDiagram.mounts()[0].current, "childBBB1", `${how}: the kept nested board is back`);
      assert.equal(n4Pos(h), 1);
      if (how === "toolbar") shown.args.onHistoryBack();
      else h.back();
      await n4Settle();
      assert.equal(t.env.win.__plexusDiagram.mounts()[0].current, "boardAAA1", `${how}: Back reaches the root`);
      assert.equal(h.index, 0, how);
      h.forward();
      await n4Settle();
      assert.equal(t.env.win.__plexusDiagram.mounts()[0].current, "childBBB1", `${how}: Forward is the nested board again`);
    });
  }
});

test("Fix R3 must-fix 1: two Backs while the page comes back: the returning board follows the entry the browser is on", async () => {
  await withEnv(N4_THREE, async (t) => {
    const h = n4History(t);
    await n4Install(t);
    t.views[0].args.onOpenBoard("childBBB1");
    await settle();
    poolView(t.views.at(-1), t.doc);
    n4Leave(t, h);
    n4Return(t, h, 2);
    await n4Settle();
    assert.equal(h.index, 0);
    assert.equal(t.env.win.__plexusDiagram.mounts()[0].current, "boardAAA1", "the browser is on the root's entry");
    t.views.at(-1).args.onHistoryForward();
    await n4Settle();
    assert.equal(t.env.win.__plexusDiagram.mounts()[0].current, "childBBB1");
    assert.equal(n4Pos(h), 1);
  });
});

test("Fix R3 must-fix 1: an entry of this page load that no mount claims is not a navigation (no forced full screen)", async () => {
  await withEnv({ enhanced: ["boardAAA1", "childBBB1"], hash: "#/app/Svy/page/boardAAA1", settings: { "speed-flags": '{"inPlaceHistory":true}' } }, async (t) => {
    const h = n4History(t);
    addNative(t.doc, "boardAAA1");
    t.strings.set("boardAAA1", "{{[[diagram]]:Root}}");
    t.strings.set("childBBB1", "{{[[diagram]]:Middle}}");
    await t.install();
    t.tick();
    t.views[0].args.onOpenBoard("childBBB1");
    await settle();
    const token = h.state.pxdBoard.t;
    const view = t.views.at(-1);
    view.args.onRequestFullscreen(false);
    const before = view.fullscreen.length;
    for (const fn of [...t.listeners.get("popstate")]) fn({ state: { pxdBoard: { t: token, id: "m99", pos: 0, low: 0, hash: t.env.hash } } });
    await n4Settle();
    assert.equal(view.fullscreen.length, before, "no full screen forced again");
  });
});

test("Fix R3 must-fix 2: opening an ancestor from the open Atlas steps in place, and the browser's entries follow once it closes", async () => {
  for (const make of [n4History, n4LazyHistory]) {
    await withEnv(N4_THREE, async (t) => {
      const h = make(t);
      t.env.win.location = globalThis.location;
      await n4Install(t);
      const shell = t.env.win.__plexusDiagram.atlas();
      t.views[0].args.onOpenBoard("childBBB1");
      await settle();
      shell.open();
      assert.ok(h.state?.pxdAtlas, `${make.name}: the Atlas has its entry`);
      shell.openTile("boardAAA1");
      await n4Settle();
      assert.equal(n4Uid(t), "boardAAA1", make.name);
      assert.equal(h.index, 0, `${make.name}: the browser is on the root's entry`);
      assert.equal(n4Pos(h), 0);
      h.forward();
      await n4Settle();
      assert.equal(n4Uid(t), "childBBB1", `${make.name}: the browser's Forward is the nested board`);
      h.back();
      await n4Settle();
      assert.equal(n4Uid(t), "boardAAA1", make.name);
    });
  }
});

test("Fix R3 must-fix 2: three levels, the Atlas, then the root: Back from the root is the leaf, nothing skipped", async () => {
  await withEnv(N4_THREE, async (t) => {
    const h = n4LazyHistory(t);
    t.env.win.location = globalThis.location;
    await n4Install(t);
    await n4Open3(t);
    const shell = t.env.win.__plexusDiagram.atlas();
    shell.open();
    shell.openTile("boardAAA1");
    await n4Settle();
    assert.equal(n4Uid(t), "boardAAA1");
    assert.equal(n4Pos(h), 3, "the root is a new visit on top of the leaf, as a crumb click is");
    assert.ok(!h.entries.some((e) => e.state?.pxdAtlas), "the Atlas entry is gone");
    h.back();
    await n4Settle();
    assert.equal(n4Uid(t), "leafCCC01");
    h.back();
    await n4Settle();
    assert.equal(n4Uid(t), "childBBB1");
  });
});

test("N4: a board in the right sidebar never touches the browser history", async () => {
  await withEnv({ enhanced: ["boardAAA1", "childBBB1"] }, async (t) => {
    const h = n4History(t);
    const side = t.doc.createElement("div");
    side.id = "right-sidebar";
    t.doc.app.append(side);
    addNative(t.doc, "boardAAA1", { parent: side });
    await t.install();
    t.tick();
    t.views[0].args.onOpenBoard("childBBB1");
    await settle();
    assert.equal(t.views[1].args.session.uid, "childBBB1");
    assert.equal(h.entries.length, 1);
    assert.equal(h.state, null);
  });
});

test("F5 opening a child that is not enhanced hands it to Roam and never enhances it", async () => {
  await withEnv({ enhanced: ["boardAAA1"] }, async (t) => {
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    t.views[0].args.onOpenBoard("nativeCCC1");
    await settle();
    assert.deepEqual(t.writes.openBlock, ["nativeCCC1"]);
    assert.equal(t.views.length, 1);
    assert.equal(t.views[0].disposed, 0);
    assert.equal(t.sessions.acquired, 1);
    assert.equal(t.sessions.enhance, 0);
    assert.equal(t.writes.createBlock.length, 0);
  });
});

test("F5 opening a child whose board cannot be loaded releases it and stays put", async () => {
  await withEnv({ ...ZOOMED_A, enhanced: ["boardAAA1", "ghostDDD1"] }, async (t) => {
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.env.ghost = new Set(["ghostDDD1"]);
    t.tick();
    t.views[0].args.onOpenBoard("ghostDDD1");
    await settle();
    assert.equal(t.views.length, 1);
    assert.equal(t.views[0].disposed, 0, "still showing the previous board");
    assert.equal(t.sessions.live.get("ghostDDD1"), 0, "the failed acquire was released");
    assert.equal(t.sessions.live.get("boardAAA1"), 1);
    assert.equal(t.env.win.__plexusDiagram.mounts()[0].current, "boardAAA1");
  });
});

test("F5 a zoomed nested board seeds its breadcrumbs root-first from the diagram ancestors", async () => {
  await withEnv({ enhanced: ["childBBB1"] }, async (t) => {
    t.env.ancestors = {
      childBBB1: {
        ":block/uid": "childBBB1",
        ":block/parents": [
          { ":block/uid": "pageBlk01", ":block/string": "just a bullet", ":block/parents": [{ ":db/id": 1 }] },
          { ":block/uid": "midMMM001", ":block/string": "{{[[diagram]]:Middle}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/parents": [{ ":db/id": 1 }, { ":db/id": 2 }] },
          { ":block/uid": "boardAAA1", ":block/string": "{{[[diagram]]:Root}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/parents": [{ ":db/id": 1 }] },
          { ":block/uid": "nativeNN01", ":block/string": "{{[[diagram]]:Native}}", ":block/props": {}, ":block/parents": [] },
        ],
      },
    };
    t.strings.set("childBBB1", "{{[[diagram]]}}");
    addNative(t.doc, "childBBB1");
    await t.install();
    t.tick();
    assert.deepEqual(t.views[0].args.crumbs, [
      { uid: "boardAAA1", title: "Root" },
      { uid: "midMMM001", title: "Middle" },
      { uid: "childBBB1", title: "Untitled board" },
    ]);
    assert.equal(t.views[0].args.routeUid, "childBBB1");
    assert.equal(t.views[0].args.session.uid, "childBBB1");
    // clicking the root crumb navigates in place; the route board stays the mount's uid
    t.props.set("boardAAA1", { ":plexus": { ":v": 2 } });
    t.views[0].args.onCrumb(0);
    await settle();
    assert.equal(t.views[1].args.session.uid, "boardAAA1");
    assert.equal(t.views[1].args.routeUid, "childBBB1");
    assert.deepEqual(t.views[1].args.crumbs.map((c) => c.uid), ["boardAAA1"]);
  });
});

test("F5 opening a board from the trail keeps the five-deep ancestor path", async () => {
  await withEnv({ enhanced: ["boardAAA1", "leafEEE01"] }, async (t) => {
    const chain = [
      ["boardAAA1", "Root", 1],
      ["midBBB001", "Two", 2],
      ["midCCC001", "Three", 3],
      ["midDDD001", "Four", 4],
    ];
    t.env.ancestors = {
      leafEEE01: {
        ":block/uid": "leafEEE01",
        ":block/parents": [
          ...chain.map(([uid, title, depth]) => ({
            ":block/uid": uid,
            ":block/string": `{{[[diagram]]:${title}}}`,
            ":block/props": { ":plexus": { ":v": 2 } },
            ":block/parents": Array.from({ length: depth }, (_, i) => ({ ":db/id": i + 1 })),
          })),
          { ":block/uid": "nativeNN01", ":block/string": "{{[[diagram]]:Native}}", ":block/props": {}, ":block/parents": [] },
          { ":block/uid": "pageBlk01", ":block/string": "just a bullet", ":block/parents": [{ ":db/id": 1 }] },
        ],
      },
    };
    t.strings.set("boardAAA1", "{{[[diagram]]:Root}}");
    t.strings.set("leafEEE01", "{{[[diagram]]:Leaf}}");
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    const titles = ["Root", "Two", "Three", "Four", "Leaf"];
    t.views[0].args.onSelectTab("leafEEE01");
    await settle();
    assert.deepEqual(t.views.at(-1).args.crumbs.map((c) => c.title), titles);
    assert.equal(t.views.at(-1).args.session.uid, "leafEEE01");
    t.views.at(-1).args.onCrumb(0);
    await settle();
    assert.deepEqual(t.views.at(-1).args.crumbs.map((c) => c.uid), ["boardAAA1"]);
    delete t.env.ancestors.leafEEE01;
    t.views.at(-1).args.onHistoryForward();
    await settle();
    assert.deepEqual(t.views.at(-1).args.crumbs.map((c) => c.title), titles, "history restores the path without another pull");
    t.views.at(-1).args.onCrumb(0);
    await settle();
    t.views.at(-1).args.onSelectTab("leafEEE01");
    await settle();
    assert.deepEqual(t.views.at(-1).args.crumbs.map((c) => c.title), titles, "the parent pull is cached per board");
  });
});

function chainPull(self, chain) {
  return {
    ":block/uid": self,
    ":block/parents": chain.map(([uid, title, depth]) => ({
      ":block/uid": uid,
      ":block/string": `{{[[diagram]]:${title}}}`,
      ":block/props": { ":plexus": { ":v": 2 } },
      ":block/parents": Array.from({ length: depth }, (_, i) => ({ ":db/id": i + 1 })),
    })),
  };
}

function remountDiagram(t, uid) {
  for (const node of t.doc.querySelectorAll(".rm-diagram")) node.remove();
  t.tick();
  addNative(t.doc, uid);
  t.tick();
}

// Five boards, zoomed on the leaf. Crumb index 1 is Board 2, the same index the overflow menu passes.
const FIVE = [
  ["boardAAA1", "Board 1", 1],
  ["midBBB001", "Board 2", 2],
  ["midCCC001", "Board 3", 3],
  ["midDDD001", "Board 4", 4],
];
const FIVE_TITLES = ["Board 1", "Board 2", "Board 3", "Board 4", "Board 5"];

function fiveBoards(t, nav = {}) {
  t.env.ancestors = { leafEEE01: chainPull("leafEEE01", FIVE) };
  for (const [uid, title] of FIVE) t.strings.set(uid, `{{[[diagram]]:${title}}}`);
  t.strings.set("leafEEE01", "{{[[diagram]]:Board 5}}");
  t.host.api.ui.mainWindow = {
    openBlock(arg) { nav.openBlock?.(arg); },
    openPage(arg) { nav.openPage?.(arg); },
  };
  addNative(t.doc, "leafEEE01");
}

function poolView(view, doc) {
  view.suspend = () => {};
  view.root = doc.createElement("div");
}

test("F5 an external openBlock of the zoomed board replaces the crumb view with the full path", async () => {
  await withEnv({ enhanced: ["boardAAA1", "midBBB001", "midCCC001", "midDDD001", "leafEEE01"] }, async (t) => {
    fiveBoards(t);
    await t.install();
    t.tick();
    assert.deepEqual(t.views[0].args.crumbs.map((c) => c.title), FIVE_TITLES);
    t.views[0].args.onCrumb(1);
    await settle();
    assert.equal(t.env.win.__plexusDiagram.mounts()[0].current, "midBBB001");
    assert.deepEqual(t.views.at(-1).args.crumbs.map((c) => c.uid), ["boardAAA1", "midBBB001"]);
    assert.equal(t.writes.openBlock.length, 0, "a crumb click stays in place");
    t.host.api.ui.mainWindow.openBlock({ block: { uid: "leafEEE01" } });
    await settle();
    const shown = t.env.win.__plexusDiagram.mounts()[0];
    assert.equal(shown.uid, "leafEEE01");
    assert.equal(shown.current, "leafEEE01");
    assert.deepEqual(t.views.at(-1).args.crumbs.map((c) => c.title), FIVE_TITLES);
    assert.equal(t.writes.openBlock.length, 0, "the page called roamAlphaAPI, not the host stub");
  });
});

test("F5 an external openBlock wins when Roam replaces the zoomed block before the view can follow", async () => {
  await withEnv({ enhanced: ["boardAAA1", "midBBB001", "midCCC001", "midDDD001", "leafEEE01"] }, async (t) => {
    let replace = false;
    fiveBoards(t, {
      openBlock() {
        if (!replace) return;
        for (const node of t.doc.querySelectorAll(".rm-diagram")) node.remove();
      },
    });
    await t.install();
    t.tick();
    t.views[0].args.onCrumb(1);
    await settle();
    poolView(t.views.at(-1), t.doc);
    remountDiagram(t, "leafEEE01");
    assert.equal(t.env.win.__plexusDiagram.mounts()[0].current, "midBBB001", "leaving and returning keeps the in-place board");
    replace = true;
    t.host.api.ui.mainWindow.openBlock({ block: { uid: "leafEEE01" } });
    t.tick();
    addNative(t.doc, "leafEEE01");
    t.tick();
    await settle();
    assert.equal(t.env.win.__plexusDiagram.mounts()[0].current, "leafEEE01");
    assert.deepEqual(t.views.at(-1).args.crumbs.map((c) => c.title), FIVE_TITLES);
  });
});

test("F5 a parent pull that is not the block is not cached, so the next open still finds the path", async () => {
  await withEnv({ enhanced: ["leafEEE01"] }, async (t) => {
    const chain = [
      ["boardAAA1", "Root", 1],
      ["midBBB001", "Two", 2],
      ["midCCC001", "Three", 3],
      ["midDDD001", "Four", 4],
    ];
    const titles = ["Root", "Two", "Three", "Four", "Leaf"];
    t.env.ancestors = { leafEEE01: {} };
    t.strings.set("leafEEE01", "{{[[diagram]]:Leaf}}");
    addNative(t.doc, "leafEEE01");
    await t.install();
    t.tick();
    assert.deepEqual(t.views[0].args.crumbs.map((c) => c.uid), ["leafEEE01"]);
    t.env.ancestors.leafEEE01 = chainPull("leafEEE01", chain);
    remountDiagram(t, "leafEEE01");
    assert.deepEqual(t.views.at(-1).args.crumbs.map((c) => c.title), titles, "an empty pull must not stick");
  });
});

test("F5 a diagram ancestor whose props have not loaded is not cached as a top-level board", async () => {
  await withEnv({ enhanced: ["leafEEE01"] }, async (t) => {
    t.env.ancestors = {
      leafEEE01: {
        ":block/uid": "leafEEE01",
        ":block/parents": [
          { ":block/uid": "boardAAA1", ":block/string": "{{[[diagram]]:Root}}", ":block/parents": [{ ":db/id": 1 }] },
        ],
      },
    };
    t.strings.set("leafEEE01", "{{[[diagram]]:Leaf}}");
    addNative(t.doc, "leafEEE01");
    await t.install();
    t.tick();
    assert.deepEqual(t.views[0].args.crumbs.map((c) => c.uid), ["leafEEE01"]);
    t.env.ancestors.leafEEE01[":block/parents"][0][":block/props"] = { ":plexus": { ":v": 2 } };
    remountDiagram(t, "leafEEE01");
    assert.deepEqual(t.views.at(-1).args.crumbs.map((c) => c.title), ["Root", "Leaf"]);
  });
});

test("F5 moving a board drops the cached path on the next open", async () => {
  await withEnv({ enhanced: ["leafEEE01"] }, async (t) => {
    const before = [
      ["boardAAA1", "Root", 1],
      ["midBBB001", "Two", 2],
    ];
    const after = [["otherZZ01", "Other", 1]];
    t.env.ancestors = { leafEEE01: chainPull("leafEEE01", before) };
    t.strings.set("leafEEE01", "{{[[diagram]]:Leaf}}");
    addNative(t.doc, "leafEEE01");
    await t.install();
    t.tick();
    assert.deepEqual(t.views[0].args.crumbs.map((c) => c.title), ["Root", "Two", "Leaf"]);
    t.env.ancestors.leafEEE01 = chainPull("leafEEE01", after);
    t.sessions.made.find((s) => s.uid === "leafEEE01").emitChange({ structural: true });
    remountDiagram(t, "leafEEE01");
    assert.deepEqual(t.views.at(-1).args.crumbs.map((c) => c.title), ["Other", "Leaf"], "a reparent is not the old chain");
    t.env.ancestors.leafEEE01 = chainPull("leafEEE01", before);
    t.setHash("#/app/Svy/page/other0001");
    remountDiagram(t, "leafEEE01");
    assert.deepEqual(t.views.at(-1).args.crumbs.map((c) => c.title), ["Root", "Two", "Leaf"], "a route change reads the path again");
  });
});

test("F5 a native diagram nested inside a hidden native or our overlay is not mounted", async () => {
  await withEnv({ enhanced: ["boardAAA1", "innerNNN1"] }, async (t) => {
    const { native } = addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    const inner = addNative(t.doc, "innerNNN1", { parent: native });
    inner.native.parentElement.closestMap[".pxd-native-hidden, .pxd-root"] = native;
    t.tick();
    t.tick();
    assert.equal(t.views.length, 1);
    assert.equal(t.sessions.live.get("innerNNN1"), undefined);
  });
});

test("F5 unmount after navigation releases the current session exactly once", async () => {
  await withEnv({ ...ZOOMED_A, enhanced: ["boardAAA1", "childBBB1"] }, async (t) => {
    const { native } = addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    t.views[0].args.onOpenBoard("childBBB1");
    await settle();
    native.remove();
    t.tick();
    assert.equal(t.views[1].disposed, 1);
    assert.equal(t.sessions.acquired, 2);
    assert.equal(t.sessions.released, 2);
    assert.equal(t.sessions.live.get("childBBB1"), 0);
    assert.deepEqual(t.env.win.__plexusDiagram.mounts(), []);
    t.views[1].args.onCrumb(0);
    await settle();
    assert.equal(t.views.length, 2, "a stale view cannot navigate a removed mount");
  });
});

test("F5 dispose while nested tears down the current view and session", async () => {
  const t = setup({ ...ZOOMED_A, enhanced: ["boardAAA1", "childBBB1"] });
  try {
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    t.views[0].args.onOpenBoard("childBBB1");
    await settle();
    await t.lifecycle.dispose();
    assert.equal(t.views[1].disposed, 1);
    assert.equal(t.sessions.released, t.sessions.acquired);
    t.views[1].args.onCrumb(0);
    await settle();
    assert.equal(t.views.length, 2, "nothing mounts after teardown");
  } finally {
    t.restore();
  }
});

test("F5 a settings remount keeps the in-place navigation stack", async () => {
  const { createSettingsPanel } = await import("../src/settings.js");
  await withEnv({ ...ZOOMED_A, enhanced: ["boardAAA1", "childBBB1"] }, async (t) => {
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    t.views[0].args.onOpenBoard("childBBB1");
    await settle();
    const rows = Object.fromEntries(createSettingsPanel().settings.map((row) => [row.id, row]));
    rows.wheel.action.onChange("zoom");
    const last = t.views.at(-1);
    assert.equal(last.args.session.uid, "childBBB1");
    assert.deepEqual(last.args.crumbs.map((c) => c.uid), ["boardAAA1", "childBBB1"]);
    assert.equal(last.args.routeUid, "boardAAA1");
    assert.equal(t.sessions.released, t.sessions.acquired - 1);
  });
});

test("F5 a nested board that loses its marker pops one level; the route board falls back to native", async () => {
  await withEnv({ ...ZOOMED_A, enhanced: ["boardAAA1", "childBBB1"] }, async (t) => {
    const { native } = addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    t.views[0].args.onOpenBoard("childBBB1");
    await settle();
    const child = t.sessions.made.find((s) => s.uid === "childBBB1");
    const root = t.sessions.made.find((s) => s.uid === "boardAAA1");
    assert.equal(root.handlerCount(), 0, "the old session is no longer watched");
    assert.equal(child.handlerCount(), 1);
    child.board.enhanced = false;
    child.emitChange();
    await settle();
    assert.equal(t.env.win.__plexusDiagram.mounts()[0].current, "boardAAA1", "popped back to the parent board");
    assert.ok(native.classList.contains("pxd-native-hidden"), "still enhanced at the route board");
    const rootAgain = t.sessions.made.filter((s) => s.uid === "boardAAA1").at(-1);
    rootAgain.board.enhanced = false;
    rootAgain.emitChange();
    assert.ok(!native.classList.contains("pxd-native-hidden"), "the route board itself restores the native diagram");
    assert.deepEqual(t.env.win.__plexusDiagram.mounts(), []);
  });
});

test("F5 a 0.6 board mounted under an already migrated ancestor still imports", async () => {
  await withEnv({ enhanced: [], legacy: [{ uid: "legacyLL01", migrated: false }], hash: "#/app/Svy" }, async (t) => {
    t.env.ancestors = {
      legacyLL01: {
        ":block/uid": "legacyLL01",
        ":block/parents": [
          { ":block/uid": "boardAAA1", ":block/string": "{{[[diagram]]:Root}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/parents": [{ ":db/id": 1 }] },
        ],
      },
    };
    addNative(t.doc, "legacyLL01");
    await t.install();
    t.tick();
    await settle();
    assert.equal(t.views[0].args.crumbs.length, 2);
    assert.equal(t.sessions.enhance, 1);
  });
});

test("F5 a nested board whose block disappears pops to the parent; a vanished route board unmounts", async () => {
  await withEnv({ ...ZOOMED_A, enhanced: ["boardAAA1", "childBBB1"] }, async (t) => {
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    t.views[0].args.onOpenBoard("childBBB1");
    await settle();
    const child = t.sessions.made.find((s) => s.uid === "childBBB1");
    child.emitGone();
    await settle();
    assert.equal(t.env.win.__plexusDiagram.mounts()[0].current, "boardAAA1");
    const root = t.sessions.made.filter((s) => s.uid === "boardAAA1").at(-1);
    root.emitGone();
    assert.deepEqual(t.env.win.__plexusDiagram.mounts(), []);
  });
});

// ---- 1.1: nested boards inside an enhanced board's rendered children ------------------------------------

test("1.1 a nested enhanced diagram inside the root's outline is not mounted", async () => {
  await withEnv({ enhanced: ["boardAAA1", "childBBB1"] }, async (t) => {
    t.strings.set("boardAAA1", "{{[[diagram]]}}");
    t.strings.set("childBBB1", "{{[[diagram]]:Untitled board}}");
    const root = addBoardBlock(t.doc, "boardAAA1");
    const nested = addOutlineBoard(t.doc, "childBBB1", root);
    await t.install();
    t.tick();
    t.tick();
    assert.equal(t.views.length, 1);
    assert.equal(t.views[0].args.session.uid, "boardAAA1");
    assert.equal(t.sessions.live.get("childBBB1"), undefined);
    assert.ok(!nested.native.classList.contains("pxd-native-hidden"));
    assert.ok(nested.native.classList.contains("pxd-outline-native"), "outline copy is exempted from the pre-paint guard");
    assert.ok(nested.panel.classList.contains("pxd-outline-native"));
    assert.deepEqual(t.env.win.__plexusDiagram.mounts().map((m) => m.uid), ["boardAAA1"]);
    assert.match(t.doc.getElementById(PREPAINT_STYLE_ID).textContent, /not\(\.pxd-outline-native\)/);
  });
});

test("1.1 a nested board that mounted before its parent is unmounted when the parent mounts", async () => {
  await withEnv({ enhanced: ["boardAAA1", "childBBB1"] }, async (t) => {
    t.strings.set("boardAAA1", "{{[[diagram]]}}");
    t.strings.set("childBBB1", "{{[[diagram]]:Untitled board}}");
    // The parent's block input has not rendered yet, so the child looks like a root.
    const root = addBlock(t.doc, "boardAAA1", { input: false });
    const nested = addOutlineBoard(t.doc, "childBBB1", root);
    await t.install();
    t.tick();
    assert.deepEqual(t.env.win.__plexusDiagram.mounts().map((m) => m.uid), ["childBBB1"]);
    const inputEl = t.doc.createElement("div");
    inputEl.id = "block-input-w-body-outline-boardAAA1";
    root.main.append(inputEl);
    const { native } = addNative(t.doc, "boardAAA1", { parent: root.main });
    native.closestMap[".roam-block-container"] = root.container;
    t.tick();
    assert.deepEqual(t.env.win.__plexusDiagram.mounts().map((m) => m.uid), ["boardAAA1"]);
    assert.equal(t.sessions.live.get("childBBB1"), 0, "the nested session was released");
    assert.equal(t.views[0].disposed, 1);
    assert.ok(!nested.native.classList.contains("pxd-native-hidden"));
    t.tick();
    assert.equal(t.views.length, 2, "and it does not mount again");
  });
});

test("1.1 a nested board with no enhanced ancestor container (zoomed or sidebar root) still mounts", async () => {
  await withEnv({ enhanced: ["childBBB1"] }, async (t) => {
    t.strings.set("childBBB1", "{{[[diagram]]:Untitled board}}");
    t.strings.set("boardAAA1", "{{[[diagram]]}}");
    // Roots render the block on its own, and a non-enhanced diagram ancestor never blocks a mount.
    const zoomed = addBoardBlock(t.doc, "childBBB1");
    const plainAncestor = addBlock(t.doc, "plainPP01");
    const inSidebar = addOutlineBoard(t.doc, "childBBB1", plainAncestor);
    await t.install();
    t.tick();
    assert.equal(t.views.length, 2);
    assert.ok(zoomed.native.classList.contains("pxd-native-hidden"));
    assert.ok(inSidebar.native.classList.contains("pxd-native-hidden"));
  });
});

// ---- 1.1: collapse the board block instead of hiding its outline -------------------------------------

const collapseKeys = (t) => [...t.storageMap.keys()].filter((k) => k.startsWith("plexus-diagram:collapsed:"));
const openBoard = (t, uid = "boardAAA1", state = { ":block/open": true, ":block/children": [{ ":block/uid": "cardCCC01" }] }) => {
  t.strings.set(uid, "{{[[diagram]]}}");
  t.env.openState = { ...(t.env.openState || {}), [uid]: state };
  return addBoardBlock(t.doc, uid);
};

test("1.1 the first mount of an open enhanced board with children collapses it once and sets the key first", async () => {
  await withEnv({ enhanced: ["boardAAA1"], hash: "#/app/Svy" }, async (t) => {
    const block = openBoard(t);
    const order = [];
    const setItem = t.storage.setItem;
    t.storage.setItem = (k, v) => { if (k.startsWith("plexus-diagram:collapsed:")) order.push("key"); setItem(k, v); };
    const setOpen = t.host.setOpen;
    t.host.setOpen = async (uid, open) => { order.push("open"); return setOpen(uid, open); };
    await t.install();
    t.tick();
    await settle();
    assert.deepEqual(t.writes.setOpen, [["boardAAA1", false]]);
    assert.deepEqual(order, ["key", "open"]);
    assert.deepEqual(collapseKeys(t), ["plexus-diagram:collapsed:Svy:boardAAA1"]);
    // Remount: the user may have expanded it on purpose, so nothing is written again.
    block.native.remove();
    t.tick();
    assert.deepEqual(t.env.win.__plexusDiagram.mounts(), []);
    addNative(t.doc, "boardAAA1", { parent: block.main });
    t.tick();
    await settle();
    assert.equal(t.views.length, 2);
    assert.equal(t.writes.setOpen.length, 1);
  });
});

test("1.1 an empty open board is collapsed too; an already-collapsed one is never written but records the key", async () => {
  await withEnv({ enhanced: ["boardAAA1", "boardBBB1"], hash: "#/app/Svy" }, async (t) => {
    openBoard(t, "boardAAA1", { ":block/open": true, ":block/children": [] });
    openBoard(t, "boardBBB1", { ":block/open": false, ":block/children": [{ ":block/uid": "x" }] });
    await t.install();
    t.tick();
    await settle();
    assert.equal(t.views.length, 2);
    assert.deepEqual(t.writes.setOpen, [["boardAAA1", false]]);
    assert.deepEqual(collapseKeys(t).sort(), ["plexus-diagram:collapsed:Svy:boardAAA1", "plexus-diagram:collapsed:Svy:boardBBB1"]);
  });
});

test("1.1 a passive mount inside a portal (hover preview) never collapses", async () => {
  await withEnv({ enhanced: ["boardAAA1"], hash: "#/app/Svy" }, async (t) => {
    const block = openBoard(t);
    block.native.closestMap[".bp3-portal"] = t.doc.createElement("div");
    await t.install();
    t.tick();
    await settle();
    assert.equal(t.views.length, 1);
    assert.equal(t.writes.setOpen.length, 0);
    assert.deepEqual(collapseKeys(t), []);
  });
});

test("1.1 collapse-outline false never collapses", async () => {
  await withEnv({ enhanced: ["boardAAA1"], settings: { "collapse-outline": false } }, async (t) => {
    openBoard(t);
    await t.install();
    t.tick();
    await settle();
    assert.equal(t.views.length, 1);
    assert.equal(t.writes.setOpen.length, 0);
    assert.deepEqual(collapseKeys(t), []);
  });
});

test("1.1 a native diagram that is not enhanced never gets setOpen", async () => {
  await withEnv({ enhanced: [] }, async (t) => {
    openBoard(t);
    await t.install();
    t.tick();
    t.tick();
    await settle();
    assert.equal(t.views.length, 0);
    assert.equal(t.writes.setOpen.length, 0);
    assert.deepEqual(collapseKeys(t), []);
  });
});

test("1.1 a failing setOpen is logged and does not unmount or retry", async () => {
  await withEnv({ enhanced: ["boardAAA1"] }, async (t) => {
    openBoard(t);
    t.host.setOpen = async () => { throw new Error("nope"); };
    const warn = console.warn;
    const seen = [];
    console.warn = (...args) => seen.push(args);
    try {
      await t.install();
      t.tick();
      await settle();
      t.tick();
      await settle();
    } finally {
      console.warn = warn;
    }
    assert.equal(seen.length, 1);
    assert.equal(t.views.length, 1);
  });
});

function addEmbedCopy(doc, ownerUid, { parent = doc.app, tag = true } = {}) {
  const owner = addBlock(doc, ownerUid, { parent });
  const input = owner.main.children.find((child) => String(child.id || "").startsWith("block-input"));
  const wrap = doc.createElement("div");
  if (tag) wrap.cls.add("rm-embed-container");
  input.append(wrap);
  const native = doc.createElement("div");
  native.cls.add("rm-diagram");
  wrap.append(native);
  native.closestMap['[id^="block-input-"]'] = { id: input.id };
  if (tag) native.closestMap[".rm-embed-container"] = wrap;
  const panel = doc.createElement("div");
  panel.cls.add("rm-diagram-title-panel");
  native.after(panel);
  return { owner, wrap, native, panel };
}

test("RG-10 the original plus two embeds mount, a second diagram in one embed does not, and the outline copy does not", async () => {
  await withEnv({ enhanced: ["boardAAA1", "childBBB1"], hash: "#/app/Svy" }, async (t) => {
    t.strings.set("boardAAA1", "{{[[diagram]]}}");
    t.strings.set("childBBB1", "{{[[diagram]]:Untitled board}}");
    t.strings.set("embedOwn01", "{{[[embed]]: ((boardAAA1))}}");
    t.strings.set("embedOwn02", "{{embed: ((boardAAA1))}}");
    t.env.openState = { boardAAA1: { ":block/open": true, ":block/children": [{ ":block/uid": "cardCCC01" }] } };
    const root = addBoardBlock(t.doc, "boardAAA1");
    const outline = addOutlineBoard(t.doc, "childBBB1", root);
    const first = addEmbedCopy(t.doc, "embedOwn01");
    const duplicate = addEmbedCopy(t.doc, "embedOwn01");
    duplicate.native.closestMap[".rm-embed-container"] = first.wrap;
    duplicate.wrap = first.wrap;
    const second = addEmbedCopy(t.doc, "embedOwn02", { tag: false });
    await t.install();
    t.tick();
    await settle();
    assert.equal(t.views.length, 3);
    assert.deepEqual(t.env.win.__plexusDiagram.mounts().map((m) => m.uid), ["boardAAA1", "boardAAA1", "boardAAA1"]);
    assert.equal(t.sessions.live.get("boardAAA1"), 3);
    assert.equal(t.sessions.live.get("childBBB1"), undefined);
    assert.ok(outline.native.classList.contains("pxd-outline-native"));
    assert.equal(outline.native.classList.contains("pxd-native-hidden"), false);
    assert.ok(duplicate.native.classList.contains("pxd-native-hidden"));
    assert.equal(t.views.filter((view) => view.args.nativeEl === duplicate.native).length, 0);
    assert.equal(t.views.filter((view) => view.args.nativeEl === second.native).length, 1);
    assert.deepEqual(t.writes.setOpen, [["boardAAA1", false]]);
  });
});

// ---- AE-1 auto-enhance ------------------------------------------------------------------------------

const NATIVE_NODES = { ":diagram/nodes": [{ ":db/id": 1 }] };
const buttons = (t) => t.doc.querySelectorAll(".pxd-convert");

test("AE-1 auto on: an empty native diagram mounts as a virtual board and nothing is written", async () => {
  await withEnv({ settings: { "auto-enhance": true }, hash: "#/app/Svy" }, async (t) => {
    t.strings.set("vBoard001", "{{[[diagram]]}}");
    t.env.openState = { vBoard001: { ":block/open": true } };
    const { native } = addBoardBlock(t.doc, "vBoard001");
    await t.install();
    t.tick();
    await settle();
    assert.equal(t.views.length, 1);
    assert.equal(t.sessions.options[0].virtual, true);
    assert.ok(native.classList.contains("pxd-native-hidden"));
    assert.equal(buttons(t).length, 0);
    assert.deepEqual(t.writes.setOpen, []);
    assert.deepEqual(t.writes.createBlock, []);
    assert.equal(t.writes.other, 0);
  });
});

test("AE-1 auto on: a native diagram with shapes stays native with one convert button; a click enhances that uid and mounts", async () => {
  await withEnv({ settings: { "auto-enhance": true }, hash: "#/app/Svy" }, async (t) => {
    t.strings.set("nBoard001", "{{[[diagram]]}}");
    t.env.native = { nBoard001: NATIVE_NODES };
    const { native } = addBoardBlock(t.doc, "nBoard001");
    await t.install();
    t.tick();
    await settle();
    assert.equal(t.views.length, 0);
    assert.equal(native.classList.contains("pxd-native-hidden"), false);
    assert.equal(buttons(t).length, 1);
    t.tick();
    assert.equal(buttons(t).length, 1, "one button per native, however often it is scanned");
    const [button] = buttons(t);
    assert.equal(button.textContent, "Open as Plexus board");
    assert.ok(button.title.includes("Plexus Diagram: Restore native diagram"));
    assert.ok(button.classList.contains("pxd-convert--chip"));
    button.fire("click");
    await settle();
    assert.equal(t.sessions.enhance, 1);
    assert.equal(t.sessions.made[0].uid, "nBoard001");
    assert.equal(t.views.length, 1);
    assert.equal(buttons(t).length, 0);
  });
});

test("AE-1 a restored diagram (native marker) gets neither a board nor a button", async () => {
  await withEnv({ settings: { "auto-enhance": true }, hash: "#/app/Svy" }, async (t) => {
    t.strings.set("rBoard001", "{{[[diagram]]}}");
    t.props.set("rBoard001", { ":plexus": { ":native": true } });
    t.env.native = { rBoard001: NATIVE_NODES };
    addBoardBlock(t.doc, "rBoard001");
    t.strings.set("rBoard002", "{{[[diagram]]}}");
    t.props.set("rBoard002", { ":plexus": { ":native": true } });
    addBoardBlock(t.doc, "rBoard002");
    await t.install();
    t.tick();
    await settle();
    assert.equal(t.views.length, 0);
    assert.equal(buttons(t).length, 0);
  });
});

test("AE-1 a diagram whose children carry stored layout gets the button, not a virtual board", async () => {
  await withEnv({ settings: { "auto-enhance": true }, hash: "#/app/Svy" }, async (t) => {
    t.strings.set("sBoard001", "{{[[diagram]]}}");
    t.env.autoKids = { sBoard001: [{ ":block/props": { ":plexus": { ":x": 1, ":y": 2 } } }] };
    addBoardBlock(t.doc, "sBoard001");
    await t.install();
    t.tick();
    await settle();
    assert.equal(t.views.length, 0);
    assert.equal(buttons(t).length, 1);
  });
});

test("AE-1 auto off: no virtual board and no button, only v2 boards mount", async () => {
  await withEnv({ settings: { "auto-enhance": false }, enhanced: ["eBoard001"], hash: "#/app/Svy" }, async (t) => {
    t.strings.set("vBoard001", "{{[[diagram]]}}");
    t.strings.set("nBoard001", "{{[[diagram]]}}");
    t.strings.set("eBoard001", "{{[[diagram]]}}");
    t.env.native = { nBoard001: NATIVE_NODES };
    addBoardBlock(t.doc, "vBoard001");
    addBoardBlock(t.doc, "nBoard001");
    addBoardBlock(t.doc, "eBoard001");
    await t.install();
    t.tick();
    await settle();
    assert.equal(t.views.length, 1);
    assert.equal(t.views[0].args.routeUid, "eBoard001");
    assert.equal(buttons(t).length, 0);
  });
});

test("AE-1 turning the setting off gives a virtual board back and removes the buttons; on mounts again", async () => {
  await withEnv({ settings: { "auto-enhance": true }, hash: "#/app/Svy" }, async (t) => {
    t.strings.set("vBoard001", "{{[[diagram]]}}");
    t.strings.set("nBoard001", "{{[[diagram]]}}");
    t.env.native = { nBoard001: NATIVE_NODES };
    const virtual = addBoardBlock(t.doc, "vBoard001");
    addBoardBlock(t.doc, "nBoard001");
    await t.install();
    t.tick();
    await settle();
    assert.equal(t.views.length, 1);
    assert.equal(buttons(t).length, 1);
    const row = createSettingsPanel().settings.find((r) => r.id === "auto-enhance");
    row.action.onChange({ target: { checked: false } });
    assert.equal(t.views[0].disposed, 1);
    assert.equal(virtual.native.classList.contains("pxd-native-hidden"), false);
    assert.equal(buttons(t).length, 0);
    row.action.onChange({ target: { checked: true } });
    await settle();
    t.tick();
    assert.equal(t.views.length, 2);
    assert.equal(buttons(t).length, 1);
  });
});

test("AE-1 unload removes the convert buttons", async () => {
  const ctx = setup({ settings: { "auto-enhance": true }, hash: "#/app/Svy" });
  try {
    ctx.strings.set("nBoard001", "{{[[diagram]]}}");
    ctx.env.native = { nBoard001: NATIVE_NODES };
    addBoardBlock(ctx.doc, "nBoard001");
    await ctx.install();
    ctx.tick();
    assert.equal(buttons(ctx).length, 1);
    await ctx.lifecycle.dispose();
    assert.equal(buttons(ctx).length, 0);
    assert.equal(ctx.doc.querySelectorAll("[class*='pxd-']").length, 0);
  } finally {
    ctx.restore();
  }
});

test("AE-1 a nested plain diagram opens as a virtual board in auto mode; one with shapes is left to Roam", async () => {
  await withEnv({ ...ZOOMED_A, settings: { ...ZOOMED_A.settings, "auto-enhance": true }, enhanced: ["boardAAA1"] }, async (t) => {
    t.env.native = { shapesCCC1: NATIVE_NODES };
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    t.views[0].args.onOpenBoard("plainBBB01");
    await settle();
    assert.equal(t.env.win.__plexusDiagram.mounts()[0].current, "plainBBB01");
    assert.equal(t.sessions.options.at(-1).virtual, true);
    t.views.at(-1).args.onOpenBoard("shapesCCC1");
    await settle();
    assert.deepEqual(t.writes.openBlock, ["shapesCCC1"]);
    assert.equal(t.writes.createBlock.length, 0);
  });
});

function countClassWrites(el) {
  const box = { n: 0 };
  const add = el.classList.add;
  const remove = el.classList.remove;
  el.classList.add = (...names) => { box.n += 1; return add.apply(el.classList, names); };
  el.classList.remove = (...names) => { box.n += 1; return remove.apply(el.classList, names); };
  return box;
}

test("reconcile does not rewrite an unchanged diagram class", async () => {
  await withEnv({ enhanced: ["boardAAA1", "childBBB1"] }, async (t) => {
    t.strings.set("boardAAA1", "{{[[diagram]]}}");
    t.strings.set("childBBB1", "{{[[diagram]]:Untitled board}}");
    const root = addBoardBlock(t.doc, "boardAAA1");
    const nested = addOutlineBoard(t.doc, "childBBB1", root);
    const writes = [root.native, root.panel, nested.native, nested.panel].map(countClassWrites);
    const total = () => writes.reduce((sum, box) => sum + box.n, 0);
    await t.install();
    assert.ok(nested.native.classList.contains("pxd-outline-native"));
    assert.ok(nested.panel.classList.contains("pxd-outline-native"));
    assert.ok(root.native.classList.contains("pxd-native-hidden"));
    const before = total();
    assert.ok(before > 0);
    t.tick();
    t.tick();
    assert.equal(total(), before, "a later reconcile does not touch a class that already matches");
  });
});

test("a failed mount retries after 5s, then 30s, then waits for a page change", async () => {
  const origNow = Date.now;
  const origWarn = console.warn;
  let now = 1_000_000;
  const warns = [];
  Date.now = () => now;
  console.warn = (...args) => { warns.push(args); };
  const mountWarns = () => warns.filter((args) => String(args[0]).includes("Mount failed") && args[1] === "boardAAA1").length;
  try {
    await withEnv({ enhanced: ["boardAAA1"] }, async (t) => {
      t.env.failMount = true;
      addNative(t.doc, "boardAAA1");
      await t.install();
      assert.equal(t.env.mountAttempts, 1);
      t.tick();
      assert.equal(t.env.mountAttempts, 1, "the next reconcile does not mount again");
      now += 4999;
      t.tick();
      assert.equal(t.env.mountAttempts, 1, "4.999s is still inside the first backoff");
      now += 1;
      t.tick();
      assert.equal(t.env.mountAttempts, 2);
      now += 29999;
      t.tick();
      assert.equal(t.env.mountAttempts, 2, "29.999s is still inside the second backoff");
      now += 1;
      t.tick();
      assert.equal(t.env.mountAttempts, 3);
      now += 10 * 60 * 1000;
      t.tick();
      assert.equal(t.env.mountAttempts, 3, "after two retries the board waits for a page change");
      assert.equal(mountWarns(), 1);
      t.setHash("#/app/Svy/page/otherPAGE");
      assert.equal(t.env.mountAttempts, 4, "a page change allows one more attempt");
    });
  } finally {
    Date.now = origNow;
    console.warn = origWarn;
  }
});

test("fullscreen-on-zoom leaves a right-sidebar copy of the zoomed board inline", async () => {
  const prev = globalThis.IntersectionObserver;
  delete globalThis.IntersectionObserver;
  try {
    await withEnv({ enhanced: ["boardAAA1"], hash: "#/app/Svy/page/boardAAA1" }, async (t) => {
      addNative(t.doc, "boardAAA1");
      const side = t.doc.createElement("div");
      side.id = "right-sidebar";
      t.doc.body.append(side);
      addNative(t.doc, "boardAAA1", { parent: side });
      await t.install();
      t.tick();
      const full = t.views.map((v) => v.args.fullscreen);
      assert.ok(full.length >= 1);
      assert.equal(full.filter(Boolean).length, 1, `exactly one fullscreen copy, got ${JSON.stringify(full)}`);
      t.setHash("#/app/Svy/page/08-27-2026");
      t.setHash("#/app/Svy/page/boardAAA1");
      const mounts = t.env.win.__plexusDiagram.mounts();
      assert.equal(mounts.filter((m) => m.fullscreen).length, 1);
    });
  } finally {
    if (prev) globalThis.IntersectionObserver = prev;
  }
});

test("C1: unload closes the floating chat: its resize listener goes and a streaming answer is aborted", async () => {
  const { createDomStub } = await import("./fixtures/dom-stub.js");
  const { openAskAI } = await import("../src/view/ask-ai.js");
  const t = setup({ enhanced: [] });
  try {
    await t.install();
    const stub = createDomStub();
    const listeners = new Map();
    let signal = null;
    const w = {
      innerWidth: 1200, innerHeight: 800, AbortController,
      localStorage: { getItem: () => null, setItem() {} },
      location: { hash: "#/app/g/page/x" },
      addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type) || []), fn]); },
      removeEventListener(type, fn) { listeners.set(type, (listeners.get(type) || []).filter((f) => f !== fn)); },
      LiveAI_API: {
        isAvailable: () => true,
        listModels: () => [{ id: "m1", name: "M1", provider: "P", isDefault: true }],
        getDefaultModel: () => "m1",
        generate: (options) => { signal = options.signal || null; return new Promise(() => {}); },
      },
    };
    const doc = { schema: "pxd-parse/1", pages: [{ n: 1 }], order: ["p"], blocks: { p: { id: "p", type: "para", page: 1, text: "x" } } };
    const a = openAskAI({ doc, blockId: "p", document: stub.document, window: w });
    assert.ok(a);
    assert.equal((listeners.get("resize") || []).length, 1);
    await new Promise((r) => setTimeout(r, 0));
    const find = (n, cls) => { if (n.className?.split?.(" ").includes(cls)) return n; for (const k of n.children || []) { const hit = find(k, cls); if (hit) return hit; } return null; };
    find(a.el, "pxd-ask__question").value = "q?";
    find(a.el, "pxd-ask__send").click();
    await new Promise((r) => setTimeout(r, 0));
    assert.ok(signal, "the answer is streaming");
    assert.equal(signal.aborted, false);
    await t.lifecycle.dispose();
    assert.equal((listeners.get("resize") || []).length, 0);
    assert.equal(signal.aborted, true);
  } finally {
    t.restore();
  }
});

test("teardown sweep never removes html or body, only strips their pxd marks", async () => {
  const ctx = setup({ settings: {}, hash: "#/app/Svy" });
  try {
    const { doc } = ctx;
    doc.documentElement = doc.root;
    doc.root.cls.add("pxd-pdf-reader-dark");
    doc.root.cls.add("bp3-dark");
    doc.body.cls.add("pxd-has-board");
    doc.body.cls.add("pxd-has-fullscreen");
    const removed = [];
    for (const el of [doc.root, doc.body, doc.head]) {
      const original = el.remove.bind(el);
      el.remove = () => { removed.push(el.tag); original(); };
    }
    const mount = doc.createElement("div");
    mount.cls.add("pxd-mount");
    doc.app.append(mount);
    const real = doc.querySelectorAll;
    doc.querySelectorAll = (selector) => {
      if (selector !== "[class*='pxd-']") return real(selector);
      const all = [doc.root, ...doc.root.querySelectorAll("*")];
      return all.filter((el) => [...el.cls].some((n) => n.includes("pxd-")));
    };
    await ctx.install();
    await ctx.lifecycle.dispose();
    assert.deepEqual(removed, []);
    assert.equal(doc.root.parentElement, null);
    assert.ok(doc.root.children.includes(doc.body), "body is still attached");
    assert.equal(doc.root.cls.has("pxd-pdf-reader-dark"), false);
    assert.equal(doc.root.cls.has("bp3-dark"), true);
    assert.equal((doc.body.cls.has("pxd-has-board") || Boolean(doc.body.hasAttribute?.("data-" + "pxd-has-board"))), false);
    assert.equal((doc.body.cls.has("pxd-has-fullscreen") || Boolean(doc.body.hasAttribute?.("data-" + "pxd-has-fullscreen"))), false);
    assert.equal(doc.app.children.includes(mount), false);
  } finally {
    ctx.restore();
  }
});

test("PXD-3: turning Plexus off while a zoomed board is fullscreen does not leave the page covered", async () => {
  const { applyFullscreenChrome } = await import("../src/view/fullscreen.js");
  await withEnv({ enhanced: ["boardAAA1"], hash: "#/app/Svy/page/boardAAA1" }, async (t) => {
    addNative(t.doc, "boardAAA1");
    await t.install();
    t.tick();
    assert.equal(t.views[0].args.fullscreen, true);
    // The real view puts the fullscreen chrome and the article cover on, and takes the chrome off on dispose.
    applyFullscreenChrome(null, true, t.doc);
    const dispose = t.views[0].dispose;
    t.views[0].dispose = function () { applyFullscreenChrome(null, false, t.doc); return dispose.call(this); };
    assert.ok(hasBodyState(t.doc.body, "pxd-fs-cover"));
    createSettingsPanel().settings.find((row) => row.id === "enabled").action.onChange(false);
    t.tick();
    assert.deepEqual(t.env.win.__plexusDiagram.mounts(), []);
    assert.ok(!hasBodyState(t.doc.body, "pxd-fs-cover"), "the article cover is gone");
  });
});

test("PXD-3: the sidebar-PDF and reader-dark marks stay off while Plexus is disabled, and go when it is turned off", async () => {
  const prevMO = globalThis.MutationObserver;
  globalThis.MutationObserver = class { observe() {} disconnect() {} takeRecords() { return []; } };
  const sidebarWithPdf = (doc) => {
    const side = doc.createElement("div");
    side.id = "right-sidebar";
    const pdf = doc.createElement("div");
    pdf.cls.add("rm-pdf-container");
    side.append(pdf);
    doc.body.append(side);
  };
  try {
    await withEnv({ settings: { enabled: false } }, async (t) => {
      t.doc.documentElement = t.doc.root;
      sidebarWithPdf(t.doc);
      await t.install();
      t.tick();
      assert.equal(t.doc.root.cls.has("pxd-sidebar-pdf"), false, "no mark while disabled");
    });
    await withEnv({}, async (t) => {
      t.doc.documentElement = t.doc.root;
      sidebarWithPdf(t.doc);
      await t.install();
      t.tick();
      assert.equal(t.doc.root.cls.has("pxd-sidebar-pdf"), true, "mark while enabled");
      createSettingsPanel().settings.find((row) => row.id === "enabled").action.onChange(false);
      t.tick();
      assert.equal(t.doc.root.cls.has("pxd-sidebar-pdf"), false, "mark removed when turned off");
    });
  } finally {
    globalThis.MutationObserver = prevMO;
  }
});

test("Fix BC should-fix 2 and 4: Show on board opens one board straight away; the chooser closes on a route change and on unload", async () => {
  const t = setup({ hash: "#/app/Readwisenotes/page/otherPAGE" });
  t.host.graph = "Readwisenotes";
  const placements = {
    twiceONE: [
      { boardUid: "board0001", pageUid: "pageLAB99", cardUid: "cardAAAA1", title: "One" },
      { boardUid: "board0001", pageUid: "pageLAB99", cardUid: "cardAAAA2", title: "One" },
    ],
    twoBOARDS: [
      { boardUid: "board0001", pageUid: "pageLAB99", cardUid: "cardAAAA1", title: "One" },
      { boardUid: "board0002", pageUid: "pageLAB99", cardUid: "cardBBBB1", title: "Two" },
    ],
  };
  t.host.showPlacements = (uid) => placements[uid] || [];
  t.host.showOnBoard = (uid) => placements[uid]?.[0] || null;
  const chooser = () => t.doc.querySelector(".pxd-boardpick");
  try {
    await t.install();
    const cmd = t.commands.context.get("Plexus Diagram: Show on board");
    cmd.callback({ "block-uid": "twiceONE" });
    assert.equal(chooser(), null, "two cards on one board are one choice: no chooser");
    assert.deepEqual(t.writes.openBlock, ["board0001"], "opened straight away");

    cmd.callback({ "block-uid": "twoBOARDS" });
    assert.ok(chooser(), "two boards: the chooser");
    t.setHash("#/app/Readwisenotes/page/elsewhere");
    assert.equal(chooser(), null, "a route change closes it");

    cmd.callback({ "block-uid": "twoBOARDS" });
    assert.ok(chooser());
    await t.lifecycle.dispose();
    assert.equal(chooser(), null, "unload closes it");
    assert.equal(t.doc.querySelector(".pxd-boardpick-back"), null);
  } finally {
    await t.lifecycle.dispose().catch(() => {});
    t.restore();
  }
});

test("R6 D6.2: Copy speed report (commands sheet) copies the slow-moment report as text", async () => {
  await withEnv({ enhanced: ["boardAAA1"] }, async (t) => {
    const copied = [];
    t.env.win.navigator = { clipboard: { writeText: async (text) => { copied.push(text); } } };
    await t.install();
    await runPaletteAction(t, "Copy speed report");
    await settle();
    assert.equal(copied.length, 1);
    assert.match(copied[0], /^Plexus speed report /);
    assert.equal(t.commands.palette.has("Plexus Diagram: Copy speed report"), false);
    assert.equal(t.commands.slash.has("Plexus Diagram: Copy speed report"), false);
  });
});

// ---- R6 F1b S2: the surface --------------------------------------------------------------------------------------
// A board opened from Plexus shows full screen over the page; the route stays. Pure history rules:
// r6-f1b-surface.test.js.
const SURF = { hash: "#/app/Svy/page/pageHOME1", settings: { "fullscreen-on-zoom": false }, enhanced: ["boardAAA1", "boardBBB1", "childBBB1"] };
const surfInstall = async (t, { inline = false } = {}) => {
  const article = t.doc.createElement("div");
  article.cls.add("roam-article");
  t.doc.app.append(article);
  t.strings.set("boardAAA1", "{{[[diagram]]:Root}}");
  t.strings.set("boardBBB1", "{{[[diagram]]:Other}}");
  t.strings.set("childBBB1", "{{[[diagram]]:Child}}");
  if (inline) addNative(t.doc, "boardAAA1", { parent: article });
  await t.install();
  t.tick();
  return article;
};
const shell = () => globalThis.window.__plexusDiagram.atlas();
const surfaceBox = (t) => t.doc.querySelector(".pxd-surface");
const lastFull = (view) => view.fullscreen[view.fullscreen.length - 1];
// The keep-alive pool takes a view that can suspend and has a root.
const poolAll = (t) => { for (const v of t.views) if (!v.suspend) poolView(v, t.doc); };

test("R6 F1b S2: a map tile opens on the surface: no route, one same-URL entry, full screen, nothing written", async () => {
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    const article = await surfInstall(t);
    shell().openTile("boardBBB1");
    await settle(); await settle();
    poolAll(t);
    assert.deepEqual(t.writes.openBlock, [], "Roam is not asked to route");
    assert.equal(globalThis.location.hash, SURF.hash, "the hash is unchanged");
    assert.equal(t.views.length, 1);
    assert.equal(t.views[0].args.session.uid, "boardBBB1");
    assert.equal(t.views[0].args.fullscreen, true);
    assert.equal(t.views[0].args.holdFullscreen(), true, "its full screen does not follow the route");
    assert.equal(surfaceBox(t)?.parentElement, article, "the surface sits in the article, as a zoomed board does");
    assert.equal(h.entries.length, 2);
    assert.deepEqual(h.state.pxdSurface.uids, ["boardBBB1"]);
    assert.deepEqual(t.writes.setOpen, [], "no collapse write on open");
    assert.deepEqual(t.writes.createBlock, []);
    checkBigCeilings({
      surfaceOpenRoutes: t.writes.openBlock.length + t.writes.openPage.length,
      surfaceOpenWrites: t.writes.createBlock.length + t.writes.setOpen.length + t.writes.other,
    });
  });
});

test("R6 F1b S2: Back closes the surface; Forward reopens the same view (keep-alive kind surface)", async () => {
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    await surfInstall(t);
    shell().openTile("boardBBB1");
    await settle(); await settle();
    poolAll(t);
    h.back();
    await settle(); await settle();
    assert.equal(surfaceBox(t), null, "closed");
    assert.equal(t.views[0].disposed, 0, "kept, not disposed");
    assert.equal(h.index, 0);
    h.forward();
    await settle(); await settle();
    assert.ok(surfaceBox(t), "open again");
    assert.equal(t.views.length, 1, "the kept view comes back; no second mount");
    assert.equal(lastFull(t.views[0]), true);
    assert.deepEqual(t.writes.openBlock, []);
  });
});

test("R6 F1b S2 (live gate): Back from a board opened from the map closes it to the map; its tile opens it again", async () => {
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    t.env.win.location = globalThis.location; // the map's entries carry the page URL
    await surfInstall(t);
    // The map's level entry, as the map pushes it when it opens over the page (its view is not built here).
    h.pushState({ pxdAtlas: shell().route.token, level: "Level", depth: 1 }, "", globalThis.location.href);
    shell().openTile("boardBBB1");
    await settle(); await settle();
    poolAll(t);
    assert.ok(surfaceBox(t), "on the surface");
    h.back();
    await settle(); await settle();
    assert.equal(h.state.pxdAtlas, shell().route.token, "Back lands on the map level");
    assert.equal(surfaceBox(t), null, "the surface closed under it");
    assert.equal(globalThis.window.__plexusDiagram.surfaceUid(), null, "the map does not treat the board as on screen");
    assert.equal(t.views[0].disposed, 0, "kept");
    shell().openTile("boardBBB1");
    await settle(); await settle();
    assert.ok(surfaceBox(t), "the tile opens it again");
    assert.equal(globalThis.window.__plexusDiagram.surfaceUid(), "boardBBB1");
    assert.equal(t.views.length, 1, "from the keep-alive pool");
    assert.deepEqual(h.state.pxdSurface?.uids, ["boardBBB1"]);
    assert.deepEqual(t.writes.openBlock, []);
  });
});

test("R6 F1b S2 (live gate): a board full screen on its route stays full screen under the surface, parked and without the keys", async () => {
  await withEnv({ ...SURF, hash: "#/app/Svy/page/boardAAA1", settings: { "fullscreen-on-zoom": true } }, async (t) => {
    const h = n4History(t);
    await surfInstall(t, { inline: true });
    const under = t.views[0];
    assert.equal(under.args.fullscreen, true, "full screen on its own route");
    under.parked = 0;
    under.woken = 0;
    under.suspend = () => { under.parked += 1; };
    under.resume = () => { under.woken += 1; };
    under.root = t.doc.createElement("div");
    shell().openTile("boardBBB1");
    await settle(); await settle();
    poolAll(t);
    assert.ok(surfaceBox(t), "on the surface");
    assert.deepEqual(under.fullscreen, [], "not set inline: no relayout of the board under the surface");
    assert.equal(under.parked, 1, "its jobs pause");
    assert.equal(under.args.keysElsewhere(), true, "it owns no keys");
    assert.equal(t.views[1].args.keysElsewhere(), false, "the surface's board has them");
    h.back();
    await settle(); await settle();
    assert.equal(surfaceBox(t), null);
    assert.equal(under.woken, 1, "woken on close");
    assert.equal(under.args.keysElsewhere(), false);
    assert.equal(under.disposed, 0);
  });
});

test("Q1-R 10: an unload with a board on the surface removes its holder, wakes the parked board and keeps the stored trail", async () => {
  await withEnv({ ...SURF, hash: "#/app/Svy/page/boardAAA1", settings: { "fullscreen-on-zoom": true } }, async (t) => {
    n4History(t);
    const m = new Map();
    t.env.win.sessionStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
    await surfInstall(t, { inline: true });
    const under = t.views[0];
    under.woken = 0;
    under.suspend = () => {};
    under.resume = () => { under.woken += 1; };
    under.root = t.doc.createElement("div");
    shell().openTile("boardBBB1");
    await settle(); await settle();
    poolAll(t);
    assert.ok(surfaceBox(t), "on the surface");
    await t.lifecycle.dispose();
    assert.equal(surfaceBox(t), null, "the holder left the article");
    assert.equal(t.doc.querySelector(".pxd-surface-anchor"), null, "and its anchor");
    assert.equal(under.woken, 1, "the parked board was woken");
    assert.deepEqual(JSON.parse(m.get("plexus-diagram:surface")).uids, ["boardBBB1"], "an extension reload reopens it");
  });
});

test("R6 F1b S2: the board inline on the page flips to full screen in place and goes back intact (one live mount)", async () => {
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    await surfInstall(t, { inline: true });
    assert.equal(t.views.length, 1);
    assert.equal(t.views[0].args.fullscreen, false, "inline on its page");
    assert.equal(t.views[0].args.holdFullscreen(), false);
    shell().openTile("boardAAA1");
    await settle(); await settle();
    assert.equal(t.views.length, 1, "no second mount");
    checkBigCeilings({ surfaceFlipMounts: t.views.length });
    assert.equal(surfaceBox(t), null, "the flip needs no holder");
    assert.equal(lastFull(t.views[0]), true);
    assert.equal(t.views[0].args.holdFullscreen(), true);
    assert.equal(h.entries.length, 2);
    h.back();
    await settle(); await settle();
    assert.equal(lastFull(t.views[0]), false, "back inline");
    assert.equal(t.views[0].disposed, 0);
    assert.equal(t.views[0].args.holdFullscreen(), false);
    assert.equal(t.doc.querySelectorAll(".pxd-mount").length, 1);
    assert.deepEqual(t.writes.openBlock, []);
  });
});

test("R6 F1b S2 (N4): a map jump from a board hosted on a page: Back returns to the page with that board intact, Forward reopens", async () => {
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    await surfInstall(t, { inline: true });
    shell().openTile("boardBBB1");
    await settle(); await settle();
    poolAll(t);
    assert.equal(t.views.length, 2);
    assert.equal(t.views[1].args.session.uid, "boardBBB1");
    h.back();
    await settle(); await settle();
    assert.equal(surfaceBox(t), null);
    assert.equal(t.views[0].disposed, 0, "the page's board was never touched");
    assert.equal(t.views[0].fullscreen.length, 0);
    h.forward();
    await settle(); await settle();
    assert.ok(surfaceBox(t));
    assert.equal(t.views.length, 2, "the jump's board comes back kept");
    assert.deepEqual(t.writes.openBlock, []);
  });
});

test("R6 F1b S2: dives on the surface are entries; the toolbar Back, Cmd+[ and the browser's Back walk one stack", async () => {
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    await surfInstall(t);
    shell().openTile("boardAAA1");
    await settle(); await settle();
    t.views[0].args.onOpenBoard("childBBB1");
    await settle(); await settle();
    assert.equal(h.entries.length, 3);
    assert.deepEqual(h.state.pxdSurface.uids, ["boardAAA1", "childBBB1"]);
    const child = t.views[t.views.length - 1];
    assert.equal(child.args.session.uid, "childBBB1");
    assert.equal(child.args.backInfo().label, "Back to Root");
    // The header's Back (and Cmd+[, which is onHistoryBack) moves the browser; the popstate steps the board.
    child.args.onHistoryBack();
    await settle(); await settle();
    assert.equal(h.index, 1);
    assert.equal(h.entries.length, 3, "nothing added");
    const back = t.views[t.views.length - 1];
    assert.equal(back.args.session.uid, "boardAAA1");
    back.args.onHistoryForward();
    await settle(); await settle();
    assert.equal(h.index, 2);
    assert.equal(t.views[t.views.length - 1].args.session.uid, "childBBB1");
    t.views[t.views.length - 1].args.onBack();
    await settle(); await settle();
    h.back();
    await settle(); await settle();
    assert.equal(surfaceBox(t), null, "the browser's Back from the first entry closes it");
    assert.deepEqual(t.writes.openBlock, []);
  });
});

test("R6 F1b S2 (D1.4): a Roam route change closes the surface; Back to its entry opens it again", async () => {
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    await surfInstall(t);
    shell().openTile("boardBBB1");
    await settle(); await settle();
    poolAll(t);
    const href = globalThis.location.href;
    // Roam routes (a page link in a card, the left sidebar, search): a new entry and a hashchange.
    h.entries.splice(h.index + 1);
    h.entries.push({ state: null });
    h.index += 1;
    t.setHash("#/app/Svy/page/pageOTHER1");
    await settle();
    assert.equal(surfaceBox(t), null, "closed by the route change");
    // Back: the browser is on the surface entry again before popstate fires.
    globalThis.location = { hash: SURF.hash, href };
    h.back();
    await settle(); await settle();
    assert.ok(surfaceBox(t), "Back opens the board again");
    assert.equal(t.views.length, 1, "from the kept view");
  });
});

test("Q1-R 8: a Back onto a surface entry that does not reopen leaves no reload record; one that reopens keeps it", async () => {
  const store = () => {
    const m = new Map();
    return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  };
  for (const gone of [false, true]) {
    await withEnv(SURF, async (t) => {
      const h = n4History(t);
      const s = store();
      t.env.win.sessionStorage = s;
      await surfInstall(t);
      shell().openTile("boardBBB1");
      await settle(); await settle();
      poolAll(t);
      assert.ok(s.getItem("plexus-diagram:surface"), "opened: remembered");
      const href = globalThis.location.href;
      h.entries.splice(h.index + 1);
      h.entries.push({ state: null });
      h.index += 1;
      t.setHash("#/app/Svy/page/pageOTHER1");
      await settle();
      assert.equal(s.getItem("plexus-diagram:surface"), null, "a route change forgets");
      if (gone) t.strings.delete("boardBBB1");
      globalThis.location = { hash: SURF.hash, href };
      h.back();
      await settle(); await settle();
      if (gone) {
        assert.equal(surfaceBox(t), null, "the board is gone: not reopened");
        assert.equal(s.getItem("plexus-diagram:surface"), null, "a refused landing does not re-arm the reload restore");
      } else {
        assert.ok(surfaceBox(t), "reopened");
        assert.deepEqual(JSON.parse(s.getItem("plexus-diagram:surface")).uids, ["boardBBB1"], "an actual reopen is remembered");
      }
    });
  }
});

test("Q1 (live): Back across a Roam route onto a board that lives on the page flips the page's mount, no second copy", async () => {
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    t.env.ancestors = { boardAAA1: { ":block/uid": "boardAAA1", ":block/string": "{{[[diagram]]:Root}}", ":block/page": { ":block/uid": "pageHOME1", ":node/title": "Home" }, ":block/parents": [{ ":block/uid": "pageHOME1", ":node/title": "Home" }] } };
    const article = await surfInstall(t, { inline: true });
    shell().openTile("boardAAA1");
    await settle(); await settle();
    assert.equal(t.views.length, 1, "the page's board flipped");
    const href = globalThis.location.href;
    // A page link in a card: Roam routes away and the page (with its inline board) leaves the DOM.
    h.entries.splice(h.index + 1);
    h.entries.push({ state: null });
    h.index += 1;
    for (const n of [...article.children]) n.remove();
    t.setHash("#/app/Svy/page/pageOTHER1");
    await settle();
    t.tick();
    await settle();
    assert.equal(surfaceBox(t), null, "closed by the route change");
    // Back: the hash is the page's again before popstate fires; Roam draws the page (and its board) a moment later.
    globalThis.location = { hash: SURF.hash, href };
    h.back();
    await settle(); await settle();
    addNative(t.doc, "boardAAA1", { parent: article });
    t.tick();
    await settle(); await settle();
    await new Promise((resolve) => setTimeout(resolve, 200));
    t.tick();
    await settle(); await settle();
    assert.equal(surfaceBox(t), null, "no holder of its own: the page's mount is the one shown");
    const live = t.views.filter((v) => !v.disposed);
    const mounted = [...t.doc.querySelectorAll(".pxd-mount")].filter((m) => m.isConnected !== false);
    assert.equal(mounted.length, 1, "one mount of the board");
    assert.equal(globalThis.window.__plexusDiagram.surfaceUid(), "boardAAA1", "the board is on the surface again");
    assert.equal(lastFull(live[live.length - 1]), true, "full screen");
    assert.deepEqual(t.writes.openBlock, []);
  });
});

test("Q1 (live): Back across a route from the page that holds the board inline reopens it on a holder, not by flipping the outgoing copy", async () => {
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    t.env.ancestors = { boardBBB1: { ":block/uid": "boardBBB1", ":block/string": "{{[[diagram]]:Other}}", ":block/page": { ":block/uid": "pageOTHER1", ":node/title": "Other" }, ":block/parents": [{ ":block/uid": "pageOTHER1", ":node/title": "Other" }] } };
    const article = await surfInstall(t);
    shell().openTile("boardBBB1");
    await settle(); await settle();
    poolAll(t);
    assert.ok(surfaceBox(t), "B on a holder of its own over Home");
    const href = globalThis.location.href;
    // Cmd-click on the page crumb: Roam routes to B's own page, which draws B inline.
    h.entries.splice(h.index + 1);
    h.entries.push({ state: null });
    h.index += 1;
    t.setHash("#/app/Svy/page/pageOTHER1");
    await settle();
    t.tick();
    await settle();
    assert.equal(surfaceBox(t), null, "closed by the route change");
    for (const n of [...article.children]) n.remove();
    addNative(t.doc, "boardBBB1", { parent: article });
    t.tick();
    await settle(); await settle();
    poolAll(t);
    // Back: the hash is Home's before popstate fires, while the DOM still shows Other with B inline.
    globalThis.location = { hash: SURF.hash, href };
    h.back();
    await settle(); await settle();
    // Roam then draws Home: Other's article content (and its inline B) leaves.
    for (const n of [...article.children]) if (!n.cls?.has?.("pxd-surface") && !String(n.className || "").includes("pxd-surface")) n.remove();
    t.tick();
    await settle(); await settle();
    await new Promise((resolve) => setTimeout(resolve, 200));
    t.tick();
    await settle(); await settle();
    assert.equal(globalThis.window.__plexusDiagram.surfaceUid(), "boardBBB1", "B is on the surface again after Roam drew Home");
    assert.ok(surfaceBox(t), "on a holder of its own");
    assert.deepEqual(t.writes.openBlock, []);
  });
});

test("Q1-R 1: with the surface up, the map opening a board inline on the page beneath flips that mount, no second copy", async () => {
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    await surfInstall(t, { inline: true });
    assert.equal(t.views.length, 1, "boardAAA1 inline on the page");
    shell().openTile("boardBBB1");
    await settle(); await settle();
    poolAll(t);
    assert.ok(surfaceBox(t), "B on a holder of its own");
    assert.equal(t.views.length, 2);
    const entries = h.entries.length;
    shell().openTile("boardAAA1");
    await settle(); await settle();
    assert.equal(globalThis.window.__plexusDiagram.surfaceUid(), "boardAAA1");
    assert.equal(lastFull(t.views[0]), true, "the page's own mount of A is the one on the surface");
    assert.equal(surfaceBox(t), null, "B's holder went (B kept in the pool)");
    assert.equal(t.views.length, 2, "no new mount");
    assert.equal(h.entries.length, entries + 1, "one entry on top");
    assert.deepEqual(t.writes.openBlock, []);
  });
});

test("Q1-R 2: an outside-arrow jump from an inline board opens the other board on the surface with the card focused", async () => {
  await withEnv(SURF, async (t) => {
    n4History(t);
    await surfInstall(t, { inline: true });
    t.views[0].args.onOpenBoard("boardBBB1", { focus: "cardFAR01" });
    await settle(); await settle();
    assert.equal(globalThis.window.__plexusDiagram.surfaceUid(), "boardBBB1", "on the surface");
    const shown = t.views[t.views.length - 1];
    assert.ok(shown.focused.includes("cardFAR01"), "the far card is centred and selected");
  });
});

test("Q1-R 6: turning the slow log flag off or on takes effect without a reload", async () => {
  let flags = '{"slowLog":false}';
  await withEnv({ enhanced: ["boardAAA1"], settings: {} }, async (t) => {
    const get = t.extensionAPI.settings.get;
    t.extensionAPI.settings.get = (id) => (id === "speed-flags" ? flags : get(id));
    const active = new Set();
    const win = globalThis.window;
    const prevPO = win.PerformanceObserver;
    win.PerformanceObserver = class { observe(o) { this.o = o; active.add(this); } disconnect() { active.delete(this); } };
    try {
      await t.install();
      t.tick();
      assert.equal(active.size, 0, "off: no observer");
      flags = '{"slowLog":true}';
      t.tick();
      assert.equal(active.size, 1, "on: the slow log observes without a reload");
      t.tick();
      assert.equal(active.size, 1, "one observer, not one per pass");
      flags = '{"slowLog":false}';
      t.tick();
      assert.equal(active.size, 0, "off again: the observer is gone");
    } finally {
      if (prevPO === undefined) delete win.PerformanceObserver; else win.PerformanceObserver = prevPO;
    }
  });
});

test("R6 F1b S2: leaving full screen on the surface closes it", async () => {
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    await surfInstall(t);
    shell().openTile("boardBBB1");
    await settle(); await settle();
    poolAll(t);
    t.views[0].args.onRequestFullscreen(false);
    await settle(); await settle();
    assert.equal(surfaceBox(t), null);
    assert.equal(h.index, 0, "back past its entry");
  });
});

test("R6 F1b S2 off: openOnSurface off opens a map tile through Roam's route as before", async () => {
  await withEnv({ ...SURF, settings: { ...SURF.settings, "speed-flags": '{"openOnSurface":false}' } }, async (t) => {
    const h = n4History(t);
    await surfInstall(t);
    shell().openTile("boardBBB1");
    await settle(); await settle();
    poolAll(t);
    assert.deepEqual(t.writes.openBlock, ["boardBBB1"]);
    assert.equal(surfaceBox(t), null);
    assert.equal(h.entries.length, 1);
    assert.equal(t.views.length, 0);
  });
});

test("Q1-R 11: a stored trail whose first uid is gone or not a board opens its last board alone", async () => {
  for (const first of ["goneAAA01", "plainAAA1"]) {
    await withEnv(SURF, async (t) => {
      n4History(t);
      const m = new Map();
      m.set("plexus-diagram:surface", JSON.stringify({ uid: "boardBBB1", uids: [first, "boardBBB1"], hash: SURF.hash, t: 1 }));
      t.env.win.sessionStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
      await surfInstall(t);
      if (first === "plainAAA1") t.strings.set("plainAAA1", "an ordinary block");
      t.tick();
      await settle(); await settle();
      assert.ok(surfaceBox(t), `reopened (${first})`);
      assert.equal(t.views.length, 1);
      assert.deepEqual(t.views[0].args.crumbs.map((c) => c.uid), ["boardBBB1"], `no crumb for ${first}`);
      assert.deepEqual(globalThis.window.__plexusDiagram.mounts().map((r) => r.uid), ["boardBBB1"], `the stored list's first uid is not mounted (${first})`);
      assert.deepEqual(globalThis.window.__plexusDiagram.surfaceUid(), "boardBBB1");
    });
  }
});

test("R6 F1b D2: a reload with the surface open opens it again; a gone board and another page do not", async () => {
  const session = () => {
    const m = new Map();
    return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  };
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    const s = session();
    s.setItem("plexus-diagram:surface", JSON.stringify({ uid: "boardBBB1", uids: ["boardBBB1"], hash: SURF.hash, t: 1 }));
    t.env.win.sessionStorage = s;
    await surfInstall(t);
    t.tick();
    await settle(); await settle();
    assert.ok(surfaceBox(t), "reopened");
    assert.equal(t.views[0].args.session.uid, "boardBBB1");
    assert.equal(h.entries.length, 2, "a Back closes it");
    h.back();
    await settle(); await settle();
    assert.equal(surfaceBox(t), null);
    assert.equal(s.getItem("plexus-diagram:surface"), null, "closed: a reload keeps it closed");
  });
  await withEnv(SURF, async (t) => {
    // The board inline on the page, its live view still coming when the restore runs: the restore waits for it and
    // flips that mount (one live mount), as an open from the map does.
    const h = n4History(t);
    const s = session();
    s.setItem("plexus-diagram:surface", JSON.stringify({ uid: "boardAAA1", uids: ["boardAAA1"], hash: SURF.hash, t: 1 }));
    t.env.win.sessionStorage = s;
    t.env.standIn = true;
    await surfInstall(t, { inline: true });
    t.tick();
    await settle(); await settle();
    assert.equal(surfaceBox(t), null, "no holder while the page's board is still mounting");
    t.views[0].sketchStandIn = false;
    await new Promise((resolve) => setTimeout(resolve, 200));
    t.tick();
    await settle(); await settle();
    assert.equal(surfaceBox(t), null, "no holder of its own");
    assert.equal(t.views.length, 1, "one live mount");
    assert.equal(lastFull(t.views[0]), true, "the page's board went full screen");
    assert.equal(globalThis.window.__plexusDiagram.surfaceUid(), "boardAAA1");
    assert.equal(h.entries.length, 2);
  });
  await withEnv(SURF, async (t) => {
    n4History(t);
    const s = session();
    s.setItem("plexus-diagram:surface", JSON.stringify({ uid: "goneZZZ01", uids: ["goneZZZ01"], hash: SURF.hash, t: 1 }));
    t.env.win.sessionStorage = s;
    await surfInstall(t);
    t.tick();
    await settle();
    assert.equal(surfaceBox(t), null, "a block that is gone is never reopened");
    assert.equal(t.views.length, 0);
  });
  await withEnv(SURF, async (t) => {
    n4History(t);
    const s = session();
    s.setItem("plexus-diagram:surface", JSON.stringify({ uid: "boardBBB1", uids: ["boardBBB1"], hash: "#/app/Svy/page/pageOTHER1", t: 1 }));
    t.env.win.sessionStorage = s;
    await surfInstall(t);
    t.tick();
    await settle();
    assert.equal(surfaceBox(t), null, "another page: nothing");
  });
});

// ---- R7 F1: Roam links to a board open on the surface -------------------------------------------------------------
// A plain click on a block alias or a Roam URL to an enhanced board (window capture) opens it on the surface; the
// board-ness comes from the Atlas index in memory only. Pure parts: r7-f1-links.test.js.
const LINK_URL = (uid) => `https://roamresearch.com/#/app/Svy/page/${uid}`;
// A Roam link node: an alias `a.rm-alias--block[data-link-uid]`, or with `href` an `a[href]`.
function fakeLink({ uid = null, href = null, inside = null } = {}) {
  const el = {
    tagName: "A",
    closest(sel) {
      if (sel.startsWith(".pxd-root")) return inside;
      if (sel === "a.rm-alias--block[data-link-uid]") return href ? null : el;
      if (sel === "a[href]") return href ? el : null;
      if (sel === "a") return el;
      return null;
    },
    getAttribute: (n) => (n === "data-link-uid" ? (href ? null : uid) : n === "href" ? href : null),
    getBoundingClientRect: () => ({ left: 10, top: 20, width: 40, height: 16 }),
  };
  return el;
}
const linkClick = (target, extra = {}) => ({
  type: "click", target, button: 0, clientX: 5, clientY: 5, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false,
  prevented: 0, stopped: 0, ...extra,
  preventDefault() { this.prevented += 1; },
  stopImmediatePropagation() { this.stopped += 1; },
});
const fireWin = (t, type, ev) => { for (const fn of [...(t.listeners.get(type) || [])]) fn(ev); return ev; };
// The Atlas index as memory holds it: uid -> entry ({ kind, restored }).
const knowBoards = (map) => { shell().index = () => (map ? { get: (uid) => map[uid] ?? null } : null); };
const BOARDS = { boardAAA1: { kind: "plexus" }, boardBBB1: { kind: "plexus" }, childBBB1: { kind: "plexus" } };
const pageTitled = (t, uid, title) => {
  const pull = t.host.api.data.pull;
  t.host.api.data.pull = (p, ref) => (p === "[:node/title :block/string]" && ref?.[1] === uid ? { ":node/title": title } : pull(p, ref));
};
const linkTaken = (ev) => ev.prevented === 1 && ev.stopped === 1;

test("R7 F1: a plain click on a block alias to a board opens it on the surface: no route, one same-URL entry, the click stopped", async () => {
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    await surfInstall(t);
    knowBoards(BOARDS);
    const ev = fireWin(t, "click", linkClick(fakeLink({ uid: "boardBBB1" })));
    await settle(); await settle();
    poolAll(t);
    assert.ok(linkTaken(ev), "Roam's click never runs");
    assert.ok(surfaceBox(t), "on the surface");
    assert.equal(t.views.length, 1);
    assert.equal(t.views[0].args.session.uid, "boardBBB1");
    assert.equal(globalThis.location.hash, SURF.hash, "the hash is unchanged");
    assert.deepEqual(t.writes.openBlock, [], "Roam is not asked to route");
    assert.equal(h.entries.length, 2);
    assert.deepEqual(h.state.pxdSurface.uids, ["boardBBB1"]);
    assert.deepEqual(t.writes.createBlock, []);
    assert.deepEqual(t.writes.setOpen, []);
  });
});

// Roam Desktop and the web app serve the graph from this origin; a URL link counts only on it (F3).
const ROAM_ORIGIN = "https://roamresearch.com";
const onRoamOrigin = () => { globalThis.location.origin = ROAM_ORIGIN; };
test("R7 F1: a Roam URL to a board in this graph opens it the same way; another graph's URL is left alone", async () => {
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    await surfInstall(t);
    knowBoards(BOARDS);
    onRoamOrigin();
    const other = fireWin(t, "click", linkClick(fakeLink({ href: "https://roamresearch.com/#/app/Other/page/boardBBB1" })));
    assert.equal(other.prevented, 0);
    assert.ok(!surfaceBox(t), "no surface");
    const ev = fireWin(t, "click", linkClick(fakeLink({ href: LINK_URL("boardBBB1") })));
    await settle(); await settle();
    assert.ok(linkTaken(ev));
    assert.ok(surfaceBox(t));
    assert.equal(h.entries.length, 2);
    assert.deepEqual(t.writes.openBlock, []);
  });
});

test("R7 F1: Shift, Cmd, Ctrl, Alt, the middle button, a drag, an edit and a link inside a board keep Roam's handling", async () => {
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    await surfInstall(t);
    knowBoards(BOARDS);
    const link = fakeLink({ uid: "boardBBB1" });
    for (const extra of [{ shiftKey: true }, { metaKey: true }, { ctrlKey: true }, { altKey: true }, { button: 1 }]) {
      const ev = fireWin(t, "click", linkClick(link, extra));
      assert.equal(ev.prevented + ev.stopped, 0, JSON.stringify(extra));
    }
    // A press that moved before the click: a drag or a text selection.
    fireWin(t, "pointerdown", { button: 0, clientX: 0, clientY: 0 });
    const drag = fireWin(t, "click", linkClick(link, { clientX: 20, clientY: 0 }));
    assert.equal(drag.prevented, 0, "a drag");
    t.doc.activeElement = { tagName: "TEXTAREA" };
    const editing = fireWin(t, "click", linkClick(link));
    assert.equal(editing.prevented, 0, "a block being edited");
    t.doc.activeElement = null;
    const inBoard = fireWin(t, "click", linkClick(fakeLink({ uid: "boardBBB1", inside: {} })));
    assert.equal(inBoard.prevented, 0, "the board view's own handler");
    const plain = fireWin(t, "click", linkClick({ closest: () => null }));
    assert.equal(plain.prevented, 0, "not a link");
    await settle();
    assert.ok(!surfaceBox(t), "no surface");
    assert.equal(h.entries.length, 1);
    assert.deepEqual(t.writes.openBlock, []);
  });
});

test("R7 F1: a Roam diagram, a restored board and a deleted board in the index go to Roam", async () => {
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    await surfInstall(t);
    const click = () => fireWin(t, "click", linkClick(fakeLink({ uid: "boardBBB1" })));
    knowBoards({ boardBBB1: { kind: "roam" } });
    assert.equal(click().prevented, 0, "a Roam diagram");
    knowBoards({ boardBBB1: { kind: "plexus", restored: true } });
    assert.equal(click().prevented, 0, "restored to a Roam diagram");
    knowBoards(BOARDS);
    t.strings.delete("boardBBB1");
    assert.equal(click().prevented, 0, "deleted since the index read it");
    await settle();
    assert.ok(!surfaceBox(t), "no surface");
    assert.equal(h.entries.length, 1);
  });
});

// R7 F2: the index is cold, or does not list the uid: one pull of the clicked block decides. Counts the decision pulls
// (BOARD_PULL) and every query.
const boardPulls = (t) => {
  const seen = { pulls: 0, q: 0 };
  const pull = t.host.api.data.pull;
  t.host.api.data.pull = (p, ref) => {
    if (p !== "[:block/string :block/props]") return pull(p, ref);
    seen.pulls += 1;
    const uid = ref?.[1];
    const string = t.strings.get(uid);
    return string == null ? null : { ":block/string": string, ":block/props": t.props.get(uid) ?? null };
  };
  const q = t.host.q;
  t.host.q = (...args) => { seen.q += 1; return q(...args); };
  return seen;
};

test("R7 F2: a cold index: a link to an enhanced board opens on the surface with one pull and no query", async () => {
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    await surfInstall(t);
    knowBoards(null);
    const seen = boardPulls(t);
    const ev = fireWin(t, "click", linkClick(fakeLink({ uid: "boardBBB1" })));
    assert.ok(linkTaken(ev), "the first click opens in place");
    assert.equal(seen.pulls, 1, "exactly one pull decides");
    assert.equal(seen.q, 0, "no query on the click");
    await settle(); await settle();
    poolAll(t);
    assert.ok(surfaceBox(t), "on the surface");
    assert.equal(t.views[0].args.session.uid, "boardBBB1");
    assert.equal(h.entries.length, 2);
    assert.deepEqual(t.writes.openBlock, []);
    // An index that is built but does not list the uid yet (a board made since): the same one pull.
    knowBoards({});
    const again = fireWin(t, "click", linkClick(fakeLink({ uid: "childBBB1" })));
    assert.ok(linkTaken(again));
    assert.equal(seen.pulls, 2);
    assert.equal(seen.q, 0);
  });
});

test("R7 F2: a cold index: a Roam diagram, a plain block, a restored board and a missing uid go to Roam after one pull each", async () => {
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    await surfInstall(t);
    knowBoards(null);
    const seen = boardPulls(t);
    t.strings.set("nativeDG1", "{{[[diagram]]:Native}}");
    t.strings.set("plainBLK1", "a plain block");
    t.strings.set("restoredB1", "{{[[diagram]]:Restored}}");
    t.props.set("restoredB1", { ":plexus": { ":native": true } });
    let n = 0;
    for (const uid of ["nativeDG1", "plainBLK1", "restoredB1", "missingU01"]) {
      const ev = fireWin(t, "click", linkClick(fakeLink({ uid })));
      n += 1;
      assert.equal(ev.prevented + ev.stopped, 0, uid);
      assert.equal(seen.pulls, n, `${uid}: one pull`);
    }
    assert.equal(seen.q, 0);
    await settle();
    assert.ok(!surfaceBox(t), "no surface");
    assert.equal(h.entries.length, 1);
  });
});

test("R7 F2: a warm index decides from memory: no decision pull", async () => {
  await withEnv(SURF, async (t) => {
    await surfInstall(t);
    knowBoards(BOARDS);
    const seen = boardPulls(t);
    const ev = fireWin(t, "click", linkClick(fakeLink({ uid: "boardBBB1" })));
    assert.ok(linkTaken(ev));
    knowBoards({ boardBBB1: { kind: "roam" } });
    fireWin(t, "click", linkClick(fakeLink({ uid: "boardBBB1" })));
    assert.equal(seen.pulls, 0, "the index answered both");
    assert.equal(seen.q, 0);
  });
});

test("R7 F1: link, board, Back, Forward: Back names the page and closes the surface without a route; Forward reopens", async () => {
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    await surfInstall(t);
    knowBoards(BOARDS);
    pageTitled(t, "pageHOME1", "Home page");
    // The board view reads its Back label when it builds its header: inside the open, not after it.
    const atMount = [];
    t.views.push = function push(view) { atMount.push(view.args.backInfo?.()?.label ?? null); return Array.prototype.push.call(this, view); };
    fireWin(t, "click", linkClick(fakeLink({ uid: "boardBBB1" })));
    await settle(); await settle();
    poolAll(t);
    assert.deepEqual(atMount, ["Back to Home page"], "named when the header is built");
    assert.equal(t.views[0].args.backInfo().label, "Back to Home page");
    t.views[0].args.onHistoryBack();
    await settle(); await settle();
    assert.ok(!surfaceBox(t), "closed");
    assert.equal(h.index, 0);
    assert.equal(globalThis.location.hash, SURF.hash);
    assert.equal(t.views[0].disposed, 0, "kept");
    h.forward();
    await settle(); await settle();
    assert.ok(surfaceBox(t), "Forward reopens");
    assert.equal(t.views.length, 1, "the kept view");
    assert.deepEqual(t.writes.openBlock, []);
  });
});

test("R7 F1: a link to the board inline on this page flips it in place (one mount); Back puts it back inline", async () => {
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    await surfInstall(t, { inline: true });
    knowBoards(BOARDS);
    const ev = fireWin(t, "click", linkClick(fakeLink({ uid: "boardAAA1" })));
    await settle(); await settle();
    assert.ok(linkTaken(ev));
    assert.equal(t.views.length, 1, "no second mount");
    assert.equal(lastFull(t.views[0]), true);
    assert.equal(h.entries.length, 2);
    h.back();
    await settle(); await settle();
    assert.equal(lastFull(t.views[0]), false);
    assert.equal(t.views[0].disposed, 0);
  });
});

test("R7 F1: a link to the board already on the surface, or full screen on its route, pulses its name: no entry, no mount", async () => {
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    await surfInstall(t);
    knowBoards(BOARDS);
    fireWin(t, "click", linkClick(fakeLink({ uid: "boardBBB1" })));
    await settle(); await settle();
    const crumb = t.doc.createElement("span");
    crumb.cls.add("pxd-crumb--current");
    t.views[0].args.mountEl.append(crumb);
    const again = fireWin(t, "click", linkClick(fakeLink({ uid: "boardBBB1" })));
    await settle();
    assert.ok(linkTaken(again));
    assert.ok(crumb.cls.has("pxd-link-pulse") || crumb.cls.has("pxd-link-pulse--still"), "the name pulses");
    assert.equal(h.entries.length, 2, "no second entry");
    assert.equal(t.views.length, 1);
  });
  await withEnv({ ...SURF, hash: "#/app/Svy/page/boardAAA1", settings: { "fullscreen-on-zoom": true } }, async (t) => {
    const h = n4History(t);
    await surfInstall(t, { inline: true });
    knowBoards(BOARDS);
    assert.equal(t.views[0].args.fullscreen, true);
    const ev = fireWin(t, "click", linkClick(fakeLink({ uid: "boardAAA1" })));
    await settle(); await settle();
    assert.ok(linkTaken(ev));
    assert.ok(!surfaceBox(t), "no surface");
    assert.equal(h.entries.length, 1);
    assert.equal(t.views.length, 1);
  });
});

test("R7 F1: a link in a card to a board opens it on the surface through onBoardLink; anything else is Roam's", async () => {
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    await surfInstall(t, { inline: true });
    knowBoards(BOARDS);
    const onBoardLink = t.views[0].args.onBoardLink;
    assert.equal(typeof onBoardLink, "function");
    assert.equal(onBoardLink("pageNOPE1", null), false);
    assert.equal(onBoardLink("boardBBB1", fakeLink({ uid: "boardBBB1" })), true);
    await settle(); await settle();
    assert.ok(surfaceBox(t));
    assert.equal(h.entries.length, 2);
    assert.deepEqual(t.writes.openBlock, []);
  });
});

test("R7 F1 off: the linkOnSurface flag, the setting and openOnSurface each leave every link to Roam", async () => {
  for (const settings of [
    { "speed-flags": '{"linkOnSurface":false}' },
    { "board-links-in-place": false },
    { "speed-flags": '{"openOnSurface":false}' },
  ]) {
    await withEnv({ ...SURF, settings: { ...SURF.settings, ...settings } }, async (t) => {
      const h = n4History(t);
      await surfInstall(t);
      knowBoards(BOARDS);
      const ev = fireWin(t, "click", linkClick(fakeLink({ uid: "boardBBB1" })));
      await settle();
      assert.equal(ev.prevented + ev.stopped, 0, JSON.stringify(settings));
      assert.ok(!surfaceBox(t), "no surface");
      assert.equal(h.entries.length, 1);
    });
  }
});

test("R7 F3: the same route on another site, or on a copied graph with the same uid, keeps the browser's handling; this graph's URL opens", async () => {
  await withEnv(SURF, async (t) => {
    const h = n4History(t);
    await surfInstall(t);
    knowBoards(BOARDS);
    onRoamOrigin();
    for (const href of [
      "https://evil.example/#/app/Svy/page/boardBBB1",
      "https://roamresearch.com.evil.example/#/app/Svy/page/boardBBB1",
      "https://roamresearch.com/#/app/Copy/page/boardBBB1",
    ]) {
      const ev = fireWin(t, "click", linkClick(fakeLink({ href })));
      assert.equal(ev.prevented + ev.stopped, 0, href);
    }
    await settle();
    assert.ok(!surfaceBox(t), "no surface");
    assert.equal(h.entries.length, 1);
    const ev = fireWin(t, "click", linkClick(fakeLink({ href: LINK_URL("boardBBB1") })));
    assert.ok(linkTaken(ev), "this graph's URL on this origin still opens");
    await settle(); await settle();
    assert.ok(surfaceBox(t));
  });
});

test("R7 F3: a mouseover off any link costs one closest walk: no flag read, no index lookup", async () => {
  await withEnv(SURF, async (t) => {
    n4History(t);
    await surfInstall(t);
    const timers = new Map();
    let next = 1;
    t.env.win.setTimeout = (fn, ms) => { const id = next++; timers.set(id, { fn, ms }); return id; };
    t.env.win.clearTimeout = (id) => timers.delete(id);
    let lookups = 0;
    shell().index = () => { lookups += 1; return { get: (uid) => BOARDS[uid] ?? null }; };
    const walks = [];
    const plain = { closest: (sel) => { walks.push(sel); return null; } };
    for (let i = 0; i < 5; i++) fireWin(t, "mouseover", { target: plain });
    assert.deepEqual(walks, ["a", "a", "a", "a", "a"], "one walk per event");
    assert.equal(lookups, 0, "no board lookup");
    // A link still warms (the cheap step lets it through).
    fireWin(t, "mouseover", { target: fakeLink({ uid: "boardBBB1" }) });
    assert.equal(lookups, 1);
    assert.equal(timers.size, 1);
  });
});

test("R7 F1: resting on a board link warms it after 150 ms; leaving the link cancels the timer", async () => {
  await withEnv(SURF, async (t) => {
    n4History(t);
    await surfInstall(t);
    knowBoards(BOARDS);
    const timers = new Map();
    let next = 1;
    t.env.win.setTimeout = (fn, ms) => { const id = next++; timers.set(id, { fn, ms }); return id; };
    t.env.win.clearTimeout = (id) => timers.delete(id);
    fireWin(t, "mouseover", { target: fakeLink({ uid: "boardBBB1" }) });
    assert.deepEqual([...timers.values()].map((x) => x.ms), [150]);
    fireWin(t, "mouseover", { target: fakeLink({ uid: "boardBBB1" }) });
    assert.equal(timers.size, 1, "the same link keeps its timer");
    fireWin(t, "mouseover", { target: { closest: () => null } });
    assert.equal(timers.size, 0, "left: cancelled");
    fireWin(t, "mouseover", { target: fakeLink({ uid: "pageNOPE1" }) });
    assert.equal(timers.size, 0, "not a board: nothing to warm");
  });
});
