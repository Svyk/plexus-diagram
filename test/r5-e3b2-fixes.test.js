// E3-B2 review fixes: parity, cache invalidation, fault resilience, slice caps, quiet start, and relChips rescan.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { BG_QUIET_MS, createBgBudget, resetSharedBgBudget } from "../src/bg-budget.js";
import { installPlexusDiagram } from "../src/feature.js";
import { createLifecycle } from "../src/lifecycle.js";
import { buildBoard } from "../src/model/board.js";
import { createCardCache } from "../src/model/card-cache.js";
import {
  CARD_SWEEP_FIRST_QUIET_MS,
  CARD_SWEEP_INPUT_QUIET_MS,
  createCardSweep,
} from "../src/model/card-sweep.js";
import { parseBoardTitle } from "../src/model/schema.js";
import { noteSpeedFlags } from "../src/settings.js";
import {
  CARD_SWEEP_BATCH,
  CARD_SWEEP_PAGE_PULL,
  createHost,
} from "../src/host/roam.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { mountBig, settledIn } from "./fixtures/big-mount.js";

afterEach(() => { noteSpeedFlags(null); resetSharedBgBudget(); });

// Mirrors feature.js noteCards() input extraction from a built board.
function oldNoteCardsList(host, boardUid) {
  const pulled = host.pullBoard(boardUid, { prime: false });
  const board = pulled ? buildBoard(pulled, {
    resolve: (u) => host.blockString?.(u) ?? null,
    propsOf: (u) => host.blockProps?.(u) ?? null,
    pdfOfPage: (t) => host.pdfOfPage?.(t) ?? null,
  }) : null;
  const pageUidByTitle = new Map();
  const cards = [];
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
    cards.push({ uid: item.uid, target, string: typeof item.string === "string" ? item.string : "" });
  }
  return {
    uid: board.uid,
    title: board.title || parseBoardTitle(board.string) || "",
    cards,
  };
}

