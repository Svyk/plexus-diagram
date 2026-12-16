// API-C: listBoards, boardsOn and boardsWith served from a checked index. Every answer is compared with the old
// whole-graph read (host.listBoardsScan and the ref query) on the same made-up graph.
import test from "node:test";
import assert from "node:assert/strict";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { BOARD_META_PATTERN, BOARDS_CHECK_PULL, BOARDS_ROW_PULL, createHost, TARGET_REFS_PULL } from "../src/host/roam.js";
import { createPublicApi } from "../src/model/public-api.js";
import { BOARDS_RESCAN_MS, BOARDS_SYNC_RESCAN_MS, createBoardsIndex, createTargetCache, createThumbnailCache } from "../src/model/boards-index.js";

const V2 = { plexus: { v: 2 } };
const at = (x, y) => ({ plexus: { x, y, w: 200, h: 100 } });

function counted(fake) {
  const n = { q: 0, scan: 0, refq: 0, check: 0, rows: 0, meta: 0, target: 0, board: 0 };
  const d = fake.api.data;
  const kind = (pattern) => {
    const p = String(pattern);
    if (p === BOARDS_CHECK_PULL) return "check";
    if (p === BOARDS_ROW_PULL) return "rows";
    if (p === BOARD_META_PATTERN) return "meta";
    if (p === TARGET_REFS_PULL) return "target";
    return "board";
  };
  const q = d.q;
  const onQ = (...args) => {
    n.q += 1;
    if (String(args[0]).includes("?u ?s ?pt ?pu")) n.scan += 1;
    if (String(args[0]).includes("?board ?page ?card")) n.refq += 1;
    return q(...args);
  };
  d.q = onQ;
  d.fast = { q: onQ };
  const pull = d.pull;
  d.pull = (pattern, entity) => { n[kind(pattern)] += 1; return pull(pattern, entity); };
  const many = d.pull_many;
  if (many) d.pull_many = (pattern, entities) => { n[kind(pattern)] += 1; return many(pattern, entities); };
  n.reset = () => { for (const k of Object.keys(n)) if (typeof n[k] === "number") n[k] = 0; };
  return n;
}

function setup({ clock = { t: 1_000_000 } } = {}) {
  const fake = createFakeRoam({ pullMany: true });
  fake.boardQueries();
  const n = counted(fake);
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g", now: () => clock.t });
  const adapter = {
    graphName: () => "g",
    q: (...a) => host.q(...a),
    pullBoard: (uid) => host.pullBoard(uid),
  };
  const fresh = createPublicApi({ host: { ...adapter, listBoards: (o) => host.listBoards(o), targetRefs: (u) => host.targetRefs(u), boardPageUids: () => host.boardPageUids() } });
  const old = createPublicApi({ host: { ...adapter, listBoards: (o) => host.listBoardsScan(o) } });
  return { fake, host, n, clock, api: fresh, old };
}

// Two pages, three boards, one bracketless ref board, a native diagram, a prose ref to [[diagram]].
function seedGraph(fake) {
  fake.seedPage({ title: "diagram", uid: "diagramPg" });
  const tea = fake.seedPage({ title: "Tea Notes", uid: "teaPage01", children: [
    { uid: "teaBoard1", string: "{{[[diagram]]:Leaves}}", props: V2, children: [
      { uid: "teaCard01", string: "steeping times", props: at(0, 0) },
      { uid: "teaCard02", string: "((brgBlk001))", props: at(300, 0) },
      { uid: "teaSect01", string: "Greens", props: { plexus: { type: "section", x: 0, y: 200, w: 600, h: 300 } }, children: [
        { uid: "teaCard03", string: "sencha", props: at(10, 10) },
      ] },
      { uid: "teaEdges1", string: "Connections", props: { plexus: { type: "edges" } } },
    ] },
    { uid: "teaNative", string: "{{[[diagram]]}}" },
    { uid: "teaProse1", string: "a [[diagram]] of the pot" },
  ] });
  const brg = fake.seedPage({ title: "Bridge Notes", uid: "brgPage01", children: [
    { uid: "brgBlk001", string: "arches carry load in compression" },
    { uid: "brgBoard1", string: "{{[[diagram]]:Spans}}", props: V2, children: [
      { uid: "brgCard01", string: "beam", props: at(0, 0) },
      { uid: "brgInner1", string: "{{[[diagram]]:Trusses}}", props: { plexus: { v: 2, x: 300, y: 0, w: 300, h: 200 } }, children: [
        { uid: "brgCard02", string: "warren truss", props: at(0, 0) },
      ] },
    ] },
    { uid: "brgRefBrd", string: "{{diagram ((brgBlk001))}}", props: V2, children: [
      { uid: "brgCard03", string: "suspension", props: at(0, 0) },
    ] },
  ] });
  fake.seedPage({ title: "Kettle Notes", uid: "ktlPage01", children: [
    { uid: "ktlBlk001", string: "kettle mentions ((brgBlk001)) off any board" },
  ] });
  return { tea, brg };
}

