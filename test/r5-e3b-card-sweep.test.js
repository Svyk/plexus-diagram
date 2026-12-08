// E3-B item 1: cheap, sliced card-cache sweep.
// Owns the clock (PXD-24): zero wall-clock asserts, counts blocks and fake ms per slice.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { BG_QUIET_MS, createBgBudget, resetSharedBgBudget } from "../src/bg-budget.js";
import { graphCacheKey, writeEnhancedUidCache } from "../src/discovery.js";
import { installPlexusDiagram } from "../src/feature.js";
import { createLifecycle } from "../src/lifecycle.js";
import { buildBoard } from "../src/model/board.js";
import { noteSpeedFlags } from "../src/settings.js";
import { createCardCache } from "../src/model/card-cache.js";
import {
  CARD_SWEEP_FIRST_QUIET_MS,
  CARD_SWEEP_INPUT_QUIET_MS,
  CARD_SWEEP_SLICE_BLOCKS,
  CARD_SWEEP_SLICE_MS,
  createCardSweep,
} from "../src/model/card-sweep.js";
import { parseBoardTitle } from "../src/model/schema.js";
import {
  BOARD_PATTERN,
  CARD_SWEEP_BATCH,
  createHost,
} from "../src/host/roam.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

afterEach(() => { noteSpeedFlags(null); resetSharedBgBudget(); });

function clockHarness({ idleMs = 50, gestureQuiet = true } = {}) {
  let t = 10000;
  const idleQ = [];
  const timers = [];
  const winListeners = new Map();
  const win = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(ev) {
      for (const fn of [...(winListeners.get(ev.type) || [])]) fn(ev);
      return true;
    },
  };
  let nextTimerId = 1;
  const setTimer = (fn, ms) => {
    const id = nextTimerId++;
    timers.push({ id, at: t + Math.max(0, ms), fn, cleared: false });
    return id;
  };
  const clearTimer = (id) => {
    const found = timers.find((e) => e.id === id);
    if (found) found.cleared = true;
  };
  let nextIdleId = 1;
  const ric = (fn) => {
    const id = nextIdleId++;
    idleQ.push({ id, fn });
    return id;
  };
  const cic = (id) => {
    const i = idleQ.findIndex((e) => e.id === id);
    if (i >= 0) idleQ.splice(i, 1);
  };
  const budget = createBgBudget({
    win,
    now: () => t,
    ric,
    cic,
    setTimer,
    clearTimer,
    enabled: () => true,
    gestureQuiet: () => gestureQuiet,
  });
  const advance = (ms) => { t += ms; };
  const fireDueTimers = () => {
    let fired = 0;
    for (let guard = 0; guard < 100; guard += 1) {
      const due = timers.filter((e) => !e.cleared && e.at <= t).sort((a, b) => a.at - b.at);
      if (!due.length) break;
      const e = due[0];
      e.cleared = true;
      e.fn();
      fired += 1;
    }
    return fired;
  };
  const stepTime = (ms) => {
    const target = t + ms;
    while (true) {
      const next = timers.filter((e) => !e.cleared && e.at <= target).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      t = Math.max(t, next.at);
      next.cleared = true;
      next.fn();
    }
    t = target;
  };
  const runIdle = (budgetMs = idleMs) => {
    const start = t;
    const list = idleQ.splice(0);
    for (const entry of list) {
      entry.fn({ didTimeout: false, timeRemaining: () => Math.max(0, budgetMs - (t - start)) });
    }
    return list.length;
  };
  const input = (type = "pointerdown", extra = {}) => {
    win.dispatchEvent({ type, buttons: type === "pointermove" ? 1 : 0, ...extra });
  };
  return {
    win,
    budget,
    now: () => t,
    advance,
    stepTime,
    fireDueTimers,
    runIdle,
    input,
    setTimer,
    clearTimer,
    queued: () => idleQ.length,
    pendingTimers: () => timers.filter((e) => !e.cleared).length,
  };
}

