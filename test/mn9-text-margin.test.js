// MN-9: the margin beside reflowing text. The shared adapter (src/view/text-margin.js) with a fake margin and the
// stub DOM. Made-up text only (an essay on tea).
import assert from "node:assert/strict";
import test from "node:test";

import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeMargin, kitReadyDom, recordingResizeObserver, rect } from "./fixtures/fake-margin.js";
import { MARGIN_WIDE_MIN, createTextMargin, resolveMargin } from "../src/view/text-margin.js";
import { createMargin } from "../src/margin/index.js";
import { createMarginGraph, fakeQueue } from "./fixtures/margin-graph.js";

const LINE = 24;

// pane > scroll > text > p[data-para] > mark[data-pxd-hl]. Paragraph i sits at y = 100 + i * LINE * 2.
function article(t, { paras = 6, width = 700, marks = null } = {}) {
  const stub = kitReadyDom(createDomStub());
  const restore = stub.install();
  t.after(restore);
  const ros = recordingResizeObserver(stub);
  const doc = stub.document;
  const el = (tag, cls, parent) => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    parent?.append(n);
    return n;
  };
  const root = el("div", "pxd-root", doc.body);
  const pane = el("div", "pxd-web-pane", root);
  const scroll = el("div", "pxd-web-pane__scroll", pane);
  const text = el("div", "pxd-web-pane__text", scroll);
  pane._rect = rect(0, 0, width, 800);
  scroll._rect = rect(0, 60, width, 700);
  text._rect = rect(16, 60, width - 32, paras * LINE * 2 + 40);
  const layout = new Set();
  const paraEls = [];
  for (let i = 0; i < paras; i += 1) {
    const p = el("p", "pxd-web-pane__p", text);
    p.setAttribute("data-para", String(i));
    p._rect = rect(16, 100 + i * LINE * 2, width - 32, LINE * 2);
    p.append(`Paragraph ${i} about tea leaves. `);
    const uids = marks ? marks(i) : [`hl${i}`];
    for (const uid of uids) {
      const m = el("mark", "pxd-web-pane__mark", p);
      m.setAttribute("data-pxd-hl", uid);
      m.setAttribute("data-uid", uid);
      m._rect = rect(40, 100 + i * LINE * 2 + 2, 120, 18);
      m.append(`words of ${uid}`);
    }
    paraEls.push(p);
  }
  return {
    stub, doc, root, pane, scroll, text, paraEls, ros,
    notify: () => { for (const fn of [...layout]) fn(); },
    onLayout: (fn) => { layout.add(fn); return () => layout.delete(fn); },
    layoutCount: () => layout.size,
    anchors: (n = paras) => Array.from({ length: n }, (_, i) => ({ uid: `hl${i}`, color: i % 2 ? "green" : "yellow", text: `words of hl${i}` })),
  };
}

// The stub's querySelector reads only the class of ".a[b=c]"; find a note box by its id instead.
const noteBox = (el, id) => el.querySelectorAll(".mgn-note").find((b) => b.getAttribute("data-note-id") === id) || null;

const settle = async (stub) => {
  for (let i = 0; i < 4; i += 1) {
    await new Promise((r) => setImmediate(r));
    stub.flushFrames();
  }
};

function adapter(a, margin, extra = {}) {
  const wides = [];
  const tm = createTextMargin({
    doc: a.doc,
    margin,
    pane: () => a.pane,
    scroller: () => a.scroll,
    text: () => a.text,
    onLayout: a.onLayout,
    highlightAt: (x, y) => (x >= 40 && x <= 160 ? `hl${Math.floor((y - 100) / (LINE * 2))}` : ""),
    setWide: (on) => wides.push(on),
    ...extra,
  });
  return { tm, wides };
}

test("no margin: setAnchors draws nothing and the pane behaves as before", async (t) => {
  const a = article(t);
  const { tm, wides } = adapter(a, () => null);
  tm.setAnchors(a.anchors());
  a.notify();
  await settle(a.stub);
  assert.equal(a.doc.body.querySelectorAll(".mgn-root").length, 0);
  assert.equal(tm.active(), false);
  assert.deepEqual(wides, []);
  assert.equal(resolveMargin({ read() {} }), null, "an object without kitHost is no margin");
  tm.dispose();
});

