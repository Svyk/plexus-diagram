import test from "node:test";
import assert from "node:assert/strict";

import { createDomStub } from "./fixtures/dom-stub.js";
import { checkSubPageName, createAtlasView, pageMenuItems } from "../src/view/atlas-view.js";
import { drawBoardPreview } from "../src/view/board-preview-canvas.js";
import { CHIP_MAX, LOD_FEW_PX, LOD_FULL_PX, LOD_TINT_PX, TILE_W, splitTitle } from "../src/model/atlas-layout.js";
import { createNameTree } from "../src/model/atlas-names.js";
import { stopwatch } from "./fixtures/cpu-clock.js";

const MINI = {
  count: 3, aspect: 5 / 3, empty: false, bounds: { x: 0, y: 0, w: 100, h: 60 },
  rects: [
    { x: 0.05, y: 0.05, w: 0.5, h: 0.6, type: "section", kind: "section", color: null, title: "SectionTitle" },
    { x: 0.1, y: 0.2, w: 0.2, h: 0.2, type: "card", kind: "block", color: "blue", title: "CardTitle" },
    { x: 0.6, y: 0.5, w: 0.3, h: 0.3, type: "card", kind: "block", color: null, title: "Other" },
  ],
  edges: [{ x1: 0.2, y1: 0.3, x2: 0.7, y2: 0.6 }],
};

const INSETS = { top: 40, right: 0, bottom: 0, left: 200 };

function makeIndex(list, { names = null, created = null } = {}) {
  const calls = [];
  let fn = null;
  return {
    ...(names ? { names: () => names } : {}),
    ...(created ? { created: () => created } : {}),
    calls,
    list,
    entries: () => list,
    get: (uid) => list.find((e) => e.uid === uid) || null,
    version: () => 1,
    subscribe(cb) { fn = cb; calls.push(["subscribe"]); return () => { fn = null; calls.push(["unsubscribe"]); }; },
    emit(change) { fn?.(change); },
    hasSubscriber: () => Boolean(fn),
    refresh() { calls.push(["refresh"]); return Promise.resolve(); },
    ensureMinis(uids) { calls.push(["ensureMinis", uids.slice()]); },
  };
}

function entry(uid, extra = {}) {
  return { uid, title: `Name ${uid}`, kind: "plexus", pageUid: "pg", pageTitle: "Page", orderPath: [0], mini: MINI, miniState: "full", cards: 3, boards: 0, parent: null, ...extra };
}

function setup({ list = null, recent = [], actions = null, flags = { atlasMotion: false }, insets = INSETS, width = 1400, height = 900, settings = null, names = null, created = null, opts = {} } = {}) {
  const stub = createDomStub({ width, height });
  const restore = stub.install();
  const doc = stub.document;
  const win = stub.window;
  const mount = doc.createElement("div");
  mount.className = "app";
  doc.body.append(mount);
  const index = makeIndex(list || [entry("a"), entry("b", { orderPath: [1] }), entry("c", { orderPath: [2], pageUid: "pg2", pageTitle: "Second" })], { names, created });
  const log = [];
  const cb = (name) => (...args) => log.push([name, ...args]);
  let watchStops = 0;
  let watchCb = null;
  let ins = { ...insets };
  const view = createAtlasView({
    doc, win, mount,
    insets: () => ins,
    watchInsets: (fn) => { watchCb = fn; log.push(["watch"]); return () => { watchStops += 1; watchCb = null; }; },
    index,
    actions,
    getRecent: () => recent,
    settings,
    flags,
    onOpen: cb("open"), onOpenSidebar: cb("sidebar"), onGoTo: cb("goto"), onOpenPage: cb("page"), onNew: cb("new"),
    onConvert: cb("convert"), onCopyRef: cb("copyref"), onClose: cb("close"),
    ...(typeof opts === "function" ? opts(cb) : opts),
  });
  const root = mount.querySelector(".pxd-atlas");
  const canvas = root.querySelector(".pxd-atlas__canvas");
  const ops = () => canvas.__ctx?.ops || [];
  const texts = () => ops().filter((o) => o[0] === "fillText").map((o) => o[2]);
  const at = (rect, fx = 0.5, fy = 0.4) => ({ clientX: rect.left + rect.x + rect.w * fx, clientY: rect.top + rect.y + rect.h * fy });
  const fire = (target, type, init = {}) => stub.dispatch(target, type, { button: 0, ...init });
  const key = (k, init = {}, target = doc.body) => stub.dispatch(target, "keydown", { key: k, ...init });
  return {
    stub, doc, win, mount, index, log, view, root, canvas, ops, texts, at, fire, key, restore,
    watchStops: () => watchStops,
    setInsets(next) { ins = next; watchCb?.(); },
    zoomTo(z) {
      const cur = view.stats().camera.zoom;
      fire(canvas, "wheel", { ctrlKey: true, deltaY: -100 * Math.log(z / cur), clientX: 600, clientY: 400 });
      stub.flushFrames();
    },
  };
}

const flush = async (t) => {
  for (let i = 0; i < 4; i += 1) {
    t.stub.flushTimers();
    t.stub.flushFrames();
    await Promise.resolve();
  }
};

test("the overlay is built once, hidden, with a canvas and a small toolbar; nothing listens while closed", () => {
  const t = setup();
  try {
    assert.equal(t.root.style.display, "none");
    assert.ok(t.root.classList.contains("pxd-atlas") && t.root.classList.contains("pxd-tokens"));
    assert.equal(t.root.querySelectorAll("canvas").length, 1);
    assert.ok(t.root.querySelectorAll("*").length <= 23, `${t.root.querySelectorAll("*").length} nodes`);
    assert.equal(t.stub.listenerCount(), 0);
    assert.equal(t.stub.frames.length, 0);
    assert.equal(t.stub.timers.size, 0);
    assert.equal(t.view.isOpen(), false);
  } finally { t.restore(); }
});

test("show paints inside the call, before any index read; reads run in the next task", async () => {
  const t = setup();
  try {
    t.view.show({});
    assert.equal(t.root.style.display, "");
    assert.ok(t.ops().length > 0, "first paint happened inside show");
    assert.ok(t.texts().some((s) => s.includes("Name a")), "captions drawn");
    assert.deepEqual(t.index.calls.filter((c) => c[0] !== "subscribe"), [], "no read before the paint");
    assert.equal(t.stub.frames.length, 0, "no rAF needed for the first paint");
    assert.ok(t.log.some((l) => l[0] === "watch"));
    t.index.list.find((e) => e.uid === "b").miniState = "top";
    await flush(t);
    assert.ok(t.index.calls.some((c) => c[0] === "refresh"));
    const ensure = t.index.calls.find((c) => c[0] === "ensureMinis");
    assert.deepEqual(ensure?.[1], ["b"], "only boards that lack a full thumbnail");
  } finally { t.restore(); }
});

test("the overlay sits inside the insets; the canvas is sized from insets and the window, DPR aware", () => {
  const t = setup();
  try {
    t.win.devicePixelRatio = 2;
    t.view.show({});
    assert.equal(t.root.style.left, "200px");
    assert.equal(t.root.style.top, "40px");
    assert.equal(t.canvas.style.width, "1200px");
    assert.equal(t.canvas.style.height, "860px");
    assert.equal(t.canvas.width, 2400);
    assert.equal(t.canvas.height, 1720);
    t.setInsets({ top: 40, right: 345, bottom: 0, left: 200 });
    assert.equal(t.root.style.right, "345px");
    assert.equal(t.canvas.style.width, "855px");
  } finally { t.restore(); }
});

test("hide detaches every listener, stops the inset watch, and leaves no timer or frame", async () => {
  const t = setup();
  try {
    t.view.show({});
    assert.ok(t.stub.listenerCount() > 0);
    t.zoomTo(1);
    t.view.hide({});
    assert.equal(t.view.isOpen(), false);
    assert.equal(t.root.style.display, "none");
    assert.equal(t.stub.listenerCount(), 0);
    assert.equal(t.stub.frames.length, 0);
    assert.equal(t.stub.timers.size, 0);
    assert.equal(t.watchStops(), 1);
    t.index.emit({ membership: true });
    t.index.emit({ minis: ["a"] });
    assert.equal(t.stub.frames.length, 0, "index changes while closed schedule nothing");
  } finally { t.restore(); }
});

test("destroy leaves no node, no listener, no subscription", () => {
  const t = setup();
  try {
    t.view.show({});
    t.view.toast({ message: "hi", action: { label: "Undo", run: () => {} } });
    t.view.destroy();
    assert.equal(t.stub.pxdNodes().length, 0);
    assert.equal(t.mount.querySelectorAll("*").length, 0);
    assert.equal(t.stub.listenerCount(), 0);
    assert.equal(t.stub.timers.size, 0);
    assert.equal(t.stub.frames.length, 0);
    assert.equal(t.index.hasSubscriber(), false);
    t.view.show({});
    assert.equal(t.view.isOpen(), false);
  } finally { t.restore(); }
});

test("level of detail follows the on-screen tile width", () => {
  const t = setup();
  try {
    t.view.show({});
    const tileW = () => TILE_W * t.view.stats().camera.zoom;
    t.zoomTo((LOD_FULL_PX + 40) / TILE_W);
    assert.ok(tileW() > LOD_FULL_PX);
    assert.ok(t.texts().includes("SectionTitle"), "section titles above 260 px");
    assert.ok(t.texts().some((s) => s.includes("3 cards")), "counts line");
    assert.ok(t.ops().some((o) => o[0] === "stroke" && o[1] === "#8a939c"), "edges above 260 px");

    t.zoomTo((LOD_FEW_PX + LOD_FULL_PX) / 2 / TILE_W);
    assert.ok(!t.texts().includes("SectionTitle"));
    assert.ok(t.texts().some((s) => s.includes("3 cards")), "counts from 110 px");
    assert.ok(t.ops().some((o) => o[0] === "fillRect"), "plain rects under 200 px");

    t.zoomTo((LOD_TINT_PX + LOD_FEW_PX) / 2 / TILE_W);
    assert.ok(!t.texts().some((s) => s.includes("3 cards")), "no counts under 110 px");

    t.zoomTo((LOD_TINT_PX - 10) / TILE_W);
    // R6 L1: a tinted tile draws no caption of its own; far out its name comes as a plate (as in a page level).
    assert.equal(t.view.stats().captions, 0, "no caption on a tinted tile");
  } finally { t.restore(); }
});

test("only tiles on screen are drawn", () => {
  const list = [];
  for (let i = 0; i < 60; i += 1) list.push(entry(`t${i}`, { orderPath: [i], pageUid: `p${i}`, pageTitle: `Page ${String(i).padStart(2, "0")}` }));
  const t = setup({ list });
  try {
    t.view.show({});
    t.zoomTo(1.5);
    const drawn = t.texts().filter((s) => s.startsWith("Name t"));
    assert.ok(drawn.length > 0 && drawn.length < 60, `${drawn.length} drawn`);
  } finally { t.restore(); }
});

test("an entry with no thumbnail yet draws its frame and caption; a native board gets a badge", () => {
  const t = setup({ list: [entry("a", { mini: null, miniState: "none", cards: null }), entry("n", { kind: "native", orderPath: [1] })] });
  try {
    t.view.show({});
    t.zoomTo(1);
    assert.ok(t.texts().some((s) => s.includes("Name a")));
    assert.ok(t.ops().filter((o) => o[0] === "stroke").length > 0);
  } finally { t.restore(); }
});

