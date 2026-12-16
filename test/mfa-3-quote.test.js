// MFA-3 (margin review must-fix 3): a new highlight's quote never holds margin text. In the narrow layout the notes sit
// inline between paragraphs; a selection dragged across one must give the article's words only, and a selection that
// starts or ends inside margin content is not a highlight. Made-up text only (tea).
import assert from "node:assert/strict";
import test from "node:test";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeMargin, fakeLayout, kitReadyDom, recordingResizeObserver, rect } from "./fixtures/fake-margin.js";
import { teaBook } from "./fixtures/tea-epub.js";
import { HIGHLIGHTS_HEADER, READABLE_HEADER, locateWebQuote } from "../src/model/web-card.js";
import { highlightQuote } from "../src/model/web-link.js";
import { parseEpubSource, writeEpubHighlight } from "../src/model/epub.js";
import { createWebReader } from "../src/view/web-pane.js";
import { createEpubPane } from "../src/view/epub-pane.js";

const PARA_H = 48;
const say = (i) => `Paragraph ${i} on tea: leaves picked in spring are steeped briefly so the cup stays sweet and clear.`;
const NOTE = "Bridges of steam over the cup";

function memHost(paragraphs) {
  const blocks = new Map([["card1", { uid: "card1", string: "https://example.com/tea", kids: [] }]]);
  let n = 0;
  const add = (parentUid, uid, string, extra = {}) => {
    blocks.set(uid, { uid, string, kids: [], ...extra });
    blocks.get(parentUid).kids.push(uid);
    return uid;
  };
  add("card1", "readable", READABLE_HEADER, { open: false });
  paragraphs.forEach((p, i) => add("readable", `p${i}`, p));
  const node = (uid) => {
    const b = blocks.get(uid);
    return { ":block/uid": b.uid, ":block/string": b.string, ":block/open": b.open !== false, ":block/children": b.kids.map((k, i) => ({ ...node(k), ":block/order": i })) };
  };
  return {
    blocks,
    generateUid: () => `u${(n += 1)}`,
    async group(fn) { return fn(); },
    async createBlock({ parentUid, uid, string, open, props }) { return add(parentUid, uid || `auto${(n += 1)}`, string, { open, props }); },
    async updateString(uid, string) { blocks.get(uid).string = string; },
    async deleteBlock(uid) { blocks.delete(uid); },
    blockString: (uid) => blocks.get(uid)?.string ?? "",
    blockProps: (uid) => (blocks.has(uid) ? { props: blocks.get(uid).props || {}, string: blocks.get(uid).string } : null),
    pullTree: (uid) => (blocks.has(uid) ? node(uid) : null),
    corsProxyUrl: () => "",
    childrenOf: (uid) => node(uid)[":block/children"],
    highlightUids: () => {
      const head = [...blocks.values()].find((b) => b.string === HIGHLIGHTS_HEADER);
      return head ? head.kids.slice() : [];
    },
  };
}

function webLayout(rootW) {
  return (el) => {
    const cls = el.classList;
    if (cls.contains("pxd-root")) return rect(0, 0, rootW, 800);
    const pane = el.closest?.(".pxd-web-pane");
    if (!pane) return null;
    const w = Math.min(parseInt(pane.style.width, 10) || 380, rootW * 0.9);
    const left = rootW - w;
    if (cls.contains("pxd-web-pane")) return rect(left, 0, w, 800);
    if (cls.contains("pxd-web-pane__scroll")) return rect(left, 80, w, 600);
    if (cls.contains("pxd-web-pane__text")) return rect(left + 16, 84, w - 32, 4000);
    const para = el.closest?.("[data-para]");
    if (!para) return null;
    const top = 84 + Number(para.getAttribute("data-para")) * PARA_H;
    if (el === para) return rect(left + 16, top, w - 32, PARA_H - 8);
    if (el.tagName === "MARK") return rect(left + 40, top + 2, 120, 18);
    return null;
  };
}

