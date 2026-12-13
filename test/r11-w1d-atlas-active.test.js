// R11 W1-D (Visual Thinking Gap #4): Whole-graph "What has been active" (30d / 90d) view in Atlas —
// on-demand query (never during initial open), log-scaled proportional tiles, board badge, Compass & board actions,
// zero writes on open/toggle, and Atlas piece isolation.
import test from "node:test";
import assert from "node:assert/strict";
import { build as esbuild } from "esbuild";

import { bundleBuildOptions } from "../build.mjs";
import { PIECES, assignModules } from "../scripts/pieces.mjs";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createAtlasView } from "../src/view/atlas-view.js";
import { layoutAtlas } from "../src/model/atlas-layout.js";
import { activeTileActions } from "../src/view/atlas-draw.js";
import {
  ACTIVE_MAX_PAGES, ACTIVE_MAX_W, ACTIVE_MIN_W, MS_PER_DAY,
  aggregateActiveRows, computeActiveWeights, formatFragmentsMeta, isDailyPageUid, queryActivePages,
} from "../src/model/atlas-active.js";

const MINI = {
  count: 1, aspect: 5 / 3, empty: false, bounds: { x: 0, y: 0, w: 100, h: 60 },
  rects: [{ x: 0.1, y: 0.2, w: 0.25, h: 0.25, type: "card", kind: "block", color: null, title: "Card" }],
  edges: [],
};

test("atlas-active: aggregates, deduplicates edited+created blocks, filters daily pages by default, caps at 60, and weights on log scale", () => {
  const now = Date.UTC(2026, 11, 12, 12, 0, 0);
  const twoDaysAgo = now - 2 * MS_PER_DAY;
  const rows = [];
  // Page A: 50 fragments (block 0 appears in both edited and created -> counts once).
  for (let i = 0; i < 50; i += 1) rows.push(["pgA", "Architecture", `a-${i}`, twoDaysAgo - 1000]);
  rows.push(["pgA", "Architecture", "a-0", twoDaysAgo]);
  // Page B: 5 fragments.
  for (let i = 0; i < 5; i += 1) rows.push(["pgB", "Design Notes", `b-${i}`, now - 5 * MS_PER_DAY]);
  // Daily page: 20 fragments (excluded by default, included when includeDaily: true).
  for (let i = 0; i < 20; i += 1) rows.push(["12-10-2026", "December 10th, 2026", `d-${i}`, twoDaysAgo]);

  assert.equal(isDailyPageUid("12-10-2026"), true);
  assert.equal(isDailyPageUid("pgA"), false);

  const entries = [
    { uid: "brdA1", title: "System Map", pageUid: "pgA", pageTitle: "Architecture", parent: null, orderPath: [0] },
    { uid: "brdA2", title: "Sub Map", pageUid: "pgA", pageTitle: "Architecture", parent: "brdA1", orderPath: [0, 0] },
  ];

  const excluded = aggregateActiveRows(rows, { entries, includeDaily: false, now });
  assert.deepEqual(excluded.map((p) => p.pageUid), ["pgA", "pgB"]);
  assert.equal(excluded[0].fragments, 50, "duplicate block id counted once");
  assert.equal(excluded[0].boardCount, 2);
  assert.equal(excluded[0].primaryBoardUid, "brdA1");
  assert.equal(excluded[0].hasBoard, true);
  assert.equal(excluded[0].meta, "50 fragments · 2d ago");
  assert.equal(excluded[1].hasBoard, false);
  assert.equal(excluded[1].boardCount, 0);
  assert.ok(excluded[0].w > excluded[1].w && excluded[0].h > excluded[1].h, "more active page gets larger tile");
  assert.equal(excluded[0].w, ACTIVE_MAX_W);
  assert.equal(excluded[1].w, ACTIVE_MIN_W);

  const included = aggregateActiveRows(rows, { entries, includeDaily: true, now });
  assert.deepEqual(included.map((p) => p.pageUid), ["pgA", "12-10-2026", "pgB"]);

  // Cap at ACTIVE_MAX_PAGES (60).
  const manyRows = Array.from({ length: 80 }, (_, i) => [`p${i}`, `Page ${i}`, `b${i}`, now - i * 1000]);
  assert.equal(aggregateActiveRows(manyRows, { now }).length, ACTIVE_MAX_PAGES);

  // Log scaling prevents huge page from crushing medium page.
  const weighted = computeActiveWeights([{ fragments: 500 }, { fragments: 50 }, { fragments: 5 }]);
  assert.ok(weighted[1].weight > 0.4 && weighted[1].weight < 0.7, `middle weight ${weighted[1].weight} is balanced`);
  assert.equal(formatFragmentsMeta(1, now - 30000, now), "1 fragment · just now");
});

