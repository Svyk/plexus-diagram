import assert from "node:assert/strict";
import test from "node:test";
import { boardPictures } from "../src/model/board-pictures.js";
import {
  ATTRIBUTE_TEMPLATE,
  backgroundImage,
  calendarLayout,
  cardTemplatePlan,
  commentCount,
  derivedGraph,
  cardLabel,
  galleryAspect,
  galleryItems,
  galleryLayout,
  graphLayout,
  highlightHits,
  parseCardDate,
  presenterNote,
  printPages,
  routeAround,
  sectionPair,
  thumbnailBudget,
  timelineAxis,
  timerStep,
  versionPeekRequest,
  waypointPath,
  zoomThreshold,
} from "../src/model/section6.js";
import { normalizeEdge, serializeEdge, serializeItemLayout } from "../src/model/schema.js";

const boardOf = (items, extra = {}) => ({
  uid: "board",
  roots: extra.roots || items.map((item) => item.uid),
  items: new Map(items.map((item) => [item.uid, item])),
  edges: new Map((extra.edges || []).map((edge) => [edge.uid, edge])),
});

test("highlight marks, gallery items (block refs + area highlights + boardPictures order), aspect fallback, and masonry layout", () => {
  assert.deepEqual(highlightHits("keep ^^this phrase^^ and ^^second^^"), ["this phrase", "second"]);
  assert.deepEqual(highlightHits("no marks"), []);

  const blocks = new Map([
    ["refImg", "![Linked photo](https://example.com/linked.png)"],
    ["refPlain", "just words"],
  ]);
  const resolve = (uid) => blocks.get(uid) ?? null;
  const board = boardOf([
    { uid: "a", type: "card", kind: "image", title: "Shot", string: "![Shot](https://example.com/a.png)", x: 300, y: 100, w: 300, h: 150 },
    { uid: "b", type: "card", kind: "block", title: "", string: "((refImg))", target: { kind: "block", uid: "refImg" }, x: 20, y: 110, w: 120, h: 240 },
    { uid: "hlArea", type: "card", kind: "highlight", title: "", string: "((hl1))", target: { kind: "block", uid: "hl1" }, highlight: { type: "area", image: true, text: "![](https://example.com/area.png)", page: 3, color: "yellow", footer: "p. 3", note: "" }, x: 50, y: 400, w: 0, h: 0 },
    { uid: "hlText", type: "card", kind: "highlight", title: "", string: "((hl2))", target: { kind: "block", uid: "hl2" }, highlight: { type: "text", image: false, text: "Quoted text", page: 1, color: "yellow", footer: "p. 1", note: "" }, x: 10, y: 10, w: 200, h: 80 },
    { uid: "d", type: "card", kind: "note", title: "Words", string: "plain", x: 0, y: 0, w: 200, h: 80 },
    { uid: "c", type: "section", title: "Lane", string: "", x: 0, y: 0, w: 500, h: 500 },
  ]);
  const rects = new Map([
    ["a", { x: 300, y: 100, w: 300, h: 150 }],
    ["b", { x: 20, y: 110, w: 120, h: 240 }],
    ["hlArea", { x: 50, y: 400, w: 0, h: 0 }],
  ]);
  const sizes = new Map([
    ["https://example.com/a.png", { w: 1600, h: 900 }],
  ]);
  const sizeOf = (url) => sizes.get(url) || null;

  // Order matches boardPictures (b and a share row within 24 units, b is left of a; hlArea is below).
  const expectedOrder = boardPictures(board, resolve, rects).map((p) => p.uid);
  const items = galleryItems(board, resolve, { rectOf: rects, sizeOf });
  assert.deepEqual(items.map((t) => t.uid), expectedOrder);
  assert.deepEqual(items.map((t) => t.uid), ["b", "a", "hlArea"]);
  assert.equal(items[0].url, "https://example.com/linked.png");
  assert.equal(items[0].name, "Linked photo");
  assert.equal(items[2].url, "https://example.com/area.png");

  // Aspect fallback order: stored sizeOf > card board w/h > square (1).
  assert.ok(Math.abs(items[1].aspect - 1600 / 900) < 1e-6, "stored index size wins over board rect");
  assert.ok(Math.abs(items[0].aspect - 120 / 240) < 1e-6, "board card w/h used when not indexed");
  assert.equal(items[2].aspect, 1, "falls back to square when neither stored size nor card size is known");
  assert.equal(galleryAspect("https://example.com/x.png", { uid: "x" }), 1);

  // Column count from body width: targets 220px + 12px gap, minimum 2 columns.
  assert.equal(galleryLayout([], 300).cols, 2, "minimum 2 columns even on narrow body");
  assert.equal(galleryLayout([], 452).cols, 2, "2 * 220 + 12 = 452 fits 2 cols");
  assert.equal(galleryLayout([], 684).cols, 3, "3 * 220 + 2 * 12 = 684 fits 3 cols");
  assert.equal(galleryLayout([], 916).cols, 4, "4 * 220 + 3 * 12 = 916 fits 4 cols");

  // Shortest-column masonry placement, aspect preserved, exact total height.
  const layout = galleryLayout([
    { uid: "t1", aspect: 0.5 }, // tall: col 0 -> h = 440, colY[0] = 452
    { uid: "t2", aspect: 2 },   // wide: col 1 -> h = 110, colY[1] = 122
    { uid: "t3", aspect: 1 },   // square: goes to shortest (col 1) -> y = 122, h = 220, colY[1] = 354
    { uid: "t4", aspect: 2 },   // wide: still shortest is col 1 (354 < 452) -> y = 354, h = 110, colY[1] = 476
  ], 452);
  assert.equal(layout.cols, 2);
  assert.equal(layout.tiles.length, 4);
  assert.equal(layout.tiles[0].x, 0);
  assert.equal(layout.tiles[0].y, 0);
  assert.equal(layout.tiles[0].w, 220);
  assert.equal(layout.tiles[0].h, 440);
  assert.equal(layout.tiles[1].x, 232);
  assert.equal(layout.tiles[1].y, 0);
  assert.equal(layout.tiles[1].h, 110);
  assert.equal(layout.tiles[2].x, 232, "3rd tile goes to shortest column (col 1)");
  assert.equal(layout.tiles[2].y, 122);
  assert.equal(layout.tiles[2].h, 220);
  assert.equal(layout.tiles[3].x, 232, "4th tile still goes to shortest column (col 1)");
  assert.equal(layout.tiles[3].y, 354);
  assert.equal(layout.tiles[3].h, 110);
  assert.equal(layout.height, 464, "total height equals bottom of lowest tile (354 + 110), no trailing gap");
  for (const tile of layout.tiles) {
    assert.ok(Math.abs(tile.w / tile.h - tile.aspect) < 1e-6, "tile keeps its aspect");
  }
});

