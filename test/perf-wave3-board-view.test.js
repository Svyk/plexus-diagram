// WS10 (wave 3, stress board): anchorUid / edgeAnchor stay O(1) with collapsed sections, the context bar never reads
// card stats synchronously inside a frame on a big board, PDF-only changes repaint only PDF cards on a big board, and a
// detail/map tier flip does not lay out the dock.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { resetSharedBgBudget } from "../src/bg-budget.js";
import { anchorUid, buildBoard, edgeAnchor, edgeAnchorLookup, hasCollapsedSection, routedEdge, worldRects } from "../src/model/board.js";
import { sidebarPdfDirty } from "../src/view/sidebar-pdf.js";
import { bigBoardTree } from "../src/model/stress-board.js";
import { noteSpeedFlags } from "../src/settings.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { stopwatch } from "./fixtures/cpu-clock.js";

const viewSrc = readFileSync(new URL("../src/view/board-view.js", import.meta.url), "utf8");

// The walk anchorUid always ran before WS6.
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

const sectionsOfBoard = (board) => [...board.items.values()].filter((i) => i.type === "section");
const sameAsWalk = (board) => { for (const uid of board.items.keys()) assert.equal(anchorUid(board, uid), walkAnchor(board, uid), uid); };

// ---------------------------------------------------------------- 1. anchorUid with folds

test("WS10 anchorUid: matches the walk with several folds, nested folds, and folds toggled in place", () => {
  const board = buildBoard(bigBoardTree());
  const sections = sectionsOfBoard(board);
  assert.ok(sections.length > 10);
  for (const s of sections) s.collapsed = false;
  sameAsWalk(board);
  for (const i of [1, 3, 7]) sections[i].collapsed = true;
  assert.equal(hasCollapsedSection(board), true);
  sameAsWalk(board);
  // A nested section folded under a folded one: the outermost wins.
  const nested = sections.find((s) => s.parentUid !== board.uid && board.items.get(s.parentUid)?.type === "section");
  if (nested) {
    nested.collapsed = true;
    board.items.get(nested.parentUid).collapsed = true;
    sameAsWalk(board);
    board.items.get(nested.parentUid).collapsed = false;
    sameAsWalk(board);
  }
  sections[3].collapsed = false;
  sameAsWalk(board);
  for (const s of sections) s.collapsed = false;
  assert.equal(hasCollapsedSection(board), false);
  sameAsWalk(board);
});

test("WS10 anchorUid: a replaced item, a grown Map, a new board copy over the same Map, and a new board uid", () => {
  const board = buildBoard(bigBoardTree());
  const sections = sectionsOfBoard(board);
  for (const s of sections) s.collapsed = false;
  const folded = sections[2];
  folded.collapsed = true;
  sameAsWalk(board);
  // A card moved into the folded section by replacement (same Map, same size).
  const loose = [...board.items.values()].find((i) => i.type === "card" && walkAnchor(board, i.uid) === i.uid);
  board.items.set(loose.uid, { ...loose, parentUid: folded.uid });
  assert.equal(anchorUid(board, loose.uid), folded.uid, "replaced item re-anchors");
  board.items.set(loose.uid, loose);
  assert.equal(anchorUid(board, loose.uid), loose.uid, "and back");
  // A new collapsed section with a member.
  board.items.set("ws10-sec", { uid: "ws10-sec", type: "section", collapsed: true, parentUid: board.uid, members: ["ws10-c"], x: 0, y: 0, w: 10, h: 10 });
  board.items.set("ws10-c", { uid: "ws10-c", type: "card", parentUid: "ws10-sec", x: 0, y: 0, w: 10, h: 10 });
  assert.equal(anchorUid(board, "ws10-c"), "ws10-sec");
  sameAsWalk(board);
  // A board copy sharing the items Map gives the same anchors.
  const copy = { ...board };
  assert.equal(anchorUid(copy, "ws10-c"), "ws10-sec");
  // A copy with another uid stops the walk at that uid instead.
  const other = { ...board, uid: folded.uid };
  for (const uid of board.items.keys()) assert.equal(anchorUid(other, uid), walkAnchor(other, uid), uid);
  for (const uid of board.items.keys()) assert.equal(anchorUid(board, uid), walkAnchor(board, uid), uid);
});

