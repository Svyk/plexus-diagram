// W3-B / HEP-13: EPUB books as cards you can read and highlight. A real EPUB is built in memory (stored and
// deflate-raw entries, container.xml, an OPF, an EPUB 3 nav, an EPUB 2 NCX, three XHTML chapters, a cover).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { crc32, deflateRawSync } from "node:zlib";
import { build as esbuild } from "esbuild";

import {
  EPUB_PROP,
  chapterBlocks,
  isEpubCard,
  locateHighlightInChapter,
  parseEpubBytes,
  parseEpubHighlight,
  parseEpubSource,
  planEpubHighlightWrite,
  readEpubHighlights,
  unzipEpub,
  writeEpubHighlight,
} from "../src/model/epub.js";
import { blockRuns, clampFont, createEpubPane, loadEpubBytes } from "../src/view/epub-pane.js";
import { createItemRenderer, epubCardState } from "../src/view/cards.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { buildMenu, flattenMenu } from "../src/view/menu-model.js";
import { TIP_TEXT, tipEntry } from "../src/view/tooltip-text.js";
import { PIECES } from "../scripts/pieces.mjs";
import { CARD_MIME } from "../src/model/drop.js";
import { createDomStub } from "./fixtures/dom-stub.js";

// ---------------------------------------------------------------- an EPUB in memory

function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const { name, data, store } of files) {
    const raw = Buffer.from(data);
    const body = store ? raw : deflateRawSync(raw);
    const nameBuf = Buffer.from(name, "utf8");
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x800, 6);
    head.writeUInt16LE(store ? 0 : 8, 8);
    head.writeUInt32LE(crc32(raw), 14);
    head.writeUInt32LE(body.length, 18);
    head.writeUInt32LE(raw.length, 22);
    head.writeUInt16LE(nameBuf.length, 26);
    locals.push(head, nameBuf, body);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x800, 8);
    cd.writeUInt16LE(store ? 0 : 8, 10);
    cd.writeUInt32LE(crc32(raw), 16);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);
    offset += 30 + nameBuf.length + body.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cdBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cdBuf, end]));
}

const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");
const CH1 = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>One</title><script>window.pwned = 1;</script></head>
<body onload="alert(1)">
<h1 id="start">Chapter One</h1>
<p>It was a bright cold day in April, and the clocks were striking thirteen.</p>
<p onclick="steal()">Winston Smith, his chin nuzzled into his breast, slipped quickly through the <a href="javascript:alert(2)">glass doors</a>.</p>
<script type="text/javascript">document.cookie</script>
<iframe src="https://evil.example/"></iframe>
<p>The hallway smelt of boiled cabbage &amp; old rag mats.</p>
<img src="../images/cover.png" alt="A cover" />
</body></html>`;
const CH2 = `<html xmlns="http://www.w3.org/1999/xhtml"><body>
<h2>Chapter Two</h2>
<p>Outside, even through the shut window-pane, the world looked cold.</p>
<blockquote><p>War is peace.   Freedom is   slavery.</p></blockquote>
<p>Down in the street little eddies of wind were whirling dust.</p>
</body></html>`;
const CH3 = `<html xmlns="http://www.w3.org/1999/xhtml"><body><h2>Chapter Three</h2><p>The end of the sample.</p></body></html>`;
const NAV = `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>
<nav epub:type="toc"><ol>
<li><a href="text/ch1.xhtml#start">The First Chapter</a></li>
<li><a href="text/ch2.xhtml">The Second Chapter</a><ol><li><a href="text/ch3.xhtml">A Third, Nested</a></li></ol></li>
</ol></nav>
<nav epub:type="landmarks"><ol><li><a href="text/ch1.xhtml">Start here</a></li></ol></nav>
</body></html>`;
const NCX = `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap>
<navPoint id="n1"><navLabel><text>NCX One</text></navLabel><content src="text/ch1.xhtml"/>
  <navPoint id="n1a"><navLabel><text>NCX One A</text></navLabel><content src="text/ch2.xhtml"/></navPoint>
