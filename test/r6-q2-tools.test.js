// Round 6 Q2: defects found in the live check of the board tools (shapes, mind map, dock, ghost, dot grid).
import assert from "node:assert/strict";
import test from "node:test";

import { resetSharedBgBudget } from "../src/bg-budget.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createDomStub } from "./fixtures/dom-stub.js";

// A mounted board view on a fake session, with a pointer that can click the board.
async function boardView(children = [], { session: extra = {}, props = {}, before = null, host: hostExtra = {} } = {}) {
  const stub = createDomStub();
  const restoreDom = stub.install();
  before?.(stub);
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
    ...hostExtra,
  };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "1.0.0", autofocus: false, fullscreen: true });
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const settle = async () => { stub.flushFrames(); await tick(); stub.flushIdle(); stub.flushFrames(); };
  await settle();
  const click = async (x, y) => {
    const at = { button: 0, buttons: 1, pointerId: 1, isPrimary: true, clientX: x, clientY: y };
    stub.dispatch(view.root, "pointerenter", {});
    stub.dispatch(view.root, "pointerdown", at);
    stub.dispatch(view.root, "pointerup", { ...at, buttons: 0 });
    await tick();
    await settle();
  };
  const close = () => { view.dispose(); globalThis.performance.now = realNow; resetSharedBgBudget(); restoreDom(); };
  return { stub, view, session, board, calls, click, settle, close };
}

test("Q2: a click with the Mind map tool places a map through the session, centred on the click", async () => {
  const made = [];
  const f = await boardView([], { session: {
    createMindMapAt: (spec) => { made.push(spec); return Promise.resolve(null); },
    mindMapPlaceSize: () => ({ w: 156, h: 40 }),
  } });
  try {
    f.view.controller.setTool("mindmap");
    await f.click(300, 200);
    assert.equal(made.length, 1, "one map placed");
    assert.ok(Number.isFinite(made[0].point?.x) && Number.isFinite(made[0].point?.y), "placed at a board point");
    assert.equal(f.view.controller.getTool(), "select", "the tool returns to Select");
  } finally { f.close(); }
});

test("Q2: the mind map ghost is the root pill at the size that lands, with its branch stubs outside it", async () => {
  const { ghostPath } = await import("../src/view/placement-ghost.js");
  const rect = { x: -78, y: -20, w: 156, h: 40 };
  const d = ghostPath("mindmap", rect);
  const xs = [...d.matchAll(/[MLHC]\s*(-?[\d.]+)/g)].map((m) => Number(m[1]));
  // The pill spans the whole rect: its top edge runs from the left arc to the right arc.
  assert.match(d, /^M-58 -20H58A20 20 0 0 1 78 0/, "the root pill fills the rect");
  // The stubs start at the pill's right edge and reach well past it, so they read as branches.
  assert.ok(Math.max(...xs) >= 78 + 40, `stubs reach past the pill (max x ${Math.max(...xs)})`);
});

test("Q2: the empty-board hint hides while any create tool is armed, so it does not draw across the ghost", async () => {
  const { readFile } = await import("node:fs/promises");
  const { CREATE_TOOLS } = await import("../src/view/interactions.js");
  const css = await readFile(new URL("../src/css/r6-wire.css", import.meta.url), "utf8");
  const rule = css.match(/([^{}]*\.pxd-empty[^{}]*)\{\s*visibility:\s*hidden;\s*\}/);
  assert.ok(rule, "a rule hides the hint");
  for (const tool of CREATE_TOOLS) assert.ok(rule[1].includes(`.pxd-root[data-tool="${tool}"] .pxd-empty`), `${tool} hides the hint`);
  // The view keeps the root's data-tool in step with the armed tool, which the rule keys on.
  const f = await boardView();
  try {
    f.view.controller.setTool("mindmap");
    assert.equal(f.view.root.getAttribute("data-tool"), "mindmap");
    f.view.controller.setTool("select");
    assert.equal(f.view.root.getAttribute("data-tool"), "select");
  } finally { f.close(); }
});

// A host whose renderBlock acts like Roam on a block it has just rendered: a click on the view div swaps in a focused
// textarea, and the first time, Roam's hydrate a little later replaces that textarea with a fresh view div.
function hydratingHost(log) {
  let hydrated = false;
  const view = (holder, doc) => {
    const div = doc.createElement("div");
    div.className = "rm-block__input";
    div.addEventListener("mousedown", () => {
      const ta = doc.createElement("textarea");
      ta.className = "rm-block-input";
      ta.value = "Topic";
      ta.setSelectionRange = () => {};
      div.remove();
      holder.append(ta);
      ta.focus();
      log.push("textarea");
      if (hydrated) return;
      hydrated = true;
      setTimeout(() => {
        ta.blur();
        ta.remove();
        view(holder, doc);
        log.push("hydrate");
      }, 30);
    });
    holder.append(div);
  };
  return {
    graph: "g", renderString(el, s) { el.textContent = s; }, renderPage() {}, unmount() {},
    renderBlock(holder) { view(holder, holder.ownerDocument || globalThis.document); return null; },
    pagePreview: () => ({ uid: "pg", exists: true, blocks: [] }), pullTree: () => [], blockString: () => null, pageUid: () => null, invalidateUndo() {},
  };
}