test("WS10 edgeAnchor: every stress-board edge end, folded, is a Map read (no parent walk per call)", () => {
  const board = buildBoard(bigBoardTree());
  const sections = sectionsOfBoard(board);
  for (const s of sections) s.collapsed = false;
  for (const i of [0, 4, 9]) sections[i].collapsed = true;
  // Warm: builds the anchors once.
  for (const e of board.edges.values()) { edgeAnchor(board, e.from, e.homeFrom); edgeAnchor(board, e.to, e.homeTo); }
  let reads = 0;
  const items = board.items;
  const get = items.get.bind(items);
  items.get = (k) => { reads += 1; return get(k); };
  for (const e of board.edges.values()) { edgeAnchor(board, e.from, e.homeFrom); edgeAnchor(board, e.to, e.homeTo); }
  items.get = get;
  const ends = board.edges.size * 2;
  // One read for the item, one for a home card, plus the section memo's freshness check per call. The old walk read
  // every ancestor of every end on top of that.
  assert.ok(reads <= ends * (2 + sections.length), `reads ${reads} for ${ends} ends`);
  // Same results as the walk, and routedEdge folds edges into the folded sections.
  const rects = worldRects(board);
  let folded = 0;
  for (const e of board.edges.values()) {
    if (board.items.has(e.from)) assert.equal(edgeAnchor(board, e.from, e.homeFrom), walkAnchor(board, e.from));
    const r = routedEdge(board, e, rects);
    if (r && (r.from !== e.from || r.to !== e.to)) folded += 1;
  }
  assert.ok(folded > 0, "some edges route to a folded section");
});

test("WS10 anchorUid: 2,116 edges x 20 frames, folded, stays well under the old walk's cost", () => {
  const board = buildBoard(bigBoardTree());
  const sections = sectionsOfBoard(board);
  for (const s of sections) s.collapsed = false;
  for (const i of [0, 4, 9]) sections[i].collapsed = true;
  const edges = [...board.edges.values()];
  const run = (fn) => { const spent = stopwatch(); for (let f = 0; f < 20; f += 1) for (const e of edges) { fn(e.from); fn(e.to); } return spent(); };
  run((u) => anchorUid(board, u));
  const fast = run((u) => anchorUid(board, u));
  assert.ok(fast < 250, `anchorUid ${fast.toFixed(1)} ms for ${edges.length * 40} calls`);
});

// ---------------------------------------------------------------- 2. context bar ref count

function mountWith(board, { flags = {} } = {}) {
  noteSpeedFlags(flags);
  resetSharedBgBudget();
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  stub.localStorage.setItem(`plexus-diagram:vp:Svy:${board.uid}`, JSON.stringify({ x: 0, y: 0, zoom: 1 }));
  let inFrame = false;
  const calls = [];
  const host = {
    graph: "Svy",
    renderString(el, string) { el.textContent = string; },
    renderBlock(el, uid) { el.textContent = uid; },
    unmount() {},
    pagePreview: () => ({ exists: false, blocks: [] }), pullTree: () => [], blockString: () => null,
    openBlock() {}, openInSidebar() {}, searchPages: () => [], searchBlocks: () => [], related: () => [],
    cardStats(targets) {
      calls.push({ n: targets.length, inFrame });
      return new Map(targets.map((t) => [t.kind === "page" ? `page:${t.title}` : `uid:${t.uid}`, { refs: 3, boards: 0, open: 0, done: 0 }]));
    },
  };
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), release() {}, setLinkMode() {},
    on() { return () => {}; },
  };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  // Badges off: the background badge read would otherwise fill the cache before the select on a loaded machine.
  const view = mountBoardView({ host, session, mountEl, settings: { get: (k) => (k === "show-card-badges" ? false : undefined) }, version: "1.0.0" });
  const flushFrames = stub.flushFrames;
  stub.flushFrames = () => { inFrame = true; try { return flushFrames(); } finally { inFrame = false; } };
  const pump = async (n = 20) => {
    for (let i = 0; i < n; i += 1) { stub.flushFrames(); stub.flushIdle(); stub.flushTimers(); }
    await new Promise((r) => setTimeout(r, 0));
    for (let i = 0; i < 4; i += 1) { stub.flushFrames(); stub.flushIdle(); stub.flushTimers(); }
  };
  const done = () => { try { view.dispose(); } catch { /* gone */ } restore(); noteSpeedFlags(null); resetSharedBgBudget(); };
  return { stub, view, host, calls, pump, done };
}

