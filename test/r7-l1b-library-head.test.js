import assert from "node:assert/strict";
import test from "node:test";

import { PANEL_WIDTH_DEFAULT } from "../src/model/info.js";
import { PANEL_GROUPS, PANEL_PRIMARY_TABS } from "../src/model/panel-nav.js";
import { createPanel } from "../src/view/panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const timers = { later: () => () => {}, frame: () => () => {} };

function setup(on = {}, host = {}, { width } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const panel = createPanel({ doc: stub.document, root, host, timers, on, ...(width ? { width } : {}) });
  return { stub, restore, root, panel };
}
const q = (root, sel) => root.querySelector(sel);
const chip = (f, id) => f.root.querySelectorAll(".pxd-panel__chip").find((b) => b.dataset.chip === id);
const lit = (f) => f.root.querySelectorAll(".pxd-panel__chip").filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.dataset.chip);
const ROWS = [
  { title: "Garden plan", kind: "page" },
  { title: "Reading notes", kind: "page" },
];
const pageCard = (title) => ({ string: `[[${title}]]`, text: title, kind: "page", label: "page" });

test("L1-b: the first tab is Library and the Journal tab is Calendar; ids stay", () => {
  assert.deepEqual(PANEL_PRIMARY_TABS.map((t) => [t.id, t.label]), [["search", "Library"], ["info", "Info"]]);
  const journal = PANEL_GROUPS[0].tabs.find((t) => t.id === "journal");
  assert.equal(journal.label, "Calendar");
  assert.equal(PANEL_WIDTH_DEFAULT, 420);
});

test("L1-b: type chips are multi-select; All clears; the last chip off is All again", (t) => {
  const saved = [];
  const f = setup({ saveTypes: (types) => saved.push(types) });
  t.after(f.restore);
  f.panel.open("search");
  const input = q(f.root, ".pxd-panel__input");
  assert.equal(input.placeholder, "Search the library…");
  // R8 LB-b: Not on this board sits in the same row, apart from the type chips (no data-chip).
  assert.deepEqual(f.root.querySelectorAll(".pxd-panel__chip").filter((b) => b.dataset.chip).map((b) => b.getAttribute("aria-label")), ["All", "Pages", "Blocks", "Days", "PDFs", "Pictures", "Boards"]);
  assert.deepEqual(lit(f), ["all"]);
  chip(f, "pages").click();
  assert.deepEqual(saved.at(-1), ["page"]);
  assert.deepEqual(lit(f), ["pages"]);
  chip(f, "blocks").click();
  assert.deepEqual(new Set(saved.at(-1)), new Set(["page", "block"]));
  assert.deepEqual(lit(f), ["pages", "blocks"]);
  chip(f, "pages").click();
  assert.deepEqual(saved.at(-1), ["block"]);
  chip(f, "blocks").click();
  assert.deepEqual(lit(f), ["all"], "the last chip off shows everything again");
  chip(f, "pictures").click();
  assert.deepEqual(new Set(saved.at(-1)), new Set(["image", "figure"]));
  chip(f, "all").click();
  assert.deepEqual(lit(f), ["all"]);
  // The detailed type list behind Filters stays in step with the chips.
  assert.equal(q(f.root, ".pxd-panel__type-btn").textContent, "All");
});

test("L1-b: Cards | List is remembered per device and sets the pane's view class", (t) => {
  const saved = [];
  const f = setup({ saveLibraryView: (v) => saved.push(v), loadLibraryView: () => "" });
  t.after(f.restore);
  const pane = q(f.root, ".pxd-panel__pane--search");
  assert.equal(pane.classList.contains("pxd-panel__pane--cards"), true, "Cards is the default");
  const listBtn = f.root.querySelectorAll(".pxd-panel__view-btn").find((b) => b.dataset.libview === "list");
  listBtn.click();
  assert.deepEqual(saved, ["list"]);
  assert.equal(pane.classList.contains("pxd-panel__pane--cards"), false);
  assert.equal(pane.classList.contains("pxd-panel__pane--list"), true);
  assert.equal(listBtn.getAttribute("aria-pressed"), "true");
  const g = setup({ loadLibraryView: () => "list" });
  t.after(g.restore);
  assert.equal(q(g.root, ".pxd-panel__pane--search").classList.contains("pxd-panel__pane--list"), true);
});

