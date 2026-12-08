// Round 5 Lane N, Unit N1: boards inside boards read clearly in both the Atlas and on-board cards.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createDomStub } from "./fixtures/dom-stub.js";
import {
  NEST_CHIPS_MAX, NEST_MAX_DEPTH_CUE, NEST_W_COMPACT, NEST_W_WIDE, TILE_W,
  displayName, hitTest, layoutAtlas, levelOfDiagram,
} from "../src/model/atlas-layout.js";
import { COLOR_FALLBACK, drawAtlas } from "../src/view/atlas-draw.js";
import { createAtlasView } from "../src/view/atlas-view.js";
import { boardNestSummary, buildBoard, worldRects } from "../src/model/board.js";
import { createItemRenderer } from "../src/view/cards.js";

const MINI = {
  count: 4, aspect: 5 / 3, empty: false, bounds: { x: 0, y: 0, w: 120, h: 72 },
  rects: [
    { x: 0.05, y: 0.05, w: 0.45, h: 0.55, type: "section", kind: "section", color: null, title: "Part" },
    { x: 0.1, y: 0.2, w: 0.2, h: 0.2, type: "card", kind: "block", color: "blue", title: "Card A" },
    { x: 0.6, y: 0.5, w: 0.3, h: 0.3, type: "card", kind: "block", color: null, title: "Card B" },
  ],
  edges: [],
};

const board = (uid, extra = {}) => ({
  uid, title: `Board ${uid}`, kind: "plexus", pageUid: "pg", pageTitle: "Page",
  orderPath: [0], mini: MINI, miniState: "full", cards: 3, boards: 0, parent: null, ...extra,
});

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("N1 layout: a board with child boards becomes a nested card with chips instead of recursive frames; leaf boards keep the old tile path", () => {
  const list = [
    board("leaf", { orderPath: [0] }),
    board("root", { orderPath: [1], cards: 10, boards: 2 }),
    board("kidA", { parent: "root", orderPath: [1, 0], cards: 5, boards: 0 }),
    board("kidB", { parent: "root", orderPath: [1, 1], cards: 4, boards: 2 }),
    board("grand1", { parent: "kidB", orderPath: [1, 1, 0], cards: 2, boards: 0 }),
    board("grand2", { parent: "kidB", orderPath: [1, 1, 1], cards: 1, boards: 1 }),
    board("great1", { parent: "grand2", orderPath: [1, 1, 1, 0], cards: 1, boards: 0 }),
  ];
  const layout = layoutAtlas(list, { level: "Page" });
  // No recursive board containers anywhere.
  assert.equal(layout.nodes.some((n) => n.type === "container" && n.role === "board"), false, "no nested board containers");

  // Leaf board keeps the exact old tile shape.
  const leaf = layout.byId.get("tile:leaf");
  assert.equal(leaf.type, "tile");
  assert.equal(leaf.nested, undefined);
  assert.equal(leaf.rect.w, TILE_W);

  // Root board becomes a nested board card with direct child chips and grandchild counts.
  const root = layout.byId.get("tile:root");
  assert.ok(root, "root is a tile node");
  assert.equal(root.nested, true);
  assert.equal(root.subBoardCount, 2);
  assert.equal(root.totalSubBoards, 5);
  assert.equal(root.depthCue, NEST_MAX_DEPTH_CUE, "grandchildren+ cap depthCue at 2");
  assert.equal(root.hiddenLevels, 2, "2 hidden levels beneath direct children");
  assert.equal(root.rect.w, NEST_W_COMPACT, "1-3 child boards use compact tile width");
  assert.deepEqual(root.chips.map((c) => [c.uid, c.subCount]), [["kidA", 0], ["kidB", 2]]);
  assert.equal(layout.byId.get("tile:kidA"), undefined, "direct children live as chips, not separate tiles");
  assert.equal(layout.byId.get("tile:grand1"), undefined, "grandchildren are counted on chip, not separate tiles");
  assert.equal(layout.chipOf.get("kidB")?.node.id, "tile:root");
  assert.equal(layout.nestOf.get("great1")?.id, "tile:root");
  assert.equal(levelOfDiagram(list, "grand1"), "Page", "levelOfDiagram still resolves for nested boards");
});

