// Speed Wave 7, F1a-4: the card noter keeps no closed, deleted or only-swept board, and no item object.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createCardCache, createCardNoter } from "../src/model/card-cache.js";

const pageUid = (title) => `pg-${title}`;
const boardOf = (uid, n = 20) => {
  const items = new Map();
  for (let i = 0; i < n; i += 1) items.set(`${uid}-c${i}`, { uid: `${uid}-c${i}`, type: "card", string: `note ${i}`, target: { kind: "block", uid: `t${i}` } });
  return { uid, title: uid, items };
};

test("card noter: 50 noted boards forgotten hold zero entries", () => {
  const cache = createCardCache();
  const noter = createCardNoter({ cache, pageUid });
  const boards = Array.from({ length: 50 }, (_, i) => boardOf(`b${i}`));
  for (const b of boards) noter.note(b, b.title);
  assert.deepEqual(noter.stats(), { boards: 50, entries: 1000 });
  for (const b of boards) noter.forget(b.uid);
  assert.deepEqual(noter.stats(), { boards: 0, entries: 0 });
  assert.equal(cache.cardOn("b3", "t4"), "b3-c4", "forgetting keeps the cache's cards");
});

test("card noter: a swept board (memo false) is written in full and never held", () => {
  const cache = createCardCache();
  const noter = createCardNoter({ cache, pageUid });
  const b = boardOf("swept");
  noter.note(b, "swept", { memo: false });
  assert.deepEqual(noter.stats(), { boards: 0, entries: 0 });
  assert.equal(cache.cardOn("swept", "t3"), "swept-c3");
  noter.note(b, "swept");
  assert.equal(noter.stats().boards, 1);
  noter.note(b, "swept", { memo: false });
  assert.deepEqual(noter.stats(), { boards: 0, entries: 0 }, "a sweep of a board that was shown drops it");
});

test("card noter: the same item object again is passed over, a new object with the same string is checked", () => {
  const cache = createCardCache();
  const noter = createCardNoter({ cache, pageUid });
  const b = boardOf("b", 30);
  noter.note(b, "b");
  const r0 = noter.resolved();
  noter.note({ ...b, items: new Map(b.items) }, "b");
  assert.equal(noter.resolved(), r0);
  const items = new Map(b.items);
  items.set("b-c2", { ...items.get("b-c2") });
  noter.note({ ...b, items }, "b");
  assert.equal(noter.resolved(), r0 + 1);
});

test("feature: the noter is forgotten on drop, unmount and delete, and swept boards are noted with memo off unless shown", () => {
  const src = readFileSync(new URL("../src/feature.js", import.meta.url), "utf8");
  const body = (start, stop) => {
    const i = src.indexOf(start);
    assert.ok(i >= 0, start);
    return src.slice(i, src.indexOf(stop, i + start.length));
  };
  assert.match(body("const dropBoardCards = (uid) => {", "\n  };"), /cardNoter\.forget\(uid\)/);
  assert.match(body("function forgetDeletedBoards(uids) {", "\n  }\n"), /cardNoter\.forget\(uid\)/);
  assert.match(body("function unmount(rec) {", "\n  }\n"), /if \(!still && boardUid\) \{\n\s+cardNoter\.forget\(boardUid\);/);
  assert.match(body("const pullCards = (uid, next) => {", "\n  };"), /noteCards\(board, \{ memo: boardShown\(board\.uid\) \}\)/);
  assert.match(src, /onLiveBoard: \(board\) => noteCards\(board, \{ memo: boardShown\(board\?\.uid\) \}\)/);
});
