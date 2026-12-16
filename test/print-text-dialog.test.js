// MN-12 item 6: the text print dialog and its entry points. A web card, the web pane, the EPUB pane and a page card
// open "Print for markup"; the text is read when the dialog opens, nothing is written until Print, and Print writes one
// record per sheet under the board.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { sheetsOnBoard } from "../src/model/print-sheet.js";
import { MAX_TEXT_SHEETS, decodeTextMap, monoMeasure, pageTextBlocks, visibleText } from "../src/model/print-text.js";
import { buildMenu, flattenMenu } from "../src/view/menu-model.js";
import { TEXT_LAYOUTS, loadTextSource, openTextPrintDialog } from "../src/view/print-dialog.js";
import { createWebReader } from "../src/view/web-pane.js";
import { createEpubPane } from "../src/view/epub-pane.js";
import { TIP_TEXT } from "../src/view/tooltip-text.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createDomStub } from "./fixtures/dom-stub.js";

afterEach(() => resetSessions());

const measure = monoMeasure(0.5);
const sentence = (i) => `Paragraph ${i} says that green tea is steeped at a lower heat than black tea, for a shorter time, and more than once.`;

test("the card menu offers Print for markup on web and page cards only; the palette is untouched", () => {
  const ids = (ctx) => flattenMenu(buildMenu("card", ctx)).map((row) => row.id);
  assert.ok(ids({ printText: true }).includes("print-text"));
  assert.ok(!ids({}).includes("print-text"));
  assert.ok(TIP_TEXT["web.print"] && TIP_TEXT["epub.print"], "the pane buttons have tooltips");
});

test("web: a long article is fetched in full for the print, without a write; highlights print as bands", async () => {
  const stored = Array.from({ length: 40 }, (_, i) => ({ uid: `r${i}`, string: sentence(i) }));
  const host = {
    pullTree: async () => [{ uid: "rt", string: "Readable text", children: stored }, { uid: "hh", string: "Highlights", children: [{ uid: "h1", string: "> \"steeped at a lower heat\"" }] }],
    corsProxyUrl: () => "",
    writes: 0,
  };
  const asked = [];
  const article = Array.from({ length: 120 }, (_, i) => `<p>${sentence(i)}</p>`).join("");
  const fetchPage = async (url, opts) => {
    asked.push(url);
    return { ok: true, readable: opts.extract(`<html><head><title>On tea</title></head><body><article>${article}</article></body></html>`, url) };
  };
  const got = await loadTextSource({ kind: "web", cardUid: "card1", string: "[On tea](https://example.com/tea)", content: [] }, { host, fetchPage });
  assert.deepEqual(asked, ["https://example.com/tea"]);
  assert.equal(got.blocks.length, 120);
  assert.equal(got.blocks[7].id, "p7");
  assert.equal(got.source.kind, "web");
  assert.equal(got.source.full, true);
  assert.equal(got.title, "On tea");
  assert.deepEqual(got.marks[0], { block: "p0", start: sentence(0).indexOf("steeped"), end: sentence(0).indexOf("steeped") + "steeped at a lower heat".length, color: "yellow" });
  const blocked = await loadTextSource({ kind: "web", cardUid: "card1", string: "https://example.com/tea", content: [] }, { host, fetchPage: async () => ({ ok: false, blocked: true }) });
  assert.equal(blocked.blocks.length, 40, "a blocked site prints the stored rows");
  assert.equal(blocked.source.full, false);
});

test("EPUB: the open chapter, its blocks and its highlights split over the blocks they cross", async () => {
  const blocks = [{ tag: "h2", text: "Bridges" }, { tag: "p", text: "A beam bridge rests on its piers." }, { tag: "img", src: "x.png", text: "" }, { tag: "p", text: "An arch pushes outward." }];
  let at = 0;
  let text = "";
  for (const b of blocks) {
    if (b.tag === "img") continue;
    if (text) { text += "\n\n"; at += 2; }
    b.start = at;
    text += b.text;
    at += b.text.length;
    b.end = at;
  }
  const chapter = { index: 2, href: "c2.xhtml", title: "Bridges", blocks, text };
  const book = { title: "Structures", spine: [{ href: "c0" }, { href: "c1" }, { href: "c2.xhtml" }], chapter: async (i) => (i === 2 ? chapter : null) };
  const start = text.indexOf("its piers");
  const hl = { quote: "its piers.\n\nAn arch", offset: start, length: "its piers.\n\nAn arch".length, href: "c2.xhtml", chapter: 2, color: "blue" };
  const got = await loadTextSource({ kind: "epub", epubUid: "ep1", chapterIndex: 2, book, highlights: [hl, { quote: "nowhere", href: "c0", chapter: 0 }] });
  assert.deepEqual(got.blocks.map((b) => [b.id, b.kind]), [["b0", "h2"], ["b1", "p"], ["b3", "p"]]);
  assert.deepEqual(got.source, { kind: "epub", uid: "ep1", chapter: 2, href: "c2.xhtml", title: "Structures · Bridges" });
  assert.deepEqual(got.marks, [
    { block: "b1", start: blocks[1].text.indexOf("its piers"), end: blocks[1].text.length, color: "blue" },
    { block: "b3", start: 0, end: "An arch".length, color: "blue" },
  ]);
});

