// Speed Wave 7 R1: speed report v2. Repeating moments fold (R1-1), other extensions get names (R1-2), the gesture
// ledger (R1-3), replaced built-ins (R1-4), report layout (R1-5) and piece CSS in adopted stylesheets (R1-6).
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import test from "node:test";
import { checkBuiltins } from "../src/builtin-check.js";
import { createExtNames, nameFromBanner, nameFromTabTitle, NAME_MAX_BYTES } from "../src/ext-names.js";
import { bindPieceSheets, piecePreloadCss, pieceLoad, pieceTable, removePieceStyles } from "../src/piece-loader.js";
import { createSlowLog } from "../src/slow-log.js";
import { createSpeedLedger } from "../src/speed-ledger.js";

const frame = (startTime, duration, scripts = []) => ({ entryType: "long-animation-frame", startTime, duration, blockingDuration: 0, scripts });
const script = (over = {}) => ({ sourceURL: "blob:https://roamresearch.com/aaaa-1111", sourceFunctionName: "tick", invoker: "TimerHandler:setInterval", invokerType: "user-callback", duration: 250, sourceCharPosition: 1200, ...over });

test("R1-1: a 120 s timer that fires 50 times takes one slot and the 5 one-off moments all stay", () => {
  const log = createSlowLog({ now: () => 9e6 });
  const odd = [
    script({ sourceURL: "https://roamresearch.com/js/main.abc.js", sourceFunctionName: "a", invoker: "FrameRequestCallback", invokerType: "user-callback", sourceCharPosition: 10 }),
    script({ sourceURL: "https://svyk.github.io/plexus-diagram/extension.js", sourceFunctionName: "mount", invoker: "DIV.onclick", invokerType: "event-listener", sourceCharPosition: 9000 }),
    script({ sourceURL: "blob:https://roamresearch.com/bbbb-2222", sourceFunctionName: "x", sourceCharPosition: 40000 }),
    script({ sourceURL: "blob:https://roamresearch.com/cccc-3333", sourceFunctionName: "y", invoker: "DIV.onkeydown", invokerType: "event-listener", sourceCharPosition: 3 }),
    script({ sourceURL: "https://roamresearch.com/js/vendor.zzz.js", sourceFunctionName: "z", invoker: "", invokerType: "classic-script", sourceCharPosition: 77 }),
  ];
  // The timer's entries and the one-offs interleave in time.
  for (let i = 0; i < 50; i += 1) {
    log.take(frame(120000 * (i + 1), 255 + (i % 3), [script()]), "frame");
    if (i % 10 === 4) log.take(frame(120000 * (i + 1) + 7000, 400 + i, [odd[Math.floor(i / 10)]]), "frame");
  }
  assert.equal(log.moments().length, 5, "all five one-offs stay");
  const rep = log.repeating();
  assert.equal(rep.length, 1);
  assert.equal(rep[0].count, 50);
  assert.equal(Math.round(rep[0].period), 120000);
  assert.equal(rep[0].worstMs, 257);
  assert.equal(rep[0].how, "timer");
  const text = log.report({ version: "3.68.0" });
  assert.match(text, /Repeating causes, biggest total first/);
  assert.match(text, /every 120 s, 256 ms \(50 times, worst 257 ms/);
});

test("R1-1: irregular or unlike moments never fold, and a moment with no script has no cause to repeat", () => {
  const log = createSlowLog({});
  for (const at of [1000, 5000, 6000, 30000]) log.take(frame(at, 250, [script()]), "frame");
  for (let i = 0; i < 6; i += 1) log.take(frame(2000 + i * 300, 250), "frame");
  assert.equal(log.repeating().length, 0);
  assert.equal(log.moments().length, 10);
  const log2 = createSlowLog({});
  for (let i = 0; i < 4; i += 1) log2.take(frame(1000 + i * 1000, i % 2 ? 900 : 250, [script()]), "frame");
  assert.equal(log2.repeating().length, 0, "durations 250 and 900 are not one cause");
});

test("R1-1: a repeating cause takes one slot of the cap", () => {
  const log = createSlowLog({ cap: 10 });
  for (let i = 0; i < 40; i += 1) log.take(frame(60000 * (i + 1), 260, [script()]), "frame");
  for (let i = 0; i < 12; i += 1) log.take(frame(1000 + i * 37, 300 + i, [script({ sourceFunctionName: `f${i}`, sourceURL: "https://roamresearch.com/js/main.x.js", invoker: "", invokerType: "classic-script", sourceCharPosition: i * 9000 })]), "frame");
  assert.equal(log.repeating().length, 1);
  assert.equal(log.moments().length + log.repeating().length, 10);
});

test("R1-2: tabTitle and banner names are read, cleaned and nothing else is kept", () => {
  assert.equal(nameFromTabTitle('x;extensionAPI.settings.panel.create({tabTitle:"Last Year Today",settings:[]})'), "Last Year Today");
  assert.equal(nameFromTabTitle("{ tabTitle: 'Task Status Tags' }"), "Task Status Tags");
  assert.equal(nameFromTabTitle('tabTitle: "<img onerror=1>"'), "");
  assert.equal(nameFromBanner("/*!\n * Roam Caret v0.9.0\n * (c) someone\n */\nvar a;"), "Roam Caret");
  assert.equal(nameFromBanner("var a = 1; // tabTitle"), "");
});

function blobOf(text, size = text.length) {
  const calls = { head: 0, text: 0 };
  return { calls, blob: { size, head: async () => { calls.head += 1; return text.slice(0, 4096); }, text: async () => { calls.text += 1; return text; } } };
}

test("R1-2: a name is looked up once per blob, in a scheduled job, and shows in the report", async () => {
  const jobs = [];
  const blobs = new Map([["blob:https://roamresearch.com/aaaa-1111", blobOf(`${"x".repeat(5000)}tabTitle:"Last Year Today"`)]]);
  let fetched = 0;
  const names = createExtNames({ schedule: (fn) => { jobs.push(fn); return () => {}; }, fetchBlob: async (k) => { fetched += 1; return blobs.get(k).blob; } });
  const log = createSlowLog({ names, now: () => 1e6 });
  for (let i = 0; i < 4; i += 1) log.take(frame(120000 * (i + 1), 260, [script()]), "frame");
  assert.equal(fetched, 0, "nothing is fetched inside the observer callback");
  assert.equal(jobs.length, 1, "one job for the blob however many moments name it");
  jobs.shift()();
  await new Promise((r) => setTimeout(r, 5));
  while (jobs.length) { jobs.shift()(); await new Promise((r) => setTimeout(r, 5)); }
  assert.equal(fetched, 1);
  assert.equal(names.nameOf("blob:https://roamresearch.com/aaaa-1111"), "Last Year Today");
  const text = await log.reportFull({});
  assert.match(text, /Last Year Today: timer tick\(\), every 120 s, 260 ms/);
  assert.equal(text.includes("blob:"), false);
});

test("R1-2: no name found says another extension with its size, and a blob over 8 MB is never read whole", async () => {
  const small = blobOf("var a=1;".repeat(300));
  const big = blobOf(`${"x".repeat(5000)}tabTitle:"Hidden"`, NAME_MAX_BYTES + 10);
  const jobs = [];
  const names = createExtNames({ schedule: (fn) => { jobs.push(fn); return () => {}; }, fetchBlob: async (k) => (k.endsWith("big") ? big.blob : small.blob) });
  names.request("blob:https://x/small");
  names.request("blob:https://x/big");
  while (jobs.length) { jobs.shift()(); await new Promise((r) => setTimeout(r, 5)); }
  assert.equal(names.label("blob:https://x/small", 1), "another extension (2 kB)");
  assert.equal(big.calls.text, 0, "the whole text of a big blob is not read");
  assert.equal(names.nameOf("blob:https://x/big"), "", "no name from the head, none from the whole text");
  const failing = createExtNames({ schedule: (fn) => { fn(); return () => {}; }, fetchBlob: async () => { throw new Error("blocked"); } });
  failing.request("blob:https://x/none");
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(failing.label("blob:https://x/none", 3), "another extension 3");
});

test("R1-2: flag off requests nothing and the report keeps 'extension N'", () => {
  let asked = 0;
  const names = createExtNames({ enabled: () => false, schedule: () => { asked += 1; return () => {}; }, fetchBlob: async () => { throw new Error("no"); } });
  const log = createSlowLog({ names, now: () => 1 });
  log.take(frame(1000, 300, [script()]), "frame");
  assert.equal(asked, 0);
  assert.match(log.report(), /extension 1 tick\(\)/);
});

test("R1-3: the ledger counts frames, buckets and hitch ms per second without per-frame objects", () => {
  let t = 0;
  const ledger = createSpeedLedger({ now: () => t, raf: () => 1, caf: () => {}, frameMs: () => 4 });
  ledger.begin("pan drag");
  // 1x, 1x, 2x (8 ms), 6x (24 ms), 1x
  let ts = 100;
  for (const dt of [0, 4, 4, 8, 24, 4]) { ts += dt; ledger.frame(ts); }
  t = 1000;
  ledger.end();
  const [row] = ledger.snapshot();
  assert.equal(row.kind, "pan drag");
  assert.equal(row.frames, 5);
  assert.deepEqual(row.rel, { "1x": 3, "2x": 1, "3-4x": 0, "5-8x": 1, more: 0 });
  assert.equal(row.worst, 24);
  // hitch = (8 - 6) + (24 - 6) = 20 ms over 1 s
  assert.equal(row.hitchPerSec, 20);
  assert.equal(row.p50, 6);
  assert.equal(row.frameMs, 4);
});

test("R1-3: discrete inputs keep Event Timing percentiles, and frames of 50 ms and more are split by owner", () => {
  const ledger = createSpeedLedger({ now: () => 0, raf: () => 1, caf: () => {}, frameMs: () => 4 });
  for (const ms of [20, 22, 30, 36, 44, 70, 90, 150, 400, 20]) ledger.discrete("typing", ms);
  const log = createSlowLog({ ledger, now: () => 1 });
  ledger.begin("wheel or pinch zoom");
  log.take(frame(1000, 80, [script({ sourceURL: "https://roamresearch.com/js/main.x.js", invoker: "", invokerType: "classic-script", duration: 70 })]), "frame");
  log.take(frame(2000, 120, [script({ duration: 100 })]), "frame");
  log.take(frame(3000, 60, [script({ sourceURL: "https://svyk.github.io/plexus-diagram/extension.js", duration: 50 })]), "frame");
  log.take(frame(4000, 300, [script({ sourceURL: "https://svyk.github.io/plexus-diagram/extension.js", duration: 280 })]), "frame");
  ledger.end();
  log.take(frame(5000, 90, [script()]), "frame"); // no gesture: below 200 ms, not kept
  const typing = ledger.snapshot().find((r) => r.kind === "typing");
  assert.equal(typing.events, 10);
  assert.ok(typing.eventP50 >= 30 && typing.eventP50 <= 48, `p50 ${typing.eventP50}`);
  assert.ok(typing.eventP95 >= 300, `p95 ${typing.eventP95}`);
  assert.equal(typing.eventWorst, 400);
  const zoom = ledger.snapshot().find((r) => r.kind === "wheel or pinch zoom");
  assert.deepEqual(zoom.owners.map((o) => [o.owner, o.n]).sort(), [["Plexus", 2], ["Roam", 1], [`ext:blob:https://roamresearch.com/aaaa-1111`, 1]].sort());
  assert.equal(log.moments().length, 1, "only the 300 ms frame is a slow moment; 80, 120 and 60 ms are gesture hitches");
  assert.equal(log.gestureFrames().length, 3);
  const text = log.report({});
  assert.match(text, /Your gestures/);
  assert.match(text, /wheel or pinch zoom: 1 time/);
  assert.match(text, /slowest frames during gestures/);
  assert.match(text, /typing: 0 times; input p50/);
});

test("R1-3: window input starts and ends the gestures the ledger records", () => {
  const handlers = new Map();
  const timers = [];
  const win = { addEventListener: (t, fn) => handlers.set(t, fn), removeEventListener: (t) => handlers.delete(t) };
  const root = {};
  const inRoot = (extra = {}) => ({ closest: (sel) => (sel === ".pxd-root" ? root : extra[sel] ? root : null) });
  const ledger = createSpeedLedger({ win, now: () => 0, raf: () => 1, caf: () => {}, frameMs: () => 4, setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer: () => {} });
  ledger.attach();
  handlers.get("wheel")({ target: inRoot(), ctrlKey: true });
  assert.equal(ledger.live(), "wheel or pinch zoom");
  timers.at(-1)();
  assert.equal(ledger.live(), "");
  handlers.get("pointerdown")({ target: inRoot({ ".pxd-item": true }), button: 0, clientX: 0, clientY: 0 });
  assert.equal(ledger.live(), "", "a press is not a drag yet");
  handlers.get("pointermove")({ clientX: 30, clientY: 0 });
  assert.equal(ledger.live(), "card drag");
  handlers.get("pointerup")({});
  assert.equal(ledger.live(), "");
  handlers.get("wheel")({ target: { closest: () => null } });
  assert.equal(ledger.live(), "", "a wheel outside a board is not recorded");
  ledger.detach();
  assert.equal(handlers.size, 0);
});

test("R1-3: the display frame interval is the median of 20 requestAnimationFrame gaps when no frame clock is given", () => {
  const callbacks = [];
  const ledger = createSpeedLedger({ now: () => 0, raf: (fn) => { callbacks.push(fn); return callbacks.length; }, caf: () => {} });
  ledger.measure();
  let ts = 0;
  for (let i = 0; i < 25 && callbacks.length; i += 1) { ts += i === 3 ? 33 : 4.17; callbacks.shift()(ts); }
  assert.ok(Math.abs(ledger.frameInterval() - 4.17) < 0.01, `${ledger.frameInterval()}`);
  const text = createSlowLog({ ledger, now: () => 1 }).report({});
  assert.match(text, /Display about 240 Hz/);
});

test("R1-4: a replaced built-in is timed, named from the extension's source, and a native one is skipped", async () => {
  const fakeTrim = function trim() { /* patched by Fake Ext: slow path that does the work twice over */ return String(this).replace(/^\s+/, "").replace(/\s+$/, ""); };
  const g = {
    Function,
    String: { prototype: { trim: fakeTrim, trimStart: String.prototype.trimStart, trimEnd: String.prototype.trimEnd } },
    Array: { prototype: { sort: Array.prototype.sort } },
    JSON: { parse: JSON.parse },
    Promise,
    parseInt,
    parseFloat,
  };
  const calls = [];
  let t = 0;
  const now = () => { t += 1; return t; };
  const out = await checkBuiltins({ g, now, findSource: async (snippet) => { calls.push(snippet); return snippet.includes("patched by Fake Ext") ? "Fake Ext" : ""; } });
  assert.deepEqual(out.replaced.map((r) => r.name), ["String.prototype.trim"]);
  assert.equal(out.replaced[0].by, "Fake Ext");
  assert.equal(typeof out.replaced[0].slowdown, "number");
  assert.ok(calls.length >= 1);
  const log = createSlowLog({ builtins: async () => out, now: () => 1 });
  const text = await log.reportFull({});
  assert.match(text, /Replaced built-ins\n  String\.prototype\.trim: replaced, .* ms for 20,000 calls, .*x a plain loop, by Fake Ext/);
  assert.equal(/native code/.test(Function.prototype.toString.call(String.prototype.trim)), true, "the real built-ins were not touched");
});

test("R1-4: a replaced Function.prototype.toString stops the check", async () => {
  const g = { Function: { prototype: { toString: function toString() { return "x"; } } } };
  const out = await checkBuiltins({ g, now: () => 0 });
  assert.equal(out.toStringReplaced, true);
  assert.deepEqual(out.replaced, []);
});

test("R1-5: the report reads header, gestures, Plexus, Roam, other extensions, repeating causes, replaced built-ins", async () => {
  const ledger = createSpeedLedger({ now: () => 0, raf: () => 1, caf: () => {}, frameMs: () => 4 });
  ledger.discrete("typing", 40);
  const log = createSlowLog({ ledger, now: () => 5e4, builtins: async () => ({ replaced: [{ name: "JSON.parse", ms: 30, baseMs: 1, slowdown: 30, by: "" }], toStringReplaced: false }) });
  log.take(frame(1000, 300, [script({ sourceURL: "https://svyk.github.io/plexus-diagram/extension.js", invoker: "DIV.onclick", invokerType: "event-listener" })]), "frame");
  log.take(frame(2000, 300, [script({ sourceURL: "https://roamresearch.com/js/main.q.js", invoker: "", invokerType: "classic-script" })]), "frame");
  log.take(frame(3000, 300, [script({ sourceURL: "blob:https://roamresearch.com/qq-9", invoker: "", invokerType: "classic-script" })]), "frame");
  for (let i = 0; i < 4; i += 1) log.take(frame(10000 + i * 20000, 260, [script()]), "frame");
  const text = await log.reportFull({ version: "3.68.0", flags: { slowNames: false } });
  const order = ["Plexus speed report 3.68.0", "Speed flags changed: slowNames off", "Your gestures", "Plexus Diagram: 1 slow moment", "Roam: 1 slow moment", "Other extensions: 1 slow moment", "Repeating causes", "Replaced built-ins"];
  let last = -1;
  for (const s of order) { const i = text.indexOf(s); assert.ok(i > last, `${s} after the previous section`); last = i; }
  assert.match(text, /Taken 50\.0 s after the window started\. 4 slow moments of 200 ms or more/);
});

// R1-6
function fakePieceEnv() {
  const added = [];
  const doc = { adoptedStyleSheets: [{ other: "extension" }], head: { appendChild: (n) => added.push(n) }, createElement: (tag) => ({ tag, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, remove() { this.removed = true; } }) };
  class Sheet { replaceSync(css) { this.css = css; } }
  const saved = [globalThis.document, globalThis.CSSStyleSheet];
  globalThis.document = doc;
  globalThis.CSSStyleSheet = Sheet;
  return { doc, added, Sheet, restore: () => { [globalThis.document, globalThis.CSSStyleSheet] = saved; if (saved[0] === undefined) delete globalThis.document; if (saved[1] === undefined) delete globalThis.CSSStyleSheet; } };
}
const b64 = (text) => deflateRawSync(Buffer.from(text)).toString("base64");
const pieces = () => ({ one: { code: b64("return { run: 1 };"), css: b64(".pxd-one{top:0}"), roots: { run: "run" } }, two: { code: b64("return { run: 2 };"), css: b64(".pxd-two{top:0}"), roots: { run: "run" } } });

test("R1-6: a piece's CSS is an adopted stylesheet, no <head> child, and removal leaves other entries alone", () => {
  const env = fakePieceEnv();
  try {
    bindPieceSheets(() => true);
    pieceTable(pieces(), []);
    assert.equal(pieceLoad("one", "run"), 1);
    assert.equal(env.added.length, 0, "no <style> was appended to head");
    assert.equal(env.doc.adoptedStyleSheets.length, 2);
    assert.equal(env.doc.adoptedStyleSheets[1].css, ".pxd-one{top:0}");
    const foreign = { other: "late" };
    env.doc.adoptedStyleSheets = [...env.doc.adoptedStyleSheets, foreign];
    pieceLoad("one", "run");
    assert.equal(env.doc.adoptedStyleSheets.length, 3, "a second use adds nothing");
    removePieceStyles();
    assert.deepEqual(env.doc.adoptedStyleSheets.map((s) => s.other), ["extension", "late"]);
  } finally { removePieceStyles(); env.restore(); }
});

test("R1-6: without constructable sheets, or with the flag off, the <style> element stays", () => {
  const env = fakePieceEnv();
  try {
    pieceTable(pieces(), []);
    bindPieceSheets(() => false);
    pieceLoad("one", "run");
    assert.equal(env.added.length, 1);
    assert.equal(env.added[0].attrs["data-pxd-piece"], "one");
    assert.equal(env.doc.adoptedStyleSheets.length, 1);
    removePieceStyles();
    assert.equal(env.added[0].removed, true);
    bindPieceSheets(() => true);
    delete globalThis.CSSStyleSheet;
    pieceLoad("two", "run");
    assert.equal(env.added.length, 2);
  } finally { bindPieceSheets(() => true); removePieceStyles(); env.restore(); }
});

test("R1-6: the pieces' CSS is added at idle, one piece a call, and a later first use adds no sheet", () => {
  const env = fakePieceEnv();
  try {
    bindPieceSheets(() => true);
    pieceTable(pieces(), []);
    let part = null;
    piecePreloadCss((p) => { part = p; return () => {}; });
    assert.equal(env.doc.adoptedStyleSheets.length, 1, "nothing is added until the job runs");
    assert.equal(part(), false);
    assert.equal(env.doc.adoptedStyleSheets.length, 2);
    assert.equal(part(), true);
    assert.equal(env.doc.adoptedStyleSheets.length, 3);
    pieceLoad("one", "run");
    pieceLoad("two", "run");
    assert.equal(env.doc.adoptedStyleSheets.length, 3, "first use in a gesture adds no stylesheet");
    assert.equal(env.added.length, 0);
  } finally { removePieceStyles(); env.restore(); }
});
