// N1 (docs/re-heptabase-navigation.md section 12): the board finder on hover. The tree and filter are pure; the view
// runs on the DOM stub; the entries hand off to it after their hover delays.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createDomStub } from "./fixtures/dom-stub.js";
import {
  DAILY_ID, PAGES_ID, boardMark, buildFinderTree, finderRows, highlightRanges, recentChips,
} from "../src/model/finder-tree.js";
import { createBoardFinder, FINDER_CLOSE_MS, hostTone, mayTakeFocus } from "../src/view/board-finder.js";
import { createAtlasTab, FLYOUT_SIDEBAR_MS, FLYOUT_TOPBAR_MS, HOVER_PREWARM_MS } from "../src/view/atlas-tab.js";
import { createTopbarButton } from "../src/view/topbar-button.js";
import { createAtlasShell } from "../src/atlas-shell.js";
import { PIECES } from "../scripts/pieces.mjs";

const entry = (uid, extra = {}) => ({
  uid, string: `{{[[diagram]]:${extra.title ?? uid}}}`, title: extra.title ?? uid, kind: "plexus", restored: false, follow: false,
  pageUid: extra.pageUid ?? `p-${extra.pageTitle ?? "Home"}`, pageTitle: extra.pageTitle ?? "Home", day: null,
  parentUid: "", order: 0, ancestors: [], orderPath: [0], parent: null, root: null, created: 0, edited: 0,
  mini: null, miniState: "none", stamp: null, cards: null, boards: 0, ...extra,
});

const ENTRIES = [
  entry("d1", { title: "Standup", day: "2026-12-06", pageUid: "12-06-2026", pageTitle: "December 6th, 2026" }),
  entry("d2", { title: "Retro", day: "2026-11-30", pageUid: "11-30-2026", pageTitle: "November 30th, 2026" }),
  entry("d3", { title: "Plan", day: "2026-12-07", pageUid: "12-07-2026", pageTitle: "December 7th, 2026" }),
  entry("a1", { title: "Swing map", pageTitle: "Golf/Swing", orderPath: [1], cards: 12 }),
  entry("a2", { title: "Grip detail", pageTitle: "Golf/Swing", parent: "a1", root: "a1", orderPath: [1, 0] }),
  entry("a3", { title: "Courses", pageTitle: "Golf", orderPath: [0] }),
  entry("z1", { title: "Zeta", pageTitle: "Alpha", orderPath: [0] }),
];

const labels = (rows) => rows.map((r) => `${"  ".repeat(r.depth)}${r.label ?? r.node?.label}`);

test("tree: daily boards under their month newest first, pages by name with namespaces, nested boards under their board", () => {
  const t = buildFinderTree(ENTRIES);
  assert.deepEqual(t.roots.map((r) => r.id), [DAILY_ID, PAGES_ID]);
  const daily = t.nodes.get(DAILY_ID);
  assert.deepEqual(daily.children.map((m) => m.label), ["December 2026", "November 2026"]);
  assert.deepEqual(daily.children[0].children.map((b) => b.label), ["Plan", "Standup"], "newest day first");
  assert.equal(daily.children[0].children[0].prefix, "Mon 7");
  const pages = t.nodes.get(PAGES_ID);
  assert.deepEqual(pages.children.map((p) => `${p.kind}:${p.label}`), ["page:Golf", "board:Zeta"], "single-board page Alpha collapses into board Zeta");
  const golf = t.nodes.get("p:Golf");
  assert.deepEqual(golf.children.map((c) => `${c.kind}:${c.label}`), ["board:Courses", "board:Swing map"], "own boards before collapsed sub-pages");
  assert.equal(t.boardOf.get("a1").pageLabel, "Swing");
  assert.deepEqual(t.boardOf.get("a1").children.map((c) => c.label), ["Grip detail"], "nested board under its board");
});

