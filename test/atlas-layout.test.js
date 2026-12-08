import test from "node:test";
import assert from "node:assert/strict";

import {
  CAPTION_H, CAPTION_H_PARENT, CHIP_H, CHIP_MAX, CHIP_W, GAP, HEADER_H, PAD, PAGE_OPEN_MAX, RECENT_MAX, STACK_H, STACK_W, THUMB_H, TILE_W,
  countsLine, crumbsOf, dayLabel, displayName, fitCamera, hitTest, layoutAtlas, levelOfDiagram, matchesQuery, neighbourTile, parentTitle,
  prepareQuery, searchKey, splitTitle, unionRect, visibleNodes,
} from "../src/model/atlas-layout.js";
import { createNameTree } from "../src/model/atlas-names.js";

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

test("a page with one diagram costs one tile; many tiles wrap inside the level's width", () => {
  const list = [];
  for (let i = 0; i < 40; i += 1) list.push(board(`b${i}`, { pageUid: "big", pageTitle: "Big", orderPath: [i] }));
  list.push(board("solo", { pageUid: "solo", pageTitle: "Solo" }));
  const root = layoutAtlas(list, { aspect: 16 / 10 });
  const solo = root.byId.get("page:solo").rect;
  assert.equal(solo.w, TILE_W + 2 * PAD);
  assert.equal(solo.h, HEADER_H + 162 + PAD);
  assert.equal(root.byId.get("stack:Big").type, "stack", "40 diagrams fold into a stack at the root");
  const layout = layoutAtlas(list, { aspect: 16 / 10, level: "Big" });
  const rows = new Set(layout.nodes.filter((n) => n.parentId === "section:diagrams").map((n) => n.rect.y));
  assert.ok(rows.size > 1, "tiles wrap onto several rows");
  const tiles = layout.nodes.filter((n) => n.type === "tile");
  for (let i = 0; i < tiles.length; i += 1) for (let j = i + 1; j < tiles.length; j += 1) assert.ok(!overlaps(tiles[i].rect, tiles[j].rect), `${tiles[i].id} overlaps ${tiles[j].id}`);
});

test("nested boards: a board that holds boards is a nested board card whose direct children are chips", () => {
  const layout = layoutAtlas([
    board("root"),
    board("kid1", { parent: "root", orderPath: [0, 2] }),
    board("kid0", { parent: "root", orderPath: [0, 1] }),
  ]);
  const c = layout.byId.get("tile:root");
  assert.equal(c.type, "tile");
  assert.equal(c.role, "board");
  assert.equal(c.nested, true);
  assert.equal(c.depthCue, 1);
  assert.deepEqual(c.chips.map((k) => k.uid), ["kid0", "kid1"]);
  assert.deepEqual(c.drop, { type: "board", uid: "root" });
  assert.equal(layout.chipOf.get("kid0")?.node.id, "tile:root");
});

test("deeply nested boards stay as one card with chips, grandchild counts and depthCue capped at 2", () => {
  const chain = [board("d1")];
  for (let i = 2; i <= 6; i += 1) chain.push(board(`d${i}`, { parent: `d${i - 1}`, orderPath: Array(i).fill(0) }));
  const layout = layoutAtlas(chain);
  assert.deepEqual(ids(layout, "board"), []);
  const top = layout.byId.get("tile:d1");
  assert.equal(top.nested, true);
  assert.equal(top.depthCue, 2);
  assert.equal(top.subBoardCount, 1);
  assert.equal(top.totalSubBoards, 5);
  assert.deepEqual(top.chips.map((k) => [k.uid, k.subCount]), [["d2", 1]]);
  assert.equal(layout.nestOf.get("d6")?.id, "tile:d1");
});