const same = (t, label) => {
  assert.deepEqual(t.host.listBoards(), t.host.listBoardsScan(), `${label}: listBoards`);
  for (const page of ["teaPage01", "brgPage01", "ktlPage01", "nowhere01"]) {
    assert.deepEqual(t.api.boardsOn(page), t.old.boardsOn(page), `${label}: boardsOn ${page}`);
  }
  for (const target of ["brgBlk001", "brgPage01", "teaCard01", "ktlPage01"]) {
    assert.deepEqual(t.api.boardsWith(target), t.old.boardsWith(target), `${label}: boardsWith ${target}`);
  }
  assert.deepEqual(t.api.listBoards(), t.old.listBoards(), `${label}: public listBoards`);
};

test("API-C: warm calls read one check and pull no board", () => {
  const t = setup();
  seedGraph(t.fake);
  const first = t.host.listBoards();
  assert.equal(first.length, 4);
  assert.equal(t.n.scan, 1, "the first call runs the old string scan once");
  t.n.reset();
  for (let i = 0; i < 5; i += 1) t.host.listBoards();
  t.api.boardsOn("teaPage01");
  assert.equal(t.n.check, 6, "one check per call; boardsOn is one listBoards");
  assert.equal(t.n.rows, 6, "the one ref board that does not ref [[diagram]] is checked by uid");
  assert.equal(t.n.meta, 0);
  assert.equal(t.n.board, 0);
  assert.equal(t.n.q, 0);
});

test("API-C: a card added to one board pulls again only the diagram blocks on that board's page", async () => {
  const t = setup();
  seedGraph(t.fake);
  t.host.listBoards();
  t.n.reset();
  await t.fake.api.data.block.create({ location: { "parent-uid": "teaBoard1", order: "last" }, block: { uid: "teaCard04", string: "oolong", props: at(600, 0) } });
  const rows = t.host.listBoards();
  assert.equal(t.n.meta, 1, "the board only (API-D: the native diagram beside it is told apart by its props); none on the other page");
  assert.equal(rows.find((r) => r.uid === "teaBoard1").cards, 4);
  t.n.reset();
  await t.fake.api.data.block.update({ block: { uid: "brgRefBrd", string: "{{diagram ((brgBlk001))}} " } });
  t.host.listBoards();
  assert.equal(t.n.meta, 3, "the three diagram blocks on the bridge page");
  assert.deepEqual(rows, t.host.listBoardsScan());
});