function seedRichBoard(fake) {
  fake.seedPage({
    title: "Page Alpha",
    uid: "pgAlpha01",
    children: Array.from({ length: 30 }, (_, i) => ({ uid: `pgAkid${i}`, string: `alpha note ${i}` })),
  });
  fake.seedPage({
    title: "Page Beta",
    uid: "pgBeta001",
    children: Array.from({ length: 30 }, (_, i) => ({ uid: `pgBkid${i}`, string: `beta note ${i}` })),
  });
  fake.seedPage({ title: "TagGamma", uid: "pgGamma01", children: [{ uid: "pgGkid0", string: "gamma" }] });
  fake.seedPage({
    title: "RefHost",
    uid: "pgRefH001",
    children: [
      {
        uid: "refBlk001",
        string: "Target block 1",
        children: Array.from({ length: 20 }, (_, i) => ({ uid: `refSub${i}`, string: `deep ref ${i}` })),
      },
      { uid: "refBlk002", string: "Target block 2" },
    ],
  });
  fake.seedPage({ title: "BoardPage", uid: "pgBoard01", children: [] });

  const deepKids = (prefix, n) => Array.from({ length: n }, (_, i) => ({
    uid: `${prefix}k${i}`,
    string: `descendant ${i}`,
    children: [{ uid: `${prefix}g${i}`, string: `grandchild ${i}` }],
  }));

  fake.seedBoard({
    uid: "richBd001",
    parent: "pgBoard01",
    string: "{{[[diagram]]:Rich Board}}",
    props: { plexus: { v: 2 } },
    children: [
      // Special containers at depth 0
      {
        uid: "edgesC001",
        string: "Connections",
        props: { plexus: { type: "edges" } },
        children: [{ uid: "edge00001", string: "((cardRef01)) → ((cardPg001))", props: { plexus: { type: "edge", from: "cardRef01", to: "cardPg001" } } }],
      },
      { uid: "snapsC001", string: "Snapshots", props: { plexus: { type: "snapshots" } }, children: [{ uid: "snap00001", string: "v1" }] },
      { uid: "regsC0001", string: "Regions", props: { plexus: { type: "regions" } }, children: [{ uid: "reg000001", string: "{{[[plexus-region]]: ...}}" }] },
      { uid: "trailsC01", string: "Trails", props: { plexus: { type: "trails" } }, children: [{ uid: "trail0001", string: "t1" }] },
      { uid: "picC00001", string: "![](https://example.test/a.png)", props: { plexus: { type: "picture" } } },
      { uid: "picC00002", string: "![](https://example.test/b.png)", props: { plexus: { type: "picture" } } },
      // Root cards
      {
        uid: "cardRef01",
        string: "((refBlk001))",
        props: { plexus: { x: 0, y: 0, w: 200, h: 100 } },
        children: deepKids("cr1", 15),
      },
      {
        uid: "cardPg001",
        string: "[[Page Alpha]]",
        props: { plexus: { x: 240, y: 0, w: 200, h: 100 } },
        children: deepKids("cp1", 10),
      },
      {
        uid: "cardTag01",
        string: "#TagGamma",
        props: { plexus: { x: 480, y: 0, w: 200, h: 100 } },
      },
      {
        uid: "cardNote1",
        string: "Plain note card",
        props: { plexus: { x: 0, y: 140, w: 200, h: 100 } },
        children: deepKids("cn1", 25),
      },
      {
        uid: "cardImg01",
        string: "![alt](https://example.test/img.png)",
        props: { plexus: { x: 240, y: 140, w: 200, h: 100 } },
      },
      {
        uid: "cardPdf01",
        string: "{{[[pdf]]: https://example.test/doc.pdf}}",
        props: { plexus: { x: 480, y: 140, w: 200, h: 100 } },
      },
      {
        uid: "cardSubBd",
        string: "{{[[diagram]]:Nested}}",
        props: { plexus: { v: 2, x: 720, y: 0, w: 200, h: 100 } },
        children: [{ uid: "innerCard", string: "Inside nested board", props: { plexus: { x: 0, y: 0 } } }],
      },
      // Non-cards at root
      { uid: "textStky1", string: "Sticky note", props: { plexus: { type: "text", x: 0, y: 300 } } },
      { uid: "drawBlk01", string: "{{[[roam/render]]: drawing}}" },
      // Section with cards and nested section
      {
        uid: "secOut001",
        string: "Outer Section",
        props: { plexus: { type: "section", x: 0, y: 400, w: 600, h: 400 } },
        children: [
          { uid: "cardInS01", string: "#[[Page Beta]]", props: { plexus: { x: 20, y: 40 } }, children: deepKids("cs1", 10) },
          { uid: "textInS01", string: "Section label", props: { plexus: { type: "text", x: 20, y: 140 } } },
          {
            uid: "secIn0001",
            string: "Inner Section",
            props: { plexus: { type: "section", x: 200, y: 40, w: 300, h: 200 } },
            children: [
              { uid: "cardDeep1", string: "((refBlk002))", props: { plexus: { x: 10, y: 20 } } },
              { uid: "cardDeep2", string: "Deep note", props: { plexus: { x: 10, y: 90 } } },
            ],
          },
        ],
      },
      // Un-enhanced heading with children -> treated as section by buildBoard
      {
        uid: "headSec01",
        string: "Heading Section",
        heading: 2,
        children: [
          { uid: "cardHd001", string: "Card under heading" },
          { uid: "cardHd002", string: "[[Page Alpha]]" },
        ],
      },
      // Un-enhanced heading WITHOUT children -> treated as card by buildBoard
      {
        uid: "headCrd01",
        string: "Heading Card Only",
        heading: 2,
        children: [],
      },
    ],
  });
}

