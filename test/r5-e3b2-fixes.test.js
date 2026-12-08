// E3-B2 review fixes: parity, cache invalidation, fault resilience, slice caps, quiet start, and relChips rescan.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { resetSharedBgBudget } from "../src/bg-budget.js";
import { buildBoard } from "../src/model/board.js";
import { parseBoardTitle } from "../src/model/schema.js";
import { noteSpeedFlags } from "../src/settings.js";
import {
  CARD_SWEEP_BATCH,
  CARD_SWEEP_PAGE_PULL,
  createHost,
} from "../src/host/roam.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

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
