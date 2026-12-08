// WS2 (stress board perf): root :has() rules became JS-toggled root classes, button zoom eases on its own compositor
// layer, PDF highlight counts are sliced on big boards, a local structural edit re-places only the edges it can move,
// and the snapshot's badge map is memoized.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { resetSharedBgBudget } from "../src/bg-budget.js";
import { buildBoard, diffBoards, worldRects } from "../src/model/board.js";
import { bigBoardTree } from "../src/model/stress-board.js";
import { noteSpeedFlags } from "../src/settings.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createDragGhost } from "../src/view/drag-ghost.js";
import { createPropsPanel } from "../src/view/props-panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const css = (name) => readFileSync(new URL(`../src/css/${name}`, import.meta.url), "utf8");
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

// The first compound of each selector: a :has() there is evaluated on the root for every mutation below it.
function rootHasSelectors(text) {
  const out = [];
  const bare = text.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of bare.matchAll(/([^{}]+)\{/g)) {
    for (const sel of m[1].split(",")) {
      const s = sel.trim();
      if (!s.startsWith(".pxd-root")) continue;
      const first = s.split(/\s|>|~|\+/)[0];
      if (first.includes(":has(")) out.push(s);
    }
  }
  return out;
}

test("WS2: no root-level :has() is left in rail, tabs and text-layer css; the root classes replace them", () => {
  for (const name of ["rail.css", "tabs.css", "text-layer.css"]) {
    assert.deepEqual(rootHasSelectors(css(name)), [], name);
    assert.doesNotMatch(css(name), /\.pxd-root:has\(/, name);
  }
  assert.match(css("rail.css"), /\.pxd-root \.pxd-legend \{[^}]*left:\s*8px/);
  assert.match(css("rail.css"), /\.pxd-root\.pxd-root--docked\.pxd-root--dock-left \.pxd-legend \{[^}]*left:\s*64px/);
  assert.doesNotMatch(css("rail.css"), /pxd-root--props-open/);
  assert.match(css("tabs.css"), /\.pxd-root\.pxd-root--fstabs:not\(\.pxd-root--has-fstabs\) > \.pxd-toolbar/);
  assert.match(css("text-layer.css"), /\.pxd-root\.pxd-root--pdf-drag\.pxd-root--pdf-blocked \{[^}]*cursor:\s*not-allowed/);
  const ext = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8");
  assert.match(ext, /\.pxd-item \{[^}]*contain: layout style;/);
  assert.match(ext, /\.pxd-item--text \{[^}]*contain: layout style;/);
  assert.match(ext, /\.pxd-board-preview \{[^}]*contain: layout style;/);
  assert.match(ext, /\.pxd-board-preview__canvas-el \{[^}]*display: block;/);
  assert.doesNotMatch(ext, /\.pxd-item \{[^}]*contain:[^;]*paint/);
});

test("WS2: the props panel sets pxd-root--props-open while it is open and clears it collapsed or disposed", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const root = stub.document.createElement("div");
    root.className = "pxd-root";
    stub.document.body.append(root);
    const store = new Map();
    const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
    const panel = createPropsPanel({ doc: stub.document, root, storage });
    assert.equal(root.classList.contains("pxd-root--props-open"), true);
    assert.equal(panel.isOpen(), true);
    panel.el.querySelector(".pxd-props__toggle").click();
    assert.equal(root.classList.contains("pxd-root--props-open"), false, "collapsed");
    panel.el.querySelector(".pxd-props__toggle").click();
    assert.equal(root.classList.contains("pxd-root--props-open"), true, "open again");
    panel.el.hidden = true;
    panel.place();
    assert.equal(root.classList.contains("pxd-root--props-open"), false, "hidden");
    panel.el.hidden = false;
    panel.place();
    assert.equal(root.classList.contains("pxd-root--props-open"), true);
    panel.dispose();
    assert.equal(root.classList.contains("pxd-root--props-open"), false, "disposed");
    // A device that keeps it collapsed starts without the class.
    const again = createPropsPanel({ doc: stub.document, root, storage });
    again.el.querySelector(".pxd-props__toggle").click();
    const third = createPropsPanel({ doc: stub.document, root: stub.document.createElement("div"), storage });
    assert.equal(third.isOpen(), false);
    again.dispose();
    third.dispose();
  } finally {
    restore();
  }
});

