// R8 LA-f3: a row Not on this board hides (or a narrowing key, or a deleted board) is no longer picked or active: the
// foot counts only what shows, and Add adds only what shows. Made-up rows only.
import assert from "node:assert/strict";
import test from "node:test";

import { createPanel } from "../src/view/panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const timers = { later: () => () => {}, frame: () => () => {} };
const card = (title) => ({ string: `[[${title}]]`, text: title, kind: "page", label: "page" });

function setup({ onBoard = new Set() } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const store = { notOn: false, added: [] };
  const on = {
    isOnBoard: (s) => onBoard.has(s),
    loadNotOnBoard: () => store.notOn,
    saveNotOnBoard: (v) => { store.notOn = v; },
    addStack: (entries) => { store.added.push(entries.map((e) => e.string)); return null; },
  };
  const host = { browse: () => ({ rows: ["Alpha", "Beta", "Gamma"].map(card), queries: [] }) };
  const panel = createPanel({ doc: stub.document, root, host, timers, on });
  return { stub, restore, root, panel, store, onBoard };
}
const cell = (f, s) => f.root.querySelectorAll(".pxd-panel__row--cell").find((r) => r.dataset.string === s);
const chip = (f) => f.root.querySelector(".pxd-panel__chip--noton");
const footText = (f) => f.root.querySelector(".pxd-panel__libfoot-count").textContent;
const footAdd = (f) => f.root.querySelector(".pxd-panel__libfoot-add");

test("LA-f3: a picked on-board cell leaves the picks when Not on this board turns on; Add adds the one that shows", async (t) => {
  const f = setup({ onBoard: new Set(["[[Beta]]"]) });
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  f.stub.dispatch(cell(f, "[[Beta]]"), "click", { metaKey: true });
  f.stub.dispatch(cell(f, "[[Alpha]]"), "click", { metaKey: true });
  assert.match(footText(f), /^2 picked/);
  f.stub.dispatch(chip(f), "click", { bubbles: true });
  assert.match(footText(f), /^1 picked/, "the hidden cell is not counted");
  assert.equal(footAdd(f).textContent, "Add 1");
  assert.ok(!cell(f, "[[Beta]]").classList.contains("pxd-panel__row--picked"), "the hidden cell is not marked picked");
  f.stub.dispatch(footAdd(f), "click", { bubbles: true });
  assert.deepEqual(f.store.added, [["[[Alpha]]"]], "Add adds one card");
});

test("LA-f3: a picked cell that lands on the board while Not on this board is on leaves the stack", async (t) => {
  const f = setup();
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  f.stub.dispatch(chip(f), "click", { bubbles: true });
  f.stub.dispatch(cell(f, "[[Alpha]]"), "click", { metaKey: true });
  f.stub.dispatch(cell(f, "[[Gamma]]"), "click", { metaKey: true });
  assert.equal(footAdd(f).textContent, "Add 2");
  f.onBoard.add("[[Gamma]]");
  f.panel.refreshMarks();
  assert.equal(footAdd(f).textContent, "Add 1");
  assert.ok(!cell(f, "[[Gamma]]").classList.contains("pxd-panel__row--picked"));
  f.stub.dispatch(footAdd(f), "click", { bubbles: true });
  assert.deepEqual(f.store.added, [["[[Alpha]]"]]);
});
