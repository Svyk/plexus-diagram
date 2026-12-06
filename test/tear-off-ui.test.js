// WS-D: tear-off UI. Bullet drag (Move / ((ref)) with a live Alt flip), highlight drag-out off a resting card, the
// Highlight / Extract card pill over a selection in an editing card, and the card menu items.
import assert from "node:assert/strict";
import test from "node:test";

import { buildMenu } from "../src/view/menu-model.js";
import { DRAG_THRESHOLD_PX, createTearOff, highlightColorIn } from "../src/view/tear-off.js";
import { blockUidOfInput } from "../src/view/cards.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { crumbLabels, mount as mountBoard, realClick, show, tick } from "./fixtures/ux4-b.js";

const flush = () => new Promise((r) => setTimeout(r, 0));
const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top });

// A bare root (800 x 600 in the stub) holding one resting card at (100, 100) 200 x 150 with a row and a bullet.
function setup(opts = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const root = doc.createElement("div");
  root.className = "pxd-root";
  doc.body.append(root);
  const card = doc.createElement("div");
  card.className = "pxd-item";
  card.setAttribute("data-uid", opts.cardUid || "card00001");
  card._rect = rect(100, 100, 200, 150);
  root.append(card);
  const body = doc.createElement("div");
  body.className = "pxd-item__body";
  card.append(body);
  const row = doc.createElement("div");
  row.className = "pxd-block pxd-outline";
  row.setAttribute("data-pxd-row", "row000001");
  body.append(row);
  const bullet = doc.createElement("button");
  bullet.className = "pxd-outline__bullet";
  bullet._rect = rect(110, 120, 16, 20);
  row.append(bullet);
  const text = doc.createElement("div");
  text.className = "pxd-block__text";
  row.append(text);
  const calls = { tear: [], extract: [], select: [], toast: [], tap: [], drag: [] };
  const session = {
    tearOffBlock(o) { calls.tear.push(o); return Promise.resolve({ cardUid: "newcard01", edgeUid: "edge00001", mode: o.mode }); },
    extractPassages(o) { calls.extract.push(o); return Promise.resolve({ cards: (o.passages || []).map((_, i) => ({ cardUid: `xcard000${i}` })), count: o.passages.length }); },
  };
  let editing = opts.editing ?? null;
  const ctl = createTearOff({
    doc,
    root,
    session,
    host: opts.host || { blockString: () => null },
    viewport: () => opts.vp || { x: 0, y: 0, zoom: 1 },
    blockedRects: () => opts.blocked || [],
    select: (ids) => calls.select.push(ids),
    toast: (m, undo) => calls.toast.push([m, undo]),
    editingUid: () => editing,
    itemOf: (uid) => (opts.items || {})[uid] || null,
    onTap: (down, up) => calls.tap.push([down, up]),
    onDragChange: (on) => calls.drag.push(on),
    isViewOnly: () => opts.viewOnly === true,
  });
  const fire = (target, type, init = {}) => stub.dispatch(target, type, { pointerId: 1, button: 0, ...init });
  return { stub, restore, doc, root, card, body, row, bullet, text, calls, ctl, fire, setEditing: (u) => { editing = u; } };
}

const press = (f, x = 118, y = 130, extra = {}) => {
  const ev = f.fire(f.bullet, "pointerdown", { clientX: x, clientY: y, ...extra });
  f.ctl.bulletDown(ev, { cardUid: "card00001", rowUid: "row000001", cardKind: extra.cardKind || "note", text: "Alpha row", bulletEl: f.bullet });
  return ev;
};
const move = (f, x, y, extra = {}) => f.fire(f.doc, "pointermove", { clientX: x, clientY: y, buttons: 1, ...extra });
const up = (f, x, y, extra = {}) => f.fire(f.doc, "pointerup", { clientX: x, clientY: y, ...extra });
const ghost = (f) => f.root.querySelector(".pxd-tear-ghost");
const badgeText = (f) => ghost(f)?.querySelector(".pxd-tear-ghost__mode")?.textContent;

// ---- bullet tear-off

test("bullet: a press that moves no more than 6px is a click, with no ghost and no write", async () => {
  const f = setup();
  try {
    assert.equal(DRAG_THRESHOLD_PX, 6);
    press(f);
    move(f, 122, 134);
    assert.equal(ghost(f), null);
    up(f, 122, 134);
    await flush();
    assert.equal(f.calls.tear.length, 0);
    assert.equal(f.ctl.clickSuppressed(), false, "the bullet click still focuses the row");
    assert.equal(f.ctl.dragging(), false);
  } finally { f.ctl.dispose(); f.restore(); }
});

