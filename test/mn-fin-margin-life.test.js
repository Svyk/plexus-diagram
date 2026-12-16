// FIN-3: the margin's lifetime. session.margin outlives its panes (it is dropped only at the session's end), so it must
// hold no graph watch and no listener once every pane that used it has closed: Roam re-pulls every pull watch on every
// transaction. Two web panes share the real session margin here; the host counts its live source watches.
import assert from "node:assert/strict";
import test from "node:test";

import { createDomStub } from "./fixtures/dom-stub.js";
import { kitReadyDom, recordingResizeObserver, rect } from "./fixtures/fake-margin.js";
import { createMarginGraph, fakeQueue } from "./fixtures/margin-graph.js";
import { createTextMargin } from "../src/view/text-margin.js";
import { installMargin } from "../src/session-margin.js";
import { SETTLE_MS } from "../src/margin/index.js";

const LINE = 24;
const uidOf = (i) => `hl${i}aaaaaa`;

function world(t) {
  const stub = kitReadyDom(createDomStub());
  const restore = stub.install();
  t.after(restore);
  recordingResizeObserver(stub);
  const doc = stub.document;
  const g = createMarginGraph();
  const src = g.page("Essay on tea", "srcPage01");
  for (let i = 0; i < 4; i += 1) g.add(src, `words of ${uidOf(i)}`, { uid: uidOf(i) });
  g.add(uidOf(1), "A first thought on rolling", { uid: "childN01a" });
  const live = new Set();
  let made = 0;
  g.host = {
    ...g.host,
    renderBlock: (el, uid) => { el.textContent = uid; },
    unmount: () => {},
    watchMarginSource: (_src, cb) => {
      made += 1;
      const entry = { cb };
      live.add(entry);
      return () => { live.delete(entry); };
    },
  };
  const ends = [];
  const session = {};
  installMargin(session, { host: g.host, queue: fakeQueue(), passNames: () => [], isGone: () => false, emit: () => {}, onDestroy: (fn) => ends.push(fn) });
  const el = (tag, cls, parent) => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    parent?.append(n);
    return n;
  };
  const visListeners = () => [...stub.listeners].filter((e) => e.type === "visibilitychange").length;
  // One web pane over the same four highlights: pane > scroll > text > p > mark.
  function pane() {
    const root = el("div", "pxd-root", doc.body);
    const p0 = el("div", "pxd-web-pane", root);
    const scroll = el("div", "pxd-web-pane__scroll", p0);
    const text = el("div", "pxd-web-pane__text", scroll);
    p0._rect = rect(0, 0, 700, 800);
    scroll._rect = rect(0, 60, 700, 700);
    text._rect = rect(16, 60, 668, 4 * LINE * 2 + 40);
    for (let i = 0; i < 4; i += 1) {
      const p = el("p", "pxd-web-pane__p", text);
      p.setAttribute("data-para", String(i));
      p._rect = rect(16, 100 + i * LINE * 2, 668, LINE * 2);
      const m = el("mark", "pxd-web-pane__mark", p);
      m.setAttribute("data-pxd-hl", uidOf(i));
      m.setAttribute("data-uid", uidOf(i));
      m._rect = rect(40, 100 + i * LINE * 2 + 2, 120, 18);
      m.append(`words of ${uidOf(i)}`);
    }
    const layout = new Set();
    const tm = createTextMargin({
      doc,
      margin: () => session.ensureMargin(),
      pane: () => p0,
      scroller: () => scroll,
      text: () => text,
      onLayout: (fn) => { layout.add(fn); return () => layout.delete(fn); },
      highlightAt: () => "",
      setWide: () => {},
    });
    tm.setAnchors(Array.from({ length: 4 }, (_, i) => ({ uid: uidOf(i), color: "yellow", text: `words of ${uidOf(i)}` })));
    const has = (id) => text.querySelectorAll(".mgn-note").some((b) => b.getAttribute("data-note-id") === id);
    return { tm, has, close: () => { tm.dispose(); root.remove(); } };
  }
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) {
      await new Promise((r) => setImmediate(r));
      stub.flushFrames();
      stub.flushTimers?.();
    }
  };
  // A source notice is read after a quiet SETTLE_MS (real timer: the session margin uses the global one).
  const quiet = async () => {
    await new Promise((r) => setTimeout(r, SETTLE_MS + 40));
    await settle();
  };
  // A change notice from Roam: every live source watch fires.
  const notice = () => { for (const e of [...live]) e.cb(); };
  return { g, session, live, made: () => made, pane, settle, quiet, notice, visListeners, endSession: () => { for (const fn of ends) fn(); } };
}

test("two panes share the margin; one closes, the other still updates on a change notice; both closed: no watch, no listener", async (t) => {
  const w = world(t);
  const a = w.pane();
  const b = w.pane();
  await w.settle();
  assert.ok(a.has("childN01a") && b.has("childN01a"), "both show the note");
  assert.equal(w.live.size, 2, "one source watch per pane");
  assert.equal(w.visListeners(), 1, "one visibility listener for the margin");
  a.close();
  assert.equal(w.live.size, 1, "the closed pane's watch is gone");
  w.g.add(uidOf(2), "Water just off the boil", { uid: "childN02a" });
  w.notice();
  await w.quiet();
  assert.ok(b.has("childN02a"), "the open pane reads the change");
  b.close();
  assert.equal(w.live.size, 0, "no source watch left");
  assert.equal(w.visListeners(), 0, "no visibility listener left");
  assert.equal(w.session.margin.stats().watchers, 0);
});

test("a pane opened after every pane closed works again", async (t) => {
  const w = world(t);
  const a = w.pane();
  await w.settle();
  a.close();
  assert.equal(w.live.size, 0);
  const c = w.pane();
  await w.settle();
  assert.ok(c.has("childN01a"));
  assert.equal(w.live.size, 1);
  w.g.add(uidOf(3), "Second steep is sweeter", { uid: "childN03a" });
  w.notice();
  await w.quiet();
  assert.ok(c.has("childN03a"));
  c.close();
  assert.equal(w.live.size, 0);
});

test("the session ends with panes still open: nothing is left; the panes' own close later is harmless", async (t) => {
  const w = world(t);
  const a = w.pane();
  const b = w.pane();
  await w.settle();
  assert.equal(w.live.size, 2);
  w.endSession();
  assert.equal(w.session.margin, null);
  assert.equal(w.live.size, 0, "no source watch left");
  assert.equal(w.visListeners(), 0, "no visibility listener left");
  w.notice();
  await w.settle();
  a.close();
  b.close();
  assert.equal(w.live.size, 0);
});
