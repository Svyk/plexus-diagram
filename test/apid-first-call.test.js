// API-D: the first boards call of a load uses the stored list of diagram blocks that do not ref the "diagram" page,
// reads props before the deep read, and a thumbnail reads only the layout. Same answers as the old reads.
import test from "node:test";
import assert from "node:assert/strict";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { BOARD_META_PATTERN, BOARD_PROPS_PULL, BOARDS_CHECK_PULL, BOARDS_ROW_PULL, createHost, TARGET_REFS_PULL } from "../src/host/roam.js";
import { BARE_STORE_MAX, BOARDS_RESCAN_MS, BOARDS_SYNC_RESCAN_MS, createBoardsIndex, createTargetCache } from "../src/model/boards-index.js";
import { boardBounds, createPublicApi } from "../src/model/public-api.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { BOARD_LAYOUT_PULL, LAYOUT_KIDS_PULL, pngNow } from "../src/model/board-thumb.js";
import { resetSharedBgBudget } from "../src/bg-budget.js";

const V2 = { plexus: { v: 2 } };
const at = (x, y, w = 200, h = 100) => ({ plexus: { x, y, w, h } });
const KEY = "plexus-diagram:bare-diagrams:g";
// Later quiet idle tasks run on timers here; wait for a condition, or a while when nothing should happen.
const tick = () => new Promise((r) => setTimeout(r, 60));
const until = async (fn, ms = 3000) => {
  const end = Date.now() + ms;
  while (!fn() && Date.now() < end) await new Promise((r) => setTimeout(r, 5));
  return fn();
};

function counted(fake) {
  const n = { q: 0, scan: 0, check: 0, rows: 0, meta: 0, props: 0, target: 0, layout: 0, board: 0, metaUids: [], rowsUids: [] };
  const d = fake.api.data;
  const kind = (pattern) => {
    const p = String(pattern);
    if (p === BOARDS_CHECK_PULL) return "check";
    if (p === BOARDS_ROW_PULL) return "rows";
    if (p === BOARD_META_PATTERN) return "meta";
    if (p === BOARD_LAYOUT_PULL || p === LAYOUT_KIDS_PULL) return "layout";
    if (p === BOARD_PROPS_PULL) return "props";
    if (p === TARGET_REFS_PULL) return "target";
    return "board";
  };
  const q = d.q;
  const onQ = (...args) => {
    n.q += 1;
    if (String(args[0]).includes("?u ?s ?pt ?pu")) n.scan += 1;
    return q(...args);
  };
  d.q = onQ;
  d.fast = { q: onQ };
  const pull = d.pull;
  d.pull = (pattern, entity) => {
    const k = kind(pattern);
    n[k] += 1;
    if (k === "meta") n.metaUids.push(entity[1]);
    return pull(pattern, entity);
  };
  const many = d.pull_many;
  d.pull_many = (pattern, entities) => {
    const k = kind(pattern);
    n[k] += 1;
    if (k === "rows") n.rowsUids.push(...entities.map((e) => e[1]));
    return many(pattern, entities);
  };
  n.reset = () => { for (const k of Object.keys(n)) if (typeof n[k] === "number") n[k] = 0; n.metaUids = []; n.rowsUids = []; };
  return n;
}

function setup({ clock = { t: 1_000_000 }, graph = "g", fake = createFakeRoam({ pullMany: true }), storage } = {}) {
  resetSharedBgBudget();
  fake.boardQueries();
  const n = counted(fake);
  const writes = [];
  const store = storage || fake.storage;
  const spy = {
    getItem: (k) => store.getItem(k),
    setItem: (k, v) => { writes.push(k); return store.setItem(k, v); },
    removeItem: (k) => { writes.push(`-${k}`); return store.removeItem(k); },
  };
  const host = createHost({ api: fake.api, storage: spy, graph, now: () => clock.t });
  return { fake, host, n, clock, writes, storage: store };
}

