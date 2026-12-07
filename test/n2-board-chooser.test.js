import assert from "node:assert/strict";
import test from "node:test";

import { pushRecent, readRecent, readVisited, VISITED_MAX, visitedKey } from "../src/atlas-shell.js";
import { createCardChips } from "../src/cardchips.js";
import { createHost } from "../src/host/roam.js";
import { agoText, orderBoardChoices } from "../src/model/board-choice.js";
import { createCardCache } from "../src/model/card-cache.js";
import { locateShowTarget, showPlacements } from "../src/model/deeplink.js";
import { markCurrentBoard } from "../src/model/info.js";
import { boardChooserOpen, closeBoardChooser, openBoardChooser } from "../src/view/board-chooser.js";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

const HOUR = 3600 * 1000;

test("N2: showPlacements lists every board, a placed card beats refs, and the single path is unchanged", () => {
  const rows = [
    { boardUid: "boardMMM", pageUid: "p2", cardUid: "cardB", refUids: ["srcBLOCK"], title: "Mid", pageTitle: "Lab" },
    { boardUid: "boardAAA", pageUid: "p1", cardUid: "cardA", refUids: ["srcBLOCK"], title: "Alpha", pageTitle: "Notes" },
    { boardUid: "boardAAA", pageUid: "p1", cardUid: "cardA", refUids: ["srcBLOCK"] },
  ];
  const list = showPlacements("srcBLOCK", rows);
  assert.deepEqual(list.map((r) => r.boardUid), ["boardAAA", "boardMMM"]);
  assert.equal(list[0].title, "Alpha");
  assert.equal(list[1].pageTitle, "Lab");
  assert.deepEqual(locateShowTarget("srcBLOCK", rows), { boardUid: "boardAAA", pageUid: "p1", cardUid: "cardA" });
  // A block placed itself on one board is not listed under the boards that only ref it.
  const self = [...rows, { boardUid: "boardZZZ", pageUid: "p3", cardUid: "srcBLOCK", refUids: [] }];
  assert.deepEqual(showPlacements("srcBLOCK", self).map((r) => r.boardUid), ["boardZZZ"]);
  assert.deepEqual(showPlacements("", rows), []);
  assert.deepEqual(showPlacements("other", rows), []);
});

test("N2: a card on a nested board is not listed again under its outer board", () => {
  const rows = [
    { boardUid: "outerAAA", pageUid: "p1", cardUid: "cardX", refUids: [] },
    { boardUid: "innerBBB", pageUid: "p1", cardUid: "cardX", refUids: [] },
  ];
  const ancestorsOf = (uid) => (uid === "innerBBB" ? ["p1", "outerAAA"] : ["p1"]);
  assert.deepEqual(showPlacements("cardX", rows, { ancestorsOf }).map((r) => r.boardUid), ["innerBBB"]);
  // Without the ancestor read (old path) both stay; the first by uid is still the answer.
  assert.equal(showPlacements("cardX", rows).length, 2);
  assert.equal(locateShowTarget("cardX", rows, { ancestorsOf }).boardUid, "innerBBB");
});

