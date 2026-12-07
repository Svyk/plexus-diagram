import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createDomStub } from "./fixtures/dom-stub.js";
import { runConvertAll, convertSummary, estimateSeconds, describeSeconds } from "../src/model/convert-run.js";
import { createPacer } from "../src/model/convert-all.js";
import { createConvertDialog } from "../src/view/convert-dialog.js";

function fakePacer() {
  const takes = [];
  return { takes, take: async (n) => { takes.push(n); } };
}

function fakeHold() {
  const log = [];
  return {
    log,
    wait: async (opts) => { log.push(["wait", opts.keepGuard === true, typeof opts.abort === "function"]); },
    release: () => { log.push(["release"]); },
  };
}

const items = (n) => Array.from({ length: n }, (_, i) => ({ uid: `d${i}`, writes: 10 + i, kind: "native" }));

test("one diagram at a time: pacer takes each write count, sync hold between diagrams, released once at the end", async () => {
  const pacer = fakePacer();
  const hold = fakeHold();
  const order = [];
  const marked = [];
  const progress = [];
  const out = await runConvertAll({
    items: items(3),
    pacer,
    hold,
    convert: async (uid) => { order.push(uid); },
    onConverted: (uid) => marked.push(uid),
    onProgress: (p) => progress.push(p.index),
  });
  assert.deepEqual(order, ["d0", "d1", "d2"]);
  assert.deepEqual(pacer.takes, [10, 11, 12]);
  assert.deepEqual(hold.log, [["wait", true, true], ["wait", true, true], ["release"]], "no wait before the first, the guard kept until release");
  assert.deepEqual(marked, ["d0", "d1", "d2"]);
  assert.deepEqual(out, { converted: ["d0", "d1", "d2"], failed: [], left: [], stopped: false });
  assert.deepEqual(progress, [0, 1, 2, 3]);
});

test("Stop finishes the diagram in hand and leaves the rest as they were", async () => {
  let stop = false;
  const hold = fakeHold();
  const out = await runConvertAll({
    items: items(4),
    pacer: fakePacer(),
    hold,
    shouldStop: () => stop,
    convert: async (uid) => { if (uid === "d1") stop = true; },
  });
  assert.deepEqual(out.converted, ["d0", "d1"]);
  assert.deepEqual(out.left, ["d2", "d3"]);
  assert.equal(out.stopped, true);
  assert.deepEqual(hold.log.at(-1), ["release"], "the beforeunload guard comes down after a stop too");
});

test("a diagram that fails stays as it was, is not marked enhanced, and the run goes on", async () => {
  const marked = [];
  const out = await runConvertAll({
    items: items(3),
    pacer: fakePacer(),
    hold: fakeHold(),
    convert: async (uid) => { if (uid === "d1") throw new Error("pull failed"); },
    onConverted: (uid) => marked.push(uid),
  });
  assert.deepEqual(out.converted, ["d0", "d2"]);
  assert.deepEqual(out.failed, [{ uid: "d1", error: "pull failed" }]);
  assert.deepEqual(marked, ["d0", "d2"]);
});

test("with the real pacer a run over the bucket waits out the debt on the fake clock", async () => {
  let t = 0;
  const slept = [];
  const pacer = createPacer({ perMinute: 600, now: () => t, sleep: async (ms) => { slept.push(ms); t += ms; } });
  const out = await runConvertAll({
    items: [{ uid: "a", writes: 500 }, { uid: "b", writes: 300 }],
    pacer,
    hold: null,
    convert: async () => {},
  });
  assert.deepEqual(out.converted, ["a", "b"]);
  assert.equal(slept.reduce((a, b) => a + b, 0), 20000, "200 writes past a 600 bucket at 10 a second");
});

