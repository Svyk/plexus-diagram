import test from "node:test";
import assert from "node:assert/strict";
import {
  NAMES_EVERY_MS, createAtlasIndex, createBudgetLoop, dayOf, diffEntries, displayName, entriesFromRows, entryFromRow, isDimName,
  chainOf, membersPlan, miniFromNative, miniFromTop, miniStamp, topCount,
} from "../src/model/atlas-index.js";

const props = (plexus) => ({ ":plexus": Object.fromEntries(Object.entries(plexus).map(([k, v]) => [`:${k}`, v])) });
const page = (uid, title, extra = {}) => ({ ":block/uid": uid, ":node/title": title, ...extra });
const blk = (uid, string, order, up) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ...(up ? { ":block/_children": [up] } : {}) });
// A Read 1 row: `chain` is immediate parent first, page last.
function row(uid, string, { order = 0, plexus = null, chain = [], created = 10, edited = 20 } = {}) {
  let up = null;
  for (const link of [...chain].reverse()) up = { ...link, ...(up ? { ":block/_children": [up] } : {}) };
  return {
    ":block/uid": uid,
    ":block/string": string,
    ":block/order": order,
    ":create/time": created,
    ":edit/time": edited,
    ...(plexus ? { ":block/props": props(plexus) } : {}),
    ...(up ? { ":block/_children": [up] } : {}),
  };
}
const kid = (uid, string, order, plexus = null, extra = {}) => ({
  ":block/uid": uid, ":block/string": string, ":block/order": order, ...(plexus ? { ":block/props": props(plexus) } : {}), ...extra,
});

// Golf page: holder (order 1) > Outer board (order 2) > section bullet (order 0) > Inner board (order 3).
const golf = page("golfPage1", "Golf");
const holder = { ":block/uid": "golfHold1", ":block/string": "holder", ":block/order": 1 };
const outerLink = { ":block/uid": "outerBrd1", ":block/string": "{{[[diagram]]:Outer}}", ":block/order": 2 };
const bulletLink = { ":block/uid": "bullet001", ":block/string": "a bullet", ":block/order": 0 };
const ROWS = [
  row("outerBrd1", "{{[[diagram]]:Outer}}", { order: 2, plexus: { v: 2 }, chain: [holder, golf] }),
  row("innerBrd1", "{{[[diagram]]}}", { order: 3, chain: [bulletLink, outerLink, holder, golf] }),
  row("dailyBrd1", "{{[[diagram]]:Day}}", { order: 0, chain: [page("12-06-2026", "December 6th, 2026", { ":log/id": 1796515200000 })] }),
  row("notDiag01", "mentions [[diagram]] in prose", { chain: [golf] }),
];

test("entryFromRow walks the exact parent chain to the page: parentUid, ancestors, orderPath, parent, root", () => {
  const inner = entryFromRow(ROWS[1]);
  assert.equal(inner.parentUid, "bullet001");
  assert.deepEqual(inner.ancestors, ["golfHold1", "outerBrd1", "bullet001"]);
  assert.deepEqual(inner.orderPath, [1, 2, 0, 3]);
  assert.equal(inner.parent, "outerBrd1");
  assert.equal(inner.root, "outerBrd1");
  assert.equal(inner.pageUid, "golfPage1");
  assert.equal(inner.pageTitle, "Golf");
  assert.equal(inner.day, null);
  assert.equal(inner.kind, "roam");
  assert.equal(inner.title, "");
  assert.equal(inner.miniState, "none");
  assert.equal(inner.mini, null);
  assert.equal(inner.cards, null);
  const outer = entryFromRow(ROWS[0]);
  assert.equal(outer.kind, "plexus");
  assert.equal(outer.title, "Outer");
  assert.equal(outer.parent, null);
  assert.equal(outer.root, null);
  assert.deepEqual(outer.ancestors, ["golfHold1"]);
  assert.equal(outer.created, 10);
  assert.equal(outer.edited, 20);
  assert.equal(entryFromRow(ROWS[3]), null, "a row that is not a diagram string is dropped");
  assert.equal(entryFromRow(null), null);
});

test("root is the outermost diagram ancestor when boards nest three deep", () => {
  const a = { ":block/uid": "brdA", ":block/string": "{{[[diagram]]:A}}", ":block/order": 0 };
  const b = { ":block/uid": "brdB", ":block/string": "{{diagram}}", ":block/order": 5 };
  const e = entryFromRow(row("brdC", "{{[[diagram]]:C}}", { order: 1, chain: [b, a, golf] }));
  assert.equal(e.parent, "brdB");
  assert.equal(e.root, "brdA");
  assert.deepEqual(e.orderPath, [0, 5, 1]);
});

test("daily pages: the MM-DD-YYYY uid or :log/id gives the day", () => {
  assert.equal(entryFromRow(ROWS[2]).day, "2026-12-06");
  assert.equal(dayOf("01-02-2025", null), "2025-01-02");
  assert.equal(dayOf("notADay", Date.UTC(2024, 4, 9)), "2024-05-09");
  assert.equal(dayOf("notADay", null), null);
});

test("follow boards, restored boards and v2 kind come from props and the string", () => {
  const p = [golf];
  assert.equal(entryFromRow(row("f1", "{{diagram ((abc12))}}", { chain: p })).follow, true);
  assert.equal(entryFromRow(row("f2", "{{[[diagram]]:X}}", { chain: p, plexus: { v: 2, follow: { kind: "page", uid: "abc12" } } })).follow, true);
  assert.equal(entryFromRow(row("f3", "{{[[diagram]]:X}}", { chain: p, plexus: { v: 2 } })).follow, false);
  const restored = entryFromRow(row("r1", "{{[[diagram]]}}", { chain: p, plexus: { native: true } }));
  assert.equal(restored.restored, true);
  assert.equal(restored.kind, "roam");
});

test("entriesFromRows drops duplicates and non-diagrams, counts nested boards and carries minis across a refresh", () => {
  const list = entriesFromRows([...ROWS, ROWS[0]]);
  assert.deepEqual(list.map((e) => e.uid), ["outerBrd1", "innerBrd1", "dailyBrd1"]);
  assert.equal(list.find((e) => e.uid === "outerBrd1").boards, 1);
  assert.equal(list.find((e) => e.uid === "innerBrd1").boards, 0);
  const prev = list.map((e) => (e.uid === "innerBrd1" ? { ...e, kind: "empty", mini: { rects: [] }, miniState: "full", stamp: "s", cards: 4 } : e));
  const again = entriesFromRows(ROWS, { prev });
  const inner = again.find((e) => e.uid === "innerBrd1");
  assert.equal(inner.kind, "empty");
  assert.equal(inner.miniState, "full");
  assert.equal(inner.cards, 4);
  assert.notEqual(again, list);
});

