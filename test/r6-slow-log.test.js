// R6 F1b (decision D6.2): the slow-moment log. Long animation frames of 200 ms or more land in a ring of 100 with
// their top scripts and what Plexus was doing; the report never holds page titles, block text or the graph name.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createSlowLog, SLOW_CAP, SLOW_MS } from "../src/slow-log.js";

const GRAPH = "SecretGraph";
const TITLE = "My Private Page Title";

function frame(startTime, duration, scripts = []) {
  return { entryType: "long-animation-frame", startTime, duration, blockingDuration: Math.max(0, duration - 50), renderStart: startTime + duration - 20, scripts };
}

function fakeWin() {
  const observers = [];
  class PO {
    constructor(cb) { this.cb = cb; observers.push(this); }
    observe(opts) { this.opts = opts; }
    disconnect() { this.off = true; }
    static supportedEntryTypes = ["longtask", "long-animation-frame"];
  }
  return { win: { PerformanceObserver: PO }, observers, emit: (entries) => { for (const o of observers) if (!o.off) o.cb({ getEntries: () => entries }); } };
}

test("slow log: observes long animation frames and keeps only moments of 200 ms or more, the last 100", () => {
  const f = fakeWin();
  const log = createSlowLog({ win: f.win, now: () => 60000 });
  assert.equal(log.start(), true);
  assert.equal(f.observers[0].opts.type, "long-animation-frame");
  f.emit([frame(100, SLOW_MS - 1), frame(200, SLOW_MS)]);
  assert.equal(log.moments().length, 1);
  const many = [];
  for (let i = 0; i < SLOW_CAP + 20; i += 1) many.push(frame(1000 + i * 300, 250));
  f.emit(many);
  assert.equal(log.moments().length, SLOW_CAP);
  assert.equal(log.moments()[SLOW_CAP - 1].at, 1000 + (SLOW_CAP + 19) * 300);
  log.stop();
  assert.equal(f.observers[0].off, true);
});

test("slow log: the report names script sources and Plexus jobs, never titles, block text, uids or the graph", () => {
  const f = fakeWin();
  const log = createSlowLog({
    win: f.win,
    now: () => 90000,
    context: () => ({ open: ["main from snapshot"], jobs: [{ name: "bg:derived", ms: 40 }, { name: "settle-part", ms: 12 }] }),
  });
  log.start();
  f.emit([frame(5000, 820, [
    { sourceURL: `https://roamresearch.com/js/main.abc.js?graph=${GRAPH}`, sourceFunctionName: "a", invoker: "FrameRequestCallback", invokerType: "user-callback", duration: 450, forcedStyleAndLayoutDuration: 30 },
    { sourceURL: "https://svyk.github.io/plexus-diagram/extension.js", sourceFunctionName: "mount", invoker: `DIV#block-input-${GRAPH}-abc123XYZ.onmousedown`, invokerType: "event-listener", duration: 48 },
    { sourceURL: "blob:https://roamresearch.com/0a1b2c", sourceFunctionName: "runQuery", invoker: `https://roamresearch.com/#/app/${GRAPH}/page/${encodeURIComponent(TITLE)}`, invokerType: "classic-script", duration: 300 },
    { sourceURL: "", sourceFunctionName: `title ${TITLE}`, invoker: "", invokerType: "", duration: 5 },
  ])]);
  const text = log.report({ version: "3.55.0", flags: { idleGate: false } });
  assert.match(text, /Plexus speed report 3\.55\.0/);
  assert.match(text, /\+5\.0 s, 820 ms, blocking 770 ms/);
  assert.match(text, /Roam core main\.abc\.js a\(\) via FrameRequestCallback 450 ms \(forced layout 30 ms\)/);
  assert.match(text, /extension 1 runQuery\(\) via classic-script 300 ms/);
  assert.match(text, /Plexus mount\(\) via DIV\.onmousedown 48 ms/);
  assert.match(text, /Plexus opening: main from snapshot/);
  assert.match(text, /Plexus jobs: bg:derived 40 ms, settle-part 12 ms/);
  assert.match(text, /Speed flags changed: idleGate off/);
  assert.equal(text.includes(GRAPH), false, "no graph name");
  assert.equal(text.includes("Private"), false, "no title text");
  assert.equal(text.includes("abc123XYZ"), false, "no element id");
  assert.equal(text.includes("#/app"), false, "no route");
});

test("slow log: falls back to long tasks when the browser has no long-animation-frame entries", () => {
  const f = fakeWin();
  f.win.PerformanceObserver.supportedEntryTypes = ["longtask"];
  const log = createSlowLog({ win: f.win });
  log.start();
  assert.equal(f.observers[0].opts.type, "longtask");
  f.emit([{ entryType: "longtask", startTime: 10, duration: 400, attribution: [{ containerType: "window" }] }]);
  assert.equal(log.moments()[0].kind, "task");
  assert.match(log.report(), /400 ms/);
});

test("slow log: 'Copy speed report' is in the commands sheet only (the palette and slash menus do not grow)", () => {
  const src = readFileSync(new URL("../src/feature.js", import.meta.url), "utf8");
  const sheetOnly = src.slice(src.indexOf("const sheetOnlyActions = ["), src.indexOf("];", src.indexOf("const sheetOnlyActions = [")));
  assert.match(sheetOnly, /\[commandLabel\("Copy speed report"\), copySpeedReportCommand\]/);
  const sheet = src.slice(src.indexOf("const sheetActions = ["), src.indexOf("];", src.indexOf("const sheetActions = [")));
  assert.equal(sheet.includes("Copy speed report"), false);
  assert.match(src, /createSlowLog\(/);
  // Memory only.
  const mod = readFileSync(new URL("../src/slow-log.js", import.meta.url), "utf8");
  for (const bad of ["fetch(", "localStorage", "sessionStorage", "indexedDB", "createBlock", "updateBlock", "XMLHttpRequest"]) assert.equal(mod.includes(bad), false, bad);
});