test("Roam page: blocks as paragraphs indented by depth, headings, placeholders, ^^highlights^^, words mapped back", async () => {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedPage({
    title: "Bridges", uid: "pgBridges", children: [
      { uid: "blkH000001", string: "Kinds of bridge", heading: 2 },
      { uid: "blkA000001", string: "A **beam** bridge is the [[simplest]] kind ^^and the oldest^^.", children: [
        { uid: "blkB000001", string: "{{[[embed]]: ((blkA000001))}}" },
        { uid: "blkC000001", string: "An arch carries its load in compression, see ((blkA000001))." },
      ] },
      { uid: "blkD000001", string: "```js\nlet span = 30\n```" },
    ],
  });
  const got = await loadTextSource({ kind: "page", title: "Bridges" }, { host });
  assert.deepEqual(got.blocks.map((b) => [b.id, b.kind, b.level]), [
    ["blkH000001", "h2", 0], ["blkA000001", "p", 0], ["blkB000001", "ph", 1], ["blkC000001", "p", 1], ["blkD000001", "ph", 0],
  ]);
  assert.equal(got.blocks[1].text, "A beam bridge is the simplest kind and the oldest.");
  assert.equal(got.blocks[2].text, "[embed]");
  assert.ok(got.blocks[3].text.includes("see A beam bridge"), "a block ref prints its words");
  assert.deepEqual(got.marks, [{ block: "blkA000001", start: got.blocks[1].text.indexOf("and the oldest"), end: got.blocks[1].text.indexOf("and the oldest") + "and the oldest".length, color: "yellow" }]);
  assert.deepEqual(got.source, { kind: "page", uid: "pgBridges", title: "Bridges", offsets: "visible" });
  assert.equal(await loadTextSource({ kind: "page", title: "No such page" }, { host }), null);
  const many = pageTextBlocks({ blocks: Array.from({ length: 2500 }, (_, i) => ({ uid: `u${i}`, string: "x" })) });
  assert.equal(many.blocks.length, 2000);
  assert.equal(many.more, true);
});

test("visibleText maps every printed character back to the block string", () => {
  const src = "See [[Tea]], #[[Green tea]] and [the brew]([[Brewing]]) with **care** {{[[TODO]]}} ^^hot^^ ((abcdefghi)).";
  const vis = visibleText(src, { resolve: () => "a **ref**" });
  assert.equal(vis.text, "See Tea, #Green tea and the brew with care ☐ hot a ref.");
  for (const word of ["Tea", "Green", "brew", "care", "hot"]) {
    const at = vis.text.indexOf(word);
    assert.equal(src.slice(vis.toSource(at), vis.toSource(at) + word.length), word, word);
  }
  assert.equal(vis.toSource(vis.text.length), src.length);
  assert.deepEqual(vis.marks, [{ start: vis.text.indexOf("hot"), end: vis.text.indexOf("hot") + 3, color: "yellow" }]);
  assert.equal(visibleText("((abcdefghi))").text, "[ref]");
});

function dialogFixture(load, extra = {}) {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  const stub = createDomStub();
  const restore = stub.install();
  const printed = [];
  const dialog = openTextPrintDialog({
    doc: stub.document, host, boardUid: "b1", graph: "g", storage: fake.storage, measure,
    load,
    write: (records) => session.writeSheets({ targetUid: "b1", records }),
    print: async (_doc, html) => { printed.push(html); return true; },
    toast: () => {},
    now: () => new Date(2026, 11, 15, 9).getTime(),
    ...extra,
  });
  stub.document.body.append(dialog.el);
  return { fake, host, session, stub, restore, dialog, printed };
}

const textOf = (n) => ({
  title: "A note on tea",
  blocks: Array.from({ length: n }, (_, i) => ({ id: `p${i}`, text: sentence(i), kind: "p" })),
  marks: [{ block: "p1", start: 0, end: 9, color: "yellow" }],
  source: { kind: "web", uid: "card1", url: "https://example.com/tea", title: "A note on tea", full: true },
  more: false, note: "",
});

