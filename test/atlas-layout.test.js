import test from "node:test";
import assert from "node:assert/strict";

import {
  CAPTION_H, CAPTION_H_PARENT, GAP, HEADER_H, PAD, RECENT_MAX, THUMB_H, TILE_W,
  countsLine, dayLabel, displayName, fitCamera, hitTest, layoutAtlas, matchesQuery, neighbourTile, prepareQuery, searchKey, unionRect, visibleNodes,
} from "../src/model/atlas-layout.js";

const board = (uid, extra = {}) => ({ uid, title: uid, pageUid: "pg", pageTitle: "Page", orderPath: [0], ...extra });
const daily = (uid, day, extra = {}) => ({ uid, title: uid, day, pageUid: day, pageTitle: day, orderPath: [0], ...extra });
const ids = (layout, role) => layout.nodes.filter((n) => n.type === "container" && n.role === role).map((n) => n.id);
const childIds = (layout, parentId) => layout.nodes.filter((n) => n.parentId === parentId).map((n) => n.id);
const inside = (outer, inner) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("sizes are the spec's: tile 220 wide, thumbnail 132, caption 30 or 44, gap 16, header 26, padding 12", () => {
  assert.deepEqual([TILE_W, THUMB_H, CAPTION_H, CAPTION_H_PARENT, GAP, HEADER_H, PAD], [220, 132, 30, 44, 16, 26, 12]);
  const { nodes } = layoutAtlas([board("a")]);
  const tile = nodes.find((n) => n.id === "tile:a");
  assert.equal(tile.rect.w, 220);
  assert.equal(tile.rect.h, 162);
});

test("daily diagrams sit under year then month, newest first; days newest first, then outline order", () => {
  const layout = layoutAtlas([
    daily("old", "2025-05-02"),
    daily("dec6b", "2026-12-06", { orderPath: [3] }),
    daily("nov", "2026-11-28"),
    daily("dec6a", "2026-12-06", { orderPath: [1] }),
    daily("dec2", "2026-12-02"),
  ]);
  assert.deepEqual(ids(layout, "year"), ["year:2026", "year:2025"]);
  assert.deepEqual(childIds(layout, "year:2026"), ["month:2026-12", "month:2026-11"]);
  assert.deepEqual(childIds(layout, "month:2026-12"), ["tile:dec6a", "tile:dec6b", "tile:dec2"]);
  const dec = layout.byId.get("month:2026-12");
  assert.equal(dec.title, "December");
  const y2026 = layout.byId.get("year:2026").rect;
  const y2025 = layout.byId.get("year:2025").rect;
  assert.ok(y2025.y >= y2026.y + y2026.h, "years stack top to bottom");
  const m12 = layout.byId.get("month:2026-12").rect;
  const m11 = layout.byId.get("month:2026-11").rect;
  assert.equal(m11.y, m12.y, "months flow left to right inside a year");
  assert.ok(m11.x > m12.x);
});

test("pages are alphabetical containers; boards inside keep outline order", () => {
  const layout = layoutAtlas([
    board("z1", { pageUid: "pz", pageTitle: "zebra", orderPath: [2] }),
    board("a2", { pageUid: "pa", pageTitle: "Apple", orderPath: [5, 1] }),
    board("a1", { pageUid: "pa", pageTitle: "Apple", orderPath: [5, 0] }),
    board("a0", { pageUid: "pa", pageTitle: "Apple", orderPath: [2] }),
    board("m1", { pageUid: "pm", pageTitle: "mango", orderPath: [0] }),
  ]);
  assert.deepEqual(ids(layout, "page"), ["page:pa", "page:pm", "page:pz"]);
  assert.deepEqual(childIds(layout, "page:pa"), ["tile:a0", "tile:a1", "tile:a2"]);
  assert.deepEqual(layout.byId.get("page:pa").drop, { type: "page", uid: "pa" });
});

