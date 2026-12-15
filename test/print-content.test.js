// Poster P3b item 2: cards print what they show, not only their title.
import assert from "node:assert/strict";
import test from "node:test";

import { boardToSvg } from "../src/model/export.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { cardBodies, itemRows, layoutRows } from "../src/model/print-content.js";

const kid = (uid, string, children = [], extra = {}) => ({ ":block/uid": uid, ":block/string": string, ":block/order": 0, ":block/children": children, ...extra });
const order = (list) => list.map((c, i) => ({ ...c, ":block/order": i }));
const card = (uid, string, props, children = []) => ({ ":block/uid": uid, ":block/string": string, ":block/order": 0, ":block/children": order(children), ":block/props": { plexus: { x: 0, y: 0, w: 260, h: 200, ...props } } });
const boardOf = (...cards) => buildBoard({ ":block/uid": "b1", ":block/string": "{{[[diagram]]}}", ":block/props": { plexus: { v: 2 } }, ":block/children": order(cards) });

const svgOf = async (board, read = {}) => {
  const bodies = await cardBodies(board.items.values(), read);
  return boardToSvg(board, worldRects(board), { bodies });
};

test("a card with three children prints all three lines, a folded one only its own text", async () => {
  const kids = [kid("k1", "first child"), kid("k2", "second **bold** child"), kid("k3", "third [[Page Name]] child")];
  const open = await svgOf(boardOf(card("c1", "parent card", { kids: true }, kids)));
  for (const text of ["parent card", "first child", "second", "bold", "third Page Name child"]) assert.ok(open.includes(text), text);
  assert.match(open, /<tspan[^>]*font-weight="700"[^>]*>bold<\/tspan>/);
  assert.ok(!open.includes("**") && !open.includes("[["));
  const folded = await svgOf(boardOf(card("c1", "parent card", {}, kids)));
  assert.ok(folded.includes("parent card") && !folded.includes("first child"));
});

test("a closed child hides its own children; block refs print as their text", async () => {
  const kids = [kid("k1", "closed row", [kid("g1", "hidden grandchild")], { ":block/open": false }), kid("k2", "see ((abcdefghi))")];
  const svg = await svgOf(boardOf(card("c1", "p", { kids: true }, kids)), { blockText: (uid) => (uid === "abcdefghi" ? "the source line" : null) });
  assert.ok(svg.includes("closed row") && svg.includes("see the source line"));
  assert.ok(!svg.includes("hidden grandchild"));
});

test("a long card is cut at its height with an ellipsis", async () => {
  const kids = Array.from({ length: 9 }, (_, i) => kid(`k${i}`, `row number ${i}`));
  const svg = await svgOf(boardOf(card("c1", "tall", { kids: true, h: 70 }, kids)));
  assert.ok(svg.includes("row number 0"));
  assert.ok(!svg.includes("row number 5"));
  assert.match(svg, /…<\/tspan>/);
});

test("wrapping stays inside the card and is deterministic", () => {
  const body = { rows: [{ text: "alpha beta gamma delta epsilon zeta eta theta iota kappa", depth: 0 }, { text: "x".repeat(60), depth: 0 }], more: false };
  const lines = layoutRows(body, { w: 90, h: 400 }, { size: 14 });
  assert.ok(lines.length > 5);
  assert.deepEqual(layoutRows(body, { w: 90, h: 400 }, { size: 14 }), lines);
  for (const line of lines) assert.ok(line.runs.map((r) => r.text).join("").length <= 17);
});

test("a block card reads the referenced block and, unfolded, its children; a page card reads its outline", async () => {
  const pullTree = () => [{ uid: "t1", string: "under the ref", open: true, children: [] }];
  const ref = await itemRows({ type: "card", kind: "block", kids: true, target: { uid: "r1" } }, { blockText: () => "referenced text", pullTree });
  assert.deepEqual(ref.rows.map((r) => r.text), ["referenced text", "under the ref"]);
  const page = await itemRows({ type: "card", kind: "page", title: "My Page", target: { title: "My Page" } }, { pageOutline: () => ({ blocks: [{ uid: "p1", string: "page line" }] }) });
  assert.deepEqual(page.rows.map((r) => r.text), ["My Page", "page line"]);
});

test("without bodies the picture is what it was", () => {
  const board = boardOf(card("c1", "parent card", { kids: true }, [kid("k1", "first child")]));
  const rects = worldRects(board);
  assert.equal(boardToSvg(board, rects), boardToSvg(board, rects, { bodies: null }));
  assert.ok(!boardToSvg(board, rects).includes("first child"));
});