test("atlas-active: queryActivePages uses bounded cutoff for 30d and 90d with zero writes", () => {
  const now = Date.UTC(2026, 11, 12, 12, 0, 0);
  const queries = [];
  const host = {
    q(query, since) {
      queries.push({ query, since });
      if (query.includes(":edit/time")) return [["pg1", "Research", 101, now - 5 * MS_PER_DAY]];
      if (query.includes(":create/time")) return [["pg1", "Research", 102, now - 40 * MS_PER_DAY]].filter((r) => r[3] >= since);
      return [];
    },
  };
  const r30 = queryActivePages({ host, days: 30, now });
  assert.equal(queries.length, 2);
  assert.equal(queries[0].since, now - 30 * MS_PER_DAY);
  assert.equal(r30[0].fragments, 1);

  const r90 = queryActivePages({ host, days: 90, now });
  assert.equal(queries[2].since, now - 90 * MS_PER_DAY);
  assert.equal(r90[0].fragments, 2);
});

test("layout: region:active lays out proportional tiles outside tileOf", () => {
  const activePages = [
    { pageUid: "p1", pageTitle: "Big Page", fragments: 40, lastEdited: 2000, meta: "40 fragments · 1d ago", boardCount: 1, primaryBoardUid: "b1", hasBoard: true, weight: 1, w: 340, h: 156 },
    { pageUid: "p2", pageTitle: "Small Page", fragments: 3, lastEdited: 1000, meta: "3 fragments · 5d ago", boardCount: 0, primaryBoardUid: null, hasBoard: false, weight: 0, w: 196, h: 92 },
  ];
  const out = layoutAtlas([], { activePages, activeDays: 90 });
  const region = out.byId.get("region:active");
  assert.ok(region && region.title === "Active · Last 90d");
  const big = out.byId.get("active:p1");
  const small = out.byId.get("active:p2");
  assert.equal(big.role, "active");
  assert.equal(big.rect.w, 340);
  assert.equal(big.rect.h, 156);
  assert.equal(small.rect.w, 196);
  assert.equal(small.rect.h, 92);
  assert.equal(out.tileOf.has("p1"), false, "never mixed into board tileOf");
});