test("diffEntries reports added, removed, moved and renamed boards; equal sets are no membership change", () => {
  const a = entriesFromRows(ROWS);
  assert.equal(diffEntries(a, entriesFromRows(ROWS)).membership, false);
  const renamed = entriesFromRows([row("outerBrd1", "{{[[diagram]]:Renamed}}", { order: 2, plexus: { v: 2 }, chain: [holder, golf] }), ...ROWS.slice(1)]);
  assert.deepEqual(diffEntries(a, renamed).changed, ["outerBrd1"]);
  const fewer = entriesFromRows(ROWS.slice(1));
  const d = diffEntries(a, fewer);
  assert.deepEqual(d.removed, ["outerBrd1"]);
  assert.ok(d.membership);
  assert.deepEqual(diffEntries([], a).added.sort(), ["dailyBrd1", "innerBrd1", "outerBrd1"]);
  const reordered = entriesFromRows([row("outerBrd1", "{{[[diagram]]:Outer}}", { order: 7, plexus: { v: 2 }, chain: [holder, golf] }), ...ROWS.slice(1)]);
  assert.ok(diffEntries(a, reordered).changed.includes("outerBrd1"));
});

// ---- minis ----

const TOP = {
  ":block/uid": "outerBrd1",
  ":block/string": "{{[[diagram]]:Outer}}",
  ":block/children": [
    kid("c1", "first card", 1, { x: 0, y: 0, w: 200, h: 100 }, { ":block/children": [kid("deep", "never read", 0)] }),
    kid("s1", "Frame", 0, { type: "section", x: 400, y: 0, w: 500, h: 400 }),
    kid("conn", "Connections", 3, { type: "edges" }),
    kid("h1", "Heading section", 2, null, { ":block/heading": 2 }),
    kid("snap", "Snapshots", 4, { type: "snapshots" }),
  ],
};

test("membersPlan and topCount: sections in outline order, the Connections container, containers not counted", () => {
  const plan = membersPlan(TOP);
  assert.deepEqual(plan.sections, ["s1", "h1"]);
  assert.equal(plan.connections, "conn");
  assert.equal(plan.items, 3);
  assert.equal(topCount(TOP), 3);
});

test("miniFromTop uses only Top's own level, then section members and arrows from Members", () => {
  const top = miniFromTop(TOP);
  assert.equal(top.empty, false);
  assert.equal(top.count, 3, "the grandchild under c1 is not read as an item");
  near(top.aspect, 5 / 3);
  const members = new Map([
    ["s1", [kid("m1", "member", 0, { x: 10, y: 10 })]],
    ["conn", [kid("e1", "((c1)) → ((m1))", 0, { type: "edge", from: "c1", to: "m1" })]],
  ]);
  const full = miniFromTop(TOP, members);
  assert.equal(full.count, 4);
  assert.equal(full.edges.length, 1);
  assert.equal(full.rects[0].type, "section");
  assert.equal(miniFromTop(null), null);
});

