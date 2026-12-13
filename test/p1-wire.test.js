// Round 6 P1: the Mind map tool's key and dock button, a dock that always fits its tools, a placement ghost for every
// create tool, and the two-level dot grid.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { resetSharedBgBudget } from "../src/bg-budget.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { dockOverflow } from "../src/model/card-face.js";
import { dotGrid } from "../src/model/geometry.js";
import { TABLE_SIZE } from "../src/model/roam-table.js";
import { DEFAULT_BOARD_CARD, DEFAULT_SIZES, STICKY_SIZE } from "../src/model/schema.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createChrome } from "../src/view/chrome.js";
import { createInteractions } from "../src/view/interactions.js";
import { ghostPath } from "../src/view/placement-ghost.js";
import { SHORTCUTS, findShortcut } from "../src/view/shortcuts.js";
import { tipEntry } from "../src/view/tooltip-text.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const timers = { later: () => () => {}, frame(fn) { fn(); return () => {}; } };
const has = (node, cls) => String(node?.className || "").split(/\s+/).includes(cls);

function chromeAt(on = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const chrome = createChrome({ doc: stub.document, root, version: "1.0.0", settings: { get: () => undefined }, timers, on });
  return { stub, root, chrome, close: () => { chrome.dispose(); restore(); } };
}

// A mounted board view on a fake session: enough for the window-capture key path.
async function boardView(children = [], { session: extra = {}, props = {} } = {}) {
  const stub = createDomStub();
  const restoreDom = stub.install();
  const realNow = globalThis.performance.now;
  globalThis.performance.now = () => 1_000_000;
  resetSharedBgBudget();
  const board = buildBoard({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Test}}", ":block/props": { ":plexus": { ":v": 2, ...props } }, ":block/children": children });
  const calls = [];
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), busy: false,
    on() { return () => {}; }, release() {}, setLinkMode() {}, ...extra,
  };
  for (const name of ["commitMove", "commitRects", "deleteItems", "setString", "undo", "redo"]) session[name] ||= (...a) => { calls.push([name, ...a]); return Promise.resolve(null); };
  const host = {
    graph: "g", renderString(el, s) { el.textContent = s; }, renderBlock() {}, renderPage() {}, unmount() {},
    pagePreview: () => ({ uid: "pg", exists: true, blocks: [] }), pullTree: () => [], blockString: () => null, pageUid: () => null, invalidateUndo() {},
  };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "1.0.0", autofocus: false, fullscreen: true });
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const settle = async () => { stub.flushFrames(); await tick(); stub.flushIdle(); stub.flushFrames(); };
  await settle();
  const press = async (key, opts = {}, target = stub.window) => { stub.dispatch(target, "keydown", { key, ...opts }); stub.dispatch(target, "keyup", { key, ...opts }); await tick(); stub.flushFrames(); };
  const close = () => { view.dispose(); globalThis.performance.now = realNow; resetSharedBgBudget(); restoreDom(); };
  return { stub, view, session, board, calls, press, settle, close };
}

// ------------------------------------------------------------------ P1-a Mind map key and dock button

test("P1-a: O is the Mind map tool's shortcut row, after Shape, and its tooltip shows the key", async () => {
  const at = SHORTCUTS.findIndex((row) => row.tool === "mindmap");
  assert.ok(at > 0, "there is a row");
  assert.equal(SHORTCUTS[at - 1].tool, "shape");
  assert.equal(SHORTCUTS[at].keys, "O");
  assert.equal(findShortcut({ key: "o" })?.tool, "mindmap");
  assert.notEqual(findShortcut({ key: "o", meta: true })?.tool, "mindmap", "Cmd+O stays Roam's");
  assert.deepEqual(SHORTCUTS.filter((row) => row.events.some((ev) => ev.key === "o" && !ev.meta && !ev.ctrl && !ev.alt && !ev.shift)).map((row) => row.label), ["Mind map"], "nothing else takes a plain o");
  assert.equal(tipEntry("tool.mindmap").key, "O");
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  assert.match(readme, /\| Tools \| R \| Shape \|\n\| Tools \| O \| Mind map \|/);
});

