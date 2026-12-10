// R7 L1-h fix 5: one answer to "is this on the board" for the library, rebuilt on a new board object, a new item count
// or a new session edit epoch, never walked per entry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

function bigBoard(n = 1500) {
  let walks = 0;
  class CountingMap extends Map { values() { walks += 1; return super.values(); } [Symbol.iterator]() { walks += 1; return super[Symbol.iterator](); } }
  const items = new CountingMap();
  for (let i = 0; i < n; i += 1) items.set(`u${i}`, { uid: `u${i}`, type: "card", string: `[[Page ${i}]]`, target: { kind: "page", title: `Page ${i}` } });
  return { board: { items }, walks: () => walks };
}

test("L1-h 5: fifty entries on a 1,500-item board cost one build of the lookup", async () => {
  const { createBoardLookup } = await import("../src/model/on-board.js");
  const { board, walks } = bigBoard();
  const look = createBoardLookup(() => board, { epoch: () => 0 });
  let found = 0;
  for (let i = 0; i < 50; i += 1) if (look.uidOf(`[[Page ${i * 30}]]`)) found += 1;
  for (let i = 0; i < 50; i += 1) if (look.has(`[[Page ${i * 30}]] `)) found += 1;
  assert.equal(found, 100);
  assert.equal(look.builds(), 1);
  assert.equal(walks(), 1);
  assert.equal(look.uidOf("[[Page 30]]"), "u30");
  assert.equal(look.uidOf("[[Not here]]"), null);
  assert.equal(look.has(""), false);
  assert.equal(look.refs().has("[[Page 7]]"), true);
  assert.equal(look.builds(), 1, "refs() is the same lookup");
});

test("L1-h 5: an in-place edit that adds and removes a ref changes the answer once the epoch moves", async () => {
  const { createBoardLookup } = await import("../src/model/on-board.js");
  const { board } = bigBoard(20);
  board.items.set("t1", { uid: "t1", type: "text", string: "plain note" });
  let epoch = 0;
  const look = createBoardLookup(() => board, { epoch: () => epoch });
  assert.equal(look.has("((abc123xyz))"), false);
  board.items.get("t1").string = "((abc123xyz))";
  epoch += 1;
  assert.equal(look.has("((abc123xyz))"), true, "the ref typed into a card is on the board");
  assert.equal(look.uidOf("((abc123xyz))"), "t1");
  board.items.get("t1").string = "plain again";
  epoch += 1;
  assert.equal(look.has("((abc123xyz))"), false, "erasing it takes it off");
  assert.equal(look.builds(), 3);
  assert.equal(look.has("plain again"), true);
  assert.equal(look.builds(), 3, "no edit, no build");
});

test("L1-h 5: a new board object or a new item count rebuilds; the first item keeps a string", async () => {
  const { createBoardLookup } = await import("../src/model/on-board.js");
  const a = { items: new Map([["x", { uid: "x", string: "[[Same]]", target: { kind: "page", title: "Same" } }], ["y", { uid: "y", string: "[[Same]]", target: { kind: "page", title: "Same" } }]]) };
  let current = a;
  const look = createBoardLookup(() => current);
  assert.equal(look.uidOf("[[Same]]"), "x");
  a.items.set("z", { uid: "z", string: "[[Zed]]", target: { kind: "page", title: "Zed" } });
  assert.equal(look.has("[[Zed]]"), true);
  current = { items: new Map([["q", { uid: "q", string: "[[Q]]", target: { kind: "page", title: "Q" } }]]) };
  assert.equal(look.has("[[Zed]]"), false);
  assert.equal(look.builds(), 3);
  current = null;
  assert.equal(look.has("[[Q]]"), false);
  assert.equal(look.uidOf("[[Q]]"), null);
  assert.equal(look.refs().size, 0);
});

test("L1-h 5: the board view answers every library question from the one lookup", () => {
  const src = read("src/view/board-view.js");
  assert.match(src, /createBoardLookup\(board, \{ epoch: \(\) => session\.editEpoch/);
  assert.equal(src.includes("boardRefsSet"), false, "no second set kept on the board object alone");
  const start = src.indexOf("const itemUidForString");
  const body = src.slice(start, src.indexOf("\n", start));
  assert.equal(body.includes("items.values()"), false, "no walk per entry");
  assert.match(src, /const isOnBoard = onBoardLookup\.has;/);
  assert.match(src, /const boardRefs = \(\) => onBoardLookup\.refs\(\);/);
  const sess = read("src/session.js");
  assert.match(sess, /get editEpoch\(\) \{ return localEpoch; \}/);
});