test("calendar, timeline, and read-only graph", () => {
  const cards = [
    { uid: "d2", type: "card", title: "October 3rd, 2026", string: "" },
    { uid: "d1", type: "card", title: "Note", string: "Date:: 2026-10-01" },
    { uid: "x", type: "card", title: "No date", string: "hello" },
  ];
  assert.equal(parseCardDate(cards[0]), Date.UTC(2026, 9, 3));
  const slots = calendarLayout(cards, { year: 2026, month: 9 });
  assert.deepEqual(slots.map((s) => s.uid), ["d1", "d2"]);
  assert.ok(slots[1].x > slots[0].x);
  const axis = timelineAxis(cards, { width: 100 });
  assert.equal(cardLabel({ title: "", string: "Fixture source\nmore" }), "Fixture source");
  assert.equal(axis[0].uid, "d1");
  assert.equal(axis[0].x, 0);
  assert.equal(axis[1].x, 100);
  const pos = graphLayout(["a", "b", "c"], [["a", "b"]]);
  assert.equal(pos.size, 3);
  assert.ok(Number.isFinite(pos.get("b").x));
  const again = graphLayout(["a", "b", "c"], [["a", "b"]]);
  assert.equal(again.get("a").x, pos.get("a").x);
  const graph = derivedGraph(boardOf(
    [{ uid: "a", type: "card" }, { uid: "s", type: "section" }],
    { edges: [{ uid: "e", from: "a", to: "s", valid: true }] },
  ));
  assert.deepEqual(graph.nodes, ["a"]);
  assert.deepEqual(graph.links, [["a", "s"]]);
});

