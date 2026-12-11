// R8 LA-e: while the PDF-text index builds, each finished document tells the panel ("pdf-text"). The panel re-runs the
// library search for it only when that can change what is shown (open, search text, PDF text in view), never while the
// user types or inside the quiet gap after a key, at most once every few seconds while notices keep coming, and once
// after the last one. The panel's clock and timers are owned by the test.
import assert from "node:assert/strict";
import test from "node:test";

import { libraryCard } from "../src/model/library.js";
import { createPanel } from "../src/view/panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";

function ownedClock() {
  let now = 2_000_000;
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
  return { timers, advance, now: () => now, last: () => due[due.length - 1] };
}

function mount() {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const clock = ownedClock();
  const searches = [];
  const host = {
    librarySearch(filter) {
      searches.push({ text: String(filter.text || ""), at: clock.now() });
      return { rows: [libraryCard({ kind: "page", title: "scratch alpha" })], queries: [] };
    },
  };
  const panel = createPanel({
    doc: stub.document,
    root,
    host,
    timers: clock.timers,
    on: { loadLibraryView: () => "list", searchPdfText: () => [] },
  });
  panel.open("search");
  const input = root.querySelector(".pxd-panel__input");
  const key = (text) => { input.value = text; stub.dispatch(input, "input"); };
  return { restore, panel, key, clock, searches };
}

test("LA-e: twenty index notices over ten seconds re-run the search a few times at most, and once after the last", async (t) => {
  const f = mount();
  t.after(() => f.restore());
  await f.clock.advance(1000);
  f.key("scratch");
  await f.clock.advance(1000);
  f.searches.length = 0;
  for (let i = 0; i < 20; i += 1) {
    f.panel.refreshSearch("pdf-text");
    await f.clock.advance(500);
  }
  const during = f.searches.length;
  assert.ok(during >= 1 && during <= 3, `searches while the index built: ${during}`);
  const lastNotice = f.clock.now() - 500;
  await f.clock.advance(10_000);
  const after = f.searches.slice(during);
  assert.equal(after.length, 1, "one search after the last notice");
  assert.ok(after[0].at > lastNotice, "it ran after the last notice, so it sees the finished index");
});

test("LA-e: notices while the user types (keys 400 ms apart) start no search between keys", async (t) => {
  const f = mount();
  t.after(() => f.restore());
  await f.clock.advance(1000);
  f.key("s");
  await f.clock.advance(2000);
  f.searches.length = 0;
  const word = "scratch";
  // Keys 400 ms apart, an index notice just after each.
  for (let i = 2; i <= word.length; i += 1) {
    f.key(word.slice(0, i));
    await f.clock.advance(10);
    f.panel.refreshSearch("pdf-text");
    await f.clock.advance(390);
  }
  // The stretch's first key, before any rhythm is known, may ask once (LA-c); the notices add nothing between keys.
  const between = f.searches.map((s) => s.text);
  assert.ok(between.every((text) => text === "sc") && between.length <= 1, `searches between keys: ${JSON.stringify(between)}`);
  f.searches.length = 0;
  await f.clock.advance(10_000);
  assert.ok(f.searches.length >= 1 && f.searches.length <= 2, `searches after the stretch: ${f.searches.length}`);
  assert.ok(f.searches.every((s) => s.text === word), "only the latest text is asked");
});

test("LA-e: with no search text, or with the panel closed, an index notice runs nothing", async (t) => {
  const f = mount();
  t.after(() => f.restore());
  await f.clock.advance(1000);
  f.searches.length = 0;
  for (let i = 0; i < 6; i += 1) { f.panel.refreshSearch("pdf-text"); await f.clock.advance(500); }
  await f.clock.advance(10_000);
  assert.equal(f.searches.length, 0, "empty search box");
  f.key("scratch");
  await f.clock.advance(2000);
  f.panel.close();
  f.searches.length = 0;
  for (let i = 0; i < 6; i += 1) { f.panel.refreshSearch("pdf-text"); await f.clock.advance(500); }
  await f.clock.advance(10_000);
  assert.equal(f.searches.length, 0, "closed panel");
});

test("LA-f8: closing the panel cancels a PDF refresh that is waiting", async (t) => {
  const f = mount();
  t.after(() => f.restore());
  f.key("scratch");
  await f.clock.advance(2000);
  f.panel.refreshSearch("pdf-text");
  const job = f.clock.last();
  assert.equal(job.live, true, "a refresh waits");
  f.panel.close();
  assert.equal(job.live, false, "the close cancels it");
});