test("Q2: editing a mind map node survives Roam's hydrate: the node ends with a focused textarea, not a dead edit", async () => {
  const stub = createDomStub();
  const restoreDom = stub.install();
  const realNow = globalThis.performance.now;
  resetSharedBgBudget();
  const board = buildBoard({
    ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Test}}", ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [{ ":block/uid": "mapRoot01", ":block/string": "Topic", ":block/order": 0, ":block/open": true, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":mind": {} } }, ":block/children": [] }],
  });
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), busy: false,
    on() { return () => {}; }, release() {}, setLinkMode() {},
  };
  for (const name of ["commitMove", "commitRects", "deleteItems", "setString", "undo", "redo"]) session[name] = () => Promise.resolve(null);
  const log = [];
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host: hydratingHost(log), session, mountEl, settings: { get: () => undefined }, version: "1.0.0", autofocus: false, fullscreen: true });
  const pump = setInterval(() => { stub.flushFrames(); stub.flushIdle(); }, 2);
  const until = async (ok, ms = 3000) => { const end = Date.now() + ms; while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 5)); };
  try {
    await new Promise((r) => setTimeout(r, 20));
    view.controller.select(["mapRoot01"]);
    stub.dispatch(stub.window, "keydown", { key: "Enter" });
    stub.dispatch(stub.window, "keyup", { key: "Enter" });
    await until(() => log.includes("hydrate"));
    assert.ok(log.includes("hydrate"), "the fake Roam hydrated the block");
    const holder = () => view.root.querySelector('[data-mind-node="mapRoot01"]');
    const focused = () => { const ae = stub.document.activeElement; return Boolean(ae && ae.tagName?.toLowerCase() === "textarea" && holder()?.contains(ae)); };
    await until(focused);
    assert.ok(focused(), "after the hydrate the node's textarea has focus again");
    assert.equal(log.filter((x) => x === "textarea").length, 2, "the editor was taken a second time");
  } finally {
    clearInterval(pump);
    view.dispose(); globalThis.performance.now = realNow; resetSharedBgBudget(); restoreDom();
  }
});

// Review item 1: a [style] attribute test left of a combinator makes every inline style write (the world's transform
// on each pan frame) re-match the elements to its right. The built CSS must have none.
test("Q2-R: no [style] attribute test sits left of a combinator in the built CSS", async () => {
  const { readFile } = await import("node:fs/promises");
  for (const file of ["../extension.css", "../deploy/extension.css"]) {
    const css = (await readFile(new URL(file, import.meta.url), "utf8")).replace(/\/\*[\s\S]*?\*\//g, "");
    const bad = [];
    for (const block of css.split("}")) {
      const head = block.split("{")[0];
      if (head.includes("@")) continue;
      for (const sel of head.split(",")) {
        const s = sel.trim();
        // An attribute test on `style`, then anything that is a combinator (space, >, +, ~) further on.
        if (/\[style[^\]]*\][^\s>+~]*[\s>+~]+\S/.test(s)) bad.push(s);
      }
    }
    assert.deepEqual(bad, [], `${file}: [style] left of a combinator`);
  }
});

test("Q2-R: a shape card carries a class for its text padding, and plain text does not", async () => {
  const shape = { ":block/uid": "shapeQ2a1", ":block/string": "Step", ":block/order": 0, ":block/props": { ":plexus": { ":type": "text", ":x": 0, ":y": 0, ":w": 200, ":h": 120, ":shape": "triangle" } }, ":block/children": [] };
  const plain = { ":block/uid": "textQ2a02", ":block/string": "Note", ":block/order": 1, ":block/props": { ":plexus": { ":type": "text", ":x": 300, ":y": 0, ":w": 200, ":h": 60 } }, ":block/children": [] };
  const f = await boardView([shape, plain]);
  try {
    const el = f.view.root.querySelector('[data-uid="shapeQ2a1"]');
    assert.ok(el, "the shape is drawn");
    assert.ok(el.style.getPropertyValue?.("--pxd-shape-pad") || el.style["--pxd-shape-pad"], "the padding variable is set");
    assert.ok(el.classList.contains("pxd-item--shape-pad"), "the padding rule's class is on the card");
    const other = f.view.root.querySelector('[data-uid="textQ2a02"]');
    assert.equal(other.classList.contains("pxd-item--shape-pad"), false, "plain text has no shape padding");
  } finally { f.close(); }
});

