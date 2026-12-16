// MN-13 item 5: the lift dialog on a printed text sheet. It previews the sheet rebuilt from the text today with what the
// lift adds, counts each kind, lists marks on changed text to place by hand, fills notes from the image helper when it
// runs, and Apply wraps the page's words in ^^ ^^ and adds the note under its block. Nothing is written before Apply.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { sheetRecord, sheetsOnBoard } from "../src/model/print-sheet.js";
import { decodeTextMap, layoutText, monoMeasure, textRecordFields } from "../src/model/print-text.js";
import { countsText, openLift } from "../src/view/lift-dialog.js";
import { liftTextSource } from "../src/view/print-dialog.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => resetSessions());

const measure = monoMeasure(0.5);
const BLOCKS = [
  { id: "blk000001", text: "Suspension bridges hang their deck from cables draped over towers.", kind: "p" },
  { id: "blk000002", text: "The cables are anchored in the ground at both ends of the span.", kind: "p" },
];
const PW = 400;
const PH = 520;

async function setup() {
  const fake = createFakeRoam({ pullMany: true });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [] });
  fake.seedBoard({ uid: "pg1", title: "Bridges", children: BLOCKS.map((b) => ({ uid: b.id, string: b.text })) });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  const plan = layoutText({ title: "Bridges", blocks: BLOCKS, layout: {}, measure });
  const fields = textRecordFields(plan, 0, { source: { kind: "page", uid: "pg1", title: "Bridges" }, title: "Bridges", measure });
  await session.writeSheets({ targetUid: "b1", records: [sheetRecord({ id: 77, kind: "text", paper: "letter", w: plan.sheets[0].w, h: plan.sheets[0].h, made: 1, ...fields })] });
  const rec = sheetsOnBoard(host, "b1")[0];
  return { fake, host, session, rec, sheet: decodeTextMap(rec) };
}

const xOf = (line, i) => line.box[0] + (line.box[2] * (i - line.start)) / (line.end - line.start);
// A highlight over a word of a block, a note in the margin with an arrow to it, and a highlight on block two.
function liftResult(rec, sheet) {
  const S = { w: rec.w, h: rec.h };
  const fr = (b) => ({ x: b.x / S.w, y: b.y / S.h, w: b.w / S.w, h: b.h / S.h });
  const band = (block, word) => {
    const text = BLOCKS.find((b) => b.id === block).text;
    const s = text.indexOf(word);
    const line = sheet.lines.find((l) => l.block === block && l.start <= s && s < l.end);
    return { x: xOf(line, s), y: line.box[1] + line.box[3] * 0.1, w: xOf(line, s + word.length) - xOf(line, s), h: line.box[3] * 0.85, line };
  };
  const b1 = band("blk000001", "cables");
  const b2 = band("blk000002", "anchored");
  const mar = sheet.margins[0];
  const note = { x: mar[0] + 3, y: b1.line.box[1], w: 20, h: 4 };
  return {
    ok: true, marked: true, codeOk: true, sheet: S, sheetId: 77,
    H: [PW / S.w, 0, 0, 0, PH / S.h, 0, 0, 0, 1],
    highlights: [{ ...fr(b1), color: "yellow" }, { ...fr(b2), color: "yellow" }],
    strokes: [
      { color: "#202020", width: 0.4, points: [{ x: note.x, y: note.y + 1 }, { x: note.x + 10, y: note.y + 3 }, { x: note.x + 20, y: note.y + 1 }] },
      { color: "#202020", width: 0.4, points: [{ x: note.x + 20, y: note.y + 2 }, { x: b1.x, y: b1.y + 1 }] },
    ],
    marks: [
      { id: "h1", kind: "highlight", color: "yellow", box: fr(b1), highlights: [0], strokes: [], lines: [] },
      { id: "h2", kind: "highlight", color: "yellow", box: fr(b2), highlights: [1], strokes: [], lines: [] },
      { id: "n1", kind: "note", color: "#202020", box: fr(note), highlights: [], strokes: [0], lines: [], anchors: [{ mark: "h1", via: "arrow", by: "a1" }] },
      { id: "a1", kind: "arrow", color: "#202020", box: fr({ x: note.x + 20, y: note.y, w: b1.x - note.x - 20, h: 3 }), highlights: [], strokes: [1], lines: [], from: "n1", to: "h1", linksNote: "n1" },
    ],
  };
}