test("comments, templates, notes, print, and versions", () => {
  const board = boardOf([
    { uid: "card", type: "card", title: "Card", string: "body", members: ["c1", "note"] },
    { uid: "c1", type: "card", title: "", string: "[[comment]] hi", members: [] },
    { uid: "note", type: "text", title: "", string: "Say this first", members: [] },
    { uid: "sec", type: "section", title: "Evidence", string: "", members: ["note"] },
  ], { roots: ["sec"] });
  assert.equal(commentCount(board, "card"), 1);
  assert.equal(presenterNote(board, "sec"), "Say this first");
  assert.deepEqual(printPages(board), [{ uid: "sec", title: "Evidence" }]);
  const plan = cardTemplatePlan([
    { string: "{{smartblock}}" },
    { string: "  Owner:: Ada  " },
    ...ATTRIBUTE_TEMPLATE,
  ]);
  assert.equal(plan[0].string, "Owner:: Ada");
  assert.equal(plan.length, 4);
  assert.equal(versionPeekRequest({}), null);
  assert.equal(versionPeekRequest({ block: { history() {} } }), "block.history");
});

test("waypoints, orthogonal bends, group sections, zoom, thumbnails, timer, image", () => {
  const path = waypointPath({ x: 0, y: 0 }, [{ x: 10, y: 40 }, { x: "no" }], { x: 20, y: 0 });
  assert.match(path.d, /^M0 0L10 40L20 0$/);
  const around = routeAround({ x: 0, y: 50 }, { x: 200, y: 50 }, [{ x: 80, y: 40, w: 40, h: 40 }]);
  assert.equal(around.length, 2);
  assert.ok(around[0].y < 40);
  assert.deepEqual(routeAround({ x: 0, y: 0 }, { x: 10, y: 0 }, [{ x: 100, y: 100, w: 10, h: 10 }]), []);
  assert.deepEqual(sectionPair(["a", "b", "c"], (uid) => ({ type: uid === "a" || uid === "c" ? "section" : "card" })), ["a", "c"]);
  assert.equal(sectionPair(["a"], () => ({ type: "section" })), null);
  assert.equal(zoomThreshold(0.2, 0.6), 0.2);
  assert.equal(zoomThreshold("nope", 0.6), 0.6);
  assert.equal(zoomThreshold(9, "nope"), 0.45);
  assert.deepEqual(thumbnailBudget(["a", "a", "b", "c", "d", "e"], { cap: 4 }), ["a", "b", "c", "d"]);
  const running = timerStep({ remainingMs: 1000, running: true, endsAt: 5_000 }, 4_200);
  assert.equal(running.remainingMs, 800);
  assert.equal(running.running, true);
  const done = timerStep(running, 5_000);
  assert.equal(done.running, false);
  assert.equal(done.endsAt, null);
  assert.equal(backgroundImage("https://cdn.example/bg.png"), "https://cdn.example/bg.png");
  assert.equal(backgroundImage("http://cdn.example/bg.png"), null);
  assert.equal(backgroundImage("javascript:alert(1)"), null);
});

test("edge via and section looks persist", () => {
  const edge = normalizeEdge({ from: "a", to: "b", via: [{ x: 1.26, y: 2 }, { x: NaN, y: 1 }] });
  assert.deepEqual(edge.via, [{ x: 1.3, y: 2 }]);
  assert.deepEqual(serializeEdge(edge).via, [{ x: 1.3, y: 2 }]);
  assert.equal(normalizeEdge({ from: "a", to: "b" }).via, undefined);
  const timer = serializeItemLayout({ type: "section", look: "timer", x: 1, y: 2, w: 200, h: 120 });
  assert.equal(timer.look, "timer");
  assert.equal(timer.axis, undefined);
  const calendar = serializeItemLayout({ type: "section", look: "calendar", axis: "vertical" });
  assert.equal(calendar.look, "calendar");
  assert.equal(calendar.axis, undefined);
});

test("the later-views panel stays hidden until a view opens", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../src/css/overlays.css", import.meta.url), "utf8");
  assert.match(css, /\.pxd-root \.pxd-later\[hidden\]\s*\{\s*display:\s*none;/);
});