test("bullet: past 6px a ghost and tether follow the pointer; a note card defaults to Move, a page card to ((ref))", async () => {
  const f = setup();
  try {
    press(f);
    move(f, 140, 160);
    assert.ok(ghost(f), "ghost is up");
    assert.ok(f.root.querySelector(".pxd-tear-tether"), "tether is up");
    assert.ok(f.root.querySelector(".pxd-tear-tether line"), "tether has its line");
    assert.equal(badgeText(f), "Move");
    assert.equal(f.ctl.dragging(), true);
    assert.deepEqual(f.calls.drag, [true]);
    assert.match(ghost(f).style.transform, /translate3d\(126px, 146px, 0\)/);
    assert.equal(ghost(f).querySelector(".pxd-tear-ghost__text").textContent, "Alpha row");
    f.fire(f.doc, "keydown", { key: "Escape" });
    assert.equal(ghost(f), null);
    assert.deepEqual(f.calls.drag, [true, false]);

    press(f, 118, 130, { cardKind: "page" });
    move(f, 160, 170);
    assert.equal(badgeText(f), "((ref))");
    assert.ok(ghost(f).querySelector(".pxd-tear-ghost__badge--ref"));
    f.fire(f.doc, "keydown", { key: "Escape" });
  } finally { f.ctl.dispose(); f.restore(); }
});

test("bullet: Alt held or released mid-drag flips the mode badge live", async () => {
  const f = setup();
  try {
    press(f);
    move(f, 150, 150);
    assert.equal(badgeText(f), "Move");
    f.fire(f.doc, "keydown", { key: "Alt", altKey: true });
    assert.equal(badgeText(f), "((ref))");
    f.fire(f.doc, "keyup", { key: "Alt", altKey: false });
    assert.equal(badgeText(f), "Move");
    move(f, 160, 160, { altKey: true });
    assert.equal(badgeText(f), "((ref))");
    up(f, 500, 400, { altKey: true });
    await flush();
    assert.equal(f.calls.tear.length, 1);
    assert.equal(f.calls.tear[0].mode, "ref");
    assert.deepEqual(f.calls.toast, [["Torn off as ((ref))", true]]);
  } finally { f.ctl.dispose(); f.restore(); }
});

test("bullet: a drop on empty board calls tearOffBlock at the ghost's world position and selects the new card", async () => {
  const f = setup({ vp: { x: 50, y: 20, zoom: 2 } });
  try {
    press(f);
    move(f, 300, 300);
    up(f, 514, 414);
    await flush();
    assert.equal(f.calls.tear.length, 1);
    const o = f.calls.tear[0];
    assert.equal(o.sourceCardUid, "card00001");
    assert.equal(o.blockUid, "row000001");
    assert.equal(o.mode, "move");
    assert.equal(o.blockText, "Alpha row");
    // ghost top-left is (500, 400); world = ((500 - 50) / 2, (400 - 20) / 2)
    assert.equal(o.x, 225);
    assert.equal(o.y, 190);
    assert.deepEqual(f.calls.select, [["newcard01"]]);
    assert.deepEqual(f.calls.toast, [["Torn off block", true]]);
    assert.equal(ghost(f), null, "ghost removed");
    assert.equal(f.root.querySelector(".pxd-tear-tether"), null, "tether removed");
    assert.equal(f.ctl.clickSuppressed(), true, "the click that ends the drag does not focus the row");
    assert.equal(f.ctl.clickSuppressed(), false, "only once");
  } finally { f.ctl.dispose(); f.restore(); }
});

test("bullet: a drop back on the source card, on chrome, outside the board, or Escape writes nothing", async () => {
  const f = setup({ blocked: [rect(700, 0, 100, 600)] });
  try {
    press(f);
    move(f, 200, 200);
    assert.equal(ghost(f).classList.contains("pxd-tear-ghost--cancel"), true, "over its own card the ghost is dimmed");
    up(f, 200, 200);
    press(f);
    move(f, 750, 300);
    assert.equal(ghost(f).classList.contains("pxd-tear-ghost--cancel"), true, "over chrome");
    up(f, 750, 300);
    press(f);
    move(f, 900, 300);
    up(f, 900, 300);
    press(f);
    move(f, 400, 400);
    assert.equal(ghost(f).classList.contains("pxd-tear-ghost--cancel"), false);
    f.fire(f.doc, "keydown", { key: "Escape" });
    up(f, 400, 400);
    await flush();
    assert.equal(f.calls.tear.length, 0);
    assert.equal(ghost(f), null);
  } finally { f.ctl.dispose(); f.restore(); }
});