test("tree: a namespace with no page, a parent on another page, and a parent cycle are all placed once", () => {
  const t = buildFinderTree([
    entry("n1", { title: "Deep", pageTitle: "Lab/Notes/2026" }),
    entry("x1", { title: "Other", pageTitle: "A", parent: "y1" }),
    entry("y1", { title: "Elsewhere", pageTitle: "B" }),
    entry("c1", { title: "C1", pageTitle: "Loop", parent: "c2" }),
    entry("c2", { title: "C2", pageTitle: "Loop", parent: "c1" }),
  ]);
  assert.equal(t.boardOf.get("n1").parent, PAGES_ID, "empty single-child namespace chain and single-board page collapse");
  assert.equal(t.boardOf.get("n1").pagePath, "Lab/Notes/2026");
  assert.equal(t.boardOf.get("x1").parent, PAGES_ID, "a parent on another page does not adopt it");
  assert.equal(t.boardOf.get("x1").pagePath, "A");
  assert.equal(t.boardOf.get("c1").parent, "p:Loop", "a cycle is cut at the page");
  assert.equal(t.boardOf.get("c2").parent, "p:Loop");
  let count = 0;
  const walk = (n) => { if (n.kind === "board") count += 1; n.children.forEach(walk); };
  t.roots.forEach(walk);
  assert.equal(count, 5, "every board appears exactly once");
});

test("rows with no query: groups open, the rest folded except active-path reveal to the current board", () => {
  const t = buildFinderTree(ENTRIES);
  let out = finderRows(t, {});
  assert.deepEqual(labels(out.rows.map((r) => ({ depth: r.depth, label: r.node.label }))), [
    "Daily notes", "  December 2026", "  November 2026", "Pages", "  Golf", "  Zeta",
  ]);
  assert.equal(out.total, 7);
  out = finderRows(t, { current: "a2" });
  assert.deepEqual(out.rows.map((r) => r.node.label).slice(4), ["Golf", "Swing map", "Grip detail", "Zeta"]);
  out = finderRows(t, { current: "a2", open: new Map([["p:Golf", false], [DAILY_ID, false]]) });
  assert.deepEqual(out.rows.map((r) => r.node.label), ["Daily notes", "Pages", "Golf", "Swing map", "Grip detail", "Zeta"]);
});

test("rows with a query: flat depth-0 matches with breadcrumb paths, no match is empty", () => {
  const t = buildFinderTree(ENTRIES);
  let out = finderRows(t, { query: "grip" });
  assert.deepEqual(out.rows.map((r) => r.node.label), ["Grip detail"]);
  assert.deepEqual(out.rows[0].pathSegments, ["Golf", "Swing", "Swing map"]);
  assert.equal(out.rows[0].depth, 0);
  assert.equal(out.total, 1);
  out = finderRows(t, { query: "alpha" });
  assert.deepEqual(out.rows.map((r) => r.node.label), ["Zeta"]);
  assert.deepEqual(out.rows[0].pathSegments, ["Alpha"]);
  out = finderRows(t, { query: "dec 2026" });
  assert.ok(out.rows.some((r) => r.node.label === "Plan") && out.rows.some((r) => r.node.label === "Standup"), "date words match");
  out = finderRows(t, { query: "nothing here" });
  assert.deepEqual(out.rows, []);
  out = finderRows(buildFinderTree(Array.from({ length: 30 }, (_, i) => entry(`m${i}`, { title: `M ${i}` }))), { max: 10, open: new Map([["p:Home", true]]) });
  assert.equal(out.rows.length, 10);
  assert.equal(out.cut, true);
});

test("highlight ranges are case-insensitive and merged", () => {
  assert.deepEqual(highlightRanges("Swing Map swing", ["swing"]), [[0, 5], [10, 15]]);
  assert.deepEqual(highlightRanges("abcdef", ["bcd", "cde"]), [[1, 5]]);
  assert.deepEqual(highlightRanges("abc", []), []);
});

test("recent chips: up to five, names from the index, a cold uid named by the fallback or left out", () => {
  const byUid = new Map(ENTRIES.map((e) => [e.uid, e]));
  const chips = recentChips(["a1", "a1", "cold", "gone", "d1", "d2", "d3", "a3"], {
    get: (uid) => byUid.get(uid),
    fallback: (uid) => (uid === "cold" ? "Cold board" : null),
  });
  assert.deepEqual(chips.map((c) => c.name), ["Swing map", "Cold board", "Standup", "Retro", "Plan"]);
});