test("root rules: skip an empty link, a small leaf is a page container, the rest a stack; no namespace containers", () => {
  const layout = layoutAtlas([
    board("a1", { pageUid: "pa", pageTitle: "Projects/Alpha" }),
    board("a2", { pageUid: "pa", pageTitle: "Projects/Alpha", orderPath: [1] }),
    board("c1", { pageUid: "pc", pageTitle: "Deep/Chain/Leaf" }),
    board("g0", { pageUid: "g0", pageTitle: "Golf" }),
    board("g1", { pageUid: "g1", pageTitle: "Golf/Swing notes" }),
    board("s1", { pageUid: "s1", pageTitle: "/slash" }),
    board("w1", { pageUid: "w1", pageTitle: "A / B" }),
    ...[0, 1, 2, 3, 4, 5].map((i) => board(`six${i}`, { pageUid: "six", pageTitle: "Six", orderPath: [i] })),
    ...[0, 1, 2, 3, 4, 5, 6].map((i) => board(`sev${i}`, { pageUid: "sev", pageTitle: "Seven", orderPath: [i] })),
  ]);
  assert.deepEqual(ids(layout, "namespace"), []);
  const alpha = layout.byId.get("page:pa");
  assert.equal(alpha.title, "Projects/Alpha", "a lone namespaced page keeps looking as today, with its full title");
  assert.equal(alpha.fullTitle, "Projects/Alpha");
  assert.equal(layout.byId.get("page:pc").title, "Deep/Chain/Leaf", "skipping repeats down the chain");
  assert.equal(layout.byId.get("page:six").type, "container", `${PAGE_OPEN_MAX} diagrams stay a container`);
  assert.equal(layout.byId.get("stack:Seven").type, "stack", "more than PAGE_OPEN_MAX fold");
  const golf = layout.byId.get("stack:Golf");
  assert.deepEqual([golf.type, golf.role, golf.title, golf.fullTitle, golf.diagrams, golf.subPages, golf.samples], ["stack", "page", "Golf", "Golf", 2, 1, ["g0", "g1"]]);
  assert.deepEqual(golf.drop, { type: "page", title: "Golf" });
  assert.deepEqual([golf.rect.w, golf.rect.h], [STACK_W, STACK_H]);
  assert.equal(layout.byId.get("page:s1").title, "/slash", "'/x' is one name");
  assert.equal(layout.byId.get("page:w1").title, "A / B", "'A / B' is one name");
  assert.deepEqual(childIds(layout, "region:pages"), ["page:s1", "page:w1", "page:pc", "stack:Golf", "page:pa", "stack:Seven", "page:six"]);
  assert.equal(layout.level, null);
});

