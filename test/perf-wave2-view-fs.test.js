// WS6 (wave 2, stress board): O(1) paintRects and edgeAnchor, local edges with a links change, PDF counts that skip
// unchanged PDFs, a zoom-in that names only the edges that move, a fullscreen cover that restyles nothing under
// <body>, and gesture rules keyed on the few shells whose handles can show.
import { hasBodyState } from "../src/body-state.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { resetSharedBgBudget } from "../src/bg-budget.js";
import { anchorUid, buildBoard, diffBoards, edgeAnchor, hasCollapsedSection, worldRects } from "../src/model/board.js";
import { bigBoardTree } from "../src/model/stress-board.js";
import { noteSpeedFlags } from "../src/settings.js";
import { mountBoardView } from "../src/view/board-view.js";
import { applyFullscreenChrome, FS_BACKDROP_CLASS, FS_BACKDROP_ON, FS_COVER_CLASS, FS_CRUMB_HIDE, fsBackdrop, holdFsCover } from "../src/view/fullscreen.js";
import { mountBig, settledIn, tick } from "./fixtures/big-mount.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const css = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8");
const cssRules = () => [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));

// The walk anchorUid always ran (before WS6).
function walkAnchor(board, uid) {
  const start = board?.items.get(uid);
  if (!start) return uid;
  let cur = uid;
  if (start.type === "text" && start.look === "section-note") {
    const parent = board.items.get(start.parentUid);
    if (parent?.type === "section") cur = parent.uid;
  }
  let collapsed = null;
  let walk = cur;
  while (walk && walk !== board.uid) {
    const item = board.items.get(walk);
    if (!item) break;
    if (item.type === "section" && item.collapsed) collapsed = item.uid;
    walk = item.parentUid;
  }
  return collapsed || cur;
}

// ---------------------------------------------------------------- 1. edgeAnchor / anchorUid

test("WS6 anchorUid: matches the walk on the stress board with no fold, with folds, and after a fold in place", () => {
  const board = buildBoard(bigBoardTree());
  assert.ok(board.items.size > 1500);
  const sections = [...board.items.values()].filter((i) => i.type === "section");
  assert.ok(sections.length > 10, `sections ${sections.length}`);
  assert.equal(hasCollapsedSection(board), sections.some((s) => s.collapsed));
  for (const s of sections) s.collapsed = false;
  assert.equal(hasCollapsedSection(board), false, "no fold");
  for (const uid of board.items.keys()) assert.equal(anchorUid(board, uid), walkAnchor(board, uid), uid);
  sections[3].collapsed = true;
  assert.equal(hasCollapsedSection(board), true, "a section folded in place is seen");
  let moved = 0;
  for (const uid of board.items.keys()) {
    const a = anchorUid(board, uid);
    assert.equal(a, walkAnchor(board, uid), uid);
    if (a !== uid) moved += 1;
  }
  assert.ok(moved > 0, "members of the folded section anchor to it");
  for (const e of board.edges.values()) {
    assert.equal(edgeAnchor(board, e.from, e.homeFrom), board.items.has(e.from) ? walkAnchor(board, e.from) : edgeAnchor(board, e.from, e.homeFrom));
  }
  sections[3].collapsed = false;
  assert.equal(hasCollapsedSection(board), false, "unfolded in place");
});

test("WS6 hasCollapsedSection: a section object replaced in the Map, or a Map that grew, is listed again", () => {
  const board = buildBoard(bigBoardTree());
  for (const i of board.items.values()) if (i.type === "section") i.collapsed = false;
  assert.equal(hasCollapsedSection(board), false);
  const sec = [...board.items.values()].find((i) => i.type === "section");
  board.items.set(sec.uid, { ...sec, collapsed: true });
  assert.equal(hasCollapsedSection(board), true, "replaced section object");
  board.items.set(sec.uid, { ...sec, collapsed: false });
  assert.equal(hasCollapsedSection(board), false);
  board.items.set("ws6-newsec", { uid: "ws6-newsec", type: "section", collapsed: true, parentUid: board.uid, x: 0, y: 0, w: 10, h: 10 });
  assert.equal(hasCollapsedSection(board), true, "a new collapsed section");
  assert.equal(hasCollapsedSection(null), false);
});

