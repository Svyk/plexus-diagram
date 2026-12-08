// S1/S2/S3 unit tests for src/view/board-finder.js (persisted folds, twisty button, peek sync, themes, keys).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createDomStub } from "./fixtures/dom-stub.js";
import { DAILY_ID, PAGES_ID } from "../src/model/finder-tree.js";
import { createBoardFinder, finderFoldsKey, FINDER_FOLDS_MAX, FINDER_SORT_KEY } from "../src/view/board-finder.js";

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

const SAMPLE_MINI = (title) => ({
  rects: [{ type: "card", x: 0.1, y: 0.1, w: 0.4, h: 0.3, title }],
  edges: [],
});

const ENTRIES = [
  entry("d1", { title: "Standup", day: "2026-12-06", pageUid: "12-06-2026", pageTitle: "December 6th, 2026" }),
  entry("a3", { title: "Courses", pageTitle: "Golf", orderPath: [0], mini: SAMPLE_MINI("Courses") }),
  entry("a1", { title: "Swing map", pageTitle: "Golf/Swing", orderPath: [1], cards: 12, mini: SAMPLE_MINI("Swing") }),
  entry("a2", { title: "Grip detail", pageTitle: "Golf/Swing", parent: "a1", root: "a1", orderPath: [1, 0], mini: SAMPLE_MINI("Grip") }),
  entry("z1", { title: "Zeta", pageTitle: "Alpha", orderPath: [0] }),
];

function fakeIndex(entries) {
  const list = entries;
  return {
    version: () => 1,
    entries: () => list,
    get: (uid) => list.find((e) => e.uid === uid) || null,
    subscribe: () => () => {},
  };
}

function makeHarness({ entries = ENTRIES, current = null, storage, graph = () => "G1" } = {}) {
  const stub = createDomStub({});
  const restore = stub.install();
  const doc = stub.document;
  const anchor = doc.createElement("div");
  anchor._rect = { left: 0, top: 80, right: 230, bottom: 114, width: 230, height: 34 };
  doc.body.append(anchor);
  const opened = [];
  const finder = createBoardFinder({
    doc,
    win: stub.window,
    index: fakeIndex(entries),
    storage: storage === undefined ? stub.window.localStorage : storage,
    graph,
    currentUid: () => current,
    onOpen: (uid) => opened.push(uid),
  });
  const key = (k, target = finder.root().querySelector(".pxd-finder__search")) => stub.dispatch(target, "keydown", { key: k });
  return { stub, restore, doc, anchor, finder, opened, key };
}

test("S1: folds persist per graph in localStorage across close/reopen and across instances, and degrade safely without storage", () => {
  const t = makeHarness({ graph: () => "my-graph" });
  try {
    t.finder.show({ node: t.anchor });
    const root = t.finder.root();
    const golf = root.querySelector('[data-id="p:Golf"]');
    t.stub.dispatch(golf, "click", {});
    assert.ok(t.finder.rows().some((r) => r.id === "b:a3"), "Golf expanded");
    const saved = JSON.parse(t.stub.window.localStorage.getItem(finderFoldsKey("my-graph")));
    assert.equal(saved["p:Golf"], true);

    // Close and reopen: Golf stays expanded!
    t.finder.hide();
    t.finder.show({ node: t.anchor });
    assert.ok(t.finder.rows().some((r) => r.id === "b:a3"), "fold state survives close/reopen");

    // A second finder instance on the same graph restores the saved folds.
    const second = createBoardFinder({
      doc: t.doc,
      win: t.stub.window,
      index: fakeIndex(ENTRIES),
      storage: t.stub.window.localStorage,
      graph: () => "my-graph",
    });
    second.show({ node: t.anchor });
    assert.ok(second.rows().some((r) => r.id === "b:a3"), "restored from localStorage on init");
    second.destroy();

    // A different graph does not share folds.
    const other = createBoardFinder({
      doc: t.doc,
      win: t.stub.window,
      index: fakeIndex(ENTRIES),
      storage: t.stub.window.localStorage,
      graph: () => "other-graph",
    });
    other.show({ node: t.anchor });
    assert.equal(other.rows().some((r) => r.id === "b:a3"), false, "isolated per graph");
    other.destroy();
  } finally { t.restore(); }

  // Broken storage (throws on get/set) and null storage work cleanly without throwing.
  const broken = {
    getItem() { throw new Error("SecurityError"); },
    setItem() { throw new Error("QuotaExceededError"); },
  };
  const t2 = makeHarness({ storage: broken, graph: () => "G" });
  try {
    t2.finder.show({ node: t2.anchor });
    t2.stub.dispatch(t2.finder.root().querySelector('[data-id="p:Golf"]'), "click", {});
    assert.ok(t2.finder.rows().some((r) => r.id === "b:a3"));
    t2.finder.hide();
    t2.finder.show({ node: t2.anchor });
    assert.ok(t2.finder.rows().some((r) => r.id === "b:a3"), "in-memory folds still survive hide/show when storage fails");
  } finally { t2.restore(); }
});