function populateOldCache(host, boardUid) {
  const cache = createCardCache();
  const pulled = host.pullBoard(boardUid, { prime: false });
  const board = pulled ? buildBoard(pulled) : null;
  const pageUidByTitle = new Map();
  const children = [];
  for (const item of board.items.values()) {
    if (!item?.uid || item.type !== "card") continue;
    let target = "";
    if (item.target?.kind === "block" && item.target.uid) target = item.target.uid;
    else if (item.target?.kind === "page" && item.target.title) {
      const title = item.target.title;
      if (pageUidByTitle.has(title)) target = pageUidByTitle.get(title);
      else {
        target = host.pageUid(title) || "";
        if (target) pageUidByTitle.set(title, target);
      }
    }
    children.push({ uid: item.uid, target, string: typeof item.string === "string" ? item.string : "" });
  }
  cache.setBoard(board.uid, board.title || parseBoardTitle(board.string) || "", children);
  return cache;
}

test("E3-B: cardListJob produces identical cardCache contents to pullBoard+buildBoard without pulling refs or card subtrees", () => {
  const fakeOld = createFakeRoam({ echoDelay: 0, pullMany: true });
  seedRichBoard(fakeOld);
  const hostOld = createHost({ api: fakeOld.api, storage: fakeOld.storage, graph: "g" });
  const oldCache = populateOldCache(hostOld, "richBd001");
  hostOld.dispose();

  const fakeNew = createFakeRoam({ echoDelay: 0, pullMany: true });
  seedRichBoard(fakeNew);
  fakeNew.roamWatch = true;
  fakeNew.pullLog = [];
  fakeNew.pullCounter = { n: 0 };
  const hostNew = createHost({ api: fakeNew.api, storage: fakeNew.storage, graph: "g" });
  const pageUidCache = new Map();
  const job = hostNew.cardListJob("richBd001", { batch: CARD_SWEEP_BATCH, pageUidCache });
  let steps = 0;
  while (true) {
    steps += 1;
    const res = job.step();
    if (res.done) break;
    assert.ok(steps < 50, "job finishes in bounded steps");
  }
  const got = job.result();
  const newCache = createCardCache();
  newCache.setBoard(got.uid, got.title, got.cards);

  assert.equal(newCache.titleOf("richBd001"), oldCache.titleOf("richBd001"));
  assert.deepEqual(newCache.entries(), oldCache.entries(), "card cache entries match old output exactly");
  assert.deepEqual([...newCache.targets()].sort(), [...oldCache.targets()].sort(), "target set matches old output");
  for (const t of oldCache.targets()) {
    assert.deepEqual(newCache.boardsOf(t), oldCache.boardsOf(t), `boardsOf(${t})`);
    assert.equal(newCache.cardOn("richBd001", t), oldCache.cardOn("richBd001", t), `cardOn(${t})`);
  }
  assert.equal(newCache.hasChild("innerCard"), false, "nested board children are not pulled");
  assert.equal(newCache.hasChild("textStky1"), false, "text items are not cards");
  assert.equal(newCache.hasChild("headSec01"), false, "heading with children is a section, not a card");
  assert.equal(newCache.hasChild("headCrd01"), true, "heading without children is a card");
  assert.equal(newCache.hasTarget("pgAlpha01"), true, "page card target resolved");
  assert.equal(newCache.hasTarget("pgBeta001"), true, "#[[Page]] target resolved");
  assert.equal(newCache.hasTarget("pgGamma01"), true, "#tag target resolved");
  assert.equal(newCache.hasTarget("refBlk001"), true, "((ref)) target resolved");

  // Must NOT pull BOARD_PATTERN or OPEN_PATTERN or referenced page subtrees / card descendants
  assert.equal(fakeNew.pullLog.some((p) => p.pattern === BOARD_PATTERN), false, "never uses BOARD_PATTERN");
  assert.equal(fakeNew.pullLog.some((p) => String(p.pattern).includes(":block/refs")), false, "never pulls :block/refs");
  assert.ok(fakeNew.pullCounter.n < 80, `pulled only card-list nodes (${fakeNew.pullCounter.n}), skipping 200+ descendants and ref pages`);
  hostNew.dispose();
});

