// R8 LB-b: Not on this board hides results already on the board, from the On board marks (no query).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createPanel } from "../src/view/panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const timers = { later: () => () => {}, frame: () => () => {} };
const card = (title) => ({ string: `[[${title}]]`, text: title, kind: "page", label: "page" });

function setup({ onBoard = new Set(), saved = false, rows = ["Alpha", "Beta", "Gamma"] } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const store = { notOn: saved, saves: [] };
  let queries = 0;
  const on = {
    isOnBoard: (s) => onBoard.has(s),
    loadNotOnBoard: () => store.notOn,
    saveNotOnBoard: (v) => { store.notOn = v; store.saves.push(v); },
    addStack: (entries) => { store.added = entries.map((e) => e.string); return null; },
  };
  const host = { browse: () => { queries += 1; return { rows: rows.map(card), queries: [] }; } };
  const panel = createPanel({ doc: stub.document, root, host, timers, on });
  return { stub, restore, root, panel, store, onBoard, queries: () => queries };
}
const chip = (f) => f.root.querySelector(".pxd-panel__chip--noton");
const visibleTitles = (f) => f.root.querySelectorAll(".pxd-panel__list .pxd-panel__row--cell")
  .filter((r) => !(f.root.querySelector(".pxd-panel").classList.contains("pxd-panel--not-on") && r.classList.contains("pxd-panel__row--on")))
  .map((r) => r.dataset.string);
const footText = (f) => f.root.querySelector(".pxd-panel__libfoot-count").textContent;

test("LB-b: one chip apart from the type chips, off by default, pressed state and the panel class follow it", async (t) => {
  const f = setup({ onBoard: new Set(["[[Beta]]"]) });
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  const b = chip(f);
  assert.ok(b, "the chip exists");
  assert.equal(b.getAttribute("aria-label"), "Not on this board");
  assert.ok(f.root.querySelector(".pxd-panel__chips .pxd-panel__chip-sep"), "a separator sets it apart");
  assert.equal(b.getAttribute("aria-pressed"), "false");
  assert.deepEqual(visibleTitles(f), ["[[Alpha]]", "[[Beta]]", "[[Gamma]]"]);
  const before = f.queries();
  f.stub.dispatch(b, "click", { bubbles: true });
  assert.equal(b.getAttribute("aria-pressed"), "true");
  assert.ok(b.classList.contains("pxd-panel__chip--on"));
  assert.ok(f.root.querySelector(".pxd-panel").classList.contains("pxd-panel--not-on"));
  assert.deepEqual(visibleTitles(f), ["[[Alpha]]", "[[Gamma]]"]);
  assert.equal(f.queries(), before, "toggling asks Roam nothing");
  assert.deepEqual(f.store.saves, [true], "kept per device");
  assert.match(footText(f), /^2 results · 1 on this board hidden$/);
});

test("LB-b: the choice comes back on open; a card added to the board leaves the list at the next mark refresh", async (t) => {
  const f = setup({ saved: true, onBoard: new Set() });
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  assert.equal(chip(f).getAttribute("aria-pressed"), "true");
  assert.match(footText(f), /^3 results$/);
  f.onBoard.add("[[Gamma]]");
  f.panel.refreshMarks();
  assert.deepEqual(visibleTitles(f), ["[[Alpha]]", "[[Beta]]"]);
  assert.match(footText(f), /^2 results · 1 on this board hidden$/);
  f.onBoard.delete("[[Gamma]]");
  f.panel.refreshMarks();
  assert.deepEqual(visibleTitles(f), ["[[Alpha]]", "[[Beta]]", "[[Gamma]]"], "removed from the board, it is back");
});

test("LB-b: when every result is on the board the foot says the filter is why nothing shows", async (t) => {
  const f = setup({ saved: true, onBoard: new Set(["[[Alpha]]", "[[Beta]]", "[[Gamma]]"]) });
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  const foot = f.root.querySelector(".pxd-panel__libfoot");
  assert.notEqual(foot.style.display, "none", "the foot shows");
  assert.equal(footText(f), "All 3 results are on this board · Not on this board is on");
  assert.equal(f.root.querySelector(".pxd-panel__libfoot-add").style.display, "none", "nothing to add");
  const head = f.root.querySelector(".pxd-panel__list .pxd-panel__section-head");
  assert.ok(head?.classList.contains("pxd-panel__head--noton"), "the emptied heading hides with its rows");
  f.onBoard.delete("[[Beta]]");
  f.panel.refreshMarks();
  assert.equal(head.classList.contains("pxd-panel__head--noton"), false, "one row back, the heading is back");
  f.onBoard.add("[[Beta]]");
  f.onBoard.delete("[[Alpha]]");
  f.panel.refreshMarks();
  assert.equal(footText(f), "1 result · 2 on this board hidden");
});

test("LB-b: one hidden result alone reads as the only result", async (t) => {
  const f = setup({ saved: true, rows: ["Alpha"], onBoard: new Set(["[[Alpha]]"]) });
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  assert.equal(footText(f), "The only result is on this board · Not on this board is on");
});

test("LB-b: Down skips hidden rows; Add all leaves them out", async (t) => {
  const f = setup({ saved: true, onBoard: new Set(["[[Alpha]]"]) });
  t.after(f.restore);
  f.panel.open("search");
  await tick();
  const input = f.root.querySelector(".pxd-panel__input");
  f.stub.dispatch(input, "keydown", { key: "ArrowDown" });
  const active = f.root.querySelector(".pxd-panel__row--active");
  assert.equal(active?.dataset.string, "[[Beta]]", "the hidden first row is stepped over");
  f.stub.dispatch(input, "keydown", { key: "ArrowUp" });
  assert.equal(f.root.querySelector(".pxd-panel__row--active")?.dataset.string, "[[Beta]]", "nothing visible above");
  f.stub.dispatch(f.root.querySelector(".pxd-panel__libfoot-add"), "click", { bubbles: true });
  assert.deepEqual(f.store.added, ["[[Beta]]", "[[Gamma]]"], "Add all adds only what shows");
});

test("LB-b: the board view keeps the choice under its own key; the CSS hides only library and day-list rows", () => {
  const src = readFileSync(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  assert.match(src, /LIBRARY_NOT_ON_KEY = "plexus-diagram:library-not-on"/);
  assert.match(src, /loadNotOnBoard:/);
  const css = readFileSync(new URL("../src/css/r8-library.css", import.meta.url), "utf8");
  assert.match(css, /\.pxd-panel--not-on \.pxd-panel__pane--search \.pxd-panel__row--on/);
  assert.match(css, /\.pxd-panel--not-on \.pxd-lcal \.pxd-panel__row--on/);
  assert.match(css, /\.pxd-panel--not-on \.pxd-panel__pane--search \.pxd-panel__head--noton/);
});
