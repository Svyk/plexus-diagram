// R10 Y2 item 7: a library cover that failed once (a moment offline) is tried again after a backoff (30 s, then 2 min),
// and after a long board gesture the queue starts when the gesture ends instead of waiting out the busy backoff.
import assert from "node:assert/strict";
import test from "node:test";

import { LIB_COVER_RETRY_MS, createLibraryCovers, resetLibraryCoverFailures } from "../src/view/library-covers.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const flush = async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setTimeout(r, 0)); };

function setup(source) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const ios = [];
  class FakeIO {
    constructor(cb) { this.cb = cb; this.cells = new Set(); ios.push(this); }
    observe(cell) { this.cells.add(cell); }
    unobserve(cell) { this.cells.delete(cell); }
    disconnect() { this.cells.clear(); }
  }
  globalThis.IntersectionObserver = FakeIO;
  let clock = 10_000;
  const timers = [];
  const later = (fn, ms) => { const job = { fn, at: clock + ms, off: false }; timers.push(job); return () => { job.off = true; }; };
  const covers = createLibraryCovers({ doc, source, later, now: () => clock, motion: () => false, stillMs: 0 });
  const list = doc.createElement("div");
  doc.body.append(list);
  const cell = doc.createElement("div");
  const body = doc.createElement("div");
  body.className = "pxd-panel__cell-body";
  cell.append(body);
  list.append(cell);
  // Runs the timers due by `ms` from now, in order.
  const advance = async (ms) => {
    const until = clock + ms;
    for (;;) {
      const due = timers.filter((j) => !j.off && j.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      due.off = true;
      clock = Math.max(clock, due.at);
      due.fn();
      await flush();
    }
    clock = until;
    await flush();
  };
  const show = async () => {
    covers.watch(cell, { url: "https://x.test/a.pdf", string: "((pdf1))", root: list });
    for (const io of ios) io.cb([{ target: cell, isIntersecting: true }]);
    await flush();
  };
  const covered = () => Boolean(cell.querySelector(".pxd-panel__cell-cover"));
  return { covers, cell, show, advance, covered, cleanup: () => { resetLibraryCoverFailures(); delete globalThis.IntersectionObserver; restore(); } };
}

test("Y2-7: a failed cover is tried again after 30 s, then after 2 min", async (t) => {
  resetLibraryCoverFailures();
  let makes = 0;
  const answers = [null, null, { src: "data:image/png;base64,AA" }];
  const source = { peek: () => null, make: () => { makes += 1; return answers[makes - 1] ?? null; }, busy: () => false };
  const f = setup(source);
  t.after(f.cleanup);
  assert.deepEqual(LIB_COVER_RETRY_MS, [30_000, 120_000]);
  await f.show();
  assert.equal(makes, 1, "the first try");
  await f.advance(29_000);
  assert.equal(makes, 1, "no retry before 30 s");
  await f.advance(2_000);
  assert.equal(makes, 2, "tried again after 30 s");
  await f.advance(100_000);
  assert.equal(makes, 2, "the second wait is 2 min");
  await f.advance(30_000);
  assert.equal(makes, 3);
  assert.equal(f.covered(), true, "the cover paints once it is made");
});

test("Y2-7: a cover that keeps failing stops after its retries", async (t) => {
  resetLibraryCoverFailures();
  let makes = 0;
  const source = { peek: () => null, make: () => { makes += 1; return null; }, busy: () => false };
  const f = setup(source);
  t.after(f.cleanup);
  await f.show();
  await f.advance(31_000);
  await f.advance(121_000);
  assert.equal(makes, 3);
  await f.advance(600_000);
  assert.equal(makes, 3, "no more tries this session");
});

test("Y2-7: the queue starts when a long gesture ends, not after the busy backoff", async (t) => {
  resetLibraryCoverFailures();
  let busy = true;
  let makes = 0;
  const free = new Set();
  const source = {
    peek: () => null,
    make: () => { makes += 1; return { src: "data:image/png;base64,AA" }; },
    busy: () => busy,
    onFree: (fn) => { free.add(fn); return () => free.delete(fn); },
  };
  const f = setup(source);
  t.after(f.cleanup);
  await f.show();
  await f.advance(20_000);
  assert.equal(makes, 0, "nothing while the board is busy");
  busy = false;
  for (const fn of [...free]) fn();
  await f.advance(0);
  assert.equal(makes, 1, "the first cover starts as the gesture ends");
});
