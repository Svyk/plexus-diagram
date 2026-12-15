// Poster P4: the Lift a photo run and dialog. Nothing is written before Apply; Apply is one undo step; re-lifts see
// what is already lifted; the bugs roam-plexus hit (stale runs, a dialog closed by someone else, typed text lost on a
// re-run, a fingerprint for a failed write, a refresh with its own undo step) each have a case.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { sheetRecord, sheetsOnBoard, recordView } from "../src/model/print-sheet.js";
import { FOREIGN_TEXT } from "../src/model/lift-apply.js";
import { NO_SIZE_TEXT, SUSPECT_TEXT, TOO_MUCH_INK_TEXT, countsText, keepNoteTexts, openLift, originalCache, serialRenders } from "../src/view/lift-dialog.js";
import { isTextEntryTarget } from "../src/view/cards.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => resetSessions());

const made = new Date(2026, 11, 14, 9).getTime();
// Letter paper over world (0, 0)-(215.9, 279.4): one world unit per mm.
const PAPER = { x: 0, y: 0, w: 215.9, h: 279.4 };
const SHEET = { w: 215.9, h: 279.4 };
const stroke = (x0, y0, x1, y1) => ({ points: [{ x: x0, y: y0, p: 0.5 }, { x: x1, y: y1, p: 0.5 }], width: 0.5, color: "#202020" });
const H = [2, 0, 0, 0, 2, 0, 0, 0, 1];

async function setup({ records = [{ id: 11 }] } = {}) {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [{ uid: "card1", string: "alpha", props: { plexus: { x: 150, y: 200, w: 60, h: 40 } } }] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  await session.writeSheets({ targetUid: "b1", records: records.map((r) => sheetRecord({ id: r.id, kind: r.kind || "board", rect: PAPER, paper: "letter", w: SHEET.w, h: SHEET.h, made, print: { area: "board", theme: "light", background: "transparent", padding: 0, margin: "narrow" } })) });
  const rec = sheetsOnBoard(host, "b1")[0];
  return { fake, host, session, rec };
}

// A lift that reports the sheet, asks for the original, and hands back `strokes` (and `marks`, `highlights`).
function fakeLift(out = {}, calls = []) {
  return async (_photo, opts) => {
    calls.push(opts);
    const info = { sheetId: out.sheetId ?? 11, codeOk: out.codeOk ?? true, codeGuess: out.codeGuess ?? false, marked: true, corners: [] };
    await opts.renderOriginal(40, 52, info);
    return { ok: true, reason: "", marked: true, codeOk: info.codeOk, sheetId: info.sheetId, codeGuess: info.codeGuess, sheet: SHEET, corners: [], H, strokes: out.strokes || [stroke(10, 10, 20, 12)], highlights: out.highlights || [], ...(out.marks ? { marks: out.marks } : {}), ...(out.extra || {}) };
  };
}

function start(env, stub, over = {}) {
  const run = openLift({
    doc: stub.document,
    win: stub.window,
    host: env.host,
    kind: "board",
    targetUid: "b1",
    photo: { size: 1, type: "image/jpeg" },
    session: env.session,
    board: () => env.session.board,
    rects: () => {
      const m = new Map();
      for (const item of env.session.board.items.values()) m.set(item.uid, { x: item.x, y: item.y, w: item.w, h: item.h });
      return m;
    },
    blockText: (uid) => env.host.blockString?.(uid) || "",
    decode: async () => ({ width: 400, height: 520, data: new Uint8ClampedArray(400 * 520 * 4) }),
    raster: async (_svg, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    lift: fakeLift(),
    keepPhotos: false,
    mount: (el) => stub.document.body.append(el),
    now: () => made,
    ...over,
  });
  return run;
}

test("nothing is written until Apply, then the ink lands as one undo step with its fingerprint", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const writesBefore = env.host.stats.writes;
    const run = start(env, stub);
    await run.ready;
    assert.equal(env.host.stats.writes, writesBefore, "opening and lifting write nothing");
    assert.equal(run.state.plan.ink.length, 1);
    const apply = run.el.querySelector(".pxd-lift-dialog__apply");
    assert.equal(apply.disabled, false);
    await run.apply();
    const inks = [...env.session.board.items.values()].filter((i) => i.ink);
    assert.equal(inks.length, 1);
    assert.equal(inks[0].lift.sheet, env.rec.uid);
    assert.equal(inks[0].lift.layer, "ink");
    assert.equal(inks[0].lift.fp.length, 1);
    assert.equal(env.host.stats.lastAction.writes, 1, "one ink item, one undo step");
    assert.equal(await run.done, "applied");
  } finally { restore(); }
});

