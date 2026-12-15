// Poster round F1: the Apply half of the lift, review fixes. A PDF part that cannot be written blocks Apply before
// anything is written (LA-1); a lifted image card keeps its picture instead of uploading it again (LA-2); corners the
// user placed carry into every re-run (LA-3); a band or Other region keeps its own height on the board (LA-4).
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { sheetRecord, sheetsOnBoard } from "../src/model/print-sheet.js";
import { fingerprintOf } from "../src/model/lift-apply.js";
import { openLift } from "../src/view/lift-dialog.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => resetSessions());

const made = new Date(2026, 11, 14, 9).getTime();
const SHEET = { w: 215.9, h: 279.4 };
const stroke = (x0, y0, x1, y1) => ({ points: [{ x: x0, y: y0, p: 0.5 }, { x: x1, y: y1, p: 0.5 }], width: 0.5, color: "#202020" });
const H = [2, 0, 0, 0, 2, 0, 0, 0, 1];
const settle = () => new Promise((resolve) => setImmediate(resolve));

async function boardSetup({ scale = 1 } = {}) {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [{ uid: "card1", string: "alpha", props: { plexus: { x: 150 * scale, y: 200 * scale, w: 60, h: 40 } } }] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  const rect = { x: 0, y: 0, w: SHEET.w * scale, h: SHEET.h * scale };
  await session.writeSheets({ targetUid: "b1", records: [sheetRecord({ id: 11, kind: "board", rect, paper: "letter", w: SHEET.w, h: SHEET.h, made, print: { area: "board", theme: "light", background: "transparent", padding: 0, margin: "narrow" } })] });
  return { fake, host, session, rec: sheetsOnBoard(host, "b1")[0] };
}

function fakeLift(out = {}, calls = []) {
  return async (_photo, opts) => {
    calls.push(opts);
    const info = { sheetId: out.sheetId ?? 11, codeOk: true, codeGuess: false, marked: true, corners: [] };
    await opts.renderOriginal(40, 52, info);
    return { ok: true, reason: "", marked: true, codeOk: true, sheetId: info.sheetId, sheet: SHEET, corners: [], H, strokes: out.strokes || [stroke(10, 10, 20, 12)], highlights: out.highlights || [], ...(out.marks ? { marks: out.marks } : {}), ...(out.extra || {}) };
  };
}

function startBoard(env, stub, over = {}) {
  return openLift({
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
}

async function pdfSetup() {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [{ uid: "pdf1", string: "{{[[pdf]]: https://x/a.pdf}}", props: { plexus: { x: 0, y: 0, w: 200, h: 100 } } }] });
  fake.seedPage({ title: "https://x/a.pdf", uid: "pdfpage" });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  await session.writeSheets({ targetUid: "pdf1", records: [sheetRecord({ id: 21, kind: "pdf", page: { pdfUrl: "https://x/a.pdf", pageIndex: 1 }, box: { x: 10, y: 10, w: 195.9, h: 259.4 }, paper: "letter", w: SHEET.w, h: SHEET.h, made })] });
  return { fake, host, session };
}

function startPdf(env, stub, over = {}) {
  return openLift({
    doc: stub.document, win: stub.window, host: env.host, kind: "pdf", targetUid: "pdf1", photo: { size: 1 }, session: env.session,
    decode: async () => ({ width: 400, height: 520, data: new Uint8ClampedArray(4) }),
    raster: async (_svg, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    renderImage: async () => ({ href: "data:image/png;base64,AAAA", strokes: [] }),
    pageText: async () => ({ width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800], items: [] }),
    pdfPageUid: () => "pdfpage", authorTitle: () => "Svy", contentHash: () => "",
    lift: fakeLift({ sheetId: 21, strokes: [stroke(50, 50, 60, 52)] }), keepPhotos: false,
    mount: (el) => stub.document.body.append(el), now: () => made,
    ...over,
  });
}

test("LA-1: a PDF sheet whose PDF has no Roam page blocks Apply, says so, writes nothing and keeps the dialog open", async () => {
  const env = await pdfSetup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const toasts = [];
    const marks = [{ id: "n1", kind: "note", color: "#202020", box: { x: 0.3, y: 0.3, w: 0.05, h: 0.02 }, strokes: [0], highlights: [], lines: [] }];
    const run = startPdf(env, stub, { pdfPageUid: () => "", toast: (m) => toasts.push(m), lift: fakeLift({ sheetId: 21, strokes: [stroke(60, 80, 70, 82)], marks }) });
    await run.ready;
    run.change({ reason: "text", id: "n1", text: "ask Lori", done: true });
    const before = env.host.stats.writes;
    await run.apply();
    assert.equal(env.host.stats.writes, before, "nothing written");
    assert.deepEqual(toasts, [], "no success toast");
    assert.match(run.el.querySelector(".pxd-lift-dialog__status").textContent, /no Roam page.*Nothing was written/);
    assert.equal(run.state.applying, false);
    assert.equal(run.state.texts.get("n1"), "ask Lori", "the typed note is still there");
    assert.equal(run.el.querySelector(".pxd-lift-dialog__apply").disabled, false, "Apply again once the PDF is open");
    run.close();
  } finally { restore(); }
});

