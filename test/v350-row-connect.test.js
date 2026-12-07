// v3.50 Part A: a card zoomed in on a child connects from and to that child; one shared hover dot on child rows starts
// an arrow from the row's block; the card menu's "Connect from this block" starts a sticky arrow from the right-clicked row.
import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { buildMenu } from "../src/view/menu-model.js";
import { createInteractions } from "../src/view/interactions.js";
import { mount as mountWith, realClick, settleEdit, show, testTree, tick, editorHost } from "./fixtures/ux4-b.js";

// ------------------------------------------------------------------ controller (createInteractions) unit harness
const plx = (o) => ({ plexus: o });
const raw = (uid, string, props, kids = [], order = 0) => ({
  ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": props, ":block/children": kids,
});

function harness({ focus = {}, target = null } = {}) {
  const board = buildBoard(raw("b1", "{{[[diagram]]:B}}", plx({ v: 2 }), [
    raw("noteA0001", "a note", plx({ x: 0, y: 0, w: 200, h: 100 }), [], 0),
    raw("noteB0001", "b note", plx({ x: 400, y: 0, w: 200, h: 100 }), [], 1),
    raw("noteC0001", "c note", plx({ x: 800, y: 0, w: 200, h: 100 }), [], 3),
    raw("ec", "Connections", plx({ type: "edges" }), [
      raw("eAB", "((noteA0001)) → ((noteB0001))", plx({ type: "edge", from: "noteA0001", to: "noteB0001" })),
    ], 2),
  ]));
  const rects = worldRects(board);
  const calls = [];
  const rec = (name) => (...args) => { calls.push([name, ...args]); };
  const state = { block: target, focus: { ...focus } };
  let n = 0;
  const ctl = createInteractions({
    actions: {
      board: () => board,
      rects: () => rects,
      viewport: () => ({ x: 0, y: 0, zoom: 1 }),
      size: () => ({ width: 1000, height: 800 }),
      onSelection: rec("onSelection"),
      onTool: rec("onTool"),
      onHover: rec("onHover"),
      setGesturing: rec("setGesturing"),
      showTempWire: rec("showTempWire"),
      connectHint: rec("connectHint"),
      cancelPreview: rec("cancelPreview"),
      blockTarget: (pt) => { calls.push(["blockTarget", pt]); return state.block; },
      clearBlockTarget: rec("clearBlockTarget"),
      focusedBlockOf: (uid) => state.focus[uid] || "",
      addEdge: (p) => { calls.push(["addEdge", p]); return Promise.resolve(`new${n += 1}`); },
      updateEdge: rec("updateEdge"),
      createCard: (at) => { calls.push(["createCard", at]); return Promise.resolve("made0001"); },
      enterEdit: rec("enterEdit"),
    },
    settings: { get: () => undefined },
  });
  const ev = (type, world, extra = {}) => ({
    type, screen: world, world, client: world, target: { kind: "empty" }, button: 0, buttons: 1,
    shift: false, alt: false, meta: false, ctrl: false, ...extra,
  });
  const named = (name) => calls.filter((c) => c[0] === name);
  return { ctl, ev, named, state, calls, board };
}

