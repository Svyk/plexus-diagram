// R8 LA-f2: a library drag over a packed board ran the full landing search on every pointer move. The search now drops
// spots beyond reach and repeats before sorting, tests spots against the nearest obstacles and confirms the winner
// against all of them; the drag reuses the last answer while the land rect is unchanged and searches at most once a
// frame. Made-up boards only.
import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { GRID_PITCH } from "../src/model/geometry.js";
import { clearLanding, landingStats, LAND_GAP } from "../src/model/library-drop.js";
import { mountBoardView } from "../src/view/board-view.js";
import { CARD_MIME } from "../src/view/panel.js";
import { beginPanelDrag, endPanelDrag } from "../src/view/panel-drag.js";
import { stopwatch } from "./fixtures/cpu-clock.js";
import { createDomStub } from "./fixtures/dom-stub.js";

// The search as 3.57.0 + LA-d shipped it, kept here as the reference answer.
function fullSearch(box, obstacles, { gap = LAND_GAP, snap = false, pitch = GRID_PITCH } = {}) {
  const overlaps = (x, y, w, h, o, g) => x < o.x + o.w + g && x + w + g > o.x && y < o.y + o.h + g && y + h + g > o.y;
  const b = { x: Number(box?.x), y: Number(box?.y), w: Number(box?.w), h: Number(box?.h) };
  const list = obstacles.filter((o) => o && o.w > 0 && o.h > 0);
  if (!list.some((o) => overlaps(b.x, b.y, b.w, b.h, o, 0))) return { ...b, moved: false };
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const away = (o) => Math.max(0, Math.abs(o.x + o.w / 2 - cx) - (o.w + b.w) / 2) + Math.max(0, Math.abs(o.y + o.h / 2 - cy) - (o.h + b.h) / 2);
  const reach = 3 * (b.w + b.h);
  const local = list.filter((o) => away(o) <= reach + 2 * gap);
  const near = local.length > 40 ? [...local].sort((p, q) => away(p) - away(q)).slice(0, 40) : local;
  const xs = new Set([b.x]);
  const ys = new Set([b.y]);
  for (const o of near) { xs.add(o.x - b.w - gap); xs.add(o.x + o.w + gap); ys.add(o.y - b.h - gap); ys.add(o.y + o.h + gap); }
  const snapped = (v, up) => (up ? Math.ceil(v / pitch) : Math.floor(v / pitch)) * pitch;
  const spots = [];
  for (const x of xs) for (const y of ys) {
    if (!snap) { spots.push([x, y]); continue; }
    for (const sx of [snapped(x, false), snapped(x, true)]) for (const sy of [snapped(y, false), snapped(y, true)]) spots.push([sx, sy]);
  }
  const dist = (s) => (s[0] - b.x) ** 2 + (s[1] - b.y) ** 2;
  spots.sort((p, q) => dist(p) - dist(q));
  let tries = 0;
  for (const [x, y] of spots) {
    if (x === b.x && y === b.y) continue;
    if (Math.abs(x - b.x) + Math.abs(y - b.y) > reach) continue;
    tries += 1;
    if (tries > 2000) break;
    if (!local.some((o) => overlaps(x, y, b.w, b.h, o, gap))) return { x, y, w: b.w, h: b.h, moved: true };
  }
  return { ...b, moved: false };
}

// A packed grid: 1,500 cards, edges jittered so they do not line up, a few holes so some spots are free.
function packed({ holes = [] } = {}) {
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const out = [];
  for (let i = 0; i < 50; i += 1) {
    for (let j = 0; j < 30; j += 1) {
      const o = { x: i * 316 + Math.round(rnd() * 8 - 4), y: j * 136 + Math.round(rnd() * 8 - 4), w: 300, h: 120 };
      if (!holes.some(([hi, hj]) => hi === i && hj === j)) out.push(o);
    }
  }
  return out;
}

const sect = { x: 560, y: -32, w: 700, h: 932 };
const cases = [
  [{ x: 0, y: 0, w: 300, h: 120 }, [{ x: 400, y: 0, w: 200, h: 200 }]],
  [{ x: 400, y: 50, w: 300, h: 120 }, [sect]],
  [{ x: 0, y: 200, w: 300, h: 120 }, [{ x: -400, y: 268, w: 2000, h: 632 }]],
  [{ x: 100, y: 40, w: 500, h: 200 }, [{ x: -1000, y: -32, w: 1000, h: 632 }, { x: 400, y: -32, w: 1000, h: 632 }]],
  [{ x: 408, y: 48, w: 300, h: 120 }, [sect]],
];

test("LA-f2 model: the capped search gives the same spot as the full search on the existing cases", () => {
  for (const snap of [false, true]) {
    for (const [box, obs] of cases) assert.deepEqual(clearLanding(box, obs, { snap }), fullSearch(box, obs, { snap }), JSON.stringify({ box, snap }));
  }
});