const settle = async (stub) => {
  for (let i = 0; i < 6; i += 1) {
    await new Promise((r) => setImmediate(r));
    stub.flushFrames();
  }
};

// Narrow: the note on paragraph 2's highlight sits inline between paragraphs 2 and 3.
async function webFixture(t) {
  const stub = kitReadyDom(createDomStub());
  fakeLayout(stub, webLayout(560));
  const restore = stub.install();
  t.after(restore);
  recordingResizeObserver(stub);
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const paragraphs = Array.from({ length: 6 }, (_, i) => say(i));
  const host = memHost(paragraphs);
  const margin = createFakeMargin();
  const itemOf = (uid) => (uid === "card1" ? { uid, type: "card", kind: "note", string: host.blocks.get("card1").string, content: host.childrenOf("card1") } : null);
  const reader = createWebReader({ doc: stub.document, root, host, session: null, itemOf, rectOf: () => null, toast: () => {}, margin });
  t.after(() => reader.dispose());
  const f = { stub, root, host, margin, reader, paragraphs, pane: () => root.querySelector(".pxd-web-pane"), text: () => root.querySelector(".pxd-web-pane__text") };
  await reader.open("card1");
  const first = await reader.highlight({ quote: say(2).slice(0, 30), at: { para: 2, offset: 0 } });
  margin.store.push({ uid: "n1", string: NOTE, parent: first, children: [] });
  margin.fire();
  await settle(stub);
  assert.equal(reader.margin.mode(), "inline");
  const p2 = f.text().querySelector('[data-para="2"]');
  const wrap = p2.nextElementSibling;
  assert.ok(wrap?.classList.contains("mgn-inline"), "the note sits between paragraphs 2 and 3");
  return { ...f, first, wrap };
}

// The text nodes under an element, in order (a highlight paints a paragraph in several runs).
const textNodes = (el) => {
  const out = [];
  const walk = (n) => { if (n.nodeType === 3) out.push(n); else for (const c of [...(n.childNodes || [])]) walk(c); };
  walk(el);
  return out;
};

// A browser selection: its toString holds what the browser would copy, note words included.
function select(f, { anchor, anchorOffset, focus, focusOffset, copied }) {
  f.stub.window.getSelection = () => ({
    isCollapsed: false,
    rangeCount: 1,
    anchorNode: anchor,
    focusNode: focus,
    toString: () => copied,
    getRangeAt: () => ({ startContainer: anchor, startOffset: anchorOffset, endContainer: focus, endOffset: focusOffset, getBoundingClientRect: () => null, intersectsNode: () => true }),
    removeAllRanges() {},
  });
  f.stub.dispatch(anchor.nodeType === 3 ? anchor.parentElement : anchor, "mouseup", {});
}

test("web: a selection dragged across an inline note quotes the article's words only, found again on reload", async (t) => {
  const f = await webFixture(t);
  const p2 = f.text().querySelector('[data-para="2"]');
  const p3 = f.text().querySelector('[data-para="3"]');
  const end2 = textNodes(p2).at(-1);
  const start3 = textNodes(p3)[0];
  const tail2 = "so the cup stays sweet and clear.";
  const head3 = "Paragraph 3 on tea";
  // The browser's text for this range runs through the inline note: its tag, its words, its chips.
  const copied = `${tail2}\n${f.wrap.textContent}\n${head3}`;
  assert.match(copied, /Bridges of steam/, "the copied text holds the note's words");
  select(f, { anchor: end2, anchorOffset: end2.textContent.indexOf(tail2), focus: start3, focusOffset: head3.length, copied });
  const bar = f.pane().querySelector(".pxd-web-pane__bar");
  assert.ok(bar, "the selection is offered as a highlight");
  f.stub.dispatch(bar.querySelector(".pxd-web-pane__hl"), "click");
  await settle(f.stub);
  const uids = f.host.highlightUids();
  assert.equal(uids.length, 2);
  const stored = f.host.blockString(uids[1]);
  assert.equal(highlightQuote(stored), `${tail2} ${head3}`, "the quote is the article's words, no note text");
  assert.doesNotMatch(stored, /Bridges|steam|about/);
  assert.ok(locateWebQuote(f.paragraphs, highlightQuote(stored)).length > 0, "the quote is found in the article");
  // Reload: the pane paints the new highlight over paragraphs 2 and 3.
  await f.reader.refresh();
  await settle(f.stub);
  const marks = f.text().querySelectorAll("mark").filter((m) => m.getAttribute("data-pxd-hl") === uids[1]);
  assert.ok(marks.length >= 2, "painted again in both paragraphs");
});

