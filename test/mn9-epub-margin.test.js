// MN-9: margin notes in the EPUB pane, per chapter. A two-chapter book on tea built in memory, a fake margin
// (contract-diagram.wo.md) and the stub DOM with a toy layout. Made-up text only.
import assert from "node:assert/strict";
import test from "node:test";
import { crc32, deflateRawSync } from "node:zlib";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeMargin, fakeLayout, kitReadyDom, recordingResizeObserver, rect } from "./fixtures/fake-margin.js";
import { parseEpubSource, readEpubHighlights, writeEpubHighlight } from "../src/model/epub.js";
import { createEpubPane } from "../src/view/epub-pane.js";
import { MARGIN_PANE_EXTRA } from "../src/view/text-margin.js";
import { TIP_TEXT } from "../src/view/tooltip-text.js";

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

const CH1 = `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Green Tea</h1>
<p>Green leaves are heated soon after picking so they keep their colour.</p>
<p>A second pot can be poured from the same leaves.</p>
<p>Water that is too hot turns the cup bitter.</p></body></html>`;
const CH2 = `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Black Tea</h1>
<p>Black leaves are left to darken before they are dried.</p>
<p>They take boiling water well.</p></body></html>`;
const OPF = `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>A Small Book of Tea</dc:title></metadata>
<manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/></manifest>
<spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`;
const book = () => zip([
  { name: "mimetype", data: "application/epub+zip", store: true },
  { name: "META-INF/container.xml", data: '<container><rootfiles><rootfile full-path="OEBPS/c.opf"/></rootfiles></container>' },
  { name: "OEBPS/c.opf", data: OPF },
  { name: "OEBPS/c1.xhtml", data: CH1 },
  { name: "OEBPS/c2.xhtml", data: CH2 },
]);

function memHost() {
  const blocks = new Map();
  const kids = new Map();
  let n = 0;
  const host = {
    blocks,
    async group(fn) { return fn(); },
    async createBlock({ parentUid, string = "", props }) {
      const uid = `blk${String(n += 1).padStart(6, "0")}`;
      blocks.set(uid, { uid, string, props: props ? JSON.parse(JSON.stringify(props)) : {}, parentUid });
      if (!kids.has(parentUid)) kids.set(parentUid, []);
      kids.get(parentUid).push(uid);
      return uid;
    },
    outlineKids(ids) {
      const out = new Map();
      for (const id of ids) out.set(id, (kids.get(id) || []).map((uid, order) => ({ uid, string: blocks.get(uid).string, open: true, order })));
      return out;
    },
    blockProps(uid) { const b = blocks.get(uid); return b ? { props: b.props, string: b.string, pageTitle: "" } : null; },
    blockString(uid) { return blocks.get(uid)?.string ?? null; },
    kidsOf: (uid) => kids.get(uid) || [],
  };
  return host;
}

const BLOCK_H = 40;
function layoutRules({ rootW }) {
  return (el) => {
    const cls = el.classList;
    if (cls.contains("pxd-root")) return rect(0, 0, rootW, 800);
    const pane = el.closest?.(".pxd-epub");
    if (!pane) return null;
    const w = Math.min(parseInt(pane.style.width, 10) || 400, rootW - 48);
    const left = rootW - w;
    if (el === pane) return rect(left, 0, w, 800);
    const stage = pane.querySelector(".pxd-epub__stage");
    const top0 = 90 - (stage?.scrollTop || 0);
    if (cls.contains("pxd-epub__stage")) return rect(left, 80, w, 700);
    const cols = (f) => (f?.classList?.contains("pxd-mgn-host--cols") ? 236 : 0);
    if (cls.contains("pxd-epub__flow")) return rect(left + 20, top0, w - 40 - cols(el), 1000);
    const block = el.closest?.("[data-start]");
    if (!block) return null;
    const flow = block.parentElement;
    const i = flow.children ? [...flow.children].filter((c) => c.hasAttribute?.("data-start")).indexOf(block) : 0;
    const top = top0 + i * BLOCK_H;
    if (el === block) return rect(left + 20, top, w - 40 - cols(flow), BLOCK_H - 8);
    if (el.tagName === "MARK") return rect(left + 30, top + 2, 140, 18);
    return null;
  };
}