test("bullet: no drag while that card is editing, in view-only, or with a modifier", async () => {
  const f = setup({ editing: "card00001" });
  try {
    press(f);
    move(f, 300, 300);
    assert.equal(ghost(f), null);
    up(f, 300, 300);
    f.setEditing(null);
    press(f, 118, 130, { shiftKey: true });
    move(f, 300, 300);
    assert.equal(ghost(f), null);
    up(f, 300, 300);
    await flush();
    assert.equal(f.calls.tear.length, 0);
  } finally { f.ctl.dispose(); f.restore(); }
  const g = setup({ viewOnly: true });
  try {
    press(g);
    move(g, 300, 300);
    assert.equal(ghost(g), null);
  } finally { g.ctl.dispose(); g.restore(); }
});

// ---- highlight drag-out

function addHighlight(f, text, { tag = null, inRow = true } = {}) {
  const parent = inRow ? f.text : f.body;
  if (tag) {
    const t = f.doc.createElement("span");
    t.className = "rm-page-ref rm-page-ref--tag";
    t.setAttribute("data-tag", `c:${tag}`);
    parent.append(t);
  }
  const hl = f.doc.createElement("span");
  hl.className = "rm-highlight";
  hl.textContent = text;
  parent.append(hl);
  return hl;
}

test("highlightColorIn picks the Color Highlighter colour of the matching occurrence", () => {
  const raw = "a ^^same^^ b #c:blue ^^same^^ c #[[c:fuchsia]] ^^other^^";
  assert.equal(highlightColorIn(raw, "same", 0), "yellow");
  assert.equal(highlightColorIn(raw, "same", 1), "blue");
  assert.equal(highlightColorIn(raw, "other", 0), "fuchsia");
  assert.equal(highlightColorIn(raw, "missing", 0), null);
});

test("highlight: dragging a passage off a resting card extracts it with its colour from the raw string", async () => {
  const raw = "intro ^^first^^ and #c:blue ^^second^^ then #c:fuchsia ^^third^^";
  const f = setup({ host: { blockString: (u) => (u === "row000001" ? raw : null) } });
  try {
    addHighlight(f, "first");
    const second = addHighlight(f, "second", { tag: "blue" });
    const third = addHighlight(f, "third", { tag: "fuchsia" });
    for (const [el, color] of [[second, "blue"], [third, "fuchsia"]]) {
      const down = f.fire(el, "pointerdown", { clientX: 150, clientY: 130 });
      assert.equal(f.ctl.highlightDown(down), true);
      assert.equal(f.ctl.ownsPress(down), true);
      assert.equal(down.defaultPrevented, true);
      move(f, 170, 150);
      assert.equal(ghost(f).getAttribute("data-color"), color);
      assert.equal(badgeText(f), "Extract highlight");
      assert.ok(f.root.querySelector(".pxd-tear-tether"));
      up(f, 514, 314);
      await flush();
    }
    assert.equal(f.calls.extract.length, 2);
    const [a, b] = f.calls.extract;
    assert.equal(a.sourceCardUid, "card00001");
    assert.equal(a.sourceBlockUid, "row000001");
    assert.deepEqual(a.passages, [{ text: "second", color: "blue", x: 500, y: 300, sourceBlockUid: "row000001" }]);
    assert.equal(b.passages[0].color, "fuchsia");
    assert.deepEqual(f.calls.select, [["xcard0000"], ["xcard0000"]]);
    assert.deepEqual(f.calls.toast[0], ["Extracted highlight", true]);
  } finally { f.ctl.dispose(); f.restore(); }
});

test("highlight: native ^^...^^ is yellow; with no raw string the tag span before it gives the colour", async () => {
  const f = setup();
  try {
    const plain = addHighlight(f, "plain");
    let down = f.fire(plain, "pointerdown", { clientX: 150, clientY: 130 });
    f.ctl.highlightDown(down);
    move(f, 400, 400);
    up(f, 400, 400);
    const tagged = addHighlight(f, "tagged", { tag: "green" });
    down = f.fire(tagged, "pointerdown", { clientX: 150, clientY: 130 });
    f.ctl.highlightDown(down);
    move(f, 400, 400);
    up(f, 400, 400);
    await flush();
    assert.deepEqual(f.calls.extract.map((o) => o.passages[0].color), ["yellow", "green"]);
  } finally { f.ctl.dispose(); f.restore(); }
});