test("WS6 edgeAnchor: both ends of every stress-board edge resolve without a parent walk when nothing is folded", () => {
  const board = buildBoard(bigBoardTree());
  for (const i of board.items.values()) if (i.type === "section") i.collapsed = false;
  let reads = 0;
  const items = board.items;
  const get = items.get.bind(items);
  items.get = (k) => { reads += 1; return get(k); };
  for (const e of board.edges.values()) { edgeAnchor(board, e.from, e.homeFrom); edgeAnchor(board, e.to, e.homeTo); }
  items.get = get;
  // One read for the item, one more for a section note's parent, plus the section memo's freshness check per call.
  const ends = board.edges.size * 2;
  const sections = [...items.values()].filter((i) => i.type === "section").length;
  assert.ok(reads <= ends * (2 + sections), `reads ${reads} for ${ends} ends`);
  assert.ok(board.edges.size > 2000);
});

// ---------------------------------------------------------------- 1. paintRects in the view

test("WS6 paintRects: repeated calls on the same board state return the same Map; a new board or rects recompute", async () => {
  const m = mountBig({ x: -300, y: -200, zoom: 0.6 }, { virtualClock: true });
  try {
    await settledIn(m);
    const a = m.view.snapshotSource().rects;
    const b = m.view.snapshotSource().rects;
    assert.ok(a instanceof Map && a.size > 1000);
    assert.equal(b, a, "kept");
    // commitMove publishes new rects for the same board.
    const uid = [...m.board.items.values()].find((i) => i.type === "card" && i.parentUid === m.board.uid)?.uid
      || [...m.board.items.values()].find((i) => i.type === "card").uid;
    await m.session.commitMove([uid], 40, 0);
    m.stub.flushFrames();
    const c = m.view.snapshotSource().rects;
    assert.notEqual(c, a, "new rects");
    assert.equal(c.get(uid).x, a.get(uid).x + 40);
    assert.equal(m.view.snapshotSource().rects, c);
  } finally { m.done(); }
});

// ---------------------------------------------------------------- 2. local edges with links

function mountStress() {
  const clock = { t: 9_000_000 };
  const prevNow = globalThis.performance.now;
  globalThis.performance.now = () => clock.t;
  noteSpeedFlags({});
  resetSharedBgBudget();
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  stub.localStorage.setItem("plexus-diagram:vp:Svy:bigroot", JSON.stringify({ x: -300, y: -200, zoom: 0.6 }));
  let tree = bigBoardTree();
  const board = buildBoard(tree);
  const host = {
    graph: "Svy",
    renderString(el, string) { el.textContent = string; }, renderBlock(el, uid) { el.textContent = uid; }, unmount() {},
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
    clock.t += 0;
    await new Promise((r) => setTimeout(r, 0));
    for (let i = 0; i < 4; i += 1) { stub.flushFrames(); stub.flushIdle(); stub.flushTimers(); }
  };
  const settled = async () => { await pump(300); clock.t += 160; await pump(4); clock.t += 200; await pump(100); };
  const apply = (nextTree) => {
    tree = nextTree;
    const next = buildBoard(nextTree);
    const { structural, dirty } = diffBoards(session.board, next);
    session.board = next;
    session.rects = worldRects(next);
    for (const fn of subs.get("change") || []) fn({ dirty, structural });
    return { structural, dirty };
  };
  const emit = (name, arg) => { for (const fn of subs.get(name) || []) fn(arg); };
  const done = () => {
    try { view.dispose(); } catch { /* gone */ }
    restore();
    noteSpeedFlags(null);
    globalThis.performance.now = prevNow;
    resetSharedBgBudget();
  };
  return { stub, view, session, pump, settled, apply, emit, tree: () => tree, done };
}
const cloneTree = (t) => JSON.parse(JSON.stringify(t));

test("WS6: adding a card that also changes the links renders the user edges locally and still places the links", async () => {
  const m = mountStress();
  try {
    await m.settled();
    const base = m.view.ws2Stats().edges;
    const placements = () => m.view.stats().edgePlacements;
    const next = cloneTree(m.tree());
    next[":block/children"][0][":block/children"].push({ ":block/uid": "ws6card01", ":block/string": "New card [[Some page]]", ":block/props": { plexus: { type: "card", x: 400, y: 900, w: 200, h: 120, v: 2 } }, ":block/children": [] });
    const p0 = placements();
    const add = m.apply(next);
    assert.equal(add.structural, true);
    // The derived links changed with it: one link from the new card.
    const a = [...m.session.board.items.keys()].find((u) => u !== "ws6card01" && m.session.board.items.get(u)?.type === "card");
    m.session.links = [{ key: `ws6card01->${a}`, from: "ws6card01", to: a, labels: ["mentions"], kind: "ref" }];
    m.emit("links");
    m.stub.flushFrames();
    const e = m.view.ws2Stats().edges;
    assert.equal(e.local, base.local + 1, "rendered locally although the links were dirty");
    assert.ok(e.lastPart < 400, `part ${e.lastPart}`);
    assert.ok(placements() - p0 < 400, `placed ${placements() - p0}`);
    assert.ok(m.view.root.querySelector(".pxd-link"), "the links layer was placed in the same frame");
  } finally { m.done(); }
});

