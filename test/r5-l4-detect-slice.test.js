// L4-fix D2: bg:detect must split giant stylesheets (and <style> scans) into slices within the ~12 ms background
// budget (matching CARD_SWEEP_SLICE_MS) without dropping any highlighter match.
import assert from "node:assert/strict";
import test from "node:test";

import { createBgBudget } from "../src/bg-budget.js";
import { CARD_SWEEP_SLICE_MS } from "../src/model/card-sweep.js";
import { highlighterJob } from "../src/model/detect.js";

function makeTimedSheetWin({
  ruleCount = 500,
  msPerRule = 0.15,
  matchAt = 480,
  styleNodes = [],
  advance,
} = {}) {
  let cssRulesReads = 0;
  let cssTextReads = 0;
  const rules = Array.from({ length: ruleCount }, (_, i) => ({
    get cssText() {
      cssTextReads += 1;
      advance(msPerRule);
      return i === matchAt ? 'span[data-tag^=".bg-"]{display:inline}' : `.roam-rule-${i}{color:#111}`;
    },
  }));
  const sheets = [
    {
      ownerNode: { tagName: "LINK", id: "roam-main" },
      get cssRules() {
        cssRulesReads += 1;
        return rules;
      },
    },
  ];
  const doc = {
    body: {},
    styleSheets: sheets,
    querySelector: () => null,
    querySelectorAll: (sel) => (sel === "style" ? styleNodes : []),
  };
  const win = {
    document: doc,
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    addEventListener() {},
    removeEventListener() {},
  };
  doc.defaultView = win;
  return { win, doc, cssRulesReads: () => cssRulesReads, cssTextReads: () => cssTextReads };
}

test("L4-D2: highlighterJob splits one 75 ms stylesheet across slices <= 12 ms and still finds the match", () => {
  let now = 1000;
  const advance = (ms) => { now += ms; };
  const env = makeTimedSheetWin({ ruleCount: 500, msPerRule: 0.15, matchAt: 480, advance });
  const idleQ = [];
  const timerQ = [];
  let nextId = 1;
  const budget = createBgBudget({
    win: env.win,
    now: () => now,
    ric: (fn) => { const id = nextId++; idleQ.push({ id, fn }); return id; },
    cic: (id) => { const i = idleQ.findIndex((x) => x.id === id); if (i >= 0) idleQ.splice(i, 1); },
    setTimer: (fn, ms) => { const id = nextId++; timerQ.push({ id, at: now + ms, fn }); return id; },
    clearTimer: (id) => { const i = timerQ.findIndex((x) => x.id === id); if (i >= 0) timerQ.splice(i, 1); },
    sliceMs: 30,
    quietMs: 0,
    duty: 0.25,
  });

  const job = highlighterJob(env.win, { sheetsPerStep: 1, sliceMs: CARD_SWEEP_SLICE_MS, now: () => now });
  const sliceDurations = [];
  let finished = false;
  budget.run((deadline) => {
    const res = job.step(deadline);
    if (res === true) finished = true;
    return res;
  }, { label: "detect", partMs: 4, sliceMs: CARD_SWEEP_SLICE_MS });

  let guard = 0;
  while (!finished && guard < 200) {
    guard += 1;
    if (idleQ.length) {
      const task = idleQ.shift();
      const t0 = now;
      task.fn({ didTimeout: false, timeRemaining: () => Math.max(0, 50 - (now - t0)) });
      sliceDurations.push(now - t0);
    } else if (timerQ.length) {
      timerQ.sort((a, b) => a.at - b.at);
      const t = timerQ.shift();
      now = Math.max(now, t.at);
      t.fn();
    } else {
      break;
    }
  }

  assert.equal(finished, true, "detect job finished");
  assert.equal(job.result(), true, "still finds the highlighter rule near the end of the sheet");
  assert.equal(env.cssRulesReads(), 1, "reads sheet.cssRules only once across slices");
  assert.ok(sliceDurations.length >= 6, `expected 75 ms sheet to split into >= 6 slices, got ${sliceDurations.length}: ${sliceDurations.map((n) => n.toFixed(1))}`);
  const maxSlice = Math.max(...sliceDurations);
  assert.ok(
    maxSlice <= CARD_SWEEP_SLICE_MS + 0.5,
    `every bg:detect slice must stay within ${CARD_SWEEP_SLICE_MS} ms, got max ${maxSlice.toFixed(1)} ms (${sliceDurations.map((n) => n.toFixed(1)).join(", ")})`,
  );
  budget.dispose();
});

test("L4-D2: giant stylesheet with no match finishes false with every slice <= 12 ms, including forced timeouts", () => {
  let now = 2000;
  const advance = (ms) => { now += ms; };
  const env = makeTimedSheetWin({ ruleCount: 400, msPerRule: 0.2, matchAt: -1, advance });
  const job = highlighterJob(env.win, { sheetsPerStep: 1, sliceMs: CARD_SWEEP_SLICE_MS, now: () => now });
  const stepDurations = [];
  let done = false;
  let guard = 0;
  while (!done && guard < 200) {
    guard += 1;
    const t0 = now;
    const timedOut = guard % 3 === 0;
    const deadline = {
      didTimeout: timedOut,
      timeRemaining: () => (timedOut ? 0 : Math.max(0, CARD_SWEEP_SLICE_MS - (now - t0))),
    };
    done = job.step(deadline) === true;
    stepDurations.push(now - t0);
  }
  assert.equal(done, true);
  assert.equal(job.result(), false);
  assert.equal(env.cssTextReads(), 400, "checked every rule in the sheet");
  assert.equal(env.cssRulesReads(), 1, "fetched cssRules once");
  const maxStep = Math.max(...stepDurations);
  assert.ok(maxStep <= CARD_SWEEP_SLICE_MS + 0.5, `max step ${maxStep.toFixed(1)} ms must be <= ${CARD_SWEEP_SLICE_MS} ms`);
});

test("L4-D2: many slow <style> nodes also yield within the 12 ms slice budget and still find a later match", () => {
  let now = 3000;
  const styleNodes = Array.from({ length: 12 }, (_, i) => ({
    tagName: "STYLE",
    id: `s-${i}`,
    dataset: {},
    get textContent() {
      now += 3; // 12 * 3 = 36 ms if scanned in one slice
      return i === 10 ? ":root { --cl-lh-green: #0f0; }" : `.s${i} { color: red; }`;
    },
  }));
  const env = makeTimedSheetWin({ ruleCount: 0, styleNodes, advance: (ms) => { now += ms; } });
  const job = highlighterJob(env.win, { sheetsPerStep: 1, sliceMs: CARD_SWEEP_SLICE_MS, now: () => now });
  const durations = [];
  let done = false;
  let guard = 0;
  while (!done && guard < 50) {
    guard += 1;
    const t0 = now;
    done = job.step({ didTimeout: false, timeRemaining: () => Math.max(0, CARD_SWEEP_SLICE_MS - (now - t0)) }) === true;
    durations.push(now - t0);
  }
  assert.equal(done, true);
  assert.equal(job.result(), true, "finds match in 11th <style> node");
  assert.ok(durations.length >= 3, `expected <style> scan to split into >= 3 slices, got ${durations.length}`);
  assert.ok(Math.max(...durations) <= CARD_SWEEP_SLICE_MS + 0.5, `max <style> slice ${Math.max(...durations)} ms <= ${CARD_SWEEP_SLICE_MS} ms`);
});