test("WS2: a blocked drag ghost marks the root pxd-root--pdf-blocked, and the class goes when the ghost ends", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const root = stub.document.createElement("div");
    root.className = "pxd-root pxd-root--pdf-drag";
    root._rect = { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0 };
    stub.document.body.append(root);
    const pane = stub.document.createElement("div");
    pane._rect = { left: 500, top: 0, width: 300, height: 600, right: 800, bottom: 600, x: 500, y: 0 };
    root.append(pane);
    const blocked = [{ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0 }];
    const ghost = createDragGhost({ doc: stub.document, root, pane, blocked, pointer: { x: 600, y: 300 }, content: { text: "quote" } });
    const node = ghost.element();
    const sync = () => { stub.flushFrames(); ghost.frame?.(); };
    for (const [x, y] of [[300, 300], [50, 50], [300, 300], [50, 50]]) {
      ghost.move(x, y);
      sync();
      assert.equal(root.classList.contains("pxd-root--pdf-blocked"), node.classList.contains("pxd-ghost--blocked"), `${x},${y} zone ${ghost.zone()}`);
    }
    assert.equal(root.classList.contains("pxd-root--pdf-blocked"), true, "over the blocked strip");
    ghost.cancel();
    assert.equal(root.classList.contains("pxd-root--pdf-blocked"), false);
  } finally {
    restore();
  }
});

function memoryStorage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); } };
}

test("WS2: the tab strip sets pxd-root--has-fstabs with two tabs and clears it when the strip goes", async () => {
  const { createTabStore } = await import("../src/host/roam.js");
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const store = createTabStore({ storage: memoryStorage(), graph: "Notes" });
    const views = [];
    for (const [uid, title] of [["boardAAA1", "Alpha"], ["boardBBB2", "Beta"]]) {
      const board = buildBoard({ ":block/uid": uid, ":block/string": `{{[[diagram]]:${title}}}`, ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [] });
      const mountEl = stub.document.createElement("div");
      stub.document.body.append(mountEl);
      const view = mountBoardView({
        host: { graph: "Notes", renderString(el, s) { el.textContent = s; }, renderBlock() {}, unmount() {} },
        session: { uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), on() { return () => {}; }, release() {} },
        mountEl,
        settings: { get: (id) => (id === "show-board-trail" ? true : undefined) },
        fullscreen: true,
        tabStore: store,
      });
      stub.flushFrames();
      views.push(view);
    }
    const root = views[1].root;
    assert.equal(root.querySelectorAll(".pxd-fstab").length, 2);
    assert.equal(root.classList.contains("pxd-root--fstabs"), true);
    assert.equal(root.classList.contains("pxd-root--has-fstabs"), true);
    root.querySelector('.pxd-fstab[data-uid="boardAAA1"] .pxd-fstab__x').click();
    assert.equal(root.querySelectorAll(".pxd-fstab").length, 0);
    assert.equal(root.classList.contains("pxd-root--fstabs"), false);
    assert.equal(root.classList.contains("pxd-root--has-fstabs"), false);
    for (const v of views) v.dispose();
    assert.equal(root.classList.contains("pxd-root--has-fstabs"), false);
  } finally {
    restore();
  }
});