// ---------------------------------------------------------------- 3. PDF counts

function pdfTree(n, extra = []) {
  const children = Array.from({ length: n }, (_, i) => ({
    ":block/uid": `pdfc${String(i).padStart(5, "0")}`,
    ":block/string": `{{[[pdf]]: https://example.com/p${i}.pdf}}`,
    ":block/order": i,
    ":block/props": { ":plexus": { ":x": 20 + (i % 8) * 150, ":y": 20 + Math.floor(i / 8) * 190, ":w": 140, ":h": 180 } },
    ":block/children": [],
  }));
  return { ":block/uid": "boardPDF1", ":block/string": "{{[[diagram]]:PDFs}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [...children, ...extra] };
}
const buildOpts = { resolve: () => "", propsOf: () => null };

function mountPdfs(n, { hostExtra = {}, clock = null } = {}) {
  noteSpeedFlags({});
  resetSharedBgBudget();
  const prevNow = globalThis.performance.now;
  if (clock) globalThis.performance.now = () => clock.t;
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  stub.localStorage.setItem("plexus-diagram:vp:Svy:boardPDF1", JSON.stringify({ x: 0, y: 0, zoom: 1 }));
  const board = buildBoard(pdfTree(n), buildOpts);
  const calls = { pdfCover: 0 };
  const host = {
    graph: "Svy",
    renderString(el, s) { el.textContent = s; }, renderBlock() {}, renderPage() {}, unmount() {},
    pagePreview: () => ({ exists: false, blocks: [] }), pullTree: () => [], blockString: () => null,
    openBlock() {}, openInSidebar() {}, searchPages: () => [], searchBlocks: () => [], related: () => [],
    blockPageUid: () => "", pdfPageUrl: () => "",
    pdfCover: () => { calls.pdfCover += 1; if (clock) clock.t += 5; return { title: "T", pageUid: "pg", count: 3 }; },
    ...hostExtra,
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
    for (let i = 0; i < 80 && view.ws2Stats().pdfCounts.running; i += 1) {
      if (clock) clock.t += 50;
      stub.flushIdle(); stub.flushTimers(); stub.flushFrames();
      await tick(5);
    }
  };
  const publish = (tree) => {
    const next = buildBoard(tree, buildOpts);
    const { structural, dirty } = diffBoards(session.board, next);
    session.board = next;
    session.rects = worldRects(next);
    for (const fn of subs.get("change") || []) fn({ dirty, structural });
    return { structural, dirty };
  };
  const done = () => { try { view.dispose(); } catch { /* gone */ } restore(); noteSpeedFlags(null); globalThis.performance.now = prevNow; resetSharedBgBudget(); };
  return { stub, view, calls, buttons, drain, publish, done };
}

test("WS6: a structural edit that leaves every PDF as it was reads no PDF counts; adding a PDF still reads them", async () => {
  const f = mountPdfs(24);
  try {
    f.stub.flushFrames();
    await f.drain();
    const shells = f.buttons().length;
    assert.ok(shells > 8);
    const q0 = f.view.ws2Stats().pdfCounts.queries;
    assert.equal(q0, shells);
    const note = { ":block/uid": "note00001", ":block/string": "A note", ":block/order": 99, ":block/props": { ":plexus": { ":x": 2000, ":y": 20, ":w": 140, ":h": 80 } }, ":block/children": [] };
    const r = f.publish(pdfTree(24, [note]));
    assert.equal(r.structural, true, "adding a card is structural");
    f.stub.flushFrames();
    await f.drain();
    const s1 = f.view.ws2Stats().pdfCounts;
    assert.equal(s1.queries, q0, "no PDF count re-read for a note card");
    assert.equal(f.buttons().length, shells, "the buttons stay");
    f.publish(pdfTree(25, [note]));
    f.stub.flushFrames();
    await f.drain();
    assert.ok(f.view.ws2Stats().pdfCounts.queries > q0, "a new PDF re-reads");
  } finally { f.done(); }
});

test("WS6: the count job warms the host's cover index one step a turn before it reads, and stops a part at 4 ms", async () => {
  const clock = { t: 3_000_000 };
  const warm = { steps: 0, readsBeforeWarm: 0 };
  let view = null;
  const queries = () => view?.ws2Stats().pdfCounts.queries ?? 0;
  const f = mountPdfs(24, {
    clock,
    hostExtra: {
      warmCoverIndexJob: () => {
        warm.steps += 1;
        if (warm.steps < 3) { warm.readsBeforeWarm += queries(); return false; }
        return true;
      },
    },
  });
  view = f.view;
  try {
    f.stub.flushFrames();
    assert.equal(queries(), 0, "no count read in the frame");
    await f.drain();
    assert.ok(warm.steps >= 3, `warm steps ${warm.steps}`);
    assert.equal(warm.readsBeforeWarm, 0, "no count read before the index was warm");
    const s = f.view.ws2Stats().pdfCounts;
    // A late title repaint can queue a few counts again; every button was read at least once.
    assert.ok(s.queries >= f.buttons().length, `queries ${s.queries}`);
    // Each read costs 5 ms on the test clock: one read a part (the 4 ms wall clock), plus the two warm parts.
    assert.ok(s.parts >= s.queries + 2, `parts ${s.parts} for ${s.queries} reads`);
  } finally { f.done(); }
});

// ---------------------------------------------------------------- 4. zoom-in

const headsOf = (m) => {
  const out = new Map();
  for (const g of m.view.root.querySelectorAll(".pxd-edge")) {
    if (g.getAttribute("display") === "none") continue;
    out.set(g.getAttribute("data-uid") || g.dataset?.uid, g.querySelector(".pxd-edge__head")?.getAttribute("d"));
  }
  return out;
};

test("WS6: a zoom-in names only the attached, in-view and block-end edges, and no shown edge keeps an old-zoom head", async () => {
  let r = null;
  const m = mountBig({ x: 300, y: 20, zoom: 0.1 }, { flags: { overviewCanvas: false }, fullscreen: true, virtualClock: true });
  try {
    await settledIn(m);
    for (let i = 0; i < 12; i += 1) { m.stub.dispatch(m.view.root, "wheel", { deltaX: 0, deltaY: -60, ctrlKey: true, deltaMode: 0, clientX: 700, clientY: 450 }); m.stub.flushFrames(); }
    for (let i = 0; i < 30; i += 1) { await tick(30); m.stub.flushTimers(); m.stub.flushFrames(); m.stub.flushIdle(); }
    await m.pump(60);
    r = { heads: headsOf(m), stats: m.view.ws2Stats().edgeZoom, audit: m.view.paintAudit(), edges: m.board.edges.size, vp: m.view.viewport() };
  } finally { m.done(); }
  assert.ok(r.vp.zoom > 0.1, `zoomed in to ${r.vp.zoom}`);
  assert.ok(r.stats.narrowed >= 1, "the zoom-in took the narrow path");
  assert.ok(r.stats.named < r.edges, `named ${r.stats.named} of ${r.edges}`);
  assert.equal(r.audit.missing, 0);
  // A fresh mount at the settled camera places every edge it shows whole at that zoom: the same heads.
  const fresh = mountBig(r.vp, { flags: { overviewCanvas: false }, fullscreen: true, virtualClock: true });
  let compared = 0;
  try {
    await settledIn(fresh);
    assert.equal(fresh.view.viewport().zoom, r.vp.zoom);
    for (const [uid, d] of headsOf(fresh)) {
      if (!r.heads.has(uid)) continue;
      assert.equal(r.heads.get(uid), d, uid);
      compared += 1;
    }
  } finally { fresh.done(); }
  assert.ok(compared > 20, `compared ${compared}`);
});

// ---------------------------------------------------------------- 5. fullscreen cover and crumbs

function fakeDoc() {
  const make = (cls = "") => {
    const classes = new Set(cls ? cls.split(" ") : []);
    const el = {
      parentNode: null, style: {}, attrs: {},
      classList: {
        toggle: (c, on) => { const want = on === undefined ? !classes.has(c) : Boolean(on); if (want) classes.add(c); else classes.delete(c); return want; },
        contains: (c) => classes.has(c),
        add: (c) => classes.add(c), remove: (c) => classes.delete(c),
      },
      get className() { return [...classes].join(" "); },
      set className(v) { classes.clear(); for (const c of String(v).split(/\s+/).filter(Boolean)) classes.add(c); },
      setAttribute(k, v) { el.attrs[k] = v; },
      hasAttribute(k) { return Object.hasOwn(el.attrs, k); },
      removeAttribute(k) { delete el.attrs[k]; },
      children: [],
      append(child) { child.parentNode = el; el.children.push(child); },
      remove() { const p = el.parentNode; if (p) { p.children.splice(p.children.indexOf(el), 1); el.parentNode = null; } },
    };
    return el;
  };
  const body = make();
  const crumbs = [make(), make("breadcrumbs-content")];
  const doc = {
    body,
    defaultView: { innerWidth: 1000, innerHeight: 700, getComputedStyle: (n) => ({ backgroundColor: n === body ? "rgb(30, 40, 50)" : "rgba(0, 0, 0, 0)" }) },
    createElement: () => make(),
    querySelector: () => null,
    querySelectorAll: (sel) => {
      if (sel.includes("#roam-breadcrumbs-panel")) return crumbs;
      if (sel === `.${FS_CRUMB_HIDE}`) return crumbs.filter((c) => c.classList.contains(FS_CRUMB_HIDE));
      return [];
    },
  };
  return { doc, body, crumbs };
}

test("WS6 fullscreen: the cover is one backdrop element under the board; crumbs are hidden by their own class", () => {
  const { doc, body, crumbs } = fakeDoc();
  const prevRO = globalThis.ResizeObserver;
  globalThis.ResizeObserver = undefined;
  try {
    const mount = { classList: { toggle() {} }, style: {} };
    const stop = applyFullscreenChrome(mount, true, doc);
    assert.ok(hasBodyState(body, "pxd-has-fullscreen"));
    assert.ok(hasBodyState(body, FS_COVER_CLASS));
    const back = fsBackdrop(doc);
    assert.ok(back, "a backdrop element");
    assert.equal(back.parentNode, body);
    assert.ok(back.classList.contains(FS_BACKDROP_CLASS) && back.classList.contains(FS_BACKDROP_ON));
    assert.equal(back.style.top, mount.style.top, "at the board's box");
    assert.equal(back.style.left, mount.style.left);
    assert.equal(back.style.backgroundColor, "rgb(30, 40, 50)", "the page colour");
    assert.ok(crumbs.every((c) => c.classList.contains(FS_CRUMB_HIDE)));
    stop();
    // Held through a remount gap, the backdrop stays; dropped, it goes.
    holdFsCover(doc, true);
    applyFullscreenChrome(mount, false, doc);
    assert.ok(back.classList.contains(FS_BACKDROP_ON), "held");
    assert.ok(crumbs.every((c) => !c.classList.contains(FS_CRUMB_HIDE)), "crumbs back on exit");
    holdFsCover(doc, false);
    assert.ok(!hasBodyState(body, FS_COVER_CLASS));
    assert.equal(back.parentNode, null, "a dropped hold takes the backdrop out of the page");
    assert.equal(fsBackdrop(doc), null);
    // A second entry puts one backdrop back; leaving takes it out again.
    applyFullscreenChrome(mount, true, doc)();
    assert.ok(fsBackdrop(doc)?.classList.contains(FS_BACKDROP_ON));
    assert.equal(body.children.filter((c) => c.classList.contains(FS_BACKDROP_CLASS)).length, 1);
    applyFullscreenChrome(mount, false, doc);
    assert.equal(body.children.length, 0, "nothing left in the body");
  } finally { globalThis.ResizeObserver = prevRO; }
});

test("WS6 fullscreen CSS: no live rule hides .roam-article or keys the crumbs on a body class; the backdrop sits at 18", () => {
  const live = css.replace(/@supports not \(position: fixed\) \{[\s\S]*?\n\}\n\}/, "");
  assert.ok(!/body\.pxd-fs-cover\s+\.roam-article\s*\{[^}]*visibility/.test(live), "no inherited visibility rule");
  assert.ok(!/pxd-has-fullscreen[^{]*breadcrumbs/.test(live), "no body-class crumb rule");
  const back = cssRules().find((r) => r.sel.includes(".pxd-fs-backdrop.pxd-fs-backdrop--on") && !r.sel.includes("bp3-dark"));
  assert.ok(back && /z-index:\s*18/.test(back.body) && /position:\s*fixed/.test(back.body) && /pointer-events:\s*none/.test(back.body));
  assert.ok(cssRules().some((r) => r.sel === "html:not(.rm-sidecar) .pxd-fs-hide-crumb" && /display:\s*none\s*!important/.test(r.body)));
  for (const r of cssRules()) {
    if (!r.sel.includes("pxd-fs-backdrop")) continue;
    assert.ok(!/visibility|--pxd/.test(r.body), `no inherited property on the backdrop: ${r.sel}`);
  }
});

// ---------------------------------------------------------------- 6. gesture marks

test("WS6 gesture CSS: no ports or grips rule keys on the root's gesture flag", () => {
  for (const r of cssRules()) {
    for (const sel of r.sel.split(",").map((s) => s.trim())) {
      if (!sel.includes("data-pxd-gesturing")) continue;
      const subject = sel.split(/\s+|>/).filter(Boolean).pop();
      assert.ok(!/pxd-(port|ports|grip|handles)\b/.test(subject), `root-flag rule names handles: ${sel}`);
    }
  }
  const marked = cssRules().filter((r) => r.sel.includes("[data-pxd-gesture]"));
  assert.ok(marked.length >= 4, `per-shell gesture rules ${marked.length}`);
});

test("WS6 gesture: a pan marks only the selected shell and the hovered one, and clears them at the end", async () => {
  const m = mountBig({ x: -300, y: -200, zoom: 0.6 }, { virtualClock: true });
  try {
    await settledIn(m);
    const root = m.view.root;
    const shells = [...root.querySelectorAll(".pxd-item, .pxd-section")];
    assert.ok(shells.length > 50, `shells ${shells.length}`);
    const pick = shells.find((s) => s.classList.contains("pxd-item"));
    const uid = pick.getAttribute("data-uid");
    m.view.controller.select([uid]);
    m.stub.flushFrames();
    const hover = shells.find((s) => s !== pick && s.classList.contains("pxd-item"));
    m.stub.dispatch(root.querySelector(".pxd-viewport"), "pointerdown", { button: 1, buttons: 4, clientX: 600, clientY: 400, pointerId: 1 });
    assert.ok(root.hasAttribute("data-pxd-gesturing"), "gesturing");
    const marked = () => [...root.querySelectorAll(".pxd-item, .pxd-section")].filter((s) => s.hasAttribute("data-pxd-gesture"));
    assert.deepEqual(marked(), [m.view.snapshotSource().shellOf(uid)], "only the selected shell, not under the pointer");
    // The pointer comes over an unselected card during the gesture: its grips hide, so it is marked.
    m.stub.dispatch(hover, "pointermove", { clientX: 620, clientY: 410, pointerId: 1, buttons: 4 });
    assert.ok(marked().includes(hover), "the hovered shell is marked");
    assert.equal(marked().length, 2);
    // Over the selected card itself: a mark there changes nothing, and none is added.
    m.stub.dispatch(pick, "pointermove", { clientX: 630, clientY: 420, pointerId: 1, buttons: 4 });
    assert.equal(marked().length, 2);
    m.stub.dispatch(m.stub.document, "pointerup", { button: 1, clientX: 600, clientY: 400, pointerId: 1 });
    await tick(200);
    m.stub.flushTimers(); m.stub.flushFrames();
    assert.equal(root.hasAttribute("data-pxd-gesturing"), false);
    assert.deepEqual(marked(), [], "cleared at the end");
  } finally { m.done(); }
});

test("WS6 fullscreen backdrop mounts inside Roam #app stacking context when present", () => {
  const stub = createDomStub();
  const doc = stub.document;
  const app = doc.createElement("div");
  app.id = "app";
  doc.body.append(app);
  const article = doc.createElement("div");
  article.className = "rm-article-wrapper";
  article.getBoundingClientRect = () => ({ top: 45, left: 232, right: 1200, bottom: 800, width: 968, height: 755 });
  app.append(article);
  const mount = doc.createElement("div");
  article.append(mount);
  const stop = applyFullscreenChrome(mount, true, doc);
  const back = fsBackdrop(doc);
  assert.ok(back, "backdrop created");
  assert.equal(back.parentNode ?? back.parentElement, app, "backdrop sits inside #app (same stacking context as .pxd-mount--fullscreen)");
  assert.ok(back.classList.contains(FS_BACKDROP_ON));
  stop();
  applyFullscreenChrome(mount, false, doc);
  assert.equal(fsBackdrop(doc), null, "backdrop removed on fullscreen exit");
});