test("N1 layout: depthCue is 1 for direct children only, 2 for grandchildren+; 4+ children widen to 2 columns and cap chips with + N more", () => {
  const shallow = layoutAtlas([
    board("p", { orderPath: [0] }),
    board("c1", { parent: "p", orderPath: [0, 0] }),
    board("c2", { parent: "p", orderPath: [0, 1] }),
  ]);
  const pNode = shallow.byId.get("tile:p");
  assert.equal(pNode.depthCue, 1, "direct children only -> depthCue 1");
  assert.equal(pNode.hiddenLevels, 0);

  const many = [board("big", { orderPath: [0] })];
  for (let i = 0; i < 10; i += 1) many.push(board(`sub${i}`, { parent: "big", orderPath: [0, i] }));
  const wideLayout = layoutAtlas(many, { level: "Page" });
  const big = wideLayout.byId.get("tile:big");
  assert.equal(big.rect.w, NEST_W_WIDE, "4+ children use 2-column width");
  assert.equal(big.subBoardCount, 10);
  assert.equal(big.chips.length, NEST_CHIPS_MAX, "capped at NEST_CHIPS_MAX slots including overflow");
  const last = big.chips[big.chips.length - 1];
  assert.equal(last.more, true);
  assert.equal(last.moreCount, 10 - (NEST_CHIPS_MAX - 1));
});

test("N1 layout hitTest: identifies chip hits inside a nested board card and card header/body outside chips", () => {
  const list = [
    board("r", { orderPath: [0] }),
    board("k1", { parent: "r", orderPath: [0, 0] }),
    board("k2", { parent: "r", orderPath: [0, 1] }),
  ];
  const layout = layoutAtlas(list, { level: "Page" });
  const card = layout.byId.get("tile:r");
  const chip = card.chips[0];
  const hitChip = hitTest(layout, chip.rect.x + 5, chip.rect.y + 5);
  assert.equal(hitChip.node.id, "tile:r");
  assert.equal(hitChip.part, "chip");
  assert.equal(hitChip.chip.uid, "k1");

  const hitHead = hitTest(layout, card.rect.x + 10, card.rect.y + 10);
  assert.equal(hitHead.node.id, "tile:r");
  assert.equal(hitHead.part, "header");
  assert.equal(hitHead.chip, undefined);
});

test("N1 Atlas view: clicking a chip opens the child board; hovering highlights drawn card on map or shows peek with zero Roam reads", () => {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  try {
    const doc = stub.document;
    const win = stub.window;
    const mount = doc.createElement("div");
    doc.body.append(mount);
    const list = [
      board("root", { title: "Main Hub", cards: 8, boards: 2 }),
      board("kidA", { title: "Sub Alpha", parent: "root", orderPath: [0, 0], cards: 4, boards: 1 }),
      board("kidB", { title: "Sub Beta", parent: "root", orderPath: [0, 1], cards: 2, boards: 0 }),
      board("grand", { title: "Deep Note", parent: "kidA", orderPath: [0, 0, 0], cards: 1, boards: 0 }),
    ];
    let ensureCalls = 0;
    const opened = [];
    const index = {
      entries: () => list,
      get: (uid) => list.find((e) => e.uid === uid) || null,
      version: () => 1,
      subscribe: () => () => {},
      refresh: () => Promise.resolve(),
      ensureMinis: () => { ensureCalls += 1; },
    };
    // kidB is also in Recent (so its tile IS drawn on the map); kidA is NOT in Recent (so hovering kidA shows a peek).
    const view = createAtlasView({
      doc, win, mount,
      insets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
      index,
      getRecent: () => ["kidB"],
      flags: { atlasMotion: false },
      onOpen: (uid) => opened.push(uid),
    });
    view.show({});
    const canvas = mount.querySelector(".pxd-atlas__canvas");
    // Zoom to 1 so chips are clearly clickable.
    stub.dispatch(canvas, "wheel", { ctrlKey: true, deltaY: -100 * Math.log(1 / view.stats().camera.zoom), clientX: 600, clientY: 400 });
    stub.flushFrames();

    const chipA = view.tileScreenRect("kidA");
    assert.ok(chipA, "chip screen rect resolves for direct child");

    // Hover kidA (not drawn separately on map) -> shows peek, 0 new index reads since mini is warm.
    ensureCalls = 0;
    stub.dispatch(canvas, "pointermove", { clientX: chipA.x + chipA.w / 2, clientY: chipA.y + chipA.h / 2 });
    stub.flushTimers();
    stub.flushFrames();
    const peek = mount.querySelector(".pxd-atlas__peek");
    assert.ok(peek && peek.style.display !== "none", "peek popover opens for chip not drawn on map");
    assert.ok(peek.textContent.includes("Sub Alpha"), "peek shows child board title");
    assert.ok(peek.textContent.includes("Deep Note"), "peek lists grandchild context");
    assert.equal(ensureCalls, 0, "warm index needs zero extra reads on hover");

    // Hover kidB (drawn in Recent) -> hides peek and highlights recent:kidB on the map!
    const chipB = view.tileScreenRect("kidB");
    stub.dispatch(canvas, "pointermove", { clientX: chipB.x + chipB.w / 2, clientY: chipB.y + chipB.h / 2 });
    stub.flushTimers();
    stub.flushFrames();
    assert.equal(view.stats().highlightUid, "kidB", "highlights child card drawn on map");

    // Click kidA chip -> opens kidA.
    stub.dispatch(canvas, "pointerdown", { button: 0, clientX: chipA.x + chipA.w / 2, clientY: chipA.y + chipA.h / 2 });
    stub.dispatch(canvas, "pointerup", { button: 0, clientX: chipA.x + chipA.w / 2, clientY: chipA.y + chipA.h / 2 });
    assert.deepEqual(opened, ["kidA"]);

    // Hide cleans up peek and timers.
    view.hide({});
    assert.equal(mount.querySelector(".pxd-atlas__peek"), null, "peek removed on hide");
    assert.equal(stub.timers.size, 0);
    view.destroy();
  } finally { restore(); }
});