function fixture(t, { rootW = 1400, margin = createFakeMargin() } = {}) {
  const stub = kitReadyDom(createDomStub());
  fakeLayout(stub, layoutRules({ rootW }));
  const restore = stub.install();
  t.after(restore);
  recordingResizeObserver(stub);
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const host = memHost();
  const pane = createEpubPane({ doc: stub.document, root, host, storage: stub.localStorage, urls: { createObjectURL: () => "blob:x", revokeObjectURL() {} }, toast: () => {}, margin });
  t.after(() => pane.dispose());
  return { stub, root, host, pane, margin, el: () => pane.element(), flow: () => pane.element().querySelector(".pxd-epub__flow") };
}

const settle = async (stub) => {
  for (let i = 0; i < 5; i += 1) {
    await new Promise((r) => setTimeout(r, 1));
    stub.flushFrames();
  }
};
const noteBox = (el, id) => el.querySelectorAll(".mgn-note").find((b) => b.getAttribute("data-note-id") === id) || null;

async function openBook(f, highlightsBefore = []) {
  const epubUid = await f.host.createBlock({ parentUid: "board", string: "{{[[epub]]: https://x.org/tea.epub}}" });
  const uids = [];
  for (const h of highlightsBefore) uids.push(await writeEpubHighlight(f.host, { epubUid, ...h }));
  await f.pane.open({ epubUid, cardUid: "card1", source: parseEpubSource("{{[[epub]]: https://x.org/tea.epub}}"), bytes: book() });
  await settle(f.stub);
  return { epubUid, uids };
}

const at = (text, words) => ({ quote: words, offset: text.indexOf(words), length: words.length });

test("a chapter's notes sit in a column beside their highlights; other chapters are not read", async (t) => {
  const margin = createFakeMargin();
  const f = fixture(t, { margin });
  // Chapter text: "Green Tea\n\nGreen leaves ...". Offsets come from the chapter text the pane builds.
  const first = await openBook(f);
  const text1 = f.pane.chapterText();
  const h1 = await writeEpubHighlight(f.host, { epubUid: first.epubUid, chapterIndex: 0, ...at(text1, "Water that is too hot") });
  const h2 = await writeEpubHighlight(f.host, { epubUid: first.epubUid, chapterIndex: 1, quote: "boiling water", offset: 70, length: 13 });
  margin.store.push({ uid: "n1", string: "Cooler for green", parent: h1, children: [] });
  margin.store.push({ uid: "n2", string: "Fine for black", parent: h2, children: [] });
  f.pane.refreshHighlights();
  await settle(f.stub);
  assert.deepEqual(margin.calls.read.at(-1), [h1], "only this chapter's highlights");
  assert.equal(f.el().style.width, `${400 + MARGIN_PANE_EXTRA}px`);
  assert.equal(f.root.style["--pxd-read-w"], `${400 + MARGIN_PANE_EXTRA}px`, "the board makes room for the wider pane");
  assert.equal(f.pane.margin.mode(), "column");
  const column = f.flow().querySelector(".mgn-column");
  assert.ok(column);
  assert.ok(noteBox(column, "n1"));
  assert.equal(noteBox(f.el(), "n2"), null, "a note in another chapter is not shown");
  // Water... is the 4th block (index 3): 3 * 40 below the flow, its mark 2 px lower.
  assert.equal(noteBox(column, "n1").style.transform, `translateY(${3 * BLOCK_H + 2}px)`);
  await f.pane.showChapter(1);
  await settle(f.stub);
  assert.deepEqual(margin.calls.read.at(-1), [h2]);
  assert.ok(noteBox(f.flow(), "n2"));
  assert.equal(noteBox(f.el(), "n1"), null);
});