test("highlight: a stationary press is handed back as a tap and extracts nothing", async () => {
  const f = setup();
  try {
    const hl = addHighlight(f, "still");
    const down = f.fire(hl, "pointerdown", { clientX: 150, clientY: 130 });
    assert.equal(f.ctl.highlightDown(down), true);
    move(f, 153, 133);
    const u = up(f, 153, 133);
    await flush();
    assert.equal(f.calls.extract.length, 0);
    assert.equal(f.calls.tap.length, 1);
    assert.equal(f.calls.tap[0][0], down);
    assert.equal(f.calls.tap[0][1], u);
    assert.equal(ghost(f), null);
  } finally { f.ctl.dispose(); f.restore(); }
});

test("highlight: a press on a link inside a highlight, on an editing card, or with Shift is not taken", () => {
  const f = setup();
  try {
    const hl = addHighlight(f, "with link");
    const link = f.doc.createElement("span");
    link.className = "rm-page-ref";
    hl.append(link);
    assert.equal(f.ctl.highlightDown(f.fire(link, "pointerdown", {})), false);
    assert.equal(f.ctl.highlightDown(f.fire(hl, "pointerdown", { shiftKey: true })), false);
    f.card.classList.add("pxd-item--editing");
    assert.equal(f.ctl.highlightDown(f.fire(hl, "pointerdown", {})), false);
  } finally { f.ctl.dispose(); f.restore(); }
});

// ---- selection pill

function editingTextarea(f, value, { id = "block-input-WIN1-body-outline-page0001-blk-ab_12" } = {}) {
  f.card.classList.add("pxd-item--editing");
  f.setEditing("card00001");
  f.ctl.editChanged("card00001");
  const ta = f.doc.createElement("textarea");
  ta.id = id;
  ta.value = value;
  ta._rect = rect(120, 200, 160, 40);
  ta.selectionStart = 0;
  ta.selectionEnd = 0;
  const inputs = [];
  ta.addEventListener("input", () => inputs.push(ta.value));
  ta.setSelectionRange = (a, b) => { ta.selectionStart = a; ta.selectionEnd = b; };
  f.body.append(ta);
  ta.focus();
  return { ta, inputs };
}
const selectRange = (f, ta, a, b) => {
  ta.selectionStart = a;
  ta.selectionEnd = b;
  f.fire(ta, "keyup", { key: "Shift" });
};
const pillOf = (f) => f.root.querySelector(".pxd-extract-pill");
const dot = (f, color) => [...pillOf(f).querySelectorAll(".pxd-extract-pill__dot")].find((d) => d.getAttribute("data-color") === color);
const btn = (f, label) => [...pillOf(f).querySelectorAll(".pxd-extract-pill__btn")].find((b) => b.textContent === label);

test("pill: a selection in an editing card's textarea shows 7 colour dots, Highlight and Extract card", () => {
  const f = setup();
  try {
    const { ta } = editingTextarea(f, "the quick brown fox");
    selectRange(f, ta, 4, 9);
    const pill = pillOf(f);
    assert.ok(pill);
    assert.ok(pill.classList.contains("pxd-chrome"));
    assert.deepEqual([...pill.querySelectorAll(".pxd-extract-pill__dot")].map((d) => d.getAttribute("data-color")),
      ["yellow", "blue", "green", "orange", "red", "fuchsia", "teal"]);
    assert.ok(dot(f, "yellow").classList.contains("pxd-extract-pill__dot--on"));
    assert.ok(btn(f, "Highlight"));
    assert.ok(btn(f, "Extract card").classList.contains("pxd-extract-pill__btn--primary"));
    assert.equal(pill.querySelector(".pxd-iconbtn"), null, "no tooltip-registry buttons");
    for (const b of pill.querySelectorAll("button")) assert.equal(b.title, undefined, "no native titles");
    // Above the textarea (top 200 - 34 - 8), clamped inside the root.
    assert.equal(pill.style.top, "158px");
    assert.equal(pill.style.left, "120px");
  } finally { f.ctl.dispose(); f.restore(); }
});

test("pill: pointerdown and mousedown on its controls are prevented so the textarea keeps focus", () => {
  const f = setup();
  try {
    const { ta } = editingTextarea(f, "the quick brown fox");
    selectRange(f, ta, 4, 9);
    for (const node of [dot(f, "blue"), btn(f, "Highlight"), btn(f, "Extract card")]) {
      for (const type of ["pointerdown", "mousedown"]) {
        const ev = f.fire(node, type, {});
        assert.equal(ev.defaultPrevented, true, `${type} prevented`);
        assert.equal(ev.propagationStopped, true, `${type} stopped`);
      }
    }
    assert.equal(f.doc.activeElement, ta);
  } finally { f.ctl.dispose(); f.restore(); }
});

