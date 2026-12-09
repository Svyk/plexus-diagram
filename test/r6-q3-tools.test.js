// Round 6 Q3: defects found in the second live check of mind maps, the tool bar and the Add menu.
import assert from "node:assert/strict";
import test from "node:test";

import { resetSharedBgBudget } from "../src/bg-budget.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { mindDropAt, mindLayout, nodeLines, nodeSize } from "../src/model/mind-tree.js";
import { boardToSvg } from "../src/model/export.js";
import { buildMenu, flattenMenu } from "../src/view/menu-model.js";
import { mountBoardView } from "../src/view/board-view.js";
import { createInteractions } from "../src/view/interactions.js";
import { createDomStub } from "./fixtures/dom-stub.js";

// A host whose renderBlock acts like Roam: a click on the view div swaps in a focused textarea.
function editingHost() {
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
    });
    holder.append(div);
  };
  return {
    graph: "g", renderString(el, s) { el.textContent = s; }, renderPage() {}, unmount() {},
    renderBlock(holder) { view(holder, holder.ownerDocument || globalThis.document); return null; },
    pagePreview: () => ({ uid: "pg", exists: true, blocks: [] }), pullTree: () => [], blockString: () => null, pageUid: () => null, invalidateUndo() {},
  };
}

async function mindBoard() {
  const stub = createDomStub();
  const restoreDom = stub.install();
  const realNow = globalThis.performance.now;
  resetSharedBgBudget();
  const board = buildBoard({
    ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Test}}", ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [{ ":block/uid": "mindQ3a01", ":block/string": "Topic", ":block/order": 0, ":block/open": true, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":mind": {} } }, ":block/children": [] }],
  });
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), busy: false,
    on() { return () => {}; }, release() {}, setLinkMode() {},
  };
  for (const name of ["commitMove", "commitRects", "deleteItems", "setString", "undo", "redo"]) session[name] = () => Promise.resolve(null);
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host: editingHost(), session, mountEl, settings: { get: () => undefined }, version: "1.0.0", autofocus: false, fullscreen: true });
  const pump = setInterval(() => { stub.flushFrames(); stub.flushIdle(); }, 2);
  const until = async (ok, ms = 3000) => { const end = Date.now() + ms; while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 5)); };
  const holder = () => view.root.querySelector('[data-mind-node="mindQ3a01"]');
  const editingNode = () => view.root.querySelector(".pxd-mind__node--editing");
  const ta = () => { const ae = stub.document.activeElement; return ae && ae.tagName?.toLowerCase() === "textarea" && holder()?.contains(ae) ? ae : null; };
  const startEdit = async () => {
    await new Promise((r) => setTimeout(r, 20));
    view.controller.select(["mindQ3a01"]);
    stub.dispatch(stub.window, "keydown", { key: "Enter" });
    stub.dispatch(stub.window, "keyup", { key: "Enter" });
    await until(() => ta() && editingNode());
    // Past the editor's hydrate wait (900 ms cap), so its guard is on.
    const end = Date.now() + 1200; while (Date.now() < end) { stub.flushTimers(); await new Promise((r) => setTimeout(r, 10)); }
  };
  const close = () => { clearInterval(pump); view.dispose(); globalThis.performance.now = realNow; resetSharedBgBudget(); restoreDom(); };
  return { stub, view, holder, editingNode, ta, startEdit, until, close };
}

// Q2's outside defect 2: a crumb click opened the map over the board; Roam's focus went, the node kept its edit look.
test("Q3: a mind node edit ends when focus leaves the node for something outside it", async () => {
  const f = await mindBoard();
  try {
    await f.startEdit();
    assert.ok(f.ta(), "the node is in edit");
    const input = f.ta();
    const outside = f.stub.document.createElement("button");
    f.stub.document.body.append(outside);
    f.stub.dispatch(outside, "pointerdown", { button: 0 });
    outside.focus();
    f.stub.dispatch(input, "focusout", { relatedTarget: outside });
    for (let i = 0; i < 10; i += 1) { f.stub.flushTimers(); await new Promise((r) => setTimeout(r, 5)); }
    await f.until(() => !f.editingNode(), 500);
    assert.ok(!f.editingNode(), "the node no longer shows as edited");
  } finally { f.close(); }
});