test("a zoomed-in card's port starts the arrow from its focused block; an unzoomed card's port from the card", async () => {
  const zoomed = harness({ focus: { noteA0001: "kidZ00001" } });
  zoomed.ctl.handle(zoomed.ev("pointerdown", { x: 200, y: 50 }, { target: { kind: "port", uid: "noteA0001", side: "right" } }));
  assert.equal(zoomed.named("showTempWire")[0][1].fromBlock, "kidZ00001", "the temp wire starts at the focused block");
  zoomed.ctl.handle(zoomed.ev("pointermove", { x: 450, y: 50 }));
  zoomed.ctl.handle(zoomed.ev("pointerup", { x: 450, y: 50 }));
  await tick();
  assert.equal(zoomed.named("addEdge").length, 1);
  assert.equal(zoomed.named("addEdge")[0][1].from, "noteA0001");
  assert.equal(zoomed.named("addEdge")[0][1].fromBlock, "kidZ00001");
  assert.equal(zoomed.named("addEdge")[0][1].to, "noteB0001");

  // noteA → noteB already exists as a whole-card arrow, so the plain drag aims at noteC.
  const plain = harness();
  plain.ctl.handle(plain.ev("pointerdown", { x: 200, y: 50 }, { target: { kind: "port", uid: "noteA0001", side: "right" } }));
  assert.equal(plain.named("showTempWire")[0][1].fromBlock, undefined);
  plain.ctl.handle(plain.ev("pointermove", { x: 850, y: 50 }));
  plain.ctl.handle(plain.ev("pointerup", { x: 850, y: 50 }));
  await tick();
  assert.equal(plain.named("addEdge").length, 1);
  assert.equal(plain.named("addEdge")[0][1].to, "noteC0001");
  assert.equal("fromBlock" in plain.named("addEdge")[0][1], false, "no fromBlock without a zoom");
});

test("a row dot's block wins over the card's zoom", async () => {
  const h = harness({ focus: { noteA0001: "kidZ00001" } });
  h.ctl.handle(h.ev("pointerdown", { x: 190, y: 50 }, { target: { kind: "port", uid: "noteA0001", side: "right", row: "kidX00001" } }));
  h.ctl.handle(h.ev("pointermove", { x: 450, y: 50 }));
  h.ctl.handle(h.ev("pointerup", { x: 450, y: 50 }));
  await tick();
  assert.equal(h.named("addEdge")[0][1].fromBlock, "kidX00001");
});

test("a zoomed-in card with no preloaded content still asks for a block target, on a new arrow and on an end drag", async () => {
  const h = harness({ focus: { noteB0001: "kidB00001" }, target: { uid: "noteB0001", row: "kidB00001", header: false } });
  h.ctl.handle(h.ev("pointerdown", { x: 200, y: 50 }, { target: { kind: "port", uid: "noteA0001", side: "right" } }));
  h.ctl.handle(h.ev("pointermove", { x: 450, y: 50 }));
  assert.equal(h.named("blockTarget").length, 1, "a zoomed note is a block target");
  h.ctl.handle(h.ev("pointerup", { x: 450, y: 50 }));
  await tick();
  assert.equal(h.named("addEdge")[0][1].toBlock, "kidB00001");

  const off = harness({ target: { uid: "noteB0001", row: "kidB00001", header: false } });
  off.ctl.handle(off.ev("pointerdown", { x: 200, y: 50 }, { target: { kind: "port", uid: "noteA0001", side: "right" } }));
  off.ctl.handle(off.ev("pointermove", { x: 450, y: 50 }));
  assert.equal(off.named("blockTarget").length, 0, "a plain childless note is the whole card");

  const end = harness({ focus: { noteB0001: "kidB00001" }, target: { uid: "noteB0001", row: "kidB00001", header: false } });
  end.ctl.handle(end.ev("pointerdown", { x: 400, y: 50 }, { target: { kind: "edge-end", uid: "eAB", end: "to" } }));
  end.ctl.handle(end.ev("pointermove", { x: 450, y: 60 }));
  end.ctl.handle(end.ev("pointerup", { x: 450, y: 60 }));
  const upd = end.named("updateEdge");
  assert.equal(upd.length, 1);
  assert.equal(upd[0][1], "eAB");
  assert.equal(upd[0][2].toBlock, "kidB00001", "the end moves onto the focused block");
});