test("API-C: same answers as the old reads on made-up graphs", async (s) => {
  await s.test("empty graph", () => { const t = setup(); same(t, "empty"); });
  await s.test("no diagram page, a bracketless board only", () => {
    const t = setup();
    t.fake.seedPage({ title: "Loose Notes", uid: "loosePg01", children: [
      { uid: "bareBrd01", string: "{{diagram}}", props: V2, children: [{ uid: "bareCrd01", string: "pebble", props: at(0, 0) }] },
    ] });
    same(t, "no diagram page");
    assert.equal(t.host.listBoards().length, 1);
  });
  await s.test("seeded graph", () => { const t = setup(); seedGraph(t.fake); same(t, "seeded"); });
  await s.test("boards on daily pages", () => {
    const t = setup();
    for (const [uid, day] of [["12-01-2026", "December 1st, 2026"], ["12-02-2026", "December 2nd, 2026"]]) {
      t.fake.seedPage({ title: day, uid, children: [{ uid: `d${uid.replace(/-/g, "")}`, string: `{{[[diagram]]:Day ${uid}}}`, props: V2, children: [{ uid: `c${uid.replace(/-/g, "")}`, string: "walk", props: at(0, 0) }] }] });
    }
    same(t, "daily");
    assert.equal(t.host.listBoards().length, 2);
  });
  await s.test("more boards than the limit", () => {
    const t = setup();
    const kids = Array.from({ length: 205 }, (_, i) => ({ uid: `many${String(i).padStart(5, "0")}`, string: `{{[[diagram]]:Board ${String(i).padStart(3, "0")}}}`, props: V2 }));
    t.fake.seedPage({ title: "Many Boards", uid: "manyPage1", children: kids });
    assert.equal(t.host.listBoards().length, 200);
    assert.deepEqual(t.host.listBoards(), t.host.listBoardsScan());
    assert.deepEqual(t.host.listBoards({ limit: 3 }), t.host.listBoardsScan({ limit: 3 }));
    assert.deepEqual(t.host.listBoards({ limit: 500 }).length, 205);
    assert.deepEqual(t.api.listBoards({ page: "many" }), t.old.listBoards({ page: "many" }));
  });
});

test("API-C: ties on page and title go by uid", () => {
  const t = setup();
  t.fake.seedPage({ title: "Twins", uid: "twinPage1", children: [
    { uid: "zzTwin001", string: "{{[[diagram]]}}", props: V2 },
    { uid: "aaTwin001", string: "{{[[diagram]]}}", props: V2 },
  ] });
  assert.deepEqual(t.host.listBoards().map((r) => r.uid), ["aaTwin001", "zzTwin001"]);
});

// Each G4 case: one write, then the next call returns what the old read returns now.
const G4 = {
  "board made": (d) => d.block.create({ location: { "parent-uid": "ktlPage01", order: "last" }, block: { uid: "ktlBoard1", string: "{{[[diagram]]:Steam}}", props: V2 } }),
  "board deleted": (d) => d.block.delete({ block: { uid: "teaBoard1" } }),
  "board renamed": (d) => d.block.update({ block: { uid: "teaBoard1", string: "{{[[diagram]]:Infusions}}" } }),
  "board moved to another page": (d) => d.block.move({ location: { "parent-uid": "ktlPage01", order: "last" }, block: { uid: "teaBoard1" } }),
  "board enhanced": (d) => d.block.update({ block: { uid: "teaNative", props: V2 } }),
  "board restored to native": (d) => d.block.update({ block: { uid: "teaBoard1", props: { plexus: { native: true } } } }),
  "page renamed": (d) => d.page.update({ page: { uid: "teaPage01", title: "Herbal Notes" } }),
  "card added": (d) => d.block.create({ location: { "parent-uid": "brgBoard1", order: "last" }, block: { string: "cantilever", props: at(0, 300) } }),
  "card added in a section": (d) => d.block.create({ location: { "parent-uid": "teaSect01", order: "last" }, block: { string: "matcha", props: at(0, 120) } }),
  "card removed": (d) => d.block.delete({ block: { uid: "brgCard01" } }),
  "nested board added": (d) => d.block.create({ location: { "parent-uid": "brgBoard1", order: "last" }, block: { uid: "brgInner2", string: "{{[[diagram]]:Piers}}", props: V2 } }),
  "target referenced on a board": (d) => d.block.create({ location: { "parent-uid": "teaBoard1", order: "last" }, block: { string: "see ((teaCard01)) and [[Kettle Notes]]", props: at(0, 600) } }),
  "reference removed": (d) => d.block.update({ block: { uid: "teaCard02", string: "plain text now" } }),
  "referring block moved off the board": (d) => d.block.move({ location: { "parent-uid": "teaPage01", order: "last" }, block: { uid: "teaCard02" } }),
  "referring block moved onto a board": (d) => d.block.move({ location: { "parent-uid": "brgBoard1", order: "last" }, block: { uid: "ktlBlk001" } }),
  "ref board deleted": (d) => d.block.delete({ block: { uid: "brgRefBrd" } }),
};
for (const [name, write] of Object.entries(G4)) {
  test(`API-C G4: ${name}`, async () => {
    const t = setup();
    seedGraph(t.fake);
    same(t, `${name} before`);
    const before = JSON.stringify([t.host.listBoards(), t.api.boardsWith("brgBlk001"), t.api.boardsWith("teaCard01"), t.api.boardsWith("ktlPage01")]);
    await write(t.fake.api.data);
    same(t, name);
    const after = JSON.stringify([t.host.listBoards(), t.api.boardsWith("brgBlk001"), t.api.boardsWith("teaCard01"), t.api.boardsWith("ktlPage01")]);
    assert.notEqual(after, before, "the write changed an answer");
  });
}