test("pill: a colour dot then Highlight wraps the selection in #c:<color> ^^...^^; yellow is native ^^...^^", () => {
  const f = setup();
  try {
    const { ta, inputs } = editingTextarea(f, "the quick brown fox");
    selectRange(f, ta, 4, 9);
    f.fire(dot(f, "blue"), "click", {});
    assert.ok(dot(f, "blue").classList.contains("pxd-extract-pill__dot--on"));
    f.fire(btn(f, "Highlight"), "click", {});
    assert.equal(ta.value, "the #c:blue ^^quick^^ brown fox");
    assert.deepEqual(inputs, ["the #c:blue ^^quick^^ brown fox"], "an input event tells Roam's editor");
    assert.equal(ta.selectionStart, ta.selectionEnd, "selection collapsed");
    assert.equal(pillOf(f), null, "pill hidden");

    const g = setup();
    try {
      const { ta: tb } = editingTextarea(g, "one two three");
      selectRange(g, tb, 4, 7);
      g.fire(dot(g, "yellow"), "click", {});
      g.fire(btn(g, "Highlight"), "click", {});
      assert.equal(tb.value, "one ^^two^^ three");
    } finally { g.ctl.dispose(); g.restore(); }
  } finally { f.ctl.dispose(); f.restore(); }
});

test("pill: a selection crossing a highlight edge cannot Highlight and says why", () => {
  const f = setup();
  try {
    const { ta } = editingTextarea(f, "aa ^^bb cc^^ dd");
    selectRange(f, ta, 0, 7);
    f.fire(btn(f, "Highlight"), "click", {});
    assert.equal(ta.value, "aa ^^bb cc^^ dd");
    assert.deepEqual(f.calls.toast, [["Select text without crossing an existing highlight", undefined]]);
  } finally { f.ctl.dispose(); f.restore(); }
});

test("pill: Extract card rewrites the block, updates the textarea and extracts with colour and source block", async () => {
  const f = setup({ host: { blockString: (u) => (u === "blk-ab_12" ? "x" : null) } });
  try {
    const { ta } = editingTextarea(f, "the quick brown fox");
    selectRange(f, ta, 10, 15);
    f.fire(dot(f, "green"), "click", {});
    f.fire(btn(f, "Extract card"), "click", {});
    await flush();
    assert.equal(f.calls.extract.length, 1);
    const o = f.calls.extract[0];
    assert.equal(o.sourceCardUid, "card00001");
    assert.equal(o.sourceBlockUid, "blk-ab_12", "a uid with a hyphen is resolved against the graph");
    assert.deepEqual(o.passages, [{
      text: "brown",
      color: "green",
      sourceBlockUid: "blk-ab_12",
      rewriteBlock: { uid: "blk-ab_12", nextString: "the quick #c:green ^^brown^^ fox" },
    }]);
    assert.equal(ta.value, "the quick #c:green ^^brown^^ fox", "the open textarea shows the markers at once");
    assert.equal(pillOf(f), null);
    assert.deepEqual(f.calls.toast, [["Extracted card", true]]);
  } finally { f.ctl.dispose(); f.restore(); }
});

test("pill: Extract card on a selection crossing a highlight edge still extracts, without rewriteBlock", async () => {
  const f = setup({ host: { blockString: () => null } });
  try {
    const { ta } = editingTextarea(f, "aa ^^bb cc^^ dd", { id: "block-input-WIN1-body-outline-page0001-blkAAAA01" });
    selectRange(f, ta, 0, 7);
    f.fire(btn(f, "Extract card"), "click", {});
    await flush();
    assert.equal(f.calls.extract.length, 1);
    const o = f.calls.extract[0];
    assert.equal(o.sourceBlockUid, "blkAAAA01");
    assert.deepEqual(o.passages, [{ text: "aa ^^bb", color: "yellow", sourceBlockUid: "blkAAAA01" }]);
    assert.equal(ta.value, "aa ^^bb cc^^ dd", "the block is not rewritten");
  } finally { f.ctl.dispose(); f.restore(); }
});

test("pill: a collapsed selection, Escape, scroll or the edit ending hides it", () => {
  const f = setup();
  try {
    const { ta } = editingTextarea(f, "the quick brown fox");
    selectRange(f, ta, 4, 9);
    assert.ok(pillOf(f));
    selectRange(f, ta, 6, 6);
    assert.equal(pillOf(f), null, "collapsed");
    selectRange(f, ta, 4, 9);
    f.fire(ta, "keydown", { key: "Escape" });
    assert.equal(pillOf(f), null, "Escape");
    selectRange(f, ta, 4, 9);
    f.fire(f.body, "scroll", {});
    assert.equal(pillOf(f), null, "scroll");
    selectRange(f, ta, 4, 9);
    f.ctl.editChanged(null);
    assert.equal(pillOf(f), null, "edit ended");
    selectRange(f, ta, 4, 9);
    f.ctl.dispose();
    assert.equal(pillOf(f), null, "dispose");
  } finally { f.ctl.dispose(); f.restore(); }
});