// The 1,570-item stress fixture through the real view, with a session that can emit structural changes.
const clock = { t: 7_000_000 };
const vtick = (ms = 0) => { clock.t += ms; return tick(ms); };
function mountStress({ vp = { x: -300, y: -200, zoom: 0.6 }, flags = {}, prepTree = null } = {}) {
  noteSpeedFlags(flags);
  const prevNow = globalThis.performance.now;
  globalThis.performance.now = () => clock.t;
  resetSharedBgBudget();
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  stub.localStorage.setItem("plexus-diagram:vp:Svy:bigroot", JSON.stringify(vp));
  let tree = bigBoardTree();
  if (prepTree) tree = prepTree(tree) || tree;
  const board = buildBoard(tree);
  const host = {
    graph: "Svy",
    renderString(el, string) { el.textContent = string; },
    renderBlock(el, uid) { el.textContent = uid; },
    unmount() {},
    pagePreview: () => ({ exists: false, blocks: [] }), pullTree: () => [], blockString: () => null,
    openBlock() {}, openInSidebar() {}, searchPages: () => [], searchBlocks: () => [], related: () => [],
  };
  const subs = new Map();
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), release() {}, setLinkMode() {},
    on(name, fn) { if (!subs.has(name)) subs.set(name, new Set()); subs.get(name).add(fn); return () => subs.get(name)?.delete(fn); },
  };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "1.0.0" });
  const pump = async (n = 4) => {
    for (let i = 0; i < n; i += 1) { stub.flushFrames(); stub.flushIdle(); stub.flushTimers(); }
    await vtick(0);
    for (let i = 0; i < 4; i += 1) { stub.flushFrames(); stub.flushIdle(); stub.flushTimers(); }
  };
  const settled = async () => { await pump(300); await vtick(160); await pump(4); await vtick(200); await pump(100); };
  // Replaces the board the way the session does: a new tree, its diff, one change event.
  const apply = (nextTree) => {
    tree = nextTree;
    const prev = session.board;
    const next = buildBoard(nextTree);
    const { structural, dirty } = diffBoards(prev, next);
    session.board = next;
    session.rects = worldRects(next);
    for (const fn of subs.get("change") || []) fn({ dirty, structural });
    return { structural, dirty };
  };
  const done = () => {
    try { view.dispose(); } catch { /* gone */ }
    restore();
    noteSpeedFlags(null);
    globalThis.performance.now = prevNow;
    resetSharedBgBudget();
  };
  return { stub, view, session, pump, settled, apply, tree: () => tree, done };
}

const cloneTree = (t) => JSON.parse(JSON.stringify(t));
const connectionsOf = (t) => t[":block/children"].find((k) => /Connections/.test(k[":block/string"] || ""));

test("WS2: a local add, delete or connect on a big board re-places only the edges it touches", async () => {
  const m = mountStress();
  try {
    await m.settled();
    const b0 = m.session.board;
    assert.ok(b0.edges.size > 2000, `fixture edges ${b0.edges.size}`);
    const base = m.view.ws2Stats().edges;
    const placements = () => m.view.stats().edgePlacements;

    // Add one card to the first section.
    let next = cloneTree(m.tree());
    next[":block/children"][0][":block/children"].push({ ":block/uid": "ws2card01", ":block/string": "New card", ":block/props": { plexus: { type: "card", x: 400, y: 900, w: 200, h: 120, v: 2 } }, ":block/children": [] });
    let p0 = placements();
    const add = m.apply(next);
    assert.equal(add.structural, true);
    m.stub.flushFrames();
    let e = m.view.ws2Stats().edges;
    assert.equal(e.local, base.local + 1, "add-card rendered locally");
    assert.ok(e.lastPart < 400, `add-card part ${e.lastPart}`);
    assert.ok(placements() - p0 < 400, `add-card placed ${placements() - p0} edges`);

    // Connect it to a card: the new edge is in the part and gets an element.
    next = cloneTree(m.tree());
    connectionsOf(next)[":block/children"].push({ ":block/uid": "ws2edge01", ":block/string": "((ws2card01)) → ((bc00001))", ":block/props": { plexus: { type: "edge", from: "ws2card01", to: "bc00001", dir: "one" } }, ":block/children": [], ":block/open": false });
    p0 = placements();
    m.apply(next);
    m.stub.flushFrames();
    e = m.view.ws2Stats().edges;
    assert.equal(e.local, base.local + 2, "connect rendered locally");
    assert.ok(e.lastPart >= 1 && e.lastPart < 400, `connect part ${e.lastPart}`);
    assert.ok(m.view.root.querySelector('.pxd-edges [data-uid="ws2edge01"]') || m.view.root.querySelector('[data-uid="ws2edge01"]'), "the new edge is drawn");
    assert.ok(placements() - p0 < 400, `connect placed ${placements() - p0}`);

    // Delete the edge and the card: the edge element goes although no part names it.
    next = cloneTree(m.tree());
    connectionsOf(next)[":block/children"] = connectionsOf(next)[":block/children"].filter((c) => c[":block/uid"] !== "ws2edge01");
    next[":block/children"][0][":block/children"] = next[":block/children"][0][":block/children"].filter((c) => c[":block/uid"] !== "ws2card01");
    p0 = placements();
    m.apply(next);
    m.stub.flushFrames();
    e = m.view.ws2Stats().edges;
    assert.equal(e.local, base.local + 3, "delete rendered locally");
    assert.equal(m.view.root.querySelector('[data-uid="ws2edge01"]'), null, "the removed edge left the DOM");
    assert.ok(placements() - p0 < 400, `delete placed ${placements() - p0}`);

    // A wide change still re-places the whole board.
    next = cloneTree(m.tree());
    for (const sec of next[":block/children"].slice(0, 40)) {
      if (!Array.isArray(sec[":block/children"])) continue;
      sec[":block/children"].push({ ":block/uid": `ws2w${sec[":block/uid"]}`, ":block/string": "x", ":block/props": { plexus: { type: "card", x: 10, y: 10, w: 100, h: 60, v: 2 } }, ":block/children": [] });
    }
    m.apply(next);
    m.stub.flushFrames();
    assert.equal(m.view.ws2Stats().edges.local, base.local + 3, "40 sections changed: full render");
  } finally {
    m.done();
  }
});