test("Q3: a mind node edit ends after a press outside it even when focus only drops to the page", async () => {
  const f = await mindBoard();
  try {
    await f.startEdit();
    const input = f.ta();
    const outside = f.stub.document.createElement("div");
    f.stub.document.body.append(outside);
    f.stub.dispatch(outside, "pointerdown", { button: 0 });
    input.blur();
    f.stub.dispatch(input, "focusout", { relatedTarget: null });
    for (let i = 0; i < 10; i += 1) { f.stub.flushTimers(); await new Promise((r) => setTimeout(r, 5)); }
    await f.until(() => !f.editingNode(), 500);
    assert.ok(!f.editingNode(), "the node no longer shows as edited");
  } finally { f.close(); }
});

test("Q3: focus dropped to the page with no press outside (Roam re-rendering the block) keeps the mind node edit", async () => {
  const f = await mindBoard();
  try {
    await f.startEdit();
    const input = f.ta();
    input.blur();
    f.stub.dispatch(input, "focusout", { relatedTarget: null });
    for (let i = 0; i < 10; i += 1) { f.stub.flushTimers(); await new Promise((r) => setTimeout(r, 5)); }
    assert.ok(f.editingNode(), "the node is still in edit");
  } finally { f.close(); }
});

// Live: after Tab and Enter added nodes, the map's shell lost pxd-item--mind (the shell's class re-sync rebuilt its
// class list, and only the body render set it). A click on a node then picked nothing.
test("Q3: a mind map's shell keeps its mind class through a class re-sync, and never shows as fixed height", async () => {
  const f = await mindBoard();
  try {
    await new Promise((r) => setTimeout(r, 20));
    const shell = () => f.view.root.querySelector('.pxd-item[data-uid="mindQ3a01"]');
    assert.ok(shell()?.classList.contains("pxd-item--mind"), "mounted as a map");
    f.view.controller.select(["mindQ3a01"]);
    f.stub.flushFrames();
    await new Promise((r) => setTimeout(r, 20));
    f.stub.flushFrames();
    assert.ok(shell()?.classList.contains("pxd-item--selected"), "the shell re-synced its classes");
    assert.ok(shell()?.classList.contains("pxd-item--mind"), "still a map after the re-sync");
    assert.ok(!shell()?.classList.contains("pxd-item--fixedh"), "a map never shows the fixed-height pin");
  } finally { f.close(); }
});

// Live: "Alpha", "Beta" and "Zero" broke into "Alph / a" in first-branch boxes: the width estimate left out the box's
// border and used the regular weight's advance for bold type.
test("Q3: a node's box is wide enough for its title at its weight, inside its border", () => {
  // Advances measured for Inter in Roam (em per character): 600 at 14 px, 700 at 17 px.
  const measured = { 1: { Alpha: 0.559, Beta: 0.551, Zero: 0.557 }, 0: { Root: 0.566 } };
  const padX = { 0: 16, 1: 11 };
  const border = { 0: 4, 1: 3 };
  for (const depth of [0, 1]) {
    for (const [word, em] of Object.entries(measured[depth])) {
      const s = nodeSize(word, depth);
      const text = word.length * s.font * em;
      assert.ok(s.w - padX[depth] * 2 - border[depth] >= text, `${word} at depth ${depth}: ${s.w} px box fits ${text.toFixed(1)} px of text`);
      assert.equal(s.lines, 1);
    }
  }
});