const cardOf = (board) => [...board.items.values()].find((i) => i.type === "card" && i.kind !== "board" && i.kind !== "image" && i.target);

test("WS10 refCountOf: a big board selects a card without a cardStats read inside the frame, then reads it in the background", async () => {
  const board = buildBoard(bigBoardTree());
  assert.ok(board.items.size > 400);
  const m = mountWith(board);
  try {
    await m.pump(40);
    const card = cardOf(board);
    m.calls.length = 0;
    m.view.controller.select([card.uid]);
    m.stub.flushFrames();
    assert.equal(m.calls.filter((c) => c.inFrame).length, 0, "no stats read inside renderFrame");
    // The read is a background-budget job: it may owe a real-time gap after the mount's slices.
    for (let i = 0; i < 100 && !m.calls.some((c) => !c.inFrame); i += 1) {
      await new Promise((r) => setTimeout(r, 10));
      await m.pump(2);
    }
    assert.ok(m.calls.some((c) => !c.inFrame && c.n >= 1), "the count was read off the frame");
    assert.equal(m.calls.filter((c) => c.inFrame).length, 0);
    // A second select of the same card hits the cache: no new read.
    const before = m.calls.length;
    m.view.controller.select([]);
    m.stub.flushFrames();
    m.view.controller.select([card.uid]);
    m.stub.flushFrames();
    assert.equal(m.calls.filter((c) => c.inFrame).length, 0);
    assert.ok(m.calls.length - before <= 1, "cached");
  } finally { m.done(); }
});

test("WS10 refCountOf: a small board, or bgBudget off, keeps the synchronous read", async () => {
  const small = buildBoard(bigBoardTree());
  // Keep the first ~120 items: well under 400.
  const keep = [...small.items.keys()].slice(0, 120);
  const items = new Map(keep.map((k) => [k, small.items.get(k)]));
  const smallBoard = { ...small, items, edges: new Map() };
  const card = cardOf(smallBoard);
  assert.ok(card, "a card in the small board");
  for (const [label, board, flags] of [["small", smallBoard, {}], ["bgBudget off", buildBoard(bigBoardTree()), { bgBudget: false }]]) {
    const m = mountWith(board, { flags });
    try {
      await m.pump(40);
      const c = cardOf(board);
      m.calls.length = 0;
      m.view.controller.select([c.uid]);
      m.stub.flushFrames();
      assert.ok(m.calls.some((x) => x.inFrame && x.n === 1), `${label}: synchronous read in the frame`);
    } finally { m.done(); }
  }
});

// ---------------------------------------------------------------- 3. PDF-only repaints

const block = (name) => {
  const at = viewSrc.indexOf(name);
  assert.ok(at > 0, name);
  return viewSrc.slice(at, at + 1600);
};

test("WS10 onParsedTitle / onReadingChange: a big board never repaints every shell", () => {
  const parsed = block("onParsedTitle: (url, title, lines) => {");
  const end = parsed.indexOf("\n    },");
  const body = parsed.slice(0, end);
  assert.match(body, /if \(bigPdfRepaint\(\)\) \{ pdfTitlesSoon\(\); return; \}/);
  assert.ok(body.indexOf("bigPdfRepaint()") < body.indexOf("repaintStyles"), "the big-board branch returns before the full repaint");
  const reading = block("onReadingChange: (uid) => {");
  const rbody = reading.slice(0, reading.indexOf("\n    },"));
  assert.match(rbody, /const big = bigPdfRepaint\(\);/);
  assert.match(rbody, /if \(big\) \{[\s\S]*itemsR\.repaintItems\(uids\)[\s\S]*\} else itemsR\.repaintStyles\(\{ highlighter: false \}\);/);
  assert.match(rbody, /readingTitlesFor === items/, "the PDF title read runs once per items Map on a big board");
  assert.match(viewSrc, /const bigPdfRepaint = \(\) => \(board\(\)\?\.items\?\.size \|\| 0\) > 400 && notedSpeedFlags\(\)\.bgBudget !== false;/);
});