test("board mark: the largest coloured section, else the kind", () => {
  const mini = { rects: [{ type: "section", color: "blue", w: 0.2, h: 0.2 }, { type: "section", color: "green", w: 0.5, h: 0.5 }, { type: "card", color: "red", w: 0.9, h: 0.9 }] };
  assert.deepEqual(boardMark({ kind: "plexus", mini }), { color: "green", kind: "plexus" });
  assert.deepEqual(boardMark({ kind: "native" }), { color: null, kind: "native" });
  assert.deepEqual(boardMark({ kind: "plexus", follow: true }), { color: null, kind: "follow" });
  assert.deepEqual(boardMark(null), { color: null, kind: "unknown" });
});

// ---------------------------------------------------------------- view

function fakeIndex(entries, { version = 1 } = {}) {
  let ver = version;
  let list = entries;
  const subs = new Set();
  const idx = {
    refreshes: 0,
    entries: () => list,
    get: (uid) => list.find((e) => e.uid === uid) || null,
    version: () => ver,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    subs,
    refresh() { idx.refreshes += 1; return Promise.resolve(); },
    fill(next) { list = next; ver += 1; for (const fn of subs) fn({ membership: true }); },
  };
  return idx;
}

function setupView({ entries = ENTRIES, version = 1, recent = [], current = null, readTitle = () => null } = {}) {
  const stub = createDomStub({});
  const restore = stub.install();
  const doc = stub.document;
  const anchor = doc.createElement("div");
  anchor._rect = { left: 0, top: 100, right: 230, bottom: 134, width: 230, height: 34 };
  doc.body.append(anchor);
  const index = fakeIndex(entries, { version });
  const opened = [];
  let maps = 0;
  const finder = createBoardFinder({
    doc, win: stub.window, index,
    getRecent: () => recent,
    currentUid: () => current,
    readTitle,
    onOpen: (uid) => opened.push(uid),
    onOpenMap: () => { maps += 1; },
  });
  const key = (k, target = finder.root().querySelector(".pxd-finder__search")) => stub.dispatch(target, "keydown", { key: k });
  return { stub, restore, doc, anchor, index, finder, opened, maps: () => maps, key };
}

test("view: shows beside the entry with the tree, takes focus only when nothing is edited, never reads a warm index", () => {
  const t = setupView({ recent: ["a1", "d3"], current: "a1" });
  try {
    t.finder.show({ node: t.anchor, placement: "right" });
    const root = t.finder.root();
    assert.equal(root.style.left, "234px", "the entry's right edge plus 4 px");
    assert.equal(root.style.top, "97px", "top-aligned minus 3 px");
    assert.ok(root.classList.contains("pxd-finder--open"));
    assert.equal(t.doc.activeElement, root.querySelector(".pxd-finder__search"));
    assert.equal(t.index.refreshes, 0, "warm: no read");
    const chips = root.querySelectorAll(".pxd-finder__chip");
    assert.deepEqual(chips.map((c) => c.getAttribute("data-uid")), ["a1", "d3"]);
    assert.ok(chips[0].classList.contains("pxd-finder__chip--here"));
    const here = root.querySelector(".pxd-finder__row--here");
    assert.equal(here?.getAttribute("data-id"), "b:a1", "the current board's row has the accent bar, its branch open");
    assert.equal(here.querySelector(".pxd-finder__count").textContent, "12");
    t.finder.hide();
    assert.equal(root.style.display, "none");

    // A Roam block being edited keeps focus.
    const ta = t.doc.createElement("textarea");
    t.doc.body.append(ta);
    ta.focus();
    t.finder.show({ node: t.anchor });
    assert.equal(t.doc.activeElement, ta);
    assert.equal(mayTakeFocus(t.doc), false);
  } finally { t.restore(); }
});

