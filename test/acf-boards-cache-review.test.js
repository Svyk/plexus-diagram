// ACF: two fixes from the API-C review. A boardsWith answer depends on the index's board set as well as on the
// target's referrers; a failed read of the bracketless boards keeps them in the list.
import test from "node:test";
import assert from "node:assert/strict";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { BOARDS_ROW_PULL, createHost } from "../src/host/roam.js";
import { createPublicApi } from "../src/model/public-api.js";
import { BOARDS_SYNC_RESCAN_MS, createBoardsIndex } from "../src/model/boards-index.js";

const V2 = { plexus: { v: 2 } };

function setup() {
  const clock = { t: 1_000_000 };
  const fake = createFakeRoam({ pullMany: true });
  fake.boardQueries();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g", now: () => clock.t });
  const adapter = { graphName: () => "g", q: (...a) => host.q(...a), pullBoard: (u) => host.pullBoard(u) };
  const api = createPublicApi({ host: { ...adapter, listBoards: (o) => host.listBoards(o), targetRefs: (u) => host.targetRefs(u), boardPageUids: () => host.boardPageUids() } });
  const old = createPublicApi({ host: { ...adapter, listBoards: (o) => host.listBoardsScan(o) } });
  return { clock, fake, host, api, old };
}

test("ACF-1: boardsWith drops a cached [] once the index finds a board that refers to the target", () => {
  const t = setup();
  t.fake.seedPage({ title: "diagram", uid: "diagramPg" });
  t.fake.seedPage({ title: "Lone", uid: "lonePage1", children: [{ uid: "loneBlk01", string: "a thought" }] });
  t.host.listBoards();
  // Another window makes a bracketless enhanced board whose card refers to the target; nothing is written on "Lone".
  t.fake.seedPage({ title: "Elsewhere", uid: "elsePage1", children: [
    { uid: "elseBare1", string: "{{diagram ((loneBlk01))}}", props: V2, children: [
      { uid: "elseCard1", string: "((loneBlk01))", props: { plexus: { x: 0, y: 0, w: 200, h: 100 } } },
    ] },
  ] });
  assert.deepEqual(t.api.boardsWith("loneBlk01"), [], "before the scan the index does not know the board");
  t.clock.t += BOARDS_SYNC_RESCAN_MS;
  assert.ok(t.host.listBoards().some((r) => r.uid === "elseBare1"), "the scan adds the board to the index");
  assert.deepEqual(t.api.boardsWith("loneBlk01"), t.old.boardsWith("loneBlk01"));
  assert.deepEqual(t.api.boardsWith("loneBlk01").map((b) => b.uid), ["elseBare1"]);
});

test("ACF-2: a rowsOf that throws once keeps the bracketless boards, and the next call reads them again", () => {
  const row = (uid, pageUid, pageTitle) => ({ uid, string: "{{diagram}}", edited: 1, pageUid, pageTitle, pageTime: 1, pageNonce: 1 });
  const bare = [row("bareBrd01", "pageAaaa1", "Alder"), row("bareBrd02", "pageBbbb1", "Birch")];
  let fail = false;
  let rowsCalls = 0;
  const index = createBoardsIndex({
    now: () => 1_000_000,
    reads: {
      refRows: () => [],
      rowsOf: (uids) => {
        rowsCalls += 1;
        if (fail) { fail = false; throw new Error("pull_many failed"); }
        return bare.filter((r) => uids.includes(r.uid));
      },
      meta: (cand) => ({ uid: cand.uid, title: "Untitled board", pageTitle: cand.pageTitle, pageUid: cand.pageUid, count: 0, cards: 0, boards: 0, edited: 1 }),
      scanNow: () => ["bareBrd01", "bareBrd02"],
    },
  });
  const before = index.list();
  assert.deepEqual(before.map((r) => r.uid), ["bareBrd01", "bareBrd02"]);
  fail = true;
  assert.deepEqual(index.list(), before, "the failed read leaves the list as it was");
  assert.equal(index.extras(), 2, "both uids are still checked");
  const calls = rowsCalls;
  assert.deepEqual(index.list(), before);
  assert.equal(rowsCalls, calls + 1, "the next call reads them again");
  bare.pop();
  assert.deepEqual(index.list().map((r) => r.uid), ["bareBrd01"], "a later good read still drops a deleted board");
});

test("ACF-2: in the host, a pull_many that throws once does not drop the bracketless boards", () => {
  const t = setup();
  t.fake.seedPage({ title: "diagram", uid: "diagramPg" });
  t.fake.seedPage({ title: "Alder Notes", uid: "alderPg01", children: [
    { uid: "alderBare", string: "{{diagram}}", props: V2, children: [
      { uid: "alderCrd1", string: "bark", props: { plexus: { x: 0, y: 0, w: 200, h: 100 } } },
    ] },
    { uid: "alderLink", string: "{{[[diagram]]:Linked}}", props: V2 },
  ] });
  const before = t.host.listBoards();
  assert.deepEqual(before.map((r) => r.uid).sort(), ["alderBare", "alderLink"]);
  const many = t.fake.api.data.pull_many;
  let failOnce = true;
  t.fake.api.data.pull_many = (pattern, entities) => {
    if (failOnce && String(pattern) === BOARDS_ROW_PULL) { failOnce = false; throw new Error("pull_many failed"); }
    return many(pattern, entities);
  };
  assert.deepEqual(t.host.listBoards(), before, "unchanged on the failed call");
  assert.equal(failOnce, false, "the failing read ran");
  assert.deepEqual(t.host.listBoards(), t.host.listBoardsScan(), "correct on the next call");
  assert.deepEqual(t.api.boardsOn("alderPg01"), t.old.boardsOn("alderPg01"));
});