// Review item 5: an empty shape is a diagram element and stays, from the Shape tool (click or drag) as from the menu.
function editHost() {
  return {
    graph: "g", renderString(el, s) { el.textContent = s; }, renderPage() {}, unmount() {},
    renderBlock(holder, uid) {
      const doc = holder.ownerDocument || globalThis.document;
      const ta = doc.createElement("textarea");
      ta.className = "rm-block-input rm-block__input";
      ta.id = `block-input-WIN1-${uid}`;
      ta.value = "";
      ta.setSelectionRange = () => {};
      holder.append(ta);
      ta.focus();
    },
    pagePreview: () => ({ uid: "pg", exists: true, blocks: [] }), pullTree: () => [], blockString: () => "", pageUid: () => null, invalidateUndo() {},
    endPlexusFocus() {},
  };
}

async function shapeEdit(drag) {
  const stub = createDomStub();
  const restoreDom = stub.install();
  resetSharedBgBudget();
  const blank = { ":block/uid": "shpQ2b001", ":block/string": "", ":block/order": 0, ":block/props": { ":plexus": { ":type": "text", ":x": 200, ":y": 100, ":w": 200, ":h": 200, ":shape": "rectangle" } }, ":block/children": [] };
  const board = buildBoard({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Test}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [blank] });
  const deleted = [];
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), busy: false,
    on() { return () => {}; }, release() {}, setLinkMode() {},
    createText: () => Promise.resolve("shpQ2b001"),
    deleteItems: (uids) => { deleted.push(...uids); return Promise.resolve(null); },
  };
  for (const name of ["commitMove", "commitRects", "setString", "undo", "redo"]) session[name] = () => Promise.resolve(null);
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host: editHost(), session, mountEl, settings: { get: () => undefined }, version: "1.0.0", autofocus: false, fullscreen: true });
  const pump = setInterval(() => { stub.flushFrames(); stub.flushIdle(); }, 2);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    await wait(20);
    view.controller.setTool("shape");
    const at = { button: 0, buttons: 1, pointerId: 1, isPrimary: true, clientX: 300, clientY: 200 };
    stub.dispatch(view.root, "pointerenter", {});
    stub.dispatch(view.root, "pointerdown", at);
    if (drag) stub.dispatch(stub.document, "pointermove", { ...at, clientX: 420, clientY: 330 });
    stub.dispatch(drag ? stub.document : view.root, "pointerup", { ...at, buttons: 0, clientX: drag ? 420 : 300, clientY: drag ? 330 : 200 });
    await wait(400);
    const editingNow = view.root.querySelector('[data-uid="shpQ2b001"]')?.classList.contains("pxd-item--editing");
    stub.dispatch(stub.window, "keydown", { key: "Escape" });
    stub.dispatch(stub.window, "keyup", { key: "Escape" });
    await wait(400);
    return { deleted, editingNow };
  } finally {
    clearInterval(pump);
    view.dispose(); resetSharedBgBudget(); restoreDom();
  }
}

test("Q2-R: a blank shape from the Shape tool stays after its edit ends, on a click and on a drag", async () => {
  for (const drag of [false, true]) {
    const r = await shapeEdit(drag);
    assert.equal(r.editingNow, true, `${drag ? "drag" : "click"}: the new shape went into edit`);
    assert.deepEqual(r.deleted, [], `${drag ? "drag" : "click"}: the blank shape is kept`);
  }
});

test("Q2-R: a blank shape from Add ▸ Shape stays after its edit ends, with and without the session's createShapeAt", async () => {
  const { mountM1, cardPull } = await import("./fixtures/r6-m1-mount.js");
  for (const viaSession of [false, true]) {
    const deleted = [];
    const blank = cardPull("text0001", "", 200, 100, { ":type": "text", ":shape": "diamond" });
    const session = { deleteItems: (uids) => { deleted.push(...uids); return Promise.resolve(null); } };
    if (viaSession) session.createShapeAt = () => Promise.resolve("text0001");
    const f = mountM1({ children: [blank], session, host: editHost(), options: { shapeGallery: null } });
    const pump = setInterval(() => { f.stub.flushFrames(); f.stub.flushIdle?.(); }, 2);
    try {
      f.openCanvasMenu();
      f.pick("new-shape:diamond");
      await new Promise((r) => setTimeout(r, 400));
      assert.equal(f.root.querySelector('[data-uid="text0001"]')?.classList.contains("pxd-item--editing"), true, "the shape went into edit");
      f.stub.dispatch(f.stub.window, "keydown", { key: "Escape" });
      f.stub.dispatch(f.stub.window, "keyup", { key: "Escape" });
      await new Promise((r) => setTimeout(r, 400));
      assert.deepEqual(deleted, [], `${viaSession ? "createShapeAt" : "fallback"}: the blank shape is kept`);
    } finally { clearInterval(pump); f.done(); }
  }
});