test("view: keys in the field never reach Roam; arrows, Right/Left folds, Enter opens, Escape closes", () => {
  const t = setupView();
  try {
    const roamSaw = [];
    t.doc.addEventListener("keydown", (e) => roamSaw.push(e.key));
    t.finder.show({ node: t.anchor });
    t.key("ArrowDown");
    assert.equal(t.finder.activeId(), DAILY_ID);
    t.key("ArrowLeft");
    assert.deepEqual(t.finder.rows().map((r) => r.label).slice(0, 2), ["Daily notes", "Pages"], "Left folds the group");
    t.key("ArrowRight");
    t.key("ArrowRight");
    assert.equal(t.finder.activeId(), "m:2026-12", "Right opens, then moves into the first child");
    t.key("ArrowRight");
    t.key("ArrowRight");
    assert.equal(t.finder.activeId(), "b:d3");
    t.key("Enter");
    assert.deepEqual(t.opened, ["d3"]);
    assert.equal(t.finder.isOpen(), false, "opening a board closes the finder");
    assert.deepEqual(roamSaw, [], "no key reached the document");
    t.finder.show({ node: t.anchor });
    t.key("Escape");
    assert.equal(t.finder.isOpen(), false);
    assert.deepEqual(roamSaw, []);
  } finally { t.restore(); }
});

test("view: typing filters with highlights, Enter opens the first match, no match shows one line and Open map", () => {
  const t = setupView();
  try {
    t.finder.show({ node: t.anchor });
    const root = t.finder.root();
    const input = root.querySelector(".pxd-finder__search");
    input.value = "swing";
    t.stub.dispatch(input, "input", {});
    const hits = root.querySelectorAll("mark.pxd-finder__hit").map((m) => m.textContent);
    assert.ok(hits.includes("Swing"), "the matched characters are marked");
    assert.equal(root.querySelector(".pxd-finder__recent").hidden, true, "recents step aside while searching");
    t.key("Enter");
    assert.deepEqual(t.opened, ["a1"]);
    t.finder.show({ node: t.anchor });
    input.value = "qqq";
    t.stub.dispatch(input, "input", {});
    assert.equal(root.querySelector(".pxd-finder__empty").textContent, "No diagram matches");
    t.stub.dispatch(root.querySelector(".pxd-finder__map"), "click", {});
    assert.equal(t.maps(), 1);
    assert.equal(t.finder.isOpen(), false);
  } finally { t.restore(); }
});

test("view: a cold index shows the recents named by one pull each, a loading line, reads once and fills", async () => {
  const pulls = [];
  const t = setupView({ entries: [], version: 0, recent: ["a1"], readTitle: (uid) => { pulls.push(uid); return "{{[[diagram]]:Swing map}}"; } });
  try {
    t.finder.show({ node: t.anchor });
    const root = t.finder.root();
    assert.equal(t.index.refreshes, 1);
    assert.equal(root.querySelector(".pxd-finder__empty").textContent, "Loading diagrams…");
    assert.equal(root.querySelector(".pxd-finder__chip-name").textContent, "Swing map");
    assert.deepEqual(pulls, ["a1"]);
    t.index.fill(ENTRIES);
    assert.ok(t.finder.rows().length > 2, "the tree fills when the index publishes");
    await Promise.resolve();
    t.finder.hide();
    t.finder.show({ node: t.anchor });
    assert.equal(t.index.refreshes, 1, "warm now: no second read");
  } finally { t.restore(); }
});

