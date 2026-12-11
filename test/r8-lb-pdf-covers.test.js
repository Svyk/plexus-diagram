// R8 LB-a: PDF cells in the library show the board's PDF cover. Owned clock, fake observer and budget.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { LIB_COVER_BUSY_MAX, LIB_COVER_BUSY_MS, LIB_COVER_CAP, LIB_COVER_STILL_MS, createLibraryCovers, resetLibraryCoverFailures } from "../src/view/library-covers.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };

function setup({ cached = {}, makeAnswer = (url) => ({ src: `data:image/jpeg;base64,${url}` }), motion = false, allow } = {}) {
  resetLibraryCoverFailures();
  const stub = createDomStub();
  const restore = stub.install();
  const ios = [];
  class FakeIO {
    constructor(cb) { this.cb = cb; this.cells = new Set(); ios.push(this); }
    observe(cell) { this.cells.add(cell); }
    unobserve(cell) { this.cells.delete(cell); }
    disconnect() { this.cells.clear(); }
  }
  stub.window.IntersectionObserver = FakeIO;
  let clock = 1000;
  const timers = [];
  const later = (fn, ms) => { const t = { at: clock + ms, fn, live: true }; timers.push(t); return () => { t.live = false; }; };
  const idles = [];
  const budget = { idle: (fn) => { const j = { fn, live: true }; idles.push(j); return () => { j.live = false; }; } };
  const made = [];
  const peeks = [];
  let busy = false;
  const pending = [];
  const source = {
    peek: (url) => { peeks.push(url); return Promise.resolve(cached[url] || null); },
    make: (url, string) => { made.push(url); return new Promise((resolve) => pending.push(() => resolve(makeAnswer(url, string)))); },
    busy: () => busy,
    ...(allow ? { allow } : {}),
  };
  const covers = createLibraryCovers({ doc: stub.document, source, budget, later, now: () => clock, motion: () => motion });
  const list = stub.document.createElement("div");
  stub.document.body.append(list);
  const cell = (url) => {
    const r = stub.document.createElement("div");
    r.className = "pxd-panel__row pxd-panel__row--cell pxd-panel__row--pdf";
    const body = stub.document.createElement("div");
    body.className = "pxd-panel__cell-body";
    r.append(body);
    list.append(r);
    covers.watch(r, { url, string: `((uid-${url}))`, root: list });
    return r;
  };
  const show = async (cells, on = true) => {
    for (const io of ios) io.cb(cells.map((target) => ({ target, isIntersecting: on })));
    await flush();
  };
  // Advance the clock: run due timers, then idle jobs, then finish started covers.
  const advance = async (ms) => {
    clock += ms;
    for (let round = 0; round < 8; round += 1) {
      for (const t of timers.splice(0)) { if (t.live && t.at <= clock) t.fn(); else if (t.live) timers.push(t); }
      for (const j of idles.splice(0)) if (j.live) j.fn({ timeRemaining: () => 10 });
      await flush();
    }
  };
  const finish = async () => { for (const go of pending.splice(0)) go(); await flush(); };
  const covered = (r) => Boolean(r.querySelector(".pxd-panel__cell-cover"));
  return { stub, restore, covers, cell, show, advance, finish, made, peeks, covered, setBusy: (v) => { busy = v; }, note: () => covers.note(), timers, clock: () => clock };
}

test("LB-a: a visible PDF cell without a cached cover gets one, one PDF at a time, after the panel is still", async (t) => {
  const f = setup();
  t.after(f.restore);
  const a = f.cell("a.pdf");
  const b = f.cell("b.pdf");
  await f.show([a, b]);
  assert.deepEqual(f.peeks, ["a.pdf", "b.pdf"], "the cache is read first");
  await f.advance(LIB_COVER_STILL_MS + 10);
  assert.deepEqual(f.made, ["a.pdf"], "one at a time");
  await f.finish();
  assert.equal(f.covered(a), true);
  assert.equal(a.classList.contains("pxd-panel__row--covered"), true);
  await f.advance(LIB_COVER_STILL_MS + 10);
  assert.deepEqual(f.made, ["a.pdf", "b.pdf"], "the next waits for the first to finish");
  await f.finish();
  assert.equal(f.covered(b), true);
  const img = a.querySelector(".pxd-panel__cell-cover");
  assert.equal(img.getAttribute("src"), "data:image/jpeg;base64,a.pdf");
  assert.equal(img.classList.contains("pxd-panel__cell-cover--in"), true, "without motion it shows at once");
});