test("N2: host.showPlacements carries board and page titles and drops an outer board", () => {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const placed = { plexus: { x: 10, y: 20, w: 80, h: 40 } };
  fake.seedBoard({ uid: "outerAAA", props: { plexus: { v: 2 } } });
  fake.seedBoard({ uid: "innerBBB", props: { plexus: { v: 2 } } });
  fake.seedBoard({ uid: "otherCCC", props: { plexus: { v: 2 } } });
  fake.seedBoard({ uid: "cardREF1", props: placed });
  fake.seedBoard({ uid: "cardREF2", props: placed });
  fake.onQuery(/:block\/refs/, (_q, uid) => (uid === "srcBLOCK" ? [
    ["outerAAA", "pageLAB1", "cardREF1", "{{[[diagram]]}} Outer", "Lab"],
    ["innerBBB", "pageLAB1", "cardREF1", "{{[[diagram]]}} Inner", "Lab"],
    ["otherCCC", "pageLAB2", "cardREF2", "{{[[diagram]]}} Other", "Notes"],
  ] : []));
  const ancestorReads = [];
  fake.onQuery(/\?a :in \$ \?b/, (_q, uid) => {
    ancestorReads.push(uid);
    return uid === "innerBBB" ? [["pageLAB1"], ["outerAAA"]] : [["pageLAB1"]];
  });
  fake.onQuery(/:block\/parents \?diagram/, () => []);
  const list = host.showPlacements("srcBLOCK");
  assert.deepEqual(list.map((r) => r.boardUid), ["innerBBB", "otherCCC"]);
  assert.equal(list[0].pageTitle, "Lab");
  assert.equal(typeof list[0].title, "string");
  assert.ok(!ancestorReads.includes("otherCCC"), "a card on one board reads no ancestors");
  assert.deepEqual(host.showOnBoard("srcBLOCK"), { boardUid: "innerBBB", pageUid: "pageLAB1", cardUid: "cardREF1" });
  assert.equal(host.stats.writes, 0);
});

test("N2: agoText", () => {
  const now = 1_000_000_000_000;
  assert.equal(agoText(0, now), "");
  assert.equal(agoText(undefined, now), "");
  assert.equal(agoText(now - 10_000, now), "just now");
  assert.equal(agoText(now - 5 * 60_000, now), "5 min ago");
  assert.equal(agoText(now - 2 * HOUR, now), "2 h ago");
  assert.equal(agoText(now - 3 * 24 * HOUR, now), "3 d ago");
  assert.equal(agoText(now - 35 * 24 * HOUR, now), "5 w ago");
  assert.equal(agoText(now - 800 * 24 * HOUR, now), "2 y ago");
});

test("N2: chooser order is last visited first, never-visited by title, and the current board last", () => {
  const now = 1_000_000_000_000;
  const rows = [
    { boardUid: "bZed", title: "Zed" },
    { boardUid: "bHere", title: "Here" },
    { boardUid: "bOld", title: "Old" },
    { boardUid: "bAmy", title: "Amy" },
    { boardUid: "bNew", title: "" },
    { boardUid: "bNew", title: "dup" },
  ];
  const out = orderBoardChoices(rows, {
    recent: ["bHere", "bNew", "bOld"],
    visited: { bHere: now - HOUR, bNew: now - 2 * HOUR, bOld: now - 3 * 24 * HOUR },
    current: "bHere",
    now,
  });
  assert.deepEqual(out.map((r) => r.boardUid), ["bNew", "bOld", "bAmy", "bZed", "bHere"]);
  assert.equal(out[0].title, "Untitled board");
  assert.equal(out[0].ago, "2 h ago");
  assert.equal(out[2].ago, "");
  assert.equal(out.at(-1).current, true);
  assert.equal(out.filter((r) => r.current).length, 1);
});

test("N2: the Info list marks this board and lists it last", () => {
  const boards = [{ uid: "here", title: "Here" }, { uid: "a", title: "A" }, { uid: "b", title: "B" }];
  const out = markCurrentBoard(boards, "here");
  assert.deepEqual(out.map((b) => b.uid), ["a", "b", "here"]);
  assert.deepEqual(out.map((b) => b.current), [false, false, true]);
  assert.deepEqual(markCurrentBoard(boards, "").map((b) => b.uid), ["here", "a", "b"]);
  assert.deepEqual(markCurrentBoard(null, "x"), []);
});