test("a second photo of the same sheet shows Already lifted and leaves nothing to apply; Undo makes it liftable", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const first = start(env, stub);
    await first.ready;
    await first.apply();
    const again = start(env, stub);
    await again.ready;
    assert.deepEqual(again.state.plan.already, ["p1"]);
    assert.equal(again.el.querySelector(".pxd-lift-dialog__apply").disabled, true);
    assert.match(again.el.querySelector(".pxd-lift-dialog__counts").textContent, /Already lifted: 1/);
    again.close();
    const ink = [...env.session.board.items.values()].find((i) => i.ink);
    await env.host.deleteBlock(ink.uid);
    const third = start(env, stub);
    await third.ready;
    assert.deepEqual(third.state.plan.already, []);
    assert.equal(third.el.querySelector(".pxd-lift-dialog__apply").disabled, false);
    third.close();
  } finally { restore(); }
});

test("typed note text survives a strength re-run; the note becomes a note card", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const marks = [{ id: "m1", kind: "note", color: "#202020", box: { x: 0.05, y: 0.03, w: 0.05, h: 0.02 }, strokes: [0] }];
    const run = start(env, stub, { lift: fakeLift({ marks }) });
    await run.ready;
    const input = run.el.querySelector("[data-note=\"m1\"]");
    assert.ok(input, "a text field per note");
    assert.equal(isTextEntryTarget(input), true);
    run.change({ reason: "text", id: "m1", text: "call Lori", done: true });
    run.change({ reason: "strength", strength: 80 });
    await run.ready;
    assert.equal(run.state.texts.get("m1"), "call Lori");
    assert.equal(run.el.querySelector("[data-note=\"m1\"]").value, "call Lori");
    await run.apply();
    const note = [...env.session.board.items.values()].find((i) => i.lift?.layer === "note");
    assert.ok(note);
    assert.equal(env.host.blockString(note.uid), "call Lori");
  } finally { restore(); }
});

test("a re-run that starts while one is lifting drops the older result", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    let release = null;
    let n = 0;
    const slow = fakeLift({ strokes: [stroke(10, 10, 20, 12)] });
    const lift = async (photo, opts) => {
      n += 1;
      if (n === 1) {
        await new Promise((resolve) => { release = resolve; });
        return { ...(await slow(photo, opts)), strokes: [stroke(10, 10, 20, 12), stroke(150, 10, 160, 12)] };
      }
      return slow(photo, opts);
    };
    const run = start(env, stub, { lift });
    while (!release) await new Promise((resolve) => setImmediate(resolve));
    const second = run.rerun("strength");
    release();
    await second;
    await run.ready;
    assert.equal(run.state.plan.ink.length, 1, "the newer run's single stroke, not the stale run's two");
    run.close();
  } finally { restore(); }
});

test("renders run one at a time and a stale queued render is skipped", async () => {
  const runs = serialRenders();
  const order = [];
  let release = null;
  const a = runs(() => new Promise((resolve) => { order.push("a"); release = resolve; }));
  let stale = false;
  const b = runs(async () => { order.push("b"); }, () => stale);
  const c = runs(async () => { order.push("c"); });
  stale = true;
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(order, ["a"]);
  release();
  await a;
  await assert.rejects(b, /stale/);
  await c;
  assert.deepEqual(order, ["a", "c"]);
  let drawn = 0;
  const cache = originalCache(async () => { drawn += 1; return {}; });
  const rec = { uid: "r" };
  await cache.get(rec, 10, 10);
  await cache.get(rec, 10, 10);
  await cache.get(rec, 20, 10);
  assert.equal(drawn, 2);
});

