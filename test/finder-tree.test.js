// S1/S2/S3 unit tests for src/model/finder-tree.js (flatter tree, active-path reveal, cycle safety).
import test from "node:test";
import assert from "node:assert/strict";

import { DAILY_ID, PAGES_ID, FINDER_SORTS, FINDER_LINKED_APPEARANCES_MAX, FINDER_LINKED_DEPTH_MAX, buildFinderTree, finderRows } from "../src/model/finder-tree.js";
import { boardRefsFromTop, createAtlasIndex } from "../src/model/atlas-index.js";

const entry = (uid, extra = {}) => ({
  uid,
  string: `{{[[diagram]]:${extra.title ?? uid}}}`,
  title: extra.title ?? uid,
  kind: "plexus",
  restored: false,
  follow: false,
  pageUid: extra.pageUid ?? `p-${extra.pageTitle ?? "Home"}`,
  pageTitle: extra.pageTitle ?? "Home",
  day: null,
  parentUid: "",
  order: 0,
  ancestors: [],
  orderPath: [0],
  parent: null,
  root: null,
  created: 0,
  edited: 0,
  mini: null,
  miniState: "none",
  stamp: null,
  cards: null,
  boards: 0,
  ...extra,
});

test("S1: single-board leaf page collapses into one directly clickable board row with its nested children", () => {
  const t = buildFinderTree([
    entry("z1", { title: "Zeta", pageTitle: "Alpha" }),
    entry("t1", { title: "Taxes", pageTitle: "Taxes" }),
    entry("u1", { title: "", pageTitle: "Roadmap" }),
    entry("a1", { title: "Swing map", pageTitle: "Golf/Swing", orderPath: [1] }),
    entry("a2", { title: "Grip detail", pageTitle: "Golf/Swing", parent: "a1", root: "a1", orderPath: [1, 0] }),
    entry("a3", { title: "Courses", pageTitle: "Golf", orderPath: [0] }),
  ]);

  const pages = t.nodes.get(PAGES_ID);
  assert.deepEqual(
    pages.children.map((c) => `${c.kind}:${c.label}`),
    ["page:Golf", "board:Roadmap", "board:Taxes", "board:Zeta"],
    "single-board pages sit directly under Pages; multi-item Golf stays a page",
  );
  assert.equal(t.nodes.has("p:Alpha"), false, "collapsed page node is removed");
  assert.equal(t.nodes.has("p:Taxes"), false);
  assert.equal(t.nodes.has("p:Roadmap"), false);

  const zeta = t.boardOf.get("z1");
  assert.equal(zeta.parent, PAGES_ID);
  assert.equal(zeta.fromPage, true);
  assert.equal(zeta.pageLabel, "Alpha");
  assert.equal(zeta.pagePath, "Alpha");

  const taxes = t.boardOf.get("t1");
  assert.equal(taxes.pageLabel, "", "identical board and page title has no redundant page subtitle");
  assert.equal(taxes.pagePath, "Taxes");

  const roadmap = t.boardOf.get("u1");
  assert.equal(roadmap.label, "Roadmap", "untitled single-board page adopts the page label");
  assert.equal(roadmap.dim, false);
  assert.equal(roadmap.pageLabel, "");
  assert.equal(roadmap.pagePath, "Roadmap");

  const golf = t.nodes.get("p:Golf");
  assert.deepEqual(
    golf.children.map((c) => `${c.kind}:${c.label}`),
    ["board:Courses", "board:Swing map"],
    "Golf keeps its own board before its collapsed single-board sub-page",
  );
  const swing = t.boardOf.get("a1");
  assert.equal(swing.parent, "p:Golf");
  assert.equal(swing.fromPage, true);
  assert.equal(swing.pageLabel, "Swing");
  assert.equal(swing.pagePath, "Golf/Swing");
  assert.deepEqual(swing.children.map((c) => c.uid), ["a2"], "nested child stays under its board");
});

