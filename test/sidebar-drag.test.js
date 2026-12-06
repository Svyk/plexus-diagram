import assert from "node:assert/strict";
import test from "node:test";

import { buildBoard, worldRects } from "../src/model/board.js";
import { SELECTION_MIME, formatSelectionCard, parseDropPayload, selectionDropEntry } from "../src/model/drop.js";
import { plainText } from "../src/model/schema.js";
import { cleanText } from "../src/model/semantic.js";
import { mountBoardView } from "../src/view/board-view.js";
import { blockUidForNode, createSidebarDrag, selectionFromDocument } from "../src/view/sidebar-drag.js";
import { createDomStub } from "./fixtures/dom-stub.js";

// Minimal DOM: elements with tag, id, classes, attributes, children; closest / querySelectorAll
// understand compound selectors made of tag, .class, [attr] and [attr^='prefix'], comma lists.
function matchesOne(el, sel) {
  const m = /^([a-zA-Z]*)((?:\.[\w-]+)*)((?:\[[^\]]+\])*)$/.exec(sel.trim());
  if (!m) throw new Error(`stub selector: ${sel}`);
  if (m[1] && el.tagName !== m[1].toUpperCase()) return false;
  for (const cls of m[2].split(".").filter(Boolean)) if (!el.classes.has(cls)) return false;
  for (const raw of m[3].match(/\[[^\]]+\]/g) || []) {
    const a = /^\[([\w-]+)(?:(\^?=)['"]?([^'"]*)['"]?)?\]$/.exec(raw);
    const val = el.getAttribute(a[1]);
    if (val == null) return false;
    if (a[2] === "^=" && !val.startsWith(a[3])) return false;
    if (a[2] === "=" && val !== a[3]) return false;
  }
  return true;
}
const matches = (el, sel) => sel.split(",").some((s) => matchesOne(el, s));

function el(tag, { cls = "", id = "", attrs = {}, kids = [], value } = {}) {
  const node = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    classes: new Set(cls.split(/\s+/).filter(Boolean)),
    attrs: { ...attrs, ...(id ? { id } : {}) },
    id,
    parentElement: null,
    children: [],
    getAttribute(name) { return name in this.attrs ? String(this.attrs[name]) : null; },
    closest(sel) {
      for (let n = this; n && n.nodeType === 1; n = n.parentElement) if (matches(n, sel)) return n;
      return null;
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => { for (const k of n.children) { if (k.nodeType === 1) { if (matches(k, sel)) out.push(k); walk(k); } } };
      walk(this);
      return out;
    },
  };
  if (value !== undefined) node.value = value;
  for (const k of kids) { k.parentElement = node; node.children.push(k); }
  return node;
}
const txt = (text) => ({ nodeType: 3, textContent: text, parentElement: null });
function withText(node, text) {
  const t = txt(text);
  t.parentElement = node;
  node.children.push(t);
  return t;
}

// A sidebar block: container > main > input (view mode).
function sidebarBlock(uid, text, { page = "12-02-2024", kids = [] } = {}) {
  const input = el("div", { cls: "rm-block__input roam-block", id: `block-input-sidebar-outline-${page}-${uid}` });
  const t = withText(input, text);
  const container = el("div", { cls: "roam-block-container", attrs: { "data-block-uid": uid }, kids: [el("div", { cls: "rm-block-main", kids: [input] }), el("div", { cls: "rm-block-children", kids })] });
  return { container, input, text: t };
}

function fakeRange({ start, end, common, hits = null }) {
  const r = { startContainer: start, endContainer: end, commonAncestorContainer: common };
  if (hits) r.intersectsNode = (n) => hits.includes(n);
  return r;
}
function fakeDoc({ text = "", range = null, active = null } = {}) {
  const listeners = { dragstart: new Set(), dragend: new Set() };
  return {
    activeElement: active,
    getSelection() {
      return {
        isCollapsed: !text,
        rangeCount: range ? 1 : 0,
        toString: () => text,
        getRangeAt: () => range,
      };
    },
    addEventListener(type, fn, capture) { assert.equal(capture, true); listeners[type].add(fn); },
    removeEventListener(type, fn) { listeners[type].delete(fn); },
    fire(type, event) { for (const fn of listeners[type]) fn(event); },
    listeners,
  };
}
function dataTransfer(data = {}, { setThrows = false } = {}) {
  const store = { ...data };
  return {
    get types() { return Object.keys(store); },
    getData(type) { return store[type] ?? ""; },
    setData(type, value) { if (setThrows) throw new Error("protected"); store[type] = value; },
    store,
  };
}