// Boards, a native diagram, two bracketless diagram blocks (one a board), a prose ref, a look-alike.
function seed(fake) {
  fake.seedPage({ title: "diagram", uid: "diagramPg" });
  fake.seedPage({ title: "Tea Notes", uid: "teaPage01", children: [
    { uid: "teaBoard1", string: "{{[[diagram]]:Leaves}}", props: V2, children: [
      { uid: "teaCard01", string: "steeping times", props: at(0, 0) },
      { uid: "teaSect01", string: "Greens", props: { plexus: { type: "section", x: 0, y: 200, w: 600, h: 300 } }, children: [
        { uid: "teaCard03", string: "sencha", props: at(10, 10) },
      ] },
    ] },
    { uid: "teaNative", string: "{{[[diagram]]}}" },
    { uid: "teaProse1", string: "a [[diagram]] of the pot" },
    { uid: "teaAlike1", string: "{{diagrams are not boards}}" },
  ] });
  fake.seedPage({ title: "Bridge Notes", uid: "brgPage01", children: [
    { uid: "brgBoard1", string: "{{[[diagram]]:Spans}}", props: V2, children: [
      { uid: "brgCard01", string: "beam", props: at(0, 0) },
      { uid: "brgInner1", string: "{{[[diagram]]:Trusses}}", props: { plexus: { v: 2, x: 300, y: 0, w: 300, h: 200 } }, children: [
        { uid: "brgCard02", string: "warren truss", props: at(0, 0) },
      ] },
    ] },
    { uid: "brgBareBd", string: "{{diagram}}", props: V2, children: [{ uid: "brgCard03", string: "suspension", props: at(0, 0) }] },
    { uid: "brgBareNt", string: "{{diagram: plain}}" },
  ] });
  fake.seedPage({ title: "12-14-2026", uid: "12-14-2026", children: [
    { uid: "dayBoard1", string: "{{[[diagram]]:Morning}}", props: V2, children: [{ uid: "dayCard01", string: "kettle", props: at(0, 0) }] },
  ] });
}

const storeList = (storage, uids, at = 5) => storage.setItem(KEY, JSON.stringify({ at, uids }));
const storedUids = (storage) => JSON.parse(storage.getItem(KEY) || "null")?.uids ?? null;

test("API-D 1: a stored list means no whole-graph query in the first call, and the same answers", () => {
  const t = setup();
  seed(t.fake);
  storeList(t.storage, ["brgBareBd", "brgBareNt"]);
  const rows = t.host.listBoards();
  assert.equal(t.n.scan, 0, "no whole-graph query inside the first call");
  assert.deepEqual(rows, t.host.listBoardsScan());
  assert.ok(rows.some((r) => r.uid === "brgBareBd"), "the bracketless board comes from the stored list");
});

test("API-D 1: stored uids that died, or no longer hold a diagram, are dropped by the check pull", async () => {
  const t = setup();
  seed(t.fake);
  storeList(t.storage, ["brgBareBd", "brgBareNt", "goneBlk01", "teaCard01"]);
  t.host.listBoards();
  assert.deepEqual(t.n.rowsUids.sort(), ["brgBareBd", "brgBareNt", "goneBlk01", "teaCard01"], "the first call checks every stored uid");
  t.n.reset();
  t.host.listBoards();
  assert.deepEqual(t.n.rowsUids.sort(), ["brgBareBd", "brgBareNt"], "the dead uids are not pulled again");
  assert.deepEqual(t.host.listBoards(), t.host.listBoardsScan());
});

test("API-D 1: a stored list from another graph is never read", () => {
  const t = setup();
  seed(t.fake);
  t.storage.setItem("plexus-diagram:bare-diagrams:h", JSON.stringify({ at: 5, uids: [] }));
  t.host.listBoards();
  assert.equal(t.n.scan, 1, "graph g has no list: the old scan runs");
  assert.deepEqual(storedUids(t.storage), null, "nothing is written before the quiet task");
});

// APID-F: no graph option, as in production: the key comes from Roam's own graph name, not the hash.
const withHash = async (hash, fn) => {
  const prev = globalThis.location;
  globalThis.location = { hash };
  try { return await fn(); } finally { globalThis.location = prev; }
};
const bareKeys = (storage) => [...storage._map.keys()].filter((k) => k.startsWith("plexus-diagram:bare-diagrams:")).sort();

