// R7 L1-h: review round 1 fixes for the library (drops, picks, counts, clean-up).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { afterEach } from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { dropOutcome, LIB_STACK_MAX, stackCount } from "../src/model/library-drop.js";
import { BULK_CARD_CAP } from "../src/session.js";
import { parseDropPayload } from "../src/model/drop.js";
import { mountBoardView } from "../src/view/board-view.js";
import { CARD_MIME, createPanel } from "../src/view/panel.js";
import { beginPanelDrag, endPanelDrag, onPanelDragEnd, panelDrag } from "../src/view/panel-drag.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { noteSpeedFlags } from "../src/settings.js";

afterEach(() => resetSessions());

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const dt = (data) => ({ getData: (t) => data[t] ?? "", types: Object.keys(data), effectAllowed: "copy", dropEffect: "none" });
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function mount({ children = [], zoom = 0.5, addRefCards = null, host: hostExtra = {} } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  stub.localStorage.setItem("plexus-diagram:vp:Svy:board0001", JSON.stringify({ x: 0, y: 0, zoom }));
  const board = buildBoard({
    ":block/uid": "board0001",
    ":block/string": "{{[[diagram]]:Test}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": children,
  });
  const mutations = [];
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), busy: false, mutations,
    on: () => () => {},
    release() {},
    setLinkMode() {},
    addRefCards: addRefCards || ((list) => { mutations.push(["addRefCards", list]); return Promise.resolve(list.map((_, i) => `n${i}`)); }),
  };
  const host = {
    graph: "Svy",
    renderString() {}, renderBlock() {}, renderPage() {}, unmount() {},
    pagePreview: () => null, pullTree: () => [], blockString: () => null, pageUid: () => null,
    openBlock() {}, openInSidebar() {}, searchPages: () => [], searchBlocks: () => [], related: () => [],
    cardStringForUid: (u) => `((${u}))`,
    ...hostExtra,
  };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "1.1.0" });
  stub.flushFrames();
  return { stub, restore, view, mutations };
}

const narrowSection = {
  ":block/uid": "sectA0001",
  ":block/string": "Ideas",
  ":block/order": 0,
  ":block/props": { ":plexus": { ":type": "section", ":x": 0, ":y": 0, ":w": 700, ":h": 900 } },
  ":block/children": [],
};

test("L1-h 1: a stack dropped near a section's left side goes into that section, every card", async () => {
  const f = mount({ children: [narrowSection] });
  try {
    const list = Array.from({ length: 9 }, (_, i) => ({ string: `[[Stack ${i}]]` }));
    beginPanelDrag({ string: list[0].string, title: "Stack 0", kind: "page", count: 9, strings: list.map((e) => e.string), grab: { fx: 0.5, fy: 0.18 } });
    f.stub.dispatch(f.view.root, "dragover", { clientX: 60, clientY: 40, dataTransfer: dt({ [CARD_MIME]: "" }) });
    assert.equal(f.view.root.querySelector(".pxd-lib-outcome").textContent, "9 new cards into Ideas");
    f.stub.dispatch(f.view.root, "drop", { clientX: 60, clientY: 40, dataTransfer: dt({ [CARD_MIME]: JSON.stringify({ list }) }) });
    const [, cards] = f.mutations.find((row) => row[0] === "addRefCards");
    assert.equal(cards.length, 9);
    assert.ok(Math.max(...cards.map((c) => c.x + c.w)) > 700, "the grid is wider than the section");
    assert.deepEqual([...new Set(cards.map((c) => c.into))], ["sectA0001"], "the section at the drop point takes them all");
    await tick(0);
  } finally {
    endPanelDrag();
    f.view.dispose();
    f.restore();
  }
});

test("L1-h 1: cards written into one section grow it to fit, none left outside", async () => {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { "rf-diagram": { keep: 1 }, plexus: { v: 2 } }, children: [
    { uid: "S", string: "Ideas", props: { plexus: { type: "section", x: 0, y: 0, w: 700, h: 400 } }, children: [] },
  ] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  const cards = [0, 1, 2].map((i) => ({ string: `[[P${i}]]`, x: 40 + i * 324, y: 60, w: 300, h: 120, into: "S" }));
  const ids = await session.addRefCards(cards);
  assert.equal(ids.length, 3);
  for (const id of ids) assert.equal(fake.block(id).parent, "S");
  assert.ok(fake.props("S").plexus.w >= 40 + 2 * 324 + 300, `section width ${fake.props("S").plexus.w}`);
});

