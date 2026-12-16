// MFA-2 (margin review must-fix 2): one press of Note in the web reader or the EPUB pane is one undo step. The
// highlight and its margin note are written in one host.group, so one undo takes both away; a write that fails part
// way leaves nothing behind. Hosts here record which group each write fell in. Made-up text only (tea).
import assert from "node:assert/strict";
import test from "node:test";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeMargin, fakeLayout, kitReadyDom, recordingResizeObserver, rect } from "./fixtures/fake-margin.js";
import { teaBook } from "./fixtures/tea-epub.js";
import { HIGHLIGHTS_HEADER, READABLE_HEADER } from "../src/model/web-card.js";
import { parseEpubSource, readEpubHighlights } from "../src/model/epub.js";
import { createWebReader } from "../src/view/web-pane.js";
import { createEpubPane } from "../src/view/epub-pane.js";

// A block store whose groups behave as Roam's host.group (groups do not nest; an inner group joins the open one).
// steps: one entry per outermost group (or per write made outside any group), each listing its writes.
// undo(): takes back the last step's writes. failOn(string): a create with that string throws.
function groupingHost(seed = []) {
  const blocks = new Map();
  let n = 0;
  const steps = [];
  let open = null;
  let failString = null;
  const log = (w) => { if (open) open.push(w); else steps.push([w]); };
  const add = (parentUid, uid, string, extra = {}) => {
    blocks.set(uid, { uid, string, kids: [], parentUid, ...extra });
    if (parentUid) blocks.get(parentUid)?.kids.push(uid);
    return uid;
  };
  for (const [parentUid, uid, string, extra] of seed) add(parentUid, uid, string, extra);
  const drop = (uid) => {
    const b = blocks.get(uid);
    if (!b) return;
    for (const k of b.kids.slice()) drop(k);
    blocks.delete(uid);
    const parent = blocks.get(b.parentUid);
    if (parent) parent.kids = parent.kids.filter((k) => k !== uid);
  };
  const node = (uid) => {
    const b = blocks.get(uid);
    return { ":block/uid": b.uid, ":block/string": b.string, ":block/open": b.open !== false, ":block/children": b.kids.map((k, i) => ({ ...node(k), ":block/order": i })) };
  };
  return {
    blocks,
    steps,
    failOn(s) { failString = s; },
    generateUid: () => `u${(n += 1)}`,
    async group(fn) {
      if (open) return fn();
      open = [];
      try { return await fn(); } finally { if (open.length) steps.push(open); open = null; }
    },
    async createBlock({ parentUid, uid, string = "", open: isOpen, props }) {
      if (failString != null && string === failString) throw new Error("write failed");
      const id = uid || `auto${(n += 1)}`;
      add(parentUid, id, string, { open: isOpen, props: props ? JSON.parse(JSON.stringify(props)) : undefined });
      log(["create", id]);
      return id;
    },
    async updateString(uid, string) { blocks.get(uid).string = string; log(["update", uid]); },
    async deleteBlock(uid) { drop(uid); log(["delete", uid]); },
    undo() {
      const step = steps.pop();
      for (const [op, uid] of step.slice().reverse()) if (op === "create") drop(uid);
    },
    kidsOf: (uid) => blocks.get(uid)?.kids.slice() || [],
    blockString: (uid) => blocks.get(uid)?.string ?? null,
    blockProps: (uid) => (blocks.has(uid) ? { props: blocks.get(uid).props || {}, string: blocks.get(uid).string, pageTitle: "" } : null),
    pullTree: (uid) => (blocks.has(uid) ? node(uid) : null),
    childrenOf: (uid) => node(uid)[":block/children"],
    outlineKids(ids) {
      const out = new Map();
      for (const id of ids) out.set(id, (blocks.get(id)?.kids || []).map((uid, order) => ({ uid, string: blocks.get(uid).string, open: true, order })));
      return out;
    },
    corsProxyUrl: () => "",
  };
}

// As src/margin/index.js addNote: the note is a child of the anchor, written in its own host.group.
function writingMargin(host) {
  const margin = createFakeMargin({ hostKids: (uid) => host.kidsOf(uid).map((k) => ({ uid: k, string: host.blockString(k) })) });
  margin.addNote = async ({ anchor, text = "" }) => {
    margin.calls.addNote.push({ anchor, text });
    const uid = await host.group(() => host.createBlock({ parentUid: anchor, string: String(text ?? "") }), "Margin note");
    return { ok: true, uid };
  };
  return margin;
}

const settle = async (stub) => {
  for (let i = 0; i < 6; i += 1) {
    await new Promise((r) => setImmediate(r));
    stub.flushFrames();
  }
};
const noteBox = (el, id) => el.querySelectorAll(".mgn-note").find((b) => b.getAttribute("data-note-id") === id) || null;

