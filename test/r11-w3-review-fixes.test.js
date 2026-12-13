// Regression tests for W3-Review must-fix findings + safety hardening (v3.64.0).
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";

import { parseVideoSource } from "../src/model/video-macro.js";
import { planTimestampCard, planTimestampInsert, planTranscriptWrites } from "../src/model/video.js";
import { epubHighlightString, quoteFromString } from "../src/model/epub-source.js";
import { locateHighlightInChapter } from "../src/model/epub.js";
import { createEpubPane } from "../src/view/epub-pane.js";
import { createWebReader, markRanges } from "../src/view/web-pane.js";
import { createItemRenderer } from "../src/view/cards.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { inReaderText, READER_TEXT } from "../src/view/overlay-hit.js";
import { createHelperClient } from "../src/host/parse-helper-client.js";
import { createDomStub } from "./fixtures/dom-stub.js";

// Minimal stored/deflated ZIP builder for EPUB file-picker test.
function makeZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  for (const [name, content] of files) {
    const nameB = Buffer.from(name, "utf8");
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const comp = deflateRawSync(raw);
    const crc = crc32(raw);
    const local = Buffer.alloc(30 + nameB.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameB.length, 26);
    nameB.copy(local, 30);
    locals.push(local, comp);
    const cent = Buffer.alloc(46 + nameB.length);
    cent.writeUInt32LE(0x02014b50, 0);
    cent.writeUInt16LE(20, 4);
    cent.writeUInt16LE(20, 6);
    cent.writeUInt16LE(8, 10);
    cent.writeUInt32LE(crc, 16);
    cent.writeUInt32LE(comp.length, 20);
    cent.writeUInt32LE(raw.length, 24);
    cent.writeUInt16LE(nameB.length, 28);
    cent.writeUInt32LE(offset, 42);
    nameB.copy(cent, 46);
    centrals.push(cent);
    offset += local.length + comp.length;
  }
  const cdSize = centrals.reduce((a, b) => a + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, ...centrals, eocd]));
}

const sampleEpub = () => makeZip([
  ["mimetype", "application/epub+zip"],
  ["META-INF/container.xml", `<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`],
  ["OEBPS/content.opf", `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Quotes Book</dc:title></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>`],
  ["OEBPS/c1.xhtml", `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chapter One</h1><p>She said "hello world" clearly.</p></body></html>`],
]);

test("W3-Review #1: non-video Firebase uploads (.docx/.xlsx/.zip/.epub/.pdf) outside macros are NOT videos", () => {
  const base = "https://firebasestorage.googleapis.com/v0/b/firescript-577a2.appspot.com/o/imgs%2Fapp%2FReadwisenotes%2F";
  for (const ext of ["report.docx", "sheet.xlsx", "bundle.zip", "book.epub", "paper.pdf", "notes.md", "photo.png"]) {
    assert.equal(parseVideoSource(`[${ext}](${base}${ext}?alt=media&token=abc)`), null, `md link ${ext} is not video`);
    assert.equal(parseVideoSource(`${base}${ext}?alt=media&token=abc`), null, `bare url ${ext} is not video`);
  }
  assert.equal(parseVideoSource(`[clip.mp4](${base}clip.mp4?alt=media&token=abc)`)?.provider, "html5-video");
  assert.equal(parseVideoSource(`{{[[video]]: ${base}clip.mp4?alt=media&token=abc}}`)?.provider, "html5-video");
  assert.equal(parseVideoSource(`{{[[video]]: ${base}opaqueIdNoExt?alt=media&token=abc}}`)?.provider, "html5-video");
  assert.equal(parseVideoSource(`{{[[audio]]: ${base}clip.mp3?alt=media&token=abc}}`)?.provider, "html5-audio");
});