test("P1-a: the dock has a Mind map button right after Shape; a click arms it and a double-click locks it", () => {
  const calls = [];
  const f = chromeAt({ setTool: (id, lock) => calls.push([id, lock]) });
  try {
    const buttons = f.root.querySelectorAll(".pxd-dock__btn");
    const ids = buttons.map((b) => b.dataset.tool);
    assert.equal(ids[ids.indexOf("shape") + 1], "mindmap");
    const btn = buttons[ids.indexOf("mindmap")];
    assert.equal(btn.getAttribute("aria-label"), "Mind map");
    assert.ok(btn.querySelector(".bp3-icon-diagram-tree"), "it has its own icon");
    assert.equal(btn.getAttribute("data-tip"), "tool.mindmap");
    btn.click();
    f.stub.dispatch(btn, "dblclick", {});
    assert.deepEqual(calls, [["mindmap", false], ["mindmap", true]]);
    f.chrome.toolbar.setTool("mindmap", false);
    assert.equal(has(btn, "pxd-dock__btn--on"), true);
  } finally { f.close(); }
});

test("P1-a: O arms the tool on the board, and does nothing while a text field or a mind map node is being edited", async () => {
  const f = await boardView();
  try {
    await f.press("o");
    assert.equal(f.view.controller.getTool(), "mindmap");
    f.view.controller.setTool("select");
    const field = f.stub.document.createElement("textarea");
    f.view.root.append(field);
    field.focus();
    await f.press("o", {}, field);
    assert.equal(f.view.controller.getTool(), "select", "a text field keeps its o");
  } finally { f.close(); }
  const item = (uid, string, plexus, order, kids = []) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": plexus ? { ":plexus": plexus } : {}, ":block/open": true, ":block/children": kids });
  const map = await boardView([item("mapRoot01", "Topic", { ":x": 0, ":y": 0, ":mind": {} }, 0, [item("kidAAAA01", "First", null, 0)])]);
  try {
    const kid = map.view.root.querySelector('[data-mind-node="kidAAAA01"]');
    map.stub.dispatch(kid, "pointerdown", { button: 0, clientX: 5, clientY: 5, pointerId: 1 });
    map.stub.dispatch(map.stub.document, "pointerup", { button: 0, clientX: 5, clientY: 5, pointerId: 1 });
    await map.settle();
    await map.press("o");
    assert.equal(map.view.controller.getTool(), "select", "a printable key on a picked node edits the node, not the tool");
  } finally { map.close(); }
});

// ------------------------------------------------------------------ P1-b the dock always fits its tools

const ALL = ["select", "hand", "card", "task", "text", "sticky", "shape", "mindmap", "section", "board", "table", "connect", "pen"];

// A left dock on a board of this height, with 34px buttons (what chrome.css draws).
function dockAt(height, on = {}, values = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  root._rect = { left: 0, top: 0, right: 900, bottom: height, width: 900, height };
  stub.document.body.append(root);
  const chrome = createChrome({ doc: stub.document, root, version: "1.0.0", settings: { get: (k) => values[k] }, timers, on });
  for (const b of root.querySelectorAll(".pxd-dock__btn")) Object.defineProperties(b, { offsetHeight: { configurable: true, value: 34 }, offsetWidth: { configurable: true, value: 34 } });
  const row = () => root.querySelectorAll(".pxd-dock__btn").filter((b) => !has(b, "pxd-dock__more"));
  const shown = () => row().filter((b) => !has(b, "pxd-dock__btn--overflow")).map((b) => b.dataset.tool);
  const folded = () => row().filter((b) => has(b, "pxd-dock__btn--overflow")).map((b) => b.dataset.tool);
  const more = () => root.querySelector(".pxd-dock__more");
  chrome.toolbar.layoutDock();
  return { stub, root, chrome, shown, folded, more, close: () => { chrome.dispose(); restore(); } };
}

test("P1-b: all 13 tools show with no fold from 600px; with the Task tool off (the default) the 12 fit a 560px inline board", () => {
  for (const height of [600, 700, 1000]) {
    const f = dockAt(height);
    try {
      assert.deepEqual(f.shown(), ALL, `at ${height}px`);
      assert.equal(Boolean(f.more()), false, `no More at ${height}px`);
    } finally { f.close(); }
  }
  // R11 HEP-10: the Pen is the 13th tool. The default dock hides Task, so a 560px board still folds nothing.
  const f = dockAt(560, {}, { "task-tool": false });
  try {
    assert.equal(Boolean(f.more()), false, "no More at 560px with the default settings");
    assert.deepEqual(f.folded(), []);
  } finally { f.close(); }
});