test("the column sits in the text column and takes the margin's notes beside their highlights", async (t) => {
  const a = article(t);
  const margin = createFakeMargin({ notes: [{ uid: "n1", string: "Steeping time matters", parent: "hl2" }] });
  const { tm, wides } = adapter(a, margin);
  tm.setAnchors(a.anchors());
  await settle(a.stub);
  const column = a.text.querySelector(".mgn-column");
  assert.ok(column, "the kit column lives inside the text column, so it scrolls with the words");
  assert.equal(column.parentElement === a.text, true);
  assert.deepEqual(margin.calls.read[0], ["hl0", "hl1", "hl2", "hl3", "hl4", "hl5"]);
  assert.equal(margin.calls.watch, 1);
  assert.deepEqual(wides, [true], "a pane with a note asks for room");
  assert.equal(tm.mode(), "column");
  assert.ok(a.text.classList.contains("pxd-mgn-host--cols"));
  const box = noteBox(a.text, "n1");
  assert.ok(box);
  assert.match(box.querySelector(".mgn-note__body").textContent, /Steeping/);
  // hl2's mark is at client (40, 198); the text column's corner at (16, 60).
  assert.deepEqual(tm.geometry.rectsOf("hl2"), [{ x: 24, y: 138, w: 120, h: 18 }]);
  assert.equal(tm.geometry.yOf("hl2"), 138);
  assert.equal(tm.geometry.yOf("nothing"), null);
  assert.equal(box.style.transform, "translateY(138px)");
  assert.equal(tm.geometry.anchorAt(50, 100 + 3 * LINE * 2 + 5), "hl3");
  assert.equal(tm.geometry.anchorAt(500, 150), null);
  assert.ok(a.pane.getAttribute("data-mgn-owner"), "the pane is marked as Plexus's margin");
  tm.dispose();
});

test("rectangles are read once per change notice, not per call, and follow a reflow", async (t) => {
  const a = article(t);
  const margin = createFakeMargin({ notes: [{ uid: "n1", string: "One", parent: "hl1" }] });
  const { tm } = adapter(a, margin);
  tm.setAnchors(a.anchors());
  await settle(a.stub);
  const mark = a.text.querySelector('[data-pxd-hl="hl1"]');
  let reads = 0;
  const base = mark._rect;
  Object.defineProperty(mark, "_rect", { get() { reads += 1; return this.__r || base; }, set(v) { this.__r = v; }, configurable: true });
  tm.geometry.rectsOf("hl1");
  tm.geometry.yOf("hl1");
  tm.geometry.rectsOf("hl1");
  assert.equal(reads, 0, "the cache holds until a change notice");
  mark._rect = rect(40, 400, 120, 18);
  a.notify();
  assert.equal(tm.geometry.yOf("hl1"), 340);
  assert.ok(reads >= 1);
  tm.dispose();
});

test("narrow: notes go inline under the paragraph their highlight ends in, with a tag naming it", async (t) => {
  const a = article(t, { width: 420, marks: (i) => (i === 1 ? ["hl1", "hlX"] : [`hl${i}`]) });
  // hl1 runs over paragraphs 1 and 2.
  const extra = a.doc.createElement("mark");
  extra.setAttribute("data-pxd-hl", "hl1");
  extra._rect = rect(40, 200, 60, 18);
  a.paraEls[2].append(extra);
  const margin = createFakeMargin({ notes: [{ uid: "n1", string: "Bitter when too hot", parent: "hl1" }] });
  const jumps = [];
  const { tm } = adapter(a, margin, { jump: (uid) => jumps.push(uid) });
  tm.setAnchors(a.anchors());
  await settle(a.stub);
  assert.equal(tm.mode(), "inline");
  assert.equal(a.text.classList.contains("pxd-mgn-host--cols"), false);
  const wrap = a.text.querySelector(".mgn-inline");
  assert.ok(wrap);
  assert.equal(a.paraEls[2].nextElementSibling === wrap, true, "under the last paragraph of the highlight");
  const tag = wrap.querySelector(".pxd-mgn-tag");
  assert.ok(tag);
  assert.match(tag.textContent, /words of hl1/);
  assert.ok(tag.classList.contains("pxd-hl--green"));
  a.stub.dispatch(tag, "click");
  assert.deepEqual(jumps, ["hl1"]);
  tm.dispose();
  assert.equal(a.text.querySelectorAll(".mgn-inline").length, 0);
});