test("view: leaving closes after the delay unless the user clicked or typed; outside pointerdown closes; closed leaves no listener", () => {
  const t = setupView();
  try {
    const before = t.stub.listenerCount();
    t.finder.show({ node: t.anchor });
    const root = t.finder.root();
    const rootListeners = t.stub.listenerCount() - before;
    t.finder.anchorLeave();
    assert.equal([...t.stub.timers][0].ms, FINDER_CLOSE_MS);
    t.stub.dispatch(root, "pointerenter", {});
    assert.equal(t.stub.timers.size, 0, "the pointer reached the flyout: no close");
    t.stub.dispatch(root, "pointerleave", {});
    t.stub.flushTimers();
    assert.equal(t.finder.isOpen(), false);
    t.finder.show({ node: t.anchor });
    t.stub.dispatch(root.querySelector(".pxd-finder__search"), "pointerdown", {});
    t.stub.dispatch(root, "pointerleave", {});
    assert.equal(t.stub.timers.size, 0, "sticky after a click inside");
    t.stub.dispatch(t.doc.body, "pointerdown", {});
    assert.equal(t.finder.isOpen(), false, "a pointerdown outside closes it");
    assert.ok(rootListeners >= 2);
    t.finder.destroy();
    assert.equal(t.stub.listenerCount(), before, "destroyed: nothing left");
  } finally { t.restore(); }
});

test("view: the host tone comes from Roam's markers, then the body colour", () => {
  const t = setupView();
  try {
    assert.equal(hostTone(t.doc, t.stub.window), "");
    t.doc.body.classList.add("bp3-dark");
    t.finder.show({ node: t.anchor });
    assert.ok(t.finder.root().classList.contains("pxd-tokens--dark"));
    t.finder.hide();
    t.doc.body.classList.remove("bp3-dark");
    t.doc.body.style.backgroundColor = "rgb(255, 255, 255)";
    t.stub.window.getComputedStyle = (node) => ({ backgroundColor: node?.style?.backgroundColor || "", getPropertyValue: () => "" });
    t.finder.show({ node: t.anchor });
    assert.ok(t.finder.root().classList.contains("pxd-tokens--light"), "a light Roam on a dark OS stays light");
  } finally { t.restore(); }
});

test("view: the peek preview draws a thumbnail already in memory and never for a board without one", () => {
  const withMini = ENTRIES.map((e) => (e.uid === "a3" ? { ...e, mini: { rects: [{ type: "card", x: 0.1, y: 0.1, w: 0.3, h: 0.3, title: "x" }], edges: [] } } : e));
  const t = setupView({ entries: withMini });
  try {
    t.finder.show({ node: t.anchor });
    const root = t.finder.root();
    t.key("ArrowDown");
    t.key("ArrowDown");
    t.key("ArrowDown");
    t.key("ArrowDown");
    t.key("ArrowDown");
    const peek = root.querySelector(".pxd-finder__peek");
    const row = root.querySelector('[data-id="p:Golf"]');
    t.stub.dispatch(row, "pointerover", {});
    assert.equal(peek.hidden, true, "a page row has no preview");
    t.key("ArrowRight");
    t.stub.dispatch(root.querySelector('[data-id="b:a3"]'), "pointerover", {});
    assert.equal(peek.hidden, false);
    assert.equal(peek.querySelector(".pxd-finder__peek-name").textContent, "Courses");
  } finally { t.restore(); }
});

// ---------------------------------------------------------------- entries and shell

function sidebar(doc) {
  const content = doc.createElement("div");
  content.className = "roam-sidebar-content";
  const all = doc.createElement("div");
  all.className = "log-button rm-left-sidebar__all-pages";
  content.append(all);
  doc.body.append(content);
}

test("sidebar entry: one timer at a time, prewarm at 80 ms then the flyout at 250 ms; leaving tells the flyout", () => {
  const stub = createDomStub({});
  const restore = stub.install();
  try {
    sidebar(stub.document);
    const calls = [];
    const tab = createAtlasTab({
      doc: stub.document, win: stub.window,
      onToggle: () => calls.push("toggle"), onIntent: () => calls.push("intent"),
      onFlyout: (node) => calls.push(["flyout", Boolean(node)]),
      onHoverEnter: () => calls.push("enter"), onHoverLeave: () => calls.push("leave"),
    });
    tab.ensure();
    const before = stub.listenerCount();
    const node = tab.node();
    stub.dispatch(node, "pointerenter", {});
    assert.equal(stub.timers.size, 1);
    assert.equal([...stub.timers][0].ms, HOVER_PREWARM_MS);
    stub.flushTimers();
    assert.equal(stub.timers.size, 1);
    assert.equal([...stub.timers][0].ms, FLYOUT_SIDEBAR_MS - HOVER_PREWARM_MS);
    stub.flushTimers();
    assert.deepEqual(calls, ["enter", "intent", ["flyout", true]]);
    assert.equal(stub.listenerCount(), before + 1, "pointerleave stays while the pointer is on the entry");
    stub.dispatch(node, "pointerleave", {});
    assert.deepEqual(calls.at(-1), "leave");
    assert.equal(stub.listenerCount(), before, "idle again: click, keydown, pointerenter");
    stub.dispatch(node, "pointerenter", {});
    stub.dispatch(node, "pointerleave", {});
    stub.flushTimers();
    assert.ok(!calls.slice(4).some((c) => Array.isArray(c)), "a short pass opens nothing");
    tab.dispose();
  } finally { restore(); }
});