function seedParityFixture(fake) {
  fake.seedPage({
    title: "Plain Page",
    uid: "pgPlain01",
    children: Array.from({ length: 30 }, (_, i) => ({
      uid: `ppKid${String(i).padStart(2, "0")}`,
      string: `plain note ${i}`,
      children: [{ uid: `ppGr${String(i).padStart(2, "0")}`, string: `deep ${i}` }],
    })),
  });
  fake.seedPage({
    title: "Paper One",
    uid: "pgPaper01",
    children: [
      { uid: "p1Meta001", string: "Author:: Ada" },
      {
        uid: "p1PdfBlk1",
        string: "{{[[pdf]]: https://example.test/paper-one.pdf}}",
        children: [{ uid: "p1Pin0001", string: "Pins" }],
      },
      { uid: "p1Note001", string: "Summary notes" },
    ],
  });
  fake.seedPage({
    title: "Paper Two",
    uid: "pgPaper02",
    children: [
      { uid: "p2PdfBlk1", string: "{{pdf: https://example.test/paper-two.pdf}}" },
    ],
  });
  fake.seedPage({
    title: "Nested Pdf Page",
    uid: "pgNestPdf",
    children: [
      {
        uid: "npTop0001",
        string: "Container note",
        children: [{ uid: "npDeepPdf", string: "{{[[pdf]]: https://example.test/not-top-level.pdf}}" }],
      },
    ],
  });
  fake.seedPage({
    title: "Refs Host",
    uid: "pgRefsH01",
    children: [
      { uid: "refTgt001", string: "Referenced block" },
      {
        uid: "hlTgt0001",
        string: "Key finding #h/yellow",
        props: { "pdf-highlight": { text: "Key finding", page: 2 } },
      },
    ],
  });
  fake.seedPage({ title: "Board Host", uid: "pgBdHost1", children: [] });

  // >40 direct children so CARD_SWEEP_BATCH (40) spans multiple item batches.
  const fillerCards = Array.from({ length: 36 }, (_, i) => ({
    uid: `fillCrd${String(i).padStart(2, "0")}`,
    string: `Filler note ${i}`,
    props: { plexus: { x: (i % 6) * 220, y: 600 + Math.floor(i / 6) * 90, w: 200, h: 70 } },
  }));

  fake.seedBoard({
    uid: "parBd0001",
    parent: "pgBdHost1",
    string: "{{[[diagram]]:Parity Board}}",
    props: { plexus: { v: 2 } },
    children: [
      // Connections block (special container)
      {
        uid: "parEdges1",
        string: "Connections",
        props: { plexus: { type: "edges" } },
        children: [
          { uid: "parEdge01", string: "((cRef00001)) → ((cPaper001))", props: { plexus: { type: "edge", from: "cRef00001", to: "cPaper001" } } },
        ],
      },
      // ((ref)) and highlight cards
      { uid: "cRef00001", string: "((refTgt001))", props: { plexus: { x: 0, y: 0 } } },
      { uid: "cHl000001", string: "((hlTgt0001))", props: { plexus: { x: 220, y: 0 } } },
      // [[Page]], [[Paper]] with PDF, [Alias]([[Paper]]), [Alias]([[Page]]), #[[Paper]], nested-pdf page
      { uid: "cPage0001", string: "[[Plain Page]]", props: { plexus: { x: 440, y: 0 } } },
      { uid: "cPaper001", string: "[[Paper One]]", props: { plexus: { x: 660, y: 0 } } },
      { uid: "cAliasPdf", string: "[My Alias]([[Paper One]])", props: { plexus: { x: 880, y: 0 } } },
      { uid: "cAliasP2", string: "[Second]([[Paper Two]])", props: { plexus: { x: 1100, y: 0 } } },
      { uid: "cAliasPln", string: "[Plain Alias]([[Plain Page]])", props: { plexus: { x: 1320, y: 0 } } },
      { uid: "cTagPaper", string: "#[[Paper One]]", props: { plexus: { x: 1540, y: 0 } } },
      { uid: "cNestPdf1", string: "[[Nested Pdf Page]]", props: { plexus: { x: 1760, y: 0 } } },
      // Folded block
      {
        uid: "cFolded01",
        string: "Folded card",
        open: false,
        props: { plexus: { x: 0, y: 140 } },
        children: [{ uid: "cFoldKid1", string: "Hidden child" }],
      },
      // Table with caption
      {
        uid: "cTblCap01",
        string: "Quarterly metrics",
        props: { plexus: { x: 220, y: 140 } },
        children: [
          {
            uid: "cTblBlk01",
            string: "{{[[table]]}}",
            children: [{ uid: "cTblRow01", string: "Header" }],
          },
        ],
      },
      // Nested board
      {
        uid: "cSubBd001",
        string: "{{[[diagram]]:Child Board}}",
        props: { plexus: { v: 2, x: 440, y: 140 } },
        children: [{ uid: "subBdKid1", string: "Inside child board", props: { plexus: { x: 0, y: 0 } } }],
      },
      // Nested sections
      {
        uid: "secOut001",
        string: "Outer Section",
        props: { plexus: { type: "section", x: 0, y: 300, w: 600, h: 250 } },
        children: [
          { uid: "cInOut001", string: "[[Paper Two]]", props: { plexus: { x: 20, y: 40 } } },
          {
            uid: "secIn0001",
            string: "Inner Section",
            props: { plexus: { type: "section", x: 240, y: 40, w: 300, h: 180 } },
            children: [
              { uid: "cInIn0001", string: "[Deep Alias]([[Paper One]])", props: { plexus: { x: 10, y: 30 } } },
              { uid: "cInIn0002", string: "((hlTgt0001))", props: { plexus: { x: 10, y: 100 } } },
            ],
          },
        ],
      },
      ...fillerCards,
    ],
  });

  // A second board referencing Paper One to test cross-board per-title PDF cache reuse.
  fake.seedBoard({
    uid: "parBd0002",
    parent: "pgBdHost1",
    string: "{{[[diagram]]:Second Board}}",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "b2Paper01", string: "[[Paper One]]", props: { plexus: { x: 0, y: 0 } } },
      { uid: "b2Alias01", string: "[Again]([[Paper One]])", props: { plexus: { x: 220, y: 0 } } },
    ],
  });
}