// ---- formatSelectionCard ----

test("format: single source uses text alias", () => {
  assert.equal(formatSelectionCard("  The key sentence.  ", "Lt0J2BE8_"), "The key sentence. [*](((Lt0J2BE8_)))");
});

test("format: several sources numbered in order, deduped, capped at five", () => {
  const out = formatSelectionCard("Passage", ["a1", "b2", "a1", "c3", "d4", "e5", "f6", "g7"]);
  assert.equal(out, "Passage [1](((a1))) [2](((b2))) [3](((c3))) [4](((d4))) [5](((e5)))");
});

test("format: invalid uids dropped, none left returns plain text", () => {
  assert.equal(formatSelectionCard("Text", ["bad uid", "((x))", ""]), "Text");
  assert.equal(formatSelectionCard("Text", null), "Text");
});

test("format: empty text returns empty string", () => {
  assert.equal(formatSelectionCard("  \r\n ", "abc"), "");
  assert.equal(formatSelectionCard(null, "abc"), "");
});

test("format: CRLF normalised, blank runs collapsed, inner newlines kept", () => {
  assert.equal(formatSelectionCard("one\r\ntwo\r\r\r\n\nthree", "u1"), "one\ntwo\n\nthree [*](((u1)))");
});

test("format: long text is capped with an ellipsis", () => {
  const out = formatSelectionCard("x".repeat(5000), "u1");
  assert.ok(out.startsWith("x".repeat(100)));
  assert.ok(out.includes("… [*](((u1)))"));
  assert.ok(out.length < 4100);
});

test("format: alias mode wraps clean single-source text", () => {
  assert.equal(formatSelectionCard("clean words (with parens)", "u1", { mode: "alias" }), "[clean words (with parens)](((u1)))");
});

test("format: alias mode falls back on brackets, markup, newlines and multiple sources", () => {
  for (const bad of ["foo [1]", "see [[Page]]", "**bold**", "__it__", "^^hi^^", "~~x~~", "`code`", "a {{b}}", "((ref)) here", "line\nbreak"]) {
    assert.equal(formatSelectionCard(bad, "u1", { mode: "alias" }), `${bad} [*](((u1)))`, bad);
  }
  assert.equal(formatSelectionCard("clean", ["u1", "u2"], { mode: "alias" }), "clean [1](((u1))) [2](((u2)))");
});

// ---- selectionDropEntry ----

test("entry: sourceUids or sourceBlockUid, alt toggles alias", () => {
  assert.deepEqual(selectionDropEntry({ text: "Hi", sourceBlockUid: "HbH-L9gXZ" }), { string: "Hi [*](((HbH-L9gXZ)))", fromSelection: true, sourceUids: ["HbH-L9gXZ"] });
  assert.deepEqual(selectionDropEntry({ text: "Hi", sourceUids: ["u1"] }, { altKey: true }), { string: "[Hi](((u1)))", fromSelection: true, sourceUids: ["u1"] });
  assert.equal(selectionDropEntry({ text: "   ", sourceUids: ["u1"] }), null);
  assert.equal(selectionDropEntry(null), null);
});

// ---- parseDropPayload priority ----

const dtOf = (data) => ({ getData: (t) => data[t] ?? "", types: Object.keys(data) });
const resolveUid = (u) => `((${u}))`;

test("parse: selection MIME beats the [[Page]] link inside the sentence", () => {
  const sel = JSON.stringify({ text: "Read [[Dry Sanitation]] first.", sourceUids: ["u1"] });
  const out = parseDropPayload(dtOf({ [SELECTION_MIME]: sel, "text/plain": "Read Dry Sanitation first.", "text/html": '<span data-link-uid="pg1">x</span>' }), { resolveUid });
  assert.deepEqual(out, [{ string: "Read [[Dry Sanitation]] first. [*](((u1)))", fromSelection: true, sourceUids: ["u1"] }]);
});

