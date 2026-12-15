// Poster P3 item 4: "Print pages for markup…": one marked sheet and one record per PDF page, under the PDF block.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { sheetsOnBoard } from "../src/model/print-sheet.js";
import { buildMenu, flattenMenu } from "../src/view/menu-model.js";
import { MAX_PDF_PAGES, openPdfPrintDialog } from "../src/view/print-dialog.js";
import { createReadPane } from "../src/view/read-pane.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => resetSessions());

const URL_ = "https://example.org/paper.pdf";

function open(extra = {}) {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [{ uid: "pdfblock1", string: `{{[[pdf]]: ${URL_}}}`, props: {} }] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  const stub = createDomStub();
  const restore = stub.install();
  const printed = [];
  const drawn = [];
  const toasts = [];
  const dialog = openPdfPrintDialog({
    doc: stub.document,
    host,
    pdfUid: "pdfblock1",
    url: URL_,
    pageCount: async () => 5,
    renderImage: async (spec) => { drawn.push(spec); return { href: `data:image/jpeg;base64,P${spec.page}`, aspect: 612 / 792 }; },
    write: (records) => session.writeSheets({ targetUid: "pdfblock1", records }),
    print: async (_doc, html) => { printed.push(html); return true; },
    toast: (m) => toasts.push(m),
    now: () => new Date(2026, 11, 14, 9).getTime(),
    ...extra,
  });
  stub.document.body.append(dialog.el);
  return { fake, host, session, stub, restore, dialog, printed, drawn, toasts };
}

test("a PDF card offers printing its pages", () => {
  const ids = (ctx) => flattenMenu(buildMenu("card", ctx)).map((row) => row.id);
  assert.ok(ids({ isPdf: true }).includes("print-pdf"));
  assert.ok(!ids({}).includes("print-pdf"));
});

test("a page range prints one marked sheet per page, with a record each under the PDF block", async () => {
  const f = open();
  try {
    const before = f.host.stats.writes;
    await f.dialog.ready;
    assert.equal(f.dialog.state.count, 5);
    f.dialog.state.from = 2;
    f.dialog.state.to = 3;
    f.dialog.refresh();
    assert.equal(f.host.stats.writes, before);
    assert.equal(f.drawn.length, 0);

    assert.equal(await f.dialog.print(), true);
    assert.deepEqual(f.drawn.map((spec) => [spec.page, spec.frac]), [[2, [0, 0, 1, 1]], [3, [0, 0, 1, 1]]]);
    const records = sheetsOnBoard(f.host, "pdfblock1");
    assert.deepEqual(records.map((r) => [r.kind, r.page.pageIndex, r.page.pdfUrl, r.page.rect]), [
      ["pdf", 1, URL_, [0, 0, 1, 1]],
      ["pdf", 2, URL_, [0, 0, 1, 1]],
    ]);
    assert.notEqual(records[0].id, records[1].id);
    assert.ok(records[0].box.w > 0 && records[0].box.x > 0);
    assert.ok(Math.abs(records[0].box.w / records[0].box.h - 612 / 792) < 0.01);
    assert.equal(sheetsOnBoard(f.host, "b1").length, 0);
    const [html] = f.printed;
    assert.equal((html.match(/class="sheet"/g) || []).length, 2);
    assert.ok(html.includes("base64,P2") && html.includes("base64,P3") && html.includes("pxd-lift-marks"));
  } finally { f.restore(); }
});

test("a page that cannot be drawn prints nothing and records nothing", async () => {
  const f = open({ renderImage: async () => null });
  try {
    await f.dialog.ready;
    assert.equal(await f.dialog.print(), false);
    assert.equal(f.printed.length, 0);
    assert.equal(sheetsOnBoard(f.host, "pdfblock1").length, 0);
    assert.equal(f.toasts.length, 1);
  } finally { f.restore(); }
});

test("more pages than the limit are refused", async () => {
  const f = open({ pageCount: async () => MAX_PDF_PAGES + 10 });
  try {
    await f.dialog.ready;
    assert.equal(f.dialog.state.to, MAX_PDF_PAGES);
    f.dialog.state.to = MAX_PDF_PAGES + 5;
    f.dialog.refresh();
    assert.equal(await f.dialog.print(), false);
    assert.equal(f.printed.length, 0);
  } finally { f.restore(); }
});

test("the reader header has a print button that names the PDF", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const root = doc.createElement("div");
    root.className = "pxd-root";
    doc.body.append(root);
    const asked = [];
    const pane = createReadPane({
      doc,
      root,
      onPrintPages: (uid) => asked.push(uid),
      host: { pdfHighlightTree: () => [], renderBlock() {} },
    });
    pane.open({ blockUid: "pdfblock1", cardUid: "card", title: "Paper", pageUid: "page" });
    const button = root.querySelector(".pxd-read__print");
    assert.equal(button.hidden, false);
    button.click();
    assert.deepEqual(asked, ["pdfblock1"]);
    pane.dispose();
  } finally { restore(); }
});