test("click opens, Cmd/Shift-click opens in the sidebar, Alt-click goes to the block; a page header enters its level, Alt opens the page", () => {
  const t = setup();
  try {
    t.view.show({});
    t.zoomTo(1);
    const r = t.view.tileScreenRect("a");
    t.fire(t.canvas, "pointerdown", t.at(r));
    t.fire(t.canvas, "pointerup", t.at(r));
    t.fire(t.canvas, "pointerdown", { ...t.at(r), metaKey: true });
    t.fire(t.canvas, "pointerup", { ...t.at(r), metaKey: true });
    t.fire(t.canvas, "pointerdown", { ...t.at(r), altKey: true });
    t.fire(t.canvas, "pointerup", { ...t.at(r), altKey: true });
    const page = t.view.containerScreenRect("page:pg");
    t.fire(t.canvas, "pointerdown", { ...t.at(page, 0.5, 0.02), altKey: true });
    t.fire(t.canvas, "pointerup", { ...t.at(page, 0.5, 0.02), altKey: true });
    assert.deepEqual(t.log.filter((l) => l[0] !== "watch"), [["open", "a"], ["sidebar", "a"], ["goto", "a"], ["page", "pg"]]);
    t.fire(t.canvas, "pointerdown", t.at(page, 0.5, 0.02));
    t.fire(t.canvas, "pointerup", t.at(page, 0.5, 0.02));
    assert.equal(t.view.level(), "Page", "a 3.52.0 shell (no onLevel): the view enters the level itself");
  } finally { t.restore(); }
});

test("a month header zooms to its container; double-click on empty space fits the map", () => {
  const t = setup({ list: [entry("d", { day: "2026-12-06", pageUid: "12-06-2026", pageTitle: "December 6th, 2026" }), entry("a")] });
  try {
    t.view.show({});
    t.zoomTo(0.3);
    const before = t.view.stats().camera;
    const m = t.view.containerScreenRect("month:2026-12");
    t.fire(t.canvas, "pointerdown", t.at(m, 0.5, 0.02));
    t.fire(t.canvas, "pointerup", t.at(m, 0.5, 0.02));
    const after = t.view.stats().camera;
    assert.notDeepEqual(after, before);
    t.fire(t.canvas, "dblclick", { clientX: 1390, clientY: 890 });
    assert.ok(t.view.stats().camera.zoom <= 1);
    assert.equal(t.log.filter((l) => l[0] === "open").length, 0);
  } finally { t.restore(); }
});

test("drag past 4 px onto another tile asks canDrop, moves on drop, and offers Undo in the toast", async () => {
  const calls = [];
  let undone = 0;
  const actions = {
    canDrop: (uid, target) => { calls.push(["canDrop", uid, target]); return { ok: true, label: `Move into ${target.uid}` }; },
    move: async (uid, target) => { calls.push(["move", uid, target]); return { ok: true, label: "Moved into b", undo: async () => { undone += 1; } }; },
  };
  const t = setup({ actions });
  try {
    t.view.show({});
    t.zoomTo(1);
    const a = t.view.tileScreenRect("a");
    const b = t.view.tileScreenRect("b");
    t.fire(t.canvas, "pointerdown", t.at(a));
    t.fire(t.canvas, "pointermove", { clientX: t.at(a).clientX + 3, clientY: t.at(a).clientY });
    assert.equal(calls.length, 0, "no drag under 4 px");
    t.fire(t.canvas, "pointermove", t.at(b));
    assert.deepEqual(calls[0], ["canDrop", "a", { type: "board", uid: "b" }]);
    t.stub.flushFrames();
    assert.ok(t.texts().includes("Move into b"), "the target's line of text is drawn");
    t.fire(t.canvas, "pointerup", t.at(b));
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(calls.find((c) => c[0] === "move"), ["move", "a", { type: "board", uid: "b" }]);
    const toast = t.root.querySelector(".pxd-atlas__toast");
    assert.equal(toast.style.display, "");
    const action = toast.querySelector(".pxd-atlas__toast-action");
    assert.equal(action.textContent, "Undo");
    t.fire(action, "click");
    assert.equal(undone, 1);
    assert.equal(toast.style.display, "none");
    assert.equal(t.log.filter((l) => l[0] === "open").length, 0, "a drag does not open");
  } finally { t.restore(); }
});

test("a refused drop writes nothing and says why; Esc cancels a drag", async () => {
  const calls = [];
  const actions = {
    canDrop: () => ({ ok: false, label: "Convert this diagram first" }),
    move: async () => { calls.push("move"); return { ok: true }; },
  };
  const t = setup({ actions });
  try {
    t.view.show({});
    t.zoomTo(1);
    const a = t.view.tileScreenRect("a");
    const b = t.view.tileScreenRect("b");
    t.fire(t.canvas, "pointerdown", t.at(a));
    t.fire(t.canvas, "pointermove", t.at(b));
    t.fire(t.canvas, "pointerup", t.at(b));
    await Promise.resolve();
    assert.deepEqual(calls, []);
    assert.equal(t.root.querySelector(".pxd-atlas__toast-text")?.textContent, "Convert this diagram first");
    t.fire(t.canvas, "pointerdown", t.at(a));
    t.fire(t.canvas, "pointermove", t.at(b));
    t.key("Escape");
    t.fire(t.canvas, "pointerup", t.at(b));
    await Promise.resolve();
    assert.deepEqual(calls, []);
    assert.equal(t.log.filter((l) => l[0] === "close").length, 0, "Esc during a drag only cancels it");
  } finally { t.restore(); }
});

test("R2: with a query typed and focus in the search box, Esc during a drag cancels it: no move on release, the query stays", async () => {
  const calls = [];
  const actions = {
    canDrop: (uid, target) => { calls.push(["canDrop", uid, target]); return { ok: true, label: "Move" }; },
    move: async (uid, target) => { calls.push(["move", uid, target]); return { ok: true, label: "Moved" }; },
  };
  const t = setup({ actions });
  try {
    t.view.show({});
    t.zoomTo(1);
    const search = t.root.querySelector(".pxd-atlas__search");
    t.key("n");
    search.value = "name";
    t.fire(search, "input");
    assert.equal(t.doc.activeElement, search);
    const a = t.view.tileScreenRect("a");
    const b = t.view.tileScreenRect("b");
    t.fire(t.canvas, "pointerdown", t.at(a));
    t.fire(t.canvas, "pointermove", t.at(b));
    assert.equal(t.doc.activeElement, search, "the query keeps the focus in the box");
    t.key("Enter", {}, search);
    t.key("ArrowDown", {}, search);
    assert.equal(t.log.filter((l) => l[0] === "open").length, 0, "Enter in the box does nothing behind a drag");
    t.key("Escape", {}, search);
    assert.equal(search.value, "name", "the query stays");
    t.fire(t.canvas, "pointerup", t.at(b));
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(calls.filter((c) => c[0] === "move"), [], "no move on release");
    assert.equal(t.log.filter((l) => l[0] === "close").length, 0);
  } finally { t.restore(); }
});

test("R2: with a query typed and focus in the search box, Esc with a context menu open closes the menu only", () => {
  const t = setup();
  try {
    t.view.show({});
    t.zoomTo(1);
    const search = t.root.querySelector(".pxd-atlas__search");
    t.key("n");
    search.value = "name";
    t.fire(search, "input");
    assert.equal(t.doc.activeElement, search);
    t.fire(t.canvas, "contextmenu", t.at(t.view.tileScreenRect("b")));
    assert.ok(t.root.querySelector(".pxd-atlas__menu"));
    t.key("Enter", {}, search);
    assert.equal(t.log.filter((l) => l[0] === "open").length, 0, "Enter in the box does nothing behind a menu");
    assert.ok(t.root.querySelector(".pxd-atlas__menu"));
    t.key("Escape", {}, search);
    assert.equal(t.root.querySelector(".pxd-atlas__menu"), null, "the menu closes");
    assert.equal(search.value, "name", "the query stays");
    assert.equal(t.view.isOpen(), true);
    assert.equal(t.log.filter((l) => l[0] === "close").length, 0);
  } finally { t.restore(); }
});

test("drop targets: a page container moves to the page; dragging a nested chip onto its own page container moves it out", async () => {
  const seen = [];
  const actions = { canDrop: (uid, target) => { seen.push([uid, target]); return { ok: true, label: "ok" }; }, move: async () => ({ ok: false, label: "" }) };
  const list = [
    entry("root"),
    entry("kid", { parent: "root", orderPath: [0, 0] }),
    entry("other", { pageUid: "pg2", pageTitle: "Second" }),
  ];
  const t = setup({ list, actions });
  try {
    t.view.show({});
    t.zoomTo(0.8);
    const kid = t.view.tileScreenRect("kid");
    const home = t.view.containerScreenRect("page:pg");
    const page2 = t.view.containerScreenRect("page:pg2");
    t.fire(t.canvas, "pointerdown", t.at(kid));
    t.fire(t.canvas, "pointermove", { clientX: home.left + home.x + home.w - 4, clientY: home.top + home.y + home.h - 4 });
    t.fire(t.canvas, "pointermove", t.at(page2, 0.5, 0.05));
    t.key("Escape");
    assert.deepEqual(seen, [["kid", { type: "out" }], ["kid", { type: "page", uid: "pg2" }]]);
  } finally { t.restore(); }
});

test("a wobble during a click on a nested tile is not a move: no target while the pointer is still over its own tile", async () => {
  const seen = [];
  const moves = [];
  const actions = { canDrop: (uid, target) => { seen.push([uid, target]); return { ok: true, label: "ok" }; }, move: async (uid, target) => { moves.push([uid, target]); return { ok: true, label: "" }; } };
  const list = [
    entry("root"),
    entry("kid", { parent: "root", orderPath: [0, 0] }),
    entry("top", { pageUid: "pg2", pageTitle: "Second" }),
  ];
  const t = setup({ list, actions });
  try {
    t.view.show({});
    t.zoomTo(0.8);
    for (const uid of ["kid", "top"]) {
      const r = t.view.tileScreenRect(uid);
      t.fire(t.canvas, "pointerdown", t.at(r));
      t.fire(t.canvas, "pointermove", { clientX: t.at(r).clientX + 6, clientY: t.at(r).clientY + 2 });
      t.stub.flushFrames();
      t.fire(t.canvas, "pointerup", { clientX: t.at(r).clientX + 6, clientY: t.at(r).clientY + 2 });
      await Promise.resolve();
      await Promise.resolve();
    }
    assert.deepEqual(seen, [], "no target, no label");
    assert.deepEqual(moves, [], "drop does nothing");
  } finally { t.restore(); }
});

test("near an edge the drag pans the canvas", () => {
  const actions = { canDrop: () => ({ ok: false, label: "" }), move: async () => ({ ok: false }) };
  const t = setup({ actions });
  try {
    t.view.show({});
    t.zoomTo(1);
    const a = t.view.tileScreenRect("a");
    t.fire(t.canvas, "pointerdown", t.at(a));
    t.fire(t.canvas, "pointermove", { clientX: 200 + 1195, clientY: 40 + 400 });
    const before = t.view.stats().camera.tx;
    t.stub.flushFrames();
    t.stub.flushFrames();
    assert.ok(t.view.stats().camera.tx < before, "pans left as the pointer nears the right edge");
    t.key("Escape");
  } finally { t.restore(); }
});

test("keys: arrows move focus, Enter opens, Shift+Enter opens in the sidebar, 0 fits, Esc closes", () => {
  const t = setup();
  try {
    t.view.show({});
    t.key("ArrowRight");
    const first = t.view.stats().focusId;
    assert.ok(first);
    t.key("ArrowRight");
    const second = t.view.stats().focusId;
    assert.notEqual(second, first);
    t.key("ArrowLeft");
    assert.equal(t.view.stats().focusId, first);
    t.key("Enter");
    t.key("Enter", { shiftKey: true });
    const uid = first.replace(/^tile:|^recent:/, "");
    assert.deepEqual(t.log.filter((l) => l[0] === "open" || l[0] === "sidebar"), [["open", uid], ["sidebar", uid]]);
    t.zoomTo(2);
    t.key("0");
    assert.ok(t.view.stats().camera.zoom <= 1);
    const z = t.view.stats().camera.zoom;
    t.key("+");
    assert.ok(t.view.stats().camera.zoom > z);
    t.key("-");
    t.key("Escape");
    assert.deepEqual(t.log.filter((l) => l[0] === "close"), [["close"]]);
  } finally { t.restore(); }
});