test("summary counts shapes, empty boards, skipped ones and the time", () => {
  const plan = {
    items: [{ uid: "a", kind: "native" }, { uid: "b", kind: "v06" }, { uid: "c", kind: "roam" }, { uid: "d", kind: "empty" }],
    writes: 1800,
    skipped: [{ uid: "x", reason: "restored" }, { uid: "y", reason: "unreadable" }, { uid: "z", reason: "plexus" }],
  };
  const s = convertSummary(plan);
  assert.deepEqual({ ...s, seconds: undefined }, { count: 4, shapes: 2, empty: 2, writes: 1800, restored: 1, unreadable: 1, seconds: undefined });
  assert.equal(s.seconds, estimateSeconds(1800, 4));
  assert.equal(estimateSeconds(1800, 4), 122);
  assert.equal(describeSeconds(30), "under a minute");
  assert.equal(describeSeconds(122), "about 2 minutes");
});

test("dialog: counts, Convert, progress with Stop, result, then Close removes it with its listeners", () => {
  const stub = createDomStub({});
  const restore = stub.install();
  try {
    const calls = [];
    const before = stub.listenerCount();
    const dlg = createConvertDialog({
      doc: stub.document,
      onConvert: () => calls.push("convert"),
      onStop: () => calls.push("stop"),
      onClose: () => calls.push("close"),
    });
    assert.equal(dlg.phase(), "plan");
    assert.ok(stub.document.body.textContent.includes("Reading the diagrams"));
    dlg.setPlan({ items: items(2), writes: 21, skipped: [{ uid: "x", reason: "restored" }] });
    assert.equal(dlg.phase(), "ready");
    const text = dlg.root.textContent;
    assert.ok(text.includes("2 diagrams: 2 with Roam shapes, 0 empty."), text);
    assert.ok(text.includes("21 writes to the graph, under a minute."), text);
    assert.ok(text.includes("Skipped: 1 diagram restored to Roam's diagram on purpose."), text);
    const [cancel, go] = Array.from(dlg.root.querySelectorAll("button"));
    stub.dispatch(go, "click", { button: 0 });
    assert.equal(dlg.phase(), "running");
    assert.equal(cancel.textContent, "Stop");
    dlg.progress({ index: 0, total: 2 });
    assert.ok(dlg.root.textContent.includes("Converting 1 of 2"));
    stub.dispatch(cancel, "click", { button: 0 });
    assert.equal(dlg.phase(), "stopping");
    stub.dispatch(dlg.root, "keydown", { key: "Escape" });
    assert.equal(dlg.isOpen(), true, "Esc does not close while a run is stopping");
    dlg.finish({ converted: ["d0"], left: ["d1"] });
    assert.ok(dlg.root.textContent.includes("Converted 1 diagram."));
    assert.ok(dlg.root.textContent.includes("Stopped: 1 diagram left as it was."));
    assert.equal(cancel.textContent, "Close");
    stub.dispatch(cancel, "click", { button: 0 });
    assert.deepEqual(calls, ["convert", "stop", "close"]);
    assert.equal(dlg.isOpen(), false);
    assert.equal(dlg.root.parentElement ?? null, null);
    assert.equal(stub.listenerCount(), before);
  } finally { restore(); }
});

test("dialog: nothing to convert says so and only offers Close; Esc closes", () => {
  const stub = createDomStub({});
  const restore = stub.install();
  try {
    let closed = 0;
    const dlg = createConvertDialog({ doc: stub.document, onClose: () => { closed += 1; } });
    dlg.setPlan({ items: [], writes: 0, skipped: [] });
    assert.equal(dlg.phase(), "done");
    assert.ok(dlg.root.textContent.includes("Every diagram is already a Plexus board."));
    stub.dispatch(dlg.root, "keydown", { key: "Escape" });
    assert.equal(closed, 1);
    dlg.close();
    assert.equal(closed, 1, "close runs once");
  } finally { restore(); }
});

// ---- A4: Stop and unload stop at once ----