test("API-C: a bracketless board this host writes is listed on the next call", async () => {
  const t = setup();
  seedGraph(t.fake);
  t.host.listBoards();
  await t.host.createBlock({ parentUid: "ktlPage01", uid: "ktlBare01", string: "{{diagram}}", props: V2 });
  assert.ok(t.host.listBoards().some((r) => r.uid === "ktlBare01"));
  same(t, "own bracketless write");
});

test("API-C: a bracketless board written elsewhere is found by the next scan (main-thread scan past its age)", async () => {
  const t = setup();
  seedGraph(t.fake);
  t.host.listBoards();
  t.fake.seedPage({ title: "Elsewhere", uid: "elsePage1", children: [{ uid: "elseBare1", string: "{{diagram}}", props: V2 }] });
  assert.ok(!t.host.listBoards().some((r) => r.uid === "elseBare1"), "inside the scan age it is not seen yet");
  t.n.reset();
  t.clock.t += BOARDS_SYNC_RESCAN_MS;
  assert.ok(t.host.listBoards().some((r) => r.uid === "elseBare1"));
  assert.equal(t.n.scan, 1);
});

test("API-C: off the main thread, an aged scan is asked for and its result joins the next call", async () => {
  const t = setup();
  seedGraph(t.fake);
  let backendCalls = 0;
  t.fake.api.data.backend = { q: async (query, pat) => {
    backendCalls += 1;
    const rows = t.fake.api.data.q(query.replace(":find ?u :in", ":find ?u ?s ?pt ?pu :in"), pat.replace("(?i)", "")).map((r) => [r[0]]);
    t.n.scan -= 1;
    t.n.q -= 1;
    return rows;
  } };
  t.host.listBoards();
  t.fake.seedPage({ title: "Elsewhere", uid: "elsePage1", children: [{ uid: "elseBare1", string: "{{diagram}}", props: V2 }] });
  t.clock.t += BOARDS_RESCAN_MS;
  t.n.reset();
  t.host.listBoards();
  assert.equal(t.n.scan, 0, "no main-thread scan");
  assert.equal(backendCalls, 1);
  await new Promise((r) => setImmediate(r));
  assert.ok(t.host.listBoards().some((r) => r.uid === "elseBare1"));
  assert.equal(backendCalls, 1, "the fresh scan is not asked for again");
});