test("APID-F: the stored list's key comes from Roam's own graph name on an offline route", () => withHash("#/offline/tea/page/abc", async () => {
  const t = setup({ graph: null });
  t.fake.api.graph = { ...(t.fake.api.graph || {}), name: "tea" };
  seed(t.fake);
  t.host.listBoards();
  assert.equal(t.n.scan, 1, "no list yet: the first call scans");
  await until(() => t.writes.length > 0);
  assert.deepEqual(t.writes, ["plexus-diagram:bare-diagrams:tea"]);
  assert.equal(t.storage.getItem("plexus-diagram:bare-diagrams:"), null, "no key without a graph name");
  assert.deepEqual(JSON.parse(t.storage.getItem("plexus-diagram:bare-diagrams:tea")).uids, ["brgBareBd", "brgBareNt", "teaAlike1"]);
}));

test("APID-F: another offline graph does not read the first graph's list", () => withHash("#/offline/tea/page/abc", async () => {
  const a = setup({ graph: null });
  a.fake.api.graph = { ...(a.fake.api.graph || {}), name: "tea" };
  seed(a.fake);
  a.host.listBoards();
  await until(() => a.writes.length > 0);
  assert.ok(bareKeys(a.storage).length > 0, "graph tea stored its list");
  globalThis.location = { hash: "#/offline/oolong/page/abc" };
  const b = setup({ graph: null, storage: a.storage });
  b.fake.api.graph = { ...(b.fake.api.graph || {}), name: "oolong" };
  b.fake.seedPage({ title: "diagram", uid: "diagramPg" });
  b.fake.seedPage({ title: "Oolong Notes", uid: "oolPage01", children: [
    { uid: "oolBareBd", string: "{{diagram}}", props: V2, children: [{ uid: "oolCard01", string: "roast", props: at(0, 0) }] },
  ] });
  const rows = b.host.listBoards();
  assert.equal(b.n.scan, 1, "graph oolong has no list of its own: the first call scans");
  assert.ok(rows.some((r) => r.uid === "oolBareBd"), "its own bracketless board is in the first answer");
}));

test("APID-F: with no graph name the list is neither written nor read", () => withHash("", async () => {
  const t = setup({ graph: null });
  seed(t.fake);
  t.host.listBoards();
  assert.equal(t.n.scan, 1, "the first call scans");
  await tick();
  await tick();
  assert.deepEqual(bareKeys(t.storage), [], "nothing stored under a nameless key");
  assert.deepEqual(t.writes, []);
  const u = setup({ graph: null });
  seed(u.fake);
  u.storage.setItem("plexus-diagram:bare-diagrams:", JSON.stringify({ at: 5, uids: ["brgBareBd", "brgBareNt"] }));
  u.host.listBoards();
  assert.equal(u.n.scan, 1, "a planted nameless list is ignored: the first call still scans");
}));

test("API-D 1: the first load with no list scans and stores the bracketless uids once", async () => {
  const t = setup();
  seed(t.fake);
  t.host.listBoards();
  assert.equal(t.n.scan, 1);
  await until(() => t.writes.length > 0);
  assert.deepEqual(storedUids(t.storage), ["brgBareBd", "brgBareNt", "teaAlike1"], "uids only, every diagram string the old read matched");
  assert.deepEqual(t.writes, [KEY]);
  t.host.listBoards();
  t.host.listBoards();
  await tick();
  assert.deepEqual(t.writes, [KEY], "no write without a new scan");
});