function panelSetup({ rows = null, preview = null, on = {}, timers = null } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const list = rows || Array.from({ length: 6 }, (_, i) => ({ string: `[[Page ${i}]]`, text: `Page ${i}`, kind: "page", label: "page" }));
  const state = { rows: list };
  const panel = createPanel({
    doc: stub.document,
    root,
    host: { librarySearch: () => ({ rows: state.rows, queries: [] }) },
    timers: timers || { later: () => () => {}, frame: () => () => {} },
    on: { loadTypes: () => ["page", "block"], preview: preview || { request() {}, cancel() {} }, boardRefs: () => new Set(), ...on },
  });
  const input = root.querySelector(".pxd-panel__input");
  const results = root.querySelector(".pxd-panel__list");
  return { stub, restore, root, panel, input, results, state };
}
const search = async (f, text) => {
  f.input.value = text;
  f.stub.dispatch(f.input, "keydown", { key: "Enter" });
  await tick(5);
};

test("L1-h 3: closing the panel drops the preview queue and the cell observer", async () => {
  let cancels = 0;
  const preview = { request() {}, cancel() { cancels += 1; } };
  const f = panelSetup({ preview });
  try {
    await search(f, "page");
    assert.ok(f.results.querySelectorAll(".pxd-panel__row--cell").length > 0, "cells painted");
    const before = cancels;
    f.panel.dispose();
    assert.equal(cancels - before, 1, "dispose cancels the queued previews");
  } finally {
    f.restore();
  }
});

test("L1-h 3: the board view cancels its library preview reader when it is disposed", () => {
  const src = read("src/view/board-view.js");
  assert.match(src, /step\(\(\) => \{ libraryPreviewInst\?\.cancel\?\.\(\); libraryPreviewInst = null; \}\);/);
});

test("L1-h 4: a drag whose cell left the list still ends on the next pointerup, dragend or drop in the document", async () => {
  const f = panelSetup();
  const ends = [];
  const off = onPanelDragEnd((reason) => ends.push(reason));
  try {
    await search(f, "page");
    for (const type of ["pointerup", "dragend", "drop"]) {
      const cell = f.results.querySelectorAll(".pxd-panel__row--cell")[0];
      f.stub.dispatch(cell, "dragstart", { clientX: 10, dataTransfer: { setData() {}, setDragImage() {} } });
      assert.ok(panelDrag(), `${type}: a drag is live`);
      assert.equal(cell.classList.contains("pxd-panel__row--lifted"), true);
      cell.remove();
      const before = ends.length;
      f.stub.dispatch(f.stub.document.body, type, { clientX: 400, clientY: 300 });
      if (type === "drop") {
        assert.ok(panelDrag(), "drop: the board's own drop handler still reads the drag");
        f.stub.flushTimers();
      }
      assert.equal(panelDrag(), null, `${type}: the drag state is cleared`);
      assert.equal(ends.length - before, 1, `${type}: the board hears the end once`);
      assert.equal(cell.classList.contains("pxd-panel__row--lifted"), false, `${type}: the lifted class is gone`);
      f.stub.dispatch(f.stub.document.body, "pointerup", {});
      assert.equal(ends.length - before, 1, `${type}: the fallback is removed with the drag`);
      await search(f, "page");
    }
  } finally {
    off();
    endPanelDrag();
    f.panel.dispose();
    f.restore();
  }
});

const realTimers = { later: (fn, ms) => { const t = setTimeout(fn, Math.min(Number(ms) || 0, 5)); return () => clearTimeout(t); }, frame: () => () => {} };
const pageRows = (ids) => ids.map((i) => ({ string: `[[Page ${i}]]`, text: `Page ${i}`, kind: "page", label: "page" }));
const cellByString = (f, s) => [...f.results.querySelectorAll(".pxd-panel__row--cell")].find((c) => (c.dataset.string || c.getAttribute("data-string")) === s) || null;
const footText = (f) => `${f.root.querySelector(".pxd-panel__libfoot-count").textContent} | ${f.root.querySelector(".pxd-panel__libfoot-add").textContent}`;

