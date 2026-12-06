// W4-C: board-view wiring for the card editor keys (Shift+Enter child, Tab on the card's own block), the edit entry
// (context bar on the press, typed-ahead keys on the first frame), and derived links on the overview canvas.
import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { bigBoardTree } from "../src/model/stress-board.js";
import { noteSpeedFlags } from "../src/settings.js";
import { resetSharedBgBudget } from "../src/bg-budget.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { editorHost, mount as mountUx4, realClick, settleEdit, show as showUx4, testTree } from "./fixtures/ux4-b.js";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

const item = (uid, string, plexus, order, children = []) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": order,
  ":block/props": plexus ? { ":plexus": plexus } : {},
  ":block/children": children,
});

function pulled(extra = []) {
  return {
    ":block/uid": "board0001",
    ":block/string": "{{[[diagram]]:Test}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      item("cardNOTE1", "Saved text", { ":x": 0, ":y": 0, ":w": 200, ":h": 100 }, 0),
      item("cardREF01", "((tgtBLK001))", { ":x": 300, ":y": 0, ":w": 200, ":h": 100 }, 1),
      item("cardPAGE1", "[[Beta]]", { ":x": 0, ":y": 200, ":w": 240, ":h": 160 }, 2),
      ...extra,
    ],
  };
}

// renderBlock mounts the block's textarea (id ends in the rendered uid) with one nested child bullet.
function editorTextarea(doc, uid, value) {
  const ta = doc.createElement("textarea");
  ta.className = "rm-block__input";
  ta.id = `block-input-${uid}`;
  ta.value = value;
  ta.selectionStart = value.length;
  ta.selectionEnd = value.length;
  ta.setSelectionRange = (a, b) => { ta.selectionStart = a; ta.selectionEnd = b; };
  ta.setRangeText = (text, start, end) => {
    const v = String(ta.value ?? "");
    ta.value = v.slice(0, start) + text + v.slice(end);
    ta.selectionStart = start + text.length;
    ta.selectionEnd = ta.selectionStart;
  };
  return ta;
}

function mountFixture({ strings = {}, extra = [], hostOverrides = {}, sessionOverrides = {} } = {}) {
  const stub = createDomStub();
  const restoreDom = stub.install();
  const realNow = globalThis.performance.now;
  globalThis.performance.now = () => 1_000_000;
  resetSharedBgBudget();
  const restore = () => {
    globalThis.performance.now = realNow;
    resetSharedBgBudget();
    restoreDom();
  };
  stub.localStorage.setItem("plexus-diagram:vp:Svy:board0001", JSON.stringify({ x: 0, y: 0, zoom: 1 }));
  const board = buildBoard(pulled(extra));
  const mutations = [];
  const rec = (name) => (...args) => { mutations.push([name, ...args]); return Promise.resolve(`${name}-uid`); };
  const handlers = new Map();
  const session = {
    uid: board.uid,
    board,
    rects: worldRects(board),
    links: [],
    coveredEdges: new Set(),
    mutations,
    on(name, fn) {
      if (!handlers.has(name)) handlers.set(name, new Set());
      handlers.get(name).add(fn);
      return () => handlers.get(name).delete(fn);
    },
    release() {},
    setLinkMode() {},
    setEditing() {},
    commitMove: rec("commitMove"),
    commitRects: rec("commitRects"),
    createCard: rec("createCard"),
    setString: rec("setString"),
    setKids: rec("setKids"),
    growToFit: rec("growToFit"),
    deleteItems: rec("deleteItems"),
    addCardChild: (...args) => { mutations.push(["addCardChild", ...args]); return Promise.resolve(""); },
    ...sessionOverrides,
  };
  const rendered = [];
  // Values the open editor shows (Roam's local state). blockString is what Roam saved.
  const host = {
    graph: "Svy",
    renderString(el, string) { el.textContent = string; },
    renderBlock(el, uid) {
      rendered.push(uid);
      const doc = el.ownerDocument || globalThis.document;
      const block = doc.createElement("div");
      block.className = "rm-block";
      const ta = editorTextarea(doc, uid, strings[uid] ?? "");
      block.append(ta);
      // A new card has no children: its editor is the one empty block.
      if (!uid.startsWith("fresh")) {
        const kids = doc.createElement("div");
        kids.className = "rm-block-children";
        kids.append(editorTextarea(doc, `${uid.slice(0, 5)}KID1`, "child row"));
        block.append(kids);
      }
      el.append(block);
    },
    renderPage(el) {
      const doc = el.ownerDocument || globalThis.document;
      el.append(editorTextarea(doc, "pgBlock01", "page block"));
    },
    unmount() {},
    pagePreview: () => ({ uid: "pgBeta001", exists: true, blocks: [{ uid: "pgBlock01", string: "page block", children: [] }] }),
    pullTree: () => [],
    blockString: () => null,
    pageUid: () => "pgBeta001",
    openBlock() {},
    openInSidebar() {},
    searchPages: () => [],
    searchBlocks: () => [],
    related: () => [],
    cardStringForUid: (uid) => `((${uid}))`,
    ...hostOverrides,
  };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "1.0.0" });
  const flush = async () => {
    stub.flushFrames();
    await tick();
    stub.flushIdle();
    stub.flushFrames();
  };
  const emit = (name, payload) => { for (const fn of [...(handlers.get(name) || [])]) fn(payload); };
  return { stub, restore, view, session, host, mutations, rendered, flush, emit };
}

