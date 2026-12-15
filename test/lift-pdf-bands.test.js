// F2-5 (live 4h): a PDF lift's highlights carry the page words under the band, and one band the core split into a
// sliver and the band is written as one highlight.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { sheetRecord } from "../src/model/print-sheet.js";
import { mergeBands, pdfWriteOps, textInRects } from "../src/model/lift-apply.js";
import { openLift } from "../src/view/lift-dialog.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => resetSessions());

const made = new Date(2026, 11, 14, 9).getTime();
const SHEET = { w: 215.9, h: 279.4 };
const BOX = { x: 10, y: 10, w: 195.9, h: 259.4 };
const PAGE = { width: 612, height: 792, transform: [1, 0, 0, -1, 0, 792] };
// The scratch PDF's first paragraph line (pdf.js text item): baseline 646 pt from the bottom, 10 pt tall, so it spans
// 136..146 pt from the top. Live 4h: the lifted band was 130.7..140.7 pt, its middle line (141 pt) just outside.
const LINE = { str: "Readers who print a paper and write on it tend to", transform: [10, 0, 0, 10, 78, 646], width: 439, height: 10 };
const items = [LINE, { str: "only scroll through it.", transform: [10, 0, 0, 10, 78, 634], width: 200, height: 10 }];
const band = (y1, y2) => ({ x1: 78 / 612, y1: y1 / 792, x2: 530 / 612, y2: y2 / 792 });

test("a band that covers the top half of a line still reads that line's words", () => {
  assert.equal(textInRects(items, PAGE, [band(130.7, 140.7)]), "Readers who print a paper and write on it tend to");
  assert.equal(textInRects(items, PAGE, [band(136, 146)]), "Readers who print a paper and write on it tend to", "a band over the middle reads as before");
  assert.equal(textInRects(items, PAGE, [band(100, 120)]), "", "a band over no text reads nothing");
  assert.equal(textInRects(items, PAGE, [band(130, 137.5)]), "", "a band that only grazes a line does not take it");
});

test("same-colour bands that touch or overlap in x merge; other colours, far bands and Other regions do not", () => {
  const fp = (n) => ({ k: "h", b: [n, n, 1, 1] });
  const sliver = { markId: "m1", rects: [band(130.7, 132.7)], colour: "yellow", fp: fp(1), notes: [] };
  const main = { markId: "m2", rects: [band(132.7, 140.7)], colour: "yellow", fp: fp(2), notes: [{ markId: "n1", text: "why", fp: fp(3) }] };
  const out = mergeBands([sliver, main], 1 / BOX.h);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].rects, [band(130.7, 140.7)]);
  assert.deepEqual(out[0].fps, [fp(1), fp(2)]);
  assert.equal(out[0].notes.length, 1);
  const near = { ...main, rects: [band(141.5, 150)] };
  assert.equal(mergeBands([sliver, main, near], 1 / BOX.h).length, 1, "a gap under 1 mm joins");
  assert.equal(mergeBands([sliver, { ...main, colour: "green" }], 1 / BOX.h).length, 2);
  assert.equal(mergeBands([sliver, { ...main, rects: [band(160, 170)] }], 1 / BOX.h).length, 2);
  assert.equal(mergeBands([sliver, { ...main, rects: [{ ...band(132.7, 140.7), x1: 0.9, x2: 0.95 }] }], 1 / BOX.h).length, 2, "no shared x");
  assert.equal(mergeBands([sliver, { ...main, other: true }], 1 / BOX.h).length, 2);
});

test("a merged highlight lands with both fingerprints, so a re-lift finds both marks lifted", () => {
  let n = 0;
  const [h] = mergeBands([
    { markId: "m1", rects: [band(130.7, 132.7)], colour: "yellow", fp: { k: "h", b: [1, 1, 1, 1] }, notes: [] },
    { markId: "m2", rects: [band(132.7, 140.7)], colour: "yellow", fp: { k: "h", b: [2, 2, 1, 1] }, notes: [] },
  ], 1 / BOX.h);
  const res = pdfWriteOps({ tree: [], pageUid: "pg", authorTitle: "Svy", dateTitle: "December 15th, 2026", pageAttrs: {}, generateUid: () => `u${++n}`, pages: [{ page: { pageNumber: 1, width: 612, height: 792 }, highlights: [{ ...h, text: "x" }] }] });
  assert.equal(res.ok, true);
  const hl = res.landing.map((l) => l.uid);
  assert.equal(new Set(hl).size, 1);
  assert.equal(res.landing.length, 2);
});

test("PDF lift: one band split into a sliver and the band writes one highlight with the page words", async () => {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [{ uid: "pdf1", string: "{{[[pdf]]: https://x/a.pdf}}", props: { plexus: { x: 0, y: 0, w: 200, h: 100 } } }] });
  fake.seedPage({ title: "https://x/a.pdf", uid: "pdfpage" });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  await session.writeSheets({ targetUid: "pdf1", records: [sheetRecord({ id: 21, kind: "pdf", page: { pdfUrl: "https://x/a.pdf", pageIndex: 0 }, box: BOX, paper: "letter", w: SHEET.w, h: SHEET.h, made })] });
  // Page fractions to sheet fractions, through the record's page box.
  const sheetBox = (r) => ({ x: (BOX.x + r.x1 * BOX.w) / SHEET.w, y: (BOX.y + r.y1 * BOX.h) / SHEET.h, w: ((r.x2 - r.x1) * BOX.w) / SHEET.w, h: ((r.y2 - r.y1) * BOX.h) / SHEET.h });
  const hls = [{ ...sheetBox(band(130.7, 132.7)), color: "#f5d90a" }, { ...sheetBox(band(132.7, 140.7)), color: "#f5d90a" }];
  const marks = hls.map((b, i) => ({ id: `m${i + 1}`, kind: "highlight", color: "#f5d90a", box: { x: b.x, y: b.y, w: b.w, h: b.h }, strokes: [], highlights: [i], lines: [] }));
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const run = openLift({
      doc: stub.document, win: stub.window, host, kind: "pdf", targetUid: "pdf1", photo: { size: 1 }, session,
      decode: async () => ({ width: 400, height: 520, data: new Uint8ClampedArray(4) }),
      raster: async (_svg, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      renderImage: async () => ({ href: "data:image/png;base64,AAAA", strokes: [] }),
      pageText: async () => ({ ...PAGE, items }),
      pdfPageUid: () => "pdfpage", authorTitle: () => "Svy", contentHash: () => "",
      lift: async (_photo, opts) => {
        const info = { sheetId: 21, codeOk: true, codeGuess: false, marked: true, corners: [] };
        await opts.renderOriginal(40, 52, info);
        return { ok: true, reason: "", marked: true, codeOk: true, sheetId: 21, sheet: SHEET, corners: [], H: [2, 0, 0, 0, 2, 0, 0, 0, 1], strokes: [], highlights: hls, marks };
      },
      keepPhotos: false, mount: (el) => stub.document.body.append(el), now: () => made,
    });
    await run.ready;
    await run.apply();
    const written = [];
    const walk = (uid) => { for (const kid of fake.children(uid)) { written.push(fake.block(kid.uid ?? kid)?.string ?? ""); walk(kid.uid ?? kid); } };
    walk("pdfpage");
    const highlights = written.filter((s) => /#h\//.test(s) || /Readers|Highlight/.test(s));
    assert.equal(highlights.length, 1, `one highlight, got ${JSON.stringify(written)}`);
    assert.match(highlights[0], /Readers who print a paper/);
    run.close();
  } finally { restore(); }
});