test("S1: empty single-child namespace chains collapse into joined A/B prefixes", () => {
  const t = buildFinderTree([
    // Single board at depth 3 -> collapses namespace chain AND single-board page all the way to depth 1.
    entry("n1", { title: "Deep", pageTitle: "Lab/Notes/2026" }),
    // Two boards at depth 3 -> collapses empty namespaces into page "Work/Q1/Plan".
    entry("w1", { title: "One", pageTitle: "Work/Q1/Plan", orderPath: [0] }),
    entry("w2", { title: "Two", pageTitle: "Work/Q1/Plan", orderPath: [1] }),
    // Forking namespace -> collapses "Org" into "Org/Team", keeping both leaf children.
    entry("o1", { title: "Eng Map", pageTitle: "Org/Team/Eng" }),
    entry("o2", { title: "Ops Map", pageTitle: "Org/Team/Ops" }),
    // Mid-tree empty single-child namespace under a real page.
    entry("g1", { title: "Overview", pageTitle: "Golf", orderPath: [0] }),
    entry("g2", { title: "Irons", pageTitle: "Golf/Gear/Clubs", orderPath: [0] }),
    entry("g3", { title: "Wedges", pageTitle: "Golf/Gear/Clubs", orderPath: [1] }),
  ]);

  const deep = t.boardOf.get("n1");
  assert.equal(deep.parent, PAGES_ID);
  assert.equal(deep.pageLabel, "Lab/Notes/2026");
  assert.equal(deep.pagePath, "Lab/Notes/2026");
  assert.equal(t.nodes.has("p:Lab"), false);
  assert.equal(t.nodes.has("p:Lab/Notes"), false);
  assert.equal(t.nodes.has("p:Lab/Notes/2026"), false);

  const workPlan = t.nodes.get("p:Work/Q1/Plan");
  assert.equal(workPlan?.kind, "page");
  assert.equal(workPlan?.label, "Work/Q1/Plan");
  assert.equal(workPlan?.parent, PAGES_ID);
  assert.equal(t.nodes.has("p:Work"), false);
  assert.equal(t.nodes.has("p:Work/Q1"), false);

  const orgTeam = t.nodes.get("p:Org/Team");
  assert.equal(orgTeam?.kind, "namespace");
  assert.equal(orgTeam?.label, "Org/Team");
  assert.equal(orgTeam?.parent, PAGES_ID);
  assert.equal(t.nodes.has("p:Org"), false);
  assert.deepEqual(orgTeam.children.map((c) => `${c.kind}:${c.label}:${c.pageLabel}`), [
    "board:Eng Map:Eng",
    "board:Ops Map:Ops",
  ]);

  const clubs = t.nodes.get("p:Golf/Gear/Clubs");
  assert.equal(clubs?.parent, "p:Golf");
  assert.equal(clubs?.label, "Gear/Clubs");
  assert.equal(t.nodes.has("p:Golf/Gear"), false);
});

test("S1: parent cycles (2-node and self) terminate safely and place every board once", () => {
  const t = buildFinderTree([
    entry("c1", { title: "C1", pageTitle: "Loop", parent: "c2" }),
    entry("c2", { title: "C2", pageTitle: "Loop", parent: "c1" }),
    entry("s1", { title: "Self", pageTitle: "Solo", parent: "s1" }),
  ]);
  assert.equal(t.boardOf.get("c1").parent, "p:Loop");
  assert.equal(t.boardOf.get("c2").parent, "p:Loop");
  assert.equal(t.boardOf.get("s1").parent, PAGES_ID);
  let count = 0;
  const walk = (n) => { if (n.kind === "board") count += 1; n.children.forEach(walk); };
  t.roots.forEach(walk);
  assert.equal(count, 3);
});