test("E3B2-1: cardListJob matches old pullBoard+buildBoard+noteCards exactly across all card shapes including PDF page and alias cards", () => {
  const fakeOld = createFakeRoam({ echoDelay: 0, pullMany: true });
  seedParityFixture(fakeOld);
  const hostOld = createHost({ api: fakeOld.api, storage: fakeOld.storage, graph: "g" });
  const expected = oldNoteCardsList(hostOld, "parBd0001");
  hostOld.dispose();

  const fakeNew = createFakeRoam({ echoDelay: 0, pullMany: true });
  seedParityFixture(fakeNew);
  fakeNew.roamWatch = true;
  fakeNew.pullLog = [];
  const hostNew = createHost({ api: fakeNew.api, storage: fakeNew.storage, graph: "g" });
  const pageUidCache = new Map();
  const pagePdfCache = new Map();

  const runJob = (uid) => {
    const job = hostNew.cardListJob(uid, { batch: CARD_SWEEP_BATCH, pageUidCache, pagePdfCache });
    let steps = 0;
    while (true) {
      steps += 1;
      const r = job.step();
      if (r.done) break;
      assert.ok(steps < 50, "bounded steps");
    }
    return job.result();
  };

  const actual = runJob("parBd0001");
  assert.deepEqual(actual, expected, "cardListJob output must equal old path noteCards input (uids, targets, strings, order)");

  // Spot-check key targets explicitly
  const byUid = new Map(actual.cards.map((c) => [c.uid, c]));
  assert.equal(byUid.get("cPage0001").target, "pgPlain01", "[[Plain Page]] -> pageUid");
  assert.equal(byUid.get("cPaper001").target, "p1PdfBlk1", "[[Paper One]] -> pdfUid");
  assert.equal(byUid.get("cAliasPdf").target, "p1PdfBlk1", "[My Alias]([[Paper One]]) -> pdfUid");
  assert.equal(byUid.get("cAliasP2").target, "p2PdfBlk1", "[Second]([[Paper Two]]) -> pdfUid");
  assert.equal(byUid.get("cAliasPln").target, "", "[Plain Alias]([[Plain Page]]) -> empty target");
  assert.equal(byUid.get("cTagPaper").target, "pgPaper01", "#[[Paper One]] -> pageUid (not pdfUid)");
  assert.equal(byUid.get("cNestPdf1").target, "pgNestPdf", "nested non-top-level pdf -> pageUid");
  assert.equal(byUid.get("cRef00001").target, "refTgt001", "((ref)) -> refUid");
  assert.equal(byUid.get("cHl000001").target, "hlTgt0001", "highlight ((ref)) -> refUid");
  assert.equal(byUid.get("cInIn0001").target, "p1PdfBlk1", "nested section [Alias]([[Paper One]]) -> pdfUid");
  assert.equal(byUid.has("subBdKid1"), false, "nested board children excluded");
  assert.equal(byUid.has("cTblBlk01"), false, "table child excluded");
  assert.equal(byUid.has("parEdge01"), false, "Connections edge excluded");

  // Bounded (limit :block/children N) pull used for page PDF resolution
  assert.match(CARD_SWEEP_PAGE_PULL, /\(limit :block\/children \d+\)/, "CARD_SWEEP_PAGE_PULL uses bounded children limit");

  // Second board referencing Paper One reuses pagePdfCache with zero extra page pulls
  const pagePullsBefore = fakeNew.pullLog.filter((p) => p.pattern === CARD_SWEEP_PAGE_PULL).length;
  const second = runJob("parBd0002");
  const pagePullsAfter = fakeNew.pullLog.filter((p) => p.pattern === CARD_SWEEP_PAGE_PULL).length;
  assert.equal(pagePullsAfter, pagePullsBefore, "cached page PDF resolution reused across boards without re-pulling");
  assert.deepEqual(
    second.cards.map((c) => [c.uid, c.target]),
    [["b2Paper01", "p1PdfBlk1"], ["b2Alias01", "p1PdfBlk1"]],
  );

  // Fallback pullCards path (pullBoard with skipRefs:true + buildBoard with pdfOfPage) also matches
  const fallbackPulled = hostNew.pullBoard("parBd0001", { prime: false, skipRefs: true });
  const fallbackBoard = buildBoard(fallbackPulled, { pdfOfPage: (t) => hostNew.pdfOfPage(t) });
  assert.equal(fallbackBoard.items.get("cPaper001")?.target?.uid, "p1PdfBlk1");
  assert.equal(fallbackBoard.items.get("cAliasPdf")?.target?.uid, "p1PdfBlk1");
  hostNew.dispose();
});