test("LB-a: a cached cover paints at once and nothing is made", async (t) => {
  const f = setup({ cached: { "c.pdf": "data:image/jpeg;base64,cached" } });
  t.after(f.restore);
  const c = f.cell("c.pdf");
  await f.show([c]);
  assert.equal(f.covered(c), true);
  await f.advance(LIB_COVER_STILL_MS * 3);
  assert.deepEqual(f.made, []);
});

test("LB-a: an off-view cell gets nothing; a cell that leaves view before its turn loses it", async (t) => {
  const f = setup();
  t.after(f.restore);
  const off = f.cell("off.pdf");
  const a = f.cell("a.pdf");
  const b = f.cell("b.pdf");
  await f.advance(LIB_COVER_STILL_MS * 3);
  assert.deepEqual(f.peeks, [], "not in view: not even the cache is read");
  await f.show([a, b]);
  await f.show([b], false);
  await f.advance(LIB_COVER_STILL_MS + 10);
  await f.finish();
  await f.advance(LIB_COVER_STILL_MS + 10);
  await f.finish();
  assert.deepEqual(f.made, ["a.pdf"], "b left view before its turn");
  assert.equal(f.covered(off), false);
  assert.equal(f.covered(b), false);
});

test("LB-a: nothing starts while typing or scrolling; it starts once the panel is still", async (t) => {
  const f = setup();
  t.after(f.restore);
  const a = f.cell("a.pdf");
  await f.show([a]);
  for (let i = 0; i < 5; i += 1) { f.note(); await f.advance(200); }
  assert.deepEqual(f.made, [], "each key pushes the start back");
  await f.advance(LIB_COVER_STILL_MS + 10);
  assert.deepEqual(f.made, ["a.pdf"]);
});

test("LB-a: at most LIB_COVER_CAP new covers per panel opening; a new opening has a fresh cap", async (t) => {
  const f = setup();
  t.after(f.restore);
  const cells = Array.from({ length: LIB_COVER_CAP + 3 }, (_, i) => f.cell(`p${i}.pdf`));
  await f.show(cells);
  for (let i = 0; i < LIB_COVER_CAP + 3; i += 1) { await f.advance(LIB_COVER_STILL_MS + 10); await f.finish(); }
  assert.equal(f.made.length, LIB_COVER_CAP);
  f.covers.stop();
  f.covers.reset();
  const more = f.cell("late.pdf");
  await f.show([more]);
  await f.advance(LIB_COVER_STILL_MS + 10);
  assert.equal(f.made.at(-1), "late.pdf");
});

test("LB-a: a failed cover is remembered for the session and not tried again on the next scroll", async (t) => {
  const f = setup({ makeAnswer: () => null });
  t.after(f.restore);
  const a = f.cell("bad.pdf");
  await f.show([a]);
  await f.advance(LIB_COVER_STILL_MS + 10);
  await f.finish();
  assert.deepEqual(f.made, ["bad.pdf"]);
  await f.show([a], false);
  await f.show([a]);
  const again = f.cell("bad.pdf");
  await f.show([again]);
  await f.advance(LIB_COVER_STILL_MS * 4);
  assert.deepEqual(f.made, ["bad.pdf"], "never retried");
});

test("LB-a: a busy board (gesture, its own warm) holds the start and does not spend the cap", async (t) => {
  const f = setup({ makeAnswer: (() => { let n = 0; return (url) => (n++ === 0 ? { busy: true } : { src: `data:x,${url}` }); })() });
  t.after(f.restore);
  const a = f.cell("a.pdf");
  f.setBusy(true);
  await f.show([a]);
  await f.advance(LIB_COVER_STILL_MS * 3);
  assert.deepEqual(f.made, [], "busy: nothing starts");
  f.setBusy(false);
  await f.advance(1000);
  await f.finish();
  assert.deepEqual(f.made, ["a.pdf"]);
  assert.equal(f.covered(a), false, "the make answered busy: the cell keeps its turn");
  await f.advance(1000);
  await f.finish();
  assert.deepEqual(f.made, ["a.pdf", "a.pdf"]);
  assert.equal(f.covered(a), true);
  assert.equal(f.covers.stats().made, 1, "only the real try counts");
});

