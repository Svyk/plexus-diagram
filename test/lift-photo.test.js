// Poster P4: the browser half of a lift. The quick look a dropped picture gets (it gives up after 1.5 s), and
// drawing the printed sheet (a sheet over 4096 px a side, or one that will not draw, says so instead of failing
// silently).
import assert from "node:assert/strict";
import test from "node:test";

import { EXPORT_MAX_SIDE, QUICK_SIDE, QUICK_TIMEOUT_MS, SHEET_NOT_DRAWN, isLiftError, quickLook, rasterSvg } from "../src/host/lift-photo.js";

// A window whose timers fire only when the test says so.
function fakeWin() {
  const timers = new Map();
  let id = 0;
  return {
    timers,
    setTimeout(fn, ms) { id += 1; timers.set(id, { fn, ms }); return id; },
    clearTimeout(t) { timers.delete(t); },
    fire(ms) { for (const [k, t] of [...timers]) if (t.ms <= ms) { timers.delete(k); t.fn(); } },
    performance: { now: () => 0 },
  };
}

test("the quick look decodes small and reports marks", async () => {
  const win = fakeWin();
  const seen = [];
  const look = await quickLook({}, {
    win,
    decode: async (_blob, opts) => { seen.push(opts.maxSide); return { width: 10, height: 10, data: new Uint8ClampedArray(400) }; },
    detect: () => ({ corners: [], score: 1 }),
  });
  assert.deepEqual(seen, [QUICK_SIDE]);
  assert.equal(look.marked, true);
  assert.equal(win.timers.size, 0, "the time limit is cleared");
});

test("a quick look that runs past 1.5 s is abandoned; its late answer is dropped", async () => {
  const win = fakeWin();
  let release = null;
  const pending = quickLook({}, { win, decode: () => new Promise((resolve) => { release = resolve; }), detect: () => ({ corners: [] }) });
  const limit = [...win.timers.values()][0];
  assert.equal(limit.ms, QUICK_TIMEOUT_MS);
  win.fire(QUICK_TIMEOUT_MS);
  assert.equal(await pending, null);
  release({ width: 1, height: 1, data: new Uint8ClampedArray(4) });
  await new Promise((resolve) => setImmediate(resolve));
});

test("a picture with no marks, or one that cannot be read, gives no offer", async () => {
  const win = fakeWin();
  assert.equal((await quickLook({}, { win, decode: async () => ({ width: 1, height: 1, data: new Uint8ClampedArray(4) }), detect: () => null })).marked, false);
  assert.equal(await quickLook({}, { win, decode: async () => { throw new Error("bad"); } }), null);
});

test("a sheet over 4096 px a side says it could not be drawn", async () => {
  await assert.rejects(rasterSvg("<svg/>", EXPORT_MAX_SIDE + 1, 100, { win: fakeWin() }), (err) => isLiftError(err) && err.message === SHEET_NOT_DRAWN);
});

test("an empty export, or a picture that does not load, says it could not be drawn", async () => {
  const win = { ...fakeWin(), Blob, URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} } };
  await assert.rejects(rasterSvg("", 100, 100, { win }), (err) => err.message === SHEET_NOT_DRAWN);
  // No Image in this window: the load fails and the error is the same message, not a silent null.
  await assert.rejects(rasterSvg("<svg xmlns='http://www.w3.org/2000/svg'/>", 100, 100, { win }), (err) => err.message === SHEET_NOT_DRAWN);
  const failing = { ...win, Image: class { set src(_v) { queueMicrotask(() => this.onerror?.()); } } };
  await assert.rejects(rasterSvg("<svg xmlns='http://www.w3.org/2000/svg'/>", 100, 100, { win: failing }), (err) => err.message === SHEET_NOT_DRAWN);
});