for (const offThread of [false, true]) {
  test(`API-D 1: one deferred scan (${offThread ? "off the main thread" : "main thread, encrypted"}) adds a new uid and rewrites the list once`, async () => {
    const t = setup();
    seed(t.fake);
    let backendCalls = 0;
    if (offThread) {
      t.fake.api.data.backend = { q: async (query, pat) => {
        backendCalls += 1;
        t.n.scan -= 1;
        t.n.q -= 1;
        return t.fake.api.data.q(query.replace(":find ?u :in", ":find ?u ?s ?pt ?pu :in"), pat.replace("(?i)", "")).map((r) => [r[0]]);
      } };
    } else {
      t.fake.api.graph = { ...(t.fake.api.graph || {}), isEncrypted: () => true };
    }
    storeList(t.storage, ["brgBareBd", "brgBareNt"]);
    t.fake.seedPage({ title: "Elsewhere", uid: "elsePage1", children: [{ uid: "elseBare1", string: "{{diagram}}", props: V2 }] });
    const first = t.host.listBoards();
    assert.equal(t.n.scan, 0, "the first call ran no whole-graph query");
    assert.ok(!first.some((r) => r.uid === "elseBare1"), "written since the list was stored: not in the first answer");
    assert.equal(backendCalls, 0, "the correcting scan does not start inside the call");
    t.n.scan = 0;
    await until(() => (offThread ? backendCalls : t.n.scan) > 0);
    await tick();
    if (offThread) {
      assert.equal(backendCalls, 1);
      assert.equal(t.n.scan, 0, "no main-thread scan");
    } else assert.equal(t.n.scan, 1, "one main-thread scan in a later idle task");
    const second = t.host.listBoards();
    assert.ok(second.some((r) => r.uid === "elseBare1"), "the call after the scan has it");
    await until(() => t.writes.length > 0);
    assert.deepEqual(storedUids(t.storage), ["brgBareBd", "brgBareNt", "elseBare1", "teaAlike1"]);
    t.host.listBoards();
    await tick();
    assert.deepEqual(t.writes, [KEY], "rewritten once");
    assert.equal(offThread ? backendCalls : t.n.scan, 1, "the correcting scan ran once");
    assert.deepEqual(second, t.host.listBoardsScan());
  });
}

test("API-D 1: storage that throws means no stored list, silently", async () => {
  const boom = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("full"); }, removeItem: () => { throw new Error("denied"); } };
  const t = setup({ storage: boom });
  seed(t.fake);
  const rows = t.host.listBoards();
  assert.equal(t.n.scan, 1);
  await tick();
  assert.deepEqual(rows, t.host.listBoardsScan());
  const missing = setup({ fake: createFakeRoam({ pullMany: true }) });
  seed(missing.fake);
  const bare = createHost({ api: missing.fake.api, storage: null, graph: "g", now: () => 1 });
  assert.deepEqual(bare.listBoards(), bare.listBoardsScan());
  await tick();
});

test("API-D 1: over 500 bracketless diagram blocks stores nothing, and such a list is never read", async () => {
  const kids = [];
  for (let i = 0; i <= BARE_STORE_MAX; i += 1) kids.push({ uid: `bare${String(i).padStart(5, "0")}`, string: "{{diagram}}" });
  const t = setup();
  seed(t.fake);
  t.fake.seedPage({ title: "Many Notes", uid: "manyPage1", children: kids });
  t.host.listBoards();
  await tick();
  assert.equal(t.storage.getItem(KEY), null);
  assert.deepEqual(t.writes, []);
  const u = setup();
  seed(u.fake);
  storeList(u.storage, kids.map((k) => k.uid));
  u.host.listBoards();
  assert.equal(u.n.scan, 1, "a list over the bound is ignored");
  const v = setup();
  seed(v.fake);
  storeList(v.storage, ["brgBareBd", "brgBareNt", "teaAlike1"]);
  v.fake.seedPage({ title: "Many Notes", uid: "manyPage1", children: kids });
  v.host.listBoards();
  await until(() => v.n.scan > 0);
  v.host.listBoards();
  await until(() => v.writes.length > 0);
  await tick();
  assert.deepEqual(v.writes, [`-${KEY}`], "a list that grew past the bound is dropped");
});

test("API-D 1: unload keeps the stored key and drops memory; a second load reads it", async () => {
  const t = setup();
  seed(t.fake);
  t.host.listBoards();
  await until(() => t.writes.length > 0);
  const kept = t.storage.getItem(KEY);
  assert.ok(kept);
  t.host.dropBoardsIndex();
  assert.equal(t.storage.getItem(KEY), kept, "unload leaves the key");
  t.n.reset();
  const rows = t.host.listBoards();
  assert.ok(t.n.meta > 0, "memory was dropped: every board is read again");
  assert.equal(t.n.scan, 0, "the next load reads the stored list");
  assert.deepEqual(rows, t.host.listBoardsScan());
});