test("a width change switches column and inline at one constant and keeps the reading position", async (t) => {
  const a = article(t, { paras: 8, width: 700 });
  const margin = createFakeMargin({ notes: [{ uid: "n1", string: "One", parent: "hl1" }, { uid: "n2", string: "Two", parent: "hl5" }] });
  const { tm } = adapter(a, margin);
  tm.setAnchors(a.anchors(8));
  await settle(a.stub);
  assert.equal(tm.mode(), "column");
  assert.equal(a.ros.watching(a.text).length >= 1, true, "a ResizeObserver watches the text column");
  // The reader is at paragraph 4; the narrower pane will push it down by 90 px.
  a.scroll.scrollTop = 200;
  const p4 = a.paraEls[4];
  const before = p4._rect;
  let switched = false;
  Object.defineProperty(p4, "_rect", { get() { return switched ? rect(16, before.top + 90, 300, LINE * 2) : before; }, configurable: true });
  for (let i = 0; i < 4; i += 1) a.paraEls[i]._rect = rect(16, -200 + i * 10, 300, 5);
  a.scroll._rect = rect(0, 60, MARGIN_WIDE_MIN - 1, 700);
  const setMode = a.text.querySelector(".mgn-column") && tm.column().setMode.bind(tm.column());
  tm.column().setMode = (m) => { switched = true; return setMode(m); };
  a.ros.resize(a.text);
  assert.equal(tm.mode(), "inline");
  assert.equal(a.scroll.scrollTop, 290, "the paragraph the reader was on stays where it was");
  a.scroll._rect = rect(0, 60, MARGIN_WIDE_MIN, 700);
  a.ros.resize(a.text);
  assert.equal(tm.mode(), "column");
  tm.dispose();
});

test("nothing runs on scroll: no scroll listener anywhere", async (t) => {
  const a = article(t);
  const margin = createFakeMargin({ notes: [{ uid: "n1", string: "One", parent: "hl1" }] });
  const { tm } = adapter(a, margin);
  tm.setAnchors(a.anchors());
  await settle(a.stub);
  const scrolls = [...a.stub.listeners].filter((l) => l.type === "scroll" || l?.[1] === "scroll");
  assert.equal(scrolls.length, 0);
  for (const node of [a.scroll, a.text, a.pane, a.doc, a.stub.window]) {
    assert.equal(node.listeners?.get?.("scroll")?.size || 0, 0);
  }
  tm.dispose();
});

test("hovering a highlight lights its notes; pick mode takes a click on a highlight", async (t) => {
  const a = article(t);
  const margin = createFakeMargin({ notes: [{ uid: "n1", string: "One", parent: "hl1" }] });
  const { tm } = adapter(a, margin);
  tm.setAnchors(a.anchors());
  await settle(a.stub);
  const mark1 = a.text.querySelector('[data-pxd-hl="hl1"]');
  a.stub.dispatch(mark1, "pointerover");
  assert.ok(noteBox(a.text, "n1").classList.contains("mgn-note--lit"));
  a.stub.dispatch(a.paraEls[0], "pointerover");
  assert.equal(noteBox(a.text, "n1").classList.contains("mgn-note--lit"), false);
  assert.equal(tm.column().startPick("n1").ok, true);
  const mark3 = a.text.querySelector('[data-pxd-hl="hl3"]');
  const after = [];
  a.pane.addEventListener("click", () => after.push("pane"));
  const ev = a.stub.dispatch(mark3, "click");
  assert.equal(ev.defaultPrevented, true);
  assert.deepEqual(after, [], "the pane's own click (a flash) does not run while picking");
  assert.deepEqual(tm.column().pick.picks, ["hl3"]);
  tm.column().pick.finish();
  await settle(a.stub);
  assert.deepEqual(margin.calls.link, [{ note: "n1", target: "hl3", label: "about" }]);
  tm.dispose();
});