function run(env, stub, over = {}) {
  return openLift({
    doc: stub.document,
    win: stub.window,
    host: env.host,
    kind: "board",
    targetUid: "b1",
    photo: { size: 1, type: "image/jpeg" },
    session: env.session,
    board: () => env.session.board,
    rects: () => new Map(),
    decode: async () => ({ width: PW, height: PH, data: new Uint8ClampedArray(PW * PH * 4) }),
    raster: async (svg, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    lift: async (_photo, opts) => {
      await opts.renderOriginal(40, 52, { sheetId: 77, codeOk: true, marked: true, corners: [] });
      return liftResult(env.rec, env.sheet);
    },
    textSource: async () => {
      const strings = new Map([["blk000001", BLOCKS[0].text], ["blk000002", `${BLOCKS[1].text} Edited.`]]);
      return { title: "Bridges", blocks: [BLOCKS[0], { ...BLOCKS[1], text: strings.get("blk000002") }], strings, resolve: () => "" };
    },
    keepPhotos: false,
    mount: (el) => stub.document.body.append(el),
    ...over,
  });
}

const fakeCanvas = (stub) => {
  stub.window.OffscreenCanvas = class { constructor() {} getContext() { return { putImageData() {} }; } convertToBlob() { return Promise.resolve({ size: 1, type: "image/png" }); } };
  stub.window.ImageData = class { constructor(w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); } };
};

test("a text sheet lift previews what it adds, counts it, lists the changed block's mark by hand and writes nothing yet", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const before = env.host.stats.writes;
    const lift = run(env, stub);
    await lift.ready;
    assert.equal(lift.state.plan.kind, "text");
    assert.deepEqual(lift.state.plan.spans.map((s) => s.markId), ["h1"]);
    assert.deepEqual(lift.state.plan.byHand.map((x) => [x.markId, x.reason]), [["h2", "changed"]]);
    const preview = stub.document.querySelectorAll(".pxd-lift-dialog__preview")[0];
    assert.equal(preview.hidden, false);
    assert.ok(String(stub.document.querySelectorAll(".pxd-lift-dialog__preview-sheet")[0].getAttribute("src")).startsWith("data:image/svg+xml"));
    assert.equal(stub.document.querySelectorAll(".pxd-lift-dialog__pv-band").length, 1);
    assert.equal(stub.document.querySelectorAll(".pxd-lift-dialog__pv-ink").length, 1);
    const rows = stub.document.querySelectorAll(".pxd-lift-dialog__byhand-row");
    assert.equal(rows.length, 1);
    assert.ok(rows[0].textContent.includes("The text changed since it printed"));
    assert.equal(stub.document.querySelectorAll(".pxd-lift-dialog__byhand-show").length, 1);
    assert.equal(stub.document.querySelectorAll(".pxd-lift-dialog__counts")[0].textContent, "Apply adds 1 highlight, 1 note. To place by hand: 1");
    assert.equal(env.host.stats.writes, before, "nothing is written before Apply");
    lift.close();
  } finally { restore(); }
});

test("Show opens the block of a mark to place by hand", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const jumps = [];
    const lift = run(env, stub, { jumpTo: (source, block) => jumps.push([source.kind, block]) });
    await lift.ready;
    stub.document.querySelectorAll(".pxd-lift-dialog__byhand-show")[0].dispatchEvent?.({ type: "click", preventDefault() {}, stopPropagation() {} });
    if (!jumps.length) stub.document.querySelectorAll(".pxd-lift-dialog__byhand-show")[0].click?.();
    assert.deepEqual(jumps, [["page", "blk000002"]]);
    lift.close();
  } finally { restore(); }
});