// Review item 6: 3.55.0 erases shape ids it does not know; the rounded rectangle has an old id it does know.
test("Q2-R: a rounded rectangle is stored as \"rounded\", which 3.55.0 keeps, and still draws as the rounded rectangle", async () => {
  const { serializeItemLayout } = await import("../src/model/schema.js");
  const { canonicalShape, LEGACY_SHAPES } = await import("../src/model/shapes.js");
  const out = serializeItemLayout({ type: "text", x: 0, y: 0, w: 200, h: 120, shape: "roundedRectangle" });
  assert.equal(out.shape, "rounded");
  assert.ok(LEGACY_SHAPES.includes(out.shape), "an id 3.55.0 reads");
  assert.equal(canonicalShape(out.shape), "roundedRectangle", "it draws as the kind that was picked");
  assert.equal(serializeItemLayout({ type: "text", x: 0, y: 0, w: 200, h: 120, shape: "triangle" }).shape, "triangle", "other kinds keep their ids");
});

// Review item 7: the placement ghost had the Alt-drag previews' class, and an unscoped rule for it dimmed those.
test("Q2-R: the placement ghost has its own class, and no unscoped .pxd-ghost rule reaches the drag previews", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = (await readFile(new URL("../extension.css", import.meta.url), "utf8")).replace(/\/\*[\s\S]*?\*\//g, "");
  const unscoped = [];
  for (const block of css.split("}")) for (const sel of block.split("{")[0].split(",")) if (/^\s*\.pxd-ghost\b/.test(sel)) unscoped.push(sel.trim());
  assert.deepEqual(unscoped, [], "every .pxd-ghost rule is scoped under the board root");
  const f = await boardView([], { session: { mindMapPlaceSize: () => ({ w: 156, h: 40 }) } });
  try {
    f.view.controller.setTool("card");
    f.stub.dispatch(f.view.root, "pointerenter", {});
    f.stub.dispatch(f.view.root, "pointermove", { clientX: 300, clientY: 200, buttons: 0 });
    const ghost = f.view.root.querySelector("path.pxd-place-ghost");
    assert.ok(ghost, "the placement ghost is drawn with its own class");
    assert.equal(ghost.classList.contains("pxd-ghost"), false, "not the drag previews' class");
  } finally { f.close(); }
});

// Review item 9: with the Shape tool armed and no pick stored, each pointer move read localStorage twice.
test("Q2-R: the Shape tool reads the stored pick once, not on every pointer move", async () => {
  const { SHAPE_TOOL_KEY } = await import("../src/view/board-view.js");
  let reads = 0;
  const g = await boardView([], { before: () => {
    const store = globalThis.localStorage;
    const get = store.getItem.bind(store);
    store.getItem = (k) => { if (k === SHAPE_TOOL_KEY) reads += 1; return get(k); };
  } });
  try {
    const before = reads;
    g.view.controller.setTool("shape");
    g.stub.dispatch(g.view.root, "pointerenter", {});
    for (let i = 0; i < 20; i += 1) g.stub.dispatch(g.view.root, "pointermove", { clientX: 200 + i, clientY: 200, buttons: 0 });
    assert.ok(g.view.root.querySelector("path.pxd-place-ghost"), "the ghost follows the pointer");
    assert.ok(reads - before <= 1, `stored pick read ${reads - before} times over 20 moves`);
  } finally { g.close(); }
});

