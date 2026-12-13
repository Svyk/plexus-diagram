// SW5-C: cold start, Roam reads and board snapshots on a 1,579-card board.
// 1. The All diagrams prewarm waits for boards to be quiet (createQuietIdle) and the index's slices stop at 6 ms.
// 2. host.linkRows and host.cardStats answer unchanged targets from their caches and read only new or changed ones.
// 3. boardsnap's readStyle asks an inline style only for the names it lists, with the same output.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { ATLAS_QUIET_MS, createQuietIdle } from "../src/feature.js";
import { ATLAS_SLICE_MS, SLICE_MS, createAtlasIndex, createBudgetLoop } from "../src/model/atlas-index.js";
import { captureFace, fnv } from "../src/model/boardsnap.js";
import { createHost } from "../src/host/roam.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

// ---- 1. atlas prewarm --------------------------------------------------------------------------------------------

function fakeTimers() {
  let t = 0;
  const timers = new Map();
  let id = 0;
  return {
    now: () => t,
    setTimer(fn, ms) { id += 1; timers.set(id, { fn, at: t + ms }); return id; },
    clearTimer(h) { timers.delete(h); },
    advance(ms) {
      const end = t + ms;
      for (;;) {
        let next = null;
        for (const [h, x] of timers) if (x.at <= end && (!next || x.at < next[1].at)) next = [h, x];
        if (!next) break;
        timers.delete(next[0]);
        t = next[1].at;
        next[1].fn();
      }
      t = end;
    },
    pending: () => timers.size,
  };
}