function near(a, b, eps = 1e-6) { assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`); }

test("miniFromNative maps groups to sections first, nested positions, missing sizes and edges", () => {
  const native = {
    nodes: [
      { key: "a", x: 10, y: 10, w: 100, h: 50, type: "node", parentNode: "g", title: "Alpha\nmore", style: { color: "red" } },
      { key: "g", x: 100, y: 100, w: 400, h: 300, type: "group", title: "Group" },
      { key: "b", x: 600, y: 100, type: "node", title: "Beta" },
    ],
    edges: [{ from: "a", to: "b" }, { from: "a", to: "gone" }],
  };
  const mini = miniFromNative(native);
  assert.equal(mini.count, 3);
  assert.equal(mini.rects[0].type, "section");
  assert.equal(mini.rects[0].title, "Group");
  assert.equal(mini.rects[1].title, "Alpha");
  assert.equal(mini.rects[1].color, "red");
  assert.deepEqual(mini.bounds, { x: 100, y: 100, w: 780, h: 300 });
  assert.equal(mini.edges.length, 1);
  near(mini.aspect, 5 / 3);
  assert.ok(mini.rects.every((r) => r.x >= 0 && r.x + r.w <= 1.000001 && r.y >= 0 && r.y + r.h <= 1.000001));
  assert.equal(miniFromNative({ nodes: [] }).empty, true);
  assert.equal(miniFromNative({ nodes: Array.from({ length: 200 }, (_, i) => ({ key: `n${i}`, x: i, y: 0, type: "node" })) }).rects.length, 120);
});

test("displayName: the title, else the first section title, else the first card title, else Untitled (dimmed)", () => {
  assert.equal(displayName({ title: "Mine" }), "Mine");
  assert.equal(isDimName({ title: "Mine" }), false);
  const mini = { rects: [{ type: "card", title: "card one" }, { type: "section", title: "Frame" }] };
  assert.equal(displayName({ title: "", mini }), "Frame");
  assert.equal(displayName({ title: "", mini: { rects: [{ type: "card", title: "card one" }] } }), "card one");
  assert.equal(displayName({ title: "", mini: null }), "Untitled");
  assert.equal(isDimName({ title: "" }), true);
});

test("miniStamp is stable for equal minis and differs when a rect moves", () => {
  const a = miniFromTop(TOP);
  assert.equal(miniStamp(a), miniStamp(miniFromTop(TOP)));
  const moved = { ...TOP, ":block/children": [kid("c1", "first card", 1, { x: 50, y: 0, w: 200, h: 100 }), ...TOP[":block/children"].slice(1)] };
  assert.notEqual(miniStamp(a), miniStamp(miniFromTop(moved)));
  assert.equal(miniStamp(null), null);
});

// ---- budget loop ----

function manualTimers() {
  const queue = [];
  return {
    queue,
    idle(fn) { const job = { fn, live: true }; queue.push(job); return () => { job.live = false; }; },
    task(fn) { return this.idle(fn); },
    runOne() { const job = queue.shift(); if (job?.live) job.fn(); return Boolean(job); },
    runAll(max = 1000) { let n = 0; while (queue.length && n < max) { this.runOne(); n += 1; } return n; },
    live: () => queue.filter((j) => j.live).length,
  };
}

test("the budget loop runs reads until 8 ms have passed since the slice began, then yields to the next idle", () => {
  let t = 0;
  const timers = manualTimers();
  const jobs = Array.from({ length: 7 }, (_, i) => () => { t += 3; ran.push(i); });
  const ran = [];
  const next = () => jobs.shift() ?? null;
  next.peek = () => jobs.length > 0;
  const slices = [];
  const loop = createBudgetLoop({ idle: (fn) => timers.idle(fn), now: () => t, next, onSlice: (s) => slices.push(s.ran) });
  assert.equal(timers.queue.length, 0, "nothing is scheduled until kicked");
  loop.kick();
  loop.kick();
  assert.equal(timers.queue.length, 1, "one pending idle at a time");
  timers.runOne();
  assert.deepEqual(ran, [0, 1, 2], "3 + 3 + 3 >= 8: the slice stops after the third read");
  timers.runAll();
  assert.deepEqual(slices, [3, 3, 1]);
  assert.equal(timers.queue.length, 0, "no timer once the queue is empty");
  jobs.push(() => {});
  loop.kick();
  loop.dispose();
  assert.equal(timers.live(), 0, "dispose cancels the pending idle");
});

// ---- the index ----

function fakeHost({ rows = ROWS, tops = {}, members = {}, natives = {}, extra = {}, scan = [] } = {}) {
  const calls = [];
  return {
    calls,
    rows,
    listDiagramBlocks() { calls.push(["list"]); return this.rows; },
    pullDiagramRows(uids) { calls.push(["rows", uids]); return uids.map((u) => extra[u]).filter(Boolean); },
    async scanDiagramUids() { calls.push(["scan"]); return scan; },
    pullBoardTop(uid) { calls.push(["top", uid]); return tops[uid] ?? { ":block/uid": uid, ":block/string": "{{[[diagram]]}}", ":block/children": [] }; },
    pullBoardMembers(uids, opts) { calls.push(["members", uids, opts?.limit ?? 60]); return uids.map((u) => ({ ":block/uid": u, ":block/children": members[u] ?? [] })); },
    pullBoardSections(uids) { calls.push(["sections", uids]); return uids.map((u) => ({ ":block/uid": u, ":block/children": members[u] ?? [] })); },
    pullNative(uid) { calls.push(["native", uid]); return natives[uid] ?? null; },
  };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

test("creating the index reads nothing, schedules nothing, and entries() is an empty array", () => {
  const host = fakeHost();
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  assert.deepEqual(index.entries(), []);
  assert.equal(index.get("outerBrd1"), null);
  assert.equal(host.calls.length, 0);
  assert.equal(timers.queue.length, 0);
  index.dispose();
});

test("refresh reads membership in the next task, publishes entries and notifies once; an unchanged refresh is quiet", async () => {
  const host = fakeHost();
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  const changes = [];
  index.subscribe((c) => changes.push(c));
  const p = index.refresh();
  assert.equal(host.calls.length, 0, "nothing is read inside the call");
  assert.equal(index.refresh(), p, "one refresh at a time");
  timers.runOne();
  await p;
  assert.deepEqual(index.entries().map((e) => e.uid), ["outerBrd1", "innerBrd1", "dailyBrd1"]);
  assert.deepEqual(changes, [{ membership: true, minis: [] }]);
  const v = index.version();
  const before = index.entries();
  const q = index.refresh();
  timers.runOne();
  await q;
  assert.equal(changes.length, 1);
  assert.equal(index.version(), v);
  assert.equal(index.entries(), before, "the same array when nothing changed");
  index.dispose();
});

test("known() uids that do not ref the diagram page join through one pullDiagramRows", async () => {
  const bare = row("bareBrd01", "{{diagram}}", { chain: [page("barePg01", "Bare")] });
  const host = fakeHost({ extra: { bareBrd01: bare } });
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, known: () => ["bareBrd01", "outerBrd1", "gone0001"], now: () => 0 });
  const p = index.refresh();
  timers.runOne();
  await p;
  assert.deepEqual(host.calls.filter((c) => c[0] === "rows"), [["rows", ["bareBrd01", "gone0001"]]]);
  assert.ok(index.get("bareBrd01"));
  assert.equal(index.get("bareBrd01").pageTitle, "Bare");
  index.dispose();
});

test("prewarm: Read 1, Top for every board, then Members, then one scan; idle-sliced; idempotent", async () => {
  let t = 0;
  const outerTop = { ...TOP };
  const host = fakeHost({
    tops: { outerBrd1: outerTop },
    members: { s1: [kid("m1", "member", 0, { x: 10, y: 10 })], conn: [kid("e1", "x", 0, { type: "edge", from: "c1", to: "m1" })] },
  });
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => t });
  const changes = [];
  index.subscribe((c) => changes.push(c));
  const origTop = host.pullBoardTop.bind(host);
  host.pullBoardTop = (uid) => { t += 1; return origTop(uid); };
  index.prewarm();
  index.prewarm();
  timers.runAll();
  await flush();
  timers.runAll();
  await flush();
  const kinds = host.calls.map((c) => (c[0] === "members" ? `members:${c[1].join(",")}:${c[2]}` : c[0] === "top" ? `top:${c[1]}` : c[0]));
  assert.deepEqual(kinds.filter((k) => k.startsWith("top:") || k === "list"), ["list", "top:outerBrd1", "top:innerBrd1", "top:dailyBrd1"]);
  assert.ok(kinds.indexOf("native") < kinds.indexOf("members:s1,h1:60"), "Roam's shapes are read in the Top step");
  assert.ok(kinds.indexOf("scan") > kinds.lastIndexOf("members:conn:120"), "the scan waits for the thumbnail reads");
  assert.ok(kinds.indexOf("members:s1,h1:60") > kinds.indexOf("top:dailyBrd1"), "Members after every Top");
  assert.ok(kinds.indexOf("members:conn:120") > kinds.indexOf("members:s1,h1:60"), "Connections last, limit 120");
  assert.ok(kinds.includes("scan"));
  assert.equal(kinds.filter((k) => k === "list").length, 1);
  const outer = index.get("outerBrd1");
  assert.equal(outer.miniState, "full");
  assert.equal(outer.cards, 3);
  assert.equal(outer.mini.count, 4);
  assert.equal(outer.mini.edges.length, 1);
  assert.ok(outer.stamp);
  assert.equal(index.get("dailyBrd1").miniState, "full", "no sections and no Connections: full after Top");
  assert.ok(changes.some((c) => !c.membership && c.minis.includes("outerBrd1")));
  const n = host.calls.length;
  index.prewarm();
  timers.runAll();
  await flush();
  assert.equal(host.calls.length, n, "a second prewarm reads nothing");
  assert.equal(timers.queue.length, 0, "idle: no timer left");
  index.dispose();
});

test("the atlasPrewarm kill switch stops prewarm", () => {
  const host = fakeHost();
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, flags: { atlasPrewarm: false }, now: () => 0 });
  index.prewarm();
  timers.runAll();
  assert.equal(host.calls.length, 0);
  index.dispose();
});

test("a not-v2 board reads Roam's shapes after Top: native with shapes, empty without", async () => {
  const native = {
    ":diagram/nodes": [
      { ":db/id": 1, ":diagram.node/data": JSON.stringify({ position: { x: 0, y: 0 }, width: 100, height: 60 }), ":diagram.node/block": { ":block/uid": "n1", ":block/string": "Node" } },
    ],
    ":diagram/edges": [],
  };
  const host = fakeHost({ natives: { innerBrd1: native } });
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  const p = index.refresh();
  timers.runOne();
  await p;
  index.ensureMinis(["innerBrd1", "dailyBrd1"]);
  timers.runAll();
  assert.equal(index.get("innerBrd1").kind, "native");
  assert.equal(index.get("innerBrd1").miniState, "full");
  assert.equal(index.get("innerBrd1").mini.rects[0].title, "Node");
  assert.equal(index.get("dailyBrd1").kind, "empty");
  assert.ok(!host.calls.some((c) => c[0] === "native" && c[1] === "outerBrd1"), "a v2 board never reads native");
  assert.ok(!host.calls.some((c) => c[0] === "list" && host.calls.indexOf(c) > 0), "ensureMinis does no Read 1");
  index.dispose();
});

test("ensureMinis puts the asked boards first, in their order; touch makes a mini stale and it is read again", async () => {
  const host = fakeHost();
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  const p = index.refresh();
  timers.runOne();
  await p;
  index.ensureMinis(["dailyBrd1", "outerBrd1"]);
  timers.runAll();
  assert.deepEqual(host.calls.filter((c) => c[0] === "top").map((c) => c[1]), ["dailyBrd1", "outerBrd1"]);
  index.ensureMinis(["dailyBrd1"]);
  timers.runAll();
  assert.equal(host.calls.filter((c) => c[0] === "top").length, 2, "a full mini is not read again");
  index.touch("dailyBrd1");
  assert.equal(index.get("dailyBrd1").miniState, "top");
  assert.equal(host.calls.filter((c) => c[0] === "top").length, 2, "touch reads nothing by itself");
  index.ensureMinis(["dailyBrd1"]);
  timers.runAll();
  assert.equal(host.calls.filter((c) => c[0] === "top").length, 3);
  assert.equal(index.get("dailyBrd1").miniState, "full");
  index.dispose();
});

test("a section budget of 120 rects stops Members reads; six containers a read", async () => {
  const sections = Array.from({ length: 14 }, (_, i) => kid(`sec${i}`, `S${i}`, i, { type: "section", x: i * 600, y: 0, w: 500, h: 400 }));
  const big = Array.from({ length: 30 }, (_, i) => kid(`m${i}`, `m${i}`, i, { x: i, y: i }));
  const members = Object.fromEntries(sections.map((s) => [s[":block/uid"], big]));
  const host = fakeHost({ tops: { outerBrd1: { ":block/uid": "outerBrd1", ":block/string": "{{[[diagram]]}}", ":block/children": sections } }, members });
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  const p = index.refresh();
  timers.runOne();
  await p;
  index.ensureMinis(["outerBrd1"]);
  timers.runAll();
  const reads = host.calls.filter((c) => c[0] === "members").map((c) => c[1].length);
  assert.deepEqual(reads, [6], "14 sections + 6 x 30 members passes 120 after the first read");
  assert.equal(index.get("outerBrd1").miniState, "full");
  assert.equal(index.get("outerBrd1").mini.rects.length, 120);
  index.dispose();
});

test("the reconciliation scan adds a diagram no Read 1 found", async () => {
  const bare = row("bareBrd01", "{{diagram ((x1))}}", { chain: [page("barePg01", "Bare")] });
  const host = fakeHost({ scan: ["bareBrd01", "outerBrd1"], extra: { bareBrd01: bare } });
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  index.prewarm();
  for (let i = 0; i < 6; i += 1) { timers.runAll(); await flush(); }
  assert.ok(index.get("bareBrd01"));
  assert.equal(index.get("bareBrd01").follow, true);
  assert.equal(host.calls.filter((c) => c[0] === "scan").length, 1);
  index.dispose();
});

test("applyMove re-links the moved board and the boards inside it; Undo's exact fields put them back", async () => {
  const host = fakeHost();
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  const p = index.refresh();
  timers.runOne();
  await p;
  const changes = [];
  index.subscribe((c) => changes.push(c));
  const was = index.get("outerBrd1");
  index.applyMove("outerBrd1", { parentUid: "dailyBrd1", order: 4 });
  const outer = index.get("outerBrd1");
  assert.equal(outer.parentUid, "dailyBrd1");
  assert.equal(outer.parent, "dailyBrd1");
  assert.equal(outer.root, "dailyBrd1");
  assert.equal(outer.pageUid, "12-06-2026");
  assert.equal(outer.day, "2026-12-06");
  assert.deepEqual(outer.ancestors, ["dailyBrd1"]);
  assert.deepEqual(outer.orderPath, [0, 4]);
  const inner = index.get("innerBrd1");
  assert.deepEqual(inner.ancestors, ["dailyBrd1", "outerBrd1", "bullet001"]);
  assert.deepEqual(inner.orderPath, [0, 4, 0, 3]);
  assert.equal(inner.root, "dailyBrd1");
  assert.equal(inner.parent, "outerBrd1");
  assert.equal(index.get("dailyBrd1").boards, 1);
  assert.deepEqual(changes.at(-1), { membership: true, minis: [] });
  index.applyMove("outerBrd1", { parentUid: was.parentUid, order: was.order, ancestors: was.ancestors, orderPath: was.orderPath, pageUid: was.pageUid, pageTitle: was.pageTitle });
  const back = index.get("outerBrd1");
  for (const k of ["parentUid", "order", "ancestors", "orderPath", "pageUid", "pageTitle", "day", "parent", "root"]) assert.deepEqual(back[k], was[k], k);
  assert.deepEqual(index.get("innerBrd1").ancestors, ["golfHold1", "outerBrd1", "bullet001"]);
  assert.equal(index.get("dailyBrd1").boards, 0);
  index.applyMove("innerBrd1", { parentUid: "golfPage1", order: 9 });
  assert.deepEqual(index.get("innerBrd1").ancestors, []);
  assert.equal(index.get("innerBrd1").pageTitle, "Golf");
  assert.equal(index.get("innerBrd1").root, null);
  index.dispose();
});

test("dispose leaves no pending timer, drops listeners and ignores later calls", async () => {
  const host = fakeHost();
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  const p = index.refresh();
  timers.runOne();
  await p;
  let heard = 0;
  index.subscribe(() => { heard += 1; });
  index.ensureMinis(["outerBrd1"]);
  const q = index.refresh();
  index.dispose();
  await q;
  assert.equal(timers.live(), 0);
  const n = host.calls.length;
  index.ensureMinis(["innerBrd1"]);
  index.prewarm();
  await index.refresh();
  timers.runAll();
  assert.equal(host.calls.length, n);
  assert.equal(heard, 0);
});

// ---- draft 4 ----

test("draft 4: a row whose chain does not end on a page is left out; a cyclic chain stops at the visited set", () => {
  const orphan = row("orphBrd01", "{{[[diagram]]}}", { chain: [blk("lost0001", "a parent with no page", 0)] });
  assert.equal(entryFromRow(orphan), null, "the chain ends on a block, not a page");
  const loopA = { ":block/uid": "loopA001", ":block/string": "a", ":block/order": 0 };
  const loopB = { ":block/uid": "loopB001", ":block/string": "b", ":block/order": 0, ":block/_children": [loopA] };
  loopA[":block/_children"] = [loopB];
  const cyclic = { ":block/uid": "cycBrd001", ":block/string": "{{[[diagram]]}}", ":block/_children": [loopA] };
  assert.deepEqual(chainOf(cyclic).map((c) => c.uid), ["loopA001", "loopB001"], "each link is visited once");
  assert.equal(entryFromRow(cyclic), null);
  const ok = row("okBrd0001", "{{[[diagram]]}}", { chain: [page("okPage001", "Fine")] });
  const list = entriesFromRows([orphan, cyclic, ok]);
  assert.deepEqual(list.map((e) => e.uid), ["okBrd0001"]);
});

test("R7 A2: cards waits for the section count, then counts the section's cards and not the section, while mini.count grows", async () => {
  const top = { ":block/uid": "outerBrd1", ":block/string": "{{[[diagram]]}}", ":block/children": [
    kid("c1", "card", 1, { x: 0, y: 0, w: 200, h: 100 }),
    kid("s1", "Frame", 0, { type: "section", x: 400, y: 0, w: 500, h: 400 }),
  ] };
  const members = { s1: [kid("m1", "member", 0, { x: 10, y: 10 }), kid("m2", "member 2", 1, { x: 40, y: 10 })] };
  const host = fakeHost({ tops: { outerBrd1: top }, members });
  const timers = manualTimers();
  let t = 0;
  const index = createAtlasIndex({ host, timers, now: () => (t += 10) }); // every read uses up the 8 ms slice
  const p = index.refresh();
  timers.runOne();
  await p;
  index.ensureMinis(["outerBrd1"]);
  timers.runOne();
  const afterTop = index.get("outerBrd1");
  assert.equal(afterTop.miniState, "top");
  assert.equal(afterTop.cards, null, "not known until the section is counted");
  timers.runAll();
  const after = index.get("outerBrd1");
  assert.equal(after.miniState, "full");
  assert.equal(after.mini.count, 4, "the two members joined the mini");
  assert.equal(after.cards, 3, "one loose card and the section's two; the section is not a card");
  index.dispose();
});

test("draft 4: when Top alone fills 120 rects, Members and Connections are skipped and the mini is full", async () => {
  const cards = Array.from({ length: 118 }, (_, i) => kid(`card${i}`, `c${i}`, i + 3, { x: i * 10, y: 0 }));
  const kids = [
    kid("sA", "Frame A", 0, { type: "section", x: 0, y: 500, w: 500, h: 400 }),
    kid("sB", "Frame B", 1, { type: "section", x: 600, y: 500, w: 500, h: 400 }),
    kid("conn", "Connections", 2, { type: "edges" }),
    ...cards,
  ];
  const host = fakeHost({ tops: { outerBrd1: { ":block/uid": "outerBrd1", ":block/string": "{{[[diagram]]}}", ":block/children": kids } } });
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  const p = index.refresh();
  timers.runOne();
  await p;
  index.ensureMinis(["outerBrd1"]);
  timers.runAll();
  assert.equal(host.calls.filter((c) => c[0] === "members").length, 0, "no Members read, sections or Connections");
  const e = index.get("outerBrd1");
  assert.equal(e.miniState, "full");
  assert.equal(e.cards, 118, "R7 A2: the two empty sections and Connections are not cards");
  assert.equal(host.calls.filter((c) => c[0] === "sections").length, 1, "one count read for both sections");
  assert.equal(e.mini.rects.length, 120);
  index.dispose();
});

test("draft 4: sections read with limit 60, the Connections container with limit 120", async () => {
  const top = { ":block/uid": "outerBrd1", ":block/string": "{{[[diagram]]}}", ":block/children": [
    kid("s1", "Frame", 0, { type: "section", x: 0, y: 0, w: 500, h: 400 }),
    kid("conn", "Connections", 1, { type: "edges" }),
  ] };
  const host = fakeHost({ tops: { outerBrd1: top } });
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  const p = index.refresh();
  timers.runOne();
  await p;
  index.ensureMinis(["outerBrd1"]);
  timers.runAll();
  assert.deepEqual(host.calls.filter((c) => c[0] === "members"), [["members", ["s1"], 60], ["members", ["conn"], 120]]);
  index.dispose();
});

test("D7: a diagram written inside a sentence takes the text around it as its name; both displayName copies agree", async () => {
  const { atlasTitle } = await import("../src/model/atlas-index.js");
  const layout = await import("../src/model/atlas-layout.js");
  const inSentence = entryFromRow(row("sentBrd01", "Plan for the  {{[[diagram]]}}\n spring  beds", { chain: [golf] }));
  assert.equal(inSentence.title, "Plan for the spring beds");
  assert.equal(displayName(inSentence), "Plan for the spring beds");
  assert.deepEqual(layout.displayName(inSentence), { text: "Plan for the spring beds", dim: false });
  assert.equal(isDimName(inSentence), false);
  assert.equal(atlasTitle("{{[[diagram]]:Own title}}"), "Own title", "the board's own title wins");
  assert.equal(atlasTitle("{{[[diagram]]}}"), "", "a bare macro stays untitled");
  assert.equal(atlasTitle("see {{diagram: Inner}} here"), "see here");
  assert.equal(atlasTitle("before {{[[diagram]] ((abcDEF123))}} after"), "before after");
  const bare = entryFromRow(row("bareBrd01", "{{[[diagram]]}}", { chain: [golf] }));
  assert.equal(displayName(bare), "Untitled");
  assert.deepEqual(layout.displayName(bare), { text: "Untitled", dim: true });
});

// ---- Atlas levels: names (docs/spec-plexus-levels.md sections 3 and 13) ----

test("the budget loop gives a solo job a slice of its own", () => {
  const timers = manualTimers();
  const ran = [];
  const mk = (name, solo = false) => { const f = () => ran.push(name); if (solo) f.solo = true; return f; };
  const jobs = [mk("a"), mk("b"), mk("q", true), mk("c"), mk("d")];
  const next = () => jobs.shift() ?? null;
  next.peek = () => jobs.length > 0;
  next.peekSolo = () => jobs.length > 0 && jobs[0].solo === true;
  const slices = [];
  const loop = createBudgetLoop({ idle: (fn) => timers.idle(fn), now: () => 0, next, onSlice: (s) => slices.push(s.ran) });
  loop.kick();
  timers.runAll();
  assert.deepEqual(ran, ["a", "b", "q", "c", "d"]);
  assert.deepEqual(slices, [2, 1, 2], "the slice ends before the solo job and right after it");
  loop.dispose();
});

test("the budget loop with an idle that runs at once still runs later kicks", () => {
  const ran = [];
  const jobs = [];
  const next = () => jobs.shift() ?? null;
  next.peek = () => jobs.length > 0;
  const loop = createBudgetLoop({ idle: (fn) => { fn(); return () => {}; }, now: () => 0, next });
  jobs.push(() => ran.push(1));
  loop.kick();
  jobs.push(() => ran.push(2));
  loop.kick();
  assert.deepEqual(ran, [1, 2]);
  loop.dispose();
});

const alphaPage = page("projPg01", "Projects/Alpha");
const NAME_ROWS = [
  ...ROWS,
  row("projBrd01", "{{[[diagram]]:Plan}}", { chain: [alphaPage] }),
  row("areaBrd01", "{{[[diagram]]:Home}}", { chain: [page("areaPg01", "Areas/Home/Kitchen")] }),
];
function namesHost({ titles = ["Projects/Alpha", "Projects/Beta/Notes", "Areas/Home/Kitchen"], pages = ["Projects", "Golf"], ...rest } = {}) {
  const host = fakeHost({ rows: NAME_ROWS, ...rest });
  host.titles = titles;
  host.pages = new Set(pages);
  host.listNamespaceTitles = function listNamespaceTitles() { this.calls.push(["names"]); return this.titles; };
  host.pagesExist = function pagesExist(list) { this.calls.push(["exists", list]); return list.filter((t) => this.pages.has(t)); };
  return host;
}
const callKinds = (host) => host.calls.map((c) => c[0]);

test("refresh: Read 1 in its task, then the names query alone in a later slice, the build, then pagesExist", async () => {
  const host = namesHost();
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  const changes = [];
  index.subscribe((c) => changes.push(c));
  assert.equal(index.names().loaded(), false);
  const p = index.refresh();
  timers.runOne();
  await p;
  assert.deepEqual(callKinds(host), ["list"], "never in the task of Read 1");
  timers.runOne();
  assert.deepEqual(callKinds(host), ["list", "names"], "the query is a slice of its own");
  timers.runAll();
  assert.deepEqual(callKinds(host), ["list", "names", "exists"]);
  assert.deepEqual(host.calls[2][1].sort(), ["Areas", "Projects"], "first parts of namespaced diagram pages");
  const names = index.names();
  assert.equal(names.loaded(), true);
  assert.equal(names.has("Projects/Alpha"), true);
  assert.equal(names.has("Projects/Beta"), false);
  assert.equal(names.has("Projects"), true);
  assert.equal(names.has("Areas"), false);
  assert.equal(names.has("Golf"), true, "a diagram's page");
  assert.deepEqual(names.kids("Projects"), ["Projects/Alpha", "Projects/Beta"]);
  assert.deepEqual(changes.filter((c) => c.names), [{ names: true }], "one change, after the last slice");
  assert.equal(timers.live(), 0, "idle: no timer left");
  index.dispose();
});

test("names are read at most once in 10 s, unless forced or touched; unchanged titles are no change", async () => {
  let clock = 0;
  const host = namesHost();
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => clock });
  const heard = [];
  index.subscribe((c) => { if (c.names) heard.push(c); });
  const settle = async () => { for (let i = 0; i < 5; i += 1) { timers.runAll(); await flush(); } };
  index.refresh();
  await settle();
  const queries = () => host.calls.filter((c) => c[0] === "names").length;
  assert.equal(queries(), 1);
  assert.equal(heard.length, 1);
  const ver = index.names().ver();
  clock += NAMES_EVERY_MS - 1;
  index.refresh();
  await settle();
  assert.equal(queries(), 1, "a focus refresh inside 10 s reads no names");
  assert.equal(await index.readNames(), false);
  assert.equal(queries(), 1);
  const forced = index.readNames({ force: true });
  await settle();
  assert.equal(await forced, false, "the same titles: no change");
  assert.equal(queries(), 2);
  assert.equal(index.names().ver(), ver, "the build was skipped");
  assert.equal(heard.length, 1, "no { names: true } without a change");
  index.touchNames();
  host.titles = [...host.titles, "Projects/Gamma"];
  const touched = index.readNames();
  await settle();
  assert.equal(await touched, true);
  assert.equal(queries(), 3);
  assert.equal(index.names().has("Projects/Gamma"), true);
  assert.equal(heard.length, 2);
  clock += NAMES_EVERY_MS;
  index.refresh();
  await settle();
  assert.equal(queries(), 4, "10 s later a refresh reads them again");
  index.dispose();
});

test("3,500 titles are built in slices of 8 ms at most, one idle job each, before pagesExist", async () => {
  let clock = 0;
  const titles = Array.from({ length: 2401 }, (_, i) => `Library/Book ${i}`);
  for (let i = 0; i < 1099; i += 1) titles.push(`Areas/Area ${i}/Note`);
  const host = namesHost({ titles });
  const timers = manualTimers();
  // Each read of the clock is 1 ms: the build checks the clock every 64 titles.
  const index = createAtlasIndex({ host, timers, now: () => clock++ });
  const p = index.readNames({ force: true });
  timers.runOne();
  assert.deepEqual(callKinds(host), ["names"]);
  let buildSlices = 0;
  const loadedAfter = [];
  while (!host.calls.some((c) => c[0] === "exists") && timers.queue.length) {
    const before = clock;
    timers.runOne();
    if (!host.calls.some((c) => c[0] === "exists")) {
      buildSlices += 1;
      assert.ok(clock - before <= 8 + 3, `slice ${clock - before} ms`);
      loadedAfter.push(index.names().loaded());
    }
    assert.ok(buildSlices < 200);
  }
  assert.ok(buildSlices > 1, `${buildSlices} build slices`);
  // No entries here, so the existence step asks nothing and shows up as one more slice.
  const firstTrue = loadedAfter.indexOf(true);
  assert.ok(firstTrue > 1, "several slices before the tree answers");
  assert.ok(loadedAfter.slice(0, firstTrue).every((v) => v === false), "the tree answers from a complete load only");
  assert.equal(await p, true);
  assert.equal(index.names().count("Library"), 2401);
  index.dispose();
});

test("prewarm reads names after Read 1, never in its task, and before the thumbnails", async () => {
  const host = namesHost();
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  index.prewarm();
  timers.runOne();
  await flush();
  assert.deepEqual(callKinds(host), ["list"]);
  timers.runOne();
  assert.deepEqual(callKinds(host), ["list", "names"]);
  for (let i = 0; i < 5; i += 1) { timers.runAll(); await flush(); }
  const kinds = callKinds(host);
  assert.ok(kinds.indexOf("exists") < kinds.indexOf("top"), "the names read finishes first");
  assert.equal(kinds.filter((k) => k === "names").length, 1);
  index.dispose();
});

test("noteCreated adds the title at once with no read, to the tree and to created(); noteKnown records a check", async () => {
  const host = namesHost();
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  const heard = [];
  index.subscribe((c) => { if (c.names) heard.push(c); });
  const before = index.created();
  assert.equal(before.size, 0);
  assert.equal(index.noteCreated("Projects/Alpha/Ideas"), true);
  assert.equal(host.calls.length, 0, "no read");
  assert.equal(timers.queue.length, 0);
  assert.equal(index.names().has("Projects/Alpha/Ideas"), true);
  assert.deepEqual(index.names().kids("Projects/Alpha"), ["Projects/Alpha/Ideas"]);
  assert.notEqual(index.created(), before, "a new Set when it changes");
  assert.deepEqual([...index.created()], ["Projects/Alpha/Ideas"]);
  assert.equal(heard.length, 1);
  assert.equal(index.noteCreated("Projects/Alpha/Ideas"), false);
  assert.equal(heard.length, 1, "no change, no event");
  assert.equal(index.noteKnown("Reading", true), true);
  assert.equal(index.names().has("Reading"), true);
  assert.equal(index.noteKnown("Reading", true), false);
  assert.equal(index.noteKnown("Projects/Old", false), true);
  assert.equal(index.names().has("Projects/Old"), false);
  assert.equal(heard.length, 3);
  assert.equal(index.created().has("Reading"), false, "known is not made here");
  index.dispose();
});

test("pagesExist asks for first parts of titles made here that are not a diagram's page", async () => {
  const host = namesHost();
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  index.noteCreated("Inbox/Later");
  index.noteCreated("Projects/Alpha/Ideas");
  const p = index.refresh();
  for (let i = 0; i < 5; i += 1) { timers.runAll(); await flush(); }
  await p;
  const asked = host.calls.find((c) => c[0] === "exists")[1].sort();
  assert.deepEqual(asked, ["Areas", "Inbox", "Projects"]);
  assert.equal(index.names().has("Inbox"), false);
  assert.equal(index.names().has("Inbox/Later"), true, "made here, kept across the load");
  index.dispose();
});

test("a failed pagesExist marks nothing missing; a host with no names reads nothing; dispose ends a read", async () => {
  const host = namesHost();
  host.pagesExist = () => { throw new Error("db"); };
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  const p = index.readNames();
  timers.runAll();
  await p;
  assert.equal(index.names().has("Areas"), null);
  index.dispose();

  const bare = fakeHost();
  const t2 = manualTimers();
  const i2 = createAtlasIndex({ host: bare, timers: t2, now: () => 0 });
  assert.equal(await i2.readNames({ force: true }), false);
  assert.equal(t2.queue.length, 0);
  i2.dispose();

  const h3 = namesHost();
  const t3 = manualTimers();
  const i3 = createAtlasIndex({ host: h3, timers: t3, now: () => 0 });
  const q = i3.readNames();
  assert.equal(i3.readNames(), q, "one read at a time");
  i3.dispose();
  assert.equal(await q, false);
  assert.equal(t3.live(), 0, "dispose leaves nothing");
  t3.runAll();
  assert.equal(h3.calls.length, 0);
});

// ---- fix round E, R5: a diagram's page is a known page (spec section 3)

test("R5: a namespaced page that gets its first diagram inside the 10 s throttle is a known page; so is one after a failed names read", async () => {
  let clock = 0;
  const host = namesHost();
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => clock });
  const settle = async () => { for (let i = 0; i < 5; i += 1) { timers.runAll(); await flush(); } };
  index.refresh();
  await settle();
  assert.equal(index.names().has("Projects/Delta"), false, "the names were read before the page existed");
  // 3 s later the page gets a whiteboard; the Atlas opens again (Read 1, no names read inside 10 s).
  clock += 3000;
  host.rows = [...host.rows, row("deltaBrd1", "{{[[diagram]]:Delta}}", { chain: [page("deltaPg01", "Projects/Delta")] })];
  index.touchAll();
  index.refresh();
  await settle();
  assert.equal(host.calls.filter((c) => c[0] === "names").length, 1, "no second names read");
  assert.equal(index.names().has("Projects/Delta"), true, "a diagram's page is a known page");
  // The names read fails (the host answers []): diagram pages still answer true.
  host.listNamespaceTitles = function listNamespaceTitles() { this.calls.push(["names"]); return []; };
  const failed = index.readNames({ force: true });
  await settle();
  await failed;
  assert.equal(index.names().has("Projects/Alpha"), true);
  assert.equal(index.names().has("Projects/Delta"), true);
  assert.equal(index.names().has("Projects/Beta/Notes"), false, "a title with no diagram goes with the failed read");
  index.dispose();
});

test("R5: a move onto a page the names do not list makes it a known page; Read 1 with nothing new emits no { names: true }", async () => {
  let clock = 0;
  const host = namesHost();
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => clock });
  const heard = [];
  index.subscribe((c) => { if (c.names) heard.push(c); });
  const settle = async () => { for (let i = 0; i < 5; i += 1) { timers.runAll(); await flush(); } };
  index.refresh();
  await settle();
  assert.equal(heard.length, 1);
  clock += 1000;
  index.touchAll();
  index.refresh();
  await settle();
  assert.equal(heard.length, 1, "Read 1 brings nothing new: no { names: true }");
  const forced = index.readNames({ force: true });
  await settle();
  assert.equal(await forced, false, "a forced re-read that changes nothing reports no change");
  assert.equal(heard.length, 1);
  assert.equal(index.names().has("Projects/Gamma"), false);
  index.applyMove("projBrd01", { parentUid: "gammaPg01", order: 0, ancestors: [], orderPath: [0], pageUid: "gammaPg01", pageTitle: "Projects/Gamma" });
  assert.equal(index.get("projBrd01").pageTitle, "Projects/Gamma");
  assert.equal(index.names().has("Projects/Gamma"), true, "the page it moved to is a known page");
  index.dispose();
});

test("A5: a page noted as existing shows under its parent at once, and a later load that lacks it shows it gone", async () => {
  let clock = 0;
  const host = namesHost({ titles: ["Projects/Beta/Notes", "Areas/Home/Kitchen"] });
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => clock });
  const settle = async () => { for (let i = 0; i < 5; i += 1) { timers.runAll(); await flush(); } };
  index.noteKnown("Projects/Gamma", true);
  assert.equal(index.names().has("Projects/Gamma"), true, "before any load: the caller's word");
  assert.ok(index.names().kids("Projects").includes("Projects/Gamma"), "under its parent until a load");
  index.refresh();
  await settle();
  assert.equal(index.names().has("Projects/Gamma"), false, "the load does not list it: deleted or renamed");
  assert.equal(index.names().kids("Projects").includes("Projects/Gamma"), false, "its chip goes");

  // Noted after a load, then deleted: the next completed load (same list as before) takes it away again.
  host.titles = ["Projects/Beta/Notes", "Areas/Home/Kitchen", "Projects/Delta"];
  clock += NAMES_EVERY_MS + 1;
  index.refresh();
  await settle();
  assert.equal(index.names().has("Projects/Delta"), true);
  index.noteKnown("Projects/Delta", true);
  host.titles = ["Projects/Beta/Notes", "Areas/Home/Kitchen"];
  clock += NAMES_EVERY_MS + 1;
  index.refresh();
  await settle();
  assert.equal(index.names().has("Projects/Delta"), false);
  assert.equal(index.names().kids("Projects").includes("Projects/Delta"), false);

  // Made here stays across loads.
  index.noteCreated("Projects/Epsilon");
  clock += NAMES_EVERY_MS + 1;
  index.refresh();
  await settle();
  assert.equal(index.names().has("Projects/Epsilon"), true);
  index.dispose();
});

test("A6: a board edited outside a session reads its thumbnail again; an empty or native kind waits for that read", async () => {
  const { createFakeRoam } = await import("./fixtures/fake-roam.js");
  const { createHost } = await import("../src/host/roam.js");
  const fake = createFakeRoam({ pullMany: true });
  fake.seedPage({ title: "diagram", uid: "diagramPg" });
  fake.seedPage({
    title: "Projects/Alpha",
    uid: "alphaPg01",
    children: [
      {
        uid: "outer001",
        string: "{{[[diagram]]:Outer}}",
        props: { plexus: { v: 2 } },
        children: [
          { uid: "card0001", string: "a card", props: { plexus: { x: 0, y: 0, w: 200, h: 100 } } },
          { uid: "inner001", string: "{{[[diagram]]:Inner}}", props: { plexus: { v: 2, x: 300, y: 0, w: 320, h: 220 } } },
        ],
      },
      { uid: "roamBrd1", string: "{{[[diagram]]:Roam one}}", children: [{ uid: "rkid0001", string: "a note" }] },
    ],
  });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  const settle = async () => { for (let i = 0; i < 8; i += 1) { timers.runAll(); await flush(); } };
  const all = async () => { index.ensureMinis(index.entries().map((e) => e.uid)); await settle(); };
  index.refresh();
  await settle();
  await all();
  const outer = () => index.get("outer001");
  const roam = () => index.get("roamBrd1");
  assert.equal(outer().miniState, "full");
  assert.equal(outer().boards, 1);
  assert.equal(outer().cards, 1, "R7 A2: the nested board is not a card");
  assert.equal(roam().kind, "empty");
  assert.equal(roam().miniState, "full");

  // The nested board is deleted in Roam's outline; shapes are added to the empty diagram in Roam's editor.
  fake.dropTree("inner001");
  fake.quiet("roamBrd1", {
    diagram: { nodes: [{ id: 1, blockUid: "rkid0001", data: { position: { x: 0, y: 0 }, width: 120, height: 60 } }], edges: [] },
    editTime: 987654,
  });
  const reads = () => fake.pullLog?.length ?? 0;
  fake.pullLog = [];
  const p = index.refresh();
  timers.runOne();
  await p;
  assert.equal(outer().boards, 0);
  assert.equal(outer().miniState, "top", "stale: read again on the next ensureMinis");
  assert.equal(roam().kind, "roam", "no longer empty: the next read decides");
  assert.equal(roam().miniState, "top");
  assert.ok(!fake.pullLog.some((p) => /children/.test(p.pattern) && p.entity?.[1] === "outer001" && !/_refs/.test(p.pattern)), "no thumbnail read at refresh time");
  fake.pullLog = null;
  void reads;
  await all();
  assert.equal(outer().miniState, "full");
  assert.equal(outer().cards, 1, "still the one card after the nested board is deleted");
  assert.equal(outer().mini.rects.length, 1, "the deleted board is gone from the thumbnail");
  assert.equal(roam().kind, "native");
  index.dispose();
});

test("Fix R3 live L1 (N5): applyTitle renames one entry at once, tells subscribers, and reads nothing", async () => {
  const host = fakeHost();
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers, now: () => 0 });
  const p = index.refresh();
  timers.runOne();
  await p;
  const uid = "outerBrd1";
  const before = index.entries();
  host.calls.length = 0;
  const changes = [];
  index.subscribe((c) => changes.push(c));
  index.applyTitle(uid, "Hepta Bee");
  assert.equal(index.get(uid).title, "Hepta Bee");
  assert.equal(displayName(index.get(uid)), "Hepta Bee");
  assert.equal(changes.length, 1, "the finder and the Atlas repaint");
  assert.deepEqual(host.calls, [], "no read");
  for (const e of index.entries()) if (e.uid !== uid) assert.equal(e, before.find((b) => b.uid === e.uid), "other entries unchanged");
  index.applyTitle(uid, "Hepta Bee");
  assert.equal(changes.length, 1, "the same name is no change");
  index.applyTitle("missing01", "x");
  assert.equal(changes.length, 1);
  index.dispose();
});
