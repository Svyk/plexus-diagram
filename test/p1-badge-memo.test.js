import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { noteSpeedFlags } from "../src/settings.js";
import { setTaskAttrNames } from "../src/model/tasks.js";
import { createItemRenderer } from "../src/view/cards.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const blk = (uid, string, plexus, order, children = []) => ({
  ":block/uid": uid, ":block/string": string, ":block/order": order,
  ":block/props": plexus ? { ":plexus": plexus } : {}, ":block/children": children,
});
const CARD = { ":x": 0, ":y": 0, ":w": 200, ":h": 100 };
const rawBoard = (children) => ({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Test}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": children });
const visible = { x: -10000, y: -10000, w: 20000, h: 20000 };

function harness(children, rendererOptions = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const host = { renderString(node, string) { node.textContent = string; }, unmount() {}, blockString: () => null, pullTree: () => [], pullBoard: () => null, pagePreview: () => ({ exists: false, blocks: [] }) };
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  doc.body.append(sectionsLayer); doc.body.append(itemsLayer);
  const idle = [];
  const timers = { idle(fn) { idle.push(fn); return () => {}; }, later(fn) { return () => {}; } };
  const r = createItemRenderer({ doc, host, session: {}, itemsLayer, sectionsLayer, timers, ...rendererOptions });
  let board = buildBoard(rawBoard(children));
  r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
  r.setLod("detail", 1);
  r.scheduleContent({ visibleRect: visible, zoom: 1, tier: "detail" });
  while (idle.length) idle.shift()({ timeRemaining: () => 10, didTimeout: false });
  const reload = (next, dirty) => { board = buildBoard(rawBoard(next)); r.sync({ board, rects: worldRects(board), dirty, structural: true }); };
  return { r, reload, shell: (uid) => r.shellOf(uid), done() { r.dispose(); restore(); } };
}

const kids = () => [blk("cardAAAA1", "Task card\nStatus:: open", CARD, 0, [blk("kidATTR01", "Priority:: high", null, 0)])];
const stats = (n) => new Map([["cardAAAA1", { refs: n, boards: 0, open: 0, done: 0 }]]);

test.afterEach(() => { noteSpeedFlags(null); setTaskAttrNames(null); });

test("badgeMemo: same inputs build nothing; each single input change rebuilds", () => {
  const h = harness(kids());
  try {
    h.r.setShowBadges(true);
    h.r.setBadges(stats(3));
    const row = h.shell("cardAAAA1").querySelector(".pxd-item__badges");
    assert.ok(row);
    const n0 = h.r.badgeBuildCount();
    // unchanged inputs, several forced passes (setChanged(null) runs renderBadges on every shell)
    h.r.setChanged(null); h.r.setChanged(null); h.r.setChanged(null);
    assert.equal(h.r.badgeBuildCount(), n0, "no chip builds when nothing changed");
    assert.equal(h.shell("cardAAAA1").querySelector(".pxd-item__badges"), row, "row untouched");
    // table of single-input changes
    const steps = [
      ["badge stats", () => h.r.setBadges(stats(4))],
      ["task chips mode", () => h.r.setTaskChips("none")],
      ["badges off then on", () => { h.r.setShowBadges(false); h.r.setShowBadges(true); }],
      ["lod off detail and back", () => { h.r.setLod("map", 0.3); h.r.setLod("detail", 1); h.r.setChanged(null); }],
      ["task names", () => { setTaskAttrNames(new Map([["due", new Set(["status"])]])); h.r.setChanged(null); }],
    ];
    for (const [name, act] of steps) {
      const before = h.r.badgeBuildCount();
      act();
      assert.ok(h.r.badgeBuildCount() > before, `${name} rebuilds`);
      const settled = h.r.badgeBuildCount();
      h.r.setChanged(null);
      assert.equal(h.r.badgeBuildCount(), settled, `${name}: next pass builds nothing`);
    }
  } finally { h.done(); }
});

test("badgeMemo: a typed edit (content replaced) and a vanished row rebuild", () => {
  const h = harness(kids());
  try {
    h.r.setShowBadges(true);
    h.r.setBadges(stats(1));
    const before = h.r.badgeBuildCount();
    h.r.setChanged(null);
    assert.equal(h.r.badgeBuildCount(), before);
    const row = h.shell("cardAAAA1").querySelector(".pxd-item__badges");
    row.remove();
    h.r.setChanged(null);
    assert.ok(h.r.badgeBuildCount() > before, "row detached: rebuilt");
    const mid = h.r.badgeBuildCount();
    h.reload([blk("cardAAAA1", "Task card\nStatus:: open", CARD, 0, [blk("kidATTR01", "Priority:: low", null, 0)])], new Set(["cardAAAA1"]));
    h.r.setChanged(null);
    assert.ok(h.r.badgeBuildCount() > mid, "new content rebuilds");
    const texts = h.shell("cardAAAA1").querySelector(".pxd-item__badges").querySelectorAll(".pxd-badge-chip--attr").map((n) => n.textContent);
    assert.ok(texts.includes("Priority: low"));
  } finally { h.done(); }
});

test("badgeMemo flag off: every pass builds, as 3.67.0", () => {
  noteSpeedFlags('{"badgeMemo":false}');
  const h = harness(kids(), { settings: { "speed-flags": '{"badgeMemo":false}' } });
  try {
    h.r.setShowBadges(true);
    h.r.setBadges(stats(3));
    const before = h.r.badgeBuildCount();
    h.r.setChanged(null); h.r.setChanged(null);
    assert.equal(h.r.badgeBuildCount(), before + 2);
  } finally { h.done(); }
});