test("P1-b: a short board folds the last tools into More, in order, at any height, and loses none", () => {
  for (const height of [110, 160, 240, 320, 420, 500, 556, 560, 592]) {
    const f = dockAt(height);
    try {
      assert.ok(f.more(), `More at ${height}px`);
      assert.ok(f.folded().length > 0);
      assert.deepEqual([...f.shown(), ...f.folded()], ALL, `at ${height}px the fold is the tail of the row`);
      f.more().click();
      const listed = f.root.querySelectorAll(".pxd-dock__more-item").map((b) => b.getAttribute("data-tool"));
      assert.deepEqual(listed, f.folded(), "every folded tool is in the list");
    } finally { f.close(); }
  }
});

test("P1-b: picking a folded tool arms it and shows it on the More button; the row does not reshuffle", () => {
  const picked = [];
  const f = dockAt(320, { setTool: (id, lock) => picked.push([id, lock]) });
  try {
    const before = f.shown();
    f.more().click();
    f.root.querySelectorAll(".pxd-dock__more-item").find((b) => b.getAttribute("data-tool") === "connect").click();
    assert.deepEqual(picked, [["connect", false]]);
    f.chrome.toolbar.setTool("connect", false);
    f.chrome.toolbar.layoutDock();
    assert.deepEqual(f.shown(), before, "the same tools stay in the row");
    const more = f.more();
    assert.equal(has(more, "pxd-dock__btn--on"), true);
    assert.ok(more.querySelector(".bp3-icon-flows"), "it wears the armed tool's icon");
    assert.equal(more.getAttribute("aria-label"), "More tools (Connect is on)");
    more.click();
    const on = f.root.querySelectorAll(".pxd-dock__more-item--on").map((b) => b.getAttribute("data-tool"));
    assert.deepEqual(on, ["connect"], "the list marks it");
    f.chrome.toolbar.closeMore();
    f.chrome.toolbar.setTool("connect", true);
    f.chrome.toolbar.layoutDock();
    assert.equal(has(f.more(), "pxd-dock__btn--locked"), true, "and its lock");
    f.chrome.toolbar.setTool("select", false);
    f.chrome.toolbar.layoutDock();
    assert.equal(has(f.more(), "pxd-dock__btn--on"), false);
    assert.ok(f.more().querySelector(".bp3-icon-more"));
  } finally { f.close(); }
});

test("P1-b: the overview tier never folds, since it shows three buttons", () => {
  const f = dockAt(240);
  try {
    assert.ok(f.more());
    f.root.setAttribute("data-pxd-lod", "overview");
    f.chrome.toolbar.layoutDock({ reuse: true });
    assert.equal(Boolean(f.more()), false);
    assert.deepEqual(f.folded(), []);
    f.root.setAttribute("data-pxd-lod", "detail");
    f.chrome.toolbar.layoutDock({ reuse: true });
    assert.ok(f.more(), "it folds again on the way back");
  } finally { f.close(); }
});

// The layout ends: the fold is a single pass over the list, and a resize observer that fires again after it changes
// nothing, so the observer has no reason to fire a third time.
test("P1-b: the fold ends for 12 and 20 tools at any height, loses none, and is stable under the resize observer", () => {
  for (const count of [12, 20]) {
    const sizes = Array(count).fill(34);
    for (let avail = 0; avail <= 1200; avail += 7) {
      const hidden = dockOverflow(sizes, avail, { gap: 3, pad: 12, more: 34 });
      const shown = sizes.map((_, i) => i).filter((i) => !hidden.includes(i));
      assert.deepEqual([...shown, ...hidden], sizes.map((_, i) => i), `${count} tools at ${avail}: the tail folds, none lost`);
      assert.ok(shown.length >= 1);
      const used = 12 + shown.length * 34 + 3 * (shown.length - 1) + (hidden.length ? 3 + 34 : 0);
      if (shown.length > 1) assert.ok(used <= avail, `${count} tools at ${avail}: what shows fits`);
    }
  }
  for (const height of [110, 280, 465, 560, 900]) {
    const f = dockAt(height);
    try {
      const state = () => JSON.stringify([f.shown(), f.folded(), f.root.querySelectorAll(".pxd-dock__more").length, f.root.querySelector(".pxd-palette").className]);
      const first = state();
      for (let i = 0; i < 5; i += 1) for (const obs of [...f.stub.observers]) obs.cb?.([]);
      assert.equal(state(), first, `stable at ${height}px`);
    } finally { f.close(); }
  }
});

// ------------------------------------------------------------------ P1-c a placement ghost for every create tool