test("pill: whitespace-only selections and resting cards show nothing", () => {
  const f = setup();
  try {
    const { ta } = editingTextarea(f, "a    b");
    selectRange(f, ta, 1, 5);
    assert.equal(pillOf(f), null);
    f.card.classList.remove("pxd-item--editing");
    selectRange(f, ta, 0, 6);
    assert.equal(pillOf(f), null);
  } finally { f.ctl.dispose(); f.restore(); }
});

test("blockUidOfInput: known suffix first, then Roam's 9-character tail, then the fallback", () => {
  const ta = { id: "block-input-WIN1-body-outline-12-05-2026-ab-cdefgh" };
  assert.equal(blockUidOfInput(ta, { known: (u) => u === "ab-cdefgh" }), "ab-cdefgh");
  assert.equal(blockUidOfInput({ id: "block-input-WIN1-body-outline-page0001-abcdefghi" }), "abcdefghi");
  assert.equal(blockUidOfInput({ id: "something-else" }, { fallback: "card1" }), "card1");
});

// ---- menu model

test("menu: Extract highlights (N) shows only with highlights; tear-off items only for a child row", () => {
  const item = { uid: "card00001", type: "card", kind: "note" };
  const ids = (ctx) => buildMenu("card", { item, ...ctx }).map((r) => r.id);
  const labels = (ctx) => buildMenu("card", { item, ...ctx }).map((r) => r.label);
  assert.equal(ids({}).includes("extract-highlights"), false);
  assert.ok(labels({ highlightCount: 3 }).includes("Extract highlights (3)"));
  assert.equal(ids({ rowUid: "card00001", rowDefaultMode: "move" }).includes("tear-off-row"), false);
  assert.deepEqual(buildMenu("card", { item, rowUid: "row000001", rowDefaultMode: "move" }).filter((r) => r.id.startsWith("tear-off")).map((r) => r.label),
    ["Tear off block (Move)", "Tear off block as ((ref))"]);
  assert.deepEqual(buildMenu("card", { item, rowUid: "row000001", rowDefaultMode: "ref" }).filter((r) => r.id.startsWith("tear-off")).map((r) => r.label),
    ["Tear off block as ((ref))", "Move block out as card"]);
  const spread = ids({ canSpread: true, highlightCount: 1 });
  assert.equal(spread.indexOf("extract-highlights"), spread.indexOf("spread-children") + 1);
});

// ---- the mounted board view

const rowFor = (root, id) => [...root.querySelectorAll(".pxd-menu__item")].find((node) => node.getAttribute("data-id") === id);
const hlTree = () => [
  { ":block/uid": "kidA00001", ":block/string": "plain ^^one^^ and #c:blue ^^two^^", ":block/order": 0, ":block/children": [] },
  { ":block/uid": "kidB00001", ":block/string": "no marks", ":block/order": 1, ":block/children": [] },
];
function mountView({ string = "Card ^^own^^" } = {}) {
  const tear = [];
  const extract = [];
  const f = mountBoard({
    cards: [{ uid: "cardTT001", string, plexus: { ":kids": true, ":h": 260 }, children: hlTree() }],
    session: {
      tearOffBlock(o) { tear.push(o); return Promise.resolve({ cardUid: "torn00001", mode: o.mode }); },
      extractPassages(o) { extract.push(o); return Promise.resolve({ cards: o.passages.map((_, i) => ({ cardUid: `ext0000${i}` })), count: o.passages.length }); },
    },
    host: { blockString: (u) => ({ kidA00001: "plain ^^one^^ and #c:blue ^^two^^", kidB00001: "no marks" })[u] ?? null },
  });
  return { ...f, tear, extract };
}