test("S1: active-path reveal shows only the chain to current through folded ancestors without exploding siblings", () => {
  const t = buildFinderTree([
    entry("d1", { title: "Standup", day: "2026-12-06", pageUid: "12-06-2026", pageTitle: "December 6th, 2026" }),
    entry("a3", { title: "Courses", pageTitle: "Golf", orderPath: [0] }),
    entry("a1", { title: "Swing map", pageTitle: "Golf/Swing", orderPath: [1] }),
    entry("a2", { title: "Grip detail", pageTitle: "Golf/Swing", parent: "a1", root: "a1", orderPath: [1, 0] }),
    entry("a4", { title: "Stance", pageTitle: "Golf/Swing", parent: "a1", root: "a1", orderPath: [1, 1] }),
    entry("z1", { title: "Zeta", pageTitle: "Alpha", orderPath: [0] }),
  ]);

  // Default (no manual folds): Golf and Swing map stay folded (open: false) yet reveal ONLY Swing map -> Grip detail.
  let out = finderRows(t, { current: "a2" });
  const pageLabels = out.rows.filter((r) => r.node.id !== DAILY_ID && r.node.parent !== DAILY_ID).map((r) => `${"  ".repeat(r.depth)}${r.node.label}`);
  assert.deepEqual(pageLabels, [
    "Pages",
    "  Golf",
    "    Swing map",
    "      Grip detail",
    "  Zeta",
  ], "siblings Courses and Stance are NOT exploded when Golf and Swing map are folded");
  const golfRow = out.rows.find((r) => r.node.id === "p:Golf");
  const swingRow = out.rows.find((r) => r.node.id === "b:a1");
  assert.equal(golfRow.open, false);
  assert.equal(golfRow.revealed, true);
  assert.equal(swingRow.open, false);
  assert.equal(swingRow.revealed, true);

  // Explicit manual fold on Pages and Golf still reveals the path to current while hiding Zeta and Courses!
  out = finderRows(t, { current: "a2", open: new Map([[DAILY_ID, false], [PAGES_ID, false], ["p:Golf", false]]) });
  assert.deepEqual(
    out.rows.map((r) => `${"  ".repeat(r.depth)}${r.node.label}`),
    ["Daily notes", "Pages", "  Golf", "    Swing map", "      Grip detail"],
  );

  // Explicitly opening Golf reveals its sibling Courses too, while Swing map stays folded revealing only Grip detail.
  out = finderRows(t, { current: "a2", open: new Map([["p:Golf", true]]) });
  const golfSlice = out.rows.filter((r) => r.node.id !== DAILY_ID && r.node.parent !== DAILY_ID).map((r) => `${"  ".repeat(r.depth)}${r.node.label}`);
  assert.deepEqual(golfSlice, [
    "Pages",
    "  Golf",
    "    Courses",
    "    Swing map",
    "      Grip detail",
    "  Zeta",
  ]);
});

test("S2: non-empty query returns flat depth-0 board rows ranked by exact -> prefix -> substring -> path with pathSegments", () => {
  const t = buildFinderTree([
    entry("d1", { title: "Standup", day: "2026-12-06", pageUid: "12-06-2026", pageTitle: "December 6th, 2026" }),
    entry("d2", { title: "Sub standup", day: "2026-12-06", pageUid: "12-06-2026", pageTitle: "December 6th, 2026", parent: "d1", root: "d1" }),
    entry("p1", { title: "Overview", pageTitle: "Ops/Plan" }),
    entry("p2", { title: "Plan", pageTitle: "Work" }),
    entry("p3", { title: "Plan Q1", pageTitle: "Work" }),
    entry("p4", { title: "Master Plan", pageTitle: "Work" }),
    entry("n1", { title: "Swing map", pageTitle: "Golf/Swing", orderPath: [0] }),
    entry("n2", { title: "Grip detail", pageTitle: "Golf/Swing", parent: "n1", root: "n1", orderPath: [0, 0] }),
  ]);

  // Ranking: exact ("Plan") -> prefix ("Plan Q1") -> substring ("Master Plan") -> path match ("Overview" on "Ops/Plan").
  const ranked = finderRows(t, { query: "plan" });
  assert.deepEqual(ranked.rows.map((r) => r.node.label), ["Plan", "Plan Q1", "Master Plan", "Overview"]);
  assert.ok(ranked.rows.every((r) => r.depth === 0 && r.flat === true && r.hit === true && r.kids === false));
  assert.equal(ranked.total, 4);
  assert.deepEqual(ranked.rows[3].pathSegments, ["Ops", "Plan"]);

  // Nested board carries page segments + ancestor board titles in pathSegments, and matches ancestor board title too.
  const nested = finderRows(t, { query: "grip" });
  assert.equal(nested.rows.length, 1);
  assert.equal(nested.rows[0].depth, 0);
  assert.deepEqual(nested.rows[0].pathSegments, ["Golf", "Swing", "Swing map"]);

  const viaParentBoard = finderRows(t, { query: "swing" });
  assert.deepEqual(viaParentBoard.rows.map((r) => r.node.label), ["Swing map", "Grip detail"]);

  // Daily boards and nested daily boards include readable daily pathSegments and match date words.
  const daily = finderRows(t, { query: "dec 2026" });
  assert.equal(daily.rows.length, 2);
  const standup = daily.rows.find((r) => r.node.uid === "d1");
  const sub = daily.rows.find((r) => r.node.uid === "d2");
  assert.deepEqual(standup.pathSegments, ["Daily notes", "Sun, Dec 6, 2026"]);
  assert.deepEqual(sub.pathSegments, ["Daily notes", "Sun, Dec 6, 2026", "Standup"]);
});