test("dispose stops the watch, removes every node and listener it added, and the onLayout subscription", async (t) => {
  const a = article(t);
  const margin = createFakeMargin({ notes: [{ uid: "n1", string: "One", parent: "hl1" }] });
  const before = a.stub.listenerCount();
  const { tm } = adapter(a, margin);
  tm.setAnchors(a.anchors());
  await settle(a.stub);
  assert.ok(a.stub.listenerCount() > before);
  tm.dispose();
  tm.dispose();
  assert.equal(margin.watching(), 0);
  assert.equal(margin.calls.mounted, margin.calls.unmounted);
  assert.equal(a.doc.body.querySelectorAll(".mgn-root").length, 0);
  assert.equal(a.text.classList.contains("pxd-mgn-host"), false);
  assert.equal(a.pane.getAttribute("data-mgn-owner"), null);
  assert.equal(a.layoutCount(), 0);
  assert.equal(a.stub.listenerCount(), before);
});

test("new anchors restart the watch; no anchors take the column down and give the room back", async (t) => {
  const a = article(t);
  const margin = createFakeMargin({ notes: [{ uid: "n1", string: "One", parent: "hl1" }] });
  const { tm, wides } = adapter(a, margin);
  tm.setAnchors(a.anchors(3));
  await settle(a.stub);
  tm.setAnchors(a.anchors(3));
  assert.equal(margin.calls.watch, 1, "the same anchors keep the watch");
  tm.setAnchors(a.anchors(4));
  await settle(a.stub);
  assert.equal(margin.calls.watch, 2);
  assert.equal(margin.calls.stop, 1);
  tm.setAnchors([]);
  assert.equal(margin.watching(), 0);
  assert.equal(tm.active(), false);
  assert.deepEqual(wides, [true, false]);
  tm.dispose();
});

test("a graph change reaches the column through the watch, and the box already there is kept", async (t) => {
  const a = article(t);
  const margin = createFakeMargin({ notes: [{ uid: "n1", string: "One", parent: "hl1" }] });
  const { tm } = adapter(a, margin);
  tm.setAnchors(a.anchors());
  await settle(a.stub);
  const box = noteBox(a.text, "n1");
  margin.store.push({ uid: "n2", string: "Two", parent: "hl4", children: [] });
  margin.fire();
  await settle(a.stub);
  assert.ok(noteBox(a.text, "n2"));
  assert.equal(noteBox(a.text, "n1") === box, true);
  assert.equal(margin.calls.mounted, 2);
  tm.dispose();
});