test("N1 boardNestSummary & on-board card: sub-board cards with child boards render chips, grandchild count, depth cue, and click opens child in both themes", () => {
  const nestedItem = {
    ":block/uid": "parentB1",
    ":block/string": "{{[[diagram]]:Operations}}",
    ":block/order": 0,
    ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 320, ":h": 220, ":v": 2 } },
    ":block/children": [
      {
        ":block/uid": "noteCard1",
        ":block/string": "Regular note",
        ":block/order": 0,
        ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 200, ":h": 100 } },
        ":block/children": [],
      },
      {
        ":block/uid": "subB1",
        ":block/string": "{{[[diagram]]:IEH Samples}}",
        ":block/order": 1,
        ":block/props": { ":plexus": { ":x": 240, ":y": 0, ":w": 240, ":h": 160, ":v": 2 } },
        ":block/children": [
          { ":block/uid": "grandB1", ":block/string": "{{[[diagram]]:July 2025}}", ":block/order": 0, ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [] },
          { ":block/uid": "grandB2", ":block/string": "{{[[diagram]]:Aug 2025}}", ":block/order": 1, ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [] },
        ],
      },
      {
        ":block/uid": "subB2",
        ":block/string": "{{[[diagram]]:CAPAs}}",
        ":block/order": 2,
        ":block/props": { ":plexus": { ":x": 0, ":y": 200, ":w": 240, ":h": 160, ":v": 2 } },
        ":block/children": [],
      },
    ],
  };

  const summary = boardNestSummary({ uid: "parentB1", content: nestedItem[":block/children"] });
  assert.equal(summary.subBoards.length, 2);
  assert.equal(summary.depthCue, 2);
  assert.equal(summary.cardCount, 1);
  assert.deepEqual(summary.subBoards.map((s) => [s.uid, s.title, s.subCount]), [["subB1", "IEH Samples", 2], ["subB2", "CAPAs", 0]]);

  for (const dark of [false, true]) {
    const stub = createDomStub();
    const restore = stub.install();
    try {
      const doc = stub.document;
      if (dark) doc.body.classList.add("bp3-dark");
      const root = doc.createElement("div");
      root.className = "pxd-root";
      const itemsLayer = doc.createElement("div");
      const sectionsLayer = doc.createElement("div");
      root.append(sectionsLayer, itemsLayer);
      doc.body.append(root);
      const opened = [];
      const idleQ = [];
      const r = createItemRenderer({
        doc,
        host: { renderString(node, string) { node.textContent = string; }, renderBlock() {}, unmount() {}, blockString: () => "" },
        session: {},
        itemsLayer,
        sectionsLayer,
        timers: { idle: (fn) => { idleQ.push(fn); return () => {}; }, later: () => () => {} },
        onOpenBoard: (uid) => opened.push(uid),
      });
      const b = buildBoard({
        ":block/uid": "topBoard1",
        ":block/string": "{{[[diagram]]:Top}}",
        ":block/props": { ":plexus": { ":v": 2 } },
        ":block/children": [nestedItem],
      });
      r.sync({ board: b, rects: worldRects(b), structural: true });
      r.setLod("detail", 1);
      r.scheduleContent({ visibleRect: { x: -100, y: -100, w: 1200, h: 900 }, zoom: 1, tier: "detail" });
      while (idleQ.length) idleQ.shift()({ timeRemaining: () => 20, didTimeout: false });
      const card = itemsLayer.querySelector("[data-uid=parentB1]");
      assert.ok(card.classList.contains("pxd-item--board-nested"), `dark=${dark}: nested class set`);
      assert.equal(card.getAttribute("data-depth-cue"), "2", `dark=${dark}: depth cue attribute`);
      const chips = card.querySelectorAll(".pxd-board-nest__chip");
      assert.equal(chips.length, 2);
      assert.ok(chips[0].textContent.includes("IEH Samples"));
      assert.ok(chips[0].querySelector(".pxd-board-nest__sub").textContent.includes("2"));
      assert.equal(chips[1].querySelector(".pxd-board-nest__sub"), null);
      stub.dispatch(chips[0], "click", { button: 0 });
      assert.deepEqual(opened, ["subB1"], "clicking chip opens that child board");
      r.dispose();
    } finally { restore(); }
  }
});