test("LA-f2 model: on a packed 1,500-card board, with and without holes, the same spot as the full search", () => {
  const boards = [packed(), packed({ holes: [[16, 11], [17, 11], [20, 14]] }), packed({ holes: [[10, 5], [30, 20]] })];
  const boxes = [{ w: 300, h: 120 }, { w: 1580, h: 520 }];
  for (const obs of boards) {
    for (const size of boxes) {
      for (const [x, y] of [[5000, 1500], [5210, 1477], [3300, 700], [9400, 2600]]) {
        for (const snap of [false, true]) {
          const box = { x, y, ...size };
          assert.deepEqual(clearLanding(box, obs, { snap }), fullSearch(box, obs, { snap }), JSON.stringify({ box, snap }));
        }
      }
    }
  }
});

test("LA-f2 model: the packed-board search stays inside a frame's share", () => {
  const obs = packed();
  clearLanding({ x: 4990, y: 1490, w: 1580, h: 520 }, obs, { snap: true });
  const spent = stopwatch();
  for (let k = 0; k < 10; k += 1) clearLanding({ x: 5000 + k * 3, y: 1500 + k, w: 1580, h: 520 }, obs, { snap: true });
  const ms = spent() / 10;
  assert.ok(ms < 4, `a 20-card stack with snap on took ${ms.toFixed(2)} ms a call`);
});

function mount({ children = [], snap = false } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  stub.localStorage.setItem("plexus-diagram:vp:Svy:boardLAf02", JSON.stringify({ x: 0, y: 0, zoom: 0.5 }));
  const board = buildBoard({
    ":block/uid": "boardLAf02",
    ":block/string": "{{[[diagram]]:Test}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": children,
  });
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), busy: false, mutations: [],
    on: () => () => {}, release() {}, setLinkMode() {},
    addRefCards(list) { return Promise.resolve(list.map((_, i) => `n${i}`)); },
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
  const settings = { get: (k) => (k === "snap-grid" ? snap : undefined) };
  const view = mountBoardView({ host, session, mountEl, settings, version: "1.1.0" });
  stub.flushFrames();
  return { stub, restore, view };
}
const cardBlock = (uid, x, y, order) => ({
  ":block/uid": uid,
  ":block/string": `[[Other ${uid}]]`,
  ":block/order": order,
  ":block/props": { ":plexus": { ":type": "card", ":x": x, ":y": y, ":w": 300, ":h": 120 } },
  ":block/children": [],
});
const dt = (data) => ({ getData: (t) => data[t] ?? "", types: Object.keys(data), effectAllowed: "copy", dropEffect: "none" });
const over = (f, cx, cy) => f.stub.dispatch(f.view.root, "dragover", { clientX: cx, clientY: cy, dataTransfer: dt({ [CARD_MIME]: "" }) });
const outlineAt = (f) => f.view.root.querySelector(".pxd-lib-landing")?.style?.transform || "";

test("LA-f2: a drag whose land rect did not change (snap on, a 1 px move) runs no second search", () => {
  const children = [];
  for (let i = 0; i < 6; i += 1) for (let j = 0; j < 6; j += 1) children.push(cardBlock(`cLAf2${i}${j}`, i * 316, j * 136, i * 6 + j));
  const f = mount({ children, snap: true });
  try {
    beginPanelDrag({ string: "[[Drop 0]]", title: "Drop 0", kind: "page", count: 1, strings: ["[[Drop 0]]"], grab: { fx: 0.5, fy: 0.18 } });
    // A point in a gap between cards, not over one, so the land rect overlaps cards and the search runs.
    over(f, 307, 63);
    const first = landingStats.searches;
    assert.ok(first > 0, "the first move searches");
    f.stub.flushFrames();
    over(f, 308, 63);
    assert.equal(landingStats.searches, first, "the same land rect reuses the answer");
    const shown = outlineAt(f);
    assert.ok(shown, "the outline shows");
  } finally {
    endPanelDrag();
    f.view.dispose();
    f.restore();
  }
});

test("LA-f2: two moves inside one frame run one search; the later point paints on the next frame", () => {
  const children = [];
  for (let i = 0; i < 6; i += 1) for (let j = 0; j < 6; j += 1) children.push(cardBlock(`cLAf2${i}${j}`, i * 316, j * 136, i * 6 + j));
  const f = mount({ children, snap: false });
  try {
    beginPanelDrag({ string: "[[Drop 0]]", title: "Drop 0", kind: "page", count: 1, strings: ["[[Drop 0]]"], grab: { fx: 0.5, fy: 0.18 } });
    const before = landingStats.searches;
    over(f, 307, 63);
    over(f, 311, 66);
    over(f, 315, 69);
    assert.equal(landingStats.searches - before, 1, "one search in the frame");
    const mid = outlineAt(f);
    f.stub.flushFrames();
    assert.equal(landingStats.searches - before, 2, "the last point is searched on the next frame");
    assert.notEqual(outlineAt(f), mid, "and painted");
  } finally {
    endPanelDrag();
    f.view.dispose();
    f.restore();
  }
});