test("a note starts with what the image helper reads when it runs; Apply wraps the words and adds the note in one write", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    fakeCanvas(stub);
    let reads = 0;
    const lift = run(env, stub, { canReadHandwriting: async () => true, readHandwriting: async () => { reads += 1; return "  strong cables  "; } });
    await lift.ready;
    for (let i = 0; i < 20 && !lift.state.texts.get("n1"); i += 1) await new Promise((r) => setTimeout(r, 0));
    assert.equal(reads, 1);
    assert.equal(lift.state.texts.get("n1"), "strong cables");
    const res = await lift.apply();
    assert.equal(res.ok, true);
    assert.equal(env.fake.block("blk000001").string, "Suspension bridges hang their deck from ^^cables^^ draped over towers.");
    const kids = env.fake.children("blk000001").map((u) => env.fake.block(u));
    assert.deepEqual(kids.map((k) => k.string), ["strong cables"]);
    const ink = env.fake.children(kids[0].uid).map((u) => env.fake.block(u));
    assert.equal(ink[0].string, "✎ Ink · 1 stroke");
    assert.equal(env.fake.block("blk000002").string, BLOCKS[1].text, "the changed block is left alone");
  } finally { restore(); }
});

test("PF-2: a block typed into after the sheet was read is not written; its mark stays open under Place by hand", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    fakeCanvas(stub);
    const outcomes = [];
    const lift = run(env, stub, { onClose: (o) => outcomes.push(o) });
    await lift.ready;
    const typed = `${BLOCKS[0].text} Typed after the dialog read it.`;
    await env.host.updateString("blk000001", typed);
    const res = await lift.apply();
    assert.equal(res.ok, true);
    assert.deepEqual(res.stale, ["blk000001"]);
    assert.equal(env.fake.block("blk000001").string, typed, "what was typed is kept");
    assert.equal(env.fake.children("blk000001").length, 1, "the rest of the Apply happens: the note is written");
    assert.deepEqual(lift.state.plan.byHand.map((x) => [x.markId, x.reason]), [["h2", "changed"], ["h1", "stale"]]);
    const rows = stub.document.querySelectorAll(".pxd-lift-dialog__byhand-row");
    assert.equal(rows.length, 2);
    assert.ok(rows[1].textContent.includes("This block changed after the sheet was read."));
    assert.deepEqual(outcomes, [], "the dialog stays open");
    lift.close();
    assert.deepEqual(outcomes, ["applied"]);
  } finally { restore(); }
});

test("with the image helper off the note stays empty and nothing is read", async () => {
  const env = await setup();
  const stub = createDomStub();
  const restore = stub.install();
  try {
    fakeCanvas(stub);
    let reads = 0;
    const lift = run(env, stub, { canReadHandwriting: async () => false, readHandwriting: async () => { reads += 1; return "x"; } });
    await lift.ready;
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(reads, 0);
    assert.equal(lift.state.texts.get("n1"), "");
    lift.close();
  } finally { restore(); }
});

test("countsText names underlines, side bars and the marks to place by hand", () => {
  assert.equal(countsText({ highlights: 2, underlines: 1, bars: 1, notes: 0 }, 1, 2), "Apply adds 2 highlights, 1 underline, 1 side bar. Already lifted: 1. To place by hand: 2");
  assert.equal(countsText({ pen: 1 }), "Apply adds 1 pen mark");
});

// ---- liftTextSource: what the printed source reads like now ----
const sentence = (i) => `Paragraph ${i} says that green tea is steeped at a lower heat than black tea, for a shorter time.`;