test("L1-h 2: picks survive a repaint by row key; a pick whose row left is dropped, the foot says so and Enter waits", async () => {
  const stacks = [];
  const f = panelSetup({ rows: pageRows([0, 1, 2, 3, 4, 5]), timers: realTimers, on: { addStack: (entries) => stacks.push(entries.map((e) => e.string)) } });
  try {
    f.panel.open?.();
    await search(f, "page");
    for (const s of ["[[Page 1]]", "[[Page 3]]", "[[Page 4]]"]) f.stub.dispatch(cellByString(f, s), "click", { metaKey: true });
    assert.equal(footText(f), "3 picked | Add 3");
    // A store change re-runs the search: Page 3 is gone and the rest come back as new cells in a new order.
    f.state.rows = pageRows([5, 4, 2, 1, 0]);
    f.panel.refreshSearch();
    await tick(40);
    assert.notEqual(cellByString(f, "[[Page 1]]"), null);
    assert.equal(cellByString(f, "[[Page 3]]"), null, "the repaint ran");
    const pickedNow = [...f.results.querySelectorAll(".pxd-panel__row--picked")].map((c) => c.dataset.string || c.getAttribute("data-string")).sort();
    assert.deepEqual(pickedNow, ["[[Page 1]]", "[[Page 4]]"], "picks kept by key on the new cells");
    assert.equal(footText(f), "2 picked · 1 pick gone | Add 2");
    // The first Enter after the drop adds nothing; it only clears the note.
    f.stub.dispatch(f.input, "keydown", { key: "Enter" });
    assert.equal(stacks.length, 0, "no add right after picks were dropped");
    assert.equal(footText(f), "2 picked | Add 2");
    f.stub.dispatch(f.root.querySelector(".pxd-panel__libfoot-add"), "click", {});
    assert.equal(stacks.length, 1);
    assert.deepEqual([...stacks[0]].sort(), ["[[Page 1]]", "[[Page 4]]"], "the foot adds the kept picks, not every result");
  } finally {
    f.panel.dispose();
    f.restore();
  }
});

test("L1-h 2: when a repaint drops every pick, the foot's first click only clears the note; Add all needs a second", async () => {
  const stacks = [];
  const f = panelSetup({ rows: pageRows([0, 1, 2, 3]), timers: realTimers, on: { addStack: (entries) => stacks.push(entries.map((e) => e.string)) } });
  try {
    f.panel.open?.();
    await search(f, "page");
    for (const s of ["[[Page 1]]", "[[Page 2]]"]) f.stub.dispatch(cellByString(f, s), "click", { metaKey: true });
    f.state.rows = pageRows([0, 3, 7]);
    f.panel.refreshSearch();
    await tick(40);
    assert.equal(footText(f), "3 results · 2 picks gone | Add all");
    const add = f.root.querySelector(".pxd-panel__libfoot-add");
    f.stub.dispatch(add, "pointerdown", {});
    f.stub.dispatch(add, "click", {});
    assert.equal(stacks.length, 0, "the click aimed at Add 2 does not add all");
    assert.equal(footText(f), "3 results | Add all");
    f.stub.dispatch(add, "pointerdown", {});
    f.stub.dispatch(add, "click", {});
    assert.deepEqual(stacks, [["[[Page 0]]", "[[Page 3]]", "[[Page 7]]"]]);
  } finally {
    f.panel.dispose();
    f.restore();
  }
});

test("L1-h 6 model: the stack count is what lands, and the line says the cap", () => {
  assert.equal(LIB_STACK_MAX, BULK_CARD_CAP, "one cap with the session's bulk write");
  const many = Array.from({ length: 60 }, (_, i) => ({ string: `[[P${i}]]` }));
  assert.ok(LIB_STACK_MAX <= parseDropPayload(dt({ [CARD_MIME]: JSON.stringify({ list: many }) })).length, "the payload keeps at least the cap");
  const strings = Array.from({ length: 80 }, (_, i) => `[[P${i}]]`);
  const here = new Set(["[[P1]]", "[[P2]]", "[[P3]]"]);
  const c = stackCount({ strings, isHere: (x) => here.has(x) });
  assert.deepEqual(c, { already: 3, fresh: 77, lands: 45 });
  assert.equal(dropOutcome({ zone: "board", count: 80, already: 3, lands: 45 }), "45 of 77 new cards · 3 already here · 45 at a time");
  assert.equal(dropOutcome({ zone: "board", count: 80, already: 0, lands: 45, section: "Ideas" }), "45 of 80 new cards into Ideas · 45 at a time");
  assert.equal(dropOutcome({ zone: "board", count: 5, already: 2, lands: 3 }), "3 new cards · 2 already here");
  assert.deepEqual(stackCount({ strings: ["[[A]]", "[[B]]"], isHere: () => false }), { already: 0, fresh: 2, lands: 2 });
});