test("closing from outside (the board going away) ends the run; a late result paints nothing", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    let release = null;
    let closedWith = "";
    const run = start(env, stub, {
      lift: async (photo, opts) => { await new Promise((resolve) => { release = resolve; }); return fakeLift()(photo, opts); },
      onClose: (why) => { closedWith = why; },
    });
    while (!release) await new Promise((resolve) => setImmediate(resolve));
    const el = run.el;
    run.close();
    assert.equal(await run.done, "closed");
    assert.equal(closedWith, "closed");
    assert.equal(el.parentElement, null);
    release();
    await run.ready;
    assert.equal(run.state.plan, null);
  } finally { restore(); }
});

test("the record lists only highlight blocks that landed; a failed write leaves no fingerprint", async () => {
  const env = await setup();
  const res = await env.session.writeLift({
    sheetUid: env.rec.uid,
    external: [
      { uid: "hlBad", parentUid: "no-such-parent", string: "x #h/yellow" },
      { uid: "hlBadKid", parentUid: "hlBad", string: "note" },
      { uid: "hlGood", parentUid: "b1", string: "y #h/yellow" },
    ],
    landing: [{ uid: "hlBad", fp: { k: "h", b: [1, 1, 1, 1] } }, { uid: "hlBadKid", fp: { k: "n", b: [2, 2, 1, 1] } }, { uid: "hlGood", fp: { k: "h", b: [3.26, 3, 1, 1] } }],
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.landed, ["hlGood"]);
  assert.equal(env.fake.has("hlBadKid"), false, "a child of a failed write is skipped");
  const rec = sheetsOnBoard(env.host, "b1")[0];
  assert.deepEqual(rec.lifted, [{ k: "h", b: [3.5, 3, 1, 1], uid: "hlGood" }]);
});

test("the kept photo goes under the sheet record in the same undo step", async () => {
  const env = await setup();
  env.fake.setUpload(async () => "https://firebasestorage.googleapis.com/x/photo.jpg.enc");
  const res = await env.session.writeLift({ sheetUid: env.rec.uid, items: [], photo: { file: { name: "p.jpg" } }, dateTitle: "December 14th, 2026" });
  assert.equal(res.ok, true);
  const kids = env.fake.children(env.rec.uid);
  assert.equal(kids.length, 1);
  assert.equal(env.fake.block(kids[0]).string, "![Lifted photo](https://firebasestorage.googleapis.com/x/photo.jpg.enc) [[December 14th, 2026]]");
  assert.deepEqual([...env.session.board.items.keys()], ["card1"], "the photo is not a card");
});

test("a PDF sheet: Apply writes pen notes on the page, repaints its clippings without another undo step", async () => {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [{ uid: "pdf1", string: "{{[[pdf]]: https://x/a.pdf}}", props: { plexus: { x: 0, y: 0, w: 200, h: 100 } } }] });
  fake.seedPage({ title: "https://x/a.pdf", uid: "pdfpage" });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  await session.writeSheets({ targetUid: "pdf1", records: [sheetRecord({ id: 21, kind: "pdf", page: { pdfUrl: "https://x/a.pdf", pageIndex: 1 }, box: { x: 10, y: 10, w: 195.9, h: 259.4 }, paper: "letter", w: SHEET.w, h: SHEET.h, made })] });
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const refreshed = [];
    const run = openLift({
      doc: stub.document, win: stub.window, host, kind: "pdf", targetUid: "pdf1", photo: { size: 1 }, session,
      decode: async () => ({ width: 400, height: 520, data: new Uint8ClampedArray(4) }),
      raster: async (_svg, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      renderImage: async () => ({ href: "data:image/png;base64,AAAA", strokes: [] }),
      pageText: async () => ({ width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800], items: [] }),
      pdfPageUid: () => "pdfpage", authorTitle: () => "Svy", contentHash: () => "",
      refreshClips: (uid) => { refreshed.push([uid, host.stats.writes]); },
      lift: fakeLift({ sheetId: 21, strokes: [stroke(50, 50, 60, 52)] }), keepPhotos: false,
      mount: (el) => stub.document.body.append(el), now: () => made,
    });
    await run.ready;
    assert.equal(run.state.plan.penNotes.length, 1);
    await run.apply();
    // Notes by, the day, the pen highlight and its ink child, then the record's `lifted`.
    assert.equal(host.stats.lastAction.writes, 5);
    assert.deepEqual(refreshed.map((r) => r[0]), ["pdf1"]);
    assert.equal(refreshed[0][1], host.stats.writes, "the repaint wrote nothing");
    const rec = sheetsOnBoard(host, "pdf1")[0];
    assert.equal(rec.lifted.length, 1);
    assert.equal(rec.lifted[0].k, "p");
  } finally { restore(); }
});