// Live: a node dragged into the gap between two siblings (between their boxes, not within a few px of one) showed no
// drop mark and landed nowhere.
test("Q3: a drop anywhere in the gap between two siblings lands between them", () => {
  const tree = { uid: "R", string: "Root", open: true, children: [
    { uid: "A", string: "Zero", open: true, children: [] },
    { uid: "B", string: "Alpha", open: true, children: [] },
    { uid: "C", string: "Beta", open: true, children: [{ uid: "C1", string: "Beta one", open: true, children: [] }] },
  ] };
  const L = mindLayout(tree, {});
  const a = L.nodes.get("A");
  const b = L.nodes.get("B");
  const midY = (a.y + a.h + b.y) / 2;
  assert.ok(b.y - (a.y + a.h) > 12, "there is a real gap between the siblings");
  const drop = mindDropAt(L, "C1", { x: a.x + a.w / 2, y: midY });
  assert.ok(drop && drop.parent === "R" && (drop.order === 1), `lands between Zero and Alpha: ${JSON.stringify(drop)}`);
  // Far from any column, nothing.
  assert.equal(mindDropAt(L, "C1", { x: a.x + a.w / 2, y: a.y - 200 }), null);
});

// Live: Escape during a node drag did nothing; the drop on release moved the node anyway.
test("Q3: Escape during a mind node drag puts it back; the release writes nothing", async () => {
  const stub = createDomStub();
  const restoreDom = stub.install();
  const realNow = globalThis.performance.now;
  resetSharedBgBudget();
  const board = buildBoard({
    ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Test}}", ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [{ ":block/uid": "mindQ3d01", ":block/string": "Topic", ":block/order": 0, ":block/open": true, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":mind": {} } }, ":block/children": [
      { ":block/uid": "kidQ3d001", ":block/string": "One", ":block/order": 0, ":block/open": true, ":block/children": [] },
      { ":block/uid": "kidQ3d002", ":block/string": "Two", ":block/order": 1, ":block/open": true, ":block/children": [] },
    ] }],
  });
  const moves = [];
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), busy: false,
    on() { return () => {}; }, release() {}, setLinkMode() {},
    moveMindNode: (...a) => { moves.push(a); return Promise.resolve(true); },
  };
  for (const name of ["commitMove", "commitRects", "deleteItems", "setString", "undo", "redo"]) session[name] = () => Promise.resolve(null);
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host: editingHost(), session, mountEl, settings: { get: () => undefined }, version: "1.0.0", autofocus: false, fullscreen: true });
  try {
    for (let i = 0; i < 10; i += 1) { stub.flushFrames(); stub.flushIdle(); await new Promise((r) => setTimeout(r, 5)); }
    const node = view.root.querySelector('[data-mind-node="kidQ3d002"]');
    const target = view.root.querySelector('[data-mind-node="kidQ3d001"]');
    assert.ok(node && target, "both nodes are drawn");
    // The map's holder at the client origin, scale 1: a client point is a layout point minus the frame offset.
    const item = board.items.get("mindQ3d01");
    const holder = node.parentElement;
    const L = item.mindLayout;
    holder._rect = { left: 0, top: 0, x: 0, y: 0, width: 1000, height: 1000, right: 1000, bottom: 1000 };
    const one = L.nodes.get("kidQ3d001");
    const at = { clientX: one.x + one.w / 2 - (item.mindDx || 0), clientY: one.y + one.h / 2 - (item.mindDy || 0) };
    const drag = () => {
      stub.dispatch(node, "pointerdown", { button: 0, clientX: at.clientX, clientY: at.clientY + 60, pointerId: 1, isPrimary: true });
      // The board takes a press on a card as a grab on the first move and replays it; the drag starts there.
      stub.dispatch(stub.document, "pointermove", { clientX: at.clientX, clientY: at.clientY + 55, pointerId: 1 });
      stub.dispatch(stub.document, "pointermove", { ...at, pointerId: 1 });
      stub.flushFrames();
    };
    drag();
    stub.dispatch(stub.document, "pointerup", { ...at, pointerId: 1 });
    stub.flushFrames();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(moves.length, 1, "a plain drop onto the other node moves it");
    drag();
    stub.dispatch(stub.window, "keydown", { key: "Escape" });
    stub.dispatch(stub.document, "pointerup", { ...at, pointerId: 1 });
    stub.flushFrames();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(moves.length, 1, "no move after Escape");
    assert.ok(!view.root.querySelector(".pxd-mind__node--dragging"), "the node's drag look is gone");
  } finally {
    view.dispose(); globalThis.performance.now = realNow; resetSharedBgBudget(); restoreDom();
  }
});