test("regions with no diagrams are left out; Recent is one row of at most 8, newest first", () => {
  const onlyPages = layoutAtlas([board("a")]);
  assert.deepEqual(ids(onlyPages, "region"), ["region:pages"]);
  const onlyDaily = layoutAtlas([daily("d", "2026-01-01")]);
  assert.deepEqual(ids(onlyDaily, "region"), ["region:daily"]);
  const list = [];
  for (let i = 0; i < 12; i += 1) list.push(board(`b${i}`, { orderPath: [i], pageUid: `p${i}`, pageTitle: `Page ${i}` }));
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

test("drop meaning: board tiles and child chips take boards, page containers take pages, the rest nothing", () => {
  const layout = layoutAtlas([board("r"), board("k", { parent: "r", orderPath: [0, 1] }), daily("d", "2026-12-06")], { recent: ["r"] });
  assert.deepEqual(layout.chipOf.get("k").chip.drop, { type: "board", uid: "k" });
  assert.deepEqual(layout.byId.get("tile:r").drop, { type: "board", uid: "r" });
  assert.deepEqual(layout.byId.get("page:pg").drop, { type: "page", uid: "pg" });
  for (const id of ["year:2026", "month:2026-12", "region:pages", "region:daily", "region:recent", "recent:r"]) assert.equal(layout.byId.get(id).drop, undefined, id);
});

test("hit test finds the deepest node and the band; culling keeps only what a view rect touches", () => {
  const layout = layoutAtlas([board("r"), board("k", { parent: "r", orderPath: [0, 1] }), board("other", { orderPath: [2] })]);
  const rNode = layout.byId.get("tile:r");
  const chip = rNode.chips[0];
  assert.deepEqual([hitTest(layout, chip.rect.x + 5, chip.rect.y + 5).node.id, hitTest(layout, chip.rect.x + 5, chip.rect.y + 5).part], ["tile:r", "chip"]);
  assert.equal(hitTest(layout, chip.rect.x + 5, chip.rect.y + 5).chip.uid, "k");
  assert.deepEqual([hitTest(layout, rNode.rect.x + 5, rNode.rect.y + 5).node.id, hitTest(layout, rNode.rect.x + 5, rNode.rect.y + 5).part], ["tile:r", "header"]);
  const o = layout.byId.get("tile:other").rect;
  assert.deepEqual([hitTest(layout, o.x + 5, o.y + 5).node.id, hitTest(layout, o.x + 5, o.y + 5).part], ["tile:other", "thumb"]);
  assert.equal(hitTest(layout, o.x + 5, o.y + THUMB_H + 5).part, "caption");
  assert.equal(hitTest(layout, o.x + 5, o.y + 5, { skip: "tile:other" }).node.id, "page:pg");
  assert.equal(hitTest(layout, -50, -50), null);
  const all = visibleNodes(layout, { x: -1e6, y: -1e6, w: 2e6, h: 2e6 });
  assert.equal(all.length, layout.nodes.length);
  const some = visibleNodes(layout, { x: o.x, y: o.y, w: 4, h: 4 });
  assert.ok(some.some((n) => n.id === "tile:other"));
  assert.ok(!some.some((n) => n.id === "tile:r"));
  assert.equal(visibleNodes(layout, { x: -1000, y: -1000, w: 10, h: 10 }).length, 0);
});

test("arrow-key neighbour picks the nearest tile in that direction", () => {
  const list = [];
  for (let i = 0; i < 9; i += 1) list.push(board(`b${i}`, { orderPath: [i] }));
  const layout = layoutAtlas(list, { aspect: 1, level: "Page" });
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

// ---------------------------------------------------------------- levels (spec-plexus-levels.md sections 3, 4, 13, 14)

// Unit A's name tree, fed as the index feeds it: the titles with "/" from the query, and the first parts checked by
// pagesExist (existing when listed, else missing).
function namesOf(titles, { loaded = true } = {}) {
  const tree = createNameTree();
  if (!loaded) return tree;
  const all = new Set(titles);
  tree.load(titles.filter((t) => t.includes("/")));
  const firsts = new Set();
  for (const t of all) {
    const first = splitTitle(t)[0];
    if (first) firsts.add(first);
  }
  tree.setKnown([...firsts].filter((t) => all.has(t)), [...firsts].filter((t) => !all.has(t)));
  return tree;
}
const geometry = (layout) => layout.nodes.map((n) => `${n.id}@${n.rect.x},${n.rect.y},${n.rect.w},${n.rect.h}`);

test("splitTitle, parentTitle and crumbsOf follow section 3", () => {
  assert.deepEqual(splitTitle("Projects/Alpha"), ["Projects", "Alpha"]);
  for (const one of ["A / B", "https://x.y/z", "/x", "x/", "a//b", "two\nlines/x", "[[A]]/b"]) assert.deepEqual(splitTitle(one), [one], JSON.stringify(one));
  assert.deepEqual(splitTitle(""), []);
  assert.deepEqual(splitTitle(null), []);
  assert.equal(parentTitle("Projects/Alpha/Deep"), "Projects/Alpha");
  assert.equal(parentTitle("Projects"), null);
  assert.equal(parentTitle("A / B"), null);
  assert.deepEqual(crumbsOf("Projects/Alpha"), [{ title: "Projects", label: "Projects" }, { title: "Projects/Alpha", label: "Alpha" }]);
  assert.deepEqual(crumbsOf(null), []);
});

test("made this session: a sibling under a skipped prefix stops the skip; a new top-level namespace is a stack", () => {
  const list = [board("a1", { pageUid: "pa", pageTitle: "Projects/Alpha" })];
  const plain = layoutAtlas(list);
  assert.ok(plain.byId.get("page:pa"), "Projects is skipped without made titles");
  const made = layoutAtlas(list, { created: new Set(["Projects/Beta", "Garden/Beds"]) });
  assert.equal(made.byId.get("page:pa"), undefined);
  const projects = made.byId.get("stack:Projects");
  assert.deepEqual([projects.title, projects.diagrams, projects.subPages], ["Projects", 1, 2]);
  const garden = made.byId.get("stack:Garden");
  assert.deepEqual([garden.diagrams, garden.subPages, garden.samples], [0, 1, []]);
  assert.equal(garden.exists, null, "not known without names: drawn as a page");
  const known = layoutAtlas(list, { created: new Set(["Garden/Beds"]), names: namesOf(["Garden/Beds"]) });
  assert.equal(known.byId.get("stack:Garden").role, "namespace", "names say Garden has no page");
  const level = layoutAtlas(list, { level: "Projects", created: new Set(["Projects/Beta"]) });
  assert.deepEqual(childIds(level, "section:subpages"), ["stack:Projects/Alpha", "stack:Projects/Beta"]);
  assert.equal(level.byId.get("stack:Projects/Beta").exists, true);
  assert.equal(level.byId.get("stack:Projects/Alpha").title, "Alpha", "labels are relative in a level");
});

test("made this session: ancestors of a made title are stacks in a level, not chips", () => {
  const list = [board("a1", { pageUid: "pa", pageTitle: "Projects/Alpha" })];
  const names = namesOf(["Projects/Alpha", "Projects/Alpha/Deep/Leaf", "Projects/Alpha/Other"]);
  const layout = layoutAtlas(list, { level: "Projects/Alpha", names, created: new Set(["Projects/Alpha/Deep/Leaf"]) });
  assert.deepEqual(childIds(layout, "section:subpages"), ["stack:Projects/Alpha/Deep"]);
  assert.equal(layout.byId.get("stack:Projects/Alpha/Deep").role, "namespace");
  assert.deepEqual(childIds(layout, "section:empty"), ["chip:Projects/Alpha/Other"]);
});

test("a level: diagrams, sub-pages, empty sub-pages stacked in that order; no skipping; sections left out when empty", () => {
  const list = [
    board("own2", { pageUid: "pp", pageTitle: "Projects", orderPath: [2] }),
    board("own1", { pageUid: "pp", pageTitle: "Projects", orderPath: [1] }),
    board("kid", { parent: "own1", pageUid: "pp", pageTitle: "Projects", orderPath: [1, 0] }),
    board("a1", { pageUid: "pa", pageTitle: "Projects/Alpha" }),
    board("x1", { pageUid: "px", pageTitle: "Projects/Alpha/X" }),
  ];
  const names = namesOf(["Projects", "Projects/Alpha", "Projects/Alpha/X", "Projects/Beta", "Projects/Gamma/Deep"]);
  const layout = layoutAtlas(list, { level: "Projects", names });
  assert.equal(layout.level, "Projects");
  assert.deepEqual(layout.nodes.filter((n) => n.depth === 0).map((n) => n.id), ["section:diagrams", "section:subpages", "section:empty"]);
  for (const id of ["section:diagrams", "section:subpages", "section:empty"]) assert.equal(layout.byId.get(id).role, "region");
  assert.deepEqual(childIds(layout, "section:diagrams"), ["tile:own1", "tile:own2"], "outline order; a nested board is a card with chips");
  assert.deepEqual(childIds(layout, "section:subpages"), ["stack:Projects/Alpha"], "Alpha has one kid and is still itself");
  const alpha = layout.byId.get("stack:Projects/Alpha");
  assert.deepEqual([alpha.diagrams, alpha.subPages, alpha.samples], [2, 1, ["a1", "x1"]]);
  const chips = childIds(layout, "section:empty");
  assert.deepEqual(chips, ["chip:Projects/Beta", "chip:Projects/Gamma"]);
  const gamma = layout.byId.get("chip:Projects/Gamma");
  assert.deepEqual([gamma.type, gamma.role, gamma.title, gamma.fullTitle, gamma.rect.w, gamma.rect.h], ["chip", "namespace", "Gamma", "Projects/Gamma", CHIP_W, CHIP_H]);
  assert.deepEqual(gamma.drop, { type: "page", title: "Projects/Gamma" });
  assert.equal(layout.byId.get("chip:Projects/Beta").role, "page");
  const d = layout.byId.get("section:diagrams").rect;
  const sp = layout.byId.get("section:subpages").rect;
  const em = layout.byId.get("section:empty").rect;
  assert.ok(sp.y >= d.y + d.h && em.y >= sp.y + sp.h, "stacked top to bottom");
  assert.equal(d.x, sp.x);
  const only = layoutAtlas(list, { level: "Projects/Alpha/X" });
  assert.deepEqual(only.nodes.filter((n) => n.depth === 0).map((n) => n.id), ["section:diagrams"]);
  const none = layoutAtlas(list, { level: "Nowhere" });
  assert.equal(none.nodes.length, 0);
  assert.deepEqual(none.bounds, { x: 0, y: 0, w: 0, h: 0 });
  const hit = hitTest(layout, alpha.rect.x + 5, alpha.rect.y + 150);
  assert.deepEqual([hit.node.id, hit.part], ["stack:Projects/Alpha", "body"]);
  const chipHit = hitTest(layout, gamma.rect.x + 2, gamma.rect.y + 2);
  assert.deepEqual([chipHit.node.id, chipHit.part], ["chip:Projects/Gamma", "body"]);
});

test("chips: 24 at most then `+ N more`; allChips shows them all; a search filter lays out matching chips only", () => {
  const titles = ["Big"];
  for (let i = 0; i < 40; i += 1) titles.push(`Big/Item ${String(i).padStart(2, "0")}`);
  const names = namesOf(titles);
  const capped = layoutAtlas([], { level: "Big", names });
  const chips = capped.nodes.filter((n) => n.type === "chip");
  assert.equal(chips.length, CHIP_MAX + 1);
  const more = capped.byId.get("chip:more");
  assert.deepEqual([more.role, more.title, more.moreCount, more.drop], ["more", "+ 16 more", 16, null]);
  const all = layoutAtlas([], { level: "Big", names, allChips: true });
  assert.equal(all.nodes.filter((n) => n.type === "chip").length, 40);
  const filtered = layoutAtlas([], { level: "Big", names, chipFilter: prepareQuery("item 1") });
  const want = titles.slice(1).map((t) => t.slice(4)).filter((t) => t.includes("1"));
  assert.equal(want.length, 13);
  assert.deepEqual(filtered.nodes.filter((n) => n.type === "chip").map((n) => n.title), want, "each word matches anywhere in the label");
  const wide = layoutAtlas([], { level: "Big", names, chipFilter: prepareQuery("item") });
  assert.equal(wide.byId.get("chip:more").title, "+ 16 more");
});

test("a 2,401-child namespace lays out 24 chips in under 4 ms; its count is the name tree's", () => {
  const titles = [];
  for (let i = 0; i < 2401; i += 1) titles.push(`Huge/Child ${String(i).padStart(4, "0")}`);
  const names = namesOf(titles);
  const list = [board("h1", { pageUid: "h1", pageTitle: "Huge/Child 0007" }), board("r1", { pageUid: "r1", pageTitle: "Root page" })];
  names.kids("Huge");
  layoutAtlas(list, { level: "Huge", names });
  let best = Infinity;
  let layout;
  for (let run = 0; run < 7; run += 1) {
    const t0 = performance.now();
    layout = layoutAtlas(list, { level: "Huge", names });
    best = Math.min(best, performance.now() - t0);
  }
  assert.equal(layout.nodes.filter((n) => n.type === "chip" && n.role !== "more").length, CHIP_MAX);
  assert.equal(layout.byId.get("chip:more").moreCount, 2401 - 1 - CHIP_MAX);
  assert.ok(layout.byId.get("stack:Huge/Child 0007"), "the child with a diagram is a stack");
  assert.ok(best < 4, `level layout took ${best.toFixed(2)} ms`);
  const root = layoutAtlas(list, { names });
  assert.equal(root.byId.get("page:h1").title, "Huge/Child 0007", "the root skips Huge: one kid holds a diagram");
  const stack = layoutAtlas([...list, board("h2", { pageUid: "h2", pageTitle: "Huge/Child 0100" })], { names }).byId.get("stack:Huge");
  assert.equal(stack.subPages, 2401, "names.count once loaded");
  const t0 = performance.now();
  const opened = layoutAtlas(list, { level: "Huge", names, allChips: true });
  const ms = performance.now() - t0;
  assert.equal(opened.nodes.filter((n) => n.type === "chip").length, 2400);
  console.log(`# layout: 2,401-child level ${best.toFixed(2)} ms; all chips opened ${ms.toFixed(2)} ms`);
});

test("the root is the same before and after names load", () => {
  const list = [
    board("a1", { pageUid: "pa", pageTitle: "Projects/Alpha" }),
    board("b1", { pageUid: "pb", pageTitle: "Projects/Beta" }),
    board("c1", { pageUid: "pc", pageTitle: "Solo" }),
    daily("d", "2026-12-06"),
  ];
  const before = layoutAtlas(list, { aspect: 1.6, names: namesOf([], { loaded: false }) });
  const after = layoutAtlas(list, { aspect: 1.6, names: namesOf(["Projects/Alpha", "Projects/Beta", "Projects/Gamma", "Projects/Delta/X"]) });
  assert.deepEqual(geometry(after), geometry(before));
  assert.equal(before.byId.get("stack:Projects").subPages, 2);
  assert.equal(after.byId.get("stack:Projects").subPages, 4, "the count follows names; the geometry does not");
});

test("hit test and arrow keys cover stacks and chips", () => {
  const list = [board("own", { pageUid: "pp", pageTitle: "P", orderPath: [0] }), board("k1", { pageUid: "k1", pageTitle: "P/K1" }), board("k2", { pageUid: "k2", pageTitle: "P/K2" })];
  const layout = layoutAtlas(list, { level: "P", names: namesOf(["P", "P/K1", "P/K2", "P/Empty"]), aspect: 0.5 });
  const own = layout.byId.get("tile:own");
  const down = neighbourTile(layout, own.id, "down");
  assert.equal(down.type, "stack");
  const chip = layout.byId.get("chip:P/Empty");
  let at = down;
  for (let i = 0; i < 5 && at && at.type !== "chip"; i += 1) at = neighbourTile(layout, at.id, "down") || neighbourTile(layout, at.id, "right");
  assert.equal(at?.id, chip.id, "arrows reach the chip");
});

test("levelOfDiagram: the root when its tile shows there, else its page's level", () => {
  const list = [
    daily("d", "2026-12-06"),
    board("small", { pageUid: "s", pageTitle: "Small" }),
    board("nested", { parent: "small", pageUid: "s", pageTitle: "Small", orderPath: [0, 0] }),
    board("a1", { pageUid: "pa", pageTitle: "Projects/Alpha" }),
    board("g0", { pageUid: "g0", pageTitle: "Golf" }),
    board("g1", { pageUid: "g1", pageTitle: "Golf/Swing" }),
  ];
  assert.equal(levelOfDiagram(list, "d"), null);
  assert.equal(levelOfDiagram(list, "small"), null);
  assert.equal(levelOfDiagram(list, "nested"), null, "a nested board's tile is in its root's container");
  assert.equal(levelOfDiagram(list, "a1"), null, "skipped to a page container at the root");
  assert.equal(levelOfDiagram(list, "g0"), "Golf");
  assert.equal(levelOfDiagram(list, "g1"), "Golf/Swing");
  assert.equal(levelOfDiagram(list, "a1", { created: new Set(["Projects/Beta"]) }), "Projects/Alpha");
  assert.equal(levelOfDiagram(list, "missing"), null);
});

test("layout time: a root of 300 diagrams", () => {
  const list = [];
  for (let i = 0; i < 300; i += 1) {
    const ns = ["Work", "Home", "Reading", "Garden", "Golf"][i % 5];
    list.push(board(`r${i}`, { pageUid: `p${i % 90}`, pageTitle: i % 3 === 0 ? `${ns}/Topic ${i % 90}` : `Page ${i % 90}`, orderPath: [i], ...(i % 7 === 0 ? { day: `2026-${String((i % 12) + 1).padStart(2, "0")}-01` } : {}) }));
  }
  layoutAtlas(list, { aspect: 1.6 });
  let best = Infinity;
  for (let run = 0; run < 5; run += 1) {
    const t0 = performance.now();
    layoutAtlas(list, { aspect: 1.6 });
    best = Math.min(best, performance.now() - t0);
  }
  console.log(`# layout: root of 300 diagrams ${best.toFixed(2)} ms`);
  assert.ok(best < 12, `root layout took ${best.toFixed(2)} ms`);
});

test("root rule 2 counts nested boards: one board holding 6 nested boards is a stack, holding 5 a container", () => {
  const page = (title, uid, nested) => [
    board(`${uid}-top`, { pageUid: uid, pageTitle: title }),
    ...Array.from({ length: nested }, (_, i) => board(`${uid}-n${i}`, { parent: `${uid}-top`, pageUid: uid, pageTitle: title, orderPath: [0, i] })),
  ];
  const list = [...page("Projects/Alpha", "pa", 6), ...page("Beta", "pb", 5)];
  const root = layoutAtlas(list);
  const alpha = root.byId.get("stack:Projects/Alpha");
  assert.ok(alpha, "a page whose one board holds 6 boards folds into a stack");
  assert.equal(alpha.type, "stack");
  assert.equal(alpha.diagrams, 7);
  assert.equal(root.byId.get("page:pa"), undefined, "no page container with all its tiles");
  assert.equal(root.tileOf.has("pa-n0"), false);
  assert.equal(root.byId.get("page:pb").type, "container", "1 board and 5 nested ones stay a container");
  assert.ok(root.chipOf.has("pb-n4"));
  assert.equal(levelOfDiagram(list, "pa-n3"), "Projects/Alpha", "a nested board of the folded page is in the page's level");
  assert.equal(levelOfDiagram(list, "pa-top"), "Projects/Alpha");
  assert.equal(levelOfDiagram(list, "pb-n3"), null, "the container page's nested board shows at the root");
  const level = layoutAtlas(list, { level: "Projects/Alpha" });
  assert.deepEqual(childIds(level, "section:diagrams"), ["tile:pa-top"], "the board is a nested card in the level");
  assert.deepEqual(level.byId.get("tile:pa-top").chips.map((c) => c.uid), [0, 1, 2, 3, 4, 5].map((i) => `pa-n${i}`));
  assert.ok(level.chipOf.has("pa-n3"));
});
