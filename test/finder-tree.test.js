// S1/S2/S3 unit tests for src/model/finder-tree.js (flatter tree, active-path reveal, cycle safety).
import test from "node:test";
import assert from "node:assert/strict";

import { DAILY_ID, PAGES_ID, buildFinderTree, finderRows } from "../src/model/finder-tree.js";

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