test("SW5-C atlas: the prewarm idle waits ATLAS_QUIET_MS after a board opens, and a later open pushes it back", () => {
  const clock = fakeTimers();
  let busyAt = 0;
  const asked = [];
  const quiet = createQuietIdle({
    idle: (fn) => { asked.push(fn); return () => {}; },
    busyAt: () => busyAt,
    open: () => false,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  const run = () => {};
  quiet(run);
  assert.equal(asked.length, 0, "nothing is asked while the board is opening");
  clock.advance(ATLAS_QUIET_MS - 1000);
  busyAt = clock.now(); // a crumb back, a nested board, full screen
  clock.advance(1500);
  assert.equal(asked.length, 0, "the quiet starts again from the later open");
  clock.advance(ATLAS_QUIET_MS);
  assert.deepEqual(asked, [run], "then one idle slice is asked for");
  assert.ok(ATLAS_QUIET_MS >= 3000 && ATLAS_QUIET_MS <= 4000);
});

test("SW5-C atlas: with the Atlas open the idle is asked at once; cancel stops the wait", () => {
  const clock = fakeTimers();
  let open = true;
  const asked = [];
  let cancelled = 0;
  const quiet = createQuietIdle({
    idle: (fn) => { asked.push(fn); return () => { cancelled += 1; }; },
    busyAt: () => clock.now(),
    open: () => open,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  const cancelOpen = quiet(() => {});
  assert.equal(asked.length, 1, "the user asked for the Atlas: no wait");
  cancelOpen();
  assert.equal(cancelled, 1, "cancel reaches the inner idle");
  open = false;
  const cancel = quiet(() => {});
  assert.equal(clock.pending(), 1, "a timer waits for the quiet");
  cancel();
  assert.equal(clock.pending(), 0, "cancel clears it");
  clock.advance(ATLAS_QUIET_MS * 2);
  assert.equal(asked.length, 1, "nothing asked after cancel");
});

test("SW5-C atlas: no board opened yet means no wait", () => {
  const asked = [];
  const quiet = createQuietIdle({ idle: (fn) => { asked.push(fn); return null; }, busyAt: () => -Infinity });
  quiet(() => {});
  assert.equal(asked.length, 1);
});

test("SW5-C atlas: feature.js arms the Atlas controller with the quiet idle and still never spells the Atlas prefix", () => {
  const src = readFileSync(new URL("../src/feature.js", import.meta.url), "utf8");
  assert.match(src, /idle: atlasIdle,/);
  assert.match(src, /createQuietIdle\(\{/);
  assert.equal(src.includes("pxd-atlas"), false);
  assert.equal(/from\s+"\.\/model\/atlas-index\.js"/.test(src), false, "the index stays in the lazy piece");
  const marks = src.match(/boardBusyAt = Date\.now\(\);/g) || [];
  assert.ok(marks.length >= 3, `every board open marks the board busy (${marks.length})`);
});

test("SW5-C atlas: the index's slices stop at ATLAS_SLICE_MS (<= 6 ms); the generic loop default is unchanged", () => {
  assert.ok(ATLAS_SLICE_MS <= 6);
  assert.equal(SLICE_MS, 8);
  let t = 0;
  const queue = [];
  const jobs = Array.from({ length: 9 }, () => () => { t += 2; });
  const next = () => jobs.shift() ?? null;
  next.peek = () => jobs.length > 0;
  const slices = [];
  const loop = createBudgetLoop({ idle: (fn) => { queue.push(fn); return () => {}; }, now: () => t, next, budgetMs: ATLAS_SLICE_MS, onSlice: (s) => slices.push(s) });
  loop.kick();
  while (queue.length) queue.shift()();
  assert.deepEqual(slices.map((s) => s.ran), [3, 3, 3]);
  assert.ok(slices.every((s) => s.ms <= ATLAS_SLICE_MS), JSON.stringify(slices));
});

test("SW5-C atlas: a short real idle period ends the slice sooner; one read always runs", () => {
  let t = 0;
  const queue = [];
  const jobs = Array.from({ length: 6 }, () => () => { t += 2; });
  const next = () => jobs.shift() ?? null;
  next.peek = () => jobs.length > 0;
  const slices = [];
  const loop = createBudgetLoop({ idle: (fn) => { queue.push(fn); return () => {}; }, now: () => t, next, budgetMs: ATLAS_SLICE_MS, onSlice: (s) => slices.push(s.ran) });
  loop.kick();
  queue.shift()({ timeRemaining: () => 3, didTimeout: false });
  queue.shift()({ timeRemaining: () => 0, didTimeout: true });
  while (queue.length) queue.shift()();
  assert.deepEqual(slices, [2, 1, 3]);
});

test("SW5-C atlas: the names build of 3,500 titles runs in slices of ATLAS_SLICE_MS", async () => {
  let clock = 0;
  const titles = Array.from({ length: 2401 }, (_, i) => `Library/Book ${i}`);
  for (let i = 0; i < 1099; i += 1) titles.push(`Areas/Area ${i}/Note`);
  const queue = [];
  const timers = { idle: (fn) => { queue.push(fn); return () => {}; }, task: (fn) => { queue.push(fn); return () => {}; } };
  let exists = false;
  const host = { listNamespaceTitles: () => titles, pagesExist: () => { exists = true; return []; }, listDiagramBlocks: () => [] };
  const index = createAtlasIndex({ host, timers, now: () => clock++ });
  const p = index.readNames({ force: true });
  queue.shift()(); // the query
  let n = 0;
  while (!exists && queue.length) {
    const before = clock;
    queue.shift()();
    if (!exists) {
      n += 1;
      assert.ok(clock - before <= ATLAS_SLICE_MS + 3, `slice ${clock - before} ms`);
    }
    assert.ok(n < 400);
  }
  while (queue.length) queue.shift()();
  await p;
  assert.ok(n > 1);
  index.dispose();
});

// ---- 2. Roam reads -----------------------------------------------------------------------------------------------

const LINK_REFS_PULL = "[:db/id {(limit :block/_refs nil) [:db/id :edit/time]}]";

// A graph of N page cards T0..T(N-1) on board "brd". Page Ti holds source block S(i) that refs T(i+1). Reads are logged.
function linkGraph(n) {
  const fake = createFakeRoam({ pullMany: true });
  const BOARD = 1;
  const titleEid = new Map();
  const titleOf = new Map();
  for (let i = 0; i < n; i += 1) { titleEid.set(`T${i}`, 10 + i); titleOf.set(10 + i, `T${i}`); }
  const refs = new Map(); // target eid -> [src eid]
  const srcs = new Map(); // src eid -> { page, string, to }
  const addSource = (src, page, to, editTime = 1) => {
    srcs.set(src, { page, string: `see [[${titleOf.get(to)}]]`, to, editTime });
    if (!refs.has(to)) refs.set(to, []);
    refs.get(to).push(src);
  };
  const editSource = (src, string, editTime) => {
    const rec = srcs.get(src);
    if (!rec) return;
    rec.string = string;
    rec.editTime = editTime;
  };
  for (let i = 0; i + 1 < n; i += 1) addSource(1000 + i, 10 + i, 10 + i + 1);
  const log = [];
  const eidOf = (entity) => {
    if (typeof entity === "number") return entity;
    if (Array.isArray(entity) && entity[0] === ":node/title") return titleEid.get(entity[1]) ?? null;
    if (Array.isArray(entity) && entity[0] === ":block/uid") return entity[1] === "brd" ? BOARD : null;
    return null;
  };
  const statsNode = (e) => ({
    ":db/id": e,
    ":block/_refs": (refs.get(e) || []).map((s) => ({ ":db/id": s, ":block/parents": [{ ":db/id": srcs.get(s).page, ":block/string": "" }] })),
  });
  const pull = (pattern, entity) => {
    const p = String(pattern);
    const e = eidOf(entity);
    if (e == null) return null;
    if (p === "[:db/id]") return { ":db/id": e };
    if (p === LINK_REFS_PULL) {
      const list = refs.get(e) || [];
      return list.length ? { ":db/id": e, ":block/_refs": list.map((s) => ({ ":db/id": s, ":edit/time": srcs.get(s)?.editTime ?? 1 })) } : { ":db/id": e };
    }
    if (p.startsWith("[:db/id :block/uid :block/string {:block/page")) {
      const s = srcs.get(e);
      if (!s) return null;
      return {
        ":db/id": e, ":block/uid": `s${e}`, ":block/string": s.string,
        ":block/page": { ":db/id": s.page }, ":block/parents": [{ ":db/id": s.page }],
        ":block/_children": [{ ":db/id": s.page, ":node/title": titleOf.get(s.page) }],
      };
    }
    if (p.includes("(limit :block/_parents nil)")) return statsNode(e);
    return null;
  };
  const data = {
    ...fake.api.data,
    pull(pattern, entity) { log.push({ kind: "pull", pattern: String(pattern) }); return pull(pattern, entity); },
    pull_many(pattern, entities) { log.push({ kind: "many", pattern: String(pattern), n: entities.length }); return entities.map((x) => pull(pattern, x)); },
    q: () => [],
    fast: { q: () => [] },
  };
  const api = { ...fake.api, data };
  const host = createHost({ api, storage: fake.storage, graph: "g" });
  const targets = Array.from({ length: n }, (_, i) => 10 + i);
  return { fake, host, log, BOARD, targets, addSource, editSource, titleEid };
}
const srcPulls = (log) => log.filter((x) => x.kind === "many" && x.pattern.startsWith("[:db/id :block/uid :block/string {:block/page"));
const statsPulls = (log) => log.filter((x) => x.kind === "many" && x.pattern.includes("(limit :block/_parents nil)"));

test("SW5-C linkRows: a second read of the same cards reads only the reverse refs, with the same rows", () => {
  const g = linkGraph(40);
  const eids = new Set(g.targets);
  const first = g.host.linkRows(g.BOARD, eids, g.targets);
  assert.equal(first.length, 39, "T(i) -> T(i+1) for every card but the last");
  assert.equal(srcPulls(g.log).reduce((a, x) => a + x.n, 0), 39);
  g.log.length = 0;
  const again = g.host.linkRows(g.BOARD, eids, g.targets);
  assert.deepEqual(again, first, "byte-identical rows from the cache");
  assert.equal(srcPulls(g.log).length, 0, "full screen / crumb back: no source pull");
  assert.ok(g.log.some((x) => x.pattern === LINK_REFS_PULL), "the reverse refs are still read (they validate the cache)");
  again[0][3] = "mutated";
  assert.notEqual(g.host.linkRows(g.BOARD, eids, g.targets)[0][3], "mutated", "callers get copies");
});

test("SW5-C linkRows: an added card reads only its own sources; a new ref re-reads only its target", () => {
  const g = linkGraph(41);
  const forty = g.targets.slice(0, 40);
  g.host.linkRows(g.BOARD, new Set(forty), forty);
  g.log.length = 0;
  const all = g.host.linkRows(g.BOARD, new Set(g.targets), g.targets);
  const pulled = srcPulls(g.log);
  assert.equal(pulled.length, 1);
  assert.equal(pulled[0].n, 1, "add-card: the new card's one source, not 40");
  assert.equal(all.length, 40);
  // A block on T3 now also refs T20: only T20's rows are read again.
  g.addSource(5000, 13, 30);
  g.log.length = 0;
  const after = g.host.linkRows(g.BOARD, new Set(g.targets), g.targets);
  assert.equal(srcPulls(g.log).reduce((a, x) => a + x.n, 0), 2, "T20's two sources");
  assert.equal(after.length, 41);
  assert.ok(after.some((r) => r[0] === 13 && r[1] === 30 && r[2] === "s5000"));
});

test("SW5-C linkRows: cached rows still go through this call's card set", () => {
  const g = linkGraph(10);
  g.host.linkRows(g.BOARD, new Set(g.targets), g.targets);
  const fewer = new Set(g.targets.filter((e) => e !== 12));
  g.log.length = 0;
  const rows = g.host.linkRows(g.BOARD, fewer, g.targets);
  assert.equal(srcPulls(g.log).length, 0);
  assert.ok(rows.every((r) => fewer.has(r[0])), "no row starts at a card that left");
  assert.equal(rows.length, 8);
  // A fresh host reads the same rows.
  const h = linkGraph(10);
  assert.deepEqual(h.host.linkRows(h.BOARD, fewer, h.targets), rows);
});

test("SW5-C linkRows: editing an existing ref (:edit/time change) or an external block busts the cache immediately", async () => {
  const g = linkGraph(10);
  const eids = new Set(g.targets);
  const first = g.host.linkRows(g.BOARD, eids, g.targets);
  assert.equal(first.find((r) => r[2] === "s1002")[3], "see [[T3]]");
  g.log.length = 0;
  // Editing the label/attribute on an existing referencing block keeps the same source eid but bumps :edit/time.
  g.editSource(1002, "Causes:: [[T3]]", 2);
  const afterEdit = g.host.linkRows(g.BOARD, eids, g.targets);
  assert.equal(afterEdit.find((r) => r[2] === "s1002")[3], "Causes:: [[T3]]", "edited source string is read immediately");
  assert.equal(srcPulls(g.log).reduce((a, x) => a + x.n, 0), 1, "only the edited target's source was re-read");
  // An external host.moveBlock clears cached rows even without an :edit/time change on the referencing block.
  g.fake.seedPage({ title: "ExtA", uid: "extPageA", children: [{ uid: "extParent", string: "Owner::" }] });
  g.fake.seedPage({ title: "ExtB", uid: "otherPage" });
  g.editSource(1004, "Owner:: [[T5]]", 1); // same editTime as before
  g.log.length = 0;
  await g.host.moveBlock("extParent", "otherPage", 0);
  const afterMove = g.host.linkRows(g.BOARD, eids, g.targets);
  assert.equal(afterMove.find((r) => r[2] === "s1004")[3], "Owner:: [[T5]]", "external move busted linkRowsCache");
  assert.ok(srcPulls(g.log).length > 0);
});

test("SW5-C cardStats: a repeat read of the same cards answers from the cache; a new card still reads every target", () => {
  const g = linkGraph(30);
  const t = (i) => ({ kind: "page", title: `T${i}` });
  const list = Array.from({ length: 29 }, (_, i) => t(i));
  const first = g.host.cardStats(list, { boardUid: "brd" });
  assert.equal(first.size, 29);
  assert.equal(first.get("page:T5").refs, 1);
  assert.equal(statsPulls(g.log).length, 1);
  g.log.length = 0;
  const again = g.host.cardStats(list, { boardUid: "brd" });
  assert.deepEqual([...again], [...first]);
  assert.equal(statsPulls(g.log).length, 0, "fullscreen-in / crumb-back: no stats read");
  // TODO and DONE counts of unchanged cards can move with an edit; the whole read keeps them current (pxd26).
  g.log.length = 0;
  const plus = g.host.cardStats([...list, t(29)], { boardUid: "brd" });
  assert.equal(statsPulls(g.log)[0].n, 30);
  assert.deepEqual(plus.get("page:T29"), { refs: 1, boards: 0, open: 0, done: 0 });
});

test("SW5-C roam.js: idle slices are 6 ms, an open keeps stats younger than 30 s, ref outlines join in 4 ms parts", () => {
  const src = readFileSync(new URL("../src/host/roam.js", import.meta.url), "utf8");
  assert.match(src, /const IDLE_SLICE_MS = 6;/);
  assert.match(src, /const IDLE_RESERVE_MS = 1;/);
  assert.match(src, /const STATS_KEEP_MS = 30000;/);
  assert.match(src, /const REFS_ADD_MS = 4;/);
  assert.match(src, /const LINK_ROWS_TTL_MS = 30000;/);
  assert.match(src, /const dropStats = \(boardUid, keepMs = STATS_KEEP_MS\)/);
  assert.equal(/\{:block\/(children|_refs|_parents) /.test(src), false, "no bare children/_refs/_parents pull");
});

// ---- 3. readStyle ------------------------------------------------------------------------------------------------

// A CSSStyleDeclaration as Chrome lists it: longhands by index, shorthands answered by getPropertyValue.
function cssStyle(longhands, shorthands = {}, { listed = true } = {}) {
  const values = { ...longhands, ...shorthands };
  const style = { calls: 0 };
  style.getPropertyValue = (name) => { style.calls += 1; return values[name] ?? ""; };
  if (listed) {
    const names = Object.keys(longhands);
    style.length = names.length;
    names.forEach((n, i) => { style[i] = n; });
  }
  return style;
}
const el = (style, kids = []) => ({ nodeType: 1, localName: "div", className: "", attributes: [], style, childNodes: kids });

test("SW5-C readStyle: an element with no inline style asks nothing and keeps no style", () => {
  const s = cssStyle({});
  const face = captureFace(el(s));
  assert.equal(face.y, undefined);
  assert.equal(s.calls, 0);
});

test("SW5-C readStyle: the same output as reading every name, with far fewer reads", () => {
  const cases = [
    [{ width: "120px", height: "80px", transform: "translate(1px, 2px)" }, {}],
    [{ "background-color": "red", "background-image": "none", "background-position-x": "0%", "background-position-y": "0%", "background-size": "auto" },
      { background: "red", "background-position": "0% 0%" }],
    [{ "border-top-color": "blue", "border-right-color": "blue", "border-bottom-color": "blue", "border-left-color": "blue", color: "white" }, { "border-color": "blue" }],
    [{ "--pxd-cover": `url("data:image/png;base64,${"A".repeat(80)}")`, left: "4px", top: "9px", display: "block" }, {}],
    [{ "--pxd-x": "3", "pointer-events": "none" }, {}],
    [{ "max-width": "50%", "min-height": "10px", "background-color": "url(javascript:x)" }, { background: "url(javascript:x)" }],
  ];
  for (const [longs, shorts] of cases) {
    const fast = cssStyle(longs, shorts);
    const full = cssStyle(longs, shorts, { listed: false });
    const thumbsA = new Map();
    const thumbsB = new Map();
    const a = captureFace(el(fast), { thumbs: thumbsA });
    const b = captureFace(el(full), { thumbs: thumbsB });
    assert.deepEqual(a, b, JSON.stringify(longs));
    assert.equal(JSON.stringify(a), JSON.stringify(b), "same key order");
    assert.deepEqual([...thumbsA], [...thumbsB]);
    assert.ok(fast.calls < full.calls, `${fast.calls} < ${full.calls}`);
  }
});

test("SW5-C readStyle: a style whose names are missing falls back to every name", () => {
  const s = { length: 2, getPropertyValue: (n) => (n === "width" ? "5px" : "") };
  assert.deepEqual(captureFace(el(s)).y, { width: "5px" });
});

test("SW5-C fnv: kept hashes equal fresh ones", () => {
  const text = JSON.stringify(["card", "page", "a long card string that is hashed again on every rebuild", "", false]);
  const ref = (s) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(36);
  };
  assert.equal(fnv(text), ref(text));
  assert.equal(fnv(text), ref(text), "from the memo");
  assert.equal(fnv("short"), ref("short"));
  const big = "x".repeat(5000);
  assert.equal(fnv(big), ref(big));
  for (let i = 0; i < 9000; i += 1) fnv(`${text}:${i}`);
  assert.equal(fnv(text), ref(text), "after the memo turned over");
});