test("parse: selection beats a URL in text/plain", () => {
  const sel = JSON.stringify({ text: "see https://roamresearch.com/#/app/g/page/abc", sourceUids: ["u1"] });
  const out = parseDropPayload(dtOf({ [SELECTION_MIME]: sel, "text/plain": "see https://roamresearch.com/#/app/g/page/abc" }), { resolveUid, graph: "g" });
  assert.equal(out[0].string, "see https://roamresearch.com/#/app/g/page/abc [*](((u1)))");
});

test("parse: Roam bullet drag still wins over a selection", () => {
  const sel = JSON.stringify({ text: "passage", sourceUids: ["u1"] });
  const out = parseDropPayload(dtOf({ [SELECTION_MIME]: sel, "roam/block-uid-list": "abcDEF123" }), { resolveUid });
  assert.deepEqual(out, [{ string: "((abcDEF123))" }]);
  const out2 = parseDropPayload(dtOf({ "roam/block-uid-list": "abcDEF123", "text/plain": "passage" }), { resolveUid, selection: { text: "passage", sourceUids: ["u1"] } });
  assert.deepEqual(out2, [{ string: "((abcDEF123))" }]);
});

test("parse: CARD_MIME and PARSE_MIME still win", () => {
  const sel = JSON.stringify({ text: "passage", sourceUids: ["u1"] });
  assert.deepEqual(parseDropPayload(dtOf({ "application/x-plexus-card": "card", [SELECTION_MIME]: sel })), [{ string: "card" }]);
  assert.deepEqual(parseDropPayload(dtOf({ "application/x-plexus-parse": "{\"a\":1}", [SELECTION_MIME]: sel })), [{ parse: { a: 1 } }]);
});

test("parse: in-memory selection used when text/plain matches (whitespace-normalised)", () => {
  const selection = { text: "Two\n  lines of [[Page]]", sourceUids: ["u1", "u2"] };
  const out = parseDropPayload(dtOf({ "text/plain": "Two  lines of [[Page]]" }), { resolveUid, selection });
  assert.equal(out[0].string, "Two\n  lines of [[Page]] [1](((u1))) [2](((u2)))");
});

test("parse: in-memory selection accepted when text/plain is empty", () => {
  const out = parseDropPayload(dtOf({}), { resolveUid, selection: { text: "quiet", sourceBlockUid: "u1" } });
  assert.deepEqual(out, [{ string: "quiet [*](((u1)))", fromSelection: true, sourceUids: ["u1"] }]);
});

test("parse: stale in-memory selection does not hijack an unrelated drop", () => {
  const out = parseDropPayload(dtOf({ "text/plain": "[[Other Page]]" }), { resolveUid, selection: { text: "old passage", sourceUids: ["u1"] } });
  assert.deepEqual(out, [{ string: "[[Other Page]]" }]);
});

test("parse: altKey switches to full alias", () => {
  const sel = JSON.stringify({ text: "clean passage", sourceUids: ["u1"] });
  assert.equal(parseDropPayload(dtOf({ [SELECTION_MIME]: sel }), { altKey: true })[0].string, "[clean passage](((u1)))");
});

test("parse: malformed selection MIME falls through to normal handling", () => {
  const out = parseDropPayload(dtOf({ [SELECTION_MIME]: "{nope", "text/plain": "#Tag" }), { resolveUid, selection: { text: "#Tag", sourceUids: ["u1"] } });
  assert.deepEqual(out, [{ string: "[[Tag]]" }]);
});

// ---- blockUidForNode ----

test("uid: sidebar container data-block-uid, from a Text node", () => {
  const b = sidebarBlock("Lt0J2BE8_", "hello");
  assert.equal(blockUidForNode(b.text), "Lt0J2BE8_");
});

test("uid: block input id with hyphenated uid needs known", () => {
  const input = el("div", { cls: "rm-block__input roam-block", id: "block-input-sidebar-outline-12-02-2024-HbH-L9gXZ" });
  const t = withText(input, "x");
  assert.equal(blockUidForNode(t, { known: (u) => u === "HbH-L9gXZ" }), "HbH-L9gXZ");
  const area = el("textarea", { id: "block-input-abc-body-outline-pg1-XYZ-12" });
  assert.equal(blockUidForNode(area, { known: (u) => u === "XYZ-12" }), "XYZ-12");
});