test("liftTextSource, web: rows printed from the card read from it again (no fetch), with the Highlights row and paragraphs", async () => {
  const stored = Array.from({ length: 6 }, (_, i) => ({ uid: `r${i}`, string: sentence(i) }));
  const host = {
    blockString: () => "[On tea](https://example.com/tea)",
    pullTree: async () => [{ uid: "rt", string: "Readable text", children: stored }, { uid: "hh", string: "Highlights", children: [] }],
    corsProxyUrl: () => "",
  };
  const asked = [];
  const fetchPage = async (url) => { asked.push(url); return { ok: false }; };
  const got = await liftTextSource({ source: { kind: "web", uid: "card1", full: false } }, { host, fetchPage });
  assert.deepEqual(asked, []);
  assert.equal(got.kind, "web");
  assert.equal(got.cardUid, "card1");
  assert.equal(got.highlightsUid, "hh");
  assert.equal(got.blocks.length, 6);
  assert.equal(got.paragraphs.length, 6);
  await liftTextSource({ source: { kind: "web", uid: "card1", full: true } }, { host, fetchPage });
  assert.deepEqual(asked, ["https://example.com/tea"], "an article printed in full is fetched again");
  assert.equal(await liftTextSource({ source: { kind: "web", uid: "gone" } }, { host: { blockString: () => "" } }), null);
});

test("liftTextSource, EPUB: needs the open book; chapter offsets per block and the book's Highlights row", async () => {
  const blocks = [{ tag: "p", text: "A beam bridge rests on its piers.", start: 0, end: 33 }, { tag: "p", text: "An arch pushes outward.", start: 35, end: 58 }];
  const chapter = { index: 2, href: "c2.xhtml", title: "Bridges", blocks, text: `${blocks[0].text}\n\n${blocks[1].text}` };
  const book = { chapter: async (i) => (i === 2 ? chapter : null) };
  const host = { outlineKids: (uids) => new Map([[uids[0], [{ uid: "hlrow", string: "Highlights" }]]]) };
  const record = { source: { kind: "epub", uid: "ep1", chapter: 2, href: "c2.xhtml", title: "Structures" } };
  const got = await liftTextSource(record, { host, book });
  assert.deepEqual([got.kind, got.epubUid, got.chapter, got.href, got.containerUid], ["epub", "ep1", 2, "c2.xhtml", "hlrow"]);
  assert.deepEqual([...got.starts], [["b0", 0], ["b1", 35]]);
  assert.equal(got.chapterText.slice(35, 42), "An arch");
  assert.equal(await liftTextSource(record, { host, book: null }), null);
});

test("liftTextSource, page: the blocks as printed, the strings and the ref resolver", async () => {
  const env = await setup();
  const got = await liftTextSource({ source: { kind: "page", uid: "pgx", title: "Steeping" } }, { host: env.host });
  assert.equal(got, null, "a page that is not there");
  env.fake.seedPage({ title: "Steeping", uid: "pgS", children: [{ uid: "s00000001", string: "Steep **green** tea for ((s00000002))" }, { uid: "s00000002", string: "two minutes" }] });
  const page = await liftTextSource({ source: { kind: "page", uid: "pgS", title: "Steeping" } }, { host: env.host });
  assert.equal(page.kind, "page");
  assert.deepEqual(page.blocks.map((b) => b.text), ["Steep green tea for two minutes", "two minutes"]);
  assert.equal(page.strings.get("s00000001"), "Steep **green** tea for ((s00000002))");
  assert.equal(page.resolve("s00000002"), "two minutes");
  // PF-1: each block's parent, so a lift can tell a value of an attribute.
  env.fake.seedPage({ title: "Pours", uid: "pgP", children: [{ uid: "p00000001", string: "Notes::", children: [{ uid: "p00000002", string: "the cup cools fast" }] }] });
  const pours = await liftTextSource({ source: { kind: "page", uid: "pgP", title: "Pours" } }, { host: env.host });
  assert.deepEqual([...pours.parents], [["p00000002", "p00000001"]]);
});
