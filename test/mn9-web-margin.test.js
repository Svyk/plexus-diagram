// MN-9: margin notes in the web reader. A fake margin (contract-diagram.wo.md), the stub DOM with a toy layout.
// Made-up text only (an essay on tea).
import assert from "node:assert/strict";
import test from "node:test";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeMargin, fakeLayout, kitReadyDom, recordingResizeObserver, rect } from "./fixtures/fake-margin.js";
import { HIGHLIGHTS_HEADER, READABLE_HEADER, READABLE_STEP } from "../src/model/web-card.js";
import { createWebReader } from "../src/view/web-pane.js";
import { MARGIN_PANE_EXTRA } from "../src/view/text-margin.js";
import { TIP_TEXT } from "../src/view/tooltip-text.js";

const PARA_H = 48;
const say = (i) => `Paragraph ${i} on tea: leaves picked in spring are steeped briefly so the cup stays sweet and clear.`;

function memHost(paragraphs) {
  const blocks = new Map([["card1", { uid: "card1", string: "https://example.com/tea", kids: [] }]]);
  let n = 0;
  const writes = [];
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
    writes,
    generateUid: () => `u${(n += 1)}`,
    async group(fn) { return fn(); },
    async createBlock({ parentUid, uid, string, open, props }) {
      const id = uid || `auto${(n += 1)}`;
      writes.push(["create", id]);
      return add(parentUid, id, string, { open, props });
    },
    async updateString(uid, string) { writes.push(["update", uid]); blocks.get(uid).string = string; },
    async deleteBlock(uid) { writes.push(["delete", uid]); blocks.delete(uid); },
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

// The pane docks right; CSS caps it at 90% of the root. The text column loses the note column's room when the
// margin takes the right side. Paragraph i sits PARA_H below the one before; a mark sits in its paragraph.
function layoutRules({ rootW }) {
  const paneOf = (el) => el.closest?.(".pxd-web-pane");
  const paneW = (pane) => Math.min(parseInt(pane?.style?.width, 10) || 380, rootW * 0.9);
  const scrollTop = (pane) => pane?.querySelector?.(".pxd-web-pane__scroll")?.scrollTop || 0;
  return (el) => {
    const cls = el.classList;
    if (cls.contains("pxd-root")) return rect(0, 0, rootW, 800);
    const pane = paneOf(el);
    if (!pane) return null;
    const w = paneW(pane);
    const left = rootW - w;
    if (cls.contains("pxd-web-pane")) return rect(left, 0, w, 800);
    if (cls.contains("pxd-web-pane__scroll")) return rect(left, 80, w, 600);
    const cols = (t) => (t?.classList?.contains("pxd-mgn-host--cols") ? 236 : 0);
    if (cls.contains("pxd-web-pane__text")) return rect(left + 16, 84 - scrollTop(pane), w - 32 - cols(el), 4000);
    const para = el.closest?.("[data-para]");
    if (!para) return null;
    const text = para.parentElement;
    const top = 84 - scrollTop(pane) + Number(para.getAttribute("data-para")) * PARA_H;
    const width = w - 32 - cols(text);
    if (el === para) return rect(left + 16, top, width, PARA_H - 8);
    if (el.tagName === "MARK") return rect(left + 40, top + 2, 120, 18);
    return null;
  };
}

function fixture(t, { paragraphs = Array.from({ length: 6 }, (_, i) => say(i)), rootW = 1400, margin = createFakeMargin() } = {}) {
  const stub = kitReadyDom(createDomStub());
  fakeLayout(stub, layoutRules({ rootW }));
  const restore = stub.install();
  t.after(restore);
  const ros = recordingResizeObserver(stub);
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const host = memHost(paragraphs);
  const itemOf = (uid) => (uid === "card1" ? { uid, type: "card", kind: "note", string: host.blocks.get("card1").string, content: host.childrenOf("card1") } : null);
  const toasts = [];
  const reader = createWebReader({ doc: stub.document, root, host, session: null, itemOf, rectOf: () => null, toast: (m) => toasts.push(m), margin });
  t.after(() => reader.dispose());
  return { stub, ros, root, host, reader, margin, toasts, pane: () => root.querySelector(".pxd-web-pane"), text: () => root.querySelector(".pxd-web-pane__text") };
}

// The stub's querySelector reads only the class of ".a[b=c]"; find a note box by its id instead.
const noteBox = (el, id) => el.querySelectorAll(".mgn-note").find((b) => b.getAttribute("data-note-id") === id) || null;

const settle = async (stub) => {
  for (let i = 0; i < 5; i += 1) {
    await new Promise((r) => setImmediate(r));
    stub.flushFrames();
  }
};

// A highlight on the first words of paragraph i, made the way the selection bar makes it.
const mark = (f, i) => f.reader.highlight({ quote: say(i).slice(0, 30), at: { para: i, offset: 0 } });

test("no margin: no Note button, no column, the pane keeps its width", async (t) => {
  const f = fixture(t, { margin: () => null });
  await f.reader.open("card1");
  await mark(f, 1);
  await settle(f.stub);
  f.reader.selectText(say(2).slice(0, 20), null, { para: 2, offset: 0 });
  assert.equal(f.pane().querySelector(".pxd-web-pane__notebtn"), null);
  assert.equal(f.root.querySelectorAll(".mgn-root").length, 0);
  assert.equal(f.pane().style.width, "380px");
});

test("wide: the pane makes room and the note sits in a column beside its highlight", async (t) => {
  const margin = createFakeMargin();
  const f = fixture(t, { margin });
  await f.reader.open("card1");
  const uid = await mark(f, 3);
  margin.store.push({ uid: "n1", string: "Spring leaves need cooler water", parent: uid, children: [] });
  await f.reader.refresh();
  margin.fire();
  await settle(f.stub);
  assert.equal(f.pane().style.width, `${380 + MARGIN_PANE_EXTRA}px`);
  assert.equal(f.reader.margin.mode(), "column");
  const text = f.text();
  assert.ok(text.classList.contains("pxd-mgn-host--cols"));
  const column = text.querySelector(".mgn-column");
  assert.ok(column, "the column lives in the text box and scrolls with it");
  const box = noteBox(column, "n1");
  assert.ok(box);
  // Paragraph 3 starts 3 * 48 below the text box; its mark 2 px lower.
  assert.equal(box.style.transform, `translateY(${3 * PARA_H + 2}px)`);
  assert.deepEqual(margin.calls.read.at(-1), [uid]);
});

test("narrow: notes sit inline under their paragraph with a tag naming the highlight", async (t) => {
  const margin = createFakeMargin();
  const f = fixture(t, { margin, rootW: 560 });
  await f.reader.open("card1");
  const uid = await mark(f, 2);
  margin.store.push({ uid: "n1", string: "Bitter when the water is too hot", parent: uid, children: [] });
  margin.fire();
  await settle(f.stub);
  assert.equal(f.reader.margin.mode(), "inline");
  const para = f.text().querySelector('[data-para="2"]');
  const wrap = para.nextElementSibling;
  assert.ok(wrap?.classList.contains("mgn-inline"));
  assert.ok(noteBox(wrap, "n1"));
  assert.match(wrap.querySelector(".pxd-mgn-tag").textContent, /Paragraph 2 on tea/);
  // The paragraph numbering the selection code reads is untouched.
  assert.deepEqual(f.text().querySelectorAll("[data-para]").map((p) => p.getAttribute("data-para")), ["0", "1", "2", "3", "4", "5"]);
});

test("Note makes the highlight with its margin note under it in one write, and focuses its box", async (t) => {
  // MFA-2: the note is the highlight's child, written in the highlight's own undo step (not through margin.addNote).
  let host = null;
  const margin = createFakeMargin({ hostKids: (uid) => (host.blocks.get(uid)?.kids || []).map((k) => ({ uid: k, string: host.blocks.get(k).string })) });
  const f = fixture(t, { margin });
  host = f.host;
  await f.reader.open("card1");
  await settle(f.stub);
  f.reader.selectText(say(4).slice(0, 25), null, { para: 4, offset: 0 });
  const bar = f.pane().querySelector(".pxd-web-pane__bar");
  const btn = bar.querySelector(".pxd-web-pane__notebtn");
  assert.ok(btn);
  assert.ok(TIP_TEXT[btn.getAttribute("data-tip")], "the Note button has a tooltip");
  bar.querySelector(".pxd-web-pane__note").value = "Try a second steep";
  f.stub.dispatch(btn, "click");
  await settle(f.stub);
  await settle(f.stub);
  const hl = f.host.highlightUids();
  assert.equal(hl.length, 1);
  assert.deepEqual(margin.calls.addNote, []);
  // The one-line note is the margin note: one child under the highlight.
  const kids = f.host.blocks.get(hl[0]).kids;
  assert.deepEqual(kids.map((k) => f.host.blocks.get(k).string), ["Try a second steep"]);
  const box = noteBox(f.text(), kids[0]);
  assert.ok(box, "the new note has a box");
  assert.equal(f.stub.document.activeElement === box, true, "focused, ready to type");
});

test("keys and selections inside a margin note stay the note's", async (t) => {
  const margin = createFakeMargin();
  const f = fixture(t, { margin });
  await f.reader.open("card1");
  const uid = await mark(f, 1);
  margin.store.push({ uid: "n1", string: "A note", parent: uid, children: [] });
  margin.fire();
  await settle(f.stub);
  const body = f.text().querySelector('.mgn-note[data-note-id="n1"] .mgn-note__body');
  assert.ok(body, "the note is in the margin");
  f.stub.dispatch(body, "keydown", { key: "Escape" });
  assert.ok(f.reader.isOpen(), "Escape in a note does not close the pane");
  f.stub.window.getSelection = () => ({ isCollapsed: false, rangeCount: 1, anchorNode: body, toString: () => "A note", getRangeAt: () => ({ startContainer: body, startOffset: 0, getBoundingClientRect: () => null }), removeAllRanges() {} });
  f.stub.dispatch(body, "mouseup", {});
  assert.equal(f.pane().querySelector(".pxd-web-pane__bar"), null, "words in a note are not offered as a highlight");
});

test("long article: a note beyond the loaded part is listed under Further down and choosing it loads it", async (t) => {
  const margin = createFakeMargin();
  const paragraphs = Array.from({ length: 100 }, (_, i) => say(i));
  const f = fixture(t, { margin, paragraphs });
  await f.reader.open("card1");
  const near = await mark(f, 2);
  const far = await f.reader.highlight({ quote: say(70).slice(0, 30), at: { para: 70, offset: 0 } });
  margin.store.push({ uid: "n1", string: "Near note", parent: near, children: [] });
  margin.store.push({ uid: "n2", string: "Far note on the cold brew", parent: far, children: [] });
  margin.fire();
  await settle(f.stub);
  assert.equal(f.text().querySelectorAll("[data-para]").length, READABLE_STEP);
  const group = f.text().querySelector(".pxd-mgn-further");
  assert.ok(group);
  assert.match(group.querySelector(".pxd-mgn-further__title").textContent, /Further down \(1\)/);
  const row = group.querySelector(".pxd-mgn-further__row");
  assert.match(row.textContent, /Far note/);
  const writes = f.host.writes.length;
  const reads = margin.calls.read.length;
  f.stub.dispatch(row, "click");
  await settle(f.stub);
  assert.equal(f.text().querySelectorAll("[data-para]").length, 80, "steps loaded until the passage exists");
  assert.equal(f.text().querySelector(".pxd-mgn-further"), null, "nothing left further down");
  const box = noteBox(f.text(), "n2");
  assert.ok(box);
  assert.equal(f.stub.document.activeElement === box, true);
  assert.equal(f.host.writes.length, writes, "no graph write to show more");
  assert.equal(margin.calls.read.length, reads, "the same anchors: no new margin read");
});

test("close and dispose leave no margin node, no watch and give the width back", async (t) => {
  const margin = createFakeMargin();
  const f = fixture(t, { margin });
  await f.reader.open("card1");
  const uid = await mark(f, 1);
  margin.store.push({ uid: "n1", string: "A note", parent: uid, children: [] });
  margin.fire();
  await settle(f.stub);
  assert.ok(f.root.querySelector(".mgn-root"));
  f.reader.close();
  assert.equal(f.root.querySelectorAll(".mgn-root").length, 0);
  assert.equal(margin.watching(), 0);
  assert.equal(margin.calls.mounted, margin.calls.unmounted);
  await f.reader.open("card1");
  await settle(f.stub);
  assert.equal(margin.watching(), 1);
  f.reader.dispose();
  assert.equal(margin.watching(), 0);
  assert.equal(f.root.querySelectorAll(".mgn-root").length, 0);
});

test("links and labels go through the margin; a target outside the article is a chip that opens it", async (t) => {
  const margin = createFakeMargin();
  const f = fixture(t, { margin });
  await f.reader.open("card1");
  const a = await mark(f, 1);
  const b = await mark(f, 4);
  // A note under highlight a, linked to b with a label and to a block outside this article.
  margin.store.push({
    uid: "n1",
    string: "Both are about water heat",
    parent: a,
    children: [{ uid: "attr1", string: `contradicts:: ((${b})) ((outside9))`, order: 0, children: [] }],
  });
  margin.fire();
  await settle(f.stub);
  const box = noteBox(f.text(), "n1");
  const chips = box.querySelectorAll(".mgn-chip");
  assert.equal(chips.length, 3, "the note's own highlight, the labelled link and the outside block");
  const outside = chips.find((c) => c.classList.contains("mgn-chip--elsewhere"));
  assert.ok(outside, "the outside block shows as elsewhere");
  f.stub.dispatch(outside.querySelector(".mgn-chip__target"), "click");
  assert.deepEqual(margin.calls.open.map(([uid]) => uid), ["outside9"]);
  // Rename the label through the kit's editor.
  const labelled = chips.find((c) => c.querySelector("button.mgn-chip__label")?.textContent === "contradicts");
  f.stub.dispatch(labelled.querySelector("button.mgn-chip__label"), "click");
  const input = f.text().querySelector(".mgn-editor input") || f.root.querySelector(".mgn-editor input");
  assert.ok(input, "the label editor opens in the margin");
  input.value = "supports";
  f.stub.dispatch(input, "keydown", { key: "Enter" });
  await settle(f.stub);
  assert.equal(margin.calls.relabel.length, 1);
  assert.equal(margin.calls.relabel[0].label, "supports");
  assert.equal(margin.calls.relabel[0].link.target, b);
  // Unlink the outside block.
  f.stub.dispatch(outside.querySelector(".mgn-chip__x"), "click");
  assert.equal(margin.calls.unlink.length, 1);
  assert.equal(margin.calls.unlink[0].link.target, "outside9");
  // Drag from the note's dot onto a highlight links it with the default label.
  const c = await mark(f, 3);
  margin.fire();
  await settle(f.stub);
  const dot = noteBox(f.text(), "n1").querySelector(".mgn-dot");
  const markC = f.text().querySelectorAll("mark").find((m) => m.getAttribute("data-pxd-hl") === c);
  const r = markC.getBoundingClientRect();
  f.stub.dispatch(dot, "pointerdown", { button: 0, clientX: 1300, clientY: 100 });
  f.stub.dispatch(f.stub.window, "pointermove", { clientX: r.left + 5, clientY: r.top + 5 });
  f.stub.dispatch(f.stub.window, "pointerup", { clientX: r.left + 5, clientY: r.top + 5 });
  await settle(f.stub);
  assert.deepEqual(margin.calls.link.at(-1), { note: "n1", target: c, label: "about" });
});