test("S1: parent board twisty is a button that toggles without opening; clicking row opens; collapsed page tag renders", () => {
  const t = makeHarness({ current: "a2" });
  try {
    t.finder.show({ node: t.anchor });
    const root = t.finder.root();
    // Zeta came from collapsed single-board page Alpha: shows page tag "Alpha".
    const zeta = root.querySelector('[data-id="b:z1"]');
    assert.equal(zeta.querySelector(".pxd-finder__page-tag")?.textContent, "Alpha");
    // Folded active-path ancestor Golf has revealed class and aria-expanded="false".
    const golf = root.querySelector('[data-id="p:Golf"]');
    assert.ok(golf.classList.contains("pxd-finder__row--revealed"));
    assert.equal(golf.getAttribute("aria-expanded"), "false");
    // Swing map has child Grip detail: its twisty is a button.
    const swing = root.querySelector('[data-id="b:a1"]');
    const twisty = swing.querySelector(".pxd-finder__twisty");
    assert.equal(twisty.tagName, "BUTTON");
    assert.equal(twisty.type, "button");
    // Clicking the twisty unfolds Swing map without opening it.
    t.stub.dispatch(twisty, "click", {});
    assert.deepEqual(t.opened, [], "twisty click does not open board");
    assert.equal(t.finder.isOpen(), true);
    assert.equal(t.finder.root().querySelector('[data-id="b:a1"]').getAttribute("aria-expanded"), "true");
    // Clicking the board label opens it.
    t.stub.dispatch(t.finder.root().querySelector('[data-id="b:a1"] .pxd-finder__label'), "click", {});
    assert.deepEqual(t.opened, ["a1"]);
  } finally { t.restore(); }
});

test("S1: ArrowLeft and ArrowRight navigation jumps keep peek preview in sync (G8)", () => {
  const t = makeHarness();
  try {
    t.finder.show({ node: t.anchor });
    const root = t.finder.root();
    const peek = root.querySelector(".pxd-finder__peek");
    const peekName = () => peek.querySelector(".pxd-finder__peek-name")?.textContent;
    // Open Golf and Swing map via clicks.
    t.stub.dispatch(root.querySelector('[data-id="p:Golf"]'), "click", {});
    t.stub.dispatch(root.querySelector('[data-id="b:a1"] .pxd-finder__twisty'), "click", {});
    // Move via ArrowDown to Swing map (b:a1).
    while (t.finder.activeId() !== "b:a1") t.key("ArrowDown");
    assert.equal(peek.hidden, false);
    assert.equal(peekName(), "Swing map");
    // ArrowRight jumps from open Swing map into its first child Grip detail (b:a2) and MUST update peek!
    t.key("ArrowRight");
    assert.equal(t.finder.activeId(), "b:a2");
    assert.equal(peek.hidden, false);
    assert.equal(peekName(), "Grip detail", "ArrowRight jump updates peek preview");
    // ArrowLeft jumps back to parent Swing map (b:a1) and MUST update peek!
    t.key("ArrowLeft");
    assert.equal(t.finder.activeId(), "b:a1");
    assert.equal(peek.hidden, false);
    assert.equal(peekName(), "Swing map", "ArrowLeft jump updates peek preview");
    // Collapse Swing map, then ArrowLeft to Golf (a page, no thumbnail) -> peek MUST hide!
    t.key("ArrowLeft");
    t.key("ArrowLeft");
    assert.equal(t.finder.activeId(), "p:Golf");
    assert.equal(peek.hidden, true, "ArrowLeft onto container hides stale peek preview");
  } finally { t.restore(); }
});