test("LB-a: with motion the cover fades in on load; the board reuses its own cover cache and cover code", () => {
  const css = readFileSync(new URL("../src/css/r8-library.css", import.meta.url), "utf8");
  assert.match(css, /\.pxd-panel__cell-cover \{[^}]*height: 72px;[^}]*opacity: 0;[^}]*transition: opacity 160ms ease-out;/s);
  assert.match(css, /pxd-root--motion-off [^{]*\.pxd-panel__cell-cover \{ transition: none; \}/);
  const src = readFileSync(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  assert.match(src, /libWarm = createPdfWarm\(\{[\s\S]{0,200}store: ensureCoverStore\(\)/, "same store");
  assert.match(src, /const libraryCoverSource = \{\n\s+peek: \(url\) => libraryCoverPeek\(url\)/);
  assert.match(src, /libraryCover: libraryCoverSource,/);
  assert.equal((src.match(/createFirstPageRenderer\(/g) || []).length, 1, "no second renderer");
});

test("LB-d3: a URL the source does not allow is never queued or made; its cached cover still paints", async (t) => {
  const f = setup({ cached: { "web-cached.pdf": "data:image/jpeg;base64,cached" }, allow: (url) => url.startsWith("roam") });
  t.after(f.restore);
  const web = f.cell("web.pdf");
  const cachedWeb = f.cell("web-cached.pdf");
  const own = f.cell("roam-own.pdf");
  await f.show([web, cachedWeb, own]);
  assert.equal(f.covered(cachedWeb), true, "cached paints");
  for (let i = 0; i < 4; i += 1) { await f.advance(LIB_COVER_STILL_MS + 10); await f.finish(); }
  assert.deepEqual(f.made, ["roam-own.pdf"], "only the allowed URL is made");
  assert.equal(f.covered(web), false, "the web PDF keeps its icon and name");
  assert.equal(f.covers.stats().queued, 0);
});

test("LB-d4: a PDF that keeps answering busy backs off, goes to the back, stops after LIB_COVER_BUSY_MAX; others still get covers", async (t) => {
  const f = setup({ makeAnswer: (url) => (url === "stuck.pdf" ? { busy: true } : { src: `data:x,${url}` }) });
  t.after(f.restore);
  const stuck = f.cell("stuck.pdf");
  const b = f.cell("b.pdf");
  const c = f.cell("c.pdf");
  await f.show([stuck, b, c]);
  const tries = [];
  for (let i = 0; i < 80; i += 1) {
    await f.advance(200);
    const before = f.made.length;
    await f.finish();
    if (f.made.length > before || f.made.length !== tries.length) for (const u of f.made.slice(tries.length)) tries.push([u, f.clock()]);
  }
  await f.finish();
  const stuckTries = f.made.filter((u) => u === "stuck.pdf").length;
  assert.equal(stuckTries, LIB_COVER_BUSY_MAX, "it stops after the busy limit for this opening");
  assert.equal(f.covered(b), true, "a busy PDF does not hold the others back");
  assert.equal(f.covered(c), true);
  assert.ok(f.made.indexOf("b.pdf") < f.made.lastIndexOf("stuck.pdf"), "after the second busy answer it goes to the back");
  const at = tries.filter(([u]) => u === "stuck.pdf").map(([, time]) => time);
  const gaps = at.slice(1).map((time, i) => time - at[i]);
  for (let i = 2; i < gaps.length; i += 1) assert.ok(gaps[i] > gaps[i - 1], `the wait grows (${gaps.join(", ")})`);
  assert.ok(gaps[0] >= LIB_COVER_BUSY_MS);
  assert.equal(f.covers.stats().made, 2, "busy tries do not spend the cap");
  // Nothing is left armed for it: a long quiet time makes no further try.
  await f.advance(60000);
  await f.finish();
  assert.equal(f.made.filter((u) => u === "stuck.pdf").length, LIB_COVER_BUSY_MAX);
  // A new panel opening gives it fresh tries.
  f.covers.stop();
  f.covers.reset();
  const again = f.cell("stuck.pdf");
  await f.show([again]);
  await f.advance(LIB_COVER_STILL_MS + 10);
  assert.equal(f.made.filter((u) => u === "stuck.pdf").length, LIB_COVER_BUSY_MAX + 1);
});