// Live: with Connect armed, a press on a mind node (not the root) started a node drag; no arrow came from the node.
test("Q3: with a tool other than Select armed, a press on a mind node goes to that tool (Connect starts an arrow from the node)", async () => {
  const stub = createDomStub();
  const restoreDom = stub.install();
  const realNow = globalThis.performance.now;
  resetSharedBgBudget();
  const board = buildBoard({
    ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Test}}", ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      { ":block/uid": "mindQ3e01", ":block/string": "Topic", ":block/order": 0, ":block/open": true, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":mind": {} } }, ":block/children": [
        { ":block/uid": "kidQ3e001", ":block/string": "One", ":block/order": 0, ":block/open": true, ":block/children": [] },
      ] },
      { ":block/uid": "cardQ3e02", ":block/string": "Other", ":block/order": 1, ":block/props": { ":plexus": { ":type": "card", ":x": 900, ":y": 0, ":w": 200, ":h": 120 } } },
    ],
  });
  const moves = [];
  const edges = [];
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), busy: false,
    on() { return () => {}; }, release() {}, setLinkMode() {},
    moveMindNode: (...a) => { moves.push(a); return Promise.resolve(true); },
    addEdge: (spec) => { edges.push(spec); return Promise.resolve("edgeQ3e01"); },
    createCard: () => Promise.resolve("cardQ3e03"),
  };
  for (const name of ["commitMove", "commitRects", "deleteItems", "setString", "undo", "redo"]) session[name] = () => Promise.resolve(null);
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host: editingHost(), session, mountEl, settings: { get: () => undefined }, version: "1.0.0", autofocus: false, fullscreen: true });
  try {
    for (let i = 0; i < 10; i += 1) { stub.flushFrames(); stub.flushIdle(); await new Promise((r) => setTimeout(r, 5)); }
    const node = view.root.querySelector('[data-mind-node="kidQ3e001"]');
    assert.ok(node, "the node is drawn");
    const item = board.items.get("mindQ3e01");
    node.parentElement._rect = { left: 0, top: 0, x: 0, y: 0, width: 1000, height: 1000, right: 1000, bottom: 1000 };
    const one = item.mindLayout.nodes.get("kidQ3e001");
    const at = { clientX: one.x + one.w / 2 - (item.mindDx || 0), clientY: one.y + one.h / 2 - (item.mindDy || 0) };
    const tool = view.root.querySelector('[data-tool="connect"]');
    assert.ok(tool, "the Connect tool is in the dock");
    stub.dispatch(tool, "click", { button: 0 });
    assert.ok(view.root.getAttribute("data-tool") === "connect", "Connect is armed");
    const to = { clientX: 1000, clientY: 60 };
    stub.dispatch(node, "pointerdown", { button: 0, ...at, pointerId: 1, isPrimary: true });
    for (let i = 1; i <= 6; i += 1) {
      stub.dispatch(stub.document, "pointermove", { clientX: at.clientX + ((to.clientX - at.clientX) * i) / 6, clientY: at.clientY + ((to.clientY - at.clientY) * i) / 6, pointerId: 1, buttons: 1 });
      stub.flushFrames();
    }
    stub.dispatch(stub.document, "pointerup", { ...to, pointerId: 1 });
    stub.flushFrames();
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(moves.length === 0, "the press did not drag the node");
    assert.ok(!view.root.querySelector(".pxd-mind__node--dragging"), "no drag look on the node");
    assert.ok(edges.length === 1, `one arrow was added (got ${edges.length})`);
    assert.ok(edges[0].from === "mindQ3e01" && edges[0].fromBlock === "kidQ3e001" && edges[0].to !== "mindQ3e01", `the arrow runs from the node to another card (got ${JSON.stringify(edges[0])})`);
  } finally {
    view.dispose(); globalThis.performance.now = realNow; resetSharedBgBudget(); restoreDom();
  }
});