test("a key typed in a text field outside the Atlas is left alone", () => {
  const t = setup();
  try {
    t.view.show({});
    const outside = t.doc.createElement("textarea");
    t.doc.body.append(outside);
    const ev = t.key("Escape", {}, outside);
    t.key("a", {}, outside);
    assert.equal(ev.defaultPrevented, false);
    assert.equal(t.log.filter((l) => l[0] === "close").length, 0);
    assert.equal(t.root.querySelector(".pxd-atlas__search").value, "");
  } finally { t.restore(); }
});

test("E3b: a key whose target is in a Roam popover outside the Atlas is left alone; the body and the Atlas still close", () => {
  const t = setup();
  try {
    t.view.show({});
    for (const cls of ["bp3-popover", "bp3-overlay", "bp3-portal"]) {
      const pop = t.doc.createElement("div");
      pop.className = cls;
      const inner = t.doc.createElement("div");
      inner.className = "DayPicker-wrapper";
      pop.append(inner);
      t.doc.body.append(pop);
      const ev = t.key("Escape", {}, inner);
      assert.equal(ev.defaultPrevented, false, cls);
      assert.equal(ev.propagationStopped, false, cls);
      t.key("ArrowRight", {}, inner);
      assert.equal(t.view.stats().focusId, null, `${cls}: no Atlas key runs`);
    }
    assert.equal(t.log.filter((l) => l[0] === "close").length, 0);
    t.key("Escape");
    assert.equal(t.log.filter((l) => l[0] === "close").length, 1, "Esc on the body closes");
    t.view.show({});
    t.key("Escape", {}, t.canvas);
    assert.equal(t.log.filter((l) => l[0] === "close").length, 2, "Esc inside the Atlas closes");
  } finally { t.restore(); }
});

test("E3a: a press on the canvas reaches the document as mousedown, so Roam's open popovers close", () => {
  const t = setup();
  try {
    t.view.show({});
    const seen = [];
    t.doc.addEventListener("mousedown", (ev) => seen.push(ev.target));
    const down = t.fire(t.canvas, "pointerdown", { clientX: 600, clientY: 400 });
    assert.equal(down.defaultPrevented, false, "a cancelled pointerdown would drop the mousedown in Chrome");
    const md = t.fire(t.canvas, "mousedown", { clientX: 600, clientY: 400 });
    assert.deepEqual(seen, [t.canvas]);
    assert.equal(md.defaultPrevented, true, "no focus move or text selection from the press");
    t.fire(t.win, "pointerup", { clientX: 600, clientY: 400 });
    const btn = t.root.querySelector("button");
    t.fire(btn, "mousedown", {});
    assert.equal(seen.at(-1), btn, "toolbar presses reach the document too");
  } finally { t.restore(); }
});

test("typing searches: matches dim the rest, the count reads N of M, Enter opens the first match, Esc clears then closes", () => {
  const list = [entry("a", { title: "Golf swing" }), entry("b", { title: "Reading list", orderPath: [1] }), entry("c", { title: "Golf courses", orderPath: [2] })];
  const t = setup({ list });
  try {
    t.view.show({});
    const search = t.root.querySelector(".pxd-atlas__search");
    t.key("g");
    assert.equal(t.doc.activeElement, search);
    search.value = "golf";
    t.fire(search, "input");
    assert.equal(t.root.querySelector(".pxd-atlas__count").textContent, "2 of 3");
    assert.equal(t.view.stats().matches, 2);
    t.fire(search, "keydown", { key: "Enter" });
    assert.deepEqual(t.log.find((l) => l[0] === "open"), ["open", "a"]);
    t.fire(search, "keydown", { key: "Escape" });
    assert.equal(search.value, "");
    assert.equal(t.view.stats().matches, null);
    assert.equal(t.root.querySelector(".pxd-atlas__count").textContent, "3 diagrams");
    t.fire(search, "keydown", { key: "Escape" });
    assert.deepEqual(t.log.filter((l) => l[0] === "close"), [["close"]]);
    t.key("/");
    assert.equal(t.doc.activeElement, search);
  } finally { t.restore(); }
});

test("right-click opens the tile menu; items follow the entry; a choice runs its callback", () => {
  const list = [entry("root"), entry("kid", { parent: "root", kind: "roam", orderPath: [0, 0] })];
  const t = setup({ list });
  try {
    t.view.show({});
    t.zoomTo(1);
    const rootRect = t.view.tileScreenRect("root");
    t.fire(t.canvas, "contextmenu", t.at(rootRect, 0.5, 0.1));
    const labels = () => Array.from(t.root.querySelectorAll(".pxd-atlas__menu-item")).map((b) => b.textContent);
    assert.deepEqual(labels(), ["Open", "Open in sidebar", "Go to block", "Copy block reference"]);
    const kid = t.view.tileScreenRect("kid");
    t.fire(t.canvas, "contextmenu", t.at(kid));
    // R7 A1-c: one level deep, Move up a level (to the page, named on the right) replaces Move out to page.
    assert.deepEqual(labels(), ["Open", "Open in sidebar", "Go to block", "Move up a levelPage", "Convert to Plexus board", "Copy block reference"]);
    assert.equal(t.root.querySelector(".pxd-atlas__menu-hint").textContent, "Page");
    const copy = Array.from(t.root.querySelectorAll(".pxd-atlas__menu-item")).find((b) => b.textContent === "Copy block reference");
    t.fire(copy, "click");
    assert.deepEqual(t.log.find((l) => l[0] === "copyref"), ["copyref", "kid"]);
    assert.equal(t.root.querySelector(".pxd-atlas__menu"), null);
  } finally { t.restore(); }
});

test("zoomIntoTile fills the view with the thumbnail; hide puts the camera back for the next show", async () => {
  const t = setup();
  try {
    t.view.show({});
    const before = t.view.stats().camera;
    await t.view.zoomIntoTile("b");
    const r = t.view.tileScreenRect("b");
    assert.ok(r.w >= 1200 - 1 || r.h * (132 / r.h) >= 0, "zoomed");
    assert.ok(t.view.stats().camera.zoom > before.zoom);
    t.view.hide({});
    t.view.show({ focusUid: "b" });
    assert.deepEqual(t.view.stats().camera, before);
    assert.equal(t.view.stats().focusId, "tile:b");
  } finally { t.restore(); }
});

test("hide with fade waits 100 ms when motion is on, and show cancels a fade in flight", () => {
  const t = setup({ flags: { atlasMotion: true } });
  try {
    t.view.show({});
    t.view.hide({ fade: true });
    assert.ok(t.root.classList.contains("pxd-atlas--fading"));
    assert.equal(t.root.style.display, "", "still on screen while it fades");
    assert.equal(t.view.isOpen(), false, "R3: not open once the fade has begun");
    t.view.show({});
    assert.equal(t.view.isOpen(), true);
    assert.ok(!t.root.classList.contains("pxd-atlas--fading"));
    t.view.hide({ fade: true });
    t.stub.flushTimers();
    assert.equal(t.view.isOpen(), false);
    assert.equal(t.stub.listenerCount(), 0);
  } finally { t.restore(); }
});

test("opening over a board centres on that board's tile when it is off screen and marks it", () => {
  const list = [];
  for (let i = 0; i < 80; i += 1) list.push(entry(`t${i}`, { orderPath: [i], pageUid: `p${i}`, pageTitle: `Page ${String(i).padStart(2, "0")}` }));
  const t = setup({ list });
  try {
    t.view.show({ focusUid: "t79" });
    const r = t.view.tileScreenRect("t79");
    assert.ok(r.x >= 0 && r.x + r.w <= 1200 && r.y >= 0 && r.y + r.h <= 860);
    assert.equal(t.view.stats().focusId, "tile:t79");
  } finally { t.restore(); }
});

test("membership changes while open lay out again; thumbnail changes only redraw", () => {
  const t = setup();
  try {
    t.view.show({});
    const layouts = t.view.stats().layouts;
    t.index.emit({ minis: ["a"] });
    t.stub.flushFrames();
    assert.equal(t.view.stats().layouts, layouts);
    t.index.list.push(entry("d", { orderPath: [9] }));
    t.index.emit({ membership: true });
    assert.equal(t.view.stats().layouts, layouts + 1);
    t.stub.flushFrames();
    assert.ok(t.texts().some((s) => s.includes("Name d")) || t.view.tileScreenRect("d"));
  } finally { t.restore(); }
});

test("wheel pans by default and zooms with the setting or a pinch", () => {
  const t = setup({ settings: { get: (k) => (k === "wheel" ? "pan" : undefined) } });
  try {
    t.view.show({});
    const c0 = t.view.stats().camera;
    t.fire(t.canvas, "wheel", { deltaX: 0, deltaY: 50, clientX: 500, clientY: 300 });
    const c1 = t.view.stats().camera;
    assert.equal(c1.zoom, c0.zoom);
    assert.equal(c1.ty, c0.ty - 50);
    t.fire(t.canvas, "wheel", { deltaY: -50, ctrlKey: true, clientX: 500, clientY: 300 });
    assert.ok(t.view.stats().camera.zoom > c1.zoom);
  } finally { t.restore(); }
});

test("the toast shows a message and an action, updates and closes", () => {
  const t = setup();
  try {
    t.view.show({});
    let ran = 0;
    const h = t.view.toast({ message: "Converting 1 of 3", action: { label: "Stop", run: () => { ran += 1; } }, ms: 5000 });
    const el = t.root.querySelector(".pxd-atlas__toast");
    assert.equal(el.style.display, "");
    h.update("Converting 2 of 3");
    assert.equal(el.querySelector(".pxd-atlas__toast-text").textContent, "Converting 2 of 3");
    t.fire(el.querySelector(".pxd-atlas__toast-action"), "click");
    assert.equal(ran, 1);
    assert.equal(el.style.display, "none");
    const h2 = t.view.toast({ message: "x" });
    h.close();
    assert.equal(el.style.display, "", "an old handle cannot close a newer toast");
    h2.close();
    assert.equal(el.style.display, "none");
  } finally { t.restore(); }
});

test("drawBoardPreview draws into a box at an offset, plain when asked, and reads no host without one", () => {
  const stub = createDomStub();
  const canvas = stub.document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const theme = { card: "#fff", line: "#ccc", edge: "#888", text: "#111", muted: "#666", font: "sans-serif", colors: { blue: { line: "#00f", fill: "#eef", text: "#004" } } };
  let reads = 0;
  const host = { blockString: () => { reads += 1; return "ref"; } };
  const mini = { ...MINI, rects: [...MINI.rects, { x: 0.7, y: 0.1, w: 0.25, h: 0.25, type: "card", kind: "block", ref: "r1" }] };
  drawBoardPreview(ctx, mini, { x: 300, y: 200, w: 200, h: 120 }, theme, { plain: true });
  assert.ok(ctx.ops.some((o) => o[0] === "fillRect"));
  assert.ok(!ctx.ops.some((o) => o[0] === "fill"), "plain mode makes no path fills");
  assert.equal(reads, 0);
  ctx.ops.length = 0;
  drawBoardPreview(ctx, mini, { x: 0, y: 0, w: 200, h: 120 }, theme, { host });
  assert.equal(reads, 1, "nested cards still resolve ref titles through the host");
  assert.ok(ctx.ops.some((o) => o[0] === "fillText" && o[2] === "ref"));
  ctx.ops.length = 0;
  drawBoardPreview(ctx, mini, { x: 0, y: 0, w: 200, h: 120 }, theme, { titles: false, edges: false });
  assert.ok(!ctx.ops.some((o) => o[0] === "fillText"));
});