test("E3B2-3: pullManyBatch wraps data.pull_many and falls back to per-item rawPull so one bad lookup does not drop a board", () => {
  const fake = createFakeRoam({ echoDelay: 0, pullMany: true });
  fake.seedPage({ title: "Good Page", uid: "pgGood001", children: [] });
  fake.seedPage({ title: "Host Pg", uid: "pgHost001", children: [{ uid: "refOk0001", string: "Ref target" }] });
  fake.seedBoard({
    uid: "bdBad0001",
    parent: "pgHost001",
    string: "{{[[diagram]]:Faulty Lookup Board}}",
    props: { plexus: { v: 2 } },
    children: [
      { uid: "cGood0001", string: "[[Good Page]]", props: { plexus: { x: 0, y: 0 } } },
      { uid: "cBad00001", string: "Will fail pull", props: { plexus: { x: 220, y: 0 } } },
      { uid: "cGood0002", string: "((refOk0001))", props: { plexus: { x: 440, y: 0 } } },
      { uid: "cBadPgCrd", string: "[[Poison Page]]", props: { plexus: { x: 660, y: 0 } } },
    ],
  });

  const origPullMany = fake.api.data.pull_many;
  const origPull = fake.api.data.pull;
  fake.api.data.pull_many = (pattern, entities) => {
    if (entities.some((e) => Array.isArray(e) && (e[1] === "cBad00001" || e[1] === "Poison Page"))) {
      throw new Error("Simulated pull_many failure");
    }
    return origPullMany(pattern, entities);
  };
  fake.api.data.pull = (pattern, entity) => {
    if (Array.isArray(entity) && (entity[1] === "cBad00001" || entity[1] === "Poison Page")) {
      throw new Error("Simulated single pull failure");
    }
    return origPull(pattern, entity);
  };

  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  try {
    const job = host.cardListJob("bdBad0001", { batch: 10 });
    let steps = 0;
    while (true) {
      steps += 1;
      const r = job.step();
      if (r.done) break;
      assert.ok(steps < 20, "bounded steps");
    }
    const res = job.result();
    assert.ok(res && res.uid === "bdBad0001", "board must not be dropped when one lookup fails");
    const byUid = new Map(res.cards.map((c) => [c.uid, c]));
    assert.equal(byUid.get("cGood0001")?.target, "pgGood001", "good page card resolved via per-item fallback");
    assert.equal(byUid.get("cGood0002")?.target, "refOk0001", "good block ref card resolved via per-item fallback");
    assert.equal(byUid.has("cBad00001"), false, "throwing child skipped cleanly");
    assert.equal(byUid.get("cBadPgCrd")?.target, "", "throwing page lookup yields empty target without dropping board");
  } finally {
    host.dispose();
  }
});

test("E3B2-4: board deleted mid-sweep commits nothing and drops its cache entry; single deleted card still commits board", async () => {
  const fake = createFakeRoam({ echoDelay: 0, pullMany: true });
  fake.seedPage({ title: "Del Host", uid: "pgDelH001", children: [] });
  fake.seedBoard({
    uid: "bdDel0001",
    parent: "pgDelH001",
    string: "{{[[diagram]]:Doomed Board}}",
    props: { plexus: { v: 2 } },
    children: Array.from({ length: 60 }, (_, i) => ({
      uid: `delC${String(i).padStart(4, "0")}`,
      string: `((tgt${String(i).padStart(4, "0")}))`,
      props: { plexus: { x: 0, y: i * 40 } },
    })),
  });
  fake.seedBoard({
    uid: "bdAlive01",
    parent: "pgDelH001",
    string: "{{[[diagram]]:Alive Board}}",
    props: { plexus: { v: 2 } },
    children: Array.from({ length: 60 }, (_, i) => ({
      uid: `alvC${String(i).padStart(4, "0")}`,
      string: `((alvT${String(i).padStart(4, "0")}))`,
      props: { plexus: { x: 0, y: i * 40 } },
    })),
  });

  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const cache = createCardCache();
  // Pre-seed cache for bdDel0001 to verify its stale entry gets dropped on mid-sweep deletion.
  cache.setBoard("bdDel0001", "Old Title", [{ uid: "oldC0001", target: "oldT0001", string: "((oldT0001))" }]);
  const editSeen = new Map();

  let t = 10000;
  const idleQ = [];
  const budget = createBgBudget({
    win: { addEventListener() {}, removeEventListener() {} },
    now: () => t,
    ric: (fn) => { idleQ.push(fn); return idleQ.length; },
    cic: () => {},
    setTimer: (fn) => { idleQ.push(fn); return 1; },
    clearTimer: () => {},
    enabled: () => true,
    gestureQuiet: () => false,
  });

  let delSteps = 0;
  let alvSteps = 0;
  let finished = false;
  const sweep = createCardSweep({
    budget,
    now: () => t,
    setTimer: (fn) => { idleQ.push(fn); return 1; },
    clearTimer: () => {},
    active: () => true,
    isBlocked: () => false,
    boardUids: () => ["bdDel0001", "bdAlive01"],
    editSeen,
    readStamps: (uids) => new Map(uids.map((u) => [u, 555])),
    shownBoards: () => new Map(),
    cardListJob: (uid, opts) => {
      const inner = host.cardListJob(uid, { batch: 20, pagePdfCache: opts?.pagePdfCache });
      return {
        step() {
          const r = inner.step();
          if (uid === "bdDel0001") {
            delSteps += 1;
            // After root (step 1) + first 20 items (step 2), delete the entire board mid-sweep!
            if (delSteps === 2) fake.dropTree("bdDel0001");
          } else if (uid === "bdAlive01") {
            alvSteps += 1;
            // After root + first 20 items, delete only ONE card while board root stays alive.
            if (alvSteps === 2) fake.dropTree("alvC0035");
          }
          return r;
        },
        result: () => inner.result(),
        nextRead: () => inner.nextRead?.(),
      };
    },
    onBoardCards: (uid, res) => { cache.setBoard(uid, res.title, res.cards); },
    onBoardGone: (uid) => { cache.setBoard(uid, "", []); },
    onLiveBoard: () => {},
    scanChips: () => {},
    onFinish: () => { finished = true; },
  });

  try {
    sweep.start();
    let guard = 0;
    while (!finished && guard < 100) {
      guard += 1;
      t += 100;
      const fn = idleQ.shift();
      if (fn) fn({ didTimeout: false, timeRemaining: () => 50 });
    }
    assert.equal(finished, true, "sweep completed");
    // Deleted board: nothing committed and pre-existing cache entry dropped!
    assert.deepEqual(cache.boardsOf("oldT0001"), [], "old cache entry dropped for deleted board");
    assert.deepEqual(cache.boardsOf("tgt0000"), [], "partial first-batch cards NOT committed for deleted board");
    assert.equal(editSeen.get("bdDel0001"), null, "editSeen records null for deleted board");
    // Board with 1 deleted card (root still alive): remaining 59 cards committed!
    assert.deepEqual(cache.boardsOf("alvT0000"), ["bdAlive01"], "alive board cards committed");
    assert.deepEqual(cache.boardsOf("alvT0035"), [], "deleted single card absent");
    assert.deepEqual(cache.boardsOf("alvT0059"), ["bdAlive01"], "subsequent batch cards committed");
    assert.equal(editSeen.get("bdAlive01"), 555);
  } finally {
    sweep.dispose();
    host.dispose();
  }
});

