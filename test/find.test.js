import assert from "node:assert/strict";
import test from "node:test";
import { buildBoard } from "../src/model/board.js";
import { createHayIndex, extractItemImageKeys, findOnBoard } from "../src/model/find.js";

function block(uid, string, plexus, order, children = []) {
  return {
    ":block/uid": uid,
    ":block/string": string,
    ":block/order": order,
    ":block/props": plexus ? { ":plexus": plexus } : {},
    ":block/children": children,
  };
}

function sample() {
  return buildBoard({
    ":block/uid": "board0001",
    ":block/string": "{{[[diagram]]:Test}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      block("cardAAAA1", "Alpha", { ":x": 0, ":y": 0, ":w": 200, ":h": 80 }, 0, [
        { ":block/uid": "kidAAAA01", ":block/string": "child pebble", ":block/order": 0 },
      ]),
      block("sectCCCC3", "Evidence", { ":type": "section", ":x": 0, ":y": 200, ":w": 400, ":h": 200 }, 1),
      block("edgesEEE5", "Connections", { ":type": "edges" }, 2, [
        block("edgeFFFF6", "((cardAAAA1)) → causes → [[Evidence]]", { ":type": "edge", ":from": "cardAAAA1", ":to": "sectCCCC3" }, 0),
      ]),
    ],
  });
}

test("findOnBoard matches card text, a child line, a section title, and an edge label", () => {
  const board = sample();
  assert.deepEqual(findOnBoard(board, "pebble").map((h) => h.uid), ["cardAAAA1"]);
  const evidence = findOnBoard(board, "evidence");
  assert.ok(evidence.some((h) => h.uid === "sectCCCC3" && h.kind === "section"));
  const edge = findOnBoard(board, "causes");
  assert.equal(edge.length, 1);
  assert.equal(edge[0].kind, "edge");
  assert.equal(edge[0].uid, "edgeFFFF6");
  assert.equal(edge[0].focus, "cardAAAA1");
  assert.equal(findOnBoard(board, "   ").length, 0);
  assert.equal(findOnBoard(null, "alpha").length, 0);
});

test("findOnBoard searches one nested board and focuses the card on this board", () => {
  const board = sample();
  const child = buildBoard({
    ":block/uid": "nest0001",
    ":block/string": "{{[[diagram]]:Inner}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      block("deepCARD1", "nested quartz", { ":x": 0, ":y": 0, ":w": 200, ":h": 80 }, 0),
    ],
  });
  const deeper = buildBoard({
    ":block/uid": "deep0001",
    ":block/string": "{{[[diagram]]:Deep}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      block("secret001", "hidden garnet", { ":x": 0, ":y": 0, ":w": 80, ":h": 40 }, 0),
    ],
  });
  const oneLevel = findOnBoard(board, "quartz", [{ parentUid: "nestCARD9", board: child }]);
  assert.deepEqual(oneLevel.map((h) => [h.uid, h.focus, h.kind]), [["deepCARD1", "nestCARD9", "nested"]]);
  const stopped = findOnBoard(board, "garnet", [{ parentUid: "nestCARD9", board: child }]);
  assert.equal(stopped.length, 0);
  const tooDeep = findOnBoard(child, "garnet", [{ parentUid: "deepCARD1", board: deeper }]);
  assert.equal(tooDeep[0].focus, "deepCARD1");
});

test("WO-11 Item 5: findOnBoard and createHayIndex find picture text on image, ref, and figure cards; refreshImages updates after text is learned", () => {
  const board = buildBoard({
    ":block/uid": "boardIMG1",
    ":block/string": "{{[[diagram]]:Pictures}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      block("imgCard01", "![plot](https://x.test/plot.png)", { ":x": 0, ":y": 0, ":w": 200, ":h": 150 }, 0),
      block("refCard02", "((srcBlk01))", { ":x": 240, ":y": 0, ":w": 200, ":h": 150 }, 1),
      block("figCard03", "![Figure 1](https://x.test/fig1.png) Caption text", { ":x": 480, ":y": 0, ":w": 200, ":h": 150 }, 2),
      block("plain0004", "Plain note without record", { ":x": 0, ":y": 200, ":w": 200, ":h": 80 }, 3),
    ],
  });
  const nestedChild = buildBoard({
    ":block/uid": "nestIMG1",
    ":block/string": "{{[[diagram]]:NestedPics}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      block("nestPic01", "![Nested](https://x.test/nested.png)", { ":x": 0, ":y": 0, ":w": 200, ":h": 150 }, 0),
    ],
  });
  const nested = [{ parentUid: "plain0004", board: nestedChild }];
  const resolve = (uid) => (uid === "srcBlk01" ? "![refpic](https://x.test/ref.png)" : null);
  const records = new Map([
    ["https://x.test/plot.png", { text: "CUSUM upper control limit" }],
    ["https://x.test/fig1.png", { text: "Shewhart sigma band" }],
  ]);
  const imageText = (item, resolved, resFn, preKeys) => {
    const keys = Array.isArray(preKeys) ? preKeys : extractItemImageKeys(item, resolved, resFn);
    return keys.map((k) => records.get(k)?.text || "").filter(Boolean).join("\n");
  };

  // Direct findOnBoard matches image card and figure card by OCR text; card without record is unaffected.
  assert.deepEqual(findOnBoard(board, "cusum", nested, resolve, imageText).map((h) => h.uid), ["imgCard01"]);
  assert.deepEqual(findOnBoard(board, "shewhart", nested, resolve, imageText).map((h) => h.uid), ["figCard03"]);
  assert.deepEqual(findOnBoard(board, "plain note", nested, resolve, imageText).map((h) => h.uid), ["plain0004"]);

  // createHayIndex builds initial hay, then learns OCR text for refCard02 and nested board picture and refreshes.
  const hay = createHayIndex({ resolve, imageText });
  hay.note(board, nested);
  while (!hay.step()) { /* finish slices */ }
  assert.deepEqual(hay.find(board, "cusum").map((h) => h.uid), ["imgCard01"]);
  assert.deepEqual(hay.find(board, "viscosity"), []);
  assert.deepEqual(hay.find(board, "nestedocr"), []);
  const buildsBefore = hay.stats().hayBuilds;

  // Image index learns OCR text for the referenced picture block and the nested picture.
  records.set("https://x.test/ref.png", { text: "viscosity profile at 25C" });
  records.set("https://x.test/nested.png", { text: "nestedocr label" });
  hay.refreshImages(board);
  assert.equal(hay.stats().hayBuilds, buildsBefore + 2, "only the cards whose picture text changed rebuild");
  assert.deepEqual(hay.find(board, "viscosity").map((h) => h.uid), ["refCard02"]);
  assert.deepEqual(hay.find(board, "nestedocr").map((h) => [h.uid, h.focus, h.kind]), [["nestPic01", "plain0004", "nested"]]);

  // Calling refreshImages again with no new text rebuilds nothing.
  hay.refreshImages(board);
  assert.equal(hay.stats().hayBuilds, buildsBefore + 2);
});