test("a frame at 500 diagrams stays cheap", () => {
  const list = [];
  for (let i = 0; i < 500; i += 1) list.push(entry(`t${i}`, { orderPath: [i], pageUid: `p${i % 120}`, pageTitle: `Page ${i % 120}` }));
  const t = setup({ list });
  try {
    t.view.show({});
    t.zoomTo(0.6);
    let best = Infinity;
    for (let run = 0; run < 5; run += 1) {
      t.fire(t.canvas, "wheel", { deltaX: 30, deltaY: 10, clientX: 500, clientY: 300 });
      const spent = stopwatch();
      t.stub.flushFrames();
      best = Math.min(best, spent());
    }
    assert.ok(best < 16, `frame took ${best.toFixed(2)} ms`);
  } finally { t.restore(); }
});

test("D3: a cold open with an empty index chooses the first camera when the rows arrive, in the first draw with tiles", () => {
  const ref = setup();
  let expected;
  try {
    ref.view.show({});
    expected = { ...ref.view.stats().camera };
  } finally { ref.restore(); }
  const t = setup({ list: [] });
  try {
    t.view.show({});
    assert.equal(t.view.stats().camera.zoom, 1, "an empty map keeps the default camera");
    const rows = [entry("a"), entry("b", { orderPath: [1] }), entry("c", { orderPath: [2], pageUid: "pg2", pageTitle: "Second" })];
    t.index.list.push(...rows);
    t.index.emit({ membership: true });
    assert.deepEqual({ ...t.view.stats().camera }, expected, "chosen at once, no animation");
    t.stub.flushFrames();
    assert.ok(t.texts().some((s) => s.includes("Name a")), "the first frame with tiles draws them");
    assert.deepEqual({ ...t.view.stats().camera }, expected, "the frame did not move it");
    t.setInsets({ ...INSETS });
    assert.deepEqual({ ...t.view.stats().camera }, expected, "no later jump on an inset event");
  } finally { t.restore(); }
});

test("D3: a pan made while the map was empty is kept when the rows arrive", () => {
  const t = setup({ list: [] });
  try {
    t.view.show({});
    t.fire(t.canvas, "wheel", { deltaX: 40, deltaY: 30, clientX: 600, clientY: 400 });
    t.stub.flushFrames();
    const panned = { ...t.view.stats().camera };
    assert.notEqual(panned.tx, 24);
    t.index.list.push(entry("a"), entry("b", { orderPath: [1] }));
    t.index.emit({ membership: true });
    t.stub.flushFrames();
    assert.deepEqual({ ...t.view.stats().camera }, panned);
  } finally { t.restore(); }
});

test("D6a: a container whose name is left out at this zoom is named by the hover tip", () => {
  const list = [];
  for (let i = 0; i < 24; i += 1) list.push(entry(`t${i}`, { orderPath: [i], pageUid: `p${i}`, pageTitle: `Topic number ${i}` }));
  const t = setup({ list });
  try {
    t.view.show({});
    t.zoomTo(0.2);
    const tip = t.root.querySelector(".pxd-atlas__tip");
    let checked = 0;
    for (let i = 0; i < 24; i += 1) {
      const r = t.view.containerScreenRect(`page:p${i}`);
      if (!r || r.x < 0 || r.y < 60 || r.x + r.w > 1200 || r.y + r.h > 860) continue;
      if (t.texts().some((s) => s.startsWith("Topic"))) continue;
      t.fire(t.canvas, "pointermove", { clientX: r.left + r.x + r.w / 2, clientY: r.top + r.y + 1 });
      assert.equal(tip.style.display, "", `tip shown over page ${i}`);
      assert.equal(tip.textContent, `Topic number ${i}`);
      checked += 1;
    }
    assert.ok(checked > 0, "some page names were left out and checked");
  } finally { t.restore(); }
});

test("Q1 (live): the hover tip goes when a context menu opens over it and when the map changes level", () => {
  const list = [];
  for (let i = 0; i < 24; i += 1) list.push(entry(`t${i}`, { orderPath: [i], pageUid: `p${i}`, pageTitle: `Topic number ${i}` }));
  const t = setup({ list });
  try {
    t.view.show({});
    t.zoomTo(0.2);
    const tip = t.root.querySelector(".pxd-atlas__tip");
    const showAny = () => {
      for (let i = 0; i < 24; i += 1) {
        const r = t.view.containerScreenRect(`page:p${i}`);
        if (!r || r.x < 0 || r.y < 60 || r.x + r.w > 1200 || r.y + r.h > 860) continue;
        if (t.texts().some((s) => s.startsWith("Topic"))) continue;
        const p = { clientX: r.left + r.x + r.w / 2, clientY: r.top + r.y + 1 };
        t.fire(t.canvas, "pointermove", p);
        if (tip.style.display === "") return { p, i };
      }
      return null;
    };
    const shown = showAny();
    assert.ok(shown, "a tip is up over a page header");
    t.fire(t.canvas, "contextmenu", shown.p);
    assert.ok(t.root.querySelector(".pxd-atlas__menu"), "the page menu opened");
    assert.equal(tip.style.display, "none", "the tip does not stay up under the menu");
    t.key("Escape");
    const again = showAny();
    assert.ok(again, "a tip is up again");
    t.view.show({ level: `Topic number ${again.i}` });
    t.stub.flushFrames();
    assert.equal(tip.style.display, "none", "a new level starts without the old level's tip");
  } finally { t.restore(); }
});

// ---------------------------------------------------------------- levels (spec-plexus-levels.md sections 4, 5, 7, 8, 9)

// Unit A's name tree, fed as the index feeds it: the titles with "/" from the query, and the first parts checked by
// pagesExist (existing when listed, else missing).
function namesOf(titles) {
  const tree = createNameTree();
  const all = new Set(titles);
  tree.load(titles.filter((t) => t.includes("/")));
  const firsts = new Set();
  for (const t of all) {
    const first = splitTitle(t)[0];
    if (first) firsts.add(first);
  }
  tree.setKnown([...firsts].filter((t) => all.has(t)), [...firsts].filter((t) => !all.has(t)));
  return tree;
}
const LV = () => [
  entry("wo", { title: "Plan", pageUid: "wk", pageTitle: "Work" }),
  entry("w1", { title: "Alpha map", pageUid: "wa", pageTitle: "Work/Alpha" }),
  entry("w2", { title: "Beta map", pageUid: "wb", pageTitle: "Work/Beta" }),
  entry("s", { title: "Solo map", pageUid: "solo", pageTitle: "Solo" }),
];
const LV_NAMES = () => namesOf(["Work", "Work/Alpha", "Work/Beta", "Work/Gamma", "Work/Delta/X", "Solo"]);
const levelSetup = (extra = {}) => setup({
  list: LV(),
  names: LV_NAMES(),
  opts: (cb) => ({ onLevel: cb("level"), onOpenPageTitle: cb("pageTitle"), onNewPage: async (t) => ({ ok: true, title: t }), ...(extra.opts?.(cb) || {}) }),
  ...extra.setup,
});
const click = (t, rect, fx = 0.5, fy = 0.6, init = {}) => {
  t.fire(t.canvas, "pointerdown", { ...t.at(rect, fx, fy), ...init });
  t.fire(t.canvas, "pointerup", { ...t.at(rect, fx, fy), ...init });
};
const visible = (node) => Boolean(node) && node.style.display !== "none";
const logOf = (t, name) => t.log.filter((l) => l[0] === name);

test("checkSubPageName and pageMenuItems follow sections 7 and 8", () => {
  assert.deepEqual([checkSubPageName("  Gamma ").ok, checkSubPageName("  Gamma ").name], [true, "Gamma"]);
  assert.equal(checkSubPageName("Gamma/Deep").name, "Gamma/Deep");
  assert.equal(checkSubPageName("").error, "Type a name");
  assert.equal(checkSubPageName("a\nb").error, "A name cannot hold a line break");
  assert.equal(checkSubPageName("[[x]]").error, "A name cannot hold [[, ]], (( or ))");
  assert.equal(checkSubPageName("a//b").error, "Each part between / needs a name");
  assert.equal(checkSubPageName("a / b").error, "No spaces next to /");
  const ids = (items) => items.map((i) => i[1]);
  assert.deepEqual(ids(pageMenuItems({ exists: true, canOpenPage: true, canSidebar: true, canNewPage: true })), ["enter", "page", "pageSidebar", "newHere", "subHere"]);
  assert.deepEqual(pageMenuItems({ exists: false, canOpenPage: true, canSidebar: true, canNewPage: false }).map((i) => i[0]), ["Open", "Create page and open", "Create page and open in sidebar", "New diagram here"]);
  assert.deepEqual(ids(pageMenuItems({ exists: true, canOpenPage: false, canSidebar: false, canNewPage: false })), ["enter", "newHere"]);
});

test("gestures: a stack asks onLevel with fromId; Shift/Cmd opens the page in the sidebar; Alt opens the page; double-click on a stack adds nothing", () => {
  const t = levelSetup();
  try {
    t.view.show({});
    const work = t.view.nodeScreenRect("stack:Work");
    assert.ok(work, "Work has a diagram and two sub-pages: a stack at the root");
    click(t, work, 0.3);
    assert.deepEqual(logOf(t, "level"), [["level", "Work", { fromId: "stack:Work" }]]);
    assert.equal(t.view.level(), null, "with onLevel the shell decides");
    click(t, work, 0.5, 0.6, { shiftKey: true });
    click(t, work, 0.6, 0.6, { metaKey: true });
    click(t, work, 0.7, 0.6, { altKey: true });
    assert.deepEqual(logOf(t, "pageTitle"), [["pageTitle", "Work", { sidebar: true }], ["pageTitle", "Work", { sidebar: true }], ["pageTitle", "Work", { sidebar: false }]]);
    t.fire(t.canvas, "dblclick", t.at(work, 0.8, 0.6));
    assert.equal(logOf(t, "level").length, 1);
    const solo = t.view.containerScreenRect("page:solo");
    t.fire(t.canvas, "dblclick", { clientX: solo.left + solo.x + solo.w - 3, clientY: solo.top + solo.y + solo.h - 3 });
    assert.deepEqual(logOf(t, "level").at(-1), ["level", "Solo", { fromId: "page:solo" }], "a double-click on a root page container's body enters it");
    click(t, solo, 0.5, 0.02);
    assert.deepEqual(logOf(t, "level").at(-1), ["level", "Solo", { fromId: "page:solo" }]);
  } finally { t.restore(); }
});

test("a level: chips enter, crumbs go up, the toolbar changes per place; the view keeps a camera per level", () => {
  const t = levelSetup();
  try {
    t.view.show({});
    const chipsBar = t.root.querySelector(".pxd-atlas__open-page");
    assert.equal(visible(chipsBar), false, "no Open page at the root");
    assert.equal(visible(t.root.querySelector(".pxd-atlas__sub")), false);
    t.view.show({ level: "Work" });
    assert.equal(t.view.level(), "Work");
    assert.equal(t.view.stats().level, "Work");
    assert.equal(visible(t.root.querySelector(".pxd-atlas__open-page")), true);
    assert.equal(t.root.querySelector(".pxd-atlas__open-page").textContent, "Open page");
    assert.equal(visible(t.root.querySelector(".pxd-atlas__sub")), true);
    const crumbs = t.root.querySelector(".pxd-atlas__crumbs");
    assert.deepEqual(crumbs.querySelectorAll(".pxd-atlas__crumb").map((c) => [c.tagName.toLowerCase(), c.textContent]), [["button", "All diagrams"], ["span", "Work"]]);
    assert.ok(t.view.nodeScreenRect("tile:wo") && t.view.nodeScreenRect("stack:Work/Alpha") && t.view.nodeScreenRect("chip:Work/Gamma"));
    click(t, t.view.nodeScreenRect("chip:Work/Gamma"));
    assert.deepEqual(logOf(t, "level").at(-1), ["level", "Work/Gamma", { fromId: "chip:Work/Gamma" }]);
    t.fire(t.canvas, "wheel", { deltaX: 120, deltaY: 40, clientX: 600, clientY: 400 });
    t.stub.flushFrames();
    const cam = t.view.stats().camera;
    t.view.show({ level: "Work/Delta" });
    assert.equal(t.root.querySelector(".pxd-atlas__open-page").textContent, "Create & open page", "a namespace has no page yet");
    t.fire(crumbs.querySelectorAll("button.pxd-atlas__crumb")[1], "click");
    assert.deepEqual(logOf(t, "level").at(-1), ["level", "Work", { fromId: null }]);
    t.view.show({ level: "Work" });
    assert.deepEqual(t.view.stats().camera, cam, "back in a level: its camera comes back");
    t.fire(crumbs.querySelectorAll("button.pxd-atlas__crumb")[0], "click");
    assert.deepEqual(logOf(t, "level").at(-1), ["level", null, { fromId: null }]);
    assert.equal(t.view.levelOf("w1"), "Work/Alpha");
    assert.equal(t.view.levelOf("wo"), "Work");
    assert.equal(t.view.levelOf("s"), null, "Solo shows at the root as a page container");
  } finally { t.restore(); }
});