test("E3B2-5a: card-sweep yields BEFORE a step that would exceed maxSliceBlocks (not after)", () => {
  const fake = createFakeRoam({ echoDelay: 0, pullMany: true });
  fake.seedPage({ title: "Cap Host", uid: "pgCap0001", children: [] });
  // 120 direct cards: root (1) + 3 batches of 40. With maxSliceBlocks=80, root (1) + batch1 (40) = 41,
  // and batch2 (40) would be 81 > 80, so slice 1 MUST yield before batch2.
  fake.seedBoard({
    uid: "bdCap0001",
    parent: "pgCap0001",
    string: "{{[[diagram]]:Cap Board}}",
    props: { plexus: { v: 2 } },
    children: Array.from({ length: 120 }, (_, i) => ({
      uid: `capC${String(i).padStart(4, "0")}`,
      string: `Card ${i}`,
      props: { plexus: { x: 0, y: i * 30 } },
    })),
  });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });

  const runCapTest = ({ maxSliceBlocks, jobFactory }) => {
    let t = 10000;
    const idleQ = [];
    const budget = createBgBudget({
      win: { addEventListener() {}, removeEventListener() {} },
      now: () => t,
      ric: (fn) => { idleQ.push(fn); return idleQ.length; },
      cic: () => {},
      setTimer: (fn) => { idleQ.push(fn); return 1; },
      clearTimer: () => {},
      enabled: () => true,
      gestureQuiet: () => false,
    });
    const slices = [];
    let cur = null;
    let done = false;
    const sweep = createCardSweep({
      budget,
      now: () => t,
      setTimer: (fn) => { idleQ.push(fn); return 1; },
      clearTimer: () => {},
      active: () => true,
      isBlocked: () => false,
      boardUids: () => ["bdCap0001"],
      readStamps: (uids) => new Map(uids.map((u) => [u, 1])),
      shownBoards: () => new Map(),
      maxSliceBlocks,
      sliceMs: 50,
      partMs: 1,
      cardListJob: (uid) => {
        const inner = jobFactory(uid);
        return {
          step() {
            const r = inner.step();
            if (cur) cur.blocks += r.read || 0;
            return r;
          },
          result: () => inner.result(),
          ...(typeof inner.nextRead === "function" ? { nextRead: () => inner.nextRead() } : {}),
        };
      },
      onBoardCards: () => {},
      onBoardGone: () => {},
      onLiveBoard: () => {},
      scanChips: () => {},
      onFinish: () => { done = true; },
    });
    sweep.start();
    let guard = 0;
    while (!done && guard < 100) {
      guard += 1;
      t += 100;
      const fn = idleQ.shift();
      if (!fn) continue;
      cur = { blocks: 0 };
      fn({ didTimeout: false, timeRemaining: () => 50 });
      if (cur.blocks > 0) slices.push(cur.blocks);
      cur = null;
    }
    sweep.dispose();
    assert.equal(done, true, "sweep finishes");
    return slices;
  };

  try {
    // Real cardListJob with batch=40, maxSliceBlocks=80: no slice may read 81 blocks!
    const realSlices = runCapTest({
      maxSliceBlocks: 80,
      jobFactory: (uid) => host.cardListJob(uid, { batch: 40 }),
    });
    for (const blocks of realSlices) {
      assert.ok(blocks <= 80, `real cardListJob slice read ${blocks} blocks > maxSliceBlocks 80 (slices: ${realSlices})`);
    }

    // Stub job without nextRead() reading 40 blocks per step with maxSliceBlocks=60: yields before 2nd step (40, not 80)
    const stubSlices = runCapTest({
      maxSliceBlocks: 60,
      jobFactory: (uid) => {
        let left = 3;
        return {
          step() { left -= 1; return { done: left <= 0, read: 40 }; },
          result: () => ({ uid, title: "Stub", cards: [] }),
        };
      },
    });
    assert.deepEqual(stubSlices, [40, 40, 40], `stub job yields before exceeding 60 (got ${stubSlices})`);
  } finally {
    host.dispose();
  }
});