test("A4: Stop set inside the sync hold converts nothing more: the diagram in hand and the rest are left", async () => {
  let stop = false;
  const pacer = fakePacer();
  const order = [];
  const marked = [];
  const out = await runConvertAll({
    items: items(3),
    pacer,
    hold: { wait: async () => { stop = true; }, release() {} },
    shouldStop: () => stop,
    convert: async (uid) => { order.push(uid); },
    onConverted: (uid) => marked.push(uid),
  });
  assert.deepEqual(order, ["d0"]);
  assert.deepEqual(marked, ["d0"]);
  assert.deepEqual(pacer.takes, [10], "no take for a diagram that will not run");
  assert.deepEqual(out, { converted: ["d0"], failed: [], left: ["d1", "d2"], stopped: true });
});

function pacedRun({ stopAtMs, label }) {
  let t = 0;
  const slept = [];
  let stop = false;
  const sleep = async (ms) => { slept.push(ms); t += ms; if (t >= stopAtMs) stop = true; };
  const pacer = createPacer({ perMinute: 600, now: () => t, sleep });
  const order = [];
  const marked = [];
  return runConvertAll({
    items: [{ uid: "a", writes: 600 }, { uid: "b", writes: 300 }, { uid: "c", writes: 10 }],
    pacer,
    hold: null,
    shouldStop: () => stop,
    convert: async (uid) => { order.push(uid); },
    onConverted: (uid) => marked.push(uid),
  }).then((out) => ({ out, order, marked, slept, waited: slept.reduce((a, b) => a + b, 0), label }));
}

test("A4: Stop during the pacer wait ends the wait within 300 ms and converts nothing more", async () => {
  const r = await pacedRun({ stopAtMs: 1000, label: "stop" });
  assert.deepEqual(r.order, ["a"]);
  assert.deepEqual(r.marked, ["a"]);
  assert.deepEqual(r.out.left, ["b", "c"]);
  assert.equal(r.out.stopped, true);
  assert.ok(r.waited <= 1000 + 300, `waited ${r.waited} ms of a 30 s refill`);
  assert.ok(r.slept.every((ms) => ms <= 300), "each sleep is short enough to notice Stop");
});

test("A4: an unload during the pacer wait does the same: nothing converted, nothing marked after it", async () => {
  // Start code's shouldStop is `stop || stopped`; stopped is set by the unload, and onConverted marks only while not stopped.
  let t = 0;
  let unloaded = false;
  const marked = [];
  const order = [];
  const pacer = createPacer({ perMinute: 600, now: () => t, sleep: async (ms) => { t += ms; if (t >= 400) unloaded = true; } });
  const out = await runConvertAll({
    items: [{ uid: "a", writes: 600 }, { uid: "b", writes: 300 }],
    pacer,
    shouldStop: () => unloaded,
    convert: async (uid) => { order.push(uid); },
    onConverted: (uid) => { if (!unloaded) marked.push(uid); },
  });
  assert.deepEqual(order, ["a"]);
  assert.deepEqual(marked, ["a"]);
  assert.deepEqual(out.left, ["b"]);
  assert.ok(t <= 400 + 300, `the wait ended ${t} ms in`);
});

test("A4: a take that gives up takes nothing from the bucket; without abort the pacer sleeps as before", async () => {
  let t = 0;
  const slept = [];
  const pacer = createPacer({ perMinute: 600, now: () => t, sleep: async (ms) => { slept.push(ms); t += ms; } });
  assert.equal(await pacer.take(600), true);
  assert.equal(await pacer.take(100, { abort: () => true }), false);
  assert.equal(Math.round(pacer.tokens), 0);
  await pacer.take(100);
  assert.deepEqual(slept, [10000], "one sleep without abort");
});