const MAKE_TOOLS = ["card", "task", "text", "sticky", "shape", "mindmap", "section", "board", "table"];
const SIZES = { card: DEFAULT_SIZES.card, task: DEFAULT_SIZES.card, text: DEFAULT_SIZES.text, sticky: STICKY_SIZE, section: DEFAULT_SIZES.section, board: DEFAULT_BOARD_CARD, table: TABLE_SIZE };

// A view whose session records every create, with a pointer that can move over the board.
async function placing() {
  const made = [];
  const record = (name) => (spec) => { made.push([name, spec]); return Promise.resolve(null); };
  const f = await boardView([], { session: { createCard: record("card"), createText: record("text"), createSection: record("section"), createBoard: record("board"), createTable: record("table"), createMindMapAt: record("mindmap"), mindMapPlaceSize: () => ({ w: 180, h: 48 }) } });
  const ghosts = () => f.view.root.querySelectorAll("path.pxd-place-ghost");
  // A real pointer enters the board before it moves on it.
  const moveTo = (x, y, extra = {}) => { f.stub.dispatch(f.view.root, "pointerenter", {}); f.stub.dispatch(f.view.root, "pointermove", { clientX: x, clientY: y, buttons: 0, ...extra }); };
  return { ...f, made, ghosts, moveTo };
}

test("P1-c: every create tool shows its own ghost at its default size under the pointer, and writes nothing", async () => {
  const f = await placing();
  try {
    for (const tool of MAKE_TOOLS) {
      f.view.controller.setTool(tool);
      f.moveTo(300, 200);
      assert.equal(f.ghosts().length, 1, `${tool} has a ghost`);
      const path = f.ghosts()[0];
      assert.equal(path.getAttribute("data-kind"), tool === "shape" ? "rectangle" : tool);
      const size = SIZES[tool] || (tool === "mindmap" ? { w: 180, h: 48 } : null);
      if (size) assert.equal(path.getAttribute("d"), ghostPath(tool, { x: -size.w / 2, y: -size.h / 2, w: size.w, h: size.h }), `${tool} at its default size`);
      assert.match(path.getAttribute("transform"), /^translate\(-?[\d.]+ -?[\d.]+\)$/);
      assert.equal(path.getAttribute("aria-hidden"), "true");
    }
    for (const tool of ["select", "hand", "connect"]) {
      f.view.controller.setTool(tool);
      f.moveTo(310, 210);
      assert.equal(f.ghosts().length, 0, `${tool} makes nothing, so no ghost`);
    }
    assert.deepEqual(f.made, [], "no graph write from arming or moving");
    assert.deepEqual(f.calls, []);
  } finally { f.close(); }
});

test("P1-c: moving the pointer changes only the ghost's transform", async () => {
  const f = await placing();
  try {
    f.view.controller.setTool("card");
    f.moveTo(300, 200);
    const path = f.ghosts()[0];
    const writes = [];
    const real = path.setAttribute.bind(path);
    path.setAttribute = (name, value) => { writes.push(name); real(name, value); };
    const before = path.getAttribute("transform");
    f.moveTo(360, 240);
    f.moveTo(420, 250);
    assert.equal(f.ghosts()[0], path, "the same node");
    assert.deepEqual([...new Set(writes)], ["transform"]);
    assert.notEqual(path.getAttribute("transform"), before);
  } finally { f.close(); }
});

test("P1-c: the ghost leaves on Escape, a tool change, leaving the board, chrome and unmount", async () => {
  const f = await placing();
  try {
    f.view.controller.setTool("section");
    f.moveTo(300, 200);
    assert.equal(f.ghosts().length, 1);
    await f.press("Escape");
    assert.equal(f.view.controller.getTool(), "select", "Escape goes back to Select");
    assert.equal(f.ghosts().length, 0);
    f.view.controller.setTool("board");
    f.moveTo(300, 200);
    f.stub.dispatch(f.view.root, "pointerleave", {});
    assert.equal(f.ghosts().length, 0, "off the board");
    f.moveTo(300, 200);
    f.view.controller.setTool("select");
    assert.equal(f.ghosts().length, 0, "tool change");
    f.view.controller.setTool("card");
    f.moveTo(300, 200);
    f.stub.dispatch(f.view.root.querySelector(".pxd-dock__btn"), "pointermove", { clientX: 20, clientY: 200, buttons: 0 });
    assert.equal(f.ghosts().length, 0, "over the tool bar");
    f.moveTo(300, 200);
    assert.equal(f.ghosts().length, 1);
    const root = f.view.root;
    f.view.dispose();
    assert.equal(root.querySelectorAll("path.pxd-place-ghost").length, 0, "unmount");
    assert.deepEqual(f.made, []);
  } finally { f.close(); }
});