test("E3B2-5b: openSlicesPending() ignores queuedOverview() when canvasPrebuild is false at overview zoom", async () => {
  const m = mountBig({ x: 300, y: 20, zoom: 0.1 }, {
    flags: { overviewCanvas: true, canvasPrebuild: false },
    fullscreen: true,
    virtualClock: true,
  });
  try {
    await settledIn(m);
    assert.equal(m.view.overviewCanvasStats().on, true, "board is on overview canvas tier");
    assert.equal(m.view.openSlicesPending(), false, "openSlicesPending must be false when canvasPrebuild is off at overview zoom");
  } finally {
    m.done();
  }
});

test("E3B2-6: first card-sweep uses later of (first input + 1.2s) and (install + 8s) (owned clock)", () => {
  const makeClock = () => {
    let t = 10000;
    const idleQ = [];
    const timers = [];
    const listeners = new Map();
    const win = {
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
      dispatchEvent(ev) { for (const fn of [...(listeners.get(ev.type) || [])]) fn(ev); return true; },
    };
    let tid = 1;
    const setTimer = (fn, ms) => { const id = tid++; timers.push({ id, at: t + Math.max(0, ms), fn, cleared: false }); return id; };
    const clearTimer = (id) => { const e = timers.find((x) => x.id === id); if (e) e.cleared = true; };
    const ric = (fn) => { idleQ.push(fn); return idleQ.length; };
    const cic = () => {};
    const budget = createBgBudget({ win, now: () => t, ric, cic, setTimer, clearTimer, enabled: () => true, gestureQuiet: () => true });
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
    const runIdle = () => {
      const list = idleQ.splice(0);
      for (const fn of list) fn({ didTimeout: false, timeRemaining: () => 50 });
    };
    return { win, budget, now: () => t, setTimer, clearTimer, stepTime, runIdle };
  };

  // Case A: early input at ~1s must NOT cut the 8s first-quiet floor down to 1.2s
  const c1 = makeClock();
  let reads1 = 0;
  const s1 = createCardSweep({
    budget: c1.budget,
    now: c1.now,
    setTimer: c1.setTimer,
    clearTimer: c1.clearTimer,
    active: () => true,
    isBlocked: () => false,
    boardUids: () => ["b1"],
    readStamps: () => { reads1 += 1; return new Map([["b1", 1]]); },
    shownBoards: () => new Map(),
    cardListJob: (uid) => ({ step: () => ({ done: true, read: 1 }), result: () => ({ uid, title: "B1", cards: [] }) }),
  });
  s1.armFirst();
  c1.stepTime(1000);
  c1.win.dispatchEvent({ type: "pointerdown", buttons: 0 });
  // Advance past 1000 + 1200 + BG_QUIET_MS (to ~3000ms after install): MUST still be 0
  c1.stepTime(CARD_SWEEP_INPUT_QUIET_MS + BG_QUIET_MS + 500);
  c1.runIdle();
  assert.equal(reads1, 0, "early input at 1s must not cut 8s first-quiet floor");
  // Still 0 just before 8s
  c1.stepTime(CARD_SWEEP_FIRST_QUIET_MS - 1000 - (CARD_SWEEP_INPUT_QUIET_MS + BG_QUIET_MS + 500) - 100);
  c1.runIdle();
  assert.equal(reads1, 0, "still waiting just before install + 8s");
  // Starts once install + 8s elapses
  c1.stepTime(200);
  c1.runIdle();
  assert.equal(reads1, 1, "starts once install + 8s floor elapses");
  s1.dispose();

  // Case B: late input at 7.5s delays past install + 8s until input + 1.2s (= 8.7s)
  const c2 = makeClock();
  let reads2 = 0;
  const s2 = createCardSweep({
    budget: c2.budget,
    now: c2.now,
    setTimer: c2.setTimer,
    clearTimer: c2.clearTimer,
    active: () => true,
    isBlocked: () => false,
    boardUids: () => ["b1"],
    readStamps: () => { reads2 += 1; return new Map([["b1", 1]]); },
    shownBoards: () => new Map(),
    cardListJob: (uid) => ({ step: () => ({ done: true, read: 1 }), result: () => ({ uid, title: "B1", cards: [] }) }),
  });
  s2.armFirst();
  c2.stepTime(CARD_SWEEP_FIRST_QUIET_MS - 500); // 7500ms
  c2.win.dispatchEvent({ type: "pointerdown", buttons: 0 });
  c2.stepTime(600); // 8100ms (> 8000ms, but only 600ms after input < 1200ms)
  c2.runIdle();
  assert.equal(reads2, 0, "late input at 7.5s extends wait past 8s until input + 1.2s");
  c2.stepTime(CARD_SWEEP_INPUT_QUIET_MS - 600 + BG_QUIET_MS + 100); // past 8700ms + bg quiet
  c2.runIdle();
  assert.equal(reads2, 1, "starts after late input + 1.2s");
  s2.dispose();
});