test("S1: light and dark theme tokens via bp3-dark, guide lines CSS, and Roam keyboard isolation", () => {
  const t = makeHarness();
  try {
    // Light theme
    t.doc.body.style.backgroundColor = "rgb(255, 255, 255)";
    t.stub.window.getComputedStyle = (node) => ({ backgroundColor: node?.style?.backgroundColor || "", getPropertyValue: () => "" });
    t.finder.show({ node: t.anchor });
    assert.ok(t.finder.root().classList.contains("pxd-tokens--light"));
    assert.equal(t.finder.root().classList.contains("pxd-tokens--dark"), false);

    // Roam sees zero keys when typing or pressing F2/Tab/Enter/Escape/Arrows in the finder.
    const roamSaw = [];
    t.doc.addEventListener("keydown", (e) => roamSaw.push(e.key));
    for (const k of ["F2", "Tab", "ArrowDown", "ArrowRight", "a", "Escape"]) t.key(k);
    assert.deepEqual(roamSaw, []);

    // Dark theme via bp3-dark
    t.doc.body.classList.add("bp3-dark");
    t.finder.show({ node: t.anchor });
    assert.ok(t.finder.root().classList.contains("pxd-tokens--dark"));
    assert.equal(t.finder.root().classList.contains("pxd-tokens--light"), false);
  } finally { t.restore(); }

  const css = readFileSync(new URL("../src/css/board-finder.css", import.meta.url), "utf8");
  assert.equal(css.includes("prefers-color-scheme"), false, "no prefers-color-scheme in finder CSS");
  assert.equal(/#[0-9a-f]{3,6}\b/i.test(css), false, "theme tokens only");
  assert.match(css, /repeating-linear-gradient[\s\S]*--pxd-border/, "per-depth vertical guide lines use --pxd-border");
  assert.match(css, /width:\s*20px[\s\S]*height:\s*22px|height:\s*22px[\s\S]*width:\s*20px/, "twisty hit target is 20x22 px");
});

test("S2: flat search renders full-width depth-0 rows with highlighted breadcrumb path and Enter opens top match", () => {
  const t = makeHarness({
    entries: [
      entry("b1", { title: "Overview", pageTitle: "My Life/Key Elements/Ops QM" }),
      entry("b2", { title: "IEH Samples", pageTitle: "My Life/Key Elements/Ops QM", parent: "b1", root: "b1", cards: 5 }),
    ],
  });
  try {
    t.finder.show({ node: t.anchor });
    const root = t.finder.root();
    const input = root.querySelector(".pxd-finder__search");
    input.value = "ieh";
    t.stub.dispatch(input, "input", {});
    const row = root.querySelector('[data-id="b:b2"]');
    assert.ok(row.classList.contains("pxd-finder__row--flat"), "flat search row class");
    assert.equal(row.getAttribute("aria-level"), "1", "depth 0 -> aria-level 1");
    assert.equal(row.querySelector(".pxd-finder__crumb")?.textContent, "My Life › Key Elements › Ops QM › Overview");
    assert.ok(row.querySelectorAll("mark.pxd-finder__hit").some((m) => m.textContent === "IEH"));
    t.key("Enter");
    assert.deepEqual(t.opened, ["b2"]);

    // Path-only match highlights the matched segment inside the breadcrumb too.
    t.finder.show({ node: t.anchor });
    input.value = "ops";
    t.stub.dispatch(input, "input", {});
    const crumbMarks = root.querySelector('[data-id="b:b1"] .pxd-finder__crumb').querySelectorAll("mark.pxd-finder__hit");
    assert.ok(crumbMarks.some((m) => m.textContent === "Ops"));
  } finally { t.restore(); }
});

test("S2: sort switcher cycles Outline -> Title -> Recent, persists in localStorage, and keeps input focus", () => {
  const entries = [
    entry("b1", { title: "Second", pageTitle: "Hub", orderPath: [0], edited: 100 }),
    entry("b2", { title: "First", pageTitle: "Hub", orderPath: [1], edited: 900 }),
    entry("b3", { title: "Newest", pageTitle: "Other", orderPath: [0], edited: 1200 }),
  ];
  const t = makeHarness({ entries });
  try {
    t.finder.show({ node: t.anchor });
    const root = t.finder.root();
    const input = root.querySelector(".pxd-finder__search");
    const sortBtn = root.querySelector('[data-act="sort"]');
    assert.ok(sortBtn, "sort switcher button renders");
    assert.match(sortBtn.textContent, /Outline/i);

    // Open Hub so we can see its children re-order.
    t.stub.dispatch(root.querySelector('[data-id="p:Hub"]'), "click", {});
    const hubKids = () => t.finder.rows().filter((r) => r.kind === "board" && (r.id === "b:b1" || r.id === "b:b2")).map((r) => r.label);
    assert.deepEqual(hubKids(), ["Second", "First"], "outline order");

    // Click sort -> Title
    t.stub.dispatch(sortBtn, "click", {});
    assert.match(sortBtn.textContent, /Title/i);
    assert.equal(t.stub.window.localStorage.getItem(FINDER_SORT_KEY), "title");
    assert.deepEqual(hubKids(), ["First", "Second"], "alphabetical order");
    assert.equal(t.doc.activeElement, input, "focus stays in search input");

    // Click sort -> Recent
    t.stub.dispatch(sortBtn, "click", {});
    assert.match(sortBtn.textContent, /Recent/i);
    assert.equal(t.stub.window.localStorage.getItem(FINDER_SORT_KEY), "recent");
    assert.equal(t.finder.rows().find((r) => r.depth === 1)?.label, "Newest", "most recently edited floats to top");

    // Second instance restores saved sort mode from localStorage.
    const second = createBoardFinder({
      doc: t.doc,
      win: t.stub.window,
      index: fakeIndex(entries),
      storage: t.stub.window.localStorage,
      graph: () => "G1",
    });
    second.show({ node: t.anchor });
    assert.match(second.root().querySelector('[data-act="sort"]').textContent, /Recent/i);
    second.destroy();
  } finally { t.restore(); }
});

test("S3: linked cross-page board renders link glyph, opens target board, and shows also-on badge when capped", () => {
  const entries = [
    entry("hub", { title: "Shared Hub", pageTitle: "Hub", mini: SAMPLE_MINI("Shared Hub") }),
    entry("p1", { title: "Parent 1", pageTitle: "P1", refs: ["hub"], edited: 600 }),
    entry("p2", { title: "Parent 2", pageTitle: "P2", refs: ["hub"], edited: 500 }),
    entry("p3", { title: "Parent 3", pageTitle: "P3", refs: ["hub"], edited: 400 }),
    entry("p4", { title: "Parent 4", pageTitle: "P4", refs: ["hub"], edited: 300 }),
    entry("p5", { title: "Parent 5", pageTitle: "P5", refs: ["hub"], edited: 200 }),
  ];
  const t = makeHarness({ entries });
  try {
    t.finder.show({ node: t.anchor });
    const root = t.finder.root();
    // Home row of Shared Hub shows "also on 2 more" (5 referencing boards, 3 shown + 2 more).
    const hubRow = root.querySelector('[data-id="b:hub"]');
    assert.equal(hubRow.querySelector(".pxd-finder__also")?.textContent, "also on 2 more");
    assert.match(hubRow.querySelector(".pxd-finder__also")?.getAttribute("title") || "", /Parent 4/);

    // Expand Parent 1 via its twisty button to reveal linked Shared Hub with link glyph.
    const p1Twisty = root.querySelector('[data-id="b:p1"] .pxd-finder__twisty');
    assert.equal(p1Twisty.tagName, "BUTTON");
    t.stub.dispatch(p1Twisty, "click", {});
    const linkedRow = root.querySelector(".pxd-finder__row--linked");
    assert.ok(linkedRow, "linked child row renders under Parent 1");
    assert.equal(linkedRow.querySelector(".pxd-finder__link-glyph")?.textContent, "↗");
    // Hovering linked row shows target board's peek preview.
    t.stub.dispatch(linkedRow, "pointerover", {});
    assert.equal(root.querySelector(".pxd-finder__peek").hidden, false);
    assert.equal(root.querySelector(".pxd-finder__peek-name").textContent, "Shared Hub");
    // Clicking linked row opens Shared Hub.
    t.stub.dispatch(linkedRow, "click", {});
    assert.deepEqual(t.opened, ["hub"]);

    // Parent 4 (past the cap of 3) has no linked child and stays a clean leaf.
    t.finder.show({ node: t.anchor });
    const p4Twisty = t.finder.root().querySelector('[data-id="b:p4"] .pxd-finder__twisty');
    assert.equal(p4Twisty.tagName, "SPAN", "capped parent has no noisy duplicate child");
  } finally { t.restore(); }
});

test("F-fix 1: flat search leaves ArrowLeft/ArrowRight to the search field even after ArrowDown", () => {
  const t = makeHarness();
  try {
    t.finder.show({ node: t.anchor });
    const root = t.finder.root();
    const input = root.querySelector(".pxd-finder__search");
    input.value = "swing";
    t.stub.dispatch(input, "input", {});
    assert.ok(t.finder.rows().every((r) => r.flat), "in flat search");
    t.key("ArrowDown");
    const active = t.finder.activeId();
    assert.ok(active, "ArrowDown selects a flat search row");

    const left = t.key("ArrowLeft");
    const right = t.key("ArrowRight");
    assert.equal(left.defaultPrevented, false, "ArrowLeft moves caret in flat search");
    assert.equal(right.defaultPrevented, false, "ArrowRight moves caret in flat search");
    assert.equal(left.propagationStopped, true, "Roam still does not see ArrowLeft");
    assert.equal(right.propagationStopped, true, "Roam still does not see ArrowRight");
    assert.equal(t.finder.activeId(), active, "selection unchanged by caret movement");

    // Clearing the query returns to tree mode where ArrowLeft folds again.
    input.value = "";
    t.stub.dispatch(input, "input", {});
    t.key("ArrowDown");
    assert.equal(t.finder.activeId(), DAILY_ID);
    const foldLeft = t.key("ArrowLeft");
    assert.equal(foldLeft.defaultPrevented, true, "tree mode ArrowLeft still folds");
  } finally { t.restore(); }
});

test("F-fix 3: stale peek hides on search, sort cycle, and parent collapse (cleared or moved active row)", () => {
  const entries = ENTRIES.map((e) => (e.uid === "z1" ? { ...e, mini: SAMPLE_MINI("Zeta") } : e));
  const t = makeHarness({ entries });
  try {
    t.finder.show({ node: t.anchor });
    const root = t.finder.root();
    const input = root.querySelector(".pxd-finder__search");
    const peek = root.querySelector(".pxd-finder__peek");

    // 1. Search hides stale peek (even when the same board stays the active hit at a new row position).
    t.stub.dispatch(root.querySelector('[data-id="p:Golf"]'), "click", {});
    t.stub.dispatch(root.querySelector('[data-id="b:a3"]'), "pointerover", {});
    assert.equal(peek.hidden, false, "peek shown on hovered board");
    input.value = "courses";
    t.stub.dispatch(input, "input", {});
    assert.equal(peek.hidden, true, "peek hides on search input");

    // 2. Sort cycle hides stale peek.
    input.value = "";
    t.stub.dispatch(input, "input", {});
    t.stub.dispatch(root.querySelector('[data-id="b:a3"]'), "pointerover", {});
    assert.equal(peek.hidden, false);
    t.stub.dispatch(root.querySelector('[data-act="sort"]'), "click", {});
    assert.equal(peek.hidden, true, "peek hides on sort cycle");

    // Reset sort back to outline.
    t.stub.dispatch(root.querySelector('[data-act="sort"]'), "click", {});
    t.stub.dispatch(root.querySelector('[data-act="sort"]'), "click", {});

    // 3. Collapsing parent when active child vanishes hides stale peek.
    t.stub.dispatch(root.querySelector('[data-id="b:a3"]'), "pointerover", {});
    assert.equal(peek.hidden, false);
    assert.equal(t.finder.activeId(), "b:a3");
    t.stub.dispatch(root.querySelector('[data-id="p:Golf"]'), "click", {});
    assert.equal(t.finder.activeId(), null);
    assert.equal(peek.hidden, true, "peek hides when collapsing parent clears activeId");

    // 4. Collapsing parent above an active sibling that stays visible but moves vertically hides stale peek.
    t.stub.dispatch(root.querySelector('[data-id="p:Golf"]'), "click", {});
    t.stub.dispatch(root.querySelector('[data-id="b:z1"]'), "pointerover", {});
    assert.equal(peek.hidden, false);
    assert.equal(t.finder.activeId(), "b:z1");
    t.stub.dispatch(root.querySelector('[data-id="p:Golf"]'), "click", {});
    assert.equal(t.finder.activeId(), "b:z1", "sibling stays active");
    assert.equal(peek.hidden, true, "peek hides when active row moves due to parent collapse");
  } finally { t.restore(); }
});

test("F-fix 5: folds map is LRU on toggle and trimmed to FINDER_FOLDS_MAX in memory and on read", () => {
  const mkPage = (name) => [
    entry(`${name}a`, { title: `${name} A`, pageTitle: name, orderPath: [0] }),
    entry(`${name}b`, { title: `${name} B`, pageTitle: name, orderPath: [1] }),
  ];
  const entries = [...mkPage("P0"), ...mkPage("P5"), ...mkPage("P6"), ...mkPage("PNew")];
  const t = makeHarness({ entries, graph: () => "LRU" });
  try {
    // Seed localStorage with FINDER_FOLDS_MAX + 5 entries: P0 + 4 pads at oldest end, then P5, P6, and remaining pads.
    const seed = {};
    seed["p:P0"] = true;
    for (let i = 0; i < 4; i += 1) seed[`p:old${i}`] = true;
    seed["p:P5"] = true;
    seed["p:P6"] = true;
    for (let i = 0; i < FINDER_FOLDS_MAX - 2; i += 1) seed[`p:pad${i}`] = true;
    assert.equal(Object.keys(seed).length, FINDER_FOLDS_MAX + 5);
    t.stub.window.localStorage.setItem(finderFoldsKey("LRU"), JSON.stringify(seed));

    t.finder.show({ node: t.anchor });
    const root = t.finder.root();
    // Capped on read: oldest P0 was trimmed; P5 and P6 survived.
    assert.equal(t.finder.rows().some((r) => r.id === "b:P0a"), false, "readFolds trims oldest entries beyond cap");
    assert.equal(t.finder.rows().some((r) => r.id === "b:P5a"), true, "P5 survives read cap");
    assert.equal(t.finder.rows().some((r) => r.id === "b:P6a"), true, "P6 survives read cap");

    // Toggle P5 off then back on -> LRU moves P5 to the most-recent end, making P6 the oldest entry.
    t.stub.dispatch(root.querySelector('[data-id="p:P5"]'), "click", {});
    t.stub.dispatch(root.querySelector('[data-id="p:P5"]'), "click", {});
    assert.equal(t.finder.rows().some((r) => r.id === "b:P5a"), true);

    // Expanding PNew pushes size over FINDER_FOLDS_MAX -> evicts P6 (not P5) both in memory and in storage.
    t.stub.dispatch(root.querySelector('[data-id="p:PNew"]'), "click", {});
    assert.equal(t.finder.rows().some((r) => r.id === "b:PNewa"), true, "PNew expanded");
    assert.equal(t.finder.rows().some((r) => r.id === "b:P5a"), true, "LRU-refreshed P5 stays expanded in memory");
    assert.equal(t.finder.rows().some((r) => r.id === "b:P6a"), false, "oldest P6 evicted from in-memory folds map");

    const saved = JSON.parse(t.stub.window.localStorage.getItem(finderFoldsKey("LRU")));
    assert.equal(Object.keys(saved).length, FINDER_FOLDS_MAX);
    assert.equal(saved["p:P5"], true, "LRU-refreshed P5 kept in storage");
    assert.equal("p:P6" in saved, false, "oldest P6 evicted from storage");
    assert.equal(saved["p:PNew"], true, "new entry saved");
  } finally { t.restore(); }
});

test("F-fix 6: CSS gives board label minimum width priority and truncates page tag first", () => {
  const css = readFileSync(new URL("../src/css/board-finder.css", import.meta.url), "utf8");
  const labelRule = css.match(/\.pxd-finder\.pxd-tokens\s+\.pxd-finder__label\s*\{([^}]*)\}/)?.[1] || "";
  const tagRule = css.match(/\.pxd-finder\.pxd-tokens\s+\.pxd-finder__page-tag\s*\{([^}]*)\}/)?.[1] || "";
  assert.match(labelRule, /min-width:\s*[1-9]\d*px/, "label has a positive min-width priority");
  assert.match(tagRule, /min-width:\s*0\b/, "page tag can shrink to 0");
  const labelShrink = Number(labelRule.match(/flex:\s*\d+\s+(\d+)/)?.[1] ?? 1);
  const tagShrink = Number(tagRule.match(/flex:\s*\d+\s+(\d+)/)?.[1] ?? 1);
  assert.ok(tagShrink > labelShrink, `page tag flex-shrink (${tagShrink}) must exceed label flex-shrink (${labelShrink})`);
});