test("S2: buildFinderTree supports outline, title, and recent sort modes", () => {
  assert.deepEqual(FINDER_SORTS, ["outline", "title", "recent"]);
  const entries = [
    entry("d1", { title: "Zulu", day: "2026-12-06", pageUid: "12-06-2026", pageTitle: "December 6th, 2026", orderPath: [0], edited: 100 }),
    entry("d2", { title: "Alpha", day: "2026-12-07", pageUid: "12-07-2026", pageTitle: "December 7th, 2026", orderPath: [0], edited: 50 }),
    entry("b1", { title: "Second in outline", pageTitle: "Hub", orderPath: [0], edited: 200 }),
    entry("b2", { title: "First alphabetically", pageTitle: "Hub", orderPath: [1], edited: 500 }),
    entry("c1", { title: "Fresh page", pageTitle: "ZetaPage", orderPath: [0], edited: 900 }),
    entry("c2", { title: "Old page", pageTitle: "AlphaPage", orderPath: [0], edited: 10 }),
  ];

  // Outline (default): Hub boards follow orderPath; Pages children alphabetical.
  const tOutline = buildFinderTree(entries, { sort: "outline" });
  assert.deepEqual(tOutline.nodes.get("p:Hub").children.map((c) => c.label), ["Second in outline", "First alphabetically"]);
  assert.deepEqual(tOutline.nodes.get(PAGES_ID).children.map((c) => c.label), ["Fresh page", "Hub", "Old page"]);

  // Title: Hub boards and daily month boards sort A-Z by label.
  const tTitle = buildFinderTree(entries, { sort: "title" });
  assert.deepEqual(tTitle.nodes.get("p:Hub").children.map((c) => c.label), ["First alphabetically", "Second in outline"]);
  assert.deepEqual(tTitle.nodes.get("m:2026-12").children.map((c) => c.label), ["Alpha", "Zulu"]);

  // Recent: most recently edited floats to the top at every level (containers inherit max edited of subtree).
  const tRecent = buildFinderTree(entries, { sort: "recent" });
  assert.deepEqual(tRecent.nodes.get(PAGES_ID).children.map((c) => c.label), ["Fresh page", "Hub", "Old page"]);
  assert.deepEqual(tRecent.nodes.get("p:Hub").children.map((c) => c.label), ["First alphabetically", "Second in outline"]);
  assert.deepEqual(tRecent.nodes.get("m:2026-12").children.map((c) => c.label), ["Zulu", "Alpha"]);
});