test("Q2-R: a mind node drag reads the map's rect once, updates once a frame, touches one drop node, and ends on dispose", async () => {
  const item = (uid, string, plexus, order, kids = []) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": plexus ? { ":plexus": plexus } : {}, ":block/open": true, ":block/children": kids });
  const moves = [];
  const f = await boardView([item("mindQ2r01", "Topic", { ":x": 0, ":y": 0, ":mind": {} }, 0, [item("mindQ2k01", "First", null, 0), item("mindQ2k02", "Second", null, 1), item("mindQ2k03", "Third", null, 2)])], {
    session: { moveMindNode: (...a) => { moves.push(a); return Promise.resolve(true); } },
  });
  const { stub, view } = f;
  const live = f.board.items.get("mindQ2r01");
  const holder = view.root.querySelector(".pxd-mind");
  assert.ok(holder && live?.mindLayout, "the map is drawn");
  let rectReads = 0;
  const rect = { left: 0, top: 0, width: 600, height: 400, right: 600, bottom: 400, x: 0, y: 0 };
  holder.getBoundingClientRect = () => { rectReads += 1; return rect; };
  let nodeLookups = 0;
  let dropSweeps = 0;
  for (let el = holder; el && el !== view.root; el = el.parentElement) {
    const qs = el.querySelector.bind(el);
    el.querySelector = (sel) => { if (String(sel).includes("data-mind-node")) nodeLookups += 1; return qs(sel); };
  }
  const qsa = view.root.querySelectorAll.bind(view.root);
  view.root.querySelectorAll = (sel) => { if (String(sel).includes("--drop-")) dropSweeps += 1; return qsa(sel); };
  const client = (uid, dx = 0) => {
    const n = live.mindLayout.nodes.get(uid);
    return { clientX: n.x + n.w / 2 - (live.mindDx || 0) + dx, clientY: n.y + n.h / 2 - (live.mindDy || 0) };
  };
  const pointer = (target, type, at) => stub.dispatch(target, type, { button: 0, buttons: type === "pointerup" ? 0 : 1, pointerId: 1, isPrimary: true, ...at });
  const pointerMoves = () => (stub.document.listeners?.get?.("pointermove")?.size || 0);
  const baseMoves = pointerMoves();
  const drops = () => [...view.root.querySelectorAll(".pxd-mind__node")].filter((n) => /--drop-/.test(n.className));
  try {
    const kid = view.root.querySelector('[data-mind-node="mindQ2k01"]');
    pointer(kid, "pointerdown", client("mindQ2k01"));
    rectReads = 0; nodeLookups = 0; dropSweeps = 0;
    for (let i = 0; i < 10; i += 1) pointer(stub.document, "pointermove", client("mindQ2k03", i * 0.2));
    stub.flushFrames();
    for (let i = 0; i < 10; i += 1) pointer(stub.document, "pointermove", client("mindQ2k03", 2 + i * 0.2));
    stub.flushFrames();
    assert.ok(rectReads <= 2, `the map's rect is read once for the drag, not per move (read ${rectReads} times over 20 moves)`);
    assert.ok(nodeLookups <= 1, `the drop node is looked up when the target changes only (${nodeLookups} lookups over 20 moves)`);
    assert.equal(dropSweeps, 0, "no sweep of the board for drop classes while the target stays");
    assert.equal(view.root.classList.contains("pxd-root--mind-drag"), false, "no root class during a node drag");
    const marked = drops();
    assert.equal(marked.length, 1, "one node shows the drop");
    pointer(stub.document, "pointerup", client("mindQ2k03", 4));
    assert.equal(moves.length, 1, "the drop is one move");
    assert.equal(moves[0][0], "mindQ2k01");
    assert.equal(drops().length, 0, "the drop mark is gone after the drop");
    pointer(view.root.querySelector('[data-mind-node="mindQ2k02"]'), "pointerdown", client("mindQ2k02"));
    pointer(stub.document, "pointermove", client("mindQ2k03"));
    stub.flushFrames();
    assert.ok(pointerMoves() > baseMoves, "a second drag is listening");
    view.dispose();
    assert.equal(pointerMoves(), baseMoves, "dispose ends the drag and removes its document listeners");
    assert.equal(moves.length, 1, "dispose does not drop the node");
  } finally { f.close(); }
});

test("Q2-R: a teardown during a mind node edit writes what was typed", async () => {
  const stub = createDomStub();
  const restoreDom = stub.install();
  const realNow = globalThis.performance.now;
  resetSharedBgBudget();
  const board = buildBoard({
    ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Test}}", ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [{ ":block/uid": "mindQ2e01", ":block/string": "Topic", ":block/order": 0, ":block/open": true, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":mind": {} } }, ":block/children": [] }],
  });
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), busy: false,
    on() { return () => {}; }, release() {}, setLinkMode() {},
  };
  for (const name of ["commitMove", "commitRects", "deleteItems", "setString", "undo", "redo"]) session[name] = () => Promise.resolve(null);
  const log = [];
  const writes = [];
  const host = { ...hydratingHost(log), blockString: (uid) => (uid === "mindQ2e01" ? "Topic" : null), updateString: (uid, s) => { writes.push([uid, s]); return Promise.resolve(); } };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "1.0.0", autofocus: false, fullscreen: true });
  const pump = setInterval(() => { stub.flushFrames(); stub.flushIdle(); }, 2);
  const until = async (ok, ms = 3000) => { const end = Date.now() + ms; while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 5)); };
  try {
    await new Promise((r) => setTimeout(r, 20));
    view.controller.select(["mindQ2e01"]);
    stub.dispatch(stub.window, "keydown", { key: "Enter" });
    stub.dispatch(stub.window, "keyup", { key: "Enter" });
    const holder = () => view.root.querySelector('[data-mind-node="mindQ2e01"]');
    const ta = () => { const ae = stub.document.activeElement; return ae && ae.tagName?.toLowerCase() === "textarea" && holder()?.contains(ae) ? ae : null; };
    await until(() => log.includes("hydrate") && ta());
    assert.ok(ta(), "the node is in edit");
    assert.ok(view.root.querySelector(".pxd-mind__node--editing"), "the node shows as edited");
    const input = ta();
    input.value = "Topic and more";
    stub.dispatch(input, "input", {});
    view.dispose();
    await until(() => writes.length > 0, 500);
    assert.deepEqual(writes, [["mindQ2e01", "Topic and more"]], "the typed text is written when the board goes away mid-edit");
  } finally {
    clearInterval(pump);
    view.dispose(); globalThis.performance.now = realNow; resetSharedBgBudget(); restoreDom();
  }
});