test("W3-Review #2: video transcripts, timestamps, and EPUB highlights escape Roam syntax", () => {
  const plan = planTranscriptWrites({
    videoUid: "vid123456",
    lines: [{ seconds: 12, text: "Intro #music [[Page]] ((ref)) {{macro}} Author:: Alice" }],
  });
  const line = plan.children[0].string;
  assert.ok(line.startsWith("{{[[video-timestamp]]: ((vid123456)) 00:00:12}} "));
  const body = line.slice("{{[[video-timestamp]]: ((vid123456)) 00:00:12}} ".length);
  assert.equal(body.includes("[["), false);
  assert.equal(body.includes("(("), false);
  assert.equal(body.includes("{{"), false);
  assert.equal(body.includes("::"), false);
  assert.equal(/(^|\s)#music/.test(body), false);

  const ins = planTimestampInsert({ videoUid: "vid123456", seconds: 30, text: "#tag [[Page]] Key:: Val" });
  const insBody = ins.string.slice("{{[[video-timestamp]]: ((vid123456)) 00:00:30}} ".length);
  assert.equal(insBody.includes("[["), false);
  assert.equal(insBody.includes("::"), false);

  const card = planTimestampCard({ videoUid: "vid123456", seconds: 45, text: "[[Page]] #tag" });
  const cardBody = card.string.slice("{{[[video-timestamp]]: ((vid123456)) 00:00:45}} ".length);
  assert.equal(cardBody.includes("[["), false);

  const epubHl = epubHighlightString("Quote with [[Page]] #tag Key:: Val");
  assert.equal(epubHl.includes("[["), false);
  assert.equal(epubHl.includes("::"), false);
});

test("W3-Review #3: .pxd-web-pane is in READER_TEXT, CHROME_ZONES, and board drop-skip", () => {
  assert.ok(READER_TEXT.includes(".pxd-web-pane"));
  const stub = createDomStub();
  const pane = stub.document.createElement("div");
  pane.className = "pxd-web-pane";
  const row = stub.document.createElement("div");
  pane.append(row);
  assert.equal(inReaderText(row), true);
  const bv = readFileSync(new URL("../src/view/board-view.js", import.meta.url), "utf8");
  assert.match(bv, /CHROME_ZONES = "[^"]*\.pxd-web-pane/);
  assert.match(bv, /closest\?\.\("\.pxd-read, \.pxd-video, \.pxd-web-pane"\)\) return;/);
});

test("W3-Review #4: EPUB file picker renders chapter 0 after picking a file", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  stub.document.body.append(root);
  const host = { pullTree: () => [], blockProps: () => ({}), blockString: () => "" };
  const epub = sampleEpub();
  const pane = createEpubPane({ doc: stub.document, root, host, fetch: async () => { throw new Error("blocked"); } });
  try {
    const ok = await pane.open({ epubUid: "ep1", cardUid: "c1", source: { url: "https://blocked.example/book.epub", title: "Blocked" } });
    assert.equal(ok, false, "open falls back to file picker");
    const input = pane.element().querySelector("input.pxd-epub__file");
    assert.ok(input, "file input rendered");
    input.files = [{ arrayBuffer: async () => epub.buffer.slice(epub.byteOffset, epub.byteOffset + epub.byteLength) }];
    stub.dispatch(input, "change", {});
    // Let async onFile settle.
    for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 10));
    assert.equal(pane.chapterIndex(), 0, "chapter 0 is shown after file pick");
    assert.match(pane.chapterText(), /hello world/);
  } finally {
    pane.dispose();
    restore();
  }
});

test("W3-Review #5: straight double quotes match in both EPUB locateHighlightInChapter and web-pane markRanges", () => {
  const chapterText = `Chapter One\nShe said "hello world" clearly.`;
  const stored = epubHighlightString(`She said "hello world"`);
  const parsedQuote = quoteFromString(stored);
  const hit = locateHighlightInChapter(chapterText, { quote: parsedQuote, offset: 0, length: 0 });
  assert.ok(hit, "EPUB highlight with straight double quotes is located");
  assert.equal(chapterText.slice(hit.start, hit.end), `She said "hello world"`);

  const ranges = markRanges([{ text: `She said "hello world" clearly.` }], [{ uid: "h1", quote: `She said ”hello world”` }]);
  assert.equal(ranges.length, 1, "web-pane markRanges matches curly-stored straight double quotes");
  assert.equal(ranges[0].uid, "h1");
});