test("WS2: button zoom eases on a will-change layer that a click burst keeps; the settle drops it", async () => {
  const m = mountStress();
  try {
    await m.settled();
    const root = m.view.root;
    const world = root.querySelector(".pxd-world");
    assert.equal(world.style.willChange || "", "");
    let current = world.style.willChange || "";
    const writes = [];
    Object.defineProperty(world.style, "willChange", {
      configurable: true,
      enumerable: true,
      get: () => current,
      set: (v) => { writes.push(String(v)); current = String(v); },
    });
    const seen = [];
    for (let i = 0; i < 6; i += 1) {
      root.querySelector(i % 2 ? ".pxd-toolbar__zoom-out" : ".pxd-toolbar__zoom-in").click();
      m.stub.flushFrames();
      seen.push(world.style.willChange);
      assert.equal(root.hasAttribute("data-pxd-zooming"), true, `click ${i} keeps the zoom transition`);
      assert.equal(m.view.ws2Stats().zoomLayer, true);
    }
    assert.deepEqual([...new Set(seen)], ["transform"]);
    // One layer for the whole burst: no write took it down between clicks.
    assert.equal(writes.filter((v) => v === "").length, 0, `writes ${writes}`);
    await m.settled();
    await vtick(400); m.stub.flushTimers(); await m.settled();
    assert.equal(root.hasAttribute("data-pxd-zooming"), false);
    assert.equal(world.style.willChange, "", "the layer goes after the settle");
    assert.equal(m.view.ws2Stats().zoomLayer, false);
  } finally {
    m.done();
  }
});

