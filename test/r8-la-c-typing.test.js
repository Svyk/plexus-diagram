// R8 LA-c: typing in the library search. A key shows at once; rows already in the list narrow to the new text in the
// same task as the key; a Roam query runs only for the latest text after a quiet gap learned from the typing rhythm,
// so a steady typist (a key every 250 ms) never starts a query between keys; an older answer that lands late is dropped.
// The panel's clock and timers are owned by the test.
import assert from "node:assert/strict";
import test from "node:test";

import { libraryCard, queryTerms } from "../src/model/library.js";
import { createPanel } from "../src/view/panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const TITLES = ["scratch alpha", "scratch beta", "screen gamma", "scrap delta", "other"];

function ownedClock() {
  let now = 1_000_000;
  let seq = 0;
  const due = [];
  const timers = {
    now: () => now,
    later(fn, ms) {
      const t = { at: now + Math.max(0, Number(ms) || 0), fn, seq: seq += 1, live: true };
      due.push(t);
      return () => { t.live = false; };
    },
    frame: () => () => {},
  };
  const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };
  const advance = async (ms) => {
    const end = now + ms;
    for (;;) {
      const next = due.filter((t) => t.live && t.at <= end).sort((a, b) => a.at - b.at || a.seq - b.seq)[0];
      if (!next) break;
      next.live = false;
      now = next.at;
      next.fn();
      await settle();
    }
    now = end;
    await settle();
  };
  return { timers, advance, settle, now: () => now };
}

function mount({ answer = null } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const clock = ownedClock();
  const searches = [];
  const host = {
    librarySearch(filter) {
      const text = String(filter.text || "");
      searches.push({ text, at: clock.now() });
      const terms = queryTerms(text);
      const rows = TITLES.filter((t) => terms.every((w) => t.includes(w))).map((title) => libraryCard({ kind: "page", title }));
      const pack = { rows, queries: [{ name: "pages", ms: 1 }] };
      return answer ? answer(text, pack) : pack;
    },
  };
  const panel = createPanel({ doc: stub.document, root, host, timers: clock.timers, on: { loadLibraryView: () => "list" } });
  panel.open("search");
  const input = root.querySelector(".pxd-panel__input");
  const key = (text) => { input.value = text; stub.dispatch(input, "input"); };
  const shown = () => [...root.querySelectorAll(".pxd-panel__row")]
    .filter((r) => r.style.display !== "none")
    .map((r) => String(r.dataset.string || "").replace(/^\[\[|\]\]$/g, ""));
  return { stub, restore, root, panel, input, key, shown, clock, searches };
}

test("LA-c: a key every 250 ms starts no query between keys; the latest text is asked once the typing stops", async (t) => {
  const f = mount();
  t.after(() => f.restore());
  await f.clock.advance(1000);
  f.searches.length = 0;
  const word = "scratch";
  for (let i = 1; i <= word.length; i += 1) {
    f.key(word.slice(0, i));
    if (i < word.length) await f.clock.advance(250);
  }
  const between = f.searches.filter((s) => s.text !== word);
  assert.ok(between.length <= 1, `queries between keys: ${JSON.stringify(between.map((s) => s.text))}`);
  assert.ok(between.every((s) => s.text === "s"), "only the very first key, before any rhythm is known, may ask early");
  await f.clock.advance(1000);
  assert.deepEqual(f.searches.filter((s) => s.text === word).length, 1, "the latest text is asked once");
  assert.deepEqual(f.shown(), ["scratch alpha", "scratch beta"]);
  // R8 LA-f8: a pause forgets the rhythm, so a second stretch learns it again: at most its first key asks early.
  f.searches.length = 0;
  for (const text of ["scratch ", "scratch a", "scratch al"]) { f.key(text); await f.clock.advance(250); }
  // The search trims, so the first key's text "scratch " is asked as "scratch".
  assert.ok(f.searches.length <= 1 && f.searches.every((s) => s.text.trim() === "scratch"), `queries mid-stretch: ${JSON.stringify(f.searches.map((s) => s.text))}`);
  await f.clock.advance(1000);
  assert.deepEqual(f.searches.filter((s) => s.text.trim() !== "scratch").map((s) => s.text), ["scratch al"]);
});

test("LA-c: a fast typist gets one query, at the old 150 ms gap after the last key", async (t) => {
  const f = mount();
  t.after(() => f.restore());
  await f.clock.advance(1000);
  f.searches.length = 0;
  const word = "scratch";
  for (let i = 1; i <= word.length; i += 1) { f.key(word.slice(0, i)); if (i < word.length) await f.clock.advance(60); }
  const last = f.clock.now();
  await f.clock.advance(1000);
  assert.deepEqual(f.searches.map((s) => s.text), ["scratch"]);
  assert.ok(f.searches[0].at - last <= 150, `asked ${f.searches[0].at - last} ms after the last key`);
});