test("view: a bullet click focuses the row; a bullet drag tears it off as Move and does not focus", async () => {
  const f = mountView();
  try {
    await show(f);
    const card = f.view.root.querySelector("[data-uid=cardTT001]");
    const bullet = () => card.querySelector("[data-pxd-row=kidB00001] .pxd-outline__bullet");
    assert.ok(bullet());
    realClick(f.stub, bullet());
    f.stub.flushFrames();
    assert.ok(crumbLabels(card).length > 0, "a plain click still focuses the row");
    assert.equal(f.tear.length, 0);

    // Back out of focus, then drag a bullet.
    f.stub.dispatch(f.stub.document, "keydown", { key: "Escape" });
    f.stub.flushFrames();
    const b = bullet() || card.querySelector(".pxd-outline__bullet");
    const base = { pointerId: 1, isPrimary: true, pointerType: "mouse", button: 0 };
    f.stub.dispatch(b, "pointerdown", { ...base, buttons: 1, clientX: 20, clientY: 40 });
    f.stub.dispatch(f.stub.document, "pointermove", { ...base, buttons: 1, clientX: 300, clientY: 300 });
    assert.ok(f.view.root.querySelector(".pxd-tear-ghost"), "ghost up");
    assert.equal(f.mutations.filter((m) => m[0] === "commitMove").length, 0, "the card does not move");
    f.stub.dispatch(f.stub.document, "pointerup", { ...base, buttons: 0, clientX: 514, clientY: 414 });
    const before = crumbLabels(card).join("|");
    f.stub.dispatch(b, "click", { ...base, buttons: 0, detail: 1 });
    await tick();
    assert.equal(f.tear.length, 1);
    assert.equal(f.tear[0].sourceCardUid, "cardTT001");
    assert.equal(f.tear[0].mode, "move");
    assert.equal(crumbLabels(card).join("|"), before, "the release did not focus the row");
    assert.equal(f.view.root.querySelector(".pxd-tear-ghost"), null);
  } finally { f.view.dispose(); f.restore(); }
});

test("view: right-click on a child row offers tear-off; on a highlighted card Extract highlights (N) extracts all", async () => {
  const f = mountView();
  try {
    await show(f);
    const card = f.view.root.querySelector("[data-uid=cardTT001]");
    const rowText = card.querySelector("[data-pxd-row=kidB00001] .pxd-block__text") || card.querySelector("[data-pxd-row=kidB00001]");
    f.stub.dispatch(rowText, "contextmenu", { button: 2, clientX: 40, clientY: 60 });
    assert.ok(rowFor(f.view.root, "extract-highlights"), "the card has highlights");
    assert.equal(rowFor(f.view.root, "extract-highlights").textContent.includes("Extract highlights (3)"), true);
    const tearRow = rowFor(f.view.root, "tear-off-row");
    assert.ok(tearRow);
    assert.ok(tearRow.textContent.includes("Tear off block (Move)"));
    tearRow.click();
    await tick();
    assert.equal(f.tear.length, 1);
    assert.equal(f.tear[0].blockUid, "kidB00001");
    assert.equal(f.tear[0].mode, "move");

    const header = card.querySelector(".pxd-item__body") || card;
    f.stub.dispatch(header, "contextmenu", { button: 2, clientX: 40, clientY: 20 });
    assert.equal(rowFor(f.view.root, "tear-off-row"), undefined, "no row, no tear-off items");
    rowFor(f.view.root, "extract-highlights").click();
    await tick();
    assert.equal(f.extract.length, 1);
    assert.equal(f.extract[0].sourceCardUid, "cardTT001");
    assert.deepEqual(f.extract[0].passages, [
      { text: "own", color: "yellow", sourceBlockUid: "cardTT001" },
      { text: "one", color: "yellow", sourceBlockUid: "kidA00001" },
      { text: "two", color: "blue", sourceBlockUid: "kidA00001" },
    ]);
  } finally { f.view.dispose(); f.restore(); }
});

test("view: a card without highlights has no Extract highlights item", async () => {
  const g = mountBoard({ cards: [{ uid: "cardNO001", string: "Nothing here" }] });
  try {
    await show(g);
    const card = g.view.root.querySelector("[data-uid=cardNO001]");
    g.stub.dispatch(card, "contextmenu", { button: 2, clientX: 40, clientY: 20 });
    assert.ok(rowFor(g.view.root, "send-to"), "the card menu is open");
    assert.equal(rowFor(g.view.root, "extract-highlights"), undefined);
  } finally { g.view.dispose(); g.restore(); }
});

// renderString that draws ^^x^^ as Roam's .rm-highlight span.
function highlightHost(raw) {
  return {
    blockString: (u) => (u === "cardHL001" ? raw : null),
    renderString(el, string) {
      const doc = el.ownerDocument || globalThis.document;
      el.replaceChildren();
      const parts = String(string).split(/(\^\^[^^]+\^\^)/);
      for (const part of parts) {
        if (!part) continue;
        if (part.startsWith("^^") && part.endsWith("^^")) {
          const span = doc.createElement("span");
          span.className = "rm-highlight";
          span.textContent = part.slice(2, -2);
          el.append(span);
        } else el.append(doc.createTextNode(part));
      }
    },
  };
}