test("E3-B: big board sweep stays under block and 12 ms budgets per slice (owned clock)", () => {
  const fake = createFakeRoam({ echoDelay: 0, pullMany: true });
  fake.seedPage({ title: "BigPage", uid: "bigPg0001", children: [] });
  // 220 cards across 4 sections, each card with 12 descendants (2,640+ descendant blocks that must not be read).
  const sections = Array.from({ length: 4 }, (_, s) => ({
    uid: `bigSec00${s}`,
    string: `Section ${s}`,
    props: { plexus: { type: "section", x: s * 400, y: 0, w: 360, h: 800 } },
    children: Array.from({ length: 55 }, (_, c) => ({
      uid: `bCard${s}_${String(c).padStart(2, "0")}`,
      string: `Card ${s}-${c}`,
      props: { plexus: { x: 10, y: c * 40, w: 200, h: 30 } },
      children: Array.from({ length: 12 }, (_, d) => ({ uid: `bDesc${s}_${c}_${d}`, string: `desc ${d}` })),
    })),
  }));
  fake.seedBoard({ uid: "bigBd0001", parent: "bigPg0001", string: "{{[[diagram]]:Big}}", props: { plexus: { v: 2 } }, children: sections });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });

  const h = clockHarness({ idleMs: 50 });
  const cache = createCardCache();
  const sliceRecords = [];
  let currentSlice = null;

  const sweep = createCardSweep({
    win: h.win,
    budget: h.budget,
    now: h.now,
    setTimer: h.setTimer,
    clearTimer: h.clearTimer,
    active: () => true,
    isBlocked: () => false,
    boardUids: () => ["bigBd0001"],
    readStamps: (uids) => new Map(uids.map((u) => [u, 1])),
    shownBoards: () => new Map(),
    cardListJob: (uid) => {
      const inner = host.cardListJob(uid, { batch: CARD_SWEEP_BATCH });
      return {
        step() {
          const res = inner.step();
          // Simulate 5 ms of fake CPU time per batch pull (no wall clock).
          h.advance(5);
          if (currentSlice) {
            currentSlice.blocks += res.read || 0;
            currentSlice.batches += 1;
          }
          return res;
        },
        result: () => inner.result(),
      };
    },
    onBoardCards: (uid, res) => { cache.setBoard(uid, res.title, res.cards); },
    onBoardGone: (uid) => { cache.setBoard(uid, "", []); },
    onLiveBoard: () => {},
    scanChips: () => {},
    onFinish: () => {},
  });

  sweep.start();
  let guard = 0;
  while (cache.entries().length < 220 && guard < 100) {
    guard += 1;
    const t0 = h.now();
    currentSlice = { blocks: 0, batches: 0, ms: 0 };
    const ran = h.runIdle(50);
    currentSlice.ms = h.now() - t0;
    if (ran > 0 && currentSlice.batches > 0) sliceRecords.push(currentSlice);
    currentSlice = null;
    h.stepTime(100);
  }
  sweep.dispose();
  host.dispose();

  assert.equal(cache.entries().length, 220, "all 220 cards across 4 sections cached");
  assert.ok(sliceRecords.length >= 4, `spread across multiple slices, got ${sliceRecords.length}`);
  for (const s of sliceRecords) {
    assert.ok(s.blocks <= CARD_SWEEP_SLICE_BLOCKS, `slice read ${s.blocks} blocks > cap ${CARD_SWEEP_SLICE_BLOCKS}`);
    assert.ok(s.ms <= CARD_SWEEP_SLICE_MS + 5, `slice spent ${s.ms} ms > 12 ms budget + 1 batch`);
  }
});