test("API-D 1: unload cancels a correcting scan that has not run", async () => {
  const t = setup();
  seed(t.fake);
  storeList(t.storage, ["brgBareBd", "brgBareNt"]);
  t.host.listBoards();
  t.host.dropBoardsIndex();
  await tick();
  assert.equal(t.n.scan, 0, "no scan after unload");
});

test("API-D 1: the index alone: a stored list stands in for the first scan; one later task corrects it", () => {
  const jobs = [];
  let scans = 0;
  const stored = [];
  const index = createBoardsIndex({
    now: () => 10,
    reads: {
      refRows: () => [],
      rowsOf: (uids) => uids.map((uid) => ({ uid, string: "{{diagram}}", pageUid: "p", pageTitle: "P", pageTime: 1, pageNonce: 1, edited: 1 })),
      meta: (c) => ({ uid: c.uid, title: "Untitled board", pageTitle: "P", pageUid: "p", count: 0, cards: 0, boards: 0, edited: 1 }),
      scanNow: () => { scans += 1; return ["a", "b"]; },
      stored: () => ({ at: 1, uids: ["a"] }),
      store: (uids, at) => stored.push({ uids, at }),
      later: (fn) => { jobs.push(fn); return () => {}; },
    },
  });
  assert.deepEqual(index.list().map((r) => r.uid), ["a"]);
  assert.equal(scans, 0);
  assert.equal(jobs.length, 1, "one correcting job, not run inside the call");
  jobs.shift()();
  assert.equal(scans, 1);
  assert.equal(jobs.length, 1, "the scan joins the index in its own task");
  jobs.shift()();
  assert.equal(jobs.length, 1, "the write waits for its own task");
  assert.deepEqual(index.list().map((r) => r.uid), ["a", "b"]);
  jobs.shift()();
  assert.deepEqual(stored, [{ uids: ["a", "b"], at: 10 }]);
  index.list();
  assert.equal(jobs.length, 0, "nothing more");
  assert.equal(scans, 1);
  assert.deepEqual(index.stored(), { at: 1, size: 1 });
});

test("API-D 1: an old stored list is still used, and the aged-scan rules start from the load", () => {
  const t = setup({ clock: { t: 10_000_000 } });
  seed(t.fake);
  storeList(t.storage, ["brgBareBd", "brgBareNt"], 5);
  t.host.listBoards();
  assert.equal(t.n.scan, 0, "a list from long ago is not a reason for a main-thread scan in the first call");
  t.clock.t += BOARDS_RESCAN_MS - 1;
  t.host.listBoards();
  assert.equal(t.n.scan, 0);
});

test("API-D 2: the first call reads props for every diagram block and the deep read only for boards", () => {
  const t = setup();
  seed(t.fake);
  storeList(t.storage, ["brgBareBd", "brgBareNt"]);
  const rows = t.host.listBoards();
  assert.equal(t.n.props, 1, "one props pull_many");
  assert.deepEqual(t.n.metaUids.sort(), ["brgBareBd", "brgBoard1", "brgInner1", "dayBoard1", "teaBoard1"], "no deep read of the native diagrams");
  assert.deepEqual(rows, t.host.listBoardsScan());
  t.n.reset();
  t.host.listBoards();
  assert.equal(t.n.props + t.n.meta, 0, "warm calls read neither");
});

test("API-D 2: same answers as the old read: native diagrams, daily pages, nested boards, look-alikes, enhance and restore", async () => {
  const t = setup();
  seed(t.fake);
  assert.deepEqual(t.host.listBoards(), t.host.listBoardsScan(), "first call");
  for (const limit of [1, 3, 500]) assert.deepEqual(t.host.listBoards({ limit }), t.host.listBoardsScan({ limit }), `limit ${limit}`);
  t.fake.stampProps("teaNative", V2);
  await t.fake.api.data.block.update({ block: { uid: "teaNative", string: "{{[[diagram]]}} " } });
  assert.deepEqual(t.host.listBoards(), t.host.listBoardsScan(), "a native diagram enhanced");
  assert.ok(t.host.listBoards().some((r) => r.uid === "teaNative"));
  t.fake.stampProps("brgInner1", { plexus: { x: 300, y: 0, w: 300, h: 200 } });
  await t.fake.api.data.block.update({ block: { uid: "brgInner1", string: "{{[[diagram]]:Trusses}} " } });
  assert.deepEqual(t.host.listBoards(), t.host.listBoardsScan(), "a nested board restored to native");
  assert.ok(!t.host.listBoards().some((r) => r.uid === "brgInner1"));
});