test("a sheet printed from a Roam Plexus drawing: the dialog says so and offers nothing", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    // A roam-plexus record: kind excalidraw, same id as the one the code reads.
    await env.host.updateProps(env.rec.uid, { sheet: { id: 11, kind: "excalidraw", paper: "letter", w: SHEET.w, h: SHEET.h, made, sceneRect: PAPER } });
    const run = start(env, stub);
    await run.ready;
    assert.equal(run.el.querySelector(".pxd-lift-dialog__status").textContent, FOREIGN_TEXT);
    assert.equal(run.el.querySelector(".pxd-lift-dialog__apply").disabled, true);
    run.close();
  } finally { restore(); }
});

test("small pieces: counts line, note texts by id, the record's view keeps its margin", () => {
  assert.equal(countsText({ pen: 2, highlights: 1, notes: 0, arrows: 0 }, 3), "Apply adds 2 pen marks, 1 highlight. Already lifted: 3");
  assert.equal(countsText({ pen: 0, highlights: 0, notes: 0, arrows: 0 }), "Nothing new to add");
  const kept = keepNoteTexts(new Map([["m1", "a"]]), [{ id: "m1", kind: "note" }, { id: "m2", kind: "note" }]);
  assert.deepEqual([...kept], [["m1", "a"], ["m2", ""]]);
  const narrow = recordView({ rect: PAPER, w: SHEET.w, h: SHEET.h, print: { margin: "narrow" } });
  const none = recordView({ rect: PAPER, w: SHEET.w, h: SHEET.h, print: { margin: "none" } });
  assert.ok(none.w > narrow.w);
});

test("the lift gets this board's sheet ids; a guessed code shows the matched sheet, says so, keeps the picker open and applies nothing", async () => {
  const env = await setup({ records: [{ id: 11 }, { id: 12 }] });
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const calls = [];
    const writesBefore = env.host.stats.writes;
    const run = start(env, stub, { lift: fakeLift({ codeOk: false, codeGuess: true, sheetId: 12 }, calls) });
    await run.ready;
    assert.deepEqual(calls[0].knownIds.slice().sort(), [11, 12]);
    const line = run.el.querySelector(".pxd-lift-dialog__sheet").textContent;
    assert.match(line, /\(sheet C\)/);
    assert.match(line, /\(code partly read\)/);
    assert.equal(run.state.record.id, 12);
    assert.equal(run.el.querySelector(".pxd-lift-dialog__pick").hidden, false, "the sheet picker is open");
    assert.equal(env.host.stats.writes, writesBefore, "nothing is applied silently");
    assert.equal(run.state.applying, false);
    // A read code says nothing of the kind.
    const clean = start(env, stub, { lift: fakeLift({ sheetId: 12 }) });
    await clean.ready;
    assert.doesNotMatch(clean.el.querySelector(".pxd-lift-dialog__sheet").textContent, /partly/);
    clean.close();
    run.close();
  } finally { restore(); }
});

test("a suspect result warns, keeps Apply enabled and shows the corner handles; a wide result needs no message", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const corners = [{ x: 10, y: 10 }, { x: 390, y: 10 }, { x: 390, y: 510 }, { x: 10, y: 510 }];
    const run = start(env, stub, { lift: fakeLift({ extra: { reason: "not-lined-up", suspect: true, corners } }) });
    await run.ready;
    assert.equal(SUSPECT_TEXT, "The photo did not line up with the sheet. Check the result before you apply it.");
    assert.equal(run.el.querySelector(".pxd-lift-dialog__status").textContent, SUSPECT_TEXT);
    assert.equal(run.el.querySelector(".pxd-lift-dialog__apply").disabled, false, "the ink is kept, Apply stays on");
    assert.equal(run.el.querySelectorAll("[data-corner]").length, 4, "the corner handles show");
    assert.equal(run.el.querySelector(".pxd-lift-dialog__retry").hidden, false);
    run.close();
    const wide = start(env, stub, { lift: fakeLift({ extra: { wide: true } }) });
    await wide.ready;
    assert.equal(wide.el.querySelector(".pxd-lift-dialog__status").textContent, "");
    assert.equal(wide.el.querySelectorAll("[data-corner]").length, 0);
    wide.close();
  } finally { restore(); }
});