test("N1 styles: uses theme tokens only, covers dark mode via bp3-dark/tokens, and respects prefers-reduced-motion", () => {
  const extCss = read("../src/extension.css");
  const atlasCss = read("../src/css/atlas.css");
  assert.match(extCss, /\.pxd-item--board-nested/);
  assert.match(extCss, /\[data-depth-cue="1"\]/);
  assert.match(extCss, /\[data-depth-cue="2"\]/);
  assert.match(extCss, /\.pxd-board-nest__chip/);
  assert.match(atlasCss, /\.pxd-atlas__peek/);
  const nestBlock = extCss.slice(extCss.indexOf("pxd-item--board-nested"));
  assert.equal(/#[0-9a-f]{3,6}\b/i.test(nestBlock.slice(0, 2600)), false, "board-nest rules use token colours only");
  assert.match(atlasCss, /prefers-reduced-motion: reduce/);
});

test("N1 Atlas draw: nested board cards paint nothing outside their rect at every zoom, and both themes toggle cleanly", () => {
  const list = [
    board("r", { title: "Hub", cards: 12, boards: 2 }),
    board("k1", { title: "Child One", parent: "r", orderPath: [0, 0], cards: 4, boards: 2 }),
    board("k2", { title: "Child Two", parent: "r", orderPath: [0, 1], cards: 2, boards: 0 }),
    board("g1", { title: "Grand One", parent: "k1", orderPath: [0, 0, 0] }),
    board("g2", { title: "Grand Two", parent: "k1", orderPath: [0, 0, 1] }),
  ];
  const layout = layoutAtlas(list);
  const node = layout.byId.get("tile:r");
  const byUid = new Map(list.map((e) => [e.uid, e]));
  const size = { w: 4000, h: 3000 };
  const eps = 1e-6;
  for (const zoom of [0.1, 0.25, 0.4, 0.7, 1, 1.5, 2.5]) {
    const marks = [];
    const ctx = {
      font: "10px sans-serif", fillStyle: "", strokeStyle: "", lineWidth: 1, globalAlpha: 1, textBaseline: "alphabetic",
      save() {}, restore() {}, setTransform() {}, clearRect() { marks.length = 0; }, beginPath() {}, fill() {}, stroke() {}, clip() {}, setLineDash() {},
      fillRect(x, y, w, h) { marks.push({ what: "fillRect", x, y, w, h }); },
      strokeRect(x, y, w, h) { marks.push({ what: "strokeRect", x, y, w, h }); },
      rect(x, y, w, h) { marks.push({ what: "rect", x, y, w, h }); },
      roundRect(x, y, w, h) { marks.push({ what: "roundRect", x, y, w, h }); },
      moveTo(x, y) { marks.push({ what: "moveTo", x, y, w: 0, h: 0 }); },
      lineTo(x, y) { marks.push({ what: "lineTo", x, y, w: 0, h: 0 }); },
      measureText(text) { return { width: String(text).length * (Number(/([\d.]+)px/.exec(ctx.font)?.[1]) || 10) * 0.55 }; },
      fillText(text, x) { marks.push({ what: `text "${text}"`, x, y: null, w: ctx.measureText(text).width, h: 0 }); },
    };
    const cam = { tx: 40 - node.rect.x * zoom, ty: 60 - node.rect.y * zoom, zoom };
    const one = { nodes: [node], byId: new Map([[node.id, node]]), tileOf: new Map([[node.uid, node]]), bounds: node.rect };
    drawAtlas(ctx, {
      size, dpr: 1, cam, layout: one, entryOf: (u) => byUid.get(u) || null, nameOf: (u) => displayName(byUid.get(u) || {}),
      theme: { font: "sans-serif", text: "#111", muted: "#666", card: "#fff", border: "#ccc", surface: "#fff", colors: {} },
      colors: COLOR_FALLBACK, focusId: null, markId: null, hoverId: node.id, hoverPart: "chip", hoverChipUid: "k1", matches: null, now: () => 0,
    });
    const r = { x: 40, y: 60, w: node.rect.w * zoom, h: node.rect.h * zoom };
    const painted = marks.filter((m) => !(m.what === "fillRect" && m.x === 0 && m.y === 0 && m.w === size.w && m.h === size.h));
    assert.ok(painted.length > 0, `zoom ${zoom}: draws card`);
    for (const m of painted) {
      assert.ok(m.x >= r.x - eps && m.x + m.w <= r.x + r.w + eps, `zoom ${zoom}: ${m.what} x out of bounds`);
      if (m.y != null) assert.ok(m.y >= r.y - eps && m.y + m.h <= r.y + r.h + eps, `zoom ${zoom}: ${m.what} y out of bounds`);
    }
  }

  for (const dark of [false, true]) {
    const stub = createDomStub({ width: 1200, height: 800 });
    const restore = stub.install();
    try {
      if (dark) stub.document.body.classList.add("bp3-dark");
      const mount = stub.document.createElement("div");
      stub.document.body.append(mount);
      const view = createAtlasView({
        doc: stub.document, win: stub.window, mount,
        insets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
        index: { entries: () => list, get: (u) => byUid.get(u) || null, version: () => 1, subscribe: () => () => {} },
        flags: { atlasMotion: false },
      });
      view.show({});
      const atlasRoot = mount.querySelector(".pxd-atlas");
      assert.equal(atlasRoot.classList.contains("pxd-tokens--dark"), dark, `dark=${dark}`);
      view.destroy();
    } finally { restore(); }
  }
});

test("N-fix 2: nested Atlas cards never draw header divider over first chip row across zoom 0.25-0.40", () => {
  const cases = [
    {
      label: "compact",
      list: [
        board("rc", { title: "Compact Hub", cards: 4, boards: 2 }),
        board("kc1", { title: "One", parent: "rc", orderPath: [0, 0] }),
        board("kc2", { title: "Two", parent: "rc", orderPath: [0, 1] }),
      ],
      uid: "rc",
    },
    {
      label: "wide",
      list: [
        board("rw", { title: "Wide Hub", cards: 8, boards: 5 }),
        board("kw1", { title: "One", parent: "rw", orderPath: [0, 0] }),
        board("kw2", { title: "Two", parent: "rw", orderPath: [0, 1] }),
        board("kw3", { title: "Three", parent: "rw", orderPath: [0, 2] }),
        board("kw4", { title: "Four", parent: "rw", orderPath: [0, 3] }),
        board("kw5", { title: "Five", parent: "rw", orderPath: [0, 4] }),
      ],
      uid: "rw",
    },
  ];
  const size = { w: 2000, h: 1500 };
  for (const tc of cases) {
    const layout = layoutAtlas(tc.list);
    const node = layout.byId.get(`tile:${tc.uid}`);
    const byUid = new Map(tc.list.map((e) => [e.uid, e]));
    const one = { nodes: [node], byId: new Map([[node.id, node]]), tileOf: new Map([[node.uid, node]]), bounds: node.rect };
    for (const zoom of [0.25, 0.30, 0.35, 0.40]) {
      const dividers = [];
      const rects = [];
      let lastMove = null;
      const ctx = {
        font: "10px sans-serif", fillStyle: "", strokeStyle: "", lineWidth: 1, globalAlpha: 1, textBaseline: "alphabetic",
        save() {}, restore() {}, setTransform() {}, clearRect() {}, beginPath() { lastMove = null; }, fill() {}, stroke() {}, clip() {}, setLineDash() {},
        fillRect(x, y, w, h) { rects.push({ what: "fillRect", x, y, w, h, fill: ctx.fillStyle }); },
        strokeRect(x, y, w, h) { rects.push({ what: "strokeRect", x, y, w, h }); },
        rect(x, y, w, h) { rects.push({ what: "rect", x, y, w, h }); },
        roundRect(x, y, w, h) { rects.push({ what: "roundRect", x, y, w, h }); },
        moveTo(x, y) { lastMove = { x, y }; },
        lineTo(x, y) {
          if (lastMove && Math.abs(lastMove.y - y) < 0.01 && Math.abs(x - lastMove.x) > 10) {
            dividers.push({ y, x1: lastMove.x, x2: x });
          }
          lastMove = { x, y };
        },
        measureText(text) { return { width: String(text).length * (Number(/([\d.]+)px/.exec(ctx.font)?.[1]) || 10) * 0.55 }; },
        fillText() {},
      };
      const cam = { tx: 40 - node.rect.x * zoom, ty: 60 - node.rect.y * zoom, zoom };
      drawAtlas(ctx, {
        size, dpr: 1, cam, layout: one, entryOf: (u) => byUid.get(u) || null, nameOf: (u) => displayName(byUid.get(u) || {}),
        theme: { font: "sans-serif", text: "#111", muted: "#666", card: "#fff", border: "#ccc", surface: "#fff", colors: {} },
        colors: COLOR_FALLBACK, focusId: null, markId: null, hoverId: null, hoverPart: null, matches: null, now: () => 0,
      });
      const firstChipWorld = node.chips[0].rect;
      const firstChipY = 60 + (firstChipWorld.y - node.rect.y) * zoom;
      if (dividers.length > 0) {
        const divY = dividers[0].y;
        assert.ok(firstChipY > divY + 0.5, `${tc.label} zoom ${zoom}: first chip y (${firstChipY.toFixed(2)}) must be below divider (${divY.toFixed(2)})`);
      } else {
        // Silhouette LOD: title bar and chip bars must not overlap.
        const bars = rects.filter((m) => m.what === "fillRect" && m.x > 40 && m.y > 60 && m.h <= 6);
        assert.ok(bars.length >= 2, `${tc.label} zoom ${zoom}: silhouette draws title + chip bars`);
        assert.ok(bars[1].y >= bars[0].y + bars[0].h, `${tc.label} zoom ${zoom}: first chip bar (${bars[1].y}) below title bar bottom (${bars[0].y + bars[0].h})`);
      }
      if (zoom === 0.40) {
        assert.equal(dividers.length, 1, `${tc.label} zoom 0.40: full header + divider drawn`);
      }
    }
  }
});

test("N-fix 4: nested card CSS composes selection halo with depth cue, keeps count pill right-aligned on wb shortcuts, and ellipsizes wrapped title in both themes", () => {
  const extCss = read("../src/extension.css");
  // (a) Selection halo composes with depth cue 1 and 2.
  const selCue1 = /\.pxd-item--board-nested\.pxd-item--selected\[data-depth-cue="1"\]\s*\{([^}]+)\}/.exec(extCss);
  const selCue2 = /\.pxd-item--board-nested\.pxd-item--selected\[data-depth-cue="2"\]\s*\{([^}]+)\}/.exec(extCss);
  assert.ok(selCue1, "selected + depth-cue=1 rule exists");
  assert.ok(selCue2, "selected + depth-cue=2 rule exists");
  assert.match(selCue1[1], /0 0 0 2px var\(--pxd-accent-soft\)/, "depth-cue=1 keeps selection halo");
  assert.match(selCue1[1], /4px 4px 0/, "depth-cue=1 keeps stacked sheet shadow");
  assert.match(selCue2[1], /0 0 0 2px var\(--pxd-accent-soft\)/, "depth-cue=2 keeps selection halo");
  assert.match(selCue2[1], /8px 8px 0/, "depth-cue=2 keeps second stacked sheet shadow");

  // (b) Whiteboard shortcut nested header beats .pxd-item--wb display:block with display:flex.
  assert.match(
    extCss,
    /\.pxd-root \.pxd-item\.pxd-item--card\.pxd-item--block\.pxd-item--wb\.pxd-item--board-nested\s*>\s*\.pxd-item__header[^{]*\{[^}]*display:\s*flex/s,
    "wb shortcut nested header overrides display:block with display:flex",
  );

  // (c) Title span owns ellipsis so long titles never push ::after count out of view.
  const titleRule = /\.pxd-item__header-title\s*\{([^}]+)\}/.exec(extCss);
  assert.ok(titleRule, ".pxd-item__header-title rule exists");
  assert.match(titleRule[1], /min-width:\s*0/);
  assert.match(titleRule[1], /text-overflow:\s*ellipsis/);
  assert.match(titleRule[1], /overflow:\s*hidden/);

  // DOM check in both light and dark themes for both direct nested board and whiteboard shortcut.
  const childBoards = [
    { ":block/uid": "subA", ":block/string": "{{[[diagram]]:Child A}}", ":block/order": 0, ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [] },
    { ":block/uid": "subB", ":block/string": "{{[[diagram]]:Child B}}", ":block/order": 1, ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [] },
  ];
  for (const dark of [false, true]) {
    const stub = createDomStub();
    const restore = stub.install();
    try {
      const doc = stub.document;
      if (dark) doc.body.classList.add("bp3-dark");
      const root = doc.createElement("div");
      root.className = "pxd-root";
      const itemsLayer = doc.createElement("div");
      const sectionsLayer = doc.createElement("div");
      root.append(sectionsLayer, itemsLayer);
      doc.body.append(root);
      const idleQ = [];
      const r = createItemRenderer({
        doc,
        host: {
          renderString(node, string) { node.textContent = string; },
          renderBlock() {},
          unmount() {},
          blockString: (id) => (id === "targetBoard" ? "{{[[diagram]]:Very Long Whiteboard Shortcut Title That Should Ellipsize Cleanly}}" : ""),
          pullBoard: (id) => (id === "targetBoard" ? { ":block/uid": "targetBoard", ":block/children": childBoards } : null),
        },
        session: {},
        itemsLayer,
        sectionsLayer,
        timers: { idle: (fn) => { idleQ.push(fn); return () => {}; }, later: () => () => {} },
      });
      const b = buildBoard({
        ":block/uid": "topBoard4",
        ":block/string": "{{[[diagram]]:Top}}",
        ":block/props": { ":plexus": { ":v": 2 } },
        ":block/children": [
          {
            ":block/uid": "directB",
            ":block/string": "{{[[diagram]]:Very Long Direct Nested Board Title That Should Ellipsize}}",
            ":block/order": 0,
            ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 260, ":h": 180, ":v": 2 } },
            ":block/children": childBoards,
          },
          {
            ":block/uid": "shortcutB",
            ":block/string": "((targetBoard))",
            ":block/order": 1,
            ":block/props": { ":plexus": { ":x": 300, ":y": 0, ":w": 260, ":h": 180 } },
            ":block/children": [],
          },
        ],
      });
      r.sync({ board: b, rects: worldRects(b), structural: true });
      r.setLod("detail", 1);
      r.scheduleContent({ visibleRect: { x: -100, y: -100, w: 1200, h: 900 }, zoom: 1, tier: "detail" });
      while (idleQ.length) idleQ.shift()({ timeRemaining: () => 20, didTimeout: false });
      // Re-sync once more to confirm sync() preserves the wrapped title span.
      r.sync({ board: b, rects: worldRects(b), structural: false });

      for (const [uid, expectWb] of [["directB", false], ["shortcutB", true]]) {
        const card = itemsLayer.querySelector(`[data-uid=${uid}]`);
        const header = card.querySelector(".pxd-item__header");
        assert.ok(card.classList.contains("pxd-item--board-nested"), `dark=${dark} ${uid}: board-nested class`);
        assert.equal(card.classList.contains("pxd-item--wb"), expectWb, `dark=${dark} ${uid}: wb class`);
        assert.equal(header.getAttribute("data-board-count"), "2", `dark=${dark} ${uid}: count pill attr`);
        const titleSpan = header.querySelector(".pxd-item__header-title");
        assert.ok(titleSpan, `dark=${dark} ${uid}: header title wrapped in .pxd-item__header-title`);
        assert.ok(titleSpan.textContent.includes("Very Long"), `dark=${dark} ${uid}: title text inside span`);
      }
      r.dispose();
    } finally { restore(); }
  }
});