test("E3-B: first sweep waits for first user input or quiet period, never runs at 600 ms (owned clock)", () => {
  // Path A: no input -> waits full CARD_SWEEP_FIRST_QUIET_MS
  const h1 = clockHarness();
  let reads1 = 0;
  const s1 = createCardSweep({
    win: h1.win,
    budget: h1.budget,
    now: h1.now,
    setTimer: h1.setTimer,
    clearTimer: h1.clearTimer,
    active: () => true,
    isBlocked: () => false,
    boardUids: () => ["b1"],
    readStamps: () => { reads1 += 1; return new Map([["b1", 1]]); },
    shownBoards: () => new Map(),
    cardListJob: (uid) => ({ step: () => ({ done: true, read: 1 }), result: () => ({ uid, title: "B1", cards: [] }) }),
    onBoardCards: () => {},
    onBoardGone: () => {},
    onLiveBoard: () => {},
    scanChips: () => {},
    onFinish: () => {},
  });
  s1.armFirst();
  h1.stepTime(600);
  h1.runIdle();
  assert.equal(reads1, 0, "does not start at 600 ms");
  h1.stepTime(CARD_SWEEP_FIRST_QUIET_MS - 700);
  h1.runIdle();
  assert.equal(reads1, 0, "still waiting before quiet period elapses");
  h1.stepTime(200);
  h1.runIdle();
  assert.equal(reads1, 1, "starts once quiet period elapses");
  s1.dispose();

  // Path B: user input arrives before quiet window ends -> waits the later of (input + inputQuietMs) and (install + firstQuietMs)
  const h2 = clockHarness();
  let reads2 = 0;
  const s2 = createCardSweep({
    win: h2.win,
    budget: h2.budget,
    now: h2.now,
    setTimer: h2.setTimer,
    clearTimer: h2.clearTimer,
    active: () => true,
    isBlocked: () => false,
    boardUids: () => ["b1"],
    readStamps: () => { reads2 += 1; return new Map([["b1", 1]]); },
    shownBoards: () => new Map(),
    cardListJob: (uid) => ({ step: () => ({ done: true, read: 1 }), result: () => ({ uid, title: "B1", cards: [] }) }),
    onBoardCards: () => {},
    onBoardGone: () => {},
    onLiveBoard: () => {},
    scanChips: () => {},
    onFinish: () => {},
  });
  s2.armFirst();
  h2.stepTime(CARD_SWEEP_FIRST_QUIET_MS - 400);
  h2.input("pointerdown");
  h2.stepTime(CARD_SWEEP_INPUT_QUIET_MS - 100);
  h2.runIdle();
  assert.equal(reads2, 0, "does not start before post-input quiet period");
  h2.stepTime(200 + BG_QUIET_MS);
  h2.runIdle();
  assert.equal(reads2, 1, "starts after later of (first input + quiet) and (install + firstQuietMs)");
  s2.dispose();
});