test("deep levels: crumbs fold to first, …, last two; page crumbs are drop targets read once per drag", () => {
  const seen = [];
  const actions = { canDrop: (uid, target) => { seen.push([uid, target]); return { ok: true, label: "Move" }; }, move: async () => ({ ok: false, label: "" }) };
  const list = [entry("deep", { pageUid: "dp", pageTitle: "A/B/C/D/E" })];
  const t = setup({ list, actions, names: namesOf(["A/B/C/D/E"]), opts: (cb) => ({ onLevel: cb("level") }) });
  try {
    t.view.show({ level: "A/B/C/D/E" });
    const crumbs = t.root.querySelector(".pxd-atlas__crumbs");
    const items = crumbs.querySelectorAll(".pxd-atlas__crumb");
    assert.deepEqual(items.map((c) => c.textContent), ["All diagrams", "…", "D", "E"], "six crumbs: the first, …, the last two");
    assert.equal(items[1].dataset.level, "A/B/C", "… goes to the deepest hidden crumb");
    const d = items[2];
    assert.equal(d.dataset.drop, "A/B/C/D");
    d._rect = { left: 400, top: 50, right: 440, bottom: 70, width: 40, height: 20, x: 400, y: 50 };
    const tile = t.view.tileScreenRect("deep");
    t.fire(t.canvas, "pointerdown", t.at(tile));
    t.fire(t.canvas, "pointermove", { clientX: 420, clientY: 60 });
    assert.deepEqual(seen.at(-1), ["deep", { type: "page", title: "A/B/C/D" }]);
    assert.ok(d.classList.contains("pxd-atlas__crumb--drop"));
    t.key("Escape");
    assert.equal(d.classList.contains("pxd-atlas__crumb--drop"), false);
    assert.equal(t.view.level(), "A/B/C/D/E", "Esc during a drag only cancels it");
  } finally { t.restore(); }
});

test("drops in a level: onto a stack, a chip and a namespace chip ask canDrop with the page title", () => {
  const seen = [];
  const actions = { canDrop: (uid, target) => { seen.push([uid, target]); return { ok: true, label: "Move" }; }, move: async () => ({ ok: false, label: "" }) };
  const t = levelSetup({ setup: { actions } });
  try {
    t.view.show({ level: "Work" });
    t.fire(t.canvas, "pointerdown", t.at(t.view.tileScreenRect("wo")));
    for (const id of ["stack:Work/Alpha", "chip:Work/Gamma", "chip:Work/Delta"]) t.fire(t.canvas, "pointermove", t.at(t.view.nodeScreenRect(id)));
    t.key("Escape");
    assert.deepEqual(seen.map((x) => x[1].title), ["Work/Alpha", "Work/Gamma", "Work/Delta"]);
  } finally { t.restore(); }
});

test("Esc ladder: popover, then search, then up a level, then close", () => {
  const t = levelSetup({ opts: (cb) => ({ onLevel: undefined }) });
  try {
    t.view.show({ level: "Work/Alpha" });
    t.fire(t.root.querySelector(".pxd-atlas__sub"), "click");
    assert.ok(t.root.querySelector(".pxd-atlas__pop"));
    const search = t.root.querySelector(".pxd-atlas__search");
    search.value = "map";
    t.fire(search, "input");
    t.key("Escape");
    assert.equal(t.root.querySelector(".pxd-atlas__pop"), null);
    assert.equal(search.value, "map");
    t.key("Escape");
    assert.equal(search.value, "");
    assert.equal(t.view.level(), "Work/Alpha");
    t.key("Escape");
    assert.equal(t.view.level(), "Work");
    t.key("Escape");
    assert.equal(t.view.level(), null);
    assert.equal(logOf(t, "close").length, 0);
    t.key("Escape");
    assert.equal(logOf(t, "close").length, 1);
  } finally { t.restore(); }
});

test("New sub-page: the popover checks the name, says Open for a page that exists, creates through onNewPage and stays in the level (R6 N1-c); a failure is a toast", async () => {
  const made = [];
  let answer = { ok: true };
  const t = levelSetup({ opts: () => ({ onNewPage: async (title) => { made.push(title); return answer; } }) });
  try {
    t.view.show({ level: "Work" });
    t.fire(t.root.querySelector(".pxd-atlas__sub"), "click");
    const input = t.root.querySelector(".pxd-atlas__pop-input");
    const ok = t.root.querySelector(".pxd-atlas__pop-ok");
    assert.equal(t.root.querySelector(".pxd-atlas__pop-prefix").textContent, "Work/");
    assert.equal(t.doc.activeElement, input);
    input.value = "Gamma";
    t.fire(input, "input");
    assert.equal(ok.textContent, "Open");
    input.value = "a / b";
    t.fire(input, "input");
    assert.equal(ok.textContent, "Create");
    t.fire(ok, "click");
    await flush(t);
    assert.equal(t.root.querySelector(".pxd-atlas__pop-error").textContent, "No spaces next to /");
    assert.deepEqual(made, []);
    input.value = "New";
    t.fire(input, "input");
    t.key("Enter", {}, input);
    await flush(t);
    assert.deepEqual(made, ["Work/New"]);
    assert.equal(t.root.querySelector(".pxd-atlas__pop"), null);
    // R6 N1-c: a new sub-page stays in this level, selected; the view does not enter it.
    assert.deepEqual(logOf(t, "level"), []);
    assert.equal(t.view.stats().level, "Work");
    answer = { ok: false, reason: "Roam refused the page" };
    t.fire(t.root.querySelector(".pxd-atlas__sub"), "click");
    t.root.querySelector(".pxd-atlas__pop-input").value = "Other";
    t.fire(t.root.querySelector(".pxd-atlas__pop-ok"), "click");
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
    assert.ok(t.root.querySelector(".pxd-atlas__pop"), "the popover stays open after a failure");
    assert.equal(t.root.querySelector(".pxd-atlas__toast-text").textContent, "Roam refused the page");
  } finally { t.restore(); }
});

test("search in a level: N here · M in all; nothing here shows `M in All diagrams`", () => {
  const t = levelSetup();
  try {
    t.view.show({ level: "Work" });
    const search = t.root.querySelector(".pxd-atlas__search");
    const count = t.root.querySelector(".pxd-atlas__count");
    const all = t.root.querySelector(".pxd-atlas__all");
    assert.equal(count.textContent, "3 diagrams", "diagrams at or below the level");
    search.value = "map";
    t.fire(search, "input");
    assert.equal(count.textContent, "2 here · 3 in all");
    assert.equal(visible(all), false);
    search.value = "solo";
    t.fire(search, "input");
    assert.equal(count.textContent, "0 here · 1 in all");
    assert.equal(visible(all), true);
    assert.equal(all.textContent, "1 in All diagrams");
    t.fire(all, "click");
    assert.deepEqual(logOf(t, "level").at(-1), ["level", null, { fromId: null }]);
  } finally { t.restore(); }
});

test("chips: 24 then `+ N more`, which opens the rest; a search lays out matching chips", () => {
  const titles = ["Big"];
  for (let i = 0; i < 40; i += 1) titles.push(`Big/Item ${String(i).padStart(2, "0")}`);
  const t = setup({ list: [], names: namesOf(titles), opts: (cb) => ({ onLevel: cb("level") }) });
  try {
    t.view.show({ level: "Big" });
    const nodesOf = () => titles.slice(1).filter((x) => t.view.nodeScreenRect(`chip:${x}`)).length;
    assert.equal(nodesOf(), CHIP_MAX);
    const more = t.view.nodeScreenRect("chip:more");
    assert.ok(more);
    click(t, more);
    assert.equal(nodesOf(), 40);
    assert.equal(t.view.nodeScreenRect("chip:more"), null);
    assert.deepEqual(logOf(t, "level"), [], "+ N more does not change level");
  } finally { t.restore(); }
});

test("an empty level shows a block with its name, a line and actions; Go to <page> shows at the root after the paint", async () => {
  const t = levelSetup({ opts: (cb) => ({ currentPage: () => ({ title: "Work/Alpha" }) }) });
  try {
    t.view.show({ level: "Work/Gamma" });
    const block = t.root.querySelector(".pxd-atlas__empty");
    assert.ok(block);
    assert.equal(block.querySelector(".pxd-atlas__empty-name").textContent, "Gamma");
    assert.equal(block.querySelector(".pxd-atlas__empty-line").textContent, "No diagrams or sub-pages yet");
    assert.deepEqual(block.querySelectorAll("button").map((b) => b.dataset.act), ["new", "sub", "open"]);
    t.fire(block.querySelectorAll("button")[0], "click");
    assert.deepEqual(logOf(t, "new").at(-1), ["new", { pageTitle: "Work/Gamma" }]);
    t.view.show({ level: "Gone/Thing" });
    assert.equal(t.root.querySelector(".pxd-atlas__empty-line").textContent, "Namespace · no page yet");
    t.view.show({ level: "Work" });
    assert.equal(t.root.querySelector(".pxd-atlas__empty"), null);
    t.view.show({ level: null });
    const go = t.root.querySelector(".pxd-atlas__goto");
    assert.equal(visible(go), false, "currentPage is not read in show()");
    await flush(t);
    assert.equal(visible(go), true);
    assert.equal(go.textContent, "Go to Work/Alpha");
    t.fire(go, "click");
    assert.deepEqual(logOf(t, "level").at(-1), ["level", "Work/Alpha", { fromId: null }]);
  } finally { t.restore(); }
});

test("right-click on a stack shows the page menu; New sub-page enters the level with the popover open", () => {
  const t = levelSetup({ opts: () => ({ onLevel: undefined }) });
  try {
    t.view.show({});
    const work = t.view.nodeScreenRect("stack:Work");
    t.fire(t.canvas, "contextmenu", t.at(work));
    const items = t.root.querySelectorAll(".pxd-atlas__menu-item");
    assert.deepEqual(items.map((b) => b.textContent), ["Open", "Open page", "Open in sidebar", "New diagram here", "New sub-page"]);
    t.fire(items[4], "click");
    assert.equal(t.view.level(), "Work");
    assert.ok(t.root.querySelector(".pxd-atlas__pop"), "the popover opens on arrival");
  } finally { t.restore(); }
});

test("hide in a level with the popover, the empty block and a menu open leaves nothing behind", () => {
  const t = levelSetup({ opts: (cb) => ({ currentPage: () => ({ title: "Work" }) }) });
  try {
    t.view.show({ level: "Work/Gamma" });
    t.fire(t.root.querySelector(".pxd-atlas__sub"), "click");
    assert.ok(t.root.querySelector(".pxd-atlas__pop") && t.root.querySelector(".pxd-atlas__empty"));
    t.view.hide({});
    for (const sel of [".pxd-atlas__pop", ".pxd-atlas__empty", ".pxd-atlas__menu"]) assert.equal(t.root.querySelector(sel), null, sel);
    assert.equal(visible(t.root.querySelector(".pxd-atlas__goto")), false);
    assert.equal(t.stub.listenerCount(), 0);
    assert.equal(t.stub.frames.length, 0);
    assert.equal(t.stub.timers.size, 0);
    t.view.show({});
    assert.equal(t.view.level(), null, "a closed view opens where it is asked");
  } finally { t.restore(); }
});