test("view: a tap on a highlight selects the card, a double-click edits it, a drag extracts the passage", async () => {
  const raw = "lead #c:teal ^^key passage^^ tail";
  const extract = [];
  const rendered = [];
  const f = mountBoard({
    cards: [{ uid: "cardHL001", string: raw }],
    session: { extractPassages(o) { extract.push(o); return Promise.resolve({ cards: [{ cardUid: "ext000001" }], count: 1 }); } },
    host: { ...highlightHost(raw), renderBlock(el, uid) { rendered.push(uid); } },
  });
  try {
    await show(f);
    const card = f.view.root.querySelector("[data-uid=cardHL001]");
    const hl = card.querySelector(".rm-highlight");
    assert.ok(hl, "the passage renders as .rm-highlight");
    realClick(f.stub, hl, { x: 60, y: 30 });
    f.stub.flushFrames();
    assert.equal(card.classList.contains("pxd-item--selected"), true, "a tap still selects the card");
    assert.equal(extract.length, 0);
    assert.equal(f.mutations.filter((m) => m[0] === "commitMove").length, 0);

    const base = { pointerId: 1, isPrimary: true, pointerType: "mouse", button: 0 };
    f.stub.dispatch(hl, "pointerdown", { ...base, buttons: 1, clientX: 60, clientY: 30 });
    f.stub.dispatch(f.stub.document, "pointermove", { ...base, buttons: 1, clientX: 400, clientY: 400 });
    const ghost = f.view.root.querySelector(".pxd-tear-ghost");
    assert.ok(ghost);
    assert.equal(ghost.getAttribute("data-color"), "teal");
    f.stub.dispatch(f.stub.document, "pointerup", { ...base, buttons: 0, clientX: 414, clientY: 414 });
    await tick();
    assert.equal(extract.length, 1);
    assert.equal(extract[0].sourceCardUid, "cardHL001");
    assert.equal(extract[0].sourceBlockUid, "cardHL001");
    assert.equal(extract[0].passages[0].text, "key passage");
    assert.equal(extract[0].passages[0].color, "teal");
    assert.equal(f.mutations.filter((m) => m[0] === "commitMove").length, 0, "the card itself did not move");

    f.stub.dispatch(hl, "dblclick", { clientX: 60, y: 30, clientY: 30 });
    await tick();
    f.stub.flushFrames();
    assert.equal(card.classList.contains("pxd-item--editing"), true, "double-click on a highlight still edits");
  } finally { f.view.dispose(); f.restore(); }
});

test("tear-off drag calls onDragChange(true) before blockedRects so transient card toolbars never block drops", async () => {
  const { document: doc } = createDomStub();
  const root = doc.createElement("div");
  root._rect = { left: 0, top: 0, width: 1000, height: 800, right: 1000, bottom: 800 };
  const card = doc.createElement("div");
  card.className = "pxd-item";
  card._rect = { left: 200, top: 200, width: 260, height: 160, right: 460, bottom: 360 };
  const bullet = doc.createElement("button");
  bullet.className = "pxd-outline__bullet";
  bullet._rect = { left: 210, top: 240, width: 16, height: 16, right: 226, bottom: 256 };
  card.append(bullet);
  root.append(card);
  doc.body.append(root);

  let ctxOpen = true;
  const order = [];
  const torn = [];
  const t = createTearOff({
    doc,
    root,
    session: { tearOffBlock(o) { torn.push(o); return Promise.resolve({ cardUid: "kid00001", mode: o.mode }); } },
    onDragChange(active) { order.push(`drag:${active}`); if (active) ctxOpen = false; },
    blockedRects() {
      order.push("blocked");
      return ctxOpen ? [{ left: 180, top: 120, width: 320, height: 50, right: 500, bottom: 170 }] : [];
    },
  });
  try {
    t.bulletDown({ button: 0, pointerId: 1, clientX: 218, clientY: 248 }, { cardUid: "c1", rowUid: "r1", cardKind: "note", text: "Bullet", bulletEl: bullet });
    doc.dispatchEvent({ type: "pointermove", pointerId: 1, clientX: 280, clientY: 145 });
    assert.deepEqual(order, ["drag:true", "blocked"], "transient chrome closes before blockedRects is read");
    assert.equal(root.querySelector(".pxd-tear-ghost").classList.contains("pxd-tear-ghost--cancel"), false);
    doc.dispatchEvent({ type: "pointerup", pointerId: 1, clientX: 280, clientY: 145 });
    await tick();
    assert.equal(torn.length, 1);
  } finally { t.dispose(); }
});