test("E3-B: no sweep step runs while a board open is pending or a gesture is held; resumes after (owned clock)", () => {
  const h = clockHarness();
  let opening = true;
  let stepsRun = 0;
  let finished = false;
  const s = createCardSweep({
    win: h.win,
    budget: h.budget,
    now: h.now,
    setTimer: h.setTimer,
    clearTimer: h.clearTimer,
    active: () => true,
    isBlocked: () => opening,
    boardUids: () => ["b1"],
    readStamps: () => new Map([["b1", 1]]),
    shownBoards: () => new Map(),
    cardListJob: (uid) => {
      let left = 3;
      return {
        step() {
          assert.equal(opening, false, "step never runs while board open is pending");
          assert.equal(h.budget.held(), false, "step never runs while gesture is held");
          stepsRun += 1;
          left -= 1;
          h.advance(4);
          return { done: left <= 0, read: 40 };
        },
        result: () => ({ uid, title: "B1", cards: [{ uid: "c1", target: "t1", string: "((t1))" }] }),
      };
    },
    onBoardCards: () => {},
    onBoardGone: () => {},
    onLiveBoard: () => {},
    scanChips: () => {},
    onFinish: () => { finished = true; },
  });

  // Start while board open is pending
  s.start();
  for (let i = 0; i < 5; i += 1) {
    h.runIdle();
    h.stepTime(500);
  }
  assert.equal(stepsRun, 0, "zero sweep steps while board open is pending");
  assert.equal(finished, false);

  // Open completes -> allow 1 step, then start a gesture hold mid-sweep
  opening = false;
  s.poke();
  h.runIdle(0); // deadline 0 -> 1 step (readStamps)
  h.stepTime(100);
  h.runIdle(0); // 1 step of cardListJob
  assert.equal(stepsRun, 1);

  // Now hold a gesture (pan) -> zero steps run
  h.budget.hold("pan", true);
  for (let i = 0; i < 4; i += 1) {
    h.runIdle(50);
    h.stepTime(400);
  }
  assert.equal(stepsRun, 1, "zero sweep steps while gesture is held");

  // Release gesture -> sweep resumes and finishes
  h.budget.hold("pan", false);
  for (let i = 0; i < 20 && !finished; i += 1) {
    h.stepTime(400);
    h.runIdle(50);
  }
  assert.equal(finished, true, "sweep finishes once open and gesture clear");
  assert.equal(stepsRun, 3);
  s.dispose();
});

test("E3-B: pullBoard with skipRefs:true skips OPEN_PATTERN and synchronous pullRefs", () => {
  const fake = createFakeRoam({ echoDelay: 0, pullMany: true });
  seedRichBoard(fake);
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.pullLog = [];
  const pulled = host.pullBoard("richBd001", { prime: false, skipRefs: true });
  assert.equal(pulled?.[":block/uid"], "richBd001");
  assert.equal(fake.pullLog.some((p) => String(p.pattern).includes(":block/refs")), false, "no OPEN_PATTERN");
  assert.equal(fake.pullLog.some((p) => p.many != null), false, "no pullRefs pull_many");
  host.dispose();
});