test("S3: boardRefsFromTop and atlas-index capture board-card refs from Top and section Members with zero extra reads", async () => {
  const top = {
    ":block/uid": "boardA",
    ":block/string": "{{[[diagram]]:Board A}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      { ":block/uid": "c1", ":block/string": "((boardB))", ":block/order": 0, ":block/props": {} },
      { ":block/uid": "s1", ":block/string": "Section 1", ":block/order": 1, ":block/props": { ":plexus": { ":type": "section" } } },
      { ":block/uid": "e1", ":block/string": "Connections", ":block/order": 2, ":block/props": { ":plexus": { ":type": "edges" } } },
      { ":block/uid": "c2", ":block/string": "((boardA))", ":block/order": 3, ":block/props": {} },
    ],
  };
  const members = new Map([
    ["s1", [
      { ":block/uid": "m1", ":block/string": "((boardC))", ":block/order": 0, ":block/props": {} },
      { ":block/uid": "m2", ":block/string": "{{diagram ((boardD))}}", ":block/order": 1, ":block/props": {} },
    ]],
    ["e1", [
      { ":block/uid": "edge1", ":block/string": "((boardIgnored))", ":block/order": 0, ":block/props": {} },
    ]],
  ]);
  assert.deepEqual(boardRefsFromTop(top, members), ["boardB", "boardC", "boardD"], "skips self and Connections container");

  // Full index flow: Top + Members populate entry.refs without any extra host calls.
  let topCalls = 0;
  let memberCalls = 0;
  const host = {
    listDiagramBlocks: () => [
      {
        ":block/uid": "boardA", ":block/string": "{{[[diagram]]:Board A}}", ":block/order": 0,
        ":block/props": { ":plexus": { ":v": 2 } },
        ":block/_children": [{ ":block/uid": "pageA", ":node/title": "Page A" }],
      },
      {
        ":block/uid": "boardB", ":block/string": "{{[[diagram]]:Board B}}", ":block/order": 0,
        ":block/props": { ":plexus": { ":v": 2 } },
        ":block/_children": [{ ":block/uid": "pageB", ":node/title": "Page B" }],
      },
    ],
    pullBoardTop: (uid) => {
      topCalls += 1;
      if (uid === "boardA") return top;
      return { ":block/uid": uid, ":block/string": "{{[[diagram]]:Board B}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [] };
    },
    pullBoardMembers: (uids) => {
      memberCalls += 1;
      return uids.map((id) => ({ ":block/uid": id, ":block/children": members.get(id) || [] }));
    },
  };
  const timers = { idle: (fn) => { fn(); return () => {}; }, task: (fn) => { fn(); return () => {}; } };
  const idx = createAtlasIndex({ host, timers });
  await idx.refresh();
  // Cold before Top reads: refs is null and degrades gracefully in buildFinderTree.
  assert.equal(idx.get("boardA").refs, null);
  assert.equal(buildFinderTree(idx.entries()).boardOf.get("boardA").children.length, 0);
  idx.ensureMinis(["boardA", "boardB"]);
  assert.deepEqual(idx.get("boardA").refs, ["boardB", "boardC", "boardD"]);
  assert.equal(topCalls, 2);
  assert.equal(memberCalls, 2, "only the normal section + connections reads, zero extra queries");
  idx.dispose();
});

test("S3: cross-page board-card ref nests under referencing board with linked:true, keeps home entry, no duplicate for outline child, cycle-safe", () => {
  const t = buildFinderTree([
    entry("a", { title: "Alpha Map", pageTitle: "Page A", refs: ["b", "subA"] }),
    entry("subA", { title: "Outline Sub", pageTitle: "Page A", parent: "a", root: "a", orderPath: [0, 0] }),
    entry("b", { title: "Beta Map", pageTitle: "Page B", refs: ["a"] }),
  ]);

  // Board A has primary outline child subA (NOT duplicated as linked!) and linked cross-page child b.
  const nodeA = t.boardOf.get("a");
  assert.deepEqual(nodeA.children.map((c) => `${c.uid}:${Boolean(c.linked)}`), ["subA:false", "b:true"]);

  // Board B's home entry stays intact under Pages, and its mutual link back to A terminates cleanly without looping!
  const nodeB = t.boardOf.get("b");
  assert.equal(nodeB.parent, PAGES_ID);
  assert.deepEqual(nodeB.children.map((c) => `${c.uid}:${Boolean(c.linked)}`), ["a:true"]);

  // Inside linked B (under A), mutual link back to A is blocked by per-path visited set -> zero loop!
  const linkedB = nodeA.children.find((c) => c.uid === "b");
  assert.equal(linkedB.linked, true);
  assert.equal(linkedB.children.some((c) => c.uid === "a"), false, "mutual cycle A <-> B terminates");

  // Flat search returns each board exactly once (never duplicates linked appearances).
  const searchB = finderRows(t, { query: "beta" });
  assert.deepEqual(searchB.rows.map((r) => r.node.uid), ["b"]);
  const searchA = finderRows(t, { query: "alpha" });
  assert.deepEqual(searchA.rows.map((r) => r.node.uid), ["a", "subA"]);
});