test("W3-Review hardening: ocrImageBytes refuses non-loopback helper URLs", async () => {
  let called = 0;
  const client = createHelperClient({
    fetch: async () => { called += 1; return { status: 200, json: async () => ({ text: "oops" }) }; },
    settings: { "parse-helper-url": "https://evil.example:48765" },
    storage: { getItem: () => "tok-123", setItem() {}, removeItem() {} },
  });
  const out = await client.ocrImageBytes({ bytes: new Uint8Array([137, 80, 78, 71]), mimeType: "image/png" });
  assert.equal(out, null);
  assert.equal(called, 0, "never sends picture bytes to non-loopback host");
});

test("W3-Live #1 (HEP-12): real mouse click (pointerdown -> mousedown -> focusin -> click) on video Play opens pane without mounting inline embed", () => {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const root = doc.createElement("div");
  root.className = "pxd-root";
  const itemsLayer = doc.createElement("div");
  const sectionsLayer = doc.createElement("div");
  root.append(sectionsLayer, itemsLayer);
  doc.body.append(root);
  const idleQueue = [];
  const rendered = [];
  const opened = [];
  const host = {
    renderString(node, string) { node.textContent = string; },
    renderBlock(node, uid) { rendered.push(uid); node.append(doc.createElement("iframe")); },
    unmount() {},
    blockString: () => null,
    pullTree: () => [],
  };
  const fb = "https://firebasestorage.googleapis.com/v0/b/firescript-577a2.appspot.com/o/imgs%2Fapp%2FReadwisenotes%2Fdemo.mp4?alt=media&token=abc";
  const board = buildBoard({
    ":block/uid": "boardlive1",
    ":block/string": "{{[[diagram]]:Videos}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [
      { ":block/uid": "ytlive01", ":block/string": "{{[[video]]: https://www.youtube.com/watch?v=dQw4w9WgXcQ}}", ":block/order": 0, ":block/props": { ":plexus": { ":x": 0, ":y": 0, ":w": 280, ":h": 200 } }, ":block/children": [] },
      { ":block/uid": "mp4live1", ":block/string": `{{[[video]]: ${fb}}}`, ":block/order": 1, ":block/props": { ":plexus": { ":x": 320, ":y": 0, ":w": 280, ":h": 200 } }, ":block/children": [] },
    ],
  });
  const r = createItemRenderer({
    doc, host, session: {}, itemsLayer, sectionsLayer,
    onVideoOpen: (uid, opts) => opened.push([uid, opts?.source?.provider || ""]),
    timers: { idle(fn) { idleQueue.push(fn); return () => {}; }, later() { return () => {}; } },
  });
  try {
    r.sync({ board, rects: worldRects(board), structural: true });
    r.setLod("detail", 1);
    r.scheduleContent({ visibleRect: { x: -100, y: -100, w: 2000, h: 1000 }, zoom: 1, tier: "detail" });
    while (idleQueue.length) idleQueue.shift()({ timeRemaining: () => 10 });

    // Selecting a video card must keep its poster at rest (never auto-mount Roam's inline embed).
    r.setSelection(["ytlive01"]);
    assert.equal(rendered.length, 0, "selecting video card mounts 0 inline embeds");
    assert.ok(root.querySelector("[data-uid=ytlive01] .pxd-video-poster"), "poster stays mounted after select");

    for (const [uid, provider] of [["ytlive01", "youtube"], ["mp4live1", "html5-video"]]) {
      const btn = root.querySelector(`[data-uid=${uid}] button.pxd-video-play`);
      assert.ok(btn, `${uid} has Play button`);
      stub.dispatch(btn, "pointerdown", {});
      stub.dispatch(btn, "mousedown", {});
      stub.dispatch(btn, "focusin", {});
      assert.ok(root.querySelector(`[data-uid=${uid}] .pxd-video-poster`), `${uid} poster survives focusin`);
      assert.equal(rendered.length, 0, `${uid} focusin mounts 0 inline embeds`);
      stub.dispatch(btn, "click", {});
      assert.deepEqual(opened[opened.length - 1], [uid, provider], `${uid} opens video pane`);
    }
    assert.equal(rendered.length, 0, "no inline embeds mounted across both clicks");
  } finally {
    r.dispose();
    restore();
  }
});

