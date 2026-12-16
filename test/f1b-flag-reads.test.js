// F1b-1: the badgeMemo and coverKeyMemo speed flags are read once per pass, never per card (the hard rule on speed
// flags). The counters are the renderer's badgeAllocStats().memoReads and the view's underlayStats().coverKey.flagReads.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { resetSharedBgBudget } from "../src/bg-budget.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { bindSpeedFlagSource, noteSpeedFlags } from "../src/settings.js";
import { createItemRenderer } from "../src/view/cards.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => { bindSpeedFlagSource(null); noteSpeedFlags(null); resetSharedBgBudget(); });

const blk = (uid, string, plexus, order) => ({
  ":block/uid": uid, ":block/string": string, ":block/order": order,
  ":block/props": plexus ? { ":plexus": plexus } : {}, ":block/children": [],
});
const visible = { x: -10000, y: -10000, w: 20000, h: 20000 };

function badgeHarness(n) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const host = { renderString(node, string) { node.textContent = string; }, unmount() {}, blockString: () => null, pullTree: () => [], pullBoard: () => null, pagePreview: () => ({ exists: false, blocks: [] }) };
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  doc.body.append(sectionsLayer); doc.body.append(itemsLayer);
  const idle = [];
  const timers = { idle(fn) { idle.push(fn); return () => {}; }, later() { return () => {}; } };
  const r = createItemRenderer({ doc, host, session: {}, itemsLayer, sectionsLayer, timers });
  const children = Array.from({ length: n }, (_, i) => blk(`card${String(i).padStart(5, "0")}`, `Card ${i}`, { ":x": (i % 40) * 220, ":y": Math.floor(i / 40) * 120, ":w": 200, ":h": 100 }, i));
  const board = buildBoard({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Test}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": children });
  r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
  r.setLod("detail", 1);
  r.scheduleContent({ visibleRect: visible, zoom: 1, tier: "detail" });
  while (idle.length) idle.shift()({ timeRemaining: () => 10, didTimeout: false });
  return { r, shell: (uid) => r.shellOf(uid), done() { r.dispose(); restore(); } };
}

test("F1b-1 badgeMemo: a 1,500-shell badge pass reads the flag once", () => {
  // The settings getter behind notedSpeedFlags(), wrapped: each speed flag read calls it once.
  let gets = 0;
  bindSpeedFlagSource(() => { gets += 1; return {}; });
  const h = badgeHarness(1500);
  try {
    h.r.setShowBadges(true);
    h.r.setBadges(new Map([["card00001", { refs: 2, boards: 0, open: 0, done: 0 }]]));
    const builds = h.r.badgeBuildCount();
    const before = h.r.badgeAllocStats().memoReads;
    gets = 0;
    h.r.setChanged(null);
    assert.ok(gets <= 2, `settings getter calls in the pass: ${gets}`);
    assert.equal(h.r.badgeAllocStats().memoReads - before, 1, "one flag read for the pass");
    assert.equal(h.r.badgeBuildCount(), builds, "the memo still skips every unchanged card");
  } finally { h.done(); }
});

test("F1b-1 badgeMemo off: the pass still reads once and rebuilds every card (the old path)", () => {
  noteSpeedFlags({ badgeMemo: false });
  const h = badgeHarness(1500);
  try {
    h.r.setShowBadges(true);
    h.r.setBadges(new Map([["card00001", { refs: 2, boards: 0, open: 0, done: 0 }]]));
    const builds = h.r.badgeBuildCount();
    const before = h.r.badgeAllocStats().memoReads;
    h.r.setChanged(null);
    assert.equal(h.r.badgeAllocStats().memoReads - before, 1, "one flag read for the pass");
    assert.ok(h.r.badgeBuildCount() - builds >= 1000, `every card builds again: ${h.r.badgeBuildCount() - builds}`);
  } finally { h.done(); }
});

const N = 200;
const pdfString = (i) => `{{[[pdf]]: https://example.test/paper-${i}.pdf}}`;
const srcUid = (i) => `pdfsrc${String(i).padStart(3, "0")}`;
function rawPdfBoard() {
  const children = [];
  for (let i = 0; i < N; i += 1) children.push(blk(`pcard${String(i).padStart(4, "0")}`, `((${srcUid(i)}))`, { ":x": (i % 20) * 260, ":y": Math.floor(i / 20) * 200, ":w": 220, ":h": 160 }, i));
  for (let i = 0; i < 300; i += 1) children.push(blk(`note${String(i).padStart(4, "0")}`, `note ${i}`, { ":x": (i % 20) * 260, ":y": 4200 + Math.floor(i / 20) * 200, ":w": 220, ":h": 160 }, N + i));
  return { ":block/uid": "f1bboard1", ":block/string": "{{[[diagram]]:F1b}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": children };
}
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

