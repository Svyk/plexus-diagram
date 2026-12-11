// R8 LA-d: a library drop on the bare board lands clear of sections and of cards the pointer is not over. The outline
// while dragging shows the same place; a drop with the pointer inside a section still goes into that section.
import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { clearLanding, LAND_GAP } from "../src/model/library-drop.js";
import { mountBoardView } from "../src/view/board-view.js";
import { CARD_MIME } from "../src/view/panel.js";
import { beginPanelDrag, endPanelDrag } from "../src/view/panel-drag.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const dt = (data) => ({ getData: (t) => data[t] ?? "", types: Object.keys(data), effectAllowed: "copy", dropEffect: "none" });
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const hits = (a, b, gap = 0) => a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;

test("LA-d model: a box clear of everything stays put", () => {
  const out = clearLanding({ x: 0, y: 0, w: 300, h: 120 }, [{ x: 400, y: 0, w: 200, h: 200 }]);
  assert.deepEqual(out, { x: 0, y: 0, w: 300, h: 120, moved: false });
});

test("LA-d model: a section to the right pushes the box left, the shortest way", () => {
  const sect = { x: 560, y: -32, w: 700, h: 932 };
  const out = clearLanding({ x: 400, y: 50, w: 300, h: 120 }, [sect]);
  assert.equal(out.moved, true);
  assert.deepEqual([out.x, out.y], [560 - 300 - LAND_GAP, 50]);
  assert.ok(!hits(out, sect, LAND_GAP));
});

test("LA-d model: a section below pushes the box up", () => {
  const sect = { x: -400, y: 268, w: 2000, h: 632 };
  const out = clearLanding({ x: 0, y: 200, w: 300, h: 120 }, [sect]);
  assert.deepEqual([out.x, out.y], [0, 268 - 120 - LAND_GAP]);
});

test("LA-d model: sections on both sides with too little room between: the box goes above or below, nearest first", () => {
  const left = { x: -1000, y: -32, w: 1000, h: 632 };
  const right = { x: 400, y: -32, w: 1000, h: 632 };
  const out = clearLanding({ x: 100, y: 40, w: 500, h: 200 }, [left, right]);
  assert.equal(out.moved, true);
  assert.ok(!hits(out, left, LAND_GAP) && !hits(out, right, LAND_GAP));
  assert.deepEqual([out.x, out.y], [100, -32 - 200 - LAND_GAP], "up is shorter than down");
});

test("LA-d model: with snap on, the free spot is on the grid", () => {
  const sect = { x: 560, y: -32, w: 700, h: 932 };
  const out = clearLanding({ x: 408, y: 48, w: 300, h: 120 }, [sect], { snap: true, pitch: 24 });
  assert.equal(out.x % 24, 0);
  assert.equal(out.y % 24, 0);
  assert.ok(!hits(out, sect, LAND_GAP));
});

function mount({ children = [], zoom = 0.5 } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  stub.localStorage.setItem("plexus-diagram:vp:Svy:boardLAd01", JSON.stringify({ x: 0, y: 0, zoom }));
  const board = buildBoard({
    ":block/uid": "boardLAd01",
    ":block/string": "{{[[diagram]]:Test}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": children,
  });
  const mutations = [];
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), busy: false, mutations,
    on: () => () => {},
    release() {},
    setLinkMode() {},
    addRefCards(list) { mutations.push(["addRefCards", list]); return Promise.resolve(list.map((_, i) => `n${i}`)); },
  };
  const host = {
    graph: "Svy",
    renderString() {}, renderBlock() {}, renderPage() {}, unmount() {},
    pagePreview: () => null, pullTree: () => [], blockString: () => null, pageUid: () => null,
    openBlock() {}, openInSidebar() {}, searchPages: () => [], searchBlocks: () => [], related: () => [],
    cardStringForUid: (u) => `((${u}))`,
  };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "1.1.0" });
  stub.flushFrames();
  return { stub, restore, view, mutations, zoom };
}

const sect = (uid, x, y, w, h, order = 0) => ({
  ":block/uid": uid,
  ":block/string": `Area ${uid.slice(-1)}`,
  ":block/order": order,
  ":block/props": { ":plexus": { ":type": "section", ":x": x, ":y": y, ":w": w, ":h": h } },
  ":block/children": [],
});
const card = (uid, x, y, order) => ({
  ":block/uid": uid,
  ":block/string": `[[Other ${uid}]]`,
  ":block/order": order,
  ":block/props": { ":plexus": { ":type": "card", ":x": x, ":y": y, ":w": 300, ":h": 120 } },
  ":block/children": [],
});
// A section's frame plus its title band above, the room a landing keeps clear of.
const frame = (s) => {
  const p = s[":block/props"][":plexus"];
  return { x: p[":x"], y: p[":y"] - 32, w: p[":w"], h: p[":h"] + 32 };
};