test("startRowConnect: a sticky arrow from the row follows the pointer, keeps its hint, and the next click connects", async () => {
  const h = harness({ target: { uid: "noteB0001", row: "kidB00001", header: false }, focus: { noteB0001: "kidB00001" } });
  assert.equal(h.ctl.startRowConnect("noteA0001", "kidA00001", { x: 200, y: 50 }), true);
  assert.equal(h.ctl.gestureKind(), "connect");
  assert.equal(h.named("showTempWire").at(-1)[1].fromBlock, "kidA00001");
  const hint = h.named("connectHint").at(-1)[1];
  assert.match(hint, /Esc to cancel/);
  h.ctl.handle(h.ev("pointermove", { x: 450, y: 50 }, { buttons: 0 }));
  assert.equal(h.named("showTempWire").at(-1)[1].fromBlock, "kidA00001", "the moving wire stays anchored on the row");
  assert.equal(h.named("connectHint").at(-1)[1], hint, "aiming keeps the hint");
  assert.deepEqual(h.named("onHover").at(-1).slice(1), ["noteB0001"], "the card under the pointer gets the hover (and its unfold)");
  assert.ok(h.named("blockTarget").length >= 1, "rows of the target light up");
  h.ctl.handle(h.ev("pointerdown", { x: 450, y: 50 }));
  assert.equal(h.ctl.gestureKind(), "connect", "the press continues the arrow");
  h.ctl.handle(h.ev("pointerup", { x: 450, y: 50 }, { buttons: 0 }));
  await tick();
  const adds = h.named("addEdge");
  assert.equal(adds.length, 1);
  assert.equal(adds[0][1].from, "noteA0001");
  assert.equal(adds[0][1].fromBlock, "kidA00001");
  assert.equal(adds[0][1].to, "noteB0001");
  assert.equal(adds[0][1].toBlock, "kidB00001");
  assert.equal(h.ctl.gestureKind(), null);
  assert.equal(h.named("connectHint").at(-1)[1], null, "the hint goes with the gesture");
});

test("startRowConnect: Escape, a right-click or a stray release cancel with no edge; bad input starts nothing", async () => {
  const esc = harness();
  esc.ctl.startRowConnect("noteA0001", "kidA00001", { x: 200, y: 50 });
  esc.ctl.handle(esc.ev("pointermove", { x: 450, y: 50 }, { buttons: 0 }));
  esc.ctl.handle({ type: "keydown", key: "Escape", inputFocused: false });
  assert.equal(esc.ctl.gestureKind(), null);
  await tick();
  assert.equal(esc.named("addEdge").length, 0);
  assert.equal(esc.named("createCard").length, 0);
  assert.equal(esc.named("connectHint").at(-1)[1], null);

  const right = harness();
  right.ctl.startRowConnect("noteA0001", "kidA00001", { x: 200, y: 50 });
  right.ctl.handle(right.ev("pointerdown", { x: 450, y: 50 }, { button: 2, buttons: 2 }));
  assert.equal(right.ctl.gestureKind(), null);
  await tick();
  assert.equal(right.named("addEdge").length, 0);

  const stray = harness();
  stray.ctl.startRowConnect("noteA0001", "kidA00001", { x: 200, y: 50 });
  stray.ctl.handle(stray.ev("pointerup", { x: 450, y: 50 }, { buttons: 0 }));
  assert.equal(stray.ctl.gestureKind(), null);
  await tick();
  assert.equal(stray.named("addEdge").length, 0);

  const bad = harness();
  assert.equal(bad.ctl.startRowConnect("missing01", "kidA00001", { x: 0, y: 0 }), false);
  assert.equal(bad.ctl.startRowConnect("noteA0001", "", { x: 0, y: 0 }), false);
  assert.equal(bad.ctl.gestureKind(), null);
});

test("the card menu lists Connect from this block before the tear-off rows, only for a child row", () => {
  const item = { uid: "cardTT001", type: "card", kind: "note", string: "This is a test" };
  const ids = (ctx) => buildMenu("card", ctx).map((row) => row.id).filter(Boolean);
  const withRow = ids({ item, rowUid: "kidZ00001", rowDefaultMode: "move" });
  const at = withRow.indexOf("connect-from-row");
  assert.equal(at, 1, "child-row connect sits right below Edit at the top of the card menu");
  assert.equal(withRow[at + 1], "tear-off-row");
  assert.equal(buildMenu("card", { item, rowUid: "kidZ00001" }).find((row) => row.id === "connect-from-row").label, "Connect from this block");
  assert.equal(ids({ item }).includes("connect-from-row"), false);
  assert.equal(ids({ item, rowUid: "cardTT001" }).includes("connect-from-row"), false);
});