// Live: Show as card left a bare "Root" card with a closed "▸ 4" pill, and each card ↔ map round trip moved the
// map up and left by the part of its tree above and left of the root.
test("Q3: Show as card opens the outline at a height for its rows; a round trip keeps the frame in place", async () => {
  const { createFakeRoam } = await import("./fixtures/fake-roam.js");
  const { createHost } = await import("../src/host/roam.js");
  const { acquireSession, resetSessions } = await import("../src/session.js");
  resetSessions();
  const stub = createDomStub();
  const restore = stub.install();
  const fake = createFakeRoam({ echoDelay: 0 });
  const kids = ["Zero", "Alpha", "Beta", "Gamma", "Delta"].map((s, i) => ({ uid: `kidQ3t00${i}`, string: s, children: [] }));
  fake.seedBoard({
    uid: "brdQ3t", string: "{{[[diagram]]:B}}", props: { plexus: { v: 2 } },
    children: [{ uid: "mapQ3t01", string: "Topic", props: { plexus: { x: 100, y: 200, mind: {} } }, children: kids }],
  });
  const host = createHost({ api: fake.api, storage: stub.localStorage, graph: "g" });
  const session = acquireSession("brdQ3t", { host, raf: (fn) => fn(), linkDelay: 0, settings: { "graph-links": "off" } });
  const frame = () => { const it = session.board.items.get("mapQ3t01"); return { x: it.x, y: it.y, mind: Boolean(it.mind) }; };
  try {
    const map0 = frame();
    await session.toggleMindMap("mapQ3t01");
    await fake.flush();
    const p = fake.block("mapQ3t01").props.plexus;
    assert.equal(p.kids, true, "the card shows its children");
    assert.ok(p.h >= 44 + 6 * 28 - 1, `tall enough for six rows: ${p.h}`);
    const card = frame();
    assert.deepEqual({ x: card.x, y: card.y }, { x: map0.x, y: map0.y }, "the card sits where the frame was");
    await session.toggleMindMap("mapQ3t01");
    await fake.flush();
    const map1 = frame();
    assert.ok(map1.mind, "a map again");
    assert.ok(Math.abs(map1.x - map0.x) < 0.2 && Math.abs(map1.y - map0.y) < 0.2, `the frame is back where it was: ${JSON.stringify([map0, map1])}`);
  } finally { resetSessions(); restore(); }
});

// Live: in the SVG export an arrow to a mind node ended on the map's frame, nowhere near the node.
test("Q3: in the SVG export an arrow to or from a mind node meets that node's box", () => {
  const b = buildBoard({
    ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Test}}", ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      { ":block/uid": "mindQ3f01", ":block/string": "Topic", ":block/order": 0, ":block/open": true, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":mind": {} } }, ":block/children": [
        { ":block/uid": "kidQ3f001", ":block/string": "One", ":block/order": 0, ":block/open": true, ":block/children": [] },
        { ":block/uid": "kidQ3f002", ":block/string": "Two", ":block/order": 1, ":block/open": true, ":block/children": [] },
        { ":block/uid": "kidQ3f003", ":block/string": "Three", ":block/order": 2, ":block/open": true, ":block/children": [] },
      ] },
      { ":block/uid": "cardQ3f02", ":block/string": "Other", ":block/order": 1, ":block/props": { ":plexus": { ":x": 900, ":y": -400, ":w": 200, ":h": 100 } } },
      { ":block/uid": "contQ3f01", ":block/string": "Connections", ":block/order": 2, ":block/props": { ":plexus": { ":type": "edges" } }, ":block/children": [
        { ":block/uid": "edgeQ3f01", ":block/string": "((cardQ3f02)) → ((kidQ3f003))", ":block/order": 0, ":block/props": { ":plexus": { ":type": "edge", ":from": "cardQ3f02", ":to": "mindQ3f01", ":fromSide": "bottom", ":toSide": "bottom", ":toBlock": "kidQ3f003" } } },
        { ":block/uid": "edgeQ3f02", ":block/string": "((kidQ3f001)) → ((cardQ3f02))", ":block/order": 1, ":block/props": { ":plexus": { ":type": "edge", ":from": "mindQ3f01", ":to": "cardQ3f02", ":fromSide": "right", ":toSide": "bottom", ":fromBlock": "kidQ3f001" } } },
      ] },
    ],
  });
  const rects = worldRects(b);
  const item = b.items.get("mindQ3f01");
  const r = rects.get("mindQ3f01");
  const box = (uid) => { const n = item.mindLayout.nodes.get(uid); return { x: r.x - (item.mindDx || 0) + n.x, y: r.y - (item.mindDy || 0) + n.y, w: n.w, h: n.h }; };
  const onBox = (p, q) => p.x >= q.x - 1 && p.x <= q.x + q.w + 1 && p.y >= q.y - 1 && p.y <= q.y + q.h + 1;
  const svg = boardToSvg(b, rects, { padding: 10 });
  const ds = [...svg.matchAll(/<path d="M(-?[\d.]+) (-?[\d.]+)[^"]*?(-?[\d.]+) (-?[\d.]+)" fill="none" stroke="[^"]+" stroke-width="1"\/>/g)];
  assert.ok(ds.length === 2, `two arrows drawn (got ${ds.length})`);
  const ends = ds.map((m) => ({ start: { x: +m[1], y: +m[2] }, end: { x: +m[3], y: +m[4] } }));
  assert.ok(onBox(ends[0].end, box("kidQ3f003")), `the arrow to Three ends on Three (end ${JSON.stringify(ends[0].end)}, box ${JSON.stringify(box("kidQ3f003"))})`);
  assert.ok(onBox(ends[1].start, box("kidQ3f001")), `the arrow from One starts on One (start ${JSON.stringify(ends[1].start)}, box ${JSON.stringify(box("kidQ3f001"))})`);
});