test("E3B2-7: restoring a board to native removes .pxd-native-hidden and schedules a relChips rescan of that row", async () => {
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
      append(c) { c.remove?.(); c.parentElement = this; this.children.push(c); },
      appendChild(c) { this.append(c); return c; },
      insertBefore(c, ref) {
        c.remove?.();
        c.parentElement = this;
        const i = ref ? this.children.indexOf(ref) : -1;
        if (i >= 0) this.children.splice(i, 0, c);
        else this.children.push(c);
        return c;
      },
      after(n) { n.remove?.(); const p = this.parentElement; p.children.splice(p.children.indexOf(this) + 1, 0, n); n.parentElement = p; },
      remove() { const p = this.parentElement; if (!p) return; const i = p.children.indexOf(this); if (i >= 0) p.children.splice(i, 1); this.parentElement = null; },
      matches(s) {
        if (s === '[id^="block-input-"]') return this.id.startsWith("block-input-");
        if (s.includes(",")) return s.split(",").some((part) => this.matches(part.trim()));
        if (s.startsWith(".") && !s.includes(" ")) return cls.has(s.slice(1));
        return false;
      },
      closest(s) {
        if (this.closestMap[s]) return this.closestMap[s];
        for (let cur = this; cur; cur = cur.parentElement) {
          if (cur.matches?.(s)) return cur;
        }
        return null;
      },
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
    root: null, head: null, body: null, app: null,
    addEventListener() {}, removeEventListener() {},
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

  const idleQ = [];
  let idleId = 0;
  const ric = (fn) => { idleId += 1; idleQ.push({ id: idleId, fn }); return idleId; };
  const cic = (id) => { const i = idleQ.findIndex((e) => e.id === id); if (i >= 0) idleQ.splice(i, 1); };
  const win = { document: doc, requestIdleCallback: ric, cancelIdleCallback: cic, addEventListener() {}, removeEventListener() {} };
  define("document", doc);
  define("window", win);
  define("location", { hash: "#/app/Svy" });
  define("MutationObserver", class { observe() {} disconnect() {} });
  define("IntersectionObserver", undefined);
  define("requestIdleCallback", ric);
  define("cancelIdleCallback", cic);

  // A board container whose native .rm-diagram holds a block row that is a connection endpoint.
  const boardRow = doc.createElement("div");
  boardRow.className = "roam-block-container";
  boardRow.setAttribute("data-block-uid", "bdNat0001");
  const boardInput = doc.createElement("div");
  boardInput.id = "block-input-w-body-outline-bdNat0001";
  const native = doc.createElement("div");
  native.className = "rm-diagram";
  const innerRow = doc.createElement("div");
  innerRow.className = "roam-block-container";
  innerRow.setAttribute("data-block-uid", "endNat001");
  const innerMain = doc.createElement("div");
  innerMain.className = "rm-block-main";
  const innerInput = doc.createElement("div");
  innerInput.className = "roam-block";
  innerInput.id = "block-input-w-body-outline-endNat001";
  innerMain.append(innerInput);
  innerRow.append(innerMain);
  native.append(innerRow);
  boardInput.append(native);
  boardRow.append(boardInput);
  doc.app.append(boardRow);

  const listeners = new Map();
  const liveBoard = {
    uid: "bdNat0001",
    title: "Native Board",
    enhanced: true,
    items: new Map(),
    order: [],
    edges: new Map([["edgeNat01", { uid: "edgeNat01", string: "((endNat001)) → rel → ((endNat002))" }]]),
  };
  const acquireSession = () => ({
    uid: "bdNat0001",
    board: liveBoard,
    on(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev).add(fn);
      return () => listeners.get(ev)?.delete(fn);
    },
    release() {},
  });
  const host = {
    api: { data: { pull: (p) => (p === "[:block/props]" ? { ":block/props": { ":plexus": { ":v": 2 } } } : null) } },
    stats: { writes: 0, watches: 0, renders: 0, reads: 0 },
    pageUid: () => null,
    blockString: () => "",
    listConnectionRefs: () => [["edgeNat01", "othBd0001", "((endNat001)) → rel → ((endNat002))", "Other"]],
    q: () => [],
    generateUid: () => "newBd0001",
    createBlock: async (a) => a.uid,
    openBlock: async () => {},
    setOpen: async () => {},
    viewports: { get: () => null },
    pullBoard: () => null,
  };
  const registry = () => ({ addCommand: async () => {}, removeCommand: async () => {} });
  const extensionAPI = {
    settings: {
      get: (id) => {
        if (id === "fullscreen-on-zoom" || id === "auto-enhance") return false;
        if (id === "speed-flags") return "lateChips=0,bgBudget=0";
        return null;
      },
    },
    ui: { commandPalette: registry(), slashCommand: registry(), blockContextMenu: registry() },
    platform: { isMobile: () => false },
  };
  const map = new Map();
  const storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)) };
  storage.setItem("plexus-diagram:collapsed:Svy:bdNat0001", "1");
  const lifecycle = createLifecycle();
  noteSpeedFlags({ lateChips: false, bgBudget: false });

  try {
    await installPlexusDiagram({
      extensionAPI,
      lifecycle,
      version: "x",
      mountView: (args) => {
        const root = doc.createElement("div");
        root.className = "pxd-root";
        args.mountEl.append(root);
        return { root, viewport: () => ({ x: 0, y: 0, zoom: 1 }), snapshotSource: () => null, dispose() { root.remove(); } };
      },
      host,
      acquireSession,
      storage,
      cardSweep: { firstQuietMs: 60000 },
    });

    assert.equal(native.classList.contains("pxd-native-hidden"), true, "native hidden while board mounted");
    assert.equal(native.querySelector(".pxd-relchip"), null, "endpoint chip skipped while inside .pxd-native-hidden");

    // Restore board to native: session marks board unenhanced -> unmount removes .pxd-native-hidden
    liveBoard.enhanced = false;
    for (const fn of [...(listeners.get("change") || [])]) fn({ structural: true });

    assert.equal(native.classList.contains("pxd-native-hidden"), false, "native unhidden after restore");
    // The rescan is an idle job on the shared background budget, whose duty-cycle gap follows the real clock: after a
    // slow slice it waits on a real timer before asking for the next idle callback. Drain until the chip is there.
    const until = Date.now() + 3000;
    while (!native.querySelector(".pxd-relchip") && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      while (idleQ.length) {
        const next = idleQ.shift();
        next.fn({ didTimeout: false, timeRemaining: () => 50 });
      }
    }
    assert.ok(native.querySelector(".pxd-relchip"), "relChips rescan attached endpoint chip after restoring native");
  } finally {
    await lifecycle.dispose().catch(() => {});
    for (const key of globals) {
      if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
      else delete globalThis[key];
    }
  }
});