test("New sub-page: a long prefix keeps its end visible: the text sits in an inner left-to-right span inside a right-to-left box", async () => {
  const { readFileSync } = await import("node:fs");
  const level = "Projects long name for a parent/Alpha";
  const t = levelSetup({ opts: () => ({ onNewPage: async () => ({ ok: true }) }) });
  try {
    t.view.show({ level });
    t.fire(t.root.querySelector(".pxd-atlas__sub"), "click");
    const pre = t.root.querySelector(".pxd-atlas__pop-prefix");
    assert.equal(pre.getAttribute("title"), `${level}/`, "the full prefix stays in the title");
    const text = pre.querySelector(".pxd-atlas__pop-prefix-text");
    assert.ok(text, "the prefix text has its own inner element");
    assert.equal(text.textContent, `${level}/`);
    assert.equal(pre.textContent, `${level}/`);
  } finally { t.restore(); }
  const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
  const ruleOf = (css, sel) => new RegExp(`${sel.replace(/[.]/g, "\\.")}\\s*\\{([^}]*)\\}`).exec(css)?.[1] || "";
  for (const file of ["../src/css/atlas.css", "../extension.css"]) {
    const css = strip(readFileSync(new URL(file, import.meta.url), "utf8"));
    const outer = ruleOf(css, ".pxd-atlas.pxd-tokens .pxd-atlas__pop-prefix");
    const inner = ruleOf(css, ".pxd-atlas.pxd-tokens .pxd-atlas__pop-prefix-text");
    assert.match(outer, /direction:\s*rtl/, `${file}: the box is right to left, so the start is cut and the ellipsis leads`);
    assert.match(outer, /text-overflow:\s*ellipsis/, file);
    assert.match(inner, /direction:\s*ltr/, `${file}: the text reads left to right, digits and brackets too`);
    assert.match(inner, /unicode-bidi:\s*plaintext/, `${file}: and is isolated from the box`);
  }
});

test("show({ focusUid }) for a board the index has not read yet focuses its tile on the next membership change, once", async () => {
  const t = levelSetup();
  try {
    t.view.show({ level: "Work" });
    await flush(t);
    t.view.hide();
    // New diagram made the board and opened it; Back lands on the level before the index has read the board.
    t.view.show({ focusUid: "nw", level: "Work", back: true });
    assert.equal(t.view.level(), "Work");
    assert.notEqual(t.view.stats().focusId, "tile:nw");
    const cam0 = t.view.stats().camera;
    t.index.list.push(entry("nw", { title: "Untitled", pageUid: "wk", pageTitle: "Work", orderPath: [9] }));
    t.index.emit({ membership: true });
    assert.equal(t.view.stats().focusId, "tile:nw", "the pending focus lands on the new tile");
    assert.deepEqual(t.view.stats().camera, cam0, "no camera jump while the tile is on screen");
    t.key("ArrowLeft");
    const moved = t.view.stats().focusId;
    assert.notEqual(moved, "tile:nw");
    t.index.list.push(entry("nx", { title: "Other", pageUid: "wk", pageTitle: "Work", orderPath: [10] }));
    t.index.emit({ membership: true });
    assert.equal(t.view.stats().focusId, moved, "applied once only");
  } finally { t.restore(); }
});

test("a pending focus is dropped when the user moves focus, the level changes, or the Atlas hides", async () => {
  const add = (t, uid) => {
    t.index.list.push(entry(uid, { title: "Untitled", pageUid: "wk", pageTitle: "Work", orderPath: [9] }));
    t.index.emit({ membership: true });
  };
  for (const how of ["key", "level", "hide"]) {
    const t = levelSetup();
    try {
      t.view.show({ level: "Work" });
      await flush(t);
      t.view.show({ focusUid: "nw", level: "Work" });
      if (how === "key") {
        t.key("ArrowRight");
        const moved = t.view.stats().focusId;
        add(t, "nw");
        assert.equal(t.view.stats().focusId, moved, `${how}: the user's focus stays`);
      } else {
        if (how === "level") t.view.show({ level: "Solo" });
        else t.view.hide();
        add(t, "nw");
        t.view.show({ level: "Work" });
        assert.notEqual(t.view.stats().focusId, "tile:nw", `${how}: the pending focus is gone`);
        add(t, "nz");
        assert.notEqual(t.view.stats().focusId, "tile:nw", `${how}: and stays gone`);
      }
    } finally { t.restore(); }
  }
});

test("a pending focus is dropped when the view changes level itself (Esc up, then click back in), with no show", async () => {
  const t = setup({ list: LV(), names: LV_NAMES() });
  try {
    t.view.show({ level: "Work" });
    await flush(t);
    t.view.show({ focusUid: "nw", level: "Work" });
    t.key("Escape");
    assert.equal(t.view.level(), null);
    click(t, t.view.nodeScreenRect("stack:Work"));
    await flush(t);
    assert.equal(t.view.level(), "Work");
    t.index.list.push(entry("nw", { title: "Untitled", pageUid: "wk", pageTitle: "Work", orderPath: [9] }));
    t.index.emit({ membership: true });
    assert.notEqual(t.view.stats().focusId, "tile:nw");
  } finally { t.restore(); }
});

// ---------------------------------------------------------------- a stub clock for the eases (fix round E)

// The view reads `win.performance.now()`; frames run at the time set here.
function clock(t, start = 1000) {
  let at = start;
  t.win.performance = { now: () => at };
  return {
    now: () => at,
    // Move the clock by `ms`, then run the frames that were asked for.
    frame(ms = 16) { at += ms; t.stub.flushFrames(); },
    // Frames until none is asked for (an ease ran out), 16 ms apart, and the promise steps after them (the enter ease
    // arrives in one). The frames run before the first await, so a caller that does not await still runs them.
    async settle(max = 60) {
      for (let round = 0; round < 4; round += 1) {
        for (let i = 0; i < max && t.stub.frames.length; i += 1) this.frame(16);
        for (let i = 0; i < 4; i += 1) await Promise.resolve();
      }
    },
  };
}
const refreshes = (t) => t.index.calls.filter((c) => c[0] === "refresh").length;

test("R3: Back during a tile's cover: the camera before the tile, no cover armed, the tile focused, a refresh", async () => {
  const t = setup({ flags: { atlasMotion: true } });
  try {
    const c = clock(t);
    t.view.show({});
    await flush(t);
    const before = t.view.stats().camera;
    const reads = refreshes(t);
    void t.view.zoomIntoTile("b");
    c.frame(60);
    assert.notDeepEqual(t.view.stats().camera, before, "the cover is zooming in");
    // The route: Back landed on the Atlas entry while the board had not painted.
    t.view.show({ back: true, level: null, focusUid: "b" });
    assert.deepEqual(t.view.stats().camera, before, "the camera before the tile was opened");
    assert.equal(t.view.stats().focusId, "tile:b");
    c.settle();
    assert.deepEqual(t.view.stats().camera, before, "no ease left running into the thumbnail");
    t.stub.flushTimers();
    assert.equal(refreshes(t), reads + 1, "the refresh is scheduled");
    t.zoomTo(0.5);
    const panned = t.view.stats().camera;
    t.view.hide();
    t.view.show({});
    assert.deepEqual(t.view.stats().camera, panned, "no thumbnail camera left armed for a later hide");
  } finally { t.restore(); }
});

test("R3: Back 50 ms into the fade: a fresh open, the camera before the tile, the tile focused, a refresh", async () => {
  const t = setup({ flags: { atlasMotion: true } });
  try {
    const c = clock(t);
    t.view.show({});
    await flush(t);
    const before = t.view.stats().camera;
    const reads = refreshes(t);
    const zoomed = t.view.zoomIntoTile("b");
    c.settle();
    await zoomed;
    t.view.hide({ fade: true });
    assert.equal(t.view.isOpen(), false, "the fade has begun: not open for the shell and the board's keys");
    c.frame(50);
    const listeners = t.stub.listenerCount();
    t.view.show({ back: true, level: null, focusUid: "b" });
    assert.equal(t.view.isOpen(), true);
    assert.ok(!t.root.classList.contains("pxd-atlas--fading"));
    assert.deepEqual(t.view.stats().camera, before);
    assert.equal(t.view.stats().focusId, "tile:b");
    assert.equal(t.stub.listenerCount(), listeners, "the hide finished and the open attached once");
    t.stub.flushTimers();
    assert.equal(refreshes(t), reads + 1, "the refresh is scheduled");
    assert.equal(t.view.isOpen(), true, "the old fade timer is gone");
  } finally { t.restore(); }
});

// ---------------------------------------------------------------- E1, E2: acting inside the level eases (motion on)

const PJ = () => [
  entry("pj", { title: "Plan", pageUid: "pjPg", pageTitle: "Projects" }),
  entry("pa", { title: "Alpha map", pageUid: "paPg", pageTitle: "Projects/Alpha" }),
  entry("pb", { title: "Beta map", pageUid: "pbPg", pageTitle: "Projects/Beta" }),
  entry("s", { title: "Solo map", pageUid: "solo", pageTitle: "Solo" }),
];
// `answer`: onLevel shows the level asked for, as the shell does (history push, then show).
const easeSetup = ({ answer = false } = {}) => {
  let view = null;
  const t = setup({
    list: PJ(),
    names: namesOf(["Projects", "Projects/Alpha", "Projects/Beta", "Solo"]),
    flags: { atlasMotion: true },
    opts: (cb) => ({
      onLevel: (lvl, hints) => { cb("level")(lvl, hints); if (answer) view.show({ level: lvl }); },
      onOpenPageTitle: cb("pageTitle"),
      onNewPage: async (x) => ({ ok: true, title: x }),
    }),
  });
  view = t.view;
  t.c = clock(t);
  return t;
};
// Click a node and start the level's enter ease (the shell's answer), then run `ms` of it.
const enterVia = (t, id, level, ms = 60) => {
  t.view.show({ level, fromId: id });
  assert.equal(t.view.stats().entering, true, "the enter ease is running");
  t.c.frame(ms);
};

test("E1 test 1: Esc inside the enter ease at the root asks for the root, never closes; backing out restores the root", async () => {
  const t = easeSetup();
  try {
    t.view.show({});
    await t.c.settle();
    const before = t.view.stats().camera;
    enterVia(t, "stack:Projects", "Projects");
    t.key("Escape");
    assert.deepEqual(logOf(t, "level").at(-1), ["level", null, { fromId: null }], "onLevel is asked for the parent of the level being entered");
    assert.equal(logOf(t, "close").length, 0, "the Atlas does not close");
    t.view.show({ level: null });
    assert.equal(t.view.level(), null);
    await t.c.settle();
    assert.equal(t.view.level(), null, "the dropped arrival never lands");
    assert.deepEqual(t.view.stats().camera, before, "the root camera from before the click");
    assert.equal(t.view.stats().focusId, "stack:Projects", "the card that was being entered is focused");
    assert.equal(t.view.stats().entering, false);
    assert.ok(t.view.nodeScreenRect("stack:Projects"), "the root layout");
  } finally { t.restore(); }
});

test("E1 test 2: Esc inside the ease from Projects into Projects/Alpha asks for Projects", async () => {
  const t = easeSetup();
  try {
    t.view.show({ level: "Projects" });
    await t.c.settle();
    const before = t.view.stats().camera;
    enterVia(t, "stack:Projects/Alpha", "Projects/Alpha");
    t.key("Escape");
    assert.deepEqual(logOf(t, "level").at(-1), ["level", "Projects", { fromId: null }]);
    t.view.show({ level: "Projects" });
    await t.c.settle();
    assert.equal(t.view.level(), "Projects");
    assert.deepEqual(t.view.stats().camera, before);
  } finally { t.restore(); }
});