test("API-D 2: a failed props read falls back to the deep read for each row", () => {
  const t = setup();
  seed(t.fake);
  const many = t.fake.api.data.pull_many;
  t.fake.api.data.pull_many = (pattern, ents) => {
    if (pattern === BOARD_PROPS_PULL) throw new Error("busy");
    return many(pattern, ents);
  };
  assert.deepEqual(t.host.listBoards(), t.host.listBoardsScan());
});


// ---- item 6: a warm boardsWith answer never outlives a rescan period ----

function apiSetup({ backend = false, encrypted = false } = {}) {
  const t = setup();
  const adapter = { graphName: () => "g", q: (...a) => t.host.q(...a), pullBoard: (u) => t.host.pullBoard(u) };
  t.api = createPublicApi({ host: { ...adapter, listBoards: (o) => t.host.listBoards(o), targetRefs: (u) => t.host.targetRefs(u), boardPageUids: () => t.host.boardPageUids() } });
  t.old = createPublicApi({ host: { ...adapter, listBoards: (o) => t.host.listBoardsScan(o) } });
  t.backendCalls = 0;
  if (backend) {
    t.fake.api.data.backend = { q: async (query, pat) => {
      t.backendCalls += 1;
      t.n.scan -= 1;
      t.n.q -= 1;
      return t.fake.api.data.q(query.replace(":find ?u :in", ":find ?u ?s ?pt ?pu :in"), pat.replace("(?i)", "")).map((r) => [r[0]]);
    } };
  }
  if (encrypted) t.fake.api.graph = { ...(t.fake.api.graph || {}), isEncrypted: () => true };
  t.fake.seedPage({ title: "diagram", uid: "diagramPg" });
  t.fake.seedPage({ title: "Lone", uid: "lonePage1", children: [{ uid: "loneBlk01", string: "a thought" }] });
  return t;
}
// Another window makes a bracketless enhanced board whose card refers to the target; nothing is written near it.
const elsewhere = (fake) => fake.seedPage({ title: "Elsewhere", uid: "elsePage1", children: [
  { uid: "elseBare1", string: "{{diagram ((loneBlk01))}}", props: V2, children: [
    { uid: "elseCard1", string: "((loneBlk01))", props: { plexus: { x: 0, y: 0, w: 200, h: 100 } } },
  ] },
] });
const withUids = (rows) => rows.map((b) => b.uid);

test("API-D 6: with only boardsWith calls, a cached [] goes once the rescan is due (the review's proof)", () => {
  const t = apiSetup();
  t.host.listBoards();
  elsewhere(t.fake);
  assert.deepEqual(t.api.boardsWith("loneBlk01"), []);
  t.clock.t += BOARDS_SYNC_RESCAN_MS * 10;
  const truth = withUids(t.old.boardsWith("loneBlk01"));
  assert.deepEqual(truth, ["elseBare1"]);
  assert.deepEqual(withUids(t.api.boardsWith("loneBlk01")), truth);
});

test("API-D 6: encrypted graph: the age limit is the main-thread rescan period", () => {
  const t = apiSetup({ encrypted: true });
  t.host.listBoards();
  elsewhere(t.fake);
  assert.deepEqual(t.api.boardsWith("loneBlk01"), []);
  t.clock.t += BOARDS_SYNC_RESCAN_MS - 1;
  t.n.reset();
  assert.deepEqual(t.api.boardsWith("loneBlk01"), [], "inside the age limit: the cached answer");
  assert.equal(t.n.check, 0, "a warm hit calls no index");
  assert.equal(t.n.target, 1, "and reads the target once");
  t.clock.t += 1;
  assert.deepEqual(withUids(t.api.boardsWith("loneBlk01")), ["elseBare1"]);
});

