// Poster L6-3: a noisy or textured photo stays bounded in memory and time. Each step that was quadratic (classify's
// clustering queue, vectorize's junction folding and end joining, classify's merge loops) is held on its own, and
// liftPhoto stops a photo whose ink is far beyond any real markup with { ok: false, reason: "too-much-ink" }.
import assert from "node:assert/strict";
import test from "node:test";
import { Worker } from "node:worker_threads";

import { MAX_CLASSIFY_WORK, MAX_INK_SHARE, MAX_STROKES, liftPhoto } from "../src/model/lift/index.js";
import { classifyMarks, spendWork } from "../src/model/lift/classify.js";
import { FOLD_MAX, PAIR_ENDS, vectorizePen } from "../src/model/lift/vectorize.js";
import { stopwatch } from "./fixtures/cpu-clock.js";

const rng = (seed) => () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; };
const grey = (w, h, f) => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) { const v = f(i % w, (i / w) | 0); d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; }
  return { width: w, height: h, data: d };
};
const white = (w, h) => grey(w, h, () => 255);

// Runs `body` (module source; `post(value)` sends the result) in a worker with a small heap: the old code ran out.
function inWorker(body, heapMb) {
  const src = `import { parentPort } from "node:worker_threads";\nconst post = (v) => parentPort.postMessage(v);\n${body}`;
  return new Promise((resolve) => {
    const w = new Worker(src, { eval: true, type: "module", resourceLimits: { maxOldGenerationSizeMb: heapMb, maxYoungGenerationSizeMb: 16 } });
    w.on("message", (m) => { resolve({ ok: true, value: m }); w.terminate(); });
    w.on("error", (e) => resolve({ ok: false, code: e.code, message: e.message }));
  });
}
const here = (p) => JSON.stringify(new URL(p, import.meta.url).href);

test("L6-3: clustering queues each point once, so a dense scribble clusters in a small heap", async () => {
  const r = await inWorker(`
const { clusterStrokes } = await import(${here("../src/model/lift/classify.js")});
let seed = 99;
const rnd = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; };
const strokes = [];
for (let s = 0; s < 100; s += 1) {
  let x = rnd() * 4, y = rnd() * 4;
  const points = [];
  for (let k = 0; k < 40; k += 1) { x = Math.max(0, Math.min(4, x + (rnd() - 0.5) * 3)); y = Math.max(0, Math.min(4, y + (rnd() - 0.5) * 3)); points.push({ x, y, p: 0.5 }); }
  strokes.push({ points, color: "#202020", width: 0.5 });
}
const out = clusterStrokes(strokes, {});
post([out.length, new Set(out).size]);`, 48);
  assert.equal(r.ok, true, `worker failed: ${r.code} ${r.message}`);
  assert.deepEqual(r.value, [100, 1]);
});

test("L6-3: a noise pen mask vectorises in a small heap and bounded time (junction folding and end joining)", async () => {
  // Over the largest real crossing (bench and calib: 15 junctions, 10 ends).
  assert.ok(FOLD_MAX >= 16 && FOLD_MAX <= 32);
  assert.ok(PAIR_ENDS >= 12 && PAIR_ENDS <= 24);
  const r = await inWorker(`
const { vectorizePen } = await import(${here("../src/model/lift/vectorize.js")});
let seed = 4242;
const rnd = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; };
const W = 300, H = 400;
const mask = new Uint8Array(W * H);
for (let i = 0; i < mask.length; i += 1) mask[i] = rnd() < 0.5 ? 1 : 0;
post(vectorizePen(mask, W, H, { scale: 4 }).length);`, 128);
  assert.equal(r.ok, true, `worker failed: ${r.code} ${r.message}`);
  assert.ok(r.value > 0);
  // Under the ink budget the mask still vectorises fast: 30 % noise at 450 x 600.
  const rnd = rng(4242);
  const W = 450, H = 600;
  const mask = new Uint8Array(W * H);
  for (let i = 0; i < mask.length; i += 1) mask[i] = rnd() < 0.3 ? 1 : 0;
  const t = stopwatch();
  const strokes = vectorizePen(mask, W, H, { scale: 4 });
  const ms = t();
  assert.ok(strokes.length > 1000);
  assert.ok(ms < 1500, `vectorize ${Math.round(ms)} ms`);
});

test("L6-3: classify's merge loops spend a work budget and stop past it", () => {
  const work = { used: 0, max: 10 };
  spendWork(work, 6);
  spendWork(null, 1e9);
  assert.throws(() => spendWork(work, 6), (e) => e.code === "too-much-ink");
  // Scattered specks: without a budget classify runs on; with one it stops early.
  const rnd = rng(7);
  const strokes = [];
  for (let s = 0; s < 800; s += 1) {
    const x = rnd() * 30, y = rnd() * 30, a = rnd() * Math.PI;
    strokes.push({ points: [{ x, y, p: 0.5 }, { x: x + Math.cos(a) * 4, y: y + Math.sin(a) * 4, p: 0.5 }], color: "#202020", width: 0.4 });
  }
  const budget = { used: 0, max: 2e5 };
  const t = stopwatch();
  assert.throws(() => classifyMarks({ strokes, highlights: [] }, { lines: [], sheet: { w: 100, h: 100 }, work: budget }), (e) => e.code === "too-much-ink");
  assert.ok(t() < 400, `stopped after ${Math.round(t())} ms`);
  assert.ok(budget.used > budget.max);
});

test("L6-3: a random-texture photo stops with too-much-ink: 600 x 450 under 1.5 s, 1200 x 900 under 3 s", async () => {
  assert.ok(MAX_INK_SHARE > 0.3 && MAX_INK_SHARE < 0.4);
  assert.ok(MAX_STROKES >= 2000);
  assert.ok(MAX_CLASSIFY_WORK > 0);
  for (const [w, h, limit] of [[600, 450, 1500], [1200, 900, 3000]]) {
    const rnd = rng(12345);
    const photo = grey(w, h, () => (rnd() * 255) | 0);
    const t = stopwatch();
    const r = await liftPhoto(photo, { renderOriginal: white });
    const ms = t();
    assert.deepEqual([r.ok, r.reason], [false, "too-much-ink"], `${w} x ${h}`);
    assert.ok(r.inkShare > MAX_INK_SHARE);
    assert.equal(r.pageCorners.length, 4);
    assert.ok(ms < limit * (process.env.CI ? 2 : 1), `${w} x ${h}: ${Math.round(ms)} ms`);
  }
});

test("L6-3: a speckled photo under the ink share stops on the stroke cap or the classify budget, fast", async () => {
  for (const [p, blob] of [[0.2, 1], [0.2, 3]]) {
    const rnd = rng(777);
    const w = 600, h = 450;
    const cw = Math.ceil(w / blob);
    const cells = Array.from({ length: cw * Math.ceil(h / blob) }, () => rnd());
    const photo = grey(w, h, (x, y) => (cells[((y / blob) | 0) * cw + ((x / blob) | 0)] < p ? 40 : 235));
    const t = stopwatch();
    const r = await liftPhoto(photo, { renderOriginal: white });
    const ms = t();
    assert.deepEqual([r.ok, r.reason], [false, "too-much-ink"], `p ${p} blob ${blob}`);
    assert.ok(r.inkShare <= MAX_INK_SHARE, `ink ${r.inkShare}`);
    assert.ok(ms < 5000, `p ${p} blob ${blob}: ${Math.round(ms)} ms`);
  }
});