test("LA-1: a page whose text could not be read blocks Apply; nothing is written", async () => {
  const env = await pdfSetup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const toasts = [];
    const run = startPdf(env, stub, { pageText: async () => null, toast: (m) => toasts.push(m) });
    await run.ready;
    const before = env.host.stats.writes;
    await run.apply();
    assert.equal(env.host.stats.writes, before);
    assert.deepEqual(toasts, []);
    assert.match(run.el.querySelector(".pxd-lift-dialog__status").textContent, /Couldn't read page 2 of the PDF.*Nothing was written/);
    run.close();
  } finally { restore(); }
});

test("LA-1: on a board sheet, highlights for a PDF with no Roam page block Apply before the board ink is written", async () => {
  const env = await boardSetup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const toasts = [];
    const run = startBoard(env, stub, { pdfPageUid: () => "", toast: (m) => toasts.push(m), pageText: async () => ({ width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800], items: [] }) });
    await run.ready;
    // The plan a clipping highlight with a typed note gives (the clipping's face is drawn by Print; here it is given).
    run.state.plan.highlights.push({ markId: "h1", clipUid: "card1", pdfUid: "pdfX", page: 1, rects: [{ x1: 0.1, y1: 0.1, x2: 0.5, y2: 0.12 }], colour: "yellow", fp: fingerprintOf("highlight", [10, 10, 40, 2]), notes: [{ markId: "n1", text: "why?", fp: fingerprintOf("note", [10, 20, 10, 5]) }] });
    const before = env.host.stats.writes;
    await run.apply();
    assert.equal(env.host.stats.writes, before, "not even the pen ink");
    assert.deepEqual(toasts, []);
    assert.match(run.el.querySelector(".pxd-lift-dialog__status").textContent, /1 highlight goes on a PDF that has no Roam page yet.*Nothing was written/);
    run.close();
  } finally { restore(); }
});

test("LA-2: lifting an image card keeps the picture already in the graph instead of uploading it again", async () => {
  const env = await boardSetup();
  let uploads = 0;
  env.fake.setUpload(async () => { uploads += 1; return "https://firebasestorage.googleapis.com/x/again.jpg.enc"; });
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const url = "https://firebasestorage.googleapis.com/x/first.jpg.enc";
    const run = startBoard(env, stub, { photoUrl: url, keepPhotos: true });
    await run.ready;
    await run.apply();
    assert.equal(uploads, 0, "no second upload");
    const kids = env.fake.children(env.rec.uid);
    assert.equal(kids.length, 1);
    assert.match(env.fake.block(kids[0]).string, /first\.jpg\.enc/);
  } finally { restore(); }
});

test("LA-3: corners the user dragged carry into a Strength re-run, a sheet pick and Retry", async () => {
  const env = await boardSetup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const calls = [];
    const corners = [{ x: 10, y: 10 }, { x: 390, y: 10 }, { x: 390, y: 510 }, { x: 10, y: 510 }];
    const run = startBoard(env, stub, { lift: fakeLift({ extra: { reason: "not-lined-up", suspect: true, corners, pageCorners: corners } }, calls) });
    await run.ready;
    const dot = run.el.querySelector("[data-corner=\"0\"]");
    dot.dispatchEvent({ type: "pointerdown" });
    stub.window.dispatchEvent({ type: "pointermove", clientX: 30, clientY: 40 });
    stub.window.dispatchEvent({ type: "pointerup", clientX: 30, clientY: 40 });
    const moved = [{ x: 30, y: 40 }, ...corners.slice(1)];
    run.change({ reason: "strength", strength: 70 });
    await run.ready;
    assert.deepEqual(calls[calls.length - 1].corners, moved, "Strength keeps the dragged corners");
    run.change({ reason: "sheet", picked: env.rec.uid });
    await run.ready;
    assert.deepEqual(calls[calls.length - 1].corners, moved, "a sheet pick keeps them");
    run.el.querySelector(".pxd-lift-dialog__retry").click();
    await run.ready;
    assert.deepEqual(calls[calls.length - 1].corners, moved, "Retry sends them");
    run.change({ reason: "strength", strength: 30 });
    await run.ready;
    assert.deepEqual(calls[calls.length - 1].corners, moved, "and the re-run after Retry too");
    run.close();
    await settle();
  } finally { restore(); }
});

test("LA-4: an Other region on a large poster keeps its height on the board", async () => {
  // 15 world units a mm: a region 0.1 of the sheet tall is about 419 world units.
  const env = await boardSetup({ scale: 15 });
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const other = [{ box: { x: 0.5, y: 0.5, w: 0.1, h: 0.1 }, color: "#d83b3b", area: 40 }];
    const run = startBoard(env, stub, { lift: fakeLift({ strokes: [], extra: { other } }) });
    await run.ready;
    run.change({ reason: "toggles", toggles: { other: true } });
    await run.apply();
    const band = [...env.session.board.items.values()].find((i) => i.lift?.layer === "band");
    assert.ok(band);
    const want = 0.1 * SHEET.h * 15;
    assert.ok(band.h >= want && band.h < want + 40, `height ${band.h}, about ${want}`);
    assert.ok(Math.abs(band.w - (0.1 * SHEET.w * 15 + want)) < 40, "the band's round ends add its height to its width");
    assert.ok(Math.abs(band.ink.width * (band.h / band.ink.vh) - want) < 1, "the stroke is as tall as the region");
  } finally { restore(); }
});
