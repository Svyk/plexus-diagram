// W7 Z1-1 (speed flag coverKeyMemo): a rail zoom step over a board of PDF cards that point at their PDF blocks reads
// no block string from Roam after the first paint (the cover key is kept per card for the board object).
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { resetSharedBgBudget } from "../src/bg-budget.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { noteSpeedFlags } from "../src/settings.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const N = 200;
const pdfString = (i) => `{{[[pdf]]: https://example.test/paper-${i}.pdf}}`;
const srcUid = (i) => `pdfsrc${String(i).padStart(3, "0")}`;

function rawBoard() {
  const children = [];
  for (let i = 0; i < N; i += 1) {
    children.push({
      ":block/uid": `pcard${String(i).padStart(4, "0")}`,
      ":block/string": `((${srcUid(i)}))`,
      ":block/order": i,
      ":block/props": { ":plexus": { ":x": (i % 20) * 260, ":y": Math.floor(i / 20) * 200, ":w": 220, ":h": 160 } },
      ":block/children": [],
    });
  }
  // Past CARD_REFS_MAX items: a big board (virtual shells, the overview canvas tier).
  for (let i = 0; i < 300; i += 1) {
    children.push({
      ":block/uid": `note${String(i).padStart(4, "0")}`,
      ":block/string": `note ${i}`,
      ":block/order": N + i,
      ":block/props": { ":plexus": { ":x": (i % 20) * 260, ":y": 4200 + Math.floor(i / 20) * 200, ":w": 220, ":h": 160 } },
      ":block/children": [],
    });
  }
  return { ":block/uid": "z1board01", ":block/string": "{{[[diagram]]:Z1}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": children };
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

async function zoomStepReads(flags) {
  resetSharedBgBudget();
  noteSpeedFlags({ overviewCanvas: true, ...flags });
  const stub = createDomStub({ width: 1200, height: 800 });
  const restore = stub.install();
  const reads = { n: 0 };
  const strings = new Map(Array.from({ length: N }, (_, i) => [srcUid(i), pdfString(i)]));
  const board = buildBoard(rawBoard(), { resolve: (uid) => strings.get(uid) ?? null });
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
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "3.68.0", initialViewport: { x: 40, y: 40, zoom: 0.1 } });
  const flush = async (n) => { for (let i = 0; i < n; i += 1) { stub.flushFrames(); stub.flushIdle(); stub.flushTimers(); await tick(2); } };
  try {
    // Let the open's prebuild finish: its shell builds read each card once, before the step.
    await flush(30);
    await tick(400);
    await flush(200);
    let pdfs = 0;
    for (const item of board.items.values()) if (item.kind === "pdf" && item.target?.kind === "block") pdfs += 1;
    assert.equal(pdfs, N, "every card is a PDF card that points at its PDF block");
    assert.equal(view.state().lod, "overview");
    const before = view.underlayStats().draws;
    reads.n = 0;
    const btn = view.root.querySelector(".pxd-rail__zoom-in") || view.root.querySelector(".pxd-toolbar__zoom-in");
    assert.ok(btn, "a zoom-in button");
    stub.dispatch(btn, "click", {});
    await tick(160);
    await flush(30);
    assert.ok(view.viewport().zoom > 0.1, "the camera zoomed in");
    assert.ok(view.underlayStats().draws > before, "the overview canvas painted the new zoom");
    return reads.n;
  } finally {
    view.dispose();
    restore();
    noteSpeedFlags(null);
    resetSharedBgBudget();
  }
}

afterEach(() => { noteSpeedFlags(null); resetSharedBgBudget(); });

test("Z1-1 coverKeyMemo: a rail zoom step over 200 PDF cards makes no host read after the first paint", async () => {
  const on = await zoomStepReads({});
  const off = await zoomStepReads({ coverKeyMemo: false });
  assert.equal(on, 0, `block-string reads in the zoom step with coverKeyMemo: ${on}`);
  assert.ok(off >= N, `the old path reads each card's source on the zoom step: ${off}`);
});