// ------------------------------------------------------------------ mounted board view (DOM stub)
const userCards = () => [
  { uid: "cardTT001", string: "This is a test", plexus: { ":kids": true, ":h": 260 }, children: testTree() },
  { uid: "cardSR001", string: "test" },
];
const mount = (opts = {}) => mountWith({ cards: userCards(), ...opts });
const base = { pointerId: 1, isPrimary: true, pointerType: "mouse", button: 0 };
const ports = (f) => [...f.view.root.querySelectorAll(".pxd-row-port")];
const hover = (f, node) => f.stub.dispatch(node, "pointermove", { ...base, buttons: 0, clientX: 100, clientY: 60 });
// The DOM stub has no child combinator: a row's first child is its line, and its first text is the line's.
const lineOf = (card, uid) => [...(card.querySelector(`[data-pxd-row=${uid}]`)?.children || [])].find((n) => n.classList?.contains("pxd-outline__line")) || null;
const textOf = (card, uid) => lineOf(card, uid)?.querySelector(".pxd-block__text") || null;
const adds = (f) => f.mutations.filter((m) => m[0] === "addEdge").map((m) => m[1]);

function drag(f, from, { x = 0, y = 60 } = {}) {
  f.stub.dispatch(from, "pointerdown", { ...base, buttons: 1, clientX: x, clientY: y });
  return {
    move: (mx, my) => f.stub.dispatch(f.stub.document, "pointermove", { ...base, buttons: 1, clientX: mx, clientY: my }),
    up: (mx, my) => f.stub.dispatch(f.stub.document, "pointerup", { ...base, buttons: 0, clientX: mx, clientY: my }),
  };
}

test("DOM: the zoomed card's port drags an arrow from the focused block; without the zoom, from the card", async () => {
  for (const zoomed of [true, false]) {
    const f = mount();
    try {
      await show(f);
      const card = f.view.root.querySelector("[data-uid=cardTT001]");
      const sr = f.view.root.querySelector("[data-uid=cardSR001]");
      if (zoomed) {
        f.view.focusInside("cardTT001", "kidZ00001");
        await show(f);
        assert.equal(card.classList.contains("pxd-item--focused"), true);
      }
      f.stub.document.elementsFromPoint = () => [sr];
      const g = drag(f, card.querySelector(".pxd-port"), { x: 260, y: 60 });
      g.move(500, 60);
      g.up(500, 60);
      await tick();
      const list = adds(f);
      assert.equal(list.length, 1);
      assert.equal(list[0].from, "cardTT001");
      assert.equal(list[0].to, "cardSR001");
      assert.equal(list[0].fromBlock, zoomed ? "kidZ00001" : undefined);
    } finally {
      f.view.dispose();
      f.restore();
    }
  }
});

test("DOM: an arrow dropped on a zoomed card's body ends on the focused block, on a grandchild row on that row, and the crumb is not a block", async () => {
  const cases = [
    { name: "body", pick: (card) => card.querySelector(".pxd-item__body"), toBlock: "kidZ00001", lit: (card) => card.querySelector(".pxd-outline--zoomed") },
    { name: "grandchild", pick: (card) => textOf(card, "kidX00001"), toBlock: "kidX00001", lit: (card) => card.querySelector("[data-pxd-row=kidX00001]") },
    { name: "crumb", pick: (card) => card.querySelector(".pxd-focus__crumb button"), toBlock: undefined, lit: () => null },
  ];
  for (const c of cases) {
    const f = mount();
    try {
      await show(f);
      const card = f.view.root.querySelector("[data-uid=cardTT001]");
      f.view.focusInside("cardTT001", "kidZ00001");
      await show(f);
      const node = c.pick(card);
      assert.ok(node, `${c.name}: the element exists`);
      f.stub.document.elementsFromPoint = () => [node, card];
      const g = drag(f, f.view.root.querySelector("[data-uid=cardSR001] .pxd-port"), { x: 660, y: 60 });
      g.move(500, 60);
      g.move(100, 62);
      const lit = c.lit(card);
      if (lit) assert.equal(lit.classList.contains("pxd-row--target"), true, `${c.name}: the target lights up`);
      else assert.equal(card.querySelectorAll(".pxd-row--target").length, 0, `${c.name}: nothing lights up`);
      g.up(100, 62);
      await tick();
      const list = adds(f);
      assert.equal(list.length, 1, c.name);
      assert.equal(list[0].from, "cardSR001");
      assert.equal(list[0].to, "cardTT001");
      assert.equal(list[0].toBlock, c.toBlock, c.name);
      assert.equal(card.querySelectorAll(".pxd-row--target").length, 0, `${c.name}: the highlight clears`);
    } finally {
      f.view.dispose();
      f.restore();
    }
  }
});