// Live: the SVG export drew a long node title as one line that ran out of its box under the next card.
test("Q3: in the SVG export a long mind node title wraps into the lines its box was sized for", () => {
  const long = "Zero with a long title that needs two lines at least";
  for (const depth of [0, 1, 2]) {
    const lines = nodeLines(long, depth);
    assert.ok(lines.length === nodeSize(long, depth).lines, `depth ${depth}: ${lines.length} lines, sized for ${nodeSize(long, depth).lines}`);
    assert.ok(lines.join(" ") === long, `depth ${depth}: the words are kept in order`);
  }
  const b = buildBoard({
    ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Test}}", ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [{ ":block/uid": "mindQ3g01", ":block/string": "Topic", ":block/order": 0, ":block/open": true, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":mind": {} } }, ":block/children": [
      { ":block/uid": "kidQ3g001", ":block/string": long, ":block/order": 0, ":block/open": true, ":block/children": [] },
    ] }],
  });
  const svg = boardToSvg(b, worldRects(b), { padding: 10 });
  const text = svg.match(/<text[^>]*>(?:(?!<\/text>).)*Zero(?:(?!<\/text>).)*<\/text>/)?.[0] || "";
  const spans = (text.match(/<tspan /g) || []).length;
  assert.ok(spans === nodeSize(long, 1).lines && spans >= 2, `the title is drawn as ${spans} lines`);
});

// Live: a mind map's menu offered Fit height and Reset size, which write a width and height the map never draws.
test("Q3: a mind map's menu leaves out Fit height and Reset size; a card's keeps them", () => {
  const ids = (menu) => flattenMenu(menu).map((row) => row.id);
  const map = ids(buildMenu("card", { isMind: true, canMind: true, hasOutline: true }));
  const card = ids(buildMenu("card", { canMind: true, hasOutline: true }));
  assert.ok(!map.includes("fit-height") && !map.includes("reset-size"), "not on a mind map");
  assert.ok(map.includes("mind-show") && map.includes("mind-rotate"), "the map's own items stay");
  assert.ok(card.includes("fit-height") && card.includes("reset-size"), "still on a card");
});