test("a page with one diagram costs one tile; many tiles wrap inside the region width", () => {
  const list = [];
  for (let i = 0; i < 40; i += 1) list.push(board(`b${i}`, { pageUid: "big", pageTitle: "Big", orderPath: [i] }));
  list.push(board("solo", { pageUid: "solo", pageTitle: "Solo" }));
  const layout = layoutAtlas(list, { aspect: 16 / 10 });
  const solo = layout.byId.get("page:solo").rect;
  assert.equal(solo.w, TILE_W + 2 * PAD);
  assert.equal(solo.h, HEADER_H + 162 + PAD);
  const rows = new Set(layout.nodes.filter((n) => n.parentId === "page:big").map((n) => n.rect.y));
  assert.ok(rows.size > 1, "tiles wrap onto several rows");
  const tiles = layout.nodes.filter((n) => n.type === "tile");
  for (let i = 0; i < tiles.length; i += 1) for (let j = i + 1; j < tiles.length; j += 1) assert.ok(!overlaps(tiles[i].rect, tiles[j].rect), `${tiles[i].id} overlaps ${tiles[j].id}`);
});

test("nested boards: a board that holds boards is a container whose first child is its own tile", () => {
  const layout = layoutAtlas([
    board("root"),
    board("kid1", { parent: "root", orderPath: [0, 2] }),
    board("kid0", { parent: "root", orderPath: [0, 1] }),
  ]);
  assert.deepEqual(childIds(layout, "board:root"), ["tile:root", "tile:kid0", "tile:kid1"]);
  const c = layout.byId.get("board:root");
  assert.equal(c.role, "board");
  assert.deepEqual(c.drop, { type: "board", uid: "root" });
  assert.equal(layout.byId.get("tile:kid0").parentId, "board:root");
});

test("containers nest to depth 3; deeper boards are tiles in the depth 3 container with a parent line", () => {
  const chain = [board("d1")];
  for (let i = 2; i <= 6; i += 1) chain.push(board(`d${i}`, { parent: `d${i - 1}`, orderPath: Array(i).fill(0) }));
  const layout = layoutAtlas(chain);
  assert.deepEqual(ids(layout, "board"), ["board:d1", "board:d2", "board:d3"]);
  assert.deepEqual(childIds(layout, "board:d3"), ["tile:d3", "tile:d4", "tile:d5", "tile:d6"]);
  assert.equal(layout.byId.get("tile:d4").via, undefined, "a direct child of the depth 3 board needs no parent line");
  assert.equal(layout.byId.get("tile:d5").via, "d4");
  assert.equal(layout.byId.get("tile:d6").via, "d5");
  assert.equal(layout.byId.get("tile:d6").rect.h, THUMB_H + CAPTION_H_PARENT);
});

test("namespaces group two or more pages; the exact page joins; the prefix is not repeated; '/x' is no namespace", () => {
  const layout = layoutAtlas([
    board("g1", { pageUid: "g1", pageTitle: "Golf/Swing notes" }),
    board("g2", { pageUid: "g2", pageTitle: "Golf/Courses" }),
    board("g0", { pageUid: "g0", pageTitle: "Golf" }),
    board("r1", { pageUid: "r1", pageTitle: "Reading/list" }),
    board("s1", { pageUid: "s1", pageTitle: "/slash" }),
  ]);
  assert.deepEqual(ids(layout, "namespace"), ["ns:Golf"]);
  assert.deepEqual(childIds(layout, "ns:Golf"), ["page:g0", "page:g2", "page:g1"]);
  assert.equal(layout.byId.get("page:g1").title, "Swing notes");
  assert.equal(layout.byId.get("page:g1").fullTitle, "Golf/Swing notes");
  assert.equal(layout.byId.get("page:g0").title, "Golf");
  assert.equal(layout.byId.get("page:r1").parentId, "region:pages", "one page is not a namespace");
  assert.equal(layout.byId.get("page:s1").parentId, "region:pages");
  assert.deepEqual(childIds(layout, "region:pages"), ["page:s1", "ns:Golf", "page:r1"]);
});