test("WS2: a pan right after a button zoom clears the zoom transition and its layer", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const board = buildBoard({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Z}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [{ ":block/uid": "cardAAAA1", ":block/string": "A", ":block/order": 0, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 200, ":h": 100 } }, ":block/children": [] }] });
    const mountEl = stub.document.createElement("div");
    stub.document.body.append(mountEl);
    const view = mountBoardView({
      host: { graph: "Svy", renderString(el, s) { el.textContent = s; }, renderBlock() {}, unmount() {} },
      session: { uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), on() { return () => {}; }, release() {} },
      mountEl,
      settings: { get: (k) => (k === "motion" ? "full" : undefined) },
      version: "1.0.0",
    });
    stub.flushFrames();
    const root = view.root;
    const world = root.querySelector(".pxd-world");
    root.querySelector(".pxd-toolbar__zoom-in").click();
    stub.flushFrames();
    assert.equal(root.hasAttribute("data-pxd-zooming"), true);
    assert.equal(world.style.willChange, "transform");
    stub.dispatch(root, "wheel", { deltaMode: 0, deltaX: 30, deltaY: 30, clientX: 400, clientY: 300 });
    stub.flushFrames();
    assert.equal(root.hasAttribute("data-pxd-zooming"), false, "a pan clears the transition");
    assert.equal(view.ws2Stats().zoomLayer, false);
    // Motion none: no transition and no layer.
    view.setSettings({ get: (k) => (k === "motion" ? "none" : undefined) });
    stub.flushFrames();
    for (let i = 0; i < 20; i += 1) { stub.flushTimers(); stub.flushFrames(); }
    await tick(300);
    for (let i = 0; i < 20; i += 1) { stub.flushTimers(); stub.flushFrames(); }
    root.querySelector(".pxd-toolbar__zoom-in").click();
    stub.flushFrames();
    assert.equal(root.hasAttribute("data-pxd-zooming"), false);
    assert.equal(view.ws2Stats().zoomLayer, false);
    view.dispose();
  } finally {
    restore();
  }
});

// A board of PDF cards (every one in view) and a counting pdfCover.
function mountPdfs(n, { flags = {} } = {}) {
  noteSpeedFlags(flags);
  resetSharedBgBudget();
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  stub.localStorage.setItem("plexus-diagram:vp:Svy:boardPDF1", JSON.stringify({ x: 0, y: 0, zoom: 1 }));
  const children = Array.from({ length: n }, (_, i) => ({
    ":block/uid": `pdfc${String(i).padStart(5, "0")}`,
    ":block/string": `{{[[pdf]]: https://example.com/p${i}.pdf}}`,
    ":block/order": i,
    ":block/props": { ":plexus": { ":x": 20 + (i % 8) * 150, ":y": 20 + Math.floor(i / 8) * 190, ":w": 140, ":h": 180 } },
    ":block/children": [],
  }));
  const board = buildBoard({ ":block/uid": "boardPDF1", ":block/string": "{{[[diagram]]:PDFs}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": children }, { resolve: () => "", propsOf: () => null });
  const counts = new Map();
  const calls = { pdfCover: 0 };
  const host = {
    graph: "Svy",
    renderString(el, s) { el.textContent = s; }, renderBlock() {}, renderPage() {}, unmount() {},
    pagePreview: () => ({ exists: false, blocks: [] }), pullTree: () => [], blockString: () => null,
    openBlock() {}, openInSidebar() {}, searchPages: () => [], searchBlocks: () => [], related: () => [],
    blockPageUid: () => "", pdfPageUrl: () => "",
    pdfCover: (src) => { calls.pdfCover += 1; return { title: "T", pageUid: "pg", count: counts.get(src) ?? 3 }; },
  };
  const subs = new Map();
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), release() {}, setLinkMode() {},
    on(name, fn) { if (!subs.has(name)) subs.set(name, new Set()); subs.get(name).add(fn); return () => subs.get(name)?.delete(fn); },
  };
  const mountEl = stub.document.createElement("div");
  mountEl._rect = { left: 0, top: 0, width: 1400, height: 900, right: 1400, bottom: 900, x: 0, y: 0 };
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "1.0.0" });
  const buttons = () => [...view.root.querySelectorAll(".pxd-pdf-highlights")];
  const drain = async () => {
    for (let i = 0; i < 60 && view.ws2Stats().pdfCounts.running; i += 1) {
      stub.flushIdle(); stub.flushTimers(); stub.flushFrames();
      await tick(5);
    }
  };
  const emit = (dirty, structural) => { for (const fn of subs.get("change") || []) fn({ dirty, structural }); };
  const done = () => { try { view.dispose(); } catch { /* gone */ } restore(); noteSpeedFlags(null); resetSharedBgBudget(); };
  return { stub, view, calls, counts, buttons, drain, emit, board, done };
}