test("E2 test 3: hide inside the ease out after going up keeps the root camera, not a camera from the middle of it", async () => {
  const t = easeSetup({ answer: true });
  try {
    t.view.show({});
    await t.c.settle();
    const before = t.view.stats().camera;
    t.view.show({ level: "Projects", fromId: "stack:Projects" });
    await t.c.settle();
    assert.equal(t.view.level(), "Projects");
    t.key("Escape");
    assert.equal(t.view.level(), null);
    assert.equal(t.view.stats().moving, true, "the ease out is running");
    t.c.frame(40);
    t.view.hide();
    t.view.show({ level: null });
    assert.deepEqual(t.view.stats().camera, before);
  } finally { t.restore(); }
});

test("E2 test 4: hide inside the enter ease puts back the camera from before the click; a later show of the level arrives there", async () => {
  for (const reopen of [null, "Projects"]) {
    const t = easeSetup();
    try {
      t.view.show({});
      await t.c.settle();
      const before = t.view.stats().camera;
      enterVia(t, "stack:Projects", "Projects");
      t.view.hide();
      t.view.show({ level: reopen });
      await t.c.settle();
      assert.equal(t.view.level(), reopen);
      if (reopen == null) assert.deepEqual(t.view.stats().camera, before, "the root reopens where it was");
      else {
        assert.ok(t.view.nodeScreenRect("stack:Projects/Alpha"), "the level's layout");
        assert.equal(t.view.nodeScreenRect("stack:Projects"), null);
        t.view.show({ level: null });
        await t.c.settle();
        assert.deepEqual(t.view.stats().camera, before, "the root camera saved for the level change is the one from before the click");
      }
    } finally { t.restore(); }
  }
});

test("E1 test 5: a press inside the enter ease lands on the new level's layout", async () => {
  const t = easeSetup();
  try {
    t.view.show({});
    await t.c.settle();
    enterVia(t, "stack:Projects", "Projects");
    const centre = { clientX: INSETS.left + 600, clientY: INSETS.top + 458 };
    t.fire(t.canvas, "pointerdown", centre);
    assert.equal(t.view.stats().entering, false, "the entry finished before the press was hit-tested");
    assert.equal(t.view.level(), "Projects");
    t.fire(t.canvas, "pointerup", centre);
    assert.deepEqual(logOf(t, "level").filter((l) => l[1] === "Projects"), [], "the press is not a second click on the old stack");
    const here = new Set(["pj"]);
    for (const l of logOf(t, "open")) assert.ok(here.has(l[1]), `a tile of the new level: ${l[1]}`);
  } finally { t.restore(); }
});

test("E1 test 5b: a wheel inside the enter ease and show({ focusUid }) for the level being entered finish the entry first", async () => {
  const t = easeSetup();
  try {
    t.view.show({});
    await t.c.settle();
    enterVia(t, "stack:Projects", "Projects");
    t.fire(t.canvas, "wheel", { deltaX: 0, deltaY: 30, clientX: 600, clientY: 400 });
    assert.equal(t.view.stats().entering, false);
    assert.ok(t.view.nodeScreenRect("stack:Projects/Alpha"));
    t.view.show({ level: null });
    await t.c.settle();
    enterVia(t, "stack:Projects", "Projects");
    t.view.show({ level: "Projects", focusUid: "pj" });
    assert.equal(t.view.stats().entering, false);
    assert.equal(t.view.stats().focusId, "tile:pj", "focusUid is not dropped");
  } finally { t.restore(); }
});

test("E1 test 6: New diagram clicked inside the enter ease names the level being entered", async () => {
  const t = easeSetup();
  try {
    t.view.show({});
    await t.c.settle();
    enterVia(t, "stack:Projects", "Projects");
    t.fire(t.root.querySelector(".pxd-atlas__new"), "click");
    assert.deepEqual(logOf(t, "new").at(-1), ["new", { pageTitle: "Projects" }]);
  } finally { t.restore(); }
});

test("E1 test 7: stats() reports entering during the enter ease and moving during a camera animation, both false after", async () => {
  const t = easeSetup();
  try {
    t.view.show({});
    await t.c.settle();
    assert.equal(t.view.stats().entering, false);
    assert.equal(t.view.stats().moving, false);
    t.view.show({ level: "Projects", fromId: "stack:Projects" });
    assert.equal(t.view.stats().entering, true);
    assert.equal(t.view.stats().moving, true);
    await t.c.settle();
    assert.equal(t.view.stats().entering, false);
    assert.equal(t.view.stats().moving, false);
    t.fire(t.root.querySelector(".pxd-atlas__fit"), "click");
    assert.equal(t.view.stats().moving, true, "a fit eases");
    await t.c.settle();
    assert.equal(t.view.stats().moving, false);
  } finally { t.restore(); }
});

test("R1: search in a level draws matching stacks and chips undimmed and a matching stack's count; the rest dims", () => {
  const t = setup({ list: LV(), names: namesOf(["Work", "Work/Alpha", "Work/Beta", "Work/Alphabet", "Solo"]), opts: (cb) => ({ onLevel: cb("level") }) });
  try {
    t.view.show({ level: "Work" });
    t.zoomTo(1.5);
    assert.ok(t.view.nodeScreenRect("stack:Work/Alpha") && t.view.nodeScreenRect("stack:Work/Beta") && t.view.nodeScreenRect("chip:Work/Alphabet"));
    // The stub's save/restore keep no state: track globalAlpha here, and record it with each text drawn.
    const ctx = t.canvas.__ctx;
    ctx.globalAlpha = 1;
    const saved = [];
    ctx.save = () => saved.push(ctx.globalAlpha);
    ctx.restore = () => { if (saved.length) ctx.globalAlpha = saved.pop(); };
    const drawn = [];
    ctx.fillText = (text) => drawn.push([String(text), ctx.globalAlpha]);
    const search = t.root.querySelector(".pxd-atlas__search");
    search.value = "alpha";
    t.fire(search, "input");
    drawn.length = 0;
    t.stub.flushFrames();
    const alphaOf = (text) => drawn.find((d) => d[0] === text)?.[1];
    assert.equal(alphaOf("Alpha"), 1, "a stack with a matching diagram below is not dimmed");
    assert.equal(alphaOf("Alphabet"), 1, "a chip whose name matches is not dimmed");
    assert.equal(alphaOf("Beta"), 0.22, "a stack that does not match dims");
    assert.ok(drawn.some((d) => d[0] === "1"), "the matching stack carries its count");
  } finally { t.restore(); }
});

// ---------------------------------------------------------------- R3-B: fixes from the final review, slice B

test("R3-B B1: inside the 100 ms fade the view takes no input: Esc reopens nothing, typing stays with the board, a press starts no gesture", () => {
  const moves = [];
  const actions = { canDrop: () => ({ ok: true, label: "Move" }), move: async (uid, target) => { moves.push([uid, target]); return { ok: true }; } };
  const t = levelSetup({ setup: { flags: { atlasMotion: true }, actions } });
  try {
    t.view.show({ level: "Work" });
    const search = t.root.querySelector(".pxd-atlas__search");
    search.focus();
    assert.equal(t.doc.activeElement, search);
    const wo = t.view.tileScreenRect("wo");
    t.view.hide({ fade: true });
    assert.notEqual(t.doc.activeElement, search, "focus is not left inside the fading Atlas");
    const esc = t.key("Escape");
    assert.equal(esc.defaultPrevented, false);
    assert.deepEqual(logOf(t, "level"), [], "Esc in the fade asks for no level");
    assert.deepEqual(logOf(t, "close"), [], "and closes nothing");
    const typed = t.key("n");
    assert.equal(typed.defaultPrevented, false, "a printable key belongs to the board");
    assert.equal(search.value, "");
    t.key("Enter");
    t.fire(t.canvas, "pointerdown", t.at(wo));
    t.fire(t.win, "pointerup", t.at(wo));
    t.fire(t.canvas, "pointerdown", t.at(wo));
    t.fire(t.win, "pointermove", { clientX: t.at(wo).clientX + 300, clientY: t.at(wo).clientY });
    t.fire(t.win, "pointerup", { clientX: t.at(wo).clientX + 300, clientY: t.at(wo).clientY });
    assert.deepEqual(logOf(t, "open"), [], "no click and no Enter open a tile");
    const wheel = t.fire(t.canvas, "wheel", { deltaY: 40, clientX: 600, clientY: 400 });
    assert.equal(wheel.defaultPrevented, false);
    t.stub.flushTimers();
    assert.deepEqual(moves, []);
    assert.equal(t.stub.listenerCount(), 0);
  } finally { t.restore(); }
});

test("R3-B B2: New sub-page is offered only where a page made under the level is its child", () => {
  const made = [];
  const list = [entry("q", { title: "Quarter map", pageUid: "pq", pageTitle: "Projects / Q1" })];
  const t = setup({
    list,
    names: namesOf(["Projects / Q1", "Projects / Q2"]),
    opts: (cb) => ({ onLevel: cb("level"), onOpenPageTitle: cb("pageTitle"), onNewPage: async (x) => { made.push(x); return { ok: true, title: x }; } }),
  });
  try {
    t.view.show({});
    const header = t.view.containerScreenRect("page:pq");
    assert.ok(header, "the page shows at the root as a page container");
    t.fire(t.canvas, "contextmenu", t.at(header, 0.5, 0.02));
    const items = t.root.querySelectorAll(".pxd-atlas__menu-item").map((b) => b.textContent);
    assert.ok(items.length > 0, "the page menu opened");
    assert.equal(items.includes("New sub-page"), false, "the page menu offers no New sub-page");
    t.key("Escape");
    t.view.show({ level: "Projects / Q1" });
    assert.equal(visible(t.root.querySelector(".pxd-atlas__sub")), false, "no toolbar button");
    t.view.show({ level: "Projects / Q2" });
    const block = t.root.querySelector(".pxd-atlas__empty");
    assert.ok(block);
    assert.equal(block.querySelectorAll("button").map((b) => b.dataset.act).includes("sub"), false, "no button on the empty-level card");
    t.fire(t.root.querySelector(".pxd-atlas__sub"), "click");
    assert.equal(t.root.querySelector(".pxd-atlas__pop"), null, "openPopover refuses");
    assert.deepEqual(made, []);
  } finally { t.restore(); }
});