test("regions with no diagrams are left out; Recent is one row of at most 8, newest first", () => {
  const onlyPages = layoutAtlas([board("a")]);
  assert.deepEqual(ids(onlyPages, "region"), ["region:pages"]);
  const onlyDaily = layoutAtlas([daily("d", "2026-01-01")]);
  assert.deepEqual(ids(onlyDaily, "region"), ["region:daily"]);
  const list = [];
  for (let i = 0; i < 12; i += 1) list.push(board(`b${i}`, { orderPath: [i] }));
  const recent = ["b9", "gone", "b2", "b9", ...list.map((e) => e.uid)];
  const layout = layoutAtlas(list, { recent });
  const row = layout.nodes.filter((n) => n.parentId === "region:recent");
  assert.equal(row.length, RECENT_MAX);
  assert.deepEqual(row.slice(0, 3).map((n) => n.uid), ["b9", "b2", "b0"]);
  assert.equal(new Set(row.map((n) => n.rect.y)).size, 1, "one row");
  assert.ok(row.every((n) => n.recent && !n.drop), "Recent tiles are not drop targets");
  assert.equal(layout.tileOf.get("b9").recent, undefined, "the board still has its home tile");
  assert.equal(layoutAtlas([]).nodes.length, 0);
});

test("regions go side by side or stacked, whichever is closest to the viewport aspect", () => {
  const list = [];
  for (let i = 0; i < 30; i += 1) list.push(board(`p${i}`, { pageUid: `pg${i}`, pageTitle: `Page ${String(i).padStart(2, "0")}` }));
  for (let i = 0; i < 30; i += 1) list.push(daily(`d${i}`, `2026-${String((i % 12) + 1).padStart(2, "0")}-01`, { orderPath: [i] }));
  const wide = layoutAtlas(list, { aspect: 4 });
  const tall = layoutAtlas(list, { aspect: 0.4 });
  const ratio = (l) => l.bounds.w / l.bounds.h;
  assert.ok(ratio(wide) > ratio(tall));
  const d = (l) => l.byId.get("region:daily").rect;
  const p = (l) => l.byId.get("region:pages").rect;
  for (const l of [wide, tall]) assert.ok(!overlaps(d(l), p(l)));
  assert.ok(Math.abs(Math.log(ratio(wide) / 4)) < Math.abs(Math.log(ratio(tall) / 4)));
  const one = layoutAtlas([daily("x", "2026-01-01"), ...list.slice(0, 30)], { aspect: 1.6 });
  assert.ok(["side", "stacked"].includes(one.arrangement));
});

test("layout is deterministic and order does not depend on input order or recency outside Recent", () => {
  const list = [
    board("a", { pageUid: "p1", pageTitle: "One", orderPath: [1] }),
    board("b", { pageUid: "p1", pageTitle: "One", orderPath: [0] }),
    daily("c", "2026-03-04"),
    board("d", { parent: "a", pageUid: "p1", pageTitle: "One", orderPath: [1, 0] }),
  ];
  const one = layoutAtlas(list, { recent: ["d"], aspect: 1.5 });
  const two = layoutAtlas(list.slice().reverse(), { recent: ["d"], aspect: 1.5 });
  assert.deepEqual(JSON.stringify(one.nodes), JSON.stringify(two.nodes));
  const noRecent = layoutAtlas(list, { aspect: 1.5 });
  assert.deepEqual(childIds(noRecent, "page:p1"), childIds(one, "page:p1"));
});

test("every node lies inside its container, and pre-order `end` skips whole subtrees", () => {
  const list = [board("r"), board("k", { parent: "r", orderPath: [0, 0] }), daily("d", "2026-12-06")];
  const layout = layoutAtlas(list, { recent: ["k"] });
  for (const n of layout.nodes) {
    if (n.parentId) assert.ok(inside(layout.byId.get(n.parentId).rect, n.rect), n.id);
    assert.ok(n.end > layout.nodes.indexOf(n));
  }
  const pages = layout.nodes.indexOf(layout.byId.get("region:pages"));
  assert.equal(layout.byId.get("region:pages").end, layout.nodes.length);
  assert.ok(pages > 0);
});

