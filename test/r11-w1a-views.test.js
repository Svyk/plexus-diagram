// R11 W1-A: Kanban and Table polish. An attribute option switched while the view is open repaints it at once with fresh
// reads; None is the last Kanban column; a Kanban drag selects no text. Made-up cards only.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { readFileSync } from "node:fs";
import { buildBoard } from "../src/model/board.js";
import { kanbanColumns } from "../src/model/kanban.js";
import { onAttrOptions, setAttrOptions } from "../src/model/attr-model.js";
import { mountKanban } from "../src/view/kanban-view.js";
import { mountTable } from "../src/view/table-view.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => setAttrOptions({ commaRefs: false, remoteProxies: false }));

const tick = () => new Promise((r) => setTimeout(r, 0));

function boardOf(cards) {
  return buildBoard({
    ":block/uid": "brd000001",
    ":block/string": "{{[[diagram]]}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": cards.map((c, i) => ({
      ":block/uid": c.uid,
      ":block/string": c.string,
      ":block/order": i,
      ":block/props": { ":plexus": { ":x": i * 300, ":y": 0, ":w": 200, ":h": 100 } },
    })),
  });
}

function pagesHost(pages) {
  const calls = { many: 0 };
  const host = {
    q: () => [],
    blockString: () => "",
    pageUid: (title) => `pg-${title}`,
    attrKidsMany(refs) {
      calls.many += 1;
      return new Map(refs.map((r) => [`t:${r.title}`, (pages[r.title] || []).map((k) => ({ ...k }))]));
    },
    forgetAttrKids() {},
    passThroughNames: () => new Set(),
    watchBlock: () => () => {},
    updateString() {},
    createBlock() {},
    group: async (fn) => fn(),
  };
  return { host, calls };
}

const tagPages = () => ({ Apollo: [{ uid: "ap1", string: "Tags:: [[alpha]], [[beta]]", kids: 0 }] });
const tagBoard = () => boardOf([{ uid: "pcard0001", string: "[[Apollo]]" }]);

function kanbanOn(board, host, field) {
  const stub = createDomStub({ width: 1400, height: 900 });
  const root = stub.document.createElement("div");
  stub.document.body.append(root);
  board.plexus = { ...(board.plexus || {}), kanban: field };
  const view = mountKanban({ doc: stub.document, root, host, getBoard: () => board });
  view.open();
  const columns = () => [...root.querySelectorAll(".pxd-kanban__column")].map((c) => c.getAttribute("data-column"));
  return { stub, root, view, columns };
}

test("W1-A 1: switching Commas between refs repaints an open Kanban at once, with a fresh read", () => {
  const g = pagesHost(tagPages());
  const k = kanbanOn(tagBoard(), g.host, "Tags");
  try {
    assert.deepEqual(k.columns(), ["[[alpha]], [[beta]]"], "off: one text value");
    const reads = g.calls.many;
    setAttrOptions({ commaRefs: true });
    assert.deepEqual(k.columns(), ["alpha"], "on: the first ref is the column, without reopening");
    assert.ok(k.root.querySelector(".pxd-kanban__more"), "and the second value shows as +1");
    assert.ok(g.calls.many > reads, "the card's entity was read again");
    setAttrOptions({ commaRefs: false });
    assert.deepEqual(k.columns(), ["[[alpha]], [[beta]]"], "and back");
  } finally { k.view.dispose(); }
});

test("W1-A 1: a closed or disposed Kanban and Table stop following the options", () => {
  const g = pagesHost(tagPages());
  const k = kanbanOn(tagBoard(), g.host, "Tags");
  k.view.close();
  const reads = g.calls.many;
  setAttrOptions({ commaRefs: true });
  assert.equal(g.calls.many, reads, "a closed Kanban reads nothing");
  k.view.dispose();
  let heard = 0;
  const off = onAttrOptions(() => { heard += 1; });
  setAttrOptions({ commaRefs: true });
  assert.equal(heard, 0, "setting the same value again is no change");
  setAttrOptions({ remoteProxies: true });
  assert.equal(heard, 1);
  off();
});

test("W1-A 1: switching Commas between refs repaints an open Table at once", () => {
  const g = pagesHost(tagPages());
  const stub = createDomStub({ width: 1400, height: 900 });
  const root = stub.document.createElement("div");
  stub.document.body.append(root);
  const board = tagBoard();
  const view = mountTable({ doc: stub.document, root, host: g.host, getBoard: () => board });
  try {
    view.open();
    const reads = g.calls.many;
    setAttrOptions({ commaRefs: true });
    assert.ok(g.calls.many > reads, "the Table read its rows again on the switch");
  } finally { view.dispose(); }
  const reads = g.calls.many;
  setAttrOptions({ commaRefs: false });
  assert.equal(g.calls.many, reads, "a disposed Table reads nothing");
});

