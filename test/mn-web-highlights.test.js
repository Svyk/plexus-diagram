// Margin notes round, unit WEB: where a web highlight sits, its colour and kind, long articles, and the hooks a margin
// reads. Made-up text only.
import assert from "node:assert/strict";
import test from "node:test";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import {
  HIGHLIGHTS_HEADER, READABLE_HEADER, READABLE_STEP, WEB_PROP, applyWebOps, boundParagraphs, locateWebQuote, planReadableWrite,
  planWebHighlight, readWebCardChildren, webHighlightRecord,
} from "../src/model/web-card.js";
import { createWebReader } from "../src/view/web-pane.js";
import { EPUB_COLORS } from "../src/model/epub-source.js";
import { TIP_TEXT } from "../src/view/tooltip-text.js";

const TEA = [
  "Green tea leaves are heated soon after picking so they keep their colour.",
  "A second pot can be poured from the same leaves. Water that is too hot turns it bitter.",
  "Black tea is left to darken. Water that is too hot turns it bitter only rarely.",
];

function memHost(paragraphs = TEA) {
  const blocks = new Map([["card1", { uid: "card1", string: "https://example.com/tea", kids: [] }]]);
  let n = 0;
  let depth = 0;
  const writes = [];
  const add = (parentUid, uid, string, extra = {}) => {
    blocks.set(uid, { uid, string, kids: [], ...extra });
    blocks.get(parentUid).kids.push(uid);
    return uid;
  };
  if (paragraphs.length) {
    add("card1", "readable", READABLE_HEADER, { open: false });
    paragraphs.forEach((p, i) => add("readable", `p${i}`, p));
  }
  const node = (uid) => {
    const b = blocks.get(uid);
    return { ":block/uid": b.uid, ":block/string": b.string, ":block/open": b.open !== false, ":block/children": b.kids.map((k, i) => ({ ...node(k), ":block/order": i })) };
  };
  return {
    blocks,
    writes,
    add,
    generateUid: () => `u${(n += 1)}`,
    async group(fn) { depth += 1; try { return await fn(); } finally { depth -= 1; } },
    async createBlock({ parentUid, uid, string, open, props }) {
      assert.ok(depth > 0, "writes happen inside one group");
      const id = uid || `auto${(n += 1)}`;
      writes.push(["create", id]);
      return add(parentUid, id, string, { open, props });
    },
    async updateString(uid, string) { writes.push(["update", uid]); blocks.get(uid).string = string; },
    async deleteBlock(uid) {
      writes.push(["delete", uid]);
      for (const b of blocks.values()) b.kids = b.kids.filter((k) => k !== uid);
      blocks.delete(uid);
    },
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

function fixture(t, { paragraphs, host = memHost(paragraphs) } = {}) {
  const stub = createDomStub();
  const restore = stub.install();
  t.after(restore);
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const refs = [];
  const session = { addRefCards: async (list) => { refs.push(...list); return list.map((_, i) => `ref${i}`); }, addEdge: async () => "e1" };
  const itemOf = (uid) => (uid === "card1" ? { uid, type: "card", kind: "note", string: host.blocks.get("card1").string, content: host.childrenOf("card1") } : null);
  const toasts = [];
  const reader = createWebReader({ doc: stub.document, root, host, session, itemOf, rectOf: () => null, toast: (m) => toasts.push(m) });
  t.after(() => reader.dispose());
  return { stub, root, host, reader, refs, toasts };
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const click = (stub, node) => stub.dispatch(node, "click", { button: 0 });
const textNodeAt = (el, offset) => {
  let left = offset;
  let found = null;
  const walk = (n) => {
    if (found) return;
    if (n.nodeType === 3) {
      if (left <= n.textContent.length) found = [n, left];
      else left -= n.textContent.length;
      return;
    }
    for (const c of [...n.childNodes]) walk(c);
  };
  walk(el);
  return found;
};
// A browser selection from (paragraph a, offset) to (paragraph b, offset), as window.getSelection() reports it.
function select(f, [a, from], [b, to], text) {
  const paras = f.root.querySelectorAll("[data-para]");
  const [startContainer, startOffset] = textNodeAt(paras[a], from);
  const [endContainer, endOffset] = textNodeAt(paras[b], to);
  f.stub.window.getSelection = () => ({
    isCollapsed: false,
    rangeCount: 1,
    anchorNode: startContainer,
    toString: () => text,
    getRangeAt: () => ({ startContainer, startOffset, endContainer, endOffset, getBoundingClientRect: () => null }),
    removeAllRanges() {},
  });
  f.stub.dispatch(f.root.querySelector(".pxd-web-pane__text"), "mouseup", {});
}
const stored = (host) => host.highlightUids().map((uid) => webHighlightRecord(host.blocks.get(uid).props));

// ---------------------------------------------------------------- item 1: the position

test("planWebHighlight keeps paragraph, offset and length beside the quote, in the block's props", () => {
  const quote = "Water that is too hot turns it bitter";
  const at = TEA[2].indexOf(quote);
  const plan = planWebHighlight({ cardUid: "card1", quote, paragraphs: TEA, at: { para: 2, offset: at }, generateUid: () => "" });
  const op = plan.ops.at(-1);
  assert.equal(op.string, `> "${quote}"`);
  const { web, para, offset, length } = op.props[WEB_PROP];
  assert.deepEqual({ web, para, offset, length }, { web: "card1", para: 2, offset: at, length: quote.length });
  // No paragraphs (or words that are not there): the quote alone, as before.
  assert.equal(planWebHighlight({ cardUid: "card1", quote }).ops.at(-1).props[WEB_PROP].para, undefined);
  assert.equal(planWebHighlight({ cardUid: "card1", quote: "coffee", paragraphs: TEA }).ops.at(-1).props[WEB_PROP].para, undefined);
  // Read back with or without the colon keys Roam returns; old rows have no position.
  assert.deepEqual(webHighlightRecord({ [`:${WEB_PROP}`]: { ":para": 2, ":offset": at, ":length": 5 } }).position, { para: 2, offset: at, length: 5 });
  assert.equal(webHighlightRecord(undefined).position, null);
  assert.equal(webHighlightRecord({ [WEB_PROP]: { para: -1, offset: 0, length: 3 } }).position, null);
});

test("web pane: a selection stores the place it was made, not the first match", async (t) => {
  const f = fixture(t);
  await f.reader.open("card1");
  const quote = "Water that is too hot turns it bitter";
  const at = TEA[2].indexOf(quote);
  select(f, [2, at], [2, at + quote.length], quote);
  click(f.stub, f.root.querySelector(".pxd-web-pane__hl"));
  await tick();
  await f.reader.refresh();
  assert.deepEqual(stored(f.host).map((r) => r.position), [{ para: 2, offset: at, length: quote.length }]);
});

test("applyWebOps passes props to the host", async () => {
  const host = memHost();
  const plan = planWebHighlight({ cardUid: "card1", quote: "Black tea", paragraphs: TEA, generateUid: host.generateUid });
  await applyWebOps(host, plan.ops);
  const [uid] = host.highlightUids();
  assert.equal(host.blocks.get(uid).props[WEB_PROP].para, 2);
  assert.equal(readWebCardChildren(host.childrenOf("card1")).highlights[0].quote, "Black tea");
  assert.deepEqual(locateWebQuote(TEA, "nowhere to be seen"), []);
});

// ---------------------------------------------------------------- item 2: painting

const marksOf = (f, uid) => [...f.root.querySelectorAll(".pxd-web-pane__mark")].filter((m) => m.getAttribute("data-uid") === uid);
const paraOf = (node) => Number(node.closest("[data-para]").getAttribute("data-para"));
const seed = (host, uid, quote, position) => {
  if (!host.blocks.has("hls")) host.add("card1", "hls", HIGHLIGHTS_HEADER);
  host.add("hls", uid, `> "${quote}"`, position ? { props: { [WEB_PROP]: { web: "card1", ...position } } } : {});
};

test("locateWebQuote: stored spot, else the nearest match, else the first; across paragraphs", () => {
  const q = "Water that is too hot turns it bitter";
  const second = TEA[2].indexOf(q);
  assert.deepEqual(locateWebQuote(TEA, q), [{ para: 1, start: TEA[1].indexOf(q), end: TEA[1].indexOf(q) + q.length }]);
  assert.deepEqual(locateWebQuote(TEA, q, { para: 2, offset: second }), [{ para: 2, start: second, end: second + q.length }]);
  // The words moved: the match nearest the stored spot wins, even when that paragraph is gone.
  assert.equal(locateWebQuote(TEA, q, { para: 2, offset: second + 9 })[0].para, 2);
  assert.equal(locateWebQuote(TEA.slice(0, 2), q, { para: 2, offset: second })[0].para, 1);
  // A quote over a paragraph end gives a piece in each paragraph.
  const cross = `keep their colour. A second pot`;
  assert.deepEqual(locateWebQuote(TEA, cross), [
    { para: 0, start: TEA[0].indexOf("keep"), end: TEA[0].length },
    { para: 1, start: 0, end: "A second pot".length },
  ]);
  // Without a position a match inside one paragraph is preferred over an earlier one that crosses an end.
  assert.equal(locateWebQuote(["ends with the", "cat sat.", "Then the cat ran."], "the cat")[0].para, 2);
  // Curly quotes and case are the same words.
  assert.equal(locateWebQuote(['He said “stop”.'], 'HE SAID "STOP"')[0].para, 0);
});

test("web pane: paints the stored occurrence, and a heading inside a quote", async (t) => {
  const host = memHost(["**Water and leaves**", ...TEA]);
  const q = "Water that is too hot turns it bitter";
  seed(host, "h1", q, { para: 3, offset: TEA[2].indexOf(q), length: q.length });
  seed(host, "h2", "and leaves Green tea", null);
  const f = fixture(t, { host });
  await f.reader.open("card1");
  assert.deepEqual(marksOf(f, "h1").map((m) => [paraOf(m), m.textContent]), [[3, q]]);
  assert.deepEqual(marksOf(f, "h2").map((m) => [paraOf(m), m.textContent]), [[0, "and leaves"], [1, "Green tea"]]);
});

test("web pane: a selection across two paragraphs makes one highlight that paints in both", async (t) => {
  const f = fixture(t);
  await f.reader.open("card1");
  const from = TEA[0].indexOf("keep");
  const to = "A second pot".length;
  select(f, [0, from], [1, to], "keep their colour.\n\nA second pot");
  click(f.stub, f.root.querySelector(".pxd-web-pane__hl"));
  await tick();
  await f.reader.refresh();
  const uids = f.host.highlightUids();
  assert.equal(uids.length, 1);
  assert.equal(f.host.blocks.get(uids[0]).string, '> "keep their colour. A second pot"');
  assert.deepEqual(stored(f.host)[0].position, { para: 0, offset: from, length: "keep their colour. A second pot".length });
  assert.deepEqual(marksOf(f, uids[0]).map((m) => [paraOf(m), m.textContent]), [[0, "keep their colour."], [1, "A second pot"]]);
});

// ---------------------------------------------------------------- item 3: colours

test("web pane: the bar offers the five reader colours; the chosen one is stored like EPUB and painted", async (t) => {
  const f = fixture(t);
  await f.reader.open("card1");
  const quote = "Black tea is left to darken";
  f.reader.selectText(quote, null, { para: 2, offset: 0 });
  const swatches = f.root.querySelectorAll(".pxd-web-pane__swatch");
  assert.equal(swatches.length, EPUB_COLORS.length);
  click(f.stub, f.root.querySelector(".pxd-web-pane__swatch--green"));
  assert.equal(f.root.querySelector(".pxd-web-pane__swatch--green").getAttribute("aria-pressed"), "true");
  assert.ok(f.root.querySelector(".pxd-web-pane__bar"), "choosing a colour keeps the bar open");
  click(f.stub, f.root.querySelector(".pxd-web-pane__hl"));
  await tick();
  await f.reader.refresh();
  const [uid] = f.host.highlightUids();
  assert.equal(f.host.blocks.get(uid).props[WEB_PROP].color, "green");
  assert.equal(f.host.blocks.get(uid).string, `> "${quote}"`, "the colour lives in props, not in the text");
  assert.equal(marksOf(f, uid)[0].classList.contains("pxd-web-pane__mark--green"), true);
  assert.equal(f.root.querySelector(".pxd-web-pane__hl-row").classList.contains("pxd-web-pane__hl-row--green"), true);
  // The next selection starts on the colour chosen last; an unknown or missing colour is yellow.
  f.reader.selectText("Green tea leaves", null, { para: 0, offset: 0 });
  assert.equal(f.root.querySelector(".pxd-web-pane__swatch--green").getAttribute("aria-pressed"), "true");
  assert.equal(webHighlightRecord({ [WEB_PROP]: { color: "chartreuse" } }).color, "yellow");
  assert.equal(webHighlightRecord({}).color, "yellow");
});

test("web pane: a stored colour paints on a later open", async (t) => {
  const host = memHost();
  seed(host, "h1", "Black tea", { para: 2, offset: 0, length: 9, color: "pink" });
  const f = fixture(t, { host });
  await f.reader.open("card1");
  assert.equal(marksOf(f, "h1")[0].classList.contains("pxd-web-pane__mark--pink"), true);
});

test("every web reader bar control has a tooltip", async (t) => {
  const f = fixture(t);
  await f.reader.open("card1");
  f.reader.selectText("Black tea", null, { para: 2, offset: 0 });
  for (const b of f.root.querySelectorAll("button")) {
    const id = b.getAttribute("data-tip");
    assert.ok(id && TIP_TEXT[id]?.desc?.length > 12, `${b.className} ${id}`);
  }
});

// ---------------------------------------------------------------- item 4: long articles

const LONG = Array.from({ length: 100 }, (_, i) => `Paragraph number ${i} is about steeping leaf ${i} for a short while.`);
const shownParas = (f) => f.root.querySelectorAll("[data-para]").length;

test("web pane: a long article shows 40 rows, then 40 more on demand, and writes nothing", async (t) => {
  const f = fixture(t, { paragraphs: LONG });
  await f.reader.open("card1");
  assert.equal(shownParas(f), 40);
  const more = () => f.root.querySelector(".pxd-web-pane__more");
  assert.equal(more().textContent, "Show 40 more (60 left)");
  f.root.querySelector(".pxd-web-pane__scroll").scrollTop = 900;
  click(f.stub, more());
  assert.equal(shownParas(f), 80);
  assert.equal(f.root.querySelector(".pxd-web-pane__scroll").scrollTop, 900, "the reader stays where it was");
  assert.equal(more().textContent, "Show 20 more (20 left)");
  click(f.stub, more());
  assert.equal(shownParas(f), 100);
  assert.equal(more(), null);
  assert.equal(f.host.writes.length, 0);
});

test("web pane: a highlight further on is listed, then jumped to, and painted when its part shows", async (t) => {
  const host = memHost(LONG);
  const quote = "steeping leaf 90";
  seed(host, "h90", quote, { para: 90, offset: LONG[90].indexOf(quote), length: quote.length, color: "blue" });
  const f = fixture(t, { host });
  await f.reader.open("card1");
  assert.equal(shownParas(f), 40);
  assert.equal(f.root.querySelectorAll(".pxd-web-pane__hl-row").length, 1, "listed in the drawer");
  assert.equal(marksOf(f, "h90").length, 0, "not painted yet");
  click(f.stub, f.root.querySelector(".pxd-web-pane__hl-jump"));
  assert.equal(shownParas(f), 100);
  const [mark] = marksOf(f, "h90");
  assert.deepEqual([paraOf(mark), mark.textContent], [90, quote]);
  assert.equal(mark.classList.contains("pxd-web-pane__mark--flash"), true);
  f.stub.flushTimers();
  assert.equal(mark.classList.contains("pxd-web-pane__mark--flash"), false);
  assert.equal(f.host.writes.length, 0);
  // Words that are no longer in the article: listed, never painted, and the reader says so.
  seed(f.host, "gone", "a passage that was edited away", { para: 1, offset: 0, length: 30 });
  await f.reader.refresh();
  assert.equal(f.reader.jumpTo("gone"), false);
  assert.match(f.toasts.at(-1), /not in this article/);
});

test("the stored article keeps up to 200 rows", () => {
  const many = Array.from({ length: 260 }, (_, i) => ({ text: `Paragraph ${i} has enough words in it to be counted as text.` }));
  assert.equal(boundParagraphs(many).length, 200);
  assert.equal(planReadableWrite({ cardUid: "c", paragraphs: many }).count, 200);
  assert.equal(READABLE_STEP, 40);
});

test("a fetch of a long article is one undo step, and so is a refresh", async (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  t.after(restore);
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.trackUndo = true;
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [{ uid: "card00001", string: "https://example.com/tea" }] });
  const host = createHost({ api: fake.api, storage: stub.localStorage, graph: "g" });
  const root = stub.document.createElement("div");
  stub.document.body.append(root);
  let paragraphs = LONG;
  const reader = createWebReader({ doc: stub.document, root, host, itemOf: () => null, fetchPage: async () => ({ ok: true, readable: { title: "Tea", imageUrl: "", paragraphs } }) });
  t.after(() => reader.dispose());
  const card = () => fake.block("card00001");
  const rows = () => {
    const head = card().children.map((uid) => fake.block(uid)).find((b) => b.string === READABLE_HEADER);
    return head ? head.children.map((uid) => fake.block(uid).string) : null;
  };
  await reader.open("card00001");
  await reader.fetch("card00001");
  assert.equal(rows().length, 100);
  assert.equal(card().string, "[Tea](https://example.com/tea)");
  await host.undo();
  assert.equal(rows(), null, "one undo takes all of it back");
  assert.equal(card().string, "https://example.com/tea");
  await host.redo();
  assert.equal(rows().length, 100);
  const first = card().children.map((uid) => fake.block(uid)).find((b) => b.string === READABLE_HEADER).children[0];
  paragraphs = LONG.map((p) => `${p} Again.`);
  await reader.fetch("card00001");
  assert.match(rows()[0], /Again\.$/);
  await host.undo();
  assert.equal(rows().length, 100);
  assert.equal(rows()[0], LONG[0], "the text from before the refresh is back");
  assert.equal(card().children.map((uid) => fake.block(uid)).find((b) => b.string === READABLE_HEADER).children[0], first, "with the same blocks");
});

// ---------------------------------------------------------------- item 5: underline and margin bar

const edges = (f, cls = "pxd-web-pane__edge") => f.root.querySelectorAll(`.${cls}`);
// A layout for the stub: each mark gets a box, one row per paragraph, so a bar has lines to stand beside.
function layOut(f, box, selector, row = 20) {
  box._rect = { left: 20, top: 100, width: 300, height: 400, right: 320, bottom: 500 };
  for (const mark of box.querySelectorAll(selector)) {
    const para = Number(mark.closest("[data-para]")?.getAttribute("data-para") ?? mark.closest("[data-start]")?.getAttribute("data-start") ?? 0);
    mark._rect = { left: 40, top: 100 + para * row, width: 100, height: 16, right: 140, bottom: 116 + para * row };
  }
}
const fireResize = (stub) => { for (const o of [...stub.observers]) if (o.active) o.cb([], o); };

test("web pane: Underline and Bar store their kind and paint as a line or a bar, listed in the drawer", async (t) => {
  const f = fixture(t);
  await f.reader.open("card1");
  f.reader.selectText("Green tea leaves", null, { para: 0, offset: 0 });
  click(f.stub, f.root.querySelector(".pxd-web-pane__underline"));
  await tick();
  await f.reader.refresh();
  const cross = "keep their colour. A second pot";
  f.reader.selectText(cross, null, { para: 0, offset: TEA[0].indexOf("keep") });
  click(f.stub, f.root.querySelector(".pxd-web-pane__barmark"));
  await tick();
  await f.reader.refresh();
  const [under, bar] = f.host.highlightUids();
  assert.equal(f.host.blocks.get(under).props[WEB_PROP].mark, "underline");
  assert.equal(f.host.blocks.get(bar).props[WEB_PROP].mark, "bar");
  assert.equal(marksOf(f, under)[0].classList.contains("pxd-web-pane__mark--underline"), true);
  assert.equal(marksOf(f, bar).length, 2, "the barred passage is wrapped in both paragraphs");
  assert.deepEqual([...f.root.querySelectorAll(".pxd-web-pane__hl-kind")].map((n) => n.textContent), ["Underline", "Bar"]);
  // The bar is placed beside the lines, and moves and stretches when the text reflows.
  const text = f.root.querySelector(".pxd-web-pane__text");
  layOut(f, text, ".pxd-web-pane__mark");
  fireResize(f.stub);
  assert.equal(edges(f).length, 1);
  const [edge] = edges(f);
  assert.equal(edge.getAttribute("data-pxd-hl"), bar);
  assert.deepEqual([edge.style.top, edge.style.height], ["0px", "36px"]);
  layOut(f, text, ".pxd-web-pane__mark", 40);
  fireResize(f.stub);
  assert.deepEqual([edges(f)[0].style.top, edges(f)[0].style.height], ["0px", "56px"]);
  assert.equal(edges(f).length, 1, "placed again, not added again");
});

test("web pane: a phrase highlighted inside a barred passage keeps its own mark; two bars stand side by side", async (t) => {
  const host = memHost();
  seed(host, "bar1", TEA[1], { para: 1, offset: 0, length: TEA[1].length, mark: "bar" });
  seed(host, "bar2", "A second pot", { para: 1, offset: 0, length: 12, mark: "bar" });
  seed(host, "hl1", "too hot", { para: 1, offset: TEA[1].indexOf("too hot"), length: 7, color: "green" });
  const f = fixture(t, { host });
  await f.reader.open("card1");
  for (const uid of ["bar1", "bar2", "hl1"]) assert.ok(marksOf(f, uid).length, uid);
  assert.equal(marksOf(f, "hl1").map((m) => m.textContent).join(""), "too hot");
  assert.equal(marksOf(f, "bar1").map((m) => m.textContent).join(""), TEA[1]);
  const text = f.root.querySelector(".pxd-web-pane__text");
  layOut(f, text, ".pxd-web-pane__mark");
  fireResize(f.stub);
  const lefts = [...edges(f)].map((e) => e.style.left);
  assert.equal(new Set(lefts).size, 2, `two lanes: ${lefts}`);
  f.reader.close();
  assert.equal([...f.stub.observers].filter((o) => o.active).length, 0, "close stops watching");
});

// ---------------------------------------------------------------- item 6: hooks for the margin

const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });

test("web pane hooks: rectangles in pane coordinates, the highlight under a point, and word of a new layout", async (t) => {
  const host = memHost();
  seed(host, "outer", TEA[1], { para: 1, offset: 0, length: TEA[1].length, mark: "bar" });
  seed(host, "inner", "too hot", { para: 1, offset: TEA[1].indexOf("too hot"), length: 7 });
  const f = fixture(t, { host });
  let calls = 0;
  const off = f.reader.onLayout(() => { calls += 1; });
  f.reader.onLayout(() => { throw new Error("a broken listener"); });
  await f.reader.open("card1");
  assert.ok(calls >= 1, "told after painting");
  const pane = f.reader.element();
  pane._rect = box(500, 40, 400, 600);
  pane.querySelector(".pxd-web-pane__scroll")._rect = box(500, 90, 400, 400);
  const marks = marksOf(f, "outer");
  marks.forEach((m, i) => { m._rect = box(520, 100 + i * 20, 200, 16); });
  marksOf(f, "inner")[0]._rect = box(560, 120, 50, 16);
  const before = calls;
  fireResize(f.stub);
  assert.equal(calls, before + 1, "told after a size change");
  assert.deepEqual(f.reader.highlightRects("inner"), [{ left: 60, top: 80, width: 50, height: 16 }]);
  assert.equal(f.reader.highlightRects("outer").length, marks.length, "the bar itself is not a text rectangle");
  assert.deepEqual(f.reader.highlightRects("nobody"), []);
  assert.equal(f.reader.highlightAt(570, 125), "inner", "the innermost highlight");
  assert.equal(f.reader.highlightAt(525, 101), "outer");
  const edge = edges(f)[0];
  edge._rect = box(511, 100, 3, 40);
  assert.equal(f.reader.highlightAt(512, 130), "outer", "the margin bar counts");
  assert.equal(f.reader.highlightAt(800, 300), "");
  marks[0]._rect = box(520, 10, 200, 16);
  assert.equal(f.reader.highlightAt(525, 12), "", "scrolled out of the text area");
  off();
  const after = calls;
  fireResize(f.stub);
  assert.equal(calls, after);
  let told = 0;
  f.reader.onLayout(() => { told += 1; });
  f.reader.close();
  assert.equal(told, 1, "told on close");
  assert.deepEqual(f.reader.highlightRects("inner"), []);
  assert.equal(f.reader.highlightAt(570, 125), "");
});

test("web pane hooks: a highlight in a part not shown yet has no rectangles until it is", async (t) => {
  const paragraphs = Array.from({ length: READABLE_STEP + 2 }, (_, i) => `Paragraph ${i} about bridges.`);
  const host = memHost(paragraphs);
  seed(host, "far", "about bridges", { para: READABLE_STEP + 1, offset: `Paragraph ${READABLE_STEP + 1} `.length, length: 13 });
  const f = fixture(t, { host });
  await f.reader.open("card1");
  f.reader.element()._rect = box(0, 0, 400, 600);
  assert.deepEqual(f.reader.highlightRects("far"), []);
  f.reader.jumpTo("far");
  marksOf(f, "far")[0]._rect = box(10, 20, 30, 16);
  assert.deepEqual(f.reader.highlightRects("far"), [{ left: 10, top: 20, width: 30, height: 16 }]);
});