test("LA-c: rows already listed narrow to the new text in the same task as the key, and widen back on Backspace", async (t) => {
  const f = mount();
  t.after(() => f.restore());
  await f.clock.advance(1000);
  f.key("scr");
  await f.clock.advance(1000);
  assert.deepEqual(f.shown(), ["scratch alpha", "scratch beta", "screen gamma", "scrap delta"]);
  f.searches.length = 0;
  f.key("scra");
  assert.deepEqual(f.shown(), ["scratch alpha", "scratch beta", "scrap delta"], "narrowed before any timer or query");
  f.key("scrat");
  assert.deepEqual(f.shown(), ["scratch alpha", "scratch beta"]);
  assert.equal(f.searches.length, 0, "narrowing asks nothing");
  await f.clock.settle();
  assert.match(String(f.root.querySelector(".pxd-panel__libfoot-count")?.textContent || ""), /^2 results/, "the foot counts the rows the key left");
  f.key("scra");
  assert.deepEqual(f.shown(), ["scratch alpha", "scratch beta", "scrap delta"], "Backspace shows the rows the shorter text matches");
  // Keys step over a narrowed row.
  f.key("scrat");
  f.stub.dispatch(f.input, "keydown", { key: "ArrowDown" });
  f.stub.dispatch(f.input, "keydown", { key: "ArrowDown" });
  f.stub.dispatch(f.input, "keydown", { key: "ArrowDown" });
  const active = f.root.querySelector(".pxd-panel__row--active");
  assert.ok(active, "a row is active");
  assert.notEqual(active.style.display, "none", "the active row is a shown one");
  await f.clock.advance(1000);
  assert.deepEqual(f.searches.map((s) => s.text), ["scrat"]);
  assert.deepEqual(f.shown(), ["scratch alpha", "scratch beta"]);
});

test("LA-c: an older answer that lands after a newer one is dropped", async (t) => {
  let release = null;
  const f = mount({
    answer: (text, pack) => (text === "scr" ? new Promise((resolve) => { release = () => resolve(pack); }) : pack),
  });
  t.after(() => f.restore());
  await f.clock.advance(1000);
  f.key("scr");
  await f.clock.advance(1000);
  assert.ok(release, "the first query is in flight");
  f.key("scratch");
  await f.clock.advance(1000);
  assert.deepEqual(f.shown(), ["scratch alpha", "scratch beta"]);
  release();
  await f.clock.settle();
  assert.deepEqual(f.shown(), ["scratch alpha", "scratch beta"], "the late answer for \"scr\" did not paint");
});

test("LA-c: a whole new text (a paste) is asked at the old 150 ms gap, even after a slow rhythm", async (t) => {
  const f = mount();
  t.after(() => f.restore());
  await f.clock.advance(1000);
  for (const text of ["s", "sc", "scr", "scra"]) { f.key(text); await f.clock.advance(250); }
  await f.clock.advance(1000);
  f.searches.length = 0;
  f.key("other words");
  const at = f.clock.now();
  await f.clock.advance(300);
  assert.deepEqual(f.searches.map((s) => s.text), ["other words"]);
  assert.ok(f.searches[0].at - at <= 150, `asked ${f.searches[0].at - at} ms after the paste`);
});

test("LA-c: keys held up by a busy page keep the rhythm they were pressed at (keydown time), so no query starts mid-stretch", async (t) => {
  const f = mount();
  t.after(() => f.restore());
  await f.clock.advance(1000);
  f.searches.length = 0;
  // Each key: its keydown carries the time it was pressed; its input lands when the page lets it in.
  const press = (text, stamp) => { f.stub.dispatch(f.input, "keydown", { key: text.slice(-1), timeStamp: stamp }); f.key(text); };
  press("s", 5000);
  // The first key's query held the page for 800 ms: "sc", "scr", "scra" land together at 950 ms, though they were
  // pressed 250 ms apart.
  await f.clock.advance(950);
  press("sc", 5250);
  press("scr", 5500);
  press("scra", 5750);
  await f.clock.advance(200);
  press("scrat", 6000);
  await f.clock.advance(250);
  press("scratc", 6250);
  const between = f.searches.filter((s) => s.text !== "s").map((s) => s.text);
  assert.deepEqual(between, [], "no query between keys pressed 250 ms apart");
  await f.clock.advance(1000);
  assert.deepEqual(f.searches.filter((s) => s.text !== "s").map((s) => s.text), ["scratc"]);
});

test("LA-f8: after a pause the slow rhythm is forgotten; fast keys are asked at the 150 ms gap", async (t) => {
  const f = mount();
  t.after(() => f.restore());
  await f.clock.advance(1000);
  for (const text of ["s", "sc", "scr"]) { f.key(text); await f.clock.advance(600); }
  await f.clock.advance(1500);
  f.searches.length = 0;
  for (const text of ["scra", "scrat"]) { f.key(text); await f.clock.advance(60); }
  const last = f.clock.now() - 60;
  await f.clock.advance(1000);
  const asked = f.searches.find((s) => s.text === "scrat");
  assert.ok(asked, "the text is asked");
  assert.ok(asked.at - last <= 150, `asked ${asked.at - last} ms after the last key`);
});

test("LA-f8: reopening the library forgets the rhythm of the last visit", async (t) => {
  const f = mount();
  t.after(() => f.restore());
  await f.clock.advance(1000);
  for (const text of ["s", "sc", "scr"]) { f.key(text); await f.clock.advance(600); }
  f.panel.close();
  await f.clock.advance(100);
  f.panel.open("search");
  f.searches.length = 0;
  for (const text of ["scra", "scrat"]) { f.key(text); await f.clock.advance(60); }
  const last = f.clock.now() - 60;
  await f.clock.advance(1000);
  const asked = f.searches.find((s) => s.text === "scrat");
  assert.ok(asked, "the text is asked");
  assert.ok(asked.at - last <= 150, `asked ${asked.at - last} ms after the last key`);
});