test("N2: pushRecent keeps a visit time per board for the chooser", () => {
  const map = new Map();
  const storage = { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, v) };
  pushRecent(storage, "G", "a", 100);
  pushRecent(storage, "G", "b", 200);
  pushRecent(storage, "G", "a", 300);
  assert.deepEqual(readRecent(storage, "G"), ["a", "b"]);
  assert.deepEqual(readVisited(storage, "G"), { a: 300, b: 200 });
  for (let i = 0; i < VISITED_MAX + 5; i += 1) pushRecent(storage, "G", `u${i}`, 1000 + i);
  const seen = readVisited(storage, "G");
  assert.equal(Object.keys(seen).length, VISITED_MAX);
  assert.equal(seen.a, undefined, "the oldest visit goes first");
  map.set(visitedKey("H"), "not json");
  assert.deepEqual(readVisited(storage, "H"), {});
});

function chooserRows() {
  return orderBoardChoices([
    { boardUid: "bOne", cardUid: "c1", title: "One", pageTitle: "Lab" },
    { boardUid: "bTwo", cardUid: "c2", title: "Two", pageTitle: "Notes" },
    { boardUid: "bHere", cardUid: "c3", title: "Here" },
  ], { recent: ["bTwo"], visited: { bTwo: Date.now() - 2 * HOUR }, current: "bHere" });
}

test("N2: the chooser lists rows with page, visit time and this board, and keys never reach Roam", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const picked = [];
    let roamKeys = 0;
    stub.document.addEventListener("keydown", () => { roamKeys += 1; });
    const anchor = { left: 100, top: 100, right: 160, bottom: 120, width: 60, height: 20 };
    openBoardChooser({ doc: stub.document, anchor, rows: chooserRows(), onPick: (row) => picked.push(row.boardUid) });
    assert.equal(boardChooserOpen(), true);
    const box = stub.document.querySelector(".pxd-boardpick");
    assert.equal(stub.document.activeElement, box, "the chooser takes focus");
    const names = [...stub.document.querySelectorAll(".pxd-boardpick__name")].map((n) => n.textContent);
    assert.deepEqual(names, ["Two", "One", "Here"]);
    assert.equal(stub.document.querySelector(".pxd-boardpick__ago").textContent, "2 h ago");
    const here = stub.document.querySelector(".pxd-boardpick__row--here");
    assert.equal(here.getAttribute("data-board"), "bHere");
    assert.equal(here.querySelector(".pxd-boardpick__here").textContent, "this board");
    assert.equal(stub.document.querySelectorAll(".pxd-boardpick__page")[0].textContent, "Notes");
    const key = (k) => stub.dispatch(box, "keydown", { key: k });
    const down = key("ArrowDown");
    assert.equal(down.propagationStopped, true);
    assert.equal(down.defaultPrevented, true);
    assert.equal(key("a").propagationStopped, true, "any key stops in the chooser");
    assert.equal(roamKeys, 0);
    key("Enter");
    assert.deepEqual(picked, ["bOne"]);
    assert.equal(boardChooserOpen(), false);
    assert.equal(stub.document.querySelector(".pxd-boardpick"), null);
  } finally {
    restore();
  }
});

test("N2: Escape and a click outside close the chooser; Up wraps; a click picks", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const picked = [];
    openBoardChooser({ doc: stub.document, rows: chooserRows(), onPick: (row) => picked.push(row.boardUid) });
    let box = stub.document.querySelector(".pxd-boardpick");
    stub.dispatch(box, "keydown", { key: "Escape" });
    assert.equal(stub.document.querySelector(".pxd-boardpick"), null);
    assert.deepEqual(picked, []);
    const before = stub.listenerCount();
    openBoardChooser({ doc: stub.document, rows: chooserRows(), onPick: (row) => picked.push(row.boardUid) });
    stub.dispatch(stub.document.querySelector(".pxd-boardpick-back"), "pointerdown");
    assert.equal(stub.document.querySelector(".pxd-boardpick"), null);
    assert.equal(stub.listenerCount(), before, "closing removes every listener");
    openBoardChooser({ doc: stub.document, rows: chooserRows(), onPick: (row) => picked.push(row.boardUid) });
    box = stub.document.querySelector(".pxd-boardpick");
    stub.dispatch(box, "keydown", { key: "ArrowUp" });
    stub.dispatch(box, "keydown", { key: "Enter" });
    assert.deepEqual(picked, ["bHere"]);
    openBoardChooser({ doc: stub.document, rows: chooserRows(), onPick: (row) => picked.push(row.boardUid) });
    stub.document.querySelectorAll(".pxd-boardpick__row")[1].click();
    assert.deepEqual(picked, ["bHere", "bOne"]);
    closeBoardChooser();
  } finally {
    restore();
  }
});