test("N-fix 5: stale board-nested class, data-depth-cue, and data-board-count clear when a board card stops being a board", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const root = doc.createElement("div");
    root.className = "pxd-root";
    const itemsLayer = doc.createElement("div");
    const sectionsLayer = doc.createElement("div");
    root.append(sectionsLayer, itemsLayer);
    doc.body.append(root);
    const childBoards = [
      { ":block/uid": "sub1", ":block/string": "{{[[diagram]]:Child 1}}", ":block/order": 0, ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [] },
    ];
    let targetIsBoard = true;
    const idleQ = [];
    const flushIdle = () => { while (idleQ.length) idleQ.shift()({ timeRemaining: () => 20, didTimeout: false }); };
    const r = createItemRenderer({
      doc,
      host: {
        renderString(node, string) { node.textContent = string; },
        renderBlock() {},
        unmount() {},
        blockString: (id) => (id === "refTarget" ? (targetIsBoard ? "{{[[diagram]]:Linked Hub}}" : "Plain referenced note") : ""),
        pullBoard: (id) => (id === "refTarget" && targetIsBoard ? { ":block/uid": "refTarget", ":block/children": childBoards } : null),
        pullTree: () => [],
      },
      session: {},
      itemsLayer,
      sectionsLayer,
      timers: { idle: (fn) => { idleQ.push(fn); return () => {}; }, later: () => () => {} },
    });
    const makeBoard = (editedText) => buildBoard({
      ":block/uid": "topBoard5",
      ":block/string": "{{[[diagram]]:Top}}",
      ":block/props": { ":plexus": { ":v": 2 } },
      ":block/children": [
        {
          ":block/uid": "cardEdited",
          ":block/string": editedText,
          ":block/order": 0,
          ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 260, ":h": 180, ":v": 2 } },
          ":block/children": childBoards,
        },
        {
          ":block/uid": "cardRef",
          ":block/string": "((refTarget))",
          ":block/order": 1,
          ":block/props": { ":plexus": { ":x": 300, ":y": 0, ":w": 260, ":h": 180 } },
          ":block/children": [],
        },
      ],
    });
    const vis = { visibleRect: { x: -100, y: -100, w: 1200, h: 900 }, zoom: 1, tier: "detail" };
    const b1 = makeBoard("{{[[diagram]]:Nested Hub}}");
    r.sync({ board: b1, rects: worldRects(b1), structural: true });
    r.setLod("detail", 1);
    r.scheduleContent(vis);
    flushIdle();

    for (const uid of ["cardEdited", "cardRef"]) {
      const card = itemsLayer.querySelector(`[data-uid=${uid}]`);
      assert.ok(card.classList.contains("pxd-item--board-nested"), `${uid} starts nested`);
      assert.equal(card.getAttribute("data-depth-cue"), "1", `${uid} starts with depth cue`);
      assert.equal(card.querySelector(".pxd-item__header").getAttribute("data-board-count"), "1", `${uid} starts with count`);
    }

    // 1) cardEdited changes text to plain note; 2) refTarget stops being a board.
    targetIsBoard = false;
    const b2 = makeBoard("Just a regular note now");
    r.sync({ board: b2, rects: worldRects(b2), structural: true, dirty: new Set(["cardEdited", "cardRef"]) });
    r.refreshCard?.("cardRef");
    r.scheduleContent(vis);
    flushIdle();

    for (const uid of ["cardEdited", "cardRef"]) {
      const card = itemsLayer.querySelector(`[data-uid=${uid}]`);
      const header = card.querySelector(".pxd-item__header");
      assert.equal(card.classList.contains("pxd-item--board-nested"), false, `${uid}: board-nested cleared`);
      assert.equal(card.hasAttribute("data-depth-cue"), false, `${uid}: data-depth-cue cleared`);
      assert.equal(header.hasAttribute("data-board-count"), false, `${uid}: data-board-count cleared`);
    }
    r.dispose();
  } finally { restore(); }
});