test("E3-B: installPlexusDiagram uses cardListJob and blocks sweep while a board open is pending", async () => {
  const saved = {};
  const globals = ["document", "window", "location", "MutationObserver", "IntersectionObserver", "requestIdleCallback", "cancelIdleCallback"];
  for (const key of globals) saved[key] = Object.getOwnPropertyDescriptor(globalThis, key);
  const define = (key, value) => Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });

  const makeEl = (tag = "div") => {
    const cls = new Set();
    const attrs = new Map();
    const el = {
      tag,
      nodeType: 1,
      children: [],
      parentElement: null,
      style: { display: "" },
      dataset: {},
      id: "",
      textContent: "",
      closestMap: {},
      classList: {
        add: (...n) => n.forEach((x) => cls.add(x)),
        remove: (...n) => n.forEach((x) => cls.delete(x)),
        contains: (x) => cls.has(x),
        toggle: (x, f) => { const on = f ?? !cls.has(x); if (on) cls.add(x); else cls.delete(x); return on; },
      },
      get className() { return [...cls].join(" "); },
      set className(v) { cls.clear(); String(v).split(/\s+/).filter(Boolean).forEach((x) => cls.add(x)); },
      get isConnected() { let cur = this; while (cur.parentElement) cur = cur.parentElement; return cur === doc.root; },
      addEventListener() {},
      removeEventListener() {},
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === "class") this.className = v; },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : k === "class" ? this.className : null; },
      append(c) { c.remove(); c.parentElement = this; this.children.push(c); },
      appendChild(c) { this.append(c); return c; },
      after(n) { n.remove(); const p = this.parentElement; p.children.splice(p.children.indexOf(this) + 1, 0, n); n.parentElement = p; },
      remove() { const p = this.parentElement; if (!p) return; p.children.splice(p.children.indexOf(this), 1); this.parentElement = null; },
      closest(s) { return this.closestMap[s] ?? null; },
      matches(s) { return s.startsWith(".") && !s.includes(" ") ? cls.has(s.slice(1)) : false; },
      contains(n) { for (let c = n; c; c = c.parentElement) if (c === this) return true; return false; },
      querySelectorAll(s) {
        const out = [];
        for (const c of this.children) {
          if (c.nodeType !== 1) continue;
          if (c.matches?.(s)) out.push(c);
          out.push(...c.querySelectorAll(s));
        }
        return out;
      },
      querySelector(s) { return this.querySelectorAll(s)[0] ?? null; },
    };
    return el;
  };
  const doc = {
    root: null,
    head: null,
    body: null,
    app: null,
    addEventListener() {},
    removeEventListener() {},
    createElement: (t) => makeEl(t),
    createElementNS: (_ns, t) => makeEl(t),
    createTextNode: (t) => ({ nodeType: 3, textContent: String(t ?? ""), remove() {} }),
    getElementById: () => null,
    querySelector: (s) => doc.root.querySelector(s),
    querySelectorAll: (s) => doc.root.querySelectorAll(s),
  };
  doc.root = makeEl("html");
  doc.head = makeEl("head");
  doc.body = makeEl("body");
  doc.app = makeEl("div");
  doc.app.classList.add("roam-app");
  doc.root.append(doc.head);
  doc.root.append(doc.body);
  doc.body.append(doc.app);

  const winListeners = new Map();
  const win = {
    addEventListener(type, fn) { if (!winListeners.has(type)) winListeners.set(type, new Set()); winListeners.get(type).add(fn); },
    removeEventListener(type, fn) { winListeners.get(type)?.delete(fn); },
    dispatchEvent(ev) { for (const fn of [...(winListeners.get(ev.type) || [])]) fn(ev); return true; },
  };
  const idleQ = [];
  let idleId = 0;
  define("document", doc);
  define("window", win);
  define("location", { hash: "#/app/Svy" });
  define("MutationObserver", class { observe() {} disconnect() {} });
  define("IntersectionObserver", undefined);
  define("requestIdleCallback", (fn) => { idleId += 1; idleQ.push({ id: idleId, fn }); return idleId; });
  define("cancelIdleCallback", (id) => { const i = idleQ.findIndex((e) => e.id === id); if (i >= 0) idleQ.splice(i, 1); });

  const native = doc.createElement("div");
  native.classList.add("rm-diagram");
  native.closestMap['[id^="block-input-"]'] = { id: "block-input-w-body-outline-mntBd0001" };
  doc.app.append(native);

  let slicesPending = true;
  let fullPulls = 0;
  let cardJobSteps = 0;
  const host = {
    api: { data: { pull: (p) => (p === "[:block/props]" ? { ":block/props": { ":plexus": { ":v": 2 } } } : null) } },
    stats: { writes: 0, watches: 0, renders: 0, reads: 0 },
    pageUid: () => null,
    blockString: () => null,
    pullMany: (_p, uids) => uids.map((u) => ({ ":block/uid": u, ":edit/time": 1000 })),
    q: () => [],
    generateUid: () => "newBoard01",
    createBlock: async (a) => a.uid,
    openBlock: async () => {},
    setOpen: async () => {},
    viewports: { get: () => null },
    pullBoard: () => { fullPulls += 1; return null; },
    cardListJob: (uid) => {
      let stepCount = 0;
      return {
        step() {
          assert.equal(slicesPending, false, "cardListJob step must not run while board open slices are pending");
          cardJobSteps += 1;
          stepCount += 1;
          return { done: stepCount >= 2, read: 40 };
        },
        result: () => ({ uid, title: `Board ${uid}`, cards: [{ uid: `c_${uid}`, target: `tgt_${uid}`, string: `((tgt_${uid}))` }] }),
      };
    },
  };
  const liveBoard = { uid: "mntBd0001", enhanced: true, items: new Map(), order: [], edges: new Map() };
  const acquireSession = (uid) => ({ uid, board: uid === "mntBd0001" ? liveBoard : { uid, enhanced: true, items: new Map(), order: [], edges: new Map() }, on: () => () => {}, release() {} });
  const views = [];
  const mountView = (args) => {
    views.push(args);
    const root = doc.createElement("div");
    root.className = "pxd-root";
    args.mountEl.append(root);
    return {
      root,
      viewport: () => ({ x: 0, y: 0, zoom: 1 }),
      snapshotSource: () => null,
      openSlicesPending: () => slicesPending,
      dispose() { root.remove(); },
    };
  };
  const registry = () => ({ addCommand: async () => {}, removeCommand: async () => {} });
  const extensionAPI = {
    settings: { get: (id) => (id === "fullscreen-on-zoom" || id === "auto-enhance" ? false : null) },
    ui: { commandPalette: registry(), slashCommand: registry(), blockContextMenu: registry() },
    platform: { isMobile: () => false },
  };
  const map = new Map();
  const storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)) };
  storage.setItem("plexus-diagram:collapsed:Svy:mntBd0001", "1");
  writeEnhancedUidCache(["mntBd0001", "othBd0001"], storage, graphCacheKey("#/app/Svy"));
  const lifecycle = createLifecycle();
  const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
  const drainIdle = async (rounds = 15) => {
    for (let i = 0; i < rounds; i += 1) {
      const next = idleQ.shift();
      if (next) next.fn({ timeRemaining: () => 0, didTimeout: false });
      else await tick(10);
    }
  };

  try {
    await installPlexusDiagram({
      extensionAPI,
      lifecycle,
      version: "x",
      mountView,
      host,
      acquireSession,
      storage,
      cardSweep: { firstQuietMs: 60, inputQuietMs: 30, deferMs: 25 },
    });
    await tick(90);
    await drainIdle(10);
    assert.equal(cardJobSteps, 0, "no cardListJob step while board open slices are pending");
    assert.equal(fullPulls, 0, "never falls back to pullBoard when cardListJob is present");

    // Finish open slices -> sweep runs via cardListJob and populates card cache
    slicesPending = false;
    for (let i = 0; i < 30 && cardJobSteps < 2; i += 1) {
      await tick(20);
      await drainIdle(5);
    }
    assert.equal(cardJobSteps, 2, "cardListJob ran both slices after open settled");
    assert.equal(fullPulls, 0, "pullBoard never called");
    assert.deepEqual(views[0].boardsOf("tgt_othBd0001"), ["othBd0001"]);
  } finally {
    await lifecycle.dispose().catch(() => {});
    for (const key of globals) {
      if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
      else delete globalThis[key];
    }
  }
});