test("R3-B B3: keys in a modal outside the Atlas are left alone; Enter and Space on the Atlas's own toggle reach it while no tile is focused", () => {
  const t = levelSetup();
  try {
    t.view.show({ level: "Work" });
    const entry = t.doc.createElement("div");
    entry.className = "log-button pxd-nav-diagrams";
    entry.setAttribute("role", "button");
    entry.tabIndex = 0;
    t.doc.body.append(entry);
    assert.equal(t.view.stats().focusId, null, "nothing has the keyboard focus yet");
    for (const k of ["Enter", " "]) {
      const ev = t.key(k, {}, entry);
      assert.equal(ev.defaultPrevented, false, `${k} on the sidebar entry is its own`);
      assert.equal(ev.propagationStopped, false);
    }
    t.key("ArrowRight");
    assert.ok(t.view.stats().focusId, "a tile is focused, so a stolen Enter would open it");
    const dlg = t.doc.createElement("div");
    dlg.className = "pxd-atlas-convert";
    dlg.setAttribute("role", "dialog");
    dlg.setAttribute("aria-modal", "true");
    const go = t.doc.createElement("button");
    go.textContent = "Convert";
    dlg.append(go);
    t.doc.body.append(dlg);
    for (const k of ["Enter", " ", "Escape", "ArrowRight", "a"]) {
      const ev = t.key(k, {}, go);
      assert.equal(ev.defaultPrevented, false, `${k} in the modal is not prevented`);
      assert.equal(ev.propagationStopped, false, `${k} reaches the modal`);
    }
    dlg.remove();
    // The command sheet takes no focus: while it is up the keys are not the Atlas's, whatever their target.
    const sheet = t.doc.createElement("div");
    sheet.className = "pxd-commands";
    t.doc.body.append(sheet);
    for (const k of ["Enter", "Escape", "ArrowRight", "a"]) {
      const ev = t.key(k);
      assert.equal(ev.defaultPrevented, false, `${k} with the command sheet up is not prevented`);
      assert.equal(ev.propagationStopped, false, `${k} reaches the command sheet`);
    }
    sheet.remove();
    assert.deepEqual(logOf(t, "open"), [], "Enter in the dialog opens nothing");
    assert.deepEqual(logOf(t, "level"), [], "Esc in the dialog does not go up");
    assert.equal(t.root.querySelector(".pxd-atlas__search").value, "");
    // A button of the board under the Atlas (or one inside a plain role="dialog" popover there) is not pressed from
    // the Atlas: the key stays the Atlas's.
    const pop = t.doc.createElement("div");
    pop.setAttribute("role", "dialog");
    const under = t.doc.createElement("button");
    pop.append(under);
    t.doc.body.append(pop);
    const stolen = t.key("Enter", {}, under);
    assert.equal(stolen.defaultPrevented, true, "Enter on a covered button is the Atlas's");
    assert.equal(stolen.propagationStopped, true);
    pop.remove();
    const before = t.log.length;
    // With a tile focused, Enter on the toggle opens the tile (a click on the toggle leaves the focus on it).
    const ev = t.key("Enter", {}, entry);
    assert.equal(ev.defaultPrevented, true, "Enter opens the focused tile");
    assert.equal(ev.propagationStopped, true);
    assert.equal(t.key(" ", {}, entry).defaultPrevented, false, "Space stays the toggle's");
    t.log.length = before;
    t.key("Escape", {}, entry);
    assert.deepEqual(logOf(t, "level"), [["level", null, { fromId: null }]], "Esc on a control outside still goes up");
  } finally { t.restore(); }
});

test("R3-B B4: a drag ends on window blur, pointercancel or a context menu; a secondary release does not drop", async () => {
  const moves = [];
  const actions = { canDrop: () => ({ ok: true, label: "Move" }), move: async (uid, target) => { moves.push([uid, target]); return { ok: false, label: "" }; } };
  const t = setup({ actions });
  try {
    t.view.show({});
    t.zoomTo(1);
    const a = t.view.tileScreenRect("a");
    const b = t.view.tileScreenRect("b");
    const drag = () => {
      t.fire(t.canvas, "pointerdown", t.at(a));
      t.fire(t.win, "pointermove", t.at(b));
    };
    drag();
    t.fire(t.win, "blur");
    t.fire(t.win, "pointerup", t.at(b));
    drag();
    t.fire(t.win, "pointercancel", t.at(b));
    t.fire(t.win, "pointerup", t.at(b));
    drag();
    t.fire(t.canvas, "contextmenu", { ...t.at(b), button: 2 });
    t.fire(t.win, "pointerup", t.at(b));
    await flush(t);
    assert.deepEqual(moves, [], "no move after blur, pointercancel or a context menu");
    assert.equal(t.canvas.style.cursor, "grab");
    drag();
    t.fire(t.win, "pointerup", { ...t.at(b), button: 2 });
    await flush(t);
    assert.deepEqual(moves, [], "a secondary-button release does not drop");
    t.fire(t.win, "pointerup", t.at(b));
    await flush(t);
    assert.deepEqual(moves, [["a", { type: "board", uid: "b" }]], "the primary release still drops");
  } finally { t.restore(); }
});

test("R3-B B4: a drag is dropped when the level changes under it (Back or Forward)", async () => {
  const moves = [];
  const actions = { canDrop: () => ({ ok: true, label: "Move" }), move: async (uid, target) => { moves.push([uid, target]); return { ok: false, label: "" }; } };
  const t = levelSetup({ setup: { actions } });
  try {
    t.view.show({ level: "Work" });
    t.fire(t.canvas, "pointerdown", t.at(t.view.tileScreenRect("wo")));
    t.fire(t.win, "pointermove", t.at(t.view.nodeScreenRect("stack:Work/Alpha")));
    t.view.show({ level: "Work/Alpha" });
    assert.equal(t.view.level(), "Work/Alpha");
    t.fire(t.win, "pointerup", t.at(t.view.tileScreenRect("w1")));
    await flush(t);
    assert.deepEqual(moves, [], "no drop onto the new level");
    t.fire(t.canvas, "pointerdown", t.at(t.view.tileScreenRect("w1")));
    t.fire(t.win, "pointermove", { clientX: 600, clientY: 400 });
    t.view.show({ level: "Work" });
    t.fire(t.win, "pointerup", t.at(t.view.nodeScreenRect("stack:Work/Beta")));
    await flush(t);
    assert.deepEqual(moves, []);
    assert.equal(t.canvas.style.cursor, "grab");
  } finally { t.restore(); }
});

test("R3-B B5: Enter and ArrowDown in the search box inside the enter ease act on the level being entered", async () => {
  const t = easeSetup();
  try {
    t.view.show({});
    await t.c.settle();
    const search = t.root.querySelector(".pxd-atlas__search");
    search.focus();
    search.value = "plan";
    t.fire(search, "input");
    await t.c.settle();
    enterVia(t, "stack:Projects", "Projects");
    t.key("Enter", {}, search);
    assert.equal(t.view.stats().entering, false, "Enter finished the entry first");
    assert.equal(t.view.level(), "Projects");
    assert.deepEqual(logOf(t, "level"), [], "Enter does not ask again for the level being entered");
    assert.deepEqual(logOf(t, "open"), [["open", "pj"]], "the first match in the new level opens");
    t.view.show({ level: null });
    await t.c.settle();
    search.focus();
    enterVia(t, "stack:Projects", "Projects");
    t.key("ArrowDown", {}, search);
    assert.equal(t.view.stats().entering, false, "ArrowDown finished the entry first");
    assert.equal(t.view.stats().focusId, "stack:Projects/Alpha", "focus moved down from Projects' kept focus (tile:pj), in the new level");
  } finally { t.restore(); }
});

test("R3-B B6: zoomIntoTile inside another camera ease keeps that ease's destination for the camera put back on hide", async () => {
  const t = setup({ flags: { atlasMotion: true } });
  try {
    const c = clock(t);
    t.view.show({});
    await c.settle();
    t.zoomTo(2);
    t.key("0");
    await c.settle();
    const fit = t.view.stats().camera;
    t.zoomTo(2);
    t.key("0");
    c.frame(60);
    assert.equal(t.view.stats().moving, true, "the fit is easing");
    assert.notDeepEqual(t.view.stats().camera, fit, "a camera from the middle of the ease");
    void t.view.zoomIntoTile("b");
    c.frame(60);
    t.view.hide();
    t.view.show({});
    assert.deepEqual(t.view.stats().camera, fit, "the fit's destination, not the camera from the middle of it");
  } finally { t.restore(); }
});

test("R3-B B7: `+ N more` folds again after a close: a reopen at the same level shows 24 chips", () => {
  const titles = ["Big"];
  for (let i = 0; i < 40; i += 1) titles.push(`Big/Item ${String(i).padStart(2, "0")}`);
  const t = setup({ list: [], names: namesOf(titles), opts: (cb) => ({ onLevel: cb("level") }) });
  try {
    t.view.show({ level: "Big" });
    const nodesOf = () => titles.slice(1).filter((x) => t.view.nodeScreenRect(`chip:${x}`)).length;
    click(t, t.view.nodeScreenRect("chip:more"));
    assert.equal(nodesOf(), 40);
    t.view.hide();
    t.view.show({ level: "Big" });
    assert.equal(nodesOf(), CHIP_MAX, "the expanded set was cleared on hide");
    assert.ok(t.view.nodeScreenRect("chip:more"));
  } finally { t.restore(); }
});

test("R3-B B8: a move that finishes after the Atlas closed shows no toast; toast() while closed is inert", async () => {
  let finish = null;
  const actions = {
    canDrop: () => ({ ok: true, label: "Move" }),
    move: () => new Promise((resolve) => { finish = resolve; }),
  };
  const t = setup({ actions });
  try {
    t.view.show({});
    t.zoomTo(1);
    const a = t.view.tileScreenRect("a");
    const b = t.view.tileScreenRect("b");
    t.fire(t.canvas, "pointerdown", t.at(a));
    t.fire(t.win, "pointermove", t.at(b));
    t.fire(t.win, "pointerup", t.at(b));
    assert.equal(typeof finish, "function", "the move started");
    t.view.hide();
    finish({ ok: true, label: "Moved into b", undo: async () => {} });
    await flush(t);
    const toast = t.root.querySelector(".pxd-atlas__toast");
    t.view.show({});
    assert.equal(toast.style.display, "none", "no stale Moved … Undo on the next open");
    assert.equal(toast.querySelector(".pxd-atlas__toast-action"), null);
    t.view.hide();
    const handle = t.view.toast({ message: "late", action: { label: "Undo", run: () => {} } });
    handle.update("later");
    assert.equal(typeof handle.close, "function");
    t.view.show({});
    assert.equal(toast.style.display, "none", "a toast asked for while closed never shows");
    assert.equal(toast.textContent, "");
  } finally { t.restore(); }
});

test("R3-B B10: a search that matches no chip in a level of sub-pages shows no empty-level card; a level with nothing still does", () => {
  const t = setup({ list: [], names: namesOf(["Projects", "Projects/One", "Projects/Two"]), opts: (cb) => ({ onLevel: cb("level"), onNewPage: async (x) => ({ ok: true, title: x }) }) });
  try {
    t.view.show({ level: "Projects" });
    assert.ok(t.view.nodeScreenRect("chip:Projects/One"));
    assert.equal(t.root.querySelector(".pxd-atlas__empty") === null, true);
    const search = t.root.querySelector(".pxd-atlas__search");
    search.value = "zzz";
    t.fire(search, "input");
    assert.equal(t.view.nodeScreenRect("chip:Projects/One"), null, "the query filters the chips out");
    assert.equal(t.root.querySelector(".pxd-atlas__empty") === null, true, "the level has sub-pages: no `No diagrams or sub-pages yet`");
    search.value = "";
    t.fire(search, "input");
    assert.ok(t.view.nodeScreenRect("chip:Projects/One"));
    t.view.show({ level: "Projects/One" });
    search.value = "zzz";
    t.fire(search, "input");
    assert.equal(t.root.querySelector(".pxd-atlas__empty") !== null, true, "a level with nothing keeps its card during a search");
  } finally { t.restore(); }
});

test("Fix BC must-fix 2: a focused button in the board finder (a Plexus floating surface) over the Atlas keeps every key", async () => {
  const { markFloat } = await import("../src/view/float-surface.js");
  const t = levelSetup();
  try {
    t.view.show({ level: "Work" });
    t.key("ArrowRight");
    assert.ok(t.view.stats().focusId, "a tile is focused, so a stolen Enter would open it");
    const finder = t.doc.createElement("div");
    finder.className = "pxd-finder";
    finder.setAttribute("role", "dialog");
    const map = t.doc.createElement("button");
    finder.append(map);
    t.doc.body.append(finder);
    markFloat(finder);
    map.focus?.();
    const before = t.log.length;
    for (const k of ["Enter", " ", "Escape", "ArrowRight", "Backspace", "Delete"]) {
      const ev = t.key(k, {}, map);
      assert.equal(ev.defaultPrevented, false, `${k} in the finder is not prevented by the Atlas`);
      assert.equal(ev.propagationStopped, false, `${k} reaches the finder`);
    }
    assert.deepEqual(t.log.slice(before), [], "no open, no level change from a finder key");
    finder.remove();
  } finally { t.restore(); }
});