test("web: a selection that ends inside an inline note gives no highlight bar", async (t) => {
  const f = await webFixture(t);
  const p2 = f.text().querySelector('[data-para="2"]');
  const end2 = textNodes(p2).at(-1);
  const noteBody = f.wrap.querySelector(".mgn-note__body");
  const noteText = textNodes(noteBody)[0] || noteBody;
  select(f, { anchor: end2, anchorOffset: 10, focus: noteText, focusOffset: 4, copied: "words and Brid" });
  assert.equal(f.pane().querySelector(".pxd-web-pane__bar"), null, "ending in the note is not a highlight");
  // Ending on the note's tag button is the same.
  const tag = f.wrap.querySelector(".pxd-mgn-tag");
  select(f, { anchor: end2, anchorOffset: 10, focus: tag, focusOffset: 0, copied: "words and Para" });
  assert.equal(f.pane().querySelector(".pxd-web-pane__bar"), null);
  // A selection inside the paragraph still gets the bar.
  select(f, { anchor: end2, anchorOffset: 10, focus: end2, focusOffset: 20, copied: "x" });
  assert.ok(f.pane().querySelector(".pxd-web-pane__bar"), "a plain selection still gets the bar");
  // A backwards drag: it starts (anchor) in the note and ends (focus) in the article; the range runs forwards.
  f.stub.window.getSelection = () => ({
    isCollapsed: false, rangeCount: 1, anchorNode: noteText, focusNode: end2, toString: () => "Bridges ... clear",
    getRangeAt: () => ({ startContainer: end2, startOffset: 10, endContainer: noteText, endOffset: 4, getBoundingClientRect: () => null }),
    removeAllRanges() {},
  });
  f.stub.dispatch(p2, "mouseup", {});
  assert.equal(f.pane().querySelector(".pxd-web-pane__bar"), null, "starting in the note is not a highlight either");
});

test("web: a selection whose end is outside the paragraphs and runs over a note gives no bar", async (t) => {
  const f = await webFixture(t);
  const p2 = f.text().querySelector('[data-para="2"]');
  const end2 = textNodes(p2).at(-1);
  select(f, { anchor: end2, anchorOffset: 10, focus: f.text(), focusOffset: 99, copied: `tail ${NOTE} more` });
  assert.equal(f.pane().querySelector(".pxd-web-pane__bar"), null);
});

// EPUB: the pane reads offsets into the chapter text, so a selection across an inline note already quotes the book only
// and an end inside a note gives no bar. Guards for that.
const BLOCK_H = 40;
function epubLayout(rootW) {
  return (el) => {
    const cls = el.classList;
    if (cls.contains("pxd-root")) return rect(0, 0, rootW, 800);
    const pane = el.closest?.(".pxd-epub");
    if (!pane) return null;
    const w = Math.min(parseInt(pane.style.width, 10) || 400, rootW - 48);
    const left = rootW - w;
    if (el === pane) return rect(left, 0, w, 800);
    if (cls.contains("pxd-epub__stage")) return rect(left, 80, w, 700);
    if (cls.contains("pxd-epub__flow")) return rect(left + 20, 90, w - 40, 1000);
    const block = el.closest?.("[data-start]");
    if (!block) return null;
    const flow = block.parentElement;
    const i = flow.children ? [...flow.children].filter((c) => c.hasAttribute?.("data-start")).indexOf(block) : 0;
    if (el === block) return rect(left + 20, 90 + i * BLOCK_H, w - 40, BLOCK_H - 8);
    if (el.tagName === "MARK") return rect(left + 30, 92 + i * BLOCK_H, 140, 18);
    return null;
  };
}