test("a parent that is not in the index, or a parent cycle, leaves the board at top level", () => {
  const layout = layoutAtlas([
    board("orphan", { parent: "missing" }),
    board("x", { parent: "y" }),
    board("y", { parent: "x" }),
  ]);
  assert.equal(layout.byId.get("tile:orphan").parentId, "page:pg");
  assert.ok(layout.tileOf.has("x") && layout.tileOf.has("y"));
});

test("drop meaning: board tiles and board containers take boards, page containers take pages, the rest nothing", () => {
  const layout = layoutAtlas([board("r"), board("k", { parent: "r", orderPath: [0, 1] }), daily("d", "2026-12-06")], { recent: ["r"] });
  assert.deepEqual(layout.byId.get("tile:k").drop, { type: "board", uid: "k" });
  assert.deepEqual(layout.byId.get("board:r").drop, { type: "board", uid: "r" });
  assert.deepEqual(layout.byId.get("page:pg").drop, { type: "page", uid: "pg" });
  for (const id of ["year:2026", "month:2026-12", "region:pages", "region:daily", "region:recent", "recent:r"]) assert.equal(layout.byId.get(id).drop, undefined, id);
});

test("hit test finds the deepest node and the band; culling keeps only what a view rect touches", () => {
  const layout = layoutAtlas([board("r"), board("k", { parent: "r", orderPath: [0, 1] })]);
  const k = layout.byId.get("tile:k").rect;
  assert.deepEqual([hitTest(layout, k.x + 5, k.y + 5).node.id, hitTest(layout, k.x + 5, k.y + 5).part], ["tile:k", "thumb"]);
  assert.equal(hitTest(layout, k.x + 5, k.y + THUMB_H + 5).part, "caption");
  const c = layout.byId.get("board:r").rect;
  assert.deepEqual([hitTest(layout, c.x + 3, c.y + 3).node.id, hitTest(layout, c.x + 3, c.y + 3).part], ["board:r", "header"]);
  assert.equal(hitTest(layout, k.x + 5, k.y + 5, { skip: "tile:k" }).node.id, "board:r");
  assert.equal(hitTest(layout, -50, -50), null);
  const all = visibleNodes(layout, { x: -1e6, y: -1e6, w: 2e6, h: 2e6 });
  assert.equal(all.length, layout.nodes.length);
  const some = visibleNodes(layout, { x: k.x, y: k.y, w: 4, h: 4 });
  assert.ok(some.some((n) => n.id === "tile:k"));
  assert.ok(!some.some((n) => n.id === "tile:r"));
  assert.equal(visibleNodes(layout, { x: -1000, y: -1000, w: 10, h: 10 }).length, 0);
});

test("arrow-key neighbour picks the nearest tile in that direction", () => {
  const list = [];
  for (let i = 0; i < 9; i += 1) list.push(board(`b${i}`, { orderPath: [i] }));
  const layout = layoutAtlas(list, { aspect: 1 });
  const tiles = layout.nodes.filter((n) => n.type === "tile");
  const first = tiles[0];
  const right = neighbourTile(layout, first.id, "right");
  assert.ok(right.rect.x > first.rect.x && right.rect.y === first.rect.y);
  const down = neighbourTile(layout, first.id, "down");
  assert.ok(down.rect.y > first.rect.y && down.rect.x === first.rect.x);
  assert.equal(neighbourTile(layout, first.id, "left"), null);
  assert.equal(neighbourTile(layout, first.id, "up"), null);
});