test("Q2-R: mind node markup waits for the budgeted queue at paint, for any map size", async () => {
  const { createMindBody } = await import("../src/view/mind-view.js");
  const { mindLayout } = await import("../src/model/mind-tree.js");
  const stub = createDomStub();
  const restoreDom = stub.install();
  try {
    const tree = { uid: "mrq2root", string: "Topic", open: true, children: Array.from({ length: 20 }, (_, i) => ({ uid: `mrq2k${String(i).padStart(3, "0")}`, string: `[[Made up ${i}]]`, open: true, children: [] })) };
    const L = mindLayout(tree, { measure: (s) => ({ w: 8 * String(s).length, h: 20 }) });
    const body = stub.document.createElement("div");
    let rendered = 0;
    const queued = [];
    const view = createMindBody({ doc: stub.document, body, renderText: (parent, s) => { rendered += 1; const r = stub.document.createElement("span"); r.textContent = s; parent.append(r); return r; }, queueRich: (uid) => queued.push(uid) });
    view.paint(L);
    assert.equal(rendered, 0, "no Roam render inside the paint of a small map");
    assert.equal(queued.length, 20, "every node with markup is queued");
    view.upgrade(queued[0]);
    assert.equal(rendered, 1, "the queue's upgrade renders that node");
    view.dispose();
  } finally { restoreDom(); }
});

test("Q2-R: a 151-node mind map still renders a [[page]] node as a link", async () => {
  const item = (uid, string, plexus, order, kids = []) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": plexus ? { ":plexus": plexus } : {}, ":block/open": true, ":block/children": kids });
  const kids = Array.from({ length: 150 }, (_, i) => item(`mq2n${String(i).padStart(5, "0")}`, i === 149 ? "See [[Made up page]]" : `Node ${i}`, null, i));
  const f = await boardView([item("mq2big001", "Topic", { ":x": 0, ":y": 0, ":mind": {} }, 0, kids)], {
    host: { renderString(el, s) { el.replaceChildren(); const m = /\[\[([^\]]+)\]\]/.exec(s); if (!m) { el.textContent = s; return; } const a = globalThis.document.createElement("span"); a.className = "rm-page-ref"; a.textContent = m[1]; el.append(a); } },
  });
  try {
    assert.equal(f.board.items.get("mq2big001").mindLayout.order.length, 151, "151 nodes drawn");
    // The camera at 100% on the far node, so the map is drawn as DOM, not as the overview canvas.
    const n = f.board.items.get("mq2big001").mindLayout.nodes.get("mq2n00149");
    const it = f.board.items.get("mq2big001");
    f.view.restoreViewport({ x: -(it.x + n.x - (it.mindDx || 0)) + 300, y: -(it.y + n.y - (it.mindDy || 0)) + 200, zoom: 1 });
    for (let i = 0; i < 8; i += 1) { await f.settle(); await new Promise((r) => setTimeout(r, 30)); }
    const node = f.view.root.querySelector('[data-mind-node="mq2n00149"]');
    assert.ok(node, "the node is drawn");
    assert.ok(node.querySelector(".rm-page-ref"), "its [[page]] is a link");
  } finally { f.close(); }
});

test("Q2-R: a mind map's change key is built in the layout walk: it stops at the node cap and still sees what is drawn", async () => {
  const { MIND_NODE_CAP } = await import("../src/model/mind-tree.js");
  // 1 + 60 + 60 * 49 = 3,001 nodes; the layout draws the first 2,000 in outline order.
  let lateReads = 0;
  const node = (uid, string, order, kids = [], late = false) => {
    const n = { ":block/uid": uid, ":block/order": order, ":block/open": true, ":block/props": {}, ":block/children": kids };
    Object.defineProperty(n, ":block/string", { enumerable: true, get() { if (late) lateReads += 1; return string; } });
    return n;
  };
  const make = (lastText = "Last") => {
    let seen = 0;
    const branches = Array.from({ length: 60 }, (_, b) => {
      seen += 1;
      const late = seen + 1 > MIND_NODE_CAP; // outline index of this branch: the root is 1
      const kids = Array.from({ length: 49 }, (_, i) => { seen += 1; return node(`mk${b}x${i}`, b === 59 && i === 48 ? lastText : `Leaf ${b}.${i}`, i, [], seen + 1 > MIND_NODE_CAP); });
      return node(`mk${b}`, `Branch ${b}`, b, kids, late);
    });
    return buildBoard({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Test}}", ":block/props": { ":plexus": { ":v": 2 } },
      ":block/children": [{ ":block/uid": "mkroot001", ":block/string": "Topic", ":block/order": 0, ":block/open": true, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":mind": {} } }, ":block/children": branches }] });
  };
  const a = make();
  const item = a.items.get("mkroot001");
  assert.equal(item.mindLayout.order.length, MIND_NODE_CAP, "the layout stops at the cap");
  assert.equal(lateReads, 0, `no node past the cap is read for the change key (${lateReads} reads)`);
  assert.equal(make("Last, edited").items.get("mkroot001").mindKey, item.mindKey, "an edit past the cap does not change what is drawn");
  const b = make();
  assert.equal(b.items.get("mkroot001").mindKey, item.mindKey, "the same tree gives the same key");
});