test("uid: transcluded block ref wins over host block", () => {
  const ref = el("span", { cls: "rm-block-ref", attrs: { "data-uid": "refUID123" } });
  const t = withText(ref, "inner");
  const b = sidebarBlock("host12345", "");
  b.input.children.push(ref);
  ref.parentElement = b.input;
  assert.equal(blockUidForNode(t), "refUID123");
});

test("uid: inside .pxd-root or detached returns empty", () => {
  const b = sidebarBlock("u1", "x");
  const root = el("div", { cls: "pxd-root", kids: [b.container] });
  assert.ok(root);
  assert.equal(blockUidForNode(b.text), "");
  assert.equal(blockUidForNode(null), "");
  assert.equal(blockUidForNode(txt("loose")), "");
  assert.equal(blockUidForNode(el("div", { cls: "rm-topbar" })), "");
});

// ---- selectionFromDocument ----

test("selection: single block", () => {
  const b = sidebarBlock("u1", "the highlighted part");
  const doc = fakeDoc({ text: "highlighted", range: fakeRange({ start: b.text, end: b.text, common: b.text }) });
  assert.deepEqual(selectionFromDocument(doc), { text: "highlighted", sourceUids: ["u1"], sourceBlockUid: "u1" });
});

test("selection: multi-block skips unselected parent container", () => {
  const c1 = sidebarBlock("child1", "first");
  const c2 = sidebarBlock("child2", "second");
  const parent = sidebarBlock("parent1", "parent text not selected", { kids: [c1.container, c2.container] });
  const outline = el("div", { cls: "sidebar-content", kids: [parent.container] });
  const range = fakeRange({ start: c1.text, end: c2.text, common: parent.container, hits: [parent.container, c1.container, c2.container, c1.input, c2.input] });
  const doc = fakeDoc({ text: "first\nsecond", range });
  assert.ok(outline);
  assert.deepEqual(selectionFromDocument(doc), { text: "first\nsecond", sourceUids: ["child1", "child2"], sourceBlockUid: "child1" });
});

test("selection: multi-block without intersectsNode uses start and end", () => {
  const c1 = sidebarBlock("child1", "first");
  const c2 = sidebarBlock("child2", "second");
  const wrap = el("div", { kids: [c1.container, c2.container] });
  const doc = fakeDoc({ text: "first second", range: fakeRange({ start: c1.text, end: c2.text, common: wrap }) });
  assert.deepEqual(selectionFromDocument(doc).sourceUids, ["child1", "child2"]);
});

test("selection: textarea selection while editing", () => {
  const ta = el("textarea", { id: "block-input-sidebar-outline-12-02-2024-Lt0J2BE8_", value: "alpha beta gamma" });
  ta.selectionStart = 6;
  ta.selectionEnd = 10;
  const doc = fakeDoc({ active: ta });
  assert.deepEqual(selectionFromDocument(doc), { text: "beta", sourceUids: ["Lt0J2BE8_"], sourceBlockUid: "Lt0J2BE8_" });
  assert.deepEqual(selectionFromDocument(fakeDoc(), { target: ta }).sourceUids, ["Lt0J2BE8_"]);
  ta.selectionEnd = 6;
  assert.equal(selectionFromDocument(doc), null);
});

test("selection: collapsed, page chrome, or board selection returns null", () => {
  const b = sidebarBlock("u1", "x");
  assert.equal(selectionFromDocument(fakeDoc({ text: "", range: fakeRange({ start: b.text, end: b.text, common: b.text }) })), null);
  const chrome = withText(el("div", { cls: "rm-topbar" }), "Title");
  assert.equal(selectionFromDocument(fakeDoc({ text: "Title", range: fakeRange({ start: chrome, end: chrome, common: chrome }) })), null);
  const inBoard = sidebarBlock("u2", "card");
  el("div", { cls: "pxd-root", kids: [inBoard.container] });
  assert.equal(selectionFromDocument(fakeDoc({ text: "card", range: fakeRange({ start: inBoard.text, end: inBoard.text, common: inBoard.text }) })), null);
});

// ---- createSidebarDrag ----

function setup({ text = "the passage", setThrows = false, clock = { t: 1000 } } = {}) {
  const b = sidebarBlock("Lt0J2BE8_", text);
  const doc = fakeDoc({ text, range: fakeRange({ start: b.text, end: b.text, common: b.text }) });
  const drag = createSidebarDrag({ doc, now: () => clock.t, host: { blockString: (u) => (u === "Lt0J2BE8_" ? text : null) } });
  const dt = dataTransfer({ "text/plain": text }, { setThrows });
  return { b, doc, drag, dt, clock };
}