test("DOM: one row dot, none at rest, reused across rows, gone on leave, on the card's own text and on the zoomed block itself", async () => {
  const f = mount();
  try {
    await show(f);
    const card = f.view.root.querySelector("[data-uid=cardTT001]");
    assert.equal(ports(f).length, 0, "no dot at rest");
    hover(f, textOf(card, "kidT00001"));
    assert.equal(ports(f).length, 1);
    const dot = ports(f)[0];
    assert.equal(dot.parentElement, lineOf(card, "kidT00001"));
    assert.equal(dot.getAttribute("data-pxd-row-port"), "kidT00001");
    assert.equal(dot.dataset.uid, "cardTT001");
    assert.equal(dot.getAttribute("aria-label"), "Connect from block");
    hover(f, textOf(card, "kidZ00001"));
    assert.equal(ports(f).length, 1);
    assert.equal(ports(f)[0], dot, "the same node moves");
    assert.equal(dot.parentElement, lineOf(card, "kidZ00001"));
    assert.equal(dot.dataset.row, "kidZ00001");
    hover(f, dot);
    assert.equal(dot.parentElement, lineOf(card, "kidZ00001"), "hovering the dot keeps it");
    hover(f, card.querySelector(".pxd-item__string") || card);
    assert.equal(ports(f).length, 0, "the card's own text has no dot");
    hover(f, textOf(card, "kidX00001"));
    assert.equal(ports(f).length, 1);
    f.stub.dispatch(f.view.root, "pointerleave", { ...base, buttons: 0 });
    assert.equal(ports(f).length, 0, "leaving the board drops it");
    hover(f, textOf(card, "kidX00001"));
    assert.equal(ports(f).length, 1, "the same element shows it again after a leave");
    f.stub.dispatch(textOf(card, "kidD00001"), "pointermove", { ...base, buttons: 1, clientX: 100, clientY: 60 });
    assert.equal(ports(f)[0].dataset.row, "kidX00001", "a held button moves nothing");

    f.view.focusInside("cardTT001", "kidZ00001");
    await show(f);
    hover(f, textOf(card, "kidZ00001"));
    assert.equal(ports(f).length, 0, "the zoomed block's own row has no dot (the card ports already connect from it)");
    hover(f, textOf(card, "kidX00001"));
    assert.equal(ports(f).length, 1, "its grandchildren do");
    assert.equal(ports(f)[0], dot);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("DOM: the row dot leaves on edit, on the overview zoom and on dispose", async () => {
  const rendered = [];
  const f = mount({ host: editorHost(rendered) });
  let disposed = false;
  try {
    await show(f);
    const card = f.view.root.querySelector("[data-uid=cardTT001]");
    hover(f, textOf(card, "kidT00001"));
    assert.equal(ports(f).length, 1);
    f.stub.dispatch(textOf(card, "kidT00001"), "dblclick", { clientX: 60, clientY: 80 });
    await settleEdit(f.stub);
    assert.equal(card.classList.contains("pxd-item--editing"), true);
    assert.equal(ports(f).length, 0, "edit drops the dot");
    f.stub.dispatch(f.stub.window, "keydown", { key: "Escape" });
    await settleEdit(f.stub);
    await show(f);
    assert.equal(card.classList.contains("pxd-item--editing"), false);

    hover(f, textOf(card, "kidZ00001"));
    assert.equal(ports(f).length, 1);
    f.view.showAt({ x: 0, y: 0, zoom: 0.05 });
    await show(f);
    assert.notEqual(f.view.root.getAttribute("data-pxd-lod"), "detail");
    assert.equal(ports(f).length, 0, "the overview drops the dot");
    hover(f, card);
    assert.equal(ports(f).length, 0, "and shows none while zoomed out");
    f.view.showAt({ x: 0, y: 0, zoom: 1 });
    await show(f);

    hover(f, textOf(card, "kidZ00001"));
    assert.equal(ports(f).length, 1);
    const dot = ports(f)[0];
    f.view.dispose();
    disposed = true;
    assert.equal(dot.isConnected, false, "dispose drops the dot");
  } finally {
    if (!disposed) f.view.dispose();
    f.restore();
  }
});

test("DOM: dragging the row dot connects from that block and the dot hides for the drag", async () => {
  const f = mount();
  try {
    await show(f);
    const card = f.view.root.querySelector("[data-uid=cardTT001]");
    const sr = f.view.root.querySelector("[data-uid=cardSR001]");
    hover(f, textOf(card, "kidZ00001"));
    const dot = ports(f)[0];
    assert.ok(dot);
    f.stub.document.elementsFromPoint = () => [sr];
    const g = drag(f, dot, { x: 255, y: 60 });
    assert.equal(f.view.controller.gestureKind(), "connect");
    assert.equal(ports(f).length, 0, "the dot leaves while the arrow is drawn");
    g.move(500, 60);
    hover(f, textOf(card, "kidX00001"));
    assert.equal(ports(f).length, 0, "no dot while the gesture runs");
    g.up(500, 60);
    await tick();
    const list = adds(f);
    assert.equal(list.length, 1);
    assert.equal(list[0].from, "cardTT001");
    assert.equal(list[0].fromBlock, "kidZ00001");
    assert.equal(list[0].to, "cardSR001");
    assert.equal(f.mutations.filter((m) => m[0] === "setString" || m[0] === "commitMove").length, 0, "no edit, no move");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("DOM: right-click a child row → Connect from this block → click a card: one arrow from that block; Escape cancels", async () => {
  for (const finish of ["click", "escape"]) {
    const f = mount();
    try {
      await show(f);
      const card = f.view.root.querySelector("[data-uid=cardTT001]");
      const sr = f.view.root.querySelector("[data-uid=cardSR001]");
      f.stub.dispatch(textOf(card, "kidX00001"), "contextmenu", { button: 2, clientX: 100, clientY: 60 });
      const row = [...f.view.root.querySelectorAll(".pxd-menu__item")].find((node) => node.dataset.id === "connect-from-row");
      assert.ok(row, "the menu has Connect from this block");
      assert.match(row.textContent, /Connect from this block/);
      realClick(f.stub, row);
      assert.equal(f.view.controller.gestureKind(), "connect", "a sticky arrow starts");
      const hint = f.view.root.querySelector(".pxd-connect-hint");
      assert.match(hint?.textContent || "", /Esc to cancel/);
      f.stub.document.elementsFromPoint = () => [sr];
      f.stub.dispatch(f.stub.document, "pointermove", { ...base, buttons: 0, clientX: 480, clientY: 50 });
      assert.equal(f.view.controller.gestureKind(), "connect");
      assert.match(f.view.root.querySelector(".pxd-connect-hint")?.textContent || "", /Esc to cancel/, "the hint stays while aiming");
      if (finish === "click") {
        f.stub.dispatch(sr, "pointerdown", { ...base, buttons: 1, clientX: 500, clientY: 60 });
        f.stub.dispatch(f.stub.document, "pointerup", { ...base, buttons: 0, clientX: 500, clientY: 60 });
        await tick();
        const list = adds(f);
        assert.equal(list.length, 1);
        assert.equal(list[0].from, "cardTT001");
        assert.equal(list[0].fromBlock, "kidX00001");
        assert.equal(list[0].to, "cardSR001");
      } else {
        f.stub.dispatch(f.stub.window, "keydown", { key: "Escape" });
        await tick();
        assert.equal(adds(f).length, 0, "Escape writes no arrow");
        assert.equal(f.mutations.filter((m) => m[0] === "createCard").length, 0);
      }
      assert.equal(f.view.controller.gestureKind(), null);
      assert.equal(f.view.root.querySelector(".pxd-connect-hint"), null, "the hint is gone");
    } finally {
      f.view.dispose();
      f.restore();
    }
  }
});

test("DOM: Escape during a menu arrow from a zoomed card's grandchild cancels the arrow and keeps the zoom", async () => {
  const f = mount();
  try {
    await show(f);
    const card = f.view.root.querySelector("[data-uid=cardTT001]");
    f.view.focusInside("cardTT001", "kidZ00001");
    await show(f);
    f.stub.dispatch(textOf(card, "kidX00001"), "contextmenu", { button: 2, clientX: 100, clientY: 60 });
    const row = [...f.view.root.querySelectorAll(".pxd-menu__item")].find((node) => node.dataset.id === "connect-from-row");
    assert.ok(row);
    realClick(f.stub, row);
    assert.equal(f.view.controller.gestureKind(), "connect");
    f.stub.dispatch(f.stub.window, "keydown", { key: "Escape" });
    await show(f);
    assert.equal(f.view.controller.gestureKind(), null, "the arrow is cancelled");
    assert.equal(card.querySelector(".pxd-focus__crumb") != null, true, "the card stays zoomed in");
    assert.equal(card.querySelector("[data-pxd-row=kidZ00001]")?.classList.contains("pxd-outline--zoomed"), true);
    assert.equal(adds(f).length, 0);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("DOM: endpoint picker re-anchoring moves the selected row highlight and Whole card clears it", async () => {
  const f = mount();
  try {
    const edgeUid = "edgeEP001";
    const edge = { uid: edgeUid, from: "cardTT001", to: "cardSR001", fromBlock: "kidX00001", dir: "one" };
    f.session.board.edges.set(edgeUid, edge);
    f.session.updateEdge = (uid, patch) => {
      f.mutations.push(["updateEdge", uid, patch]);
      const cur = f.session.board.edges.get(uid);
      if (cur) {
        if ("fromBlock" in patch) { if (patch.fromBlock) cur.fromBlock = patch.fromBlock; else delete cur.fromBlock; }
        if ("toBlock" in patch) { if (patch.toBlock) cur.toBlock = patch.toBlock; else delete cur.toBlock; }
      }
      f.session.listeners.change?.({ board: f.session.board, rects: f.session.rects, dirty: [uid] });
      return Promise.resolve();
    };
    await show(f);
    const card = f.view.root.querySelector("[data-uid=cardTT001]");
    f.view.controller.selectEdge(edgeUid);
    await show(f);
    assert.equal(lineOf(card, "kidX00001")?.classList.contains("pxd-row--target"), true, "initial anchored row is highlighted");
    const fromBtn = f.view.root.querySelector(".pxd-ctx__end-from");
    assert.ok(fromBtn);
    fromBtn.click();
    await show(f);
    const pickZ = [...f.view.root.querySelectorAll(".pxd-ep__row")].find((r) => r.dataset.uid === "kidZ00001");
    assert.ok(pickZ);
    pickZ.click();
    await show(f);
    assert.equal(lineOf(card, "kidX00001")?.classList.contains("pxd-row--target"), false, "old anchored row highlight cleared");
    assert.equal(lineOf(card, "kidZ00001")?.classList.contains("pxd-row--target"), true, "new anchored row highlighted");
    f.view.root.querySelector(".pxd-ctx__end-from").click();
    await show(f);
    f.view.root.querySelector(".pxd-ep__row--root").click();
    await show(f);
    assert.equal(lineOf(card, "kidZ00001")?.classList.contains("pxd-row--target"), false, "Whole card clears row highlight");
  } finally {
    f.view.dispose();
    f.restore();
  }
});