test("API-D 6: off the main thread: the first expiry starts the scan, the next has it (two rescan periods at most)", async () => {
  const t = apiSetup({ backend: true });
  t.host.listBoards();
  elsewhere(t.fake);
  assert.deepEqual(t.api.boardsWith("loneBlk01"), []);
  t.clock.t += BOARDS_RESCAN_MS - 1;
  t.n.reset();
  t.api.boardsWith("loneBlk01");
  assert.equal(t.n.check, 0, "a warm hit inside the age limit calls no index");
  t.clock.t += 1;
  t.api.boardsWith("loneBlk01");
  assert.equal(t.backendCalls, 1, "the expired answer let the index ask for a scan");
  await until(() => t.host.lastDiagramScan());
  t.clock.t += BOARDS_RESCAN_MS;
  assert.deepEqual(withUids(t.api.boardsWith("loneBlk01")), ["elseBare1"]);
  assert.deepEqual(t.api.boardsWith("loneBlk01"), t.old.boardsWith("loneBlk01"));
});

for (const backend of [false, true]) {
  test(`API-D 6 with item 1: an answer from a stored list is corrected by the one deferred scan (${backend ? "off-thread" : "encrypted"})`, async () => {
    const t = apiSetup({ backend, encrypted: !backend });
    storeList(t.storage, []);
    elsewhere(t.fake);
    assert.deepEqual(t.api.boardsWith("loneBlk01"), [], "the first call, from the stored list, does not know the board");
    assert.equal(t.n.scan, 0);
    await until(() => t.writes.length > 0);
    t.n.reset();
    assert.deepEqual(withUids(t.api.boardsWith("loneBlk01")), ["elseBare1"], "after the deferred scan the next call has it, inside the age limit");
    assert.equal(t.n.scan, 0, "with no main-thread scan in the call");
  });
}

test("API-D 6: the boardsWith cache ages answers by the time they were made", () => {
  const cache = createTargetCache(2);
  cache.set("a", "s", ["x"], 100);
  assert.deepEqual(cache.get("a", "s", 99), ["x"]);
  assert.equal(cache.get("a", "s", 100), undefined, "made at the limit: a miss");
  assert.deepEqual(cache.get("a", "s"), ["x"], "no limit: a hit");
});

// ---- item 3: the thumbnail's layout read ----

function layoutSetup() {
  const fake = createFakeRoam({ pullMany: true });
  fake.roamWatch = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  return { fake, host };
}
const sect = (uid, x, y, w, h, children, extra = {}) => ({ uid, string: uid, props: { plexus: { type: "section", x, y, w, h, ...extra } }, children });
const card = (uid, x, y, kids = []) => ({ uid, string: `note ${uid}`, props: at(x, y), children: kids });
const outline = (uid, n) => Array.from({ length: n }, (_, i) => ({ uid: `${uid}o${i}`, string: `line ${i}`, children: [{ uid: `${uid}p${i}`, string: "deeper" }] }));

function rectsOf(pulled) {
  const board = buildBoard(pulled);
  const rects = worldRects(board);
  const cards = [];
  for (const item of board.items.values()) if (item.type !== "section") cards.push(rects.get(item.uid));
  return { rects: [...rects.entries()], bounds: boardBounds(cards.length ? cards : [...rects.values()]) };
}

const boards = {
  empty: [],
  "one card": [card("c1", 10, 20, outline("c1", 30))],
  "cards in sections": [sect("s1", 0, 0, 500, 400, [card("c1", 10, 10, outline("c1", 5)), card("c2", 220, 10)]), card("c3", 600, 0)],
  "nested sections": [sect("s1", 100, 100, 900, 800, [sect("s2", 20, 30, 400, 300, [sect("s3", 5, 5, 200, 150, [card("c1", 1, 2)])]), card("c2", 500, 40)])],
  "a section with no cards": [sect("s1", 0, 0, 300, 200, []), card("c1", 400, 0)],
  "a heading section without props": [{ uid: "h1", string: "Heading", heading: 2, children: [card("c1", 5, 5), { uid: "loose1", string: "no layout" }] }, { uid: "h2", string: "Lone heading", heading: 1 }],
  "negative coordinates": [card("c1", -500, -300), sect("s1", -100, 50, 300, 200, [card("c2", -20, -10)])],
  "cards without layout": [{ uid: "n1", string: "a" }, { uid: "n2", string: "b", children: outline("n2", 3) }, card("c1", 0, 0)],
};