test("drag: dragstart writes the selection MIME and consume reads it", () => {
  const { b, doc, drag, dt } = setup();
  doc.fire("dragstart", { target: b.text, dataTransfer: dt });
  assert.deepEqual(JSON.parse(dt.store[SELECTION_MIME]), { text: "the passage", sourceUids: ["Lt0J2BE8_"] });
  assert.equal(drag.peek().text, "the passage");
  assert.deepEqual(drag.consume(dt), { text: "the passage", sourceUids: ["Lt0J2BE8_"], sourceBlockUid: "Lt0J2BE8_" });
  assert.equal(drag.peek(), null);
});

test("drag: setData throws, in-memory fallback is used once", () => {
  const { b, doc, drag, dt } = setup({ setThrows: true });
  doc.fire("dragstart", { target: b.text, dataTransfer: dt });
  assert.equal(dt.store[SELECTION_MIME], undefined);
  assert.deepEqual(drag.consume(dataTransfer({ "text/plain": " the   passage\n" })).sourceUids, ["Lt0J2BE8_"]);
  assert.equal(drag.consume(dataTransfer({ "text/plain": "the passage" })), null);
});

test("drag: text/plain mismatch rejects the pending capture", () => {
  const { b, doc, drag, dt } = setup({ setThrows: true });
  doc.fire("dragstart", { target: b.text, dataTransfer: dt });
  assert.equal(drag.consume(dataTransfer({ "text/plain": "something else" })), null);
  assert.equal(drag.peek(), null);
});

test("drag: empty text/plain accepts the pending capture", () => {
  const { b, doc, drag, dt } = setup({ setThrows: true });
  doc.fire("dragstart", { target: b.text, dataTransfer: dt });
  assert.equal(drag.consume(dataTransfer({})).text, "the passage");
});

test("drag: roam bullet drags, bullets and board drags are ignored", () => {
  const { b, doc, drag } = setup();
  doc.fire("dragstart", { target: b.text, dataTransfer: dataTransfer({ "roam/block-uid-list": "Lt0J2BE8_" }) });
  assert.equal(drag.peek(), null);
  doc.fire("dragstart", { target: b.text, dataTransfer: dataTransfer({ "application/x-plexus-follow": "{}" }) });
  assert.equal(drag.peek(), null);
  const bullet = el("span", { cls: "rm-bullet" });
  b.container.children[0].children.push(bullet);
  bullet.parentElement = b.container.children[0];
  doc.fire("dragstart", { target: bullet, dataTransfer: dataTransfer() });
  assert.equal(drag.peek(), null);
  const card = el("div", { cls: "pxd-card" });
  el("div", { cls: "pxd-root", kids: [card] });
  doc.fire("dragstart", { target: card, dataTransfer: dataTransfer() });
  assert.equal(drag.peek(), null);
});

test("drag: a link drag with no selection is left alone", () => {
  const b = sidebarBlock("u1", "x");
  const link = el("span", { cls: "rm-page-ref" });
  b.input.children.push(link);
  link.parentElement = b.input;
  const doc = fakeDoc({ text: "" });
  const drag = createSidebarDrag({ doc });
  const dt = dataTransfer({ "text/plain": "Page" });
  doc.fire("dragstart", { target: link, dataTransfer: dt });
  assert.equal(drag.peek(), null);
  assert.equal(dt.store[SELECTION_MIME], undefined);
});

test("drag: a new dragstart without selection clears an older capture", () => {
  const { b, doc, drag, dt } = setup();
  doc.fire("dragstart", { target: b.text, dataTransfer: dt });
  assert.ok(drag.peek());
  doc.fire("dragstart", { target: null, dataTransfer: dataTransfer() });
  assert.equal(drag.peek(), null);
});

test("drag: dragend clears the capture", () => {
  const { b, doc, drag, dt } = setup({ setThrows: true });
  doc.fire("dragstart", { target: b.text, dataTransfer: dt });
  doc.fire("dragend", {});
  assert.equal(drag.peek(), null);
  assert.equal(drag.consume(dataTransfer({ "text/plain": "the passage" })), null);
});