// ---------------------------------------------------------------- web reader

const PARA_H = 48;
const say = (i) => `Paragraph ${i} on tea: leaves picked in spring are steeped briefly so the cup stays sweet and clear.`;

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
    const cols = (t) => (t?.classList?.contains("pxd-mgn-host--cols") ? 236 : 0);
    if (cls.contains("pxd-web-pane__text")) return rect(left + 16, 84, w - 32 - cols(el), 4000);
    const para = el.closest?.("[data-para]");
    if (!para) return null;
    const top = 84 + Number(para.getAttribute("data-para")) * PARA_H;
    if (el === para) return rect(left + 16, top, w - 32 - cols(para.parentElement), PARA_H - 8);
    if (el.tagName === "MARK") return rect(left + 40, top + 2, 120, 18);
    return null;
  };
}

function webFixture(t) {
  const stub = kitReadyDom(createDomStub());
  fakeLayout(stub, webLayout(1400));
  const restore = stub.install();
  t.after(restore);
  recordingResizeObserver(stub);
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const seed = [[null, "card1", "https://example.com/tea"], ["card1", "readable", READABLE_HEADER, { open: false }]];
  for (let i = 0; i < 6; i += 1) seed.push(["readable", `p${i}`, say(i)]);
  const host = groupingHost(seed);
  const margin = writingMargin(host);
  const itemOf = (uid) => (uid === "card1" ? { uid, type: "card", kind: "note", string: host.blocks.get("card1").string, content: host.childrenOf("card1") } : null);
  const toasts = [];
  const reader = createWebReader({ doc: stub.document, root, host, session: null, itemOf, rectOf: () => null, toast: (m) => toasts.push(m), margin });
  t.after(() => reader.dispose());
  return { stub, root, host, margin, reader, toasts, pane: () => root.querySelector(".pxd-web-pane"), text: () => root.querySelector(".pxd-web-pane__text") };
}

const highlightRows = (host) => [...host.blocks.values()].filter((b) => b.string.startsWith("> "));

async function pressWebNote(f, words, noteText) {
  await f.reader.open("card1");
  await settle(f.stub);
  f.reader.selectText(words, null, { para: 4, offset: 0 });
  const bar = f.pane().querySelector(".pxd-web-pane__bar");
  bar.querySelector(".pxd-web-pane__note").value = noteText;
  const before = f.host.steps.length;
  f.stub.dispatch(bar.querySelector(".pxd-web-pane__notebtn"), "click");
  await settle(f.stub);
  await settle(f.stub);
  return f.host.steps.slice(before);
}

test("web: one press of Note writes the highlight and its note in one undo step; one undo takes both away", async (t) => {
  const f = webFixture(t);
  const steps = await pressWebNote(f, say(4).slice(0, 25), "");
  assert.equal(steps.length, 1, "one undo step");
  const rows = highlightRows(f.host);
  assert.equal(rows.length, 1);
  const hl = rows[0];
  assert.equal(hl.kids.length, 1, "the note is the highlight's child");
  const noteUid = hl.kids[0];
  assert.equal(f.host.blockString(noteUid), "", "an empty note, ready to type");
  const made = steps[0].filter(([op]) => op === "create").map(([, uid]) => uid);
  assert.ok(made.includes(hl.uid) && made.includes(noteUid), "the highlight and the note are in the same step");
  assert.deepEqual(f.margin.calls.addNote, [], "no second write through the margin");
  const box = noteBox(f.text(), noteUid);
  assert.ok(box, "the note has a box in the margin");
  assert.equal(f.stub.document.activeElement === box, true, "focused, ready to type");
  f.host.undo();
  assert.equal(f.host.blocks.has(hl.uid), false, "undo took the highlight away");
  assert.equal(f.host.blocks.has(noteUid), false, "and the note");
});

test("web: the one-line note's text goes into the margin note, still one step", async (t) => {
  const f = webFixture(t);
  const steps = await pressWebNote(f, say(4).slice(0, 25), "Try a second steep");
  assert.equal(steps.length, 1);
  const hl = highlightRows(f.host)[0];
  assert.deepEqual(hl.kids.map((k) => f.host.blockString(k)), ["Try a second steep"]);
});

test("web: a note write that fails part way leaves no highlight behind", async (t) => {
  const f = webFixture(t);
  f.host.failOn("boom");
  const steps = await pressWebNote(f, say(4).slice(0, 25), "boom");
  assert.equal(highlightRows(f.host).length, 0, "no highlight without its note");
  const head = [...f.host.blocks.values()].find((b) => b.string === HIGHLIGHTS_HEADER);
  assert.equal(head, undefined, "the Highlights header made for it went too");
  assert.equal(steps.length, 1, "the clean-up is in the same step");
  assert.ok(f.toasts.some((m) => /margin note could not be made/i.test(m)));
});