test("WS2: many PDF shells get their buttons with no count query in the frame; the counts follow in parts", async () => {
  const f = mountPdfs(24);
  try {
    f.stub.flushFrames();
    const shells = f.buttons().length;
    assert.ok(shells > 8, `pdf buttons ${shells}`);
    const first = f.view.ws2Stats().pdfCounts;
    assert.equal(first.queries, 0, "no pdfCover count query during the render frame");
    assert.ok(first.running && first.queued >= shells, `queued ${first.queued}`);
    assert.ok(f.buttons().every((b) => b.getAttribute("data-count") === "0"), "cached count (none yet) shown");
    await f.drain();
    const after = f.view.ws2Stats().pdfCounts;
    assert.equal(after.running, false);
    assert.equal(after.queries, shells);
    assert.ok(after.parts >= Math.ceil(shells / 5), `parts ${after.parts}`);
    assert.ok(f.buttons().every((b) => b.getAttribute("data-count") === "3"), "real counts painted");

    // A structural edit re-reads the counts in the background, not in the frame.
    f.emit(new Set([f.board.items.keys().next().value]), true);
    f.stub.flushFrames();
    assert.equal(f.view.ws2Stats().pdfCounts.queries, shells, "no query in the structural frame");
    await f.drain();
    assert.equal(f.view.ws2Stats().pdfCounts.queries, shells * 2);

    // refreshPdfHighlightCounts (a card style repaint) is sliced the same way, and keeps the last count until read.
    for (const k of [...Array(24).keys()]) f.counts.set(`{{[[pdf]]: https://example.com/p${k}.pdf}}`, 7);
    f.view.setSettings({ get: (k) => (k === "pdf-cover" ? "off" : undefined) });
    assert.equal(f.view.ws2Stats().pdfCounts.queries, shells * 2, "no query in the repaint");
    assert.equal(f.view.ws2Stats().pdfCounts.running, true);
    await f.drain();
    assert.equal(f.view.ws2Stats().pdfCounts.queries, shells * 3);
    assert.ok(f.buttons().every((b) => b.getAttribute("data-count") === "7"));
  } finally {
    f.done();
  }
});

test("WS2: a few PDFs, or bgBudget off, keep the synchronous count pass", async () => {
  for (const [n, flags] of [[4, {}], [24, { bgBudget: false }]]) {
    const f = mountPdfs(n, { flags });
    try {
      f.stub.flushFrames();
      const shells = f.buttons().length;
      const s = f.view.ws2Stats().pdfCounts;
      assert.equal(s.jobs, 0, `${n} ${JSON.stringify(flags)}: no job`);
      assert.equal(s.queries, shells);
      assert.ok(f.buttons().every((b) => b.getAttribute("data-count") === "3"));
    } finally {
      f.done();
    }
  }
});

test("WS2: badgeStatsByUid is memoized until a badge write or a new board", async () => {
  const m = mountStress();
  try {
    await m.settled();
    const a = m.view.snapshotSource()?.badges;
    const b = m.view.snapshotSource()?.badges;
    assert.ok(a instanceof Map);
    assert.equal(a, b, "same map while nothing changed");
    const hits = m.view.ws2Stats().badges.hits;
    for (let i = 0; i < 10; i += 1) m.view.snapshotSource();
    assert.equal(m.view.ws2Stats().badges.hits, hits + 10);
    // A new board object (any change) builds it again.
    const next = cloneTree(m.tree());
    next[":block/children"][0][":block/children"][0][":block/string"] = "Card 1 renamed";
    m.apply(next);
    m.stub.flushFrames();
    const c = m.view.snapshotSource()?.badges;
    assert.notEqual(c, a, "new board, new map");
    assert.equal(m.view.snapshotSource()?.badges, c);
  } finally {
    m.done();
  }
});

test("WS2: a badge cache write invalidates the memo (source contract)", () => {
  const src = readFileSync(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  assert.match(src, /set\(key, value\) \{ badgeRev \+= 1; return super\.set\(key, value\); \}/);
  assert.match(src, /delete\(key\) \{ badgeRev \+= 1; return super\.delete\(key\); \}/);
  assert.match(src, /badgeMemo\.board === b && badgeMemo\.rev === badgeRev/);
});