test("speed: 200 highlights and 60 notes, our own work after a width change stays under 8 ms; scrolling costs nothing", async (t) => {
  const { stopwatch } = await import("./fixtures/cpu-clock.js");
  const budget = 8 * (process.env.CI ? 2 : 1);
  const a = article(t, { paras: 200, width: 900 });
  const notes = Array.from({ length: 60 }, (_, i) => ({ uid: `n${i}`, string: `Note ${i} on steeping`, parent: `hl${i * 3}` }));
  const margin = createFakeMargin({ notes });
  const { tm } = adapter(a, margin);
  // Time spent inside our geometry while the kit lays out counts as ours.
  let inGeometry = 0;
  for (const key of ["rectsOf", "yOf", "inlineSlot", "anchorAt"]) {
    const fn = tm.geometry[key];
    tm.geometry[key] = (...args) => {
      const stop = stopwatch();
      try { return fn(...args); } finally { inGeometry += stop(); }
    };
  }
  tm.setAnchors(a.anchors(200));
  await settle(a.stub);
  assert.equal(tm.stats().column.notes, 60);
  assert.equal(tm.mode(), "column");
  const widths = [880, 860, 840, 820, MARGIN_WIDE_MIN - 20, 900, 870, 850];
  const own = [];
  const total = [];
  for (const w of widths) {
    a.scroll._rect = rect(0, 60, w, 700);
    a.text._rect = rect(16, 60, w - 32, 200 * LINE * 2 + 40);
    inGeometry = 0;
    const all = stopwatch();
    const mine = stopwatch();
    a.ros.resize(a.text);
    const syncMs = mine();
    a.stub.flushFrames();
    total.push(all());
    own.push(syncMs + inGeometry);
  }
  own.sort((x, y) => x - y);
  const median = own[Math.floor(own.length / 2)];
  t.diagnostic(`own ms: ${own.map((x) => x.toFixed(2)).join(" ")}; with the kit: ${total.map((x) => x.toFixed(2)).join(" ")}`);
  assert.ok(median < budget, `own work after a width change: median ${median.toFixed(2)} ms (all: ${own.map((x) => x.toFixed(2)).join(", ")}), budget ${budget} ms`);
  assert.ok(own[own.length - 1] < budget * 3, `worst width change ${own[own.length - 1].toFixed(2)} ms`);
  // Scrolling: no listener runs, no frame is asked for, no rectangle is read again.
  let reads = 0;
  const m = a.text.querySelector("mark");
  const base = m._rect;
  Object.defineProperty(m, "_rect", { get() { reads += 1; return base; }, configurable: true });
  a.stub.flushFrames();
  for (let i = 0; i < 50; i += 1) {
    a.scroll.scrollTop = i * 40;
    a.stub.dispatch(a.scroll, "scroll", {});
  }
  assert.equal(a.stub.frames.length, 0);
  assert.equal(reads, 0);
  tm.dispose();
});

test("the kit host gets the text column as its root, a new one when the pane repaints its text", async (t) => {
  const a = article(t);
  const margin = createFakeMargin({ notes: [{ uid: "n1", string: "One", parent: "hl1" }] });
  let text = a.text;
  const { tm } = adapter(a, margin, { text: () => text });
  tm.setAnchors(a.anchors());
  await settle(a.stub);
  assert.equal(margin.calls.kitHostArgs.at(-1)?.root === a.text, true);
  assert.equal(margin.calls.kitHostArgs.at(-1)?.doc === a.doc, true);
  const next = a.doc.createElement("div");
  next.className = "pxd-web-pane__text";
  next._rect = a.text._rect;
  a.scroll.append(next);
  a.text.remove();
  text = next;
  a.notify();
  await settle(a.stub);
  assert.equal(margin.calls.kitHostArgs.at(-1)?.root === next, true);
  tm.dispose();
});

test("a failed margin read keeps the notes already on screen", async (t) => {
  const a = article(t);
  const margin = createFakeMargin({ notes: [{ uid: "n1", string: "One", parent: "hl1" }] });
  const { tm } = adapter(a, margin);
  tm.setAnchors(a.anchors());
  await settle(a.stub);
  assert.ok(noteBox(a.text, "n1"));
  margin.failNextRead();
  margin.fire();
  await settle(a.stub);
  assert.ok(noteBox(a.text, "n1"), "the note stays after a failed read");
  assert.equal(margin.calls.read.length, 2);
  margin.fire();
  await settle(a.stub);
  assert.ok(noteBox(a.text, "n1"));
  tm.dispose();
});