test("top bar button: the flyout after 400 ms", () => {
  const stub = createDomStub({});
  const restore = stub.install();
  try {
    const bar = stub.document.createElement("div");
    bar.className = "rm-topbar";
    const sp = stub.document.createElement("div");
    sp.className = "rm-topbar__left-spacer";
    bar.append(sp);
    stub.document.body.append(bar);
    const calls = [];
    const btn = createTopbarButton({ doc: stub.document, win: stub.window, onIntent: () => calls.push("intent"), onFlyout: () => calls.push("flyout") });
    btn.ensure();
    stub.dispatch(btn.node(), "pointerenter", {});
    stub.flushTimers();
    assert.equal([...stub.timers][0].ms, FLYOUT_TOPBAR_MS - HOVER_PREWARM_MS);
    stub.flushTimers();
    assert.deepEqual(calls, ["intent", "flyout"]);
    btn.dispose();
  } finally { restore(); }
});

test("shell: a hover opens the finder from the lazy piece below the top bar button or beside the entry; a click toggles the Atlas and closes it", () => {
  const stub = createDomStub({});
  const restore = stub.install();
  try {
    const doc = stub.document;
    sidebar(doc);
    const shows = [];
    let hides = 0;
    let made = 0;
    let openArgs = null;
    const finder = { show: (o) => shows.push(o.placement), hide: () => { hides += 1; }, isOpen: () => true, destroy() {} };
    let viewOpen = false;
    const shell = createAtlasShell({
      doc, win: stub.window, host: {}, history: { state: null, pushState() {}, replaceState() {}, back() {} },
      storage: stub.window.localStorage, graph: () => "G",
      idle: () => () => {},
      factories: {
        index: () => ({ prewarm() {}, get: () => null, entries: () => [], dispose() {} }),
        actions: () => ({ canDrop: () => ({}), move: async () => ({}) }),
        view: () => ({ show() { viewOpen = true; }, hide() { viewOpen = false; }, isOpen: () => viewOpen, destroy() {} }),
        finder: (args) => { made += 1; openArgs = args; return finder; },
      },
    });
    shell.reconcile();
    const entryNode = doc.querySelector(".pxd-nav-diagrams");
    stub.dispatch(entryNode, "pointerenter", {});
    stub.flushTimers();
    stub.flushTimers();
    assert.deepEqual(shows, ["right"]);
    assert.equal(made, 1);
    assert.equal(typeof openArgs.onOpen, "function");
    stub.dispatch(entryNode, "click", {});
    assert.equal(hides, 1, "the click closes the finder");
    assert.equal(viewOpen, true, "and keeps its toggle");
    shell.dispose();
  } finally { restore(); }
});