test("P1-c: a key arms a tool and its ghost shows at once under a resting pointer", async () => {
  const f = await placing();
  try {
    f.moveTo(300, 200);
    assert.equal(f.ghosts().length, 0);
    await f.press("n");
    assert.equal(f.view.controller.getTool(), "card");
    assert.equal(f.ghosts().length, 1);
    await f.press("g");
    assert.equal(f.ghosts()[0].getAttribute("data-kind"), "section");
    // The camera moves under the resting pointer: the ghost stays under it, not on the old board point.
    const before = f.ghosts()[0].getAttribute("transform");
    await f.press("=", { metaKey: true });
    await f.settle();
    assert.notEqual(f.ghosts()[0].getAttribute("transform"), before);
  } finally { f.close(); }
});

test("P1-c: each create tool places once, centred on the click, then returns to Select unless locked; Escape in a drag writes nothing", async () => {
  const board = buildBoard({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:T}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [] });
  const calls = [];
  const actions = new Proxy({
    board: () => board, rects: () => worldRects(board), viewport: () => ({ x: 0, y: 0, zoom: 1 }), size: () => ({ width: 800, height: 600 }),
  }, { get: (o, k) => (k in o ? o[k] : (...a) => { calls.push([k, ...a]); }) });
  const ctl = createInteractions({ actions, settings: { get: () => undefined } });
  const ev = (type, p) => ({ type, button: 0, pointerId: 1, isPrimary: true, screen: { ...p }, world: { ...p }, client: { ...p }, target: { kind: "board" } });
  const creates = () => calls.filter((c) => /^create/.test(c[0]));
  const makers = { card: "createCard", task: "createTask", text: "createText", sticky: "createText", section: "createSection", board: "createBoard", table: "createTable" };
  for (const [tool, maker] of Object.entries(makers)) {
    calls.length = 0;
    ctl.setTool(tool);
    ctl.handle(ev("pointerdown", { x: 600, y: 500 }));
    assert.ok(calls.some((c) => c[0] === "showPlacementGhost" && c[1] === null), `${tool}: the ghost goes on the press`);
    assert.deepEqual(creates(), [], `${tool}: nothing written before the release`);
    ctl.handle(ev("pointerup", { x: 600, y: 500 }));
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(creates().map((c) => c[0]), [maker], `${tool}: one write`);
    const spec = creates()[0][1];
    const rect = spec.rect || spec;
    const size = SIZES[tool];
    assert.deepEqual([rect.x, rect.y], [600 - size.w / 2, 500 - size.h / 2], `${tool}: centred on the click`);
    assert.equal(ctl.getTool(), "select", `${tool}: back to Select`);
    ctl.setTool(tool, true);
    ctl.handle(ev("pointerdown", { x: 600, y: 500 }));
    ctl.handle(ev("pointerup", { x: 600, y: 500 }));
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(ctl.getTool(), tool, `${tool}: a locked tool stays`);
    calls.length = 0;
    ctl.handle(ev("pointerdown", { x: 100, y: 100 }));
    ctl.handle(ev("pointermove", { x: 700, y: 600 }));
    ctl.escape();
    ctl.handle(ev("pointerup", { x: 700, y: 600 }));
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(creates(), [], `${tool}: Escape in a drag writes nothing`);
    assert.equal(ctl.getTool(), "select");
  }
});

// ------------------------------------------------------------------ P1-d two levels of dots

// Where the dots are on screen along x, with each one's strength.
function dotsOn(vp, width = 400) {
  const g = dotGrid(vp);
  const out = new Map();
  for (const [offset, alpha] of [[0, 1], [g.size / 2, g.alpha]]) {
    for (let x = g.x + g.size / 2 + offset - g.size * 3; x <= width; x += g.size) if (x >= 0 && alpha > 0.02) out.set(Math.round(x * 10) / 10, alpha);
  }
  return out;
}

test("P1-d: the dot pitch stays readable at every zoom and the coarse dots keep today's places", () => {
  for (let zoom = 0.05; zoom <= 4; zoom *= 1.07) {
    const g = dotGrid({ x: 0, y: 0, zoom });
    assert.ok(g.size >= 20 && g.size < 40, `coarse pitch ${g.size} at ${zoom}`);
    assert.ok(g.alpha >= 0 && g.alpha <= 1);
  }
  const one = dotGrid({ x: 0, y: 0, zoom: 1 });
  assert.equal(one.size, 24);
  assert.equal(Math.round((one.x + one.size / 2) % 24), 12, "the 100% dots are where they were");
  assert.equal(dotGrid({ x: 0, y: 0, zoom: 20 / 24 }).alpha, 0, "10px apart: the fine dots are gone");
  assert.equal(dotGrid({ x: 0, y: 0, zoom: 15 / 24 }).alpha, 1, "15px apart: fully there");
  assert.equal(dotGrid({ x: 0, y: 0, zoom: 0 }), null);
});