test("S3: heavily-referenced board (5+ boards) caps linked appearances and reports alsoOn count", () => {
  assert.equal(FINDER_LINKED_APPEARANCES_MAX, 3);
  const hub = entry("hub", { title: "Shared Hub", pageTitle: "Hub" });
  const parents = Array.from({ length: 6 }, (_, i) => entry(`p${i + 1}`, {
    title: `Parent ${i + 1}`,
    pageTitle: `P${i + 1}`,
    refs: ["hub"],
    edited: (6 - i) * 100,
  }));
  const t = buildFinderTree([hub, ...parents]);

  // Count how many referencing boards show `hub` as a linked child.
  const shownUnder = parents.filter((p) => t.boardOf.get(p.uid).children.some((c) => c.uid === "hub" && c.linked));
  assert.equal(shownUnder.length, FINDER_LINKED_APPEARANCES_MAX, "capped at 3 referencing boards");
  assert.deepEqual(shownUnder.map((p) => p.uid), ["p1", "p2", "p3"], "most recently edited referencing boards win");

  // Home node reports the remaining 3 capped appearances.
  const hubNode = t.boardOf.get("hub");
  assert.equal(hubNode.alsoOn, 3);
  assert.deepEqual(hubNode.alsoOnNames, ["Parent 4", "Parent 5", "Parent 6"]);
});

test("F-fix 2: linked appearances cap holds across transitive links (depth 1 only)", () => {
  assert.equal(FINDER_LINKED_DEPTH_MAX, 1);
  const entries = [entry("hub", { title: "Hub", pageTitle: "Hub" })];
  for (let i = 1; i <= 3; i += 1) {
    entries.push(entry(`m${i}`, { title: `Mid ${i}`, pageTitle: `Mid ${i}`, refs: ["hub"] }));
    for (let j = 1; j <= 3; j += 1) {
      entries.push(entry(`t${i}_${j}`, { title: `Top ${i}-${j}`, pageTitle: `Top ${i}-${j}`, refs: [`m${i}`] }));
    }
  }
  const t = buildFinderTree(entries);
  const linkedByUid = new Map();
  const walk = (n) => {
    if (n.linked) {
      linkedByUid.set(n.uid, (linkedByUid.get(n.uid) || 0) + 1);
      assert.equal(n.children.some((c) => c.linked), false, "linked node does not expand further linked children");
    }
    for (const c of n.children) walk(c);
  };
  for (const r of t.roots) walk(r);
  assert.equal(linkedByUid.get("hub"), FINDER_LINKED_APPEARANCES_MAX, "hub appears at most 3 times total");
  assert.equal(t.boardOf.get("hub").alsoOn, 0);
});