test("EPUB: a selection across an inline note quotes the book only; an end inside the note gives no bar", async (t) => {
  const stub = kitReadyDom(createDomStub());
  fakeLayout(stub, epubLayout(600));
  const restore = stub.install();
  t.after(restore);
  recordingResizeObserver(stub);
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const blocks = new Map();
  const kids = new Map();
  let n = 0;
  const host = {
    async group(fn) { return fn(); },
    async createBlock({ parentUid, string = "", props }) {
      const uid = `blk${(n += 1)}`;
      blocks.set(uid, { uid, string, props: props || {} });
      if (!kids.has(parentUid)) kids.set(parentUid, []);
      kids.get(parentUid).push(uid);
      return uid;
    },
    outlineKids(ids) { return new Map(ids.map((id) => [id, (kids.get(id) || []).map((uid, order) => ({ uid, string: blocks.get(uid).string, open: true, order }))])); },
    blockProps(uid) { const b = blocks.get(uid); return b ? { props: b.props, string: b.string, pageTitle: "" } : null; },
    blockString(uid) { return blocks.get(uid)?.string ?? null; },
  };
  const margin = createFakeMargin();
  const pane = createEpubPane({ doc: stub.document, root, host, storage: stub.localStorage, urls: { createObjectURL: () => "blob:x", revokeObjectURL() {} }, toast: () => {}, margin });
  t.after(() => pane.dispose());
  const src = "{{[[epub]]: https://x.org/tea.epub}}";
  const epubUid = await host.createBlock({ parentUid: "board", string: src });
  await pane.open({ epubUid, cardUid: "card1", source: parseEpubSource(src), bytes: teaBook() });
  await settle(stub);
  const text = pane.chapterText();
  const words = "second pot";
  const h1 = await writeEpubHighlight(host, { epubUid, chapterIndex: 0, quote: words, offset: text.indexOf(words), length: words.length });
  margin.store.push({ uid: "n1", string: NOTE, parent: h1, children: [] });
  pane.refreshHighlights();
  await settle(stub);
  assert.equal(pane.margin.mode(), "inline");
  const flow = pane.element().querySelector(".pxd-epub__flow");
  const blocksEls = flow.querySelectorAll("[data-start]");
  const b2 = blocksEls[2];
  const b3 = blocksEls[3];
  const wrap = b2.nextElementSibling;
  assert.ok(wrap?.classList.contains("mgn-inline"));
  const setSel = (sc, so, ec, eo) => {
    stub.document.getSelection = () => ({ isCollapsed: false, rangeCount: 1, anchorNode: sc, focusNode: ec, toString: () => "", getRangeAt: () => ({ startContainer: sc, startOffset: so, endContainer: ec, endOffset: eo, getBoundingClientRect: () => null }), removeAllRanges() {} });
    stub.dispatch(b2, "pointerup", {});
    stub.flushTimers();
  };
  const lastText = (el) => textNodes(el).at(-1);
  const firstText = (el) => textNodes(el)[0];
  setSel(lastText(b2), 5, firstText(b3), 5);
  await settle(stub);
  const got = pane.pending();
  assert.ok(got, "a selection across the note is offered");
  const quote = text.slice(got.start, got.end);
  assert.doesNotMatch(quote, /Bridges|steam/, "the book's words only");
  const noteBody = wrap.querySelector(".mgn-note__body");
  setSel(lastText(b2), 5, firstText(noteBody) || noteBody, 3);
  await settle(stub);
  assert.equal(pane.pending(), null, "an end inside the note gives no bar");
});