test("WO-14 S4 (MF6.3): refreshImages does zero work on picture-free boards, refreshes nested board picture OCR, and caches highlight ref resolves", () => {
  // 1. Picture-free board: refreshImages does zero imageText calls and zero hayBuilds.
  const plainBoard = buildBoard({
    ":block/uid": "boardPLAIN",
    ":block/string": "{{[[diagram]]:Plain}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": Array.from({ length: 50 }, (_, i) => block(`p-${i}`, `Plain note ${i}`, { ":x": i * 10, ":y": 0, ":w": 120, ":h": 60 }, i)),
  });
  let imageTextCalls = 0;
  const hayPlain = createHayIndex({
    resolve: () => null,
    imageText: () => { imageTextCalls += 1; return ""; },
  });
  hayPlain.note(plainBoard, []);
  assert.equal(hayPlain.step(), true);
  assert.equal(imageTextCalls, 0, "picture-free cards never invoke imageText");
  const plainBuilds = hayPlain.stats().hayBuilds;
  assert.equal(hayPlain.refreshImages(plainBoard), false);
  assert.equal(imageTextCalls, 0, "refreshImages on picture-free board invokes imageText 0 times");
  assert.equal(hayPlain.stats().hayBuilds, plainBuilds);

  // 2. Nested board with picture + highlight image card lacking highlight.text: refreshImages updates nestHay and caches resolve.
  const child = buildBoard({
    ":block/uid": "childPIC1",
    ":block/string": "{{[[diagram]]:NestedPics}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      block("nestPic1", "![Chart](https://nest.test/c1.png)", { ":x": 0, ":y": 0, ":w": 200, ":h": 150 }, 0),
      block("nestTxt2", "Ordinary nested note", { ":x": 220, ":y": 0, ":w": 200, ":h": 80 }, 1),
    ],
  });
  const parent = buildBoard({
    ":block/uid": "parentPIC",
    ":block/string": "{{[[diagram]]:ParentPics}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      block("nestCard", "((childPIC1))", { ":x": 0, ":y": 0, ":w": 200, ":h": 150 }, 0),
    ],
  });
  // Add a highlight image card lacking highlight.text onto parent.
  parent.items.set("hlImg1", {
    uid: "hlImg1",
    kind: "highlight",
    string: "((hlSrc1))",
    target: { uid: "hlSrc1" },
    highlight: { image: true },
  });

  let resolveCount = 0;
  const resolve = (uid) => {
    resolveCount += 1;
    if (uid === "hlSrc1") return "![HL](https://hl.test/h1.png)";
    return null;
  };
  const recs = new Map();
  let picLookups = 0;
  const imageText = (_item, _resolved, _resFn, preKeys) => {
    picLookups += 1;
    return (preKeys || []).map((k) => recs.get(k)?.text || "").filter(Boolean).join("\n");
  };

  const hay = createHayIndex({ resolve, imageText });
  hay.note(parent, [{ parentUid: "nestCard", board: child }]);
  while (!hay.step()) { /* finish slices */ }
  assert.equal(hay.find(parent, "enzyme").length, 0);
  assert.equal(hay.find(parent, "calibration").length, 0);
  const resolvesAfterBuild = resolveCount;
  picLookups = 0;

  // OCR lands for both the nested picture and the highlight image.
  recs.set("https://nest.test/c1.png", { text: "enzyme rate curve" });
  recs.set("https://hl.test/h1.png", { text: "calibration drift" });
  assert.equal(hay.refreshImages(parent), true);
  assert.equal(resolveCount, resolvesAfterBuild, "highlight image refresh does not re-call uncached resolve");
  assert.equal(picLookups, 2, "refreshImages only checks the 2 picture-bearing items (not plain nested notes)");
  assert.deepEqual(hay.find(parent, "enzyme").map((h) => [h.uid, h.focus, h.kind]), [["nestPic1", "nestCard", "nested"]]);
  assert.deepEqual(hay.find(parent, "calibration").map((h) => h.uid), ["hlImg1"]);
});