test("build: the finder rides in the Atlas piece and its styles never reach start code", () => {
  assert.ok(PIECES.atlas.includes("src/view/board-finder.js"));
  for (const path of ["src/atlas-shell.js", "src/view/atlas-tab.js", "src/view/topbar-button.js"]) {
    assert.equal(readFileSync(new URL(`../${path}`, import.meta.url), "utf8").includes("pxd-finder"), false, path);
  }
  const css = readFileSync(new URL("../src/css/board-finder.css", import.meta.url), "utf8");
  assert.equal(css.includes("prefers-color-scheme"), false, "the theme comes from Roam's markers");
  assert.match(css, /prefers-reduced-motion: reduce[\s\S]*animation: none/);
  assert.equal(/#[0-9a-f]{3,6}\b/i.test(css), false, "colours from the theme tokens only");
  const core = readFileSync(new URL("../deploy/extension.css", import.meta.url), "utf8");
  assert.equal(core.includes(".pxd-finder"), false, "the finder's rules load with the piece (only keyframe names stay core)");
});

test("Fix BC N1 note: the peek hides when the pointer leaves the rows for the search box or footer, and comes back on the row", () => {
  const withMini = ENTRIES.map((e) => (e.uid === "a3" ? { ...e, mini: { rects: [{ type: "card", x: 0.1, y: 0.1, w: 0.3, h: 0.3, title: "x" }], edges: [] } } : e));
  const t = setupView({ entries: withMini });
  try {
    t.finder.show({ node: t.anchor });
    const root = t.finder.root();
    for (let i = 0; i < 5; i += 1) t.key("ArrowDown");
    t.stub.dispatch(root.querySelector('[data-id="p:Golf"]'), "pointerover", {});
    t.key("ArrowRight");
    const peek = root.querySelector(".pxd-finder__peek");
    const a3 = root.querySelector('[data-id="b:a3"]');
    t.stub.dispatch(a3, "pointerover", {});
    assert.equal(peek.hidden, false);
    t.stub.dispatch(root.querySelector(".pxd-finder__search"), "pointerover", {});
    assert.equal(peek.hidden, true, "the search box hides it");
    t.stub.dispatch(a3, "pointerover", {});
    assert.equal(peek.hidden, false, "back on the same row shows it again");
    t.stub.dispatch(root.querySelector(".pxd-finder__map"), "pointerover", {});
    assert.equal(peek.hidden, true, "the footer hides it");
  } finally { t.restore(); }
});

test("Fix R3 must-fix 5: a click on a group row or a twisty keeps the keyboard in the finder", () => {
  const t = setupView();
  try {
    t.finder.show({ node: t.anchor });
    const root = t.finder.root();
    const input = root.querySelector(".pxd-finder__search");
    assert.equal(t.doc.activeElement, input);
    assert.equal(root.tabIndex, -1, "the flyout itself can hold focus");
    const group = root.querySelectorAll(".pxd-finder__row").find((r) => !String(r.getAttribute("data-id")).startsWith("b:"));
    const down = t.stub.dispatch(group, "mousedown", { button: 0 });
    assert.equal(down.defaultPrevented, true, "a press on a row does not take focus from the field");
    // A browser that moved focus to the body anyway: the click puts it back.
    t.doc.activeElement = t.doc.body;
    const before = t.finder.rows().length;
    t.stub.dispatch(group, "click", { button: 0 });
    assert.notEqual(t.finder.rows().length, before, "the group folded or unfolded");
    assert.equal(t.doc.activeElement, input, "focus is back in the field");
    // Keys still go to the finder, aimed at the focused element.
    t.stub.dispatch(t.doc.activeElement, "keydown", { key: "ArrowDown" });
    assert.ok(t.finder.activeId(), "ArrowDown moves in the list");
    // A twisty on a board with nested boards.
    const twisty = root.querySelectorAll(".pxd-finder__row--board").map((r) => r.querySelector(".pxd-finder__twisty")).find((x) => x && x.textContent);
    if (twisty) {
      t.doc.activeElement = t.doc.body;
      t.stub.dispatch(twisty, "click", { button: 0 });
      assert.equal(t.doc.activeElement, input);
    }
    // Focus on the flyout itself (not the field): Escape still closes it, and the key is the flyout's.
    t.doc.activeElement = root;
    const esc = t.stub.dispatch(t.doc.body, "keydown", { key: "Escape" });
    assert.equal(t.finder.isOpen(), false);
    assert.equal(esc.propagationStopped, true);
  } finally { t.restore(); }
});