async function coverPasses(flags, zoom = 0.1, wheel = false) {
  resetSharedBgBudget();
  noteSpeedFlags(flags);
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  const reads = { n: 0 };
  const strings = new Map(Array.from({ length: N }, (_, i) => [srcUid(i), pdfString(i)]));
  const board = buildBoard(rawPdfBoard(), { resolve: (uid) => strings.get(uid) ?? null });
  const host = {
    graph: "g", stats: {},
    renderString(node, string) { node.textContent = string; },
    renderBlock(node, uid) { node.textContent = uid; },
    unmount() {},
    pagePreview: () => ({ exists: false, blocks: [] }),
    pullTree: () => [],
    blockString: (uid) => { reads.n += 1; return strings.get(uid) ?? null; },
    openBlock() {}, openInSidebar() {}, searchPages: () => [], searchBlocks: () => [], related: () => [],
  };
  const session = { uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), on() { return () => {}; }, release() {}, setLinkMode() {} };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "3.68.0", initialViewport: { x: 40, y: 40, zoom } });
  const flush = async (n) => { for (let i = 0; i < n; i += 1) { stub.flushFrames(); stub.flushIdle(); stub.flushTimers(); await tick(2); } };
  try {
    await flush(30);
    await tick(400);
    await flush(200);
    const s0 = view.underlayStats();
    if (wheel) {
      for (let i = 0; i < 6; i += 1) { stub.dispatch(view.root, "wheel", { deltaX: 40, deltaY: 30, ctrlKey: false, deltaMode: 0, clientX: 600, clientY: 400 }); stub.flushFrames(); }
    } else {
      const btn = view.root.querySelector(".pxd-rail__zoom-in") || view.root.querySelector(".pxd-toolbar__zoom-in");
      stub.dispatch(btn, "click", {});
    }
    for (let i = 0; i < 4; i += 1) stub.flushFrames();
    const s1 = view.underlayStats();
    await tick(160);
    await flush(30);
    const s2 = view.underlayStats();
    return { burstDraws: s1.draws - s0.draws, burstReads: s1.coverKey.flagReads - s0.coverKey.flagReads, burstKeys: s1.coverKey.reads + s1.coverKey.hits - s0.coverKey.reads - s0.coverKey.hits, draws: s2.draws - s0.draws, flagReads: s2.coverKey.flagReads - s0.coverKey.flagReads, hits: s2.coverKey.hits - s0.coverKey.hits, hostReads: reads.n };
  } finally {
    view.dispose();
    restore();
    noteSpeedFlags(null);
    resetSharedBgBudget();
  }
}

test("F1b-1 coverKeyMemo: an overview canvas paint over 200 PDF cards reads the flag once", async () => {
  const on = await coverPasses({ overviewCanvas: true });
  assert.equal(on.draws, 1, `one canvas paint: ${JSON.stringify(on)}`);
  assert.ok(on.hits >= N, `every PDF card's cover key came from the memo: ${JSON.stringify(on)}`);
  assert.equal(on.flagReads, 1, `one flag read for the paint: ${JSON.stringify(on)}`);
});

test("F1b-1 coverKeyMemo: a burst redraw reads the flag once for the pass; off still takes the old path", async () => {
  const on = await coverPasses({ overviewCanvas: false }, 0.6, true);
  assert.equal(on.burstDraws, 1, `one burst paint: ${JSON.stringify(on)}`);
  assert.ok(on.burstKeys >= 100, `the burst drew over 100 PDF cards: ${JSON.stringify(on)}`);
  assert.equal(on.burstReads, 1, `one flag read for the burst: ${JSON.stringify(on)}`);
  const off = await coverPasses({ overviewCanvas: false, coverKeyMemo: false }, 0.6, true);
  assert.equal(off.burstDraws, 1, `one burst paint: ${JSON.stringify(off)}`);
  assert.equal(off.burstReads, 1, `one flag read for the burst: ${JSON.stringify(off)}`);
  assert.equal(off.burstKeys, 0, `off: no memo lookups, the key is read from the source: ${JSON.stringify(off)}`);
});