test("L1-b: one Filters button holds every filter, counts the ones that are on, and clears them", async (t) => {
  const f = setup({}, { librarySearch: () => ({ rows: [], queries: [] }) });
  t.after(f.restore);
  f.panel.open("search");
  const btn = q(f.root, ".pxd-panel__filters-btn");
  const pop = q(f.root, ".pxd-panel__filters-pop");
  assert.equal(pop.style.display, "none");
  for (const sel of [".pxd-panel__type-btn", ".pxd-panel__sort-btn", ".pxd-panel__more-btn", ".pxd-panel__tag", ".pxd-panel__days", ".pxd-panel__pages", ".pxd-panel__meaning", ".pxd-panel__swatches", ".pxd-panel__orphan"]) {
    assert.ok(pop.contains(q(f.root, sel)), `${sel} sits behind Filters`);
  }
  btn.click();
  assert.equal(pop.style.display, "");
  assert.equal(btn.getAttribute("aria-expanded"), "true");
  const tag = q(f.root, ".pxd-panel__tag");
  tag.value = "#idea";
  f.stub.dispatch(tag, "keydown", { key: "Enter" });
  await tick();
  const count = q(f.root, ".pxd-panel__filters-count");
  assert.equal(count.textContent, "1");
  assert.notEqual(count.style.display, "none");
  q(f.root, ".pxd-panel__filters-clear").click();
  await tick();
  assert.equal(tag.value, "");
  assert.equal(count.style.display, "none");
  // Escape inside the popover closes it; a click outside closes it too.
  f.stub.dispatch(tag, "keydown", { key: "Escape" });
  assert.equal(pop.style.display, "none");
  btn.click();
  q(f.root, ".pxd-panel__list").click();
  assert.equal(pop.style.display, "none");
});

test("L1-b: Cards | Calendar sits on the Library and Calendar tabs only", (t) => {
  const f = setup();
  t.after(f.restore);
  f.panel.open("search");
  const seg = q(f.root, ".pxd-panel__seg");
  assert.notEqual(seg.style.display, "none");
  const cal = seg.querySelectorAll(".pxd-panel__seg-btn").find((b) => b.dataset.seg === "journal");
  cal.click();
  assert.equal(f.panel.currentTab(), "journal");
  assert.notEqual(seg.style.display, "none");
  assert.equal(cal.getAttribute("aria-pressed"), "true");
  f.panel.open("info");
  assert.equal(seg.style.display, "none");
  seg.querySelectorAll(".pxd-panel__seg-btn").find((b) => b.dataset.seg === "search").click();
  assert.equal(f.panel.currentTab(), "search");
});

test("L1-b: an empty library opens on Recent, then For this board; empty sections are left out", async (t) => {
  const browsed = [];
  let suggest = [pageCard("Soil tests")];
  const f = setup({ boardSuggestions: async (cap) => { assert.equal(cap, 12); return suggest; } }, {
    browse(sort) { browsed.push(sort); return { rows: ROWS.map((r) => ({ string: `[[${r.title}]]`, text: r.title, kind: "page", label: "page" })), queries: [] }; },
  });
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  await tick();
  assert.deepEqual(browsed, ["edited"], "Best match lists what was edited last");
  const kids = [...q(f.root, ".pxd-panel__list").children];
  const heads = kids.filter((n) => n.classList.contains("pxd-panel__section-head")).map((n) => n.textContent);
  assert.deepEqual(heads, ["Recent", "For this board"]);
  assert.equal(kids[0].textContent, "Recent");
  const boardHead = kids.findIndex((n) => n.textContent === "For this board");
  assert.equal(kids[boardHead + 1].dataset.string, "[[Soil tests]]");
  // No suggestions: no heading.
  suggest = [];
  const g = setup({ boardSuggestions: async () => suggest }, { browse: () => ({ rows: [], queries: [] }) });
  t.after(g.restore);
  g.panel.open("search");
  await tick();
  await tick();
  assert.deepEqual(g.root.querySelectorAll(".pxd-panel__section-head").map((n) => n.textContent), []);
});

test("L1-b: the chips fold to icons when the panel is narrow", (t) => {
  const f = setup({}, {}, { width: 300 });
  t.after(f.restore);
  const panel = q(f.root, ".pxd-panel");
  assert.equal(panel.classList.contains("pxd-panel--narrow"), true);
  assert.ok(chip(f, "pages").querySelector(".bp3-icon-document"));
  assert.equal(chip(f, "pages").getAttribute("title"), null);
  assert.equal(chip(f, "pages").getAttribute("data-tip"), "library.chip.pages");
  f.panel.setWidth(440);
  assert.equal(panel.classList.contains("pxd-panel--narrow"), false);
});

