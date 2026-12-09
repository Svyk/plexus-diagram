// R7 X1: picture exports carry the board's tone and grid (X1-a), draw arrows under cards and show a mind node's block
// ref text (X1-b). Boards are made up.
import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { boardToSvg, resolveBlockRefs } from "../src/model/export.js";

const blk = (uid, order, string, plexus, extra = {}) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": order,
  ...(plexus ? { ":block/props": { ":plexus": Object.fromEntries(Object.entries(plexus).map(([k, v]) => [`:${k}`, v])) } } : {}),
  ...extra,
});

// A card at (24, 48), a section with a card inside, an arrow from the outside card into the section with a label.
function board() {
  return buildBoard({
    ":block/uid": "board0001",
    ":block/string": "{{[[diagram]]:Made up}}",
    ":block/children": [
      blk("cardA", 0, "Outside card", { x: 24, y: 48, w: 200, h: 100 }),
      blk("sect1", 1, "Shelf", { type: "section", x: 400, y: 0, w: 400, h: 300, color: "green" }, {
        ":block/children": [blk("cardB", 0, "Inside card", { x: 40, y: 80, w: 200, h: 100 })],
      }),
      blk("cont", 2, "Connections", { type: "edges" }, {
        ":block/children": [blk("e1", 0, "((cardA)) → why → ((cardB))", { type: "edge", from: "cardA", to: "cardB", label: "why" })],
      }),
    ],
  });
}

test("X1-b arrows and their labels draw under cards and over sections, as on screen", () => {
  const b = board();
  const svg = boardToSvg(b, worldRects(b));
  const section = svg.indexOf(">Shelf<");
  const arrow = svg.search(/<path d="M[^"]*" fill="none" stroke="#6b7a8a"/);
  const label = svg.indexOf(">why<");
  const outside = svg.indexOf(">Outside card<");
  const inside = svg.indexOf(">Inside card<");
  assert.ok(section > 0 && arrow > 0 && label > 0 && outside > 0 && inside > 0);
  assert.ok(section < arrow, "the section is under the arrow");
  assert.ok(arrow < label, "the label is over its arrow");
  assert.ok(label < outside && label < inside, "both cards, the one in the section too, are over the arrow and its label");
});

test("X1-b a mind map node that holds a block ref shows the referenced text", () => {
  const b = buildBoard({
    ":block/uid": "board0001",
    ":block/string": "{{[[diagram]]:Made up}}",
    ":block/children": [
      blk("mm", 0, "Plan", { x: 0, y: 0, mind: {} }, {
        ":block/children": [
          blk("k1", 0, "((refUid001))", null),
          blk("k2", 1, "see ((refUid002)) and [alias](((refUid001)))", null),
        ],
      }),
    ],
  });
  const strings = { refUid001: "Water the plants", refUid002: "**Buy** soil ((refUid003))", refUid003: "today" };
  const svg = boardToSvg(b, worldRects(b), { blockText: (uid) => strings[uid] ?? null });
  assert.ok(svg.includes("Water the plants"), "a node that is only a ref shows the referenced block");
  const words = svg.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.ok(words.includes("see Buy soil today and alias"), "refs inside text resolve two deep, markup goes, an alias keeps its label");
  assert.ok(!svg.includes("(("), "no raw ref left");
  assert.equal(resolveBlockRefs("((x1)) ((nope))", (u) => (u === "x1" ? "one" : null)), "one ((nope))");
});