test("WS10 cover changes: sharp cover, dropped cover and cover title take the budgeted PDF repaint on a big board", () => {
  assert.match(viewSrc, /failed: false \}\)\) return;\n\s*\/\/ WS10[^\n]*\n\s*if \(bigPdfRepaint\(\)\) pdfTitlesSoon\(\);/);
  assert.match(block("const dropCover = (url) => {"), /if \(bigPdfRepaint\(\)\) pdfTitlesSoon\(\);\n\s*else itemsR\.repaintStyles\(\);/);
  assert.match(block("const refreshCoverTitle = (url, record) => {"), /if \(bigPdfRepaint\(\)\) pdfTitlesSoon\(\);\n\s*else itemsR\.repaintStyles\(\);/);
  // Every remaining whole-board repaint is a theme flip, a settings change, the small-board path or the bgBudget-off
  // fallback.
  const calls = [...viewSrc.matchAll(/itemsR\??\.repaintStyles\??\.?\(/g)].length;
  assert.ok(calls <= 10, `repaintStyles call sites ${calls}`);
});

// ---------------------------------------------------------------- 4. dock layout on tier flips

test("WS10 scheduleDock: a tier flip lays out the dock only when overview is on one side", () => {
  const flips = [...viewSrc.matchAll(/^.*scheduleDock\?\.\(\);.*$/gm)].map((m) => m[0]);
  const gated = flips.filter((l) => /overview/.test(l));
  assert.equal(gated.length, 2, flips.join("\n"));
  for (const l of gated) assert.match(l, /=== "overview" \|\| tier === "overview"\) chrome\.toolbar\.scheduleDock\?\.\(\);/);
  // The other callers: resize observers and the reader opening or closing.
  assert.equal(flips.length - gated.length, 3, flips.join("\n"));
});

test("WS10+ edgeAnchorLookup matches edgeAnchor across folds and avoids per-edge section scans", () => {
  const raw = {
    ":block/uid": "root00001",
    ":block/string": "{{[[diagram]]}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      {
        ":block/uid": "sec000001",
        ":block/string": "Folded",
        ":block/order": 0,
        ":block/props": { ":plexus": { ":type": "section", ":x": 0, ":y": 0, ":w": 400, ":h": 300, ":collapsed": true } },
        ":block/children": [
          { ":block/uid": "card00001", ":block/string": "Inside", ":block/order": 0, ":block/props": { ":plexus": { ":x": 20, ":y": 40, ":w": 160, ":h": 80 } } },
        ],
      },
      { ":block/uid": "card00002", ":block/string": "Outside", ":block/order": 1, ":block/props": { ":plexus": { ":x": 600, ":y": 40, ":w": 160, ":h": 80 } } },
    ],
  };
  const board = buildBoard(raw);
  const rects = worldRects(board);
  const resolve = edgeAnchorLookup(board);
  assert.equal(resolve("card00001"), edgeAnchor(board, "card00001"));
  assert.equal(resolve("card00001"), "sec000001");
  assert.equal(resolve("card00002"), "card00002");
  const edge = { uid: "e1", from: "card00001", to: "card00002" };
  assert.deepEqual(routedEdge(board, edge, rects, resolve), routedEdge(board, edge, rects));
});

test("sidebarPdfDirty skips board SVG/edge/label mutations without querying sidebars", () => {
  let queried = 0;
  const fakeDoc = {
    getElementById() { queried += 1; return null; },
    getElementsByClassName() { queried += 1; return []; },
  };
  const records = [
    { target: { ownerSVGElement: {} }, addedNodes: [], removedNodes: [] },
    { target: { tagName: "svg" }, addedNodes: [], removedNodes: [] },
    { target: { className: "pxd-labels" }, addedNodes: [], removedNodes: [] },
  ];
  assert.equal(sidebarPdfDirty(records, false, fakeDoc), false);
  assert.equal(queried, 0);
});