test("MFB-2: with the real session.margin, a lost note pull keeps the notes; a later good read replaces them", async (t) => {
  const { NOTE_PULL } = await import("../src/margin/read.js");
  const uidOf = (i) => `hl${i}aaaaaa`;
  const a = article(t, { marks: (i) => [uidOf(i)] });
  const g = createMarginGraph();
  const src = g.page("Essay on tea", "srcPage01");
  for (let i = 0; i < 6; i += 1) g.add(src, `words of ${uidOf(i)}`, { uid: uidOf(i) });
  g.add(uidOf(1), "A first thought on rolling", { uid: "childN01a" });
  const notesPage = g.page("Notes on tea", "notesPg01");
  g.tree(notesPage, [{ s: "Steeping is about patience", uid: "noteOne01", kids: [{ s: `supports:: ((${uidOf(3)}))`, uid: "n1suppo01" }] }]);
  let lose = false;
  const host = { ...g.host, marginPull: (pattern, ids) => (lose && pattern === NOTE_PULL ? null : g.marginPull(pattern, ids)), renderBlock: (el, uid) => { el.textContent = uid; }, unmount: () => {} };
  const store = new Map();
  const margin = createMargin({
    host,
    queue: fakeQueue(),
    doc: a.doc,
    win: a.stub.window,
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
    frame: (fn) => Promise.resolve().then(fn),
  });
  const { tm } = adapter(a, () => margin, {
    highlightAt: (x, y) => (x >= 40 && x <= 160 ? uidOf(Math.floor((y - 100) / (LINE * 2))) : ""),
  });
  tm.setAnchors(Array.from({ length: 6 }, (_, i) => ({ uid: uidOf(i), color: "yellow", text: `words of ${uidOf(i)}` })));
  await settle(a.stub);
  assert.ok(noteBox(a.text, "noteOne01"));
  lose = true;
  margin.refresh();
  await settle(a.stub);
  assert.ok(noteBox(a.text, "noteOne01"), "the attribute-linked note stays");
  lose = false;
  g.add(uidOf(4), "Cups for every guest", { uid: "childN04a" });
  margin.refresh();
  await settle(a.stub);
  assert.ok(noteBox(a.text, "childN04a"), "a good read replaces the kept data");
  assert.ok(noteBox(a.text, "noteOne01"));
  tm.dispose();
});

test("with the real session.margin (MN-2): notes from the graph, kit host theme root, Note writes a child and shows it", async (t) => {
  const uidOf = (i) => `hl${i}aaaaaa`;
  const a = article(t, { marks: (i) => [uidOf(i)] });
  const g = createMarginGraph();
  const src = g.page("Essay on tea", "srcPage01");
  for (let i = 0; i < 6; i += 1) g.add(src, `words of ${uidOf(i)}`, { uid: uidOf(i) });
  g.add(uidOf(1), "A first thought on rolling", { uid: "childN01a" });
  const notesPage = g.page("Notes on tea", "notesPg01");
  g.tree(notesPage, [{ s: "Steeping is about patience", uid: "noteOne01", kids: [{ s: `supports:: ((${uidOf(3)}))`, uid: "n1suppo01" }] }]);
  const rendered = [];
  const host = { ...g.host, renderBlock: (el, uid) => { rendered.push(uid); el.textContent = uid; }, unmount: () => {} };
  const store = new Map();
  const margin = createMargin({
    host,
    queue: fakeQueue(),
    doc: a.doc,
    win: a.stub.window,
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
    frame: (fn) => Promise.resolve().then(fn),
  });
  const { tm } = adapter(a, () => margin, {
    highlightAt: (x, y) => (x >= 40 && x <= 160 ? uidOf(Math.floor((y - 100) / (LINE * 2))) : ""),
  });
  tm.setAnchors(Array.from({ length: 6 }, (_, i) => ({ uid: uidOf(i), color: "yellow", text: `words of ${uidOf(i)}` })));
  await settle(a.stub);
  assert.ok(noteBox(a.text, "childN01a"), "a child of the highlight is a note");
  assert.ok(noteBox(a.text, "noteOne01"), "a note that links to the highlight is a note");
  assert.deepEqual([...rendered].sort(), ["childN01a", "noteOne01"]);
  assert.equal(a.text.classList.contains("pxd-mgn-root"), true, "the margin's theme class is on the text column");
  const got = await tm.addNote(uidOf(2), "Water just off the boil");
  await settle(a.stub);
  assert.equal(got.ok, true);
  assert.ok(g.writes.some((w) => w[0] === "create" && w[1] === uidOf(2)), "the note is a new child of the highlight");
  assert.ok(noteBox(a.text, got.uid), "the new note shows in the column");
  tm.dispose();
  assert.equal(a.text.querySelectorAll(".mgn-note").length, 0);
});