test("L1-h 6: an 80-card stack drag shows the cap on the badge and the outcome line", () => {
  const here = (i, x) => ({ ":block/uid": `here0000${i}`, ":block/string": `[[P${i}]]`, ":block/order": i, ":block/props": { ":plexus": { ":type": "card", ":x": x, ":y": 3000, ":w": 300, ":h": 120 } }, ":block/children": [] });
  const f = mount({ children: [here(1, 2000), here(2, 2400), here(3, 2800)] });
  try {
    const strings = Array.from({ length: 80 }, (_, i) => `[[P${i}]]`);
    beginPanelDrag({ string: strings[0], title: "P0", kind: "page", count: 80, strings, grab: { fx: 0.5, fy: 0.18 } });
    f.stub.dispatch(f.view.root, "dragover", { clientX: 100, clientY: 80, dataTransfer: dt({ [CARD_MIME]: "" }) });
    assert.equal(f.view.root.querySelector(".pxd-ghost").getAttribute("data-count"), "45");
    assert.equal(f.view.root.querySelector(".pxd-lib-outcome").textContent, "45 of 77 new cards · 3 already here · 45 at a time");
  } finally {
    endPanelDrag();
    f.view.dispose();
    f.restore();
  }
});

test("L1-h 6: Add all names the cap, and only the cells whose cards were written get On board", async () => {
  const asked = [];
  let resolveWrite = null;
  // An empty library: 40 Recent rows and 6 For this board rows, 46 cells.
  const g = (() => {
    const stub = createDomStub();
    const restore = stub.install();
    const root = stub.document.createElement("div");
    root.className = "pxd-root";
    stub.document.body.append(root);
    const panel = createPanel({
      doc: stub.document,
      root,
      host: { librarySearch: () => ({ rows: [], queries: [] }), browse: (sort, limit) => ({ rows: pageRows(Array.from({ length: limit }, (_, i) => i)) }) },
      timers: { later: () => () => {}, frame: () => () => {} },
      on: {
        loadTypes: () => null,
        preview: { request() {}, cancel() {} },
        boardRefs: () => new Set(),
        confirm: (m) => { asked.push(m); return true; },
        boardSuggestions: async () => Array.from({ length: 6 }, (_, i) => ({ string: `[[Near ${i}]]`, text: `Near ${i}`, kind: "page", label: "page" })),
        addStack: (entries) => new Promise((resolve) => { resolveWrite = () => resolve(entries.slice(0, 45).map((e) => e.string)); }),
      },
    });
    return { stub, restore, root, panel, results: root.querySelector(".pxd-panel__list") };
  })();
  try {
    g.panel.open("search");
    await tick(5);
    await tick(5);
    const cells = [...g.results.querySelectorAll(".pxd-panel__row--cell")];
    assert.equal(cells.length, 46);
    g.stub.dispatch(g.root.querySelector(".pxd-panel__libfoot-add"), "click", {});
    assert.deepEqual(asked, ["Add 46 cards to this board? The first 45 new ones go in; add the rest after."]);
    assert.equal(g.results.querySelectorAll(".pxd-panel__row--on").length, 0, "nothing marked before the write lands");
    resolveWrite();
    await tick(0);
    assert.equal(g.results.querySelectorAll(".pxd-panel__row--on").length, 45);
    const last = cells[cells.length - 1];
    assert.equal(last.classList.contains("pxd-panel__row--on"), false, "the 46th was not written");
  } finally {
    g.panel.dispose();
    g.restore();
  }
});