// Drags `count` rows over client point (cx, cy), reads the landing outline, drops, and returns the cards written and
// the outline in world units.
function dragAndDrop(f, { count, cx, cy }) {
  const list = Array.from({ length: count }, (_, i) => ({ string: `[[Drop ${i}]]` }));
  beginPanelDrag({ string: list[0].string, title: "Drop 0", kind: "page", count, strings: list.map((e) => e.string), grab: { fx: 0.5, fy: 0.18 } });
  f.stub.dispatch(f.view.root, "dragover", { clientX: cx, clientY: cy, dataTransfer: dt({ [CARD_MIME]: "" }) });
  const outline = f.view.root.querySelector(".pxd-lib-landing");
  const m = /translate3d\(([-\d.]+)px, ([-\d.]+)px/.exec(outline?.style?.transform || "");
  const box = m ? {
    x: Number(m[1]) / f.zoom, y: Number(m[2]) / f.zoom,
    w: parseFloat(outline.style.width) / f.zoom, h: parseFloat(outline.style.height) / f.zoom,
  } : null;
  const label = f.view.root.querySelector(".pxd-lib-outcome")?.textContent || "";
  f.stub.dispatch(f.view.root, "drop", { clientX: cx, clientY: cy, dataTransfer: dt({ [CARD_MIME]: JSON.stringify({ list }) }) });
  const row = f.mutations.find((r) => r[0] === "addRefCards");
  return { cards: row ? row[1] : [], box, label };
}

const near = (a, b) => Math.abs(a - b) < 0.2;
const boundsOf = (cards) => {
  const x = Math.min(...cards.map((c) => c.x));
  const y = Math.min(...cards.map((c) => c.y));
  return { x, y, w: Math.max(...cards.map((c) => c.x + c.w)) - x, h: Math.max(...cards.map((c) => c.y + c.h)) - y };
};

async function stackCase(children, cx, cy, sections) {
  const f = mount({ children });
  try {
    const { cards, box, label } = dragAndDrop(f, { count: 9, cx, cy });
    assert.equal(label, "9 new cards", "the bare board is the target");
    assert.equal(cards.length, 9);
    assert.deepEqual([...new Set(cards.map((c) => c.into))], ["boardLAd01"]);
    for (const s of sections) {
      for (const c of cards) assert.ok(!hits(c, frame(s)), `card at ${c.x},${c.y} lies on section ${s[":block/uid"]}`);
    }
    const b = boundsOf(cards);
    assert.ok(box, "an outline was drawn");
    assert.ok(near(box.x, b.x) && near(box.y, b.y), `outline at ${box.x},${box.y}, cards at ${b.x},${b.y}`);
    await tick(0);
    return cards;
  } finally {
    endPanelDrag();
    f.view.dispose();
    f.restore();
  }
}

test("LA-d: a stack dropped just left of a section lands clear of it, where the outline showed", async () => {
  const right = sect("sectLAdR1", 560, 0, 700, 900);
  const cards = await stackCase([right], 60, 40, [right]);
  assert.ok(Math.max(...cards.map((c) => c.x + c.w)) <= 560, "moved left of the section");
});

test("LA-d: a stack dropped just above a section lands clear of it", async () => {
  const below = sect("sectLAdB1", -400, 1200, 2400, 600);
  const cards = await stackCase([below], 60, 40, [below]);
  assert.ok(Math.max(...cards.map((c) => c.y + c.h)) <= 1200 - 32, `moved up, above the section's title: ${JSON.stringify(boundsOf(cards))}`);
});

test("LA-d: a stack dropped between two sections with too little room lands clear of both", async () => {
  const left = sect("sectLAdL1", -1200, 0, 1100, 600, 0);
  const right = sect("sectLAdR2", 500, 0, 1100, 600, 1);
  await stackCase([left, right], 100, 40, [left, right]);
});

test("LA-d: one card follows the same rule, outline and drop", async () => {
  const right = sect("sectLAdR3", 560, 0, 700, 900);
  const f = mount({ children: [right] });
  try {
    const { cards, box, label } = dragAndDrop(f, { count: 1, cx: 250, cy: 40 });
    assert.match(label, /New card$/);
    assert.equal(cards.length, 1);
    assert.ok(!hits(cards[0], frame(right)), `card at ${cards[0].x},${cards[0].y}`);
    assert.ok(box && near(box.x, cards[0].x) && near(box.y, cards[0].y), `outline ${box?.x},${box?.y} vs card ${cards[0].x},${cards[0].y}`);
    await tick(0);
  } finally {
    endPanelDrag();
    f.view.dispose();
    f.restore();
  }
});

test("LA-d: a card under the pointer does not push the drop; a card beside it does", async () => {
  const under = card("cardLAd01", 0, 0, 0);
  const beside = card("cardLAd02", 360, 0, 1);
  const f = mount({ children: [under, beside] });
  try {
    const { cards } = dragAndDrop(f, { count: 1, cx: 150, cy: 20 });
    const c = cards[0];
    const besideRect = { x: 360, y: 0, w: 300, h: 120 };
    assert.ok(!hits(c, besideRect), `card at ${c.x},${c.y} lies on the card beside`);
    await tick(0);
  } finally {
    endPanelDrag();
    f.view.dispose();
    f.restore();
  }
});

test("LA-d: with the pointer inside a section the stack still goes into that section, unshifted", async () => {
  const s = sect("sectLAdI1", 0, 0, 700, 900);
  const f = mount({ children: [s] });
  try {
    const { cards, label } = dragAndDrop(f, { count: 4, cx: 60, cy: 40 });
    assert.equal(label, "4 new cards into Area 1");
    assert.deepEqual([...new Set(cards.map((c) => c.into))], ["sectLAdI1"]);
    await tick(0);
  } finally {
    endPanelDrag();
    f.view.dispose();
    f.restore();
  }
});

test("LA-d model: a crowded far corner of a big board does not change the answer", () => {
  const far = [];
  for (let i = 0; i < 70; i += 1) for (let j = 0; j < 70; j += 1) far.push({ x: 20000 + i * 340, y: 20000 + j * 160, w: 300, h: 120 });
  const sect = { x: 560, y: -32, w: 700, h: 932 };
  const out = clearLanding({ x: 400, y: 50, w: 300, h: 120 }, [...far, sect]);
  assert.deepEqual([out.x, out.y, out.moved], [244, 50, true]);
});