for (const [name, children] of Object.entries(boards)) {
  test(`API-D 3: the layout read gives the same rectangles and bounds as the whole board read: ${name}`, () => {
    const { fake, host } = layoutSetup();
    fake.seedPage({ title: "Plexus test page", uid: "tstPage01", children: [{ uid: "tstBoard1", string: "{{[[diagram]]:T}}", props: V2, children: [
      ...children,
      { uid: "tstEdges1", string: "Connections", props: { plexus: { type: "edges" } }, children: [{ uid: "e1", string: "a → b", props: { plexus: { type: "edge", from: "c1", to: "c2" } } }] },
    ] }] });
    const layout = host.pullBoardLayout("tstBoard1");
    assert.ok(layout, "the layout read answers");
    assert.deepEqual(rectsOf(layout), rectsOf(host.pullBoard("tstBoard1", { prime: false })));
  });
}

test("API-D 3: 2,000 cards: same rectangles, and the read stays off the card outlines", () => {
  const { fake, host } = layoutSetup();
  const kids = [];
  for (let i = 0; i < 1600; i += 1) kids.push(card(`k${i}`, (i % 40) * 250, Math.floor(i / 40) * 150, i % 10 === 0 ? outline(`k${i}`, 30) : []));
  for (let s = 0; s < 8; s += 1) {
    const members = [];
    for (let i = 0; i < 50; i += 1) members.push(card(`s${s}m${i}`, (i % 10) * 210, Math.floor(i / 10) * 110, i % 10 === 0 ? outline(`s${s}m${i}`, 10) : []));
    kids.push(sect(`sec${s}`, s * 2500, 7000, 2200, 700, members));
  }
  fake.seedPage({ title: "Plexus big page", uid: "bigPage01", children: [{ uid: "bigBoard1", string: "{{[[diagram]]:Big}}", props: V2, children: kids }] });
  fake.pullCounter = { n: 0 };
  const layout = host.pullBoardLayout("bigBoard1");
  const layoutNodes = fake.pullCounter.n;
  fake.pullCounter.n = 0;
  const whole = host.pullBoard("bigBoard1", { prime: false });
  const wholeNodes = fake.pullCounter.n;
  fake.pullCounter = null;
  const a = rectsOf(layout);
  assert.equal(a.rects.length, 2008);
  assert.deepEqual(a, rectsOf(whole));
  assert.ok(layoutNodes < wholeNodes / 2, `layout read ${layoutNodes} nodes, whole read ${wholeNodes}`);
});

test("API-D 3: a mind map card makes the layout read step aside (the whole board is read)", () => {
  const { fake, host } = layoutSetup();
  fake.seedPage({ title: "Plexus mind page", uid: "mndPage01", children: [{ uid: "mndBoard1", string: "{{[[diagram]]:M}}", props: V2, children: [
    { uid: "mind1", string: "root idea", props: { plexus: { x: 0, y: 0, w: 200, h: 100, mind: { dir: "right" } } }, children: outline("mind1", 4) },
  ] }] });
  assert.equal(host.pullBoardLayout("mndBoard1"), null);
  assert.equal(host.pullBoardLayout("noBoard01"), null);
});

// ---- item 4: the picture's PNG without the idle wait ----

test("API-D 4: pngNow gives the canvas's own PNG bytes at once", async () => {
  const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 255, 7]);
  const canvas = { toDataURL: (type) => `data:${type};base64,${Buffer.from(png).toString("base64")}` };
  const blob = pngNow(canvas);
  assert.equal(blob.type, "image/png");
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), png);
});

test("API-D 4: pngNow steps aside when the canvas cannot answer (the waiting encoders run)", () => {
  assert.equal(pngNow({ toDataURL: () => { throw new Error("tainted"); } }), null);
  assert.equal(pngNow({ toDataURL: () => "data:," }), null);
  assert.equal(pngNow({}), null);
  assert.equal(pngNow({ toDataURL: () => "data:image/png;base64,AAAA" }, null), null);
});