test("A4: start code marks nothing enhanced after an unload and closes the dialog on unload", () => {
  const src = readFileSync(new URL("../src/feature.js", import.meta.url), "utf8");
  const body = src.slice(src.indexOf("async function convertAllCommand"), src.indexOf("dialog.finish(", src.indexOf("async function convertAllCommand")));
  assert.match(body, /shouldStop: \(\) => stop \|\| stopped \|\| !active\(\),/);
  assert.match(body, /onConverted: \(uid\) => \{ if \(!stopped\) markEnhanced\(uid\); \}/);
  assert.match(body, /if \(stopped\) return;/);
  assert.match(src, /lifecycle\.add\(\(\) => \{\s*convertAllDialog\?\.close\(\);/);
});

test("R3-C3 dialog: focus stays on a visible control inside it through every phase", () => {
  const stub = createDomStub({});
  const restore = stub.install();
  try {
    const dlg = createConvertDialog({ doc: stub.document });
    const [cancel, go] = Array.from(dlg.root.querySelectorAll("button"));
    const inside = () => dlg.root.contains(stub.document.activeElement);
    assert.ok(stub.document.activeElement === cancel, "on mount, while the plan is read");
    dlg.setPlan({ items: items(2), writes: 21, skipped: [] });
    assert.ok(stub.document.activeElement === go);
    stub.dispatch(go, "click", { button: 0 });
    assert.equal(go.style.display, "none");
    assert.ok(stub.document.activeElement === cancel, "the hidden Convert hands focus to Stop");
    stub.dispatch(cancel, "click", { button: 0 });
    assert.ok(inside(), "stopping: focus stays in the dialog");
    dlg.finish({ converted: ["d0"] });
    assert.ok(stub.document.activeElement === cancel, "the result: Close has focus");
    const down = stub.dispatch(dlg.root, "mousedown", { button: 0 });
    assert.equal(down.defaultPrevented, true, "a press on the dialog's background does not take focus out of it");
    const onButton = stub.dispatch(cancel, "mousedown", { button: 0 });
    assert.equal(onButton.defaultPrevented, false);
    dlg.close();
  } finally { restore(); }
});

test("R3-C3 dialog: nothing to convert and a failure leave focus on Close", () => {
  const stub = createDomStub({});
  const restore = stub.install();
  try {
    const empty = createConvertDialog({ doc: stub.document });
    empty.setPlan({ items: [], writes: 0, skipped: [] });
    assert.ok(stub.document.activeElement === empty.root.querySelectorAll("button")[0]);
    empty.close();
    const failed = createConvertDialog({ doc: stub.document });
    stub.document.body.focus?.();
    stub.document.activeElement = stub.document.body;
    failed.fail("Convert all could not start.");
    assert.ok(stub.document.activeElement === failed.root.querySelectorAll("button")[0]);
    failed.close();
  } finally { restore(); }
});

test("R3-C3 dialog: Esc anywhere reaches the dialog while it is open, and its window listener goes with it", () => {
  const stub = createDomStub({});
  const restore = stub.install();
  try {
    const before = stub.listenerCount();
    let closed = 0;
    let behind = 0;
    stub.window.addEventListener("keydown", () => { behind += 1; });
    const counted = stub.listenerCount();
    const dlg = createConvertDialog({ doc: stub.document, onClose: () => { closed += 1; } });
    dlg.setPlan({ items: items(1), writes: 3, skipped: [] });
    stub.dispatch(dlg.root.querySelectorAll("button")[1], "click", { button: 0 });
    stub.document.activeElement = stub.document.body;
    const running = stub.dispatch(stub.document.body, "keydown", { key: "Escape" });
    assert.equal(closed, 0, "Esc is ignored while converting, as before");
    assert.equal(running.defaultPrevented, false);
    dlg.finish({ converted: ["d0"] });
    stub.document.activeElement = stub.document.body;
    const esc = stub.dispatch(stub.document.body, "keydown", { key: "Escape" });
    assert.equal(closed, 1, "Esc on the page closes the finished dialog");
    assert.equal(esc.defaultPrevented, true);
    assert.equal(esc.propagationStopped, true, "the key is the dialog's: nothing behind it sees it");
    assert.equal(behind, 1, "only the ignored Esc went on");
    assert.equal(stub.listenerCount(), counted, "the dialog's window listener is gone");
    assert.ok(counted > before);
  } finally { restore(); }
});