test("W1-A 2: None (cards without the field) is the last column even when a later value appears after it", () => {
  const rows = [
    { uid: "a", attrs: [] },
    { uid: "b", attrs: [{ name: "Status", value: "Todo" }] },
    { uid: "c", attrs: [] },
    { uid: "d", attrs: [{ name: "Status", value: "Review" }] },
  ];
  const columns = kanbanColumns(rows, "Status");
  assert.deepEqual(columns.map((c) => c.name), ["Todo", "Review", ""]);
  assert.deepEqual(columns[2].cards.map((r) => r.uid), ["a", "c"]);
  assert.deepEqual(kanbanColumns([{ uid: "x", attrs: [{ name: "Status", value: "Todo" }] }], "Status").map((c) => c.name), ["Todo"]);
});

test("W1-A 3: a Kanban drag cancels the pointerdown default, holds no text selection, and still focuses the card", () => {
  const g = pagesHost({ Apollo: [{ uid: "ap1", string: "Status:: Todo", kids: 0 }] });
  const k = kanbanOn(boardOf([{ uid: "pcard0001", string: "[[Apollo]]" }]), g.host, "Status");
  try {
    const card = k.root.querySelector('[data-uid="pcard0001"]');
    const box = k.root.querySelector(".pxd-kanban");
    // The stub copies the init object, so each event records its preventDefault in a closure.
    const ev = (type, init = {}) => {
      const out = { prevented: false };
      out.init = { type, bubbles: true, button: 0, stopPropagation() {}, preventDefault() { out.prevented = true; }, ...init };
      return out;
    };
    const down = ev("pointerdown");
    card.dispatchEvent(down.init);
    assert.equal(down.prevented, true, "no selection starts at the card");
    assert.ok(box.classList.contains("pxd-kanban--dragging"));
    assert.equal(k.stub.document.activeElement, card, "the card is focused by hand, so [ and ] still move it");
    const select = ev("selectstart");
    box.dispatchEvent(select.init);
    assert.equal(select.prevented, true, "no selection starts anywhere in the view while a card is held");
    box.dispatchEvent({ type: "pointerup", bubbles: true, stopPropagation() {}, preventDefault() {} });
    assert.equal(box.classList.contains("pxd-kanban--dragging"), false);
    const after = ev("selectstart");
    box.dispatchEvent(after.init);
    assert.equal(after.prevented, false, "selection elsewhere works again after the drop");
    const right = ev("pointerdown", { button: 2 });
    card.dispatchEvent(right.init);
    assert.equal(right.prevented, false, "a right click is not a drag");
  } finally { k.view.dispose(); }
});

test("W1-A 3: the Kanban columns and a held card are not selectable (CSS)", () => {
  const css = readFileSync(new URL("../src/css/r10-views.css", import.meta.url), "utf8");
  assert.match(css, /\.pxd-root \.pxd-kanban__columns,\s*\.pxd-root \.pxd-kanban\.pxd-kanban--dragging \{[^}]*user-select: none/);
});

test("W1-A: a dropped card still moves after the drag changes (pointerup on the column)", async () => {
  const pages = { Apollo: [{ uid: "ap1", string: "Status:: Todo", kids: 0 }], Gemini: [{ uid: "ge1", string: "Status:: Done", kids: 0 }] };
  const g = pagesHost(pages);
  const writes = [];
  g.host.updateString = (uid, string) => { writes.push([uid, string]); };
  const k = kanbanOn(boardOf([{ uid: "pcard0001", string: "[[Apollo]]" }, { uid: "pcard0002", string: "[[Gemini]]" }]), g.host, "Status");
  try {
    const card = k.root.querySelector('[data-uid="pcard0001"]');
    card.dispatchEvent({ type: "pointerdown", bubbles: true, button: 0, stopPropagation() {}, preventDefault() {} });
    const done = [...k.root.querySelectorAll(".pxd-kanban__column")].find((c) => c.getAttribute("data-column") === "Done");
    done.dispatchEvent({ type: "pointerup", bubbles: true, stopPropagation() {}, preventDefault() {} });
    await tick();
    assert.deepEqual(writes, [["ap1", "Status:: Done"]]);
  } finally { k.view.dispose(); }
});
