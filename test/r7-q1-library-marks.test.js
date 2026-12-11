import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createPanel } from "../src/view/panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const timers = { later: () => () => {}, frame: () => () => {} };
const card = (title) => ({ string: `[[${title}]]`, text: title, kind: "page", label: "page" });

test("R7 Q1: refreshMarks puts the On board badge on a cell dropped onto the board and takes it off after a delete", async (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  t.after(restore);
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const onBoard = new Set();
  const panel = createPanel({ doc: stub.document, root, host: { browse: () => ({ rows: [card("Here"), card("Elsewhere")], queries: [] }) }, timers, on: { isOnBoard: (s) => onBoard.has(s) } });
  panel.open("search");
  await tick();
  const [here] = root.querySelectorAll(".pxd-panel__list .pxd-panel__row");
  const badge = () => here.querySelectorAll(".pxd-panel__row-on").length;
  assert.equal(badge(), 0);
  onBoard.add("[[Here]]");
  panel.refreshMarks();
  assert.equal(here.classList.contains("pxd-panel__row--on"), true);
  assert.equal(badge(), 1);
  assert.equal(here.querySelector(".pxd-panel__cell-add").getAttribute("aria-label"), "Add again");
  panel.refreshMarks();
  assert.equal(badge(), 1, "no second badge");
  onBoard.delete("[[Here]]");
  panel.refreshMarks();
  assert.equal(here.classList.contains("pxd-panel__row--on"), false);
  assert.equal(badge(), 0);
  assert.equal(here.querySelector(".pxd-panel__cell-add").getAttribute("aria-label"), "Add to board");
});

test("R7 Q1: the board repaints the open panel's marks when its items change, not only while Find runs", () => {
  const src = readFileSync(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  const line = src.split("\n").find((l) => l.includes("panel.refreshMarks("));
  assert.ok(line, "refreshMarks is called");
  // Item changes outside a gesture re-mark the open panel; structural changes (L2-f) re-mark even mid-gesture.
  assert.match(line, /\(itemsChanged && !gesturing\)/);
  assert.match(line, /dirty\.structural/);
  assert.match(line, /\) && panel\.isOpen\?\.\(\) === true\)\) panel\.refreshMarks\(\{ structural: /);
});