test("API-C: boardsWith answers from memory while nothing that refers to the target moved", () => {
  const t = setup();
  seedGraph(t.fake);
  const first = t.api.boardsWith("brgBlk001");
  assert.deepEqual(first.map((b) => b.uid).sort(), ["teaBoard1"]);
  t.n.reset();
  first[0].title = "changed by a caller";
  const again = t.api.boardsWith("brgBlk001");
  assert.equal(t.n.refq, 0);
  assert.equal(t.n.board, 0);
  assert.equal(t.n.target, 1);
  assert.notEqual(again[0].title, "changed by a caller", "callers get copies");
});

test("API-C: boardsWith skips the ref query when no referrer sits on a page with a board", () => {
  const t = setup();
  seedGraph(t.fake);
  t.n.reset();
  assert.deepEqual(t.api.boardsWith("ktlBlk001"), []);
  assert.deepEqual(t.api.boardsWith("ktlPage01"), []);
  assert.equal(t.n.refq, 0);
});

test("API-C: unload drops the index; the next load starts clean", () => {
  const t = setup();
  seedGraph(t.fake);
  t.host.listBoards();
  t.n.reset();
  t.host.dropBoardsIndex();
  t.host.listBoards();
  assert.equal(t.n.scan, 1, "a new index scans again");
  assert.equal(t.n.meta, 4, "and reads every board again (API-D: the native diagram only by its props)");
});

test("API-C: a dropped index answers nothing and holds nothing", () => {
  const index = createBoardsIndex({ reads: { refRows: () => [], rowsOf: () => [], meta: () => null, scanNow: () => [] } });
  index.note("abc");
  index.list();
  index.drop();
  assert.deepEqual(index.list(), []);
  assert.equal(index.size(), 0);
  assert.equal(index.extras(), 0);
});

test("API-C: the boardsWith cache never grows past its bound", () => {
  const cache = createTargetCache(3);
  for (let i = 0; i < 10; i += 1) cache.set(`t${i}`, "s", []);
  assert.equal(cache.size(), 3);
  assert.equal(cache.get("t0", "s"), undefined);
  assert.deepEqual(cache.get("t9", "s"), []);
  assert.equal(cache.get("t9", "other"), undefined, "a moved signature misses");
});

test("API-C thumbnail: an unchanged board is served from memory with no board pull; a moved stamp draws again", async () => {
  const t = setup();
  seedGraph(t.fake);
  let draws = 0;
  const thumbs = createThumbnailCache({
    stamp: (uid) => t.host.boardStamp(uid),
    draw: (uid, w) => { draws += 1; t.host.pullBoard(uid); return Promise.resolve({ uid, w, n: draws }); },
  });
  const a = await thumbs.get("teaBoard1", 160);
  t.n.reset();
  const b = thumbs.get("teaBoard1", 160);
  assert.equal(await b, a, "the same picture");
  assert.equal(t.n.board, 0, "no board pull");
  assert.equal(draws, 1);
  assert.notEqual(await thumbs.get("teaBoard1", 80), a, "another width is another picture");
  await t.fake.api.data.block.create({ location: { "parent-uid": "teaBoard1", order: "last" }, block: { string: "rooibos", props: at(0, 700) } });
  const c = await thumbs.get("teaBoard1", 160);
  assert.notEqual(c, a, "a card added draws a new picture");
  assert.equal(draws, 3);
  const none = createThumbnailCache({ stamp: () => "s", draw: () => { draws += 1; return Promise.resolve(null); } });
  await none.get("x", 160);
  await none.get("x", 160);
  assert.equal(draws, 5, "a null picture is not kept");
  thumbs.clear();
  assert.equal(thumbs.size(), 0);
});

test("API-C: with an off-thread scan already done, the first call runs no main-thread scan and still lists the ref board", async () => {
  const t = setup();
  seedGraph(t.fake);
  t.fake.api.data.backend = { q: async () => [["brgRefBrd"], ["teaBoard1"]] };
  await t.host.scanDiagramUids();
  t.n.reset();
  const rows = t.host.listBoards();
  assert.equal(t.n.scan, 0);
  assert.ok(rows.some((r) => r.uid === "brgRefBrd"));
  assert.deepEqual(rows, t.host.listBoardsScan());
});