test("drag: TTL expiry drops the capture", () => {
  const clock = { t: 1000 };
  const { b, doc, drag, dt } = setup({ setThrows: true, clock });
  doc.fire("dragstart", { target: b.text, dataTransfer: dt });
  clock.t += 30001;
  assert.equal(drag.peek(), null);
  assert.equal(drag.consume(dataTransfer({ "text/plain": "the passage" })), null);
});

test("drag: selection MIME on the drop wins over a pending capture", () => {
  const { b, doc, drag, dt } = setup({ setThrows: true });
  doc.fire("dragstart", { target: b.text, dataTransfer: dt });
  const out = drag.consume(dataTransfer({ [SELECTION_MIME]: JSON.stringify({ text: "other", sourceUids: ["u9", "bad uid"] }) }));
  assert.deepEqual(out, { text: "other", sourceUids: ["u9"], sourceBlockUid: "u9" });
  assert.equal(drag.peek(), null);
});

test("drag: hyphenated uid from a block input id via host.blockString", () => {
  const input = el("div", { cls: "rm-block__input roam-block", id: "block-input-sidebar-outline-12-02-2024-HbH-L9gXZ" });
  const t = withText(input, "words");
  const doc = fakeDoc({ text: "words", range: fakeRange({ start: t, end: t, common: t }) });
  const drag = createSidebarDrag({ doc, host: { blockString: (u) => (u === "HbH-L9gXZ" ? "words" : null) } });
  doc.fire("dragstart", { target: t, dataTransfer: dataTransfer({}, { setThrows: true }) });
  assert.deepEqual(drag.peek().sourceUids, ["HbH-L9gXZ"]);
});

test("drag: dispose removes listeners and clears state", () => {
  const { b, doc, drag, dt } = setup();
  doc.fire("dragstart", { target: b.text, dataTransfer: dt });
  drag.dispose();
  assert.equal(drag.peek(), null);
  assert.equal(doc.listeners.dragstart.size, 0);
  assert.equal(doc.listeners.dragend.size, 0);
});

test("drag: end to end through parseDropPayload with the in-memory capture", () => {
  const { b, doc, drag, dt } = setup({ text: "Use [[Tri-O]] at 70%", setThrows: true });
  doc.fire("dragstart", { target: b.text, dataTransfer: dt });
  const drop = dataTransfer({ "text/plain": "Use [[Tri-O]] at 70%" });
  const selection = drag.consume(drop);
  assert.deepEqual(parseDropPayload(drop, { resolveUid, selection }), [{ string: "Use [[Tri-O]] at 70% [*](((Lt0J2BE8_)))", fromSelection: true, sourceUids: ["Lt0J2BE8_"] }]);
});

test("selection: a focused textarea elsewhere does not hijack a rendered sidebar selection drag", () => {
  const other = el("textarea", { id: "block-input-main-body-outline-p-other1111", value: "stale textarea selection" });
  other.selectionStart = 0;
  other.selectionEnd = 14;
  const side = sidebarBlock("sideUID01", "fresh sidebar highlight");
  const doc = fakeDoc({ text: "fresh sidebar highlight", range: fakeRange({ start: side.text, end: side.text, common: side.text }), activeElement: other });
  assert.deepEqual(selectionFromDocument(doc, { target: side.text }), {
    text: "fresh sidebar highlight",
    sourceUids: ["sideUID01"],
    sourceBlockUid: "sideUID01",
  });
});

test("selection: dragging an unselected link elsewhere while stale text stays selected is ignored", () => {
  const side = sidebarBlock("sideUID01", "old highlighted passage");
  const link = el("a", { attrs: { href: "https://example.com" } });
  const doc = {
    activeElement: null,
    getSelection: () => ({
      isCollapsed: false,
      rangeCount: 1,
      toString: () => "old highlighted passage",
      getRangeAt: () => fakeRange({ start: side.text, end: side.text, common: side.text }),
      containsNode: (node) => node === side.text,
    }),
  };
  assert.equal(selectionFromDocument(doc, { target: link }), null);
  assert.deepEqual(selectionFromDocument(doc, { target: side.text }), {
    text: "old highlighted passage",
    sourceUids: ["sideUID01"],
    sourceBlockUid: "sideUID01",
  });
});