test("the Other toggle starts off; on, the filled regions show over the photo and Apply writes each as a translucent ink item", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const other = [{ box: { x: 0.5, y: 0.5, w: 0.1, h: 0.1 }, color: "#d83b3b", area: 40 }];
    const run = start(env, stub, { lift: fakeLift({ extra: { other } }) });
    await run.ready;
    const box = run.el.querySelector("[data-toggle=\"other\"]");
    assert.equal(box.checked, false);
    assert.equal(run.state.plan.ink.some((g) => g.other), false);
    assert.equal(run.el.querySelectorAll(".pxd-lift-dialog__band").length, 0);
    run.change({ reason: "toggles", toggles: { other: true } });
    assert.equal(run.el.querySelector("[data-toggle=\"other\"]").checked, true);
    assert.equal(run.el.querySelectorAll(".pxd-lift-dialog__band").length, 1);
    assert.match(run.el.querySelector(".pxd-lift-dialog__counts").textContent, /1 other mark/);
    await run.apply();
    const band = [...env.session.board.items.values()].find((i) => i.lift?.layer === "band");
    assert.ok(band, "the region landed as a band ink item");
    assert.equal(band.lift.fp[0].k, "o");
  } finally { restore(); }
});

test("a note with nothing typed lands as a card with one empty line per handwriting row", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const rows = [0.03, 0.05, 0.07, 0.09].map((y) => ({ x: 0.05, y, w: 0.2, h: 0.015 }));
    const marks = [{ id: "m1", kind: "note", color: "#202020", box: { x: 0.05, y: 0.03, w: 0.2, h: 0.08 }, strokes: [0], highlights: [], lines: [], rows }];
    const run = start(env, stub, { lift: fakeLift({ marks }) });
    await run.ready;
    await run.apply();
    const note = [...env.session.board.items.values()].find((i) => i.lift?.layer === "note");
    assert.ok(note, "a note card landed");
    assert.equal(env.host.blockString(note.uid), "\n\n\n", "four lines");
  } finally { restore(); }
});

test("the corner handles start on the paper's corners (pageCorners), and Retry holds the paper size the lift found", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const finders = [{ x: 40, y: 40 }, { x: 360, y: 40 }, { x: 360, y: 480 }, { x: 40, y: 480 }];
    const paper = [{ x: 10, y: 10 }, { x: 390, y: 10 }, { x: 390, y: 510 }, { x: 10, y: 510 }];
    const calls = [];
    const run = start(env, stub, { lift: fakeLift({ extra: { reason: "not-lined-up", suspect: true, corners: finders, pageCorners: paper } }, calls) });
    await run.ready;
    assert.deepEqual(run.state.corners, paper, "the handles sit on the paper, not on the finder centres");
    run.el.querySelector(".pxd-lift-dialog__retry").click();
    await run.state.job;
    const last = calls[calls.length - 1];
    assert.deepEqual(last.corners, paper, "Retry sends the paper's corners");
    assert.deepEqual(last.sheetSize, [SHEET], "and the paper size the lift found");
    run.close();
  } finally { restore(); }
});

test("too much ink and no sheet size say why, with no corner handles", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    for (const [reason, text] of [["too-much-ink", TOO_MUCH_INK_TEXT], ["no-sheet-size", NO_SIZE_TEXT]]) {
      const run = start(env, stub, { lift: async () => ({ ok: false, reason, pageCorners: [] }) });
      await run.ready;
      assert.equal(run.el.querySelector(".pxd-lift-dialog__status").textContent, text);
      assert.equal(run.el.querySelectorAll("[data-corner]").length, 0);
      run.close();
    }
  } finally { restore(); }
});