test("Q2-R: a mind map's connectors are one Path2D per branch colour, built once per layout, not per paint", async () => {
  const { createGestureUnderlay } = await import("../src/view/gesture-underlay.js");
  const item = (uid, string, plexus, order, kids = []) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": plexus ? { ":plexus": plexus } : {}, ":block/open": true, ":block/children": kids });
  const kids = (b) => [0, 1, 2].map((i) => item(`mp${b}k${i}`, `Leaf ${b}.${i}`, null, i));
  const board = buildBoard({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Test}}", ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [item("mproot001", "Topic", { ":x": 0, ":y": 0, ":mind": {} }, 0, [item("mpb0", "One", null, 0, kids(0)), item("mpb1", "Two", null, 1, kids(1))])] });
  const card = board.items.get("mproot001");
  assert.equal(card.mindLayout.links.length, 8, "eight connectors");
  let built = 0;
  let pathStrokes = 0;
  const realPath = globalThis.Path2D;
  globalThis.Path2D = class { constructor(d) { built += 1; this.d = d; } };
  const ctx = {
    globalAlpha: 1, strokeStyle: "", fillStyle: "", lineWidth: 1, font: "", textBaseline: "",
    setTransform() {}, clearRect() {}, beginPath() {}, fill() {}, rect() {}, roundRect() {}, fillRect() {}, moveTo() {}, lineTo() {},
    save() {}, restore() {}, translate() {}, stroke(p) { if (p) pathStrokes += 1; },
    measureText: (t) => ({ width: String(t).length * 7 }), fillText() {}, drawImage() {},
  };
  const canvas = { width: 0, height: 0, style: { cssText: "", display: "" }, className: "", setAttribute() {}, getContext: () => ctx, remove() {} };
  const doc = { createElement: () => canvas, defaultView: { getComputedStyle: () => ({ getPropertyValue: () => "", fontFamily: "Inter" }) } };
  try {
    const u = createGestureUnderlay({ doc, world: { firstChild: null, insertBefore() {} }, root: { style: { getPropertyValue: () => "" } } });
    const rect = worldRects(board).get("mproot001");
    const items = [{ uid: "mproot001", rect, color: "", title: "Topic", mind: { layout: card.mindLayout, dx: card.mindDx, dy: card.mindDy } }];
    const view = { x: rect.x - 100, y: rect.y - 100, w: rect.w + 200, h: rect.h + 200 };
    u.drawOverview({ items, zoom: 0.5, dpr: 1, view, look: "map" });
    assert.equal(pathStrokes, 2, `one stroke per branch colour (${pathStrokes} strokes for 8 connectors)`);
    u.drawOverview({ items, zoom: 0.5, dpr: 1, view: { ...view, x: view.x + 40 }, look: "map" });
    assert.equal(built, 2, `the paths are built once for the layout (${built} built over two paints)`);
  } finally { globalThis.Path2D = realPath; }
});

test("Q2: a mind map keeps its tree frame when a sibling is added and when it is moved (the session's fast patches)", async () => {
  const { createFakeRoam } = await import("./fixtures/fake-roam.js");
  const { createHost } = await import("../src/host/roam.js");
  const { acquireSession, resetSessions } = await import("../src/session.js");
  resetSessions();
  const stub = createDomStub();
  const restore = stub.install();
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.seedBoard({
    uid: "brdQ2f", string: "{{[[diagram]]:B}}", props: { plexus: { v: 2 } },
    children: [
      { uid: "mapQ2f01", string: "Topic", props: { plexus: { x: 100, y: 200, mind: {} } }, children: [
        { uid: "kidQ2f01", string: "First", children: [] }, { uid: "kidQ2f02", string: "Second", children: [] },
      ] },
      { uid: "noteQ2f1", string: "Plain note", props: { plexus: { x: 600, y: 0, w: 240, h: 120 } }, children: [] },
    ],
  });
  const host = createHost({ api: fake.api, storage: stub.localStorage, graph: "g" });
  const session = acquireSession("brdQ2f", { host, raf: (fn) => fn(), linkDelay: 0, settings: { "graph-links": "off" } });
  const rect = () => { const it = session.board.items.get("mapQ2f01"); return { x: it.x, y: it.y, w: it.w, h: it.h, mind: Boolean(it.mind) }; };
  try {
    const full = rect();
    assert.ok(full.mind && full.w !== 280, "the map's frame wraps its tree");
    await fake.api.data.block.create({ location: { "parent-uid": "brdQ2f", order: 0 }, block: { uid: "newQ2f01", string: "Added", props: { plexus: { x: -400, y: 0 } } } });
    await fake.flush();
    assert.ok(session.board.items.has("newQ2f01"), "the added card is on the board");
    assert.deepEqual(rect(), full, "a sibling added before the map leaves the map's frame as built");
    await session.commitMove(["mapQ2f01"], 30, -10);
    await fake.flush();
    assert.deepEqual(rect(), { ...full, x: full.x + 30, y: full.y - 10 }, "a move shifts the frame and keeps its size");
  } finally { resetSessions(); restore(); }
});