test("board-view integration: dragging highlighted sidebar text onto the canvas spawns a linked card", async () => {
  const stub = createDomStub();
  const restore = stub.install();
  stub.localStorage.setItem("plexus-diagram:vp:Svy:board0001", JSON.stringify({ x: 0, y: 0, zoom: 1 }));
  const board = buildBoard({
    ":block/uid": "board0001",
    ":block/string": "{{[[diagram]]:Test}}",
    ":block/props": { ":plexus": { ":v": 2 } },
    ":block/children": [],
  });
  const calls = [];
  const session = {
    uid: board.uid,
    board,
    rects: worldRects(board),
    links: [],
    coveredEdges: new Set(),
    busy: false,
    on: () => () => {},
    release() {},
    setLinkMode() {},
    addRefCards(list) { calls.push(list); return Promise.resolve(["cardNEW01"]); },
  };
  const host = {
    graph: "Svy",
    renderString() {}, renderBlock() {}, renderPage() {}, unmount() {},
    pagePreview: () => null, pullTree: () => [], blockString: () => null, pageUid: () => null,
    openBlock() {}, openInSidebar() {}, searchPages: () => [], searchBlocks: () => [], related: () => [],
    cardStringForUid: resolveUid,
  };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const sidebarDrag = createSidebarDrag({ doc: stub.document, host });
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "3.47.0", sidebarDrag });
  try {
    // Build a Roam #right-sidebar block outside .pxd-root
    const sidebar = stub.document.createElement("div");
    sidebar.setAttribute("id", "right-sidebar");
    const container = stub.document.createElement("div");
    container.className = "roam-block-container";
    container.setAttribute("data-block-uid", "Lt0J2BE8_");
    const input = stub.document.createElement("div");
    input.className = "rm-block__input roam-block";
    input.setAttribute("id", "block-input-sidebar-outline-12-02-2024-Lt0J2BE8_");
    const span = stub.document.createElement("span");
    span.textContent = "Weak peracetic acid inactivates Cronobacter";
    input.append(span);
    container.append(input);
    sidebar.append(container);
    stub.document.body.append(sidebar);

    let selText = "peracetic acid inactivates Cronobacter";
    let collapsed = false;
    stub.document.getSelection = () => ({
      isCollapsed: collapsed,
      rangeCount: collapsed ? 0 : 1,
      toString: () => (collapsed ? "" : selText),
      getRangeAt: () => ({ startContainer: span, endContainer: span, commonAncestorContainer: span }),
      containsNode: (n) => !collapsed && n === span,
    });

    // Default drop: Roam Text + Alias (`text [*](((uid)))`), simulating Chromium refusing setData AND selection clearing before drop.
    const startDt = dataTransfer({}, { setThrows: true });
    stub.dispatch(span, "dragstart", { dataTransfer: startDt });
    collapsed = true;
    const dropDt = dataTransfer({ "text/plain": selText });
    stub.dispatch(view.root, "drop", { clientX: 400, clientY: 300, dataTransfer: dropDt });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0].string, "peracetic acid inactivates Cronobacter [*](((Lt0J2BE8_)))");
    assert.ok(view.root.querySelector(".pxd-toast")?.textContent?.includes("Added linked card"));

    // Option/Alt drop: Roam full block alias (`[text](((uid)))`).
    collapsed = false;
    selText = "peracetic acid";
    stub.dispatch(span, "dragstart", { dataTransfer: dataTransfer({}, { setThrows: true }) });
    stub.dispatch(view.root, "drop", { clientX: 420, clientY: 320, altKey: true, dataTransfer: dataTransfer({ "text/plain": selText }) });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(calls.length, 2);
    assert.equal(calls[1][0].string, "[peracetic acid](((Lt0J2BE8_)))");
  } finally {
    sidebarDrag.dispose();
    view.dispose();
    restore();
  }
});

test("plainText and cleanText strip Roam block aliases without leaving trailing parens", () => {
  assert.equal(plainText("[Peracetic acid](((eXjCJP0a4)))"), "Peracetic acid");
  assert.equal(plainText("Inactivates spores [*](((eXjCJP0a4)))"), "Inactivates spores *");
  assert.equal(cleanText("[Peracetic acid](((eXjCJP0a4)))"), "Peracetic acid");
  assert.equal(cleanText("Inactivates spores [*](((eXjCJP0a4)))"), "Inactivates spores *");
});
