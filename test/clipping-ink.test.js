// Poster C2-1: a clipping paints the PDF's pen notes and typed note markers inside its rectangle.
import assert from "node:assert/strict";
import test from "node:test";

import { createClippings } from "../src/view/clipping-view.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const settle = async () => { for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
// The clipping covers x 0.1..0.6, y 0.1..0.3 of page 2: ink space 100..600 by 100..300.
const spec = { pdfUid: "pdf1", page: 2, frac: [0.1, 0.1, 0.5, 0.2], caption: "c" };
const position = { boundingRect: { x1: 100, y1: 120, x2: 200, y2: 140, width: 1000, height: 1000, pageNumber: 2 }, rects: [], pageNumber: 2 };

const hl = (uid, color, child) => ({ uid, string: `note #h/${color}`, props: { "pdf-highlight": { position } }, children: child ? [child] : [] });
const ink = (uid, color, paths) => hl(uid, color, { uid: `${uid}c`, string: "✎ Ink", props: { "plexus-ink": { v: 1, color, page: 2, paths } }, children: [] });
const note = (uid, text, x, y) => hl(uid, "blue", { uid: `${uid}c`, string: text, props: { "plexus-note": { v: 1, color: "blue", page: 2, x, y } }, children: [] });

const INSIDE = "M150 150L200 180 250 160";
const CROSSING = "M50 200L150 210";
const OUTSIDE = "M700 700L750 720";

function viewSetup(first) {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  let tree = first;
  let changed = null;
  let watches = 0;
  const page = { getViewport: () => ({ width: 600, height: 800 }), render: () => ({ promise: Promise.resolve() }) };
  const host = {
    blockString: () => "{{[[pdf]]: http://x/y.pdf}}",
    pdfCover: () => ({ pageUid: "pg", pageTitle: "Paper" }),
    pdfHighlightTree: () => tree,
    watchPage: (title, cb) => { watches += 1; changed = cb; return () => {}; },
  };
  const clippings = createClippings({
    doc,
    host,
    getLib: () => ({ getDocument: () => ({ promise: Promise.resolve({ getPage: async () => page }) }) }),
    bg: { run: (part) => { part(); return () => {}; } },
  });
  const parent = doc.createElement("div");
  doc.body.append(parent);
  clippings.mount(parent, { cardUid: "card", pinUid: "pin", spec });
  return {
    restore,
    parent,
    watches: () => watches,
    set: (next) => { tree = next; changed?.(); },
    paths: () => [...parent.querySelectorAll(".pxd-clip__ink path")],
    pins: () => [...parent.querySelectorAll(".pxd-clip__pin")],
  };
}

test("strokes inside and crossing the edge are painted, a stroke outside is dropped", async () => {
  const f = viewSetup([ink("ink1", "red", [INSIDE, OUTSIDE]), ink("ink2", "green", [CROSSING])]);
  try {
    await settle();
    assert.deepEqual(f.paths().map((p) => p.getAttribute("d")), [INSIDE, CROSSING]);
    assert.deepEqual(f.paths().map((p) => p.getAttribute("stroke")), ["#d9363e", "#29a35a"]);
    const svg = f.parent.querySelector(".pxd-clip__ink");
    assert.equal(svg.getAttribute("viewBox"), "100 100 500 200");
    assert.ok(Number(f.paths()[0].getAttribute("stroke-width")) >= 1);
  } finally { f.restore(); }
});

test("a typed note inside is a dot with the first 40 characters; one outside is not drawn", async () => {
  const long = "Check the osmotic coefficient against the supplement table two";
  const f = viewSetup([note("n1", long, 0.35, 0.2), note("n2", "elsewhere", 0.9, 0.9)]);
  try {
    await settle();
    const pins = f.pins();
    assert.equal(pins.length, 1);
    assert.equal(pins[0].getAttribute("title"), long.slice(0, 40));
    assert.equal(pins[0].style.left, "50%");
    assert.equal(pins[0].style.top, "50%");
  } finally { f.restore(); }
});

test("an ink child added later repaints through the same page watch", async () => {
  const f = viewSetup([hl("h1", "yellow", null)]);
  try {
    await settle();
    assert.equal(f.paths().length, 0);
    f.set([ink("h1", "yellow", [INSIDE])]);
    assert.equal(f.paths().length, 1);
    f.set([hl("h1", "yellow", null)]);
    assert.equal(f.paths().length, 0);
    assert.equal(f.watches(), 1);
  } finally { f.restore(); }
});