test("N-fix 7: opening the Atlas context menu hides any open chip peek popover", () => {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  try {
    const doc = stub.document;
    const win = stub.window;
    const mount = doc.createElement("div");
    doc.body.append(mount);
    const list = [
      board("root", { title: "Main Hub", cards: 8, boards: 1 }),
      board("kidA", { title: "Sub Alpha", parent: "root", orderPath: [0, 0], cards: 4, boards: 0 }),
    ];
    const index = {
      entries: () => list,
      get: (uid) => list.find((e) => e.uid === uid) || null,
      version: () => 1,
      subscribe: () => () => {},
      refresh: () => Promise.resolve(),
      ensureMinis: () => {},
    };
    const view = createAtlasView({
      doc, win, mount,
      insets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
      index,
      getRecent: () => [],
      flags: { atlasMotion: false },
    });
    view.show({});
    const canvas = mount.querySelector(".pxd-atlas__canvas");
    stub.dispatch(canvas, "wheel", { ctrlKey: true, deltaY: -100 * Math.log(1 / view.stats().camera.zoom), clientX: 600, clientY: 400 });
    stub.flushFrames();

    const chipA = view.tileScreenRect("kidA");
    assert.ok(chipA);
    stub.dispatch(canvas, "pointermove", { clientX: chipA.x + chipA.w / 2, clientY: chipA.y + chipA.h / 2 });
    stub.flushTimers();
    stub.flushFrames();
    const peek = mount.querySelector(".pxd-atlas__peek");
    assert.ok(peek && peek.style.display !== "none", "peek opens on chip hover");

    stub.dispatch(canvas, "contextmenu", { clientX: chipA.x + chipA.w / 2, clientY: chipA.y + chipA.h / 2 });
    const menu = mount.querySelector(".pxd-atlas__menu");
    assert.ok(menu, "context menu opens");
    assert.equal(peek.style.display, "none", "peek hides when context menu opens");
    view.destroy();
  } finally { restore(); }
});