test("display names, counts, day labels", () => {
  assert.deepEqual(displayName({ title: "Plan" }), { text: "Plan", dim: false });
  assert.deepEqual(displayName({ title: "", mini: { rects: [{ type: "card", title: "Card" }, { type: "section", title: "Sec" }] } }), { text: "Sec", dim: true });
  assert.deepEqual(displayName({ title: "", mini: { rects: [{ type: "card", title: "Card" }] } }), { text: "Card", dim: true });
  assert.deepEqual(displayName({ title: "" }), { text: "Untitled", dim: true });
  assert.equal(countsLine({ cards: 12, boards: 3 }), "12 cards · 3 boards");
  assert.equal(countsLine({ cards: 1, boards: 0 }), "1 card");
  assert.equal(countsLine({ cards: null, boards: 2 }), "2 boards");
  assert.equal(dayLabel("2026-12-06"), "Sun 6");
  assert.equal(dayLabel("2026-12-06", { long: true }), "Sun, Dec 6, 2026");
  assert.equal(dayLabel("nope"), "");
});

test("search matches title, display name, page title and date words; every query word must match", () => {
  const e = { uid: "a", title: "", day: "2026-12-06", pageTitle: "December 6th, 2026", mini: { rects: [{ type: "section", title: "Golf swing" }] } };
  const key = searchKey(e);
  assert.equal(searchKey(e), key, "cached per entry");
  for (const q of ["golf", "dec 2026", "december", "2026", "sunday", "Swing"]) assert.ok(matchesQuery(key, prepareQuery(q)), q);
  for (const q of ["2025", "golf tennis"]) assert.ok(!matchesQuery(key, prepareQuery(q)), q);
  assert.ok(matchesQuery(key, prepareQuery("   ")));
  const other = { uid: "b", title: "Reading list", pageTitle: "Books" };
  assert.ok(matchesQuery(searchKey(other), prepareQuery("books")));
});

test("search over 1,000 diagrams stays under 4 ms a keystroke once keys are prepared", () => {
  const list = [];
  for (let i = 0; i < 1000; i += 1) list.push({ uid: `u${i}`, title: `Board ${i} about topic ${i % 37}`, pageTitle: `Page ${i % 211}`, day: i % 3 ? null : `2025-${String((i % 12) + 1).padStart(2, "0")}-0${(i % 9) + 1}` });
  for (const e of list) searchKey(e);
  const words = prepareQuery("topic 3");
  let best = Infinity;
  for (let run = 0; run < 5; run += 1) {
    const t0 = performance.now();
    let n = 0;
    for (const e of list) if (matchesQuery(searchKey(e), words)) n += 1;
    best = Math.min(best, performance.now() - t0);
    assert.ok(n > 0);
  }
  assert.ok(best < 4, `search took ${best.toFixed(2)} ms`);
});

test("fit camera centres a rect inside the box below the toolbar", () => {
  const cam = fitCamera({ x: 100, y: 100, w: 400, h: 200 }, { w: 1000, h: 600 }, { margin: 20, top: 50, maxZoom: 4 });
  const left = 100 * cam.zoom + cam.tx;
  const right = 500 * cam.zoom + cam.tx;
  assert.ok(Math.abs(left - (1000 - right)) < 1e-6);
  assert.ok(100 * cam.zoom + cam.ty >= 50 + 20 - 1e-6);
  assert.deepEqual(unionRect([{ x: 0, y: 0, w: 1, h: 1 }, { x: 5, y: 5, w: 1, h: 1 }]), { x: 0, y: 0, w: 6, h: 6 });
  assert.equal(unionRect([]), null);
});

test("laying out 1,000 diagrams stays cheap", () => {
  const list = [];
  for (let i = 0; i < 1000; i += 1) list.push(board(`x${i}`, { pageUid: `p${i % 300}`, pageTitle: `Page ${i % 300}`, orderPath: [i], ...(i % 4 === 0 ? { day: `2026-${String((i % 12) + 1).padStart(2, "0")}-01` } : {}) }));
  layoutAtlas(list, { aspect: 1.6 });
  let best = Infinity;
  for (let run = 0; run < 3; run += 1) {
    const t0 = performance.now();
    layoutAtlas(list, { aspect: 1.6 });
    best = Math.min(best, performance.now() - t0);
  }
  assert.ok(best < 25, `layout took ${best.toFixed(1)} ms`);
});