test("F-fix 2: late board direct link survives a large graph and alsoOn counts every omitted placement", () => {
  // Early board A0 fans out to 520 targets (exceeding the 500 total linked budget), while late board Z0 links directly to ZT.
  const targets = Array.from({ length: 520 }, (_, i) => entry(`x${i}`, { title: `Target ${i}`, pageTitle: `T_${String(i).padStart(3, "0")}` }));
  const entries = [
    entry("a0", { title: "Early Hub", pageTitle: "A0", refs: targets.map((x) => x.uid) }),
    ...targets,
    entry("zt", { title: "Late Target", pageTitle: "ZT" }),
    entry("z0", { title: "Late Board", pageTitle: "Z0", refs: ["zt"] }),
  ];
  const t = buildFinderTree(entries);

  // Late board Z0's direct link to ZT must survive saturation from early board A0.
  assert.equal(
    t.boardOf.get("z0").children.some((c) => c.uid === "zt" && c.linked),
    true,
    "late board's direct link survives a large graph",
  );
  assert.equal(t.boardOf.get("zt").alsoOn, 0);

  // Total linked nodes across the tree respect the 500 budget, and every omitted target reports alsoOn === 1.
  const shownTargets = new Set();
  let totalLinked = 0;
  const walk = (n) => {
    if (n.linked) {
      totalLinked += 1;
      shownTargets.add(n.uid);
    }
    for (const c of n.children) walk(c);
  };
  for (const r of t.roots) walk(r);
  assert.equal(totalLinked, 500);
  let omittedCount = 0;
  for (const x of targets) {
    const node = t.boardOf.get(x.uid);
    if (shownTargets.has(x.uid)) {
      assert.equal(node.alsoOn, 0);
    } else {
      omittedCount += 1;
      assert.equal(node.alsoOn, 1, `omitted ${x.uid} must report alsoOn === 1`);
      assert.deepEqual(node.alsoOnNames, ["Early Hub"]);
    }
  }
  assert.equal(omittedCount, 21, "521 total direct links - 500 cap = 21 omitted from Early Hub");
});

test("F-fix 4: untitled single-board page keeps its page title and sort position stable before and after Top reads", () => {
  const base = [
    entry("m1", { title: "Middle", pageTitle: "Middle" }),
    entry("z1", { title: "Zeta", pageTitle: "Zeta" }),
  ];
  const before = buildFinderTree([
    ...base,
    entry("u1", { title: "", pageTitle: "Roadmap", mini: null }),
  ]);
  const after = buildFinderTree([
    ...base,
    entry("u1", {
      title: "",
      pageTitle: "Roadmap",
      mini: { rects: [{ type: "card", title: "Alpha card", x: 0, y: 0, w: 0.3, h: 0.3 }], edges: [] },
    }),
  ]);

  const uBefore = before.boardOf.get("u1");
  const uAfter = after.boardOf.get("u1");
  assert.equal(uBefore.label, "Roadmap");
  assert.equal(uAfter.label, "Roadmap", "label must not flip to first card title after Top read");
  assert.equal(uAfter.dim, false);
  assert.equal(uAfter.pageLabel, "");
  assert.deepEqual(
    after.nodes.get(PAGES_ID).children.map((c) => c.label),
    before.nodes.get(PAGES_ID).children.map((c) => c.label),
    "sort position stays identical before and after Top read",
  );
  assert.deepEqual(after.nodes.get(PAGES_ID).children.map((c) => c.label), ["Middle", "Roadmap", "Zeta"]);

  // Multi-board page still keeps card-derived displayName (dim: true) for its untitled boards.
  const multi = buildFinderTree([
    entry("u2", { title: "", pageTitle: "Multi", orderPath: [0], mini: { rects: [{ type: "card", title: "Card A", x: 0, y: 0, w: 0.3, h: 0.3 }], edges: [] } }),
    entry("u3", { title: "Named", pageTitle: "Multi", orderPath: [1] }),
  ]);
  assert.equal(multi.boardOf.get("u2").label, "Card A");
  assert.equal(multi.boardOf.get("u2").dim, true);
});

test("F-fix 7: dead mini.rects r.ref fallback is removed", () => {
  const t = buildFinderTree([
    entry("a", {
      title: "Alpha",
      pageTitle: "A",
      refs: null,
      mini: { rects: [{ type: "card", ref: "b", x: 0, y: 0, w: 0.3, h: 0.3 }], edges: [] },
    }),
    entry("b", { title: "Beta", pageTitle: "B" }),
  ]);
  assert.deepEqual(t.boardOf.get("a").children, [], "mini.rects[].ref does not fabricate linked children");
});