test("N2: the +N chip opens the chooser hook with the boards the chips do not show", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const cache = createCardCache();
    for (const n of [1, 2, 3, 4, 5]) cache.setBoard(`b${n}`, `Board ${n}`, [{ uid: `c${n}`, target: "block1" }]);
    const more = [];
    const chips = createCardChips({ doc: stub.document, cache, onOpen: () => {}, onMore: (arg) => more.push(arg) });
    const root = stub.document.createElement("div");
    const container = stub.document.createElement("div");
    container.className = "roam-block-container";
    container.setAttribute("data-block-uid", "block1");
    root.append(container);
    stub.document.body.append(root);
    chips.scan(root);
    const plus = container.querySelector(".pxd-cardchip-more");
    assert.equal(plus.textContent, "+2");
    assert.equal(plus.tagName.toLowerCase(), "button");
    assert.equal(stub.dispatch(plus, "pointerdown").propagationStopped, true, "Roam does not start editing the block");
    stub.dispatch(plus, "click");
    assert.equal(more.length, 1);
    assert.equal(more[0].blockUid, "block1");
    assert.deepEqual(more[0].boards, cache.boardsOf("block1").slice(3));
    chips.dispose();
  } finally {
    restore();
  }
});

test("Fix BC should-fix 3: the chooser carries the board palette tokens in the host's tone, never the OS setting first", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const anchor = { left: 100, top: 100, right: 160, bottom: 120, width: 60, height: 20 };
    stub.document.body.classList.add("bp3-dark");
    openBoardChooser({ doc: stub.document, anchor, rows: chooserRows(), onPick: () => {} });
    let box = stub.document.querySelector(".pxd-boardpick");
    assert.ok(box.classList.contains("pxd-tokens"), "the palette tokens, so coloured cards draw in colour");
    assert.ok(box.classList.contains("pxd-tokens--dark"), "Roam's dark marker");
    closeBoardChooser();
    stub.document.body.classList.remove("bp3-dark");
    stub.window.getComputedStyle = () => ({ backgroundColor: "rgb(255, 255, 255)", getPropertyValue: () => "" });
    stub.window.matchMedia = () => ({ matches: true });
    openBoardChooser({ doc: stub.document, anchor, rows: chooserRows(), onPick: () => {} });
    box = stub.document.querySelector(".pxd-boardpick");
    assert.ok(box.classList.contains("pxd-tokens--light"), "a light Roam on a dark OS stays light");
    closeBoardChooser();
  } finally { restore(); }
});

test("Fix R3 note 1: a dark tone read from the page (pxd-tokens--dark, no Roam dark marker) gets the chooser's dark tokens", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../src/css/board-chooser.css", import.meta.url), "utf8");
  const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({ sel: m[1].split(",").map((s) => s.replace(/\/\*[\s\S]*?\*\//g, "").trim()), body: m[2] }));
  const light = rules.find((r) => r.sel.includes(".pxd-boardpick.pxd-boardpick") && /--pxd-surface:\s*#ffffff/.test(r.body));
  assert.ok(light, "the chooser's light tokens");
  const dark = rules.find((r) => r.sel.includes(".pxd-boardpick.pxd-boardpick.pxd-tokens--dark"));
  assert.ok(dark, "a rule for the host-read dark tone");
  assert.match(dark.body, /--pxd-surface:\s*#26333f/);
  // It must out-rank the light rule: three classes against two.
  assert.ok(dark.sel.some((s) => (s.match(/\./g) || []).length >= 3 && s.startsWith(".pxd-boardpick")));
});