test("P1-d: handing over from one level to the next changes nothing on screen", () => {
  for (const step of [10 / 24, 20 / 24, 40 / 24, 80 / 24]) {
    const below = dotsOn({ x: 7, y: 3, zoom: step * (1 - 1e-6) });
    const above = dotsOn({ x: 7, y: 3, zoom: step * (1 + 1e-6) });
    assert.deepEqual([...below.keys()].sort((a, b) => a - b), [...above.keys()].sort((a, b) => a - b), `at ${step}`);
    for (const [x, alpha] of below) assert.ok(Math.abs(alpha - above.get(x)) < 0.01, `strength at ${x}`);
  }
});

test("P1-d: a zoom step writes the dot grid on the grid element only", async () => {
  // The same zoom on a dotted and on a plain board: whatever differs outside the grid element was written by the grid.
  const run = async (bg) => {
    const f = await boardView([], { props: { ":bg": bg } });
    try {
      const grid = f.view.root.querySelector(".pxd-grid");
      const before = { fine: grid.style["--pxd-grid-fine"], size: grid.style.backgroundSize };
      f.stub.dispatch(f.view.root, "pointerenter", { clientX: 100, clientY: 100 });
      await f.press("=", { metaKey: true });
      // The grid is repainted by the zoom frame or, on a held frame, by the settle after it.
      await new Promise((r) => setTimeout(r, 200));
      await f.settle();
      const chain = [];
      for (let node = f.view.root.querySelector(".pxd-world"); node && node !== f.stub.document.body; node = node.parentElement) {
        const style = Object.entries(node.style).filter(([, v]) => typeof v === "string").sort();
        chain.push([node.className, style, node.attributes ? [...(node.attributes.entries?.() || Object.entries(node.attributes))].map(String).sort() : []]);
      }
      const holders = f.view.root.querySelectorAll("*").filter((n) => n.style?.["--pxd-grid-fine"] !== undefined);
      return { chain, holders: holders.length, holderIsGrid: holders[0] === grid, before, after: { fine: grid.style["--pxd-grid-fine"], size: grid.style.backgroundSize } };
    } finally { f.close(); }
  };
  const dots = await run("dots");
  const plain = await run("plain");
  assert.equal(dots.holders, 1);
  assert.equal(dots.holderIsGrid, true);
  assert.notEqual(dots.after.size, dots.before.size, "the zoom repainted the grid");
  assert.deepEqual(dots.chain, plain.chain, "the root and the cards' ancestors carry nothing of the grid's");
  assert.equal(plain.holders, 0);
});

test("P1-d: only the dotted background has two levels", async () => {
  const css = await readFile(new URL("../src/extension.css", import.meta.url), "utf8");
  const rule = /\.pxd-grid--dots \{[^}]*\}/.exec(css)[0];
  assert.equal(rule.match(/radial-gradient/g).length, 4);
  assert.match(rule, /var\(--pxd-grid-fine, 0%\)/);
  assert.doesNotMatch(/\.pxd-grid--lines \{[^}]*\}/.exec(css)[0], /grid-fine/);
});

test("P1-d: leaving the dotted background takes its fine strength off the grid element", async () => {
  const changes = [];
  const f = await boardView([], { session: { on: (name, fn) => { if (name === "change") changes.push(fn); return () => {}; } } });
  try {
    const grid = f.view.root.querySelector(".pxd-grid");
    await f.settle();
    assert.notEqual(grid.style["--pxd-grid-fine"], undefined, "painted while dotted");
    f.session.board = buildBoard({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Test}}", ":block/props": { ":plexus": { ":v": 2, ":bg": "lines" } }, ":block/children": [] });
    for (const fn of changes) fn({ dirty: new Set(["board0001"]), structural: false });
    await f.settle();
    assert.ok(grid.classList.contains("pxd-grid--lines"));
    assert.equal(grid.style["--pxd-grid-fine"], undefined);
    assert.match(grid.style.backgroundPosition, /^[-\d.]+px [-\d.]+px$/, "one position for the other patterns");
  } finally { f.close(); }
});