async function startEdit(f, uid) {
  const card = f.view.root.querySelector(`[data-uid=${uid}]`);
  f.stub.dispatch(card, "dblclick", { clientX: 50, clientY: 50 });
  for (let i = 0; i < 4; i += 1) { f.stub.flushFrames(); await tick(); }
  await tick(300);
  f.stub.flushFrames();
  return card;
}

const children = (f) => f.mutations.filter((m) => m[0] === "addCardChild");

// ---------------------------------------------------------------- Shift+Enter: make a child

test("W4-C: Shift+Enter after typing on a note card sends the unsaved text with the child; unchanged text sends only the card", async () => {
  const f = mountFixture({ strings: { cardNOTE1: "Saved text" } });
  try {
    await f.flush();
    const card = await startEdit(f, "cardNOTE1");
    assert.ok(card.classList.contains("pxd-item--editing"));
    const ta = card.querySelector(".pxd-item__editor textarea");
    assert.equal(ta.id, "block-input-cardNOTE1");
    const same = f.stub.dispatch(ta, "keydown", { key: "Enter", shiftKey: true });
    assert.equal(same.defaultPrevented, true);
    assert.deepEqual(children(f), [["addCardChild", "cardNOTE1"]], "the saved string is what the editor shows: no string in the write");
    f.stub.dispatch(ta, "keyup", { key: "Enter", shiftKey: true });
    await tick();
    ta.value = "Saved text and more";
    const typed = f.stub.dispatch(ta, "keydown", { key: "Enter", shiftKey: true });
    assert.equal(typed.defaultPrevented, true);
    assert.deepEqual(children(f)[1], ["addCardChild", "cardNOTE1", { string: "Saved text and more", blockUid: "cardNOTE1" }]);
    assert.equal(ta.value, "Saved text and more", "the typed text stays in the editor");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("W4-C: Shift+Enter on a block-ref card writes the child under the target with the target's unsaved text", async () => {
  const seen = [];
  const f = mountFixture({
    strings: { tgtBLK001: "Target text" },
    hostOverrides: {
      blockStrings(uids, opts) { seen.push([uids, opts]); return new Map([["tgtBLK001", "Target text"]]); },
      blockString: (uid) => (uid === "tgtBLK001" ? "Target text" : null),
    },
  });
  try {
    await f.flush();
    const card = await startEdit(f, "cardREF01");
    assert.ok(card.classList.contains("pxd-item--editing"));
    assert.deepEqual(f.rendered, ["tgtBLK001"], "the editor is the target block");
    const ta = card.querySelector(".pxd-item__editor textarea");
    const same = f.stub.dispatch(ta, "keydown", { key: "Enter", shiftKey: true });
    assert.equal(same.defaultPrevented, true, "the target's own block is the card's root: Shift+Enter makes a child");
    assert.deepEqual(children(f), [["addCardChild", "cardREF01"]]);
    assert.deepEqual(seen.at(-1), [["tgtBLK001"], { fresh: true }], "the stored string is read fresh");
    f.stub.dispatch(ta, "keyup", { key: "Enter", shiftKey: true });
    await tick();
    ta.value = "Target text, edited";
    f.stub.dispatch(ta, "keydown", { key: "Enter", shiftKey: true });
    assert.deepEqual(children(f)[1], ["addCardChild", "cardREF01", { string: "Target text, edited", blockUid: "tgtBLK001" }]);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("W4-C: Shift+Enter on a fresh blank card makes the child and the card stays when the edit closes", async () => {
  const f = mountFixture({
    extra: [item("freshCrd1", "", { ":x": 20, ":y": 500, ":w": 200, ":h": 100 }, 9)],
    hostOverrides: { blockString: () => "" },
  });
  try {
    await f.flush();
    f.session.createCard = () => Promise.resolve("freshCrd1");
    f.session.addCardChild = (...args) => { f.mutations.push(["addCardChild", ...args]); return Promise.resolve("newKID001"); };
    const viewport = f.view.root.querySelector(".pxd-viewport");
    f.stub.dispatch(viewport, "dblclick", { clientX: 700, clientY: 200 });
    for (let i = 0; i < 6; i += 1) { f.stub.flushFrames(); await tick(); }
    await tick(300);
    f.stub.flushFrames();
    const card = f.view.root.querySelector("[data-uid=freshCrd1]");
    assert.ok(card.classList.contains("pxd-item--editing"), "the new card is open");
    const ta = card.querySelector(".pxd-item__editor textarea");
    ta.value = "";
    const ev = f.stub.dispatch(ta, "keydown", { key: "Enter", shiftKey: true });
    assert.equal(ev.defaultPrevented, true);
    f.stub.dispatch(ta, "keyup", { key: "Enter", shiftKey: true });
    for (let i = 0; i < 6; i += 1) { f.stub.flushFrames(); await tick(); }
    await tick(300);
    f.stub.flushFrames();
    assert.deepEqual(children(f), [["addCardChild", "freshCrd1"]]);
    assert.equal(f.mutations.some((m) => m[0] === "deleteItems"), false, "the blank fresh card with a child is not removed");
    // Leaving the child's edit does not remove the card either.
    f.stub.dispatch(f.stub.window, "keydown", { key: "Escape" });
    await tick();
    f.stub.flushFrames();
    await tick(50);
    assert.equal(f.mutations.some((m) => m[0] === "deleteItems"), false);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

// ---------------------------------------------------------------- Tab on the card's own block

test("W4-C: Tab and Shift+Tab on a card's own block are stopped (note and block-ref cards); a nested bullet's Tab goes to Roam", async () => {
  for (const uid of ["cardNOTE1", "cardREF01"]) {
    const f = mountFixture({ strings: { cardNOTE1: "Saved text", tgtBLK001: "Target" } });
    try {
      await f.flush();
      const card = await startEdit(f, uid);
      const editor = card.querySelector(".pxd-item__editor");
      const ta = editor.querySelector("textarea");
      assert.equal(ta.closest(".rm-block-children"), null, "the first textarea is the card's own block");
      const cta = editor.querySelector(".rm-block-children textarea");
      const roamSaw = [];
      editor.addEventListener("keydown", (e) => roamSaw.push(`down:${e.shiftKey ? "S-" : ""}${e.key}`));
      editor.addEventListener("keyup", (e) => roamSaw.push(`up:${e.key}`));
      for (const shiftKey of [false, true]) {
        const ev = f.stub.dispatch(ta, "keydown", { key: "Tab", shiftKey });
        assert.equal(ev.defaultPrevented, true, `${uid}: ${shiftKey ? "Shift+" : ""}Tab on the root is blocked`);
        f.stub.dispatch(ta, "keyup", { key: "Tab", shiftKey });
      }
      assert.deepEqual(roamSaw, [], `${uid}: Roam sees neither the Tab nor its keyup`);
      for (const shiftKey of [false, true]) {
        const ev = f.stub.dispatch(cta, "keydown", { key: "Tab", shiftKey });
        assert.equal(ev.defaultPrevented, false, `${uid}: ${shiftKey ? "Shift+" : ""}Tab on a child bullet stays with Roam`);
      }
      assert.deepEqual(roamSaw, ["down:Tab", "down:S-Tab"]);
      assert.ok(card.classList.contains("pxd-item--editing"), "still editing");
      assert.equal(f.mutations.length, 0, "no write");
    } finally {
      f.view.dispose();
      f.restore();
    }
  }
});

test("W4-C: Tab inside a page card's editor stays with Roam", async () => {
  const f = mountFixture();
  try {
    await f.flush();
    const card = f.view.root.querySelector("[data-uid=cardPAGE1]");
    f.stub.dispatch(card, "dblclick", { clientX: 40, clientY: 260 });
    for (let i = 0; i < 6; i += 1) { f.stub.flushFrames(); await tick(); }
    await tick(300);
    f.stub.flushFrames();
    assert.ok(card.classList.contains("pxd-item--editing"), "the page card edits in place");
    const ta = card.querySelector(".pxd-item__editor textarea");
    assert.equal(ta.id, "block-input-pgBlock01");
    for (const shiftKey of [false, true]) {
      const ev = f.stub.dispatch(ta, "keydown", { key: "Tab", shiftKey });
      assert.equal(ev.defaultPrevented, false, `${shiftKey ? "Shift+" : ""}Tab on a page block indents in Roam`);
    }
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("W4-C: Tab inside a card zoomed into a child (focus edit) stays with Roam", async () => {
  const rendered = [];
  const cards = [
    { uid: "cardTT001", string: "This is a test", plexus: { ":kids": true, ":h": 260 }, children: testTree() },
    { uid: "cardSR001", string: "test" },
  ];
  const f = mountUx4({ cards, host: editorHost(rendered) });
  try {
    await showUx4(f);
    const card = f.view.root.querySelector("[data-uid=cardTT001]");
    realClick(f.stub, card.querySelector("[data-pxd-row=kidZ00001] .pxd-outline__bullet"));
    await showUx4(f);
    f.stub.dispatch(card.querySelector("[data-pxd-row=kidX00001] .pxd-block__text"), "dblclick", { clientX: 60, clientY: 80 });
    await settleEdit(f.stub);
    assert.ok(card.classList.contains("pxd-item--focusedit"), "the card edits its focused child");
    assert.deepEqual(rendered, ["kidZ00001"]);
    const ta = card.querySelector(".pxd-item__editor textarea");
    for (const shiftKey of [false, true]) {
      const ev = f.stub.dispatch(ta, "keydown", { key: "Tab", shiftKey });
      assert.equal(ev.defaultPrevented, false, `${shiftKey ? "Shift+" : ""}Tab on the zoomed block indents in Roam`);
    }
    // Shift+Enter there is Roam's soft newline, not a card child.
    const soft = f.stub.dispatch(ta, "keydown", { key: "Enter", shiftKey: true });
    assert.equal(soft.defaultPrevented, false);
    assert.equal(f.mutations.some((m) => m[0] === "addCardChild"), false);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

// ---------------------------------------------------------------- edit entry

test("W4-C: entering edit hides the context bar on the press and replays typed-ahead keys on the first frame, before Roam's hydrate wait", async () => {
  const f = mountFixture({
    extra: [item("freshCrd2", "", { ":x": 20, ":y": 500, ":w": 200, ":h": 100 }, 9)],
    hostOverrides: { blockString: () => "" },
  });
  const realDate = Date.now;
  try {
    await f.flush();
    const root = f.view.root;
    const ctx = root.querySelector(".pxd-ctx");
    const note = root.querySelector("[data-uid=cardNOTE1]");
    f.stub.dispatch(note, "pointerdown", { button: 0, clientX: 50, clientY: 50, pointerId: 1 });
    f.stub.dispatch(f.stub.document, "pointerup", { clientX: 50, clientY: 50, pointerId: 1 });
    await tick(300);
    f.stub.flushFrames();
    assert.equal(ctx.style.display, "", "the selected card shows its bar");
    // A frozen clock holds Roam's hydrate-quiet wait open (no mutation, no time passes): only the first-frame path runs.
    const frozen = realDate();
    Date.now = () => frozen;
    f.session.createCard = () => Promise.resolve("freshCrd2");
    const viewport = root.querySelector(".pxd-viewport");
    f.stub.dispatch(viewport, "dblclick", { clientX: 700, clientY: 200 });
    for (const key of ["h", "i"]) {
      f.stub.dispatch(root, "keydown", { key, code: `Key${key.toUpperCase()}` });
      f.stub.dispatch(root, "keyup", { key, code: `Key${key.toUpperCase()}` });
    }
    await tick();
    assert.equal(ctx.style.display, "none", "the bar goes on the press, before the editor mounts");
    for (let i = 0; i < 8; i += 1) { f.stub.flushFrames(); await tick(); }
    const card = root.querySelector("[data-uid=freshCrd2]");
    assert.ok(card.classList.contains("pxd-item--editing"));
    const ta = card.querySelector(".pxd-item__editor textarea");
    assert.equal(ta.value, "hi", "the keys typed before the textarea existed are in it while Roam is still hydrating");
    assert.equal(ctx.style.display, "none");
    Date.now = realDate;
    for (let i = 0; i < 6; i += 1) { f.stub.flushFrames(); await tick(); }
    await tick(300);
    f.stub.flushFrames();
    assert.equal(ta.value, "hi", "replayed once");
    assert.equal(ctx.style.display, "none");
  } finally {
    Date.now = realDate;
    f.view.dispose();
    f.restore();
  }
});

test("W4-C: a double click on a card hides the context bar in the same turn", async () => {
  const f = mountFixture({ strings: { cardNOTE1: "Saved text" } });
  try {
    await f.flush();
    const root = f.view.root;
    const ctx = root.querySelector(".pxd-ctx");
    const note = root.querySelector("[data-uid=cardNOTE1]");
    f.stub.dispatch(note, "pointerdown", { button: 0, clientX: 50, clientY: 50, pointerId: 1 });
    f.stub.dispatch(f.stub.document, "pointerup", { clientX: 50, clientY: 50, pointerId: 1 });
    await tick(300);
    f.stub.flushFrames();
    assert.equal(ctx.style.display, "");
    f.stub.dispatch(note, "dblclick", { clientX: 50, clientY: 50 });
    await tick();
    assert.equal(ctx.style.display, "none");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

// ---------------------------------------------------------------- derived links on the overview canvas

const MAP = { x: 0, y: 0, zoom: 0.3 };
const OVERVIEW = { x: 0, y: 0, zoom: 0.18 };

function mountBig(vp, links) {
  noteSpeedFlags({ overviewCanvas: true });
  const stub = createDomStub({ width: 1400, height: 900 });
  const restoreDom = stub.install();
  const realNow = globalThis.performance.now;
  globalThis.performance.now = () => 1_000_000;
  resetSharedBgBudget();
  stub.localStorage.setItem("plexus-diagram:vp:Svy:bigroot", JSON.stringify(vp));
  const board = buildBoard(bigBoardTree());
  const host = {
    stats: {}, graph: "Svy",
    renderString(el, string) { el.textContent = string; },
    renderBlock(el, uid) { el.textContent = uid; },
    unmount() {},
    pagePreview: () => ({ exists: false, blocks: [] }), pullTree: () => [], blockString: () => null,
    openBlock() {}, openInSidebar() {}, searchPages: () => [], searchBlocks: () => [], related: () => [],
  };
  const handlers = new Map();
  const session = {
    uid: board.uid, board, rects: worldRects(board), links, coveredEdges: new Set(),
    on(name, fn) {
      if (!handlers.has(name)) handlers.set(name, new Set());
      handlers.get(name).add(fn);
      return () => handlers.get(name).delete(fn);
    },
    release() {}, setLinkMode() {},
  };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "1.0.0" });
  const pump = async (n) => {
    for (let i = 0; i < n; i += 1) { stub.flushFrames(); stub.flushIdle(); stub.flushTimers(); }
    await tick(0);
    for (let i = 0; i < 4; i += 1) { stub.flushFrames(); stub.flushIdle(); stub.flushTimers(); }
  };
  const settle = async () => { await tick(160); await pump(4); };
  const emit = (name, payload) => { for (const fn of [...(handlers.get(name) || [])]) fn(payload); };
  const linkGroups = () => view.root.querySelectorAll(".pxd-edges .pxd-link").length;
  const done = () => {
    view.dispose();
    globalThis.performance.now = realNow;
    resetSharedBgBudget();
    restoreDom();
    noteSpeedFlags(null);
  };
  return { stub, view, session, pump, settle, emit, linkGroups, done };
}

const linksBetween = (pairs) => pairs.map(([a, b], i) => ({ key: `lk${i}`, from: `bc${String(a).padStart(5, "0")}`, to: `bc${String(b).padStart(5, "0")}`, labels: ["mentions"] }));

test("W4-C: the overview canvas parks derived links on the tier flip, draws them, redraws when they change, and puts them back on the map", async () => {
  const pairs = [];
  for (let i = 0; i < 12; i += 1) pairs.push([i, i + 1]);
  const m = mountBig(MAP, linksBetween(pairs));
  try {
    await m.pump(60);
    await m.settle();
    await m.pump(40);
    assert.equal(m.view.state().lod, "map");
    assert.equal(m.view.overviewCanvasStats().on, false);
    assert.equal(m.linkGroups(), 12, "on the map tier every link is an SVG group");

    m.view.restoreViewport(OVERVIEW);
    m.stub.flushFrames();
    assert.equal(m.view.state().lod, "overview");
    assert.equal(m.view.overviewCanvasStats().on, true);
    assert.equal(m.linkGroups(), 0, "the tier flip parks every link in that frame, before any settle");
    const flipStats = m.view.overviewCanvasStats();
    assert.equal(flipStats.shown, true, "overview canvas draws in the flip frame");
    assert.equal(flipStats.links, 12, "parked links appear on the canvas in the flip frame (zero blank window)");
    await m.settle();
    await m.pump(20);
    assert.equal(m.linkGroups(), 0, "still parked after the settle");
    const stats = m.view.overviewCanvasStats();
    assert.equal(stats.shown, true);
    assert.equal(stats.links, 12, "the canvas draws the parked links");

    // A pan draws nothing new.
    const draws = m.view.overviewCanvasStats().draws;
    m.stub.dispatch(m.view.root, "wheel", { deltaX: 40, deltaY: 60, deltaMode: 0, clientX: 600, clientY: 400 });
    m.stub.flushFrames();
    await m.settle();
    assert.equal(m.view.overviewCanvasStats().draws, draws, "a pan with the same links does not redraw");

    // New links from the session: the canvas is drawn again with them.
    m.session.links = linksBetween(pairs.slice(0, 5));
    m.emit("links");
    await m.pump(6);
    const after = m.view.overviewCanvasStats();
    assert.ok(after.draws > draws, "a links change redraws the canvas");
    assert.equal(after.links, 5);
    assert.equal(m.linkGroups(), 0, "the new links stay parked on this tier");

    m.view.restoreViewport(MAP);
    m.stub.flushFrames();
    assert.equal(m.view.state().lod, "map");
    assert.equal(m.linkGroups(), 5, "leaving the canvas tier puts the links back in that frame");
    await m.settle();
    await m.pump(20);
    assert.equal(m.linkGroups(), 5);
  } finally { m.done(); }
});

test("W4-C: Shift+Enter async races guard rapid double-press and switching cards before addCardChild resolves", async () => {
  let resolveChild = null;
  const calls = [];
  const f = mountFixture({
    strings: { cardNOTE1: "Draft text", tgtBLK001: "Ref text" },
    sessionOverrides: {
      addCardChild: (...args) => {
        calls.push(args);
        return new Promise((resolve) => { resolveChild = resolve; });
      },
    },
  });
  try {
    await f.flush();
    const note = await startEdit(f, "cardNOTE1");
    const ta = note.querySelector(".pxd-item__editor textarea");
    // Double Shift+Enter before the first promise settles only calls addCardChild once.
    f.stub.dispatch(ta, "keydown", { key: "Enter", shiftKey: true });
    f.stub.dispatch(ta, "keydown", { key: "Enter", shiftKey: true });
    assert.equal(calls.length, 1, "rapid double Shift+Enter does not create duplicate children");
    // User switches to editing another card before addCardChild resolves.
    const ref = await startEdit(f, "cardREF01");
    assert.ok(ref.classList.contains("pxd-item--editing"), "user is now editing cardREF01");
    resolveChild("childLate");
    await tick(30);
    f.stub.flushFrames();
    assert.ok(ref.classList.contains("pxd-item--editing"), "stale addCardChild resolution does not exit cardREF01");
    assert.equal(note.classList.contains("pxd-item--editing"), false, "stale resolution does not reopen cardNOTE1");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("W4-C: sticky note blocks root Tab and keeps Enter newline; child Tab keyup is not swallowed after missed root Tab keyup", async () => {
  const f = mountFixture({
    extra: [item("sticky001", "Sticky text", { ":type": "text", ":look": "sticky", ":x": 0, ":y": 420, ":w": 200, ":h": 140 }, 3)],
    strings: { sticky001: "Sticky text", cardNOTE1: "Saved text" },
  });
  try {
    await f.flush();
    const sticky = f.view.root.querySelector('[data-uid="sticky001"]');
    assert.ok(sticky);
    const sta = sticky.querySelector("textarea");
    assert.ok(sta, "sticky has live textarea");
    sta.focus();
    f.stub.dispatch(sta, "focusin", {});
    await tick(10);
    f.stub.flushFrames();
    const tabEv = f.stub.dispatch(sta, "keydown", { key: "Tab" });
    assert.equal(tabEv.defaultPrevented, true, "sticky root Tab is blocked from indenting off-board");
    const enterEv = f.stub.dispatch(sta, "keydown", { key: "Enter" });
    assert.equal(enterEv.defaultPrevented, false, "sticky Enter stays browser newline");
    // Notice: no keyup dispatched for root Tab above. Now switch to cardNOTE1 child bullet and verify Tab keyup is NOT swallowed.
    const note = await startEdit(f, "cardNOTE1");
    const cta = note.querySelector(".pxd-item__editor .rm-block-children textarea");
    assert.ok(cta);
    let sawUp = false;
    cta.addEventListener("keyup", () => { sawUp = true; });
    const childDown = f.stub.dispatch(cta, "keydown", { key: "Tab" });
    assert.equal(childDown.defaultPrevented, false, "child Tab stays with Roam");
    f.stub.dispatch(cta, "keyup", { key: "Tab" });
    assert.equal(sawUp, true, "child Tab keyup reaches Roam cleanly after earlier missed root Tab keyup");
  } finally {
    f.view.dispose();
    f.restore();
  }
});