test("atlas-view: Active chip queries ONLY on click (never on open), toggles 30d/90d & daily notes, and wires Compass/board/page clicks", async () => {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  try {
    const doc = stub.document;
    const win = stub.window;
    const compassCalls = [];
    let compassOn = true;
    win.RoamCompass = {
      isAvailable: () => compassOn,
      open: (uid) => compassCalls.push(uid),
    };

    const mount = doc.createElement("div");
    doc.body.append(mount);
    const list = [
      { uid: "b1", title: "Architecture Map", kind: "plexus", pageUid: "p1", pageTitle: "Architecture", orderPath: [0], mini: MINI, miniState: "full", cards: 3, boards: 0, parent: null },
    ];
    const index = {
      entries: () => list,
      get: (uid) => list.find((e) => e.uid === uid) || null,
      version: () => 1,
      subscribe: () => () => {},
      refresh: () => Promise.resolve(),
      ensureMinis() {},
    };
    const queryCalls = [];
    const log = [];
    const view = createAtlasView({
      doc, win, mount, index,
      insets: () => ({ top: 40, right: 0, bottom: 0, left: 0 }),
      flags: { atlasMotion: false },
      onOpen: (uid) => log.push(["open", uid]),
      onOpenSidebar: (uid) => log.push(["sidebar", uid]),
      onOpenPageTitle: (title, opts) => log.push(["openPage", title, opts]),
      onNew: (opts) => { log.push(["new", opts]); return null; },
      onClose: () => { log.push(["close"]); view.hide(); },
      onQueryActive: ({ days, includeDaily }) => {
        queryCalls.push({ days, includeDaily });
        const out = [
          { pageUid: "p1", pageTitle: "Architecture", fragments: 24, lastEdited: 5000, meta: "24 fragments · 1d ago", boardCount: 1, primaryBoardUid: "b1", hasBoard: true, weight: 1, w: 340, h: 156 },
          { pageUid: "p2", pageTitle: "Reading List", fragments: 6, lastEdited: 4000, meta: "6 fragments · 3d ago", boardCount: 0, primaryBoardUid: null, hasBoard: false, weight: 0, w: 196, h: 92 },
        ];
        if (days === 90) out.push({ pageUid: "p3", pageTitle: "Q1 Goals", fragments: 4, lastEdited: 1000, meta: "4 fragments · 45d ago", boardCount: 0, primaryBoardUid: null, hasBoard: false, weight: 0, w: 196, h: 92 });
        if (includeDaily) out.push({ pageUid: "12-10-2026", pageTitle: "December 10th, 2026", fragments: 12, lastEdited: 4500, meta: "12 fragments · 2d ago", boardCount: 0, primaryBoardUid: null, hasBoard: false, weight: 0.5, w: 268, h: 124 });
        return out;
      },
    });
    const root = mount.querySelector(".pxd-atlas");
    const canvas = root.querySelector(".pxd-atlas__canvas");
    const fire = (target, type, init = {}) => stub.dispatch(target, type, { button: 0, ...init });
    const texts = () => (canvas.__ctx?.ops || []).filter((o) => o[0] === "fillText").map((o) => o[2]);

    // Opening Atlas MUST NOT query active pages!
    view.show({});
    stub.flushTimers();
    stub.flushFrames();
    assert.equal(queryCalls.length, 0, "never queries active pages on initial Atlas open");
    assert.equal(view.nodeScreenRect("region:active"), null);

    // Clicking Active chip queries 30d on demand and shows controls bar.
    const activeChip = root.querySelector(".pxd-atlas__active-chip");
    assert.ok(activeChip && activeChip.style.display !== "none");
    fire(activeChip, "click");
    stub.flushFrames();
    assert.deepEqual(queryCalls, [{ days: 30, includeDaily: false }]);
    assert.ok(view.nodeScreenRect("region:active"), "region:active laid out");
    assert.ok(texts().some((t) => t.includes("24 fragments · 1d ago")), "renders fragment meta");
    assert.ok(texts().includes("1 board"), "renders board count badge");

    // Toggle 90d and Include daily notes.
    const bar = root.querySelector(".pxd-atlas__active-bar");
    assert.ok(bar, "active controls bar shown");
    const btn90 = [...bar.querySelectorAll(".pxd-atlas__active-seg-btn")].find((b) => b.dataset.activeDays === "90");
    assert.ok(btn90);
    fire(btn90, "click");
    stub.flushFrames();
    assert.deepEqual(queryCalls.at(-1), { days: 90, includeDaily: false });
    assert.equal(view.stats().activePages, 3);

    fire(bar.querySelector(".pxd-atlas__active-daily"), "click");
    stub.flushFrames();
    assert.deepEqual(queryCalls.at(-1), { days: 90, includeDaily: true });
    assert.equal(view.stats().activePages, 4);

    // Primary click on active tile WITH a board opens its board.
    const r1 = view.nodeScreenRect("active:p1");
    assert.ok(r1);
    fire(canvas, "pointerdown", { clientX: r1.left + r1.x + 20, clientY: r1.top + r1.y + 20 });
    fire(canvas, "pointerup", { clientX: r1.left + r1.x + 20, clientY: r1.top + r1.y + 20 });
    assert.deepEqual(log.at(-1), ["open", "b1"]);

    // Primary click on active tile WITHOUT a board opens page; Shift-click opens in right sidebar.
    const r2 = view.nodeScreenRect("active:p2");
    assert.ok(r2);
    fire(canvas, "pointerdown", { clientX: r2.left + r2.x + 20, clientY: r2.top + r2.y + 20 });
    fire(canvas, "pointerup", { clientX: r2.left + r2.x + 20, clientY: r2.top + r2.y + 20 });
    assert.deepEqual(log.at(-1), ["openPage", "Reading List", { sidebar: false }]);

    fire(canvas, "pointerdown", { clientX: r2.left + r2.x + 20, clientY: r2.top + r2.y + 20, shiftKey: true });
    fire(canvas, "pointerup", { clientX: r2.left + r2.x + 20, clientY: r2.top + r2.y + 20, shiftKey: true });
    assert.deepEqual(log.at(-1), ["openPage", "Reading List", { sidebar: true }]);

    // Right-click menu includes Open in Compass when RoamCompass.isAvailable() === true.
    fire(canvas, "contextmenu", { clientX: r1.left + r1.x + 20, clientY: r1.top + r1.y + 20 });
    const menuLabels = [...root.querySelectorAll(".pxd-atlas__menu-item")].map((b) => b.textContent);
    assert.deepEqual(menuLabels, ["Open board", "New whiteboard on page", "Open in Compass", "Open page", "Open in sidebar"]);

    // When RoamCompass.isAvailable() is false, Open in Compass is hidden.
    compassOn = false;
    fire(canvas, "contextmenu", { clientX: r2.left + r2.x + 20, clientY: r2.top + r2.y + 20 });
    const noCompassLabels = [...root.querySelectorAll(".pxd-atlas__menu-item")].map((b) => b.textContent);
    assert.deepEqual(noCompassLabels, ["New whiteboard on page", "Open page", "Open in sidebar"]);

    // Quick-action Compass button opens Compass and closes Atlas.
    compassOn = true;
    const acts = activeTileActions({ role: "active", hasBoard: true, rect: { w: 340, h: 156 } }, r1, { compassAvailable: true });
    const compassBtn = acts.find((a) => a.id === "compass");
    assert.ok(compassBtn, "Compass quick action button geometry computed");
    fire(canvas, "pointerdown", { clientX: r1.left + compassBtn.rect.x + 5, clientY: r1.top + compassBtn.rect.y + 5 });
    fire(canvas, "pointerup", { clientX: r1.left + compassBtn.rect.x + 5, clientY: r1.top + compassBtn.rect.y + 5 });
    assert.deepEqual(compassCalls, ["p1"]);
    assert.equal(view.isOpen(), false, "Atlas closes onto Compass");
    view.destroy();
  } finally { restore(); }
});

test("piece invariant: src/model/atlas-active.js is in the atlas piece, never in core", async () => {
  assert.ok(PIECES.atlas.includes("src/model/atlas-active.js"));
  const scan = await esbuild({ ...bundleBuildOptions({ metafile: true }), minify: false });
  const plan = assignModules(scan.metafile, PIECES, "src/extension.js");
  assert.ok(scan.metafile.inputs["src/model/atlas-active.js"], "atlas-active.js is in the build");
  assert.equal(plan.core.has("src/model/atlas-active.js"), false, "not in core");
  assert.equal(plan.owner.get("src/model/atlas-active.js"), "atlas", "owned by atlas piece");
});