</navPoint>
<navPoint id="n3"><navLabel><text>NCX Three</text></navLabel><content src="text/ch3.xhtml"/></navPoint>
</navMap></ncx>`;
const opf = ({ nav = true } = {}) => `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:title>Nineteen Sample &amp; Four</dc:title><dc:creator>A. Writer</dc:creator><dc:language>en</dc:language>
<meta name="cover" content="cov"/>
</metadata>
<manifest>
${nav ? '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' : ""}
<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
<item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
<item id="c2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
<item id="c3" href="text/ch3.xhtml" media-type="application/xhtml+xml"/>
<item id="cov" href="images/cover.png" media-type="image/png"/>
</manifest>
<spine toc="ncx"><itemref idref="c1"/><itemref idref="c2"/><itemref idref="c3"/></spine>
</package>`;

function makeEpub(opts = {}) {
  return zip([
    { name: "mimetype", data: "application/epub+zip", store: true },
    { name: "META-INF/container.xml", data: '<?xml version="1.0"?><container><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>' },
    { name: "OEBPS/content.opf", data: opf(opts) },
    { name: "OEBPS/nav.xhtml", data: NAV },
    { name: "OEBPS/toc.ncx", data: NCX, store: true },
    { name: "OEBPS/text/ch1.xhtml", data: CH1 },
    { name: "OEBPS/text/ch2.xhtml", data: CH2, store: true },
    { name: "OEBPS/text/ch3.xhtml", data: CH3 },
    { name: "OEBPS/images/cover.png", data: PNG, store: true },
  ]);
}

// ---------------------------------------------------------------- a host that keeps blocks in memory

function memHost() {
  const blocks = new Map();
  const kids = new Map();
  let n = 0;
  const groups = [];
  const host = {
    blocks,
    groups,
    async group(fn, label) { groups.push({ label, writes: 0 }); try { return await fn(); } finally { /* closed */ } },
    async createBlock({ parentUid, string = "", props, open }) {
      const uid = `blk${String(n += 1).padStart(6, "0")}`;
      blocks.set(uid, { uid, string, props: props ? JSON.parse(JSON.stringify(props)) : {}, open, parentUid });
      if (!kids.has(parentUid)) kids.set(parentUid, []);
      kids.get(parentUid).push(uid);
      if (groups.length) groups[groups.length - 1].writes += 1;
      return uid;
    },
    outlineKids(ids) {
      const out = new Map();
      for (const id of ids) out.set(id, (kids.get(id) || []).map((uid, order) => ({ uid, string: blocks.get(uid).string, open: true, order })));
      return out;
    },
    blockProps(uid) {
      const b = blocks.get(uid);
      return b ? { props: b.props, string: b.string, pageTitle: "" } : null;
    },
    blockString(uid) { return blocks.get(uid)?.string ?? null; },
  };
  return host;
}

// ---------------------------------------------------------------- model

test("parseEpubSource reads the macro, a markdown link, bare and Firebase URLs; isEpubCard follows it", () => {
  assert.deepEqual(parseEpubSource("{{[[epub]]: https://x.org/b/Book_One.epub}}"), { url: "https://x.org/b/Book_One.epub", title: "Book One", encrypted: false, form: "macro" });
  assert.equal(parseEpubSource("{{epub: https://x.org/a.epub}}").url, "https://x.org/a.epub");
  assert.equal(parseEpubSource("[My Book](https://x.org/files/m.epub)").title, "My Book");
  const fire = "https://firebasestorage.googleapis.com/v0/b/firescript-577a2.appspot.com/o/imgs%2Fapp%2Fgraph%2FDune.epub.enc?alt=media&token=abc";
  const f = parseEpubSource(fire);
  assert.equal(f.url, fire);
  assert.equal(f.encrypted, true);
  assert.equal(f.title, "Dune");
  assert.equal(parseEpubSource("https://x.org/dl/a.epub?x=1").form, "bare");
  assert.equal(parseEpubSource("https://x.org/a.pdf"), null);
  assert.equal(parseEpubSource("see https://x.org/a.epub for more"), null);
  assert.equal(parseEpubSource("{{[[pdf]]: https://x.org/a.pdf}}"), null);
  assert.equal(parseEpubSource("{{[[epub]]: javascript:alert(1)}}"), null);
  assert.equal(isEpubCard({ type: "card", string: "{{[[epub]]: https://x.org/a.epub}}" }), true);
  assert.equal(isEpubCard({ type: "card", string: "((abc123def))" }, "{{[[epub]]: https://x.org/a.epub}}"), true);
  assert.equal(isEpubCard({ type: "section", string: "https://x.org/a.epub" }), false);
  assert.equal(isEpubCard({ type: "card", string: "plain" }), false);
});

test("unzipEpub reads stored and deflate-raw entries and refuses zip bombs", async () => {
  const bytes = makeEpub();
  const z = unzipEpub(bytes);
  assert.ok(z.has("mimetype") && z.has("OEBPS/text/ch1.xhtml"));
  assert.equal(await z.text("mimetype"), "application/epub+zip");
  assert.equal(await z.text("OEBPS/text/ch2.xhtml"), CH2);
  assert.equal(await z.text("OEBPS/text/ch1.xhtml"), CH1);
  assert.throws(() => unzipEpub(bytes, { entries: 3 }), /epub-too-many-files/);
  assert.throws(() => unzipEpub(bytes, { total: 100 }), /epub-too-large/);
  await assert.rejects(unzipEpub(bytes, { chapter: 50 }).text("OEBPS/text/ch1.xhtml"), /epub-too-large/);
  assert.throws(() => unzipEpub(new Uint8Array([1, 2, 3])), /epub-not-zip/);
  // A deflate stream that lies about its size stops at the declared size.
  const big = zip([{ name: "a.xhtml", data: "x".repeat(200000) }]);
  const lie = new Uint8Array(big);
  const cd = Buffer.from(lie.buffer).indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  Buffer.from(lie.buffer).writeUInt32LE(10, cd + 24);
  await assert.rejects(unzipEpub(lie).text("a.xhtml"), /epub-too-large/);
});

test("parseEpubBytes: metadata, spine, EPUB 3 nav ToC, cover, chapters, sanitized text", async () => {
  const book = await parseEpubBytes(makeEpub());
  assert.equal(book.title, "Nineteen Sample & Four");
  assert.equal(book.creator, "A. Writer");
  assert.equal(book.language, "en");
  assert.equal(book.opfPath, "OEBPS/content.opf");
  assert.equal(book.coverPath, "OEBPS/images/cover.png");
  assert.deepEqual(book.spine.map((c) => c.path), ["OEBPS/text/ch1.xhtml", "OEBPS/text/ch2.xhtml", "OEBPS/text/ch3.xhtml"]);
  assert.deepEqual(book.toc.map((e) => [e.title, e.chapter, e.depth]), [["The First Chapter", 0, 0], ["The Second Chapter", 1, 0], ["A Third, Nested", 2, 1]]);
  assert.equal(book.toc[0].fragment, "start");
  const ch1 = await book.chapter(0);
  assert.equal(ch1.title, "The First Chapter");
  assert.match(ch1.text, /^Chapter One\n\nIt was a bright cold day/);
  assert.match(ch1.text, /boiled cabbage & old rag mats\./);
  for (const bad of ["pwned", "cookie", "alert", "steal", "evil.example", "javascript", "onload", "onclick", "<"]) assert.equal(ch1.text.includes(bad), false, bad);
  const img = ch1.blocks.find((b) => b.tag === "img");
  assert.deepEqual([img.src, img.alt], ["OEBPS/images/cover.png", "A cover"]);
  assert.equal(ch1.blocks[0].id, "start");
  const pic = await book.image(book.coverPath);
  assert.equal(pic.type, "image/png");
  assert.equal(pic.bytes.length, PNG.length);
  const ch2 = await book.chapter(1);
  assert.equal(ch2.blocks.find((b) => b.tag === "blockquote").text, "War is peace. Freedom is slavery.");
  assert.equal(await book.chapter(9), null);
});

test("parseEpubBytes falls back to the EPUB 2 NCX in document order, then to the spine", async () => {
  const book = await parseEpubBytes(makeEpub({ nav: false }));
  assert.deepEqual(book.toc.map((e) => [e.title, e.chapter, e.depth]), [["NCX One", 0, 0], ["NCX One A", 1, 1], ["NCX Three", 2, 0]]);
  const bare = zip([
    { name: "META-INF/container.xml", data: '<container><rootfiles><rootfile full-path="c.opf"/></rootfiles></container>' },
    { name: "c.opf", data: '<package><metadata><dc:title>T</dc:title></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/></spine></package>' },
    { name: "a.xhtml", data: "<html><body><h1>Alpha</h1><p>x</p></body></html>" },
  ]);
  const b2 = await parseEpubBytes(bare);
  assert.deepEqual(b2.toc.map((e) => [e.chapter, e.title]), [[0, "Chapter 1"]]);
  assert.equal((await b2.chapter(0)).title, "Alpha");
});

test("chapterBlocks keeps pre whitespace and drops svg, forms and handlers", () => {
  const { blocks, text } = chapterBlocks("<body><pre>a\n  b</pre><svg><text>no</text></svg><form><p>no</p></form><p>yes<br/>there</p></body>", "x/c.xhtml");
  assert.deepEqual(blocks.map((b) => [b.tag, b.text]), [["pre", "a\n  b"], ["p", "yes there"]]);
  assert.equal(text, "a\n  b\n\nyes there");
});

test("locateHighlightInChapter: exact offset, then nearest quote match, then whitespace-blind match", () => {
  const text = "One two three. Alpha beta. One two three again.";
  assert.deepEqual(locateHighlightInChapter(text, { quote: "One two three", offset: 0, length: 13 }), { start: 0, end: 13, exact: true });
  // The stored offset moved (the book changed): the match nearest the old offset wins.
  assert.deepEqual(locateHighlightInChapter(text, { quote: "One two three", offset: 30, length: 13 }), { start: 27, end: 40, exact: false });
  assert.deepEqual(locateHighlightInChapter("Freedom is\n   slavery now", { quote: "freedom is slavery", offset: 99, length: 18 }), { start: 0, end: 21, exact: false });
  assert.equal(locateHighlightInChapter(text, { quote: "not here", offset: 0, length: 8 }), null);
});

test("planEpubHighlightWrite and writeEpubHighlight: one undo group, a Highlights container, locator props", async () => {
  const plan = planEpubHighlightWrite({ epubUid: "book1", chapterIndex: 1, href: "text/ch2.xhtml", quote: "  War   is peace ", offset: 5, length: 12, color: "green", note: "why" });
  assert.equal(plan.block.string, '> "War is peace"');
  assert.deepEqual(plan.block.props[EPUB_PROP], { epub: "book1", chapter: 1, href: "text/ch2.xhtml", offset: 5, length: 12, color: "green" });
  assert.equal(plan.container.string, "Highlights");
  assert.equal(planEpubHighlightWrite({ epubUid: "", quote: "x" }), null);
  const json = JSON.stringify(plan);
  for (const bad of [":diagram/", ":harc/", "entity/attrs", "attr/proxy", "BT_attr"]) assert.equal(json.includes(bad), false, bad);
  const host = memHost();
  const book = await host.createBlock({ parentUid: "board", string: "{{[[epub]]: https://x.org/a.epub}}" });
  const uid = await writeEpubHighlight(host, { epubUid: book, chapterIndex: 0, quote: "bright cold day", offset: 25, length: 15, note: "nice" });
  assert.equal(host.groups.length, 1);
  assert.equal(host.groups[0].label, "EPUB highlight");
  assert.equal(host.groups[0].writes, 3, "container, quote, note in one group");
  const uid2 = await writeEpubHighlight(host, { epubUid: book, chapterIndex: 1, quote: "War is peace.", offset: 70, length: 13 });
  assert.equal(host.groups[1].writes, 1, "the container is reused");
  assert.equal(host.blocks.get(uid).parentUid, host.blocks.get(uid2).parentUid);
  const rows = readEpubHighlights(host, book);
  assert.deepEqual(rows.map((r) => [r.uid, r.quote, r.chapter]), [[uid, "bright cold day", 0], [uid2, "War is peace.", 1]]);
  assert.deepEqual(parseEpubHighlight({ uid, string: host.blocks.get(uid).string, props: { ":plexus-epub": { ":epub": book, ":chapter": 0, ":offset": 25, ":length": 15 } } }).quote, "bright cold day");
});

// ---------------------------------------------------------------- the pane

function paneFixture({ host = memHost(), fetch = null } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const made = [];
  const revoked = [];
  const urls = { createObjectURL: () => { const u = `blob:x/${made.length}`; made.push(u); return u; }, revokeObjectURL: (u) => revoked.push(u) };
  const placed = [];
  const closed = [];
  const counts = [];
  const pane = createEpubPane({ doc: stub.document, root, host, storage: stub.localStorage, fetch, urls, onPlace: (uid) => placed.push(uid), onClose: () => closed.push(1), onHighlightsChange: (d) => counts.push(d.count), toast: () => {} });
  return { stub, restore, root, pane, host, made, revoked, placed, closed, counts };
}

const settle = () => new Promise((r) => setTimeout(r, 5));
// The DOM stub matches a class or an attribute, not both in one compound.
const markOf = (el, uid) => [...el.querySelectorAll(".pxd-epub__mark")].find((m) => m.getAttribute("data-uid") === uid) || null;

test("pane: opens a book on its first chapter, docks like the reader, steps chapters and the ToC", async (t) => {
  const f = paneFixture();
  t.after(f.restore);
  const book = await f.host.createBlock({ parentUid: "board", string: "{{[[epub]]: https://x.org/a.epub}}" });
  assert.equal(await f.pane.open({ epubUid: book, cardUid: "card1", source: parseEpubSource("{{[[epub]]: https://x.org/a.epub}}"), bytes: makeEpub() }), true);
  assert.equal(f.root.classList.contains("pxd-root--read"), true);
  assert.equal(f.pane.element().classList.contains("pxd-read"), true);
  const el = f.pane.element();
  assert.equal(el.querySelector(".pxd-epub__title").textContent, "Nineteen Sample & Four");
  assert.equal(f.pane.chapterIndex(), 0);
  assert.equal(el.querySelector(".pxd-epub__chapter").textContent, "The First Chapter");
  assert.equal(el.querySelectorAll(".pxd-epub__block").length >= 4, true);
  assert.equal(el.querySelector(".pxd-epub__prev").disabled, true);
  el.querySelector(".pxd-epub__next").click();
  await settle();
  assert.equal(f.pane.chapterIndex(), 1);
  assert.match(f.pane.chapterText(), /^Chapter Two/);
  el.querySelector(".pxd-epub__tocbtn").click();
  assert.equal(el.querySelector(".pxd-epub__toc").hidden, false);
  const rows = el.querySelectorAll(".pxd-epub__tocrow");
  assert.equal(rows.length, 3);
  assert.equal(rows[1].classList.contains("pxd-epub__tocrow--active"), true);
  rows[2].click();
  await settle();
  assert.equal(f.pane.chapterIndex(), 2);
  assert.equal(el.querySelector(".pxd-epub__toc").hidden, true);
  assert.equal(el.querySelector(".pxd-epub__next").disabled, true);
  // Font size steps and is remembered.
  el.querySelector(".pxd-epub__bigger").click();
  assert.equal(f.stub.localStorage.getItem("pxd-epub-font"), "18");
  assert.equal(clampFont(99), 28);
  // No button carries a native title; every one has a tooltip entry.
  for (const b of el.querySelectorAll("button")) {
    assert.equal(b.title || "", "", b.className);
    const id = b.getAttribute("data-tip");
    if (id) assert.ok(tipEntry(id), id);
    else assert.ok(b.classList.contains("pxd-epub__tocrow"), b.className);
  }
});

test("pane: a selection becomes a highlight in one undo group, painted inline, listed, and placed", async (t) => {
  const f = paneFixture();
  t.after(f.restore);
  const book = await f.host.createBlock({ parentUid: "board", string: "{{[[epub]]: https://x.org/a.epub}}" });
  await f.pane.open({ epubUid: book, cardUid: "card1", source: { url: "https://x.org/a.epub", title: "a" }, bytes: makeEpub() });
  const text = f.pane.chapterText();
  const start = text.indexOf("bright cold day");
  f.pane.showBarFor({ start, end: start + 15, rect: null });
  const el = f.pane.element();
  assert.equal(el.querySelector(".pxd-epub__bar").hidden, false);
  el.querySelector(".pxd-epub__swatch--green").click();
  el.querySelector(".pxd-epub__note").value = "a note";
  el.querySelector(".pxd-epub__mark-place").click();
  await settle();
  assert.equal(f.host.groups.length, 1);
  assert.equal(f.host.groups[0].writes, 3);
  const [hl] = f.pane.highlights();
  assert.equal(hl.quote, "bright cold day");
  assert.equal(hl.color, "green");
  assert.equal(hl.offset, start);
  assert.deepEqual(f.placed, [hl.uid], "Highlight & add to board places the card");
  const mark = markOf(el, hl.uid);
  assert.ok(mark, "painted inline");
  assert.equal(mark.textContent, "bright cold day");
  assert.equal(mark.classList.contains("pxd-epub__mark--green"), true);
  assert.equal(el.querySelector(".pxd-epub__bar").hidden, true);
  assert.equal(el.querySelector(".pxd-epub__count").textContent, "1");
  assert.deepEqual(f.counts.at(-1), 1);
  // The drawer row: Add to board, and drag carries the ((uid)) card payload.
  el.querySelector(".pxd-epub__hlbtn").click();
  const row = el.querySelector(".pxd-epub__hlrow");
  assert.equal(row.getAttribute("data-uid"), hl.uid);
  assert.equal(row.querySelector(".pxd-epub__hlquote").textContent, "bright cold day");
  assert.equal(row.querySelector(".pxd-epub__hlchap").textContent, "The First Chapter");
  row.querySelector(".pxd-epub__hladd").click();
  assert.deepEqual(f.placed, [hl.uid, hl.uid]);
  const data = new Map();
  const ev = f.stub.dispatch(row, "dragstart", { dataTransfer: { setData: (k, v) => data.set(k, v) } });
  assert.equal(ev.defaultPrevented, false);
  assert.equal(data.get("text/plain"), `((${hl.uid}))`);
  assert.ok(data.has(CARD_MIME));
});

test("pane: opening at a highlight goes to its chapter and flashes the exact passage", async (t) => {
  const f = paneFixture();
  t.after(f.restore);
  const book = await f.host.createBlock({ parentUid: "board", string: "{{[[epub]]: https://x.org/a.epub}}" });
  const parsed = await parseEpubBytes(makeEpub());
  const ch2 = await parsed.chapter(1);
  const at = ch2.text.indexOf("War is peace.");
  // Stored with a stale offset and the book's own spacing; the passage is still found.
  const uid = await writeEpubHighlight(f.host, { epubUid: book, chapterIndex: 1, href: "text/ch2.xhtml", quote: "War is peace. Freedom is slavery.", offset: at + 40, length: 33 });
  assert.equal(await f.pane.open({ epubUid: book, source: { url: "https://x.org/a.epub" }, bytes: makeEpub(), highlightUid: uid }), true);
  assert.equal(f.pane.chapterIndex(), 1);
  const mark = markOf(f.pane.element(), uid);
  assert.ok(mark);
  assert.equal(mark.textContent, "War is peace. Freedom is slavery.");
  assert.equal(mark.classList.contains("pxd-epub__mark--flash"), true);
  f.stub.flushTimers();
  assert.equal(mark.classList.contains("pxd-epub__mark--flash"), false);
  // A jump from another chapter switches back.
  await f.pane.showChapter(0);
  assert.equal(await f.pane.jumpTo(uid), true);
  assert.equal(f.pane.chapterIndex(), 1);
});

test("pane: images become blob URLs that close revokes; dispose leaves no node or listener", async (t) => {
  const f = paneFixture();
  t.after(f.restore);
  assert.equal(f.stub.listenerCount(), 4, "four delegated listeners on the pane");
  const book = await f.host.createBlock({ parentUid: "board", string: "x" });
  await f.pane.open({ epubUid: book, source: { url: "https://x.org/a.epub" }, bytes: makeEpub() });
  await settle();
  const img = f.pane.element().querySelector(".pxd-epub__img");
  assert.equal(img.getAttribute("src"), "blob:x/0");
  assert.equal(f.pane.blobCount(), 1);
  const escape = f.stub.dispatch(f.pane.element(), "keydown", { key: "Escape" });
  assert.ok(escape);
  assert.equal(f.pane.isOpen(), false);
  assert.deepEqual(f.revoked, ["blob:x/0"]);
  assert.equal(f.closed.length, 1);
  assert.equal(f.root.classList.contains("pxd-root--read"), false);
  assert.equal(f.root.querySelectorAll(".pxd-epub").length, 0);
  f.pane.dispose();
  assert.equal(f.stub.document.body.querySelectorAll("[class*=pxd-epub]").length, 0);
  assert.equal(f.stub.listenerCount(), 0);
});

test("loadEpubBytes: graph file reader for uploads, plain fetch, Roam's CORS proxy, then nothing (picker)", async () => {
  const bytes = makeEpub();
  const upload = "https://firebasestorage.googleapis.com/v0/b/firescript-577a2.appspot.com/o/x%2Fb.epub.enc?alt=media";
  const host = { canGetFile: () => true, getFile: async (u) => (u === upload ? new Blob([bytes]) : null), corsProxyUrl: () => "https://proxy.example" };
  assert.equal((await loadEpubBytes({ url: upload, encrypted: true }, { host, fetch: async () => { throw new Error("no"); } })).length, bytes.length);
  const calls = [];
  const fetch = async (u) => { calls.push(u); if (u.startsWith("https://proxy.example/")) return { ok: true, arrayBuffer: async () => bytes.buffer }; throw new TypeError("cors"); };
  assert.equal((await loadEpubBytes({ url: "https://books.example/a.epub" }, { host, fetch })).length, bytes.length);
  assert.deepEqual(calls, ["https://books.example/a.epub", "https://proxy.example/https://books.example/a.epub"]);
  assert.equal(await loadEpubBytes({ url: "http://localhost/a.epub" }, { host, fetch }), null);
  // The pane offers the file picker when nothing answers, and does not fetch before open.
  const f = paneFixture({ fetch: async () => { throw new TypeError("cors"); } });
  try {
    assert.equal(f.root.querySelectorAll(".pxd-epub").length, 0);
    assert.equal(await f.pane.open({ epubUid: "b1", source: { url: "http://localhost/a.epub" } }), false);
    assert.ok(f.pane.element().querySelector(".pxd-epub__file"));
    f.pane.dispose();
  } finally { f.restore(); }
});

test("blockRuns splits a block at highlight edges", () => {
  const runs = blockRuns({ text: "abcdefghij", start: 10, end: 20 }, [{ start: 12, end: 15, uid: "u1", color: "blue" }, { start: 14, end: 25, uid: "u2" }]);
  // Overlapping words carry both highlights, so neither one disappears.
  assert.deepEqual(runs.map((r) => [r.text, r.marks.map((m) => m.uid).join("+")]), [["ab", ""], ["cd", "u1"], ["e", "u1+u2"], ["fghij", "u2"]]);
});

// ---------------------------------------------------------------- wiring

test("cards, menu and tooltips know EPUB cards and EPUB highlight cards", () => {
  const host = memHost();
  host.blocks.set("hl0000001", { uid: "hl0000001", string: '> "bright cold day"', props: { [EPUB_PROP]: { epub: "book00001", chapter: 0, offset: 25, length: 15 } } });
  assert.deepEqual(epubCardState({ type: "card", kind: "note", uid: "c1", string: "{{[[epub]]: https://x.org/Dune.epub}}" }, null, host), { kind: "book", epubUid: "c1", source: parseEpubSource("{{[[epub]]: https://x.org/Dune.epub}}") });
  assert.equal(epubCardState({ type: "card", kind: "block", uid: "c2", string: "((bk1))", target: { kind: "block", uid: "bk1" } }, "{{[[epub]]: https://x.org/a.epub}}", host).epubUid, "bk1");
  const hl = epubCardState({ type: "card", kind: "block", uid: "c3", string: "((hl0000001))", target: { kind: "block", uid: "hl0000001" } }, '> "bright cold day"', host);
  assert.equal(hl.kind, "highlight");
  assert.equal(hl.highlight.epubUid, "book00001");
  assert.equal(epubCardState({ type: "card", kind: "block", uid: "c4", target: { kind: "block", uid: "zz" } }, "plain words", host), null);
  const ids = (ctx) => flattenMenu(buildMenu("card", { item: { uid: "c1" }, ...ctx })).map((m) => m.id);
  assert.ok(ids({ isEpub: true }).includes("read-epub"));
  assert.ok(ids({ isEpubHighlight: true }).includes("open-in-book"));
  assert.equal(ids({}).includes("read-epub"), false);
  for (const id of ["epub.read", "epub.open-in-book", "epub.toc", "epub.prev", "epub.next", "epub.smaller", "epub.bigger", "epub.highlights", "epub.close", "epub.color", "epub.mark", "epub.mark-place", "epub.jump", "epub.add"]) {
    assert.ok(TIP_TEXT[id]?.desc?.length > 12, id);
  }
});

test("the reader is a lazy piece, and the EPUB code bundles with no eval or Node-only import", async () => {
  assert.ok(PIECES.read.includes("src/model/epub.js"));
  assert.ok(PIECES.read.includes("src/view/epub-pane.js"));
  for (const file of ["src/model/epub.js", "src/view/epub-pane.js"]) {
    const src = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    for (const bad of ["new Function", "eval(", "import(", "node:", "require(", "innerHTML", "importScripts"]) assert.equal(src.includes(bad), false, `${bad} in ${file}`);
  }
  const out = await esbuild({ entryPoints: [new URL("../src/view/epub-pane.js", import.meta.url).pathname], bundle: true, write: false, format: "esm", platform: "browser", metafile: true, logLevel: "silent" });
  const text = out.outputFiles[0].text;
  for (const bad of ["new Function", "eval("]) assert.equal(text.includes(bad), false, bad);
  const inputs = Object.keys(out.metafile.inputs);
  // The same rule as DEPOT_FORBIDDEN in build.mjs.
  const forbidden = /^(?:src\/host\/(?:anydoc|device-ocr|ocr-web|ocr-web-worker|ocr-ort|clip-web|clip-web-worker|clip-ort|image-vectors)\.js|src\/model\/(?:ocr|clip)\/)/;
  assert.deepEqual(inputs.filter((p) => forbidden.test(p)), []);
});

test("the card renderer puts Read on a book card and Open in book on a highlight card; a click hands over the state", () => {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const strings = { hl0000001: '> "bright cold day"' };
  const host = {
    renderString(node, string) { node.textContent = string; },
    unmount() {},
    blockString: (uid) => strings[uid] ?? null,
    blockProps: (uid) => (uid === "hl0000001" ? { props: { ":plexus-epub": { ":epub": "bookCARD1", ":chapter": 0, ":offset": 25, ":length": 15 } }, string: strings[uid], pageTitle: "" } : null),
    pullTree: () => [],
    pullBoard: () => null,
    pagePreview: () => ({ exists: false, blocks: [] }),
  };
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  doc.body.append(sectionsLayer, itemsLayer);
  const idle = [];
  const timers = { idle(fn) { idle.push(fn); return () => {}; }, later() { return () => {}; } };
  const opened = [];
  const r = createItemRenderer({ doc, host, session: {}, itemsLayer, sectionsLayer, timers, onEpubOpen: (state, item) => opened.push([state.kind, item.uid, state.epubUid || state.highlight?.epubUid]) });
  try {
    const card = (uid, string, order, x) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/props": { ":plexus": { ":x": x, ":y": 0, ":w": 240, ":h": 140 } }, ":block/children": [] });
    const board = buildBoard({ ":block/uid": "board0001", ":block/string": "{{[[diagram]]:T}}", ":block/props": { ":plexus": { ":v": 2 } }, ":block/children": [
      card("bookCARD1", "{{[[epub]]: https://x.org/Dune.epub}}", 0, 0),
      card("hlCARD001", "((hl0000001))", 1, 300),
      card("noteCARD1", "plain words", 2, 600),
    ] });
    r.sync({ board, rects: worldRects(board), dirty: null, structural: true });
    r.setLod("detail", 1);
    r.scheduleContent({ visibleRect: { x: -1e4, y: -1e4, w: 2e4, h: 2e4 }, zoom: 1, tier: "detail" });
    for (let i = 0; idle.length && i < 50; i += 1) idle.shift()({ timeRemaining: () => 10, didTimeout: false });
    const book = r.shellOf("bookCARD1").querySelector(".pxd-epub-pill");
    const hl = r.shellOf("hlCARD001").querySelector(".pxd-epub-pill");
    assert.equal(book?.textContent, "Read");
    assert.equal(book.getAttribute("data-tip"), "epub.read");
    assert.equal(hl?.textContent, "Open in book");
    assert.equal(r.shellOf("noteCARD1").querySelector(".pxd-epub-pill"), null);
    assert.equal(r.shellOf("bookCARD1").classList.contains("pxd-item--epub"), true);
    book.click();
    hl.click();
    assert.deepEqual(opened, [["book", "bookCARD1", "bookCARD1"], ["highlight", "hlCARD001", "bookCARD1"]]);
  } finally {
    r.dispose();
    restore();
  }
});

// ---------------------------------------------------------------- margin notes: underline and margin bar

test("plan and reader keep underline and bar; a plain or unknown mark stores none", () => {
  const plan = planEpubHighlightWrite({ epubUid: "b", chapterIndex: 0, quote: "tea", offset: 0, length: 3, mark: "bar" });
  assert.equal(plan.block.props[EPUB_PROP].mark, "bar");
  const plain = planEpubHighlightWrite({ epubUid: "b", chapterIndex: 0, quote: "tea", offset: 0, length: 3, mark: "wavy" });
  assert.equal("mark" in plain.block.props[EPUB_PROP], false);
  assert.equal(parseEpubHighlight({ uid: "h", string: plan.block.string, props: plan.block.props }).mark, "bar");
});

test("pane: the bar offers Underline and Bar; both paint, list their kind, and the bar stretches on reflow", async (t) => {
  const f = paneFixture();
  t.after(f.restore);
  const book = await f.host.createBlock({ parentUid: "board", string: "{{[[epub]]: https://x.org/a.epub}}" });
  await f.pane.open({ epubUid: book, source: { url: "https://x.org/a.epub" }, bytes: makeEpub() });
  const el = f.pane.element();
  const text = f.pane.chapterText();
  const pick = (from, to) => f.pane.showBarFor({ start: text.indexOf(from), end: text.indexOf(to) + to.length, rect: null });
  pick("bright cold day", "bright cold day");
  el.querySelector(".pxd-epub__underline").click();
  await settle();
  pick("striking thirteen.", "Winston Smith");
  el.querySelector(".pxd-epub__barmark").click();
  await settle();
  const [under, bar] = f.pane.highlights();
  assert.deepEqual([under.mark, bar.mark], ["underline", "bar"]);
  const marksOf = (uid) => [...el.querySelectorAll(".pxd-epub__mark")].filter((m) => m.getAttribute("data-uid") === uid);
  assert.equal(marksOf(under.uid)[0].classList.contains("pxd-epub__mark--underline"), true);
  assert.equal(marksOf(under.uid)[0].getAttribute("data-pxd-hl"), under.uid);
  assert.equal(marksOf(bar.uid).length, 2, "a passage over a paragraph end paints in both");
  el.querySelector(".pxd-epub__hlbtn").click();
  assert.deepEqual([...el.querySelectorAll(".pxd-epub__hlkind")].map((n) => n.textContent), ["Underline", "Bar"]);
  // The bar in the margin follows the lines when they move.
  const flow = el.querySelector(".pxd-epub__flow");
  const place = (step) => {
    flow._rect = { left: 0, top: 50, width: 300, height: 300, right: 300, bottom: 350 };
    marksOf(bar.uid).forEach((m, i) => { m._rect = { left: 10, top: 60 + i * step, width: 100, height: 16, right: 110, bottom: 76 + i * step }; });
    for (const o of [...f.stub.observers]) if (o.active) o.cb([], o);
  };
  place(30);
  let edges = el.querySelectorAll(".pxd-epub__edge");
  assert.equal(edges.length, 1);
  assert.equal(edges[0].getAttribute("data-pxd-hl"), bar.uid);
  assert.deepEqual([edges[0].style.top, edges[0].style.height], ["10px", "46px"]);
  place(50);
  edges = el.querySelectorAll(".pxd-epub__edge");
  assert.equal(edges.length, 1, "placed again, not added again");
  assert.deepEqual([edges[0].style.top, edges[0].style.height], ["10px", "66px"]);
  for (const id of ["epub.underline", "epub.bar"]) assert.ok(tipEntry(id), id);
  f.pane.close();
  assert.equal([...f.stub.observers].filter((o) => o.active).length, 0, "close stops watching");
});

test("pane hooks: rectangles, the highlight under a point, and word of a new layout", async (t) => {
  const f = paneFixture();
  t.after(f.restore);
  const book = await f.host.createBlock({ parentUid: "board", string: "{{[[epub]]: https://x.org/a.epub}}" });
  let calls = 0;
  f.pane.onLayout(() => { calls += 1; });
  await f.pane.open({ epubUid: book, source: { url: "https://x.org/a.epub" }, bytes: makeEpub() });
  assert.ok(calls >= 1, "told after painting");
  const text = f.pane.chapterText();
  const at = text.indexOf("bright cold day");
  const uid = await f.pane.highlightRange(at, at + 15);
  const el = f.pane.element();
  const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
  el._rect = box(100, 10, 400, 600);
  el.querySelector(".pxd-epub__stage")._rect = box(100, 60, 400, 500);
  markOf(el, uid)._rect = box(130, 90, 120, 16);
  assert.deepEqual(f.pane.highlightRects(uid), [{ left: 30, top: 80, width: 120, height: 16 }]);
  assert.equal(f.pane.highlightAt(140, 95), uid);
  assert.equal(f.pane.highlightAt(140, 300), "");
  let before = calls;
  for (const o of [...f.stub.observers]) if (o.active) o.cb([], o);
  assert.equal(calls, before + 1, "told after a size change");
  await f.pane.showChapter(1);
  assert.ok(calls > before + 1, "told after another chapter is painted");
  assert.deepEqual(f.pane.highlightRects(uid), [], "not in this chapter");
  before = calls;
  f.pane.close();
  assert.equal(calls, before + 1, "told on close");
  assert.equal(f.pane.highlightAt(140, 95), "");
});