test("narrow: notes go inline under their paragraph", async (t) => {
  const margin = createFakeMargin();
  const f = fixture(t, { margin, rootW: 600 });
  const first = await openBook(f);
  const h1 = await writeEpubHighlight(f.host, { epubUid: first.epubUid, chapterIndex: 0, ...at(f.pane.chapterText(), "second pot") });
  margin.store.push({ uid: "n1", string: "Two steeps", parent: h1, children: [] });
  f.pane.refreshHighlights();
  await settle(f.stub);
  assert.equal(f.pane.margin.mode(), "inline");
  const blocks = f.flow().querySelectorAll("[data-start]");
  const wrap = blocks[2].nextElementSibling;
  assert.ok(wrap?.classList.contains("mgn-inline"));
  assert.ok(noteBox(wrap, "n1"));
  assert.match(wrap.querySelector(".pxd-mgn-tag").textContent, /second pot/);
});

test("Note makes the highlight and its margin note, focused; the note text comes from the one-line input", async (t) => {
  // MFA-2: the note is the highlight's child, written in the highlight's own undo step (not through margin.addNote).
  let host = null;
  const margin = createFakeMargin({ hostKids: (uid) => host.kidsOf(uid).map((k) => ({ uid: k, string: host.blockString(k) })) });
  const f = fixture(t, { margin });
  host = f.host;
  const first = await openBook(f);
  const text = f.pane.chapterText();
  const s = text.indexOf("same leaves");
  f.pane.showBarFor({ start: s, end: s + "same leaves".length, rect: null });
  const btn = f.el().querySelector(".pxd-epub__notebtn");
  assert.equal(btn.hidden, false);
  assert.ok(TIP_TEXT[btn.getAttribute("data-tip")]);
  f.el().querySelector(".pxd-epub__note").value = "Steep again";
  f.stub.dispatch(btn, "click");
  await settle(f.stub);
  const rows = readEpubHighlights(f.host, first.epubUid);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].quote, "same leaves");
  assert.deepEqual(margin.calls.addNote, []);
  const kids = f.host.kidsOf(rows[0].uid);
  assert.deepEqual(kids.map((k) => f.host.blockString(k)), ["Steep again"], "the one-line note is the margin note");
  const box = noteBox(f.flow(), kids[0]);
  assert.ok(box);
  assert.equal(f.stub.document.activeElement === box, true);
});

test("no margin: the Note button stays hidden and the pane keeps its width", async (t) => {
  const f = fixture(t, { margin: null });
  await openBook(f);
  const s = f.pane.chapterText().indexOf("same leaves");
  f.pane.showBarFor({ start: s, end: s + 11, rect: null });
  assert.equal(f.el().querySelector(".pxd-epub__notebtn").hidden, true);
  assert.equal(f.el().style.width, "400px");
  assert.equal(f.root.querySelectorAll(".mgn-root").length, 0);
});

test("Escape in a note leaves the pane open; close and dispose stop the watch and leave no margin node", async (t) => {
  const margin = createFakeMargin();
  const f = fixture(t, { margin });
  const first = await openBook(f);
  const h1 = await writeEpubHighlight(f.host, { epubUid: first.epubUid, chapterIndex: 0, ...at(f.pane.chapterText(), "second pot") });
  margin.store.push({ uid: "n1", string: "Two steeps", parent: h1, children: [] });
  f.pane.refreshHighlights();
  await settle(f.stub);
  const body = noteBox(f.flow(), "n1").querySelector(".mgn-note__body");
  f.stub.dispatch(body, "keydown", { key: "Escape" });
  assert.equal(f.pane.isOpen(), true);
  f.pane.close();
  assert.equal(margin.watching(), 0);
  assert.equal(f.root.querySelectorAll(".mgn-root").length, 0);
  assert.equal(f.el().style.width, "400px");
  f.pane.dispose();
  assert.equal(margin.calls.mounted, margin.calls.unmounted);
});