// Live: drag-panning across a 500-node map moved the whole map; its frame is invisible, so the empty space between
// the branches looks like canvas and should act like it. The map still moves from its root.
test("Q3: a drag that starts on empty space inside a mind map's frame pans; it does not move the map", async () => {
  const stub = createDomStub();
  const restoreDom = stub.install();
  const realNow = globalThis.performance.now;
  resetSharedBgBudget();
  const board = buildBoard({
    ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Test}}", ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [{ ":block/uid": "mindQ3h01", ":block/string": "Topic", ":block/order": 0, ":block/open": true, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":mind": {} } }, ":block/children": [
      { ":block/uid": "kidQ3h001", ":block/string": "One", ":block/order": 0, ":block/open": true, ":block/children": [] },
      { ":block/uid": "kidQ3h002", ":block/string": "Two", ":block/order": 1, ":block/open": true, ":block/children": [] },
    ] }],
  });
  const moved = [];
  const session = {
    uid: board.uid, board, rects: worldRects(board), links: [], coveredEdges: new Set(), busy: false,
    on() { return () => {}; }, release() {}, setLinkMode() {},
    moveMindNode: () => Promise.resolve(true),
    commitMove: (...a) => { moved.push(a); return Promise.resolve(null); },
  };
  for (const name of ["commitRects", "deleteItems", "setString", "undo", "redo"]) session[name] = () => Promise.resolve(null);
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host: editingHost(), session, mountEl, settings: { get: () => undefined }, version: "1.0.0", autofocus: false, fullscreen: true });
  try {
    for (let i = 0; i < 10; i += 1) { stub.flushFrames(); stub.flushIdle(); await new Promise((r) => setTimeout(r, 5)); }
    const holder = view.root.querySelector(".pxd-item--mind .pxd-mind");
    assert.ok(holder, "the map is drawn");
    const drag = (el, from, to) => {
      stub.dispatch(el, "pointerdown", { button: 0, clientX: from.x, clientY: from.y, pointerId: 1, isPrimary: true });
      for (let i = 1; i <= 6; i += 1) {
        stub.dispatch(stub.document, "pointermove", { clientX: from.x + ((to.x - from.x) * i) / 6, clientY: from.y + ((to.y - from.y) * i) / 6, pointerId: 1, buttons: 1 });
        stub.flushFrames();
      }
      stub.dispatch(stub.document, "pointerup", { clientX: to.x, clientY: to.y, pointerId: 1 });
      stub.flushFrames();
    };
    drag(holder, { x: 40, y: 200 }, { x: 140, y: 260 });
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(moved.length === 0, `the map stayed (moves: ${JSON.stringify(moved)})`);
    // The root still carries the map.
    const root = view.root.querySelector('[data-mind-node="mindQ3h01"]');
    drag(root, { x: 30, y: 40 }, { x: 130, y: 100 });
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(moved.length === 1 && moved[0][0].includes("mindQ3h01"), `a drag from the root moves the map (moves: ${JSON.stringify(moved)})`);
  } finally {
    view.dispose(); globalThis.performance.now = realNow; resetSharedBgBudget(); restoreDom();
  }
});

