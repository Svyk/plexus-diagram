// MN-14 item 6: 60 margin notes of which 20 hold ink. Mounting them all adds under 3 ms (6 in CI) for the ink, with
// no animation and nothing on scroll.
import test from "node:test";
import assert from "node:assert/strict";
import { createDomStub } from "./fixtures/dom-stub.js";
import { stopwatch } from "./fixtures/cpu-clock.js";
import { createKitHost } from "../src/margin/kit-host.js";
import { inkBoxOf } from "../src/margin/ink-note.js";

// A made-up handwritten line: 40 strokes of 8 points each.
function handwriting(seed) {
  const paths = [];
  for (let s = 0; s < 40; s += 1) {
    const x0 = 60 + (s % 20) * 22 + seed;
    const y0 = 300 + Math.floor(s / 20) * 40;
    const pts = [];
    for (let i = 0; i < 8; i += 1) pts.push(`${x0 + i * 2.5} ${y0 + ((i * 7 + s) % 11) - 5}`);
    paths.push(`M${pts[0]}L${pts.slice(1).join(" ")}`);
  }
  return { "plexus-ink": { v: 1, color: "#1b2a5c", sheet: { w: 210, h: 297 }, paths } };
}

function margin60(round) {
  const inks = new Map();
  for (let i = 0; i < 60; i += 1) {
    if (i % 3 !== 0) continue;
    // As the margin keeps it: the box worked out by the read (timed in its own test below).
    const box = inkBoxOf(handwriting(i + round));
    inks.set(`note${i}`, { key: `k${i}-${round}`, uid: `note${i}`, form: "self", box: () => box });
  }
  return { inkOf: (id) => inks.get(id) ?? null, onInk: () => () => {}, lastAnchors: new Map() };
}

function columnOf(doc) {
  const column = doc.createElement("div");
  column.className = "mgn-root mgn-column mgn-light";
  column.style.setProperty("--mgn-col-w", "220px");
  doc.body.appendChild(column);
  return Array.from({ length: 60 }, () => {
    const box = doc.createElement("div");
    box.className = "mgn-note";
    column.appendChild(box);
    const body = doc.createElement("div");
    body.className = "mgn-note__body";
    box.appendChild(body);
    return body;
  });
}

// A bare DOM for the timing: the test stub builds each element with dozens of property definitions, which would be
// most of what is timed. This one has only what mountNote touches, at about a browser's cost.
function bareDoc() {
  const make = (tag) => {
    const el = {
      tagName: tag.toUpperCase(), nodeType: 1, parentElement: null, kids: [], cls: new Set(), attrs: new Map(), vars: new Map(), innerHTML: "", type: "",
      get parentNode() { return el.parentElement; },
      get className() { return [...el.cls].join(" "); },
      set className(v) { el.cls = new Set(String(v).split(/\s+/).filter(Boolean)); },
      classList: { contains: (c) => el.cls.has(c), add: (c) => el.cls.add(c), remove: (c) => el.cls.delete(c) },
      style: { setProperty: (k, v) => el.vars.set(k, v), getPropertyValue: (k) => el.vars.get(k) ?? "" },
      setAttribute: (k, v) => el.attrs.set(k, String(v)),
      getAttribute: (k) => el.attrs.get(k) ?? null,
      addEventListener() {},
      removeEventListener() {},
      appendChild(c) { c.parentElement = el; el.kids.push(c); return c; },
      before(c) { const p = el.parentElement; c.parentElement = p; p.kids.splice(p.kids.indexOf(el), 0, c); },
      remove() { const p = el.parentElement; if (p) p.kids.splice(p.kids.indexOf(el), 1); el.parentElement = null; },
      replaceChildren() { el.kids = []; },
      contains: (n) => { for (let x = n; x; x = x.parentElement) if (x === el) return true; return false; },
      closest(sel) {
        const want = sel.split(",").map((x) => x.trim().replace(/^\./, ""));
        for (let x = el; x; x = x.parentElement) if (want.some((c) => x.cls.has(c))) return x;
        return null;
      },
    };
    return el;
  };
  const body = make("body");
  return { createElement: make, body, activeElement: null, defaultView: null };
}

test("60 notes, 20 with ink: mounting them adds under 3 ms for the ink", (t) => {
  const doc = bareDoc();
  const host = { renderBlock() {}, unmount() {}, endPlexusFocus() {} };
  const mountAll = (margin, withInk) => {
    const kh = createKitHost({ margin: withInk ? margin : { ...margin, inkOf: () => null }, host, doc });
    const bodies = columnOf(doc);
    const done = stopwatch();
    const offs = bodies.map((b, i) => kh.mountNote(`note${i}`, b));
    const ms = done();
    for (const off of offs) off();
    return ms;
  };
  for (let w = 0; w < 3; w += 1) { mountAll(margin60(100 + w), true); mountAll(margin60(100 + w), false); }
  let best = Infinity;
  for (let round = 0; round < 7; round += 1) {
    const plain = mountAll(margin60(round), false);
    const inked = mountAll(margin60(round), true);
    best = Math.min(best, inked - plain);
  }
  t.diagnostic(`ink adds ${best.toFixed(2)} ms`);
  assert.ok(best < (process.env.CI ? 6 : 3), `ink adds ${best.toFixed(2)} ms`);
  assert.equal(doc.body.kids.length > 0, true);
});

test("mounting ink adds no scroll listener, no frame and no timer; the dispose takes every node and listener away", () => {
  const stub = createDomStub();
  const doc = stub.document;
  const host = { renderBlock() {}, unmount() {}, endPlexusFocus() {} };
  const frames = stub.frames.length;
  const timers = stub.timers.size;
  const listeners = stub.listenerCount();
  const kh = createKitHost({ margin: margin60(0), host, doc });
  const bodies = columnOf(doc);
  const offs = bodies.map((b, i) => kh.mountNote(`note${i}`, b));
  const kinds = [...stub.listeners].map((l) => l.type);
  assert.equal(kinds.filter((k) => k === "scroll" || k === "wheel").length, 0);
  assert.equal(stub.frames.length, frames);
  assert.equal(stub.timers.size, timers);
  assert.equal(doc.body.querySelectorAll(".pxd-mgn-ink").length, 20);
  for (const off of offs) off();
  assert.equal(doc.body.querySelectorAll(".pxd-mgn-ink").length, 0);
  assert.equal(stub.listenerCount(), listeners);
});

test("the read works out the ink boxes of 20 notes in under 3 ms", (t) => {
  const props = Array.from({ length: 20 }, (_, i) => handwriting(500 + i));
  for (let w = 0; w < 3; w += 1) for (const p of props) inkBoxOf(p);
  let best = Infinity;
  for (let round = 0; round < 7; round += 1) {
    const fresh = Array.from({ length: 20 }, (_, i) => handwriting(round * 30 + i));
    const done = stopwatch();
    for (const p of fresh) inkBoxOf(p);
    best = Math.min(best, done());
  }
  t.diagnostic(`20 ink boxes ${best.toFixed(2)} ms`);
  assert.ok(best < (process.env.CI ? 6 : 3), `${best.toFixed(2)} ms`);
});