test("L1-h 7: opening Filters (or any panel popover) marks the panel, never the board root", async () => {
  const f = panelSetup();
  try {
    f.panel.open?.("search");
    const rootClass = f.root.className;
    const btn = f.root.querySelector(".pxd-panel__filters-btn");
    const panelEl = f.root.querySelector(".pxd-panel");
    f.stub.dispatch(btn, "click", {});
    assert.equal(panelEl.classList.contains("pxd-panel--pop-open"), true, "open: the panel carries the state");
    assert.equal(f.root.className, rootClass, "open: the root's classes are untouched");
    f.stub.dispatch(btn, "click", {});
    assert.equal(panelEl.classList.contains("pxd-panel--pop-open"), false);
    assert.equal(f.root.className, rootClass);
    const typeBtn = f.root.querySelector(".pxd-panel__type-btn");
    if (typeBtn) {
      f.stub.dispatch(typeBtn, "click", {});
      assert.equal(f.root.className, rootClass, "the type list leaves the root alone too");
    }
  } finally {
    f.panel.dispose();
    f.restore();
  }
  const css = read("src/extension.css");
  assert.equal(css.includes("pxd-root--types-open"), false);
  assert.match(css, /\.pxd-root \.pxd-panel\.pxd-panel--pop-open \{\s*z-index: 30;/);
});

test("L1-h 8: a preview keeps each line no longer than a cell can show", async () => {
  const { readPreview, PREVIEW_LINE_MAX } = await import("../src/host/library-preview.js");
  const huge = "word ".repeat(20000);
  const host = {
    pullTitle: () => ({ ":block/uid": "pg1", ":node/title": "Big", ":edit/time": 1, ":block/children": [
      { ":block/uid": "k1", ":block/string": huge, ":block/order": 0 },
      { ":block/uid": "k2", ":block/string": "short line", ":block/order": 1 },
    ] }),
    pullEntity: () => ({ ":block/uid": "b1", ":block/string": huge, ":edit/time": 1, ":block/page": { ":node/title": "Big" }, ":block/children": [] }),
  };
  const page = readPreview(host, "page:Big");
  assert.equal(page.lines[0].text.length <= PREVIEW_LINE_MAX + 1, true, `line length ${page.lines[0].text.length}`);
  assert.equal(page.lines[0].text.endsWith("…"), true);
  assert.equal(page.lines[1].text, "short line");
  const block = readPreview(host, "block:b1");
  assert.equal(block.text.length <= PREVIEW_LINE_MAX + 1, true, `own text length ${block.text.length}`);
  assert.equal(PREVIEW_LINE_MAX >= 200 && PREVIEW_LINE_MAX <= 400, true);
});

test("L1-h 9: For this board is read once per board, not on every empty search", async () => {
  noteSpeedFlags({ bgBudget: false });
  let related = 0;
  const card = (i) => ({ ":block/uid": `seed0000${i}`, ":block/string": `[[Seed ${i}]]`, ":block/order": i, ":block/props": { ":plexus": { ":type": "card", ":x": i * 400, ":y": 0, ":w": 300, ":h": 120 } }, ":block/children": [] });
  const f = mount({
    children: [card(1), card(2), card(3)],
    host: {
      related: (key) => { related += 1; return [{ target: { kind: "page", title: `Near ${key.title}` }, relation: "linked" }]; },
      browse: () => ({ rows: [] }),
      librarySearch: () => ({ rows: [], queries: [] }),
    },
  });
  const settle = async () => {
    for (let i = 0; i < 12; i += 1) {
      f.stub.flushFrames();
      f.stub.flushIdle?.();
      f.stub.flushTimers?.();
      await tick(10);
    }
  };
  try {
    f.view.openLibrary();
    await settle();
    const first = related;
    assert.equal(first, 3, "one read per seed card");
    const input = f.view.root.querySelector(".pxd-panel__input");
    for (let i = 0; i < 2; i += 1) {
      input.value = "";
      f.stub.dispatch(input, "keydown", { key: "Enter" });
      await settle();
    }
    assert.ok(f.view.root.querySelector(".pxd-panel__section-head--board"), "For this board shows");
    assert.equal(related, first, "the next empty searches reuse the answer");
  } finally {
    f.view.dispose();
    f.restore();
    noteSpeedFlags(null);
  }
});

test("L1-h 10: a board cell counts cards by the one rule: section members count, sections and nested boards do not", async () => {
  const { readPreview } = await import("../src/host/library-preview.js");
  const box = (type, x) => ({ ":plexus": { ":type": type, ":x": x, ":y": 0, ":w": 300, ":h": 120 } });
  const card = (uid, x) => ({ ":block/uid": uid, ":block/string": `[[${uid}]]`, ":block/props": box("card", x) });
  let pattern = "";
  const host = {
    pullEntity: (pat) => {
      pattern = pat;
      return {
        ":block/uid": "brd1", ":edit/time": 1, ":block/page": { ":node/title": "Boards" },
        ":block/children": [
          card("c1", 0),
          card("c2", 400),
          { ":block/uid": "s1", ":block/string": "Ideas", ":block/props": box("section", 800), ":block/children": [card("m1", 10), card("m2", 20), card("m3", 30)] },
          { ":block/uid": "nb1", ":block/string": "{{[[diagram]]}}", ":block/props": { ":plexus": { ":v": 2, ":x": 1200, ":y": 0, ":w": 300, ":h": 200 } } },
          { ":block/uid": "ed1", ":block/string": "Connections", ":block/props": { ":plexus": { ":type": "edges" } } },
        ],
      };
    },
  };
  const res = readPreview(host, "board:brd1");
  assert.equal(res.count, 5, "2 loose cards and 3 in the section");
  assert.match(pattern, /:block\/string/);
  assert.match(pattern, /:block\/heading/);
  assert.equal(res.items.length >= 3, true, "the minimap still has its boxes");
});

test("L1-h 11: a page whose title holds a line break still asks for its preview lines", async () => {
  const keys = [];
  const preview = { request(key) { keys.push(key); }, cancel() {} };
  const rows = [
    { string: "[[First line\nsecond line]]", text: "First line second line", kind: "page", label: "page" },
    { string: "[[Plain page]]", text: "Plain page", kind: "page", label: "page" },
  ];
  const f = panelSetup({ rows, preview });
  try {
    await search(f, "line");
    assert.equal(keys.includes("page:Plain page"), true);
    assert.equal(keys.includes("page:First line\nsecond line"), true);
  } finally { f.panel.dispose?.(); f.restore(); }
});

test("L1-h 12: a cached preview is read again once it is older than PREVIEW_MAX_AGE, so an edit shows", async () => {
  const { createLibraryPreview, PREVIEW_MAX_AGE } = await import("../src/host/library-preview.js");
  let text = "before";
  let reads = 0;
  const host = {
    pullTitle: () => { reads += 1; return { ":block/uid": "pg1", ":node/title": "P", ":edit/time": 1, ":block/children": [{ ":block/uid": "k1", ":block/string": text, ":block/order": 0 }] }; },
  };
  let clock = 1000;
  const queued = [];
  const reader = createLibraryPreview({ host, later: (fn) => { queued.push(fn); return 0; }, now: () => clock });
  const ask = () => {
    let got = null;
    reader.request("page:P", (v) => { got = v.lines.map((l) => l.text).join("|"); });
    while (queued.length) queued.shift()();
    return got;
  };
  assert.equal(ask(), "before");
  text = "after";
  clock += 100;
  assert.equal(ask(), "before");
  assert.equal(reads, 1);
  clock += PREVIEW_MAX_AGE;
  assert.equal(ask(), "after");
  assert.equal(reads, 2);
  assert.equal(reader.peek("page:P").lines[0].text, "after");
});

// R7 L1-i: one drop has one target. On the bare board the stack stays on the board, even where its grid runs under a
// section; the outline and the line say so before the release.
const sideSection = {
  ":block/uid": "sectB0001",
  ":block/string": "Later",
  ":block/order": 0,
  ":block/props": { ":plexus": { ":type": "section", ":x": 560, ":y": 0, ":w": 700, ":h": 900 } },
  ":block/children": [],
};

test("L1-i 2: a stack dropped on the bare board just left of a section names no section and targets the board", async () => {
  const f = mount({ children: [sideSection] });
  try {
    const list = Array.from({ length: 9 }, (_, i) => ({ string: `[[Loose ${i}]]` }));
    beginPanelDrag({ string: list[0].string, title: "Loose 0", kind: "page", count: 9, strings: list.map((e) => e.string), grab: { fx: 0.5, fy: 0.18 } });
    f.stub.dispatch(f.view.root, "dragover", { clientX: 60, clientY: 40, dataTransfer: dt({ [CARD_MIME]: "" }) });
    assert.equal(f.view.root.querySelector(".pxd-lib-outcome").textContent, "9 new cards");
    f.stub.dispatch(f.view.root, "drop", { clientX: 60, clientY: 40, dataTransfer: dt({ [CARD_MIME]: JSON.stringify({ list }) }) });
    const [, cards] = f.mutations.find((row) => row[0] === "addRefCards");
    assert.equal(cards.length, 9);
    // R8 LA-d: the grid that would run under the section shifts clear of it (its frame and title band).
    assert.ok(cards.every((c) => c.x + c.w <= 560 || c.y >= 900 || c.y + c.h <= -32), "no card lies on the section");
    assert.deepEqual([...new Set(cards.map((c) => c.into))], ["board0001"], "the board is the one target");
    await tick(0);
  } finally {
    endPanelDrag();
    f.view.dispose();
    f.restore();
  }
});

// R8 LA-f11: boxed in on every side, the stack finds no free spot and keeps overlapping the section; the board is
// still the one target, so no card goes into the section its centre falls on.
const boxSection = (uid, x, y, w, h, order) => ({
  ":block/uid": uid,
  ":block/string": `Box ${uid.slice(-1)}`,
  ":block/order": order,
  ":block/props": { ":plexus": { ":type": "section", ":x": x, ":y": y, ":w": w, ":h": h } },
  ":block/children": [],
});

test("L1-i 2: boxed in with no free spot, a stack that still overlaps the section targets the board only", async () => {
  const children = [
    sideSection,
    boxSection("sectBox001", -20000, -20000, 19900, 40000, 1),
    boxSection("sectBox002", -100, -20000, 20100, 19800, 2),
    boxSection("sectBox003", 1300, -168, 20000, 1108, 3),
    boxSection("sectBox004", -100, 972, 20100, 20000, 4),
  ];
  const f = mount({ children });
  try {
    const list = Array.from({ length: 9 }, (_, i) => ({ string: `[[Boxed ${i}]]` }));
    beginPanelDrag({ string: list[0].string, title: "Boxed 0", kind: "page", count: 9, strings: list.map((e) => e.string), grab: { fx: 0.5, fy: 0.18 } });
    f.stub.dispatch(f.view.root, "dragover", { clientX: 60, clientY: 40, dataTransfer: dt({ [CARD_MIME]: "" }) });
    assert.equal(f.view.root.querySelector(".pxd-lib-outcome").textContent, "9 new cards");
    f.stub.dispatch(f.view.root, "drop", { clientX: 60, clientY: 40, dataTransfer: dt({ [CARD_MIME]: JSON.stringify({ list }) }) });
    const [, cards] = f.mutations.find((row) => row[0] === "addRefCards");
    assert.equal(cards.length, 9);
    const onSection = (c) => c.x + c.w / 2 >= 560 && c.x + c.w / 2 <= 1260 && c.y + c.h / 2 >= 0 && c.y + c.h / 2 <= 900;
    assert.ok(cards.some(onSection), "with no free spot some cards still sit over the section");
    assert.deepEqual([...new Set(cards.map((c) => c.into))], ["board0001"], "the board is the one target");
    await tick(0);
  } finally {
    endPanelDrag();
    f.view.dispose();
    f.restore();
  }
});

test("L1-i 2: cards sent to the board as their target stay on the board, none go into the section under them", async () => {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { "rf-diagram": { keep: 1 }, plexus: { v: 2 } }, children: [
    { uid: "S", string: "Later", props: { plexus: { type: "section", x: 560, y: 0, w: 700, h: 400 } }, children: [] },
  ] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  const cards = [0, 1, 2].map((i) => ({ string: `[[L${i}]]`, x: 40 + i * 324, y: 60, w: 300, h: 120, into: "b1" }));
  const ids = await session.addRefCards(cards);
  assert.equal(ids.length, 3);
  assert.deepEqual(ids.map((id) => fake.block(id).parent), ["b1", "b1", "b1"]);
});