test("Q3: Escape puts down an armed Connect or Hand tool and stays on the board (fullscreen and the crumb level stay)", (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  const fake = createFakeRoam();
  fake.seedBoard({ uid: "boardQ3esc", title: "Q3 esc", children: [{ uid: "cardQ3esc", string: "A", props: { plexus: { x: 40, y: 40, w: 220, h: 120 } } }] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const session = acquireSession("boardQ3esc", { host, settings: null, linkDelay: 0 });
  const mountEl = stub.document.createElement("div");
  mountEl._rect = { left: 0, top: 0, right: 900, bottom: 600, width: 900, height: 600 };
  stub.document.body.append(mountEl);
  const popped = [];
  const view = mountBoardView({ host, session, mountEl, version: "q3", crumbs: [{ uid: "rootQ3esc", title: "Root" }, { uid: "boardQ3esc", title: "Q3 esc" }], onCrumb: (i) => popped.push(i), autofocus: true });
  t.after(() => { view.dispose(); session.release(); resetSessions(); restore(); });
  view.root._rect = { left: 0, top: 0, right: 900, bottom: 600, width: 900, height: 600 };
  stub.flushFrames();
  const btn = (tool) => view.root.querySelectorAll(".pxd-dock__btn").find((b) => b.dataset.tool === tool);
  for (const tool of ["connect", "hand"]) {
    stub.dispatch(btn(tool), "click", {});
    assert.ok(btn(tool).classList.contains("pxd-dock__btn--on"), `${tool} armed`);
    view.root.focus();
    stub.dispatch(view.root, "keydown", { key: "Escape" });
    assert.ok(btn("select").classList.contains("pxd-dock__btn--on"), `Escape puts ${tool} down`);
    assert.deepEqual(popped, [], `Escape with ${tool} armed does not leave the board`);
  }
});

test("Q3: a section or board drag below the minimum lands on the outline shown while drawing, grown from the start corner", async () => {
  const board = buildBoard({ ":block/uid": "boardQ3dr", ":block/string": "{{[[diagram]]:T}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [] });
  const calls = [];
  const actions = new Proxy({
    board: () => board, rects: () => worldRects(board), viewport: () => ({ x: 0, y: 0, zoom: 1 }), size: () => ({ width: 1200, height: 900 }),
  }, { get: (o, k) => (k in o ? o[k] : (...a) => { calls.push([k, ...a]); }) });
  const ctl = createInteractions({ actions, settings: { get: () => undefined } });
  const ev = (type, p) => ({ type, button: 0, pointerId: 1, isPrimary: true, screen: { ...p }, world: { ...p }, client: { ...p }, target: { kind: "board" } });
  const cases = [
    ["board", "createBoard", { x: 500, y: 500 }, { x: 620, y: 560 }, { x: 500, y: 500, w: 200, h: 80 }],
    ["board", "createBoard", { x: 500, y: 500 }, { x: 450, y: 470 }, { x: 300, y: 420, w: 200, h: 80 }],
    ["section", "createSection", { x: 500, y: 500 }, { x: 560, y: 540 }, { x: 500, y: 500, w: 160, h: 100 }],
    ["board", "createBoard", { x: 500, y: 500 }, { x: 900, y: 800 }, { x: 500, y: 500, w: 400, h: 300 }],
  ];
  for (const [tool, maker, from, to, want] of cases) {
    calls.length = 0;
    ctl.setTool(tool);
    ctl.handle(ev("pointerdown", from));
    ctl.handle(ev("pointermove", to));
    const outline = calls.filter((c) => c[0] === "showMarquee" && c[1]).at(-1)?.[1];
    ctl.handle(ev("pointerup", to));
    await new Promise((r) => setTimeout(r, 0));
    const made = calls.find((c) => c[0] === maker)?.[1]?.rect;
    assert.deepEqual(made, want, `${tool} ${JSON.stringify(to)}: lands grown from the start corner`);
    assert.deepEqual(outline, made, `${tool} ${JSON.stringify(to)}: the outline while drawing is the box that lands`);
  }
});

// Live: a thick dashed right-aligned shape exported its text on the very edge, under the 6 px stroke; on screen it sits
// inside the card body's 8 px padding.
test("Q3: in the SVG export a left or right aligned shape's text keeps the body padding inside the border", () => {
  for (const [align, anchor, want] of [["right", "end", 192], ["left", "start", 8], [undefined, "middle", 100]]) {
    const b = buildBoard({
      ":block/uid": "board0001", ":block/string": "{{[[diagram]]:Test}}", ":block/props": { ":plexus": { ":v": 2 } },
      ":block/children": [{ ":block/uid": "shapeQ3h1", ":block/string": "Thick dash", ":block/order": 0, ":block/props": { ":plexus": { ":type": "text", ":x": 0, ":y": 0, ":w": 200, ":h": 200, ":shape": "rectangle", ":borderWidth": "thick", ":borderStyle": "dashed", ...(align ? { ":align": align } : {}) } }, ":block/children": [] }],
    });
    const svg = boardToSvg(b, worldRects(b), { padding: 0 });
    const text = svg.match(/<text x="([-\d.]+)"[^>]*text-anchor="(\w+)"[^>]*>Thick dash<\/text>/);
    assert.ok(text, `${align}: the title is drawn`);
    assert.equal(text[2], anchor);
    assert.equal(Number(text[1]), want, `${align}: text x`);
  }
});