test("W3-Live #2 & #3 (IMG-1): kind chip row has flex: none and Change kind stays visible in Pictures grid", () => {
  const kindCss = readFileSync(new URL("../src/css/image-kinds.css", import.meta.url), "utf8");
  const panelCss = readFileSync(new URL("../src/css/panel-search.css", import.meta.url), "utf8");
  assert.match(kindCss, /\.pxd-root \.pxd-panel__kinds\s*\{[^}]*flex:\s*none\s*;/s);
  assert.match(panelCss, /\.pxd-panel__row-act:not\(\.pxd-panel__row-like\):not\(\.pxd-panel__row-kind\)/);
  assert.match(kindCss, /\.pxd-panel__list--grid \.pxd-panel__row--image \.pxd-panel__row-kind\s*\{[^}]*position:\s*absolute/s);
  assert.match(kindCss, /prefers-reduced-motion:\s*reduce[\s\S]*\.pxd-panel__row-kind[\s\S]*transition:\s*none/);
});

test("W3-Live #4 (HEP-14): web reader paints new highlight & mark immediately even when pullTree serves stale cache", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const root = doc.createElement("div");
  doc.body.append(root);
  let seq = 1;
  const created = [];
  // Stale pullTree always returns only the pre-highlight Readable text child (simulating boardCache before watch echo).
  const staleTree = {
    ":block/uid": "web1",
    ":block/children": [{
      ":block/uid": "rd1",
      ":block/string": "Readable text",
      ":block/children": [{ ":block/uid": "p1", ":block/string": "This is not a service, it is a local reading pane." }],
    }],
  };
  const host = {
    generateUid: () => `u${seq++}`,
    pullTree: () => staleTree,
    blockString: () => "https://example.com/essay",
    async group(fn) { return fn(); },
    async createBlock(op) { created.push(op); return op.uid || `u${seq++}`; },
    async updateString() {},
    async deleteBlock() {},
  };
  const addedRefs = [];
  const toasts = [];
  const reader = createWebReader({
    doc,
    view: stub.window,
    root,
    host,
    session: {
      addRefCards: async (cards) => { addedRefs.push(cards); return ["refCard1"]; },
      addEdge: async () => {},
    },
    itemOf: () => ({ uid: "web1", string: "https://example.com/essay", content: [] }),
    rectOf: () => ({ x: 0, y: 0, w: 300, h: 160 }),
    toast: (m) => toasts.push(m),
  });
  try {
    await reader.open("web1");
    const hl1 = await reader.highlight({ quote: "This is not a service", note: "Important", addToBoard: true });
    assert.ok(hl1, "first highlight returns uid");
    assert.equal(root.querySelectorAll(".pxd-web-pane__hl-row").length, 1, "highlight row paints at once");
    assert.equal(root.querySelectorAll("mark.pxd-web-pane__mark").length, 1, "inline mark paints at once");
    assert.equal(root.querySelector(".pxd-web-pane__hl-note")?.textContent, "Important");

    // Second quick highlight before watch echo reuses the same Highlights parent UID (no duplicate header).
    const hl2 = await reader.highlight({ quote: "local reading pane" });
    assert.ok(hl2, "second highlight returns uid");
    const headers = created.filter((c) => c.string === "Highlights");
    assert.equal(headers.length, 1, "only one Highlights header created across rapid highlights");
    assert.equal(root.querySelectorAll(".pxd-web-pane__hl-row").length, 2, "both highlights visible");
  } finally {
    reader.dispose();
    restore();
  }
});