test("L1-b: the sort menu has a heading, marks the active row, and a second pick flips created/oldest", async (t) => {
  const saved = [];
  const f = setup({ saveSort: (id) => saved.push(id), loadSort: () => "" }, { browse: () => ({ rows: [], queries: [] }) });
  t.after(f.restore);
  f.panel.open("search");
  const pop = q(f.root, ".pxd-panel__sort-pop");
  assert.equal(pop.querySelector(".pxd-panel__sort-head").textContent, "Sort by");
  const item = (id) => pop.querySelectorAll(".pxd-panel__sort-item").find((b) => b.dataset.sort === id);
  f.stub.dispatch(item("created"), "click");
  await tick();
  assert.equal(item("created").dataset.arrow, "↓");
  f.stub.dispatch(item("created"), "click");
  await tick();
  assert.deepEqual(saved, ["created", "oldest"]);
  assert.equal(item("oldest").dataset.arrow, "↑");
  assert.equal(item("created").dataset.arrow, "");
});

test("L1-b: a stored empty type list (the old Hide all) opens as All, so the library is never blank", async (t) => {
  const browsed = [];
  const f = setup({ loadTypes: () => [] }, { browse(sort) { browsed.push(sort); return { rows: ROWS.map((r) => ({ string: `[[${r.title}]]`, text: r.title, kind: "page", label: "page" })), queries: [] }; } });
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  await tick();
  assert.deepEqual(lit(f), ["all"]);
  const empties = f.root.querySelectorAll(".pxd-panel__empty").map((n) => n.textContent);
  assert.equal(empties.includes("No card types selected"), false, empties.join(" | "));
  assert.equal(browsed.length, 1);
});

test("L1-b: with a long list only the list shrinks; the head, Cards | Calendar, search, chips row and foot keep their height", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../src/css/r7-library.css", import.meta.url), "utf8");
  const rule = /([^{}]*)\{\s*flex-shrink: 0;\s*\}/.exec(css.split("R7 L1-b: fixed rows")[1] || "")?.[1] || "";
  for (const part of [".pxd-panel__head", ".pxd-panel__seg", ".pxd-panel__input", ".pxd-panel__libbar", ".pxd-panel__libfoot"]) assert.ok(rule.includes(part), part);
});

test("L1-b: Pages alone with an empty search lists Recent pages; Blocks alone asks for a word (no 'No matches')", async (t) => {
  const browsed = [];
  const rows = [
    { string: "[[Garden plan]]", text: "Garden plan", kind: "page", label: "page" },
    { string: "[[December 9th, 2026]]", text: "December 9th, 2026", kind: "daily", label: "day" },
    { string: "[[Reading notes]]", text: "Reading notes", kind: "page", label: "page" },
  ];
  const host = { browse(sort) { browsed.push(sort); return { rows, queries: [] }; }, librarySearch: () => ({ rows: [], queries: [] }) };
  const f = setup({ loadTypes: () => ["page"] }, host);
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  await tick();
  assert.deepEqual(browsed, ["edited"]);
  assert.deepEqual(f.root.querySelectorAll(".pxd-panel__row").map((r) => r.dataset.string), ["[[Garden plan]]", "[[Reading notes]]"]);
  assert.deepEqual(f.root.querySelectorAll(".pxd-panel__section-head").map((n) => n.textContent), ["Recent"]);
  const g = setup({ loadTypes: () => ["block"] }, host);
  t.after(g.restore);
  g.panel.open("search");
  await tick();
  await tick();
  const empties = g.root.querySelectorAll(".pxd-panel__empty").map((n) => n.textContent).filter(Boolean);
  assert.deepEqual(empties, ["Type a word to find blocks"]);
});

test("L1-b: Pages alone with an empty search on a host that cannot list recent pages keeps the old search (no hint)", async (t) => {
  const searched = [];
  const host = { librarySearch: (filter) => { searched.push(filter); return { rows: [], queries: [] }; } };
  const f = setup({ loadTypes: () => ["page"] }, host);
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  await tick();
  assert.equal(searched.length > 0, true, "librarySearch ran");
  const hints = f.root.querySelectorAll(".pxd-panel__hint").map((n) => n.textContent);
  assert.equal(hints.includes("Type a word to find blocks"), false);
});