// ---------------------------------------------------------------- EPUB pane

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
    const cols = (x) => (x?.classList?.contains("pxd-mgn-host--cols") ? 236 : 0);
    if (cls.contains("pxd-epub__flow")) return rect(left + 20, 90, w - 40 - cols(el), 1000);
    const block = el.closest?.("[data-start]");
    if (!block) return null;
    const flow = block.parentElement;
    const i = flow.children ? [...flow.children].filter((c) => c.hasAttribute?.("data-start")).indexOf(block) : 0;
    if (el === block) return rect(left + 20, 90 + i * 40, w - 40 - cols(flow), 32);
    if (el.tagName === "MARK") return rect(left + 30, 92 + i * 40, 140, 18);
    return null;
  };
}

async function epubFixture(t) {
  const stub = kitReadyDom(createDomStub());
  fakeLayout(stub, epubLayout(1400));
  const restore = stub.install();
  t.after(restore);
  recordingResizeObserver(stub);
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const host = groupingHost([[null, "board", "board"], ["board", "book1", "{{[[epub]]: https://x.org/tea.epub}}"]]);
  const margin = writingMargin(host);
  const pane = createEpubPane({ doc: stub.document, root, host, storage: stub.localStorage, urls: { createObjectURL: () => "blob:x", revokeObjectURL() {} }, toast: () => {}, margin });
  t.after(() => pane.dispose());
  await pane.open({ epubUid: "book1", cardUid: "card1", source: parseEpubSource("{{[[epub]]: https://x.org/tea.epub}}"), bytes: teaBook() });
  await settle(stub);
  return { stub, root, host, margin, pane, el: () => pane.element(), flow: () => pane.element().querySelector(".pxd-epub__flow") };
}

async function pressEpubNote(f, words, noteText) {
  const s = f.pane.chapterText().indexOf(words);
  f.pane.showBarFor({ start: s, end: s + words.length, rect: null });
  f.el().querySelector(".pxd-epub__note").value = noteText;
  const before = f.host.steps.length;
  f.stub.dispatch(f.el().querySelector(".pxd-epub__notebtn"), "click");
  await settle(f.stub);
  await settle(f.stub);
  return f.host.steps.slice(before);
}

test("EPUB: one press of Note writes the highlight and its note in one undo step; one undo takes both away", async (t) => {
  const f = await epubFixture(t);
  const steps = await pressEpubNote(f, "same leaves", "");
  assert.equal(steps.length, 1, "one undo step");
  const rows = readEpubHighlights(f.host, "book1");
  assert.equal(rows.length, 1);
  const kids = f.host.kidsOf(rows[0].uid);
  assert.equal(kids.length, 1, "the note is the highlight's child");
  assert.equal(f.host.blockString(kids[0]), "");
  const made = steps[0].filter(([op]) => op === "create").map(([, uid]) => uid);
  assert.ok(made.includes(rows[0].uid) && made.includes(kids[0]), "the highlight and the note are in the same step");
  assert.deepEqual(f.margin.calls.addNote, [], "no second write through the margin");
  const box = noteBox(f.flow(), kids[0]);
  assert.ok(box, "the note has a box in the margin");
  assert.equal(f.stub.document.activeElement === box, true, "focused, ready to type");
  const hlUid = rows[0].uid;
  f.host.undo();
  assert.equal(f.host.blocks.has(hlUid), false, "undo took the highlight away");
  assert.equal(f.host.blocks.has(kids[0]), false, "and the note");
});

test("EPUB: the one-line note's text goes into the margin note, still one step", async (t) => {
  const f = await epubFixture(t);
  const steps = await pressEpubNote(f, "same leaves", "Steep again");
  assert.equal(steps.length, 1);
  const rows = readEpubHighlights(f.host, "book1");
  assert.deepEqual(f.host.kidsOf(rows[0].uid).map((k) => f.host.blockString(k)), ["Steep again"]);
});

test("EPUB: a note write that fails part way leaves no highlight behind", async (t) => {
  const f = await epubFixture(t);
  f.host.failOn("boom");
  const steps = await pressEpubNote(f, "same leaves", "boom");
  assert.equal(readEpubHighlights(f.host, "book1").length, 0, "no highlight without its note");
  assert.deepEqual(f.host.kidsOf("book1"), [], "the Highlights container made for it went too");
  assert.equal(steps.length, 1, "the clean-up is in the same step");
});
