// Fix L3 item 3: the card popover from a "▦ on <board>" chip closed on Escape only with focus inside it, but a hover
// leaves focus on the body. Its thumbnail read as blank white: faint strokes, the outline cut at the viewBox edge.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createCardChips } from "../src/cardchips.js";
import { createCardCache } from "../src/model/card-cache.js";
import { minimapSvg } from "../src/view/minimap-svg.js";
import { createDomStub } from "./fixtures/dom-stub.js";

function openPop() {
  const stub = createDomStub();
  const restore = stub.install();
  const doc = stub.document;
  const cache = createCardCache();
  cache.setBoard("b1", "Board", [{ uid: "c1", target: "block1" }]);
  const chips = createCardChips({ doc, cache, onPreview: () => ({ title: "Board", section: "", svg: null }) });
  const root = doc.createElement("div");
  const carded = doc.createElement("div");
  carded.className = "roam-block-container";
  carded.setAttribute("data-block-uid", "block1");
  const main = doc.createElement("div");
  main.className = "rm-block-main";
  const kids = doc.createElement("div");
  kids.className = "rm-block-children";
  carded.append(main, kids);
  root.append(carded);
  doc.body.append(root);
  chips.scan(root);
  stub.dispatch(carded.querySelector(".pxd-cardchip"), "pointerover");
  stub.flushTimers();
  const heard = [];
  doc.addEventListener("keydown", (event) => heard.push(event.key));
  return { stub, doc, chips, heard, done: () => { chips.dispose(); restore(); } };
}

test("Fix L3: Escape closes the card popover with focus on the body, and goes no further", () => {
  const f = openPop();
  try {
    assert.ok(f.doc.querySelector(".pxd-cardpop"), "open");
    f.doc.body.focus?.();
    const ev = f.stub.dispatch(f.doc.body, "keydown", { key: "Escape" });
    assert.equal(f.doc.querySelector(".pxd-cardpop"), null, "closed");
    assert.deepEqual(f.heard, [], "the page behind did not hear it");
    assert.equal(ev.defaultPrevented, true);
  } finally { f.done(); }
});

test("Fix L3: Escape typed in a field outside the popover is the field's, the popover stays", () => {
  const f = openPop();
  try {
    const ta = f.doc.createElement("textarea");
    f.doc.body.append(ta);
    ta.focus();
    f.stub.dispatch(ta, "keydown", { key: "Escape" });
    assert.ok(f.doc.querySelector(".pxd-cardpop"), "still open");
    assert.deepEqual(f.heard, ["Escape"], "the field's handlers got it");
  } finally { f.done(); }
});

test("Fix L3: the popover thumbnail has a margin round the cards and visible stroke colours", () => {
  const stub = createDomStub();
  const restore = stub.install();
  try {
    const svg = minimapSvg(stub.document, { v: { x: 0, y: 0, w: 200, h: 100 }, items: [{ x: 0, y: 0, w: 200, h: 100, hot: true }], size: 320, pad: 12 });
    assert.equal(svg.getAttribute("viewBox"), "-12 -12 224 124");
    const plain = minimapSvg(stub.document, { v: { x: 0, y: 0, w: 200, h: 100 }, items: [], size: 96 });
    assert.equal(plain.getAttribute("viewBox"), "0 0 200 100", "saved-view maps keep their exact frame");
  } finally { restore(); }
  const css = readFileSync(new URL("../src/css/cardchips.css", import.meta.url), "utf8");
  assert.match(css, /\.pxd-root\.pxd-cardpop svg\.pxd-view-map\s*\{[^}]*color:\s*var\(--pxd-muted/);
  assert.match(css, /\.pxd-root\.pxd-cardpop svg\.pxd-view-map \.pxd-cardchip__hot\s*\{[^}]*stroke:\s*var\(--pxd-accent/);
});