// Live check: Add ▸ Mind map dropped a map that was neither selected nor open for typing, unlike the Mind map tool
// and Add ▸ Shape.
test("Q2: Add ▸ Mind map selects the new map and opens its root for typing, like the Mind map tool", async () => {
  const { mountM1 } = await import("./fixtures/r6-m1-mount.js");
  const root = { ":block/uid": "mind0001", ":block/string": "", ":block/order": 0, ":block/open": true, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":mind": {} } }, ":block/children": [] };
  const f = mountM1({ children: [root], host: editHost(), session: { createMindMapAt: () => Promise.resolve("mind0001") } });
  const pump = setInterval(() => { f.stub.flushFrames(); f.stub.flushIdle?.(); }, 2);
  try {
    f.openCanvasMenu();
    f.pick("new-mind-map");
    await new Promise((r) => setTimeout(r, 400));
    assert.ok(f.root.querySelector('[data-uid="mind0001"]')?.classList.contains("pxd-item--selected"), "the new map is selected");
    assert.ok(f.root.querySelector('[data-mind-node="mind0001"]')?.classList.contains("pxd-mind__node--editing"), "its root is open for typing");
  } finally { clearInterval(pump); f.done(); }
});

// Live check: Roam ends every block row with `<div style="min-width: 24px">`. In a mind node being edited it took 24 px
// from the textarea, so a title that fits on one line wrapped to two and the node grew.
test("Q2: a mind node in edit hides Roam's trailing row spacer, so its title does not wrap", async () => {
  const { readFile } = await import("node:fs/promises");
  for (const file of ["../extension.css", "../deploy/extension.css"]) {
    const css = (await readFile(new URL(file, import.meta.url), "utf8")).replace(/\/\*[\s\S]*?\*\//g, "");
    const rule = css.split("}").find((b) => /\.pxd-mind__node--editing \.rm-block-main ?> ?div:not\(\[class\]\):last-child/.test(b.split("{")[0]));
    assert.ok(rule, `${file}: the spacer rule is there`);
    assert.match(rule.split("{")[1], /display:\s*none/);
  }
});

// Live check: a rounded rectangle placed at 200×200 became 200×44 after "Box" was typed. Every new text item is
// marked auto-height (E3) and a shape is a text item, so the edit exit shrank it to its text. A shape keeps its size
// and only grows for text that does not fit; a plain text item still follows its text both ways.
test("Q2: a shape keeps its placed size when its edit ends; plain text still shrinks to its text", async () => {
  const { createFakeRoam } = await import("./fixtures/fake-roam.js");
  const { createHost } = await import("../src/host/roam.js");
  const { acquireSession, resetSessions } = await import("../src/session.js");
  resetSessions();
  const stub = createDomStub();
  const restore = stub.install();
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.seedBoard({
    uid: "brdQ2s", string: "{{[[diagram]]:B}}", props: { plexus: { v: 2 } },
    children: [
      { uid: "txtQ2s01", string: "Words", props: { plexus: { type: "text", x: 0, y: 0, w: 200, h: 120, fixedH: false } }, children: [] },
      { uid: "shpQ2s01", string: "Box", props: { plexus: { type: "text", x: 400, y: 0, w: 240, h: 240, shape: "diamond", fixedH: false } }, children: [] },
    ],
  });
  const host = createHost({ api: fake.api, storage: stub.localStorage, graph: "g" });
  const session = acquireSession("brdQ2s", { host, raf: (fn) => fn(), linkDelay: 0, settings: { "graph-links": "off" } });
  const h = (id) => session.board.items.get(id).h;
  try {
    const made = await session.createShapeAt({ shape: "roundedRectangle", point: { x: -600, y: 0 } });
    await fake.flush();
    const placed = h(made);
    for (const id of ["txtQ2s01", "shpQ2s01", made]) { await session.growToFit(id, 30, { shrink: true }); await fake.flush(); }
    assert.ok(h("txtQ2s01") < 120, "plain text shrinks to its text");
    assert.equal(h("shpQ2s01"), 240, "an older shape marked auto keeps its size");
    assert.equal(h(made), placed, "a new shape keeps its placed size");
    await session.growToFit(made, placed + 80, { shrink: true });
    await fake.flush();
    assert.equal(h(made), Math.ceil(placed + 80), "a shape still grows for text that does not fit");
  } finally { resetSessions(); restore(); }
});