test("the dialog reads the text when it opens, writes nothing until Print, then one record per sheet under the board", async () => {
  let loads = 0;
  const f = dialogFixture(async () => { loads += 1; return textOf(60); });
  try {
    const before = f.host.stats.writes;
    await f.dialog.ready;
    assert.equal(loads, 1);
    const total = f.dialog.state.count;
    assert.ok(total >= 2, `${total} sheets`);
    assert.equal(f.dialog.state.to, total);
    assert.ok(f.dialog.el.querySelector(".pxd-print-dialog__preview").innerHTML.includes("textLength"), "preview shows the sheet");
    for (const l of TEXT_LAYOUTS) {
      const sel = f.dialog.el.querySelector("[data-field=\"layout\"]");
      sel.value = l.key;
      f.stub.dispatch(sel, "change");
      assert.equal(f.dialog.plan.layout.columns, l.layout.columns);
    }
    const sel = f.dialog.el.querySelector("[data-field=\"layout\"]");
    sel.value = "one";
    f.stub.dispatch(sel, "change");
    assert.equal(f.host.stats.writes, before, "opening, previewing and changing the layout write nothing");
    const sheets = f.dialog.state.count;
    assert.equal(await f.dialog.print(), true);
    const records = sheetsOnBoard(f.host, "b1");
    assert.equal(records.length, sheets);
    assert.equal(new Set(records.map((r) => r.id)).size, sheets, "a code each");
    assert.equal(f.host.stats.lastAction.writes >= 1, true);
    for (const r of records) {
      assert.equal(r.kind, "text");
      assert.equal(r.source.uid, "card1");
      assert.ok(decodeTextMap(r).lines.length > 0);
      assert.ok(r.map.b.every((b) => typeof b[1] === "string" && b[1].length > 0), "block hashes");
    }
    assert.equal(f.printed.length, 1);
    assert.equal((f.printed[0].match(/class="pxd-print-sheet"/g) || []).length, sheets);
    for (const r of records) assert.ok(f.printed[0].includes(`data-sheet="${r.id}"`));
  } finally { f.restore(); }
});

test("more than 60 sheets: the range is capped and a wider range disables Print; a failed read prints nothing", async () => {
  const f = dialogFixture(async () => textOf(1200));
  try {
    await f.dialog.ready;
    assert.ok(f.dialog.state.count > MAX_TEXT_SHEETS);
    assert.equal(f.dialog.state.to, MAX_TEXT_SHEETS);
    f.dialog.state.to = MAX_TEXT_SHEETS + 1;
    f.dialog.refresh();
    assert.equal(f.dialog.el.querySelector(".pxd-print-dialog__print").disabled, true);
    assert.match(f.dialog.el.querySelector(".pxd-print-dialog__status").textContent, /Up to 60 sheets/);
    assert.equal(await f.dialog.print(), false);
  } finally { f.restore(); }
  const g = dialogFixture(async () => null);
  try {
    await g.dialog.ready;
    assert.equal(g.dialog.el.querySelector(".pxd-print-dialog__print").disabled, true);
    assert.equal(await g.dialog.print(), false);
    assert.equal(sheetsOnBoard(g.host, "b1").length, 0);
  } finally { g.restore(); }
});

test("the web pane and the EPUB pane carry a print button only when the board gives them onPrint", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const doc = stub.document;
    const root = doc.createElement("div");
    doc.body.append(root);
    const host = { blockString: () => "https://example.com/tea", pullTree: () => [], corsProxyUrl: () => "" };
    const itemOf = (uid) => (uid === "card1" ? { uid, type: "card", kind: "note", string: "https://example.com/tea", content: [] } : null);
    const asked = [];
    const reader = createWebReader({ doc, root, host, itemOf, onPrint: (uid) => asked.push(uid), selection: () => null, fetchPage: async () => ({ ok: false }) });
    await reader.open("card1");
    const btn = root.querySelector(".pxd-web-pane__print");
    assert.ok(btn);
    stub.dispatch(btn, "click", { button: 0 });
    assert.deepEqual(asked, ["card1"]);
    reader.close?.();
    const plain = createWebReader({ doc, root, host, itemOf, selection: () => null, fetchPage: async () => ({ ok: false }) });
    await plain.open("card1");
    assert.equal(root.querySelector(".pxd-web-pane__print"), null);
    plain.close?.();
    const withPrint = createEpubPane({ doc, root, host: null, storage: stub.localStorage, onPrint: () => {} });
    assert.equal(withPrint.element().querySelector(".pxd-epub__print").hidden, false);
    const without = createEpubPane({ doc, root, host: null, storage: stub.localStorage });
    assert.equal(without.element().querySelector(".pxd-epub__print").hidden, true);
  } finally { restore(); }
});
